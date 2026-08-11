/**
 * Pulling shared route endpoints apart.
 *
 * A route list pairs a beginning row with an ending row by row number, and the
 * same junction turns up in both columns all the time — pair 8 begins where
 * pair 9 ends. Both rows geocode from the same "street, city, state" string, so
 * Google hands back the same coordinate twice and the two pins land on the very
 * same spot: one icon, one label, one clickable marker, and nothing on the map
 * to say that two routes meet there.
 *
 * So endpoints that share a location are fanned onto a small circle around it.
 * Each keeps its own pin, its own name and its own click — here *and* in the
 * exported KMZ, which is the point of moving the stored coordinate rather than
 * only the drawn marker: the KMZ is the deliverable, and Google Earth stacks
 * coincident placemarks exactly the way our map does.
 *
 * The routes themselves are deliberately left where they are. A path is the
 * road it drives, and dragging its last vertex off the junction to chase a
 * nudged pin would run the line through somebody's front yard. The lines still
 * meet at the true node; the pins sit either side of it.
 */
import type { LatLon } from "./types";

/** Metres per degree of latitude — the flat-earth scale the app already uses
 *  for short distances (see flatDistance in App.tsx). Over the few metres this
 *  module moves anything, the curvature it ignores is far below the precision
 *  of the geocode it is correcting. */
const METRES_PER_DEGREE = 111_320;

/**
 * How close two endpoints have to be to count as the same place.
 *
 * Identical address strings geocode to identical coordinates, so nearly every
 * shared junction is an exact tie. The tolerance is here for the ones that
 * aren't: one junction spelled two ways across the two files ("CR 100 (Creek
 * Rd) & Cream St, Hyde Park:Poughkeepsie" against the same corner filed under
 * "Poughkeepsie" alone) can come back a metre or two off and would still stack.
 */
export const COINCIDENT_METRES = 5;

/** The gap left between neighbouring pins once a shared location is fanned
 *  apart. Wide enough to read as two pushpins at street zoom, tight enough that
 *  both still plainly belong to the junction they were geocoded to. */
export const SPREAD_METRES = 8;

/** Where the first pin of a group goes, as a bearing clockwise from north. A
 *  pair therefore sits on a NE/SW diagonal rather than straddling the road. */
const FIRST_BEARING = Math.PI / 4;

export interface SpreadEndpoints {
  /** Same length and order as the input. Endpoints that shared their location
   *  with nothing come back verbatim — this never nudges a lone pin. */
  points: LatLon[];
  /** How many locations carried more than one endpoint. Reported to the user,
   *  because moving a geocoded coordinate is not something to do silently. */
  sharedLocations: number;
}

/** Metres between two points, treating the map as a plane. */
function metresBetween(a: LatLon, b: LatLon): number {
  const lonScale = METRES_PER_DEGREE * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((b.lon - a.lon) * lonScale, (b.lat - a.lat) * METRES_PER_DEGREE);
}

/** `origin` moved `metres` along a bearing measured clockwise from north. */
function offsetBy(origin: LatLon, metres: number, bearing: number): LatLon {
  const lonScale = METRES_PER_DEGREE * Math.cos(origin.lat * (Math.PI / 180));
  return {
    lat: origin.lat + (metres * Math.cos(bearing)) / METRES_PER_DEGREE,
    // At the poles a degree of longitude is worth almost nothing and the
    // division runs away with itself. There is no sensible east-west nudge to
    // make there, so don't make one — the latitude half still separates them.
    lon:
      Math.abs(lonScale) < 1
        ? origin.lon
        : origin.lon + (metres * Math.sin(bearing)) / lonScale,
  };
}

/**
 * Fan every group of coincident endpoints onto a circle centred on the place
 * they share, and hand back everything else exactly as it came in.
 *
 * Grouping is first-come: an endpoint joins the first group whose *anchor* it
 * lies within COINCIDENT_METRES of, and anchors a new group otherwise. Matching
 * against the anchor rather than the nearest member is what stops a line of
 * endpoints four metres apart from chaining into one runaway group. Input order
 * is import order, so the same two files always lay out the same way.
 */
export function spreadCoincidentEndpoints(endpoints: LatLon[]): SpreadEndpoints {
  const anchors: LatLon[] = [];
  const groups: number[][] = [];

  for (const [index, point] of endpoints.entries()) {
    const found = anchors.findIndex(
      (anchor) => metresBetween(anchor, point) <= COINCIDENT_METRES,
    );
    if (found === -1) {
      anchors.push(point);
      groups.push([index]);
    } else {
      groups[found].push(index);
    }
  }

  const points = [...endpoints];
  let sharedLocations = 0;
  for (const [group, members] of groups.entries()) {
    if (members.length < 2) continue;
    sharedLocations += 1;
    // Sized so it is the gap *between neighbours* that stays at SPREAD_METRES,
    // whether the junction carries two routes or five: n points on a circle of
    // radius r sit 2·r·sin(π/n) apart.
    const radius = SPREAD_METRES / 2 / Math.sin(Math.PI / members.length);
    members.forEach((index, position) => {
      const bearing = FIRST_BEARING + (position * 2 * Math.PI) / members.length;
      points[index] = offsetBy(anchors[group], radius, bearing);
    });
  }

  return { points, sharedLocations };
}
