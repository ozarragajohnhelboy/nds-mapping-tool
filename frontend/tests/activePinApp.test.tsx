/**
 * The active pin, through the real App — DEV-377.
 *
 * A pin's card clicked in Location details lights up while the rest of the
 * list fades back, and its pin becomes the map's pick — the pin the map
 * outlines. Another card clicked takes both over. Esc, a click on bare map or
 * the pin's deletion lets go of both, and the list comes back to full
 * strength. And none of it is a tick: the bulk actions' count never moves,
 * and nothing about the pins, their visibility or the export changes.
 *
 * The map is a stand-in that lists the pins it is handed, each with whether it
 * is the one picked, a button per marker that clicks it and one for a click on
 * bare map. Google Maps counts as loaded, so a route list can be imported: a
 * geocoder places both ends, and the routing service is down, so the route is
 * a straight connector (see standardImportTemplateRoutes.test.tsx).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, ExportRequest, RoutePair } from "../src/types";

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
  MapCanvas: (props: {
    pins: { id: string; origName: string; type: string }[];
    hiddenIds: ReadonlySet<string>;
    selectedPinId: string | null;
    onMarkerClick: (id: string) => void;
    onSelectionClear: () => void;
  }) => (
    <div>
      <ul aria-label="Pins on the map">
        {props.pins.map((pin) => (
          <li
            key={pin.id}
            data-pin-id={pin.id}
            data-type={pin.type}
            data-picked={pin.id === props.selectedPinId ? "yes" : "no"}
            data-hidden={props.hiddenIds.has(pin.id) ? "yes" : "no"}
          >
            <button type="button" onClick={() => props.onMarkerClick(pin.id)}>
              Marker for {pin.origName}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={props.onSelectionClear}>
        Bare map
      </button>
    </div>
  ),
}));

import { fetchConfig, generateKmz, parseCsvFile, parseRouteFile } from "../src/api";
import { loadGoogleMaps } from "../src/maps";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { showDetails } from "./pinCardHelpers";
import { openProjectSetup } from "./projectSetupHelpers";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "Project_Locations",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [{ key: "fl", label: "FL & SE" }],
};

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

const SITES = [
  prepped("Main St & Broad St", 40.6, -73.9),
  prepped("Elm St & Oak Ave", 40.61, -73.91),
  prepped("Creek Rd & 5th Ave", 40.62, -73.92),
];

/** One end of a route, as the backend reads it off a route list. */
const end = (street: string): CsvRow => ({
  street,
  city: "Newnan",
  state: "GA",
  address: `${street}, Newnan, GA`,
  customId: "",
  lat: null,
  lon: null,
});

const US_ALT_27: RoutePair = {
  beginning: end("US Alt 27 & Bridge St"),
  ending: end("US Alt 27 & April Ct"),
};

/** Where the stand-in geocoder puts each end. */
const SPOTS: Record<string, { lat: number; lon: number }> = {
  "US Alt 27 & Bridge St, Newnan, GA": { lat: 33.3807, lon: -84.7997 },
  "US Alt 27 & April Ct, Newnan, GA": { lat: 33.386, lon: -84.795 },
};

const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });

/** A pin's card (or a route's row for it), by the export name it shows. */
function cardFor(name: string): HTMLElement {
  const label = Array.from(
    pinDrawer().querySelectorAll<HTMLElement>(".pin-name, .route-atr-name strong"),
  ).find((el) => el.textContent === name);
  if (!label) throw new Error(`No card for ${name}`);
  return label.closest<HTMLElement>(".pin-card, .route-atr")!;
}

/** Click a card where an analyst would: on its name. */
const clickCard = (name: string) =>
  fireEvent.click(
    within(cardFor(name)).getByText(name, { selector: ".pin-name, .route-atr-name strong" }),
  );

/** The export names of every card lit as the active pin. */
const litCards = () =>
  Array.from(
    pinDrawer().querySelectorAll<HTMLElement>(".is-active"),
    (el) => el.querySelector(".pin-name, .route-atr-name strong")!.textContent,
  );

/** Whether the list is fading every card but the active one (see styles.css). */
const listFaded = () =>
  pinDrawer().querySelector(".pin-panel-list")!.classList.contains("has-active-pin");

const mapItems = () =>
  within(screen.getByRole("list", { name: "Pins on the map" })).queryAllByRole("listitem");

/** The pins the map has picked, by the name each came in under. */
const pickedOnMap = () =>
  mapItems()
    .filter((item) => item.dataset.picked === "yes")
    .map((item) => item.textContent!.replace(/^Marker for /, ""));

/** Everything the map is told about each pin apart from the pick. */
const mapState = () =>
  mapItems().map((item) => [item.textContent, item.dataset.type, item.dataset.hidden]);

const countBeside = (text: string) =>
  within(within(pinDrawer()).getByRole("group", { name: "Bulk actions for selected pins" })).getByText(
    text,
  );
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

async function importSites(n = SITES.length): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows: SITES.slice(0, n) });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(new RegExp(`${n} locations? added`));
}

async function importRoute(): Promise<void> {
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [US_ALT_27], metadata: null });
  // An import before this one has rolled Project Setup up, Routes tab and all.
  openProjectSetup();
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
  fireEvent.change(document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!, {
    target: { files: [new File(["Main Road,Beginning,Ending"], "routes.csv")] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/1 route added/, undefined, { timeout: 5000 });
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  openProjectSetup();
  await user.selectOptions(screen.getByLabelText("Region"), "fl");
  vi.mocked(generateKmz).mockClear();
  await user.click(screen.getByRole("button", { name: /Generate & Download/ }));
  await waitFor(() => expect(generateKmz).toHaveBeenCalled());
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
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("clicking a pin's card", () => {
  it("lights the card and picks its pin on the map", async () => {
    await importSites();
    expect(litCards()).toEqual([]);
    expect(pickedOnMap()).toEqual([]);
    expect(listFaded()).toBe(false);

    clickCard("TMC-002");

    expect(litCards()).toEqual(["TMC-002"]);
    expect(cardFor("TMC-002")).toHaveAttribute("aria-current", "true");
    expect(pickedOnMap()).toEqual(["Elm St & Oak Ave"]);
    expect(listFaded()).toBe(true);
  });

  it("does the same from one of its fields", async () => {
    const user = userEvent.setup();
    await importSites();
    await showDetails(cardFor("TMC-003"));
    clickCard("TMC-001");
    expect(pickedOnMap()).toEqual(["Main St & Broad St"]);

    await user.click(within(cardFor("TMC-003")).getByLabelText("Location Notes"));

    expect(litCards()).toEqual(["TMC-003"]);
    expect(pickedOnMap()).toEqual(["Creek Rd & 5th Ave"]);
  });

  it("hands both straight over to the next card clicked", async () => {
    await importSites();
    clickCard("TMC-001");
    clickCard("TMC-003");

    expect(litCards()).toEqual(["TMC-003"]);
    expect(pickedOnMap()).toEqual(["Creek Rd & 5th Ave"]);
  });

  it("works the same for a pin standing on a route, from the route's row for it", async () => {
    await importSites(1);
    await importRoute();
    clickCard("TMC-001");

    clickCard("ATR-001");

    expect(litCards()).toEqual(["ATR-001"]);
    expect(pickedOnMap()).toEqual([
      mapItems()
        .find((item) => item.dataset.type === "ATR")!
        .textContent!.replace(/^Marker for /, ""),
    ]);
  });
});

describe("a pin picked on the map", () => {
  it("lights its card, the same pick seen from the other side", async () => {
    await importSites();
    fireEvent.click(screen.getByRole("button", { name: "Marker for Creek Rd & 5th Ave" }));

    expect(litCards()).toEqual(["TMC-003"]);
  });
});

describe("letting go of the active pin", () => {
  it("happens on Esc, for the card and the map together", async () => {
    await importSites();
    clickCard("TMC-002");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(litCards()).toEqual([]);
    expect(pickedOnMap()).toEqual([]);
    expect(listFaded()).toBe(false);
  });

  it("happens on a click on bare map", async () => {
    await importSites();
    clickCard("TMC-002");

    fireEvent.click(screen.getByRole("button", { name: "Bare map" }));

    expect(litCards()).toEqual([]);
    expect(pickedOnMap()).toEqual([]);
    expect(listFaded()).toBe(false);
  });

  it("happens when the active pin is deleted from its card, leaving the rest as they were", async () => {
    await importSites();
    clickCard("TMC-002");

    fireEvent.click(within(cardFor("TMC-002")).getByRole("button", { name: "Remove pin TMC-002" }));

    expect(mapItems()).toHaveLength(2);
    expect(litCards()).toEqual([]);
    expect(pickedOnMap()).toEqual([]);
    expect(listFaded()).toBe(false);
  });

  it("happens when the active pin goes in a bulk delete", async () => {
    await importSites();
    clickCard("TMC-001");
    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-001" }));
    fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Delete selected pins" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );

    expect(mapItems()).toHaveLength(2);
    expect(litCards()).toEqual([]);
    expect(pickedOnMap()).toEqual([]);
    expect(listFaded()).toBe(false);
  });

  it("does not happen when another pin is deleted", async () => {
    await importSites();
    clickCard("TMC-001");

    fireEvent.click(within(cardFor("TMC-003")).getByRole("button", { name: "Remove pin TMC-003" }));

    expect(litCards()).toEqual(["TMC-001"]);
    expect(pickedOnMap()).toEqual(["Main St & Broad St"]);
  });
});

describe("the ticks for the bulk actions", () => {
  it("are not touched by making a pin active", async () => {
    await importSites();
    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-003" }));
    expect(countBeside("1 selected")).toBeInTheDocument();

    clickCard("TMC-001");
    clickCard("TMC-002");

    expect(countBeside("1 selected")).toBeInTheDocument();
    expect(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-002" })).not.toBeChecked();
    expect(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-003" })).toBeChecked();
  });

  it("do not make a pin active, or move the one that is", async () => {
    await importSites();
    clickCard("TMC-001");

    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-002" }));
    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select TMC-003" }));

    expect(countBeside("2 selected")).toBeInTheDocument();
    expect(litCards()).toEqual(["TMC-001"]);
    expect(pickedOnMap()).toEqual(["Main St & Broad St"]);
  });
});

describe("being active", () => {
  it("changes nothing about the pins: no undo step, no type, no visibility", async () => {
    await importSites();
    const before = mapState();
    const undoBefore = undoButton().getAttribute("aria-label") ?? undoButton().textContent;

    clickCard("TMC-002");
    clickCard("TMC-003");

    expect(mapState()).toEqual(before);
    expect(undoButton().getAttribute("aria-label") ?? undoButton().textContent).toBe(undoBefore);
  });

  it("changes nothing in the export", async () => {
    await importSites();
    await generate();
    const plain = exportRequest();

    clickCard("TMC-002");
    await generate();

    expect(litCards()).toEqual(["TMC-002"]);
    expect(exportRequest()).toEqual(plain);
  });
});
