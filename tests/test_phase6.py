import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx

import app
from config import Settings

ROOT = Path(__file__).resolve().parent.parent


def test_phase6_cache_control_headers_and_static_assets():
    cfg = Settings(access_code="secret", storage_backend="none")
    server = app.create_app(cfg, services=(AsyncMock(), AsyncMock(), AsyncMock()))

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server),
            base_url="http://test",
        ) as client:
            for path in (
                "/",
                "/manifest.webmanifest",
                "/sw.js",
                "/static/sw.js",
                "/static/index.js",
                "/static/index.css",
            ):
                res = await client.get(path)
                assert res.status_code == 200, path
                assert res.headers.get("cache-control") == "no-cache", (path, res.headers)

            svg = await client.get("/static/tiles/Man1.svg")
            assert svg.status_code == 200
            cc = svg.headers.get("cache-control", "")
            assert "max-age=" in cc and "no-cache" not in cc

    asyncio.run(run())


def test_phase6_manifest_share_target_and_ux_wiring():
    manifest = json.loads((ROOT / "static/manifest.webmanifest").read_text("utf-8"))
    st = manifest.get("share_target")
    assert isinstance(st, dict)
    assert st.get("action") == "/"
    assert st.get("method") == "GET"
    assert st.get("params", {}).get("text") == "share_text"
    assert st.get("params", {}).get("url") == "share_url"

    index_js = (ROOT / "static/index.js").read_text("utf-8")
    assert "controllerchange" in index_js
    assert "swReloading" in index_js
    assert "consumeShareTarget" in index_js
    assert "checkClipboardForPaipu" in index_js
    assert "clipboard-read" in (ROOT / "static/clipboard_guard.js").read_text("utf-8")

    heqie_js = (ROOT / "static/heqie_view.js").read_text("utf-8")
    assert "mjai_mistake_remind" in heqie_js
    assert "pill-soft-count" in heqie_js
    assert "daily-remind-btn" in heqie_js

    profile_js = (ROOT / "static/profile_view.js").read_text("utf-8")
    assert "formatCooldownDuration" in profile_js
    assert "12 小时缓存保护" not in profile_js

    assert Settings().friend_profile_cooldown_sec == 3600
