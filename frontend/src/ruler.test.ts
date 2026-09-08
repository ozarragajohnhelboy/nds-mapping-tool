import { describe, expect, it } from "vitest";
import {
  areaSquareMetres,
  AREA_UNITS,
  canSaveRuler,
  circleRing,
  convertArea,
  convertLength,
  distanceMetres,
  elevationProfile,
  formatMeasure,
  headingDegrees,
  isClosedShape,
  lengthMetres,
  LENGTH_UNITS,
  offsetPoint,
  perimeterMetres,
  rulerReadings,
  rulerShapeInfo,
  rulerVertices,
  RULER_SHAPES,
  slopeLengthMetres,
  withoutTrailingDuplicates,
  type ElevationSample,
} from "./ruler";
import type { LatLon } from "./types";

/** Two hubs the pricing map already knows, so the figures can be checked
 *  against something published rather than against this module's own output. */
const HARTFORD: LatLon = { lat: 41.7655, lon: -72.67342 };
const BOSTON: LatLon = { lat: 42.36008, lon: -71.05888 };
const ORIGIN: LatLon = { lat: 0, lon: 0 };

describe("distanceMetres", () => {
  it("is zero between a point and itself", () => {
    expect(distanceMetres(HARTFORD, HARTFORD)).toBe(0);
  });

  it("measures Hartford to Boston to within a mile of the great-circle figure", () => {
    // ~92 miles between the two city centres.
    const miles = distanceMetres(HARTFORD, BOSTON) / 1609.344;
    expect(miles).toBeGreaterThan(91);
    expect(miles).toBeLessThan(93);
  });

  it("puts a degree of latitude at roughly 111 km", () => {
    const metres = distanceMetres(ORIGIN, { lat: 1, lon: 0 });
    expect(metres).toBeGreaterThan(111_000);
    expect(metres).toBeLessThan(111_400);
  });

  it("goes the short way across the antimeridian", () => {
    // Two degrees apart, not 358 — a shape straddling the date line must not
    // measure most of the planet.
    const metres = distanceMetres({ lat: 0, lon: 179 }, { lat: 0, lon: -179 });
    expect(metres).toBeGreaterThan(220_000);
    expect(metres).toBeLessThan(224_000);
  });

  it("is symmetric", () => {
    expect(distanceMetres(HARTFORD, BOSTON)).toBeCloseTo(distanceMetres(BOSTON, HARTFORD), 6);
  });
});

describe("headingDegrees", () => {
  it("reads 0 for due north and 90 for due east", () => {
    expect(headingDegrees(ORIGIN, { lat: 1, lon: 0 })).toBeCloseTo(0, 6);
    expect(headingDegrees(ORIGIN, { lat: 0, lon: 1 })).toBeCloseTo(90, 6);
  });

  it("reads 180 for due south and 270 for due west — never a negative bearing", () => {
    expect(headingDegrees(ORIGIN, { lat: -1, lon: 0 })).toBeCloseTo(180, 6);
    expect(headingDegrees(ORIGIN, { lat: 0, lon: -1 })).toBeCloseTo(270, 6);
  });

  it("puts Boston to the north-east of Hartford", () => {
    const heading = headingDegrees(HARTFORD, BOSTON);
    expect(heading).toBeGreaterThan(45);
    expect(heading).toBeLessThan(80);
  });
});

describe("lengthMetres and perimeterMetres", () => {
  const square: LatLon[] = [
    { lat: 0, lon: 0 },
    { lat: 0, lon: 1 },
    { lat: 1, lon: 1 },
    { lat: 1, lon: 0 },
  ];

  it("is zero for nothing and for a single point", () => {
    expect(lengthMetres([])).toBe(0);
    expect(lengthMetres([HARTFORD])).toBe(0);
  });

  it("adds the segments of an open line", () => {
    const line = [HARTFORD, BOSTON, HARTFORD];
    expect(lengthMetres(line)).toBeCloseTo(distanceMetres(HARTFORD, BOSTON) * 2, 6);
  });

  it("closes a ring back on its first point", () => {
    const open = lengthMetres(square);
    const closing = distanceMetres(square[3], square[0]);
    expect(perimeterMetres(square)).toBeCloseTo(open + closing, 6);
  });

  it("leaves a two-point ring open — there is nothing to close yet", () => {
    expect(perimeterMetres([HARTFORD, BOSTON])).toBeCloseTo(
      distanceMetres(HARTFORD, BOSTON),
      6,
    );
  });
});

describe("areaSquareMetres", () => {
  it("is zero for anything that does not enclose ground", () => {
    expect(areaSquareMetres([])).toBe(0);
    expect(areaSquareMetres([HARTFORD, BOSTON])).toBe(0);
  });

  it("measures a one-degree square on the equator at about 12,300 km²", () => {
    const square: LatLon[] = [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 1, lon: 1 },
      { lat: 1, lon: 0 },
    ];
    const squareKm = areaSquareMetres(square) / 1_000_000;
    expect(squareKm).toBeGreaterThan(12_300);
    expect(squareKm).toBeLessThan(12_400);
  });

  it("gives the same answer whichever way round the boundary was traced", () => {
    const ring: LatLon[] = [
      { lat: 41.7, lon: -72.7 },
      { lat: 41.8, lon: -72.7 },
      { lat: 41.8, lon: -72.5 },
      { lat: 41.7, lon: -72.5 },
    ];
    expect(areaSquareMetres(ring)).toBeCloseTo(areaSquareMetres([...ring].reverse()), 3);
  });
});

describe("offsetPoint and circleRing", () => {
  it("walks a kilometre north and lands a kilometre away", () => {
    const north = offsetPoint(HARTFORD, 0, 1000);
    expect(distanceMetres(HARTFORD, north)).toBeCloseTo(1000, 3);
    expect(north.lat).toBeGreaterThan(HARTFORD.lat);
    expect(north.lon).toBeCloseTo(HARTFORD.lon, 9);
  });

  it("builds a ring every point of which is the radius from the centre", () => {
    const ring = circleRing(HARTFORD, 500, 16);
    expect(ring).toHaveLength(16);
    ring.forEach((point) => expect(distanceMetres(HARTFORD, point)).toBeCloseTo(500, 3));
  });

  it("encloses roughly πr² — the area the Circle tab prints", () => {
    const ring = circleRing(HARTFORD, 1000, 180);
    const area = areaSquareMetres(ring);
    expect(area).toBeGreaterThan(Math.PI * 1000 * 1000 * 0.999);
    expect(area).toBeLessThan(Math.PI * 1000 * 1000 * 1.001);
  });

  it("has no ring at all without a radius", () => {
    expect(circleRing(HARTFORD, 0)).toEqual([]);
  });
});

describe("units", () => {
  it("converts metres into every length unit it offers", () => {
    expect(convertLength(1609.344, "miles")).toBeCloseTo(1, 9);
    expect(convertLength(1, "feet")).toBeCloseTo(3.280839895, 6);
    expect(convertLength(1000, "kilometers")).toBeCloseTo(1, 9);
    expect(convertLength(1852, "nautical")).toBeCloseTo(1, 9);
    expect(convertLength(0.9144, "yards")).toBeCloseTo(1, 9);
    expect(convertLength(42, "meters")).toBe(42);
  });

  it("converts square metres into every area unit it offers", () => {
    expect(convertArea(10_000, "hectares")).toBeCloseTo(1, 9);
    expect(convertArea(4046.8564224, "acres")).toBeCloseTo(1, 9);
    expect(convertArea(2_589_988.110336, "sqmiles")).toBeCloseTo(1, 9);
    expect(convertArea(1_000_000, "sqkilometers")).toBeCloseTo(1, 9);
  });

  it("falls back to the first unit rather than emptying the panel on a stale id", () => {
    expect(convertLength(1609.344, "furlongs")).toBeCloseTo(1, 9);
    expect(convertArea(2_589_988.110336, "roods")).toBeCloseTo(1, 9);
  });

  it("offers miles and square miles first, to match the rest of the app", () => {
    expect(LENGTH_UNITS[0].id).toBe("miles");
    expect(AREA_UNITS[0].id).toBe("sqmiles");
  });
});

describe("formatMeasure", () => {
  it("prints two decimals for anything a person would call a number", () => {
    expect(formatMeasure(0)).toBe("0.00");
    expect(formatMeasure(1)).toBe("1.00");
    expect(formatMeasure(12.345)).toBe("12.35");
  });

  it("separates thousands, so a perimeter in feet stays readable", () => {
    expect(formatMeasure(12345.6)).toBe("12,345.60");
  });

  it("borrows digits rather than printing a small reading as 0.00", () => {
    // A 30-foot line read in miles. Earth Pro shows 0.00 here; the reading is
    // the whole point of the tab, so it keeps three significant figures.
    expect(formatMeasure(0.00568)).toBe("0.00568");
    expect(formatMeasure(0.5)).toBe("0.500");
    expect(formatMeasure(0.05)).toBe("0.0500");
  });

  it("shows an em-dash where there is no reading yet", () => {
    expect(formatMeasure(null)).toBe("—");
    expect(formatMeasure(Number.NaN)).toBe("—");
    expect(formatMeasure(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("terrain", () => {
  const samples = (heights: number[]): ElevationSample[] =>
    heights.map((metres, i) => ({ point: { lat: 0, lon: i * 0.001 }, metres }));

  it("measures level ground at its flat length", () => {
    const flat = samples([100, 100, 100]);
    expect(slopeLengthMetres(flat)).toBeCloseTo(
      lengthMetres(flat.map((s) => s.point)),
      6,
    );
  });

  it("makes a climb longer than the ground it covers", () => {
    const climb = samples([0, 60, 0]);
    expect(slopeLengthMetres(climb)).toBeGreaterThan(lengthMetres(climb.map((s) => s.point)));
  });

  it("is the hypotenuse of the run and the rise", () => {
    // One step of ~111.3 m of ground with 100 m of climb.
    const step: ElevationSample[] = [
      { point: { lat: 0, lon: 0 }, metres: 0 },
      { point: { lat: 0, lon: 0.001 }, metres: 100 },
    ];
    const flat = distanceMetres(step[0].point, step[1].point);
    expect(slopeLengthMetres(step)).toBeCloseTo(Math.hypot(flat, 100), 6);
  });

  it("reads a profile's climb, descent and range", () => {
    const profile = elevationProfile(samples([100, 160, 120, 200]));
    expect(profile).toEqual({ low: 100, high: 200, gain: 140, loss: 40 });
  });

  it("has no profile without a sample", () => {
    expect(elevationProfile([])).toBeNull();
  });
});

describe("rulerVertices", () => {
  const a: LatLon = { lat: 1, lon: 1 };
  const b: LatLon = { lat: 2, lon: 2 };
  const cursor: LatLon = { lat: 3, lon: 3 };

  it("trails the cursor while a line is still short of its second point", () => {
    expect(rulerVertices("line", [a], cursor)).toEqual([a, cursor]);
  });

  it("ignores the cursor once the line has both its points", () => {
    expect(rulerVertices("line", [a, b], cursor)).toEqual([a, b]);
  });

  it("trails the cursor for as long as an open trace runs", () => {
    expect(rulerVertices("path", [a, b], cursor)).toEqual([a, b, cursor]);
    expect(rulerVertices("polygon", [a, b], cursor)).toEqual([a, b, cursor]);
  });

  it("holds still once the trace is over", () => {
    expect(rulerVertices("path", [a, b], null)).toEqual([a, b]);
  });

  it("lets a circle's edge follow the cursor, then fixes it", () => {
    expect(rulerVertices("circle", [a], cursor)).toEqual([a, cursor]);
    expect(rulerVertices("circle", [a, b], cursor)).toEqual([a, b]);
  });
});

describe("rulerReadings", () => {
  const a: LatLon = { lat: 41.7, lon: -72.7 };
  const b: LatLon = { lat: 41.7, lon: -72.5 };
  const c: LatLon = { lat: 41.8, lon: -72.5 };

  it("gives the Line tab Earth Pro's three rows", () => {
    const rows = rulerReadings("line", [a, b], 20_000);
    expect(rows.map((row) => row.label)).toEqual(["Map Length", "Ground Length", "Heading"]);
    expect(rows[0].value).toBeCloseTo(distanceMetres(a, b), 6);
    expect(rows[1].value).toBe(20_000);
    expect(rows[2].value).toBeCloseTo(headingDegrees(a, b), 6);
    expect(rows[2].kind).toBe("degrees");
  });

  it("leaves every row empty until a line has two ends", () => {
    expect(rulerReadings("line", [a], 500).every((row) => row.value === null)).toBe(true);
  });

  it("leaves Ground Length empty when no elevation came back", () => {
    const rows = rulerReadings("line", [a, b], null);
    expect(rows[0].value).not.toBeNull();
    expect(rows[1].value).toBeNull();
  });

  it("gives the Path tab one length", () => {
    const rows = rulerReadings("path", [a, b, c], null);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe("Length");
    expect(rows[0].value).toBeCloseTo(lengthMetres([a, b, c]), 6);
  });

  it("reads the 3D path over the terrain, not across the map", () => {
    const rows = rulerReadings("path3d", [a, b, c], 99_999);
    expect(rows[0].value).toBe(99_999);
    expect(rulerReadings("path3d", [a, b, c], null)[0].value).toBeNull();
  });

  it("gives the Polygon tab a perimeter and an area, both closed", () => {
    const rows = rulerReadings("polygon", [a, b, c], null);
    expect(rows.map((row) => row.label)).toEqual(["Perimeter", "Area"]);
    expect(rows[0].value).toBeCloseTo(perimeterMetres([a, b, c]), 6);
    expect(rows[1].value).toBeCloseTo(areaSquareMetres([a, b, c]), 6);
    expect(rows[1].kind).toBe("area");
  });

  it("waits for a third corner before a polygon reads anything", () => {
    expect(rulerReadings("polygon", [a, b], null).every((row) => row.value === null)).toBe(true);
  });

  it("takes the 3D polygon's perimeter over the terrain but keeps its footprint", () => {
    const rows = rulerReadings("polygon3d", [a, b, c], 40_000);
    expect(rows[0].value).toBe(40_000);
    expect(rows[1].value).toBeCloseTo(areaSquareMetres([a, b, c]), 6);
  });

  it("derives the Circle tab's three rows from one radius", () => {
    const rows = rulerReadings("circle", [a, b], null);
    const radius = distanceMetres(a, b);
    expect(rows.map((row) => row.label)).toEqual(["Radius", "Area", "Circumference"]);
    expect(rows[0].value).toBeCloseTo(radius, 6);
    expect(rows[1].value).toBeCloseTo(Math.PI * radius * radius, 3);
    expect(rows[2].value).toBeCloseTo(2 * Math.PI * radius, 6);
  });

  it("has no circle before its edge is placed", () => {
    expect(rulerReadings("circle", [a], null).every((row) => row.value === null)).toBe(true);
  });
});

describe("shapes", () => {
  it("offers Earth Pro's six tabs in Earth Pro's order", () => {
    expect(RULER_SHAPES.map((shape) => shape.id)).toEqual([
      "line",
      "path",
      "polygon",
      "circle",
      "path3d",
      "polygon3d",
    ]);
  });

  it("knows which tabs close into a ring", () => {
    expect(isClosedShape("polygon")).toBe(true);
    expect(isClosedShape("polygon3d")).toBe(true);
    expect(isClosedShape("circle")).toBe(true);
    expect(isClosedShape("line")).toBe(false);
    expect(isClosedShape("path")).toBe(false);
    expect(isClosedShape("path3d")).toBe(false);
  });

  it("caps the gestures that take a fixed number of points", () => {
    expect(rulerShapeInfo("line").points).toBe(2);
    expect(rulerShapeInfo("circle").points).toBe(2);
    expect(rulerShapeInfo("path").points).toBe(0);
  });

  it("marks only the two terrain tabs as needing elevation", () => {
    expect(RULER_SHAPES.filter((shape) => shape.needsElevation).map((s) => s.id)).toEqual([
      "path3d",
      "polygon3d",
    ]);
  });

  it("falls back to the first tab rather than crashing on an unknown one", () => {
    expect(rulerShapeInfo("nonsense" as never).id).toBe("line");
  });
});

describe("withoutTrailingDuplicates", () => {
  const a: LatLon = { lat: 41.7, lon: -72.7 };
  const b: LatLon = { lat: 41.8, lon: -72.6 };

  it("leaves a trace of distinct points alone", () => {
    expect(withoutTrailingDuplicates([a, b])).toEqual([a, b]);
  });

  it("strips the points a double-click dropped where the trace ended", () => {
    expect(withoutTrailingDuplicates([a, b, b, b])).toEqual([a, b]);
  });

  it("counts a fraction of a millimetre away as the same place", () => {
    const nudged = { lat: b.lat + 1e-9, lon: b.lon - 1e-9 };
    expect(withoutTrailingDuplicates([a, b, nudged])).toEqual([a, b]);
  });

  it("only touches the end — a trace that comes back on itself is kept", () => {
    expect(withoutTrailingDuplicates([a, a, b])).toEqual([a, a, b]);
  });

  it("never strips the only point there is", () => {
    expect(withoutTrailingDuplicates([a])).toEqual([a]);
    expect(withoutTrailingDuplicates([])).toEqual([]);
  });

  it("copies rather than editing what it was handed", () => {
    const points = [a, b, b];
    expect(withoutTrailingDuplicates(points)).toHaveLength(2);
    expect(points).toHaveLength(3);
  });
});

describe("canSaveRuler", () => {
  const a: LatLon = { lat: 1, lon: 1 };
  const b: LatLon = { lat: 2, lon: 2 };
  const c: LatLon = { lat: 3, lon: 1 };

  it("keeps a line once it has two ends", () => {
    expect(canSaveRuler("line", [a])).toBe(false);
    expect(canSaveRuler("line", [a, b])).toBe(true);
  });

  it("wants three corners before a ring is worth keeping", () => {
    expect(canSaveRuler("polygon", [a, b])).toBe(false);
    expect(canSaveRuler("polygon", [a, b, c])).toBe(true);
    expect(canSaveRuler("polygon3d", [a, b, c])).toBe(true);
  });

  it("wants a circle's edge, not just where it was centred", () => {
    expect(canSaveRuler("circle", [a])).toBe(false);
    expect(canSaveRuler("circle", [a, b])).toBe(true);
  });
});
