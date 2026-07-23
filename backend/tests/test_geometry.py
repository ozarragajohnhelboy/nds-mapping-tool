from app.geometry import js_num


def test_js_num_matches_javascript_formatting():
    assert js_num(-73.92072885478497) == "-73.92072885478497"
    assert js_num(40.0) == "40"
    assert js_num(0.0) == "0"
    assert js_num(-0.5) == "-0.5"
