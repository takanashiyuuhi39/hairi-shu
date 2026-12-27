"""Exercise the real Bash control flow. All external cloud and download calls are stubs."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[1]
BASH = shutil.which("bash")
if os.name == "nt" and shutil.which("git"):
    shell = Path(shutil.which("git")).parents[1] / "usr/bin/sh.exe"
    BASH = str(shell) if shell.exists() else BASH
pytestmark = pytest.mark.skipif(not BASH, reason="Bash required")

MOCK = r"""
set -euo pipefail
python3() { python "$@"; }
curl() {
  echo "download $*" >> "$LOG"
  : > "${@: -1}"
}
sha256sum() {
  local checksum
  IFS= read -r checksum
  [[ $checksum =~ ^[a-f0-9]{64} ]] && [[ $SCENARIO != corrupt ]]
}
gcloud() {
  echo "$*" >> "$LOG"
  [[ $* == *--project="$EXPECTED_PROJECT"* ]] || return 80
  if [[ $SCENARIO == fresh || $SCENARIO == corrupt ]] && [[ $* == *" list "* ]]; then
    return 0
  fi
  case "$*" in
    "iam service-accounts list"*) echo 'mjai-runtime@demo-123.iam.gserviceaccount.com';;
    "artifacts repositories list"*) echo 'projects/demo-123/locations/asia-northeast1/repositories/mjai';;
    "builds get-default-service-account"*) echo '123@cloudbuild.gserviceaccount.com';;
    "storage buckets list"*) echo 'demo-123-mjai-models';;
    "storage buckets describe"*) echo enforced;;
    "storage objects list"*) echo mortal.pth; if [[ $SCENARIO != partial ]]; then echo grp.pth; echo riichi-4p-2613.safetensors; echo riichi-3p-2613.safetensors; fi;;
    "secrets list"*) printf 'projects/123/secrets/%s\n' MJS_ACCOUNT MJS_PASSWORD LLM_API_KEY ACCESS_CODE;;
    "secrets versions list"*)
      [[ $SCENARIO != missing || $4 != LLM_API_KEY ]] || return 0
      case "$4" in
        MJS_ACCOUNT) echo projects/123/secrets/MJS_ACCOUNT/versions/12 ;;
        *) echo projects/123/secrets/"$4"/versions/1 ;;
      esac ;;
    "secrets versions add"*)
      local input
      input=$(cat)
      [[ $input == "sensitive-$4!" ]] || return 81
      echo "projects/123/secrets/$4/versions/7";;
    "run services list"*) if [[ $ENTRY == deploy ]]; then echo mahjong-coach; fi;;
    "run services describe"*"--format=json"*)
      echo '{"spec":{"template":{"spec":{"volumes":[{"name":"weights","csi":{"driver":"gcsfuse.run.googleapis.com","readOnly":true,"volumeAttributes":{"bucketName":"demo-123-mjai-models"}}}],"containers":[{"volumeMounts":[{"name":"weights","mountPath":"/models"}]}]}}}}';;
    "run services describe"*) echo 'https://demo.run.app';;
    "builds submit"*) if [[ $SCENARIO == fail ]]; then return 42; fi;;
  esac
}
source "deploy/cloud_shell_${ENTRY}.sh"
"""


@pytest.mark.parametrize("scenario", ["fresh", "repeat", "partial", "corrupt", "fail"])
def test_cloud_shell(scenario, tmp_path):
    keys = ["MJS_ACCOUNT", "MJS_PASSWORD", "LLM_API_KEY", "ACCESS_CODE"]
    env = dict(os.environ, SCENARIO=scenario, ENTRY="deploy", EXPECTED_PROJECT="demo-123", BUILD_REGION="global", LOG=(tmp_path / "commands").as_posix(),
               PROJECT_ID="demo-123", LLM_BASE_URL="https://model.example/v1", LLM_MODEL="demo")
    env.pop("REGION", None)
    env["PATH"] = os.pathsep.join([str(Path(BASH).parent), str(Path(sys.executable).parent), env["PATH"]])
    for key in keys:
        env[key] = f"sensitive-{key}!"
    interactive = ""
    if scenario == "fresh":
        env["LLM_MODEL"] = ""
        interactive = "".join(env.pop(k) + "\n" for k in ["PROJECT_ID", "LLM_BASE_URL", "LLM_MODEL", *keys])
    result = subprocess.run([BASH, "-c", MOCK], cwd=ROOT, env=env, input=interactive.encode(),
                            capture_output=True, timeout=30)
    output = (result.stdout + result.stderr).decode("utf-8")
    assert (tmp_path / "commands").exists(), output
    log = (tmp_path / "commands").read_text("utf-8")
    assert "sensitive-" not in log + output
    if scenario in ("corrupt", "fail"):
        assert result.returncode != 0 and "run deploy" not in log
        if scenario == "corrupt":
            assert "storage cp" not in log and "builds submit" not in log
        else:
            assert result.returncode == 42 and "builds submit" in log
        return
    assert result.returncode == 0, output
    assert "LLM_MODEL=" + ("gemini-3.5-flash-lite" if scenario == "fresh" else "demo") in log
    expected = {"fresh": 4, "partial": 3, "repeat": 0}[scenario]
    assert log.count("download ") == log.count("storage cp ") == expected
    assert log.count("secrets create ") == (4 if scenario == "fresh" else 0)
    assert ("storage buckets create " in log) == (scenario == "fresh")
    assert ("--add-volume=" in log) == (scenario == "fresh")
    assert log.count("secrets versions add ") == 4
    assert "--region=global" in log and "--timeout=30m" in log and "--machine-type" not in log
    assert log.index("builds submit") < log.index("run deploy")
    for key in keys:
        assert f"{key}={key}:7" in log
    for option in ("--cpu-throttling", "--min-instances=0", "--max-instances=1", "--cpu=2",
                   "--memory=4Gi", "--timeout=300s", "--region=asia-northeast1"):
        assert option in log
    assert "https://demo.run.app" in output


@pytest.mark.parametrize("scenario", ["resume", "override", "missing", "fail"])
def test_resume(scenario, tmp_path):
    project = "demo-123" if scenario == "override" else "demo-project"
    env = dict(os.environ, SCENARIO=scenario, ENTRY="resume", EXPECTED_PROJECT=project,
               PROJECT_ID=project, LOG=(tmp_path / "commands").as_posix())
    env["PATH"] = os.pathsep.join([str(Path(BASH).parent), str(Path(sys.executable).parent), env["PATH"]])
    keys = ["MJS_ACCOUNT", "MJS_PASSWORD", "LLM_API_KEY", "ACCESS_CODE"]
    for k in [*keys, "REGION", "BUILD_REGION", "LLM_BASE_URL", "LLM_MODEL"]:
        env.pop(k, None)
    if scenario == "override":
        env.update(REGION="us-east1", BUILD_REGION="us-central1",
                   LLM_BASE_URL="https://model.example/v1", LLM_MODEL="demo")
    result = subprocess.run([BASH, "-c", MOCK], cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=30)
    output = (result.stdout + result.stderr).decode("utf-8")
    commands = (tmp_path / "commands").read_text("utf-8").splitlines()
    assert all(c.startswith(("secrets versions list ", "run services ", "builds submit ", "run deploy "))
               for c in commands), commands
    if scenario == "missing":
        assert result.returncode != 0 and "LLM_API_KEY" in output
        assert all(c.startswith("secrets versions list ") for c in commands)
        return
    for key, cmd in zip(keys, commands[:4], strict=True):
        assert cmd.startswith(f"secrets versions list {key} ")
        assert "--filter=state=ENABLED --sort-by=~createTime --limit=1 --format=value(name)" in cmd
    build = next(c for c in commands if c.startswith("builds submit "))
    assert "--region=" + env.get("BUILD_REGION", "global") in build
    assert "--timeout=30m" in build and "--machine-type" not in build
    if scenario == "fail":
        assert result.returncode == 42 and commands[-1] == build
        return
    assert result.returncode == 0, output
    region = env.get("REGION", "asia-northeast1")
    deploy = next(c for c in commands if c.startswith("run deploy mahjong-coach "))
    for option in (f"--region={region}", f"{region}-docker.pkg.dev/{project}/mjai/coach:",
                   f"mjai-runtime@{project}.iam.gserviceaccount.com", f"bucket={project}-mjai-models",
                   "--cpu-throttling", "--min-instances=0", "--max-instances=1", "--cpu=2",
                   "--memory=4Gi", "--timeout=300s", "--no-allow-unauthenticated",
                   "LLM_BASE_URL=" + env.get("LLM_BASE_URL", "https://generativelanguage.googleapis.com/v1beta/openai/"),
                   "LLM_MODEL=" + env.get("LLM_MODEL", "gemini-3.5-flash-lite")):
        assert option in deploy
    for key in keys:
        assert f"{key}={key}:" + ("12" if key == "MJS_ACCOUNT" else "1") in deploy
    assert "https://demo.run.app" in output and "gcloud run services proxy" in output


def test_resume_requires_project_id(tmp_path):
    env = dict(os.environ, SCENARIO="resume", ENTRY="resume", EXPECTED_PROJECT="demo-project",
               LOG=(tmp_path / "commands").as_posix())
    env["PATH"] = os.pathsep.join([str(Path(BASH).parent), str(Path(sys.executable).parent), env["PATH"]])
    for k in ("MJS_ACCOUNT", "MJS_PASSWORD", "LLM_API_KEY", "ACCESS_CODE",
              "PROJECT_ID", "REGION", "BUILD_REGION", "LLM_BASE_URL", "LLM_MODEL"):
        env.pop(k, None)
    result = subprocess.run([BASH, "-c", MOCK], cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=30)
    output = (result.stdout + result.stderr).decode("utf-8")
    assert result.returncode != 0
    assert "PROJECT_ID" in output
    assert not (tmp_path / "commands").exists()
