"""Phase 12 tests: Mikiri 4p_east ValueError hardening, stage logs, paste removal, portrait/landscape dual UI."""
import asyncio
import logging
from pathlib import Path
import subprocess
from types import SimpleNamespace

import pytest

from config import AnalysisError
from deploy.pack_cloud_run import DEPLOY_FILES
import mikiri_reviewer as mr

ROOT = Path(__file__).resolve().parent.parent


def _base_round(round_id=0, draws=None, discs=None, end_info=None, dora=None):
    hand = [11, 12, 13, 21, 22, 23, 31, 32, 33, 41, 41, 42, 42]
    draws = draws if draws is not None else [[14], [15], [16], [17]]
    discs = discs if discs is not None else [[60], [60], [60], [60]]
    end_info = end_info if end_info is not None else ["流局", [0, 0, 0, 0]]
    dora = dora if dora is not None else [19]
    return [
        [round_id, 0, 0],
        [25000, 25000, 25000, 25000],
        dora,
        [],
        hand, draws[0], discs[0],
        hand, draws[1], discs[1],
        hand, draws[2], discs[2],
        hand, draws[3], discs[3],
        end_info,
    ]


def test_mikiri_west_entry_and_abortive_draws():
    # round_id=8 -> West 1 (bakaze="W"), round_id=4 -> South 1 (bakaze="S")
    paipu = {
        "name": ["东", "南", "西", "北"],
        "log": [
            # West-entry round with 九種九牌 (no deltas, no discards)
            _base_round(round_id=8, draws=[[14], [], [], []], discs=[[], [], [], []], end_info=["九種九牌"]),
            # South-entry round with 四風連打 + 0 placeholder in draws/discs
            _base_round(round_id=4, draws=[[0, 14], [15], [16], [17]], discs=[[0, 60], [60], [60], [60]], end_info=["四風連打"]),
            # 三家和了 without deltas
            _base_round(round_id=0, end_info=["三家和了"]),
        ],
    }
    events = mr.tenhou_to_mjai(paipu, players=4)
    starts = [e for e in events if e["type"] == "start_kyoku"]
    assert [s["bakaze"] for s in starts] == ["W", "S", "E"]
    assert all(e.get("pai") != "?" for e in events if e["type"] == "dahai")

    # Empty-decision build_review_report must succeed without ValueError
    dummy_lines = [{"acted": False} for _ in events]
    report = mr.build_review_report(paipu, events, dummy_lines, actor=0, game_mode="4p_east")
    assert report["review"]["total_reviewed"] == 0
    assert len(report["review"]["kyokus"]) == 3


def test_mikiri_chained_kans_and_invalid_discard_placeholder():
    # Chained ankan + kakan with extra dora markers and non-numeric placeholder
    rd = _base_round(
        round_id=0,
        draws=[[11, 12, 13], [21], [22], [23]],
        discs=[["1111a11", "222k22", "bad_token"], [60], [60], [60]],
        dora=[19, 29, 39],
    )
    paipu = {"name": ["A", "B", "C", "D"], "log": [rd]}
    events = mr.tenhou_to_mjai(paipu, players=4)
    types = [e["type"] for e in events]
    assert "ankan" in types
    assert "kakan" in types
    assert all(e.get("pai") != "?" for e in events if e["type"] == "dahai")


def test_mikiri_stage_logging_is_sanitized(monkeypatch, caplog):
    async def run():
        cfg = SimpleNamespace(
            mikiri_cli="dummy",
            mikiri_4p_model="dummy",
            mikiri_bot="C",
            mikiri_timeout=5,
            threshold=0.5,
        )
        monkeypatch.setattr(mr, "prepare_mikiri", lambda *a, **k: (["dummy"], Path(".")))
        monkeypatch.setattr(mr, "tenhou_to_mjai", lambda *a, **k: (_ for _ in ()).throw(ValueError("secret_player_name_123")))
        with caplog.at_level(logging.ERROR, logger="mikiri_reviewer"):
            with pytest.raises(AnalysisError) as exc:
                await mr.review_mikiri(cfg, asyncio.Semaphore(1), Path("."), {"log": []}, 0, game_mode="4p_east")
        assert exc.value.code == "ENGINE_DATA"
        assert any("MIKIRI_DATA stage=tenhou_to_mjai exception=ValueError" in r.message for r in caplog.records)
        assert all("secret_player_name_123" not in r.message for r in caplog.records)

    asyncio.run(run())


def test_phase12_ui_paste_removed_and_cache_v21():
    html = (ROOT / "index.html").read_text("utf-8")
    index_js = (ROOT / "static/index.js").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    turn_js = (ROOT / "static/turn_view.js").read_text("utf-8")
    css = (ROOT / "static/index.css").read_text("utf-8")

    # Paste button removed; clipBanner preserved
    assert 'id="paste"' not in html
    assert "$('paste')" not in index_js
    assert 'id="clipBanner"' in html
    assert "silentReadClipboard" in index_js

    # Cache v21 & packaging count
    assert "/static/index.css?v=32" in html
    assert "/static/index.js?v=32" in html
    assert "const CACHE_NAME = 'mjai-shell-v32';" in sw
    assert len(DEPLOY_FILES) == 119

    # Portrait restored (no 4dir/rotator/open-hands-strip) & isolated landscape namespace
    assert "maka-board-4dir" not in turn_js
    assert "river-rotator" not in css
    assert "open-hands-strip" not in css
    assert "ls-replay-overlay" in turn_js
    assert "ls-replay-wall-grid" in turn_js
    assert ".ls-replay-overlay{" in css


def test_phase12_protected_files_untouched():
    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()}
    assert "Dockerfile" not in changed
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Protected .sh modified: {path}"
