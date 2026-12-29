import asyncio
import base64
import logging
import subprocess
from pathlib import Path
from unittest.mock import AsyncMock

import httpx

import app
import llm_coach
from config import AnalysisError, Settings
from deploy.pack_cloud_run import DEPLOY_FILES
from storage import LocalStorage

ROOT = Path(__file__).resolve().parent.parent

VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
VALID_WEBP_BYTES = b"RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00"


def _data_url(mime: str, raw: bytes) -> str:
    return f"data:image/{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def test_phase14_vision_timeout_validation():
    cfg = Settings(vision_timeout=18.5)
    assert cfg.vision_timeout == 18.5
    try:
        Settings(vision_timeout=0)
        raise AssertionError("expected ValueError for vision_timeout=0")
    except ValueError:
        pass


def test_phase14_sanitize_vision_result_aliases_and_warnings():
    raw = """```json
    {
      "closed": ["1m", "2m", "3m", "0p", "4p", "6p", "6s", "7s", "8s", "东", "bad_tile"],
      "melds": [{"type": "pon", "tiles": ["白", "5z", "haku"]}, {"type": "ankan", "tiles": ["9m", "9m", "9m"]}],
      "win_tile": "东",
      "confidence": "HIGH",
      "warnings": ["反光较强请复核"]
    }
    ```"""
    out = llm_coach.sanitize_vision_result(raw)
    assert out["closed"] == ["1m", "2m", "3m", "5pr", "4p", "6p", "6s", "7s", "8s", "E"]
    assert out["melds"] == [
        {"type": "pon", "tiles": ["P", "P", "P"]},
        {"type": "ankan", "tiles": ["9m", "9m", "9m", "9m"]},
    ]
    assert out["win_tile"] == "E"
    assert out["confidence"] == "high"
    assert any("bad_tile" not in w and "无法识别" in w for w in out["warnings"])
    assert any("不等效于 14 张" in w for w in out["warnings"])

    # Auto-split rightmost tile when 14 contiguous closed tiles have no win_tile
    contiguous = {
        "closed": ["1m", "2m", "3m", "4p", "5pr", "6p", "2s", "3s", "4s", "7s", "8s", "9s", "E", "E"],
        "melds": [],
        "win_tile": None,
        "confidence": "medium",
        "warnings": [],
    }
    out2 = llm_coach.sanitize_vision_result(contiguous)
    assert len(out2["closed"]) == 13
    assert out2["win_tile"] == "E"
    assert any("和牌张" in w for w in out2["warnings"])

    # Over-4-copy warning without raising
    dup = {
        "closed": ["1m", "1m", "1m", "1m", "1m", "2m", "3m", "4m", "5mr", "5mr", "6m", "7m", "8m"],
        "melds": [],
        "win_tile": "9m",
    }
    out3 = llm_coach.sanitize_vision_result(dup)
    assert any("超过 4 张" in w for w in out3["warnings"])


def test_phase14_vision_endpoint_auth_magic_size_quota_rollback_and_rate_limit(tmp_path, caplog):
    store = LocalStorage(tmp_path / "store")
    invite = asyncio.run(store.create_invite(label="tester", daily_review_limit=2, daily_llm_limit=3))
    invite_token = invite["token"]

    vision_mock = AsyncMock(return_value={
        "closed": ["2p", "3p", "4p", "6p", "7p", "8p", "5pr", "5p", "9p", "9p"],
        "melds": [{"type": "pon", "tiles": ["P", "P", "P"]}],
        "win_tile": "5p",
        "confidence": "high",
        "warnings": [],
    })
    cfg = Settings(access_code="owner_secret", storage_backend="local", storage_dir=str(tmp_path / "store"))
    server = app.create_app(
        cfg,
        services=(AsyncMock(), AsyncMock(), AsyncMock(), AsyncMock(), vision_mock),
        storage=store,
    )

    async def run():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server),
            base_url="http://test",
        ) as client:
            # 1) Unauthenticated -> 401
            r = await client.post("/api/vision/recognize-hand", json={"image": _data_url("jpeg", VALID_JPEG_BYTES)})
            assert r.status_code == 401

            # 2) Bad format / mismatched magic bytes -> 400
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("jpeg", VALID_PNG_BYTES)},
            )
            assert r.status_code == 400

            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"},
            )
            assert r.status_code == 400

            # 3) > 2 MiB image -> 413
            oversized = VALID_JPEG_BYTES + (b"\x00" * (2 * 1024 * 1024))
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("jpeg", oversized)},
            )
            assert r.status_code == 413

            # 4) Valid JPEG consumes 1 llm quota
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("jpeg", VALID_JPEG_BYTES)},
            )
            assert r.status_code == 200
            data = r.json()
            assert data["win_tile"] == "5p"
            assert data["quota"]["llm_used"] == 1
            assert data["quota"]["llm_remaining"] == 2

            # 5) Timeout -> 504 and quota refunded!
            vision_mock.side_effect = AnalysisError("LLM_TIMEOUT", "timeout")
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("png", VALID_PNG_BYTES)},
            )
            assert r.status_code == 504
            q = await store.get_daily_quota(invite["uid"])
            assert q["llm_used"] == 1

            # 6) Parse failure -> 422 and quota refunded!
            vision_mock.side_effect = AnalysisError("VISION_PARSE", "bad json")
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("webp", VALID_WEBP_BYTES)},
            )
            assert r.status_code == 422
            q = await store.get_daily_quota(invite["uid"])
            assert q["llm_used"] == 1

            # 7) 7th request within 60s hits per-UID sliding window 429 BEFORE quota check
            # (So far 6 hits consumed: 400, 400, 413, 200, 504, 422)
            vision_mock.side_effect = None
            r = await client.post(
                "/api/vision/recognize-hand",
                headers={"X-Access-Code": invite_token},
                json={"image": _data_url("jpeg", VALID_JPEG_BYTES)},
            )
            assert r.status_code == 429
            assert "Retry-After" in r.headers
            q = await store.get_daily_quota(invite["uid"])
            assert q["llm_used"] == 1

    with caplog.at_level(logging.INFO):
        asyncio.run(run())
    # Ensure no base64 payload leaked into logs
    sample_b64 = base64.b64encode(VALID_JPEG_BYTES).decode("ascii")
    assert sample_b64 not in caplog.text


def test_phase14_5tab_allowlists_and_protected_files():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    css = (ROOT / "static/app_shell.css").read_text("utf-8")

    nav = html.split('<nav class="app-nav"', 1)[1].split('</nav>', 1)[0]
    expected = ['navTrainer', 'navProfile', 'navHome', 'navReview', 'navCard']
    assert [part.split('"', 1)[0] for part in nav.split('id="')[1:]] == expected
    assert 'data-route="guide"' in html and 'id="sideDrawer"' in html
    assert 'id="homeView" class="wrap home-shell">' in html
    assert 'id="labScoreView" class="wrap lab-score-shell" hidden' in html
    assert "/static/index.css?v=31" in html
    assert "/static/index.js?v=31" in html

    assert "const CACHE_NAME = 'mjai-shell-v31';" in sw
    assert "/static/home_view.js" in sw
    assert "/static/photo_score_view.js" in sw
    assert "/static/tiles_png/tiles_sprite.png?v=26" in sw
    assert "/static/app_shell.css?v=31" in html
    assert "repeat(5,minmax(0,1fr))" in css
    assert "env(safe-area-inset-bottom" in css and "padding-bottom:var(--clearance)" in css

    assert "static/home_view.js" in DEPLOY_FILES
    assert "static/photo_score_view.js" in DEPLOY_FILES
    assert len(DEPLOY_FILES) == 119
    for family in ("display", "round", "maru"):
        font = f"static/fonts/{family}.woff2"
        license_file = f"static/fonts/{family}.LICENSE"
        assert f"/{font}" in sw and f"fonts/{family}.woff2" in css
        assert (ROOT / font).read_bytes().startswith(b"wOF2")
        assert "SIL OPEN FONT LICENSE" in (ROOT / license_file).read_text("utf-8").upper()
        for path in (font, license_file):
            assert path in DEPLOY_FILES
            for name in (".gcloudignore", ".dockerignore"):
                assert f"!{path}" in (ROOT / name).read_text("utf-8").splitlines()
    for asset in ("app_shell.js", "app_shell.css", "about_view.js"):
        assert f"static/{asset}" in DEPLOY_FILES
        assert f"/static/{asset}" in sw
        for name in (".gcloudignore", ".dockerignore"):
            assert f"!static/{asset}" in (ROOT / name).read_text("utf-8").splitlines()

    for name in (".gcloudignore", ".dockerignore"):
        lines = {ln.strip() for ln in (ROOT / name).read_text("utf-8").splitlines()}
        assert "!static/home_view.js" in lines
        assert "!static/photo_score_view.js" in lines

    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()}
    for protected in ("Dockerfile", "storage.py"):
        assert protected not in changed, f"Protected file modified: {protected}"
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Protected .sh modified: {path}"
