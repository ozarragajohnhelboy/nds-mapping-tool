from app.geometry import js_num, point_in_ring
from app.models import LatLon


def test_js_num_matches_javascript_formatting():
    assert js_num(-73.92072885478497) == "-73.92072885478497"
    assert js_num(40.0) == "40"
    assert js_num(0.0) == "0"
    assert js_num(-0.5) == "-0.5"


def ring(*points: tuple[float, float]) -> list[LatLon]:
    return [LatLon(lat=lat, lon=lon) for lat, lon in points]


SQUARE = ring((40.0, -74.0), (40.0, -73.0), (41.0, -73.0), (41.0, -74.0))


def test_point_inside_and_outside_a_square():
    assert point_in_ring(40.5, -73.5, SQUARE)
    assert not point_in_ring(41.5, -73.5, SQUARE)  # north of it
    assert not point_in_ring(40.5, -74.5, SQUARE)  # west of it
    assert not point_in_ring(40.5, -72.5, SQUARE)  # east of it


def test_a_closed_ring_repeating_its_first_point_behaves_the_same():
    closed = SQUARE + [SQUARE[0]]
    assert point_in_ring(40.5, -73.5, closed)
    assert not point_in_ring(39.5, -73.5, closed)


def test_concave_ring_excludes_the_notch():
    # A "C" opening east: the middle-right cell is outside the shape.
    c_shape = ring(
        (0.0, 0.0), (0.0, 3.0), (1.0, 3.0), (1.0, 1.0), (2.0, 1.0), (2.0, 3.0),
        (3.0, 3.0), (3.0, 0.0),
    )
    assert point_in_ring(1.5, 0.5, c_shape)  # the spine
    assert not point_in_ring(1.5, 2.0, c_shape)  # inside the notch


def test_degenerate_rings_contain_nothing():
    assert not point_in_ring(0.0, 0.0, [])
    assert not point_in_ring(0.0, 0.0, ring((0.0, 0.0), (1.0, 1.0)))
