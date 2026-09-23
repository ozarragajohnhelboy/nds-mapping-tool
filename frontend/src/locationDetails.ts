/**
 * A pin's location details (DEV-365): how many cameras and how many people are
 * assigned to the location, and the analyst's own notes about it. Every study
 * type carries all three, and none of them is a study setting — they belong to
 * the place, so a pin keeps them through a change of type (see retypePin).
 *
 * The person count is the TMC pin's old Persons field, widened to every type
 * rather than duplicated: a TMC pin keeps the count it was given, and that
 * count still reaches a TMC pin's name as "(2 PERSON)".
 */
import type { Pin } from "./types";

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
