/**
 * The pricing map as a tree of Layers rows — DEV-369.
 *
 * The tree has to be the file's own: its folders by name, nested and ordered
 * as the file has them, with every placemark a row of its own. The checkboxes
 * are the Layers panel's rule, derived from the items: a folder is on when
 * everything in it is, off when none of it is, and partly on otherwise, and
 * the map draws exactly the ticked items' features.
 *
 * The App end of it — the entry in the Layers panel, its loading states, the
 * map it hands on — is tests/pricingMapLayersApp.test.tsx's.
 */
import { describe, expect, it } from "vitest";
import { layerCheck, toggleLayer } from "../src/layers";
import type { LayerNode, LayerState } from "../src/layers";
import {
  isPricingRow,
  outlinePricingMap,
  PRICING_OFF,
  PRICING_ROOT,
  pricingRows,
  pricingVisibility,
  shownPricingFeatures,
  type PricingEntry,
  type PricingIcons,
} from "../src/pricingMap";
import type { ReferenceFeature, ReferenceLayer } from "../src/types";
import { FEATURES, PRICING_GROUPS, PRICING_LAYER } from "./pricingMapFixture";

const ICONS: PricingIcons = {
  folder: () => <i data-icon="folder" />,
  item: (item) => <i data-icon={item.shape} />,
};

const names = (entries: PricingEntry[]) => entries.map((entry) => entry.name);

/** The first entry of that name, depth first. */
function findEntry(entries: PricingEntry[], name: string): PricingEntry | null {
  for (const entry of entries) {
    if (entry.name === name) return entry;
    const inside = entry.type === "folder" ? findEntry(entry.children, name) : null;
    if (inside) return inside;
  }
  return null;
}

function folderNamed(entries: PricingEntry[], name: string) {
  const entry = findEntry(entries, name);
  if (entry?.type !== "folder") throw new Error(`no folder called ${name}`);
  return entry;
}

/** The Pricing Map row over the rows, the way App builds it. */
const rootOver = (rows: LayerNode[]): LayerNode => ({
  id: PRICING_ROOT,
  label: "Pricing Map",
  collapsedByDefault: true,
  children: rows,
});

/** The first row of that name, depth first. */
function findRow(rows: LayerNode[], name: string): LayerNode | null {
  for (const row of rows) {
    if (row.label === name) return row;
    const inside = row.children ? findRow(row.children, name) : null;
    if (inside) return inside;
  }
  return null;
}

function rowNamed(rows: LayerNode[], name: string): LayerNode {
  const row = findRow(rows, name);
  if (!row) throw new Error(`no row called ${name}`);
  return row;
}

const sorted = (set: ReadonlySet<number>) => [...set].sort((a, b) => a - b);

describe("the pricing map's tree", () => {
  const outline = outlinePricingMap(PRICING_LAYER);

  it("puts the file's own groups directly under Pricing Map, in the file's order", () => {
    // The <Document> and the one folder Save Place As wrote inside it are the
    // file itself — the Pricing Map row — not rows of their own.
    expect(names(outline.entries)).toEqual(PRICING_GROUPS);
    expect(outline.title).toBe("National Pricing Map (UPDATED) 8.19.2026");
  });

  it("keeps every folder's name and nesting", () => {
    const southeast = folderNamed(outline.entries, "SOUTHEAST");
    expect(names(southeast.children)).toEqual([
      "Southeast Region Boundaries",
      "Southeast Pricing Tiers",
    ]);
    const tiers = folderNamed(southeast.children, "Southeast Pricing Tiers");
    expect(names(tiers.children)).toEqual(["SOUTHEAST - Tennessee (Knoxville)"]);
    const knoxville = folderNamed(tiers.children, "SOUTHEAST - Tennessee (Knoxville)");
    expect(names(knoxville.children)).toEqual([
      "19-SOUTHEAST - Tennessee (Knoxville)",
      "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
      "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
    ]);
  });

  it("keeps a tier's polygon and the outline round it as two rows, told apart by shape", () => {
    const knoxville = folderNamed(outline.entries, "SOUTHEAST - Tennessee (Knoxville)");
    const shapes = knoxville.children.map((entry) => (entry.type === "item" ? entry.shape : null));
    expect(shapes).toEqual(["point", "line", "polygon"]);
  });

  it("keeps two sibling folders of one name as two folders", () => {
    const northeast = folderNamed(outline.entries, "NORTHEAST");
    expect(names(northeast.children)).toEqual([
      "Northeast Private Tier Map",
      "Northeast Private Tier Map",
    ]);
    const [first, second] = northeast.children;
    expect(first.id).not.toBe(second.id);
    expect(first.type === "folder" && names(first.children)).toEqual(["Northeast - Sterling, VA"]);
    expect(second.type === "folder" && names(second.children)).toEqual([
      "32-Northeast - Harrisonburg, PA",
    ]);
  });

  it("makes one row of a placemark drawn in several pieces", () => {
    const socal = folderNamed(outline.entries, "SOCAL");
    expect(names(socal.children)).toEqual(["Adelanto", "SoCal - LA Homebase"]);
    const adelanto = socal.children[0];
    expect(adelanto.type === "item" && adelanto.features).toEqual([...FEATURES.adelanto]);
  });

  it("lists folders and placemarks interleaved, the way the file does", () => {
    const at = (placemark: number, ...folder: [string, number][]): ReferenceFeature => ({
      kind: "point",
      at: [0, 0],
      name: `p${placemark}`,
      placemark,
      folder: folder.map(([name]) => name),
      folderIds: folder.map(([, id]) => id),
    });
    const layer: ReferenceLayer = {
      name: "Mixed",
      fileName: "mixed.kml",
      updatedAt: 1,
      features: [
        at(0, ["Mixed", 0], ["Group A", 1], ["Group B", 2]),
        at(1, ["Mixed", 0], ["Group A", 1]),
        at(2, ["Mixed", 0], ["Group A", 1], ["Group C", 3]),
        at(3, ["Mixed", 0], ["Group A", 1]),
        at(4, ["Mixed", 0], ["Group D", 4]),
      ],
    };
    const { entries } = outlinePricingMap(layer);
    // Two groups under the document, so nothing more is unwrapped.
    expect(names(entries)).toEqual(["Group A", "Group D"]);
    expect(names(folderNamed(entries, "Group A").children)).toEqual([
      "Group B",
      "p1",
      "Group C",
      "p3",
    ]);
  });

  it("unwraps only the document when more than one group stands under it", () => {
    const layer: ReferenceLayer = {
      ...PRICING_LAYER,
      features: PRICING_LAYER.features.map((feature) => ({
        ...feature,
        folder: feature.folder!.filter((_, depth) => depth !== 1),
        folderIds: feature.folderIds!.filter((_, depth) => depth !== 1),
      })),
    };
    const unwrapped = outlinePricingMap(layer);
    expect(names(unwrapped.entries)).toEqual(PRICING_GROUPS);
    // No wrapper folder to name it, so the document's own name, less its extension.
    expect(unwrapped.title).toBe("National Pricing Map (UPDATED) 8.19.2026");
  });

  it("names a placemark saved without a name the way Google Earth does", () => {
    const layer: ReferenceLayer = {
      name: "Doc",
      fileName: "doc.kml",
      updatedAt: 1,
      features: [
        { kind: "polygon", rings: [[[0, 0], [1, 0], [1, 1]]], placemark: 0 },
        { kind: "line", path: [[0, 0], [1, 1]], placemark: 1 },
        { kind: "point", at: [0, 0], placemark: 2, name: "  " },
      ],
    };
    expect(names(outlinePricingMap(layer).entries)).toEqual([
      "Untitled Polygon",
      "Untitled Path",
      "Untitled Placemark",
    ]);
  });

  // A browser that fetched the layer in the hour before the upgrade has it
  // cached without the numbers. It still gets a tree — keyed on the names, so
  // two sibling folders of one name merge and every piece is a row — rather
  // than nothing.
  it("still builds a tree from a layer served without the numbers", () => {
    const legacy: ReferenceLayer = {
      ...PRICING_LAYER,
      features: PRICING_LAYER.features.map((feature) => {
        const copy = { ...feature };
        delete copy.folderIds;
        delete copy.placemark;
        return copy;
      }),
    };
    const { entries, items } = outlinePricingMap(legacy);
    expect(names(entries)).toEqual(PRICING_GROUPS);
    expect(names(folderNamed(entries, "NORTHEAST").children)).toEqual([
      "Northeast Private Tier Map",
    ]);
    expect(items.size).toBe(PRICING_LAYER.features.length);
  });
});

describe("the pricing map's rows", () => {
  const outline = outlinePricingMap(PRICING_LAYER);
  const rows = pricingRows(outline.entries, ICONS);

  it("starts every folder shut, and says each row's whole name on hover", () => {
    const southeast = rowNamed(rows, "SOUTHEAST");
    expect(southeast.collapsedByDefault).toBe(true);
    expect(rowNamed(rows, "SOUTHEAST - Tennessee (Knoxville)").collapsedByDefault).toBe(true);
    expect(rowNamed(rows, "Atlanta, GA - 18").hint).toBe("Atlanta, GA - 18");
  });

  it("draws a folder as a folder and an item as what it draws", () => {
    expect(rowNamed(rows, "SOCAL").icon?.props["data-icon"]).toBe("folder");
    expect(rowNamed(rows, "Adelanto").icon?.props["data-icon"]).toBe("polygon");
    expect(rowNamed(rows, "Knoxville, TN").icon?.props["data-icon"]).toBe("point");
  });

  it("makes every placemark a leaf, and only the placemarks", () => {
    const leaves: string[] = [];
    const walk = (nodes: LayerNode[]) =>
      nodes.forEach((node) => (node.children?.length ? walk(node.children) : leaves.push(node.id)));
    walk(rows);
    expect(leaves.sort()).toEqual([...outline.items.keys()].sort());
    expect(leaves.every(isPricingRow)).toBe(true);
  });
});

describe("what the pricing map shows", () => {
  const outline = outlinePricingMap(PRICING_LAYER);
  const rows = pricingRows(outline.entries, ICONS);
  const root = rootOver(rows);
  const off = pricingVisibility(outline, false);
  const shown = (state: LayerState) => sorted(shownPricingFeatures(outline, state));

  it("shows nothing to start", () => {
    expect(shown(off)).toEqual([]);
    expect(layerCheck(root, off)).toBe("off");
    // Before the file is here, the one row there is stands for all of it.
    expect(shownPricingFeatures(null, PRICING_OFF).size).toBe(0);
  });

  it("shows a folder's items, nested folders and all, and nothing else", () => {
    const state = toggleLayer(rowNamed(rows, "SOUTHEAST"), off);
    expect(shown(state)).toEqual([
      FEATURES.atlantaRegion,
      FEATURES.atlantaPoint,
      FEATURES.knoxvilleHub,
      FEATURES.knoxvilleTier1Outline,
      FEATURES.knoxvilleTier1,
    ]);
    expect(layerCheck(rowNamed(rows, "SOUTHEAST"), state)).toBe("on");
    expect(layerCheck(root, state)).toBe("mixed");
  });

  it("shows a region's boundaries and leaves its pricing tiers hidden", () => {
    const state = toggleLayer(rowNamed(rows, "Southeast Region Boundaries"), off);
    expect(shown(state)).toEqual([FEATURES.atlantaRegion, FEATURES.atlantaPoint]);
    expect(layerCheck(rowNamed(rows, "Southeast Pricing Tiers"), state)).toBe("off");
    expect(layerCheck(rowNamed(rows, "SOUTHEAST"), state)).toBe("mixed");
  });

  it("switches one item in a folder by itself", () => {
    const knoxville = rowNamed(rows, "SOUTHEAST - Tennessee (Knoxville)");
    const polygon = knoxville.children!.find((row) => row.icon?.props["data-icon"] === "polygon")!;
    const state = toggleLayer(polygon, off);
    expect(shown(state)).toEqual([FEATURES.knoxvilleTier1]);
    expect(layerCheck(knoxville, state)).toBe("mixed");
  });

  it("switches every piece of a placemark with its one checkbox", () => {
    const state = toggleLayer(rowNamed(rows, "Adelanto"), off);
    expect(shown(state)).toEqual([...FEATURES.adelanto]);
  });

  it("hides a folder without touching what is showing elsewhere", () => {
    let state = toggleLayer(rowNamed(rows, "Local Office Address"), off);
    state = toggleLayer(rowNamed(rows, "SOCAL"), state);
    state = toggleLayer(rowNamed(rows, "SOCAL"), state);
    expect(shown(state)).toEqual([FEATURES.knoxvilleOffice]);
  });

  it("shows and hides the whole map from the Pricing Map row", () => {
    const partly = toggleLayer(rowNamed(rows, "SOCAL"), off);
    // Partly on reads as neither, and a click on it shows the rest.
    const all = toggleLayer(root, partly);
    expect(layerCheck(root, all)).toBe("on");
    expect(shown(all)).toEqual(PRICING_LAYER.features.map((_, index) => index));
    const none = toggleLayer(root, all);
    expect(layerCheck(root, none)).toBe("off");
    expect(shown(none)).toEqual([]);
  });

  it("carries a tick given before the rows arrived over to every row", () => {
    const ticked = toggleLayer({ id: PRICING_ROOT, label: "Pricing Map", expandable: true }, PRICING_OFF);
    expect(ticked[PRICING_ROOT]).toBe(true);
    const state = pricingVisibility(outline, ticked[PRICING_ROOT] === true);
    expect(layerCheck(root, state)).toBe("on");
    expect(shown(state)).toHaveLength(PRICING_LAYER.features.length);
  });

  it("tells its rows from the basemap's", () => {
    expect(isPricingRow(PRICING_ROOT)).toBe(true);
    expect(isPricingRow(rowNamed(rows, "SOCAL").id)).toBe(true);
    expect(isPricingRow("base.roads")).toBe(false);
    expect(isPricingRow("basemap")).toBe(false);
    expect(isPricingRow("pricingless")).toBe(false);
  });
});
