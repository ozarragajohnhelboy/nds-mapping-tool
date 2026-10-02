/**
 * Dragging a whole area or path — DEV-380 — end to end through the real App.
 *
 * The map reports a finished drag once, as how far the shape went (see
 * tests/shapeDragMap.test.tsx for that side). Here: every point moves by
 * exactly that, so the shape holds; an area keeps its name, color and link
 * to its pin, and the pin stays where it stands; a path keeps its name and
 * color; the move is one undo step and one redo step, never merged into a
 * reshape either side of it; and what is saved and exported afterwards is
 * the moved shape.
 *
 * MapCanvas is a stand-in that lists the areas and paths and offers the
 * gestures the real one reports, so the App's handling is what is under test.
 * No Google Maps (the ./maps mock refuses one): pins arrive from a prepped
 * location list and a KMZ, the routes into the app that need no map.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import type {
  AppConfig,
  CsvRow,
  ExportRequest,
  LatLon,
  MapPath,
  MapPolygon,
  ServerPath,
  ServerPin,
  ServerPolygon,
} from "../src/types";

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

vi.mock("../src/maps", () => ({
  loadGoogleMaps: vi.fn(async () => {
    throw new Error("no Google Maps in tests");
  }),
}));

/** How far the stand-in's "Drag" gesture carries an area: north-west. */
const DRAG = { lat: 0.001, lon: -0.002 };

vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: {
    pins: { id: string; origName: string; lat: number; lon: number }[];
    polygons: MapPolygon[];
    selectedPolygonId: string | null;
    onPolygonSelect: (id: string | null) => void;
    onPolygonMove: (id: string, by: { lat: number; lon: number }) => void;
    onPolygonChange: (id: string, ring: { lat: number; lon: number }[]) => void;
    onMarkerDragState: (id: string | null) => void;
    onMarkerDragged: (id: string, lat: number, lon: number) => void;
    paths: MapPath[];
    selectedPathId: string | null;
    onPathAdd: (points: { lat: number; lon: number }[]) => void;
    onPathSelect: (id: string | null) => void;
    onPathMove: (id: string, by: { lat: number; lon: number }) => void;
    onPathChange: (id: string, points: { lat: number; lon: number }[]) => void;
  }) => (
    <div>
      <button
        type="button"
        onClick={() =>
          props.onPathAdd([
            { lat: 40.62, lon: -73.92 },
            { lat: 40.621, lon: -73.918 },
            { lat: 40.6205, lon: -73.916 },
          ])
        }
      >
        Draw a path
      </button>
      <ul aria-label="Paths on the map">
        {props.paths.map((path, index) => (
          <li
            key={path.id}
            data-testid={`path-${index + 1}`}
            data-picked={path.id === props.selectedPathId}
            data-path={JSON.stringify(path)}
          >
            <button type="button" onClick={() => props.onPathSelect(path.id)}>
              Pick path {index + 1}
            </button>
            <button type="button" onClick={() => props.onPathMove(path.id, { lat: 0.001, lon: -0.002 })}>
              Drag path {index + 1}
            </button>
            <button
              type="button"
              onClick={() =>
                props.onPathChange(
                  path.id,
                  path.points.map((point, i) => (i === 1 ? { lat: point.lat + 0.0002, lon: point.lon } : point)),
                )
              }
            >
              Reshape path {index + 1}
            </button>
          </li>
        ))}
      </ul>
      {props.pins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          onClick={() => {
            props.onMarkerDragState(pin.id);
            props.onMarkerDragged(pin.id, pin.lat + 0.01, pin.lon + 0.02);
            props.onMarkerDragState(null);
          }}
        >
          Drag pin {pin.origName}
        </button>
      ))}
      <ul aria-label="Areas on the map">
        {props.polygons.map((polygon, index) => (
          <li
            key={polygon.id}
            data-testid={`area-${index + 1}`}
            data-picked={polygon.id === props.selectedPolygonId}
            data-area={JSON.stringify(polygon)}
          >
            <button type="button" onClick={() => props.onPolygonSelect(polygon.id)}>
              Pick area {index + 1}
            </button>
            <button type="button" onClick={() => props.onPolygonMove(polygon.id, { lat: 0.001, lon: -0.002 })}>
              Drag area {index + 1}
            </button>
            <button
              type="button"
              onClick={() =>
                props.onPolygonChange(
                  polygon.id,
                  polygon.ring.map((corner, i) => (i === 0 ? { lat: corner.lat + 0.0002, lon: corner.lon } : corner)),
                )
              }
            >
              Reshape area {index + 1}
            </button>
          </li>
        ))}
      </ul>
    </div>
  ),
}));

import { fetchConfig, generateKmz, parseCsvFile, parseFile } from "../src/api";
import { loadTemporary } from "../src/places";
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
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [{ key: "ne", label: "Northeast" }],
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

const serverPin = (origName: string, lat: number, lon: number): ServerPin => ({
  lat,
  lon,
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

const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });
const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const card = (nth: number) => pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;

/** The area the stand-in map is drawing in that position, as the App holds it. */
const area = (nth: number): MapPolygon => JSON.parse(screen.getByTestId(`area-${nth}`).dataset.area!);
const areas = () => screen.queryAllByTestId(/^area-/).map((_, index) => area(index + 1));
/** The same for a path. */
const path = (nth: number): MapPath => JSON.parse(screen.getByTestId(`path-${nth}`).dataset.path!);

const moved = (ring: LatLon[], by: LatLon): LatLon[] =>
  ring.map((corner) => ({ lat: corner.lat + by.lat, lon: corner.lon + by.lon }));

function expectRing(actual: LatLon[], expected: LatLon[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((corner, index) => {
    expect(corner.lat).toBeCloseTo(expected[index].lat, 12);
    expect(corner.lon).toBeCloseTo(expected[index].lon, 12);
  });
}

/** The pins' positions, as the App holds them. */
const pinAt = async (nth: number) => {
  await generate();
  const pin = exportRequest().pins[nth - 1];
  return { lat: pin.lat, lon: pin.lon };
};

const placesBox = (label: string) =>
  screen.getByRole("checkbox", {
    name: (name) => name === label || name.startsWith(`${label} (`),
  });

function openPlacesPanel(): void {
  const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

const expand = (label: string) => {
  const button = screen.queryByRole("button", { name: `Expand ${label}` });
  if (button) fireEvent.click(button);
};

async function importLocations(): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({
    rows: [prepped("Main St & Broad St", 40.6, -73.9), prepped("Elm St & Oak Ave", 40.61, -73.91)],
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/2 locations added/);
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(generateKmz).mockClear();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  openProjectSetup();
  const region = screen.getByLabelText("Region");
  if ((region as HTMLSelectElement).value !== "ne") await user.selectOptions(region, "ne");
  await user.click(screen.getByRole("button", { name: /Generate & Download/ }));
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
  // The export's download link: jsdom cannot follow it, and says so on stderr.
  HTMLAnchorElement.prototype.click = () => {};
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
});

describe("dragging a pin's study area", () => {
  it("moves every corner by how far it went, and nothing else about it", async () => {
    await importLocations();
    const before = area(1);
    const neighbour = area(2);

    fireEvent.click(screen.getByRole("button", { name: "Pick area 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    const after = area(1);
    expectRing(after.ring, moved(before.ring, DRAG));
    // Name, color, link to its pin and the rest ride along untouched.
    const { ring: _beforeRing, ...beforeRest } = before;
    const { ring: _afterRing, ...afterRest } = after;
    expect(afterRest).toEqual(beforeRest);
    expect(after.pinId).toBeTruthy();
    // The other square stayed exactly where it was.
    expect(area(2)).toEqual(neighbour);
    // And the dragged one is still the picked one.
    expect(screen.getByTestId("area-1")).toHaveAttribute("data-picked", "true");
  });

  it("leaves its pin where it stands, and still filed with it", async () => {
    await importLocations();
    const pinBefore = await pinAt(1);

    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    expect(await pinAt(1)).toEqual(pinBefore);
    openPlacesPanel();
    expand("TMC");
    expand("TMC-001");
    const row = placesBox("TMC-001").closest(".layer-item") as HTMLElement;
    expect(within(row).getByRole("checkbox", { name: "Untitled Polygon" })).toBeInTheDocument();
  });

  it("is followed from where it was left when its pin is dragged next", async () => {
    await importLocations();
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    const left = area(1).ring;

    fireEvent.click(screen.getByRole("button", { name: "Drag pin Main St & Broad St" }));

    expectRing(area(1).ring, moved(left, { lat: 0.01, lon: 0.02 }));
  });

  it("goes with its pin when the pin is retyped, the same as one never moved", async () => {
    const user = userEvent.setup();
    await importLocations();
    const neighbour = area(2);
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    await user.selectOptions(await studyTypeSelect(card(1)), "ATR");

    expect(areas()).toEqual([neighbour]);
  });
});

describe("undo and redo", () => {
  it("take a drag back and put it back as one step", async () => {
    const user = userEvent.setup();
    await importLocations();
    const start = area(1).ring;

    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    expect(undoButton()).toHaveAccessibleName("Undo moving Untitled Polygon");

    await user.click(undoButton());
    expectRing(area(1).ring, start);
    expect(undoButton()).toHaveAccessibleName("Undo adding 2 locations");
    expect(redoButton()).toHaveAccessibleName("Redo moving Untitled Polygon");

    await user.click(redoButton());
    expectRing(area(1).ring, moved(start, DRAG));
    expect(redoButton()).toHaveAccessibleName("Nothing to redo");
  });

  it("count each drag as a step of its own", async () => {
    const user = userEvent.setup();
    await importLocations();
    const start = area(1).ring;

    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    expectRing(area(1).ring, moved(moved(start, DRAG), DRAG));

    await user.click(undoButton());
    expectRing(area(1).ring, moved(start, DRAG));
    await user.click(undoButton());
    expectRing(area(1).ring, start);
  });

  it("never merge a drag into a reshape on either side of it", async () => {
    const user = userEvent.setup();
    await importLocations();
    const start = area(1).ring;

    fireEvent.click(screen.getByRole("button", { name: "Reshape area 1" }));
    const reshaped = area(1).ring;
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Reshape area 1" }));
    expect(undoButton()).toHaveAccessibleName("Undo reshaping Untitled Polygon");

    await user.click(undoButton());
    expectRing(area(1).ring, moved(reshaped, DRAG));
    expect(undoButton()).toHaveAccessibleName("Undo moving Untitled Polygon");
    await user.click(undoButton());
    expectRing(area(1).ring, reshaped);
    await user.click(undoButton());
    expectRing(area(1).ring, start);
  });
});

describe("after a drag", () => {
  it("the export writes the area where it was moved to", async () => {
    await importLocations();
    const start = area(1).ring;
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    await generate();
    const sent = exportRequest();
    expectRing(sent.polygons[0].ring, moved(start, DRAG));
    expect(sent.polygons[0].pinId).toBe(sent.pins[0].id);
    expect(sent.polygons[0].name).toBe("Untitled Polygon");
    expectRing(sent.polygons[1].ring, area(2).ring);
  });

  it("the work kept in this browser holds the area where it was moved to", async () => {
    await importLocations();
    const start = area(1).ring;
    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));

    await waitFor(() => {
      const kept = loadTemporary().contents.polygons.find((polygon) => polygon.id === area(1).id);
      expect(kept).toBeDefined();
      expectRing(kept!.ring, moved(start, DRAG));
    });
  });
});

describe("dragging an uploaded area", () => {
  it("keeps its own name and color through the move and into the export", async () => {
    const uploaded: ServerPolygon = {
      name: "Site boundary",
      color: "teal",
      ring: [
        { lat: 40.6003, lon: -73.9004 },
        { lat: 40.6003, lon: -73.8996 },
        { lat: 40.5997, lon: -73.8996 },
        { lat: 40.5997, lon: -73.9004 },
      ],
    };
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("TMC-001", 40.6, -73.9)],
      polygons: [uploaded],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "client.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["<kml/>"], "client.kmz", { type: "application/vnd.google-earth.kmz" })] },
    });
    await screen.findAllByText(/Opened client\.kmz/);

    fireEvent.click(screen.getByRole("button", { name: "Drag area 1" }));
    expect(undoButton()).toHaveAccessibleName("Undo moving Site boundary");

    await generate();
    const [sent] = exportRequest().polygons;
    expect(sent.name).toBe("Site boundary");
    expect(sent.color).toBe("teal");
    expect(sent.pinId).toBeUndefined();
    expectRing(sent.ring, moved(uploaded.ring, DRAG));
    // The pin it stood round did not go anywhere.
    expect(exportRequest().pins[0]).toMatchObject({ lat: 40.6, lon: -73.9 });
  });
});

describe("dragging a path", () => {
  it("moves every point by how far it went, and nothing else about it", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Draw a path" }));
    const before = path(1);

    fireEvent.click(screen.getByRole("button", { name: "Pick path 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Drag path 1" }));

    const after = path(1);
    expectRing(after.points, moved(before.points, DRAG));
    const { points: _beforePoints, ...beforeRest } = before;
    const { points: _afterPoints, ...afterRest } = after;
    expect(afterRest).toEqual(beforeRest);
    expect(after.name).toBe("Untitled Path");
    expect(screen.getByTestId("path-1")).toHaveAttribute("data-picked", "true");
  });

  it("is one undo step and one redo step, never merged into a reshape either side", async () => {
    const user = userEvent.setup();
    fireEvent.click(screen.getByRole("button", { name: "Draw a path" }));
    const start = path(1).points;

    fireEvent.click(screen.getByRole("button", { name: "Reshape path 1" }));
    const reshaped = path(1).points;
    fireEvent.click(screen.getByRole("button", { name: "Drag path 1" }));
    expect(undoButton()).toHaveAccessibleName("Undo moving Untitled Path");
    fireEvent.click(screen.getByRole("button", { name: "Reshape path 1" }));

    await user.click(undoButton());
    expectRing(path(1).points, moved(reshaped, DRAG));
    await user.click(undoButton());
    expectRing(path(1).points, reshaped);
    expect(redoButton()).toHaveAccessibleName("Redo moving Untitled Path");
    await user.click(undoButton());
    expectRing(path(1).points, start);

    await user.click(redoButton());
    await user.click(redoButton());
    expectRing(path(1).points, moved(reshaped, DRAG));
  });

  it("leaves the export writing the path where it was moved to", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Draw a path" }));
    const start = path(1).points;
    fireEvent.click(screen.getByRole("button", { name: "Drag path 1" }));

    await generate();
    const [sent] = exportRequest().paths;
    expectRing(sent.points, moved(start, DRAG));
    expect(sent.name).toBe("Untitled Path");
    expect(sent.color).toBe(path(1).color);
  });
});

describe("a path that came in with a file", () => {
  const uploaded: ServerPath = {
    name: "Client route",
    color: "grn",
    sourceFolder: ["Routes"],
    points: [
      { lat: 40.63, lon: -73.93 },
      { lat: 40.631, lon: -73.928 },
      { lat: 40.632, lon: -73.925 },
    ],
  };

  /** Open a file the app exported earlier, holding one line. */
  async function openEarlierExport(): Promise<void> {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [],
      polygons: [],
      paths: [uploaded],
      cameras: [],
      icons: [],
      fileName: "earlier-export.kml",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["<kml/>"], "earlier-export.kml", { type: "application/vnd.google-earth.kml+xml" })] },
    });
    await screen.findAllByText(/Opened earlier-export\.kml/);
    // As editable as a line drawn here: nothing marks it as having come from a file
    // but the folder it sat in.
    expect(path(1)).not.toHaveProperty("locked");
  }

  it("is reshaped like any other, stays in its folder, and exports reshaped", async () => {
    const user = userEvent.setup();
    await openEarlierExport();

    fireEvent.click(screen.getByRole("button", { name: "Reshape path 1" }));

    const reshaped = path(1);
    expect(reshaped.points[1]).toEqual({ lat: 40.6312, lon: -73.928 });
    expect(reshaped.points[0]).toEqual(uploaded.points[0]);
    expect(reshaped.sourceFolder).toEqual(["Routes"]);
    expect(undoButton()).toHaveAccessibleName("Undo reshaping Client route");
    await user.click(undoButton());
    expect(path(1).points).toEqual(uploaded.points);
    await user.click(redoButton());
    expect(path(1).points).toEqual(reshaped.points);

    await generate();
    const [sent] = exportRequest().paths;
    expect(sent.points).toEqual(reshaped.points);
    expect(sent.sourceFolder).toEqual(["Routes"]);
  });

  it("moves like any other, stays in its folder, and exports moved", async () => {
    await openEarlierExport();

    fireEvent.click(screen.getByRole("button", { name: "Pick path 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Drag path 1" }));

    const after = path(1);
    expectRing(after.points, moved(uploaded.points, DRAG));
    expect(after.name).toBe("Client route");
    expect(after.sourceFolder).toEqual(["Routes"]);
    expect(undoButton()).toHaveAccessibleName("Undo moving Client route");

    await generate();
    const [sent] = exportRequest().paths;
    expectRing(sent.points, moved(uploaded.points, DRAG));
    expect(sent.name).toBe("Client route");
    expect(sent.sourceFolder).toEqual(["Routes"]);
  });
});
