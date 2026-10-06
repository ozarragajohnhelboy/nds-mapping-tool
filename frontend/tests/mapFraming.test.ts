/**
 * Where the map goes to show what an import brought — DEV-378.
 *
 * The camera is worked out rather than left to fitBounds, so these check it
 * the way the analyst would: every framed point lands inside the map, clear of
 * the edges and of anything covering the map, one location sits in the middle
 * at street level, and a group is framed as close as it will go but never
 * closer than street level.
 */
import { describe, expect, it } from "vitest";
import {
  cameraFor,
  coveredInsets,
  FIT_MARGIN,
  FIT_MAX_ZOOM,
  fitPoints,
  PIN_FOCUS_ZOOM,
  type Camera,
  type FitContent,
  type FitViewport,
} from "../src/mapFraming";
import type { LatLon, MapPolygon, MapRoute, Pin } from "../src/types";

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const VIEW: FitViewport = { width: 1000, height: 700, covered: NONE };

/** Where `point` lands on the map, in pixels from its top-left — an independent Web Mercator. */
function pixelOf(point: LatLon, camera: Camera, viewport: FitViewport): { x: number; y: number } {
  const scale = 256 * 2 ** camera.zoom;
  const x = (lon: number) => (lon + 180) / 360;
  const y = (lat: number) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  return {
    x: viewport.width / 2 + (x(point.lon) - x(camera.center.lng)) * scale,
    y: viewport.height / 2 + (y(point.lat) - y(camera.center.lat)) * scale,
  };
}

/** Newnan, GA, where the example jobs are. */
const NEWNAN: LatLon = { lat: 33.3807, lon: -84.7997 };
/** `metres` east and `north` metres north of NEWNAN, near enough. */
const near = (east: number, north = 0): LatLon => ({
  lat: NEWNAN.lat + north / 111_320,
  lon: NEWNAN.lon + east / (111_320 * Math.cos((NEWNAN.lat * Math.PI) / 180)),
});

const pin = (id: string, at: LatLon): Pin => ({ id, lat: at.lat, lon: at.lon }) as Pin;

describe("fitPoints", () => {
  const content: FitContent = {
    pins: [pin("p1", near(0)), pin("p2", near(500)), pin("old", near(9_000))],
    polygons: [{ id: "sq", ring: [near(-15, -15), near(15, 15)] } as MapPolygon],
    paths: [],
    cameras: [],
    icons: [],
    routes: [
      {
        id: "r1",
        beginning: { at: near(-900), label: "", address: "" },
        ending: { at: near(900), label: "", address: "" },
        points: [near(-900), near(0, 40), near(900)],
      } as MapRoute,
    ],
  };

  it("takes only the items the request names", () => {
    expect(fitPoints(["p1", "p2"], content)).toEqual([near(0), near(500)]);
  });

  it("ignores ids that are not on the map", () => {
    expect(fitPoints(["gone"], content)).toEqual([]);
  });

  it("counts a route's whole drive, ends and all", () => {
    expect(fitPoints(["r1"], content)).toEqual([near(-900), near(-900), near(0, 40), near(900), near(900)]);
  });

  it("counts every corner of an area", () => {
    expect(fitPoints(["sq"], content)).toHaveLength(2);
  });

  it("drops a coordinate that is not a number", () => {
    const broken: FitContent = { ...content, pins: [pin("nan", { lat: Number.NaN, lon: 0 })] };
    expect(fitPoints(["nan"], broken)).toEqual([]);
  });
});

describe("cameraFor one location", () => {
  it("centres it at street level", () => {
    const camera = cameraFor([NEWNAN], VIEW)!;
    expect(camera.zoom).toBe(FIT_MAX_ZOOM);
    expect(camera.center.lat).toBeCloseTo(NEWNAN.lat, 9);
    expect(camera.center.lng).toBeCloseTo(NEWNAN.lon, 9);
  });

  it("is never closer than street level", () => {
    expect(FIT_MAX_ZOOM).toBeLessThanOrEqual(17);
    expect(FIT_MAX_ZOOM).toBeGreaterThanOrEqual(15);
  });

  it("centres it in the part of the map a floating drawer leaves showing", () => {
    const viewport = { ...VIEW, covered: { ...NONE, right: 300 } };
    const at = pixelOf(NEWNAN, cameraFor([NEWNAN], viewport)!, viewport);
    expect(at.x).toBeCloseTo(350, 6);
    expect(at.y).toBeCloseTo(350, 6);
  });

  it("treats several on the very same spot as one", () => {
    expect(cameraFor([NEWNAN, NEWNAN, NEWNAN], VIEW)!.zoom).toBe(FIT_MAX_ZOOM);
  });
});

describe("cameraFor several locations", () => {
  /** Every point inside the map, `pad` clear of each edge. */
  function expectInside(points: LatLon[], viewport: FitViewport, pad = FIT_MARGIN) {
    const camera = cameraFor(points, viewport)!;
    const { covered } = viewport;
    for (const point of points) {
      const at = pixelOf(point, camera, viewport);
      expect(at.x).toBeGreaterThanOrEqual(covered.left + pad.left - 0.5);
      expect(at.x).toBeLessThanOrEqual(viewport.width - covered.right - pad.right + 0.5);
      expect(at.y).toBeGreaterThanOrEqual(covered.top + pad.top - 0.5);
      expect(at.y).toBeLessThanOrEqual(viewport.height - covered.bottom - pad.bottom + 0.5);
    }
    return camera;
  }

  const spread = [near(0), near(2_400, 300), near(1_100, -1_600), near(-800, 900)];

  it("fits all of them inside the map, clear of its edges", () => {
    expectInside(spread, VIEW);
  });

  it("frames them as close as they will go", () => {
    const camera = expectInside(spread, VIEW);
    // Tight in whichever direction runs out of room first: the group spans
    // (all but a hair of) the free width or the free height.
    const xs = spread.map((point) => pixelOf(point, camera, VIEW).x);
    const ys = spread.map((point) => pixelOf(point, camera, VIEW).y);
    const freeWidth = VIEW.width - FIT_MARGIN.left - FIT_MARGIN.right;
    const freeHeight = VIEW.height - FIT_MARGIN.top - FIT_MARGIN.bottom;
    const fill = Math.max(
      (Math.max(...xs) - Math.min(...xs)) / freeWidth,
      (Math.max(...ys) - Math.min(...ys)) / freeHeight,
    );
    expect(fill).toBeGreaterThan(0.98);
    expect(fill).toBeLessThanOrEqual(1.0001);
  });

  it("keeps them clear of a drawer floating over the right", () => {
    expectInside(spread, { ...VIEW, covered: { ...NONE, right: 300 } });
  });

  it("keeps them above a bottom sheet", () => {
    expectInside(spread, { width: 390, height: 520, covered: { ...NONE, bottom: 200 } });
  });

  it("stops at street level for two pins across a junction", () => {
    const camera = expectInside([near(0), near(12, 8)], VIEW);
    expect(camera.zoom).toBe(FIT_MAX_ZOOM);
  });

  it("pulls out for a list spread across a state", () => {
    const camera = cameraFor([NEWNAN, { lat: 30.9, lon: -84.2 }, { lat: 34.9, lon: -85.3 }], VIEW)!;
    expect(camera.zoom).toBeLessThan(9);
    expect(camera.zoom).toBeGreaterThanOrEqual(3);
  });

  it("still leaves room to frame into when the map is mostly covered", () => {
    const viewport = { width: 400, height: 300, covered: { ...NONE, right: 380 } };
    const camera = cameraFor(spread, viewport)!;
    for (const point of spread) {
      const at = pixelOf(point, camera, viewport);
      expect(at.x).toBeGreaterThan(0);
      expect(at.x).toBeLessThan(viewport.width);
    }
  });
});

/**
 * One area, path or route clicked in Places — DEV-398. Framed whole, with the
 * same room round it a group gets, but held to the zoom a pin's card click
 * uses rather than the import's: a 30 m study square is shown the way its pin
 * would be, not blown up to fill the screen, and a long route still pulls out.
 */
describe("cameraFor one item with a closest zoom of its own", () => {
  const square = [near(-15, -15), near(15, -15), near(15, 15), near(-15, 15)];

  it("stops a small area at the pin focus zoom, not past it", () => {
    expect(cameraFor(square, VIEW, PIN_FOCUS_ZOOM)!.zoom).toBe(PIN_FOCUS_ZOOM);
    expect(PIN_FOCUS_ZOOM).toBe(FIT_MAX_ZOOM + 1);
  });

  it("centres the small area in what is left of the map", () => {
    const viewport = { ...VIEW, covered: { ...NONE, right: 300 } };
    const camera = cameraFor(square, viewport, PIN_FOCUS_ZOOM)!;
    const xs = square.map((point) => pixelOf(point, camera, viewport).x);
    const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    // The free strip less the margins, and its middle.
    const left = FIT_MARGIN.left;
    const right = viewport.width - 300 - FIT_MARGIN.right;
    expect(middle).toBeCloseTo((left + right) / 2, 4);
  });

  it("still fits a long route whole, as far out as it needs", () => {
    const route = [near(-4_000), near(0, 600), near(4_000)];
    const camera = cameraFor(route, VIEW, PIN_FOCUS_ZOOM)!;
    expect(camera.zoom).toBeLessThan(FIT_MAX_ZOOM);
    for (const point of route) {
      const at = pixelOf(point, camera, VIEW);
      expect(at.x).toBeGreaterThanOrEqual(FIT_MARGIN.left - 0.5);
      expect(at.x).toBeLessThanOrEqual(VIEW.width - FIT_MARGIN.right + 0.5);
    }
  });

  it("leaves the import's limit alone when none is given", () => {
    expect(cameraFor(square, VIEW)!.zoom).toBe(FIT_MAX_ZOOM);
  });
});

describe("cameraFor with nothing to frame", () => {
  it("has no camera for no points", () => {
    expect(cameraFor([], VIEW)).toBeNull();
  });

  it("has no camera for a map with no size yet", () => {
    expect(cameraFor([NEWNAN], { ...VIEW, width: 0 })).toBeNull();
    expect(cameraFor([NEWNAN], { ...VIEW, height: 0 })).toBeNull();
  });
});

describe("coveredInsets", () => {
  const MAP = { left: 300, top: 60, right: 1300, bottom: 760 };

  it("ignores a drawer docked beside the map", () => {
    expect(coveredInsets(MAP, [{ left: 1310, top: 0, right: 1610, bottom: 900 }])).toEqual(NONE);
  });

  it("clears a drawer floating down the right", () => {
    expect(coveredInsets(MAP, [{ left: 1000, top: 0, right: 1400, bottom: 900 }])).toEqual({
      ...NONE,
      right: 300,
    });
  });

  it("clears a sheet across the bottom", () => {
    expect(coveredInsets(MAP, [{ left: 0, top: 560, right: 1600, bottom: 1000 }])).toEqual({
      ...NONE,
      bottom: 200,
    });
  });

  it("clears a card in a corner along its thinner side", () => {
    const card = { left: 314, top: 128, right: 634, bottom: 228 };
    expect(coveredInsets(MAP, [card])).toEqual({ ...NONE, top: 168 });
  });

  it("keeps the deepest of two covers on the same edge", () => {
    const covers = [
      { left: 1100, top: 60, right: 1300, bottom: 760 },
      { left: 1000, top: 60, right: 1300, bottom: 760 },
    ];
    expect(coveredInsets(MAP, covers).right).toBe(300);
  });
});
