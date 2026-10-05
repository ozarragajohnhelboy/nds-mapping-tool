/**
 * Route lines and pins drawn where they are — DEV-382 — on the map's side,
 * through the real MapCanvas over a stand-in for Google Maps.
 *
 * A pushpin stands on its needle: Google Earth's pushpin leans, its needle
 * coming down at x 20 of the 64px artwork, and the API's default anchor (the
 * bottom centre, x 32) stood it 12px west of its point at every zoom. Picked,
 * the border grows the image and the anchor moves with it. And a route's line
 * is solid when it was driven, dashed when it is a straight fallback the
 * router never confirmed, its dashes spaced again as the zoom changes.
 *
 * The stand-in Map keeps its listeners and its zoom; Marker and Polyline
 * record their options; Point and Size are plain values; everything else
 * MapCanvas asks of Google is a value that accepts any call and answers with
 * another of itself (as in tests/shapeDragMap.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MapCanvas } from "../src/components/MapCanvas";
import { DEFAULT_LAYERS } from "../src/layers";
import { newPin, newRoute, type LatLon, type MapRoute, type Pin } from "../src/types";

type Handler = (event?: unknown) => void;
type Options = Record<string, unknown>;

/** Whatever Google hands back that these tests never look at. */
function inert(): unknown {
  return new Proxy(function () {}, {
    get: (_target, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : inert(),
    apply: () => inert(),
    construct: () => inert() as object,
  });
}

/** Answers with itself for every method these tests do not define. */
const lenient = <T extends object>(target: T): T =>
  new Proxy(target, { get: (t, key) => (key in t ? Reflect.get(t, key) : inert()) });

const latLng = (point: { lat: number; lng: number }) => ({
  lat: () => point.lat,
  lng: () => point.lng,
});

class FakeMap {
  static current: FakeMap | null = null;
  zoom = 15;
  private handlers = new Map<string, Handler[]>();
  constructor() {
    FakeMap.current = this;
    return lenient(this);
  }
  getZoom() {
    return this.zoom;
  }
  addListener(eventName: string, handler: Handler) {
    this.handlers.set(eventName, [...(this.handlers.get(eventName) ?? []), handler]);
    return {
      remove: () =>
        this.handlers.set(
          eventName,
          (this.handlers.get(eventName) ?? []).filter((h) => h !== handler),
        ),
    };
  }
  /** The analyst zooms, as Google reports it. */
  zoomTo(zoom: number) {
    this.zoom = zoom;
    [...(this.handlers.get("zoom_changed") ?? [])].forEach((handler) => handler());
  }
}

class FakeMarker {
  static made: FakeMarker[] = [];
  static MAX_ZINDEX = 1_000_000;
  readonly options: Options;
  constructor(options: Options) {
    this.options = { ...options };
    FakeMarker.made.push(this);
    return lenient(this);
  }
  setIcon(icon: unknown) {
    this.options.icon = icon;
  }
  setPosition(position: { lat: number; lng: number }) {
    this.options.position = position;
  }
  getPosition() {
    const at = this.options.position as { lat: number; lng: number } | undefined;
    return at ? latLng(at) : null;
  }
  setMap(map: unknown) {
    this.options.map = map;
  }
  addListener() {
    return { remove: () => {} };
  }
}

class FakePolyline {
  static made: FakePolyline[] = [];
  readonly options: Options;
  constructor(options: Options = {}) {
    this.options = { ...options };
    FakePolyline.made.push(this);
    return lenient(this);
  }
  setOptions(options: Options) {
    Object.assign(this.options, options);
  }
  setPath(path: unknown) {
    this.options.path = path;
  }
  setMap(map: unknown) {
    this.options.map = map;
  }
  addListener() {
    return { remove: () => {} };
  }
}

class Point {
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}
}
class Size {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
}

function installGoogle() {
  FakeMap.current = null;
  FakeMarker.made = [];
  FakePolyline.made = [];
  const maps: Record<string | symbol, unknown> = {
    Map: FakeMap,
    Marker: FakeMarker,
    Polyline: FakePolyline,
    Point,
    Size,
    event: {
      clearInstanceListeners: () => {},
      trigger: () => {},
      addListenerOnce: () => ({ remove: () => {} }),
    },
  };
  (window as unknown as { google: unknown }).google = {
    maps: new Proxy(maps, { get: (target, key) => (key in target ? target[key] : inert()) }),
  };
}

const HYDE_PARK = { lat: 41.833, lon: -73.8905 };
const SOUTH = { lat: 41.82, lon: -73.895 };

const PIN: Pin = { ...newPin(HYDE_PARK.lat, HYDE_PARK.lon, "Creek Rd & NY 9G", "blue"), id: "pin" };

const end = (at: LatLon, label: string) => ({ at, label, address: `${label}, Hyde Park, NY` });

/** A route the router drove, and one it could not — a straight connector. */
const DRIVEN: MapRoute = {
  ...newRoute(
    "Route 001",
    end(HYDE_PARK, "Creek Rd"),
    end(SOUTH, "Fallkill Rd"),
    [HYDE_PARK, { lat: 41.828, lon: -73.892 }, SOUTH],
    "pin",
  ),
  id: "driven",
};
const STRAIGHT: MapRoute = {
  ...newRoute("Route 002", end(HYDE_PARK, "Creek Rd"), end(SOUTH, "Fallkill Rd"), [HYDE_PARK, SOUTH], "", true),
  id: "straight",
};

type Props = ComponentProps<typeof MapCanvas>;

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    mapsStatus: "ready",
    mapsError: "",
    pins: [],
    polygons: [],
    paths: [],
    cameras: [],
    icons: [],
    iconShapes: [],
    routes: [],
    referenceLayer: null,
    referenceShown: new Set<number>(),
    layers: DEFAULT_LAYERS,
    onReferencePointContextMenu: vi.fn(),
    defaultOtherKey: "blue",
    otherPinPresets: [],
    mapTheme: "light",
    mapView: "roadmap",
    dropMode: false,
    drawMode: false,
    squareMode: false,
    pathMode: false,
    pathColor: "grn",
    cameraMode: false,
    iconMode: false,
    rulerShape: null,
    rulerPoints: [],
    rulerDone: false,
    rulerMouseNav: true,
    onRulerPoint: vi.fn(),
    onRulerCursor: vi.fn(),
    onRulerFinish: vi.fn(),
    onRulerUndo: vi.fn(),
    measuredRoute: null,
    sidebarCollapsed: false,
    panelOpen: false,
    hoveredPinId: null,
    focusPinId: null,
    focusPinSignal: 0,
    onMapReady: vi.fn(),
    onMapClick: vi.fn(),
    onMarkerDragState: vi.fn(),
    onMarkerDragged: vi.fn(),
    onMarkerClick: vi.fn(),
    onMarkerContextMenu: vi.fn(),
    onRouteDotDragState: vi.fn(),
    onRouteDotDragged: vi.fn(),
    onPolygonAdd: vi.fn(),
    onPathAdd: vi.fn(),
    onSquareAdd: vi.fn(),
    onCameraAdd: vi.fn(),
    onIconAdd: vi.fn(),
    onDrawFinish: vi.fn(),
    onPolygonChange: vi.fn(),
    onPolygonMove: vi.fn(),
    onPathChange: vi.fn(),
    onPathMove: vi.fn(),
    onPolygonRemove: vi.fn(),
    onPathRemove: vi.fn(),
    selectedPolygonId: null,
    onPolygonSelect: vi.fn(),
    selectedPathId: null,
    onPathSelect: vi.fn(),
    selectedPinId: null,
    onCameraDragged: vi.fn(),
    onCameraSelect: vi.fn(),
    selectedCameraId: null,
    onIconDragged: vi.fn(),
    onIconSelect: vi.fn(),
    selectedIconId: null,
    onSelectionClear: vi.fn(),
    onStreetViewChange: vi.fn(),
    streetViewDrawMode: false,
    streetViewDraft: [],
    onStreetViewPoint: vi.fn(),
    onNotice: vi.fn(),
    hiddenIds: new Set<string>(),
    fitRequest: null,
    searchResult: null,
    ...overrides,
  };
}

function renderMap(overrides: Partial<Props> = {}) {
  let props = baseProps(overrides);
  const view = render(<MapCanvas {...props} />);
  return {
    rerender(next: Partial<Props>) {
      props = { ...props, ...next };
      view.rerender(<MapCanvas {...props} />);
    },
  };
}

/** The one marker standing at a point. */
function markerAt(at: LatLon): FakeMarker {
  const found = FakeMarker.made.filter((marker) => {
    const position = marker.options.position as { lat: number; lng: number } | undefined;
    return position?.lat === at.lat && position?.lng === at.lon;
  });
  expect(found).toHaveLength(1);
  return found[0];
}

/** The line drawn for a route, by the path it was given. */
function lineOf(route: MapRoute): FakePolyline {
  const found = FakePolyline.made.filter((line) => {
    const path = line.options.path as { lat: number; lng: number }[] | undefined;
    return (
      line.options.map !== null &&
      path?.length === route.points.length &&
      path.every((point, i) => point.lat === route.points[i].lat && point.lng === route.points[i].lon)
    );
  });
  expect(found).toHaveLength(1);
  return found[0];
}

type Dash = { icon: { path: string }; repeat: string };
const dashesOf = (line: FakePolyline) => (line.options.icons ?? []) as Dash[];
const gapOf = (line: FakePolyline) => parseFloat(dashesOf(line)[0].repeat);

beforeEach(() => {
  installGoogle();
  // Asked whether to animate pins in; the answer does not matter here.
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { google?: unknown }).google;
});

describe("a pin stands on its needle", () => {
  it("anchors the pushpin at its needle, not at the bottom centre", () => {
    renderMap({ pins: [PIN] });
    const icon = markerAt(HYDE_PARK).options.icon as { anchor: Point };
    expect(icon.anchor).toEqual(new Point(20, 62));
  });

  it("keeps the needle on the point once the pin is picked and wears its border", async () => {
    // The border is traced from the artwork's pixels; the stand-in image hands
    // back a 64px pushpin the moment it is asked for one.
    const realGetContext = HTMLCanvasElement.prototype.getContext;
    const realToDataURL = HTMLCanvasElement.prototype.toDataURL;
    class LoadedImage {
      naturalWidth = 64;
      naturalHeight = 64;
      crossOrigin = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", LoadedImage);
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        drawImage: () => {},
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
        }),
        putImageData: () => {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,picked";
    try {
      renderMap({ pins: [PIN], selectedPinId: PIN.id });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const icon = markerAt(HYDE_PARK).options.icon as { url: string; anchor: Point };
      expect(icon.url).toBe("data:image/png;base64,picked");
      // The border is 3px all round, so the needle is 3px further in and down.
      expect(icon.anchor).toEqual(new Point(23, 65));
    } finally {
      vi.unstubAllGlobals();
      HTMLCanvasElement.prototype.getContext = realGetContext;
      HTMLCanvasElement.prototype.toDataURL = realToDataURL;
    }
  });
});

describe("a route's line", () => {
  it("is solid for a route the router drove", () => {
    renderMap({ routes: [DRIVEN] });
    const line = lineOf(DRIVEN);
    expect(line.options.strokeOpacity).toBe(0.9);
    expect(dashesOf(line)).toEqual([]);
  });

  it("is dashed for a straight fallback, over a faint core", () => {
    renderMap({ routes: [STRAIGHT] });
    const line = lineOf(STRAIGHT);
    expect(line.options.strokeOpacity).toBeLessThan(0.9);
    expect(dashesOf(line)).toHaveLength(1);
    expect(dashesOf(line)[0].icon.path).toBe("M 0,-1 0,1");
  });

  it("goes solid when the fallback is driven again", () => {
    const map = renderMap({ routes: [STRAIGHT] });
    const driven: MapRoute = { ...STRAIGHT, points: DRIVEN.points, straight: undefined };
    map.rerender({ routes: [driven] });
    const line = lineOf(driven);
    expect(line.options.strokeOpacity).toBe(0.9);
    expect(dashesOf(line)).toEqual([]);
  });

  it("turns dashed when a re-drive fails and the route says so", () => {
    const map = renderMap({ routes: [DRIVEN] });
    const fallen: MapRoute = { ...DRIVEN, straight: true };
    map.rerender({ routes: [fallen] });
    expect(dashesOf(lineOf(fallen))).toHaveLength(1);
  });

  it("spaces the dashes for the zoom, so a long fallback never carries thousands", () => {
    renderMap({ routes: [STRAIGHT] });
    const line = lineOf(STRAIGHT);
    act(() => FakeMap.current!.zoomTo(12));
    const zoomedOut = gapOf(line);
    act(() => FakeMap.current!.zoomTo(21));
    const zoomedIn = gapOf(line);
    // Close together when the line is short on screen, further apart when it
    // runs for tens of thousands of pixels — never more than a few hundred.
    expect(zoomedIn).toBeGreaterThan(zoomedOut);
    expect(zoomedOut).toBeGreaterThanOrEqual(18);
  });
});
