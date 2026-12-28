"""Phase 11B tests: v20 cache, 101-file packaging, 4-dir table/replay/open-hands/remaining wiring, zero backend changes."""
from pathlib import Path
import subprocess

from deploy.pack_cloud_run import DEPLOY_FILES

ROOT = Path(__file__).resolve().parent.parent


def test_phase11b_cache_packaging_and_wiring():
    html = (ROOT / "index.html").read_text("utf-8")
    sw = (ROOT / "static/sw.js").read_text("utf-8")
    turn_js = (ROOT / "static/turn_view.js").read_text("utf-8")
    index_js = (ROOT / "static/index.js").read_text("utf-8")
    css = (ROOT / "static/index.css").read_text("utf-8")
    gcloud = (ROOT / ".gcloudignore").read_text("utf-8")
    docker = (ROOT / ".dockerignore").read_text("utf-8")

    assert "/static/index.css?v=29" in html
    assert "/static/index.js?v=29" in html
    assert "const CACHE_NAME = 'mjai-shell-v29';" in sw
    assert "'/static/replay_timeline.js'" in sw
    assert "static/replay_timeline.js" in DEPLOY_FILES
    assert "!static/replay_timeline.js" in gcloud
    assert "!static/replay_timeline.js" in docker
    assert len(DEPLOY_FILES) == 110

    # Phase 12: isolated fullscreen landscape replay + wall view + playback cleanup
    assert "buildRoundTimeline" in turn_js
    assert "buildWallView" in turn_js
    assert "横屏逐打回放" in turn_js
    assert "显示手牌" in turn_js
    assert "牌山" in turn_js
    assert "stopPlayback" in turn_js
    assert "turnView.pause?.()" in index_js
    assert "ls-replay-overlay" in css
    assert "ls-replay-wall-grid" in css
    assert "prefers-reduced-motion" in css


def test_phase11b_zero_backend_and_protected_file_changes():
    proc = subprocess.run(
        ["git", "diff", "--name-only", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    changed = {ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()}
    for protected in ("app.py", "storage.py", "llm_coach.py", "Dockerfile"):
        assert protected not in changed, f"Protected file must not be modified in Phase 11B: {protected}"
    for path in changed:
        assert not (path.startswith("deploy/") and path.endswith(".sh")), f"Protected .sh modified: {path}"
