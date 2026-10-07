"""Pydantic models. JSON uses camelCase (frontend), Python uses snake_case."""
from typing import Any, Literal, Optional, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from .constants import (
    ATR_PIN_STYLES,
    DEFAULT_ATR_COLOR,
    DEFAULT_EXPORT_FORMAT,
    DEFAULT_FILENAME_TEMPLATE,
    DEFAULT_ICON_COLOR,
    DEFAULT_ICON_SHAPE,
    DEFAULT_OTHER_KEY,
    DEFAULT_PATH_COLOR,
    DEFAULT_REGION,
    ICON_SHAPE_PATHS,
    KML_POLY_COLORS,
    LOCATION_DETAIL_COLUMNS,
)

# SOURCE is the "not classified yet" state: a pin that came in from a client's
# own KMZ/KML and still wears that file's name, pushpin color and folder. It
# stays that way until an analyst picks a study type for it. DWY is a driveway
# count (DEV-358): a teal pin with a name and nothing else to set.
PinType = Literal["TMC", "ATR", "DWY", "OTHER", "SOURCE"]
RegionKey = Literal["NOCAL", "SOCAL", "FL_SE", "NE_MIDATL", "SOUTH_CENTRAL"]
OtherColorKey = Literal["ylw", "blue", "grn", "red", "purple", "pink", "ltblu", "wht"]
# Which stock pushpin an ATR pin wears — keys of ATR_PIN_STYLES in constants.py.
AtrColorKey = Literal["red", "grn", "purple"]
# What color an area is drawn and exported in: blank for the study-area yellow
# every area has always been, or teal, which an area made under a DWY pin takes
# on (DEV-358). Keys KML_POLY_COLORS in constants.py.
PolygonColor = Literal["", "teal"]
# What color a path was drawn in: the same palette an OTHER pin picks from, so a
# line and the pin it belongs to can be given the one color. Keys KML_PATH_COLORS
# in constants.py, which is what each becomes in the exported file.
PathColor = OtherColorKey
# Which of Google Earth's stock icons a placed marker wears, by ICON_SHAPES key.
# A plain str rather than a Literal of every key in that catalogue: the
# catalogue is data, it will grow, and spelling it out twice is a rename waiting
# to go wrong. MapIcon validates the value against it instead — see below, and
# note the key reaches the exported file as part of a style id, so an unknown
# one has to be turned away rather than written out.
IconShape = str
# And what Google Earth multiplies into that icon's artwork: the same palette an
# OTHER pin and a path pick from, keying KML_ICON_COLORS in constants.py.
IconColor = OtherColorKey
# Which form an export is asked for in — the map zipped or plain, or the table
# of pins (DEV-366) — keying EXPORT_MEDIA_TYPES in constants.py. A Literal
# rather than a plain str because the value picks the extension and the media
# type of a file being handed to a browser.
ExportFormat = Literal["kmz", "kml", "csv"]
# Which way a street runs at a location (DEV-385): north–south or east–west.
StreetDirection = Literal["NS", "EW"]
# Where an ATR count stands relative to its secondary street (DEV-385) — "Just
# North of" … "Just West of" on the card — or blank while nobody has said.
StreetPosition = Literal["", "north", "south", "east", "west"]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Placemark(CamelModel):
    """What every kind of thing on the map shares with a KML placemark.

    `visible` is the placemark's checkbox, as Google Earth keeps it: the file
    says whether each one opens ticked. On the way in it is what the uploaded
    file said, folder and all — a placemark in an unticked folder is unticked
    — and on the way out it is what the Places panel shows, so a map that was
    tidied down to the rows worth seeing opens in Google Earth the same way.
    In between, the panel's own state is the truth and this is not consulted.

    `placed` says the analyst filed the thing by hand — dragged it into a
    folder or file, or made it with one picked — so the export's arrangement
    keeps it in the folder it is in: an area that would otherwise be written
    under the pin it encloses in some other folder stays put, and pairs only
    with what shares its folder. Kept with the item, so it survives a
    sign-out with the filing it protects.
    """

    visible: bool = True
    placed: bool = False
    # Explicit item move overrides both pairing and default folder grouping.
    manual_placement: bool = False
    manual_parent_pin_id: str = ""


class LatLon(CamelModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class PlaceDetails(CamelModel):
    """Where a location is, in words (DEV-366): the columns the CSV export
    writes beside a pin's coordinates. Blank is a part nobody knows.

    Up to three streets, because a count location is usually a junction — "Main
    St & Oak Ave" is a main street and a secondary one — and a few junctions
    have a third road in them. State is written as its abbreviation ("GA").
    """

    city: str = ""
    county: str = ""
    state: str = ""
    main_street: str = ""
    secondary_street: str = ""
    tertiary_street: str = ""


class PlaceLookup(PlaceDetails):
    """What the browser found out about one coordinate, for the CSV export.

    Asked of Google's geocoder (city, county, state) and of the road network
    (the streets meeting there) when a pin's own details leave something out —
    a pin imported by its coordinates alone, dropped on the map, or brought in
    from a client's KMZ. `at` is the coordinate that was asked about: the answer
    is about that point, not about the pin, so a pin dragged somewhere else no
    longer has one (see Pin.place_details) and the next CSV export asks again.
    """

    at: LatLon


class Pin(Placemark):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    orig_name: str = "Pin"
    type: PinType = "TMC"
    # Optional free-text label — replaces the TMC/ATR/DWY/OTHER prefix in the
    # generated name; the -001, -002… suffix is always appended.
    label: str = ""
    # The client's own reference for this location, read from the "Custom ID"
    # column of an uploaded location list. When set it follows the app's own
    # number after a space — "TMC-001 ABC-12345" — tagging the pin rather than
    # numbering it, so the pin still takes its place in the counter's run and
    # reordering the list still renumbers it.
    custom_id: str = ""
    # Full export-name override. When non-blank it is used verbatim as the
    # pin's name, bypassing the auto-composed "<label|type>-NNN …" entirely.
    name_override: str = ""
    # Location details every study type shares (DEV-365): how many people and
    # how many cameras are assigned to the location — whole numbers, 0 or more,
    # or None while nobody has given one — and the analyst's own notes about
    # it, line breaks and all. The person count was TMC's own Persons field
    # first; none of them reaches the name (the TMC name dropped its
    # "(2 PERSON)" in DEV-367). Written into the export's
    # metadata like every other field here, so a re-uploaded file brings them
    # back; see location_details for what the CSV export calls them.
    persons: Optional[int] = Field(default=None, ge=0)
    camera_count: Optional[int] = Field(default=None, ge=0)
    location_notes: str = ""
    # Where the location is in words, as the list it was imported from gave it
    # (DEV-366): the row's City and State, a County column when it has one, and
    # the streets its Street cell names. Blank throughout for a pin that came
    # from anywhere else. What the client wrote is what the CSV export writes;
    # `place_lookup` only fills in what this leaves blank — see place_details.
    place: PlaceDetails = Field(default_factory=PlaceDetails)
    # What the browser looked up about the pin's coordinate for the CSV export,
    # or None while nothing has been. Kept, so the next export — and the next
    # session — need not ask again while the pin stays where it is.
    place_lookup: Optional[PlaceLookup] = None
    # How an ATR pin places itself by its streets (DEV-385): which way its main
    # street runs, its cross streets taking the other direction, and where the
    # count stands against the secondary street. The browser writes the pin's
    # street description from these — "Charlotte Rd (NS) Just East of Shirley
    # Ave (EW)" — and nothing here reads them; they are kept so My Places and
    # an exported file bring the analyst's choices back. A TMC pin's main
    # street is NS by rule whatever this says, and a DWY or OTHER pin's streets
    # carry no directions.
    main_street_direction: StreetDirection = "NS"
    secondary_street_position: StreetPosition = ""
    # Whether "+ Tertiary St" is pressed on an ATR pin's card (and × not since),
    # which on its own puts the count "between" its secondary and tertiary
    # streets, named or not yet. A pin whose import named a tertiary street is
    # between them without it.
    tertiary_street_added: bool = False
    # TMC fields
    tmc_duration: str = ""
    # ATR fields. What is being measured at this counter, as three independent
    # options in place of the region-specific "count type" list and free-text
    # duration they replace (DEV-355). Ticking them is all there is to it: the
    # name spells them out in one fixed order, so two counters doing the same
    # study read the same way whichever region the map is for.
    atr_volume: bool = False
    atr_class: bool = False
    atr_speed: bool = False
    # More than 2 lanes, which reaches the name as a trailing "(Large)". Not one
    # of the study options: it describes the road rather than the count, so it
    # is chosen apart from the three above and written last, in brackets,
    # whatever else is ticked.
    atr_large: bool = False
    # Which stock pushpin this ATR pin wears: red, green or purple (DEV-357).
    # Set in the browser — from the study options as they are ticked, or picked
    # by hand — and only read here, to pick the pin's style on export. Never
    # part of the name: two counters doing the same study read the same,
    # whatever color either of them wears.
    atr_color_key: AtrColorKey = DEFAULT_ATR_COLOR
    # OTHER fields
    other_color_key: OtherColorKey = DEFAULT_OTHER_KEY
    # Optional suffix override for OTHER pins. Blank keeps the automatic
    # zero-padded counter, preserving the original behavior by default.
    other_suffix: str = Field(default="", max_length=40)
    # Fields carried over from an uploaded third-party file, so an import that
    # nobody has edited exports as the same document it arrived as.
    # The placemark's name in the file it came from. Non-blank means "this pin
    # is the client's", and it is the pin's name — through a study type change
    # and all — until somebody types a name_override over it. Blank for pins
    # created in the app, which compose their name from type and label.
    source_name: str = ""
    # Stock pushpin color the pin had in the uploaded file ("red", "wht", …).
    # Blank when the file used an icon we don't recognize.
    source_color_key: OtherColorKey | Literal[""] = ""
    # Folder path the pin sat in, one element per level (["North Points"]).
    # A list, not a joined string, because a Google Earth folder name is free
    # text and routinely contains whatever separator we might have picked.
    # Empty for pins created in the app, which are filed by study type instead.
    source_folder: list[str] = Field(default_factory=list)
    # The placemark's <description>, round-tripped verbatim. Not editable in
    # the app — it is the client's note about the location, not ours.
    description: str = ""

    @model_validator(mode="before")
    @classmethod
    def _settle_atr_color(cls, data: Any) -> Any:
        """Give a pin saved before ATR colors existed the color it already wore.

        Until DEV-357 an ATR pin was red, or green where South Central's "speed
        requested" toggle had been ticked — a `speedRequest` flag that older
        exports, My Places rows and requests from an older tab still carry.
        Read here, the one door all of those come in by, so such a pin keeps
        its color until an analyst picks another. A color this build does not
        know is settled the same way rather than refused: the row is somebody's
        saved work, and turning it away over a pushpin would lose all of it.
        """
        if not isinstance(data, dict):
            return data
        key = "atrColorKey" if "atrColorKey" in data else "atr_color_key"
        color = data.get(key)
        if isinstance(color, str) and color in ATR_PIN_STYLES:
            return data
        legacy = data.get("speedRequest", data.get("speed_request"))
        return {**data, key: "grn" if legacy is True else DEFAULT_ATR_COLOR}

    @model_validator(mode="before")
    @classmethod
    def _settle_person_count(cls, data: Any) -> Any:
        """Clear the person count a pin saved before DEV-365 never really had.

        Until then only a TMC pin had a Persons field, yet every pin stored a
        count: the 1 it was made with, which is all an ATR, DWY, OTHER or
        unassigned pin could ever hold. Now that every type shows a Person
        count, that 1 would read as one person assigned to the location, and
        go out to the CSV export as one. Such a pin is known by having no camera
        count at all, which every pin has carried since. A TMC pin keeps its
        count, which was the analyst's to set.
        """
        if not isinstance(data, dict):
            return data
        if "cameraCount" in data or "camera_count" in data:
            return data
        if data.get("type", "TMC") == "TMC" or data.get("persons") != 1:
            return data
        return {**data, "persons": None}

    @field_validator("main_street_direction", mode="before")
    @classmethod
    def _known_street_direction(cls, value: Any) -> Any:
        """A direction this build does not know is NS, rather than a refusal:
        the pin is somebody's saved work, and a My Places row turned away over
        one of its streets would be all of it lost."""
        return value if value in get_args(StreetDirection) else "NS"

    @field_validator("secondary_street_position", mode="before")
    @classmethod
    def _known_street_position(cls, value: Any) -> Any:
        """A position this build does not know is no position, for the reason
        an unknown direction is NS."""
        return value if value in get_args(StreetPosition) else ""

    @field_validator("tertiary_street_added", mode="before")
    @classmethod
    def _known_tertiary_added(cls, value: Any) -> Any:
        """Anything but a plain true or false is false, for the same reason."""
        return value if isinstance(value, bool) else False

    def location_details(self) -> dict[str, str]:
        """This pin's location details as the CSV export's cells (DEV-365).

        Keyed by column heading — Location Notes, No. of Cam, No. of Person —
        in that order. A count nobody gave is blank rather than a 0: "no
        cameras here" and "not said yet" are different answers, and the export
        writes the second as "null". The notes go exactly as typed, line breaks
        and all.
        """
        cells: dict[str, str] = {}
        for field, heading in LOCATION_DETAIL_COLUMNS.items():
            value = getattr(self, field)
            cells[heading] = "" if value is None else str(value)
        return cells

    def place_details(self) -> PlaceDetails:
        """Where this pin is in words, as the CSV export writes it (DEV-366).

        What its import said first, part by part: a client's own City or
        County is theirs to call it, whatever a geocoder thinks. Whatever that
        leaves blank comes from the lookup — but only a lookup made for where
        the pin is now. One made before it was dragged is about somewhere else,
        and is left out rather than trusted.

        The streets go together rather than one by one. "Oak Ave" imported as
        the only street and "Main St & Oak Ave" looked up would otherwise come
        out as Oak Ave, Oak Ave; so an import that names any street names all of
        them, and the lookup's streets are used only when it names none.
        """
        lookup = self.place_lookup
        if lookup is None or (lookup.at.lat, lookup.at.lon) != (self.lat, self.lon):
            return self.place
        own = self.place
        streets = (own.main_street, own.secondary_street, own.tertiary_street)
        if not any(streets):
            streets = (lookup.main_street, lookup.secondary_street, lookup.tertiary_street)
        return PlaceDetails(
            city=own.city or lookup.city,
            county=own.county or lookup.county,
            state=own.state or lookup.state,
            main_street=streets[0],
            secondary_street=streets[1],
            tertiary_street=streets[2],
        )


class MapPolygon(Placemark):
    """A polygon's outer boundary, carried through for display on the map.

    Polygons are the study-area square the app draws round a TMC or DWY pin,
    an area drawn by hand (the QGIS-style draw tool), or one parsed from an
    uploaded KMZ/KML. All three are editable on the map and passed through ring
    for ring on generate, so a draw/upload → edit → export round-trip preserves
    them.
    """
    name: str = ""
    ring: list[LatLon]
    # The pin this polygon is the study area of, by client id: set on the
    # square the app makes when a pin becomes TMC or DWY, blank on everything
    # else.
    # The export writes a linked square directly after its pin, wherever the
    # pin has since been dragged or the square resized to, rather than working
    # out which pin it happens to enclose; the browser uses the same link to
    # move, hide and delete it with the pin (frontend/src/studyArea.ts). Blank
    # for an area drawn by hand and for one carried in from an upload — an
    # older export's squares arrive as ordinary polygons and stay that way.
    pin_id: str = ""
    # Blank for the yellow every area is written in, or "teal": a DWY pin's
    # own square, and an area made under a DWY pin, take the pin's color
    # (DEV-358). Set in the browser when the area is made and only written
    # here, so the export needs no idea of which pin an area belongs to to
    # color it — and an area keeps its color through a round trip, read back
    # off the style it was written in.
    color: PolygonColor = ""

    @field_validator("color", mode="before")
    @classmethod
    def _known_color(cls, value: Any) -> Any:
        """A color this build does not know is the yellow, rather than a refusal.

        The same bargain an ATR pin's color makes: the area is somebody's saved
        work, and a My Places row turned away over the color of one of its areas
        would be all of it lost.
        """
        return value if isinstance(value, str) and value in KML_POLY_COLORS else ""


class MapPath(Placemark):
    """An open line drawn on the map — Google Earth's "Add Path".

    A polygon's ring closes and encloses an area; a path does neither. It is a
    route, a kerb line, a run of cable: two points are enough for one, and the
    last point never joins back to the first.
    """
    name: str = ""
    points: list[LatLon]
    # Defaulted, not required: paths drawn before there was a choice, and
    # uploads in a color that is none of ours, both come back green.
    color: PathColor = DEFAULT_PATH_COLOR
    # Folder path the line sat in when it arrived, as for pins and cameras, so
    # a client's own tree survives the round trip. Empty for paths drawn here.
    source_folder: list[str] = Field(default_factory=list)


class MapCamera(Placemark):
    """A camera location marked on the map.

    Not a Pin: a camera is a piece of field equipment, not a study location, so
    it carries none of the type/duration/numbering machinery and never appears
    in the pin list. It exports as a point placemark wearing Google Earth's
    stock movie-camera icon, which is what makes it visible in Google Earth Pro.
    """
    name: str = ""
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    # Folder path the camera sat in when it arrived, one element per level —
    # the same field a SOURCE pin carries, and for the same reason: a client
    # who files their cameras under "CAM" gets that folder back on export.
    # Empty for cameras placed in the app, which are filed together instead.
    source_folder: list[str] = Field(default_factory=list)


class MapIcon(Placemark):
    """A Google Earth stock icon placed on the map.

    Not a Pin and not a camera: an icon says what is at a spot — a pedestrian, a
    car park, a school — rather than being a study location or a piece of our
    equipment, so it carries none of the type/duration/numbering machinery and
    never appears in the pin list. It exports as a point placemark pointing at
    one of Google Earth's own stock icons, tinted with the color it was placed
    in, which is what makes it draw in Google Earth Pro as it draws here.
    """
    name: str = ""
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    # Which stock icon, by ICON_SHAPES key. Defaulted rather than required so a
    # file carrying a shape from a future catalogue still comes back as an icon
    # instead of failing the whole upload.
    shape: IconShape = DEFAULT_ICON_SHAPE
    # What Google Earth multiplies into that icon's artwork, from the same
    # palette an OTHER pin and a path pick from. White leaves the artwork as its
    # designer drew it, which is Google Earth's own default.
    color: IconColor = DEFAULT_ICON_COLOR
    # Folder path the icon sat in when it arrived, one element per level — the
    # same field a SOURCE pin and a camera carry, and for the same reason: a
    # client's own tree survives the round trip. Empty for icons placed here.
    source_folder: list[str] = Field(default_factory=list)

    @field_validator("shape")
    @classmethod
    def _known_shape(cls, value: str) -> str:
        """An unrecognized shape becomes the default rather than being refused.

        Two jobs in one line. The catalogue can gain and lose entries, and a
        project saved against a key we have since dropped should still open —
        as the default marker, which is a placemark in the right place, rather
        than as an upload that failed. And the key is written into the export as
        part of a style id, so anything not in the catalogue must never reach
        the XML: this is where that is guaranteed, at the edge, instead of being
        remembered at each of the places that build one.
        """
        return value if value in ICON_SHAPE_PATHS else DEFAULT_ICON_SHAPE


class ParseResponse(CamelModel):
    pins: list[Pin]
    polygons: list[MapPolygon] = Field(default_factory=list)
    paths: list[MapPath] = Field(default_factory=list)
    cameras: list[MapCamera] = Field(default_factory=list)
    icons: list[MapIcon] = Field(default_factory=list)
    file_name: str
    skipped: int = 0  # placemarks without a usable Point/coordinates


class CsvRow(CamelModel):
    """One location out of an uploaded list, in whichever layout it arrived in.

    A (Street, City, State) row fills the three address fields. A prepped
    (Location, Coordinates) row puts its Location in `street` — the same field
    for every reader downstream: what the row is called, and what it geocodes
    from if it has to — and carries its coordinates in lat/lon, which is what
    spares it the geocoder entirely.
    """
    street: str
    city: str
    state: str
    address: str
    # The row's "Custom ID" cell, when the file has that column. Blank for a
    # file without one, and for a row that left the cell empty.
    custom_id: str = ""
    # The rest of where the row says it is (DEV-366), which the pin keeps for
    # the CSV export: a County column when the file has one, and the streets —
    # read from Main/Secondary/Tertiary Street columns, or else split out of
    # the Street cell ("Main St & Oak Ave"). Blank for a prepped row's
    # Location, which is what the place is called rather than a street.
    county: str = ""
    main_street: str = ""
    secondary_street: str = ""
    tertiary_street: str = ""
    # Where the row already says it is, read from a "Coordinates" column. None
    # for a list that hasn't got one — and for a cell that isn't a readable
    # lat/lon pair — which is what sends the row to the geocoder instead.
    lat: float | None = None
    lon: float | None = None


class ImportMetadata(CamelModel):
    """The header block of the standard import template (DEV-359).

    The template opens with a label/value row for each of these — "Region |
    Florida", "Date | 09.21.2026" — above its table of locations. Each field is
    the value as the file wrote it, blank when the row is missing or its cell
    empty (or holds the literal "null" an export script leaves in one), so
    nothing here ever reads "null" or "undefined". A date Excel stored as a day
    count comes back as the date it is, written mm.dd.yyyy.

    `region_key` is worked out on the way: which of the app's regions the
    Region names, by the client's field mapping (constants.TEMPLATE_REGION_NAMES)
    — blank when it names none of them. The browser fills Configure & Export
    from these: Region from `region_key`, and the output filename from the
    firm, client, city-state and date (frontend/src/importHeader.ts), where the
    analyst can change either before exporting.
    """

    region: str = ""
    region_key: RegionKey | Literal[""] = ""
    study_type: str = ""
    date: str = ""
    client_name: str = ""
    firm_name: str = ""
    email_subject: str = ""
    city_state: str = ""


class ParseCsvResponse(CamelModel):
    rows: list[CsvRow]
    # None for a plain location list, which has no header block to read.
    metadata: ImportMetadata | None = None


class RoutePair(CamelModel):
    """The two ends of one route, read off a single line of a route list.

    A route list gives a row per job rather than a row per point: one Main Road,
    the cross street the run begins at, the cross street it ends at, and the
    City, State and Custom ID that both of those ends plainly share. So the pair
    is what the file actually says, and splitting it into two CsvRows here is
    just putting each end into the shape the geocoder and the map already speak.
    """
    beginning: CsvRow
    ending: CsvRow


class ParseRouteResponse(CamelModel):
    pairs: list[RoutePair]
    # None for a plain route list, which has no header block to read.
    metadata: ImportMetadata | None = None


class Filed(CamelModel):
    """Where an exported item sits in the analyst's own tree.

    The Places panel files everything somewhere — the top of the document, or
    one of the folders and files under it — and the file is written the same
    way, so what an analyst sees in Places is what a client opens in Google
    Earth. `container` names the node (see ExportNode) the item is filed in;
    blank is the document itself. Inside each node the export arranges the
    items by its own rules — type folders, an area filed after the pin it
    encloses, a camera after the pin whose number it carries — and the panel
    draws the same arrangement; see kmz_builder.
    """

    container: str = ""


class ExportPin(Pin, Filed):
    # Stable client identity for explicit Places parent relationships.
    id: str = ""


class ExportPolygon(MapPolygon, Filed):
    pass


class ExportPath(MapPath, Filed):
    pass


class ExportCamera(MapCamera, Filed):
    pass


class ExportIcon(MapIcon, Filed):
    pass


class ArrangedFolderRef(CamelModel):
    """One of the folders the export makes inside a node — a type folder
    ("ATR"), one of the client's own ("Points/North") or a trailing one
    ("Polygons") — by its role and its path, which renaming it leaves alone.
    Mirrors ArrangedFolderRef in frontend/src/types.ts."""

    role: Literal["client", "type", "trailing"]
    path: list[str] = Field(min_length=1)


class ExportNode(CamelModel):
    """One folder of the analyst's tree, as the export writes it: a folder they
    made in the Places panel, or an uploaded file's row, each becoming a
    <Folder> named after it. Listed parent before child, in the order the
    panel shows them; `parent` is another node's key, or blank for the
    document itself."""

    key: str = Field(min_length=1)
    name: str = ""
    parent: str = ""
    # The folder of the parent's own arrangement this one was made inside —
    # "New folder" on an ATR folder in the panel. Written inside that folder,
    # after what it holds, while the parent still has one; with the parent's
    # other folders once it has not (its pins have all gone). Absent is
    # directly in the parent.
    within: Optional[ArrangedFolderRef] = None


class GenerateRequest(CamelModel):
    pins: list[ExportPin]
    # Study-area polygons to preserve verbatim in the export — whether drawn by
    # the user on the map or carried in from a prior upload.
    polygons: list[ExportPolygon] = Field(default_factory=list)
    # Paths, camera markers and icons, likewise carried through verbatim.
    paths: list[ExportPath] = Field(default_factory=list)
    cameras: list[ExportCamera] = Field(default_factory=list)
    icons: list[ExportIcon] = Field(default_factory=list)
    # The folders and files the items above are filed in. Absent — a caller
    # that predates the tree — means everything is at the top of the document,
    # which is where an unfiled item goes anyway.
    nodes: list[ExportNode] = Field(default_factory=list)
    # What to call the app's own TMC, ATR, DWY and OTHER folders in this file —
    # the analyst's names for them, or the ones the app keeps up to date (see
    # naming.study_folder_names). Resolved by the browser rather than here
    # because they are worked out over the whole document while this request
    # may be one folder of it, exactly as the pin names above are. Absent, or
    # blank for a type, is the folder called after its type. Keys other than
    # the four study types are ignored.
    study_folders: dict[str, str] = Field(default_factory=dict)
    region: RegionKey = DEFAULT_REGION
    file_name: str = DEFAULT_FILENAME_TEMPLATE
    # Zipped or plain, or the CSV table of the pins. Defaults to the KMZ the
    # app has always written, so a caller that predates the choice — an older
    # tab still open, a saved request — keeps getting the file it asked for.
    export_format: ExportFormat = DEFAULT_EXPORT_FORMAT

    @model_validator(mode="after")
    def _tree_holds_together(self) -> "GenerateRequest":
        """Every node and every item has to name a node that exists, and the
        nodes have to form a tree — refused at the door rather than written
        out as a file with a folder inside itself or an item nowhere at all."""
        keys: set[str] = set()
        for node in self.nodes:
            if node.key in keys:
                raise ValueError(f"Duplicate export node: {node.key!r}")
            keys.add(node.key)
        by_key = {node.key: node for node in self.nodes}
        for node in self.nodes:
            if node.parent and node.parent not in by_key:
                raise ValueError(f"Export node {node.key!r} names an unknown parent.")
            seen = {node.key}
            parent = node.parent
            while parent:
                if parent in seen:
                    raise ValueError(f"Export node {node.key!r} is inside itself.")
                seen.add(parent)
                parent = by_key[parent].parent
        for items in (self.pins, self.polygons, self.paths, self.cameras, self.icons):
            for item in items:
                if item.container and item.container not in by_key:
                    raise ValueError(
                        f"An item is filed in an unknown export node: {item.container!r}"
                    )
        return self


class SavedPin(Pin):
    """A pin as My Places stores it: everything the export needs, and two
    fields the export does not.

    `id` is presentation-only everywhere else — React keys, marker bookkeeping
    — which is why no other model carries one. Here it has to survive: a camera
    remembers which pin it belongs to *by* that id, and a restore that reissued
    ids would bring every camera back orphaned, no longer following its pin
    through a renumber.

    `seq` is the pin's number within its type group. Without it a restore falls
    back to numbering by list position, which silently closes any gap somebody
    deliberately left — the one thing a per-pin number exists to allow.

    `pricingDistance` is deliberately not here. It is a measurement taken
    against the national pricing map, it goes stale when either end moves, and
    it is retaken from a control on the pin's own card. Restoring a reading
    from a fortnight ago would be restoring a number nobody should trust.
    """

    id: str = ""
    seq: Optional[int] = None


class SavedPolygon(MapPolygon):
    id: str = ""


class SavedPath(MapPath):
    id: str = ""
    # A `locked` flag used to ride along here, for imported lines drawn
    # without edit handles. Every line is editable now (DEV-380); a document
    # saved before that still carries the key, and pydantic ignores it.


class SavedCamera(MapCamera):
    id: str = ""
    # Which pin this camera belongs to, by client id — see SavedPin.
    pin_id: str = ""


class SavedIcon(MapIcon):
    id: str = ""


class SavedRouteEnd(CamelModel):
    at: LatLon
    label: str = ""
    address: str = ""


class SavedRouteStop(CamelModel):
    pin_id: str = ""
    moved: bool = False


class SavedRoute(CamelModel):
    """An uploaded route: its two ends, the drive between them, and the ATR pins
    standing on it.

    Kept, unlike the first cut of this. A route list is a file in the Places
    panel like any other, and keeping its row while losing the routes under it
    would leave a folder over nothing — the analyst would sign in to a named
    file holding none of what it brought.

    Never exported: the KMZ is handed pins, areas, paths and cameras, and the
    ATR pin standing at a route's middle reaches it in `pins` like any other.
    This is the working drawing behind that pin, which is exactly why it has to
    survive a sign-out — nothing stored anywhere else could rebuild it.
    """

    id: str = ""
    name: str = ""
    beginning: SavedRouteEnd
    ending: SavedRouteEnd
    points: list[LatLon] = Field(default_factory=list)
    # DEV-382: the router could not be had, so some or all of `points` is a
    # straight line rather than a drive — the map draws it dashed and the
    # route's card says so. False for a route that was driven, and for every
    # row saved before a fallback was told apart from one.
    straight: bool = False
    stops: list[SavedRouteStop] = Field(default_factory=list)


class MyPlacesFile(CamelModel):
    """One kept file row.

    A folder *over* the items above, not a copy of them: `items` holds the
    client ids the file brought, and the things themselves are in the lists on
    the document. One item lives in one place, so nothing can drift out of step
    with anything.
    """

    id: str
    name: str = ""
    opened_at: int = 0
    items: list[str] = Field(default_factory=list)
    # The folder the file has been dragged into, or none at the top of My
    # Places.
    parent_id: Optional[str] = None
    # Rows written before the panel showed the export's own folders carried a
    # `folderNames` map of renamed groups. Nothing reads it now — the folders
    # are the file's, named as the file names them — and pydantic drops it.


class MyPlacesFolder(CamelModel):
    """One folder the analyst made in the Places panel — Earth's Add ▸ Folder.

    A flat list on the document rather than a tree: each folder names the one
    it sits in, or none for a folder at the top of My Places. The browser
    draws the nesting from that. A folder over the document like a file:
    `items` holds the client ids of what has been dragged into it.
    """

    id: str
    name: str = ""
    # The folder or file it sits in, or none at the top of My Places.
    parent_id: Optional[str] = None
    created_at: int = 0
    items: list[str] = Field(default_factory=list)
    # The folder of the parent's arrangement it was made inside — an ATR, a
    # client's "Points" — or none for directly in the parent. See ExportNode.
    within: Optional[ArrangedFolderRef] = None


class MyPlacesDocument(CamelModel):
    """One person's My Places — what they keep, between sessions.

    Everything under that heading: its own loose work, the files kept there,
    and the region that governs how the pins are numbered. Temporary Places is
    deliberately absent — that is the entire difference between the two
    headings, and it is Google Earth's own rule for what "Save My Places"
    writes.

    Validated on the way in rather than stored as free JSON. The column is
    JSONB and could take anything, but this is content the browser will draw on
    a map and hand to the export — so it is checked at the door, by the same
    models the parser and the generator already use.
    """

    pins: list[SavedPin] = Field(default_factory=list)
    polygons: list[SavedPolygon] = Field(default_factory=list)
    paths: list[SavedPath] = Field(default_factory=list)
    cameras: list[SavedCamera] = Field(default_factory=list)
    icons: list[SavedIcon] = Field(default_factory=list)
    routes: list[SavedRoute] = Field(default_factory=list)
    region: RegionKey = DEFAULT_REGION
    files: list[MyPlacesFile] = Field(default_factory=list)
    # The folders the analyst made under My Places, nesting and all.
    folders: list[MyPlacesFolder] = Field(default_factory=list)
    # The analyst's own names for the TMC, ATR, DWY and OTHER folders — the one
    # field here that is not scoped to My Places. Those folders belong to the
    # document rather than to either heading (the arrangement makes one
    # wherever a type's pins are filed), so this row is the only place their
    # names are kept. Empty for a document written before they could be
    # renamed, which is one where each is called after its type.
    study_folders: dict[str, str] = Field(default_factory=dict)


class MyPlacesResponse(CamelModel):
    """What GET /api/my-places answers.

    `saved` distinguishes "you have never saved anything" from "you saved an
    empty map". Without it a cleared map would come back full at the next
    sign-in, which is the one thing a restore must never do.
    """

    saved: bool
    document: Optional[MyPlacesDocument] = None


class UsageEvent(CamelModel):
    name: Optional[str] = None
