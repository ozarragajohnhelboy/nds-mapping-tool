/**
 * The study area a TMC pin carries — see src/studyArea.ts.
 *
 * Two things are checked here. The square is placed by the v3 macro's
 * arithmetic: handed the macro's own size, its corners are compared against
 * the numbers the macro's generateCoords() wrote for a real pin, taken from
 * the golden file the app carried while it still generated the squares at
 * export (git history: "Fix polygon on export", July 2026) — so the only
 * thing that differs from an older export's box is the size asked for. And
 * the settling — what happens to a square when its pin is moved, retyped or
 * removed — is checked edit by edit, since that is what every commit runs.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_DOC, type MapDoc } from "../src/history";
import { isStudyArea, newStudyArea, settleStudyAreas, studyAreaOf, studyAreaRing } from "../src/studyArea";
import { newPin, newPolygon, POLYGON_NAME, retypePin } from "../src/types";
import type { LatLon, MapPolygon, Pin } from "../src/types";

/** The side the app draws: 30 m by 30 m. */
const SIDE = 30;

/** The macro put its corners 50 m from the pin, which is a square this long a
 *  side — what studyAreaRing has to be handed to reproduce its box. */
const MACRO_SIDE = 50 * Math.SQRT2;

/** The macro's TMC-001 from the July 2026 golden file, and the square it wrote. */
const MACRO_PIN: LatLon = { lat: 40.60818468184412, lon: -73.92072885478497 };
const MACRO_SQUARE: LatLon[] = [
  { lon: -73.92031003592828, lat: 40.60850264004713 },
  { lon: -73.92114767364166, lat: 40.60850264004713 },
  { lon: -73.92114767364166, lat: 40.607866723641116 },
  { lon: -73.92031003592828, lat: 40.607866723641116 },
];

const pin = (id: string, lat = 40.6, lon = -73.9, type: Pin["type"] = "TMC"): Pin => ({
  ...newPin(lat, lon, id, "purple"),
  id,
  type,
});

const docWith = (pins: Pin[], polygons: MapPolygon[]): MapDoc => ({ ...EMPTY_DOC, pins, polygons });

describe("the square", () => {
  it("is placed by the macro's arithmetic: handed the macro's size, it lands on generateCoords()'s corners", () => {
    const ring = studyAreaRing(MACRO_PIN, MACRO_SIDE);
    expect(ring).toHaveLength(4);
    ring.forEach((corner, i) => {
      // The macro ran in V8 and the golden was written by the Python port;
      // the two agree to the last ULP or so, and so must this.
      expect(corner.lat).toBeCloseTo(MACRO_SQUARE[i].lat, 10);
      expect(corner.lon).toBeCloseTo(MACRO_SQUARE[i].lon, 10);
    });
  });

  it("is 30 m by 30 m: each corner 15 m from the pin north-south and east-west", () => {
    const ring = studyAreaRing({ lat: 0, lon: 0 }, SIDE);
    // On the equator a degree is the same length either way, so the offsets
    // can be read straight off in metres.
    const metresPerDegree = (6_371_000 * Math.PI) / 180;
    for (const corner of ring) {
      expect(Math.abs(corner.lat) * metresPerDegree).toBeCloseTo(SIDE / 2, 6);
      expect(Math.abs(corner.lon) * metresPerDegree).toBeCloseTo(SIDE / 2, 6);
    }
    expect((ring[0].lon - ring[1].lon) * metresPerDegree).toBeCloseTo(SIDE, 6);
    expect((ring[0].lat - ring[3].lat) * metresPerDegree).toBeCloseTo(SIDE, 6);
  });

  it("stays 30 m wide away from the equator, where a degree of longitude is shorter", () => {
    const ring = studyAreaRing({ lat: 60, lon: 10 }, SIDE);
    const metresPerDegree = (6_371_000 * Math.PI) / 180;
    // At 60° north a degree of longitude is half a degree of latitude's
    // length, so the square has to be twice as wide in degrees to be square
    // on the ground.
    const widthDegrees = ring[0].lon - ring[1].lon;
    const heightDegrees = ring[0].lat - ring[3].lat;
    expect(widthDegrees * metresPerDegree * Math.cos(Math.PI / 3)).toBeCloseTo(SIDE, 6);
    expect(heightDegrees * metresPerDegree).toBeCloseTo(SIDE, 6);
  });

  it("is axis-aligned and centred on the pin", () => {
    const ring = studyAreaRing(MACRO_PIN, SIDE);
    expect(new Set(ring.map((c) => c.lat)).size).toBe(2);
    expect(new Set(ring.map((c) => c.lon)).size).toBe(2);
    const lats = ring.map((c) => c.lat);
    const lons = ring.map((c) => c.lon);
    expect((Math.max(...lats) + Math.min(...lats)) / 2).toBeCloseTo(MACRO_PIN.lat, 12);
    expect((Math.max(...lons) + Math.min(...lons)) / 2).toBeCloseTo(MACRO_PIN.lon, 12);
  });

  it("is open — the map keeps the closure implicit, and the export closes it", () => {
    const ring = studyAreaRing(MACRO_PIN, SIDE);
    expect(ring[0]).not.toEqual(ring[ring.length - 1]);
  });

  it("is made under the polygon default name, linked to its pin, with the id it is handed", () => {
    const square = newStudyArea(pin("p1"), SIDE, "square-1");
    expect(square.id).toBe("square-1");
    expect(square.pinId).toBe("p1");
    expect(square.name).toBe(POLYGON_NAME);
    expect(isStudyArea(square)).toBe(true);
    expect(isStudyArea(newPolygon(square.ring, "drawn"))).toBe(false);
    // Left to draw its own id, it still draws one.
    expect(newStudyArea(pin("p1"), SIDE).id).not.toBe("");
  });

  it("is found by the pin it belongs to", () => {
    const square = newStudyArea(pin("p1"), SIDE);
    const drawn = newPolygon(square.ring, "drawn");
    expect(studyAreaOf([drawn, square], "p1")).toBe(square);
    expect(studyAreaOf([drawn], "p1")).toBeUndefined();
  });
});

describe("settling the squares after an edit", () => {
  it("moves a square by the offset its pin moved, shape and size intact", () => {
    const before = pin("p1", 40.6, -73.9);
    const square = newStudyArea(before, SIDE);
    // Resized by hand: an odd shape that must travel as it is.
    const resized: MapPolygon = {
      ...square,
      ring: [...square.ring, { lat: 40.6, lon: -73.89 }],
    };
    const from = docWith([before], [resized]);
    const to = docWith([{ ...before, lat: 40.61, lon: -73.88 }], [resized]);

    const settled = settleStudyAreas(from, to);
    const moved = settled.polygons[0];
    expect(moved.ring).toHaveLength(5);
    moved.ring.forEach((corner, i) => {
      expect(corner.lat).toBeCloseTo(resized.ring[i].lat + 0.01, 12);
      expect(corner.lon).toBeCloseTo(resized.ring[i].lon + 0.02, 12);
    });
    expect(moved.pinId).toBe("p1");
    expect(moved.id).toBe(square.id);
  });

  it("takes the square away when its pin is retyped to ATR, OTHER or unassigned", () => {
    for (const type of ["ATR", "OTHER", "SOURCE"] as const) {
      const before = pin("p1");
      const square = newStudyArea(before, SIDE);
      const drawn = newPolygon(square.ring, "drawn");
      const from = docWith([before], [square, drawn]);
      const to = docWith([retypePin(before, type, "purple")], [square, drawn]);
      expect(settleStudyAreas(from, to).polygons).toEqual([drawn]);
    }
  });

  it("takes the square away when its pin is deleted", () => {
    const before = pin("p1");
    const other = pin("p2", 41, -74);
    const square = newStudyArea(before, SIDE);
    const otherSquare = newStudyArea(other, SIDE);
    const from = docWith([before, other], [square, otherSquare]);
    const to = docWith([other], [square, otherSquare]);
    expect(settleStudyAreas(from, to).polygons).toEqual([otherSquare]);
  });

  it("leaves a square alone whose pin was already gone before the edit", () => {
    // Restored without its pin, say. The edit did not delete the pin, so it
    // does not delete the square either.
    const orphan = newStudyArea(pin("p-gone"), SIDE);
    const bystander = pin("p2");
    const from = docWith([], [orphan]);
    const to = docWith([bystander], [orphan]);
    expect(settleStudyAreas(from, to).polygons).toEqual([orphan]);
  });

  it("does not move a square made in the same edit as its pin", () => {
    const made = pin("p1");
    const square = newStudyArea(made, SIDE);
    const from = docWith([], []);
    const to = docWith([made], [square]);
    expect(settleStudyAreas(from, to)).toBe(to);
  });

  it("never touches an area drawn by hand or uploaded, whatever the pins do", () => {
    const before = pin("p1");
    const drawn = newPolygon(studyAreaRing(before, SIDE), "Site boundary");
    const from = docWith([before], [drawn]);
    const to = docWith([{ ...retypePin(before, "ATR", "purple"), lat: 41 }], [drawn]);
    expect(settleStudyAreas(from, to)).toBe(to);
  });

  it("hands the edit's own document back when there is nothing to settle", () => {
    const before = pin("p1");
    const square = newStudyArea(before, SIDE);
    const from = docWith([before], [square]);
    // The same pins, untouched — a rename of a path, say.
    const to: MapDoc = { ...from, region: "NOCAL" };
    expect(settleStudyAreas(from, to)).toBe(to);
    // And an edit that changed nothing at all.
    expect(settleStudyAreas(from, from)).toBe(from);
    // And a pin edited in some way that is not a move or a retype.
    const renamed = docWith([{ ...before, label: "Main" }], [square]);
    expect(settleStudyAreas(from, renamed)).toBe(renamed);
  });
});
