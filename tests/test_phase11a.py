"""Phase 11A tests: nickname/label isolation, PATCH /api/me, single-line topbar, compact trainer, clipboard guard, v19 packaging."""
import asyncio
import logging
from pathlib import Path
import subprocess
import pytest
import httpx

import app as app_mod
from config import Settings
from deploy.pack_cloud_run import DEPLOY_FILES
from storage import GcpStorage, LocalStorage, NullStorage, OWNER_UID, validate_nickname
from tests.test_phase9 import _FakeBucket, _FakeFirestore

ROOT = Path(__file__).resolve().parent.parent


def _client(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def test_validate_nickname_rules():
    assert validate_nickname(None) == ""
    assert validate_nickname("") == ""
    assert validate_nickname("   ") == ""
    assert validate_nickname("  小明  ") == "小明"
    assert validate_nickname("a" * 16) == "a" * 16
    with pytest.raises(ValueError):
        validate_nickname("a" * 17)
    with pytest.raises(ValueError):
        validate_nickname(123)
    for bad in ("abc\ndef", "abc\x00def", "abc\u200bdef", "abc\u202edef", "\ufeffhi"):
        with pytest.raises(ValueError):
            validate_nickname(bad)


def test_verify_hides_label_for_invite_and_keeps_owner(tmp_path):
    async def run():
        cfg = Settings(access_code="owner-secret", admin_token="adm-secret", storage_backend="local")
        store = LocalStorage(tmp_path)
        app = app_mod.create_app(cfg, storage=store)
        async with app.router.lifespan_context(app), _client(app) as c:
            created = (await c.post(
                "/api/admin/invites",
                headers={"X-Admin-Token": "adm-secret"},
                json={"label": "内部备注-张三"},
            )).json()
            token = created["token"]

            # Regular invite user must NOT see admin label.
            vr = await c.get("/api/verify", headers={"X-Access-Code": token})
            assert vr.status_code == 200
            body = vr.json()
            assert "label" not in body
            assert body["nickname"] == ""
            assert body["is_owner"] is False
            assert body["quota"]["unlimited"] is False

            # Owner keeps label == 管理员 and unlimited quota.
            ovr = await c.get("/api/verify", headers={"X-Access-Code": "owner-secret"})
            assert ovr.status_code == 200
            obody = ovr.json()
            assert obody["uid"] == OWNER_UID
            assert obody["label"] == "管理员"
            assert obody["is_owner"] is True
            assert obody["quota"]["unlimited"] is True

    asyncio.run(run())


def test_patch_me_nickname_lifecycle_and_boundaries(tmp_path, caplog):
    async def run():
        cfg = Settings(access_code="owner-secret", admin_token="adm-secret", storage_backend="local")
        store = LocalStorage(tmp_path)
        app = app_mod.create_app(cfg, storage=store)
        caplog.set_level(logging.INFO)
        async with app.router.lifespan_context(app), _client(app) as c:
            created = (await c.post(
                "/api/admin/invites",
                headers={"X-Admin-Token": "adm-secret"},
                json={"label": "内部备注-李四"},
            )).json()
            uid, token = created["uid"], created["token"]

            # Missing / invalid code -> 401
            assert (await c.patch("/api/me", json={"nickname": "雀圣"})).status_code == 401
            assert (await c.patch("/api/me", headers={"X-Access-Code": "bad"}, json={"nickname": "雀圣"})).status_code == 401

            # Owner -> 403
            r_owner = await c.patch("/api/me", headers={"X-Access-Code": "owner-secret"}, json={"nickname": "老板"})
            assert r_owner.status_code == 403

            # Invalid payloads -> 400
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={})).status_code == 400
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={"label": "hack"})).status_code == 400
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={"nickname": "x" * 17})).status_code == 400

            # Set nickname -> persisted & returned by /api/verify and /api/admin/invites
            r_set = await c.patch("/api/me", headers={"X-Access-Code": token}, json={"nickname": "  阿强  "})
            assert r_set.status_code == 200
            assert r_set.json() == {"ok": True, "uid": uid, "nickname": "阿强"}

            vr = (await c.get("/api/verify", headers={"X-Access-Code": token})).json()
            assert "label" not in vr
            assert vr["nickname"] == "阿强"

            # Admin sees both label and nickname; updating label preserves nickname.
            listed = (await c.get("/api/admin/invites", headers={"X-Admin-Token": "adm-secret"})).json()["items"]
            assert listed[0]["label"] == "内部备注-李四"
            assert listed[0]["nickname"] == "阿强"

            patched = await c.patch(
                f"/api/admin/invites/{uid}",
                headers={"X-Admin-Token": "adm-secret"},
                json={"label": "内部备注-李四V2"},
            )
            assert patched.status_code == 200
            assert patched.json()["label"] == "内部备注-李四V2"
            assert patched.json()["nickname"] == "阿强"

            # Admin can clear user nickname.
            cleared_by_admin = await c.patch(
                f"/api/admin/invites/{uid}",
                headers={"X-Admin-Token": "adm-secret"},
                json={"nickname": ""},
            )
            assert cleared_by_admin.status_code == 200
            assert cleared_by_admin.json()["nickname"] == ""

            # User can set and clear own nickname.
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={"nickname": "再起"})).json()["nickname"] == "再起"
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={"nickname": ""})).json()["nickname"] == ""
            assert (await c.get("/api/verify", headers={"X-Access-Code": token})).json()["nickname"] == ""

            # Disabled invite -> 401
            await c.patch(f"/api/admin/invites/{uid}", headers={"X-Admin-Token": "adm-secret"}, json={"enabled": False})
            assert (await c.patch("/api/me", headers={"X-Access-Code": token}, json={"nickname": "新"})).status_code == 401

        # Hygiene: neither token nor nickname plaintext appears in logs.
        joined = "\n".join(r.getMessage() for r in caplog.records)
        assert token not in joined
        assert "阿强" not in joined

    asyncio.run(run())


def test_gcp_storage_nickname_roundtrip():
    async def run():
        cfg = Settings(storage_backend="gcp", gcp_project="p", gcs_bucket="b")
        store = GcpStorage(cfg, firestore_client=_FakeFirestore(), bucket=_FakeBucket())
        created = await store.create_invite(label="云端测试")
        uid = created["uid"]
        assert created["nickname"] == ""

        res = await store.set_invite_nickname(uid, "云雀")
        assert res == {"uid": uid, "nickname": "云雀"}

        # Updating label preserves nickname
        upd = await store.update_invite(uid, label="云端测试2")
        assert upd["label"] == "云端测试2"
        assert upd["nickname"] == "云雀"

        # Clearing nickname works
        upd2 = await store.update_invite(uid, nickname="")
        assert upd2["nickname"] == ""

    asyncio.run(run())


def test_null_storage_set_nickname_returns_none():
    async def run():
        store = NullStorage()
        assert await store.set_invite_nickname("u_12345678", "abc") is None

    asyncio.run(run())


def test_phase11a_frontend_wiring_cache_and_packaging():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    index_js = (ROOT / "static/index.js").read_text("utf-8")
    guard_js = (ROOT / "static/clipboard_guard.js").read_text("utf-8")
    heqie_js = (ROOT / "static/heqie_view.js").read_text("utf-8")
    admin_js = (ROOT / "static/admin_view.js").read_text("utf-8")
    gcloud = (ROOT / ".gcloudignore").read_text("utf-8")
    docker = (ROOT / ".dockerignore").read_text("utf-8")

    # v19 cache & 100-file packaging
    assert "/static/index.css?v=27" in html
    assert "/static/index.js?v=27" in html
    assert "const CACHE_NAME = 'mjai-shell-v27';" in sw
    for asset in ("clipboard_guard.js", "trainer_filters.js"):
        assert f"'/static/{asset}'" in sw
        assert f"static/{asset}" in DEPLOY_FILES
        assert f"!static/{asset}" in gcloud
        assert f"!static/{asset}" in docker
    assert len(DEPLOY_FILES) == 104

    # Account dialog & no label display in index.js
    assert 'id="accountDialog"' in html
    assert 'id="nicknameForm"' in html
    assert 'id="adminBtn" hidden' in html
    assert "data.label" not in index_js
    assert "user.label" not in index_js
    assert "'/api/me'" in index_js
    assert "method: 'PATCH'" in index_js

    # Admin view displays nickname alongside label
    assert "item.nickname" in admin_js
    assert "admin-user-nickname" in admin_js

    # Clipboard guard: only 'granted' triggers silent readText
    assert "state === 'granted'" in guard_js or "=== 'granted'" in guard_js
    assert "silentReadClipboard" in index_js

    # Trainer compact control bar & default collapsed filter panel
    assert "FILTER_PANEL_DEFAULT_OPEN" in heqie_js
    assert "trainer-ctrl-bar" in heqie_js
    assert "trainer-filter-panel" in heqie_js
    assert "wrap.append(renderDailyBar(doc))" not in heqie_js


def test_phase11a_protected_files_untouched():
    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()}
    assert "Dockerfile" not in changed
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Protected .sh modified: {path}"
