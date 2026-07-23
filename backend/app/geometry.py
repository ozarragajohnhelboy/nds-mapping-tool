"""Numeric formatting helpers — kept numerically identical to the v3 macro."""


def js_num(value: float) -> str:
    """Format a float exactly the way JavaScript template literals do.

    Python's repr() already produces the same shortest round-trip decimal as
    JS for non-integral doubles; the only difference is integral values
    (JS: "40", Python: "40.0").
    """
    if value == int(value) and abs(value) < 1e16:
        return str(int(value))
    return repr(value)
