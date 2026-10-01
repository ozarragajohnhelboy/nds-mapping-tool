/**
 * Picking which of a file's locations to load, through the real App — DEV-368.
 *
 * Both uploads read the whole file first, then ask: nothing is placed, routed
 * or filed until the analyst clicks Load, only the ticked locations come in —
 * in file order, through the import as it always was — and Cancel leaves the
 * map exactly as it was. The picker's own rules are
 * locationSelectionModal.test.tsx.
 *
 * Routes are always geocoded, so the map here is "ready", with the stand-ins
 * standardImportTemplateRoutes.test.tsx uses: a stub MapCanvas, a geocoder that
 * places every address it knows, and a routing service that is down (the
 * import draws a straight connector instead). Location lists come in prepped —
 * carrying their coordinates — so they never reach the geocoder at all.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, ImportMetadata, RoutePair } from "../src/types";
import { openProjectSetup } from "./projectSetupHelpers";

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

import { fetchConfig, parseCsvFile, parseRouteFile } from "../src/api";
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

/** A prepped row, tagged with the client's id so its pin can be told apart. */
const prepped = (n: number): CsvRow => ({
  street: `Site ${n} St`,
  city: "Newnan",
  state: "GA",
  address: `Site ${n} St, Newnan, GA`,
  customId: `C${n}`,
  lat: 33.38 + n / 1000,
  lon: -84.79,
});

const SITES = [1, 2, 3, 4, 5].map(prepped);

const NEWNAN: ImportMetadata = {
  region: "Florida",
  regionKey: "FL_SE",
  studyType: "TMC",
  date: "09.21.2026",
  clientName: "Client",
  firmName: "Firm",
  emailSubject: "Counts",
  cityState: "Newnan, GA",
};

/** One end of a route, as the backend reads it off a route list's row. */
const end = (street: string, customId: string): CsvRow => ({
  street,
  city: "Hyde Park",
  state: "NY",
  address: `${street}, Hyde Park, NY`,
  customId,
  lat: null,
  lon: null,
});

/** Route n runs along Creek Rd from cross street n to cross street n + 1. */
const route = (n: number): RoutePair => ({
  beginning: end(`Creek Rd & Cross ${n}`, `R${n}`),
  ending: end(`Creek Rd & Cross ${n + 1}`, `R${n}`),
});

const ROUTES = [1, 2, 3].map(route);

/** Where the stand-in geocoder puts each junction: a step north per street. */
const spotFor = (address: string) => {
  const match = /Cross (\d+),/.exec(address);
  return match ? { lat: 41.7 + Number(match[1]) / 100, lon: -73.93 } : null;
};
const geocoded: string[] = [];

const pinsInput = () =>
  document.querySelector<HTMLInputElement>('input[accept=".kmz,.kml,.csv,.xlsx"]')!;
const routeInput = () => document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;
const picker = () => screen.findByRole("dialog", { name: "Select locations to be loaded in the map:" });
const loadButton = () => screen.getByRole("button", { name: /^Load \(\d+\)$/ });
const box = (n: number) => screen.getByRole("checkbox", { name: new RegExp(`^Location ${n}: `) });
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const regionPicker = () => screen.getByLabelText("Region") as HTMLSelectElement;
const filenameField = () =>
  screen.getByRole("textbox", { name: "Output filename" }) as HTMLInputElement;
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );
const routeNames = () =>
  Array.from(document.querySelectorAll(".route-card-title strong")).map((el) => el.textContent);

/** Drop a location list on the pins upload; resolves once the picker is up. */
async function uploadList(
  rows: CsvRow[],
  fileName = "sites.csv",
  metadata: ImportMetadata | null = null,
): Promise<HTMLElement> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows, metadata });
  fireEvent.change(pinsInput(), {
    target: { files: [new File(["Street,City,State"], fileName, { type: "text/csv" })] },
  });
  return picker();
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
      geocoded.push(request.address);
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
  geocoded.length = 0;
  vi.mocked(parseCsvFile).mockReset();
  vi.mocked(parseRouteFile).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("a location list", () => {
  it("is read and listed before anything goes on the map", async () => {
    const dialog = await uploadList(SITES);

    expect(
      within(dialog)
        .getAllByRole("checkbox", { name: /^Location \d+: / })
        .map((el) => el.getAttribute("aria-label")),
    ).toEqual([
      "Location 1: Site 1 St",
      "Location 2: Site 2 St",
      "Location 3: Site 3 St",
      "Location 4: Site 4 St",
      "Location 5: Site 5 St",
    ]);
    expect(within(dialog).getByText("Newnan, GA · ID C3")).toBeInTheDocument();
    expect(pinNames()).toEqual([]);
    expect(undoButton()).toBeDisabled();
    expect(screen.getByText("Choose which locations to load from sites.csv…")).toBeInTheDocument();
  });

  it("loads every location when nothing is changed", async () => {
    await uploadList(SITES);
    fireEvent.click(loadButton());

    await screen.findAllByText(/5 locations added/);
    expect(pinNames()).toEqual(["TMC-001 C1", "TMC-002 C2", "TMC-003 C3", "TMC-004 C4", "TMC-005 C5"]);
  });

  it("loads only a range, in file order", async () => {
    await uploadList(SITES);
    fireEvent.change(screen.getByRole("textbox", { name: "Range from" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Range to" }), { target: { value: "4" } });
    expect(loadButton()).toHaveTextContent("Load (3)");
    fireEvent.click(loadButton());

    await screen.findAllByText(/3 locations added/);
    expect(pinNames()).toEqual(["TMC-001 C2", "TMC-002 C3", "TMC-003 C4"]);
  });

  it("loads a range adjusted by hand, still in file order", async () => {
    const user = userEvent.setup({ delay: null });
    await uploadList(SITES);
    fireEvent.change(screen.getByRole("textbox", { name: "Range from" }), { target: { value: "3" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Range to" }), { target: { value: "4" } });
    await user.click(box(1));
    await user.click(box(4));
    await user.click(loadButton());

    await screen.findAllByText(/2 locations added/);
    expect(pinNames()).toEqual(["TMC-001 C1", "TMC-002 C3"]);
  });

  it("is still one undo step, and one file in Places", async () => {
    const user = userEvent.setup({ delay: null });
    await uploadList(SITES, "picked.csv");
    await user.click(box(2));
    await user.click(loadButton());

    await screen.findAllByText(/4 locations added/);
    expect(undoButton()).toHaveAccessibleName("Undo adding 4 locations");
    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual([]));
  });

  /** The header is the file's, not a location's: it applies whichever are picked. */
  it("fills in Region and the output filename from the header, whichever locations are picked", async () => {
    const user = userEvent.setup({ delay: null });
    await uploadList(SITES, "newnan.csv", NEWNAN);
    fireEvent.change(screen.getByRole("textbox", { name: "Range from" }), { target: { value: "5" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Range to" }), { target: { value: "5" } });
    await user.click(loadButton());

    await screen.findAllByText(/1 location added/);
    expect(pinNames()).toEqual(["TMC-001 C5"]);
    openProjectSetup();
    expect(regionPicker()).toHaveValue("FL_SE");
    expect(filenameField()).toHaveValue("MAP_Firm_Client_Newnan-GA_09.21.2026_v#");
  });

  describe("cancelled", () => {
    /** One location on the map first, so there is something to leave alone. */
    async function oneLoaded(): Promise<void> {
      await uploadList([SITES[0]], "first.csv");
      fireEvent.click(loadButton());
      await screen.findAllByText(/1 location added/);
    }

    it("adds nothing and leaves the pins already there as they were", async () => {
      const user = userEvent.setup({ delay: null });
      await oneLoaded();
      await uploadList(SITES, "second.csv", NEWNAN);
      await user.click(screen.getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(pinNames()).toEqual(["TMC-001 C1"]);
      expect(undoButton()).toHaveAccessibleName("Undo adding 1 location");
      // The header of a file not loaded fills nothing in.
      openProjectSetup();
      expect(regionPicker()).toHaveValue("");
      expect(filenameField()).toHaveValue(TEMPLATE);
      expect(
        screen.getByText("Import cancelled — no locations were loaded from second.csv."),
      ).toBeInTheDocument();
    });

    it("by Esc, the same way", async () => {
      await oneLoaded();
      await uploadList(SITES, "second.csv");
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Range from" }), { key: "Escape" });

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(pinNames()).toEqual(["TMC-001 C1"]);
    });

    it("and the next file can be uploaded straight after", async () => {
      await uploadList(SITES, "second.csv");
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      await uploadList([SITES[1]], "third.csv");
      fireEvent.click(loadButton());
      await screen.findAllByText(/1 location added/);
      expect(pinNames()).toEqual(["TMC-001 C2"]);
    });
  });

  /** A dialog is a decision waiting to be answered, not the map. */
  it("keeps the map's undo shortcut from reaching behind it", async () => {
    await uploadList([SITES[0]], "first.csv");
    fireEvent.click(loadButton());
    await screen.findAllByText(/1 location added/);

    await uploadList(SITES, "second.csv");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(pinNames()).toEqual(["TMC-001 C1"]);
  });

  /**
   * From the instant it is up, too. The shortcut used to stand down only once
   * the effect that unbinds it had run, a moment after the picker was already
   * in the page — and a key pressed in that moment still undid the map. The
   * test above landed there now and then on a busy CI runner; this one presses
   * Ctrl+Z as soon as the picker is in the page, every time.
   */
  it("keeps the map's undo shortcut from reaching behind it the instant it opens", async () => {
    await uploadList([SITES[0]], "first.csv");
    fireEvent.click(loadButton());
    await screen.findAllByText(/1 location added/);

    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('[role="dialog"]')) return;
        observer.disconnect();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await uploadList(SITES, "second.csv");
    await pressed;
    await act(async () => {});

    expect(pinNames()).toEqual(["TMC-001 C1"]);
  });

  /** And Esc closes it from that same instant — it used to be ignored until an effect ran. */
  it("closes on Esc pressed the instant it opens", async () => {
    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('[role="dialog"]')) return;
        observer.disconnect();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await uploadList(SITES);
    await pressed;

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(pinNames()).toEqual([]);
  });
});

describe("a route list", () => {
  beforeEach(openRoutes);

  it("is read and listed by its junctions before any route is driven", async () => {
    const dialog = await uploadRoutes(ROUTES);

    expect(within(dialog).getByText("3 locations in routes.csv")).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole("checkbox", { name: /^Location \d+: / })
        .map((el) => el.getAttribute("aria-label")),
    ).toEqual([
      "Location 1: Creek Rd & Cross 1 to Creek Rd & Cross 2",
      "Location 2: Creek Rd & Cross 2 to Creek Rd & Cross 3",
      "Location 3: Creek Rd & Cross 3 to Creek Rd & Cross 4",
    ]);
    expect(within(dialog).getByText("Hyde Park, NY · ID R2")).toBeInTheDocument();
    expect(geocoded).toEqual([]);
  });

  it("routes only the picked ones, each named by its number in the file", async () => {
    await uploadRoutes(ROUTES);
    fireEvent.change(screen.getByRole("textbox", { name: "Range from" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Range to" }), { target: { value: "3" } });
    fireEvent.click(loadButton());

    await screen.findAllByText(/2 routes added, each with an ATR pin at its middle/, undefined, {
      timeout: 5000,
    });
    expect(routeNames()).toEqual(["Route 002", "Route 003"]);
    // Neither end of the route left out was ever looked up.
    expect(geocoded.some((address) => address.includes("Cross 1,"))).toBe(false);
  });

  it("routes nothing when cancelled", async () => {
    await uploadRoutes(ROUTES);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await screen.findByText("Import cancelled - no routes were loaded from routes.csv.");
    expect(geocoded).toEqual([]);
    expect(routeNames()).toEqual([]);
    expect(undoButton()).toBeDisabled();
  });

  it("can be dropped onto the upload, as a location list can", async () => {
    vi.mocked(parseRouteFile).mockResolvedValue({ pairs: ROUTES, metadata: null });
    const file = new File(["Main Road"], "dropped.csv");
    fireEvent.drop(screen.getByRole("button", { name: /Upload route list/ }), {
      dataTransfer: { files: [file] },
    });

    await picker();
    expect(vi.mocked(parseRouteFile)).toHaveBeenCalledExactlyOnceWith(file);
    expect(screen.getByText("3 locations in dropped.csv")).toBeInTheDocument();
  });
});
