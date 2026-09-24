/**
 * A miniature national pricing map, as GET /api/reference-layer serves it, with
 * the shape and the quirks of the real file (DEV-369):
 *
 * - the <Document> Google Earth's "Save Place As" writes, named after the
 *   .kmz, holding one folder named like it, holding the groups;
 * - the groups in the file's own order — offices first, then the regions;
 * - a region's boundaries and its pricing tiers as sibling folders;
 * - a tier's polygon and the outline drawn round it, under one name;
 * - two sibling folders both called "Northeast Private Tier Map";
 * - a city drawn as a MultiGeometry of two polygons — one placemark.
 *
 * Features arrive in document order, each with its folder path, its folders'
 * own numbers and its placemark's, which is what the backend's walk writes.
 */
import type { ReferenceFeature, ReferenceLayer, ReferenceStyle } from "../src/types";

type Folder = [name: string, id: number];

const DOCUMENT: Folder = ["National Pricing Map (UPDATED) 8.19.2026.kmz", 0];
const WRAPPER: Folder = ["National Pricing Map (UPDATED) 8.19.2026", 1];
const OFFICES: Folder = ["Local Office Address", 2];
const SOUTHEAST: Folder = ["SOUTHEAST", 3];
const SE_BOUNDARIES: Folder = ["Southeast Region Boundaries", 4];
const SE_TIERS: Folder = ["Southeast Pricing Tiers", 5];
const KNOXVILLE: Folder = ["SOUTHEAST - Tennessee (Knoxville)", 6];
const NORTHEAST: Folder = ["NORTHEAST", 7];
const PRIVATE_A: Folder = ["Northeast Private Tier Map", 8];
const PRIVATE_B: Folder = ["Northeast Private Tier Map", 9];
const SOCAL: Folder = ["SOCAL", 10];

const TIER_STYLE: ReferenceStyle = {
  strokeColor: "#ff0000",
  strokeOpacity: 1,
  strokeWeight: 2,
  fillColor: "#ffaa00",
  fillOpacity: 0.3,
};
const PADDLE: ReferenceStyle = {
  icon: "https://maps.google.com/mapfiles/kml/paddle/red-circle.png",
};

/** Where a feature sits: its folders' names and their numbers, in step. */
const under = (...folders: Folder[]) => ({
  folder: folders.map(([name]) => name),
  folderIds: folders.map(([, id]) => id),
});

const HOME = [DOCUMENT, WRAPPER] as const;

const point = (
  name: string,
  placemark: number,
  at: [number, number],
  folders: Folder[],
): ReferenceFeature => ({ kind: "point", at, name, placemark, style: PADDLE, ...under(...folders) });

const square = (lon: number, lat: number, size = 0.1): [number, number][] => [
  [lon, lat],
  [lon + size, lat],
  [lon + size, lat + size],
  [lon, lat + size],
];

export const PRICING_FEATURES: ReferenceFeature[] = [
  // 0 — Local Office Address
  point("Knoxville, TN", 0, [-83.93, 35.97], [...HOME, OFFICES]),
  // 1, 2 — SOUTHEAST / Southeast Region Boundaries
  {
    kind: "polygon",
    name: "Atlanta, GA Region - 18",
    placemark: 1,
    rings: [square(-84.5, 33.6)],
    style: TIER_STYLE,
    ...under(...HOME, SOUTHEAST, SE_BOUNDARIES),
  },
  point("Atlanta, GA - 18", 2, [-84.39, 33.75], [...HOME, SOUTHEAST, SE_BOUNDARIES]),
  // 3, 4, 5 — SOUTHEAST / Southeast Pricing Tiers / SOUTHEAST - Tennessee (Knoxville)
  point("19-SOUTHEAST - Tennessee (Knoxville)", 3, [-83.92, 35.96], [
    ...HOME,
    SOUTHEAST,
    SE_TIERS,
    KNOXVILLE,
  ]),
  {
    kind: "line",
    name: "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
    placemark: 4,
    path: square(-84.2, 35.7, 0.5),
    style: { strokeColor: "#ffffff", strokeOpacity: 1, strokeWeight: 3 },
    ...under(...HOME, SOUTHEAST, SE_TIERS, KNOXVILLE),
  },
  {
    kind: "polygon",
    name: "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
    placemark: 5,
    rings: [square(-84.2, 35.7, 0.5)],
    style: TIER_STYLE,
    ...under(...HOME, SOUTHEAST, SE_TIERS, KNOXVILLE),
  },
  // 6 — NORTHEAST / the first "Northeast Private Tier Map"
  point("Northeast - Sterling, VA", 6, [-77.43, 39.01], [...HOME, NORTHEAST, PRIVATE_A]),
  // 7 — NORTHEAST / the second, of the same name
  point("32-Northeast - Harrisonburg, PA", 7, [-76.88, 40.27], [...HOME, NORTHEAST, PRIVATE_B]),
  // 8, 9 — SOCAL: Adelanto, one placemark drawn as two polygons
  {
    kind: "polygon",
    name: "Adelanto",
    placemark: 8,
    rings: [square(-117.5, 34.5)],
    style: TIER_STYLE,
    ...under(...HOME, SOCAL),
  },
  {
    kind: "polygon",
    name: "Adelanto",
    placemark: 8,
    rings: [square(-117.3, 34.5, 0.05)],
    style: TIER_STYLE,
    ...under(...HOME, SOCAL),
  },
  // 10 — SOCAL
  point("SoCal - LA Homebase", 9, [-118.24, 34.05], [...HOME, SOCAL]),
];

export const PRICING_LAYER: ReferenceLayer = {
  name: DOCUMENT[0],
  fileName: "National Pricing Map (UPDATED) 8.19.2026.kmz",
  updatedAt: 1_787_000_000,
  features: PRICING_FEATURES,
};

/** The groups directly under Pricing Map, in the file's order. */
export const PRICING_GROUPS = ["Local Office Address", "SOUTHEAST", "NORTHEAST", "SOCAL"];

/** Feature indexes by what they are, for reading what the map was handed. */
export const FEATURES = {
  knoxvilleOffice: 0,
  atlantaRegion: 1,
  atlantaPoint: 2,
  knoxvilleHub: 3,
  knoxvilleTier1Outline: 4,
  knoxvilleTier1: 5,
  sterling: 6,
  harrisonburg: 7,
  adelanto: [8, 9],
  laHomebase: 10,
} as const;
