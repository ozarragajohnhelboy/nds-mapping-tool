import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatMiles,
  isPricingDistanceStale,
  measurePricingDistance,
  METRES_PER_MILE,
  pricingDistanceText,
  STALE_AFTER_METRES,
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
  from: STUDY,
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
    expect(measured.from).toEqual({ lat: STUDY.lat, lon: STUDY.lon });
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
