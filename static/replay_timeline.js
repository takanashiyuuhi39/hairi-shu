// Pure ES module (no DOM): step-by-step mjai replay timeline & remaining-tile counter.
import { WINDS, deakaTile, doraSetFromIndicators, formatAction, sortHandTiles } from './tiles.js';

const FUURO_TYPES = new Set(['chi', 'pon', 'daiminkan', 'kakan', 'ankan']);
const FRAME_TYPES = new Set([
  'start_kyoku', 'tsumo', 'dahai', 'chi', 'pon', 'daiminkan', 'kakan', 'ankan', 'kita',
  'reach', 'hora', 'ryukyoku',
]);

const SUIT_TILES_4P = {
  m: ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m'],
  p: ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p'],
  s: ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s'],
  z: ['E', 'S', 'W', 'N', 'P', 'F', 'C'],
};
const SUIT_TILES_3P = {
  m: ['1m', '9m'],
  p: SUIT_TILES_4P.p,
  s: SUIT_TILES_4P.s,
  z: SUIT_TILES_4P.z,
};

function contextKey(tilesLeft, junme, lastActor, atSelfRiichi, atSelfChiPon, atOpponentKakan) {
  return `${tilesLeft}|${junme}|${lastActor}|${Boolean(atSelfRiichi)}|${Boolean(atSelfChiPon)}|${Boolean(atOpponentKakan)}`;
}

function removeOneTile(hand, tile) {
  if (!Array.isArray(hand) || !tile) return;
  let idx = hand.indexOf(tile);
  if (idx < 0) {
    const base = deakaTile(tile);
    idx = hand.findIndex(t => deakaTile(t) === base);
  }
  if (idx >= 0) hand.splice(idx, 1);
}

function cleanCall(e) {
  const out = { type: e.type };
  if (Number.isInteger(e.actor)) out.actor = e.actor;
  if (Number.isInteger(e.target)) out.target = e.target;
  if (typeof e.pai === 'string') out.pai = e.pai;
  if (Array.isArray(e.consumed)) out.consumed = e.consumed.filter(x => typeof x === 'string');
  return out;
}

function describeEvent(e, oya, nplayers) {
  if (!e) return '';
  const seatWind = s => (Number.isInteger(s) && s >= 0 && s < nplayers
    ? `${WINDS[((s - oya) % nplayers + nplayers) % nplayers]}家`
    : '');
  switch (e.type) {
    case 'start_kyoku': return '开局配牌';
    case 'tsumo': return `${seatWind(e.actor)} 摸牌`;
    case 'dahai': return `${seatWind(e.actor)} ${formatAction(e)}`;
    case 'chi':
    case 'pon':
    case 'daiminkan':
    case 'kakan':
    case 'ankan':
    case 'kita':
    case 'reach':
      return `${seatWind(e.actor)} ${formatAction(e)}`;
    case 'hora': return `${seatWind(e.actor)} 和牌`;
    case 'ryukyoku': return '流局';
    default: return '';
  }
}

export function buildRoundTimeline(roundEvents, { actor = 0, is3p = false, turns = [] } = {}) {
  if (!Array.isArray(roundEvents) || !roundEvents.length || roundEvents[0]?.type !== 'start_kyoku') {
    return { frames: [], turnKeyByFrame: new Map(), frameIndexByTurnKey: new Map() };
  }
  const start = roundEvents[0];
  const nplayers = is3p ? 3 : 4;
  const oya = Number.isInteger(start.oya) ? start.oya : 0;
  const windIdx = 'ESWN'.indexOf(start.bakaze);
  const roundLabel = `${WINDS[windIdx >= 0 ? windIdx : 0] || '东'}${start.kyoku || 1}局`;
  const honba = Number(start.honba || 0);
  const scores = Array.isArray(start.scores)
    ? start.scores.slice(0, nplayers)
    : (is3p ? [35000, 35000, 35000] : [25000, 25000, 25000, 25000]);
  const hands = Array.from({ length: nplayers }, (_, s) =>
    Array.isArray(start.tehais?.[s]) ? [...start.tehais[s]] : []
  );
  const rivers = Array.from({ length: nplayers }, () => []);
  const calls = [];
  const doraMarkers = start.dora_marker ? [start.dora_marker] : [];
  const riichiSeats = [];
  const pendingRiichi = new Array(nplayers).fill(false);
  const riichiDiscardIdx = new Array(nplayers).fill(-1);
  let lastRiichiDiscard = null;
  const kitaCounts = is3p ? [0, 0, 0] : [];
  let left = is3p ? 55 : 70;
  let turn = 0;
  let kyotaku = Number.isInteger(start.kyotaku) && start.kyotaku >= 0 ? start.kyotaku : 0;
  let drawnTile = null;

  // Map contextKey -> turn_key for linking frames to self decision turns.
  const turnKeyByCtx = new Map();
  for (const t of turns || []) {
    if (!t || !t.turn_key) continue;
    const k = contextKey(
      t.tiles_left,
      t.junme,
      t.last_actor,
      t.turn_context?.actual?.type === 'reach' ? false : Boolean(t.at_self_riichi),
      Boolean(t.at_self_chi_pon),
      Boolean(t.at_opponent_kakan),
    );
    if (!turnKeyByCtx.has(k)) turnKeyByCtx.set(k, t.turn_key);
  }
  // Also allow fallback match by (tiles_left, junme, last_actor) when flags are omitted on turn objects.
  const turnKeyByLoose = new Map();
  for (const t of turns || []) {
    if (!t || !t.turn_key) continue;
    const lk = `${t.tiles_left}|${t.junme}|${t.last_actor}`;
    if (!turnKeyByLoose.has(lk)) turnKeyByLoose.set(lk, t.turn_key);
  }

  const frames = [];
  const turnKeyByFrame = new Map();
  const frameIndexByTurnKey = new Map();

  function pushFrame(e, activeSeat, triggerKey = null, looseKey = null) {
    const idx = frames.length;
    const sortedHands = hands.map((h, s) => {
      const isDraw = Boolean(drawnTile && drawnTile.seat === s && h.length % 3 === 2);
      return sortHandTiles(h, isDraw);
    });
    frames.push({
      index: idx,
      event_type: e.type,
      active_seat: Number.isInteger(activeSeat) ? activeSeat : null,
      description: describeEvent(e, oya, nplayers),
      round_label: roundLabel,
      honba,
      junme: turn,
      tiles_left: left,
      oya,
      kyotaku,
      scores: [...scores],
      dora_markers: [...doraMarkers],
      riichi_seats: [...riichiSeats],
      riichi_discard_indices: [...riichiDiscardIdx],
      rivers: rivers.map(r => [...r]),
      kita_counts: [...kitaCounts],
      calls: calls.map(c => ({ ...c, ...(c.consumed ? { consumed: [...c.consumed] } : {}) })),
      hands: sortedHands,
      drawn_seat: drawnTile ? drawnTile.seat : null,
      last_discard_seat: e.type === 'dahai' && Number.isInteger(e.actor) ? e.actor : null,
    });
    const tk = (triggerKey && turnKeyByCtx.get(triggerKey)) || (looseKey && turnKeyByLoose.get(looseKey)) || null;
    if (tk && !frameIndexByTurnKey.has(tk)) {
      turnKeyByFrame.set(idx, tk);
      frameIndexByTurnKey.set(tk, idx);
    }
  }

  pushFrame(start, oya);

  for (let i = 1; i < roundEvents.length; i += 1) {
    const e = roundEvents[i];
    if (!e || typeof e.type !== 'string') continue;
    const kind = e.type;
    const who = e.actor;

    if (kind === 'dora' && e.dora_marker) {
      doraMarkers.push(e.dora_marker);
      if (frames.length) frames[frames.length - 1].dora_markers = [...doraMarkers];
      continue;
    }
    if (kind === 'reach_accepted' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      scores[who] -= 1000;
      kyotaku += 1;
      if (!riichiSeats.includes(who)) riichiSeats.push(who);
      if (frames.length) {
        const prev = frames[frames.length - 1];
        prev.scores = [...scores];
        prev.kyotaku = kyotaku;
        prev.riichi_seats = [...riichiSeats];
      }
      continue;
    }
    if (kind === 'tsumo' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      if (e.pai) hands[who].push(e.pai);
      drawnTile = { seat: who, pai: e.pai || '' };
      left -= 1;
      if (who === actor) turn += 1;
    } else if (kind === 'dahai' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      removeOneTile(hands[who], e.pai);
      drawnTile = null;
      if (e.pai) rivers[who].push(e.pai);
      if (pendingRiichi[who]) {
        riichiDiscardIdx[who] = rivers[who].length - 1;
        pendingRiichi[who] = false;
        lastRiichiDiscard = { actor: who, index: riichiDiscardIdx[who] };
      } else {
        lastRiichiDiscard = null;
      }
    } else if (kind === 'reach' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      pendingRiichi[who] = true;
    } else if ((kind === 'chi' || kind === 'pon' || kind === 'daiminkan') && Number.isInteger(who) && who >= 0 && who < nplayers) {
      for (const t of e.consumed || []) removeOneTile(hands[who], t);
      drawnTile = null;
      if (lastRiichiDiscard && e.target === lastRiichiDiscard.actor) {
        riichiDiscardIdx[lastRiichiDiscard.actor] = -1;
        pendingRiichi[lastRiichiDiscard.actor] = true;
      }
      lastRiichiDiscard = null;
      calls.push(cleanCall(e));
      if (who === actor && (kind === 'chi' || kind === 'pon')) turn += 1;
    } else if (kind === 'kakan' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      removeOneTile(hands[who], e.pai);
      drawnTile = null;
      calls.push(cleanCall(e));
    } else if (kind === 'ankan' && Number.isInteger(who) && who >= 0 && who < nplayers) {
      for (const t of e.consumed || []) removeOneTile(hands[who], t);
      drawnTile = null;
      calls.push(cleanCall(e));
    } else if (kind === 'kita' && is3p && Number.isInteger(who) && who >= 0 && who < nplayers) {
      removeOneTile(hands[who], e.pai || 'N');
      drawnTile = null;
      kitaCounts[who] += 1;
    }

    if (!FRAME_TYPES.has(kind)) continue;
    const isTrigger =
      (who === actor && (kind === 'tsumo' || kind === 'chi' || kind === 'pon' || kind === 'reach' || kind === 'kita')) ||
      (who !== actor && (kind === 'dahai' || kind === 'kakan' || kind === 'ankan'));
    const trigKey = isTrigger
      ? contextKey(left, turn, who, kind === 'reach', kind === 'chi' || kind === 'pon', kind === 'kakan')
      : null;
    const looseKey = isTrigger ? `${left}|${turn}|${who}` : null;
    pushFrame(e, Number.isInteger(who) ? who : null, trigKey, looseKey);
  }

  return { frames, turnKeyByFrame, frameIndexByTurnKey };
}

// Practical view: deduct rivers + open melds (consumed only, so claimed discard is NOT double-counted)
// + kakan added tile + kita + dora indicators + self hand.
// God view: also deduct all opponents' hands.
export function computeRemainingTiles(frame, { actor = 0, is3p = false, mode = 'practical' } = {}) {
  const template = is3p ? SUIT_TILES_3P : SUIT_TILES_4P;
  const seen = new Map();
  for (const suit of Object.keys(template)) {
    for (const code of template[suit]) seen.set(code, 0);
  }
  const addSeen = raw => {
    const base = deakaTile(raw);
    if (base && seen.has(base)) seen.set(base, seen.get(base) + 1);
  };

  if (frame) {
    for (const r of frame.rivers || []) {
      for (const t of r || []) addSeen(t);
    }
    for (const c of frame.calls || []) {
      if (!c) continue;
      if (c.type === 'kakan') {
        if (c.pai) addSeen(c.pai);
      } else if (FUURO_TYPES.has(c.type)) {
        // Claimed discard for chi/pon/daiminkan is already in rivers[c.target]; only deduct consumed[].
        for (const t of c.consumed || []) addSeen(t);
      }
    }
    if (is3p) {
      for (const cnt of frame.kita_counts || []) {
        for (let k = 0; k < (Number(cnt) || 0); k += 1) addSeen('N');
      }
    }
    for (const d of frame.dora_markers || []) addSeen(d);
    const hands = frame.hands || [];
    if (mode === 'god') {
      for (const h of hands) {
        for (const t of h || []) addSeen(t);
      }
    } else if (Array.isArray(hands[actor])) {
      for (const t of hands[actor]) addSeen(t);
    }
  }

  const doraSet = doraSetFromIndicators(frame?.dora_markers || [], is3p);
  const rows = {};
  let totalRemaining = 0;
  let totalSeen = 0;
  for (const suit of ['m', 'p', 's', 'z']) {
    rows[suit] = template[suit].map(code => {
      const s = Math.min(4, seen.get(code) || 0);
      const rem = Math.max(0, 4 - s);
      totalSeen += s;
      totalRemaining += rem;
      return { code, seen: s, remaining: rem, isDora: doraSet.has(code) };
    });
  }
  return { rows, totalRemaining, totalSeen, doraSet };
}

// Phase 12: Pure-frontend wall view (actual draw order + unseen tail tiles).
export function buildWallView(roundEvents, currentFrameIndex = 0, { is3p = false } = {}) {
  const template = is3p ? SUIT_TILES_3P : SUIT_TILES_4P;
  if (!Array.isArray(roundEvents) || !roundEvents.length || roundEvents[0]?.type !== 'start_kyoku') {
    return {
      orderedDraws: [],
      unseenTiles: [],
      totalDrawn: 0,
      totalFuture: 0,
      totalUnseen: 0,
    };
  }
  const start = roundEvents[0];
  const nplayers = is3p ? 3 : 4;
  const doraMarkers = start.dora_marker ? [start.dora_marker] : [];
  const usedCounts = new Map();
  for (const suit of Object.keys(template)) {
    for (const code of template[suit]) usedCounts.set(code, 0);
  }
  const addUsed = raw => {
    const base = deakaTile(raw);
    if (base && usedCounts.has(base)) usedCounts.set(base, usedCounts.get(base) + 1);
  };

  for (let s = 0; s < nplayers; s += 1) {
    for (const t of start.tehais?.[s] || []) addUsed(t);
  }
  if (start.dora_marker) addUsed(start.dora_marker);

  const orderedDraws = [];
  let frameIdx = 0; // index 0 is start_kyoku
  for (let i = 1; i < roundEvents.length; i += 1) {
    const e = roundEvents[i];
    if (!e || typeof e.type !== 'string') continue;
    if (e.type === 'dora' && e.dora_marker) {
      doraMarkers.push(e.dora_marker);
      addUsed(e.dora_marker);
      continue;
    }
    if (!FRAME_TYPES.has(e.type)) continue;
    frameIdx += 1;
    if (e.type === 'tsumo' && e.pai) {
      addUsed(e.pai);
      orderedDraws.push({
        code: e.pai,
        frameIndex: frameIdx,
        drawn: frameIdx <= currentFrameIndex,
      });
    }
  }

  const doraSet = doraSetFromIndicators(doraMarkers, is3p);
  let totalDrawn = 0;
  let totalFuture = 0;
  for (const item of orderedDraws) {
    item.isDora = doraSet.has(deakaTile(item.code));
    if (item.drawn) totalDrawn += 1;
    else totalFuture += 1;
  }

  const unseenTiles = [];
  for (const suit of ['m', 'p', 's', 'z']) {
    for (const code of template[suit]) {
      const used = usedCounts.get(code) || 0;
      const rem = Math.max(0, 4 - used);
      for (let k = 0; k < rem; k += 1) {
        unseenTiles.push({ code, isDora: doraSet.has(code) });
      }
    }
  }

  return {
    orderedDraws,
    unseenTiles,
    totalDrawn,
    totalFuture,
    totalUnseen: unseenTiles.length,
  };
}

export function findJunmeFrameIndex(frames, targetJunme) {
  if (!Array.isArray(frames) || !frames.length) return 0;
  const clamped = Math.max(0, Number(targetJunme) || 0);
  if (clamped === 0) return 0;
  const exact = frames.findIndex(f => Number(f.junme || 0) >= clamped);
  return exact >= 0 ? exact : frames.length - 1;
}
