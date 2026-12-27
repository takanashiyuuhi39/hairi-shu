# 牌理集 · Hairi Shu

使用 Google Cloud Shell 的 Bash 执行下列命令，工作目录为包含 Dockerfile 的项目根目录。也可在装有 gcloud 的 Linux 环境操作。无需在 Windows 编译 Rust 或安装 Docker。首次创建资源需要已启用计费的 Google Cloud 项目及相应管理权限。构建、存储和运行均可能产生费用。

在 Cloud Shell 上传 `mahjong-cloud-run.zip` 到主目录后，解压到新建的目录，保留隐藏的构建过滤文件。

```bash
workdir=$(mktemp -d "$HOME/mahjong-cloud-run.XXXXXX")
unzip -q "$HOME/mahjong-cloud-run.zip" -d "$workdir" && cd "$workdir"
test -f Dockerfile && test -f .gcloudignore && test -f .dockerignore && echo "部署目录就绪"
```

## 从第 5 步续跑

前四步已完成时，在新解压的目录传入目标项目 ID 执行 `PROJECT_ID=<YOUR_GCP_PROJECT_ID> bash deploy/cloud_shell_resume.sh`。脚本不再内置默认项目 ID，默认区域为 `asia-northeast1`，默认使用 `https://generativelanguage.googleapis.com/v1beta/openai/` 和 `gemini-3.5-flash-lite`。可通过 `REGION`、`LLM_BASE_URL`、`LLM_MODEL` 覆盖。切换项目时需先准备对应资源和权限。

续跑不修改模型桶、密钥版本或资源授权。它要求部署者具有列出密钥版本的权限，按创建时间选取每个密钥最新的 ENABLED 版本，绑定具体编号，缺失时在构建前停止。部署成功后按输出的代理命令预览私有服务。

首次部署和续跑都默认使用 Cloud Build 的 `global` 区域、默认机型和 30 分钟超时。用 `BUILD_REGION` 更改构建区域，镜像仓库和服务区域仍由 `REGION` 控制。Mortal 只构建库目标，镜像构建时检查 Python 能否导入扩展。

## 一键部署（推荐）

确认项目已开通计费，当前账号可以启用 API、管理本项目资源和 IAM、提交构建、使用运行账号及部署 Cloud Run。默认构建账号还需要读取构建源文件和写入构建日志的权限。确认下方社区模型许可适合你的用途，再在上述目录运行：

```bash
bash deploy/cloud_shell_deploy.sh
```

按提示填写 PROJECT_ID、REGION（回车默认 asia-northeast1）、LLM_BASE_URL（HTTPS 接口根地址，通常以 /v1 结尾）和 LLM_MODEL（回车默认 gemini-3.5-flash-lite）。MJS_ACCOUNT、MJS_PASSWORD、LLM_API_KEY、ACCESS_CODE 均隐藏输入。所有字段也可从同名环境变量读取。不要把密码或令牌直接写入命令历史。脚本不读取 .env，不需要本地权重。

脚本使用国服账号密码，自动启用 API、创建或复用 mjai-runtime 账号、mjai 仓库和项目专用私有桶，授予构建账号仓库写入权限，校验并上传缺失的模型。已存在的同名模型保持原样。请确保项目中四个同名 Secret 属于本服务，每次运行都会新增版本，并将新版本号绑定到此次部署。已配置的 ACCESS_TOKEN 密钥绑定会被移除。

运行结束会输出服务 URL 和代理命令。默认保留 IAM 限制，普通浏览器直接访问可能收到 403。运行输出中的代理命令后，使用 Cloud Shell 的“网页预览”打开端口 8080，再输入内测码。开放公网访问请参阅第 5 节。脚本报错时立即退出，已创建的资源和密钥版本不会回滚，排除错误后可以重跑。

一键部署成功后直接进行第 5 节验收。第 1 至 4 节是配置参考和手动部署流程，无需重复执行。

## 1. 提前准备

- 从你有权使用的训练产物或模型提供方取得匹配的四麻 **mortal.pth**、**grp.pth**。前者应包含 `config`、`mortal`、`current_dqn` 及 `tag` 或 `timestamp`，后者应包含 `model`。当前 [Mortal 复盘入口](https://github.com/Equim-chan/Mortal/blob/0cff2b52982be5b1163aa9a62fb01f03ce91e0d2/mortal/mortal.py) 会同时读取两份文件。核对提供方校验值。默认 GRP 为 64 隐层、2 层，参数不同时按权重修改 deploy/config.toml 后构建。不要下载来源不明的权重。
- 国服推荐使用专用账号的 MJS_ACCOUNT 和 MJS_PASSWORD。也可只提供 ACCESS_TOKEN。容器启动时检查凭据是否完整，两种方式不能混填。雀魂凭据仅传给 tensoul，避免传给 FastAPI 和模型进程。
- 准备兼容 OpenAI Chat Completions 的 LLM_BASE_URL、LLM_MODEL、API Key 和随机 ASCII 内测码。接口根地址通常以 /v1 结尾。模型服务会收到摘要和重点决策。
- 权重放到运行命令的机器的 `$HOME/mjai-models/`；在 Cloud Shell 使用时需先上传到该目录。真实凭据在终端隐式输入，切勿写入镜像或提交 Git。

### 国服单独验证（Windows PowerShell）

本地需要 Git、Node.js 22+、npm 和 Python 3.11+。脚本使用项目 .venv 并自动安装 UnityPy 解析公开版本数据。无需 Docker、模型、LLM 或 FastAPI。在项目根目录执行以下命令。

```powershell
.\deploy\test-cn.ps1 -UsePassword
```

脚本在临时目录检出固定版本、安装锁定依赖，提示输入国服分享链接。-UsePassword 优先读取当前进程中的 MJS_ACCOUNT 和 MJS_PASSWORD，缺少时分别提示输入。省略 -UsePassword 则使用 ACCESS_TOKEN 或提示输入。脚本不会自动加载 .env，密码和令牌输入均隐藏。预期输出形如 `OK: rounds=8, rule=玉の間南喰赤`。LOGIN_FAILED 表示登录 RPC 失败，检查凭证类型、过期状态和区服。DISCONNECTED 或 TIMEOUT 需检查网络、版本资源及网关；1203 表示牌谱不存在。

| 变量 | 国服配置 |
| --- | --- |
| MJS_BASE | `https://game.maj-soul.com/1`，保留 /1，测试脚本自动设置 |
| MJS_ACCOUNT | 密码模式必填，国服登录账号（邮箱） |
| MJS_PASSWORD | 密码模式必填，账号密码，由 SDK 在本地处理 |
| ACCESS_TOKEN | 令牌模式必填，密码模式留空 |
| MJS_GATEWAY | 通常留空。读取国服配置的 gateways 列表，保留各自端口并使用 /gateway。显式指定国服 wss 地址时仅使用指定网关。 |
| MJS_LOGIN_TYPE | 默认 10，可显式指定 0，未证实国服邮箱账号对应的值。 |
| MJS_OAUTH_CHECK | 可设为 1，在 oauth2Login 前调用同类型 oauth2Check。默认关闭。 |
| MJS_DEBUG | 本地验证脚本自动启用脱敏日志，服务端默认关闭。 |

国服仅用旧版 version.json 查找协议及线路。程序版本取自官方网页，资源版本取自 Unity 元数据。HTTP 101 后应看到 Route.response 的 result 为 1、Route.heartbeat 成功，随后才进行登录。151 常见于客户端版本或路由握手不兼容。若仍失败，请保留这些脱敏日志和 WebGL version、RPC 错误码，不要发送凭证。

默认沿用 [tensoul 登录类型](https://github.com/Equim-chan/tensoul/blob/f840fae039b52e7af8afa436fd1a2808eb20bc80/config.example.js)。协议字段未给出 type 和账号类型的映射，不能从 UUID 判断。明确指定类型的测试命令为 `.\deploy\test-cn.ps1 -LoginType 0 -OAuthCheck`。只有在知道凭证类型时才指定，脚本不会轮试。

账号密码模式使用 login，令牌模式使用 oauth2Login。国服账号密码已通过本地登录验证。502 显示为「天外有天」，未收录的房间显示为 `Mode 数字`。标准四人半庄（南喰赤）按规则放行，包括符合规则的友人场和新房间。三麻、四东、古役和已识别的特殊玩法会被拦截。外部转换服务如果只提供场次名称，后端只能根据已提供的字段判断。请勿分享密码、令牌、完整牌谱链接或账号。

### 社区四麻权重（可选来源）

[上游 Mortal 说明](https://github.com/Equim-chan/Mortal#readme)与[社区模型卡](https://huggingface.co/jjeyxb/mia-mortal-style)请先阅读。下面使用同一版本中的四麻基线和 GRP，不是作者线上服务的官方权重。确认使用许可后可在 Cloud Shell 中执行。校验失败不要上传。

```bash
(
  set -eu
  mkdir -p "$HOME/mjai-models"
  cd "$HOME/mjai-models"
  base=https://huggingface.co/jjeyxb/mia-mortal-style/resolve/ab7351d6a55b1c7d399189b6d662c99ea058cc1f
  curl -fL --retry 2 "$base/mortal_298k.pth" -o mortal.pth
  curl -fL --retry 2 "$base/grp.pth" -o grp.pth
  sha256sum -c <<'CHECKSUMS'
bfb3a6c072aa0bfd4171a9cdc77cb6c02ae42cde920843f9e5784394f23447d8  mortal.pth
26fd95a9e13d356d2e152edc64174c408a999e276837c7d75b7f3c5fa75549ab  grp.pth
CHECKSUMS
)
```

## 2. 创建资源并挂载权重

以下为首次部署。重复部署可沿用仓库、存储桶和服务账号。

```bash
PROJECT="替换为项目ID"
REGION=asia-northeast1
SERVICE=mahjong-coach
BUCKET="${PROJECT}-mjai-models"
SA="mjai-runtime@${PROJECT}.iam.gserviceaccount.com"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/mjai/coach:$(date -u +%Y%m%d%H%M%S)"
MJS_BASE=https://game.maj-soul.com/1
LLM_BASE_URL=https://api.example.com/v1
LLM_MODEL=替换为模型名称

gcloud config set project "$PROJECT"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com
gcloud artifacts repositories create mjai --repository-format=docker --location="$REGION"
gcloud iam service-accounts create mjai-runtime
gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
gcloud storage cp "$HOME/mjai-models/mortal.pth" "$HOME/mjai-models/grp.pth" "gs://$BUCKET/"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectViewer
```

使用专用私有桶。运行账号只有该桶对象读取权。模型在 /models 只读挂载，更新时建议换新桶并部署新修订，避免两个模型版本混用。

## 3. 保存凭据

```bash
# 在同一个 Bash 会话中执行本节和部署命令。使用令牌时改为 auth_keys=(ACCESS_TOKEN)
auth_keys=(MJS_ACCOUNT MJS_PASSWORD)
bindings=()
for key in "${auth_keys[@]}" LLM_API_KEY ACCESS_CODE; do
  IFS= read -rsp "输入 $key: " value
  echo
  if [ -z "$value" ]; then echo "不能为空，请重新执行"; break; fi
  printf '%s' "$value" | gcloud secrets create "$key" --replication-policy=automatic --data-file=-
  unset value
  gcloud secrets add-iam-policy-binding "$key" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor
  bindings+=("$key=$key:1")
done
secret_bindings=$(IFS=,; echo "${bindings[*]}")
```

示例绑定首次创建的版本 1。若切换现有服务的登录方式，同一次 deploy 需加 `--remove-secrets=ACCESS_TOKEN` 或 `--remove-secrets=MJS_ACCOUNT,MJS_PASSWORD` 移除旧方式的绑定。轮换时使用 `gcloud secrets versions add` 并在下一次部署中更新版本号。不要覆盖同项目中其他服务的同名密钥。

## 4. 构建并部署

```bash
# 先检查上传清单，确认无 .env、权重、.git、ui/、tests/ 或 node_modules。
gcloud meta list-files-for-upload
gcloud builds submit . --ignore-file=.gcloudignore --tag="$IMAGE" --region="${BUILD_REGION:-global}" --timeout=30m

gcloud run deploy "$SERVICE" \
  --image="$IMAGE" --region="$REGION" --service-account="$SA" \
  --execution-environment=gen2 --port=8080 --cpu=2 --memory=4Gi \
  --min-instances=0 --max-instances=1 --concurrency=2 --timeout=300s \
  --cpu-throttling --no-allow-unauthenticated \
  --add-volume="name=weights,type=cloud-storage,bucket=$BUCKET,readonly=true" \
  --add-volume-mount="volume=weights,mount-path=/models" \
  --set-env-vars="MJS_BASE=$MJS_BASE,LLM_BASE_URL=$LLM_BASE_URL,LLM_MODEL=$LLM_MODEL,MORTAL_CONCURRENCY=1" \
  --update-secrets="${secret_bindings:?请先设置凭据绑定}"
```

确认构建成功后再执行 deploy。若构建账号没有推送权限，先用 `gcloud builds get-default-service-account --region="${BUILD_REGION:-global}"` 确认身份，再仅对 mjai 仓库授予该账号 roles/artifactregistry.writer。部署者需对运行账号有 iam.serviceAccounts.actAs 权限。重新部署同名卷时沿用已有卷配置即可。

镜像使用 Linux amd64、Python 3.11、CPU PyTorch、Rust 原生库和 Node.js。构建中安装 GUI 至 /app/ui。tini 启动监督进程，仅等本机 127.0.0.1:2563 的 /ready 就绪（最多 15 秒）再启动单 worker FastAPI。外部仅访问 PORT。任一常驻服务退出时容器停止。部署区域需能直连对应区服。

首次部署采用 4 GiB、单次仅一个 Mortal 进程。压测后可提高到 2。应用总时限 270 秒。使用[按请求计费](https://docs.cloud.google.com/run/docs/configuring/billing-settings)，最小实例数 0。免费额度受用量等条件限制，构建、存储、网络和模型 API 仍可能产生费用。仅在 /convert 请求期间使用雀魂连接，并发请求共享一次登录，最后一个请求结束即关闭。断线、登出或超时重新建连一次，每次最多 22 秒（本地诊断模式 40 秒）。明确的登录拒绝和牌谱不存在不重复请求。

## 5. 首次验收与内测开放

```bash
gcloud run services logs read "$SERVICE" --region="$REGION" --limit=40
gcloud run services proxy "$SERVICE" --region="$REGION" --port=8080
```

用本地浏览器打开 http://127.0.0.1:8080（Cloud Shell 可使用网页预览），输入内测码，用真实四南牌谱验证三阶段进度、报告、原始牌桌和历史记录。启动失败先检查挂载权限、两份权重文件名及必填变量。启动检查不验证登录或权重内容。牌谱拉取失败请先单独验证国服连接。

默认保留 Cloud Run IAM。仅在明确允许公网访问且内测码已验证后，才执行下面的可选命令。开放后任何人均可访问首页并触发冷启动，分析接口仍要求内测码。

```bash
gcloud run services add-iam-policy-binding "$SERVICE" --region="$REGION" --member=allUsers --role=roles/run.invoker
```

参考 [Cloud Storage 挂载](https://docs.cloud.google.com/run/docs/configuring/services/cloud-storage-volume-mounts)、[Secret Manager 注入](https://docs.cloud.google.com/run/docs/configuring/services/secrets)、[Cloud Build 构建参数](https://docs.cloud.google.com/sdk/gcloud/reference/builds/submit)。
