/**
 * The standard import template through the route upload — DEV-359.
 *
 * The template's table reads as a route list too: its rows with a Beginning and
 * an End are the routes, each end the junction it names, and the header block
 * above comes back as it does from the location upload (see
 * backend/tests/test_parse.py). What is tested here is that the route upload
 * then fills Configure & Export in the same way the location upload does —
 * standardImportTemplate.test.tsx has the rules in full.
 *
 * A route's ends are always geocoded, so unlike those tests this file needs a
 * map that is ready: a stand-in MapCanvas, a geocoder that places every
 * address it is asked for, and a routing service that is down — which the
 * import already survives by drawing a straight connector.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, ImportMetadata, RoutePair } from "../src/types";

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

// Loaded, so the import will geocode — the map itself is the stand-in below.
vi.mock("../src/maps", () => ({ loadGoogleMaps: vi.fn(async () => {}) }));
vi.mock("../src/components/MapCanvas", () => ({ MapCanvas: () => <div /> }));

import { fetchConfig, parseRouteFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { loadGoogleMaps } from "../src/maps";

const TEMPLATE = "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: TEMPLATE,
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [
    { key: "NOCAL", label: "NoCal" },
    { key: "SOCAL", label: "SoCal" },
    { key: "FL_SE", label: "FL & SE" },
    { key: "NE_MIDATL", label: "NE & Mid Atlantic" },
    { key: "SOUTH_CENTRAL", label: "South Central" },
  ],
};

/** One end of the route, as the backend reads it off the template's row. */
const end = (street: string): CsvRow => ({
  street,
  city: "Newnan",
  state: "GA",
  address: `${street}, Newnan, GA`,
  customId: "",
  lat: null,
  lon: null,
});

/** The template's one route: a stretch of US Alt 27, junction to junction. */
const US_ALT_27: RoutePair = {
  beginning: end("US Alt 27 & Bridge St"),
  ending: end("US Alt 27 & April Ct"),
};

/** Where the stand-in geocoder puts each end. */
const SPOTS: Record<string, { lat: number; lon: number }> = {
  "US Alt 27 & Bridge St, Newnan, GA": { lat: 33.3807, lon: -84.7997 },
  "US Alt 27 & April Ct, Newnan, GA": { lat: 33.386, lon: -84.795 },
};

/** The user's file — FirmTest, as their second screenshot has it. */
const NEWNAN: ImportMetadata = {
  region: "Florida",
  regionKey: "FL_SE",
  studyType: "TMC",
  date: "09.21.2026",
  clientName: "Client",
  firmName: "FirmTest",
  emailSubject: "FW: 23-072 - April Court, Newnan - turning movement counts",
  cityState: "Newnan, GA",
};

const regionPicker = () => screen.getByLabelText("Region") as HTMLSelectElement;
const filenameField = () =>
  screen.getByRole("textbox", { name: "Output filename" }) as HTMLInputElement;
const routeInput = () => document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;
const said = (text: RegExp) => screen.queryAllByText(text).length > 0;

const realFetch = globalThis.fetch;

async function importRoutes(metadata: ImportMetadata | null, fileName = "newnan.xlsx"): Promise<void> {
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [US_ALT_27], metadata });
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
  fireEvent.change(routeInput(), {
    target: { files: [new File(["Region,Florida"], fileName)] },
  });
  await loadEveryLocation();
  // Each end is geocoded and paced, so a route takes a few hundred ms.
  await screen.findAllByText(/1 route added, each with an ATR pin at its middle/, undefined, {
    timeout: 5000,
  });
  // The list rolled Project Setup up as it landed (DEV-375); what the header
  // fills in is in its Configure & Export step, so it is opened again.
  openProjectSetup();
}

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
  // What the import asks of Google Maps: an address looked up.
  class Geocoder {
    geocode(
      request: { address: string },
      done: (results: unknown[], status: string) => void,
    ): void {
      const at = SPOTS[request.address];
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
  // And of OSRM, which is down: the route falls back to a straight connector.
  globalThis.fetch = vi.fn(async () => new Response(null, { status: 503 }));
});

afterAll(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(async () => {
  cleanup();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  // Settled before any upload: an import started on a map still loading is
  // turned away, which is a different test.
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("the template through the route upload", () => {
  it("imports the rows with a Beginning and an End as routes", async () => {
    await importRoutes(NEWNAN);
    expect(said(/1 route added/)).toBe(true);
    expect(said(/failed/)).toBe(false);
  });

  it("fills in Region and the output filename from the header", async () => {
    await importRoutes(NEWNAN);
    expect(regionPicker()).toHaveValue("FL_SE");
    expect(filenameField()).toHaveValue("MAP_FirmTest_Client_Newnan-GA_09.21.2026_v#");
    expect(
      said(
        /From the file header: Region set to FL & SE \(“Florida”\) and output filename filled in — check both in Configure & Export\./,
      ),
    ).toBe(true);
  });

  it("leaves the Region on “— choose —” for one the client's mapping leaves blank", async () => {
    await importRoutes({ ...NEWNAN, region: "NYC", regionKey: "" });
    expect(regionPicker()).toHaveValue("");
    expect(said(/Region left on “— choose —” \(“NYC” is not a region the app maps\)/)).toBe(true);
  });

  it("leaves both alone for a plain route list", async () => {
    await importRoutes(null, "routes.csv");
    expect(regionPicker()).toHaveValue("");
    expect(filenameField()).toHaveValue(TEMPLATE);
    expect(said(/From the file header/)).toBe(false);
  });
});
