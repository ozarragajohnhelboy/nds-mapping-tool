/**
 * A route's line: the road OSRM drove, kept close enough to stay on it (DEV-382).
 *
 * OSRM hands back every vertex of the road — a few hundred for a drive across
 * a town. The line used to be thinned to whatever stayed within 12 metres of
 * the road, then sampled down to 120 points at even steps. Zoomed out, 12
 * metres is less than a pixel. Zoomed in to a junction it is wider than a
 * two-lane road, so the line cut straight across the inside of every gentle
 * curve and ran down the verge beside the road it was meant to be on — taking
 * the ATR pin at its middle with it, since that pin is placed along the line.
 *
 * Kept now to within a metre of the road, which is inside the lane the drive
 * is in at any zoom the map offers, and never sampled at even steps: an even
 * step is blind to where the bends are, and drops a junction as readily as a
 * point on a straight. A metre still lets go of most of a straight road's
 * vertices, which carry nothing a line between their neighbours does not.
 */
import type { LatLon } from "./types";

/** How far the kept line may stray from the road OSRM drove, in metres. */
export const ROUTE_LINE_TOLERANCE_METRES = 1;

/** Metres per degree of latitude — the flat-earth scale the app uses for
 *  short distances (see routeEndpoints.ts). Each comparison here spans one
 *  stretch of road, short enough that the curvature it ignores is nothing. */
const METRES_PER_DEGREE = 111_320;

/** How far `point` lies from the segment `from`–`to`, in metres. */
function offSegmentMetres(point: LatLon, from: LatLon, to: LatLon): number {
  const lonScale = Math.cos(((from.lat + to.lat) / 2) * (Math.PI / 180)) * METRES_PER_DEGREE;
  const px = point.lon * lonScale;
  const py = point.lat * METRES_PER_DEGREE;
  const ax = from.lon * lonScale;
  const ay = from.lat * METRES_PER_DEGREE;
  const dx = to.lon * lonScale - ax;
  const dy = to.lat * METRES_PER_DEGREE - ay;
  // A segment that starts and ends in one place — a drive that comes back to
  // where it set out — is a point, and the distance is to that point.
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const along = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + along * dx), py - (ay + along * dy));
}

/**
 * The driven line with the vertices it can do without, and only those.
 *
 * Douglas–Peucker: a stretch is kept as one straight segment when none of the
 * vertices between its ends is further than `toleranceMetres` from it, and is
 * otherwise split at the one furthest away, and each half asked again. Every
 * vertex that bends the road by more than the tolerance is therefore kept, the
 * two ends always are, and nothing is moved — only left out. Worked through a
 * stack rather than recursion, so a drive across a state cannot run the call
 * stack out.
 */
export function thinRouteLine(
  points: LatLon[],
  toleranceMetres = ROUTE_LINE_TOLERANCE_METRES,
): LatLon[] {
  if (points.length <= 2) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stretches: [number, number][] = [[0, points.length - 1]];
  while (stretches.length > 0) {
    const [first, last] = stretches.pop()!;
    let furthest = 0;
    let split = -1;
    for (let index = first + 1; index < last; index++) {
      const off = offSegmentMetres(points[index], points[first], points[last]);
      if (off > furthest) {
        furthest = off;
        split = index;
      }
    }
    if (split !== -1 && furthest > toleranceMetres) {
      keep[split] = true;
      stretches.push([first, split], [split, last]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

/** How far a line runs, end to end along its points, in metres. */
export function lineLengthMetres(points: LatLon[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index++) {
    total += offSegmentMetres(points[index], points[index - 1], points[index - 1]);
  }
  return total;
}
