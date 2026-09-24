/**
 * Which parts of Google's basemap are showing, as a tree you can switch.
 *
 * The panel this feeds is Google Earth's Layers panel: a nested list where
 * every row carries a checkbox, a folder turns its whole branch on or off in
 * one click, and a folder whose children disagree shows neither ticked nor
 * empty but a third, in-between state. That third state is the whole reason
 * this is a module and not a handful of booleans — it is *derived*, never
 * stored, and deriving it in one place is what stops a branch and its rows from
 * ever disagreeing.
 *
 * Only leaves are stored. A folder has no state of its own: "Roads" is on
 * because Highways, Arterial, Local and Road names are, and asking it directly
 * would mean keeping that answer in step with four others by hand. See
 * `layerCheck`. The one row that is both — a pin with the rows the export
 * files under it — is a leaf that also has children (`selfLeaf`), and its
 * own entry sits beside theirs.
 *
 * None of this is content. Every row here is Google's map data, not the
 * analyst's work — the pins, areas, paths and cameras are untouched by any of
 * it, and so is the export. What a row actually does to the map lives in
 * basemap.ts; this is only the shape of the panel and the arithmetic behind its
 * checkboxes.
 */
import type { JSX } from "react";

/**
 * A row's checkbox, as it is drawn.
 *
 * "mixed" is only ever a folder's answer — a leaf is on or it is off — and it
 * is what a native checkbox calls `indeterminate`.
 */
export type LayerCheck = "on" | "off" | "mixed";

/**
 * One row of the tree.
 *
 * A node with children is a folder and stores nothing; a node without them is a
 * leaf and is the only thing `LayerState` has an entry for. Nothing here says
 * *what* the layer draws — that lives in basemap.ts, keyed by `id` — so this
 * stays a description of the panel and never of the map.
 */
export interface LayerNode {
  /** Stable key. Shared with basemap.ts, which is why they are constants below. */
  id: string;
  /** What the row reads, and the checkbox's accessible name. */
  label: string;
  /** The glyph at the head of the row. Never read by the functions here. */
  icon?: JSX.Element;
  /** Greyed and unclickable — the layer exists but cannot be switched right now. */
  disabled?: boolean;
  /** The row's tooltip: why it is greyed, or what the layer is for. */
  hint?: string;
  /**
   * The row can be taken out of the tree, and carries a × that says so.
   *
   * Never true for a basemap layer: Google's map data is a fixed catalogue that
   * can only be switched off, and a control offering to *delete* Roads would be
   * promising something the panel cannot do. It is the opened files in the
   * Places panel that come and go — see places.ts.
   */
  removable?: boolean;
  /**
   * The row can be picked up and dropped on another — how an opened file is
   * moved out of Temporary Places and into My Places, which is the gesture
   * Google Earth uses for "keep this".
   */
  draggable?: boolean;
  /** The row accepts a dropped one. Only My Places does. */
  dropTarget?: boolean;
  /**
   * How much is under the row, drawn after its name — "Pins (12)" — so a
   * group that is rolled up still says what it is keeping out of sight.
   * Only the Places panel's groups carry one; a basemap folder has nothing to
   * count.
   */
  count?: number;
  /**
   * The row starts rolled up rather than open.
   *
   * A group of item rows — every pin under a file, say — can be a few hundred
   * rows long, and a panel that unrolled all of them on sight would be a wall
   * of pins with the headings somewhere above it. So those groups start shut,
   * and the `collapsed` set the panel is handed reads the other way round for
   * them: membership means *opened*. See `isExpanded`.
   */
  collapsedByDefault?: boolean;
  /**
   * The row can be picked: its name is a button rather than part of the
   * checkbox's label, so a click picks what the row stands for — one pin, or
   * a whole folder of them — and the checkbox alone shows or hides it, which
   * is how Google Earth's Places tree tells the two gestures apart.
   */
  selectable?: boolean;
  /**
   * The row, and everything under it, can be deleted — from its own ×, from
   * its context menu, or with Delete while it is picked. Distinct from `removable`: that is the
   * × that *closes* an opened file, which takes its contents off the map by a
   * road of its own; this is the plain deletion of an item or a folder of
   * them. Never true for the two fixed headings, which are the panel's
   * structure rather than its contents.
   */
  deletable?: boolean;
  /**
   * The row's name can be typed over in place, from its context menu — Google
   * Earth's rename. Every item, folder and file of the Places panel; never the
   * two fixed headings, which are the panel's structure, and never a basemap
   * layer, whose name is Google's rather than the analyst's.
   */
  renamable?: boolean;
  /**
   * The row is a thing of its own *and* has rows beneath it — a pin in the
   * Places panel with the area, camera and path the export files under it.
   * Its own id is a leaf with a checkbox state of its own, beside its
   * children's: ticking the row writes the pin and everything under it, and
   * the row reads mixed when the pin is showing and its area is not. Without
   * this a row with children is a folder, which stores nothing.
   */
  selfLeaf?: boolean;
  /**
   * The row is drawn faded, with `note` after its name, for something the
   * panel lists but the file leaves out — a route, which is a working drawing
   * and never exported. The row still works: it can be picked, hidden,
   * renamed and deleted; it is only said, plainly, to be going nowhere.
   */
  muted?: boolean;
  note?: string;
  /**
   * The row, and everything under it, can be written out as a file of its own
   * — "Save place as…" in its menu, Google Earth's entry on every row of its
   * Places panel. Every row the export has a shape for: an item, a folder of
   * the arrangement, a file, a folder, a heading. Never a route, which the
   * file leaves out, and never a basemap layer.
   */
  exportable?: boolean;
  /**
   * The row is a group whose rows are not here yet — the pricing map's, before
   * its file has been fetched. It gets a triangle all the same, because opening
   * it is how the rows are asked for; until they arrive it stores a state of
   * its own like any leaf, so a tick given to it early is not lost.
   */
  expandable?: boolean;
  /**
   * A line drawn under the row, whether or not its branch is open — what the
   * row has to say about itself that its name cannot: a file still arriving,
   * or one that could not be read, with the way to try again. The panel draws
   * it where it is told and knows nothing else about it.
   */
  status?: JSX.Element;
  /**
   * Names in this row's branch wrap onto a second line rather than being cut
   * short. The pricing map's are long and differ at the end — three tiers
   * called "SOUTHEAST - Knoxville - Tier 1/2/3 (…)" — and five folders deep
   * in a 280px sidebar, cutting them leaves three rows that read the same.
   */
  wrapNames?: boolean;
  children?: LayerNode[];
}

/** The row with this id, wherever it sits in the tree, or null. */
export function findNode(tree: LayerNode[], id: string): LayerNode | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const found = node.children?.length ? findNode(node.children, id) : null;
    if (found) return found;
  }
  return null;
}

/** Which leaves are showing. Absent means showing — see `isLayerOn`. */
export type LayerState = Record<string, boolean>;

/**
 * Whether a group is unrolled, given the set of groups whose roll-up has been
 * flipped from its default.
 *
 * One set serves both kinds of group. A group that starts open is in the set
 * when it has been shut; a group that starts shut (`collapsedByDefault`) is in
 * the set when it has been opened. Reading it this way is what lets the set
 * start empty and stay small — the rows that come and go (an uploaded file's
 * pins) need no entry until somebody touches them.
 */
export function isExpanded(node: LayerNode, flipped: ReadonlySet<string>): boolean {
  return flipped.has(node.id) === (node.collapsedByDefault === true);
}

/**
 * The groups standing over a row, outermost first — what has to be unrolled
 * for the row to be on screen. Empty for a top-level row, or one not in the
 * tree at all.
 */
export function ancestorsOf(tree: LayerNode[], id: string): LayerNode[] {
  const walk = (nodes: LayerNode[], trail: LayerNode[]): LayerNode[] | null => {
    for (const node of nodes) {
      if (node.id === id) return trail;
      if (!node.children?.length) continue;
      const found = walk(node.children, [...trail, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []) ?? [];
}

/**
 * Unroll every group over a row, so the row can be scrolled to.
 *
 * What the panel does when something is picked on the map: Google Earth opens
 * the branch the picked item sits in rather than leaving it shut with the
 * highlight somewhere inside. Hands back the very same set when every group is
 * already open, so a pick on a row that is in view records no change.
 */
export function expandTo(
  tree: LayerNode[],
  id: string,
  flipped: ReadonlySet<string>,
): ReadonlySet<string> {
  const shut = ancestorsOf(tree, id).filter((node) => !isExpanded(node, flipped));
  if (shut.length === 0) return flipped;
  const next = new Set(flipped);
  for (const node of shut) {
    if (node.collapsedByDefault) next.add(node.id);
    else next.delete(node.id);
  }
  return next;
}

/**
 * The basemap's leaves, in one place because two files depend on them: the
 * panel builds rows from them and basemap.ts decides what each one does to the
 * map. A string typed out twice in two files is a bug waiting for a rename.
 *
 * These are Google Earth's Layers panel proper: Borders and Labels, Places,
 * Roads, the More folder, Terrain. What Earth streams and what the Maps
 * JavaScript API will draw are not the same catalogue, so four of Earth's rows
 * have no counterpart here and are not pretended into one — Photos, 3D
 * Buildings, Weather and Gallery are Earth-client datasets with no API to
 * switch, and a checkbox that could never do anything would be worse than no
 * row at all.
 */
export const BASE_LAYER = {
  borders: "base.borders",
  placeNames: "base.place-names",
  poiBusiness: "base.poi.business",
  poiPark: "base.poi.park",
  poiSchool: "base.poi.school",
  poiMedical: "base.poi.medical",
  roadHighway: "base.road.highway",
  roadArterial: "base.road.arterial",
  roadLocal: "base.road.local",
  roadNames: "base.road.names",
  traffic: "base.traffic",
  transit: "base.transit",
  bicycling: "base.bicycling",
  terrain: "base.terrain",
} as const;

/** The folder ids — only the panel needs these, to remember what is shut. */
export const LAYER_GROUP = {
  basemap: "basemap",
  borders: "base.borders-and-labels",
  places: "base.places",
  roads: "base.roads",
  more: "base.more",
} as const;

/**
 * How a session starts: the map exactly as it looks without the panel.
 *
 * Traffic, transit and bicycle routes are overlays Google draws on top and
 * Earth keeps in its More folder, switched off; Terrain swaps the whole base
 * tile set for a shaded-relief one. A panel that arrived and quietly restyled
 * the map it was added to would be a panel nobody trusted, so all four start
 * off and every layer already on the map starts on.
 *
 * Nothing is remembered across reloads, and deliberately. A layer switched off
 * in a forgotten session would look exactly like a map that had gone wrong, and
 * that is a far worse first minute than clicking a checkbox again.
 */
export const DEFAULT_LAYERS: LayerState = {
  [BASE_LAYER.traffic]: false,
  [BASE_LAYER.transit]: false,
  [BASE_LAYER.bicycling]: false,
  [BASE_LAYER.terrain]: false,
};

/**
 * Whether a leaf is showing.
 *
 * Unknown ids answer true, which is what lets `DEFAULT_LAYERS` be short and
 * what makes adding a layer later a one-line change: a row nobody has touched
 * is a row that has never been switched off.
 */
export function isLayerOn(state: LayerState, id: string): boolean {
  return state[id] !== false;
}

/** A node's leaves, depth first — the rows a click on it actually writes. A
 *  row that is a leaf of its own as well as a group (`selfLeaf`) counts
 *  itself first, then what is under it. */
export function leafIds(node: LayerNode): string[] {
  if (!node.children?.length) return [node.id];
  const beneath = node.children.flatMap(leafIds);
  return node.selfLeaf ? [node.id, ...beneath] : beneath;
}

/**
 * How a row's checkbox is drawn: ticked when every leaf beneath it is showing,
 * empty when none is, and mixed for anything in between. A leaf answers for
 * itself, which is the base case that makes a folder's answer fall out.
 */
export function layerCheck(node: LayerNode, state: LayerState): LayerCheck {
  const leaves = leafIds(node);
  const on = leaves.filter((id) => isLayerOn(state, id)).length;
  if (on === 0) return "off";
  if (on === leaves.length) return "on";
  return "mixed";
}

/**
 * The click.
 *
 * A fully-on row goes off; anything else — off, or mixed — goes on. So a folder
 * with a couple of children hidden takes one click to bring the whole branch
 * back and a second to clear it, which is the order Google Earth answers in and
 * the useful one: the half-lit state is the one you want resolved, and the
 * resolution people reach for is "show me all of it".
 */
export function toggleLayer(node: LayerNode, state: LayerState): LayerState {
  const on = layerCheck(node, state) !== "on";
  const next = { ...state };
  for (const id of leafIds(node)) next[id] = on;
  return next;
}

/**
 * How much of the basemap is being kept off it — the number the panel's header
 * carries, and the only thing left saying so once the panel is rolled up.
 *
 * Counts only layers that *start* showing. Traffic and the rest of the More
 * folder are off until they are asked for and off again once they have been put
 * away, and a panel that opened by announcing "4 hidden" about overlays nobody
 * had switched on would have spent its warning before the session began. The
 * case worth a badge is the other one: a basemap with something missing from it
 * that an analyst has forgotten they switched.
 */
export function hiddenCount(tree: LayerNode[], state: LayerState): number {
  return tree
    .flatMap(leafIds)
    .filter((id) => !isLayerOn(state, id) && isLayerOn(DEFAULT_LAYERS, id)).length;
}
