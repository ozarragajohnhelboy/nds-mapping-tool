"""Pin display-name builder — port of buildName() from mapping_tool_v3.0.html.

Rules (unchanged from v3, plus the v4 name override):
- A non-blank name_override is used verbatim and short-circuits every rule below.
- A pin from a client's file keeps that file's name (source_name) in place of
  the "<prefix>-NNN" stem, whatever study type it is given. Assigning a type
  must not rename somebody else's location out from under them; the study
  settings below still append to it, and typing a name replaces it outright.
- Prefix is the pin's custom label if set, otherwise its type (TMC/ATR/OTHER).
- A zero-padded counter (-001, -002, …) is always appended, numbered within
  the pin's type group in list order — unless the pin carries the client's own
  Custom ID, which is used in its place ("ATR-821007") and leaves the counter's
  run untouched.
- TMC: optional free-text duration, then "(N PERSON)" when persons > 1.
- ATR: a custom duration replaces the leading "24-HR" of the chosen subtype,
  or forms "<duration> VOLUME" when no subtype is chosen.
- OTHER: prefix + an optional suffix override (automatic counter when blank).

One deliberate fix over v3: the ATR custom duration is normalized so that
"48", "48-", "48HR" and "48-HR" all produce "48-HR". v3 concatenated blindly,
so typing "48-HR" (as its own placeholder suggested!) yielded "48-HR-HR …" when
a subtype was selected, while bare "48" yielded "48 VOLUME" without one.

NOTE: frontend/src/naming.ts mirrors this logic for the live preview.
Keep both in sync.
"""
import re

from .models import Pin

_HR_SUFFIX = re.compile(r"[\s-]*HRS?$", re.IGNORECASE)
_LEADING_HR = re.compile(r"^\d+-HR")
# The "-NNN" sequence group in a name (the number after the first hyphen).
_SEQ = re.compile(r"-(\d+)")


def pad(n: int) -> str:
    return str(n).zfill(3)


def seq_in_name(name: str) -> int | None:
    """The number a name carries in its "-NNN" group, or None when it has none.

    "ATR-001 48-HR VOLUME" -> 1, and "CAM-001" -> 1, which is what pairs the two
    up on export. Mirrors seqInName() in frontend/src/naming.ts.
    """
    match = _SEQ.search(name)
    return int(match.group(1)) if match else None


def normalize_atr_duration(raw: str) -> str:
    """'48' | '48-' | '48HR' | '48 HR' | '48-HR' -> '48-HR'. Empty stays empty."""
    s = _HR_SUFFIX.sub("", raw.strip()).rstrip("-").strip()
    return f"{s}-HR" if s else ""


def build_names(pins: list[Pin]) -> list[str]:
    """Final KML names for every pin, numbered within each type group."""
    counters = {"TMC": 0, "ATR": 0, "OTHER": 0, "SOURCE": 0}
    names: list[str] = []
    for pin in pins:
        # A pin wearing the client's own id is numbered by them, not by us, so
        # it takes no place in the counter's run: three routes imported as
        # ATR-821007/14/17 leave ATR-001 free for the next pin dropped on them.
        if not pin.custom_id.strip():
            counters[pin.type] += 1
        names.append(_name_for(pin, counters[pin.type]))
    return names


def build_name(pins: list[Pin], index: int) -> str:
    """Name of a single pin, given the whole list (used by tests/preview parity)."""
    return build_names(pins)[index]


def _name_for(p: Pin, n: int) -> str:
    # A full-name override, when set, is the exact exported name.
    override = p.name_override.strip()
    if override:
        return override

    # An unclassified pin is still the client's — no prefix, no counter, no
    # study fields; it exports under the name it was uploaded with.
    stem = p.source_name.strip()
    if p.type == "SOURCE":
        return stem or p.orig_name

    prefix = p.label.strip() or p.type
    # The client's own id for the location stands in for our counter, so a route
    # row that arrived carrying 821007 exports as ATR-821007.
    automatic = p.custom_id.strip() or pad(n)
    # A client's name stands in for the whole "<prefix>-NNN" stem, so a pin they
    # named keeps that name once it is classified.
    name = stem or f"{prefix}-{automatic}"

    if p.type == "TMC":
        duration = p.tmc_duration.strip()
        if duration:
            name += f" {duration}"
        if p.persons > 1:
            name += f" ({p.persons} PERSON)"
        return name

    if p.type == "OTHER":
        suffix = p.other_suffix.strip().lstrip("-")
        # A client's name takes a suffix only when one was actually typed —
        # "Bon Air St-001" would be the app numbering it never asked for.
        if stem:
            return f"{stem}-{suffix}" if suffix else stem
        # A suffix typed here is the analyst's decision about this pin and
        # outranks the id the file arrived with.
        return f"{prefix}-{suffix or automatic}"

    # ATR
    duration = normalize_atr_duration(p.atr_duration_custom)
    subtype = p.atr_subtype_select
    if duration and subtype:
        # "24-HR VOLUME CLASS …" -> "<duration> VOLUME CLASS …"
        # (lambda replacement so user input can't inject regex escapes)
        name += " " + _LEADING_HR.sub(lambda _: duration, subtype, count=1)
    elif duration:
        name += f" {duration} VOLUME"
    elif subtype:
        name += f" {subtype}"
    return name
