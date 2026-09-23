/**
 * How the export arranges a document — ported from backend/app/kmz_builder.py
 * so the Places panel can draw the tree the file will have.
 *
 * The export has a fixed arrangement, and it is a helpful one: an area is
 * written straight after the pin it encloses, a camera after the pin whose
 * number it carries, a path after the camera it was drawn nearest to, so a
 * client reading the file top to bottom finds one location as one run of
 * placemarks. But the analyst never saw it until the file was open in Google
 * Earth. This module is that arrangement, rule for rule, so the panel shows
 * it as the analyst works.
 *
 * It is *only* the arrangement: what is filed in which folder is the
 * analyst's to say (see places.ts). The pairing, though, reaches across the
 * whole document it is handed: an area drawn with nothing picked lands at
 * the top of Temporary Places, and the pin it encloses may be inside an
 * uploaded file's row — the area follows the pin into the file's folder all
 * the same, exactly as the export writes it. Only what pairs with nothing
 * stays in the folder it was filed in — and what the analyst filed by hand
 * (`placed`), which pairs only within its own container. An explicit item
 * move (`manualPlacement`) overrides pairing entirely; `manualParentPinId`
 * records a pin chosen as its parent, independently of names or geometry.
 *
 * Parity is guarded, not hoped for: backend/tests/data/arrangement.json is
 * one document, tests/arrangement.test.ts runs it through this and
 * backend/tests/test_arrangement.py runs it through the builder, and both
 * are checked against the same expected tree. A rule changed on one side
 * fails the other side's test.
 *
 * The rules, as `build_kml` and `_file` write them:
 *   1. Uploaded pins go back into the folder they arrived in, nested as it
 *      was, in the order the folders were first met; an uploaded pin with no
 *      folder sits at the top of its container, ahead of every folder. Pins
 *      made here go into the TMC, ATR, DWY and OTHER folders, in that order,
 *      after any uploaded folders. A type with no pins gets no folder. Those
 *      four are named by `studyFolders` — the analyst's name for one, or the
 *      app's (see naming.studyFolderName) — while their place in the
 *      arrangement stays the study type, so a rename is a new label and not a
 *      new folder.
 *   2. Each pin is followed by its study area (the square linked to it by
 *      `pinId`, paired by that link however it has been resized), then the
 *      areas that enclose it (an area goes to the first pin, in list order,
 *      found inside it), then by the cameras that carry its number (the
 *      nearest such pin, where two share a number — never a route's pin, never
 *      an uploaded camera), each camera followed by the paths drawn nearest to
 *      it (never an uploaded path). All of it one level under the pin, in that
 *      order: square, area, camera, that camera's paths.
 *   3. An uploaded path, camera or icon that paired with nothing goes back
 *      into its own folder, after that folder's pins — paths, then cameras,
 *      then icons, which is the order the folders are met in when nothing
 *      else put them there first.
 *   4. What is left goes to trailing folders after the type folders: Polygons
 *      (areas enclosing no pin, and a square whose pin is not among these
 *      pins — linked, not guessed), Paths (drawn where there is no camera at
 *      all), Cameras (numbered for no pin, each with its paths after it),
 *      Icons (every icon placed here).
 */
import { flatDistance, pointInRing } from "./geometry";
import { STUDY_FOLDER_TYPES, seqInName, visibleSeq } from "./naming";
import type { StudyFolderType } from "./naming";
import type { MapCamera, MapIcon, MapPath, MapPolygon, Pin } from "./types";

/** The kinds of thing the export writes. Routes are not among them. */
export type ExportedKind = "pins" | "polygons" | "paths" | "cameras" | "icons";

/** What a folder in the arrangement is: a client's own from their upload, one
 *  of the app's type folders, or one of the trailing folders for leftovers. */
export type ArrangedFolderRole = "client" | "type" | "trailing";

/**
 * One row of the arrangement: a folder, or an item. A pin's `children` are
 * the rows the export writes directly after it — its areas, its cameras and
 * their paths, one flat list — and the panel draws them one level under it.
 * No other item has children.
 */
export type ArrangedRow =
  | {
      type: "folder";
      /** What the folder is called in the file and in the panel. For a type
       *  folder this is the analyst's name for it when they have given one,
       *  so it is not always the last of `path`. */
      name: string;
      role: ArrangedFolderRole;
      /** The folder's place in the arrangement: its name under those of the
       *  folders over it, for a client's nested folders — what tells one
       *  "North" from another in a row id. A type or trailing folder's is
       *  its type key alone ("ATR"), which a rename leaves alone: the row
       *  keeps its id, and with it its checkbox and whether it is rolled up. */
      path: string[];
      children: ArrangedRow[];
    }
  | { type: "item"; kind: ExportedKind; index: number; children: ArrangedRow[] };

/** A document's items, in document order, with each pin's export name and
 *  where each item is filed. */
export interface ArrangementInput {
  pins: Pin[];
  /** What each pin is called in the file — buildNames over the whole
   *  document, since a pin's number is its place across the map. */
  names: string[];
  polygons: MapPolygon[];
  cameras: MapCamera[];
  paths: MapPath[];
  icons: MapIcon[];
  /** Which container each item is filed in, by item id — any key the caller
   *  likes, so long as items in one container share it. */
  containerOf: (id: string) => string;
  /** What each of the app's own type folders is called — see
   *  naming.studyFolderNames, which resolves the analyst's name for one
   *  against the app's. Left out, each is called after its type, which is
   *  what a document nobody has renamed anything in gets. */
  studyFolders?: Partial<Record<StudyFolderType, string>>;
}

/** The arrangement of a document: each container's rows, and who follows
 *  whom — which is what says where an item ends up when it is not where it
 *  was filed. */
export interface Arrangement {
  /** Each container's rows, by the key `containerOf` gave it. A container
   *  with nothing in it has no entry. */
  rows: Map<string, ArrangedRow[]>;
  /** For every item written under another, the id of the item it follows —
   *  an area or a camera to its pin, a path to its camera. An item that
   *  follows nothing is where it was filed. */
  follows: Map<string, string>;
}

const item = (kind: ExportedKind, index: number, children: ArrangedRow[] = []): ArrangedRow => ({
  type: "item",
  kind,
  index,
  children,
});

/** A stored folder path with blank levels dropped; empty means none. */
const sourceFolder = (parts: readonly string[] | undefined): string[] =>
  (parts ?? []).filter((part) => part.trim() !== "");

/**
 * Which candidates an item may pair with: any, unless the analyst filed the
 * item by hand (`placed`), in which case only what shares its container — a
 * drag into a folder is the one arrangement the rules do not overrule.
 */
const placedWith = (
  item: { id: string; placed?: boolean; manualPlacement?: boolean; manualParentPinId?: string },
  containerOf: (id: string) => string,
): ((other: { id: string }) => boolean) => {
  if (item.manualPlacement || item.manualParentPinId) return () => false;
  if (!item.placed) return () => true;
  const here = containerOf(item.id);
  return (other) => containerOf(other.id) === here;
};

/**
 * Split polygons into the ones a pin owns and the ones left over.
 *
 * A pin's study area — the square linked to it by `pinId` (see studyArea.ts)
 * — is that pin's wherever the two have ended up, and the link is settled
 * first: the geometry never gets a say over it, and a square whose pin is not
 * among these pins pairs with nothing rather than with whichever pin happens
 * to stand inside it. Then the areas drawn by hand: the first pin (in list
 * order) found inside one claims it, and an area filed by hand looks only at
 * the pins in its own container. A pin's square comes ahead of the areas
 * drawn round it, so the square is written directly after its pin.
 */
function attachPolygons(
  pins: Pin[],
  polygons: MapPolygon[],
  containerOf: (id: string) => string,
): { owned: Map<number, number[]>; loose: number[] } {
  const owned = new Map<number, number[]>();
  const loose: number[] = [];
  const claim = (owner: number, index: number) =>
    owned.set(owner, [...(owned.get(owner) ?? []), index]);
  const unlinked: number[] = [];
  polygons.forEach((polygon, index) => {
    if (!polygon.pinId) {
      unlinked.push(index);
      return;
    }
    const owner = pins.findIndex((pin) => pin.id === polygon.pinId);
    if (owner < 0) loose.push(index);
    else claim(owner, index);
  });
  for (const index of unlinked) {
    const polygon = polygons[index];
    const allowed = placedWith(polygon, containerOf);
    const owner = pins.findIndex((pin) => allowed(pin) && pointInRing(pin, polygon.ring));
    if (owner < 0) loose.push(index);
    else claim(owner, index);
  }
  return { owned, loose };
}

/** Split cameras into the ones a pin claims by number and the ones left over.
 *  Only cameras placed in the app are filed this way; where several pins
 *  share a number the nearest claims it; a route's pins claim nothing. */
function attachCameras(
  pins: Pin[],
  names: string[],
  cameras: MapCamera[],
  containerOf: (id: string) => string,
): { owned: Map<number, number[]>; loose: number[] } {
  const owned = new Map<number, number[]>();
  const loose: number[] = [];
  cameras.forEach((camera, index) => {
    const number = sourceFolder(camera.sourceFolder).length > 0 ? null : seqInName(camera.name);
    const allowed = placedWith(camera, containerOf);
    const candidates =
      number === null
        ? []
        : pins.flatMap((pin, i) =>
            allowed(pin) && pin.sourceFolder[0] !== "Routes" && visibleSeq(pin, names[i]) === number
              ? [i]
              : [],
          );
    if (candidates.length === 0) {
      loose.push(index);
      return;
    }
    let owner = candidates[0];
    for (const i of candidates.slice(1)) {
      if (flatDistance(pins[i], camera) < flatDistance(pins[owner], camera)) owner = i;
    }
    owned.set(owner, [...(owned.get(owner) ?? []), index]);
  });
  return { owned, loose };
}

/** Split paths onto the camera each was drawn nearest to, and the rest.
 *  Nearest is measured to the closest point on the line. Only paths drawn in
 *  the app are moved; one with no cameras to go to stays loose. */
function attachPaths(
  cameras: MapCamera[],
  paths: MapPath[],
  containerOf: (id: string) => string,
): { owned: Map<number, number[]>; loose: number[] } {
  const owned = new Map<number, number[]>();
  const loose: number[] = [];
  paths.forEach((path, index) => {
    const allowed = placedWith(path, containerOf);
    const candidates = cameras.flatMap((camera, i) => (allowed(camera) ? [i] : []));
    if (sourceFolder(path.sourceFolder).length > 0 || candidates.length === 0 || path.points.length === 0) {
      loose.push(index);
      return;
    }
    const nearest = (camera: MapCamera) =>
      Math.min(...path.points.map((point) => flatDistance(camera, point)));
    let owner = candidates[0];
    for (const i of candidates.slice(1)) {
      if (nearest(cameras[i]) < nearest(cameras[owner])) owner = i;
    }
    owned.set(owner, [...(owned.get(owner) ?? []), index]);
  });
  return { owned, loose };
}

/** Where a pin is filed: its uploaded folder, null for a type folder, or the
 *  empty path for an unclassified pin that arrived at the top of its file. */
function folderPath(pin: Pin): string[] | null {
  if (pin.manualPlacement) return [];
  const parts = sourceFolder(pin.sourceFolder);
  if (parts.length > 0) return parts;
  return pin.type === "SOURCE" ? [] : null;
}

/** A folder path as a Map key, and back — JSON, so a name can hold anything. */
const keyOf = (parts: readonly string[]): string => JSON.stringify(parts);
const partsOf = (key: string): string[] => JSON.parse(key) as string[];

/** A key's path and every path above it, outermost last — the levels a folder
 *  brings into being by existing. */
const prefixesOf = (key: string): string[][] => {
  const parts = partsOf(key);
  return parts.map((_, depth) => parts.slice(0, depth + 1));
};

/**
 * Render an ordered {folder path → rows} map as nested folders.
 *
 * Paths arrive flat ("Project/North"), so every missing intermediate level is
 * filled in first — an inserted parent lands ahead of its children, which is
 * what makes one ordered pass enough to emit the tree. Rows filed at the
 * container's own level come first, above the folders — the order Google
 * Earth reads a file in.
 *
 * `folderOf` answers for a level: what it is called and whose it is. A folder
 * is normally called the last part of its path, but a renamed type folder is
 * not — which is exactly why the name is asked for rather than read off the
 * key, and why renaming one cannot move it.
 */
function renderFolders(
  chunks: Map<string, ArrangedRow[]>,
  folderOf: (key: string, parts: string[]) => { name: string; role: ArrangedFolderRole },
): ArrangedRow[] {
  const tree = new Map<string, ArrangedRow[]>();
  for (const [key, body] of chunks) {
    const parts = partsOf(key);
    for (let depth = 1; depth < parts.length; depth++) {
      const prefix = keyOf(parts.slice(0, depth));
      if (!tree.has(prefix)) tree.set(prefix, []);
    }
    tree.set(key, [...(tree.get(key) ?? []), ...body]);
  }
  const render = (parent: readonly string[]): ArrangedRow[] => {
    const out: ArrangedRow[] = [];
    for (const [key, body] of tree) {
      const parts = partsOf(key);
      if (parts.length !== parent.length + 1) continue;
      if (parts.slice(0, -1).some((part, i) => part !== parent[i])) continue;
      out.push({
        type: "folder",
        ...folderOf(key, parts),
        path: parts,
        children: [...body, ...render(parts)],
      });
    }
    return out;
  };
  return [...(tree.get(keyOf([])) ?? []), ...render([])];
}

/** The app's own folders, in the order the export writes them. Their keys are
 *  the study types, and stay the study types however they are renamed — see
 *  naming.STUDY_FOLDER_TYPES. */
const TYPE_FOLDERS = STUDY_FOLDER_TYPES;

/**
 * One container's rows: the pins filed in it, each already carrying whatever
 * paired with it from wherever that was filed, and the areas, cameras and
 * paths filed in it that paired with nothing.
 *
 * Mirrors `_file` in kmz_builder.py step for step; the comments there say
 * why each rule is what it is.
 */
function fileContainer(
  input: ArrangementInput,
  pinRows: Map<number, ArrangedRow>,
  cameraBlocks: Map<number, ArrangedRow[]>,
  pinIndexes: number[],
  polygonIndexes: number[],
  cameraIndexes: number[],
  pathIndexes: number[],
  iconIndexes: number[],
): ArrangedRow[] {
  const { pins, polygons, cameras, paths, icons } = input;
  // Uploaded folders in the order the file introduced them, and the app's own
  // per-type folders, kept apart so the type folders stay at the end in their
  // fixed order. Which keys the client's items claimed, so a client folder
  // that happens to be called "TMC" still reads as theirs.
  const uploaded = new Map<string, ArrangedRow[]>();
  const clientKeys = new Set<string>();
  const file = (key: string, rows: ArrangedRow[], client: boolean) => {
    // Every level of a client's path, not just its last: a file with a
    // "ATR/North" folder in it brings an "ATR" of its own, and that folder is
    // theirs — it must not take the name the analyst gave the app's.
    if (client) for (const parts of prefixesOf(key)) clientKeys.add(keyOf(parts));
    uploaded.set(key, [...(uploaded.get(key) ?? []), ...rows]);
  };
  const folders: Record<(typeof TYPE_FOLDERS)[number], ArrangedRow[]> = {
    TMC: [],
    ATR: [],
    DWY: [],
    OTHER: [],
  };

  for (const index of pinIndexes) {
    const pin = pins[index];
    const row = pinRows.get(index)!;
    const path = folderPath(pin);
    if (path === null) {
      if (pin.type !== "SOURCE") folders[pin.type].push(row);
    } else {
      file(keyOf(path), [row], true);
    }
  }

  // Whatever the pairing did not place: an uploaded path, camera or icon
  // goes back into its own folder, after that folder's pins; one made here
  // that paired with nothing is gathered at the end instead.
  const appPaths: ArrangedRow[] = [];
  for (const index of pathIndexes) {
    if (paths[index].manualPlacement) {
      file(keyOf([]), [item("paths", index)], true);
      continue;
    }
    const folder = sourceFolder(paths[index].sourceFolder);
    if (folder.length > 0) file(keyOf(folder), [item("paths", index)], true);
    else appPaths.push(item("paths", index));
  }
  const appCameras: ArrangedRow[] = [];
  for (const index of cameraIndexes) {
    if (cameras[index].manualPlacement) {
      file(keyOf([]), cameraBlocks.get(index)!, true);
      continue;
    }
    const folder = sourceFolder(cameras[index].sourceFolder);
    const block = cameraBlocks.get(index)!;
    if (folder.length > 0) file(keyOf(folder), block, true);
    else appCameras.push(...block);
  }
  const appIcons: ArrangedRow[] = [];
  for (const index of iconIndexes) {
    if (icons[index].manualPlacement) {
      file(keyOf([]), [item("icons", index)], true);
      continue;
    }
    const folder = sourceFolder(icons[index].sourceFolder);
    if (folder.length > 0) file(keyOf(folder), [item("icons", index)], true);
    else appIcons.push(item("icons", index));
  }

  for (const name of TYPE_FOLDERS) {
    if (folders[name].length > 0) file(keyOf([name]), folders[name], false);
  }

  for (const index of polygonIndexes) {
    if (polygons[index].manualPlacement) file(keyOf([]), [item("polygons", index)], true);
  }
  // A type folder is the app's unless a client's own folder claimed the same
  // name, in which case the two are one folder and it is theirs — which is
  // also what keeps the analyst's name for the app's folder off it.
  const typeOf = (key: string): (typeof TYPE_FOLDERS)[number] | null =>
    clientKeys.has(key) ? null : (TYPE_FOLDERS.find((name) => keyOf([name]) === key) ?? null);
  const rows = renderFolders(uploaded, (key, parts) => {
    const type = typeOf(key);
    return type === null
      ? { name: parts[parts.length - 1], role: "client" as const }
      : { name: input.studyFolders?.[type] ?? type, role: "type" as const };
  });
  const trailing = (name: string, children: ArrangedRow[]): ArrangedRow[] =>
    children.length > 0 ? [{ type: "folder", name, role: "trailing", path: [name], children }] : [];
  return [
    ...rows,
    ...trailing("Polygons", polygonIndexes.filter((i) => !polygons[i].manualPlacement).map((i) => item("polygons", i))),
    ...trailing("Paths", appPaths),
    ...trailing("Cameras", appCameras),
    ...trailing("Icons", appIcons),
  ];
}

/**
 * A document, arranged as the export writes it.
 *
 * Mirrors `build_kml` in kmz_builder.py: the pairing first, over everything
 * it is handed, then each container filed on its own. What pairs with a pin
 * is drawn under that pin wherever either was filed — see the module
 * comment — so a container's rows can hold things filed elsewhere, and can
 * lack things filed in it that went to a pin somewhere else.
 */
export function arrange(input: ArrangementInput): Arrangement {
  const { pins, names, polygons, cameras, paths, icons, containerOf } = input;
  const { owned: polygonsByPin, loose: loosePolygons } = attachPolygons(pins, polygons, containerOf);
  const { owned: pathsByCamera, loose: loosePaths } = attachPaths(cameras, paths, containerOf);
  const { owned: camerasByPin, loose: looseCameras } = attachCameras(pins, names, cameras, containerOf);

  const follows = new Map<string, string>();
  // Explicit pin drops take precedence over names, geometry and source folders.
  // A missing parent leaves the item in its stored container, without re-pairing.
  const bindManual = <T extends { id: string; manualParentPinId?: string }>(
    entries: T[], loose: number[], owned: Map<number, number[]> = new Map(),
  ) => {
    for (const index of [...loose]) {
      const parent = entries[index].manualParentPinId;
      const pinIndex = parent ? pins.findIndex((pin) => pin.id === parent) : -1;
      if (pinIndex < 0) continue;
      owned.set(pinIndex, [...(owned.get(pinIndex) ?? []), index]);
      loose.splice(loose.indexOf(index), 1);
      follows.set(entries[index].id, pins[pinIndex].id);
    }
    return owned;
  };
  bindManual(polygons, loosePolygons, polygonsByPin);
  bindManual(cameras, looseCameras, camerasByPin);
  const pathsByPin = bindManual(paths, loosePaths);
  const looseIcons = icons.map((_, index) => index);
  const iconsByPin = bindManual(icons, looseIcons);
  // Each camera with the paths drawn beside it after it, so wherever a camera
  // ends up — under its pin, in a client's folder, in the trailing Cameras
  // folder — its paths go with it rather than being filed twice over.
  const cameraBlocks = new Map<number, ArrangedRow[]>();
  cameras.forEach((camera, index) => {
    const attached = pathsByCamera.get(index) ?? [];
    for (const i of attached) follows.set(paths[i].id, camera.id);
    cameraBlocks.set(index, [item("cameras", index), ...attached.map((i) => item("paths", i))]);
  });
  // Each pin with what is written after it: its areas, then its cameras, each
  // trailing its paths — one flat run, one level under the pin.
  const pinRows = new Map<number, ArrangedRow>();
  pins.forEach((pin, index) => {
    const areas = polygonsByPin.get(index) ?? [];
    const cams = camerasByPin.get(index) ?? [];
    for (const i of areas) follows.set(polygons[i].id, pin.id);
    for (const i of cams) follows.set(cameras[i].id, pin.id);
    pinRows.set(
      index,
      item("pins", index, [
        ...areas.map((i) => item("polygons", i)),
        ...cams.flatMap((i) => cameraBlocks.get(i)!),
        ...(pathsByPin.get(index) ?? []).map((i) => item("paths", i)),
        ...(iconsByPin.get(index) ?? []).map((i) => item("icons", i)),
      ]),
    );
  });

  // Then each container on its own: its pins, and the leftovers filed in it.
  const keys: string[] = [];
  const seen = new Set<string>();
  const filed = <T extends { id: string }>(list: T[], among?: number[]): Map<string, number[]> => {
    const by = new Map<string, number[]>();
    list.forEach((entry, index) => {
      if (among && !among.includes(index)) return;
      const key = containerOf(entry.id);
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
      by.set(key, [...(by.get(key) ?? []), index]);
    });
    return by;
  };
  const pinsIn = filed(pins);
  const polygonsIn = filed(polygons, loosePolygons);
  const camerasIn = filed(cameras, looseCameras);
  const pathsIn = filed(paths, loosePaths);
  const iconsIn = filed(icons, looseIcons);

  const rows = new Map<string, ArrangedRow[]>();
  for (const key of keys) {
    rows.set(
      key,
      fileContainer(
        input,
        pinRows,
        cameraBlocks,
        pinsIn.get(key) ?? [],
        polygonsIn.get(key) ?? [],
        camerasIn.get(key) ?? [],
        pathsIn.get(key) ?? [],
        iconsIn.get(key) ?? [],
      ),
    );
  }
  return { rows, follows };
}
