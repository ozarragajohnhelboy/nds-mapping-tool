/**
 * The ruler's arithmetic — what a traced shape measures, and the units it is
 * read in.
 *
 * Kept out of the map and out of the panel on purpose. The Maps API ships a
 * geometry library that would answer most of this, but it is not loaded here
 * (see maps.ts, which asks for `places` only), and pulling it in would put the
 * one part of this feature that is pure arithmetic behind a script that has to
 * download before anything can be tested. So the sphere is done by hand: a
 * handful of standard formulas, no globals, no network — which is also what
 * lets the whole of it be covered by ruler.test.ts.
 *
 * Everything internal is metres and square metres. Units are applied at the
 * edge, once, when a reading is printed — the same way the app already keeps
 * miles out of its stored data.
 */

import type { LatLon } from "./types";

/** IUGG mean Earth radius, the same figure the Maps geometry library uses. */
export const EARTH_RADIUS_M = 6_371_008.8;

const toRad = Math.PI / 180;
const toDeg = 180 / Math.PI;

/**
 * What the ruler is being asked to measure — Google Earth Pro's six tabs.
 *
 * The three-dimensional pair is the one place this is an adaptation rather than
 * a copy. Earth measures 3D *buildings*, which it has because it renders them;
 * a 2D basemap has no building to click the roof of. What it does have under it
 * is terrain, and elevation is a real third dimension — so those two tabs
 * measure a line or a ring that follows the ground instead of cutting through
 * it, which is the same question ("how far is it really?") asked of the only
 * height the map actually knows.
 */
export type RulerShape = "line" | "path" | "polygon" | "circle" | "path3d" | "polygon3d";

export interface RulerShapeInfo {
  id: RulerShape;
  /** The tab's label. */
  label: string;
  /** The line under the tabs, saying what this tab measures. */
  description: string;
  /**
   * How many points the gesture takes before it is finished, or 0 for a trace
   * that runs until it is told to stop. A line is two points and a circle is a
   * centre and an edge; the rest are as long as the analyst wants.
   */
  points: number;
  /** Whether the reading depends on ground elevation being available. */
  needsElevation: boolean;
}

/**
 * The tabs, in Earth Pro's own order. The labels are Earth's; the descriptions
 * are ours wherever ours does something different, because a line promising the
 * height of a building this map cannot see would be worse than no line at all.
 */
export const RULER_SHAPES: RulerShapeInfo[] = [
  {
    id: "line",
    label: "Line",
    description: "Measure the distance between two points on the ground",
    points: 2,
    needsElevation: false,
  },
  {
    id: "path",
    label: "Path",
    description: "Measure the distance between multiple points on the ground",
    points: 0,
    needsElevation: false,
  },
  {
    id: "polygon",
    label: "Polygon",
    description: "Measure the distance or area of a geometric shape on the ground",
    points: 0,
    needsElevation: false,
  },
  {
    id: "circle",
    label: "Circle",
    description: "Measure the circumference or area of a circle on the ground",
    points: 2,
    needsElevation: false,
  },
  {
    id: "path3d",
    label: "3D path",
    description: "Measure a line that climbs — length follows the terrain it crosses",
    points: 0,
    needsElevation: true,
  },
  {
    id: "polygon3d",
    label: "3D polygon",
    description: "Measure a shape that climbs — perimeter follows the terrain it crosses",
    points: 0,
    needsElevation: true,
  },
];

export const rulerShapeInfo = (shape: RulerShape): RulerShapeInfo =>
  RULER_SHAPES.find((entry) => entry.id === shape) ?? RULER_SHAPES[0];

/** Whether the traced shape closes into a ring — perimeter rather than length. */
export const isClosedShape = (shape: RulerShape): boolean =>
  shape === "polygon" || shape === "polygon3d" || shape === "circle";

// ── Units ───────────────────────────────────────────────────────────────

export interface LengthUnit {
  id: string;
  /** What the dropdown reads — Earth Pro's own wording. */
  label: string;
  /** Metres in one of them. */
  metres: number;
}

/**
 * The length units, longest-serving first. Miles leads because this is a US
 * pricing tool and every distance it already stores is in miles — see
 * pricingDistance.ts — so the ruler opens reading the same unit as the rest of
 * the app rather than making an analyst change it every session.
 */
export const LENGTH_UNITS: LengthUnit[] = [
  { id: "miles", label: "Miles", metres: 1609.344 },
  { id: "feet", label: "Feet", metres: 0.3048 },
  { id: "yards", label: "Yards", metres: 0.9144 },
  { id: "meters", label: "Meters", metres: 1 },
  { id: "kilometers", label: "Kilometers", metres: 1000 },
  { id: "nautical", label: "Nautical Miles", metres: 1852 },
];

export const DEFAULT_LENGTH_UNIT = "miles";

export interface AreaUnit {
  id: string;
  label: string;
  /** Square metres in one of them. */
  squareMetres: number;
}

export const AREA_UNITS: AreaUnit[] = [
  { id: "sqmiles", label: "Square Miles", squareMetres: 2_589_988.110336 },
  { id: "acres", label: "Acres", squareMetres: 4046.8564224 },
  { id: "sqfeet", label: "Square Feet", squareMetres: 0.09290304 },
  { id: "sqyards", label: "Square Yards", squareMetres: 0.83612736 },
  { id: "sqmeters", label: "Square Meters", squareMetres: 1 },
  { id: "sqkilometers", label: "Square Kilometers", squareMetres: 1_000_000 },
  { id: "hectares", label: "Hectares", squareMetres: 10_000 },
];

export const DEFAULT_AREA_UNIT = "sqmiles";

const lengthUnit = (id: string): LengthUnit =>
  LENGTH_UNITS.find((unit) => unit.id === id) ?? LENGTH_UNITS[0];

const areaUnit = (id: string): AreaUnit =>
  AREA_UNITS.find((unit) => unit.id === id) ?? AREA_UNITS[0];

/** Metres read in the named unit. An unknown id falls back to the default
 *  rather than throwing — a stale setting must not empty the panel. */
export const convertLength = (metres: number, unitId: string): number =>
  metres / lengthUnit(unitId).metres;

export const convertArea = (squareMetres: number, unitId: string): number =>
  squareMetres / areaUnit(unitId).squareMetres;

export const lengthUnitLabel = (unitId: string): string => lengthUnit(unitId).label;
export const areaUnitLabel = (unitId: string): string => areaUnit(unitId).label;

/**
 * A reading, printed.
 *
 * Earth Pro prints two decimals whatever the number is, which turns a thirty
 * foot line read in miles into "0.00" — a reading that says nothing, on the tab
 * whose whole job is to say something. Two decimals is kept for everything a
 * person would call a number, and anything under one borrows the digits it
 * needs to keep three significant figures. Thousands separators throughout,
 * because a perimeter in feet runs to five digits before it runs to two.
 */
export function formatMeasure(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  const decimals =
    magnitude === 0 || magnitude >= 1
      ? 2
      : Math.min(8, 3 + Math.floor(-Math.log10(magnitude)));
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// ── Spherical geometry ──────────────────────────────────────────────────

/** A longitude difference brought into (-180, 180], so a shape straddling the
 *  antimeridian measures the short way round rather than most of the planet. */
function wrapDegrees(delta: number): number {
  return ((((delta + 180) % 360) + 360) % 360) - 180;
}

/** Great-circle distance in metres (haversine). */
export function distanceMetres(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = wrapDegrees(b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Initial bearing from `a` to `b`, in degrees clockwise from north and brought
 * into [0, 360) — the compass reading Earth Pro's Line tab prints. Due north is
 * 0 rather than 360, which is what a heading of zero means everywhere else in
 * this app (see the Street View projection).
 */
export function headingDegrees(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const dLon = wrapDegrees(b.lon - a.lon) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * toDeg + 360) % 360;
}

/** Length of an open line through the points, in metres. */
export function lengthMetres(points: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distanceMetres(points[i - 1], points[i]);
  return total;
}

/** Length of the same line closed back on itself — a ring's perimeter. */
export function perimeterMetres(ring: readonly LatLon[]): number {
  if (ring.length < 3) return lengthMetres(ring);
  return lengthMetres(ring) + distanceMetres(ring[ring.length - 1], ring[0]);
}

/**
 * Area enclosed by a ring, in square metres, by spherical excess — the same
 * formula the Maps geometry library computes `computeArea` with, so a shape
 * measured here and the same shape measured in Earth agree.
 *
 * Unsigned: an analyst tracing a boundary clockwise and one tracing it
 * anticlockwise have drawn the same field.
 */
export function areaSquareMetres(ring: readonly LatLon[]): number {
  if (ring.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dLon = wrapDegrees(b.lon - a.lon) * toRad;
    total += dLon * (2 + Math.sin(a.lat * toRad) + Math.sin(b.lat * toRad));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/** The point `metres` away from `from` on the given compass bearing. */
export function offsetPoint(from: LatLon, headingDeg: number, metres: number): LatLon {
  const angular = metres / EARTH_RADIUS_M;
  const bearing = headingDeg * toRad;
  const lat1 = from.lat * toRad;
  const lon1 = from.lon * toRad;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { lat: lat2 * toDeg, lon: wrapDegrees(lon2 * toDeg) };
}

/**
 * A circle as a ring of points, for the one thing a circle cannot be kept as:
 * saving it. The map draws a real circle overlay; the app stores areas as
 * rings, so the ring is only built when a measured circle is being kept.
 */
export function circleRing(centre: LatLon, radiusM: number, steps = 72): LatLon[] {
  if (radiusM <= 0) return [];
  return Array.from({ length: steps }, (_, i) => offsetPoint(centre, (i / steps) * 360, radiusM));
}

// ── Terrain ─────────────────────────────────────────────────────────────

/** One elevation sample: where it was taken, and how high the ground is there. */
export interface ElevationSample {
  point: LatLon;
  metres: number;
}

/**
 * The length of a line that follows the ground rather than cutting through it.
 *
 * Each step between two samples is the hypotenuse of the ground it covers and
 * the height it climbs, which is what makes a mile of switchbacks longer than a
 * mile of prairie. Needs the samples close enough together that the ground
 * between two of them is near enough a straight ramp — see RULER_ELEVATION_SAMPLES.
 */
export function slopeLengthMetres(samples: readonly ElevationSample[]): number {
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    const flat = distanceMetres(samples[i - 1].point, samples[i].point);
    const climb = samples[i].metres - samples[i - 1].metres;
    total += Math.hypot(flat, climb);
  }
  return total;
}

export interface ElevationProfile {
  /** Lowest and highest ground along the line, in metres. */
  low: number;
  high: number;
  /** Everything climbed, and everything descended, in metres. */
  gain: number;
  loss: number;
}

/** What the ground did along the line, or null when there is no line yet. */
export function elevationProfile(
  samples: readonly ElevationSample[],
): ElevationProfile | null {
  if (samples.length === 0) return null;
  let low = samples[0].metres;
  let high = samples[0].metres;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < samples.length; i++) {
    const step = samples[i].metres - samples[i - 1].metres;
    if (step > 0) gain += step;
    else loss -= step;
    low = Math.min(low, samples[i].metres);
    high = Math.max(high, samples[i].metres);
  }
  return { low, high, gain, loss };
}

/**
 * How many points along a traced line the elevation service is asked about.
 *
 * The service charges by the request, not by the sample, and 256 is close to
 * what it will return for one path — enough that a mile of road is read every
 * twenty feet or so, which is finer than the terrain model itself.
 */
export const RULER_ELEVATION_SAMPLES = 256;

// ── Readings ────────────────────────────────────────────────────────────

/** Which dropdown a reading is converted by, and so which row carries one. */
export type ReadingKind = "length" | "area" | "degrees";

export interface RulerReading {
  /** The row's label — Earth Pro's own wording, tab for tab. */
  label: string;
  /** Metres, square metres or degrees. Null while the shape is too small to
   *  have one, which is what puts an em-dash on screen instead of a false 0. */
  value: number | null;
  kind: ReadingKind;
}

/**
 * The points a reading is actually taken over: what has been clicked, plus the
 * cursor while the gesture is still open.
 *
 * The rubber-band point is why the readings move as the mouse does, which is
 * most of what makes a ruler feel like a ruler rather than a form. A finished
 * shape (its last point placed, or the trace ended) ignores the cursor, so the
 * numbers hold still to be read and written down.
 */
export function rulerVertices(
  shape: RulerShape,
  points: readonly LatLon[],
  cursor: LatLon | null,
): LatLon[] {
  const limit = rulerShapeInfo(shape).points;
  const room = limit === 0 || points.length < limit;
  return cursor && room ? [...points, cursor] : [...points];
}

/**
 * What the tab shows, in the order Earth Pro shows it.
 *
 * `groundMetres` is the terrain-following length of the same line, which only
 * arrives once the elevation service has answered — null until then, and null
 * for good if that service is not available to this key. Every tab that can
 * answer without it does.
 */
export function rulerReadings(
  shape: RulerShape,
  vertices: readonly LatLon[],
  groundMetres: number | null,
): RulerReading[] {
  switch (shape) {
    case "line": {
      const enough = vertices.length >= 2;
      return [
        { label: "Map Length", value: enough ? lengthMetres(vertices) : null, kind: "length" },
        { label: "Ground Length", value: enough ? groundMetres : null, kind: "length" },
        {
          label: "Heading",
          value: enough ? headingDegrees(vertices[0], vertices[1]) : null,
          kind: "degrees",
        },
      ];
    }
    case "path":
      return [
        {
          label: "Length",
          value: vertices.length >= 2 ? lengthMetres(vertices) : null,
          kind: "length",
        },
      ];
    case "path3d":
      return [{ label: "Length", value: vertices.length >= 2 ? groundMetres : null, kind: "length" }];
    case "polygon":
      return [
        {
          label: "Perimeter",
          value: vertices.length >= 3 ? perimeterMetres(vertices) : null,
          kind: "length",
        },
        {
          label: "Area",
          value: vertices.length >= 3 ? areaSquareMetres(vertices) : null,
          kind: "area",
        },
      ];
    case "polygon3d":
      return [
        { label: "Perimeter", value: vertices.length >= 3 ? groundMetres : null, kind: "length" },
        {
          label: "Area",
          value: vertices.length >= 3 ? areaSquareMetres(vertices) : null,
          kind: "area",
        },
      ];
    case "circle": {
      const radius = vertices.length >= 2 ? distanceMetres(vertices[0], vertices[1]) : null;
      return [
        { label: "Radius", value: radius, kind: "length" },
        { label: "Area", value: radius === null ? null : Math.PI * radius * radius, kind: "area" },
        {
          label: "Circumference",
          value: radius === null ? null : 2 * Math.PI * radius,
          kind: "length",
        },
      ];
    }
  }
}

/**
 * The points a gesture meant, with the ones a double-click added stripped.
 *
 * A double-click reaches the map as two clicks and then a `dblclick`, so
 * finishing a trace that way drops one or two points on the spot the trace is
 * being ended at. They are the gesture, not the shape, and a line that ends in
 * a zero-length segment measures the same but reads as a mistake.
 *
 * A tenth of a millimetre apart counts as the same place, which is finer than
 * any click on any zoom level this map reaches.
 */
export function withoutTrailingDuplicates(points: readonly LatLon[]): LatLon[] {
  const same = (a: LatLon, b: LatLon) =>
    Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
  const kept = [...points];
  while (kept.length >= 2 && same(kept[kept.length - 1], kept[kept.length - 2])) kept.pop();
  return kept;
}

/**
 * Whether the shape as traced so far is worth keeping — what greys out Save.
 *
 * The same thresholds the drawing tools already hold themselves to: two points
 * for a line, three for a ring. A circle needs its edge, without which it is a
 * click on the map rather than a circle.
 */
export function canSaveRuler(shape: RulerShape, points: readonly LatLon[]): boolean {
  if (shape === "circle") return points.length >= 2;
  return isClosedShape(shape) ? points.length >= 3 : points.length >= 2;
}
