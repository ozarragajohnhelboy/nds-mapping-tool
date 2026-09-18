/**
 * How far a study pin is from a reference point — a named hub on the national
 * pricing map, or another pin — and the drive that gets there.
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
 * Having asked for the drive, it keeps the turns. The number on its own says
 * how far; an analyst pricing a job off it wants to see *which way* before
 * trusting it, because a hub on the far side of a river measures long for a
 * reason worth seeing. So the request carries `steps=true`, the reading carries
 * the route, and the directions panel reads what the pin's card has no room
 * for.
 *
 * And it keeps the shape. A list of turns says which roads; only the line
 * drawn along them says whether the router took the bridge or went round by
 * the next one, and that is what the map shows for the picked pin — see
 * `measuredRouteLine`. The line is a visual aid and nothing more: not a path,
 * not a row in the Places panel, not something that can be picked up or
 * edited, and never in the export.
 *
 * Nothing in here reaches the export. A reading is a note an analyst takes
 * while pricing a job; the KMZ a client gets is pins, areas, paths and cameras,
 * and this is none of those.
 */
import type { LatLon, PricingDistance, RouteStep, RouteTurn } from "./types";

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
 * Where the pin's end of a reading is, in words.
 *
 * The address when the geocoder has given one, and the coordinates when it has
 * not — a point on the map always knows where it is, even when nothing knows
 * what to call it. Never blank: this line exists to answer "where is TMC-001?",
 * and an empty answer would leave the question standing under the name that
 * raised it.
 */
export const pinPlaceText = (distance: PricingDistance): string =>
  distance.pinAddress?.trim() || coordinateText(distance.pinAt);

/**
 * The same for the far end, and empty when the far end is a hub.
 *
 * Empty is the answer for a hub rather than an oversight: "Hartford, CT" is in
 * the name already, and a second line repeating the town under it would push
 * the turns down the panel to say nothing new. It is only the far end that is
 * *a pin* which arrives here unplaced, and it arrives that way for exactly the
 * reason the near one does — an analyst's own pin is called TMC-002.
 */
export const refPlaceText = (distance: PricingDistance): string =>
  distance.refPinId === undefined
    ? ""
    : distance.refAddress?.trim() || coordinateText(distance.refAt);

/** A point with nothing to call it but where it is. Five decimals is about a
 *  metre, which is finer than any of these readings are taken to. */
const coordinateText = (at: LatLon): string =>
  `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`;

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
  straightLineMetres(pin.pricingDistance.pinAt, pin) > STALE_AFTER_METRES;

/**
 * A mileage as a turn-by-turn step prints it.
 *
 * Feet under a tenth of a mile, where `formatMiles` gives up and says "<0.1 mi".
 * That is the right answer for a hub two hundred miles away and the wrong one
 * for a list of turns: a route across a town centre is mostly steps of a few
 * hundred feet, and a column reading "<0.1 mi" five rows running tells an
 * analyst nothing about which of those turns is the long one. Feet are also
 * what Google Earth prints for the same steps — which is the tool this list
 * exists to be checked against.
 *
 * Rounded to the foot rather than to the ten, for that same reason: a rounding
 * of our own invention would put a difference in every row.
 */
export function formatStepDistance(miles: number): string {
  if (!Number.isFinite(miles) || miles < 0) return "— mi";
  if (miles < 0.1) return `${Math.round(miles * FEET_PER_MILE)} ft`;
  return formatMiles(miles);
}

/** Feet in a mile. The survey foot does not come into it at this scale. */
const FEET_PER_MILE = 5280;

/** A step as one line of prose — what a tooltip and a screen reader get. */
export const stepText = (step: RouteStep): string =>
  [step.maneuver, step.road].filter(Boolean).join(" ");

/** The eight-point compass from north, clockwise: the order a bearing indexes. */
const COMPASS = [
  "north",
  "northeast",
  "east",
  "southeast",
  "south",
  "southwest",
  "west",
  "northwest",
];

/** Which of the eight a bearing points at. Sixteen points would be more precise
 *  and less readable — "head north-northeast" is not how anyone says it. */
function compassPoint(bearing: number): string {
  if (!Number.isFinite(bearing)) return "off";
  return COMPASS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

/** 1st, 2nd, 3rd, 4th — for the exit a roundabout is left by. */
function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** How OSRM words the direction of a maneuver, and what this app draws for it. */
const TURNS: Record<string, RouteTurn> = {
  left: "left",
  right: "right",
  "slight left": "slight-left",
  "slight right": "slight-right",
  "sharp left": "sharp-left",
  "sharp right": "sharp-right",
  straight: "straight",
  uturn: "uturn",
};

/** The same, as the words that go in a sentence: "Turn <this> onto Main St". */
const TURN_WORDS: Record<string, string> = {
  left: "left",
  right: "right",
  "slight left": "slightly left",
  "slight right": "slightly right",
  "sharp left": "sharp left",
  "sharp right": "sharp right",
  straight: "straight",
  uturn: "around",
};

/** One step as OSRM sends it, in the parts this app reads. */
interface OsrmStep {
  distance?: number;
  name?: string;
  ref?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    exit?: number;
    bearing_after?: number;
  };
}

/**
 * One of OSRM's steps, put into the words the panel shows.
 *
 * The router's maneuver vocabulary is a pair — a `type` saying what kind of
 * junction it is, a `modifier` saying which way you go through it — and the two
 * do not compose into one sentence each. "turn"/"left" and "end of road"/"left"
 * are both "turn left" to a driver, while "fork"/"left" is "keep left" and
 * "on ramp"/"left" is "take the ramp on the left": one modifier, three
 * sentences. So this switches on the type and reads the modifier inside it,
 * rather than trying to glue the two together.
 *
 * Anything unrecognised falls through to "Continue" — both the safest thing to
 * tell a driver about a junction we cannot name, and true of every maneuver
 * OSRM has that is not listed here: `notification` and the two `exit` types are
 * all continuations with a note attached.
 */
export function describeStep(raw: OsrmStep): RouteStep {
  // `name` is the road; `ref` is its number ("US 401"), and is all there is on
  // a trunk road carrying no other name. Name first, so a street keeps
  // "S Wilmington St" rather than the route number that also runs down it.
  const road = (raw.name ?? "").trim() || (raw.ref ?? "").trim();
  const type = (raw.maneuver?.type ?? "").trim();
  const modifier = (raw.maneuver?.modifier ?? "").trim();
  const turn = TURNS[modifier] ?? "straight";
  const words = TURN_WORDS[modifier] ?? "";
  const miles = Math.max(0, raw.distance ?? 0) / METRES_PER_MILE;
  // "onto" a road you are joining, "on" one you are already travelling. The
  // difference is small, and it is most of why these read like directions
  // rather than like rows of data.
  const onto = road ? " onto" : "";
  const on = road ? " on" : "";

  /** A step in this maneuver's words. `shape` overrides the arrow where the
   *  modifier is not what the arrow should be drawn from; `says` overrides the
   *  road where the sentence has already spoken it. */
  const say = (maneuver: string, shape: RouteTurn = turn, says = road): RouteStep => ({
    maneuver,
    road: says,
    turn: shape,
    miles,
  });

  switch (type) {
    case "depart":
      return say(`Head ${compassPoint(raw.maneuver?.bearing_after ?? NaN)}${on}`, "depart");
    case "arrive": {
      // The one step whose road is not something you travel along — it is where
      // the destination stands — so it goes in the sentence rather than in the
      // bold half, which everywhere else means "the road this step runs on".
      // Which side it is on is the last useful thing a route has to say, and
      // the only place a modifier means "the destination is over there" rather
      // than "steer this way".
      const side = modifier === "left" || modifier === "right" ? `, on the ${modifier}` : "";
      return say(
        road ? `Arrive on ${road}${side}` : `Arrive at the destination${side}`,
        "arrive",
        "",
      );
    }
    case "turn":
      return say(modifier === "uturn" ? `Make a U-turn${onto}` : `Turn ${words}${onto}`);
    case "end of road":
      return say(`Turn ${words}${onto}`);
    case "fork":
      return say(words ? `Keep ${words}${onto}` : `Keep going${onto}`);
    case "merge":
      return say(`Merge${onto}`);
    case "on ramp":
      return say(words ? `Take the ramp ${words}${onto}` : `Take the ramp${onto}`);
    case "off ramp":
      return say(words ? `Take the exit ${words}${onto}` : `Take the exit${onto}`);
    case "new name":
      return say(`Continue${onto}`);
    case "continue":
      return say(modifier === "uturn" ? `Make a U-turn${onto}` : `Continue${onto}`);
    case "roundabout":
    case "rotary": {
      const exit = raw.maneuver?.exit;
      return say(
        typeof exit === "number" && exit > 0
          ? `At the roundabout, take the ${ordinal(exit)} exit${onto}`
          : `At the roundabout, continue${onto}`,
        "roundabout",
      );
    }
    case "roundabout turn":
      return say(`At the roundabout, turn ${words}${onto}`, "roundabout");
    default:
      return say(`Continue${onto}`);
  }
}

/** What the router had to say about one drive: how far, how you get there, and
 *  the shape of the road it took — as OSRM's encoded polyline, or "" when the
 *  router sent none. */
export interface DrivenRoute {
  metres: number;
  steps: RouteStep[];
  geometry: string;
}

/**
 * The drive between two points from the public OSRM server, or null when it has
 * nothing to say — no road connection, a rate limit, the network down.
 *
 * `steps=true` is what turns a number into directions, and it is asked for on
 * every reading rather than on demand: the alternative is a second round trip
 * at the moment an analyst opens the panel, which is the one moment they are
 * waiting on it. `overview=full` is the route's own shape, every vertex of it,
 * asked for on the same request for the same reason — it is what the map draws
 * the moment the reading lands, and "simplified" would cut the corners off the
 * very streets the line exists to be checked against. It comes as an encoded
 * polyline, which is how OSRM sends it anyway and a fraction of the size of
 * the points written out; see PricingDistance.geometry.
 *
 * One leg, because one pair of points is one leg; a route carrying none is one
 * OSRM could not break down, and reads here as no steps rather than as no
 * answer — the mileage is still good.
 */
export async function fetchDrivingRoute(from: LatLon, to: LatLon): Promise<DrivenRoute | null> {
  const coordinates = `${from.lon},${from.lat};${to.lon},${to.lat}`;
  const params = new URLSearchParams({
    overview: "full",
    geometries: "polyline",
    alternatives: "false",
    steps: "true",
  });
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${coordinates}?${params}`,
  );
  if (!response.ok) return null;
  const body = (await response.json()) as {
    routes?: { distance?: number; geometry?: unknown; legs?: { steps?: OsrmStep[] }[] }[];
  };
  const route = body.routes?.[0];
  const metres = route?.distance;
  if (typeof metres !== "number" || !Number.isFinite(metres) || metres < 0) return null;
  return {
    metres,
    steps: (route?.legs?.[0]?.steps ?? []).map(describeStep),
    geometry: typeof route?.geometry === "string" ? route.geometry : "",
  };
}

/**
 * An encoded polyline back into points — Google's algorithm, which OSRM
 * writes its geometry in: each coordinate a signed delta from the last, in
 * units of 1e-5 degrees, zig-zagged and packed five bits to a character.
 *
 * Written here rather than taken from Google's geometry library, which the
 * map does not load and the tests could not run. Anything malformed ends the
 * line where it stops making sense rather than throwing: a shape the router
 * sent short is still worth drawing as far as it goes.
 */
export function decodePolyline(encoded: string): LatLon[] {
  const points: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number | null => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return null;
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    if (dLat === null) break;
    const dLon = next();
    if (dLon === null) break;
    lat += dLat;
    lon += dLon;
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points;
}

/**
 * The line the map draws for a reading: its points, where the mileage chip
 * sits, and what the chip says.
 *
 * Nothing but a picture of the reading. It is derived from the reading and
 * never stored, which is what makes it keep step for free: measure again and
 * it is the new drive, clear the reading or undo it and there is nothing to
 * draw, pick another pin and it is that pin's.
 */
export interface MeasuredRouteLine {
  /** Origin to destination, in the order the drive was asked for. */
  points: LatLon[];
  /** Halfway along the line by length — where the mileage chip goes. */
  midpoint: LatLon;
  /** How long the line is on the ground, which is what the map spaces its
   *  moving symbols by. Not the reading's mileage: a straight-line reading's
   *  line is the straight line, and a road's is the road. */
  lengthMetres: number;
  by: "road" | "line";
  /** The chip's text: the reading in words, and a note when it is stale. */
  label: string;
  /** The pin has moved out from under the reading — see isPricingDistanceStale.
   *  The line is drawn as what it is, the route from where the pin *was*, and
   *  the app is already measuring again. */
  stale: boolean;
}

/** Whether two points are the same place to the precision the shape is
 *  written at — a tenth of a metre, near enough. */
const samePoint = (a: LatLon, b: LatLon): boolean =>
  Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;

/**
 * The line behind a reading.
 *
 * A road reading follows the shape the router sent, with the two ends pinned
 * to the two points the drive was asked between: the router snaps each end to
 * the nearest road, and a line that began on the kerb fifty metres from the
 * pin would leave the analyst wondering which pin it was about. So the shape
 * gets the origin in front of it and the destination after — the short legs
 * from the pin to the road are the honest picture of what was measured. A
 * straight-line reading, or a road reading the router sent no shape for, is
 * the two ends and nothing between.
 *
 * Both ends are where the reading was taken, `pinAt` and `refAt`, and not
 * where the pin stands now: a stale line is the route from where the pin
 * *was*, and the gap between its end and the marker is the picture of why the
 * reading is being taken again. Whether it is stale is the caller's to say
 * (see isPricingDistanceStale), since that is a fact about the pin's position
 * now and this is a picture of the reading alone — which is also what lets
 * the picture be kept while the pin is renamed around it.
 */
export function measuredRouteLine(reading: PricingDistance, stale = false): MeasuredRouteLine {
  const [origin, destination] =
    reading.run === "pin-to-ref" ? [reading.pinAt, reading.refAt] : [reading.refAt, reading.pinAt];
  const shape = reading.by === "road" && reading.geometry ? decodePolyline(reading.geometry) : [];
  const points: LatLon[] = [origin];
  for (const point of shape) {
    if (!samePoint(point, points[points.length - 1])) points.push(point);
  }
  if (!samePoint(destination, points[points.length - 1]) || points.length === 1) {
    points.push(destination);
  }
  const text = pricingDistanceText(reading);
  return {
    points,
    midpoint: pointAlong(points, 0.5),
    lengthMetres: legsOf(points).reduce((sum, leg) => sum + leg, 0),
    by: reading.by,
    label: stale ? `${text} · pin moved` : text,
    stale,
  };
}

/** Each segment's length in metres, great-circle, in order. */
const legsOf = (points: LatLon[]): number[] =>
  points.slice(1).map((point, i) => straightLineMetres(points[i], point));

/**
 * The point some fraction of the way along a line, by length — 0.5 is its
 * middle. Measured with the same great-circle metres the readings are, and
 * interpolated straight across the one segment the fraction lands in, which
 * over a few hundred metres of road is the road.
 */
export function pointAlong(points: LatLon[], fraction: number): LatLon {
  if (points.length === 0) return { lat: 0, lon: 0 };
  if (points.length === 1) return points[0];
  const legs = legsOf(points);
  const total = legs.reduce((sum, leg) => sum + leg, 0);
  let remaining = Math.min(1, Math.max(0, fraction)) * total;
  for (let i = 0; i < legs.length; i++) {
    if (remaining <= legs[i] && legs[i] > 0) {
      const t = remaining / legs[i];
      const from = points[i];
      const to = points[i + 1];
      return { lat: from.lat + (to.lat - from.lat) * t, lon: from.lon + (to.lon - from.lon) * t };
    }
    remaining -= legs[i];
  }
  return points[points.length - 1];
}

/**
 * The reading itself: the drive when OSRM answers, the straight line when it
 * does not.
 *
 * Never throws — a measurement that failed still has an honest number to show,
 * and an analyst reaching for a mileage should not be handed an error where a
 * "straight line" label would do. A straight line carries no steps and no
 * shape: it is not a route anybody could drive, and listing one turn for it
 * would be inventing the very thing the label exists to admit we do not have.
 */
export async function measurePricingDistance(
  pinAt: LatLon,
  point: { name: string; lat: number; lon: number; pinId?: string },
  run: PricingDistance["run"] = "pin-to-ref",
): Promise<PricingDistance> {
  const refAt: LatLon = { lat: point.lat, lon: point.lon };
  // Driven the way it was asked for. The router is given the two points in the
  // order the journey runs, because that order is most of the answer: a one-way
  // street is one-way in one direction, and asking for the way back and showing
  // it as the way out would be showing turns nobody could take.
  const [origin, destination] = run === "pin-to-ref" ? [pinAt, refAt] : [refAt, pinAt];
  let driven: DrivenRoute | null = null;
  try {
    driven = await fetchDrivingRoute(origin, destination);
  } catch {
    driven = null;
  }
  return {
    refName: point.name.trim() || "Pricing map point",
    refAt,
    // Only present when the far end is a pin, so that "is this a pin-to-pin
    // reading?" stays one question with one answer rather than an id that is
    // sometimes the empty string.
    ...(point.pinId ? { refPinId: point.pinId } : {}),
    run,
    // The straight line is the same line either way round, which is the one
    // thing the two directions do agree on.
    miles: driven === null ? straightLineMiles(pinAt, refAt) : driven.metres / METRES_PER_MILE,
    by: driven === null ? "line" : "road",
    steps: driven?.steps ?? [],
    // The road's shape, from origin to destination, for the map to draw. Left
    // off rather than written empty when there is none, so "is there a shape?"
    // is one question — the same rule `refPinId` follows.
    ...(driven?.geometry ? { geometry: driven.geometry } : {}),
    // The position asked about, not the pin's position when the answer lands:
    // a pin dragged while OSRM was thinking has left the place this measures.
    pinAt: { lat: pinAt.lat, lon: pinAt.lon },
  };
}
