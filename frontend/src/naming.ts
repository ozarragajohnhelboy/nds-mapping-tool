/**
 * Live name preview — MUST stay in sync with backend/app/naming.py, which is
 * the source of truth used for the exported KMZ. The rules are ported from
 * buildName() in the original mapping_tool_v3.0.html macro.
 */
import type { Pin } from "./types";

export const pad = (n: number): string => String(n).padStart(3, "0");

/**
 * The client's own id for this pin's location, when their file gave one.
 *
 * It stands in for the app's "-NNN" counter, which is also to say the pin holds
 * no place in that counter's run: it is not numbered by us, so it is not
 * renumbered by us, and the numbers around it are dealt out as though it were
 * not there. Blank — the ordinary case — leaves everything to the counter.
 */
export const customNumber = (pin: Pin): string => pin.customId.trim();

/** The "-NNN" sequence group in a name (the number after the first hyphen). */
const SEQ_RE = /-(\d+)/;

/** Parse the sequence number embedded in a name, or null when it has none. */
export function seqInName(name: string): number | null {
  const m = name.match(SEQ_RE);
  return m ? parseInt(m[1], 10) : null;
}

/** Rewrite the "-NNN" group in a name to a new number. No-op when absent. */
export function withSeqInName(name: string, n: number): string {
  return SEQ_RE.test(name) ? name.replace(SEQ_RE, `-${pad(n)}`) : name;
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
  // The client's own id for the location stands in for our counter, so a route
  // row that arrived carrying 821007 exports as ATR-821007.
  const automaticSuffix = customNumber(p) || pad(n);
  // A client's name stands in for the whole "<prefix>-NNN" stem, so a pin they
  // named keeps that name once it is classified.
  let name = stem || `${prefix}-${automaticSuffix}`;

  if (p.type === "TMC") {
    const duration = p.tmcDuration.trim();
    if (duration) name += ` ${duration}`;
    if (p.persons > 1) name += ` (${p.persons} PERSON)`;
    return name;
  }

  if (p.type === "OTHER") {
    const suffix = p.otherSuffix.trim().replace(/^-+/, "");
    // A client's name takes a suffix only when one was actually typed —
    // "Bon Air St-001" would be the app numbering it never asked for.
    if (stem) return suffix ? `${stem}-${suffix}` : stem;
    // A suffix typed here is the analyst's decision about this pin and outranks
    // the id the file arrived with.
    return `${prefix}-${suffix || automaticSuffix}`;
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
    // A pin wearing the client's own id is numbered by them, not by us, so it
    // takes no place in the counter's run: three routes imported as
    // ATR-821007/14/17 leave ATR-001 free for the next pin dropped on them.
    if (!customNumber(p)) counters[p.type] += 1;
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
 * Nor does a pin numbered by the client's own id — ATR-821007 is not asking to
 * be pin 821007, and here that holds through an override too: the id is in the
 * name, so adding a duration to it in the name box would otherwise read as a
 * demand to be moved to position 821007 and renumber every ATR pin behind it.
 */
export function visibleSeq(pin: Pin, name: string): number | null {
  if (customNumber(pin)) return null;
  if (pin.nameOverride.trim()) return seqInName(name);
  if (pin.type === "SOURCE" || pin.sourceName.trim()) return null;
  return seqInName(name);
}

export function countByType(pins: Pin[]): Record<Pin["type"], number> {
  const counts = emptyCounts();
  for (const p of pins) counts[p.type] += 1;
  return counts;
}
