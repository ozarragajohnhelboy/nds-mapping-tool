/**
 * Moving a whole area or path by dragging it across the map (DEV-380).
 *
 * An area or a path has always been reshaped by its handles — a corner
 * dragged, a mid-edge handle pulled out, a corner right-clicked away — and
 * each of those reaches the app as a change to its outline. Dragging the
 * shape itself is a different gesture with a different meaning: the outline
 * stays exactly as it is and the whole thing goes somewhere else. So it is
 * reported as what it is, once, when the drag is let go: how far the shape
 * travelled, as an offset the app applies to every point alike. One drag is
 * one step to undo, and the shape, size and orientation cannot drift, because
 * no point is ever moved by anything but that one offset.
 *
 * Google draws the drag itself — the shape follows the pointer live — and on
 * the way it rewrites the shape's path, which raises the same change events a
 * reshape does. Those belong to the move, not to an edit of the outline, so
 * while one is under way `isMoving` says so and the canvas lets them pass.
 * Whether Google rewrites the path as the shape goes or only as it lands, the
 * outcome is the same: the offset is read once the drag has fully settled, a
 * turn after `dragend`, by which time the path says where the shape came to
 * rest.
 */
import type { LatLon } from "./types";

/** How far something moved, in degrees: north and east are positive. */
export interface ShapeOffset {
  lat: number;
  lon: number;
}

/** Below this an offset is a click that wobbled, not a move — far finer than
 *  a pixel at any zoom the map reaches. */
const STILL_DEG = 1e-9;

/**
 * How far a shape travelled between two readings of its points: the mean of
 * how far each point went.
 *
 * Google moves a shape in the map's own projection, where a point further
 * north travels a hair further in latitude than one to the south. Averaging
 * takes the middle of that, so the shape lands where it was seen to go; the
 * app then moves every point by that one offset, which is what keeps the
 * stored outline exactly the shape it was. Null when the two cannot be
 * compared (a different number of points is a reshape, not a move) or when
 * the shape did not actually go anywhere.
 */
export function shapeOffset(from: readonly LatLon[], to: readonly LatLon[]): ShapeOffset | null {
  if (from.length === 0 || from.length !== to.length) return null;
  let lat = 0;
  let lon = 0;
  from.forEach((point, index) => {
    lat += to[index].lat - point.lat;
    lon += to[index].lon - point.lon;
  });
  const offset = { lat: lat / from.length, lon: lon / from.length };
  return Math.abs(offset.lat) < STILL_DEG && Math.abs(offset.lon) < STILL_DEG ? null : offset;
}

/** Every point moved by the same offset — the shape itself, somewhere else. */
export function translatePoints(points: readonly LatLon[], by: ShapeOffset): LatLon[] {
  return points.map((point) => ({ lat: point.lat + by.lat, lon: point.lon + by.lon }));
}

/** How far one point's travel may stray from the others' and still be the
 *  whole shape going: the projection's few percent on a shape miles tall is
 *  well inside it, and a point dragged on its own strays by most of the drag. */
const WHOLE_MOVE_TOLERANCE = 0.1;

/**
 * Whether every point went the same way by the same distance — the shape
 * moved whole — rather than some going and some staying, which is a reshape.
 * `by` is shapeOffset's answer for the same two readings.
 */
export function movedWhole(from: readonly LatLon[], to: readonly LatLon[], by: ShapeOffset): boolean {
  if (from.length !== to.length) return false;
  const allowed = Math.hypot(by.lat, by.lon) * WHOLE_MOVE_TOLERANCE + STILL_DEG;
  return from.every(
    (point, index) =>
      Math.hypot(to[index].lat - point.lat - by.lat, to[index].lon - point.lon - by.lon) <= allowed,
  );
}

/** The part of a google.maps.Polygon or Polyline a move needs: its drag
 *  events and its path. */
export interface MovableOverlay {
  addListener(eventName: string, handler: () => void): unknown;
  getPath(): { getArray(): Array<{ lat(): number; lng(): number }> };
}

const readOverlayPoints = (overlay: MovableOverlay): LatLon[] =>
  overlay
    .getPath()
    .getArray()
    .map((point) => ({ lat: point.lat(), lon: point.lng() }));

interface Move {
  id: string;
  from: LatLon[];
  overlay: MovableOverlay;
}

/** What a landed drag is told to. */
export interface MoveHandlers {
  /** The shape went somewhere whole: once per drag, with how far. */
  moved: (id: string, by: ShapeOffset) => void;
  /**
   * What landed was not the whole shape moving — some points went and some
   * stayed, or a point came or went. Google keeps a handle's drag apart from
   * the body's, so this should never be heard; it is here so that if a drag
   * ever did start on a handle, the edit it made still reaches the app, as
   * the reshape it is, rather than being read as a move or lost.
   */
  reshaped: (id: string, points: LatLon[]) => void;
  /** A drag began or ended — the canvas repaints the cursor and puts each
   *  shape's draggability back to what the pick says. */
  changed?: () => void;
}

/**
 * One kind of shape's drags — the areas', or the paths' — which one is under
 * way, and the report of each once it has landed.
 *
 * Only one shape can be dragged at a time. `later` is how the read is put off
 * until the drag has settled — a timer in the browser, run on demand in a
 * test.
 */
export class ShapeMoves {
  private moving: Move | null = null;

  constructor(
    private readonly handlers: MoveHandlers,
    private readonly later: (run: () => void) => void = (run) => {
      window.setTimeout(run, 0);
    },
  ) {}

  /** Whether a shape — this one, or any when no id is given — is being dragged. */
  isMoving(id?: string): boolean {
    return this.moving !== null && (id === undefined || this.moving.id === id);
  }

  /** Listen for an overlay's drags. Bound once, when the overlay is built. */
  attach(id: string, overlay: MovableOverlay): void {
    overlay.addListener("dragstart", () => {
      this.moving = { id, from: readOverlayPoints(overlay), overlay };
      this.handlers.changed?.();
    });
    overlay.addListener("dragend", () => {
      const move = this.moving;
      if (!move || move.overlay !== overlay) return;
      this.later(() => {
        // Forgotten meanwhile (the shape was taken off the map) or replaced
        // by a newer drag: nothing of this one is left to report.
        if (this.moving !== move) return;
        this.moving = null;
        const landed = readOverlayPoints(overlay);
        const by = shapeOffset(move.from, landed);
        if (by && movedWhole(move.from, landed, by)) this.handlers.moved(id, by);
        else if (by || landed.length !== move.from.length) this.handlers.reshaped(id, landed);
        this.handlers.changed?.();
      });
    });
  }

  /** The shape is coming off the map mid-drag: drop the drag with it, unreported. */
  forget(id: string): void {
    if (this.moving?.id !== id) return;
    this.moving = null;
    this.handlers.changed?.();
  }
}
