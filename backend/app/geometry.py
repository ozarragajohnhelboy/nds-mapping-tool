"""Numeric formatting helpers — kept numerically identical to the v3 macro."""
import math
from collections.abc import Sequence

from .models import LatLon

# One degree of latitude, in metres. Longitude shrinks towards the poles, which
# the cosine below accounts for.
_METRES_PER_DEGREE = 111_320.0


def js_num(value: float) -> str:
    """Format a float exactly the way JavaScript template literals do.

    Python's repr() already produces the same shortest round-trip decimal as
    JS for non-integral doubles; the only difference is integral values
    (JS: "40", Python: "40.0").
    """
    if value == int(value) and abs(value) < 1e16:
        return str(int(value))
    return repr(value)


def flat_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Approximate metres between two points, treating the map as a plane.

    Everything this is asked about — which pin a camera was placed at, which
    camera a path was drawn beside — is a few hundred metres at most, over which
    an equirectangular approximation is exact enough to pick the same nearest
    thing a great-circle distance would.
    """
    mean_lat = math.radians((lat1 + lat2) / 2)
    dx = (lon2 - lon1) * math.cos(mean_lat)
    dy = lat2 - lat1
    return math.hypot(dx, dy) * _METRES_PER_DEGREE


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
