"""Phase 10 tests: v18 cache sync, SM-2 packaging, offline script exclusion, zero backend changes."""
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


def test_phase10_cache_packaging_and_static_serving():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    gcloud = (ROOT / ".gcloudignore").read_text("utf-8")
    docker = (ROOT / ".dockerignore").read_text("utf-8")

    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html
    assert "const CACHE_NAME = 'mjai-shell-v31';" in sw
    assert "'/static/sm2.js'" in sw
    assert "!static/sm2.js" in gcloud
    assert "!static/sm2.js" in docker
    assert "static/sm2.js" in DEPLOY_FILES
    assert len(DEPLOY_FILES) == 119
    assert all(not p.startswith("scripts/") for p in DEPLOY_FILES)

    cfg = Settings(access_code="owner-secret", storage_backend="none")
    app = app_mod.create_app(cfg, storage=NullStorage())

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.get("/static/sm2.js")
            assert res.status_code == 200
            assert res.headers.get("cache-control") == "no-cache"
            assert "scheduleSm2" in res.text

    asyncio.run(run())


def test_phase10_zero_backend_and_protected_file_changes():
    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {line.strip().replace("\\", "/") for line in proc.stdout.splitlines() if line.strip()}
    for path in PROTECTED_PATHS:
        assert path not in changed, f"Protected file must not be modified in Phase 10: {path}"
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Shell script modified: {path}"


def test_phase10_frontend_guardrails_wired():
    heqie_view = (ROOT / "static/heqie_view.js").read_text("utf-8")
    css = (ROOT / "static/index.css").read_text("utf-8")

    # Guardrail #1: curated grading uses bestDiscards + focus label
    assert "isCuratedAnswerOptimal" in heqie_view
    assert "FOCUS_LABELS" in heqie_view
    # Guardrail #2: 10-question challenge deduplication + report copy
    assert "seenKeys" in heqie_view
    assert "10 题挑战" in heqie_view
    assert "复制纯文本战报" in heqie_view
    # Guardrail #3: SM-2 wrong answer moves to queue tail
    assert "moveItemToQueueTail" in heqie_view
    assert "pendingTailShift" in heqie_view
    assert "今日待复习" in heqie_view
    assert "提前巩固全部错题" in heqie_view
    # Styles present
    assert ".challenge-summary" in css
    assert ".sm2-status-bar" in css
    assert ".curated-progress-bar" in css
