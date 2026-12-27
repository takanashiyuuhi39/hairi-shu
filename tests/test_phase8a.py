import asyncio
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import profile_service
from config import Settings
from storage import COOLDOWN_GUARD_ID, GcpStorage, LocalStorage, MAX_GUARD_CACHE_BYTES

ROOT = Path(__file__).resolve().parent.parent


def _sample_official_pools(friend_id="88776655", nickname="HeroA"):
    return {
        "pl4": {
            "status": "ok",
            "source": "official",
            "pool": "pl4",
            "friend_id": friend_id,
            "account_id": 45678901,
            "nickname": nickname,
            "level": {"id": 10203, "label": "雀士3", "score": 1100, "delta": 0, "pt": 1100},
            "stats": {"count": 40, "avg_rank": 2.35, "rank_rates": [0.3, 0.25, 0.25, 0.2]},
            "scopes": {
                "rank_all": {"key": "rank_all", "label": "段位总览", "count": 40, "avg_rank": 2.35},
            },
            "recent_ranks": [1, 2, 3, 4],
            "recent_matches": [{"big": "x"} for _ in range(20)],
            "style_tags": ["均衡稳健型"],
            "fetched_at": profile_service._now_iso(),
        },
        "pl3": {
            "status": "ok",
            "source": "official",
            "pool": "pl3",
            "friend_id": friend_id,
            "account_id": 45678901,
            "nickname": nickname,
            "level": {"id": 20302, "label": "雀杰2", "score": 1400, "delta": 0, "pt": 1400},
            "stats": {"count": 110, "avg_rank": 2.06, "rank_rates": [0.34, 0.26, 0.4]},
            "scopes": {
                "rank_all": {"key": "rank_all", "label": "段位总览", "count": 110, "avg_rank": 2.06},
            },
            "recent_ranks": [1, 3, 2],
            "recent_matches": [],
            "style_tags": ["积极立直"],
            "fetched_at": profile_service._now_iso(),
        },
    }


def test_phase8a_unbind_rebind_guard_same_and_different_friend_id(tmp_path):
    calls = {"official": 0, "amae": 0}

    async def fake_official(cfg, *, friend_id=None, account_id=None):
        calls["official"] += 1
        if friend_id == "99999999":
            return {"status": "not_found", "error": "未在国服查到该好友 ID。"}
        return {"status": "ok", "pools": _sample_official_pools(friend_id or "88776655")}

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
            "fetched_at": profile_service._now_iso(),
        }

    cfg = Settings(
        access_code="secret",
        storage_backend="local",
        storage_dir=str(tmp_path),
        friend_profile_cooldown_sec=3600,
        friend_profile_rebind_cooldown_sec=600,
        friend_profile_rate_limit_per_min=3,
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
            # 1. Dynamic cooldown fields returned on GET /api/profile
            g0 = (await client.get("/api/profile")).json()
            assert g0["friend_cooldown_sec"] == 3600
            assert g0["rebind_cooldown_sec"] == 600
            assert g0["amae_cooldown_sec"] == 3600

            # 2. Typo friend_id returning 404 must NOT lock cooldown guard
            typo = await client.post("/api/profile/bind", json={"friend_id": "99999999"})
            assert typo.status_code == 200
            assert calls["official"] == 1
            assert await store.get_profile_cooldown_guard() is None

            # 3. Valid bind succeeds and persists _cooldown_guard
            b1 = await client.post("/api/profile/bind", json={"friend_id": "88776655"})
            assert b1.status_code == 200
            assert calls["official"] == 2
            guard = await store.get_profile_cooldown_guard()
            assert guard["last_official_friend_id"] == "88776655"
            assert guard["cached_official_pools"]["pl4"]["recent_matches"] == []

            # 4. Unbind deletes default/default_pl3 but NEVER clears _cooldown_guard
            d1 = await client.delete("/api/profile?pool=pl4")
            assert d1.status_code == 200
            assert await store.get_profile("default") is None
            assert await store.get_profile_cooldown_guard() is not None

            # 5. Rebinding DIFFERENT friend_id within 10m returns 429 with 0 extra upstream RPC
            b_diff = await client.post("/api/profile/bind", json={"friend_id": "11223344"})
            assert b_diff.status_code == 429
            assert int(b_diff.headers["retry-after"]) >= 1
            assert b_diff.json()["retry_after_sec"] > 0
            assert b_diff.json()["retry_at"]
            assert calls["official"] == 2

            # 6. Rebinding SAME friend_id within 1h restores from cache with 0 extra upstream RPC
            b_same = await client.post("/api/profile/bind", json={"friend_id": "88776655"})
            assert b_same.status_code == 200
            body_same = b_same.json()
            assert body_same["cached"] is True
            assert body_same["cooldown_remaining_sec"] > 3500
            assert "缓存" in body_same["message"]
            assert calls["official"] == 2

            # 7. amae-koromo bind -> unbind -> rebind same account hits 429 with 0 extra upstream calls
            a1 = await client.post("/api/profile/bind?pool=pl4", json={"nickname": "AmaeUser"})
            assert a1.status_code == 200
            assert calls["amae"] == 1
            await client.delete("/api/profile?pool=pl4")
            a2 = await client.post("/api/profile/bind?pool=pl4", json={"nickname": "amaeuser"})
            assert a2.status_code == 429
            assert calls["amae"] == 1

    asyncio.run(run())


def test_phase8a_guard_gcp_isolation_and_size_cap():
    class FakeSnap:
        def __init__(self, data):
            self._data = data
            self.exists = data is not None

        def to_dict(self):
            return dict(self._data) if isinstance(self._data, dict) else None

    class FakeDoc:
        def __init__(self, store, doc_id):
            self._store = store
            self._id = doc_id

        def get(self):
            return FakeSnap(self._store.get(self._id))

        def set(self, data):
            self._store[self._id] = dict(data)

        def delete(self):
            self._store.pop(self._id, None)

    class FakeCollection:
        def __init__(self):
            self.docs = {}

        def document(self, doc_id):
            return FakeDoc(self.docs, doc_id)

    class FakeFirestore:
        def __init__(self):
            self.cols = {}

        def collection(self, name):
            return self.cols.setdefault(name, FakeCollection())

    cfg = Settings(access_code="secret", storage_backend="gcp", gcs_bucket="bucket")
    fs = FakeFirestore()
    store = GcpStorage(cfg, firestore_client=fs, bucket=object())

    async def run():
        oversized = _sample_official_pools("88776655")
        oversized["pl4"]["huge"] = "x" * (MAX_GUARD_CACHE_BYTES + 1000)
        saved = await store.save_profile_cooldown_guard({
            "last_official_friend_id": "88776655",
            "last_official_bind_at": profile_service._now_iso(),
            "friend_fetched_at": {"88776655": profile_service._now_iso()},
            "cached_official_friend_id": "88776655",
            "cached_official_pools": oversized,
        })
        assert saved["cached_official_pools"] is None
        assert saved["cached_official_friend_id"] == ""
        assert COOLDOWN_GUARD_ID in fs.cols["profiles"].docs

        # Normal profile IDs cannot collide with _cooldown_guard
        with pytest.raises(ValueError):
            await store.delete_profile(COOLDOWN_GUARD_ID)
        await store.save_profile({"source": "official", "friend_id": "88776655"}, profile_id="default")
        assert await store.delete_profile("default") is True
        assert await store.get_profile_cooldown_guard() is not None

    asyncio.run(run())


def test_phase8a_config_validation_and_frontend_wiring():
    with pytest.raises(ValueError):
        Settings(friend_profile_rebind_cooldown_sec=-1)

    profile_js = (ROOT / "static/profile_view.js").read_text("utf-8")
    assert "12h" not in profile_js
    assert "12 小时" not in profile_js
    assert "!confirm(" not in profile_js
    assert "confirm-dialog" in profile_js
    assert "formatCooldownDuration" in profile_js

    guide_js = (ROOT / "static/guide_view.js").read_text("utf-8")
    assert "target = '_blank'" in guide_js
    assert "noopener noreferrer" in guide_js

    dockerfile = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in dockerfile
    for sh in sorted((ROOT / "deploy").glob("*.sh")):
        assert b"\r" not in sh.read_bytes()
