"""Domain constants ported 1:1 from mapping_tool_v3.0.html.

This module is the single source of truth: the frontend fetches all of it at
boot via GET /api/config, so region lists, subtype presets, pin colors and the
output filename template can never drift between client and server.
"""

# Style every polygon is written in on export — the study-area square the app
# draws round a TMC pin, an area drawn by hand, and one carried in from an
# upload alike. KML colors are AABBGGRR. Yellow border + translucent yellow
# fill: the v3 macro's tmcPoly style, so the squares look like the ones in
# older exports.
KML_POLY_FILL = "4d00ffff"
KML_POLY_BORDER = "ff00ffff"

# The study area the app draws round every TMC pin: an axis-aligned square
# this many metres a side, centred on the pin. Smaller than the v3 macro's box
# (generateCoords() put the corners 50 m out, about 70.7 m a side) — 30 m is
# what DEV-346 settled on. One number, served through GET /api/config and read
# by the frontend at boot, which is what builds the square
# (frontend/src/studyArea.ts): the two cannot disagree about its size because
# only one of them has a number for it.
STUDY_AREA_SIDE_M = 30

# Paths (Google Earth's "Add Path") draw as an open line in a color picked per
# path in the app, out of the same palette an OTHER pin picks from — the keys
# below are OTHER_PIN_PRESETS keys, which is what a path carries in on generate.
#
# KML colors are AABBGGRR, not the RRGGBB they look like. Where Google Earth has
# a stock saturated form of the color that is what goes out, the same way the
# study areas export in pure yellow while the app draws them softer: a line in a
# client's viewer should be unmistakably the color it was drawn in. The three
# with no saturated form carry the palette's own hex instead.
KML_PATH_COLORS = {
    "ylw": "ff00ffff",
    "blue": "ffff0000",
    "grn": "ff00ff00",
    "red": "ff0000ff",
    "purple": "ffad448e",
    "pink": "ffb67aff",
    "ltblu": "ffe8c85d",
    "wht": "ffffffff",
}
KML_PATH_WIDTH = "3"
# A line drawn before there was a choice, and one uploaded in a color that is
# none of ours: green, which is what every path in the app used to be.
DEFAULT_PATH_COLOR = "grn"

# What an export gets written as. Both carry the same document: a KMZ is that
# document zipped up as doc.kml, which is what Google Earth saves by default and
# what the app has always produced, and a KML is the plain XML on its own, which
# is what a client whose system reads the file without unzipping it first needs
# to be sent. Each key is the extension the download takes and maps to the media
# type it is served under.
EXPORT_MEDIA_TYPES = {
    "kmz": "application/vnd.google-earth.kmz",
    "kml": "application/vnd.google-earth.kml+xml",
}
DEFAULT_EXPORT_FORMAT = "kmz"

# The output filename every export starts from, in every region.
#
# Regions used to word this differently — South Central named its fields in
# parentheses and dated them yyyy-mm-dd, everywhere else used brackets and
# mm.dd.yyyy — so an analyst working two regions had two conventions to keep
# straight and a folder of exports that sorted differently depending on who
# made them. DEV-354 settled on one, and this is it: same wording, same
# capitalisation, same underscores, same field order, wherever the job is. The
# regions below deliberately have no template of their own to drift from it.
#
# The parenthesised words are placeholders to type over — the firm, the client,
# the city and state the study is in, the date or dates it covers — and the
# name ends in a version: a lowercase "v" and the analyst's number ("v1",
# "v2"), ahead of the extension the export puts on.
#
# (City/State) names the location field. That slash lives in the placeholder,
# not in the file: a name is made filename-safe on the way out, which turns a
# slash — the placeholder's own, or one typed in "Austin/TX" — into a hyphen,
# so the city and state end up separated by something a filesystem will take.
# See naming.safe_file_stem.
DEFAULT_FILENAME_TEMPLATE = "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#"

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
        "hide_atr_duration": True,
        "allow_speed_toggle": False,
    },
    {
        "key": "SOCAL",
        "label": "SoCal",
        "atr_subtypes": ["24-HR VOLUME"],
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "FL_SE",
        "label": "FL & SE",
        "atr_subtypes": _FL_SE_SUBTYPES,
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "NE_MIDATL",
        "label": "NE & Mid Atlantic",
        "atr_subtypes": _NE_MIDATL_SUBTYPES,
        "hide_atr_duration": False,
        "allow_speed_toggle": False,
    },
    {
        "key": "SOUTH_CENTRAL",
        "label": "South Central",
        "atr_subtypes": [],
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

# ── Icon markers ────────────────────────────────────────────────────────────
# Google Earth's own stock icon set — the artwork its Icon picker offers — so an
# icon placed here draws in Google Earth Pro as the icon it was placed with,
# with no dependency on anything we host.
#
# Each entry stores a path under mapfiles/kml/ rather than a whole URL, because
# the two programs want different schemes: the export writes http:// (what
# Google Earth writes for its own stock styles, and what PUSHPIN_URL above
# already does), while the browser needs https:// or the image is refused as
# mixed content on a page served over TLS. Each side composes its own.
#
# The order is the picker's own: the shapes that only mark a spot first, since
# that is what somebody dropping a point usually wants, then the icons that say
# something about a location, each under the heading it is listed with here.
_ICON_GROUPS: list[tuple[str, list[tuple[str, str, str]]]] = [
    # The shapes that only mark a spot. Their paddle artwork is white, so the
    # color picked alongside comes out of the export as itself rather than
    # multiplied into somebody else's palette — see KML_ICON_COLORS below.
    ("Markers", [
        ("marker", "Marker", "paddle/wht-blank.png"),
        ("marker-dot", "Marker dot", "paddle/wht-circle.png"),
        ("marker-square", "Marker square", "paddle/wht-square.png"),
        ("marker-diamond", "Marker diamond", "paddle/wht-diamond.png"),
        ("marker-star", "Marker star", "paddle/wht-stars.png"),
        ("circle", "Circle", "shapes/placemark_circle.png"),
        ("square", "Square", "shapes/placemark_square.png"),
        ("ring", "Ring", "shapes/donut.png"),
        ("triangle", "Triangle", "shapes/triangle.png"),
        ("star", "Star", "shapes/star.png"),
        ("diamond", "Diamond", "shapes/open-diamond.png"),
        ("target", "Target", "shapes/target.png"),
        ("flag", "Flag", "shapes/flag.png"),
        ("arrow", "Arrow", "shapes/arrow.png"),
        ("caution", "Caution", "shapes/caution.png"),
        ("forbidden", "No entry", "shapes/forbidden.png"),
        ("info", "Information", "shapes/info_circle.png"),
    ]),
    # The ones a count job actually reaches for.
    ("People & traffic", [
        ("man", "Person", "shapes/man.png"),
        ("woman", "Person (2)", "shapes/woman.png"),
        ("hiker", "Pedestrian", "shapes/hiker.png"),
        ("cycling", "Cyclist", "shapes/cycling.png"),
        ("motorcycle", "Motorcycle", "shapes/motorcycling.png"),
        ("car", "Car", "shapes/cabs.png"),
        ("truck", "Truck", "shapes/truck.png"),
        ("bus", "Bus", "shapes/bus.png"),
        ("rail", "Rail", "shapes/rail.png"),
        ("tram", "Tram", "shapes/tram.png"),
        ("subway", "Subway", "shapes/subway.png"),
        ("ferry", "Ferry", "shapes/ferry.png"),
        ("airport", "Airport", "shapes/airports.png"),
        ("heliport", "Heliport", "shapes/heliport.png"),
        ("parking", "Parking", "shapes/parking_lot.png"),
        ("fuel", "Fuel", "shapes/gas_stations.png"),
        ("accessible", "Accessible", "shapes/wheel_chair_accessible.png"),
        ("trail", "Trail", "shapes/trail.png"),
    ]),
    ("Places", [
        ("house", "House", "shapes/homegardenbusiness.png"),
        ("building", "Building", "shapes/realestate.png"),
        ("school", "School", "shapes/schools.png"),
        ("hospital", "Hospital", "shapes/hospitals.png"),
        ("police", "Police", "shapes/police.png"),
        ("fire", "Fire station", "shapes/firedept.png"),
        ("post-office", "Post office", "shapes/post_office.png"),
        ("church", "Church", "shapes/church.png"),
        ("lodging", "Lodging", "shapes/lodging.png"),
        ("dining", "Restaurant", "shapes/dining.png"),
        ("coffee", "Cafe", "shapes/coffee.png"),
        ("bar", "Bar", "shapes/bars.png"),
        ("shopping", "Shopping", "shapes/shopping.png"),
        ("grocery", "Grocery", "shapes/grocery.png"),
        ("convenience", "Convenience", "shapes/convenience.png"),
        ("mechanic", "Mechanic", "shapes/mechanic.png"),
        ("phone", "Telephone", "shapes/phone.png"),
        ("toilets", "Toilets", "shapes/toilets.png"),
    ]),
    ("Outdoors", [
        ("park", "Park", "shapes/parks.png"),
        ("picnic", "Picnic", "shapes/picnic.png"),
        ("campground", "Campground", "shapes/campground.png"),
        ("marina", "Marina", "shapes/marina.png"),
        ("swimming", "Swimming", "shapes/swimming.png"),
        ("golf", "Golf", "shapes/golf.png"),
        ("water", "Water", "shapes/water.png"),
        ("ranger", "Ranger station", "shapes/ranger_station.png"),
    ]),
]

# Flattened into the record GET /api/config serves and the export looks a href
# up by. Grouped above rather than carrying the heading on every entry: the
# picker draws one block per heading, so a heading typed a second time and
# spelled a hair differently would quietly split a section in two.
ICON_SHAPES = [
    {"key": key, "label": label, "group": group, "path": path}
    for group, entries in _ICON_GROUPS
    for key, label, path in entries
]

ICON_SHAPE_PATHS = {shape["key"]: shape["path"] for shape in ICON_SHAPES}
ICON_SHAPE_KEYS = list(ICON_SHAPE_PATHS)
# The red marker-with-a-dot: Google Earth's most recognizable placemark, and
# what somebody who has not been near the picker yet gets.
DEFAULT_ICON_SHAPE = "marker-dot"
DEFAULT_ICON_COLOR = "red"

# http:// for the same reason PUSHPIN_URL is: it is what Google Earth writes for
# its own stock styles. The frontend builds the https:// form of the same path.
ICON_URL = "http://maps.google.com/mapfiles/kml/{path}"

# What an icon's color becomes in the exported file. The same palette a path is
# drawn in, in the same saturated forms — an icon and the line it stands on can
# then be given the one color and come out matching — so this is that map under
# the name the icon code asks for it by.
#
# Google Earth multiplies an IconStyle color into the icon's own artwork, which
# is exactly what its Icon picker's color swatch does. White therefore means
# "the artwork as drawn": a blue car stays a blue car. That is why the plain
# markers above use Google's white paddle art — white artwork takes a color
# cleanly, where a colored icon takes a tint of it.
KML_ICON_COLORS = KML_PATH_COLORS

# Sized and anchored as the camera marker is, so the two kinds of placed marker
# read as one size in Google Earth. Bottom-centre (a KML hotSpot is measured
# from the lower-left, so y=0 is the foot of the image) stands an icon on its
# point the way a pushpin stands on its tip — and is also where the Maps
# JavaScript API anchors a marker by default, so the live map and the exported
# file agree without either side being told twice.
ICON_SCALE = "1.2"
ICON_HOTSPOT = '<hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/>'
# ExtendedData key marking a placemark as an icon of ours, carrying the shape
# and color it was placed with. Written by the builder, read by the parser —
# here so the two can never drift apart on it.
ICON_MARKER = "ndsMappingToolIcon"
