import { describe, expect, it } from "vitest";
import {
  ancestorsOf,
  BASE_LAYER,
  DEFAULT_LAYERS,
  expandTo,
  findNode,
  hiddenCount,
  isExpanded,
  isLayerOn,
  layerCheck,
  leafIds,
  toggleLayer,
} from "./layers";
import type { LayerNode, LayerState } from "./layers";

/** The shape the panel actually draws: a folder of folders, two levels deep. */
const tree: LayerNode = {
  id: "basemap",
  label: "Primary Database",
  children: [
    {
      id: "roads",
      label: "Roads",
      children: [
        { id: BASE_LAYER.roadHighway, label: "Highways" },
        { id: BASE_LAYER.roadArterial, label: "Arterial roads" },
      ],
    },
    { id: BASE_LAYER.placeNames, label: "Place names" },
  ],
};

const roads = tree.children![0];

describe("leafIds", () => {
  it("walks a folder down to the rows that store anything", () => {
    expect(leafIds(tree)).toEqual([
      "base.road.highway",
      "base.road.arterial",
      "base.place-names",
    ]);
  });

  it("answers a leaf with itself", () => {
    expect(leafIds({ id: BASE_LAYER.borders, label: "Borders" })).toEqual(["base.borders"]);
  });

  it("treats a childless folder as a leaf, not as an empty branch", () => {
    expect(leafIds({ id: "empty", label: "Empty", children: [] })).toEqual(["empty"]);
  });
});

describe("isLayerOn", () => {
  it("shows a layer nothing has been said about", () => {
    expect(isLayerOn({}, BASE_LAYER.borders)).toBe(true);
  });

  it("hides only what was switched off", () => {
    expect(isLayerOn({ "base.borders": false }, BASE_LAYER.borders)).toBe(false);
    expect(isLayerOn({ "base.borders": false }, BASE_LAYER.placeNames)).toBe(true);
  });
});

describe("layerCheck", () => {
  it("ticks a folder whose whole branch is showing", () => {
    expect(layerCheck(tree, {})).toBe("on");
  });

  it("empties a folder whose whole branch is hidden", () => {
    const off: LayerState = {
      "base.road.highway": false,
      "base.road.arterial": false,
      "base.place-names": false,
    };
    expect(layerCheck(tree, off)).toBe("off");
  });

  it("shows the in-between state when the branch disagrees", () => {
    const some: LayerState = { "base.road.highway": false };
    expect(layerCheck(tree, some)).toBe("mixed");
    expect(layerCheck(roads, some)).toBe("mixed");
  });

  it("never calls a leaf mixed", () => {
    const leaf = { id: BASE_LAYER.borders, label: "Borders" };
    expect(layerCheck(leaf, {})).toBe("on");
    expect(layerCheck(leaf, { "base.borders": false })).toBe("off");
  });

  it("rolls a half-hidden sub-folder up through its parent", () => {
    // Arterial roads alone is off, so Roads is mixed — and so, therefore, is
    // the whole database above it, even though Place names is untouched.
    const some: LayerState = { "base.road.arterial": false };
    expect(layerCheck(roads, some)).toBe("mixed");
    expect(layerCheck(tree, some)).toBe("mixed");
  });
});

describe("toggleLayer", () => {
  it("clears a whole branch from its parent", () => {
    const next = toggleLayer(tree, {});
    expect(next).toEqual({
      "base.road.highway": false,
      "base.road.arterial": false,
      "base.place-names": false,
    });
    expect(layerCheck(tree, next)).toBe("off");
  });

  it("brings a whole branch back from its parent", () => {
    const off = toggleLayer(tree, {});
    expect(layerCheck(tree, toggleLayer(tree, off))).toBe("on");
  });

  it("resolves a mixed parent upward, not downward", () => {
    // The half-lit state answers to "show me all of it" first — one click to
    // fill the branch in, a second to clear it.
    const some: LayerState = { "base.road.highway": false };
    const filled = toggleLayer(tree, some);
    expect(layerCheck(tree, filled)).toBe("on");
    expect(layerCheck(tree, toggleLayer(tree, filled))).toBe("off");
  });

  it("leaves the rows outside the branch it was clicked on alone", () => {
    const next = toggleLayer(roads, { "base.place-names": false });
    expect(next["base.place-names"]).toBe(false);
    expect(next["base.road.highway"]).toBe(false);
  });

  it("hands back a new object rather than editing the one it was given", () => {
    const before: LayerState = {};
    toggleLayer(tree, before);
    expect(before).toEqual({});
  });
});

describe("hiddenCount", () => {
  it("counts nothing on a map that is showing all of itself", () => {
    expect(hiddenCount([tree], DEFAULT_LAYERS)).toBe(0);
  });

  it("counts the leaves that are off, however deep they sit", () => {
    expect(hiddenCount([tree], { "base.road.highway": false })).toBe(1);
    expect(hiddenCount([tree], toggleLayer(tree, {}))).toBe(3);
  });

  /** The badge is a warning about a basemap missing something an analyst has
   *  forgotten they switched. An overlay that starts put away is not that, and
   *  counting it would spend the warning before the session began. */
  it("does not count a layer that starts off, whether or not it has been touched", () => {
    const more: LayerNode = {
      id: "more",
      label: "More",
      children: [{ id: BASE_LAYER.traffic, label: "Traffic" }],
    };
    expect(hiddenCount([more], DEFAULT_LAYERS)).toBe(0);
    expect(hiddenCount([more], { ...DEFAULT_LAYERS, [BASE_LAYER.traffic]: true })).toBe(0);
    expect(hiddenCount([more], { ...DEFAULT_LAYERS, [BASE_LAYER.traffic]: false })).toBe(0);
  });
});

/**
 * Rolling groups up and down. One set records what has been flipped from its
 * default, and a group that starts shut reads it the other way round — see
 * `LayerNode.collapsedByDefault`.
 */
describe("isExpanded", () => {
  const open: LayerNode = { id: "open", label: "Starts open", children: [{ id: "a", label: "A" }] };
  const shut: LayerNode = {
    id: "shut",
    label: "Starts shut",
    collapsedByDefault: true,
    children: [{ id: "b", label: "B" }],
  };

  it("unrolls a group that starts open until it is put in the set", () => {
    expect(isExpanded(open, new Set())).toBe(true);
    expect(isExpanded(open, new Set(["open"]))).toBe(false);
  });

  it("keeps a group that starts shut rolled up until it is put in the set", () => {
    expect(isExpanded(shut, new Set())).toBe(false);
    expect(isExpanded(shut, new Set(["shut"]))).toBe(true);
  });
});

describe("finding a row's way up the tree", () => {
  const pins: LayerNode = {
    id: "pins",
    label: "Pins",
    collapsedByDefault: true,
    children: [{ id: "pin-1", label: "TMC-001" }],
  };
  const file: LayerNode = { id: "file", label: "a.kmz", children: [pins] };
  const forest: LayerNode[] = [
    { id: "mine", label: "My Places", children: [] },
    { id: "temporary", label: "Temporary Places", children: [file] },
  ];

  it("names every group over a row, outermost first", () => {
    expect(ancestorsOf(forest, "pin-1").map((node) => node.id)).toEqual(["temporary", "file", "pins"]);
  });

  it("names none over a top-level row, or a row that is not there", () => {
    expect(ancestorsOf(forest, "mine")).toEqual([]);
    expect(ancestorsOf(forest, "nowhere")).toEqual([]);
  });

  it("unrolls what stands shut over a row, each group its own way round", () => {
    // The file has been rolled up by hand; the pins group starts shut.
    const flipped = expandTo(forest, "pin-1", new Set(["file"]));
    expect(flipped.has("file")).toBe(false);
    expect(flipped.has("pins")).toBe(true);
    expect(isExpanded(file, flipped)).toBe(true);
    expect(isExpanded(pins, flipped)).toBe(true);
  });

  it("hands back the very same set when the row is already in view", () => {
    const already = new Set(["pins"]);
    expect(expandTo(forest, "pin-1", already)).toBe(already);
  });

  it("leaves a row that is not in the tree without a trace", () => {
    const untouched = new Set<string>();
    expect(expandTo(forest, "nowhere", untouched)).toBe(untouched);
  });

  it("finds a row by id wherever it sits, and answers null for one that is not there", () => {
    expect(findNode(forest, "pin-1")?.label).toBe("TMC-001");
    expect(findNode(forest, "file")?.label).toBe("a.kmz");
    expect(findNode(forest, "mine")?.label).toBe("My Places");
    expect(findNode(forest, "nowhere")).toBeNull();
  });
});

describe("DEFAULT_LAYERS", () => {
  /** Opening the panel must change nothing about the map it was added to. */
  it("leaves the basemap exactly as it is drawn without the panel", () => {
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.borders)).toBe(true);
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.roadHighway)).toBe(true);
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.poiBusiness)).toBe(true);
  });

  it("keeps Earth's More folder, and Terrain, put away", () => {
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.traffic)).toBe(false);
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.transit)).toBe(false);
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.bicycling)).toBe(false);
    expect(isLayerOn(DEFAULT_LAYERS, BASE_LAYER.terrain)).toBe(false);
  });
});
