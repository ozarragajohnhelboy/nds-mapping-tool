import { describe, expect, it, vi } from "vitest";
import {
  clearTemporary,
  describeFile,
  EMPTY_PLACE_DOC,
  exportScopes,
  fileIdFromNode,
  hiddenItemIds,
  isFileEmpty,
  isPlaceKeyOf,
  loadTemporary,
  MINE_LAYER,
  moveFileHome,
  newPlaceId,
  PLACE_ROOT,
  placeFileId,
  placeKindId,
  placesTree,
  saveTemporary,
  scopeContents,
} from "./places";
import type { PlaceDoc, PlaceFile } from "./places";
import { toggleLayer } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import { newCamera, newPath, newPin, newPolygon } from "./types";

function doc(over: Partial<PlaceDoc> = {}): PlaceDoc {
  return { ...EMPTY_PLACE_DOC, ...over };
}

function file(name: string, items: string[], over: Partial<PlaceFile> = {}): PlaceFile {
  return { id: name, name, openedAt: 1, home: "temporary", items, ...over };
}

/** placesTree wants artwork; the arithmetic under test never looks at it. */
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

const tree = (files: PlaceFile[], d: PlaceDoc = EMPTY_PLACE_DOC) =>
  placesTree(files, d, NO_ICONS);

const rootNamed = (nodes: LayerNode[], id: string): LayerNode =>
  nodes.find((node) => node.id === id)!;

const pin = (name = "A pin") => newPin(1, 2, name, "ylw");
const area = () => newPolygon([{ lat: 0, lon: 0 }], "An area");
const path = () => newPath([{ lat: 0, lon: 0 }], "A path");
const camera = () => newCamera(1, 2, "A camera");

describe("the shape of the panel", () => {
  it("draws both of Earth's headings, on a map where nothing has been uploaded", () => {
    expect(tree([]).map((node) => node.label)).toEqual(["My Places", "Temporary Places"]);
  });

  it("keeps an empty Temporary Places on screen — that is where a file lands", () => {
    expect(rootNamed(tree([]), PLACE_ROOT.temporary).children).toEqual([]);
  });

  it("gives an uploaded file a row of its own, under its own name", () => {
    const p = pin();
    const temporary = rootNamed(
      tree([file("client.kmz", [p.id])], doc({ pins: [p] })),
      PLACE_ROOT.temporary,
    );
    expect(temporary.children?.map((node) => node.label)).toEqual(["client.kmz"]);
  });

  it("stacks a second file under the first instead of replacing it", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("first.kmz", [a.id]), file("second.kmz", [b.id])];
    const temporary = rootNamed(tree(files, doc({ pins: [a, b] })), PLACE_ROOT.temporary);
    expect(temporary.children?.map((node) => node.label)).toEqual(["first.kmz", "second.kmz"]);
  });

  it("opens a file onto what it brought, counted", () => {
    const [a, b] = [pin(), pin()];
    const line = path();
    const row = rootNamed(
      tree([file("mixed.kmz", [a.id, b.id, line.id])], doc({ pins: [a, b], paths: [line] })),
      PLACE_ROOT.temporary,
    ).children![0];
    expect(row.children?.map((node) => node.label)).toEqual(["Pins (2)", "Path (1)"]);
  });

  it("gives no row to a kind the file brought none of", () => {
    const p = pin();
    const row = rootNamed(
      tree([file("pins.kmz", [p.id])], doc({ pins: [p] })),
      PLACE_ROOT.temporary,
    ).children![0];
    expect(row.children?.some((node) => node.label.startsWith("Areas"))).toBe(false);
  });

  it("counts the analyst's own loose work under My Places", () => {
    const mine = rootNamed(tree([], doc({ pins: [pin(), pin()], cameras: [camera()] })), PLACE_ROOT.mine);
    expect(mine.children?.map((node) => node.label)).toEqual(["Pins (2)", "Camera (1)"]);
  });

  it("does not count a file's contents as loose work as well", () => {
    const [mineOwn, theirs] = [pin(), pin()];
    const rows = tree([file("client.kmz", [theirs.id])], doc({ pins: [mineOwn, theirs] }));
    expect(rootNamed(rows, PLACE_ROOT.mine).children?.[0].label).toBe("Pin (1)");
  });

  it("puts a kept file under My Places rather than Temporary", () => {
    const p = pin();
    const kept = file("kept.kmz", [p.id], { home: "mine" });
    const rows = tree([kept], doc({ pins: [p] }));
    expect(rootNamed(rows, PLACE_ROOT.mine).children?.map((n) => n.label)).toEqual(["kept.kmz"]);
    expect(rootNamed(rows, PLACE_ROOT.temporary).children).toEqual([]);
  });

  it("keeps a file's row even once nothing of it is left on the map", () => {
    const row = rootNamed(tree([file("gone.kmz", ["deleted"])]), PLACE_ROOT.temporary).children![0];
    expect(row.label).toBe("gone.kmz");
    expect(row.children).toEqual([]);
  });
});

describe("moving a file between the headings", () => {
  it("marks every file draggable, and both headings as somewhere to drop", () => {
    const p = pin();
    const rows = tree([file("a.kmz", [p.id])], doc({ pins: [p] }));
    expect(rootNamed(rows, PLACE_ROOT.temporary).children![0].draggable).toBe(true);
    expect(rootNamed(rows, PLACE_ROOT.mine).dropTarget).toBe(true);
    expect(rootNamed(rows, PLACE_ROOT.temporary).dropTarget).toBe(true);
  });

  it("keeps a file — Temporary to My Places", () => {
    const moved = moveFileHome([file("a.kmz", [])], "a.kmz", "mine");
    expect(moved[0].home).toBe("mine");
  });

  it("lets go of one again — My Places back to Temporary", () => {
    const kept = [file("a.kmz", [], { home: "mine" })];
    expect(moveFileHome(kept, "a.kmz", "temporary")[0].home).toBe("temporary");
  });

  it("leaves the other files where they are", () => {
    const files = [file("a.kmz", []), file("b.kmz", [])];
    expect(moveFileHome(files, "a.kmz", "mine")[1].home).toBe("temporary");
  });

  it("hands back the very same array when the file is already there", () => {
    const files = [file("a.kmz", [])];
    expect(moveFileHome(files, "a.kmz", "temporary")).toBe(files);
  });

  it("moves nothing about the contents — a folder is not a container", () => {
    const p = pin();
    const contents = doc({ pins: [p] });
    moveFileHome([file("a.kmz", [p.id])], "a.kmz", "mine");
    expect(contents.pins).toEqual([p]);
  });
});

describe("what the panel is hiding", () => {
  it("hides nothing until a box is cleared", () => {
    const p = pin();
    expect(hiddenItemIds([], doc({ pins: [p] }), {})).toEqual(new Set());
  });

  it("hides one file's pins without touching the file beside it", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("a.kmz", [a.id]), file("b.kmz", [b.id])];
    const state: LayerState = { [placeKindId("a.kmz", "pins")]: false };
    expect(hiddenItemIds(files, doc({ pins: [a, b] }), state)).toEqual(new Set([a.id]));
  });

  it("hides the analyst's loose pins without touching an uploaded file's", () => {
    const [loose, theirs] = [pin(), pin()];
    const files = [file("a.kmz", [theirs.id])];
    const state: LayerState = { [MINE_LAYER.pins]: false };
    expect(hiddenItemIds(files, doc({ pins: [loose, theirs] }), state)).toEqual(new Set([loose.id]));
  });

  it("clears a whole file from its own row, the way a folder clears its branch", () => {
    const [p, c] = [pin(), camera()];
    const files = [file("a.kmz", [p.id, c.id])];
    const contents = doc({ pins: [p], cameras: [c] });
    const row = rootNamed(tree(files, contents), PLACE_ROOT.temporary).children![0];
    expect(hiddenItemIds(files, contents, toggleLayer(row, {}))).toEqual(new Set([p.id, c.id]));
  });

  it("hides a route by its own row", () => {
    const route = { id: "r1" } as PlaceDoc["routes"][number];
    const state: LayerState = { [MINE_LAYER.routes]: false };
    expect(hiddenItemIds([], doc({ routes: [route] }), state)).toEqual(new Set(["r1"]));
  });
});

describe("what a file brought, in words", () => {
  it("names each kind, and pluralizes only what needs it", () => {
    const [a, b] = [pin(), pin()];
    const ring = area();
    const contents = doc({ pins: [a, b], polygons: [ring] });
    expect(describeFile(contents, file("a.kmz", [a.id, b.id, ring.id]))).toBe("2 pins, 1 area");
  });

  it("says nothing about a file with nothing left on the map", () => {
    expect(describeFile(EMPTY_PLACE_DOC, file("a.kmz", []))).toBe("");
    expect(isFileEmpty(EMPTY_PLACE_DOC, file("a.kmz", []))).toBe(true);
  });
});

describe("what the export writes — Earth's Save Place As", () => {
  const loose = pin("Mine");
  const theirs = pin("Theirs");
  const kept = pin("Kept");
  const files = [
    file("open.kmz", [theirs.id]),
    file("kept.kmz", [kept.id], { id: "kept", home: "mine" }),
  ];
  const contents = doc({ pins: [loose, theirs, kept] });

  it("gives My Places its own loose work and the files kept under it", () => {
    const written = scopeContents(PLACE_ROOT.mine, files, contents);
    expect(written.pins.map((p) => p.origName).sort()).toEqual(["Kept", "Mine"]);
  });

  it("gives Temporary Places only what is open there — never the loose work", () => {
    const written = scopeContents(PLACE_ROOT.temporary, files, contents);
    expect(written.pins.map((p) => p.origName)).toEqual(["Theirs"]);
  });

  it("gives one file exactly what it brought", () => {
    const written = scopeContents(placeFileId("kept"), files, contents);
    expect(written.pins.map((p) => p.origName)).toEqual(["Kept"]);
  });

  it("answers empty for a file that is no longer there", () => {
    expect(scopeContents(placeFileId("vanished"), files, contents)).toEqual(EMPTY_PLACE_DOC);
  });

  it("offers both headings and every file that has something in it", () => {
    expect(exportScopes(files, contents).map((scope) => scope.label)).toEqual([
      "My Places",
      "kept.kmz",
      "Temporary Places",
      "open.kmz",
    ]);
  });

  it("offers no heading that would write an empty file", () => {
    expect(exportScopes([], doc({ pins: [loose] })).map((s) => s.label)).toEqual(["My Places"]);
  });

  it("says how much each scope holds", () => {
    const mine = exportScopes(files, contents).find((s) => s.id === PLACE_ROOT.mine)!;
    expect(mine.summary).toBe("2 pins");
  });

  it("exports a row that is switched off — hiding is a way of looking, not of editing", () => {
    // scopeContents is handed no visibility state at all, which is the point:
    // there is no way for a checkbox to reach it.
    const written = scopeContents(PLACE_ROOT.mine, files, contents);
    expect(written.pins).toHaveLength(2);
  });
});

describe("row ids", () => {
  it("finds the file behind a row, and behind one of its kind rows", () => {
    expect(fileIdFromNode(placeFileId("abc"))).toBe("abc");
    expect(fileIdFromNode(placeKindId("abc", "pins"))).toBe("abc");
  });

  it("finds none behind a row that is not a file's", () => {
    expect(fileIdFromNode(MINE_LAYER.pins)).toBe("");
  });

  it("recognises every checkbox belonging to one file", () => {
    expect(isPlaceKeyOf("abc", placeFileId("abc"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeKindId("abc", "pins"))).toBe(true);
  });

  it("leaves another file's alone, even one whose id starts the same", () => {
    expect(isPlaceKeyOf("abc", placeKindId("abcd", "pins"))).toBe(false);
    expect(isPlaceKeyOf("abc", MINE_LAYER.pins)).toBe(false);
  });

  it("gives each file its own id, so the same KMZ uploaded twice is two rows", () => {
    expect(newPlaceId()).not.toBe(newPlaceId());
  });
});

describe("remembering Temporary Places in this browser", () => {
  it("starts a first-ever session with nothing", () => {
    expect(loadTemporary()).toEqual({ files: [], contents: EMPTY_PLACE_DOC, visibility: {} });
  });

  it("brings the files and what they brought back", () => {
    const p = pin();
    const files = [file("client.kmz", [p.id])];
    saveTemporary(files, doc({ pins: [p] }), {});

    const back = loadTemporary();
    expect(back.files.map((f) => f.name)).toEqual(["client.kmz"]);
    expect(back.contents.pins).toEqual([p]);
  });

  it("keeps nothing of My Places — that heading is the server's job", () => {
    const p = pin();
    saveTemporary([file("kept.kmz", [p.id], { home: "mine" })], doc({ pins: [p] }), {});
    expect(loadTemporary().files).toEqual([]);
  });

  it("brings the checkboxes back — an unticked row stays unticked", () => {
    const p = pin();
    const files = [file("client.kmz", [p.id])];
    const state = { [placeKindId("client.kmz", "pins")]: false };
    saveTemporary(files, doc({ pins: [p] }), state);

    const back = loadTemporary();
    expect(hiddenItemIds(back.files, back.contents, back.visibility)).toEqual(new Set([p.id]));
  });

  it("forgets everything once the last file is kept or closed", () => {
    saveTemporary([file("a.kmz", [])], EMPTY_PLACE_DOC, {});
    clearTemporary();
    expect(loadTemporary().files).toEqual([]);
  });

  it("opens empty rather than throwing when the cache is corrupt", () => {
    localStorage.setItem("mappingTool_places", "{not json");
    expect(loadTemporary().files).toEqual([]);
  });

  it("ignores a record written by a build whose shape has since changed", () => {
    localStorage.setItem(
      "mappingTool_places",
      JSON.stringify({ version: 1, files: [file("old.kmz", [])] }),
    );
    expect(loadTemporary().files).toEqual([]);
  });

  it("answers 'nothing cached' when the browser refuses storage outright", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    expect(loadTemporary().files).toEqual([]);
    getItem.mockRestore();
  });
});

describe("when the cache will not hold everything", () => {
  // Roughly 2.5 M characters of JSON apiece — a real enough number for a route
  // traced along a highway — so any two are over budget and only the newest
  // survives.
  const heavyPath = () =>
    newPath(
      Array.from({ length: 70_000 }, () => ({ lat: 12.3456789, lon: -98.7654321 })),
      "heavy",
    );

  const heavy = (name: string) => {
    const line = heavyPath();
    return { file: file(name, [line.id], { id: name }), line };
  };

  it("keeps the newest files and gives up the oldest", () => {
    const old = heavy("old.kmz");
    const fresh = heavy("new.kmz");
    const { cached, dropped } = saveTemporary(
      [old.file, fresh.file],
      doc({ paths: [old.line, fresh.line] }),
      {},
    );
    expect(dropped.map((f) => f.name)).toEqual(["old.kmz"]);
    expect(cached.map((f) => f.name)).toEqual(["new.kmz"]);
  });

  it("still remembers the files that did fit", () => {
    const old = heavy("old.kmz");
    const big = heavy("huge.kmz");
    const p = pin();
    const small = file("small.kmz", [p.id], { id: "small" });
    saveTemporary(
      [old.file, big.file, small],
      doc({ paths: [old.line, big.line], pins: [p] }),
      {},
    );
    expect(loadTemporary().files.map((f) => f.name)).toEqual(["huge.kmz", "small.kmz"]);
  });
});
