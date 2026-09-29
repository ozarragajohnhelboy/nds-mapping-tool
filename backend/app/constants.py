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

# Teal — CSS teal, #008080, written AABBGGRR — is the DWY (driveway) color
# (DEV-358): a DWY pin wears it, and so does its square and any area made under
# it, so the driveway and its pin read as one thing in Google Earth as they do
# in the app.
KML_TEAL = "ff808000"

# The colors an area can be written in besides the yellow above, keyed by what
# a polygon carries (MapPolygon.color; blank is the yellow), each as its
# (border, fill). Only the color changes: the border is as wide and the fill as
# translucent — KML_POLY_FILL's own alpha — as every other area's.
KML_POLY_COLORS = {
    "teal": (KML_TEAL, KML_POLY_FILL[:2] + KML_TEAL[2:]),
}

# Google Earth has no teal pushpin, so a DWY pin wears the stock white one with
# teal multiplied into it — which is what Google Earth's own color picker does
# to an icon, and what the browser bakes the same way for the live map (see
# MapCanvas), so the pin looks alike in both programs.
DWY_PIN_PUSHPIN = "wht"
KML_DWY_PIN_COLOR = KML_TEAL

# The study area the app draws round every TMC pin — and, the same size in
# teal, round every DWY pin (DEV-358): an axis-aligned square this many metres
# a side, centred on the pin. Smaller than the v3 macro's box (generateCoords()
# put the corners 50 m out, about 70.7 m a side) — 30 m is what DEV-346
# settled on. One number, served through GET /api/config and read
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

# What an export gets written as. The first two carry the same document: a KMZ
# is that document zipped up as doc.kml, which is what Google Earth saves by
# default and what the app has always produced, and a KML is the plain XML on
# its own, which is what a client whose system reads the file without unzipping
# it first needs to be sent. A CSV is not a map at all (DEV-366): it is a table
# of the pins, one row each, with what is known about where each one is — see
# csv_export.py. Each key is the extension the download takes and maps to the
# media type it is served under.
EXPORT_MEDIA_TYPES = {
    "kmz": "application/vnd.google-earth.kmz",
    "kml": "application/vnd.google-earth.kml+xml",
    "csv": "text/csv",
}
DEFAULT_EXPORT_FORMAT = "kmz"

# What the CSV export calls a pin's location details (DEV-365) — the Camera,
# Person and Location Notes fields every study type's card has — keyed by the
# Pin field each column reads, in the order the columns are written. See
# models.Pin.location_details.
LOCATION_DETAIL_COLUMNS = {
    "location_notes": "Location Notes",
    "camera_count": "No. of Cam",
    "persons": "No. of Person",
}

# The CSV export's columns (DEV-366), in the order it writes them: where the pin
# sits in the Places panel, what it is called, the client's id for it, where it
# is — as a coordinate and in words, each street followed by the tag the pin's
# card gives it (DEV-385) — and then its location details, headed as
# LOCATION_DETAIL_COLUMNS heads them. Named as the client's sample sheet names
# them.
CSV_COLUMNS = [
    "Order",
    "Name",
    "Custom ID",
    "Coordinates",
    "City",
    "County",
    "State",
    "Main Street",
    "Main St Direction Tag",
    "Secondary Street",
    "Secondary St Direction Tag",
    "Tertiary Street",
    "Tertiary St Direction Tag",
    *LOCATION_DETAIL_COLUMNS.values(),
]

# How an ATR pin's position against its secondary street is worded (DEV-385),
# by models.StreetPosition: in the pin's street description, on its card, and
# in the CSV export's Secondary St Direction Tag. Mirrors STREET_POSITIONS in
# frontend/src/locationDetails.ts.
STREET_POSITION_WORDS = {
    "north": "Just North of",
    "south": "Just South of",
    "east": "Just East of",
    "west": "Just West of",
}
# Which way the main street has to run for each of those to be offered: north
# or south of the street crossing a north–south one, east or west of the one
# crossing an east–west one. A position stored against the other direction is
# no position. Mirrors `runs` in STREET_POSITIONS in frontend/src/locationDetails.ts.
STREET_POSITION_DIRECTIONS = {
    "north": "NS",
    "south": "NS",
    "east": "EW",
    "west": "EW",
}
# What stands in that place once a tertiary street is added, putting the count
# between the secondary and tertiary streets.
STREET_BETWEEN_WORD = "between"

# What the CSV export writes in a cell it has nothing for — no Custom ID, no
# count given, a county nobody could find. The word rather than an empty cell,
# as the client's own sheets write it, so a blank reads as "checked, and there
# is none" rather than as a cell somebody forgot. It is also one of the words
# the location-list import reads as empty, so an exported sheet uploaded again
# does not name a pin "null".
CSV_MISSING = "null"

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

# A region no longer decides how an ATR pin is named. It used to carry a list of
# count-type presets — ten of them in FL & SE, one in SoCal, none at all in NoCal
# — so the same count was named differently depending on which region the map
# was for, and in two regions could not be named at all. DEV-355 replaced the
# whole list with the four checkboxes every region now shows (see
# naming.ATR_STUDY_OPTIONS), which is why nothing about ATR naming is stored
# here any more.
#
# Nor its color. South Central used to be the one region with a red/green
# "speed requested" toggle; DEV-357 gave every ATR pin in every region a color
# of its own instead (ATR_PIN_STYLES below), so a region is now just a name.
REGIONS = [
    {"key": "NOCAL", "label": "NoCal"},
    {"key": "SOCAL", "label": "SoCal"},
    {"key": "FL_SE", "label": "FL & SE"},
    {"key": "NE_MIDATL", "label": "NE & Mid Atlantic"},
    {"key": "SOUTH_CENTRAL", "label": "South Central"},
]

REGION_KEYS = [r["key"] for r in REGIONS]
DEFAULT_REGION = "NOCAL"

# The client's names for the regions, as the Region row of the standard import
# template writes them, and which region each one is — their field mapping for
# DEV-359, entry for entry. The row names the NDS region a job is run from, not
# the state it is in: the template's own example is a Newnan, GA job whose
# Region says Florida. Any name not listed is no region at all — Midwest, NYC,
# NYS and Nationwide among them, which the app has no region for — and leaves
# the Region picker on "— choose —" for the analyst. Matched without regard to
# case, spacing or punctuation ("Mid-Atlantic", "mid atlantic"), alongside each
# region's own label ("FL & SE"); see kml_io._region_key.
TEMPLATE_REGION_NAMES = {
    "Florida": "FL_SE",
    "Southeast": "FL_SE",
    "Northeast": "NE_MIDATL",
    "Mid-Atlantic": "NE_MIDATL",
    "South Central": "SOUTH_CENTRAL",
    "NoCal": "NOCAL",
    "SoCal": "SOCAL",
}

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

# ATR pins wear one of three stock pushpins, chosen per pin (DEV-357): green for
# a count that collects Speed, red for Volume, purple for Classification. The
# browser sets it from the study options as they are ticked — Speed wins over
# the other two, because a speed count is set up differently in the field, and
# Volume wins over Class — and the analyst can pick another by hand. Either way
# the pin carries the key it ended up with, and this is the style each key is
# exported under. The red and green ids are the ones every export has always
# written, and the ones an older export's placemarks are read back by.
ATR_PIN_STYLES = {
    "red": "atrPinRed",
    "grn": "atrPinGreen",
    "purple": "atrPinPurple",
}
# What an ATR pin wears until somebody says otherwise: red, which is what every
# ATR pin was before there was a choice.
DEFAULT_ATR_COLOR = "red"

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
