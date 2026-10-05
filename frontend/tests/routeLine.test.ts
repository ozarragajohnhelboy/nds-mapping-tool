/**
 * A route's line stays on the road it drives — DEV-382.
 *
 * The line used to be thinned to whatever stayed within 12 metres of the road
 * and then sampled down to 120 points at even steps. Zoomed in, that ran the
 * line down the verge of every gentle curve (NY 9G in Hyde Park, in the
 * ticket's screenshot). What is kept now is every vertex that bends the road
 * by more than a metre, and nothing is ever moved, only left out.
 */
import { describe, expect, it } from "vitest";
import {
  lineLengthMetres,
  ROUTE_LINE_TOLERANCE_METRES,
  thinRouteLine,
} from "../src/routeLine";
import type { LatLon } from "../src/types";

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

/** The furthest any vertex of the driven road lies from the kept line. */
const worstOffRoad = (road: LatLon[], kept: LatLon[]) =>
  Math.max(...road.map((point) => offLine(point, kept)));

const HYDE_PARK = { lat: 41.833, lon: -73.8905 };

/**
 * A kilometre of road bowing gently to the east: a circular arc whose middle
 * stands `bow` metres off the chord between its ends, drawn with a vertex
 * every 25 m — which is how OSRM sends a rural curve.
 */
function gentleCurve(bow: number, vertices = 41): LatLon[] {
  const half = 500;
  const radius = (half * half + bow * bow) / (2 * bow);
  const sweep = Math.asin(half / radius);
  return Array.from({ length: vertices }, (_, index) => {
    const angle = -sweep + (2 * sweep * index) / (vertices - 1);
    return offset(HYDE_PARK, -radius * Math.sin(angle) - half, radius * Math.cos(angle) - (radius - bow));
  });
}

describe("thinRouteLine", () => {
  it("keeps a gentle curve on the road the 12 m thinning used to cut across", () => {
    // Ten metres of bow: inside the old tolerance, so the old line was a
    // single straight chord ten metres off the road at its middle.
    const road = gentleCurve(10);
    const kept = thinRouteLine(road);
    expect(kept.length).toBeGreaterThan(2);
    expect(worstOffRoad(road, kept)).toBeLessThanOrEqual(ROUTE_LINE_TOLERANCE_METRES);
  });

  it("keeps the corner of a junction turn", () => {
    const corner = offset(HYDE_PARK, -300, 0);
    const road = [
      HYDE_PARK,
      offset(HYDE_PARK, -100, 0),
      offset(HYDE_PARK, -200, 0),
      corner,
      offset(corner, 0, 100),
      offset(corner, 0, 200),
    ];
    expect(thinRouteLine(road)).toEqual([HYDE_PARK, corner, offset(corner, 0, 200)]);
  });

  it("lets go of the vertices along a straight road", () => {
    const road = Array.from({ length: 20 }, (_, index) => offset(HYDE_PARK, -50 * index, 0));
    expect(thinRouteLine(road)).toEqual([road[0], road[19]]);
  });

  it("keeps both carriageways of a divided road apart", () => {
    // Out along one carriageway, a U-turn through the median, and back along
    // the other 15 m east: the 12 m thinning folded the two into one line.
    const out = Array.from({ length: 11 }, (_, index) => offset(HYDE_PARK, -100 * index, 0));
    const back = Array.from({ length: 11 }, (_, index) =>
      offset(HYDE_PARK, -100 * (10 - index), 15),
    );
    const road = [...out, ...back];
    const kept = thinRouteLine(road);
    expect(worstOffRoad(road, kept)).toBeLessThanOrEqual(ROUTE_LINE_TOLERANCE_METRES);
    expect(kept).toContainEqual(out[10]);
    expect(kept).toContainEqual(back[0]);
  });

  it("never moves a point, only leaves some out, and always keeps both ends", () => {
    const road = gentleCurve(40, 200);
    const kept = thinRouteLine(road);
    expect(kept[0]).toBe(road[0]);
    expect(kept[kept.length - 1]).toBe(road[road.length - 1]);
    kept.forEach((point) => expect(road).toContain(point));
    // In the order the road was driven.
    const order = kept.map((point) => road.indexOf(point));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("is never sampled down at even steps, however long the drive", () => {
    // A long winding drive: far more than the 120 points the old cap allowed
    // through, each one a bend worth keeping.
    const road = Array.from({ length: 600 }, (_, index) =>
      offset(HYDE_PARK, -40 * index, index % 2 === 0 ? 0 : 6),
    );
    const kept = thinRouteLine(road);
    expect(kept.length).toBeGreaterThan(120);
    expect(worstOffRoad(road, kept)).toBeLessThanOrEqual(ROUTE_LINE_TOLERANCE_METRES);
  });

  it("hands short lines straight back", () => {
    expect(thinRouteLine([])).toEqual([]);
    expect(thinRouteLine([HYDE_PARK])).toEqual([HYDE_PARK]);
    const pair = [HYDE_PARK, offset(HYDE_PARK, 100, 0)];
    expect(thinRouteLine(pair)).toBe(pair);
  });

  it("copes with a drive that comes back to where it set out", () => {
    const loop = [
      HYDE_PARK,
      offset(HYDE_PARK, -200, 0),
      offset(HYDE_PARK, -200, 200),
      offset(HYDE_PARK, 0, 200),
      HYDE_PARK,
    ];
    expect(thinRouteLine(loop)).toEqual(loop);
  });
});

describe("lineLengthMetres", () => {
  it("adds the line up along its points", () => {
    const line = [HYDE_PARK, offset(HYDE_PARK, -300, 0), offset(HYDE_PARK, -300, 400)];
    expect(lineLengthMetres(line)).toBeCloseTo(700, 0);
  });

  it("is nothing for a line with nowhere to go", () => {
    expect(lineLengthMetres([])).toBe(0);
    expect(lineLengthMetres([HYDE_PARK])).toBe(0);
  });
});
