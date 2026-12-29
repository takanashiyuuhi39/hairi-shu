from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_phase8b_maka_board_and_coach_drawer_wiring():
    turn_js = (ROOT / "static/turn_view.js").read_text("utf-8")
    for token in (
        "maka-board",
        "maka-table-shell",
        "maka-center-hud",
        "maka-hand-tray",
        "has-rec-gutter",
        "hand-rec-badge",
        "maka-dock",
        "cand-toggle-btn",
        "coach-drawer",
        "groupSeatCalls",
        "formatCompactMeld",
        "bindSameTileHighlight",
    ):
        assert token in turn_js, token
    # All opponent rivers are directly visible on the felt board (no collapsible <details> wrapper).
    assert "查看四家牌河" not in turn_js
    assert "查看三家牌河" not in turn_js

    css = (ROOT / "static/index.css").read_text("utf-8")
    assert "--river-tile-w:clamp(18.5px,5.1vw,22px)" in css
    assert "grid-template-areas:" in css
    assert ".hand-rec-badge{" in css and "position:absolute;top:-15px" in css
    assert ".tile{color-scheme:light;" in css
    assert ".maka-board.is-3p .maka-3p-placeholder{display:none}" in css
    assert "@media(prefers-color-scheme:dark)" in css

    html = (ROOT / "index.html").read_text("utf-8")
    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html

    sw = (ROOT / "static/sw.js").read_text("utf-8")
    assert "mjai-shell-v31" in sw

    dockerfile = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in dockerfile
    for sh in sorted((ROOT / "deploy").glob("*.sh")):
        assert b"\r" not in sh.read_bytes()
