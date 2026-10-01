/**
 * The bulk actions over the Location details list, through the real App —
 * DEV-376.
 *
 * "Set selected pins to one study" is over the list now, not in Configure &
 * Export, and "Delete selected pins" sits beside it. Both change the ticked
 * pins and nothing else — not even a pin picked on the map or open for
 * editing — both are greyed out with nothing ticked, and the count beside
 * them says how many pins either would change. A bulk delete takes each pin
 * the way its own delete would, after the question every delete of several
 * pins asks, and the map, the list and the undo history follow at once.
 *
 * tests/bulkPinActions.test.tsx is the panel on its own. The map here is a
 * stand-in that lists what it is handed — each pin with its type and whether
 * it is the one picked, the areas, the routes — with a button per marker that
 * clicks it. Google Maps counts as loaded, so a route list can be imported: a
 * geocoder places both ends, and the routing service is down, so the route is
 * a straight connector (see standardImportTemplateRoutes.test.tsx).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, RoutePair } from "../src/types";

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
    pins: { id: string; origName: string; type: string; lat: number; lon: number }[];
    polygons: { id: string; name: string; pinId?: string }[];
    routes: { id: string; name: string; stops: { pinId: string }[] }[];
    selectedPinId: string | null;
    onMarkerClick: (id: string) => void;
  }) => (
    <div>
      <ul aria-label="Pins on the map">
        {props.pins.map((pin) => (
          <li
            key={pin.id}
            data-pin-id={pin.id}
            data-type={pin.type}
            data-at={`${pin.lat.toFixed(6)},${pin.lon.toFixed(6)}`}
            data-picked={pin.id === props.selectedPinId ? "yes" : "no"}
          >
            <button type="button" onClick={() => props.onMarkerClick(pin.id)}>
              Marker for {pin.origName}
            </button>
          </li>
        ))}
      </ul>
      <ul aria-label="Areas on the map">
        {props.polygons.map((polygon) => (
          <li key={polygon.id} data-pin-id={polygon.pinId ?? ""}>
            {polygon.name}
          </li>
        ))}
      </ul>
      <ul aria-label="Routes on the map">
        {props.routes.map((route) => (
          <li key={route.id} data-stops={route.stops.length}>
            {route.name}
          </li>
        ))}
      </ul>
    </div>
  ),
}));

import { fetchConfig, parseCsvFile, parseRouteFile } from "../src/api";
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
  prepped("Bon Air St & 1st Ave", 40.63, -73.93),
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
const bulk = () =>
  within(pinDrawer()).getByRole("group", { name: "Bulk actions for selected pins" });
const studySelect = () => within(bulk()).getByLabelText("Set selected pins to one study");
const applyButton = () => within(bulk()).getByRole("button", { name: "Apply" });
const deleteSelected = () => within(bulk()).getByRole("button", { name: "Delete selected pins" });
const countBeside = (text: string) => within(bulk()).getByText(text);
const tick = (name: string) =>
  fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: `Select ${name}` }));
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });

/** Every export name in the list, top to bottom: lone pins' cards and a
 *  route's rows alike. */
const listNames = () =>
  Array.from(
    pinDrawer().querySelectorAll(".pin-name, .route-atr-name strong"),
    (el) => el.textContent,
  );

const mapItems = (list: string) =>
  within(screen.getByRole("list", { name: list })).queryAllByRole("listitem");

/** The pins the map is drawing, by the name each came in under. */
const mapPins = () =>
  mapItems("Pins on the map").map((item) => item.textContent!.replace(/^Marker for /, ""));

/** The map's entry for one pin, by the name it came in under. */
const onMap = (origName: string) =>
  screen.getByRole("button", { name: `Marker for ${origName}` }).closest("li")!;

/** What the map is drawing for each pin: type and position, by name. */
const mapState = () =>
  mapItems("Pins on the map").map((item) => [
    item.textContent!.replace(/^Marker for /, ""),
    item.dataset.type,
    item.dataset.at,
  ]);

/** The pin each area on the map is linked to, by the name the pin came in under. */
const areaOwners = () => {
  const names = new Map(
    mapItems("Pins on the map").map((item) => [
      item.dataset.pinId,
      item.textContent!.replace(/^Marker for /, ""),
    ]),
  );
  return mapItems("Areas on the map").map((item) => names.get(item.dataset.pinId) ?? "(none)");
};

const routesOnMap = () =>
  mapItems("Routes on the map").map((item) => [item.textContent, item.dataset.stops]);

/** Confirm the question the delete asks. */
function confirmDelete(): void {
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
}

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
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
  fireEvent.change(document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!, {
    target: { files: [new File(["Main Road,Beginning,Ending"], "routes.csv")] },
  });
  await loadEveryLocation();
  // Each end is geocoded and paced, so a route takes a few hundred ms.
  await screen.findAllByText(/1 route added/, undefined, { timeout: 5000 });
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

describe("the bulk actions' place", () => {
  it("is directly above the Location details list, and no longer in Configure & Export", async () => {
    await importSites(2);
    const control = screen.getByLabelText("Set selected pins to one study");
    expect(bulk()).toContainElement(control);
    expect(bulk()).toContainElement(deleteSelected());
    expect(bulk().nextElementSibling).toHaveClass("pin-panel-list");

    openProjectSetup();
    const setup = document.getElementById("setup-panel-body")!;
    expect(setup).not.toContainElement(control);
    expect(within(setup).queryByText("Set selected pins to one study")).toBeNull();
    // What Configure & Export still has.
    expect(within(setup).getByLabelText("Region")).toBeInTheDocument();
    expect(within(setup).getByRole("button", { name: /Generate & Download/ })).toBeInTheDocument();
  });
});

describe("with nothing ticked", () => {
  it("greys out both actions and says 0 selected beside them", async () => {
    await importSites(2);
    expect(studySelect()).toBeDisabled();
    expect(applyButton()).toBeDisabled();
    expect(deleteSelected()).toBeDisabled();
    expect(countBeside("0 selected")).toBeInTheDocument();
  });

  it("wakes them with the first tick, counts every tick, and greys them out again with none", async () => {
    await importSites(3);
    tick("TMC-002");
    expect(countBeside("1 selected")).toBeInTheDocument();
    expect(studySelect()).toBeEnabled();
    expect(deleteSelected()).toBeEnabled();

    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select all" }));
    expect(countBeside("3 selected")).toBeInTheDocument();

    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select all" }));
    expect(countBeside("0 selected")).toBeInTheDocument();
    expect(studySelect()).toBeDisabled();
    expect(deleteSelected()).toBeDisabled();
  });

  it("will not treat a pin picked on the map as selected", async () => {
    await importSites(2);
    fireEvent.click(screen.getByRole("button", { name: "Marker for Elm St & Oak Ave" }));
    expect(onMap("Elm St & Oak Ave")).toHaveAttribute("data-picked", "yes");
    expect(countBeside("0 selected")).toBeInTheDocument();
    expect(deleteSelected()).toBeDisabled();
  });
});

describe("Set selected pins to one study, over the list", () => {
  it("retypes only the ticked pins — on the map and in the list at once — as one undo step", async () => {
    const user = userEvent.setup();
    await importSites();
    tick("TMC-002");
    tick("TMC-004");
    await user.selectOptions(studySelect(), "ATR");
    await user.click(applyButton());
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Set 2 selected pins to ATR?" })).getByRole(
        "button",
        { name: "Set to ATR" },
      ),
    );

    await waitFor(() =>
      expect(mapState().map(([name, type]) => [name, type])).toEqual([
        ["Main St & Broad St", "TMC"],
        ["Elm St & Oak Ave", "ATR"],
        ["Creek Rd & 5th Ave", "TMC"],
        ["Bon Air St & 1st Ave", "ATR"],
      ]),
    );
    expect([...listNames()].sort()).toEqual(["ATR-001", "ATR-002", "TMC-001", "TMC-003"]);
    expect(countBeside("0 selected")).toBeInTheDocument();
    expect(undoButton()).toHaveAccessibleName("Undo setting 2 pins to ATR");

    await user.click(undoButton());
    await waitFor(() =>
      expect(listNames()).toEqual(["TMC-001", "TMC-002", "TMC-003", "TMC-004"]),
    );
    expect(mapState().every(([, type]) => type === "TMC")).toBe(true);

    await user.click(redoButton());
    await waitFor(() => expect(onMap("Bon Air St & 1st Ave")).toHaveAttribute("data-type", "ATR"));
    expect(onMap("Main St & Broad St")).toHaveAttribute("data-type", "TMC");
  });
});

describe("Delete selected pins", () => {
  it("asks first, naming how many pins will go — and nothing goes until it is answered", async () => {
    await importSites();
    tick("TMC-001");
    tick("TMC-003");
    fireEvent.click(deleteSelected());

    const question = screen.getByRole("alertdialog", { name: "Delete 2 selected pins?" });
    expect(question).toHaveTextContent("Undo will bring them back.");
    expect(within(question).getByRole("button", { name: "Delete" })).toHaveClass("btn-danger");
    expect(listNames()).toEqual(["TMC-001", "TMC-002", "TMC-003", "TMC-004"]);
  });

  it("changes nothing when the question is cancelled, and keeps the ticks", async () => {
    await importSites(3);
    tick("TMC-002");
    fireEvent.click(deleteSelected());
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(listNames()).toEqual(["TMC-001", "TMC-002", "TMC-003"]);
    expect(mapPins()).toHaveLength(3);
    expect(countBeside("1 selected")).toBeInTheDocument();
    expect(undoButton()).toHaveAccessibleName("Undo adding 3 locations");
  });

  it("deletes only the ticked pins, from the map and the list at once", async () => {
    await importSites();
    tick("TMC-001");
    tick("TMC-003");
    expect(countBeside("2 selected")).toBeInTheDocument();
    fireEvent.click(deleteSelected());
    confirmDelete();

    expect(mapPins()).toEqual(["Elm St & Oak Ave", "Bon Air St & 1st Ave"]);
    // The run closes up behind them, as it does behind a single delete.
    expect(listNames()).toEqual(["TMC-001", "TMC-002"]);
    expect(screen.getByText("Deleted 2 selected pins.")).toBeInTheDocument();
    // Nothing is left ticked, so both actions go quiet again.
    expect(countBeside("0 selected")).toBeInTheDocument();
    expect(deleteSelected()).toBeDisabled();
  });

  it("never takes an unticked pin that is picked on the map and open for editing", async () => {
    await importSites();
    // Elm St is clicked on the map — which highlights its card — and opened
    // to be edited. It is not ticked.
    fireEvent.click(screen.getByRole("button", { name: "Marker for Elm St & Oak Ave" }));
    const elmId = onMap("Elm St & Oak Ave").dataset.pinId!;
    const elmCard = () =>
      pinDrawer().querySelector<HTMLElement>(`.pin-card[data-pin-id="${elmId}"]`)!;
    await showDetails(elmCard());
    tick("TMC-001");
    tick("TMC-003");
    fireEvent.click(deleteSelected());
    confirmDelete();

    expect(mapPins()).toEqual(["Elm St & Oak Ave", "Bon Air St & 1st Ave"]);
    // Still picked on the map, and still open, now as TMC-001.
    expect(onMap("Elm St & Oak Ave")).toHaveAttribute("data-picked", "yes");
    expect(elmCard().querySelector(".pin-name")).toHaveTextContent("TMC-001");
    expect(
      within(elmCard()).getByRole("button", { name: /^Hide details for/ }),
    ).toBeInTheDocument();
    // The map's own Delete still names it: it is the pick the Delete key takes.
    expect(document.querySelector(".map-delete-toggle")).toHaveAccessibleName("Delete TMC-001");
  });

  it("takes each pin's study area with it, and leaves the others' where they are", async () => {
    await importSites(3);
    expect(areaOwners()).toEqual(["Main St & Broad St", "Elm St & Oak Ave", "Creek Rd & 5th Ave"]);
    tick("TMC-001");
    tick("TMC-003");
    fireEvent.click(deleteSelected());
    confirmDelete();

    expect(areaOwners()).toEqual(["Elm St & Oak Ave"]);
  });

  it("is one step: undo brings every pin back, redo takes them again", async () => {
    const user = userEvent.setup();
    await importSites(3);
    const before = mapState();
    tick("TMC-001");
    tick("TMC-002");
    fireEvent.click(deleteSelected());
    confirmDelete();
    expect(undoButton()).toHaveAccessibleName("Undo deleting 2 selected pins");
    expect(listNames()).toEqual(["TMC-001"]);

    await user.click(undoButton());
    await waitFor(() => expect(listNames()).toEqual(["TMC-001", "TMC-002", "TMC-003"]));
    expect(mapState()).toEqual(before);
    expect(areaOwners()).toHaveLength(3);

    await user.click(redoButton());
    await waitFor(() => expect(mapPins()).toEqual(["Creek Rd & 5th Ave"]));
    expect(listNames()).toEqual(["TMC-001"]);
    expect(areaOwners()).toEqual(["Creek Rd & 5th Ave"]);
  });

  it("deletes every pin once Select all has ticked them, and the emptied list closes", async () => {
    await importSites(2);
    fireEvent.click(within(pinDrawer()).getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(deleteSelected());
    confirmDelete();

    expect(mapPins()).toEqual([]);
    expect(areaOwners()).toEqual([]);
    // Location details closes once there is nothing in it, as it does after
    // the last single delete — and with no pins there is nothing to tick.
    expect(screen.queryByRole("complementary", { name: "Pin list" })).toBeNull();
    expect(document.querySelector("#location-details .pin-panel-bulk")).toBeNull();
    expect(undoButton()).toHaveAccessibleName("Undo deleting 2 selected pins");
  });
});

describe("Delete selected pins on a route's pins", () => {
  it("does exactly what deleting the pin from its own row does", async () => {
    const user = userEvent.setup();
    await importRoute();
    await user.click(within(pinDrawer()).getByRole("button", { name: /Add ATR pin/ }));
    expect(listNames()).toEqual(["ATR-001", "ATR-002"]);
    expect(routesOnMap()).toEqual([["Route 001", "2"]]);
    const state = () => ({ rows: listNames(), map: mapState(), routes: routesOnMap() });

    // The single delete, from the row's own ×…
    fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Remove pin ATR-001" }));
    const single = state();
    await user.click(undoButton());
    await waitFor(() => expect(listNames()).toEqual(["ATR-001", "ATR-002"]));

    // …and the bulk delete of the same pin.
    tick("ATR-001");
    fireEvent.click(deleteSelected());
    confirmDelete();
    expect(state()).toEqual(single);

    // Which is: the route stays, dots and line, with its other pin moved back
    // to the middle of it and renumbered.
    expect(single.rows).toEqual(["ATR-001"]);
    expect(single.routes).toEqual([["Route 001", "1"]]);
  });
});
