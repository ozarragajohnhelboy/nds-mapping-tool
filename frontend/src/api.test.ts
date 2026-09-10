import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchConfig,
  fetchCurrentUser,
  fetchReferenceLayer,
  generateKmz,
  parseCsvFile,
  parseFile,
  parseRouteFile,
  postUsage,
} from "./api";
import { authFetch } from "./auth";
import { newPin, type MapPath } from "./types";

// api.ts is the layer above auth.ts — the token plumbing has its own tests.
vi.mock("./auth", () => ({ authFetch: vi.fn() }));
const authFetchMock = vi.mocked(authFetch);

function jsonResponse(body: unknown, init: { status?: number; statusText?: string } = {}): Response {
  const status = init.status ?? 200;
  return {
    ok: status < 400,
    status,
    statusText: init.statusText ?? "OK",
    json: async () => body,
    blob: async () => new Blob([JSON.stringify(body)]),
  } as Response;
}

function nonJsonResponse(status: number, statusText: string): Response {
  return {
    ok: false,
    status,
    statusText,
    json: async () => {
      throw new SyntaxError("not JSON");
    },
  } as unknown as Response;
}

beforeEach(() => authFetchMock.mockReset());
afterEach(() => vi.restoreAllMocks());

describe("fetchConfig", () => {
  it("returns the parsed config", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ version: "4.0.0", regions: [] }));
    await expect(fetchConfig()).resolves.toMatchObject({ version: "4.0.0" });
    expect(authFetchMock).toHaveBeenCalledWith("/api/config");
  });

  it("throws the server's detail message on failure", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ detail: "config unavailable" }, { status: 500 }));
    await expect(fetchConfig()).rejects.toThrow("config unavailable");
  });

  it("falls back to status text when the error body is not JSON", async () => {
    authFetchMock.mockResolvedValue(nonJsonResponse(502, "Bad Gateway"));
    await expect(fetchConfig()).rejects.toThrow("502 Bad Gateway");
  });

  it("falls back to status text when the JSON body has no string detail", async () => {
    authFetchMock.mockResolvedValue(
      jsonResponse({ detail: { msg: "nested" } }, { status: 422, statusText: "Unprocessable" }),
    );
    await expect(fetchConfig()).rejects.toThrow("422 Unprocessable");
  });
});

describe("parseFile", () => {
  it("posts the file as multipart form data", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ pins: [], fileName: "x.kmz", skipped: 0 }));
    const file = new File(["<kml/>"], "x.kml", { type: "application/vnd.google-earth.kml+xml" });

    await expect(parseFile(file)).resolves.toEqual({ pins: [], fileName: "x.kmz", skipped: 0 });

    const [url, init] = authFetchMock.mock.calls[0];
    expect(url).toBe("/api/parse");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get("file")).toBe(file);
  });

  it("surfaces a rejected upload", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ detail: "Unsupported file type." }, { status: 400 }));
    const file = new File(["nope"], "x.txt");
    await expect(parseFile(file)).rejects.toThrow("Unsupported file type.");
  });
});

describe("parseCsvFile", () => {
  it("posts to the CSV endpoint and returns the rows", async () => {
    const rows = [{ street: "Main", city: "Akron", state: "OH", address: "Main, Akron, OH" }];
    authFetchMock.mockResolvedValue(jsonResponse({ rows }));
    const file = new File(["street,city,state"], "x.csv", { type: "text/csv" });

    await expect(parseCsvFile(file)).resolves.toEqual({ rows });
    expect(authFetchMock.mock.calls[0][0]).toBe("/api/parse-csv");
  });

  it("surfaces a malformed CSV error", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ detail: "No usable rows." }, { status: 400 }));
    await expect(parseCsvFile(new File([""], "x.csv"))).rejects.toThrow("No usable rows.");
  });
});

describe("parseRouteFile", () => {
  it("posts to the route file endpoint and returns the pairs", async () => {
    const end = (street: string) => ({
      street,
      city: "Hyde Park",
      state: "NY",
      address: `${street}, Hyde Park, NY`,
      customId: "821007",
      lat: null,
      lon: null,
    });
    const pairs = [{ beginning: end("Creek Rd & East Dorsey Ln"), ending: end("Creek Rd & NY 9G") }];
    authFetchMock.mockResolvedValue(jsonResponse({ pairs }));
    const file = new File(["Main Road,Beginning,Ending"], "routes.csv", { type: "text/csv" });

    await expect(parseRouteFile(file)).resolves.toEqual({ pairs });
    expect(authFetchMock.mock.calls[0][0]).toBe("/api/parse-route-file");
  });
});

describe("fetchReferenceLayer", () => {
  it("returns the parsed pricing map", async () => {
    const layer = {
      name: "National Pricing Map",
      fileName: "pricing.kmz",
      updatedAt: 1_700_000_000,
      features: [{ kind: "point", at: [-83.9, 35.9] }],
    };
    authFetchMock.mockResolvedValue(jsonResponse(layer));
    await expect(fetchReferenceLayer()).resolves.toMatchObject({ fileName: "pricing.kmz" });
    expect(authFetchMock).toHaveBeenCalledWith("/api/reference-layer");
  });

  it("returns null when no file is configured", async () => {
    // 204, not an error: an empty national_pricing_map/ folder is a state the
    // toggle reports, not a failure it has to recover from.
    authFetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await expect(fetchReferenceLayer()).resolves.toBeNull();
  });

  it("throws the server's detail message when the file cannot be read", async () => {
    authFetchMock.mockResolvedValue(
      jsonResponse({ detail: "pricing.kmz is not a readable KMZ." }, { status: 422 }),
    );
    await expect(fetchReferenceLayer()).rejects.toThrow("not a readable KMZ");
  });
});

describe("generateKmz", () => {
  const pins = [newPin(41.5, -81.7, "orig", "blue")];

  it("posts the pins as JSON and returns the blob", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    const polygons = [
      { id: "poly-1", name: "Study Area", ring: [{ lat: 41.5, lon: -81.7 }] },
    ];
    const cameras = [
      {
        id: "cam-1",
        name: "Camera 1",
        // Client-side bookkeeping, like the id — the export pairs by name.
        pinId: "pin-1",
        lat: 41.51,
        lon: -81.71,
        sourceFolder: ["CAM"],
      },
    ];
    const paths: MapPath[] = [
      {
        id: "path-1",
        name: "Path 1",
        points: [
          { lat: 41.5, lon: -81.7 },
          { lat: 41.52, lon: -81.72 },
        ],
        color: "ltblu",
        sourceFolder: [],
      },
    ];
    const icons = [
      { id: "i1", name: "Car 1", lat: 41.53, lon: -81.73, shape: "car", color: "blue", sourceFolder: [] },
    ];
    const blob = await generateKmz(pins, polygons, paths, cameras, icons, "OHIO", "study.kmz");

    expect(blob).toBeInstanceOf(Blob);
    const [url, init] = authFetchMock.mock.calls[0];
    expect(url).toBe("/api/generate");
    expect(init?.method).toBe("POST");
    // The client-only ids are stripped; the wire keeps the boundary and the
    // camera's own placement, folder included so the export can put it back.
    // A path's colour goes too — it is which style the export draws it with.
    expect(JSON.parse(init?.body as string)).toEqual({
      pins: JSON.parse(JSON.stringify(pins)),
      polygons: [{ name: "Study Area", ring: [{ lat: 41.5, lon: -81.7 }] }],
      paths: [
        {
          name: "Path 1",
          points: [
            { lat: 41.5, lon: -81.7 },
            { lat: 41.52, lon: -81.72 },
          ],
          color: "ltblu",
          sourceFolder: [],
        },
      ],
      cameras: [{ name: "Camera 1", lat: 41.51, lon: -81.71, sourceFolder: ["CAM"] }],
      icons: [
        {
          name: "Car 1",
          lat: 41.53,
          lon: -81.73,
          shape: "car",
          color: "blue",
          sourceFolder: [],
        },
      ],
      region: "OHIO",
      fileName: "study.kmz",
      // Unasked for, so the format the app has always written.
      exportFormat: "kmz",
    });
  });

  it("asks for a plain KML when that is the format chosen", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await generateKmz(pins, [], [], [], [], "OHIO", "study", "kml");

    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.exportFormat).toBe("kml");
  });

  it("leaves an analyst's measurement behind — the export has no field for it", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const measured = [
      {
        ...pins[0],
        pricingDistance: {
          refName: "Atlanta, GA - 18",
          refAt: { lat: 33.749, lon: -84.388 },
          miles: 24.6,
          by: "road" as const,
          run: "pin-to-ref" as const,
          pinAt: { lat: 41.5, lon: -81.7 },
          steps: [
            { maneuver: "Turn left onto", road: "S Wilmington St", turn: "left" as const, miles: 0.05 },
          ],
        },
      },
    ];
    await generateKmz(measured, [], [], [], [], "OHIO", "study.kmz");

    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.pins).toEqual(JSON.parse(JSON.stringify(pins)));
    expect(body.pins[0]).not.toHaveProperty("pricingDistance");
  });

  it("throws rather than handing back an error page as a download", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ detail: "Nothing to export." }, { status: 400 }));
    await expect(generateKmz([], [], [], [], [], "OHIO", "study.kmz")).rejects.toThrow(
      "Nothing to export.",
    );
  });
});

describe("fetchCurrentUser", () => {
  it("returns the user when authenticated", async () => {
    const user = { authenticated: true, samAccountName: "nds-26013", displayName: "G A R" };
    authFetchMock.mockResolvedValue(jsonResponse(user));
    await expect(fetchCurrentUser()).resolves.toMatchObject({ samAccountName: "nds-26013" });
  });

  it("returns null when the payload says not authenticated", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ authenticated: false }));
    await expect(fetchCurrentUser()).resolves.toBeNull();
  });

  it("returns null rather than throwing when the lookup fails", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({}, { status: 500 }));
    await expect(fetchCurrentUser()).resolves.toBeNull();

    authFetchMock.mockRejectedValue(new Error("offline"));
    await expect(fetchCurrentUser()).resolves.toBeNull();
  });
});

describe("postUsage", () => {
  it("posts the name and does not wait for the answer", () => {
    authFetchMock.mockResolvedValue(jsonResponse({}));
    expect(postUsage("TMC-001")).toBeUndefined();

    const [url, init] = authFetchMock.mock.calls[0];
    expect(url).toBe("/api/usage");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ name: "TMC-001" });
  });

  it("swallows a failed ping — usage logging must never surface to the user", async () => {
    authFetchMock.mockRejectedValue(new Error("offline"));
    expect(() => postUsage(null)).not.toThrow();
    // Let the rejected promise settle so an unhandled rejection would show up.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
