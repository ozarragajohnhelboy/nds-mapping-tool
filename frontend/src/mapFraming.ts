import { useEffect, useRef, type RefObject } from "react";
import type { LatLon, MapCamera, MapIcon, MapPath, MapPolygon, MapRoute, Pin } from "./types";

/**
 * Framing the map on what an import just put on it (DEV-378).
 *
 * An upload that lands off-screen reads exactly like one that did nothing, so
 * every import asks the map to show what it brought: its own pins (and, for a
 * route list, its routes; for a KMZ, everything in the file) — never the rest
 * of the map, and only once. Nothing is asked for when an import is cancelled,
 * fails, or places nothing, so the view stays where the analyst left it.
 *
 * It used to be left to the pass that draws the markers, which framed
 * everything on the map and only when the new markers happened to arrive on a
 * map that was up and sized. Worse, an import opens the details drawer, and
 * the drawer's slide ended by putting back the centre the map had *before*
 * the import — so the focus worked when the drawer was already open and
 * silently failed when it wasn't. A request here waits for the map to exist,
 * and for any slide in flight to finish, and is then applied once against the
 * size the map actually settled at.
 */

/** Ask the map to frame some items, once. */
export interface FitRequest {
  /** New for every request, so importing the same file twice frames it twice. */
  id: number;
  /** Client ids of what to frame: pins, and whatever else the upload brought. */
  itemIds: readonly string[];
  /**
   * The closest the frame may come; FIT_MAX_ZOOM when left out. A single area,
   * path or route clicked in Places (DEV-398) is held to PIN_FOCUS_ZOOM
   * instead: a small one arrives exactly as close as a pin's card click
   * brings a pin, and a long one still pulls out as far as it needs.
   */
  maxZoom?: number;
}

/** Everything a request can name, as the map holds it. */
export interface FitContent {
  pins: readonly Pin[];
  polygons: readonly MapPolygon[];
  paths: readonly MapPath[];
  cameras: readonly MapCamera[];
  icons: readonly MapIcon[];
  routes: readonly MapRoute[];
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** A rectangle in page pixels — a DOMRect will do. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The map's size, and how far in from each edge something else covers it. */
export interface FitViewport {
  width: number;
  height: number;
  covered: Insets;
}

export interface Camera {
  center: { lat: number; lng: number };
  zoom: number;
}

/**
 * Where a card click in Location details takes a pin — and a Places row's
 * click a pin, camera or icon (DEV-398). One Google Maps zoom level = 2x
 * magnification, so 18 is roughly twice as close as 17 — street level, close
 * enough to read the kerb the pin sits on.
 */
export const PIN_FOCUS_ZOOM = 18;

/**
 * Street level: where a single imported location is shown, and the closest a
 * group of them is ever framed — two pins across a junction from each other
 * would otherwise fill the screen with one rooftop. One level wider than a
 * card click's PIN_FOCUS_ZOOM, so the location arrives with its surroundings.
 */
export const FIT_MAX_ZOOM = 17;

/** Wide enough for a list spread over a state, without framing the planet. */
const FIT_MIN_ZOOM = 3;

/**
 * Room kept round a framed group so no marker lands against an edge or under
 * the map's own controls. A pushpin stands about 64px above the point it
 * marks, its name hangs off to the right, and Google's zoom buttons and
 * pegman sit in the bottom corners.
 */
export const FIT_MARGIN: Insets = { top: 80, right: 140, bottom: 56, left: 56 };

/** However much is covered, at least this share of each side stays to frame into. */
const MIN_FREE_SHARE = 0.35;

/** How long a sidebar or drawer slide takes (360ms in styles.css), and a little more. */
export const LAYOUT_SETTLE_MS = 380;

// Web Mercator, as a share of the world: x runs 0..1 west to east, y 0..1
// north to south. A zoom level's world is 256 · 2^zoom pixels across.
const TILE_PX = 256;
const worldX = (lon: number) => (lon + 180) / 360;
function worldY(lat: number): number {
  const sin = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
}
const lonAt = (x: number) => x * 360 - 180;
const latAt = (y: number) =>
  ((2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) * 180) / Math.PI;

/**
 * Every coordinate the request's items stand on, taken from the content itself
 * rather than from the markers drawn for it — so it answers the moment the
 * items are in the document, whether or not the map has drawn them yet.
 *
 * A route counts its whole drive, not only its ATR pin: framing just the pin
 * would cut off the line that explains where it came from.
 */
export function fitPoints(itemIds: readonly string[], content: FitContent): LatLon[] {
  const wanted = new Set(itemIds);
  const points: LatLon[] = [];
  // One at a time rather than spread: an uploaded outline can run to more
  // vertices than a call can take arguments.
  const add = (list: readonly LatLon[]) => list.forEach((point) => points.push(point));
  for (const pin of content.pins) if (wanted.has(pin.id)) points.push({ lat: pin.lat, lon: pin.lon });
  for (const polygon of content.polygons) if (wanted.has(polygon.id)) add(polygon.ring);
  for (const path of content.paths) if (wanted.has(path.id)) add(path.points);
  for (const camera of content.cameras) {
    if (wanted.has(camera.id)) points.push({ lat: camera.lat, lon: camera.lon });
  }
  for (const icon of content.icons) if (wanted.has(icon.id)) points.push({ lat: icon.lat, lon: icon.lon });
  for (const route of content.routes) {
    if (wanted.has(route.id)) add([route.beginning.at, ...route.points, route.ending.at]);
  }
  return points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
}

/**
 * How far in from each edge of `map` the `covers` reach — the details drawer
 * floating over it, a bottom sheet on a phone, a card down its left side.
 *
 * Each cover is cleared along whichever edge costs least: a drawer down the
 * right is a right inset, a sheet across the bottom a bottom one, a card in a
 * corner whichever of its two sides is thinner. Anything not over the map
 * (a docked drawer beside it) costs nothing.
 */
export function coveredInsets(map: Box, covers: readonly Box[]): Insets {
  const insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const cover of covers) {
    const left = Math.max(map.left, cover.left);
    const right = Math.min(map.right, cover.right);
    const top = Math.max(map.top, cover.top);
    const bottom = Math.min(map.bottom, cover.bottom);
    if (right - left < 1 || bottom - top < 1) continue;
    const costs: [keyof Insets, number][] = [
      ["left", right - map.left],
      ["right", map.right - left],
      ["top", bottom - map.top],
      ["bottom", map.bottom - top],
    ];
    const [edge, depth] = costs.reduce((best, next) => (next[1] < best[1] ? next : best));
    insets[edge] = Math.max(insets[edge], depth);
  }
  return insets;
}

/** `wanted`, scaled back where it would leave less than MIN_FREE_SHARE of a side. */
function roomyInsets(viewport: FitViewport, wanted: Insets): Insets {
  const fit = (size: number, a: number, b: number): [number, number] => {
    const most = size * (1 - MIN_FREE_SHARE);
    return a + b <= most ? [a, b] : [(a * most) / (a + b), (b * most) / (a + b)];
  };
  const [left, right] = fit(viewport.width, wanted.left, wanted.right);
  const [top, bottom] = fit(viewport.height, wanted.top, wanted.bottom);
  return { top, right, bottom, left };
}

/**
 * Where the camera goes to show `points` — worked out here rather than left to
 * fitBounds, so it is known at once, can be held to street level, and leaves
 * no listener behind to move the map again later.
 *
 * One point (or several on the same spot) is centred in the part of the map
 * nothing covers, at `maxZoom`. Several are fitted inside that part less
 * FIT_MARGIN, as close as they will go but never past `maxZoom`. Null when
 * there is nothing to frame or the map has no size to frame it in yet.
 */
export function cameraFor(
  points: readonly LatLon[],
  viewport: FitViewport,
  maxZoom: number = FIT_MAX_ZOOM,
): Camera | null {
  if (points.length === 0 || !(viewport.width > 0) || !(viewport.height > 0)) return null;
  let west = Infinity;
  let east = -Infinity;
  let north = Infinity;
  let south = -Infinity;
  for (const point of points) {
    const x = worldX(point.lon);
    const y = worldY(point.lat);
    west = Math.min(west, x);
    east = Math.max(east, x);
    north = Math.min(north, y);
    south = Math.max(south, y);
  }
  const single = east === west && south === north;
  const { covered } = viewport;
  const pad = roomyInsets(
    viewport,
    single
      ? covered
      : {
          top: covered.top + FIT_MARGIN.top,
          right: covered.right + FIT_MARGIN.right,
          bottom: covered.bottom + FIT_MARGIN.bottom,
          left: covered.left + FIT_MARGIN.left,
        },
  );
  let zoom = maxZoom;
  const freeWidth = viewport.width - pad.left - pad.right;
  const freeHeight = viewport.height - pad.top - pad.bottom;
  if (east > west) zoom = Math.min(zoom, Math.log2(freeWidth / (TILE_PX * (east - west))));
  if (south > north) zoom = Math.min(zoom, Math.log2(freeHeight / (TILE_PX * (south - north))));
  // Down to a hundredth, so rounding can never nudge the fit past its edges.
  zoom = Math.floor(Math.max(FIT_MIN_ZOOM, zoom) * 100) / 100;
  // The middle of the points goes to the middle of the free area, which sits
  // off the map's own middle by half the difference between opposite insets.
  const scale = TILE_PX * 2 ** zoom;
  const x = (west + east) / 2 - (pad.left - pad.right) / 2 / scale;
  const y = (north + south) / 2 - (pad.top - pad.bottom) / 2 / scale;
  return { center: { lat: latAt(y), lng: lonAt(x) }, zoom };
}

/** The little of a Google map framing needs — a real one, or a stand-in under test. */
export type FramedMap = Pick<google.maps.Map, "getCenter" | "setCenter" | "setZoom">;

export interface MapFramingOptions {
  mapRef: RefObject<FramedMap | null>;
  /** Google Maps has loaded; the map itself exists once mapRef says so. */
  mapReady: boolean;
  /** The latest request. One that has been applied is never applied again. */
  request: FitRequest | null;
  content: FitContent;
  /**
   * Changes whenever the map's box is about to change size — the sidebar
   * collapsing, the drawer opening or shutting.
   */
  layoutKey: string;
  /** The map's size and what covers it, now; null while it has no size. */
  measure: () => FitViewport | null;
  /** Tell the map its box has finished changing size. */
  onLayoutSettled?: (map: FramedMap) => void;
}

export interface MapFraming {
  /** A request is waiting to be framed. */
  isPending: () => boolean;
  /**
   * Make a camera move — a pin's fly-to — once the layout has stopped moving:
   * at once when nothing is sliding, or else at the end of the slide, in place
   * of the old centre going back (DEV-398).
   *
   * A pin picked in Places opens the details drawer, and the drawer's slide
   * ends by putting back the centre the map had when it began — which, for a
   * fly-to started in the same click, snapped the camera back to where it came
   * from halfway through its zoom. A waiting move replaces any earlier one, and
   * a fit request made after it replaces it too: the newest ask is the one
   * the analyst is looking for.
   *
   * `move` may hand back what calls it off; what this returns calls the move
   * off whether or not it has been made yet.
   */
  whenSettled: (move: () => (() => void) | void) => () => void;
}

/**
 * Apply fit requests to the map: each one once, as soon as the map is up, the
 * items are in, and the layout has stopped moving.
 *
 * Also owns what happens when the layout moves. The sidebar and the drawer
 * are docked columns, so the map's box changes size under them; once the
 * slide is over the map is told, and the geographic centre it had when the
 * slide began is put back — unless a request is waiting, in which case the
 * request is framed instead. That "unless" is the DEV-378 fix: putting the
 * old centre back after an import had framed its pins is what undid the
 * focus whenever the import was the thing that opened the drawer. A camera
 * move handed to `whenSettled` is the other "unless" (DEV-398).
 *
 * Call it after any effect that asks `isPending` — effects run in the order
 * they are declared, and those need to see a request that arrived in the same
 * render as still waiting — and before any that calls `whenSettled`, for the
 * same reason.
 */
export function useMapFraming(options: MapFramingOptions): MapFraming {
  const latest = useRef(options);
  latest.current = options;
  const appliedRef = useRef<number | null>(null);
  const settlingRef = useRef(false);
  // A camera move waiting out a slide — see whenSettled. Only ever the newest:
  // a second click before the slide ends replaces the first.
  const queuedMoveRef = useRef<(() => void) | null>(null);
  const seenRequestRef = useRef(options.request);

  /** Frame the waiting request, if it can be framed now. True when it was. */
  const frame = (): boolean => {
    const { mapRef, request, content, measure } = latest.current;
    const map = mapRef.current;
    if (!map || !request || request.id === appliedRef.current) return false;
    const points = fitPoints(request.itemIds, content);
    if (points.length === 0) {
      // Nothing it named is on the map any more (undone before the map got
      // to it): leave the view alone, and don't frame it if it comes back.
      appliedRef.current = request.id;
      return false;
    }
    const viewport = measure();
    const camera = viewport && cameraFor(points, viewport, request.maxZoom);
    if (!camera) return false;
    appliedRef.current = request.id;
    map.setCenter(camera.center);
    map.setZoom(camera.zoom);
    return true;
  };

  // Declared before the request's effect, so a slide that starts in the same
  // render as a request is known to be under way when the request looks.
  useEffect(() => {
    const map = options.mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    settlingRef.current = true;
    const timer = window.setTimeout(() => {
      settlingRef.current = false;
      latest.current.onLayoutSettled?.(map);
      const framed = frame();
      const move = queuedMoveRef.current;
      queuedMoveRef.current = null;
      if (move) move();
      else if (!framed && center) map.setCenter(center);
    }, LAYOUT_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      settlingRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.layoutKey, options.mapReady]);

  const { content } = options;
  useEffect(() => {
    if (options.request !== seenRequestRef.current) {
      seenRequestRef.current = options.request;
      // Asked for after the move still waiting out the slide: the newer of
      // the two is where the analyst wants to look.
      queuedMoveRef.current = null;
    }
    // Mid-slide the map is not the size it is about to be; the slide's end
    // frames it instead, against the size it lands at.
    if (settlingRef.current) return;
    frame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    options.request,
    options.mapReady,
    content.pins,
    content.polygons,
    content.paths,
    content.cameras,
    content.icons,
    content.routes,
  ]);

  return {
    isPending: () => {
      const { request } = latest.current;
      return request !== null && request.id !== appliedRef.current;
    },
    whenSettled: (move) => {
      if (!settlingRef.current) return move() ?? (() => {});
      let stop: (() => void) | void;
      const run = () => {
        stop = move();
      };
      queuedMoveRef.current = run;
      return () => {
        if (queuedMoveRef.current === run) queuedMoveRef.current = null;
        stop?.();
      };
    },
  };
}
