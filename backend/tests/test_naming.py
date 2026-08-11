"""Naming rules ported from buildName() in mapping_tool_v3.0.html."""
import pytest

from app.models import Pin
from app.naming import build_name, build_names, normalize_atr_duration, seq_in_name


def make(type_="TMC", **kwargs) -> Pin:
    return Pin(lat=40.0, lon=-73.0, type=type_, **kwargs)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("ATR-001", 1),
        ("CAM-001", 1),
        # The study settings trailing the stem are not the number.
        ("ATR-012 48-HR VOLUME", 12),
        ("TMC-007 6HR (2 PERSON)", 7),
        # Nothing to read: the export pairs a camera with a pin by this number,
        # so "no number" has to stay distinguishable from "number zero".
        ("Camera 1", None),
        ("Bon Air St", None),
    ],
)
def test_the_number_a_name_carries(name, expected):
    assert seq_in_name(name) == expected


def test_single_tmc_default():
    assert build_name([make()], 0) == "TMC-001"


def test_numbering_is_per_type_group():
    pins = [make("TMC"), make("ATR"), make("TMC"), make("OTHER"), make("ATR")]
    assert build_names(pins) == ["TMC-001", "ATR-001", "TMC-002", "OTHER-001", "ATR-002"]


def test_pad_reaches_three_digits():
    pins = [make("TMC") for _ in range(12)]
    assert build_names(pins)[11] == "TMC-012"


def test_label_overrides_type_prefix():
    assert build_name([make("TMC", label="CROSSING")], 0) == "CROSSING-001"


def test_blank_label_falls_back_to_type():
    assert build_name([make("ATR", label="   ")], 0) == "ATR-001"


def test_tmc_duration_and_persons():
    pin = make("TMC", tmc_duration="6HR", persons=3)
    assert build_name([pin], 0) == "TMC-001 6HR (3 PERSON)"


def test_tmc_single_person_has_no_suffix():
    pin = make("TMC", tmc_duration="48HR", persons=1)
    assert build_name([pin], 0) == "TMC-001 48HR"


def test_tmc_duration_is_trimmed_and_blank_ignored():
    assert build_name([make("TMC", tmc_duration="  6HR 2PPL  ")], 0) == "TMC-001 6HR 2PPL"
    assert build_name([make("TMC", tmc_duration="   ")], 0) == "TMC-001"


def test_other_is_prefix_and_counter_only():
    pin = make("OTHER", tmc_duration="6HR", atr_subtype_select="24-HR VOLUME")
    assert build_name([pin], 0) == "OTHER-001"


def test_other_suffix_can_be_overridden():
    pins = [
        make("OTHER", label="ASBW", other_suffix="  007  "),
        make("OTHER"),
    ]
    assert build_names(pins) == ["ASBW-007", "OTHER-002"]


def test_other_suffix_ignores_leading_dash():
    assert build_name([make("OTHER", label="ASBW", other_suffix="-ABC")], 0) == "ASBW-ABC"


def test_atr_subtype_only():
    pin = make("ATR", atr_subtype_select="24-HR VOLUME")
    assert build_name([pin], 0) == "ATR-001 24-HR VOLUME"


@pytest.mark.parametrize("raw", ["48", "48-", "48HR", "48 HR", "48-HR", " 48-hr "])
def test_atr_custom_duration_replaces_subtype_prefix(raw):
    pin = make("ATR", atr_subtype_select="24-HR VOLUME CLASS (2 MACHINES)",
               atr_duration_custom=raw)
    assert build_name([pin], 0) == "ATR-001 48-HR VOLUME CLASS (2 MACHINES)"


def test_atr_custom_duration_without_subtype_forms_volume():
    pin = make("ATR", atr_duration_custom="72")
    assert build_name([pin], 0) == "ATR-001 72-HR VOLUME"


def test_atr_no_duration_no_subtype():
    assert build_name([make("ATR")], 0) == "ATR-001"


def test_name_override_is_used_verbatim():
    assert build_name([make("TMC", name_override="TMC-005")], 0) == "TMC-005"


def test_name_override_short_circuits_type_extras():
    pin = make("TMC", name_override="Main & 5th", tmc_duration="48HR", persons=3)
    assert build_name([pin], 0) == "Main & 5th"
    atr = make("ATR", name_override="Count 7", atr_duration_custom="72",
               atr_subtype_select="24-HR VOLUME")
    assert build_name([atr], 0) == "Count 7"
    other = make("OTHER", name_override="Gate B", label="X", other_suffix="Z")
    assert build_name([other], 0) == "Gate B"


def test_blank_name_override_falls_back_to_auto_name():
    assert build_name([make("TMC", name_override="   ")], 0) == "TMC-001"


def test_name_override_does_not_disturb_numbering():
    pins = [make("TMC", name_override="Custom"), make("TMC")]
    assert build_names(pins) == ["Custom", "TMC-002"]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("48", "48-HR"), ("48-", "48-HR"), ("48-HR", "48-HR"), ("48hr", "48-HR"),
     ("72 HRS", "72-HR"), ("", ""), ("  ", ""), ("-HR", "")],
)
def test_normalize_atr_duration(raw, expected):
    assert normalize_atr_duration(raw) == expected
