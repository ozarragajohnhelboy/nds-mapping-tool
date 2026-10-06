import { useEffect, useRef, useState } from "react";
import { basemapOverlays, basemapStyles, basemapType } from "../basemap";
import type { LayerState } from "../layers";

import { buildNames } from "../naming";
import {
  coveredInsets,
  PIN_FOCUS_ZOOM,
  useMapFraming,
  type FitRequest,
  type FitViewport,
} from "../mapFraming";
import {
  distanceMetres,
  rulerVertices,
  withoutTrailingDuplicates,
  type RulerShape,
} from "../ruler";
import { MAX_GROUND_DISTANCE_M, projectToGround } from "../streetViewGeometry";
import type { MeasuredRouteLine } from "../pricingDistance";
import { lineLengthMetres } from "../routeLine";
import { ShapeMoves, type ShapeOffset } from "../shapeDrag";
import { squareRing } from "../squareTool";
import { ReferenceOverlayCache } from "../referenceOverlays";
import type {
  IconShape,
  LatLon,
  MapCamera,
  MapIcon,
  MapPath,
  MapPolygon,
  MapRoute,
  OtherPreset,
  PathColor,
  PendingPlace,
  Pin,
  PolygonColor,
  ReferenceFeature,
  ReferenceLayer,
  RouteEndRole,
} from "../types";
import {
  CAMERA_ICON_URL,
  DEFAULT_PATH_COLOR,
  iconShapeUrl,
  iconTintHex,
  pathLineHex,
  pinIconTint,
  pinIconUrl,
  polygonColorHex,
  ROUTE_DOT_COLORS,
  ROUTE_LINE_COLOR,
  routeDotId,
  routeIdOfDot,
} from "../types";
import { IconAlert, IconPin, IconSpinner } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  pins: Pin[];
  /** Editable study-area outlines: drawn on the map or parsed from an upload. */
  polygons: MapPolygon[];
  /** Editable open lines: drawn on the map or parsed from an upload. */
  paths: MapPath[];
  /** Camera markers: placed on the map or parsed from an upload. */
  cameras: MapCamera[];
  /** Google Earth icons: placed on the map or parsed from an upload. */
  icons: MapIcon[];
  /** The icon catalogue, for turning a placed icon's shape key into artwork. */
  iconShapes: IconShape[];
  /**
   * Uploaded routes: a dot at each end and the drive between them.
   *
   * Working drawings rather than content — none of this is exported, and the
   * only part of a route that is, the ATR pin at its middle, arrives here in
   * `pins` like any other. The dots are draggable, because a geocode regularly
   * lands the wrong side of a junction and nudging one is the repair; the line
   * is not clickable at all, so it can never swallow a click meant for the map
   * or for the user's own work drawn over it.
   */
  routes: MapRoute[];
  /**
   * The national pricing map, drawn as a backdrop wherever the Layers panel has
   * it switched on. Read only — every overlay it produces is unclickable and
   * undraggable, sits below the user's own content, and is kept in its own refs
   * so no sync, selection or export path can reach it.
   */
  referenceLayer: ReferenceLayer | null;
  /**
   * Which of its features are showing, by index into `referenceLayer.features`
   * — the Layers panel's ticks, a folder or a single placemark at a time.
   * Empty draws none of it.
   */
  referenceShown: ReadonlySet<number>;
  /**
   * Which parts of Google's basemap are showing — the Layers panel's state.
   *
   * Only ever the basemap. Nothing here touches the pins, areas, paths, cameras
   * or routes: it becomes a styled-map rule set, a map type and a handful of
   * Google's own overlays, and never reaches the sync passes that draw the
   * analyst's work. See basemap.ts, which is where a row turns into an effect.
   */
  layers: LayerState;
  /**
   * One of the pricing map's named points was right-clicked, for the directions
   * menu. The one thing this layer takes a pointer for: a hub is one end of a
   * drive an analyst wants to see, so the menu is asked for on the hub itself.
   * A plain left-click on one still does nothing but drop the selection, the
   * way the ground beneath it would.
   */
  onReferencePointContextMenu: (
    point: { name: string; lat: number; lon: number },
    at: { x: number; y: number },
  ) => void;
  defaultOtherKey: string;
  /** The stock colour palette, used here for the colour a path draws in. */
  otherPinPresets: OtherPreset[];
  /** The map's own light/dark setting — independent of the workspace theme. */
  mapTheme: "light" | "dark";
  mapView: "roadmap" | "satellite";
  /** Click-to-place mode: a map click drops a pin at that point. */
  dropMode: boolean;
  /** Draw-polygon mode: click vertices, right-click (or double-click) to finish. */
  drawMode: boolean;
  /** Draw-a-square mode (DEV-381): one map click puts a square down centred
   *  there, and an outline of it follows the pointer until then. */
  squareMode: boolean;
  /** Draw-path mode: the same gesture, left open instead of closed into a ring. */
  pathMode: boolean;
  /** The colour the path tool is armed with — what the preview is drawn in, so
   *  a trace looks like the line it is about to become. */
  pathColor: PathColor;
  /** Add-camera mode: a map click places a camera at that point. */
  cameraMode: boolean;
  /** Add-icon mode: a map click places the armed icon at that point. */
  iconMode: boolean;
  /**
   * Which ruler tab is armed, or null when the ruler is put away.
   *
   * The odd one out among the modes above: every other one places something the
   * project keeps, and this one places nothing at all. A measurement is a
   * question asked of the map — it is drawn so it can be read against the
   * ground, and it leaves no trace unless the panel's Save is pressed, which
   * hands it to the ordinary path and area work like anything drawn by hand.
   */
  rulerShape: RulerShape | null;
  /** The measuring points placed so far. */
  rulerPoints: LatLon[];
  /** Whether the trace has been ended — the rubber band stops following the
   *  cursor, and the numbers hold still to be read. */
  rulerDone: boolean;
  /** Whether a drag still pans the map while the ruler is armed (the panel's
   *  "Mouse Navigation" box). */
  rulerMouseNav: boolean;
  /** A click placed a measuring point. */
  onRulerPoint: (point: LatLon) => void;
  /** Where the pointer is over the map, so the panel's readings can move with
   *  it. Null when the pointer leaves the map. */
  onRulerCursor: (point: LatLon | null) => void;
  /** The trace was ended — right-click, double-click or Enter. */
  onRulerFinish: () => void;
  /** Ctrl+Z during a trace: take back the point just placed. */
  onRulerUndo: () => void;
  /**
   * The drive behind the picked pin's mileage, drawn so the number can be
   * checked against the road it was measured along — or null when the picked
   * pin has no reading, or nothing is picked.
   *
   * A picture and nothing more, like the ruler's line: not a path, not a row
   * anywhere, not something a click can land on, never exported. App derives
   * it from the picked pin's reading (see pricingDistance.measuredRouteLine),
   * so it appears as the reading lands, follows a re-measurement, and goes
   * with the reading when that is cleared, undone, deleted or hidden.
   */
  measuredRoute: MeasuredRouteLine | null;
  sidebarCollapsed: boolean;
  panelOpen: boolean;
  hoveredPinId: string | null;
  focusPinId: string | null;
  focusPinSignal: number;
  onMapReady: (map: google.maps.Map) => void;
  onMapClick: (lat: number, lon: number) => void;
  onMarkerDragState: (id: string | null) => void;
  onMarkerDragged: (id: string, lat: number, lon: number) => void;
  onMarkerClick: (id: string) => void;
  /** A pin was right-clicked, with where on screen it happened — the directions
   *  menu opens at the cursor. */
  onMarkerContextMenu: (id: string, at: { x: number; y: number }) => void;
  /** A route dot's drag started (which end) or finished (null). */
  onRouteDotDragState: (drag: { routeId: string; role: RouteEndRole } | null) => void;
  /** Where a route dot has got to, reported continuously through the drag. */
  onRouteDotDragged: (
    routeId: string,
    role: RouteEndRole,
    lat: number,
    lon: number,
  ) => void;
  /** A newly drawn polygon boundary is ready to become a stored area. */
  onPolygonAdd: (ring: LatLon[]) => void;
  /** A newly traced open line is ready to become a stored path. */
  onPathAdd: (points: LatLon[]) => void;
  /** A click in draw-a-square mode landed: put a square down centred there. */
  onSquareAdd: (lat: number, lon: number) => void;
  /** A click in add-camera mode landed: place a camera there. */
  onCameraAdd: (lat: number, lon: number) => void;
  /** A click in add-icon mode landed: place the armed icon there. */
  onIconAdd: (lat: number, lon: number) => void;
  /**
   * A trace was finished off (or abandoned). Both drawing modes are one-shape
   * arming steps, so the parent turns whichever was running back off here
   * rather than leaving the map primed to start another on the next click.
   */
  onDrawFinish: () => void;
  /** An existing polygon's boundary changed (vertex dragged/inserted/removed). */
  onPolygonChange: (id: string, ring: LatLon[]) => void;
  /**
   * A picked polygon was dragged whole and let go (DEV-380): how far it went,
   * reported once per drag, for every corner to be moved by. Never reported
   * for a reshape, and a reshape is never reported through this.
   */
  onPolygonMove: (id: string, by: ShapeOffset) => void;
  /** The same for a path's line. */
  onPathChange: (id: string, points: LatLon[]) => void;
  /** The same for the picked path, dragged whole (DEV-380). */
  onPathMove: (id: string, by: ShapeOffset) => void;
  /** Delete a whole polygon (right-click its body, or its last removable vertex). */
  onPolygonRemove: (id: string) => void;
  /** Delete a whole path (right-click its line). */
  onPathRemove: (id: string) => void;
  /** The area picked out for deletion, drawn highlighted. */
  selectedPolygonId: string | null;
  /** A click picked an area out. */
  onPolygonSelect: (id: string | null) => void;
  /** The path picked out for deletion, drawn highlighted. */
  selectedPathId: string | null;
  /** A click picked a path out. */
  onPathSelect: (id: string | null) => void;
  /** The pin picked out for deletion, red-bordered on the map. */
  selectedPinId: string | null;
  /** A camera was dragged to a new position (reported continuously). */
  onCameraDragged: (id: string, lat: number, lon: number) => void;
  /** A click picked a camera out. */
  onCameraSelect: (id: string) => void;
  /** The camera picked out for deletion, ringed on the map. */
  selectedCameraId: string | null;
  /** An icon was dragged to a new position (reported continuously). */
  onIconDragged: (id: string, lat: number, lon: number) => void;
  /** A click picked an icon out. */
  onIconSelect: (id: string) => void;
  /** The icon picked out for deletion, ringed on the map. */
  selectedIconId: string | null;
  /** A click landed on bare map, so whatever was picked is no longer. */
  onSelectionClear: () => void;
  /**
   * Street View opened or closed. The panorama takes over the map div and puts
   * its own back button top-left, so the app's floating map chrome has to step
   * aside while it is up.
   */
  onStreetViewChange: (open: boolean) => void;
  /** Tracing an area from inside the panorama by clicking ground points. */
  streetViewDrawMode: boolean;
  /** Corners placed so far from Street View, shown as markers in the panorama. */
  streetViewDraft: LatLon[];
  /** A click on the panorama resolved to a point on the ground. */
  onStreetViewPoint: (point: LatLon) => void;
  /** Surface a transient message (e.g. a click that missed the ground). */
  onNotice: (text: string) => void;
  /**
   * Client ids the Places panel is hiding — see places.hiddenItemIds.
   *
   * Visibility only. Nothing here removes an item, renumbers one or keeps one
   * out of the export: a hidden pin is still in the list, still counted, still
   * written to the KMZ. The effect that applies it does no more than setVisible
   * on overlays the sync passes have already built.
   */
  hiddenIds: ReadonlySet<string>;
  /**
   * Frame what an upload just brought, or an area, path, route or folder
   * clicked or gone to in Places (DEV-398): the client
   * ids to fit, under an id that is new for every request — uploading the same
   * file twice has to frame it twice, and a list of ids compared against the
   * previous one cannot tell the second upload from a re-render. Applied once,
   * when the map is up and the layout has settled — see useMapFraming.
   */
  fitRequest: FitRequest | null;
  /**
   * The search result being looked at, or null (DEV-379). The map flies to it
   * and marks it with a marker of its own — a reference, like the measured
   * drive: not a pin, not clickable, and kept in its own ref so no sync,
   * selection, framing or export path can reach it. A new object for every
   * pick, which is what flies the map again when the same place is picked
   * twice.
   */
  searchResult: PendingPlace | null;
}

const US_CENTER = { lat: 39.8283, lng: -98.5795 };

// Every area — a TMC pin's own study-area square, one drawn by hand, one
// uploaded — is drawn in the app's study-area accent, a softer take on the
// yellow border and translucent yellow fill the export writes (mapPoly), so it
// reads as native to Google Earth's squares. The one exception is an area made
// under a DWY pin, which wears the pin's teal instead (DEV-358) — the teal the
// export writes it in, at the same weight and opacity. Polygons sit in the
// overlay pane beneath the marker pane, so a square is always under its pin
// and the pin stays clickable and draggable. A polygon is editable by its
// handles at all times, and the one picked out can also be dragged whole
// (DEV-380) — a pin's square that way moves on its own and keeps its link,
// while dragging the pin still brings its square along (see studyArea.ts).
// Only the picked one: an area that took a drag anywhere on its fill would
// turn every pan that happened to start over it into a move.
const POLYGON_STROKE = "#e7ad4a";
const POLYGON_FILL = "#f2c56f";
// The area currently picked for deletion, in the app's danger red.
const POLYGON_SELECTED_STROKE = "#e2574c";
// A path draws in the colour it was traced in, out of the same palette an OTHER
// pin picks from. Green is what a line drawn before there was a choice is, and
// what an uploaded one carries no answer for.
const pathStroke = (color: PathColor | undefined, presets: OtherPreset[]): string =>
  pathLineHex(color ?? DEFAULT_PATH_COLOR, presets);

/**
 * The measuring line, in white over a near-black casing.
 *
 * Deliberately not out of the app's palette. Amber is what a study area is
 * drawn in, blue is what a route is, red is what being picked out looks like,
 * and the path palette is the analyst's own to spend — a ruler that borrowed
 * any of them would say "this is content" about the one thing on the map that
 * is not. White cased in near-black belongs to no layer, reads over satellite
 * imagery and over both map themes, and is what a tape measure looks like
 * anyway.
 */
const RULER_INK = "#ffffff";
const RULER_CASING = "#101d1a";
/** The fill inside a measured ring — dark rather than white, because a pale
 *  wash over a light roadmap is a shape you cannot see the edges of. */
const RULER_FILL = "#0b2522";

/**
 * The two strokes every ruler shape is drawn with, laid one over the other.
 *
 * A white line on its own vanishes into a light roadmap, which is most of the
 * map most of the time — so each shape is a dark, wide, half-transparent casing
 * with the white core over it. Every shape wears both: a circle drawn as a bare
 * white hairline is a circle you have to look for, and the point of it is that
 * it turns up under the cursor by itself.
 *
 * The casing carries no fill, so a ring's tint is painted once, by the core.
 */
const RULER_CASING_STYLE = {
  clickable: false,
  strokeColor: RULER_CASING,
  strokeOpacity: 0.55,
  strokeWeight: 5,
  fillOpacity: 0,
  zIndex: 6,
} as const;
const RULER_CORE_STYLE = {
  clickable: false,
  strokeColor: RULER_INK,
  strokeOpacity: 1,
  strokeWeight: 2,
  fillColor: RULER_FILL,
  fillOpacity: 0.14,
  zIndex: 7,
} as const;

/**
 * The measured drive — the road behind the picked pin's mileage — in orange
 * over a dark casing, translucent, with chevrons running along it.
 *
 * Orange because it is the one hue nothing else on the map wears: a path is
 * drawn in the pushpin palette (yellow, blue, green, red, purple, pink, light
 * blue, white), a route is blue, an area amber, a pick red, the ruler white —
 * so a line in orange cannot be read as any of them, which is the whole
 * requirement, since this is the one line that is not content. Translucent
 * for the same reason, and because the roads under it are what it is for.
 *
 * The chevrons say which way the drive ran — a route out of a hub is a
 * different drive from the one back — and they move, which is what tells a
 * live reading from a stale one: a stale line stands still and fades.
 *
 * They are spaced in pixels, worked out from how long the line is on screen
 * at the current zoom (see measuredSymbolGap): close enough to read as a
 * pattern when the whole drive is in view, and never more than a few hundred
 * of them, so a drive to a hub two hundred miles off costs the map the same
 * at street level as at state level — where the symbols thin out, the
 * translucent core carries the line. They walk at a fixed pace on screen,
 * whatever the gap, so zooming in never turns a drift into a race.
 *
 * A straight-line reading wears the same colours but dashes instead of
 * chevrons, over a fainter core: there is no road under it and no direction
 * it was driven, and a dashed line is what the reading's own words —
 * "straight line" — look like.
 */
const MEASURED_INK = "#ff7a1a";
const MEASURED_CASING = "#3a1a05";
const MEASURED_CASING_STYLE = {
  clickable: false,
  editable: false,
  draggable: false,
  strokeColor: MEASURED_CASING,
  strokeOpacity: 0.45,
  strokeWeight: 7,
  zIndex: 5,
} as const;
const MEASURED_CORE_STYLE = {
  clickable: false,
  editable: false,
  draggable: false,
  strokeColor: MEASURED_INK,
  strokeOpacity: 0.8,
  strokeWeight: 3,
  zIndex: 6,
} as const;
/** The core under a straight line's dashes — a guide, not the line itself. */
const MEASURED_STRAIGHT_CORE_OPACITY = 0.3;
/** The moving symbols: never closer than this on screen, never more than this
 *  many on the line, and walking at this pace. */
const MEASURED_SYMBOL_MIN_GAP_PX = 26;
const MEASURED_SYMBOL_MAX_COUNT = 300;
const MEASURED_SYMBOL_SPEED_PX_PER_S = 22;
const MEASURED_FRAME_MS = 50;
/** How much a stale line fades: the route from where the pin *was*, drawn as
 *  the reminder it is rather than as the answer. */
const MEASURED_STALE_OPACITY = 0.45;

/** A chevron for a driven line, a dash for a straight one. Built at use, not
 *  at load: `google.maps.SymbolPath` does not exist until the API has run. */
const measuredSymbol = (by: MeasuredRouteLine["by"]): google.maps.Symbol =>
  by === "road"
    ? {
        path: google.maps.SymbolPath.FORWARD_OPEN_ARROW,
        scale: 2.6,
        strokeColor: "#fff3e8",
        strokeOpacity: 0.95,
        strokeWeight: 2,
        fillOpacity: 0,
      }
    : {
        path: "M 0,-1 0,1",
        scale: 5,
        strokeColor: MEASURED_INK,
        strokeOpacity: 0.95,
        strokeWeight: 3,
      };

/**
 * How far apart the line's symbols sit on screen at this zoom.
 *
 * Google spaces a polyline's icons along its whole length, on and off screen
 * alike, so a gap fixed in pixels would be a hundred thousand chevrons on a
 * long drive at street zoom. The gap grows with the line's on-screen length
 * instead, so the count stays bounded, and it never shrinks under the minimum
 * that keeps one symbol clear of the next.
 */
function measuredSymbolGap(
  lengthMetres: number,
  lat: number,
  zoom: number,
  minGapPx = MEASURED_SYMBOL_MIN_GAP_PX,
): number {
  // Metres per pixel at the equator at zoom 0, scaled by latitude and zoom —
  // the Web Mercator constant.
  const metresPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  const lengthPx = metresPerPx > 0 ? lengthMetres / metresPerPx : 0;
  return Math.max(minGapPx, lengthPx / MEASURED_SYMBOL_MAX_COUNT);
}

/**
 * A route's line as the map draws it (DEV-382): solid for a drive, dashed for a
 * straight fallback.
 *
 * A fallback is the connector an import drew when OSRM was down, or the end a
 * dragged dot stretched out when the re-drive failed — a line the router never
 * confirmed. Solid, it read exactly like a road-following route. Dashed over a
 * faint core, as the straight-line pricing reading is, it reads as the guess it
 * is. The dashes are spaced from the line's length on screen at this zoom, as
 * that reading's are (see measuredSymbolGap), so a long fallback at street zoom
 * costs a few hundred of them rather than tens of thousands.
 */
const ROUTE_LINE_OPACITY = 0.9;
const ROUTE_STRAIGHT_CORE_OPACITY = 0.3;
const ROUTE_DASH_MIN_GAP_PX = 18;

function routeLineLook(route: MapRoute, zoom: number): google.maps.PolylineOptions {
  if (!route.straight) return { strokeOpacity: ROUTE_LINE_OPACITY, icons: [] };
  const middle = route.points[Math.floor(route.points.length / 2)] ?? route.beginning.at;
  const gapPx = measuredSymbolGap(
    lineLengthMetres(route.points),
    middle.lat,
    zoom,
    ROUTE_DASH_MIN_GAP_PX,
  );
  return {
    strokeOpacity: ROUTE_STRAIGHT_CORE_OPACITY,
    icons: [
      {
        icon: {
          path: "M 0,-1 0,1",
          scale: 4,
          strokeColor: ROUTE_LINE_COLOR,
          strokeOpacity: ROUTE_LINE_OPACITY,
          strokeWeight: 4,
        },
        offset: "0",
        repeat: `${gapPx}px`,
      },
    ],
  };
}

/** The mileage chip at the line's middle, in the route dots' own chip so the
 *  two read as the same kind of thing: a mark on the map, not a placement. */
function measuredLabel(text: string, stale: boolean, onDark: boolean): google.maps.MarkerLabel {
  return {
    text,
    color: onDark ? "#ffd9bf" : "#7a3a0a",
    fontSize: "12px",
    fontWeight: "600",
    className: [
      "route-dot-label",
      "measured-route-label",
      onDark ? "route-dot-label--dark" : "",
      stale ? "is-stale" : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

// A route's dot, in screen pixels: its radius, and how far clear of it the
// location chip hangs. Small enough to read as a mark on the map rather than as
// something placed on it — the pushpin at the route's middle is the placement.
const ROUTE_DOT_RADIUS_PX = 6;
const ROUTE_DOT_LABEL_GAP_PX = 14;
// Google measures a symbol's labelOrigin in the symbol's own coordinates, which
// `scale` then multiplies — so the offset has to be divided back out to land a
// fixed number of pixels from the dot at every zoom.
const ROUTE_DOT_LABEL_ORIGIN_X =
  (ROUTE_DOT_RADIUS_PX + ROUTE_DOT_LABEL_GAP_PX) / ROUTE_DOT_RADIUS_PX;

// How far the picked pin's red border stands out from the pushpin, in pixels.
const SELECTED_PIN_BORDER_PX = 3;

// The camera icon's on-screen size. The stock shape is 64px like the pushpins,
// but nearly all of that is glyph where a pushpin is mostly empty around its
// spike, so drawn at full size it would tower over them.
const CAMERA_ICON_PX = 34;

// And a placed icon's, a shade larger than the camera because the marker shapes
// in the catalogue are tall and mostly point, where the camera glyph fills its
// square. Still well under the 64px pushpins, so a pin stays the loudest thing
// on a map carrying all three.
const ICON_MARKER_PX = 38;

/**
 * Stacking for the markers that are singled out.
 *
 * These are explicit because Google's implicit ordering cannot be reasoned
 * against: a marker left on the default gets a zIndex derived from its latitude,
 * which is a large *negative* number anywhere north of the equator, so no small
 * number means "above the rest". Everything that has to stack in a known order is
 * given a number from here instead, all of them above MAX_ZINDEX so they clear
 * every default-ordered marker.
 *
 * A function, not constants: this module is imported long before the Maps API
 * script has run, and MAX_ZINDEX does not exist until it has.
 */
const markerZ = () => {
  const max = google.maps.Marker.MAX_ZINDEX;
  return { selected: max, hovered: max + 1, dragged: max + 2 };
};
// Pixels at or below this alpha are treated as outside the pushpin. The stock
// pushpins are anti-aliased and carry a faint shadow; taking everything with any
// alpha at all would trace the shadow instead of the pin.
const PUSHPIN_ALPHA_CUTOFF = 128;
// Stamps per turn when growing the silhouette. 24 is more than enough for a 3px
// border — the gaps between stamps are well under a pixel.
const BORDER_STAMPS = 24;

/**
 * A built highlight: the image, the size to draw it at, where the icon's own
 * anchor ended up inside it, and how far in from the edges the icon itself sits.
 * Growing the silhouette grows the canvas, so both the anchor and the label
 * origin move by the border width and would sit low and left if that were not
 * carried through.
 *
 * Every measurement is in the CSS pixels the marker is drawn at, not in the
 * source image's own pixels — an icon shown smaller than its PNG (the camera)
 * needs the numbers scaled to match, and the caller should not have to know
 * which case it is in.
 */
interface HighlightIcon {
  url: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  /** Inset of the original icon inside the grown canvas. */
  pad: number;
}

/**
 * Built highlights, keyed by the icon they came from and the size it is drawn
 * at. There are only a handful of stock PNGs, so this fills once and never
 * again.
 */
const highlightIconCache = new Map<string, HighlightIcon | null>();

const highlightKey = (iconUrl: string, displayWidth?: number) =>
  `${iconUrl}@${displayWidth ?? "natural"}`;

/**
 * Draw a marker's icon wearing a red border that follows its own outline.
 *
 * There is no way to stroke a marker's PNG through the Maps API, so the border
 * is built from the image itself: threshold its alpha into a solid red
 * silhouette, then stamp that silhouette around a small circle. The union of the
 * stamps is the silhouette grown by the stamp radius — an outline that traces
 * the icon exactly, rather than a shape sitting near it. The icon is then drawn
 * back over the top, leaving only the border showing around it.
 *
 * Both halves land in *one* image, deliberately. Drawn as a second marker parked
 * behind the first — which is how this used to work — the two are two icons the
 * API scales and anchors independently, and they came apart every time the map
 * re-rasterised its markers: the border drifted off the pin and changed size on
 * zoom. One image cannot drift from itself.
 *
 * Returns a data URL, or null if the pixels can't be read (a cross-origin
 * refusal on the stock pushpin host) — in which case the marker simply goes
 * unmarked rather than wearing something misaligned.
 */
function buildHighlightIcon(
  image: HTMLImageElement,
  displayWidth?: number,
): HighlightIcon | null {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) return null;
  // The silhouette is traced in the source image's own pixels, so an icon drawn
  // smaller than its PNG shrinks the border along with it. Tracing it thicker by
  // the same factor is what lands SELECTED_PIN_BORDER_PX on screen either way.
  const shrink = w / (displayWidth ?? w);
  const b = Math.max(1, Math.round(SELECTED_PIN_BORDER_PX * shrink));

  const stamp = document.createElement("canvas");
  stamp.width = w;
  stamp.height = h;
  const stampCtx = stamp.getContext("2d", { willReadFrequently: true });
  if (!stampCtx) return null;
  stampCtx.drawImage(image, 0, 0);

  try {
    const pixels = stampCtx.getImageData(0, 0, w, h);
    const { data } = pixels;
    const red = parseInt(POLYGON_SELECTED_STROKE.slice(1), 16);
    for (let i = 0; i < data.length; i += 4) {
      const solid = data[i + 3] > PUSHPIN_ALPHA_CUTOFF;
      data[i] = (red >> 16) & 0xff;
      data[i + 1] = (red >> 8) & 0xff;
      data[i + 2] = red & 0xff;
      data[i + 3] = solid ? 255 : 0;
    }
    stampCtx.putImageData(pixels, 0, 0);
  } catch {
    // Tainted canvas: the border can't be traced from pixels we may not read.
    return null;
  }

  const out = document.createElement("canvas");
  out.width = w + b * 2;
  out.height = h + b * 2;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  for (let i = 0; i < BORDER_STAMPS; i++) {
    const angle = (i / BORDER_STAMPS) * Math.PI * 2;
    ctx.drawImage(stamp, b + Math.cos(angle) * b, b + Math.sin(angle) * b);
  }
  // The icon itself, back on top and centred in what the silhouette grew to, so
  // only the border shows around it. Google Earth's own artwork either way — it
  // is never restyled, only surrounded.
  ctx.drawImage(image, b, b);
  // A marker anchors an icon at its bottom centre unless told otherwise, which
  // is what the cameras and the placed icons do — so the anchor is that same
  // point, moved by the border grown on the left and the bottom, and then
  // brought back into the scale the icon is actually drawn at. A pushpin stands
  // on its needle instead, and names its own anchor from `pad` (see
  // pinMarkerIcon).
  return {
    url: out.toDataURL("image/png"),
    width: (w + b * 2) / shrink,
    height: (h + b * 2) / shrink,
    anchorX: (w / 2 + b) / shrink,
    anchorY: (h + b) / shrink,
    pad: b / shrink,
  };
}

/** The built highlight for an icon, if it has been traced already. */
const cachedHighlightIcon = (
  iconUrl: string,
  displayWidth?: number,
): HighlightIcon | null | undefined => highlightIconCache.get(highlightKey(iconUrl, displayWidth));

/**
 * The highlight for an icon URL, built once and cached. `displayWidth` is the
 * width the icon is actually drawn at, left out when that is the PNG's own size.
 */
function highlightIconFor(
  iconUrl: string,
  displayWidth?: number,
): Promise<HighlightIcon | null> {
  const key = highlightKey(iconUrl, displayWidth);
  const cached = highlightIconCache.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  return new Promise((resolve) => {
    const image = new Image();
    // Required before the canvas will hand back the pixels the border is traced
    // from; the stock icon host serves them cross-origin.
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const built = buildHighlightIcon(image, displayWidth);
      highlightIconCache.set(key, built);
      resolve(built);
    };
    // A failed load is not cached: a transient network blip should not cost the
    // highlight for the rest of the session.
    image.onerror = () => resolve(null);
    image.src = iconUrl;
  });
}

// Where the name chip hangs off the pushpin. The API centres the label on this
// point, and .pin-map-label nudges the chip back by half its own width, which
// turns this into a left edge — so a long name and a short one start the same
// distance clear of the 64px pushpin instead of creeping over it.
const LABEL_ORIGIN = { x: 54, y: 22 };

/**
 * Where a stock pushpin's needle touches the ground, in the 64px artwork's own
 * pixels from its top-left corner (DEV-382).
 *
 * The pushpin leans: its needle comes down well left of the image's middle,
 * at x 19–20 on the bottom rows of every colour Google Earth ships. A marker
 * left on the API's default anchor — the bottom centre, x 32 — stood the
 * needle 12px west of the point it marks, on screen at every zoom, which is a
 * few metres at street level and tens of metres zoomed out: a pin placed on a
 * road showed its needle in the verge beside it, and a TMC pin's needle sat
 * off the middle of its own study square. This is the hotSpot Google Earth
 * writes for these pushpins itself (x 20, y 2 up from the bottom), so the
 * needle marks the coordinate here as it does there.
 */
const PUSHPIN_TIP = { x: 20, y: 62 };

/**
 * The image a pin's marker draws: its stock pushpin, or — for a DWY pin — the
 * white one with teal multiplied in (see pinIconTint), which is what Google
 * Earth draws for the exported style. The plain pushpin stands in for the one
 * frame before the tint is baked, and for good if it cannot be.
 */
function pinMarkerArtwork(pin: Pin, defaultOtherKey: string): string {
  const url = pinIconUrl(pin, defaultOtherKey);
  const tint = pinIconTint(pin);
  return tint ? (cachedTintedIcon(url, tint) ?? url) : url;
}

/**
 * A pin's icon, standing on its needle (see PUSHPIN_TIP) and optionally
 * wearing the picked-out border. The border grows the image, so the anchor and
 * the label origin move in step with it — the needle has to stay on the point,
 * and the name chip the same distance clear of the pushpin, whether it is
 * picked or not.
 *
 * Falls back to the plain pushpin while the highlight is still being traced,
 * which is only ever the first pick of a given colour.
 */
function pinMarkerIcon(
  pin: Pin,
  defaultOtherKey: string,
  highlighted: boolean,
): google.maps.Icon {
  const url = pinMarkerArtwork(pin, defaultOtherKey);
  const built = highlighted ? cachedHighlightIcon(url) : null;
  if (!built) {
    return {
      url,
      anchor: new google.maps.Point(PUSHPIN_TIP.x, PUSHPIN_TIP.y),
      labelOrigin: new google.maps.Point(LABEL_ORIGIN.x, LABEL_ORIGIN.y),
    };
  }
  return {
    url: built.url,
    scaledSize: new google.maps.Size(built.width, built.height),
    anchor: new google.maps.Point(PUSHPIN_TIP.x + built.pad, PUSHPIN_TIP.y + built.pad),
    labelOrigin: new google.maps.Point(LABEL_ORIGIN.x + built.pad, LABEL_ORIGIN.y + built.pad),
  };
}

/**
 * Whether a label sits on a dark backdrop. This follows the *basemap*, not the
 * workspace theme: the map has its own light/dark switch, and satellite
 * imagery is dark whichever way that switch is set.
 */
const labelOnDark = (mapTheme: "light" | "dark", mapView: "roadmap" | "satellite"): boolean =>
  mapTheme === "dark" || mapView === "satellite";

/**
 * The camera marker's icon: Google Earth's own movie-camera shape, scaled to
 * sit comfortably beside the pushpins, and optionally wearing the picked-out
 * border. Plain, no anchor is given because the API's default — bottom centre —
 * is the same place the exported KML's hotSpot puts it, so the camera stands on
 * its point in both programs; the border grows the image around that point, so
 * the picked one has to name it rather than inherit it.
 *
 * Built per call rather than kept as a constant: this module is imported long
 * before the Maps API script has run, and google.maps.Size does not exist
 * until it has.
 */
function cameraMarkerIcon(highlighted: boolean): google.maps.Icon {
  // Clear of the icon's right edge, level with its middle — the same treatment
  // the pushpin labels get, so every name on the map hangs alike.
  const labelX = CAMERA_ICON_PX + 4;
  const labelY = CAMERA_ICON_PX / 2;
  const built = highlighted ? cachedHighlightIcon(CAMERA_ICON_URL, CAMERA_ICON_PX) : null;
  if (!built) {
    return {
      url: CAMERA_ICON_URL,
      scaledSize: new google.maps.Size(CAMERA_ICON_PX, CAMERA_ICON_PX),
      labelOrigin: new google.maps.Point(labelX, labelY),
    };
  }
  return {
    url: built.url,
    scaledSize: new google.maps.Size(built.width, built.height),
    anchor: new google.maps.Point(built.anchorX, built.anchorY),
    labelOrigin: new google.maps.Point(labelX + built.pad, labelY + built.pad),
  };
}

/* ── Tinting a stock icon ───────────────────────────────────────────────────
 *
 * Google Earth does not draw a colour beside an icon, it multiplies that colour
 * into the icon's own artwork — which is why white leaves an icon looking as
 * its designer drew it, and why a red car comes out a darker car rather than a
 * red shape. Reproducing the same multiply here is what makes the map show what
 * the exported file will open as.
 *
 * A marker takes a URL and nothing else, so the multiply has to be baked into
 * an image: draw the artwork, multiply a fill over it, then clip back to the
 * artwork's own alpha (multiply over transparent pixels leaves them solid, and
 * without the clip every icon would arrive as a coloured square).
 */

/** Built tints, keyed by artwork and colour. There are only a handful of icons
 *  on a map and eight colours, so this fills once and never again. */
const tintedIconCache = new Map<string, string | null>();

const tintKey = (url: string, hex: string) => `${url}@${hex}`;

function buildTintedIcon(image: HTMLImageElement, hex: string): string | null {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(image, 0, 0);
  try {
    return canvas.toDataURL("image/png");
  } catch {
    // Tainted canvas: the tint can't be baked from pixels we may not read, so
    // the icon draws in its own colours rather than not at all.
    return null;
  }
}

/** The tinted form of an icon, built once and cached. */
function tintedIconFor(url: string, hex: string): Promise<string | null> {
  const key = tintKey(url, hex);
  const cached = tintedIconCache.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  return new Promise((resolve) => {
    const image = new Image();
    // Required before the canvas will hand the tinted image back; the stock
    // icon host serves them cross-origin.
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const built = buildTintedIcon(image, hex);
      tintedIconCache.set(key, built);
      resolve(built);
    };
    // A failed load is not cached, so a network blip doesn't cost the tint for
    // the rest of the session.
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

const cachedTintedIcon = (url: string, hex: string): string | null | undefined =>
  tintedIconCache.get(tintKey(url, hex));

/**
 * A placed icon's marker: Google Earth's own artwork in the colour it was
 * placed in, optionally wearing the picked-out border.
 *
 * Falls back to the untinted artwork while the tint is being baked — one frame,
 * once per icon-and-colour pair — rather than showing nothing. No anchor is
 * given in the plain case because the API's default, bottom centre, is where
 * the exported KML's hotSpot puts it too.
 */
function iconMarkerIcon(
  url: string,
  hex: string,
  highlighted: boolean,
): google.maps.Icon {
  // Clear of the icon's right edge, level with its middle — the treatment the
  // pushpin and camera labels get, so every name on the map hangs alike.
  const labelX = ICON_MARKER_PX + 4;
  const labelY = ICON_MARKER_PX / 2;
  const tinted = cachedTintedIcon(url, hex) ?? url;
  const built = highlighted ? cachedHighlightIcon(tinted, ICON_MARKER_PX) : null;
  if (!built) {
    return {
      url: tinted,
      scaledSize: new google.maps.Size(ICON_MARKER_PX, ICON_MARKER_PX),
      labelOrigin: new google.maps.Point(labelX, labelY),
    };
  }
  return {
    url: built.url,
    scaledSize: new google.maps.Size(built.width, built.height),
    anchor: new google.maps.Point(built.anchorX, built.anchorY),
    labelOrigin: new google.maps.Point(labelX + built.pad, labelY + built.pad),
  };
}

function pinMarkerLabel(name: string, onDark: boolean): google.maps.MarkerLabel {
  return {
    text: name,
    // Set here rather than in CSS because the API writes the label colour as an
    // inline style, which would win over the stylesheet.
    color: onDark ? "#ffffff" : "#16231f",
    fontSize: "13px",
    fontWeight: "700",
    className: onDark ? "pin-map-label pin-map-label--dark" : "pin-map-label",
  };
}

/**
 * A route end's dot: a filled circle in the colour of the end it is, ringed in
 * white so it stays legible over dark imagery and busy roads alike.
 *
 * A plain symbol rather than one of Google Earth's pushpins, because that is
 * the distinction it has to carry: a pushpin on this map is a placemark bound
 * for the export, and a dot is where an uploaded address landed.
 */
function routeDotIcon(role: RouteEndRole): google.maps.Symbol {
  return {
    path: google.maps.SymbolPath.CIRCLE,
    scale: ROUTE_DOT_RADIUS_PX,
    fillColor: ROUTE_DOT_COLORS[role],
    fillOpacity: 1,
    strokeColor: "#ffffff",
    strokeWeight: 2,
    labelOrigin: new google.maps.Point(ROUTE_DOT_LABEL_ORIGIN_X, 0),
  };
}

/** The location chip beside a dot. Quieter than a pin's — lighter weight, no
 *  filled card — because it names a reference point rather than a placemark. */
function routeDotLabel(text: string, onDark: boolean): google.maps.MarkerLabel {
  return {
    text,
    color: onDark ? "#e8f0ed" : "#22312c",
    fontSize: "12px",
    fontWeight: "600",
    className: onDark ? "route-dot-label route-dot-label--dark" : "route-dot-label",
  };
}

/** Both ends, in the order a route card lists them. */
const ROUTE_ROLES: RouteEndRole[] = ["beginning", "ending"];

/* ── The national pricing map ────────────────────────────────────────────────
 *
 * A read-only backdrop: reference geometry the analyst needs to see their pins
 * against, drawn from the KMZ in national_pricing_map/. Everything below builds
 * plain Google Maps overlays that are unclickable and undraggable, so the layer
 * can never intercept a click meant for the map or for the user's own work.
 */

type ReferenceOverlay = google.maps.Polygon | google.maps.Polyline | google.maps.Marker;

// Below every overlay the user owns. Google Maps stacks polygons and polylines
// on this index, so a pricing tier can never cover a study area drawn over it.
//
// Each feature sits one step above the one before it in the file, so the
// tiers stack the way the file lists them however they are switched on. With
// one shared index Google stacks by the order the shapes reach the map, and
// the panel lets them arrive in any order — tick Tier 3, then Tier 1, and the
// washes would blend the other way up from the file's own. The layer runs to a
// couple of thousand features, so the last of them is still far below the 0
// the user's own shapes start at.
const REFERENCE_Z = -1_000_000;
// Google Earth draws the pricing tiers as solid washes stacked several deep.
// That works there because nothing else is on the map; here the user's own pins
// and areas have to stay readable through them, so the fills are damped to this
// fraction of what the KML asks for. The outlines keep their own opacity — they
// are what makes a tier boundary legible.
const REFERENCE_FILL_DAMPING = 0.5;
// Names in this layer are reference text, not the user's labels: smaller and
// lighter than a pin's chip so the two never compete for the same read.
const REFERENCE_LABEL_FONT_SIZE = "11px";
// Bottom rung of the icon-size ladder: pin 64px > camera 34 > hub 28, so a map
// carrying all three still reads in that order. 28 rather than 22 because these
// are clickable now and need to look like a target.
const REFERENCE_ICON_PX = 28;

function referenceLabel(name: string, onDark: boolean): google.maps.MarkerLabel {
  return {
    text: name,
    color: onDark ? "#e8f0ed" : "#2c3b36",
    fontSize: REFERENCE_LABEL_FONT_SIZE,
    fontWeight: "600",
    className: onDark
      ? "reference-map-label reference-map-label--dark"
      : "reference-map-label",
  };
}

/** One feature -> the overlay that draws it, or null when it has no geometry.
 *  `index` is its place in the file, which is where it stacks (see REFERENCE_Z). */
function buildReferenceOverlay(
  feature: ReferenceFeature,
  index: number,
  onDark: boolean,
): ReferenceOverlay | null {
  const style = feature.style ?? {};
  // A KML circle carries no stroke of its own when the file draws the outline as
  // a separate LineString twin; falling back to the fill colour keeps the shape
  // from disappearing into the basemap when it does.
  const strokeColor = style.strokeColor ?? style.fillColor ?? "#888888";
  const strokeOpacity = style.strokeOpacity ?? 1;
  const strokeWeight = style.strokeWeight ?? 1.5;

  if (feature.kind === "polygon") {
    return new google.maps.Polygon({
      // Ring one is the boundary; any after it are holes, which is what KML's
      // innerBoundaryIs means and what Google Maps reads extra paths as.
      paths: feature.rings.map((ring) => ring.map(([lng, lat]) => ({ lat, lng }))),
      strokeColor,
      strokeOpacity,
      strokeWeight,
      fillColor: style.fillColor ?? strokeColor,
      fillOpacity: (style.fillOpacity ?? 0.25) * REFERENCE_FILL_DAMPING,
      clickable: false,
      editable: false,
      draggable: false,
      zIndex: REFERENCE_Z + index,
    });
  }

  if (feature.kind === "line") {
    return new google.maps.Polyline({
      path: feature.path.map(([lng, lat]) => ({ lat, lng })),
      strokeColor,
      strokeOpacity,
      strokeWeight,
      clickable: false,
      editable: false,
      draggable: false,
      zIndex: REFERENCE_Z + index,
    });
  }

  const [lng, lat] = feature.at;
  const icon = style.icon;
  return new google.maps.Marker({
    position: { lat, lng },
    // Google Earth's paddle and pushpin icons are 64px; drawn at their native
    // size they would tower over the user's pins, which is the wrong order of
    // importance for a backdrop. See REFERENCE_ICON_PX for where the size
    // lands. Anchored bottom-centre, which is where the point of a paddle and
    // the spike of a pushpin both are — so the icon marks the coordinate rather
    // than hovering above it.
    icon: icon
      ? {
          url: icon,
          scaledSize: new google.maps.Size(REFERENCE_ICON_PX, REFERENCE_ICON_PX),
          anchor: new google.maps.Point(REFERENCE_ICON_PX / 2, REFERENCE_ICON_PX),
        }
      : undefined,
    label: feature.name && !style.hideLabel ? referenceLabel(feature.name, onDark) : undefined,
    title: feature.name,
    clickable: false,
    draggable: false,
    optimized: true,
    // Markers use their own stacking range, so this only orders the layer
    // against itself — the user's pins are pushed above it by markerZ().
    zIndex: 1,
  });
}

/** Let one of the pricing map's points take a pointer, or make it inert again.
 *  null, not undefined: setOptions ignores a key it is handed undefined for,
 *  which would leave the pointer on a point that is inert again. */
function armReferencePoint(marker: google.maps.Marker, live: boolean): void {
  marker.setOptions({ clickable: live, cursor: live ? "context-menu" : null });
}

/** A corner dot on a trace in progress: white, ringed in the colour of whatever
 *  is being drawn. Built per call because google.maps only exists once loaded. */
const draftDotIcon = (stroke: string): google.maps.Symbol => ({
  path: google.maps.SymbolPath.CIRCLE,
  scale: 5,
  fillColor: "#ffffff",
  fillOpacity: 1,
  strokeColor: stroke,
  strokeWeight: 2,
});

/** A measuring point. Smaller than a traced corner and ringed in the casing's
 *  near-black, so a run of them reads as ticks on a tape rather than as work. */
const rulerDotIcon = (): google.maps.Symbol => ({
  path: google.maps.SymbolPath.CIRCLE,
  scale: 4,
  fillColor: RULER_INK,
  fillOpacity: 1,
  strokeColor: RULER_CASING,
  strokeWeight: 1.5,
});

/**
 * A search result's marker (DEV-379): a teardrop in the ruler's near-black,
 * edged in white, with a magnifier in it.
 *
 * Built to be told apart from anything the analyst has placed. The pins are
 * Google Earth pushpins and the cameras and icons its catalogue shapes, in
 * the pushpin palette; this is the one teardrop on the map, and it wears the
 * ruler's colours — white cased in near-black, which belong to no layer of
 * content and read over both map themes and satellite alike. The magnifier
 * says where it came from.
 */
const SEARCH_MARKER_W = 30;
const SEARCH_MARKER_H = 42;
const SEARCH_MARKER_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SEARCH_MARKER_W}" height="${SEARCH_MARKER_H}" viewBox="0 0 30 42">` +
  `<path d="M15 1.5C7.5 1.5 1.5 7.4 1.5 14.8C1.5 24.6 15 40.5 15 40.5S28.5 24.6 28.5 14.8C28.5 7.4 22.5 1.5 15 1.5Z" ` +
  `fill="${RULER_CASING}" stroke="${RULER_INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
  `<circle cx="13.6" cy="13.4" r="5.2" fill="none" stroke="${RULER_INK}" stroke-width="2.2"/>` +
  `<path d="M17.4 17.3L21.2 21.1" stroke="${RULER_INK}" stroke-width="2.6" stroke-linecap="round"/>` +
  `</svg>`;

/** Stood on the teardrop's point, with its name hung off to the right the way
 *  a pin's is. Built per call: google.maps.Size does not exist until loaded. */
const searchMarkerIcon = (): google.maps.Icon => ({
  url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(SEARCH_MARKER_SVG)}`,
  scaledSize: new google.maps.Size(SEARCH_MARKER_W, SEARCH_MARKER_H),
  anchor: new google.maps.Point(SEARCH_MARKER_W / 2, SEARCH_MARKER_H - 1.5),
  labelOrigin: new google.maps.Point(SEARCH_MARKER_W + 4, 15),
});

/** The result's name, in a chip with a dashed edge — somewhere looked up, not
 *  something placed. See .search-result-label. */
function searchMarkerLabel(text: string, onDark: boolean): google.maps.MarkerLabel {
  return {
    text,
    color: onDark ? "#f2f6f4" : RULER_CASING,
    fontSize: "12px",
    fontWeight: "600",
    className: onDark ? "search-result-label search-result-label--dark" : "search-result-label",
  };
}



const DARK_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#162723" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#a9bdb6" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#162723" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#3b514a" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#1b302b" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#1c332d" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#183c30" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#31443e" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#3a5049" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#53645b" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#263b35" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0b3a46" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#6f9ca5" }] },
];

const easeInOutCubic = (progress: number): number =>
  progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;

export function MapCanvas({
  mapsStatus,
  mapsError,
  pins,
  polygons,
  paths,
  cameras,
  icons,
  iconShapes,
  routes,
  referenceLayer,
  referenceShown,
  layers,
  onReferencePointContextMenu,
  defaultOtherKey,
  otherPinPresets,
  mapTheme,
  mapView,
  dropMode,
  drawMode,
  squareMode,
  pathMode,
  pathColor,
  cameraMode,
  iconMode,
  rulerShape,
  rulerPoints,
  rulerDone,
  rulerMouseNav,
  onRulerPoint,
  onRulerCursor,
  onRulerFinish,
  onRulerUndo,
  measuredRoute,
  sidebarCollapsed,
  panelOpen,
  hoveredPinId,
  focusPinId,
  focusPinSignal,
  onMapReady,
  onMapClick,
  onMarkerDragState,
  onMarkerDragged,
  onMarkerClick,
  onMarkerContextMenu,
  onRouteDotDragState,
  onRouteDotDragged,
  onPolygonAdd,
  onPathAdd,
  onSquareAdd,
  onCameraAdd,
  onIconAdd,
  onDrawFinish,
  onPolygonChange,
  onPolygonMove,
  onPathChange,
  onPathMove,
  onPolygonRemove,
  onPathRemove,
  selectedPolygonId,
  onPolygonSelect,
  selectedPathId,
  onPathSelect,
  selectedPinId,
  onCameraDragged,
  onCameraSelect,
  selectedCameraId,
  onIconDragged,
  onIconSelect,
  selectedIconId,
  onSelectionClear,
  onStreetViewChange,
  streetViewDrawMode,
  streetViewDraft,
  onStreetViewPoint,
  onNotice,
  hiddenIds,
  fitRequest,
  searchResult,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef(new Map<string, google.maps.Marker>());
  // Editable polygon overlays, keyed by polygon id so a vertex being dragged is
  // reconciled in place instead of being torn down and rebuilt on every edit.
  const polygonOverlaysRef = useRef(new Map<string, google.maps.Polygon>());
  // The same for paths, which are the identical idea left open.
  const pathOverlaysRef = useRef(new Map<string, google.maps.Polyline>());
  // The path object each overlay was last built from, so a sync pass can tell
  // "this one is untouched" from its reference alone. See syncPaths.
  const syncedPathsRef = useRef(new Map<string, MapPath>());
  // Camera markers, keyed by camera id — reconciled the same way the pins are.
  const cameraMarkersRef = useRef(new Map<string, google.maps.Marker>());
  // Icon markers, keyed by icon id, on exactly the same terms.
  const iconMarkersRef = useRef(new Map<string, google.maps.Marker>());
  // A route's drawn line, keyed by route id, and its two dots, keyed by
  // routeDotId(). Kept apart from the paths and the pins because none of it is
  // the user's content: nothing here can reach the export, and the sync,
  // selection and delete paths never see it.
  const routeLinesRef = useRef(new Map<string, google.maps.Polyline>());
  const routeDotsRef = useRef(new Map<string, google.maps.Marker>());
  // The route each overlay pair was last drawn from, so a sync pass can tell an
  // untouched route from its reference alone — the same bargain syncPaths makes,
  // and for the same reason: dragging one dot runs this pass every frame.
  const syncedRoutesRef = useRef(new Map<string, MapRoute>());
  // Google's traffic / transit / bicycling overlays, once each is first asked
  // for. Kept across a toggle rather than rebuilt, the same bargain the pricing
  // map makes.
  const basemapOverlaysRef = useRef<{
    traffic?: google.maps.TrafficLayer;
    transit?: google.maps.TransitLayer;
    bicycling?: google.maps.BicyclingLayer;
  }>({});
  // Just the layer's named points, out of the overlays below — the only part of
  // the backdrop that is ever made clickable, and then only to be measured
  // against. A set of their own rather than a filter at use time: it is walked
  // every time a tool is armed or put away, over a layer that runs to some two
  // thousand shapes to find the few hundred markers among them. Filled as the
  // points are built, and emptied as they are thrown away.
  const referencePointsRef = useRef(new Set<google.maps.Marker>());
  // The national pricing map's overlays, feature by feature. Each is built the
  // first time the Layers panel shows it and then only shown or hidden: the
  // layer runs to a few hundred thousand vertices, and rebuilding any of that
  // on a toggle is the difference between an instant switch and a visible
  // stall — and a hub shown again would be a second hub. Kept apart from every
  // other ref above so the sync, selection and delete paths cannot see it —
  // the layer is a backdrop, and the only thing that ever happens to it is
  // setMap(map) or setMap(null). See referenceOverlays.ts.
  const referenceOverlaysRef = useRef(
    new ReferenceOverlayCache<google.maps.Map, ReferenceOverlay, ReferenceFeature>((overlay) => {
      // The points carry listeners, so they come off with them — everything
      // else in the layer is listener-free geometry.
      google.maps.event.clearInstanceListeners(overlay);
      overlay.setMap(null);
      if (overlay instanceof google.maps.Marker) referencePointsRef.current.delete(overlay);
    }),
  );
  // Bumped when a picked marker's red border finishes tracing, to run the sync
  // pass that puts it on. See the effect that fills the highlight cache.
  const [highlightTick, setHighlightTick] = useState(0);
  // In-progress polygon being traced in draw mode: the committed corners plus
  // the live preview line and vertex dots that visualise them.
  const draftRef = useRef<LatLon[]>([]);
  const draftLineRef = useRef<google.maps.Polyline | null>(null);
  const draftDotsRef = useRef<google.maps.Marker[]>([]);
  // The colour those preview overlays are currently wearing — see renderDraft.
  const draftStrokeRef = useRef("");
  // The measurement being taken, as overlays. Kept in its own set rather than
  // sharing the draft's above: the two can never be up at once, but a ruler
  // that reused the trace's line would be one clear() away from wiping a
  // half-drawn study area, and these are the overlays most likely to be torn
  // down at an awkward moment.
  // Each shape is a casing and a core — see RULER_CASING_STYLE. They are made
  // and destroyed together, so the core's ref alone says whether the pair is up.
  const rulerCasingRef = useRef<google.maps.Polyline | null>(null);
  const rulerLineRef = useRef<google.maps.Polyline | null>(null);
  const rulerRingCasingRef = useRef<google.maps.Polygon | null>(null);
  const rulerRingRef = useRef<google.maps.Polygon | null>(null);
  const rulerCircleCasingRef = useRef<google.maps.Circle | null>(null);
  const rulerCircleRef = useRef<google.maps.Circle | null>(null);
  const rulerDotsRef = useRef<google.maps.Marker[]>([]);
  // The measured drive's overlays — a casing, a core carrying the moving
  // symbols, and the mileage chip at its middle — and the timer that moves
  // the symbols. Their own set, for the ruler's reason: the two can be up at
  // once, and this one is torn down whenever the pick or the reading changes.
  const measuredCasingRef = useRef<google.maps.Polyline | null>(null);
  const measuredLineRef = useRef<google.maps.Polyline | null>(null);
  const measuredLabelRef = useRef<google.maps.Marker | null>(null);
  const measuredTimerRef = useRef<number | null>(null);
  /**
   * Where the pointer is, for the rubber band.
   *
   * A ref and not state, because this changes on every mousemove and the map's
   * overlays are drawn imperatively — putting it through React would re-render
   * the whole workspace sixty times a second to move one line. React hears
   * about it once a frame instead, through onRulerCursor, which is all the
   * panel's readings need.
   */
  const rulerCursorRef = useRef<LatLon | null>(null);
  const rulerFrameRef = useRef<number | null>(null);
  // Read by the map listeners, which are bound once per armed tab and would
  // otherwise measure against the points that existed when they were bound.
  const rulerModeRef = useRef(rulerShape);
  rulerModeRef.current = rulerShape;
  const rulerPointsRef = useRef(rulerPoints);
  rulerPointsRef.current = rulerPoints;
  const rulerDoneRef = useRef(rulerDone);
  rulerDoneRef.current = rulerDone;
  // Whether the shapes have been framed yet — only an import (0 → N with no
  // pins) fits the camera; interactive drawing/editing never moves it.
  const shapesFramedRef = useRef(false);
  const focusAnimationRef = useRef<number | null>(null);
  const pulseAnimationRef = useRef<number | null>(null);
  const pulseCircleRef = useRef<google.maps.Circle | null>(null);
  /** Delays the arrival pulse until the camera has finished dodging a drawer
   *  that is floating over the map. Unused while it is docked — there is no
   *  dodge to wait for. */
  const pulseDelayRef = useRef<number | null>(null);
  /** Whether the drawer was open last time round, so its opening and its
   *  closing each pan the camera once. */
  const previousPanelOpenRef = useRef(false);
  const markerRevealAnimationRef = useRef<number | null>(null);
  // Street View takes over the map div while the panorama is up; tracked only so
  // the app's own overlay cards get out of its way.
  const [streetViewOpen, setStreetViewOpen] = useState(false);
  // Corner markers shown inside the panorama while tracing an area there.
  const streetViewDotsRef = useRef<google.maps.Marker[]>([]);
  // Corners of already-stored areas, shown in the panorama for context.
  const polygonDotsRef = useRef<google.maps.Marker[]>([]);

  // Latest shapes for camera-fit math, without re-running marker sync.
  const polygonsRef = useRef(polygons);
  polygonsRef.current = polygons;
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const camerasRef = useRef(cameras);
  camerasRef.current = cameras;
  const iconsRef = useRef(icons);
  iconsRef.current = icons;
  const routesRef = useRef(routes);
  routesRef.current = routes;

  // Keep latest callbacks available to marker listeners without re-binding.
  const dragRef = useRef(onMarkerDragged);
  dragRef.current = onMarkerDragged;
  const clickRef = useRef(onMarkerClick);
  clickRef.current = onMarkerClick;
  const markerMenuRef = useRef(onMarkerContextMenu);
  markerMenuRef.current = onMarkerContextMenu;
  const dragStateRef = useRef(onMarkerDragState);
  dragStateRef.current = onMarkerDragState;
  const mapClickRef = useRef(onMapClick);
  mapClickRef.current = onMapClick;
  const polygonAddRef = useRef(onPolygonAdd);
  polygonAddRef.current = onPolygonAdd;
  const pathAddRef = useRef(onPathAdd);
  pathAddRef.current = onPathAdd;
  const squareAddRef = useRef(onSquareAdd);
  squareAddRef.current = onSquareAdd;
  const pathChangeRef = useRef(onPathChange);
  pathChangeRef.current = onPathChange;
  const pathRemoveRef = useRef(onPathRemove);
  pathRemoveRef.current = onPathRemove;
  const pathSelectRef = useRef(onPathSelect);
  pathSelectRef.current = onPathSelect;
  const cameraAddRef = useRef(onCameraAdd);
  cameraAddRef.current = onCameraAdd;
  const cameraDragRef = useRef(onCameraDragged);
  cameraDragRef.current = onCameraDragged;
  const cameraSelectRef = useRef(onCameraSelect);
  cameraSelectRef.current = onCameraSelect;
  const iconAddRef = useRef(onIconAdd);
  iconAddRef.current = onIconAdd;
  const iconDragRef = useRef(onIconDragged);
  iconDragRef.current = onIconDragged;
  const iconSelectRef = useRef(onIconSelect);
  iconSelectRef.current = onIconSelect;
  const routeDotDragStateRef = useRef(onRouteDotDragState);
  routeDotDragStateRef.current = onRouteDotDragState;
  const routeDotDragRef = useRef(onRouteDotDragged);
  routeDotDragRef.current = onRouteDotDragged;
  const drawFinishRef = useRef(onDrawFinish);
  drawFinishRef.current = onDrawFinish;
  const rulerPointCbRef = useRef(onRulerPoint);
  rulerPointCbRef.current = onRulerPoint;
  const rulerCursorCbRef = useRef(onRulerCursor);
  rulerCursorCbRef.current = onRulerCursor;
  const rulerFinishRef = useRef(onRulerFinish);
  rulerFinishRef.current = onRulerFinish;
  const rulerUndoRef = useRef(onRulerUndo);
  rulerUndoRef.current = onRulerUndo;
  const polygonChangeRef = useRef(onPolygonChange);
  polygonChangeRef.current = onPolygonChange;
  const polygonRemoveRef = useRef(onPolygonRemove);
  polygonRemoveRef.current = onPolygonRemove;
  const polygonSelectRef = useRef(onPolygonSelect);
  polygonSelectRef.current = onPolygonSelect;
  const polygonMoveRef = useRef(onPolygonMove);
  polygonMoveRef.current = onPolygonMove;
  const pathMoveRef = useRef(onPathMove);
  pathMoveRef.current = onPathMove;
  // Read by the shape listeners (bound once) and by a drag as it settles, to
  // tell which area or path may be dragged whole. See applyShapeDraggable.
  const selectedPolygonIdRef = useRef(selectedPolygonId);
  selectedPolygonIdRef.current = selectedPolygonId;
  const selectedPathIdRef = useRef(selectedPathId);
  selectedPathIdRef.current = selectedPathId;
  // The area or path whose body — not a corner or mid-edge handle — is under
  // the pointer, or null. See paintMoveCursor.
  const hoveredShapeRef = useRef<google.maps.Polygon | google.maps.Polyline | null>(null);
  // Whole-shape drags (DEV-380), one tracker for the areas and one for the
  // paths: which drag is under way, and the report of each once it has
  // landed. Built once — their listeners are bound to overlays that outlive
  // any render — and they reach the current callbacks through refs.
  const repaintMoves = () => {
    applyShapeDraggable();
    paintMoveCursor();
  };
  const polygonMovesRef = useRef<ShapeMoves | null>(null);
  polygonMovesRef.current ??= new ShapeMoves({
    moved: (id, by) => polygonMoveRef.current(id, by),
    reshaped: (id, ring) => polygonChangeRef.current(id, ring),
    changed: repaintMoves,
  });
  const polygonMoves = polygonMovesRef.current;
  const pathMovesRef = useRef<ShapeMoves | null>(null);
  pathMovesRef.current ??= new ShapeMoves({
    moved: (id, by) => pathMoveRef.current(id, by),
    reshaped: (id, points) => pathChangeRef.current(id, points),
    changed: repaintMoves,
  });
  const pathMoves = pathMovesRef.current;
  const selectionClearRef = useRef(onSelectionClear);
  selectionClearRef.current = onSelectionClear;
  const referenceMenuRef = useRef(onReferencePointContextMenu);
  referenceMenuRef.current = onReferencePointContextMenu;
  // Read by applyMarkerStacking(), which marker listeners call — they are bound
  // once and would otherwise close over the first render's values.
  const hoveredPinIdRef = useRef(hoveredPinId);
  hoveredPinIdRef.current = hoveredPinId;
  const selectedPinIdRef = useRef(selectedPinId);
  selectedPinIdRef.current = selectedPinId;
  const streetViewChangeRef = useRef(onStreetViewChange);
  streetViewChangeRef.current = onStreetViewChange;
  const streetViewPointRef = useRef(onStreetViewPoint);
  streetViewPointRef.current = onStreetViewPoint;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;

  // Create the map once Google Maps is ready.
  /**
   * The theme's colours, then the Layers panel's switches.
   *
   * In that order and never merged: the theme says how the basemap is painted
   * and the panel says which of it is drawn at all, and where the two speak
   * about the same feature the last rule in the array wins — which has to be
   * the panel's, or a layer switched off would come back wearing the colour the
   * theme had asked for it. See basemapStyles.
   */
  const themedStyles = (): google.maps.MapTypeStyle[] => [
    ...(mapTheme === "dark" ? DARK_MAP_STYLES : []),
    ...basemapStyles(layers),
  ];

  useEffect(() => {
    if (mapsStatus !== "ready" || mapRef.current || !containerRef.current) return;
    const map = new google.maps.Map(containerRef.current, {
      center: US_CENTER,
      zoom: 4,
      isFractionalZoomEnabled: true,
      disableDefaultUI: true,
      zoomControl: true,
      // Google's own pegman, parked bottom-left: drag the little figure onto a
      // road (coverage lights up blue while dragging) and drop it to enter
      // Street View there. Hand-rolling this would lose the coverage overlay,
      // and the stock control already matches the zoom buttons above.
      streetViewControl: true,
      streetViewControlOptions: { position: google.maps.ControlPosition.LEFT_BOTTOM },
      gestureHandling: "greedy",
      styles: themedStyles(),
      mapTypeId: basemapType(mapView, layers),
    });
    mapRef.current = map;
    const panorama = map.getStreetView();
    panorama.addListener("visible_changed", () => {
      const visible = panorama.getVisible();
      setStreetViewOpen(visible);
      streetViewChangeRef.current(visible);
    });
    onMapReady(map);
    syncMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapsStatus]);

  /**
   * Right-click belongs to the map, so the browser's own menu does not get it.
   *
   * Every gesture bound to the right button — finishing a trace, dropping a
   * polygon vertex, removing a path, asking for directions — used to fire
   * *underneath* Chrome's Back/Reload/Inspect menu, which then covered the very
   * thing that had just been clicked.
   *
   * On the container rather than on each overlay, because `contextmenu` passes
   * through here on its way to every marker and shape Google draws inside it:
   * one listener covers the pins, the pricing-map points, the shapes and the
   * bare ground alike, and a gesture added later cannot forget to suppress it.
   *
   * In the *capture* phase, and that is the load-bearing part. Bubbling up from
   * the marker would be the natural place to catch this, but only if nothing
   * inside stops the event first — and the overlays are Google's, so what their
   * own handlers do with propagation is not ours to rely on. Capture runs on
   * the way down, before any of them, which is the one position no inner
   * listener can take this away from.
   *
   * Default is all that is prevented, never propagation: Google's right-click
   * listeners sit further in and still have to run, because they are what opens
   * our menu.
   *
   * Scoped to the map itself — the pin drawer and the panels are siblings of
   * this div, not children, so text in them keeps the native menu it should
   * have.
   */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const swallow = (event: MouseEvent) => event.preventDefault();
    container.addEventListener("contextmenu", swallow, true);
    return () => container.removeEventListener("contextmenu", swallow, true);
  }, []);

  useEffect(() => {
    mapRef.current?.setOptions({ styles: themedStyles() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapTheme, layers, mapsStatus]);

  useEffect(() => {
    mapRef.current?.setMapTypeId(basemapType(mapView, layers));
  }, [mapView, layers, mapsStatus]);

  /**
   * Google's own overlays — live traffic, transit lines, bicycle routes.
   *
   * The three rows of the Layers panel that are not styles: each is a class of
   * its own that Google draws over the basemap, switched the way the pricing
   * map is switched, by being attached to the map or taken off it. Built once
   * and on first use, so a session that never asks for traffic never
   * constructs it, and one that switches it on and off again keeps it.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready") return;
    const wanted = basemapOverlays(layers);
    const overlays = basemapOverlaysRef.current;
    if (wanted.traffic && !overlays.traffic) overlays.traffic = new google.maps.TrafficLayer();
    if (wanted.transit && !overlays.transit) overlays.transit = new google.maps.TransitLayer();
    if (wanted.bicycling && !overlays.bicycling) overlays.bicycling = new google.maps.BicyclingLayer();
    overlays.traffic?.setMap(wanted.traffic ? map : null);
    overlays.transit?.setMap(wanted.transit ? map : null);
    overlays.bicycling?.setMap(wanted.bicycling ? map : null);
  }, [layers, mapsStatus]);

  // Every click-to-place mode wants a crosshair. Own the cursor in one place so
  // switching between them never leaves another's effect resetting it back to
  // the default in a later pass.
  // The ruler counts as one: a click meant for a measuring point must not be
  // caught by an area or a route dot lying under it, exactly as a click meant
  // for a pin must not be.
  const anyClickMode =
    dropMode ||
    drawMode ||
    squareMode ||
    pathMode ||
    cameraMode ||
    iconMode ||
    rulerShape !== null;
  const anyClickModeRef = useRef(anyClickMode);
  anyClickModeRef.current = anyClickMode;
  useEffect(() => {
    mapRef.current?.setOptions({
      draggableCursor: anyClickMode ? "crosshair" : null,
    });
  }, [anyClickMode, mapsStatus]);

  // Click-to-place mode: a map-click listener that hands the clicked coordinates
  // back to the parent (which reverse-geocodes them into a pending pin). The
  // listener is bound only while the mode is on.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!dropMode) return;
    const listener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      if (event.latLng) mapClickRef.current(event.latLng.lat(), event.latLng.lng());
    });
    return () => listener.remove();
  }, [dropMode, mapsStatus]);

  // The same for add-camera mode. Its own listener rather than a flag inside the
  // one above, so neither mode can ever place the other's marker.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraMode) return;
    const listener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      if (event.latLng) cameraAddRef.current(event.latLng.lat(), event.latLng.lng());
    });
    return () => listener.remove();
  }, [cameraMode, mapsStatus]);

  // And for add-icon mode, on the same terms and for the same reason.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !iconMode) return;
    const listener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      if (event.latLng) iconAddRef.current(event.latLng.lat(), event.latLng.lng());
    });
    return () => listener.remove();
  }, [iconMode, mapsStatus]);

  // And for draw-a-square mode (DEV-381), with one thing the others lack: until
  // the click, the square it will put down follows the pointer as an outline,
  // at its real size on the ground — so where it lands, and how much of the
  // junction 30 m takes in at this zoom, is seen before it is placed rather
  // than after. The outline is a picture, not an area: it takes no clicks (the
  // click that places the square passes straight through it to the map) and
  // goes with the mode, placed or put away.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready" || !squareMode) return;
    const outline = new google.maps.Polygon({
      map,
      clickable: false,
      visible: false,
      strokeColor: POLYGON_STROKE,
      strokeOpacity: 0.95,
      strokeWeight: 2,
      fillColor: POLYGON_FILL,
      fillOpacity: 0.12,
      zIndex: 5,
    });
    const at = (latLng: google.maps.LatLng) =>
      squareRing({ lat: latLng.lat(), lon: latLng.lng() }).map((pt) => ({
        lat: pt.lat,
        lng: pt.lon,
      }));
    const listeners = [
      map.addListener("click", (event: google.maps.MapMouseEvent) => {
        if (event.latLng) squareAddRef.current(event.latLng.lat(), event.latLng.lng());
      }),
      map.addListener("mousemove", (event: google.maps.MapMouseEvent) => {
        if (!event.latLng) return;
        outline.setPaths(at(event.latLng));
        outline.setVisible(true);
      }),
      // Off the map, nothing would be placed — so nothing is shown.
      map.addListener("mouseout", () => outline.setVisible(false)),
    ];
    return () => {
      listeners.forEach((listener) => listener.remove());
      outline.setMap(null);
    };
  }, [squareMode, mapsStatus]);

  /**
   * How far to bias the camera so a focused pin lands clear of the drawer.
   *
   * Zero on a wide screen, where the drawer has a column of its own: the map
   * resizes beside it and there is nothing to dodge. On a narrower one the
   * drawer floats over the map's right edge instead, and half its width is what
   * puts the geographic centre back in the strip still showing.
   *
   * Which of the two is happening is read off the element rather than from a
   * copy of the breakpoint, so this cannot drift out of step with the stylesheet
   * that decides it. `offsetWidth` rather than a rect, because the panel may be
   * mid-slide and a transform would report it narrower than it will settle.
   */
  const drawerShift = (): number => {
    const panel = document.querySelector<HTMLElement>(".pin-panel");
    if (!panel || getComputedStyle(panel).position === "static") return 0;
    const mapWidth = containerRef.current?.getBoundingClientRect().width ?? 0;
    // A full-width bottom sheet leaves no separate strip to centre horizontally.
    if (mapWidth < 700 || panel.offsetWidth >= mapWidth) return 0;
    return Math.min(panel.offsetWidth, mapWidth * 0.96) / 2;
  };

  /**
   * Bounds around everything the map is holding, or null when it is holding
   * nothing. Every kind counts: a file that brought only paths, or only
   * cameras, has to be framed by what it did bring, or it lands off-screen at
   * the world-view zoom the map opens at and reads as an import that did
   * nothing.
   */
  function contentBounds(currentPins: Pin[]): google.maps.LatLngBounds | null {
    const bounds = new google.maps.LatLngBounds();
    let any = false;
    const extend = (lat: number, lon: number) => {
      bounds.extend({ lat, lng: lon });
      any = true;
    };
    currentPins.forEach((p) => extend(p.lat, p.lon));
    polygonsRef.current.forEach((poly) => poly.ring.forEach((pt) => extend(pt.lat, pt.lon)));
    pathsRef.current.forEach((path) => path.points.forEach((pt) => extend(pt.lat, pt.lon)));
    camerasRef.current.forEach((camera) => extend(camera.lat, camera.lon));
    iconsRef.current.forEach((icon) => extend(icon.lat, icon.lon));
    // A route's whole drive, not only its ATR pin: an import that framed just
    // the pins would cut the lines that explain where they came from.
    routesRef.current.forEach((route) => {
      route.points.forEach((pt) => extend(pt.lat, pt.lon));
      extend(route.beginning.at.lat, route.beginning.at.lon);
      extend(route.ending.at.lat, route.ending.at.lon);
    });
    return any ? bounds : null;
  }

  /**
   * Frame the map on its whole contents. `tight` says the extent may be a
   * single point (one pin, one camera) — fitBounds answers those with its
   * maximum zoom, which is closer than anyone wants, so it is pulled back to
   * street level.
   */
  function fitAllContent(currentPins: Pin[], tight: boolean) {
    const map = mapRef.current;
    const bounds = contentBounds(currentPins);
    if (!map || !bounds) return;
    map.fitBounds(bounds);
    if (tight) {
      google.maps.event.addListenerOnce(map, "bounds_changed", () => {
        const zoom = map.getZoom();
        if (zoom !== undefined && zoom > 16) map.setZoom(16);
      });
    }
  }


  /**
   * The one place that decides how markers stack, so no two features can leave
   * each other's ordering behind. A pin being dragged sits above the hovered
   * one, which sits above the picked one, which sits above its own border and
   * the rest of the set. Everything else goes back to Google's own ordering.
   *
   * Called from an effect and from the end of a drag — a drag ends without
   * necessarily changing state, so the effect alone would not always re-run.
   */
  function applyMarkerStacking() {
    if (mapsStatus !== "ready") return;
    const z = markerZ();
    for (const [id, marker] of markersRef.current) {
      const hovered = id === hoveredPinIdRef.current;
      // Only on a change: re-setting BOUNCE restarts the bounce, and this now
      // runs on every drag frame as well as on hover.
      const bounce = hovered ? google.maps.Animation.BOUNCE : null;
      if (marker.getAnimation() !== bounce) marker.setAnimation(bounce);
      if (hovered) marker.setZIndex(z.hovered);
      else if (id === selectedPinIdRef.current) marker.setZIndex(z.selected);
      else marker.setZIndex(undefined);
    }
  }

  /**
   * Reconcile markers with the pins array. Markers are created/removed only
   * when pins appear/disappear; field edits just refresh the icon in place so
   * dragging and panning are never disrupted (same approach as the v3 macro).
   */
  function syncMarkers() {
    const map = mapRef.current;
    if (!map) return;
    const markers = markersRef.current;
    const seen = new Set<string>();
    const newMarkers: google.maps.Marker[] = [];
    const currentNames = buildNames(pins);
    const onDark = labelOnDark(mapTheme, mapView);

    if (markerRevealAnimationRef.current !== null) {
      window.cancelAnimationFrame(markerRevealAnimationRef.current);
      markerRevealAnimationRef.current = null;
      markers.forEach((marker) => marker.setOpacity(1));
    }

    for (const [index, pin] of pins.entries()) {
      const currentName = currentNames[index];
      seen.add(pin.id);
      const existing = markers.get(pin.id);
      if (!existing) {
        const marker = new google.maps.Marker({
          position: { lat: pin.lat, lng: pin.lon },
          map,
          // Every pin, the one a route stands at its middle included: that
          // middle is where the counter would go if the road were the whole
          // story, and moving it to the junction it actually belongs at is the
          // point of the route being drawn — see markRoutePinMoved in App.tsx,
          // which is what stops a later re-drive dragging it back.
          draggable: true,
          icon: pinMarkerIcon(pin, defaultOtherKey, pin.id === selectedPinId),
          label: pinMarkerLabel(currentName, onDark),
          title: currentName,
          opacity: 0,
        });
        newMarkers.push(marker);
        marker.addListener("dragstart", () => {
          marker.setZIndex(markerZ().dragged);
          dragStateRef.current(pin.id);
        });
        // Report position continuously, not only on release, so the coordinate
        // readout in the pin list tracks the marker as it moves. The reconcile
        // branch below compares against the marker's own position, so feeding
        // these straight back in cannot fight the gesture.
        marker.addListener("drag", () => {
          const position = marker.getPosition();
          if (position) dragRef.current(pin.id, position.lat(), position.lng());
        });
        marker.addListener("dragend", () => {
          const position = marker.getPosition();
          if (position) dragRef.current(pin.id, position.lat(), position.lng());
          // Not setZIndex(undefined): a picked pin has to keep its place above
          // its own border, and dropping it back on Google's ordering would put
          // the border in front.
          applyMarkerStacking();
          dragStateRef.current(null);
        });
        marker.addListener("click", () => clickRef.current(pin.id));
        // Right-click asks for directions to or from this pin. Bound here, on
        // every pin, unconditionally: unlike the tools, this gesture takes
        // nothing away from a left-click, so there is no state it has to be
        // armed into and none it can be caught out of.
        marker.addListener("rightclick", (event: google.maps.MapMouseEvent) => {
          const cursor = event.domEvent as MouseEvent | undefined;
          markerMenuRef.current(pin.id, {
            x: cursor?.clientX ?? 0,
            y: cursor?.clientY ?? 0,
          });
        });
        markers.set(pin.id, marker);
      } else {
        existing.setIcon(pinMarkerIcon(pin, defaultOtherKey, pin.id === selectedPinId));
        existing.setLabel(pinMarkerLabel(currentName, onDark));
        existing.setTitle(currentName);
        const position = existing.getPosition();
        if (
          position &&
          (Math.abs(position.lat() - pin.lat) > 1e-9 ||
            Math.abs(position.lng() - pin.lon) > 1e-9)
        ) {
          existing.setPosition({ lat: pin.lat, lng: pin.lon });
        }
      }
    }

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.setMap(null);
        markers.delete(id);
      }
    }


    // New pins enter together with a restrained opacity transition. A single
    // animation frame updates the whole batch, keeping large imports smooth
    // without the playful, cascading Google Maps DROP animation.
    if (newMarkers.length > 0) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduceMotion) {
        newMarkers.forEach((marker) => marker.setOpacity(1));
      } else {
        const startedAt = performance.now();
        const duration = 420;
        const revealMarkers = (now: number) => {
          const progress = Math.min((now - startedAt) / duration, 1);
          const opacity = 1 - Math.pow(1 - progress, 3);
          newMarkers.forEach((marker) => marker.setOpacity(opacity));
          if (progress < 1) {
            markerRevealAnimationRef.current = window.requestAnimationFrame(revealMarkers);
          } else {
            markerRevealAnimationRef.current = null;
          }
        };
        markerRevealAnimationRef.current = window.requestAnimationFrame(revealMarkers);
      }
    }

    // Frame the whole set only for bulk changes (a restore, an undo) or the very
    // first pin. A single interactive add — a search pick or a map click — is
    // instead framed by the parent's focus animation (pan + zoom to that one
    // pin), so the map goes to the new pin rather than zooming out to fit
    // everything. Deletions leave the camera where it is. And an import's pins
    // arrive with a fit request of their own, which frames them and nothing
    // else (DEV-378) — fitting everything here as well would pull the view out
    // to the whole map first.
    const bulk = newMarkers.length > 1 || (newMarkers.length === 1 && pins.length === 1);
    if (bulk && !framing.isPending()) fitAllContent(pins, pins.length === 1);
  }

  // selectedPinId is in here because the pick is drawn into the pin's own icon
  // now, and highlightTick because tracing that icon has to load an image — the
  // first pick of a colour lands one frame after this pass, and needs another.
  useEffect(() => {
    syncMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, selectedPinId, highlightTick, mapsStatus]);

  // Name chips are themed off the basemap, and syncMarkers() only reruns when
  // the pins change — so switching the map's theme or view has to repaint the
  // labels itself, or they keep the previous backdrop's colours.
  useEffect(() => {
    const markers = markersRef.current;
    if (markers.size === 0) return;
    const names = buildNames(pins);
    const onDark = labelOnDark(mapTheme, mapView);
    for (const [index, pin] of pins.entries()) {
      markers.get(pin.id)?.setLabel(pinMarkerLabel(names[index], onDark));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapTheme, mapView, mapsStatus]);

  // Read a Google overlay's current vertices back into the app's LatLon shape.
  // A polygon and a polyline both keep theirs in an MVCArray behind getPath(),
  // so everything below serves the areas and the paths alike.
  function readRing(overlay: google.maps.Polygon | google.maps.Polyline): LatLon[] {
    return overlay
      .getPath()
      .getArray()
      .map((point) => ({ lat: point.lat(), lon: point.lng() }));
  }

  function ringsEqual(a: LatLon[], b: LatLon[]): boolean {
    if (a.length !== b.length) return false;
    return a.every(
      (pt, i) =>
        Math.abs(pt.lat - b[i].lat) < 1e-9 && Math.abs(pt.lon - b[i].lon) < 1e-9,
    );
  }

  // Wire an editable overlay so every vertex change flows back to app state.
  // The three MVCArray events cover Google's built-in editing gestures: dragging
  // a vertex (set_at), dragging a mid-edge handle to add one (insert_at), and
  // right-clicking a vertex to drop it (remove_at).
  function attachPathListeners(
    id: string,
    overlay: google.maps.Polygon | google.maps.Polyline,
    report: (id: string, points: LatLon[]) => void,
  ) {
    const emit = () => report(id, readRing(overlay));
    const path = overlay.getPath();
    path.addListener("set_at", emit);
    path.addListener("insert_at", emit);
    path.addListener("remove_at", emit);
  }

  // Wrapped rather than passed straight through: the ref is what keeps the
  // latest callback reachable from listeners bound once, and handing over
  // `.current` here would freeze the one that happened to be live at bind time.
  //
  // An area or path being dragged whole has its path rewritten by Google on
  // the way, which raises the very events a reshape does. Those are the
  // move's, and the move is reported once, as an offset, when it lands — so
  // they go no further than here, or one drag would reach the app as a
  // reshape too.
  const emitPolygonChange = (id: string, ring: LatLon[]) => {
    if (polygonMoves.isMoving(id)) return;
    polygonChangeRef.current(id, ring);
  };
  const emitPathChange = (id: string, points: LatLon[]) => {
    if (pathMoves.isMoving(id)) return;
    pathChangeRef.current(id, points);
  };

  function attachPolygonListeners(id: string, overlay: google.maps.Polygon) {
    attachPathListeners(id, overlay, emitPolygonChange);
    // QGIS-style editing: right-click a vertex to drop it (never below a
    // triangle), or right-click the area's fill to remove the whole polygon.
    // An edge right-click is ignored so a stray click never deletes an area.
    overlay.addListener("rightclick", (event: google.maps.PolyMouseEvent) => {
      const path = overlay.getPath();
      if (event.vertex != null) {
        if (path.getLength() > 3) path.removeAt(event.vertex);
      } else if (event.edge == null) {
        polygonRemoveRef.current(id);
      }
    });
    // Left-clicking an area's fill picks it out (highlighted here, named on the
    // toolbar's delete button) so one area can be removed without touching the
    // others. Vertex and edge clicks belong to Google's editing handles.
    overlay.addListener("click", (event: google.maps.PolyMouseEvent) => {
      if (event.vertex == null && event.edge == null) polygonSelectRef.current(id);
    });
    // Picked, the area can also be dragged whole (DEV-380). Its fill says so
    // under the pointer; its handles keep their own cursor, since a drag that
    // starts on one of those still reshapes.
    polygonMoves.attach(id, overlay);
    trackMoveHover(overlay, (event) => event.vertex == null && event.edge == null);
  }

  /**
   * Keep track of whether the pointer is on a shape's body — the part a
   * whole-shape drag starts from — for paintMoveCursor. `onBody` says which
   * part of the shape an event landed on, in the same terms the shape's own
   * click handler picks it out by.
   */
  function trackMoveHover(
    overlay: google.maps.Polygon | google.maps.Polyline,
    onBody: (event: google.maps.PolyMouseEvent) => boolean,
  ) {
    overlay.addListener("mousemove", (event: google.maps.PolyMouseEvent) => {
      hoveredShapeRef.current = onBody(event) ? overlay : null;
      paintMoveCursor();
    });
    overlay.addListener("mouseout", () => {
      if (hoveredShapeRef.current === overlay) hoveredShapeRef.current = null;
      paintMoveCursor();
    });
  }

  /**
   * Let the picked area or path — and only it — be dragged whole, and never
   * while a tool is armed: those modes click through the shapes to the
   * ground, and a press that picked one up instead would place nothing. A
   * line that came in with a file is dragged like one drawn here.
   *
   * The shape mid-drag is left as it is until it lands, so nothing in between
   * (Esc dropping the pick, say) can pull it out from under the pointer;
   * landing puts it right.
   *
   * Reads refs only: it is also run as a drag lands, from a listener bound once.
   */
  function applyShapeDraggable() {
    const armed = anyClickModeRef.current;
    polygonOverlaysRef.current.forEach((overlay, id) => {
      if (polygonMovesRef.current?.isMoving(id)) return;
      overlay.setDraggable(id === selectedPolygonIdRef.current && !armed);
    });
    pathOverlaysRef.current.forEach((overlay, id) => {
      if (pathMovesRef.current?.isMoving(id)) return;
      overlay.setDraggable(id === selectedPathIdRef.current && !armed);
    });
  }

  /**
   * The cursor a whole-shape drag wears: a move cursor over the body of a
   * shape that can be dragged, and a grabbing hand while one is being dragged.
   *
   * Google gives a clickable shape its own pointer and draws it on layers of
   * its own, so this is a class on the map's container with a stylesheet rule
   * that outranks it (`.map-container.is-over-movable-area`), toggled straight
   * on the element: the pointer moves far too often to go through React.
   * Reads refs only, for the same reason as applyShapeDraggable, and runs
   * after it — the shape's own draggability is what it asks.
   */
  function paintMoveCursor() {
    const container = containerRef.current;
    if (!container) return;
    const moving =
      (polygonMovesRef.current?.isMoving() ?? false) || (pathMovesRef.current?.isMoving() ?? false);
    const over = !moving && (hoveredShapeRef.current?.getDraggable() ?? false);
    container.classList.toggle("is-over-movable-area", over);
    container.classList.toggle("is-moving-area", moving);
  }

  // A picked area reads as picked: heavier stroke, denser fill, and lifted above
  // its neighbours so an overlapping one can't hide which is about to go. An
  // area in a color of its own — teal, made under a DWY pin — changes only the
  // color: the weight and the opacity are every area's.
  function applyPolygonStyle(
    overlay: google.maps.Polygon,
    selected: boolean,
    color: PolygonColor | undefined,
  ) {
    const own = polygonColorHex(color);
    overlay.setOptions({
      strokeColor: selected ? POLYGON_SELECTED_STROKE : (own ?? POLYGON_STROKE),
      strokeOpacity: selected ? 1 : 0.9,
      strokeWeight: selected ? 4 : 2,
      fillColor: selected ? POLYGON_SELECTED_STROKE : (own ?? POLYGON_FILL),
      fillOpacity: selected ? 0.32 : 0.18,
      zIndex: selected ? 2 : 1,
    });
  }

  // Reconcile editable polygon overlays with the polygons array. Like the marker
  // sync, overlays are created/removed only as ids appear/disappear; a boundary
  // that changed off the map (rare) is pushed in place, but the common case — an
  // edit that originated from the overlay itself — already matches and is left
  // untouched so the live drag is never interrupted.
  function syncPolygons() {
    const map = mapRef.current;
    if (!map) return;
    const overlays = polygonOverlaysRef.current;
    const seen = new Set<string>();

    for (const polygon of polygons) {
      seen.add(polygon.id);
      const existing = overlays.get(polygon.id);
      if (!existing) {
        const overlay = new google.maps.Polygon({
          map,
          paths: polygon.ring.map((pt) => ({ lat: pt.lat, lng: pt.lon })),
          editable: true,
          // Non-clickable while placing/drawing so a click inside an area falls
          // through to the map instead of being swallowed by the polygon.
          clickable: !anyClickMode,
          draggable: polygon.id === selectedPolygonId && !anyClickMode,
        });
        applyPolygonStyle(overlay, polygon.id === selectedPolygonId, polygon.color);
        attachPolygonListeners(polygon.id, overlay);
        overlays.set(polygon.id, overlay);
      } else if (polygonMoves.isMoving(polygon.id)) {
        // Mid-drag: Google is carrying this one under the pointer, and the
        // app hears where it landed when it is let go. Pushing a stored
        // boundary into it now would snatch it back.
      } else if (!ringsEqual(readRing(existing), polygon.ring)) {
        // setPath swaps the underlying MVCArray, so re-bind its edit listeners.
        google.maps.event.clearInstanceListeners(existing.getPath());
        existing.setPath(polygon.ring.map((pt) => ({ lat: pt.lat, lng: pt.lon })));
        attachPathListeners(polygon.id, existing, emitPolygonChange);
      }
    }

    for (const [id, overlay] of overlays) {
      if (!seen.has(id)) {
        google.maps.event.clearInstanceListeners(overlay);
        overlay.setMap(null);
        overlays.delete(id);
        // Gone mid-drag (an undo, say): its listeners went with it, so the
        // drag would never land.
        polygonMoves.forget(id);
        if (hoveredShapeRef.current === overlay) hoveredShapeRef.current = null;
      }
    }

  }

  useEffect(() => {
    syncPolygons();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygons, mapsStatus]);

  /**
   * Draw exactly the parts of the national pricing map the Layers panel has
   * ticked, and put away the rest.
   *
   * A feature is built the first time it is shown and kept after that — only
   * ever attached to the map or detached from it — so a hub hidden and shown
   * again is the same hub, a reading measured to it stands untouched throughout,
   * and a folder of five hundred county lines costs its build once. `updatedAt`
   * is the file's mtime, which is what makes a dropped-in replacement rebuild
   * and nothing else does. See referenceOverlays.ts.
   *
   * Nothing here touches the pins, the areas, the paths or the cameras — this
   * effect only ever reads `referenceLayer` and writes `referenceOverlaysRef`,
   * which is the whole reason switching the layer cannot disturb the map the
   * user is working on, nor move it: the camera is never asked to.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const key = referenceLayer ? `${referenceLayer.fileName}@${referenceLayer.updatedAt}` : "";
    const onDark = labelOnDark(mapTheme, mapView);
    referenceOverlaysRef.current.sync(
      key,
      referenceLayer?.features ?? [],
      referenceShown,
      map,
      (feature, index) => {
        const overlay = buildReferenceOverlay(feature, index, onDark);
        // Bound as the point is built, and left bound: the marker only ever
        // *receives* a pointer while it is clickable, which the effect below
        // turns on and off — and sets here for a point that arrives while a
        // tool is armed. The handlers read refs so listeners attached once
        // still call the current callbacks.
        if (feature.kind === "point" && overlay instanceof google.maps.Marker) {
          const [lon, lat] = feature.at;
          const name = feature.name ?? "";
          overlay.addListener("rightclick", (event: google.maps.MapMouseEvent) => {
            const cursor = event.domEvent as MouseEvent | undefined;
            referenceMenuRef.current(
              { name, lat, lon },
              { x: cursor?.clientX ?? 0, y: cursor?.clientY ?? 0 },
            );
          });
          // A hub has to be clickable for its right-click to arrive, and a
          // clickable marker swallows the left-click that would have reached
          // the map. Handing that click on to the same place the ground would
          // have sent it keeps a hub behaving exactly like the backdrop it is
          // drawn on — click one, and the selection drops, as it would
          // anywhere else out there.
          overlay.addListener("click", () => selectionClearRef.current());
          referencePointsRef.current.add(overlay);
          armReferencePoint(overlay, !anyClickMode);
        }
        return overlay;
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referenceLayer, referenceShown, mapsStatus]);

  /**
   * Let the pricing map's named points take a pointer — but never while a tool
   * is armed.
   *
   * The layer is a backdrop and everything in it is built unclickable, which is
   * what guarantees it can never swallow a click meant for the map or for the
   * user's own work. The directions menu is the one thing that has to reach it:
   * a hub is one end of a drive an analyst wants to see, so the menu is asked
   * for on the hub. With the pin tool, the camera tool or a trace armed — whose
   * clicks belong to the ground — the layer goes inert again, and a pin dropped
   * on top of a hub lands on the map rather than on the backdrop.
   *
   * This used to also require a pin to be picked out, back when a *left*-click
   * on a hub was how a measurement was taken and a picked pin was the thing it
   * would be measured from. Right-click needs no such subject — it names its
   * own end, and the other end is named by a second right-click — so the pick
   * has no bearing on it any more.
   */
  useEffect(() => {
    // Every point built so far, showing or not: a hidden one is off the map,
    // where no pointer reaches it, and comes back on already right.
    referencePointsRef.current.forEach((marker) => armReferencePoint(marker, !anyClickMode));
  }, [anyClickMode, referenceLayer, mapsStatus]);

  // The layer's names are themed off the basemap like the pins' are, so a theme
  // or view change has to repaint them. Only the markers carry text, and every
  // one built is repainted, showing or not — a hidden hub has to come back
  // wearing the map it comes back onto.
  useEffect(() => {
    const onDark = labelOnDark(mapTheme, mapView);
    referencePointsRef.current.forEach((marker) => {
      const label = marker.getLabel();
      if (label && typeof label !== "string") {
        marker.setLabel(referenceLabel(label.text ?? "", onDark));
      }
    });
  }, [mapTheme, mapView, referenceLayer, mapsStatus]);

  /**
   * Frame areas, paths, cameras and icons when they arrive with no pins to
   * drive the camera — an import of a file that carries only shapes, which would
   * otherwise be drawn correctly but left off-screen at the world view the map
   * opens at, looking for all the world like an import that did nothing.
   *
   * Only once per set, and never mid-gesture: re-framing while somebody is
   * tracing or placing would yank the ground out from under the click they are
   * about to make.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const shapes =
      polygons.length + paths.length + cameras.length + icons.length + routes.length;
    if (shapes === 0) {
      shapesFramedRef.current = false;
      return;
    }
    if (shapesFramedRef.current || pins.length > 0 || anyClickMode) return;
    shapesFramedRef.current = true;
    // A file that brought them frames them itself, with its fit request.
    if (framing.isPending()) return;
    // A lone camera is a single point, and a two-point path very nearly one.
    fitAllContent([], shapes === 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygons, paths, cameras, icons, routes, pins.length, mapsStatus]);

  // Repaint the overlays whenever the pick moves — the previously picked area
  // has to drop back to the normal styling as the new one takes it on — and
  // whenever the areas change, so each keeps drawing in its own color.
  useEffect(() => {
    const colorOf = new Map(polygons.map((polygon) => [polygon.id, polygon.color]));
    polygonOverlaysRef.current.forEach((overlay, id) =>
      applyPolygonStyle(overlay, id === selectedPolygonId, colorOf.get(id)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPolygonId, polygons, mapsStatus]);

  // A path draws in its own colour, but turns the same red as a picked area when
  // picked — one visual language for "this is the thing about to be deleted",
  // whichever colour the line is the rest of the time.
  function applyPathStyle(
    overlay: google.maps.Polyline,
    selected: boolean,
    color: PathColor | undefined,
  ) {
    overlay.setOptions({
      strokeColor: selected ? POLYGON_SELECTED_STROKE : pathStroke(color, otherPinPresets),
      strokeOpacity: selected ? 1 : 0.95,
      strokeWeight: selected ? 5 : 3,
      zIndex: selected ? 4 : 3,
    });
  }

  // Reconcile editable path overlays with the paths array — the polygon sync's
  // twin, over a Polyline. Every gesture Google gives an editable polygon it
  // gives an editable polyline too, so the wiring is shared wholesale.
  function syncPaths() {
    const map = mapRef.current;
    if (!map) return;
    const overlays = pathOverlaysRef.current;
    const seen = new Set<string>();

    for (const item of paths) {
      seen.add(item.id);
      const existing = overlays.get(item.id);
      if (!existing) {
        // Every line is editable — one that came in with a file as much as one
        // drawn here (DEV-380), so a file exported and opened again can still
        // be worked on.
        const overlay = new google.maps.Polyline({
          map,
          path: item.points.map((pt) => ({ lat: pt.lat, lng: pt.lon })),
          editable: true,
          clickable: !anyClickMode,
          draggable: item.id === selectedPathId && !anyClickMode,
        });
        applyPathStyle(overlay, item.id === selectedPathId, item.color);
        attachPathListeners(item.id, overlay, emitPathChange);
        // Right-clicking a vertex drops it (never below the two points that
        // make a line); right-clicking the line itself removes the whole path,
        // the same gestures an area answers to.
        overlay.addListener("rightclick", (event: google.maps.PolyMouseEvent) => {
          const line = overlay.getPath();
          if (event.vertex != null) {
            if (line.getLength() > 2) line.removeAt(event.vertex);
          } else if (event.edge != null) {
            pathRemoveRef.current(item.id);
          }
        });
        overlay.addListener("click", (event: google.maps.PolyMouseEvent) => {
          if (event.vertex == null) pathSelectRef.current(item.id);
        });
        // Picked, the line can also be dragged whole (DEV-380), from the same
        // part of it a click picks it out by.
        pathMoves.attach(item.id, overlay);
        trackMoveHover(overlay, (event) => event.vertex == null);
        overlays.set(item.id, overlay);
      } else if (pathMoves.isMoving(item.id)) {
        // Mid-drag: Google is carrying this one under the pointer, and the
        // app hears where it landed when it is let go. Pushing stored points
        // into it now would snatch it back.
      } else if (syncedPathsRef.current.get(item.id) === item) {
        // The very object last synced, so nothing about this line can have
        // changed and reading its vertices back to find that out is pure cost.
        // Worth the bookkeeping because dragging a route endpoint runs this pass
        // every frame: one path is rebuilt and every other one lands here, where
        // a map full of imported routes would otherwise re-read a few thousand
        // vertices per frame to conclude that none of them moved.
      } else if (!ringsEqual(readRing(existing), item.points)) {
        google.maps.event.clearInstanceListeners(existing.getPath());
        existing.setPath(item.points.map((pt) => ({ lat: pt.lat, lng: pt.lon })));
        attachPathListeners(item.id, existing, emitPathChange);
      }
      syncedPathsRef.current.set(item.id, item);
    }

    for (const [id, overlay] of overlays) {
      if (!seen.has(id)) {
        google.maps.event.clearInstanceListeners(overlay);
        overlay.setMap(null);
        overlays.delete(id);
        syncedPathsRef.current.delete(id);
        // Gone mid-drag: its listeners went with it, so the drag would never land.
        pathMoves.forget(id);
        if (hoveredShapeRef.current === overlay) hoveredShapeRef.current = null;
      }
    }

  }

  useEffect(() => {
    syncPaths();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, mapsStatus]);

  // The pick moving, a tool being armed or put away, a shape arriving: each
  // can change which area or path may be dragged whole, and what the pointer
  // over it should say. After both syncs, so a shape just drawn is among the
  // ones set.
  useEffect(() => {
    applyShapeDraggable();
    paintMoveCursor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPolygonId, selectedPathId, anyClickMode, polygons, paths, mapsStatus]);

  /**
   * Reconcile the route overlays with the routes array: one line and two dots
   * per route, created and removed only as ids appear and disappear.
   *
   * The line is drawn unclickable and uneditable — it is the drive between two
   * addresses, and the way to change it is to move an end and let it be driven
   * again, not to drag its vertices about. The dots are the opposite: draggable,
   * because that is the repair for a geocode that missed.
   */
  function syncRoutes() {
    const map = mapRef.current;
    if (!map) return;
    const onDark = labelOnDark(mapTheme, mapView);
    const seen = new Set<string>();
    const zoom = map.getZoom() ?? 4;

    for (const route of routes) {
      seen.add(route.id);
      const line = routeLinesRef.current.get(route.id);
      const path = route.points.map((pt) => ({ lat: pt.lat, lng: pt.lon }));
      if (!line) {
        routeLinesRef.current.set(
          route.id,
          new google.maps.Polyline({
            map,
            path,
            clickable: false,
            editable: false,
            draggable: false,
            strokeColor: ROUTE_LINE_COLOR,
            strokeWeight: 4,
            // Under the user's own paths and areas, above the pricing map: a
            // route is the backdrop the work is placed against.
            zIndex: 0,
            ...routeLineLook(route, zoom),
          }),
        );
      } else if (syncedRoutesRef.current.get(route.id) !== route) {
        line.setPath(path);
        line.setOptions(routeLineLook(route, zoom));
      }

      for (const role of ROUTE_ROLES) {
        const id = routeDotId(route.id, role);
        const end = route[role];
        const dot = routeDotsRef.current.get(id);
        if (!dot) {
          const marker = new google.maps.Marker({
            position: { lat: end.at.lat, lng: end.at.lon },
            map,
            draggable: true,
            icon: routeDotIcon(role),
            label: routeDotLabel(end.label, onDark),
            title: `${route.name} ${role}: ${end.address}`,
            // The label carries a className, which the batched marker canvas
            // cannot honour — Google drops such a marker out of optimization on
            // its own, and saying so here keeps the chip's styling from
            // depending on that staying true.
            optimized: false,
          });
          marker.addListener("dragstart", () => {
            marker.setZIndex(markerZ().dragged);
            routeDotDragStateRef.current({ routeId: route.id, role });
          });
          // Reported continuously, not only on release, so the line's end and
          // the ATR pin at its middle track the dot as it moves.
          const report = () => {
            const position = marker.getPosition();
            if (position) routeDotDragRef.current(route.id, role, position.lat(), position.lng());
          };
          marker.addListener("drag", report);
          marker.addListener("dragend", () => {
            report();
            marker.setZIndex(undefined);
            routeDotDragStateRef.current(null);
          });
          routeDotsRef.current.set(id, marker);
        } else {
          dot.setLabel(routeDotLabel(end.label, onDark));
          dot.setTitle(`${route.name} ${role}: ${end.address}`);
          const position = dot.getPosition();
          if (
            position &&
            (Math.abs(position.lat() - end.at.lat) > 1e-9 ||
              Math.abs(position.lng() - end.at.lon) > 1e-9)
          ) {
            dot.setPosition({ lat: end.at.lat, lng: end.at.lon });
          }
        }
      }
      syncedRoutesRef.current.set(route.id, route);
    }

    for (const [id, line] of routeLinesRef.current) {
      if (seen.has(id)) continue;
      line.setMap(null);
      routeLinesRef.current.delete(id);
      syncedRoutesRef.current.delete(id);
      for (const role of ROUTE_ROLES) {
        const dot = routeDotsRef.current.get(routeDotId(id, role));
        if (!dot) continue;
        google.maps.event.clearInstanceListeners(dot);
        dot.setMap(null);
        routeDotsRef.current.delete(routeDotId(id, role));
      }
    }

  }

  useEffect(() => {
    syncRoutes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, mapTheme, mapView, mapsStatus]);

  // A straight fallback's dashes are spaced for the zoom they were drawn at
  // (see routeLineLook), so they are spaced again whenever it changes. A
  // driven route has none and is left alone.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready") return;
    const listener = map.addListener("zoom_changed", () => {
      const zoom = map.getZoom() ?? 4;
      for (const route of routesRef.current) {
        if (route.straight) routeLinesRef.current.get(route.id)?.setOptions(routeLineLook(route, zoom));
      }
    });
    return () => listener.remove();
  }, [mapsStatus]);

  useEffect(() => {
    pathOverlaysRef.current.forEach((overlay, id) =>
      applyPathStyle(overlay, id === selectedPathId, paths.find((p) => p.id === id)?.color),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPathId, paths, mapsStatus]);

  /**
   * Reconcile camera markers with the cameras array — the same bargain the pins
   * make: a marker is created or removed only as an id appears or disappears,
   * and an existing one is moved in place so a live drag is never interrupted.
   */
  function syncCameras() {
    const map = mapRef.current;
    if (!map) return;
    const markers = cameraMarkersRef.current;
    const seen = new Set<string>();
    const onDark = labelOnDark(mapTheme, mapView);

    for (const camera of cameras) {
      seen.add(camera.id);
      const picked = camera.id === selectedCameraId;
      const existing = markers.get(camera.id);
      if (!existing) {
        const marker = new google.maps.Marker({
          position: { lat: camera.lat, lng: camera.lon },
          map,
          draggable: true,
          icon: cameraMarkerIcon(picked),
          label: pinMarkerLabel(camera.name, onDark),
          title: camera.name,
          // The camera is the one icon on the map drawn smaller than its PNG, and
          // Google's batched marker canvas is where a scaled icon gets rounded
          // about as the map re-rasterises. There are only ever a handful of
          // these, so each gets an element of its own and holds its size.
          optimized: false,
          zIndex: picked ? markerZ().selected : undefined,
        });
        // Reported during the drag as well as at the end, so the marker and the
        // stored position never disagree while it is being moved.
        const report = () => {
          const position = marker.getPosition();
          if (position) cameraDragRef.current(camera.id, position.lat(), position.lng());
        };
        marker.addListener("drag", report);
        marker.addListener("dragend", report);
        marker.addListener("click", () => cameraSelectRef.current(camera.id));
        markers.set(camera.id, marker);
      } else {
        existing.setIcon(cameraMarkerIcon(picked));
        // Lifted so the picked camera's border is never cut into by a neighbour
        // sitting on Google's own latitude ordering.
        existing.setZIndex(picked ? markerZ().selected : undefined);
        existing.setLabel(pinMarkerLabel(camera.name, onDark));
        existing.setTitle(camera.name);
        const position = existing.getPosition();
        if (
          position &&
          (Math.abs(position.lat() - camera.lat) > 1e-9 ||
            Math.abs(position.lng() - camera.lon) > 1e-9)
        ) {
          existing.setPosition({ lat: camera.lat, lng: camera.lon });
        }
      }
    }

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        google.maps.event.clearInstanceListeners(marker);
        marker.setMap(null);
        markers.delete(id);
      }
    }

  }

  // The name chips follow the basemap, so a theme or view change repaints them
  // here rather than needing a pass of its own — the sync is cheap.
  useEffect(() => {
    syncCameras();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameras, selectedCameraId, highlightTick, mapTheme, mapView, mapsStatus]);

  /** The artwork one placed icon draws from, or "" for a shape the catalogue
   *  has since dropped — which leaves the marker off rather than broken. */
  function artworkFor(icon: MapIcon): string {
    const shape = iconShapes.find((entry) => entry.key === icon.shape);
    return shape ? iconShapeUrl(shape.path) : "";
  }

  /**
   * Reconcile icon markers with the icons array — the camera sync over again,
   * with the tint on top: an icon's picture depends on its colour as well as
   * its shape, so recolouring one is a new image rather than a new position.
   */
  function syncIcons() {
    const map = mapRef.current;
    if (!map) return;
    const markers = iconMarkersRef.current;
    const seen = new Set<string>();
    const onDark = labelOnDark(mapTheme, mapView);

    for (const icon of icons) {
      const url = artworkFor(icon);
      if (!url) continue;
      seen.add(icon.id);
      const picked = icon.id === selectedIconId;
      const built = iconMarkerIcon(url, iconTintHex(icon.color, otherPinPresets), picked);
      const existing = markers.get(icon.id);
      if (!existing) {
        const marker = new google.maps.Marker({
          position: { lat: icon.lat, lng: icon.lon },
          map,
          draggable: true,
          icon: built,
          label: pinMarkerLabel(icon.name, onDark),
          title: icon.name,
          // Scaled down from its PNG like the camera, and unoptimized for the
          // same reason: Google's batched marker canvas rounds a scaled icon
          // about as the map re-rasterises.
          optimized: false,
          zIndex: picked ? markerZ().selected : undefined,
        });
        const report = () => {
          const position = marker.getPosition();
          if (position) iconDragRef.current(icon.id, position.lat(), position.lng());
        };
        marker.addListener("drag", report);
        marker.addListener("dragend", report);
        marker.addListener("click", () => iconSelectRef.current(icon.id));
        markers.set(icon.id, marker);
      } else {
        existing.setIcon(built);
        existing.setZIndex(picked ? markerZ().selected : undefined);
        existing.setLabel(pinMarkerLabel(icon.name, onDark));
        existing.setTitle(icon.name);
        const position = existing.getPosition();
        if (
          position &&
          (Math.abs(position.lat() - icon.lat) > 1e-9 ||
            Math.abs(position.lng() - icon.lon) > 1e-9)
        ) {
          existing.setPosition({ lat: icon.lat, lng: icon.lon });
        }
      }
    }

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        google.maps.event.clearInstanceListeners(marker);
        marker.setMap(null);
        markers.delete(id);
      }
    }
  }

  useEffect(() => {
    syncIcons();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icons, iconShapes, selectedIconId, highlightTick, mapTheme, mapView, mapsStatus]);

  /**
   * Apply the Places panel's checkboxes.
   *
   * A pass of its own, run over what the sync passes above have already built,
   * rather than a filter on what they are handed. Filtering would mean a
   * checkbox *destroyed* overlays and re-created them — which would re-frame
   * the map on every tick (syncMarkers fits the camera to a batch of new pins),
   * replay the reveal animation on rows that were only unhidden, and throw away
   * the traced highlight on whatever was picked. Hiding is meant to be the
   * cheapest thing in the panel and the easiest to take back, so it is one
   * setVisible per overlay and nothing else changes at all.
   *
   * Declared after every sync effect above so it runs after them on the ticks
   * where both fire — an overlay created this tick is hidden in the same tick,
   * never a frame later.
   */
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    const hide = (id: string) => hiddenIds.has(id);
    markersRef.current.forEach((marker, id) => marker.setVisible(!hide(id)));
    cameraMarkersRef.current.forEach((marker, id) => marker.setVisible(!hide(id)));
    iconMarkersRef.current.forEach((marker, id) => marker.setVisible(!hide(id)));
    polygonOverlaysRef.current.forEach((overlay, id) => overlay.setVisible(!hide(id)));
    pathOverlaysRef.current.forEach((overlay, id) => overlay.setVisible(!hide(id)));
    // A route is its line and its two dots — one row in the panel, so all three
    // go together. The ATR pin standing at its middle is a pin and follows the
    // Pins row instead: it is a study location that will be exported, and the
    // route under it is a working drawing that will not.
    routeLinesRef.current.forEach((line, id) => line.setVisible(!hide(id)));
    routeDotsRef.current.forEach((dot, key) => dot.setVisible(!hide(routeIdOfDot(key))));
  }, [
    hiddenIds,
    mapsStatus,
    // The overlays themselves are not state, so this has to re-run whenever a
    // sync pass may have added one — a pin dropped while its row is unticked
    // must not appear.
    pins,
    polygons,
    paths,
    cameras,
    icons,
    routes,
    highlightTick,
  ]);

  /**
   * The map's size, less what floats over it: the details drawer where it
   * covers the map rather than docking beside it (a bottom sheet on a phone),
   * and the cards down its left side. Measured when a framing is applied, so it
   * is the layout the analyst is actually looking at.
   */
  const measureFraming = (): FitViewport | null => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box || box.width < 1 || box.height < 1) return null;
    const covers = Array.from(
      document.querySelectorAll<HTMLElement>(".pin-panel.is-open, .map-left-rail > *"),
      (element) => element.getBoundingClientRect(),
    );
    return { width: box.width, height: box.height, covered: coveredInsets(box, covers) };
  };

  /**
   * Fly to what an upload has just put on the map (DEV-378), or to a Places
   * row clicked or gone to (DEV-398).
   *
   * Without this a file is drawn perfectly and left off-screen, which from
   * where the analyst is sitting is indistinguishable from an upload that did
   * nothing. Bounded to what the request names rather than the whole map, so
   * it does not pull the camera off the work in front of them any further than
   * it has to. Called here, after the marker sync and the shapes' framing, as
   * both ask whether a request is waiting before they frame anything.
   *
   * It also tells the map when its box has finished changing size. The map
   * container changes size at both its edges: it grows when the setup sidebar
   * is hidden, and again when the details drawer is shut. Both are docked
   * columns of the same grid, so both leave Google Maps holding a canvas the
   * wrong size until it is told — and an import that opens the drawer frames
   * its pins at that very moment, so the two are decided in one place.
   */
  const framing = useMapFraming({
    mapRef,
    mapReady: mapsStatus === "ready",
    request: fitRequest,
    content: { pins, polygons, paths, cameras, icons, routes },
    layoutKey: `${sidebarCollapsed}|${panelOpen}`,
    measure: measureFraming,
    onLayoutSettled: (map) => google.maps.event.trigger(map, "resize"),
  });

  // Baking the tints the icons on the map are wearing. Asked for here rather
  // than in the sync above, which has to stay synchronous: the pass runs with
  // whatever the cache holds, and the tick this provokes when a new one lands
  // is what puts the coloured icon up in place of the plain artwork it drew
  // with for a frame. One bake per icon-and-colour pair per session.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    const wanted = icons
      .map((icon) => [artworkFor(icon), iconTintHex(icon.color, otherPinPresets)] as const)
      .filter(([url, hex]) => url && cachedTintedIcon(url, hex) === undefined);
    if (wanted.length === 0) return;
    let stale = false;
    void Promise.all(wanted.map(([url, hex]) => tintedIconFor(url, hex))).then(() => {
      if (!stale) setHighlightTick((n) => n + 1);
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icons, iconShapes, otherPinPresets, mapsStatus]);

  // The same bake for a DWY pin's teal (see pinIconTint): one pushpin and one
  // color, so once a session, and the tick puts the teal pin up in place of
  // the white one it stood in for — the moment a pin becomes DWY, no reload.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    const wanted = new Map<string, [string, string]>();
    for (const pin of pins) {
      const tint = pinIconTint(pin);
      if (!tint) continue;
      const url = pinIconUrl(pin, defaultOtherKey);
      if (cachedTintedIcon(url, tint) === undefined) wanted.set(tintKey(url, tint), [url, tint]);
    }
    if (wanted.size === 0) return;
    let stale = false;
    void Promise.all([...wanted.values()].map(([url, hex]) => tintedIconFor(url, hex))).then(() => {
      if (!stale) setHighlightTick((n) => n + 1);
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, defaultOtherKey, mapsStatus]);

  // A picked pin, camera or icon all wear a red border traced from their own
  // outline, in the same red a picked area wears, so all four read as one
  // state. Tracing it means loading the image and reading its pixels, so the
  // highlight is asked for here and the sync passes above pick it up from the
  // cache on the run this tick provokes. Every image is traced once per session:
  // only the first pick of a given pushpin colour waits a frame, and a pick made
  // before the trace lands simply shows the plain icon until it does.
  //
  // A picked icon is traced from its *tinted* image, since that is what the
  // marker actually shows — the alpha is the same either way, so the border is
  // the same outline, but tracing the plain artwork would put the untinted
  // picture back inside the border it drew. A picked DWY pin likewise, from
  // its teal pushpin.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    const pin = selectedPinId ? pins.find((p) => p.id === selectedPinId) : undefined;
    const icon = selectedIconId ? icons.find((i) => i.id === selectedIconId) : undefined;
    const wanted: [string, number?][] = [];
    if (pin) wanted.push([pinMarkerArtwork(pin, defaultOtherKey)]);
    if (selectedCameraId) wanted.push([CAMERA_ICON_URL, CAMERA_ICON_PX]);
    if (icon) {
      const url = artworkFor(icon);
      const tinted = url && cachedTintedIcon(url, iconTintHex(icon.color, otherPinPresets));
      if (tinted) wanted.push([tinted, ICON_MARKER_PX]);
    }
    const missing = wanted.filter(([url, px]) => cachedHighlightIcon(url, px) === undefined);
    if (missing.length === 0) return;
    let stale = false;
    void Promise.all(missing.map(([url, px]) => highlightIconFor(url, px))).then(() => {
      if (!stale) setHighlightTick((n) => n + 1);
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedPinId,
    selectedCameraId,
    selectedIconId,
    pins,
    icons,
    highlightTick,
    defaultOtherKey,
    otherPinPresets,
    mapsStatus,
  ]);

  // Clicking bare map clears the pick, the same way clicking off a selection
  // does anywhere else. Only bound while something is picked, and never in the
  // click-driven modes, whose own listeners own the map click. Marker and
  // polygon clicks are their own events and never reach this one.
  useEffect(() => {
    const map = mapRef.current;
    const picked =
      selectedPolygonId ||
      selectedPinId ||
      selectedCameraId ||
      selectedIconId ||
      selectedPathId;
    if (!map || !picked || anyClickMode) return;
    const listener = map.addListener("click", () => selectionClearRef.current());
    return () => listener.remove();
  }, [
    selectedPolygonId,
    selectedPinId,
    selectedCameraId,
    selectedIconId,
    selectedPathId,
    anyClickMode,
    mapsStatus,
  ]);

  // Placing a pin or a camera, or tracing a new shape, must be able to click
  // "through" what is already drawn, so areas and paths stop intercepting
  // clicks while any of those modes is active. Vertex handles stay draggable
  // throughout — only body clicks are gated, and with them the picked shape's
  // whole-body drag (see applyShapeDraggable, whose effect also runs on this).
  //
  // A route's dots go quiet too, and stop being draggable with it: a marker
  // that takes no mouse events cannot be picked up. That is the right trade —
  // while a tool is armed the map is being placed on, not adjusted, and a click
  // that landed on a dot instead of the ground would drop nothing at all.
  useEffect(() => {
    polygonOverlaysRef.current.forEach((overlay) =>
      overlay.setOptions({ clickable: !anyClickMode }),
    );
    pathOverlaysRef.current.forEach((overlay) =>
      overlay.setOptions({ clickable: !anyClickMode }),
    );
    routeDotsRef.current.forEach((dot) =>
      dot.setOptions({ clickable: !anyClickMode, draggable: !anyClickMode }),
    );
  }, [anyClickMode, routes, mapsStatus]);

  // Tear down the in-progress ring and its preview overlays.
  function clearDraft() {
    draftRef.current = [];
    draftLineRef.current?.setMap(null);
    draftLineRef.current = null;
    draftDotsRef.current.forEach((dot) => dot.setMap(null));
    draftDotsRef.current = [];
    draftStrokeRef.current = "";
  }

  // Redraw the preview: a line through the committed corners (optionally trailing
  // a rubber-band segment to the cursor) plus a dot on each corner. Drawn in the
  // colour of whatever is being traced, so the preview looks like the thing it
  // is about to become rather than announcing itself as an area either way.
  function renderDraft(cursor?: google.maps.LatLng) {
    const map = mapRef.current;
    if (!map) return;
    const stroke = tracing === "path" ? pathStroke(pathColor, otherPinPresets) : POLYGON_STROKE;
    // Switching a path from green to yellow part-way through has to reach the
    // corners already down. Compared rather than reapplied, because this runs on
    // every mousemove and a colour changes at most once in a trace.
    const recolour = draftStrokeRef.current !== stroke;
    draftStrokeRef.current = stroke;
    const corners = draftRef.current.map((p) => ({ lat: p.lat, lng: p.lon }));
    if (!draftLineRef.current) {
      draftLineRef.current = new google.maps.Polyline({
        map,
        clickable: false,
        strokeColor: stroke,
        strokeOpacity: 0.95,
        strokeWeight: 2,
        zIndex: 5,
      });
    } else if (recolour) {
      draftLineRef.current.setOptions({ strokeColor: stroke });
    }
    draftLineRef.current.setPath(cursor ? [...corners, cursor] : corners);

    const dots = draftDotsRef.current;
    if (recolour) dots.forEach((dot) => dot.setIcon(draftDotIcon(stroke)));
    while (dots.length < corners.length) {
      dots.push(
        new google.maps.Marker({
          map,
          clickable: false,
          zIndex: 6,
          icon: draftDotIcon(stroke),
        }),
      );
    }
    while (dots.length > corners.length) dots.pop()?.setMap(null);
    dots.forEach((dot, i) => dot.setPosition(corners[i]));
  }

  // A colour picked while a line is half-drawn: repaint what is on the map so
  // the preview keeps matching the path it is going to become.
  useEffect(() => {
    if (tracing === "path" && draftRef.current.length > 0) renderDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathColor]);

  // Turn the traced corners into the shape the armed tool was drawing. A
  // double-click finishes by way of two same-spot clicks, so any trailing
  // near-duplicate corners it left are stripped first. Too few corners is no
  // shape at all — three for a ring, two for a line — and is discarded. Either
  // way the gesture ends the drawing session: the parent disarms the mode so
  // the click after a finish can't quietly start a second shape.
  function finishDraft(kind: "polygon" | "path") {
    // Shared with the ruler, which ends its traces the same way and had the
    // same double-click to undo — see withoutTrailingDuplicates.
    const corners = withoutTrailingDuplicates(draftRef.current);
    clearDraft();
    if (kind === "polygon") {
      if (corners.length >= 3) polygonAddRef.current(corners);
    } else if (corners.length >= 2) {
      pathAddRef.current(corners);
    }
    drawFinishRef.current();
  }

  // Draw modes (QGIS-style, hand-rolled): left-click drops a corner, the cursor
  // trails a rubber-band edge, and right-click / Enter / double-click finishes.
  // Drawing an area and drawing a path are the same gesture — only what the
  // corners become at the end differs — so they share one session rather than
  // two copies that could drift. One shape per arming: finishing drops out of
  // the mode, so tracing another means pressing the toolbar button again. Esc
  // (handled by the parent) flips the mode off too, and the cleanup here
  // abandons a half-drawn shape.
  const tracing = drawMode ? "polygon" : pathMode ? "path" : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready" || !tracing) return;

    map.setOptions({ disableDoubleClickZoom: true });

    const listeners = [
      map.addListener("click", (event: google.maps.MapMouseEvent) => {
        if (!event.latLng) return;
        draftRef.current.push({ lat: event.latLng.lat(), lon: event.latLng.lng() });
        renderDraft();
      }),
      map.addListener("mousemove", (event: google.maps.MapMouseEvent) => {
        if (event.latLng && draftRef.current.length > 0) renderDraft(event.latLng);
      }),
      map.addListener("rightclick", () => finishDraft(tracing)),
      map.addListener("dblclick", () => finishDraft(tracing)),
    ];
    const onKey = (event: KeyboardEvent) => {
      // These are bound on the window, so they see keystrokes meant for the pin
      // drawer's fields too — where Enter commits a name and Ctrl+Z is the
      // field's own undo, neither of which is about the ring being traced.
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Enter") {
        finishDraft(tracing);
        return;
      }
      // Ctrl+Z belongs to the ring being traced while there is one: the corner
      // just placed is what the user means by "back one", not whatever the map
      // was doing before the drawing started. The app's own undo stands down
      // for the whole of draw mode so the two can't both fire.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        if (draftRef.current.length === 0) return;
        event.preventDefault();
        draftRef.current.pop();
        renderDraft();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      listeners.forEach((listener) => listener.remove());
      window.removeEventListener("keydown", onKey);
      map.setOptions({ disableDoubleClickZoom: false });
      clearDraft();
    };
  }, [tracing, mapsStatus]);

  // ── The ruler ───────────────────────────────────────────────────────────

  /** Take the measurement off the map. */
  function clearRulerOverlays() {
    dropRulerLine();
    dropRulerRing();
    dropRulerCircle();
    rulerDotsRef.current.forEach((dot) => dot.setMap(null));
    rulerDotsRef.current = [];
  }

  // Each shape goes as a pair, because it is drawn as one — a casing left
  // behind after its core would be a dark outline around nothing.
  function dropRulerLine() {
    rulerCasingRef.current?.setMap(null);
    rulerCasingRef.current = null;
    rulerLineRef.current?.setMap(null);
    rulerLineRef.current = null;
  }
  function dropRulerRing() {
    rulerRingCasingRef.current?.setMap(null);
    rulerRingCasingRef.current = null;
    rulerRingRef.current?.setMap(null);
    rulerRingRef.current = null;
  }
  function dropRulerCircle() {
    rulerCircleCasingRef.current?.setMap(null);
    rulerCircleCasingRef.current = null;
    rulerCircleRef.current?.setMap(null);
    rulerCircleRef.current = null;
  }

  /**
   * Draw what is being measured: the shape through the points placed, the
   * rubber band out to the cursor while the trace is still open, and a tick on
   * every point.
   *
   * Overlays are moved rather than remade. This runs on every mousemove, and
   * building a fresh Polyline per frame is the difference between a line that
   * follows the cursor and one that chases it.
   */
  function renderRuler() {
    const map = mapRef.current;
    const shape = rulerModeRef.current;
    if (!map || !shape) return;
    const cursor = rulerDoneRef.current ? null : rulerCursorRef.current;
    const vertices = rulerVertices(shape, rulerPointsRef.current, cursor);
    const path = vertices.map((point) => ({ lat: point.lat, lng: point.lon }));
    const ring = shape === "polygon" || shape === "polygon3d";

    // A circle gets a real circle overlay — a ring of points would be a lie
    // about what was measured, and the radius line is what says where the
    // second click landed.
    if (shape === "circle") {
      const radius = vertices.length >= 2 ? distanceMetres(vertices[0], vertices[1]) : 0;
      if (path.length > 0 && radius > 0) {
        if (!rulerCircleRef.current) {
          rulerCircleCasingRef.current = new google.maps.Circle({ map, ...RULER_CASING_STYLE });
          rulerCircleRef.current = new google.maps.Circle({ map, ...RULER_CORE_STYLE });
        }
        rulerCircleCasingRef.current?.setOptions({ center: path[0], radius });
        rulerCircleRef.current.setOptions({ center: path[0], radius });
      } else {
        dropRulerCircle();
      }
      dropRulerRing();
    } else if (ring) {
      if (path.length >= 3) {
        if (!rulerRingRef.current) {
          rulerRingCasingRef.current = new google.maps.Polygon({ map, ...RULER_CASING_STYLE });
          rulerRingRef.current = new google.maps.Polygon({ map, ...RULER_CORE_STYLE });
        }
        rulerRingCasingRef.current?.setPath(path);
        rulerRingRef.current.setPath(path);
      } else {
        dropRulerRing();
      }
      dropRulerCircle();
    }

    // The line itself. A ring already draws its own edges, so the polyline is
    // only what a ring of fewer than three corners has instead — and, on the
    // circle tab, the radius.
    const lineNeeded = shape === "circle" ? path.length >= 2 : !ring || path.length < 3;
    if (lineNeeded && path.length >= 2) {
      if (!rulerCasingRef.current) {
        rulerCasingRef.current = new google.maps.Polyline({ map, ...RULER_CASING_STYLE });
        rulerLineRef.current = new google.maps.Polyline({ map, ...RULER_CORE_STYLE });
      }
      rulerCasingRef.current.setPath(path);
      rulerLineRef.current?.setPath(path);
    } else {
      dropRulerLine();
    }

    // A tick per point, the cursor's included while it is being followed — the
    // dot under the pointer is what says a click would land there.
    const dots = rulerDotsRef.current;
    while (dots.length < path.length) {
      dots.push(new google.maps.Marker({ map, clickable: false, zIndex: 8, icon: rulerDotIcon() }));
    }
    while (dots.length > path.length) dots.pop()?.setMap(null);
    dots.forEach((dot, i) => dot.setPosition(path[i]));
  }

  /** The shape the overlays on the map were last built for, so a tab switch can
   *  be told from a click. */
  const rulerDrawnShapeRef = useRef<RulerShape | null>(null);

  // Redraw when the points change — a click, an undo, a clear, or the tab.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    // A tab switch changes which overlay the points belong in — a ring where
    // there was a line — so the ones they have left go first. A click does not,
    // and tearing the line down to rebuild it every time one landed would be a
    // flicker on the one gesture this has to keep up with.
    if (rulerDrawnShapeRef.current !== rulerShape) {
      clearRulerOverlays();
      rulerDrawnShapeRef.current = rulerShape;
    }
    if (rulerShape) renderRuler();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulerShape, rulerPoints, rulerDone, mapsStatus]);

  /**
   * The measuring session: a click places a point, the cursor trails a rubber
   * band, and right-click / double-click / Enter ends the trace.
   *
   * The same gesture the drawing tools use, deliberately — an analyst who has
   * traced a study area already knows how to measure one. What is different is
   * what it leaves behind: nothing, until Save is pressed.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready" || !rulerShape) return;

    // Measuring is aiming, so the pointer says so, and a double-click has to
    // mean "that's the end of it" rather than "zoom in". Panning is the one
    // thing left to the analyst: the panel's Mouse Navigation box is what
    // decides whether a drag still moves the map out from under the tape.
    //
    // Through gestureHandling rather than `draggable`/`scrollwheel`, which the
    // API treats as superseded once gestureHandling is set — and "none" is the
    // right switch anyway: it takes drag, wheel and touch together, and leaves
    // the zoom buttons working, so there is still a way to change the view
    // without a gesture that could be a measurement.
    map.setOptions({
      disableDoubleClickZoom: true,
      draggableCursor: "crosshair",
      draggingCursor: "crosshair",
      gestureHandling: rulerMouseNav ? "greedy" : "none",
    });

    // The cursor reaches React once a frame. The overlays are drawn straight
    // away, so the line keeps up with the mouse either way.
    const reportCursor = (point: LatLon | null) => {
      rulerCursorRef.current = point;
      renderRuler();
      if (rulerFrameRef.current !== null) return;
      rulerFrameRef.current = window.requestAnimationFrame(() => {
        rulerFrameRef.current = null;
        rulerCursorCbRef.current(rulerCursorRef.current);
      });
    };

    const listeners = [
      map.addListener("click", (event: google.maps.MapMouseEvent) => {
        if (!event.latLng) return;
        rulerPointCbRef.current({ lat: event.latLng.lat(), lon: event.latLng.lng() });
      }),
      map.addListener("mousemove", (event: google.maps.MapMouseEvent) => {
        if (event.latLng) reportCursor({ lat: event.latLng.lat(), lon: event.latLng.lng() });
      }),
      // Off the map, so the rubber band stops rather than freezing wherever it
      // was when the pointer left.
      map.addListener("mouseout", () => reportCursor(null)),
      map.addListener("rightclick", () => rulerFinishRef.current()),
      map.addListener("dblclick", () => rulerFinishRef.current()),
    ];

    const onKey = (event: KeyboardEvent) => {
      // The panel is full of dropdowns and checkboxes; a key pressed in one of
      // them belongs to it, not to the shape on the ground.
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Enter") {
        rulerFinishRef.current();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        if (rulerPointsRef.current.length === 0) return;
        event.preventDefault();
        rulerUndoRef.current();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      listeners.forEach((listener) => listener.remove());
      window.removeEventListener("keydown", onKey);
      if (rulerFrameRef.current !== null) {
        window.cancelAnimationFrame(rulerFrameRef.current);
        rulerFrameRef.current = null;
      }
      rulerCursorRef.current = null;
      map.setOptions({
        disableDoubleClickZoom: false,
        draggableCursor: null,
        draggingCursor: null,
        gestureHandling: "greedy",
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulerShape, rulerMouseNav, mapsStatus]);

  // ── The measured drive ──────────────────────────────────────────────────

  /**
   * Draw the road behind the picked pin's mileage, and keep it drawn.
   *
   * Torn down and rebuilt whenever the line changes rather than reconciled,
   * because the line *is* the reading: a new reading is a new drive, a new
   * pick is another pin's, and there is never more than one up. Rebuilding a
   * pair of polylines and a chip is nothing next to the marker reconciliation
   * the map already does on every edit, and it means nothing here can be left
   * describing a reading that has gone — the cleanup takes everything, timer
   * included.
   *
   * The symbols walk the line by nudging their offset a little every frame,
   * the way Google's own examples animate a symbol along a polyline; the
   * offset wraps at the gap, so the walk is seamless, and the gap is worked
   * out again whenever the zoom changes (see measuredSymbolGap). A stale line
   * does not walk — it fades and holds still, a route from where the pin used
   * to be — and nothing moves for somebody who has asked their system for
   * less motion: the chevrons still say which way, they simply stay put.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready" || !measuredRoute || measuredRoute.points.length < 2) {
      return;
    }
    const path = measuredRoute.points.map((pt) => ({ lat: pt.lat, lng: pt.lon }));
    const fade = measuredRoute.stale ? MEASURED_STALE_OPACITY : 1;
    const symbol = measuredSymbol(measuredRoute.by);
    const coreOpacity =
      measuredRoute.by === "road" ? MEASURED_CORE_STYLE.strokeOpacity : MEASURED_STRAIGHT_CORE_OPACITY;
    let gapPx = measuredSymbolGap(
      measuredRoute.lengthMetres,
      measuredRoute.midpoint.lat,
      map.getZoom() ?? 4,
    );
    let walkedPx = 0;
    const icons = (): google.maps.IconSequence[] => [
      { icon: symbol, offset: `${walkedPx % gapPx}px`, repeat: `${gapPx}px` },
    ];

    measuredCasingRef.current = new google.maps.Polyline({
      map,
      path,
      ...MEASURED_CASING_STYLE,
      strokeOpacity: MEASURED_CASING_STYLE.strokeOpacity * fade,
    });
    measuredLineRef.current = new google.maps.Polyline({
      map,
      path,
      ...MEASURED_CORE_STYLE,
      strokeOpacity: coreOpacity * fade,
      icons: icons(),
    });
    const zoomListener = map.addListener("zoom_changed", () => {
      gapPx = measuredSymbolGap(
        measuredRoute.lengthMetres,
        measuredRoute.midpoint.lat,
        map.getZoom() ?? 4,
      );
      measuredLineRef.current?.set("icons", icons());
    });
    measuredLabelRef.current = new google.maps.Marker({
      map,
      position: { lat: measuredRoute.midpoint.lat, lng: measuredRoute.midpoint.lon },
      clickable: false,
      // No marker to see — the chip is the marker. A zero-size symbol is what
      // leaves the label standing on its own at the line's middle.
      icon: { path: google.maps.SymbolPath.CIRCLE, scale: 0 },
      label: measuredLabel(
        measuredRoute.label,
        measuredRoute.stale,
        labelOnDark(mapTheme, mapView),
      ),
      optimized: false,
      // Over the pins, which the middle of a long drive can land on — it is
      // the number the whole line exists to show.
      zIndex: google.maps.Marker.MAX_ZINDEX - 1,
    });

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!measuredRoute.stale && !reduceMotion) {
      const startedAt = performance.now();
      measuredTimerRef.current = window.setInterval(() => {
        const line = measuredLineRef.current;
        if (!line) return;
        walkedPx = ((performance.now() - startedAt) / 1000) * MEASURED_SYMBOL_SPEED_PX_PER_S;
        line.set("icons", icons());
      }, MEASURED_FRAME_MS);
    }

    return () => {
      zoomListener.remove();
      if (measuredTimerRef.current !== null) {
        window.clearInterval(measuredTimerRef.current);
        measuredTimerRef.current = null;
      }
      measuredCasingRef.current?.setMap(null);
      measuredCasingRef.current = null;
      measuredLineRef.current?.setMap(null);
      measuredLineRef.current = null;
      measuredLabelRef.current?.setMap(null);
      measuredLabelRef.current = null;
    };
  }, [measuredRoute, mapsStatus, mapTheme, mapView]);

  // Tracing an area from inside Street View. The panorama has no click event
  // that carries a coordinate — a photo has no depth — so this listens on the
  // container itself and projects the clicked pixel onto the ground plane (see
  // streetViewGeometry). A press that travels is a look-around rather than a
  // corner, so only a short, still click places one.
  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container || mapsStatus !== "ready" || !streetViewDrawMode) return;
    const panorama = map.getStreetView();

    // Walking and placing a corner are the same gesture — a click on the ground
    // — so navigation is switched off for the duration: the arrows are hidden
    // and clicking the road no longer moves you. Looking around still works,
    // which is all tracing needs.
    panorama.setOptions({
      linksControl: false,
      clickToGo: false,
      disableDoubleClickZoom: true,
    });

    let pressed: { x: number; y: number; at: number } | null = null;

    const onPointerDown = (event: PointerEvent) => {
      pressed = { x: event.clientX, y: event.clientY, at: performance.now() };
    };

    const onPointerUp = (event: PointerEvent) => {
      const start = pressed;
      pressed = null;
      if (!start) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
      if (performance.now() - start.at > 700) return;
      // Google's own chrome shares this container — leave its buttons alone.
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("button, a, [role='button'], .gm-svpc")) return;

      const position = panorama.getPosition();
      if (!position) return;
      const rect = container.getBoundingClientRect();
      const ground = projectToGround({
        position: { lat: position.lat(), lon: position.lng() },
        pov: panorama.getPov(),
        zoom: panorama.getZoom() ?? 1,
        viewport: { width: rect.width, height: rect.height },
        point: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      });

      if (!ground) {
        noticeRef.current("Click where the view meets the ground — a point in the sky has nothing to sit on.");
        return;
      }
      if (ground.distance > MAX_GROUND_DISTANCE_M) {
        noticeRef.current(
          `That lands about ${Math.round(ground.distance)} m out — too near the horizon to place accurately. Click nearer your feet, or walk closer first.`,
        );
        return;
      }
      streetViewPointRef.current({ lat: ground.lat, lon: ground.lon });
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointerup", onPointerUp);
    return () => {
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointerup", onPointerUp);
      panorama.setOptions({
        linksControl: true,
        clickToGo: true,
        disableDoubleClickZoom: false,
      });
    };
  }, [streetViewDrawMode, mapsStatus]);

  // Mirror the Street View draft as numbered markers inside the panorama. A
  // corner rendered back into the imagery is the quickest way to see whether
  // the projection put it where you actually meant.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready") return;
    const panorama = map.getStreetView();
    const dots = streetViewDotsRef.current;

    while (dots.length > streetViewDraft.length) dots.pop()?.setMap(null);
    while (dots.length < streetViewDraft.length) {
      dots.push(
        new google.maps.Marker({
          map: panorama,
          clickable: false,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 9,
            fillColor: "#ffffff",
            fillOpacity: 1,
            strokeColor: POLYGON_STROKE,
            strokeWeight: 3,
          },
        }),
      );
    }
    streetViewDraft.forEach((corner, index) => {
      dots[index].setPosition({ lat: corner.lat, lng: corner.lon });
      dots[index].setLabel({
        text: String(index + 1),
        color: "#0a2522",
        fontSize: "11px",
        fontWeight: "700",
      });
    });
  }, [streetViewDraft, mapsStatus, streetViewOpen]);

  // Show existing areas inside the panorama. Street View renders markers and
  // nothing else — no polygons, no polylines — so an area can only be shown as
  // its corners. That is still enough to see where a boundary already runs
  // while walking the street, and to line a new trace up against it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready") return;
    const panorama = map.getStreetView();
    const dots = polygonDotsRef.current;
    // Only worth rendering while the panorama is actually up.
    const corners = streetViewOpen
      ? polygons.flatMap((polygon) =>
          polygon.ring.map((point, index) => ({
            point,
            title: `${polygon.name} · corner ${index + 1}`,
          })),
        )
      : [];

    while (dots.length > corners.length) dots.pop()?.setMap(null);
    while (dots.length < corners.length) {
      dots.push(
        new google.maps.Marker({
          map: panorama,
          clickable: false,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 7,
            fillColor: POLYGON_FILL,
            fillOpacity: 0.95,
            strokeColor: POLYGON_STROKE,
            strokeWeight: 2,
          },
        }),
      );
    }
    corners.forEach(({ point, title }, index) => {
      dots[index].setPosition({ lat: point.lat, lng: point.lon });
      dots[index].setTitle(title);
    });
  }, [polygons, streetViewOpen, mapsStatus]);

  // Put the geographic centre back where it was when the drawer comes and goes.
  // Only bites while the drawer is floating over the map — docked it shifts by
  // nothing, because the map resized instead of being covered.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || previousPanelOpenRef.current === panelOpen) return;
    const shift = drawerShift();
    if (shift > 0) map.panBy(panelOpen ? shift : -shift, 0);
    previousPanelOpenRef.current = panelOpen;
  }, [panelOpen, mapsStatus]);

  // Keep the map and location editor visually connected. Only the hovered
  // marker animates, which keeps the effect clear even with a large pin set.
  useEffect(() => {
    applyMarkerStacking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoveredPinId, selectedPinId, pins, mapsStatus]);

  /**
   * Pan and zoom to street level with an eased camera move instead of a jump,
   * then pulse where it landed. What focusing a pin does, and what picking a
   * search result does (DEV-379). A flight already under way is called off
   * for the new one. Returns what calls this one off in turn.
   */
  function flyTo(position: google.maps.LatLng | google.maps.LatLngLiteral): (() => void) | undefined {
    const map = mapRef.current;
    if (!map) return;

    if (focusAnimationRef.current !== null) {
      window.cancelAnimationFrame(focusAnimationRef.current);
    }

    const startZoom = map.getZoom() ?? PIN_FOCUS_ZOOM;
    const zoomDistance = PIN_FOCUS_ZOOM - startZoom;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (pulseAnimationRef.current !== null) window.cancelAnimationFrame(pulseAnimationRef.current);
    if (pulseDelayRef.current !== null) window.clearTimeout(pulseDelayRef.current);
    pulseCircleRef.current?.setMap(null);
    pulseCircleRef.current = null;

    const shift = panelOpen ? drawerShift() : 0;
    if (reduceMotion) map.setCenter(position);
    else map.panTo(position);

    const showArrivalPulse = () => {
      if (reduceMotion) return;
      const circle = new google.maps.Circle({
        map,
        center: position,
        radius: 8,
        clickable: false,
        strokeColor: "#f2c56f",
        strokeOpacity: 0.9,
        strokeWeight: 3,
        fillColor: "#e7ad4a",
        fillOpacity: 0.2,
        zIndex: google.maps.Marker.MAX_ZINDEX - 1,
      });
      pulseCircleRef.current = circle;
      const pulseStartedAt = performance.now();
      const animatePulse = (now: number) => {
        const progress = Math.min((now - pulseStartedAt) / 720, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        circle.setOptions({
          radius: 8 + 52 * eased,
          strokeOpacity: 0.9 * (1 - progress),
          fillOpacity: 0.2 * (1 - progress),
        });
        if (progress < 1) {
          pulseAnimationRef.current = window.requestAnimationFrame(animatePulse);
        } else {
          circle.setMap(null);
          pulseCircleRef.current = null;
          pulseAnimationRef.current = null;
        }
      };
      pulseAnimationRef.current = window.requestAnimationFrame(animatePulse);
    };

    // Docked, there is no sideways nudge to wait on and the pulse follows the
    // camera straight in. Floating, the pin still has to be walked out from
    // behind the drawer first, and the pulse waits for it to land.
    const completeFocus = () => {
      if (shift > 0) {
        map.panBy(shift, 0);
        pulseDelayRef.current = window.setTimeout(() => {
          pulseDelayRef.current = null;
          showArrivalPulse();
        }, reduceMotion ? 0 : 280);
      } else {
        showArrivalPulse();
      }
    };

    if (reduceMotion || Math.abs(zoomDistance) < 0.01) {
      map.setZoom(PIN_FOCUS_ZOOM);
      completeFocus();
      return;
    }

    const duration = Math.min(900, Math.max(520, Math.abs(zoomDistance) * 150));
    const startedAt = performance.now();
    let lastPaint = 0;

    const animateZoom = (now: number) => {
      const progress = Math.min((now - startedAt) / duration, 1);

      // About 30 camera updates per second keeps tile work light while the
      // browser still interpolates the movement smoothly.
      if (now - lastPaint >= 32 || progress === 1) {
        map.setZoom(startZoom + zoomDistance * easeInOutCubic(progress));
        lastPaint = now;
      }

      if (progress < 1) {
        focusAnimationRef.current = window.requestAnimationFrame(animateZoom);
      } else {
        map.setZoom(PIN_FOCUS_ZOOM);
        focusAnimationRef.current = null;
        completeFocus();
      }
    };

    focusAnimationRef.current = window.requestAnimationFrame(animateZoom);

    return () => {
      if (focusAnimationRef.current !== null) {
        window.cancelAnimationFrame(focusAnimationRef.current);
        focusAnimationRef.current = null;
      }
      if (pulseDelayRef.current !== null) {
        window.clearTimeout(pulseDelayRef.current);
        pulseDelayRef.current = null;
      }
    };
  }

  // Repeated clicks on the same card are supported through focusPinSignal.
  useEffect(() => {
    if (!focusPinId || focusPinSignal === 0) return;
    // Cameras and route dots are looked up here as well as pins: a click on a
    // camera's card, or on one end of a route card, deserves the same
    // pan-and-pulse a pin's does, and marker ids are unique across all three,
    // so the id alone says which map object is meant.
    const position = (
      markersRef.current.get(focusPinId) ??
      cameraMarkersRef.current.get(focusPinId) ??
      iconMarkersRef.current.get(focusPinId) ??
      routeDotsRef.current.get(focusPinId)
    )?.getPosition();
    if (!position) return;
    // A pin picked in Places opens the drawer in the same click; the flight
    // waits for the slide to end rather than being snapped back by it.
    return framing.whenSettled(() => flyTo(position));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPinId, focusPinSignal]);

  // ── The search result ───────────────────────────────────────────────────

  /**
   * Mark the picked search result (DEV-379), and keep it marked until App
   * lets go of it — a new pick, something added to the map, the search box's
   * ×. Rebuilt rather than reconciled: there is only ever one, and a theme
   * change only has to re-colour its name.
   *
   * Not clickable, so it takes no pointer from the map: a click on it in a
   * placing mode lands on the ground under it, which is how a pin is put
   * where the result was. Held by this effect alone, not in any of the refs
   * above, so it never joins the pins, the framing, the visibility pass or the
   * selection — nothing outside this effect knows it is there.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapsStatus !== "ready" || !searchResult) return;
    const marker = new google.maps.Marker({
      map,
      position: { lat: searchResult.lat, lng: searchResult.lon },
      icon: searchMarkerIcon(),
      label: searchMarkerLabel(searchResult.name, labelOnDark(mapTheme, mapView)),
      title: `Search result: ${searchResult.name}`,
      clickable: false,
      draggable: false,
      optimized: false,
      // Over the pins, which a looked-up address can land on — the result is
      // what was asked for. The picked and hovered pins still rise above it.
      zIndex: google.maps.Marker.MAX_ZINDEX - 1,
    });
    return () => marker.setMap(null);
  }, [searchResult, mapsStatus, mapTheme, mapView]);

  // And fly to it, once per pick: a new result is a new object, so picking the
  // same place again goes there again, while a theme change, which redraws
  // the marker above, leaves the camera where the analyst has since put it.
  useEffect(() => {
    if (!searchResult) return;
    flyTo({ lat: searchResult.lat, lng: searchResult.lon });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchResult]);

  useEffect(() => () => {
    if (focusAnimationRef.current !== null) window.cancelAnimationFrame(focusAnimationRef.current);
    if (pulseAnimationRef.current !== null) window.cancelAnimationFrame(pulseAnimationRef.current);
    if (pulseDelayRef.current !== null) window.clearTimeout(pulseDelayRef.current);
    pulseCircleRef.current?.setMap(null);
    polygonOverlaysRef.current.forEach((overlay) => {
      google.maps.event.clearInstanceListeners(overlay);
      overlay.setMap(null);
    });
    pathOverlaysRef.current.forEach((overlay) => {
      google.maps.event.clearInstanceListeners(overlay);
      overlay.setMap(null);
    });
    cameraMarkersRef.current.forEach((marker) => {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    });
    iconMarkersRef.current.forEach((marker) => {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    });
    routeLinesRef.current.forEach((line) => line.setMap(null));
    routeDotsRef.current.forEach((dot) => {
      google.maps.event.clearInstanceListeners(dot);
      dot.setMap(null);
    });
    // Listeners and all — see the cache's dispose, where referenceOverlaysRef
    // is made.
    referenceOverlaysRef.current.clear();
    draftLineRef.current?.setMap(null);
    draftDotsRef.current.forEach((dot) => dot.setMap(null));
    clearRulerOverlays();
    if (rulerFrameRef.current !== null) window.cancelAnimationFrame(rulerFrameRef.current);
    streetViewDotsRef.current.forEach((dot) => dot.setMap(null));
    polygonDotsRef.current.forEach((dot) => dot.setMap(null));
    if (markerRevealAnimationRef.current !== null) {
      window.cancelAnimationFrame(markerRevealAnimationRef.current);
    }
  }, []);

  return (
    <div className="map-canvas">
      <div ref={containerRef} className="map-container" />

      {mapsStatus === "loading" && (
        <div className="map-overlay">
          <div className="map-overlay-card">
            <IconSpinner size={20} />
            <span>Loading Google Maps…</span>
          </div>
        </div>
      )}

      {mapsStatus === "error" && (
        <div className="map-overlay">
          <div className="map-overlay-card map-overlay-error">
            <IconAlert size={20} />
            <strong>Map unavailable</strong>
            <span>{mapsError}</span>
            <span className="hint">
              You can still upload a KMZ/KML and generate the output — only
              search, geocoding and the visual map need Google Maps.
            </span>
          </div>
        </div>
      )}

      {mapsStatus === "ready" && pins.length === 0 && !streetViewOpen && (
        <div className="map-empty-state" aria-live="polite">
          <IconPin size={13} />
          <span>No pins yet</span>
        </div>
      )}
    </div>
  );
}
