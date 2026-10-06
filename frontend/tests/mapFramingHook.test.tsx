/**
 * When the map frames an import — DEV-378.
 *
 * The focus used to go missing now and then: it was only ever tried the moment
 * the markers were drawn, and the drawer an import opens ended its slide by
 * putting back the centre the map had before the import. These pin down the
 * timing instead: a request waits for a map that is not up yet, waits out a
 * slide that is under way and is framed at its end in place of the old centre,
 * and is framed exactly once — never again as the analyst carries on.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cameraFor,
  LAYOUT_SETTLE_MS,
  useMapFraming,
  type FitContent,
  type FitRequest,
  type FitViewport,
  type FramedMap,
  type MapFramingOptions,
} from "../src/mapFraming";
import type { Pin } from "../src/types";

const VIEW: FitViewport = { width: 1000, height: 700, covered: { top: 0, right: 0, bottom: 0, left: 0 } };
/** Where the analyst had the map before the import. */
const BEFORE = { lat: 39.8, lng: -98.6 };

const pin = (id: string, lat: number, lon: number): Pin => ({ id, lat, lon }) as Pin;
const OLD = pin("old", 40.7, -74);
const NEW = [pin("a", 33.38, -84.8), pin("b", 33.39, -84.79)];

const content = (pins: Pin[]): FitContent => ({
  pins,
  polygons: [],
  paths: [],
  cameras: [],
  icons: [],
  routes: [],
});

/** Where framing NEW should put the camera. */
const FRAMED = cameraFor(NEW, VIEW)!;

function fakeMap() {
  return {
    getCenter: vi.fn(() => BEFORE),
    setCenter: vi.fn(),
    setZoom: vi.fn(),
  };
}

type FakeMap = ReturnType<typeof fakeMap>;

function setup(overrides: Partial<MapFramingOptions> = {}, map: FakeMap | null = fakeMap()) {
  const mapRef = { current: map as unknown as FramedMap | null };
  const onLayoutSettled = vi.fn();
  const initialProps: MapFramingOptions = {
    mapRef,
    mapReady: map !== null,
    request: null,
    content: content([OLD]),
    layoutKey: "sidebar|drawer-shut",
    measure: () => VIEW,
    onLayoutSettled,
    ...overrides,
  };
  const hook = renderHook((props: MapFramingOptions) => useMapFraming(props), { initialProps });
  let props = initialProps;
  const update = (next: Partial<MapFramingOptions>) => {
    props = { ...props, ...next };
    hook.rerender(props);
  };
  return { hook, mapRef, update, onLayoutSettled };
}

/** Let the slide the map started with (or any other) finish. */
const settle = () => act(() => vi.advanceTimersByTime(LAYOUT_SETTLE_MS));

const request = (id: number, itemIds: string[] = NEW.map((p) => p.id)): FitRequest => ({ id, itemIds });

function expectFramed(map: FakeMap) {
  expect(map.setCenter).toHaveBeenLastCalledWith(FRAMED.center);
  expect(map.setZoom).toHaveBeenLastCalledWith(FRAMED.zoom);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a request on a map that is up and still", () => {
  it("frames the imported pins straight away", () => {
    const map = fakeMap();
    const { update } = setup({}, map);
    settle();
    map.setCenter.mockClear();

    update({ request: request(1), content: content([OLD, ...NEW]) });

    expectFramed(map);
    expect(map.setCenter).toHaveBeenCalledTimes(1);
  });

  it("leaves the pins already on the map out of it", () => {
    const map = fakeMap();
    const { update } = setup({}, map);
    settle();

    update({ request: request(1), content: content([OLD, ...NEW]) });

    // OLD is in New York; framing it too would be a far wider view.
    expect(map.setZoom).toHaveBeenLastCalledWith(FRAMED.zoom);
    expect(FRAMED.zoom).toBeGreaterThan(cameraFor([OLD, ...NEW], VIEW)!.zoom + 5);
  });
});

describe("a request that arrives before the map is ready", () => {
  it("waits for the map, and frames once it is up and settled", () => {
    const { update, mapRef } = setup({}, null);
    update({ request: request(1), content: content(NEW) });

    const map = fakeMap();
    mapRef.current = map as unknown as FramedMap;
    update({ mapReady: true });
    expect(map.setCenter).not.toHaveBeenCalled();

    settle();
    expectFramed(map);
    expect(map.setCenter).not.toHaveBeenCalledWith(BEFORE);
  });

  it("waits for a map that has no size yet", () => {
    const map = fakeMap();
    let viewport: FitViewport | null = null;
    const { update, hook } = setup({ measure: () => viewport }, map);
    settle();

    update({ request: request(1), content: content(NEW) });
    expect(map.setZoom).not.toHaveBeenCalled();
    expect(hook.result.current.isPending()).toBe(true);

    viewport = VIEW;
    update({ layoutKey: "sidebar|drawer-open" });
    settle();
    expectFramed(map);
  });
});

describe("a request that arrives as the drawer slides open", () => {
  it("is framed at the end of the slide instead of the old centre going back", () => {
    const map = fakeMap();
    const { update, onLayoutSettled } = setup({}, map);
    settle();
    map.setCenter.mockClear();
    onLayoutSettled.mockClear();

    // The import lands and opens the drawer in the same render.
    update({ request: request(1), content: content(NEW), layoutKey: "sidebar|drawer-open" });
    act(() => vi.advanceTimersByTime(LAYOUT_SETTLE_MS - 1));
    expect(map.setCenter).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(onLayoutSettled).toHaveBeenCalledWith(map);
    expectFramed(map);
    expect(map.setCenter).toHaveBeenCalledTimes(1);
  });

  it("is measured at the end of the slide, against what then covers the map", () => {
    const map = fakeMap();
    let viewport = VIEW;
    const { update } = setup({ measure: () => viewport }, map);
    settle();

    update({ request: request(1), content: content(NEW), layoutKey: "sidebar|drawer-open" });
    viewport = { ...VIEW, covered: { ...VIEW.covered, right: 300 } };
    settle();

    const covered = cameraFor(NEW, viewport)!;
    expect(map.setCenter).toHaveBeenLastCalledWith(covered.center);
    expect(covered.center.lng).not.toBeCloseTo(FRAMED.center.lng, 6);
  });

  it("still puts the old centre back after a slide when nothing is waiting", () => {
    const map = fakeMap();
    const { update, onLayoutSettled } = setup({}, map);
    settle();
    map.setCenter.mockClear();

    update({ layoutKey: "sidebar|drawer-open" });
    settle();

    expect(onLayoutSettled).toHaveBeenCalled();
    expect(map.setCenter).toHaveBeenCalledWith(BEFORE);
    expect(map.setZoom).not.toHaveBeenCalled();
  });
});

describe("one framing per request", () => {
  it("never frames the same request again as the analyst carries on", () => {
    const map = fakeMap();
    const { update, hook } = setup({}, map);
    settle();
    update({ request: request(1), content: content(NEW) });
    expect(map.setZoom).toHaveBeenCalledTimes(1);
    expect(hook.result.current.isPending()).toBe(false);

    // Pins edited and dragged, the drawer shut, the sidebar hidden …
    update({ content: content([pin("a", 33.5, -84.7), NEW[1]]) });
    update({ content: content([...NEW, pin("c", 33.4, -84.8)]) });
    update({ layoutKey: "sidebar-hidden|drawer-shut" });
    settle();

    expect(map.setZoom).toHaveBeenCalledTimes(1);
    // … and the slide puts back where the analyst had got to, not the import.
    expect(map.setCenter).toHaveBeenLastCalledWith(BEFORE);
  });

  it("frames a new import, or the same file imported again", () => {
    const map = fakeMap();
    const { update } = setup({}, map);
    settle();
    update({ request: request(1), content: content(NEW) });
    update({ request: request(2), content: content(NEW) });

    expect(map.setZoom).toHaveBeenCalledTimes(2);
  });

  it("leaves the view alone when what it named is gone before it could be framed", () => {
    const map = fakeMap();
    const { update, hook } = setup({}, map);
    settle();
    map.setCenter.mockClear();

    // Imported and undone while the drawer was still sliding open.
    update({ request: request(1), content: content(NEW), layoutKey: "sidebar|drawer-open" });
    update({ content: content([OLD]) });
    settle();

    expect(map.setZoom).not.toHaveBeenCalled();
    expect(map.setCenter).toHaveBeenCalledWith(BEFORE);
    expect(hook.result.current.isPending()).toBe(false);

    // Redone later: it is not an import landing any more.
    update({ content: content(NEW) });
    expect(map.setZoom).not.toHaveBeenCalled();
  });
});

describe("a request with a closest zoom of its own", () => {
  it("is held to it — one area clicked in Places (DEV-398)", () => {
    const map = fakeMap();
    const { update } = setup({}, map);
    settle();

    // Two pins across a junction from each other: close enough that only the
    // limit decides how close the camera comes.
    const junction = [pin("a", 33.38, -84.8), pin("b", 33.3801, -84.8001)];
    update({ request: { ...request(1, ["a", "b"]), maxZoom: 18 }, content: content(junction) });
    expect(map.setZoom).toHaveBeenLastCalledWith(18);

    update({ request: request(2, ["a", "b"]) });
    expect(map.setZoom).toHaveBeenLastCalledWith(17);
  });
});

/**
 * A pin picked in Places flies there, and opens the details drawer in the
 * same click — DEV-398. The flight used to start at once and be snapped back,
 * halfway through its zoom, by the slide putting the old centre back. Now it
 * waits for the slide, and takes the old centre's place at its end.
 */
describe("a camera move made as the drawer slides", () => {
  it("is made at once when nothing is sliding", () => {
    const map = fakeMap();
    const { hook } = setup({}, map);
    settle();
    const move = vi.fn();

    hook.result.current.whenSettled(move);

    expect(move).toHaveBeenCalledTimes(1);
  });

  it("waits for the slide, and is made in place of the old centre going back", () => {
    const map = fakeMap();
    const { hook, update, onLayoutSettled } = setup({}, map);
    settle();
    map.setCenter.mockClear();
    const order: string[] = [];
    onLayoutSettled.mockImplementation(() => order.push("resized"));
    const move = vi.fn(() => {
      order.push("moved");
    });

    update({ layoutKey: "sidebar|drawer-open" });
    hook.result.current.whenSettled(move);
    act(() => vi.advanceTimersByTime(LAYOUT_SETTLE_MS - 1));
    expect(move).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    // Against the size the map landed at, and nothing put back after it.
    expect(order).toEqual(["resized", "moved"]);
    expect(map.setCenter).not.toHaveBeenCalled();
  });

  it("is called off before it is made — another click came first", () => {
    const map = fakeMap();
    const { hook, update } = setup({}, map);
    settle();
    map.setCenter.mockClear();
    const first = vi.fn();
    const second = vi.fn();

    update({ layoutKey: "sidebar|drawer-open" });
    const callOff = hook.result.current.whenSettled(first);
    callOff();
    hook.result.current.whenSettled(second);
    settle();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("puts the old centre back as before when called off and nothing replaces it", () => {
    const map = fakeMap();
    const { hook, update } = setup({}, map);
    settle();
    map.setCenter.mockClear();

    update({ layoutKey: "sidebar|drawer-open" });
    hook.result.current.whenSettled(vi.fn())();
    settle();

    expect(map.setCenter).toHaveBeenCalledWith(BEFORE);
  });

  it("calls off a move already made through what it handed back", () => {
    const map = fakeMap();
    const { hook, update } = setup({}, map);
    settle();
    const stop = vi.fn();

    update({ layoutKey: "sidebar|drawer-open" });
    const callOff = hook.result.current.whenSettled(() => stop);
    settle();
    expect(stop).not.toHaveBeenCalled();

    callOff();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("gives way to a request made after it", () => {
    const map = fakeMap();
    const { hook, update } = setup({}, map);
    settle();
    const move = vi.fn();

    update({ layoutKey: "sidebar|drawer-open" });
    hook.result.current.whenSettled(move);
    update({ request: request(1), content: content(NEW) });
    settle();

    expect(move).not.toHaveBeenCalled();
    expectFramed(map);
  });

  it("wins over a request made before it", () => {
    const map = fakeMap();
    const { hook, update } = setup({}, map);
    settle();
    const move = vi.fn();

    update({ request: request(1), content: content(NEW), layoutKey: "sidebar|drawer-open" });
    hook.result.current.whenSettled(move);
    settle();

    expect(move).toHaveBeenCalledTimes(1);
  });
});

describe("isPending", () => {
  it("is true from the request until it is framed", () => {
    const map = fakeMap();
    const { update, hook } = setup({}, map);
    settle();
    expect(hook.result.current.isPending()).toBe(false);

    update({ request: request(1), content: content(NEW), layoutKey: "sidebar|drawer-open" });
    expect(hook.result.current.isPending()).toBe(true);

    settle();
    expect(hook.result.current.isPending()).toBe(false);
  });
});
