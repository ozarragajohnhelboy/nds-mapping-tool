import { describe, expect, it } from "vitest";
import { buildNames } from "./naming";
import {
  applyTypedNumber,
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

  it("clamps a number past the end of the group to the last slot", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "TMC-099" });
    const b = pin({ type: "TMC", seq: 2 });
    const result = applyTypedNumber([a, b], a.id);
    expect(result.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002"]);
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

// ── Pins numbered by the client's own Custom ID ─────────────────────────────
// A route imported with a Custom ID is named by it — ATR-821007 — and so holds
// no place in the app's counter run: it is never renumbered, and it never uses
// up a number the app would otherwise deal out.

describe("a pin numbered by a Custom ID stays out of the run", () => {
  const routePin = (customId: string) => pin({ type: "ATR", customId });

  it("leaves ATR-001 free on a map imported entirely with Custom IDs", () => {
    const pins = [routePin("821007"), routePin("821014"), routePin("821017")];
    expect(nextSeq(pins, "ATR")).toBe(1);
    expect(namesOf(pins)).toEqual(["ATR-821007", "ATR-821014", "ATR-821017"]);
  });

  it("gives the next pin dropped on that map 001, and the one after it 002", () => {
    const imported = [routePin("821007"), routePin("821014")];
    const first = pin({ type: "ATR", seq: nextSeq(imported, "ATR") });
    const withFirst = [...imported, first];
    const second = pin({ type: "ATR", seq: nextSeq(withFirst, "ATR") });
    expect(namesOf([...withFirst, second])).toEqual([
      "ATR-821007",
      "ATR-821014",
      "ATR-001",
      "ATR-002",
    ]);
  });

  it("is passed over when a drag renumbers the list", () => {
    const pins = renumberByOrder([
      routePin("821007"),
      pin({ type: "ATR" }),
      routePin("821014"),
      pin({ type: "ATR" }),
    ]);
    expect(pins.map((p) => p.seq)).toEqual([undefined, 1, undefined, 2]);
    expect(namesOf(pins)).toEqual(["ATR-821007", "ATR-001", "ATR-821014", "ATR-002"]);
  });

  it("drops a number it was somehow already carrying", () => {
    expect(renumberByOrder([{ ...pin({ type: "ATR", customId: "821007" }), seq: 5 }])[0].seq)
      .toBeUndefined();
  });

  it("is not given one by seedSeqs either", () => {
    const pins = seedSeqs([routePin("821007"), pin({ type: "ATR" })]);
    expect(pins.map((p) => p.seq)).toEqual([undefined, 1]);
  });

  it("is not shifted aside to make room for a pin joining the run", () => {
    const pins = shiftSeqsFrom([routePin("821007"), pin({ type: "ATR", seq: 1 })], "ATR", 1);
    expect(pins.map((p) => p.seq)).toEqual([undefined, 2]);
  });

  it("does not move when the analyst edits its name", () => {
    // The id is in the name, so committing an edited name must not read as a
    // demand to be pin 821007 and renumber every ATR behind it.
    const target = routePin("821007");
    const pins = [target, pin({ type: "ATR", seq: 1 }), pin({ type: "ATR", seq: 2 })];
    const edited = pins.map((p) =>
      p.id === target.id ? { ...p, nameOverride: "ATR-821007 48-HR VOLUME" } : p,
    );
    expect(applyTypedNumber(edited, target.id)).toBe(edited);
  });

  it("keeps its id, and its name, through a study type change", () => {
    const retyped = { ...routePin("821007"), type: "TMC" as PinType };
    expect(namesOf([retyped])).toEqual(["TMC-821007"]);
  });
});
