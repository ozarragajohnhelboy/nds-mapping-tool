/**
 * How far a study pin is from a point on the national pricing map.
 *
 * The pricing map is not only tier washes: it carries named hub points —
 * "41-Northeast - Hartford, CT", "Atlanta, GA - 18" — and folders of rings
 * built around them called "50 Mile Driving Points", "100 Mile Driving Points",
 * "200 Mile Driving Points". Which says what a mile means in this map: it is
 * driven, not flown. So a reading taken here asks OSRM for the drive, exactly
 * as a route import does, and only falls back to the straight line when no
 * drive can be got — where it says so rather than passing the shorter number
 * off as the answer.
 *
 * Nothing in here reaches the export. A reading is a note an analyst takes
 * while pricing a job; the KMZ a client gets is pins, areas, paths and cameras,
 * and this is none of those.
 */
import type { LatLon, PricingDistance } from "./types";

/** The international mile, exactly. */
export const METRES_PER_MILE = 1609.344;

/** Mean Earth radius in metres (WGS-84 authalic), the usual haversine constant. */
const EARTH_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Great-circle metres between two points.
 *
 * Haversine rather than the flat-earth approximation the app uses elsewhere:
 * those measure a camera against the pin beside it or a dot against where it
 * was dropped, all of them metres apart, while this one routinely spans a
 * couple of hundred miles to a hub in the next state — far enough that
 * pretending the map is a plane starts to show.
 */
export function straightLineMetres(from: LatLon, to: LatLon): number {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const dLat = lat2 - lat1;
  const dLon = toRadians(to.lon - from.lon);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The same, in miles — what a reading is stored and shown in. */
export const straightLineMiles = (from: LatLon, to: LatLon): number =>
  straightLineMetres(from, to) / METRES_PER_MILE;

/**
 * A mileage as the card prints it.
 *
 * A tenth of a mile is ~176 yards, which is the finest reading worth showing
 * against a hub point placed at a city centre; past 100 miles even that is
 * noise, so the decimal is dropped and the number stays four characters wide in
 * a card that has little room to spare.
 */
export function formatMiles(miles: number): string {
  if (!Number.isFinite(miles) || miles < 0) return "— mi";
  if (miles > 0 && miles < 0.1) return "<0.1 mi";
  return `${miles >= 100 ? Math.round(miles) : Math.round(miles * 10) / 10} mi`;
}

/** The whole reading in words: the number, and which of the two numbers it is. */
export const pricingDistanceText = (distance: PricingDistance): string =>
  `${formatMiles(distance.miles)} ${distance.by === "road" ? "by road" : "straight line"}`;

/**
 * How far a pin may drift from where it was measured before the reading stops
 * being the truth about where it now is — and so before it is taken again.
 *
 * 50 m rather than nothing at all: readings are shown to a tenth of a mile
 * (161 m), so a nudge onto the far kerb cannot change the printed number, and
 * re-driving for it would spend a request to redisplay the same figure. A pin
 * dragged to the next junction clears this easily.
 */
export const STALE_AFTER_METRES = 50;

/** Whether the pin has moved far enough since the reading was taken that the
 *  mileage no longer describes where it stands — which is what puts the marker
 *  on the card, and what has the app measure it again. */
export const isPricingDistanceStale = (pin: {
  lat: number;
  lon: number;
  pricingDistance?: PricingDistance;
}): boolean =>
  pin.pricingDistance !== undefined &&
  straightLineMetres(pin.pricingDistance.from, pin) > STALE_AFTER_METRES;

/**
 * A driven distance in metres from the public OSRM server, or null when it has
 * nothing to say — no road connection, a rate limit, the network down.
 *
 * `overview=false` because the line itself is not wanted here, only its length:
 * a route import asks the same server for geometry and gets back a few hundred
 * KB of it, where this needs one number.
 */
export async function fetchDrivingMetres(from: LatLon, to: LatLon): Promise<number | null> {
  const coordinates = `${from.lon},${from.lat};${to.lon},${to.lat}`;
  const params = new URLSearchParams({ overview: "false", alternatives: "false" });
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${coordinates}?${params}`,
  );
  if (!response.ok) return null;
  const body = (await response.json()) as { routes?: { distance?: number }[] };
  const metres = body.routes?.[0]?.distance;
  return typeof metres === "number" && Number.isFinite(metres) && metres >= 0 ? metres : null;
}

/**
 * The reading itself: the drive when OSRM answers, the straight line when it
 * does not.
 *
 * Never throws — a measurement that failed still has an honest number to show,
 * and an analyst reaching for a mileage should not be handed an error where a
 * "straight line" label would do.
 */
export async function measurePricingDistance(
  from: LatLon,
  point: { name: string; lat: number; lon: number },
): Promise<PricingDistance> {
  const refAt: LatLon = { lat: point.lat, lon: point.lon };
  let driven: number | null = null;
  try {
    driven = await fetchDrivingMetres(from, refAt);
  } catch {
    driven = null;
  }
  return {
    refName: point.name.trim() || "Pricing map point",
    refAt,
    miles: driven === null ? straightLineMiles(from, refAt) : driven / METRES_PER_MILE,
    by: driven === null ? "line" : "road",
    // The position asked about, not the pin's position when the answer lands:
    // a pin dragged while OSRM was thinking has left the place this measures.
    from: { lat: from.lat, lon: from.lon },
  };
}
