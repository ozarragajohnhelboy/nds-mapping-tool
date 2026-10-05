/**
 * Route lines on the road, and fallbacks that say so — DEV-382 — through the
 * real App.
 *
 * An imported route keeps the road OSRM drove to within a metre, where it used
 * to be cut down to a 12 m approximation that ran beside the road once zoomed
 * in, and its ATR pin stands on that road. A route the router could not drive
 * is a straight connector, which the route's card says in so many words (the
 * map draws it dashed: tests/routeAlignmentMap.test.tsx); dragging an end dot
 * to where a drive can be had makes it a road route again, and a re-drive that
 * fails marks the stretched line the same way.
 *
 * A stand-in MapCanvas hands the test the props the App gives it, so the
 * routes and pins can be read and the dots dragged; the geocoder places every
 * address it is asked for; and OSRM is whatever each test says it is.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, LatLon, RoutePair } from "../src/types";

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

type MapProps = ComponentProps<typeof import("../src/components/MapCanvas").MapCanvas>;
const map = vi.hoisted(() => ({ props: null as MapProps | null }));

vi.mock("../src/maps", () => ({ loadGoogleMaps: vi.fn(async () => {}) }));
vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: MapProps) => {
    map.props = props;
    return <div />;
  },
}));

import { fetchConfig, parseRouteFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { loadGoogleMaps } from "../src/maps";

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
  regions: [{ key: "NE_MIDATL", label: "NE & Mid Atlantic" }],
};

const METRES_PER_DEGREE = 111_320;

/** `origin` moved `north` and `east` metres. */
function offset(origin: LatLon, north: number, east: number): LatLon {
  const lonScale = METRES_PER_DEGREE * Math.cos((origin.lat * Math.PI) / 180);
  return { lat: origin.lat + north / METRES_PER_DEGREE, lon: origin.lon + east / lonScale };
}

/** How far `point` is from the nearest part of `line`, in metres. */
function offLine(point: LatLon, line: LatLon[]): number {
  const lonScale = METRES_PER_DEGREE * Math.cos((point.lat * Math.PI) / 180);
  const xy = (p: LatLon) => [p.lon * lonScale, p.lat * METRES_PER_DEGREE];
  const [px, py] = xy(point);
  let best = Infinity;
  for (let index = 1; index < line.length; index++) {
    const [ax, ay] = xy(line[index - 1]);
    const [bx, by] = xy(line[index]);
    const dx = bx - ax;
    const dy = by - ay;
    const span = dx * dx + dy * dy;
    const along = span === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / span));
    best = Math.min(best, Math.hypot(px - (ax + along * dx), py - (ay + along * dy)));
  }
  return best;
}

/** Creek Rd & NY 9G, and a junction a kilometre down 9G — the ticket's road. */
const NORTH = { lat: 41.833, lon: -73.8905 };
const SOUTH = offset(NORTH, -1000, 0);

/**
 * NY 9G as OSRM draws it between the two: a kilometre bowing ten metres east
 * at its middle, a vertex every 25 m. Ten metres is inside the old 12 m
 * thinning, which drew this as one straight chord ten metres off the road.
 */
const NY_9G: LatLon[] = Array.from({ length: 41 }, (_, index) => {
  const along = index / 40;
  return offset(NORTH, -1000 * along, 40 * along * (1 - along));
});

const end = (street: string): CsvRow => ({
  street,
  city: "Hyde Park",
  state: "NY",
  address: `${street}, Hyde Park, NY`,
  customId: "",
  lat: null,
  lon: null,
});

const PAIR: RoutePair = { beginning: end("Creek Rd & NY 9G"), ending: end("Fallkill Rd & NY 9G") };

const SPOTS: Record<string, LatLon> = {
  "Creek Rd & NY 9G, Hyde Park, NY": NORTH,
  "Fallkill Rd & NY 9G, Hyde Park, NY": SOUTH,
};

const STRAIGHT_NOTE = "Straight line – road route unavailable";

/** OSRM, as each test needs it: driving `line`, or down. */
const osrm = vi.fn<(url: string) => Response>();
const drives = (line: LatLon[]) =>
  osrm.mockImplementation(
    () =>
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [{ geometry: { coordinates: line.map((p) => [p.lon, p.lat]) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
const isDown = () => osrm.mockImplementation(() => new Response(null, { status: 503 }));

const realFetch = globalThis.fetch;

const routes = () => map.props!.routes;
const pinOf = (pinId: string) => map.props!.pins.find((pin) => pin.id === pinId)!;

async function importRoute(): Promise<void> {
  vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [PAIR], metadata: null });
  await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Routes" }));
  await screen.findByText("Route list");
  fireEvent.change(document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!, {
    target: { files: [new File(["Main Road"], "routes.xlsx")] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/1 route added, each with an ATR pin at its middle/, undefined, {
    timeout: 5000,
  });
}

/** Drag a route's ending dot to `to` and let it go, as MapCanvas reports it. */
async function dragEnding(to: LatLon): Promise<void> {
  const routeId = routes()[0].id;
  act(() => map.props!.onRouteDotDragState({ routeId, role: "ending" }));
  act(() => map.props!.onRouteDotDragged(routeId, "ending", to.lat, to.lon));
  await act(async () => map.props!.onRouteDotDragState(null));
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
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return url.includes("router.project-osrm.org/route/")
      ? osrm(url)
      : new Response(null, { status: 503 });
  }) as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(async () => {
  cleanup();
  osrm.mockReset();
  map.props = null;
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
});

describe("an imported route", () => {
  it("keeps the road OSRM drove to within a metre", async () => {
    drives(NY_9G);
    await importRoute();
    const [route] = routes();
    expect(route.points.length).toBeGreaterThan(2);
    for (const point of NY_9G) expect(offLine(point, route.points)).toBeLessThanOrEqual(1);
    expect(route.straight).toBeFalsy();
  });

  it("stands its ATR pin on the road, not beside it", async () => {
    drives(NY_9G);
    await importRoute();
    const pin = pinOf(routes()[0].stops[0].pinId);
    expect(offLine(pin, NY_9G)).toBeLessThanOrEqual(1);
  });

  it("keeps its ends at the junctions they were looked up at", async () => {
    // OSRM starts its line on the road it snapped to, a few metres off the
    // geocoded corner; the dots stay on the corners the list named.
    drives([offset(NORTH, 0, 4), ...NY_9G.slice(1, -1), offset(SOUTH, 0, 4)]);
    await importRoute();
    const [route] = routes();
    expect(route.beginning.at).toEqual(NORTH);
    expect(route.ending.at).toEqual(SOUTH);
  });

  it("says nothing about a fallback when it was driven", async () => {
    drives(NY_9G);
    await importRoute();
    expect(screen.queryByText(STRAIGHT_NOTE)).not.toBeInTheDocument();
  });
});

describe("a route OSRM could not drive", () => {
  it("is a straight connector its card says is one", async () => {
    isDown();
    await importRoute();
    const [route] = routes();
    expect(route.straight).toBe(true);
    expect(route.points).toEqual([NORTH, SOUTH]);
    expect(screen.getByText(STRAIGHT_NOTE)).toBeInTheDocument();
    expect(screen.getAllByText(/drawn dashed until an end is dragged/).length).toBeGreaterThan(0);
  });

  it("becomes a road route once a dragged end can be driven", async () => {
    isDown();
    await importRoute();
    drives(NY_9G);
    await dragEnding(offset(SOUTH, -20, 0));
    await waitFor(() => expect(routes()[0].straight).toBeFalsy());
    expect(routes()[0].points.length).toBeGreaterThan(2);
    expect(screen.queryByText(STRAIGHT_NOTE)).not.toBeInTheDocument();
  });
});

describe("a re-drive that fails", () => {
  it("marks the stretched line as a fallback", async () => {
    drives(NY_9G);
    await importRoute();
    isDown();
    await dragEnding(offset(SOUTH, -50, 30));
    await waitFor(() => expect(routes()[0].straight).toBe(true));
    expect(screen.getByText(STRAIGHT_NOTE)).toBeInTheDocument();
  });
});
