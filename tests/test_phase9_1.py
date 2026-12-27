"""Phase 9.1 tests: built-in visual beta invite admin drawer (100% pure frontend)."""
import asyncio
from pathlib import Path
import subprocess

import httpx

import app as app_mod
from config import Settings
from deploy.pack_cloud_run import DEPLOY_FILES
from storage import NullStorage

ROOT = Path(__file__).resolve().parent.parent
PROTECTED_PATHS = (
    "app.py",
    "config.py",
    "storage.py",
    "llm_coach.py",
    "paipu_service.py",
    "profile_service.py",
    "reviewer.py",
    "mikiri_reviewer.py",
    "Dockerfile",
)


def test_phase9_1_cache_packaging_and_static_serving():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    gcloud = (ROOT / ".gcloudignore").read_text("utf-8")
    docker = (ROOT / ".dockerignore").read_text("utf-8")

    assert "/static/index.css?v=27" in html
    assert "/static/index.js?v=27" in html
    assert 'id="adminBtn" hidden' in html
    assert "const CACHE_NAME = 'mjai-shell-v27';" in sw
    assert "'/static/admin_view.js'" in sw
    assert "!static/admin_view.js" in gcloud
    assert "!static/admin_view.js" in docker
    assert "static/admin_view.js" in DEPLOY_FILES
    assert len(DEPLOY_FILES) == 104

    cfg = Settings(access_code="owner-secret", storage_backend="none")
    app = app_mod.create_app(cfg, storage=NullStorage())

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.get("/static/admin_view.js")
            assert res.status_code == 200
            assert res.headers.get("cache-control") == "no-cache"
            assert "createAdminView" in res.text

    asyncio.run(run())


def test_phase9_1_owner_gating_and_session_storage_security():
    index_js = (ROOT / "static/index.js").read_text("utf-8")
    admin_js = (ROOT / "static/admin_view.js").read_text("utf-8")
    css = (ROOT / "static/index.css").read_text("utf-8")

    assert "import { createAdminView } from './admin_view.js';" in index_js
    assert "adminBtn.hidden = !(authed && authUser?.is_owner);" in index_js
    assert "adminView.reset();" in index_js
    assert "if (isAuthed() && authUser?.is_owner) adminView.open();" in index_js

    # Strictly sessionStorage only — never localStorage.
    assert "sessionStorage" in admin_js
    assert "localStorage" not in admin_js
    assert "X-Admin-Token" in admin_js
    assert "/api/admin/invites" in admin_js
    assert "res.status === 503" in admin_js
    assert "res.status === 401" in admin_js
    assert "锁定并清除密钥" in admin_js
    assert "/?invite=" in admin_js
    assert "复制邀请链接" in admin_js
    assert "复制纯通行码" in admin_js
    assert "仅此一次展示" in admin_js
    assert "Asia/Shanghai" in admin_js
    assert "confirm-dialog" in admin_js
    assert "method: 'PATCH'" in admin_js
    assert "method: 'POST'" in admin_js
    assert "method: 'GET'" in admin_js

    assert ".admin-drawer" in css
    assert ".admin-kpi-grid" in css
    assert ".admin-issued-card" in css
    assert ".admin-inline-edit" in css


def test_phase9_1_zero_backend_and_protected_file_changes():
    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {line.strip().replace("\\", "/") for line in proc.stdout.splitlines() if line.strip()}
    for path in PROTECTED_PATHS:
        assert path not in changed, f"Protected file must not be modified in Phase 9.1: {path}"
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Shell script modified: {path}"
