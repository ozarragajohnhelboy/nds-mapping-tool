/**
 * The teal a DWY pin's area takes (DEV-358).
 *
 * A DWY pin — a driveway count — is teal, and an area made under one is teal
 * too, border and translucent fill, so the driveway and its pin read as one
 * thing on the map, in the Places panel and in the file the client opens.
 *
 * "Under" is the app's own word for it, not a new one: an area is under the
 * pin the arrangement writes it after (see arrangement.ts) — the pin it is
 * drawn round, among the pins it may pair with — so the rule that files the
 * area in the DWY folder is the rule that colors it, and the two cannot
 * disagree about which pin an area belongs to.
 *
 * The color is the area's own from the moment it is made (MapPolygon.color),
 * like its name. It is settled in the step that makes the area, so one undo
 * takes the area away and one redo brings it back teal; and it is only ever
 * settled for the area being made, so no other area — and no pin — changes
 * color because this one did. Nothing is recolored later on: an area made
 * before its pin became DWY keeps the yellow it was made in, and one made
 * under a DWY pin stays teal whatever happens to the pin afterwards.
 */
import { withPolygons, type MapDoc } from "./history";
import { pinOver } from "./places";
import type { MapPolygon } from "./types";

/**
 * The document with a newly made area colored for the pin it was made under:
 * teal when the arrangement writes it after a DWY pin, and the very same
 * document back — no step to record on top of the one making the area — when
 * it is under some other pin, or none.
 *
 * Asked after the area has been filed, since where it was filed (and whether
 * by hand) is part of which pin it pairs with.
 */
export function withDwyAreaColor(doc: MapDoc, polygonId: string): MapDoc {
  if (pinOver(doc, polygonId)?.type !== "DWY") return doc;
  return withPolygons(
    doc,
    doc.polygons.map(
      (polygon): MapPolygon => (polygon.id === polygonId ? { ...polygon, color: "teal" } : polygon),
    ),
  );
}
