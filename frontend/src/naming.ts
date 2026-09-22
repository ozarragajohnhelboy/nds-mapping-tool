/**
 * The names things export under: each pin's, and the file's.
 *
 * MUST stay in sync with backend/app/naming.py, which is the source of truth
 * used for the exported KMZ. The pin rules are ported from buildName() in the
 * original mapping_tool_v3.0.html macro; the output filename rules are at the
 * foot of the file.
 */
import type { Pin } from "./types";

export const pad = (n: number): string => String(n).padStart(3, "0");

/**
 * A name with the client's own reference for the location after it.
 *
 * "TMC-001 ABC-12345" — our number for the location and theirs, side by side,
 * separated by a single space. The id is a tag, not the number: the pin is
 * numbered by the app like every other, so dragging it up the list rewrites the
 * "-001" and leaves the id on the pin it belongs to. It goes on the stem rather
 * than the end of the whole name because it identifies the place, not the study.
 *
 * Bare, not bracketed. The id is how the client refers to that junction in
 * their own records, so the exported placemark reads the way their paperwork
 * does — "ATR-001 821007", not "ATR-001 (821007)".
 */
const tagged = (name: string, pin: Pin): string => {
  const customId = pin.customId.trim();
  return customId ? `${name} ${customId}` : name;
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a name already carries this id as a piece of its own, rather than as
 *  digits buried inside a longer word. A hyphen counts as an edge as much as a
 *  space does, so a name typed as "ATR-821007" is already carrying 821007. */
const carriesId = (name: string, customId: string): boolean =>
  new RegExp(`(^|[\\s-])${escapeRe(customId)}($|[\\s-])`).test(name);

/**
 * A typed name with the client's id put back on the end of it.
 *
 * A name override is the exact exported name, but the Custom ID is not part of
 * the name somebody is choosing — it is the client's reference for the junction,
 * and losing it to a rename means the location can no longer be matched back to
 * their records. So it rides along: type "Creek Rd count" over ATR-001 821007
 * and the pin exports as "Creek Rd count 821007".
 *
 * Only when the typed text is not already carrying it, so the app's own name
 * put into the field by the swap button — and anything typed with the id still
 * on it — is not tagged a second time.
 */
const taggedOverride = (name: string, pin: Pin): string => {
  const customId = pin.customId.trim();
  if (!customId || carriesId(name, customId)) return name;
  return `${name} ${customId}`;
};

/** The name a typed override actually exports under: what was typed, with the
 *  client's id put back on it. Exported so the field can settle on the same
 *  text the pin is named, rather than showing a stem the export has added to. */
export function withCustomId(nameOverride: string, pin: Pin): string {
  const typed = nameOverride.trim();
  return typed ? taggedOverride(typed, pin) : nameOverride;
}

/** The "-NNN" sequence group in a name (the number after the first hyphen). */
const SEQ_RE = /-(\d+)/;
/**
 * Anything in brackets — "(2 PERSON)" — which tags a name rather than numbering
 * it, so a pass looking for the pin's number steps over it.
 *
 * The client's own id is no longer among these: it is written bare, after a
 * space. It stays safe because the app's own "-NNN" is always ahead of it in
 * the stem and the first group found wins, and because a pin with no number of
 * its own is read through visibleSeq, which declines to read one at all.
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
  // A full-name override, when set, is the exact exported name — but the
  // client's own id is not part of the name being chosen, so it rides along.
  const override = p.nameOverride.trim();
  if (override) return taggedOverride(override, p);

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
    // number, so three imported as 821007, 821014, 821017 are still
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
 * "TMC-001 ABC-12345" is pin 1, tagged ABC-12345. The app's own number is ahead
 * of the id in the stem and seqInName takes the first it finds, so the 12345 is
 * never mistaken for a position to move the pin to. On a pin that has no number
 * of its own — one still wearing a client's name — the guards above decline
 * before the id is ever reached, which is what stops "Bon Air St ABC-12345"
 * reading as pin 12345.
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

// ── Output filename ─────────────────────────────────────────────────────────
// What the analyst types in "Output filename" is what the download is called,
// so the two rules below are all that stands between a typed name and the file
// on their disk. MUST stay in sync with safe_file_stem / export_filename in
// backend/app/naming.py, which names the attachment the same bytes arrive as.

/**
 * The characters Windows refuses in a filename, which is the strictest of the
 * machines these files land on. The slash matters most: the shared template's
 * (City/State) placeholder carries one, and so does a location typed as
 * "Austin/TX", and a slash left in a download's name is read as a folder that
 * isn't there. A run of them collapses to one hyphen — a separator that still
 * reads as a separator, so "Austin/TX" becomes "Austin-TX".
 */
const UNSAFE_IN_FILENAME = /[\\/:*?"<>|\x00-\x1f]+/g;

/** An extension the app itself puts on. Stripped before the chosen one is
 *  added, so a name already ending in ".kmz" — pasted, or typed by somebody
 *  being thorough — does not download as "….kmz.kmz". */
const EXPORT_SUFFIX = /\.(kmz|kml)\s*$/i;

/**
 * A typed output name as a filename, with no extension on it yet.
 *
 * Trailing dots and spaces go too: Windows drops them silently when it saves,
 * so a name ending in one is not the name the analyst would get back.
 */
export function safeFileStem(name: string, fallback = "Output"): string {
  const stem = name
    .trim()
    .replace(EXPORT_SUFFIX, "")
    .replace(UNSAFE_IN_FILENAME, "-")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return stem || fallback;
}

/** The name an export downloads as: the typed name, then the extension once. */
export function exportFileName(name: string, format: string, fallback = "Output"): string {
  return `${safeFileStem(name, fallback)}.${format}`;
}
