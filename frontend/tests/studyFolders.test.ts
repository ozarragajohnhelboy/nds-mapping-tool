/**
 * The study folders — TMC, ATR and OTHER — and what they are called (DEV-356).
 *
 * Two rules, one folder. The app keeps the ATR folder's name up to date with
 * what every counter in it is measuring, so a folder called "ATR (Volume
 * Class)" holds ATR-001 to ATR-004 and only the odd one out carries a word of
 * its own ("ATR-004 Speed") — the client's own naming convention. And the
 * analyst can type a name over any of the three, which replaces the automatic
 * one outright and stops it moving, so a duration the app knows nothing about
 * — "ATR (48 Hr Volume Class Speed)" — can be written in by hand.
 *
 * The naming rules are here and again in backend/tests/test_naming.py, which
 * is what keeps the panel's folder and the file's folder one folder. What the
 * row itself offers, and what a rename does to the document, is at the foot of
 * the file; tests/studyFoldersApp.test.tsx drives the whole thing through App.
 */
import { describe, expect, it } from "vitest";
import {
  buildNames,
  sharedAtrOptions,
  studyFolderName,
  studyFolderNames,
  withStudyFolderName,
} from "../src/naming";
import type { StudyFolderNames } from "../src/naming";
import { placesTree, studyFolderOfNode, EMPTY_PLACE_DOC, EMPTY_SHELF, PLACE_ROOT } from "../src/places";
import type { PlaceDoc, PlaceShelf } from "../src/places";
import type { LayerNode } from "../src/layers";
import { newPin, newPolygon } from "../src/types";
import type { Pin } from "../src/types";

const pin = (over: Partial<Pin> = {}): Pin => ({
  ...newPin(1, 2, "A pin", "ylw"),
  type: "ATR",
  ...over,
});

/** An ATR counter with these boxes ticked, filed in the ATR folder. */
const counter = (over: Partial<Pin> = {}): Pin => pin({ type: "ATR", ...over });

describe("what the ATR folder can say for its counters", () => {
  it("says what every one of them shares, and leaves the rest on the pins", () => {
    // The example from the client's naming convention, rule for rule.
    const pins = [
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, atrClass: true, atrSpeed: true }),
    ];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume Class)");
    expect(buildNames(pins)).toEqual(["ATR-001", "ATR-002", "ATR-003", "ATR-004 Speed"]);
  });

  it("is an intersection, not a majority — one counter differing is enough", () => {
    const pins = [
      ...Array.from({ length: 9 }, () => counter({ atrVolume: true, atrClass: true })),
      counter({ atrVolume: true }),
    ];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume)");
    // Class is back on the nine that do it, and the tenth is bare.
    expect(buildNames(pins)[0]).toBe("ATR-001 Class");
    expect(buildNames(pins)[9]).toBe("ATR-010");
  });

  it("says nothing for counters that share nothing", () => {
    const pins = [counter({ atrVolume: true }), counter({ atrSpeed: true })];
    expect(studyFolderName(pins, "ATR")).toBe("ATR");
    expect(buildNames(pins)).toEqual(["ATR-001 Volume", "ATR-002 Speed"]);
  });

  it("writes the words it does take in the rule's own order", () => {
    const pins = [counter({ atrSpeed: true, atrClass: true, atrVolume: true })];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume Class Speed)");
  });

  it("never takes (Large), however many counters share it", () => {
    // It describes the road, not the count, so it stays on the location.
    const pins = Array.from({ length: 3 }, () => counter({ atrVolume: true, atrLarge: true }));
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume)");
    expect(buildNames(pins)).toEqual([
      "ATR-001 (Large)",
      "ATR-002 (Large)",
      "ATR-003 (Large)",
    ]);
  });

  it("is plain ATR on a map with no ATR pins at all", () => {
    expect(studyFolderName([pin({ type: "TMC" })], "ATR")).toBe("ATR");
    expect(studyFolderName([], "ATR")).toBe("ATR");
  });

  it("speaks for a counter alone in the folder as readily as for four", () => {
    const pins = [counter({ atrVolume: true, atrClass: true })];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume Class)");
    expect(buildNames(pins)).toEqual(["ATR-001"]);
  });
});

describe("which counters the folder speaks for", () => {
  it("leaves out one that came up in a folder of the client's own", () => {
    // It is not in the ATR folder, so it neither narrows what that folder can
    // say nor loses a word to it.
    const pins = [
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, atrClass: true }),
      counter({ sourceName: "North Rd", sourceFolder: ["Points"], atrSpeed: true }),
    ];
    expect(sharedAtrOptions(pins)).toEqual(["atrVolume", "atrClass"]);
    expect(buildNames(pins)).toEqual(["ATR-001", "ATR-002", "North Rd Speed"]);
  });

  it("leaves out one the analyst filed by hand", () => {
    const pins = [
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, manualPlacement: true }),
    ];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume Class)");
    expect(buildNames(pins)).toEqual(["ATR-001", "ATR-002 Volume"]);
  });

  it("leaves a typed name alone — that name is the analyst's, verbatim", () => {
    const pins = [
      counter({ atrVolume: true, atrClass: true }),
      counter({ atrVolume: true, atrClass: true, nameOverride: "Creek Rd count Volume Class" }),
    ];
    expect(studyFolderName(pins, "ATR")).toBe("ATR (Volume Class)");
    expect(buildNames(pins)).toEqual(["ATR-001", "Creek Rd count Volume Class"]);
  });
});

describe("the TMC, DWY and OTHER folders", () => {
  it("are named after their type, whatever their pins have in common", () => {
    // A TMC duration is free text and "(2 PERSON)" describes one junction, so
    // neither is something a folder can say once for all of them — and a DWY
    // pin has nothing to say beyond its name at all.
    const pins = [
      pin({ type: "TMC", tmcDuration: "6HR" }),
      pin({ type: "TMC", tmcDuration: "6HR" }),
      pin({ type: "DWY" }),
      pin({ type: "OTHER" }),
    ];
    expect(studyFolderNames(pins)).toEqual({ TMC: "TMC", ATR: "ATR", DWY: "DWY", OTHER: "OTHER" });
    expect(buildNames(pins)).toEqual(["TMC-001 6HR", "TMC-002 6HR", "DWY-001", "OTHER-001"]);
  });
});

describe("a name the analyst typed", () => {
  const agreeing = Array.from({ length: 3 }, () =>
    counter({ atrVolume: true, atrClass: true, atrSpeed: true }),
  );

  it("replaces the automatic one, spaces and brackets and all", () => {
    const names: StudyFolderNames = { ATR: "ATR (48 Hr Volume Class Speed)" };
    expect(studyFolderName(agreeing, "ATR", names)).toBe("ATR (48 Hr Volume Class Speed)");
  });

  it("leaves the pins exactly as they were", () => {
    // What a pin leaves out is decided by the checkboxes, not by what the
    // folder happens to be called — so a rename cannot lose a word.
    expect(buildNames(agreeing)).toEqual(["ATR-001", "ATR-002", "ATR-003"]);
  });

  it("is taken for any of the four folders", () => {
    const names = {
      TMC: "Turning counts",
      ATR: "Tube counts",
      DWY: "Driveways",
      OTHER: "Everything else",
    };
    expect(studyFolderNames([pin({ type: "TMC" }), counter()], names)).toEqual(names);
  });

  it("is no name at all when it is nothing but blanks", () => {
    const one = [counter({ atrVolume: true })];
    expect(studyFolderName(one, "ATR", { ATR: "   " })).toBe("ATR (Volume)");
    expect(studyFolderName(one, "ATR", { ATR: "" })).toBe("ATR (Volume)");
  });
});

describe("typing a name over a study folder", () => {
  const agreeing = [counter({ atrVolume: true, atrClass: true })];

  it("keeps what was typed", () => {
    expect(withStudyFolderName(agreeing, {}, "ATR", "ATR (48 Hr Volume Class)")).toEqual({
      ATR: "ATR (48 Hr Volume Class)",
    });
  });

  it("trims it, since the row shows it trimmed", () => {
    expect(withStudyFolderName(agreeing, {}, "ATR", "  Tube counts  ")).toEqual({
      ATR: "Tube counts",
    });
  });

  it("gives the folder back to the app when the bare type name is typed", () => {
    const named: StudyFolderNames = { ATR: "Tube counts" };
    expect(withStudyFolderName(agreeing, named, "ATR", "ATR")).toEqual({});
    // And so the automatic name takes over again.
    expect(studyFolderName(agreeing, "ATR", withStudyFolderName(agreeing, named, "ATR", "ATR"))).toBe(
      "ATR (Volume Class)",
    );
  });

  it("gives it back when the automatic name itself is typed", () => {
    // Nothing is frozen that the app would have written anyway — which is what
    // stops a folder quietly stopping keeping up with the checkboxes.
    const named: StudyFolderNames = { ATR: "Tube counts" };
    expect(withStudyFolderName(agreeing, named, "ATR", "ATR (Volume Class)")).toEqual({});
  });

  it("leaves the other two folders alone", () => {
    const named: StudyFolderNames = { TMC: "Turning counts", ATR: "Tube counts" };
    expect(withStudyFolderName(agreeing, named, "ATR", "Machine counts")).toEqual({
      TMC: "Turning counts",
      ATR: "Machine counts",
    });
  });

  it("hands back the very same names when nothing changes — no step to undo", () => {
    // Typing the app's own name over a folder it is already naming is not an
    // edit, and the document is told so by getting its own object back.
    const none: StudyFolderNames = {};
    expect(withStudyFolderName(agreeing, none, "ATR", "ATR")).toBe(none);
    expect(withStudyFolderName(agreeing, none, "ATR", "ATR (Volume Class)")).toBe(none);
    const named: StudyFolderNames = { ATR: "Tube counts" };
    expect(withStudyFolderName(agreeing, named, "ATR", "Tube counts")).toBe(named);
  });
});

// ── The row in the Places panel ─────────────────────────────────────────────

const NO_ICONS = {
  folder: () => undefined,
  file: () => undefined,
  pins: () => undefined,
  polygons: () => undefined,
  paths: () => undefined,
  cameras: () => undefined,
  icons: () => undefined,
  routes: () => undefined,
};

const tree = (doc: PlaceDoc, over: Partial<PlaceShelf> = {}): LayerNode[] =>
  placesTree({ ...EMPTY_SHELF, ...over }, doc, NO_ICONS);

const mineRows = (rows: LayerNode[]): LayerNode[] =>
  rows.find((node) => node.id === PLACE_ROOT.mine)!.children!;

describe("the study folder's row", () => {
  const agreeing = [
    counter({ atrVolume: true, atrClass: true }),
    counter({ atrVolume: true, atrClass: true, atrSpeed: true }),
  ];
  const doc: PlaceDoc = { ...EMPTY_PLACE_DOC, pins: agreeing };

  it("reads the name the folder has, and can be typed over", () => {
    const [atr] = mineRows(tree(doc));
    expect(atr.label).toBe("ATR (Volume Class)");
    expect(atr.renamable).toBe(true);
  });

  it("shows the analyst's name once one has been typed", () => {
    const [atr] = mineRows(tree(doc, { studyFolders: { ATR: "ATR (48 Hr Volume Class)" } }));
    expect(atr.label).toBe("ATR (48 Hr Volume Class)");
  });

  it("keeps the same row id through a rename", () => {
    // Which is what keeps its checkbox, whether it is rolled up, and its place
    // in the tree — renaming a folder is a new label, not a new folder.
    const [before] = mineRows(tree(doc));
    const [after] = mineRows(tree(doc, { studyFolders: { ATR: "Tube counts" } }));
    expect(after.id).toBe(before.id);
    expect(studyFolderOfNode(after.id)).toBe("ATR");
  });

  it("holds the same pins under the new name, and no second ATR folder", () => {
    const rows = mineRows(tree(doc, { studyFolders: { ATR: "Tube counts" } }));
    expect(rows.map((node) => node.label)).toEqual(["Tube counts"]);
    expect(rows[0].count).toBe(2);
  });

  it("is told apart from a client's own folder of the same name", () => {
    // Their file's "ATR" folder is theirs, named as they named it. The two are
    // one folder — which is what the export writes — and the analyst's name
    // for the app's does not land on it.
    const theirs = pin({ type: "SOURCE", sourceName: "North Rd", sourceFolder: ["ATR"] });
    const rows = mineRows(
      tree(
        { ...EMPTY_PLACE_DOC, pins: [theirs, counter()] },
        { studyFolders: { ATR: "Tube counts" } },
      ),
    );
    expect(rows.map((node) => node.label)).toEqual(["ATR"]);
    expect(rows[0].renamable).toBeUndefined();
    expect(studyFolderOfNode(rows[0].id)).toBeNull();
  });

  it("is told apart from a client's folder one level above a study type's name", () => {
    // Their "ATR/North" brings an "ATR" of their own into being, and that
    // folder is theirs too.
    const theirs = pin({ type: "SOURCE", sourceName: "North Rd", sourceFolder: ["ATR", "North"] });
    const rows = mineRows(
      tree({ ...EMPTY_PLACE_DOC, pins: [theirs] }, { studyFolders: { ATR: "Tube counts" } }),
    );
    expect(rows.map((node) => node.label)).toEqual(["ATR"]);
    expect(rows[0].renamable).toBeUndefined();
    expect(rows[0].children!.map((node) => node.label)).toEqual(["North"]);
  });

  it("gives the trailing folders no name of the analyst's either", () => {
    const rows = mineRows(
      tree({ ...EMPTY_PLACE_DOC, polygons: [newPolygon([{ lat: 0, lon: 0 }], "An area")] }),
    );
    expect(rows.map((node) => node.label)).toEqual(["Polygons"]);
    expect(rows[0].renamable).toBeUndefined();
    expect(studyFolderOfNode(rows[0].id)).toBeNull();
  });
});

describe("reading a study type back off a row", () => {
  it("answers for each of the three folders and for nothing else", () => {
    const doc: PlaceDoc = {
      ...EMPTY_PLACE_DOC,
      pins: [pin({ type: "TMC" }), counter(), pin({ type: "OTHER" })],
    };
    expect(mineRows(tree(doc)).map((node) => studyFolderOfNode(node.id))).toEqual([
      "TMC",
      "ATR",
      "OTHER",
    ]);
    expect(studyFolderOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(studyFolderOfNode("places.mine.pins.p1")).toBeNull();
  });
});
