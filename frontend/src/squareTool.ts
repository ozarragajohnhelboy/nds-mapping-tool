/**
 * The polygon tool's "Draw a square" (DEV-381): one click on the map puts down
 * a square area centred on that point, instead of an outline traced corner by
 * corner.
 *
 * What it puts down is an ordinary area, made through the same door a traced
 * one is (App's addPolygon) — the same name, the same amber, teal under a DWY
 * pin, filed under whatever pin it lands over, one undo step — so after the
 * click nothing tells it apart from one drawn by hand. Its corners can be
 * dragged, added and removed like any other's; the size below is only where
 * it starts.
 */
import { studyAreaRing } from "./studyArea";
import type { LatLon } from "./types";

/**
 * How long each side of a placed square is, in metres on the ground.
 *
 * The ticket asked for "30 × 30" without a unit; metres is the reading that
 * matches the 30 m study-area square a TMC pin already carries, so the two
 * sit the same size on the map. Measured on the ground rather than on the
 * screen, so the square is the same real-world size at any zoom.
 */
export const SQUARE_SIDE_M = 30;

/**
 * A square's four corners, `sideM` metres a side, centred on `centre`, its
 * sides running north–south and east–west.
 *
 * The study-area arithmetic (studyArea.ts) — the one that already places a
 * TMC pin's 30 m square — so a square placed by hand and a pin's square of the
 * same size come out corner for corner the same.
 */
export const squareRing = (centre: LatLon, sideM: number = SQUARE_SIDE_M): LatLon[] =>
  studyAreaRing(centre, sideM);
