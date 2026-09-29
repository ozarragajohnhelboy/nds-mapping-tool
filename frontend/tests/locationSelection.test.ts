/**
 * What the location picker's Range boxes and rows say — DEV-368.
 *
 * LocationSelectionModal is only a picture of these: a box keeps only what
 * rangeBoxText lets it (DEV-383), a range is applied the moment checkRange
 * calls it valid, and each row reads what locationOption or routeOption made
 * of it. The modal's own tests are
 * locationSelectionModal.test.tsx; the import around it is
 * locationSelectionApp.test.tsx.
 */
import { describe, expect, it } from "vitest";
import {
  checkRange,
  locationOption,
  rangeBoxText,
  rangeSelection,
  routeOption,
  tickedRange,
} from "../src/locationSelection";
import type { CsvRow } from "../src/types";

const row = (overrides: Partial<CsvRow> = {}): CsvRow => ({
  street: "Main St & Oak Ave",
  city: "Austin",
  state: "TX",
  address: "Main St & Oak Ave, Austin, TX",
  customId: "",
  lat: null,
  lon: null,
  ...overrides,
});

describe("checkRange", () => {
  it("accepts a whole-number range inside the file, both ends included", () => {
    expect(checkRange("11", "20", 40)).toEqual({ kind: "valid", first: 11, last: 20 });
  });

  it("accepts a range of one location, and the whole file", () => {
    expect(checkRange("7", "7", 40)).toEqual({ kind: "valid", first: 7, last: 7 });
    expect(checkRange("1", "40", 40)).toEqual({ kind: "valid", first: 1, last: 40 });
  });

  it("reads past spaces and leading zeros", () => {
    expect(checkRange(" 011 ", "20 ", 40)).toEqual({ kind: "valid", first: 11, last: 20 });
  });

  /** Half a range is nothing to apply yet — and nothing to complain about. */
  it("calls a range with an empty box incomplete", () => {
    expect(checkRange("", "", 40)).toEqual({ kind: "incomplete" });
    expect(checkRange("11", "", 40)).toEqual({ kind: "incomplete" });
    expect(checkRange("", "20", 40)).toEqual({ kind: "incomplete" });
    expect(checkRange("  ", "20", 40)).toEqual({ kind: "incomplete" });
  });

  it.each(["1.5", "abc", "-3", "+4", "1e2", "1 2"])("turns away %j as not a whole number", (text) => {
    expect(checkRange(text, "20", 40)).toEqual({
      kind: "invalid",
      message: "Use whole numbers from 1 to 40.",
      boxes: ["from"],
    });
  });

  /** Said as soon as it is typed, not once the other box is filled in too. */
  it("says a box is wrong while the other is still empty", () => {
    expect(checkRange("", "x", 40)).toMatchObject({ kind: "invalid", boxes: ["to"] });
    expect(checkRange("0", "", 40)).toMatchObject({ kind: "invalid", boxes: ["from"] });
  });

  it("turns away numbers outside the file, naming how many locations there are", () => {
    expect(checkRange("0", "20", 40)).toEqual({
      kind: "invalid",
      message: "There are 40 locations — use numbers from 1 to 40.",
      boxes: ["from"],
    });
    expect(checkRange("11", "41", 40)).toMatchObject({ kind: "invalid", boxes: ["to"] });
    expect(checkRange("50", "60", 40)).toMatchObject({ kind: "invalid", boxes: ["from", "to"] });
    expect(checkRange("2", "2", 1)).toMatchObject({
      message: "There is only 1 location — use 1 to 1.",
    });
  });

  it("turns away a start after the end", () => {
    expect(checkRange("20", "11", 40)).toEqual({
      kind: "invalid",
      message: "The start number must be less than or equal to the end number.",
      boxes: ["from", "to"],
    });
  });
});

describe("rangeBoxText — DEV-383", () => {
  it("keeps a location number, 1 to the last", () => {
    expect(rangeBoxText("1", 8)).toBe("1");
    expect(rangeBoxText("5", 8)).toBe("5");
    expect(rangeBoxText("8", 8)).toBe("8");
    expect(rangeBoxText("40", 40)).toBe("40");
  });

  it("keeps an emptied box empty", () => {
    expect(rangeBoxText("", 8)).toBe("");
    expect(rangeBoxText("   ", 8)).toBe("");
  });

  it("writes a number plainly, past spaces and leading zeros", () => {
    expect(rangeBoxText(" 05 ", 8)).toBe("5");
    expect(rangeBoxText("007", 8)).toBe("7");
  });

  /** The ticket's own example first. */
  it.each(["@$#ref}", "abc", "3a", "1.5", "1.", ".5", "-3", "-", "+4", "1e2", "1 2"])(
    "refuses %j",
    (text) => {
      expect(rangeBoxText(text, 8)).toBeNull();
    },
  );

  it("refuses 0, which is no location", () => {
    expect(rangeBoxText("0", 8)).toBeNull();
    expect(rangeBoxText("00", 8)).toBeNull();
  });

  it("brings a number past the last location down to the last one", () => {
    expect(rangeBoxText("9999", 12)).toBe("12");
    expect(rangeBoxText("13", 12)).toBe("12");
    expect(rangeBoxText("9", 8)).toBe("8");
    expect(rangeBoxText("99999999999999999999", 8)).toBe("8");
  });
});

describe("rangeSelection", () => {
  it("ticks exactly the locations in the range", () => {
    expect(rangeSelection(5, 2, 4)).toEqual([false, true, true, true, false]);
  });

  /** The ticket's own example: 11 to 20 is ten locations. */
  it("selects ten locations for 11 to 20", () => {
    const ticks = rangeSelection(40, 11, 20);
    expect(ticks.filter(Boolean)).toHaveLength(10);
    expect(ticks.indexOf(true)).toBe(10);
    expect(ticks.lastIndexOf(true)).toBe(19);
  });
});

/** Ticks for the given location numbers out of `count`. */
const ticksOf = (count: number, ...numbers: number[]): boolean[] =>
  Array.from({ length: count }, (_, index) => numbers.includes(index + 1));

describe("tickedRange — DEV-374", () => {
  it("reads an unbroken run as its first and last location number", () => {
    expect(tickedRange(ticksOf(5, 2, 3, 4))).toEqual({ first: 2, last: 4 });
    expect(tickedRange(ticksOf(5, 1, 2, 3))).toEqual({ first: 1, last: 3 });
    expect(tickedRange(ticksOf(5, 1, 2, 3, 4, 5))).toEqual({ first: 1, last: 5 });
  });

  it("reads a single location as a run of one", () => {
    expect(tickedRange(ticksOf(5, 3))).toEqual({ first: 3, last: 3 });
  });

  it("has no range for ticks with a gap", () => {
    expect(tickedRange(ticksOf(5, 1, 3))).toBeNull();
    expect(tickedRange(ticksOf(40, 11, 12, 13, 25))).toBeNull();
  });

  it("has no range for nothing ticked, or no locations at all", () => {
    expect(tickedRange(ticksOf(5))).toBeNull();
    expect(tickedRange([])).toBeNull();
  });

  it("reads back every range rangeSelection makes", () => {
    expect(tickedRange(rangeSelection(40, 11, 20))).toEqual({ first: 11, last: 20 });
  });
});

describe("locationOption", () => {
  it("names a row by its street, with its city, state and Custom ID beside it", () => {
    expect(locationOption(row({ customId: "ABC-12345" }))).toEqual({
      label: "Main St & Oak Ave",
      detail: "Austin, TX · ID ABC-12345",
    });
  });

  it("names a prepped row by its Location", () => {
    expect(
      locationOption(
        row({ street: "3600 W Berry Ave", city: "", state: "", lat: 39.61685, lon: -105.036116 }),
      ),
    ).toEqual({ label: "3600 W Berry Ave", detail: "" });
  });

  it("falls back to the city, then to the coordinates, for a row with no street", () => {
    expect(locationOption(row({ street: "" }))).toEqual({ label: "Austin, TX", detail: "" });
    expect(
      locationOption(row({ street: "", city: "", state: "", address: "", lat: 39.5, lon: -105 })),
    ).toEqual({ label: "39.5, -105", detail: "" });
  });
});

describe("routeOption", () => {
  it("names a route by the junctions it runs between, as the progress line does", () => {
    const pair = {
      beginning: row({ street: "Creek Rd & East Dorsey Ln", city: "Hyde Park", state: "NY", customId: "821007" }),
      ending: row({ street: "Creek Rd & NY 9G", city: "Hyde Park", state: "NY", customId: "821007" }),
    };
    expect(routeOption(pair)).toEqual({
      label: "Creek Rd & East Dorsey Ln to Creek Rd & NY 9G",
      detail: "Hyde Park, NY · ID 821007",
    });
  });
});
