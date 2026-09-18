/**
 * The study area a TMC pin carries: the yellow square the v3 macro drew round
 * every TMC pin when it wrote the export, brought back as content.
 *
 * The macro added the square at export time and nowhere else — an analyst never
 * saw it until the file was open in Google Earth, and could not move or resize
 * it at all. Here it is an ordinary polygon in the document, made in the same
 * step as the pin (or as the pin's change of type to TMC) and linked to the pin
 * by `MapPolygon.pinId`. That link, not geometry, is what ties the two
 * together from then on:
 *
 * - the square goes with the pin — retyped to ATR, OTHER or SOURCE, or deleted
 *   — resized or not;
 * - it follows the pin when the pin is dragged, by the same offset, so a
 *   square somebody has resized keeps its exact shape and simply travels;
 * - the Places panel draws it under its pin's row, so hiding the pin hides it
 *   (see arrangement.ts), and the export writes it directly after the pin.
 *
 * Deleting the square on its own leaves the pin exactly as it was, and no new
 * square is made until the pin's type is next changed to TMC. Nothing is made
 * for a pin that arrives from a KMZ/KML: an older export already carries its
 * squares as polygons, and they come in as such.
 *
 * Making a square is explicit — the five places a pin becomes TMC each ask for
 * one, because whether to make one depends on how the pin got there. Keeping
 * it in step with its pin afterwards is not: `settleStudyAreas` runs after
 * every edit of the document and reads what the edit did to the pins, so an
 * edit added later that moves or removes pins keeps the squares right without
 * knowing they exist.
 */
import { withPolygons, type MapDoc } from "./history";
import { newId, newPolygon, POLYGON_NAME } from "./types";
import type { LatLon, MapPolygon, Pin } from "./types";

/** The v3 macro's sphere. Kept, rather than swapped for the equirectangular
 *  constant geometry.ts uses for the arrangement, so a square made here is
 *  placed by the same arithmetic as the ones in older exports. */
const EARTH_RADIUS_M = 6_371_000;

/**
 * The square's four corners: an axis-aligned square `sideM` metres a side,
 * centred on `centre`, north-east corner first and anticlockwise from there.
 *
 * The macro's generateCoords() arithmetic — equirectangular offsets on the
 * sphere above, longitude widened by the cosine of the latitude — but taken
 * by the half-side straight north/south and east/west rather than by a
 * corner distance at 45°, which is the same square described by the number
 * somebody actually asks for ("30 by 30"). Handed the macro's own corner
 * distance times √2 it lands on the macro's corners to within floating-point
 * rounding (tests/studyArea.test.ts holds it to that). Open, unlike the
 * macro's ring: the map keeps a boundary's closure implicit, the way an area
 * drawn in the app is held, and the export closes it
 * (kmz_builder._closed_ring).
 */
export function studyAreaRing(centre: LatLon, sideM: number): LatLon[] {
  const toDegrees = 180 / Math.PI;
  const half = ((sideM / 2) / EARTH_RADIUS_M) * toDegrees;
  const dLat = half;
  const dLon = half / Math.cos(centre.lat * (Math.PI / 180));
  return [
    { lat: centre.lat + dLat, lon: centre.lon + dLon },
    { lat: centre.lat + dLat, lon: centre.lon - dLon },
    { lat: centre.lat - dLat, lon: centre.lon - dLon },
    { lat: centre.lat - dLat, lon: centre.lon + dLon },
  ];
}

/**
 * A fresh, default-size study area round a pin, under the name every polygon
 * starts with — "Untitled Polygon", which is what the export writes unless
 * somebody renames it. `id` can be handed in so the square can be built inside
 * an undo step, whose edit has to be pure to be replayable: the caller draws
 * the random id outside and passes it through.
 */
export function newStudyArea(pin: Pin, sideM: number, id: string = newId()): MapPolygon {
  return { ...newPolygon(studyAreaRing(pin, sideM), POLYGON_NAME), id, pinId: pin.id };
}

/** Whether a polygon is some pin's study area rather than an area drawn or
 *  uploaded — which is to say, whether it has a pin to follow. */
export const isStudyArea = (polygon: MapPolygon): boolean => Boolean(polygon.pinId);

/** The study area linked to a pin, if it still has one. */
export const studyAreaOf = (polygons: readonly MapPolygon[], pinId: string): MapPolygon | undefined =>
  polygons.find((polygon) => polygon.pinId === pinId);

/**
 * The document after an edit, with every study area brought into line with
 * what the edit did to its pin.
 *
 * Reads the change, not the state: `before` is the document the edit started
 * from and `after` is what it produced, and only a pin that this edit moved,
 * retyped or removed touches its square. A square whose pin was already
 * absent — filed under a different heading from its pin, say, and restored
 * without it — is left alone rather than swept away for a deletion nobody
 * made. Two things follow from that: an undo restores a snapshot and runs no
 * edit, so it needs nothing from here; and a square made in the same edit as
 * its pin is not moved by it, since the pin was nowhere before.
 *
 * Hands `after` straight back when there is nothing to do, which is what
 * tells the history there is no step to record on top of the edit's own.
 */
export function settleStudyAreas(before: MapDoc, after: MapDoc): MapDoc {
  if (after === before || after.pins === before.pins) return after;
  if (!after.polygons.some(isStudyArea)) return after;
  const was = new Map(before.pins.map((pin) => [pin.id, pin]));
  const now = new Map(after.pins.map((pin) => [pin.id, pin]));
  let changed = false;
  const polygons: MapPolygon[] = [];
  for (const polygon of after.polygons) {
    if (!polygon.pinId) {
      polygons.push(polygon);
      continue;
    }
    const pin = now.get(polygon.pinId);
    const earlier = was.get(polygon.pinId);
    // Deleted in this edit: the square goes with it.
    if (!pin) {
      if (earlier) changed = true;
      else polygons.push(polygon);
      continue;
    }
    // No longer a TMC pin: the square was the study area of a TMC count, and
    // an ATR, OTHER or unclassified pin has none.
    if (pin.type !== "TMC") {
      changed = true;
      continue;
    }
    // Moved: the square travels by the same offset, shape and size intact.
    if (earlier && (earlier.lat !== pin.lat || earlier.lon !== pin.lon)) {
      const dLat = pin.lat - earlier.lat;
      const dLon = pin.lon - earlier.lon;
      polygons.push({
        ...polygon,
        ring: polygon.ring.map((corner) => ({ lat: corner.lat + dLat, lon: corner.lon + dLon })),
      });
      changed = true;
      continue;
    }
    polygons.push(polygon);
  }
  return changed ? withPolygons(after, polygons) : after;
}
