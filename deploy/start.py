"""Wait for the local HTTP adapter only. Login belongs to /convert requests."""
import http.client
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import tomllib


def service_envs(env):
    account = bool(env.get("MJS_ACCOUNT"))
    password = bool(env.get("MJS_PASSWORD"))
    if account != password or account == bool(env.get("ACCESS_TOKEN")):
        raise SystemExit("Set either MJS_ACCOUNT + MJS_PASSWORD or ACCESS_TOKEN")
    if account and env.get("MJS_BASE", "").rstrip("/") != "https://game.maj-soul.com/1":
        raise SystemExit("Password login requires the CN MJS_BASE")
    private = {"ACCESS_TOKEN", "MJS_ACCOUNT", "MJS_PASSWORD", "MJS_BASE", "MJS_GATEWAY",
               "MJS_LOGIN_TYPE", "MJS_OAUTH_CHECK", "MJS_DEBUG"}
    node_env = {k: v for k, v in env.items() if k in private or k in ("PATH", "HOME")}
    api_env = {k: v for k, v in env.items() if k not in private}
    return node_env, api_env


def validate(env):
    required = ("MJS_BASE", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY")
    missing = [key for key in required if not env.get(key)]
    if missing:
        raise SystemExit("Missing configuration: " + ", ".join(missing))
    config = tomllib.loads(Path(env["MORTAL_CONFIG_PATH"]).read_text("utf-8"))
    for group in ("control", "grp"):
        path = Path(config[group]["state_file"])
        if not path.is_file() or not path.stat().st_size:
            raise SystemExit(f"Missing or empty model: {path}")
    if config["control"]["state_file"] != env["MORTAL_MODEL_PATH"]:
        raise SystemExit("Model path mismatch")


def ready():
    conn = http.client.HTTPConnection("127.0.0.1", 2563, timeout=1)
    try:
        conn.request("GET", "/ready")
        return conn.getresponse().status == 200
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def main():
    node_env, api_env = service_envs(os.environ)
    validate(os.environ)
    children = []
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        children.append(subprocess.Popen(["node", "/opt/tensoul/server.cjs"], env=node_env))
        deadline = time.monotonic() + 15
        while not stopping:
            if children[0].poll() is not None or time.monotonic() >= deadline:
                raise SystemExit("Local tensoul HTTP adapter failed to start")
            if ready():
                break
            time.sleep(0.25)
        if stopping:
            return
        children.append(subprocess.Popen([sys.executable, "/app/app.py"], env=api_env))
        while not stopping:
            if any(child.poll() is not None for child in children):
                raise SystemExit("A required service stopped; exiting container")
            time.sleep(0.25)
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
        deadline = time.monotonic() + 7
        for child in children:
            try:
                child.wait(timeout=max(0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    main()
