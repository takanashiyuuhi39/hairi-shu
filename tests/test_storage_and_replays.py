import asyncio
import gzip
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import paipu_service
import storage
from config import Settings

MATCH_A = "240101-12345678-1234-1234-1234-123456789abc"
MATCH_B = "240102-87654321-4321-4321-4321-cba987654321"
LINK_A = f"https://game.maj-soul.com/1/?paipu={MATCH_A}_a123_2"
LINK_A_BARE = f"https://game.maj-soul.com/1/?paipu={MATCH_A}"
LINK_B = f"https://game.maj-soul.com/1/?paipu={MATCH_B}_a456_1"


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


def _parse_sse(text):
    frames = []
    for block in text.split("\n\n"):
        if not block.startswith("event:"):
            continue
        lines = block.split("\n")
        kind = lines[0][6:].strip()
        data = json.loads(lines[1][5:].strip())
        frames.append((kind, data))
    return frames


def _summary(mode="4p_south", rank=1, score=32000):
    return {
        "rating": 0.9,
        "total_reviewed": 18,
        "total_matches": 10,
        "match_rate": 10 / 18,
        "mistake_count": 2,
        "mistake_rate": 2 / 18,
        "threshold": 0.5,
        "rank": rank,
        "score": score,
        "game_mode": mode,
    }


def test_storage_settings_validation():
    assert Settings(storage_backend="").storage_backend == "none"
    assert Settings(storage_backend=" LOCAL ").storage_backend == "local"
    assert Settings(storage_backend="GCP").storage_backend == "gcp"
    with pytest.raises(ValueError):
        Settings(storage_backend="sqlite")


def test_canonical_match_id_and_validation():
    assert paipu_service.canonical_match_id(f"{MATCH_A.upper()}_a123_2") == MATCH_A
    with pytest.raises(paipu_service.AnalysisError):
        paipu_service.canonical_match_id("not-a-valid-id")
    assert storage.make_replay_id(MATCH_A.upper(), 2) == f"{MATCH_A}_p2"
    with pytest.raises(ValueError):
        storage.validate_replay_id(f"../{MATCH_A}_p0")
    with pytest.raises(ValueError):
        storage.validate_replay_id(f"{MATCH_A}_p4")
    assert storage.validate_tags([" 进攻 ", "进攻", "防守"]) == ["进攻", "防守"]
    with pytest.raises(ValueError):
        storage.validate_tags(["a"] * 11)
    with pytest.raises(ValueError):
        storage.validate_tags(["a\nb"])
    with pytest.raises(ValueError):
        storage.validate_patch({"starred": "yes"})
    with pytest.raises(ValueError):
        storage.validate_patch({"unknown": True})


def test_local_storage_lifecycle_and_shared_paipu(tmp_path):
    store = storage.LocalStorage(tmp_path)
    paipu_data = sample("paipu")
    review_data = sample("review")
    rid0 = storage.make_replay_id(MATCH_A, 0)
    rid1 = storage.make_replay_id(MATCH_A, 1)
    rid_b = storage.make_replay_id(MATCH_B, 2)

    async def run():
        saved0 = await store.save_replay(
            replay_id=rid0, match_id=MATCH_A, raw_log_id=f"{MATCH_A}_a123_2",
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_south", 1, 35000), coach_markdown="# 报告0",
        )
        assert (tmp_path / "blobs" / MATCH_A / "paipu.json.gz").is_file()
        assert (tmp_path / "blobs" / MATCH_A / "review_p0.json.gz").is_file()
        raw_gz = (tmp_path / "blobs" / MATCH_A / "paipu.json.gz").read_bytes()
        assert json.loads(gzip.decompress(raw_gz).decode("utf-8")) == paipu_data

        updated = await store.update_replay(rid0, tags=[" 立直 ", "立直", "防守"], starred=True)
        assert updated["tags"] == ["立直", "防守"] and updated["starred"] is True

        # Re-saving preserves tags, starred, and created_at while merging source_log_ids.
        resaved = await store.save_replay(
            replay_id=rid0, match_id=MATCH_A, raw_log_id=f"{MATCH_A}_a999_0",
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_south", 1, 35000), coach_markdown="# 新报告0",
        )
        assert resaved["tags"] == ["立直", "防守"]
        assert resaved["starred"] is True
        assert resaved["created_at"] == saved0["created_at"]
        assert resaved["source_log_ids"] == [f"{MATCH_A}_a123_2", f"{MATCH_A}_a999_0"]

        found = await store.find_by_log_id(MATCH_A, f"{MATCH_A}_a123_2")
        assert found["replay_id"] == rid0
        assert await store.get_review(rid0) == review_data
        assert await store.get_paipu(rid0) == paipu_data

        await store.save_replay(
            replay_id=rid1, match_id=MATCH_A, raw_log_id=MATCH_A,
            paipu_url=LINK_A_BARE, actor=1, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_south", 2, 26000), coach_markdown="# 报告1",
        )
        await store.save_replay(
            replay_id=rid_b, match_id=MATCH_B, raw_log_id=f"{MATCH_B}_a456_1",
            paipu_url=LINK_B, actor=2, game_mode="4p_east",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_east", 3, 22000), coach_markdown="# 东场报告",
        )

        items, total = await store.list_replays(limit=2, offset=0)
        assert total == 3 and [x["replay_id"] for x in items] == [rid_b, rid1]
        assert "coach_markdown" not in items[0] and items[0]["has_coach_markdown"] is True
        items_p2, _ = await store.list_replays(limit=2, offset=2)
        assert [x["replay_id"] for x in items_p2] == [rid0]

        starred_items, starred_total = await store.list_replays(starred=True, tag="防守")
        assert starred_total == 1 and starred_items[0]["replay_id"] == rid0
        east_items, east_total = await store.list_replays(game_mode="4p_east")
        assert east_total == 1 and east_items[0]["replay_id"] == rid_b

        # Deleting seat 0 keeps shared paipu.json.gz while seat 1 exists.
        assert await store.delete_replay(rid0) is True
        assert not (tmp_path / "blobs" / MATCH_A / "review_p0.json.gz").is_file()
        assert (tmp_path / "blobs" / MATCH_A / "paipu.json.gz").is_file()
        assert await store.get_paipu(rid1) == paipu_data

        # Deleting last seat cleans up shared paipu.json.gz and empty folder.
        assert await store.delete_replay(rid1) is True
        assert not (tmp_path / "blobs" / MATCH_A / "paipu.json.gz").exists()
        assert not (tmp_path / "blobs" / MATCH_A).exists()
        assert await store.delete_replay(rid1) is False

    asyncio.run(run())


def test_gcp_storage_with_fakes():
    fs = _FakeFirestoreClient()
    bucket = _FakeBucket()
    cfg = Settings(
        storage_backend="gcp",
        gcp_project="demo-project",
        firestore_collection="replays_test",
        gcs_bucket="demo-bucket",
        gcs_prefix="coach/replays",
    )
    store = storage.GcpStorage(cfg, firestore_client=fs, bucket=bucket)
    paipu_data = sample("paipu")
    review_data = sample("review")
    rid0 = storage.make_replay_id(MATCH_A, 0)
    rid1 = storage.make_replay_id(MATCH_A, 1)

    async def run():
        await store.save_replay(
            replay_id=rid0, match_id=MATCH_A, raw_log_id=f"{MATCH_A}_a123_2",
            paipu_url=LINK_A, actor=0, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_south", 1, 35000), coach_markdown="# GCP",
        )
        col = fs.collections["replays_test"]
        doc = col.docs[rid0]
        assert "mjai_log" not in doc and "log" not in doc
        paipu_key = f"coach/replays/{MATCH_A}/paipu.json.gz"
        review_key = f"coach/replays/{MATCH_A}/review_p0.json.gz"
        assert bucket.objects[paipu_key][1] == "application/gzip"
        assert bucket.objects[review_key][1] == "application/gzip"
        assert await store.get_review(rid0) == review_data
        assert await store.get_paipu(rid0) == paipu_data
        assert (await store.find_by_log_id(MATCH_A, f"{MATCH_A}_a123_2"))["replay_id"] == rid0

        await store.save_replay(
            replay_id=rid1, match_id=MATCH_A, raw_log_id=MATCH_A,
            paipu_url=LINK_A_BARE, actor=1, game_mode="4p_south",
            paipu=paipu_data, review=review_data,
            summary=_summary("4p_south", 2, 24000), coach_markdown="# GCP1",
        )
        await store.update_replay(rid0, starred=True, tags=["复盘"])
        items, total = await store.list_replays(starred=True, tag="复盘")
        assert total == 1 and items[0]["replay_id"] == rid0
        # Verify single-field order_by on created_at DESC (no composite index needed).
        assert col.order_by_calls == [("created_at", "DESCENDING")]

        assert await store.delete_replay(rid0) is True
        assert review_key not in bucket.objects
        assert paipu_key in bucket.objects
        assert await store.delete_replay(rid1) is True
        assert paipu_key not in bucket.objects

    asyncio.run(run())


def test_replays_api_when_storage_disabled():
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg)
    rid = storage.make_replay_id(MATCH_A, 0)

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test"
        ) as client:
            assert (await client.get("/api/replays")).status_code == 401
            assert (await client.get(f"/api/replays/{rid}")).status_code == 401
            assert (await client.patch(f"/api/replays/{rid}", json={"starred": True})).status_code == 401
            assert (await client.delete(f"/api/replays/{rid}")).status_code == 401

            client.headers["X-Access-Code"] = "secret"
            res = await client.get("/api/replays")
            assert res.status_code == 200
            assert res.json() == {"items": [], "total": 0, "storage_enabled": False}
            assert (await client.get(f"/api/replays/{rid}")).status_code == 503
            assert (await client.patch(f"/api/replays/{rid}", json={"starred": True})).status_code == 503
            assert (await client.delete(f"/api/replays/{rid}")).status_code == 503

    asyncio.run(run())


def test_analyze_caching_and_replays_crud_end_to_end(tmp_path):
    cfg = Settings(access_code="secret", storage_backend="local", storage_dir=str(tmp_path))
    download = AsyncMock(side_effect=lambda *a: sample("paipu"))
    review = AsyncMock(side_effect=lambda *a: sample("review"))
    coach = AsyncMock(side_effect=lambda *a: (_summary("4p_south", 1, 35000), "# 初次报告"))
    server = app.create_app(cfg, services=(download, review, coach))
    rid = storage.make_replay_id(MATCH_A, 0)

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            # 1) Cold run: calls download, review, coach and persists result.
            res1 = await client.post("/api/analyze", json={"url": LINK_A, "actor": -1})
            done1 = [d for k, d in _parse_sse(res1.text) if k == "done"][0]
            assert done1["replay_id"] == rid and done1["cached"] is False
            assert (download.await_count, review.await_count, coach.await_count) == (1, 1, 1)

            # 2) Explicit actor hits pre-download cache: 0 external calls.
            res2 = await client.post("/api/analyze", json={"url": LINK_A_BARE, "actor": 0})
            frames2 = _parse_sse(res2.text)
            done2 = [d for k, d in frames2 if k == "done"][0]
            raw2 = "".join(d["chunk"] for k, d in frames2 if k == "review")
            assert done2["cached"] is True and done2["coach_markdown"] == "# 初次报告"
            assert json.loads(raw2) == sample("review")
            assert (download.await_count, review.await_count, coach.await_count) == (1, 1, 1)

            # 3) Auto actor with same _a... URL hits pre-download cache via source_log_ids.
            res3 = await client.post("/api/analyze", json={"url": LINK_A, "actor": -1})
            done3 = [d for k, d in _parse_sse(res3.text) if k == "done"][0]
            assert done3["cached"] is True and done3["replay_id"] == rid
            assert (download.await_count, review.await_count, coach.await_count) == (1, 1, 1)

            # 4) Auto actor with bare URL calls download to resolve seat, skips review & coach.
            res4 = await client.post("/api/analyze", json={"url": LINK_A_BARE, "actor": -1})
            done4 = [d for k, d in _parse_sse(res4.text) if k == "done"][0]
            assert done4["cached"] is True
            assert (download.await_count, review.await_count, coach.await_count) == (2, 1, 1)

            # CRUD checks: list -> detail -> patch -> filter -> force refresh -> delete.
            listed = (await client.get("/api/replays")).json()
            assert listed["storage_enabled"] is True and listed["total"] == 1
            assert listed["items"][0]["replay_id"] == rid

            detail = (await client.get(f"/api/replays/{rid}")).json()
            assert detail["coach_markdown"] == "# 初次报告"
            assert "review" not in detail and "paipu" not in detail

            full = (await client.get(f"/api/replays/{rid}?include_review=true&include_paipu=true")).json()
            assert full["review"] == sample("review") and full["paipu"] == sample("paipu")

            assert (await client.patch(f"/api/replays/{rid}", json={"tags": ["a"] * 11})).status_code == 400
            assert (await client.patch(f"/api/replays/{rid}", json={"starred": 1})).status_code == 400
            assert (await client.get("/api/replays/not-valid")).status_code == 400
            assert (await client.get("/api/replays?game_mode=3p")).status_code == 400

            patched = (await client.patch(
                f"/api/replays/{rid}", json={"starred": True, "tags": ["攻防", "攻防", "东场"]}
            )).json()
            assert patched["starred"] is True and patched["tags"] == ["攻防", "东场"]

            # 5) force=True bypasses cache, recomputes, and keeps tags/starred.
            coach.side_effect = lambda *a: (_summary("4p_south", 1, 35000), "# 重算报告")
            res5 = await client.post("/api/analyze", json={"url": LINK_A, "actor": 0, "force": True})
            done5 = [d for k, d in _parse_sse(res5.text) if k == "done"][0]
            assert done5["cached"] is False and done5["coach_markdown"] == "# 重算报告"
            assert (download.await_count, review.await_count, coach.await_count) == (3, 2, 2)

            filtered = (await client.get("/api/replays?starred=true&tag=攻防&game_mode=4p_south")).json()
            assert filtered["total"] == 1 and filtered["items"][0]["replay_id"] == rid
            after = (await client.get(f"/api/replays/{rid}")).json()
            assert after["coach_markdown"] == "# 重算报告" and after["starred"] is True

            assert (await client.delete(f"/api/replays/{rid}")).status_code == 200
            assert (await client.get(f"/api/replays/{rid}")).status_code == 404
            assert (await client.delete(f"/api/replays/{rid}")).status_code == 404

    asyncio.run(run())


def test_storage_fail_open_on_analyze(caplog):
    class _BrokenStorage(storage.ReplayStorage):
        enabled = True

        async def get_meta(self, replay_id):
            raise RuntimeError("sensitive-secret-detail")

        async def save_replay(self, **kwargs):
            raise OSError("sensitive-bucket-detail")

    cfg = Settings(access_code="secret")
    download = AsyncMock(return_value=sample("paipu"))
    review = AsyncMock(return_value=sample("review"))
    coach = AsyncMock(return_value=(_summary("4p_south", 1, 25000), "# OK"))
    server = app.create_app(cfg, services=(download, review, coach), storage=_BrokenStorage())

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "secret"},
        ) as client:
            res = await client.post("/api/analyze", json={"url": LINK_A, "actor": 0})
            done = [d for k, d in _parse_sse(res.text) if k == "done"][0]
            assert done["coach_markdown"] == "# OK" and done["cached"] is False
            assert (await client.get("/api/replays")).status_code == 503

    asyncio.run(run())
    assert "STORAGE_READ exception=RuntimeError" in caplog.text
    assert "STORAGE_WRITE exception=OSError" in caplog.text
    assert "sensitive-" not in caplog.text
