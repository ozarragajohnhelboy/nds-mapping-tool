/**
 * Live name preview — MUST stay in sync with backend/app/naming.py, which is
 * the source of truth used for the exported KMZ. The rules are ported from
 * buildName() in the original mapping_tool_v3.0.html macro.
 */
import type { Pin } from "./types";

export const pad = (n: number): string => String(n).padStart(3, "0");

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

  const prefix = p.label.trim() || p.type;
  const automaticSuffix = pad(n);
  let name = `${prefix}-${automaticSuffix}`;

  if (p.type === "TMC") {
    const duration = p.tmcDuration.trim();
    if (duration) name += ` ${duration}`;
    if (p.persons > 1) name += ` (${p.persons} PERSON)`;
    return name;
  }

  if (p.type === "OTHER") {
    const suffix = p.otherSuffix.trim().replace(/^-+/, "") || automaticSuffix;
    return `${prefix}-${suffix}`;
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

/**
 * Final KML name for every pin. The "-NNN" number is the pin's own `seq` when
 * it has one (so numbers can be sticky and leave gaps as the list is reordered);
 * pins without a seq fall back to their position within the type group, matching
 * the original list-order numbering.
 */
export function buildNames(pins: Pin[]): string[] {
  const counters: Record<Pin["type"], number> = { TMC: 0, ATR: 0, OTHER: 0 };
  return pins.map((p) => {
    counters[p.type] += 1;
    return nameFor(p, p.seq && p.seq > 0 ? p.seq : counters[p.type]);
  });
}

export function countByType(pins: Pin[]): Record<Pin["type"], number> {
  const counts: Record<Pin["type"], number> = { TMC: 0, ATR: 0, OTHER: 0 };
  for (const p of pins) counts[p.type] += 1;
  return counts;
}
