/**
 * Ordering + numbering helpers for the Location details list.
 *
 * The list is kept sorted by each pin's visible "-NNN" number, but a manual
 * drag overrides that: dragging reorders the pins and rewrites their numbers so
 * the drag order becomes the numbering. Numbers are owned per pin (`Pin.seq`),
 * so editing one pin's number re-sorts only that pin and can leave a gap — the
 * others keep the numbers they already had.
 */
import type { Pin, PinType } from "./types";
import { buildNames, seqInName, withSeqInName } from "./naming";

const TYPES: PinType[] = ["TMC", "ATR", "OTHER"];

/** A pin's sort key: its visible sequence number, falling back to its seq. */
function orderKey(pin: Pin, name: string): number {
  return seqInName(name) ?? pin.seq ?? 0;
}

/**
 * Sort pins by their visible number *within* each type group, leaving the slots
 * that each type occupies untouched — so TMC/ATR/OTHER stay interleaved exactly
 * as they were and only the pins inside a type shuffle into numeric order.
 */
export function sortWithinTypes(pins: Pin[]): Pin[] {
  const names = buildNames(pins);
  const slots: Record<PinType, number[]> = { TMC: [], ATR: [], OTHER: [] };
  pins.forEach((_, i) => slots[pins[i].type].push(i));
  for (const t of TYPES) {
    slots[t].sort(
      (a, b) => orderKey(pins[a], names[a]) - orderKey(pins[b], names[b]) || a - b,
    );
  }
  const cursor: Record<PinType, number> = { TMC: 0, ATR: 0, OTHER: 0 };
  return pins.map((p) => pins[slots[p.type][cursor[p.type]++]]);
}

/**
 * Renumber every pin 1..n within its type group, in current array order, and
 * rewrite the "-NNN" in any manual name override to match. Used after a drag so
 * the manual order becomes the numbering, and when a whole list is (re)seeded.
 */
export function renumberByOrder(pins: Pin[]): Pin[] {
  const counters: Record<PinType, number> = { TMC: 0, ATR: 0, OTHER: 0 };
  return pins.map((p) => {
    const seq = (counters[p.type] += 1);
    const nameOverride = p.nameOverride.trim()
      ? withSeqInName(p.nameOverride, seq)
      : p.nameOverride;
    return { ...p, seq, nameOverride };
  });
}

/**
 * Assign each pin a seq taken from its current visible number (so imported gap
 * numbers survive), falling back to its position within the type group. Unlike
 * renumberByOrder this never rewrites an override — it only seeds seq.
 */
export function seedSeqs(pins: Pin[]): Pin[] {
  const names = buildNames(pins);
  const counters: Record<PinType, number> = { TMC: 0, ATR: 0, OTHER: 0 };
  return pins.map((p, i) => {
    const fallback = (counters[p.type] += 1);
    return { ...p, seq: seqInName(names[i]) ?? fallback };
  });
}

/** The next free sequence number for a new pin of the given type. */
export function nextSeq(pins: Pin[], type: PinType): number {
  const max = pins.reduce((m, p) => (p.type === type ? Math.max(m, p.seq ?? 0) : m), 0);
  return max + 1;
}

/**
 * Sync every pin's seq to its current visible number, then sort within types.
 * Called when an export-name edit is committed so the typed number takes effect.
 */
export function commitNumbers(pins: Pin[]): Pin[] {
  const names = buildNames(pins);
  const synced = pins.map((p, i) => {
    const n = seqInName(names[i]);
    return n != null && n !== p.seq ? { ...p, seq: n } : p;
  });
  return sortWithinTypes(synced);
}

/**
 * Move the pin at `fromIndex` to `toIndex` (the insertion index once it has been
 * lifted out), then renumber. Used by the pointer drag, which works in indices.
 */
export function movePin(pins: Pin[], fromIndex: number, toIndex: number): Pin[] {
  if (fromIndex < 0 || fromIndex >= pins.length) return pins;
  const to = Math.max(0, Math.min(toIndex, pins.length - 1));
  if (to === fromIndex) return pins;
  const next = [...pins];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(to, 0, moved);
  return renumberByOrder(next);
}
