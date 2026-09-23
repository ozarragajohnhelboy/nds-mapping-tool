/**
 * Undo/redo for the map document.
 *
 * Every edit the map can make — dropping a pin, dragging one, retyping it,
 * drawing or reshaping an area, placing a camera, an import, a clear-all — is
 * committed here as a labelled step that keeps a snapshot of the document as it
 * was just before.
 * Undo is therefore "put the whole document back to that snapshot", which needs
 * no per-action inverse: an edit added to the app later is undone by the same
 * code as one that has been here from the start.
 *
 * Snapshots are cheap because every edit is already immutable — the arrays are
 * new but the pins and polygons inside them are shared with the snapshot before,
 * so a step over a 500-pin project costs 500 references, not 500 pins.
 *
 * It is one reducer rather than a stack sitting beside the state because
 * recording a step and applying it have to be a single, atomic change. Written
 * as two pieces of state, the recording would have to happen inside a state
 * updater — which React is free to run twice, and a step recorded twice is a
 * step you have to press undo twice to get past.
 *
 * Coalescing: dragging a marker reports a position per animation frame and
 * typing a name reports one per keystroke, and neither should cost an undo press
 * each. A commit carrying a `coalesceKey` merges into the step on top of the
 * stack when that step carries the same key, keeping its older snapshot — so one
 * undo covers the whole gesture. Only the top step is ever merged into, so the
 * same field edited again with anything in between still starts a step of its
 * own.
 */
import { useCallback, useReducer } from "react";
import type { StudyFolderNames } from "./naming";
import type { PlaceFile, PlaceFolder } from "./places";
import type { MapCamera, MapIcon, MapPath, MapPolygon, MapRoute, Pin } from "./types";

/** Everything an undoable edit can touch. */
export interface MapDoc {
  pins: Pin[];
  polygons: MapPolygon[];
  paths: MapPath[];
  cameras: MapCamera[];
  /** Google Earth icons placed on the map. In the document, and so in the undo
   *  history, for the same reason the cameras are: placing, dragging and
   *  deleting one is an edit somebody will want to take back. */
  icons: MapIcon[];
  /** Uploaded routes: the dots, the driven line, and which pin stands at the
   *  middle of each. In the document because dragging a dot re-drives a route
   *  and moves that pin, and one undo has to put all three back together — but
   *  never in the export, which is only ever handed pins, polygons, paths and
   *  cameras. */
  routes: MapRoute[];
  /** The files opened into the Places panel: each a folder over the ids of
   *  what it brought (see places.ts). In the document because closing a file
   *  takes its contents off the map, and undoing that has to put the folder
   *  back *with* them — contents that came back without their row would land
   *  as loose work under My Places, kept and saved, which is not what was
   *  undone. Opening a file and keeping one are steps for the same reason. */
  files: PlaceFile[];
  /** The folders the analyst has made in the Places panel, nesting and all
   *  (see places.PlaceFolder). In the document because making one, naming
   *  it, filing things in it and deleting it are edits somebody will want to
   *  take back. */
  folders: PlaceFolder[];
  /** The loose work under the Temporary Places heading, which nothing else
   *  records: what was dragged onto the heading, and what was made — a pin
   *  dropped, an area drawn — with nothing picked in the Places panel (see
   *  places.newItemDestination). In the document because making a thing and
   *  filing it are one step, and one undo takes both away. See
   *  places.PlaceShelf, of which these three fields are the document's
   *  copy. */
  looseTemporary: string[];
  /** The analyst's own names for the TMC, ATR, DWY and OTHER folders (see
   *  naming.StudyFolderNames). In the document because renaming one is an
   *  edit like any other and undo has to reach it — and because the name goes
   *  into the file, so it is content rather than a way of looking at things. */
  studyFolders: StudyFolderNames;
  /** The project's region key. In here because switching region clears every
   *  pin's count type — putting the pins back without the region that emptied
   *  them would leave the list wearing one region's settings under another's
   *  name. The output filename is deliberately *not* here: it is free text the
   *  user may have typed at any point, and an unrelated undo silently rewriting
   *  it would lose work rather than restore it. */
  region: string;
}

export const EMPTY_DOC: MapDoc = {
  pins: [],
  polygons: [],
  paths: [],
  cameras: [],
  icons: [],
  routes: [],
  files: [],
  folders: [],
  looseTemporary: [],
  studyFolders: {},
  region: "",
};

/** Steps kept — deeper than anyone reaches for, and bounded so a long session
 *  can't grow the stack without limit. */
export const HISTORY_LIMIT = 100;

interface HistoryStep {
  /** What the step did, in the words the undo control shows ("Delete TMC-001"). */
  label: string;
  /** The document as it stood *before* the step. */
  doc: MapDoc;
  coalesceKey: string | null;
  at: number;
}

export interface HistoryState {
  doc: MapDoc;
  past: HistoryStep[];
  future: HistoryStep[];
}

/** A pure edit: given the document, return the document it becomes. Returning
 *  the same object means "nothing happened", and no step is recorded. */
export type DocMutation = (doc: MapDoc) => MapDoc;

export interface CommitOptions {
  /** Merge into the previous step when it carries this same key. */
  coalesceKey?: string;
  /** Longest gap between two commits that still merges. Left out, a matching
   *  key always merges — which is what a text field wants, since only the step
   *  directly on top of the stack is ever a candidate. */
  coalesceWindowMs?: number;
  /** When merging, keep the step's label rather than taking this commit's —
   *  for an edit that finishes what the step already names, such as the
   *  naming of a folder the step added. Undoing the merged step takes the
   *  folder away, and "adding a folder" is what that is. */
  keepLabel?: boolean;
}

export type HistoryAction =
  | ({ type: "commit"; label: string; mutate: DocMutation; at: number } & CommitOptions)
  | { type: "quiet"; mutate: DocMutation }
  | { type: "undo" }
  | { type: "redo" };

const last = <T,>(items: T[]): T | undefined => items[items.length - 1];

export const initialHistory = (doc: MapDoc): HistoryState => ({
  doc,
  past: [],
  future: [],
});

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case "commit": {
      const doc = action.mutate(state.doc);
      // An edit that changed nothing — deleting a pin that is already gone,
      // committing the number a pin already wears — is not a step to undo.
      if (doc === state.doc) return state;
      const top = last(state.past);
      const merges =
        action.coalesceKey != null &&
        top?.coalesceKey === action.coalesceKey &&
        (action.coalesceWindowMs == null || action.at - top.at <= action.coalesceWindowMs);
      // Merging keeps the older snapshot (the state before the gesture began)
      // and takes the newer label, which describes where the gesture got to —
      // unless the commit says the step's own label still describes it.
      const step: HistoryStep = merges
        ? { ...top!, label: action.keepLabel ? top!.label : action.label, at: action.at }
        : {
            label: action.label,
            doc: state.doc,
            coalesceKey: action.coalesceKey ?? null,
            at: action.at,
          };
      const past = merges ? [...state.past.slice(0, -1), step] : [...state.past, step];
      // A fresh edit is a new branch: whatever was undone can no longer be redone.
      return { doc, past: past.slice(-HISTORY_LIMIT), future: [] };
    }
    case "quiet": {
      // A follow-up the user did not ask for — a reverse-geocoded name landing
      // on a pin they dropped a moment ago. It belongs to the step that added
      // the pin, not to one of its own.
      const doc = action.mutate(state.doc);
      return doc === state.doc ? state : { ...state, doc };
    }
    case "undo": {
      const step = last(state.past);
      if (!step) return state;
      return {
        doc: step.doc,
        past: state.past.slice(0, -1),
        // Redo puts back exactly what this undo is taking away, under the name
        // the step already had.
        future: [...state.future, { ...step, doc: state.doc }],
      };
    }
    case "redo": {
      const step = last(state.future);
      if (!step) return state;
      return {
        doc: step.doc,
        past: [...state.past, { ...step, doc: state.doc }],
        future: state.future.slice(0, -1),
      };
    }
  }
}

/** Swap in a new pin list, passing the document straight through when the list
 *  came back untouched — that is what tells `commit` there is no step to record. */
export const withPins = (doc: MapDoc, pins: Pin[]): MapDoc =>
  pins === doc.pins ? doc : { ...doc, pins };

export const withPolygons = (doc: MapDoc, polygons: MapPolygon[]): MapDoc =>
  polygons === doc.polygons ? doc : { ...doc, polygons };

export const withPaths = (doc: MapDoc, paths: MapPath[]): MapDoc =>
  paths === doc.paths ? doc : { ...doc, paths };

export const withCameras = (doc: MapDoc, cameras: MapCamera[]): MapDoc =>
  cameras === doc.cameras ? doc : { ...doc, cameras };

export const withIcons = (doc: MapDoc, icons: MapIcon[]): MapDoc =>
  icons === doc.icons ? doc : { ...doc, icons };

export const withRoutes = (doc: MapDoc, routes: MapRoute[]): MapDoc =>
  routes === doc.routes ? doc : { ...doc, routes };

export const withFiles = (doc: MapDoc, files: PlaceFile[]): MapDoc =>
  files === doc.files ? doc : { ...doc, files };

export const withFolders = (doc: MapDoc, folders: PlaceFolder[]): MapDoc =>
  folders === doc.folders ? doc : { ...doc, folders };

export const withStudyFolders = (doc: MapDoc, studyFolders: StudyFolderNames): MapDoc =>
  studyFolders === doc.studyFolders ? doc : { ...doc, studyFolders };

export interface MapHistory {
  doc: MapDoc;
  /** Record an edit as an undoable step. */
  commit: (label: string, mutate: DocMutation, options?: CommitOptions) => void;
  /** Edit the document without adding a step of its own. */
  updateQuietly: (mutate: DocMutation) => void;
  undo: () => void;
  redo: () => void;
  /** What undo/redo would reverse next, or null when there is nothing to. */
  undoLabel: string | null;
  redoLabel: string | null;
}

export function useMapHistory(initialDoc: MapDoc = EMPTY_DOC): MapHistory {
  const [state, dispatch] = useReducer(historyReducer, initialDoc, initialHistory);

  const commit = useCallback(
    (label: string, mutate: DocMutation, options: CommitOptions = {}) =>
      dispatch({ type: "commit", label, mutate, at: Date.now(), ...options }),
    [],
  );
  const updateQuietly = useCallback(
    (mutate: DocMutation) => dispatch({ type: "quiet", mutate }),
    [],
  );
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);

  return {
    doc: state.doc,
    commit,
    updateQuietly,
    undo,
    redo,
    undoLabel: last(state.past)?.label ?? null,
    redoLabel: last(state.future)?.label ?? null,
  };
}
