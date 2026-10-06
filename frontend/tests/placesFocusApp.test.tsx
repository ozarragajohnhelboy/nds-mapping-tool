/**
 * Click to focus from the Places panel — DEV-398, end to end through the real
 * App.
 *
 * A single click on an item's name in Places picks it and shows it on the
 * map, the way a card click in Location details does: a pin, a camera or an
 * icon is flown to (the same focusPin a card click uses), and an area, a path
 * or a route is framed whole, held to the zoom a pin is shown at. Clicking
 * the picked row again goes there again. The checkbox, the triangles, the
 * right-click menu, Rename and the × keep to their own jobs and never move
 * the map, a folder's click is still the pick alone, and none of it touches
 * the document.
 *
 * MapCanvas is a stand-in that records what it is handed, so what is read
 * here is what the map would be asked to do; how the map then does it is
 * mapFraming's (tests/mapFraming.test.ts, tests/mapFramingHook.test.tsx).
 * Maps is "ready", with the stand-ins importFocusApp uses: a geocoder that
 * knows the route junctions and a routing service that is down.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { PIN_FOCUS_ZOOM, type FitRequest } from "../src/mapFraming";
import type {
  AppConfig,
  CsvRow,
  MapCamera,
  MapPath,
  MapPolygon,
  MapRoute,
  Pin,
  RoutePair,
  ServerPin,
} from "../src/types";
import { openProjectSetup } from "./projectSetupHelpers";

interface CanvasProps {
  fitRequest: FitRequest | null;
  focusPinId: string | null;
  focusPinSignal: number;
  pins: Pin[];
  polygons: MapPolygon[];
  paths: MapPath[];
  cameras: MapCamera[];
  routes: MapRoute[];
  hiddenIds: ReadonlySet<string>;
  selectedPinId: string | null;
  selectedPolygonId: string | null;
  selectedPathId: string | null;
  selectedCameraId: string | null;
}

const canvas = vi.hoisted(() => ({ props: null as null | CanvasProps }));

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
  MapCanvas: (props: CanvasProps) => {
    canvas.props = props;
    return <div />;
  },
}));

import { fetchConfig, parseFile, parseRouteFile } from "../src/api";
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

const ROUTES: RoutePair[] = [{ beginning: end("Creek Rd & Cross 1"), ending: end("Creek Rd & Cross 2") }];

/** Where the stand-in geocoder puts each junction; anything else is not found. */
const spotFor = (address: string) => {
  const match = /Cross (\d+),/.exec(address);
  return match ? { lat: 41.7 + Number(match[1]) / 100, lon: -73.93 } : null;
};

const props = () => canvas.props!;
const placesTree = () => document.getElementById("places-tree")!;
/** An item's or folder's name in Places — the button that picks it. */
const row = (name: string | RegExp) => within(placesTree()).getByRole("button", { name });
const rowBox = (name: string) => within(placesTree()).getByRole("checkbox", { name });
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

function openPlacesPanel(): void {
  const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/** Open every group in Places, however deep, so every item's row is drawn. */
function expandAll(): void {
  for (let pass = 0; pass < 10; pass++) {
    const shut = within(placesTree()).queryAllByRole("button", { name: /^Expand / });
    if (shut.length === 0) return;
    shut.forEach((button) => fireEvent.click(button));
  }
}

/** Open a KMZ holding two pins, an area, a path and a camera — all far apart. */
async function openStudyFile(): Promise<void> {
  vi.mocked(parseFile).mockResolvedValue({
    pins: [serverPin("First Street", 40.6), serverPin("Second Street", 40.7)],
    polygons: [
      {
        name: "Lot outline",
        ring: [
          { lat: 41.0, lon: -74.2 },
          { lat: 41.001, lon: -74.2 },
          { lat: 41.001, lon: -74.199 },
          { lat: 41.0, lon: -74.199 },
        ],
      },
    ],
    paths: [
      {
        name: "Fence line",
        points: [
          { lat: 40.2, lon: -74.5 },
          { lat: 40.21, lon: -74.49 },
          { lat: 40.22, lon: -74.47 },
        ],
        color: "ff0000ff",
        sourceFolder: [],
      },
    ],
    cameras: [{ name: "Cam North", lat: 40.9, lon: -73.5, sourceFolder: [] }],
    icons: [],
    fileName: "study.kmz",
    skipped: 0,
  });
  const input = document.querySelector<HTMLInputElement>('input[accept=".kmz,.kml,.csv,.xlsx"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
  });
  await screen.findAllByText(/Opened study\.kmz/);
  openPlacesPanel();
  expandAll();
}

/** Upload a one-route list, load it, and wait for the route to land. */
async function importRoute(): Promise<void> {
  openProjectSetup();
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs: ROUTES, metadata: null });
  const input = document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;
  fireEvent.change(input, { target: { files: [new File(["Main Road"], "routes.csv")] } });
  await screen.findByRole("dialog", { name: "Select locations to be loaded in the map:" });
  fireEvent.click(screen.getByRole("button", { name: /^Load \(\d+\)$/ }));
  await screen.findAllByText(/1 route added/, undefined, { timeout: 10_000 });
  openPlacesPanel();
  expandAll();
}

const pinNamed = (origName: string) => props().pins.find((pin) => pin.origName === origName)!;

/** What the map has been asked to do so far, to compare against later. */
const mapAsks = () => ({ focus: props().focusPinSignal, fit: props().fitRequest });
function expectMapLeftAlone(before: ReturnType<typeof mapAsks>): void {
  expect(props().focusPinSignal).toBe(before.focus);
  expect(props().fitRequest).toBe(before.fit);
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
  localStorage.clear();
  canvas.props = null;
  vi.mocked(parseFile).mockReset();
  vi.mocked(parseRouteFile).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("clicking a point's row in Places", () => {
  it("picks a pin and flies to it, the way its card in Location details does", async () => {
    await openStudyFile();
    const second = pinNamed("Second Street");
    const before = mapAsks();

    fireEvent.click(row("TMC-002"));

    expect(props().focusPinId).toBe(second.id);
    expect(props().focusPinSignal).toBe(before.focus + 1);
    // Picked on the map and in the panel — the existing selection highlight.
    expect(props().selectedPinId).toBe(second.id);
    expect(row("TMC-002")).toHaveAttribute("aria-current", "true");
    // A point is flown to, not framed.
    expect(props().fitRequest).toBe(before.fit);
  });

  it("goes there again when the picked pin's row is clicked again", async () => {
    await openStudyFile();
    const first = pinNamed("First Street");
    fireEvent.click(row("TMC-001"));
    const once = props().focusPinSignal;

    fireEvent.click(row("TMC-001"));

    expect(props().focusPinId).toBe(first.id);
    expect(props().focusPinSignal).toBe(once + 1);
    expect(props().selectedPinId).toBe(first.id);
  });

  it("flies to a camera, as its card does", async () => {
    await openStudyFile();
    const camera = props().cameras[0];

    fireEvent.click(row("Cam North"));

    expect(props().focusPinId).toBe(camera.id);
    expect(props().selectedCameraId).toBe(camera.id);
  });
});

describe("clicking a shape's row in Places", () => {
  it("frames the whole area, held to the zoom a pin is shown at", async () => {
    await openStudyFile();
    const area = props().polygons.find((polygon) => polygon.name === "Lot outline")!;
    const before = mapAsks();

    fireEvent.click(row("Lot outline"));

    expect(props().fitRequest).toEqual({ id: expect.any(Number), itemIds: [area.id], maxZoom: PIN_FOCUS_ZOOM });
    expect(props().fitRequest).not.toBe(before.fit);
    expect(props().focusPinSignal).toBe(before.focus);
    expect(props().selectedPolygonId).toBe(area.id);
    expect(row("Lot outline")).toHaveAttribute("aria-current", "true");
  });

  it("frames the whole path", async () => {
    await openStudyFile();
    const path = props().paths[0];

    fireEvent.click(row("Fence line"));

    expect(props().fitRequest).toEqual({ id: expect.any(Number), itemIds: [path.id], maxZoom: PIN_FOCUS_ZOOM });
    expect(props().selectedPathId).toBe(path.id);
  });

  it("frames it again when the picked row is clicked again", async () => {
    await openStudyFile();
    fireEvent.click(row("Fence line"));
    const once = props().fitRequest!;

    fireEvent.click(row("Fence line"));

    expect(props().fitRequest!.id).toBe(once.id + 1);
    expect(props().fitRequest!.itemIds).toEqual(once.itemIds);
  });

  it("frames a route's whole drive, from one end to the other", async () => {
    await importRoute();
    const route = props().routes[0];

    fireEvent.click(row(/^Route 001/));

    expect(props().fitRequest).toEqual({ id: expect.any(Number), itemIds: [route.id], maxZoom: PIN_FOCUS_ZOOM });
  });

  it("goes to the same place from the row's menu as from its click", async () => {
    await openStudyFile();
    const area = props().polygons.find((polygon) => polygon.name === "Lot outline")!;

    fireEvent.contextMenu(row("Lot outline"), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Go to" }));

    expect(props().fitRequest).toEqual({ id: expect.any(Number), itemIds: [area.id], maxZoom: PIN_FOCUS_ZOOM });
  });
});

describe("what does not move the map", () => {
  it("the checkbox only hides and shows, and the name leaves it as it was", async () => {
    await openStudyFile();
    const second = pinNamed("Second Street");
    const before = mapAsks();

    fireEvent.click(rowBox("TMC-002"));
    expect(props().hiddenIds.has(second.id)).toBe(true);
    expectMapLeftAlone(before);

    // Focusing the hidden pin goes to it and leaves it hidden.
    fireEvent.click(row("TMC-002"));
    expect(props().focusPinId).toBe(second.id);
    expect(rowBox("TMC-002")).not.toBeChecked();
    expect(props().hiddenIds.has(second.id)).toBe(true);
  });

  it("a folder's or a file's click is the pick alone", async () => {
    await openStudyFile();
    const before = mapAsks();

    fireEvent.click(row(/^study\.kmz/));

    expect(row(/^study\.kmz/)).toHaveAttribute("aria-current", "true");
    expectMapLeftAlone(before);
  });

  it("the triangles roll a folder up and open it again", async () => {
    await openStudyFile();
    const before = mapAsks();

    fireEvent.click(within(placesTree()).getByRole("button", { name: "Collapse TMC" }));
    fireEvent.click(within(placesTree()).getByRole("button", { name: "Expand TMC" }));

    expectMapLeftAlone(before);
  });

  it("a right-click picks the row for its menu, and Rename renames it", async () => {
    const user = userEvent.setup();
    await openStudyFile();
    const area = props().polygons.find((polygon) => polygon.name === "Lot outline")!;
    const before = mapAsks();

    fireEvent.contextMenu(row("Lot outline"), { clientX: 30, clientY: 30 });
    expect(props().selectedPolygonId).toBe(area.id);
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    // The field opens with the old name selected, so typing replaces it.
    await user.keyboard("North lot{Enter}");

    expect(row("North lot")).toBeInTheDocument();
    expectMapLeftAlone(before);
  });

  it("the × deletes the item and nothing else", async () => {
    await openStudyFile();
    const before = mapAsks();

    fireEvent.click(within(placesTree()).getByRole("button", { name: "Delete Fence line" }));

    expect(props().paths).toHaveLength(0);
    expectMapLeftAlone(before);
  });
});

describe("focusing is display only", () => {
  it("changes nothing about what is clicked — no step to undo, no point moved", async () => {
    await openStudyFile();
    const undoBefore = undoButton().getAttribute("aria-label") ?? undoButton().textContent;
    expect(undoBefore).toMatch(/^Undo /);
    const pins = props().pins;
    const polygons = props().polygons;
    const paths = props().paths;
    const cameras = props().cameras;

    for (const name of ["TMC-001", "TMC-002", "Lot outline", "Fence line", "Cam North"]) {
      fireEvent.click(row(name));
    }

    expect(undoButton().getAttribute("aria-label") ?? undoButton().textContent).toBe(undoBefore);
    expect(props().pins).toEqual(pins);
    expect(props().polygons).toEqual(polygons);
    expect(props().paths).toEqual(paths);
    expect(props().cameras).toEqual(cameras);
  });
});
