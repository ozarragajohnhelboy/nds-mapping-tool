import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeStep,
  formatMiles,
  formatStepDistance,
  isPricingDistanceStale,
  measurePricingDistance,
  METRES_PER_MILE,
  pinPlaceText,
  pricingDistanceText,
  refPlaceText,
  STALE_AFTER_METRES,
  stepText,
  straightLineMetres,
  straightLineMiles,
} from "./pricingDistance";
import { newPin, type LatLon, type Pin, type PricingDistance } from "./types";

/** Two of the pricing map's own hub points, and a study location near one. */
const HARTFORD: LatLon = { lat: 41.7655, lon: -72.67342 };
const BOSTON: LatLon = { lat: 42.36008, lon: -71.05888 };
/** The ATR pin from a route in the Hudson Valley — roughly 60 miles out. */
const STUDY: LatLon = { lat: 41.784543, lon: -73.91366 };

const distance = (over: Partial<PricingDistance> = {}): PricingDistance => ({
  refName: "41-Northeast - Hartford, CT",
  refAt: HARTFORD,
  miles: 24.6,
  by: "road",
  run: "pin-to-ref",
  pinAt: STUDY,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("straightLineMetres", () => {
  it("is zero between a point and itself", () => {
    expect(straightLineMetres(HARTFORD, HARTFORD)).toBe(0);
  });

  it("measures Hartford to Boston to within a mile of the published figure", () => {
    // ~92 miles great-circle between the two city centres.
    expect(straightLineMiles(HARTFORD, BOSTON)).toBeGreaterThan(91);
    expect(straightLineMiles(HARTFORD, BOSTON)).toBeLessThan(93);
  });

  it("is symmetric", () => {
    expect(straightLineMetres(STUDY, BOSTON)).toBeCloseTo(straightLineMetres(BOSTON, STUDY), 6);
  });

  it("holds up over a degree of latitude, where a flat-earth guess drifts", () => {
    // One degree of latitude is ~111.19 km on the sphere, anywhere.
    const metres = straightLineMetres({ lat: 40, lon: -75 }, { lat: 41, lon: -75 });
    expect(metres).toBeGreaterThan(111_000);
    expect(metres).toBeLessThan(111_400);
  });
});

describe("formatMiles", () => {
  it("keeps a tenth under a hundred miles and drops it above", () => {
    expect(formatMiles(24.62)).toBe("24.6 mi");
    expect(formatMiles(4.25)).toBe("4.3 mi");
    expect(formatMiles(126.4)).toBe("126 mi");
    expect(formatMiles(100)).toBe("100 mi");
  });

  it("says a pin all but on the point is under a tenth rather than zero", () => {
    expect(formatMiles(0.02)).toBe("<0.1 mi");
  });

  it("prints an exact zero as zero — a pin on the point is not 'under a tenth'", () => {
    expect(formatMiles(0)).toBe("0 mi");
  });

  it("has something to show for a number that is not one", () => {
    expect(formatMiles(NaN)).toBe("— mi");
    expect(formatMiles(-1)).toBe("— mi");
  });
});

describe("pricingDistanceText", () => {
  it("says which of the two numbers it is", () => {
    expect(pricingDistanceText(distance())).toBe("24.6 mi by road");
    expect(pricingDistanceText(distance({ by: "line" }))).toBe("24.6 mi straight line");
  });
});

describe("pinPlaceText", () => {
  it("says the address the pin end reverse-geocoded to", () => {
    expect(pinPlaceText(distance({ pinAddress: "4820 Dovetail Dr, Columbus, OH 43235" }))).toBe(
      "4820 Dovetail Dr, Columbus, OH 43235",
    );
  });

  it("falls back to where the reading was taken, which is never unknown", () => {
    // A reading from before addresses were asked for, one Google had nothing
    // to say about, and one taken with the map unreachable all arrive here.
    expect(pinPlaceText(distance())).toBe("41.78454, -73.91366");
    expect(pinPlaceText(distance({ pinAddress: "   " }))).toBe("41.78454, -73.91366");
  });
});

describe("refPlaceText", () => {
  it("says nothing for a hub, which carries its town in its name", () => {
    expect(refPlaceText(distance())).toBe("");
    // Even with an address on it, which nothing should be putting there.
    expect(refPlaceText(distance({ refAddress: "10 Main St, Hartford, CT" }))).toBe("");
  });

  it("places a far end that is one of the analyst's own pins", () => {
    const between = distance({ refName: "TMC-002", refPinId: "far" });
    expect(refPlaceText({ ...between, refAddress: "10 Main St, Hartford, CT" })).toBe(
      "10 Main St, Hartford, CT",
    );
    // And falls back the way the near end does when Google had nothing.
    expect(refPlaceText(between)).toBe("41.76550, -72.67342");
  });
});

describe("isPricingDistanceStale", () => {
  const pinAt = (at: LatLon, taken?: PricingDistance): Pin => ({
    ...newPin(at.lat, at.lon, "orig", "blue"),
    pricingDistance: taken,
  });

  it("is not stale when no reading has been taken", () => {
    expect(isPricingDistanceStale(pinAt(STUDY))).toBe(false);
  });

  it("is not stale where the pin has not moved", () => {
    expect(isPricingDistanceStale(pinAt(STUDY, distance()))).toBe(false);
  });

  it("ignores a nudge too small to change the printed tenth of a mile", () => {
    // ~22 m north, well inside the threshold.
    const nudged = { lat: STUDY.lat + 0.0002, lon: STUDY.lon };
    expect(straightLineMetres(STUDY, nudged)).toBeLessThan(STALE_AFTER_METRES);
    expect(isPricingDistanceStale(pinAt(nudged, distance()))).toBe(false);
  });

  it("is stale once the pin has been dragged clear of where it was measured", () => {
    // ~330 m north — a drag to the next junction.
    const moved = { lat: STUDY.lat + 0.003, lon: STUDY.lon };
    expect(isPricingDistanceStale(pinAt(moved, distance()))).toBe(true);
  });
});

describe("measurePricingDistance", () => {
  /** OSRM answering with a driven distance, in metres. */
  const osrmReturns = (metres: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ routes: [{ distance: metres }] }) })),
    );

  it("reports the drive when the router answers", async () => {
    osrmReturns(40 * METRES_PER_MILE);
    const measured = await measurePricingDistance(STUDY, {
      name: "41-Northeast - Hartford, CT",
      lat: HARTFORD.lat,
      lon: HARTFORD.lon,
    });
    expect(measured.by).toBe("road");
    expect(measured.miles).toBeCloseTo(40, 6);
    expect(measured.refName).toBe("41-Northeast - Hartford, CT");
    expect(measured.refAt).toEqual(HARTFORD);
  });

  it("asks the router for the length alone, not the line", async () => {
    // Typed with the one argument it is called with, so `calls[0][0]` below is
    // a URL rather than an index into an empty tuple.
    const fetchMock = vi.fn(async (url: string) => {
      void url;
      return { ok: true, json: async () => ({ routes: [{ distance: 1000 }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(fetchMock.mock.calls[0][0]).toContain("overview=false");
  });

  it("falls back to the straight line, and says so, when the router will not answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.by).toBe("line");
    expect(measured.miles).toBeCloseTo(straightLineMiles(STUDY, HARTFORD), 6);
  });

  it("falls back rather than throwing when the network is down", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.by).toBe("line");
  });

  it("falls back when the router answers with no route at all", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ routes: [] }) })));
    expect((await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD })).by).toBe(
      "line",
    );
  });

  it("names an unnamed point rather than showing a blank", async () => {
    osrmReturns(1609.344);
    const measured = await measurePricingDistance(STUDY, { name: "  ", ...HARTFORD });
    expect(measured.refName).toBe("Pricing map point");
  });

  it("records where the pin stood, so the reading can go stale with it", async () => {
    osrmReturns(1609.344);
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.pinAt).toEqual({ lat: STUDY.lat, lon: STUDY.lon });
  });

  // The app re-measures any reading its pin has moved out from under, so a
  // fresh reading that still counted as stale would ask again forever. This is
  // what stops that: the answer is stamped with the position it was asked
  // about, which is where the pin is.
  it("settles — a reading taken from where the pin now stands is not stale", async () => {
    osrmReturns(60 * METRES_PER_MILE);
    const dragged: LatLon = { lat: 41.9, lon: -73.5 };
    const retaken = await measurePricingDistance(dragged, { name: "Hartford", ...HARTFORD });

    expect(isPricingDistanceStale({ ...dragged, pricingDistance: retaken })).toBe(false);
  });

  it("stays stale when the pin moved on again while the router was answering", async () => {
    osrmReturns(60 * METRES_PER_MILE);
    const askedAbout: LatLon = { lat: 41.9, lon: -73.5 };
    const retaken = await measurePricingDistance(askedAbout, { name: "Hartford", ...HARTFORD });

    // The pin kept going — ~1.1 km further north — so the answer that just
    // landed is already behind it, and the watch takes it again.
    const nowAt = { lat: 41.91, lon: -73.5 };
    expect(isPricingDistanceStale({ ...nowAt, pricingDistance: retaken })).toBe(true);
  });
});

describe("formatStepDistance", () => {
  it("gives feet under a tenth of a mile, where the card would give up", () => {
    // The two steps in the Google Earth capture this list is checked against.
    expect(formatStepDistance(138 / 5280)).toBe("138 ft");
    expect(formatStepDistance(279 / 5280)).toBe("279 ft");
    // What formatMiles would have said about both of them.
    expect(formatMiles(138 / 5280)).toBe("<0.1 mi");
  });

  it("hands over to miles at a tenth, and reads the same as the total there", () => {
    expect(formatStepDistance(0.4)).toBe("0.4 mi");
    expect(formatStepDistance(0.4)).toBe(formatMiles(0.4));
    expect(formatStepDistance(126.4)).toBe("126 mi");
  });

  it("says nothing rather than something wrong about a distance it has not got", () => {
    expect(formatStepDistance(Number.NaN)).toBe("— mi");
    expect(formatStepDistance(-1)).toBe("— mi");
  });

  it("prints a zero-length step as zero feet, not as a blank", () => {
    expect(formatStepDistance(0)).toBe("0 ft");
  });
});

describe("describeStep", () => {
  /** A step as OSRM sends it, in the parts the app reads. */
  const osrm = (
    type: string,
    modifier?: string,
    over: { name?: string; ref?: string; distance?: number; exit?: number; bearing?: number } = {},
  ) => ({
    distance: over.distance ?? 0,
    name: over.name ?? "S Wilmington St",
    ref: over.ref ?? "",
    maneuver: {
      type,
      ...(modifier === undefined ? {} : { modifier }),
      ...(over.exit === undefined ? {} : { exit: over.exit }),
      ...(over.bearing === undefined ? {} : { bearing_after: over.bearing }),
    },
  });

  it("keeps the road out of the sentence, so the panel can set it in bold", () => {
    const step = describeStep(osrm("turn", "left"));
    expect(step.maneuver).toBe("Turn left onto");
    expect(step.road).toBe("S Wilmington St");
    expect(stepText(step)).toBe("Turn left onto S Wilmington St");
  });

  it("drops the connector rather than trailing an 'onto' at a road with no name", () => {
    const step = describeStep(osrm("turn", "left", { name: "" }));
    expect(step.maneuver).toBe("Turn left");
    expect(step.road).toBe("");
    expect(stepText(step)).toBe("Turn left");
  });

  it("falls back to a road's number when that is all it has", () => {
    expect(describeStep(osrm("merge", "slight right", { name: "", ref: "US 401" })).road).toBe(
      "US 401",
    );
  });

  it("prefers the street name over the route number that also runs down it", () => {
    expect(describeStep(osrm("turn", "left", { ref: "US 401" })).road).toBe("S Wilmington St");
  });

  it("heads off on a compass point, the way the first step of a route reads", () => {
    // Due east, and a shade off it — a bearing stays east until it is nearer
    // the next point of the compass than to this one, at 112.5°.
    expect(describeStep(osrm("depart", undefined, { bearing: 90 })).maneuver).toBe(
      "Head east on",
    );
    expect(describeStep(osrm("depart", undefined, { bearing: 112 })).maneuver).toBe(
      "Head east on",
    );
    expect(describeStep(osrm("depart", undefined, { bearing: 130 })).maneuver).toBe(
      "Head southeast on",
    );
    // Wrapping the long way round the compass still names north.
    expect(describeStep(osrm("depart", undefined, { bearing: 359 })).maneuver).toBe(
      "Head north on",
    );
  });

  it("reads the same modifier differently at a junction, a fork and a slip road", () => {
    expect(describeStep(osrm("turn", "left")).maneuver).toBe("Turn left onto");
    expect(describeStep(osrm("end of road", "left")).maneuver).toBe("Turn left onto");
    expect(describeStep(osrm("fork", "slight left")).maneuver).toBe("Keep slightly left onto");
    expect(describeStep(osrm("on ramp", "right")).maneuver).toBe("Take the ramp right onto");
    expect(describeStep(osrm("off ramp", "right")).maneuver).toBe("Take the exit right onto");
    expect(describeStep(osrm("merge", "slight right")).maneuver).toBe("Merge onto");
    expect(describeStep(osrm("new name")).maneuver).toBe("Continue onto");
  });

  it("counts a roundabout's exit out in words", () => {
    expect(describeStep(osrm("roundabout", "right", { exit: 1 })).maneuver).toBe(
      "At the roundabout, take the 1st exit onto",
    );
    expect(describeStep(osrm("rotary", "right", { exit: 3 })).maneuver).toBe(
      "At the roundabout, take the 3rd exit onto",
    );
    // The teens are the exception every ordinal helper is written for.
    expect(describeStep(osrm("roundabout", "right", { exit: 11 })).maneuver).toBe(
      "At the roundabout, take the 11th exit onto",
    );
    // A roundabout OSRM cannot count the exits of still has to say something.
    expect(describeStep(osrm("roundabout", "right")).maneuver).toBe(
      "At the roundabout, continue onto",
    );
  });

  it("draws a roundabout as itself rather than as whichever way it turns", () => {
    expect(describeStep(osrm("roundabout", "right", { exit: 2 })).turn).toBe("roundabout");
    expect(describeStep(osrm("roundabout turn", "left")).turn).toBe("roundabout");
  });

  it("speaks the destination's road itself, so nothing is bolded as a road to drive", () => {
    const step = describeStep(osrm("arrive", "left"));
    expect(step.maneuver).toBe("Arrive on S Wilmington St, on the left");
    expect(step.road).toBe("");
    expect(step.turn).toBe("arrive");
  });

  it("arrives somewhere even when the router will not name the street", () => {
    expect(describeStep(osrm("arrive", undefined, { name: "" })).maneuver).toBe(
      "Arrive at the destination",
    );
  });

  it("turns a U-turn back the way it came, at a junction or mid-road", () => {
    expect(describeStep(osrm("turn", "uturn")).maneuver).toBe("Make a U-turn onto");
    expect(describeStep(osrm("continue", "uturn")).maneuver).toBe("Make a U-turn onto");
    expect(describeStep(osrm("turn", "uturn")).turn).toBe("uturn");
  });

  it("tells a driver to continue through a junction it has no words for", () => {
    // `notification` is a real OSRM type this app has no sentence for, and an
    // invented one stands for whatever the router adds next.
    expect(describeStep(osrm("notification", "straight")).maneuver).toBe("Continue onto");
    expect(describeStep(osrm("teleport", "sideways")).maneuver).toBe("Continue onto");
    expect(describeStep(osrm("teleport", "sideways")).turn).toBe("straight");
  });

  it("carries the step's own length, in miles", () => {
    expect(describeStep(osrm("turn", "left", { distance: METRES_PER_MILE })).miles).toBeCloseTo(
      1,
      6,
    );
    // A step OSRM sends no distance for is zero long, never NaN long.
    expect(describeStep({ maneuver: { type: "turn", modifier: "left" } }).miles).toBe(0);
  });
});

describe("measurePricingDistance — the route it brings back", () => {
  /** OSRM answering with a drive and the turns that make it up. */
  const osrmDrives = (metres: number, steps: unknown[]) => {
    const fetchMock = vi.fn(async (url: string) => {
      void url;
      return {
        ok: true,
        json: async () => ({ routes: [{ distance: metres, legs: [{ steps }] }] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  /** The two-turn walk in the Google Earth capture, as OSRM would put it. */
  const RALEIGH_STEPS = [
    {
      distance: 42.1,
      name: "New Bern Pl",
      maneuver: { type: "depart", bearing_after: 92 },
    },
    {
      distance: 85.0,
      name: "S Wilmington St",
      maneuver: { type: "turn", modifier: "left" },
    },
    { distance: 0, name: "S Wilmington St", maneuver: { type: "arrive", modifier: "right" } },
  ];

  it("asks for the turns on the same request as the mileage", async () => {
    const fetchMock = osrmDrives(127.1, RALEIGH_STEPS);
    await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    // One request, carrying both halves of the question — and still not the
    // route's own geometry, which nothing here draws.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("steps=true");
    expect(fetchMock.mock.calls[0][0]).toContain("overview=false");
  });

  it("brings the turns back in the words the panel shows", async () => {
    osrmDrives(127.1, RALEIGH_STEPS);
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.steps?.map(stepText)).toEqual([
      "Head east on New Bern Pl",
      "Turn left onto S Wilmington St",
      "Arrive on S Wilmington St, on the right",
    ]);
  });

  it("has no turns to bring back when it fell to the straight line", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.by).toBe("line");
    expect(measured.steps).toEqual([]);
  });

  it("keeps the mileage when the router sends a route it did not break down", async () => {
    // A distance is still an answer, and the one the card is about.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ routes: [{ distance: 40 * METRES_PER_MILE }] }),
      })),
    );
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(measured.by).toBe("road");
    expect(measured.miles).toBeCloseTo(40, 6);
    expect(measured.steps).toEqual([]);
  });

  it("remembers which pin the far end was, so a drag of that pin is noticed", async () => {
    osrmDrives(127.1, RALEIGH_STEPS);
    const measured = await measurePricingDistance(STUDY, {
      name: "TMC-002",
      lat: HARTFORD.lat,
      lon: HARTFORD.lon,
      pinId: "pin-42",
    });
    expect(measured.refPinId).toBe("pin-42");
  });

  it("carries no pin id at all when the far end is a hub, which cannot move", async () => {
    osrmDrives(127.1, RALEIGH_STEPS);
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect("refPinId" in measured).toBe(false);
  });
});

describe("measurePricingDistance — which way round it drives", () => {
  /** The router, with the URL it was called with kept for inspection. */
  const osrmWatching = () => {
    const fetchMock = vi.fn(async (url: string) => {
      void url;
      return {
        ok: true,
        json: async () => ({
          routes: [{ distance: 1609.344, legs: [{ steps: [] }] }],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  /** OSRM takes coordinates as lon,lat pairs separated by a semicolon. */
  const pair = (at: LatLon) => `${at.lon},${at.lat}`;

  it("puts the pin first when the drive was asked for out of the pin", async () => {
    const fetchMock = osrmWatching();
    const measured = await measurePricingDistance(
      STUDY,
      { name: "Hartford", ...HARTFORD },
      "pin-to-ref",
    );
    expect(fetchMock.mock.calls[0][0]).toContain(`${pair(STUDY)};${pair(HARTFORD)}`);
    expect(measured.run).toBe("pin-to-ref");
  });

  it("puts the hub first when the drive was asked for out of the hub", async () => {
    const fetchMock = osrmWatching();
    const measured = await measurePricingDistance(
      STUDY,
      { name: "Hartford", ...HARTFORD },
      "ref-to-pin",
    );
    // The whole point of the flag: a route home is not a route out reversed,
    // so the router is asked the question that was actually put to it.
    expect(fetchMock.mock.calls[0][0]).toContain(`${pair(HARTFORD)};${pair(STUDY)}`);
    expect(measured.run).toBe("ref-to-pin");
  });

  it("drives out of the pin unless told otherwise", async () => {
    const fetchMock = osrmWatching();
    const measured = await measurePricingDistance(STUDY, { name: "Hartford", ...HARTFORD });
    expect(fetchMock.mock.calls[0][0]).toContain(`${pair(STUDY)};${pair(HARTFORD)}`);
    expect(measured.run).toBe("pin-to-ref");
  });

  it("still records where the *pin* stood, whichever end the drive started at", async () => {
    osrmWatching();
    const measured = await measurePricingDistance(
      STUDY,
      { name: "Hartford", ...HARTFORD },
      "ref-to-pin",
    );
    // pinAt is about the pin, not about the journey — it is what the staleness
    // check compares against, and the pin is the only end that can drift.
    expect(measured.pinAt).toEqual({ lat: STUDY.lat, lon: STUDY.lon });
    expect(isPricingDistanceStale({ ...STUDY, pricingDistance: measured })).toBe(false);
  });

  it("gives the same straight line either way, when there is no drive to be had", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const out = await measurePricingDistance(STUDY, { name: "H", ...HARTFORD }, "pin-to-ref");
    const back = await measurePricingDistance(STUDY, { name: "H", ...HARTFORD }, "ref-to-pin");
    expect(out.miles).toBeCloseTo(back.miles, 9);
    expect(back.run).toBe("ref-to-pin");
  });
});
