import { describe, expect, it, vi } from "vitest";
import {
  canFileRow,
  clearTemporary,
  containerItems,
  containerOfRow,
  describeDestination,
  describeFile,
  EMPTY_PLACE_DOC,
  EMPTY_SHELF,
  entriesUnder,
  exportScopes,
  fileContents,
  fileIdFromNode,
  fileItemsInto,
  fileRowInto,
  movePlaceRow,
  folderContents,
  folderPlacement,
  hasTemporary,
  hiddenItemIds,
  isFileEmpty,
  isFolderKeyOf,
  isPlaceKeyOf,
  itemContainer,
  itemHome,
  loadTemporary,
  MINE_LAYER,
  newItemDestination,
  newPlaceId,
  parseNode,
  PLACE_ROOT,
  placeArrangementId,
  placementIn,
  placeFileId,
  placeFolderId,
  placeFolderOfNode,
  placeGroupOfNode,
  placeItemId,
  placeItemNodeId,
  placeItemOfNode,
  placeKindId,
  placesTree,
  rowHome,
  saveTemporary,
  scopeContents,
} from "../src/places";
import type { PlaceContainer, PlaceDoc, PlaceFile, PlaceFolder, PlaceShelf } from "../src/places";
import { ancestorsOf, findNode, layerCheck, toggleLayer } from "../src/layers";
import type { LayerNode, LayerState } from "../src/layers";
import { orderedPins, panelEntries } from "../src/panelOrder";
import { newCamera, newPath, newPin, newPolygon, newRoute } from "../src/types";

function doc(over: Partial<PlaceDoc> = {}): PlaceDoc {
  return { ...EMPTY_PLACE_DOC, ...over };
}

function file(name: string, items: string[], over: Partial<PlaceFile> = {}): PlaceFile {
  return { id: name, name, openedAt: 1, home: "temporary", items, ...over };
}

function folder(name: string, id: string, over: Partial<PlaceFolder> = {}): PlaceFolder {
  return { id, name, home: "temporary", parentId: null, createdAt: 1, items: [], ...over };
}

/** Where everything is filed — the shelf — with whatever the test sets. */
const shelf = (over: Partial<PlaceShelf> = {}): PlaceShelf => ({ ...EMPTY_SHELF, ...over });

/** The three kinds of place a row can be filed in, as a test names them. */
const MINE: PlaceContainer = { type: "heading", home: "mine" };
const TEMPORARY: PlaceContainer = { type: "heading", home: "temporary" };
const inFile = (id: string): PlaceContainer => ({ type: "file", id });
const inFolder = (id: string): PlaceContainer => ({ type: "folder", id });
/** The arrangement's folders under a container: the type folder a pin made
 *  here goes in, and the trailing folder a thing paired with nothing goes in. */
const typeFolder = (owner: PlaceContainer, name: "TMC" | "ATR" | "OTHER") =>
  placeArrangementId(owner, "type", [name]);
const trailing = (owner: PlaceContainer, name: string) => placeArrangementId(owner, "trailing", [name]);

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

const tree = (files: PlaceFile[], d: PlaceDoc = EMPTY_PLACE_DOC, over: Partial<PlaceShelf> = {}) =>
  placesTree(shelf({ files, ...over }), d, NO_ICONS);

const rootNamed = (nodes: LayerNode[], id: string): LayerNode =>
  nodes.find((node) => node.id === id)!;

const labels = (nodes: LayerNode[] | undefined) => nodes?.map((node) => node.label);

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
    expect(labels(temporary.children)).toEqual(["client.kmz"]);
  });

  it("stacks a second file under the first instead of replacing it", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("first.kmz", [a.id]), file("second.kmz", [b.id])];
    const temporary = rootNamed(tree(files, doc({ pins: [a, b] })), PLACE_ROOT.temporary);
    expect(labels(temporary.children)).toEqual(["first.kmz", "second.kmz"]);
  });

  it("opens a file onto what it brought, arranged as the export arranges it and counted", () => {
    const [a, b] = [pin(), pin()];
    const line = path();
    const row = rootNamed(
      tree([file("mixed.kmz", [a.id, b.id, line.id])], doc({ pins: [a, b], paths: [line] })),
      PLACE_ROOT.temporary,
    ).children![0];
    // Two pins made here go in the TMC folder; a path drawn where there is
    // no camera goes to the trailing Paths folder — the file's own folders.
    expect(row.children?.map((node) => `${node.label} (${node.count})`)).toEqual([
      "TMC (2)",
      "Paths (1)",
    ]);
    expect(row.children?.map((node) => node.id)).toEqual([
      typeFolder(inFile("mixed.kmz"), "TMC"),
      trailing(inFile("mixed.kmz"), "Paths"),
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

  it("arranges the analyst's own loose work under My Places the way the file will", () => {
    const mine = rootNamed(tree([], doc({ pins: [pin(), pin()], cameras: [camera()] })), PLACE_ROOT.mine);
    // A camera named for no pin pairs with nothing, so it goes to the
    // trailing Cameras folder, after the type folders.
    expect(mine.children?.map((node) => `${node.label} (${node.count})`)).toEqual([
      "TMC (2)",
      "Cameras (1)",
    ]);
  });

  it("does not count a file's contents as loose work as well", () => {
    const [mineOwn, theirs] = [pin(), pin()];
    const rows = tree([file("client.kmz", [theirs.id])], doc({ pins: [mineOwn, theirs] }));
    const loose = rootNamed(rows, PLACE_ROOT.mine).children![0];
    expect(`${loose.label} (${loose.count})`).toBe("TMC (1)");
  });

  it("draws the loose work under Temporary Places — what was dragged onto the heading", () => {
    const [mineOwn, dropped] = [pin(), pin()];
    const rows = tree([], doc({ pins: [mineOwn, dropped] }), { looseTemporary: [dropped.id] });
    expect(labels(rootNamed(rows, PLACE_ROOT.temporary).children)).toEqual(["TMC"]);
    expect(labels(rootNamed(rows, PLACE_ROOT.mine).children)).toEqual(["TMC"]);
    expect(rootNamed(rows, PLACE_ROOT.temporary).children![0].children![0].id).toBe(
      placeItemId(TEMPORARY, "pins", dropped.id),
    );
  });

  it("puts a kept file under My Places rather than Temporary", () => {
    const p = pin();
    const kept = file("kept.kmz", [p.id], { home: "mine" });
    const rows = tree([kept], doc({ pins: [p] }));
    expect(labels(rootNamed(rows, PLACE_ROOT.mine).children)).toEqual(["kept.kmz"]);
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

  it("lists every pin under its type folder, as a row that can be picked", () => {
    const [a, b] = [pin("First"), pin("Second")];
    const pins = groupOf(rootNamed(tree([], doc({ pins: [a, b] })), PLACE_ROOT.mine), "TMC");
    expect(pins.children?.map((node) => node.id)).toEqual([
      placeItemId(MINE, "pins", a.id),
      placeItemId(MINE, "pins", b.id),
    ]);
    expect(pins.children?.every((node) => node.selectable)).toBe(true);
  });

  it("names a pin the way its card is named, not by where it was dropped", () => {
    const p = { ...pin("Bon Air St"), seq: 4 };
    const pins = groupOf(rootNamed(tree([], doc({ pins: [p] })), PLACE_ROOT.mine), "TMC");
    expect(pins.children![0].label).toBe("TMC-004");
    // The address is still there, as the tooltip — the card's "Source:" line.
    expect(pins.children![0].hint).toBe("Source: Bon Air St");
  });

  it("keeps a client's own name on a pin that still wears it, at the top of its file", () => {
    const theirs = { ...pin("Junction 12"), type: "SOURCE" as const, sourceName: "Junction 12" };
    const row = rootNamed(tree([file("client.kmz", [theirs.id])], doc({ pins: [theirs] })), PLACE_ROOT.temporary)
      .children![0];
    // An uploaded pin that arrived in no folder sits at the top of the file,
    // exactly where the export writes it — in no type folder.
    expect(row.children![0].label).toBe("Junction 12");
    expect(row.children![0].hint).toBeUndefined();
    expect(row.children![0].id).toBe(placeItemId(inFile("client.kmz"), "pins", theirs.id));
  });

  it("names the other kinds by their own labels, in the trailing folders they pair into", () => {
    const [ring, line, cam] = [area(), path(), camera()];
    const mine = rootNamed(
      tree([], doc({ polygons: [ring], paths: [line], cameras: [cam] })),
      PLACE_ROOT.mine,
    );
    expect(labels(mine.children)).toEqual(["Polygons", "Cameras"]);
    expect(groupOf(mine, "Polygons").children![0].label).toBe("An area");
    // A path drawn beside a camera follows the camera — the row after it.
    expect(labels(groupOf(mine, "Cameras").children)).toEqual(["A camera", "A path"]);
  });

  it("files an area under the pin it encloses, a camera under the pin whose number it carries, and a path under its camera", () => {
    const p = { ...pin("Main & 1st"), lat: 40.6, lon: -73.9, type: "ATR" as const, seq: 1 };
    const ring = newPolygon(
      [
        { lat: 40.599, lon: -73.901 },
        { lat: 40.601, lon: -73.901 },
        { lat: 40.601, lon: -73.899 },
        { lat: 40.599, lon: -73.899 },
      ],
      "Around",
    );
    const cam = newCamera(40.6001, -73.9001, "CAM-001");
    const line = newPath([{ lat: 40.6002, lon: -73.9002 }, { lat: 40.6003, lon: -73.9003 }], "Beside");
    const mine = rootNamed(
      tree([], doc({ pins: [p], polygons: [ring], cameras: [cam], paths: [line] })),
      PLACE_ROOT.mine,
    );
    const atr = groupOf(mine, "ATR");
    const pinRow = atr.children![0];
    expect(pinRow.label).toBe("ATR-001");
    // The pin keeps a checkbox of its own beside its attachments', and
    // starts rolled up like a folder — with a triangle, not a count.
    expect(pinRow.selfLeaf).toBe(true);
    expect(pinRow.collapsedByDefault).toBe(true);
    expect(pinRow.count).toBeUndefined();
    // One flat run under the pin: area, camera, the camera's path after it.
    expect(labels(pinRow.children)).toEqual(["Around", "CAM-001", "Beside"]);
    expect(pinRow.children!.every((row) => row.children === undefined)).toBe(true);
    // Each attachment is still its own row, under its own container.
    expect(pinRow.children![0].id).toBe(placeItemId(MINE, "polygons", ring.id));
    expect(pinRow.children![2].id).toBe(placeItemId(MINE, "paths", line.id));
    expect(labels(mine.children)).toEqual(["ATR"]);
  });

  it("draws an area under the pin it encloses wherever the two were filed — and keeps the area's own row id", () => {
    // The pin inside an uploaded file, the area drawn with nothing picked and
    // so loose under Temporary Places: the area follows the pin into the
    // file's rows, as the export writes it, under its own row id.
    const p = { ...pin("Main & 1st"), lat: 40.6, lon: -73.9, seq: 1 };
    const ring = newPolygon(
      [
        { lat: 40.599, lon: -73.901 },
        { lat: 40.601, lon: -73.901 },
        { lat: 40.601, lon: -73.899 },
        { lat: 40.599, lon: -73.899 },
      ],
      "Around",
    );
    const rows = tree([file("client.csv", [p.id])], doc({ pins: [p], polygons: [ring] }), {
      looseTemporary: [ring.id],
    });
    const temporary = rootNamed(rows, PLACE_ROOT.temporary);
    // No Polygons folder at the top of the heading: the area is with its pin.
    expect(labels(temporary.children)).toEqual(["client.csv"]);
    const pinRow = temporary.children![0].children![0].children![0];
    expect(pinRow.label).toBe("TMC-001");
    expect(labels(pinRow.children)).toEqual(["Around"]);
    expect(pinRow.children![0].id).toBe(placeItemId(TEMPORARY, "polygons", ring.id));
    // And the file's export takes the area with it, while the heading's is
    // unchanged — the scope is what the panel shows under the row.
    expect(scopeContents(placeFileId("client.csv"), shelf({ files: [file("client.csv", [p.id])], looseTemporary: [ring.id] }), doc({ pins: [p], polygons: [ring] })).polygons).toEqual([ring]);
  });

  it("keeps an item filed by hand in its container — it pairs only with what shares it", () => {
    // ATR-001 loose at the top, TMC-001 inside a file, and a camera numbered
    // 001 placed beside ATR-001 but dragged into the file: the file's own
    // pin of that number claims it, not the nearer one outside.
    const outside = { ...pin("Route 9"), lat: 40.6, lon: -73.9, type: "ATR" as const, seq: 1 };
    const inside = { ...pin("Main & 1st"), lat: 40.7, lon: -73.8, seq: 1 };
    const dragged = { ...newCamera(40.6001, -73.9001, "CAM-001"), placed: true };
    const rows = tree([file("client.kmz", [inside.id, dragged.id])], doc({ pins: [outside, inside], cameras: [dragged] }), {
      looseTemporary: [outside.id],
    });
    const temporary = rootNamed(rows, PLACE_ROOT.temporary);
    expect(labels(temporary.children)).toEqual(["ATR", "client.kmz"]);
    expect(temporary.children![0].children![0].children).toBeUndefined();
    const fileTmc = temporary.children![1].children![0];
    expect(labels(fileTmc.children![0].children)).toEqual(["CAM-001"]);

    // Not placed, the same camera goes to the nearest pin of its number.
    const free = { ...dragged, placed: false };
    const freeRows = tree([file("client.kmz", [inside.id, free.id])], doc({ pins: [outside, inside], cameras: [free] }), {
      looseTemporary: [outside.id],
    });
    const atr = rootNamed(freeRows, PLACE_ROOT.temporary).children![0];
    expect(labels(atr.children![0].children)).toEqual(["CAM-001"]);
  });

  it("keeps an area under Temporary Places out from under a kept pin — the two headings are two documents", () => {
    const p = { ...pin("Main & 1st"), lat: 40.6, lon: -73.9, seq: 1 };
    const ring = newPolygon(
      [
        { lat: 40.599, lon: -73.901 },
        { lat: 40.601, lon: -73.901 },
        { lat: 40.601, lon: -73.899 },
        { lat: 40.599, lon: -73.899 },
      ],
      "Around",
    );
    // The pin loose under My Places; the area loose under Temporary Places.
    const rows = tree([], doc({ pins: [p], polygons: [ring] }), { looseTemporary: [ring.id] });
    expect(labels(rootNamed(rows, PLACE_ROOT.mine).children)).toEqual(["TMC"]);
    expect(labels(rootNamed(rows, PLACE_ROOT.mine).children![0].children![0].children)).toBeUndefined();
    expect(labels(rootNamed(rows, PLACE_ROOT.temporary).children)).toEqual(["Polygons"]);
  });

  it("lists a route under its container, rolled up, faded and marked as not exported", () => {
    const route = newRoute(
      "Route 001",
      { at: { lat: 0, lon: 0 }, label: "Main St", address: "1 Main St" },
      { at: { lat: 1, lon: 1 }, label: "High St", address: "2 High St" },
      [],
      "",
    );
    const mine = rootNamed(tree([], doc({ routes: [route] })), PLACE_ROOT.mine);
    const group = groupOf(mine, "Route");
    expect(group.id).toBe(placeKindId(MINE, "routes"));
    expect(group.muted).toBe(true);
    expect(group.note).toBe("not exported");
    expect(group.collapsedByDefault).toBe(true);
    expect(group.exportable).toBeUndefined();
    expect(group.children![0].muted).toBe(true);
    expect(group.children![0].exportable).toBeUndefined();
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

  it("starts every folder of the arrangement rolled up, and only those", () => {
    const p = pin();
    const rows = tree([file("a.kmz", [p.id])], doc({ pins: [p] }));
    const temporary = rootNamed(rows, PLACE_ROOT.temporary);
    const fileRow = temporary.children![0];
    expect(temporary.collapsedByDefault).toBeUndefined();
    expect(fileRow.collapsedByDefault).toBeUndefined();
    expect(groupOf(fileRow, "TMC").collapsedByDefault).toBe(true);
    expect(groupOf(fileRow, "TMC").children![0].collapsedByDefault).toBeUndefined();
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

    const pins = groupOf(rootNamed(tree([], contents), PLACE_ROOT.mine), "ATR");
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
    expect(groupOf(row, "TMC").children?.map((node) => node.label)).toEqual(["TMC-001", "TMC-002"]);
  });
});

/**
 * Where everything is: which container each item is in, which heading that
 * puts it under, and what each container holds.
 */
describe("where everything is filed", () => {
  const [loose, inA, inF, dropped] = [pin(), pin(), pin(), pin()];
  const contents = doc({ pins: [loose, inA, inF, dropped] });
  const filed = shelf({
    files: [file("a.kmz", [inA.id])],
    folders: [folder("Site A", "f", { home: "mine", items: [inF.id] })],
    looseTemporary: [dropped.id],
  });

  it("answers for each item with the file, folder or heading that holds it", () => {
    expect(itemContainer(filed, inA.id)).toEqual(inFile("a.kmz"));
    expect(itemContainer(filed, inF.id)).toEqual(inFolder("f"));
    expect(itemContainer(filed, dropped.id)).toEqual(TEMPORARY);
    expect(itemContainer(filed, loose.id)).toEqual(MINE);
  });

  it("puts each item under its container's heading", () => {
    expect(itemHome(filed, inA.id)).toBe("temporary");
    expect(itemHome(filed, inF.id)).toBe("mine");
    expect(itemHome(filed, dropped.id)).toBe("temporary");
    expect(itemHome(filed, loose.id)).toBe("mine");
  });

  it("lists what one container holds, and nothing else", () => {
    expect(containerItems(contents, "pins", filed, inFolder("f"))).toEqual([inF]);
    expect(containerItems(contents, "pins", filed, MINE)).toEqual([loose]);
    expect(containerItems(contents, "pins", filed, TEMPORARY)).toEqual([dropped]);
  });

  it("names the heading any row is under", () => {
    expect(rowHome(filed, PLACE_ROOT.mine)).toBe("mine");
    expect(rowHome(filed, placeFileId("a.kmz"))).toBe("temporary");
    expect(rowHome(filed, placeFolderId("f"))).toBe("mine");
    expect(rowHome(filed, placeKindId(inFolder("f"), "pins"))).toBe("mine");
    expect(rowHome(filed, placeItemId(inFile("a.kmz"), "pins", inA.id))).toBe("temporary");
    expect(rowHome(filed, placeFolderId("gone"))).toBeNull();
  });
});

/**
 * Moving a row — Earth's drag, applied to the shelf: what may land where,
 * and what a landing changes. Never anything about the items themselves.
 */
describe("moving a row", () => {
  const [loose, inA, inF] = [pin(), pin(), pin()];
  const files = [file("a.kmz", [inA.id]), file("kept.kmz", [], { id: "kept", home: "mine" })];
  const folders = [
    folder("Site A", "f", { items: [inF.id] }),
    folder("North", "n", { parentId: "f" }),
    folder("Corner", "c", { parentId: "n" }),
    folder("Mine", "m", { home: "mine" }),
  ];
  const filed = shelf({ files, folders });
  const itemRow = placeItemId(inFile("a.kmz"), "pins", inA.id);
  const looseRow = placeItemId(MINE, "pins", loose.id);

  describe("what may be dropped where", () => {
    const may = (dragged: string, target: string) => canFileRow(filed, dragged, target);

    it("lets an item land on a folder, a file or a heading", () => {
      expect(may(itemRow, placeFolderId("f"))).toBe(true);
      expect(may(itemRow, placeFileId("kept"))).toBe(true);
      expect(may(itemRow, PLACE_ROOT.mine)).toBe(true);
      expect(may(itemRow, PLACE_ROOT.temporary)).toBe(true);
    });

    it("refuses an item, a file or a folder dropped on an item or a group", () => {
      expect(may(looseRow, itemRow)).toBe(false);
      expect(may(placeFileId("a.kmz"), itemRow)).toBe(false);
      expect(may(placeFolderId("m"), placeKindId(inFile("a.kmz"), "pins"))).toBe(false);
    });

    it("lets a file land on a folder or a heading, never on a file", () => {
      expect(may(placeFileId("a.kmz"), placeFolderId("f"))).toBe(true);
      expect(may(placeFileId("a.kmz"), PLACE_ROOT.mine)).toBe(true);
      expect(may(placeFileId("a.kmz"), placeFileId("kept"))).toBe(false);
    });

    it("lets a folder land on a folder, a file or a heading", () => {
      expect(may(placeFolderId("m"), placeFolderId("f"))).toBe(true);
      expect(may(placeFolderId("f"), PLACE_ROOT.mine)).toBe(true);
      expect(may(placeFolderId("f"), placeFileId("a.kmz"))).toBe(true);
    });

    it("never lets a folder into itself or into anything inside it", () => {
      expect(may(placeFolderId("f"), placeFolderId("f"))).toBe(false);
      expect(may(placeFolderId("f"), placeFolderId("n"))).toBe(false);
      expect(may(placeFolderId("f"), placeFolderId("c"))).toBe(false);
      // The other way round is fine: a folder can go up into its parent's parent.
      expect(may(placeFolderId("c"), placeFolderId("f"))).toBe(true);
    });

    it("never lets a file or a folder into a file or folder inside it", () => {
      const nested = shelf({
        files: [file("a.kmz", []), file("deep.kmz", [], { parentId: "in" })],
        folders: [folder("Inside A", "in", { parentId: "a.kmz" }), folder("Site A", "f")],
      });
      const mayNested = (dragged: string, target: string) => canFileRow(nested, dragged, target);
      // A file into the folder made inside it.
      expect(mayNested(placeFileId("a.kmz"), placeFolderId("in"))).toBe(false);
      // A folder into the file inside it.
      expect(mayNested(placeFolderId("in"), placeFileId("deep.kmz"))).toBe(false);
      // Out of the file and back in again is fine.
      expect(mayNested(placeFolderId("in"), placeFolderId("f"))).toBe(true);
      expect(mayNested(placeFolderId("f"), placeFileId("a.kmz"))).toBe(true);
    });

    it("lets nothing be dropped on a row it does not know", () => {
      expect(may(itemRow, "base.roads")).toBe(false);
      expect(may(PLACE_ROOT.mine, placeFolderId("f"))).toBe(false);
    });
  });

  describe("an item", () => {
    it("leaves its file for a folder", () => {
      const next = fileRowInto(filed, itemRow, placeFolderId("f"));
      expect(itemContainer(next, inA.id)).toEqual(inFolder("f"));
      expect(next.files[0].items).toEqual([]);
      expect(next.folders[0].items).toEqual([inF.id, inA.id]);
    });

    it("goes into a file, as if the file had brought it", () => {
      const next = fileRowInto(filed, looseRow, placeFileId("kept"));
      expect(next.files[1].items).toEqual([loose.id]);
      expect(itemHome(next, loose.id)).toBe("mine");
    });

    it("becomes loose under My Places on that heading, and listed under Temporary Places on the other", () => {
      const mine = fileRowInto(filed, itemRow, PLACE_ROOT.mine);
      expect(itemContainer(mine, inA.id)).toEqual(MINE);
      expect(mine.looseTemporary).toEqual([]);

      const temporary = fileRowInto(filed, looseRow, PLACE_ROOT.temporary);
      expect(itemContainer(temporary, loose.id)).toEqual(TEMPORARY);
      expect(temporary.looseTemporary).toEqual([loose.id]);
    });

    it("changes nothing about the item — it is the same pin somewhere else", () => {
      const contents = doc({ pins: [inA] });
      fileRowInto(filed, itemRow, placeFolderId("f"));
      expect(contents.pins).toEqual([inA]);
    });

    it("hands the very same shelf back when dropped where it already is", () => {
      expect(fileRowInto(filed, itemRow, placeFileId("a.kmz"))).toBe(filed);
      expect(fileRowInto(filed, looseRow, PLACE_ROOT.mine)).toBe(filed);
    });
  });

  describe("a file", () => {
    it("goes into a folder, taking that folder's heading", () => {
      const next = fileRowInto(filed, placeFileId("a.kmz"), placeFolderId("m"));
      expect(next.files[0]).toMatchObject({ parentId: "m", home: "mine" });
      // Its items go where it goes: the file is a folder over them.
      expect(itemHome(next, inA.id)).toBe("mine");
    });

    it("is kept — Temporary to My Places — and let go of again", () => {
      const kept = fileRowInto(filed, placeFileId("a.kmz"), PLACE_ROOT.mine);
      expect(kept.files[0]).toMatchObject({ home: "mine", parentId: null });
      const back = fileRowInto(kept, placeFileId("a.kmz"), PLACE_ROOT.temporary);
      expect(back.files[0]).toMatchObject({ home: "temporary", parentId: null });
    });

    it("leaves the other files where they are, and the very same shelf when it is already there", () => {
      const next = fileRowInto(filed, placeFileId("a.kmz"), PLACE_ROOT.mine);
      expect(next.files[1]).toBe(files[1]);
      expect(fileRowInto(filed, placeFileId("a.kmz"), PLACE_ROOT.temporary)).toBe(filed);
    });

    it("takes the folders made inside it along when it changes heading", () => {
      const inside = folder("Inside A", "in", { parentId: "a.kmz", items: [inF.id] });
      const next = fileRowInto(shelf({ files, folders: [inside] }), placeFileId("a.kmz"), PLACE_ROOT.mine);
      expect(next.files[0]).toMatchObject({ home: "mine", parentId: null });
      expect(next.folders[0]).toMatchObject({ home: "mine", parentId: "a.kmz" });
      expect(itemHome(next, inF.id)).toBe("mine");
    });
  });

  describe("a folder", () => {
    it("goes into another folder with everything in it, all of it changing heading", () => {
      const next = fileRowInto(
        shelf({ files: [file("in.kmz", [], { parentId: "n" })], folders }),
        placeFolderId("f"),
        placeFolderId("m"),
      );
      expect(next.folders.find((f) => f.id === "f")).toMatchObject({ parentId: "m", home: "mine" });
      expect(next.folders.find((f) => f.id === "n")).toMatchObject({ parentId: "f", home: "mine" });
      expect(next.folders.find((f) => f.id === "c")).toMatchObject({ parentId: "n", home: "mine" });
      expect(next.files[0]).toMatchObject({ parentId: "n", home: "mine" });
      expect(itemHome(next, inF.id)).toBe("mine");
    });

    it("goes up to the top of a heading", () => {
      const next = fileRowInto(filed, placeFolderId("c"), PLACE_ROOT.temporary);
      expect(next.folders.find((f) => f.id === "c")).toMatchObject({ parentId: null, home: "temporary" });
    });

    it("goes into a file, taking that file's heading", () => {
      const next = fileRowInto(filed, placeFolderId("m"), placeFileId("a.kmz"));
      expect(next.folders.find((f) => f.id === "m")).toMatchObject({ parentId: "a.kmz", home: "temporary" });
    });

    it("leaves the folder of the arrangement it was made in, dropped on its own file or anywhere else", () => {
      const inTmc = folder("In TMC", "t", { parentId: "a.kmz", within: { role: "type", path: ["TMC"] } });
      const made = shelf({ files, folders: [inTmc] });
      const out = fileRowInto(made, placeFolderId("t"), placeFileId("a.kmz"));
      expect(out.folders[0]).toEqual({ ...folder("In TMC", "t"), parentId: "a.kmz" });
      expect(fileRowInto(made, placeFolderId("t"), PLACE_ROOT.mine).folders[0].within).toBeUndefined();
      // Put back inside it — how a dragged TMC takes it along — and nothing to do once it is there.
      const back = fileRowInto(out, placeFolderId("t"), placeFileId("a.kmz"), { role: "type", path: ["TMC"] });
      expect(back.folders[0]).toEqual(inTmc);
      expect(fileRowInto(made, placeFolderId("t"), placeFileId("a.kmz"), { role: "type", path: ["TMC"] })).toBe(made);
    });

    it("refuses itself and its own contents, and hands back the same shelf", () => {
      expect(fileRowInto(filed, placeFolderId("f"), placeFolderId("n"))).toBe(filed);
      expect(fileRowInto(filed, placeFolderId("n"), placeFolderId("f"))).toBe(filed);
    });
  });
});

describe("what the panel is hiding", () => {
  it("hides nothing until a box is cleared", () => {
    const p = pin();
    expect(hiddenItemIds(shelf(), doc({ pins: [p] }), {})).toEqual(new Set());
  });

  it("hides one pin from its own row, without touching the pin beside it", () => {
    const [a, b] = [pin(), pin()];
    const state: LayerState = { [placeItemId(MINE, "pins", a.id)]: false };
    expect(hiddenItemIds(shelf(), doc({ pins: [a, b] }), state)).toEqual(new Set([a.id]));
  });

  it("hides one file's pins from their type folder, without touching the file beside it", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("a.kmz", [a.id]), file("b.kmz", [b.id])];
    const contents = doc({ pins: [a, b] });
    const group = rootNamed(tree(files, contents), PLACE_ROOT.temporary).children![0].children![0];
    expect(group.id).toBe(typeFolder(inFile("a.kmz"), "TMC"));
    expect(hiddenItemIds(shelf({ files }), contents, toggleLayer(group, {}))).toEqual(new Set([a.id]));
  });

  it("hides the analyst's loose pins from their type folder, without touching an uploaded file's", () => {
    const [loose, theirs] = [pin(), pin()];
    const files = [file("a.kmz", [theirs.id])];
    const contents = doc({ pins: [loose, theirs] });
    const group = rootNamed(tree(files, contents), PLACE_ROOT.mine).children![0];
    expect(group.id).toBe(typeFolder(MINE, "TMC"));
    expect(hiddenItemIds(shelf({ files }), contents, toggleLayer(group, {}))).toEqual(new Set([loose.id]));
  });

  it("hides a pin and what is filed under it from the pin's own box, and the pin alone stays a row of its own", () => {
    const p = { ...pin(), lat: 40.6, lon: -73.9 };
    const ring = newPolygon(
      [
        { lat: 40.599, lon: -73.901 },
        { lat: 40.601, lon: -73.901 },
        { lat: 40.601, lon: -73.899 },
        { lat: 40.599, lon: -73.899 },
      ],
      "Around",
    );
    const contents = doc({ pins: [p], polygons: [ring] });
    const pinRow = rootNamed(tree([], contents), PLACE_ROOT.mine).children![0].children![0];
    expect(pinRow.selfLeaf).toBe(true);
    // The pin's box takes the area with it…
    expect(hiddenItemIds(shelf(), contents, toggleLayer(pinRow, {}))).toEqual(new Set([p.id, ring.id]));
    // …and the area's own box takes only the area, leaving the pin's row mixed.
    const areaOnly = toggleLayer(pinRow.children![0], {});
    expect(hiddenItemIds(shelf(), contents, areaOnly)).toEqual(new Set([ring.id]));
    expect(layerCheck(pinRow, areaOnly)).toBe("mixed");
  });

  it("hides what is filed in a folder from the folder's row", () => {
    const [p, c] = [pin(), camera()];
    const folders = [folder("Site A", "f", { items: [p.id, c.id] })];
    const contents = doc({ pins: [p], cameras: [c] });
    const row = rootNamed(tree([], contents, { folders }), PLACE_ROOT.temporary).children![0];
    expect(hiddenItemIds(shelf({ folders }), contents, toggleLayer(row, {}))).toEqual(new Set([p.id, c.id]));
  });

  it("clears a whole file from its own row, the way a folder clears its branch", () => {
    const [p, c] = [pin(), camera()];
    const files = [file("a.kmz", [p.id, c.id])];
    const contents = doc({ pins: [p], cameras: [c] });
    const row = rootNamed(tree(files, contents), PLACE_ROOT.temporary).children![0];
    expect(hiddenItemIds(shelf({ files }), contents, toggleLayer(row, {}))).toEqual(new Set([p.id, c.id]));
  });

  it("hides a route by its own row", () => {
    const route = { id: "r1" } as PlaceDoc["routes"][number];
    const state: LayerState = { [placeItemId(MINE, "routes", "r1")]: false };
    expect(hiddenItemIds(shelf(), doc({ routes: [route] }), state)).toEqual(new Set(["r1"]));
  });

  it("ignores a group's own id in the state — a group stores nothing, its rows do", () => {
    const p = pin();
    const state: LayerState = { [MINE_LAYER.pins]: false };
    expect(hiddenItemIds(shelf(), doc({ pins: [p] }), state)).toEqual(new Set());
  });

  it("brings the whole group back from the group's box after one row was hidden", () => {
    const [a, b] = [pin(), pin()];
    const contents = doc({ pins: [a, b] });
    const group = rootNamed(tree([], contents), PLACE_ROOT.mine).children![0];
    const oneOff: LayerState = { [placeItemId(MINE, "pins", a.id)]: false };
    // Mixed resolves upward — everything shown — the way layers.ts promises.
    expect(hiddenItemIds(shelf(), contents, toggleLayer(group, oneOff))).toEqual(new Set());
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
  const filedAway = pin("Filed");
  const dropped = pin("Dropped");
  const files = [
    file("open.kmz", [theirs.id]),
    file("kept.kmz", [kept.id], { id: "kept", home: "mine" }),
  ];
  const folders = [
    folder("Site A", "f", { home: "mine", items: [filedAway.id] }),
    folder("North", "n", { home: "mine", parentId: "f" }),
  ];
  const filed = shelf({ files, folders, looseTemporary: [dropped.id] });
  const contents = doc({ pins: [loose, theirs, kept, filedAway, dropped] });
  const names = (written: PlaceDoc) => written.pins.map((p) => p.origName).sort();

  it("gives My Places its own loose work and everything kept under it, however it is filed", () => {
    expect(names(scopeContents(PLACE_ROOT.mine, filed, contents))).toEqual(["Filed", "Kept", "Mine"]);
  });

  it("gives Temporary Places what is open there and what was dropped on it — never My Places' loose work", () => {
    expect(names(scopeContents(PLACE_ROOT.temporary, filed, contents))).toEqual(["Dropped", "Theirs"]);
  });

  it("gives one file exactly what it holds", () => {
    expect(names(scopeContents(placeFileId("kept"), filed, contents))).toEqual(["Kept"]);
  });

  it("gives a file what is filed in the folders made inside it too, and offers those folders", () => {
    const inner = pin("Inner");
    const inside = shelf({
      files,
      folders: [...folders, folder("Inside", "in", { home: "mine", parentId: "kept", items: [inner.id] })],
    });
    const all = doc({ pins: [kept, inner, loose] });
    expect(names(scopeContents(placeFileId("kept"), inside, all))).toEqual(["Inner", "Kept"]);
    expect(names(scopeContents(placeFolderId("in"), inside, all))).toEqual(["Inner"]);
    expect(exportScopes(inside, all).map((scope) => scope.label)).toEqual([
      "My Places",
      "kept.kmz",
      "Inside",
    ]);
  });

  it("gives a folder what is filed in it, its folders and the files inside them", () => {
    const deep = pin("Deep");
    const inside = shelf({
      files: [file("inner.kmz", [deep.id], { parentId: "n" })],
      folders,
    });
    const written = scopeContents(placeFolderId("f"), inside, doc({ pins: [filedAway, deep, loose] }));
    expect(names(written)).toEqual(["Deep", "Filed"]);
  });

  it("answers empty for a file or folder that is no longer there", () => {
    expect(scopeContents(placeFileId("vanished"), filed, contents)).toEqual(EMPTY_PLACE_DOC);
    expect(scopeContents(placeFolderId("vanished"), filed, contents)).toEqual(EMPTY_PLACE_DOC);
  });

  it("offers both headings and every file and folder with something in it, in the tree's order", () => {
    expect(exportScopes(filed, contents).map((scope) => scope.label)).toEqual([
      "My Places",
      "kept.kmz",
      "Site A",
      "Temporary Places",
      "open.kmz",
    ]);
  });

  it("offers no heading that would write an empty file", () => {
    expect(exportScopes(shelf(), doc({ pins: [loose] })).map((s) => s.label)).toEqual(["My Places"]);
  });

  it("says how much each scope holds", () => {
    const mine = exportScopes(filed, contents).find((s) => s.id === PLACE_ROOT.mine)!;
    expect(mine.summary).toBe("3 pins");
  });

  it("exports a row that is switched off — hiding is a way of looking, not of editing", () => {
    // scopeContents is handed no visibility state at all, which is the point:
    // there is no way for a checkbox to reach it.
    const written = scopeContents(PLACE_ROOT.mine, filed, contents);
    expect(written.pins).toHaveLength(3);
  });
});

/**
 * The analyst's own folders — Earth's Add ▸ Folder — as rows: under their
 * heading among the files, nested as deep as they go, holding what is filed
 * in them, and made where Earth would make them.
 */
describe("folders of the analyst's own", () => {
  const rows = (folders: PlaceFolder[], files: PlaceFile[] = [], d: PlaceDoc = EMPTY_PLACE_DOC) =>
    placesTree(shelf({ files, folders }), d, NO_ICONS);

  it("draws a folder under the heading it belongs to", () => {
    const tree = rows([folder("Site A", "a"), folder("Kept", "k", { home: "mine" })]);
    expect(labels(rootNamed(tree, PLACE_ROOT.temporary).children)).toEqual(["Site A"]);
    expect(labels(rootNamed(tree, PLACE_ROOT.mine).children)).toEqual(["Kept"]);
  });

  it("interleaves files and folders by when each arrived, newest at the bottom", () => {
    const tree = rows(
      [folder("Made second", "f2", { createdAt: 2 }), folder("Made fourth", "f4", { createdAt: 4 })],
      [file("first.kmz", [], { openedAt: 1 }), file("third.kmz", [], { openedAt: 3 })],
    );
    expect(labels(rootNamed(tree, PLACE_ROOT.temporary).children)).toEqual([
      "first.kmz",
      "Made second",
      "third.kmz",
      "Made fourth",
    ]);
  });

  it("keeps the loose work ahead of everything under My Places", () => {
    const tree = rows([folder("Kept", "k", { home: "mine" })], [], doc({ pins: [pin()] }));
    expect(labels(rootNamed(tree, PLACE_ROOT.mine).children)).toEqual(["TMC", "Kept"]);
  });

  it("nests a folder's folders under it, as deep as they go", () => {
    const tree = rows([
      folder("Site A", "a"),
      folder("North", "n", { parentId: "a" }),
      folder("Corner", "c", { parentId: "n" }),
      folder("South", "s", { parentId: "a" }),
    ]);
    const site = rootNamed(tree, PLACE_ROOT.temporary).children![0];
    expect(labels(site.children)).toEqual(["North", "South"]);
    expect(labels(site.children![0].children)).toEqual(["Corner"]);
    // An empty folder is a leaf, as far as the tree is concerned: nothing to
    // unroll, and its own checkbox to answer for.
    expect(site.children![1].children).toEqual([]);
  });

  it("draws what is filed in a folder under it, arranged, ahead of its files and folders", () => {
    const [p, c] = [pin(), camera()];
    const tree = rows(
      [folder("Site A", "a", { items: [p.id, c.id] }), folder("North", "n", { parentId: "a" })],
      [file("in.kmz", [], { parentId: "a" })],
      doc({ pins: [p], cameras: [c] }),
    );
    const site = rootNamed(tree, PLACE_ROOT.temporary).children![0];
    expect(labels(site.children)).toEqual(["TMC", "Cameras", "in.kmz", "North"]);
    expect(site.children![0].id).toBe(typeFolder(inFolder("a"), "TMC"));
    expect(site.children![0].children![0].id).toBe(placeItemId(inFolder("a"), "pins", p.id));
    // Filed in the folder, the pin is not loose work any more.
    expect(rootNamed(tree, PLACE_ROOT.mine).children).toEqual([]);
  });

  it("draws a folder made inside a file under that file, after what the file brought", () => {
    const [p, q] = [pin(), pin()];
    const tree = rows(
      [folder("Inside", "in", { parentId: "client.kmz", items: [q.id] })],
      [file("client.kmz", [p.id]), file("other.kmz", [])],
      doc({ pins: [p, q] }),
    );
    const temporary = rootNamed(tree, PLACE_ROOT.temporary);
    // Inside the file, not beside it under Temporary Places.
    expect(labels(temporary.children)).toEqual(["client.kmz", "other.kmz"]);
    const client = temporary.children![0];
    expect(labels(client.children)).toEqual(["TMC", "Inside"]);
    expect(client.children![1].id).toBe(placeFolderId("in"));
    expect(client.children![1].children![0].children![0].id).toBe(placeItemId(inFolder("in"), "pins", q.id));
    // The file's count says how much is under it, the folder's pin included.
    expect(client.count).toBe(2);
  });

  it("draws a folder made inside a file's TMC inside that TMC, after its pins — and in the file once TMC has gone", () => {
    const [p, q] = [pin(), pin()];
    const inTmc = folder("Inside TMC", "in", {
      parentId: "client.kmz",
      within: { role: "type", path: ["TMC"] },
      items: [q.id],
    });
    const inPolygons = folder("Inside Polygons", "ip", {
      parentId: "client.kmz",
      within: { role: "trailing", path: ["Polygons"] },
    });
    const client = (pins: PlaceDoc["pins"]) =>
      rootNamed(
        rows([inTmc, inPolygons], [file("client.kmz", pins.map((x) => x.id))], doc({ pins: [...pins, q] })),
        PLACE_ROOT.temporary,
      ).children![0];

    const tmc = client([p]).children![0];
    expect(tmc.id).toBe(typeFolder(inFile("client.kmz"), "TMC"));
    expect(tmc.children!.map((row) => row.id)).toEqual([
      placeItemId(inFile("client.kmz"), "pins", p.id),
      placeFolderId("in"),
    ]);
    // What is filed in it is drawn inside it, arranged as anywhere else.
    expect(tmc.children![1].children![0].children![0].id).toBe(placeItemId(inFolder("in"), "pins", q.id));
    // Its pins count towards TMC's, as they are written inside it.
    expect(tmc.count).toBe(2);
    // No Polygons folder in this file to hold the other: it stands in the
    // file with its folders, rather than out of sight.
    expect(labels(client([p]).children)).toEqual(["TMC", "Inside Polygons"]);

    // Nothing of the file's own in TMC any more: the folder stands in the file.
    expect(labels(client([]).children)).toEqual(["Inside TMC", "Inside Polygons"]);
  });

  it("puts a file or folder whose parent has gone at the top of its heading, not out of sight", () => {
    const tree = rows([folder("Orphan", "o", { parentId: "gone" })], [file("a.kmz", [], { parentId: "gone" })]);
    expect(labels(rootNamed(tree, PLACE_ROOT.temporary).children)).toEqual(["a.kmz", "Orphan"]);
  });

  it("lets a folder be picked, renamed, deleted, dragged and dropped on, and starts it open", () => {
    const [site] = rootNamed(rows([folder("Site A", "a")]), PLACE_ROOT.temporary).children!;
    expect(site.id).toBe(placeFolderId("a"));
    expect(site.selectable).toBe(true);
    expect(site.renamable).toBe(true);
    expect(site.deletable).toBe(true);
    expect(site.draggable).toBe(true);
    expect(site.dropTarget).toBe(true);
    expect(site.removable).toBeUndefined();
    expect(site.collapsedByDefault).toBeUndefined();
  });

  it("reads a folder back out of its row, and nothing else out of it", () => {
    expect(placeFolderOfNode(placeFolderId("a"))).toBe("a");
    expect(placeFolderOfNode(placeFileId("a"))).toBeNull();
    expect(placeFolderOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(placeFolderOfNode(placeKindId(inFolder("a"), "pins"))).toBeNull();
    expect(placeItemOfNode(placeFolderId("a"))).toBeNull();
    expect(placeGroupOfNode(placeFolderId("a"))).toBeNull();
    expect(fileIdFromNode(placeFolderId("a"))).toBe("");
  });

  describe("where a new folder goes", () => {
    const p = pin();
    const folders = [folder("Site A", "a"), folder("North", "n", { parentId: "a" })];
    const files = [file("client.kmz", [p.id]), file("second.kmz", [], { home: "mine" })];
    const tree = rows(folders, files, doc({ pins: [p, pin()] }));
    const placed = (id: string | null) => folderPlacement(tree, shelf({ files, folders }), id);

    it("goes to the top of Temporary Places when nothing is picked", () => {
      expect(placed(null)).toEqual({ home: "temporary", parentId: null });
    });

    it("goes into a picked heading", () => {
      expect(placed(PLACE_ROOT.mine)).toEqual({ home: "mine", parentId: null });
      expect(placed(PLACE_ROOT.temporary)).toEqual({ home: "temporary", parentId: null });
    });

    it("goes into a picked folder, however deep", () => {
      expect(placed(placeFolderId("a"))).toEqual({ home: "temporary", parentId: "a" });
      expect(placed(placeFolderId("n"))).toEqual({ home: "temporary", parentId: "n" });
    });

    it("goes into a picked file — inside it, not beside it under its heading", () => {
      expect(placed(placeFileId("client.kmz"))).toEqual({ home: "temporary", parentId: "client.kmz" });
      expect(placed(placeFileId("second.kmz"))).toEqual({ home: "mine", parentId: "second.kmz" });
    });

    it("goes inside a picked folder of the arrangement — a file's TMC, My Places' TMC — in the container that makes it", () => {
      const tmc = { role: "type", path: ["TMC"] };
      expect(placed(typeFolder(inFile("client.kmz"), "TMC"))).toEqual({
        home: "temporary",
        parentId: "client.kmz",
        within: tmc,
      });
      expect(placed(typeFolder(MINE, "TMC"))).toEqual({ home: "mine", parentId: null, within: tmc });
      expect(placed(trailing(inFolder("a"), "Polygons"))).toEqual({
        home: "temporary",
        parentId: "a",
        within: { role: "trailing", path: ["Polygons"] },
      });
    });

    it("goes beside a picked item — in the folder of the arrangement it sits in", () => {
      expect(placed(placeItemId(inFile("client.kmz"), "pins", p.id))).toEqual({
        home: "temporary",
        parentId: "client.kmz",
        within: { role: "type", path: ["TMC"] },
      });
    });

    it("falls back to Temporary Places for a row the tree no longer has", () => {
      expect(placed(placeFolderId("gone"))).toEqual({ home: "temporary", parentId: null });
    });
  });

  it("takes a folder's folders with it when it goes", () => {
    const filed = shelf({
      folders: [
        folder("Site A", "a"),
        folder("North", "n", { parentId: "a" }),
        folder("Corner", "c", { parentId: "n" }),
        folder("Other", "o"),
      ],
    });
    expect(folderContents(filed, "a").folders).toEqual(new Set(["a", "n", "c"]));
    expect(folderContents(filed, "n").folders).toEqual(new Set(["n", "c"]));
    expect(folderContents(filed, "o").folders).toEqual(new Set(["o"]));
  });

  it("knows everything a file holds — what it brought, the folders made in it, and what is in those", () => {
    const filed = shelf({
      folders: [
        folder("Inside", "in", { parentId: "client.kmz", items: ["p2"] }),
        folder("Deeper", "d", { parentId: "in", items: ["p3"] }),
        folder("Elsewhere", "e", { items: ["p9"] }),
      ],
      files: [
        file("client.kmz", ["p1"]),
        file("nested.kmz", ["p4"], { parentId: "d" }),
        file("other.kmz", ["p8"]),
      ],
    });
    expect(fileContents(filed, "client.kmz")).toEqual({
      folders: new Set(["in", "d"]),
      files: new Set(["client.kmz", "nested.kmz"]),
      items: new Set(["p1", "p2", "p3", "p4"]),
    });
    expect(fileContents(filed, "other.kmz")).toEqual({
      folders: new Set(),
      files: new Set(["other.kmz"]),
      items: new Set(["p8"]),
    });
  });

  it("knows everything a folder holds — its folders, their files, and what is filed in any of them", () => {
    const filed = shelf({
      folders: [
        folder("Site A", "a", { items: ["p1"] }),
        folder("North", "n", { parentId: "a", items: ["p2"] }),
        folder("Other", "o", { items: ["p9"] }),
      ],
      files: [file("in.kmz", ["p3"], { parentId: "n" }), file("out.kmz", ["p8"])],
    });
    expect(folderContents(filed, "a")).toEqual({
      folders: new Set(["a", "n"]),
      files: new Set(["in.kmz"]),
      items: new Set(["p1", "p2", "p3"]),
    });
  });

  it("lists what sits directly inside a container — inside a file, only its folders", () => {
    const filed = shelf({
      folders: [
        folder("Site A", "a"),
        folder("North", "n", { parentId: "a", createdAt: 3 }),
        folder("Made in in.kmz", "m", { parentId: "in.kmz" }),
      ],
      files: [file("in.kmz", [], { parentId: "a", openedAt: 2 }), file("top.kmz", [])],
    });
    expect(entriesUnder(filed, inFolder("a")).map((e) => (e.type === "file" ? e.file.name : e.folder.name))).toEqual([
      "in.kmz",
      "North",
    ]);
    expect(entriesUnder(filed, TEMPORARY).map((e) => (e.type === "file" ? e.file.name : e.folder.name))).toEqual([
      "top.kmz",
      "Site A",
    ]);
    expect(entriesUnder(filed, inFile("top.kmz"))).toEqual([]);
    expect(entriesUnder(filed, inFile("in.kmz")).map((e) => (e.type === "file" ? e.file.name : e.folder.name))).toEqual([
      "Made in in.kmz",
    ]);
  });
});

/**
 * Earth's rule for new work: what you make goes into the folder — or the
 * file — you have picked; the filing is what a step does beside adding the
 * item, so one undo takes both.
 */
describe("where new work lands", () => {
  const p = pin();
  const folders = [
    folder("Site A", "a"),
    folder("North", "n", { parentId: "a" }),
    folder("Kept", "k", { home: "mine" }),
  ];
  const files = [file("client.kmz", [p.id])];
  const filed = shelf({ files, folders });
  const rows = placesTree(filed, doc({ pins: [p, pin()] }), NO_ICONS);
  const lands = (id: string | null) => newItemDestination(rows, filed, id);

  it("goes to the top of Temporary Places when nothing is picked — made, on the map, and not kept", () => {
    expect(lands(null)).toEqual(TEMPORARY);
  });

  it("goes to the top of a picked heading", () => {
    expect(lands(PLACE_ROOT.mine)).toEqual(MINE);
    expect(lands(PLACE_ROOT.temporary)).toEqual(TEMPORARY);
  });

  it("goes into a picked folder, however deep, under either heading", () => {
    expect(lands(placeFolderId("a"))).toEqual(inFolder("a"));
    expect(lands(placeFolderId("n"))).toEqual(inFolder("n"));
    expect(lands(placeFolderId("k"))).toEqual(inFolder("k"));
  });

  it("goes into a picked file — as a new folder does", () => {
    expect(lands(placeFileId("client.kmz"))).toEqual(inFile("client.kmz"));
    expect(folderPlacement(rows, filed, placeFileId("client.kmz"))).toEqual({
      home: "temporary",
      parentId: "client.kmz",
    });
  });

  it("goes beside a picked item or folder of the arrangement — into the file, folder or heading it sits in", () => {
    expect(lands(placeItemId(inFile("client.kmz"), "pins", p.id))).toEqual(inFile("client.kmz"));
    expect(lands(typeFolder(inFile("client.kmz"), "TMC"))).toEqual(inFile("client.kmz"));
    expect(lands(typeFolder(MINE, "TMC"))).toEqual(MINE);
  });

  it("falls back to Temporary Places for a row the tree no longer has", () => {
    expect(lands(placeFolderId("gone"))).toEqual(TEMPORARY);
  });

  describe("filing what was made", () => {
    it("lists it in the picked folder", () => {
      const next = fileItemsInto(filed, inFolder("n"), ["x", "y"]);
      expect(next.folders.find((entry) => entry.id === "n")!.items).toEqual(["x", "y"]);
      expect(itemContainer(next, "x")).toEqual(inFolder("n"));
      expect(itemHome(next, "x")).toBe("temporary");
      expect(itemHome(fileItemsInto(filed, inFolder("k"), ["x"]), "x")).toBe("mine");
    });

    it("lists it as the loose work under Temporary Places", () => {
      const next = fileItemsInto(filed, TEMPORARY, ["x"]);
      expect(next.looseTemporary).toEqual(["x"]);
      expect(itemContainer(next, "x")).toEqual(TEMPORARY);
    });

    it("lists nothing under My Places — loose there is what nothing claims", () => {
      const next = fileItemsInto(filed, MINE, ["x"]);
      expect(next).toBe(filed);
      expect(itemContainer(next, "x")).toEqual(MINE);
    });

    it("lists it with what a file brought", () => {
      const next = fileItemsInto(filed, inFile("client.kmz"), ["x"]);
      expect(next.files[0].items).toEqual([p.id, "x"]);
    });

    it("hands the very same shelf back with nothing to file", () => {
      expect(fileItemsInto(filed, inFolder("a"), [])).toBe(filed);
    });

    it("sends it to the top of Temporary Places when the folder has gone meanwhile", () => {
      const next = fileItemsInto(filed, inFolder("gone"), ["x"]);
      expect(next.looseTemporary).toEqual(["x"]);
      expect(next.folders).toBe(filed.folders);
    });

    it("leaves the rest of the document as it was — the shelf is the document itself", () => {
      const withRegion = { ...filed, region: "SOCAL" };
      expect(fileItemsInto(withRegion, inFolder("a"), ["x"]).region).toBe("SOCAL");
    });
  });

  describe("where a new file goes under a destination", () => {
    it("names the folder and its heading", () => {
      expect(placementIn(filed, inFolder("n"))).toEqual({ home: "temporary", parentId: "n" });
      expect(placementIn(filed, inFolder("k"))).toEqual({ home: "mine", parentId: "k" });
    });

    it("names no folder at the top of a heading", () => {
      expect(placementIn(filed, MINE)).toEqual({ home: "mine", parentId: null });
      expect(placementIn(filed, TEMPORARY)).toEqual({ home: "temporary", parentId: null });
    });

    it("falls back to the top of Temporary Places for a folder that has gone", () => {
      expect(placementIn(filed, inFolder("gone"))).toEqual({ home: "temporary", parentId: null });
    });
  });

  describe("what the panel says the destination is", () => {
    it("names the folder, the file or the heading", () => {
      expect(describeDestination(filed, inFolder("a"))).toBe("Site A");
      expect(describeDestination(filed, inFile("client.kmz"))).toBe("client.kmz");
      expect(describeDestination(filed, MINE)).toBe("My Places");
      expect(describeDestination(filed, TEMPORARY)).toBe("Temporary Places");
    });

    it("says Temporary Places for a folder that has gone", () => {
      expect(describeDestination(filed, inFolder("gone"))).toBe("Temporary Places");
    });
  });
});

describe("row ids", () => {
  it("finds the file behind a row, and behind one of its groups or items", () => {
    expect(fileIdFromNode(placeFileId("abc"))).toBe("abc");
    expect(fileIdFromNode(placeKindId(inFile("abc"), "pins"))).toBe("abc");
    expect(fileIdFromNode(placeItemId(inFile("abc"), "pins", "p1"))).toBe("abc");
  });

  it("finds none behind a row that is not a file's", () => {
    expect(fileIdFromNode(MINE_LAYER.pins)).toBe("");
    expect(fileIdFromNode(placeItemId(MINE, "pins", "p1"))).toBe("");
    expect(fileIdFromNode(placeItemId(inFolder("abc"), "pins", "p1"))).toBe("");
  });

  it("recognises every checkbox belonging to one file, or to one folder's own rows", () => {
    expect(isPlaceKeyOf("abc", placeFileId("abc"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeKindId(inFile("abc"), "pins"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeItemId(inFile("abc"), "pins", "p1"))).toBe(true);
    expect(isFolderKeyOf("f", placeFolderId("f"))).toBe(true);
    expect(isFolderKeyOf("f", placeItemId(inFolder("f"), "pins", "p1"))).toBe(true);
    expect(isFolderKeyOf("f", placeFileId("f"))).toBe(false);
  });

  it("leaves another file's alone, even one whose id starts the same", () => {
    expect(isPlaceKeyOf("abc", placeKindId(inFile("abcd"), "pins"))).toBe(false);
    expect(isPlaceKeyOf("abc", MINE_LAYER.pins)).toBe(false);
    expect(isPlaceKeyOf("abc", placeItemId(MINE, "pins", "p1"))).toBe(false);
  });

  it("gives each file its own id, so the same KMZ uploaded twice is two rows", () => {
    expect(newPlaceId()).not.toBe(newPlaceId());
  });

  it("names My Places' loose groups as it always has", () => {
    expect(placeKindId(MINE, "pins")).toBe(MINE_LAYER.pins);
    expect(placeKindId(TEMPORARY, "pins")).toBe("places.temporary.pins");
    expect(placeKindId(inFolder("f"), "pins")).toBe("places.folder.f.pins");
  });

  it("reads the item back out of its row — under a file, a folder, or loose under either heading", () => {
    expect(placeItemOfNode(placeItemId(inFile("abc"), "cameras", "c1"))).toEqual({ kind: "cameras", id: "c1" });
    expect(placeItemOfNode(placeItemId(inFolder("f"), "cameras", "c1"))).toEqual({ kind: "cameras", id: "c1" });
    expect(placeItemOfNode(placeItemId(MINE, "routes", "r1"))).toEqual({ kind: "routes", id: "r1" });
    expect(placeItemOfNode(placeItemId(TEMPORARY, "routes", "r1"))).toEqual({ kind: "routes", id: "r1" });
  });

  it("reads an item id with dots in it back whole", () => {
    expect(placeItemOfNode(placeItemId(MINE, "pins", "pin.1.2"))?.id).toBe("pin.1.2");
    expect(placeItemOfNode(placeItemId(inFolder("f"), "pins", "pin.1.2"))?.id).toBe("pin.1.2");
  });

  it("answers null for a row that is not an item's", () => {
    expect(placeItemOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(placeItemOfNode(MINE_LAYER.pins)).toBeNull();
    expect(placeItemOfNode(placeFileId("abc"))).toBeNull();
    expect(placeItemOfNode(placeKindId(inFile("abc"), "pins"))).toBeNull();
    expect(placeItemOfNode("base.borders")).toBeNull();
  });

  it("finds an item's row wherever the panel is filing it", () => {
    const p = pin();
    expect(placeItemNodeId(shelf(), "pins", p.id)).toBe(placeItemId(MINE, "pins", p.id));
    const owner = file("a.kmz", [p.id]);
    expect(placeItemNodeId(shelf({ files: [owner] }), "pins", p.id)).toBe(placeItemId(inFile("a.kmz"), "pins", p.id));
    const keeper = folder("Site A", "f", { items: [p.id] });
    expect(placeItemNodeId(shelf({ folders: [keeper] }), "pins", p.id)).toBe(placeItemId(inFolder("f"), "pins", p.id));
    expect(placeItemNodeId(shelf({ looseTemporary: [p.id] }), "pins", p.id)).toBe(placeItemId(TEMPORARY, "pins", p.id));
  });

  it("reads the group back out of its row, with what it is a group of", () => {
    expect(placeGroupOfNode(placeKindId(inFile("abc"), "cameras"))).toEqual({ kind: "cameras", owner: inFile("abc") });
    expect(placeGroupOfNode(placeKindId(inFolder("f"), "cameras"))).toEqual({ kind: "cameras", owner: inFolder("f") });
    expect(placeGroupOfNode(MINE_LAYER.routes)).toEqual({ kind: "routes", owner: MINE });
    expect(placeGroupOfNode(placeKindId(TEMPORARY, "routes"))).toEqual({ kind: "routes", owner: TEMPORARY });
  });

  it("answers null for a row that is not a group's", () => {
    expect(placeGroupOfNode(PLACE_ROOT.mine)).toBeNull();
    expect(placeGroupOfNode(placeFileId("abc"))).toBeNull();
    expect(placeGroupOfNode(placeItemId(MINE, "pins", "p1"))).toBeNull();
    expect(placeGroupOfNode(placeItemId(inFile("abc"), "pins", "p1"))).toBeNull();
    expect(placeGroupOfNode("places.mine.nonsense")).toBeNull();
  });

  it("reads any row back into what it stands for", () => {
    expect(parseNode(PLACE_ROOT.temporary)).toEqual({ type: "heading", home: "temporary" });
    expect(parseNode(placeFileId("abc"))).toEqual({ type: "file", id: "abc" });
    expect(parseNode(placeFolderId("f"))).toEqual({ type: "folder", id: "f" });
    expect(parseNode("places.file")).toBeNull();
    expect(parseNode("places.elsewhere.pins")).toBeNull();
    expect(parseNode("base.roads")).toBeNull();
  });

  it("names the container a row is — and none for a group or an item", () => {
    expect(containerOfRow(PLACE_ROOT.mine)).toEqual(MINE);
    expect(containerOfRow(placeFileId("abc"))).toEqual(inFile("abc"));
    expect(containerOfRow(placeFolderId("f"))).toEqual(inFolder("f"));
    expect(containerOfRow(placeKindId(inFile("abc"), "pins"))).toBeNull();
    expect(containerOfRow(placeItemId(MINE, "pins", "p1"))).toBeNull();
  });
});

/**
 * What each row lets you do to it. The headings are the panel's structure and
 * can be picked and dropped on but never moved or deleted; a file is closed,
 * never deleted; an item or a folder of them is deleted outright — see App for
 * what that does.
 */
describe("what a row offers", () => {
  const p = pin();
  const rows = tree([file("a.kmz", [p.id])], doc({ pins: [p, pin()] }), {
    folders: [folder("Site A", "f")],
  });
  const mine = rootNamed(rows, PLACE_ROOT.mine);
  const temporary = rootNamed(rows, PLACE_ROOT.temporary);
  const fileRow = temporary.children![0];
  const folderRow = temporary.children![1];

  it("lets the two headings be picked — where a new folder goes — and nothing more", () => {
    for (const heading of [mine, temporary]) {
      expect(heading.selectable).toBe(true);
      expect(heading.deletable).toBeUndefined();
      expect(heading.removable).toBeUndefined();
      expect(heading.renamable).toBeUndefined();
      expect(heading.draggable).toBeUndefined();
    }
  });

  it("lets every file, folder and item be renamed — the three study folders included", () => {
    const group = fileRow.children![0];
    expect(fileRow.renamable).toBe(true);
    // The app's own TMC folder. What the pins in it collect is the analyst's
    // to say, and the name goes into the file (DEV-356).
    expect(group.renamable).toBe(true);
    expect(group.children![0].renamable).toBe(true);
    expect(mine.children![0].renamable).toBe(true);
    expect(mine.children![0].children![0].renamable).toBe(true);
  });

  it("leaves a client's own folder and a trailing one unrenamable — the file names those", () => {
    const theirs = { ...pin("North Rd"), type: "SOURCE" as const, sourceName: "North Rd", sourceFolder: ["Points"] };
    const loose = area();
    const rows = tree([], doc({ pins: [theirs], polygons: [loose] }));
    const under = rootNamed(rows, PLACE_ROOT.mine).children!;
    expect(labels(under)).toEqual(["Points", "Polygons"]);
    for (const node of under) expect(node.renamable).toBeUndefined();
  });

  it("lets a file be picked and closed, never deleted", () => {
    expect(fileRow.selectable).toBe(true);
    expect(fileRow.removable).toBe(true);
    expect(fileRow.deletable).toBeUndefined();
  });

  it("lets a group and each item in it be picked and deleted", () => {
    const group = fileRow.children![0];
    expect(group.selectable).toBe(true);
    expect(group.deletable).toBe(true);
    expect(group.removable).toBeUndefined();
    expect(group.children![0].deletable).toBe(true);
    // The loose work under My Places is filed the same way.
    expect(mine.children![0].deletable).toBe(true);
    expect(mine.children![0].children![0].deletable).toBe(true);
  });

  it("lets every item, file and folder be picked up — never a heading, never a group", () => {
    const group = fileRow.children![0];
    expect(group.children![0].draggable).toBe(true);
    expect(mine.children![0].children![0].draggable).toBe(true);
    expect(fileRow.draggable).toBe(true);
    expect(folderRow.draggable).toBe(true);
    expect(group.draggable).toBe(true);
    expect(mine.children![0].draggable).toBe(true);
  });

  it("lets folders, files, headings and pins take drops, but not generated groups", () => {
    const group = fileRow.children![0];
    expect(folderRow.dropTarget).toBe(true);
    expect(fileRow.dropTarget).toBe(true);
    expect(mine.dropTarget).toBe(true);
    expect(temporary.dropTarget).toBe(true);
    expect(group.dropTarget).toBeUndefined();
    expect(group.children![0].dropTarget).toBe(true);
  });
});

describe("remembering Temporary Places in this browser", () => {
  it("starts a first-ever session with nothing", () => {
    expect(loadTemporary()).toEqual({
      files: [],
      contents: EMPTY_PLACE_DOC,
      visibility: {},
      folders: [],
      looseTemporary: [],
    });
  });

  it("brings the files and what they brought back", () => {
    const p = pin();
    const files = [file("client.kmz", [p.id])];
    saveTemporary(shelf({ files }), doc({ pins: [p] }), {});

    const back = loadTemporary();
    expect(back.files.map((f) => f.name)).toEqual(["client.kmz"]);
    expect(back.contents.pins).toEqual([p]);
  });

  it("keeps nothing of My Places — that heading is the server's job", () => {
    const p = pin();
    saveTemporary(shelf({ files: [file("kept.kmz", [p.id], { home: "mine" })] }), doc({ pins: [p] }), {});
    expect(loadTemporary().files).toEqual([]);
    expect(loadTemporary().contents.pins).toEqual([]);
  });

  it("brings the analyst's folders back, nesting and all — and only Temporary Places'", () => {
    const site = folder("Site A", "a");
    const north = folder("North", "n", { parentId: "a" });
    const kept = folder("Kept", "k", { home: "mine" });
    saveTemporary(shelf({ folders: [site, north, kept] }), EMPTY_PLACE_DOC, {});

    expect(loadTemporary().folders).toEqual([site, north]);
  });

  it("brings back a folder made inside a file and one made inside the file's ATR, and drops an unreadable ATR", () => {
    const client = file("client.kmz", []);
    const inFileItself = folder("In the file", "f", { parentId: "client.kmz" });
    const inAtr = folder("In ATR", "a", { parentId: "client.kmz", within: { role: "type", path: ["ATR"] } });
    const garbled = folder("Garbled", "g", {
      parentId: "client.kmz",
      within: { role: "pins", path: [] } as unknown as PlaceFolder["within"],
    });
    saveTemporary(shelf({ files: [client], folders: [inFileItself, inAtr, garbled] }), EMPTY_PLACE_DOC, {});

    expect(loadTemporary().folders).toEqual([inFileItself, inAtr, folder("Garbled", "g", { parentId: "client.kmz" })]);
  });

  it("brings back what is filed in a folder, and a file dragged into one", () => {
    const p = pin();
    const site = folder("Site A", "a", { items: [p.id] });
    const inside = file("in.kmz", [], { parentId: "a" });
    saveTemporary(shelf({ folders: [site], files: [inside] }), doc({ pins: [p] }), {});

    const back = loadTemporary();
    expect(back.contents.pins).toEqual([p]);
    expect(back.folders[0].items).toEqual([p.id]);
    expect(back.files[0].parentId).toBe("a");
    expect(back.looseTemporary).toEqual([]);
  });

  it("brings back the loose work dropped on the heading, and knows it for what it is", () => {
    const [dropped, mineOwn] = [pin(), pin()];
    saveTemporary(shelf({ looseTemporary: [dropped.id] }), doc({ pins: [dropped, mineOwn] }), {});

    const back = loadTemporary();
    expect(back.contents.pins).toEqual([dropped]);
    expect(back.looseTemporary).toEqual([dropped.id]);
  });

  it("reads a cache written when groups could be renamed, and one from before there were folders", () => {
    saveTemporary(shelf({ files: [file("a.kmz", [])] }), EMPTY_PLACE_DOC, {});
    const raw = JSON.parse(localStorage.getItem("mappingTool_places")!);
    // A cache from the build that let groups be renamed carried the names;
    // nothing reads them now, and they are simply left where they lie.
    raw.folderNames = { pins: "Loose ends" };
    raw.files[0].folderNames = { pins: "Study points" };
    localStorage.setItem("mappingTool_places", JSON.stringify(raw));
    expect(loadTemporary().files.map((f) => f.name)).toEqual(["a.kmz"]);

    delete raw.folders;
    delete raw.folderNames;
    localStorage.setItem("mappingTool_places", JSON.stringify(raw));
    expect(loadTemporary().folders).toEqual([]);
    expect(loadTemporary().files.map((f) => f.name)).toEqual(["a.kmz"]);
  });

  it("reads a folder cached before folders held items as holding none", () => {
    saveTemporary(shelf({ folders: [folder("Site A", "a")] }), EMPTY_PLACE_DOC, {});
    const raw = JSON.parse(localStorage.getItem("mappingTool_places")!);
    delete raw.folders[0].items;
    localStorage.setItem("mappingTool_places", JSON.stringify(raw));

    expect(loadTemporary().folders[0].items).toEqual([]);
  });

  it("brings the checkboxes back — an unticked row stays unticked", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("client.kmz", [a.id, b.id])];
    const state = { [placeItemId(inFile("client.kmz"), "pins", a.id)]: false };
    saveTemporary(shelf({ files }), doc({ pins: [a, b] }), state);

    const back = loadTemporary();
    expect(hiddenItemIds(shelf({ files: back.files }), back.contents, back.visibility)).toEqual(new Set([a.id]));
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
    saveTemporary(shelf({ files }), doc({ pins: [a, b], cameras: [cam] }), {
      [placeKindId(inFile("client.kmz"), "pins")]: false,
    });

    const back = loadTemporary();
    expect(hiddenItemIds(shelf({ files: back.files }), back.contents, back.visibility)).toEqual(
      new Set([a.id, b.id]),
    );
    // The old entry itself is gone, not left to sit in the cache for good.
    expect(back.visibility).not.toHaveProperty(placeKindId(inFile("client.kmz"), "pins"));
  });

  it("lets a per-row entry win over the older per-kind one it sat under", () => {
    const [a, b] = [pin(), pin()];
    const files = [file("client.kmz", [a.id, b.id])];
    saveTemporary(shelf({ files }), doc({ pins: [a, b] }), {
      [placeKindId(inFile("client.kmz"), "pins")]: false,
      [placeItemId(inFile("client.kmz"), "pins", b.id)]: true,
    });

    const back = loadTemporary();
    expect(hiddenItemIds(shelf({ files: back.files }), back.contents, back.visibility)).toEqual(new Set([a.id]));
  });

  it("drops an older per-kind entry for the loose rows, whose contents are not cached here", () => {
    const p = pin();
    saveTemporary(shelf({ files: [file("client.kmz", [p.id])] }), doc({ pins: [p] }), { [MINE_LAYER.pins]: false });
    expect(loadTemporary().visibility).not.toHaveProperty(MINE_LAYER.pins);
  });

  it("knows whether there is anything under the heading worth remembering", () => {
    expect(hasTemporary(shelf())).toBe(false);
    expect(hasTemporary(shelf({ files: [file("a.kmz", [], { home: "mine" })] }))).toBe(false);
    expect(hasTemporary(shelf({ files: [file("a.kmz", [])] }))).toBe(true);
    expect(hasTemporary(shelf({ folders: [folder("Site A", "a")] }))).toBe(true);
    expect(hasTemporary(shelf({ looseTemporary: ["p1"] }))).toBe(true);
  });

  it("forgets everything once the last row is kept or closed", () => {
    saveTemporary(shelf({ files: [file("a.kmz", [])] }), EMPTY_PLACE_DOC, {});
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
      shelf({ files: [old.file, fresh.file] }),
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
      shelf({ files: [old.file, big.file, small] }),
      doc({ paths: [old.line, big.line], pins: [p] }),
      {},
    );
    expect(loadTemporary().files.map((f) => f.name)).toEqual(["huge.kmz", "small.kmz"]);
  });
});

describe("manual moves override the displayed arrangement", () => {
  const setup = () => {
    const atr = { ...newPin(1, 2, "ATR", "ylw"), type: "ATR" as const };
    const camera = newCamera(1, 2, "CAM-001");
    const line = newPath([{ lat: 1, lon: 2 }, { lat: 1.01, lon: 2 }], "Untitled Path");
    const polygon = newPolygon([
      { lat: 0, lon: 1 }, { lat: 0, lon: 3 },
      { lat: 2, lon: 3 }, { lat: 2, lon: 1 },
    ], "Area");
    return {
      ...doc({ pins: [atr], cameras: [camera], paths: [line], polygons: [polygon] }),
      ...shelf({ files: [file("test coordinates.csv", [atr.id, camera.id, line.id, polygon.id])] }),
    };
  };
  const rows = (d: PlaceDoc & PlaceShelf) => placesTree(d, d, NO_ICONS);
  const target = placeFileId("test coordinates.csv");

  it.each(["cameras", "paths", "polygons"] as const)("detaches %s even when dropped onto its existing file", (kind) => {
    const before = setup();
    const id = before[kind][0].id;
    const rowId = placeItemNodeId(before, kind, id);
    expect(ancestorsOf(rows(before), rowId).some((n) => n.label === "ATR-001")).toBe(true);
    const next = movePlaceRow(before, rows(before), rowId, target);
    expect(next).not.toBe(before);
    expect(next[kind][0].manualPlacement).toBe(true);
    expect(findNode(rows(next), target)?.children?.some((n) => n.id === rowId)).toBe(true);
    expect(before[kind][0].manualPlacement).toBeUndefined();
    expect(movePlaceRow(next, rows(next), rowId, target)).toBe(next);
    saveTemporary(next, next, {});
    const restored = loadTemporary();
    expect(restored.contents[kind][0].manualPlacement).toBe(true);
    expect(findNode(placesTree(restored, restored.contents, NO_ICONS), target)?.children?.some((n) => n.id === rowId)).toBe(true);
  });

  it.each(["file", "pin", "heading"])("moves only the camera to a %s and leaves its path under the original pin", (destination) => {
    const initial = setup();
    const tmc = newPin(5, 6, "Target", "ylw");
    const before = {
      ...initial,
      pins: [...initial.pins, tmc],
      files: [...initial.files, file("target.csv", [tmc.id])],
    };
    const cameraId = placeItemNodeId(before, "cameras", before.cameras[0].id);
    const pinId = placeItemNodeId(before, "pins", tmc.id);
    const to = destination === "pin" ? pinId : destination === "file" ? placeFileId("target.csv") : PLACE_ROOT.mine;
    const next = movePlaceRow(before, rows(before), cameraId, to);
    const pathId = placeItemNodeId(next, "paths", before.paths[0].id);
    expect(ancestorsOf(rows(next), pathId).at(-1)?.label).toBe("ATR-001");
    expect(next.paths[0].manualParentPinId).toBe(before.pins[0].id);
    expect(itemContainer(next, before.paths[0].id)).toEqual(inFile("test coordinates.csv"));
    expect(next.paths[0].points).toEqual(before.paths[0].points);
    expect(scopeContents(target, next, next).paths).toHaveLength(1);
    if (destination === "pin") {
      expect(ancestorsOf(rows(next), placeItemNodeId(next, "cameras", before.cameras[0].id)).at(-1)?.id).toBe(pinId);
      expect(next.cameras[0].manualParentPinId).toBe(tmc.id);
      const renamed = { ...next, pins: next.pins.map((pin) => ({ ...pin, nameOverride: "Different number 999" })) };
      expect(ancestorsOf(rows(renamed), placeItemNodeId(renamed, "cameras", before.cameras[0].id)).at(-1)?.id).toBe(pinId);
      const detached = movePlaceRow(next, rows(next), placeItemNodeId(next, "cameras", before.cameras[0].id), placeFileId("target.csv"));
      expect(detached.cameras[0].manualParentPinId).toBeUndefined();
      expect(ancestorsOf(rows(detached), placeItemNodeId(detached, "cameras", before.cameras[0].id)).at(-1)?.id).toBe(placeFileId("target.csv"));
    }
  });

  it.each(["cameras", "paths", "polygons"] as const)("keeps explicit %s parents across save/load, then follows the parent when its folder moves", (kind) => {
    const before = setup();
    const itemId = placeItemNodeId(before, kind, before[kind][0].id);
    const pinId = placeItemNodeId(before, "pins", before.pins[0].id);
    const next = movePlaceRow(before, rows(before), itemId, pinId);
    expect(next[kind][0].manualParentPinId).toBe(before.pins[0].id);
    saveTemporary(next, next, {});
    const restored = loadTemporary();
    expect(restored.contents[kind][0].manualParentPinId).toBe(before.pins[0].id);
    const kept = movePlaceRow(next, rows(next), target, PLACE_ROOT.mine);
    expect(ancestorsOf(rows(kept), placeItemNodeId(kept, kind, before[kind][0].id)).at(-1)?.id).toBe(pinId);
  });

  it("moves ATR with every displayed descendant, including items stored outside its file", () => {
    const initial = setup();
    const before = {
      ...initial,
      files: [file("test coordinates.csv", [initial.pins[0].id]), file("destination.csv", [])],
      looseTemporary: [initial.cameras[0].id, initial.paths[0].id, initial.polygons[0].id],
    };
    const source = typeFolder(inFile("test coordinates.csv"), "ATR");
    expect(findNode(rows(before), source)?.draggable).toBe(true);
    const next = movePlaceRow(before, rows(before), source, placeFileId("destination.csv"));
    expect(next.files[0].items).toEqual([]);
    expect(new Set(next.files[1].items)).toEqual(new Set([
      initial.pins[0].id, initial.cameras[0].id, initial.paths[0].id, initial.polygons[0].id,
    ]));
    expect(next.looseTemporary).toEqual([]);
    expect(findNode(rows(next), source)).toBeNull();
    const moved = findNode(rows(next), typeFolder(inFile("destination.csv"), "ATR"));
    expect(moved?.count).toBe(4);
    expect(moved?.children?.[0].children).toHaveLength(3);
    expect(scopeContents(placeFileId("destination.csv"), next, next).cameras).toEqual(next.cameras);
  });

  it("moves ATR with the folder the analyst made inside it, still inside it", () => {
    const initial = setup();
    const extra = { ...newPin(3, 4, "Filed", "ylw"), type: "ATR" as const };
    const before = {
      ...initial,
      pins: [...initial.pins, extra],
      files: [file("test coordinates.csv", [initial.pins[0].id]), file("destination.csv", [], { home: "mine" })],
      folders: [
        folder("In ATR", "in", {
          parentId: "test coordinates.csv",
          within: { role: "type", path: ["ATR"] },
          items: [extra.id],
        }),
      ],
    };
    const source = typeFolder(inFile("test coordinates.csv"), "ATR");
    expect(findNode(rows(before), source)?.children?.at(-1)?.id).toBe(placeFolderId("in"));

    const next = movePlaceRow(before, rows(before), source, placeFileId("destination.csv"));

    expect(next.folders[0]).toMatchObject({
      parentId: "destination.csv",
      home: "mine",
      within: { role: "type", path: ["ATR"] },
      items: [extra.id],
    });
    const moved = findNode(rows(next), typeFolder(inFile("destination.csv"), "ATR"));
    expect(moved?.children?.at(-1)?.id).toBe(placeFolderId("in"));
  });

  it("moves an entire file with automatically attached items when crossing headings", () => {
    const initial = setup();
    const before = {
      ...initial,
      files: [file("test coordinates.csv", [initial.pins[0].id])],
      looseTemporary: [initial.cameras[0].id, initial.paths[0].id, initial.polygons[0].id],
    };
    const next = movePlaceRow(before, rows(before), target, PLACE_ROOT.mine);
    expect(next.files[0].home).toBe("mine");
    expect(next.files[0].items).toHaveLength(4);
    expect(next.looseTemporary).toEqual([]);
    expect(findNode(rows(next), target)?.count).toBe(4);
  });
});
