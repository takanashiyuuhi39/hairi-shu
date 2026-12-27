"""Mikiri v2613 engine adapter for 4-player East (4p_east) and 3-player Sanma (3p_south/3p_east)."""
import asyncio
from contextlib import suppress
import json
import logging
import math
import os
from pathlib import Path
import re
import signal

from config import AnalysisError

logger = logging.getLogger(__name__)

# Verified against nanomena/mikiri src/mikiri/riichi/projection.cpp:372-428
# and src/mikiri/core/runtime.cpp:946-961 (slot 0: [0..tile_keys), slot 1: red_tile_rows).
MIKIRI_4P_PHYSICAL_TILES = (
    "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m",
    "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p",
    "1s", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s",
    "E", "S", "W", "N", "P", "F", "C",
    "5mr", "5pr", "5sr",
)
# 3P drops 2m..8m (tile_keys=27, red_tile_rows=[6, 15] -> 5p, 5s).
MIKIRI_3P_PHYSICAL_TILES = (
    "1m", "9m",
    "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p",
    "1s", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s",
    "E", "S", "W", "N", "P", "F", "C",
    "5pr", "5sr",
)
_PHYSICAL_INDEX_4P = {tile: idx for idx, tile in enumerate(MIKIRI_4P_PHYSICAL_TILES)}
_PHYSICAL_INDEX_4P.update({"0m": 34, "0p": 35, "0s": 36})

_PHYSICAL_INDEX_3P = {tile: idx for idx, tile in enumerate(MIKIRI_3P_PHYSICAL_TILES)}
_PHYSICAL_INDEX_3P.update({"0p": 27, "0s": 28})

_TILE_34_LIST = MIKIRI_4P_PHYSICAL_TILES[:34]
_TILE_34_INDEX = {tile: idx for idx, tile in enumerate(_TILE_34_LIST)}
_TENHOU_HONORS = ("E", "S", "W", "N", "P", "F", "C")
_WINDS = ("E", "S", "W", "N")
_DEFAULT_TEMP = 0.005
_MAX_STDERR_BYTES = 65536


def physical_tile_index(code: str, *, is_3p: bool = False) -> int | None:
    """Map MJAI or Tenhou red tile code to Mikiri's 37-element (4p) or 29-element (3p) physical index."""
    if not isinstance(code, str):
        return None
    table = _PHYSICAL_INDEX_3P if is_3p else _PHYSICAL_INDEX_4P
    return table.get(code.strip())


def deaka_tile(code: str) -> str:
    if not isinstance(code, str):
        return ""
    s = code.strip()
    if len(s) == 2 and s[0] == "0" and s[1] in "mps":
        return f"5{s[1]}"
    if s.endswith("r") and len(s) == 3:
        return s[:2]
    return s


def normalize_mjai_tile(code: str) -> str:
    if not isinstance(code, str):
        return ""
    s = code.strip()
    if s == "0m":
        return "5mr"
    if s == "0p":
        return "5pr"
    if s == "0s":
        return "5sr"
    return s


def _tile_sort_key(code: str) -> tuple[int, int, str]:
    norm = normalize_mjai_tile(code)
    base = deaka_tile(norm)
    idx = _TILE_34_INDEX.get(base, 99)
    is_red = 1 if norm.endswith("r") and len(norm) == 3 else 0
    return (idx, is_red, norm)


def sort_hand_tiles(tiles: list[str], *, keep_last: bool = False) -> list[str]:
    """Sort hand tiles in standard order (man -> pin -> sou -> honors, red 5 right after normal 5).

    When keep_last=True and len(tiles) >= 2, keeps the rightmost drawn tile separated at the end.
    """
    normalized = [normalize_mjai_tile(t) for t in tiles]
    if keep_last and len(normalized) >= 2:
        standing = sorted(normalized[:-1], key=_tile_sort_key)
        standing.append(normalized[-1])
        return standing
    return sorted(normalized, key=_tile_sort_key)


def _safe_int(val, default: int = 0) -> int:
    try:
        return int(val)
    except (TypeError, ValueError):
        return default


def tenhou_tile_to_mjai(val) -> str:
    """Convert Tenhou6 integer tile code to MJAI tile string."""
    n = int(val)
    if n == 51:
        return "5mr"
    if n == 52:
        return "5pr"
    if n == 53:
        return "5sr"
    if 11 <= n <= 19:
        return f"{n - 10}m"
    if 21 <= n <= 29:
        return f"{n - 20}p"
    if 31 <= n <= 39:
        return f"{n - 30}s"
    if 41 <= n <= 47:
        return _TENHOU_HONORS[n - 41]
    raise ValueError(f"unsupported Tenhou tile code: {val}")


def _try_tenhou_tile_to_mjai(val) -> str | None:
    if val is None or val == 0 or val == "0" or val == "":
        return None
    try:
        return tenhou_tile_to_mjai(val)
    except (TypeError, ValueError):
        return None


def _is_finite_num(v) -> bool:
    return type(v) in (int, float) and math.isfinite(v)


def summarize_tile_danger(
    tile_danger: dict | None, tehai: list[str], *, is_3p: bool = False
) -> dict[str, float]:
    """Compute per-hand-tile danger probability against any opponent from Mikiri tile_danger.

    Safely returns {} if dimensions or distributions do not match the verified 37x3x7 (4p) or 29x2x7 (3p) layout.
    """
    if not isinstance(tile_danger, dict) or not isinstance(tehai, list):
        return {}
    exp_phys = 29 if is_3p else 37
    exp_opps = 2 if is_3p else 3
    phys = tile_danger.get("physical_tiles")
    opps = tile_danger.get("opponents")
    classes = tile_danger.get("classes")
    probs = tile_danger.get("probs")
    if phys != exp_phys or opps != exp_opps or classes != 7 or not isinstance(probs, list):
        return {}
    if len(probs) != exp_phys * exp_opps * 7:
        return {}
    if not all(_is_finite_num(x) and -1e-4 <= float(x) <= 1.0001 for x in probs):
        return {}

    out: dict[str, float] = {}
    seen: set[str] = set()
    stride_tile = opps * classes
    for raw in tehai:
        tile = normalize_mjai_tile(raw)
        if not tile or tile in seen:
            continue
        seen.add(tile)
        idx = physical_tile_index(tile, is_3p=is_3p)
        if idx is None:
            continue
        p_safe_all = 1.0
        valid = True
        for opp in range(opps):
            start = idx * stride_tile + opp * classes
            group = probs[start:start + classes]
            s = sum(float(x) for x in group)
            if not 0.95 <= s <= 1.05:
                valid = False
                break
            p_safe_all *= max(0.0, min(1.0, float(group[0])))
        if valid:
            out[tile] = round(max(0.0, min(1.0, 1.0 - p_safe_all)), 4)
    return out


def _compute_expected_value(value_probs, lo: float = -6.0, hi: float = 9.0) -> float | None:
    if not isinstance(value_probs, list) or len(value_probs) < 2:
        return None
    if not all(_is_finite_num(x) for x in value_probs):
        return None
    total = sum(float(x) for x in value_probs)
    if not 0.95 <= total <= 1.05:
        return None
    step = (hi - lo) / (len(value_probs) - 1)
    ev = sum(float(p) * (lo + i * step) for i, p in enumerate(value_probs))
    return round(ev, 4)


def _parse_call_string(token: str) -> tuple[str, int, list[int], int | None]:
    """Parse Tenhou6 call token ('c'/'p'/'m'/'a'/'k').

    Returns (call_kind, target_rel_4p, consumed_ints, called_int_or_None).
    """
    marker_idx = next((i for i, ch in enumerate(token) if ch in "cpmak"), -1)
    if marker_idx < 0:
        raise ValueError(f"invalid call token: {token}")
    marker = token[marker_idx]
    parts = [int(x) for x in re.findall(r"\d{2}", token)]
    if not parts:
        raise ValueError(f"empty call token: {token}")
    before_count = len(re.findall(r"\d{2}", token[:marker_idx]))
    if marker == "c":
        called = parts[before_count] if before_count < len(parts) else parts[0]
        consumed = [p for i, p in enumerate(parts) if i != before_count]
        return "chi", 3, consumed, called
    if marker == "p":
        called = parts[before_count] if before_count < len(parts) else parts[0]
        consumed = [p for i, p in enumerate(parts) if i != before_count]
        rel = 3 if before_count == 0 else (2 if before_count == 1 else 1)
        return "pon", rel, consumed, called
    if marker == "m":
        called = parts[before_count] if before_count < len(parts) else parts[0]
        consumed = [p for i, p in enumerate(parts) if i != before_count]
        rel = 3 if before_count == 0 else (2 if before_count in (1, 2) else 1)
        return "daiminkan", rel, consumed, called
    if marker == "a":
        return "ankan", 0, parts, None
    added = parts[before_count] if before_count < len(parts) else parts[-1]
    consumed = [p for i, p in enumerate(parts) if i != before_count]
    return "kakan", 0, consumed, added


def _target_seat_from_rel(actor: int, target_rel: int, players: int) -> int:
    if players == 3:
        # tensoul encodes relativeseating with mod-4: 3=kamicha, 1/2=shimocha in 3p.
        return (actor - 1) % 3 if target_rel == 3 else (actor + 1) % 3
    return (actor + target_rel) % 4


def _build_ron_targets(end_info: list) -> set[tuple[int, int]]:
    targets: set[tuple[int, int]] = set()
    if not isinstance(end_info, list) or not end_info or end_info[0] != "和了":
        return targets
    for idx in range(2, len(end_info), 2):
        detail = end_info[idx]
        if isinstance(detail, list) and len(detail) >= 3:
            winner, loser = detail[0], detail[1]
            if type(winner) is int and type(loser) is int and winner != loser:
                targets.add((loser, winner))
    return targets


def _convert_round_to_mjai(rd: list, players: int = 4) -> list[dict]:
    if not isinstance(rd, list) or len(rd) < 17:
        raise ValueError("incomplete Tenhou round")
    meta = rd[0] if isinstance(rd[0], list) and len(rd[0]) >= 3 else [0, 0, 0]
    scores = rd[1] if isinstance(rd[1], list) else [25000] * players
    dora_markers = rd[2] if isinstance(rd[2], list) else []
    wind_idx, kyoku_offset = divmod(_safe_int(meta[0], 0), 4)
    honba = _safe_int(meta[1], 0)
    kyotaku = _safe_int(meta[2], 0)
    oya = kyoku_offset % players
    hands_raw = [rd[4 + 3 * s] if isinstance(rd[4 + 3 * s], list) else [] for s in range(players)]
    draws_raw = [rd[5 + 3 * s] if isinstance(rd[5 + 3 * s], list) else [] for s in range(players)]
    discs_raw = [rd[6 + 3 * s] if isinstance(rd[6 + 3 * s], list) else [] for s in range(players)]
    end_info = rd[16]

    init_dora = _try_tenhou_tile_to_mjai(dora_markers[0]) if dora_markers else None
    if not init_dora:
        raise ValueError("missing initial dora marker")

    events: list[dict] = [{
        "type": "start_kyoku",
        "bakaze": _WINDS[wind_idx % 4],
        "kyoku": kyoku_offset + 1,
        "honba": honba,
        "kyotaku": kyotaku,
        "oya": oya,
        "scores": [_safe_int(x, 25000) for x in scores[:players]],
        "dora_marker": init_dora,
        "tehais": [
            sort_hand_tiles([t for t in (_try_tenhou_tile_to_mjai(x) for x in h) if t])
            for h in hands_raw
        ],
    }]

    draw_idx = [0] * players
    disc_idx = [0] * players
    dora_idx = 1
    pending_dora = 0
    actor = oya
    last_drawn: str | None = None
    pending_riichi_actor: int | None = None
    ron_targets = _build_ron_targets(end_info)
    ron_losers = {loser for loser, _ in ron_targets}

    def reveal_dora():
        nonlocal dora_idx, pending_dora
        while pending_dora > 0 and dora_idx < len(dora_markers):
            dm = _try_tenhou_tile_to_mjai(dora_markers[dora_idx])
            dora_idx += 1
            pending_dora -= 1
            if dm:
                events.append({"type": "dora", "dora_marker": dm})

    max_steps = sum(len(x) for x in draws_raw) + sum(len(x) for x in discs_raw) + 16
    steps = 0
    while steps < max_steps:
        steps += 1
        if draw_idx[actor] >= len(draws_raw[actor]):
            break
        raw_draw = draws_raw[actor][draw_idx[actor]]
        draw_idx[actor] += 1

        if raw_draw is None or raw_draw == 0 or raw_draw == "0" or raw_draw == "":
            continue

        if isinstance(raw_draw, str):
            call_kind, target_rel, consumed_ints, called_int = _parse_call_string(raw_draw)
            if pending_riichi_actor is not None:
                events.append({"type": "reach_accepted", "actor": pending_riichi_actor})
                pending_riichi_actor = None
            target_seat = _target_seat_from_rel(actor, target_rel, players)
            if call_kind in ("chi", "pon"):
                called_tile = _try_tenhou_tile_to_mjai(called_int)
                if not called_tile:
                    break
                events.append({
                    "type": call_kind,
                    "actor": actor,
                    "target": target_seat,
                    "pai": called_tile,
                    "consumed": [tenhou_tile_to_mjai(x) for x in consumed_ints],
                })
                last_drawn = None
            elif call_kind == "daiminkan":
                called_tile = _try_tenhou_tile_to_mjai(called_int)
                if not called_tile:
                    break
                events.append({
                    "type": "daiminkan",
                    "actor": actor,
                    "target": target_seat,
                    "pai": called_tile,
                    "consumed": [tenhou_tile_to_mjai(x) for x in consumed_ints],
                })
                pending_dora += 1
                reveal_dora()
                continue
        else:
            if pending_riichi_actor is not None:
                events.append({"type": "reach_accepted", "actor": pending_riichi_actor})
                pending_riichi_actor = None
            tile = _try_tenhou_tile_to_mjai(raw_draw)
            if not tile:
                continue
            events.append({"type": "tsumo", "actor": actor, "pai": tile})
            last_drawn = tile

        if disc_idx[actor] >= len(discs_raw[actor]):
            break

        # Handle self actions before final discard: ankan, kakan, and 3p kita ("f44").
        ended_on_self_action = False
        while disc_idx[actor] < len(discs_raw[actor]):
            raw_disc = discs_raw[actor][disc_idx[actor]]
            if raw_disc is None or raw_disc == 0 or raw_disc == "0" or raw_disc == "":
                disc_idx[actor] += 1
                continue
            if isinstance(raw_disc, str) and raw_disc.startswith("f"):
                disc_idx[actor] += 1
                events.append({"type": "kita", "actor": actor, "pai": "N"})
                # If ron on kita ended the round, do not pull a replacement draw.
                if all(disc_idx[s] >= len(discs_raw[s]) for s in range(players)) and actor in ron_losers:
                    ended_on_self_action = True
                    break
                if draw_idx[actor] >= len(draws_raw[actor]):
                    ended_on_self_action = True
                    break
                next_draw = draws_raw[actor][draw_idx[actor]]
                draw_idx[actor] += 1
                tile = _try_tenhou_tile_to_mjai(next_draw) if not isinstance(next_draw, str) else None
                if tile:
                    events.append({"type": "tsumo", "actor": actor, "pai": tile})
                    last_drawn = tile
                continue
            if isinstance(raw_disc, str) and ("a" in raw_disc or "k" in raw_disc) and re.search(r"\d{2}", raw_disc):
                disc_idx[actor] += 1
                call_kind, _, consumed_ints, called_int = _parse_call_string(raw_disc)
                if call_kind == "ankan":
                    events.append({
                        "type": "ankan",
                        "actor": actor,
                        "consumed": [tenhou_tile_to_mjai(x) for x in consumed_ints],
                    })
                    pending_dora += 1
                    reveal_dora()
                else:
                    added_tile = _try_tenhou_tile_to_mjai(called_int)
                    if not added_tile:
                        ended_on_self_action = True
                        break
                    events.append({
                        "type": "kakan",
                        "actor": actor,
                        "pai": added_tile,
                        "consumed": [tenhou_tile_to_mjai(x) for x in consumed_ints],
                    })
                    pending_dora += 1
                if all(disc_idx[s] >= len(discs_raw[s]) for s in range(players)) and actor in ron_losers:
                    ended_on_self_action = True
                    break
                if draw_idx[actor] >= len(draws_raw[actor]):
                    ended_on_self_action = True
                    break
                next_draw = draws_raw[actor][draw_idx[actor]]
                draw_idx[actor] += 1
                tile = _try_tenhou_tile_to_mjai(next_draw) if not isinstance(next_draw, str) else None
                if tile:
                    reveal_dora()
                    events.append({"type": "tsumo", "actor": actor, "pai": tile})
                    last_drawn = tile
                continue
            break

        if ended_on_self_action or disc_idx[actor] >= len(discs_raw[actor]):
            break

        raw_disc = discs_raw[actor][disc_idx[actor]]
        disc_idx[actor] += 1
        is_riichi = False
        disc_tile: str | None = None
        tsumogiri = False
        if isinstance(raw_disc, str) and raw_disc.startswith("r"):
            is_riichi = True
            events.append({"type": "reach", "actor": actor})
            raw_val = raw_disc[1:]
            if raw_val == "60":
                tsumogiri = True
                disc_tile = last_drawn
            else:
                tsumogiri = False
                disc_tile = _try_tenhou_tile_to_mjai(raw_val)
        elif raw_disc == 60 or raw_disc == "60":
            tsumogiri = True
            disc_tile = last_drawn
        else:
            tsumogiri = False
            disc_tile = _try_tenhou_tile_to_mjai(raw_disc)

        if not disc_tile:
            # Skip malformed/empty discard placeholder instead of emitting "?" to Mikiri.
            break

        events.append({
            "type": "dahai",
            "actor": actor,
            "pai": disc_tile,
            "tsumogiri": tsumogiri,
        })
        if is_riichi:
            pending_riichi_actor = actor

        reveal_dora()

        claimed_by = None
        for offset in range(1, players):
            seat = (actor + offset) % players
            if draw_idx[seat] < len(draws_raw[seat]):
                nxt = draws_raw[seat][draw_idx[seat]]
                if isinstance(nxt, str) and ("p" in nxt or "m" in nxt):
                    claimed_by = seat
                    break
        if claimed_by is None and players == 4:
            next_seat = (actor + 1) % players
            if draw_idx[next_seat] < len(draws_raw[next_seat]):
                nxt = draws_raw[next_seat][draw_idx[next_seat]]
                if isinstance(nxt, str) and "c" in nxt:
                    claimed_by = next_seat

        is_last_action = all(disc_idx[s] >= len(discs_raw[s]) for s in range(players))
        if claimed_by is not None:
            actor = claimed_by
        elif is_last_action and actor in ron_losers:
            pending_riichi_actor = None
            break
        else:
            actor = (actor + 1) % players

    if isinstance(end_info, list) and end_info:
        kind = end_info[0]
        if kind == "和了":
            if len(end_info) >= 3:
                for idx in range(1, len(end_info), 2):
                    deltas = end_info[idx]
                    detail = end_info[idx + 1] if idx + 1 < len(end_info) else []
                    winner = detail[0] if isinstance(detail, list) and detail else 0
                    loser = detail[1] if isinstance(detail, list) and len(detail) >= 2 else winner
                    events.append({
                        "type": "hora",
                        "actor": _safe_int(winner, 0),
                        "target": _safe_int(loser, 0),
                        "deltas": [_safe_int(x, 0) for x in deltas[:players]] if isinstance(deltas, list) else [],
                    })
        else:
            deltas = end_info[1] if len(end_info) >= 2 and isinstance(end_info[1], list) else [0] * players
            events.append({"type": "ryukyoku", "deltas": [_safe_int(x, 0) for x in deltas[:players]]})
    events.append({"type": "end_kyoku"})
    return events


def tenhou_to_mjai(paipu: dict, *, players: int = 4) -> list[dict]:
    """Convert a 3-player or 4-player Tenhou6 paipu dictionary into an MJAI event list."""
    if players not in (3, 4):
        raise ValueError("players must be 3 or 4")
    if not isinstance(paipu, dict) or not isinstance(paipu.get("log"), list):
        raise ValueError("invalid paipu structure")
    names = paipu.get("name")
    default_names = ["A", "B", "C"][:players] if players == 3 else ["A", "B", "C", "D"]
    clean_names = [str(n) for n in names[:players]] if isinstance(names, list) and len(names) >= players else default_names
    events: list[dict] = [{"type": "start_game", "names": clean_names}]
    for rd in paipu["log"]:
        events.extend(_convert_round_to_mjai(rd, players=players))
    events.append({"type": "end_game"})
    return events


def tenhou_to_mjai_4p(paipu: dict) -> list[dict]:
    """Backward-compatible wrapper for 4-player Tenhou6 -> MJAI conversion."""
    return tenhou_to_mjai(paipu, players=4)


_TERMINAL_OR_HONOR = {0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33}


def _std_shanten(counts: list[int]) -> int:
    best = 8

    def dfs(idx: int, melds: int, pairs: int, taatsu: int):
        nonlocal best
        while idx < 34 and counts[idx] == 0:
            idx += 1
        if idx >= 34:
            use_taatsu = min(taatsu, 4 - melds)
            cur = 8 - 2 * melds - use_taatsu - pairs
            if cur < best:
                best = cur
            return
        if 8 - 2 * melds - min(4 - melds, 4) - 1 >= best:
            return
        c = counts[idx]
        if c >= 3:
            counts[idx] -= 3
            dfs(idx, melds + 1, pairs, taatsu)
            counts[idx] += 3
        if c >= 2 and pairs == 0:
            counts[idx] -= 2
            dfs(idx, melds, 1, taatsu)
            counts[idx] += 2
        if idx < 27 and (idx % 9) <= 6 and counts[idx + 1] > 0 and counts[idx + 2] > 0:
            counts[idx] -= 1
            counts[idx + 1] -= 1
            counts[idx + 2] -= 1
            dfs(idx, melds + 1, pairs, taatsu)
            counts[idx] += 1
            counts[idx + 1] += 1
            counts[idx + 2] += 1
        if melds + taatsu < 4:
            if c >= 2:
                counts[idx] -= 2
                dfs(idx, melds, pairs, taatsu + 1)
                counts[idx] += 2
            if idx < 27 and (idx % 9) <= 7 and counts[idx + 1] > 0:
                counts[idx] -= 1
                counts[idx + 1] -= 1
                dfs(idx, melds, pairs, taatsu + 1)
                counts[idx] += 1
                counts[idx + 1] += 1
            if idx < 27 and (idx % 9) <= 6 and counts[idx + 2] > 0:
                counts[idx] -= 1
                counts[idx + 2] -= 1
                dfs(idx, melds, pairs, taatsu + 1)
                counts[idx] += 1
                counts[idx + 2] += 1
        counts[idx] -= 1
        dfs(idx, melds, pairs, taatsu)
        counts[idx] += 1

    dfs(0, 0, 0, 0)
    return best


def compute_shanten(tehai: list[str], num_fuuros: int = 0) -> int:
    counts = [0] * 34
    for t in tehai:
        base = deaka_tile(t)
        idx = _TILE_34_INDEX.get(base)
        if idx is not None:
            counts[idx] += 1
    best = _std_shanten(list(counts))
    if num_fuuros == 0:
        pairs = sum(1 for c in counts if c >= 2)
        kinds = sum(1 for c in counts if c >= 1)
        chiitoi = 6 - pairs + max(0, 7 - kinds)
        yao_kinds = sum(1 for i in _TERMINAL_OR_HONOR if counts[i] >= 1)
        yao_pair = 1 if any(counts[i] >= 2 for i in _TERMINAL_OR_HONOR) else 0
        kokushi = 13 - yao_kinds - yao_pair
        best = min(best, chiitoi, kokushi)
    return max(-1, best)


def _action_key(action: dict | None, *, loose: bool = False) -> tuple:
    if not isinstance(action, dict):
        return ()
    kind = action.get("type", "")
    pai = action.get("pai", "")
    if loose and isinstance(pai, str):
        pai = deaka_tile(pai)
    consumed = tuple(sorted(deaka_tile(x) if loose else x for x in (action.get("consumed") or [])))
    return (kind, pai, consumed)


def _resolve_actual_action(mjai_log: list[dict], idx: int, actor: int) -> dict:
    j = idx + 1
    while j < len(mjai_log):
        ev = mjai_log[j]
        etype = ev.get("type")
        if etype in ("dora", "reach_accepted"):
            j += 1
            continue
        if etype in ("start_kyoku", "end_kyoku", "end_game"):
            return {"type": "none"}
        if ev.get("actor") == actor:
            if etype == "reach":
                k = j + 1
                while k < len(mjai_log) and mjai_log[k].get("type") in ("dora", "reach_accepted"):
                    k += 1
                if k < len(mjai_log) and mjai_log[k].get("type") == "dahai" and mjai_log[k].get("actor") == actor:
                    d_ev = mjai_log[k]
                    return {
                        "type": "reach_dahai",
                        "actor": actor,
                        "pai": d_ev.get("pai", ""),
                        "tsumogiri": bool(d_ev.get("tsumogiri", False)),
                    }
                return {"type": "reach", "actor": actor}
            if etype in ("dahai", "chi", "pon", "ankan", "kakan", "daiminkan", "kita", "hora", "ryukyoku"):
                out = {"type": etype, "actor": actor}
                if "target" in ev:
                    out["target"] = ev["target"]
                if "pai" in ev:
                    out["pai"] = ev["pai"]
                if "consumed" in ev:
                    out["consumed"] = list(ev["consumed"])
                if "tsumogiri" in ev:
                    out["tsumogiri"] = bool(ev["tsumogiri"])
                return out
            return {"type": "none"}
        return {"type": "none"}
    return {"type": "none"}


def build_review_report(
    paipu: dict,
    mjai_log: list[dict],
    mikiri_lines: list[dict],
    actor: int,
    *,
    bot: str = "C",
    threshold: float = 0.5,
    game_mode: str = "4p_east",
) -> dict:
    """Map Mikiri --analyze --outcome output lines into the repository's review.json schema."""
    if len(mikiri_lines) != len(mjai_log):
        raise AnalysisError("ENGINE_DATA", "Mikiri 输出帧数与牌谱事件不一致。")

    is_3p = game_mode.startswith("3p_")
    east_only = game_mode.endswith("_east")
    players = 3 if is_3p else 4
    init_left = 55 if is_3p else 70

    kyokus: list[dict] = []
    cur_kyoku: dict | None = None
    tehai: list[str] = []
    fuuros: list[dict] = []
    kita_counts = [0] * players
    left = init_left
    turn = 0
    total_reviewed = 0
    total_matches = 0
    loss_terms: list[float] = []

    for idx, ev in enumerate(mjai_log):
        kind = ev.get("type")
        who = ev.get("actor")
        if kind == "start_kyoku":
            bakaze = ev.get("bakaze", "E")
            wind_idx = _WINDS.index(bakaze) if bakaze in _WINDS else 0
            cur_kyoku = {
                "kyoku": wind_idx * 4 + _safe_int(ev.get("kyoku"), 1) - 1,
                "honba": _safe_int(ev.get("honba"), 0),
                "relative_scores": list((ev.get("scores") or [])[:players]),
                "end_status": [],
                "entries": [],
            }
            kyokus.append(cur_kyoku)
            tehais = ev.get("tehais") or []
            actor_hand = tehais[actor] if 0 <= actor < len(tehais) else []
            tehai = sort_hand_tiles([normalize_mjai_tile(t) for t in actor_hand])
            fuuros = []
            kita_counts = [0] * players
            left = init_left
            turn = 0
            continue

        if cur_kyoku is None:
            continue

        if kind == "tsumo":
            left -= 1
            if who == actor:
                turn += 1
                tehai.append(normalize_mjai_tile(ev["pai"]))
        elif kind in ("chi", "pon"):
            if who == actor:
                turn += 1
                for c in ev.get("consumed") or []:
                    cn = normalize_mjai_tile(c)
                    if cn in tehai:
                        tehai.remove(cn)
                fuuros.append({k: ev[k] for k in ("type", "actor", "target", "pai", "consumed") if k in ev})
        elif kind == "kita":
            if type(who) is int and 0 <= who < players:
                kita_counts[who] += 1
            if who == actor and "N" in tehai:
                tehai.remove("N")
        elif kind == "ankan":
            if who == actor:
                for c in ev.get("consumed") or []:
                    cn = normalize_mjai_tile(c)
                    if cn in tehai:
                        tehai.remove(cn)
                fuuros.append({k: ev[k] for k in ("type", "actor", "consumed") if k in ev})
        elif kind == "daiminkan":
            if who == actor:
                for c in ev.get("consumed") or []:
                    cn = normalize_mjai_tile(c)
                    if cn in tehai:
                        tehai.remove(cn)
                fuuros.append({k: ev[k] for k in ("type", "actor", "target", "pai", "consumed") if k in ev})
        elif kind == "kakan":
            if who == actor:
                pn = normalize_mjai_tile(ev["pai"])
                if pn in tehai:
                    tehai.remove(pn)
                fuuros.append({k: ev[k] for k in ("type", "actor", "pai", "consumed") if k in ev})
        elif kind == "dahai":
            if who == actor:
                pn = normalize_mjai_tile(ev["pai"])
                if pn in tehai:
                    tehai.remove(pn)
        elif kind in ("hora", "ryukyoku"):
            if "deltas" in ev:
                cur_kyoku["end_status"].append({"type": kind, "deltas": list(ev["deltas"][:players])})
            continue

        line = mikiri_lines[idx]
        if not isinstance(line, dict) or not line.get("acted"):
            continue
        if kind == "reach" and who == actor:
            continue
        top_k = line.get("top_k")
        if not isinstance(top_k, list) or not top_k:
            continue

        raw_temp = line.get("temperature")
        temp = float(raw_temp) if _is_finite_num(raw_temp) and float(raw_temp) > 0 else _DEFAULT_TEMP
        logits = [float(c["logit"]) for c in top_k if isinstance(c, dict) and _is_finite_num(c.get("logit"))]
        if not logits:
            continue
        max_logit = max(logits)

        all_details: list[dict] = []
        for cand in top_k:
            if not isinstance(cand, dict) or not _is_finite_num(cand.get("logit")):
                continue
            action = cand.get("mjai")
            if not isinstance(action, dict) or not isinstance(action.get("type"), str):
                continue
            clean_act = {
                k: v for k, v in action.items()
                if k in ("type", "actor", "target", "pai", "consumed", "tsumogiri")
            }
            q_val = round((float(cand["logit"]) - max_logit) * temp, 6)
            prob = round(float(cand["prob"]), 6) if _is_finite_num(cand.get("prob")) else None
            all_details.append({"action": clean_act, "q_value": q_val, "prob": prob})

        if not all_details:
            continue
        all_details.sort(key=lambda item: item["q_value"], reverse=True)

        actual = _resolve_actual_action(mjai_log, idx, actor)
        actual_key_strict = _action_key(actual, loose=False)
        actual_key_loose = _action_key(actual, loose=True)
        matched_idx = next(
            (i for i, d in enumerate(all_details) if _action_key(d["action"], loose=False) == actual_key_strict),
            None,
        )
        if matched_idx is None:
            matched_idx = next(
                (i for i, d in enumerate(all_details) if _action_key(d["action"], loose=True) == actual_key_loose),
                None,
            )

        if matched_idx is None:
            min_q = all_details[-1]["q_value"]
            all_details.append({"action": actual, "q_value": min_q, "prob": 0.0})
            matched_idx = len(all_details) - 1

        picked_indices = list(range(min(5, len(all_details))))
        if matched_idx not in picked_indices:
            picked_indices.append(matched_idx)
        details = [all_details[i] for i in picked_indices]
        actual_index = picked_indices.index(matched_idx)
        expected = details[0]["action"]
        is_equal = actual_index == 0

        delta_q = max(0.0, details[0]["q_value"] - details[actual_index]["q_value"])
        total_reviewed += 1
        if is_equal:
            total_matches += 1
        loss_terms.append(min(1.0, delta_q / 0.10))

        keep_draw = kind == "tsumo" and who == actor and len(tehai) % 3 == 2
        display_tehai = sort_hand_tiles(tehai, keep_last=keep_draw)[:14]

        ev_val = _compute_expected_value(line.get("value_probs"))
        danger_summary = summarize_tile_danger(line.get("tile_danger"), display_tehai, is_3p=is_3p)

        entry = {
            "junme": turn,
            "tiles_left": left,
            "last_actor": who if type(who) is int else actor,
            "tile": ev.get("pai", ""),
            "state": {
                "tehai": display_tehai,
                "fuuros": [dict(f) for f in fuuros[:4]],
            },
            "at_self_chi_pon": kind in ("chi", "pon") and who == actor,
            "at_self_riichi": kind == "reach" and who == actor,
            "at_opponent_kakan": kind == "kakan" and who != actor,
            "expected": expected,
            "actual": actual,
            "is_equal": is_equal,
            "details": details,
            "shanten": compute_shanten(display_tehai, len(fuuros)),
            "at_furiten": False,
            "actual_index": actual_index,
            "temperature": round(temp, 6),
        }
        if is_3p:
            entry["kita_counts"] = list(kita_counts)
        if ev_val is not None:
            entry["ev"] = ev_val
        if danger_summary:
            entry["tile_danger_summary"] = danger_summary
        cur_kyoku["entries"].append(entry)

    avg_loss = (sum(loss_terms) / len(loss_terms)) if loss_terms else 0.0
    rating = max(1e-6, min(1.0, math.exp(-avg_loss)))

    return {
        "engine": "mikiri",
        "game_length": "tonpuusen" if east_only else "hanchan",
        "players": players,
        "version": "mikiri-v2613",
        "show_rating": True,
        "lang": "zh",
        "player_id": actor,
        "mjai_log": mjai_log,
        "review": {
            "total_reviewed": total_reviewed,
            "total_matches": total_matches,
            "rating": rating,
            "model_tag": f"mikiri-{'3p' if is_3p else '4p'}-2613-{bot}",
            "kyokus": kyokus,
        },
    }


def prepare_mikiri(cfg, actor: int, *, game_mode: str = "4p_east") -> tuple[list[str], Path]:
    is_3p = game_mode.startswith("3p_")
    east_only = game_mode.endswith("_east")
    cli = Path(cfg.mikiri_cli) if cfg.mikiri_cli else None
    model_path_str = getattr(cfg, "mikiri_3p_model", "") if is_3p else cfg.mikiri_4p_model
    model = Path(model_path_str) if model_path_str else None
    if not cli or not cli.is_file() or not model or not model.is_file():
        label = "三麻 Mikiri 引擎或模型权重未配置，请检查 MIKIRI_CLI_BIN 与 riichi-3p-2613.safetensors。" if is_3p else \
                "四东 Mikiri 引擎或模型权重未配置，请检查 MIKIRI_CLI_BIN 与 riichi-4p-2613.safetensors。"
        raise AnalysisError("ENGINE_CONFIG", label)
    catalog = cli.resolve().parent / "mikiri.json"
    if not catalog.is_file():
        raise AnalysisError("ENGINE_CONFIG", "缺少 Mikiri 配置文件 mikiri.json。")
    args = [
        str(cli.resolve()),
        "--model", str(model.resolve()),
        "--seat", str(actor),
        "--bot", cfg.mikiri_bot,
    ]
    if east_only:
        args.append("--east-only")
    args.extend(["--analyze", "--top-k", "50", "--outcome"])
    return args, cli.resolve().parent


async def execute_mikiri(args: list[str], cwd: Path, mjai_jsonl: bytes) -> list[dict]:
    from reviewer import _read_bounded_stderr, _sanitize_stderr

    process = await asyncio.create_subprocess_exec(
        *args,
        cwd=cwd,
        start_new_session=os.name != "nt",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stderr_task = asyncio.create_task(_read_bounded_stderr(process.stderr, _MAX_STDERR_BYTES))
    stdout_task = asyncio.create_task(process.stdout.read())
    try:
        if process.stdin is not None:
            if mjai_jsonl:
                process.stdin.write(mjai_jsonl)
                with suppress(BrokenPipeError, ConnectionResetError):
                    await process.stdin.drain()
            with suppress(BrokenPipeError, ConnectionResetError, OSError):
                process.stdin.close()
                await process.stdin.wait_closed()
        stdout_bytes, stderr_bytes = await asyncio.gather(stdout_task, stderr_task)
        returncode = await process.wait()
        if returncode:
            summary = _sanitize_stderr(stderr_bytes)
            logger.error("MIKIRI_EXIT returncode=%s stderr=%s", returncode, summary or "empty")
            raise AnalysisError("ENGINE_EXIT", "Mikiri 分析失败，请检查牌谱及引擎配置。")
        lines = []
        for raw_line in stdout_bytes.decode("utf-8", errors="replace").splitlines():
            s = raw_line.strip()
            if s:
                lines.append(json.loads(s))
        return lines
    finally:
        if process.returncode is None:
            try:
                if os.name == "nt":
                    killer = await asyncio.create_subprocess_exec(
                        "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
                        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                    )
                    if await killer.wait() and process.returncode is None:
                        process.kill()
                else:
                    os.killpg(process.pid, signal.SIGKILL)
            except OSError:
                if process.returncode is None:
                    process.kill()
            await process.wait()
        for t in (stdout_task, stderr_task):
            if not t.done():
                t.cancel()
                with suppress(asyncio.CancelledError):
                    await t


async def review_mikiri(
    cfg, slots, directory: Path, paipu: dict, actor: int, *, game_mode: str = "4p_east"
) -> dict:
    players = 3 if game_mode.startswith("3p_") else 4
    stage = "prepare"
    try:
        args, cwd = await asyncio.to_thread(prepare_mikiri, cfg, actor, game_mode=game_mode)
        stage = "tenhou_to_mjai"
        mjai_log = await asyncio.to_thread(tenhou_to_mjai, paipu, players=players)
        stage = "serialize_mjai"
        payload = ("\n".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")) for e in mjai_log) + "\n").encode("utf-8")
        stage = "execute_mikiri"
        async with slots, asyncio.timeout(cfg.mikiri_timeout):
            mikiri_lines = await execute_mikiri(args, cwd, payload)
        stage = "build_report"
        return await asyncio.to_thread(
            build_review_report, paipu, mjai_log, mikiri_lines, actor,
            bot=cfg.mikiri_bot, threshold=cfg.threshold, game_mode=game_mode,
        )
    except TimeoutError:
        raise AnalysisError("ENGINE_TIMEOUT", "Mikiri 分析超时，请稍后重试。")
    except AnalysisError:
        raise
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.error("MIKIRI_DATA stage=%s exception=%s", stage, type(exc).__name__)
        raise AnalysisError("ENGINE_DATA", "无法解析牌谱或 Mikiri 输出，请稍后重试。")


async def review_east(cfg, slots, directory: Path, paipu: dict, actor: int) -> dict:
    return await review_mikiri(cfg, slots, directory, paipu, actor, game_mode="4p_east")
