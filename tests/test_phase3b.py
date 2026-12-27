import asyncio
import json
import math
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import llm_coach
import mikiri_reviewer
import paipu_service
import profile_service
import reviewer
import storage
from config import AnalysisError, Settings

ROOT = Path(__file__).resolve().parents[1]


def _make_3p_tile_danger(hot_tile: str | None = None, hot_opp: int = 0, danger_p: float = 0.28):
    probs = []
    hot_idx = mikiri_reviewer.physical_tile_index(hot_tile, is_3p=True) if hot_tile else None
    for tidx in range(29):
        for opp in range(2):
            if tidx == hot_idx and opp == hot_opp:
                probs.extend([1.0 - danger_p, danger_p, 0.0, 0.0, 0.0, 0.0, 0.0])
            else:
                probs.extend([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
    return {"physical_tiles": 29, "opponents": 2, "classes": 7, "probs": probs}


def _sanma_paipu(*, east: bool = False, kita_ron: bool = False):
    hand = [11, 19, 21, 22, 23, 24, 52, 26, 32, 33, 53, 44, 45]
    if kita_ron:
        draws0 = [36]
        discs0 = ["f44"]
        draws1 = []
        discs1 = []
        end_info = ["和了", [-8000, 8000, 0, 0], [1, 0, 1]]
    else:
        draws0 = [36, 37, 38]
        discs0 = ["f44", "f44", 45]
        draws1 = [27]
        discs1 = [27]
        end_info = ["流局", [0, 0, 0, 0]]
    return {
        "name": ["甲", "乙", "丙", ""],
        "ratingc": "PF3",
        "sc": [-2000, -57.0, 52000, 32.0, 55000, 25.0, 0, 0],
        "rule": {
            "disp": "三玉の間東喰赤" if east else "三玉の間南喰赤",
            "aka51": 0, "aka52": 1, "aka53": 1,
        },
        "_mjai_rules": {"mode": 1 if east else 2, "special": [], "dora_count": 2, "init_point": 35000},
        "log": [[
            [0, 0, 0],
            [35000, 35000, 35000, 0],
            [11],  # 1m indicator -> 9m dora in 3p
            [],
            hand, draws0, discs0,
            hand, draws1, discs1,
            hand, [], [],
            [], [], [],
            end_info,
        ]],
    }


def test_3p_physical_tile_index_and_hand_sorting():
    assert len(mikiri_reviewer.MIKIRI_3P_PHYSICAL_TILES) == 29
    assert mikiri_reviewer.physical_tile_index("1m", is_3p=True) == 0
    assert mikiri_reviewer.physical_tile_index("9m", is_3p=True) == 1
    assert mikiri_reviewer.physical_tile_index("1p", is_3p=True) == 2
    assert mikiri_reviewer.physical_tile_index("9s", is_3p=True) == 19
    assert mikiri_reviewer.physical_tile_index("E", is_3p=True) == 20
    assert mikiri_reviewer.physical_tile_index("C", is_3p=True) == 26
    assert mikiri_reviewer.physical_tile_index("5pr", is_3p=True) == 27
    assert mikiri_reviewer.physical_tile_index("0p", is_3p=True) == 27
    assert mikiri_reviewer.physical_tile_index("5sr", is_3p=True) == 28
    assert mikiri_reviewer.physical_tile_index("0s", is_3p=True) == 28
    # 2m..8m do not exist in 3p
    for rank in range(2, 9):
        assert mikiri_reviewer.physical_tile_index(f"{rank}m", is_3p=True) is None

    td = _make_3p_tile_danger("5sr", hot_opp=1, danger_p=0.28)
    s = mikiri_reviewer.summarize_tile_danger(td, ["1m", "9m", "0s", "5sr"], is_3p=True)
    assert s["1m"] == 0.0 and s["9m"] == 0.0
    assert math.isclose(s["5sr"], 0.28, abs_tol=1e-4)
    assert mikiri_reviewer.summarize_tile_danger({"physical_tiles": 37, "opponents": 3, "classes": 7, "probs": []}, ["1m"], is_3p=True) == {}

    # Standard sorting + drawn tile kept separate on right
    unsorted = ["C", "5mr", "1p", "5m", "9s", "1m", "E", "5sr", "5p", "5s", "5pr", "9m", "3s", "2p"]
    assert mikiri_reviewer.sort_hand_tiles(unsorted, keep_last=True) == [
        "1m", "5m", "5mr", "9m", "1p", "5p", "5pr", "3s", "5s", "5sr", "9s", "E", "C", "2p"
    ]
    assert mikiri_reviewer.sort_hand_tiles(["C", "0p", "1m", "5p"]) == ["1m", "5p", "5pr", "C"]


def test_paipu_mode_detection_3p_south_east_and_variants():
    s = _sanma_paipu(east=False)
    e = _sanma_paipu(east=True)
    assert paipu_service.resolve_game_mode(s) == "3p_south"
    assert paipu_service.resolve_game_mode(e) == "3p_east"
    assert paipu_service.resolve_actor(s, 2) == 2
    with pytest.raises(AnalysisError) as exc:
        paipu_service.resolve_actor(s, 3)
    assert exc.value.code == "ACTOR"

    # Reject non-standard 3p (no red / guyi)
    no_red = _sanma_paipu()
    no_red["rule"].update({"aka52": 0, "aka53": 0})
    with pytest.raises(AnalysisError) as exc2:
        paipu_service.resolve_game_mode(no_red)
    assert exc2.value.code == "RULE"


def test_tenhou_to_mjai_3p_kita_consecutive_and_chankan():
    paipu = _sanma_paipu(east=False, kita_ron=False)
    log = mikiri_reviewer.tenhou_to_mjai(paipu, players=3)
    assert log[0] == {"type": "start_game", "names": ["甲", "乙", "丙"]}
    start = log[1]
    assert len(start["scores"]) == 3 and len(start["tehais"]) == 3
    assert start["tehais"][0] == mikiri_reviewer.sort_hand_tiles(start["tehais"][0])
    kitas = [e for e in log if e["type"] == "kita"]
    assert len(kitas) == 2 and all(e["actor"] == 0 and e["pai"] == "N" for e in kitas)

    # Ron on kita must not pull a replacement draw
    ron_log = mikiri_reviewer.tenhou_to_mjai(_sanma_paipu(kita_ron=True), players=3)
    assert sum(1 for e in ron_log if e["type"] == "kita") == 1
    assert sum(1 for e in ron_log if e["type"] == "tsumo") == 1
    assert any(e["type"] == "hora" and e["actor"] == 1 and e["target"] == 0 for e in ron_log)


def test_3p_dispatch_east_only_flag_missing_model_and_coach_summary(tmp_path):
    cli = tmp_path / "mikiri-cli"
    cli.write_text("#!/bin/sh\n", "utf-8")
    (tmp_path / "mikiri.json").write_text("{}", "utf-8")
    m4 = tmp_path / "riichi-4p-2613.safetensors"
    m3 = tmp_path / "riichi-3p-2613.safetensors"
    m4.write_bytes(b"4p")

    # Missing 3p model raises ENGINE_CONFIG without affecting 4p
    cfg_no3p = Settings(mikiri_cli=str(cli), mikiri_4p_model=str(m4), mikiri_3p_model="")
    assert mikiri_reviewer.prepare_mikiri(cfg_no3p, 0, game_mode="4p_east")[0].count("--east-only") == 1
    with pytest.raises(AnalysisError) as exc:
        mikiri_reviewer.prepare_mikiri(cfg_no3p, 0, game_mode="3p_south")
    assert exc.value.code == "ENGINE_CONFIG"

    m3.write_bytes(b"3p")
    cfg = Settings(mikiri_cli=str(cli), mikiri_4p_model=str(m4), mikiri_3p_model=str(m3))
    args_s, _ = mikiri_reviewer.prepare_mikiri(cfg, 0, game_mode="3p_south")
    args_e, _ = mikiri_reviewer.prepare_mikiri(cfg, 0, game_mode="3p_east")
    assert "--east-only" not in args_s
    assert "--east-only" in args_e
    assert str(m3.resolve()) in args_s

    # Report builder: left starts at 55, kita action resolves, negative score ranks 3rd (not 4th!)
    paipu = _sanma_paipu(east=False)
    mjai = mikiri_reviewer.tenhou_to_mjai(paipu, players=3)
    lines = [{"acted": False} for _ in mjai]
    tsumo_idx = next(i for i, e in enumerate(mjai) if e["type"] == "tsumo" and e["actor"] == 0)
    lines[tsumo_idx] = {
        "acted": True,
        "temperature": 0.01,
        "top_k": [
            {"action_id": 1, "prob": 0.99, "logit": 10.0, "mjai": {"type": "kita", "actor": 0, "pai": "N"}},
            {"action_id": 2, "prob": 0.01, "logit": 0.0, "mjai": {"type": "dahai", "actor": 0, "pai": "P", "tsumogiri": False}},
        ],
        "tile_danger": _make_3p_tile_danger("5sr", hot_opp=0, danger_p=0.15),
    }
    report = mikiri_reviewer.build_review_report(paipu, mjai, lines, 0, game_mode="3p_south")
    assert report["players"] == 3 and report["game_length"] == "hanchan"
    entry = report["review"]["kyokus"][0]["entries"][0]
    assert entry["tiles_left"] == 54
    assert entry["actual"] == {"type": "kita", "actor": 0, "pai": "N"}
    assert entry["is_equal"] is True
    assert math.isclose(entry["tile_danger_summary"]["5sr"], 0.15, abs_tol=1e-4)

    summary = llm_coach.extract_summary(report, paipu, 0, 0.5)
    assert summary["game_mode"] == "3p_south"
    assert summary["rank"] == 3  # -2000 must rank 3rd among 3 players, NOT 4th against ghost 0!
    coach_msgs = llm_coach.build_coach_prompt(summary, [])
    assert "无2m-8m" in coach_msgs[1]["content"]
    turn_payload = llm_coach.extract_turn_payload(report, paipu, 0, 0, 0.5)
    assert turn_payload["players_count"] == 3 and turn_payload["kita_counts"] == [0, 0, 0]
    sanitized = llm_coach.sanitize_turn_context(turn_payload)
    assert sanitized["game_mode"] == "3p_south" and sanitized["players_count"] == 3
    turn_msgs = llm_coach.build_turn_prompt(sanitized)
    assert "拔北" in turn_msgs[1]["content"]

    # reviewer.review dispatches 3p_south to mikiri_reviewer.review_mikiri
    mock_mk = AsyncMock(return_value={"engine": "mikiri"})
    old = mikiri_reviewer.review_mikiri
    mikiri_reviewer.review_mikiri = mock_mk
    try:
        res = asyncio.run(reviewer.review(cfg, asyncio.Semaphore(1), tmp_path, paipu, 0))
        assert res == {"engine": "mikiri"}
        assert mock_mk.await_args.kwargs["game_mode"] == "3p_south"
    finally:
        mikiri_reviewer.review_mikiri = old


def test_profile_pl3_pl4_local_summary_isolation(tmp_path):
    replays = [
        {"replay_id": "240104-12345678-1234-1234-1234-123456789ab4_p0", "created_at": "2026-12-24T04:00:00Z",
         "actor": 0, "game_mode": "3p_south", "players": ["Alice", "B", "C"],
         "summary": {"rating": 0.92, "match_rate": 0.85, "mistake_rate": 0.04, "rank": 1, "score": 48000, "engine": "mikiri", "game_mode": "3p_south"}},
        {"replay_id": "240103-12345678-1234-1234-1234-123456789ab3_p0", "created_at": "2026-12-24T03:00:00Z",
         "actor": 0, "game_mode": "3p_east", "players": ["Alice", "B", "C"],
         "summary": {"rating": 0.80, "match_rate": 0.72, "mistake_rate": 0.10, "rank": 3, "score": 15000, "engine": "mikiri", "game_mode": "3p_east"}},
        {"replay_id": "240102-12345678-1234-1234-1234-123456789ab2_p0", "created_at": "2026-12-24T02:00:00Z",
         "actor": 0, "game_mode": "4p_east", "players": ["Alice", "B", "C", "D"],
         "summary": {"rating": 0.99, "match_rate": 0.95, "mistake_rate": 0.01, "rank": 1, "score": 40000, "engine": "mikiri", "game_mode": "4p_east"}},
        {"replay_id": "240101-12345678-1234-1234-1234-123456789ab1_p0", "created_at": "2026-12-24T01:00:00Z",
         "actor": 0, "game_mode": "4p_south", "players": ["Alice", "B", "C", "D"],
         "summary": {"rating": 0.84, "match_rate": 0.75, "mistake_rate": 0.11, "rank": 2, "score": 29000, "engine": "mortal", "game_mode": "4p_south"}},
    ]
    t4 = profile_service.build_mortal_trend(replays, nickname="Alice")
    assert t4["sample_count"] == 2
    assert t4["recent_ranks"] == [1, 2]
    assert t4["rank_rates"] == [0.5, 0.5, 0.0, 0.0]

    t3 = profile_service.build_sanma_local_summary(replays, nickname="Alice")
    assert t3["sample_count"] == 2 and t3["recent_ranks"] == [1, 3]
    assert t3["rank_rates"] == [0.5, 0.0, 0.5]
    assert math.isclose(t3["avg_rating"], 0.86)

    store = storage.LocalStorage(tmp_path)
    cfg = Settings(access_code="secret", storage_backend="local", storage_dir=str(tmp_path))
    server = app.create_app(cfg, storage=store)

    async def run_api():
        p3 = _sanma_paipu()
        p3["name"] = ["Alice", "B", "C", ""]
        await store.save_replay(
            replay_id="240104-12345678-1234-1234-1234-123456789ab4_p0",
            match_id="240104-12345678-1234-1234-1234-123456789ab4",
            raw_log_id="x", paipu_url="https://game.maj-soul.com/1/?paipu=x",
            actor=0, game_mode="3p_south", paipu=p3, review={},
            summary={"rating": 0.9, "rank": 1, "score": 48000, "engine": "mikiri", "game_mode": "3p_south"},
            coach_markdown="# R",
        )
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            r3 = (await client.get("/api/profile?pool=pl3")).json()
            r4 = (await client.get("/api/profile?pool=pl4")).json()
            assert r3["mortal_trend"]["sample_count"] == 1
            assert r3["mortal_trend"]["rank_rates"] == [1.0, 0.0, 0.0]
            assert r4["mortal_trend"]["sample_count"] == 0

    asyncio.run(run_api())


def test_phase3b_title_dockerfile_and_deploy_script():
    html = (ROOT / "index.html").read_text("utf-8")
    assert "<title>牌理集 · Hairi Shu</title>" in html
    assert ">牌理集</h1>" in html
    for filename in ("manifest.json", "manifest.webmanifest"):
        manifest = json.loads((ROOT / "static" / filename).read_text("utf-8"))
        assert manifest["name"] == "牌理集 · Hairi Shu"
        assert manifest["short_name"] == "牌理集"
        assert manifest["description"] == "立直麻将与雀魂离线练习、公开战绩画像、四/三麻双引擎复盘与实牌算点伴侣"

    df = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in df
    assert "MIKIRI_3P_MODEL_PATH=/models/riichi-3p-2613.safetensors" in df

    sh = (ROOT / "deploy/cloud_shell_deploy.sh").read_bytes()
    assert b"\r" not in sh
    assert b"riichi-3p-2613.safetensors" in sh
    assert b"9498ad58195c9462e030deff8ad5e37585a6f86a04d7cbb14a5610918aeef4fa" in sh
