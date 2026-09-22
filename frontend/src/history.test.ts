import { describe, expect, it } from "vitest";
import {
  EMPTY_DOC,
  HISTORY_LIMIT,
  historyReducer,
  initialHistory,
  withCameras,
  withFiles,
  withPaths,
  withPins,
  withPolygons,
  type HistoryState,
  type MapDoc,
} from "./history";
import { newCamera, newPath, newPin, newPolygon } from "./types";

const pin = (name: string) => newPin(1, 2, name, "blue");
const area = (name: string) =>
  newPolygon(
    [
      { lat: 0, lon: 0 },
      { lat: 1, lon: 0 },
      { lat: 1, lon: 1 },
    ],
    name,
  );
const cam = (name: string) => newCamera(0, 0, name);
const path = (name: string) =>
  newPath(
    [
      { lat: 0, lon: 0 },
      { lat: 1, lon: 1 },
    ],
    name,
  );

const addPin = (name: string) => (doc: MapDoc) => ({ ...doc, pins: [...doc.pins, pin(name)] });

const commit = (
  state: HistoryState,
  label: string,
  mutate: (doc: MapDoc) => MapDoc,
  extra: { coalesceKey?: string; coalesceWindowMs?: number; at?: number } = {},
): HistoryState =>
  historyReducer(state, { type: "commit", label, mutate, at: extra.at ?? 0, ...extra });

const undo = (state: HistoryState) => historyReducer(state, { type: "undo" });
const redo = (state: HistoryState) => historyReducer(state, { type: "redo" });
const names = (state: HistoryState) => state.doc.pins.map((p) => p.origName);

describe("historyReducer", () => {
  const fresh = () => initialHistory(EMPTY_DOC);

  it("puts the document back as it was before the step", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    state = commit(state, "adding B", addPin("B"));
    expect(names(state)).toEqual(["A", "B"]);

    state = undo(state);
    expect(names(state)).toEqual(["A"]);
    state = undo(state);
    expect(names(state)).toEqual([]);
  });

  it("walks all the way back and forward again", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    state = commit(state, "adding B", addPin("B"));
    state = commit(state, "adding C", addPin("C"));

    state = undo(undo(undo(state)));
    expect(names(state)).toEqual([]);
    state = redo(redo(redo(state)));
    expect(names(state)).toEqual(["A", "B", "C"]);
  });

  // The step is named for what it did, so the control can say what pressing it
  // would bring back rather than just "Undo".
  it("names the step waiting at each end", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    expect(state.past.at(-1)?.label).toBe("adding A");
    expect(state.future).toHaveLength(0);

    state = undo(state);
    expect(state.past).toHaveLength(0);
    expect(state.future.at(-1)?.label).toBe("adding A");
  });

  it("has nothing to do at either end", () => {
    const empty = fresh();
    expect(undo(empty)).toBe(empty);
    expect(redo(empty)).toBe(empty);
  });

  // Undoing then editing is a new branch of the work: what was undone is gone
  // for good, exactly as a text editor treats it.
  it("drops the redo trail once a new step lands", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    state = undo(state);
    expect(state.future).toHaveLength(1);

    state = commit(state, "adding B", addPin("B"));
    expect(state.future).toHaveLength(0);
    expect(names(state)).toEqual(["B"]);
  });

  // Deleting a pin that has already gone, or committing the number a pin
  // already wears: the document comes back untouched and no step is left behind
  // for the user to press undo through.
  it("records nothing for an edit that changed nothing", () => {
    const state = commit(fresh(), "adding A", addPin("A"));
    const same = commit(state, "deleting Z", (d) => d);
    expect(same).toBe(state);
    expect(same.past).toHaveLength(1);
  });

  it("passes a document straight through when the list came back untouched", () => {
    const doc: MapDoc = {
      ...EMPTY_DOC,
      pins: [pin("A")],
      polygons: [area("Area 1")],
      paths: [path("Path 1")],
      cameras: [cam("Camera 1")],
    };
    expect(withPins(doc, doc.pins)).toBe(doc);
    expect(withPolygons(doc, doc.polygons)).toBe(doc);
    expect(withPaths(doc, doc.paths)).toBe(doc);
    expect(withCameras(doc, doc.cameras)).toBe(doc);
    expect(withPins(doc, []).pins).toEqual([]);
    expect(withPins(doc, []).polygons).toBe(doc.polygons);
    expect(withPins(doc, []).paths).toBe(doc.paths);
    expect(withPins(doc, []).cameras).toBe(doc.cameras);
  });

  // Paths and cameras ride in the same document as the pins and the areas, so
  // they need no undo machinery of their own — this is the check that they are
  // actually in it rather than living in some state the step never snapshotted.
  it("walks a placed camera back with everything else", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    state = commit(state, "adding Camera 1", (d) => ({
      ...d,
      cameras: [...d.cameras, cam("Camera 1")],
    }));
    expect(state.doc.cameras.map((c) => c.name)).toEqual(["Camera 1"]);

    const back = undo(state);
    expect(back.doc.cameras).toEqual([]);
    expect(names(back)).toEqual(["A"]);
    expect(redo(back).doc.cameras.map((c) => c.name)).toEqual(["Camera 1"]);
  });

  it("walks a drawn path back with everything else", () => {
    let state = commit(fresh(), "adding A", addPin("A"));
    state = commit(state, "drawing Path 1", (d) => ({
      ...d,
      paths: [...d.paths, path("Path 1")],
    }));
    expect(state.doc.paths.map((p) => p.name)).toEqual(["Path 1"]);

    const back = undo(state);
    expect(back.doc.paths).toEqual([]);
    expect(names(back)).toEqual(["A"]);
    expect(redo(back).doc.paths.map((p) => p.name)).toEqual(["Path 1"]);
  });

  // An opened file is a folder over the items it brought, and it rides in the
  // document with them: closing it is one step that takes the folder and its
  // contents, and undoing that puts both back — not the contents alone, loose.
  it("walks a closed file back together with what it brought", () => {
    const theirs = pin("Theirs");
    const opened = { id: "f1", name: "client.kmz", openedAt: 1, home: "temporary" as const, items: [theirs.id] };
    let state = commit(fresh(), "opening client.kmz", (d) => ({
      ...d,
      pins: [...d.pins, theirs],
      files: [...d.files, opened],
    }));
    state = commit(state, "closing client.kmz", (d) =>
      withFiles(withPins(d, []), []),
    );
    expect(state.doc.files).toEqual([]);
    expect(names(state)).toEqual([]);

    const back = undo(state);
    expect(back.doc.files).toEqual([opened]);
    expect(names(back)).toEqual(["Theirs"]);
    expect(withFiles(back.doc, back.doc.files)).toBe(back.doc);
  });

  describe("coalescing", () => {
    // A name typed letter by letter, or a marker dragged across the map: one
    // gesture, one undo press, back to where it started.
    const type = (state: HistoryState, name: string, at: number) =>
      commit(
        state,
        "editing TMC-001",
        (d) => withPins(d, [{ ...d.pins[0], origName: name }]),
        { coalesceKey: "field:1:origName", at },
      );

    it("folds a run of edits to the same field into one step", () => {
      let state = commit(fresh(), "adding A", addPin("A"));
      state = type(state, "Ma", 1);
      state = type(state, "Mai", 2);
      state = type(state, "Main", 3);

      expect(names(state)).toEqual(["Main"]);
      expect(state.past).toHaveLength(2); // the add, then the whole rename
      expect(undo(state).doc.pins[0].origName).toBe("A");
    });

    it("starts a step of its own once anything else has happened", () => {
      let state = commit(fresh(), "adding A", addPin("A"));
      state = type(state, "Main", 1);
      state = commit(state, "adding B", addPin("B"));
      state = type(state, "Elm", 2);

      expect(state.past).toHaveLength(4);
      expect(undo(state).doc.pins[0].origName).toBe("Main");
    });

    // A polygon reshape has no gesture boundary to key on — Google just reports
    // the ring as it changes — so the run is bounded by time instead.
    it("stops folding once the window has passed", () => {
      const reshape = (state: HistoryState, at: number) =>
        commit(state, "reshaping Area 1", addPin(`corner ${at}`), {
          coalesceKey: "polygon:1",
          coalesceWindowMs: 1200,
          at,
        });

      let state = reshape(fresh(), 1000);
      state = reshape(state, 1600); // still the same drag
      expect(state.past).toHaveLength(1);

      state = reshape(state, 4000); // a separate one, long after
      expect(state.past).toHaveLength(2);
    });
  });

  it("keeps the stack bounded", () => {
    let state = fresh();
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
      state = commit(state, `adding ${i}`, addPin(String(i)));
    }
    expect(state.past).toHaveLength(HISTORY_LIMIT);
    // The oldest steps fall off the bottom, so the deepest undo lands on the
    // document as it stood 100 steps ago rather than on an empty map.
    expect(state.past[0].label).toBe("adding 20");
  });

  // The reverse-geocoded address that lands on a just-dropped pin belongs to
  // the step that dropped it, not to one of its own.
  it("takes a quiet update without recording a step", () => {
    let state = commit(fresh(), "dropping a pin", addPin("Dropped pin (1, 2)"));
    state = historyReducer(state, {
      type: "quiet",
      mutate: (d) => withPins(d, [{ ...d.pins[0], origName: "10 Main St" }]),
    });

    expect(names(state)).toEqual(["10 Main St"]);
    expect(state.past).toHaveLength(1);
    expect(names(undo(state))).toEqual([]);
  });

  it("ignores a quiet update that found nothing to change", () => {
    const state = commit(fresh(), "dropping a pin", addPin("A"));
    expect(historyReducer(state, { type: "quiet", mutate: (d) => d })).toBe(state);
  });

  // The region lives in the undo document alongside the pins, so a change of
  // region is a step that can be walked back like any other.
  it("carries the region back with the pins", () => {
    const start: MapDoc = {
      ...EMPTY_DOC,
      region: "northeast",
      pins: [{ ...pin("A"), atrClass: true }],
    };
    let state = initialHistory(start);
    state = commit(state, "switching to Southwest", (d) => ({ ...d, region: "southwest" }));
    expect(state.doc.region).toBe("southwest");
    // A region no longer decides how an ATR pin is named (DEV-355), so a switch
    // has nothing to invalidate: what was ticked is still ticked afterwards.
    expect(state.doc.pins[0].atrClass).toBe(true);

    state = undo(state);
    expect(state.doc.region).toBe("northeast");
    expect(state.doc.pins[0].atrClass).toBe(true);
  });
});
