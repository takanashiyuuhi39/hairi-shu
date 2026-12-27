"""Phase 9 tests: per-user invite tokens, admin API, multi-user isolation, and Asia/Shanghai daily quotas."""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import threading
import pytest
import httpx

import app as app_mod
from config import AnalysisError, Settings
from storage import (
    GcpStorage,
    LocalStorage,
    OWNER_UID,
    QuotaExceededError,
    SHANGHAI_TZ,
    shanghai_date_and_reset,
)

ROOT = Path(__file__).resolve().parent.parent
MATCH_ID = "261224-11111111-2222-3333-4444-555555555555"
PAIPU_URL = f"https://game.maj-soul.com/1/?paipu={MATCH_ID}_a123"
REPLAY_ID_P0 = f"{MATCH_ID}_p0"
REPLAY_ID_P1 = f"{MATCH_ID}_p1"
TURN_CONTEXT = {
    "kyoku_index": 0,
    "entry_index": 1,
    "game_mode": "4p_south",
    "players_count": 4,
    "round_label": "东1局",
    "honba": 0,
    "junme": 3,
    "tiles_left": 58,
    "actor": 0,
    "self_wind": "东",
    "scores": [25000, 25000, 25000, 25000],
    "dora_markers": ["1m"],
    "riichi_seats": [],
    "rivers": [[], [], [], []],
    "calls": [],
    "tehai": ["1m", "2m", "3m", "4p", "5p", "6p", "7s", "8s", "9s", "E", "E", "P", "P", "F"],
    "fuuros": [],
    "shanten": 0,
    "at_furiten": False,
    "trigger_tile": "F",
    "last_actor": 0,
    "actual": {"type": "dahai", "actor": 0, "pai": "F", "tsumogiri": True},
    "expected": {"type": "dahai", "actor": 0, "pai": "P", "tsumogiri": False},
    "candidates": [
        {"action": {"type": "dahai", "actor": 0, "pai": "P", "tsumogiri": False}, "q_value": 1.2, "prob": 0.7},
        {"action": {"type": "dahai", "actor": 0, "pai": "F", "tsumogiri": True}, "q_value": 0.8, "prob": 0.3},
    ],
    "grade": "mistake",
    "delta_q": 0.4,
    "norm_loss": 1.0,
}


def _sample_paipu(nickname="测试玩家"):
    data = json.loads((ROOT / "tests" / "fixtures" / "paipu.json").read_text("utf-8"))
    if isinstance(data.get("name"), list) and data["name"]:
        data["name"][0] = nickname
    return data


def _sample_report(actor=0):
    data = json.loads((ROOT / "tests" / "fixtures" / "review.json").read_text("utf-8"))
    data["player_id"] = actor
    return data


def _sample_summary(rank=1, score=30000):
    return {
        "game_mode": "4p_south",
        "rank": rank,
        "score": score,
        "rating": 0.85,
        "match_rate": 0.8,
        "total_matches": 8,
        "total_reviewed": 10,
        "mistake_count": 1,
        "mistake_rate": 0.1,
        "threshold": 0.5,
    }


def _parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.replace("\r\n", "\n").split("\n\n"):
        if not block.strip():
            continue
        lines = block.split("\n")
        ev = next((ln[6:].strip() for ln in lines if ln.startswith("event:")), None)
        if not ev:
            continue
        data = "\n".join(ln[5:].strip() for ln in lines if ln.startswith("data:"))
        events.append((ev, json.loads(data)))
    return events


class _FakeSnap:
    def __init__(self, doc_id, data):
        self.id = doc_id
        self._data = json.loads(json.dumps(data)) if data is not None else None
        self.exists = data is not None

    def to_dict(self):
        return json.loads(json.dumps(self._data)) if self._data is not None else None


class _FakeDocRef:
    def __init__(self, db, path):
        self._db = db
        self.path = path
        self.id = path.split("/")[-1]

    def collection(self, name):
        return _FakeCol(self._db, f"{self.path}/{name}")

    def get(self, transaction=None):
        with self._db._lock:
            return _FakeSnap(self.id, self._db._docs.get(self.path))

    def set(self, data):
        with self._db._lock:
            self._db._docs[self.path] = json.loads(json.dumps(data))

    def delete(self):
        with self._db._lock:
            self._db._docs.pop(self.path, None)


class _FakeCol:
    def __init__(self, db, prefix):
        self._db = db
        self._prefix = prefix

    def document(self, doc_id):
        return _FakeDocRef(self._db, f"{self._prefix}/{doc_id}")

    def order_by(self, field, direction="ASCENDING"):
        return self

    def stream(self):
        prefix = self._prefix + "/"
        with self._db._lock:
            out = []
            for path, data in list(self._db._docs.items()):
                if not path.startswith(prefix):
                    continue
                rest = path[len(prefix):]
                if "/" in rest:
                    continue
                out.append(_FakeSnap(rest, data))
            return out


class _FakeTx:
    def __init__(self, db):
        self._db = db
        self._writes = []

    def set(self, ref, data):
        self._writes.append((ref.path, json.loads(json.dumps(data))))


class _FakeFirestore:
    def __init__(self):
        self._docs = {}
        self._lock = threading.RLock()
        self.tx_calls = 0

    def collection(self, name):
        return _FakeCol(self, name)

    def run_in_transaction(self, fn):
        with self._lock:
            self.tx_calls += 1
            tx = _FakeTx(self)
            result = fn(tx)
            for path, data in tx._writes:
                self._docs[path] = data
            return result


class _FakeBlob:
    def __init__(self, bucket, key):
        self._bucket = bucket
        self._key = key

    def exists(self):
        return self._key in self._bucket.objects

    def upload_from_string(self, data, content_type=None):
        self._bucket.objects[self._key] = bytes(data)

    def download_as_bytes(self):
        return self._bucket.objects[self._key]

    def delete(self):
        self._bucket.objects.pop(self._key, None)


class _FakeBucket:
    def __init__(self):
        self.objects = {}

    def blob(self, key):
        return _FakeBlob(self, key)


def _client(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def test_shanghai_timezone_boundary():
    # 2026-12-24 16:05 UTC == 2026-12-25 00:05 Asia/Shanghai
    dt = datetime(2026, 12, 24, 16, 5, tzinfo=timezone.utc)
    date_key, reset_at, retry_sec = shanghai_date_and_reset(dt)
    assert date_key == "2026-12-25"
    assert reset_at.startswith("2026-12-26T00:00:00")
    assert reset_at.endswith("+08:00")
    assert 23 * 3600 + 50 * 60 < retry_sec <= 24 * 3600
    assert SHANGHAI_TZ.utcoffset(None) == timedelta(hours=8)


def test_public_routes_and_auth_gating(tmp_path):
    async def run():
        cfg = Settings(access_code="owner-secret", admin_token="adm-secret", storage_backend="local")
        store = LocalStorage(tmp_path)
        app = app_mod.create_app(cfg, storage=store)
        async with app.router.lifespan_context(app), _client(app) as c:
            assert (await c.get("/")).status_code == 200
            assert (await c.get("/manifest.webmanifest")).status_code == 200
            assert (await c.get("/sw.js")).status_code == 200
            assert (await c.get("/static/heqie_view.js")).status_code == 200
            assert (await c.get("/static/guide_view.js")).status_code == 200
            # Gated APIs reject missing or wrong code.
            for path in ("/api/verify", "/api/replays", "/api/mistakes", "/api/profile"):
                assert (await c.get(path)).status_code == 401
                assert (await c.get(path, headers={"X-Access-Code": "wrong"})).status_code == 401
            # Owner works with unlimited quota.
            r = await c.get("/api/verify", headers={"X-Access-Code": "owner-secret"})
            assert r.status_code == 200
            data = r.json()
            assert data["uid"] == OWNER_UID
            assert data["is_owner"] is True
            assert data["quota"]["unlimited"] is True

    asyncio.run(run())


def test_admin_api_security_and_no_plaintext_storage(tmp_path):
    async def run():
        # Disabled when ADMIN_TOKEN unset
        cfg_off = Settings(access_code="owner-secret", admin_token="", storage_backend="local")
        store = LocalStorage(tmp_path)
        app_off = app_mod.create_app(cfg_off, storage=store)
        async with _client(app_off) as c:
            r = await c.get("/api/admin/invites", headers={"X-Admin-Token": "anything"})
            assert r.status_code == 503

        cfg = Settings(access_code="owner-secret", admin_token="adm-secret", storage_backend="local")
        app = app_mod.create_app(cfg, storage=store)
        async with app.router.lifespan_context(app), _client(app) as c:
            assert (await c.get("/api/admin/invites")).status_code == 401
            assert (await c.get("/api/admin/invites", headers={"X-Admin-Token": "bad"})).status_code == 401

            created = await c.post(
                "/api/admin/invites",
                headers={"X-Admin-Token": "adm-secret"},
                json={"label": "小明", "daily_review_limit": 2, "daily_llm_limit": 3},
            )
            assert created.status_code == 201
            body = created.json()
            token = body["token"]
            uid = body["uid"]
            assert token.startswith("mc_")
            assert uid.startswith("u_")
            assert "token_hash" not in body

            # Ensure plaintext token is never persisted anywhere on disk.
            for f in tmp_path.rglob("*"):
                if f.is_file():
                    assert token.encode("utf-8") not in f.read_bytes()

            # List omits both plaintext token and token_hash, includes today's usage.
            listed = await c.get("/api/admin/invites", headers={"X-Admin-Token": "adm-secret"})
            assert listed.status_code == 200
            items = listed.json()["items"]
            assert len(items) == 1
            assert "token" not in items[0]
            assert "token_hash" not in items[0]
            assert items[0]["usage_today"]["review_limit"] == 2
            assert items[0]["usage_today"]["timezone"] == "Asia/Shanghai"

            # Verify works for new invite user.
            vr = await c.get("/api/verify", headers={"X-Access-Code": token})
            assert vr.status_code == 200
            assert vr.json()["uid"] == uid
            assert "label" not in vr.json()
            assert vr.json()["nickname"] == ""
            assert vr.json()["is_owner"] is False

            # Disable immediately revokes access.
            patched = await c.patch(
                f"/api/admin/invites/{uid}",
                headers={"X-Admin-Token": "adm-secret"},
                json={"enabled": False},
            )
            assert patched.status_code == 200
            assert patched.json()["enabled"] is False
            assert (await c.get("/api/verify", headers={"X-Access-Code": token})).status_code == 401

    asyncio.run(run())


def test_multi_user_isolation_local_and_gcp(tmp_path):
    async def run():
        # LocalStorage isolation & owner legacy root path compat
        local = LocalStorage(tmp_path / "local")
        inv_a = await local.create_invite(label="A")
        inv_b = await local.create_invite(label="B")
        uid_a, uid_b = inv_a["uid"], inv_b["uid"]

        await local.save_replay(
            replay_id=REPLAY_ID_P0, match_id=MATCH_ID, raw_log_id=f"{MATCH_ID}_a1",
            paipu_url=PAIPU_URL, actor=0, game_mode="4p_south",
            paipu=_sample_paipu("Owner"), review=_sample_report(0),
            summary=_sample_summary(1, 35000), coach_markdown="owner md",
        )
        assert (tmp_path / "local" / "meta" / f"{REPLAY_ID_P0}.json").is_file()
        assert (tmp_path / "local" / "blobs" / MATCH_ID / "paipu.json.gz").is_file()

        await local.save_replay(
            replay_id=REPLAY_ID_P0, match_id=MATCH_ID, raw_log_id=f"{MATCH_ID}_a1",
            paipu_url=PAIPU_URL, actor=0, game_mode="4p_south",
            paipu=_sample_paipu("UserA"), review=_sample_report(0),
            summary=_sample_summary(2, 28000), coach_markdown="a md", uid=uid_a,
        )
        assert (tmp_path / "local" / "users" / uid_a / "meta" / f"{REPLAY_ID_P0}.json").is_file()

        items_owner, _ = await local.list_replays(uid=OWNER_UID)
        items_a, _ = await local.list_replays(uid=uid_a)
        items_b, _ = await local.list_replays(uid=uid_b)
        assert [x["summary"]["score"] for x in items_owner] == [35000]
        assert [x["summary"]["score"] for x in items_a] == [28000]
        assert items_b == []

        # Cross-user delete cannot remove owner's or A's replay
        assert await local.delete_replay(REPLAY_ID_P0, uid=uid_b) is False
        assert await local.get_meta(REPLAY_ID_P0, uid=uid_a) is not None
        assert await local.get_meta(REPLAY_ID_P0, uid=OWNER_UID) is not None

        # Mistakes & Profiles isolated
        await local.save_mistake({"mistake_id": f"{REPLAY_ID_P0}__k0_e1", "replay_id": REPLAY_ID_P0, "turn_key": "k0_e1", "grade": "mistake"}, uid=uid_a)
        assert (await local.list_mistakes(uid=OWNER_UID))[1] == 0
        assert (await local.list_mistakes(uid=uid_a))[1] == 1
        assert (await local.list_mistakes(uid=uid_b))[1] == 0

        await local.save_profile({"nickname": "OwnerNick", "source": "amae"}, uid=OWNER_UID)
        await local.save_profile({"nickname": "ANick", "source": "amae"}, uid=uid_a)
        assert (await local.get_profile(uid=OWNER_UID))["nickname"] == "OwnerNick"
        assert (await local.get_profile(uid=uid_a))["nickname"] == "ANick"
        assert await local.get_profile(uid=uid_b) is None

        # GcpStorage isolation & owner root compatibility
        cfg = Settings(storage_backend="gcp", gcs_bucket="bkt", gcs_prefix="replays")
        fake_db = _FakeFirestore()
        fake_bucket = _FakeBucket()
        gcp = GcpStorage(cfg, firestore_client=fake_db, bucket=fake_bucket)
        gcp_a = await gcp.create_invite(label="GcpA", daily_review_limit=1, daily_llm_limit=1)
        await gcp.save_replay(
            replay_id=REPLAY_ID_P0, match_id=MATCH_ID, raw_log_id=f"{MATCH_ID}_a1",
            paipu_url=PAIPU_URL, actor=0, game_mode="4p_south",
            paipu=_sample_paipu("Owner"), review=_sample_report(0),
            summary=_sample_summary(1, 32000), coach_markdown="owner", uid=OWNER_UID,
        )
        await gcp.save_replay(
            replay_id=REPLAY_ID_P0, match_id=MATCH_ID, raw_log_id=f"{MATCH_ID}_a1",
            paipu_url=PAIPU_URL, actor=0, game_mode="4p_south",
            paipu=_sample_paipu("GcpA"), review=_sample_report(0),
            summary=_sample_summary(3, 22000), coach_markdown="gcpa", uid=gcp_a["uid"],
        )
        assert f"replays/{REPLAY_ID_P0}" in fake_db._docs
        assert f"users/{gcp_a['uid']}/replays/{REPLAY_ID_P0}" in fake_db._docs
        assert f"replays/{MATCH_ID}/paipu.json.gz" in fake_bucket.objects
        assert f"replays/users/{gcp_a['uid']}/{MATCH_ID}/paipu.json.gz" in fake_bucket.objects
        assert (await gcp.get_meta(REPLAY_ID_P0, uid=OWNER_UID))["summary"]["score"] == 32000
        assert (await gcp.get_meta(REPLAY_ID_P0, uid=gcp_a["uid"]))["summary"]["score"] == 22000

    asyncio.run(run())


def test_quota_analyze_granular_refund_and_explain_cache(tmp_path):
    async def run():
        cfg = Settings(access_code="owner-secret", admin_token="adm-secret", storage_backend="local")
        store = LocalStorage(tmp_path)
        inv = await store.create_invite(label="测试员", daily_review_limit=1, daily_llm_limit=1)
        tok = inv["token"]
        uid = inv["uid"]

        mode = {"download": "ok", "review": "ok", "coach": "ok", "explain": "ok"}

        async def fake_download(c, log_id):
            if mode["download"] == "fail":
                raise AnalysisError("DOWNLOAD", "下载失败")
            return _sample_paipu("Tester")

        async def fake_review(c, slots, directory, paipu, actor):
            if mode["review"] == "fail":
                raise AnalysisError("ENGINE_CONFIG", "引擎未配置")
            return _sample_report(actor)

        async def fake_coach(c, report, paipu):
            if mode["coach"] == "fail":
                exc = AnalysisError("LLM_FAILED", "AI 教练暂时不可用")
                exc.extra = {"summary": _sample_summary(1, 30000), "actor": report["player_id"]}
                raise exc
            return _sample_summary(1, 30000), "完整教练报告"

        async def fake_explain(c, turn_payload):
            if mode["explain"] == "fail":
                raise AnalysisError("LLM_FAILED", "单巡解释失败")
            return "这是单巡教练讲解"

        app = app_mod.create_app(
            cfg,
            services=(fake_download, fake_review, fake_coach, fake_explain),
            storage=store,
        )
        headers = {"X-Access-Code": tok}

        async with app.router.lifespan_context(app), _client(app) as c:
            # 1) Pre-save failure (DOWNLOAD) refunds both review and llm.
            mode["download"] = "fail"
            r = await c.post("/api/analyze", headers=headers, json={"url": PAIPU_URL, "actor": 0})
            assert r.status_code == 200
            evs = _parse_sse(r.text)
            assert evs[-1][0] == "error" and evs[-1][1]["code"] == "DOWNLOAD"
            q = await store.get_daily_quota(uid)
            assert q["review_used"] == 0 and q["llm_used"] == 0

            # 2) Engine succeeded & replay saved, only whole-game LLM failed -> refund ONLY llm.
            mode["download"] = "ok"
            mode["coach"] = "fail"
            r2 = await c.post("/api/analyze", headers=headers, json={"url": PAIPU_URL, "actor": 0})
            assert r2.status_code == 200
            evs2 = _parse_sse(r2.text)
            assert evs2[-1][0] == "error" and evs2[-1][1]["code"] == "LLM_FAILED"
            q2 = await store.get_daily_quota(uid)
            assert q2["review_used"] == 1 and q2["llm_used"] == 0
            # Replay was saved for this user so compute isn't lost.
            assert await store.get_meta(REPLAY_ID_P0, uid=uid) is not None

            # 3) Over review quota returns HTTP 429 with Beijing reset message.
            other_url = "https://game.maj-soul.com/1/?paipu=261224-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee_a9"
            r3 = await c.post("/api/analyze", headers=headers, json={"url": other_url, "actor": 0})
            assert r3.status_code == 429
            assert "北京时间" in r3.json()["detail"]
            assert r3.headers.get("Retry-After")

            # 4) Cache hit for same replay consumes 0 quota even when review_remaining == 0.
            r4 = await c.post("/api/analyze", headers=headers, json={"url": PAIPU_URL, "actor": 0})
            assert r4.status_code == 200
            evs4 = _parse_sse(r4.text)
            assert evs4[-1][0] == "done" and evs4[-1][1]["cached"] is True

            # 5) explain-turn failure refunds llm, success consumes 1, cache hit consumes 0 at 0 left.
            mode["explain"] = "fail"
            ex1 = await c.post("/api/explain-turn", headers=headers, json={
                "replay_id": REPLAY_ID_P0, "kyoku_index": 0, "entry_index": 1, "turn_context": TURN_CONTEXT
            })
            assert ex1.status_code == 503
            assert (await store.get_daily_quota(uid))["llm_used"] == 0

            mode["explain"] = "ok"
            ex2 = await c.post("/api/explain-turn", headers=headers, json={
                "replay_id": REPLAY_ID_P0, "kyoku_index": 0, "entry_index": 1, "turn_context": TURN_CONTEXT
            })
            assert ex2.status_code == 200 and ex2.json()["cached"] is False
            assert ex2.json()["quota"]["llm_remaining"] == 0

            # Cache hit still works at 0 remaining.
            ex3 = await c.post("/api/explain-turn", headers=headers, json={
                "replay_id": REPLAY_ID_P0, "kyoku_index": 0, "entry_index": 1, "turn_context": TURN_CONTEXT
            })
            assert ex3.status_code == 200 and ex3.json()["cached"] is True

            # New turn misses cache and hits 429.
            ex4 = await c.post("/api/explain-turn", headers=headers, json={
                "replay_id": REPLAY_ID_P0, "kyoku_index": 0, "entry_index": 2, "turn_context": TURN_CONTEXT
            })
            assert ex4.status_code == 429
            assert "北京时间" in ex4.json()["detail"]

            # Owner is unlimited even after invite user exhausted.
            ex_owner = await c.post(
                "/api/explain-turn",
                headers={"X-Access-Code": "owner-secret"},
                json={"replay_id": REPLAY_ID_P0, "kyoku_index": 0, "entry_index": 2, "turn_context": TURN_CONTEXT},
            )
            assert ex_owner.status_code == 200 and ex_owner.json()["quota"]["unlimited"] is True

    asyncio.run(run())


def test_concurrent_quota_atomicity_local_and_gcp_tx(tmp_path):
    async def run():
        local = LocalStorage(tmp_path)
        inv = await local.create_invite(label="并发", daily_review_limit=2, daily_llm_limit=2)
        results = await asyncio.gather(
            *[local.consume_daily_quota(inv["uid"], review_delta=1, llm_delta=1) for _ in range(5)],
            return_exceptions=True,
        )
        ok_count = sum(1 for r in results if isinstance(r, dict))
        err_count = sum(1 for r in results if isinstance(r, QuotaExceededError))
        assert ok_count == 2 and err_count == 3

        cfg = Settings(storage_backend="gcp", gcs_bucket="bkt", gcs_prefix="replays")
        fake_db = _FakeFirestore()
        gcp = GcpStorage(cfg, firestore_client=fake_db, bucket=_FakeBucket())
        inv_g = await gcp.create_invite(label="Gcp并发", daily_review_limit=2, daily_llm_limit=2)
        results_g = await asyncio.gather(
            *[gcp.consume_daily_quota(inv_g["uid"], review_delta=1, llm_delta=1) for _ in range(5)],
            return_exceptions=True,
        )
        ok_g = sum(1 for r in results_g if isinstance(r, dict))
        err_g = sum(1 for r in results_g if isinstance(r, QuotaExceededError))
        assert ok_g == 2 and err_g == 3
        assert fake_db.tx_calls == 5

    asyncio.run(run())


def test_frontend_phase9_wiring():
    html = (ROOT / "index.html").read_text("utf-8")
    js = (ROOT / "static/index.js").read_text("utf-8")
    pv = (ROOT / "static/profile_view.js").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")

    assert "/static/index.css?v=27" in html
    assert "/static/index.js?v=27" in html
    assert "mjai-shell-v27" in sw
    assert 'id="quotaPill"' in html
    assert 'id="authBtn"' in html
    assert 'id="reviewGateCard"' in html
    assert 'id="gateClose"' in html
    assert 'id="gateCancel"' in html
    assert "consumeInviteParam" in js
    assert "replaceState" in js
    assert "clearUserSessionState" in js
    assert "isAuthed" in pv and "reset" in pv
