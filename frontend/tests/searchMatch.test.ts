/**
 * Reading what was typed into the map's search box — DEV-394: coordinates,
 * intersections, and which of the geocoder's answers is the closest match.
 */
import { describe, expect, it } from "vitest";
import {
  closestMatch,
  hitName,
  isJunction,
  looksLikeIntersection,
  parseCoordinates,
} from "../src/searchMatch";
import type { GeocodeHit } from "../src/searchMatch";

const RALEIGH = { lat: 35.7796, lon: -78.6382 };

const hit = (
  address: string,
  lat: number,
  lon: number,
  extra: Partial<GeocodeHit> = {},
): GeocodeHit => ({ at: { lat, lon }, address, types: ["street_address"], partial: false, ...extra });

describe("parseCoordinates", () => {
  it("reads latitude and longitude apart by a comma", () => {
    expect(parseCoordinates("35.7796, -78.6382")).toEqual({
      kind: "coordinates",
      at: RALEIGH,
      text: "35.7796, -78.6382",
    });
  });

  it("reads them apart by a space, or a comma with no space", () => {
    expect(parseCoordinates("35.7796 -78.6382")).toMatchObject({ kind: "coordinates", at: RALEIGH });
    expect(parseCoordinates("35.7796,-78.6382")).toMatchObject({ kind: "coordinates", at: RALEIGH });
    expect(parseCoordinates("  35.7796 ,  -78.6382  ")).toMatchObject({ kind: "coordinates", at: RALEIGH });
  });

  it("writes the pair back the same way however it was typed", () => {
    expect(parseCoordinates("35.7796 -78.6382")).toMatchObject({ text: "35.7796, -78.6382" });
    expect(parseCoordinates("+35.7796°, -78.6382°")).toMatchObject({ text: "35.7796, -78.6382" });
  });

  it("takes whole degrees and the edges of the globe", () => {
    expect(parseCoordinates("35 -78")).toMatchObject({ at: { lat: 35, lon: -78 } });
    expect(parseCoordinates("90, 180")).toMatchObject({ kind: "coordinates", at: { lat: 90, lon: 180 } });
    expect(parseCoordinates("-90, -180")).toMatchObject({ kind: "coordinates" });
  });

  it("calls a pair outside the globe out of range, never a point", () => {
    expect(parseCoordinates("95.5, -78.6")).toEqual({ kind: "out-of-range" });
    expect(parseCoordinates("-90.01, 0")).toEqual({ kind: "out-of-range" });
    expect(parseCoordinates("35.7, -181")).toEqual({ kind: "out-of-range" });
    expect(parseCoordinates("35.7, 180.5")).toEqual({ kind: "out-of-range" });
  });

  it("leaves addresses, single numbers and run-together pairs alone", () => {
    expect(parseCoordinates("620 Main St")).toBeNull();
    expect(parseCoordinates("Main St & Oak Ave, Raleigh, NC")).toBeNull();
    expect(parseCoordinates("27601")).toBeNull();
    expect(parseCoordinates("35.7796-78.6382")).toBeNull();
    expect(parseCoordinates("35.7796, -78.6382, 120")).toBeNull();
    expect(parseCoordinates("")).toBeNull();
  });
});

describe("looksLikeIntersection", () => {
  it.each([
    "Main St & Oak Ave, Raleigh, NC",
    "Main St&Oak Ave",
    "Main St and Oak Ave",
    "Main St at Oak Ave",
    "Main St @ Oak Ave",
    "Main St / Oak Ave",
  ])("sees two streets meeting in %j", (typed) => {
    expect(looksLikeIntersection(typed)).toBe(true);
  });

  it.each(["620 Main St, Raleigh, NC", "Rand Ave", "Atlantic Ave", "Oakland"])(
    "sees one place in %j",
    (typed) => {
      expect(looksLikeIntersection(typed)).toBe(false);
    },
  );
});

describe("closestMatch", () => {
  it("takes the answer nearest the middle of the map's view", () => {
    const springfield = hit("Main St & Oak Ave, Springfield, IL, USA", 39.8, -89.65);
    const raleigh = hit("Main St & Oak Ave, Raleigh, NC, USA", 35.78, -78.64);

    expect(closestMatch([springfield, raleigh], RALEIGH)).toBe(raleigh);
    expect(closestMatch([raleigh, springfield], { lat: 39.7, lon: -89.6 })).toBe(springfield);
  });

  it("prefers an answer that matched the whole search over a nearer partial one", () => {
    const near = hit("Raleigh, NC, USA", 35.78, -78.64, { types: ["locality"], partial: true });
    const whole = hit("620 Main St, Durham, NC, USA", 35.99, -78.9);

    expect(closestMatch([near, whole], RALEIGH)).toBe(whole);
  });

  it("settles for a partial answer when that is all there is", () => {
    const near = hit("Raleigh, NC, USA", 35.78, -78.64, { partial: true });

    expect(closestMatch([near], RALEIGH)).toBe(near);
  });

  it("keeps Google's order with no view to measure from", () => {
    const first = hit("A", 39.8, -89.65);
    const second = hit("B", 35.78, -78.64);

    expect(closestMatch([first, second], null)).toBe(first);
  });

  it("finds nothing in no answers", () => {
    expect(closestMatch([], RALEIGH)).toBeNull();
    expect(closestMatch([], null)).toBeNull();
  });
});

describe("isJunction and hitName", () => {
  it("knows a junction by Google's type", () => {
    expect(isJunction(hit("Main St & Oak Ave", 0, 0, { types: ["intersection"] }))).toBe(true);
    expect(isJunction(hit("Main St", 0, 0, { types: ["route"] }))).toBe(false);
  });

  it("names a result by the first part of its address", () => {
    expect(hitName(hit("Main St & Oak Ave, Raleigh, NC 27601, USA", 0, 0))).toBe("Main St & Oak Ave");
    expect(hitName(hit("Raleigh, NC, USA", 0, 0))).toBe("Raleigh");
    expect(hitName(hit("", 0, 0))).toBe("");
  });
});
