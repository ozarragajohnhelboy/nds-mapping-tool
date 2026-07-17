import math

from app.geometry import js_num, square_ring_coords


def test_ring_is_closed_five_point_square():
    ring = square_ring_coords(40.6, -73.9, 50)
    points = [tuple(map(float, p.split(","))) for p in ring.split(" ")]
    assert len(points) == 5
    assert points[0] == points[4]
    # All corners at equal distance from center (in scaled degrees)
    lat0, lon0 = 40.6, -73.9
    cos_lat = math.cos(math.radians(lat0))
    dists = [
        math.hypot((lon - lon0) * cos_lat, lat - lat0)
        for lon, lat, _ in points[:4]
    ]
    assert max(dists) - min(dists) < 1e-12
    # 50 m from center on a 6371 km sphere, in degrees
    expected = 50 / 6371000 * 180 / math.pi
    assert abs(dists[0] - expected) < 1e-9
    # Axis-aligned square: exactly two distinct longitudes and latitudes
    assert len({round(p[0], 12) for p in points}) == 2
    assert len({round(p[1], 12) for p in points}) == 2


def test_js_num_matches_javascript_formatting():
    assert js_num(-73.92072885478497) == "-73.92072885478497"
    assert js_num(40.0) == "40"
    assert js_num(0.0) == "0"
    assert js_num(-0.5) == "-0.5"
