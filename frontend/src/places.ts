/**
 * Opened files, as the Places panel holds them — Google Earth Pro's Places
 * panel, over this map.
 *
 * Earth splits that panel in two, and so does this. **My Places** is the
 * analyst's own work: the pins, areas, paths, cameras and icons they are
 * editing and will export. **Temporary Places** is everything they have merely
 * *opened* — a client's KMZ, last quarter's map, a colleague's file — drawn on
 * the map to work against and belonging to nobody's export. Opening a second
 * file adds a second row rather than replacing the first, which is the whole
 * behaviour Earth's panel is asked for and the one this module exists to give.
 *
 * Every row is a checkbox and nothing else. Unticking one hides what it covers
 * and changes not a byte of it: the working document is untouched by anything
 * here, an opened file keeps its contents whether it is drawn or not, and the
 * export is handed the same pins either way. Hiding is a way of *looking* at
 * the map, never a way of editing it — which is what makes the panel safe to
 * click about in.
 *
 * The tree, the checkbox arithmetic and the mixed state are all layers.ts's:
 * this builds `LayerNode`s and reads a `LayerState`, so a Places row and a
 * Layers row are the same row obeying the same rules. What is here that is not
 * there is the storage — Places rows outlive the tab, and Layers rows
 * deliberately do not.
 *
 * ## What persists, and how this differs from Earth
 *
 * Earth throws Temporary Places away when it quits, and asks on the way out
 * whether you would like them saved into My Places first. That prompt exists
 * because Earth is a desktop program with a file on disk to write to; a browser
 * tab closed by a stray Ctrl+W has no such moment to ask in, and an analyst who
 * has opened four reference files does not want them gone because the laptop
 * slept. So opened files are cached and come straight back — the panel keeps
 * what it was given until somebody removes a row, which is the promise the ×
 * on each row makes.
 */
import { isLayerOn } from "./layers";
import type { LayerNode, LayerState } from "./layers";
import type { MapCamera, MapIcon, MapPath, MapPolygon, Pin } from "./types";

/**
 * What one opened file turned out to hold — the same five things the parser
 * hands back for the working document, because an opened file is a file of
 * exactly the same kind. It is what is *done* with them that differs.
 */
export interface PlaceContents {
  pins: Pin[];
  polygons: MapPolygon[];
  paths: MapPath[];
  cameras: MapCamera[];
  icons: MapIcon[];
}

/** One row under Temporary Places: a file somebody opened, and what was in it. */
export interface PlaceFile {
  /** Stable key for the row, its overlays and its cache entry. Not the file
   *  name — two files can share one, and a row has to survive that. */
  id: string;
  /** The file's name, which is what the row reads. Earth names the row after
   *  the KML document inside where there is one; this names it after the file
   *  the analyst picked, which is the name they will be looking for. */
  name: string;
  /** When it was opened. The panel stacks oldest-first, so a new file joins the
   *  bottom of the list rather than displacing the one above it. */
  openedAt: number;
  contents: PlaceContents;
}

/** The five kinds a file can bring, as the rows beneath it are drawn. */
export type PlaceKind = "pins" | "polygons" | "paths" | "cameras" | "icons";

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
];

/** The two roots. Only the panel needs these, to remember which is rolled up. */
export const PLACE_ROOT = {
  mine: "places.mine",
  temporary: "places.temporary",
} as const;

/**
 * The working document's own leaves — the checkboxes under My Places.
 *
 * Per kind rather than per item. A hundred pins do not want a hundred rows, and
 * the thing an analyst reaches this panel to do is get a whole category out of
 * the way so they can see the file underneath it.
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
 * A fresh id for an opened file.
 *
 * Its own, not the file's name: opening the same KMZ twice is two rows, and two
 * rows sharing an id would share their overlays and their checkbox as well.
 */
export const newPlaceId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `place-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A file's own row id. */
export const placeFileId = (fileId: string): string => `places.file.${fileId}`;

/** Every checkbox belonging to one file — what a close has to forget, so a
 *  removed row leaves nothing of itself behind in the cache. */
export const isPlaceKeyOf = (fileId: string, key: string): boolean =>
  key === placeFileId(fileId) || key.startsWith(`${placeFileId(fileId)}.`);

/** One kind's row within a file. */
export const placeKindId = (fileId: string, kind: PlaceKind): string =>
  `places.file.${fileId}.${kind}`;

/** Nothing this app can draw came out of the file. */
export function isPlaceEmpty(contents: PlaceContents): boolean {
  return PLACE_KINDS.every(({ kind }) => contents[kind].length === 0);
}

/** How many of each kind a file brought — what its rows count, and what the
 *  toast after an open reports. */
export function placeCounts(contents: PlaceContents): { kind: PlaceKind; n: number }[] {
  return PLACE_KINDS.map(({ kind }) => ({ kind, n: contents[kind].length })).filter(
    ({ n }) => n > 0,
  );
}

/** "8 pins, 1 area" — a file's contents in words, for the toast and the row's
 *  tooltip. Empty string when the file brought nothing we can draw. */
export function describeContents(contents: PlaceContents): string {
  return placeCounts(contents)
    .map(({ kind, n }) => {
      const label = PLACE_KINDS.find((entry) => entry.kind === kind)!;
      return `${n} ${(n === 1 ? label.one : label.many).toLowerCase()}`;
    })
    .join(", ");
}

/**
 * One overlay to draw, and the key it is reconciled under.
 *
 * Keyed by file *and* item, because an item's own id is only unique within the
 * file it came from — two opened copies of the same KMZ are two rows that must
 * draw two sets of markers, not one set fought over by both.
 */
export interface PlaceOverlay<T> {
  key: string;
  item: T;
}

/** Everything the map should be drawing on the Places layer right now. */
export interface PlaceDrawing {
  pins: PlaceOverlay<Pin>[];
  polygons: PlaceOverlay<MapPolygon>[];
  paths: PlaceOverlay<MapPath>[];
  cameras: PlaceOverlay<MapCamera>[];
  icons: PlaceOverlay<MapIcon>[];
}

export const EMPTY_DRAWING: PlaceDrawing = {
  pins: [],
  polygons: [],
  paths: [],
  cameras: [],
  icons: [],
};

/**
 * The opened files' contents, filtered down to the rows that are ticked and
 * flattened into one set of overlays per kind.
 *
 * Flattened because the map does not care which file a marker came from — only
 * the panel does — and a single list per kind is what the reconcile passes in
 * MapCanvas already know how to walk. The file each one came from survives in
 * its key, which is what lets removing a row take its markers with it.
 */
export function placeDrawing(files: PlaceFile[], state: LayerState): PlaceDrawing {
  const drawing: PlaceDrawing = { pins: [], polygons: [], paths: [], cameras: [], icons: [] };

  // Spelled out per kind rather than looped over PLACE_KINDS: the five arrays
  // hold five different types, and a loop over them can only be written by
  // casting the type system's knowledge of that away — on the one path in this
  // module whose output is handed straight to the map.
  const take = <T extends { id: string }>(
    file: PlaceFile,
    kind: PlaceKind,
    items: T[],
    into: PlaceOverlay<T>[],
  ) => {
    if (!isLayerOn(state, placeKindId(file.id, kind))) return;
    for (const item of items) into.push({ key: `${file.id}/${item.id}`, item });
  };

  for (const file of files) {
    take(file, "pins", file.contents.pins, drawing.pins);
    take(file, "polygons", file.contents.polygons, drawing.polygons);
    take(file, "paths", file.contents.paths, drawing.paths);
    take(file, "cameras", file.contents.cameras, drawing.cameras);
    take(file, "icons", file.contents.icons, drawing.icons);
  }
  return drawing;
}

/** Which parts of the analyst's own work are showing. */
export interface MineVisibility {
  pins: boolean;
  polygons: boolean;
  paths: boolean;
  cameras: boolean;
  icons: boolean;
  routes: boolean;
}

export const ALL_MINE_VISIBLE: MineVisibility = {
  pins: true,
  polygons: true,
  paths: true,
  cameras: true,
  icons: true,
  routes: true,
};

/** The My Places checkboxes, read off the same state the tree is drawn from. */
export function mineVisibility(state: LayerState): MineVisibility {
  return {
    pins: isLayerOn(state, MINE_LAYER.pins),
    polygons: isLayerOn(state, MINE_LAYER.polygons),
    paths: isLayerOn(state, MINE_LAYER.paths),
    cameras: isLayerOn(state, MINE_LAYER.cameras),
    icons: isLayerOn(state, MINE_LAYER.icons),
    routes: isLayerOn(state, MINE_LAYER.routes),
  };
}

/** What the working document currently holds, for the My Places row counts. */
export interface MineCounts {
  pins: number;
  polygons: number;
  paths: number;
  cameras: number;
  icons: number;
  routes: number;
}

interface TreeIcons {
  folder: () => LayerNode["icon"];
  pins: () => LayerNode["icon"];
  polygons: () => LayerNode["icon"];
  paths: () => LayerNode["icon"];
  cameras: () => LayerNode["icon"];
  icons: () => LayerNode["icon"];
  routes: () => LayerNode["icon"];
  file: () => LayerNode["icon"];
}

/**
 * The panel's rows.
 *
 * Both roots are always drawn, empty or not, because they are the panel's
 * structure rather than its contents: an analyst who has opened nothing needs
 * to see *where* an opened file would land, and Earth shows both headings on a
 * blank map for the same reason.
 *
 * A kind with nothing in it gets no row. A checkbox that governs zero pins is a
 * control with nothing on the other end of it, and five of those under every
 * file would bury the two rows that do mean something.
 *
 * Artwork is passed in rather than imported. This module is plain data and
 * arithmetic — testable without a renderer — and the glyphs belong to the
 * component tree that draws them.
 */
export function placesTree(
  files: PlaceFile[],
  mine: MineCounts,
  icons: TreeIcons,
): LayerNode[] {
  const kindIcon = (kind: PlaceKind) => icons[kind]();

  const mineRows: LayerNode[] = (
    [
      { id: MINE_LAYER.pins, name: "Pins", count: mine.pins, icon: icons.pins() },
      { id: MINE_LAYER.polygons, name: "Areas", count: mine.polygons, icon: icons.polygons() },
      { id: MINE_LAYER.paths, name: "Paths", count: mine.paths, icon: icons.paths() },
      { id: MINE_LAYER.cameras, name: "Cameras", count: mine.cameras, icon: icons.cameras() },
      { id: MINE_LAYER.icons, name: "Icons", count: mine.icons, icon: icons.icons() },
      {
        id: MINE_LAYER.routes,
        name: "Routes",
        count: mine.routes,
        icon: icons.routes(),
        hint: "Uploaded routes — working drawings, never exported",
      },
    ] as { id: string; name: string; count: number; icon: LayerNode["icon"]; hint?: string }[]
  )
    .filter((row) => row.count > 0)
    .map((row) => ({
      id: row.id,
      label: `${row.name} (${row.count})`,
      icon: row.icon,
      hint: row.hint,
    }));

  const fileRows: LayerNode[] = files.map((file) => {
    const kinds = placeCounts(file.contents);
    const summary = describeContents(file.contents);
    return {
      id: placeFileId(file.id),
      label: file.name,
      icon: icons.file(),
      removable: true,
      // Picked up and dropped on My Places to keep it — Earth's own gesture,
      // and the only way a file crosses from one heading to the other.
      draggable: true,
      hint: summary === "" ? `${file.name} — nothing this map can draw` : `${file.name} — ${summary}`,
      children: kinds.map(({ kind, n }) => {
        const label = PLACE_KINDS.find((entry) => entry.kind === kind)!;
        return {
          id: placeKindId(file.id, kind),
          label: `${n === 1 ? label.one : label.many} (${n})`,
          icon: kindIcon(kind),
        };
      }),
    };
  });

  return [
    {
      id: PLACE_ROOT.mine,
      label: "My Places",
      icon: icons.folder(),
      hint: "Your own work — saved against your login, and what the export is built from. Drag a file here to keep it.",
      // The one place a dragged file can land. Dropping one here is what turns
      // "a file I opened" into "my work": it joins the document, and the
      // document is what is saved against the login.
      dropTarget: true,
      children: mineRows,
    },
    {
      id: PLACE_ROOT.temporary,
      label: "Temporary Places",
      icon: icons.folder(),
      hint: "Files you have opened to work against — never exported",
      children: fileRows,
    },
  ];
}

// ── Storage ──────────────────────────────────────────────────────────

const PLACES_KEY = "mappingTool_places";

/**
 * Roughly how much of localStorage the cache may take.
 *
 * Browsers allow about 5 MB per origin and count UTF-16 code units, so a 4 M
 * character budget leaves headroom for the handful of small keys the rest of
 * the app keeps (the theme, the sidebar, the auth token) — one of which is the
 * token, and an eviction that took *that* out would sign the analyst out for
 * the sake of a reference file.
 */
const PLACES_BUDGET = 4_000_000;

const STORE_VERSION = 1;

interface StoredPlaces {
  version: number;
  files: PlaceFile[];
  /** The checkboxes, so a file that was unticked comes back unticked rather
   *  than springing onto the map at the start of the next session. */
  visibility: LayerState;
}

/** What was read back, and what a fresh session starts with. */
export interface RestoredPlaces {
  files: PlaceFile[];
  visibility: LayerState;
}

export const NO_PLACES: RestoredPlaces = { files: [], visibility: {} };

/**
 * The opened files from last time.
 *
 * Every failure answers "nothing was cached" rather than throwing. A corrupt or
 * half-written entry, a build whose shape has since changed, a browser with
 * storage switched off — none of those are worth an app that will not start, so
 * the panel opens empty and the analyst opens their files again.
 */
export function loadPlaces(): RestoredPlaces {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PLACES_KEY);
  } catch {
    return NO_PLACES; // storage disabled (private mode, policy)
  }
  if (!raw) return NO_PLACES;
  try {
    const parsed = JSON.parse(raw) as StoredPlaces;
    if (parsed?.version !== STORE_VERSION || !Array.isArray(parsed.files)) return NO_PLACES;
    const files = parsed.files.filter(isPlaceFile);
    const visibility =
      parsed.visibility && typeof parsed.visibility === "object" ? parsed.visibility : {};
    return { files, visibility };
  } catch {
    return NO_PLACES;
  }
}

/** A cache entry we can actually draw — anything else is dropped rather than
 *  trusted, since it reaches the map as overlays. */
function isPlaceFile(value: unknown): value is PlaceFile {
  if (!value || typeof value !== "object") return false;
  const file = value as PlaceFile;
  if (typeof file.id !== "string" || typeof file.name !== "string") return false;
  if (!file.contents || typeof file.contents !== "object") return false;
  return PLACE_KINDS.every(({ kind }) => Array.isArray(file.contents[kind]));
}

/** What a save actually managed to keep. */
export interface SaveResult {
  /** Files that will come back next session. */
  cached: PlaceFile[];
  /** Files too large to keep, in the order they were opened — which is the
   *  order the panel lists them in, so a caller naming them names them in the
   *  order the analyst is looking at. They stay on the map for this session;
   *  they simply will not be remembered, and the caller says so. */
  dropped: PlaceFile[];
}

/**
 * Remember the opened files.
 *
 * Over budget, the *oldest* rows are dropped first. An analyst who has just
 * opened a file is working with that file; one they opened an hour ago is the
 * one they are least likely to miss, and dropping the newest would mean the
 * file they are looking at right now is the one that fails to come back.
 *
 * A drop is never silent — the result names what could not be kept, so the
 * caller can say so — because a file that quietly failed to persist looks
 * exactly like one that was removed on purpose, a session later.
 */
export function savePlaces(files: PlaceFile[], visibility: LayerState): SaveResult {
  const dropped: PlaceFile[] = [];
  let cached = [...files];

  // Shrink until it fits, then write. Measuring the serialized form rather than
  // guessing from item counts: a path of two vertices and one of two thousand
  // are both "a path", and only the string knows the difference.
  for (;;) {
    const payload: StoredPlaces = { version: STORE_VERSION, files: cached, visibility };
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
      return { cached: [], dropped: [...files] };
    }
    // Appended, not prepended: shedding runs oldest-first, so pushing keeps the
    // casualties in the order they were opened — the order the panel lists them
    // in, and so the order a message about them should name them in.
    dropped.push(cached[0]);
    cached = cached.slice(1);
  }
}

/** Forget everything — the last row removed takes the cache entry with it,
 *  rather than leaving an empty record behind. */
export function clearPlaces(): void {
  try {
    localStorage.removeItem(PLACES_KEY);
  } catch {
    /* storage disabled — there was nothing cached to clear */
  }
}
