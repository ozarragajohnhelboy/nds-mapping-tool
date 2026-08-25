import { describe, expect, it } from "vitest";
import { buildNames } from "./naming";
import {
  applyTypedNumber,
  closeSeqGaps,
  commitNumbers,
  followPinNumbers,
  nextSeq,
  renumberByOrder,
  seedSeqs,
  shiftSeqsFrom,
} from "./pinOrder";
import { newCamera, newPin } from "./types";
import type { MapCamera, Pin, PinType } from "./types";

let counter = 0;
/** A pin with a stable id (so reorder-by-id is testable) plus any overrides. */
function pin(overrides: Partial<Pin> & { type?: PinType } = {}): Pin {
  return { ...newPin(0, 0, "orig", "blue"), id: `p${counter++}`, ...overrides };
}

const namesOf = (pins: Pin[]) => buildNames(pins);

describe("unclassified (SOURCE) pins keep the order they were uploaded in", () => {
  it("does not read a street name's digits as a position", () => {
    const pins = [
      pin({ type: "SOURCE", origName: "Route-66" }),
      pin({ type: "SOURCE", origName: "W 9th St" }),
      pin({ type: "SOURCE", origName: "US-1" }),
    ];
    const seeded = seedSeqs(pins);
    expect(seeded.map((p) => p.seq)).toEqual([1, 2, 3]);
    expect(commitNumbers(seeded).map((p) => p.origName)).toEqual([
      "Route-66",
      "W 9th St",
      "US-1",
    ]);
  });

  it("leaves a client's name alone when the list renumbers", () => {
    const pins = renumberByOrder([
      pin({ type: "SOURCE", origName: "Route-66" }),
      pin({ type: "TMC", nameOverride: "TMC-009" }),
    ]);
    expect(namesOf(pins)).toEqual(["Route-66", "TMC-001"]);
  });

  it("does move one an analyst has typed a number into", () => {
    const pins = seedSeqs([
      pin({ type: "SOURCE", origName: "A" }),
      pin({ type: "SOURCE", origName: "B" }),
      pin({ type: "SOURCE", origName: "C" }),
    ]);
    const edited = pins.map((p, i) => (i === 2 ? { ...p, nameOverride: "C-001" } : p));
    expect(applyTypedNumber(edited, pins[2].id).map((p) => p.origName)).toEqual([
      "C",
      "A",
      "B",
    ]);
  });
});

describe("commitNumbers — re-sort by number after a type change", () => {
  it("moves an edited pin to its numeric slot, keeping the others' numbers (gap allowed)", () => {
    // TMC-001, TMC-002, TMC-003 with the first renamed to TMC-004.
    const pins = [
      pin({ type: "TMC", seq: 1, nameOverride: "TMC-004" }),
      pin({ type: "TMC", seq: 2 }),
      pin({ type: "TMC", seq: 3 }),
    ];
    expect(namesOf(commitNumbers(pins))).toEqual(["TMC-002", "TMC-003", "TMC-004"]);
  });

  it("adopts the typed number as the pin's own seq", () => {
    const pins = [pin({ type: "TMC", seq: 1, nameOverride: "TMC-004" }), pin({ type: "TMC", seq: 2 })];
    const seqs = commitNumbers(pins).map((p) => p.seq);
    // After sorting, order is [seq 2, seq 4].
    expect(seqs).toEqual([2, 4]);
  });

  it("sorts within each type group, leaving the type interleaving untouched", () => {
    const pins = [
      pin({ type: "TMC", seq: 2 }),
      pin({ type: "ATR", seq: 1 }),
      pin({ type: "TMC", seq: 1 }),
    ];
    // The two TMC slots (0 and 2) swap; the ATR slot (1) stays put.
    expect(namesOf(commitNumbers(pins))).toEqual(["TMC-001", "ATR-001", "TMC-002"]);
  });

  it("leaves a fully custom (numberless) override where it is", () => {
    const pins = [
      pin({ type: "TMC", seq: 1, nameOverride: "Main & 5th" }),
      pin({ type: "TMC", seq: 2 }),
    ];
    expect(namesOf(commitNumbers(pins))).toEqual(["Main & 5th", "TMC-002"]);
  });
});

describe("applyTypedNumber — a typed number moves the pin to that slot", () => {
  it("moves a pin down the list, shifting the ones it passed up a number", () => {
    // TMC-001 renamed to TMC-003: it lands third, and 003/002 become 002/001.
    const a = pin({ type: "TMC", seq: 1, nameOverride: "TMC-003" });
    const b = pin({ type: "TMC", seq: 2 });
    const c = pin({ type: "TMC", seq: 3 });
    const result = applyTypedNumber([a, b, c], a.id);
    expect(result.map((p) => p.id)).toEqual([b.id, c.id, a.id]);
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002", "TMC-003"]);
  });

  it("moves a pin up the list, shifting the ones it displaced down a number", () => {
    // TMC-003 renamed to TMC-001: it lands first, and 001/002 become 002/003.
    const a = pin({ type: "TMC", seq: 1 });
    const b = pin({ type: "TMC", seq: 2 });
    const c = pin({ type: "TMC", seq: 3, nameOverride: "TMC-001" });
    const result = applyTypedNumber([a, b, c], c.id);
    expect(result.map((p) => p.id)).toEqual([c.id, a.id, b.id]);
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002", "TMC-003"]);
  });

  it("shuffles only within the edited pin's own type group", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "TMC-002" });
    const x = pin({ type: "ATR", seq: 1 });
    const b = pin({ type: "TMC", seq: 2 });
    const result = applyTypedNumber([a, x, b], a.id);
    // The two TMC slots (0 and 2) swap occupants; the ATR slot (1) is untouched.
    expect(result.map((p) => p.id)).toEqual([b.id, x.id, a.id]);
    expect(namesOf(result)).toEqual(["TMC-001", "ATR-001", "TMC-002"]);
  });

  // Was: clamped to the last slot, so "TMC-099" on a run of two silently swapped
  // the pair. A number the run has no slot for is a typo, a client's own
  // reference or a half-finished edit — not a request to move to the bottom.
  it("leaves the list alone for a number past the end of the group", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "TMC-099" });
    const b = pin({ type: "TMC", seq: 2 });
    const pins = [a, b];
    expect(applyTypedNumber(pins, a.id)).toBe(pins);
  });

  it("keeps the rest of the typed name, renumbering only the '-NNN'", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "MAIN & 5TH-002 6HR" });
    const b = pin({ type: "TMC", seq: 2 });
    const result = applyTypedNumber([a, b], a.id);
    expect(namesOf(result)).toEqual(["TMC-001", "MAIN & 5TH-002 6HR"]);
  });

  it("closes the numbering gap when the typed number is the slot already held", () => {
    // 001, 005 — typing 002 on the second pin leaves it second and compacts.
    const a = pin({ type: "TMC", seq: 1 });
    const b = pin({ type: "TMC", seq: 5, nameOverride: "TMC-002" });
    const result = applyTypedNumber([a, b], b.id);
    expect(result.map((p) => p.id)).toEqual([a.id, b.id]);
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002"]);
  });

  it("leaves the list untouched for an unchanged number or a numberless name", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "Main & 5th" });
    const b = pin({ type: "TMC", seq: 2, nameOverride: "TMC-002 6HR" });
    const pins = [a, b];
    expect(applyTypedNumber(pins, a.id)).toBe(pins);
    expect(applyTypedNumber(pins, b.id)).toBe(pins);
    expect(applyTypedNumber(pins, "gone")).toBe(pins);
  });
});

/**
 * The reported bug: a name edited to carry a number the run does not have —
 * "ATR-821007", the client's own reference typed in place of the position, or a
 * half-finished "ATR-8" — used to be clamped to the last slot. Twelve routes
 * became "rename ATR-001 and watch it drop to ATR-012 while Route 002 is
 * promoted to the top". A number the run has no slot for is not a move.
 */
describe("applyTypedNumber — a number the run has no slot for", () => {
  const run = (n: number) =>
    Array.from({ length: n }, (_, i) => pin({ type: "ATR", seq: i + 1 }));

  it("leaves the list alone when the typed number is past the end", () => {
    const pins = run(12);
    const edited = pins.map((p, i) =>
      i === 0 ? { ...p, nameOverride: "ATR-821007" } : p,
    );
    // Not moved to the bottom, and nothing below it promoted a slot.
    expect(applyTypedNumber(edited, pins[0].id)).toBe(edited);
  });

  it("leaves it alone for a number just past the last slot, too", () => {
    const pins = run(3);
    const edited = pins.map((p, i) => (i === 0 ? { ...p, nameOverride: "ATR-004" } : p));
    expect(applyTypedNumber(edited, pins[0].id)).toBe(edited);
  });

  it("still moves the pin for a number the run does have", () => {
    const pins = run(3);
    const edited = pins.map((p, i) => (i === 0 ? { ...p, nameOverride: "ATR-003" } : p));
    const moved = applyTypedNumber(edited, pins[0].id);
    expect(moved.map((p) => p.id)).toEqual([pins[1].id, pins[2].id, pins[0].id]);
  });
});

describe("seedSeqs — imported numbers survive", () => {
  it("takes each pin's number from its imported name, gaps included", () => {
    const pins = [
      pin({ type: "TMC", nameOverride: "TMC-005" }),
      pin({ type: "TMC", nameOverride: "TMC-002" }),
    ];
    expect(seedSeqs(pins).map((p) => p.seq)).toEqual([5, 2]);
  });

  it("falls back to position within the type group when a name has no number", () => {
    const pins = [pin({ type: "ATR" }), pin({ type: "TMC" }), pin({ type: "ATR" })];
    expect(seedSeqs(pins).map((p) => p.seq)).toEqual([1, 1, 2]);
  });
});

/**
 * The run has to read 001, 002, 003 straight down the list, so removing a pin
 * pulls the ones below it up rather than leaving the number it wore empty.
 * Deleting is the only gesture that does this by itself — the numbers are still
 * a position in the run, not something a pin owns.
 */
describe("closeSeqGaps — a delete pulls the rest of the run up", () => {
  it("renumbers the group 1..n in list order", () => {
    // Route 1 counted ATR-001..003, Route 2 carried on at ATR-004; 003 is gone.
    const pins = [pin({ type: "ATR", seq: 1 }), pin({ type: "ATR", seq: 2 }), pin({ type: "ATR", seq: 4 })];
    expect(namesOf(closeSeqGaps(pins, ["ATR"]))).toEqual(["ATR-001", "ATR-002", "ATR-003"]);
  });

  it("closes a gap left in the middle of the run", () => {
    // ATR-002 deleted instead: 001 stays, and 003/004 become 002/003.
    const pins = [pin({ type: "ATR", seq: 1 }), pin({ type: "ATR", seq: 3 }), pin({ type: "ATR", seq: 4 })];
    expect(closeSeqGaps(pins, ["ATR"]).map((p) => p.seq)).toEqual([1, 2, 3]);
  });

  it("closes a TMC run the same way — the rule is not ATR-only", () => {
    // TMC-001, TMC-002, TMC-003 with the middle one deleted.
    const pins = [pin({ type: "TMC", seq: 1 }), pin({ type: "TMC", seq: 3 })];
    expect(namesOf(closeSeqGaps(pins, ["TMC"]))).toEqual(["TMC-001", "TMC-002"]);
  });

  it("leaves every other type group untouched, imported gaps included", () => {
    const pins = [
      pin({ type: "TMC", seq: 2 }),
      pin({ type: "ATR", seq: 3 }),
      pin({ type: "TMC", seq: 7 }),
    ];
    expect(closeSeqGaps(pins, ["ATR"]).map((p) => p.seq)).toEqual([2, 1, 7]);
  });

  it("rewrites the '-NNN' inside a manual override to match", () => {
    const pins = closeSeqGaps(
      [pin({ type: "ATR", seq: 2, nameOverride: "ATR-002 48-HR VOLUME" })],
      ["ATR"],
    );
    expect(namesOf(pins)).toEqual(["ATR-001 48-HR VOLUME"]);
  });

  it("hands back the same array when the run has no gap in it", () => {
    const pins = [pin({ type: "ATR", seq: 1 }), pin({ type: "ATR", seq: 2 })];
    expect(closeSeqGaps(pins, ["ATR"])).toBe(pins);
    expect(closeSeqGaps(pins, [])).toBe(pins);
  });
});

describe("renumberByOrder + nextSeq", () => {
  it("numbers 1..n within each type group in array order", () => {
    const pins = [pin({ type: "TMC" }), pin({ type: "ATR" }), pin({ type: "TMC" })];
    expect(renumberByOrder(pins).map((p) => p.seq)).toEqual([1, 1, 2]);
  });

  it("rewrites the '-NNN' inside a manual override to match the new position", () => {
    const pins = renumberByOrder([
      pin({ type: "TMC", seq: 2 }),
      pin({ type: "TMC", seq: 1, nameOverride: "TMC-001 6HR (2 PERSON)" }),
    ]);
    expect(namesOf(pins)).toEqual(["TMC-001", "TMC-002 6HR (2 PERSON)"]);
  });

  it("nextSeq is one past the highest seq of that type", () => {
    const pins = [pin({ type: "TMC", seq: 1 }), pin({ type: "TMC", seq: 4 }), pin({ type: "ATR", seq: 9 })];
    expect(nextSeq(pins, "TMC")).toBe(5);
    expect(nextSeq(pins, "ATR")).toBe(10);
    expect(nextSeq(pins, "OTHER")).toBe(1);
  });
});

/**
 * A pin joining the middle of a run rather than the end of it — the next
 * counter on a route, which follows the last number on *that* route however
 * far the map's numbering has run on past it.
 */
describe("shiftSeqsFrom — making room in the middle of a run", () => {
  it("moves the pins at that number and past it up one", () => {
    const pins = [
      pin({ type: "ATR", seq: 3 }),
      pin({ type: "ATR", seq: 4 }),
      pin({ type: "ATR", seq: 5 }),
    ];
    expect(shiftSeqsFrom(pins, "ATR", 4).map((p) => p.seq)).toEqual([3, 5, 6]);
  });

  it("leaves the other type groups where they are", () => {
    const pins = [pin({ type: "ATR", seq: 2 }), pin({ type: "TMC", seq: 2 })];
    expect(shiftSeqsFrom(pins, "ATR", 2).map((p) => p.seq)).toEqual([3, 2]);
  });

  it("rewrites the '-NNN' inside a manual override with it", () => {
    const pins = [pin({ type: "ATR", seq: 4, nameOverride: "MAIN ST-004 48-HR" })];
    expect(namesOf(shiftSeqsFrom(pins, "ATR", 4))).toEqual(["MAIN ST-005 48-HR"]);
  });
});

/**
 * The export files a camera under the pin whose number it carries, so a camera
 * has to be renumbered whenever its pin is — otherwise it quietly files under
 * whichever other location has inherited the number it is still wearing.
 */
describe("followPinNumbers — a camera keeps up with its pin", () => {
  const camera = (name: string, pinId: string): MapCamera => ({
    ...newCamera(0, 0, name, pinId),
    id: `cam-${name}`,
  });

  it("renumbers a camera when its pin is retyped into another group", () => {
    // The reported case: a TMC-001 with a CAM-001 beside it, retyped to ATR
    // where an ATR-001 already stands. The pin becomes ATR-002, so does the cam.
    const first = pin({ type: "ATR", seq: 1 });
    const retyped = pin({ type: "ATR", seq: 2 });
    const cameras = [camera("CAM-001", retyped.id)];
    expect(followPinNumbers([first, retyped], cameras).map((c) => c.name)).toEqual(["CAM-002"]);
  });

  it("follows the run closing up behind a deleted pin", () => {
    // Route 2's ATR-004 becomes ATR-003 when Route 1 loses one, so the camera
    // placed beside it has to become CAM-003 or it files under the wrong stop.
    const kept = pin({ type: "ATR", seq: 4 });
    const closed = closeSeqGaps([pin({ type: "ATR", seq: 1 }), pin({ type: "ATR", seq: 2 }), kept], [
      "ATR",
    ]);
    expect(followPinNumbers(closed, [camera("CAM-004", kept.id)])[0].name).toBe("CAM-003");
  });

  it("follows a reorder, both ways at once", () => {
    const a = pin({ type: "ATR", seq: 1 });
    const b = pin({ type: "ATR", seq: 2 });
    const cameras = [camera("CAM-001", a.id), camera("CAM-002", b.id)];
    // The two pins swap places in the list and renumber; the cameras swap with
    // them rather than staying pointed at each other's locations.
    const swapped = renumberByOrder([b, a]);
    expect(followPinNumbers(swapped, cameras).map((c) => c.name)).toEqual(["CAM-002", "CAM-001"]);
  });

  it("rewrites only the number, so a name of the analyst's own survives", () => {
    const p = pin({ type: "ATR", seq: 4 });
    expect(followPinNumbers([p], [camera("NE corner-001", p.id)])[0].name).toBe("NE corner-004");
  });

  it("leaves a camera that belongs to no pin alone", () => {
    const p = pin({ type: "ATR", seq: 4 });
    const cameras = [camera("CAM-001", "")];
    // Same array back, so no history step is recorded for a change that isn't one.
    expect(followPinNumbers([p], cameras)).toBe(cameras);
  });

  it("leaves a camera whose pin has been deleted wearing its number", () => {
    // Deleting a pin leaves its number unused rather than renumbering the rest,
    // so nothing has taken the camera's number over.
    const cameras = [camera("CAM-003", "deleted-pin")];
    expect(followPinNumbers([pin({ type: "ATR", seq: 1 })], cameras)).toBe(cameras);
  });
});

// ── Pins tagged with the client's own Custom ID ─────────────────────────────
// A location imported with a Custom ID wears it after the number the app gave
// it, separated by a space — "ATR-001 821007" — and takes part in the ordering
// exactly like any other pin. Dragging it renumbers it; the id rides along.

describe("a pin tagged with a Custom ID is numbered like any other", () => {
  const taggedPin = (customId: string) => pin({ type: "ATR", customId });

  it("numbers a map imported entirely with Custom IDs from 001", () => {
    const pins = [taggedPin("821007"), taggedPin("821014"), taggedPin("821017")];
    expect(namesOf(pins)).toEqual([
      "ATR-001 821007",
      "ATR-002 821014",
      "ATR-003 821017",
    ]);
  });

  it("carries on the run for the next pin dropped on that map", () => {
    const imported = seedSeqs([taggedPin("821007"), taggedPin("821014")]);
    const next = pin({ type: "ATR", seq: nextSeq(imported, "ATR") });
    expect(namesOf([...imported, next])).toEqual([
      "ATR-001 821007",
      "ATR-002 821014",
      "ATR-003",
    ]);
  });

  it("is renumbered along with the rest when a drag reorders the list", () => {
    const pins = renumberByOrder([
      taggedPin("821007"),
      pin({ type: "ATR" }),
      taggedPin("821014"),
      pin({ type: "ATR" }),
    ]);
    expect(pins.map((p) => p.seq)).toEqual([1, 2, 3, 4]);
    expect(namesOf(pins)).toEqual([
      "ATR-001 821007",
      "ATR-002",
      "ATR-003 821014",
      "ATR-004",
    ]);
  });

  // The heart of what the change is for: the card moves, the number follows the
  // card, and the id stays with the location it identifies.
  it("takes its number from its new slot and its id from itself after a drag", () => {
    const first = taggedPin("821007");
    const second = taggedPin("821014");
    expect(namesOf(renumberByOrder([second, first]))).toEqual([
      "ATR-001 821014",
      "ATR-002 821007",
    ]);
  });

  it("is seeded a number by seedSeqs like any other pin", () => {
    const pins = seedSeqs([taggedPin("821007"), pin({ type: "ATR" })]);
    expect(pins.map((p) => p.seq)).toEqual([1, 2]);
  });

  it("is shifted aside to make room for a pin joining the run", () => {
    const pins = shiftSeqsFrom(
      [{ ...taggedPin("821007"), seq: 1 }, pin({ type: "ATR", seq: 2 })],
      "ATR",
      1,
    );
    expect(pins.map((p) => p.seq)).toEqual([2, 3]);
  });

  it("moves when the analyst types a new number into its name", () => {
    const target = { ...taggedPin("821007"), seq: 1 };
    const pins = [target, pin({ type: "ATR", seq: 2 }), pin({ type: "ATR", seq: 3 })];
    const edited = pins.map((p) =>
      p.id === target.id ? { ...p, nameOverride: "ATR-003 821007 48-HR VOLUME" } : p,
    );
    const moved = applyTypedNumber(edited, target.id);
    expect(moved.map((p) => p.id)).toEqual([pins[1].id, pins[2].id, target.id]);
    // The id followed the pin to its new slot rather than being renumbered.
    expect(moved[2].nameOverride).toBe("ATR-003 821007 48-HR VOLUME");
  });

  it("keeps its id, and takes the new run's number, through a study type change", () => {
    const retyped = { ...taggedPin("821007"), type: "TMC" as PinType, seq: undefined };
    expect(namesOf([retyped])).toEqual(["TMC-001 821007"]);
  });
});
