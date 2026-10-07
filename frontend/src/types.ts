// Type-only, so the two modules can name each other's shapes without either
// loading the other: places.ts is built over these types, and the saved
// document below carries a piece of the panel's model back.
import type { AtrStudyOption, StudyFolderNames, StudyFolderType } from "./naming";
// Its own module, which reads only this one's types, so there is no cycle.
import { withLocationDetails } from "./locationDetails";

/** SOURCE is the "not classified yet" state: a pin uploaded from a client's own
 *  KMZ/KML that still wears that file's name, pushpin color and folder until an
 *  analyst picks a study type for it. DWY is a driveway count (DEV-358): a teal
 *  pin with a name and nothing else to set. */
export type PinType = "TMC" | "ATR" | "DWY" | "OTHER" | "SOURCE";

/**
 * One instruction in a driven route: a maneuver, the road it puts you on, and
 * how far you stay on it.
 *
 * The maneuver and the road are kept apart rather than composed into a finished
 * sentence because the panel sets the road in bold — it is the half an analyst
 * scans for when checking a route against the map — and re-finding it inside a
 * sentence would mean matching on prose. `stepText` joins the two back up for
 * the places that want the whole instruction on one line.
 *
 * `maneuver` carries its own connector when there is a road to connect to
 * ("Turn left onto", "Head north on") and drops it when there is not ("Turn
 * left"): the router leaves a road unnamed often enough — service roads, slip
 * lanes, car parks — that a trailing "onto" would be a regular sight.
 */
export interface RouteStep {
  /** The maneuver in words, ready to be followed by `road`: "Turn left onto". */
  maneuver: string;
  /** The road this step runs along, "" when the router has no name for it. */
  road: string;
  /** Which way the maneuver turns — what the step's arrow is drawn from. */
  turn: RouteTurn;
  /** How far this step runs, in miles. Shown in feet under a tenth of a mile,
   *  which most turns inside a town centre are. */
  miles: number;
}

/**
 * The shapes a step's arrow can take.
 *
 * A router's vocabulary of maneuvers is much wider than this — `fork`, `merge`,
 * `end of road`, `roundabout turn`, `on ramp` — but those are distinctions in
 * *what road you are joining*, and an arrow cannot draw that. What it can draw
 * is which way you turn to join it, which is all this is. The words carry the
 * rest.
 */
export type RouteTurn =
  | "depart"
  | "arrive"
  | "straight"
  | "slight-left"
  | "left"
  | "sharp-left"
  | "slight-right"
  | "right"
  | "sharp-right"
  | "uturn"
  | "roundabout";

/**
 * A mileage taken from a pin to a reference point — a named hub on the national
 * pricing map, or another pin — with the driven route that produced it.
 *
 * A reading, not content: pricing a job asks how far the study location is from
 * the hub that would service it, and the pricing map is where those hubs are
 * drawn. Pin to pin is the same question asked between two of the analyst's own
 * locations and answered by the same router, so it is the same reading with a
 * different point on the far end. It hangs off the pin it was taken *from*,
 * because that is the question — *this* location's distance — and it goes no
 * further: nothing here is sent to /api/generate, and the KMZ a client gets
 * carries no trace of it.
 *
 * Two numbers are possible and the reading says which one it is. `road` is the
 * drive, which is what the pricing map's own "50/100/200 Mile Driving Points"
 * folders are counted in; `line` is the great-circle fallback, taken only when
 * no drive could be got, and always shorter — so it is labelled rather than
 * quietly substituted.
 */
export interface PricingDistance {
  /** What was measured to: the pricing-map point's name as the KML wrote it
   *  ("41-Northeast - Hartford, CT"), or the other pin's name. */
  refName: string;
  /** Where that point is, so the reading can be redrawn or retaken from the pin
   *  alone — the layer itself may since have been switched off or replaced. */
  refAt: LatLon;
  /**
   * The other pin's id, when the far end is a pin rather than a hub.
   *
   * `refAt` already says where that pin stood, which is what the reading is
   * *about*; this says which pin it was, which is what lets the app notice it
   * being dragged and take the reading again. Without it a pin-to-pin mileage
   * would go stale in silence whenever the far end moved — the staleness check
   * watches the pin a reading hangs off, and that is the near end.
   */
  refPinId?: string;
  /**
   * What the street calls `refAt`, on the readings where that is a question
   * worth asking: the far end is one of the analyst's own pins, so it is named
   * "TMC-002" and says nothing about where it is. See `pinAddress`, which is
   * the same line for the near end and the same answer to the same complaint.
   *
   * Never fetched for a hub. A pricing-map point is already named for the town
   * it sits in — "41-Northeast - Hartford, CT" — so an address underneath it
   * would be a lookup spent to repeat what the name above already said.
   *
   * Optional for every reason `pinAddress` is, and for one more: most readings
   * are taken to a hub, and those have no far pin to name. `refPlaceText` is
   * where that shows as nothing at all rather than as a blank line.
   */
  refAddress?: string;
  /**
   * Which way round the drive was taken.
   *
   * A reading hangs off a pin, but the drive does not have to start there: an
   * analyst can ask for directions *from* a pricing hub *to* one of their pins,
   * and that is a different journey from the one back. The two come out within
   * a rounding of the same mileage and almost never the same turns — one-way
   * streets are one-way in one direction, and a left turn out is a right turn
   * home — so the direction asked for is the direction driven, and this records
   * which it was.
   *
   * It also decides which end of the panel each name goes at. Storage is not
   * the same question as direction: the reading lives on whichever end is a
   * pin, because a hub is not ours to hang anything off.
   */
  run: "pin-to-ref" | "ref-to-pin";
  miles: number;
  by: "road" | "line";
  /**
   * The turn-by-turn route behind the mileage, start to finish.
   *
   * Empty when `by` is "line" — a straight line has no turns to list — and
   * absent on a reading taken before the app began asking for steps at all,
   * which is why every reader treats it as optional rather than assuming a road
   * reading has one.
   *
   * In the document with the rest of the reading rather than in view state
   * beside it: undoing back past a measurement has to put back the whole
   * measurement, and a list of turns that outlived the mileage it belongs to
   * would be describing a route nothing on screen still claims. Snapshots share
   * the array by reference the way they share the pins themselves, so a step
   * costs a pointer, not a copy of the route.
   */
  steps?: RouteStep[];
  /**
   * The shape of the drive, road for road, from origin to destination — what
   * the map draws so the mileage can be checked against the road it was
   * measured along.
   *
   * As OSRM sends it: an encoded polyline (Google's algorithm, five decimals),
   * rather than the points it decodes to. A drive to a hub two hundred miles
   * off is ten thousand points, and this browser remembers a Temporary pin's
   * reading with the rest of the pin — the string is a fifth of the size of
   * the same points written out, and it is decoded in a moment, only where it
   * is drawn (see pricingDistance.measuredRouteLine).
   *
   * Absent on a straight-line reading, which has no road to follow, and on
   * every reading taken before the app asked for the shape. Kept with the
   * reading for the reason the steps are: undo puts back the whole
   * measurement, and a line that outlived its mileage would be drawing a route
   * nothing on screen still claims. Never sent to the server or into the
   * export, because the reading it belongs to never is.
   */
  geometry?: string;
  /**
   * Where the pin stood when the reading was taken.
   *
   * Kept because a pin moves after it is measured — dragged onto the right
   * kerb, re-spaced by the route it stands on — and a mileage from somewhere it
   * no longer is would go on reading as current. Against the pin's live
   * position this is what says the reading has been left behind, which is both
   * how the card marks it and how the app knows to take it again. See
   * isPricingDistanceStale.
   *
   * `pinAt` and not `from`, which is what this was called while every drive
   * started at the pin. Now that one can end there instead, "from" would be
   * two different things in one type — where the pin was, and where the drive
   * began — and they are only sometimes the same place. This is always the
   * former; `run` says the latter.
   */
  pinAt: LatLon;
  /**
   * What the street calls `pinAt` — the address the pin's own end of the drive
   * reverse-geocodes to, "4820 Dovetail Dr, Columbus, OH 43235".
   *
   * The panel names the two ends of a route by the names an analyst gave them,
   * and only one of those two names is a place: a hub is "Columbus, OH", while
   * a pin is "TMC-001", which says which study it is and nothing whatever about
   * where it is. So the pin's end gets a line underneath saying where that is,
   * and this is it.
   *
   * On the reading and not on the pin, because it is an answer about a
   * coordinate rather than a fact about a location: a pin dragged down the
   * block is somewhere else, and the address that came back for where it used
   * to stand would go on reading as current — the same trap `pinAt` exists to
   * catch. Kept beside it so the two are checked as one.
   *
   * Optional throughout: it lands a moment after the rest of the reading, it
   * never lands at all when Google is unreachable or has nothing for the point,
   * and every reading taken before this existed is without one. `pinPlaceText`
   * is where the fallback to bare coordinates lives.
   */
  pinAddress?: string;
}

export interface Pin {
  /** Client-side id for React keys and marker bookkeeping (not sent meaning to backend). */
  id: string;
  lat: number;
  lon: number;
  origName: string;
  type: PinType;
  label: string;
  /** The client's own reference for this location, from the "Custom ID" column
   *  of an uploaded location list. When set it follows the app's own number in
   *  after a space — "TMC-001 ABC-12345" — tagging the pin without numbering it,
   *  so reordering the list still renumbers it. Empty for everything else. */
  customId: string;
  /** The pin's number within its type group (the "-NNN" in the export name).
   *  Owned per pin so a manually-typed number can leave a gap and the list can
   *  auto-sort by it; assigned by the ordering helpers, never by list position.
   *  Undefined on freshly-built pins — buildNames then falls back to position. */
  seq?: number;
  /** Full export-name override. When non-blank it is used verbatim as the
   *  pin's name, replacing the auto-composed "<label|type>-NNN …". */
  nameOverride: string;
  /** How many people are assigned to the location — the card's Person field,
   *  on every study type (DEV-365). A whole number, 0 or more, or null while
   *  nobody has given one. It was TMC's own Persons field first; since DEV-367
   *  it no longer reaches a TMC pin's name as "(2 PERSON)". */
  persons: number | null;
  /** How many cameras are assigned to the location — the card's Camera field,
   *  on every study type. A whole number, 0 or more, or null while nobody has
   *  given one. Never part of the name. */
  cameraCount: number | null;
  /** The analyst's own notes about this location, as typed: line breaks and
   *  all. Not the uploaded file's note, which is `description`. */
  locationNotes: string;
  /** Where the location is in words, as the list it was imported from said
   *  (DEV-366) — City, State, a County column, the streets its Street cell
   *  names. Absent, or "" for a part, for anything the import did not give,
   *  and for a pin that came from anywhere else. What the CSV export writes
   *  first; see placeDetails.ts. */
  place?: PlaceDetails;
  /** What was looked up about the pin's coordinate for the CSV export —
   *  Google's city, county and state, and the streets meeting there — to fill
   *  in whatever `place` leaves blank. About the point it was asked for, not
   *  the pin: once the pin is dragged elsewhere it is not used, and the next
   *  CSV export asks again. Absent (or null from the server) until then. */
  placeLookup?: PlaceLookup | null;
  /** Which way an ATR pin's main street runs, as its card's NS/EW switch says
   *  (DEV-385). Its cross streets take the other direction, so this one choice
   *  sets every direction in the pin's street description. Only ATR reads it —
   *  a TMC pin's main street is NS by rule, and a DWY or OTHER pin's streets
   *  carry no directions. Absent on a pin nobody has set it for, which is NS;
   *  see locationDetails.mainDirectionOf. */
  mainStreetDirection?: StreetDirection;
  /** Where an ATR pin's count stands along its main street, relative to its
   *  secondary street — "Just North of" (DEV-385). Only the two that fit the
   *  way the main street runs are offered: North or South of an NS street,
   *  East or West of an EW one, and one that no longer fits reads as none.
   *  "" or absent until the analyst picks one. Kept while a tertiary street
   *  puts the pin "between" the two instead, so removing that street brings
   *  the choice back. */
  secondaryStreetPosition?: StreetPosition;
  /** Whether "+ Tertiary St" has been pressed on an ATR pin's card, and ×
   *  not since (DEV-385). From that press the count stands "between" its
   *  secondary and tertiary streets, whether or not the tertiary street has
   *  been named yet. A pin whose import named a tertiary street stands
   *  between them without it. Absent is false. */
  tertiaryStreetAdded?: boolean;
  tmcDuration: string;
  /** What is being measured at this ATR, as three independent options in place
   *  of the region-specific "count type" list and free-text duration they
   *  replace (DEV-355). The name writes whichever are ticked in one fixed
   *  order — "ATR-001 Volume Class Speed" — so two counters doing the same
   *  study read the same way whichever region the map is for. */
  atrVolume: boolean;
  atrClass: boolean;
  atrSpeed: boolean;
  /** More than 2 lanes, which reaches the name as a trailing "(Large)". Not one
   *  of the study options above: it describes the road rather than the count,
   *  so it is ticked apart from them and always written last. */
  atrLarge: boolean;
  /** Which pushpin this ATR pin wears on the map and in the export: red, green
   *  or purple (DEV-357). Ticking a study option sets it (see atrColorForStudy)
   *  and the Pin color swatches override it; it is the pin's own, so no other
   *  pin moves with it, and it is never written into the name. */
  atrColorKey: AtrColorKey;
  otherColorKey: string;
  /** Optional suffix override after the dash, used only for OTHER pins. */
  otherSuffix: string;
  /** The placemark's name in the file this pin was uploaded from. Non-blank
   *  means "this pin is the client's", and it is the pin's name — through a
   *  study type change and all — until a nameOverride is typed over it. Empty
   *  for pins created in the app, which compose a name from type and label. */
  sourceName: string;
  /** Stock pushpin color this pin had in the file it was uploaded from
   *  ("red", "wht", …); "" when the file used an icon we don't recognize. */
  sourceColorKey: string;
  /** Folder path the pin sat in, one entry per level (["North Points"]). Kept
   *  for the export, so a client gets their own folder tree back. Empty for
   *  pins created in the app, which are filed by study type instead. */
  sourceFolder: string[];
  /** The placemark's description from the uploaded file. Carried through the
   *  export verbatim — it is the client's note about the location, not ours. */
  description: string;
  /** The last mileage taken from this pin to a point on the national pricing
   *  map, shown on its card. Undefined until somebody takes one, and cleared
   *  from the card's own control. */
  pricingDistance?: PricingDistance;
  /**
   * What the placemark's checkbox said in the file it came from, and what
   * the export writes back as the placemark's <visibility> — false for a row
   * that was unticked, in Google Earth or in the Places panel. Only ever read
   * on the way in (an uploaded file's unticked rows open unticked) and set on
   * the way out; in between, the panel's own checkbox state is the truth and
   * this is not kept up to date. Absent means ticked.
   */
  visible?: boolean;
  /**
   * Filed by hand — dragged into a folder or file, moved there from its menu,
   * or made with a row picked — so the export's arrangement keeps it in the
   * folder it is in rather than sending it after the pin it pairs with in
   * some other folder (see arrangement.ts). Absent means it landed where new
   * work lands by default, and is free to follow its pin anywhere under its
   * heading. Saved with the item, since the filing it protects is.
   */
  placed?: boolean;
  /** Explicit row move: stay directly in the chosen container, overriding automatic grouping. */
  manualPlacement?: boolean;
  /** Explicit parent chosen in Places, independent of camera numbering or geometry. */
  manualParentPinId?: string;
}

/** Pin as returned by POST /api/parse (no client id yet). */
export type ServerPin = Omit<Pin, "id">;

export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * Where a location is, in words (DEV-366): the columns the CSV export writes
 * beside a pin's coordinates. "" is a part nobody knows. Up to three streets,
 * since a count location is usually a junction; the state as its abbreviation.
 * Mirrors PlaceDetails in backend/app/models.py.
 */
export interface PlaceDetails {
  city: string;
  county: string;
  state: string;
  mainStreet: string;
  secondaryStreet: string;
  tertiaryStreet: string;
}

/** What was found out about one coordinate — `at` — for the CSV export. */
export interface PlaceLookup extends PlaceDetails {
  at: LatLon;
}

/** Which way a street runs at a location (DEV-385): north–south or east–west.
 *  Mirrors StreetDirection in backend/app/models.py. */
export type StreetDirection = "NS" | "EW";

/** Where an ATR count stands relative to its secondary street (DEV-385) — the
 *  card's "Just North of" … "Just West of" — or "" while nobody has said.
 *  Mirrors StreetPosition in backend/app/models.py. */
export type StreetPosition = "" | "north" | "south" | "east" | "west";

/** A polygon's outer boundary drawn on the map (editable) and carried into the export. */
export interface MapPolygon {
  /** Client-side id for React keys and overlay reconciliation (not sent to the backend). */
  id: string;
  name: string;
  ring: LatLon[];
  /**
   * The pin this polygon is the study area of, by client id — set on the
   * square the app draws round a pin when it becomes TMC (yellow) or DWY
   * (teal), and on nothing else. The link is what ties the two together from
   * then on: the square
   * moves with the pin, hides with it, goes with it, and exports directly
   * after it, however it has since been resized (see studyArea.ts). Unlike a
   * camera's `pinId` this one does reach the backend, because the export
   * pairs the square with its pin by it rather than by which pin happens to
   * stand inside. Absent on an area drawn by hand and on one uploaded from a
   * file — an older export's squares come in as ordinary polygons.
   */
  pinId?: string;
  /**
   * What the area is drawn and exported in: absent (or blank, as the server
   * writes it) for the study-area yellow every area has always worn, or teal
   * — a DWY pin's own square is teal, and so is an area made under a DWY pin
   * (DEV-358), border and translucent fill. The area's own from then on, like
   * its name: it reaches the backend, which writes the style it names, and
   * comes back off that style on an upload. On a pin's square it also says
   * which type the square belongs to — see studyArea.ts.
   */
  color?: PolygonColor;
  /** See Pin.visible. */
  visible?: boolean;
  /** See Pin.placed. */
  placed?: boolean;
  /** Explicit row move: stay directly in the chosen container, overriding automatic grouping. */
  manualPlacement?: boolean;
  /** Explicit parent chosen in Places, independent of camera numbering or geometry. */
  manualParentPinId?: string;
}

/** Polygon as returned by POST /api/parse (no client id yet). */
export type ServerPolygon = Omit<MapPolygon, "id">;

/** What an area is drawn and exported in — see MapPolygon.color. Blank is the
 *  usual yellow. Mirrors PolygonColor in backend/app/models.py. */
export type PolygonColor = "" | "teal";

/**
 * Teal, the DWY color (DEV-358): CSS teal, #008080. A DWY pin's card, its
 * legend chip and its marker are drawn in it, and so is an area made under
 * one — the same teal the export writes (KML_TEAL in backend/app/constants.py),
 * so the driveway and its pin read as one thing in the app and in Google Earth.
 */
export const DWY_TEAL = "#008080";

/** What an area's color draws as on the map, or null for the usual yellow. */
export const polygonColorHex = (color: PolygonColor | undefined): string | null =>
  color === "teal" ? DWY_TEAL : null;

/**
 * What colour a path is drawn and exported in, picked before it is traced.
 *
 * A key from the same palette an OTHER pin picks from ("ylw", "blue", …), so a
 * line and the pin it belongs to can be given the same colour and read as one
 * thing. The palette itself is the backend's: config.otherPinPresets carries
 * the label and the hex of each key. Mirrors PathColor in backend/app/models.py.
 */
export type PathColor = string;

/** What a path is drawn in when nothing has said otherwise — including one
 *  uploaded from a file, which carries no colour of ours. */
export const DEFAULT_PATH_COLOR: PathColor = "grn";

/** What a path draws as when its colour key is not in the palette — a file
 *  from a future palette, or config that arrived without presets. */
const PATH_FALLBACK_HEX = "#2ecc71";

/**
 * What a path colour draws as on the map: the palette's own hex, the same one
 * the OTHER pin of that colour wears on its card.
 *
 * Shared rather than kept in the map, because the tool menu offers a swatch of
 * each colour and a swatch that did not match the line it draws would be worse
 * than no swatch at all.
 */
export function pathLineHex(color: PathColor, presets: OtherPreset[]): string {
  return presets.find((preset) => preset.key === color)?.hex ?? PATH_FALLBACK_HEX;
}

/**
 * An open line drawn on the map — Google Earth's "Add Path".
 *
 * A polygon's ring closes and encloses an area; a path does neither. It is a
 * route, a kerb line, a run of cable: two points make one, and the last never
 * joins back to the first.
 */
export interface MapPath {
  /** Client-side id for React keys and overlay reconciliation (not sent to the backend). */
  id: string;
  name: string;
  points: LatLon[];
  /** The palette key picked in the tool menu when the line was traced. Unlike
   *  `id` this does reach the backend: it is which LineStyle the exported
   *  placemark points at. */
  color: PathColor;
  /** Folder path this line sat in in the file it was uploaded from. Carried
   *  into the export so a client gets their own folder tree back. Empty for
   *  paths drawn in the app. */
  sourceFolder: string[];
  /** See Pin.visible. */
  visible?: boolean;
  /** See Pin.placed. */
  placed?: boolean;
  /** Explicit row move: stay directly in the chosen container, overriding automatic grouping. */
  manualPlacement?: boolean;
  /** Explicit parent chosen in Places, independent of camera numbering or geometry. */
  manualParentPinId?: string;
}

/** Path as returned by POST /api/parse (no client id yet). */
export type ServerPath = Omit<MapPath, "id">;

/** Which end of its route a dot is. */
export type RouteEndRole = "beginning" | "ending";

/** One end of a route: where the row's address geocoded to, and what to call
 *  that place on the map. */
export interface RouteEnd {
  at: LatLon;
  /** The location, drawn beside the dot — the street the row named. */
  label: string;
  /** The full address string the row was geocoded from. */
  address: string;
}

/**
 * A route built from one paired beginning/ending row.
 *
 * Deliberately neither pins nor a MapPath, because none of it is the
 * deliverable. The two ends are dots showing where the addresses geocoded to
 * and the line is the drive between them; both exist so an analyst can see
 * where the study points belong. What the client gets back is the ATR pins the
 * route stands along it, and nothing else of the route at all — keeping routes
 * in a list of their own is what guarantees that, since generateKmz() only ever
 * sees pins, polygons, paths and cameras.
 */

/** One ATR pin standing on a route. */
export interface RouteStop {
  /** The pin, by client id. An ordinary ATR pin in the pin list — a stop only
   *  records that this route placed it, and that the route still keeps it in
   *  its slot. */
  pinId: string;
  /** Whether it has been dragged by hand. Until it has, the route holds it in
   *  its own slot as the line is re-driven or another stop is added; after, it
   *  stays where it was put — moving it is a judgement about where the study
   *  belongs, and nothing the route does afterwards gets to overrule it. */
  moved: boolean;
}

export interface MapRoute {
  /** Client-side id for React keys and overlay reconciliation (never exported). */
  id: string;
  /** "Route 001" — the row number, so a pair that failed to geocode leaves a
   *  gap rather than shifting every route after it up one. */
  name: string;
  beginning: RouteEnd;
  ending: RouteEnd;
  /** The drive between the two ends, along the roads. */
  points: LatLon[];
  /**
   * Set when the router could not be had, so some or all of `points` is drawn
   * straight rather than driven (DEV-382): the connector an import falls back
   * to when OSRM is down, or the end a dragged dot stretched out when its
   * re-drive failed. Drawn dashed and said on the route's card, so a fallback
   * never passes for a road-aligned route. Absent on a route that was driven;
   * a later successful re-drive takes it away again.
   */
  straight?: boolean;
  /**
   * The ATR pins this route carries, in order along the line.
   *
   * One to begin with, standing at the middle. Adding more spreads them evenly
   * by driven distance — two sit at the thirds, three at the quarters — so the
   * counters divide the run rather than crowding one end of it. See
   * routeStopPositions.
   *
   * Along the line, and *only* along the line: the order the route's card lists
   * these pins in is the order they stand in the pin list, which the card's rows
   * can be dragged into independently (panelOrder.moveWithinRoute). Reordering
   * these would move pins on the map; reordering those only renumbers them.
   *
   * Empty once every one of them has been deleted, which leaves the route drawn
   * but exporting nothing.
   */
  stops: RouteStop[];
}

/**
 * A camera marked on the map.
 *
 * Deliberately not a Pin: a camera is a piece of field equipment, not a study
 * location, so it carries none of the study type / duration / numbering
 * machinery and never appears in the pin list. It is placed, dragged and
 * deleted on the map, and exports as a point placemark wearing Google Earth's
 * stock movie-camera icon.
 */
export interface MapCamera {
  /** Client-side id for React keys and marker reconciliation (not sent to the backend). */
  id: string;
  name: string;
  /** The pin this camera belongs to, by client id. The export files a camera
   *  under the pin whose number it carries, and that number moves — a pin
   *  retyped from TMC to ATR joins the end of the ATR numbering — so the app
   *  remembers *which* pin rather than only the number, and rewrites the label
   *  whenever that pin is renumbered. Empty for a camera that pairs with no pin:
   *  one placed on an empty map, or one uploaded from a client's file, which
   *  keeps their name. Client-side only, like `id` — the export pairs by name. */
  pinId: string;
  lat: number;
  lon: number;
  /** Folder path this camera sat in in the file it was uploaded from, one entry
   *  per level (["CAM"]). Carried into the export so a client gets their own
   *  folder tree back. Empty for cameras placed in the app. */
  sourceFolder: string[];
  /** See Pin.visible. */
  visible?: boolean;
  /** See Pin.placed. */
  placed?: boolean;
  /** Explicit row move: stay directly in the chosen container, overriding automatic grouping. */
  manualPlacement?: boolean;
  /** Explicit parent chosen in Places, independent of camera numbering or geometry. */
  manualParentPinId?: string;
}

/** Camera as returned by POST /api/parse (no client id, and no pin of ours). */
export type ServerCamera = Omit<MapCamera, "id" | "pinId">;

/**
 * One of Google Earth's stock icons, as the picker offers it.
 *
 * Data, served by GET /api/config out of the backend's own catalogue rather
 * than typed out here as well. Both sides need it — the browser draws the
 * picture, the export writes the href — and a `key` that meant two different
 * pictures would be a file that opens as something other than what was placed.
 */
export interface IconShape {
  /** Stable key. What a placed icon stores, and half of its exported style id. */
  key: string;
  /** What the picker calls it, and what a freshly placed one is named after. */
  label: string;
  /** The picker heading it sits under ("People & traffic"). */
  group: string;
  /** Its file under mapfiles/kml/ ("shapes/man.png"). See `iconShapeUrl`. */
  path: string;
}

/**
 * A Google Earth icon placed on the map.
 *
 * Neither a Pin nor a MapCamera, and for the reason those two are apart from
 * each other: an icon says what is *at* a spot — a crossing, a car park, a
 * school — rather than being a study location or a piece of our equipment. So
 * it carries none of the study type / duration / numbering machinery, never
 * appears in the pin list, and pairs with no pin on export.
 *
 * It is placed, dragged, renamed and deleted on the map, and exports as a point
 * placemark pointing at Google Earth's own artwork, tinted with the colour it
 * was placed in — which is exactly what Google Earth Pro's own Icon picker
 * writes, so the file opens there as the icon it looks like here.
 */
export interface MapIcon {
  /** Client-side id for React keys and marker reconciliation (not sent to the backend). */
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Which stock icon, by IconShape key. */
  shape: string;
  /** What Google Earth multiplies into that icon's artwork, from the same
   *  palette an OTHER pin and a path pick from. White leaves the artwork as its
   *  designer drew it, which is Google Earth's own default. */
  color: string;
  /** Folder path this icon sat in in the file it was uploaded from, one entry
   *  per level. Carried into the export so a client gets their own folder tree
   *  back. Empty for icons placed in the app, which are filed together. */
  sourceFolder: string[];
  /** See Pin.visible. */
  visible?: boolean;
  /** See Pin.placed. */
  placed?: boolean;
  /** Explicit row move: stay directly in the chosen container, overriding automatic grouping. */
  manualPlacement?: boolean;
  /** Explicit parent chosen in Places, independent of camera numbering or geometry. */
  manualParentPinId?: string;
}

/** Icon as returned by POST /api/parse (no client id yet). */
export type ServerIcon = Omit<MapIcon, "id">;

/**
 * A region: a key and what to call it, and nothing that varies by one.
 *
 * It deliberately carries no output filename template: that convention is one
 * and the same everywhere (AppConfig.defaultFilenameTemplate), so switching
 * region cannot introduce a second one. Nor does it carry ATR count types any
 * more — DEV-355 replaced those per-region lists with the study checkboxes
 * every region shows, so a region no longer decides how a pin is named at all.
 * And no longer South Central's red/green speed toggle: every ATR pin in every
 * region picks its own color now (DEV-357, see Pin.atrColorKey).
 */
export interface RegionInfo {
  key: string;
  label: string;
}

export interface OtherPreset {
  key: string;
  label: string;
  hex: string;
}

/**
 * Which form an export is written in.
 *
 * KMZ and KML are the same document — a KMZ is the KML zipped up as doc.kml,
 * which is what Google Earth saves by default and what the app has always
 * produced. A plain KML is for the client whose system reads the file without
 * unzipping it first. A CSV is not a map (DEV-366): it is a table of the pins,
 * one row each, with what is known about where each one is.
 */
export type ExportFormat = "kmz" | "kml" | "csv";

export interface AppConfig {
  version: string;
  googleMapsApiKey: string;
  defaultRegion: string;
  /** The output filename every region starts from and resets to —
   *  "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#". One template for the
   *  whole app, which is why it hangs here and not off a region. */
  defaultFilenameTemplate: string;
  defaultOtherKey: string;
  otherPinPresets: OtherPreset[];
  /** How long each side of a TMC pin's study-area square is, in metres. The
   *  backend's STUDY_AREA_SIDE_M, read here rather than typed out again so
   *  the square is one size everywhere. See studyArea.ts. */
  studyAreaSideMeters: number;
  /** The icon picker's catalogue, in the order it shows them. */
  iconShapes: IconShape[];
  defaultIconShape: string;
  defaultIconColor: string;
  regions: RegionInfo[];
  /** What an export may be written as, and which the picker opens on. Served
   *  rather than typed out here so the browser cannot offer a format the
   *  backend would turn away. */
  exportFormats: ExportFormat[];
  defaultExportFormat: ExportFormat;
}

/**
 * One location out of an uploaded list, in whichever layout it arrived in.
 *
 * A (Street, City, State) row fills the three address fields. A prepped
 * (Location, Coordinates) row puts its Location in `street` — the same field
 * either way: what the row is called, and what it geocodes from if it has to —
 * and carries its coordinates in lat/lon, which is what spares it the geocoder.
 */
export interface CsvRow {
  street: string;
  city: string;
  state: string;
  address: string;
  /** The row's "Custom ID" cell — the client's own reference for the location.
   *  Empty for a file with no such column, and for a row that left it blank. */
  customId: string;
  /** Where the row already says it is, from a "Coordinates" column. Null for a
   *  list without one, which is what sends the row to the geocoder instead. */
  lat: number | null;
  lon: number | null;
  /** The rest of where the row says it is (DEV-366), kept on its pin for the
   *  CSV export: a County column, and the streets — from Main/Secondary/
   *  Tertiary Street columns, or split out of the Street cell. Blank for a
   *  prepped row's Location, which names the place rather than a street. */
  county?: string;
  mainStreet?: string;
  secondaryStreet?: string;
  tertiaryStreet?: string;
}

/**
 * The header block of the standard import template (DEV-359): the label/value
 * rows — Region, Study Type, Date, Client Name, Firm Name, Email Subject,
 * City-State — a location list can open with above its table. Each is the value
 * as the file wrote it, "" when the row is missing or says "null".
 *
 * `regionKey` is the backend's reading of the Region by the client's field
 * mapping: "Florida" is FL_SE, and "" is a name the app has no region for
 * (Midwest, NYC, Nationwide …). What the import makes of the rest — the output
 * filename — is importHeader.ts's.
 */
export interface ImportMetadata {
  region: string;
  regionKey: string;
  studyType: string;
  date: string;
  clientName: string;
  firmName: string;
  emailSubject: string;
  cityState: string;
}

export type RouteLocationRow = CsvRow;

/**
 * The two ends of one route, as a route list gives them.
 *
 * A route list is a row per job, not a row per point: one Main Road, the cross
 * street the count begins at, the cross street it ends at, and the Custom ID,
 * City and State both ends share. The backend splits each row into these two
 * location rows — "Creek Rd & East Dorsey Ln" and "Creek Rd & NY 9G" — so an
 * end reads exactly like any other uploaded location from here on.
 *
 * Both ends carry the row's own id, so unlike the two-file layout this replaced
 * a pair cannot disagree with itself about which job it is.
 */
export interface RoutePair {
  beginning: RouteLocationRow;
  ending: RouteLocationRow;
}

/**
 * A place picked from the map's search: where it is and what it is called.
 *
 * Shown as a temporary marker and nothing more (DEV-379) — held beside the
 * document, never in it, so it is no pin, no row, no undo step, and nothing a
 * save or an export can reach.
 */
export interface PendingPlace {
  lat: number;
  lon: number;
  name: string;
}

/** Profile carried by the auth-server's JWT (NTLM/LDAP validated). */
export interface AuthUser {
  username: string;
  name: string;
  email: string;
}

/** The signed-in Windows user from GET /api/me (JWT verified + LDAP). */
export interface CurrentUser {
  authenticated: boolean;
  /** Full name from Active Directory (e.g. "Gabriel Ayra Reyes"), if found. */
  displayName: string | null;
  /** Windows account name (e.g. "nds-26013"). */
  samAccountName: string | null;
  remoteUser: string | null;
  source: string | null;
  createdBy: string | null;
  email: string;
  distinguishedName: string | null;
  memberOf: string[];
}

/**
 * My Places on the wire — the analyst's own work as the server keeps it.
 *
 * The map document minus the routes, which are working drawings for a pair of
 * uploaded lists that nothing stored could rebuild. Mirrors MyPlacesDocument in
 * backend/app/models.py; the two are one shape, and the column stores it in
 * exactly this form so there is no second format to keep in step.
 */
export interface MyPlacesDocument {
  pins: Pin[];
  polygons: MapPolygon[];
  paths: MapPath[];
  cameras: MapCamera[];
  icons: MapIcon[];
  /** Uploaded routes. Kept now, unlike the first cut of this: a route list is a
   *  file in the panel like any other, and keeping the row while losing the
   *  routes under it would leave a folder over nothing. */
  routes: MapRoute[];
  region: string;
  /**
   * The file rows kept under My Places — name, and the client ids each one
   * brought. Folders over the items above, not copies of them, so restoring
   * puts the same items back under the same names.
   */
  files: MyPlacesFile[];
  /** The folders the analyst made under My Places, nesting and all. */
  folders: MyPlacesFolder[];
  /**
   * The analyst's own names for the TMC, ATR, DWY and OTHER folders.
   *
   * The one field here that is not scoped to My Places: those folders belong
   * to the document rather than to either heading, and this row is the only
   * place their names are kept. Absent for a document written before they
   * could be renamed, which is a document where every one of them is called
   * after its type.
   */
  studyFolders?: StudyFolderNames;
}

/**
 * One of the folders the export makes inside a container — a type folder
 * ("ATR"), a client's own ("Points/North") or a trailing one ("Polygons") —
 * by its role and its path, which renaming it leaves alone. What an
 * analyst's folder made inside one of those names it by. Mirrors
 * ArrangedFolderRef in backend/app/models.py.
 */
export interface ArrangedFolderRef {
  role: "client" | "type" | "trailing";
  path: string[];
}

/** One kept folder, as the server stores it. Mirrors places.PlaceFolder minus
 *  `home`, which is implied the way a file's is. */
export interface MyPlacesFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  /** Client ids of the items filed in it. */
  items?: string[];
  /** The folder of its parent's arrangement it was made inside, if any. */
  within?: ArrangedFolderRef | null;
}

/** One kept file row, as the server stores it. Mirrors places.PlaceFile minus
 *  `home`, which is implied: everything in this document is under My Places. */
export interface MyPlacesFile {
  id: string;
  name: string;
  openedAt: number;
  items: string[];
  /** The folder it was dragged into, if any. */
  parentId?: string | null;
}

/** What GET /api/my-places answers. See `saved` — it is not the same question
 *  as "is the document empty", and confusing the two would put back work
 *  somebody deliberately cleared. */
export interface MyPlaces {
  saved: boolean;
  document: MyPlacesDocument | null;
}

/**
 * One folder of the analyst's tree, as the export writes it — a folder made
 * in the Places panel or an uploaded file's row, each a <Folder> named after
 * it. Mirrors ExportNode in backend/app/models.py. Listed parent before
 * child, in the order the panel shows them; `parent` is another node's key,
 * or "" for the document itself.
 */
export interface ExportNode {
  key: string;
  name: string;
  parent: string;
  /** The folder of the parent's arrangement it was made inside — written in
   *  that folder while the parent still has one. Absent is directly in the
   *  parent. */
  within?: ArrangedFolderRef;
}

/** An exported item: the thing itself, which node of the tree it is filed in
 *  ("" for the document), and whether its row is ticked. */
export type Exported<T> = T & { container: string; visible: boolean };

/**
 * What POST /api/generate is handed: the items to write, each saying where it
 * is filed and whether it is showing, and the tree they are filed in. The
 * file comes back arranged exactly as the Places panel shows it — see
 * arrangement.ts, and kmz_builder.py on the other side.
 */
export interface ExportRequest {
  pins: Exported<Pin>[];
  polygons: Exported<MapPolygon>[];
  paths: Exported<MapPath>[];
  cameras: Exported<MapCamera>[];
  icons: Exported<MapIcon>[];
  nodes: ExportNode[];
  /** What the app's own TMC, ATR, DWY and OTHER folders are called in this file —
   *  resolved names, not the analyst's overrides, because they are worked out
   *  over the whole document while only part of it may be being written (see
   *  naming.studyFolderNames). */
  studyFolders: Record<StudyFolderType, string>;
  region: string;
  fileName: string;
  format: ExportFormat;
}

export const TYPE_ACCENTS: Record<PinType, string> = {
  TMC: "#FFD700",
  ATR: "#e05555",
  DWY: DWY_TEAL,
  OTHER: "#8E44AD",
  // Unclassified pins wear the color they were uploaded with; this is only the
  // fallback for a file whose icon we couldn't place.
  SOURCE: "#8a93a6",
};

/** Google Earth's own default pushpin — what an unrecognized icon falls back to. */
export const SOURCE_FALLBACK_KEY = "ylw";

/** How a study type is written in prose ("Set 60 pins to unassigned"). */
export const TYPE_LABELS: Record<PinType, string> = {
  TMC: "TMC",
  ATR: "ATR",
  DWY: "DWY",
  OTHER: "OTHER",
  SOURCE: "unassigned",
};

/**
 * The pushpins an ATR pin can wear (DEV-357): Google Earth's stock red, green
 * and purple, by the keys the export's styles are looked up by. Mirrors
 * ATR_PIN_STYLES in backend/app/constants.py.
 */
export type AtrColorKey = "red" | "grn" | "purple";

export interface AtrColor {
  key: AtrColorKey;
  /** What its Pin color swatch is called. */
  label: string;
  /** What the swatch and the pin's card are drawn in: close to the pushpin,
   *  and for red and green the same shades ATR cards have always worn. */
  hex: string;
  /** The study option this is the color of. */
  study: AtrStudyOption;
}

/**
 * The ATR colors, in the order the Pin color swatches offer them — which is
 * also the order they are claimed in when more than one study is ticked.
 * Speed comes first because a speed count is set up differently in the field,
 * so a pin collecting it has to read as one whatever else it collects.
 */
export const ATR_COLORS: readonly AtrColor[] = [
  { key: "grn", label: "Green", hex: "#3db87a", study: "atrSpeed" },
  { key: "red", label: "Red", hex: "#e05555", study: "atrVolume" },
  { key: "purple", label: "Purple", hex: "#8e44ad", study: "atrClass" },
];

/** What an ATR pin wears until something says otherwise: every new ATR pin,
 *  and one with none of its studies ticked. Red, which is what every ATR pin
 *  was before there was a choice. */
export const DEFAULT_ATR_COLOR: AtrColorKey = "red";

const isAtrColorKey = (value: unknown): value is AtrColorKey =>
  ATR_COLORS.some((color) => color.key === value);

/**
 * The color an ATR pin's ticked study options call for — what ticking or
 * unticking one of them sets the pin to. Speed wins over everything, Volume
 * over Class, and nothing ticked is red:
 *
 *   Volume Class Speed → green     Speed  → green
 *   Volume Speed       → green     Volume → red
 *   Class Speed        → green     Class  → purple
 *   Volume Class       → red       none   → red
 *
 * "More than 2 lanes" has no say: it describes the road, not the count.
 */
export function atrColorForStudy(p: Pick<Pin, AtrStudyOption>): AtrColorKey {
  return ATR_COLORS.find(({ study }) => p[study])?.key ?? DEFAULT_ATR_COLOR;
}

/** A pin as a build from before DEV-357 kept it: no color of its own, and
 *  South Central's "speed requested" flag, which turned the pin green. */
type LegacyAtrPin = Pin & { speedRequest?: unknown };

/**
 * The color an ATR pin is wearing — its own `atrColorKey`, read through one
 * door so the map, the card and the swatches cannot disagree. A pin written
 * before ATR colors existed still draws as it did: green where it carries the
 * old speed flag, red everywhere else.
 */
export function atrPinColor(pin: Pin): AtrColorKey {
  if (isAtrColorKey(pin.atrColorKey)) return pin.atrColorKey;
  return (pin as LegacyAtrPin).speedRequest === true ? "grn" : DEFAULT_ATR_COLOR;
}

/** What an ATR color draws as on a card and a swatch. */
export function atrColorHex(key: AtrColorKey): string {
  return ATR_COLORS.find((color) => color.key === key)?.hex ?? TYPE_ACCENTS.ATR;
}

/**
 * A pin with its ATR color settled, for one arriving from storage an older
 * build wrote — this browser's Temporary Places, or a server that has not
 * caught up yet. It keeps the color it was showing (see atrPinColor) and sheds
 * the old flag, which has said all it had to say. The very same pin back when
 * there is nothing to settle.
 */
export function withAtrColor(pin: Pin): Pin {
  const legacy = pin as LegacyAtrPin;
  if (isAtrColorKey(pin.atrColorKey) && !("speedRequest" in legacy)) return pin;
  const settled: LegacyAtrPin = { ...pin, atrColorKey: atrPinColor(pin) };
  delete settled.speedRequest;
  return settled;
}

/** The app's id factory. Exported because a document restored from the server
 *  may carry rows written before ids were stored, and those need one to be
 *  drawn or keyed at all. */
export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `pin-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function newPin(
  lat: number,
  lon: number,
  origName: string,
  defaultOtherKey: string,
): Pin {
  return {
    id: newId(),
    lat,
    lon,
    origName,
    type: "TMC",
    label: "",
    customId: "",
    nameOverride: "",
    // No count until somebody gives one: an empty box, rather than a 1 the
    // export would report as one person assigned to the location.
    persons: null,
    cameraCount: null,
    locationNotes: "",
    tmcDuration: "",
    // Every study option starts unticked, so a new ATR pin is simply "ATR-001"
    // until an analyst says what is being counted there.
    atrVolume: false,
    atrClass: false,
    atrSpeed: false,
    atrLarge: false,
    atrColorKey: DEFAULT_ATR_COLOR,
    otherColorKey: defaultOtherKey,
    otherSuffix: "",
    sourceName: "",
    sourceColorKey: "",
    sourceFolder: [],
    description: "",
  };
}

/**
 * Switch a pin to another study type, dropping the settings that belonged to
 * the old one. The label and name override are cleared so the name falls back
 * to the new type (an ATR pin left named "asd-1" would still export that way);
 * the duration / study-option / suffix fields are cleared for the same reason.
 * The ATR color goes with the study options it follows: a pin becoming ATR
 * starts at the color its options call for — red, like any new ATR pin — and
 * only a pin that stays ATR (the bulk "set to ATR" run over pins that already
 * are) keeps the one it had.
 * `otherColorKey` survives — it is only a color preference, and OTHER needs
 * a valid key whenever the pin comes back to that type. So does everything the
 * pin was uploaded with (name, color, folder, description): that is where the
 * pin came from, which no amount of classifying changes — a client's pin keeps
 * the client's name until somebody deliberately types a new one. And so do the
 * location details every type shares — camera and person counts and the notes
 * (DEV-365): they describe the place, not the study done there.
 */
export function retypePin(pin: Pin, type: PinType, defaultOtherKey: string): Pin {
  const study = {
    atrVolume: type === "ATR" && pin.atrVolume,
    atrClass: type === "ATR" && pin.atrClass,
    atrSpeed: type === "ATR" && pin.atrSpeed,
    atrLarge: type === "ATR" && pin.atrLarge,
  };
  return {
    ...pin,
    type,
    label: "",
    nameOverride: "",
    tmcDuration: type === "TMC" ? pin.tmcDuration : "",
    ...study,
    atrColorKey:
      type === "ATR" && pin.type === "ATR" ? atrPinColor(pin) : atrColorForStudy(study),
    otherSuffix: type === "OTHER" ? pin.otherSuffix : "",
    otherColorKey: pin.otherColorKey || defaultOtherKey,
  };
}

export function preferAppNameForClassifiedImport(pin: Pin, appName: string): Pin {
  if (pin.type === "SOURCE" || !pin.sourceName.trim()) return pin;
  return { ...pin, nameOverride: appName };
}

export function withClientId(pin: ServerPin): Pin {
  return withLocationDetails(
    withAtrColor({
      ...pin,
      otherSuffix: pin.otherSuffix ?? "",
      customId: pin.customId ?? "",
      nameOverride: pin.nameOverride ?? "",
      sourceName: pin.sourceName ?? "",
      sourceColorKey: pin.sourceColorKey ?? "",
      sourceFolder: pin.sourceFolder ?? [],
      description: pin.description ?? "",
      id: newId(),
    }),
  );
}

/**
 * What an unlabelled shape is called: the name Google Earth gives one drawn in
 * its own editor, and the name the export writes for every one of ours. The app
 * uses it too, so a shape is called here what the client will see it called.
 * Mirrors POLYGON_EXPORT_NAME / PATH_EXPORT_NAME in backend/app/kmz_builder.py.
 */
export const POLYGON_NAME = "Untitled Polygon";
export const PATH_NAME = "Untitled Path";

/** A freshly drawn polygon: a client id plus its clicked boundary ring. */
export function newPolygon(ring: LatLon[], name: string): MapPolygon {
  return { id: newId(), name, ring };
}

/** Attach a client id to a polygon parsed from an uploaded KMZ/KML. */
export function withPolygonClientId(polygon: ServerPolygon): MapPolygon {
  return { ...polygon, id: newId() };
}

/** A freshly traced path from its clicked points, in the colour the tool was
 *  armed with. */
export function newPath(
  points: LatLon[],
  name: string,
  color: PathColor = DEFAULT_PATH_COLOR,
): MapPath {
  return { id: newId(), name, points, color, sourceFolder: [] };
}

/** Attach a client id to a path parsed from an uploaded KMZ/KML. It comes in
 *  as editable as one drawn here (DEV-380): a file exported and opened again
 *  is still the analyst's own work. */
export function withPathClientId(path: ServerPath): MapPath {
  return {
    ...path,
    color: path.color ?? DEFAULT_PATH_COLOR,
    sourceFolder: path.sourceFolder ?? [],
    id: newId(),
  };
}

/** A freshly placed camera at a clicked point, under the pin it was placed at
 *  (blank when there was no numbered pin near enough to belong to). */
export function newCamera(lat: number, lon: number, name: string, pinId = ""): MapCamera {
  return { id: newId(), name, pinId, lat, lon, sourceFolder: [] };
}

/** Attach a client id to a camera parsed from an uploaded KMZ/KML. It belongs to
 *  no pin of ours: it is the client's, and it keeps the name they gave it. */
export function withCameraClientId(camera: ServerCamera): MapCamera {
  return { ...camera, sourceFolder: camera.sourceFolder ?? [], pinId: "", id: newId() };
}

/** A freshly placed icon at a clicked point, in the shape and colour armed. */
export function newIcon(
  lat: number,
  lon: number,
  name: string,
  shape: string,
  color: string,
): MapIcon {
  return { id: newId(), name, lat, lon, shape, color, sourceFolder: [] };
}

/** Attach a client id to an icon parsed from an uploaded KMZ/KML. */
export function withIconClientId(icon: ServerIcon): MapIcon {
  return { ...icon, sourceFolder: icon.sourceFolder ?? [], id: newId() };
}

/** A freshly imported route, from its two geocoded ends, the line driven
 *  between them, and the ATR pin standing at that line's middle. `straight`
 *  when that line is the straight fallback rather than a drive. */
export function newRoute(
  name: string,
  beginning: RouteEnd,
  ending: RouteEnd,
  points: LatLon[],
  pinId: string,
  straight = false,
): MapRoute {
  return {
    id: newId(),
    name,
    beginning,
    ending,
    points,
    ...(straight ? { straight: true } : {}),
    stops: [{ pinId, moved: false }],
  };
}

/**
 * The national pricing map: company reference geometry drawn under the user's
 * work, parsed from the KMZ in national_pricing_map/ by GET /api/reference-layer.
 *
 * Deliberately not a MapPolygon/MapPath: those are the user's map — editable,
 * undoable, exported. Nothing in this layer is any of those things, and keeping
 * the types apart is what guarantees it. It cannot reach the export because
 * generateKmz() only ever sees pins, polygons, paths and cameras.
 */
export interface ReferenceStyle {
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  fillColor?: string;
  fillOpacity?: number;
  icon?: string;
  iconScale?: number;
  /** Google Earth's LabelStyle scale 0 — placed, but its name is not drawn. */
  hideLabel?: boolean;
}

/** [lon, lat], the order KML writes and the backend passes straight through. */
export type ReferencePoint = [number, number];

interface ReferenceFeatureBase {
  name?: string;
  /** Folder path from the KML tree, outermost first. */
  folder?: string[];
  /**
   * Each of those folders' own number in the file, in step with `folder`.
   * What tells two sibling folders of the same name apart — the real map has
   * a pair — so the Layers panel's tree is keyed on these, not on the names.
   * Absent from a layer a browser cached before they were served.
   */
  folderIds?: number[];
  /**
   * Which <Placemark> the geometry came from, numbered through the file. The
   * pieces of one MultiGeometry placemark share it, and are one row of the
   * tree. Absent where `folderIds` is.
   */
  placemark?: number;
  style?: ReferenceStyle;
}

export type ReferenceFeature =
  | (ReferenceFeatureBase & { kind: "point"; at: ReferencePoint })
  | (ReferenceFeatureBase & { kind: "line"; path: ReferencePoint[] })
  | (ReferenceFeatureBase & { kind: "polygon"; rings: ReferencePoint[][] });

export interface ReferenceLayer {
  /** The KML document's own title — or the file's name, when it has none. */
  name: string;
  fileName: string;
  /** The source file's mtime — what "updated" means for a swapped-in KMZ. */
  updatedAt: number;
  features: ReferenceFeature[];
}

/** Google Earth stock pushpin, used for both the live map and the exported KMZ. */
export function pushpinUrl(key: string): string {
  return `https://maps.google.com/mapfiles/kml/pushpin/${key}-pushpin.png`;
}

/**
 * Google Earth's stock movie-camera shape — the icon the Icon picker in Google
 * Earth Pro offers, and the one the backend writes into the export, so a camera
 * looks the same on our map as it does when the KMZ is opened there.
 *
 * https here where the KML says http: the app is served over https and a plain
 * http image would be refused as mixed content.
 */
export const CAMERA_ICON_URL = "https://maps.google.com/mapfiles/kml/shapes/movies.png";

/**
 * Where one of Google Earth's stock icons is fetched from, given the catalogue
 * path the backend serves ("shapes/man.png").
 *
 * https here where the export writes http, for the reason the camera above
 * does: this is the URL a page served over TLS loads an image from, and the
 * plain-http form would be refused as mixed content. Same file either way.
 */
export function iconShapeUrl(path: string): string {
  return `https://maps.google.com/mapfiles/kml/${path}`;
}

/**
 * What an icon's colour draws as: the palette's own hex, the same one an OTHER
 * pin of that colour wears on its card and a path of it is drawn in.
 *
 * The colour is not painted *beside* the icon but multiplied *into* it, which
 * is what Google Earth does with an IconStyle colour — so white means "the
 * artwork as its designer drew it" and is why an icon placed with no colour in
 * mind still looks like itself.
 */
export function iconTintHex(color: string, presets: OtherPreset[]): string {
  return presets.find((preset) => preset.key === color)?.hex ?? ICON_TINT_NONE;
}

/** Multiplying by white changes nothing — the fallback for a colour that is not
 *  in the palette, which shows the icon rather than hiding it. */
export const ICON_TINT_NONE = "#ffffff";

/**
 * Where a route's dots are drawn — the same two colours the route card wears in
 * the location list, which read them from here so the map and the panel cannot
 * drift apart.
 *
 * Green to magenta rather than the obvious green to red: red belongs to the ATR
 * pushpin, and on a route that means the *middle* of the line, so an ending dot
 * wearing it would put two different reds either side of the one thing the
 * export actually carries. It also takes the green/red pairing off the map,
 * which is the one pairing a red-green colour blindness cannot separate.
 *
 * Magenta and not the violet this used to be: an ending dot sits *on* the blue
 * ROUTE_LINE_COLOR below it, and violet is close enough to that blue to sink
 * into it — which was the whole complaint. Magenta is as far from the
 * beginning's green as violet was, and warm where the line is cool, so the dot
 * reads against the thing it stands on.
 */
export const ROUTE_DOT_COLORS: Record<RouteEndRole, string> = {
  beginning: "#2ecc71",
  ending: "#e6399b",
};

/**
 * The marker id one end of one route answers to.
 *
 * A route's dots share the map's one marker namespace with the pins and the
 * cameras — which is what lets the focus animation pan to any of the three from
 * an id alone — so the convention that keeps them apart lives here, where both
 * the map that names the markers and the panel that asks for one can see it.
 */
export const routeDotId = (routeId: string, role: RouteEndRole): string =>
  `${routeId}:${role}`;

/** The route back out of one of its dot ids — what lets a pass keyed by dot
 *  answer a question asked about the route, such as whether it is hidden. */
export const routeIdOfDot = (dotId: string): string => dotId.split(":")[0];

/** A route's own line. Blue where a path drawn by hand defaults to green: a
 *  path is drawn by hand and is exported, a route is scaffolding and is not, and
 *  nothing on the map should leave the two mistakable for each other. (A user
 *  who picks blue for a path is welcome to — this is the default that keeps them
 *  apart, not a claim on the colour.) */
export const ROUTE_LINE_COLOR = "#3f83e0";

/** The stock pushpin a DWY pin is tinted from. Mirrors DWY_PIN_PUSHPIN in
 *  backend/app/constants.py. */
const DWY_PUSHPIN = "wht";

/**
 * The stock pushpin a pin's marker is drawn from. A DWY pin's is the white one,
 * which pinIconTint then colors teal: Google Earth has no teal pushpin, and
 * white artwork is the one that takes a color cleanly — see pinIconTint.
 */
export function pinIconUrl(pin: Pin, defaultOtherKey: string): string {
  if (pin.type === "SOURCE") return pushpinUrl(pin.sourceColorKey || SOURCE_FALLBACK_KEY);
  if (pin.type === "OTHER") return pushpinUrl(pin.otherColorKey || defaultOtherKey);
  if (pin.type === "TMC") return pushpinUrl("ylw");
  if (pin.type === "DWY") return pushpinUrl(DWY_PUSHPIN);
  return pushpinUrl(atrPinColor(pin));
}

/**
 * The color multiplied into a pin's pushpin, or null for one drawn as it is.
 *
 * Only a DWY pin has one: its white pushpin with teal multiplied in is the
 * exported IconStyle exactly — Google Earth multiplies an IconStyle color
 * into the artwork, and the map bakes the same multiply (see MapCanvas) — so
 * the teal pin on the map is the teal pin the client opens.
 */
export function pinIconTint(pin: Pin): string | null {
  return pin.type === "DWY" ? DWY_TEAL : null;
}

/** Accent color for a pin's card border / legend chip. */
export function pinAccentHex(pin: Pin, presets: OtherPreset[], defaultOtherKey: string): string {
  if (pin.type === "TMC") return TYPE_ACCENTS.TMC;
  if (pin.type === "DWY") return TYPE_ACCENTS.DWY;
  if (pin.type === "ATR") return atrColorHex(atrPinColor(pin));
  if (pin.type === "SOURCE") {
    // Match the marker on the map, so the card and the pin read as one thing.
    return presets.find((p) => p.key === pin.sourceColorKey)?.hex ?? TYPE_ACCENTS.SOURCE;
  }
  const key = pin.otherColorKey || defaultOtherKey;
  return presets.find((p) => p.key === key)?.hex ?? TYPE_ACCENTS.OTHER;
}
