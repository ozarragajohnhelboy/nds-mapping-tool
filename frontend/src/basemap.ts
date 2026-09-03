/**
 * The Layers panel, translated into things Google Maps understands.
 *
 * Google Earth's Layers panel switches Google's *own* map data — borders and
 * their labels, place names, the road network, terrain, and the overlays in its
 * More folder — as distinct from the Places panel above it, which switches the
 * user's own placemarks. This module is the second half of that panel: it turns
 * a `LayerState` into the two things the Maps JavaScript API actually takes,
 * a styled-map rule set and a map type, plus the handful of overlays that are
 * classes of their own rather than styles.
 *
 * Kept apart from MapCanvas because it is a pure translation and nothing else —
 * no map, no refs, no effects — which is what lets the mapping be read and
 * tested as a table rather than inferred from a live map nobody can see in CI.
 *
 * A word on where these rules land. Styled-map rules are documented against the
 * roadmap and terrain map types, and this app opens on satellite — which it
 * draws as HYBRID, imagery with Google's label and road overlay on top. Checked
 * against a live map: hybrid honours these rules too, geometry as well as
 * labels, so one set of rules serves both of the app's views and no row has to
 * be greyed out in one of them.
 */
import { BASE_LAYER, isLayerOn } from "./layers";
import type { LayerState } from "./layers";

/** What `mapTypeId` will be set to — the string form, so this module never has
 *  to reach for the `google.maps.MapTypeId` enum and can be read without the
 *  API having loaded. The setter takes these strings as they are. */
export type BasemapType = "roadmap" | "terrain" | "hybrid";

/**
 * Which parts of the basemap each row switches.
 *
 * A table rather than a switch statement: every row is one feature of Google's
 * map and one aspect of it, and saying so in data means a row cannot be added
 * to the panel without its effect on the map being written down in the same
 * breath.
 *
 * `administrative` covers country, state, county and locality alike — Earth's
 * "Borders and Labels" draws no distinction between them either, and splitting
 * it would be four rows to answer a question nobody asks. `poi` is split,
 * because "hide the shops but keep the parks" is a real thing to want on a map
 * you are placing counters on.
 */
const STYLE_RULES: Record<string, { featureType: string; elementType: string }> = {
  [BASE_LAYER.borders]: { featureType: "administrative", elementType: "geometry" },
  [BASE_LAYER.placeNames]: { featureType: "administrative", elementType: "labels" },
  [BASE_LAYER.poiBusiness]: { featureType: "poi.business", elementType: "labels" },
  [BASE_LAYER.poiPark]: { featureType: "poi.park", elementType: "labels" },
  [BASE_LAYER.poiSchool]: { featureType: "poi.school", elementType: "labels" },
  [BASE_LAYER.poiMedical]: { featureType: "poi.medical", elementType: "labels" },
  [BASE_LAYER.roadHighway]: { featureType: "road.highway", elementType: "geometry" },
  [BASE_LAYER.roadArterial]: { featureType: "road.arterial", elementType: "geometry" },
  [BASE_LAYER.roadLocal]: { featureType: "road.local", elementType: "geometry" },
  [BASE_LAYER.roadNames]: { featureType: "road", elementType: "labels" },
};

/**
 * The rules for whatever has been switched off, and nothing for what has not.
 *
 * Only ever `visibility: off`. The panel's business is what is drawn, not how
 * it is coloured — the colours are the map theme's, and a rule set that spoke
 * about both would be two features sharing one array and fighting over it.
 *
 * Which is also why these are meant to be appended *after* the theme's own
 * rules rather than merged into them: for one feature and element, the last
 * rule in the array is the one that takes, so a layer switched off wins over
 * whatever colour the theme had asked for that same feature.
 */
export function basemapStyles(state: LayerState): google.maps.MapTypeStyle[] {
  const rules: google.maps.MapTypeStyle[] = [];
  for (const [id, rule] of Object.entries(STYLE_RULES)) {
    if (isLayerOn(state, id)) continue;
    rules.push({
      featureType: rule.featureType,
      elementType: rule.elementType,
      stylers: [{ visibility: "off" }],
    });
  }
  return rules;
}

/**
 * Which tile set the map draws.
 *
 * Terrain is the one row in the panel that cannot be a style rule: shaded
 * relief is a different base map, not a feature switched off on this one. It
 * therefore only means anything over the road map — the satellite view is
 * photographs of the actual ground, which is terrain already and has no shading
 * to add — so on satellite the row is left with nothing to do, and the panel
 * says so rather than letting it look broken.
 */
export function basemapType(view: "roadmap" | "satellite", state: LayerState): BasemapType {
  if (view === "satellite") return "hybrid";
  return isLayerOn(state, BASE_LAYER.terrain) ? "terrain" : "roadmap";
}

/** The three rows in Earth's More folder that are overlay classes of their own
 *  rather than styles — each one drawn by Google on top of the basemap. */
export interface BasemapOverlays {
  traffic: boolean;
  transit: boolean;
  bicycling: boolean;
}

export function basemapOverlays(state: LayerState): BasemapOverlays {
  return {
    traffic: isLayerOn(state, BASE_LAYER.traffic),
    transit: isLayerOn(state, BASE_LAYER.transit),
    bicycling: isLayerOn(state, BASE_LAYER.bicycling),
  };
}
