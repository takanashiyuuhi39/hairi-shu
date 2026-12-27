import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import llm_coach
import storage
from config import AnalysisError, Settings

MATCH_A = "240101-12345678-1234-1234-1234-123456789abc"
MATCH_B = "240102-87654321-4321-4321-4321-cba987654321"
RID_A = f"{MATCH_A}_p0"
RID_B = f"{MATCH_B}_p1"
LINK_A = f"https://game.maj-soul.com/1/?paipu={MATCH_A}_a123_2"


def sample(name="review"):
    return json.loads((Path(__file__).parent / "fixtures" / f"{name}.json").read_text("utf-8"))


class _FakeSnap:
    def __init__(self, doc_id, data):
        self.id = doc_id
        self._data = data
        self.exists = data is not None

    def to_dict(self):
        return json.loads(json.dumps(self._data)) if self._data is not None else None


class _FakeDocRef:
    def __init__(self, store, doc_id, subcols):
        self._store = store
        self._id = doc_id
        self._subcols = subcols

    def get(self):
        return _FakeSnap(self._id, self._store.get(self._id))

    def set(self, data):
        self._store[self._id] = json.loads(json.dumps(data))

    def delete(self):
        self._store.pop(self._id, None)

    def collection(self, name):
        return self._subcols.setdefault((self._id, name), _FakeCollection())


class _FakeQuery:
    def __init__(self, store, field, descending):
        self._store = store
        self._field = field
        self._descending = descending

    def stream(self):
        items = list(self._store.items())
        items.sort(
            key=lambda pair: (pair[1].get(self._field, ""), pair[0]),
            reverse=self._descending,
        )
        for doc_id, data in items:
            yield _FakeSnap(doc_id, data)


class _FakeCollection:
    def __init__(self):
        self.docs = {}
        self.subcols = {}
        self.order_by_calls = []

    def document(self, doc_id):
        return _FakeDocRef(self.docs, doc_id, self.subcols)

    def order_by(self, field, direction="DESCENDING"):
        self.order_by_calls.append((field, direction))
        return _FakeQuery(self.docs, field, direction == "DESCENDING")

    def stream(self):
        for doc_id, data in list(self.docs.items()):
            yield _FakeSnap(doc_id, data)


class _FakeFirestoreClient:
    def __init__(self):
        self.collections = {}

    def collection(self, name):
        return self.collections.setdefault(name, _FakeCollection())


class _FakeBlob:
    def __init__(self, objects, key):
        self._objects = objects
        self._key = key

    def upload_from_string(self, data, content_type=None):
        self._objects[self._key] = (bytes(data), content_type)

    def exists(self):
        return self._key in self._objects

    def download_as_bytes(self):
        if self._key not in self._objects:
            raise type("NotFound", (Exception,), {"code": 404})("missing")
        return self._objects[self._key][0]

    def delete(self):
        if self._key not in self._objects:
            raise type("NotFound", (Exception,), {"code": 404})("missing")
        del self._objects[self._key]


class _FakeBucket:
    def __init__(self):
        self.objects = {}

    def blob(self, key):
        return _FakeBlob(self.objects, key)


def test_grade_entry_four_tiers_and_alignment():
    report = sample("review")
    entries = report["review"]["kyokus"][0]["entries"]
    _, expected_mistakes = llm_coach.extract_mistakes(report, threshold=0.5)
    graded_mistakes = sum(1 for e in entries if llm_coach.grade_entry(e, 0.5)["grade"] == "mistake")
    assert graded_mistakes == expected_mistakes == 4

    brilliant = {
        "is_equal": True, "actual_index": 0,
        "details": [{"q_value": 0.8}, {"q_value": 0.5}, {"q_value": -0.2}],
    }
    good_eq = {
        "is_equal": True, "actual_index": 0,
        "details": [{"q_value": 0.8}, {"q_value": 0.72}, {"q_value": 0.2}],
    }
    good_close = {
        "is_equal": False, "actual_index": 1,
        "details": [{"q_value": 0.5}, {"q_value": 0.47}, {"q_value": -0.5}],
    }
    inaccuracy = {
        "is_equal": False, "actual_index": 1,
        "details": [{"q_value": 0.5}, {"q_value": 0.2}, {"q_value": -0.5}],
    }
    mistake = {
        "is_equal": False, "actual_index": 2,
        "details": [{"q_value": 0.5}, {"q_value": 0.2}, {"q_value": -0.5}],
    }
    assert llm_coach.grade_entry(brilliant, 0.5)["grade"] == "brilliant"
    assert llm_coach.grade_entry(good_eq, 0.5)["grade"] == "good"
    assert llm_coach.grade_entry(good_close, 0.5)["grade"] == "good"
    assert llm_coach.grade_entry(inaccuracy, 0.5)["grade"] == "inaccuracy"
    assert llm_coach.grade_entry(mistake, 0.5)["grade"] == "mistake"


def test_extract_and_sanitize_turn_payload_security():
    report = sample("review")
    paipu = sample("paipu")
    payload = llm_coach.extract_turn_payload(report, paipu, 0, 1, threshold=0.5)
    assert payload["round_label"] == "东1局"
    assert payload["self_wind"] == "东"
    assert payload["game_mode"] == "4p_south"
    assert "tehais" not in json.dumps(payload, ensure_ascii=False)
    assert "end_status" not in payload and "ura_markers" not in payload
    assert llm_coach.sanitize_turn_context(payload)["round_label"] == "东1局"

    bad_extra = dict(payload, secret_field="nope")
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context(bad_extra)
    bad_tehai = dict(payload, tehai=["1m"] * 15)
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context(bad_tehai)
    bad_grade = dict(payload, grade="super")
    with pytest.raises(ValueError):
        llm_coach.sanitize_turn_context(bad_grade)


def test_explain_turn_trim_and_safe_log(monkeypatch, caplog):
    response = httpx.Response(200, request=httpx.Request("POST", "https://test"),
                              json={"choices": [{"message": {"content": " 简洁解析 "}}]})
    post = AsyncMock(return_value=response)
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    cfg = Settings(llm_url=" https://test/v1/ ", llm_key="\tsecret-k\n", model=" m ")
    payload = llm_coach.extract_turn_payload(sample("review"), sample("paipu"), 0, 1)
    assert asyncio.run(llm_coach.explain_turn(cfg, payload)) == "简洁解析"
    assert post.call_args.kwargs["headers"] == {"Authorization": "Bearer secret-k"}

    bad_resp = httpx.Response(401, request=httpx.Request("POST", "https://test"),
                              text='{"error":{"status":"UNAUTHENTICATED","message":"secret-k"}}')
    monkeypatch.setattr(httpx.AsyncClient, "post", AsyncMock(return_value=bad_resp))
    with pytest.raises(AnalysisError) as exc:
        asyncio.run(llm_coach.explain_turn(cfg, payload))
    assert exc.value.code == "LLM_FAILED"
    assert "secret-k" not in caplog.text + str(exc.value)


def test_local_explanations_and_mistakes_lifecycle(tmp_path):
    store = storage.LocalStorage(tmp_path)
    paipu_data = sample("paipu")
    review_data = sample("review")
    tk = storage.make_turn_key(0, 1)
    mid = storage.make_mistake_id(RID_A, tk)
    tk2 = storage.make_turn_key(0, 4)
    mid2 = storage.make_mistake_id(RID_B, tk2)

    async def run():
        await store.save_replay(
            replay_id=RID_A, match_id=MATCH_A, raw_log_id=f"{MATCH_A}_a123_2",
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary={"rating": 0.9, "rank": 1, "score": 30000}, coach_markdown="# R",
        )
        await store.save_turn_explanation(RID_A, tk, "缓存解释")
        exp = await store.get_turn_explanation(RID_A, tk)
        assert exp["explanation"] == "缓存解释"

        m1 = await store.save_mistake({
            "mistake_id": mid, "replay_id": RID_A, "turn_key": tk,
            "game_mode": "4p_south", "grade": "mistake", "delta_q": 0.8,
            "practice_count": 2, "correct_count": 1,
        })
        m1_upd = await store.save_mistake({
            "mistake_id": mid, "replay_id": RID_A, "turn_key": tk,
            "game_mode": "4p_south", "grade": "mistake", "delta_q": 0.8,
            "practice_count": 0, "correct_count": 0,
        })
        assert m1_upd["created_at"] == m1["created_at"]
        assert m1_upd["practice_count"] == 2 and m1_upd["correct_count"] == 1

        await store.save_mistake({
            "mistake_id": mid2, "replay_id": RID_B, "turn_key": tk2,
            "game_mode": "4p_east", "grade": "inaccuracy", "delta_q": 0.3,
        })
        all_items, total = await store.list_mistakes()
        assert total == 2 and [x["mistake_id"] for x in all_items] == [mid2, mid]
        filt, ftotal = await store.list_mistakes(grade="mistake", game_mode="4p_south")
        assert ftotal == 1 and filt[0]["mistake_id"] == mid

        assert await store.delete_replay(RID_A) is True
        assert await store.get_turn_explanation(RID_A, tk) is None
        assert await store.delete_mistake(mid) is True
        assert await store.delete_mistake(mid) is False

    asyncio.run(run())


def test_gcp_explanations_and_mistakes_with_fakes():
    fs = _FakeFirestoreClient()
    bucket = _FakeBucket()
    cfg = Settings(storage_backend="gcp", gcp_project="demo", gcs_bucket="bkt",
                   firestore_collection="replays_t", firestore_mistakes_collection="mistakes_t")
    store = storage.GcpStorage(cfg, firestore_client=fs, bucket=bucket)
    tk = storage.make_turn_key(0, 1)
    mid = storage.make_mistake_id(RID_A, tk)

    async def run():
        await store.save_replay(
            replay_id=RID_A, match_id=MATCH_A, raw_log_id=MATCH_A,
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=sample("paipu"), review=sample("review"),
            summary={"rating": 0.9, "rank": 1, "score": 30000}, coach_markdown="# R",
        )
        await store.save_turn_explanation(RID_A, tk, "GCP 单巡解释")
        assert (await store.get_turn_explanation(RID_A, tk))["explanation"] == "GCP 单巡解释"

        await store.save_mistake({
            "mistake_id": mid, "replay_id": RID_A, "turn_key": tk,
            "game_mode": "4p_south", "grade": "mistake", "delta_q": 0.9,
        })
        items, total = await store.list_mistakes(grade="mistake")
        assert total == 1 and items[0]["mistake_id"] == mid
        assert fs.collections["mistakes_t"].order_by_calls == [("created_at", "DESCENDING")]

        # Cascade delete turn_explanations subcollection when replay is deleted.
        assert await store.delete_replay(RID_A) is True
        assert await store.get_turn_explanation(RID_A, tk) is None
        assert await store.delete_mistake(mid) is True

    asyncio.run(run())


def test_explain_turn_and_mistakes_api_with_local_storage(tmp_path):
    cfg = Settings(access_code="secret", storage_backend="local", storage_dir=str(tmp_path))
    explain_mock = AsyncMock(return_value="## 单巡解析\n推荐打法更优。")
    store = storage.LocalStorage(tmp_path)
    server = app.create_app(
        cfg,
        services=(AsyncMock(), AsyncMock(), AsyncMock(), explain_mock),
        storage=store,
    )

    async def run():
        await store.save_replay(
            replay_id=RID_A, match_id=MATCH_A, raw_log_id=MATCH_A,
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=sample("paipu"), review=sample("review"),
            summary={"rating": 0.9, "rank": 1, "score": 30000}, coach_markdown="# R",
        )
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
        ) as client:
            assert (await client.post("/api/explain-turn", json={})).status_code == 401
            assert (await client.get("/api/mistakes")).status_code == 401
            assert (await client.post("/api/mistakes", json={})).status_code == 401

            client.headers["X-Access-Code"] = "secret"
            # First explain calls LLM and caches.
            r1 = await client.post("/api/explain-turn", json={
                "replay_id": RID_A, "kyoku_index": 0, "entry_index": 1,
            })
            assert r1.status_code == 200 and r1.json()["cached"] is False
            assert explain_mock.await_count == 1

            # Second explain hits cache: 0 additional LLM calls.
            r2 = await client.post("/api/explain-turn", json={
                "replay_id": RID_A, "kyoku_index": 0, "entry_index": 1,
            })
            assert r2.status_code == 200 and r2.json()["cached"] is True
            assert explain_mock.await_count == 1

            # Force refresh calls LLM again.
            r3 = await client.post("/api/explain-turn", json={
                "replay_id": RID_A, "kyoku_index": 0, "entry_index": 1, "force": True,
            })
            assert r3.status_code == 200 and r3.json()["cached"] is False
            assert explain_mock.await_count == 2

            # Mistakes CRUD (auto-hydrated from stored replay + cached explanation).
            c = await client.post("/api/mistakes", json={
                "replay_id": RID_A, "kyoku_index": 0, "entry_index": 1, "note": "下次注意",
            })
            assert c.status_code == 201
            created = c.json()
            mid = created["mistake_id"]
            assert created["explanation"].startswith("## 单巡解析")
            assert created["note"] == "下次注意"

            lst = (await client.get("/api/mistakes?replay_id=" + RID_A)).json()
            assert lst["storage_enabled"] is True and lst["total"] == 1

            assert (await client.delete("/api/mistakes/bad-id")).status_code == 400
            assert (await client.delete(f"/api/mistakes/{mid}")).status_code == 200
            assert (await client.delete(f"/api/mistakes/{mid}")).status_code == 404

    asyncio.run(run())


def test_explain_turn_and_mistakes_when_storage_disabled_and_pwa_routes():
    explain_mock = AsyncMock(return_value="无存储模式解析")
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg, services=(AsyncMock(), AsyncMock(), AsyncMock(), explain_mock))
    ctx = llm_coach.extract_turn_payload(sample("review"), sample("paipu"), 0, 1)

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            r = await client.post("/api/explain-turn", json={
                "kyoku_index": 0, "entry_index": 1, "turn_context": ctx,
            })
            assert r.status_code == 200 and r.json()["cached"] is False
            assert r.json()["explanation"] == "无存储模式解析"

            assert (await client.post("/api/explain-turn", json={
                "kyoku_index": 0, "entry_index": 1, "turn_context": {"extra": 1},
            })).status_code == 400

            ml = await client.get("/api/mistakes")
            assert ml.status_code == 200
            assert ml.json() == {"items": [], "total": 0, "storage_enabled": False}
            assert (await client.post("/api/mistakes", json={})).status_code == 503
            assert (await client.delete(f"/api/mistakes/{RID_A}__k0_e1")).status_code == 503

            # LLM failure returns sanitized 503.
            explain_mock.side_effect = AnalysisError("LLM_FAILED", "AI 教练暂时无法生成报告，请稍后重试。")
            err = await client.post("/api/explain-turn", json={
                "kyoku_index": 0, "entry_index": 1, "turn_context": ctx,
            })
            assert err.status_code == 503

            # PWA endpoints.
            mf = await client.get("/manifest.webmanifest")
            assert mf.status_code == 200
            assert "application/manifest+json" in mf.headers["content-type"]
            mf_json = mf.json()
            assert mf_json["display"] == "standalone" and len(mf_json["icons"]) >= 2

            sw = await client.get("/sw.js")
            assert sw.status_code == 200
            assert "javascript" in sw.headers["content-type"]
            assert sw.headers.get("cache-control") == "no-cache"
            assert "/api/" in sw.text

    asyncio.run(run())
