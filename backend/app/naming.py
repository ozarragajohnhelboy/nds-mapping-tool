"""The names things export under: each pin's, and the file's.

Pin display names are a port of buildName() from mapping_tool_v3.0.html; the
output filename is the shared template of DEV-354, turned into something a
filesystem will take (see safe_file_stem at the foot of this module).

Rules (unchanged from v3, plus the v4 name override):
- A non-blank name_override is used verbatim and short-circuits every rule
  below, except that the client's Custom ID is put back on the end of it when
  the typed name is not already carrying it: an id is their reference for the
  location, not part of the name anyone is choosing, so a rename cannot lose it.
- A pin from a client's file keeps that file's name (source_name) in place of
  the "<prefix>-NNN" stem, whatever study type it is given. Assigning a type
  must not rename somebody else's location out from under them; the study
  settings below still append to it, and typing a name replaces it outright.
- Prefix is the pin's custom label if set, otherwise its type
  (TMC/ATR/DWY/OTHER).
- A zero-padded counter (-001, -002, …) is always appended, numbered within
  the pin's type group in list order — so DWY-001, DWY-002 run on their own,
  whatever the TMC and ATR pins around them are numbered.
- The client's own Custom ID, when their file gave one, follows after a single
  space: "TMC-001 ABC-12345". It is a tag on the location, not the location's
  number — the pin is numbered by the app like every other, so reordering the
  list rewrites the "-001" and leaves the id where it is.
- TMC: optional free-text duration. The Person count is not in the name
  (DEV-367); it used to follow as "(N PERSON)".
- ATR: the ticked study options, always written "Volume Class Speed" in that
  order, then "(Large)" when the site has more than 2 lanes — minus whatever
  the ATR folder already says for every pin in it (DEV-356). Four counters all
  doing Volume and Class sit in a folder called "ATR (Volume Class)" and are
  named ATR-001 to ATR-004; the one also doing Speed is "ATR-004 Speed".
- DWY: the name and nothing else (DEV-358). A driveway count has no study
  settings to write, so "DWY-001" is the whole of it.
- OTHER: prefix + an optional suffix override (automatic counter when blank).

DEV-355 replaced the v3 ATR rule — a free-text duration substituted into a
region-specific count type, which meant "24-HR VOLUME CLASS (2 MACHINES)" in one
region and nothing at all in another — with the four checkboxes above. The
options are the same everywhere now, so an ATR pin reads the same way whichever
region the map is for, and an unticked one is simply "ATR-001".

NOTE: frontend/src/naming.ts mirrors this logic for the live preview.
Keep both in sync.
"""
import re
from collections.abc import Mapping, Sequence

from .models import Pin

# The ATR study options, as (field, word) in the order a name writes them.
# The order is this tuple's, never the order the boxes were ticked in: two
# counters doing the same study have to produce the same name, and an analyst
# reading down the list should be able to compare two names word by word.
ATR_STUDY_OPTIONS: tuple[tuple[str, str], ...] = (
    ("atr_volume", "Volume"),
    ("atr_class", "Class"),
    ("atr_speed", "Speed"),
)
# What more than 2 lanes adds, and the one generated option in brackets. Last in
# the name, after any study options, because it qualifies the whole count.
ATR_LARGE_SUFFIX = "(Large)"

# What a spreadsheet writes in a cell that is really empty. Mirrors EMPTY_CELLS
# in frontend/src/naming.ts and _EMPTY_CELLS in kml_io.py.
_EMPTY_CELLS = frozenset({"null", "undefined", "none", "nan", "n/a", "#n/a"})


def cell_text(text: str) -> str:
    """Text as a cell holds it, trimmed — or "" when it is only one of those
    words, so a "null" never reads as though it were a value. Mirrors
    cellText() in frontend/src/naming.ts."""
    trimmed = text.strip()
    return "" if trimmed.lower() in _EMPTY_CELLS else trimmed


def _custom_id_of(p: Pin) -> str:
    """The pin's Custom ID, or "" when it has none.

    A pin stored before the import learnt to read a "null" cell as empty can
    still carry the word itself, and it must not reach the name as
    "TMC-006 null" (DEV-367). Mirrors customIdOf() in frontend/src/naming.ts.
    """
    return cell_text(p.custom_id)


# The "-NNN" sequence group in a name (the number after the first hyphen).
_SEQ = re.compile(r"-(\d+)")
# Anything in brackets — "(2 PERSON)" — which tags a name rather than numbering
# it, so the search for a pin's number steps over it. The client's own id is no
# longer among these: it is written bare, after a space, and stays safe because
# the app's "-NNN" is always ahead of it in the stem and the first group wins.
# A pin with no number of its own is read through visible_seq, which declines.
_TAG = re.compile(r"\([^)]*\)")


def pad(n: int) -> str:
    return str(n).zfill(3)


def seq_in_name(name: str) -> int | None:
    """The number a name carries in its "-NNN" group, or None when it has none.

    "ATR-001 Volume Class" -> 1, and "CAM-001" -> 1, which is what pairs the two
    up on export. Mirrors seqInName() in frontend/src/naming.ts.
    """
    match = _SEQ.search(_TAG.sub("", name))
    return int(match.group(1)) if match else None


def visible_seq(p: Pin, name: str) -> int | None:
    """The number a pin *visibly* wears, or None when it shows none.

    A pin still called what the client called it offers no number: a street
    named "Route-66" is not asking to be pin 66, and "Bon Air St 821007" is
    showing their reference for the junction, not standing at position 821007.
    Typing a name over it does offer one, because that is a name somebody chose.

    This is what a camera is paired with, rather than any digits the name
    happens to contain. Mirrors visibleSeq() in frontend/src/naming.ts.
    """
    if p.name_override.strip():
        return seq_in_name(name)
    if p.type == "SOURCE" or p.source_name.strip():
        return None
    return seq_in_name(name)


def atr_study_options(p: Pin, hoisted: Sequence[str] = ()) -> list[str]:
    """The words an ATR pin's ticked study options contribute, in fixed order.

    Empty for a pin with nothing ticked, which is what leaves its name as the
    bare "ATR-001". `hoisted` are the option fields the pin's *folder* has
    already said (see shared_atr_options) and which the pin therefore does not
    repeat. Mirrors atrStudyOptions() in frontend/src/naming.ts.
    """
    return [word for field, word in ATR_STUDY_OPTIONS if getattr(p, field) and field not in hoisted]


def atr_option_words(p: Pin, hoisted: Sequence[str] = ()) -> list[str]:
    """Every word the four checkboxes contribute, in the order a name writes them.

    "(Large)" is one of them and always the last: it is written differently — in
    brackets — but it is put on and taken off exactly as the other three are. It
    is never hoisted into a folder name: it describes the road rather than the
    count, so it stays on the one location it is true of. Mirrors
    atrOptionWords() in frontend/src/naming.ts.
    """
    words = atr_study_options(p, hoisted)
    return [*words, ATR_LARGE_SUFFIX] if p.atr_large else words


def atr_options_tail(p: Pin, hoisted: Sequence[str] = ()) -> str:
    """Everything the four checkboxes add to a name, leading space and all.

    " Volume Class Speed (Large)", down to "" when nothing is ticked. Its
    counterpart in frontend/src/naming.ts is used twice over — to build the
    automatic name and to bring a typed one up to date when a box is ticked —
    so it lives here as one function too, and the two stay comparable.
    """
    words = atr_option_words(p, hoisted)
    return f" {' '.join(words)}" if words else ""


# ── Study folders ───────────────────────────────────────────────────────────
# The four folders the export files the app's own pins into. Their names are
# the analyst's — see study_folder_name — and the ATR folder's says what every
# counter in it is measuring, so the pins inside only have to say how they
# differ. NOTE: frontend/src/naming.ts mirrors this section; keep both in sync.

#: The folders the app files its own pins into, in the order the export writes
#: them — DWY after ATR and before OTHER (DEV-358), the order the study-type
#: dropdown lists them in. A folder's place in the arrangement is this key
#: whatever it is called, so renaming one does not make it a different folder.
STUDY_FOLDER_TYPES: tuple[str, ...] = ("TMC", "ATR", "DWY", "OTHER")


def in_study_folder(p: Pin) -> bool:
    """Whether the export files this pin into its type's folder.

    False for an unclassified pin, one that came up inside a folder of the
    client's own, and one the analyst dragged to the top of a container — none
    of which are under a study folder, so none can have their options spoken
    for by one. The same test _folder_path makes in kmz_builder, from the pin
    alone. Mirrors inStudyFolder() in frontend/src/naming.ts.
    """
    if p.type == "SOURCE" or p.manual_placement:
        return False
    return all(not part.strip() for part in p.source_folder)


def shared_atr_options(pins: list[Pin]) -> list[str]:
    """The study option fields every ATR pin in the ATR folder is ticked for.

    What the folder can say once instead of every pin saying it: four counters
    all doing Volume and Class sit in "ATR (Volume Class)" as ATR-001 to
    ATR-004, and the one also doing Speed is "ATR-004 Speed". An intersection,
    so it empties the moment one counter differs and that word goes back onto
    the pins. Mirrors sharedAtrOptions() in frontend/src/naming.ts.
    """
    filed = [p for p in pins if p.type == "ATR" and in_study_folder(p)]
    if not filed:
        return []
    return [field for field, _ in ATR_STUDY_OPTIONS if all(getattr(p, field) for p in filed)]


def study_folder_name(
    pins: list[Pin], folder_type: str, names: Mapping[str, str] | None = None
) -> str:
    """What one study folder is called: the analyst's name for it, or the app's.

    The app's is the bare type name, except for ATR, which adds what its pins
    have in common — "ATR (Volume Class)" — so a client opening the file reads
    what the counts collect without opening a placemark. A name the analyst
    typed replaces it outright and stops it moving. Mirrors studyFolderName()
    in frontend/src/naming.ts.
    """
    typed = ((names or {}).get(folder_type) or "").strip()
    if typed:
        return typed
    if folder_type != "ATR":
        return folder_type
    shared = shared_atr_options(pins)
    if not shared:
        return folder_type
    words = [word for field, word in ATR_STUDY_OPTIONS if field in shared]
    return f"{folder_type} ({' '.join(words)})"


def study_folder_names(
    pins: list[Pin], names: Mapping[str, str] | None = None
) -> dict[str, str]:
    """All four folder names at once — what the export writes and what the
    Places panel draws, from one rule so they cannot disagree."""
    return {kind: study_folder_name(pins, kind, names) for kind in STUDY_FOLDER_TYPES}


def build_names(pins: list[Pin]) -> list[str]:
    """Final KML names for every pin, numbered within each type group."""
    counters = {"TMC": 0, "ATR": 0, "DWY": 0, "OTHER": 0, "SOURCE": 0}
    # Over the whole list, once: what the ATR folder says for all of them is
    # what none of them has to repeat.
    hoisted = shared_atr_options(pins)
    names: list[str] = []
    for pin in pins:
        # Every pin takes its place in the run, the ones carrying a client's own
        # id included: that id rides along in the name, it does not stand in for
        # the number, so three imported as 821007, 821014, 821017 are still
        # ATR-001, ATR-002, ATR-003.
        counters[pin.type] += 1
        names.append(_name_for(pin, counters[pin.type], hoisted))
    return names


def build_name(pins: list[Pin], index: int) -> str:
    """Name of a single pin, given the whole list (used by tests/preview parity)."""
    return build_names(pins)[index]


def _tagged(name: str, p: Pin) -> str:
    """`name` with the client's own reference for the location after it.

    "TMC-001 ABC-12345" — our number for the location and theirs, side by side,
    separated by a single space. It goes on the stem rather than the end of the
    whole name because it identifies the place, not the study: "TMC-001
    ABC-12345 6HR (2 PERSON)" reads as that location, counted that way.

    Bare, not bracketed: the id is how the client refers to that junction in
    their own records, so the exported placemark reads the way their paperwork
    does. Mirrors tagged() in frontend/src/naming.ts.
    """
    custom_id = _custom_id_of(p)
    return f"{name} {custom_id}" if custom_id else name


def _tagged_override(name: str, p: Pin) -> str:
    """A typed name with the client's id put back on the end of it.

    A name override is the exact exported name, but the Custom ID is not part of
    the name somebody is choosing — it is the client's reference for the
    junction, and losing it to a rename means the location can no longer be
    matched back to their records. So it rides along: type "Creek Rd count" over
    "ATR-001 821007" and the pin exports as "Creek Rd count 821007".

    Only when the typed text is not already carrying it, so a name the app put
    in the field — and anything typed with the id still on it — is not tagged
    twice. A hyphen counts as an edge as much as a space does, so "ATR-821007"
    is already carrying 821007. Mirrors taggedOverride() in
    frontend/src/naming.ts.
    """
    custom_id = _custom_id_of(p)
    if not custom_id:
        return name
    if re.search(rf"(^|[\s-]){re.escape(custom_id)}($|[\s-])", name):
        return name
    return f"{name} {custom_id}"


def _name_for(p: Pin, n: int, hoisted: Sequence[str] = ()) -> str:
    # A full-name override, when set, is the exact exported name — but the
    # client's own id is not part of the name being chosen, so it rides along.
    override = p.name_override.strip()
    if override:
        return _tagged_override(override, p)

    # An unclassified pin is still the client's — no prefix, no counter, no
    # study fields; it exports under the name it was uploaded with.
    stem = p.source_name.strip()
    if p.type == "SOURCE":
        return stem or p.orig_name

    prefix = p.label.strip() or p.type
    # A client's name stands in for the whole "<prefix>-NNN" stem, so a pin they
    # named keeps that name once it is classified.
    name = stem or f"{prefix}-{pad(n)}"

    if p.type == "OTHER":
        suffix = p.other_suffix.strip().lstrip("-")
        # A client's name takes a suffix only when one was actually typed —
        # "Bon Air St-001" would be the app numbering it never asked for.
        if suffix:
            name = f"{stem}-{suffix}" if stem else f"{prefix}-{suffix}"
        return _tagged(name, p)

    name = _tagged(name, p)

    # A driveway count is its name and nothing more (DEV-358): no study
    # settings to append, whatever fields a pin retyped to DWY once carried.
    if p.type == "DWY":
        return name

    if p.type == "TMC":
        duration = p.tmc_duration.strip()
        if duration:
            name += f" {duration}"
        # The Person count never reaches the name (DEV-367): it went on as
        # "(2 PERSON)" until then, and is kept in the Person field alone.
        return name

    # ATR: the ticked study options in their fixed order, then "(Large)" for a
    # site of more than 2 lanes. Nothing ticked leaves the stem as it stands, so
    # a pin nobody has said anything about exports as plain "ATR-001".
    #
    # Minus whatever the ATR folder already says, for a pin filed in it — the
    # difference is the only part worth reading twice. A pin in a client's own
    # folder is under no such heading and keeps every word.
    return name + atr_options_tail(p, hoisted if in_study_folder(p) else ())


# ── Output filename ─────────────────────────────────────────────────────────
# What the analyst types in "Output filename" is what the download is called,
# so the two rules below are all that stands between a typed name and the file
# on their disk. NOTE: frontend/src/naming.ts mirrors both so the browser names
# the download exactly as this names the attachment. Keep them in sync.

# The characters Windows refuses in a filename, which is the strictest of the
# machines these files land on. The slash matters most: the shared template's
# (City/State) placeholder carries one, and so does a location typed as
# "Austin/TX", and a slash left in a download's name is read as a folder that
# isn't there. A run of them collapses to one hyphen — a separator that still
# reads as a separator, so "Austin/TX" becomes "Austin-TX".
_UNSAFE_IN_FILENAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
# An extension the app itself puts on. Stripped before the chosen one is added
# so a name already ending in ".kmz" — pasted, or typed by somebody being
# thorough — does not export as "….kmz.kmz".
_EXPORT_SUFFIX = re.compile(r"\.(kmz|kml|csv)\s*$", re.IGNORECASE)


def safe_file_stem(name: str, fallback: str = "Output") -> str:
    """A typed output name as a filename, with no extension on it yet.

    Trailing dots and spaces go too: Windows drops them silently when it saves,
    so a name ending in one is not the name the analyst would get back.
    """
    stem = _UNSAFE_IN_FILENAME.sub("-", _EXPORT_SUFFIX.sub("", (name or "").strip()))
    return stem.strip(" .") or fallback


def export_filename(name: str, export_format: str, fallback: str = "Output") -> str:
    """The name an export downloads as: the typed name, then the extension once."""
    return f"{safe_file_stem(name, fallback)}.{export_format}"
