// Pure ES module to parse Mortal review.json into public turn-by-turn snapshots (Node-compatible).
import { WINDS, deakaTile, doraSetFromIndicators, formatAction, formatTileText, sortHandTiles } from './tiles.js';

export const GRADE_META = {
  brilliant: { key: 'brilliant', label: '妙手' },
  good: { key: 'good', label: '本手' },
  inaccuracy: { key: 'inaccuracy', label: '缓手' },
  mistake: { key: 'mistake', label: '恶手' },
};

const BARE_UUID_RE = /\b([a-z0-9]{6}-[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{12}(?:_a?\d+)?(?:_\d+)?)\b/i;

export function extractPaipuUrl(raw) {
  if (typeof raw !== 'string') return '';
  const m = raw.match(/https?:\/\/[^\s?#]+\?[^\s#]*?paipu=[a-z0-9_-]+/i);
  if (m) return m[0];
  const bare = raw.trim().match(BARE_UUID_RE);
  return bare ? `https://game.maj-soul.com/1/?paipu=${bare[1]}` : '';
}

function compactHandText(tiles) {
  if (!Array.isArray(tiles) || !tiles.length) return '';
  const groups = { m: [], p: [], s: [], z: [] };
  const honorMap = { E: '东', S: '南', W: '西', N: '北', P: '白', F: '发', C: '中' };
  for (const raw of tiles) {
    if (typeof raw !== 'string') continue;
    const t = raw.trim();
    if (t === '5mr' || t === '0m') groups.m.push('0');
    else if (t === '5pr' || t === '0p') groups.p.push('0');
    else if (t === '5sr' || t === '0s') groups.s.push('0');
    else if (/^[1-9][mps]$/.test(t)) groups[t[1]].push(t[0]);
    else if (honorMap[t]) groups.z.push(honorMap[t]);
    else groups.z.push(t);
  }
  const parts = [];
  if (groups.m.length) parts.push(`${groups.m.join('')}m`);
  if (groups.p.length) parts.push(`${groups.p.join('')}p`);
  if (groups.s.length) parts.push(`${groups.s.join('')}s`);
  if (groups.z.length) parts.push(groups.z.join(''));
  return parts.join(' ');
}

function modeLabelCn(gameMode) {
  if (gameMode === '4p_east') return '四人东风';
  if (gameMode === '3p_south') return '三人半庄';
  if (gameMode === '3p_east') return '三人东风';
  return '四人半庄';
}

function shantenTextCn(shanten) {
  if (shanten === null || shanten === undefined) return '向听未知';
  if (shanten <= -1) return '和牌形';
  if (shanten === 0) return '听牌';
  return `${shanten}向听`;
}

export function formatTurnShareText(turn, { includeAi = false, previewActual = null, previewExpected = null } = {}) {
  if (!turn || typeof turn !== 'object') return '';
  const mode = modeLabelCn(turn.game_mode);
  const honbaPart = turn.honba ? ` ${turn.honba}本场` : '';
  const header = `【雀魂局面讨论】${mode} · ${turn.round_label || ''}${honbaPart} 第${turn.junme ?? 0}巡（余${turn.tiles_left ?? 0}枚）`;

  const scores = Array.isArray(turn.scores) ? turn.scores : [];
  const actor = Number.isInteger(turn.actor) ? turn.actor : 0;
  const selfScore = scores[actor] !== undefined ? Number(scores[actor]).toLocaleString() : '—';
  const riichiSeats = Array.isArray(turn.riichi_seats) ? turn.riichi_seats : [];
  const oya = Number.isInteger(turn.oya) ? turn.oya : 0;
  const nplayers = turn.players_count === 3 ? 3 : 4;
  const riichiLabels = riichiSeats
    .filter(s => Number.isInteger(s) && s >= 0 && s < nplayers)
    .map(s => (s === actor ? '自家' : `${WINDS[((s - oya) % nplayers + nplayers) % nplayers]}家`));
  const doraText = Array.isArray(turn.dora_markers) && turn.dora_markers.length
    ? turn.dora_markers.map(formatTileText).join('/')
    : '无';
  const situParts = [`自家${turn.self_wind || ''}家 ${selfScore}`];
  if (riichiLabels.length) situParts.push(`立直：${riichiLabels.join('、')}`);
  situParts.push(`宝牌指示牌：${doraText}`);

  const tehai = Array.isArray(turn.tehai) ? turn.tehai : [];
  const hasDraw = tehai.length % 3 === 2 && Number.isInteger(turn.last_actor) && turn.last_actor === actor && !turn.at_self_chi_pon;
  const standing = hasDraw ? tehai.slice(0, -1) : tehai;
  const drawn = hasDraw ? tehai[tehai.length - 1] : null;
  let handLine = `手牌：${compactHandText(standing)}`;
  if (drawn) handLine += ` + 摸 ${formatTileText(drawn)}`;
  handLine += `（${shantenTextCn(turn.shanten)}）`;
  const fuuros = Array.isArray(turn.fuuros) ? turn.fuuros : [];
  if (fuuros.length) {
    handLine += ` ｜ 副露：${fuuros.map(formatCompactMeld).filter(Boolean).join(' ')}`;
  }

  const lines = [header, situParts.join(' ｜ '), handLine];
  if (turn.trigger_tile && Number.isInteger(turn.last_actor) && turn.last_actor !== actor) {
    lines.push(`触发牌：${formatTileText(turn.trigger_tile)}`);
  }

  if (!includeAi) {
    if (turn.actual) lines.push(`实战选择：${formatAction(turn.actual)}`);
    lines.push('这巡你会怎么切？');
    return lines.join('\n');
  }

  const cands = Array.isArray(turn.candidates) ? turn.candidates : [];
  const top1 = cands[0] || null;
  const top2 = cands[1] || null;
  const top1Pct = top1 && typeof top1.prob === 'number' ? `${(top1.prob * 100).toFixed(1)}%` : '—';
  const top2Text = top2
    ? ` / 次选 ${formatAction(top2.action)}（${typeof top2.prob === 'number' ? `${(top2.prob * 100).toFixed(1)}%` : '—'}）`
    : '';
  const engineName = (turn.engine === 'mikiri' || (turn.game_mode && turn.game_mode !== '4p_south')) ? 'Mikiri' : 'Mortal';
  const dq = typeof turn.delta_q === 'number' ? turn.delta_q.toFixed(3) : '—';
  if (turn.actual) lines.push(`实战选择：${formatAction(turn.actual)}（ΔQ ${dq}）`);
  if (turn.expected) lines.push(`${engineName}首选：${formatAction(turn.expected)}（权重 ${top1Pct}）${top2Text}`);
  if (previewActual || previewExpected) {
    const segs = [];
    if (previewActual && typeof previewActual.totalUkeire === 'number') {
      segs.push(`实战${shantenTextCn(previewActual.afterShanten)}进张${previewActual.totalUkeire}枚`);
    }
    if (previewExpected && typeof previewExpected.totalUkeire === 'number') {
      segs.push(`首选${shantenTextCn(previewExpected.afterShanten)}进张${previewExpected.totalUkeire}枚`);
    }
    if (segs.length) lines.push(`牌效对比：${segs.join(' vs ')}`);
  }
  lines.push('这巡你会怎么切？');
  return lines.join('\n');
}

export function dangerTier(prob) {
  if (typeof prob !== 'number' || !Number.isFinite(prob) || prob < 0) return null;
  if (prob >= 0.14) return 'high';
  if (prob >= 0.05) return 'mid';
  return 'low';
}

const FUURO_TYPES = new Set(['chi', 'pon', 'daiminkan', 'kakan', 'ankan']);

function cleanAction(event) {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') return null;
  const out = { type: event.type };
  if (Number.isInteger(event.actor) && event.actor >= 0 && event.actor < 4) out.actor = event.actor;
  if (Number.isInteger(event.target) && event.target >= 0 && event.target < 4) out.target = event.target;
  if (typeof event.pai === 'string' && event.pai.length >= 1 && event.pai.length <= 4) out.pai = event.pai;
  if (Array.isArray(event.consumed) && event.consumed.length <= 4) {
    out.consumed = event.consumed.filter(x => typeof x === 'string' && x.length >= 1 && x.length <= 4);
  }
  if (typeof event.tsumogiri === 'boolean') out.tsumogiri = event.tsumogiri;
  return out;
}

function splitRounds(events) {
  const groups = [];
  let current = null;
  for (const e of events || []) {
    if (e && e.type === 'start_kyoku') {
      current = [];
      groups.push(current);
    }
    if (current) current.push(e);
  }
  return groups;
}

function contextKey(tilesLeft, junme, lastActor, atSelfRiichi, atSelfChiPon, atOpponentKakan) {
  return `${tilesLeft}|${junme}|${lastActor}|${Boolean(atSelfRiichi)}|${Boolean(atSelfChiPon)}|${Boolean(atOpponentKakan)}`;
}

function isRonOnNextEvent(events, idx, targetSeat) {
  for (let j = idx + 1; j < events.length; j += 1) {
    const next = events[j];
    if (!next) continue;
    if (next.type === 'dora' || next.type === 'reach_accepted') continue;
    if (next.type === 'hora' && (next.target === undefined || next.target === targetSeat)) {
      return true;
    }
    return false;
  }
  return false;
}

// Mirrors llm_coach.py build_round_context(): only public info immediately after each trigger.
export function buildRoundContexts(events, actor, kyoku, is3pFlag = null) {
  const map = new Map();
  if (!Array.isArray(events) || !events.length) return map;
  const start = events[0];
  const windIdx = 'ESWN'.indexOf(start.bakaze);
  if (
    start.honba !== kyoku.honba ||
    windIdx < 0 ||
    windIdx * 4 + start.kyoku - 1 !== kyoku.kyoku
  ) {
    return map;
  }
  const is3p = is3pFlag !== null ? Boolean(is3pFlag) : (Array.isArray(start.scores) && start.scores.length === 3);
  const nplayers = is3p ? 3 : 4;
  const scores = Array.isArray(start.scores)
    ? start.scores.slice(0, nplayers)
    : (is3p ? [35000, 35000, 35000] : [25000, 25000, 25000, 25000]);
  const doraMarkers = start.dora_marker ? [start.dora_marker] : [];
  const riichiSeats = [];
  const riichiActive = new Array(nplayers).fill(false);
  const pendingRiichi = new Array(nplayers).fill(false);
  const riichiDiscardIdx = new Array(nplayers).fill(-1);
  let lastRiichiDiscard = null;
  const riichiGenbutsu = Array.from({ length: nplayers }, () => new Set());
  const rivers = Array.from({ length: nplayers }, () => []);
  const kitaCounts = is3p ? [0, 0, 0] : [];
  const calls = [];
  let left = is3p ? 55 : 70;
  let turn = 0;
  let kyotaku = Number.isInteger(start.kyotaku) && start.kyotaku >= 0 ? start.kyotaku : 0;

  for (let i = 1; i < events.length; i += 1) {
    const e = events[i];
    const kind = e.type;
    const who = e.actor;
    if (kind === 'dora' && e.dora_marker) doraMarkers.push(e.dora_marker);
    if (kind === 'reach' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      riichiActive[who] = true;
      pendingRiichi[who] = true;
    }
    if (kind === 'reach_accepted' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      scores[who] -= 1000;
      kyotaku += 1;
      riichiSeats.push(who);
      riichiActive[who] = true;
    }
    if (kind === 'kita' && is3p && Number.isInteger(who) && who >= 0 && who < nplayers) {
      kitaCounts[who] += 1;
    }
    if (kind === 'dahai' && Number.isInteger(who) && rivers[who]) {
      rivers[who].push(e.pai);
      if (pendingRiichi[who]) {
        riichiDiscardIdx[who] = rivers[who].length - 1;
        pendingRiichi[who] = false;
        lastRiichiDiscard = { actor: who, index: riichiDiscardIdx[who] };
      } else {
        lastRiichiDiscard = null;
      }
      const keyTile = deakaTile(e.pai);
      if (keyTile && !isRonOnNextEvent(events, i, who)) {
        riichiGenbutsu[who].add(keyTile);
        for (let s = 0; s < nplayers; s += 1) {
          if (riichiActive[s]) riichiGenbutsu[s].add(keyTile);
        }
      }
    } else if (kind === 'chi' || kind === 'pon' || kind === 'daiminkan') {
      if (lastRiichiDiscard && e.target === lastRiichiDiscard.actor) {
        riichiDiscardIdx[lastRiichiDiscard.actor] = -1;
        pendingRiichi[lastRiichiDiscard.actor] = true;
      }
      lastRiichiDiscard = null;
    } else if (kind !== 'dora' && kind !== 'reach_accepted') {
      lastRiichiDiscard = null;
    }
    if (FUURO_TYPES.has(kind)) {
      const cleaned = cleanAction(e);
      if (cleaned) calls.push(cleaned);
    }
    if (kind === 'tsumo') left -= 1;
    if (who === actor && (kind === 'tsumo' || kind === 'chi' || kind === 'pon')) turn += 1;
    const trigger =
      (who === actor && (kind === 'tsumo' || kind === 'chi' || kind === 'pon' || kind === 'reach' || kind === 'kita')) ||
      (who !== actor && (kind === 'dahai' || kind === 'kakan' || kind === 'ankan'));
    if (!trigger) continue;
    const key = contextKey(left, turn, who, kind === 'reach', kind === 'chi' || kind === 'pon', kind === 'kakan');
    if (kind === 'kita' && map.has(key)) continue;
    map.set(key, {
      self_wind: WINDS[((actor - start.oya) % nplayers + nplayers) % nplayers],
      oya: Number.isInteger(start.oya) ? start.oya : 0,
      kyotaku,
      scores: [...scores],
      dora_markers: [...doraMarkers],
      riichi_seats: [...riichiSeats],
      riichi_discard_indices: [...riichiDiscardIdx],
      riichi_genbutsu: riichiGenbutsu.map(set => [...set]),
      rivers: rivers.map(r => [...r]),
      kita_counts: [...kitaCounts],
      calls: calls.map(c => ({ ...c })),
    });
  }
  return map;
}

// Conservative check: actual discard is genbutsu against every riichi opponent.
// Never masks the original ΔQ grade; used only for an encouraging coaching badge.
export function isSafeCutAgainstRiichi({ actual, expected, actor, riichi_seats, rivers, riichi_genbutsu }) {
  const oppRiichi = [...new Set((riichi_seats || []).filter(s => Number.isInteger(s) && s >= 0 && s < 4 && s !== actor))];
  if (!oppRiichi.length || actual?.type !== 'dahai' || !actual?.pai) {
    return { isSafeCut: false, safeAgainstSeats: [] };
  }
  const actualKey = deakaTile(actual.pai);
  if (!actualKey) return { isSafeCut: false, safeAgainstSeats: [] };

  const genbutsuSets = new Map();
  for (const s of oppRiichi) {
    const precomputed = riichi_genbutsu?.[s];
    const source = Array.isArray(precomputed) && precomputed.length
      ? precomputed
      : (Array.isArray(rivers?.[s]) ? rivers[s] : []);
    genbutsuSets.set(s, new Set(source.map(deakaTile).filter(Boolean)));
  }

  const allSafe = oppRiichi.every(s => genbutsuSets.get(s).has(actualKey));
  if (!allSafe) return { isSafeCut: false, safeAgainstSeats: [] };

  const expKey = expected?.type === 'dahai' ? deakaTile(expected.pai) : '';
  const expSame = Boolean(expKey) && expKey === actualKey;
  const expSafe = Boolean(expKey) && oppRiichi.every(s => genbutsuSets.get(s).has(expKey));
  return { isSafeCut: !expSame || !expSafe, safeAgainstSeats: oppRiichi };
}

// Mirrors llm_coach.py grade_entry() and extract_mistakes() threshold semantics.
export function gradeEntry(entry, threshold = 0.5) {
  const details = entry?.details;
  const index = entry?.actual_index;
  if (!Array.isArray(details) || !Number.isInteger(index) || index < 0 || index >= details.length) {
    return { grade: 'good', delta_q: 0, norm_loss: 0, actual_q: null, best_q: null, min_q: null };
  }
  const values = details.map(item => (item && typeof item.q_value === 'number' && Number.isFinite(item.q_value) ? item.q_value : null));
  if (!values.every(v => v !== null)) {
    return { grade: 'good', delta_q: 0, norm_loss: 0, actual_q: null, best_q: null, min_q: null };
  }
  const bestQ = Math.max(...values);
  const minQ = Math.min(...values);
  const actualQ = values[index];
  const deltaQ = Math.max(0, bestQ - actualQ);
  const normLoss = deltaQ > 0 ? deltaQ / Math.max(bestQ - minQ, 1e-6) : 0;
  const sorted = [...values].sort((a, b) => b - a);
  const secondGap = sorted.length >= 2 ? sorted[0] - sorted[1] : 0;

  let grade;
  if (entry.is_equal === true || deltaQ <= 1e-9) {
    grade = values.length >= 2 && secondGap >= 0.15 ? 'brilliant' : 'good';
  } else if (deltaQ > 0 && normLoss >= threshold) {
    grade = 'mistake';
  } else if (deltaQ < 0.05 && normLoss < 0.25) {
    grade = 'good';
  } else {
    grade = 'inaccuracy';
  }
  return {
    grade,
    delta_q: Number(deltaQ.toFixed(4)),
    norm_loss: Number(normLoss.toFixed(4)),
    actual_q: actualQ,
    best_q: bestQ,
    min_q: minQ,
  };
}

function actionEqual(a, b) {
  if (!a || !b) return false;
  if (a.type !== b.type || a.pai !== b.pai) return false;
  if (Array.isArray(a.consumed) || Array.isArray(b.consumed)) {
    return JSON.stringify(a.consumed || []) === JSON.stringify(b.consumed || []);
  }
  return true;
}

function buildCandidates(entry, gradeInfo) {
  const details = Array.isArray(entry?.details) ? entry.details : [];
  const actualIdx = Number.isInteger(entry?.actual_index) ? entry.actual_index : -1;
  const valid = [];
  for (let i = 0; i < details.length; i += 1) {
    const item = details[i];
    const action = cleanAction(item?.action);
    const q = item?.q_value;
    if (!action || typeof q !== 'number' || !Number.isFinite(q)) continue;
    const prob = typeof item.prob === 'number' && Number.isFinite(item.prob) ? Number(item.prob.toFixed(4)) : null;
    valid.push({
      idx: i,
      action,
      q_value: Number(q.toFixed(4)),
      prob,
      delta_q: gradeInfo.best_q !== null ? Number(Math.max(0, gradeInfo.best_q - q).toFixed(4)) : 0,
      is_actual: i === actualIdx,
      is_expected: false,
    });
  }
  valid.sort((a, b) => b.q_value - a.q_value);
  if (valid.length) valid[0].is_expected = true;
  const picked = valid.slice(0, 5);
  if (actualIdx >= 0 && !picked.some(item => item.idx === actualIdx)) {
    const actualItem = valid.find(item => item.idx === actualIdx);
    if (actualItem) picked.push(actualItem);
  }
  return picked.map(({ idx, ...rest }) => rest);
}

export function detectGameMode(report, paipu = null) {
  const disp = String(paipu?.rule?.disp || '');
  const is3p = (
    paipu?.ratingc === 'PF3' ||
    report?.players === 3 ||
    /(?:^|\b)三|3p|sanma|3-player/i.test(disp)
  );
  const isEast = (
    /[東东]\s*喰\s*赤$|(?:East|Tonpuu(?:sen)?)\s+Red(?: Fives)?$/i.test(disp) ||
    report?.game_length === 'tonpuusen'
  );
  if (is3p) return isEast ? '3p_east' : '3p_south';
  if (/[東东]\s*喰\s*赤$|(?:East|Tonpuu(?:sen)?)\s+Red(?: Fives)?$/i.test(disp)) return '4p_east';
  if (/南\s*喰\s*赤$|(?:South|Hanchan)\s+Red(?: Fives)?$/i.test(disp)) return '4p_south';
  return report?.game_length === 'tonpuusen' ? '4p_east' : '4p_south';
}

export function parseReview(report, paipu = null, threshold = 0.5) {
  const actor = report?.player_id ?? 0;
  const gameMode = detectGameMode(report, paipu);
  const is3p = gameMode.startsWith('3p_');
  const playersCount = is3p ? 3 : 4;
  const defaultNames = is3p ? ['东家', '南家', '西家'] : ['东家', '南家', '西家', '北家'];
  const playerNames = Array.isArray(paipu?.name) && paipu.name.length >= playersCount && paipu.name.slice(0, playersCount).every(Boolean)
    ? paipu.name.slice(0, playersCount).map(String)
    : Array.isArray(report?.mjai_log?.[0]?.names) && report.mjai_log[0].names.length >= playersCount
      ? report.mjai_log[0].names.slice(0, playersCount).map(String)
      : defaultNames;
  const logs = splitRounds(report?.mjai_log);
  const kyokusRaw = Array.isArray(report?.review?.kyokus) ? report.review.kyokus : [];
  const rounds = [];
  const allTurns = [];
  let mistakeCount = 0;

  for (let ki = 0; ki < kyokusRaw.length; ki += 1) {
    const kyoku = kyokusRaw[ki];
    const windIdx = Math.floor(kyoku.kyoku / 4);
    const num = (kyoku.kyoku % 4) + 1;
    const roundLabel = `${WINDS[windIdx] || '东'}${num}局`;
    const shortLabel = `${WINDS[windIdx] || '东'}${num}`;
    const contexts = buildRoundContexts(logs[ki] || [], actor, kyoku, is3p);
    const entries = Array.isArray(kyoku.entries) ? kyoku.entries : [];
    const turns = [];
    let roundMistakes = 0;

    for (let ei = 0; ei < entries.length; ei += 1) {
      const entry = entries[ei];
      const key = contextKey(
        entry.tiles_left,
        entry.junme,
        entry.last_actor,
        entry.at_self_riichi,
        entry.at_self_chi_pon,
        entry.at_opponent_kakan,
      );
      const ctx = contexts.get(key) || {
        self_wind: '',
        oya: kyoku.kyoku % playersCount,
        kyotaku: 0,
        scores: [],
        dora_markers: [],
        riichi_seats: [],
        riichi_genbutsu: Array.from({ length: playersCount }, () => []),
        rivers: Array.from({ length: playersCount }, () => []),
        kita_counts: is3p ? [0, 0, 0] : [],
        calls: [],
      };
      const gradeInfo = gradeEntry(entry, threshold);
      const actual = cleanAction(entry.actual);
      const expected = cleanAction(entry.expected);
      const candidates = buildCandidates(entry, gradeInfo);
      const isDiff = entry.is_equal === false || (actual && expected && !actionEqual(actual, expected));
      const isRiichi = Boolean(
        entry.at_self_riichi ||
        actual?.type === 'reach' ||
        expected?.type === 'reach' ||
        actual?.type === 'reach_dahai' ||
        expected?.type === 'reach_dahai' ||
        candidates.some(c => c.action.type === 'reach' || c.action.type === 'reach_dahai')
      );
      const isFuuro = Boolean(
        entry.at_self_chi_pon ||
        FUURO_TYPES.has(actual?.type) ||
        FUURO_TYPES.has(expected?.type) ||
        candidates.some(c => FUURO_TYPES.has(c.action.type))
      );
      if (gradeInfo.grade === 'mistake') {
        mistakeCount += 1;
        roundMistakes += 1;
      }
      const turnKey = `k${ki}_e${ei}`;
      const rawTehai = Array.isArray(entry.state?.tehai) ? entry.state.tehai.slice(0, 14) : [];
      const isDrawState = rawTehai.length % 3 === 2 && Number.isInteger(entry.last_actor) && entry.last_actor === actor && !entry.at_self_chi_pon;
      const tehai = sortHandTiles(rawTehai, isDrawState);
      const fuuros = Array.isArray(entry.state?.fuuros)
        ? entry.state.fuuros.map(cleanAction).filter(Boolean).slice(0, 4)
        : [];
      const kitaCounts = Array.isArray(ctx.kita_counts) && ctx.kita_counts.length
        ? ctx.kita_counts
        : (Array.isArray(entry.kita_counts) ? entry.kita_counts : (is3p ? [0, 0, 0] : []));
      const safeCutObj = isSafeCutAgainstRiichi({
        actual,
        expected,
        actor,
        riichi_seats: ctx.riichi_seats,
        rivers: ctx.rivers,
        riichi_genbutsu: ctx.riichi_genbutsu,
      });
      const entryEv = typeof entry.ev === 'number' && Number.isFinite(entry.ev) ? entry.ev : null;
      const entryDanger = entry.tile_danger_summary && typeof entry.tile_danger_summary === 'object'
        ? entry.tile_danger_summary
        : null;
      const turnContext = {
        kyoku_index: ki,
        entry_index: ei,
        game_mode: gameMode,
        players_count: playersCount,
        round_label: roundLabel,
        honba: Number(kyoku.honba || 0),
        junme: Number(entry.junme || 0),
        tiles_left: Number(entry.tiles_left || 0),
        actor,
        self_wind: ctx.self_wind,
        scores: ctx.scores.slice(0, playersCount),
        dora_markers: ctx.dora_markers.slice(0, 10),
        riichi_seats: ctx.riichi_seats.slice(0, playersCount),
        ...(is3p ? { kita_counts: kitaCounts.slice(0, 3) } : {}),
        rivers: ctx.rivers.slice(0, playersCount).map(r => r.slice(0, 30)),
        calls: ctx.calls.slice(0, 16),
        tehai,
        fuuros,
        shanten: Number.isInteger(entry.shanten) ? entry.shanten : null,
        at_furiten: Boolean(entry.at_furiten),
        trigger_tile: typeof entry.tile === 'string' ? entry.tile : '',
        last_actor: Number.isInteger(entry.last_actor) ? entry.last_actor : null,
        actual,
        expected,
        candidates: candidates.map(c => ({ action: c.action, q_value: c.q_value, prob: c.prob })),
        grade: gradeInfo.grade,
        delta_q: gradeInfo.delta_q,
        norm_loss: gradeInfo.norm_loss,
        ...(entryEv !== null ? { ev: entryEv } : {}),
        ...(entryDanger ? { tile_danger_summary: entryDanger } : {}),
        ...(ctx.riichi_seats.some(s => s !== actor) ? { safe_cut: Boolean(safeCutObj.isSafeCut) } : {}),
      };
      const turn = {
        turn_key: turnKey,
        kyoku_index: ki,
        entry_index: ei,
        game_mode: gameMode,
        players_count: playersCount,
        engine: report?.engine || 'mortal',
        round_label: roundLabel,
        short_label: shortLabel,
        honba: Number(kyoku.honba || 0),
        junme: Number(entry.junme || 0),
        tiles_left: Number(entry.tiles_left || 0),
        actor,
        oya: Number.isInteger(ctx.oya) ? ctx.oya : (kyoku.kyoku % playersCount),
        kyotaku: Number.isInteger(ctx.kyotaku) ? ctx.kyotaku : 0,
        self_wind: ctx.self_wind,
        scores: ctx.scores.slice(0, playersCount),
        dora_markers: ctx.dora_markers,
        dora_tiles: [...doraSetFromIndicators(ctx.dora_markers, is3p)],
        riichi_seats: ctx.riichi_seats,
        riichi_discard_indices: Array.isArray(ctx.riichi_discard_indices)
          ? ctx.riichi_discard_indices.slice(0, playersCount)
          : new Array(playersCount).fill(-1),
        riichi_genbutsu: ctx.riichi_genbutsu || Array.from({ length: playersCount }, () => []),
        rivers: ctx.rivers.slice(0, playersCount),
        kita_counts: is3p ? kitaCounts.slice(0, 3) : [],
        calls: ctx.calls,
        tehai,
        fuuros,
        shanten: turnContext.shanten,
        at_furiten: turnContext.at_furiten,
        trigger_tile: turnContext.trigger_tile,
        last_actor: turnContext.last_actor,
        actual,
        expected,
        candidates,
        grade: gradeInfo.grade,
        grade_label: GRADE_META[gradeInfo.grade].label,
        delta_q: gradeInfo.delta_q,
        norm_loss: gradeInfo.norm_loss,
        is_equal: Boolean(entry.is_equal),
        is_diff: Boolean(isDiff),
        is_mistake: gradeInfo.grade === 'mistake',
        is_riichi: isRiichi,
        is_fuuro: isFuuro,
        ev: typeof entry.ev === 'number' && Number.isFinite(entry.ev) ? entry.ev : null,
        tile_danger_summary: entry.tile_danger_summary && typeof entry.tile_danger_summary === 'object'
          ? entry.tile_danger_summary
          : null,
        safe_cut: isSafeCutAgainstRiichi({
          actual,
          expected,
          actor,
          riichi_seats: ctx.riichi_seats,
          rivers: ctx.rivers,
          riichi_genbutsu: ctx.riichi_genbutsu,
        }),
        turn_context: turnContext,
      };
      turns.push(turn);
      allTurns.push(turn);
    }
    rounds.push({
      kyoku_index: ki,
      round_label: roundLabel,
      short_label: shortLabel,
      honba: Number(kyoku.honba || 0),
      mistake_count: roundMistakes,
      turns,
      events: logs[ki] || [],
    });
  }

  return {
    actor,
    game_mode: gameMode,
    player_names: playerNames,
    rounds,
    turns: allTurns,
    mistake_count: mistakeCount,
  };
}

export function groupSeatCalls(calls, playersCount = 4) {
  const n = playersCount === 3 ? 3 : 4;
  const grouped = Array.from({ length: n }, () => []);
  if (!Array.isArray(calls)) return grouped;
  for (const call of calls) {
    if (!call || typeof call !== 'object' || !Number.isInteger(call.actor)) continue;
    if (call.actor < 0 || call.actor >= n) continue;
    const seatList = grouped[call.actor];
    if (call.type === 'kakan' && typeof call.pai === 'string') {
      const targetKey = deakaTile(call.pai);
      const ponIdx = seatList.findIndex(m => m.type === 'pon' && deakaTile(m.pai) === targetKey);
      if (ponIdx >= 0) {
        seatList[ponIdx] = { ...seatList[ponIdx], type: 'kakan', added: call.pai };
        continue;
      }
    }
    if (FUURO_TYPES.has(call.type)) {
      seatList.push({ ...call });
    }
  }
  return grouped;
}

export function formatCompactMeld(call) {
  if (!call || typeof call !== 'object') return '';
  const pai = typeof call.pai === 'string' ? formatTileText(call.pai) : '';
  const consumed = Array.isArray(call.consumed) ? call.consumed : [];
  switch (call.type) {
    case 'pon':
      return `碰${pai}`;
    case 'chi': {
      const all = [call.pai, ...consumed].filter(Boolean);
      const nums = all
        .map(t => (typeof t === 'string' ? t.replace('r', '') : ''))
        .map(t => (t === '0m' ? '5m' : t === '0p' ? '5p' : t === '0s' ? '5s' : t));
      const suit = nums[0]?.slice(-1);
      if (nums.length === 3 && ['m', 'p', 's'].includes(suit) && nums.every(t => t.endsWith(suit))) {
        const sorted = nums.map(t => Number(t[0])).sort((a, b) => a - b).join('');
        const suitName = suit === 'm' ? '万' : suit === 'p' ? '筒' : '索';
        return `吃${sorted}${suitName}`;
      }
      return `吃${pai}`;
    }
    case 'ankan': {
      const tile = consumed[0] ? formatTileText(consumed[0]) : pai;
      return `暗杠${tile}`;
    }
    case 'daiminkan':
      return `杠${pai}`;
    case 'kakan':
      return `加杠${pai || (call.added ? formatTileText(call.added) : '')}`;
    default:
      return pai;
  }
}

export function filterTurns(turns, filter = 'all') {
  if (!Array.isArray(turns)) return [];
  switch (filter) {
    case 'diff':
      return turns.filter(t => t.is_diff);
    case 'mistake':
      return turns.filter(t => t.is_mistake);
    case 'riichi':
      return turns.filter(t => t.is_riichi);
    case 'fuuro':
      return turns.filter(t => t.is_fuuro);
    case 'all':
    default:
      return [...turns];
  }
}
