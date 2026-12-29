import asyncio
from pathlib import Path
from unittest.mock import AsyncMock

import httpx

import app
from config import Settings
from deploy.pack_cloud_run import DEPLOY_FILES

ROOT = Path(__file__).resolve().parent.parent


def test_phase7_nav_assets_and_allowlists():
    html = (ROOT / "index.html").read_text("utf-8")
    nav = html.split('<nav class="app-nav"', 1)[1].split('</nav>', 1)[0]
    expected = ['navTrainer', 'navProfile', 'navHome', 'navReview', 'navCard']
    assert [part.split('"', 1)[0] for part in nav.split('id="')[1:]] == expected
    assert 'data-route="guide"' in html and 'id="sideDrawer"' in html
    assert 'id="guideView"' in html
    assert 'id="guideRoot"' in html
    assert 'data-icon="book"' in html
    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html

    sw = (ROOT / "static/sw.js").read_text("utf-8")
    assert "mjai-shell-v31" in sw
    assert "/static/guide_data.js" in sw
    assert "/static/guide_view.js" in sw

    for name in (".gcloudignore", ".dockerignore"):
        lines = {ln.strip() for ln in (ROOT / name).read_text("utf-8").splitlines()}
        assert "!static/guide_data.js" in lines
        assert "!static/guide_view.js" in lines

    assert "static/guide_data.js" in DEPLOY_FILES
    assert "static/guide_view.js" in DEPLOY_FILES
    assert "static/admin_view.js" in DEPLOY_FILES
    assert len(DEPLOY_FILES) == 119

    guide_view = (ROOT / "static/guide_view.js").read_text("utf-8")
    for label in ("新手向", "进阶向", "点数速查", "入门与役种", "术语速搜"):
        assert label in guide_view

    dockerfile = (ROOT / "Dockerfile").read_text("utf-8")
    assert "-p libriichi --lib" in dockerfile

    for sh in sorted((ROOT / "deploy").glob("*.sh")):
        assert b"\r" not in sh.read_bytes()


def test_phase7_guide_static_files_served_with_no_cache():
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg, services=(AsyncMock(), AsyncMock(), AsyncMock()))

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server),
            base_url="http://test",
        ) as client:
            for path in ("/static/guide_data.js", "/static/guide_view.js"):
                res = await client.get(path)
                assert res.status_code == 200, path
                assert res.headers.get("cache-control") == "no-cache", (path, res.headers)

    asyncio.run(run())
