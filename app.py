import asyncio
import base64
import binascii
import inspect
import json
import logging
import re
import secrets
import tempfile
import time
from collections import OrderedDict, deque
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from uuid import uuid4

import anyio
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

import paipu_service
import profile_service
import reviewer
import llm_coach
from config import AnalysisError, Settings
from storage import (
    INVITE_UID_RE,
    MAX_DAILY_LLM_LIMIT,
    MAX_DAILY_REVIEW_LIMIT,
    OWNER_UID,
    QuotaExceededError,
    VALID_GAME_MODES,
    VALID_GRADES,
    VALID_PROFILE_POOLS,
    _UNSET,
    create_storage,
    make_mistake_id,
    make_replay_id,
    make_turn_key,
    profile_id_for_pool,
    shanghai_date_and_reset,
    validate_invite_label,
    validate_nickname,
    validate_mistake_id,
    validate_patch,
    validate_quota_limit,
    validate_replay_id,
    validate_tags,
)

logger = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parent
TASK_ROOT = Path(tempfile.gettempdir()) / "mjai_tasks"
VISION_MAX_BODY_BYTES = 3_000_000
VISION_MAX_IMAGE_BYTES = 2 * 1024 * 1024
VISION_RATE_LIMIT_PER_MIN = 6
VISION_RATE_LRU_MAX = 256
_VISION_DATA_URL_RE = re.compile(
    r"^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$",
    re.IGNORECASE,
)


def _validate_vision_image_data_url(raw_image) -> str:
    if not isinstance(raw_image, str):
        raise HTTPException(400, "缺少有效的图片数据。")
    match = _VISION_DATA_URL_RE.match(raw_image.strip())
    if not match:
        raise HTTPException(400, "图片格式无效，仅支持 JPEG、PNG 或 WebP。")
    mime = match.group(1).lower()
    b64_payload = match.group(2)
    try:
        data = base64.b64decode(b64_payload, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "图片 Base64 编码无效。")
    if len(data) > VISION_MAX_IMAGE_BYTES:
        raise HTTPException(413, "图片体积超过 2 MB 上限，请压缩后重试。")
    if len(data) < 12:
        raise HTTPException(400, "图片格式无效或文件头损坏，仅支持 JPEG、PNG 或 WebP。")
    valid_magic = (
        (mime == "jpeg" and data.startswith(b"\xff\xd8\xff"))
        or (mime == "png" and data.startswith(b"\x89PNG\r\n\x1a\n"))
        or (mime == "webp" and data[:4] == b"RIFF" and data[8:12] == b"WEBP")
    )
    if not valid_magic:
        raise HTTPException(400, "图片格式无效或文件头损坏，仅支持 JPEG、PNG 或 WebP。")
    return f"data:image/{mime};base64,{base64.b64encode(data).decode('ascii')}"


class CachedStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            lower = path.lower()
            if lower.endswith((".js", ".css", ".webmanifest", ".html")):
                response.headers["Cache-Control"] = "no-cache"
            elif lower.startswith("tiles/") or lower.endswith((".svg", ".png")):
                response.headers["Cache-Control"] = "public, max-age=604800"
        return response


def event(name, payload):
    return f"event: {name}\ndata: {json.dumps(payload, ensure_ascii=False, allow_nan=False)}\n\n"


class EventStream(StreamingResponse):
    async def stream_response(self, send):
        try:
            await super().stream_response(send)
        finally:
            # A failed send can interrupt iteration while the generator is at yield.
            with anyio.CancelScope(shield=True):
                await self.body_iterator.aclose()


def _valid_cached_meta(meta):
    return (
        isinstance(meta, dict)
        and isinstance(meta.get("summary"), dict)
        and isinstance(meta.get("coach_markdown"), str)
        and type(meta.get("actor")) is int
        and 0 <= meta["actor"] < 4
        and isinstance(meta.get("replay_id"), str)
    )


def _owner_quota_dict() -> dict:
    date_key, reset_at, _ = shanghai_date_and_reset()
    return {
        "unlimited": True,
        "date": date_key,
        "timezone": "Asia/Shanghai",
        "reset_at": reset_at,
    }


def _quota_429_response(exc: QuotaExceededError) -> JSONResponse:
    return JSONResponse(
        {
            "detail": str(exc),
            "kind": exc.kind,
            "retry_after_sec": exc.retry_after_sec,
            "reset_at": exc.reset_at,
            "quota": exc.quota,
        },
        status_code=429,
        headers={"Retry-After": str(exc.retry_after_sec)},
    )


async def _try_load_cached(storage, replay_id, uid=OWNER_UID):
    try:
        meta = await (storage.get_meta(replay_id) if uid == OWNER_UID else storage.get_meta(replay_id, uid=uid))
        if not _valid_cached_meta(meta):
            return None
        report = await (storage.get_review(replay_id) if uid == OWNER_UID else storage.get_review(replay_id, uid=uid))
        if not isinstance(report, dict):
            return None
        return meta, report
    except Exception as exc:
        logger.warning("STORAGE_READ exception=%s", type(exc).__name__)
        return None


async def _try_find_cached_by_log(storage, match_id, log_id, uid=OWNER_UID):
    try:
        meta = await (
            storage.find_by_log_id(match_id, log_id)
            if uid == OWNER_UID
            else storage.find_by_log_id(match_id, log_id, uid=uid)
        )
        if not _valid_cached_meta(meta):
            return None
        rid = meta["replay_id"]
        report = await (storage.get_review(rid) if uid == OWNER_UID else storage.get_review(rid, uid=uid))
        if not isinstance(report, dict):
            return None
        return meta, report
    except Exception as exc:
        logger.warning("STORAGE_READ exception=%s", type(exc).__name__)
        return None


async def _emit_result(
    directory, url, actor, game_mode, replay_id, summary, markdown, report, cached, quota=None
):
    raw = await asyncio.to_thread(json.dumps, report, ensure_ascii=False, allow_nan=False)
    for offset in range(0, len(raw), 32768):
        yield event("review", {"chunk": raw[offset:offset + 32768]})
    payload = {
        "task_id": directory.name,
        "replay_id": replay_id,
        "paipu_url": url,
        "actor": actor,
        "game_mode": game_mode,
        "summary": summary,
        "coach_markdown": markdown,
        "gui_url": "/ui/",
        "cached": cached,
    }
    if quota is not None:
        payload["quota"] = quota
    yield event("done", payload)


async def _current_quota(storage, uid: str) -> dict | None:
    if uid == OWNER_UID:
        return _owner_quota_dict()
    if storage and storage.enabled:
        try:
            return await storage.get_daily_quota(uid)
        except Exception:
            return None
    return None


async def _check_stage1_cache(storage, payload, uid: str = OWNER_UID):
    if not (storage and storage.enabled) or payload.get("force") is True:
        return None
    try:
        _, log_id = paipu_service.parse_link(payload.get("url"))
        match_id = paipu_service.canonical_match_id(log_id)
    except AnalysisError:
        return None
    req_actor = payload.get("actor")
    if type(req_actor) is int and 0 <= req_actor < 4:
        return await _try_load_cached(storage, make_replay_id(match_id, req_actor), uid=uid)
    if req_actor in (None, -1) and log_id.lower() != match_id:
        return await _try_find_cached_by_log(storage, match_id, log_id, uid=uid)
    return None


async def analyze(
    cfg,
    slots,
    payload,
    directory,
    services,
    storage=None,
    *,
    user_uid: str = OWNER_UID,
    outcome: dict | None = None,
):
    download, review, coach = services
    state = outcome if outcome is not None else {}
    state.setdefault("cache_hit", False)
    state.setdefault("replay_saved", False)
    state.setdefault("llm_succeeded", False)

    url, log_id = paipu_service.parse_link(payload.get("url"))
    match_id = paipu_service.canonical_match_id(log_id)
    force = payload.get("force") is True
    req_actor = payload.get("actor")
    checked_replay_id = None
    cached_hit = None
    use_cache = bool(storage and storage.enabled and not force)

    if use_cache:
        if type(req_actor) is int and 0 <= req_actor < 4:
            checked_replay_id = make_replay_id(match_id, req_actor)
            cached_hit = await _try_load_cached(storage, checked_replay_id, uid=user_uid)
        elif req_actor in (None, -1) and log_id.lower() != match_id:
            cached_hit = await _try_find_cached_by_log(storage, match_id, log_id, uid=user_uid)

    if cached_hit is not None:
        state["cache_hit"] = True
        meta, report = cached_hit
        mode = meta.get("game_mode") or meta["summary"].get("game_mode") or "4p_south"
        yield event("progress", {"step": 2, "message": "命中历史复盘缓存，正在加载…"})
        yield event("progress", {"step": 3, "message": "正在还原 AI 教练报告…"})
        quota = await _current_quota(storage, user_uid)
        async for frame in _emit_result(
            directory, url, meta["actor"], mode, meta["replay_id"],
            meta["summary"], meta["coach_markdown"], report, True, quota=quota
        ):
            yield frame
        return

    paipu = await download(cfg, log_id)
    game_mode = paipu_service.resolve_game_mode(paipu)
    actor = paipu_service.resolve_actor(paipu, req_actor)
    replay_id = make_replay_id(match_id, actor)

    if use_cache and replay_id != checked_replay_id:
        cached_hit = await _try_load_cached(storage, replay_id, uid=user_uid)
        if cached_hit is not None:
            state["cache_hit"] = True
            meta, report = cached_hit
            mode = meta.get("game_mode") or meta["summary"].get("game_mode") or game_mode
            yield event("progress", {"step": 2, "message": "命中历史复盘缓存，正在加载…"})
            yield event("progress", {"step": 3, "message": "正在还原 AI 教练报告…"})
            quota = await _current_quota(storage, user_uid)
            async for frame in _emit_result(
                directory, url, meta["actor"], mode, meta["replay_id"],
                meta["summary"], meta["coach_markdown"], report, True, quota=quota
            ):
                yield frame
            return

    yield event("progress", {"step": 2, "message": "Mortal 引擎深度计算中…"})
    report = await review(cfg, slots, directory, paipu, actor)
    if report.get("player_id") != actor:
        raise AnalysisError("PLAYER", "复盘玩家与所选座位不符。")
    yield event("progress", {"step": 3, "message": "AI 教练正在撰写复盘报告…"})
    try:
        summary, markdown = await coach(cfg, report, paipu)
    except AnalysisError as exc:
        extra_summary = getattr(exc, "extra", {}).get("summary")
        if storage and storage.enabled and isinstance(extra_summary, dict):
            try:
                await storage.save_replay(
                    replay_id=replay_id,
                    match_id=match_id,
                    raw_log_id=log_id,
                    paipu_url=url,
                    actor=actor,
                    game_mode=game_mode,
                    paipu=paipu,
                    review=report,
                    summary=extra_summary,
                    coach_markdown="",
                    uid=user_uid,
                )
                state["replay_saved"] = True
                state["llm_succeeded"] = False
            except Exception as save_exc:
                logger.warning("STORAGE_WRITE exception=%s", type(save_exc).__name__)
        raise
    state["llm_succeeded"] = True
    if storage and storage.enabled:
        try:
            await storage.save_replay(
                replay_id=replay_id,
                match_id=match_id,
                raw_log_id=log_id,
                paipu_url=url,
                actor=actor,
                game_mode=game_mode,
                paipu=paipu,
                review=report,
                summary=summary,
                coach_markdown=markdown,
                uid=user_uid,
            )
            state["replay_saved"] = True
        except Exception as exc:
            logger.warning("STORAGE_WRITE exception=%s", type(exc).__name__)
    quota = await _current_quota(storage, user_uid)
    async for frame in _emit_result(
        directory, url, actor, game_mode, replay_id, summary, markdown, report, False, quota=quota
    ):
        yield frame


async def stream(
    cfg,
    slots,
    payload,
    services=None,
    storage=None,
    *,
    user_uid: str = OWNER_UID,
    quota_reserved: bool = False,
):
    services = services[:3] if services else (paipu_service.download, reviewer.review, llm_coach.coach)
    deadline = asyncio.get_running_loop().time() + cfg.total_timeout
    outcome = {"cache_hit": False, "replay_saved": False, "llm_succeeded": False}
    refunded = False

    async def _maybe_refund():
        nonlocal refunded
        if refunded or not quota_reserved or user_uid == OWNER_UID or not (storage and storage.enabled):
            return
        refunded = True
        review_refund = 0
        llm_refund = 0
        if outcome["cache_hit"]:
            review_refund = -1
            llm_refund = -1
        elif outcome["replay_saved"]:
            if not outcome["llm_succeeded"]:
                llm_refund = -1
        else:
            review_refund = -1
            llm_refund = -1
        if review_refund or llm_refund:
            try:
                await storage.consume_daily_quota(
                    user_uid, review_delta=review_refund, llm_delta=llm_refund
                )
            except Exception as exc:
                logger.warning("QUOTA_REFUND exception=%s", type(exc).__name__)

    try:
        yield event("progress", {"step": 1, "message": "正在解析雀魂牌谱…"})
        TASK_ROOT.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=TASK_ROOT, prefix=uuid4().hex + "-") as tmp:
            steps = analyze(
                cfg, slots, payload, Path(tmp), services,
                storage=storage, user_uid=user_uid, outcome=outcome
            )
            pending = None
            try:
                while True:
                    pending = asyncio.create_task(anext(steps))
                    while True:
                        left = deadline - asyncio.get_running_loop().time()
                        if left <= 0:
                            raise AnalysisError("TIMEOUT", "分析总时长超限，请重试。")
                        ready, _ = await asyncio.wait([pending], timeout=min(left, cfg.heartbeat))
                        if ready:
                            break
                        yield ": heartbeat\n\n"
                    frame = pending.result()
                    if frame.startswith("event: done\n"):
                        break
                    yield frame
            finally:
                with anyio.CancelScope(shield=True):
                    if pending and not pending.done():
                        pending.cancel()
                        with suppress(asyncio.CancelledError):
                            await pending
                    await steps.aclose()
        await _maybe_refund()
        yield frame
    except AnalysisError as exc:
        with anyio.CancelScope(shield=True):
            await _maybe_refund()
        yield event("error", {"code": exc.code, "message": str(exc), **getattr(exc, "extra", {})})
    except Exception:
        with anyio.CancelScope(shield=True):
            await _maybe_refund()
        yield event("error", {"code": "INTERNAL", "message": "复盘数据异常，请稍后重试。"})
    finally:
        with anyio.CancelScope(shield=True):
            await _maybe_refund()


def create_app(cfg, services=None, storage=None, profile_fetcher=None, official_profile_fetcher=None):
    backend = storage if storage is not None else create_storage(cfg)
    analyze_services = services[:3] if services else None
    explain_fn = services[3] if services and len(services) >= 4 else llm_coach.explain_turn
    vision_fn = services[4] if services and len(services) >= 5 else llm_coach.recognize_hand_image
    fetch_profile_fn = profile_fetcher if profile_fetcher is not None else profile_service.fetch_external_profile
    fetch_official_fn = (
        official_profile_fetcher
        if official_profile_fetcher is not None
        else profile_service.fetch_official_profile
    )
    official_hits = deque()
    vision_hits: OrderedDict[str, deque] = OrderedDict()

    def _allow_vision_query(uid: str) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - 60.0
        dq = vision_hits.get(uid)
        if dq is None:
            dq = deque()
            vision_hits[uid] = dq
        while dq and dq[0] <= cutoff:
            dq.popleft()
        vision_hits.move_to_end(uid)
        if len(dq) >= VISION_RATE_LIMIT_PER_MIN:
            wait = max(1, int((dq[0] + 60.0 - now) + 0.999))
            return False, wait
        dq.append(now)
        while len(vision_hits) > VISION_RATE_LRU_MAX:
            vision_hits.popitem(last=False)
        return True, 0

    def _allow_official_query() -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - 60.0
        while official_hits and official_hits[0] <= cutoff:
            official_hits.popleft()
        if len(official_hits) >= cfg.friend_profile_rate_limit_per_min:
            wait = max(1, int((official_hits[0] + 60.0 - now) + 0.999))
            return False, wait
        official_hits.append(now)
        return True, 0

    @asynccontextmanager
    async def lifespan(app):
        app.state.slots = asyncio.Semaphore(cfg.concurrency)
        app.state.storage = backend
        yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.storage = backend

    @app.get("/")
    async def home():
        return FileResponse(ROOT / "index.html", headers={"Cache-Control": "no-cache"})

    @app.get("/manifest.webmanifest")
    async def manifest():
        return FileResponse(ROOT / "static/manifest.webmanifest",
                            media_type="application/manifest+json",
                            headers={"Cache-Control": "no-cache"})

    @app.get("/sw.js")
    async def service_worker():
        return FileResponse(ROOT / "static/sw.js",
                            media_type="application/javascript",
                            headers={"Cache-Control": "no-cache"})

    async def authenticate_user(request: Request) -> dict:
        supplied = request.headers.get("X-Access-Code", "")
        if not supplied:
            if not cfg.access_code:
                return {"uid": OWNER_UID, "label": "管理员", "nickname": "", "is_owner": True}
            raise HTTPException(401, "请输入内测通行码。")
        if cfg.access_code and secrets.compare_digest(supplied.encode(), cfg.access_code.encode()):
            return {"uid": OWNER_UID, "label": "管理员", "nickname": "", "is_owner": True}
        store = app.state.storage
        if store.enabled:
            try:
                invite = await store.get_invite_by_token(supplied)
            except Exception as exc:
                logger.error("INVITE_AUTH exception=%s", type(exc).__name__)
                raise HTTPException(503, "通行码验证服务暂时不可用，请稍后重试。")
            if isinstance(invite, dict):
                if not invite.get("enabled", False):
                    raise HTTPException(401, "该内测通行码已被停用。")
                return {
                    "uid": invite["uid"],
                    "label": invite.get("label", ""),
                    "nickname": invite.get("nickname", "") or "",
                    "is_owner": False,
                }
        raise HTTPException(401, "内测码无效，请重新输入。")

    def _verify_admin(request: Request) -> None:
        if not cfg.admin_token:
            raise HTTPException(503, "未配置管理员令牌，管理接口已关闭。")
        supplied = request.headers.get("X-Admin-Token", "")
        if not supplied or not secrets.compare_digest(supplied.encode(), cfg.admin_token.encode()):
            raise HTTPException(401, "管理员令牌无效。")

    @app.get("/api/verify")
    async def verify(request: Request):
        user = await authenticate_user(request)
        quota = await _current_quota(app.state.storage, user["uid"])
        payload = {
            "ok": True,
            "uid": user["uid"],
            "nickname": user.get("nickname", ""),
            "is_owner": user["is_owner"],
            "quota": quota,
        }
        # The admin-only label is never exposed to regular invite users.
        if user["is_owner"]:
            payload["label"] = user["label"]
        return payload

    @app.patch("/api/me")
    async def update_me(request: Request):
        user = await authenticate_user(request)
        if user["is_owner"]:
            raise HTTPException(403, "管理员账号使用固定名称，无需设置昵称。")
        payload = await _read_json_body(request, 1024)
        if not payload or set(payload) - {"nickname"}:
            raise HTTPException(400, "仅支持更新 nickname。")
        try:
            clean = validate_nickname(payload["nickname"])
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        store = app.state.storage
        if not store.enabled:
            raise HTTPException(503, "持久化存储未启用，暂时无法保存昵称。")
        try:
            saved = await store.set_invite_nickname(user["uid"], clean)
        except Exception as exc:
            logger.error("ME_NICKNAME exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")
        if saved is None:
            raise HTTPException(401, "该内测通行码已失效。")
        return {"ok": True, "uid": user["uid"], "nickname": saved.get("nickname", "")}

    @app.post("/api/admin/invites")
    async def admin_create_invite(request: Request):
        _verify_admin(request)
        store = _require_storage()
        payload = await _read_json_body(request, 4096)
        label = payload.get("label")
        review_limit = payload.get("daily_review_limit", cfg.default_daily_review_limit)
        llm_limit = payload.get("daily_llm_limit", cfg.default_daily_llm_limit)
        try:
            clean_label = validate_invite_label(label)
            clean_review = validate_quota_limit(
                review_limit, "daily_review_limit", MAX_DAILY_REVIEW_LIMIT
            )
            clean_llm = validate_quota_limit(
                llm_limit, "daily_llm_limit", MAX_DAILY_LLM_LIMIT
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        try:
            created = await store.create_invite(
                label=clean_label,
                daily_review_limit=clean_review,
                daily_llm_limit=clean_llm,
            )
            return JSONResponse(created, status_code=201)
        except Exception as exc:
            logger.error("ADMIN_INVITE exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.get("/api/admin/invites")
    async def admin_list_invites(request: Request):
        _verify_admin(request)
        store = _require_storage()
        try:
            items = await store.list_invites()
            return {"items": items, "total": len(items)}
        except Exception as exc:
            logger.error("ADMIN_INVITE exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.patch("/api/admin/invites/{uid}")
    async def admin_update_invite(uid: str, request: Request):
        _verify_admin(request)
        store = _require_storage()
        if not INVITE_UID_RE.match(uid):
            raise HTTPException(400, "无效的通行码 UID。")
        payload = await _read_json_body(request, 4096)
        allowed = {"enabled", "label", "nickname", "daily_review_limit", "daily_llm_limit"}
        if not payload or set(payload) - allowed:
            raise HTTPException(400, "仅支持更新 enabled、label、nickname、daily_review_limit 或 daily_llm_limit。")
        kwargs = {}
        try:
            if "enabled" in payload:
                if type(payload["enabled"]) is not bool:
                    raise ValueError("enabled 必须为布尔值")
                kwargs["enabled"] = payload["enabled"]
            if "label" in payload:
                kwargs["label"] = validate_invite_label(payload["label"])
            if "nickname" in payload:
                kwargs["nickname"] = validate_nickname(payload["nickname"])
            if "daily_review_limit" in payload:
                kwargs["daily_review_limit"] = validate_quota_limit(
                    payload["daily_review_limit"], "daily_review_limit", MAX_DAILY_REVIEW_LIMIT
                )
            if "daily_llm_limit" in payload:
                kwargs["daily_llm_limit"] = validate_quota_limit(
                    payload["daily_llm_limit"], "daily_llm_limit", MAX_DAILY_LLM_LIMIT
                )
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        try:
            updated = await store.update_invite(uid, **kwargs)
            if updated is None:
                raise HTTPException(404, "未找到该内测通行码。")
            return updated
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("ADMIN_INVITE exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.post("/api/analyze")
    async def start(request: Request):
        user = await authenticate_user(request)
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 32768:
                break
        try:
            payload = json.loads(body) if len(body) <= 32768 else {}
        except (ValueError, RecursionError):
            payload = {}
        clean_payload = payload if isinstance(payload, dict) else {}
        store = app.state.storage
        user_uid = user["uid"]
        quota_reserved = False

        if user_uid != OWNER_UID and store.enabled:
            try:
                paipu_service.parse_link(clean_payload.get("url"))
                valid_link = True
            except AnalysisError:
                valid_link = False
            if valid_link:
                stage1_hit = await _check_stage1_cache(store, clean_payload, uid=user_uid)
                if stage1_hit is None:
                    try:
                        await store.consume_daily_quota(user_uid, review_delta=1, llm_delta=1)
                        quota_reserved = True
                    except QuotaExceededError as exc:
                        return _quota_429_response(exc)
                    except Exception as exc:
                        logger.error("QUOTA_CHECK exception=%s", type(exc).__name__)
                        raise HTTPException(503, "额度校验服务暂时不可用，请稍后重试。")

        return EventStream(
            stream(
                cfg, app.state.slots, clean_payload, analyze_services,
                storage=store, user_uid=user_uid, quota_reserved=quota_reserved
            ),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})

    def _require_storage():
        store = app.state.storage
        if not store.enabled:
            raise HTTPException(503, "持久化存储未启用。")
        return store

    def _check_replay_id(replay_id: str):
        try:
            validate_replay_id(replay_id)
        except ValueError:
            raise HTTPException(400, "无效的复盘 ID。")

    @app.get("/api/replays")
    async def list_replays(
        request: Request,
        limit: int = 20,
        offset: int = 0,
        starred: bool | None = None,
        tag: str | None = None,
        game_mode: str | None = None,
    ):
        user = await authenticate_user(request)
        if not 1 <= limit <= 100:
            raise HTTPException(400, "limit 须在 1 到 100 之间。")
        if offset < 0:
            raise HTTPException(400, "offset 不能为负数。")
        if game_mode is not None and game_mode not in VALID_GAME_MODES:
            raise HTTPException(400, "无效的 game_mode。")
        normalized_tag = None
        if tag is not None:
            try:
                normalized_tag = validate_tags([tag])[0]
            except ValueError as exc:
                raise HTTPException(400, str(exc))
        store = app.state.storage
        if not store.enabled:
            return {"items": [], "total": 0, "storage_enabled": False}
        try:
            items, total = await store.list_replays(
                limit=limit, offset=offset, starred=starred,
                tag=normalized_tag, game_mode=game_mode,
                uid=user["uid"],
            )
            return {"items": items, "total": total, "storage_enabled": True}
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.get("/api/replays/{replay_id}")
    async def get_replay(
        replay_id: str,
        request: Request,
        include_review: bool = False,
        include_paipu: bool = False,
    ):
        user = await authenticate_user(request)
        uid = user["uid"]
        store = _require_storage()
        _check_replay_id(replay_id)
        try:
            meta = await store.get_meta(replay_id, uid=uid)
            if meta is None:
                raise HTTPException(404, "未找到该复盘记录。")
            result = dict(meta)
            if include_review:
                result["review"] = await store.get_review(replay_id, uid=uid)
            if include_paipu:
                result["paipu"] = await store.get_paipu(replay_id, uid=uid)
            return result
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.patch("/api/replays/{replay_id}")
    async def patch_replay(replay_id: str, request: Request):
        user = await authenticate_user(request)
        store = _require_storage()
        _check_replay_id(replay_id)
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 8192:
                raise HTTPException(400, "请求体过大。")
        try:
            payload = json.loads(body)
            patch = validate_patch(payload)
        except (ValueError, RecursionError) as exc:
            raise HTTPException(400, str(exc) if isinstance(exc, ValueError) else "无效的 JSON。")
        try:
            updated = await store.update_replay(replay_id, uid=user["uid"], **patch)
            if updated is None:
                raise HTTPException(404, "未找到该复盘记录。")
            return updated
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.delete("/api/replays/{replay_id}")
    async def delete_replay(replay_id: str, request: Request):
        user = await authenticate_user(request)
        store = _require_storage()
        _check_replay_id(replay_id)
        try:
            deleted = await store.delete_replay(replay_id, uid=user["uid"])
            if not deleted:
                raise HTTPException(404, "未找到该复盘记录。")
            return {"ok": True, "replay_id": replay_id}
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    async def _read_json_body(request: Request, max_bytes: int):
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > max_bytes:
                raise HTTPException(400, "请求体过大。")
        try:
            payload = json.loads(body)
        except (ValueError, RecursionError):
            raise HTTPException(400, "无效的 JSON。")
        if not isinstance(payload, dict):
            raise HTTPException(400, "请求体必须为 JSON 对象。")
        return payload

    @app.post("/api/explain-turn")
    async def explain_turn_endpoint(request: Request):
        user = await authenticate_user(request)
        uid = user["uid"]
        payload = await _read_json_body(request, 32768)
        raw_replay_id = payload.get("replay_id")
        replay_id = None
        if raw_replay_id is not None and raw_replay_id != "":
            try:
                validate_replay_id(raw_replay_id)
            except ValueError:
                raise HTTPException(400, "无效的复盘 ID。")
            replay_id = raw_replay_id
        kyoku_index = payload.get("kyoku_index")
        entry_index = payload.get("entry_index")
        try:
            turn_key = make_turn_key(kyoku_index, entry_index)
        except ValueError:
            raise HTTPException(400, "无效的局次或巡目索引。")
        force = payload.get("force") is True
        store = app.state.storage

        if replay_id and store.enabled and not force:
            try:
                cached = await store.get_turn_explanation(replay_id, turn_key, uid=uid)
                if isinstance(cached, dict) and isinstance(cached.get("explanation"), str) and cached["explanation"].strip():
                    quota = await _current_quota(store, uid)
                    return {
                        "replay_id": replay_id,
                        "turn_key": turn_key,
                        "explanation": cached["explanation"],
                        "cached": True,
                        "quota": quota,
                    }
            except Exception as exc:
                logger.warning("STORAGE_READ exception=%s", type(exc).__name__)

        turn_payload = None
        if replay_id and store.enabled:
            try:
                review = await store.get_review(replay_id, uid=uid)
                paipu = await store.get_paipu(replay_id, uid=uid) if review is not None else None
            except Exception as exc:
                logger.warning("STORAGE_READ exception=%s", type(exc).__name__)
                review = None
                paipu = None
            if isinstance(review, dict):
                try:
                    turn_payload = llm_coach.extract_turn_payload(
                        review, paipu or {}, kyoku_index, entry_index, cfg.threshold
                    )
                except (ValueError, KeyError, IndexError, TypeError):
                    raise HTTPException(400, "无法定位该巡复盘数据。")

        if turn_payload is None:
            try:
                turn_payload = llm_coach.sanitize_turn_context(payload.get("turn_context"))
            except ValueError as exc:
                raise HTTPException(400, str(exc))

        quota_snapshot = None
        llm_reserved = False
        if uid != OWNER_UID and store.enabled:
            try:
                quota_snapshot = await store.consume_daily_quota(uid, llm_delta=1)
                llm_reserved = True
            except QuotaExceededError as exc:
                return _quota_429_response(exc)
            except Exception as exc:
                logger.error("QUOTA_CHECK exception=%s", type(exc).__name__)
                raise HTTPException(503, "额度校验服务暂时不可用，请稍后重试。")
        else:
            quota_snapshot = _owner_quota_dict()

        try:
            explanation = await explain_fn(cfg, turn_payload)
        except AnalysisError as exc:
            if llm_reserved:
                try:
                    await store.consume_daily_quota(uid, llm_delta=-1)
                except Exception as ref_exc:
                    logger.warning("QUOTA_REFUND exception=%s", type(ref_exc).__name__)
            status = 504 if exc.code == "LLM_TIMEOUT" else 503
            raise HTTPException(status, str(exc))
        except Exception:
            if llm_reserved:
                try:
                    await store.consume_daily_quota(uid, llm_delta=-1)
                except Exception as ref_exc:
                    logger.warning("QUOTA_REFUND exception=%s", type(ref_exc).__name__)
            raise HTTPException(503, "AI 教练暂时不可用，请稍后重试。")

        if replay_id and store.enabled:
            try:
                await store.save_turn_explanation(replay_id, turn_key, explanation, uid=uid)
            except Exception as exc:
                logger.warning("STORAGE_WRITE exception=%s", type(exc).__name__)

        return {
            "replay_id": replay_id,
            "turn_key": turn_key,
            "explanation": explanation,
            "cached": False,
            "quota": quota_snapshot,
        }

    @app.post("/api/vision/recognize-hand")
    async def recognize_hand_endpoint(request: Request):
        user = await authenticate_user(request)
        uid = user["uid"]
        allowed, wait_sec = _allow_vision_query(uid)
        if not allowed:
            return JSONResponse(
                {
                    "detail": f"拍照识牌过于频繁，请在 {wait_sec} 秒后重试。",
                    "retry_after_sec": wait_sec,
                },
                status_code=429,
                headers={"Retry-After": str(wait_sec)},
            )
        payload = await _read_json_body(request, VISION_MAX_BODY_BYTES)
        clean_image = _validate_vision_image_data_url(payload.get("image"))

        store = app.state.storage
        quota_snapshot = None
        llm_reserved = False
        if uid != OWNER_UID and store.enabled:
            try:
                quota_snapshot = await store.consume_daily_quota(uid, llm_delta=1)
                llm_reserved = True
            except QuotaExceededError as exc:
                return _quota_429_response(exc)
            except Exception as exc:
                logger.error("QUOTA_CHECK exception=%s", type(exc).__name__)
                raise HTTPException(503, "额度校验服务暂时不可用，请稍后重试。")
        else:
            quota_snapshot = _owner_quota_dict()

        async def _refund():
            if not llm_reserved:
                return
            try:
                await store.consume_daily_quota(uid, llm_delta=-1)
            except Exception as ref_exc:
                logger.warning("QUOTA_REFUND exception=%s", type(ref_exc).__name__)

        try:
            result = await vision_fn(cfg, clean_image)
        except AnalysisError as exc:
            await _refund()
            if exc.code == "LLM_TIMEOUT":
                status = 504
            elif exc.code == "VISION_PARSE":
                status = 422
            else:
                status = 503
            raise HTTPException(status, str(exc))
        except Exception:
            await _refund()
            raise HTTPException(503, "AI 视觉识牌暂时不可用，请稍后重试或手动点牌。")

        return {**result, "quota": quota_snapshot}

    @app.get("/api/mistakes")
    async def list_mistakes(
        request: Request,
        limit: int = 50,
        offset: int = 0,
        replay_id: str | None = None,
        grade: str | None = None,
        game_mode: str | None = None,
    ):
        user = await authenticate_user(request)
        if not 1 <= limit <= 100:
            raise HTTPException(400, "limit 须在 1 到 100 之间。")
        if offset < 0:
            raise HTTPException(400, "offset 不能为负数。")
        if replay_id is not None:
            _check_replay_id(replay_id)
        if grade is not None and grade not in VALID_GRADES:
            raise HTTPException(400, "无效的评级筛选。")
        if game_mode is not None and game_mode not in VALID_GAME_MODES:
            raise HTTPException(400, "无效的 game_mode。")
        store = app.state.storage
        if not store.enabled:
            return {"items": [], "total": 0, "storage_enabled": False}
        try:
            items, total = await store.list_mistakes(
                limit=limit, offset=offset, replay_id=replay_id,
                grade=grade, game_mode=game_mode, uid=user["uid"],
            )
            return {"items": items, "total": total, "storage_enabled": True}
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.post("/api/mistakes")
    async def create_mistake(request: Request):
        user = await authenticate_user(request)
        uid = user["uid"]
        store = _require_storage()
        payload = await _read_json_body(request, 16384)
        replay_id = payload.get("replay_id")
        try:
            validate_replay_id(replay_id)
            kyoku_index = payload.get("kyoku_index")
            entry_index = payload.get("entry_index")
            turn_key = make_turn_key(kyoku_index, entry_index)
            mistake_id = make_mistake_id(replay_id, turn_key)
        except ValueError:
            raise HTTPException(400, "无效的复盘 ID 或巡目索引。")

        note = payload.get("note", "")
        if not isinstance(note, str):
            raise HTTPException(400, "note 必须为字符串。")
        note = note.strip()
        if len(note) > 200:
            raise HTTPException(400, "备注长度不能超过 200 字。")

        explanation = payload.get("explanation", "")
        if not isinstance(explanation, str):
            raise HTTPException(400, "explanation 必须为字符串。")
        explanation = explanation.strip()
        if len(explanation) > 4000:
            raise HTTPException(400, "解释内容过长。")

        tags = []
        if "tags" in payload:
            try:
                tags = validate_tags(payload["tags"])
            except ValueError as exc:
                raise HTTPException(400, str(exc))

        try:
            turn_data = None
            review = await store.get_review(replay_id, uid=uid)
            if isinstance(review, dict):
                paipu = await store.get_paipu(replay_id, uid=uid)
                try:
                    turn_data = llm_coach.extract_turn_payload(
                        review, paipu or {}, kyoku_index, entry_index, cfg.threshold
                    )
                except (ValueError, KeyError, IndexError, TypeError):
                    raise HTTPException(400, "无法定位该巡复盘数据。")
            if turn_data is None:
                try:
                    turn_data = llm_coach.sanitize_turn_context(payload.get("turn_context"))
                except ValueError as exc:
                    raise HTTPException(400, str(exc))

            if not explanation:
                cached = await store.get_turn_explanation(replay_id, turn_key, uid=uid)
                if isinstance(cached, dict) and isinstance(cached.get("explanation"), str):
                    explanation = cached["explanation"]

            record = {
                "mistake_id": mistake_id,
                "replay_id": replay_id,
                "turn_key": turn_key,
                **turn_data,
                "kyoku_index": kyoku_index,
                "entry_index": entry_index,
                "explanation": explanation,
                "note": note,
                "tags": tags,
                "practice_count": 0,
                "correct_count": 0,
                "last_practiced_at": None,
            }
            saved = await store.save_mistake(record, uid=uid)
            return JSONResponse(saved, status_code=201)
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.delete("/api/mistakes/{mistake_id}")
    async def delete_mistake(mistake_id: str, request: Request):
        user = await authenticate_user(request)
        store = _require_storage()
        try:
            validate_mistake_id(mistake_id)
        except ValueError:
            raise HTTPException(400, "无效的错题 ID。")
        try:
            deleted = await store.delete_mistake(mistake_id, uid=user["uid"])
            if not deleted:
                raise HTTPException(404, "未找到该错题记录。")
            return {"ok": True, "mistake_id": mistake_id}
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.post("/api/mistakes/{mistake_id}/practice")
    async def practice_mistake(mistake_id: str, request: Request):
        user = await authenticate_user(request)
        store = _require_storage()
        try:
            validate_mistake_id(mistake_id)
        except ValueError:
            raise HTTPException(400, "无效的错题 ID。")
        payload = await _read_json_body(request, 4096)
        if set(payload) != {"correct"} or type(payload.get("correct")) is not bool:
            raise HTTPException(400, "请求体仅支持布尔字段 correct。")
        try:
            updated = await store.record_mistake_practice(
                mistake_id, correct=payload["correct"], uid=user["uid"]
            )
            if updated is None:
                raise HTTPException(404, "未找到该错题记录。")
            return updated
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    def _resolve_pool(raw_pool) -> tuple[str, str]:
        if raw_pool is None or raw_pool == "":
            return "pl4", profile_id_for_pool("pl4")
        if not isinstance(raw_pool, str) or raw_pool not in VALID_PROFILE_POOLS:
            raise HTTPException(400, "pool 仅支持 pl4 或 pl3。")
        return raw_pool, profile_id_for_pool(raw_pool)

    async def _call_profile_fetcher(cfg, *, nickname: str | None, account_id: int | None, pool: str):
        params = inspect.signature(fetch_profile_fn).parameters
        accepts_pool = "pool" in params or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        )
        if accepts_pool:
            return await fetch_profile_fn(cfg, nickname=nickname, account_id=account_id, pool=pool)
        return await fetch_profile_fn(cfg, nickname=nickname, account_id=account_id)

    async def _load_mortal_trend(store, nickname: str | None, pool: str = "pl4", uid: str = OWNER_UID) -> dict:
        items, _ = await store.list_replays(limit=200, offset=0, uid=uid)
        if pool == "pl3":
            return profile_service.build_sanma_local_summary(items, nickname=nickname)
        return profile_service.build_mortal_trend(items, nickname=nickname)

    def _validate_bind_payload(payload: dict) -> tuple[str | None, int | None, str | None]:
        raw_nick = payload.get("nickname")
        raw_id = payload.get("account_id")
        raw_friend = payload.get("friend_id")
        nickname = None
        account_id = None
        friend_id = None
        if raw_friend is not None and raw_friend != "":
            try:
                friend_id = profile_service.normalize_friend_id(raw_friend)
            except ValueError as exc:
                raise HTTPException(400, str(exc))
        if raw_nick is not None and raw_nick != "":
            if not isinstance(raw_nick, str):
                raise HTTPException(400, "nickname 必须为字符串。")
            trimmed = raw_nick.strip()
            if not 1 <= len(trimmed) <= 64:
                raise HTTPException(400, "昵称长度须为 1 至 64 个字符。")
            if any(ord(ch) < 32 or ord(ch) == 127 for ch in trimmed):
                raise HTTPException(400, "昵称不能包含控制字符。")
            nickname = trimmed
        if raw_id is not None and raw_id != "":
            if type(raw_id) is not int or not 1 <= raw_id <= (1 << 53):
                raise HTTPException(400, "account_id 须为正整数。")
            account_id = raw_id
        if friend_id is None and nickname is None and account_id is None:
            raise HTTPException(400, "请填写雀魂好友 ID、昵称或数字 account_id。")
        return nickname, account_id, friend_id

    def _build_cooldown_fields(profile: dict | None, guard: dict | None) -> dict:
        eff_cd = (
            profile_service.effective_cooldown_sec(profile, cfg)
            if isinstance(profile, dict)
            else int(cfg.friend_profile_cooldown_sec)
        )
        rebind_rem, rebind_at = profile_service.rebind_cooldown_status(guard, cfg)
        return {
            "cooldown_sec": eff_cd,
            "friend_cooldown_sec": int(cfg.friend_profile_cooldown_sec),
            "rebind_cooldown_sec": int(cfg.friend_profile_rebind_cooldown_sec),
            "amae_cooldown_sec": int(cfg.profile_refresh_cooldown_sec),
            "rebind_remaining_sec": rebind_rem,
            "rebind_retry_at": rebind_at,
        }

    def _guard_refresh_remaining(profile: dict | None, guard: dict | None, pool_key: str) -> int:
        if not isinstance(profile, dict) or not isinstance(guard, dict):
            return 0
        if profile.get("source") == "official" and profile.get("friend_id"):
            fmap = guard.get("friend_fetched_at") if isinstance(guard.get("friend_fetched_at"), dict) else {}
            return profile_service.elapsed_cooldown_remaining(
                fmap.get(str(profile["friend_id"])), int(cfg.friend_profile_cooldown_sec)
            )
        if profile.get("source") == "amae":
            return profile_service.check_amae_bind_guard(
                guard,
                pool=pool_key,
                nickname=profile.get("nickname"),
                account_id=profile.get("account_id"),
                cfg=cfg,
            )
        return 0

    @app.get("/api/profile")
    async def get_profile_endpoint(request: Request, pool: str = "pl4"):
        user = await authenticate_user(request)
        uid = user["uid"]
        resolved_pool, profile_id = _resolve_pool(pool)
        store = app.state.storage
        if not store.enabled:
            return {
                "storage_enabled": False,
                "pool": resolved_pool,
                "profile": None,
                "mortal_trend": profile_service.empty_mortal_trend(),
                **_build_cooldown_fields(None, None),
                "cooldown_remaining_sec": 0,
            }
        try:
            profile = await store.get_profile(profile_id, uid=uid)
            guard = await store.get_profile_cooldown_guard(uid=uid)
            nick = profile.get("nickname") if isinstance(profile, dict) else None
            trend = await _load_mortal_trend(store, nick, pool=resolved_pool, uid=uid)
            cd_fields = _build_cooldown_fields(profile, guard)
            rem = max(
                profile_service.cooldown_remaining(profile, cd_fields["cooldown_sec"]),
                _guard_refresh_remaining(profile, guard, resolved_pool),
            )
            retry_at = profile_service.format_retry_hint(rem)[1] if rem > 0 else (
                profile.get("retry_after_at") if isinstance(profile, dict) else None
            )
            return {
                "storage_enabled": True,
                "pool": resolved_pool,
                "profile": profile,
                "mortal_trend": trend,
                **cd_fields,
                "cooldown_remaining_sec": rem,
                "retry_after_sec": rem if rem > 0 else 0,
                "retry_at": retry_at,
            }
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.post("/api/profile/bind")
    async def bind_profile_endpoint(request: Request, pool: str | None = None):
        user = await authenticate_user(request)
        uid = user["uid"]
        store = _require_storage()
        payload = await _read_json_body(request, 8192)
        resolved_pool, profile_id = _resolve_pool(pool if pool is not None else payload.get("pool"))
        nickname, account_id, friend_id = _validate_bind_payload(payload)
        try:
            guard = await store.get_profile_cooldown_guard(uid=uid)
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

        if friend_id is not None:
            decision = profile_service.check_official_bind_guard(guard, friend_id, cfg)
            if decision["action"] == "block_rebind":
                wait_sec = decision["wait_sec"]
                phrase, retry_at = profile_service.format_retry_hint(wait_sec)
                return JSONResponse(
                    {
                        "detail": f"切换好友 ID 处于冷却保护中，请{phrase}再试。",
                        "retry_after_sec": wait_sec,
                        "retry_at": retry_at,
                        **_build_cooldown_fields(None, guard),
                    },
                    status_code=429,
                    headers={"Retry-After": str(wait_sec)},
                )
            if decision["action"] == "block_same":
                wait_sec = decision["wait_sec"]
                phrase, retry_at = profile_service.format_retry_hint(wait_sec)
                return JSONResponse(
                    {
                        "detail": f"该好友 ID 处于冷却保护中，请{phrase}再试。",
                        "retry_after_sec": wait_sec,
                        "retry_at": retry_at,
                        **_build_cooldown_fields(None, guard),
                    },
                    status_code=429,
                    headers={"Retry-After": str(wait_sec)},
                )
            if decision["action"] == "restore_cache":
                try:
                    cached_pools = decision["pools"]
                    saved_by_pool = {}
                    for p_key in VALID_PROFILE_POOLS:
                        pool_res = cached_pools.get(p_key) or {"status": "unavailable", "source": "official"}
                        doc = profile_service.apply_fetch_result(
                            None,
                            nickname=pool_res.get("nickname"),
                            account_id=pool_res.get("account_id"),
                            fetch_result=pool_res,
                            preserve_on_error=False,
                            pool=p_key,
                            source="official",
                            friend_id=friend_id,
                        )
                        saved_by_pool[p_key] = await store.save_profile(
                            doc, profile_id=profile_id_for_pool(p_key), uid=uid
                        )
                    saved = saved_by_pool[resolved_pool]
                    if (guard or {}).get("last_official_friend_id") != friend_id:
                        next_guard = dict(guard or {})
                        next_guard["last_official_friend_id"] = friend_id
                        guard = await store.save_profile_cooldown_guard(next_guard, uid=uid)
                    trend = await _load_mortal_trend(store, saved.get("nickname"), pool=resolved_pool, uid=uid)
                    cd_fields = _build_cooldown_fields(saved, guard)
                    rem = decision["wait_sec"]
                    phrase, retry_at = profile_service.format_retry_hint(rem)
                    return {
                        "status": "bound",
                        "cached": True,
                        "pool": resolved_pool,
                        "storage_enabled": True,
                        "profile": saved,
                        "mortal_trend": trend,
                        **cd_fields,
                        "cooldown_remaining_sec": rem,
                        "retry_after_sec": rem,
                        "retry_at": retry_at,
                        "message": f"命中冷却缓存已直接恢复（未重复请求雀魂服务器），{phrase}可刷新。",
                        "warning": "",
                    }
                except Exception as exc:
                    logger.error("STORAGE_API exception=%s", type(exc).__name__)
                    raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

            allowed, wait_sec = _allow_official_query()
            if not allowed:
                phrase, retry_at = profile_service.format_retry_hint(wait_sec)
                return JSONResponse(
                    {
                        "detail": f"官方战绩查询过于频繁，请{phrase}重试。",
                        "retry_after_sec": wait_sec,
                        "retry_at": retry_at,
                        **_build_cooldown_fields(None, guard),
                    },
                    status_code=429,
                    headers={"Retry-After": str(wait_sec)},
                )
            fetch_res = await fetch_official_fn(cfg, friend_id=friend_id)
            try:
                if fetch_res.get("status") == "ok" and isinstance(fetch_res.get("pools"), dict):
                    saved_by_pool = {}
                    for p_key in VALID_PROFILE_POOLS:
                        pool_res = fetch_res["pools"].get(p_key) or {"status": "unavailable", "source": "official"}
                        doc = profile_service.apply_fetch_result(
                            None,
                            nickname=pool_res.get("nickname"),
                            account_id=pool_res.get("account_id"),
                            fetch_result=pool_res,
                            preserve_on_error=False,
                            pool=p_key,
                            source="official",
                            friend_id=friend_id,
                        )
                        saved_by_pool[p_key] = await store.save_profile(
                            doc, profile_id=profile_id_for_pool(p_key), uid=uid
                        )
                    saved = saved_by_pool[resolved_pool]
                    fetched_ts = (fetch_res["pools"].get(resolved_pool) or {}).get("fetched_at") or saved.get("fetched_at")
                    guard = await store.save_profile_cooldown_guard(
                        profile_service.record_official_fetch_guard(
                            guard, friend_id, fetch_res["pools"], fetched_at=fetched_ts, is_bind=True
                        ),
                        uid=uid,
                    )
                else:
                    doc = profile_service.apply_fetch_result(
                        None,
                        nickname=nickname,
                        account_id=account_id,
                        fetch_result=fetch_res,
                        preserve_on_error=False,
                        pool=resolved_pool,
                        source="official",
                        friend_id=friend_id,
                    )
                    saved = await store.save_profile(doc, profile_id=profile_id, uid=uid)
                trend = await _load_mortal_trend(store, saved.get("nickname"), pool=resolved_pool, uid=uid)
                cd_fields = _build_cooldown_fields(saved, guard)
                rem = profile_service.cooldown_remaining(saved, cd_fields["cooldown_sec"])
                retry_at = profile_service.format_retry_hint(rem)[1] if rem > 0 else saved.get("retry_after_at")
                return {
                    "status": "bound",
                    "pool": resolved_pool,
                    "storage_enabled": True,
                    "profile": saved,
                    "mortal_trend": trend,
                    **cd_fields,
                    "cooldown_remaining_sec": rem,
                    "retry_after_sec": rem if rem > 0 else fetch_res.get("retry_after_sec", 0),
                    "retry_at": retry_at,
                    "warning": saved.get("refresh_error") or "",
                }
            except Exception as exc:
                logger.error("STORAGE_API exception=%s", type(exc).__name__)
                raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

        amae_wait = profile_service.check_amae_bind_guard(
            guard, pool=resolved_pool, nickname=nickname, account_id=account_id, cfg=cfg
        )
        if amae_wait > 0:
            phrase, retry_at = profile_service.format_retry_hint(amae_wait)
            return JSONResponse(
                {
                    "detail": f"该账号处于刷新冷却保护中，请{phrase}再试。",
                    "retry_after_sec": amae_wait,
                    "retry_at": retry_at,
                    **_build_cooldown_fields(None, guard),
                },
                status_code=429,
                headers={"Retry-After": str(amae_wait)},
            )

        fetch_res = await _call_profile_fetcher(
            cfg, nickname=nickname, account_id=account_id, pool=resolved_pool
        )
        if fetch_res.get("status") == "ambiguous":
            return {
                "status": "ambiguous",
                "pool": resolved_pool,
                "storage_enabled": True,
                "candidates": fetch_res.get("candidates") or [],
                "message": "找到多个同名或相近玩家，请选择对应账号。",
                **_build_cooldown_fields(None, guard),
            }
        try:
            doc = profile_service.apply_fetch_result(
                None,
                nickname=nickname,
                account_id=account_id,
                fetch_result=fetch_res,
                preserve_on_error=False,
                pool=resolved_pool,
                source="amae",
            )
            saved = await store.save_profile(doc, profile_id=profile_id, uid=uid)
            if fetch_res.get("status") == "ok":
                guard = await store.save_profile_cooldown_guard(
                    profile_service.record_amae_fetch_guard(
                        guard,
                        pool=resolved_pool,
                        nickname=saved.get("nickname") or nickname,
                        account_id=saved.get("account_id") or account_id,
                        fetched_at=saved.get("fetched_at"),
                    ),
                    uid=uid,
                )
            trend = await _load_mortal_trend(store, saved.get("nickname"), pool=resolved_pool, uid=uid)
            cd_fields = _build_cooldown_fields(saved, guard)
            rem = profile_service.cooldown_remaining(saved, cd_fields["cooldown_sec"])
            retry_at = profile_service.format_retry_hint(rem)[1] if rem > 0 else saved.get("retry_after_at")
            return {
                "status": "bound",
                "pool": resolved_pool,
                "storage_enabled": True,
                "profile": saved,
                "mortal_trend": trend,
                **cd_fields,
                "cooldown_remaining_sec": rem,
                "retry_after_sec": rem if rem > 0 else fetch_res.get("retry_after_sec", 0),
                "retry_at": retry_at,
                "warning": saved.get("refresh_error") or "",
            }
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.post("/api/profile/refresh")
    async def refresh_profile_endpoint(request: Request, pool: str = "pl4"):
        user = await authenticate_user(request)
        uid = user["uid"]
        resolved_pool, profile_id = _resolve_pool(pool)
        store = _require_storage()
        try:
            existing = await store.get_profile(profile_id, uid=uid)
            guard = await store.get_profile_cooldown_guard(uid=uid)
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")
        if not isinstance(existing, dict):
            raise HTTPException(404, "尚未绑定雀魂账号。")
        cd_fields = _build_cooldown_fields(existing, guard)
        eff_cd = cd_fields["cooldown_sec"]
        rem = max(
            profile_service.cooldown_remaining(existing, eff_cd),
            _guard_refresh_remaining(existing, guard, resolved_pool),
        )
        if rem > 0:
            try:
                trend = await _load_mortal_trend(store, existing.get("nickname"), pool=resolved_pool, uid=uid)
            except Exception as exc:
                logger.error("STORAGE_API exception=%s", type(exc).__name__)
                raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")
            phrase, retry_at = profile_service.format_retry_hint(rem)
            return {
                "refreshed": False,
                "pool": resolved_pool,
                "storage_enabled": True,
                **cd_fields,
                "cooldown_remaining_sec": rem,
                "retry_after_sec": rem,
                "retry_at": retry_at,
                "profile": existing,
                "mortal_trend": trend,
                "message": f"刷新冷却中，请{phrase}再试。",
            }

        if existing.get("source") == "official":
            allowed, wait_sec = _allow_official_query()
            if not allowed:
                try:
                    trend = await _load_mortal_trend(store, existing.get("nickname"), pool=resolved_pool, uid=uid)
                except Exception as exc:
                    logger.error("STORAGE_API exception=%s", type(exc).__name__)
                    raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")
                phrase, retry_at = profile_service.format_retry_hint(wait_sec)
                return {
                    "refreshed": False,
                    "pool": resolved_pool,
                    "storage_enabled": True,
                    **cd_fields,
                    "cooldown_remaining_sec": 0,
                    "retry_after_sec": wait_sec,
                    "retry_at": retry_at,
                    "profile": existing,
                    "mortal_trend": trend,
                    "message": f"官方战绩查询过于频繁，请{phrase}重试。",
                }
            fetch_res = await fetch_official_fn(
                cfg,
                friend_id=existing.get("friend_id") or None,
                account_id=existing.get("account_id"),
            )
            try:
                if fetch_res.get("status") == "ok" and isinstance(fetch_res.get("pools"), dict):
                    saved_by_pool = {}
                    for p_key in VALID_PROFILE_POOLS:
                        other_existing = (
                            existing
                            if p_key == resolved_pool
                            else await store.get_profile(profile_id_for_pool(p_key), uid=uid)
                        )
                        pool_res = fetch_res["pools"].get(p_key) or {"status": "unavailable", "source": "official"}
                        doc = profile_service.apply_fetch_result(
                            other_existing,
                            nickname=pool_res.get("nickname") or existing.get("nickname"),
                            account_id=pool_res.get("account_id") or existing.get("account_id"),
                            fetch_result=pool_res,
                            preserve_on_error=True,
                            pool=p_key,
                            source="official",
                            friend_id=existing.get("friend_id"),
                        )
                        saved_by_pool[p_key] = await store.save_profile(
                            doc, profile_id=profile_id_for_pool(p_key), uid=uid
                        )
                    saved = saved_by_pool[resolved_pool]
                    fid = existing.get("friend_id") or saved.get("friend_id")
                    if fid:
                        fetched_ts = (fetch_res["pools"].get(resolved_pool) or {}).get("fetched_at") or saved.get("fetched_at")
                        guard = await store.save_profile_cooldown_guard(
                            profile_service.record_official_fetch_guard(
                                guard, str(fid), fetch_res["pools"], fetched_at=fetched_ts, is_bind=False
                            ),
                            uid=uid,
                        )
                else:
                    doc = profile_service.apply_fetch_result(
                        existing,
                        nickname=existing.get("nickname"),
                        account_id=existing.get("account_id"),
                        fetch_result=fetch_res,
                        preserve_on_error=True,
                        pool=resolved_pool,
                        source="official",
                        friend_id=existing.get("friend_id"),
                    )
                    saved = await store.save_profile(doc, profile_id=profile_id, uid=uid)
                trend = await _load_mortal_trend(store, saved.get("nickname"), pool=resolved_pool, uid=uid)
                cd_fields = _build_cooldown_fields(saved, guard)
                new_rem = profile_service.cooldown_remaining(saved, cd_fields["cooldown_sec"])
                retry_at = profile_service.format_retry_hint(new_rem)[1] if new_rem > 0 else saved.get("retry_after_at")
                return {
                    "refreshed": fetch_res.get("status") == "ok",
                    "pool": resolved_pool,
                    "storage_enabled": True,
                    **cd_fields,
                    "cooldown_remaining_sec": new_rem,
                    "retry_after_sec": new_rem if new_rem > 0 else fetch_res.get("retry_after_sec", 0),
                    "retry_at": retry_at,
                    "profile": saved,
                    "mortal_trend": trend,
                    "warning": saved.get("refresh_error") or "",
                }
            except Exception as exc:
                logger.error("STORAGE_API exception=%s", type(exc).__name__)
                raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

        fetch_res = await _call_profile_fetcher(
            cfg,
            nickname=existing.get("nickname") or None,
            account_id=existing.get("account_id"),
            pool=resolved_pool,
        )
        if fetch_res.get("status") == "ambiguous":
            fetch_res = {
                "status": "not_found",
                "error": "存在多个同名账号，请重新绑定并指定对应玩家。",
            }
        try:
            doc = profile_service.apply_fetch_result(
                existing,
                nickname=existing.get("nickname"),
                account_id=existing.get("account_id"),
                fetch_result=fetch_res,
                preserve_on_error=True,
                pool=resolved_pool,
                source="amae",
            )
            saved = await store.save_profile(doc, profile_id=profile_id, uid=uid)
            if fetch_res.get("status") == "ok":
                guard = await store.save_profile_cooldown_guard(
                    profile_service.record_amae_fetch_guard(
                        guard,
                        pool=resolved_pool,
                        nickname=saved.get("nickname"),
                        account_id=saved.get("account_id"),
                        fetched_at=saved.get("fetched_at"),
                    ),
                    uid=uid,
                )
            trend = await _load_mortal_trend(store, saved.get("nickname"), pool=resolved_pool, uid=uid)
            cd_fields = _build_cooldown_fields(saved, guard)
            new_rem = profile_service.cooldown_remaining(saved, cd_fields["cooldown_sec"])
            retry_at = profile_service.format_retry_hint(new_rem)[1] if new_rem > 0 else saved.get("retry_after_at")
            return {
                "refreshed": fetch_res.get("status") == "ok",
                "pool": resolved_pool,
                "storage_enabled": True,
                **cd_fields,
                "cooldown_remaining_sec": new_rem,
                "retry_after_sec": new_rem if new_rem > 0 else fetch_res.get("retry_after_sec", 0),
                "retry_at": retry_at,
                "profile": saved,
                "mortal_trend": trend,
                "warning": saved.get("refresh_error") or "",
            }
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    @app.delete("/api/profile")
    async def delete_profile_endpoint(request: Request, pool: str = "pl4"):
        user = await authenticate_user(request)
        resolved_pool, profile_id = _resolve_pool(pool)
        store = _require_storage()
        try:
            deleted = await store.delete_profile(profile_id, uid=user["uid"])
            return {"ok": True, "deleted": deleted, "pool": resolved_pool}
        except Exception as exc:
            logger.error("STORAGE_API exception=%s", type(exc).__name__)
            raise HTTPException(503, "持久化存储暂时不可用，请稍后重试。")

    app.mount("/static", CachedStaticFiles(directory=ROOT / "static"))
    @app.get("/ui/")
    def viewer():
        path = ROOT / "ui/index.html"
        if not path.is_file():
            raise HTTPException(503, "尚未安装复盘界面，请参考 README。")
        html = path.read_text("utf-8").replace(
            "https://unpkg.com/i18next@23.10.0/dist/umd/i18next.min.js",
            "/static/vendor/i18next.min.js").replace('href="/favicon-', 'href="/ui/media/favicon-')
        return HTMLResponse(html, headers={"Content-Security-Policy":
            "default-src 'self'; connect-src blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'"})

    @app.get("/ui/{filename}")
    def viewer_asset(filename: str):
        if filename not in {"index.js", "boot.js", "style.css", "shanten.js",
                            "efficiency.js", "translations.js", "lz-string.min.js"}:
            raise HTTPException(404)
        return FileResponse(ROOT / "ui" / filename)

    app.mount("/ui/media", StaticFiles(directory=ROOT / "ui/media", check_dir=False))
    return app


settings = Settings()
app = create_app(settings)
if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=settings.port)
