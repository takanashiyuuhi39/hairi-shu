import asyncio
import logging
import re
from urllib.parse import unquote

import httpx

from config import AnalysisError

logger = logging.getLogger(__name__)

LINK = re.compile(
    r"https?://(?:[\w-]+\.)*(?:maj-soul\.com|majsoul\.com|mahjongsoul\.com|"
    r"mahjongsoul\.yostar\.jp|maj-soul\.net|majsoul\.union-game\.com|maj-soul\.cn|"
    r"majsoul\.com\.cn|majsoul\.yostar\.com|mahjongsoul\.game\.yostar\.com|majsoul\.blue-plus\.net)"
    r"(?:/[^?\s]*)?\?(?:[^#\s]*?&)?paipu="
    r"(?P<id>[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12}"
    r"(?:_a?\d+)?(?:_\d+)?)(?![a-z0-9_-])", re.I | re.ASCII
)


MATCH_ID = re.compile(
    r"^(?P<match>[a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12})"
    r"(?:_a?\d+)?(?:_\d+)?$", re.I | re.ASCII
)


def canonical_match_id(log_id):
    if isinstance(log_id, str):
        match = MATCH_ID.match(log_id.strip())
        if match:
            return match.group("match").lower()
    raise AnalysisError("INVALID_LINK", "无效的雀魂牌谱编号。")


def parse_link(raw):
    if isinstance(raw, str) and len(raw) <= 4096:
        match = LINK.search(unquote(raw))
        if match:
            return match[0], match["id"]
    raise AnalysisError("INVALID_LINK", "请粘贴包含 paipu 参数的完整雀魂牌谱链接。")


VARIANT_LABEL = re.compile(
    r"古役|古代役|古典役|役満縛|特殊|特別対局|乱闘|血戦|血战|川麻|"
    r"配牌公開|闇夜|修羅|赤血|明鏡|幻界|龍の割目|ドラさん|喰断無|赤無|无赤"
)
SANMA_LABEL = re.compile(r"(?:^|\b)三|3p|sanma|3-player", re.I)
SOUTH_LABEL = re.compile(r"南\s*喰\s*赤$|(?:South|Hanchan)\s+Red(?: Fives)?$", re.I)
EAST_LABEL = re.compile(r"[東东]\s*喰\s*赤$|(?:East|Tonpuu(?:sen)?)\s+Red(?: Fives)?$", re.I)


def detect_game_mode(rule, details, ratingc=None):
    if not isinstance(rule, dict) or not isinstance(details, dict):
        return None
    label = str(rule.get("disp", "")).strip()
    if VARIANT_LABEL.search(label):
        return None
    if details.get("special") or any(rule.get(k) for k in ("guyi_mode", "open_guyi")):
        return None
    is_3p = (ratingc == "PF3") or bool(SANMA_LABEL.search(label))
    if is_3p:
        if details.get("dora_count") not in (None, 2, 3) or details.get("init_point") not in (None, 35000):
            return None
        if rule.get("aka51", 0) != 0 or rule.get("aka52", 1) != 1 or rule.get("aka53", 1) != 1:
            return None
        if SOUTH_LABEL.search(label):
            return "3p_south" if details.get("mode") in (None, 2, 12) else None
        if EAST_LABEL.search(label):
            return "3p_east" if details.get("mode") in (None, 1, 11) else None
        return None
    if details.get("dora_count") not in (None, 3) or details.get("init_point") not in (None, 25000):
        return None
    # Older converters supply only the display label or three individual red counts.
    if not all(rule.get(k, 1) == 1 for k in ("aka51", "aka52", "aka53")):
        return None
    if SOUTH_LABEL.search(label):
        return "4p_south" if details.get("mode") in (None, 2) else None
    if EAST_LABEL.search(label):
        return "4p_east" if details.get("mode") in (None, 1) else None
    return None


def standard_hanchan(rule, details):
    return detect_game_mode(rule, details) == "4p_south"


def resolve_game_mode(data):
    if not isinstance(data, dict) or not isinstance(data.get("rule"), dict):
        raise AnalysisError("BAD_LOG", "牌谱数据不完整，请检查转换服务。")
    ratingc = data.get("ratingc")
    rule = data["rule"]
    details = data.get("_mjai_rules", {})
    mode = detect_game_mode(rule, details, ratingc=ratingc)
    if mode is None:
        safe_details = details if isinstance(details, dict) else {}
        logger.info(
            "Rejected rule metadata: ratingc=%r disp=%r aka=(%r,%r,%r) mode=%r dora_count=%r init_point=%r special=%r",
            ratingc,
            str(rule.get("disp", ""))[:64],
            rule.get("aka51"),
            rule.get("aka52"),
            rule.get("aka53"),
            safe_details.get("mode"),
            safe_details.get("dora_count"),
            safe_details.get("init_point"),
            safe_details.get("special"),
        )
        raise AnalysisError("RULE", "仅支持标准四人/三人半庄或东风战（常规赤宝），暂不支持古役或特殊规则。")
    if ratingc is not None:
        expected_ratingc = "PF3" if mode.startswith("3p_") else "PF4"
        if ratingc != expected_ratingc:
            logger.info("Rejected mismatched ratingc=%r for mode=%r", ratingc, mode)
            raise AnalysisError("RULE", "仅支持标准四人/三人半庄或东风战（常规赤宝），暂不支持古役或特殊规则。")
    return mode


def resolve_actor(data, actor):
    mode = resolve_game_mode(data)
    nplayers = 3 if mode.startswith("3p_") else 4
    names = data.get("name") or []
    if not data.get("log") or len(names) < nplayers or any(not str(n) for n in names[:nplayers]):
        if not data.get("log") or len(names) < nplayers:
            raise AnalysisError("BAD_LOG", "牌谱数据不完整。")
    if actor is None or actor == -1:
        actor = data.get("_target_actor")
    if type(actor) is not int or not 0 <= actor < nplayers:
        raise AnalysisError("ACTOR", "无法识别玩家，请手动选择起始座位。")
    return actor


async def download(cfg, log_id):
    if not cfg.tensoul_url:
        raise AnalysisError("CONFIG", "尚未配置 tensoul 服务。")
    auth = (cfg.username, cfg.password) if cfg.username else None
    url = cfg.tensoul_url.removesuffix("?id=").rstrip("/")
    if not url.endswith("/convert"):
        url += "/convert"
    try:
        async with asyncio.timeout(48), httpx.AsyncClient(auth=auth, timeout=48) as client:
            response = await client.get(url, params={"id": log_id})
            data = response.json()
            if isinstance(data, dict) and data.get("error"):
                if "1203" in str(data["error"]):
                    raise AnalysisError("NOT_FOUND", "未找到该牌谱，请检查分享链接。")
                raise AnalysisError("TENSOUL", "雀魂牌谱转换失败，请稍后重试。")
            response.raise_for_status()
            return data
    except (TimeoutError, httpx.TimeoutException):
        raise AnalysisError("TENSOUL_TIMEOUT", "下载雀魂牌谱超时，请稍后重试。")
    except (httpx.HTTPError, ValueError):
        raise AnalysisError("TENSOUL", "无法获取雀魂牌谱，请检查链接或稍后重试。")
