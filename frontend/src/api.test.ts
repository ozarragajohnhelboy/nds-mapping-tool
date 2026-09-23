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
  saveMyPlaces,
} from "./api";
import { authFetch } from "./auth";
import { newCamera, newIcon, newPath, newPin, newPolygon } from "./types";
import type { Exported, ExportRequest, MapPath } from "./types";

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
  /** The study folders as a document nobody has renamed anything in has them
   *  — what App works out from the pins (see naming.studyFolderNames). */
  const STUDY_FOLDERS = { TMC: "TMC", ATR: "ATR", DWY: "DWY", OTHER: "OTHER" } as const;

  it("sends explicit placement for every kind of exported item", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const moved = <T,>(item: T) => ({ ...item, manualPlacement: true, manualParentPinId: "chosen-pin", container: "file", visible: true });
    await generateKmz({
      pins: [moved(newPin(1, 2, "Pin", "ylw"))],
      polygons: [moved(newPolygon([{ lat: 1, lon: 2 }], "Area"))],
      paths: [moved(newPath([{ lat: 1, lon: 2 }], "Path"))],
      cameras: [moved(newCamera(1, 2, "CAM-001"))],
      icons: [moved(newIcon(1, 2, "Car", "car", "blue"))],
      nodes: [{ key: "file", name: "File", parent: "" }],
      studyFolders: STUDY_FOLDERS,
      region: "NOCAL", fileName: "test", format: "kml",
    });
    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    for (const kind of ["pins", "polygons", "paths", "cameras", "icons"]) {
      expect(body[kind][0].manualPlacement).toBe(true);
      expect(body[kind][0].manualParentPinId).toBe("chosen-pin");
    }
  });

  /**
   * The link a study area is paired by has to survive the wire.
   *
   * Asserted on the request body rather than on what App handed generateKmz:
   * every other test of this feature mocks this module, so a field dropped
   * *here* — between the export request and the JSON — would pass all of them
   * and still reach the backend unlinked, which is exactly how it got dropped
   * once. The pin's own id has to go too, since that is the other half of the
   * pair.
   */
  it("carries a study area's link to its pin, and the pin's id, into the request body", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const pin = { ...newPin(1, 2, "Pin", "ylw"), id: "pin-1" };
    const square = { ...newPolygon([{ lat: 1, lon: 2 }], "Untitled Polygon"), pinId: "pin-1" };
    await generateKmz({
      pins: [filed(pin)],
      polygons: [filed(square)],
      paths: [],
      cameras: [],
      icons: [],
      nodes: [],
      studyFolders: STUDY_FOLDERS,
      region: "NOCAL",
      fileName: "test",
      format: "kmz",
    });
    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.polygons[0].pinId).toBe("pin-1");
    expect(body.pins[0].id).toBe("pin-1");
  });

  /** An area drawn by hand belongs to no pin, and says so by carrying no
   *  link at all rather than an empty one. */
  it("sends no link for an area that is not a study area", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await generateKmz(
      request({ polygons: [filed(newPolygon([{ lat: 1, lon: 2 }], "Site boundary"))] }),
    );
    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.polygons[0]).not.toHaveProperty("pinId");
  });
  const pins = [newPin(41.5, -81.7, "orig", "blue")];
  /** An item as the export request files it: at the top of the document,
   *  ticked — the plainest case. */
  const filed = <T,>(item: T, over: Partial<{ container: string; visible: boolean }> = {}) => ({
    ...item,
    container: "",
    visible: true,
    ...over,
  });
  /** A request for these items and nothing else. */
  const request = (over: Partial<ExportRequest>): ExportRequest => ({
    pins: [],
    polygons: [],
    paths: [],
    cameras: [],
    icons: [],
    nodes: [],
    studyFolders: STUDY_FOLDERS,
    region: "OHIO",
    fileName: "study.kmz",
    format: "kmz",
    ...over,
  });

  it("posts the pins as JSON and returns the blob", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    const polygons = [
      filed({ id: "poly-1", name: "Study Area", ring: [{ lat: 41.5, lon: -81.7 }] }, { container: "site-a" }),
    ];
    const cameras = [
      filed({
        id: "cam-1",
        name: "Camera 1",
        // Client-side bookkeeping, like the id — the export pairs by name.
        pinId: "pin-1",
        lat: 41.51,
        lon: -81.71,
        sourceFolder: ["CAM"],
      }),
    ];
    const paths: Exported<MapPath>[] = [
      filed(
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
        { visible: false },
      ),
    ];
    const icons = [
      filed({ id: "i1", name: "Car 1", lat: 41.53, lon: -81.73, shape: "car", color: "blue", sourceFolder: [] }),
    ];
    const nodes = [{ key: "site-a", name: "Site A", parent: "" }];
    const blob = await generateKmz(
      request({ pins: pins.map((pin) => filed(pin)), polygons, paths, cameras, icons, nodes }),
    );

    expect(blob).toBeInstanceOf(Blob);
    const [url, init] = authFetchMock.mock.calls[0];
    expect(url).toBe("/api/generate");
    expect(init?.method).toBe("POST");
    // The client-only ids are stripped; the wire keeps the boundary and the
    // camera's own placement, folder included so the export can put it back,
    // and every item says where in the tree it is filed, whether its row is
    // ticked, and whether the analyst filed it there by hand (placed). A
    // path's colour goes too — it is which style the export draws it with.
    expect(JSON.parse(init?.body as string)).toEqual({
      pins: JSON.parse(JSON.stringify(pins.map((pin) => filed(pin)))),
      polygons: [
        {
          name: "Study Area",
          ring: [{ lat: 41.5, lon: -81.7 }],
          container: "site-a",
          visible: true,
          placed: false,
        },
      ],
      paths: [
        {
          name: "Path 1",
          points: [
            { lat: 41.5, lon: -81.7 },
            { lat: 41.52, lon: -81.72 },
          ],
          color: "ltblu",
          sourceFolder: [],
          container: "",
          visible: false,
          placed: false,
        },
      ],
      cameras: [
        {
          name: "Camera 1",
          lat: 41.51,
          lon: -81.71,
          sourceFolder: ["CAM"],
          container: "",
          visible: true,
          placed: false,
        },
      ],
      icons: [
        {
          name: "Car 1",
          lat: 41.53,
          lon: -81.73,
          shape: "car",
          color: "blue",
          sourceFolder: [],
          container: "",
          visible: true,
        },
      ],
      nodes,
      studyFolders: STUDY_FOLDERS,
      region: "OHIO",
      fileName: "study.kmz",
      exportFormat: "kmz",
    });
  });

  it("asks for a plain KML when that is the format chosen", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await generateKmz(request({ pins: pins.map((pin) => filed(pin)), fileName: "study", format: "kml" }));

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
          // The road's shape, drawn on the map and never written anywhere.
          geometry: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
        },
      },
    ];
    await generateKmz(request({ pins: measured.map((pin) => filed(pin)) }));

    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.pins).toEqual(JSON.parse(JSON.stringify(pins.map((pin) => filed(pin)))));
    expect(body.pins[0]).not.toHaveProperty("pricingDistance");
    expect(JSON.stringify(body)).not.toContain("_p~iF");
  });

  it("throws rather than handing back an error page as a download", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ detail: "Nothing to export." }, { status: 400 }));
    await expect(generateKmz(request({}))).rejects.toThrow("Nothing to export.");
  });
});

describe("saveMyPlaces", () => {
  it("leaves an analyst's measurement behind, road shape and all — it is retaken, never restored", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ saved: true }));
    const pin = {
      ...newPin(41.5, -81.7, "orig", "blue"),
      pricingDistance: {
        refName: "Atlanta, GA - 18",
        refAt: { lat: 33.749, lon: -84.388 },
        miles: 24.6,
        by: "road" as const,
        run: "pin-to-ref" as const,
        pinAt: { lat: 41.5, lon: -81.7 },
        geometry: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
      },
    };
    await saveMyPlaces({
      pins: [pin],
      polygons: [],
      paths: [],
      cameras: [],
      icons: [],
      routes: [],
      region: "OHIO",
      files: [],
      folders: [],
    });

    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.pins[0]).not.toHaveProperty("pricingDistance");
    expect(JSON.stringify(body)).not.toContain("_p~iF");
  });

  it("leaves what an upload said about ticking behind — the panel's boxes are the truth now", async () => {
    authFetchMock.mockResolvedValue(jsonResponse({ saved: true }));
    await saveMyPlaces({
      pins: [{ ...newPin(41.5, -81.7, "orig", "blue"), visible: false }],
      polygons: [{ ...newPolygon([{ lat: 1, lon: 1 }], "Area"), visible: false }],
      paths: [],
      cameras: [],
      icons: [],
      routes: [],
      region: "OHIO",
      files: [],
      folders: [],
    });

    const body = JSON.parse(authFetchMock.mock.calls[0][1]?.body as string);
    expect(body.pins[0]).not.toHaveProperty("visible");
    expect(body.polygons[0]).not.toHaveProperty("visible");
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
