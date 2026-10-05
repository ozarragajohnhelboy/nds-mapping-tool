/**
 * Dragging a whole area or path — DEV-380 — on the map's side, through the
 * real MapCanvas over a stand-in for Google Maps.
 *
 * Only the picked area or path can be dragged whole — a line that came in
 * with a file included — and none while a tool is armed; a drag reaches the
 * app once, as how far the shape went, and never as a reshape as well,
 * whether Google rewrites the path as the shape goes or only as it lands; a
 * corner dragged is still a reshape and never a move; the pointer says "move"
 * over the picked shape's body and nowhere else; the shape being carried is
 * never snatched back by a re-render meanwhile; and every line shows its
 * handles all the time, one that came in with a file as much as one drawn here.
 *
 * The stand-in is a real enough Polygon and Polyline (options, listeners, a
 * path that raises Google's set_at) and, for everything else MapCanvas asks
 * of Google, a value that accepts any call and answers with another of itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MapCanvas } from "../src/components/MapCanvas";
import { DEFAULT_LAYERS } from "../src/layers";
import { newPath, newPolygon, type LatLon, type MapPath, type MapPolygon } from "../src/types";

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

const latLng = (point: { lat: number; lng: number }) => ({
  lat: () => point.lat,
  lng: () => point.lng,
});
type FakeLatLng = ReturnType<typeof latLng>;

class Listeners {
  private handlers = new Map<string, Handler[]>();
  add(eventName: string, handler: Handler) {
    this.handlers.set(eventName, [...(this.handlers.get(eventName) ?? []), handler]);
    return { remove: () => {} };
  }
  fire(eventName: string, event?: unknown) {
    this.handlers.get(eventName)?.forEach((handler) => handler(event));
  }
  clear() {
    this.handlers.clear();
  }
}

class FakePath {
  readonly listeners = new Listeners();
  constructor(private points: FakeLatLng[]) {}
  getArray() {
    return this.points;
  }
  getLength() {
    return this.points.length;
  }
  getAt(index: number) {
    return this.points[index];
  }
  setAt(index: number, point: { lat: number; lng: number }) {
    this.points[index] = latLng(point);
    this.listeners.fire("set_at", index);
  }
  removeAt(index: number) {
    this.points.splice(index, 1);
    this.listeners.fire("remove_at", index);
  }
  addListener(eventName: string, handler: Handler) {
    return this.listeners.add(eventName, handler);
  }
}

/** An area's Polygon or a path's Polyline — the two share everything a drag
 *  touches. */
class FakeShape {
  static made: FakeShape[] = [];
  readonly options: Record<string, unknown>;
  readonly listeners = new Listeners();
  path: FakePath;
  setPathCalls = 0;

  constructor(options: Record<string, unknown>) {
    this.options = { ...options };
    // A Polygon is handed `paths`, a Polyline `path` — or nothing yet, for
    // the lines MapCanvas draws for itself (the ruler's, a trace's preview).
    const points = (options.paths ?? options.path ?? []) as Array<{ lat: number; lng: number }>;
    this.path = new FakePath(points.map(latLng));
    FakeShape.made.push(this);
    // Anything else MapCanvas asks of a line it draws for itself is taken
    // and ignored.
    return new Proxy(this, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : inert()),
    });
  }
  setOptions(options: Record<string, unknown>) {
    Object.assign(this.options, options);
  }
  setDraggable(draggable: boolean) {
    this.options.draggable = draggable;
  }
  getDraggable() {
    return this.options.draggable === true;
  }
  setEditable(editable: boolean) {
    this.options.editable = editable;
  }
  getEditable() {
    return this.options.editable === true;
  }
  setMap(map: unknown) {
    this.options.map = map;
  }
  setVisible(visible: boolean) {
    this.options.visible = visible;
  }
  getPath() {
    return this.path;
  }
  setPath(points: Array<{ lat: number; lng: number }>) {
    this.setPathCalls += 1;
    this.path = new FakePath(points.map(latLng));
  }
  addListener(eventName: string, handler: Handler) {
    return this.listeners.add(eventName, handler);
  }
  clear() {
    this.listeners.clear();
  }

  get draggable() {
    return this.options.draggable === true;
  }
  /** What a pointer event on it says about where it landed. */
  fire(eventName: string, event: { vertex?: number; edge?: number } = {}) {
    this.listeners.fire(eventName, event);
  }
  /** Carry it the way Google does: every corner rewritten, set_at on each. */
  shift(lat: number, lon: number) {
    this.path.getArray().forEach((point, index) =>
      this.path.setAt(index, { lat: point.lat() + lat, lng: point.lng() + lon }),
    );
  }
  ring(): LatLon[] {
    return this.path.getArray().map((point) => ({ lat: point.lat(), lon: point.lng() }));
  }
}

class FakePolygon extends FakeShape {}
class FakePolyline extends FakeShape {}

function installGoogle() {
  FakeShape.made = [];
  const maps: Record<string | symbol, unknown> = {
    Polygon: FakePolygon,
    Polyline: FakePolyline,
    event: {
      clearInstanceListeners: (target: { clear?: () => void; listeners?: Listeners }) => {
        if (target instanceof FakePath) target.listeners.clear();
        else target.clear?.();
      },
      trigger: () => {},
      addListenerOnce: () => ({ remove: () => {} }),
    },
  };
  (window as unknown as { google: unknown }).google = {
    maps: new Proxy(maps, { get: (target, key) => (key in target ? target[key] : inert()) }),
  };
}

const square = (lat: number, lon: number): LatLon[] => [
  { lat: lat + 0.0005, lon: lon + 0.0005 },
  { lat: lat + 0.0005, lon: lon - 0.0005 },
  { lat: lat - 0.0005, lon: lon - 0.0005 },
  { lat: lat - 0.0005, lon: lon + 0.0005 },
];

const AREA: MapPolygon = { ...newPolygon(square(40.7, -74), "Site"), id: "site" };
const OTHER: MapPolygon = { ...newPolygon(square(40.71, -74.01), "Other"), id: "other" };

/** A line drawn in the app, and one that came in with a file (it carries the
 *  folder it sat in there). */
const LINE: MapPath = {
  ...newPath(
    [
      { lat: 40.72, lon: -74.02 },
      { lat: 40.721, lon: -74.018 },
      { lat: 40.7205, lon: -74.016 },
    ],
    "Path",
  ),
  id: "line",
};
const UPLOADED: MapPath = {
  ...newPath(
    [
      { lat: 40.73, lon: -74.03 },
      { lat: 40.731, lon: -74.028 },
    ],
    "Client route",
  ),
  id: "uploaded",
  sourceFolder: ["Routes"],
};

type Props = ComponentProps<typeof MapCanvas>;

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    mapsStatus: "ready",
    mapsError: "",
    pins: [],
    polygons: [AREA, OTHER],
    paths: [LINE, UPLOADED],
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

/** The overlay drawn for an area or a path, by its first point. */
function overlayOf(shape: MapPolygon | MapPath): FakeShape {
  const kind = "ring" in shape ? FakePolygon : FakePolyline;
  const first = "ring" in shape ? shape.ring[0] : shape.points[0];
  const found = FakeShape.made.filter(
    (overlay) =>
      overlay instanceof kind &&
      overlay.options.map !== null &&
      overlay.ring().length > 0 &&
      Math.abs(overlay.ring()[0].lat - first.lat) < 1e-9 &&
      Math.abs(overlay.ring()[0].lon - first.lon) < 1e-9,
  );
  expect(found).toHaveLength(1);
  return found[0];
}

const container = () => document.querySelector<HTMLElement>(".map-container")!;

/** Let a drag that was just let go settle — it is read a turn later. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  installGoogle();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "google");
});

describe("which areas can be dragged whole", () => {
  it("is only the picked one", () => {
    const map = renderMap();
    expect(overlayOf(AREA).draggable).toBe(false);
    expect(overlayOf(OTHER).draggable).toBe(false);

    map.rerender({ selectedPolygonId: AREA.id });
    expect(overlayOf(AREA).draggable).toBe(true);
    expect(overlayOf(OTHER).draggable).toBe(false);

    map.rerender({ selectedPolygonId: OTHER.id });
    expect(overlayOf(AREA).draggable).toBe(false);
    expect(overlayOf(OTHER).draggable).toBe(true);

    map.rerender({ selectedPolygonId: null });
    expect(overlayOf(OTHER).draggable).toBe(false);
  });

  it("is draggable from the moment it is drawn when it is drawn picked", () => {
    renderMap({ selectedPolygonId: AREA.id });
    expect(overlayOf(AREA).draggable).toBe(true);
  });

  it("is none of them while a tool is armed — those clicks go through to the ground", () => {
    const map = renderMap({ selectedPolygonId: AREA.id });
    for (const armed of [
      { dropMode: true },
      { drawMode: true },
      { squareMode: true },
      { pathMode: true },
      { cameraMode: true },
      { iconMode: true },
      { rulerShape: "line" as const },
    ]) {
      map.rerender(armed);
      expect(overlayOf(AREA).draggable).toBe(false);
      expect(overlayOf(AREA).options.clickable).toBe(false);
      map.rerender({
        dropMode: false,
        drawMode: false,
        squareMode: false,
        pathMode: false,
        cameraMode: false,
        iconMode: false,
        rulerShape: null,
      });
      expect(overlayOf(AREA).draggable).toBe(true);
    }
  });

  it("keeps every area's corners editable, picked or not", () => {
    renderMap({ selectedPolygonId: AREA.id });
    expect(overlayOf(AREA).options.editable).toBe(true);
    expect(overlayOf(OTHER).options.editable).toBe(true);
  });
});

describe("a whole-area drag", () => {
  it("reaches the app once, as how far the area went, and never as a reshape", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.shift(0.0004, 0.0002);
    overlay.shift(0.0006, 0.0003);
    overlay.fire("dragend");
    await settle();

    expect(props.onPolygonChange).not.toHaveBeenCalled();
    expect(props.onPolygonMove).toHaveBeenCalledTimes(1);
    const [id, by] = vi.mocked(props.onPolygonMove).mock.calls[0];
    expect(id).toBe(AREA.id);
    expect(by.lat).toBeCloseTo(0.001, 12);
    expect(by.lon).toBeCloseTo(0.0005, 12);
  });

  it("is the same when Google only rewrites the path as the drag ends", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.fire("dragend");
    overlay.shift(-0.002, 0.001);
    await settle();

    expect(props.onPolygonChange).not.toHaveBeenCalled();
    expect(props.onPolygonMove).toHaveBeenCalledTimes(1);
    expect(vi.mocked(props.onPolygonMove).mock.calls[0][1].lat).toBeCloseTo(-0.002, 12);
  });

  it("reports nothing when the area is put back where it was", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0.001);
    overlay.shift(-0.001, -0.001);
    overlay.fire("dragend");
    await settle();

    expect(props.onPolygonMove).not.toHaveBeenCalled();
    expect(props.onPolygonChange).not.toHaveBeenCalled();
  });

  it("is not snatched back by a re-render while it is being carried", async () => {
    const map = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0);
    // Something else in the document changed meanwhile: the areas arrive as
    // a new array, still holding where this one was before the drag.
    map.rerender({ polygons: [{ ...AREA }, OTHER] });
    expect(overlay.setPathCalls).toBe(0);
    expect(overlay.ring()[0].lat).toBeCloseTo(AREA.ring[0].lat + 0.001, 12);

    overlay.fire("dragend");
    await settle();
    expect(map.props.onPolygonMove).toHaveBeenCalledTimes(1);
  });

  it("stays the picked area's to the end, even if the pick is dropped mid-drag", async () => {
    const map = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    map.rerender({ selectedPolygonId: null });
    expect(overlay.draggable).toBe(true);

    overlay.shift(0, 0.001);
    overlay.fire("dragend");
    await settle();
    expect(map.props.onPolygonMove).toHaveBeenCalledTimes(1);
    // Landed: back to what the pick says.
    expect(overlay.draggable).toBe(false);
  });

  it("is dropped, unreported, when its area leaves the map before it lands", async () => {
    const map = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0.001);
    map.rerender({ polygons: [OTHER], selectedPolygonId: null });
    overlay.fire("dragend");
    await settle();

    expect(map.props.onPolygonMove).not.toHaveBeenCalled();
    expect(map.props.onPolygonChange).not.toHaveBeenCalled();
  });

  it("leaves the next reshape a reshape", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0);
    overlay.fire("dragend");
    await settle();
    overlay.path.setAt(0, { lat: 41, lng: -74 });

    expect(props.onPolygonMove).toHaveBeenCalledTimes(1);
    expect(props.onPolygonChange).toHaveBeenCalledTimes(1);
    expect(vi.mocked(props.onPolygonChange).mock.calls[0][1][0]).toEqual({ lat: 41, lon: -74 });
  });
});

describe("a corner dragged", () => {
  it("is still a reshape, and never a move", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.path.setAt(2, { lat: 40.699, lng: -74.001 });
    await settle();

    expect(props.onPolygonChange).toHaveBeenCalledTimes(1);
    expect(props.onPolygonMove).not.toHaveBeenCalled();
  });

  it("is a reshape, once, even if Google ever wrapped it in a drag of the area", async () => {
    const { props } = renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);

    overlay.fire("dragstart");
    overlay.path.setAt(2, { lat: 40.6992, lng: -74.0007 });
    overlay.path.setAt(2, { lat: 40.699, lng: -74.001 });
    overlay.fire("dragend");
    await settle();

    expect(props.onPolygonMove).not.toHaveBeenCalled();
    expect(props.onPolygonChange).toHaveBeenCalledTimes(1);
    expect(vi.mocked(props.onPolygonChange).mock.calls[0][1][2]).toEqual({ lat: 40.699, lon: -74.001 });
  });
});

describe("the pointer over an area", () => {
  it("says move over the picked area's fill", () => {
    renderMap({ selectedPolygonId: AREA.id });
    overlayOf(AREA).fire("mousemove", {});
    expect(container()).toHaveClass("is-over-movable-area");

    overlayOf(AREA).fire("mouseout");
    expect(container()).not.toHaveClass("is-over-movable-area");
  });

  it("leaves a corner or mid-edge handle its own cursor — a drag there reshapes", () => {
    renderMap({ selectedPolygonId: AREA.id });
    overlayOf(AREA).fire("mousemove", { vertex: 1 });
    expect(container()).not.toHaveClass("is-over-movable-area");
    overlayOf(AREA).fire("mousemove", { edge: 0 });
    expect(container()).not.toHaveClass("is-over-movable-area");
  });

  it("says nothing over an area that is not picked", () => {
    renderMap({ selectedPolygonId: AREA.id });
    overlayOf(OTHER).fire("mousemove", {});
    expect(container()).not.toHaveClass("is-over-movable-area");
  });

  it("follows the pick and the tools while the pointer stays put", () => {
    const map = renderMap();
    overlayOf(AREA).fire("mousemove", {});
    expect(container()).not.toHaveClass("is-over-movable-area");

    map.rerender({ selectedPolygonId: AREA.id });
    expect(container()).toHaveClass("is-over-movable-area");

    map.rerender({ drawMode: true });
    expect(container()).not.toHaveClass("is-over-movable-area");
  });

  it("grabs while the area is carried, and lets go when it lands", async () => {
    renderMap({ selectedPolygonId: AREA.id });
    const overlay = overlayOf(AREA);
    overlay.fire("mousemove", {});

    overlay.fire("dragstart");
    expect(container()).toHaveClass("is-moving-area");
    expect(container()).not.toHaveClass("is-over-movable-area");

    overlay.shift(0.001, 0);
    overlay.fire("dragend");
    await settle();
    await waitFor(() => expect(container()).not.toHaveClass("is-moving-area"));
    expect(container()).toHaveClass("is-over-movable-area");
  });
});

describe("a path", () => {
  it("can be dragged whole only while it is the picked one, and no tool is armed", () => {
    const map = renderMap();
    expect(overlayOf(LINE).draggable).toBe(false);

    map.rerender({ selectedPathId: LINE.id });
    expect(overlayOf(LINE).draggable).toBe(true);
    expect(overlayOf(AREA).draggable).toBe(false);

    map.rerender({ pathMode: true });
    expect(overlayOf(LINE).draggable).toBe(false);
    map.rerender({ pathMode: false });
    expect(overlayOf(LINE).draggable).toBe(true);

    // Picking an area hands the drag to the area.
    map.rerender({ selectedPathId: null, selectedPolygonId: AREA.id });
    expect(overlayOf(LINE).draggable).toBe(false);
    expect(overlayOf(AREA).draggable).toBe(true);
  });

  it("is draggable from the moment it is drawn when it is drawn picked", () => {
    renderMap({ selectedPathId: LINE.id });
    expect(overlayOf(LINE).draggable).toBe(true);
    expect(overlayOf(LINE).options.editable).toBe(true);
  });

  it("is dragged whole the same when it came in with a file", async () => {
    const map = renderMap();
    expect(overlayOf(UPLOADED).draggable).toBe(false);

    map.rerender({ selectedPathId: UPLOADED.id });
    const overlay = overlayOf(UPLOADED);
    expect(overlay.draggable).toBe(true);
    overlay.fire("mousemove", {});
    expect(container()).toHaveClass("is-over-movable-area");

    overlay.fire("dragstart");
    overlay.shift(-0.0002, 0.0006);
    overlay.fire("dragend");
    await settle();

    expect(map.props.onPathChange).not.toHaveBeenCalled();
    expect(map.props.onPathMove).toHaveBeenCalledTimes(1);
    const [id, by] = vi.mocked(map.props.onPathMove).mock.calls[0];
    expect(id).toBe(UPLOADED.id);
    expect(by.lat).toBeCloseTo(-0.0002, 12);
    expect(by.lon).toBeCloseTo(0.0006, 12);
  });

  it("reaches the app once, as how far it went, and never as a reshape", async () => {
    const { props } = renderMap({ selectedPathId: LINE.id });
    const overlay = overlayOf(LINE);

    overlay.fire("dragstart");
    overlay.shift(0.0003, -0.0001);
    overlay.shift(0.0002, -0.0004);
    overlay.fire("dragend");
    await settle();

    expect(props.onPathChange).not.toHaveBeenCalled();
    expect(props.onPolygonMove).not.toHaveBeenCalled();
    expect(props.onPathMove).toHaveBeenCalledTimes(1);
    const [id, by] = vi.mocked(props.onPathMove).mock.calls[0];
    expect(id).toBe(LINE.id);
    expect(by.lat).toBeCloseTo(0.0005, 12);
    expect(by.lon).toBeCloseTo(-0.0005, 12);
  });

  it("is not snatched back by a re-render while it is being carried", async () => {
    const map = renderMap({ selectedPathId: LINE.id });
    const overlay = overlayOf(LINE);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0);
    map.rerender({ paths: [{ ...LINE }, UPLOADED] });
    expect(overlay.setPathCalls).toBe(0);
    expect(overlay.ring()[0].lat).toBeCloseTo(LINE.points[0].lat + 0.001, 12);

    overlay.fire("dragend");
    await settle();
    expect(map.props.onPathMove).toHaveBeenCalledTimes(1);
  });

  it("is dropped, unreported, when the path leaves the map before it lands", async () => {
    const map = renderMap({ selectedPathId: LINE.id });
    const overlay = overlayOf(LINE);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0.001);
    map.rerender({ paths: [UPLOADED], selectedPathId: null });
    overlay.fire("dragend");
    await settle();

    expect(map.props.onPathMove).not.toHaveBeenCalled();
    expect(map.props.onPathChange).not.toHaveBeenCalled();
    expect(container()).not.toHaveClass("is-moving-area");
  });

  it("keeps a point dragged a reshape, never a move", async () => {
    const { props } = renderMap({ selectedPathId: LINE.id });

    overlayOf(LINE).path.setAt(1, { lat: 40.7215, lng: -74.0185 });
    await settle();

    expect(props.onPathChange).toHaveBeenCalledTimes(1);
    expect(props.onPathMove).not.toHaveBeenCalled();
  });

  it("says move over the picked line, but not over one of its points", () => {
    renderMap({ selectedPathId: LINE.id });
    const overlay = overlayOf(LINE);

    overlay.fire("mousemove", {});
    expect(container()).toHaveClass("is-over-movable-area");
    overlay.fire("mousemove", { vertex: 2 });
    expect(container()).not.toHaveClass("is-over-movable-area");
    overlay.fire("mousemove", {});
    overlay.fire("mouseout");
    expect(container()).not.toHaveClass("is-over-movable-area");
  });

  it("grabs while the line is carried", async () => {
    renderMap({ selectedPathId: LINE.id });
    const overlay = overlayOf(LINE);

    overlay.fire("dragstart");
    expect(container()).toHaveClass("is-moving-area");
    overlay.shift(0, 0.001);
    overlay.fire("dragend");
    await settle();
    await waitFor(() => expect(container()).not.toHaveClass("is-moving-area"));
  });
});


describe("a path's handles", () => {
  it("are always out, picked or not — on a line that came in with a file as on one drawn here", () => {
    const map = renderMap();
    expect(overlayOf(LINE).options.editable).toBe(true);
    expect(overlayOf(UPLOADED).options.editable).toBe(true);

    map.rerender({ selectedPathId: UPLOADED.id });
    expect(overlayOf(LINE).options.editable).toBe(true);
    expect(overlayOf(UPLOADED).options.editable).toBe(true);

    map.rerender({ selectedPathId: null, drawMode: true });
    expect(overlayOf(UPLOADED).options.editable).toBe(true);
  });

  it("are out on a line saved back when lines from a file were locked", () => {
    // My Places and this browser's cache can still hold `locked: true` from
    // before every line was editable; it means nothing now.
    const saved = { ...UPLOADED, locked: true } as MapPath;
    renderMap({ paths: [LINE, saved] });
    expect(overlayOf(saved).options.editable).toBe(true);
  });

  it("reshape a line that came in with a file — a point dragged, no pick needed", async () => {
    const { props } = renderMap();

    overlayOf(UPLOADED).path.setAt(1, { lat: 40.7312, lng: -74.0279 });
    await settle();

    expect(props.onPathMove).not.toHaveBeenCalled();
    expect(props.onPathChange).toHaveBeenCalledTimes(1);
    const [id, points] = vi.mocked(props.onPathChange).mock.calls[0];
    expect(id).toBe(UPLOADED.id);
    expect(points[1]).toEqual({ lat: 40.7312, lon: -74.0279 });
  });

  it("let a point be right-clicked away — but never below the two a line needs", () => {
    const threePoints: MapPath = {
      ...UPLOADED,
      points: [...UPLOADED.points, { lat: 40.732, lon: -74.026 }],
    };
    const { props } = renderMap({ paths: [LINE, threePoints] });
    const overlay = overlayOf(threePoints);

    overlay.fire("rightclick", { vertex: 2 });
    expect(props.onPathChange).toHaveBeenCalledTimes(1);
    expect(vi.mocked(props.onPathChange).mock.calls[0][1]).toHaveLength(2);

    overlay.fire("rightclick", { vertex: 1 });
    expect(props.onPathChange).toHaveBeenCalledTimes(1);
    expect(props.onPathRemove).not.toHaveBeenCalled();
  });
});
