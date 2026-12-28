#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

# Keep secrets out of child environments, including when Cloud Shell exported them.
keys=(MJS_ACCOUNT MJS_PASSWORD LLM_API_KEY ACCESS_CODE)
export -n "${keys[@]}"
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
die() { printf '部署停止：%s\n' "$*" >&2; exit 1; }
resume=false
case ${1:-} in
  --resume) resume=true ;;
  "") ;;
  *) die '未知参数' ;;
esac
BUILD_REGION=${BUILD_REGION:-global}
tools=(gcloud python3)
if ! "$resume"; then tools+=(curl sha256sum mktemp grep); fi
for tool in "${tools[@]}"; do
  command -v "$tool" >/dev/null || die "缺少 $tool，请使用 Google Cloud Shell。"
done
for file in Dockerfile .gcloudignore .dockerignore deploy/webgl_version.py; do
  [[ -s $file ]] || die "缺少 $file，请完整解压部署包。"
done

if ! "$resume"; then
  for key in PROJECT_ID REGION LLM_BASE_URL LLM_MODEL "${keys[@]}"; do
    if [[ -z ${!key:-} ]]; then
      case "$key" in
        REGION)
          if [[ -t 0 ]]; then
            IFS= read -r -p 'REGION [asia-northeast1]: ' REGION
          fi
          REGION=${REGION:-asia-northeast1} ;;
        LLM_MODEL)
          # Preserve the model line before any piped credentials.
          if [[ -t 0 || -z ${MJS_ACCOUNT:-} || -z ${MJS_PASSWORD:-} || -z ${LLM_API_KEY:-} || -z ${ACCESS_CODE:-} ]]; then
            IFS= read -r -p 'LLM_MODEL [gemini-3.5-flash-lite]: ' LLM_MODEL
          fi
          LLM_MODEL=${LLM_MODEL:-gemini-3.5-flash-lite} ;;
        PROJECT_ID|LLM_BASE_URL)
          IFS= read -r -p "$key: " "$key" || die "未提供 $key" ;;
        *)
          IFS= read -r -s -p "$key（隐藏输入）: " "$key" || die "未提供 $key"
          printf '\n' >&2 ;;
      esac
    fi
    [[ ${!key} =~ [^[:space:]] ]] || die "$key 不能为空"
  done
fi
[[ $PROJECT_ID =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die '请填写项目 ID，不是名称或项目编号。'
[[ $REGION =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || die 'REGION 格式错误。'
[[ $LLM_BASE_URL =~ ^https://[^[:space:],@?#]+$ ]] || die '请使用不含凭据和查询参数的 HTTPS 接口根地址。'
[[ $LLM_MODEL != *,* ]] || die 'LLM_MODEL 不能包含逗号。'
[[ $BUILD_REGION == global || $BUILD_REGION =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || die 'BUILD_REGION 格式错误。'
"$resume" || [[ $ACCESS_CODE =~ ^[!-~]+$ ]] || die '请使用不含空格的可打印 ASCII 内测码。'

service=mahjong-coach
repo=mjai
bucket="${PROJECT_ID}-mjai-models"
sa="mjai-runtime@$PROJECT_ID.iam.gserviceaccount.com"
image="$REGION-docker.pkg.dev/$PROJECT_ID/$repo/coach:$(date -u +%Y%m%d%H%M%S)-$$"
gc() { gcloud "$@" --project="$PROJECT_ID" --quiet; }

# List calls must succeed. A permission or network error is never "not found".
listed() {
  local line
  while IFS= read -r line; do
    [[ ${line##*/} == "$2" ]] && return 0
  done <<< "$1"
  return 1
}

bindings=()
if "$resume"; then
  # Only version metadata is needed. Never request secret payloads.
  for key in "${keys[@]}"; do
    version=$(gc secrets versions list "$key" --filter='state=ENABLED' \
      --sort-by='~createTime' --limit=1 --format='value(name)')
    version=${version##*/}
    [[ $version =~ ^[1-9][0-9]*$ ]] || die "$key 没有可用的 ENABLED 版本。"
    bindings+=("$key=$key:$version")
  done
else
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  echo "[1/6] 项目 $PROJECT_ID · $REGION · 启用 API"
  gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
    secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com

  echo '[2/6] 准备服务账号、镜像仓库和私有存储桶'
  accounts=$(gc iam service-accounts list --format='value(email)')
  if ! listed "$accounts" "$sa"; then
    gc iam service-accounts create mjai-runtime --display-name='Mahjong coach runtime'
  fi
  repos=$(gc artifacts repositories list --location="$REGION" --format='value(name)')
  if ! listed "$repos" "$repo"; then
    gc artifacts repositories create "$repo" --repository-format=docker --location="$REGION"
  fi
  builder=$(gc builds get-default-service-account --region="$BUILD_REGION")
  builder=${builder##*/}
  [[ $builder =~ ^[a-z0-9._-]+@[a-z0-9.-]+\.gserviceaccount\.com$ ]] || die '无法确定 Cloud Build 服务账号。'
  gc artifacts repositories add-iam-policy-binding "$repo" --location="$REGION" \
    --member="serviceAccount:$builder" --role=roles/artifactregistry.writer >/dev/null
  buckets=$(gc storage buckets list --format='value(name)')
  if ! listed "$buckets" "$bucket"; then
    gc storage buckets create "gs://$bucket" --location="$REGION" \
      --uniform-bucket-level-access --public-access-prevention
  else
    prevention=$(gc storage buckets describe "gs://$bucket" --raw --format='value(iamConfiguration.publicAccessPrevention)')
    [[ $prevention == enforced ]] || die "已有桶 $bucket 未显式禁止公开访问，请检查后再部署。"
  fi

  echo '[3/6] 检查模型，下载并校验缺失文件'
  base=https://huggingface.co/jjeyxb/mia-mortal-style/resolve/ab7351d6a55b1c7d399189b6d662c99ea058cc1f
  mikiri_base=https://github.com/nanomena/mikiri/releases/download/v2613
  objects=$(gc storage objects list "gs://$bucket" --format='value(name)')
  model() {
    local url=$1 name=$2 hash=$3
    if grep -Fxq -- "$name" <<< "$objects"; then
      echo "$name 已存在，跳过下载和上传。"
      return
    fi
    curl --fail --location --silent --show-error --retry 3 --proto '=https' \
      "$url" -o "$tmp/$name"
    (cd "$tmp" && printf '%s  %s\n' "$hash" "$name" | sha256sum -c -)
    gc storage cp "$tmp/$name" "gs://$bucket/$name" --if-generation-match=0
  }
  model "$base/mortal_298k.pth" mortal.pth bfb3a6c072aa0bfd4171a9cdc77cb6c02ae42cde920843f9e5784394f23447d8
  model "$base/grp.pth" grp.pth 26fd95a9e13d356d2e152edc64174c408a999e276837c7d75b7f3c5fa75549ab
  model "$mikiri_base/riichi-4p-2613.safetensors" riichi-4p-2613.safetensors 18fcb4e40aab77cb4d652614c27719f87ad446c97b5a6a218fa3cb1c30ef6a69
  model "$mikiri_base/riichi-3p-2613.safetensors" riichi-3p-2613.safetensors 9498ad58195c9462e030deff8ad5e37585a6f86a04d7cbb14a5610918aeef4fa
  gc storage buckets add-iam-policy-binding "gs://$bucket" --member="serviceAccount:$sa" \
    --role=roles/storage.objectViewer >/dev/null

  echo '[4/6] 写入 Secret Manager 并绑定本次创建的具体版本'
  existing=$(gc secrets list --format='value(name)')
  for key in "${keys[@]}"; do
    if ! listed "$existing" "$key"; then
      gc secrets create "$key" --replication-policy=automatic
    fi
    version=$(printf '%s' "${!key}" | gc secrets versions add "$key" --data-file=- --format='value(name)')
    unset "$key"
    version=${version##*/}
    [[ $version =~ ^[1-9][0-9]*$ ]] || die "未取得 $key 的版本号。"
    bindings+=("$key=$key:$version")
    gc secrets add-iam-policy-binding "$key" --member="serviceAccount:$sa" \
      --role=roles/secretmanager.secretAccessor >/dev/null
  done
fi
secret_refs=$(IFS=,; echo "${bindings[*]}")

# Reuse only a matching mount. Do not clear other volumes on an existing service.
mount=(--add-volume="name=weights,type=cloud-storage,bucket=$bucket,readonly=true"
       --add-volume-mount=volume=weights,mount-path=/models)
remove_old=()
services=$(gc run services list --region="$REGION" --format='value(metadata.name)')
if listed "$services" "$service"; then
  state=$(gc run services describe "$service" --region="$REGION" --format=json |
    python3 -c '
import json,sys
spec=json.load(sys.stdin)["spec"]["template"]["spec"]
vols={v["name"]:v for v in spec.get("volumes", [])}
mounts={m["mountPath"]:m["name"] for m in spec["containers"][0].get("volumeMounts", [])}
if "weights" in vols or "/models" in mounts:
    csi=vols.get(mounts.get("/models"),{}).get("csi",{})
    if (csi.get("driver") != "gcsfuse.run.googleapis.com" or not csi.get("readOnly")
            or csi.get("volumeAttributes",{}).get("bucketName") != sys.argv[1]):
        sys.exit("已有 /models 挂载与预期不符，请检查服务卷配置。")
    print("mounted")
if any(e.get("name") == "ACCESS_TOKEN" for e in spec["containers"][0].get("env", [])):
    print("token")
' "$bucket")
  if [[ $state == *mounted* ]]; then mount=(); fi
  if [[ $state == *token* ]]; then remove_old=(--remove-secrets=ACCESS_TOKEN); fi
fi

echo "[5/6] Cloud Build 构建 $image"
gc builds submit . --region="$BUILD_REGION" --ignore-file=.gcloudignore --tag="$image" \
  --timeout=30m

echo '[6/6] 部署到 Cloud Run'
gc run deploy "$service" --image="$image" --region="$REGION" --service-account="$sa" \
  --execution-environment=gen2 --port=8080 --cpu=2 --memory=4Gi \
  --min-instances=0 --max-instances=1 --concurrency=2 --timeout=300s \
  --cpu-throttling --no-allow-unauthenticated "${mount[@]}" \
  --update-env-vars="MJS_BASE=https://game.maj-soul.com/1,LLM_BASE_URL=$LLM_BASE_URL,LLM_MODEL=$LLM_MODEL,MORTAL_CONCURRENCY=1" \
  --update-secrets="$secret_refs" "${remove_old[@]}"

url=$(gc run services describe "$service" --region="$REGION" --format='value(status.url)')
[[ $url == https://* ]] || die '未获取到 Cloud Run 服务 URL。'
printf '服务保留 IAM 访问控制。Cloud Shell 预览命令：\ngcloud run services proxy %s --project=%s --region=%s --port=8080\n' \
  "$service" "$PROJECT_ID" "$REGION"
printf 'Cloud Run URL: %s\n' "$url"
