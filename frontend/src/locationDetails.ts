/**
 * A pin's location details (DEV-365): how many cameras and how many people are
 * assigned to the location, and the analyst's own notes about it. Every study
 * type carries all three, and none of them is a study setting — they belong to
 * the place, so a pin keeps them through a change of type (see retypePin).
 *
 * The person count is the TMC pin's old Persons field, widened to every type
 * rather than duplicated: a TMC pin keeps the count it was given. Since DEV-367
 * it is no longer written into the name as "(2 PERSON)".
 *
 * The streets the location is at are here too, with the line that describes
 * them — which since DEV-385 follows the study: a TMC pin's streets are NS and
 * EW by rule, an ATR pin's are placed by the analyst's own choices, and every
 * other type joins its streets as they were typed.
 */
import { cellText } from "./naming";
import { lookupIsCurrent, NO_PLACE } from "./placeDetails";
import type { Pin, PlaceDetails, StreetDirection, StreetPosition } from "./types";

/**
 * What a Camera or Person box reads as: the whole number typed, null for an
 * empty box — no count given yet — or undefined for anything that is not a
 * count at all ("-1", "1.5", "two"), which the box refuses rather than saves.
 * Zero is a count like any other.
 */
export function parseCount(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!/^\d+$/.test(trimmed)) return undefined;
  const count = Number(trimmed);
  return Number.isSafeInteger(count) ? count : undefined;
}

/**
 * A pin with its location details settled, for one arriving from storage an
 * older build wrote — this browser's Temporary Places, or a server that has
 * not caught up yet. The same pin back when there is nothing to settle.
 *
 * Such a pin has no camera count or notes, which start empty. Its person count
 * is kept if it is a TMC pin, where the old Persons field was the analyst's to
 * set. Any other type never had that field: its count was the 1 every pin was
 * made with, which nobody entered and which would otherwise export as one
 * person assigned to every ATR, DWY and OTHER location.
 */
export function withLocationDetails(pin: Pin): Pin {
  const stored = pin as Partial<Pin>;
  const before = !("cameraCount" in stored);
  if (!before && stored.persons !== undefined && typeof stored.locationNotes === "string") {
    return pin;
  }
  const defaulted = before && pin.type !== "TMC" && stored.persons === 1;
  return {
    ...pin,
    cameraCount: stored.cameraCount ?? null,
    persons: defaulted ? null : (stored.persons ?? null),
    locationNotes: stored.locationNotes ?? "",
  };
}

/**
 * A Camera or Person count after one press of its up or down arrow (DEV-367).
 * Up from no count starts at 1; down never goes below 0, and down from no
 * count leaves it unset rather than inventing a 0 nobody entered.
 */
export function stepCount(count: number | null, delta: 1 | -1): number | null {
  if (count === null) return delta > 0 ? 1 : null;
  return Math.max(0, count + delta);
}

/**
 * The streets the card shows for a pin (DEV-367): what its import said
 * (`Pin.place`), then — for a main or secondary street it left blank — what
 * the last CSV export looked up for where the pin stands now. The same order
 * the export fills them in, so the card and the CSV name the same streets.
 *
 * The tertiary street is the pin's own alone (DEV-385). On an ATR pin it is
 * the far end of the stretch the count stands on, and naming one is what puts
 * the pin "between" two streets. A looked-up third road is only another road
 * near the point, and must not do that for the analyst.
 */
export function pinStreets(pin: Pin): { main: string; secondary: string; tertiary: string } {
  const own = pin.place ?? NO_PLACE;
  const lookup = lookupIsCurrent(pin) ? pin.placeLookup! : NO_PLACE;
  return {
    main: own.mainStreet || lookup.mainStreet,
    secondary: own.secondaryStreet || lookup.secondaryStreet,
    tertiary: own.tertiaryStreet ?? "",
  };
}

/**
 * The streets as one line, the way a DWY, OTHER or unassigned pin writes them
 * — "Main St & Oak Ave" — joined by "&" only where there are two to join, so
 * a lone street reads on its own rather than trailing an ampersand. Nothing is
 * added: a direction typed with a street is part of its name here, and
 * travels with it on a swap.
 */
export function streetDescription(main: string, secondary: string): string {
  return [main.trim(), secondary.trim()].filter(Boolean).join(" & ");
}

// ── Directions (DEV-385) ────────────────────────────────────────────────────

/** The two ways a street can run, in the order the switches offer them. */
export const STREET_DIRECTIONS: readonly StreetDirection[] = ["NS", "EW"];

/** What each direction is called in full, for the switch's tooltip. */
export const STREET_DIRECTION_NAMES: Record<StreetDirection, string> = {
  NS: "North–south",
  EW: "East–west",
};

/**
 * Where an ATR count can stand relative to its secondary street, in the order
 * the card's selector lists them, as the description writes each one — and as
 * the CSV export's Secondary St Direction Tag does, from STREET_POSITION_WORDS
 * in backend/app/constants.py, which mirrors this.
 *
 * `runs` is the way the main street has to run for the position to be one: a
 * count on a north–south street is north or south of the street crossing it,
 * and one on an east–west street is east or west of it (the user's call after
 * trying the first cut, which offered all four whichever way the street ran).
 */
export const STREET_POSITIONS: readonly {
  key: Exclude<StreetPosition, "">;
  label: string;
  runs: StreetDirection;
}[] = [
  { key: "north", label: "Just North of", runs: "NS" },
  { key: "south", label: "Just South of", runs: "NS" },
  { key: "east", label: "Just East of", runs: "EW" },
  { key: "west", label: "Just West of", runs: "EW" },
];

/** The positions a main street running this way offers, in selector order. */
export const positionsFor = (direction: StreetDirection) =>
  STREET_POSITIONS.filter(({ runs }) => runs === direction);

/** The other direction — what a cross street runs in. */
export const oppositeDirection = (direction: StreetDirection): StreetDirection =>
  direction === "NS" ? "EW" : "NS";

/**
 * Which way the pin's main street runs in its description. A TMC's is NS by
 * rule, whatever the pin carries; an ATR's is the analyst's choice, NS until
 * they make one — as it is for anything this build does not recognise.
 */
export function mainDirectionOf(pin: Pin): StreetDirection {
  if (pin.type === "TMC") return "NS";
  return pin.mainStreetDirection === "EW" ? "EW" : "NS";
}

/**
 * Where the pin says its count stands relative to the secondary street, or ""
 * while it says nothing that fits. A position picked before the main street
 * was turned the other way no longer fits, and reads as none — the choice is
 * kept on the pin, so turning the street back brings it back.
 */
export function streetPositionOf(pin: Pin): StreetPosition {
  const stored = pin.secondaryStreetPosition;
  return positionsFor(mainDirectionOf(pin)).find(({ key }) => key === stored)?.key ?? "";
}

/**
 * A direction typed on the end of a street — "Central Ave (EW)" — which is how
 * a direction was given before the description wrote its own (DEV-367). Taken
 * off before the street's own direction goes on, so an older pin does not read
 * "Central Ave (EW) (EW)", or keep a direction that now belongs to the other
 * box after a swap. Mirrored by _TYPED_DIRECTION in backend/app/csv_export.py.
 */
const TYPED_DIRECTION_RE = /\s*\(\s*(?:N\s*[/-]?\s*S|E\s*[/-]?\s*W)\s*\)\s*$/i;

/** A street as a TMC or ATR description names it: trimmed, a spreadsheet's
 *  "null" read as no street at all, and without a direction typed onto it. */
const describedStreet = (street: string): string =>
  cellText(street).replace(TYPED_DIRECTION_RE, "").trim();

/** A named street with its direction after it; "" for a street nobody named,
 *  which never gets a direction of its own. */
const directed = (street: string, direction: StreetDirection): string => {
  const name = describedStreet(street);
  return name ? `${name} (${direction})` : "";
};

/**
 * A TMC pin's streets: Main St always NS and Secondary St always EW, joined by
 * "&" — "US Alt 27 (NS) & April Court (EW)". The directions belong to the
 * boxes, not to the streets, so a swap trades the names and leaves NS on the
 * main street: "April Court (NS) & US Alt 27 (EW)".
 */
export function tmcStreetDescription(main: string, secondary: string): string {
  return [directed(main, "NS"), directed(secondary, "EW")].filter(Boolean).join(" & ");
}

/**
 * An ATR pin's streets. The main street runs the way the analyst chose, and
 * its cross streets the other way. With two streets the count is placed
 * against the secondary one — "Charlotte Rd (NS) Just North of Shirley Ave
 * (EW)" — and between two streets it stands between them instead: "Roa Rd
 * (NS) between Alex Ave and Roxy Ave (EW)", the one direction after the pair.
 * `between` is whether it does — see standsBetween — and without it a named
 * tertiary street is taken to say so.
 *
 * Words that place the count are only written between streets that are all
 * named: short of that the streets there are listed, each with its direction,
 * joined by "&" — never "between Alex Ave and", and never a direction with no
 * street in front of it. "&" also stands in for a position nobody has picked
 * yet, or one that does not fit the way the main street runs, rather than a
 * guess at one.
 */
export function atrStreetDescription(
  streets: { main: string; secondary: string; tertiary: string },
  direction: StreetDirection,
  position: StreetPosition,
  between?: boolean,
): string {
  const cross = oppositeDirection(direction);
  const main = describedStreet(streets.main);
  const secondary = describedStreet(streets.secondary);
  const tertiary = describedStreet(streets.tertiary);
  const listed = (...parts: string[]) => parts.filter(Boolean).join(" & ");

  if (between ?? tertiary !== "") {
    if (main && secondary && tertiary) {
      return `${main} (${direction}) between ${secondary} and ${tertiary} (${cross})`;
    }
    return listed(directed(main, direction), directed(secondary, cross), directed(tertiary, cross));
  }
  const words = positionsFor(direction).find(({ key }) => key === position)?.label;
  if (main && secondary && words) {
    return `${main} (${direction}) ${words} ${secondary} (${cross})`;
  }
  return listed(directed(main, direction), directed(secondary, cross));
}

/**
 * Whether an ATR pin stands between two streets rather than beside one: from
 * the moment "+ Tertiary St" is pressed until × is, named or not yet, and
 * whenever its import named a tertiary street. The CSV export's direction tags
 * follow the same rules: see street_tags in backend/app/csv_export.py.
 */
export function standsBetween(pin: Pin): boolean {
  if (pin.type !== "ATR") return false;
  return pin.tertiaryStreetAdded === true || describedStreet(pinStreets(pin).tertiary) !== "";
}

/**
 * The line describing where the pin is, as its card shows it under the street
 * boxes: by the TMC or ATR rules for those studies, and the streets joined as
 * typed for every other type. The same line wherever the app describes a pin
 * by its streets — see pinAddress.
 */
export function pinStreetDescription(pin: Pin): string {
  const streets = pinStreets(pin);
  if (pin.type === "TMC") return tmcStreetDescription(streets.main, streets.secondary);
  if (pin.type === "ATR") {
    return atrStreetDescription(
      streets,
      mainDirectionOf(pin),
      streetPositionOf(pin),
      standsBetween(pin),
    );
  }
  return streetDescription(streets.main, streets.secondary);
}

/**
 * The patch that edits the pin's streets, keeping the rest of what its import
 * said about the place — city, county, state, and whichever streets are not
 * being edited.
 */
export function streetPatch(
  pin: Pin,
  streets: Partial<Pick<PlaceDetails, "mainStreet" | "secondaryStreet" | "tertiaryStreet">>,
): Partial<Pin> {
  return { place: { ...NO_PLACE, ...pin.place, ...streets } };
}

/**
 * The patch that swaps the main and secondary street. The streets swapped are
 * the ones the card shows, so a pin whose streets were looked up rather than
 * imported swaps those too; swapping twice puts both back where they were.
 * Only the names move (DEV-385): the directions and an ATR pin's position
 * belong to the boxes, so the new main street runs the way the old one did.
 */
export function swapStreetsPatch(pin: Pin): Partial<Pin> {
  const { main, secondary } = pinStreets(pin);
  return streetPatch(pin, { mainStreet: secondary, secondaryStreet: main });
}

/**
 * The line of address the collapsed card shows under the pin's name (DEV-367).
 * The name the pin arrived with — a search result's or a dropped pin's
 * address, an imported row's Location — unless that is just the pin's name
 * again, as for a placemark uploaded from a KMZ; then the streets, city and
 * state it is known to be at, the streets described exactly as the card's
 * details describe them. "" when nothing says where it is.
 */
export function pinAddress(pin: Pin, name: string): string {
  const arrivedAs = pin.origName.trim();
  if (arrivedAs && arrivedAs !== name.trim()) return arrivedAs;
  const own = pin.place ?? NO_PLACE;
  const lookup = lookupIsCurrent(pin) ? pin.placeLookup! : NO_PLACE;
  const state = own.state || lookup.state;
  return [pinStreetDescription(pin), own.city || lookup.city, state]
    .filter(Boolean)
    .join(", ");
}
