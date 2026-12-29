import asyncio
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import profile_service
import storage
from config import Settings

MATCH_1 = "240101-12345678-1234-1234-1234-123456789ab1"
MATCH_2 = "240102-12345678-1234-1234-1234-123456789ab2"
MATCH_3 = "240103-12345678-1234-1234-1234-123456789ab3"


def _mock_client_cls(handler):
    class _MockAsyncClient:
        def __init__(self, *args, **kwargs):
            self.headers = kwargs.get("headers") or {}
            self.timeout = kwargs.get("timeout")

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url):
            return await handler(url)

    return _MockAsyncClient


def _sample_stats(count=182):
    return {
        "count": count,
        "level": {"id": 10402, "score": 1400, "delta": 235},
        "rank_rates": [0.275, 0.264, 0.269, 0.192],
        "avg_rank": 2.38,
        "negative_rate": 0.044,
    }


def _sample_ext():
    return {
        "count": 182,
        "和牌率": 0.224,
        "放铳率": 0.112,
        "副露率": 0.312,
        "立直率": 0.198,
        "自摸率": 0.345,
        "默听率": 0.112,
        "流局率": 0.135,
        "平均打点": 6520,
        "平均铳点": 5340,
    }


def _sample_records(account_id=12345678):
    return [
        {
            "endTime": 1735000000,
            "modeId": 12,
            "players": [
                {"accountId": account_id, "nickname": "雀士甲", "score": 41200, "gradingScore": 95},
                {"accountId": 2, "nickname": "B", "score": 25000, "gradingScore": 15},
                {"accountId": 3, "nickname": "C", "score": 19800, "gradingScore": -25},
                {"accountId": 4, "nickname": "D", "score": 14000, "gradingScore": -85},
            ],
        },
        {
            "endTime": 1734990000,
            "modeId": 12,
            "players": [
                {"accountId": 2, "nickname": "B", "score": 38000, "gradingScore": 80},
                {"accountId": 3, "nickname": "C", "score": 30000, "gradingScore": 20},
                {"accountId": 4, "nickname": "D", "score": 20000, "gradingScore": -20},
                {"accountId": account_id, "nickname": "雀士甲", "score": 12000, "gradingScore": -80},
            ],
        },
    ]


class _FakeSnap:
    def __init__(self, doc_id, data):
        self.id = doc_id
        self._data = data
        self.exists = data is not None

    def to_dict(self):
        return json.loads(json.dumps(self._data)) if self._data is not None else None


class _FakeDocRef:
    def __init__(self, store, doc_id):
        self._store = store
        self._id = doc_id

    def get(self):
        return _FakeSnap(self._id, self._store.get(self._id))

    def set(self, data):
        self._store[self._id] = json.loads(json.dumps(data))

    def delete(self):
        self._store.pop(self._id, None)


class _FakeCollection:
    def __init__(self):
        self.docs = {}

    def document(self, doc_id):
        return _FakeDocRef(self.docs, doc_id)


class _FakeFirestoreClient:
    def __init__(self):
        self.collections = {}

    def collection(self, name):
        return self.collections.setdefault(name, _FakeCollection())


class _FakeBucket:
    def blob(self, key):
        return object()


def test_decode_level_and_style_tags():
    assert profile_service.decode_level({"id": 10301, "score": 600, "delta": 45}) == {
        "id": 10301, "label": "雀杰1", "score": 600, "delta": 45, "pt": 645,
    }
    assert profile_service.decode_level({"id": 10402, "score": 1400, "delta": -100})["label"] == "雀豪2"
    assert profile_service.decode_level({"id": 10503, "score": 3000, "delta": 200})["label"] == "雀圣3"
    assert profile_service.decode_level({"id": 10602, "score": 10, "delta": 1})["label"] == "魂天Lv2"
    assert profile_service.decode_level(99999)["label"] == "段位(99999)"
    assert profile_service.decode_level(None) is None

    assert profile_service.derive_style_tags(None) == []
    assert profile_service.derive_style_tags({"count": 12, "win_rate": 0.3}) == ["样本较少"]
    assert "攻守兼备" in profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.24, "deal_in_rate": 0.11, "call_rate": 0.30, "riichi_rate": 0.19,
    })
    assert "副露速攻型" in profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.22, "deal_in_rate": 0.13, "call_rate": 0.41, "riichi_rate": 0.15,
    })
    assert "门清立直型" in profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.21, "deal_in_rate": 0.13, "call_rate": 0.22, "riichi_rate": 0.23,
    })
    assert "激进对攻" in profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.22, "deal_in_rate": 0.165, "call_rate": 0.31, "riichi_rate": 0.18,
    })
    assert "高打点重炮" in profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.20, "deal_in_rate": 0.13, "call_rate": 0.29, "riichi_rate": 0.18,
        "avg_win_score": 7100,
    })
    assert profile_service.derive_style_tags({
        "count": 100, "win_rate": 0.21, "deal_in_rate": 0.13, "call_rate": 0.31, "riichi_rate": 0.18,
        "avg_win_score": 6000,
    }) == ["均衡稳健型"]


def test_fetch_external_profile_200_and_direct_id(monkeypatch):
    calls = []
    cfg = Settings(amae_koromo_base_url="https://example.test/api/v2/pl4", profile_http_timeout=5)

    async def handler(url):
        calls.append(url)
        if "/search_player/" in url:
            return httpx.Response(200, json=[
                {"id": 12345678, "nickname": "雀士甲", "level": {"id": 10402, "score": 1400, "delta": 235}},
            ])
        if "/player_stats/" in url:
            return httpx.Response(200, json=_sample_stats())
        if "/player_extended_stats/" in url:
            return httpx.Response(200, json=_sample_ext())
        if "/player_records/" in url:
            return httpx.Response(200, json=_sample_records())
        return httpx.Response(404)

    monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(handler))

    async def run():
        res = await profile_service.fetch_external_profile(cfg, nickname="雀士甲", now_ms=1735005000000)
        assert res["status"] == "ok"
        assert res["account_id"] == 12345678
        assert res["nickname"] == "雀士甲"
        assert res["level"]["label"] == "雀豪2" and res["level"]["pt"] == 1635
        assert res["stats"]["win_rate"] == 0.224
        assert res["stats"]["deal_in_rate"] == 0.112
        assert res["stats"]["avg_win_score"] == 6520
        assert res["recent_ranks"] == [1, 4]
        assert "攻守兼备" in res["style_tags"]
        assert any("/search_player/" in u for u in calls)
        assert any("mode=16.12.9.15.11.8" in u for u in calls)

        calls.clear()
        res2 = await profile_service.fetch_external_profile(cfg, account_id=12345678, now_ms=1735005000000)
        assert res2["status"] == "ok"
        assert res2["nickname"] == "雀士甲"
        assert not any("/search_player/" in u for u in calls)

    asyncio.run(run())


def test_fetch_external_profile_ambiguous_and_errors(monkeypatch, caplog):
    cfg = Settings(amae_koromo_base_url="https://example.test/api/v2/pl4")

    async def ambiguous_handler(url):
        return httpx.Response(200, json=[
            {"id": 11, "nickname": "同名A", "level": {"id": 10301, "score": 600, "delta": 0}},
            {"id": 22, "nickname": "同名B", "level": {"id": 10401, "score": 1000, "delta": 0}},
        ])

    async def not_found_handler(url):
        return httpx.Response(404)

    async def empty_stats_handler(url):
        return httpx.Response(200, json={"count": 0})

    async def rate_limit_handler(url):
        return httpx.Response(429, text="slow down")

    async def captcha_html_handler(url):
        return httpx.Response(200, headers={"content-type": "text/html"}, text="<html>SECRET_BODY_DO_NOT_LOG</html>")

    async def forbidden_handler(url):
        return httpx.Response(403, text="cf challenge")

    async def timeout_handler(url):
        raise httpx.ReadTimeout("timed out")

    async def run():
        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(ambiguous_handler))
        amb = await profile_service.fetch_external_profile(cfg, nickname="同名")
        assert amb["status"] == "ambiguous" and len(amb["candidates"]) == 2

        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(not_found_handler))
        nf = await profile_service.fetch_external_profile(cfg, nickname="银之间玩家")
        assert nf["status"] == "not_found" and "金之间" in nf["error"]

        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(empty_stats_handler))
        nf2 = await profile_service.fetch_external_profile(cfg, account_id=100)
        assert nf2["status"] == "not_found"

        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(rate_limit_handler))
        rl = await profile_service.fetch_external_profile(cfg, account_id=100)
        assert rl["status"] == "rate_limited"

        caplog.clear()
        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(captcha_html_handler))
        blk = await profile_service.fetch_external_profile(cfg, account_id=100)
        assert blk["status"] == "blocked"
        assert "SECRET_BODY_DO_NOT_LOG" not in caplog.text

        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(forbidden_handler))
        blk2 = await profile_service.fetch_external_profile(cfg, account_id=100)
        assert blk2["status"] == "blocked"

        monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(timeout_handler))
        to = await profile_service.fetch_external_profile(cfg, account_id=100)
        assert to["status"] == "unavailable" and "超时" in to["error"]

    asyncio.run(run())


def test_cooldown_and_mortal_trend_aggregation():
    now = datetime(2026, 12, 24, 12, 0, 0, tzinfo=timezone.utc)
    recent_ok = {
        "source_status": "ok",
        "stats": {"count": 50},
        "fetched_at": (now - timedelta(minutes=20)).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
    }
    rem = profile_service.cooldown_remaining(recent_ok, 3600, now=now)
    assert 2395 <= rem <= 2405
    assert profile_service.cooldown_remaining(
        {**recent_ok, "fetched_at": (now - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")},
        3600,
        now=now,
    ) == 0
    assert profile_service.cooldown_remaining({**recent_ok, "source_status": "rate_limited"}, 3600, now=now) == 0
    assert profile_service.cooldown_remaining({**recent_ok, "stats": None}, 3600, now=now) == 0
    assert profile_service.cooldown_remaining(None, 3600, now=now) == 0

    replays = [
        {
            "replay_id": f"{MATCH_3}_p0",
            "created_at": "2026-12-24T03:00:00Z",
            "actor": 0,
            "players": ["Alice", "Bob", "Carol", "Dave"],
            "summary": {"rating": 0.90, "match_rate": 0.80, "mistake_rate": 0.05, "rank": 1, "score": 38000},
        },
        {
            "replay_id": f"{MATCH_2}_p1",
            "created_at": "2026-12-24T02:00:00Z",
            "actor": 1,
            "players": ["Other", "alice", "Carol", "Dave"],
            "summary": {"rating": 0.80, "match_rate": 0.70, "mistake_rate": 0.15, "rank": 3, "score": 21000},
        },
        {
            "replay_id": f"{MATCH_1}_p0",
            "created_at": "2026-12-24T01:00:00Z",
            "actor": 0,
            "players": ["Stranger", "Bob", "Carol", "Dave"],
            "summary": {"rating": 0.60, "match_rate": 0.60, "mistake_rate": 0.20, "rank": 4, "score": 10000},
        },
    ]

    matched = profile_service.build_mortal_trend(replays, nickname="Alice")
    assert matched["scope"] == "matched"
    assert matched["total_replays"] == 3 and matched["matched_replays"] == 2
    assert matched["sample_count"] == 2
    assert math.isclose(matched["avg_rating"], 0.85)
    assert math.isclose(matched["avg_rank"], 2.0)
    # Chronological order oldest -> newest
    assert [x["replay_id"] for x in matched["recent_10"]] == [f"{MATCH_2}_p1", f"{MATCH_3}_p0"]

    fallback = profile_service.build_mortal_trend(replays, nickname="NoSuchPlayer")
    assert fallback["scope"] == "all_fallback"
    assert fallback["sample_count"] == 3

    assert profile_service.build_mortal_trend([], nickname="Alice")["scope"] == "empty"


def test_storage_profile_crud_all_backends(tmp_path):
    async def run():
        null_store = storage.NullStorage()
        assert await null_store.get_profile() is None
        assert await null_store.save_profile({"nickname": "x"}) == {}
        assert await null_store.delete_profile() is False

        local = storage.LocalStorage(tmp_path)
        assert await local.get_profile() is None
        s1 = await local.save_profile({"nickname": "甲", "account_id": 1})
        assert s1["profile_id"] == "default" and s1["bound_at"]
        s2 = await local.save_profile({"nickname": "甲", "account_id": 1, "source_status": "ok"})
        assert s2["bound_at"] == s1["bound_at"]
        assert (await local.get_profile())["source_status"] == "ok"
        assert await local.delete_profile() is True
        assert await local.delete_profile() is False
        with pytest.raises(ValueError):
            await local.get_profile("../escape")

        fs = _FakeFirestoreClient()
        cfg = Settings(storage_backend="gcp", gcp_project="demo", gcs_bucket="bkt",
                       firestore_profiles_collection="profiles_t")
        gcp = storage.GcpStorage(cfg, firestore_client=fs, bucket=_FakeBucket())
        assert await gcp.get_profile() is None
        g1 = await gcp.save_profile({"nickname": "乙", "account_id": 2})
        assert g1["profile_id"] == "default"
        assert (await gcp.get_profile())["nickname"] == "乙"
        assert await gcp.delete_profile() is True
        assert await gcp.get_profile() is None

    asyncio.run(run())


def test_profile_api_lifecycle_auth_and_cooldown(tmp_path):
    store = storage.LocalStorage(tmp_path)
    fetch_calls = []
    next_result = {
        "status": "ok",
        "account_id": 12345678,
        "nickname": "Alice",
        "level": {"id": 10402, "label": "雀豪2", "score": 1400, "delta": 235, "pt": 1635},
        "stats": {"count": 100, "avg_rank": 2.35, "rank_rates": [0.28, 0.25, 0.27, 0.20], "win_rate": 0.23},
        "recent_ranks": [1, 2, 3],
        "recent_matches": [],
        "style_tags": ["均衡稳健型"],
        "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
    }

    async def fake_fetcher(cfg, *, nickname=None, account_id=None):
        fetch_calls.append((nickname, account_id))
        return dict(next_result)

    cfg = Settings(
        access_code="secret",
        storage_backend="local",
        storage_dir=str(tmp_path),
        profile_refresh_cooldown_sec=3600,
    )
    server = app.create_app(cfg, storage=store, profile_fetcher=fake_fetcher)

    async def run():
        paipu = json.loads((Path(__file__).parent / "fixtures" / "paipu.json").read_text("utf-8"))
        paipu["name"] = ["Alice", "Bob", "Carol", "Dave"]
        review = json.loads((Path(__file__).parent / "fixtures" / "review.json").read_text("utf-8"))
        await store.save_replay(
            replay_id=f"{MATCH_1}_p0", match_id=MATCH_1, raw_log_id=MATCH_1,
            paipu_url="https://game.maj-soul.com/1/?paipu=test", actor=0, game_mode="4p_south",
            paipu=paipu, review=review,
            summary={"rating": 0.88, "match_rate": 0.78, "mistake_rate": 0.08, "rank": 1, "score": 35000},
            coach_markdown="# R",
        )

        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
        ) as client:
            # 401 checks
            assert (await client.get("/api/profile")).status_code == 401
            assert (await client.post("/api/profile/bind", json={"nickname": "Alice"})).status_code == 401
            assert (await client.post("/api/profile/refresh")).status_code == 401
            assert (await client.delete("/api/profile")).status_code == 401

            client.headers["X-Access-Code"] = "secret"
            # Validation errors
            assert (await client.post("/api/profile/bind", json={})).status_code == 400
            assert (await client.post("/api/profile/bind", json={"account_id": True})).status_code == 400
            assert (await client.post("/api/profile/bind", json={"nickname": "bad\nname"})).status_code == 400
            # Refresh before bind -> 404
            assert (await client.post("/api/profile/refresh")).status_code == 404

            # Bind ambiguous does not persist
            next_result.clear()
            next_result.update({"status": "ambiguous", "candidates": [{"account_id": 1, "nickname": "A"}]})
            amb = await client.post("/api/profile/bind", json={"nickname": "A"})
            assert amb.status_code == 200 and amb.json()["status"] == "ambiguous"
            assert (await client.get("/api/profile")).json()["profile"] is None

            # Bind ok
            next_result.clear()
            next_result.update({
                "status": "ok",
                "account_id": 12345678,
                "nickname": "Alice",
                "level": {"id": 10402, "label": "雀豪2", "score": 1400, "delta": 235, "pt": 1635},
                "stats": {"count": 100, "avg_rank": 2.35, "rank_rates": [0.28, 0.25, 0.27, 0.20]},
                "recent_ranks": [1, 2, 3],
                "recent_matches": [],
                "style_tags": ["均衡稳健型"],
                "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            })
            bound = await client.post("/api/profile/bind", json={"nickname": "Alice"})
            assert bound.status_code == 200
            bdata = bound.json()
            assert bdata["status"] == "bound"
            assert bdata["profile"]["account_id"] == 12345678
            assert bdata["mortal_trend"]["scope"] == "matched"
            assert bdata["mortal_trend"]["sample_count"] == 1
            assert bdata["cooldown_remaining_sec"] > 0

            # Refresh within cooldown does NOT call fetcher again
            count_before = len(fetch_calls)
            cd = await client.post("/api/profile/refresh")
            assert cd.status_code == 200 and cd.json()["refreshed"] is False
            assert len(fetch_calls) == count_before

            # Simulate expired cache + external error -> preserves previous stats & allows retry
            expired_ts = (datetime.now(timezone.utc) - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
            old = await store.get_profile()
            old["fetched_at"] = expired_ts
            await store.save_profile(old)
            guard = await store.get_profile_cooldown_guard()
            if isinstance(guard, dict):
                guard["amae_fetched_at"] = {k: expired_ts for k in (guard.get("amae_fetched_at") or {})}
                await store.save_profile_cooldown_guard(guard)
            next_result.clear()
            next_result.update({"status": "rate_limited", "error": "牌谱屋当前请求受限，请稍后再试。"})
            err_ref = await client.post("/api/profile/refresh")
            assert err_ref.status_code == 200 and err_ref.json()["refreshed"] is False
            assert err_ref.json()["profile"]["stats"]["count"] == 100
            assert err_ref.json()["profile"]["source_status"] == "rate_limited"
            assert err_ref.json()["cooldown_remaining_sec"] == 0

            # Immediate retry after failed refresh IS allowed
            count_after_err = len(fetch_calls)
            next_result.clear()
            next_result.update({
                "status": "ok",
                "account_id": 12345678,
                "nickname": "Alice",
                "level": {"id": 10402, "label": "雀豪2", "score": 1500, "delta": 200, "pt": 1700},
                "stats": {"count": 101, "avg_rank": 2.34, "rank_rates": [0.29, 0.25, 0.26, 0.20]},
                "recent_ranks": [1, 1, 2],
                "recent_matches": [],
                "style_tags": ["均衡稳健型"],
                "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            })
            ok_ref = await client.post("/api/profile/refresh")
            assert ok_ref.status_code == 200 and ok_ref.json()["refreshed"] is True
            assert len(fetch_calls) == count_after_err + 1
            assert ok_ref.json()["profile"]["stats"]["count"] == 101

            # Delete unbinds
            assert (await client.delete("/api/profile")).json() == {"ok": True, "deleted": True, "pool": "pl4"}
            assert (await client.get("/api/profile")).json()["profile"] is None

            # Service worker includes profile_view.js & version v15
            sw = await client.get("/sw.js")
            assert sw.status_code == 200
            assert "mjai-shell-v32" in sw.text and "profile_view.js" in sw.text

    asyncio.run(run())


def test_profile_api_when_storage_disabled():
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg, services=(AsyncMock(), AsyncMock(), AsyncMock()))

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            res = await client.get("/api/profile")
            assert res.status_code == 200
            assert res.json()["storage_enabled"] is False
            assert res.json()["profile"] is None
            assert (await client.post("/api/profile/bind", json={"nickname": "A"})).status_code == 503
            assert (await client.post("/api/profile/refresh")).status_code == 503
            assert (await client.delete("/api/profile")).status_code == 503

    asyncio.run(run())


def test_phase2d_config_validation_and_packaging_allowlists():
    with pytest.raises(ValueError):
        Settings(profile_refresh_cooldown_sec=-1)
    with pytest.raises(ValueError):
        Settings(profile_http_timeout=0)

    root = Path(__file__).resolve().parents[1]
    for name in (".gcloudignore", ".dockerignore"):
        lines = {line.strip() for line in (root / name).read_text("utf-8").splitlines()}
        assert "!profile_service.py" in lines
        assert "!static/profile_view.js" in lines
    dockerfile = (root / "Dockerfile").read_text("utf-8")
    assert "profile_service.py" in dockerfile
    pack = (root / "deploy/pack_cloud_run.py").read_text("utf-8")
    assert '"profile_service.py"' in pack and '"static/profile_view.js"' in pack


def test_pl3_decode_url_fetch_and_local_rank_stats(monkeypatch):
    # 3p level decoding (20xxx)
    assert profile_service.decode_level({"id": 20301, "score": 600, "delta": 40})["label"] == "雀杰1"
    assert profile_service.decode_level({"id": 20402, "score": 1400, "delta": -100})["label"] == "雀豪2"
    assert profile_service.decode_level({"id": 20501, "score": 2000, "delta": 100})["label"] == "雀圣1"
    assert profile_service.decode_level({"id": 20601, "score": 10, "delta": 1})["label"] == "魂天Lv1"

    assert profile_service.resolve_base_url("https://5-data.amae-koromo.com/api/v2/pl4", "pl3") == (
        "https://5-data.amae-koromo.com/api/v2/pl3"
    )
    assert profile_service.resolve_base_url("https://5-data.amae-koromo.com/api/v2/pl3/", "pl4") == (
        "https://5-data.amae-koromo.com/api/v2/pl4"
    )
    with pytest.raises(ValueError):
        profile_service.resolve_base_url("https://example.test/api/v2/pl4", "pl5")

    calls = []
    cfg = Settings(amae_koromo_base_url="https://example.test/api/v2/pl4")

    async def handler(url):
        calls.append(url)
        if "/search_player/" in url:
            return httpx.Response(200, json=[
                {"id": 9988, "nickname": "三麻侠", "level": {"id": 20402, "score": 1400, "delta": 50}},
            ])
        if "/player_stats/" in url:
            return httpx.Response(200, json={
                "count": 120,
                "level": {"id": 20402, "score": 1400, "delta": 50},
                "rank_rates": [0.35, 0.34, 0.31],
                "avg_rank": 1.96,
                "negative_rate": 0.05,
            })
        if "/player_extended_stats/" in url:
            return httpx.Response(200, json={
                "count": 120,
                "和牌率": 0.32,
                "放铳率": 0.12,
                "副露率": 0.30,
                "立直率": 0.25,
                "平均打点": 8800,
            })
        if "/player_records/" in url:
            return httpx.Response(200, json=[
                {
                    "endTime": 1735000000,
                    "modeId": 24,
                    "players": [
                        {"accountId": 9988, "nickname": "三麻侠", "score": 48000, "gradingScore": 110},
                        {"accountId": 2, "nickname": "B", "score": 32000, "gradingScore": 0},
                        {"accountId": 3, "nickname": "C", "score": 25000, "gradingScore": -110},
                    ],
                },
                {
                    "endTime": 1734990000,
                    "modeId": 24,
                    "players": [
                        {"accountId": 2, "nickname": "B", "score": 50000, "gradingScore": 100},
                        {"accountId": 3, "nickname": "C", "score": 35000, "gradingScore": 0},
                        {"accountId": 9988, "nickname": "三麻侠", "score": 20000, "gradingScore": -100},
                    ],
                },
            ])
        return httpx.Response(404)

    monkeypatch.setattr(profile_service.httpx, "AsyncClient", _mock_client_cls(handler))

    async def run():
        res = await profile_service.fetch_external_profile(cfg, nickname="三麻侠", pool="pl3", now_ms=1735005000000)
        assert res["status"] == "ok" and res["pool"] == "pl3"
        assert res["level"]["label"] == "雀豪2"
        assert res["stats"]["rank_rates"] == [0.35, 0.34, 0.31]
        assert res["recent_ranks"] == [1, 3]
        assert len(res["style_tags"]) >= 1
        assert all("/api/v2/pl3/" in u for u in calls)
        assert any("mode=26.24.22.25.23.21" in u for u in calls)

    asyncio.run(run())

    # Local replay summary rank_rates and recent_ranks
    replays = [
        {"replay_id": f"{MATCH_3}_p0", "created_at": "2026-12-24T04:00:00Z", "actor": 0,
         "players": ["P", "B", "C", "D"], "summary": {"rating": 0.9, "rank": 1, "score": 40000}},
        {"replay_id": f"{MATCH_2}_p0", "created_at": "2026-12-24T03:00:00Z", "actor": 0,
         "players": ["P", "B", "C", "D"], "summary": {"rating": 0.8, "rank": 2, "score": 28000}},
        {"replay_id": f"{MATCH_1}_p0", "created_at": "2026-12-24T02:00:00Z", "actor": 0,
         "players": ["P", "B", "C", "D"], "summary": {"rating": 0.7, "rank": 4, "score": 12000}},
        {"replay_id": "240104-12345678-1234-1234-1234-123456789ab4_p0", "created_at": "2026-12-24T01:00:00Z",
         "actor": 0, "players": ["P", "B", "C", "D"], "summary": {"rating": 0.85, "rank": 1, "score": 39000}},
    ]
    trend = profile_service.build_mortal_trend(replays, nickname="P")
    assert trend["recent_ranks"] == [1, 2, 4, 1]
    assert trend["rank_rates"] == [0.5, 0.25, 0.0, 0.25]
    assert math.isclose(sum(trend["rank_rates"]), 1.0)
    assert math.isclose(trend["avg_rank"], 2.0)


def test_profile_pool_isolation_and_invalid_pool_400(tmp_path):
    async def run():
        local = storage.LocalStorage(tmp_path / "local")
        await local.save_profile({"nickname": "四麻号", "pool": "pl4"}, profile_id=storage.profile_id_for_pool("pl4"))
        await local.save_profile({"nickname": "三麻号", "pool": "pl3"}, profile_id=storage.profile_id_for_pool("pl3"))
        assert (await local.get_profile("default"))["nickname"] == "四麻号"
        assert (await local.get_profile("default_pl3"))["nickname"] == "三麻号"
        assert await local.delete_profile("default_pl3") is True
        assert (await local.get_profile("default"))["nickname"] == "四麻号"
        assert await local.get_profile("default_pl3") is None

        fs = _FakeFirestoreClient()
        cfg_gcp = Settings(storage_backend="gcp", gcp_project="demo", gcs_bucket="bkt")
        gcp = storage.GcpStorage(cfg_gcp, firestore_client=fs, bucket=_FakeBucket())
        await gcp.save_profile({"nickname": "四麻G"}, profile_id=storage.profile_id_for_pool("pl4"))
        await gcp.save_profile({"nickname": "三麻G"}, profile_id=storage.profile_id_for_pool("pl3"))
        assert (await gcp.get_profile("default"))["nickname"] == "四麻G"
        assert (await gcp.get_profile("default_pl3"))["nickname"] == "三麻G"

        store = storage.LocalStorage(tmp_path / "api")
        paipu = json.loads((Path(__file__).parent / "fixtures" / "paipu.json").read_text("utf-8"))
        paipu["name"] = ["银间玩家", "B", "C", "D"]
        review = json.loads((Path(__file__).parent / "fixtures" / "review.json").read_text("utf-8"))
        await store.save_replay(
            replay_id=f"{MATCH_1}_p0", match_id=MATCH_1, raw_log_id=MATCH_1,
            paipu_url="https://game.maj-soul.com/1/?paipu=test", actor=0, game_mode="4p_south",
            paipu=paipu, review=review,
            summary={"rating": 0.86, "match_rate": 0.75, "mistake_rate": 0.09, "rank": 2, "score": 29000},
            coach_markdown="# R",
        )

        async def fake_fetcher(cfg, *, nickname=None, account_id=None, pool="pl4"):
            if pool == "pl3":
                return {
                    "status": "ok", "pool": "pl3", "account_id": 9988, "nickname": nickname or "三麻侠",
                    "level": {"id": 20402, "label": "雀豪2", "score": 1400, "delta": 50, "pt": 1450},
                    "stats": {"count": 50, "avg_rank": 1.9, "rank_rates": [0.4, 0.3, 0.3]},
                    "recent_ranks": [1, 2, 1], "recent_matches": [], "style_tags": ["均衡稳健型"],
                    "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
                }
            return {"status": "not_found", "error": "仅收录金之间及以上公开对局。"}

        cfg = Settings(access_code="secret", storage_backend="local", storage_dir=str(tmp_path / "api"))
        server = app.create_app(cfg, storage=store, profile_fetcher=fake_fetcher)
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            # Invalid pool -> 400 on all 4 endpoints
            assert (await client.get("/api/profile?pool=pl5")).status_code == 400
            assert (await client.post("/api/profile/bind?pool=pl5", json={"nickname": "X"})).status_code == 400
            assert (await client.post("/api/profile/bind", json={"nickname": "X", "pool": "pl5"})).status_code == 400
            assert (await client.post("/api/profile/refresh?pool=pl5")).status_code == 400
            assert (await client.delete("/api/profile?pool=pl5")).status_code == 400

            # Bind pl4 not_found still returns local replay rank_rates/recent_ranks
            b4 = await client.post("/api/profile/bind", json={"nickname": "银间玩家", "pool": "pl4"})
            assert b4.status_code == 200
            assert b4.json()["pool"] == "pl4"
            assert b4.json()["profile"]["source_status"] == "not_found"
            assert b4.json()["mortal_trend"]["rank_rates"] == [0.0, 1.0, 0.0, 0.0]
            assert b4.json()["mortal_trend"]["recent_ranks"] == [2]

            # Bind pl3 does not overwrite pl4 and has empty 4p mortal trend
            b3 = await client.post("/api/profile/bind?pool=pl3", json={"nickname": "三麻侠"})
            assert b3.status_code == 200 and b3.json()["pool"] == "pl3"
            assert b3.json()["profile"]["stats"]["rank_rates"] == [0.4, 0.3, 0.3]
            assert b3.json()["mortal_trend"]["scope"] == "empty"

            g4 = (await client.get("/api/profile?pool=pl4")).json()
            assert g4["profile"]["nickname"] == "银间玩家"
            assert g4["mortal_trend"]["recent_ranks"] == [2]

            # Delete pl3 does not delete pl4
            assert (await client.delete("/api/profile?pool=pl3")).json()["deleted"] is True
            assert (await client.get("/api/profile?pool=pl3")).json()["profile"] is None
            assert (await client.get("/api/profile?pool=pl4")).json()["profile"]["nickname"] == "银间玩家"

    asyncio.run(run())
