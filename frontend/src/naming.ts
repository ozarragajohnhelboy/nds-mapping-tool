/**
 * Live name preview — MUST stay in sync with backend/app/naming.py, which is
 * the source of truth used for the exported KMZ. The rules are ported from
 * buildName() in the original mapping_tool_v3.0.html macro.
 */
import type { Pin } from "./types";

const pad = (n: number): string => String(n).padStart(3, "0");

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

/** Final KML name for every pin, numbered within its type group in list order. */
export function buildNames(pins: Pin[]): string[] {
  const counters: Record<Pin["type"], number> = { TMC: 0, ATR: 0, OTHER: 0 };
  return pins.map((p) => {
    counters[p.type] += 1;
    return nameFor(p, counters[p.type]);
  });
}

export function countByType(pins: Pin[]): Record<Pin["type"], number> {
  const counts: Record<Pin["type"], number> = { TMC: 0, ATR: 0, OTHER: 0 };
  for (const p of pins) counts[p.type] += 1;
  return counts;
}
