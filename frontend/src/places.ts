/**
 * The Places panel — Google Earth Pro's, over this map.
 *
 * Earth splits it in two, and so does this. **My Places** is what you keep;
 * **Temporary Places** is what you have merely opened. An uploaded file lands
 * in Temporary Places, and dragging its row into My Places is what keeps it —
 * which is Earth's own gesture, and the reason the two headings are worth
 * having rather than one flat list.
 *
 * ## The two headings differ in one thing only: persistence
 *
 * This is worth stating plainly because the obvious guess is wrong. Temporary
 * Places is *not* a read-only reference layer. In Earth its contents are
 * ordinary content — drawn, editable, and exportable through Save Place As
 * exactly like anything in My Places. What Temporary Places does not get is a
 * place on disk: Earth discards it on quit, and offers to move it into My
 * Places on the way out.
 *
 * So here: everything in either heading is document content. A file is a
 * *folder over* that content, not a container holding a copy of it — which is
 * why a `PlaceFile` stores the ids of what it brought rather than the things
 * themselves. One pin lives in one place, the document, and the panel is a view
 * of it. Nothing can drift out of step with anything, because there is only one
 * copy of everything.
 *
 * What each heading persists:
 *   - My Places  → the server, against the Windows login, so it follows the
 *                  person rather than the machine.
 *   - Temporary  → this browser's localStorage. Earth keeps nothing at all, but
 *                  a tab closed by a stray Ctrl+W is not the deliberate quit
 *                  Earth gets to ask a question during.
 *
 * ## Rows
 *
 * Under each heading, and under each file, the contents are grouped by kind —
 * Pins, Areas, Paths, Cameras, Icons, Routes — and every item is a row of its
 * own beneath its group, the way Earth's Places tree lists each placemark under
 * its folder. A row carries the item's kind and its current name (the name
 * Location details shows — a pin's export name, a route's "Route 001"), a
 * checkbox that hides that one item, and it can be picked: a click on the name
 * picks the item on the map and in Location details, and "Go to" in its menu
 * flies to it. The groups start rolled up, so a few hundred pins are a row
 * saying "Pins (300)" until somebody asks to see them.
 *
 * Every row but the two headings can be deleted — from its right-click menu,
 * or with Delete while it is picked. An item goes the way its card's remove
 * button takes it; a group goes with everything in it, after a word of
 * confirmation; a file is *closed*, Earth's word for it, by the same road its
 * × takes. The rows only say what they are (`deletable`, `removable`); what
 * deleting does to the map is App's, and every one of them is one undo step.
 *
 * Every row but the two headings can be renamed too, in place — from the same
 * menu, or with a double-click on the name. An item's name is the item's own: a pin's
 * export name, an area's, a route's, and renaming the row renames the thing
 * everywhere it is called that. A file's name is the row's label and nothing
 * more; the file on disk is never touched. A group's name is kept on whatever
 * the group is a folder *of* — the file, for a file's groups, or the document
 * itself for the loose work under My Places — so it is saved wherever that is
 * saved, and comes back with it. See `FolderNames`.
 *
 * ## Export
 *
 * Earth's Save Place As exports *the selected node and everything beneath it* —
 * one file, one heading, or the whole of My Places. `exportScopes` and
 * `scopeContents` are that: the list of nodes worth exporting, and what each
 * one covers. See scopeContents.
 *
 * The tree, the checkbox arithmetic and the mixed state are all layers.ts's, so
 * a Places row and a Layers row are the same row obeying the same rules.
 */
import { isLayerOn } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import { buildNames } from "./naming";
import { orderedPins, panelEntries } from "./panelOrder";
import type { MapCamera, MapIcon, MapPath, MapPolygon, MapRoute, Pin } from "./types";

/** Which heading a file sits under — and so whether it is kept. */
export type PlaceHome = "mine" | "temporary";

/**
 * One uploaded file, as a row in the panel.
 *
 * A folder over the document, not a copy of part of it: `items` holds the
 * client ids of everything the file brought, and the things themselves stay in
 * the document where they can be edited, renumbered and exported like anything
 * else. A file whose items have all been deleted is still a row — an empty
 * folder is a perfectly ordinary thing to have, and one that vanished the
 * moment you emptied it would take its name with it.
 */
export interface PlaceFile {
  /** Stable key for the row and its checkboxes. Not the file name — two files
   *  can share one, and a row has to survive that. */
  id: string;
  /** The file's name, which is what the row reads. */
  name: string;
  /** When it was uploaded. The panel stacks oldest-first, so a new file joins
   *  the bottom of its heading rather than displacing the one above it. */
  openedAt: number;
  home: PlaceHome;
  /** Client ids of the document items this file brought. */
  items: string[];
  /** What the analyst has renamed this file's groups to. Absent, or absent
   *  for a kind, means the group reads its default — "Pins", "Areas". */
  folderNames?: FolderNames;
}

/** The six kinds a row can count. */
export type PlaceKind = keyof PlaceDoc;

/**
 * The names given to the groups under one heading or file, by the kind each
 * group holds — "Pins" renamed to "Study points".
 *
 * Keyed by kind rather than by row id because the group *is* the kind: there
 * is exactly one Pins group under a file and one under My Places, and it is
 * the same group however many pins come and go beneath it. An entry missing
 * is a group still wearing its default name; there is no entry for a group
 * that has never been renamed, so the empty object is the ordinary case.
 */
export type FolderNames = Partial<Record<PlaceKind, string>>;

/** Anything in the document that a file can have brought. */
interface Identified {
  id: string;
}

/**
 * The document, as the panel needs to see it.
 *
 * Structurally the map document minus the fields the panel has no rows for.
 * Typed on ids alone because that is genuinely all the grouping needs, and a
 * narrower type is one fewer reason for this module to be edited when a pin
 * grows a field.
 */
export interface PlaceDoc {
  pins: Pin[];
  polygons: MapPolygon[];
  paths: MapPath[];
  cameras: MapCamera[];
  icons: MapIcon[];
  routes: MapRoute[];
}

export const EMPTY_PLACE_DOC: PlaceDoc = {
  pins: [],
  polygons: [],
  paths: [],
  cameras: [],
  icons: [],
  routes: [],
};

/** Anything in the document that gets a row. */
type PlaceItem = PlaceDoc[PlaceKind][number];

/**
 * The kinds in the order their rows appear, with what each row is called.
 *
 * Singular and plural both, because a row saying "1 pins" is the sort of thing
 * that makes an analyst wonder what else the tool is careless about.
 */
export const PLACE_KINDS: readonly { kind: PlaceKind; one: string; many: string }[] = [
  { kind: "pins", one: "Pin", many: "Pins" },
  { kind: "polygons", one: "Area", many: "Areas" },
  { kind: "paths", one: "Path", many: "Paths" },
  { kind: "cameras", one: "Camera", many: "Cameras" },
  { kind: "icons", one: "Icon", many: "Icons" },
  { kind: "routes", one: "Route", many: "Routes" },
];

/** The two headings. */
export const PLACE_ROOT = {
  mine: "places.mine",
  temporary: "places.temporary",
} as const;

/**
 * The loose groups under My Places — everything the analyst made here rather
 * than uploaded: a pin dropped on the map, an area drawn, a camera placed.
 *
 * One group per kind, with a row per item beneath it (see `placeItemId`). The
 * group is still the thing most clicks land on — getting a whole category out
 * of the way to see what is underneath it — but renaming, filing and deleting
 * are done to one pin at a time, and those need the pin to have a row.
 */
export const MINE_LAYER = {
  pins: "places.mine.pins",
  polygons: "places.mine.polygons",
  paths: "places.mine.paths",
  cameras: "places.mine.cameras",
  icons: "places.mine.icons",
  routes: "places.mine.routes",
} as const;

/**
 * A fresh id for an uploaded file.
 *
 * Its own, not the file's name: uploading the same KMZ twice is two rows, and
 * two rows sharing an id would share their checkboxes as well.
 */
export const newPlaceId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `place-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A file's own row id. */
export const placeFileId = (fileId: string): string => `places.file.${fileId}`;

/** One kind's group within a file. */
export const placeKindId = (fileId: string, kind: PlaceKind): string =>
  `places.file.${fileId}.${kind}`;

/**
 * One item's row: under its file's group of that kind, or under the loose
 * group when no file brought it.
 *
 * The group's id with the item's own on the end, which is what makes a file's
 * every checkbox share the file's prefix — `isPlaceKeyOf` finds them all when
 * the file is closed — and what makes the leaf the tree stores visibility on
 * the item itself. Hiding is per item now; the group above it is derived, the
 * way every folder in layers.ts is.
 */
export const placeItemId = (
  file: PlaceFile | undefined,
  kind: PlaceKind,
  itemId: string,
): string => `${file ? placeKindId(file.id, kind) : MINE_LAYER[kind]}.${itemId}`;

/** The row of an item in the document, wherever the panel is filing it. */
export function placeItemNodeId(files: PlaceFile[], kind: PlaceKind, itemId: string): string {
  return placeItemId(fileByItem(files).get(itemId), kind, itemId);
}

const isPlaceKind = (value: string): value is PlaceKind =>
  PLACE_KINDS.some((entry) => entry.kind === value);

/**
 * The item behind a row id, or null for a row that is not an item's — a
 * heading, a file, a group.
 *
 * Read back out of the id rather than kept in a side table so a row can be
 * answered for from its id alone, which is all a click hands over. The kind
 * sits at a fixed place — third segment under My Places, fourth under a file,
 * since a file's id is a uuid with no dots in it — and whatever follows the
 * kind is the item's id, dots and all.
 */
export function placeItemOfNode(nodeId: string): { kind: PlaceKind; id: string } | null {
  const parts = nodeId.split(".");
  if (parts[0] !== "places") return null;
  const at = parts[1] === "mine" ? 2 : parts[1] === "file" ? 3 : -1;
  if (at < 0 || parts.length < at + 2) return null;
  const kind = parts[at];
  if (!isPlaceKind(kind)) return null;
  return { kind, id: parts.slice(at + 1).join(".") };
}

/**
 * The group behind a row id — one kind under a file, or one kind of loose
 * work — or null for any other row.
 *
 * The item parser's sibling: a group's id is an item's id with nothing after
 * the kind, so it is the same walk stopping one segment sooner.
 */
export function placeGroupOfNode(
  nodeId: string,
): { kind: PlaceKind; fileId: string | null } | null {
  const parts = nodeId.split(".");
  if (parts[0] !== "places") return null;
  const at = parts[1] === "mine" ? 2 : parts[1] === "file" ? 3 : -1;
  if (at < 0 || parts.length !== at + 1) return null;
  const kind = parts[at];
  if (!isPlaceKind(kind)) return null;
  return { kind, fileId: parts[1] === "file" ? parts[2] : null };
}

/** The file id back out of a row id, or "" when the row is not a file's. */
export function fileIdFromNode(nodeId: string): string {
  const rest = nodeId.startsWith("places.file.") ? nodeId.slice("places.file.".length) : "";
  // A group or item row carries a suffix; a file row does not.
  return rest.includes(".") ? rest.slice(0, rest.indexOf(".")) : rest;
}

/** Every checkbox belonging to one file — what closing it has to forget. */
export const isPlaceKeyOf = (fileId: string, key: string): boolean =>
  key === placeFileId(fileId) || key.startsWith(`${placeFileId(fileId)}.`);

// ── Grouping the document by file ────────────────────────────────────

/** Which file each item belongs to, by item id. Absent means loose. */
export function fileByItem(files: PlaceFile[]): Map<string, PlaceFile> {
  const owner = new Map<string, PlaceFile>();
  for (const file of files) {
    for (const id of file.items) owner.set(id, file);
  }
  return owner;
}

/**
 * Everything no file claims — the analyst's own loose work.
 *
 * Derived rather than stored, which is what stops the two from ever disagreeing:
 * an item is loose exactly when no file lists it, so closing a file's row makes
 * its items loose in the same breath, with nothing left over belonging to
 * nothing.
 */
export function looseItems<K extends PlaceKind>(
  doc: PlaceDoc,
  kind: K,
  files: PlaceFile[],
): PlaceDoc[K] {
  const claimed = new Set(files.flatMap((file) => file.items));
  return (doc[kind] as Identified[]).filter((item) => !claimed.has(item.id)) as PlaceDoc[K];
}

/** One file's items of a kind. */
export function fileItems<K extends PlaceKind>(
  doc: PlaceDoc,
  kind: K,
  file: PlaceFile,
): PlaceDoc[K] {
  const held = new Set(file.items);
  return (doc[kind] as Identified[]).filter((item) => held.has(item.id)) as PlaceDoc[K];
}

/** How many of each kind — only the kinds there are any of. */
function countsFor(pick: (kind: PlaceKind) => Identified[]) {
  return PLACE_KINDS.map(({ kind, one, many }) => {
    const n = pick(kind).length;
    return { kind, n, label: n === 1 ? one : many };
  }).filter(({ n }) => n > 0);
}

/** "8 pins, 1 area" — what a file brought, in words. */
export function describeFile(doc: PlaceDoc, file: PlaceFile): string {
  return countsFor((kind) => fileItems(doc, kind, file) as Identified[])
    .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
    .join(", ");
}

/** Nothing of this file is left on the map. */
export function isFileEmpty(doc: PlaceDoc, file: PlaceFile): boolean {
  return PLACE_KINDS.every(({ kind }) => fileItems(doc, kind, file).length === 0);
}

interface TreeIcons {
  folder: () => LayerNode["icon"];
  file: () => LayerNode["icon"];
  pins: () => LayerNode["icon"];
  polygons: () => LayerNode["icon"];
  paths: () => LayerNode["icon"];
  cameras: () => LayerNode["icon"];
  icons: () => LayerNode["icon"];
  routes: () => LayerNode["icon"];
}

/**
 * The document in the order Location details lists it.
 *
 * The pins as the cards read down the drawer — a route's pins together at the
 * route's place in the list, everything else in its numbered order — and the
 * routes in the order their cards come. Taken from panelOrder rather than
 * re-derived here, so the two panels cannot disagree about which pin stands
 * above which. The other four kinds have no cards to answer to and keep the
 * order they were made in.
 */
function inPanelOrder(doc: PlaceDoc): PlaceDoc {
  const entries = panelEntries(doc.pins, doc.routes);
  return {
    ...doc,
    pins: orderedPins(entries),
    routes: entries.flatMap((entry) => (entry.kind === "route" ? [entry.route] : [])),
  };
}

/**
 * What one item's row reads: the name Location details shows for it, and the
 * tooltip under it.
 *
 * A pin's name is its export name — "TMC-001", or whatever the client's file
 * called it — never the address it was dropped at, which is what its card
 * says too. The address is the tooltip while the two differ, the way the card
 * carries it as a "Source:" line.
 */
function describeItem(
  kind: PlaceKind,
  item: PlaceItem,
  pinName: ReadonlyMap<string, string>,
): { label: string; hint?: string } {
  switch (kind) {
    case "pins": {
      const pin = item as Pin;
      const label = pinName.get(pin.id) ?? pin.origName;
      return { label, hint: pin.origName !== label ? `Source: ${pin.origName}` : undefined };
    }
    case "routes": {
      const route = item as MapRoute;
      return { label: route.name, hint: `${route.beginning.label} to ${route.ending.label}` };
    }
    default:
      return { label: (item as MapPolygon | MapPath | MapCamera | MapIcon).name };
  }
}

/**
 * The panel's rows.
 *
 * Both headings are always drawn, empty or not, because they are the panel's
 * structure rather than its contents: somebody who has uploaded nothing still
 * needs to see *where* a file would land, and where to drag it to keep it.
 *
 * Every file row is draggable and both headings take a drop, so a file moves
 * either way — into My Places to keep it, back out to Temporary to stop.
 *
 * Under a heading or a file the contents are grouped by kind, and every item
 * is a row beneath its group: its kind's glyph, its current name, its own
 * checkbox, and pickable — see `LayerNode.selectable`. The groups start rolled
 * up (`collapsedByDefault`) and carry a count, so a file of three hundred pins
 * is one row saying so until it is opened. A kind with nothing in it gets no
 * group. A checkbox governing zero pins is a control with nothing on the other
 * end of it.
 *
 * The rows come in Location details' order, and a pin's row reads the name
 * its card does — see inPanelOrder and describeItem — so an analyst looking
 * from one panel to the other finds the same list.
 *
 * Every item, group and file can be renamed in place (`renamable`). A group
 * reads the name it was given, when it was given one: a file's groups from
 * the file, the loose groups under My Places from `looseFolderNames`, which
 * is the document's own — see `FolderNames`.
 */
export function placesTree(
  files: PlaceFile[],
  doc: PlaceDoc,
  icons: TreeIcons,
  looseFolderNames: FolderNames = {},
): LayerNode[] {
  const kindIcon = (kind: PlaceKind) => icons[kind]();
  // Over the document as it stands, not as it is reordered below: the names
  // are the ones Location details builds from the same array.
  const pinName = new Map(buildNames(doc.pins).map((name, index) => [doc.pins[index].id, name]));
  const ordered = inPanelOrder(doc);

  const itemRow = (owner: PlaceFile | undefined, kind: PlaceKind, item: PlaceItem): LayerNode => ({
    id: placeItemId(owner, kind, item.id),
    ...describeItem(kind, item, pinName),
    icon: kindIcon(kind),
    selectable: true,
    deletable: true,
    renamable: true,
  });

  /** One heading's or file's groups: a row per kind with the items beneath.
   *  A group can be picked and deleted like the items in it — deleting it is
   *  deleting all of them, after a word of confirmation (see App). */
  const groups = (owner: PlaceFile | undefined, pick: (kind: PlaceKind) => PlaceItem[]): LayerNode[] =>
    PLACE_KINDS.flatMap(({ kind, one, many }) => {
      const items = pick(kind);
      if (items.length === 0) return [];
      // The name it was given, else the kind's own — singular for a group of
      // one, so a row never says "1 pins".
      const given = (owner ? owner.folderNames : looseFolderNames)?.[kind];
      return [
        {
          id: owner ? placeKindId(owner.id, kind) : MINE_LAYER[kind],
          label: given ?? (items.length === 1 ? one : many),
          count: items.length,
          icon: kindIcon(kind),
          collapsedByDefault: true,
          selectable: true,
          deletable: true,
          renamable: true,
          hint:
            !owner && kind === "routes"
              ? "Uploaded routes — working drawings, never exported"
              : undefined,
          children: items.map((item) => itemRow(owner, kind, item)),
        },
      ];
    });

  const fileRow = (file: PlaceFile): LayerNode => {
    const summary = describeFile(doc, file);
    const children = groups(file, (kind) => fileItems(ordered, kind, file) as PlaceItem[]);
    return {
      id: placeFileId(file.id),
      label: file.name,
      count: children.reduce((n, group) => n + (group.count ?? 0), 0),
      icon: icons.file(),
      // Closed rather than deleted — Earth's word, and the × that says it.
      // Picked like any other row, so Delete on a picked file closes it too.
      removable: true,
      selectable: true,
      // The label only: the file on disk is never touched, and the export
      // scope picker, which lists files by this name, follows the new one.
      renamable: true,
      // Picked up and dropped on the other heading — Earth's own gesture, and
      // the only way a file crosses between them.
      draggable: true,
      hint: summary === "" ? `${file.name} — nothing left on the map` : `${file.name} — ${summary}`,
      children,
    };
  };

  const looseRows = groups(undefined, (kind) => looseItems(ordered, kind, files) as PlaceItem[]);

  const under = (home: PlaceHome) => files.filter((file) => file.home === home).map(fileRow);

  return [
    {
      id: PLACE_ROOT.mine,
      label: "My Places",
      icon: icons.folder(),
      hint: "What you keep — saved against your login, and back on the map next time you sign in. Drag a file here to keep it.",
      dropTarget: true,
      children: [...looseRows, ...under("mine")],
    },
    {
      id: PLACE_ROOT.temporary,
      label: "Temporary Places",
      icon: icons.folder(),
      hint: "Files you have opened but not kept. Still yours to edit and export — they simply will not be here next session.",
      dropTarget: true,
      children: under("temporary"),
    },
  ];
}

/**
 * Which items the panel is currently hiding, by client id.
 *
 * Visibility only. Nothing here deletes an item, renumbers one, or keeps one
 * out of an export: a hidden pin is still in the list, still counted, and still
 * written to the KMZ. It is a way of *looking* at the map, never a way of
 * editing it — which is what makes the panel safe to click about in.
 */
export function hiddenItemIds(
  files: PlaceFile[],
  doc: PlaceDoc,
  state: LayerState,
): Set<string> {
  const hidden = new Set<string>();
  const owner = fileByItem(files);
  for (const { kind } of PLACE_KINDS) {
    for (const item of doc[kind] as Identified[]) {
      // Each item answers for itself. A group's checkbox writes every row
      // beneath it (toggleLayer), so "hide this file's pins" still lands here,
      // one leaf at a time.
      if (!isLayerOn(state, placeItemId(owner.get(item.id), kind, item.id))) hidden.add(item.id);
    }
  }
  return hidden;
}

/** Move a file between the headings — the drag, applied. */
export function moveFileHome(
  files: PlaceFile[],
  fileId: string,
  home: PlaceHome,
): PlaceFile[] {
  let changed = false;
  const next = files.map((file) => {
    if (file.id !== fileId || file.home === home) return file;
    changed = true;
    return { ...file, home };
  });
  // The same array back when nothing moved, so a drop on the heading a file is
  // already under records no step and provokes no save.
  return changed ? next : files;
}

// ── Export scopes: Earth's "Save Place As" ───────────────────────────

/** One thing that can be exported: a heading, or a single file. */
export interface ExportScope {
  id: string;
  label: string;
  /** Roughly how much is in it, for the picker's second line. */
  summary: string;
}

/**
 * What can be exported, in the order the panel lists it.
 *
 * Earth's Save Place As acts on the selected node and everything beneath it, so
 * the things worth offering are exactly the nodes that have something beneath
 * them: each heading, and each file. A heading with nothing under it is left
 * out — an export of nothing is not a choice anybody wants to be offered.
 */
export function exportScopes(files: PlaceFile[], doc: PlaceDoc): ExportScope[] {
  const scopes: ExportScope[] = [];
  const describe = (contents: PlaceDoc) =>
    countsFor((kind) => contents[kind] as Identified[])
      .filter(({ kind }) => kind !== "routes")
      .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
      .join(", ");

  for (const root of [PLACE_ROOT.mine, PLACE_ROOT.temporary] as const) {
    const contents = scopeContents(root, files, doc);
    const summary = describe(contents);
    if (summary === "") continue;
    scopes.push({
      id: root,
      label: root === PLACE_ROOT.mine ? "My Places" : "Temporary Places",
      summary,
    });
    for (const file of files.filter((entry) => entry.home === (root === PLACE_ROOT.mine ? "mine" : "temporary"))) {
      const held = describe(scopeContents(placeFileId(file.id), files, doc));
      if (held === "") continue;
      scopes.push({ id: placeFileId(file.id), label: file.name, summary: held });
    }
  }
  return scopes;
}

/**
 * What one scope covers — the node, and everything beneath it.
 *
 * A heading takes its own loose rows and every file under it; a file takes what
 * it brought. Routes come along so callers can count them, but the export drops
 * them: they are working drawings for a pair of uploaded lists, and the ATR pin
 * standing at each one's middle is the part that is exported, arriving in
 * `pins` like any other.
 */
export function scopeContents(
  scopeId: string,
  files: PlaceFile[],
  doc: PlaceDoc,
): PlaceDoc {
  const take = (keep: (id: string) => boolean): PlaceDoc => ({
    pins: doc.pins.filter((item) => keep(item.id)),
    polygons: doc.polygons.filter((item) => keep(item.id)),
    paths: doc.paths.filter((item) => keep(item.id)),
    cameras: doc.cameras.filter((item) => keep(item.id)),
    icons: doc.icons.filter((item) => keep(item.id)),
    routes: doc.routes.filter((item) => keep(item.id)),
  });

  if (scopeId === PLACE_ROOT.mine || scopeId === PLACE_ROOT.temporary) {
    const home: PlaceHome = scopeId === PLACE_ROOT.mine ? "mine" : "temporary";
    const under = new Set(
      files.filter((file) => file.home === home).flatMap((file) => file.items),
    );
    const claimed = new Set(files.flatMap((file) => file.items));
    // My Places also carries the loose work — everything made here rather than
    // uploaded. Temporary Places has no loose work of its own: nothing is ever
    // created there, only opened into it.
    return home === "mine"
      ? take((id) => under.has(id) || !claimed.has(id))
      : take((id) => under.has(id));
  }

  const file = files.find((entry) => placeFileId(entry.id) === scopeId);
  if (!file) return EMPTY_PLACE_DOC;
  const held = new Set(file.items);
  return take((id) => held.has(id));
}

// ── Storage: Temporary Places, in this browser ───────────────────────

const PLACES_KEY = "mappingTool_places";

/**
 * Roughly how much of localStorage the cache may take.
 *
 * Browsers allow about 5 MB per origin and count UTF-16 code units, so a 4 M
 * character budget leaves headroom for the handful of small keys the rest of
 * the app keeps — one of which is the auth token, and an eviction that took
 * *that* out would sign the analyst out for the sake of an unopened file.
 */
const PLACES_BUDGET = 4_000_000;

const STORE_VERSION = 2;

/**
 * What this browser remembers of Temporary Places.
 *
 * The files *and* what they brought, because unlike My Places there is no
 * server row to restore the document from — the contents have nowhere else to
 * come back from.
 */
export interface TemporaryStore {
  files: PlaceFile[];
  contents: PlaceDoc;
  visibility: LayerState;
}

export const NO_TEMPORARY: TemporaryStore = {
  files: [],
  contents: EMPTY_PLACE_DOC,
  visibility: {},
};

interface StoredTemporary extends TemporaryStore {
  version: number;
}

/**
 * Temporary Places from last time.
 *
 * Every failure answers "nothing cached" rather than throwing. A corrupt entry,
 * a build whose shape has changed, a browser with storage switched off — none
 * of those are worth an app that will not start.
 *
 * Earth keeps nothing here at all, and asks on the way out whether you would
 * like it moved into My Places. A browser tab closed by a stray Ctrl+W has no
 * such moment to ask in, so this remembers rather than losing the work; My
 * Places is still what makes it permanent, and still what follows the person to
 * another machine.
 */
export function loadTemporary(): TemporaryStore {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PLACES_KEY);
  } catch {
    return NO_TEMPORARY; // storage disabled (private mode, policy)
  }
  if (!raw) return NO_TEMPORARY;
  try {
    const parsed = JSON.parse(raw) as StoredTemporary;
    if (parsed?.version !== STORE_VERSION || !Array.isArray(parsed.files)) return NO_TEMPORARY;
    const files = parsed.files.filter(isPlaceFile).map((file) => ({ ...file, home: "temporary" as const }));
    const contents = { ...EMPTY_PLACE_DOC, ...(parsed.contents ?? {}) };
    for (const { kind } of PLACE_KINDS) {
      if (!Array.isArray(contents[kind])) return NO_TEMPORARY;
    }
    return {
      files,
      contents,
      visibility: carryDownKindRows(
        parsed.visibility && typeof parsed.visibility === "object" ? parsed.visibility : {},
        files,
        contents,
      ),
    };
  } catch {
    return NO_TEMPORARY;
  }
}

/**
 * Visibility written by a build whose rows were one per kind.
 *
 * Before the tree listed every item, a file's pins were one row with one
 * checkbox, stored under the id that is now the *group* over those pins. A
 * group stores nothing — its leaves do — so left as it is the entry would mean
 * nothing, and a file somebody had switched off would spring back onto the map
 * at the next sign-in. Its answer is carried down instead: every item the row
 * governed takes the row's own setting, and the row's entry goes.
 *
 * The loose groups under My Places were per kind too, but what stood under
 * them comes back from the server rather than from here, so there is nothing
 * to carry their answer down to. Those entries are simply dropped rather than
 * left to sit in the cache for good.
 */
function carryDownKindRows(
  visibility: LayerState,
  files: PlaceFile[],
  contents: PlaceDoc,
): LayerState {
  const next: LayerState = { ...visibility };
  for (const file of files) {
    for (const { kind } of PLACE_KINDS) {
      const row = placeKindId(file.id, kind);
      if (!(row in next)) continue;
      const on = next[row];
      delete next[row];
      for (const item of fileItems(contents, kind, file) as Identified[]) {
        const leaf = placeItemId(file, kind, item.id);
        // A per-item answer already written wins over the row it sat under.
        if (!(leaf in next)) next[leaf] = on;
      }
    }
  }
  for (const { kind } of PLACE_KINDS) delete next[MINE_LAYER[kind]];
  return next;
}

/** A cache entry we can actually draw — anything else is dropped rather than
 *  trusted, since it reaches the map. */
function isPlaceFile(value: unknown): value is PlaceFile {
  if (!value || typeof value !== "object") return false;
  const file = value as PlaceFile;
  return (
    typeof file.id === "string" && typeof file.name === "string" && Array.isArray(file.items)
  );
}

/** What a save managed to keep. */
export interface SaveResult {
  cached: PlaceFile[];
  /** Files too large to keep, in the order they were opened. They stay on the
   *  map for this session; they will simply not be here next time. */
  dropped: PlaceFile[];
}

/**
 * Remember Temporary Places.
 *
 * Over budget, the *oldest* files are shed first: somebody who has just
 * uploaded a file is working with that file, and dropping the newest would mean
 * the one they are looking at right now is the one that fails to come back.
 *
 * A drop is never silent — the result names what could not be kept — because a
 * file that quietly failed to persist looks exactly like one closed on purpose,
 * a session later.
 */
export function saveTemporary(
  files: PlaceFile[],
  doc: PlaceDoc,
  visibility: LayerState,
): SaveResult {
  const dropped: PlaceFile[] = [];
  let cached = files.filter((file) => file.home === "temporary");

  for (;;) {
    const held = new Set(cached.flatMap((file) => file.items));
    const contents: PlaceDoc = {
      pins: doc.pins.filter((item) => held.has(item.id)),
      polygons: doc.polygons.filter((item) => held.has(item.id)),
      paths: doc.paths.filter((item) => held.has(item.id)),
      cameras: doc.cameras.filter((item) => held.has(item.id)),
      icons: doc.icons.filter((item) => held.has(item.id)),
      routes: doc.routes.filter((item) => held.has(item.id)),
    };
    const payload: StoredTemporary = {
      version: STORE_VERSION,
      files: cached,
      contents,
      visibility,
    };
    // Measuring the serialized form rather than guessing from item counts: a
    // path of two vertices and one of two thousand are both "a path", and only
    // the string knows the difference.
    const raw = JSON.stringify(payload);
    if (raw.length <= PLACES_BUDGET) {
      try {
        localStorage.setItem(PLACES_KEY, raw);
        return { cached, dropped };
      } catch {
        // Quota refused it anyway — another key grew, or the browser's limit is
        // lower than the budget assumes. Fall through and shed a file.
      }
    }
    if (cached.length === 0) {
      // Nothing left to shed and it still will not write. Leave whatever was
      // cached before rather than clearing it: a stale entry that still opens
      // is worth more than an empty one.
      return { cached: [], dropped: files.filter((file) => file.home === "temporary") };
    }
    // Appended, not prepended: shedding runs oldest-first, so pushing keeps the
    // casualties in the order they were opened — the order the panel lists them.
    dropped.push(cached[0]);
    cached = cached.slice(1);
  }
}

/** Forget Temporary Places — the last file kept or closed takes the record with
 *  it, rather than leaving an empty one behind. */
export function clearTemporary(): void {
  try {
    localStorage.removeItem(PLACES_KEY);
  } catch {
    /* storage disabled — there was nothing cached to clear */
  }
}
