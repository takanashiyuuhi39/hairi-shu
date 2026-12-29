import logging
from pathlib import Path

import pytest

from config import AnalysisError
from paipu_service import detect_game_mode, resolve_game_mode

ROOT = Path(__file__).resolve().parent.parent


@pytest.mark.parametrize(
    ("rule", "details", "ratingc", "expected"),
    [
        # Friendly & tournament 4p South / East
        ({"disp": "友人戦南喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 2, "dora_count": 3, "init_point": 25000, "special": []}, "PF4", "4p_south"),
        ({"disp": "友人戦東喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 1, "dora_count": 3, "init_point": 25000, "special": []}, "PF4", "4p_east"),
        ({"disp": "大会戦東喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 1, "special": []}, "PF4", "4p_east"),
        ({"disp": "友人戦東喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 1}, "PF4", "4p_east"),
        # Friendly & tournament 3p South (mode 12) / East (mode 11) with dora_count 2 or 3
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 12, "dora_count": 2, "init_point": 35000, "special": []}, "PF3", "3p_south"),
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 12, "dora_count": 3, "init_point": 35000, "special": []}, "PF3", "3p_south"),
        ({"disp": "三友人戦東喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 11, "dora_count": 2, "init_point": 35000, "special": []}, "PF3", "3p_east"),
        ({"disp": "三大会戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 12, "special": []}, "PF3", "3p_south"),
    ],
)
def test_standard_friendly_and_tournament_modes_accepted(rule, details, ratingc, expected):
    assert detect_game_mode(rule, details, ratingc=ratingc) == expected
    assert resolve_game_mode({"rule": rule, "_mjai_rules": details, "ratingc": ratingc}) == expected


@pytest.mark.parametrize(
    ("rule", "details", "ratingc"),
    [
        # No-red games
        ({"disp": "友人戦東喰", "aka51": 0, "aka52": 0, "aka53": 0}, {"mode": 1, "dora_count": 0}, "PF4"),
        ({"disp": "三友人戦南喰", "aka51": 0, "aka52": 0, "aka53": 0}, {"mode": 12, "dora_count": 0}, "PF3"),
        # Four red dora
        ({"disp": "友人戦南喰赤", "aka51": 1, "aka52": 2, "aka53": 1}, {"mode": 2, "dora_count": 4}, "PF4"),
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 2, "aka53": 1}, {"mode": 12, "dora_count": 4}, "PF3"),
        # Non-standard starting points
        ({"disp": "友人戦南喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 2, "init_point": 30000}, "PF4"),
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 12, "init_point": 40000}, "PF3"),
        # One-round / unknown mode
        ({"disp": "友人戦南喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 3}, "PF4"),
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 13}, "PF3"),
        # Real variant rules
        ({"disp": "友人戦南喰赤", "aka51": 1, "aka52": 1, "aka53": 1}, {"mode": 2, "special": ["guyi_mode"]}, "PF4"),
        ({"disp": "三友人戦南喰赤", "aka51": 0, "aka52": 1, "aka53": 1}, {"mode": 12, "special": ["dora3_mode"]}, "PF3"),
    ],
)
def test_variant_and_nonstandard_rules_rejected(rule, details, ratingc):
    assert detect_game_mode(rule, details, ratingc=ratingc) is None
    with pytest.raises(AnalysisError) as exc_info:
        resolve_game_mode({"rule": rule, "_mjai_rules": details, "ratingc": ratingc})
    assert exc_info.value.code == "RULE"


def test_rule_rejection_log_is_sanitized(caplog):
    payload = {
        "ref": "secret-match-uuid-1234",
        "name": ["AliceSecret", "BobSecret", "CarolSecret", "DaveSecret"],
        "ratingc": "PF4",
        "rule": {"disp": "友人戦南喰赤", "aka51": 1, "aka52": 1, "aka53": 1},
        "_mjai_rules": {"mode": 2, "dora_count": 3, "init_point": 30000, "special": ["guyi_mode"]},
    }
    with caplog.at_level(logging.INFO, logger="paipu_service"):
        with pytest.raises(AnalysisError) as exc_info:
            resolve_game_mode(payload)
    assert exc_info.value.code == "RULE"
    text = caplog.text
    assert "guyi_mode" in text
    assert "30000" in text
    assert "secret-match-uuid-1234" not in text
    assert "AliceSecret" not in text


def test_dark_mode_meta_css_and_sw_version():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "static" / "index.css").read_text(encoding="utf-8")
    sw = (ROOT / "static" / "sw.js").read_text(encoding="utf-8")

    assert '<meta name="color-scheme" content="light dark">' in html
    assert 'media="(prefers-color-scheme: light)" content="#F3F7FC"' in html
    assert 'media="(prefers-color-scheme: dark)" content="#0D1729"' in html

    assert "color-scheme:light dark" in css
    assert "@media(prefers-color-scheme:dark)" in css
    assert ".tile{color-scheme:light;" in css
    assert ".tile img{color-scheme:light;" in css
    assert "--chart-line:#4fd1b0" in css

    assert "const CACHE_NAME = 'mjai-shell-v31';" in sw
