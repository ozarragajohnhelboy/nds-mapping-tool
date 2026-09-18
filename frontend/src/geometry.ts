/**
 * The two measurements the export's arrangement is decided by, ported line for
 * line from backend/app/geometry.py so the Places panel and the file agree on
 * which pin a camera was placed at and which area a pin sits inside. Any
 * change here is a change there — see arrangement.ts for the test that says
 * so.
 */
import type { LatLon } from "./types";

/** Metres in a degree of latitude — the equirectangular constant the backend
 *  uses, so a nearest-camera tie breaks the same way on both sides. */
const METRES_PER_DEGREE = 111_320;

/**
 * Metres between two points, treating the map as a plane.
 *
 * Everything this is asked about — which pin a camera was placed at, which
 * camera a path was drawn beside — is a few hundred metres at most, over which
 * an equirectangular approximation is exact enough to pick the same nearest
 * thing a great-circle distance would.
 */
export function flatDistance(a: LatLon, b: LatLon): number {
  const meanLat = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const dx = (b.lon - a.lon) * Math.cos(meanLat);
  const dy = b.lat - a.lat;
  return Math.hypot(dx, dy) * METRES_PER_DEGREE;
}

/**
 * Whether a point falls inside a polygon ring, by ray casting.
 *
 * A horizontal ray is cast from the point and its crossings of the ring's
 * edges counted: an odd number means inside. Study areas are city-block sized,
 * so lat/lon are treated as plane coordinates — over that distance the
 * curvature cannot move a pin to the other side of a boundary.
 *
 * A point exactly on an edge may come out either way; that is acceptable for
 * what this decides (which folder a polygon is filed in), and it comes out the
 * same way on both sides, which is what matters.
 */
export function pointInRing(point: LatLon, ring: readonly LatLon[]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  let previous = ring.length - 1;
  for (let current = 0; current < ring.length; current++) {
    const y1 = ring[current].lat;
    const x1 = ring[current].lon;
    const y2 = ring[previous].lat;
    const x2 = ring[previous].lon;
    // Only edges that straddle the ray's latitude can cross it; of those,
    // count the ones whose crossing point lies east of the pin.
    if (y1 > point.lat !== y2 > point.lat && point.lon < ((x2 - x1) * (point.lat - y1)) / (y2 - y1) + x1) {
      inside = !inside;
    }
    previous = current;
  }
  return inside;
}
