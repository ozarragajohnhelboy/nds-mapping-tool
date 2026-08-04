"""Domain constants ported 1:1 from mapping_tool_v3.0.html.

This module is the single source of truth: the frontend fetches all of it at
boot via GET /api/config, so region lists, subtype presets, pin colors and
filename templates can never drift between client and server.
"""

# Style for preserved (uploaded) polygon overlays re-emitted on export. KML
# colors are AABBGGRR. Yellow border + translucent yellow fill, matching how
# the study-area squares looked in older exports.
KML_POLY_FILL = "4d00ffff"
KML_POLY_BORDER = "ff00ffff"

# Paths (Google Earth's "Add Path") draw as an open green line — green so a
# route reads apart from the yellow study areas at a glance. KML colors are
# AABBGGRR, so this is opaque pure green rather than the RRGGBB it looks like.
KML_PATH_COLOR = "ff00ff00"
KML_PATH_WIDTH = "3"

DEFAULT_FILENAME_TEMPLATE = "MAP-[mm.dd.yyyy] [client name]- [email subject] [city, state]"
SOUTH_CENTRAL_FILENAME_TEMPLATE = "MAP_(Firm)_(Client)_(City, State)_(yyyy-mm-dd)_v#"

# Preset ATR subtype options per region (users may also free-type a duration).
_FL_SE_SUBTYPES = [
    "24-HR VOLUME",
    "24-HR VOLUME (1 MACHINE)",
    "24-HR VOLUME (2 MACHINES)",
    "24-HR APPROACH VOLUME (1 MACHINE)",
    "24-HR VOLUME CLASS (2 MACHINES)",
    "24-HR VOLUME CLASS (1 MACHINE MULTICLASS)",
    "24-HR VOLUME SPEED (2 MACHINES)",
    "24-HR VOLUME SPEED (1 MACHINE MULTICLASS)",
    "24-HR VOLUME CLASS SPEED (2 MACHINES)",
    "24-HR VOLUME CLASS SPEED (1 MACHINE MULTICLASS)",
]

_NE_MIDATL_SUBTYPES = [
    "24-HR VOLUME",
    "24-HR VOLUME (1 MACHINE)",
    "24-HR VOLUME (2 MACHINES)",
    "24-HR VOLUME CLASS (2 MACHINES)",
    "24-HR VOLUME CLASS (1 MACHINE MULTICLASS)",
    "24-HR VOLUME SPEED (2 MACHINES)",
    "24-HR VOLUME SPEED (1 MACHINE MULTICLASS)",
    "24-HR VOLUME CLASS SPEED (2 MACHINES)",
    "24-HR VOLUME CLASS SPEED (1 MACHINE MULTICLASS)",
]

# hide_atr_duration: regions with no formal count-type presets and no
# custom-duration naming convention (v3 hid the Duration field for these).
# allow_speed_toggle: the red/green "speed requested" toggle is South Central only.
REGIONS = [
    {
        "key": "NOCAL",
        "label": "NoCal",
        "atr_subtypes": [],
        "filename_template": DEFAULT_FILENAME_TEMPLATE,
        "hide_atr_duration": True,
        "allow_speed_toggle": False,
    },
    {
        "key": "SOCAL",
        "label": "SoCal",
        "atr_subtypes": ["24-HR VOLUME"],
        "filename_template": DEFAULT_FILENAME_TEMPLATE,
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "FL_SE",
        "label": "FL & SE",
        "atr_subtypes": _FL_SE_SUBTYPES,
        "filename_template": DEFAULT_FILENAME_TEMPLATE,
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "NE_MIDATL",
        "label": "NE & Mid Atlantic",
        "atr_subtypes": _NE_MIDATL_SUBTYPES,
        "filename_template": DEFAULT_FILENAME_TEMPLATE,
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "SOUTH_CENTRAL",
        "label": "South Central",
        "atr_subtypes": [],
        "filename_template": SOUTH_CENTRAL_FILENAME_TEMPLATE,
        "hide_atr_duration": True,
        "allow_speed_toggle": True,
    },
]

REGION_KEYS = [r["key"] for r in REGIONS]
DEFAULT_REGION = "NOCAL"

# OTHER pins are limited to Google Earth's stock pushpin colors — same icon
# family as TMC/ATR, just a different color, so exports stay visually consistent.
OTHER_PIN_PRESETS = [
    {"key": "ylw", "label": "Yellow", "hex": "#FFD700"},
    {"key": "blue", "label": "Blue", "hex": "#4A80F0"},
    {"key": "grn", "label": "Green", "hex": "#2ECC71"},
    {"key": "red", "label": "Red", "hex": "#E74C3C"},
    {"key": "purple", "label": "Purple", "hex": "#8E44AD"},
    {"key": "pink", "label": "Pink", "hex": "#FF7AB6"},
    {"key": "ltblu", "label": "Light Blue", "hex": "#5DC8E8"},
    {"key": "wht", "label": "White", "hex": "#F2F2F2"},
]

OTHER_PIN_KEYS = [p["key"] for p in OTHER_PIN_PRESETS]
DEFAULT_OTHER_KEY = "purple"

# What an unclassified (SOURCE) pin draws with when its uploaded file used an
# icon we can't place — Google Earth's own default pushpin.
SOURCE_PIN_FALLBACK_KEY = "ylw"

# http:// (not https) on purpose: matches v3 output byte-for-byte and is what
# Google Earth expects in stock style URLs.
PUSHPIN_URL = "http://maps.google.com/mapfiles/kml/pushpin/{key}-pushpin.png"

# Camera markers use Google Earth's own stock "movies" shape — the same icon the
# Icon picker offers there — so an exported camera draws in Google Earth Pro as
# the icon it was placed with, with no dependency on anything we host.
CAMERA_ICON_URL = "http://maps.google.com/mapfiles/kml/shapes/movies.png"
# Scale and anchor exactly as Google Earth Pro writes them when a placemark is
# given this icon from its own Icon picker — bottom-centre (a KML hotSpot is
# measured from the lower-left, so y=0 is the foot of the image), which stands
# the camera on its point the same way a pushpin stands on its tip.
CAMERA_ICON_SCALE = "1.2"
CAMERA_ICON_HOTSPOT = '<hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/>'
# ExtendedData key marking a placemark as a camera of ours. Written by the
# builder, read by the parser — here so the two can never drift apart on it.
CAMERA_MARKER = "ndsMappingToolCamera"
