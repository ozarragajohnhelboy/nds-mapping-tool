/**
 * Project Setup rolls up once an import lands — DEV-375.
 *
 * A file whose content made it onto the map rolls Project Setup up and unrolls
 * Places and Layers into the room it leaves, so the map and its details get
 * the space. A list waits for the location picker's Load and the import behind
 * it; a cancel, a file that could not be read, or one that put nothing on the
 * map leaves the panels as they were. Rolled up is not taken away: the header
 * opens it again with the upload's line and every setting as they were, and
 * the next import that lands rolls it up again.
 *
 * The map is "ready" here, with the stand-ins locationSelectionApp.test.tsx
 * uses: a stub MapCanvas, a geocoder that knows the route junctions and
 * nothing else, and a routing service that is down.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, RoutePair, ServerPin } from "../src/types";
import { openProjectSetup, projectSetupToggle } from "./projectSetupHelpers";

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

import { fetchConfig, parseCsvFile, parseFile, parseRouteFile } from "../src/api";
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
    { key: "FL_SE", label: "FL & SE" },
    { key: "SOCAL", label: "SoCal" },
  ],
};

/** A prepped row: it carries its coordinates, so it never reaches the geocoder. */
const prepped = (n: number): CsvRow => ({
  street: `Site ${n} St`,
  city: "Newnan",
  state: "GA",
  address: `Site ${n} St, Newnan, GA`,
  customId: "",
  lat: 33.38 + n / 1000,
  lon: -84.79,
});

const SITES = [1, 2, 3].map(prepped);

/** A row with only an address, and one the stand-in geocoder cannot place. */
const NOWHERE: CsvRow = {
  street: "Nowhere Ln",
  city: "Newnan",
  state: "GA",
  address: "Nowhere Ln, Newnan, GA",
  customId: "",
  lat: null,
  lon: null,
};

const serverPin = (origName: string): ServerPin => ({
  lat: 40.6,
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

const toggleOf = (panel: "places" | "layers") =>
  document.getElementById(`${panel}-panel-toggle`)!;
const setupIsOpen = () => projectSetupToggle().getAttribute("aria-expanded") === "true";
const isOpen = (panel: "places" | "layers") =>
  toggleOf(panel).getAttribute("aria-expanded") === "true";
const pinsInput = () =>
  document.querySelector<HTMLInputElement>('input[accept=".kmz,.kml,.csv,.xlsx"]')!;
const routeInput = () => document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;
const picker = () => screen.findByRole("dialog", { name: "Select locations to be loaded in the map:" });
const loadButton = () => screen.getByRole("button", { name: /^Load \(\d+\)$/ });
const regionPicker = () => screen.getByLabelText("Region") as HTMLSelectElement;
const filenameField = () =>
  screen.getByRole("textbox", { name: "Output filename" }) as HTMLInputElement;

/** Drop a location list on the pins upload; resolves once the picker is up. */
async function uploadList(rows: CsvRow[], fileName = "sites.csv"): Promise<HTMLElement> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows, metadata: null });
  fireEvent.change(pinsInput(), {
    target: { files: [new File(["Street,City,State"], fileName, { type: "text/csv" })] },
  });
  return picker();
}

/** Upload a list, load every location in it, and wait for them to land. */
async function importList(rows: CsvRow[], fileName = "sites.csv"): Promise<void> {
  await uploadList(rows, fileName);
  fireEvent.click(loadButton());
  const count = rows.length;
  const file = fileName.replace(/\./g, "\\.");
  await screen.findByText(new RegExp(`${count} locations? added.*Drag ${file} onto My Places`));
}

/** Open a KMZ on the pins upload; it goes straight on, with no picker. */
function openKmz(pins: ServerPin[], fileName = "study.kmz"): void {
  vi.mocked(parseFile).mockResolvedValue({
    pins,
    polygons: [],
    paths: [],
    cameras: [],
    icons: [],
    fileName,
    skipped: 0,
  });
  fireEvent.change(pinsInput(), {
    target: { files: [new File(["<kml/>"], fileName, { type: "application/vnd.google-earth.kmz" })] },
  });
}

async function openRoutes(): Promise<void> {
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
}

/** Drop a route list on the routes upload; resolves once the picker is up. */
async function uploadRoutes(pairs: RoutePair[], fileName = "routes.csv"): Promise<HTMLElement> {
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs, metadata: null });
  fireEvent.change(routeInput(), { target: { files: [new File(["Main Road"], fileName)] } });
  return picker();
}

/** Places starts open; roll it up so an import's unrolling of it can be seen. */
function rollUpPlaces(): void {
  if (isOpen("places")) fireEvent.click(toggleOf("places"));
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
  vi.mocked(parseCsvFile).mockReset();
  vi.mocked(parseFile).mockReset();
  vi.mocked(parseRouteFile).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("a successful import", () => {
  it("starts with Project Setup open and Layers rolled up", () => {
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("of a KMZ rolls Project Setup up and unrolls Places and Layers", async () => {
    rollUpPlaces();
    openKmz([serverPin("First Street"), serverPin("Second Street")]);

    await screen.findAllByText(/Opened study\.kmz/);
    expect(setupIsOpen()).toBe(false);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(true);
    expect(document.getElementById("setup-panel-body")).not.toBeVisible();
  });

  it("of a location list rolls Project Setup up and unrolls Places and Layers", async () => {
    rollUpPlaces();
    await importList(SITES);

    expect(setupIsOpen()).toBe(false);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(true);
  });

  it("counts when only some of the list could be placed", async () => {
    await uploadList([SITES[0], NOWHERE]);
    fireEvent.click(loadButton());

    await screen.findByText(/1 location added\..* 1 failed.*Drag sites\.csv onto My Places/, undefined, {
      timeout: 3000,
    });
    expect(setupIsOpen()).toBe(false);
    expect(isOpen("layers")).toBe(true);
  });
});

describe("the location picker", () => {
  it("leaves Project Setup open while it waits for Load", async () => {
    await uploadList(SITES);
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);

    fireEvent.click(loadButton());
    await screen.findByText(/3 locations added.*Drag sites\.csv onto My Places/);
    expect(setupIsOpen()).toBe(false);
    expect(isOpen("layers")).toBe(true);
  });

  it("cancelled leaves every panel as it was", async () => {
    await uploadList(SITES);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await screen.findByText("Import cancelled — no locations were loaded from sites.csv.");
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("closed by Esc leaves every panel as it was", async () => {
    await uploadList(SITES);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Range from" }), { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("hands focus to Project Setup's header, not to the upload it rolled away", async () => {
    const zone = screen.getByRole("button", { name: "Upload a KMZ, KML, CSV or XLSX file" });
    zone.focus();
    await importList(SITES);

    expect(setupIsOpen()).toBe(false);
    expect(document.activeElement).toBe(projectSetupToggle());
  });
});

describe("an import that adds nothing", () => {
  it("leaves Project Setup open when the list cannot be read", async () => {
    vi.mocked(parseCsvFile).mockRejectedValue(new Error("That file is not a location list."));
    fireEvent.change(pinsInput(), {
      target: { files: [new File(["?"], "broken.csv", { type: "text/csv" })] },
    });

    await screen.findAllByText(/That file is not a location list\./);
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("leaves Project Setup open when the list holds no locations", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({ rows: [], metadata: null });
    fireEvent.change(pinsInput(), {
      target: { files: [new File([""], "empty.csv", { type: "text/csv" })] },
    });

    await screen.findByText("⚠ No locations found in empty.csv.");
    expect(setupIsOpen()).toBe(true);
  });

  it("leaves Project Setup open when not one location could be placed", async () => {
    await uploadList([NOWHERE]);
    fireEvent.click(loadButton());

    await screen.findAllByText(/0 locations added\. 1 failed/, undefined, { timeout: 3000 });
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("leaves Project Setup open when a KMZ cannot be opened", async () => {
    vi.mocked(parseFile).mockRejectedValue(new Error("Not a KMZ we can read."));
    fireEvent.change(pinsInput(), {
      target: { files: [new File(["?"], "broken.kmz")] },
    });

    await screen.findAllByText(/Not a KMZ we can read\./);
    expect(setupIsOpen()).toBe(true);
  });

  it("leaves Project Setup open when a KMZ holds nothing to draw", async () => {
    openKmz([], "empty.kmz");

    await screen.findByText("⚠ Nothing we can map found in empty.kmz.");
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });
});

describe("after it rolls up", () => {
  it("opens again from its header, with the upload's line and every setting kept", async () => {
    await importList(SITES);
    openProjectSetup();
    fireEvent.change(regionPicker(), { target: { value: "SOCAL" } });
    fireEvent.change(filenameField(), { target: { value: "My field survey" } });
    fireEvent.click(screen.getByRole("button", { name: "KML" }));
    fireEvent.click(projectSetupToggle());
    expect(setupIsOpen()).toBe(false);

    fireEvent.click(projectSetupToggle());
    expect(setupIsOpen()).toBe(true);
    expect(screen.getByText(/3 locations added.*Drag sites\.csv onto My Places/)).toBeVisible();
    expect(regionPicker()).toHaveValue("SOCAL");
    expect(filenameField()).toHaveValue("My field survey");
    expect(screen.getByRole("button", { name: "KML" })).toHaveAttribute("aria-pressed", "true");
  });

  it("rolls up again for the next import that lands", async () => {
    await importList(SITES);
    openProjectSetup();
    fireEvent.change(filenameField(), { target: { value: "My field survey" } });

    await importList([prepped(4)], "more.csv");
    expect(setupIsOpen()).toBe(false);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(true);

    openProjectSetup();
    expect(filenameField()).toHaveValue("My field survey");
    expect(screen.getByText(/1 location added.*Drag more\.csv onto My Places/)).toBeVisible();
  });

  it("stays open over a later import that is cancelled", async () => {
    await importList(SITES);
    openProjectSetup();

    await uploadList([prepped(4)], "more.csv");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("Import cancelled — no locations were loaded from more.csv.");
    expect(setupIsOpen()).toBe(true);
  });
});

describe("a route list", () => {
  beforeEach(openRoutes);

  it("rolls Project Setup up once its routes are on the map", async () => {
    rollUpPlaces();
    await uploadRoutes(ROUTES);
    expect(setupIsOpen()).toBe(true);
    fireEvent.click(loadButton());

    await screen.findAllByText(/2 routes added, each with an ATR pin at its middle/, undefined, {
      timeout: 5000,
    });
    expect(setupIsOpen()).toBe(false);
    expect(isOpen("places")).toBe(true);
    expect(isOpen("layers")).toBe(true);
  });

  it("cancelled leaves every panel as it was", async () => {
    await uploadRoutes(ROUTES);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await screen.findByText("Import cancelled - no routes were loaded from routes.csv.");
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });

  it("leaves Project Setup open when not one route could be placed", async () => {
    await uploadRoutes([{ beginning: end("Nowhere Ln & Elm St"), ending: end("Nowhere Ln & Oak St") }]);
    fireEvent.click(loadButton());

    await screen.findAllByText(/0 routes added, each with an ATR pin at its middle\. 1 failed/, undefined, {
      timeout: 5000,
    });
    expect(setupIsOpen()).toBe(true);
    expect(isOpen("layers")).toBe(false);
  });
});
