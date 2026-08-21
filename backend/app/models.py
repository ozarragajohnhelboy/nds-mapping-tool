"""Pydantic models. JSON uses camelCase (frontend), Python uses snake_case."""
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .constants import (
    DEFAULT_FILENAME_TEMPLATE,
    DEFAULT_OTHER_KEY,
    DEFAULT_PATH_COLOR,
    DEFAULT_REGION,
)

# SOURCE is the "not classified yet" state: a pin that came in from a client's
# own KMZ/KML and still wears that file's name, pushpin color and folder. It
# stays that way until an analyst picks a study type for it.
PinType = Literal["TMC", "ATR", "OTHER", "SOURCE"]
RegionKey = Literal["NOCAL", "SOCAL", "FL_SE", "NE_MIDATL", "SOUTH_CENTRAL"]
OtherColorKey = Literal["ylw", "blue", "grn", "red", "purple", "pink", "ltblu", "wht"]
# What color a path was drawn in: the same palette an OTHER pin picks from, so a
# line and the pin it belongs to can be given the one color. Keys KML_PATH_COLORS
# in constants.py, which is what each becomes in the exported file.
PathColor = OtherColorKey


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Pin(CamelModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    orig_name: str = "Pin"
    type: PinType = "TMC"
    # Optional free-text label — replaces the TMC/ATR/OTHER prefix in the
    # generated name; the -001, -002… suffix is always appended.
    label: str = ""
    # The client's own reference for this location, read from the "Custom ID"
    # column of an uploaded location list. When set it follows the app's own
    # number in brackets — "TMC-001 (ABC-12345)" — tagging the pin rather than
    # numbering it, so the pin still takes its place in the counter's run and
    # reordering the list still renumbers it.
    custom_id: str = ""
    # Full export-name override. When non-blank it is used verbatim as the
    # pin's name, bypassing the auto-composed "<label|type>-NNN …" entirely.
    name_override: str = ""
    # TMC fields
    persons: int = Field(default=1, ge=1)
    tmc_duration: str = ""
    # ATR fields
    atr_subtype_select: str = ""
    atr_duration_custom: str = ""
    speed_request: bool = False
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


class LatLon(CamelModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class MapPolygon(CamelModel):
    """A polygon's outer boundary, carried through for display on the map.

    Polygons are either drawn by the user (the QGIS-style draw tool) or parsed
    from an uploaded KMZ/KML. Both are editable on the map and passed through
    verbatim on generate, so an upload/draw → edit → export round-trip
    preserves them.
    """
    name: str = ""
    ring: list[LatLon]


class MapPath(CamelModel):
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


class MapCamera(CamelModel):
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


class ParseResponse(CamelModel):
    pins: list[Pin]
    polygons: list[MapPolygon] = Field(default_factory=list)
    paths: list[MapPath] = Field(default_factory=list)
    cameras: list[MapCamera] = Field(default_factory=list)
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
    # Where the row already says it is, read from a "Coordinates" column. None
    # for a list that hasn't got one — and for a cell that isn't a readable
    # lat/lon pair — which is what sends the row to the geocoder instead.
    lat: float | None = None
    lon: float | None = None


class ParseCsvResponse(CamelModel):
    rows: list[CsvRow]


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


class GenerateRequest(CamelModel):
    pins: list[Pin]
    # Study-area polygons to preserve verbatim in the export — whether drawn by
    # the user on the map or carried in from a prior upload.
    polygons: list[MapPolygon] = Field(default_factory=list)
    # Paths and camera markers, likewise carried through verbatim.
    paths: list[MapPath] = Field(default_factory=list)
    cameras: list[MapCamera] = Field(default_factory=list)
    region: RegionKey = DEFAULT_REGION
    file_name: str = DEFAULT_FILENAME_TEMPLATE


class UsageEvent(CamelModel):
    name: Optional[str] = None
