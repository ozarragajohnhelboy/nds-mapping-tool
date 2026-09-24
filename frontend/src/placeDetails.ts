/**
 * Where a pin is, in words, for the CSV export (DEV-366): City, County, State
 * and the main, secondary and tertiary street.
 *
 * Two sources, in this order. What the pin's import said comes first — a
 * location list's City and State, a County column when it has one, the streets
 * its Street cell names — because that is the client's own description of the
 * place (`Pin.place`). Whatever that leaves blank is looked up from the pin's
 * coordinate when a CSV is exported (`Pin.placeLookup`): Google's geocoder for
 * the city, county and state, and the road network for the streets that meet
 * there. So a list imported as coordinates alone still exports with its city
 * and streets, and one imported by its streets still exports with coordinates
 * — the geocoder placed it when it was imported.
 *
 * The backend puts the two together (models.Pin.place_details); this module
 * fills them in and decides which pins need a lookup at all.
 */
import type { CsvRow, LatLon, Pin, PlaceDetails, PlaceLookup } from "./types";

export const NO_PLACE: PlaceDetails = {
  city: "",
  county: "",
  state: "",
  mainStreet: "",
  secondaryStreet: "",
  tertiaryStreet: "",
};

/** Where an imported row says it is, in words — as the backend read it. */
export function placeFromRow(row: CsvRow): PlaceDetails {
  return {
    city: row.city.trim(),
    county: (row.county ?? "").trim(),
    state: row.state.trim(),
    mainStreet: (row.mainStreet ?? "").trim(),
    secondaryStreet: (row.secondaryStreet ?? "").trim(),
    tertiaryStreet: (row.tertiaryStreet ?? "").trim(),
  };
}

/**
 * Where the ATR pin at a route's middle is: on the road the route runs along,
 * between the cross street it begins at and the one it ends at — "Creek Rd,
 * between East Dorsey Ln and NY 9G" as main, secondary and tertiary street.
 * Only when both ends really are on the one road; otherwise the streets are
 * left for the lookup, which is asked about the pin's own spot.
 */
export function routePlace(beginning: CsvRow, ending: CsvRow): PlaceDetails {
  const from = placeFromRow(beginning);
  const to = placeFromRow(ending);
  const oneRoad =
    from.mainStreet !== "" && from.mainStreet.toLowerCase() === to.mainStreet.toLowerCase();
  return {
    city: from.city || to.city,
    county: from.county || to.county,
    state: from.state || to.state,
    mainStreet: oneRoad ? from.mainStreet : "",
    secondaryStreet: oneRoad ? from.secondaryStreet : "",
    tertiaryStreet: oneRoad ? to.secondaryStreet : "",
  };
}

/** Whether the pin's lookup is about where the pin is now. Exact, because a
 *  pin nudged a metre is a new coordinate and a new question. */
export function lookupIsCurrent(pin: Pin): boolean {
  const lookup = pin.placeLookup;
  return !!lookup && lookup.at.lat === pin.lat && lookup.at.lon === pin.lon;
}

/**
 * Whether a CSV export has to look this pin up before writing it: its import
 * left out the city, county, state or main street, and nothing has been looked
 * up for where it stands now. No secondary street is no reason to ask: a pin
 * half way down a block has none.
 *
 * A lookup that came back without a city or a main street is not asked again —
 * a pin out in the county has no city, and the answer for that spot is not
 * going to change. One without a county or a state is: every point on land in
 * the US has both, so an answer missing either is not really about the point —
 * it is, say, what Google said about an address it could only match to a
 * stretch of road — and the next export asks about the point instead. (A pin
 * out at sea is asked about at every export, which costs one request.)
 */
export function needsPlaceLookup(pin: Pin): boolean {
  const own = pin.place ?? NO_PLACE;
  if (lookupIsCurrent(pin)) {
    const lookup = pin.placeLookup!;
    return !(own.county || lookup.county) || !(own.state || lookup.state);
  }
  return !(own.city && own.county && own.state && own.mainStreet);
}

// ── What Google's geocoder says ─────────────────────────────────────────────

/** The parts of a google.maps.GeocoderResult read here — typed apart from it
 *  so the reading can be tested without the Maps SDK loaded. */
export interface GeocodeComponent {
  long_name: string;
  short_name: string;
  types: string[];
}
export interface GeocodeResult {
  address_components: GeocodeComponent[];
}

/** What Google calls a place's town, most particular first: a city, a British
 *  post town, a township, then the borough of a city made of several. */
const CITY_TYPES = [
  "locality",
  "postal_town",
  "administrative_area_level_3",
  "sublocality_level_1",
  "sublocality",
];

function firstComponent(
  results: GeocodeResult[],
  type: string,
  form: "long_name" | "short_name",
): string {
  for (const result of results) {
    for (const component of result.address_components ?? []) {
      if (component.types.includes(type)) return component[form];
    }
  }
  return "";
}

/**
 * City, county and state out of a geocoder's answer — and the street it put
 * the address on, as a main street to fall back on. Taken from the most
 * particular result that has each: Google lists the street address first and
 * the county and state after it. The state as its abbreviation ("GA") and the
 * street in its short form ("Jackson St"), the way the client's lists write
 * them; the county in full ("Coweta County").
 */
export function placeFromGeocode(results: GeocodeResult[]): PlaceDetails {
  return {
    ...NO_PLACE,
    city: CITY_TYPES.map((type) => firstComponent(results, type, "long_name")).find(Boolean) ?? "",
    county: firstComponent(results, "administrative_area_level_2", "long_name"),
    state: firstComponent(results, "administrative_area_level_1", "short_name"),
    mainStreet: firstComponent(results, "route", "short_name"),
  };
}

// ── The streets that meet there ─────────────────────────────────────────────

/** A stretch of road near the pin, as the routing service reports it. */
export interface NearbyRoad {
  name: string;
  /** Metres from the pin. */
  distance: number;
}

/** How far the nearest named road may be and still be the pin's main street —
 *  far enough for a driveway count set back from the road it opens onto. */
export const MAIN_STREET_REACH_M = 100;
/** How far another road may be and still meet the main street at the pin:
 *  about the study area round a TMC pin (30 m a side) and a road's width
 *  besides. A cross street half a block away is not part of the location. */
export const CROSS_STREET_REACH_M = 35;

// USPS street suffixes and directions, as the client's lists and Google both
// write them ("W 45th St"), by the word the road network spells out in full
// ("West 45th Street").
const STREET_SUFFIXES: Record<string, string> = {
  alley: "Aly",
  avenue: "Ave",
  boulevard: "Blvd",
  causeway: "Cswy",
  center: "Ctr",
  circle: "Cir",
  court: "Ct",
  cove: "Cv",
  crossing: "Xing",
  drive: "Dr",
  expressway: "Expy",
  extension: "Ext",
  freeway: "Fwy",
  heights: "Hts",
  highway: "Hwy",
  lane: "Ln",
  parkway: "Pkwy",
  place: "Pl",
  plaza: "Plz",
  point: "Pt",
  ridge: "Rdg",
  road: "Rd",
  square: "Sq",
  street: "St",
  terrace: "Ter",
  trail: "Trl",
  turnpike: "Tpke",
};
const DIRECTIONS: Record<string, string> = {
  north: "N",
  south: "S",
  east: "E",
  west: "W",
  northeast: "NE",
  northwest: "NW",
  southeast: "SE",
  southwest: "SW",
};

/**
 * A road's name as a street list writes it: "West 45th Street" is "W 45th St".
 * The last word is shortened when it is a street type, and a direction before
 * or after the name when there is still a name left between — "West Street"
 * and "North Avenue" keep the word that is their name.
 */
export function shortStreetName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words.join(" ");
  const lower = (index: number) => words[index].toLowerCase();
  let last = words.length - 1;
  const trailing = words.length >= 3 && DIRECTIONS[lower(last)] !== undefined;
  if (trailing) {
    words[last] = DIRECTIONS[lower(last)];
    last -= 1;
  }
  if (STREET_SUFFIXES[lower(last)] !== undefined) words[last] = STREET_SUFFIXES[lower(last)];
  if (last >= 2 && DIRECTIONS[lower(0)] !== undefined) words[0] = DIRECTIONS[lower(0)];
  return words.join(" ");
}

/**
 * The streets meeting at the pin, nearest first: the closest named road as the
 * main street, then up to two more that pass within reach of it. A road is
 * one street however many stretches of it come back — a dual carriageway is
 * two stretches of one name — and unnamed ones (driveways, ramps) are none.
 */
export function streetsNear(roads: NearbyRoad[]): string[] {
  const nearest = roads
    .filter((road) => road.name.trim() !== "" && Number.isFinite(road.distance))
    .sort((a, b) => a.distance - b.distance);
  const streets: string[] = [];
  const seen = new Set<string>();
  for (const road of nearest) {
    const reach = streets.length === 0 ? MAIN_STREET_REACH_M : CROSS_STREET_REACH_M;
    if (road.distance > reach) break;
    const street = shortStreetName(road.name);
    if (seen.has(street.toLowerCase())) continue;
    seen.add(street.toLowerCase());
    streets.push(street);
    if (streets.length === 3) break;
  }
  return streets;
}

// ── Asking ──────────────────────────────────────────────────────────────────

/** The routing service the route import already drives with. Its `nearest`
 *  call answers which stretches of road lie closest to a point, and what each
 *  is called. */
const OSRM_NEAREST = "https://router.project-osrm.org/nearest/v1/driving";
/** How many stretches to ask for: enough for every arm of a busy junction. */
const NEAREST_STRETCHES = 10;

async function fetchNearbyRoads(at: LatLon): Promise<NearbyRoad[] | null> {
  try {
    const params = new URLSearchParams({
      number: String(NEAREST_STRETCHES),
      generate_hints: "false",
    });
    const response = await fetch(`${OSRM_NEAREST}/${at.lon},${at.lat}?${params}`);
    if (!response.ok) return null;
    const body = (await response.json()) as {
      code?: string;
      waypoints?: { name?: string; distance?: number }[];
    };
    if (body.code !== "Ok") return null;
    return (body.waypoints ?? []).map((waypoint) => ({
      name: waypoint.name ?? "",
      distance: waypoint.distance ?? Number.POSITIVE_INFINITY,
    }));
  } catch {
    return null;
  }
}

/** Google's answer for a coordinate: its results, none for a point with no
 *  address (the sea), or null when it could not be asked. */
function reverseGeocodeResults(
  geocoder: google.maps.Geocoder,
  at: LatLon,
): Promise<GeocodeResult[] | null> {
  return new Promise((resolve) => {
    try {
      geocoder.geocode({ location: { lat: at.lat, lng: at.lon } }, (results, status) => {
        if (status === "OK") resolve((results ?? []) as GeocodeResult[]);
        else if (status === "ZERO_RESULTS") resolve([]);
        else resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * Look one coordinate up. Null when Google could not be asked — no city,
 * county or state to be had — and otherwise the answer, `settled` when the
 * road network answered too. An unsettled answer still goes out in this export
 * but is not kept on the pin, so the next export asks again rather than
 * settling for a main street without its cross streets.
 */
export async function lookUpPlace(
  geocoder: google.maps.Geocoder,
  at: LatLon,
): Promise<{ lookup: PlaceLookup; settled: boolean } | null> {
  const [results, roads] = await Promise.all([
    reverseGeocodeResults(geocoder, at),
    fetchNearbyRoads(at),
  ]);
  if (results === null) return null;
  const found = placeFromGeocode(results);
  const streets = roads ? streetsNear(roads) : [];
  const [mainStreet = "", secondaryStreet = "", tertiaryStreet = ""] =
    streets.length > 0 ? streets : [found.mainStreet];
  return {
    lookup: {
      at: { lat: at.lat, lon: at.lon },
      city: found.city,
      county: found.county,
      state: found.state,
      mainStreet,
      secondaryStreet,
      tertiaryStreet,
    },
    settled: roads !== null,
  };
}
