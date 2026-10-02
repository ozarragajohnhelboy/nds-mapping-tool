/**
 * Dragging a whole area or path — DEV-380 — at the level of src/shapeDrag.ts:
 * how far a drag took a shape, the shape moved by that, and one report per
 * drag, read once the drag has settled however Google got the path there.
 * An area's corners stand in for any shape's points: nothing here knows
 * which kind it is moving.
 */
import { describe, expect, it, vi } from "vitest";
import {
  movedWhole,
  ShapeMoves,
  shapeOffset,
  translatePoints,
  type MovableOverlay,
} from "../src/shapeDrag";
import type { LatLon } from "../src/types";

const SQUARE: LatLon[] = [
  { lat: 40.7005, lon: -73.9995 },
  { lat: 40.7005, lon: -74.0005 },
  { lat: 40.6995, lon: -74.0005 },
  { lat: 40.6995, lon: -73.9995 },
];

/** Each corner's offset from the first — the outline's shape, wherever it is. */
const shapeOf = (ring: LatLon[]) =>
  ring.map((corner) => ({ lat: corner.lat - ring[0].lat, lon: corner.lon - ring[0].lon }));

describe("shapeOffset", () => {
  it("is how far the ring went", () => {
    const moved = translatePoints(SQUARE, { lat: 0.002, lon: -0.003 });
    const offset = shapeOffset(SQUARE, moved)!;
    expect(offset.lat).toBeCloseTo(0.002, 12);
    expect(offset.lon).toBeCloseTo(-0.003, 12);
  });

  it("takes the middle of corners that went slightly different distances", () => {
    // Google drags in the map's projection, where the northern corners travel
    // a hair further in latitude than the southern ones.
    const moved = SQUARE.map((corner, index) => ({
      lat: corner.lat + (index < 2 ? 0.0011 : 0.0009),
      lon: corner.lon + 0.001,
    }));
    const offset = shapeOffset(SQUARE, moved)!;
    expect(offset.lat).toBeCloseTo(0.001, 12);
    expect(offset.lon).toBeCloseTo(0.001, 12);
  });

  it("is nothing for a ring that did not go anywhere", () => {
    expect(shapeOffset(SQUARE, SQUARE.map((corner) => ({ ...corner })))).toBeNull();
  });

  it("is nothing for rings that cannot be compared — a corner more is a reshape", () => {
    expect(shapeOffset(SQUARE, [...SQUARE, { lat: 40.7, lon: -74 }])).toBeNull();
    expect(shapeOffset([], [])).toBeNull();
  });
});

describe("translatePoints", () => {
  it("moves every corner by the same offset, so the shape, size and orientation hold", () => {
    const moved = translatePoints(SQUARE, { lat: -0.01, lon: 0.025 });
    expect(moved).toHaveLength(SQUARE.length);
    moved.forEach((corner, index) => {
      expect(corner.lat).toBeCloseTo(SQUARE[index].lat - 0.01, 12);
      expect(corner.lon).toBeCloseTo(SQUARE[index].lon + 0.025, 12);
    });
    shapeOf(moved).forEach((offset, index) => {
      expect(offset.lat).toBeCloseTo(shapeOf(SQUARE)[index].lat, 12);
      expect(offset.lon).toBeCloseTo(shapeOf(SQUARE)[index].lon, 12);
    });
  });

  it("leaves the ring it was handed alone", () => {
    const before = SQUARE.map((corner) => ({ ...corner }));
    translatePoints(SQUARE, { lat: 1, lon: 1 });
    expect(SQUARE).toEqual(before);
  });
});

describe("movedWhole", () => {
  const check = (to: LatLon[]) => movedWhole(SQUARE, to, shapeOffset(SQUARE, to)!);

  it("is every corner going the same way", () => {
    expect(check(translatePoints(SQUARE, { lat: 0.01, lon: -0.02 }))).toBe(true);
  });

  it("allows for the projection's few percent between northern and southern corners", () => {
    // An area the size of a county, dragged across a state at 60°N: the map
    // carries its northern corners about 3% further in latitude.
    const big = SQUARE.map((corner, index) => ({
      lat: corner.lat + (index < 2 ? 0.25 : -0.25),
      lon: corner.lon + (index === 0 || index === 3 ? 0.25 : -0.25),
    }));
    const dragged = big.map((corner, index) => ({
      lat: corner.lat + (index < 2 ? 1.03 : 1),
      lon: corner.lon + 2,
    }));
    expect(movedWhole(big, dragged, shapeOffset(big, dragged)!)).toBe(true);
  });

  it("is not one corner going on its own — that is a reshape", () => {
    const reshaped = SQUARE.map((corner, index) =>
      index === 2 ? { lat: corner.lat - 0.001, lon: corner.lon - 0.001 } : corner,
    );
    expect(check(reshaped)).toBe(false);
  });

  it("is not a ring that gained a corner", () => {
    expect(movedWhole(SQUARE, [...SQUARE, SQUARE[0]], { lat: 0.001, lon: 0 })).toBe(false);
  });
});

/** Enough of a google.maps.Polygon for a drag: listeners, and a path that can
 *  be moved the way Google moves it. */
class Overlay implements MovableOverlay {
  ring: LatLon[];
  private listeners = new Map<string, Array<() => void>>();

  constructor(ring: LatLon[]) {
    this.ring = ring.map((corner) => ({ ...corner }));
  }

  addListener(eventName: string, handler: () => void) {
    this.listeners.set(eventName, [...(this.listeners.get(eventName) ?? []), handler]);
    return {};
  }

  getPath() {
    return {
      getArray: () => this.ring.map((corner) => ({ lat: () => corner.lat, lng: () => corner.lon })),
    };
  }

  fire(eventName: string) {
    this.listeners.get(eventName)?.forEach((handler) => handler());
  }

  shift(lat: number, lon: number) {
    this.ring = translatePoints(this.ring, { lat, lon });
  }
}

/** A tracker whose "after the drag settles" runs when the test says so. */
function tracker() {
  const report = vi.fn();
  const reshaped = vi.fn();
  const onChange = vi.fn();
  const pending: Array<() => void> = [];
  const moves = new ShapeMoves({ moved: report, reshaped, changed: onChange }, (run) =>
    pending.push(run),
  );
  const settle = () => pending.splice(0).forEach((run) => run());
  return { moves, report, reshaped, onChange, settle };
}

describe("ShapeMoves", () => {
  it("reports one drag once, as how far the area went, after it has settled", () => {
    const { moves, report, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    expect(moves.isMoving("a")).toBe(true);
    expect(moves.isMoving()).toBe(true);
    // Google carries it under the pointer, frame after frame.
    overlay.shift(0.0004, 0.0001);
    overlay.shift(0.0006, 0.0002);
    overlay.fire("dragend");

    // Still the drag's until it has settled — a path event Google raises as
    // the area lands is the move's, not a reshape.
    expect(moves.isMoving("a")).toBe(true);
    expect(report).not.toHaveBeenCalled();

    settle();
    expect(moves.isMoving()).toBe(false);
    expect(report).toHaveBeenCalledTimes(1);
    const [id, by] = report.mock.calls[0];
    expect(id).toBe("a");
    expect(by.lat).toBeCloseTo(0.001, 12);
    expect(by.lon).toBeCloseTo(0.0003, 12);
  });

  it("moves an open line the same way — a path is just points that do not close", () => {
    const { moves, report, reshaped, settle } = tracker();
    const line = new Overlay([
      { lat: 40.7, lon: -74 },
      { lat: 40.701, lon: -73.998 },
    ]);
    moves.attach("path", line);

    line.fire("dragstart");
    line.shift(-0.0005, 0.0015);
    line.fire("dragend");
    settle();

    expect(reshaped).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toBe("path");
    expect(report.mock.calls[0][1].lat).toBeCloseTo(-0.0005, 12);
    expect(report.mock.calls[0][1].lon).toBeCloseTo(0.0015, 12);
  });

  it("reads where the area landed even when Google only moves the path as the drag ends", () => {
    const { moves, report, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    overlay.fire("dragend");
    overlay.shift(-0.002, 0.004);
    settle();

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][1].lat).toBeCloseTo(-0.002, 12);
    expect(report.mock.calls[0][1].lon).toBeCloseTo(0.004, 12);
  });

  it("hands on as a reshape anything that landed as one, rather than read it as a move", () => {
    const { moves, report, reshaped, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    overlay.ring[2] = { lat: 40.699, lon: -74.001 };
    overlay.fire("dragend");
    settle();

    expect(report).not.toHaveBeenCalled();
    expect(reshaped).toHaveBeenCalledTimes(1);
    expect(reshaped.mock.calls[0][0]).toBe("a");
    expect(reshaped.mock.calls[0][1][2]).toEqual({ lat: 40.699, lon: -74.001 });
  });

  it("hands on a corner gained mid-drag as a reshape too", () => {
    const { moves, report, reshaped, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    overlay.ring.splice(1, 0, { lat: 40.7008, lon: -74 });
    overlay.fire("dragend");
    settle();

    expect(report).not.toHaveBeenCalled();
    expect(reshaped).toHaveBeenCalledTimes(1);
    expect(reshaped.mock.calls[0][1]).toHaveLength(5);
  });

  it("reports nothing for a drag that came back to where it started", () => {
    const { moves, report, reshaped, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0.001);
    overlay.shift(-0.001, -0.001);
    overlay.fire("dragend");
    settle();

    expect(report).not.toHaveBeenCalled();
    expect(reshaped).not.toHaveBeenCalled();
    expect(moves.isMoving()).toBe(false);
  });

  it("says when a drag begins and when it has landed, so the canvas can repaint", () => {
    const { moves, onChange, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    expect(onChange).toHaveBeenCalledTimes(1);
    overlay.shift(0.001, 0);
    overlay.fire("dragend");
    expect(onChange).toHaveBeenCalledTimes(1);
    settle();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("keeps each area's drag to itself", () => {
    const { moves, report, settle } = tracker();
    const first = new Overlay(SQUARE);
    const second = new Overlay(translatePoints(SQUARE, { lat: 1, lon: 1 }));
    moves.attach("first", first);
    moves.attach("second", second);

    second.fire("dragstart");
    expect(moves.isMoving("second")).toBe(true);
    expect(moves.isMoving("first")).toBe(false);
    second.shift(0.001, 0);
    // A stray dragend from an area that is not being dragged lands nothing.
    first.fire("dragend");
    settle();
    expect(report).not.toHaveBeenCalled();

    second.fire("dragend");
    settle();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toBe("second");
  });

  it("drops a drag whose area is taken off the map before it lands", () => {
    const { moves, report, onChange, settle } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    overlay.shift(0.001, 0.001);
    moves.forget("a");
    expect(moves.isMoving()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);

    // Even if it had already been let go.
    overlay.fire("dragend");
    settle();
    expect(report).not.toHaveBeenCalled();
  });

  it("forgets nothing for an area that is not the one being dragged", () => {
    const { moves, settle, report } = tracker();
    const overlay = new Overlay(SQUARE);
    moves.attach("a", overlay);

    overlay.fire("dragstart");
    moves.forget("b");
    expect(moves.isMoving("a")).toBe(true);
    overlay.shift(0, 0.001);
    overlay.fire("dragend");
    settle();
    expect(report).toHaveBeenCalledTimes(1);
  });
});
