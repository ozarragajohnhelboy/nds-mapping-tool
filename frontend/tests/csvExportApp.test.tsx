/**
 * The CSV export through the real App — DEV-366.
 *
 * CSV sits beside KMZ and KML in Configure & Export, and Generate & Download
 * with it chosen asks the backend for the CSV under the output filename. First
 * it looks up whatever each pin's import left out — a list imported as
 * coordinates alone has no city, county or streets — and sends that with the
 * pins; the lookups are kept, so the next export asks nothing again. KMZ and
 * KML exports look nothing up.
 *
 * The table itself — columns, order, "null" — is built by the backend and
 * tested in backend/tests/test_csv_export.py; the lookup's rules are
 * placeDetails.test.ts's. Here the map is "ready": a stand-in MapCanvas, a
 * geocoder that knows one town, and a road network with two streets in it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, ExportRequest } from "../src/types";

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
vi.mock("../src/components/MapCanvas", () => ({ MapCanvas: () => <div /> }));

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { loadGoogleMaps } from "../src/maps";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "MAP_Firm_Client_Newnan-GA_09.24.2026_v1",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml", "csv"],
  defaultExportFormat: "kmz",
  regions: [{ key: "FL_SE", label: "FL & SE" }],
};

/** A row of a list that gives coordinates and little else. */
const prepped = (street: string, lat: number, lon: number, more: Partial<CsvRow> = {}): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
  ...more,
});

/** Coordinates alone, as the Newnan list the ticket shows. */
const BARE = [prepped("", 33.380473, -84.798736), prepped("", 33.3812, -84.7991)];

/** One the client described in full: nothing to look up. */
const DESCRIBED = prepped("Jackson St & Broad St", 33.3809, -84.7993, {
  city: "Newnan",
  county: "Coweta County",
  state: "GA",
  mainStreet: "Jackson St",
  secondaryStreet: "Broad St",
});

/** A row of the user's test list: an address, placed by the geocoder. */
const RAMPS: CsvRow = {
  street: "US Alt 27 & I-85 NB Ramps",
  city: "Newnan",
  state: "GA",
  address: "US Alt 27 & I-85 NB Ramps, Newnan, GA",
  customId: "",
  lat: null,
  lon: null,
  mainStreet: "US Alt 27",
  secondaryStreet: "I-85 NB Ramps",
};

/** Where the stand-in geocoder puts each address it is asked for. */
const PLACED: Record<string, { lat: number; lon: number }> = {
  [RAMPS.address]: { lat: 33.0663059, lon: -84.571826 },
};

/** Every location the stand-in geocoder is asked about. */
const lookups: { lat: number; lng: number }[] = [];

const realFetch = globalThis.fetch;

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];
const said = (text: RegExp) => screen.queryAllByText(text).length > 0;

async function start(): Promise<void> {
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
}

async function importRows(rows: CsvRow[]): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "newnan.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(new RegExp(`${rows.length} locations? added`));
}

async function exportAs(format: "KMZ" | "KML" | "CSV"): Promise<void> {
  const user = userEvent.setup();
  const before = vi.mocked(generateKmz).mock.calls.length;
  openProjectSetup();
  await user.click(screen.getByRole("button", { name: format }));
  if ((screen.getByLabelText("Region") as HTMLSelectElement).value === "") {
    await user.selectOptions(screen.getByLabelText("Region"), "FL_SE");
  }
  await user.click(screen.getByRole("button", { name: `Generate & Download ${format}` }));
  await waitFor(() => expect(vi.mocked(generateKmz).mock.calls.length).toBe(before + 1), {
    timeout: 5000,
  });
  await screen.findByRole("button", { name: `Generate & Download ${format}` });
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
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  // Google, which knows where everything in Newnan is — and, asked for the
  // I-85 ramps by address, can only offer a stretch of road 40 km away in
  // Meriwether County, as it did with the user's test list.
  class Geocoder {
    geocode(
      request: { address?: string; location?: { lat: number; lng: number } },
      done: (results: unknown[], status: string) => void,
    ): void {
      if (request.address !== undefined) {
        const at = PLACED[request.address];
        if (!at) return done([], "ZERO_RESULTS");
        return done(
          [
            {
              geometry: { location: { lat: () => at.lat, lng: () => at.lon } },
              formatted_address: "GA-85, Georgia, USA",
              address_components: [
                { long_name: "Georgia 85", short_name: "GA-85", types: ["route"] },
                { long_name: "Georgia", short_name: "GA", types: ["administrative_area_level_1"] },
              ],
            },
          ],
          "OK",
        );
      }
      const location = request.location!;
      lookups.push(location);
      const inGay = location.lat < 33.2;
      done(
        [
          {
            address_components: [
              { long_name: inGay ? "Oakland Road" : "Jackson Street", short_name: inGay ? "Oakland Rd" : "Jackson St", types: ["route"] },
              { long_name: inGay ? "Gay" : "Newnan", short_name: "", types: ["locality"] },
              { long_name: inGay ? "Meriwether County" : "Coweta County", short_name: "", types: ["administrative_area_level_2"] },
              { long_name: "Georgia", short_name: "GA", types: ["administrative_area_level_1"] },
            ],
          },
        ],
        "OK",
      );
    }
  }
  (globalThis as unknown as { google: unknown }).google = { maps: { Geocoder } };
  // And the road network: every point is where Jackson St meets Broad St.
  globalThis.fetch = vi.fn(async () =>
    new Response(
      JSON.stringify({
        code: "Ok",
        waypoints: [
          { name: "Jackson Street", distance: 3 },
          { name: "Broad Street", distance: 9 },
        ],
      }),
    ),
  );
});

afterAll(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(() => {
  cleanup();
  localStorage.clear();
  lookups.length = 0;
  vi.mocked(generateKmz).mockReset();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["Order,Name"]));
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  vi.mocked(loadGoogleMaps).mockImplementation(async () => google);
});

describe("Configure & Export", () => {
  it("offers CSV beside KMZ and KML", async () => {
    await start();
    await importRows(BARE);
    openProjectSetup();
    for (const format of ["KMZ", "KML", "CSV"]) {
      expect(screen.getByRole("button", { name: format })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole("button", { name: "CSV" }));
    expect(screen.getByRole("button", { name: "CSV" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Generate & Download CSV" })).toBeInTheDocument();
    expect(said(/A table with one row per pin/)).toBe(true);
  });
});

describe("Generate & Download with CSV chosen", () => {
  it("asks for a CSV under the output filename", async () => {
    await start();
    await importRows(BARE);
    await exportAs("CSV");
    expect(exportRequest().format).toBe("csv");
    expect(exportRequest().fileName).toBe("MAP_Firm_Client_Newnan-GA_09.24.2026_v1");
    expect(said(/Saved as MAP_Firm_Client_Newnan-GA_09\.24\.2026_v1\.csv — 2 TMC, 0 ATR/)).toBe(true);
  });

  it("sends every pin with what was looked up for the details its import left out", async () => {
    await start();
    await importRows(BARE);
    await exportAs("CSV");
    expect(lookups).toEqual([
      { lat: 33.380473, lng: -84.798736 },
      { lat: 33.3812, lng: -84.7991 },
    ]);
    expect(exportRequest().pins.map((pin) => pin.placeLookup)).toEqual([
      {
        at: { lat: 33.380473, lon: -84.798736 },
        city: "Newnan",
        county: "Coweta County",
        state: "GA",
        mainStreet: "Jackson St",
        secondaryStreet: "Broad St",
        tertiaryStreet: "",
      },
      expect.objectContaining({ at: { lat: 33.3812, lon: -84.7991 }, city: "Newnan" }),
    ]);
  });

  it("sends what the import said, and looks nothing up for a pin it described in full", async () => {
    await start();
    await importRows([DESCRIBED]);
    await exportAs("CSV");
    expect(lookups).toEqual([]);
    expect(exportRequest().pins[0].place).toEqual({
      city: "Newnan",
      county: "Coweta County",
      state: "GA",
      mainStreet: "Jackson St",
      secondaryStreet: "Broad St",
      tertiaryStreet: "",
    });
  });

  it("asks about the point an address was placed at, not what Google said of the address", async () => {
    await start();
    await importRows([RAMPS]);
    await exportAs("CSV");
    // Placing the pin said nothing of its county; the point is in Meriwether.
    expect(lookups).toEqual([{ lat: 33.0663059, lng: -84.571826 }]);
    const [pin] = exportRequest().pins;
    expect(pin.placeLookup).toEqual(
      expect.objectContaining({ county: "Meriwether County", state: "GA" }),
    );
    // What the list said still comes first.
    expect(pin.place).toEqual(
      expect.objectContaining({ city: "Newnan", mainStreet: "US Alt 27", secondaryStreet: "I-85 NB Ramps" }),
    );
  });

  it("keeps the lookups, so the next export asks nothing again", async () => {
    await start();
    await importRows(BARE);
    await exportAs("CSV");
    expect(lookups).toHaveLength(2);
    await exportAs("CSV");
    expect(lookups).toHaveLength(2);
    expect(exportRequest().pins.every((pin) => pin.placeLookup?.county === "Coweta County")).toBe(true);
  });
});

describe("KMZ and KML", () => {
  it("are written as they always were, looking nothing up", async () => {
    await start();
    await importRows(BARE);
    await exportAs("KMZ");
    expect(exportRequest().format).toBe("kmz");
    await exportAs("KML");
    expect(exportRequest().format).toBe("kml");
    expect(lookups).toEqual([]);
    expect(exportRequest().pins.some((pin) => pin.placeLookup)).toBe(false);
  });
});

describe("without Google Maps", () => {
  it("still writes the CSV, and says what could not be looked up", async () => {
    vi.mocked(loadGoogleMaps).mockImplementation(async () => {
      throw new Error("no Google Maps");
    });
    await start();
    await importRows(BARE);
    await exportAs("CSV");
    expect(exportRequest().format).toBe("csv");
    expect(lookups).toEqual([]);
    expect(said(/2 pins could not be looked up — Google Maps isn't available/)).toBe(true);
  });
});
