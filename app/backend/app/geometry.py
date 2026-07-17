"""Polygon ring generation — port of generateCoords() from v3, kept
numerically identical (equirectangular offsets on a spherical Earth).
"""
import math

EARTH_RADIUS_M = 6371000.0


def js_num(value: float) -> str:
    """Format a float exactly the way JavaScript template literals do.

    Python's repr() already produces the same shortest round-trip decimal as
    JS for non-integral doubles; the only difference is integral values
    (JS: "40", Python: "40.0").
    """
    if value == int(value) and abs(value) < 1e16:
        return str(int(value))
    return repr(value)


def square_ring_coords(lat: float, lon: float, radius_m: float) -> str:
    """Closed 4-corner ring around (lat, lon) as 'lon,lat,0 …' KML coordinates.

    Corners sit at 45°/135°/225°/315° at `radius_m` from the center, i.e. an
    axis-aligned square with half-side radius*sin(45°) ≈ 35.36 m for 50 m.
    Five points: the first corner is repeated to close the ring.
    """
    offset = math.pi / 4
    points = []
    for i in range(5):
        angle = (i * 2 * math.pi / 4) + offset
        d_lat = (radius_m * math.sin(angle) / EARTH_RADIUS_M) * (180 / math.pi)
        d_lon = (radius_m * math.cos(angle) / EARTH_RADIUS_M) * (180 / math.pi) / math.cos(
            lat * math.pi / 180
        )
        points.append(f"{js_num(lon + d_lon)},{js_num(lat + d_lat)},0")
    return " ".join(points)
