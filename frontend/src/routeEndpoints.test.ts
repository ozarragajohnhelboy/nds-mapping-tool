import { describe, expect, it } from "vitest";
import {
  COINCIDENT_METRES,
  pointAlongRoute,
  routeStopPositions,
  SPREAD_METRES,
  spreadCoincidentEndpoints,
} from "./routeEndpoints";
import type { LatLon } from "./types";

/** Poughkeepsie, where most of the Dutchess County list sits. */
const BASE: LatLon = { lat: 41.7004, lon: -73.9209 };

const METRES_PER_DEGREE = 111_320;

/** Metres between two points — the same flat approximation the module uses, so
 *  the assertions measure what the code was asked to produce. */
function metres(a: LatLon, b: LatLon): number {
  const lonScale = METRES_PER_DEGREE * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((b.lon - a.lon) * lonScale, (b.lat - a.lat) * METRES_PER_DEGREE);
}

/** `BASE` moved `north` / `east` metres. */
function from(north: number, east = 0): LatLon {
  return {
    lat: BASE.lat + north / METRES_PER_DEGREE,
    lon: BASE.lon + east / (METRES_PER_DEGREE * Math.cos(BASE.lat * (Math.PI / 180))),
  };
}

describe("spreadCoincidentEndpoints", () => {
  it("leaves an endpoint that shares its location with nothing exactly where it was", () => {
    const endpoints = [BASE, from(200), from(-350, 90)];
    const { points, sharedLocations } = spreadCoincidentEndpoints(endpoints);
    expect(points).toEqual(endpoints);
    expect(sharedLocations).toBe(0);
  });

  it("fans the two pins of a shared junction apart, centred on the junction", () => {
    // One route's ending and the next route's beginning: the same address
    // string, so the same coordinate back from the geocoder.
    const { points, sharedLocations } = spreadCoincidentEndpoints([BASE, BASE]);

    expect(sharedLocations).toBe(1);
    expect(metres(points[0], points[1])).toBeCloseTo(SPREAD_METRES, 3);
    expect(metres(points[0], BASE)).toBeCloseTo(SPREAD_METRES / 2, 3);
    expect(metres(points[1], BASE)).toBeCloseTo(SPREAD_METRES / 2, 3);
    // Neither pin drifts off the junction: they straddle it.
    const midpoint = {
      lat: (points[0].lat + points[1].lat) / 2,
      lon: (points[0].lon + points[1].lon) / 2,
    };
    expect(metres(midpoint, BASE)).toBeLessThan(0.01);
  });

  it("keeps the gap at SPREAD_METRES when three routes meet at one junction", () => {
    const { points, sharedLocations } = spreadCoincidentEndpoints([BASE, BASE, BASE]);

    expect(sharedLocations).toBe(1);
    expect(metres(points[0], points[1])).toBeCloseTo(SPREAD_METRES, 3);
    expect(metres(points[1], points[2])).toBeCloseTo(SPREAD_METRES, 3);
    expect(metres(points[2], points[0])).toBeCloseTo(SPREAD_METRES, 3);
  });

  it("treats one junction spelled two ways as the same place", () => {
    // Two city spellings of one corner can geocode a metre or so apart, and
    // would still stack on the map.
    const nearly = from(COINCIDENT_METRES - 1);
    const { points, sharedLocations } = spreadCoincidentEndpoints([BASE, nearly]);

    expect(sharedLocations).toBe(1);
    expect(metres(points[0], points[1])).toBeCloseTo(SPREAD_METRES, 3);
  });

  it("leaves endpoints that are genuinely different places alone", () => {
    const endpoints = [BASE, from(COINCIDENT_METRES + 1)];
    const { points, sharedLocations } = spreadCoincidentEndpoints(endpoints);

    expect(points).toEqual(endpoints);
    expect(sharedLocations).toBe(0);
  });

  it("does not chain a run of near-neighbours into one runaway group", () => {
    // Four endpoints in a line, each 4m from the last. Grouping by nearest
    // *member* would swallow all four; grouping by anchor makes two pairs.
    const { points, sharedLocations } = spreadCoincidentEndpoints([
      from(0),
      from(4),
      from(8),
      from(12),
    ]);

    expect(sharedLocations).toBe(2);
    expect(metres(points[0], points[1])).toBeCloseTo(SPREAD_METRES, 3);
    expect(metres(points[2], points[3])).toBeCloseTo(SPREAD_METRES, 3);
  });

  it("lays the same files out the same way every time", () => {
    const endpoints = [BASE, from(60), BASE, from(60), BASE];
    const first = spreadCoincidentEndpoints(endpoints);
    const second = spreadCoincidentEndpoints(endpoints);

    expect(second).toEqual(first);
    expect(first.sharedLocations).toBe(2);
  });

  it("moves only the endpoints that share a junction", () => {
    // Pair 1 ends where pair 2 begins; pair 1's own beginning is untouched.
    const junction = from(500, 500);
    const lonely = from(-400);
    const endpoints = [lonely, junction, junction, from(900)];
    const { points } = spreadCoincidentEndpoints(endpoints);

    expect(points[0]).toEqual(lonely);
    expect(points[3]).toEqual(endpoints[3]);
    expect(points[1]).not.toEqual(junction);
    expect(points[2]).not.toEqual(junction);
  });
});

/**
 * A point some way along the drive. The distinction that matters here is
 * between a share of the *driven* distance and the same share of the straight
 * line between the two ends — on any route that is not a straight run, those
 * are different places, and only the first of them is on the road.
 */
describe("pointAlongRoute", () => {
  it("halves an even run at its middle vertex", () => {
    expect(pointAlongRoute([from(0), from(100), from(200)], 0.5)).toEqual(from(100));
  });

  it("interpolates inside the segment the mark falls in", () => {
    // 100 m then 300 m: half of 400 is 100 m past the bend, a third of the way
    // along the second segment.
    const middle = pointAlongRoute([from(0), from(100), from(400)], 0.5)!;
    expect(metres(middle, from(200))).toBeCloseTo(0, 6);
  });

  it("follows the road rather than the line between the ends", () => {
    // A detour east and back: the straight line between the ends runs due
    // north, but half the driven distance is out at the far side of the loop.
    const middle = pointAlongRoute([from(0), from(0, 300), from(600, 300), from(600)], 0.5)!;
    // 1200 m driven, so the halfway mark is 600 m in — north of the first
    // corner, and 300 m clear of the straight line the ends share. To the
    // centimetre rather than exactly: a degree of longitude is worth slightly
    // less at the top of this loop than at the bottom, so the two east-west
    // legs are not quite the same length under the flat approximation the
    // module measures with.
    expect(metres(middle, from(300, 300))).toBeCloseTo(0, 1);
    expect(metres(middle, from(300))).toBeCloseTo(300, 1);
  });

  it("weights by distance, not by vertex count", () => {
    // Three vertices bunched at the start and one far off: counting vertices
    // would answer near the bunch, measuring answers out in the long segment.
    const middle = pointAlongRoute([from(0), from(1), from(2), from(1002)], 0.5)!;
    expect(metres(middle, from(501))).toBeCloseTo(0, 6);
  });

  it("clamps a fraction outside the line to its ends", () => {
    const line = [from(0), from(400)];
    expect(pointAlongRoute(line, -1)).toEqual(from(0));
    expect(metres(pointAlongRoute(line, 4)!, from(400))).toBeCloseTo(0, 6);
  });

  it("answers the one point it has for a line that goes nowhere", () => {
    expect(pointAlongRoute([BASE], 0.5)).toEqual(BASE);
    // Two ends that geocoded to the same place: no length to divide.
    expect(pointAlongRoute([BASE, BASE], 0.5)).toEqual(BASE);
  });

  it("has no answer for a line with no points", () => {
    expect(pointAlongRoute([], 0.5)).toBeNull();
  });
});

/**
 * Where a route's ATR pins stand. n pins divide the drive into n+1 equal
 * stretches, so each counter measures its own share of the run and none of them
 * sits on the junction at either end.
 */
describe("routeStopPositions", () => {
  // 400 m due north, so every share of it is arithmetic.
  const LINE = [from(0), from(400)];

  const northMetres = (point: LatLon) => metres(from(0), point);

  it("stands one pin at the middle", () => {
    const [only] = routeStopPositions(LINE, 1);
    expect(northMetres(only)).toBeCloseTo(200, 6);
  });

  it("stands two at the thirds", () => {
    const placed = routeStopPositions(LINE, 2);
    expect(placed.map(northMetres).map((m) => Math.round(m))).toEqual([133, 267]);
  });

  it("stands three at the quarters", () => {
    const placed = routeStopPositions(LINE, 3);
    expect(placed.map(northMetres).map((m) => Math.round(m))).toEqual([100, 200, 300]);
  });

  it("never stands one on either end", () => {
    for (const count of [1, 2, 3, 8]) {
      for (const at of routeStopPositions(LINE, count)) {
        expect(northMetres(at)).toBeGreaterThan(0);
        expect(northMetres(at)).toBeLessThan(400);
      }
    }
  });

  it("places nothing for no pins, and nothing on a line with no points", () => {
    expect(routeStopPositions(LINE, 0)).toEqual([]);
    expect(routeStopPositions([], 3)).toEqual([]);
  });
});
