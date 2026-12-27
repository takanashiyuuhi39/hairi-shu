#!/usr/bin/env bash
set -euo pipefail
set +x
unset MJS_ACCOUNT MJS_PASSWORD LLM_API_KEY ACCESS_CODE
PROJECT_ID=${PROJECT_ID:?Please set PROJECT_ID to your GCP project ID before running}
REGION=${REGION:-asia-northeast1}
LLM_BASE_URL=${LLM_BASE_URL:-https://generativelanguage.googleapis.com/v1beta/openai/}
LLM_MODEL=${LLM_MODEL:-gemini-3.5-flash-lite}
# Share the exact image, mount, environment and IAM settings with a fresh deploy.
source "$(dirname -- "${BASH_SOURCE[0]}")/cloud_shell_deploy.sh" --resume </dev/null
