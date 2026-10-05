/**
 * The square the polygon tool's "Draw a square" puts down — DEV-381.
 *
 * 30 m a side by default, centred on the click, sides running north–south and
 * east–west, and measured on the ground: the same 30 m wherever on the map it
 * is put, since the zoom never enters into it.
 */
import { describe, expect, it } from "vitest";
import { distanceMetres } from "../src/ruler";
import { studyAreaRing } from "../src/studyArea";
import { SQUARE_SIDE_M, squareRing } from "../src/squareTool";
import type { LatLon } from "../src/types";

const NEWNAN: LatLon = { lat: 33.3807, lon: -84.7997 };

/** Each side's length on the ground, in ring order. */
const sides = (ring: LatLon[]): number[] =>
  ring.map((corner, index) => distanceMetres(corner, ring[(index + 1) % ring.length]));

describe("squareRing", () => {
  it("is 30 m a side unless told otherwise", () => {
    expect(SQUARE_SIDE_M).toBe(30);
    const ring = squareRing(NEWNAN);

    expect(ring).toHaveLength(4);
    for (const side of sides(ring)) expect(side).toBeCloseTo(30, 1);
  });

  it("is centred on the point it is given", () => {
    const ring = squareRing(NEWNAN);
    const lat = ring.reduce((sum, corner) => sum + corner.lat, 0) / ring.length;
    const lon = ring.reduce((sum, corner) => sum + corner.lon, 0) / ring.length;

    expect(lat).toBeCloseTo(NEWNAN.lat, 12);
    expect(lon).toBeCloseTo(NEWNAN.lon, 12);
    // Every corner the same way from the centre: half a diagonal, 15√2 m.
    for (const corner of ring) expect(distanceMetres(NEWNAN, corner)).toBeCloseTo(15 * Math.SQRT2, 1);
  });

  it("runs its sides north–south and east–west", () => {
    const [ne, nw, sw, se] = squareRing(NEWNAN);

    // North edge and south edge each at one latitude, east and west edges each
    // at one longitude.
    expect(ne.lat).toBe(nw.lat);
    expect(sw.lat).toBe(se.lat);
    expect(nw.lon).toBe(sw.lon);
    expect(ne.lon).toBe(se.lon);
    // And the corners where their names say.
    expect(ne.lat).toBeGreaterThan(NEWNAN.lat);
    expect(ne.lon).toBeGreaterThan(NEWNAN.lon);
    expect(sw.lat).toBeLessThan(NEWNAN.lat);
    expect(sw.lon).toBeLessThan(NEWNAN.lon);
  });

  // Degrees of longitude shrink towards the poles, so a square drawn in
  // degrees would be narrower in Maine than in Florida. Metres are metres.
  it("is the same size on the ground wherever it is put", () => {
    for (const centre of [
      { lat: 25.76, lon: -80.19 },
      { lat: 40.71, lon: -74.0 },
      { lat: 47.6, lon: -122.33 },
      { lat: -33.87, lon: 151.21 },
    ]) {
      for (const side of sides(squareRing(centre))) expect(side).toBeCloseTo(30, 1);
    }
  });

  it("takes another size when handed one", () => {
    for (const side of sides(squareRing(NEWNAN, 50))) expect(side).toBeCloseTo(50, 1);
  });

  // A square put down by hand on a TMC pin sits exactly on that pin's own
  // 30 m study area, rather than nearly on it.
  it("matches a pin's study-area square of the same size, corner for corner", () => {
    expect(squareRing(NEWNAN)).toEqual(studyAreaRing(NEWNAN, 30));
  });
});
