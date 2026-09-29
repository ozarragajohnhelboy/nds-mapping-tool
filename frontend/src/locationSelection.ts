/**
 * Choosing which of a file's locations to load (DEV-368).
 *
 * A location list or a route list is read in full before anything lands on
 * the map, and the analyst is asked which of its locations to load — a range
 * of them, some of them one by one, or all of them. This is the part of that
 * with no screen to it: what each location is called in the list, and what
 * the Range boxes are saying. LocationSelectionModal is the screen.
 *
 * Locations are numbered from 1 in file order, and a range is in those
 * numbers. They count locations, not spreadsheet rows: the backend has already
 * left out the template's header block, the column headings and blank rows
 * (kml_io._split_template, _csv_raw_rows), so location 11 is the eleventh
 * location in the file wherever in the sheet it sits.
 */
import type { CsvRow, RoutePair } from "./types";

/** One location as the selection lists it. */
export interface LocationOption {
  /** Its street or name — what the analyst knows it by. */
  label: string;
  /** What else tells it apart: its city and state, and the client's id for
   *  it. "" when the row says neither. */
  detail: string;
}

/** The filled parts, trimmed, joined — never a separator around a blank. */
const joined = (parts: string[], separator: string): string =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(separator);

const cityState = (row: CsvRow): string => joined([row.city, row.state], ", ");

const optionDetail = (place: string, customId: string): string =>
  joined([place, customId.trim() ? `ID ${customId.trim()}` : ""], " · ");

/**
 * A location list's row: its Street — or, in a prepped list, its Location —
 * which is the name its pin comes in under. A row with no street names its
 * city and state instead, and one with nothing but coordinates, those.
 */
export function locationOption(row: CsvRow): LocationOption {
  const street = row.street.trim();
  const place = cityState(row);
  const at = row.lat != null && row.lon != null ? `${row.lat}, ${row.lon}` : "";
  return {
    label: street || place || at || row.address.trim() || "Unnamed location",
    // The city is only more to go on under a street; as the label it has
    // already been said.
    detail: optionDetail(street ? place : "", row.customId),
  };
}

/** What one end of a route is called — the junction, as the import names it. */
const routeEndName = (row: CsvRow): string =>
  row.street.trim() || row.address.trim() || "Route point";

/**
 * A route list's row: the two junctions it runs between, read the way the
 * import's progress line reads them ("Routing 3/12: … to …"), so the list and
 * the line say the same thing about the same route.
 */
export function routeOption(pair: RoutePair): LocationOption {
  return {
    label: `${routeEndName(pair.beginning)} to ${routeEndName(pair.ending)}`,
    detail: optionDetail(cityState(pair.beginning), pair.beginning.customId),
  };
}

/** Which Range box a problem is in. */
export type RangeBox = "from" | "to";

/**
 * What the two Range boxes add up to.
 *
 * `valid` is a range to select, in location numbers (1-based, both ends
 * included). `incomplete` is a box still empty — nothing to apply and nothing
 * wrong yet. `invalid` says what is wrong, for the analyst to read, and which
 * box it is in. Neither of the last two touches the selection.
 */
export type RangeCheck =
  | { kind: "valid"; first: number; last: number }
  | { kind: "incomplete" }
  | { kind: "invalid"; message: string; boxes: RangeBox[] };

const WHOLE_NUMBER = /^\d+$/;

/**
 * Read the Range boxes against a file of `count` locations.
 *
 * A box is checked as soon as it holds something, so "abc" or "0" is said to
 * be wrong while the other box is still empty rather than only once both are
 * filled in. The order of the two is checked last, since it needs both.
 */
export function checkRange(fromText: string, toText: string, count: number): RangeCheck {
  const typed: [RangeBox, string][] = [
    ["from", fromText.trim()],
    ["to", toText.trim()],
  ];
  const filled = typed.filter(([, text]) => text !== "");
  const notWhole = filled.filter(([, text]) => !WHOLE_NUMBER.test(text));
  if (notWhole.length > 0) {
    return {
      kind: "invalid",
      message: `Use whole numbers from 1 to ${count}.`,
      boxes: notWhole.map(([box]) => box),
    };
  }
  const outside = filled.filter(([, text]) => Number(text) < 1 || Number(text) > count);
  if (outside.length > 0) {
    return {
      kind: "invalid",
      message:
        count === 1
          ? "There is only 1 location — use 1 to 1."
          : `There are ${count} locations — use numbers from 1 to ${count}.`,
      boxes: outside.map(([box]) => box),
    };
  }
  if (filled.length < 2) return { kind: "incomplete" };
  const first = Number(typed[0][1]);
  const last = Number(typed[1][1]);
  if (first > last) {
    return {
      kind: "invalid",
      message: "The start number must be less than or equal to the end number.",
      boxes: ["from", "to"],
    };
  }
  return { kind: "valid", first, last };
}

/**
 * What a Range box holds once `typed` has been typed or pasted into it
 * (DEV-383): a location number written plainly — " 05 " is "5" — with a number
 * past the last location brought down to the last one, so 9999 in a file of
 * 12 locations is "12"; or "" for a box emptied. Anything else is null, and
 * the box refuses it and keeps what it had: a letter or a symbol, a decimal
 * point, a minus sign, or 0.
 */
export function rangeBoxText(typed: string, count: number): string | null {
  const trimmed = typed.trim();
  if (trimmed === "") return "";
  if (!WHOLE_NUMBER.test(trimmed)) return null;
  const number = Math.min(Number(trimmed), count);
  return number >= 1 ? String(number) : null;
}

/** Which of `count` locations a range selects, as a tick per location. */
export const rangeSelection = (count: number, first: number, last: number): boolean[] =>
  Array.from({ length: count }, (_, index) => index + 1 >= first && index + 1 <= last);

/**
 * The range a set of ticks makes, read the other way round (DEV-374): the
 * first and last location number when the ticked locations are one unbroken
 * run — a single location is a run of one — and null when nothing is ticked or
 * the ticks have a gap, which no range can say.
 */
export function tickedRange(ticks: boolean[]): { first: number; last: number } | null {
  const first = ticks.indexOf(true);
  if (first === -1) return null;
  const last = ticks.lastIndexOf(true);
  if (!ticks.slice(first, last + 1).every(Boolean)) return null;
  return { first: first + 1, last: last + 1 };
}
