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
  placeGroupOfNode,
  placeItemId,
  placeItemNodeId,
  placeItemOfNode,
  placeKindId,
  placesTree,
  saveTemporary,
  scopeContents,
} from "../src/places";
import type { PlaceDoc, PlaceFile } from "../src/places";
import { toggleLayer } from "../src/layers";
import type { LayerNode, LayerState } from "../src/layers";
import { orderedPins, panelEntries } from "../src/panelOrder";
import { newCamera, newPath, newPin, newPolygon, newRoute } from "../src/types";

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

  it("opens a file onto what it brought, grouped by kind and counted", () => {
    const [a, b] = [pin(), pin()];
    const line = path();
    const row = rootNamed(
      tree([file("mixed.kmz", [a.id, b.id, line.id])], doc({ pins: [a, b], paths: [line] })),
      PLACE_ROOT.temporary,
    ).children![0];
    expect(row.children?.map((node) => `${node.label} (${node.count})`)).toEqual([
      "Pins (2)",
      "Path (1)",
    ]);
    // And the file itself says how much is in it, for when it is rolled up.
    expect(row.count).toBe(3);
  });

  it("gives no group to a kind the file brought none of", () => {
    const p = pin();
    const row = rootNamed(
      tree([file("pins.kmz", [p.id])], doc({ pins: [p] })),
      PLACE_ROOT.temporary,
    ).children![0];
    expect(row.children?.some((node) => node.label.startsWith("Area"))).toBe(false);
  });

  it("counts the analyst's own loose work under My Places", () => {
    const mine = rootNamed(tree([], doc({ pins: [pin(), pin()], cameras: [camera()] })), PLACE_ROOT.mine);
    expect(mine.children?.map((node) => `${node.label} (${node.count})`)).toEqual([
      "Pins (2)",
      "Camera (1)",
    ]);
  });

  it("does not count a file's contents as loose work as well", () => {
    const [mineOwn, theirs] = [pin(), pin()];
    const rows = tree([file("client.kmz", [theirs.id])], doc({ pins: [mineOwn, theirs] }));
    const loose = rootNamed(rows, PLACE_ROOT.mine).children![0];
    expect(`${loose.label} (${loose.count})`).toBe("Pin (1)");
  });

  /**
   * A renamed group keeps its name from the thing it is a folder of — the
   * file, or the document for the loose work — and wears it whatever the
   * count does; only a group never renamed reads "Pin" or "Pins" by its size.
   */
  it("names a file's group the way the file says it was renamed", () => {
    const p = pin();
    const rows = tree(
      [file("client.kmz", [p.id], { folderNames: { pins: "Study points" } })],
      doc({ pins: [p] }),
    );
    const group = rootNamed(rows, PLACE_ROOT.temporary).children![0].children![0];
    expect(`${group.label} (${group.count})`).toBe("Study points (1)");
  });

  it("names a loose group the way the document says, and leaves a file's alone", () => {
    const [mineOwn, theirs] = [pin(), pin()];
    const rows = placesTree(
      [file("client.kmz", [theirs.id])],
      doc({ pins: [mineOwn, theirs] }),
      NO_ICONS,
      { pins: "Counts" },
    );
    expect(rootNamed(rows, PLACE_ROOT.mine).children![0].label).toBe("Counts");
    expect(rootNamed(rows, PLACE_ROOT.temporary).children![0].children![0].label).toBe("Pin");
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
    expect(row.count).toBe(0);
    expect(row.children).toEqual([]);
  });
});

/**
 * The rows under a group: one per item, reading the name Location details
 * gives it, in the order Location details lists it.
 */
describe("one row per item", () => {
  /** The rows of one kind's group under a heading or file. */
  const groupOf = (node: LayerNode, label: string): LayerNode =>
    node.children!.find((child) => child.label === label)!;

  it("lists every pin under its group, as a row that can be picked", () => {
    const [a, b] = [pin("First"), pin("Second")];
    const pins = groupOf(rootNamed(tree([], doc({ pins: [a, b] })), PLACE_ROOT.mine), "Pins");
    expect(pins.children?.map((node) => node.id)).toEqual([
      placeItemId(undefined, "pins", a.id),
      placeItemId(undefined, "pins", b.id),
    ]);
    expect(pins.children?.every((node) => node.selectable)).toBe(true);
  });

  it("names a pin the way its card is named, not by where it was dropped", () => {
    const p = { ...pin("Bon Air St"), seq: 4 };
    const pins = groupOf(rootNamed(tree([], doc({ pins: [p] })), PLACE_ROOT.mine), "Pin");
    expect(pins.children![0].label).toBe("TMC-004");
    // The address is still there, as the tooltip — the card's "Source:" line.
    expect(pins.children![0].hint).toBe("Source: Bon Air St");
  });

  it("keeps a client's own name on a pin that still wears it", () => {
    const theirs = { ...pin("Junction 12"), type: "SOURCE" as const, sourceName: "Junction 12" };
    const row = rootNamed(tree([file("client.kmz", [theirs.id])], doc({ pins: [theirs] })), PLACE_ROOT.temporary)
      .children![0];
    expect(groupOf(row, "Pin").children![0].label).toBe("Junction 12");
    expect(groupOf(row, "Pin").children![0].hint).toBeUndefined();
  });

  it("names the other kinds by their own labels", () => {
    const [ring, line, cam] = [area(), path(), camera()];
    const mine = rootNamed(
      tree([], doc({ polygons: [ring], paths: [line], cameras: [cam] })),
      PLACE_ROOT.mine,
    );
    expect(groupOf(mine, "Area").children![0].label).toBe("An area");
    expect(groupOf(mine, "Path").children![0].label).toBe("A path");
    expect(groupOf(mine, "Camera").children![0].label).toBe("A camera");
  });

  it("names a route by its own name, with its two ends underneath", () => {
    const route = newRoute(
      "Route 001",
      { at: { lat: 0, lon: 0 }, label: "Main St", address: "1 Main St" },
      { at: { lat: 1, lon: 1 }, label: "High St", address: "2 High St" },
      [],
      "",
    );
    const mine = rootNamed(tree([], doc({ routes: [route] })), PLACE_ROOT.mine);
    expect(groupOf(mine, "Route").children![0].label).toBe("Route 001");
    expect(groupOf(mine, "Route").children![0].hint).toBe("Main St to High St");
  });

  it("starts every group rolled up, and only the groups", () => {
    const p = pin();
    const rows = tree([file("a.kmz", [p.id])], doc({ pins: [p] }));
    const temporary = rootNamed(rows, PLACE_ROOT.temporary);
    const fileRow = temporary.children![0];
    expect(temporary.collapsedByDefault).toBeUndefined();
    expect(fileRow.collapsedByDefault).toBeUndefined();
    expect(groupOf(fileRow, "Pin").collapsedByDefault).toBe(true);
  });

  it("lists pins in the order Location details lists them — a route's pins together", () => {
    // Three ATR pins: two on a route, with a lone one numbered between them.
    // The drawer draws the route's card where its first pin stands and carries
    // both its pins on it, so the lone pin comes after both — and so does the
    // panel, whatever order the pin array holds them in.
    const [onRoute1, lone, onRoute2] = [pin("r1"), pin("lone"), pin("r2")].map((p, i) => ({
      ...p,
      type: "ATR" as const,
      seq: i + 1,
    }));
    const route = newRoute(
      "Route 001",
      { at: { lat: 0, lon: 0 }, label: "A", address: "A" },
      { at: { lat: 1, lon: 1 }, label: "B", address: "B" },
      [],
      onRoute1.id,
    );
    route.stops.push({ pinId: onRoute2.id, moved: false });
    const contents = doc({ pins: [onRoute1, lone, onRoute2], routes: [route] });
    const expected = orderedPins(panelEntries(contents.pins, contents.routes)).map((p) => p.origName);
    expect(expected).toEqual(["r1", "r2", "lone"]);

    const pins = groupOf(rootNamed(tree([], contents), PLACE_ROOT.mine), "Pins");
    expect(pins.children?.map((node) => node.hint)).toEqual(
      expected.map((name) => `Source: ${name}`),
    );
  });

  it("orders a file's pins by the same list, not by the file", () => {
    const [first, second] = [pin("first"), pin("second")].map((p, i) => ({ ...p, seq: i + 1 }));
    // The file lists them the other way round; the map's list wins.
    const row = rootNamed(
      tree([file("a.kmz", [second.id, first.id])], doc({ pins: [first, second] })),
      PLACE_ROOT.temporary,
    ).children![0];
    expect(groupOf(row, "Pins").children?.map((node) => node.label)).toEqual(["TMC-001", "TMC-002"]);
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

  it("hides one pin from its own row, without touching the pin beside it", () => {
    const [a, b] = [pin(), pin()];
    const state: LayerState = { [placeItemId(undefined, "pins", a.id)]: false };
    expect(hiddenItemIds([], doc({ pins: [a, b] }), state)).toEqual(new Set([a.id]));
  });

  it("hides one file's pins from their group, without touching the file beside it", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("a.kmz", [a.id]), file("b.kmz", [b.id])];
    const contents = doc({ pins: [a, b] });
    const group = rootNamed(tree(files, contents), PLACE_ROOT.temporary).children![0].children![0];
    expect(group.id).toBe(placeKindId("a.kmz", "pins"));
    expect(hiddenItemIds(files, contents, toggleLayer(group, {}))).toEqual(new Set([a.id]));
  });

  it("hides the analyst's loose pins from their group, without touching an uploaded file's", () => {
    const [loose, theirs] = [pin(), pin()];
    const files = [file("a.kmz", [theirs.id])];
    const contents = doc({ pins: [loose, theirs] });
    const group = rootNamed(tree(files, contents), PLACE_ROOT.mine).children![0];
    expect(group.id).toBe(MINE_LAYER.pins);
    expect(hiddenItemIds(files, contents, toggleLayer(group, {}))).toEqual(new Set([loose.id]));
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
    const state: LayerState = { [placeItemId(undefined, "routes", "r1")]: false };
    expect(hiddenItemIds([], doc({ routes: [route] }), state)).toEqual(new Set(["r1"]));
  });

  it("ignores a group's own id in the state — a group stores nothing, its rows do", () => {
    const p = pin();
    const state: LayerState = { [MINE_LAYER.pins]: false };
    expect(hiddenItemIds([], doc({ pins: [p] }), state)).toEqual(new Set());
  });

  it("brings the whole group back from the group's box after one row was hidden", () => {
    const [a, b] = [pin(), pin()];
    const contents = doc({ pins: [a, b] });
    const group = rootNamed(tree([], contents), PLACE_ROOT.mine).children![0];
    const oneOff: LayerState = { [placeItemId(undefined, "pins", a.id)]: false };
    // Mixed resolves upward — everything shown — the way layers.ts promises.
    expect(hiddenItemIds([], contents, toggleLayer(group, oneOff))).toEqual(new Set());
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
  it("finds the file behind a row, and behind one of its groups or items", () => {
    expect(fileIdFromNode(placeFileId("abc"))).toBe("abc");
    expect(fileIdFromNode(placeKindId("abc", "pins"))).toBe("abc");
    expect(fileIdFromNode(placeItemId(file("abc", []), "pins", "p1"))).toBe("abc");
  });

  it("finds none behind a row that is not a file's", () => {
    expect(fileIdFromNode(MINE_LAYER.pins)).toBe("");
    expect(fileIdFromNode(placeItemId(undefined, "pins", "p1"))).toBe("");
  });

  it("recognises every checkbox belonging to one file", () => {
    expect(isPlaceKeyOf("abc", placeFileId("abc"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeKindId("abc", "pins"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeItemId(file("abc", []), "pins", "p1"))).toBe(true);
  });

  it("leaves another file's alone, even one whose id starts the same", () => {
    expect(isPlaceKeyOf("abc", placeKindId("abcd", "pins"))).toBe(false);
    expect(isPlaceKeyOf("abc", MINE_LAYER.pins)).toBe(false);
    expect(isPlaceKeyOf("abc", placeItemId(undefined, "pins", "p1"))).toBe(false);
  });

  it("gives each file its own id, so the same KMZ uploaded twice is two rows", () => {
    expect(newPlaceId()).not.toBe(newPlaceId());
  });

  it("reads the item back out of its row — under a file, or loose", () => {
    expect(placeItemOfNode(placeItemId(file("abc", []), "cameras", "c1"))).toEqual({
      kind: "cameras",
      id: "c1",
    });
    expect(placeItemOfNode(placeItemId(undefined, "routes", "r1"))).toEqual({
      kind: "routes",
      id: "r1",
    });
  });

  it("reads an item id with dots in it back whole", () => {
    expect(placeItemOfNode(placeItemId(undefined, "pins", "pin.1.2"))?.id).toBe("pin.1.2");
  });

  it("answers null for a row that is not an item's", () => {
    expect(placeItemOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(placeItemOfNode(MINE_LAYER.pins)).toBeNull();
    expect(placeItemOfNode(placeFileId("abc"))).toBeNull();
    expect(placeItemOfNode(placeKindId("abc", "pins"))).toBeNull();
    expect(placeItemOfNode("base.borders")).toBeNull();
  });

  it("finds an item's row wherever the panel is filing it", () => {
    const p = pin();
    expect(placeItemNodeId([], "pins", p.id)).toBe(placeItemId(undefined, "pins", p.id));
    const owner = file("a.kmz", [p.id]);
    expect(placeItemNodeId([owner], "pins", p.id)).toBe(placeItemId(owner, "pins", p.id));
  });

  it("reads the group back out of its row — under a file, or loose", () => {
    expect(placeGroupOfNode(placeKindId("abc", "cameras"))).toEqual({ kind: "cameras", fileId: "abc" });
    expect(placeGroupOfNode(MINE_LAYER.routes)).toEqual({ kind: "routes", fileId: null });
  });

  it("answers null for a row that is not a group's", () => {
    expect(placeGroupOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(placeGroupOfNode(placeFileId("abc"))).toBeNull();
    expect(placeGroupOfNode(placeItemId(undefined, "pins", "p1"))).toBeNull();
    expect(placeGroupOfNode(placeItemId(file("abc", []), "pins", "p1"))).toBeNull();
    expect(placeGroupOfNode("places.mine.nonsense")).toBeNull();
  });
});

/**
 * What each row lets you do to it. The headings are the panel's structure and
 * can be neither picked nor deleted; a file is closed, never deleted; an item
 * or a folder of them is deleted outright — see App for what that does.
 */
describe("what a row offers", () => {
  const p = pin();
  const rows = tree([file("a.kmz", [p.id])], doc({ pins: [p, pin()] }));
  const mine = rootNamed(rows, PLACE_ROOT.mine);
  const temporary = rootNamed(rows, PLACE_ROOT.temporary);
  const fileRow = temporary.children![0];

  it("keeps the two headings out of reach", () => {
    for (const heading of [mine, temporary]) {
      expect(heading.selectable).toBeUndefined();
      expect(heading.deletable).toBeUndefined();
      expect(heading.removable).toBeUndefined();
      expect(heading.renamable).toBeUndefined();
    }
  });

  it("lets every file, folder and item be renamed", () => {
    const group = fileRow.children![0];
    expect(fileRow.renamable).toBe(true);
    expect(group.renamable).toBe(true);
    expect(group.children![0].renamable).toBe(true);
    expect(mine.children![0].renamable).toBe(true);
    expect(mine.children![0].children![0].renamable).toBe(true);
  });

  it("lets a file be picked and closed, never deleted", () => {
    expect(fileRow.selectable).toBe(true);
    expect(fileRow.removable).toBe(true);
    expect(fileRow.deletable).toBeUndefined();
  });

  it("lets a folder and each item in it be picked and deleted", () => {
    const group = fileRow.children![0];
    expect(group.selectable).toBe(true);
    expect(group.deletable).toBe(true);
    expect(group.removable).toBeUndefined();
    expect(group.children![0].deletable).toBe(true);
    // The loose work under My Places is filed the same way.
    expect(mine.children![0].deletable).toBe(true);
    expect(mine.children![0].children![0].deletable).toBe(true);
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

  it("brings a file's renamed folders back with the file", () => {
    const p = pin();
    saveTemporary(
      [file("client.kmz", [p.id], { folderNames: { pins: "Study points" } })],
      doc({ pins: [p] }),
      {},
    );
    expect(loadTemporary().files[0].folderNames).toEqual({ pins: "Study points" });
  });

  it("brings the checkboxes back — an unticked row stays unticked", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("client.kmz", [a.id, b.id])];
    const state = { [placeItemId(files[0], "pins", a.id)]: false };
    saveTemporary(files, doc({ pins: [a, b] }), state);

    const back = loadTemporary();
    expect(hiddenItemIds(back.files, back.contents, back.visibility)).toEqual(new Set([a.id]));
  });

  /**
   * A cache written before the tree had a row per item kept one entry per
   * kind, under the id that is now the *group* — and a group stores nothing.
   * Carried down on the way in, so a file switched off last session does not
   * spring back onto the map this one.
   */
  it("carries a per-kind entry from an older cache down to the rows under it", () => {
    const [a, b] = [pin(), pin()];
    const cam = camera();
    const files = [file("client.kmz", [a.id, b.id, cam.id])];
    saveTemporary(files, doc({ pins: [a, b], cameras: [cam] }), {
      [placeKindId("client.kmz", "pins")]: false,
    });

    const back = loadTemporary();
    expect(hiddenItemIds(back.files, back.contents, back.visibility)).toEqual(
      new Set([a.id, b.id]),
    );
    // The old entry itself is gone, not left to sit in the cache for good.
    expect(back.visibility).not.toHaveProperty(placeKindId("client.kmz", "pins"));
  });

  it("lets a per-row entry win over the older per-kind one it sat under", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("client.kmz", [a.id, b.id])];
    saveTemporary(files, doc({ pins: [a, b] }), {
      [placeKindId("client.kmz", "pins")]: false,
      [placeItemId(files[0], "pins", b.id)]: true,
    });

    const back = loadTemporary();
    expect(hiddenItemIds(back.files, back.contents, back.visibility)).toEqual(new Set([a.id]));
  });

  it("drops an older per-kind entry for the loose rows, whose contents are not cached here", () => {
    const p = pin();
    saveTemporary([file("client.kmz", [p.id])], doc({ pins: [p] }), { [MINE_LAYER.pins]: false });
    expect(loadTemporary().visibility).not.toHaveProperty(MINE_LAYER.pins);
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
