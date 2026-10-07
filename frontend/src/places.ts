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
 * ## Rows: the tree the file will have
 *
 * Under each heading, each file and each folder the rows are the export's
 * own arrangement of what is filed there — see arrangement.ts, which is the
 * export's rules ported — so what the analyst sees here is what the client
 * gets in Google Earth. Pins made here sit in TMC, ATR, DWY and OTHER folders
 * in that order; each pin row is followed, one level under it, by the rows the
 * export files with it — the area enclosing it, the camera carrying its
 * number, that camera's nearest path, one flat run in that order — from
 * wherever those were filed: an area drawn with nothing picked lands at the
 * top of Temporary Places, and still shows under the uploaded pin it
 * encloses inside the file's row, because that is where the export writes
 * it. Only what pairs with nothing stays where it was filed, and nothing
 * pairs across the two headings. An uploaded file's row holds the
 * folders the file arrived with, rebuilt as the export rebuilds them; and
 * what pairs with nothing goes to Polygons, Paths, Cameras and Icons folders
 * after the type folders. A route is listed too, under its container, but
 * faded and marked "not exported": it is a working drawing, and the ATR pin
 * standing at its middle is what the file gets, as an ordinary pin in ATR.
 * The arrangement is live — a camera renamed CAM-003 moves under pin 003 as
 * the name is typed — because the rows are derived from the document and
 * nothing else.
 *
 * A row carries the item's kind and its current name (the name Location
 * details shows — a pin's export name, a route's "Route 001"), a checkbox
 * that hides that one item, and it can be picked: a click on the name picks
 * the item on the map and in Location details, and "Go to" in its menu flies
 * to it. The folders start rolled up, so a few hundred pins are a row saying
 * "TMC (300)" until somebody asks to see them, and so does a pin with rows
 * filed under it (with a triangle rather than a count). Hiding a pin hides what is filed under it; hiding never
 * takes anything out of the file — an unticked row is written unticked, the
 * way Earth writes one.
 *
 * Every row but the two headings can be deleted — from its right-click menu,
 * or with Delete while it is picked. An item goes the way its card's remove
 * button takes it; a folder of the arrangement goes with everything in it,
 * after a word of confirmation; a file is *closed*, Earth's word for it, by
 * the same road its × takes. The rows only say what they are (`deletable`,
 * `removable`); what deleting does to the map is App's, and every one of
 * them is one undo step.
 *
 * Every item, file and analyst's folder can be renamed in place — from the
 * same menu, or with a double-click on the name. An item's name is the
 * item's own: a pin's export name, an area's, a route's, and renaming the
 * row renames the thing everywhere it is called that, the file included. A
 * file's name is the row's label and the folder the export writes it as; the
 * file on disk is never touched. The arrangement's own folders — TMC, a
 * client's "North Points", Polygons — read the names the file gives them and
 * cannot be renamed, since the file is what names them.
 *
 * ## Folders of the analyst's own
 *
 * Earth lets you make folders — Add ▸ Folder — and nest them as deep as you
 * like, and so does this. A `PlaceFolder` is a row under a heading or under
 * another folder, in the order it was made: a new one joins the bottom of
 * whatever it was made in, the way a new file joins the bottom of its heading,
 * so files and folders under a heading interleave by when each arrived. Where
 * a new folder goes is Earth's rule too — inside the folder, file or heading
 * that is picked, or in the one standing over a picked item — see
 * `folderPlacement`. A file can hold folders as well as items, the way an
 * opened KMZ in Earth can be given a folder of its own; it cannot hold another
 * file. One of the export's own folders inside a container — a file's ATR, a
 * client's "Points" — is not a row of the shelf, so a folder made in one sits
 * in that container and says which of its folders it was made in (`within`);
 * the panel draws it, and the export writes it, inside that folder. A folder
 * persists with the heading it sits under, like a file: My Places' go to the
 * server, Temporary Places' to this browser.
 *
 * ## Filing: where everything is, and moving it
 *
 * Every item, file and folder is in exactly one place — a `PlaceContainer`:
 * one of the two headings, a file, or a folder. A file holds the ids of the
 * items it brought, and the folders inside it name it as their parent; a
 * folder holds the ids of the items filed in it, and the files and folders
 * inside it name it as their parent; a heading holds
 * whatever names it as home and sits in no folder. The loose work under My
 * Places is simply what nothing claims, while the loose work under Temporary
 * Places is listed (`looseTemporary`), since nothing else says which heading
 * an unclaimed item is under. Everything that says where a thing is filed is
 * the `PlaceShelf`, the panel's own part of the document.
 *
 * ## Where new work lands
 *
 * Earth's rule, and this panel's: what you make goes into the folder you have
 * picked. A pin dropped, an area or path drawn, a camera or icon placed, a
 * measurement saved, a file uploaded — each is filed, the moment it is made,
 * inside the picked folder or file, or at the top of the picked heading; with
 * nothing picked it lands at the top of Temporary Places, exactly as Earth
 * Pro files a new placemark, and it is kept only once it is dragged onto My
 * Places. A picked item or arrangement folder sends new work to the file,
 * folder or heading it sits in. See `newItemDestination` for the rule and
 * `fileItemsInto` for the filing; the sidebar's line about an upload names
 * where it was filed (`describeDestination`), so nothing lands somewhere
 * unexpected. Made with something picked, or dragged anywhere, an item is
 * *placed*: the arrangement keeps it in its container instead of sending it
 * after a pin elsewhere (see arrangement.ts) — the analyst's own filing is
 * the one thing the rules never overrule.
 *
 * Dragging a row is Earth's gesture for moving it, and any row but the two
 * headings can be picked up: an item, a file, a folder with everything in it.
 * It can be dropped on a folder, a file (an item or a folder — a file never
 * holds another file) or a heading, and it lands inside; see `canFileRow` for
 * what is refused and `fileRowInto` for the move. A row that crosses from one
 * heading to the other changes what keeps it — kept on the server, or only in
 * this browser — and nothing about the map: it is the same pin in a different
 * place in the tree.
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
import { arrange } from "./arrangement";
import type { ArrangedFolderRole, ArrangedRow, Arrangement, ExportedKind } from "./arrangement";
import { ancestorsOf, findNode, isLayerOn } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import { STUDY_FOLDER_TYPES, buildNames, studyFolderNames } from "./naming";
import type { StudyFolderNames, StudyFolderType } from "./naming";
import { orderedPins, panelEntries } from "./panelOrder";
import { withLocationDetails } from "./locationDetails";
import { withAtrColor } from "./types";
import type { ArrangedFolderRef, MapCamera, MapIcon, MapPath, MapPolygon, MapRoute, Pin } from "./types";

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
  /** The folder it has been dragged into, or none — absent or null — for a
   *  file at the top of its heading, which is where every file starts. */
  parentId?: string | null;
}

/** The six kinds a row can be. */
export type PlaceKind = keyof PlaceDoc;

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
  /** The folder or file it sits in, or null at the top of its heading. */
  parentId: string | null;
  /** The folder of that parent's arrangement it was made inside — "New
   *  folder" on an ATR, a client's "Points", a trailing "Polygons" — or
   *  absent for directly in the parent. Those folders are the arrangement's,
   *  not rows of the shelf, so this is the one way to be in one: drawn and
   *  exported inside it while the parent's arrangement still makes it, and
   *  with the parent's own folders once it does not (its pins have gone). */
  within?: ArrangedFolderRef | null;
  /** When it was made. Files and folders under a heading interleave by this,
   *  so a new one joins the bottom rather than displacing what is above it. */
  createdAt: number;
  /** Client ids of the items filed in it — dragged in from wherever they
   *  were. A folder over the document, exactly as a file is. */
  items: string[];
}

/** What a folder is called until somebody names it — Earth's own words. */
export const NEW_FOLDER_NAME = "Untitled Folder";

/**
 * Whether two of the arrangement's folders are the same one: a trailing
 * folder by its name, any other by its path. A client's folder and a type
 * folder of the same path are one folder in the export (see arrangement.ts),
 * so the two roles are one place — which keeps a folder made inside the
 * app's "ATR" there once a client's file brings an "ATR" of its own.
 * Mirrors _arranged_spot in backend/app/kmz_builder.py.
 */
export const sameArrangedFolder = (a: ArrangedFolderRef, b: ArrangedFolderRef): boolean =>
  (a.role === "trailing") === (b.role === "trailing") &&
  a.path.length === b.path.length &&
  a.path.every((part, i) => part === b.path[i]);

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
   *  Under My Places, loose means claimed by nothing; under Temporary Places
   *  it has to be listed, and this is the list — what was dragged onto the
   *  heading, and what was made with nothing picked, which is where new work
   *  lands (see newItemDestination). */
  looseTemporary: string[];
  /** The analyst's own names for the TMC, ATR, DWY and OTHER folders. Here rather
   *  than on a folder row because those folders are not rows of the shelf at
   *  all — the arrangement makes one wherever a type's pins are filed — so the
   *  name belongs to the document, and every ATR folder in it reads the same.
   *  Absent, or empty for a type, is the folder the app names itself. */
  studyFolders?: StudyFolderNames;
}

export const EMPTY_SHELF: PlaceShelf = {
  files: [],
  folders: [],
  looseTemporary: [],
  studyFolders: {},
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
 * The per-kind rows an earlier build drew for My Places' loose work — "Pins",
 * "Areas" — one group per kind. The panel draws the export's own folders now
 * (TMC, ATR, Polygons…), so nothing is drawn under these ids; they are kept
 * because a browser's cache may still hold checkbox entries against them, and
 * `carryDownKindRows` has to know which entries those are to drop them. The
 * routes group alone is still a per-kind row, by the same id scheme.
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
//   places.mine[.<kind>[.<item id>]]          the heading, its routes group, their items
//   places.temporary[.<kind>[.<item id>]]
//   places.file.<file id>[.<kind>[.<item id>]]
//   places.folder.<folder id>[.<kind>[.<item id>]]
//   places.<container>.@<role>.<path>         one of the arrangement's folders
//
// The kind is what splits the id: everything between the prefix and the first
// segment that names a kind is the container's id, and everything after the
// kind is the item's — either may carry dots of its own. A file's or folder's
// id is a uuid in practice, but nothing here depends on it. An item's row id
// carries the container it is filed in — not the folder of the arrangement
// it happens to sit in, which the arrangement can change under it as the
// analyst works — which is what makes every checkbox under a file share the
// file's prefix (`isPlaceKeyOf`), keeps a pin's checkbox with the pin as it
// moves from TMC to ATR, and makes an item's row a different row once it has
// been dragged elsewhere. An arrangement folder's id names its role (type,
// client, trailing) and its path in the arrangement, with every dot in the
// path escaped so the id still splits cleanly.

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

/** One kind's group within a container — the routes group, the one kind
 *  the arrangement does not file, and (in `MINE_LAYER`) the per-kind rows
 *  older caches wrote their checkboxes against. */
export const placeKindId = (container: PlaceContainer, kind: PlaceKind): string =>
  `${containerRowId(container)}.${kind}`;

/** A segment of a row id that may carry dots of its own — a client's folder
 *  name — with the dots (and the escape itself) put out of the way. */
const escapeSegment = (part: string): string =>
  part.replace(/%/g, "%25").replace(/\./g, "%2E");
const unescapeSegment = (part: string): string =>
  part.replace(/%2E/g, ".").replace(/%25/g, "%");

/** A folder of the arrangement within a container: a type folder ("TMC"), a
 *  client's own from their upload ("Points/North Points"), or a trailing one
 *  ("Polygons"). See arrangement.ts for the roles. */
export const placeArrangementId = (
  container: PlaceContainer,
  role: ArrangedFolderRole,
  path: readonly string[],
): string => `${containerRowId(container)}.@${role}.${escapeSegment(path.join("/"))}`;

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
  | { type: "arrangement"; role: ArrangedFolderRole; path: string[]; owner: PlaceContainer }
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
  // Where the kind sits, if one does — or the arrangement marker, which is
  // looked for by the same scan — the boundary between the container's id
  // and the row's own.
  const rest = parts.slice(2);
  const at = rest.findIndex((part) => isPlaceKind(part) || part.startsWith("@"));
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
  if (rest[at].startsWith("@")) {
    const role = rest[at].slice(1);
    if (role !== "type" && role !== "client" && role !== "trailing") return null;
    const path = unescapeSegment(rest.slice(at + 1).join(".")).split("/");
    return { type: "arrangement", role, path, owner };
  }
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

/** Whether a row is one of the arrangement's folders or the routes group — a
 *  row that holds items without being anywhere they could be filed. */
export function isArrangedRow(nodeId: string): boolean {
  const node = parseNode(nodeId);
  return node?.type === "arrangement" || node?.type === "group";
}

/**
 * The study type behind a row id, for one of the app's own TMC, ATR, DWY and
 * OTHER folders — null for every other row, a client's folder of the same name
 * included.
 *
 * Read off the row's path rather than its label, which is the whole point of
 * keeping the path the type: a folder renamed "ATR (48 Hr Volume Class Speed)"
 * is still the row the ATR pins are filed in, and renaming it again has to
 * reach the same name.
 */
export function studyFolderOfNode(nodeId: string): StudyFolderType | null {
  const node = parseNode(nodeId);
  if (node?.type !== "arrangement" || node.role !== "type" || node.path.length !== 1) return null;
  const type = node.path[0] as StudyFolderType;
  return STUDY_FOLDER_TYPES.includes(type) ? type : null;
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
  if (!node || node.type === "group" || node.type === "item" || node.type === "arrangement") {
    return null;
  }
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
    case "arrangement":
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
 * holds folders but never another file, so a file container has only
 * folders. A file or folder whose parent is no longer there sits at the top
 * of its heading rather than vanishing with it.
 */
export function entriesUnder(
  shelf: PlaceShelf,
  container: PlaceContainer,
): ({ type: "file"; file: PlaceFile } | { type: "folder"; folder: PlaceFolder })[] {
  const folderIds = new Set(shelf.folders.map((folder) => folder.id));
  const fileIds = new Set(shelf.files.map((file) => file.id));
  // A file sits in a folder; a folder sits in a folder or a file.
  const fileParent = (parentId: string | null | undefined) =>
    parentId && folderIds.has(parentId) ? parentId : null;
  const folderParent = (parentId: string | null | undefined) =>
    parentId && (folderIds.has(parentId) || fileIds.has(parentId)) ? parentId : null;
  const inside = (home: PlaceHome, parent: string | null) =>
    container.type === "heading" ? home === container.home && parent === null : parent === container.id;
  return [
    ...shelf.files
      .filter((file) => inside(file.home, fileParent(file.parentId)))
      .map((file) => ({ type: "file" as const, file, at: file.openedAt })),
    ...shelf.folders
      .filter((folder) => inside(folder.home, folderParent(folder.parentId)))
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
 * above which; and the export sends its pins in this order too (see
 * exportOrder), so the file cannot disagree with either. The other four kinds
 * have no cards to answer to and keep the order they were made in.
 */
export function inPanelOrder(doc: PlaceDoc): PlaceDoc {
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

/** What the routes group and its rows say about themselves. */
const NOT_EXPORTED = "not exported";

/** A heading's exported items, in the order the panel lists them, and how
 *  the export arranges them. */
interface HeadingArrangement {
  items: Record<ExportedKind, PlaceItem[]>;
  arrangement: Arrangement;
}

/**
 * Everything under one heading, arranged as the file arranges it.
 *
 * Over the heading rather than the whole map: My Places and Temporary Places
 * are two documents — what is kept and what is not — and an area under
 * Temporary Places drawn round a kept pin would otherwise be drawn under the
 * pin as though it were kept too. Within a heading the pairing reaches
 * everywhere, so an area at the top of Temporary Places follows the uploaded
 * pin it encloses into the file's row.
 */
function arrangeHeading(
  shelf: PlaceShelf,
  doc: PlaceDoc,
  home: PlaceHome,
  ordered: PlaceDoc = inPanelOrder(doc),
): HeadingArrangement {
  const owner = itemOwners(shelf);
  const containerOf = (id: string): PlaceContainer => owner.get(id) ?? HEADING.mine;
  const under = <K extends ExportedKind>(kind: K): PlaceDoc[K] =>
    (ordered[kind] as Identified[]).filter(
      (item) => containerHome(shelf, containerOf(item.id)) === home,
    ) as PlaceDoc[K];
  const pinName = new Map(buildNames(doc.pins).map((name, index) => [doc.pins[index].id, name]));
  const items = {
    pins: under("pins"),
    polygons: under("polygons"),
    paths: under("paths"),
    cameras: under("cameras"),
    icons: under("icons"),
  };
  return {
    items,
    arrangement: arrange({
      ...items,
      names: items.pins.map((pin) => pinName.get(pin.id) ?? pin.origName),
      containerOf: (id) => containerRowId(containerOf(id)),
      // From the whole document, not this heading's share of it: the ATR
      // folder's name says what the document's counters have in common, and
      // it is the same name under both headings for the same reason the pin
      // numbers are one run across the map.
      studyFolders: studyFolderNames(doc.pins, shelf.studyFolders),
    }),
  };
}

/**
 * The pin an item is written under, if it is written under one — its study
 * area's pin, the pin an area encloses, the pin a camera carries the number
 * of, the pin it was dropped on in this panel — by the rules the panel draws
 * and the export writes (see arrangement.ts). Undefined for an item that pairs
 * with no pin, and for a path, which follows a camera rather than a pin.
 *
 * Over the item's own heading, as the panel arranges it: My Places and
 * Temporary Places are two documents, and nothing pairs across them.
 */
export function pinOver<S extends PlaceShelf & PlaceDoc>(doc: S, itemId: string): Pin | undefined {
  const { follows } = arrangeHeading(doc, doc, itemHome(doc, itemId)).arrangement;
  const pinId = follows.get(itemId);
  return pinId === undefined ? undefined : doc.pins.find((pin) => pin.id === pinId);
}

/** How many item rows a branch holds, at any depth — the number a folder's
 *  label carries, so a rolled-up row still says how much is under it. */
const itemRowCount = (nodes: LayerNode[]): number =>
  nodes.reduce(
    (n, node) => n + (placeItemOfNode(node.id) ? 1 : 0) + itemRowCount(node.children ?? []),
    0,
  );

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
 * Under a heading, a file or a folder the rows are the export's arrangement
 * of what is filed there — see arrangement.ts — the container's own
 * arranged rows first, then the files and folders inside it in the order
 * they arrived, then its routes: a rolled-up group, faded and marked "not
 * exported". Every item is a row with its kind's glyph, its current name,
 * its own checkbox, and pickable — see `LayerNode.selectable`. A pin with
 * rows filed under it is a row that opens (`selfLeaf`), rolled up to start
 * like the folders, with a count saying how much is under it. The rows come
 * in Location details' order (see inPanelOrder), so an analyst looking from
 * one panel to the other finds the same list — and the same order the file
 * is written in.
 *
 * Every item, file and analyst's folder can be renamed in place
 * (`renamable`), and so can the four study folders — TMC, ATR, DWY and OTHER —
 * whose names are the analyst's to choose and are carried into the file (see
 * naming.studyFolderName). The rest of the arrangement's folders cannot: a
 * client's own is named by their file, and a trailing one by what it holds.
 * The headings themselves can be picked, since a picked heading is
 * where a new folder goes — Earth's rule, see `folderPlacement` — and their
 * checkboxes still switch the whole branch.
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
  const itemsIn = <K extends PlaceKind>(container: PlaceContainer, kind: K): PlaceDoc[K] =>
    (ordered[kind] as Identified[]).filter((item) =>
      sameContainer(owner.get(item.id) ?? HEADING.mine, container),
    ) as PlaceDoc[K];
  // Each heading arranged once, over everything under it: what pairs with a
  // pin is drawn under that pin wherever either was filed, and the two
  // headings are two documents — what is kept and what is not — so nothing
  // pairs across them. See arrangement.ts.
  const arranged = new Map(
    (["mine", "temporary"] as const).map((home) => [home, arrangeHeading(shelf, doc, home, ordered)]),
  );

  const itemRow = (
    container: PlaceContainer,
    kind: PlaceKind,
    item: PlaceItem,
    children: LayerNode[] = [],
  ): LayerNode => ({
    id: placeItemId(container, kind, item.id),
    ...describeItem(kind, item, pinName),
    icon: kindIcon(kind),
    selectable: true,
    deletable: true,
    renamable: true,
    // Picked up and dropped into a folder, a file or a heading — the same pin,
    // filed somewhere else.
    draggable: true,
    ...(kind === "pins" ? { dropTarget: true } : {}),
    ...(kind === "routes" ? { muted: true } : { exportable: true }),
    // The rows the export files under this one, one level down — see
    // arrangement.ts. The row keeps a checkbox of its own beside theirs, and
    // its triangle says there is something under it; no count, since "(1)"
    // after every pin that has its study square would be noise.
    ...(children.length > 0 ? { children, selfLeaf: true, collapsedByDefault: true } : {}),
  });

  /** One container's exported rows, arranged as the file arranges them —
   *  its own pins with whatever paired with them, from wherever that was
   *  filed, and the leftovers filed in it — with the analyst's folders made
   *  inside any of its folders (`madeIn`) after what that folder holds, as
   *  the file writes them. */
  const arrangedRows = (
    container: PlaceContainer,
    madeIn: (folder: ArrangedFolderRef) => LayerNode[],
  ): LayerNode[] => {
    const { items, arrangement } = arranged.get(containerHome(shelf, container))!;
    const toNode = (row: ArrangedRow): LayerNode => {
      if (row.type === "item") {
        const item = items[row.kind][row.index];
        // Under its own container's id, not this one's: an area drawn round a
        // pin inside a file is still filed where it was, and its checkbox
        // and its pick go by that.
        return itemRow(owner.get(item.id) ?? HEADING.mine, row.kind, item, row.children.map(toNode));
      }
      const children = [...row.children.map(toNode), ...madeIn({ role: row.role, path: row.path })];
      // The study type a type folder stands for — its place in the
      // arrangement, which a rename leaves alone, so the row keeps its id and
      // with it its checkbox and whether it is rolled up.
      const study = row.role === "type" ? (row.path[0] as StudyFolderType) : null;
      return {
        id: placeArrangementId(container, row.role, row.path),
        label: row.name,
        count: itemRowCount(children),
        icon: icons.folder(),
        collapsedByDefault: true,
        selectable: true,
        deletable: true,
        exportable: true,
        draggable: true,
        // The four study folders can be typed over — the analyst's name for
        // the work in them, carried into the file. The client's own folders
        // and the trailing ones cannot: the file names those.
        ...(study ? { renamable: true } : {}),
        hint: study
          ? `${study} pins, as the file files them. Rename it to say what they collect — "${study}" alone goes back to the name the app keeps up to date.`
          : row.role === "trailing"
            ? `What paired with no pin — filed here, as the file files it`
            : `The folder this arrived in, as the file rebuilds it`,
        children,
      };
    };
    return (arrangement.rows.get(containerRowId(container)) ?? []).map(toNode);
  };

  /** The routes filed in a container: listed, rolled up, and said not to be
   *  in the file. A group can be picked and deleted like the items in it —
   *  deleting it is deleting all of them, after a word of confirmation. */
  const routesGroup = (container: PlaceContainer): LayerNode[] => {
    const routes = itemsIn(container, "routes");
    if (routes.length === 0) return [];
    return [
      {
        id: placeKindId(container, "routes"),
        label: routes.length === 1 ? "Route" : "Routes",
        count: routes.length,
        icon: kindIcon("routes"),
        collapsedByDefault: true,
        selectable: true,
        deletable: true,
        muted: true,
        note: NOT_EXPORTED,
        draggable: true,
        hint: "Uploaded routes — working drawings, never exported. The ATR pin at each one's middle is in ATR.",
        children: routes.map((route) => itemRow(container, "routes", route)),
      },
    ];
  };

  const fileRow = (file: PlaceFile): LayerNode => {
    const summary = describeFile(doc, file);
    const children = contentsOf({ type: "file", id: file.id });
    return {
      id: placeFileId(file.id),
      label: file.name,
      count: itemRowCount(children),
      icon: icons.file(),
      // Closed rather than deleted — Earth's word, and the × that says it.
      // Picked like any other row, so Delete on a picked file closes it too.
      removable: true,
      selectable: true,
      // The label, and the folder the file is written as: the file on disk is
      // never touched, and the export scope picker, which lists files by
      // this name, follows the new one.
      renamable: true,
      // Picked up and dropped on a heading, into a folder, or out of one.
      draggable: true,
      // And an item dropped on it is filed into it, as if it had brought it;
      // a folder dropped on it goes inside it.
      dropTarget: true,
      exportable: true,
      hint: summary === "" ? `${file.name} — nothing left on the map` : `${file.name} — ${summary}`,
      children,
    };
  };

  /** What sits inside a heading, a file or a folder: its arranged rows, then
   *  its files and folders in the order they arrived (a file's folders
   *  only), each with its own inside it, then its routes. A folder made
   *  inside one of the arranged folders is drawn in that folder instead,
   *  while the arrangement still makes it; once it does not (its pins have
   *  gone) the folder stands with the others rather than out of sight. */
  const contentsOf = (container: PlaceContainer): LayerNode[] => {
    const entries = entriesUnder(shelf, container);
    const drawn = new Set<string>();
    const madeIn = (spot: ArrangedFolderRef): LayerNode[] =>
      entries.flatMap((entry) => {
        if (entry.type !== "folder" || !entry.folder.within || drawn.has(entry.folder.id)) return [];
        if (!sameArrangedFolder(entry.folder.within, spot)) return [];
        drawn.add(entry.folder.id);
        return [folderRow(entry.folder)];
      });
    // Arranged first: drawing them is what says which folders went inside.
    const arrangedHere = arrangedRows(container, madeIn);
    return [
      ...arrangedHere,
      ...entries.flatMap((entry) =>
        entry.type === "file"
          ? [fileRow(entry.file)]
          : drawn.has(entry.folder.id)
            ? []
            : [folderRow(entry.folder)],
      ),
      ...routesGroup(container),
    ];
  };

  const folderRow = (folder: PlaceFolder): LayerNode => ({
    id: placeFolderId(folder.id),
    label: folder.name,
    icon: icons.folder(),
    selectable: true,
    deletable: true,
    renamable: true,
    draggable: true,
    dropTarget: true,
    exportable: true,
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
      exportable: true,
      children: contentsOf(HEADING.mine),
    },
    {
      id: PLACE_ROOT.temporary,
      label: "Temporary Places",
      icon: icons.folder(),
      hint: "Files you have opened, and work made with nothing picked — not kept. Still yours to edit and export; it simply will not be here next session. Drag a row onto My Places to keep it.",
      dropTarget: true,
      selectable: true,
      exportable: true,
      children: contentsOf(HEADING.temporary),
    },
  ];
}

/**
 * The exported kinds of a document in the order the file is written in — the
 * pins as Location details lists them, everything else as it was made — so
 * the request the export sends and the tree the panel draws are one order.
 */
export function exportOrder(doc: PlaceDoc): PlaceDoc {
  return inPanelOrder(doc);
}

// ── Folders: where a new one goes, and what goes with one ────────────

/**
 * Where a new folder is made — Earth's rule, over this panel's rows.
 *
 * Inside the folder, file or heading that is picked — so "New folder" on an
 * opened file makes the folder inside that file, and on one of the
 * arrangement's folders (a file's ATR, a client's "Points", Polygons) inside
 * that folder (`within`); for a picked item or group, inside whatever folder
 * stands over it, which is what Earth does with a picked placemark (the new
 * folder lands beside it, in its folder). Nothing picked — or a row the tree
 * no longer has — puts it at the top of Temporary Places: the heading a new
 * file lands in, and so the one a new thing is expected to turn up under. New
 * items follow the same rule — see newItemDestination.
 */
export function folderPlacement(
  tree: LayerNode[],
  shelf: PlaceShelf,
  nodeId: string | null,
): { home: PlaceHome; parentId: string | null; within?: ArrangedFolderRef } {
  if (nodeId) {
    // The row itself first, then what stands over it, innermost first.
    const chain = [nodeId, ...ancestorsOf(tree, nodeId).map((node) => node.id).reverse()];
    for (const id of chain) {
      const node = parseNode(id);
      // One of the arrangement's folders: inside it, in the container that
      // makes it — so long as that container is still there.
      const owner = node?.type === "arrangement" ? node.owner : node;
      if (!owner || (owner.type !== "heading" && owner.type !== "file" && owner.type !== "folder")) continue;
      let placed: { home: PlaceHome; parentId: string | null };
      if (owner.type === "heading") {
        placed = { home: owner.home, parentId: null };
      } else {
        const entries: (PlaceFile | PlaceFolder)[] = owner.type === "file" ? shelf.files : shelf.folders;
        const there = entries.find((entry) => entry.id === owner.id);
        if (!there) continue;
        placed = { home: there.home, parentId: there.id };
      }
      return node?.type === "arrangement" ? { ...placed, within: { role: node.role, path: node.path } } : placed;
    }
  }
  return { home: "temporary", parentId: null };
}

/**
 * Where new work is filed — Earth's rule: into the folder you have picked.
 *
 * The container standing at or over the picked row: the picked folder or
 * file, or the top of the picked heading; for a picked item or a folder of
 * the arrangement, the file, folder or heading it sits in — a pin dropped
 * with an uploaded file picked joins that file's rows. Nothing picked — or a
 * row the tree no longer has — is the top of Temporary Places, where Earth
 * Pro puts a new placemark: made, on the map, and not kept until it is
 * dragged onto My Places.
 */
export function newItemDestination(
  tree: LayerNode[],
  shelf: PlaceShelf,
  nodeId: string | null,
): PlaceContainer {
  if (nodeId) {
    // The row itself first, then what stands over it, innermost first.
    const chain = [nodeId, ...ancestorsOf(tree, nodeId).map((node) => node.id).reverse()];
    for (const id of chain) {
      const node = parseNode(id);
      if (node?.type === "folder" && shelf.folders.some((folder) => folder.id === node.id)) {
        return { type: "folder", id: node.id };
      }
      if (node?.type === "file" && shelf.files.some((file) => file.id === node.id)) {
        return { type: "file", id: node.id };
      }
      if (node?.type === "heading") return HEADING[node.home];
    }
  }
  return HEADING.temporary;
}

/**
 * A destination as it stands now: itself while the shelf still has it, else
 * the top of Temporary Places — where new work lands when nothing is picked.
 *
 * A folder picked when an upload began can be gone by the time its rows have
 * been geocoded, and a file filed into a folder that no longer exists would
 * surface at the top of My Places, kept, which nobody asked for.
 */
function standingDestination(shelf: PlaceShelf, container: PlaceContainer): PlaceContainer {
  if (container.type === "folder" && !shelf.folders.some((folder) => folder.id === container.id)) {
    return HEADING.temporary;
  }
  if (container.type === "file" && !shelf.files.some((file) => file.id === container.id)) {
    return HEADING.temporary;
  }
  return container;
}

/**
 * Where a new file or folder goes under a destination: the folder it sits in,
 * or none at the top of its heading, and which heading that is — the two
 * fields a `PlaceFile` or `PlaceFolder` carries for it. A file cannot hold
 * another, so a file picked as the destination puts the new one beside it:
 * in the folder the picked file is in, or at the top of its heading.
 */
export function placementIn(
  shelf: PlaceShelf,
  container: PlaceContainer,
): { home: PlaceHome; parentId: string | null } {
  const at = standingDestination(shelf, container);
  if (at.type === "file") {
    const beside = shelf.files.find((file) => file.id === at.id);
    return { home: containerHome(shelf, at), parentId: beside?.parentId ?? null };
  }
  return { home: containerHome(shelf, at), parentId: at.type === "folder" ? at.id : null };
}

/**
 * New items filed into a destination — the shelf with the ids listed where
 * the destination keeps its contents.
 *
 * A folder or a file lists them with what it holds; the top of Temporary
 * Places lists them as its loose work; the top of My Places lists nothing,
 * since loose there is whatever nothing claims. Ids only: the items themselves
 * go into the document beside this, in the same step, so one undo takes the
 * item and its filing away together. Hands the very same shelf back when
 * there is nothing to list, or nowhere to list it.
 */
export function fileItemsInto<S extends PlaceShelf>(
  shelf: S,
  container: PlaceContainer,
  ids: readonly string[],
): S {
  if (ids.length === 0) return shelf;
  const at = standingDestination(shelf, container);
  switch (at.type) {
    case "folder":
      return {
        ...shelf,
        folders: shelf.folders.map((folder) =>
          folder.id === at.id ? { ...folder, items: [...folder.items, ...ids] } : folder,
        ),
      };
    case "file":
      return {
        ...shelf,
        files: shelf.files.map((file) =>
          file.id === at.id ? { ...file, items: [...file.items, ...ids] } : file,
        ),
      };
    case "heading":
      return at.home === "temporary"
        ? { ...shelf, looseTemporary: [...shelf.looseTemporary, ...ids] }
        : shelf;
  }
}

/** What a destination is called — "Site A", "My Places" — for the sidebar's
 *  line saying where an upload was filed. */
export function describeDestination(shelf: PlaceShelf, container: PlaceContainer): string {
  const at = standingDestination(shelf, container);
  switch (at.type) {
    case "folder":
      return shelf.folders.find((folder) => folder.id === at.id)?.name ?? "";
    case "file":
      return shelf.files.find((file) => file.id === at.id)?.name ?? "";
    case "heading":
      return at.home === "mine" ? "My Places" : "Temporary Places";
  }
}

/** What a file or a folder holds, itself included, by id. */
export interface ContainerContents {
  folders: Set<string>;
  files: Set<string>;
  items: Set<string>;
}

/**
 * Everything a file or a folder holds, itself included: the folders and files
 * beneath it as deep as they go — a folder can sit in a folder or a file, a
 * file in a folder — and the items filed in any of those. What deleting a
 * folder or closing a file takes, what moving one carries along, and what
 * exporting one writes.
 */
export function containerContents(
  shelf: PlaceShelf,
  container: { type: "file" | "folder"; id: string },
): ContainerContents {
  const folders = new Set<string>(container.type === "folder" ? [container.id] : []);
  const files = new Set<string>(container.type === "file" ? [container.id] : []);
  // Children can only be listed after their parents once the lists are walked
  // in order of nesting, and they are in order of creation — so walk until
  // nothing new turns up rather than trusting either order.
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of shelf.folders) {
      const parent = folder.parentId;
      if (parent && (folders.has(parent) || files.has(parent)) && !folders.has(folder.id)) {
        folders.add(folder.id);
        grew = true;
      }
    }
    for (const file of shelf.files) {
      if (file.parentId && folders.has(file.parentId) && !files.has(file.id)) {
        files.add(file.id);
        grew = true;
      }
    }
  }
  const items = new Set<string>();
  for (const folder of shelf.folders) {
    if (folders.has(folder.id)) folder.items.forEach((id) => items.add(id));
  }
  for (const file of shelf.files) {
    if (files.has(file.id)) file.items.forEach((id) => items.add(id));
  }
  return { folders, files, items };
}

/** Everything a folder holds, itself included — see containerContents. */
export const folderContents = (shelf: PlaceShelf, folderId: string): ContainerContents =>
  containerContents(shelf, { type: "folder", id: folderId });

/** Everything a file holds, itself included: what it brought, and the
 *  folders made inside it with whatever is in them — see containerContents. */
export const fileContents = (shelf: PlaceShelf, fileId: string): ContainerContents =>
  containerContents(shelf, { type: "file", id: fileId });

// ── Moving a row ─────────────────────────────────────────────────────

/** Whether a folder sits directly in a container: at the top of a heading,
 *  or in that file or folder. */
const isDirectlyIn = (folder: PlaceFolder, container: PlaceContainer): boolean =>
  container.type === "heading"
    ? folder.parentId === null && folder.home === container.home
    : folder.parentId === container.id;

/** Move the displayed branch, including children whose automatic arrangement
 * puts them here even though their stored container is elsewhere. Individual
 * item moves explicitly override pairing and the default type/source folders. */
export function movePlaceRow<S extends PlaceShelf & PlaceDoc>(
  doc: S,
  tree: LayerNode[],
  draggedId: string,
  targetId: string,
): S {
  if (!canFileRow(doc, draggedId, targetId)) return doc;
  const row = findNode(tree, draggedId);
  const dragged = parseNode(draggedId);
  const targetItem = placeItemOfNode(targetId);
  const target = containerOfRow(targetId) ?? (targetItem?.kind === "pins" ? itemContainer(doc, targetItem.id) : null);
  if (!row || !dragged || !target || !findNode(tree, targetId)) return doc;
  const groupOwner = dragged.type === "arrangement" || dragged.type === "group" ? dragged.owner : null;
  const group = groupOwner !== null;
  if (groupOwner && sameContainer(groupOwner, target)) return doc;
  let next = doc;
  if (dragged.type === "item" && dragged.kind === "cameras") {
    // Paths are siblings of their camera in the displayed pin branch. Freeze
    // their current displayed parent before moving just the camera, so the
    // nearest-camera rule cannot take them along to the new destination.
    const { follows } = arrangeHeading(doc, doc, itemHome(doc, dragged.id)).arrangement;
    const staying = new Map<string, string | undefined>();
    for (const path of doc.paths) {
      if (follows.get(path.id) !== dragged.id) continue;
      const rowId = placeItemNodeId(doc, "paths", path.id);
      const ancestors = ancestorsOf(tree, rowId);
      const parent = ancestors.map((node) => placeItemOfNode(node.id)).reverse()
        .find((item) => item?.kind === "pins");
      const container = parent ? itemContainer(doc, parent.id)
        : ancestors.map((node) => containerOfRow(node.id)).reverse().find((at) => at !== null);
      if (container) next = fileRowInto(next, rowId, containerRowId(container)) as S;
      staying.set(path.id, parent?.id);
    }
    if (staying.size > 0) next = {
      ...next,
      paths: next.paths.map((path) => staying.has(path.id)
        ? { ...path, placed: true, manualPlacement: true, manualParentPinId: staying.get(path.id) }
        : path),
    };
  }
  next = fileRowInto(next, draggedId, containerRowId(target)) as S;
  if (!group && dragged.type !== "item" && next === doc) return doc;
  const moving = new Set<string>();
  const collect = (node: LayerNode, destination: PlaceContainer) => {
    const container = containerOfRow(node.id) ?? destination;
    const item = placeItemOfNode(node.id);
    if (item) {
      moving.add(item.id);
      next = fileRowInto(next, node.id, containerRowId(container)) as S;
    }
    // A folder the analyst made inside a dragged folder of the arrangement
    // goes along with it, still inside it — the arrangement makes the same
    // folder wherever its items land.
    const folderId = groupOwner ? placeFolderOfNode(node.id) : null;
    const carried = folderId ? next.folders.find((folder) => folder.id === folderId) : undefined;
    if (groupOwner && carried?.within && isDirectlyIn(carried, groupOwner)) {
      next = fileRowInto(next, node.id, containerRowId(destination), carried.within) as S;
    }
    for (const child of node.children ?? []) collect(child, container);
  };
  collect(row, target);
  for (const { kind } of PLACE_KINDS) {
    if (kind === "routes") continue;
    const items = next[kind] as Exclude<PlaceItem, MapRoute>[];
    const updated = mapChanged(items, (item) => {
      if (!moving.has(item.id)) return null;
      // Only the row explicitly moved is detached; descendants keep their
      // grouping, protected from following an item outside the moved branch.
      const manualPlacement = dragged.type === "item" && dragged.id === item.id;
      const manualParentPinId = targetItem?.kind === "pins" ? targetItem.id : undefined;
      if (item.placed && (!manualPlacement || (item.manualPlacement && item.manualParentPinId === manualParentPinId))) return null;
      return { ...item, placed: true, ...(manualPlacement ? { manualPlacement: true, manualParentPinId } : {}) };
    });
    if (updated !== items) next = { ...next, [kind]: updated };
  }
  return next;
}

/**
 * Whether a dragged row may be dropped on another — what lights a row up
 * under a drag, and what the drop is checked against.
 *
 * Anything can land on a heading or a folder, and an item or a folder can
 * land on a file — an item dragged in is filed with what the file brought, a
 * folder goes inside it. A file cannot land on a file. A file or a folder
 * cannot land on itself or on anything inside it, which would fold the tree
 * in on itself. Generated groups can move as branches. Pins accept cameras,
 * paths, areas and icons as explicit children; pins and containers cannot
 * nest under pins.
 *
 * A drop within the same container is allowed: movePlaceRow may still need
 * to change the explicit parent even when fileRowInto leaves the shelf alone.
 */
export function canFileRow(shelf: PlaceShelf, draggedId: string, targetId: string): boolean {
  const target = containerOfRow(targetId);
  const dragged = parseNode(draggedId);
  const pin = placeItemOfNode(targetId);
  if (pin?.kind === "pins") {
    return dragged?.type === "item" &&
      ["cameras", "paths", "polygons", "icons"].includes(dragged.kind);
  }
  if (!target || !dragged) return false;
  switch (dragged.type) {
    case "arrangement":
    case "group":
    case "item":
      return true;
    case "file":
    case "folder": {
      if (target.type === "heading") return true;
      if (dragged.type === "file" && target.type === "file") return false;
      const inside = containerContents(shelf, dragged);
      return !(target.type === "file" ? inside.files : inside.folders).has(target.id);
    }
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
 * home; its whole subtree changes home with it, since everything in it is
 * under the same heading by definition. Nothing about the items
 * themselves moves: not their position, their names, their numbers.
 *
 * A folder dropped on a container is directly in it: if it had been made
 * inside one of the arrangement's folders, it leaves that folder. `within`
 * puts it inside one of the target's instead — how a folder made inside a
 * dragged ATR goes along with it (see movePlaceRow).
 *
 * Hands the very same shelf back when the row is already where it was
 * dropped, or when the drop is one `canFileRow` refuses — which is what tells
 * `commit` there is no step to record and the save effects that nothing
 * happened.
 */
export function fileRowInto(
  shelf: PlaceShelf,
  draggedId: string,
  targetId: string,
  within?: ArrangedFolderRef,
): PlaceShelf {
  if (!canFileRow(shelf, draggedId, targetId)) return shelf;
  const target = containerOfRow(targetId) ?? itemContainer(shelf, placeItemOfNode(targetId)!.id);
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

  // A file or a folder: it moves, and everything in it changes heading with
  // it. (A heading or a group never gets this far — canFileRow refused it
  // above — but the type does not know that.)
  if (dragged.type !== "file" && dragged.type !== "folder") return shelf;
  const home = containerHome(shelf, target);
  const parentId = target.type === "heading" ? null : target.id;
  const moving =
    dragged.type === "file"
      ? shelf.files.find((file) => file.id === dragged.id)
      : shelf.folders.find((folder) => folder.id === dragged.id);
  if (!moving) return shelf;
  const wasWithin = ("within" in moving && moving.within) || null;
  const sameSpot = wasWithin && within ? sameArrangedFolder(wasWithin, within) : !wasWithin && !within;
  if (moving.home === home && (moving.parentId ?? null) === parentId && sameSpot) return shelf;
  const subtree = containerContents(shelf, dragged);
  const folders = mapChanged(shelf.folders, (folder) => {
    if (dragged.type === "folder" && folder.id === dragged.id) {
      const { within: _was, ...rest } = folder;
      return { ...rest, home, parentId, ...(within ? { within } : {}) };
    }
    return subtree.folders.has(folder.id) && folder.home !== home ? { ...folder, home } : null;
  });
  const files = mapChanged(shelf.files, (file) => {
    if (dragged.type === "file" && file.id === dragged.id) return { ...file, home, parentId };
    return subtree.files.has(file.id) && file.home !== home ? { ...file, home } : null;
  });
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
  // One arrangement per heading, shared by every scope under it.
  const arranged = new Map(
    (["mine", "temporary"] as const).map((home) => [home, arrangeHeading(shelf, doc, home)]),
  );
  const describe = (contents: PlaceDoc) =>
    countsFor((kind) => contents[kind] as Identified[])
      .filter(({ kind }) => kind !== "routes")
      .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
      .join(", ");
  const offer = (id: string, label: string) => {
    const summary = describe(scopeContents(id, shelf, doc, arranged));
    if (summary !== "") scopes.push({ id, label, summary });
  };
  const walk = (container: PlaceContainer) => {
    for (const entry of entriesUnder(shelf, container)) {
      if (entry.type === "file") {
        offer(placeFileId(entry.file.id), entry.file.name);
        walk({ type: "file", id: entry.file.id });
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
 * What one scope covers — the node, and everything beneath it, as the panel
 * draws it.
 *
 * A heading takes everything under it, loose or filed, however deep; a file
 * or a folder takes what is filed in it, in the folders inside it and in the
 * files inside any of those. And whatever the export writes under one
 * of those pins comes with it, wherever it was filed — the area at the top
 * of Temporary Places that encloses a pin in the file is part of the file's
 * export, because it is drawn under that pin (see arrangement.ts) — while an
 * area filed in the scope that pairs with a pin outside it is left to that
 * pin. So a scope's contents are exactly its rows in the panel. Routes come
 * along so callers can count them, but the export drops them: they are
 * working drawings for a pair of uploaded lists, and the ATR pin standing at
 * each one's middle is the part that is exported, arriving in `pins` like
 * any other.
 */
export function scopeContents(
  scopeId: string,
  shelf: PlaceShelf,
  doc: PlaceDoc,
  arranged?: ReadonlyMap<PlaceHome, HeadingArrangement>,
): PlaceDoc {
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
  const owner = itemOwners(shelf);

  let filedInScope: (id: string) => boolean;
  if (scope.type === "heading") {
    filedInScope = (id) => containerHome(shelf, owner.get(id) ?? HEADING.mine) === scope.home;
  } else {
    const entries: (PlaceFile | PlaceFolder)[] = scope.type === "file" ? shelf.files : shelf.folders;
    if (!entries.some((entry) => entry.id === scope.id)) return EMPTY_PLACE_DOC;
    const { items } = containerContents(shelf, scope);
    filedInScope = (id) => items.has(id);
  }
  // Under a heading nothing pairs across, so its rows are its membership; a
  // file or a folder follows each item to the pin it is written under.
  if (scope.type === "heading") return take(filedInScope);
  const home = containerHome(shelf, scope);
  const { follows } = (arranged?.get(home) ?? arrangeHeading(shelf, doc, home)).arrangement;
  const anchor = (id: string): string => {
    let at = id;
    for (const seen = new Set<string>(); follows.has(at) && !seen.has(at); ) {
      seen.add(at);
      at = follows.get(at)!;
    }
    return at;
  };
  return take((id) => filedInScope(anchor(id)));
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
}

export const NO_TEMPORARY: TemporaryStore = {
  files: [],
  contents: EMPTY_PLACE_DOC,
  visibility: {},
  folders: [],
  looseTemporary: [],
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
    // A pin cached before ATR pins had a color of their own carries only the
    // old speed flag; it comes back the color it was showing (DEV-357). One
    // cached before every pin had location details comes back with them
    // empty, keeping a TMC pin's person count (DEV-365).
    contents.pins = contents.pins.map((pin) => withLocationDetails(withAtrColor(pin)));
    // Absent from a cache written before there were folders: that is an empty
    // list, not a broken record. A folder written before folders held items
    // holds none; one whose arrangement folder cannot be read is directly in
    // its parent.
    const folders = (Array.isArray(parsed.folders) ? parsed.folders : [])
      .filter(isPlaceFolder)
      .map(({ within, ...folder }) => ({
        ...folder,
        home: "temporary" as const,
        items: Array.isArray(folder.items) ? folder.items : [],
        ...(isArrangedFolderRef(within) ? { within } : {}),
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

/** One of the arrangement's folders, as a cached folder names the one it
 *  was made inside. */
function isArrangedFolderRef(value: unknown): value is ArrangedFolderRef {
  if (!value || typeof value !== "object") return false;
  const ref = value as ArrangedFolderRef;
  return (
    (ref.role === "client" || ref.role === "type" || ref.role === "trailing") &&
    Array.isArray(ref.path) &&
    ref.path.length > 0 &&
    ref.path.every((part) => typeof part === "string")
  );
}

/** A cached folder we can draw: named, and sitting in a folder, a file or
 *  in none. */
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
