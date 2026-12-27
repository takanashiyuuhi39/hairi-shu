import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx

import app
import storage
from config import Settings

MATCH_A = "240101-12345678-1234-1234-1234-123456789abc"
RID_A = f"{MATCH_A}_p0"
TK = storage.make_turn_key(0, 1)
MID = storage.make_mistake_id(RID_A, TK)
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


class _FakeCollection:
    def __init__(self):
        self.docs = {}
        self.subcols = {}

    def document(self, doc_id):
        return _FakeDocRef(self.docs, doc_id, self.subcols)


class _FakeFirestoreClient:
    def __init__(self):
        self.collections = {}

    def collection(self, name):
        return self.collections.setdefault(name, _FakeCollection())


class _FakeBucket:
    def __init__(self):
        self.objects = {}

    def blob(self, key):
        return object()


def test_local_storage_record_mistake_practice(tmp_path):
    store = storage.LocalStorage(tmp_path)

    async def run():
        assert await store.record_mistake_practice(MID, correct=True) is None
        await store.save_mistake({
            "mistake_id": MID, "replay_id": RID_A, "turn_key": TK,
            "game_mode": "4p_south", "grade": "mistake", "delta_q": 0.7,
        })
        u1 = await store.record_mistake_practice(MID, correct=True)
        assert u1["practice_count"] == 1 and u1["correct_count"] == 1
        assert isinstance(u1["last_practiced_at"], str) and u1["last_practiced_at"]

        u2 = await store.record_mistake_practice(MID, correct=False)
        assert u2["practice_count"] == 2 and u2["correct_count"] == 1
        loaded = await store.get_mistake(MID)
        assert loaded["practice_count"] == 2 and loaded["correct_count"] == 1

    asyncio.run(run())


def test_gcp_storage_record_mistake_practice_with_fake():
    fs = _FakeFirestoreClient()
    cfg = Settings(storage_backend="gcp", gcp_project="demo", gcs_bucket="bkt",
                   firestore_mistakes_collection="mistakes_t")
    store = storage.GcpStorage(cfg, firestore_client=fs, bucket=_FakeBucket())

    async def run():
        assert await store.record_mistake_practice(MID, correct=False) is None
        await store.save_mistake({
            "mistake_id": MID, "replay_id": RID_A, "turn_key": TK,
            "game_mode": "4p_south", "grade": "mistake", "delta_q": 0.6,
        })
        u1 = await store.record_mistake_practice(MID, correct=False)
        assert u1["practice_count"] == 1 and u1["correct_count"] == 0
        assert u1["last_practiced_at"]
        u2 = await store.record_mistake_practice(MID, correct=True)
        assert u2["practice_count"] == 2 and u2["correct_count"] == 1

    asyncio.run(run())


def test_practice_endpoint_auth_validation_and_persistence(tmp_path):
    store = storage.LocalStorage(tmp_path)
    cfg = Settings(access_code="secret", storage_backend="local", storage_dir=str(tmp_path))
    server = app.create_app(cfg, storage=store)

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
            # 401 without code
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={"correct": True})).status_code == 401

            client.headers["X-Access-Code"] = "secret"
            # 400 validation errors
            assert (await client.post("/api/mistakes/bad-id/practice", json={"correct": True})).status_code == 400
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={})).status_code == 400
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={"correct": 1})).status_code == 400
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={"correct": "true"})).status_code == 400
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={"correct": True, "extra": 1})).status_code == 400

            # 404 before mistake is created
            assert (await client.post(f"/api/mistakes/{MID}/practice", json={"correct": True})).status_code == 404

            created = await client.post("/api/mistakes", json={
                "replay_id": RID_A, "kyoku_index": 0, "entry_index": 1,
            })
            assert created.status_code == 201

            p1 = await client.post(f"/api/mistakes/{MID}/practice", json={"correct": True})
            assert p1.status_code == 200
            assert p1.json()["practice_count"] == 1 and p1.json()["correct_count"] == 1
            assert p1.json()["last_practiced_at"]

            p2 = await client.post(f"/api/mistakes/{MID}/practice", json={"correct": False})
            assert p2.status_code == 200
            assert p2.json()["practice_count"] == 2 and p2.json()["correct_count"] == 1

            listed = (await client.get("/api/mistakes")).json()
            assert listed["items"][0]["practice_count"] == 2
            assert listed["items"][0]["correct_count"] == 1

            sw = await client.get("/sw.js")
            assert sw.status_code == 200
            assert "heqie_engine.js" in sw.text and "heqie_view.js" in sw.text
            assert "/api/" in sw.text

    asyncio.run(run())


def test_practice_endpoint_when_storage_disabled():
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg, services=(AsyncMock(), AsyncMock(), AsyncMock()))

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            res = await client.post(f"/api/mistakes/{MID}/practice", json={"correct": True})
            assert res.status_code == 503

    asyncio.run(run())


def test_build_ignore_allowlists_include_phase2_assets():
    root = Path(__file__).resolve().parents[1]
    required = {
        "!storage.py",
        "!static/tiles.js",
        "!static/review_parser.js",
        "!static/turn_view.js",
        "!static/heqie_engine.js",
        "!static/heqie_view.js",
        "!static/manifest.webmanifest",
        "!static/sw.js",
    }
    for name in (".gcloudignore", ".dockerignore"):
        lines = {line.strip() for line in (root / name).read_text("utf-8").splitlines()}
        missing = required - lines
        assert not missing, f"{name} missing allowlist entries: {sorted(missing)}"
        assert "!static/tiles/*.svg" in lines and "!static/tiles/LICENSE" in lines
    dockerfile = (root / "Dockerfile").read_text("utf-8")
    assert "storage.py" in dockerfile and "COPY static/ ./static/" in dockerfile
    reqs = (root / "requirements.txt").read_text("utf-8")
    assert "google-cloud-firestore" in reqs and "google-cloud-storage" in reqs
