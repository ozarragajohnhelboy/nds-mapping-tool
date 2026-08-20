/**
 * Live name preview — MUST stay in sync with backend/app/naming.py, which is
 * the source of truth used for the exported KMZ. The rules are ported from
 * buildName() in the original mapping_tool_v3.0.html macro.
 */
import type { Pin } from "./types";

export const pad = (n: number): string => String(n).padStart(3, "0");

/**
 * A name with the client's own reference for the location after it.
 *
 * "TMC-001 (ABC-12345)" — our number for the location and theirs, side by side.
 * The id is a tag, not the number: the pin is numbered by the app like every
 * other, so dragging it up the list rewrites the "-001" and leaves the id on the
 * pin it belongs to. It goes on the stem rather than the end of the whole name
 * because it identifies the place, not the study.
 */
const tagged = (name: string, pin: Pin): string => {
  const customId = pin.customId.trim();
  return customId ? `${name} (${customId})` : name;
};

/** The "-NNN" sequence group in a name (the number after the first hyphen). */
const SEQ_RE = /-(\d+)/;
/**
 * Anything in brackets — "(ABC-12345)", "(2 PERSON)" — which tags a name rather
 * than numbering it. A client's own id routinely carries a hyphen and digits,
 * so "Bon Air St (ABC-12345)" must not read as pin 12345, and renumbering
 * "TMC-001 (ABC-12345)" must rewrite the 001 and leave the id alone.
 */
const TAG_RE = /\([^)]*\)/g;
/** Bracketed tags and sequence groups together, so one pass can step over the
 *  first and rewrite the second. The capture group marks which matched. */
const TAG_OR_SEQ_RE = /\([^)]*\)|-(\d+)/g;

/** Parse the sequence number embedded in a name, or null when it has none. */
export function seqInName(name: string): number | null {
  const m = name.replace(TAG_RE, "").match(SEQ_RE);
  return m ? parseInt(m[1], 10) : null;
}

/** Rewrite the "-NNN" group in a name to a new number. No-op when absent. */
export function withSeqInName(name: string, n: number): string {
  let done = false;
  return name.replace(TAG_OR_SEQ_RE, (match, digits?: string) => {
    if (done || digits === undefined) return match;
    done = true;
    return `-${pad(n)}`;
  });
}

/** "48" | "48-" | "48HR" | "48 HR" | "48-HR"  ->  "48-HR". Empty stays empty. */
export function normalizeAtrDuration(raw: string): string {
  const s = raw
    .trim()
    .replace(/[\s-]*HRS?$/i, "")
    .replace(/-+$/, "")
    .trim();
  return s ? `${s}-HR` : "";
}

function nameFor(p: Pin, n: number): string {
  // A full-name override, when set, is the exact exported name.
  const override = p.nameOverride.trim();
  if (override) return override;

  // An unclassified pin is still the client's — no prefix, no counter, no
  // study fields; it exports under the name it was uploaded with.
  const stem = p.sourceName.trim();
  if (p.type === "SOURCE") return stem || p.origName;

  const prefix = p.label.trim() || p.type;
  // A client's name stands in for the whole "<prefix>-NNN" stem, so a pin they
  // named keeps that name once it is classified.
  let name = stem || `${prefix}-${pad(n)}`;

  if (p.type === "OTHER") {
    const suffix = p.otherSuffix.trim().replace(/^-+/, "");
    // A client's name takes a suffix only when one was actually typed —
    // "Bon Air St-001" would be the app numbering it never asked for.
    if (suffix) name = stem ? `${stem}-${suffix}` : `${prefix}-${suffix}`;
    return tagged(name, p);
  }

  name = tagged(name, p);

  if (p.type === "TMC") {
    const duration = p.tmcDuration.trim();
    if (duration) name += ` ${duration}`;
    if (p.persons > 1) name += ` (${p.persons} PERSON)`;
    return name;
  }

  const duration = normalizeAtrDuration(p.atrDurationCustom);
  const subtype = p.atrSubtypeSelect;
  if (duration && subtype) {
    name += " " + subtype.replace(/^\d+-HR/, () => duration);
  } else if (duration) {
    name += ` ${duration} VOLUME`;
  } else if (subtype) {
    name += ` ${subtype}`;
  }
  return name;
}

const emptyCounts = (): Record<Pin["type"], number> => ({
  TMC: 0,
  ATR: 0,
  OTHER: 0,
  SOURCE: 0,
});

/**
 * Final KML name for every pin. The "-NNN" number is the pin's own `seq` when
 * it has one (so numbers can be sticky and leave gaps as the list is reordered);
 * pins without a seq fall back to their position within the type group, matching
 * the original list-order numbering.
 */
export function buildNames(pins: Pin[]): string[] {
  const counters = emptyCounts();
  return pins.map((p) => {
    // Every pin takes its place in the run, the ones carrying a client's own id
    // included: that id rides along in the name, it does not stand in for the
    // number, so three imported as (821007), (821014), (821017) are still
    // ATR-001, ATR-002, ATR-003.
    counters[p.type] += 1;
    return nameFor(p, p.seq && p.seq > 0 ? p.seq : counters[p.type]);
  });
}

/**
 * The names these pins would have if none of them came from a client's file —
 * the app's own "TMC-001 6HR" composition. What the pin card offers as the
 * alternative to the uploaded name.
 */
export function buildAppNames(pins: Pin[]): string[] {
  return buildNames(pins.map((p) => ({ ...p, sourceName: "", nameOverride: "" })));
}

/**
 * The number visible in a pin's name, or null when there is none to read.
 *
 * A pin still wearing the name a client gave it offers none: a street called
 * "Route-66" is not asking to be pin 66. Typing a name over it does offer one,
 * because that is a name somebody chose, like any other override.
 *
 * A pin carrying the client's own id offers its number like any other pin —
 * "TMC-001 (ABC-12345)" is pin 1, tagged ABC-12345. The id is bracketed off,
 * and seqInName does not read inside brackets, so the 12345 is never mistaken
 * for a position to move the pin to.
 */
export function visibleSeq(pin: Pin, name: string): number | null {
  if (pin.nameOverride.trim()) return seqInName(name);
  if (pin.type === "SOURCE" || pin.sourceName.trim()) return null;
  return seqInName(name);
}

export function countByType(pins: Pin[]): Record<Pin["type"], number> {
  const counts = emptyCounts();
  for (const p of pins) counts[p.type] += 1;
  return counts;
}
