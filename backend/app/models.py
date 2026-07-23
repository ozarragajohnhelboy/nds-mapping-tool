"""Pydantic models. JSON uses camelCase (frontend), Python uses snake_case."""
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .constants import DEFAULT_FILENAME_TEMPLATE, DEFAULT_OTHER_KEY, DEFAULT_REGION

PinType = Literal["TMC", "ATR", "OTHER"]
RegionKey = Literal["NOCAL", "SOCAL", "FL_SE", "NE_MIDATL", "SOUTH_CENTRAL"]
OtherColorKey = Literal["ylw", "blue", "grn", "red", "purple", "pink", "ltblu", "wht"]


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


class LatLon(CamelModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class MapPolygon(CamelModel):
    """A polygon's outer boundary, carried through for display on the map.

    Uploaded polygons (e.g. study-area squares in a prior export) are shown as
    read-only overlays. The app never auto-generates polygons, but it does pass
    these through unchanged on generate so an upload → edit → export round-trip
    preserves them.
    """
    name: str = ""
    ring: list[LatLon]


class ParseResponse(CamelModel):
    pins: list[Pin]
    polygons: list[MapPolygon] = Field(default_factory=list)
    file_name: str
    skipped: int = 0  # placemarks without a usable Point/coordinates


class CsvRow(CamelModel):
    street: str
    city: str
    state: str
    address: str


class ParseCsvResponse(CamelModel):
    rows: list[CsvRow]


class GenerateRequest(CamelModel):
    pins: list[Pin]
    # Uploaded polygon overlays to preserve verbatim in the export. The app
    # never generates polygons itself; these are only the ones the user sees on
    # the map from a prior upload.
    polygons: list[MapPolygon] = Field(default_factory=list)
    region: RegionKey = DEFAULT_REGION
    file_name: str = DEFAULT_FILENAME_TEMPLATE


class UsageEvent(CamelModel):
    name: Optional[str] = None
