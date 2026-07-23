import { describe, expect, it } from "vitest";
import { buildNames } from "./naming";
import { commitNumbers, movePin, nextSeq, renumberByOrder, seedSeqs } from "./pinOrder";
import { newPin } from "./types";
import type { Pin, PinType } from "./types";

let counter = 0;
/** A pin with a stable id (so reorder-by-id is testable) plus any overrides. */
function pin(overrides: Partial<Pin> & { type?: PinType } = {}): Pin {
  return { ...newPin(0, 0, "orig", "blue"), id: `p${counter++}`, ...overrides };
}

const namesOf = (pins: Pin[]) => buildNames(pins);

describe("commitNumbers — auto-sort by the typed number", () => {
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

describe("movePin — a drag renumbers to match the new order", () => {
  it("moves the dragged pin to its index and renumbers 1..n", () => {
    const a = pin({ type: "TMC", seq: 2 });
    const b = pin({ type: "TMC", seq: 3 });
    const c = pin({ type: "TMC", seq: 4, nameOverride: "TMC-004" });
    // Drag c (index 2) to the top (index 0).
    const result = movePin([a, b, c], 2, 0);
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002", "TMC-003"]);
    expect(result.map((p) => p.id)).toEqual([c.id, a.id, b.id]);
  });

  it("rewrites the '-NNN' inside a manual override to match the new position", () => {
    const a = pin({ type: "TMC", seq: 1, nameOverride: "TMC-001 6HR (2 PERSON)" });
    const b = pin({ type: "TMC", seq: 2 });
    const result = movePin([a, b], 0, 1); // move a below b
    expect(namesOf(result)).toEqual(["TMC-001", "TMC-002 6HR (2 PERSON)"]);
  });

  it("clamps out-of-range indices and no-ops when nothing moves", () => {
    const a = pin({ type: "TMC", seq: 1 });
    const b = pin({ type: "TMC", seq: 2 });
    expect(movePin([a, b], 0, 0)).toEqual([a, b]);
    expect(movePin([a, b], 5, 0)).toEqual([a, b]);
    // toIndex past the end clamps to the last slot.
    expect(movePin([a, b], 0, 9).map((p) => p.id)).toEqual([b.id, a.id]);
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

  it("nextSeq is one past the highest seq of that type", () => {
    const pins = [pin({ type: "TMC", seq: 1 }), pin({ type: "TMC", seq: 4 }), pin({ type: "ATR", seq: 9 })];
    expect(nextSeq(pins, "TMC")).toBe(5);
    expect(nextSeq(pins, "ATR")).toBe(10);
    expect(nextSeq(pins, "OTHER")).toBe(1);
  });
});
