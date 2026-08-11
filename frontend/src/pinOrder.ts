/**
 * Ordering + numbering helpers for the Location details list.
 *
 * The list is kept sorted by each pin's visible "-NNN" number, but a manual
 * drag overrides that: dragging reorders the pins and rewrites their numbers so
 * the drag order becomes the numbering. Numbers are owned per pin (`Pin.seq`),
 * so a delete or an import can leave gaps in the run.
 *
 * Typing a number into a pin's export name is the same gesture as dragging it
 * there (see applyTypedNumber): the pin moves to that slot and the pins it
 * displaces shift to close the gap, rather than two pins wearing one number.
 */
import type { MapCamera, Pin, PinType } from "./types";
import { buildNames, seqInName, visibleSeq, withSeqInName } from "./naming";

const TYPES: PinType[] = ["TMC", "ATR", "OTHER", "SOURCE"];

const zeroPerType = (): Record<PinType, number> => ({
  TMC: 0,
  ATR: 0,
  OTHER: 0,
  SOURCE: 0,
});

/** A pin's sort key: its visible sequence number, falling back to its seq. */
function orderKey(pin: Pin, name: string): number {
  return visibleSeq(pin, name) ?? pin.seq ?? 0;
}

/**
 * Sort pins by their visible number *within* each type group, leaving the slots
 * that each type occupies untouched — so TMC/ATR/OTHER stay interleaved exactly
 * as they were and only the pins inside a type shuffle into numeric order.
 */
export function sortWithinTypes(pins: Pin[]): Pin[] {
  const names = buildNames(pins);
  const slots: Record<PinType, number[]> = { TMC: [], ATR: [], OTHER: [], SOURCE: [] };
  pins.forEach((_, i) => slots[pins[i].type].push(i));
  for (const t of TYPES) {
    slots[t].sort(
      (a, b) => orderKey(pins[a], names[a]) - orderKey(pins[b], names[b]) || a - b,
    );
  }
  const cursor = zeroPerType();
  return pins.map((p) => pins[slots[p.type][cursor[p.type]++]]);
}

/**
 * Renumber every pin 1..n within its type group, in current array order, and
 * rewrite the "-NNN" in any manual name override to match. Used after a drag so
 * the manual order becomes the numbering, and when a whole list is (re)seeded.
 */
export function renumberByOrder(pins: Pin[]): Pin[] {
  const counters = zeroPerType();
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
  const counters = zeroPerType();
  return pins.map((p, i) => {
    const fallback = (counters[p.type] += 1);
    return { ...p, seq: visibleSeq(p, names[i]) ?? fallback };
  });
}

/** The next free sequence number for a new pin of the given type. */
export function nextSeq(pins: Pin[], type: PinType): number {
  const max = pins.reduce((m, p) => (p.type === type ? Math.max(m, p.seq ?? 0) : m), 0);
  return max + 1;
}

/**
 * Sync every pin's seq to its current visible number, then sort within types.
 * Used after a study-type change (single or bulk), where pins arrive in a new
 * group carrying their own numbers and have to be sorted back into place.
 */
export function commitNumbers(pins: Pin[]): Pin[] {
  const names = buildNames(pins);
  const synced = pins.map((p, i) => {
    const n = visibleSeq(p, names[i]);
    return n != null && n !== p.seq ? { ...p, seq: n } : p;
  });
  return sortWithinTypes(synced);
}

/**
 * Commit the number typed into one pin's export name as a *move*: the pin takes
 * that slot within its type group and everything it displaces shifts up or down
 * to close the gap it left, exactly as dragging it there would. The list is then
 * renumbered in order, so numbering TMC-001 as 003 leaves 001/002/003 rather
 * than two pins claiming 003.
 *
 * Editing anything else about the name — or retyping the number a pin already
 * has — leaves the order (and any gaps in the numbering) untouched.
 */
export function applyTypedNumber(pins: Pin[], id: string): Pin[] {
  const index = pins.findIndex((p) => p.id === id);
  if (index < 0) return pins;
  const typed = visibleSeq(pins[index], buildNames(pins)[index]);
  if (typed == null || typed === pins[index].seq) return pins;

  // Only the slots this type occupies take part, so TMC/ATR/OTHER stay
  // interleaved exactly as they were and the move is felt within one group.
  const slots: number[] = [];
  pins.forEach((p, i) => {
    if (p.type === pins[index].type) slots.push(i);
  });
  const from = slots.indexOf(index);
  const to = Math.max(0, Math.min(typed - 1, slots.length - 1));
  // Already in the slot it asked for: nothing moves, but the run still
  // renumbers so the typed number is the one the pin ends up wearing.
  if (to === from) return renumberByOrder(pins);

  const order = slots.slice();
  order.splice(to, 0, ...order.splice(from, 1));
  const next = [...pins];
  slots.forEach((slot, k) => (next[slot] = pins[order[k]]));
  return renumberByOrder(next);
}

/**
 * Bring every camera's number along with the pin it belongs to.
 *
 * A camera is filed under the pin whose number it carries — CAM-002 exports
 * under the pin numbered 002 — and pins are renumbered all the time: retyping a
 * TMC-001 to ATR sends it to the end of the ATR run, a drag rewrites the order,
 * a typed number moves a pin and shifts the rest along. Left alone, the camera
 * would keep pointing at a number that now belongs to a different location.
 *
 * Only the number is rewritten, so a camera named something of the analyst's own
 * keeps that name and only its digits follow. A camera belonging to no pin — one
 * placed on an empty map, one uploaded in a client's file — is never touched.
 */
export function followPinNumbers(pins: Pin[], cameras: MapCamera[]): MapCamera[] {
  if (cameras.length === 0) return cameras;
  const names = buildNames(pins);
  const seqByPin = new Map(pins.map((p, i) => [p.id, seqInName(names[i])]));
  let changed = false;
  const next = cameras.map((camera) => {
    // A pin that has since been deleted leaves its camera as it stands: the
    // numbers a delete leaves behind are sticky, so nothing has taken it over.
    const seq = camera.pinId ? seqByPin.get(camera.pinId) : null;
    if (seq == null) return camera;
    const name = withSeqInName(camera.name, seq);
    if (name === camera.name) return camera;
    changed = true;
    return { ...camera, name };
  });
  return changed ? next : cameras;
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
