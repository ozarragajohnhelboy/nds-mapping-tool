"""Numeric formatting helpers — kept numerically identical to the v3 macro."""
from collections.abc import Sequence

from .models import LatLon


def js_num(value: float) -> str:
    """Format a float exactly the way JavaScript template literals do.

    Python's repr() already produces the same shortest round-trip decimal as
    JS for non-integral doubles; the only difference is integral values
    (JS: "40", Python: "40.0").
    """
    if value == int(value) and abs(value) < 1e16:
        return str(int(value))
    return repr(value)


def point_in_ring(lat: float, lon: float, ring: Sequence[LatLon]) -> bool:
    """Whether a point falls inside a polygon ring, by ray casting.

    A horizontal ray is cast from the point and its crossings of the ring's
    edges counted: an odd number means inside. Study areas are city-block sized,
    so lat/lon are treated as plane coordinates — over that distance the
    curvature cannot move a pin to the other side of a boundary.

    A point exactly on an edge may come out either way; that is acceptable for
    what this decides (which KML folder a polygon is written into).
    """
    if len(ring) < 3:
        return False
    inside = False
    previous = len(ring) - 1
    for current in range(len(ring)):
        y1, x1 = ring[current].lat, ring[current].lon
        y2, x2 = ring[previous].lat, ring[previous].lon
        # Only edges that straddle the ray's latitude can cross it; of those,
        # count the ones whose crossing point lies east of the pin.
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
        previous = current
    return inside
