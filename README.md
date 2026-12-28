# 牌理集（Hairi Shu）

移动端优先的立直麻将 / 雀魂离线伴侣 PWA，提供免登录纯前端牌效与算点练习、国服公开战绩画像、四/三麻双引擎离线牌谱复盘，以及试验性线下拍照算点工具。

**在线体验**：[https://hairi.yuuhi39.me](https://hairi.yuuhi39.me)（练习、资料、公开战绩与手动算点免登录直接可用；AI 复盘与拍照识牌需内测通行码或自行部署）

**GitHub**：[takanashiyuuhi39/hairi-shu](https://github.com/takanashiyuuhi39/hairi-shu)

> **v1.0.0** · 5-Tab 架构（首页 / 练习 / 战绩 / 复盘 / 资料）+ 试验性 · Lab

---

## 项目定位与合规边界

- **纯离线复盘与练习工具**：仅用于对局结束后的牌谱复盘、牌效/听牌/算点训练与个人数据查阅。
- **绝不介入实时对局**：不做网页注入、实时对局监听、客户端修改或人机代打。
- **绝不托管玩家凭据**：不收集、不存储、不代理用户个人的雀魂账号、密码或 Token。
- **隐私与密钥安全**：云端复盘、战绩刷新与 AI 教练等服务端能力均支持访问通行码与环境变量配置，密钥不进入仓库与前端代码。

---

## 核心功能一览

### 1. 首页（Home）
- 紧凑 Bento 2×2 快捷入口，一键直达练习、战绩、复盘、资料四大核心模块。
- 展示错题本待复习数量、最近一次复盘快捷续看，以及「试验性 · Lab」独立功能卡片。

### 2. 练习中心（免登录 · 纯前端离线可用）
- **原创 100 题何切题库**（`static/heqie_bank.js`，MIT）：覆盖孤张与搭子取舍、复合形与多面听、一向听好形率等专题，支持按难度/主题筛选与进张解析。
- **清一色听牌练习**：纯前端实时校验多面听口与漏选/错选反馈。
- **雀魂非切上点数速算**：按雀魂标准非切上满贯规则训练番符速算。
- **10 题挑战模式**：计时与得分统计，适合移动端碎片时间练习。
- **SM-2 间隔重复错题本**：结合本地错题收藏与遗忘曲线排程，支持一键重做。

### 3. 战绩中心（Profile）
- **国服 8 位好友 ID 全段位查询**：读取雀魂官方公开只读统计接口，支持四麻与三麻段位画像查看。
- **校准玉之间均值的五维雷达图**：基于公开基准线对比进攻、防守、效率等核心维度。
- **金 / 玉 / 王座公开牌谱一键复盘**：对接雀魂牌谱屋（amae-koromo）公开记录，直达复盘页发起分析。
- **本地复盘汇总**：汇总本机已保存的复盘结果（四麻均分包含四南 Mortal 与四东 Mikiri 复盘）。

### 4. 牌谱复盘（Review）
- **双引擎离线复盘**：
  - **四麻半庄（4p_south）**：Mortal 引擎（`Equim-chan/Mortal` + `mjai-reviewer`），同时支持跳转 Killer Mortal GUI 原始可视化。
  - **四麻东风（4p_east）& 三麻（3p_east / 3p_south）**：Mikiri v2613 引擎（`nanomena/mikiri`）。
- **竖屏 MAKA 风格逐巡牌桌**：移动端单手浏览四家/三家牌河、副露、宝牌指示牌、ΔQ 评级与候选动作对比。
- **独立全屏横屏回放与牌山弹窗**：还原完整对局时间轴、各巡手牌与剩余牌山视图。
- **诚实数据翻译型 AI 教练**：基于引擎输出的 Q 值、ΔQ、排名、向听数等客观指标，调用兼容 OpenAI Chat Completions 接口的大模型生成中文解析（严格区分“指标翻译”与“模型内部归因”）。
- **单巡无剧透发群复制**：一键复制脱敏、无后续剧透的单巡局面摘要，方便社群讨论与请教。

### 5. 资料专区（Guide）
- **交互式点数计算器**：支持子/亲、自摸/荣和、立直/副露、本场与宝牌自由组合计算。
- **标准点数速查表**：常用番符与满贯以上得点一目了然。
- **算符口诀 & 新手避坑**：适合从入门到进阶的系统复习。
- **术语速搜 & 进阶导航**：检索常用立直麻将术语与高质量开源学习资源。

### 6. 试验性 · Lab：线下拍照算点
- 支持手机拍照或从相册选择实牌图片，调用多模态视觉接口自动识别手牌、副露与和牌张。
- 内置 **牌面点改容错** 编辑器，可手动修正误识别牌面、补充宝牌/场风/自风/立直等和牌条件。
- **纯前端实时算番符点数**：支持 **线下切上满贯** 与 **雀魂非切上**、**四麻 / 三麻** 规则切换。
- 试验性功能，识别结果请务必核对牌面后再用于结算或学习。

---

## 界面预览

| 首页 | 练习中心 | 牌谱复盘 | 线下拍照算点（Lab） |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/home.png" width="200" alt="首页"> | <img src="docs/screenshots/trainer.png" width="200" alt="练习中心"> | <img src="docs/screenshots/review.png" width="200" alt="牌谱复盘"> | <img src="docs/screenshots/lab-score.png" width="200" alt="线下拍照算点"> |

> 以上截图基于内置离线演示服务 `tests.mock_app:app` 在 `390×844` 移动端视口生成。

---

## 本地开发与自托管快速上手

### 环境要求
- **Python 3.11+**（运行后端与测试）
- **Node.js 22+**（运行前端单元测试与内置 tensoul 转换脚本）
- 可选：Docker / Google Cloud Run（用于完整云端双引擎复盘部署）

### 1. 安装依赖并启动离线演示（零配置体验前端）

```bash
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn tests.mock_app:app --host 127.0.0.1 --port 8080
```

打开 <http://127.0.0.1:8080>：
- **免登录直接可用**：首页、练习中心（何切/清一色/点数速算/10 题挑战/错题本）、资料专区（交互式点数计算器/速查表/口诀/避坑/术语）。
- **演示复盘通行码**：`demo`，可配合演示链接体验完整的 SSE 复盘流程、教练报告与逐巡牌桌（不访问真实雀魂或大模型）。

### 2. 配置真实服务与 `.env.example`

复制 `.env.example` 为 `.env`（操作系统环境变量优先）：

```bash
cp .env.example .env
```

按需配置下列环境变量（**请勿将 `.env` 或任何密钥提交至 Git**）：

| 功能模块 | 是否需要后端配置 | 关键环境变量 / 外部依赖 |
| --- | --- | --- |
| 首页 / 练习中心 / 资料专区 | **不需要（纯前端离线可用）** | 无 |
| 访客访问控制与管理后台 | 可选 | `ACCESS_CODE`（留空则免通行码）、`ADMIN_TOKEN` |
| 雀魂牌谱拉取（内置 `tensoul`） | 需要 | `TENSOUL_URL`、`MJS_BASE`；二选一：`MJS_ACCOUNT` + `MJS_PASSWORD`，或 `ACCESS_TOKEN`（仅供服务端拉取公开/分享牌谱，不托管访客账号） |
| 四麻半庄复盘（Mortal） | 需要外部二进制与权重 | `MJAI_REVIEWER_BIN`、`MORTAL_EXE`、`MORTAL_CONFIG_PATH`、`MORTAL_MODEL_PATH`、`MORTAL_CONCURRENCY` |
| 四麻东风 / 三麻复盘（Mikiri v2613） | 需要外部二进制与权重 | `MIKIRI_CLI_BIN`、`MIKIRI_4P_MODEL_PATH`、`MIKIRI_3P_MODEL_PATH`、`MIKIRI_BOT`（`A`/`B`/`C`/`H`） |
| AI 教练解析 & 拍照识牌（Lab） | 需要 | `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`（推荐 `gemini-3.5-flash-lite` 等兼容 OpenAI Chat Completions 的接口）、`LLM_TIMEOUT`、`VISION_TIMEOUT` |
| 持久化存储（可选） | 默认关闭（仅浏览器本地） | `STORAGE_BACKEND`（`none` / `local` / `gcp`）、`STORAGE_LOCAL_DIR` 或 Firestore / GCS 相关变量 |

启动完整服务（单 worker 以保证并发信号量生效）：

```bash
python app.py
# 默认监听 0.0.0.0:8080（可通过 PORT 环境变量调整）
```

> **提示**：本仓库**不分发** Mortal / Mikiri 的模型权重或推理二进制文件，请按各自协议自行获取并配置绝对路径。

### 3. 部署到 Google Cloud Run

项目内置一键打包脚本（`deploy/pack_cloud_run.py`）与 Cloud Shell 部署/续跑脚本（`deploy/cloud_shell_deploy.sh`、`deploy/cloud_shell_resume.sh`）。详细步骤、资源配置、权限与计费说明请参阅 [DEPLOY_CLOUD_RUN.md](DEPLOY_CLOUD_RUN.md)。

### 4. 运行测试

```bash
# Node.js 纯前端引擎与逻辑测试
node --test tests/*.test.mjs

# Python 离线单元测试
pytest -q
```

---

## 开源致谢、数据来源与许可证说明

本项目基于 Apache License 2.0 协议发布（见 [LICENSE](LICENSE)），第三方组件版权与协议边界明细见 [NOTICE](NOTICE)。

| 组件 / 数据来源 | 协议 / 许可 | 说明 |
| --- | --- | --- |
| [hidacow/mjai-reviewer-ui](https://github.com/hidacow/mjai-reviewer-ui) | Apache-2.0 | 本项目演进的上游 Web UI 基础 |
| [Equim-chan/Mortal](https://github.com/Equim-chan/Mortal) & [mjai-reviewer](https://github.com/Equim-chan/mjai-reviewer) | AGPL-3.0-or-later | 四麻半庄离线复盘引擎与封装工具（权重与二进制需自行获取） |
| [nanomena/mikiri](https://github.com/nanomena/mikiri) | MIT（代码）+ Miai Model License 1.0（权重） | 四麻东风与三麻 v2613 推理引擎（权重与二进制需自行获取） |
| [Equim-chan/tensoul](https://github.com/Equim-chan/tensoul) | 见上游仓库 | 雀魂分享牌谱链接转 Tenhou6 格式 |
| [killerducky/killer_mortal_gui](https://github.com/killerducky/killer_mortal_gui) | 见上游仓库 | 四麻 Mortal 可选原始可视化牌谱 UI（构建时拉取至 `ui/`，不随本仓库分发） |
| [shinkuan/Akagi](https://github.com/shinkuan/Akagi) | 见上游仓库 | 牌理与相关协议生态参考致谢 |
| [FluffyStuff/riichi-mahjong-tiles](https://github.com/FluffyStuff/riichi-mahjong-tiles) | CC BY 4.0（`static/tiles/LICENSE` 附本地 MIT 声明） | `static/tiles/` 麻将牌面 SVG 素材 |
| [amae-koromo（雀魂牌谱屋）](https://amae-koromo.sapk.ch/) | 公开只读参考 | 金/玉/王座公开牌谱列表与玉之间均值参考 |
| [marked](https://github.com/markedjs/marked) | MIT | Markdown 渲染（`static/vendor/`） |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Apache-2.0 / MPL-2.0 | HTML 安全净化（`static/vendor/`） |
| [i18next](https://github.com/i18next/i18next) | MIT | 前端国际化库（`static/vendor/`） |
| `static/heqie_bank.js` | MIT | 本项目原创 100 道何切题库（由 `scripts/build_heqie_bank.mjs` 确定性生成） |

---

## 免责声明

1. **AI 辅助解读说明**：本项目中的「问 AI 教练」及复盘总结由通用大语言模型基于复盘引擎的客观数据（Q 值、ΔQ、动作排名、向听数等）进行翻译与归纳，**并非神经网络内部真实归因**，仅供参考学习，请结合牌理独立判断。
2. **试验性功能提示**：「线下拍照算点」依赖多模态视觉识别，受光线、反光、牌背/牌面遮挡等影响可能产生误识别，请务必人工核对后使用。
3. **非官方声明**：本项目为独立的立直麻将开源学习与复盘工具，与**雀魂（Mahjong Soul / Catfood Studio / YoStar）**官方无任何隶属、合作、背书或授权关系。
