"""Pin display-name builder — port of buildName() from mapping_tool_v3.0.html.

Rules (unchanged from v3, plus the v4 name override):
- A non-blank name_override is used verbatim and short-circuits every rule below.
- Prefix is the pin's custom label if set, otherwise its type (TMC/ATR/OTHER).
- A zero-padded counter (-001, -002, …) is always appended, numbered within
  the pin's type group in list order.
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


def pad(n: int) -> str:
    return str(n).zfill(3)


def normalize_atr_duration(raw: str) -> str:
    """'48' | '48-' | '48HR' | '48 HR' | '48-HR' -> '48-HR'. Empty stays empty."""
    s = _HR_SUFFIX.sub("", raw.strip()).rstrip("-").strip()
    return f"{s}-HR" if s else ""


def build_names(pins: list[Pin]) -> list[str]:
    """Final KML names for every pin, numbered within each type group."""
    counters = {"TMC": 0, "ATR": 0, "OTHER": 0}
    names: list[str] = []
    for pin in pins:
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

    prefix = p.label.strip() or p.type
    name = f"{prefix}-{pad(n)}"

    if p.type == "TMC":
        duration = p.tmc_duration.strip()
        if duration:
            name += f" {duration}"
        if p.persons > 1:
            name += f" ({p.persons} PERSON)"
        return name

    if p.type == "OTHER":
        suffix = p.other_suffix.strip().lstrip("-") or pad(n)
        return f"{prefix}-{suffix}"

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
