/**
 * What an import asks the map to frame — DEV-378.
 *
 * Once an import has put something on the map it asks the map, once, to
 * frame exactly that: the pins made from the rows the analyst picked (and a
 * route list's routes with them) — not the pins already there. A cancelled
 * import, one that failed, or one that placed nothing asks for nothing, so the
 * view stays where it was. When and how the map frames a request is
 * mapFraming's (see mapFraming.test.ts and mapFramingHook.test.tsx); this is
 * the app's half, read off the props the map is handed.
 *
 * The map is "ready" here, with the stand-ins collapseSetupAfterImportApp uses:
 * a stub MapCanvas, a geocoder that knows the route junctions and nothing else,
 * and a routing service that is down.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { FitRequest } from "../src/mapFraming";
import type { AppConfig, CsvRow, MapRoute, Pin, RoutePair, ServerPin } from "../src/types";
import { openProjectSetup } from "./projectSetupHelpers";

const canvas = vi.hoisted(() => ({
  props: null as null | { fitRequest: FitRequest | null; pins: Pin[]; routes: MapRoute[] },
}));

vi.mock("../src/api", () => ({
  fetchConfig: vi.fn(),
  fetchCurrentUser: vi.fn(async () => null),
  fetchReferenceLayer: vi.fn(async () => null),
  parseFile: vi.fn(),
  parseCsvFile: vi.fn(),
  parseRouteFile: vi.fn(),
  generateKmz: vi.fn(),
  postUsage: vi.fn(),
  fetchMyPlaces: vi.fn(async () => ({ saved: false, document: null })),
  saveMyPlaces: vi.fn(async () => {}),
}));

vi.mock("../src/maps", () => ({ loadGoogleMaps: vi.fn(async () => {}) }));
vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: NonNullable<typeof canvas.props>) => {
    canvas.props = props;
    return <div />;
  },
}));

import { fetchConfig, parseCsvFile, parseFile, parseRouteFile } from "../src/api";
import { loadGoogleMaps } from "../src/maps";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [{ key: "FL_SE", label: "FL & SE" }],
};

/** A prepped row: it carries its coordinates, so it never reaches the geocoder. */
const prepped = (n: number, lat = 33.38 + n / 1000): CsvRow => ({
  street: `Site ${n} St`,
  city: "Newnan",
  state: "GA",
  address: `Site ${n} St, Newnan, GA`,
  customId: "",
  lat,
  lon: -84.79,
});

/** A row with only an address, and one the stand-in geocoder cannot place. */
const nowhere = (n: number): CsvRow => ({
  street: `Nowhere ${n} Ln`,
  city: "Newnan",
  state: "GA",
  address: `Nowhere ${n} Ln, Newnan, GA`,
  customId: "",
  lat: null,
  lon: null,
});

const serverPin = (origName: string, lat: number): ServerPin => ({
  lat,
  lon: -73.9,
  origName,
  type: "TMC",
  label: "",
  customId: "",
  nameOverride: "",
  persons: 1,
  cameraCount: null,
  locationNotes: "",
  tmcDuration: "",
  atrVolume: false,
  atrClass: false,
  atrSpeed: false,
  atrLarge: false,
  atrColorKey: "red",
  otherColorKey: "blue",
  otherSuffix: "",
  sourceName: "",
  sourceColorKey: "",
  sourceFolder: [],
  description: "",
});

/** One end of a route, as the backend reads it off a route list's row. */
const end = (street: string): CsvRow => ({
  street,
  city: "Hyde Park",
  state: "NY",
  address: `${street}, Hyde Park, NY`,
  customId: "",
  lat: null,
  lon: null,
});

const ROUTES: RoutePair[] = [1, 2].map((n) => ({
  beginning: end(`Creek Rd & Cross ${n}`),
  ending: end(`Creek Rd & Cross ${n + 1}`),
}));

/** Where the stand-in geocoder puts each junction; anything else is not found. */
const spotFor = (address: string) => {
  const match = /Cross (\d+),/.exec(address);
  return match ? { lat: 41.7 + Number(match[1]) / 100, lon: -73.93 } : null;
};

const fitRequest = () => canvas.props!.fitRequest;
const pinsOnMap = () => canvas.props!.pins;
const pinIds = (pins: Pin[]) => pins.map((pin) => pin.id);
/** The pins on the map now that were not in `before`. */
const pinsSince = (before: string[]) => pinsOnMap().filter((pin) => !before.includes(pin.id));

const pinsInput = () =>
  document.querySelector<HTMLInputElement>('input[accept=".kmz,.kml,.csv,.xlsx"]')!;
const routeInput = () => document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;
const picker = () => screen.findByRole("dialog", { name: "Select locations to be loaded in the map:" });
const loadButton = () => screen.getByRole("button", { name: /^Load \(\d+\)$/ });

/** Drop a location list on the pins upload; resolves once the picker is up. */
async function uploadList(rows: CsvRow[], fileName = "sites.csv"): Promise<HTMLElement> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows, metadata: null });
  fireEvent.change(pinsInput(), {
    target: { files: [new File(["Street,City,State"], fileName, { type: "text/csv" })] },
  });
  return picker();
}

/** Wait for a list's import to land: "N locations added", and where they went. */
async function landed(count: number, fileName = "sites.csv"): Promise<void> {
  const file = fileName.replace(/\./g, "\\.");
  await screen.findByText(new RegExp(`${count} locations? added.*Drag ${file} onto My Places`), undefined, {
    timeout: 10_000,
  });
}

/** Upload a list, load every location in it, and wait for them to land. */
async function importList(rows: CsvRow[], fileName = "sites.csv"): Promise<void> {
  await uploadList(rows, fileName);
  fireEvent.click(loadButton());
  await landed(rows.length, fileName);
}

async function openRoutes(): Promise<void> {
  // A list that landed before rolled Project Setup, and the tabs in it, up.
  openProjectSetup();
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
}

/** Drop a route list on the routes upload; resolves once the picker is up. */
async function uploadRoutes(pairs: RoutePair[], fileName = "routes.csv"): Promise<HTMLElement> {
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs, metadata: null });
  fireEvent.change(routeInput(), { target: { files: [new File(["Main Road"], fileName)] } });
  return picker();
}

const realFetch = globalThis.fetch;

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => {};
  class Geocoder {
    geocode(
      request: { address: string },
      done: (results: unknown[], status: string) => void,
    ): void {
      const at = spotFor(request.address);
      if (!at) return done([], "ZERO_RESULTS");
      done(
        [
          {
            geometry: { location: { lat: () => at.lat, lng: () => at.lon } },
            formatted_address: request.address,
          },
        ],
        "OK",
      );
    }
  }
  (globalThis as unknown as { google: unknown }).google = { maps: { Geocoder } };
  globalThis.fetch = vi.fn(async () => new Response(null, { status: 503 }));
});

afterAll(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(async () => {
  cleanup();
  canvas.props = null;
  vi.mocked(parseCsvFile).mockReset();
  vi.mocked(parseFile).mockReset();
  vi.mocked(parseRouteFile).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("a location list that lands", () => {
  it("asks the map to frame every pin it placed", async () => {
    expect(fitRequest()).toBeNull();
    await importList([1, 2, 3].map((n) => prepped(n)));

    expect(pinsOnMap()).toHaveLength(3);
    expect(fitRequest()!.itemIds).toEqual(pinIds(pinsOnMap()));
  });

  it("frames its own pins and none of those already on the map", async () => {
    await importList([prepped(1), prepped(2)], "first.csv");
    const before = pinIds(pinsOnMap());
    const first = fitRequest()!;

    await importList([prepped(3, 34.1), prepped(4, 34.2), prepped(5, 34.3)], "second.csv");

    const added = pinsSince(before);
    expect(added.map((pin) => pin.lat)).toEqual([34.1, 34.2, 34.3]);
    expect(fitRequest()!.itemIds).toEqual(pinIds(added));
    expect(fitRequest()!.id).not.toBe(first.id);
  });

  it("frames only the locations picked out of the file", async () => {
    await uploadList([1, 2, 3, 4, 5].map((n) => prepped(n)));
    fireEvent.change(screen.getByRole("textbox", { name: "Range from" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Range to" }), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Load (2)" }));
    await landed(2);

    expect(pinsOnMap().map((pin) => pin.lat)).toEqual([prepped(2).lat, prepped(3).lat]);
    expect(fitRequest()!.itemIds).toEqual(pinIds(pinsOnMap()));
  });

  it("frames a single location on its own", async () => {
    await importList([prepped(1)], "first.csv");
    const before = pinIds(pinsOnMap());

    await importList([prepped(7, 35)], "one.csv");

    const [added] = pinsSince(before);
    expect(fitRequest()!.itemIds).toEqual([added.id]);
  });

  it("frames only the rows that could be placed", async () => {
    await uploadList([prepped(1), nowhere(1), prepped(2)]);
    fireEvent.click(loadButton());
    await screen.findByText(/2 locations added\..* 1 failed.*Drag sites\.csv onto My Places/, undefined, {
      timeout: 10_000,
    });

    expect(fitRequest()!.itemIds).toEqual(pinIds(pinsOnMap()));
    expect(fitRequest()!.itemIds).toHaveLength(2);
  });

  it("asks once — the request stays the same as the analyst carries on", async () => {
    await importList([1, 2, 3].map((n) => prepped(n)));
    const request = fitRequest();

    // Remove one of them, which hands the map a changed set of pins.
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove pin / })[0]);
    await waitFor(() => expect(pinsOnMap()).toHaveLength(2));

    expect(fitRequest()).toBe(request);
  });
});

describe("an import that places nothing", () => {
  it("cancelled from the picker asks for nothing", async () => {
    await importList([prepped(1)], "first.csv");
    const request = fitRequest();

    await uploadList([prepped(2), prepped(3)], "second.csv");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("Import cancelled — no locations were loaded from second.csv.");

    expect(fitRequest()).toBe(request);
  });

  it("whose every row failed asks for nothing", async () => {
    await uploadList([nowhere(1), nowhere(2)]);
    fireEvent.click(loadButton());
    await screen.findAllByText(/0 locations added\..* 2 failed/, undefined, { timeout: 10_000 });

    expect(fitRequest()).toBeNull();
  });

  it("that could not be read asks for nothing", async () => {
    vi.mocked(parseCsvFile).mockRejectedValue(new Error("Could not read sites.csv"));
    fireEvent.change(pinsInput(), {
      target: { files: [new File(["?"], "sites.csv", { type: "text/csv" })] },
    });
    await screen.findAllByText(/Could not read sites\.csv/);

    expect(fitRequest()).toBeNull();
  });

  it("holding no locations asks for nothing", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({ rows: [], metadata: null });
    fireEvent.change(pinsInput(), {
      target: { files: [new File(["Street"], "empty.csv", { type: "text/csv" })] },
    });
    await screen.findByText("⚠ No locations found in empty.csv.");

    expect(fitRequest()).toBeNull();
  });
});

describe("a route list that lands", () => {
  it("frames its ATR pins and the routes they stand on", async () => {
    await importList([prepped(1)], "first.csv");
    const before = pinIds(pinsOnMap());

    await openRoutes();
    await uploadRoutes(ROUTES);
    fireEvent.click(loadButton());
    await screen.findAllByText(/2 routes added/, undefined, { timeout: 10_000 });

    const added = pinsSince(before);
    expect(added).toHaveLength(2);
    expect(fitRequest()!.itemIds).toEqual([
      ...pinIds(added),
      ...canvas.props!.routes.map((route) => route.id),
    ]);
  });

  it("cancelled from the picker asks for nothing", async () => {
    await openRoutes();
    await uploadRoutes(ROUTES);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("Import cancelled - no routes were loaded from routes.csv.");

    expect(fitRequest()).toBeNull();
  });
});

describe("a KMZ that opens", () => {
  it("frames what the file brought, and not what was already there", async () => {
    await importList([prepped(1)], "first.csv");
    const before = pinIds(pinsOnMap());

    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("First Street", 40.6), serverPin("Second Street", 40.7)],
      polygons: [],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "study.kmz",
      skipped: 0,
    });
    fireEvent.change(pinsInput(), {
      target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
    });
    await screen.findAllByText(/Opened study\.kmz/);

    expect(fitRequest()!.itemIds).toEqual(pinIds(pinsSince(before)));
  });
});
