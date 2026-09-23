/**
 * Ordering + numbering helpers for the Location details list.
 *
 * The list is kept sorted by each pin's visible "-NNN" number, but a manual
 * drag overrides that: dragging reorders the pins and rewrites their numbers so
 * the drag order becomes the numbering. Numbers are owned per pin (`Pin.seq`),
 * so an import can bring gap numbers of its own in with it — but a delete never
 * leaves one behind: the group it emptied a slot in closes up (closeSeqGaps),
 * so the run always reads 001, 002, 003 down the list.
 *
 * A pin carrying the client's own Custom ID takes part like any other: the id
 * is a tag on its name — "TMC-001 ABC-12345" — not its number, so dragging it
 * up the list renumbers it to TMC-002 and carries the id along untouched.
 *
 * Typing a number into a pin's export name is the same gesture as dragging it
 * there (see applyTypedNumber): the pin moves to that slot and the pins it
 * displaces shift to close the gap, rather than two pins wearing one number.
 */
import type { MapCamera, Pin, PinType } from "./types";
import { buildNames, visibleSeq, withSeqInName } from "./naming";

const TYPES: PinType[] = ["TMC", "ATR", "DWY", "OTHER", "SOURCE"];

const zeroPerType = (): Record<PinType, number> => ({
  TMC: 0,
  ATR: 0,
  DWY: 0,
  OTHER: 0,
  SOURCE: 0,
});

/** A pin's sort key: its visible sequence number, falling back to its seq.
 *
 *  A pin still wearing a client's own name offers no visible number, so it
 *  sorts on the seq it was seeded with. */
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
  const slots: Record<PinType, number[]> = { TMC: [], ATR: [], DWY: [], OTHER: [], SOURCE: [] };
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
 * Close the gaps a delete leaves in one or more type groups: the pins still
 * standing are renumbered 1..n within their group, in list order, and the
 * "-NNN" in any manual name override is rewritten to match.
 *
 * The run has to read straight down the list wherever it is picked up, so a
 * number is a position in the run rather than a name the pin keeps. Delete the
 * third of Route 1's ATR pins and Route 2's ATR-004 becomes ATR-003 — the count
 * carries on across the routes without a hole where the deleted pin stood.
 *
 * Only the groups named take part, so deleting an ATR never renumbers the TMCs
 * — including the gap numbers an import deliberately preserved (see seedSeqs).
 *
 * Returns the array it was given when every pin already stood at its number,
 * which is what tells `commit` there is no step to record.
 */
export function closeSeqGaps(pins: Pin[], types: PinType[]): Pin[] {
  const affected = new Set(types);
  if (affected.size === 0) return pins;
  const counters = zeroPerType();
  let changed = false;
  const next = pins.map((p) => {
    if (!affected.has(p.type)) return p;
    const seq = (counters[p.type] += 1);
    if (seq === p.seq) return p;
    changed = true;
    const nameOverride = p.nameOverride.trim()
      ? withSeqInName(p.nameOverride, seq)
      : p.nameOverride;
    return { ...p, seq, nameOverride };
  });
  return changed ? next : pins;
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

/**
 * The next free sequence number for a new pin of the given type.
 *
 * One past the highest already in that group, so a new pin lands at the end of
 * the run rather than on top of a number an imported gap has left standing
 * above it.
 */
export function nextSeq(pins: Pin[], type: PinType): number {
  const max = pins.reduce((m, p) => (p.type === type ? Math.max(m, p.seq ?? 0) : m), 0);
  return max + 1;
}

/**
 * Make room at `seq` within one type group: every pin of that type already
 * standing at that number or past it moves up one, name overrides included.
 *
 * What inserting means to a list where the numbers are the point. Used when a
 * pin joins the middle of a run rather than the end of it — a route's next
 * counter follows the last number on *that route*, so the numbers below it
 * shift rather than the new pin taking the highest number on the map.
 */
export function shiftSeqsFrom(pins: Pin[], type: PinType, seq: number): Pin[] {
  return pins.map((p) => {
    if (p.type !== type || (p.seq ?? 0) < seq) return p;
    const next = (p.seq ?? 0) + 1;
    const nameOverride = p.nameOverride.trim()
      ? withSeqInName(p.nameOverride, next)
      : p.nameOverride;
    return { ...p, seq: next, nameOverride };
  });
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
 *
 * A number past the end of the run is not a move at all: it is left alone. Ten
 * ATR pins and a name edited to read "ATR-821007" is somebody's own reference
 * for the junction, or a half-finished edit — not a request to send that pin to
 * the bottom of the list and shuffle the other nine up. Clamping it to the last
 * slot is a silent reordering of the whole run off a number nobody typed.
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
  const to = typed - 1;
  // Not a slot this run has: see above — left where it stands.
  if (to < 0 || to >= slots.length) return pins;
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
 *
 * The number is the one the pin *visibly* wears (visibleSeq), not any digits its
 * name happens to contain: a pin still called "Bon Air St 821007" is showing the
 * client's reference, not offering to be pin 821007, and a camera filed under it
 * by that would be filed under nothing anyone can find.
 */
export function followPinNumbers(pins: Pin[], cameras: MapCamera[]): MapCamera[] {
  if (cameras.length === 0) return cameras;
  const names = buildNames(pins);
  const seqByPin = new Map(pins.map((p, i) => [p.id, visibleSeq(p, names[i])]));
  let changed = false;
  const next = cameras.map((camera) => {
    // A pin that has since been deleted leaves its camera as it stands. There
    // is no pin left to take a number from, and the camera is a real piece of
    // equipment at a real spot — the analyst decides what it is filed under
    // now, by typing its label, rather than the app guessing a neighbour.
    const seq = camera.pinId ? seqByPin.get(camera.pinId) : null;
    if (seq == null) return camera;
    const name = withSeqInName(camera.name, seq);
    if (name === camera.name) return camera;
    changed = true;
    return { ...camera, name };
  });
  return changed ? next : cameras;
}

// A list drag moves *cards*, not pins — a route's card carries every pin
// standing on it — so the reorder itself lives in panelOrder.moveEntry, which
// flattens the reordered cards back into pins and renumbers from there.
