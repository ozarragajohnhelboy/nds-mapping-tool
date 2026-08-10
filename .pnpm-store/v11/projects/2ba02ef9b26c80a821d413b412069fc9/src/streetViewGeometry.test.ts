import { describe, expect, it } from "vitest";
import {
  CAMERA_HEIGHT_M,
  horizontalFovDegrees,
  povCentreToGround,
  projectToGround,
} from "./streetViewGeometry";
import type { ProjectParams } from "./streetViewGeometry";

const VIEWPORT = { width: 800, height: 600 };
const CENTRE = { x: 400, y: 300 };
/** Somewhere flat and near the equator, so a degree of lon ≈ a degree of lat. */
const ORIGIN = { lat: 0, lon: 0 };
const METRES_PER_DEGREE = 111_320;

function project(overrides: Partial<ProjectParams> = {}) {
  return projectToGround({
    position: ORIGIN,
    pov: { heading: 0, pitch: -45 },
    zoom: 1,
    viewport: VIEWPORT,
    point: CENTRE,
    ...overrides,
  });
}

/** Metres north/east of the origin, for readable assertions. */
const offsetMetres = (point: { lat: number; lon: number }) => ({
  north: point.lat * METRES_PER_DEGREE,
  east: point.lon * METRES_PER_DEGREE,
});

describe("horizontalFovDegrees", () => {
  it("halves the field of view with every zoom step", () => {
    expect(horizontalFovDegrees(1)).toBe(90);
    expect(horizontalFovDegrees(2)).toBe(45);
    expect(horizontalFovDegrees(3)).toBe(22.5);
  });

  it("clamps zoom 0 short of the 180° that would flatten the focal length to nothing", () => {
    expect(horizontalFovDegrees(0)).toBe(120);
    expect(horizontalFovDegrees(-5)).toBe(120);
  });

  it("keeps a zoomed-out view usable — ground below the centre stays reachable", () => {
    // The regression this guards: at a modelled 170° the focal length collapses,
    // the horizon is dragged towards the middle of the frame, and clicks on
    // plain road above centre were rejected as sky.
    const zoomedOut = projectToGround({
      position: ORIGIN,
      pov: { heading: 0, pitch: -40 },
      zoom: 0,
      viewport: { width: 1390, height: 730 },
      point: { x: 695, y: 170 },
    });
    expect(zoomedOut).not.toBeNull();
  });

  it("clamps absurd zoom-ins too", () => {
    expect(horizontalFovDegrees(99)).toBe(10);
  });
});

describe("projectToGround — aiming at the centre of the view", () => {
  it("puts a 45°-down look one camera-height ahead", () => {
    // tan(45°) = 1, so the ray meets the ground at exactly the camera height.
    const ground = project();
    expect(ground).not.toBeNull();
    expect(ground!.distance).toBeCloseTo(CAMERA_HEIGHT_M, 5);
    const { north, east } = offsetMetres(ground!);
    expect(north).toBeCloseTo(CAMERA_HEIGHT_M, 3);
    expect(east).toBeCloseTo(0, 6);
  });

  it("reaches further as the camera tilts back up towards the horizon", () => {
    // tan(30°) ≈ 0.577, so the ground point is 2.5 / 0.577 ≈ 4.33 m away.
    const ground = project({ pov: { heading: 0, pitch: -30 } });
    expect(ground!.distance).toBeCloseTo(CAMERA_HEIGHT_M / Math.tan(30 * (Math.PI / 180)), 4);
  });

  it("lands directly under the camera when looking straight down", () => {
    const ground = project({ pov: { heading: 0, pitch: -90 } });
    expect(ground!.distance).toBeCloseTo(0, 6);
  });

  it("refuses a look at the horizon, where the ray never lands", () => {
    expect(project({ pov: { heading: 0, pitch: 0 } })).toBeNull();
  });

  it("refuses a look above the horizon", () => {
    expect(project({ pov: { heading: 0, pitch: 15 } })).toBeNull();
  });
});

describe("projectToGround — heading", () => {
  const cases: Array<[number, string, { north: number; east: number }]> = [
    [0, "north", { north: CAMERA_HEIGHT_M, east: 0 }],
    [90, "east", { north: 0, east: CAMERA_HEIGHT_M }],
    [180, "south", { north: -CAMERA_HEIGHT_M, east: 0 }],
    [270, "west", { north: 0, east: -CAMERA_HEIGHT_M }],
  ];

  it.each(cases)("heading %i° places the point to the %s", (heading, _label, expected) => {
    const ground = project({ pov: { heading, pitch: -45 } });
    const { north, east } = offsetMetres(ground!);
    expect(north).toBeCloseTo(expected.north, 3);
    expect(east).toBeCloseTo(expected.east, 3);
  });
});

describe("projectToGround — where in the frame you click", () => {
  it("brings the point nearer when clicking below the centre", () => {
    const middle = project()!;
    const lower = project({ point: { x: CENTRE.x, y: CENTRE.y + 150 } })!;
    expect(lower.distance).toBeLessThan(middle.distance);
  });

  it("pushes the point further away when clicking above the centre", () => {
    const middle = project()!;
    const higher = project({ point: { x: CENTRE.x, y: CENTRE.y - 100 } })!;
    expect(higher.distance).toBeGreaterThan(middle.distance);
  });

  it("puts a click on the right-hand side of the frame to the east", () => {
    const ground = project({ point: { x: CENTRE.x + 200, y: CENTRE.y + 100 } })!;
    expect(offsetMetres(ground).east).toBeGreaterThan(0);
  });

  it("mirrors that for a click on the left", () => {
    const ground = project({ point: { x: CENTRE.x - 200, y: CENTRE.y + 100 } })!;
    expect(offsetMetres(ground).east).toBeLessThan(0);
  });

  it("stays symmetric about the centre line", () => {
    const left = project({ point: { x: CENTRE.x - 200, y: CENTRE.y + 100 } })!;
    const right = project({ point: { x: CENTRE.x + 200, y: CENTRE.y + 100 } })!;
    expect(left.distance).toBeCloseTo(right.distance, 6);
    expect(offsetMetres(left).east).toBeCloseTo(-offsetMetres(right).east, 6);
  });

  it("returns null for a click above the horizon line in the frame", () => {
    // Looking 10° down, the horizon still sits above the centre of the view, so
    // a click near the top of the frame is sky.
    expect(project({ pov: { heading: 0, pitch: -10 }, point: { x: CENTRE.x, y: 5 } })).toBeNull();
  });
});

describe("projectToGround — zoom", () => {
  it("narrows the angle each pixel represents as you zoom in", () => {
    const point = { x: CENTRE.x, y: CENTRE.y + 150 };
    const wide = project({ zoom: 0, point })!;
    const tight = project({ zoom: 3, point })!;
    // The same downward click covers less angle when zoomed in, so the ray is
    // flatter and the ground point lands further away.
    expect(tight.distance).toBeGreaterThan(wide.distance);
  });
});

describe("povCentreToGround — the field-of-view-free path", () => {
  const centre = (pov: { heading: number; pitch: number }, position = ORIGIN) =>
    povCentreToGround({ position, pov });

  it("puts a 45°-down look one camera-height ahead", () => {
    const ground = centre({ heading: 0, pitch: -45 })!;
    expect(ground.distance).toBeCloseTo(CAMERA_HEIGHT_M, 6);
    expect(offsetMetres(ground).north).toBeCloseTo(CAMERA_HEIGHT_M, 4);
  });

  it("reaches twice as far at half the tangent", () => {
    const ground = centre({ heading: 0, pitch: -Math.atan(0.5) * (180 / Math.PI) })!;
    expect(ground.distance).toBeCloseTo(CAMERA_HEIGHT_M * 2, 5);
  });

  it("follows the heading", () => {
    const east = centre({ heading: 90, pitch: -45 })!;
    expect(offsetMetres(east).east).toBeCloseTo(CAMERA_HEIGHT_M, 4);
    expect(offsetMetres(east).north).toBeCloseTo(0, 4);
  });

  it("refuses a look at or above the horizon", () => {
    expect(centre({ heading: 0, pitch: 0 })).toBeNull();
    expect(centre({ heading: 0, pitch: 20 })).toBeNull();
  });

  it("agrees with the click projection when the click is dead centre", () => {
    // Same ray by two routes: one modelled through the focal length, one not.
    const pov = { heading: 35, pitch: -38 };
    const viaClick = projectToGround({
      position: ORIGIN,
      pov,
      zoom: 1,
      viewport: VIEWPORT,
      point: CENTRE,
    })!;
    const viaPov = centre(pov)!;
    expect(viaClick.distance).toBeCloseTo(viaPov.distance, 6);
    expect(viaClick.lat).toBeCloseTo(viaPov.lat, 10);
    expect(viaClick.lon).toBeCloseTo(viaPov.lon, 10);
  });
});

describe("projectToGround — position and guards", () => {
  it("offsets from wherever the camera is standing", () => {
    const ground = project({ position: { lat: 34.05, lon: -118.25 } })!;
    expect(ground.lat).toBeCloseTo(34.05 + CAMERA_HEIGHT_M / METRES_PER_DEGREE, 8);
    expect(ground.lon).toBeCloseTo(-118.25, 6);
  });

  it("widens a degree of longitude at high latitude", () => {
    const equator = project({ pov: { heading: 90, pitch: -45 }, position: { lat: 0, lon: 0 } })!;
    const north = project({ pov: { heading: 90, pitch: -45 }, position: { lat: 60, lon: 0 } })!;
    // cos(60°) = 0.5, so the same eastward metres cost twice the longitude.
    expect(north.lon).toBeCloseTo(equator.lon * 2, 8);
  });

  it("scales with a non-default camera height", () => {
    const ground = project({ cameraHeight: 5 })!;
    expect(ground.distance).toBeCloseTo(5, 5);
  });

  it("returns null for a viewport that hasn't been laid out yet", () => {
    expect(project({ viewport: { width: 0, height: 0 } })).toBeNull();
  });
});
