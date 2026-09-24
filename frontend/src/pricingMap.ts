/**
 * The national pricing map, as rows of the Layers panel (DEV-369).
 *
 * The file is a Google Earth folder tree — the local offices, then each region
 * with its boundaries, hubs and pricing tiers — and the panel shows it as one:
 * the same folders, nested the same way, in the file's own order, a checkbox
 * on every row. This module is the shape of that tree and the arithmetic of
 * which of the layer's features are showing. What a row looks like is the
 * caller's (the icons are handed in, so this stays free of JSX), and what a
 * feature looks like on the map is MapCanvas's.
 *
 * Only the items are stored, as they are for Google's basemap (see layers.ts):
 * a folder is on because everything in it is, so a folder whose rows disagree
 * reads as partly on without anybody keeping it in step. Unlike the basemap,
 * the pricing map starts with every row off — it covers the work rather than
 * sitting under it — so its state names every item outright rather than
 * leaning on layers.ts's "absent means on".
 *
 * None of it is content. The layer is held outside the document, so nothing
 * here can reach the undo history or the export.
 */
import type { JSX } from "react";
import { isLayerOn } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import type { ReferenceFeature, ReferenceLayer, ReferenceStyle } from "./types";

/** The Pricing Map row itself: the file, as one entry of the Layers panel. */
export const PRICING_ROOT = "pricing";

/** Whether a Layers row is the pricing map's rather than Google's basemap's. */
export const isPricingRow = (id: string): boolean =>
  id === PRICING_ROOT || id.startsWith(`${PRICING_ROOT}.`);

/**
 * How the pricing map starts, and starts again on every reload: nothing on the
 * map. Until the file has arrived the Pricing Map row is the only row there
 * is, so it is the one entry — see `pricingVisibility` for how a tick given to
 * it while the file is still on its way is honoured once the rows are here.
 */
export const PRICING_OFF: LayerState = { [PRICING_ROOT]: false };

/** What an item draws, which is what its icon says. */
export type PricingShape = ReferenceFeature["kind"];

/** A folder of the file, with what is in it in the file's order. */
export interface PricingFolder {
  type: "folder";
  id: string;
  name: string;
  children: PricingEntry[];
}

/** One placemark: a row with a checkbox of its own, and what it draws. */
export interface PricingItem {
  type: "item";
  id: string;
  name: string;
  /** Indexes into the layer's `features` — several for a MultiGeometry. */
  features: number[];
  /** The first feature's, which is the placemark's for all but a mixed MultiGeometry. */
  shape: PricingShape;
  style?: ReferenceStyle;
}

export type PricingEntry = PricingFolder | PricingItem;

export interface PricingOutline {
  /** The Pricing Map row's children: the file's own groups, in its order. */
  entries: PricingEntry[];
  /** What the file calls itself, for the Pricing Map row's tooltip. */
  title: string;
  /** Every item, by row id — every leaf of the tree. */
  items: ReadonlyMap<string, PricingItem>;
}

/** Google Earth's own name for a placemark saved without one. */
const UNTITLED: Record<PricingShape, string> = {
  point: "Untitled Placemark",
  line: "Untitled Path",
  polygon: "Untitled Polygon",
};

/** Joins the names of a folder path where the layer has no numbers — a
 *  character no folder name is going to contain, so no two paths meet. */
const PATH_SEPARATOR = "\u001f";

/**
 * The file's tree, rebuilt from the layer's features.
 *
 * The backend walks the file depth first and hands back its geometry in
 * document order, each piece carrying the path of folders it sits in. So a
 * folder's place among its siblings is where its first feature turns up, and
 * folders and placemarks come out interleaved exactly as Google Earth lists
 * them. Folders are told apart by their own numbers, not their names: the real
 * map has two sibling folders both called "Northeast Private Tier Map", and a
 * tree keyed on names would pour one into the other. A layer that carries no
 * numbers — one a browser cached before they were served — falls back to the
 * names, which costs exactly that merge and nothing worse.
 *
 * The file itself is the Pricing Map row, so what only wraps the file is no
 * row of its own: its <Document>, and the one folder that stands alone inside
 * it, which is what Google Earth's "Save Place As" writes around the folder it
 * was asked to save — "National Pricing Map (UPDATED) 8.19.2026.kmz" holding
 * "National Pricing Map (UPDATED) 8.19.2026". The groups an analyst knows —
 * Local Office Address, SOUTHEAST, NORTHEAST … FLORIDA — are then the rows
 * directly under Pricing Map, and the wrapper's name goes to its tooltip.
 */
export function outlinePricingMap(layer: ReferenceLayer): PricingOutline {
  const top: PricingEntry[] = [];
  const folders = new Map<string, PricingFolder>();
  const items = new Map<string, PricingItem>();

  layer.features.forEach((feature, index) => {
    let siblings = top;
    let path = "";
    (feature.folder ?? []).forEach((name, depth) => {
      const own = feature.folderIds?.[depth];
      path = own !== undefined ? String(own) : `${path}${PATH_SEPARATOR}${name}`;
      const id = `${PRICING_ROOT}.folder.${path}`;
      let folder = folders.get(id);
      if (!folder) {
        folder = { type: "folder", id, name, children: [] };
        folders.set(id, folder);
        siblings.push(folder);
      }
      siblings = folder.children;
    });

    const id =
      feature.placemark !== undefined
        ? `${PRICING_ROOT}.item.${feature.placemark}`
        : `${PRICING_ROOT}.feature.${index}`;
    const known = items.get(id);
    if (known) {
      known.features.push(index);
      return;
    }
    const item: PricingItem = {
      type: "item",
      id,
      name: feature.name?.trim() || UNTITLED[feature.kind],
      features: [index],
      shape: feature.kind,
      ...(feature.style ? { style: feature.style } : {}),
    };
    items.set(id, item);
    siblings.push(item);
  });

  let entries = top;
  let title = layer.name;
  // The <Document>: the backend names the layer after it.
  const file = entries.length === 1 ? entries[0] : null;
  if (file?.type === "folder" && file.name === layer.name) entries = file.children;
  // And the folder Save Place As writes inside it.
  const wrapper = entries.length === 1 ? entries[0] : null;
  if (wrapper?.type === "folder") {
    title = wrapper.name;
    entries = wrapper.children;
  }

  return { entries, title: title.replace(/\.km[lz]$/i, "").trim(), items };
}

/** What a row of the tree is drawn with. Handed in, the way places.ts is
 *  handed its icons, so the tree is built here and painted in the app. */
export interface PricingIcons {
  folder: () => JSX.Element;
  item: (item: PricingItem) => JSX.Element;
}

/**
 * The outline as Layers rows.
 *
 * Every folder starts shut (`collapsedByDefault`, so the panel's set of
 * flipped groups starts empty and only ever holds what the analyst has
 * opened): the map runs to some sixteen hundred rows, and a folder is how an
 * analyst finds the handful they want, not a wall to scroll past. A row's
 * tooltip is its whole name, since deep in the tree a long one is cut short.
 */
export function pricingRows(entries: PricingEntry[], icons: PricingIcons): LayerNode[] {
  return entries.map((entry) =>
    entry.type === "folder"
      ? {
          id: entry.id,
          label: entry.name,
          icon: icons.folder(),
          hint: entry.name,
          collapsedByDefault: true,
          children: pricingRows(entry.children, icons),
        }
      : { id: entry.id, label: entry.name, icon: icons.item(entry), hint: entry.name },
  );
}

/**
 * The pricing map's state once its rows are here: every item on, or every one
 * off.
 *
 * Off is how every session starts. On is for the analyst who ticked Pricing
 * Map while the file was still arriving: until then the row stood in for all
 * of it, so the tick is carried over to everything it now holds.
 */
export function pricingVisibility(outline: PricingOutline, on: boolean): LayerState {
  const state: LayerState = {};
  for (const id of outline.items.keys()) state[id] = on;
  return state;
}

/**
 * Which of the layer's features are on the map, by index into its `features`.
 *
 * Read with the panel's own rule (`isLayerOn`), so the map and the checkboxes
 * can never disagree about a row.
 */
export function shownPricingFeatures(
  outline: PricingOutline | null,
  state: LayerState,
): ReadonlySet<number> {
  const shown = new Set<number>();
  if (!outline) return shown;
  for (const item of outline.items.values()) {
    if (!isLayerOn(state, item.id)) continue;
    for (const index of item.features) shown.add(index);
  }
  return shown;
}
