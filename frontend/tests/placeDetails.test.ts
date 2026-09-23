/**
 * Where a pin is, in words, for the CSV export — DEV-366.
 *
 * What an import says about a location comes first; whatever it leaves out is
 * looked up from the pin's coordinate when a CSV is exported — Google for the
 * city, county and state, the road network for the streets meeting there —
 * and a lookup is only ever about the point it was made for. The export flow
 * through the real App is csvExportApp.test.tsx's; the table itself is
 * backend/tests/test_csv_export.py's.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CROSS_STREET_REACH_M,
  lookUpPlace,
  lookupIsCurrent,
  MAIN_STREET_REACH_M,
  needsPlaceLookup,
  NO_PLACE,
  placeFromGeocode,
  placeFromRow,
  routePlace,
  shortStreetName,
  streetsNear,
  type GeocodeResult,
} from "../src/placeDetails";
import { newPin } from "../src/types";
import type { CsvRow, Pin, PlaceDetails } from "../src/types";

const row = (overrides: Partial<CsvRow>): CsvRow => ({
  street: "",
  city: "",
  state: "",
  address: "",
  customId: "",
  lat: null,
  lon: null,
  ...overrides,
});

const pinAt = (lat: number, lon: number, place?: PlaceDetails): Pin => ({
  ...newPin(lat, lon, "Pin", "blue"),
  ...(place ? { place } : {}),
});

const COMPLETE: PlaceDetails = {
  city: "Newnan",
  county: "Coweta County",
  state: "GA",
  mainStreet: "Jackson St",
  secondaryStreet: "",
  tertiaryStreet: "",
};

/** What Google answers for a point on Jackson St in Newnan, GA. */
const NEWNAN: GeocodeResult[] = [
  {
    address_components: [
      { long_name: "12", short_name: "12", types: ["street_number"] },
      { long_name: "Jackson Street", short_name: "Jackson St", types: ["route"] },
      { long_name: "Newnan", short_name: "Newnan", types: ["locality", "political"] },
      { long_name: "Coweta County", short_name: "Coweta County", types: ["administrative_area_level_2", "political"] },
      { long_name: "Georgia", short_name: "GA", types: ["administrative_area_level_1", "political"] },
      { long_name: "United States", short_name: "US", types: ["country", "political"] },
    ],
  },
  {
    address_components: [
      { long_name: "Coweta County", short_name: "Coweta County", types: ["administrative_area_level_2"] },
    ],
  },
];

describe("what an import says", () => {
  it("is the row's city, state, county and streets", () => {
    expect(
      placeFromRow(
        row({
          city: "Newnan",
          state: "GA",
          county: "Coweta County",
          mainStreet: "US Alt 27",
          secondaryStreet: "Bridge St",
        }),
      ),
    ).toEqual({
      city: "Newnan",
      county: "Coweta County",
      state: "GA",
      mainStreet: "US Alt 27",
      secondaryStreet: "Bridge St",
      tertiaryStreet: "",
    });
  });

  it("is nothing for a row that gave nothing — an older backend's row included", () => {
    expect(placeFromRow(row({}))).toEqual(NO_PLACE);
  });

  it("puts a route's pin on its road, between the two cross streets", () => {
    const beginning = row({ city: "Hyde Park", state: "NY", mainStreet: "Creek Rd", secondaryStreet: "East Dorsey Ln" });
    const ending = row({ city: "Hyde Park", state: "NY", mainStreet: "Creek Rd", secondaryStreet: "NY 9G" });
    expect(routePlace(beginning, ending)).toEqual({
      city: "Hyde Park",
      county: "",
      state: "NY",
      mainStreet: "Creek Rd",
      secondaryStreet: "East Dorsey Ln",
      tertiaryStreet: "NY 9G",
    });
  });

  it("leaves a route's streets to the lookup when its ends are on different roads", () => {
    const beginning = row({ city: "Newnan", state: "GA", mainStreet: "US Alt 27", secondaryStreet: "Bridge St" });
    const ending = row({ city: "Newnan", state: "GA", mainStreet: "Airport Rd", secondaryStreet: "W Broad St" });
    expect(routePlace(beginning, ending)).toEqual({ ...NO_PLACE, city: "Newnan", state: "GA" });
  });
});

describe("which pins a CSV export looks up", () => {
  it("one its import described in full is not looked up", () => {
    expect(needsPlaceLookup(pinAt(33.38, -84.8, COMPLETE))).toBe(false);
  });

  it("one missing its city, county, state or main street is", () => {
    for (const part of ["city", "county", "state", "mainStreet"] as const) {
      expect(needsPlaceLookup(pinAt(33.38, -84.8, { ...COMPLETE, [part]: "" }))).toBe(true);
    }
    expect(needsPlaceLookup(pinAt(33.38, -84.8))).toBe(true);
  });

  it("missing only a cross street is no reason to ask", () => {
    expect(needsPlaceLookup(pinAt(33.38, -84.8, { ...COMPLETE, secondaryStreet: "" }))).toBe(false);
  });

  it("one looked up where it stands is not asked again, even for a city or street it had none of", () => {
    const pin = pinAt(33.38, -84.8);
    // Out in the county: no city, and no named road in reach.
    const looked = {
      ...pin,
      placeLookup: { ...NO_PLACE, county: "Coweta County", state: "GA", at: { lat: 33.38, lon: -84.8 } },
    };
    expect(lookupIsCurrent(looked)).toBe(true);
    expect(needsPlaceLookup(looked)).toBe(false);
  });

  it("one whose lookup has no county or state is asked again — that answer was not about the point", () => {
    // What Google says of an address it could only match to a stretch of road:
    // "US Alt 27 & I-85 NB Ramps, Newnan, GA" landed on a road in Meriwether
    // County, with no county in the answer.
    const pin = pinAt(33.0663059, -84.571826, { ...NO_PLACE, city: "Newnan", state: "GA", mainStreet: "US Alt 27" });
    const at = { lat: 33.0663059, lon: -84.571826 };
    expect(needsPlaceLookup({ ...pin, placeLookup: { ...NO_PLACE, mainStreet: "GA-85", at } })).toBe(true);
    // The import's own state and county count: nothing is missing then.
    const described = { ...pin, place: { ...pin.place!, county: "Coweta County" } };
    expect(needsPlaceLookup({ ...described, placeLookup: { ...NO_PLACE, at } })).toBe(false);
    expect(
      needsPlaceLookup({ ...pin, placeLookup: { ...NO_PLACE, county: "Meriwether County", at } }),
    ).toBe(false);
  });

  it("one dragged since its lookup is asked again", () => {
    const pin = pinAt(33.38, -84.8);
    const moved = {
      ...pin,
      lat: 33.3801,
      placeLookup: { ...COMPLETE, at: { lat: 33.38, lon: -84.8 } },
    };
    expect(lookupIsCurrent(moved)).toBe(false);
    expect(needsPlaceLookup(moved)).toBe(true);
  });
});

describe("what Google says", () => {
  it("gives the city, the county in full, the state's abbreviation and the street's short form", () => {
    expect(placeFromGeocode(NEWNAN)).toEqual({
      ...NO_PLACE,
      city: "Newnan",
      county: "Coweta County",
      state: "GA",
      mainStreet: "Jackson St",
    });
  });

  it("takes a township or borough for the city where there is no city", () => {
    const township: GeocodeResult[] = [
      { address_components: [{ long_name: "Wall Township", short_name: "Wall Township", types: ["administrative_area_level_3"] }] },
    ];
    expect(placeFromGeocode(township).city).toBe("Wall Township");
  });

  it("gives nothing for a point with no address", () => {
    expect(placeFromGeocode([])).toEqual(NO_PLACE);
  });
});

describe("the streets meeting at a pin", () => {
  it("are written the way a street list writes them", () => {
    expect(shortStreetName("West 45th Street")).toBe("W 45th St");
    expect(shortStreetName("Jefferson Street")).toBe("Jefferson St");
    expect(shortStreetName("Augusta Drive")).toBe("Augusta Dr");
    expect(shortStreetName("East Main Street")).toBe("E Main St");
    expect(shortStreetName("Main Street North")).toBe("Main St N");
    expect(shortStreetName("Peachtree Industrial Boulevard")).toBe("Peachtree Industrial Blvd");
    // The direction is the name here, so it stays.
    expect(shortStreetName("West Street")).toBe("West St");
    expect(shortStreetName("North Avenue")).toBe("North Ave");
    expect(shortStreetName("Broadway")).toBe("Broadway");
    expect(shortStreetName("US Highway 29")).toBe("US Highway 29");
  });

  it("are the nearest named road, then those that meet it there", () => {
    expect(
      streetsNear([
        { name: "Jefferson Street", distance: 22.6 },
        { name: "Augusta Drive", distance: 28.5 },
        { name: "", distance: 29.4 },
        { name: "Jefferson Street", distance: 36.9 },
        { name: "Clark Street", distance: 42.3 },
      ]),
    ).toEqual(["Jefferson St", "Augusta Dr"]);
  });

  it("are three at most, nearest first, whatever order they came in", () => {
    expect(
      streetsNear([
        { name: "C Street", distance: 9 },
        { name: "D Street", distance: 12 },
        { name: "A Street", distance: 1 },
        { name: "B Street", distance: 5 },
      ]),
    ).toEqual(["A St", "B St", "C St"]);
  });

  it("need a main street within reach, and a cross street within a study area of it", () => {
    expect(streetsNear([{ name: "Far Road", distance: MAIN_STREET_REACH_M + 1 }])).toEqual([]);
    // A driveway count set back from the road still has its main street.
    expect(streetsNear([{ name: "Main Street", distance: 60 }])).toEqual(["Main St"]);
    // A cross street half a block away is not part of the location.
    expect(
      streetsNear([
        { name: "Main Street", distance: 10 },
        { name: "Oak Avenue", distance: CROSS_STREET_REACH_M + 1 },
      ]),
    ).toEqual(["Main St"]);
  });
});

describe("looking a coordinate up", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const geocoder = (status: string, results: GeocodeResult[] = NEWNAN) =>
    ({
      geocode: vi.fn((_request: unknown, done: (r: unknown[], s: string) => void) =>
        done(results, status),
      ),
    }) as unknown as google.maps.Geocoder;

  const roads = (waypoints: { name: string; distance: number }[]) =>
    vi.fn(async (_url: RequestInfo | URL) => new Response(JSON.stringify({ code: "Ok", waypoints })));

  it("asks Google about the place and the road network about the streets", async () => {
    const fetchRoads = roads([
      { name: "Jackson Street", distance: 4 },
      { name: "Broad Street", distance: 11 },
    ]);
    globalThis.fetch = fetchRoads;
    const answer = await lookUpPlace(geocoder("OK"), { lat: 33.38, lon: -84.8 });
    expect(answer).toEqual({
      lookup: {
        at: { lat: 33.38, lon: -84.8 },
        city: "Newnan",
        county: "Coweta County",
        state: "GA",
        mainStreet: "Jackson St",
        secondaryStreet: "Broad St",
        tertiaryStreet: "",
      },
      settled: true,
    });
    expect(String(fetchRoads.mock.calls[0][0])).toContain("/nearest/v1/driving/-84.8,33.38?");
  });

  it("falls back to Google's street, unsettled, when the road network is down", async () => {
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 503 }));
    const answer = await lookUpPlace(geocoder("OK"), { lat: 33.38, lon: -84.8 });
    expect(answer?.lookup.mainStreet).toBe("Jackson St");
    expect(answer?.lookup.secondaryStreet).toBe("");
    expect(answer?.settled).toBe(false);
  });

  it("is a settled nothing for a point with no address", async () => {
    globalThis.fetch = roads([]);
    const answer = await lookUpPlace(geocoder("ZERO_RESULTS", []), { lat: 0, lon: -30 });
    expect(answer).toEqual({ lookup: { ...NO_PLACE, at: { lat: 0, lon: -30 } }, settled: true });
  });

  it("is no answer at all when Google could not be asked", async () => {
    globalThis.fetch = roads([{ name: "Jackson Street", distance: 4 }]);
    expect(await lookUpPlace(geocoder("OVER_QUERY_LIMIT"), { lat: 33.38, lon: -84.8 })).toBeNull();
  });
});
