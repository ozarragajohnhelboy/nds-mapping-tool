import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchConfig,
  fetchCurrentUser,
  fetchMyPlaces,
  fetchReferenceLayer,
  generateKmz,
  parseCsvFile,
  parseFile,
  parseRouteFile,
  postUsage,
  saveMyPlaces,
} from "./api";
import {
  EMPTY_DOC,
  useMapHistory,
  withCameras,
  withFiles,
  withFolders,
  withIcons,
  withPaths,
  withPins,
  withPolygons,
  withRoutes,
  withStudyFolders,
  type CommitOptions,
  type DocMutation,
  type MapDoc,
} from "./history";
import { logout } from "./auth";
import { SidebarUserMenu } from "./components/SidebarUserMenu";
import { loadGoogleMaps } from "./maps";
import {
  buildAppNames,
  buildNames,
  countByType,
  exportFileName,
  pad,
  safeFileStem,
  seqInName,
  studyFolderNames,
  visibleSeq,
  withCustomId,
  withStudyFolderName,
} from "./naming";
import {
  isPricingDistanceStale,
  measuredRouteLine,
  measurePricingDistance,
  STALE_AFTER_METRES,
  straightLineMetres,
} from "./pricingDistance";
import {
  isPricingRow,
  outlinePricingMap,
  PRICING_OFF,
  PRICING_ROOT,
  pricingRows,
  pricingVisibility,
  shownPricingFeatures,
} from "./pricingMap";
import {
  canSaveRuler,
  circleRing,
  distanceMetres,
  DEFAULT_AREA_UNIT,
  DEFAULT_LENGTH_UNIT,
  elevationProfile,
  isClosedShape,
  rulerShapeInfo,
  RULER_ELEVATION_SAMPLES,
  slopeLengthMetres,
  withoutTrailingDuplicates,
  type ElevationSample,
  type RulerShape,
} from "./ruler";
import {
  routeStopPositions,
  SPREAD_METRES,
  spreadCoincidentEndpoints,
} from "./routeEndpoints";
import { thinRouteLine } from "./routeLine";
import { MAX_GROUND_DISTANCE_M, povCentreToGround } from "./streetViewGeometry";
import {
  applyTypedNumber,
  closeSeqGaps,
  commitNumbers,
  followPinNumbers,
  nextSeq,
  shiftSeqsFrom,
} from "./pinOrder";
import { moveEntry, moveWithinRoute, nextRouteSeq, routeInsertIndex } from "./panelOrder";
import { carriesStudyArea, newStudyArea, settleStudyAreas } from "./studyArea";
import { withDwyAreaColor } from "./dwyArea";
import { translatePoints, type ShapeOffset } from "./shapeDrag";
import { SQUARE_SIDE_M, squareRing } from "./squareTool";
import { headerFileName, headerRegion, headerSettingsNote } from "./importHeader";
import { withLocationDetails } from "./locationDetails";
import { locationOption, routeOption, type LocationOption } from "./locationSelection";
import { PIN_FOCUS_ZOOM, type FitRequest } from "./mapFraming";
import {
  lookUpPlace,
  needsPlaceLookup,
  placeFromRow,
  routePlace,
} from "./placeDetails";
import type {
  AppConfig,
  CsvRow,
  CurrentUser,
  Exported,
  ExportFormat,
  ExportNode,
  ExportRequest,
  LatLon,
  MapCamera,
  MapIcon,
  MapRoute,
  PathColor,
  PendingPlace,
  Pin,
  PinType,
  PlaceDetails,
  PlaceLookup,
  PricingDistance,
  ReferenceLayer,
  RouteEnd,
  RouteEndRole,
  RouteLocationRow,
  RoutePair,
} from "./types";
import {
  DEFAULT_PATH_COLOR,
  newId,
  iconTintHex,
  newCamera,
  newIcon,
  newPath,
  newPin,
  newPolygon,
  newRoute,
  PATH_NAME,
  pathLineHex,
  POLYGON_NAME,
  preferAppNameForClassifiedImport,
  retypePin,
  TYPE_LABELS,
  withAtrColor,
  withCameraClientId,
  withIconClientId,
  withClientId,
  withPathClientId,
  withPolygonClientId,
} from "./types";
import {
  ancestorsOf,
  BASE_LAYER,
  DEFAULT_LAYERS,
  expandTo,
  findNode,
  hiddenCount,
  LAYER_GROUP,
  leafIds,
  toggleLayer,
} from "./layers";
import type { LayerNode, LayerState } from "./layers";
import {
  canFileRow,
  clearTemporary,
  containerOfRow,
  describeContents,
  describeDestination,
  describeFile,
  exportOrder,
  exportScopes,
  fileContents,
  fileIdFromNode,
  fileItemsInto,
  movePlaceRow,
  parseNode,
  placeArrangementId,
  placeKindId,
  folderContents,
  folderPlacement,
  hasTemporary,
  hiddenItemIds,
  isArrangedRow,
  isFolderKeyOf,
  isPlaceKeyOf,
  itemContainer,
  itemOwners,
  entriesUnder,
  loadTemporary,
  newItemDestination,
  newPlaceId,
  NEW_FOLDER_NAME,
  placementIn,
  placeFileId,
  placeFolderId,
  placeFolderOfNode,
  placeGroupOfNode,
  placeItemId,
  placeItemNodeId,
  placeItemOfNode,
  placesTree,
  rowHome,
  PLACE_KINDS,
  PLACE_ROOT,
  saveTemporary,
  scopeContents,
  studyFolderOfNode,
} from "./places";
import type { ContainerContents, PlaceContainer, PlaceDoc, PlaceFile, PlaceFolder, PlaceKind } from "./places";
import { flatDistance } from "./geometry";
import { ConfirmDialog, type ConfirmState } from "./components/ConfirmDialog";
import { DirectionsPanel } from "./components/DirectionsPanel";
import { LayersPanel } from "./components/LayersPanel";
import { LocationSelectionModal } from "./components/LocationSelectionModal";
import {
  MapContextMenu,
  type DirectionsEnd,
  type DirectionsPoint,
} from "./components/MapContextMenu";
import { MapCanvas } from "./components/MapCanvas";
import { IconArt, IconPicker } from "./components/IconPicker";
import { MapToolsMenu, type MapTool } from "./components/MapToolsMenu";
import { PinPanel } from "./components/PinPanel";
import { PRICING_TREE_ICONS } from "./components/PricingMapIcons";
import { WorkspacePanel } from "./components/WorkspacePanel";
import { PlacesPanel } from "./components/PlacesPanel";
import { RulerPanel, type GroundState } from "./components/RulerPanel";
import { SearchPanel } from "./components/SearchPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { Toasts, type Toast, type ToastKind } from "./components/Toasts";
import { RouteUploadPanel } from "./components/RouteUploadPanel";
import { UploadPanel } from "./components/UploadPanel";
import {
  IconAlert,
  IconBorder,
  IconCamera,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconFolder,
  IconFolderPlus,
  IconInfo,
  IconLayers,
  IconList,
  IconLock,
  IconMoon,
  IconPath,
  IconPin,
  IconPolygon,
  IconRoad,
  IconRotateCcw,
  IconRotateCw,
  IconRuler,
  IconSpinner,
  IconSquare,
  IconSticker,
  IconTag,
  IconTerrain,
  IconTrash,
  IconSun,
} from "./components/icons";

type MapsStatus = "loading" | "ready" | "error";
type Theme = "light" | "dark";
type MapView = "roadmap" | "satellite";
type WorkflowMode = "pins" | "routes";

const THEME_KEY = "mappingTool_theme";
const MAP_THEME_KEY = "mappingTool_mapTheme";
const SIDEBAR_KEY = "mappingTool_sidebarCollapsed";

const initialTheme = (): Theme => {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

// The map has its own light/dark switch — a dark workspace with a light map is
// a normal thing to want. Until it is set for the first time it mirrors the
// workspace theme, after which the two are independent.
const initialMapTheme = (): Theme => {
  const saved = localStorage.getItem(MAP_THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return initialTheme();
};

// Every session opens on satellite: the work is placing points against what is
// actually on the ground — kerbs, driveways, the lane a machine goes in — and
// the roadmap's flat ribbons show none of that.
//
// Deliberately not remembered across reloads, the same bargain the pricing map
// makes: switching to the roadmap is something you do to read a street name or
// check a route number, a look taken mid-session rather than a preference about
// how the map should open. Reloading puts the imagery back.
const initialMapView = (): MapView => "satellite";

const initialSidebarCollapsed = (): boolean =>
  localStorage.getItem(SIDEBAR_KEY) === "true";

interface UploadState {
  loaded: boolean;
  busy: boolean;
  error: boolean;
  message: string;
}

interface RouteUploadState {
  fileName: string;
  busy: boolean;
  error: boolean;
  message: string;
}

/**
 * A file's locations, read and waiting on the analyst to say which of them to
 * load (DEV-368). `settle` hands the answer back to the import that asked: the
 * chosen locations' indexes into `options`, in file order, or null for Cancel.
 */
interface LocationSelection {
  fileName: string;
  options: LocationOption[];
  settle: (chosen: number[] | null) => void;
}

/**
 * One row pair, geocoded and driven but not yet turned into a route.
 *
 * Held back because whether an end is shared with another route is a fact about
 * the whole batch, not about one row — it cannot be known until every pair has
 * a coordinate. See spreadCoincidentEndpoints.
 */
interface RoutedPair {
  /** The row this route was read out of, still in two halves. */
  rows: RoutePair;
  beginning: LatLon;
  ending: LatLon;
  /** The drawn line, on the road and never nudged with the dots. */
  points: LatLon[];
  /** The router could not be reached, and `points` is a straight connector
   *  between the two ends rather than a drive (DEV-382). */
  straight: boolean;
  label: string;
  /** Row number, so a pair that failed to geocode leaves a gap in the route
   *  names rather than shifting every route after it up one. */
  number: number;
}

/**
 * How long the document has to sit still before My Places is written.
 *
 * Long enough that a marker drag, a typed name or a run of arrow keys is one
 * write rather than dozens; short enough that a analyst who edits and then shuts
 * the laptop has almost certainly been saved. Two seconds is roughly the pause
 * between one edit and deciding on the next.
 */
const MY_PLACES_SAVE_DEBOUNCE_MS = 2000;

/** "8 pins, 1 area" — what an upload brought, in the words the panel uses for
 *  it, so the sidebar's line and the row it produced read as one event. */
const describeItems = (doc: PlaceDoc): string =>
  PLACE_KINDS.map(({ kind, one, many }) => ({ n: doc[kind].length, one, many }))
    .filter(({ n }) => n > 0)
    .map(({ n, one, many }) => `${n} ${(n === 1 ? one : many).toLowerCase()}`)
    .join(", ");

/** A restored row, guaranteed an id. Rows written before ids were stored have
 *  none, and a marker with no id can be neither keyed nor picked. */
const withRestoredId = <T extends { id?: string }>(item: T): T & { id: string } => ({
  ...item,
  id: item.id || newId(),
});

/** The glyphs the Places tree draws at the head of its rows — the same one on a
 *  kind's group and on every item under it. A module constant so the memoized
 *  tree is not rebuilt for a fresh set of identical factories every render. */
const PLACE_TREE_ICONS = {
  folder: () => <IconFolder size={13} />,
  file: () => <IconLayers size={13} />,
  pins: () => <IconPin size={13} />,
  polygons: () => <IconPolygon size={13} />,
  paths: () => <IconPath size={13} />,
  cameras: () => <IconCamera size={13} />,
  icons: () => <IconSticker size={13} />,
  routes: () => <IconPath size={13} />,
};

/** Whether a Places row stands for something the map itself can pick — every
 *  item but a route, whose line is unclickable scaffolding. A folder or a
 *  file is picked in the panel alone. */
const isMapPickableRow = (nodeId: string): boolean => {
  const kind = placeItemOfNode(nodeId)?.kind;
  return kind !== undefined && kind !== "routes";
};

const IDLE_UPLOAD: UploadState = {
  loaded: false,
  busy: false,
  error: false,
  message: "No file selected. CSV format: Street, City, State.",
};

const IDLE_ROUTE_UPLOAD: RouteUploadState = {
  fileName: "",
  busy: false,
  error: false,
  message:
    "Upload one route list: Main Road, Beginning, Ending, Custom ID, City, State." +
    " Each row is driven as a route and exports as one ATR pin.",
};

const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The pause between one pin's place lookup and the next when a CSV is
 *  exported — the import's geocoding pace, near enough. */
const PLACE_LOOKUP_PAUSE_MS = 250;

/**
 * Whether a keystroke landed in something the user is typing into. Backspace
 * belongs to the field in that case, not to the map's delete shortcut.
 */
export const isTextEntry = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== "string") return false;
  return (
    element.isContentEditable ||
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  );
};

function geocodeAddress(
  geocoder: google.maps.Geocoder,
  address: string,
): Promise<{ ok: true; lat: number; lon: number; formatted: string } | { ok: false }> {
  return new Promise((resolve) => {
    geocoder.geocode({ address }, (results, status) => {
      const first = results?.[0];
      if (status === "OK" && first) {
        resolve({
          ok: true,
          lat: first.geometry.location.lat(),
          lon: first.geometry.location.lng(),
          formatted: first.formatted_address ?? address,
        });
      } else {
        resolve({ ok: false });
      }
    });
  });
}

// Turn a clicked map point into a human name. Falls back to an empty string on
// any miss, so the caller can substitute its own "Dropped pin (lat, lon)".
function reverseGeocode(
  geocoder: google.maps.Geocoder,
  lat: number,
  lon: number,
): Promise<string> {
  return new Promise((resolve) => {
    geocoder.geocode({ location: { lat, lng: lon } }, (results, status) => {
      const first = results?.[0];
      resolve(status === "OK" && first ? (first.formatted_address ?? "") : "");
    });
  });
}

/**
 * A geocoded address as a line under a name wants to read it.
 *
 * Google finishes every US address with ", USA", which is the one part of it
 * nobody reading a route between two American towns needs told. Everything else
 * is left exactly as Google formatted it — the house number, the abbreviations,
 * the ZIP — because that is the form an analyst will be pasting into the next
 * tool along, and a tidier one of our own would not match.
 */
function shortAddress(formatted: string): string {
  return formatted.trim().replace(/,\s*USA$/i, "");
}

/**
 * Where an uploaded row says it is, when its file gave coordinates for it.
 *
 * Null is the ordinary (Street, City, State) row, which knows an address and
 * not a place — that one is looked up. A prepped row has already been through
 * this on somebody's desk and is taken at its word.
 */
function rowCoordinates(row: CsvRow): LatLon | null {
  return row.lat != null && row.lon != null ? { lat: row.lat, lon: row.lon } : null;
}

/**
 * What a row calls its location: the cell it was written in — Street in an
 * address list, Location in a prepped one, which is the same column to every
 * reader here — then the whole address, then whatever the caller can offer.
 */
function locationRowName(row: CsvRow, fallback: string): string {
  return row.street.trim() || row.address.trim() || fallback;
}

/** Whether two points are the very same point — the same pin not dragged, the
 *  same hub picked again — and so whether what is known about one is known
 *  about the other. Exact, because that is what "not moved" means here: a pin
 *  nudged a metre is a new coordinate and a new question. */
const sameSpot = (a: LatLon, b: LatLon): boolean => a.lat === b.lat && a.lon === b.lon;

/** A place with nothing to call it but where it is. */
function coordinateName(at: LatLon): string {
  return `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`;
}

/**
 * A pin for one row of an uploaded location list.
 *
 * TMC, like every location dropped from a list, and carrying the client's own
 * id when their file gave one — which tags it "TMC-001 ABC-12345" without
 * taking it out of the app's numbering. `name` is what the row turned out to be
 * called: the Location cell of a prepped row, or the address the geocoder
 * resolved an address row to.
 *
 * It keeps where the row says it is, in words — City, State, County, streets —
 * for the CSV export (DEV-366). Deliberately not what the geocoder said while
 * placing it: that answer is about the address typed, not the point it landed
 * on. For an address Google could only match approximately — "US Alt 27 & I-85
 * NB Ramps, Newnan, GA" came back as a spot on a road in Meriwether County —
 * it is a stretch of road or a town, with no county of its own, and kept as
 * the point's lookup it stopped the export from ever asking about the point
 * (see placeDetails.needsPlaceLookup). The export asks about the point itself.
 */
function csvPin(
  lat: number,
  lon: number,
  name: string,
  row: CsvRow,
  defaultOtherKey: string,
): Pin {
  return {
    ...newPin(lat, lon, name, defaultOtherKey),
    customId: row.customId.trim(),
    place: placeFromRow(row),
  };
}

function routeLocationName(row: RouteLocationRow): string {
  return locationRowName(row, "Route point");
}

/** One end of a route, from the row it was read out of. */
function routeEnd(row: RouteLocationRow, at: LatLon): RouteEnd {
  return { at, label: routeLocationName(row), address: row.address };
}

/**
 * The client's own id for a route — the Custom ID cell of the row it came from.
 *
 * One row is one job, so the id is one cell, and both ends of the pair were
 * built carrying it. Read from the beginning for the sake of reading it
 * somewhere; the ending says the same thing. (The two-file layout this replaced
 * could hold two different ids for one route, and had to refuse to pick between
 * them — a single list cannot disagree with itself.) Blank for a row that left
 * the cell empty, and for a list with no such column.
 */
function pairCustomId(pair: RoutePair): string {
  return pair.beginning.customId.trim();
}

/**
 * The ATR pin a route stands at its middle.
 *
 * An ordinary ATR pin in every respect — numbered with the rest of the ATR run,
 * editable in the location list, carried into the export — because that is
 * exactly what it is. The route around it is only how the analyst found the
 * spot. It is deliberately filed under no source folder: it belongs with the
 * other ATR study points, not in a folder named after the scaffolding that
 * placed it.
 *
 * Given the client's id for the route where their list carries one, which tags
 * it alongside its number — ATR-001 821007 rather than ATR-001 — and where the
 * list says it is, for the CSV export (DEV-366): the route's city and state,
 * and its road between the two cross streets (see placeDetails.routePlace).
 */
function routeMidPin(
  at: LatLon,
  routeName: string,
  defaultOtherKey: string,
  customId = "",
  place?: PlaceDetails,
): Pin {
  return {
    ...newPin(at.lat, at.lon, routeName, defaultOtherKey),
    type: "ATR",
    customId,
    ...(place ? { place } : {}),
  };
}

/**
 * Where a row is: what its file said, or what the geocoder makes of its address.
 *
 * A prepped row arrives with coordinates and is taken at its word — no request,
 * no quota, and none of the pacing that goes with one, which is why `pauseMs` is
 * waited only when a lookup actually happened. Null is a row we could not place.
 */
async function locateRow(
  geocoder: google.maps.Geocoder | null,
  row: CsvRow,
  pauseMs = 0,
): Promise<LatLon | null> {
  const at = rowCoordinates(row);
  if (at) return at;
  // No geocoder is only ever an import that was judged not to need one; an
  // address reaching here without one is a row that cannot be placed.
  if (!geocoder) return null;
  const result = await geocodeAddress(geocoder, row.address);
  if (pauseMs > 0) await sleep(pauseMs);
  return result.ok ? { lat: result.lat, lon: result.lon } : null;
}

async function fetchOsmRoute(start: LatLon, end: LatLon): Promise<LatLon[] | null> {
  const coordinates = `${start.lon},${start.lat};${end.lon},${end.lat}`;
  const params = new URLSearchParams({ overview: "full", geometries: "geojson" });
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${coordinates}?${params}`,
  );
  if (!response.ok) return null;
  const body = (await response.json()) as {
    routes?: { geometry?: { coordinates?: [number, number][] } }[];
  };
  const points = body.routes?.[0]?.geometry?.coordinates;
  if (!points || points.length < 2) return null;
  return points.map(([lon, lat]) => ({ lat, lon }));
}

/**
 * The route's line with the end that was dragged moved onto the dot.
 *
 * What a drag gets *while it is happening*: the rest of the line is left on the
 * road it was driven along and only its terminal vertex chases the dot, so the
 * line stays attached without a network round trip per frame. The drop then
 * re-drives the whole thing — see rerouteAfterDotDrag.
 */
function reanchorRouteLine(points: LatLon[], role: RouteEndRole, at: LatLon): LatLon[] {
  if (points.length === 0) return [at];
  const next = [...points];
  next[role === "beginning" ? 0 : next.length - 1] = at;
  return next;
}

/**
 * Rebuild one route, and put every ATR pin it still holds back in its slot.
 *
 * The single door every change to a route's shape goes through — a dragged dot,
 * a fresh drive, a stop added or taken away — so no pin can ever be left behind
 * by one of them. A pin follows only until somebody drags it: moving it is a
 * judgement about where the counter belongs, and nothing the route does
 * afterwards overrules a judgement. The slots are counted over *all* the stops,
 * moved ones included, so a route with three pins divides into quarters however
 * many of those three are being held.
 *
 * Returns the document untouched when the route is gone or the rebuild changed
 * nothing, which is what tells `commit` there is no step to undo.
 */
export function reshapeRoute(
  doc: MapDoc,
  routeId: string,
  next: (route: MapRoute) => MapRoute,
): MapDoc {
  const before = doc.routes.find((route) => route.id === routeId);
  if (!before) return doc;
  const after = next(before);
  if (after === before) return doc;

  const slots = routeStopPositions(after.points, after.stops.length);
  const held = new Map<string, LatLon>();
  after.stops.forEach((stop, index) => {
    const at = slots[index];
    if (!stop.moved && at) held.set(stop.pinId, at);
  });
  const pins = held.size
    ? doc.pins.map((pin) => {
        const at = held.get(pin.id);
        return at ? { ...pin, lat: at.lat, lon: at.lon } : pin;
      })
    : doc.pins;
  return withPins(
    withRoutes(doc, doc.routes.map((route) => (route.id === routeId ? after : route))),
    pins,
  );
}

/** A route's dot dragged to a new place: the end moves, the line's last vertex
 *  goes with it, and the ATR pin re-centres on the stretched line. */
export function dragRouteDot(
  doc: MapDoc,
  routeId: string,
  role: RouteEndRole,
  at: LatLon,
): MapDoc {
  return reshapeRoute(doc, routeId, (route) => {
    const end = { ...route[role], at };
    return {
      ...route,
      ...(role === "beginning" ? { beginning: end } : { ending: end }),
      points: reanchorRouteLine(route.points, role, at),
    };
  });
}

/** A fresh drive swapped in for a route's line, with the ATR pin brought to the
 *  middle of the road it now follows. A route that was standing on a straight
 *  fallback is road-following again, and stops saying otherwise (DEV-382). */
export function applyDrivenRoute(doc: MapDoc, routeId: string, points: LatLon[]): MapDoc {
  return reshapeRoute(doc, routeId, ({ straight: _wasStraight, ...route }) => ({
    ...route,
    points,
  }));
}

/**
 * A route whose drive could not be had, said so on the route itself (DEV-382):
 * its line — the straight connector an import fell back to, or the end a
 * dragged dot stretched out — is drawn dashed and its card says why, rather
 * than passing for a road the router confirmed. Untouched when it already
 * says so, so this costs no step and no save.
 */
export function markRouteStraight(doc: MapDoc, routeId: string): MapDoc {
  const route = doc.routes.find((r) => r.id === routeId);
  if (!route || route.straight) return doc;
  return withRoutes(
    doc,
    doc.routes.map((r) => (r.id === routeId ? { ...r, straight: true } : r)),
  );
}

/**
 * The routes with one stop told that its pin has been moved by hand, or the
 * array untouched when the pin stands on no route — which is every pin that did
 * not come from a route import, and so the common case.
 *
 * From here that route leaves this pin where it was put, and goes on holding
 * its other stops in their slots.
 */
export function markRoutePinMoved(routes: MapRoute[], pinId: string): MapRoute[] {
  const index = routes.findIndex((route) =>
    route.stops.some((stop) => stop.pinId === pinId && !stop.moved),
  );
  if (index < 0) return routes;
  const next = [...routes];
  next[index] = {
    ...next[index],
    stops: next[index].stops.map((stop) =>
      stop.pinId === pinId ? { ...stop, moved: true } : stop,
    ),
  };
  return next;
}

/**
 * The document without these items, whatever kinds they are — the one edit
 * behind deleting a folder of them from the Places panel and closing a file.
 *
 * The rules are the single deletes' rules, applied together: a route goes
 * whole, taking the ATR pins standing on it (see deleteRoute); the run of
 * numbers closes up behind every pin that went, one type at a time (see
 * deletePin); and a route left standing that held one of those pins loses
 * that stop and re-spaces the rest. Done as one pass so the numbering is
 * closed once, over everything that went, rather than once per item with the
 * pins in between shuffling through numbers nobody saw.
 *
 * Hands the document straight back when none of the ids is in it, which is
 * what tells `commit` there is no step to record. Files are not touched here:
 * a folder of items is not a file, and closing a file is its own step.
 */
export function withoutItems(doc: MapDoc, ids: ReadonlySet<string>): MapDoc {
  const routesGoing = doc.routes.filter((route) => ids.has(route.id));
  const pinsGoing = new Set([
    ...ids,
    ...routesGoing.flatMap((route) => route.stops.map((stop) => stop.pinId)),
  ]);
  const drop = <T extends { id: string }>(items: T[], going: ReadonlySet<string>): T[] =>
    items.some((item) => going.has(item.id)) ? items.filter((item) => !going.has(item.id)) : items;

  const gone = doc.pins.filter((pin) => pinsGoing.has(pin.id));
  let next = withPins(
    doc,
    gone.length > 0
      ? closeSeqGaps(drop(doc.pins, pinsGoing), [...new Set(gone.map((pin) => pin.type))])
      : doc.pins,
  );
  next = withPolygons(next, drop(next.polygons, ids));
  next = withPaths(next, drop(next.paths, ids));
  next = withCameras(next, drop(next.cameras, ids));
  next = withIcons(next, drop(next.icons, ids));
  next = withRoutes(next, drop(next.routes, ids));
  for (const route of next.routes) {
    if (!route.stops.some((stop) => pinsGoing.has(stop.pinId))) continue;
    next = reshapeRoute(next, route.id, (standing) => ({
      ...standing,
      stops: standing.stops.filter((stop) => !pinsGoing.has(stop.pinId)),
    }));
  }
  return next;
}

/**
 * The document without these files and folders and everything filed in them
 * (see places.containerContents) — what deleting a folder, closing a file, or
 * deleting one of the arrangement's folders with the analyst's own inside it
 * all come to. The items go the way withoutItems takes them.
 */
function withoutContents(doc: MapDoc, going: ContainerContents): MapDoc {
  const emptied = withoutItems(doc, going.items);
  return withFolders(
    withFiles(emptied, emptied.files.filter((entry) => !going.files.has(entry.id))),
    emptied.folders.filter((entry) => !going.folders.has(entry.id)),
  );
}

/**
 * The document with these items marked as filed by hand — see
 * `Pin.placed`. Routes and icons pair with nothing, so only the four kinds
 * the arrangement pairs are touched; an id that is none of them is left
 * alone. Hands the same document back when nothing changed.
 */
export function withPlaced(doc: MapDoc, ids: ReadonlySet<string>): MapDoc {
  const mark = <T extends { id: string; placed?: boolean }>(items: T[]): T[] =>
    items.some((item) => ids.has(item.id) && !item.placed)
      ? items.map((item) => (ids.has(item.id) && !item.placed ? { ...item, placed: true } : item))
      : items;
  let next = withPins(doc, mark(doc.pins));
  next = withPolygons(next, mark(next.polygons));
  next = withPaths(next, mark(next.paths));
  return withCameras(next, mark(next.cameras));
}

/** How far a dot has to actually move before its route is worth driving again.
 *  Under this a "drag" is a slip on the way to a click, and re-driving would
 *  spend a request swapping the line for the same line. */
const MIN_REROUTE_METRES = 2;

/**
 * How long a pin has to sit still before its pricing mileage is taken again.
 *
 * A drag reports a position every animation frame, and each one restarts this
 * timer, so the router is asked once — when the pin has been put down — rather
 * than sixty times a second on the way there. Long enough to sit out the pause
 * mid-drag when somebody stops to look at where they are; short enough that a
 * number which is briefly wrong is only briefly wrong.
 */
const REMEASURE_SETTLE_MS = 700;

/**
 * The pin nearest this point that carries a number, and so can own a camera —
 * optionally only among the pins carrying one particular number, which is how a
 * label typed by hand is matched back to a pin.
 *
 * A route's ATR pin counts like any other: it is a study location that happens
 * to have been placed by a route, and a camera dropped beside it belongs to it.
 * A route's own dots are not pins at all and never reach here.
 */
export function nearestNumberedPin(
  at: LatLon,
  pins: Pin[],
  names: string[],
  seq?: number,
): { pin: Pin; seq: number } | null {
  let best: { pin: Pin; seq: number } | null = null;
  let bestMetres = Infinity;
  for (let index = 0; index < pins.length; index++) {
    const pin = pins[index];
    const number = visibleSeq(pin, names[index] ?? "");
    if (number === null || (seq !== undefined && number !== seq)) continue;
    const metres = flatDistance(at, pin);
    if (metres < bestMetres) {
      bestMetres = metres;
      best = { pin, seq: number };
    }
  }
  return best;
}

/**
 * What a camera placed at this point is called, and which pin it belongs to.
 *
 * A camera is equipment placed for a particular study location, and the export
 * files it under the pin whose number it carries — CAM-001 goes under ATR-001.
 * So the number comes from the pin it was dropped beside rather than from a
 * counter of its own: place one at ATR-003 and it is CAM-003, filed there with
 * nothing to type. That pin is remembered too, so the label follows it when the
 * list renumbers. The label is editable in the location list for the times the
 * pairing should be something else.
 *
 * With no numbered pin to take one from — an empty map — it counts above the
 * highest CAM already placed instead, and belongs to nothing. Above, not off
 * the count: two cameras wearing one name
 * would be a real ambiguity for whoever opens the file, which counting would
 * produce as soon as one in the middle is deleted.
 */
export function cameraFor(
  at: LatLon,
  pins: Pin[],
  names: string[],
  cameras: MapCamera[],
): { name: string; pinId: string } {
  const owner = nearestNumberedPin(at, pins, names);
  if (owner) return { name: `CAM-${pad(owner.seq)}`, pinId: owner.pin.id };

  const highest = cameras.reduce((top, camera) => {
    const match = /^CAM-(\d+)$/.exec(camera.name.trim());
    return match ? Math.max(top, parseInt(match[1], 10)) : top;
  }, 0);
  return { name: `CAM-${pad(highest + 1)}`, pinId: "" };
}

/**
 * What a freshly placed icon is called: its shape's own name and a number.
 *
 * Numbered per shape rather than across the lot, because that is the count
 * somebody reading the file wants — "Car 3" of the cars, not the third thing
 * placed. Counted above the highest already worn rather than off the length of
 * the list, for the reason CAM names are: two icons sharing a name would be a
 * real ambiguity in Google Earth, and counting would produce one the moment an
 * icon in the middle of the run is deleted.
 *
 * Unlike a camera's, this number files the icon under nothing. It is a label,
 * and typing over it in the location list costs nothing but the label.
 */
export function nextIconName(label: string, icons: MapIcon[]): string {
  const pattern = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)$`);
  const highest = icons.reduce((top, icon) => {
    const match = pattern.exec(icon.name.trim());
    return match ? Math.max(top, parseInt(match[1], 10)) : top;
  }, 0);
  return `${label} ${highest + 1}`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [mapTheme, setMapTheme] = useState<Theme>(initialMapTheme);
  const [mapView, setMapView] = useState<MapView>(initialMapView);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialSidebarCollapsed);
  const [desktopSidebarLayout, setDesktopSidebarLayout] = useState(
    () => window.matchMedia("(min-width: 881px)").matches,
  );
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState("");

  // Temporary Places from the last session in this browser: the files that
  // were open, what they brought, and the state of their checkboxes. Read
  // once, on mount — `useState(loadTemporary)` rather than
  // `useState(loadTemporary())`, which would re-read storage and re-parse
  // every file on every render for a value React would throw away each time.
  const [restoredTemporary] = useState(loadTemporary);
  // The pins, the areas, the cameras, the opened files and the region, held
  // together as one document so that every edit to them is a step the undo
  // control can walk back. Anything that changes them goes through `commit`
  // (see history.ts) rather than a setter. It starts as what Temporary Places
  // held last time — files and contents together, since a file row restored
  // without its contents is a folder over nothing — and My Places is added to
  // it once the server has answered (see below).
  const {
    doc,
    commit: commitEdit,
    updateQuietly: applyQuietly,
    undo,
    redo,
    undoLabel,
    redoLabel,
  } = useMapHistory({
    ...EMPTY_DOC,
    ...restoredTemporary.contents,
    files: restoredTemporary.files,
    folders: restoredTemporary.folders,
    looseTemporary: restoredTemporary.looseTemporary,
  });
  /**
   * Every edit, labelled or quiet, settles the TMC study areas against what
   * it did to the pins before it lands: a square follows the pin it is linked
   * to when the pin is dragged, and goes when the pin is retyped or deleted
   * (see studyArea.settleStudyAreas). Done here, over the one door every edit
   * goes through, rather than in each handler that moves or removes a pin —
   * there are several, and one that forgot would leave a square standing over
   * nothing. Inside the edit, so it is part of the same undo step: taking a
   * drag back puts the square back where it was too. Undo and redo restore
   * snapshots and run no edit, so nothing here runs for them.
   */
  const commit = useCallback(
    (label: string, mutate: DocMutation, options?: CommitOptions) =>
      commitEdit(label, (d) => settleStudyAreas(d, mutate(d)), options),
    [commitEdit],
  );
  const updateQuietly = useCallback(
    (mutate: DocMutation) => applyQuietly((d) => settleStudyAreas(d, mutate(d))),
    [applyQuietly],
  );
  const { pins, polygons, paths, cameras, icons, routes, region } = doc;
  // What is picked out on the map, and so what Delete/Backspace acts on. Only
  // ever one of the three at a time — clicking any of them drops the others —
  // so the key never has to guess which was meant.
  const [selectedPolygonId, setSelectedPolygonId] = useState<string | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [selectedIconId, setSelectedIconId] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  // Which form the next export is written in, once somebody has said. Empty
  // until then and resolved against the config's default at the point of use,
  // the way the armed icon shape is: nothing to seed on config arriving, and
  // nothing to keep in step afterwards.
  //
  // Deliberately not remembered across reloads. Which of the two a file has to
  // be is a fact about who is being sent it, not a preference about how this
  // analyst works, so every session opens on the KMZ that suits almost every
  // recipient rather than on whatever one client needed a fortnight ago.
  const [exportFormat, setExportFormat] = useState<ExportFormat | "">("");

  // The national pricing map: a reference backdrop, not part of the document
  // above, switched from its own entry in the Layers panel a folder or a single
  // placemark at a time (DEV-369). It lives outside `doc` on purpose — that is
  // what keeps it out of the undo history and out of the export, which only
  // ever serialise `doc`.
  //
  // Which of its rows are showing: every one of them off to start, and
  // deliberately not remembered across reloads. It covers the work rather than
  // sitting beside it, so a session should begin on the map you are building,
  // not on a backdrop left up from last time. Only the items are stored, as
  // for the basemap below — a folder's box is worked out from what is in it.
  const [pricingVis, setPricingVis] = useState<LayerState>(PRICING_OFF);
  // Which of its folders have been opened. Every one starts shut, Pricing Map
  // itself included (see pricingMap.pricingRows), so the set starts empty.
  const [pricingOpened, setPricingOpened] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  // Which parts of Google's basemap the Layers panel is showing, and which of its
  // folders are rolled up. Held beside `doc` rather than in it for the same
  // reason the pricing map is: none of it is content, so none of it belongs in
  // the undo history or in the export.
  const [layers, setLayers] = useState<LayerState>(DEFAULT_LAYERS);

  // Folders shut to start. Google's basemap is somewhere you go when it is in
  // the way, which most sessions never need — five rows that way, forty
  // unrolled. Nothing is lost by starting shut: the panel header carries the "n hidden"
  // count, so a basemap with something switched off says so from the strip that
  // is on screen whether or not its tree is.
  const [collapsedLayers, setCollapsedLayers] = useState<ReadonlySet<string>>(
    () =>
      new Set([
        LAYER_GROUP.borders,
        LAYER_GROUP.places,
        LAYER_GROUP.roads,
        LAYER_GROUP.more,
      ]),
  );
  const collapseLayerGroup = (id: string) =>
    setCollapsedLayers((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // ── Places: the files somebody has opened, and what is showing ──────
  //
  // The files themselves are in the document (see MapDoc.files), read back
  // from the last session together with their contents when the history is
  // seeded above. What is kept here is the state of their checkboxes, restored
  // alongside so a row that was unticked comes back unticked rather than
  // springing onto the map. See places.ts.
  const placeFiles = doc.files;
  const [placeVis, setPlaceVis] = useState<LayerState>(restoredTemporary.visibility);
  // Both headings open, and every file under them. There are only ever two
  // headings and a handful of files beneath, so nothing is gained by hiding
  // either — and My Places shut would hide the one thing somebody unrolls this
  // panel to check: whether the file they dragged there actually landed. Earth
  // opens both too. The groups of item rows *inside* a file start shut instead
  // (see places.placesTree), which is why this set is not "what is collapsed"
  // but "what has been flipped from its default" — see layers.isExpanded.
  const [collapsedPlaces, setCollapsedPlaces] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [placesBusy, setPlacesBusy] = useState(false);
  // The last set of files reported as too large to cache, so the warning is
  // said once rather than on every checkbox click. See the save effect below.
  const warnedTooLargeRef = useRef("");
  /**
   * Whether My Places has been read back from the server yet.
   *
   * Autosave stays off until it has, and stays off for good if the read failed.
   * The document starts empty, so a save that ran before the restore — or after
   * one that never arrived — would write that empty document over the analyst's
   * saved work and call it an update. Not saving is recoverable; saving nothing
   * over something is not.
   */
  const myPlacesArmedRef = useRef(false);
  // Which items the map should frame next, under an id that is new every time,
  // so uploading the same file twice frames it twice. See useMapFraming.
  const [fitRequest, setFitRequest] = useState<FitRequest | null>(null);
  /**
   * What the export writes — Google Earth's "Save Place As", which acts on the
   * selected node and everything beneath it.
   *
   * My Places by default: it is the analyst's own work, it is what they came to
   * export, and it is the node Earth's own docs tell you to pick to get all of
   * it. A scope that no longer exists falls back to it — see exportScope below.
   */
  const [exportScopeId, setExportScopeId] = useState<string>(PLACE_ROOT.mine);

  /**
   * The document as the Places panel sees it, and what the panel is hiding.
   *
   * Up here with the other hooks rather than beside the tree they belong to,
   * which is built below the boot-screen return — a hook after a conditional
   * return is a hook that stops being called the moment the branch is taken.
   *
   * Memoized because `hiddenIds` is an effect dependency in MapCanvas: rebuilt
   * every render, it would re-run the visibility pass over every overlay on the
   * map on every keystroke in the pin list.
   */
  const placeDoc: PlaceDoc = useMemo(
    () => ({ pins, polygons, paths, cameras, icons, routes }),
    [pins, polygons, paths, cameras, icons, routes],
  );
  // The document is handed over as the shelf — where everything is filed —
  // since it carries exactly those fields; see places.PlaceShelf.
  const hiddenIds = useMemo(() => hiddenItemIds(doc, placeDoc, placeVis), [doc, placeDoc, placeVis]);
  /**
   * The drive behind the picked pin's mileage, for the map to draw — or null.
   *
   * The picked pin's and nobody else's: a project with a dozen measured pins
   * is a dozen drives, and drawing them all would bury the map under the one
   * thing that is not content. It goes with the reading in every direction —
   * a new reading, a re-measurement after a drag, a clear, an undo, the pin
   * deleted or hidden — because it is derived from the reading and nothing
   * else. Memoized on the reading rather than on the pin, so the line stands
   * still while the pin is renamed around it, and redraws when the reading
   * changes, the pin goes stale, or the row is hidden.
   */
  const measuredPin = pins.find((p) => p.id === selectedPinId);
  const measuredReading = measuredPin?.pricingDistance;
  const measuredStale = measuredPin !== undefined && isPricingDistanceStale(measuredPin);
  const measuredHidden = measuredPin !== undefined && hiddenIds.has(measuredPin.id);
  const measuredRoute = useMemo(
    () =>
      measuredReading && !measuredHidden ? measuredRouteLine(measuredReading, measuredStale) : null,
    [measuredReading, measuredStale, measuredHidden],
  );
  const collapsePlaceGroup = (id: string) =>
    setCollapsedPlaces((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /**
   * The Places panel's rows: the working document under My Places, the opened
   * files under Temporary Places, and a row for every pin, area, path, camera,
   * icon and route beneath its group.
   *
   * Memoized because it is now a row per item rather than a row per kind: a
   * project of several hundred pins is several hundred nodes, each named the
   * way its card is, and rebuilding those on every render of the app for a
   * panel that has not changed would be work for nothing. The tree only moves
   * when the document does.
   */
  const placesRows: LayerNode[] = useMemo(
    () => placesTree(doc, placeDoc, PLACE_TREE_ICONS),
    [doc, placeDoc],
  );
  // Read by the reveal effect below without being a dependency of it: the
  // effect answers a *pick*, and re-running it whenever the tree is rebuilt
  // would pop a group back open every time a name was typed into.
  const placesRowsRef = useRef(placesRows);
  placesRowsRef.current = placesRows;
  /**
   * The map's pick, as a row of the Places tree — or null.
   *
   * Whatever the map has picked — a pin, an area, a path, a camera, an icon;
   * only ever one of them, see selectOnly — named by the row that stands for
   * it. A route is never here because the map has no way to pick one: its line
   * is unclickable scaffolding, and its card in Location details is where it
   * is reached.
   */
  const placeSelectedId =
    (selectedPinId && placeItemNodeId(doc, "pins", selectedPinId)) ||
    (selectedPolygonId && placeItemNodeId(doc, "polygons", selectedPolygonId)) ||
    (selectedPathId && placeItemNodeId(doc, "paths", selectedPathId)) ||
    (selectedCameraId && placeItemNodeId(doc, "cameras", selectedCameraId)) ||
    (selectedIconId && placeItemNodeId(doc, "icons", selectedIconId)) ||
    null;
  /**
   * The picked row of the Places tree, by row id — what the panel lights up,
   * and what Delete acts on when the map has nothing picked.
   *
   * Its own state rather than the map's pick read the other way, because the
   * tree has rows the map cannot pick: a route, a folder of pins, an opened
   * file. Those are picked here alone. Where the map *can* pick the thing a
   * row stands for, the two are kept in step below — a marker clicked on the
   * map lights its row, a row clicked here picks its marker — so there is
   * never a moment when the panel and the map disagree about which pin is
   * meant.
   */
  const [placesPick, setPlacesPick] = useState<string | null>(null);
  // A row the panel is asked to open for renaming — a folder just made, which
  // Earth hands over with its name already selected for typing. A counter
  // rides along so a second folder made in a row is asked for afresh.
  const [placesRename, setPlacesRename] = useState<{ id: string; signal: number } | null>(null);
  // The map's pick leads. A marker picked on the map lights its row; a pick
  // the map has dropped — Esc, a click on the ground, the item deleted — takes
  // its row's light with it. A row the map never held is not the map's to
  // drop: a folder picked in the panel stays picked through a click on the
  // ground.
  useEffect(() => {
    if (placeSelectedId) {
      setPlacesPick(placeSelectedId);
      return;
    }
    setPlacesPick((was) => (was && isMapPickableRow(was) ? null : was));
  }, [placeSelectedId]);
  // A row that has gone from the tree — its item deleted, its folder emptied,
  // its file closed — cannot stay picked. Cleared rather than moved on: what
  // is picked next is the analyst's to say.
  useEffect(() => {
    if (placesPick && !findNode(placesRows, placesPick)) setPlacesPick(null);
  }, [placesRows, placesPick]);
  // Unroll the groups over the map's pick, so the row the panel lights up is
  // one that is actually on screen — Earth opens the branch a picked placemark
  // sits in rather than leaving it shut with the highlight somewhere inside.
  // Answers the pick alone: a group the analyst rolls up afterwards stays
  // rolled up until the next one.
  useEffect(() => {
    if (!placeSelectedId) return;
    setCollapsedPlaces((was) => expandTo(placesRowsRef.current, placeSelectedId, was));
  }, [placeSelectedId]);
  /**
   * Where new work goes — Earth's rule: into the folder you have picked.
   *
   * Everything made from here on — a pin dropped, an area or path drawn, a
   * camera or icon placed, a measurement saved, a file uploaded — is filed
   * here the moment it is made, in the same step: the picked folder, the top
   * of the picked heading, or, with nothing picked, the top of Temporary
   * Places, which is where Earth Pro puts a new placemark and which keeps
   * nothing until it is dragged onto My Places. See places.newItemDestination
   * for how a picked item, group or file is read. The pick survives the tools
   * being armed (a folder is not the map's to drop, see above), so a folder
   * picked once is where a whole afternoon's pins land.
   */
  const newItemsGoTo: PlaceContainer = useMemo(
    () => newItemDestination(placesRows, doc, placesPick),
    [placesRows, doc, placesPick],
  );
  // Deletes whatever row is picked in the Places panel. Filled in below, once
  // the deletes it dispatches to exist; reached through a ref so the key
  // handler can sit above the early return on config.
  const deletePlacePickRef = useRef<() => void>(() => {});
  const [pricingMap, setPricingMap] = useState<ReferenceLayer | null>(null);
  const [pricingMapState, setPricingMapState] = useState<"idle" | "loading" | "missing" | "error">(
    "idle",
  );
  const [pricingMapError, setPricingMapError] = useState("");
  // Whether a fetch is out or has landed. See loadPricingMap for why this
  // cannot be derived from pricingMapState.
  const pricingMapFetchedRef = useRef(false);
  /**
   * The pricing map's tree, from the file: its folders, nested and ordered as
   * the file has them, and every placemark under them. Memoized on the layer,
   * which only ever arrives once — the tree is some sixteen hundred rows.
   */
  const pricingOutline = useMemo(
    () => (pricingMap ? outlinePricingMap(pricingMap) : null),
    [pricingMap],
  );
  // What the map draws of it: every feature of every item the panel has ticked.
  const pricingShown = useMemo(
    () => shownPricingFeatures(pricingOutline, pricingVis),
    [pricingOutline, pricingVis],
  );
  // Pins with a mileage in flight, so their cards can say "Measuring…" rather
  // than sit unchanged for the second OSRM takes to answer. Deliberately not in
  // `doc`: a request that is still out is not a fact about the map, and undoing
  // into or out of one would be meaningless. The reading it produces *is*
  // committed, once, when it lands.
  const [measuringPinIds, setMeasuringPinIds] = useState<Set<string>>(new Set());
  // Latest measurement asked for per pin. An answer that comes back to find a
  // newer token was about a different point, or a position the pin has left.
  const measureSeqRef = useRef(new Map<string, number>());
  // Re-takes one pin's reading against the point it was already measured to.
  // Filled in below, once that work exists; reached through a ref so the effect
  // that watches for a moved pin can sit above the early return on config.
  const remeasureRef = useRef<(pin: Pin) => void>(() => {});

  const [mapsStatus, setMapsStatus] = useState<MapsStatus>("loading");
  const [mapsError, setMapsError] = useState("");
  // The search result the map is marking, if any (DEV-379). Beside `doc`
  // rather than in it, as the pricing map is: a place looked up is somewhere
  // to look, not part of the project, so it never reaches the undo history,
  // the counts, the bulk actions, the save or the export. One at a time — a
  // new pick replaces it — and it goes once the analyst puts something on the
  // map: commitNew (a dropped pin, an area, a path, a camera, an icon),
  // addRoutePin and the three imports clear it. Arming a tool or abandoning a
  // trace adds nothing, so neither does.
  const [searchResult, setSearchResult] = useState<PendingPlace | null>(null);
  // Click-to-place mode: while on, a map click drops a pin at that spot.
  const [dropMode, setDropMode] = useState(false);
  // Draw-polygon mode: while on, clicking the map traces a study-area boundary.
  const [drawMode, setDrawMode] = useState(false);
  // Draw-a-square mode (DEV-381), the polygon tool's other way of working:
  // while on, one click on the map puts down a square area centred there.
  const [squareMode, setSquareMode] = useState(false);
  // Draw-path mode: the same tracing gesture, left open instead of closed.
  const [pathMode, setPathMode] = useState(false);
  // Which colour the next path is traced in — a key from the same palette an
  // OTHER pin picks from. Held for the session rather than per line: a project's
  // lines tend to mean one thing, so the colour picked once is usually the
  // colour wanted next.
  const [pathColor, setPathColor] = useState<PathColor>(DEFAULT_PATH_COLOR);
  // Add-camera mode: while on, a map click places a camera marker at that spot.
  const [cameraMode, setCameraMode] = useState(false);
  // Add-icon mode: while on, a map click places the armed icon at that spot.
  const [iconMode, setIconMode] = useState(false);
  // Which icon the tool is armed with — a shape out of Google Earth's catalogue
  // and a colour out of the app's palette. Held for the session for the reason
  // the path colour above is: several of one icon is the ordinary case, and
  // reopening the picker for each of them would be the tool getting in the way.
  // Seeded from the config so the first one placed is a recognizable placemark
  // rather than whatever happens to sort first.
  const [iconShape, setIconShape] = useState("");
  const [iconColor, setIconColor] = useState("");
  // The Icon dialog. Opened from the tool row, and the only way the two above
  // are chosen — picking an icon and picking its colour are one decision, so
  // they are made in one place.
  const [iconPickerOpen, setIconPickerOpen] = useState(false);

  // ── The ruler ─────────────────────────────────────────────────────────
  //
  // Google Earth Pro's ruler, in this app's clothes: six tabs, each a question
  // the map is measured to answer. Unlike every other tool in the row it places
  // nothing — a measurement is drawn to be read against the ground and then
  // thrown away, unless Save is pressed, which hands it to the ordinary path
  // and area work.
  //
  // Whether the panel is up and which tab it is on are kept apart, so closing
  // the ruler and opening it again comes back to the tab that was in use rather
  // than to Line. Together they make the one value the map is armed with.
  const [rulerOpen, setRulerOpen] = useState(false);
  const [rulerTab, setRulerTab] = useState<RulerShape>("line");
  const rulerShape: RulerShape | null = rulerOpen ? rulerTab : null;
  // What has been clicked, and where the pointer is over the map. The cursor is
  // what makes the readings move as the mouse does; MapCanvas reports it once a
  // frame rather than on every mousemove.
  const [rulerPoints, setRulerPoints] = useState<LatLon[]>([]);
  // Read by the key handlers and by the map's own listeners, which are bound
  // once per armed tab and must not measure against the points that existed
  // when they were bound.
  const rulerPointsRef = useRef(rulerPoints);
  rulerPointsRef.current = rulerPoints;
  const [rulerCursor, setRulerCursor] = useState<LatLon | null>(null);
  // The trace has been ended (right-click, double-click, Enter, or the last
  // point of a fixed-length shape). The rubber band stops following the cursor
  // and the numbers hold still to be read; the next click starts a new one.
  const [rulerDone, setRulerDone] = useState(false);
  // Earth Pro's own checkbox: whether a drag still pans the map while the ruler
  // is armed. On by default, because panning between two ends of a long
  // measurement is the ordinary case.
  const [rulerMouseNav, setRulerMouseNav] = useState(true);
  const [rulerLengthUnit, setRulerLengthUnit] = useState(DEFAULT_LENGTH_UNIT);
  const [rulerAreaUnit, setRulerAreaUnit] = useState(DEFAULT_AREA_UNIT);
  const [rulerShowProfile, setRulerShowProfile] = useState(false);
  // The ground under the measured line, sampled by Google's elevation service.
  // This is what "Ground Length" reads, and what the two terrain tabs measure
  // over; a key without the Elevation API enabled leaves it empty rather than
  // quietly printing the flat length as though it were the real one.
  const [rulerSamples, setRulerSamples] = useState<ElevationSample[]>([]);
  const [rulerGroundState, setRulerGroundState] = useState<GroundState>("idle");
  // What the elevation service actually said when it refused — REQUEST_DENIED,
  // OVER_QUERY_LIMIT and so on. Shown under the friendly sentence, because
  // "turn the API on" is the right advice for one of those and useless for the
  // rest, and the status is the only thing that tells them apart.
  const [rulerGroundError, setRulerGroundError] = useState("");
  const elevationRef = useRef<google.maps.ElevationService | null>(null);
  /**
   * The directions menu, while it is open: what was right-clicked and where.
   *
   * Held here rather than in MapCanvas because what the menu *does* is App's
   * business — it names one end of a drive, and the other end may have been
   * named on a marker the canvas has since forgotten about. The canvas only
   * reports the right-click and the point on screen it happened at.
   */
  const [directionsMenu, setDirectionsMenu] = useState<{
    at: { x: number; y: number };
    point: DirectionsPoint;
  } | null>(null);
  /**
   * The end of a drive already chosen, waiting for the other one.
   *
   * A measurement takes two right-clicks, and this is what sits between them.
   * The role is kept alongside the point because either end can be named first:
   * "Directions from here" on a hub and then "to here" on a pin is a drive
   * *out* of the hub, which is a different journey — and a different list of
   * turns — from the one back.
   *
   * Not in `doc`: half a question is not a fact about the map, and undoing into
   * one would be meaningless.
   */
  const [pendingEnd, setPendingEnd] = useState<{
    end: DirectionsEnd;
    point: DirectionsPoint;
  } | null>(null);

  const [panelOpen, setPanelOpen] = useState(false);
  // Presentation state only: each dock section can remain open independently.
  const [setupOpen, setSetupOpen] = useState(true);
  const [placesOpen, setPlacesOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [focusPinId, setFocusPinId] = useState<string | null>(null);
  const [focusPinSignal, setFocusPinSignal] = useState(0);
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);
  // Street View covers the whole map area, so the app's floating chrome (search
  // card, hints, "show pins" chip) hides while it is up — otherwise it sits on
  // top of the panorama's own back button.
  const [streetViewOpen, setStreetViewOpen] = useState(false);
  // Tracing an area from inside the panorama: the mode, and the corners placed
  // so far. Held here (not in MapCanvas) so the hint bar can count them and the
  // finish/undo controls have something to act on.
  const [streetViewDraw, setStreetViewDraw] = useState(false);
  const [streetViewDraft, setStreetViewDraft] = useState<LatLon[]>([]);
  // Whether the pin drawer was open before a trace hid it, so it can be put back.
  const panelBeforeTraceRef = useRef(false);
  // Ids of pins ticked in the list; the bulk actions over it — set to one
  // study, delete — apply to these and nothing else.
  const [selectedPinIds, setSelectedPinIds] = useState<Set<string>>(new Set());
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>("pins");
  const [uploadState, setUploadState] = useState<UploadState>(IDLE_UPLOAD);
  const [routeUploadState, setRouteUploadState] = useState<RouteUploadState>(IDLE_ROUTE_UPLOAD);
  const [generating, setGenerating] = useState(false);
  // How far a CSV export's lookups have got — "Looking up 3 of 40…" on the
  // export button while they run, "" otherwise (DEV-366).
  const [exportProgress, setExportProgress] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  // The locations of a list just read, while the analyst picks which to load.
  const [locationSelection, setLocationSelection] = useState<LocationSelection | null>(null);
  // Either dialog is a decision waiting to be answered rather than a map, so
  // the map's keyboard shortcuts stand down while one is up (see below).
  const dialogOpen = confirm !== null || locationSelection !== null;
  // The same, for those shortcuts to read at the moment a key is pressed. The
  // effects that unbind them only run once a dialog is already in the page,
  // and a key pressed in between must not reach the map behind it.
  const dialogOpenRef = useRef(dialogOpen);
  dialogOpenRef.current = dialogOpen;
  const [toasts, setToasts] = useState<Toast[]>([]);
  // undefined = the profile lookup is still running.
  const [currentUser, setCurrentUser] = useState<CurrentUser | null | undefined>(undefined);

  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const geocoderRef = useRef<google.maps.Geocoder | null>(null);
  // Removes whatever the map has picked. Filled in below, once the pin and
  // polygon helpers it needs exist.
  const deleteSelectionRef = useRef<() => void>(() => {});
  // The same for Ctrl+Z / Ctrl+Shift+Z, which have to be bound above the early
  // return below while the work they do lives with the rest of the handlers.
  const undoShortcutRef = useRef<() => void>(() => {});
  const redoShortcutRef = useRef<() => void>(() => {});
  // Bumped as each marker drag begins, so the stream of positions one drag
  // reports collapses into a single undo step and the next drag starts another.
  const markerDragSeq = useRef(0);
  // The dot being dragged: which route's end it is, where it started, and the
  // last position it reported. The map tells us the gesture is over in the same
  // tick as that last position, before React has re-rendered with it, so the
  // drop reads where the dot actually landed from here rather than from state.
  const dotDragRef = useRef<{
    routeId: string;
    role: RouteEndRole;
    from: LatLon;
    to: LatLon;
  } | null>(null);
  const dotDragSeq = useRef(0);
  // Latest re-drive asked for per route. An answer that comes back to find a
  // newer token is about a position the dot has since left.
  const rerouteSeqRef = useRef(new Map<string, number>());
  const locationsSectionRef = useRef<HTMLDivElement>(null);
  const exportSectionRef = useRef<HTMLDivElement>(null);
  const [mapTick, setMapTick] = useState(0);
  const toastSeq = useRef(0);
  // Each toast's dismiss timer, until it fires. Cleared if the app goes first,
  // so none outlives the page it was set on — a test's jsdom, torn down within
  // the five seconds, is where one left running shows up.
  const toastTimers = useRef(new Set<number>());
  const sidebarIsCollapsed = sidebarCollapsed && desktopSidebarLayout;

  const toast = useCallback((kind: ToastKind, text: string) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev, { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimers.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
    toastTimers.current.add(timer);
  }, []);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(MAP_THEME_KEY, mapTheme);
  }, [mapTheme]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  /**
   * Remember the opened files and the state of their checkboxes.
   *
   * On every change rather than on the way out. A browser tab has no reliable
   * moment to be told it is closing — beforeunload is skipped outright when the
   * tab is discarded or the machine sleeps — and the one thing this panel
   * promises is that closing the tab is not the same as closing the files.
   *
   * The last row removed clears the record rather than writing an empty one, so
   * a session that opened nothing leaves nothing behind.
   */
  useEffect(() => {
    if (!hasTemporary(doc)) {
      clearTemporary();
      warnedTooLargeRef.current = "";
      return;
    }
    const { dropped } = saveTemporary(doc, placeDoc, placeVis);
    // Said once per set of casualties, not once per checkbox: this effect also
    // runs when a box is ticked, and the same warning on every click would be
    // its own kind of failure.
    const key = dropped.map((file) => file.id).join(",");
    if (key === warnedTooLargeRef.current) return;
    warnedTooLargeRef.current = key;
    if (dropped.length === 0) return;
    toast(
      "info",
      `${dropped.map((file) => file.name).join(", ")} — too large for this browser to remember. Still on the map now; drag them onto My Places to keep them properly.`,
    );
  }, [doc, placeDoc, placeVis, toast]);

  /**
   * Bring My Places back at sign-in.
   *
   * Once, on the way in, before anything is drawn. `saved` is the answer that
   * matters and not whether the document is empty: somebody who cleared their
   * map meant to, and a restore that treated "empty" as "nothing saved" would
   * hand them back the work they had just thrown away.
   *
   * A failure leaves the map empty and autosave disarmed — see myPlacesArmedRef.
   * A session that could not read your work must never be allowed to write over
   * it.
   */
  useEffect(() => {
    let stale = false;
    void fetchMyPlaces()
      .then((mine) => {
        if (stale) return;
        if (mine.saved && mine.document) {
          const restored = mine.document;
          // Added to what Temporary Places has already restored from this
          // browser, not put in its place: the two headings hold different work
          // and a sign-in must not throw away the files sitting in the other.
          updateQuietly((d) => ({
            ...d,
            // Ids are stored, but a row written before they were will have
            // none — and a marker with no id can be neither keyed nor picked.
            // The server settles an ATR color a row written before colors
            // existed lacks, and the location details a row written before
            // those existed lacks; settled here too, for an older server
            // mid-deploy.
            pins: [
              ...d.pins,
              ...restored.pins.map((pin) => withLocationDetails(withAtrColor(withRestoredId(pin)))),
            ],
            polygons: [...d.polygons, ...restored.polygons.map(withRestoredId)],
            paths: [...d.paths, ...restored.paths.map(withRestoredId)],
            cameras: [...d.cameras, ...restored.cameras.map(withRestoredId)],
            icons: [...d.icons, ...restored.icons.map(withRestoredId)],
            routes: [...d.routes, ...restored.routes.map(withRestoredId)],
            // The kept files, as folders over the items above. Everything in
            // this document is under My Places, which is what `home` says.
            files: [
              ...d.files,
              ...restored.files.map((file) => ({ ...file, home: "mine" as const })),
            ],
            // The kept folders, beside whatever Temporary Places restored. A
            // folder written before folders held items holds none.
            folders: [
              ...d.folders,
              ...restored.folders.map((folder) => ({
                ...folder,
                home: "mine" as const,
                items: folder.items ?? [],
              })),
            ],
            region: restored.region || d.region,
            // The names the analyst gave the study folders. A document-level
            // setting, so the kept one wins over whatever this browser's
            // Temporary cache started the session with — there is only one
            // ATR folder to name, and this is the copy that followed them
            // from the last machine they sat at.
            studyFolders: { ...d.studyFolders, ...(restored.studyFolders ?? {}) },
          }));
          setPanelOpen(restored.pins.length > 0);
        }
        myPlacesArmedRef.current = true;
      })
      .catch((err) => {
        if (stale) return;
        toast("error", `Your saved places could not be loaded — ${errText(err)}`);
      });
    return () => {
      stale = true;
    };
  }, [updateQuietly, toast]);

  /**
   * Keep My Places up to date on the server.
   *
   * Debounced, because the document changes on every frame of a marker drag and
   * every keystroke in a name — a write per change would be a few hundred
   * requests for one gesture. The trailing edge is what gets written, which is
   * the state the analyst actually left it in.
   *
   * Whole-document writes rather than a diff: one person owns one row, they are
   * the only writer, and last-write-wins over a whole document is both the
   * simplest rule and the one that cannot leave a half-applied map behind.
   */
  useEffect(() => {
    if (!myPlacesArmedRef.current) return;
    const timer = window.setTimeout(() => {
      // Only what is actually under My Places: its own loose work, and the
      // files kept there. Temporary Places is excluded on purpose — that is the
      // entire difference between the two headings, and it is Earth's own rule
      // for what "Save My Places" writes.
      const kept = scopeContents(PLACE_ROOT.mine, doc, placeDoc);
      void saveMyPlaces({
        ...kept,
        region,
        files: doc.files.filter((file) => file.home === "mine"),
        folders: doc.folders.filter((folder) => folder.home === "mine"),
        // Not scoped to My Places, unlike everything above it: the study
        // folder names belong to the document rather than to either heading,
        // and this is the only place they are kept.
        studyFolders: doc.studyFolders,
      }).catch((err) => {
        // Said, not swallowed: an analyst who thinks their work is saved and is
        // wrong finds out at the next sign-in, which is far too late.
        toast("error", `Could not save your places — ${errText(err)}`);
      });
    }, MY_PLACES_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [doc, placeDoc, region, toast]);

  /**
   * Fetch the pricing map the first time its entry in the Layers panel is
   * opened or ticked, and keep it after that — it is a megabyte or two that
   * changes a few times a year, so putting it away should not throw it away
   * only to re-download it a minute later. A session that never touches the
   * entry never fetches it.
   *
   * A ref rather than a state guard: a fetch started twice in one tick — the
   * row opened and ticked in quick succession — would read the same stale
   * state twice. It is let go again when the fetch finds nothing or fails, so
   * the entry's "Retry" (or simply ticking it again) asks afresh.
   *
   * Whatever goes wrong stays inside the Pricing Map entry, which says so under
   * its row. The rest of the map never waits on it: the basemap's layers, the
   * pins and every tool carry on as if the pricing map had never been asked
   * for. A tick given while the file was arriving is carried over to every row
   * once it lands, and dropped if it never does — a ticked box over nothing
   * would claim the map is showing something it is not.
   */
  const loadPricingMap = useCallback(() => {
    if (pricingMapFetchedRef.current) return;
    pricingMapFetchedRef.current = true;
    setPricingMapState("loading");
    setPricingMapError("");
    fetchReferenceLayer()
      .then((layer) => {
        if (!layer) {
          pricingMapFetchedRef.current = false;
          setPricingMapState("missing");
          setPricingVis(PRICING_OFF);
          return;
        }
        setPricingMap(layer);
        setPricingVis((was) =>
          pricingVisibility(outlinePricingMap(layer), was[PRICING_ROOT] === true),
        );
        setPricingMapState("idle");
      })
      .catch((err: unknown) => {
        pricingMapFetchedRef.current = false;
        setPricingMapState("error");
        setPricingMapError(errText(err));
        setPricingVis(PRICING_OFF);
      });
  }, []);


  useEffect(() => {
    const media = window.matchMedia("(min-width: 881px)");
    const syncLayout = () => setDesktopSidebarLayout(media.matches);
    media.addEventListener("change", syncLayout);
    return () => media.removeEventListener("change", syncLayout);
  }, []);

  const openSidebarSection = (section: "locations" | "export") => {
    setSidebarCollapsed(false);
    setSetupOpen(true);
    window.setTimeout(() => {
      const target = section === "locations" ? locationsSectionRef.current : exportSectionRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 380);
  };

  /**
   * Roll Project Setup up once an import has put something on the map, and
   * unroll Places and Layers into the room it leaves (DEV-375): the file's row
   * is in Places, and the map and its details are what the analyst turns to
   * next. Called by each upload only once its content is on the map — after
   * the location picker's Load and the geocoding behind it — never on a cancel
   * or an import that added nothing, which leave the panels as they were.
   * Rolled up, not taken away: the section stays mounted, so the upload's
   * status line, the region, the filename and the export choices are all
   * still there when its header is clicked open again, and the next import
   * that lands rolls it up again.
   */
  const collapseSetupAfterImport = () => {
    // Focus left on the upload — where the picker hands it back — would go
    // down with the section it sits in. Its header is the nearest thing still
    // on screen, and the way back in.
    if (document.getElementById("setup-panel-body")?.contains(document.activeElement)) {
      document.getElementById("setup-panel-toggle")?.focus();
    }
    setSetupOpen(false);
    setPlacesOpen(true);
    setLayersOpen(true);
  };

  // ── Boot: load config, then Google Maps ─────────────────────────────
  useEffect(() => {
    fetchConfig()
      .then((cfg) => {
        setConfig(cfg);
        // Region starts unselected ("— choose —"); the user must pick one.
        setFileName(cfg.defaultFilenameTemplate);
      })
      .catch((err) => setConfigError(errText(err)));
  }, []);

  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    const fail = (message: string) => {
      if (!cancelled) {
        setMapsStatus("error");
        setMapsError(message);
      }
    };
    loadGoogleMaps(config.googleMapsApiKey, fail)
      .then(() => {
        if (!cancelled) setMapsStatus("ready");
      })
      .catch((err) => fail(errText(err)));
    return () => {
      cancelled = true;
    };
  }, [config]);

  // The signed-in user's AD profile (AuthGate already proved who they are).
  useEffect(() => {
    let cancelled = false;
    fetchCurrentUser().then((user) => {
      if (!cancelled) setCurrentUser(user);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Usage ping once per browser session, under the signed-in AD name.
  useEffect(() => {
    if (!config || currentUser === undefined) return;
    if (sessionStorage.getItem("mappingTool_usagePinged")) return;
    sessionStorage.setItem("mappingTool_usagePinged", "1");
    postUsage(currentUser?.displayName || currentUser?.samAccountName || null);
  }, [config, currentUser]);

  // Close an empty details panel; the independent Places and Layers stay put.
  useEffect(() => {
    if (pins.length === 0 && routes.length === 0 && cameras.length === 0 && icons.length === 0) {
      setPanelOpen(false);
    }
  }, [pins.length, routes.length, cameras.length, icons.length]);

  // Esc leaves whichever click-to-place mode is armed (parity with cancelling a
  // search pick) and drops whatever is picked. The modes are mutually exclusive
  // — turning one on clears the others so the map only ever has one click
  // behaviour bound.
  const anyMapMode =
    dropMode || drawMode || squareMode || pathMode || cameraMode || iconMode || rulerOpen;
  const anyMapSelection =
    selectedPolygonId ||
    selectedPinId ||
    selectedPathId ||
    selectedCameraId ||
    selectedIconId;
  useEffect(() => {
    // A half-named drive is backed out of the same way an armed tool is, so Esc
    // has to be listening whenever one is waiting — even with nothing picked
    // and no mode on, which is the ordinary state to be in between the two
    // right-clicks. (The menu itself swallows the first Esc while it is open,
    // so one press closes the menu and the next abandons the drive.) A row
    // picked in the Places panel is dropped by the same key, so a folder
    // picked there is let go of the way a marker is.
    if (!anyMapMode && !anyMapSelection && !pendingEnd && !placesPick) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // The ruler takes Esc in two steps, the way the tools menu does: the
        // first press throws the measurement away and leaves the panel up
        // ready for the next one, and only a press with nothing measured puts
        // the ruler itself away. A stray Esc mid-project should not cost the
        // panel and the numbers in one go.
        if (rulerOpen && rulerPointsRef.current.length > 0) {
          clearRuler();
          return;
        }
        setRulerOpen(false);
        setDropMode(false);
        setDrawMode(false);
        setSquareMode(false);
        setPathMode(false);
        setCameraMode(false);
        setIconMode(false);
        setPendingEnd(null);
        setSelectedPolygonId(null);
        setSelectedPinId(null);
        setSelectedPathId(null);
        setSelectedCameraId(null);
        setSelectedIconId(null);
        setPlacesPick(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // clearRuler is stable enough for this — it only calls setters — and the
    // points it decides against are read through a ref, so the listener never
    // needs rebinding as a measurement grows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyMapMode, anyMapSelection, pendingEnd, rulerOpen, placesPick]);

  // Delete/Backspace removes what is picked on the map — the same gesture in
  // both directions, so nothing needs a button of its own. The work itself sits
  // further down the component, reached through a ref so this can stay above the
  // early return that guards on config.
  //
  // Text entry always wins: the pin drawer is full of name and label fields, and
  // Backspace there must edit the text, not delete the pin behind it. A dialog
  // takes the key for the same reason.
  useEffect(() => {
    if (dialogOpen || !anyMapSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (dialogOpenRef.current || isTextEntry(event.target)) return;
      event.preventDefault();
      deleteSelectionRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, anyMapSelection]);

  // The same key over a row picked in the Places panel that the map holds no
  // pick for — a route, a folder of pins, an opened file. Bound only while the
  // map has nothing picked, so a pin picked in both places is deleted once, by
  // the handler above, and never twice.
  useEffect(() => {
    if (dialogOpen || anyMapSelection || !placesPick) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (dialogOpenRef.current || isTextEntry(event.target)) return;
      event.preventDefault();
      deletePlacePickRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, anyMapSelection, placesPick]);

  // Ctrl+Z walks the map back a step, Ctrl+Shift+Z (or Ctrl+Y, for the Windows
  // habit) forward again. Bound on the window, so the same guards the Delete
  // shortcut needs apply:
  //
  // Text entry wins — a name field has its own undo stack, and taking Ctrl+Z
  // away from it to remove a pin somewhere else would be startling. So does a
  // dialog, which is a decision waiting to be answered rather than a map.
  //
  // The drawing modes are left to MapCanvas: while a shape is being traced,
  // Ctrl+Z takes back the last corner placed, which is what "undo" means in the
  // middle of a gesture. The Street View trace is the same idea, handled below,
  // and so is the ruler — a measurement being taken owns the key for as long as
  // it is being taken.
  useEffect(() => {
    if (dialogOpen || drawMode || pathMode || rulerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      if (dialogOpenRef.current || isTextEntry(event.target)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) redoShortcutRef.current();
      else undoShortcutRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, drawMode, pathMode, rulerOpen]);

  // Esc also backs out of Street View, so there is always a way home from the
  // panorama even if its own back button is obscured.
  useEffect(() => {
    if (!streetViewOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        mapInstanceRef.current?.getStreetView().setVisible(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [streetViewOpen]);

  // Picking one drops the others, so Delete is never ambiguous. Written as one
  // setter over all four rather than four that each clear the rest — that shape
  // grew a line per pair, and the next thing the map can hold would grow four
  // more.
  const selectOnly = (
    kind: "pin" | "polygon" | "path" | "camera" | "icon" | null,
    id: string | null,
  ) => {
    const only = (mine: typeof kind) => (kind === mine ? id : null);
    setSelectedPinId(only("pin"));
    setSelectedPolygonId(only("polygon"));
    setSelectedPathId(only("path"));
    setSelectedCameraId(only("camera"));
    setSelectedIconId(only("icon"));
  };

  const clearMapSelection = () => selectOnly(null, null);
  const selectPin = (id: string | null) => selectOnly(id ? "pin" : null, id);
  const selectPolygon = (id: string | null) => selectOnly(id ? "polygon" : null, id);
  const selectPath = (id: string | null) => selectOnly(id ? "path" : null, id);
  const selectCamera = (id: string | null) => selectOnly(id ? "camera" : null, id);
  const selectIcon = (id: string | null) => selectOnly(id ? "icon" : null, id);

  // ── Taking a measurement ──────────────────────────────────────────────
  //
  // The map reports the gesture; what it means is decided here, so MapCanvas
  // never has to know how many points a tab takes or what ends a trace.

  /** Throw the measurement away, leaving the ruler armed for the next one. */
  const clearRuler = () => {
    setRulerPoints([]);
    setRulerCursor(null);
    setRulerDone(false);
    setRulerSamples([]);
    setRulerGroundState("idle");
  };

  /**
   * A click on the map.
   *
   * A finished measurement is not added to — the next click starts a fresh one,
   * which is how Earth Pro behaves and the only reading of a click that does
   * not slowly turn a two-point line into a fourteen-point one. A tab with a
   * fixed number of points (Line, Circle) finishes itself on the last of them.
   */
  const addRulerPoint = (point: LatLon) => {
    if (!rulerShape) return;
    if (rulerDone) {
      setRulerPoints([point]);
      setRulerDone(false);
      return;
    }
    const limit = rulerShapeInfo(rulerShape).points;
    const points = [...rulerPointsRef.current, point];
    setRulerPoints(points);
    if (limit > 0 && points.length >= limit) setRulerDone(true);
  };

  /** Right-click, double-click or Enter: that is the end of the shape. The
   *  points a double-click dropped on the spot it ended at go with it. */
  const finishRuler = () => {
    if (rulerPointsRef.current.length === 0) return;
    setRulerPoints(withoutTrailingDuplicates);
    setRulerDone(true);
    setRulerCursor(null);
  };

  /** Ctrl+Z during a trace: take back the point just placed. */
  const undoRulerPoint = () => {
    setRulerPoints((points) => points.slice(0, -1));
    setRulerDone(false);
  };

  /**
   * Keep the measurement.
   *
   * It becomes an ordinary area or path — the same call a shape traced by hand
   * makes, so it lands in the undo history, the Places tree and the export with
   * nothing about it marked out as having come from the ruler. That is Earth
   * Pro's bargain too: Save puts the measured line in My Places as a path, and
   * from then on it is a path.
   *
   * A circle is the one that has to be converted: the app stores areas as
   * rings, so the measured radius is walked round into one.
   */
  const saveRulerMeasurement = () => {
    const shape = rulerShape;
    const points = rulerPointsRef.current;
    if (!shape || !canSaveRuler(shape, points)) return;
    if (shape === "circle") {
      addPolygon(circleRing(points[0], distanceMetres(points[0], points[1])));
      toast("success", "Measured circle saved as an area.");
    } else if (isClosedShape(shape)) {
      addPolygon(points);
      toast("success", "Measured shape saved as an area.");
    } else {
      addPath(points);
      toast("success", "Measured line saved as a path.");
    }
  };

  /** Switching tabs starts again: the same clicks mean a different shape, and
   *  three corners of a polygon are not the first three points of a circle.
   *  Clicking the tab already showing is not a switch and costs nothing. */
  const pickRulerTab = (shape: RulerShape) => {
    if (shape === rulerTab) return;
    setRulerTab(shape);
    clearRuler();
  };

  /**
   * Read the ground under the measured line.
   *
   * Only the points actually clicked are sampled, never the rubber band: this
   * is a network call, and asking it a question per mousemove would be a
   * request every frame for an answer nobody has finished pointing at yet. So a
   * ground reading lands with the click that completes the segment, which is
   * also when it is worth reading.
   *
   * The tabs that ask are the ones that have something to say with the answer —
   * Line's second row, the two terrain tabs' only rows, and Path when the
   * profile has been asked for. Circle never does: a radius is a radius.
   */
  useEffect(() => {
    const shape = rulerShape;
    const wanted =
      shape !== null &&
      mapsStatus === "ready" &&
      (shape === "line" ||
        rulerShapeInfo(shape).needsElevation ||
        (shape === "path" && rulerShowProfile));
    if (!wanted || rulerPoints.length < 2) {
      // A fresh empty array on every pass would re-render for nothing; the
      // samples are only actually cleared when there are some.
      setRulerSamples((current) => (current.length === 0 ? current : []));
      setRulerGroundState("idle");
      return;
    }
    // A ring is measured all the way round, so the closing edge is part of the
    // climb — the perimeter it feeds includes that edge too.
    const walk = isClosedShape(shape) ? [...rulerPoints, rulerPoints[0]] : rulerPoints;
    let cancelled = false;
    setRulerGroundState("measuring");
    elevationRef.current ??= new google.maps.ElevationService();
    elevationRef.current
      .getElevationAlongPath({
        path: walk.map((point) => ({ lat: point.lat, lng: point.lon })),
        samples: RULER_ELEVATION_SAMPLES,
      })
      .then((response) => {
        if (cancelled) return;
        const samples = (response.results ?? []).flatMap((result) =>
          result.location
            ? [
                {
                  point: { lat: result.location.lat(), lon: result.location.lng() },
                  metres: result.elevation,
                },
              ]
            : [],
        );
        setRulerSamples(samples);
        setRulerGroundError("");
        setRulerGroundState(samples.length >= 2 ? "ready" : "unavailable");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // Almost always the Elevation API not being enabled for this key. The
        // panel says so rather than printing the flat length as though the
        // terrain had been taken into account — and repeats what the service
        // said, so the cases that are not that are diagnosable.
        const said = error instanceof Error ? error.message : String(error);
        console.error("Ruler: elevation lookup failed —", said);
        setRulerGroundError(said);
        setRulerSamples([]);
        setRulerGroundState("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [rulerShape, rulerPoints, rulerShowProfile, mapsStatus]);

  /**
   * The terrain-following length of what has been measured, once the ground
   * under it is known, and the shape that ground makes.
   *
   * Both memoised against the samples: they walk a couple of hundred points,
   * and while a measurement is open this component re-renders once a frame to
   * follow the cursor — which does not move the ground.
   */
  const rulerGround = useMemo(
    () =>
      rulerGroundState === "ready" && rulerSamples.length >= 2
        ? slopeLengthMetres(rulerSamples)
        : null,
    [rulerGroundState, rulerSamples],
  );
  const rulerProfile = useMemo(() => elevationProfile(rulerSamples), [rulerSamples]);

  // Areas stop taking clicks while placing or drawing, so a pick made before a
  // mode would be stranded — drop it as the mode comes on, pin and camera
  // included, so Delete can't act on something the map no longer shows as
  // picked. Arming one mode disarms the others: the map binds one click
  // behaviour at a time.
  //
  // Asking for directions is not among them — it is a right-click, which takes
  // nothing away from a left-click and so needs no mode to be entered. A drive
  // half named survives a tool being armed for the same reason.
  const armMode = (
    mode: "drop" | "draw" | "square" | "path" | "camera" | "icon" | "ruler",
  ) => {
    setDropMode((on) => mode === "drop" && !on);
    setDrawMode((on) => mode === "draw" && !on);
    setSquareMode((on) => mode === "square" && !on);
    setPathMode((on) => mode === "path" && !on);
    setCameraMode((on) => mode === "camera" && !on);
    setIconMode((on) => mode === "icon" && !on);
    // The ruler goes with them: it binds the same map click every other tool
    // does, so two of them armed at once would be one click doing two things.
    // A measurement does not survive the tool being put away — it is a question
    // asked of the map, and there is nothing to come back to.
    const rulerNext = mode === "ruler" && !rulerOpen;
    setRulerOpen(rulerNext);
    if (!rulerNext) clearRuler();
    clearMapSelection();
  };
  const toggleDropMode = () => armMode("drop");
  const toggleDrawMode = () => armMode("draw");
  const toggleSquareMode = () => armMode("square");
  const togglePathMode = () => armMode("path");
  const toggleCameraMode = () => armMode("camera");
  const toggleRuler = () => armMode("ruler");

  // Picking a colour arms the path tool with it. Deliberately not a toggle the
  // way the tool row is: picking the colour already armed means "draw in it",
  // not "stop drawing", and a colour picked mid-trace changes the line being
  // drawn rather than abandoning it.
  const armPathColor = (color: PathColor) => {
    setPathColor(color);
    if (!pathMode) armMode("path");
  };

  const getMap = useCallback(() => mapInstanceRef.current, []);
  const handleMapReady = useCallback((map: google.maps.Map) => {
    mapInstanceRef.current = map;
    setMapTick((n) => n + 1);
  }, []);

  // Drop ids for pins that were deleted, cleared or replaced so the selection
  // (and its count / "select all" state) never references a pin that is gone.
  // Must sit above the early return below so the hook order stays stable.
  useEffect(() => {
    setSelectedPinIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(pins.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => (live.has(id) ? next.add(id) : (changed = true)));
      return changed ? next : prev;
    });
  }, [pins]);

  /**
   * Take a pricing reading again once the pin it belongs to has moved.
   *
   * A mileage is about *where the pin is*, so it has to follow the pin — a
   * counter dragged onto the right kerb, or re-spaced by the route it stands
   * on, is a different distance from the hub than it was, and a number left
   * standing at what it used to be is worse than no number.
   *
   * Written as a watch on the pins rather than as something the drag calls,
   * because a pin moves in more ways than one: dragged on the map, re-spaced
   * when another counter joins its route, put back by an undo. All of them
   * land here, so none of them can be the one that was forgotten.
   *
   * The settle window is what makes that affordable. A drag reports a position
   * every animation frame and each one re-runs this effect, whose cleanup
   * cancels the timer the last frame set — so nothing is asked of the router
   * until the pin has been still for a moment, and one drag across three
   * counties costs one request rather than three hundred.
   *
   * Either end counts as having moved. A pin-to-pin reading is about the gap
   * between two pins, and a gap changes just as much when the far pin is
   * dragged — a hub cannot move, which is why watching the near end alone was
   * enough until pins could be measured to each other. Both are checked here,
   * as one list, so a drag that moves both ends of the same reading still
   * spends one request on it.
   */
  useEffect(() => {
    const at = new Map(pins.map((pin) => [pin.id, pin]));
    // Where the far end stands now — undefined when it is a hub, or a pin that
    // has since been deleted, and in both cases only the near end can be stale.
    const refNow = (pin: Pin): Pin | undefined => {
      const refPinId = pin.pricingDistance?.refPinId;
      return refPinId === undefined ? undefined : at.get(refPinId);
    };
    const moved = pins.filter((pin) => {
      if (measuringPinIds.has(pin.id) || !pin.pricingDistance) return false;
      if (isPricingDistanceStale(pin)) return true;
      const target = refNow(pin);
      return (
        target !== undefined &&
        straightLineMetres(pin.pricingDistance.refAt, target) > STALE_AFTER_METRES
      );
    });
    if (moved.length === 0) return;
    const timer = window.setTimeout(() => {
      moved.forEach((pin) => remeasureRef.current(pin));
    }, REMEASURE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [pins, measuringPinIds]);

  // Same for the picked area: a delete, an import or a clear-all leaves the
  // selection pointing at an area that no longer exists.
  useEffect(() => {
    setSelectedPolygonId((prev) =>
      prev && !polygons.some((p) => p.id === prev) ? null : prev,
    );
  }, [polygons]);

  // And the same for a half-named drive whose chosen end was one of the user's
  // pins: deleted, cleared away or replaced by an import, it would otherwise
  // leave the map waiting to be told the other end of a journey that has lost
  // its first. A hub end survives all of this — it belongs to the backdrop.
  useEffect(() => {
    setPendingEnd((prev) =>
      prev?.point.pinId !== undefined && !pins.some((p) => p.id === prev.point.pinId)
        ? null
        : prev,
    );
  }, [pins]);

  // And for the picked pin, which its own Delete press is the usual way to lose.
  useEffect(() => {
    setSelectedPinId((prev) => (prev && !pins.some((p) => p.id === prev) ? null : prev));
  }, [pins]);

  // And the picked path and camera.
  useEffect(() => {
    setSelectedPathId((prev) => (prev && !paths.some((p) => p.id === prev) ? null : prev));
  }, [paths]);

  useEffect(() => {
    setSelectedCameraId((prev) =>
      prev && !cameras.some((c) => c.id === prev) ? null : prev,
    );
  }, [cameras]);

  useEffect(() => {
    setSelectedIconId((prev) => (prev && !icons.some((i) => i.id === prev) ? null : prev));
  }, [icons]);

  /**
   * The pricing map's rows in the Layers panel — built once per file, since
   * there are some sixteen hundred of them and nothing about them changes
   * until the file does. The ticks live in `pricingVis`, not in the rows.
   */
  const pricingChildren = useMemo(
    () => (pricingOutline ? pricingRows(pricingOutline.entries, PRICING_TREE_ICONS) : undefined),
    [pricingOutline],
  );
  /**
   * The Pricing Map entry of the Layers panel (DEV-369): where the pricing map
   * is switched now that it no longer has a button of its own on the toolbar.
   *
   * The row stands for the whole file. Before the file has been fetched it is
   * the only row there is — opening or ticking it is what fetches it — and it
   * says under itself what is happening: loading, no file installed, or a file
   * that could not be read, with the way to try again. Once the file is here
   * the row holds its folders, every one of them shut and everything in them
   * off, until the analyst opens and ticks what they want.
   */
  const pricingRoot: LayerNode = useMemo(() => {
    const empty = pricingChildren !== undefined && pricingChildren.length === 0;
    const unavailable = pricingMapState === "missing" || empty;
    const retry = (label: string) => (
      <button type="button" className="pricing-status-action" onClick={loadPricingMap}>
        {label}
      </button>
    );
    const status =
      pricingMapState === "loading" ? (
        <p className="pricing-status" role="status">
          <IconSpinner size={12} />
          <span>Loading the pricing map…</span>
        </p>
      ) : pricingMapState === "missing" ? (
        <p className="pricing-status" role="status">
          <IconInfo size={12} />
          <span>No pricing map file found in national_pricing_map/.</span>
          {retry("Check again")}
        </p>
      ) : pricingMapState === "error" ? (
        <p className="pricing-status is-error" role="alert">
          <IconAlert size={12} />
          <span>The pricing map could not be loaded: {pricingMapError}</span>
          {retry("Retry")}
        </p>
      ) : empty ? (
        <p className="pricing-status" role="status">
          <IconInfo size={12} />
          <span>The pricing map file has nothing in it to draw.</span>
        </p>
      ) : undefined;
    return {
      id: PRICING_ROOT,
      label: "Pricing Map",
      icon:
        pricingMapState === "loading" ? (
          <IconSpinner size={13} />
        ) : pricingMapState === "error" ? (
          <IconAlert size={13} />
        ) : (
          <IconLayers size={13} />
        ),
      hint: `${pricingOutline?.title || "The national pricing map"} — reference only, never exported`,
      collapsedByDefault: true,
      wrapNames: true,
      expandable: !unavailable,
      disabled: unavailable,
      status,
      children: pricingChildren,
    };
  }, [pricingChildren, pricingOutline, pricingMapState, pricingMapError, loadPricingMap]);
  // The Layers panel draws Google's basemap and the pricing map as one tree,
  // Earth's way — each a database of its own at the top of it — while the two
  // stay apart everywhere else: the basemap's switches restyle Google's map,
  // the pricing map's pick overlays, and neither is handed the other's.
  const layersPanelState = useMemo(() => ({ ...layers, ...pricingVis }), [layers, pricingVis]);
  const layersPanelFlipped = useMemo(
    () => new Set([...collapsedLayers, ...pricingOpened]),
    [collapsedLayers, pricingOpened],
  );

  if (!config) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <div className="brand-mark brand-mark-lg">
            <IconPin size={22} />
          </div>
          {configError ? (
            <>
              <IconAlert size={20} />
              <strong>Backend unreachable</strong>
              <p>{configError}</p>
              <p className="hint">
                Start the API (docker compose up, or uvicorn app.main:app) and reload.
              </p>
              <button className="btn btn-primary" onClick={() => location.reload()}>
                Retry
              </button>
            </>
          ) : (
            <>
              <IconSpinner size={20} />
              <span>Loading configuration…</span>
            </>
          )}
        </div>
      </div>
    );
  }

  const regionInfo = config.regions.find((r) => r.key === region) ?? null;
  const counts = countByType(pins);
  const names = buildNames(pins);

  // What the icon tool is armed with. Falls back to the catalogue's own default
  // rather than being seeded into state on config arriving: there is nothing to
  // keep in step this way, and the tool is armed and ready before the picker has
  // ever been opened.
  const armedShape =
    config.iconShapes.find((s) => s.key === (iconShape || config.defaultIconShape)) ??
    config.iconShapes[0] ??
    null;
  const armedColor = iconColor || config.defaultIconColor;

  // And which form the export takes, resolved the same way: what was picked, or
  // the default the backend serves until something is.
  const outFormat: ExportFormat = exportFormat || config.defaultExportFormat;

  /**
   * The Layers panel: Google's map, not ours.
   *
   * Google Earth's own Layers tree, as far as the Maps JavaScript API can
   * follow it — the row names are Earth's where the layer exists here, because
   * an analyst who knows Earth should not have to learn a second vocabulary for
   * the same switch. Four of Earth's rows are missing rather than faked: Photos,
   * 3D Buildings, Weather and Gallery are datasets the Earth client streams and
   * the JavaScript API has no handle on, and a checkbox that could never do
   * anything would be worse than no row at all.
   *
   * What the rows do live in basemap.ts, not here. This is the panel; that is
   * the translation into Google's style rules and overlay classes.
   */
  const basemapTree: LayerNode[] = [
    {
      id: LAYER_GROUP.basemap,
      label: "Primary Database",
      icon: <IconFolder size={13} />,
      children: [
        {
          id: LAYER_GROUP.borders,
          label: "Borders and Labels",
          icon: <IconFolder size={13} />,
          children: [
            { id: BASE_LAYER.borders, label: "Borders", icon: <IconBorder size={13} /> },
            { id: BASE_LAYER.placeNames, label: "Place names", icon: <IconTag size={13} /> },
          ],
        },
        {
          id: LAYER_GROUP.places,
          label: "Places",
          icon: <IconFolder size={13} />,
          hint: "Google's own points of interest — not your pins",
          children: [
            { id: BASE_LAYER.poiBusiness, label: "Businesses", icon: <IconTag size={13} /> },
            { id: BASE_LAYER.poiPark, label: "Parks", icon: <IconTag size={13} /> },
            { id: BASE_LAYER.poiSchool, label: "Schools", icon: <IconTag size={13} /> },
            { id: BASE_LAYER.poiMedical, label: "Hospitals", icon: <IconTag size={13} /> },
          ],
        },
        {
          id: LAYER_GROUP.roads,
          label: "Roads",
          icon: <IconFolder size={13} />,
          children: [
            { id: BASE_LAYER.roadHighway, label: "Highways", icon: <IconRoad size={13} /> },
            { id: BASE_LAYER.roadArterial, label: "Arterial roads", icon: <IconRoad size={13} /> },
            { id: BASE_LAYER.roadLocal, label: "Local roads", icon: <IconRoad size={13} /> },
            { id: BASE_LAYER.roadNames, label: "Road names", icon: <IconTag size={13} /> },
          ],
        },
        {
          id: LAYER_GROUP.more,
          label: "More",
          icon: <IconFolder size={13} />,
          children: [
            {
              id: BASE_LAYER.traffic,
              label: "Traffic",
              icon: <IconRoad size={13} />,
              hint: "Google's live traffic speeds, drawn over the roads",
            },
            {
              id: BASE_LAYER.transit,
              label: "Transit",
              icon: <IconRoad size={13} />,
              hint: "Bus and rail lines",
            },
            {
              id: BASE_LAYER.bicycling,
              label: "Bicycle routes",
              icon: <IconRoad size={13} />,
              hint: "Cycle lanes and trails",
            },
          ],
        },
        {
          id: BASE_LAYER.terrain,
          label: "Terrain",
          icon: <IconTerrain size={13} />,
          // Shaded relief is a different base tile set, not a feature switched
          // off on this one — so over satellite imagery, which is a photograph
          // of the ground already, there is nothing for it to do.
          disabled: mapView === "satellite",
          hint:
            mapView === "satellite"
              ? "Switch the map to Map view — satellite imagery already shows the ground"
              : "Shaded relief under the road map",
        },
      ],
    },
  ];
  /**
   * What can be exported, and which of those is chosen.
   *
   * The scope falls back to the first available whenever the chosen one is
   * gone: closing the file you were about to export must not leave the button
   * pointed at a node that no longer exists.
   */
  const scopeChoices = exportScopes(doc, placeDoc);
  const exportScope =
    scopeChoices.find((scope) => scope.id === exportScopeId) ?? scopeChoices[0] ?? null;

  // Whether there is anything to export. Pins are the usual content, but a map
  // carrying only cameras — a job that is nothing but equipment placements — is
  // still a map worth a KMZ, so they unlock the export the same way pins do.
  const mapHasContent =
    pins.length > 0 ||
    cameras.length > 0 ||
    icons.length > 0 ||
    polygons.length > 0 ||
    paths.length > 0;
  const userLabel = currentUser?.displayName || currentUser?.samAccountName || "";

  // ── Pin operations ──────────────────────────────────────────────────
  // What a pin is called in the undo control ("Undo deleting TMC-001") — the
  // same name the map and the list show it under.
  const pinName = (id: string): string => {
    const index = pins.findIndex((p) => p.id === id);
    return index >= 0 ? names[index] : "pin";
  };

  /**
   * A commit that can renumber the pins, and so has to bring the cameras with
   * it — retyping a TMC-001 to ATR sends it to the end of the ATR run, and the
   * CAM-001 placed at it has to become CAM-002 or it files under whichever pin
   * has inherited 001. Every edit that touches a pin's number goes through here
   * rather than `commit`, in the same step, so the two can never come apart.
   */
  const commitPins = (label: string, mutate: DocMutation, options?: CommitOptions) => {
    commit(
      label,
      (d) => {
        const next = mutate(d);
        return withCameras(next, followPinNumbers(next.pins, next.cameras));
      },
      options,
    );
  };

  /**
   * A step that makes something — a pin, an area, a camera, an icon — with
   * the new thing filed where new work goes (see newItemsGoTo), in the same
   * step: one undo takes the item and its filing away together, and the
   * folder it went into stays. `ids` names what `mutate` adds. Nothing is
   * filed when the edit changed nothing, since there is then nothing to file.
   *
   * Made with a row picked, the thing is *placed*: the analyst chose where it
   * goes, so the arrangement keeps it there rather than sending it after a
   * pin in some other folder (see arrangement.ts). Made with nothing picked
   * it is free to follow its pin anywhere under its heading.
   *
   * `settle` finishes the new thing once it is filed, in the same step — for
   * what depends on where it landed, such as the pin an area is made under.
   *
   * Something placed is also what retires a search result's marker (DEV-379):
   * every pin, area, path, camera and icon made by hand comes through here.
   */
  const commitNew = (
    label: string,
    ids: string[],
    mutate: DocMutation,
    options?: CommitOptions,
    settle?: DocMutation,
  ) => {
    const into = newItemsGoTo;
    const placed = placesPick !== null;
    commit(
      label,
      (d) => {
        const next = mutate(d);
        if (next === d) return d;
        const filed = fileItemsInto(next, into, ids);
        const done = placed ? withPlaced(filed, new Set(ids)) : filed;
        return settle ? settle(done) : done;
      },
      options,
    );
    setSearchResult(null);
  };

  // One field on one card. Keyed per pin *and* per field, so a name typed
  // letter by letter is one undo step while the type change after it is another.
  const patchPin = (id: string, patch: Partial<Pin>) => {
    commitPins(
      `editing ${pinName(id)}`,
      (d) => withPins(d, d.pins.map((p) => (p.id === id ? { ...p, ...patch } : p))),
      { coalesceKey: `field:${id}:${Object.keys(patch).join(",")}` },
    );
  };

  /**
   * Ask the router how far one pin is from one point, and put the answer on
   * that pin's card.
   *
   * The one door both readings go through — the one an analyst asks for by
   * clicking a hub, and the one the app takes again by itself when the pin has
   * moved out from under an earlier answer. They differ only in whether the
   * result is a step in the history, which is what `announce` decides:
   *
   * - Clicked, it is something the user did, so it is a labelled step and a
   *   fallback to the straight line is worth saying out loud.
   * - Re-taken after a move, it is a consequence of the drag rather than a
   *   second thing the user did — the drag is already the undo step, and
   *   undoing it puts back both the position and the reading that went with
   *   it. So it lands quietly, and it does not toast: a pin dragged around a
   *   county with no route to the hub would otherwise raise the same notice
   *   over and over.
   *
   * Either way the answer is written when it lands, not when it is asked for:
   * the drive is fetched and the straight line is only the fallback, so
   * writing up front would put a number on the card that the next second
   * replaces. Until then the card says it is measuring, out of state that is
   * deliberately not the document.
   */
  const takePricingReading = async (
    pin: Pin,
    point: { name: string; lat: number; lon: number; pinId?: string },
    run: PricingDistance["run"],
    announce: boolean,
  ) => {
    const pinAt: LatLon = { lat: pin.lat, lon: pin.lon };
    const label = point.name.trim() || (point.pinId ? "that pin" : "that pricing point");
    // Said the way it was asked for, so the step in the undo list reads like the
    // journey and not like the storage: a drive out of a hub is "measuring
    // Hartford to TMC-001", even though the reading it produces hangs off the
    // pin at the far end, because that is the only end that is ours.
    const journey =
      run === "pin-to-ref"
        ? `${pinName(pin.id)} to ${label}`
        : `${label} to ${pinName(pin.id)}`;

    const token = (measureSeqRef.current.get(pin.id) ?? 0) + 1;
    measureSeqRef.current.set(pin.id, token);
    setMeasuringPinIds((prev) => new Set(prev).add(pin.id));

    const driven = await measurePricingDistance(pinAt, point, run);
    // What the reading this one replaces already knew. An address is an answer
    // about a coordinate rather than about an end of a journey, so either end
    // of the old reading can answer for either end of the new one: the same pin
    // priced against a second hub, the same drive taken the other way round,
    // and the way back from the pin that was just measured to are all the same
    // two points asked about again. Only a point that has moved is a question
    // Google has not already been asked.
    const known = pin.pricingDistance;
    const remembered = (at: LatLon): string => {
      if (known?.pinAddress && sameSpot(known.pinAt, at)) return known.pinAddress;
      if (known?.refAddress && sameSpot(known.refAt, at)) return known.refAddress;
      return "";
    };
    const pinAddress = remembered(pinAt);
    // Only a far end that is a pin is worth an address at all — a hub is named
    // for its town already. Same rule the panel reads by; see `refPlaceText`.
    const refAddress = point.pinId ? remembered(driven.refAt) : "";
    const distance: PricingDistance = {
      ...driven,
      ...(pinAddress ? { pinAddress } : {}),
      ...(refAddress ? { refAddress } : {}),
    };

    // A later reading for this same pin has been asked for since — another end
    // named, or the pin dragged on again. This answer is about a question
    // that has been superseded, and the newer one owns the card from here.
    if (measureSeqRef.current.get(pin.id) !== token) return;
    setMeasuringPinIds((prev) => {
      const next = new Set(prev);
      next.delete(pin.id);
      return next;
    });

    // The pin may have been deleted or cleared away while the router was
    // thinking. Returned untouched rather than mapped over an absent id,
    // because map() hands back a new array either way — and a new array is a
    // new document, which is an undo step for a reading that landed on nothing.
    const write: DocMutation = (d) =>
      d.pins.some((p) => p.id === pin.id)
        ? withPins(
            d,
            d.pins.map((p) => (p.id === pin.id ? { ...p, pricingDistance: distance } : p)),
          )
        : d;

    if (announce) {
      commitPins(`measuring ${journey}`, write);
      if (distance.by === "line") {
        toast(
          "info",
          `Could not drive ${journey} — showing the straight-line distance instead.`,
        );
      }
    } else {
      updateQuietly(write);
    }

    // The mileage does not wait on the addresses: the number and the turns are
    // what was asked for, and Google is a second round trip for a line under a
    // name. So the reading lands first and the addresses catch it up.
    void nameReadingPoints(pin.id, distance, token);
  };

  /**
   * Say where a fresh reading's ends are, once the geocoder has answers.
   *
   * A route names its two ends, and an end that is a pin is named "TMC-001" —
   * which tells an analyst which study the drive is about and nothing at all
   * about where it is. The address is what closes that gap, and it can only
   * come from Google: a pin holds a coordinate, and the name it wears is
   * whatever it was called when it was made.
   *
   * Both ends when both are pins, which is the pin-to-pin reading — a drive
   * between two of the analyst's own locations has two numbers for names and no
   * town in either of them. A hub end is skipped: it is named for the town it
   * sits in, and a lookup to print that again is a lookup wasted.
   *
   * The two go together in one request and land in one write. Separately they
   * would be two undo-invisible edits racing for the same reading, and the
   * loser would be patching the copy the winner had already replaced — which is
   * the one way a pin-to-pin route could end up showing one address and one set
   * of coordinates with nothing wrong at either end.
   *
   * Quietly, and as a patch of the reading already written, for the reason the
   * dropped pin's address lands quietly: it is the tail of a measurement, not
   * an edit of its own, and undo should take the whole measurement away rather
   * than first putting back the version of it that had no addresses.
   *
   * Silence is a real outcome here — an unreachable Google, a point in the sea,
   * a map that has not loaded — and the panel is written to survive it. Nothing
   * is retried and nothing is said: the place lines fall back to coordinates,
   * which are never wrong, only less friendly.
   */
  const nameReadingPoints = async (pinId: string, reading: PricingDistance, token: number) => {
    if (mapsStatus !== "ready") return;
    const wantPin = !reading.pinAddress;
    const wantRef = reading.refPinId !== undefined && !reading.refAddress;
    if (!wantPin && !wantRef) return;
    geocoderRef.current ??= new google.maps.Geocoder();
    const geocoder = geocoderRef.current;
    const lookup = async (at: LatLon): Promise<string> =>
      shortAddress(await reverseGeocode(geocoder, at.lat, at.lon));
    const [pinAddress, refAddress] = await Promise.all([
      wantPin ? lookup(reading.pinAt) : "",
      wantRef ? lookup(reading.refAt) : "",
    ]);
    if (!pinAddress && !refAddress) return;
    if (measureSeqRef.current.get(pinId) !== token) return;
    updateQuietly((d) => {
      // Checked against the pin's own reading rather than only against the
      // token, because the reading can be cleared from the card or undone away
      // without a newer measurement being asked for. It is the same object that
      // was written or it is not the reading these addresses are about.
      const index = d.pins.findIndex((p) => p.id === pinId && p.pricingDistance === reading);
      if (index < 0) return d;
      const pins = [...d.pins];
      pins[index] = {
        ...pins[index],
        pricingDistance: {
          ...reading,
          ...(pinAddress ? { pinAddress } : {}),
          ...(refAddress ? { refAddress } : {}),
        },
      };
      return withPins(d, pins);
    });
  };

  /** Whether two ends of a drive are in fact the same place — the same pin, or
   *  the same hub picked twice. Two right-clicks on one marker is a mis-click,
   *  not a journey. */
  const sameEnd = (a: DirectionsPoint, b: DirectionsPoint): boolean =>
    a.pinId !== undefined || b.pinId !== undefined
      ? a.pinId === b.pinId
      : a.lat === b.lat && a.lon === b.lon;

  /**
   * Drive between the two ends the directions menu has been given, and put the
   * answer on whichever of them is a pin.
   *
   * Storage and direction are two questions, and this is where they part. The
   * drive runs the way it was asked for — `run` carries that into the reading,
   * and the router is given the points in that order, because a route home is
   * not a route out reversed. Where the reading *lives* is decided separately,
   * and by one rule: a reading hangs off a pin, because a hub belongs to a
   * backdrop we do not own and cannot write to. So an origin pin keeps its own
   * reading; a drive out of a hub is kept by the pin it arrives at.
   *
   * Which leaves hub to hub, the one pair with nowhere to put an answer. It is
   * a fair thing to ask for and we cannot hold it, so it is said plainly rather
   * than silently doing nothing — a menu that answers two of its three
   * combinations and ignores the third reads as broken.
   */
  const measureBetween = (origin: DirectionsPoint, destination: DirectionsPoint) => {
    const originPin = origin.pinId ? pins.find((p) => p.id === origin.pinId) : undefined;
    const destinationPin = destination.pinId
      ? pins.find((p) => p.id === destination.pinId)
      : undefined;

    // Pick the pin the answer is about to land on.
    //
    // The directions panel shows the *picked* pin's route, and right-clicking
    // picks nothing — so without this the reading arrived on a card nobody was
    // looking at, and the panel stayed empty until that pin happened to be
    // clicked. Which is the one thing the gesture was supposed to save.
    //
    // It has to happen here, before the router is asked, rather than when the
    // answer lands: `takePricingReading` marks the pin as measuring in this
    // same tick, so picking it now means the panel opens on the spinner and
    // then fills in, instead of appearing fully formed a second later with no
    // sign in between that anything was happening.
    //
    // Same order as the branches below, so the pin picked is always the pin
    // written to.
    const holder = originPin ?? destinationPin;
    if (holder) selectPin(holder.id);

    if (originPin) {
      void takePricingReading(originPin, destination, "pin-to-ref", true);
      return;
    }
    if (destinationPin) {
      void takePricingReading(destinationPin, origin, "ref-to-pin", true);
      return;
    }
    toast(
      "info",
      "A measurement has to start or end at one of your pins — two pricing-map points have nowhere to keep the answer.",
    );
  };

  /**
   * One end of a drive named from the right-click menu.
   *
   * Either end may be named first, and naming the same end twice is a change of
   * mind rather than half a second journey — so a pick that matches the end
   * already waiting simply replaces it. A pick of the *other* end completes the
   * pair, and the drive is taken in the order the two were named, not the order
   * they were clicked in.
   */
  const nameDirectionsEnd = (end: DirectionsEnd, point: DirectionsPoint) => {
    setDirectionsMenu(null);
    const waiting = pendingEnd;
    if (!waiting || waiting.end === end) {
      setPendingEnd({ end, point });
      return;
    }
    if (sameEnd(waiting.point, point)) {
      toast("info", "Pick two different places — a drive needs somewhere to go.");
      return;
    }
    setPendingEnd(null);
    const [origin, destination] =
      end === "to" ? [waiting.point, point] : [point, waiting.point];
    measureBetween(origin, destination);
  };

  /** What the map hands back when a pin is right-clicked: the pin as an end of
   *  a drive, under the name an analyst knows it by. */
  const pinAsDirectionsPoint = (id: string): DirectionsPoint | null => {
    const pin = pins.find((p) => p.id === id);
    return pin ? { name: pinName(pin.id), lat: pin.lat, lon: pin.lon, pinId: pin.id } : null;
  };

  // Re-take a reading against the point it was already taken to, from wherever
  // the pin now stands, and the same way round — a drive that was asked for out
  // of a hub is still that drive after the pin at its far end has been nudged.
  // Reached by the watch effect above through its ref.
  remeasureRef.current = (pin: Pin) => {
    const previous = pin.pricingDistance;
    if (!previous) return;
    // A pin on the far end is measured to where it stands *now*, and under
    // whatever it is called now: it may be the end that moved, and a renumbered
    // pin should not go on being named by the reading as it was. A hub — or a
    // far pin since deleted — has only the position the reading recorded, which
    // is still a real place, and still the one the mileage is about.
    const target = previous.refPinId
      ? pins.find((p) => p.id === previous.refPinId)
      : undefined;
    void takePricingReading(
      pin,
      target
        ? { name: pinName(target.id), lat: target.lat, lon: target.lon, pinId: target.id }
        : { name: previous.refName, lat: previous.refAt.lat, lon: previous.refAt.lon },
      previous.run,
      false,
    );
  };

  /** Take the reading off a pin's card. Its own step, so it can be undone like
   *  any other edit to the pin. */
  const clearPricingDistance = (id: string) => {
    commitPins(`clearing the pricing distance on ${pinName(id)}`, (d) => {
      // Same guard as above: clearing a pin that carries no reading — or is no
      // longer there — is not a step to undo.
      if (!d.pins.some((p) => p.id === id && p.pricingDistance)) return d;
      return withPins(
        d,
        d.pins.map((p) => (p.id === id ? { ...p, pricingDistance: undefined } : p)),
      );
    });
  };

  // A marker dragged across the map. Positions arrive every frame of the drag;
  // they all belong to the one step that the drag as a whole is.
  //
  // Dragging a route's ATR pin is also how that pin stops following the route:
  // the flag goes on in the same commit, so undoing the drag hands the pin back
  // to the middle of the line as well as to where it stood. A TMC pin's study
  // area travels with the pin by the same offset, in the same step — that is
  // the settling every edit goes through (see `commit`), not this one's doing.
  const moveMarker = (id: string, lat: number, lon: number) => {
    commit(
      `moving ${pinName(id)}`,
      (d) => {
        const moved = withPins(d, d.pins.map((p) => (p.id === id ? { ...p, lat, lon } : p)));
        return withRoutes(moved, markRoutePinMoved(moved.routes, id));
      },
      { coalesceKey: `drag:${id}:${markerDragSeq.current}` },
    );
  };

  // A route's dot dragged across the map, reported every frame like a pin's.
  // The line's end follows it and the ATR pin re-centres on that stretched line
  // — all in the one commit, so nothing can be undone apart from the rest.
  const moveRouteDot = (routeId: string, role: RouteEndRole, lat: number, lon: number) => {
    if (dotDragRef.current?.routeId === routeId && dotDragRef.current.role === role) {
      dotDragRef.current.to = { lat, lon };
    }
    const name = routes.find((route) => route.id === routeId)?.name ?? "the route";
    commit(
      `moving the ${role} of ${name}`,
      (d) => dragRouteDot(d, routeId, role, { lat, lon }),
      { coalesceKey: `dot:${routeId}:${role}:${dotDragSeq.current}` },
    );
  };

  /** A dot drag is starting. Remembered whole so the drop can tell how far it
   *  actually travelled. */
  const beginDotDrag = (routeId: string, role: RouteEndRole) => {
    dotDragSeq.current += 1;
    const at = routes.find((route) => route.id === routeId)?.[role].at ?? null;
    dotDragRef.current = at ? { routeId, role, from: at, to: at } : null;
  };

  /** A marker drag is starting: the positions it is about to report are a step
   *  of their own, not more of the last drag's. */
  const beginMarkerDrag = () => {
    markerDragSeq.current += 1;
  };

  /**
   * A dropped route dot, with the route re-driven along the roads.
   *
   * The drag itself only stretches the line's end segment onto the dot, which is
   * the right thing to show while the gesture runs and the wrong thing to leave
   * behind: a route is the roads it drives, and a stretched segment cuts across
   * whatever happens to lie between — taking the ATR pin at its middle with it.
   * So the drop asks OSRM for the drive between the two ends again — the same
   * question the import asked, from where the dots are now — and swaps the
   * answer in, which brings the pin back onto the road.
   *
   * Quietly, because the drag is already the undo step: undoing it puts back the
   * dot, the line *and* the pin it was committed with. Re-driving is the
   * consequence of the drag, not a second thing the user did.
   */
  async function rerouteAfterDotDrag(drag: {
    routeId: string;
    role: RouteEndRole;
    from: LatLon;
    to: LatLon;
  }) {
    if (flatDistance(drag.from, drag.to) < MIN_REROUTE_METRES) return;
    // Read from the drag, not from the list: the list is a render behind at the
    // moment of the drop. The other end did not move during this gesture, so
    // its stored position is current.
    const route = routes.find((r) => r.id === drag.routeId);
    if (!route) return;
    const other = drag.role === "beginning" ? route.ending.at : route.beginning.at;
    const start = drag.role === "beginning" ? drag.to : other;
    const end = drag.role === "beginning" ? other : drag.to;

    const token = (rerouteSeqRef.current.get(route.id) ?? 0) + 1;
    rerouteSeqRef.current.set(route.id, token);

    let driven: LatLon[] | null = null;
    try {
      driven = await fetchOsmRoute(start, end);
    } catch {
      driven = null;
    }
    // A later drag on this same route has asked its own question since; this
    // answer is about a position the dot has already left.
    if (rerouteSeqRef.current.get(route.id) !== token) return;
    if (!driven) {
      toast(
        "info",
        `Could not re-drive ${route.name} — its line was stretched to the new position instead.`,
      );
    }
    const points = driven ? thinRouteLine(driven) : null;
    updateQuietly((d) => {
      // The map can have moved on while OSRM was answering — the drag undone,
      // the route deleted, everything cleared. A drive is only ever applied to
      // the map it was asked about, which is the one whose dot is still where
      // the drop left it.
      const current = d.routes.find((r) => r.id === drag.routeId);
      const at = current?.[drag.role].at;
      if (!at || at.lat !== drag.to.lat || at.lon !== drag.to.lon) return d;
      // No drive: the stretched end is a straight segment the router never
      // confirmed, and the route says so until a later drag gets one.
      return points
        ? applyDrivenRoute(d, drag.routeId, points)
        : markRouteStraight(d, drag.routeId);
    });
  }

  /**
   * A new pin's study area: the square that goes with every TMC pin the app
   * makes, built beside the pin so the two are committed — and filed, and
   * undone — as one. Every new pin starts as TMC, which is why there is no
   * type to check here; a pin that arrives from a file is the exception, and
   * never comes this way (see openPlaceFiles).
   */
  const studyAreaFor = (pin: Pin) => newStudyArea(pin, config.studyAreaSideMeters);

  /**
   * The document with a fresh study area round this pin — a pin that has
   * just become TMC or DWY, whose square is yellow or teal to match — filed
   * where the pin is filed, so the square sits in the pin's folder as one made
   * with the pin would. `squareId` is drawn by the caller, outside the step: a
   * step's edit has to be pure to be replayable.
   */
  const withStudyAreaFor = (d: MapDoc, pin: Pin, squareId: string): MapDoc => {
    const square = newStudyArea(pin, config.studyAreaSideMeters, squareId);
    return fileItemsInto(
      withPolygons(d, [...d.polygons, square]),
      itemContainer(d, pin.id),
      [square.id],
    );
  };

  // Parity with v3 updatePinType(): switching type resets the ATR color, and
  // the label / duration fields follow the new study instead of lingering. The
  // pin also joins the end of its new type's numbering and the list re-sorts.
  //
  // A pin becoming TMC or DWY gains a fresh, default-size study area centred on
  // where it stands now, in the same step — yellow for TMC, teal for DWY,
  // whatever became of any square it had before. A pin leaving TMC or DWY
  // loses its square in the same step, resized or not; that side is the
  // settling every edit goes through (see `commit`), so it is not written out
  // here. Only a pin that *was not* already that type gains a square: a TMC
  // pin retyped to TMC keeps the square it has, or the absence of one the
  // analyst deleted, and so does a DWY pin retyped to DWY.
  const changePinType = (id: string, type: PinType) => {
    // Drawn out here, where the edit is not: a step's edit has to be pure to
    // be replayable, and the id is random.
    const squareId = newId();
    commitPins(`retyping ${pinName(id)} to ${TYPE_LABELS[type]}`, (d) => {
      const wasType = d.pins.find((p) => p.id === id)?.type === type;
      const seq = nextSeq(d.pins.filter((p) => p.id !== id), type);
      const retyped = d.pins.map((p) =>
        p.id === id
          ? { ...retypePin(p, type, config.defaultOtherKey), seq }
          : p,
      );
      const appNames = buildAppNames(retyped);
      const mapped = retyped.map((p, index) =>
        p.id === id ? preferAppNameForClassifiedImport(p, appNames[index]) : p,
      );
      const next = { ...d, pins: commitNumbers(mapped) };
      if (!carriesStudyArea(type) || wasType) return next;
      const pin = next.pins.find((p) => p.id === id);
      return pin ? withStudyAreaFor(next, pin, squareId) : next;
    });
  };

  const deletePin = (id: string) => {
    const pin = pins.find((p) => p.id === id);
    if (!pin) return;
    // The run closes up behind it: every remaining pin of that study type is
    // renumbered 1..n down the list, across every route, so deleting the third
    // of Route 1's counters pulls Route 2's ATR-004 back to ATR-003. A number
    // is the pin's place in the run, not a name it keeps, and a run with a hole
    // in it is a question for whoever opens the export. Only that type is
    // touched, so deleting an ATR leaves the TMC numbering alone.
    //
    // A route this pin stood on loses that stop, and the pins still on it take
    // up the slots the smaller number divides into — one of three deleted
    // leaves the other two at the thirds. A route down to no stops at all keeps
    // its dots and its line: it stays the working drawing it always was, and
    // now exports nothing.
    //
    // A TMC pin's study area goes with it, in the same step — the settling
    // every edit goes through (see `commit`) takes it, here and in every other
    // edit that removes a pin.
    commitPins(`deleting ${pinName(id)}`, (d) => {
      const gone = d.pins.find((p) => p.id === id);
      if (!gone) return d;
      const host = d.routes.find((route) => route.stops.some((stop) => stop.pinId === id));
      const dropped = withPins(
        d,
        closeSeqGaps(d.pins.filter((p) => p.id !== id), [gone.type]),
      );
      if (!host) return dropped;
      return reshapeRoute(dropped, host.id, (route) => ({
        ...route,
        stops: route.stops.filter((stop) => stop.pinId !== id),
      }));
    });
    toast("info", `Removed “${pin.origName}”.`);
  };

  // Reorder from a list drag: the dragged card moves to its dropped index and
  // the whole list renumbers so the manual order becomes the numbering (this is
  // the one action that overrides the automatic numeric sort).
  //
  // Cards, not pins: a route is one card carrying every counter standing on it,
  // so dragging it moves that whole block and the numbers follow — and because
  // a route moved by hand is no longer the row it was uploaded from, the routes
  // renumber with it. See panelOrder.
  const moveEntryTo = (fromIndex: number, toIndex: number) => {
    commitPins("reordering the list", (d) => {
      const next = moveEntry(d.pins, d.routes, fromIndex, toIndex);
      if (next.pins === d.pins && next.routes === d.routes) return d;
      return { ...d, pins: next.pins, routes: next.routes };
    });
  };

  // Two of one route's counters trading places on its card. They trade numbers
  // with each other and stay exactly where they are on the map: the row order is
  // which counter is 002, and the stop order — untouched here — is where each
  // one stands along the line. See panelOrder.moveWithinRoute.
  const moveRoutePinTo = (routeId: string, fromIndex: number, toIndex: number) => {
    const name = routes.find((r) => r.id === routeId)?.name ?? "the route";
    commitPins(`reordering the pins on ${name}`, (d) =>
      withPins(d, moveWithinRoute(d.pins, d.routes, routeId, fromIndex, toIndex)),
    );
  };

  // Commit an export-name edit: the typed "-NNN" is treated as the slot the pin
  // should occupy, so it moves there and the pins it displaces shift along to
  // close the gap — the same outcome as dragging the card to that position.
  //
  // The client's Custom ID is written back onto the typed name first. It is
  // their reference for the junction rather than part of the name anybody is
  // choosing, so a rename must not be able to lose it — and settling it into
  // the override here, rather than only in the built name, is what leaves the
  // field showing the name the pin actually exports under.
  //
  // Carries the same coalesce key as typing in that field, so the move folds
  // into the edit that asked for it instead of costing a second undo press.
  const commitPinNumbers = (id: string) => {
    commitPins(
      `editing ${pinName(id)}`,
      (d) => {
        const index = d.pins.findIndex((p) => p.id === id);
        if (index < 0) return d;
        const pin = d.pins[index];
        const settled = withCustomId(pin.nameOverride, pin);
        // Rebuilt only when the id actually had to go back on, so a blur that
        // changed nothing hands the document straight back and costs no undo
        // press — the same bargain applyTypedNumber makes below.
        let pins = d.pins;
        if (settled !== pin.nameOverride) {
          pins = [...d.pins];
          pins[index] = { ...pin, nameOverride: settled };
        }
        return withPins(d, applyTypedNumber(pins, id));
      },
      { coalesceKey: `field:${id}:nameOverride` },
    );
  };

  /**
   * Rename a pin from its row in the Places panel.
   *
   * The same edit the card's name field makes — the typed name becomes the
   * override, the client's Custom ID goes back on the end of it, and a typed
   * "-NNN" moves the pin to that slot — so the card, the marker, the row and
   * the export all read the one name afterwards. Made in a single step rather
   * than through the field's coalescing: a rename from a menu is one deliberate
   * act, not a name arriving a keystroke at a time.
   */
  const renamePin = (id: string, name: string) => {
    commitPins(`renaming ${pinName(id)}`, (d) => {
      const index = d.pins.findIndex((p) => p.id === id);
      if (index < 0) return d;
      const pins = [...d.pins];
      pins[index] = { ...pins[index], nameOverride: withCustomId(name, pins[index]) };
      return withPins(d, applyTypedNumber(pins, id));
    });
  };

  // Pan + zoom the map to a single pin (with an arrival pulse), so a freshly
  // added or selected pin is unmistakable instead of lost among the others.
  const focusPin = (id: string) => {
    setFocusPinId(id);
    setFocusPinSignal((signal) => signal + 1);
  };

  // Frame these items on the map — once, when it is up and settled — and
  // nothing else that is on it. What an import calls once it has put something
  // on the map (DEV-378), and a Places row's click or "Go to" (DEV-398), which
  // holds one item to `maxZoom`.
  const frameItems = (itemIds: string[], maxZoom?: number) => {
    setFitRequest((was) => ({
      id: (was?.id ?? 0) + 1,
      itemIds,
      ...(maxZoom !== undefined ? { maxZoom } : {}),
    }));
  };

  // A picked search result is somewhere to look, not something to keep
  // (DEV-379): the map flies there and marks it, and nothing is added — no pin,
  // no study area, no folder, no card. A new object every pick, so the same
  // place picked twice is flown to twice; and it replaces whatever result was
  // marked before, so there is only ever one.
  const showSearchResult = (place: PendingPlace) => setSearchResult({ ...place });

  // A click in drop mode adds a pin immediately at that point. The name starts
  // as a coordinate fallback and is upgraded to the reverse-geocoded address
  // once it resolves — but only if the user hasn't renamed the pin meanwhile.
  // Placing one pin ends drop mode; the map's onMapClick does the disarming,
  // since Street View's "pin this spot" shares this and is not a mode at all.
  // The pin lands in the picked folder, or in Temporary Places with nothing
  // picked — Earth's rule, see newItemsGoTo — and the filing is part of the
  // same step, so one undo takes the pin away and leaves the folder standing.
  // Its study area is part of that step too: one undo takes both away.
  const dropPinAt = (lat: number, lon: number) => {
    if (mapsStatus !== "ready") return;
    const fallback = `Dropped pin (${lat.toFixed(5)}, ${lon.toFixed(5)})`;
    const pin = newPin(lat, lon, fallback, config.defaultOtherKey);
    const square = studyAreaFor(pin);
    commitNew("dropping a pin", [pin.id, square.id], (d) => ({
      ...d,
      pins: [...d.pins, { ...pin, seq: nextSeq(d.pins, pin.type) }],
      polygons: [...d.polygons, square],
    }));
    setPanelOpen(true);
    focusPin(pin.id);
    geocoderRef.current ??= new google.maps.Geocoder();
    void reverseGeocode(geocoderRef.current, lat, lon).then((name) => {
      if (!name) return;
      // The address is the tail of the drop, not an edit of its own: it lands
      // without a step, so one undo takes the pin away rather than first
      // putting its placeholder name back. Nothing happens at all if the pin
      // has since been renamed or undone away.
      updateQuietly((d) => {
        const index = d.pins.findIndex((p) => p.id === pin.id && p.origName === fallback);
        if (index < 0) return d;
        const next = [...d.pins];
        next[index] = { ...next[index], origName: name };
        return { ...d, pins: next };
      });
    });
  };

  /**
   * Drop a pin from inside Street View. Click-to-place can't work there: it
   * listens for map clicks, and the panorama covers the map so no click ever
   * reaches it. The panorama's own position is an exact coordinate — the kerb
   * or intersection you walked to — so "pin this spot" places one there.
   */
  const dropPinAtStreetView = () => {
    const position = mapInstanceRef.current?.getStreetView().getPosition();
    if (!position) {
      toast("error", "Street View hasn't settled on a position yet.");
      return;
    }
    dropPinAt(position.lat(), position.lng());
    toast("success", "Pin dropped where you're standing.");
  };

  // ── Polygon operations ──────────────────────────────────────────────
  // A finished drawing becomes a stored, editable area, under the name Google
  // Earth gives one drawn in its own editor — which is what the export writes,
  // so the app calls an area what the client will see it called.
  // Filed where new work goes, as a dropped pin is — and so is a measurement
  // the ruler saves, which arrives here as an ordinary area. One made under a
  // DWY pin takes the pin's teal in the same step (see dwyArea.ts), so one
  // undo takes it away and one redo brings it back teal.
  const addPolygon = (ring: LatLon[]) => {
    // Built out here rather than inside the commit: the id comes from a random
    // uuid, and a step's edit has to be pure to be replayable.
    const polygon = newPolygon(ring, POLYGON_NAME);
    commitNew(
      `drawing ${polygon.name}`,
      [polygon.id],
      (d) => ({ ...d, polygons: [...d.polygons, polygon] }),
      undefined,
      (d) => withDwyAreaColor(d, polygon.id),
    );
  };

  // A click in draw-a-square mode (DEV-381): a 30 m square centred on it, sides
  // north–south and east–west, put down through the very door a traced area
  // goes through — same name, same filing, the same teal under a DWY pin, one
  // undo step — so it is an ordinary area from then on, corners and all.
  const addSquareAt = (lat: number, lon: number) => addPolygon(squareRing({ lat, lon }));

  // An edit on the map (corner dragged, mid-edge handle added, vertex removed).
  // Google reports these as they happen, so a single drag of one corner arrives
  // as a run of changes: they merge into one step while they keep coming, and a
  // pause of more than a moment starts the next one.
  const updatePolygon = (id: string, ring: LatLon[]) => {
    const name = polygons.find((p) => p.id === id)?.name ?? "the area";
    commit(
      `reshaping ${name}`,
      (d) => withPolygons(d, d.polygons.map((p) => (p.id === id ? { ...p, ring } : p))),
      { coalesceKey: `polygon:${id}`, coalesceWindowMs: 1200 },
    );
  };

  // The picked area dragged whole and let go (DEV-380). The map reports it
  // once, as how far it went, and every corner moves by exactly that — so the
  // outline keeps its shape, size and orientation. One drag, one step: no
  // coalescing key, so it never merges into a reshape on either side of it.
  // Only the corners change; the name, color, link to a pin and everything
  // else ride along untouched. A pin's square keeps its link and leaves the
  // pin where it stands — the settling every edit goes through reads what the
  // edit did to pins, and this one moved none — and the next time that pin
  // is dragged, the square follows it from where it now is.
  const movePolygon = (id: string, by: ShapeOffset) => {
    const name = polygons.find((p) => p.id === id)?.name ?? "the area";
    commit(`moving ${name}`, (d) =>
      d.polygons.some((p) => p.id === id)
        ? withPolygons(
            d,
            d.polygons.map((p) => (p.id === id ? { ...p, ring: translatePoints(p.ring, by) } : p)),
          )
        : d,
    );
  };

  const removePolygon = (id: string) => {
    const name = polygons.find((p) => p.id === id)?.name ?? "the area";
    commit(`deleting ${name}`, (d) =>
      withPolygons(d, d.polygons.filter((p) => p.id !== id)),
    );
  };

  // From its row in the Places panel — an area has no card to be renamed on.
  // The name is what the export writes over the shape, and nothing else reads
  // it, so this is the plain edit it looks like.
  const renamePolygon = (id: string, name: string) => {
    const was = polygons.find((p) => p.id === id)?.name ?? "the area";
    commit(`renaming ${was}`, (d) =>
      withPolygons(d, d.polygons.map((p) => (p.id === id ? { ...p, name } : p))),
    );
  };

  // ── Path operations ─────────────────────────────────────────────────
  // The polygon's twin, over an open line, and named the same way: what Google
  // Earth calls one drawn in its own editor, and what the export writes.
  const addPath = (points: LatLon[]) => {
    const path = newPath(points, PATH_NAME, pathColor);
    commitNew(`drawing ${path.name}`, [path.id], (d) => ({ ...d, paths: [...d.paths, path] }));
  };

  const updatePath = (id: string, points: LatLon[]) => {
    const name = paths.find((p) => p.id === id)?.name ?? "the path";
    commit(
      `reshaping ${name}`,
      (d) => withPaths(d, d.paths.map((p) => (p.id === id ? { ...p, points } : p))),
      { coalesceKey: `path:${id}`, coalesceWindowMs: 1200 },
    );
  };

  // The picked path dragged whole and let go (DEV-380) — the area's move, over
  // a line: every point by the one offset the map reports, one step of its
  // own, and nothing but the points changed. A line that came in with a file
  // moves the same way, so a file exported and opened again can still have
  // its lines put where they belong.
  const movePath = (id: string, by: ShapeOffset) => {
    const name = paths.find((p) => p.id === id)?.name ?? "the path";
    commit(`moving ${name}`, (d) =>
      d.paths.some((p) => p.id === id)
        ? withPaths(
            d,
            d.paths.map((p) => (p.id === id ? { ...p, points: translatePoints(p.points, by) } : p)),
          )
        : d,
    );
  };

  const removePath = (id: string) => {
    const name = paths.find((p) => p.id === id)?.name ?? "the path";
    commit(`deleting ${name}`, (d) => withPaths(d, d.paths.filter((p) => p.id !== id)));
  };

  // The polygon's twin again: renamed from its row, since a path has no card.
  const renamePath = (id: string, name: string) => {
    const was = paths.find((p) => p.id === id)?.name ?? "the path";
    commit(`renaming ${was}`, (d) =>
      withPaths(d, d.paths.map((p) => (p.id === id ? { ...p, name } : p))),
    );
  };

  // A route goes whole: the dots, the line, and every ATR pin it stood along
  // it. Those pins are the only part of it the export would have carried, so
  // leaving them behind would quietly turn "remove this route" into "keep the
  // study points, lose the reason for them". Undo brings all of it back.
  //
  // The whole block of numbers goes with them, and what is left closes up the
  // same way a single delete does — a middle route removed does not leave the
  // routes below it counting on from a number nothing wears any more.
  const deleteRoute = (routeId: string) => {
    const route = routes.find((r) => r.id === routeId);
    if (!route) return;
    const standing = new Set(route.stops.map((stop) => stop.pinId));
    commitPins(`deleting ${route.name}`, (d) => {
      const gone = d.pins.filter((pin) => standing.has(pin.id));
      return {
        ...d,
        pins: gone.length
          ? closeSeqGaps(
              d.pins.filter((pin) => !standing.has(pin.id)),
              gone.map((pin) => pin.type),
            )
          : d.pins,
        routes: d.routes.filter((r) => r.id !== routeId),
      };
    });
    toast("info", `Removed ${route.name}.`);
  };

  /**
   * Rename a route from its row in the Places panel — the name its card wears
   * and its dots are titled with on the map.
   *
   * The ATR pins it placed were named after it ("Source: Route 003"), and a
   * pin still called what its route called it follows the rename — the same
   * rule renameRoutesByOrder keeps when a drag renumbers the routes, so a route
   * and its counters do not end up answering to two different names. One
   * step for all of it.
   */
  const renameRoute = (id: string, name: string) => {
    const route = routes.find((r) => r.id === id);
    if (!route) return;
    commit(`renaming ${route.name}`, (d) => {
      const current = d.routes.find((r) => r.id === id);
      if (!current) return d;
      const standing = new Set(current.stops.map((stop) => stop.pinId));
      return {
        ...d,
        routes: d.routes.map((r) => (r.id === id ? { ...r, name } : r)),
        pins: d.pins.map((pin) =>
          standing.has(pin.id) && pin.origName === current.name ? { ...pin, origName: name } : pin,
        ),
      };
    });
  };

  /**
   * Another ATR pin on a route.
   *
   * The new pin joins the end of the stop list and every stop that has not been
   * dragged by hand re-spaces, so a route counted once at its middle becomes a
   * route counted at its thirds.
   *
   * It takes the next number on *this route* rather than the next number on the
   * map: a route counting up to ATR-003 gains ATR-004, and the pins wearing 004
   * and beyond move up one to make room. That is what the route card promises by
   * listing its counters in order — what a route counts has to read down the
   * card — and it is why the pin is put into the list beside the ones it belongs
   * with rather than at the bottom of it.
   *
   * In the Places panel it is filed with its route — in the file the route
   * list brought, wherever that has been dragged to — rather than where other
   * new work goes: a counter belongs to the road it counts, and closing or
   * keeping the route list has to take every one of its pins along.
   */
  const addRoutePin = (routeId: string) => {
    const route = routes.find((r) => r.id === routeId);
    if (!route) return;
    // Built out here rather than inside the commit, which has to stay pure to
    // be replayable — the id comes from a random uuid.
    const pin = routeMidPin(route.beginning.at, route.name, config.defaultOtherKey);
    commitPins(`adding a pin to ${route.name}`, (d) => {
      const current = d.routes.find((r) => r.id === routeId);
      if (!current) return d;
      // A route holding no pins has no run to continue, so its first new one
      // joins the end of the map's ATR numbering as any other pin would.
      const seq = nextRouteSeq(d.pins, current) ?? nextSeq(d.pins, "ATR");
      const pins = shiftSeqsFrom(d.pins, "ATR", seq);
      pins.splice(routeInsertIndex(pins, current), 0, { ...pin, seq });
      // reshapeRoute is what actually places it: the new stop has no position
      // of its own until the route divides its line by the new count.
      const placed = reshapeRoute({ ...d, pins }, routeId, (r) => ({
        ...r,
        stops: [...r.stops, { pinId: pin.id, moved: false }],
      }));
      return fileItemsInto(placed, itemContainer(d, routeId), [pin.id]);
    });
    setSearchResult(null);
    setPanelOpen(true);
    focusPin(pin.id);
  };

  // ── Camera operations ───────────────────────────────────────────────
  // A camera marks a piece of field equipment rather than a study location, so
  // it never enters the pin list: it is placed, nudged and removed on the map,
  // and carried into the export as a movie-camera placemark.
  const addCameraAt = (lat: number, lon: number) => {
    if (mapsStatus !== "ready") return;
    // Built out here rather than inside the commit, which has to stay pure to
    // be replayable — the id comes from a random uuid.
    const placed = cameraFor({ lat, lon }, pins, names, cameras);
    const camera = newCamera(lat, lon, placed.name, placed.pinId);
    // Filed where new work goes — the picked folder, else Temporary Places —
    // in the same step, like a dropped pin. See commitNew.
    commitNew(`adding ${camera.name}`, [camera.id], (d) => ({
      ...d,
      cameras: [...d.cameras, camera],
    }));
    // The drawer opens on the way in, as it does for a dropped pin: the number
    // the camera was just given is what files it under a pin on export, and the
    // list is where that can be read and changed.
    setPanelOpen(true);
    // Left unpicked, the way a dropped pin, a traced area and a drawn path all
    // are. Picking is what arms Delete, and placing something is not asking to
    // delete it — a camera placed in a run of several would otherwise leave the
    // last one wearing the highlight for no reason.
  };

  // Dragged across the map. Positions arrive every frame, so they coalesce into
  // the one step the gesture deserves — the same bargain a dragged pin makes.
  const moveCamera = (id: string, lat: number, lon: number) => {
    const name = cameras.find((c) => c.id === id)?.name ?? "the camera";
    commit(
      `moving ${name}`,
      (d) => withCameras(d, d.cameras.map((c) => (c.id === id ? { ...c, lat, lon } : c))),
      { coalesceKey: `camera:${id}`, coalesceWindowMs: 1200 },
    );
  };

  const removeCamera = (id: string) => {
    commit(`deleting ${cameras.find((c) => c.id === id)?.name ?? "the camera"}`, (d) =>
      withCameras(d, d.cameras.filter((c) => c.id !== id)),
    );
  };

  // Deleting one from the location list, which announces itself the way
  // deleting a pin from that list does. `removeCamera` stays quiet because the
  // map's Delete key shares it and does its own announcing.
  const deleteCameraFromList = (id: string) => {
    const name = cameras.find((c) => c.id === id)?.name ?? "the camera";
    removeCamera(id);
    toast("info", `Deleted ${name}.`);
  };

  // The label, edited in the location list. A camera's number is what files it
  // under its pin on export — CAM-001 goes under the pin numbered 001 — so this
  // field is how that pairing is steered when the automatic one isn't what was
  // meant. Coalesced per camera, so a name typed letter by letter is one step.
  //
  // Typing a number re-points the camera at whichever pin now answers to it, so
  // the camera goes on following that pin from here rather than the one it was
  // dropped beside. Which is the whole promise of the field: the label says
  // where the camera is filed, so what it says has to be what happens.
  const renameCamera = (id: string, name: string) => {
    commit(
      `renaming ${cameras.find((c) => c.id === id)?.name ?? "the camera"}`,
      (d) =>
        withCameras(
          d,
          d.cameras.map((c) => {
            if (c.id !== id) return c;
            const typed = seqInName(name);
            const owner =
              typed === null
                ? null
                : nearestNumberedPin({ lat: c.lat, lon: c.lon }, d.pins, buildNames(d.pins), typed);
            return { ...c, name, pinId: owner?.pin.id ?? "" };
          }),
        ),
      { coalesceKey: `camera-name:${id}` },
    );
  };

  /**
   * Place a camera from inside Street View, where click-to-place cannot work —
   * the panorama covers the map, so no click ever reaches it. The panorama's own
   * position is an exact coordinate, which is usually the pole or corner you
   * walked to in order to judge the view, so that is where the camera goes.
   */
  const addCameraAtStreetView = () => {
    const position = mapInstanceRef.current?.getStreetView().getPosition();
    if (!position) {
      toast("error", "Street View hasn't settled on a position yet.");
      return;
    }
    addCameraAt(position.lat(), position.lng());
    toast("success", "Camera placed where you're standing.");
  };

  // ── Icon operations ─────────────────────────────────────────────────
  // An icon says what is at a spot rather than being a study location, so like a
  // camera it never enters the pin list: it is placed, nudged, renamed and
  // removed on the map, and carried into the export as a point placemark
  // wearing Google Earth's own artwork in the colour it was placed in.
  const addIconAt = (lat: number, lon: number) => {
    if (mapsStatus !== "ready" || !armedShape) return;
    // Built out here rather than inside the commit, which has to stay pure to be
    // replayable — the id comes from a random uuid.
    const placed = newIcon(lat, lon, nextIconName(armedShape.label, icons), armedShape.key, armedColor);
    // Filed where new work goes, in the same step, like a dropped pin.
    commitNew(`adding ${placed.name}`, [placed.id], (d) => ({ ...d, icons: [...d.icons, placed] }));
    // The drawer opens the way it does for a dropped pin or camera: the name is
    // what tells one icon from another once the file is open in Google Earth,
    // and the list is where it can be read and changed.
    setPanelOpen(true);
    // Left unpicked, as everything else placed on the map is — picking is what
    // arms Delete, and placing something is not asking to delete it.
  };

  // Dragged across the map. Positions arrive every frame, so they coalesce into
  // the one step the gesture deserves.
  const moveIcon = (id: string, lat: number, lon: number) => {
    const name = icons.find((i) => i.id === id)?.name ?? "the icon";
    commit(
      `moving ${name}`,
      (d) => withIcons(d, d.icons.map((i) => (i.id === id ? { ...i, lat, lon } : i))),
      { coalesceKey: `icon:${id}`, coalesceWindowMs: 1200 },
    );
  };

  const removeIcon = (id: string) => {
    commit(`deleting ${icons.find((i) => i.id === id)?.name ?? "the icon"}`, (d) =>
      withIcons(d, d.icons.filter((i) => i.id !== id)),
    );
  };

  // Deleting one from the location list, which announces itself the way deleting
  // a pin from that list does. `removeIcon` stays quiet because the map's Delete
  // key shares it and does its own announcing.
  const deleteIconFromList = (id: string) => {
    const name = icons.find((i) => i.id === id)?.name ?? "the icon";
    removeIcon(id);
    toast("info", `Deleted ${name}.`);
  };

  // The label, edited in the location list. Free text and nothing more: unlike a
  // camera's, an icon's name files it under nothing on export, so there is no
  // pairing here for a typed number to steer.
  const renameIcon = (id: string, name: string) => {
    commit(
      `renaming ${icons.find((i) => i.id === id)?.name ?? "the icon"}`,
      (d) => withIcons(d, d.icons.map((i) => (i.id === id ? { ...i, name } : i))),
      { coalesceKey: `icon-name:${id}` },
    );
  };

  /** Place the armed icon from inside Street View, where click-to-place cannot
   *  work — the panorama covers the map, so no click ever reaches it. */
  const addIconAtStreetView = () => {
    const position = mapInstanceRef.current?.getStreetView().getPosition();
    if (!position) {
      toast("error", "Street View hasn't settled on a position yet.");
      return;
    }
    addIconAt(position.lat(), position.lng());
    toast("success", `${armedShape?.label ?? "Icon"} placed where you're standing.`);
  };

  /** Take what the picker chose, and arm the tool with it. */
  const pickIcon = (shape: string, color: string) => {
    setIconShape(shape);
    setIconColor(color);
    setIconPickerOpen(false);
    if (!iconMode) armMode("icon");
  };

  // Everything on the map is deleted one at a time: click it to pick it out,
  // then press Delete. Right-clicking an area's fill or a path's line removes
  // it outright, without the pick step.
  const selectedPolygon = polygons.find((p) => p.id === selectedPolygonId) ?? null;
  const selectedPin = pins.find((p) => p.id === selectedPinId) ?? null;
  const selectedPath = paths.find((p) => p.id === selectedPathId) ?? null;
  const selectedCamera = cameras.find((c) => c.id === selectedCameraId) ?? null;
  const selectedIcon = icons.find((i) => i.id === selectedIconId) ?? null;
  // What the delete control names. A pin's export name ("TMC-001") identifies it
  // far more compactly than its address would; areas, paths and cameras already
  // have a short label of their own. Null is the whole "nothing is picked" signal.
  const mapSelectionLabel = selectedPin
    ? names[pins.findIndex((p) => p.id === selectedPin.id)]
    : (selectedPolygon?.name ??
      selectedPath?.name ??
      selectedCamera?.name ??
      selectedIcon?.name ??
      null);

  // The one delete path: the toolbar button and the Delete key both come here,
  // so the two can never drift apart on what "the selection" means.
  const deleteMapSelection = () => {
    if (selectedPin) {
      deletePin(selectedPin.id);
      return;
    }
    // The rest are all "a named shape plus the call that removes it", so they
    // are taken away and announced the same way rather than one helper each.
    const picked =
      (selectedPolygon && { shape: selectedPolygon, remove: removePolygon }) ||
      (selectedPath && { shape: selectedPath, remove: removePath }) ||
      (selectedCamera && { shape: selectedCamera, remove: removeCamera }) ||
      (selectedIcon && { shape: selectedIcon, remove: removeIcon });
    if (!picked) return;
    picked.remove(picked.shape.id);
    toast("info", `Deleted ${picked.shape.name}.`);
  };
  deleteSelectionRef.current = deleteMapSelection;

  /**
   * Tracing an area from inside Street View. Each click is projected from the
   * panorama onto the ground, so a corner can be put on something you can
   * actually see — a pole, a kerb, a driveway — instead of being guessed at
   * from overhead. Those corners are an estimate (see streetViewGeometry),
   * which is exactly why the finished area stays editable on the map.
   */
  const startStreetViewTrace = () => {
    // Tracing wants the whole panorama in view, so the pin drawer steps aside
    // for the duration and is put back exactly as it was found.
    panelBeforeTraceRef.current = panelOpen;
    setPanelOpen(false);
    setStreetViewDraft([]);
    setStreetViewDraw(true);
  };

  /** End a trace — finished, cancelled, or left behind — and restore the drawer. */
  const stopStreetViewTrace = () => {
    if (streetViewDraw) setPanelOpen(panelBeforeTraceRef.current);
    setStreetViewDraft([]);
    setStreetViewDraw(false);
  };

  const toggleStreetViewDraw = () => {
    if (streetViewDraw) stopStreetViewTrace();
    else startStreetViewTrace();
  };

  const addStreetViewCorner = (point: LatLon) =>
    setStreetViewDraft((prev) => [...prev, point]);

  /**
   * Step to the neighbouring panorama nearest the way you're facing. Tracing
   * hides Street View's own arrows — a click on one would drop a corner as well
   * as move you — so walking gets its own controls that can't be mistaken for
   * placing a point.
   */
  const stepStreetView = (backwards: boolean) => {
    const panorama = mapInstanceRef.current?.getStreetView();
    const links = panorama?.getLinks();
    if (!panorama || !links || links.length === 0) {
      toast("info", "No connecting Street View imagery from here.");
      return;
    }
    const facing = ((panorama.getPov().heading ?? 0) + (backwards ? 180 : 0) + 360) % 360;

    let best: google.maps.StreetViewLink | null = null;
    let bestOffset = Infinity;
    for (const link of links) {
      if (!link?.pano || link.heading == null) continue;
      // Shortest way round the compass between the link and where we're facing.
      const offset = Math.abs((((link.heading - facing) % 360) + 540) % 360 - 180);
      if (offset < bestOffset) {
        bestOffset = offset;
        best = link;
      }
    }
    // Beyond a quarter-turn it isn't the road ahead any more, it's a side turn.
    if (!best?.pano || bestOffset > 75) {
      toast(
        "info",
        backwards
          ? "Nothing to step back to — try turning to face along the street."
          : "No imagery that way — turn to face along the street, then step.",
      );
      return;
    }
    panorama.setPano(best.pano);
  };

  /**
   * Place a corner under the crosshair. Unlike a click anywhere in the frame,
   * the centre of the view needs no field-of-view guess — it is the camera's
   * own bearing — so this is the dependable route when a click won't take.
   */
  const placeStreetViewCentre = () => {
    const panorama = mapInstanceRef.current?.getStreetView();
    const position = panorama?.getPosition();
    if (!panorama || !position) return;
    const ground = povCentreToGround({
      position: { lat: position.lat(), lon: position.lng() },
      pov: panorama.getPov(),
    });
    if (!ground) {
      toast("info", "Tilt the view down so the crosshair is on the ground.");
      return;
    }
    if (ground.distance > MAX_GROUND_DISTANCE_M) {
      toast(
        "info",
        `The crosshair lands about ${Math.round(ground.distance)} m out — tilt down a little more.`,
      );
      return;
    }
    addStreetViewCorner({ lat: ground.lat, lon: ground.lon });
  };

  const undoStreetViewCorner = () => setStreetViewDraft((prev) => prev.slice(0, -1));

  const finishStreetViewArea = () => {
    if (streetViewDraft.length < 3) {
      toast("info", "An area needs at least three corners.");
      return;
    }
    addPolygon(streetViewDraft);
    toast(
      "success",
      `Area traced from ${streetViewDraft.length} Street View corners — check its shape on the map.`,
    );
    stopStreetViewTrace();
  };

  // ── Undo / redo ─────────────────────────────────────────────────────
  // The one way back, whatever the change was: pins moved or dropped, areas
  // drawn or reshaped, a bulk retype, an import, a clear-all. Each is announced
  // by name as it is walked back, because a step can easily have happened off
  // screen — a pin behind the drawer, an area outside the viewport — and the
  // map on its own would not show that anything had changed.
  const undoStep = () => {
    // Mid-trace the last corner placed is what "one step back" means; the map
    // underneath is not what is being worked on.
    if (streetViewDraw && streetViewDraft.length > 0) {
      undoStreetViewCorner();
      return;
    }
    if (!undoLabel) return;
    undo();
    toast("info", `Undid ${undoLabel}.`);
  };

  const redoStep = () => {
    if (!redoLabel) return;
    redo();
    toast("info", `Redid ${redoLabel}.`);
  };

  undoShortcutRef.current = undoStep;
  redoShortcutRef.current = redoStep;

  // Toggle one pin's checkbox in the list.
  const togglePinSelected = (id: string) => {
    setSelectedPinIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // "Select all" in the list header: tick every pin, or clear the selection.
  const toggleSelectAllPins = (checked: boolean) => {
    setSelectedPinIds(checked ? new Set(pins.map((p) => p.id)) : new Set());
  };

  const bulkApply = (type: PinType, otherColorKey: string, otherLabel: string) => {
    const targetIds = new Set(
      pins.filter((p) => selectedPinIds.has(p.id)).map((p) => p.id),
    );
    const count = targetIds.size;
    if (count === 0) return;
    const plural = count !== 1 ? "s" : "";
    const label = TYPE_LABELS[type];
    setConfirm({
      title: `Set ${count} selected pin${plural} to ${label}?`,
      message: `Set the ${count} selected pin${plural} to ${label}? Any pin type, label and study settings already on ${count !== 1 ? "them" : "it"} will be overwritten.`,
      confirmLabel: `Set to ${label}`,
      onConfirm: () => {
        // A square for every pin that becomes TMC or DWY here, ids drawn
        // outside the step as a single retype draws its one — see changePinType.
        const squareIds = new Map([...targetIds].map((id) => [id, newId()]));
        commitPins(`setting ${count} pin${plural} to ${label}`, (d) => {
          // Like a single type change: append the retyped pins to the end of the
          // target type's numbering and leave every other pin's number untouched.
          let counter = d.pins.reduce(
            (m, p) =>
              p.type === type && !targetIds.has(p.id) ? Math.max(m, p.seq ?? 0) : m,
            0,
          );
          const wasType = new Set(d.pins.filter((p) => p.type === type).map((p) => p.id));
          const retyped = d.pins.map((p) => {
            if (!targetIds.has(p.id)) return p;
            counter += 1;
            return {
              ...retypePin(p, type, config.defaultOtherKey),
              seq: counter,
              // v3 parity: OTHER applies the same color and label (even blank,
              // which clears existing labels) to every selected pin.
              ...(type === "OTHER" ? { otherColorKey, label: otherLabel } : {}),
            };
          });
          const appNames = buildAppNames(retyped);
          const mapped = retyped.map((p, index) =>
            targetIds.has(p.id) ? preferAppNameForClassifiedImport(p, appNames[index]) : p,
          );
          let next: MapDoc = { ...d, pins: commitNumbers(mapped) };
          // Leaving TMC or DWY: the settling drops the squares.
          if (!carriesStudyArea(type)) return next;
          for (const pin of next.pins) {
            if (!targetIds.has(pin.id) || wasType.has(pin.id)) continue;
            next = withStudyAreaFor(next, pin, squareIds.get(pin.id)!);
          }
          return next;
        });
        setSelectedPinIds(new Set());
        toast("success", `${count} pin${plural} set to ${label}.`);
      },
    });
  };

  /**
   * "Delete selected pins" over the list: every ticked pin goes, and only the
   * ticked ones — a pin open for editing, or picked on the map, stays unless
   * its own box is ticked too.
   *
   * Each goes exactly as its own delete would take it (see deletePin, and
   * withoutItems, which is those rules applied to several pins at once): its
   * study area goes with it, a route it stood on loses that stop and re-spaces
   * the rest while keeping its dots and line, and each run of numbers closes up
   * behind what went. Asked first, as every delete of several pins at once is,
   * and one step, so a single undo brings them all back.
   */
  const deleteSelectedPins = () => {
    const targetIds = new Set(
      pins.filter((p) => selectedPinIds.has(p.id)).map((p) => p.id),
    );
    const count = targetIds.size;
    if (count === 0) return;
    const plural = count !== 1 ? "s" : "";
    setConfirm({
      title: `Delete ${count} selected pin${plural}?`,
      message: `Delete the ${count} selected pin${plural}? ${
        count !== 1 ? "They come" : "It comes"
      } off the map, the list and the export; pins that are not ticked stay as they are. Undo will bring ${
        count !== 1 ? "them" : "it"
      } back.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: () => {
        commitPins(`deleting ${count} selected pin${plural}`, (d) => withoutItems(d, targetIds));
        setSelectedPinIds(new Set());
        toast("info", `Deleted ${count} selected pin${plural}.`);
      },
    });
  };

  const clearAllPins = () => {
    if (pins.length === 0 && routes.length === 0) return;
    // Everything else the map is carrying, listed so the confirm names what it
    // is actually about to take away.
    const going = [
      pins.length > 0 && `${pins.length} pin${pins.length !== 1 ? "s" : ""}`,
      polygons.length > 0 && `${polygons.length} area${polygons.length !== 1 ? "s" : ""}`,
      paths.length > 0 && `${paths.length} path${paths.length !== 1 ? "s" : ""}`,
      cameras.length > 0 && `${cameras.length} camera${cameras.length !== 1 ? "s" : ""}`,
      icons.length > 0 && `${icons.length} icon${icons.length !== 1 ? "s" : ""}`,
      routes.length > 0 && `${routes.length} route${routes.length !== 1 ? "s" : ""}`,
    ].filter((part): part is string => Boolean(part));
    setConfirm({
      title: "Clear all pins?",
      message: `Clear all ${going.join(", ")}? Undo will bring them back.`,
      confirmLabel: "Clear pins",
      danger: true,
      onConfirm: () => {
        commit("clearing the map", (d) => ({
          ...d,
          pins: [],
          polygons: [],
          paths: [],
          cameras: [],
          icons: [],
          routes: [],
        }));
        setUploadState(IDLE_UPLOAD);
        setRouteUploadState(IDLE_ROUTE_UPLOAD);
        setSuccessMessage("");
        setPanelOpen(false);
      },
    });
  };

  // ── Region / filename ───────────────────────────────────────────────
  const changeRegion = (key: string) => {
    const next = config.regions.find((r) => r.key === key);
    // Nothing about the pins is touched. Switching region used to wipe every
    // ATR pin's count type, because each region offered a list of its own and a
    // selection made under one was not a selection the next one had. The study
    // options are the same four everywhere now (DEV-355), so a change of region
    // has nothing to invalidate: what an analyst ticked stays ticked.
    //
    // The output filename is left alone for the same reason. Regions used to
    // swap in a template of their own here, which meant a half-typed name could
    // vanish on a change of region and an analyst met a different convention in
    // each one. There is one template now (DEV-354), so there is nothing to
    // swap: what is in the field is the analyst's, and it stays.
    commit(`switching to ${next?.label ?? key}`, (d) => ({ ...d, region: key }));
  };

  // ── Places: uploading, keeping, and letting go ──────────────────────

  /**
   * The incoming pins, numbered onto the end of the run their type already has.
   *
   * Not `seedSeqs`, which reads a number out of each pin's name: two files that
   * both begin at TMC-001 would arrive claiming the same slots. Each pin takes
   * the next free number in its group instead, so a second file's pins queue up
   * behind the first's rather than landing on top of them.
   */
  const numberOnto = (existing: Pin[], incoming: Pin[]): Pin[] => {
    const running = new Map<PinType, number>();
    return incoming.map((pin) => {
      const seq = running.get(pin.type) ?? nextSeq(existing, pin.type);
      running.set(pin.type, seq + 1);
      return { ...pin, seq };
    });
  };

  /**
   * What the sidebar says about where an upload was filed, and what that
   * means for keeping it.
   *
   * A file opened with nothing picked lands at the top of Temporary Places,
   * and the line says what to do about that, as it always has. One filed into
   * a folder is told so by name, since the row went somewhere the analyst may
   * not be looking; and one filed under My Places — the heading or a folder
   * in it — is kept the moment it lands, which is the analyst's explicit
   * choice and worth saying, because nothing on screen shows it. `subject`
   * is how the line refers to the file — "it" after a sentence that has just
   * named it, or the file's name where nothing has.
   */
  const whereItLanded = (into: PlaceContainer, subject = "it"): string => {
    const { home, parentId } = placementIn(doc, into);
    const name = describeDestination(doc, into);
    if (home === "mine") {
      return parentId === null
        ? "Kept in My Places — it will be here when you sign in again."
        : `Filed under ${name} and kept — it will be here when you sign in again.`;
    }
    return parentId === null
      ? `Drag ${subject} onto My Places to keep it.`
      : `Filed under ${name}. Drag ${subject} onto My Places to keep it.`;
  };

  /**
   * Upload files into the Places panel.
   *
   * Their contents go into the document like anything else — Temporary Places
   * is not a reference layer, and in Google Earth its contents are as editable
   * and as exportable as My Places'. What the file gets is a *row*: a folder
   * over the ids it brought, so the panel can group them, hide them, export
   * them, and follow them into My Places when the row is dragged there.
   *
   * The row goes where new work goes (see newItemsGoTo): the picked folder,
   * the picked heading, or the top of Temporary Places with nothing picked —
   * Earth's File ▸ Open. A file filed under My Places is kept as it lands.
   * Where it goes is settled inside the step, against the document as it
   * stands then, since a folder picked when the upload began may be gone by
   * the time the parse comes back — see places.placementIn.
   *
   * Nothing is replaced. That is what retires the old "Replace what's on the
   * map?" question: a second file is a second row, not a decision about the
   * first.
   *
   * Files are read one at a time. The picker takes several at once, and a KMZ
   * of any size is a real parse on the backend — firing five at it in parallel
   * to save a second or two would be five times the load for a wait nobody is
   * sitting through anyway. One failing file does not stop the rest: "three of
   * your four files opened" is far more useful than "something went wrong".
   */
  const openPlaceFiles = async (picked: File[]) => {
    if (placesBusy) return;
    // Read once, as the upload is asked for: the folder picked then is the
    // one the analyst meant, whatever they click on while the parse runs.
    const into = newItemsGoTo;
    setPlacesBusy(true);
    try {
      for (const file of picked) {
        const lower = file.name.toLowerCase();
        if (!lower.endsWith(".kmz") && !lower.endsWith(".kml")) {
          toast("error", `${file.name}: only .kmz and .kml files can be opened here.`);
          continue;
        }
        // The upload panel reports it too. That is the control the analyst
        // pressed, and a file that vanished from the sidebar into a panel they
        // have not unrolled would look like an upload that did nothing.
        setUploadState({
          loaded: false,
          busy: true,
          error: false,
          message: `Opening ${file.name}…`,
        });
        try {
          const result = await parseFile(file);
          const newPins = result.pins.map(withClientId);
          const newPolygons = (result.polygons ?? []).map(withPolygonClientId);
          const newPaths = (result.paths ?? []).map(withPathClientId);
          const newCameras = (result.cameras ?? []).map(withCameraClientId);
          const newIcons = (result.icons ?? []).map(withIconClientId);
          const items = [
            ...newPins.map((item) => item.id),
            ...newPolygons.map((item) => item.id),
            ...newPaths.map((item) => item.id),
            ...newCameras.map((item) => item.id),
            ...newIcons.map((item) => item.id),
          ];
          // Built out here rather than inside the commit, which has to stay
          // pure to be replayable — the id comes from a random uuid, and the
          // clock moves. Where it is filed is the one part settled inside.
          const opened: PlaceFile = {
            id: newPlaceId(),
            name: file.name,
            openedAt: Date.now(),
            ...placementIn(doc, into),
            items,
          };
          if (items.length === 0) {
            // Still a row: the file opened, it simply holds nothing this map
            // can draw. Dropping it silently would look exactly like an upload
            // that failed, and would leave nothing to close.
            commit(`opening ${file.name}`, (d) =>
              withFiles(d, [...d.files, { ...opened, ...placementIn(d, into) }]),
            );
            setUploadState({
              loaded: false,
              busy: false,
              error: true,
              message: `⚠ Nothing we can map found in ${file.name}.`,
            });
            toast("info", `Opened ${file.name} — nothing in it this map can draw.`);
            continue;
          }
          // The row and what it brought, in one step: undoing the open takes
          // the folder away with its contents rather than leaving it empty.
          // No study area is made for a pin that arrives this way, TMC or not:
          // an older export already carries its squares as polygons, and they
          // are in `newPolygons` — a fresh one per pin would double them.
          commit(`opening ${file.name}`, (d) => ({
            ...d,
            pins: [...d.pins, ...numberOnto(d.pins, newPins)],
            polygons: [...d.polygons, ...newPolygons],
            paths: [...d.paths, ...newPaths],
            cameras: [...d.cameras, ...newCameras],
            icons: [...d.icons, ...newIcons],
            files: [...d.files, { ...opened, ...placementIn(d, into) }],
          }));
          // What the file said was unticked opens unticked, as it would in
          // Google Earth — a row per hidden placemark, against the file's
          // own row ids. Not a step: it is how the file arrived, not an edit.
          const inFile: PlaceContainer = { type: "file", id: opened.id };
          const unticked = Object.fromEntries(
            (
              [
                ["pins", newPins],
                ["polygons", newPolygons],
                ["paths", newPaths],
                ["cameras", newCameras],
                ["icons", newIcons],
              ] as const
            ).flatMap(([kind, list]) =>
              list.filter((item) => item.visible === false).map((item) => [placeItemId(inFile, kind, item.id), false]),
            ),
          );
          if (Object.keys(unticked).length > 0) setPlaceVis((was) => ({ ...was, ...unticked }));
          frameItems(items);
          setSearchResult(null);
          if (newPins.length > 0) setPanelOpen(true);
          collapseSetupAfterImport();
          const held = describeItems({
            pins: newPins,
            polygons: newPolygons,
            paths: newPaths,
            cameras: newCameras,
            icons: newIcons,
            routes: [],
          });
          setUploadState({
            loaded: true,
            busy: false,
            error: false,
            // Says where it went and what to do next. "Opened" is the word the
            // panel uses too, so the sidebar line and the row it produced read
            // as the same event.
            message: `✓ Opened ${file.name} — ${held}. ${whereItLanded(into)}`,
          });
          toast("success", `Opened ${file.name} — ${held}.`);
          if (result.skipped > 0) {
            toast(
              "info",
              `${result.skipped} placemark${result.skipped !== 1 ? "s" : ""} in ${file.name} had unusable coordinates and were skipped.`,
            );
          }
        } catch (err) {
          setUploadState({
            loaded: false,
            busy: false,
            error: true,
            message: `⚠ ${errText(err)}`,
          });
          toast("error", `${file.name}: ${errText(err)}`);
        }
      }
    } finally {
      setPlacesBusy(false);
    }
  };

  /**
   * A row dragged onto another — Google Earth's own gesture for filing — or
   * given a place from "Move to…" in its menu.
   *
   * An item, a file or a folder lands inside the folder, file or heading it
   * was dropped on (see places.fileRowInto), and nothing about the map moves:
   * it is the same pin in a different place in the tree. What can change is
   * what keeps it. A row that crosses onto My Places, or into one of its
   * folders, is kept from then on — saved against the login and back on the
   * map at the next sign-in — and one that crosses back stops being kept: still
   * on the map, still editable, still exportable, and simply not there next
   * session. That is the entire difference between the two headings, and it
   * is said out loud when it happens, since nothing on screen shows it.
   *
   * A drop on the container a row is already in changes nothing, records no
   * step and provokes no save — the shelf comes back untouched and `commit`
   * declines it. A real move is one step, so Ctrl+Z is how a filing is taken
   * back here.
   *
   * A moved item's checkbox follows it: its row is named for where it is
   * filed, so a hidden pin dragged into a folder has a new row, and that row
   * is told the pin is hidden. The old entry is left where it was rather than
   * taken along, so that undoing the move — which puts the old row back but
   * knows nothing of the checkboxes — finds the pin still hidden there too.
   */
  const dropPlaceRow = (draggedId: string, targetId: string) => {
    const next = movePlaceRow(doc, placesRows, draggedId, targetId);
    if (next === doc) return;
    const dragged = findNode(placesRows, draggedId);
    const target = findNode(placesRows, targetId);
    if (!dragged || !target) return;
    const homeBefore = rowHome(doc, draggedId);
    const homeAfter = rowHome(next, targetId);

    commit(`moving ${dragged.label} to ${target.label}`, (d) => {
      return movePlaceRow(d, placesRows, draggedId, targetId);
    });

    // Where the row is now, by its new id, opened up to and picked — a move
    // that landed out of sight, inside a rolled-up folder, is a move nobody
    // can see happened.
    const item = placeItemOfNode(draggedId);
    const parsed = parseNode(draggedId);
    const destination = containerOfRow(targetId) ?? itemContainer(next, placeItemOfNode(targetId)!.id);
    const rowId = item ? placeItemNodeId(next, item.kind, item.id)
      : parsed?.type === "arrangement" ? placeArrangementId(destination, parsed.role, parsed.path)
      : parsed?.type === "group" ? placeKindId(destination, parsed.kind)
      : draggedId;
    const visibility: LayerState = {};
    const carryVisibility = (node: LayerNode) => {
      const movedItem = placeItemOfNode(node.id);
      if (movedItem && placeVis[node.id] !== undefined) {
        visibility[placeItemNodeId(next, movedItem.kind, movedItem.id)] = placeVis[node.id];
      }
      node.children?.forEach(carryVisibility);
    };
    // A camera move can also anchor a path left behind to its displayed pin,
    // changing that path's stored container and row id. Carry those checkboxes too.
    placesRows.forEach(carryVisibility);
    if (Object.keys(visibility).length > 0) setPlaceVis((was) => ({ ...was, ...visibility }));
    const nextRows = placesTree(next, next, PLACE_TREE_ICONS);
    setCollapsedPlaces((was) => expandTo(nextRows, rowId, was));
    setPlacesPick(rowId);

    if (homeBefore !== homeAfter) {
      toast(
        "success",
        homeAfter === "mine"
          ? `${dragged.label} kept — it will be here when you sign in again.`
          : `${dragged.label} moved to Temporary Places — it won't be kept.`,
      );
    }
  };

  /**
   * A row clicked in the Places panel: pick it, the way clicking it on the
   * map would.
   *
   * A pin, a camera or an icon is picked on the map *and* has its card in
   * Location details brought into view and flashed — the same two things a
   * click on its marker does, and by the same path, so the panel cannot drift
   * from the map on what picking means. An area or a path is picked on the map
   * alone, having no card. A route is the other way round: the map cannot pick
   * one (its line is unclickable scaffolding), so its card is what a click
   * reaches. A folder or a file is picked in the panel alone, and takes the
   * map's pick away with it — one thing is picked at a time, wherever it is.
   *
   * The picked folder, heading, file or group clicked again is let go of, the
   * way Esc lets go of it: a picked folder is where new work lands (see
   * newItemsGoTo), and the click that chose it is the natural way to choose
   * nothing again. An item's row is not toggled — the map's pick leads there,
   * and a second click on a pin's row is asking for its card again.
   *
   * The pick alone: it never moves the map, since a right-click picks a row
   * too, on its way to the row's menu. Going there is focusPlaceRow's, which
   * a click on the name calls next (DEV-398).
   */
  const pickPlaceRow = (node: LayerNode) => {
    const item = placeItemOfNode(node.id);
    if (!item && node.id === placesPick) {
      setPlacesPick(null);
      return;
    }
    setPlacesPick(node.id);
    if (!item) {
      clearMapSelection();
      return;
    }
    switch (item.kind) {
      case "pins":
        setPanelOpen(true);
        setHighlightId(item.id);
        selectPin(item.id);
        return;
      case "cameras":
        setPanelOpen(true);
        setHighlightId(item.id);
        selectCamera(item.id);
        return;
      case "icons":
        setPanelOpen(true);
        setHighlightId(item.id);
        selectIcon(item.id);
        return;
      case "routes":
        clearMapSelection();
        setPanelOpen(true);
        setHighlightId(item.id);
        return;
      case "polygons":
        selectPolygon(item.id);
        return;
      case "paths":
        selectPath(item.id);
        return;
    }
  };

  /**
   * Bring one item into view — what a Places row's click and its "Go to" both
   * do (DEV-398). Display only: the item, its filing and its visibility are
   * left exactly as they were, and a hidden item is gone to without being
   * shown.
   *
   * A pin, a camera or an icon gets precisely what a click on its card in
   * Location details gives it — the same pan, zoom and arrival pulse, by the
   * same road (focusPin). Anything with an extent — an area, a path, a route's
   * whole drive from one end to the other — is framed instead, since a rooftop
   * zoom onto one corner of a study area is not "there": fitted inside what
   * the panels leave of the map, with room round its edges, and never closer
   * than a pin is shown, so a 30 m square or a short path does not fill the
   * screen with a rooftop.
   */
  const focusPlaceItem = (item: { kind: PlaceKind; id: string }) => {
    if (item.kind === "pins" || item.kind === "cameras" || item.kind === "icons") {
      focusPin(item.id);
      return;
    }
    frameItems([item.id], PIN_FOCUS_ZOOM);
  };

  /**
   * A row's name clicked once in Places (DEV-398): after pickPlaceRow has
   * picked it, show what it stands for on the map — the same click-to-focus
   * a card in Location details has. A click on a row already picked goes
   * there again, for whoever has panned away since.
   *
   * An item's row only. A folder, a file or a heading is a place for new work
   * to go, and clicking one picks it and nothing more — "Go to" in its menu is
   * still there to frame what is in it.
   */
  const focusPlaceRow = (node: LayerNode) => {
    const item = placeItemOfNode(node.id);
    if (item) focusPlaceItem(item);
  };

  /**
   * "Go to" from a row's menu: fly the map to it. Earth puts this on a
   * double-click; here the double-click renames, so the menu carries it.
   *
   * An item is gone to exactly as a click on its row goes there (see
   * focusPlaceItem). A folder or a file is framed whole, everything in it.
   */
  const flyToPlaceRow = (node: LayerNode) => {
    const item = placeItemOfNode(node.id);
    if (item) {
      focusPlaceItem(item);
      return;
    }
    // Everything under the row, however deep.
    const ids = leafIds(node).flatMap((id) => placeItemOfNode(id)?.id ?? []);
    if (ids.length === 0) return;
    frameItems(ids);
  };

  /**
   * "Delete" on an item's row: the same delete its card offers, by the same
   * road, so the panel and Location details can never disagree on what
   * deleting a thing means — a pin's run closes up behind it, a route takes
   * its dots and its ATR pins with it, and each is one step for undo.
   */
  const deletePlaceItem = (item: { kind: PlaceKind; id: string }) => {
    switch (item.kind) {
      case "pins":
        deletePin(item.id);
        return;
      case "routes":
        deleteRoute(item.id);
        return;
      case "cameras":
        deleteCameraFromList(item.id);
        return;
      case "icons":
        deleteIconFromList(item.id);
        return;
      case "polygons": {
        const name = polygons.find((p) => p.id === item.id)?.name ?? "the area";
        removePolygon(item.id);
        toast("info", `Deleted ${name}.`);
        return;
      }
      case "paths": {
        const name = paths.find((p) => p.id === item.id)?.name ?? "the path";
        removePath(item.id);
        toast("info", `Deleted ${name}.`);
        return;
      }
    }
  };

  /**
   * "Delete" on a folder of the arrangement — TMC, a client's "North
   * Points", Polygons — or on the routes group: everything under it, after a
   * word of confirmation that names what goes.
   *
   * What is under it is read off the tree, since the arrangement is the
   * tree's to say: a pin's row takes the area and camera filed under it, a
   * camera's takes its path. One step, so undo puts the whole folder back at
   * once — and it comes back where it was, since the folder is derived from
   * the items, which the delete touches and nothing else. An empty folder
   * would go without asking, though the tree never draws one: a folder with
   * nothing in it is no row at all.
   */
  const deleteArrangedRow = (node: LayerNode) => {
    // The analyst's own folders made inside it go too, with everything in
    // them, as they would with any folder they were in.
    const going: ContainerContents = { folders: new Set(), files: new Set(), items: new Set() };
    const takeFolders = (row: LayerNode) => {
      const folderId = placeFolderOfNode(row.id);
      if (!folderId) {
        row.children?.forEach(takeFolders);
        return;
      }
      const inside = folderContents(doc, folderId);
      inside.folders.forEach((id) => going.folders.add(id));
      inside.files.forEach((id) => going.files.add(id));
      inside.items.forEach((id) => going.items.add(id));
    };
    node.children?.forEach(takeFolders);
    leafIds(node).forEach((id) => {
      const item = placeItemOfNode(id);
      if (item) going.items.add(item.id);
    });
    const ids = going.items;
    // Named by what it holds — "2 pins, 1 area" — the way the scope picker
    // names a folder, and by the container it is under.
    const held: PlaceDoc = {
      pins: pins.filter((item) => ids.has(item.id)),
      polygons: polygons.filter((item) => ids.has(item.id)),
      paths: paths.filter((item) => ids.has(item.id)),
      cameras: cameras.filter((item) => ids.has(item.id)),
      icons: icons.filter((item) => ids.has(item.id)),
      routes: routes.filter((item) => ids.has(item.id)),
    };
    const folderCount = going.folders.size;
    const what =
      [describeContents(held), folderCount > 0 ? `${folderCount} folder${folderCount === 1 ? "" : "s"}` : ""]
        .filter((part) => part !== "")
        .join(", ") || "nothing";
    // The nearest container over the row, skipping the arrangement's own
    // folders — "study.kmz", not "Points".
    const over = ancestorsOf(placesRows, node.id)
      .reverse()
      .find((ancestor) => containerOfRow(ancestor.id) !== null);
    const where = over ? (containerOfRow(over.id)?.type === "heading" ? over.label : `“${over.label}”`) : "the map";
    const isRoutes = placeGroupOfNode(node.id)?.kind === "routes";
    const apply = () => {
      commitPins(`deleting ${what} from ${over?.label ?? "the map"}`, (d) => withoutContents(d, going));
      forgetContentsKeys(going);
      toast("info", `Deleted ${what} from ${where}.`);
    };
    if (ids.size === 0 && folderCount === 0) {
      apply();
      return;
    }
    setConfirm({
      title: `Delete ${what}?`,
      message: isRoutes
        ? `Delete “${node.label}” and the ${what} under ${where}? Their dots, lines and the ATR pins standing on them come off the map. Undo will bring them back.`
        : `Delete “${node.label}” and the ${what} under ${where}? They come off the map, the list and the export. Undo will bring them back.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: apply,
    });
  };

  /** The checkboxes of files and folders that have gone, forgotten with them,
   *  so nothing is left behind to be restored against rows that no longer
   *  exist. */
  const forgetContentsKeys = (going: ContainerContents) => {
    if (going.folders.size === 0 && going.files.size === 0) return;
    setPlaceVis((was) =>
      Object.fromEntries(
        Object.entries(was).filter(
          ([key]) =>
            ![...going.folders].some((id) => isFolderKeyOf(id, key)) &&
            ![...going.files].some((id) => isPlaceKeyOf(id, key)),
        ),
      ),
    );
  };

  /**
   * "Delete" on one of the analyst's own folders: it goes, and everything in
   * it goes with it — the folders inside it, the files inside any of them,
   * and every item filed in any of those, each the way its own delete takes
   * it — after a word of confirmation saying what, since a folder rolled up
   * gives no sign of how much it holds. One step, so undo puts the whole
   * branch back at once. Their checkboxes go too, as a closed file's do, so
   * nothing is left behind against rows that no longer exist.
   */
  const deletePlaceFolder = (folder: PlaceFolder) => {
    const going = folderContents(doc, folder.id);
    // What is *filed* in the folder is what goes — not what the arrangement
    // draws under its pins from elsewhere, which stays where it was filed.
    const held: PlaceDoc = {
      pins: pins.filter((item) => going.items.has(item.id)),
      polygons: polygons.filter((item) => going.items.has(item.id)),
      paths: paths.filter((item) => going.items.has(item.id)),
      cameras: cameras.filter((item) => going.items.has(item.id)),
      icons: icons.filter((item) => going.items.has(item.id)),
      routes: routes.filter((item) => going.items.has(item.id)),
    };
    const counts = [
      describeContents(held),
      going.files.size > 0 ? `${going.files.size} file${going.files.size === 1 ? "" : "s"}` : "",
      going.folders.size > 1 ? `${going.folders.size - 1} folder${going.folders.size === 2 ? "" : "s"}` : "",
    ].filter((part) => part !== "");
    const apply = () => {
      commitPins(`deleting ${folder.name}`, (d) => withoutContents(d, going));
      forgetContentsKeys(going);
    };
    if (counts.length === 0) {
      apply();
      return;
    }
    setConfirm({
      title: `Delete ${folder.name}?`,
      message: `Delete “${folder.name}” and everything in it — ${counts.join(", ")}? It all comes off the map, the list and the export. Undo will bring it back.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: apply,
    });
  };

  /**
   * "Delete" from a row's menu, or the Delete key over a picked row.
   *
   * What it does depends on what the row is: an item is deleted the way its
   * card deletes it, a folder asks first and then takes everything in it, and
   * an opened file is *closed* — Earth's word for it, and the same road its ×
   * takes, confirmation included. The two headings have no row here to reach:
   * they are the panel's structure, not its contents.
   */
  const deletePlaceRow = (node: LayerNode) => {
    const item = placeItemOfNode(node.id);
    if (item) {
      deletePlaceItem(item);
      return;
    }
    if (isArrangedRow(node.id)) {
      deleteArrangedRow(node);
      return;
    }
    const folderId = placeFolderOfNode(node.id);
    const folder = folderId ? doc.folders.find((entry) => entry.id === folderId) : undefined;
    if (folder) {
      deletePlaceFolder(folder);
      return;
    }
    if (node.removable) closePlaceFile(node);
  };
  deletePlacePickRef.current = () => {
    const node = placesPick ? findNode(placesRows, placesPick) : null;
    if (node) deletePlaceRow(node);
  };

  /**
   * "New folder" — Earth's Add ▸ Folder, from the header's button, the menu on
   * the panel's empty space, or a row's menu.
   *
   * Made where Earth would make it (see places.folderPlacement): inside the
   * row it was asked for on — a folder, a heading, an opened file, or one of
   * the arrangement's folders such as a file's ATR — else inside the picked
   * row, else at the top of Temporary Places. It arrives as
   * "Untitled Folder" with its name open for typing, picked, and with
   * everything over it unrolled so it is on screen — the row's own
   * scroll-into-view does the rest. The step it records is
   * "adding a folder", and the name typed straight after folds into it (see
   * renamePlaceRow), so one undo takes the named folder away as Earth's one
   * dialog would have made it.
   */
  const createPlaceFolder = (node: LayerNode | null) => {
    const { home, parentId, within } = folderPlacement(placesRows, doc, node?.id ?? placesPick);
    // Built out here rather than inside the commit, which has to stay pure to
    // be replayable — the id comes from a random uuid, and the clock moves.
    const folder: PlaceFolder = {
      id: newPlaceId(),
      name: NEW_FOLDER_NAME,
      home,
      parentId,
      ...(within ? { within } : {}),
      createdAt: Date.now(),
      items: [],
    };
    const rowId = placeFolderId(folder.id);
    commit("adding a folder", (d) => withFolders(d, [...d.folders, folder]), {
      coalesceKey: `folder:${folder.id}`,
    });
    // Unrolled along the tree as it is about to be, so a folder made inside
    // a rolled-up one is not made out of sight.
    const next = placesTree({ ...doc, folders: [...doc.folders, folder] }, placeDoc, PLACE_TREE_ICONS);
    setCollapsedPlaces((was) => expandTo(next, rowId, was));
    // Picked, the way a folder clicked in the panel is: on its own, with the
    // map's pick let go of, so one thing is picked at a time wherever it is.
    clearMapSelection();
    setPlacesPick(rowId);
    setPlacesRename((was) => ({ id: rowId, signal: (was?.signal ?? 0) + 1 }));
    setPlacesOpen(true);
  };

  /**
   * "Rename" from a row's menu, once the name has been typed in — Google
   * Earth's rename, over every row but the two headings.
   *
   * An item is renamed the way its card would rename it: a pin takes the
   * typed name as its override, Custom ID and all (see renamePin); a camera
   * or an icon goes by the label its card edits; an area, a path or a route
   * by its own name. A folder keeps its new name on whatever it is a folder
   * *of* — its file, or the document for the loose work under My Places — so
   * the name is saved wherever that is (see places.FolderNames). A file is
   * relabelled and nothing more: the file on disk is untouched, and the export
   * scope picker, which lists files by name, follows. One of the four study
   * folders keeps its name on the document, where every ATR folder in the
   * panel and the one in the file all read it (see naming.studyFolderName).
   * Each is one undo step.
   *
   * The name arrives already trimmed, non-empty and different from the row's
   * — the panel sees to that — so nothing here has to check it again.
   */
  const renamePlaceRow = (node: LayerNode, name: string) => {
    const item = placeItemOfNode(node.id);
    if (item) {
      switch (item.kind) {
        case "pins":
          renamePin(item.id, name);
          return;
        case "cameras":
          renameCamera(item.id, name);
          return;
        case "icons":
          renameIcon(item.id, name);
          return;
        case "polygons":
          renamePolygon(item.id, name);
          return;
        case "paths":
          renamePath(item.id, name);
          return;
        case "routes":
          renameRoute(item.id, name);
          return;
      }
    }
    // One of the app's own TMC, ATR, DWY and OTHER folders. Kept on the document
    // rather than on a row, because the arrangement makes one of these
    // wherever a type's pins are filed and all of them are the same folder —
    // which is what stops a second ATR pin arriving under a second "ATR".
    // Typing the bare type name back in clears the override and lets the
    // automatic name (see naming.studyFolderName) take over again.
    const studyType = studyFolderOfNode(node.id);
    if (studyType) {
      commit(`renaming ${node.label}`, (d) =>
        withStudyFolders(d, withStudyFolderName(d.pins, d.studyFolders, studyType, name)),
      );
      return;
    }
    const folderId = placeFolderOfNode(node.id);
    if (folderId) {
      // Folded into the step that made the folder when it is the step on
      // top — the naming a new folder opens with is part of making it, and
      // one undo takes the named folder away (see createPlaceFolder). Keeping
      // that step's label is what makes the undo control say so.
      commit(
        `renaming ${node.label}`,
        (d) =>
          withFolders(
            d,
            d.folders.map((folder) => (folder.id === folderId ? { ...folder, name } : folder)),
          ),
        { coalesceKey: `folder:${folderId}`, keepLabel: true },
      );
      return;
    }
    const fileId = fileIdFromNode(node.id);
    const file = placeFiles.find((entry) => entry.id === fileId);
    if (!file) return;
    commit(`renaming ${file.name}`, (d) =>
      withFiles(d, d.files.map((entry) => (entry.id === file.id ? { ...entry, name } : entry))),
    );
  };

  /**
   * Close a file: its row and everything it brought, off the map.
   *
   * Earth's own word, and the honest one — the file on disk is untouched, and
   * uploading it again brings the row straight back. Undoable, because the
   * contents really are being deleted and somebody will drop the wrong one:
   * one step, taking the row and its contents together, so undo puts the
   * folder back with everything in it rather than scattering the contents as
   * loose work. The folders made inside the file go with it, and whatever is
   * in them, as everything inside a deleted folder does.
   */
  const closePlaceFile = (node: LayerNode) => {
    const file = placeFiles.find((entry) => placeFileId(entry.id) === node.id);
    if (!file) return;
    const going = fileContents(doc, file.id);
    const folderCount = going.folders.size;
    const fileCount = going.files.size - 1;
    const held = [
      describeFile(placeDoc, { ...file, items: [...going.items] }),
      folderCount > 0 ? `${folderCount} folder${folderCount === 1 ? "" : "s"}` : "",
      fileCount > 0 ? `${fileCount} file${fileCount === 1 ? "" : "s"}` : "",
    ]
      .filter((part) => part !== "")
      .join(" and ");
    setConfirm({
      title: "Close this file?",
      message:
        held === ""
          ? `Close “${file.name}”? Nothing of it is left on the map.`
          : `Close “${file.name}”? Its ${held} come off the map. Undo will bring them back.`,
      confirmLabel: "Close file",
      danger: true,
      onConfirm: () => {
        commitPins(`closing ${file.name}`, (d) => withoutContents(d, going));
        // Its checkboxes go with it, and those of everything inside it, so a
        // closed file leaves nothing of itself behind to be restored against
        // a row that no longer exists.
        forgetContentsKeys(going);
        toast("info", `Closed ${file.name}.`);
      },
    });
  };

  // ── Upload handling ─────────────────────────────────────────────────

  /**
   * Ask which of a list's locations to load, and wait for the answer: the
   * chosen ones' indexes in file order, or null when the analyst cancels
   * (DEV-368). Both uploads ask it once the file has been read and before
   * anything goes on the map, so a cancel leaves the map exactly as it was.
   */
  const chooseLocations = (fileName: string, options: LocationOption[]) =>
    new Promise<number[] | null>((settle) => setLocationSelection({ fileName, options, settle }));

  /**
   * A file picked in the sidebar's "Add locations" step.
   *
   * A KMZ or KML is opened into Temporary Places, the way Google Earth's
   * File ▸ Open puts one there. It used to replace the whole document, which is
   * why this asked "Replace what's on the map?" first — a question nobody wants
   * to be asked, and now nobody is: opening a file takes nothing away, so a
   * second file is a second row rather than a decision about the first.
   *
   * A CSV or XLSX lands there too, once the analyst has picked which of its
   * locations to load and those have been geocoded and numbered. It is a list
   * of locations rather than a drawing, but the pins it produces are still one
   * upload's worth of work — filed under the file's name so they can be
   * hidden, kept and closed together, the way a route list's are — and not a
   * handful of loose pins indistinguishable from ones dropped by hand.
   */
  const handleFile = (file: File) => {
    // One import at a time: CSV geocoding is long-running, and a list read a
    // moment ago may still be waiting on the analyst to pick its locations.
    if (uploadState.busy || placesBusy || locationSelection) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".kmz") || lower.endsWith(".kml")) {
      void openPlaceFiles([file]);
    } else if (lower.endsWith(".csv") || lower.endsWith(".xlsx")) {
      void importCsv(file);
    } else {
      setUploadState({
        loaded: false,
        busy: false,
        error: true,
        message: "⚠ Unsupported file type — please use .kmz, .kml, .csv, or .xlsx",
      });
    }
  };

  async function importCsv(file: File) {
    // Where the list will be filed, read as the upload is asked for — the
    // geocoding can run a while, and the folder picked at the start is the one
    // the analyst meant. See openPlaceFiles.
    const into = newItemsGoTo;
    // What the upload zone showed before this file, for a cancel to put back.
    const before = uploadState;
    setUploadState({ loaded: true, busy: true, error: false, message: `Reading ${file.name}…` });
    try {
      // `metadata` is the header block a file in the standard import template
      // opens with (DEV-359). The backend has already kept its rows out of
      // `rows`, so only the table under it becomes pins.
      const { rows: found, metadata } = await parseCsvFile(file);
      if (found.length === 0) {
        setUploadState({
          loaded: false,
          busy: false,
          error: true,
          message: `⚠ No locations found in ${file.name}.`,
        });
        return;
      }
      // A prepped list already says where every location is, so it never
      // reaches the geocoder — and must not be turned away over a map that
      // hasn't finished loading. The check is made on what the file actually
      // needs, which is only knowable once it has been read — and before the
      // analyst is asked to pick anything out of a list that can't be placed yet.
      if (found.some((row) => !rowCoordinates(row)) && mapsStatus !== "ready") {
        setUploadState({
          loaded: false,
          busy: false,
          error: true,
          message: "⚠ Google Maps isn't available yet — geocoding addresses needs it. Try again shortly.",
        });
        return;
      }
      // Nothing goes on the map until the analyst has said which of the
      // file's locations to load (DEV-368). The header block is not one of
      // them: it is the file's, and fills Configure & Export in below
      // whichever locations are picked.
      setUploadState({
        loaded: true,
        busy: true,
        error: false,
        message: `Choose which locations to load from ${file.name}…`,
      });
      const chosen = await chooseLocations(file.name, found.map(locationOption));
      if (!chosen) {
        setUploadState({
          loaded: before.loaded,
          busy: false,
          error: false,
          message: `Import cancelled — no locations were loaded from ${file.name}.`,
        });
        return;
      }
      // The picked ones, in file order — from here on the import is the one
      // it always was, over these rows instead of every row.
      const rows = chosen.map((index) => found[index]);
      const addresses = rows.filter((row) => !rowCoordinates(row)).length;
      // Built on the first row that actually needs one, so a prepped list never
      // asks the Maps SDK for anything at all.
      let geocoder: google.maps.Geocoder | null = null;
      const otherKey = config!.defaultOtherKey;
      const added: Pin[] = [];
      const failed: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const at = rowCoordinates(row);
        if (at) {
          // Straight onto the map where the file put it: no lookup, no quota,
          // and nothing to fail. The Location cell is what the pin is called.
          const name = locationRowName(row, coordinateName(at));
          added.push(csvPin(at.lat, at.lon, name, row, otherKey));
          continue;
        }
        setUploadState({
          loaded: true,
          busy: true,
          error: false,
          message: `Geocoding ${i + 1}/${rows.length}: ${row.address}`,
        });
        geocoder ??= new google.maps.Geocoder();
        const result = await geocodeAddress(geocoder, row.address);
        if (result.ok) {
          // An address pin comes in under the address Google resolved it to,
          // which is the closest thing the row has to a name of its own.
          added.push(csvPin(result.lat, result.lon, result.formatted, row, otherKey));
        } else {
          failed.push(row.address);
        }
        // Brief pacing between requests to stay well under quota limits.
        await sleep(200);
      }
      // The header block is applied only by an import that placed something: a
      // list whose every row failed has nothing to export yet, and is usually
      // about to be fixed and dropped in again.
      const header = added.length > 0 ? (metadata ?? null) : null;
      // The Region it names — and for a template file naming none the app
      // maps (Midwest, NYC, Nationwide …) no region at all, so the picker goes
      // back to "— choose —" rather than keeping whatever an earlier file set:
      // the client's field mapping. Set with the pins, so the import is one
      // undo step, and undoing it puts the region back too.
      const fileRegion = header ? headerRegion(header, config!.regions) : null;
      if (added.length > 0) {
        // The list gets a row in the Places panel, exactly as a KMZ does: it
        // is a file somebody uploaded, and the panel is where uploaded files
        // are listed, kept and let go. The row groups every pin the list
        // placed, so keeping it keeps the whole list and closing it takes the
        // whole list away — and a second list is a second row, not more loose
        // pins. It goes where new work goes, settled inside the step as a
        // KMZ's row is. Built out here rather than inside the commit, which
        // has to stay pure to be replayable — the id comes from a random uuid.
        //
        // Every imported location is a TMC pin, and every TMC pin the app
        // makes gets its study area: one square per pin, made here with the
        // pins and filed in the list's row with them. Unlike a KMZ, a location
        // list carries no squares of its own to double up.
        const squares = added.map((pin) => newStudyArea(pin, config!.studyAreaSideMeters));
        const opened: PlaceFile = {
          id: newPlaceId(),
          name: file.name,
          openedAt: Date.now(),
          ...placementIn(doc, into),
          items: [...added.map((pin) => pin.id), ...squares.map((square) => square.id)],
        };
        commit(`adding ${added.length} location${added.length !== 1 ? "s" : ""}`, (d) => {
          let seq = nextSeq(d.pins, "TMC") - 1; // imported locations default to TMC
          return {
            ...d,
            pins: [...d.pins, ...added.map((p) => ({ ...p, seq: ++seq }))],
            polygons: [...d.polygons, ...squares],
            files: [...d.files, { ...opened, ...placementIn(d, into) }],
            region: header ? (fileRegion?.key ?? "") : d.region,
          };
        });
        // And the output filename, the template typed over from the header —
        // over whatever the field held, since the file is this job's own
        // statement of its firm, client, city and date (today's, when it gives
        // none). Not undoable — the field never has been — but an ordinary
        // field still, to be checked and typed over before exporting.
        if (header) setFileName(headerFileName(config!.defaultFilenameTemplate, header, new Date()));
        // Show the analyst where they landed: this import's pins — the rows
        // they picked that could be placed — and none of what was already on
        // the map (DEV-378).
        frameItems(added.map((pin) => pin.id));
        setSearchResult(null);
        setPanelOpen(true);
        collapseSetupAfterImport();
      }
      const taggedByClient = added.filter((pin) => pin.customId).length;
      let message = `✓ ${added.length} location${added.length !== 1 ? "s" : ""} added.`;
      if (addresses < rows.length) {
        message += ` ${rows.length - addresses} placed from the Coordinates column.`;
      }
      if (taggedByClient > 0) {
        message += ` ${taggedByClient} tagged with their Custom ID.`;
      }
      if (failed.length > 0) {
        message += ` ${failed.length} failed: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "…" : ""}`;
      }
      if (header) message += headerSettingsNote(header, fileRegion);
      toast(failed.length > 0 ? "info" : "success", message.replace(/^✓ /, ""));
      if (added.length > 0) {
        // The sidebar line also says where the pins went and what to do next,
        // the way the KMZ line does — a list that vanished from the sidebar
        // into a panel the analyst has not unrolled would look like an upload
        // that went nowhere.
        message += ` ${whereItLanded(into, file.name)}`;
      }
      setUploadState({ loaded: added.length > 0, busy: false, error: failed.length > 0, message });
    } catch (err) {
      setUploadState({ loaded: false, busy: false, error: true, message: `⚠ ${errText(err)}` });
      toast("error", errText(err));
    }
  }

  // Route upload handling: each row of the list becomes a named pin and path.
  const handleRouteFile = (file: File) => {
    if (routeUploadState.busy || locationSelection) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx")) {
      setRouteUploadState((prev) => ({
        ...prev,
        error: true,
        message: "Unsupported route file type - please use .csv or .xlsx",
      }));
      return;
    }
    void importRouteList(file);
  };

  async function importRouteList(file: File) {
    // Where the list will be filed, read as the upload is asked for — see
    // openPlaceFiles.
    const into = newItemsGoTo;
    // What the upload showed before this file, for a cancel to put back.
    const before = routeUploadState;
    setRouteUploadState({
      fileName: file.name,
      busy: true,
      error: false,
      message: `Reading ${file.name}...`,
    });

    try {
      // `metadata` is the standard template's header block, as a location
      // list's is (DEV-359): the template's table reads as a route list too,
      // its rows with a Beginning and an End being the routes.
      const { pairs: found, metadata } = await parseRouteFile(file);
      if (found.length === 0) {
        setRouteUploadState((prev) => ({
          ...prev,
          busy: false,
          error: true,
          message:
            "No routes found. The list needs a Main Road, Beginning and Ending" +
            " column, and a row needs both of its cross streets to make a route.",
        }));
        return;
      }

      // A route list names its junctions and never says where they are, so
      // every end of every row has to be looked up. Said once, up front, rather
      // than left to fail row by row on a map that hasn't finished loading.
      if (mapsStatus !== "ready") {
        setRouteUploadState((prev) => ({
          ...prev,
          busy: false,
          error: true,
          message: "Google Maps isn't available yet - route geocoding needs it. Try again shortly.",
        }));
        return;
      }

      // Nothing is routed until the analyst has said which of the file's
      // routes to load (DEV-368), as for a location list — see importCsv.
      setRouteUploadState((prev) => ({
        ...prev,
        message: `Choose which routes to load from ${file.name}...`,
      }));
      const chosen = await chooseLocations(file.name, found.map(routeOption));
      if (!chosen) {
        setRouteUploadState({
          ...before,
          busy: false,
          error: false,
          message: `Import cancelled - no routes were loaded from ${file.name}.`,
        });
        return;
      }
      const pairCount = chosen.length;

      const geocoder = new google.maps.Geocoder();
      const routed: RoutedPair[] = [];
      const failed: string[] = [];
      let routeFallbacks = 0;

      for (let i = 0; i < pairCount; i++) {
        // Named by its number in the file rather than its place among the
        // picked ones, so "Route 012" is the list's twelfth route however many
        // were loaded around it — and loading a file in batches never names
        // two routes alike.
        const number = chosen[i] + 1;
        const pair = found[chosen[i]];
        const routeLabel =
          `${routeLocationName(pair.beginning)} to ${routeLocationName(pair.ending)}`;
        setRouteUploadState((prev) => ({
          ...prev,
          busy: true,
          error: false,
          message: `Routing ${i + 1}/${pairCount}: ${routeLabel}`,
        }));

        const start = await locateRow(geocoder, pair.beginning, 120);
        const end = await locateRow(geocoder, pair.ending);
        if (!start || !end) {
          failed.push(routeLabel);
          await sleep(200);
          continue;
        }

        let routePoints: LatLon[] | null = null;
        try {
          routePoints = await fetchOsmRoute(start, end);
        } catch {
          routePoints = null;
        }
        const straight = !routePoints;
        if (!routePoints) {
          routeFallbacks += 1;
          routePoints = [start, end];
        } else {
          routePoints = thinRouteLine(routePoints);
        }

        routed.push({
          rows: pair,
          beginning: start,
          ending: end,
          points: routePoints,
          straight,
          label: routeLabel,
          number,
        });
        // Paces the road-routing service between pairs, whether or not this one
        // needed a geocode to get here.
        await sleep(200);
      }

      // Now that every pair has a coordinate, the junctions two routes share can
      // be found and their dots fanned apart — so a location that is one route's
      // beginning and another's ending shows the two dots it really has instead
      // of hiding one under the other. The lines stay on the road.
      const { points: placed, sharedLocations } = spreadCoincidentEndpoints(
        routed.flatMap((route) => [route.beginning, route.ending]),
      );
      // Built out here rather than inside the commit, which has to stay pure to
      // be replayable — the ids come from random uuids, and each route has to
      // hold on to the id of the pin it placed.
      const addedPins: Pin[] = [];
      const addedRoutes: MapRoute[] = [];
      routed.forEach((route, index) => {
        const name = `Route ${String(route.number).padStart(3, "0")}`;
        // The pin goes at the middle of the road the route drives, not at the
        // middle of the straight line between its ends — see pointAlongRoute.
        const middle = routeStopPositions(route.points, 1)[0] ?? route.beginning;
        const pin = routeMidPin(
          middle,
          name,
          config!.defaultOtherKey,
          pairCustomId(route.rows),
          routePlace(route.rows.beginning, route.rows.ending),
        );
        addedPins.push(pin);
        addedRoutes.push(
          newRoute(
            name,
            routeEnd(route.rows.beginning, placed[index * 2]),
            routeEnd(route.rows.ending, placed[index * 2 + 1]),
            route.points,
            pin.id,
            route.straight,
          ),
        );
      });

      // A template file's header fills Configure & Export in as it does from
      // the location upload (see importCsv), and only when a route was added.
      const header = addedRoutes.length > 0 ? (metadata ?? null) : null;
      const fileRegion = header ? headerRegion(header, config!.regions) : null;
      if (addedRoutes.length > 0) {
        // The route list gets a row in the Places panel, exactly as a KMZ
        // does. It is a file somebody uploaded, and the panel is where
        // uploaded files are listed, kept and let go — a route list being a
        // spreadsheet rather than a drawing is not a reason for it to be the
        // one upload with nowhere to appear. The row groups the routes it
        // produced *and* the ATR pin standing at each one's middle, so keeping
        // it keeps the whole job and closing it takes the whole job away. It
        // goes where new work goes, settled inside the step as a KMZ's row is.
        const opened: PlaceFile = {
          id: newPlaceId(),
          name: file.name,
          openedAt: Date.now(),
          ...placementIn(doc, into),
          items: [...addedRoutes.map((r) => r.id), ...addedPins.map((p) => p.id)],
        };
        commit(`adding ${addedRoutes.length} route${addedRoutes.length !== 1 ? "s" : ""}`, (d) => {
          // The ATR run continues from wherever it already stands, so importing
          // routes onto a map that already has ATR pins numbers these after
          // those rather than starting over on top of them. Counted from the
          // document the step is applied to, not from the render this import
          // started on.
          let seq = nextSeq(d.pins, "ATR") - 1;
          return {
            ...d,
            pins: [...d.pins, ...addedPins.map((pin) => ({ ...pin, seq: ++seq }))],
            routes: [...d.routes, ...addedRoutes],
            files: [...d.files, { ...opened, ...placementIn(d, into) }],
            region: header ? (fileRegion?.key ?? "") : d.region,
          };
        });
        if (header) setFileName(headerFileName(config!.defaultFilenameTemplate, header, new Date()));
        // This import's ATR pins and the routes they stand on, whole: a route
        // framed by its pin alone would cut off the drive it counts (DEV-378).
        frameItems([...addedPins.map((pin) => pin.id), ...addedRoutes.map((route) => route.id)]);
        setSearchResult(null);
        setPanelOpen(true);
        collapseSetupAfterImport();
      }

      const taggedByClient = addedPins.filter((pin) => pin.customId).length;
      let message =
        `${addedRoutes.length} route${addedRoutes.length !== 1 ? "s" : ""} added, ` +
        `each with an ATR pin at its middle.`;
      if (taggedByClient > 0) {
        message += ` ${taggedByClient} tagged with their Custom ID.`;
      }
      if (failed.length > 0) {
        message += ` ${failed.length} failed: ${failed.slice(0, 2).join("; ")}${
          failed.length > 2 ? "..." : ""
        }`;
      }
      if (routeFallbacks > 0) {
        message +=
          ` ${routeFallbacks} used a straight connector because OSM routing was unavailable` +
          ` - drawn dashed until an end is dragged and the road route is found.`;
      }
      if (sharedLocations > 0) {
        message += ` ${sharedLocations} junction${
          sharedLocations !== 1 ? "s are" : " is"
        } shared between routes - their dots were moved ${SPREAD_METRES}m apart so each stays visible.`;
      }
      if (header) message += headerSettingsNote(header, fileRegion);
      if (addedRoutes.length > 0) {
        // Said only when the list went somewhere other than the top of
        // Temporary Places, where every upload has always landed: into a
        // folder, or under My Places, where it is kept as it lands.
        const { home, parentId } = placementIn(doc, into);
        if (home === "mine" || parentId !== null) message += ` ${whereItLanded(into, file.name)}`;
      }
      setRouteUploadState((prev) => ({
        ...prev,
        busy: false,
        error: failed.length > 0,
        message,
      }));
      toast(failed.length > 0 ? "info" : "success", message);
    } catch (err) {
      setRouteUploadState((prev) => ({
        ...prev,
        busy: false,
        error: true,
        message: errText(err),
      }));
      toast("error", errText(err));
    }
  }

  // ── Generate ────────────────────────────────────────────────────────
  /**
   * The request for one export: the items, each saying where in the tree it
   * is filed and whether its row is ticked, and the tree itself.
   *
   * `scope` is the container whose tree is being written — its folders and
   * files, as deep as they go, become the file's folders, and the container
   * itself is the document. Null is a flat export: the items alone, arranged
   * at the top of the document, which is what "Save place as…" on a single
   * row writes. Either way the file is the arrangement the panel shows (see
   * places.placesTree and arrangement.ts), because it is built from the same
   * rules over the same items in the same order.
   */
  const exportRequestFor = (
    scope: PlaceContainer | null,
    items: PlaceDoc,
    outName: string,
  ): ExportRequest => {
    const nodes: ExportNode[] = [];
    if (scope) {
      // Parent before child, in the order the panel lists them, so the file's
      // folders come out in the panel's order — one made inside the parent's
      // ATR or Polygons saying so, for the file to write it in there too.
      const walk = (container: PlaceContainer, parent: string) => {
        for (const entry of entriesUnder(doc, container)) {
          const key = entry.type === "file" ? entry.file.id : entry.folder.id;
          const within = entry.type === "folder" ? entry.folder.within : null;
          nodes.push({
            key,
            name: entry.type === "file" ? entry.file.name : entry.folder.name,
            parent,
            ...(within ? { within } : {}),
          });
          walk(entry.type === "file" ? { type: "file", id: key } : { type: "folder", id: key }, key);
        }
      };
      walk(scope, "");
    }
    const known = new Set(nodes.map((node) => node.key));
    const owners = itemOwners(doc);
    // Where an item goes in the file: the node it is filed in, or the
    // document itself for one filed in the scope container — or in nothing
    // the file has a folder for, which a flat export is all of them.
    const containerOf = (id: string): string => {
      const at = owners.get(id);
      return at && at.type !== "heading" && known.has(at.id) ? at.id : "";
    };
    const filed = <T extends { id: string }>(list: T[]): Exported<T>[] =>
      list.map((item) => ({ ...item, container: containerOf(item.id), visible: !hiddenIds.has(item.id) }));
    // Freeze each pin's previewed name into name_override so the exported KMZ
    // matches the list exactly — the backend numbers positionally and can't
    // reproduce sticky numbers or gaps on its own.
    //
    // Named from the *whole* document, then narrowed to the scope: a pin's
    // number is its place in its type group across the map, not within
    // whatever subset is being written, so numbering the subset would export
    // TMC-001 for a pin the list calls TMC-004.
    const finalNames = buildNames(pins);
    const nameById = new Map(pins.map((pin, i) => [pin.id, finalNames[i]]));
    // In the order the panel lists them, which is the order the file has.
    const ordered = exportOrder(items);
    return {
      pins: filed(ordered.pins.map((p) => ({ ...p, nameOverride: nameById.get(p.id) ?? "" }))),
      polygons: filed(ordered.polygons),
      paths: filed(ordered.paths),
      cameras: filed(ordered.cameras),
      icons: filed(ordered.icons),
      nodes,
      // Named from the whole document for the same reason the pins are: the
      // ATR folder's name says what the document's counters have in common,
      // and the names frozen above were written against that answer. Working
      // it out from the subset instead would put "Speed" in the folder name
      // and on the one pin in it at the same time.
      studyFolders: studyFolderNames(pins, doc.studyFolders),
      region,
      fileName: outName,
      format: outFormat,
    };
  };

  /** "8 TMC, 3 ATR, 2 cameras" — what went into a file, for the line under
   *  the export button and the toast. The study counts are the headline, but
   *  a map exported with no pins at all would otherwise report "0 TMC, 0 ATR"
   *  and read as a failure, so the tally names whatever is actually in there. */
  const describeExport = (items: PlaceDoc): string => {
    const written = countByType(items.pins);
    const tally = [
      items.pins.length > 0 && `${written.TMC} TMC`,
      items.pins.length > 0 && `${written.ATR} ATR`,
      written.DWY > 0 && `${written.DWY} DWY`,
      written.OTHER > 0 && `${written.OTHER} Other`,
      items.paths.length > 0 && `${items.paths.length} path${items.paths.length !== 1 ? "s" : ""}`,
      items.cameras.length > 0 &&
        `${items.cameras.length} camera${items.cameras.length !== 1 ? "s" : ""}`,
      items.icons.length > 0 && `${items.icons.length} icon${items.icons.length !== 1 ? "s" : ""}`,
    ].filter((part): part is string => Boolean(part));
    // Areas are not normally worth naming — they accompany the pins rather
    // than being the point — but a file of nothing else needs saying.
    if (tally.length === 0) {
      tally.push(`${items.polygons.length} area${items.polygons.length !== 1 ? "s" : ""}`);
    }
    return tally.join(", ");
  };

  /**
   * A CSV export's pins with whatever their import left out looked up from
   * their coordinates first (DEV-366) — the city, county and state from
   * Google, the streets meeting there from the road network. See
   * placeDetails.ts for which pins need it and what is asked.
   *
   * One pin at a time and paced, as the import's geocoding is, so a long list
   * stays inside what both services allow; the button counts through them.
   * What comes back goes out in this export, and — quietly, since it is a
   * finding rather than an edit — onto the pins themselves, so the next export
   * and the next session need not ask again while a pin stays where it is. A
   * pin nobody could look up still gets its row, with "null" where the words
   * would have been.
   */
  const withPlaceLookups = async (
    request: ExportRequest,
  ): Promise<{ request: ExportRequest; unanswered: number }> => {
    const wanted = request.pins.filter(needsPlaceLookup);
    if (wanted.length === 0) return { request, unanswered: 0 };
    if (mapsStatus !== "ready") return { request, unanswered: wanted.length };
    geocoderRef.current ??= new google.maps.Geocoder();
    const found = new Map<string, PlaceLookup>();
    const keep = new Map<string, PlaceLookup>();
    for (let i = 0; i < wanted.length; i++) {
      setExportProgress(`Looking up ${i + 1} of ${wanted.length}…`);
      const answer = await lookUpPlace(geocoderRef.current, wanted[i]);
      if (answer) {
        found.set(wanted[i].id, answer.lookup);
        if (answer.settled) keep.set(wanted[i].id, answer.lookup);
      }
      if (i < wanted.length - 1) await sleep(PLACE_LOOKUP_PAUSE_MS);
    }
    setExportProgress("");
    if (keep.size > 0) {
      updateQuietly((d) =>
        withPins(
          d,
          d.pins.map((pin) => {
            const lookup = keep.get(pin.id);
            return lookup ? { ...pin, placeLookup: lookup } : pin;
          }),
        ),
      );
    }
    return {
      request: {
        ...request,
        pins: request.pins.map((pin) => {
          const lookup = found.get(pin.id);
          return lookup ? { ...pin, placeLookup: lookup } : pin;
        }),
      },
      unanswered: wanted.length - found.size,
    };
  };

  /** Write one export and hand it to the browser as a download. */
  const runExport = async (request: ExportRequest, items: PlaceDoc) => {
    setSuccessMessage("");
    setGenerating(true);
    try {
      const { request: sent, unanswered } =
        request.format === "csv"
          ? await withPlaceLookups(request)
          : { request, unanswered: 0 };
      const blob = await generateKmz(sent);
      // The typed name with the chosen extension on it once, and nothing in it
      // a filesystem would refuse — the same rule the backend names the
      // attachment by, so the toast can promise the name the file actually has.
      const saved = exportFileName(request.fileName, request.format);
      downloadBlob(blob, saved);
      // A CSV holds the pins and nothing else, so it says only what pins went.
      const written =
        request.format === "csv"
          ? describeExport({ ...items, polygons: [], paths: [], cameras: [], icons: [] })
          : describeExport(items);
      setSuccessMessage(`✓ Saved as ${saved} — ${written}`);
      toast("success", `${request.format.toUpperCase()} generated and downloaded.`);
      if (unanswered > 0) {
        toast(
          "info",
          `${unanswered} pin${unanswered !== 1 ? "s" : ""} could not be looked up` +
            (mapsStatus !== "ready" ? " — Google Maps isn't available" : "") +
            ", so the city, county, state or streets their import left out are null in the CSV.",
        );
      }
    } catch (err) {
      toast("error", `Generate failed: ${errText(err)}`);
    } finally {
      setExportProgress("");
      setGenerating(false);
    }
  };

  /**
   * Export what is selected — Google Earth's "Save Place As".
   *
   * Earth exports the node picked in the Places panel and everything beneath
   * it: one file, one heading, or the whole of My Places. So does this. The
   * scope is chosen in the export step rather than by clicking a row, because a
   * row's label here already belongs to its checkbox — clicking "Pins (12)"
   * toggles the pins, which is what the row looks like it should do — and a
   * label that meant two things depending on where you clicked it would be
   * worse than a control that says plainly what it will write. (A row's own
   * menu offers the same thing as "Save place as…" — see exportPlaceRow.)
   */
  async function handleGenerate() {
    if (!mapHasContent || !region) return;
    const outName = fileName.trim() || "Output";
    const scoped = scopeContents(exportScope.id, doc, placeDoc);
    await runExport(exportRequestFor(containerOfRow(exportScope.id), scoped, outName), scoped);
  }

  /**
   * "Save place as…" from a row's menu — Earth's own entry, on every row.
   *
   * A heading, a file or a folder is written with its whole tree, as the
   * export step would write it. Anything else — one pin, a folder of the
   * arrangement — is written flat: the rows under it, arranged at the top of
   * the document, which for one pin is the pin and whatever the panel files
   * under it. The file is named after the row, the way Earth names one.
   */
  const exportPlaceRow = (node: LayerNode) => {
    if (!region) {
      toast("info", "Pick a region in the export step first — it decides how the pins are named.");
      return;
    }
    const outName = safeFileStem(node.label, "Place");
    const scope = containerOfRow(node.id);
    if (scope) {
      const scoped = scopeContents(node.id, doc, placeDoc);
      void runExport(exportRequestFor(scope, scoped, outName), scoped);
      return;
    }
    const ids = new Set(leafIds(node).flatMap((id) => placeItemOfNode(id)?.id ?? []));
    const items: PlaceDoc = {
      pins: pins.filter((item) => ids.has(item.id)),
      polygons: polygons.filter((item) => ids.has(item.id)),
      paths: paths.filter((item) => ids.has(item.id)),
      cameras: cameras.filter((item) => ids.has(item.id)),
      icons: icons.filter((item) => ids.has(item.id)),
      routes: [],
    };
    void runExport(exportRequestFor(null, items, outName), items);
  };

  // ── Map tools ───────────────────────────────────────────────────────
  // The armed path colour by name, for the prose the menu and the hint use —
  // "light blue", not the "ltblu" the palette keys it by.
  const pathColorLabel =
    config.otherPinPresets.find((preset) => preset.key === pathColor)?.label.toLowerCase() ??
    pathColor;

  // And the armed icon by name — "red car", the two halves of the choice in the
  // order somebody would say them.
  const armedIconColorLabel =
    config.otherPinPresets.find((preset) => preset.key === armedColor)?.label.toLowerCase() ??
    armedColor;
  const armedIconLabel = armedShape
    ? `${armedIconColorLabel} ${armedShape.label.toLowerCase()}`
    : "icon";

  // Everything the toolbar's tool menu offers. Adding a tool later — draw path,
  // measure — is one more entry here; the menu renders whatever it is given.
  //
  // Street View reshapes these rather than adding rows: placing stops being a
  // mode there (no map clicks reach through the panorama, so it becomes a
  // one-shot "at the spot you're standing"), and drawing traces the ground in
  // the imagery instead of the map.
  const mapTools: MapTool[] = [
    {
      id: "drop-pin",
      label: streetViewOpen ? "Pin this spot" : "Drop pin",
      activeLabel: "Click map to pin",
      description: streetViewOpen
        ? "Drop a pin at the spot you're standing in"
        : dropMode
          ? "Click the map to place a pin — press Esc to stop"
          : "Click a point on the map to place a pin",
      icon: <IconPin size={14} />,
      active: streetViewOpen ? undefined : dropMode,
      disabled: mapsStatus !== "ready",
      onSelect: streetViewOpen ? dropPinAtStreetView : toggleDropMode,
    },
    {
      id: "draw-polygon",
      label: streetViewOpen ? "Trace area" : "Draw polygon",
      activeLabel: streetViewOpen ? "Click ground points" : "Click map to draw",
      description: streetViewOpen
        ? streetViewDraw
          ? "Click ground points in the imagery — drag to look around between corners"
          : "Trace an area by clicking points on the ground in Street View"
        : drawMode
          ? "Click to add corners, right-click to finish — press Esc to stop"
          : "Draw a study-area polygon on the map",
      icon: <IconPolygon size={14} />,
      active: streetViewOpen ? streetViewDraw : drawMode,
      disabled: mapsStatus !== "ready",
      onSelect: streetViewOpen ? toggleStreetViewDraw : toggleDrawMode,
      // The square hangs off the row's ">" (DEV-381) and the row is still the
      // freeform tool. Not offered in Street View: the row traces the ground
      // in the imagery there, and a square needs a click on the map.
      optionsLabel: "Polygon shape",
      subtools: streetViewOpen
        ? undefined
        : [
            {
              id: "draw-square",
              label: "Draw a square",
              activeLabel: "Click map to place square",
              description: squareMode
                ? "Click the map to place the square — press Esc to stop"
                : `Click the map to place a ${SQUARE_SIDE_M} m × ${SQUARE_SIDE_M} m square`,
              icon: <IconSquare size={14} />,
              active: squareMode,
              disabled: mapsStatus !== "ready",
              onSelect: toggleSquareMode,
            },
          ],
    },
    {
      id: "draw-path",
      label: "Add path",
      activeLabel: `Click map to draw ${pathColorLabel} path`,
      description: pathMode
        ? "Click points along the line, right-click to finish — press Esc to stop"
        : `Draw an open line, in ${pathColorLabel}`,
      icon: <IconPath size={14} />,
      active: pathMode,
      // Unlike placing a pin or a camera, a path takes many clicks, and the
      // panorama has no way to gather them — its trace tool draws areas.
      disabled: mapsStatus !== "ready" || streetViewOpen,
      onSelect: togglePathMode,
      // The same palette an OTHER pin picks from, so a line and the pin it
      // belongs to can be given the one colour.
      optionsLabel: "Path color",
      options: config.otherPinPresets.map((preset) => ({
        id: preset.key,
        label: preset.label,
        color: preset.hex,
        selected: pathColor === preset.key,
        onSelect: () => armPathColor(preset.key),
      })),
    },
    {
      id: "add-camera",
      label: streetViewOpen ? "Camera here" : "Add camera",
      activeLabel: "Click map to place camera",
      description: streetViewOpen
        ? "Place a camera at the spot you're standing in"
        : cameraMode
          ? "Click the map to place a camera — press Esc to stop"
          : "Click a point in the map to place a camera marker",
      icon: <IconCamera size={14} />,
      active: streetViewOpen ? undefined : cameraMode,
      disabled: mapsStatus !== "ready",
      onSelect: streetViewOpen ? addCameraAtStreetView : toggleCameraMode,
    },
    {
      id: "add-icon",
      label: streetViewOpen ? "Icon here" : "Add icon",
      activeLabel: `Click map to place ${armedIconLabel}`,
      description: streetViewOpen
        ? `Place the ${armedIconLabel} at the spot you're standing in`
        : iconMode
          ? `Click the map to place the ${armedIconLabel} — press Esc to stop`
          : "Pick an icon and a colour, then click the map",
      icon: <IconSticker size={14} />,
      active: streetViewOpen ? undefined : iconMode,
      disabled: mapsStatus !== "ready" || config.iconShapes.length === 0,
      // The row opens the picker rather than arming straight away: which icon
      // and what colour is the whole of this tool, and arming without asking
      // would mean placing last week's choice by accident. Once armed it
      // toggles, so a second visit to the row is the way back out — the same
      // press that turns any other tool off.
      onSelect: streetViewOpen
        ? addIconAtStreetView
        : iconMode
          ? () => setIconMode(false)
          : () => setIconPickerOpen(true),
    },
    {
      id: "ruler",
      label: "Ruler",
      activeLabel: `Measuring: ${rulerShapeInfo(rulerTab).label.toLowerCase()}`,
      description: rulerOpen
        ? "Click the map to measure — press Esc to clear, again to close"
        : "Measure a distance, a perimeter or an area on the map",
      icon: <IconRuler size={14} />,
      active: rulerOpen,
      // Nothing to measure over the panorama, and the ruler's gestures are all
      // map clicks — the same reason the path tool stands down in Street View.
      disabled: mapsStatus !== "ready" || streetViewOpen,
      onSelect: toggleRuler,
    },
    // Directions are the other way of asking how far: a right-click on the two
    // places, driven along real roads — see MapContextMenu. It needs no row
    // here because there is nothing to arm, and it answers a different question
    // from the ruler above, which measures the ground rather than the drive.
  ];

  return (
    <div
      className={`app ${sidebarIsCollapsed ? "sidebar-collapsed" : ""} ${
        // On the shell rather than on the panel: the drawer's column is a track
        // of the workspace grid, and the grid is what has to know it is open.
        panelOpen ? "drawer-open" : ""
      }`}
      // Out of reach behind the location picker, which is portalled outside
      // it: nothing on the map is for changing while a list waits on it.
      inert={locationSelection !== null}
    >
      <header className="app-header">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <IconPin size={18} />
          </div>
          <div className="brand-text">
            <div className="brand-name">NDS</div>
            <div className="brand-sub">Field Mapping</div>
          </div>
          <span className="badge badge-version">v{config.version}</span>
          <button
            className="sidebar-toggle"
            type="button"
            aria-controls="project-sidebar"
            aria-expanded={!sidebarIsCollapsed}
            aria-label={sidebarIsCollapsed ? "Show project setup" : "Hide project setup"}
            title={sidebarIsCollapsed ? "Show project setup" : "Hide project setup"}
            onClick={() => setSidebarCollapsed((current) => !current)}
          >
            {sidebarIsCollapsed ? <IconChevronRight size={17} /> : <IconChevronLeft size={17} />}
          </button>
        </div>

        <div className="header-title">
          <div className="header-title-copy">
            <span className="header-eyebrow">Workspace</span>
            <h1 className="page-title">Build your KMZ</h1>
          </div>
        </div>
        <div className="header-stats" aria-label="Project status">
          <div className="status-copy">
            <span className={`status-dot ${pins.length > 0 ? "is-ready" : ""}`} />
            {pins.length > 0 ? "Ready to configure" : "Waiting for locations"}
          </div>
          <span className="header-divider" />
          <span className="header-region">{regionInfo?.label ?? ""}</span>
          <button
            className="btn btn-header"
            disabled={pins.length + routes.length + cameras.length + icons.length === 0}
            title="Location details"
            aria-expanded={panelOpen}
            aria-controls="location-details"
            onClick={() => setPanelOpen((open) => !open)}
          >
            <IconList size={15} />
            {pins.length} pin{pins.length !== 1 ? "s" : ""}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside id="project-sidebar" className="sidebar">
          <nav className="sidebar-rail" aria-label="Workspace shortcuts">
            <button
              type="button"
              className="sidebar-rail-action"
              aria-label="Open Add locations"
              title="Add locations"
              onClick={() => openSidebarSection("locations")}
            >
              <IconPin size={18} />
              <span>Add</span>
            </button>
            <button
              type="button"
              className="sidebar-rail-action"
              aria-label="Open Configure and export"
              title="Configure & export"
              onClick={() => openSidebarSection("export")}
            >
              <IconDownload size={18} />
              <span>Export</span>
            </button>
            <button type="button" className="sidebar-rail-action" aria-label="Open Places" title="Places"
              onClick={() => { setSidebarCollapsed(false); setSetupOpen(false); setPlacesOpen(true); }}>
              <IconFolder size={18} /><span>Places</span>
            </button>
            <button type="button" className="sidebar-rail-action" aria-label="Open Layers" title="Layers"
              onClick={() => { setSidebarCollapsed(false); setSetupOpen(false); setLayersOpen(true); }}>
              <IconLayers size={18} /><span>Layers</span>
            </button>
          </nav>
          <div className="sidebar-panels" aria-hidden={sidebarIsCollapsed} inert={sidebarIsCollapsed}>
          <WorkspacePanel id="setup-panel" title="Project setup" icon={<IconPin size={15} />}
            open={setupOpen} onToggle={() => setSetupOpen((open) => !open)} className="setup-panel">
          <div className="sidebar-intro" aria-hidden={sidebarIsCollapsed} inert={sidebarIsCollapsed}>
            <div className="workflow-mode-toggle" role="tablist" aria-label="Import mode">
              <button
                type="button"
                role="tab"
                className={workflowMode === "pins" ? "is-active" : ""}
                aria-selected={workflowMode === "pins"}
                onClick={() => setWorkflowMode("pins")}
              >
                <IconPin size={14} />
                Pins
              </button>
              <button
                type="button"
                role="tab"
                className={workflowMode === "routes" ? "is-active" : ""}
                aria-selected={workflowMode === "routes"}
                onClick={() => setWorkflowMode("routes")}
              >
                <IconPath size={14} />
                Routes
              </button>
            </div>
            <p className="workflow-mode-hint">
              {workflowMode === "pins" ? "Import locations or search the map." : "Import a route list to place ATR pins along streets."}
            </p>
          </div>

          <div className="sidebar-scroll" aria-hidden={sidebarIsCollapsed} inert={sidebarIsCollapsed}>
            <div className="workflow-section" ref={locationsSectionRef}>
              <div className="sidebar-step">
                <span className="step-num">1</span>
                <div>
                  <strong>Add locations</strong>
                  <small>
                    {workflowMode === "pins"
                      ? "Search on the map, or import a file"
                      : "Upload a route list"}
                  </small>
                </div>
              </div>
              {workflowMode === "pins" ? (
                <UploadPanel
                  loaded={uploadState.loaded}
                  busy={uploadState.busy}
                  statusMessage={uploadState.message}
                  statusIsError={uploadState.error}
                  onFile={handleFile}
                />
              ) : (
                <RouteUploadPanel
                  fileName={routeUploadState.fileName}
                  busy={routeUploadState.busy}
                  statusMessage={routeUploadState.message}
                  statusIsError={routeUploadState.error}
                  onFile={handleRouteFile}
                />
              )}
            </div>

            <div
              className={`workflow-section ${mapHasContent ? "" : "is-locked"}`}
              ref={exportSectionRef}
            >
              <div className="workflow-section-body" inert={!mapHasContent}>
                <div className="sidebar-step">
                  <span className="step-num">2</span>
                  <div>
                    <strong>Configure &amp; export</strong>
                    <small>Set the region, output name and format</small>
                  </div>
                </div>
                <SettingsPanel
                  config={config}
                  region={region}
                  fileName={fileName}
                  locked={!mapHasContent}
                  generating={generating}
                  progress={exportProgress}
                  successMessage={successMessage}
                  onRegionChange={changeRegion}
                  onFileNameChange={setFileName}
                  onResetFileName={() => setFileName(config.defaultFilenameTemplate)}
                  onGenerate={() => void handleGenerate()}
                  scopes={scopeChoices}
                  scopeId={exportScope?.id ?? PLACE_ROOT.mine}
                  onScopeChange={setExportScopeId}
                  exportFormat={outFormat}
                  onExportFormatChange={setExportFormat}
                />
              </div>
              {!mapHasContent && (
                <div className="section-lock">
                  <span className="section-lock-badge">
                    <IconLock size={13} />
                    Add something to the map to unlock
                  </span>
                </div>
              )}
            </div>
          </div>

          </WorkspacePanel>
          <WorkspacePanel id="places-panel" title="Places" icon={<IconFolder size={15} />}
            className="tree-panel"
            open={placesOpen} onToggle={() => setPlacesOpen((open) => !open)}
            hiddenCount={hiddenCount(placesRows, placeVis)} busy={placesBusy}
            hiddenNote="Rows switched off — your files and exports are unchanged"
            actions={
              // Earth's Add ▸ Folder, for whoever would rather not right-click.
              // The same rule for where it goes as the menus: inside the
              // picked folder or heading, else at the top of Temporary Places.
              <button
                type="button"
                className="workspace-panel-action"
                title="New folder"
                aria-label="New folder"
                onClick={() => createPlaceFolder(null)}
              >
                <IconFolderPlus size={15} />
              </button>
            }>
            <PlacesPanel
              tree={placesRows}
              state={placeVis}
              collapsed={collapsedPlaces}
              onToggle={(node) => setPlaceVis((state) => toggleLayer(node, state))}
              onCollapse={collapsePlaceGroup}
              onRemove={closePlaceFile}
              onDropNode={dropPlaceRow}
              canDrop={(draggedId, targetId) => canFileRow(doc, draggedId, targetId)}
              onDelete={deletePlaceRow}
              selectedId={placesPick}
              onSelect={pickPlaceRow}
              onFocus={focusPlaceRow}
              onActivate={flyToPlaceRow}
              onRename={renamePlaceRow}
              onNewFolder={createPlaceFolder}
              renameRequest={placesRename}
              onExport={exportPlaceRow}
            />
          </WorkspacePanel>
          <WorkspacePanel id="layers-panel" title="Layers" icon={<IconLayers size={15} />}
            className="tree-panel"
            open={layersOpen} onToggle={() => setLayersOpen((open) => !open)}
            hiddenCount={hiddenCount(basemapTree, layers)}
            hiddenNote="Parts of Google's basemap switched off — your own work is unchanged">
            <p className="workspace-panel-note">
              Choose what appears under your work: Google&apos;s basemap and the pricing map.
            </p>
            <LayersPanel
              title="Layers"
              id="layers"
              // Pricing Map first: it is what analysts open this panel for.
              tree={[pricingRoot, ...basemapTree]}
              state={layersPanelState}
              collapsed={layersPanelFlipped}
              onToggle={(node) => {
                if (!isPricingRow(node.id)) {
                  setLayers((state) => toggleLayer(node, state));
                  return;
                }
                // Visibility only: a tick decides what is drawn, never what
                // is open, and the file is fetched on the first one.
                setPricingVis((state) => toggleLayer(node, state));
                loadPricingMap();
              }}
              onCollapse={(id) => {
                if (!isPricingRow(id)) {
                  collapseLayerGroup(id);
                  return;
                }
                // Opening a folder shows nothing and shutting one hides
                // nothing — only its checkbox does either. Opening the entry
                // itself is how its rows are asked for.
                setPricingOpened((was) => {
                  const next = new Set(was);
                  if (!next.delete(id)) next.add(id);
                  return next;
                });
                if (id === PRICING_ROOT) loadPricingMap();
              }}
            />
          </WorkspacePanel>
          </div>

          <footer className="sidebar-footer">
            <div className="sidebar-user-slot">
              {userLabel !== "" && (
                <SidebarUserMenu
                  name={userLabel}
                  detail={
                    currentUser?.displayName && currentUser?.samAccountName
                      ? currentUser.samAccountName
                      : "Windows account"
                  }
                  title={`Signed in as ${currentUser?.remoteUser ?? userLabel} (auto-detected from Windows)`}
                  onLogout={() => logout()}
                />
              )}
            </div>
            <button
              className="theme-toggle"
              type="button"
              aria-label={`Switch the workspace to ${theme === "light" ? "dark" : "light"} mode`}
              title={`Switch the workspace to ${theme === "light" ? "dark" : "light"} mode (the map has its own switch)`}
              onClick={() => setTheme((current) => current === "light" ? "dark" : "light")}
            >
              <span className="theme-toggle-track" aria-hidden="true">
                <IconSun size={13} className="theme-icon theme-icon-sun" />
                <IconMoon size={13} className="theme-icon theme-icon-moon" />
                <span className="theme-toggle-thumb" />
              </span>
              <span className="theme-toggle-label">{theme === "light" ? "Light" : "Dark"}</span>
            </button>
          </footer>
        </aside>

        <main className="main">

        <section className="content">
          <div className="map-shell">
            <div className="map-toolbar">
              <div className="map-toolbar-actions">
                {/* First in the row, ahead of the tools. Searching is how most
                    sessions start — you go to the place before you do anything
                    to it — and it used to float over the map's top-left corner,
                    covering the very ground it had just found. In the toolbar it
                    covers nothing, and the controls that act on what it finds
                    read left to right after it. */}
                <SearchPanel
                  mapsStatus={mapsStatus}
                  mapsError={mapsError}
                  mapTick={mapTick}
                  getMap={getMap}
                  onSelectResult={showSearchResult}
                  resultShown={searchResult !== null}
                  onClearResult={() => setSearchResult(null)}
                />
                <MapToolsMenu tools={mapTools} />
                {/* Walks the map back a change at a time, and forward again.
                    Named after the step it would reverse, so it is clear what
                    is about to come back before the button is pressed — and
                    greyed out when there is nothing behind it. Ctrl+Z / Ctrl+
                    Shift+Z do the same, so this is their discoverable half. */}
                {!streetViewOpen && (
                  <div className="map-history" role="group" aria-label="Undo and redo">
                    <button
                      type="button"
                      className="btn btn-sm map-drop-toggle map-history-btn"
                      disabled={!undoLabel}
                      aria-label={undoLabel ? `Undo ${undoLabel}` : "Nothing to undo"}
                      title={
                        undoLabel
                          ? `Undo ${undoLabel} — or press Ctrl+Z`
                          : "Nothing to undo yet"
                      }
                      onClick={undoStep}
                    >
                      <IconRotateCcw size={14} />
                      <span className="map-undo-label">Undo</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm map-drop-toggle map-history-btn map-history-redo"
                      disabled={!redoLabel}
                      aria-label={redoLabel ? `Redo ${redoLabel}` : "Nothing to redo"}
                      title={
                        redoLabel
                          ? `Redo ${redoLabel} — or press Ctrl+Shift+Z`
                          : "Nothing to redo"
                      }
                      onClick={redoStep}
                    >
                      <IconRotateCw size={14} />
                    </button>
                  </div>
                )}
                {/* Deletes whatever the map has picked — pin or area — and sits
                    greyed out until something is. The Delete key does the same
                    thing, so this is the discoverable half of one gesture. */}
                {!streetViewOpen && (
                  <button
                    type="button"
                    className="btn btn-sm map-drop-toggle map-delete-toggle"
                    aria-label={mapSelectionLabel ? `Delete ${mapSelectionLabel}` : "Delete"}
                    disabled={!mapSelectionLabel}
                    title={
                      mapSelectionLabel
                        ? `Remove ${mapSelectionLabel} from the map — or press Delete`
                        : "Click a pin, an area or a camera on the map to pick it, then delete it here"
                    }
                    onClick={deleteMapSelection}
                  >
                    <IconTrash size={14} />
                    <span className="map-delete-label">
                      {mapSelectionLabel ? `Delete ${mapSelectionLabel}` : "Delete"}
                    </span>
                  </button>
                )}
                <div className="map-view-toggle" role="group" aria-label="Map view">
                  <button
                    type="button"
                    className={mapView === "roadmap" ? "is-active" : ""}
                    aria-pressed={mapView === "roadmap"}
                    onClick={() => setMapView("roadmap")}
                  >
                    Map
                  </button>
                  <button
                    type="button"
                    className={mapView === "satellite" ? "is-active" : ""}
                    aria-pressed={mapView === "satellite"}
                    onClick={() => setMapView("satellite")}
                  >
                    Satellite
                  </button>
                </div>
                <div className="map-view-toggle map-theme-toggle" role="group" aria-label="Map theme">
                  <button
                    type="button"
                    className={mapTheme === "light" ? "is-active" : ""}
                    aria-pressed={mapTheme === "light"}
                    aria-label="Light map"
                    title="Light map"
                    onClick={() => setMapTheme("light")}
                  >
                    <IconSun size={13} />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    className={mapTheme === "dark" ? "is-active" : ""}
                    aria-pressed={mapTheme === "dark"}
                    aria-label="Dark map"
                    title="Dark map"
                    onClick={() => setMapTheme("dark")}
                  >
                    <IconMoon size={13} />
                    <span>Dark</span>
                  </button>
                </div>
              </div>
            </div>

            <div className={`map-area ${streetViewOpen ? "is-street-view" : ""}`}>
            <MapCanvas
              mapsStatus={mapsStatus}
              mapsError={mapsError}
              pins={pins}
              polygons={polygons}
              paths={paths}
              cameras={cameras}
              icons={icons}
              iconShapes={config.iconShapes}
              routes={routes}
              referenceLayer={pricingMap}
              referenceShown={pricingShown}
              layers={layers}
              hiddenIds={hiddenIds}
              fitRequest={fitRequest}
              searchResult={searchResult}

              onReferencePointContextMenu={(point, at) =>
                setDirectionsMenu({ at, point })
              }
              defaultOtherKey={config.defaultOtherKey}
              otherPinPresets={config.otherPinPresets}
              mapTheme={mapTheme}
              mapView={mapView}
              dropMode={dropMode}
              drawMode={drawMode}
              squareMode={squareMode}
              pathMode={pathMode}
              pathColor={pathColor}
              cameraMode={cameraMode}
              iconMode={iconMode}
              rulerShape={rulerShape}
              rulerPoints={rulerPoints}
              rulerDone={rulerDone}
              rulerMouseNav={rulerMouseNav}
              onRulerPoint={addRulerPoint}
              onRulerCursor={setRulerCursor}
              onRulerFinish={finishRuler}
              onRulerUndo={undoRulerPoint}
              measuredRoute={measuredRoute}
              sidebarCollapsed={sidebarIsCollapsed}
              panelOpen={panelOpen}
              hoveredPinId={hoveredPinId}
              focusPinId={focusPinId}
              focusPinSignal={focusPinSignal}
              onMapReady={handleMapReady}
              onMapClick={(lat, lon) => {
                dropPinAt(lat, lon);
                // One pin per arming, the same bargain Draw polygon makes: the
                // click that places a pin also disarms the mode, so the next
                // click on the map can't quietly add one you didn't mean.
                setDropMode(false);
              }}
              onMarkerDragState={(id) => {
                if (id) beginMarkerDrag();
                setDraggingPinId(id);
              }}
              onMarkerDragged={moveMarker}
              onRouteDotDragState={(drag) => {
                if (drag) {
                  beginDotDrag(drag.routeId, drag.role);
                  return;
                }
                // The drop. A dot that landed somewhere new has its route
                // driven along the roads to where it now is, which brings the
                // ATR pin back onto the road with it.
                const dropped = dotDragRef.current;
                dotDragRef.current = null;
                if (dropped) void rerouteAfterDotDrag(dropped);
              }}
              onRouteDotDragged={moveRouteDot}
              onMarkerClick={(id) => {
                setPanelOpen(true);
                setHighlightId(id);
                selectPin(id);
              }}
              onMarkerContextMenu={(id, at) => {
                // Not while a tool is armed. Right-click already means "finish
                // this shape" to a trace in progress, and a menu opening over a
                // pin instead — because the pointer happened to be on one —
                // would be the trace refusing to end for no visible reason. The
                // pricing map's points go inert under the same rule, in the
                // canvas; pins cannot, because they stay clickable throughout.
                if (anyMapMode) return;
                const point = pinAsDirectionsPoint(id);
                if (point) setDirectionsMenu({ at, point });
              }}
              onPolygonAdd={addPolygon}
              onPathAdd={addPath}
              onSquareAdd={(lat, lon) => {
                addSquareAt(lat, lon);
                // One square per arming, the bargain every placing tool makes:
                // the click that puts it down also disarms the mode.
                setSquareMode(false);
              }}
              onCameraAdd={(lat, lon) => {
                addCameraAt(lat, lon);
                // One camera per arming, the same bargain the other tools make:
                // the click that places it also disarms the mode.
                setCameraMode(false);
              }}
              onIconAdd={(lat, lon) => {
                addIconAt(lat, lon);
                setIconMode(false);
              }}
              onDrawFinish={() => {
                // Whichever trace was running is the one that just finished —
                // only ever one is armed.
                setDrawMode(false);
                setPathMode(false);
              }}
              onPolygonChange={updatePolygon}
              onPolygonMove={movePolygon}
              onPathChange={updatePath}
              onPathMove={movePath}
              onPolygonRemove={removePolygon}
              onPathRemove={removePath}
              selectedPolygonId={selectedPolygonId}
              onPolygonSelect={selectPolygon}
              selectedPathId={selectedPathId}
              onPathSelect={selectPath}
              selectedPinId={selectedPinId}
              onCameraDragged={moveCamera}
              onCameraSelect={selectCamera}
              selectedCameraId={selectedCameraId}
              onIconDragged={moveIcon}
              onIconSelect={selectIcon}
              selectedIconId={selectedIconId}
              // A half-named drive deliberately survives this. Clearing the pick
              // is how you get a clean look at the map, and needing to pan or
              // deselect between the two right-clicks is ordinary — Esc is the
              // way out of the gesture, not a stray click on the ground.
              onSelectionClear={clearMapSelection}
              onStreetViewChange={(open) => {
                setStreetViewOpen(open);
                // Neither map mode can fire behind the panorama, so entering
                // Street View disarms them rather than leaving a dead "click
                // the map" state showing. Leaving it abandons a half-traced
                // area, which can't be continued from the map anyway.
                if (open) {
                  setDropMode(false);
                  setDrawMode(false);
                  setSquareMode(false);
                  setPathMode(false);
                  setCameraMode(false);
                  setIconMode(false);
                  // The ruler goes with them, and takes its measurement with
                  // it: every one of its gestures is a click on the map, and
                  // there is no map behind the panorama to make them on.
                  setRulerOpen(false);
                  clearRuler();
                } else {
                  stopStreetViewTrace();
                }
              }}
              streetViewDrawMode={streetViewDraw}
              streetViewDraft={streetViewDraft}
              onStreetViewPoint={addStreetViewCorner}
              onNotice={(text) => toast("info", text)}
            />

            {dropMode && (
              <div className="map-drop-hint" role="status">
                <IconPin size={14} />
                <span>Click anywhere on the map to drop a pin</span>
                <kbd>Esc</kbd>
              </div>
            )}

            {drawMode && (
              <div className="map-drop-hint" role="status">
                <IconPolygon size={14} />
                <span>
                  Click corners, right-click to finish · <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes
                  one back · drag edges to reshape
                </span>
                <kbd>Esc</kbd>
              </div>
            )}

            {squareMode && (
              <div className="map-drop-hint" role="status">
                <IconSquare size={14} />
                <span>
                  Click the map to place a {SQUARE_SIDE_M} m × {SQUARE_SIDE_M} m square centred
                  there
                </span>
                <kbd>Esc</kbd>
              </div>
            )}

            {pathMode && (
              <div className="map-drop-hint" role="status">
                {/* Coloured in the line's own colour, so the pill that says a
                    path is being drawn also says which one. */}
                <span
                  className="hint-swatch"
                  style={{ color: pathLineHex(pathColor, config.otherPinPresets) }}
                >
                  <IconPath size={14} />
                </span>
                <span>
                  Drawing a {pathColorLabel} path · click points along the line, right-click
                  to finish · <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes one back · drag the line to
                  reshape
                </span>
                <kbd>Esc</kbd>
              </div>
            )}

            {cameraMode && (
              <div className="map-drop-hint" role="status">
                <IconCamera size={14} />
                <span>Click anywhere on the map to place a camera</span>
                <kbd>Esc</kbd>
              </div>
            )}

            {iconMode && armedShape && (
              <div className="map-drop-hint" role="status">
                {/* The icon itself, in its own colour: the pill that says one is
                    armed may as well be the one thing that shows which. */}
                <span className="hint-swatch">
                  <IconArt
                    path={armedShape.path}
                    tint={iconTintHex(armedColor, config.otherPinPresets)}
                    size={18}
                  />
                </span>
                {/* No "change icon" control in here: the pill is deliberately
                    click-through, so a drop aimed at the bottom of the map is
                    never swallowed by it. Reopening the picker is the tool row,
                    which is where it was opened from. */}
                <span>Click anywhere on the map to place the {armedIconLabel}</span>
                <kbd>Esc</kbd>
              </div>
            )}

            {rulerShape && (
              <div className="map-drop-hint" role="status">
                <IconRuler size={14} />
                <span>
                  {rulerShape === "circle"
                    ? "Click the centre, then a point on the edge"
                    : rulerShapeInfo(rulerShape).points === 2
                      ? "Click the two ends of the line"
                      : "Click points along the shape, right-click to finish"}
                  {rulerPoints.length > 0 && (
                    <>
                      {" "}
                      · <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes one back
                    </>
                  )}
                </span>
                <kbd>Esc</kbd>
              </div>
            )}

            {/* Half a drive, waiting for its other end. The one pill that names
                its subject: the right-click that completes this is going to be
                made somewhere else on the map, possibly after a pan, and by
                then there is nothing else on screen still saying which end was
                already chosen or which way round the journey runs. */}
            {pendingEnd && (
              <div className="map-drop-hint" role="status">
                <IconRuler size={14} />
                <span>
                  Directions {pendingEnd.end}{" "}
                  <b className="map-hint-name">{pendingEnd.point.name}</b> · right-click the
                  other end and choose “Directions {pendingEnd.end === "from" ? "to" : "from"}{" "}
                  here”
                </span>
                <kbd>Esc</kbd>
              </div>
            )}

            {/* What is picked, and the key that removes it — the shortcut has
                nowhere else to announce itself. Stands down while a mode is
                armed, or while a drive is half named, so the pills never land
                on top of each other. */}
            {mapSelectionLabel && !anyMapMode && !pendingEnd && (
              <div className="map-drop-hint" role="status">
                {selectedPin ? (
                  <IconPin size={14} />
                ) : selectedCamera ? (
                  <IconCamera size={14} />
                ) : selectedIcon ? (
                  <IconSticker size={14} />
                ) : selectedPath ? (
                  <IconPath size={14} />
                ) : (
                  <IconPolygon size={14} />
                )}
                <span>
                  <b className="map-hint-name">{mapSelectionLabel}</b> selected · press{" "}
                  <kbd>Del</kbd> to remove
                  {/* Directions used to be announced here, because a hub that
                      only took a click while a pin was picked would otherwise
                      never have been found. Right-click needs no such notice:
                      the gesture is on the thing it is about, and a menu is
                      where people already look for one. */}
                </span>
              </div>
            )}

            {/* Street View has no room for the map's right-click/double-click
                gestures — those belong to Google's own look-around — so the
                trace is finished from explicit controls instead. */}
            {streetViewDraw && (
              <>
                {/* Aiming mark for "Place centre", which needs no field-of-view
                    guess and so lands where it says it will. */}
                <div className="map-sv-crosshair" aria-hidden="true">
                  <span />
                </div>
                <div className="map-sv-hint" role="status">
                  <IconPolygon size={14} />
                  <span>
                    {streetViewDraft.length === 0
                      ? "Click the ground, or aim the crosshair and place it"
                      : `${streetViewDraft.length} corner${streetViewDraft.length === 1 ? "" : "s"} placed`}
                  </span>
                  <div className="map-sv-hint-actions">
                    <button
                      type="button"
                      className="is-step"
                      onClick={() => stepStreetView(true)}
                      title="Step back along the street"
                      aria-label="Step back along the street"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="is-step"
                      onClick={() => stepStreetView(false)}
                      title="Step forward, the way you're facing"
                      aria-label="Step forward, the way you're facing"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={placeStreetViewCentre}
                      title="Place a corner where the crosshair meets the ground"
                    >
                      Place centre
                    </button>
                    <button
                      type="button"
                      onClick={undoStreetViewCorner}
                      disabled={streetViewDraft.length === 0}
                    >
                      Undo
                    </button>
                    <button
                      type="button"
                      className="is-primary"
                      onClick={finishStreetViewArea}
                      disabled={streetViewDraft.length < 3}
                    >
                      Finish area
                    </button>
                    <button type="button" onClick={stopStreetViewTrace}>
                      Cancel
                    </button>
                  </div>
                </div>
              </>
            )}

            {!panelOpen && pins.length + cameras.length + icons.length + routes.length > 0 && (
              <button className="pin-reopen" onClick={() => setPanelOpen(true)}>
                <IconList size={14} />{" "}
                {pins.length > 0 ? `Show pins (${pins.length})`
                  : cameras.length > 0 ? `Show cameras (${cameras.length})`
                  : icons.length > 0 ? `Show icons (${icons.length})` : "Show routes"}
              </button>
            )}

            {/* Directions for the selected pin remain beside the map search. */}
            <div className="map-left-rail">
              {/* Only while the ruler is armed, and above the route list
                  because a measurement being taken is the more immediate of the
                  two. Both are live readings taken off the map, which is what
                  keeps them here rather than in the sidebar's panels: the
                  numbers have to stay up while the map is being clicked, and a
                  collapsed sidebar would take them away mid-measurement. */}
              {rulerShape && (
                <RulerPanel
                  shape={rulerShape}
                  onShapeChange={pickRulerTab}
                  points={rulerPoints}
                  cursor={rulerDone ? null : rulerCursor}
                  ground={rulerGround}
                  groundState={rulerGroundState}
                  groundError={rulerGroundError}
                  profile={rulerProfile}
                  samples={rulerSamples}
                  showProfile={rulerShowProfile}
                  onShowProfileChange={setRulerShowProfile}
                  lengthUnitId={rulerLengthUnit}
                  onLengthUnitChange={setRulerLengthUnit}
                  areaUnitId={rulerAreaUnit}
                  onAreaUnitChange={setRulerAreaUnit}
                  mouseNavigation={rulerMouseNav}
                  onMouseNavigationChange={setRulerMouseNav}
                  onSave={saveRulerMeasurement}
                  onClear={clearRuler}
                  onClose={toggleRuler}
                />
              )}

              {/* The route behind the picked pin's reading. Rendered off the
                  pick and the reading and nothing else, which is the whole of
                  how it keeps step: pick another pin and it is that pin's
                  route, measure again and it is the new one, clear the reading
                  and it is gone. */}
              {selectedPin &&
                (selectedPin.pricingDistance || measuringPinIds.has(selectedPin.id)) && (
                  <DirectionsPanel
                    pin={selectedPin}
                    pinName={pinName(selectedPin.id)}
                    measuring={measuringPinIds.has(selectedPin.id)}
                    onClear={() => clearPricingDistance(selectedPin.id)}
                  />
                )}
            </div>

            {/* Outside .map-area's overflow, and last, so a menu opened on a
                marker near an edge is neither clipped by the map nor drawn
                under the pin drawer. It positions itself in viewport
                coordinates, so where it sits in the tree costs it nothing. */}
            {directionsMenu && (
              <MapContextMenu
                at={directionsMenu.at}
                point={directionsMenu.point}
                pending={
                  pendingEnd && sameEnd(pendingEnd.point, directionsMenu.point)
                    ? pendingEnd.end
                    : null
                }
                onPick={(end) => nameDirectionsEnd(end, directionsMenu.point)}
                onClose={() => setDirectionsMenu(null)}
              />
            )}
            </div>
            <div className="legend-chips" aria-label="What's on the map">
              {/* Only worth a chip once a file has brought some in. */}
              {counts.SOURCE > 0 && (
                <span className="chip">
                  <i className="dot dot-source" /> Unassigned <b>{counts.SOURCE}</b>
                </span>
              )}
              <span className={`chip ${counts.TMC ? "" : "chip-muted"}`}>
                <i className="dot dot-tmc" /> TMC <b>{counts.TMC}</b>
              </span>
              <span className={`chip ${counts.ATR ? "" : "chip-muted"}`}>
                <i className="dot dot-atr" /> ATR <b>{counts.ATR}</b>
              </span>
              <span className={`chip ${counts.DWY ? "" : "chip-muted"}`}>
                <i className="dot dot-dwy" /> DWY <b>{counts.DWY}</b>
              </span>
              <span className={`chip ${counts.OTHER ? "" : "chip-muted"}`}>
                <i className="dot dot-other" /> Other <b>{counts.OTHER}</b>
              </span>
              <span className={`chip ${polygons.length ? "" : "chip-muted"}`}>
                <i className="dot dot-area" /> Areas <b>{polygons.length}</b>
              </span>
              {/* Only worth a chip once there are some to count — most projects
                  have none, and an always-on zero is just noise. */}
              {paths.length > 0 && (
                <span className="chip">
                  <i className="dot dot-path" /> Paths <b>{paths.length}</b>
                </span>
              )}
              {cameras.length > 0 && (
                <span className="chip">
                  <i className="dot dot-camera" /> Cameras <b>{cameras.length}</b>
                </span>
              )}
              {icons.length > 0 && (
                <span className="chip">
                  <i className="dot dot-icon" /> Icons <b>{icons.length}</b>
                </span>
              )}
              {/* Counted, but marked as what it is: routes are the working
                  drawing, and the only part of one the export carries is the
                  ATR pin already counted above. */}
              {routes.length > 0 && (
                <span className="chip" title="Routes are guides — they are not exported">
                  <i className="dot dot-route" /> Routes <b>{routes.length}</b>
                </span>
              )}
            </div>

          </div>

          <div className="name-strip" aria-hidden={pins.length === 0}>
            {pins.length > 0 && (
              <span className="name-strip-text" title={names.join(" · ")}>
                <strong>Export preview</strong> {names.slice(0, 4).join(" · ")}
                {names.length > 4 ? ` · +${names.length - 4} more` : ""}
              </span>
            )}
          </div>
        </section>
        </main>

        {/* Docked, not floating: the drawer is a column of the workspace grid,
            the sidebar's mirror image on the other edge. The map is genuinely
            narrower while it is open rather than partly hidden under it, which
            is why nothing here has to nudge the camera or shove the legend
            chips sideways any more. The width itself is animated by
            .workspace's grid-template-columns — the same transition the
            sidebar collapses on. */}
        <PinPanel
          open={panelOpen}
          pins={pins}
          cameras={cameras}
          icons={icons}
          iconShapes={config.iconShapes}
          routes={routes}
          config={config}
          highlightId={highlightId}
          draggingId={draggingPinId}
          selectedIds={selectedPinIds}
          // The active pin is the map's pick (DEV-377, see pinFocus): a marker
          // clicked on the map lights its card, and a card clicked here picks
          // its marker — so Esc, a click on bare map or the pin's deletion lets
          // go of both at once.
          activePinId={selectedPinId}
          measuringIds={measuringPinIds}
          onClearMeasure={clearPricingDistance}
          onToggleSelect={togglePinSelected}
          onToggleSelectAll={toggleSelectAllPins}
          onBulkApply={bulkApply}
          onDeleteSelected={deleteSelectedPins}
          onClose={() => {
            setPanelOpen(false);
            setHoveredPinId(null);
          }}
          onClearAll={clearAllPins}
          onPatchPin={patchPin}
          onTypeChange={changePinType}
          onDeletePin={deletePin}
          onDeleteRoute={deleteRoute}
          onAddRoutePin={addRoutePin}
          // A route dot's marker id is as good as a pin's to the focus
          // machinery, so the same pan-and-pulse serves all three.
          onRouteDotFocus={focusPin}
          onRenameCamera={renameCamera}
          onDeleteCamera={deleteCameraFromList}
          onRenameIcon={renameIcon}
          onDeleteIcon={deleteIconFromList}
          // Marker ids are one namespace across pins, cameras and icons, so
          // the same pan-and-pulse serves a click on any of their cards.
          onIconFocus={focusPin}
          // The map focus machinery is keyed by marker id, and a camera's is
          // as good as a pin's — so the same pan-and-pulse serves both.
          onCameraFocus={focusPin}
          onMoveEntry={moveEntryTo}
          onMoveRoutePin={moveRoutePinTo}
          onCommitNumbers={commitPinNumbers}
          onPinHover={setHoveredPinId}
          onPinFocus={focusPin}
          onPinActivate={selectPin}
          onHighlightDone={() => setHighlightId(null)}
        />
      </div>

      <IconPicker
        open={iconPickerOpen}
        shapes={config.iconShapes}
        presets={config.otherPinPresets}
        shape={armedShape?.key ?? ""}
        color={armedColor}
        onPick={pickIcon}
        onClose={() => setIconPickerOpen(false)}
      />
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
      {locationSelection && (
        <LocationSelectionModal
          fileName={locationSelection.fileName}
          options={locationSelection.options}
          onLoad={(chosen) => {
            setLocationSelection(null);
            locationSelection.settle(chosen);
          }}
          onCancel={() => {
            setLocationSelection(null);
            locationSelection.settle(null);
          }}
        />
      )}
    </div>
  );
}
