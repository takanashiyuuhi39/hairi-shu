import asyncio
import json
import math
from pathlib import Path
import sys
from unittest.mock import AsyncMock

import httpx
import pytest

import llm_coach
import mikiri_reviewer
import profile_service
import reviewer
from config import AnalysisError, Settings

ROOT = Path(__file__).resolve().parents[1]


def _fixture(name):
    return json.loads((ROOT / "tests" / "fixtures" / f"{name}.json").read_text("utf-8"))


def _east_paipu():
    p = _fixture("paipu")
    p["rule"]["disp"] = "玉の間東喰赤"
    p["_mjai_rules"] = {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}
    return p


def _make_tile_danger(hot_tile: str | None = None, hot_opp: int = 0, danger_p: float = 0.25):
    probs = []
    hot_idx = mikiri_reviewer.physical_tile_index(hot_tile) if hot_tile else None
    for tidx in range(37):
        for opp in range(3):
            if tidx == hot_idx and opp == hot_opp:
                probs.extend([1.0 - danger_p, danger_p, 0.0, 0.0, 0.0, 0.0, 0.0])
            else:
                probs.extend([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
    return {"physical_tiles": 37, "opponents": 3, "classes": 7, "probs": probs}


def test_physical_tile_index_and_tile_danger_37_layout():
    assert len(mikiri_reviewer.MIKIRI_4P_PHYSICAL_TILES) == 37
    assert mikiri_reviewer.physical_tile_index("1m") == 0
    assert mikiri_reviewer.physical_tile_index("9m") == 8
    assert mikiri_reviewer.physical_tile_index("1p") == 9
    assert mikiri_reviewer.physical_tile_index("9p") == 17
    assert mikiri_reviewer.physical_tile_index("1s") == 18
    assert mikiri_reviewer.physical_tile_index("9s") == 26
    assert mikiri_reviewer.physical_tile_index("E") == 27
    assert mikiri_reviewer.physical_tile_index("C") == 33
    assert mikiri_reviewer.physical_tile_index("5mr") == 34
    assert mikiri_reviewer.physical_tile_index("0m") == 34
    assert mikiri_reviewer.physical_tile_index("5pr") == 35
    assert mikiri_reviewer.physical_tile_index("0p") == 35
    assert mikiri_reviewer.physical_tile_index("5sr") == 36
    assert mikiri_reviewer.physical_tile_index("0s") == 36

    td = _make_tile_danger("5sr", hot_opp=1, danger_p=0.32)
    summary = mikiri_reviewer.summarize_tile_danger(td, ["1m", "5sr", "0s"])
    assert summary["1m"] == 0.0
    assert math.isclose(summary["5sr"], 0.32, abs_tol=1e-4)
    # 0s normalizes to 5sr (deduplicated)
    assert "0s" not in summary

    # Guardrail B: malformed dimensions or probabilities safely return {}.
    assert mikiri_reviewer.summarize_tile_danger({"physical_tiles": 34, "opponents": 3, "classes": 7, "probs": []}, ["1m"]) == {}
    bad_probs = list(td["probs"][:-1])
    assert mikiri_reviewer.summarize_tile_danger({**td, "probs": bad_probs}, ["1m"]) == {}
    assert mikiri_reviewer.summarize_tile_danger(None, ["1m"]) == {}


def test_tenhou_to_mjai_4p_fixture_and_calls_and_riichi_ron():
    paipu = _fixture("paipu")
    expected_log = _fixture("review")["mjai_log"]
    actual_log = mikiri_reviewer.tenhou_to_mjai_4p(paipu)

    # Compare all draw/discard/start events against fixture ground truth.
    act_core = [e for e in actual_log if e["type"] in ("start_game", "start_kyoku", "tsumo", "dahai")]
    exp_core = [e for e in expected_log if e["type"] in ("start_game", "start_kyoku", "tsumo", "dahai")]
    assert len(act_core) == len(exp_core)
    assert act_core[0] == exp_core[0]
    assert {k: v for k, v in act_core[1].items() if k != "tehais"} == {
        k: v for k, v in exp_core[1].items() if k != "tehais"
    }
    assert act_core[1]["tehais"] == [mikiri_reviewer.sort_hand_tiles(h) for h in exp_core[1]["tehais"]]
    assert act_core[2:] == exp_core[2:]

    # Synthetic round with chi, pon, ankan, kakan, daiminkan, and riichi discard ending in ron (no reach_accepted).
    base_hand = [11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24]
    synthetic = {
        "name": ["P0", "P1", "P2", "P3"],
        "rule": {"disp": "玉の間東喰赤", "aka51": 1, "aka52": 1, "aka53": 1},
        "log": [[
            [0, 0, 0],
            [25000, 25000, 25000, 25000],
            [31, 32],
            [],
            base_hand, [25], [25],
            base_hand, ["p414141", 26], [26],
            base_hand, [], [],
            base_hand, [], [],
            ["和了", [8000, -8000, 0, 0], [1, 0, 1]],
        ]],
    }
    # First test pon path
    ev_pon = mikiri_reviewer.tenhou_to_mjai_4p(synthetic)
    assert any(e["type"] == "pon" and e["actor"] == 1 and e["pai"] == "E" for e in ev_pon)
    assert any(e["type"] == "hora" and e["actor"] == 1 and e["target"] == 0 for e in ev_pon)

    # Test riichi discard that gets ron'd -> NO reach_accepted emitted!
    riichi_ron = {
        "name": ["P0", "P1", "P2", "P3"],
        "rule": {"disp": "玉の間東喰赤", "aka51": 1, "aka52": 1, "aka53": 1},
        "log": [[
            [0, 0, 0],
            [25000, 25000, 25000, 25000],
            [31],
            [],
            base_hand, [29], ["r29"],
            base_hand, [], [],
            base_hand, [], [],
            base_hand, [], [],
            ["和了", [-8000, 8000, 0, 0], [1, 0, 1]],
        ]],
    }
    ev_rr = mikiri_reviewer.tenhou_to_mjai_4p(riichi_ron)
    assert any(e["type"] == "reach" and e["actor"] == 0 for e in ev_rr)
    assert not any(e["type"] == "reach_accepted" for e in ev_rr)


def test_build_review_report_reach_dahai_blunder_and_coach_compat():
    paipu = _east_paipu()
    mjai_log = [
        {"type": "start_game", "names": ["A", "B", "C", "D"]},
        {
            "type": "start_kyoku", "bakaze": "E", "kyoku": 4, "honba": 0, "kyotaku": 0, "oya": 3,
            "scores": [22800, 28500, 26700, 22000], "dora_marker": "5m",
            "tehais": [
                ["1m", "2m", "3m", "4p", "5pr", "6p", "2s", "3s", "4s", "6s", "7s", "8s", "9m"],
                ["1p"] * 13, ["2p"] * 13, ["3p"] * 13,
            ],
        },
        {"type": "tsumo", "actor": 0, "pai": "4m"},
        {"type": "reach", "actor": 0},
        {"type": "dahai", "actor": 0, "pai": "9m", "tsumogiri": False},
        {"type": "reach_accepted", "actor": 0},
        {"type": "tsumo", "actor": 1, "pai": "1s"},
        {"type": "dahai", "actor": 1, "pai": "1s", "tsumogiri": True},
        {"type": "ryukyoku", "deltas": [0, 0, 0, 0]},
        {"type": "end_kyoku"},
        {"type": "end_game"},
    ]
    # Construct 7 candidates; actual (reach_dahai 9m) ranks 7th to test Top-5 + actual retention.
    vp = [0.0] * 64
    vp[32] = 1.0  # midpoint EV = -6 + 15*32/63 ≈ 1.619
    top_k = [
        {"action_id": i, "prob": 0.14, "logit": 10.0 - i * 1.5,
         "mjai": {"type": "dahai", "actor": 0, "pai": f"{i+1}m", "tsumogiri": False}}
        for i in range(6)
    ] + [
        {"action_id": 164, "prob": 0.01, "logit": -5.0,
         "mjai": {"type": "reach_dahai", "actor": 0, "pai": "9m", "tsumogiri": False}}
    ]
    mikiri_lines = [
        {"acted": False},
        {"acted": False},
        {
            "acted": True,
            "temperature": 0.01,
            "top_k": top_k,
            "value_probs": vp,
            "tile_danger": _make_tile_danger("4m", hot_opp=2, danger_p=0.4),
        },
        # Echoed self reach must be skipped without creating a duplicate entry.
        {"acted": True, "temperature": 0.01, "top_k": [top_k[-1]]},
        {"acted": False},
        {"acted": False},
        {"acted": False},
        {"acted": False},
        {"acted": False},
        {"acted": False},
        {"acted": False},
    ]

    report = mikiri_reviewer.build_review_report(paipu, mjai_log, mikiri_lines, 0, bot="C", threshold=0.5)
    assert report["engine"] == "mikiri"
    assert report["game_length"] == "tonpuusen"
    entries = report["review"]["kyokus"][0]["entries"]
    assert len(entries) == 1
    e = entries[0]
    assert e["actual"]["type"] == "reach_dahai" and e["actual"]["pai"] == "9m"
    assert len(e["details"]) == 6  # top 5 + actual (ranked 7th)
    assert e["actual_index"] == 5
    assert e["is_equal"] is False
    assert math.isclose(e["ev"], round(-6.0 + 15.0 * 32 / 63, 4), abs_tol=1e-3)
    assert math.isclose(e["tile_danger_summary"]["4m"], 0.4, abs_tol=1e-4)
    assert 0.0 < report["review"]["rating"] < 1.0

    # Full compatibility with llm_coach summary, mistake extraction, and single-turn payload.
    mistakes, count = llm_coach.extract_mistakes(report, 0.5)
    assert count == 1 and len(mistakes) == 1
    summary = llm_coach.extract_summary(report, paipu, count, 0.5)
    assert summary["engine"] == "mikiri" and summary["game_mode"] == "4p_east"
    turn = llm_coach.extract_turn_payload(report, paipu, 0, 0, 0.5)
    assert turn["game_mode"] == "4p_east" and turn["actual"]["type"] == "reach_dahai"


def test_reviewer_dispatch_and_mikiri_stderr_sanitization(monkeypatch, tmp_path, caplog):
    # Dispatch: 4p_east -> mikiri_reviewer.review_mikiri; 4p_south -> Mortal prepare/execute
    mk_mock = AsyncMock(return_value={"engine": "mikiri"})
    monkeypatch.setattr(mikiri_reviewer, "review_mikiri", mk_mock)
    cfg = Settings(mikiri_cli="", mikiri_4p_model="")

    async def run_dispatch():
        res = await reviewer.review(cfg, asyncio.Semaphore(1), tmp_path, _east_paipu(), 0)
        assert res == {"engine": "mikiri"}
        mk_mock.assert_awaited_once()
        assert mk_mock.await_args.kwargs["game_mode"] == "4p_east"

    asyncio.run(run_dispatch())

    # Missing model/CLI raises clear ENGINE_CONFIG without touching 4p_south.
    with pytest.raises(AnalysisError) as exc:
        mikiri_reviewer.prepare_mikiri(cfg, 0)
    assert exc.value.code == "ENGINE_CONFIG"

    # Sanitized truncated stderr on non-zero exit
    script = (
        "import sys;"
        "sys.stderr.write(('x' * 70000) + '\\nBearer secret_tok_999 /models/riichi-4p-2613.safetensors mikiri bad json\\n');"
        "sys.exit(2)"
    )
    with pytest.raises(AnalysisError) as exc2:
        asyncio.run(mikiri_reviewer.execute_mikiri([sys.executable, "-c", script], tmp_path, b""))
    assert exc2.value.code == "ENGINE_EXIT"
    assert "MIKIRI_EXIT returncode=2" in caplog.text
    assert "mikiri bad json" in caplog.text
    assert "secret_tok_999" not in caplog.text
    assert "/models/riichi-4p-2613.safetensors" not in caplog.text


def test_guardrail_a_mortal_trend_excludes_mikiri_4p_east():
    # Ordered newest-first matching storage.list_replays().
    replays = [
        {
            "replay_id": "240103-12345678-1234-1234-1234-123456789ab3_p0",
            "created_at": "2026-12-24T03:00:00Z",
            "actor": 0,
            "game_mode": "4p_south",
            "players": ["Alice", "B", "C", "D"],
            "summary": {"rating": 0.90, "match_rate": 0.80, "mistake_rate": 0.06, "rank": 1, "score": 38000, "engine": "mortal", "game_mode": "4p_south"},
        },
        {
            "replay_id": "240102-12345678-1234-1234-1234-123456789ab2_p0",
            "created_at": "2026-12-24T02:00:00Z",
            "actor": 0,
            "game_mode": "4p_east",
            "players": ["Alice", "B", "C", "D"],
            "summary": {"rating": 0.99, "match_rate": 0.99, "mistake_rate": 0.0, "rank": 1, "score": 45000, "engine": "mikiri", "game_mode": "4p_east"},
        },
        {
            "replay_id": "240101-12345678-1234-1234-1234-123456789ab1_p0",
            "created_at": "2026-12-24T01:00:00Z",
            "actor": 0,
            "game_mode": "4p_south",
            "players": ["Alice", "B", "C", "D"],
            "summary": {"rating": 0.80, "match_rate": 0.72, "mistake_rate": 0.12, "rank": 2, "score": 28000, "engine": "mortal", "game_mode": "4p_south"},
        },
    ]
    trend = profile_service.build_mortal_trend(replays, nickname="Alice")
    assert trend["sample_count"] == 3
    assert trend["total_replays"] == 3
    assert math.isclose(trend["avg_rating"], (0.90 + 0.99 + 0.80) / 3)
    assert trend["recent_ranks"] == [1, 1, 2]
    assert trend["rank_rates"] == [round(2 / 3, 4), round(1 / 3, 4), 0.0, 0.0]


def test_phase3a_dockerfile_allowlists_and_safetensors_hygiene():
    dockerfile = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in dockerfile
    assert "bbd58d94ea675232cae944ce02168373617f325cd076e45f50e37cdbdc224d81" in dockerfile
    assert "mikiri_reviewer.py" in dockerfile
    assert "/opt/mikiri" in dockerfile

    gitignore = (ROOT / ".gitignore").read_text("utf-8")
    assert "*.safetensors" in gitignore

    for name in (".gcloudignore", ".dockerignore"):
        lines = {ln.strip() for ln in (ROOT / name).read_text("utf-8").splitlines()}
        assert "!mikiri_reviewer.py" in lines

    sw = (ROOT / "static/sw.js").read_text("utf-8")
    assert "mjai-shell-v29" in sw

    deploy_sh = (ROOT / "deploy/cloud_shell_deploy.sh").read_bytes()
    assert b"\r" not in deploy_sh
    assert b"riichi-4p-2613.safetensors" in deploy_sh
    assert b"18fcb4e40aab77cb4d652614c27719f87ad446c97b5a6a218fa3cb1c30ef6a69" in deploy_sh

    with pytest.raises(ValueError):
        Settings(mikiri_bot="X")
    with pytest.raises(ValueError):
        Settings(mikiri_timeout=0)
