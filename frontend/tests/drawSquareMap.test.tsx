/**
 * Draw a square — DEV-381 — on the map's side, through the real MapCanvas over
 * a stand-in for Google Maps.
 *
 * Armed, a click on the map is reported once, as where it landed (the App
 * makes the square); until then an outline of the 30 m square follows the
 * pointer, takes no clicks, and hides when the pointer leaves the map; and
 * disarmed, the click and the outline both go. While it is armed the map
 * wears the crosshair every placing tool does, and areas let the click
 * through to the ground.
 *
 * The stand-in map keeps the listeners bound to it so a test can fire "click"
 * and "mousemove" the way Google would; the Polygon records its options and
 * path; everything else MapCanvas asks of Google is a value that accepts any
 * call and answers with another of itself (as in tests/shapeDragMap.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MapCanvas } from "../src/components/MapCanvas";
import { DEFAULT_LAYERS } from "../src/layers";
import { distanceMetres } from "../src/ruler";
import { squareRing } from "../src/squareTool";
import { newPolygon, type LatLon, type MapPolygon } from "../src/types";

type Handler = (event?: unknown) => void;

/** Whatever Google hands back that these tests never look at. */
function inert(): unknown {
  return new Proxy(function () {}, {
    get: (_target, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : inert(),
    apply: () => inert(),
    construct: () => inert() as object,
  });
}

/** A listener list whose `remove` really removes — the mode going off has to
 *  take its click away. */
class Listeners {
  private handlers = new Map<string, Handler[]>();
  add(eventName: string, handler: Handler) {
    this.handlers.set(eventName, [...(this.handlers.get(eventName) ?? []), handler]);
    return {
      remove: () =>
        this.handlers.set(
          eventName,
          (this.handlers.get(eventName) ?? []).filter((h) => h !== handler),
        ),
    };
  }
  count(eventName: string) {
    return this.handlers.get(eventName)?.length ?? 0;
  }
  fire(eventName: string, event?: unknown) {
    [...(this.handlers.get(eventName) ?? [])].forEach((handler) => handler(event));
  }
}

const latLng = (point: LatLon) => ({ lat: () => point.lat, lng: () => point.lon });

class FakeMap {
  static current: FakeMap | null = null;
  readonly listeners = new Listeners();
  readonly options: Record<string, unknown> = {};
  constructor() {
    FakeMap.current = this;
    return new Proxy(this, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : inert()),
    });
  }
  addListener(eventName: string, handler: Handler) {
    return this.listeners.add(eventName, handler);
  }
  setOptions(options: Record<string, unknown>) {
    Object.assign(this.options, options);
  }
  /** What the pointer does over the map, as Google reports it. */
  fire(eventName: string, at?: LatLon) {
    this.listeners.fire(eventName, at ? { latLng: latLng(at) } : {});
  }
}

class FakePolygon {
  static made: FakePolygon[] = [];
  readonly options: Record<string, unknown>;
  ring: LatLon[];
  constructor(options: Record<string, unknown>) {
    this.options = { ...options };
    this.ring = ((options.paths ?? []) as Array<{ lat: number; lng: number }>).map((p) => ({
      lat: p.lat,
      lon: p.lng,
    }));
    FakePolygon.made.push(this);
    return new Proxy(this, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : inert()),
    });
  }
  setOptions(options: Record<string, unknown>) {
    Object.assign(this.options, options);
  }
  setPaths(paths: Array<{ lat: number; lng: number }>) {
    this.ring = paths.map((p) => ({ lat: p.lat, lon: p.lng }));
  }
  setVisible(visible: boolean) {
    this.options.visible = visible;
  }
  setMap(map: unknown) {
    this.options.map = map;
  }
  setDraggable(draggable: boolean) {
    this.options.draggable = draggable;
  }
  getPath() {
    const points = this.ring.map(latLng);
    return {
      getArray: () => points,
      getLength: () => points.length,
      getAt: (i: number) => points[i],
      addListener: () => ({ remove: () => {} }),
    };
  }
  addListener() {
    return { remove: () => {} };
  }
}

function installGoogle() {
  FakeMap.current = null;
  FakePolygon.made = [];
  const maps: Record<string | symbol, unknown> = {
    Map: FakeMap,
    Polygon: FakePolygon,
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

const AREA: MapPolygon = {
  ...newPolygon(squareRing({ lat: 40.7, lon: -74 }, 60), "Site"),
  id: "site",
};

type Props = ComponentProps<typeof MapCanvas>;

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    mapsStatus: "ready",
    mapsError: "",
    pins: [],
    polygons: [AREA],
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
    props,
    rerender(next: Partial<Props>) {
      props = { ...props, ...next };
      view.rerender(<MapCanvas {...props} />);
    },
  };
}

const map = () => FakeMap.current!;
/** The stored area's overlay, by its first corner. */
const areaOverlay = () =>
  FakePolygon.made.find(
    (overlay) =>
      overlay.ring.length > 0 && Math.abs(overlay.ring[0].lat - AREA.ring[0].lat) < 1e-12,
  )!;
/** The square-to-be that follows the pointer: the one area MapCanvas draws
 *  for itself without a click of its own. */
const outlines = () => FakePolygon.made.filter((overlay) => overlay.options.clickable === false && overlay !== areaOverlay());
const liveOutline = () => outlines().find((overlay) => overlay.options.map !== null);

const HERE: LatLon = { lat: 33.3807, lon: -84.7997 };

beforeEach(() => {
  installGoogle();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "google");
});

describe("a click while Draw a square is armed", () => {
  it("is reported once, as where it landed", () => {
    const { props } = renderMap({ squareMode: true });

    map().fire("click", HERE);

    expect(props.onSquareAdd).toHaveBeenCalledExactlyOnceWith(HERE.lat, HERE.lon);
    // Nothing else hears it as its own: not a pin, not a corner of a trace.
    expect(props.onMapClick).not.toHaveBeenCalled();
    expect(props.onPolygonAdd).not.toHaveBeenCalled();
    expect(props.onSelectionClear).not.toHaveBeenCalled();
  });

  it("is not listened for when the tool is not armed, or once it is put away", () => {
    const view = renderMap();
    map().fire("click", HERE);
    expect(view.props.onSquareAdd).not.toHaveBeenCalled();

    view.rerender({ squareMode: true });
    view.rerender({ squareMode: false });
    map().fire("click", HERE);
    expect(view.props.onSquareAdd).not.toHaveBeenCalled();
  });

  it("wears the crosshair, and lets the click through the areas to the ground", () => {
    const view = renderMap();
    expect(areaOverlay().options.clickable).toBe(true);

    view.rerender({ squareMode: true });
    expect(map().options.draggableCursor).toBe("crosshair");
    expect(areaOverlay().options.clickable).toBe(false);

    view.rerender({ squareMode: false });
    expect(map().options.draggableCursor).toBeNull();
    expect(areaOverlay().options.clickable).toBe(true);
  });
});

describe("the outline that follows the pointer", () => {
  it("is the 30 m square the click would place, centred under the pointer", () => {
    renderMap({ squareMode: true });
    expect(liveOutline()?.options.visible).toBe(false);

    map().fire("mousemove", HERE);

    const outline = liveOutline()!;
    expect(outline.options.visible).toBe(true);
    expect(outline.ring).toEqual(squareRing(HERE));
    expect(distanceMetres(outline.ring[0], outline.ring[1])).toBeCloseTo(30, 1);

    // And follows it.
    const next = { lat: HERE.lat + 0.001, lon: HERE.lon - 0.002 };
    map().fire("mousemove", next);
    expect(outline.ring).toEqual(squareRing(next));
  });

  it("takes no clicks, so the one that places the square reaches the map", () => {
    renderMap({ squareMode: true });
    map().fire("mousemove", HERE);

    expect(liveOutline()!.options.clickable).toBe(false);
  });

  it("hides when the pointer leaves the map", () => {
    renderMap({ squareMode: true });
    map().fire("mousemove", HERE);

    map().fire("mouseout");

    expect(liveOutline()!.options.visible).toBe(false);
  });

  it("goes with the mode — placed or put away — and is never left behind", () => {
    const view = renderMap({ squareMode: true });
    map().fire("mousemove", HERE);
    expect(liveOutline()).toBeDefined();

    view.rerender({ squareMode: false });

    expect(liveOutline()).toBeUndefined();
    expect(map().listeners.count("mousemove")).toBe(0);
  });

  it("is not drawn for any other tool", () => {
    for (const armed of [
      { dropMode: true },
      { drawMode: true },
      { pathMode: true },
      { cameraMode: true },
      { iconMode: true },
    ]) {
      cleanup();
      installGoogle();
      renderMap(armed);
      map().fire("mousemove", HERE);
      expect(outlines()).toHaveLength(0);
    }
  });
});
