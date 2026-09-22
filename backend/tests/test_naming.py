"""Naming rules ported from buildName() in mapping_tool_v3.0.html."""
import pytest

from app.constants import DEFAULT_FILENAME_TEMPLATE
from app.models import Pin
from app.naming import (
    build_name,
    build_names,
    export_filename,
    safe_file_stem,
    seq_in_name,
    visible_seq,
)


def make(type_="TMC", **kwargs) -> Pin:
    return Pin(lat=40.0, lon=-73.0, type=type_, **kwargs)


@pytest.mark.parametrize(
    "name,expected",
    [
        ("ATR-001", 1),
        ("CAM-001", 1),
        # The study settings trailing the stem are not the number.
        ("ATR-012 Volume Class", 12),
        ("ATR-012 Volume Class Speed (Large)", 12),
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
    pin = make("OTHER", tmc_duration="6HR", atr_volume=True, atr_large=True)
    assert build_name([pin], 0) == "OTHER-001"


def test_other_suffix_can_be_overridden():
    pins = [
        make("OTHER", label="ASBW", other_suffix="  007  "),
        make("OTHER"),
    ]
    assert build_names(pins) == ["ASBW-007", "OTHER-002"]


def test_other_suffix_ignores_leading_dash():
    assert build_name([make("OTHER", label="ASBW", other_suffix="-ABC")], 0) == "ASBW-ABC"


# ── ATR study options (DEV-355) ─────────────────────────────────────────────
# Four checkboxes in place of the old duration and region-specific count type:
# Volume, Class and Speed, plus "more than 2 lanes". Every combination of them
# is enumerated below — that is the whole naming rule, and the frontend's
# "buildNames — ATR study options" block asserts the identical table.


ATR_COMBINATIONS = [
    # (volume, klass, speed, large, name)
    (False, False, False, False, "ATR-001"),
    (True, False, False, False, "ATR-001 Volume"),
    (False, True, False, False, "ATR-001 Class"),
    (False, False, True, False, "ATR-001 Speed"),
    (True, True, False, False, "ATR-001 Volume Class"),
    (True, False, True, False, "ATR-001 Volume Speed"),
    (False, True, True, False, "ATR-001 Class Speed"),
    (True, True, True, False, "ATR-001 Volume Class Speed"),
    (False, False, False, True, "ATR-001 (Large)"),
    (True, False, False, True, "ATR-001 Volume (Large)"),
    (False, True, False, True, "ATR-001 Class (Large)"),
    (False, False, True, True, "ATR-001 Speed (Large)"),
    (True, True, False, True, "ATR-001 Volume Class (Large)"),
    (True, False, True, True, "ATR-001 Volume Speed (Large)"),
    (False, True, True, True, "ATR-001 Class Speed (Large)"),
    (True, True, True, True, "ATR-001 Volume Class Speed (Large)"),
]


@pytest.mark.parametrize("volume,klass,speed,large,expected", ATR_COMBINATIONS)
def test_every_combination_of_atr_study_options(volume, klass, speed, large, expected):
    pin = make("ATR", atr_volume=volume, atr_class=klass, atr_speed=speed, atr_large=large)
    assert build_name([pin], 0) == expected


def test_a_new_atr_pin_starts_with_nothing_ticked():
    """The defaults are all four off, so a fresh pin is simply "ATR-001"."""
    pin = make("ATR")
    assert (pin.atr_volume, pin.atr_class, pin.atr_speed, pin.atr_large) == (
        False, False, False, False,
    )
    assert build_name([pin], 0) == "ATR-001"


def test_study_options_keep_their_order_however_they_were_ticked():
    """The order is the rule's, not the analyst's — two counters doing the same
    study have to produce the same name."""
    ticked_backwards = make("ATR", atr_speed=True, atr_class=True, atr_volume=True)
    assert build_name([ticked_backwards], 0) == "ATR-001 Volume Class Speed"


def test_large_is_the_only_bracketed_option_and_comes_last():
    pin = make("ATR", atr_class=True, atr_speed=True, atr_large=True)
    name = build_name([pin], 0)
    assert name == "ATR-001 Class Speed (Large)"
    assert name.count("(") == 1
    assert name.endswith("(Large)")


def test_study_options_follow_the_pin_s_own_number():
    pins = [make("ATR"), make("ATR", atr_volume=True), make("ATR", atr_large=True)]
    assert build_names(pins) == ["ATR-001", "ATR-002 Volume", "ATR-003 (Large)"]


def test_study_options_follow_a_custom_label():
    pin = make("ATR", label="ASBW", atr_volume=True, atr_speed=True)
    assert build_name([pin], 0) == "ASBW-001 Volume Speed"


def test_study_options_are_appended_to_a_kept_client_name():
    pin = make("ATR", source_name="Bon Air St", atr_volume=True, atr_large=True)
    assert build_name([pin], 0) == "Bon Air St Volume (Large)"


def test_study_options_say_nothing_about_the_pin_s_color():
    """speed_request turns the pin green; atr_speed writes a word in the name.

    Two different questions that happen to share a word, so neither may leak
    into the other's answer.
    """
    assert build_name([make("ATR", speed_request=True)], 0) == "ATR-001"
    assert build_name([make("ATR", atr_speed=True)], 0) == "ATR-001 Speed"


def test_name_override_is_used_verbatim():
    assert build_name([make("TMC", name_override="TMC-005")], 0) == "TMC-005"


def test_name_override_short_circuits_type_extras():
    pin = make("TMC", name_override="Main & 5th", tmc_duration="48HR", persons=3)
    assert build_name([pin], 0) == "Main & 5th"
    atr = make("ATR", name_override="Count 7", atr_volume=True, atr_class=True,
               atr_speed=True, atr_large=True)
    assert build_name([atr], 0) == "Count 7"
    other = make("OTHER", name_override="Gate B", label="X", other_suffix="Z")
    assert build_name([other], 0) == "Gate B"


def test_blank_name_override_falls_back_to_auto_name():
    assert build_name([make("TMC", name_override="   ")], 0) == "TMC-001"


def test_name_override_does_not_disturb_numbering():
    pins = [make("TMC", name_override="Custom"), make("TMC")]
    assert build_names(pins) == ["Custom", "TMC-002"]


# ── The client's own Custom ID ──────────────────────────────────────────────
# A location list can carry the client's reference for each location. When it
# does, that id is bracketed onto the name the app already built for the pin:
# "TMC-001 ABC-12345". It tags the pin, it does not number it — the "-001" is
# still the app's, and still moves when the list is reordered. Mirrored by the
# custom-id tests in frontend/src/naming.test.ts.


def test_custom_id_follows_the_number_after_a_space():
    assert build_name([make("TMC", custom_id="ABC-12345")], 0) == "TMC-001 ABC-12345"


def test_custom_id_is_kept_verbatim():
    """An id is a label, not a number — leading zeros and letters both survive."""
    assert build_name([make("ATR", custom_id="0042-B")], 0) == "ATR-001 0042-B"


def test_custom_id_takes_its_place_in_the_run():
    """Every pin is numbered, tagged or not, so the run has no holes in it."""
    pins = [make("ATR", custom_id="821007"), make("ATR"), make("ATR", custom_id="821014"),
            make("ATR")]
    assert build_names(pins) == [
        "ATR-001 821007", "ATR-002", "ATR-003 821014", "ATR-004",
    ]


def test_the_study_settings_follow_the_id():
    """The id belongs to the location; the settings describe the study of it."""
    pin = make("ATR", custom_id="821007", atr_volume=True, atr_class=True,
               atr_large=True)
    assert build_name([pin], 0) == "ATR-001 821007 Volume Class (Large)"


def test_a_tmc_wears_its_id_ahead_of_its_duration_and_persons():
    pin = make("TMC", custom_id="ABC-12345", tmc_duration="6HR", persons=2)
    assert build_name([pin], 0) == "TMC-001 ABC-12345 6HR (2 PERSON)"


def test_custom_id_follows_a_label():
    assert build_name([make("ATR", label="ASBW", custom_id="821007")], 0) == (
        "ASBW-001 821007"
    )


def test_a_prepped_list_numbers_straight_through():
    """The whole point of the change: id or no id, the run reads 001, 002, 003."""
    pins = [make("TMC", custom_id="ABC-12345"), make("TMC"), make("TMC", custom_id="ABC-12347")]
    assert build_names(pins) == ["TMC-001 ABC-12345", "TMC-002", "TMC-003 ABC-12347"]


def test_reordering_moves_the_number_and_leaves_the_id_alone():
    """Dragging a card up renumbers it; the id it carries is not the app's to move."""
    pins = [make("TMC", custom_id="ABC-12345"), make("TMC", custom_id="ABC-12346")]
    assert build_names(pins) == ["TMC-001 ABC-12345", "TMC-002 ABC-12346"]
    assert build_names(pins[::-1]) == ["TMC-001 ABC-12346", "TMC-002 ABC-12345"]


def test_blank_custom_id_leaves_no_trailing_space_behind():
    assert build_name([make("ATR", custom_id="   ")], 0) == "ATR-001"


def test_a_custom_id_rides_along_on_a_name_override():
    """Renaming a pin must not discard the client's reference for the location."""
    assert build_name([make("ATR", custom_id="821007", name_override="Count 7")], 0) == (
        "Count 7 821007"
    )


@pytest.mark.parametrize("typed", [
    "ATR-004 821007",
    "ATR-004 821007 Volume Class",
    # A hyphen is an edge as much as a space is.
    "ATR-821007",
])
def test_a_custom_id_already_in_the_typed_name_is_not_tagged_on_twice(typed):
    assert build_name([make("ATR", custom_id="821007", name_override=typed)], 0) == typed


def test_a_custom_id_is_not_read_out_of_a_longer_word():
    assert build_name([make("ATR", custom_id="821007", name_override="Count 8210071")], 0) == (
        "Count 8210071 821007"
    )


def test_an_override_on_a_pin_with_no_custom_id_is_left_alone():
    assert build_name([make("ATR", name_override="Count 7")], 0) == "Count 7"


def test_a_custom_id_that_would_read_as_a_pattern_is_escaped():
    assert build_name([make("ATR", custom_id="A.C", name_override="ABC")], 0) == "ABC A.C"
    assert build_name([make("ATR", custom_id="A.C", name_override="Count A.C")], 0) == "Count A.C"


def test_a_client_name_still_stands_in_for_the_whole_stem():
    """source_name replaces "<prefix>-<number>" outright; the id still tags it."""
    pin = make("ATR", custom_id="821007", source_name="Bon Air St")
    assert build_name([pin], 0) == "Bon Air St 821007"


def test_a_typed_other_suffix_keeps_the_custom_id():
    """The suffix is the analyst's numbering; the id is the client's reference.

    They no longer compete for one slot, so a pin can wear both.
    """
    pins = [make("OTHER", custom_id="821007", other_suffix="ABC"),
            make("OTHER", custom_id="821014")]
    assert build_names(pins) == ["OTHER-ABC 821007", "OTHER-002 821014"]


def test_a_bracketed_id_is_never_read_as_the_pin_number():
    """visible_seq pairs a camera to a pin; a client's id must not sway that."""
    # The app's own number is always ahead of the id in the stem, and the first
    # group found wins, so the id's digits are never read as the position.
    assert seq_in_name("TMC-001 ABC-12345") == 1
    assert seq_in_name("TMC-007 ABC-12345 6HR (2 PERSON)") == 7
    # A pin with no number of its own is declined outright, which is what stops
    # a bare id at the end of a client's name reading as a position.
    assert visible_seq(make("ATR", custom_id="ABC-12345", source_name="Bon Air St"),
                       "Bon Air St ABC-12345") is None
    assert visible_seq(make("TMC", custom_id="ABC-12345"), "TMC-001 ABC-12345") == 1


# ── The output filename ─────────────────────────────────────────────────────
# Mirrored by safeFileStem/exportFileName in frontend/src/naming.ts, which
# names the download. These cases are the contract both sides keep.


def test_the_shared_template_survives_being_made_safe():
    """Reset, then export without typing: the name is the template, readable.

    Only the (City/State) slash may move, and it becomes a hyphen — every other
    character of the convention has to come through untouched, or "the same
    template everywhere" stops meaning the same filename everywhere.
    """
    assert safe_file_stem(DEFAULT_FILENAME_TEMPLATE) == (
        "MAP_(Firm)_(Client Name)_(City-State)_(Dates)_v#"
    )


@pytest.mark.parametrize(
    "typed,expected",
    [
        # A completed name comes through as typed.
        ("MAP_Kimley_Acme_Austin-TX_2026-09-22_v1",
         "MAP_Kimley_Acme_Austin-TX_2026-09-22_v1"),
        # The city and state as somebody would write them: the separator has to
        # become one a filesystem will take, not disappear into the words.
        ("MAP_Kimley_Acme_Austin/TX_2026-09-22_v1",
         "MAP_Kimley_Acme_Austin-TX_2026-09-22_v1"),
        # Windows' other refusals, and a whole path pasted in.
        ('MAP_A:B*C?D"E<F>G|H', "MAP_A-B-C-D-E-F-G-H"),
        ("C:\\Users\\me\\MAP_Acme_v1", "C-Users-me-MAP_Acme_v1"),
        # Saved under a trailing dot or space, Windows drops it silently — so
        # the name the analyst reads back is not the one they typed.
        ("MAP_Acme_v1. ", "MAP_Acme_v1"),
        # Nothing to name it after.
        ("", "Output"),
        ("   ", "Output"),
    ],
)
def test_a_typed_name_becomes_a_filename(typed, expected):
    assert safe_file_stem(typed) == expected


@pytest.mark.parametrize(
    "typed,export_format,expected",
    [
        ("MAP_Acme_v1", "kmz", "MAP_Acme_v1.kmz"),
        ("MAP_Acme_v1", "kml", "MAP_Acme_v1.kml"),
        # Typed with the extension already on it — once is once.
        ("MAP_Acme_v1.kmz", "kmz", "MAP_Acme_v1.kmz"),
        ("MAP_Acme_v1.KMZ", "kmz", "MAP_Acme_v1.kmz"),
        # Typed for one format, exported as the other: the extension is the
        # format actually being written, and there is still only one of it.
        ("MAP_Acme_v1.kmz", "kml", "MAP_Acme_v1.kml"),
        # A version is the end of the name, not an extension — ".v2" stays.
        ("MAP_Acme.v2", "kmz", "MAP_Acme.v2.kmz"),
    ],
)
def test_the_extension_goes_on_exactly_once(typed, export_format, expected):
    assert export_filename(typed, export_format) == expected
