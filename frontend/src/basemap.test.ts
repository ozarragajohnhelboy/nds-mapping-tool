import { describe, expect, it } from "vitest";
import { basemapOverlays, basemapStyles, basemapType } from "./basemap";
import { BASE_LAYER, DEFAULT_LAYERS } from "./layers";
import type { LayerState } from "./layers";

/** The rule the panel would have written for one switched-off row. */
const ruleFor = (state: LayerState, featureType: string) =>
  basemapStyles(state).find((rule) => rule.featureType === featureType);

const off = (id: string): LayerState => ({ [id]: false });
const on = (id: string): LayerState => ({ [id]: true });

describe("basemapStyles", () => {
  it("writes nothing while the whole basemap is showing", () => {
    expect(basemapStyles(DEFAULT_LAYERS)).toEqual([]);
  });

  it("hides a feature by name and element, and says nothing about its colour", () => {
    expect(ruleFor(off(BASE_LAYER.roadLocal), "road.local")).toEqual({
      featureType: "road.local",
      elementType: "geometry",
      stylers: [{ visibility: "off" }],
    });
  });

  it("separates a feature's shape from its name", () => {
    // Borders are administrative geometry; place names are its labels. Turning
    // one off has to leave the other drawn, or the row is lying about itself.
    const borders = basemapStyles(off(BASE_LAYER.borders));
    expect(borders).toHaveLength(1);
    expect(borders[0].elementType).toBe("geometry");

    const names = basemapStyles(off(BASE_LAYER.placeNames));
    expect(names).toHaveLength(1);
    expect(names[0].elementType).toBe("labels");
  });

  it("keeps each kind of road on its own switch", () => {
    const state = { ...off(BASE_LAYER.roadHighway), [BASE_LAYER.roadLocal]: false };
    const types = basemapStyles(state).map((rule) => rule.featureType);
    expect(types).toEqual(["road.highway", "road.local"]);
    expect(types).not.toContain("road.arterial");
  });

  it("splits Google's places, so the shops can go without the parks", () => {
    expect(ruleFor(off(BASE_LAYER.poiBusiness), "poi.business")).toBeDefined();
    expect(ruleFor(off(BASE_LAYER.poiBusiness), "poi.park")).toBeUndefined();
  });

  it("writes a rule for every row that is off, and only those", () => {
    const allOff: LayerState = {
      [BASE_LAYER.borders]: false,
      [BASE_LAYER.placeNames]: false,
      [BASE_LAYER.roadNames]: false,
    };
    expect(basemapStyles(allOff)).toHaveLength(3);
  });

  /** The overlays are classes of their own — nothing for the style array. */
  it("says nothing about traffic, transit or bicycle routes", () => {
    const overlays: LayerState = {
      [BASE_LAYER.traffic]: true,
      [BASE_LAYER.transit]: true,
      [BASE_LAYER.bicycling]: true,
    };
    expect(basemapStyles(overlays)).toEqual([]);
    expect(basemapStyles({ ...overlays, [BASE_LAYER.traffic]: false })).toEqual([]);
  });
});

describe("basemapType", () => {
  it("draws satellite as imagery with Google's overlay on top", () => {
    expect(basemapType("satellite", DEFAULT_LAYERS)).toBe("hybrid");
  });

  it("swaps the road map for shaded relief when Terrain is ticked", () => {
    expect(basemapType("roadmap", DEFAULT_LAYERS)).toBe("roadmap");
    expect(basemapType("roadmap", on(BASE_LAYER.terrain))).toBe("terrain");
  });

  /** Satellite imagery is a photograph of the ground; there is no relief to add
   *  to it, and the panel greys the row there rather than letting it look
   *  broken. This is the other half of that promise. */
  it("leaves the satellite view alone whatever Terrain says", () => {
    expect(basemapType("satellite", on(BASE_LAYER.terrain))).toBe("hybrid");
  });
});

describe("basemapOverlays", () => {
  it("starts with all three of Earth's More folder put away", () => {
    expect(basemapOverlays(DEFAULT_LAYERS)).toEqual({
      traffic: false,
      transit: false,
      bicycling: false,
    });
  });

  it("switches one without the others", () => {
    expect(basemapOverlays({ ...DEFAULT_LAYERS, [BASE_LAYER.traffic]: true })).toEqual({
      traffic: true,
      transit: false,
      bicycling: false,
    });
  });
});

describe("the defaults", () => {
  /** A panel that arrived and quietly restyled the map it was added to would be
   *  a panel nobody trusted. Opening it must change nothing. */
  it("leave the map exactly as it looks without the panel", () => {
    expect(basemapStyles(DEFAULT_LAYERS)).toEqual([]);
    expect(basemapType("satellite", DEFAULT_LAYERS)).toBe("hybrid");
    expect(basemapType("roadmap", DEFAULT_LAYERS)).toBe("roadmap");
    expect(basemapOverlays(DEFAULT_LAYERS)).toEqual({
      traffic: false,
      transit: false,
      bicycling: false,
    });
  });
});
