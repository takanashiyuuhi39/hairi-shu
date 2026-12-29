import asyncio
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import profile_service
from config import Settings
from storage import LocalStorage

ROOT = Path(__file__).resolve().parent.parent


def _real_3p_gold_mode():
    """Anonymized real CN Cloud Shell sample (3p South Gold, mode=12, rank_level=3)."""
    return {
        "mode": 12,
        "game_count_sum": 110,
        "game_final_position": [37, 29, 44, 0],
        "round_count_sum": 921,
        "dadian_sum": 2189800,
        "ming_count_sum": 311,
        "liqi_count_sum": 186,
        "fly_count": 20,
        "xun_count_sum": 3245,
        "round_end": [
            {"type": 0, "sum": 93},
            {"type": 1, "sum": 155},
            {"type": 2, "sum": 102},
            {"type": 3, "sum": 176},
            {"type": 4, "sum": 158},
            {"type": 5, "sum": 237},
        ],
    }


def _sample_official_payload(friend_id="88776655"):
    return {
        "account_id": 45678901,
        "friend_id": friend_id,
        "nickname": "SilverHero",
        "level_4p": {"id": 10203, "score": 1100},
        "level_3p": {"id": 20302, "score": 1400},
        "statistic_data": [
            {
                "mahjong_category": 1,
                "game_category": 2,
                "statistic": {
                    "recent_10_game_result": [
                        {"rank": r, "final_point": 25000}
                        for r in [1, 2, 3, 4, 2, 1, 2, 3, 1, 2, 4, 1]
                    ],
                },
            },
            {
                "mahjong_category": 2,
                "game_category": 2,
                "statistic": {
                    "recent_10_game_result": [
                        {"rank": r, "final_point": 35000}
                        for r in [1, 3, 2, 1, 2, 3, 1, 1, 2, 3]
                    ],
                },
            },
        ],
        "detail_data": {
            "rank_statistic": {
                "total_statistic": {
                    "all_level_statistic": {
                        "game_mode": [
                            {
                                "mode": 2,
                                "game_count_sum": 40,
                                "game_final_position": [12, 10, 10, 8],
                                "round_count_sum": 360,
                                "dadian_sum": 540000,
                                "ming_count_sum": 110,
                                "liqi_count_sum": 72,
                                "fly_count": 2,
                                "xun_count_sum": 1000,
                                "round_end": [
                                    {"type": 0, "sum": 50},
                                    {"type": 1, "sum": 110},
                                    {"type": 2, "sum": 30},
                                    {"type": 3, "sum": 50},
                                    {"type": 4, "sum": 45},
                                    {"type": 5, "sum": 75},
                                ],
                            },
                            _real_3p_gold_mode(),
                        ],
                    },
                    "level_data_list": [
                        {
                            "rank_level": 2,
                            "statistic": {
                                "game_mode": [
                                    {
                                        "mode": 2,
                                        "game_count_sum": 40,
                                        "game_final_position": [12, 10, 10, 8],
                                        "round_count_sum": 360,
                                        "dadian_sum": 540000,
                                        "ming_count_sum": 110,
                                        "liqi_count_sum": 72,
                                        "fly_count": 2,
                                        "xun_count_sum": 1000,
                                        "round_end": [
                                            {"type": 0, "sum": 50},
                                            {"type": 1, "sum": 110},
                                            {"type": 2, "sum": 30},
                                            {"type": 3, "sum": 50},
                                            {"type": 4, "sum": 45},
                                            {"type": 5, "sum": 75},
                                        ],
                                    },
                                ],
                            },
                        },
                        {
                            "rank_level": 3,
                            "statistic": {"game_mode": [_real_3p_gold_mode()]},
                        },
                        {
                            "rank_level": 4,
                            "statistic": {"game_mode": []},
                        },
                    ],
                },
            },
            "friend_room_statistic": {
                "game_mode": [
                    {
                        "mode": 1,
                        "game_count_sum": 5,
                        "game_final_position": [2, 1, 1, 1],
                        "round_count_sum": 25,
                        "dadian_sum": 30000,
                        "ming_count_sum": 6,
                        "liqi_count_sum": 4,
                        "fly_count": 0,
                        "xun_count_sum": 60,
                        "round_end": [
                            {"type": 0, "sum": 3},
                            {"type": 1, "sum": 6},
                            {"type": 2, "sum": 2},
                            {"type": 3, "sum": 3},
                            {"type": 4, "sum": 4},
                            {"type": 5, "sum": 7},
                        ],
                    },
                ],
            },
        },
    }


def test_real_3p_gold_sample_math_exact():
    stats = profile_service.parse_official_mode_group([_real_3p_gold_mode()], pool="pl3")
    assert stats is not None
    assert stats["count"] == 110
    assert stats["south_count"] == 110
    assert stats["east_count"] == 0
    assert stats["round_count"] == 921
    assert stats["avg_rank"] == pytest.approx(2.064, abs=0.001)
    assert stats["rank_rates"] == [0.3364, 0.2636, 0.4]
    # hora_sum = type 2 (102) + type 3 (176) = 278
    assert stats["win_rate"] == round(278 / 921, 4)
    assert stats["deal_in_rate"] == round(158 / 921, 4)
    assert stats["draw_rate"] == round(93 / 921, 4)
    assert stats["tsumo_rate"] == round(102 / 278, 4)
    assert stats["call_rate"] == round(311 / 921, 4)
    assert stats["riichi_rate"] == round(186 / 921, 4)
    assert stats["fly_rate"] == round(20 / 110, 4)
    assert stats["avg_win_score"] == round(2189800 / 278)
    assert stats["avg_win_turn"] == round(3245 / 278, 2)
    assert stats["round_end_counts"] == {
        "liuju": 93,
        "shaoji": 155,
        "zimo": 102,
        "rong": 176,
        "fangchong": 158,
        "beizimo": 237,
    }


def test_parse_official_statistics_scopes_and_friend_id_decode():
    raw_id = 45678901
    x = raw_id ^ 6139246
    low = x & 67108863
    enc = (((low & 524287) << 7) | (low >> 19)) + (x & ~67108863) + 10_000_000
    assert profile_service.decode_friend_id(str(enc)) == raw_id
    with pytest.raises(ValueError):
        profile_service.normalize_friend_id("12ab")

    pools = profile_service.parse_official_statistics(_sample_official_payload())
    pl4 = pools["pl4"]
    pl3 = pools["pl3"]
    assert pl4["source"] == "official"
    assert pl4["level"]["label"] == "雀士3"
    assert list(pl4["scopes"].keys()) == ["rank_all", "room_2", "friend"]
    assert len(pl4["recent_ranks"]) == 12
    assert pl3["level"]["label"] == "雀杰2"
    assert list(pl3["scopes"].keys()) == ["rank_all", "room_3"]
    assert "room_4" not in pl3["scopes"]


def test_friend_id_bind_cooldown_rate_limit_and_coexistence(tmp_path):
    calls = {"official": 0, "amae": 0}
    official_mode = {"fail": False}

    async def fake_official(cfg, *, friend_id=None, account_id=None):
        calls["official"] += 1
        if official_mode["fail"]:
            return {"status": "unavailable", "error": "官方战绩接口暂时不可用，请稍后重试。"}
        return {
            "status": "ok",
            "pools": profile_service.parse_official_statistics(_sample_official_payload(friend_id or "88776655")),
        }

    async def fake_amae(cfg, *, nickname=None, account_id=None, pool="pl4"):
        calls["amae"] += 1
        return {
            "status": "ok",
            "pool": pool,
            "account_id": 123456,
            "nickname": nickname or "AmaeUser",
            "level": {"id": 10401, "label": "雀豪1", "score": 1200, "delta": 0, "pt": 1200},
            "stats": {"count": 50, "avg_rank": 2.3, "rank_rates": [0.3, 0.25, 0.25, 0.2]},
            "recent_ranks": [1, 2, 3],
            "recent_matches": [],
            "style_tags": ["均衡稳健型"],
        }

    assert Settings().friend_profile_cooldown_sec == 3600
    assert Settings().friend_profile_rebind_cooldown_sec == 600
    cfg = Settings(
        access_code="secret",
        storage_backend="local",
        storage_dir=str(tmp_path),
        friend_profile_cooldown_sec=3600,
        friend_profile_rebind_cooldown_sec=0,
        friend_profile_rate_limit_per_min=2,
        profile_refresh_cooldown_sec=3600,
    )
    store = LocalStorage(str(tmp_path))
    server = app.create_app(
        cfg,
        services=(AsyncMock(), AsyncMock(), AsyncMock()),
        storage=store,
        profile_fetcher=fake_amae,
        official_profile_fetcher=fake_official,
    )

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server),
            base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            # Invalid friend_id -> 400
            bad = await client.post("/api/profile/bind", json={"friend_id": "abc"})
            assert bad.status_code == 400

            # Bind official friend_id -> saves BOTH pl4 and pl3 with 1h cooldown
            r = await client.post("/api/profile/bind", json={"friend_id": "88776655", "pool": "pl4"})
            assert r.status_code == 200
            body = r.json()
            assert body["profile"]["source"] == "official"
            assert body["cooldown_sec"] == 3600
            assert body["cooldown_remaining_sec"] > 3500
            assert "room_2" in body["profile"]["scopes"]

            pl3 = (await client.get("/api/profile?pool=pl3")).json()
            assert pl3["profile"]["source"] == "official"
            assert "room_3" in pl3["profile"]["scopes"]

            # Refresh during 1h cooldown returns cached with exact retry_after_sec & retry_at
            rf = await client.post("/api/profile/refresh?pool=pl4")
            assert rf.status_code == 200
            rf_body = rf.json()
            assert rf_body["refreshed"] is False
            assert rf_body["retry_after_sec"] > 3500
            assert rf_body["retry_at"]
            assert ("分钟" in rf_body["message"]) or ("小时" in rf_body["message"])
            assert calls["official"] == 1

            # 2nd official bind works; 3rd within same minute hits global rate limit (429 with Retry-After)
            r2 = await client.post("/api/profile/bind", json={"friend_id": "11223344"})
            assert r2.status_code == 200
            r3 = await client.post("/api/profile/bind", json={"friend_id": "55667788"})
            assert r3.status_code == 429
            assert int(r3.headers["retry-after"]) >= 1
            assert r3.json()["retry_after_sec"] >= 1
            assert r3.json()["retry_at"]

            # Coexistence with amae-koromo bind (does not trigger official limiter)
            ra = await client.post("/api/profile/bind?pool=pl4", json={"nickname": "AmaeUser"})
            assert ra.status_code == 200
            assert ra.json()["profile"]["source"] == "amae"
            assert ra.json()["cooldown_sec"] == 3600
            assert calls["amae"] == 1

    asyncio.run(run())


def test_phase4_official_refresh_preserves_cache_on_error(tmp_path):
    async def fake_fail(cfg, *, friend_id=None, account_id=None):
        return {"status": "unavailable", "error": "官方战绩接口暂时不可用，请稍后重试。"}

    cfg = Settings(
        access_code="secret",
        storage_backend="local",
        storage_dir=str(tmp_path),
        friend_profile_cooldown_sec=0,
    )
    store = LocalStorage(str(tmp_path))
    server = app.create_app(
        cfg,
        services=(AsyncMock(), AsyncMock(), AsyncMock()),
        storage=store,
        official_profile_fetcher=fake_fail,
    )

    async def run():
        seed = profile_service.parse_official_statistics(_sample_official_payload())["pl4"]
        await store.save_profile(seed, profile_id="default")
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server),
            base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            res = await client.post("/api/profile/refresh?pool=pl4")
            assert res.status_code == 200
            data = res.json()
            assert data["refreshed"] is False
            assert data["profile"]["stats"]["count"] == 40
            assert data["profile"]["refresh_error"]

    asyncio.run(run())


def test_phase4_assets_allowlists_nav_and_dockerfile():
    html = (ROOT / "index.html").read_text("utf-8")
    assert 'class="app-nav"' in html
    assert 'id="navHome" class="nav-tab active"' in html
    assert 'id="homeView" class="wrap home-shell">' in html
    assert 'id="trainerView" class="wrap trainer-shell" hidden' in html
    assert 'id="reviewView" class="wrap" hidden' in html
    assert 'id="profileView" class="wrap profile-shell" hidden' in html

    sw = (ROOT / "static/sw.js").read_text("utf-8")
    assert "mjai-shell-v31" in sw
    assert "/static/icons.js" in sw
    assert "/static/charts.js" in sw
    assert "/static/heqie_bank.js" in sw
    assert "/static/guide_data.js" in sw
    assert "/static/guide_view.js" in sw
    assert "isNetworkFirstCodeAsset" in sw
    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html

    for name in (".gcloudignore", ".dockerignore"):
        lines = {ln.strip() for ln in (ROOT / name).read_text("utf-8").splitlines()}
        assert "!static/icons.js" in lines
        assert "!static/charts.js" in lines
        assert "!static/heqie_bank.js" in lines

    dockerfile = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in dockerfile
