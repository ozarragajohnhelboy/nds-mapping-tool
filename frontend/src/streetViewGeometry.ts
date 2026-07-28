/**
 * Turning a click inside a Street View panorama into a ground coordinate.
 *
 * The Maps API deliberately gives no lat/lng for a click on panorama imagery —
 * a photo has no depth, so there is nothing exact to hand back. What it does
 * expose is the camera's position and orientation, and that is enough to cast a
 * ray through the clicked pixel and intersect it with the ground:
 *
 *   1. the click's offset from the centre of the viewport becomes a direction
 *      in camera space, using the field of view implied by the current zoom;
 *   2. that direction is rotated by the camera's pitch and heading;
 *   3. the ray is intersected with a flat ground plane sitting CAMERA_HEIGHT_M
 *      below the camera, giving a distance and bearing from the camera.
 *
 * The result is an estimate, and it is honest about the two assumptions it
 * rests on: the ground is flat and level with the road under the camera, and
 * the camera sits at a typical car-roof height. Error grows with distance —
 * gently for the first few metres, sharply as the ray flattens towards the
 * horizon, where a pixel of aim is worth many metres of ground. Callers should
 * reject anything past MAX_GROUND_DISTANCE_M rather than pretend otherwise.
 */

/** Height of the Street View car's camera above the road surface, in metres. */
export const CAMERA_HEIGHT_M = 2.5;

/**
 * Past this the ray is so close to the horizon that a pixel of aim swings the
 * result by metres, so a click landing further out is refused rather than
 * silently recorded as a precise-looking corner.
 */
export const MAX_GROUND_DISTANCE_M = 60;

/** Metres per degree of latitude — close enough over the tens of metres here. */
const METRES_PER_DEGREE = 111_320;

const toRad = Math.PI / 180;

export interface GroundPoint {
  lat: number;
  lon: number;
  /** Horizontal distance from the camera, in metres. */
  distance: number;
}

export interface ProjectParams {
  /** Where the camera is standing (panorama.getPosition()). */
  position: { lat: number; lon: number };
  /** panorama.getPov() — heading in degrees clockwise from north, pitch positive up. */
  pov: { heading: number; pitch: number };
  /** panorama.getZoom() — each step halves the field of view. */
  zoom: number;
  /** Size of the panorama viewport in CSS pixels. */
  viewport: { width: number; height: number };
  /** Click position relative to the viewport's top-left corner. */
  point: { x: number; y: number };
  cameraHeight?: number;
}

/**
 * Widest field of view the projection will assume. The zoom-0 value from the
 * halving rule below is 180°, which no perspective projection can actually
 * render — taken literally it collapses the focal length towards zero and drags
 * the modelled horizon down to the middle of the frame, so clicks on perfectly
 * ordinary ground get rejected as sky. Capping it keeps a zoomed-out panorama
 * usable.
 *
 * This is the calibration knob for the whole feature: if corners land
 * consistently too near or too far, the zoom-to-FOV relationship is what to
 * adjust.
 */
const MAX_FOV_DEGREES = 120;

/**
 * Horizontal field of view for a Street View zoom level. Each zoom step halves
 * the angle, with zoom 1 — the panorama's default — spanning 90°.
 */
export function horizontalFovDegrees(zoom: number): number {
  const fov = 180 / Math.pow(2, zoom);
  return Math.min(MAX_FOV_DEGREES, Math.max(10, fov));
}

/**
 * Ground point under the exact centre of the view.
 *
 * This needs no field-of-view assumption at all: the centre pixel *is* the POV,
 * by definition, so the ray direction is known exactly rather than inferred
 * from a modelled focal length. Only the flat-ground and camera-height
 * assumptions remain, which makes it the dependable way to place a corner —
 * aim the view at the spot, then place it.
 */
export function povCentreToGround({
  position,
  pov,
  cameraHeight = CAMERA_HEIGHT_M,
}: Pick<ProjectParams, "position" | "pov" | "cameraHeight">): GroundPoint | null {
  // At or above the horizon the line of sight never meets the ground.
  if (pov.pitch >= 0) return null;

  const distance = cameraHeight / Math.tan(-pov.pitch * toRad);
  const heading = pov.heading * toRad;
  const northMetres = distance * Math.cos(heading);
  const eastMetres = distance * Math.sin(heading);

  const latitudeScale = Math.cos(position.lat * toRad);
  if (latitudeScale <= 0) return null;

  return {
    lat: position.lat + northMetres / METRES_PER_DEGREE,
    lon: position.lon + eastMetres / (METRES_PER_DEGREE * latitudeScale),
    distance,
  };
}

/**
 * Project a click in the panorama onto the ground plane. Returns null when the
 * ray never reaches the ground — i.e. the click was at or above the horizon,
 * where there is nothing to intersect.
 */
export function projectToGround({
  position,
  pov,
  zoom,
  viewport,
  point,
  cameraHeight = CAMERA_HEIGHT_M,
}: ProjectParams): GroundPoint | null {
  if (viewport.width <= 0 || viewport.height <= 0) return null;

  // Pixel offset from the centre of the view, as a direction in camera space:
  // x to the right, y up, z straight ahead.
  const offsetX = point.x - viewport.width / 2;
  const offsetUp = viewport.height / 2 - point.y;
  const focalLength =
    viewport.width / 2 / Math.tan((horizontalFovDegrees(zoom) * toRad) / 2);

  // Tilt by the camera's pitch (positive is up), which rotates the ray around
  // the camera's own right-hand axis.
  const pitch = pov.pitch * toRad;
  const up = offsetUp * Math.cos(pitch) + focalLength * Math.sin(pitch);
  const forward = focalLength * Math.cos(pitch) - offsetUp * Math.sin(pitch);

  // Only a ray heading downwards ever meets the ground.
  if (up >= 0) return null;

  // Swing the ray around to the camera's heading, giving north/east components.
  const heading = pov.heading * toRad;
  const north = forward * Math.cos(heading) - offsetX * Math.sin(heading);
  const east = forward * Math.sin(heading) + offsetX * Math.cos(heading);

  // Scale the ray until it has dropped exactly the camera's height.
  const scale = cameraHeight / -up;
  const northMetres = north * scale;
  const eastMetres = east * scale;

  const latitudeScale = Math.cos(position.lat * toRad);
  if (latitudeScale <= 0) return null;

  return {
    lat: position.lat + northMetres / METRES_PER_DEGREE,
    lon: position.lon + eastMetres / (METRES_PER_DEGREE * latitudeScale),
    distance: Math.hypot(northMetres, eastMetres),
  };
}
