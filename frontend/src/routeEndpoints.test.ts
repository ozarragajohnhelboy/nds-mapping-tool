import { describe, expect, it } from "vitest";
import { COINCIDENT_METRES, SPREAD_METRES, spreadCoincidentEndpoints } from "./routeEndpoints";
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
