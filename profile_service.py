"""Player profile integration with amae-koromo public API and local Mortal trend aggregation."""
import asyncio
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import logging
import math
import re
import time
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

VALID_POOLS = ("pl4", "pl3")
ROUND_END_TYPES = {
    0: "liuju",
    1: "shaoji",
    2: "zimo",
    3: "rong",
    4: "fangchong",
    5: "beizimo",
}
RANK_LEVEL_NAMES = {
    1: "铜之间",
    2: "银之间",
    3: "金之间",
    4: "玉之间",
    5: "王座之间",
}
OFFICIAL_MODES_BY_POOL = {
    "pl4": (1, 2),
    "pl3": (11, 12),
}
_FRIEND_ID_RE = re.compile(r"^\d{6,12}$")
_UUID_RE = re.compile(r"^[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12}$", re.I | re.ASCII)
_AMAE_MODE_LABELS = {
    8: "金东",
    9: "金南",
    11: "玉东",
    12: "玉南",
    15: "王座东",
    16: "王座南",
    21: "三金东",
    22: "三金南",
    23: "三玉东",
    24: "三玉南",
    25: "三王座东",
    26: "三王座南",
}
AMAE_DEFAULT_MODES = "16.12.9.15.11.8"
AMAE_MODES_BY_POOL = {
    "pl4": "16.12.9.15.11.8",
    "pl3": "26.24.22.25.23.21",
}
AMAE_START_MS = 1262304000000
LEVEL_TIERS = {
    101: "初心",
    102: "雀士",
    103: "雀杰",
    104: "雀豪",
    105: "雀圣",
}
TIER_NAMES = {
    1: "初心",
    2: "雀士",
    3: "雀杰",
    4: "雀豪",
    5: "雀圣",
}
_EXTENDED_KEY_MAP = (
    ("和牌率", "win_rate"),
    ("放铳率", "deal_in_rate"),
    ("副露率", "call_rate"),
    ("立直率", "riichi_rate"),
    ("自摸率", "tsumo_rate"),
    ("默听率", "dama_rate"),
    ("流局率", "draw_rate"),
    ("平均打点", "avg_win_score"),
    ("平均铳点", "avg_deal_in_score"),
)
_USER_AGENT = "MahjongSoulAICoach/1.0"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _parse_iso(ts: str | None) -> datetime | None:
    if not isinstance(ts, str) or not ts.strip():
        return None
    raw = ts.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _is_num(val) -> bool:
    return type(val) in (int, float) and math.isfinite(val)


def _num_or_none(val) -> float | None:
    return float(val) if _is_num(val) else None


def resolve_base_url(base_url: str, pool: str = "pl4") -> str:
    """Resolve amae-koromo base URL for pl4 or pl3 from configured base URL."""
    if pool not in VALID_POOLS:
        raise ValueError("pool 仅支持 pl4 或 pl3")
    base = (base_url or "").strip().rstrip("/")
    if pool == "pl3" and base.endswith("/pl4"):
        return base[:-4] + "/pl3"
    if pool == "pl4" and base.endswith("/pl3"):
        return base[:-4] + "/pl4"
    return base


def decode_level(raw_level) -> dict | None:
    """Decode Mahjong Soul 4p (10xxx) or 3p (20xxx) level object or ID."""
    if isinstance(raw_level, dict):
        level_id = raw_level.get("id")
        score = raw_level.get("score")
        delta = raw_level.get("delta")
    elif type(raw_level) is int:
        level_id = raw_level
        score = None
        delta = None
    else:
        return None

    if type(level_id) is not int or level_id <= 0:
        return None

    prefix, rem = divmod(level_id, 10000)
    tier, star = divmod(rem, 100)
    if prefix in (1, 2) and tier in TIER_NAMES and 1 <= star <= 3:
        label = f"{TIER_NAMES[tier]}{star}"
    elif prefix in (1, 2) and tier == 6:
        label = f"魂天Lv{star}" if star >= 1 else "魂天"
    else:
        label = f"段位({level_id})"

    score_num = int(round(score)) if _is_num(score) else None
    delta_num = int(round(delta)) if _is_num(delta) else None
    if _is_num(score) and _is_num(delta):
        pt = int(round(score + delta))
    elif score_num is not None:
        pt = score_num
    else:
        pt = None

    return {
        "id": level_id,
        "label": label,
        "score": score_num,
        "delta": delta_num,
        "pt": pt,
    }


def derive_style_tags(stats: dict | None, pool: str = "pl4") -> list[str]:
    """Derive up to 3 concise Chinese playstyle tags purely from public stats."""
    if not isinstance(stats, dict) or not stats:
        return []
    count = stats.get("count")
    if not _is_num(count) or count < 20:
        return ["样本较少"]

    win = _num_or_none(stats.get("win_rate"))
    deal_in = _num_or_none(stats.get("deal_in_rate"))
    call = _num_or_none(stats.get("call_rate"))
    riichi = _num_or_none(stats.get("riichi_rate"))
    avg_win = _num_or_none(stats.get("avg_win_score"))

    if pool == "pl3":
        diff_th, safe_th, agg_th = 0.16, 0.125, 0.17
        call_hi, call_lo, riichi_menzen, riichi_hi = 0.42, 0.28, 0.24, 0.28
        win_hi, score_hi = 0.31, 8500
    else:
        diff_th, safe_th, agg_th = 0.11, 0.115, 0.155
        call_hi, call_lo, riichi_menzen, riichi_hi = 0.38, 0.25, 0.20, 0.22
        win_hi, score_hi = 0.235, 6800

    tags: list[str] = []
    if win is not None and deal_in is not None and (win - deal_in) >= diff_th:
        tags.append("攻守兼备")
    if deal_in is not None and deal_in <= safe_th:
        tags.append("铁壁避铳")
    elif deal_in is not None and deal_in >= agg_th:
        tags.append("激进对攻")
    if call is not None and call >= call_hi:
        tags.append("副露速攻型")
    elif call is not None and riichi is not None and call <= call_lo and riichi >= riichi_menzen:
        tags.append("门清立直型")
    if riichi is not None and riichi >= riichi_hi:
        tags.append("积极立直")
    if win is not None and win >= win_hi:
        tags.append("高和牌率")
    if avg_win is not None and avg_win >= score_hi:
        tags.append("高打点重炮")

    deduped = list(dict.fromkeys(tags))[:3]
    return deduped or ["均衡稳健型"]


def elapsed_cooldown_remaining(
    ts_iso: str | None, cooldown_sec: int, *, now: datetime | None = None
) -> int:
    """Return remaining cooldown seconds from an ISO timestamp; 0 means allowed."""
    if not ts_iso or cooldown_sec <= 0:
        return 0
    parsed = _parse_iso(ts_iso)
    if parsed is None:
        return 0
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    elapsed = (current - parsed).total_seconds()
    if elapsed < 0:
        return int(cooldown_sec)
    remaining = cooldown_sec - elapsed
    return max(0, int(math.ceil(remaining))) if remaining > 0 else 0


def cooldown_remaining(
    profile: dict | None, cooldown_sec: int, now: datetime | None = None
) -> int:
    """Return remaining refresh cooldown seconds; 0 means refresh is allowed."""
    if not isinstance(profile, dict) or cooldown_sec <= 0:
        return 0
    if profile.get("source_status") != "ok" or not profile.get("stats"):
        return 0
    return elapsed_cooldown_remaining(profile.get("fetched_at"), cooldown_sec, now=now)


def rebind_cooldown_status(
    guard: dict | None, cfg, *, now: datetime | None = None
) -> tuple[int, str | None]:
    """Return (remaining_sec, retry_at_iso) for switching to a different official friend_id."""
    if not isinstance(guard, dict):
        return 0, None
    cd = int(getattr(cfg, "friend_profile_rebind_cooldown_sec", 0))
    rem = elapsed_cooldown_remaining(guard.get("last_official_bind_at"), cd, now=now)
    if rem > 0:
        return rem, format_retry_hint(rem, now=now)[1]
    return 0, None


def check_official_bind_guard(
    guard: dict | None, friend_id: str, cfg, *, now: datetime | None = None
) -> dict:
    """Decide whether an official friend_id bind should be allowed, restored from cache, or blocked."""
    fid = normalize_friend_id(friend_id)
    g = guard if isinstance(guard, dict) else {}
    last_fid = str(g.get("last_official_friend_id") or "")
    if last_fid and last_fid != fid:
        rebind_cd = int(getattr(cfg, "friend_profile_rebind_cooldown_sec", 0))
        rebind_rem = elapsed_cooldown_remaining(g.get("last_official_bind_at"), rebind_cd, now=now)
        if rebind_rem > 0:
            return {"action": "block_rebind", "wait_sec": rebind_rem}

    friend_map = g.get("friend_fetched_at") if isinstance(g.get("friend_fetched_at"), dict) else {}
    same_rem = elapsed_cooldown_remaining(friend_map.get(fid), int(cfg.friend_profile_cooldown_sec), now=now)
    if same_rem > 0:
        cached_pools = g.get("cached_official_pools")
        if g.get("cached_official_friend_id") == fid and isinstance(cached_pools, dict) and cached_pools:
            return {"action": "restore_cache", "wait_sec": same_rem, "pools": cached_pools}
        return {"action": "block_same", "wait_sec": same_rem}

    return {"action": "allow", "wait_sec": 0}


def record_official_fetch_guard(
    guard: dict | None,
    friend_id: str,
    pools: dict,
    *,
    fetched_at: str | None = None,
    is_bind: bool = True,
) -> dict:
    """Return updated cooldown guard state after a successful official friend_id fetch."""
    fid = normalize_friend_id(friend_id)
    ts = fetched_at or _now_iso()
    g = dict(guard) if isinstance(guard, dict) else {}
    friend_map = dict(g.get("friend_fetched_at")) if isinstance(g.get("friend_fetched_at"), dict) else {}
    friend_map[fid] = ts
    g["friend_fetched_at"] = friend_map
    g["cached_official_friend_id"] = fid
    g["cached_official_pools"] = pools
    if is_bind or not g.get("last_official_friend_id"):
        g["last_official_friend_id"] = fid
        g["last_official_bind_at"] = ts
    return g


def amae_guard_keys(pool: str, nickname: str | None, account_id: int | None) -> list[str]:
    """Build normalized guard keys for amae-koromo cooldown anti-bypass checks."""
    keys: list[str] = []
    if type(account_id) is int and account_id > 0:
        keys.append(f"{pool}:id:{account_id}")
    if isinstance(nickname, str) and nickname.strip():
        keys.append(f"{pool}:nick:{nickname.strip().casefold()}")
    return keys


def check_amae_bind_guard(
    guard: dict | None,
    *,
    pool: str,
    nickname: str | None,
    account_id: int | None,
    cfg,
    now: datetime | None = None,
) -> int:
    """Return max remaining cooldown seconds for rebinding an amae-koromo account."""
    if not isinstance(guard, dict):
        return 0
    amae_map = guard.get("amae_fetched_at") if isinstance(guard.get("amae_fetched_at"), dict) else {}
    cd = int(cfg.profile_refresh_cooldown_sec)
    best = 0
    for key in amae_guard_keys(pool, nickname, account_id):
        rem = elapsed_cooldown_remaining(amae_map.get(key), cd, now=now)
        if rem > best:
            best = rem
    return best


def record_amae_fetch_guard(
    guard: dict | None,
    *,
    pool: str,
    nickname: str | None,
    account_id: int | None,
    fetched_at: str | None = None,
) -> dict:
    """Record a successful amae-koromo fetch timestamp in the cooldown guard."""
    ts = fetched_at or _now_iso()
    g = dict(guard) if isinstance(guard, dict) else {}
    amae_map = dict(g.get("amae_fetched_at")) if isinstance(g.get("amae_fetched_at"), dict) else {}
    for key in amae_guard_keys(pool, nickname, account_id):
        amae_map[key] = ts
    g["amae_fetched_at"] = amae_map
    return g


def empty_mortal_trend() -> dict:
    return {
        "scope": "empty",
        "total_replays": 0,
        "matched_replays": 0,
        "sample_count": 0,
        "avg_rating": None,
        "avg_match_rate": None,
        "avg_mistake_rate": None,
        "avg_rank": None,
        "rank_rates": [],
        "recent_ranks": [],
        "recent_10": [],
    }


def _avg_finite(values: list) -> float | None:
    nums = [float(v) for v in values if _is_num(v)]
    if not nums:
        return None
    return sum(nums) / len(nums)


def _aggregate_trend(valid_replays: list[dict], nickname: str | None, *, max_rank: int) -> dict:
    if not valid_replays:
        return empty_mortal_trend()

    norm_nick = nickname.strip().casefold() if isinstance(nickname, str) else ""
    matched: list[dict] = []
    if norm_nick:
        for item in valid_replays:
            players = item.get("players")
            actor = item.get("actor")
            if (
                isinstance(players, list)
                and type(actor) is int
                and 0 <= actor < len(players)
                and isinstance(players[actor], str)
                and players[actor].strip().casefold() == norm_nick
            ):
                matched.append(item)

    if norm_nick and matched:
        scope = "matched"
        pool = matched
    else:
        scope = "all_fallback" if norm_nick else "all"
        pool = valid_replays

    summaries = [r["summary"] for r in pool]
    valid_ranks = [s["rank"] for s in summaries if type(s.get("rank")) is int and 1 <= s["rank"] <= max_rank]
    rank_rates = (
        [round(valid_ranks.count(rank) / len(valid_ranks), 4) for rank in range(1, max_rank + 1)]
        if valid_ranks
        else []
    )
    recent_ranks = [
        item["summary"]["rank"]
        for item in pool[:10]
        if type(item["summary"].get("rank")) is int and 1 <= item["summary"]["rank"] <= max_rank
    ]
    recent_10 = []
    for item in reversed(pool[:10]):
        s = item["summary"]
        recent_10.append({
            "replay_id": item.get("replay_id", ""),
            "created_at": item.get("created_at", ""),
            "rating": _num_or_none(s.get("rating")),
            "rank": s.get("rank") if type(s.get("rank")) is int else None,
            "score": int(s["score"]) if _is_num(s.get("score")) else None,
            "match_rate": _num_or_none(s.get("match_rate")),
            "mistake_rate": _num_or_none(s.get("mistake_rate")),
            "game_mode": item.get("game_mode") or s.get("game_mode") or "4p_south",
        })

    return {
        "scope": scope,
        "total_replays": len(valid_replays),
        "matched_replays": len(matched),
        "sample_count": len(pool),
        "avg_rating": _avg_finite([s.get("rating") for s in summaries]),
        "avg_match_rate": _avg_finite([s.get("match_rate") for s in summaries]),
        "avg_mistake_rate": _avg_finite([s.get("mistake_rate") for s in summaries]),
        "avg_rank": _avg_finite([s.get("rank") for s in summaries if type(s.get("rank")) is int and 1 <= s["rank"] <= max_rank]),
        "rank_rates": rank_rates,
        "recent_ranks": recent_ranks,
        "recent_10": recent_10,
    }


def build_mortal_trend(replays: list[dict], nickname: str | None = None) -> dict:
    """Aggregate local persisted 4-player (4p_south Mortal + 4p_east Mikiri) review trends."""
    valid_replays = [
        r for r in (replays or [])
        if isinstance(r, dict)
        and isinstance(r.get("summary"), dict)
        and (r.get("game_mode") or r["summary"].get("game_mode") or "4p_south") in ("4p_south", "4p_east")
    ]
    return _aggregate_trend(valid_replays, nickname, max_rank=4)


def build_sanma_local_summary(replays: list[dict], nickname: str | None = None) -> dict:
    """Aggregate local persisted 3-player Sanma (3p_south / 3p_east) review summaries."""
    valid_replays = [
        r for r in (replays or [])
        if isinstance(r, dict)
        and isinstance(r.get("summary"), dict)
        and (r.get("game_mode") or r["summary"].get("game_mode")) in ("3p_south", "3p_east")
    ]
    return _aggregate_trend(valid_replays, nickname, max_rank=3)


def parse_retry_after_header(raw_value, default_sec: int = 300) -> int:
    """Parse HTTP Retry-After header (seconds or HTTP-date) clamped to [1, 86400]."""
    if raw_value is None:
        return default_sec
    text = str(raw_value).strip()
    if not text:
        return default_sec
    if text.isdigit():
        return max(1, min(86400, int(text)))
    try:
        dt = parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = (dt.astimezone(timezone.utc) - datetime.now(timezone.utc)).total_seconds()
        return max(1, min(86400, int(math.ceil(delta))))
    except (TypeError, ValueError, OverflowError):
        return default_sec


def format_retry_hint(seconds: int, *, now: datetime | None = None) -> tuple[str, str]:
    """Return (human_chinese_duration, retry_at_utc_iso) for a retry delay in seconds."""
    sec = max(1, int(math.ceil(seconds)))
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    retry_at = (current + timedelta(seconds=sec)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    if sec < 60:
        return f"约 {sec} 秒后", retry_at
    mins = (sec + 59) // 60
    if mins < 60:
        return f"约 {mins} 分钟后", retry_at
    hours, rem_mins = divmod(mins, 60)
    if rem_mins == 0:
        return f"约 {hours} 小时后", retry_at
    return f"约 {hours} 小时 {rem_mins} 分钟后", retry_at


class _AmaeError(Exception):
    def __init__(self, status: str, message: str, *, retry_after_sec: int | None = None, retry_at: str | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.retry_after_sec = retry_after_sec
        self.retry_at = retry_at


_NOT_FOUND_MSG = "未在雀魂牌谱屋查询到该玩家（仅收录金之间及以上公开对局，银之间/友人场不收录）。"
_RATE_LIMIT_MSG = "牌谱屋当前请求受限，请稍后再试。"
_FORBIDDEN_MSG = "牌谱屋当前触发防刷验证，暂无法自动更新，本地 Mortal 趋势不受影响。"
_CAPTCHA_MSG = "牌谱屋返回了验证页面而非数据，暂无法自动更新，本地 Mortal 趋势不受影响。"
_TIMEOUT_MSG = "牌谱屋请求超时，请稍后重试。"
_UNAVAILABLE_MSG = "牌谱屋服务暂不可用，请稍后重试。"


async def _get_json(client: httpx.AsyncClient, url: str, stage: str):
    response = None
    try:
        response = await client.get(url)
    except (TimeoutError, httpx.TimeoutException) as exc:
        logger.warning("AMAE_KOROMO stage=%s status=timeout exception=%s", stage, type(exc).__name__)
        raise _AmaeError("unavailable", _TIMEOUT_MSG) from None
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        logger.warning("AMAE_KOROMO stage=%s status=net_error exception=%s", stage, type(exc).__name__)
        raise _AmaeError("unavailable", _UNAVAILABLE_MSG) from None

    status = response.status_code
    if status == 404:
        logger.warning("AMAE_KOROMO stage=%s status=404", stage)
        raise _AmaeError("not_found", _NOT_FOUND_MSG)
    if status == 429:
        logger.warning("AMAE_KOROMO stage=%s status=429", stage)
        wait_sec = parse_retry_after_header(response.headers.get("retry-after"), default_sec=300)
        phrase, retry_at = format_retry_hint(wait_sec)
        raise _AmaeError(
            "rate_limited",
            f"牌谱屋当前请求受限，请{phrase}重试。",
            retry_after_sec=wait_sec,
            retry_at=retry_at,
        )
    if status == 403:
        logger.warning("AMAE_KOROMO stage=%s status=403", stage)
        raise _AmaeError("blocked", _FORBIDDEN_MSG)
    if status != 200:
        logger.warning("AMAE_KOROMO stage=%s status=%d", stage, status)
        raise _AmaeError("unavailable", _UNAVAILABLE_MSG)

    ctype = (response.headers.get("content-type") or "").lower()
    if "html" in ctype or (ctype and "json" not in ctype):
        logger.warning("AMAE_KOROMO stage=%s status=200 non_json=true", stage)
        raise _AmaeError("blocked", _CAPTCHA_MSG)
    try:
        return response.json()
    except (ValueError, RecursionError):
        logger.warning("AMAE_KOROMO stage=%s status=200 invalid_json=true", stage)
        raise _AmaeError("blocked", _CAPTCHA_MSG) from None


def _candidate_from_item(item: dict) -> dict | None:
    if not isinstance(item, dict):
        return None
    pid = item.get("id")
    nick = item.get("nickname")
    if type(pid) is not int or pid <= 0 or not isinstance(nick, str) or not nick.strip():
        return None
    latest_ts = item.get("latest_timestamp")
    return {
        "account_id": pid,
        "nickname": nick.strip(),
        "level": decode_level(item.get("level")),
        "latest_timestamp": int(latest_ts) if _is_num(latest_ts) else None,
    }


def _parse_stats(base_data: dict, ext_data: dict | None, pool: str = "pl4") -> dict:
    raw_count = base_data.get("count")
    count = int(raw_count) if _is_num(raw_count) and raw_count >= 0 else 0

    expected_len = 3 if pool == "pl3" else 4
    raw_rates = base_data.get("rank_rates")
    rank_rates: list[float] = []
    if isinstance(raw_rates, list) and len(raw_rates) == expected_len and all(_is_num(x) for x in raw_rates):
        rank_rates = [round(float(x), 4) for x in raw_rates]

    avg_rank = _num_or_none(base_data.get("avg_rank"))
    if avg_rank is None and rank_rates:
        avg_rank = sum((idx + 1) * rate for idx, rate in enumerate(rank_rates))

    stats = {
        "count": count,
        "avg_rank": round(avg_rank, 3) if avg_rank is not None else None,
        "rank_rates": rank_rates,
        "negative_rate": round(float(base_data["negative_rate"]), 4)
        if _is_num(base_data.get("negative_rate"))
        else None,
    }

    if isinstance(ext_data, dict):
        for cn_key, en_key in _EXTENDED_KEY_MAP:
            val = ext_data.get(cn_key)
            if not _is_num(val):
                val = ext_data.get(en_key)
            if _is_num(val):
                stats[en_key] = int(round(val)) if en_key.endswith("_score") else round(float(val), 4)
    return stats


def _extract_recent(records_data, account_id: int) -> tuple[list[int], list[dict], str | None]:
    if not isinstance(records_data, list):
        return [], [], None
    ranks: list[int] = []
    matches: list[dict] = []
    found_nick: str | None = None
    for rec in records_data[:10]:
        if not isinstance(rec, dict):
            continue
        players = rec.get("players")
        if not isinstance(players, list):
            players = rec.get("accounts")
        if not isinstance(players, list) or not players:
            continue
        sortable = []
        target_idx = None
        for idx, p in enumerate(players):
            if not isinstance(p, dict):
                continue
            pid = p.get("accountId")
            if type(pid) is not int:
                pid = p.get("uid") if type(p.get("uid")) is int else p.get("id")
            score = p.get("score")
            seat = p.get("seat") if type(p.get("seat")) is int else idx
            sortable.append((idx, float(score) if _is_num(score) else 0.0, seat, p))
            if pid == account_id:
                target_idx = idx
                if found_nick is None and isinstance(p.get("nickname"), str) and p["nickname"].strip():
                    found_nick = p["nickname"].strip()
        if target_idx is None:
            continue
        sortable.sort(key=lambda row: (-row[1], row[2]))
        rank = next((pos + 1 for pos, row in enumerate(sortable) if row[0] == target_idx), None)
        if rank is None:
            continue
        target_player = next(row[3] for row in sortable if row[0] == target_idx)
        target_seat = (
            target_player.get("seat")
            if type(target_player.get("seat")) is int and 0 <= target_player.get("seat") < len(players)
            else target_idx
        )
        raw_uuid = rec.get("uuid")
        uuid_val = (
            raw_uuid.strip().lower()
            if isinstance(raw_uuid, str) and _UUID_RE.match(raw_uuid.strip())
            else None
        )
        score = target_player.get("score")
        grading = target_player.get("gradingScore")
        if not _is_num(grading):
            grading = target_player.get("delta")
        end_time = rec.get("endTime")
        if not _is_num(end_time):
            end_time = rec.get("end_time")
        mode_id = rec.get("modeId")
        if type(mode_id) is not int:
            mode_id = rec.get("mode") if type(rec.get("mode")) is int else None
        ranks.append(rank)
        matches.append({
            "uuid": uuid_val,
            "seat": target_seat,
            "end_time": int(end_time) if _is_num(end_time) else None,
            "mode": mode_id,
            "mode_label": _AMAE_MODE_LABELS.get(mode_id, ""),
            "rank": rank,
            "score": int(round(score)) if _is_num(score) else None,
            "grading_score": int(round(grading)) if _is_num(grading) else None,
        })
    return ranks, matches, found_nick


async def _fetch_amae_recent_matches(
    cfg,
    account_id: int,
    pool: str,
    *,
    now_ms: int | None = None,
) -> list[dict]:
    """Best-effort side-fetch of recent public gold/jade/throne match UUIDs from amae-koromo."""
    base_raw = (getattr(cfg, "amae_koromo_base_url", "") or "").strip()
    if not base_raw or pool not in VALID_POOLS or type(account_id) is not int or account_id <= 0:
        return []
    try:
        base = resolve_base_url(base_raw, pool)
        modes = AMAE_MODES_BY_POOL[pool]
        end_ms = int(now_ms) if now_ms is not None else int(time.time() * 1000)
        rec_url = (
            f"{base}/player_records/{account_id}/{end_ms}/{AMAE_START_MS}"
            f"?limit=10&mode={modes}&descending=true"
        )
        timeout = min(float(getattr(cfg, "profile_http_timeout", 6.0)), 6.0)
        headers = {"Accept": "application/json", "User-Agent": _USER_AGENT}
        async with httpx.AsyncClient(timeout=timeout, headers=headers) as client:
            rec_data = await _get_json(client, rec_url, "official_side_records")
        _, matches, _ = _extract_recent(rec_data, account_id)
        return matches
    except Exception:
        # Silently degrade to empty list; never break official full-rank stats.
        return []


async def fetch_external_profile(
    cfg,
    *,
    nickname: str | None = None,
    account_id: int | None = None,
    pool: str = "pl4",
    now_ms: int | None = None,
) -> dict:
    """Fetch public 4p or 3p Mahjong Soul profile snapshot from amae-koromo."""
    base = resolve_base_url(cfg.amae_koromo_base_url, pool)
    modes = AMAE_MODES_BY_POOL[pool]
    end_ms = int(now_ms) if now_ms is not None else int(time.time() * 1000)
    resolved_id = account_id
    resolved_nick = nickname.strip() if isinstance(nickname, str) and nickname.strip() else None
    search_level = None

    headers = {"Accept": "application/json", "User-Agent": _USER_AGENT}
    try:
        async with httpx.AsyncClient(timeout=cfg.profile_http_timeout, headers=headers) as client:
            if resolved_id is None:
                if not resolved_nick:
                    return {"status": "not_found", "error": _NOT_FOUND_MSG}
                search_url = f"{base}/search_player/{quote(resolved_nick, safe='')}?limit=9&tag=all"
                raw_results = await _get_json(client, search_url, "search")
                if not isinstance(raw_results, list) or not raw_results:
                    return {"status": "not_found", "error": _NOT_FOUND_MSG}
                candidates = [c for item in raw_results if (c := _candidate_from_item(item)) is not None][:9]
                if not candidates:
                    return {"status": "not_found", "error": _NOT_FOUND_MSG}
                exact = [c for c in candidates if c["nickname"].casefold() == resolved_nick.casefold()]
                if len(exact) == 1:
                    chosen = exact[0]
                elif len(candidates) == 1:
                    chosen = candidates[0]
                else:
                    return {"status": "ambiguous", "candidates": candidates}
                resolved_id = chosen["account_id"]
                resolved_nick = chosen["nickname"]
                search_level = chosen["level"]

            stats_url = (
                f"{base}/player_stats/{resolved_id}/{AMAE_START_MS}/{end_ms}?mode={modes}"
            )
            stats_raw = await _get_json(client, stats_url, "stats")
            if not isinstance(stats_raw, dict) or not _is_num(stats_raw.get("count")) or stats_raw["count"] <= 0:
                return {"status": "not_found", "error": _NOT_FOUND_MSG}

            ext_raw = None
            ext_url = (
                f"{base}/player_extended_stats/{resolved_id}/{AMAE_START_MS}/{end_ms}"
                f"?mode={modes}"
            )
            try:
                ext_data = await _get_json(client, ext_url, "extended_stats")
                if isinstance(ext_data, dict):
                    ext_raw = ext_data
            except _AmaeError as exc:
                if exc.status in ("rate_limited", "blocked") or exc.message == _TIMEOUT_MSG:
                    raise

            records_raw = None
            rec_url = (
                f"{base}/player_records/{resolved_id}/{end_ms}/{AMAE_START_MS}"
                f"?limit=10&mode={modes}&descending=true"
            )
            try:
                rec_data = await _get_json(client, rec_url, "records")
                if isinstance(rec_data, list):
                    records_raw = rec_data
            except _AmaeError as exc:
                if exc.status in ("rate_limited", "blocked") or exc.message == _TIMEOUT_MSG:
                    raise

    except _AmaeError as exc:
        out = {"status": exc.status, "error": exc.message}
        if exc.retry_after_sec is not None:
            out["retry_after_sec"] = exc.retry_after_sec
        if exc.retry_at:
            out["retry_at"] = exc.retry_at
        return out

    stats = _parse_stats(stats_raw, ext_raw, pool=pool)
    recent_ranks, recent_matches, rec_nick = _extract_recent(records_raw, resolved_id)
    level = decode_level(stats_raw.get("level")) or search_level
    if not resolved_nick:
        raw_nick = stats_raw.get("nickname")
        if isinstance(raw_nick, str) and raw_nick.strip():
            resolved_nick = raw_nick.strip()
        elif rec_nick:
            resolved_nick = rec_nick

    return {
        "status": "ok",
        "pool": pool,
        "account_id": resolved_id,
        "nickname": resolved_nick,
        "level": level,
        "stats": stats,
        "recent_ranks": recent_ranks,
        "recent_matches": recent_matches,
        "style_tags": derive_style_tags(stats, pool=pool),
        "fetched_at": _now_iso(),
    }


def normalize_friend_id(raw) -> str:
    """Validate and normalize a 6-12 digit Mahjong Soul friend ID."""
    val = str(raw).strip() if raw is not None and type(raw) is not bool else ""
    if not _FRIEND_ID_RE.match(val):
        raise ValueError("请输入 6 至 12 位纯数字好友 ID。")
    return val


def decode_friend_id(friend_id: str) -> int:
    """Decode a Mahjong Soul public friend ID into its internal account_id."""
    fid = normalize_friend_id(friend_id)
    v = int(fid) - 10_000_000
    low = v & 67_108_863
    unrot = ((low >> 7) | ((low & 127) << 19)) & 67_108_863
    return (unrot + (v & ~67_108_863)) ^ 6_139_246


def effective_cooldown_sec(profile: dict | None, cfg) -> int:
    """Return cooldown duration appropriate for the profile's data source."""
    if isinstance(profile, dict) and profile.get("source") == "official":
        return int(cfg.friend_profile_cooldown_sec)
    return int(cfg.profile_refresh_cooldown_sec)


def _derive_account_stats_url(tensoul_url: str) -> str:
    base = (tensoul_url or "").strip().removesuffix("?id=").rstrip("/")
    if base.endswith("/convert"):
        base = base[:-8]
    return base + "/account-stats"


def parse_official_mode_group(game_modes: list[dict] | None, *, pool: str) -> dict | None:
    """Aggregate AccountStatisticByGameMode entries for a pool (pl4 or pl3)."""
    if pool not in VALID_POOLS or not isinstance(game_modes, list):
        return None
    allowed_modes = OFFICIAL_MODES_BY_POOL[pool]
    max_rank = 3 if pool == "pl3" else 4
    east_mode = 11 if pool == "pl3" else 1

    game_count = 0
    east_count = 0
    south_count = 0
    pos = [0] * max_rank
    round_count = 0
    dadian_sum = 0.0
    ming_sum = 0
    liqi_sum = 0
    fly_sum = 0
    xun_sum = 0
    end_counts = {k: 0 for k in ROUND_END_TYPES}

    for entry in game_modes:
        if not isinstance(entry, dict):
            continue
        mode = entry.get("mode")
        if mode not in allowed_modes:
            continue
        gc = int(entry.get("game_count_sum") or 0) if _is_num(entry.get("game_count_sum")) else 0
        if gc <= 0:
            continue
        game_count += gc
        if mode == east_mode:
            east_count += gc
        else:
            south_count += gc
        raw_pos = entry.get("game_final_position")
        if isinstance(raw_pos, list):
            for idx in range(min(max_rank, len(raw_pos))):
                if _is_num(raw_pos[idx]):
                    pos[idx] += int(raw_pos[idx])
        round_count += int(entry.get("round_count_sum") or 0) if _is_num(entry.get("round_count_sum")) else 0
        dadian_sum += float(entry.get("dadian_sum") or 0.0) if _is_num(entry.get("dadian_sum")) else 0.0
        ming_sum += int(entry.get("ming_count_sum") or 0) if _is_num(entry.get("ming_count_sum")) else 0
        liqi_sum += int(entry.get("liqi_count_sum") or 0) if _is_num(entry.get("liqi_count_sum")) else 0
        fly_sum += int(entry.get("fly_count") or 0) if _is_num(entry.get("fly_count")) else 0
        xun_sum += int(entry.get("xun_count_sum") or 0) if _is_num(entry.get("xun_count_sum")) else 0
        raw_end = entry.get("round_end")
        if isinstance(raw_end, list):
            for item in raw_end:
                if isinstance(item, dict) and _is_num(item.get("type")) and _is_num(item.get("sum")):
                    t = int(item["type"])
                    if t in end_counts:
                        end_counts[t] += int(item["sum"])

    if game_count <= 0:
        return None

    pos_total = sum(pos)
    rank_rates = [round(c / pos_total, 4) for c in pos] if pos_total > 0 else []
    avg_rank = (
        round(sum((idx + 1) * c for idx, c in enumerate(pos)) / pos_total, 3)
        if pos_total > 0
        else None
    )
    hora_sum = end_counts[2] + end_counts[3]
    stats = {
        "count": game_count,
        "east_count": east_count,
        "south_count": south_count,
        "round_count": round_count,
        "avg_rank": avg_rank,
        "rank_rates": rank_rates,
        "fly_rate": round(fly_sum / game_count, 4),
        "win_rate": round(hora_sum / round_count, 4) if round_count > 0 else None,
        "deal_in_rate": round(end_counts[4] / round_count, 4) if round_count > 0 else None,
        "draw_rate": round(end_counts[0] / round_count, 4) if round_count > 0 else None,
        "call_rate": round(ming_sum / round_count, 4) if round_count > 0 else None,
        "riichi_rate": round(liqi_sum / round_count, 4) if round_count > 0 else None,
        "tsumo_rate": round(end_counts[2] / hora_sum, 4) if hora_sum > 0 else None,
        "avg_win_score": int(round(dadian_sum / hora_sum)) if hora_sum > 0 else None,
        "avg_win_turn": round(xun_sum / hora_sum, 2) if hora_sum > 0 else None,
        "negative_rate": None,
        "round_end_counts": {ROUND_END_TYPES[k]: end_counts[k] for k in ROUND_END_TYPES},
    }
    stats["style_tags"] = derive_style_tags(stats, pool=pool)
    return stats


def _extract_official_recent_ranks(stat_data: list | None, *, pool: str) -> list[int]:
    if not isinstance(stat_data, list):
        return []
    max_rank = 3 if pool == "pl3" else 4
    expected_cat = 2 if pool == "pl3" else 1
    candidates: list[int] = []
    fallback: list[int] = []
    for item in stat_data:
        if not isinstance(item, dict):
            continue
        stat = item.get("statistic")
        if not isinstance(stat, dict):
            continue
        recent = stat.get("recent_10_game_result")
        if not isinstance(recent, list):
            continue
        ranks = [
            int(r["rank"])
            for r in recent
            if isinstance(r, dict) and _is_num(r.get("rank")) and 1 <= int(r["rank"]) <= max_rank
        ]
        if not ranks:
            continue
        if item.get("mahjong_category") == expected_cat:
            candidates.extend(ranks)
        elif not fallback:
            fallback = ranks
    return (candidates or fallback)[:50]


def parse_official_statistics(raw: dict) -> dict:
    """Parse sanitized /account-stats payload into pl4 and pl3 profile snapshots."""
    if not isinstance(raw, dict):
        raise ValueError("无效的官方统计数据。")
    account_id = raw.get("account_id") if type(raw.get("account_id")) is int and raw["account_id"] > 0 else None
    friend_id = raw.get("friend_id")
    friend_id = str(friend_id).strip() if isinstance(friend_id, str) and friend_id.strip() else None
    nickname = raw.get("nickname").strip() if isinstance(raw.get("nickname"), str) else ""
    dd = raw.get("detail_data") if isinstance(raw.get("detail_data"), dict) else {}
    rank_total = (dd.get("rank_statistic") or {}).get("total_statistic") or {}
    all_level_modes = ((rank_total.get("all_level_statistic") or {}).get("game_mode")) or []
    level_list = rank_total.get("level_data_list") if isinstance(rank_total.get("level_data_list"), list) else []
    friend_modes = ((dd.get("friend_room_statistic") or {}).get("game_mode")) or []
    stat_data = raw.get("statistic_data") if isinstance(raw.get("statistic_data"), list) else []
    fetched_at = _now_iso()

    pools: dict[str, dict] = {}
    for pool in VALID_POOLS:
        scopes: dict[str, dict] = {}
        all_stats = parse_official_mode_group(all_level_modes, pool=pool)
        if all_stats:
            scopes["rank_all"] = {"key": "rank_all", "label": "段位总览", **all_stats}
        for lv in level_list:
            if not isinstance(lv, dict) or not _is_num(lv.get("rank_level")):
                continue
            rl = int(lv["rank_level"])
            if rl not in RANK_LEVEL_NAMES:
                continue
            lv_modes = ((lv.get("statistic") or {}).get("game_mode")) or []
            parsed = parse_official_mode_group(lv_modes, pool=pool)
            if parsed:
                key = f"room_{rl}"
                scopes[key] = {"key": key, "label": RANK_LEVEL_NAMES[rl], **parsed}
        friend_stats = parse_official_mode_group(friend_modes, pool=pool)
        if friend_stats:
            scopes["friend"] = {"key": "friend", "label": "友人场", **friend_stats}

        default_scope = scopes.get("rank_all") or next(iter(scopes.values()), None)
        level = decode_level(raw.get("level_3p" if pool == "pl3" else "level_4p"))
        recent_ranks = _extract_official_recent_ranks(stat_data, pool=pool)
        pools[pool] = {
            "status": "ok",
            "source": "official",
            "pool": pool,
            "friend_id": friend_id,
            "account_id": account_id,
            "nickname": nickname,
            "level": level,
            "stats": default_scope,
            "scopes": scopes,
            "recent_ranks": recent_ranks,
            "recent_matches": [],
            "style_tags": list(default_scope.get("style_tags") or []) if default_scope else [],
            "fetched_at": fetched_at,
        }
    return pools


_OFFICIAL_NOT_FOUND_MSG = "未在国服查到该好友 ID，请核对 8–9 位数字好友 ID（暂不支持日服/国际服）。"
_OFFICIAL_RATE_LIMIT_MSG = "战绩查询触发频率保护，请 1 分钟后再试。"
_OFFICIAL_TIMEOUT_MSG = "官方战绩查询超时，请稍后重试。"
_OFFICIAL_UNAVAILABLE_MSG = "官方战绩接口暂时不可用，请稍后重试。"


async def fetch_official_profile(
    cfg,
    *,
    friend_id: str | None = None,
    account_id: int | None = None,
) -> dict:
    """Fetch read-only full-rank profile via internal tensoul /account-stats endpoint."""
    if not getattr(cfg, "tensoul_url", ""):
        return {"status": "unavailable", "error": "尚未配置雀魂查询通道（tensoul）。"}
    params: dict[str, str] = {}
    if friend_id:
        try:
            params["friend_id"] = normalize_friend_id(friend_id)
        except ValueError as exc:
            return {"status": "not_found", "error": str(exc)}
    elif type(account_id) is int and account_id > 0:
        params["account_id"] = str(account_id)
    else:
        return {"status": "not_found", "error": "缺少好友 ID 或 account_id。"}

    url = _derive_account_stats_url(cfg.tensoul_url)
    auth = (cfg.username, cfg.password) if getattr(cfg, "username", "") else None
    timeout = max(float(getattr(cfg, "profile_http_timeout", 12.0)), 20.0)
    try:
        async with httpx.AsyncClient(auth=auth, timeout=timeout) as client:
            response = await client.get(url, params=params)
    except (TimeoutError, httpx.TimeoutException) as exc:
        logger.warning("OFFICIAL_STATS status=timeout exception=%s", type(exc).__name__)
        return {"status": "unavailable", "error": _OFFICIAL_TIMEOUT_MSG}
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        logger.warning("OFFICIAL_STATS status=net_error exception=%s", type(exc).__name__)
        return {"status": "unavailable", "error": _OFFICIAL_UNAVAILABLE_MSG}

    if response.status_code == 404:
        logger.warning("OFFICIAL_STATS status=404")
        return {"status": "not_found", "error": _OFFICIAL_NOT_FOUND_MSG}
    if response.status_code == 429:
        logger.warning("OFFICIAL_STATS status=429")
        body_retry = None
        try:
            body_retry = response.json().get("retry_after_sec")
        except (ValueError, AttributeError):
            body_retry = None
        wait_sec = parse_retry_after_header(
            body_retry if body_retry is not None else response.headers.get("retry-after"),
            default_sec=60,
        )
        phrase, retry_at = format_retry_hint(wait_sec)
        return {
            "status": "rate_limited",
            "error": f"战绩查询触发频率保护，请{phrase}重试。",
            "retry_after_sec": wait_sec,
            "retry_at": retry_at,
        }
    if response.status_code != 200:
        logger.warning("OFFICIAL_STATS status=%d", response.status_code)
        return {"status": "unavailable", "error": _OFFICIAL_UNAVAILABLE_MSG}
    try:
        data = response.json()
        pools = parse_official_statistics(data)
    except (ValueError, RecursionError):
        logger.warning("OFFICIAL_STATS status=200 invalid_payload=true")
        return {"status": "unavailable", "error": _OFFICIAL_UNAVAILABLE_MSG}

    # Best-effort side-fetch of recent public gold/jade/throne replay UUIDs from amae-koromo.
    resolved_acc_id = next(
        (p.get("account_id") for p in pools.values() if type(p.get("account_id")) is int and p["account_id"] > 0),
        None,
    )
    if resolved_acc_id:
        results = await asyncio.gather(
            _fetch_amae_recent_matches(cfg, resolved_acc_id, "pl4"),
            _fetch_amae_recent_matches(cfg, resolved_acc_id, "pl3"),
            return_exceptions=True,
        )
        for p_key, res in zip(("pl4", "pl3"), results):
            if p_key in pools and isinstance(res, list):
                pools[p_key]["recent_matches"] = res

    return {"status": "ok", "pools": pools}


def apply_fetch_result(
    existing: dict | None,
    *,
    nickname: str | None,
    account_id: int | None,
    fetch_result: dict,
    preserve_on_error: bool,
    pool: str = "pl4",
    source: str | None = None,
    friend_id: str | None = None,
) -> dict:
    """Build the profile document to persist after a bind or refresh fetch."""
    base = dict(existing) if (preserve_on_error and isinstance(existing, dict)) else {}
    status = str(fetch_result.get("status") or "unavailable")
    resolved_source = fetch_result.get("source") or source or base.get("source") or "amae"
    resolved_friend_id = fetch_result.get("friend_id") or friend_id or base.get("friend_id") or None
    if status == "ok":
        doc = {
            **base,
            "pool": pool,
            "source": resolved_source,
            "account_id": fetch_result.get("account_id") if type(fetch_result.get("account_id")) is int else account_id,
            "nickname": fetch_result.get("nickname") or nickname or base.get("nickname") or "",
            "fetched_at": fetch_result.get("fetched_at") or _now_iso(),
            "source_status": "ok",
            "refresh_error": "",
            "retry_after_at": None,
            "level": fetch_result.get("level"),
            "stats": fetch_result.get("stats"),
            "recent_ranks": list(fetch_result.get("recent_ranks") or []),
            "recent_matches": list(fetch_result.get("recent_matches") or []),
            "style_tags": list(fetch_result.get("style_tags") or []),
        }
        if resolved_friend_id:
            doc["friend_id"] = resolved_friend_id
        if isinstance(fetch_result.get("scopes"), dict):
            doc["scopes"] = fetch_result["scopes"]
        elif resolved_source == "amae":
            doc.pop("scopes", None)
        return doc

    error_msg = str(fetch_result.get("error") or _UNAVAILABLE_MSG)
    retry_after_at = fetch_result.get("retry_at") if status == "rate_limited" else None
    if preserve_on_error and isinstance(existing, dict):
        updated = {
            **existing,
            "pool": pool,
            "source": resolved_source,
            "source_status": status,
            "refresh_error": error_msg,
        }
        if retry_after_at:
            updated["retry_after_at"] = retry_after_at
        return updated

    doc = {
        "pool": pool,
        "source": resolved_source,
        "account_id": account_id,
        "nickname": (nickname or "").strip(),
        "fetched_at": None,
        "source_status": status,
        "refresh_error": error_msg,
        "retry_after_at": retry_after_at,
        "level": None,
        "stats": None,
        "recent_ranks": [],
        "recent_matches": [],
        "style_tags": [],
    }
    if resolved_friend_id:
        doc["friend_id"] = resolved_friend_id
    return doc
