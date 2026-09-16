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
 * Under each heading, each file and each folder the contents are grouped by
 * kind — Pins, Areas, Paths, Cameras, Icons, Routes — and every item is a row
 * of its own beneath its group, the way Earth's Places tree lists each
 * placemark under its folder. A row carries the item's kind and its current
 * name (the name Location details shows — a pin's export name, a route's
 * "Route 001"), a checkbox that hides that one item, and it can be picked: a
 * click on the name picks the item on the map and in Location details, and
 * "Go to" in its menu flies to it. The groups start rolled up, so a few
 * hundred pins are a row saying "Pins (300)" until somebody asks to see them.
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
 * the group is a folder *of* — the file or folder, for their groups, or the
 * document itself for the loose work under a heading — so it is saved
 * wherever that is saved, and comes back with it. See `FolderNames`.
 *
 * ## Folders of the analyst's own
 *
 * Earth lets you make folders — Add ▸ Folder — and nest them as deep as you
 * like, and so does this. A `PlaceFolder` is a row under a heading or under
 * another folder, in the order it was made: a new one joins the bottom of
 * whatever it was made in, the way a new file joins the bottom of its heading,
 * so files and folders under a heading interleave by when each arrived. Where
 * a new folder goes is Earth's rule too — inside the folder or heading that
 * is picked, or in the folder standing over a picked item — see
 * `folderPlacement`. A folder persists with the heading it sits under, like a
 * file: My Places' go to the server, Temporary Places' to this browser.
 *
 * ## Filing: where everything is, and moving it
 *
 * Every item, file and folder is in exactly one place — a `PlaceContainer`:
 * one of the two headings, a file, or a folder. A file holds the ids of the
 * items it brought; a folder holds the ids of the items filed in it, and the
 * files and folders inside it name it as their parent; a heading holds
 * whatever names it as home and sits in no folder. The loose work under My
 * Places is simply what nothing claims — a pin dropped on the map is nobody's
 * — while the loose work under Temporary Places, which only ever gets there by
 * being dragged onto the heading, is listed (`looseTemporary`), since nothing
 * else says which heading an unclaimed item is under. Everything that says
 * where a thing is filed is the `PlaceShelf`, the panel's own part of the
 * document.
 *
 * Dragging a row is Earth's gesture for moving it, and any row but the two
 * headings can be picked up: an item, a file, a folder with everything in it.
 * It can be dropped on a folder, a file (an item only — a file holds items,
 * not folders) or a heading, and it lands inside; see `canFileRow` for what is
 * refused and `fileRowInto` for the move. A row that crosses from one heading
 * to the other changes what keeps it — kept on the server, or only in this
 * browser — and nothing about the map: it is the same pin in a different place
 * in the tree.
 *
 * ## Export
 *
 * Earth's Save Place As exports *the selected node and everything beneath it* —
 * one file, one folder, one heading, or the whole of My Places. `exportScopes`
 * and `scopeContents` are that: the list of nodes worth exporting, and what
 * each one covers. See scopeContents.
 *
 * The tree, the checkbox arithmetic and the mixed state are all layers.ts's, so
 * a Places row and a Layers row are the same row obeying the same rules.
 */
import { ancestorsOf, isLayerOn } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import { buildNames } from "./naming";
import { orderedPins, panelEntries } from "./panelOrder";
import type { MapCamera, MapIcon, MapPath, MapPolygon, MapRoute, Pin } from "./types";

/** Which heading a thing sits under — and so whether it is kept. */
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
  /** Client ids of the document items this file brought — or were filed into
   *  it since, by a drag. */
  items: string[];
  /** What the analyst has renamed this file's groups to. Absent, or absent
   *  for a kind, means the group reads its default — "Pins", "Areas". */
  folderNames?: FolderNames;
  /** The folder it has been dragged into, or none — absent or null — for a
   *  file at the top of its heading, which is where every file starts. */
  parentId?: string | null;
}

/** The six kinds a row can count. */
export type PlaceKind = keyof PlaceDoc;

/**
 * The names given to the groups under one heading, file or folder, by the
 * kind each group holds — "Pins" renamed to "Study points".
 *
 * Keyed by kind rather than by row id because the group *is* the kind: there
 * is exactly one Pins group under a file and one under My Places, and it is
 * the same group however many pins come and go beneath it. An entry missing
 * is a group still wearing its default name; there is no entry for a group
 * that has never been renamed, so the empty object is the ordinary case.
 */
export type FolderNames = Partial<Record<PlaceKind, string>>;

/**
 * A folder the analyst made — Earth's Add ▸ Folder.
 *
 * A flat list rather than a tree, like the files: each folder names the one
 * it sits in, or none for a folder at the top of its heading. A flat list is
 * what the document can snapshot cheaply for undo, and what the server and
 * the browser cache can hold without a second shape; the tree is drawn from
 * it (see placesTree).
 */
export interface PlaceFolder {
  id: string;
  name: string;
  /** Which heading it is under — and so where it is kept. A folder inside
   *  another is under the same heading as its parent. */
  home: PlaceHome;
  /** The folder it sits in, or null at the top of its heading. */
  parentId: string | null;
  /** When it was made. Files and folders under a heading interleave by this,
   *  so a new one joins the bottom rather than displacing what is above it. */
  createdAt: number;
  /** Client ids of the items filed in it — dragged in from wherever they
   *  were. A folder over the document, exactly as a file is. */
  items: string[];
  /** What its groups have been renamed to, as a file's. */
  folderNames?: FolderNames;
}

/** What a folder is called until somebody names it — Earth's own words. */
export const NEW_FOLDER_NAME = "Untitled Folder";

/**
 * Somewhere a row can be filed: one of the two headings, a file, or a folder.
 *
 * The one idea behind grouping, dropping and moving. Every item is in exactly
 * one of these (`itemContainer`); a drop lands on one (`containerOfRow`); a
 * heading's contents are whatever names it as home and sits in no folder.
 */
export type PlaceContainer =
  | { type: "heading"; home: PlaceHome }
  | { type: "file"; id: string }
  | { type: "folder"; id: string };

const HEADING: Record<PlaceHome, PlaceContainer> = {
  mine: { type: "heading", home: "mine" },
  temporary: { type: "heading", home: "temporary" },
};

export const sameContainer = (a: PlaceContainer, b: PlaceContainer): boolean =>
  a.type === "heading"
    ? b.type === "heading" && a.home === b.home
    : b.type === a.type && a.id === b.id;

/**
 * Everything that says where a thing is filed — the panel's own part of the
 * document, beside the items themselves.
 *
 * The map document carries these fields, so it can be handed over as the
 * shelf directly; the type is what lets the panel's arithmetic name exactly
 * the part of the document it reads.
 */
export interface PlaceShelf {
  files: PlaceFile[];
  folders: PlaceFolder[];
  /** Items filed at the top of Temporary Places, in no file and no folder.
   *  Under My Places, loose means claimed by nothing; Temporary Places has no
   *  loose work of its own until something is dragged onto its heading, and
   *  this is what was. */
  looseTemporary: string[];
  /** What the loose groups under My Places have been renamed to. */
  folderNames: FolderNames;
  /** The same for the loose groups under Temporary Places. Kept apart because
   *  the two are kept apart: the one goes to the server, the other stays in
   *  this browser with everything else under that heading. */
  temporaryFolderNames: FolderNames;
}

export const EMPTY_SHELF: PlaceShelf = {
  files: [],
  folders: [],
  looseTemporary: [],
  folderNames: {},
  temporaryFolderNames: {},
};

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
 * A fresh id for an uploaded file or a folder.
 *
 * Its own, not the file's name: uploading the same KMZ twice is two rows, and
 * two rows sharing an id would share their checkboxes as well.
 */
export const newPlaceId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `place-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// ── Row ids ──────────────────────────────────────────────────────────
//
//   places.mine[.<kind>[.<item id>]]          the heading, its groups, their items
//   places.temporary[.<kind>[.<item id>]]
//   places.file.<file id>[.<kind>[.<item id>]]
//   places.folder.<folder id>[.<kind>[.<item id>]]
//
// The kind is what splits the id: everything between the prefix and the first
// segment that names a kind is the container's id, and everything after the
// kind is the item's — either may carry dots of its own. A file's or folder's
// id is a uuid in practice, but nothing here depends on it. An item's row id
// carries the container it is filed in, which is what makes every checkbox
// under a file share the file's prefix (`isPlaceKeyOf`) — and what makes an
// item's row a different row once it has been moved.

/** A file's own row id. */
export const placeFileId = (fileId: string): string => `places.file.${fileId}`;

/** A folder's own row id. */
export const placeFolderId = (folderId: string): string => `places.folder.${folderId}`;

/** A container's own row: a heading, a file or a folder. */
export const containerRowId = (container: PlaceContainer): string =>
  container.type === "heading"
    ? PLACE_ROOT[container.home]
    : container.type === "file"
      ? placeFileId(container.id)
      : placeFolderId(container.id);

/** One kind's group within a container — `MINE_LAYER` for My Places' own. */
export const placeKindId = (container: PlaceContainer, kind: PlaceKind): string =>
  `${containerRowId(container)}.${kind}`;

/**
 * One item's row: under its container's group of that kind.
 *
 * The group's id with the item's own on the end, which is what makes the leaf
 * the tree stores visibility on the item itself. Hiding is per item; the group
 * above it is derived, the way every folder in layers.ts is.
 */
export const placeItemId = (container: PlaceContainer, kind: PlaceKind, itemId: string): string =>
  `${placeKindId(container, kind)}.${itemId}`;

/** The row of an item in the document, wherever the panel is filing it. */
export function placeItemNodeId(shelf: PlaceShelf, kind: PlaceKind, itemId: string): string {
  return placeItemId(itemContainer(shelf, itemId), kind, itemId);
}

const isPlaceKind = (value: string): value is PlaceKind =>
  PLACE_KINDS.some((entry) => entry.kind === value);

/** What a row id stands for, read back out of the id. */
export type ParsedNode =
  | { type: "heading"; home: PlaceHome }
  | { type: "file"; id: string }
  | { type: "folder"; id: string }
  | { type: "group"; kind: PlaceKind; owner: PlaceContainer }
  | { type: "item"; kind: PlaceKind; id: string; owner: PlaceContainer };

/**
 * Read a row id back into what it names — a heading, a file, a folder, one of
 * their groups, or an item under one of those.
 *
 * Read back out of the id rather than kept in a side table so a row can be
 * answered for from its id alone, which is all a click hands over.
 */
export function parseNode(nodeId: string): ParsedNode | null {
  const parts = nodeId.split(".");
  if (parts[0] !== "places") return null;
  // Where the kind sits, if one does — the boundary between the container's
  // id and the item's.
  const rest = parts.slice(2);
  const at = rest.findIndex(isPlaceKind);
  const containerId = (at < 0 ? rest : rest.slice(0, at)).join(".");
  let owner: PlaceContainer;
  if (parts[1] === "mine" || parts[1] === "temporary") {
    if (containerId !== "") return null;
    owner = HEADING[parts[1]];
  } else if ((parts[1] === "file" || parts[1] === "folder") && containerId !== "") {
    owner = { type: parts[1], id: containerId };
  } else {
    return null;
  }
  if (at < 0) return owner;
  const kind = rest[at] as PlaceKind;
  const after = rest.slice(at + 1);
  if (after.length === 0) return { type: "group", kind, owner };
  return { type: "item", kind, id: after.join("."), owner };
}

/** The item behind a row id, or null for a row that is not an item's. */
export function placeItemOfNode(nodeId: string): { kind: PlaceKind; id: string } | null {
  const node = parseNode(nodeId);
  return node?.type === "item" ? { kind: node.kind, id: node.id } : null;
}

/** The group behind a row id — one kind, under whatever it is under — or
 *  null for any other row. */
export function placeGroupOfNode(
  nodeId: string,
): { kind: PlaceKind; owner: PlaceContainer } | null {
  const node = parseNode(nodeId);
  return node?.type === "group" ? { kind: node.kind, owner: node.owner } : null;
}

/** The folder behind a folder's own row id, or null for any other row. */
export function placeFolderOfNode(nodeId: string): string | null {
  const node = parseNode(nodeId);
  return node?.type === "folder" ? node.id : null;
}

/** The file id back out of a row id — the file's own row, one of its groups
 *  or one of its items — or "" when the row is not a file's. */
export function fileIdFromNode(nodeId: string): string {
  const node = parseNode(nodeId);
  if (!node) return "";
  if (node.type === "file") return node.id;
  if ((node.type === "group" || node.type === "item") && node.owner.type === "file") {
    return node.owner.id;
  }
  return "";
}

/**
 * The container a row *is*: a heading, a file or a folder, by its own row.
 * Null for a group or an item, which are things filed rather than places to
 * file them — and so for a drop, which lands on containers only.
 */
export function containerOfRow(nodeId: string): PlaceContainer | null {
  const node = parseNode(nodeId);
  if (!node || node.type === "group" || node.type === "item") return null;
  return node;
}

/** Every checkbox belonging to one file — what closing it has to forget. */
export const isPlaceKeyOf = (fileId: string, key: string): boolean =>
  key === placeFileId(fileId) || key.startsWith(`${placeFileId(fileId)}.`);

/** Every checkbox belonging to one folder's own rows — not the files or
 *  folders inside it, which have keys of their own. */
export const isFolderKeyOf = (folderId: string, key: string): boolean =>
  key === placeFolderId(folderId) || key.startsWith(`${placeFolderId(folderId)}.`);

// ── Where everything is ──────────────────────────────────────────────

/**
 * Which container each item is filed in, by item id.
 *
 * Files first, then folders, then the loose work under Temporary Places; an
 * item in none of those is loose under My Places and has no entry. Derived
 * rather than stored, which is what stops the two from ever disagreeing: an
 * item is loose exactly when nothing lists it, so closing a file's row makes
 * its items loose in the same breath, with nothing left over belonging to
 * nothing.
 */
export function itemOwners(shelf: PlaceShelf): Map<string, PlaceContainer> {
  const owner = new Map<string, PlaceContainer>();
  for (const file of shelf.files) {
    for (const id of file.items) owner.set(id, { type: "file", id: file.id });
  }
  for (const folder of shelf.folders) {
    for (const id of folder.items) owner.set(id, { type: "folder", id: folder.id });
  }
  for (const id of shelf.looseTemporary) owner.set(id, HEADING.temporary);
  return owner;
}

/** Where one item is filed. */
export function itemContainer(shelf: PlaceShelf, itemId: string): PlaceContainer {
  return itemOwners(shelf).get(itemId) ?? HEADING.mine;
}

/**
 * Which heading a container is under — and so what keeps its contents. A
 * file or folder the shelf no longer has reads as My Places, the heading
 * whose loose work is whatever nothing claims.
 */
export function containerHome(shelf: PlaceShelf, container: PlaceContainer): PlaceHome {
  if (container.type === "heading") return container.home;
  if (container.type === "file") {
    return shelf.files.find((file) => file.id === container.id)?.home ?? "mine";
  }
  return shelf.folders.find((folder) => folder.id === container.id)?.home ?? "mine";
}

/** Which heading an item is under. */
export const itemHome = (shelf: PlaceShelf, itemId: string): PlaceHome =>
  containerHome(shelf, itemContainer(shelf, itemId));

/** Which heading any row is under — a heading's own is itself. Null for a
 *  row the shelf does not know. */
export function rowHome(shelf: PlaceShelf, nodeId: string): PlaceHome | null {
  const node = parseNode(nodeId);
  if (!node) return null;
  switch (node.type) {
    case "heading":
      return node.home;
    case "file":
      return shelf.files.find((file) => file.id === node.id)?.home ?? null;
    case "folder":
      return shelf.folders.find((folder) => folder.id === node.id)?.home ?? null;
    case "group":
      return containerHome(shelf, node.owner);
    case "item":
      return itemHome(shelf, node.id);
  }
}

/** One container's items of a kind — the heading's loose work, a file's, a
 *  folder's own (not its folders'). */
export function containerItems<K extends PlaceKind>(
  doc: PlaceDoc,
  kind: K,
  shelf: PlaceShelf,
  container: PlaceContainer,
): PlaceDoc[K] {
  const owner = itemOwners(shelf);
  return (doc[kind] as Identified[]).filter((item) =>
    sameContainer(owner.get(item.id) ?? HEADING.mine, container),
  ) as PlaceDoc[K];
}

/** A heading's loose work of a kind — under My Places, everything nothing
 *  claims; under Temporary Places, what was dragged onto the heading. */
export function looseItems<K extends PlaceKind>(
  doc: PlaceDoc,
  kind: K,
  shelf: PlaceShelf,
  home: PlaceHome = "mine",
): PlaceDoc[K] {
  return containerItems(doc, kind, shelf, HEADING[home]);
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

/** "8 pins, 1 area" — what a document holds, in words. */
export function describeContents(contents: PlaceDoc): string {
  return countsFor((kind) => contents[kind] as Identified[])
    .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
    .join(", ");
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

/**
 * The files and folders directly inside a container, oldest first across
 * both, so whatever was made or opened last is the row at the bottom. A file
 * holds items only, so a file container has none. A file or folder whose
 * parent folder is no longer there sits at the top of its heading rather than
 * vanishing with it.
 */
export function entriesUnder(
  shelf: PlaceShelf,
  container: PlaceContainer,
): ({ type: "file"; file: PlaceFile } | { type: "folder"; folder: PlaceFolder })[] {
  if (container.type === "file") return [];
  const known = new Set(shelf.folders.map((folder) => folder.id));
  const parentOf = (parentId: string | null | undefined) =>
    parentId && known.has(parentId) ? parentId : null;
  const inside = (home: PlaceHome, parentId: string | null | undefined) =>
    container.type === "heading"
      ? home === container.home && parentOf(parentId) === null
      : parentOf(parentId) === container.id;
  return [
    ...shelf.files
      .filter((file) => inside(file.home, file.parentId))
      .map((file) => ({ type: "file" as const, file, at: file.openedAt })),
    ...shelf.folders
      .filter((folder) => inside(folder.home, folder.parentId))
      .map((folder) => ({ type: "folder" as const, folder, at: folder.createdAt })),
  ]
    .sort((a, b) => a.at - b.at)
    .map(({ at: _at, ...entry }) => entry);
}

// ── The tree ─────────────────────────────────────────────────────────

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

/** What a container's groups have been renamed to. */
function folderNamesOf(shelf: PlaceShelf, container: PlaceContainer): FolderNames | undefined {
  if (container.type === "heading") {
    return container.home === "mine" ? shelf.folderNames : shelf.temporaryFolderNames;
  }
  if (container.type === "file") {
    return shelf.files.find((file) => file.id === container.id)?.folderNames;
  }
  return shelf.folders.find((folder) => folder.id === container.id)?.folderNames;
}

/**
 * The panel's rows.
 *
 * Both headings are always drawn, empty or not, because they are the panel's
 * structure rather than its contents: somebody who has uploaded nothing still
 * needs to see *where* a file would land, and where to drag it to keep it.
 *
 * Every item, file and folder is draggable, and every folder, file and
 * heading takes a drop — see `canFileRow` for which drops are refused, which
 * is the caller's to ask. So a file moves either way between the headings —
 * into My Places to keep it, back out to Temporary to stop — and everything
 * else moves the same way, into folders and out again.
 *
 * Under a heading, a file or a folder the contents are grouped by kind, and
 * every item is a row beneath its group: its kind's glyph, its current name,
 * its own checkbox, and pickable — see `LayerNode.selectable`. The groups
 * start rolled up (`collapsedByDefault`) and carry a count, so a file of
 * three hundred pins is one row saying so until it is opened. A kind with
 * nothing in it gets no group. A checkbox governing zero pins is a control
 * with nothing on the other end of it.
 *
 * The rows come in Location details' order, and a pin's row reads the name
 * its card does — see inPanelOrder and describeItem — so an analyst looking
 * from one panel to the other finds the same list.
 *
 * Every item, group, file and folder can be renamed in place (`renamable`). A
 * group reads the name it was given, when it was given one, from whatever it
 * is a group of — see `FolderNames`.
 *
 * The analyst's own folders sit under their heading among the files, the two
 * interleaved by when each arrived, and a folder's contents sit under it the
 * same way — its groups, then its files and folders, as deep as they go. A
 * folder with nothing in it is a leaf as far as the checkboxes are concerned,
 * and grows its triangle the moment it holds something. The headings
 * themselves can be picked, since a picked heading is where a new folder goes
 * — Earth's rule, see `folderPlacement` — and their checkboxes still switch
 * the whole branch.
 */
export function placesTree(shelf: PlaceShelf, doc: PlaceDoc, icons: TreeIcons): LayerNode[] {
  const kindIcon = (kind: PlaceKind) => icons[kind]();
  // Over the document as it stands, not as it is reordered below: the names
  // are the ones Location details builds from the same array.
  const pinName = new Map(buildNames(doc.pins).map((name, index) => [doc.pins[index].id, name]));
  const ordered = inPanelOrder(doc);
  // Worked out once for the whole tree rather than once per group: a project
  // of a few hundred pins asks where each of them is a few dozen times.
  const owner = itemOwners(shelf);
  const itemsIn = (container: PlaceContainer, kind: PlaceKind): PlaceItem[] =>
    (ordered[kind] as Identified[]).filter((item) =>
      sameContainer(owner.get(item.id) ?? HEADING.mine, container),
    ) as PlaceItem[];

  const itemRow = (container: PlaceContainer, kind: PlaceKind, item: PlaceItem): LayerNode => ({
    id: placeItemId(container, kind, item.id),
    ...describeItem(kind, item, pinName),
    icon: kindIcon(kind),
    selectable: true,
    deletable: true,
    renamable: true,
    // Picked up and dropped into a folder, a file or a heading — the same pin,
    // filed somewhere else.
    draggable: true,
  });

  /** One container's groups: a row per kind with the items beneath. A group
   *  can be picked and deleted like the items in it — deleting it is deleting
   *  all of them, after a word of confirmation (see App). */
  const groups = (container: PlaceContainer): LayerNode[] => {
    const given = folderNamesOf(shelf, container);
    return PLACE_KINDS.flatMap(({ kind, one, many }) => {
      const items = itemsIn(container, kind);
      if (items.length === 0) return [];
      return [
        {
          id: placeKindId(container, kind),
          // The name it was given, else the kind's own — singular for a group
          // of one, so a row never says "1 pins".
          label: given?.[kind] ?? (items.length === 1 ? one : many),
          count: items.length,
          icon: kindIcon(kind),
          collapsedByDefault: true,
          selectable: true,
          deletable: true,
          renamable: true,
          hint:
            container.type === "heading" && kind === "routes"
              ? "Uploaded routes — working drawings, never exported"
              : undefined,
          children: items.map((item) => itemRow(container, kind, item)),
        },
      ];
    });
  };

  const fileRow = (file: PlaceFile): LayerNode => {
    const summary = describeFile(doc, file);
    const children = groups({ type: "file", id: file.id });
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
      // Picked up and dropped on a heading, into a folder, or out of one.
      draggable: true,
      // And an item dropped on it is filed into it, as if it had brought it.
      dropTarget: true,
      hint: summary === "" ? `${file.name} — nothing left on the map` : `${file.name} — ${summary}`,
      children,
    };
  };

  /** What sits inside a heading or a folder: its groups, then its files and
   *  folders in the order they arrived, each folder with its own inside it. */
  const contentsOf = (container: PlaceContainer): LayerNode[] => [
    ...groups(container),
    ...entriesUnder(shelf, container).map((entry) =>
      entry.type === "file" ? fileRow(entry.file) : folderRow(entry.folder),
    ),
  ];

  const folderRow = (folder: PlaceFolder): LayerNode => ({
    id: placeFolderId(folder.id),
    label: folder.name,
    icon: icons.folder(),
    selectable: true,
    deletable: true,
    renamable: true,
    draggable: true,
    dropTarget: true,
    children: contentsOf({ type: "folder", id: folder.id }),
  });

  return [
    {
      id: PLACE_ROOT.mine,
      label: "My Places",
      icon: icons.folder(),
      hint: "What you keep — saved against your login, and back on the map next time you sign in. Drag a row here to keep it.",
      dropTarget: true,
      selectable: true,
      children: contentsOf(HEADING.mine),
    },
    {
      id: PLACE_ROOT.temporary,
      label: "Temporary Places",
      icon: icons.folder(),
      hint: "Files you have opened but not kept. Still yours to edit and export — they simply will not be here next session.",
      dropTarget: true,
      selectable: true,
      children: contentsOf(HEADING.temporary),
    },
  ];
}

// ── Folders: where a new one goes, and what goes with one ────────────

/**
 * Where a new folder is made — Earth's rule, over this panel's rows.
 *
 * Inside the folder or heading that is picked; for a picked item, group or
 * file, inside whatever stands over it that could hold a folder, which is
 * what Earth does with a picked placemark (the new folder lands beside it,
 * in its folder). Nothing picked — or a row the tree no longer has — puts it
 * at the top of Temporary Places: the heading a new file lands in, and so the
 * one a new thing is expected to turn up under.
 */
export function folderPlacement(
  tree: LayerNode[],
  folders: PlaceFolder[],
  nodeId: string | null,
): { home: PlaceHome; parentId: string | null } {
  if (nodeId) {
    // The row itself first, then what stands over it, innermost first.
    const chain = [nodeId, ...ancestorsOf(tree, nodeId).map((node) => node.id).reverse()];
    for (const id of chain) {
      const folderId = placeFolderOfNode(id);
      const folder = folderId ? folders.find((entry) => entry.id === folderId) : undefined;
      if (folder) return { home: folder.home, parentId: folder.id };
      if (id === PLACE_ROOT.mine) return { home: "mine", parentId: null };
      if (id === PLACE_ROOT.temporary) return { home: "temporary", parentId: null };
    }
  }
  return { home: "temporary", parentId: null };
}

/** A folder and every folder beneath it, by id — what deleting it takes. */
export function folderWithDescendants(folders: PlaceFolder[], folderId: string): Set<string> {
  const going = new Set<string>([folderId]);
  // Children can only be listed after their parents once the list is walked
  // in order of nesting, and the list is in order of creation — so walk until
  // nothing new turns up rather than trusting either order.
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && going.has(folder.parentId) && !going.has(folder.id)) {
        going.add(folder.id);
        grew = true;
      }
    }
  }
  return going;
}

/**
 * Everything a folder holds, itself included: its folders as deep as they go,
 * the files inside any of them, and the items filed in any of those. What
 * deleting the folder takes, and what exporting it writes.
 */
export function folderContents(
  shelf: PlaceShelf,
  folderId: string,
): { folders: Set<string>; files: Set<string>; items: Set<string> } {
  const folders = folderWithDescendants(shelf.folders, folderId);
  const files = new Set(
    shelf.files.filter((file) => file.parentId && folders.has(file.parentId)).map((file) => file.id),
  );
  const items = new Set<string>();
  for (const folder of shelf.folders) {
    if (folders.has(folder.id)) folder.items.forEach((id) => items.add(id));
  }
  for (const file of shelf.files) {
    if (files.has(file.id)) file.items.forEach((id) => items.add(id));
  }
  return { folders, files, items };
}

// ── Moving a row ─────────────────────────────────────────────────────

/**
 * Whether a dragged row may be dropped on another — what lights a row up
 * under a drag, and what the drop is checked against.
 *
 * Anything can land on a heading or a folder, and an item can land on a file
 * — a file holds items, and one dragged in is filed with what the file
 * brought. A file or a folder cannot land on a file. A folder cannot land on
 * itself or on anything inside it, which would fold the tree in on itself.
 * The headings and the groups cannot be picked up at all, so they never
 * arrive here as the dragged row; a group or an item is never a target.
 *
 * A drop on the container a row is already in is allowed, and does nothing —
 * see fileRowInto — rather than refused: a row let go of where it was is not
 * a mistake worth a no-drop cursor.
 */
export function canFileRow(shelf: PlaceShelf, draggedId: string, targetId: string): boolean {
  const target = containerOfRow(targetId);
  const dragged = parseNode(draggedId);
  if (!target || !dragged) return false;
  switch (dragged.type) {
    case "item":
      return true;
    case "file":
      return target.type !== "file";
    case "folder":
      if (target.type === "file") return false;
      if (target.type === "folder") {
        return !folderWithDescendants(shelf.folders, dragged.id).has(target.id);
      }
      return true;
    default:
      return false;
  }
}

/** Every folder and file on the shelf as it is, with only `change` applied to
 *  the ones it returns something for — the same array back when it changed
 *  none of them. */
function mapChanged<T>(items: T[], change: (item: T) => T | null): T[] {
  let changed = false;
  const next = items.map((item) => {
    const replaced = change(item);
    if (replaced === null) return item;
    changed = true;
    return replaced;
  });
  return changed ? next : items;
}

/**
 * The drag, applied: the dragged row filed inside the target.
 *
 * An item leaves whatever listed it — a file, a folder, the loose work under
 * Temporary Places — and joins the target's list; landing on My Places is
 * joining nothing, since loose there is what nothing claims. A file or a
 * folder takes the target as its parent, and the target's heading as its
 * home; a folder's whole subtree changes home with it, since everything in
 * it is under the same heading by definition. Nothing about the items
 * themselves moves: not their position, their names, their numbers.
 *
 * Hands the very same shelf back when the row is already where it was
 * dropped, or when the drop is one `canFileRow` refuses — which is what tells
 * `commit` there is no step to record and the save effects that nothing
 * happened.
 */
export function fileRowInto(shelf: PlaceShelf, draggedId: string, targetId: string): PlaceShelf {
  if (!canFileRow(shelf, draggedId, targetId)) return shelf;
  const target = containerOfRow(targetId)!;
  const dragged = parseNode(draggedId)!;

  if (dragged.type === "item") {
    const id = dragged.id;
    if (sameContainer(itemContainer(shelf, id), target)) return shelf;
    const without = (ids: string[]) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids);
    const files = mapChanged(shelf.files, (file) => {
      const items = file.items;
      const kept = without(items);
      const joined = target.type === "file" && target.id === file.id ? [...kept, id] : kept;
      return joined === items ? null : { ...file, items: joined };
    });
    const folders = mapChanged(shelf.folders, (folder) => {
      const items = folder.items;
      const kept = without(items);
      const joined = target.type === "folder" && target.id === folder.id ? [...kept, id] : kept;
      return joined === items ? null : { ...folder, items: joined };
    });
    const loose = without(shelf.looseTemporary);
    const looseTemporary =
      target.type === "heading" && target.home === "temporary" ? [...loose, id] : loose;
    return { ...shelf, files, folders, looseTemporary };
  }

  const home = containerHome(shelf, target);
  const parentId = target.type === "folder" ? target.id : null;

  if (dragged.type === "file") {
    const files = mapChanged(shelf.files, (file) =>
      file.id === dragged.id && (file.home !== home || (file.parentId ?? null) !== parentId)
        ? { ...file, home, parentId }
        : null,
    );
    return files === shelf.files ? shelf : { ...shelf, files };
  }

  // A folder: it moves, and everything in it changes heading with it. (A
  // heading or a group never gets this far — canFileRow refused it above —
  // but the type does not know that.)
  if (dragged.type !== "folder") return shelf;
  const moving = shelf.folders.find((folder) => folder.id === dragged.id);
  if (!moving) return shelf;
  if (moving.home === home && moving.parentId === parentId) return shelf;
  const subtree = folderWithDescendants(shelf.folders, dragged.id);
  const folders = mapChanged(shelf.folders, (folder) => {
    if (folder.id === dragged.id) return { ...folder, home, parentId };
    return subtree.has(folder.id) && folder.home !== home ? { ...folder, home } : null;
  });
  const files = mapChanged(shelf.files, (file) =>
    file.parentId && subtree.has(file.parentId) && file.home !== home ? { ...file, home } : null,
  );
  return { ...shelf, folders, files };
}

/**
 * Which items the panel is currently hiding, by client id.
 *
 * Visibility only. Nothing here deletes an item, renumbers one, or keeps one
 * out of an export: a hidden pin is still in the list, still counted, and still
 * written to the KMZ. It is a way of *looking* at the map, never a way of
 * editing it — which is what makes the panel safe to click about in.
 */
export function hiddenItemIds(shelf: PlaceShelf, doc: PlaceDoc, state: LayerState): Set<string> {
  const hidden = new Set<string>();
  const owner = itemOwners(shelf);
  for (const { kind } of PLACE_KINDS) {
    for (const item of doc[kind] as Identified[]) {
      // Each item answers for itself. A group's checkbox writes every row
      // beneath it (toggleLayer), so "hide this file's pins" still lands here,
      // one leaf at a time.
      const row = placeItemId(owner.get(item.id) ?? HEADING.mine, kind, item.id);
      if (!isLayerOn(state, row)) hidden.add(item.id);
    }
  }
  return hidden;
}

// ── Export scopes: Earth's "Save Place As" ───────────────────────────

/** One thing that can be exported: a heading, a file or a folder. */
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
 * them: each heading, and each file and folder under it, in the order the
 * tree draws them. A node with nothing under it is left out — an export of
 * nothing is not a choice anybody wants to be offered.
 */
export function exportScopes(shelf: PlaceShelf, doc: PlaceDoc): ExportScope[] {
  const scopes: ExportScope[] = [];
  const describe = (contents: PlaceDoc) =>
    countsFor((kind) => contents[kind] as Identified[])
      .filter(({ kind }) => kind !== "routes")
      .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
      .join(", ");
  const offer = (id: string, label: string) => {
    const summary = describe(scopeContents(id, shelf, doc));
    if (summary !== "") scopes.push({ id, label, summary });
  };
  const walk = (container: PlaceContainer) => {
    for (const entry of entriesUnder(shelf, container)) {
      if (entry.type === "file") {
        offer(placeFileId(entry.file.id), entry.file.name);
      } else {
        offer(placeFolderId(entry.folder.id), entry.folder.name);
        walk({ type: "folder", id: entry.folder.id });
      }
    }
  };

  for (const home of ["mine", "temporary"] as const) {
    const before = scopes.length;
    offer(PLACE_ROOT[home], home === "mine" ? "My Places" : "Temporary Places");
    if (scopes.length === before) continue;
    walk(HEADING[home]);
  }
  return scopes;
}

/**
 * What one scope covers — the node, and everything beneath it.
 *
 * A heading takes everything under it, loose or filed, however deep; a file
 * takes what it holds; a folder takes what is filed in it, in its folders and
 * in the files inside any of them. Routes come along so callers can count
 * them, but the export drops them: they are working drawings for a pair of
 * uploaded lists, and the ATR pin standing at each one's middle is the part
 * that is exported, arriving in `pins` like any other.
 */
export function scopeContents(scopeId: string, shelf: PlaceShelf, doc: PlaceDoc): PlaceDoc {
  const take = (keep: (id: string) => boolean): PlaceDoc => ({
    pins: doc.pins.filter((item) => keep(item.id)),
    polygons: doc.polygons.filter((item) => keep(item.id)),
    paths: doc.paths.filter((item) => keep(item.id)),
    cameras: doc.cameras.filter((item) => keep(item.id)),
    icons: doc.icons.filter((item) => keep(item.id)),
    routes: doc.routes.filter((item) => keep(item.id)),
  });
  const scope = containerOfRow(scopeId);
  if (!scope) return EMPTY_PLACE_DOC;

  if (scope.type === "heading") {
    const owner = itemOwners(shelf);
    return take((id) => containerHome(shelf, owner.get(id) ?? HEADING.mine) === scope.home);
  }
  if (scope.type === "file") {
    const file = shelf.files.find((entry) => entry.id === scope.id);
    if (!file) return EMPTY_PLACE_DOC;
    const held = new Set(file.items);
    return take((id) => held.has(id));
  }
  if (!shelf.folders.some((folder) => folder.id === scope.id)) return EMPTY_PLACE_DOC;
  const { items } = folderContents(shelf, scope.id);
  return take((id) => items.has(id));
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
 * The files and folders *and* what they hold, because unlike My Places there
 * is no server row to restore the document from — the contents have nowhere
 * else to come back from. The loose work under the heading is in `contents`
 * too, and is told apart on the way back in as whatever no file or folder
 * claims: everything in here is under Temporary Places by definition.
 */
export interface TemporaryStore {
  files: PlaceFile[];
  contents: PlaceDoc;
  visibility: LayerState;
  /** The analyst's folders under Temporary Places, nesting and all. */
  folders: PlaceFolder[];
  /** The ids of the loose work — see PlaceShelf.looseTemporary. Derived on
   *  the way in, never written. */
  looseTemporary: string[];
  /** What the heading's own groups have been renamed to. */
  folderNames: FolderNames;
}

export const NO_TEMPORARY: TemporaryStore = {
  files: [],
  contents: EMPTY_PLACE_DOC,
  visibility: {},
  folders: [],
  looseTemporary: [],
  folderNames: {},
};

interface StoredTemporary extends Omit<TemporaryStore, "looseTemporary"> {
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
    // Absent from a cache written before there were folders: that is an empty
    // list, not a broken record. A folder written before folders held items
    // holds none.
    const folders = (Array.isArray(parsed.folders) ? parsed.folders : [])
      .filter(isPlaceFolder)
      .map((folder) => ({
        ...folder,
        home: "temporary" as const,
        items: Array.isArray(folder.items) ? folder.items : [],
      }));
    const claimed = new Set([
      ...files.flatMap((file) => file.items),
      ...folders.flatMap((folder) => folder.items),
    ]);
    const looseTemporary = PLACE_KINDS.flatMap(({ kind }) =>
      (contents[kind] as Identified[]).map((item) => item.id).filter((id) => !claimed.has(id)),
    );
    return {
      files,
      contents,
      visibility: carryDownKindRows(
        parsed.visibility && typeof parsed.visibility === "object" ? parsed.visibility : {},
        files,
        contents,
      ),
      folders,
      looseTemporary,
      folderNames:
        parsed.folderNames && typeof parsed.folderNames === "object" ? parsed.folderNames : {},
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
    const container: PlaceContainer = { type: "file", id: file.id };
    for (const { kind } of PLACE_KINDS) {
      const row = placeKindId(container, kind);
      if (!(row in next)) continue;
      const on = next[row];
      delete next[row];
      for (const item of fileItems(contents, kind, file) as Identified[]) {
        const leaf = placeItemId(container, kind, item.id);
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

/** A cached folder we can draw: named, and sitting in a folder or in none. */
function isPlaceFolder(value: unknown): value is PlaceFolder {
  if (!value || typeof value !== "object") return false;
  const folder = value as PlaceFolder;
  return (
    typeof folder.id === "string" &&
    typeof folder.name === "string" &&
    (folder.parentId === null || typeof folder.parentId === "string")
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
 *
 * The folders under the heading go in too, with what is filed in them and the
 * loose work under the heading, and none of that is ever shed: a folder is a
 * name and a parent, a pin a few hundred characters, and the budget is about
 * the paths of seventy thousand vertices that a file can hold.
 */
export function saveTemporary(shelf: PlaceShelf, doc: PlaceDoc, visibility: LayerState): SaveResult {
  const dropped: PlaceFile[] = [];
  let cached = shelf.files.filter((file) => file.home === "temporary");
  const kept = shelf.folders.filter((folder) => folder.home === "temporary");
  const always = new Set([...kept.flatMap((folder) => folder.items), ...shelf.looseTemporary]);

  for (;;) {
    const held = new Set([...always, ...cached.flatMap((file) => file.items)]);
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
      folders: kept,
      folderNames: shelf.temporaryFolderNames,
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
      return { cached: [], dropped: shelf.files.filter((file) => file.home === "temporary") };
    }
    // Appended, not prepended: shedding runs oldest-first, so pushing keeps the
    // casualties in the order they were opened — the order the panel lists them.
    dropped.push(cached[0]);
    cached = cached.slice(1);
  }
}

/** Whether there is anything under Temporary Places worth remembering. */
export const hasTemporary = (shelf: PlaceShelf): boolean =>
  shelf.files.some((file) => file.home === "temporary") ||
  shelf.folders.some((folder) => folder.home === "temporary") ||
  shelf.looseTemporary.length > 0;

/** Forget Temporary Places — the last row kept or closed takes the record with
 *  it, rather than leaving an empty one behind. */
export function clearTemporary(): void {
  try {
    localStorage.removeItem(PLACES_KEY);
  } catch {
    /* storage disabled — there was nothing cached to clear */
  }
}
