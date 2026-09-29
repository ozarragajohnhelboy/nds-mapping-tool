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

/** What a spreadsheet writes in a cell that is really empty — the standard
 *  template's "null", JavaScript's "undefined" and the like. Compared
 *  lower-cased. Mirrors _EMPTY_CELLS in backend/app/kml_io.py. */
const EMPTY_CELLS = new Set(["null", "undefined", "none", "nan", "n/a", "#n/a"]);

/** Text as a cell holds it, trimmed — or "" when it is only one of those
 *  words, so a "null" never reads as though it were a value. Mirrors
 *  cell_text() in backend/app/naming.py. */
export function cellText(text: string): string {
  const trimmed = text.trim();
  return EMPTY_CELLS.has(trimmed.toLowerCase()) ? "" : trimmed;
}

/**
 * The pin's Custom ID, or "" when it has none. A pin stored before the import
 * learnt to read a "null" cell as empty can still carry the word itself, and
 * it must not reach the name as "TMC-006 null" (DEV-367). Mirrors
 * _custom_id_of() in backend/app/naming.py.
 */
export function customIdOf(pin: Pin): string {
  return cellText(pin.customId);
}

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
  const customId = customIdOf(pin);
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
  const customId = customIdOf(pin);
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
 * Anything in brackets — "(2 PERSON)", "(Large)" — which tags a name rather
 * than numbering it, so a pass looking for the pin's number steps over it.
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

/** One of the three things an ATR count can measure, by the field that holds it. */
export type AtrStudyOption = "atrVolume" | "atrClass" | "atrSpeed";

/** Every ATR checkbox: the three study options and the lane count together. */
export type AtrOptionField = AtrStudyOption | "atrLarge";

/** Just the ticked state of those four boxes — all the naming rule needs. */
export type AtrOptions = Pick<Pin, AtrOptionField>;

/**
 * The ATR study options, in the order a name writes them.
 *
 * The order is this list's, never the order the boxes were ticked in: two
 * counters doing the same study have to produce the same name, and an analyst
 * reading down the panel should be able to compare two names word by word.
 * Drives both the checkboxes and the name, so the panel cannot drift from what
 * the export says.
 */
export const ATR_STUDY_OPTIONS: readonly { field: AtrStudyOption; label: string }[] = [
  { field: "atrVolume", label: "Volume" },
  { field: "atrClass", label: "Class" },
  { field: "atrSpeed", label: "Speed" },
];

/** What more than 2 lanes adds, and the one generated option in brackets. Last
 *  in the name, after any study options, because it qualifies the whole count. */
export const ATR_LARGE_SUFFIX = "(Large)";

/**
 * The words an ATR pin's ticked study options contribute, in fixed order.
 *
 * Empty for a pin with nothing ticked, which is what leaves its name as the
 * bare "ATR-001". `hoisted` are the options the pin's *folder* has already
 * said (see sharedAtrOptions) and which the pin therefore does not repeat.
 * Mirrors atr_study_options() in backend/app/naming.py.
 */
export function atrStudyOptions(p: AtrOptions, hoisted: readonly AtrStudyOption[] = []): string[] {
  return ATR_STUDY_OPTIONS.filter(({ field }) => p[field] && !hoisted.includes(field)).map(
    ({ label }) => label,
  );
}

/**
 * Every word the four checkboxes contribute, in the order a name writes them.
 *
 * "(Large)" is one of them and always the last: it is written differently — in
 * brackets — but it is put on and taken off exactly as the other three are, so
 * every rule below can treat the four as one list. It is never hoisted into a
 * folder name: it describes the road rather than the count, so it stays on the
 * one location it is true of. Mirrors atr_option_words() in
 * backend/app/naming.py.
 */
export function atrOptionWords(p: AtrOptions, hoisted: readonly AtrStudyOption[] = []): string[] {
  const words = atrStudyOptions(p, hoisted);
  return p.atrLarge ? [...words, ATR_LARGE_SUFFIX] : words;
}

/**
 * Everything the four checkboxes add to a name, leading space and all.
 *
 * " Volume Class Speed (Large)", down to "" when nothing is ticked. One
 * definition, used both to build the automatic name and to bring a typed one
 * up to date below — a second spelling of this string would be a panel that
 * says one thing and a file that says another. Mirrors atr_options_tail() in
 * backend/app/naming.py.
 */
export function atrOptionsTail(p: AtrOptions, hoisted: readonly AtrStudyOption[] = []): string {
  const words = atrOptionWords(p, hoisted);
  return words.length ? ` ${words.join(" ")}` : "";
}

// ── Study folders ───────────────────────────────────────────────────────────
//
// The four folders the export files the app's own pins into. Their names are
// the analyst's — see studyFolderName — and the ATR folder's says what every
// counter in it is measuring, so the pins inside it only have to say how they
// differ. MUST stay in sync with the study-folder section of
// backend/app/naming.py, which names the same folders in the exported file.

/** The folders the app files its own pins into, in the order the export writes
 *  them — DWY after ATR and before OTHER (DEV-358), the order the study-type
 *  dropdowns list them in. The path of one of these in the arrangement is this
 *  key, whatever the folder is called, so renaming one does not make it a
 *  different folder. */
export const STUDY_FOLDER_TYPES = ["TMC", "ATR", "DWY", "OTHER"] as const;

export type StudyFolderType = (typeof STUDY_FOLDER_TYPES)[number];

/**
 * The analyst's own names for those folders, by type.
 *
 * A type with no entry is a folder the app names itself — which is the state
 * every document starts in, and the state typing the bare type name over a
 * renamed folder puts it back into (see withStudyFolderName).
 */
export type StudyFolderNames = Partial<Record<StudyFolderType, string>>;

/** Whether a pin is one the export files into its type's folder, rather than
 *  into a folder of the client's own or at the top of its container. The same
 *  test `folderPath` makes in arrangement.ts, from the pin alone. */
export function inStudyFolder(pin: Pin): boolean {
  if (pin.type === "SOURCE" || pin.manualPlacement) return false;
  return (pin.sourceFolder ?? []).every((part) => part.trim() === "");
}

/**
 * The study options every ATR pin in the ATR folder is ticked for.
 *
 * What the folder can say once instead of every pin saying it — the client's
 * own convention, where a folder called "ATR (Volume Class)" holds ATR-001 to
 * ATR-004 and only the odd one out carries a word of its own ("ATR-004
 * Speed"). An intersection, so it is empty the moment one counter differs, and
 * that one word then goes back onto the pins where it belongs.
 *
 * Only the pins actually filed in the folder are asked: an ATR pin that came
 * up in a client's own folder is not under the ATR heading and cannot have its
 * options spoken for by it. Mirrors shared_atr_options() in
 * backend/app/naming.py.
 */
export function sharedAtrOptions(pins: Pin[]): AtrStudyOption[] {
  const filed = pins.filter((pin) => pin.type === "ATR" && inStudyFolder(pin));
  if (filed.length === 0) return [];
  return ATR_STUDY_OPTIONS.filter(({ field }) => filed.every((pin) => pin[field])).map(
    ({ field }) => field,
  );
}

/**
 * What one study folder is called: the analyst's name for it, or the app's.
 *
 * The app's is the bare type name, except for ATR, which adds what its pins
 * have in common — "ATR (Volume Class)" — so a client opening the file reads
 * what the counts collect without opening a single placemark. A name the
 * analyst typed replaces it outright and stops it moving: "ATR (48 Hr Volume
 * Class Speed)" stays exactly that however the checkboxes are edited after.
 *
 * Mirrors study_folder_name() in backend/app/naming.py.
 */
export function studyFolderName(
  pins: Pin[],
  type: StudyFolderType,
  names: StudyFolderNames = {},
): string {
  const typed = (names[type] ?? "").trim();
  if (typed) return typed;
  if (type !== "ATR") return type;
  const shared = sharedAtrOptions(pins);
  if (shared.length === 0) return type;
  const words = ATR_STUDY_OPTIONS.filter(({ field }) => shared.includes(field)).map(
    ({ label }) => label,
  );
  return `${type} (${words.join(" ")})`;
}

/** All four folder names at once — what the panel draws and what the export
 *  writes, built in one place so they cannot disagree. */
export function studyFolderNames(
  pins: Pin[],
  names: StudyFolderNames = {},
): Record<StudyFolderType, string> {
  return {
    TMC: studyFolderName(pins, "TMC", names),
    ATR: studyFolderName(pins, "ATR", names),
    DWY: studyFolderName(pins, "DWY", names),
    OTHER: studyFolderName(pins, "OTHER", names),
  };
}

/**
 * The stored names after a study folder has been typed over.
 *
 * Typing the name the folder would have anyway — the bare type name, or the
 * automatic one it is already showing — clears the override rather than
 * freezing that text, which is how an analyst gets back to a folder that keeps
 * up with the checkboxes. Everything else is kept verbatim, spaces, brackets
 * and all.
 *
 * Hands back the very same names when nothing about them changes, which is
 * what tells the document there is no step to record — typing "ATR" over a
 * folder the app is already naming is not an edit to undo.
 */
export function withStudyFolderName(
  pins: Pin[],
  names: StudyFolderNames,
  type: StudyFolderType,
  typed: string,
): StudyFolderNames {
  const wanted = typed.trim();
  if (!wanted || wanted === type || wanted === studyFolderName(pins, type, {})) {
    if (!(type in names)) return names;
    const next = { ...names };
    delete next[type];
    return next;
  }
  if (names[type] === wanted) return names;
  return { ...names, [type]: wanted };
}

/** Every word the checkboxes can write, whichever boxes are ticked. */
const ATR_ALL_OPTION_WORDS = [...ATR_STUDY_OPTIONS.map(({ label }) => label), ATR_LARGE_SUFFIX];

/** One of those words sitting at the very end of a name, with the space before
 *  it. Stripped off one at a time, so a run of them comes away together. */
const TRAILING_OPTION_RE = new RegExp(
  `\\s*(?:${ATR_ALL_OPTION_WORDS.map(escapeRe).join("|")})$`,
  "i",
);

/** A typed name with the option words trailing it taken back off.
 *
 *  However many there are and whatever order they are in — a name is being
 *  re-ended, so what matters is that nothing the checkboxes wrote is left
 *  behind to be written a second time. Words further in are left alone: they
 *  are part of what somebody typed, not a tail the rule put there. */
function withoutTrailingOptions(typed: string): string {
  let stem = typed.replace(/\s+$/, "");
  for (let next = stem.replace(TRAILING_OPTION_RE, ""); next !== stem; ) {
    stem = next;
    next = stem.replace(TRAILING_OPTION_RE, "");
  }
  return stem;
}

/** Whether a name is already carrying this word as a word of its own, rather
 *  than as letters inside a longer one — "Volume Rd" carries Volume, "Vol"
 *  does not. Case-insensitive: somebody who typed "volume" has said it. */
const carriesOptionWord = (name: string, word: string): boolean =>
  new RegExp(`(^|[^A-Za-z])${escapeRe(word)}($|[^A-Za-z])`, "i").test(name);

/**
 * A typed ATR name with its study-option words brought up to date.
 *
 * A name somebody typed is the pin's name, and ticking a box does not take that
 * away — but it does have to show up, or an analyst who renames a pin and then
 * spots a missing option has no way to add it short of retyping the name. So
 * the option words are re-ended: whatever the checkboxes had written on the end
 * comes off, and what they say now goes on. "Creek Rd count Volume" with Class
 * ticked becomes "Creek Rd count Volume Class", and unticking both gives
 * "Creek Rd count" back.
 *
 * A word the name is already carrying is never written a second time. An
 * analyst who renamed a pin "Volume Rd at 5th" has said Volume once; ticking
 * Class there adds Class alone rather than reading back "Volume Rd at 5th
 * Volume Class". This is what makes ticking and unticking a box safe to do
 * repeatedly: every pass over the same name produces the same name.
 *
 * The client's Custom ID is settled onto the end of a typed name (see
 * commitPinNumbers in App.tsx), so it is lifted off and put back afterwards —
 * the options describe the study and belong in front of it, the way they do in
 * a name the app composed.
 */
export function withAtrOptions(pin: Pin, next: Partial<AtrOptions>): string {
  const typed = pin.nameOverride.trim();
  // No typed name to keep: the automatic one already follows the checkboxes.
  if (!typed) return pin.nameOverride;

  const customId = customIdOf(pin);
  const idTail = customId && typed.endsWith(` ${customId}`) ? ` ${customId}` : "";
  const body = idTail ? typed.slice(0, -idTail.length) : typed;

  const stem = withoutTrailingOptions(body);
  // Nothing typed but the option words themselves — there is no name here to
  // keep, so the pin goes back to the automatic one rather than exporting as
  // " Class".
  if (!stem.trim()) return "";

  const words = atrOptionWords({ ...pin, ...next }).filter(
    (word) => !carriesOptionWord(stem, word),
  );
  return words.length ? `${stem} ${words.join(" ")}${idTail}` : `${stem}${idTail}`;
}

function nameFor(p: Pin, n: number, hoisted: readonly AtrStudyOption[] = []): string {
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

  // A driveway count is its name and nothing more (DEV-358): no study
  // settings to append, whatever fields a pin retyped to DWY once carried.
  if (p.type === "DWY") return name;

  if (p.type === "TMC") {
    const duration = p.tmcDuration.trim();
    if (duration) name += ` ${duration}`;
    // The Person count never reaches the name (DEV-367): it went on as
    // "(2 PERSON)" until then, and is kept in the Person field alone.
    return name;
  }

  // ATR: the ticked study options in their fixed order, then "(Large)" for a
  // site of more than 2 lanes. Nothing ticked leaves the stem as it stands, so
  // a pin nobody has said anything about exports as plain "ATR-001".
  //
  // Minus whatever the ATR folder already says, for a pin filed in it: four
  // counters all doing Volume and Class sit in "ATR (Volume Class)" and are
  // named ATR-001 to ATR-004, and the one also doing Speed is "ATR-004 Speed"
  // — the difference, which is the only part worth reading twice. A pin filed
  // in a client's own folder is under no such heading and keeps every word.
  return name + atrOptionsTail(p, inStudyFolder(p) ? hoisted : []);
}

const emptyCounts = (): Record<Pin["type"], number> => ({
  TMC: 0,
  ATR: 0,
  DWY: 0,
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
  // Over the whole list, once: what the ATR folder says for all of them is
  // what none of them has to repeat. Worked out here rather than per pin so
  // every name in one document is written against the same answer.
  const hoisted = sharedAtrOptions(pins);
  return pins.map((p) => {
    // Every pin takes its place in the run, the ones carrying a client's own id
    // included: that id rides along in the name, it does not stand in for the
    // number, so three imported as 821007, 821014, 821017 are still
    // ATR-001, ATR-002, ATR-003.
    counters[p.type] += 1;
    return nameFor(p, p.seq && p.seq > 0 ? p.seq : counters[p.type], hoisted);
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
const EXPORT_SUFFIX = /\.(kmz|kml|csv)\s*$/i;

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
