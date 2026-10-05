/**
 * What the map's search box makes of the typed text when no suggestion was
 * picked (DEV-394) — the way Google Earth's search box does it: a pair of
 * numbers is a coordinate to go straight to, and anything else is asked of the
 * geocoder, whose closest answer is the one shown. Kept apart from the panel
 * so the reading can be tested without the Maps SDK loaded.
 */
import { distanceMetres } from "./ruler";
import type { LatLon } from "./types";

// ── Typed coordinates ───────────────────────────────────────────────────────

/** What a typed coordinate pair turned out to be: a point to go to, or two
 *  numbers that cannot be a latitude and longitude — which is no coordinate,
 *  and no address to look up either. */
export type TypedCoordinates =
  | { kind: "coordinates"; at: LatLon; text: string }
  | { kind: "out-of-range" };

/** A decimal number: "35", "35.7796", "-78.6382", "+.5". */
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
/** Latitude then longitude in decimal degrees, apart by a comma or a space
 *  ("35.7796, -78.6382", "35.7796 -78.6382"), a degree sign allowed after
 *  each the way Earth writes them. */
const COORDINATE_PAIR = new RegExp(
  String.raw`^(${NUMBER})\s*°?\s*(?:,\s*|\s+)(${NUMBER})\s*°?$`,
);

/**
 * The coordinates in a search, or null when it is not a pair of numbers.
 * A pair outside the globe — latitude past ±90 or longitude past ±180 — is
 * "out-of-range": never a point, so nothing is put anywhere for it, and never
 * an address, since a geocoder asked about two bare numbers answers with
 * somewhere they do not mean.
 */
export function parseCoordinates(typed: string): TypedCoordinates | null {
  const match = COORDINATE_PAIR.exec(typed.trim());
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { kind: "out-of-range" };
  return { kind: "coordinates", at: { lat, lon }, text: `${lat}, ${lon}` };
}

// ── Intersections ───────────────────────────────────────────────────────────

/** "Main St & Oak Ave", "Main St and Oak Ave", "Main St at Oak Ave",
 *  "Main St @ Oak Ave", "Main St / Oak Ave". */
const JUNCTION_WORDS = /[&@/]|\s(?:and|at)\s/i;

/**
 * Whether the search names two streets meeting. Autocomplete often answers one
 * like that with the first street alone, so the geocoder — which knows the
 * junction — is asked about it before that suggestion is settled for. A store
 * called "Barnes & Noble" reads as one too; the geocoder then finds no
 * junction and the suggestion stands.
 */
export function looksLikeIntersection(typed: string): boolean {
  return JUNCTION_WORDS.test(typed.trim());
}

// ── The geocoder's closest answer ───────────────────────────────────────────

/** One of the geocoder's answers, as the search reads it. */
export interface GeocodeHit {
  at: LatLon;
  /** The whole address, "Main St & Oak Ave, Raleigh, NC 27601, USA". */
  address: string;
  /** Google's types for it — "intersection", "street_address", "locality"… */
  types: string[];
  /** Google matched only part of what was typed (a misspelling, a street it
   *  could not find in the town named). */
  partial: boolean;
}

export const isJunction = (hit: GeocodeHit): boolean => hit.types.includes("intersection");

/**
 * The answer to show: one that matched the whole search over one that matched
 * only part of it, and of those the nearest to the middle of the map's view —
 * "Main St" means the one on the screen, not the first Main St Google thought
 * of. Google's own order when there is no view to measure from. Null when
 * there is no answer at all.
 */
export function closestMatch(hits: GeocodeHit[], near: LatLon | null): GeocodeHit | null {
  const whole = hits.filter((hit) => !hit.partial);
  const pool = whole.length > 0 ? whole : hits;
  if (!near) return pool[0] ?? null;
  let best: GeocodeHit | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const hit of pool) {
    const distance = distanceMetres(near, hit.at);
    if (distance < bestDistance) {
      best = hit;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * What a geocoded result is called on the map: the first part of its address
 * — "Main St & Oak Ave", "620 Main St", "Raleigh" — the way a suggestion's
 * marker carries its main line.
 */
export function hitName(hit: GeocodeHit): string {
  return hit.address.split(",")[0].trim() || hit.address;
}
