"""Phase 13 tests: recent public matches UUID/seat/side-fetch, objective LLM metrics, prompt honesty, radar scale & v22 cache."""
import asyncio
from pathlib import Path
import subprocess

import httpx
import pytest

from config import Settings
from deploy.pack_cloud_run import DEPLOY_FILES
import llm_coach
import profile_service
from tests.mock_app import sample

ROOT = Path(__file__).resolve().parent.parent
UUID_1 = "250101-12345678-1234-1234-1234-123456789ab1"
UUID_2 = "250102-abcdef01-2345-6789-abcd-ef0123456789"


def _mock_client_cls(handler):
    class _MockAsyncClient:
        def __init__(self, *args, **kwargs):
            self.headers = kwargs.get("headers") or {}
            self.timeout = kwargs.get("timeout")

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url, params=None):
            return await handler(url, params=params)

    return _MockAsyncClient


def test_extract_recent_preserves_valid_uuid_seat_and_mode_label():
    records = [
        {
            "uuid": UUID_1.upper(),
            "endTime": 1735700000,
            "modeId": 12,
            "players": [
                {"accountId": 999, "nickname": "A", "score": 30000, "seat": 0},
                {"accountId": 888, "nickname": "B", "score": 20000, "seat": 1},
                {"accountId": 12345, "nickname": "Me", "score": 41200, "gradingScore": 92, "seat": 2},
                {"accountId": 777, "nickname": "D", "score": 8800, "seat": 3},
            ],
        },
        {
            "uuid": "not-a-valid-uuid",
            "endTime": 1735600000,
            "modeId": 9,
            "players": [
                {"accountId": 12345, "nickname": "Me", "score": 21000, "gradingScore": -12},
            ],
        },
    ]
    ranks, matches, nick = profile_service._extract_recent(records, 12345)
    assert nick == "Me"
    assert ranks == [1, 1]
    assert matches[0]["uuid"] == UUID_1.lower()
    assert matches[0]["seat"] == 2
    assert matches[0]["mode_label"] == "玉南"
    assert matches[1]["uuid"] is None
    assert matches[1]["seat"] == 0
    assert matches[1]["mode_label"] == "金南"


def test_fetch_official_profile_side_fetches_and_silently_degrades(monkeypatch):
    cfg = Settings(
        tensoul_url="http://tensoul.local/convert",
        amae_koromo_base_url="https://amae.test/api/v2/pl4",
        profile_http_timeout=5,
    )
    official_payload = {
        "account_id": 12345,
        "friend_id": "87654321",
        "nickname": "国服玩家",
        "level_4p": {"id": 10302, "score": 500},
        "level_3p": {"id": 20101, "score": 0},
        "statistic_data": [],
        "detail_data": {
            "rank_statistic": {
                "total_statistic": {
                    "all_level_statistic": {
                        "game_mode": [
                            {
                                "mode": 2,
                                "game_count_sum": 10,
                                "game_final_position": [3, 3, 2, 2],
                                "round_count_sum": 100,
                                "dadian_sum": 120000,
                                "ming_count_sum": 30,
                                "liqi_count_sum": 20,
                                "xun_count_sum": 200,
                                "round_end": [{"type": 2, "sum": 10}, {"type": 3, "sum": 10}, {"type": 4, "sum": 12}],
                            }
                        ]
                    },
                    "level_data_list": [],
                }
            },
            "friend_room_statistic": {"game_mode": []},
        },
    }

    async def ok_handler(url, params=None):
        if "/account-stats" in url:
            return httpx.Response(200, json=official_payload)
        if "/pl4/player_records/" in url:
            return httpx.Response(200, json=[
                {
                    "uuid": UUID_2,
                    "endTime": 1735700100,
                    "modeId": 16,
                    "players": [
                        {"accountId": 12345, "score": 38000, "seat": 1},
                        {"accountId": 77, "score": 22000, "seat": 0},
                    ],
                }
            ])
        if "/pl3/player_records/" in url:
            return httpx.Response(404)
        return httpx.Response(404)

    monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(ok_handler))
    res = asyncio.run(profile_service.fetch_official_profile(cfg, friend_id="87654321"))
    assert res["status"] == "ok"
    pl4_matches = res["pools"]["pl4"]["recent_matches"]
    assert len(pl4_matches) == 1
    assert pl4_matches[0]["uuid"] == UUID_2
    assert pl4_matches[0]["seat"] == 1
    assert pl4_matches[0]["mode_label"] == "王座南"
    assert res["pools"]["pl3"]["recent_matches"] == []

    # When amae-koromo returns 429/timeout, official stats still succeed cleanly.
    async def fail_side_handler(url, params=None):
        if "/account-stats" in url:
            return httpx.Response(200, json=official_payload)
        raise httpx.ReadTimeout("timeout")

    monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(fail_side_handler))
    res2 = asyncio.run(profile_service.fetch_official_profile(cfg, friend_id="87654321"))
    assert res2["status"] == "ok"
    assert res2["pools"]["pl4"]["recent_matches"] == []
    assert res2["pools"]["pl4"]["stats"]["count"] == 10


def test_llm_objective_metrics_and_prompt_honesty():
    report = sample("review")
    paipu = sample("paipu")
    payload = llm_coach.extract_turn_payload(report, paipu, 0, 1, threshold=0.5)
    assert "discard_comparison" in payload
    cmp = payload["discard_comparison"]
    assert "actual" in cmp or "expected" in cmp
    for side in cmp.values():
        assert isinstance(side["after_shanten"], int)
        assert isinstance(side["ukeire_count"], int) and side["ukeire_count"] >= 0
        assert isinstance(side["is_backslide"], bool)

    # White-list validation accepts valid objective fields and rejects bad types
    with_extras = {
        **payload,
        "ev": 1.234,
        "tile_danger_summary": {"1m": 0.02, "5pr": 0.18},
        "safe_cut": True,
    }
    cleaned = llm_coach.sanitize_turn_context(with_extras)
    assert cleaned["ev"] == 1.234
    assert cleaned["tile_danger_summary"] == {"1m": 0.02, "5pr": 0.18}
    assert cleaned["safe_cut"] is True

    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context({**payload, "safe_cut": "yes"})
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context({**payload, "ev": 999.0})
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context({**payload, "tile_danger_summary": {"1m": 1.5}})
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context({**payload, "discard_comparison": {"actual": {"bad": 1}}})

    # Prompt explicitly enforces objective translator role and anti-hallucination rules
    assert "客观引擎指标翻译官" in llm_coach.TURN_SYSTEM
    assert "严禁自行心算" in llm_coach.TURN_SYSTEM
    assert "五五开" in llm_coach.TURN_SYSTEM
    assert "客观引擎指标翻译官" in llm_coach.SYSTEM
    assert "严禁自行心算" in llm_coach.SYSTEM


def test_phase13_cache_v22_and_protected_files():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    profile_js = (ROOT / "static/profile_view.js").read_text("utf-8")
    charts_js = (ROOT / "static/charts.js").read_text("utf-8")
    turn_js = (ROOT / "static/turn_view.js").read_text("utf-8")
    index_js = (ROOT / "static/index.js").read_text("utf-8")

    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html
    assert "const CACHE_NAME = 'mjai-shell-v31';" in sw
    assert len(DEPLOY_FILES) == 119
    assert "static/tiles_png/tiles_sprite.png" in DEPLOY_FILES
    assert "static/tiles_png/Haku.png" not in DEPLOY_FILES
    assert "!static/tiles_png/*.png" in (ROOT / ".gcloudignore").read_text("utf-8")
    assert "!static/tiles_png/*.png" in (ROOT / ".dockerignore").read_text("utf-8")
    assert "/static/tiles_png/tiles_sprite.png?v=26" in sw

    assert "最近公开牌谱" in profile_js
    assert "仅收录金/玉/王座公开牌谱" in profile_js
    assert "一键复盘" in profile_js
    assert "已复盘 · 查看" in profile_js
    assert "getExistingReplayId" in index_js
    assert "onStartReview" in index_js
    assert "radar-scale-note" in charts_js
    assert "JADE_BENCHMARK" in charts_js
    assert "复制局面（发群）" in turn_js
    assert "复制（含AI推荐）" in turn_js

    guide_js = (ROOT / "static/guide_view.js").read_text("utf-8")
    assert 'renderCreditsCard' not in guide_js and 'guideCreditsCard' not in guide_js
    about_js = (ROOT / "static/about_view.js").read_text("utf-8")
    for token in ("qrcode-generator 2.0.4 (MIT)", "Mortal", "Mikiri", "amae-koromo", "FluffyStuff/riichi-mahjong-tiles", "Gemini", "绝不介入实时对局"):
        assert token in about_js, f"Missing attribution token in about_view.js: {token}"

    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()}
    for protected in ("Dockerfile", "storage.py"):
        assert protected not in changed, f"Protected file modified: {protected}"
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Protected .sh modified: {path}"
