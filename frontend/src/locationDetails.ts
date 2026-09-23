/**
 * A pin's location details (DEV-365): how many cameras and how many people are
 * assigned to the location, and the analyst's own notes about it. Every study
 * type carries all three, and none of them is a study setting — they belong to
 * the place, so a pin keeps them through a change of type (see retypePin).
 *
 * The person count is the TMC pin's old Persons field, widened to every type
 * rather than duplicated: a TMC pin keeps the count it was given. Since DEV-367
 * it is no longer written into the name as "(2 PERSON)".
 */
import { lookupIsCurrent, NO_PLACE } from "./placeDetails";
import type { Pin, PlaceDetails } from "./types";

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
 * The main and secondary street the card shows for a pin (DEV-367): what its
 * import said (`Pin.place`), then — for a part it left blank — what the last
 * CSV export looked up for where the pin stands now. The same order the export
 * fills them in, so the card and the CSV name the same streets.
 */
export function pinStreets(pin: Pin): { main: string; secondary: string } {
  const own = pin.place ?? NO_PLACE;
  const lookup = lookupIsCurrent(pin) ? pin.placeLookup! : NO_PLACE;
  return {
    main: own.mainStreet || lookup.mainStreet,
    secondary: own.secondaryStreet || lookup.secondaryStreet,
  };
}

/**
 * The streets as one line — "Boulevard of the Arts (NS) & Central Ave (EW)" —
 * joined by "&" only where there are two to join, so a lone street reads on
 * its own rather than trailing an ampersand. A direction is part of the street
 * as typed, so it travels with it.
 */
export function streetDescription(main: string, secondary: string): string {
  return [main.trim(), secondary.trim()].filter(Boolean).join(" & ");
}

/**
 * The patch that edits one of the pin's streets, keeping the rest of what its
 * import said about the place — city, county, state and a third street.
 */
export function streetPatch(
  pin: Pin,
  streets: Partial<Pick<PlaceDetails, "mainStreet" | "secondaryStreet">>,
): Partial<Pin> {
  return { place: { ...NO_PLACE, ...pin.place, ...streets } };
}

/**
 * The patch that swaps the main and secondary street. The streets swapped are
 * the ones the card shows, so a pin whose streets were looked up rather than
 * imported swaps those too; swapping twice puts both back where they were.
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
 * state it is known to be at. "" when nothing says where it is.
 */
export function pinAddress(pin: Pin, name: string): string {
  const arrivedAs = pin.origName.trim();
  if (arrivedAs && arrivedAs !== name.trim()) return arrivedAs;
  const { main, secondary } = pinStreets(pin);
  const own = pin.place ?? NO_PLACE;
  const lookup = lookupIsCurrent(pin) ? pin.placeLookup! : NO_PLACE;
  const state = own.state || lookup.state;
  return [streetDescription(main, secondary), own.city || lookup.city, state]
    .filter(Boolean)
    .join(", ");
}
