"""Replay persistence abstraction supporting none, local filesystem, and GCP backends."""
import asyncio
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import tempfile
import threading

OWNER_UID = "owner"
INVITE_UID_RE = re.compile(r"^u_[0-9a-f]{8}$")
SHANGHAI_TZ = timezone(timedelta(hours=8))
QUOTA_RESET_TEXT = "今日额度已用完，将于次日 00:00（北京时间）重置。"
LAST_USED_THROTTLE_SEC = 300
MAX_INVITE_LABEL_LEN = 48
MAX_NICKNAME_LEN = 16
_NICKNAME_BAD_RE = re.compile("[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")
MAX_DAILY_REVIEW_LIMIT = 1000
MAX_DAILY_LLM_LIMIT = 5000

MATCH_ID_RE = re.compile(r"^[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12}$")
REPLAY_ID_RE = re.compile(
    r"^(?P<match>[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12})_p(?P<actor>[0-3])$"
)
TURN_KEY_RE = re.compile(r"^k(?P<kyoku>\d+)_e(?P<entry>\d+)$")
MISTAKE_ID_RE = re.compile(
    r"^(?P<replay>[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12}_p[0-3])__"
    r"(?P<turn>k\d+_e\d+)$"
)
VALID_GAME_MODES = ("4p_east", "4p_south", "3p_east", "3p_south")
VALID_GRADES = ("brilliant", "good", "inaccuracy", "mistake")
DEFAULT_PROFILE_ID = "default"
VALID_PROFILE_POOLS = ("pl4", "pl3")
PROFILE_POOL_IDS = {"pl4": "default", "pl3": "default_pl3"}
COOLDOWN_GUARD_ID = "_cooldown_guard"
MAX_COOLDOWN_ENTRIES = 32
MAX_GUARD_CACHE_BYTES = 65536
MAX_TAGS = 10
MAX_TAG_LEN = 32
MAX_SOURCE_LOG_IDS = 16
_UNSET = object()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _parse_iso_ts(value) -> float | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def validate_uid(uid: str) -> str:
    if isinstance(uid, str):
        if uid == OWNER_UID or INVITE_UID_RE.match(uid):
            return uid
    raise ValueError("invalid uid")


def validate_invite_label(label) -> str:
    if not isinstance(label, str):
        raise ValueError("label 必须为字符串")
    cleaned = label.strip()
    if not 1 <= len(cleaned) <= MAX_INVITE_LABEL_LEN:
        raise ValueError(f"备注名长度须为 1 至 {MAX_INVITE_LABEL_LEN} 个字符")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValueError("备注名不能包含控制字符")
    return cleaned


def validate_nickname(value) -> str:
    """Validate a user-chosen nickname. Empty/None means clear."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("nickname 必须为字符串")
    cleaned = value.strip()
    if not cleaned:
        return ""
    if len(cleaned) > MAX_NICKNAME_LEN:
        raise ValueError(f"昵称长度须为 1 至 {MAX_NICKNAME_LEN} 个字符")
    if _NICKNAME_BAD_RE.search(cleaned):
        raise ValueError("昵称包含不支持的控制字符")
    return cleaned


def _apply_nickname(doc: dict, nickname) -> None:
    if nickname is _UNSET:
        return
    clean = validate_nickname(nickname)
    if clean:
        doc["nickname"] = clean
    else:
        doc.pop("nickname", None)


def validate_quota_limit(value, name: str, max_val: int) -> int:
    if type(value) is not int or not 0 <= value <= max_val:
        raise ValueError(f"{name} 须为 0 至 {max_val} 的整数")
    return value


def hash_invite_token(token: str) -> str:
    if not isinstance(token, str) or not token.strip():
        raise ValueError("invalid token")
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


def generate_invite_token() -> str:
    return f"mc_{secrets.token_urlsafe(18)}"


def generate_invite_uid() -> str:
    return f"u_{secrets.token_hex(4)}"


def shanghai_date_and_reset(now: datetime | None = None) -> tuple[str, str, int]:
    """Return (YYYY-MM-DD in Asia/Shanghai, next midnight ISO UTC+8, seconds until reset)."""
    current = (now or datetime.now(timezone.utc)).astimezone(SHANGHAI_TZ)
    date_key = current.strftime("%Y-%m-%d")
    next_midnight = (current + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    retry_after = max(1, int((next_midnight - current).total_seconds() + 0.999))
    return date_key, next_midnight.isoformat(), retry_after


def _public_invite_view(doc: dict, usage: dict | None = None) -> dict:
    date_key, reset_at, _ = shanghai_date_and_reset()
    review_limit = int(doc.get("daily_review_limit") or 0)
    llm_limit = int(doc.get("daily_llm_limit") or 0)
    review_used = max(0, int((usage or {}).get("review_used") or 0))
    llm_used = max(0, int((usage or {}).get("llm_used") or 0))
    return {
        "uid": doc.get("uid", ""),
        "label": doc.get("label", ""),
        "nickname": doc.get("nickname", "") or "",
        "enabled": bool(doc.get("enabled", True)),
        "daily_review_limit": review_limit,
        "daily_llm_limit": llm_limit,
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
        "last_used_at": doc.get("last_used_at"),
        "usage_today": {
            "date": date_key,
            "timezone": "Asia/Shanghai",
            "review_used": review_used,
            "review_limit": review_limit,
            "review_remaining": max(0, review_limit - review_used),
            "llm_used": llm_used,
            "llm_limit": llm_limit,
            "llm_remaining": max(0, llm_limit - llm_used),
            "reset_at": reset_at,
        },
    }


def _quota_snapshot(invite_doc: dict, usage_doc: dict | None, date_key: str, reset_at: str) -> dict:
    review_limit = int(invite_doc.get("daily_review_limit") or 0)
    llm_limit = int(invite_doc.get("daily_llm_limit") or 0)
    review_used = max(0, int((usage_doc or {}).get("review_used") or 0))
    llm_used = max(0, int((usage_doc or {}).get("llm_used") or 0))
    return {
        "unlimited": False,
        "date": date_key,
        "timezone": "Asia/Shanghai",
        "review_used": review_used,
        "review_limit": review_limit,
        "review_remaining": max(0, review_limit - review_used),
        "llm_used": llm_used,
        "llm_limit": llm_limit,
        "llm_remaining": max(0, llm_limit - llm_used),
        "reset_at": reset_at,
    }


def _apply_usage_delta(
    invite_doc: dict,
    usage_doc: dict | None,
    *,
    review_delta: int,
    llm_delta: int,
    date_key: str,
    reset_at: str,
    retry_after_sec: int,
) -> dict:
    review_limit = int(invite_doc.get("daily_review_limit") or 0)
    llm_limit = int(invite_doc.get("daily_llm_limit") or 0)
    review_used = max(0, int((usage_doc or {}).get("review_used") or 0))
    llm_used = max(0, int((usage_doc or {}).get("llm_used") or 0))
    if review_delta > 0 and review_used + review_delta > review_limit:
        raise QuotaExceededError(
            kind="review",
            used=review_used,
            limit=review_limit,
            date_key=date_key,
            reset_at=reset_at,
            retry_after_sec=retry_after_sec,
            quota=_quota_snapshot(invite_doc, usage_doc, date_key, reset_at),
        )
    if llm_delta > 0 and llm_used + llm_delta > llm_limit:
        raise QuotaExceededError(
            kind="llm",
            used=llm_used,
            limit=llm_limit,
            date_key=date_key,
            reset_at=reset_at,
            retry_after_sec=retry_after_sec,
            quota=_quota_snapshot(invite_doc, usage_doc, date_key, reset_at),
        )
    new_review = max(0, review_used + review_delta)
    new_llm = max(0, llm_used + llm_delta)
    return {
        "uid": invite_doc.get("uid", ""),
        "date": date_key,
        "review_used": new_review,
        "llm_used": new_llm,
        "updated_at": _now_iso(),
    }


class QuotaExceededError(Exception):
    def __init__(
        self,
        *,
        kind: str,
        used: int,
        limit: int,
        date_key: str,
        reset_at: str,
        retry_after_sec: int,
        quota: dict | None = None,
    ):
        label = "牌谱复盘" if kind == "review" else "AI 教练"
        super().__init__(f"今日{label}额度已用完（{used}/{limit}），将于次日 00:00（北京时间）重置。")
        self.kind = kind
        self.used = used
        self.limit = limit
        self.date_key = date_key
        self.reset_at = reset_at
        self.retry_after_sec = retry_after_sec
        self.quota = quota or {}


def validate_replay_id(replay_id: str) -> tuple[str, int]:
    if isinstance(replay_id, str):
        match = REPLAY_ID_RE.match(replay_id)
        if match:
            return match.group("match"), int(match.group("actor"))
    raise ValueError("invalid replay_id")


def make_replay_id(match_id: str, actor: int) -> str:
    if not isinstance(match_id, str):
        raise ValueError("invalid match_id")
    normalized = match_id.strip().lower()
    if not MATCH_ID_RE.match(normalized):
        raise ValueError("invalid match_id")
    if type(actor) is not int or not 0 <= actor < 4:
        raise ValueError("invalid actor")
    return f"{normalized}_p{actor}"


def make_turn_key(kyoku_index: int, entry_index: int) -> str:
    if type(kyoku_index) is not int or kyoku_index < 0:
        raise ValueError("invalid kyoku_index")
    if type(entry_index) is not int or entry_index < 0:
        raise ValueError("invalid entry_index")
    return f"k{kyoku_index}_e{entry_index}"


def validate_turn_key(turn_key: str) -> tuple[int, int]:
    if isinstance(turn_key, str):
        match = TURN_KEY_RE.match(turn_key)
        if match:
            return int(match.group("kyoku")), int(match.group("entry"))
    raise ValueError("invalid turn_key")


def make_mistake_id(replay_id: str, turn_key: str) -> str:
    validate_replay_id(replay_id)
    validate_turn_key(turn_key)
    return f"{replay_id}__{turn_key}"


def validate_mistake_id(mistake_id: str) -> tuple[str, str]:
    if isinstance(mistake_id, str):
        match = MISTAKE_ID_RE.match(mistake_id)
        if match:
            return match.group("replay"), match.group("turn")
    raise ValueError("invalid mistake_id")


def validate_tags(tags) -> list[str]:
    if not isinstance(tags, list):
        raise ValueError("tags 必须为字符串数组")
    if len(tags) > MAX_TAGS:
        raise ValueError(f"标签数量不能超过 {MAX_TAGS} 个")
    result = []
    seen = set()
    for raw in tags:
        if not isinstance(raw, str):
            raise ValueError("标签必须为字符串")
        tag = raw.strip()
        if not tag or len(tag) > MAX_TAG_LEN:
            raise ValueError(f"单个标签长度须为 1 至 {MAX_TAG_LEN} 个字符")
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in tag):
            raise ValueError("标签不能包含控制字符")
        if tag not in seen:
            seen.add(tag)
            result.append(tag)
    return result


def validate_patch(payload) -> dict:
    if not isinstance(payload, dict) or not payload:
        raise ValueError("请提供需要更新的字段")
    unknown = set(payload) - {"tags", "starred"}
    if unknown:
        raise ValueError("仅支持更新 tags 或 starred 字段")
    patch = {}
    if "starred" in payload:
        if type(payload["starred"]) is not bool:
            raise ValueError("starred 必须为布尔值")
        patch["starred"] = payload["starred"]
    if "tags" in payload:
        patch["tags"] = validate_tags(payload["tags"])
    return patch


def compress_json(obj) -> bytes:
    raw = json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return gzip.compress(raw)


def decompress_json(raw: bytes) -> dict:
    return json.loads(gzip.decompress(raw).decode("utf-8"))


def _build_metadata(
    *,
    replay_id: str,
    match_id: str,
    raw_log_id: str,
    paipu_url: str,
    actor: int,
    game_mode: str,
    paipu: dict,
    summary: dict,
    coach_markdown: str,
    blob_paths: dict,
    existing: dict | None = None,
) -> dict:
    now = _now_iso()
    existing = existing if isinstance(existing, dict) else {}
    sc = paipu.get("sc")
    names = paipu.get("name")
    if isinstance(game_mode, str) and game_mode.startswith("3p_"):
        scores = list(sc[:6:2]) if isinstance(sc, list) and len(sc) >= 6 else []
        players = [str(n) for n in names[:3]] if isinstance(names, list) and len(names) >= 3 else []
    else:
        scores = list(sc[::2]) if isinstance(sc, list) and len(sc) == 8 else []
        players = [str(n) for n in names] if isinstance(names, list) and len(names) == 4 else []
    rule = paipu.get("rule") if isinstance(paipu.get("rule"), dict) else {}
    source_ids = []
    for item in list(existing.get("source_log_ids") or []) + ([raw_log_id] if raw_log_id else []):
        if isinstance(item, str) and item and item not in source_ids:
            source_ids.append(item)
    source_ids = source_ids[-MAX_SOURCE_LOG_IDS:]
    return {
        "replay_id": replay_id,
        "match_id": match_id,
        "paipu_url": paipu_url,
        "actor": actor,
        "game_mode": game_mode,
        "rule_disp": str(rule.get("disp", "")),
        "players": players,
        "scores": scores,
        "summary": summary,
        "coach_markdown": coach_markdown,
        "tags": list(existing.get("tags") or []),
        "starred": bool(existing.get("starred", False)),
        "source_log_ids": source_ids,
        "blobs": blob_paths,
        "created_at": existing.get("created_at") or now,
        "updated_at": now,
    }


def _list_item(meta: dict) -> dict:
    return {
        "replay_id": meta["replay_id"],
        "match_id": meta["match_id"],
        "paipu_url": meta.get("paipu_url", ""),
        "actor": meta["actor"],
        "game_mode": meta.get("game_mode", "4p_south"),
        "rule_disp": meta.get("rule_disp", ""),
        "players": list(meta.get("players") or []),
        "scores": list(meta.get("scores") or []),
        "summary": meta.get("summary"),
        "tags": list(meta.get("tags") or []),
        "starred": bool(meta.get("starred", False)),
        "has_coach_markdown": bool(meta.get("coach_markdown")),
        "created_at": meta.get("created_at", ""),
        "updated_at": meta.get("updated_at", ""),
    }


def _matches_filters(meta: dict, *, starred=None, tag=None, game_mode=None) -> bool:
    if starred is not None and bool(meta.get("starred", False)) != starred:
        return False
    if tag is not None and tag not in (meta.get("tags") or []):
        return False
    if game_mode is not None and meta.get("game_mode") != game_mode:
        return False
    return True


def _matches_mistake_filters(record: dict, *, replay_id=None, grade=None, game_mode=None) -> bool:
    if replay_id is not None and record.get("replay_id") != replay_id:
        return False
    if grade is not None and record.get("grade") != grade:
        return False
    if game_mode is not None and record.get("game_mode") != game_mode:
        return False
    return True


def _merge_mistake_record(record: dict, existing: dict | None) -> dict:
    mistake_id = record.get("mistake_id", "")
    validate_mistake_id(mistake_id)
    now = _now_iso()
    existing = existing if isinstance(existing, dict) else {}
    merged = dict(record)
    merged["created_at"] = existing.get("created_at") or now
    merged["updated_at"] = now
    merged["practice_count"] = int(existing.get("practice_count", merged.get("practice_count", 0)) or 0)
    merged["correct_count"] = int(existing.get("correct_count", merged.get("correct_count", 0)) or 0)
    merged["last_practiced_at"] = existing.get("last_practiced_at", merged.get("last_practiced_at"))
    return merged


def profile_id_for_pool(pool: str = "pl4") -> str:
    if pool not in PROFILE_POOL_IDS:
        raise ValueError("pool 仅支持 pl4 或 pl3")
    return PROFILE_POOL_IDS[pool]


def _validate_profile_id(profile_id: str) -> str:
    if profile_id not in PROFILE_POOL_IDS.values():
        raise ValueError("invalid profile_id")
    return profile_id


def _merge_profile_record(record: dict, existing: dict | None, profile_id: str = DEFAULT_PROFILE_ID) -> dict:
    _validate_profile_id(profile_id)
    now = _now_iso()
    existing = existing if isinstance(existing, dict) else {}
    merged = json.loads(json.dumps(record, ensure_ascii=False, allow_nan=False))
    merged["profile_id"] = profile_id
    merged["bound_at"] = existing.get("bound_at") or merged.get("bound_at") or now
    merged["updated_at"] = now
    return merged


def _trim_timestamp_map(raw_map) -> dict[str, str]:
    if not isinstance(raw_map, dict):
        return {}
    pairs = [
        (str(k), str(v))
        for k, v in raw_map.items()
        if isinstance(k, str) and k and isinstance(v, str) and v
    ]
    pairs.sort(key=lambda kv: kv[1], reverse=True)
    return dict(pairs[:MAX_COOLDOWN_ENTRIES])


def _sanitize_cached_pools(raw_pools) -> dict | None:
    if not isinstance(raw_pools, dict):
        return None
    cleaned: dict = {}
    for pool_key in VALID_PROFILE_POOLS:
        entry = raw_pools.get(pool_key)
        if not isinstance(entry, dict):
            continue
        copy = json.loads(json.dumps(entry, ensure_ascii=False, allow_nan=False))
        copy["recent_matches"] = []
        if isinstance(copy.get("recent_ranks"), list):
            copy["recent_ranks"] = copy["recent_ranks"][:50]
        cleaned[pool_key] = copy
    if not cleaned:
        return None
    encoded = json.dumps(cleaned, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_GUARD_CACHE_BYTES:
        return None
    return cleaned


def _sanitize_cooldown_guard(guard: dict) -> dict:
    raw = guard if isinstance(guard, dict) else {}
    cleaned_pools = _sanitize_cached_pools(raw.get("cached_official_pools"))
    cached_fid = str(raw.get("cached_official_friend_id") or "") if cleaned_pools else ""
    return {
        "last_official_friend_id": str(raw.get("last_official_friend_id") or ""),
        "last_official_bind_at": str(raw.get("last_official_bind_at") or ""),
        "friend_fetched_at": _trim_timestamp_map(raw.get("friend_fetched_at")),
        "amae_fetched_at": _trim_timestamp_map(raw.get("amae_fetched_at")),
        "cached_official_friend_id": cached_fid,
        "cached_official_pools": cleaned_pools,
        "updated_at": _now_iso(),
    }


def _apply_patch(meta: dict, *, tags=_UNSET, starred=_UNSET) -> dict:
    updated = dict(meta)
    if tags is not _UNSET:
        updated["tags"] = validate_tags(tags)
    if starred is not _UNSET:
        if type(starred) is not bool:
            raise ValueError("starred 必须为布尔值")
        updated["starred"] = starred
    updated["updated_at"] = _now_iso()
    return updated


class ReplayStorage:
    enabled: bool = False

    async def get_meta(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        raise NotImplementedError

    async def find_by_log_id(self, match_id: str, raw_log_id: str, *, uid: str = OWNER_UID) -> dict | None:
        if not isinstance(raw_log_id, str) or not raw_log_id:
            return None
        for seat in range(4):
            meta = await self.get_meta(make_replay_id(match_id, seat), uid=uid)
            if meta and raw_log_id in (meta.get("source_log_ids") or []):
                return meta
        return None

    async def get_review(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        raise NotImplementedError

    async def get_paipu(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        raise NotImplementedError

    async def save_replay(
        self,
        *,
        replay_id: str,
        match_id: str,
        raw_log_id: str,
        paipu_url: str,
        actor: int,
        game_mode: str,
        paipu: dict,
        review: dict,
        summary: dict,
        coach_markdown: str,
        uid: str = OWNER_UID,
    ) -> dict:
        raise NotImplementedError

    async def list_replays(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        starred: bool | None = None,
        tag: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        raise NotImplementedError

    async def update_replay(
        self, replay_id: str, *, tags=_UNSET, starred=_UNSET, uid: str = OWNER_UID
    ) -> dict | None:
        raise NotImplementedError

    async def delete_replay(self, replay_id: str, *, uid: str = OWNER_UID) -> bool:
        raise NotImplementedError

    async def get_turn_explanation(
        self, replay_id: str, turn_key: str, *, uid: str = OWNER_UID
    ) -> dict | None:
        raise NotImplementedError

    async def save_turn_explanation(
        self, replay_id: str, turn_key: str, explanation: str, *, uid: str = OWNER_UID
    ) -> dict:
        raise NotImplementedError

    async def save_mistake(self, record: dict, *, uid: str = OWNER_UID) -> dict:
        raise NotImplementedError

    async def get_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> dict | None:
        raise NotImplementedError

    async def list_mistakes(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        replay_id: str | None = None,
        grade: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        raise NotImplementedError

    async def delete_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> bool:
        raise NotImplementedError

    async def record_mistake_practice(
        self, mistake_id: str, *, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        raise NotImplementedError

    async def get_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict | None:
        raise NotImplementedError

    async def save_profile(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict:
        raise NotImplementedError

    async def delete_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> bool:
        raise NotImplementedError

    async def get_profile_cooldown_guard(self, *, uid: str = OWNER_UID) -> dict | None:
        raise NotImplementedError

    async def save_profile_cooldown_guard(self, guard: dict, *, uid: str = OWNER_UID) -> dict:
        raise NotImplementedError

    async def create_invite(
        self, *, label: str, daily_review_limit: int = 5, daily_llm_limit: int = 20
    ) -> dict:
        raise NotImplementedError

    async def get_invite_by_token(self, token: str) -> dict | None:
        raise NotImplementedError

    async def list_invites(self) -> list[dict]:
        raise NotImplementedError

    async def update_invite(
        self,
        uid: str,
        *,
        enabled=_UNSET,
        label=_UNSET,
        daily_review_limit=_UNSET,
        daily_llm_limit=_UNSET,
        nickname=_UNSET,
    ) -> dict | None:
        raise NotImplementedError

    async def set_invite_nickname(self, uid: str, nickname) -> dict | None:
        updated = await self.update_invite(uid, nickname=nickname)
        if updated is None:
            return None
        return {"uid": updated.get("uid", uid), "nickname": updated.get("nickname", "")}

    async def get_daily_quota(self, uid: str) -> dict:
        raise NotImplementedError

    async def consume_daily_quota(
        self, uid: str, *, review_delta: int = 0, llm_delta: int = 0
    ) -> dict:
        raise NotImplementedError


class NullStorage(ReplayStorage):
    enabled = False

    async def get_meta(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def find_by_log_id(self, match_id: str, raw_log_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def get_review(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def get_paipu(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def save_replay(self, **kwargs) -> dict:
        return {}

    async def list_replays(self, **kwargs) -> tuple[list[dict], int]:
        return [], 0

    async def update_replay(
        self, replay_id: str, *, tags=_UNSET, starred=_UNSET, uid: str = OWNER_UID
    ) -> dict | None:
        return None

    async def delete_replay(self, replay_id: str, *, uid: str = OWNER_UID) -> bool:
        return False

    async def get_turn_explanation(
        self, replay_id: str, turn_key: str, *, uid: str = OWNER_UID
    ) -> dict | None:
        return None

    async def save_turn_explanation(
        self, replay_id: str, turn_key: str, explanation: str, *, uid: str = OWNER_UID
    ) -> dict:
        return {}

    async def save_mistake(self, record: dict, *, uid: str = OWNER_UID) -> dict:
        return {}

    async def get_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def list_mistakes(self, **kwargs) -> tuple[list[dict], int]:
        return [], 0

    async def delete_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> bool:
        return False

    async def record_mistake_practice(
        self, mistake_id: str, *, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        return None

    async def get_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict | None:
        return None

    async def save_profile(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict:
        return {}

    async def delete_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> bool:
        return False

    async def get_profile_cooldown_guard(self, *, uid: str = OWNER_UID) -> dict | None:
        return None

    async def save_profile_cooldown_guard(self, guard: dict, *, uid: str = OWNER_UID) -> dict:
        return {}

    async def create_invite(
        self, *, label: str, daily_review_limit: int = 5, daily_llm_limit: int = 20
    ) -> dict:
        raise RuntimeError("storage disabled")

    async def get_invite_by_token(self, token: str) -> dict | None:
        return None

    async def list_invites(self) -> list[dict]:
        return []

    async def update_invite(
        self,
        uid: str,
        *,
        enabled=_UNSET,
        label=_UNSET,
        daily_review_limit=_UNSET,
        daily_llm_limit=_UNSET,
        nickname=_UNSET,
    ) -> dict | None:
        return None

    async def get_daily_quota(self, uid: str) -> dict:
        date_key, reset_at, _ = shanghai_date_and_reset()
        return {
            "unlimited": True,
            "date": date_key,
            "timezone": "Asia/Shanghai",
            "reset_at": reset_at,
        }

    async def consume_daily_quota(
        self, uid: str, *, review_delta: int = 0, llm_delta: int = 0
    ) -> dict:
        return await self.get_daily_quota(uid)


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


class LocalStorage(ReplayStorage):
    enabled = True

    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.meta_dir = self.root / "meta"
        self.blob_dir = self.root / "blobs"
        self.explanations_dir = self.root / "explanations"
        self.mistakes_dir = self.root / "mistakes"
        self.profiles_dir = self.root / "profiles"
        self.invites_dir = self.root / "invites"
        self.invite_tokens_dir = self.invites_dir / "tokens"
        self.invite_index_dir = self.invites_dir / "index"
        self.invite_usage_dir = self.invites_dir / "usage"
        self._quota_lock = threading.Lock()

    def _user_dirs(self, uid: str = OWNER_UID) -> tuple[Path, Path, Path, Path, Path]:
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return (
                self.meta_dir,
                self.blob_dir,
                self.explanations_dir,
                self.mistakes_dir,
                self.profiles_dir,
            )
        base = self.root / "users" / uid
        return (
            base / "meta",
            base / "blobs",
            base / "explanations",
            base / "mistakes",
            base / "profiles",
        )

    def _meta_path(self, replay_id: str, uid: str = OWNER_UID) -> Path:
        validate_replay_id(replay_id)
        meta_dir, *_ = self._user_dirs(uid)
        return meta_dir / f"{replay_id}.json"

    def _blob_rel(self, match_id: str, filename: str, uid: str = OWNER_UID) -> str:
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return f"{match_id}/{filename}"
        return f"users/{uid}/{match_id}/{filename}"

    def _blob_path(self, match_id: str, filename: str, uid: str = OWNER_UID) -> Path:
        _, blob_dir, *_ = self._user_dirs(uid)
        return blob_dir / match_id / filename

    def _read_meta_sync(self, replay_id: str, uid: str = OWNER_UID) -> dict | None:
        path = self._meta_path(replay_id, uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    def _read_blob_sync(self, match_id: str, filename: str, uid: str = OWNER_UID) -> dict | None:
        path = self._blob_path(match_id, filename, uid)
        if not path.is_file():
            return None
        return decompress_json(path.read_bytes())

    async def get_meta(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._read_meta_sync, replay_id, uid)

    async def get_review(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        match_id, actor = validate_replay_id(replay_id)
        return await asyncio.to_thread(self._read_blob_sync, match_id, f"review_p{actor}.json.gz", uid)

    async def get_paipu(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        match_id, _ = validate_replay_id(replay_id)
        return await asyncio.to_thread(self._read_blob_sync, match_id, "paipu.json.gz", uid)

    def _save_sync(
        self,
        replay_id,
        match_id,
        raw_log_id,
        paipu_url,
        actor,
        game_mode,
        paipu,
        review,
        summary,
        coach_markdown,
        uid: str = OWNER_UID,
    ) -> dict:
        checked_match, checked_actor = validate_replay_id(replay_id)
        if checked_match != match_id or checked_actor != actor:
            raise ValueError("replay_id mismatch")
        paipu_name = "paipu.json.gz"
        review_name = f"review_p{actor}.json.gz"
        _atomic_write_bytes(self._blob_path(match_id, paipu_name, uid), compress_json(paipu))
        _atomic_write_bytes(self._blob_path(match_id, review_name, uid), compress_json(review))
        existing = self._read_meta_sync(replay_id, uid)
        meta = _build_metadata(
            replay_id=replay_id,
            match_id=match_id,
            raw_log_id=raw_log_id,
            paipu_url=paipu_url,
            actor=actor,
            game_mode=game_mode,
            paipu=paipu,
            summary=summary,
            coach_markdown=coach_markdown,
            blob_paths={
                "paipu": self._blob_rel(match_id, paipu_name, uid),
                "review": self._blob_rel(match_id, review_name, uid),
            },
            existing=existing,
        )
        encoded = json.dumps(meta, ensure_ascii=False, allow_nan=False).encode("utf-8")
        _atomic_write_bytes(self._meta_path(replay_id, uid), encoded)
        return meta

    async def save_replay(
        self,
        *,
        replay_id: str,
        match_id: str,
        raw_log_id: str,
        paipu_url: str,
        actor: int,
        game_mode: str,
        paipu: dict,
        review: dict,
        summary: dict,
        coach_markdown: str,
        uid: str = OWNER_UID,
    ) -> dict:
        return await asyncio.to_thread(
            self._save_sync,
            replay_id,
            match_id,
            raw_log_id,
            paipu_url,
            actor,
            game_mode,
            paipu,
            review,
            summary,
            coach_markdown,
            uid,
        )

    def _list_sync(
        self, limit, offset, starred, tag, game_mode, uid: str = OWNER_UID
    ) -> tuple[list[dict], int]:
        meta_dir, *_ = self._user_dirs(uid)
        if not meta_dir.is_dir():
            return [], 0
        items = []
        for path in meta_dir.glob("*.json"):
            try:
                meta = json.loads(path.read_text("utf-8"))
            except (OSError, ValueError):
                continue
            if _matches_filters(meta, starred=starred, tag=tag, game_mode=game_mode):
                items.append(meta)
        items.sort(key=lambda m: (m.get("created_at", ""), m.get("replay_id", "")), reverse=True)
        total = len(items)
        return [_list_item(m) for m in items[offset:offset + limit]], total

    async def list_replays(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        starred: bool | None = None,
        tag: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        return await asyncio.to_thread(self._list_sync, limit, offset, starred, tag, game_mode, uid)

    def _update_sync(self, replay_id: str, tags, starred, uid: str = OWNER_UID) -> dict | None:
        meta = self._read_meta_sync(replay_id, uid)
        if meta is None:
            return None
        updated = _apply_patch(meta, tags=tags, starred=starred)
        encoded = json.dumps(updated, ensure_ascii=False, allow_nan=False).encode("utf-8")
        _atomic_write_bytes(self._meta_path(replay_id, uid), encoded)
        return updated

    async def update_replay(
        self, replay_id: str, *, tags=_UNSET, starred=_UNSET, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._update_sync, replay_id, tags, starred, uid)

    def _delete_sync(self, replay_id: str, uid: str = OWNER_UID) -> bool:
        match_id, actor = validate_replay_id(replay_id)
        meta_dir, blob_dir, exp_root, *_ = self._user_dirs(uid)
        meta_path = self._meta_path(replay_id, uid)
        if not meta_path.is_file():
            return False
        meta_path.unlink()
        review_path = self._blob_path(match_id, f"review_p{actor}.json.gz", uid)
        if review_path.is_file():
            review_path.unlink()
        exp_dir = exp_root / replay_id
        if exp_dir.is_dir():
            shutil.rmtree(exp_dir, ignore_errors=True)
        has_other = any(
            (meta_dir / f"{match_id}_p{seat}.json").is_file()
            for seat in range(4) if seat != actor
        )
        if not has_other:
            paipu_path = self._blob_path(match_id, "paipu.json.gz", uid)
            if paipu_path.is_file():
                paipu_path.unlink()
            match_dir = blob_dir / match_id
            if match_dir.is_dir():
                try:
                    match_dir.rmdir()
                except OSError:
                    pass
        return True

    async def delete_replay(self, replay_id: str, *, uid: str = OWNER_UID) -> bool:
        return await asyncio.to_thread(self._delete_sync, replay_id, uid)

    def _exp_path(self, replay_id: str, turn_key: str, uid: str = OWNER_UID) -> Path:
        validate_replay_id(replay_id)
        validate_turn_key(turn_key)
        _, _, exp_root, *_ = self._user_dirs(uid)
        return exp_root / replay_id / f"{turn_key}.json"

    def _get_exp_sync(self, replay_id: str, turn_key: str, uid: str = OWNER_UID) -> dict | None:
        path = self._exp_path(replay_id, turn_key, uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    async def get_turn_explanation(
        self, replay_id: str, turn_key: str, *, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._get_exp_sync, replay_id, turn_key, uid)

    def _save_exp_sync(
        self, replay_id: str, turn_key: str, explanation: str, uid: str = OWNER_UID
    ) -> dict:
        path = self._exp_path(replay_id, turn_key, uid)
        doc = {
            "replay_id": replay_id,
            "turn_key": turn_key,
            "explanation": explanation,
            "updated_at": _now_iso(),
        }
        _atomic_write_bytes(path, json.dumps(doc, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        return doc

    async def save_turn_explanation(
        self, replay_id: str, turn_key: str, explanation: str, *, uid: str = OWNER_UID
    ) -> dict:
        return await asyncio.to_thread(self._save_exp_sync, replay_id, turn_key, explanation, uid)

    def _mistake_path(self, mistake_id: str, uid: str = OWNER_UID) -> Path:
        validate_mistake_id(mistake_id)
        _, _, _, mistakes_dir, _ = self._user_dirs(uid)
        return mistakes_dir / f"{mistake_id}.json"

    def _save_mistake_sync(self, record: dict, uid: str = OWNER_UID) -> dict:
        path = self._mistake_path(record.get("mistake_id", ""), uid)
        existing = json.loads(path.read_text("utf-8")) if path.is_file() else None
        merged = _merge_mistake_record(record, existing)
        _atomic_write_bytes(path, json.dumps(merged, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        return merged

    async def save_mistake(self, record: dict, *, uid: str = OWNER_UID) -> dict:
        return await asyncio.to_thread(self._save_mistake_sync, record, uid)

    def _get_mistake_sync(self, mistake_id: str, uid: str = OWNER_UID) -> dict | None:
        path = self._mistake_path(mistake_id, uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    async def get_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._get_mistake_sync, mistake_id, uid)

    def _list_mistakes_sync(
        self, limit, offset, replay_id, grade, game_mode, uid: str = OWNER_UID
    ) -> tuple[list[dict], int]:
        _, _, _, mistakes_dir, _ = self._user_dirs(uid)
        if not mistakes_dir.is_dir():
            return [], 0
        items = []
        for path in mistakes_dir.glob("*.json"):
            try:
                rec = json.loads(path.read_text("utf-8"))
            except (OSError, ValueError):
                continue
            if _matches_mistake_filters(rec, replay_id=replay_id, grade=grade, game_mode=game_mode):
                items.append(rec)
        items.sort(key=lambda m: (m.get("created_at", ""), m.get("mistake_id", "")), reverse=True)
        total = len(items)
        return items[offset:offset + limit], total

    async def list_mistakes(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        replay_id: str | None = None,
        grade: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        return await asyncio.to_thread(
            self._list_mistakes_sync, limit, offset, replay_id, grade, game_mode, uid
        )

    def _delete_mistake_sync(self, mistake_id: str, uid: str = OWNER_UID) -> bool:
        path = self._mistake_path(mistake_id, uid)
        if not path.is_file():
            return False
        path.unlink()
        return True

    async def delete_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> bool:
        return await asyncio.to_thread(self._delete_mistake_sync, mistake_id, uid)

    def _record_mistake_practice_sync(
        self, mistake_id: str, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        if type(correct) is not bool:
            raise ValueError("correct 必须为布尔值")
        path = self._mistake_path(mistake_id, uid)
        if not path.is_file():
            return None
        rec = json.loads(path.read_text("utf-8"))
        now = _now_iso()
        rec["practice_count"] = int(rec.get("practice_count") or 0) + 1
        rec["correct_count"] = int(rec.get("correct_count") or 0) + (1 if correct else 0)
        rec["last_practiced_at"] = now
        rec["updated_at"] = now
        _atomic_write_bytes(path, json.dumps(rec, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        return rec

    async def record_mistake_practice(
        self, mistake_id: str, *, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._record_mistake_practice_sync, mistake_id, correct, uid)

    def _profile_path(self, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID) -> Path:
        _validate_profile_id(profile_id)
        *_, profiles_dir = self._user_dirs(uid)
        return profiles_dir / f"{profile_id}.json"

    def _get_profile_sync(self, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID) -> dict | None:
        path = self._profile_path(profile_id, uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    async def get_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._get_profile_sync, profile_id, uid)

    def _save_profile_sync(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID
    ) -> dict:
        path = self._profile_path(profile_id, uid)
        existing = json.loads(path.read_text("utf-8")) if path.is_file() else None
        merged = _merge_profile_record(record, existing, profile_id)
        _atomic_write_bytes(path, json.dumps(merged, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        return merged

    async def save_profile(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict:
        return await asyncio.to_thread(self._save_profile_sync, record, profile_id, uid)

    def _delete_profile_sync(self, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID) -> bool:
        path = self._profile_path(profile_id, uid)
        if not path.is_file():
            return False
        path.unlink()
        return True

    async def delete_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> bool:
        return await asyncio.to_thread(self._delete_profile_sync, profile_id, uid)

    def _cooldown_guard_path(self, uid: str = OWNER_UID) -> Path:
        *_, profiles_dir = self._user_dirs(uid)
        return profiles_dir / f"{COOLDOWN_GUARD_ID}.json"

    def _get_cooldown_guard_sync(self, uid: str = OWNER_UID) -> dict | None:
        path = self._cooldown_guard_path(uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    async def get_profile_cooldown_guard(self, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._get_cooldown_guard_sync, uid)

    def _save_cooldown_guard_sync(self, guard: dict, uid: str = OWNER_UID) -> dict:
        cleaned = _sanitize_cooldown_guard(guard)
        _atomic_write_bytes(
            self._cooldown_guard_path(uid),
            json.dumps(cleaned, ensure_ascii=False, allow_nan=False).encode("utf-8"),
        )
        return cleaned

    async def save_profile_cooldown_guard(self, guard: dict, *, uid: str = OWNER_UID) -> dict:
        return await asyncio.to_thread(self._save_cooldown_guard_sync, guard, uid)

    def _invite_token_path(self, uid: str) -> Path:
        if not INVITE_UID_RE.match(uid):
            raise ValueError("invalid invite uid")
        return self.invite_tokens_dir / f"{uid}.json"

    def _invite_index_path(self, token_hash: str) -> Path:
        return self.invite_index_dir / f"{token_hash}.json"

    def _invite_usage_path(self, uid: str, date_key: str) -> Path:
        if not INVITE_UID_RE.match(uid):
            raise ValueError("invalid invite uid")
        return self.invite_usage_dir / f"{uid}_{date_key}.json"

    def _read_invite_doc_sync(self, uid: str) -> dict | None:
        path = self._invite_token_path(uid)
        if not path.is_file():
            return None
        return json.loads(path.read_text("utf-8"))

    def _read_usage_doc_sync(self, uid: str, date_key: str) -> dict | None:
        path = self._invite_usage_path(uid, date_key)
        if not path.is_file():
            return None
        try:
            return json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return None

    def _create_invite_sync(self, label: str, daily_review_limit: int, daily_llm_limit: int) -> dict:
        clean_label = validate_invite_label(label)
        review_lim = validate_quota_limit(daily_review_limit, "daily_review_limit", MAX_DAILY_REVIEW_LIMIT)
        llm_lim = validate_quota_limit(daily_llm_limit, "daily_llm_limit", MAX_DAILY_LLM_LIMIT)
        uid = generate_invite_uid()
        while self._invite_token_path(uid).exists():
            uid = generate_invite_uid()
        token = generate_invite_token()
        token_hash = hash_invite_token(token)
        now = _now_iso()
        doc = {
            "uid": uid,
            "token_hash": token_hash,
            "label": clean_label,
            "enabled": True,
            "daily_review_limit": review_lim,
            "daily_llm_limit": llm_lim,
            "created_at": now,
            "updated_at": now,
            "last_used_at": None,
        }
        idx = {"kind": "hash_index", "uid": uid, "created_at": now}
        _atomic_write_bytes(
            self._invite_token_path(uid),
            json.dumps(doc, ensure_ascii=False, allow_nan=False).encode("utf-8"),
        )
        _atomic_write_bytes(
            self._invite_index_path(token_hash),
            json.dumps(idx, ensure_ascii=False, allow_nan=False).encode("utf-8"),
        )
        pub = _public_invite_view(doc, None)
        pub["token"] = token
        return pub

    async def create_invite(
        self, *, label: str, daily_review_limit: int = 5, daily_llm_limit: int = 20
    ) -> dict:
        return await asyncio.to_thread(
            self._create_invite_sync, label, daily_review_limit, daily_llm_limit
        )

    def _get_invite_by_token_sync(self, token: str) -> dict | None:
        try:
            token_hash = hash_invite_token(token)
        except ValueError:
            return None
        idx_path = self._invite_index_path(token_hash)
        if not idx_path.is_file():
            return None
        try:
            idx = json.loads(idx_path.read_text("utf-8"))
            uid = idx.get("uid", "")
            doc = self._read_invite_doc_sync(uid)
        except (OSError, ValueError):
            return None
        if not isinstance(doc, dict):
            return None
        stored_hash = doc.get("token_hash", "")
        if not isinstance(stored_hash, str) or not secrets.compare_digest(stored_hash, token_hash):
            return None
        now_ts = datetime.now(timezone.utc).timestamp()
        last_ts = _parse_iso_ts(doc.get("last_used_at"))
        if last_ts is None or (now_ts - last_ts) >= LAST_USED_THROTTLE_SEC:
            doc["last_used_at"] = _now_iso()
            with self._quota_lock:
                _atomic_write_bytes(
                    self._invite_token_path(uid),
                    json.dumps(doc, ensure_ascii=False, allow_nan=False).encode("utf-8"),
                )
        return doc

    async def get_invite_by_token(self, token: str) -> dict | None:
        return await asyncio.to_thread(self._get_invite_by_token_sync, token)

    def _list_invites_sync(self) -> list[dict]:
        if not self.invite_tokens_dir.is_dir():
            return []
        date_key, _, _ = shanghai_date_and_reset()
        items = []
        for path in self.invite_tokens_dir.glob("*.json"):
            try:
                doc = json.loads(path.read_text("utf-8"))
            except (OSError, ValueError):
                continue
            if not isinstance(doc, dict) or doc.get("kind") == "hash_index":
                continue
            uid = doc.get("uid", "")
            if not INVITE_UID_RE.match(uid):
                continue
            usage = self._read_usage_doc_sync(uid, date_key)
            items.append(_public_invite_view(doc, usage))
        items.sort(key=lambda m: (m.get("created_at") or "", m.get("uid") or ""), reverse=True)
        return items

    async def list_invites(self) -> list[dict]:
        return await asyncio.to_thread(self._list_invites_sync)

    def _update_invite_sync(self, uid: str, enabled, label, daily_review_limit, daily_llm_limit, nickname=_UNSET) -> dict | None:
        if not isinstance(uid, str) or not INVITE_UID_RE.match(uid):
            raise ValueError("invalid invite uid")
        with self._quota_lock:
            doc = self._read_invite_doc_sync(uid)
            if doc is None:
                return None
            if enabled is not _UNSET:
                if type(enabled) is not bool:
                    raise ValueError("enabled 必须为布尔值")
                doc["enabled"] = enabled
            if label is not _UNSET:
                doc["label"] = validate_invite_label(label)
            _apply_nickname(doc, nickname)
            if daily_review_limit is not _UNSET:
                doc["daily_review_limit"] = validate_quota_limit(
                    daily_review_limit, "daily_review_limit", MAX_DAILY_REVIEW_LIMIT
                )
            if daily_llm_limit is not _UNSET:
                doc["daily_llm_limit"] = validate_quota_limit(
                    daily_llm_limit, "daily_llm_limit", MAX_DAILY_LLM_LIMIT
                )
            doc["updated_at"] = _now_iso()
            _atomic_write_bytes(
                self._invite_token_path(uid),
                json.dumps(doc, ensure_ascii=False, allow_nan=False).encode("utf-8"),
            )
            date_key, _, _ = shanghai_date_and_reset()
            usage = self._read_usage_doc_sync(uid, date_key)
            return _public_invite_view(doc, usage)

    async def update_invite(
        self,
        uid: str,
        *,
        enabled=_UNSET,
        label=_UNSET,
        daily_review_limit=_UNSET,
        daily_llm_limit=_UNSET,
        nickname=_UNSET,
    ) -> dict | None:
        return await asyncio.to_thread(
            self._update_invite_sync, uid, enabled, label, daily_review_limit, daily_llm_limit, nickname
        )

    def _get_daily_quota_sync(self, uid: str) -> dict:
        date_key, reset_at, _ = shanghai_date_and_reset()
        if uid == OWNER_UID:
            return {
                "unlimited": True,
                "date": date_key,
                "timezone": "Asia/Shanghai",
                "reset_at": reset_at,
            }
        doc = self._read_invite_doc_sync(uid)
        if doc is None:
            raise ValueError("invite not found")
        usage = self._read_usage_doc_sync(uid, date_key)
        return _quota_snapshot(doc, usage, date_key, reset_at)

    async def get_daily_quota(self, uid: str) -> dict:
        return await asyncio.to_thread(self._get_daily_quota_sync, uid)

    def _consume_daily_quota_sync(self, uid: str, review_delta: int, llm_delta: int) -> dict:
        date_key, reset_at, retry_after_sec = shanghai_date_and_reset()
        if uid == OWNER_UID:
            return {
                "unlimited": True,
                "date": date_key,
                "timezone": "Asia/Shanghai",
                "reset_at": reset_at,
            }
        with self._quota_lock:
            doc = self._read_invite_doc_sync(uid)
            if doc is None:
                raise ValueError("invite not found")
            usage = self._read_usage_doc_sync(uid, date_key)
            next_usage = _apply_usage_delta(
                doc,
                usage,
                review_delta=review_delta,
                llm_delta=llm_delta,
                date_key=date_key,
                reset_at=reset_at,
                retry_after_sec=retry_after_sec,
            )
            _atomic_write_bytes(
                self._invite_usage_path(uid, date_key),
                json.dumps(next_usage, ensure_ascii=False, allow_nan=False).encode("utf-8"),
            )
            return _quota_snapshot(doc, next_usage, date_key, reset_at)

    async def consume_daily_quota(
        self, uid: str, *, review_delta: int = 0, llm_delta: int = 0
    ) -> dict:
        return await asyncio.to_thread(self._consume_daily_quota_sync, uid, review_delta, llm_delta)


def _is_not_found(exc: Exception) -> bool:
    return type(exc).__name__ == "NotFound" or getattr(exc, "code", None) == 404


class GcpStorage(ReplayStorage):
    enabled = True

    def __init__(self, cfg, firestore_client=None, bucket=None):
        self.prefix = cfg.gcs_prefix.strip("/")
        self.collection_name = cfg.firestore_collection or "replays"
        self.mistakes_collection_name = cfg.firestore_mistakes_collection or "mistakes"
        self.profiles_collection_name = getattr(cfg, "firestore_profiles_collection", "") or "profiles"
        self.invites_collection_name = getattr(cfg, "firestore_invites_collection", "") or "invite_tokens"
        self._quota_lock = threading.Lock()
        self._firestore_mod = None
        if firestore_client is not None and bucket is not None:
            self._firestore = firestore_client
            self._bucket = bucket
            self._desc = "DESCENDING"
            return
        if not cfg.gcs_bucket:
            raise ValueError("STORAGE_BACKEND=gcp 需要配置 GCS_REPLAY_BUCKET")
        from google.cloud import firestore, storage as gcs  # Lazy import for optional dependency.

        project = cfg.gcp_project or None
        self._firestore_mod = firestore
        self._firestore = firestore_client or firestore.Client(
            project=project, database=cfg.firestore_database or "(default)"
        )
        if bucket is not None:
            self._bucket = bucket
        else:
            client = gcs.Client(project=project)
            self._bucket = client.bucket(cfg.gcs_bucket)
        self._desc = firestore.Query.DESCENDING

    def _collection(self, uid: str = OWNER_UID):
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return self._firestore.collection(self.collection_name)
        return self._firestore.collection("users").document(uid).collection(self.collection_name)

    def _mistakes_collection(self, uid: str = OWNER_UID):
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return self._firestore.collection(self.mistakes_collection_name)
        return self._firestore.collection("users").document(uid).collection(self.mistakes_collection_name)

    def _profiles_collection(self, uid: str = OWNER_UID):
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return self._firestore.collection(self.profiles_collection_name)
        return self._firestore.collection("users").document(uid).collection(self.profiles_collection_name)

    def _invites_collection(self):
        return self._firestore.collection(self.invites_collection_name)

    def _exp_doc(self, replay_id: str, turn_key: str, uid: str = OWNER_UID):
        validate_replay_id(replay_id)
        validate_turn_key(turn_key)
        return self._collection(uid).document(replay_id).collection("turn_explanations").document(turn_key)

    def _object_key(self, match_id: str, filename: str, uid: str = OWNER_UID) -> str:
        uid = validate_uid(uid)
        if uid == OWNER_UID:
            return "/".join(part for part in (self.prefix, match_id, filename) if part)
        return "/".join(part for part in (self.prefix, "users", uid, match_id, filename) if part)

    def _read_meta_sync(self, replay_id: str, uid: str = OWNER_UID) -> dict | None:
        validate_replay_id(replay_id)
        snap = self._collection(uid).document(replay_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def _read_blob_sync(self, match_id: str, filename: str, uid: str = OWNER_UID) -> dict | None:
        blob = self._bucket.blob(self._object_key(match_id, filename, uid))
        try:
            if not blob.exists():
                return None
            return decompress_json(blob.download_as_bytes())
        except Exception as exc:
            if _is_not_found(exc):
                return None
            raise

    def _upload_blob_sync(self, key: str, data: bytes) -> None:
        blob = self._bucket.blob(key)
        blob.upload_from_string(data, content_type="application/gzip")

    def _delete_blob_sync(self, key: str) -> None:
        blob = self._bucket.blob(key)
        try:
            blob.delete()
        except Exception as exc:
            if not _is_not_found(exc):
                raise

    async def get_meta(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._read_meta_sync, replay_id, uid)

    async def get_review(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        match_id, actor = validate_replay_id(replay_id)
        return await asyncio.to_thread(self._read_blob_sync, match_id, f"review_p{actor}.json.gz", uid)

    async def get_paipu(self, replay_id: str, *, uid: str = OWNER_UID) -> dict | None:
        match_id, _ = validate_replay_id(replay_id)
        return await asyncio.to_thread(self._read_blob_sync, match_id, "paipu.json.gz", uid)

    def _save_sync(
        self,
        replay_id,
        match_id,
        raw_log_id,
        paipu_url,
        actor,
        game_mode,
        paipu,
        review,
        summary,
        coach_markdown,
        uid: str = OWNER_UID,
    ) -> dict:
        checked_match, checked_actor = validate_replay_id(replay_id)
        if checked_match != match_id or checked_actor != actor:
            raise ValueError("replay_id mismatch")
        paipu_key = self._object_key(match_id, "paipu.json.gz", uid)
        review_key = self._object_key(match_id, f"review_p{actor}.json.gz", uid)
        self._upload_blob_sync(paipu_key, compress_json(paipu))
        self._upload_blob_sync(review_key, compress_json(review))
        doc_ref = self._collection(uid).document(replay_id)
        snap = doc_ref.get()
        existing = snap.to_dict() if snap.exists else None
        meta = _build_metadata(
            replay_id=replay_id,
            match_id=match_id,
            raw_log_id=raw_log_id,
            paipu_url=paipu_url,
            actor=actor,
            game_mode=game_mode,
            paipu=paipu,
            summary=summary,
            coach_markdown=coach_markdown,
            blob_paths={"paipu": paipu_key, "review": review_key},
            existing=existing,
        )
        doc_ref.set(meta)
        return meta

    async def save_replay(
        self,
        *,
        replay_id: str,
        match_id: str,
        raw_log_id: str,
        paipu_url: str,
        actor: int,
        game_mode: str,
        paipu: dict,
        review: dict,
        summary: dict,
        coach_markdown: str,
        uid: str = OWNER_UID,
    ) -> dict:
        return await asyncio.to_thread(
            self._save_sync,
            replay_id,
            match_id,
            raw_log_id,
            paipu_url,
            actor,
            game_mode,
            paipu,
            review,
            summary,
            coach_markdown,
            uid,
        )

    def _list_sync(
        self, limit, offset, starred, tag, game_mode, uid: str = OWNER_UID
    ) -> tuple[list[dict], int]:
        # Single-field order_by avoids requiring Firestore composite indexes.
        query = self._collection(uid).order_by("created_at", direction=self._desc)
        items = []
        for snap in query.stream():
            meta = snap.to_dict()
            if isinstance(meta, dict) and _matches_filters(
                meta, starred=starred, tag=tag, game_mode=game_mode
            ):
                items.append(meta)
        total = len(items)
        return [_list_item(m) for m in items[offset:offset + limit]], total

    async def list_replays(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        starred: bool | None = None,
        tag: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        return await asyncio.to_thread(self._list_sync, limit, offset, starred, tag, game_mode, uid)

    def _update_sync(self, replay_id: str, tags, starred, uid: str = OWNER_UID) -> dict | None:
        validate_replay_id(replay_id)
        doc_ref = self._collection(uid).document(replay_id)
        snap = doc_ref.get()
        if not snap.exists:
            return None
        updated = _apply_patch(snap.to_dict(), tags=tags, starred=starred)
        doc_ref.set(updated)
        return updated

    async def update_replay(
        self, replay_id: str, *, tags=_UNSET, starred=_UNSET, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._update_sync, replay_id, tags, starred, uid)

    def _delete_sync(self, replay_id: str, uid: str = OWNER_UID) -> bool:
        match_id, actor = validate_replay_id(replay_id)
        col = self._collection(uid)
        doc_ref = col.document(replay_id)
        if not doc_ref.get().exists:
            return False
        exp_col = doc_ref.collection("turn_explanations")
        for snap in list(exp_col.stream()):
            exp_col.document(snap.id).delete()
        doc_ref.delete()
        self._delete_blob_sync(self._object_key(match_id, f"review_p{actor}.json.gz", uid))
        has_other = any(
            col.document(f"{match_id}_p{seat}").get().exists
            for seat in range(4) if seat != actor
        )
        if not has_other:
            self._delete_blob_sync(self._object_key(match_id, "paipu.json.gz", uid))
        return True

    async def delete_replay(self, replay_id: str, *, uid: str = OWNER_UID) -> bool:
        return await asyncio.to_thread(self._delete_sync, replay_id, uid)

    def _get_exp_sync(self, replay_id: str, turn_key: str, uid: str = OWNER_UID) -> dict | None:
        snap = self._exp_doc(replay_id, turn_key, uid).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    async def get_turn_explanation(
        self, replay_id: str, turn_key: str, *, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._get_exp_sync, replay_id, turn_key, uid)

    def _save_exp_sync(
        self, replay_id: str, turn_key: str, explanation: str, uid: str = OWNER_UID
    ) -> dict:
        doc = {
            "replay_id": replay_id,
            "turn_key": turn_key,
            "explanation": explanation,
            "updated_at": _now_iso(),
        }
        self._exp_doc(replay_id, turn_key, uid).set(doc)
        return doc

    async def save_turn_explanation(
        self, replay_id: str, turn_key: str, explanation: str, *, uid: str = OWNER_UID
    ) -> dict:
        return await asyncio.to_thread(self._save_exp_sync, replay_id, turn_key, explanation, uid)

    def _save_mistake_sync(self, record: dict, uid: str = OWNER_UID) -> dict:
        mistake_id = record.get("mistake_id", "")
        validate_mistake_id(mistake_id)
        doc_ref = self._mistakes_collection(uid).document(mistake_id)
        snap = doc_ref.get()
        existing = snap.to_dict() if snap.exists else None
        merged = _merge_mistake_record(record, existing)
        doc_ref.set(merged)
        return merged

    async def save_mistake(self, record: dict, *, uid: str = OWNER_UID) -> dict:
        return await asyncio.to_thread(self._save_mistake_sync, record, uid)

    def _get_mistake_sync(self, mistake_id: str, uid: str = OWNER_UID) -> dict | None:
        validate_mistake_id(mistake_id)
        snap = self._mistakes_collection(uid).document(mistake_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    async def get_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._get_mistake_sync, mistake_id, uid)

    def _list_mistakes_sync(
        self, limit, offset, replay_id, grade, game_mode, uid: str = OWNER_UID
    ) -> tuple[list[dict], int]:
        # Single-field order_by avoids requiring Firestore composite indexes.
        query = self._mistakes_collection(uid).order_by("created_at", direction=self._desc)
        items = []
        for snap in query.stream():
            rec = snap.to_dict()
            if isinstance(rec, dict) and _matches_mistake_filters(
                rec, replay_id=replay_id, grade=grade, game_mode=game_mode
            ):
                items.append(rec)
        total = len(items)
        return items[offset:offset + limit], total

    async def list_mistakes(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        replay_id: str | None = None,
        grade: str | None = None,
        game_mode: str | None = None,
        uid: str = OWNER_UID,
    ) -> tuple[list[dict], int]:
        return await asyncio.to_thread(
            self._list_mistakes_sync, limit, offset, replay_id, grade, game_mode, uid
        )

    def _delete_mistake_sync(self, mistake_id: str, uid: str = OWNER_UID) -> bool:
        validate_mistake_id(mistake_id)
        doc_ref = self._mistakes_collection(uid).document(mistake_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.delete()
        return True

    async def delete_mistake(self, mistake_id: str, *, uid: str = OWNER_UID) -> bool:
        return await asyncio.to_thread(self._delete_mistake_sync, mistake_id, uid)

    def _record_mistake_practice_sync(
        self, mistake_id: str, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        if type(correct) is not bool:
            raise ValueError("correct 必须为布尔值")
        validate_mistake_id(mistake_id)
        doc_ref = self._mistakes_collection(uid).document(mistake_id)
        snap = doc_ref.get()
        if not snap.exists:
            return None
        rec = snap.to_dict()
        now = _now_iso()
        rec["practice_count"] = int(rec.get("practice_count") or 0) + 1
        rec["correct_count"] = int(rec.get("correct_count") or 0) + (1 if correct else 0)
        rec["last_practiced_at"] = now
        rec["updated_at"] = now
        doc_ref.set(rec)
        return rec

    async def record_mistake_practice(
        self, mistake_id: str, *, correct: bool, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._record_mistake_practice_sync, mistake_id, correct, uid)

    def _get_profile_sync(self, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID) -> dict | None:
        _validate_profile_id(profile_id)
        snap = self._profiles_collection(uid).document(profile_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    async def get_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict | None:
        return await asyncio.to_thread(self._get_profile_sync, profile_id, uid)

    def _save_profile_sync(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID
    ) -> dict:
        _validate_profile_id(profile_id)
        doc_ref = self._profiles_collection(uid).document(profile_id)
        snap = doc_ref.get()
        existing = snap.to_dict() if snap.exists else None
        merged = _merge_profile_record(record, existing, profile_id)
        doc_ref.set(merged)
        return merged

    async def save_profile(
        self, record: dict, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> dict:
        return await asyncio.to_thread(self._save_profile_sync, record, profile_id, uid)

    def _delete_profile_sync(self, profile_id: str = DEFAULT_PROFILE_ID, uid: str = OWNER_UID) -> bool:
        _validate_profile_id(profile_id)
        doc_ref = self._profiles_collection(uid).document(profile_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.delete()
        return True

    async def delete_profile(
        self, profile_id: str = DEFAULT_PROFILE_ID, *, uid: str = OWNER_UID
    ) -> bool:
        return await asyncio.to_thread(self._delete_profile_sync, profile_id, uid)

    def _get_cooldown_guard_sync(self, uid: str = OWNER_UID) -> dict | None:
        snap = self._profiles_collection(uid).document(COOLDOWN_GUARD_ID).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    async def get_profile_cooldown_guard(self, *, uid: str = OWNER_UID) -> dict | None:
        return await asyncio.to_thread(self._get_cooldown_guard_sync, uid)

    def _save_cooldown_guard_sync(self, guard: dict, uid: str = OWNER_UID) -> dict:
        cleaned = _sanitize_cooldown_guard(guard)
        self._profiles_collection(uid).document(COOLDOWN_GUARD_ID).set(cleaned)
        return cleaned

    async def save_profile_cooldown_guard(self, guard: dict, *, uid: str = OWNER_UID) -> dict:
        return await asyncio.to_thread(self._save_cooldown_guard_sync, guard, uid)

    def _usage_doc_ref(self, uid: str, date_key: str):
        return self._invites_collection().document(uid).collection("daily_usage").document(date_key)

    def _create_invite_sync(self, label: str, daily_review_limit: int, daily_llm_limit: int) -> dict:
        clean_label = validate_invite_label(label)
        review_lim = validate_quota_limit(daily_review_limit, "daily_review_limit", MAX_DAILY_REVIEW_LIMIT)
        llm_lim = validate_quota_limit(daily_llm_limit, "daily_llm_limit", MAX_DAILY_LLM_LIMIT)
        col = self._invites_collection()
        uid = generate_invite_uid()
        while col.document(uid).get().exists:
            uid = generate_invite_uid()
        token = generate_invite_token()
        token_hash = hash_invite_token(token)
        now = _now_iso()
        doc = {
            "uid": uid,
            "token_hash": token_hash,
            "label": clean_label,
            "enabled": True,
            "daily_review_limit": review_lim,
            "daily_llm_limit": llm_lim,
            "created_at": now,
            "updated_at": now,
            "last_used_at": None,
        }
        idx = {"kind": "hash_index", "uid": uid, "created_at": now}
        col.document(uid).set(doc)
        col.document(f"idx_{token_hash}").set(idx)
        pub = _public_invite_view(doc, None)
        pub["token"] = token
        return pub

    async def create_invite(
        self, *, label: str, daily_review_limit: int = 5, daily_llm_limit: int = 20
    ) -> dict:
        return await asyncio.to_thread(
            self._create_invite_sync, label, daily_review_limit, daily_llm_limit
        )

    def _get_invite_by_token_sync(self, token: str) -> dict | None:
        try:
            token_hash = hash_invite_token(token)
        except ValueError:
            return None
        col = self._invites_collection()
        idx_snap = col.document(f"idx_{token_hash}").get()
        if not idx_snap.exists:
            return None
        idx = idx_snap.to_dict()
        uid = idx.get("uid", "") if isinstance(idx, dict) else ""
        if not isinstance(uid, str) or not INVITE_UID_RE.match(uid):
            return None
        doc_ref = col.document(uid)
        doc_snap = doc_ref.get()
        if not doc_snap.exists:
            return None
        doc = doc_snap.to_dict()
        stored_hash = doc.get("token_hash", "") if isinstance(doc, dict) else ""
        if not isinstance(stored_hash, str) or not secrets.compare_digest(stored_hash, token_hash):
            return None
        now_ts = datetime.now(timezone.utc).timestamp()
        last_ts = _parse_iso_ts(doc.get("last_used_at"))
        if last_ts is None or (now_ts - last_ts) >= LAST_USED_THROTTLE_SEC:
            doc["last_used_at"] = _now_iso()
            doc_ref.set(doc)
        return doc

    async def get_invite_by_token(self, token: str) -> dict | None:
        return await asyncio.to_thread(self._get_invite_by_token_sync, token)

    def _list_invites_sync(self) -> list[dict]:
        col = self._invites_collection()
        date_key, _, _ = shanghai_date_and_reset()
        items = []
        for snap in col.stream():
            doc = snap.to_dict()
            if not isinstance(doc, dict) or doc.get("kind") == "hash_index":
                continue
            uid = doc.get("uid", "")
            if not isinstance(uid, str) or not INVITE_UID_RE.match(uid):
                continue
            usage_snap = self._usage_doc_ref(uid, date_key).get()
            usage = usage_snap.to_dict() if usage_snap.exists else None
            items.append(_public_invite_view(doc, usage))
        items.sort(key=lambda m: (m.get("created_at") or "", m.get("uid") or ""), reverse=True)
        return items

    async def list_invites(self) -> list[dict]:
        return await asyncio.to_thread(self._list_invites_sync)

    def _update_invite_sync(self, uid: str, enabled, label, daily_review_limit, daily_llm_limit, nickname=_UNSET) -> dict | None:
        if not isinstance(uid, str) or not INVITE_UID_RE.match(uid):
            raise ValueError("invalid invite uid")
        doc_ref = self._invites_collection().document(uid)
        snap = doc_ref.get()
        if not snap.exists:
            return None
        doc = snap.to_dict()
        if enabled is not _UNSET:
            if type(enabled) is not bool:
                raise ValueError("enabled 必须为布尔值")
            doc["enabled"] = enabled
        if label is not _UNSET:
            doc["label"] = validate_invite_label(label)
        _apply_nickname(doc, nickname)
        if daily_review_limit is not _UNSET:
            doc["daily_review_limit"] = validate_quota_limit(
                daily_review_limit, "daily_review_limit", MAX_DAILY_REVIEW_LIMIT
            )
        if daily_llm_limit is not _UNSET:
            doc["daily_llm_limit"] = validate_quota_limit(
                daily_llm_limit, "daily_llm_limit", MAX_DAILY_LLM_LIMIT
            )
        doc["updated_at"] = _now_iso()
        doc_ref.set(doc)
        date_key, _, _ = shanghai_date_and_reset()
        usage_snap = self._usage_doc_ref(uid, date_key).get()
        usage = usage_snap.to_dict() if usage_snap.exists else None
        return _public_invite_view(doc, usage)

    async def update_invite(
        self,
        uid: str,
        *,
        enabled=_UNSET,
        label=_UNSET,
        daily_review_limit=_UNSET,
        daily_llm_limit=_UNSET,
        nickname=_UNSET,
    ) -> dict | None:
        return await asyncio.to_thread(
            self._update_invite_sync, uid, enabled, label, daily_review_limit, daily_llm_limit, nickname
        )

    def _get_daily_quota_sync(self, uid: str) -> dict:
        date_key, reset_at, _ = shanghai_date_and_reset()
        if uid == OWNER_UID:
            return {
                "unlimited": True,
                "date": date_key,
                "timezone": "Asia/Shanghai",
                "reset_at": reset_at,
            }
        doc_snap = self._invites_collection().document(uid).get()
        if not doc_snap.exists:
            raise ValueError("invite not found")
        usage_snap = self._usage_doc_ref(uid, date_key).get()
        usage = usage_snap.to_dict() if usage_snap.exists else None
        return _quota_snapshot(doc_snap.to_dict(), usage, date_key, reset_at)

    async def get_daily_quota(self, uid: str) -> dict:
        return await asyncio.to_thread(self._get_daily_quota_sync, uid)

    def _consume_daily_quota_sync(self, uid: str, review_delta: int, llm_delta: int) -> dict:
        date_key, reset_at, retry_after_sec = shanghai_date_and_reset()
        if uid == OWNER_UID:
            return {
                "unlimited": True,
                "date": date_key,
                "timezone": "Asia/Shanghai",
                "reset_at": reset_at,
            }
        invite_ref = self._invites_collection().document(uid)
        usage_ref = self._usage_doc_ref(uid, date_key)

        if self._firestore_mod is not None and callable(getattr(self._firestore, "transaction", None)):
            @self._firestore_mod.transactional
            def _tx_apply(transaction):
                inv_snap = invite_ref.get(transaction=transaction)
                if not inv_snap.exists:
                    raise ValueError("invite not found")
                inv_doc = inv_snap.to_dict()
                use_snap = usage_ref.get(transaction=transaction)
                use_doc = use_snap.to_dict() if use_snap.exists else None
                next_usage = _apply_usage_delta(
                    inv_doc,
                    use_doc,
                    review_delta=review_delta,
                    llm_delta=llm_delta,
                    date_key=date_key,
                    reset_at=reset_at,
                    retry_after_sec=retry_after_sec,
                )
                transaction.set(usage_ref, next_usage)
                return _quota_snapshot(inv_doc, next_usage, date_key, reset_at)

            return _tx_apply(self._firestore.transaction())

        if callable(getattr(self._firestore, "run_in_transaction", None)):
            def _fake_tx_apply(transaction):
                inv_snap = invite_ref.get(transaction=transaction)
                if not inv_snap.exists:
                    raise ValueError("invite not found")
                inv_doc = inv_snap.to_dict()
                use_snap = usage_ref.get(transaction=transaction)
                use_doc = use_snap.to_dict() if use_snap.exists else None
                next_usage = _apply_usage_delta(
                    inv_doc,
                    use_doc,
                    review_delta=review_delta,
                    llm_delta=llm_delta,
                    date_key=date_key,
                    reset_at=reset_at,
                    retry_after_sec=retry_after_sec,
                )
                transaction.set(usage_ref, next_usage)
                return _quota_snapshot(inv_doc, next_usage, date_key, reset_at)

            return self._firestore.run_in_transaction(_fake_tx_apply)

        with self._quota_lock:
            inv_snap = invite_ref.get()
            if not inv_snap.exists:
                raise ValueError("invite not found")
            inv_doc = inv_snap.to_dict()
            use_snap = usage_ref.get()
            use_doc = use_snap.to_dict() if use_snap.exists else None
            next_usage = _apply_usage_delta(
                inv_doc,
                use_doc,
                review_delta=review_delta,
                llm_delta=llm_delta,
                date_key=date_key,
                reset_at=reset_at,
                retry_after_sec=retry_after_sec,
            )
            usage_ref.set(next_usage)
            return _quota_snapshot(inv_doc, next_usage, date_key, reset_at)

    async def consume_daily_quota(
        self, uid: str, *, review_delta: int = 0, llm_delta: int = 0
    ) -> dict:
        return await asyncio.to_thread(self._consume_daily_quota_sync, uid, review_delta, llm_delta)


def create_storage(cfg) -> ReplayStorage:
    if cfg.storage_backend == "local":
        return LocalStorage(cfg.storage_dir)
    if cfg.storage_backend == "gcp":
        return GcpStorage(cfg)
    return NullStorage()
