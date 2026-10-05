/**
 * Draw a square — DEV-381 — end to end through the real App.
 *
 * The ">" beside Draw polygon in Map tools offers "Draw a square", and the
 * row itself still traces a freeform area. Armed, the toolbar and a hint say
 * to click the map; one click puts down a 30 m square centred there and puts
 * the tool away. Esc, picking it again or arming another tool cancel it before
 * anything is placed. The square is an ordinary area from then on: "Untitled
 * Polygon" in the usual yellow — teal when it lands under a DWY pin — one undo
 * step and one redo step, picked, dragged, reshaped and deleted like any other,
 * and exported with the rest.
 *
 * MapCanvas is a stand-in that lists the areas with their corners and color,
 * and whose "Click the map" does what a click does in whichever tool is armed
 * (see tests/drawSquareMap.test.tsx for the real map's side). Google Maps
 * counts as loaded, so the Map tools menu can be used.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { squareRing } from "../src/squareTool";
import type { AppConfig, CsvRow, ExportRequest, LatLon, MapPolygon } from "../src/types";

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

/** Where the stand-in's next "Click the map" lands. */
const stand = vi.hoisted(() => ({ clickAt: { lat: 34.0501, lon: -118.2401 } }));

vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: {
    polygons: MapPolygon[];
    dropMode: boolean;
    drawMode: boolean;
    squareMode: boolean;
    onMapClick: (lat: number, lon: number) => void;
    onPolygonAdd: (ring: LatLon[]) => void;
    onSquareAdd: (lat: number, lon: number) => void;
    onDrawFinish: () => void;
    onPolygonSelect: (id: string | null) => void;
    onPolygonMove: (id: string, by: LatLon) => void;
    onPolygonChange: (id: string, ring: LatLon[]) => void;
  }) => {
    const click = () => {
      const at = stand.clickAt;
      if (props.squareMode) props.onSquareAdd(at.lat, at.lon);
      else if (props.dropMode) props.onMapClick(at.lat, at.lon);
      else if (props.drawMode) {
        props.onPolygonAdd([at, { lat: at.lat + 0.001, lon: at.lon }, { lat: at.lat, lon: at.lon + 0.001 }]);
        props.onDrawFinish();
      }
    };
    return (
      <div>
        <ul aria-label="Areas on the map">
          {props.polygons.map((polygon, index) => (
            <li key={polygon.id} data-area={JSON.stringify(polygon)}>
              {`${polygon.name} · ${polygon.color || "yellow"}`}
              <button type="button" onClick={() => props.onPolygonSelect(polygon.id)}>
                {`Pick area ${index + 1}`}
              </button>
              <button
                type="button"
                onClick={() => props.onPolygonMove(polygon.id, { lat: 0.001, lon: -0.002 })}
              >
                {`Drag area ${index + 1}`}
              </button>
              <button
                type="button"
                onClick={() =>
                  props.onPolygonChange(polygon.id, [
                    ...polygon.ring,
                    { lat: polygon.ring[0].lat + 0.0002, lon: polygon.ring[0].lon },
                  ])
                }
              >
                {`Add a corner to area ${index + 1}`}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={click}>
          Click the map
        </button>
      </div>
    );
  },
}));

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadGoogleMaps } from "../src/maps";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { studyTypeSelect } from "./pinCardHelpers";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "Project_Locations",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  // A pin's own study area, deliberately not the square's size: the square
  // keeps its 30 m whatever the study areas are set to.
  studyAreaSideMeters: 50,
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

const MALL = { lat: 40.6, lon: -73.9 };
const ELM = { lat: 40.61, lon: -73.91 };
const SITES = [prepped("Mall entrance", MALL.lat, MALL.lon), prepped("Elm St & Oak Ave", ELM.lat, ELM.lon)];
const OPEN_GROUND = { lat: 34.0501, lon: -118.2401 };

const user = () => userEvent.setup();
const mapToolsTrigger = () =>
  screen.getByRole("button", { expanded: false, name: /Map tools|Click map/ });
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });

/** The areas the map is drawing, as the App holds them. */
const areas = (): MapPolygon[] =>
  within(screen.getByRole("list", { name: "Areas on the map" }))
    .queryAllByRole("listitem")
    .map((item) => JSON.parse(item.dataset.area!));
/** The areas by name and color, the way the map shows them. */
const areaLabels = () =>
  within(screen.getByRole("list", { name: "Areas on the map" }))
    .queryAllByRole("listitem")
    .map((item) => item.firstChild!.textContent);

function expectRing(actual: LatLon[], expected: LatLon[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((corner, index) => {
    expect(corner.lat).toBeCloseTo(expected[index].lat, 12);
    expect(corner.lon).toBeCloseTo(expected[index].lon, 12);
  });
}

async function armSquare(): Promise<void> {
  await user().click(mapToolsTrigger());
  await user().click(screen.getByRole("menuitem", { name: "Draw polygon: Polygon shape" }));
  await user().click(screen.getByRole("menuitemradio", { name: /Draw a square/ }));
}

async function armTool(name: RegExp): Promise<void> {
  await user().click(mapToolsTrigger());
  await user().click(screen.getByRole("menuitemradio", { name }));
}

function clickMapAt(at: LatLon): void {
  stand.clickAt = at;
  fireEvent.click(screen.getByRole("button", { name: "Click the map" }));
}

async function importSites(): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows: SITES });
  fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/2 locations added/);
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  vi.mocked(generateKmz).mockClear();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  openProjectSetup();
  const region = screen.getByLabelText("Region") as HTMLSelectElement;
  if (region.value !== "fl") await user().selectOptions(region, "fl");
  await user().click(screen.getByRole("button", { name: /Generate & Download/ }));
  await waitFor(() => expect(generateKmz).toHaveBeenCalled());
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
  HTMLAnchorElement.prototype.click = () => {};
  class Geocoder {
    geocode(_request: unknown, done: (results: unknown[], status: string) => void): void {
      done([], "ZERO_RESULTS");
    }
  }
  (globalThis as unknown as { google: unknown }).google = { maps: { Geocoder } };
});

afterAll(() => {
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  stand.clickAt = OPEN_GROUND;
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
  await waitFor(() => expect(mapToolsTrigger()).toBeEnabled());
});

describe("Map tools", () => {
  it("offers Draw a square behind the › beside Draw polygon", async () => {
    await user().click(mapToolsTrigger());
    await user().click(screen.getByRole("menuitem", { name: "Draw polygon: Polygon shape" }));

    const square = screen.getByRole("menuitemradio", { name: /Draw a square/ });
    expect(square).toHaveTextContent("Click the map to place a 30 m × 30 m square");
    expect(square).toBeEnabled();
  });

  it("still traces a freeform area from the Draw polygon row itself", async () => {
    await armTool(/Draw polygon/);
    expect(mapToolsTrigger()).toHaveTextContent("Click map to draw");

    clickMapAt(OPEN_GROUND);

    expect(areas()).toHaveLength(1);
    expect(areas()[0].ring).toHaveLength(3);
  });
});

describe("placing a square", () => {
  it("says to click the map while it is armed", async () => {
    await armSquare();

    expect(mapToolsTrigger()).toHaveTextContent("Click map to place square");
    expect(mapToolsTrigger()).toHaveClass("is-active");
    expect(screen.getByText(/Click the map to place a 30 m × 30 m square centred there/)).toBeInTheDocument();
    expect(areas()).toHaveLength(0);
  });

  it("puts down one 30 m square centred on the click, as an ordinary area", async () => {
    await armSquare();

    clickMapAt(OPEN_GROUND);

    expect(areas()).toHaveLength(1);
    const [square] = areas();
    // The square's 30 m, not the 50 m a pin's study area is set to here.
    expectRing(square.ring, squareRing(OPEN_GROUND, 30));
    expect(areaLabels()).toEqual(["Untitled Polygon · yellow"]);
    // Not tied to a pin: it pairs with one the way any drawn area does.
    expect(square.pinId).toBeFalsy();
  });

  it("puts the tool away once it is placed, so the next click adds nothing", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    expect(mapToolsTrigger()).toHaveTextContent("Map tools");
    expect(screen.queryByText(/to place a 30 m × 30 m square/)).not.toBeInTheDocument();

    clickMapAt({ lat: 34.06, lon: -118.25 });
    expect(areas()).toHaveLength(1);
  });

  it("places one square each time it is armed", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);
    await armSquare();
    clickMapAt({ lat: 34.06, lon: -118.25 });

    expect(areas()).toHaveLength(2);
    expectRing(areas()[1].ring, squareRing({ lat: 34.06, lon: -118.25 }));
  });
});

describe("cancelling before the square is placed", () => {
  it("with Esc", async () => {
    await armSquare();

    await user().keyboard("{Escape}");

    expect(mapToolsTrigger()).toHaveTextContent("Map tools");
    expect(screen.queryByText(/to place a 30 m × 30 m square/)).not.toBeInTheDocument();
    clickMapAt(OPEN_GROUND);
    expect(areas()).toHaveLength(0);
    expect(undoButton()).toHaveAccessibleName("Nothing to undo");
  });

  it("by picking it again from the menu", async () => {
    await armSquare();
    await armSquare();

    expect(mapToolsTrigger()).toHaveTextContent("Map tools");
    clickMapAt(OPEN_GROUND);
    expect(areas()).toHaveLength(0);
  });

  it("by arming another tool instead", async () => {
    await armSquare();
    await armTool(/Draw polygon/);

    expect(mapToolsTrigger()).toHaveTextContent("Click map to draw");
    clickMapAt(OPEN_GROUND);
    // A freeform trace, not a square.
    expect(areas()).toHaveLength(1);
    expect(areas()[0].ring).toHaveLength(3);
  });
});

describe("undo and redo", () => {
  it("take the square away in one step and bring it back the same", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);
    const placed = areas()[0];

    expect(undoButton()).toHaveAccessibleName("Undo drawing Untitled Polygon");
    fireEvent.click(undoButton());
    expect(areas()).toHaveLength(0);
    expect(undoButton()).toHaveAccessibleName("Nothing to undo");

    expect(redoButton()).toHaveAccessibleName("Redo drawing Untitled Polygon");
    fireEvent.click(redoButton());
    expect(areas()).toEqual([placed]);
  });

  it("work from the keyboard too", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    await user().keyboard("{Control>}z{/Control}");
    expect(areas()).toHaveLength(0);

    await user().keyboard("{Control>}y{/Control}");
    expect(areas()).toHaveLength(1);
  });
});

describe("after it is placed", () => {
  it("is dragged whole like any area — one step, every corner the same way", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    const placed = areas()[0].ring;
    fireEvent.click(screen.getByRole("button", { name: "Pick area 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    expectRing(
      areas()[0].ring,
      placed.map((corner) => ({ lat: corner.lat + 0.001, lon: corner.lon - 0.002 })),
    );
    expect(undoButton()).toHaveAccessibleName("Undo moving Untitled Polygon");
  });

  it("can be reshaped — its 30 m is only where it starts", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    fireEvent.click(screen.getByRole("button", { name: "Add a corner to area 1" }));

    expect(areas()[0].ring).toHaveLength(5);
    expect(undoButton()).toHaveAccessibleName("Undo reshaping Untitled Polygon");
  });

  it("is deleted with Delete once picked", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    fireEvent.click(screen.getByRole("button", { name: "Pick area 1" }));
    await user().keyboard("{Delete}");

    expect(areas()).toHaveLength(0);
    expect(undoButton()).toHaveAccessibleName("Undo deleting Untitled Polygon");
  });

  it("is exported with the rest of the areas", async () => {
    await armSquare();
    clickMapAt(OPEN_GROUND);

    await generate();

    const exported = exportRequest().polygons;
    expect(exported).toHaveLength(1);
    expect(exported[0].name).toBe("Untitled Polygon");
    expectRing(exported[0].ring, squareRing(OPEN_GROUND));
  });
});

describe("under a pin", () => {
  it("is teal under a DWY pin and the usual yellow under any other", async () => {
    await importSites();
    const drawer = screen.getByRole("complementary", { name: "Pin list" });
    const mallCard = drawer.querySelector<HTMLElement>(".pin-card:nth-of-type(1)")!;
    await user().selectOptions(await studyTypeSelect(mallCard), "DWY");
    // Each pin's own study area: Elm's yellow one and the Mall's teal one.
    const before = areas().length;

    await armSquare();
    clickMapAt(MALL);
    await armSquare();
    clickMapAt(ELM);

    const placed = areas().slice(before);
    expect(placed.map((area) => [area.name, area.color || "yellow"])).toEqual([
      ["Untitled Polygon", "teal"],
      ["Untitled Polygon", "yellow"],
    ]);
    // Placed by hand, not made for the pin: neither is linked to it.
    expect(placed.every((area) => !area.pinId)).toBe(true);
    expectRing(placed[0].ring, squareRing(MALL));
  });
});
