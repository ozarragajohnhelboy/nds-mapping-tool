import { describe, expect, it, vi } from "vitest";
import {
  clearPlaces,
  describeContents,
  isPlaceEmpty,
  isPlaceKeyOf,
  loadPlaces,
  MINE_LAYER,
  mineVisibility,
  newPlaceId,
  PLACE_ROOT,
  placeDrawing,
  placeFileId,
  placeKindId,
  placesTree,
  savePlaces,
} from "./places";
import type { MineCounts, PlaceContents, PlaceFile } from "./places";
import { toggleLayer } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import { newCamera, newIcon, newPath, newPin, newPolygon } from "./types";

const EMPTY: PlaceContents = { pins: [], polygons: [], paths: [], cameras: [], icons: [] };

function contents(over: Partial<PlaceContents> = {}): PlaceContents {
  return { ...EMPTY, ...over };
}

function file(name: string, over: Partial<PlaceContents> = {}, id = name): PlaceFile {
  return { id, name, openedAt: 1, contents: contents(over) };
}

const NO_MINE: MineCounts = {
  pins: 0,
  polygons: 0,
  paths: 0,
  cameras: 0,
  icons: 0,
  routes: 0,
};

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

const tree = (files: PlaceFile[], mine: MineCounts = NO_MINE) =>
  placesTree(files, mine, NO_ICONS);

const rootNamed = (nodes: LayerNode[], id: string): LayerNode =>
  nodes.find((node) => node.id === id)!;

const pin = () => newPin(1, 2, "A pin", "ylw");
const area = () => newPolygon([{ lat: 0, lon: 0 }], "An area");
const path = () => newPath([{ lat: 0, lon: 0 }], "A path");
const camera = () => newCamera(1, 2, "A camera");
const icon = () => newIcon(1, 2, "An icon", "man", "wht");

describe("the shape of the panel", () => {
  it("draws both of Earth's roots, on a map where nothing has been opened", () => {
    const roots = tree([]);
    expect(roots.map((node) => node.label)).toEqual(["My Places", "Temporary Places"]);
  });

  it("keeps Temporary Places on screen while it is empty — that is where a file lands", () => {
    const temporary = rootNamed(tree([]), PLACE_ROOT.temporary);
    expect(temporary.children).toEqual([]);
  });

  it("gives an opened file a row of its own, under its own name", () => {
    const temporary = rootNamed(tree([file("client.kmz", { pins: [pin()] })]), PLACE_ROOT.temporary);
    expect(temporary.children?.map((node) => node.label)).toEqual(["client.kmz"]);
  });

  it("stacks a second file under the first instead of replacing it", () => {
    const files = [file("first.kmz", { pins: [pin()] }), file("second.kmz", { pins: [pin()] })];
    const temporary = rootNamed(tree(files), PLACE_ROOT.temporary);
    expect(temporary.children?.map((node) => node.label)).toEqual(["first.kmz", "second.kmz"]);
  });

  it("opens a file onto what was in it, counted", () => {
    const opened = file("mixed.kmz", { pins: [pin(), pin()], paths: [path()] });
    const row = rootNamed(tree([opened]), PLACE_ROOT.temporary).children![0];
    expect(row.children?.map((node) => node.label)).toEqual(["Pins (2)", "Path (1)"]);
  });

  it("says 'Pin', not 'Pins', when the file brought one", () => {
    const row = rootNamed(tree([file("one.kmz", { pins: [pin()] })]), PLACE_ROOT.temporary)
      .children![0];
    expect(row.children?.map((node) => node.label)).toEqual(["Pin (1)"]);
  });

  it("gives no row to a kind the file brought none of", () => {
    const row = rootNamed(tree([file("pins.kmz", { pins: [pin()] })]), PLACE_ROOT.temporary)
      .children![0];
    expect(row.children?.some((node) => node.label.startsWith("Areas"))).toBe(false);
  });

  it("marks a file removable, and nothing else", () => {
    const roots = tree([file("client.kmz", { pins: [pin()] })], { ...NO_MINE, pins: 3 });
    const temporary = rootNamed(roots, PLACE_ROOT.temporary);
    const mine = rootNamed(roots, PLACE_ROOT.mine);
    expect(temporary.children![0].removable).toBe(true);
    expect(temporary.removable).toBeUndefined();
    expect(mine.children![0].removable).toBeUndefined();
  });

  it("counts the analyst's own work under My Places", () => {
    const mine = rootNamed(tree([], { ...NO_MINE, pins: 12, cameras: 2 }), PLACE_ROOT.mine);
    expect(mine.children?.map((node) => node.label)).toEqual(["Pins (12)", "Cameras (2)"]);
  });

  it("gives an empty working document no rows to switch", () => {
    expect(rootNamed(tree([]), PLACE_ROOT.mine).children).toEqual([]);
  });
});

describe("what the map is asked to draw", () => {
  it("draws an opened file's contents by default — a fresh row is a ticked row", () => {
    const drawing = placeDrawing([file("a.kmz", { pins: [pin()], paths: [path()] })], {});
    expect(drawing.pins).toHaveLength(1);
    expect(drawing.paths).toHaveLength(1);
  });

  it("stops drawing a kind whose box is cleared, and leaves its neighbours alone", () => {
    const opened = file("a.kmz", { pins: [pin()], paths: [path()] });
    const state: LayerState = { [placeKindId(opened.id, "pins")]: false };
    const drawing = placeDrawing([opened], state);
    expect(drawing.pins).toHaveLength(0);
    expect(drawing.paths).toHaveLength(1);
  });

  it("clears a whole file from its own row, the way a folder clears its branch", () => {
    const opened = file("a.kmz", { pins: [pin()], cameras: [camera()], icons: [icon()] });
    const row = rootNamed(tree([opened]), PLACE_ROOT.temporary).children![0];
    const drawing = placeDrawing([opened], toggleLayer(row, {}));
    expect(drawing).toMatchObject({ pins: [], cameras: [], icons: [] });
  });

  it("keys overlays by file, so one KMZ opened twice draws two sets", () => {
    const shared = pin();
    const twice = [
      { id: "first", name: "a.kmz", openedAt: 1, contents: contents({ pins: [shared] }) },
      { id: "second", name: "a.kmz", openedAt: 2, contents: contents({ pins: [shared] }) },
    ];
    const keys = placeDrawing(twice, {}).pins.map((overlay) => overlay.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys).toEqual([`first/${shared.id}`, `second/${shared.id}`]);
  });

  it("takes a closed file's overlays with it", () => {
    const kept = file("keep.kmz", { pins: [pin()] }, "keep");
    const closed = file("gone.kmz", { pins: [pin()] }, "gone");
    const drawing = placeDrawing([kept, closed].filter((f) => f.id !== "gone"), {});
    expect(drawing.pins).toHaveLength(1);
    expect(drawing.pins[0].key.startsWith("keep/")).toBe(true);
  });

  it("draws every kind a file can carry", () => {
    const all = file("all.kmz", {
      pins: [pin()],
      polygons: [area()],
      paths: [path()],
      cameras: [camera()],
      icons: [icon()],
    });
    const drawing = placeDrawing([all], {});
    expect(
      Object.values(drawing).every((overlays: unknown[]) => overlays.length === 1),
    ).toBe(true);
  });
});

describe("the analyst's own work", () => {
  it("is all showing until a box is cleared", () => {
    expect(mineVisibility({})).toEqual({
      pins: true,
      polygons: true,
      paths: true,
      cameras: true,
      icons: true,
      routes: true,
    });
  });

  it("hides one kind without touching the others", () => {
    const visible = mineVisibility({ [MINE_LAYER.pins]: false });
    expect(visible.pins).toBe(false);
    expect(visible.cameras).toBe(true);
  });
});

describe("reading a file's contents back in words", () => {
  it("names each kind, and pluralizes only what needs it", () => {
    expect(describeContents(contents({ pins: [pin(), pin()], polygons: [area()] }))).toBe(
      "2 pins, 1 area",
    );
  });

  it("says nothing about a file that brought nothing", () => {
    expect(describeContents(EMPTY)).toBe("");
    expect(isPlaceEmpty(EMPTY)).toBe(true);
  });

  it("counts a file holding only shapes as holding something", () => {
    expect(isPlaceEmpty(contents({ paths: [path()] }))).toBe(false);
  });
});

describe("remembering what was opened", () => {
  it("starts a first-ever session with nothing", () => {
    expect(loadPlaces()).toEqual({ files: [], visibility: {} });
  });

  it("brings the files back", () => {
    const opened = [file("client.kmz", { pins: [pin()] })];
    savePlaces(opened, {});
    expect(loadPlaces().files).toEqual(opened);
  });

  it("brings the checkboxes back with them — an unticked row stays unticked", () => {
    const opened = file("client.kmz", { pins: [pin()] });
    const state = { [placeKindId(opened.id, "pins")]: false };
    savePlaces([opened], state);
    const restored = loadPlaces();
    expect(placeDrawing(restored.files, restored.visibility).pins).toHaveLength(0);
  });

  it("forgets everything once the last row is closed", () => {
    savePlaces([file("client.kmz", { pins: [pin()] })], {});
    clearPlaces();
    expect(loadPlaces().files).toEqual([]);
  });

  it("opens empty rather than throwing when the cache is corrupt", () => {
    localStorage.setItem("mappingTool_places", "{not json");
    expect(loadPlaces()).toEqual({ files: [], visibility: {} });
  });

  it("ignores a record written by a build whose shape has since changed", () => {
    localStorage.setItem(
      "mappingTool_places",
      JSON.stringify({ version: 99, files: [file("old.kmz")] }),
    );
    expect(loadPlaces().files).toEqual([]);
  });

  it("drops a cached entry it could not draw rather than trusting it", () => {
    localStorage.setItem(
      "mappingTool_places",
      JSON.stringify({ version: 1, files: [{ id: "x", name: "x.kmz" }], visibility: {} }),
    );
    expect(loadPlaces().files).toEqual([]);
  });

  it("answers 'nothing cached' when the browser refuses storage outright", () => {
    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("storage disabled");
      });
    expect(loadPlaces()).toEqual({ files: [], visibility: {} });
    getItem.mockRestore();
  });
});

describe("when the cache will not hold everything", () => {
  // Roughly 2.5 M characters of JSON apiece — a real enough number for a route
  // traced along a highway — so any two of them are over the budget and only
  // the newest survives.
  const heavy = (name: string) => {
    const points = Array.from({ length: 70_000 }, () => ({ lat: 12.3456789, lon: -98.7654321 }));
    return file(name, { paths: [newPath(points, name)] }, name);
  };

  it("keeps the newest files and gives up the oldest", () => {
    const { cached, dropped } = savePlaces([heavy("old.kmz"), heavy("new.kmz")], {});
    expect(dropped.map((f) => f.name)).toEqual(["old.kmz"]);
    expect(cached.map((f) => f.name)).toEqual(["new.kmz"]);
  });

  it("says which files it could not keep, rather than dropping them silently", () => {
    const { dropped } = savePlaces([heavy("a.kmz"), heavy("b.kmz"), heavy("c.kmz")], {});
    expect(dropped.map((f) => f.name)).toEqual(["a.kmz", "b.kmz"]);
  });

  it("still remembers the files that did fit", () => {
    const small = file("small.kmz", { pins: [pin()] }, "small");
    savePlaces([heavy("old.kmz"), heavy("huge.kmz"), small], {});
    expect(loadPlaces().files.map((f) => f.name)).toEqual(["huge.kmz", "small.kmz"]);
  });
});

describe("closing a file", () => {
  it("recognises every checkbox belonging to it", () => {
    expect(isPlaceKeyOf("abc", placeFileId("abc"))).toBe(true);
    expect(isPlaceKeyOf("abc", placeKindId("abc", "pins"))).toBe(true);
  });

  it("leaves another file's checkboxes alone, even one whose id starts the same", () => {
    expect(isPlaceKeyOf("abc", placeKindId("abcd", "pins"))).toBe(false);
    expect(isPlaceKeyOf("abc", MINE_LAYER.pins)).toBe(false);
  });
});

describe("a file's id", () => {
  it("is its own, so the same KMZ opened twice is two rows", () => {
    expect(newPlaceId()).not.toBe(newPlaceId());
  });
});
