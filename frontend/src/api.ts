import { authFetch } from "./auth";
import type {
  AppConfig,
  CsvRow,
  CurrentUser,
  ExportRequest,
  ImportMetadata,
  MyPlaces,
  MyPlacesDocument,
  ReferenceLayer,
  RoutePair,
  ServerCamera,
  ServerIcon,
  ServerPath,
  ServerPin,
  ServerPolygon,
} from "./types";

async function fail(response: Response): Promise<never> {
  let detail = `${response.status} ${response.statusText}`;
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") detail = body.detail;
  } catch {
    /* non-JSON error body — keep the status text */
  }
  throw new Error(detail);
}

export async function fetchConfig(): Promise<AppConfig> {
  const response = await authFetch("/api/config");
  if (!response.ok) await fail(response);
  return response.json();
}

/**
 * The national pricing map, as geometry to draw behind the user's pins.
 *
 * null means the folder holds no file — the toggle then says the layer is
 * unavailable rather than reporting a failure, which is the honest reading of
 * "nobody has put a pricing map in national_pricing_map/ yet".
 *
 * A few hundred KB over the wire, so callers fetch it once, lazily, the first
 * time somebody turns the layer on.
 */
export async function fetchReferenceLayer(): Promise<ReferenceLayer | null> {
  const response = await authFetch("/api/reference-layer");
  if (response.status === 204) return null;
  if (!response.ok) await fail(response);
  return response.json();
}

export async function parseFile(file: File): Promise<{
  pins: ServerPin[];
  polygons: ServerPolygon[];
  paths: ServerPath[];
  cameras: ServerCamera[];
  icons: ServerIcon[];
  fileName: string;
  skipped: number;
}> {
  const form = new FormData();
  form.append("file", file);
  const response = await authFetch("/api/parse", { method: "POST", body: form });
  if (!response.ok) await fail(response);
  return response.json();
}

/**
 * A location list, as the rows to drop pins on — and, for a file in the
 * standard import template, its header block (null or absent otherwise).
 */
export async function parseCsvFile(
  file: File,
): Promise<{ rows: CsvRow[]; metadata?: ImportMetadata | null }> {
  const form = new FormData();
  form.append("file", file);
  const response = await authFetch("/api/parse-csv", { method: "POST", body: form });
  if (!response.ok) await fail(response);
  return response.json();
}

/**
 * A route list — one row per route — as the beginning/ending pairs to drive;
 * and, for a file in the standard import template, its header block (null or
 * absent otherwise), as parseCsvFile gives it.
 */
export async function parseRouteFile(
  file: File,
): Promise<{ pairs: RoutePair[]; metadata?: ImportMetadata | null }> {
  const form = new FormData();
  form.append("file", file);
  const response = await authFetch("/api/parse-route-file", { method: "POST", body: form });
  if (!response.ok) await fail(response);
  return response.json();
}

/**
 * Build the export and hand back the file as a blob.
 *
 * The request is the Places tree, or the part of it being exported: every
 * item says which node it is filed in and whether its row is ticked, and
 * `nodes` are the folders and files those keys name. The file comes back
 * arranged as the panel shows it — see arrangement.ts. `format` says whether
 * that file is the zipped KMZ, the plain KML inside it, or the CSV table of its
 * pins in that same order (DEV-366).
 */
export async function generateKmz(request: ExportRequest): Promise<Blob> {
  const { pins, polygons, paths, cameras, icons, nodes, studyFolders, region, fileName, format } =
    request;
  // The client-side ids are presentation-only — send just what the backend
  // needs: the geometry, where each thing is filed and whether it is showing,
  // plus the folder each uploaded shape has to be put back into.
  //
  // A study area's link to its pin goes with it. Unlike the other client-side
  // ids this one is not presentation: it is how the backend pairs the square
  // with its pin and writes it directly after that pin, wherever the analyst
  // has since dragged the pin or resized the square (see studyArea.ts and
  // kmz_builder._attach_polygons). Dropped here, the square would arrive
  // unlinked and the export would fall back to pairing it with whichever pin
  // happens to sit inside it — which is a different pin as soon as one has
  // been moved.
  //
  // So does an area's color: it is which style the placemark is written in —
  // teal for an area made under a DWY pin — and the export only writes it.
  const wirePolygons = polygons.map(({ name, ring, pinId, color, container, visible, placed, manualPlacement, manualParentPinId }) => ({
    name,
    ring,
    container,
    visible,
    placed: placed === true,
    ...(pinId ? { pinId } : {}),
    ...(color ? { color } : {}),
    ...(manualPlacement ? { manualPlacement: true } : {}),
    ...(manualParentPinId ? { manualParentPinId } : {}),
  }));
  // A path's colour goes with it: it is which LineStyle the placemark points at,
  // not a way of drawing it here.
  const wirePaths = paths.map(({ name, points, color, sourceFolder, container, visible, placed, manualPlacement, manualParentPinId }) => ({
    name,
    points,
    color,
    sourceFolder,
    container,
    visible,
    placed: placed === true,
    ...(manualPlacement ? { manualPlacement: true } : {}),
    ...(manualParentPinId ? { manualParentPinId } : {}),
  }));
  const wireCameras = cameras.map(({ name, lat, lon, sourceFolder, container, visible, placed, manualPlacement, manualParentPinId }) => ({
    name,
    lat,
    lon,
    sourceFolder,
    container,
    visible,
    placed: placed === true,
    ...(manualPlacement ? { manualPlacement: true } : {}),
    ...(manualParentPinId ? { manualParentPinId } : {}),
  }));
  // An icon's shape and colour both go with it: together they are which
  // IconStyle the exported placemark points at.
  const wireIcons = icons.map(({ name, lat, lon, shape, color, sourceFolder, container, visible, manualPlacement, manualParentPinId }) => ({
    name,
    lat,
    lon,
    shape,
    color,
    ...(manualPlacement ? { manualPlacement: true } : {}),
    ...(manualParentPinId ? { manualParentPinId } : {}),
    sourceFolder,
    container,
    visible,
  }));
  // A measurement is a note an analyst took, not part of the map, and the
  // backend has never had a field for it — so it was already being sent only to
  // be dropped on arrival. It is dropped here instead now that it carries a
  // route: a project where every pin has been measured would otherwise put a
  // few hundred turn-by-turn instructions into the body of a request that reads
  // none of them.
  const wirePins = pins.map(({ pricingDistance: _measured, ...pin }) => pin);
  const response = await authFetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pins: wirePins,
      polygons: wirePolygons,
      paths: wirePaths,
      cameras: wireCameras,
      icons: wireIcons,
      nodes,
      // What to call the app's own TMC, ATR, DWY and OTHER folders in the file.
      // Resolved here rather than on the backend because they are worked out
      // over the whole document — the same reason the pin names are frozen
      // above — and an export of one folder would otherwise name it from the
      // handful of pins inside it.
      studyFolders,
      region,
      fileName,
      exportFormat: format,
    }),
  });
  if (!response.ok) await fail(response);
  return response.blob();
}

/**
 * The signed-in user, enriched with the AD attributes the JWT does not carry
 * (email, DN, group membership). Sign-in itself already happened in the auth
 * gate, so a null here only means the profile lookup failed — never that the
 * caller is anonymous.
 */
export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  try {
    const response = await authFetch("/api/me");
    if (!response.ok) return null;
    const user: CurrentUser = await response.json();
    return user.authenticated ? user : null;
  } catch {
    return null;
  }
}

/**
 * My Places: the analyst's own work, kept between sessions.
 *
 * Server-side rather than in the browser, because it follows the person. Google
 * Earth writes this to a file on the machine you sat at; somebody who works at a
 * desk and then on a laptop would find "their" places on one of them, which is
 * the wrong half of the promise. Keyed by the Windows login the JWT already
 * carries, so there is nothing extra to sign in to.
 *
 * `saved` is not the same as an empty document, and callers must not treat it
 * as one: false means "you have never saved anything here", true with no pins
 * means "you cleared your map", and a restore that confused the two would put
 * back work somebody had deliberately thrown away.
 */
export async function fetchMyPlaces(): Promise<MyPlaces> {
  const response = await authFetch("/api/my-places");
  if (!response.ok) await fail(response);
  return response.json();
}

/** Write the whole document, replacing whatever was there. */
export async function saveMyPlaces(document: MyPlacesDocument): Promise<void> {
  const response = await authFetch("/api/my-places", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    // The measurement goes for the reason it goes on generate: it is a note
    // against a pricing map that both ends can move away from, retaken from
    // the pin's own card, and not something to hand back a fortnight later.
    // `visible` goes too: it is what an upload said on the way in, and the
    // panel's checkboxes — not saved here — are the truth from then on.
    body: JSON.stringify({
      ...document,
      pins: document.pins.map(({ pricingDistance: _measured, visible: _shown, ...pin }) => pin),
      polygons: document.polygons.map(({ visible: _shown, ...item }) => item),
      paths: document.paths.map(({ visible: _shown, ...item }) => item),
      cameras: document.cameras.map(({ visible: _shown, ...item }) => item),
      icons: document.icons.map(({ visible: _shown, ...item }) => item),
    }),
  });
  if (!response.ok) await fail(response);
}

/** Fire-and-forget usage ping (replaces the macro's Firebase logging). */
export function postUsage(name: string | null): void {
  authFetch("/api/usage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }).catch(() => {
    /* best-effort only */
  });
}
