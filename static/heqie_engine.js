// Pure ES module for riichi mahjong shanten, ukeire, and heqie problem generation (Node-compatible).
export const TILE_CODES = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];

const TILE_INDEX = new Map(TILE_CODES.map((code, idx) => [code, idx]));
const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
const RED_MAP = { '0m': '5mr', '0p': '5pr', '0s': '5sr' };
const RED_CODES = new Set(['5mr', '5pr', '5sr']);

export function normalizeTile(code) {
  if (typeof code !== 'string') return '';
  const trimmed = code.trim();
  return Object.hasOwn(RED_MAP, trimmed) ? RED_MAP[trimmed] : trimmed;
}

export function isRedTile(code) {
  return RED_CODES.has(normalizeTile(code));
}

export function tileToIndex(code) {
  const norm = normalizeTile(code);
  if (RED_CODES.has(norm)) return TILE_INDEX.get(norm.slice(0, 2));
  return TILE_INDEX.has(norm) ? TILE_INDEX.get(norm) : -1;
}

export function indexToTile(index) {
  return TILE_CODES[index] || '';
}

export function sortHand(tiles) {
  return [...tiles].map(normalizeTile).sort((a, b) => {
    const diff = tileToIndex(a) - tileToIndex(b);
    if (diff !== 0) return diff;
    return Number(isRedTile(a)) - Number(isRedTile(b));
  });
}

export function handToCounts(tiles) {
  if (!Array.isArray(tiles)) throw new Error('手牌必须为数组');
  const counts = new Array(34).fill(0);
  const redSeen = new Set();
  for (const raw of tiles) {
    const code = normalizeTile(raw);
    const idx = tileToIndex(code);
    if (idx < 0) throw new Error(`无效的牌面: ${raw}`);
    if (RED_CODES.has(code)) {
      if (redSeen.has(code)) throw new Error(`赤宝牌重复: ${code}`);
      redSeen.add(code);
    }
    counts[idx] += 1;
    if (counts[idx] > 4) throw new Error(`单种牌超过 4 张: ${TILE_CODES[idx]}`);
  }
  return counts;
}

export function calculateChiitoitsuShanten(counts) {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] > 0) kinds += 1;
    if (counts[i] >= 2) pairs += 1;
  }
  return 6 - pairs + Math.max(0, 7 - kinds);
}

export function calculateKokushiShanten(counts) {
  let kinds = 0;
  let hasPair = 0;
  for (const i of YAOCHU) {
    if (counts[i] > 0) {
      kinds += 1;
      if (counts[i] >= 2) hasPair = 1;
    }
  }
  return 13 - kinds - hasPair;
}

export function calculateStandardShantenForMelds(countsInput, meldCount = 0, targetMin = -1, hasTarget = false) {
  const counts = countsInput.slice();
  const maxGroups = Math.max(0, 4 - meldCount);
  let best = 8;

  function dfsTaatsu(idx, mentsu, taatsu, hasPair) {
    if (best <= targetMin) return;
    const minPossible = 8 - (meldCount + maxGroups) - (meldCount + mentsu) - hasPair;
    if (minPossible >= best) return;
    if (hasTarget && minPossible > targetMin) return;
    const score = 8 - (meldCount + mentsu) * 2 - taatsu - hasPair;
    if (score < best) best = score;
    if (mentsu + taatsu >= maxGroups) return;

    while (idx < 34 && counts[idx] === 0) idx += 1;
    if (idx >= 34) return;

    if (counts[idx] >= 2) {
      counts[idx] -= 2;
      dfsTaatsu(idx, mentsu, taatsu + 1, hasPair);
      counts[idx] += 2;
    }
    if (idx < 27) {
      const rank = idx % 9;
      if (rank <= 7 && counts[idx + 1] > 0) {
        counts[idx] -= 1;
        counts[idx + 1] -= 1;
        dfsTaatsu(idx, mentsu, taatsu + 1, hasPair);
        counts[idx] += 1;
        counts[idx + 1] += 1;
      }
      if (rank <= 6 && counts[idx + 2] > 0) {
        counts[idx] -= 1;
        counts[idx + 2] -= 1;
        dfsTaatsu(idx, mentsu, taatsu + 1, hasPair);
        counts[idx] += 1;
        counts[idx + 2] += 1;
      }
    }
    dfsTaatsu(idx + 1, mentsu, taatsu, hasPair);
  }

  function dfsMentsu(idx, mentsu, hasPair) {
    if (best <= targetMin) return;
    while (idx < 34 && counts[idx] === 0) idx += 1;
    if (idx >= 34) {
      dfsTaatsu(0, mentsu, 0, hasPair);
      return;
    }
    if (mentsu < maxGroups && counts[idx] >= 3) {
      counts[idx] -= 3;
      dfsMentsu(idx, mentsu + 1, hasPair);
      counts[idx] += 3;
    }
    if (mentsu < maxGroups && idx < 27 && idx % 9 <= 6 && counts[idx + 1] > 0 && counts[idx + 2] > 0) {
      counts[idx] -= 1;
      counts[idx + 1] -= 1;
      counts[idx + 2] -= 1;
      dfsMentsu(idx, mentsu + 1, hasPair);
      counts[idx] += 1;
      counts[idx + 1] += 1;
      counts[idx + 2] += 1;
    }
    dfsMentsu(idx + 1, mentsu, hasPair);
  }

  for (let i = 0; i < 34; i += 1) {
    if (counts[i] >= 2) {
      counts[i] -= 2;
      dfsMentsu(0, 0, 1);
      counts[i] += 2;
      if (best <= targetMin) return best;
    }
  }
  dfsMentsu(0, 0, 0);
  return best;
}

export function calculateStandardShanten(countsInput, targetMin = -1, hasTarget = false) {
  return calculateStandardShantenForMelds(countsInput, 0, targetMin, hasTarget);
}

export function calculateShanten(counts, targetMin = -1, hasTarget = false) {
  const chiitoi = calculateChiitoitsuShanten(counts);
  if (chiitoi < 0) return chiitoi;
  if (hasTarget && chiitoi <= targetMin) return chiitoi;
  const kokushi = calculateKokushiShanten(counts);
  if (kokushi < 0) return kokushi;
  if (hasTarget && kokushi <= targetMin) return kokushi;
  const minSpecial = Math.min(chiitoi, kokushi);
  const std = calculateStandardShanten(counts, targetMin, hasTarget);
  return Math.min(std, minSpecial);
}

export function analyzeDiscards(hand14, visibleTiles = []) {
  if (!Array.isArray(hand14) || hand14.length !== 14) {
    throw new Error('何切分析需要恰好 14 张手牌');
  }
  const sorted = sortHand(hand14);
  const counts = handToCounts(sorted);
  const baseShanten = calculateShanten(counts);
  const remaining = counts.map(c => 4 - c);
  if (Array.isArray(visibleTiles)) {
    for (const vis of visibleTiles) {
      const vi = tileToIndex(vis);
      if (vi >= 0 && remaining[vi] > 0) remaining[vi] -= 1;
    }
  }
  const seenCodes = new Set();
  const candidates = [];

  for (const code of sorted) {
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);
    const idx = tileToIndex(code);
    const red = isRedTile(code);
    counts[idx] -= 1;
    const afterShanten = calculateShanten(counts);
    const ukeire = [];
    let totalUkeire = 0;
    if (afterShanten >= 0) {
      for (let t = 0; t < 34; t += 1) {
        if (remaining[t] <= 0 || counts[t] >= 4) continue;
        counts[t] += 1;
        if (calculateShanten(counts, afterShanten - 1, true) < afterShanten) {
          ukeire.push({ tile: TILE_CODES[t], count: remaining[t] });
          totalUkeire += remaining[t];
        }
        counts[t] -= 1;
      }
    }
    counts[idx] += 1;
    candidates.push({
      tile: code,
      index: idx,
      isRed: red,
      afterShanten,
      isBackslide: afterShanten > baseShanten,
      ukeire,
      totalUkeire,
      isOptimal: false,
    });
  }

  candidates.sort((a, b) => {
    if (a.afterShanten !== b.afterShanten) return a.afterShanten - b.afterShanten;
    if (a.totalUkeire !== b.totalUkeire) return b.totalUkeire - a.totalUkeire;
    if (a.isRed !== b.isRed) return Number(a.isRed) - Number(b.isRed);
    return a.index - b.index;
  });

  const best = candidates[0];
  for (const c of candidates) {
    c.isOptimal =
      c.afterShanten === best.afterShanten &&
      c.totalUkeire === best.totalUkeire &&
      (!c.isRed || best.isRed);
  }

  return {
    hand: sorted,
    baseShanten,
    bestShanten: best.afterShanten,
    bestUkeire: best.totalUkeire,
    candidates,
  };
}

// Compute 1-shanten good-shape ukeire ratio (draws that reach a wait with >= 6 remaining tiles).
export function analyzeGoodShape(hand14, discardCode, visibleTiles = []) {
  if (!Array.isArray(hand14) || hand14.length !== 14) return null;
  const counts = handToCounts(hand14.map(normalizeTile));
  const discardIdx = tileToIndex(discardCode);
  if (discardIdx < 0 || counts[discardIdx] <= 0) return null;

  const remaining = counts.map(c => 4 - c);
  if (Array.isArray(visibleTiles)) {
    for (const vis of visibleTiles) {
      const vi = tileToIndex(vis);
      if (vi >= 0 && remaining[vi] > 0) remaining[vi] -= 1;
    }
  }

  counts[discardIdx] -= 1;
  if (calculateShanten(counts) !== 1) {
    counts[discardIdx] += 1;
    return null;
  }

  let totalUkeire = 0;
  let goodShapeUkeire = 0;
  const ukeire = [];

  for (let t = 0; t < 34; t += 1) {
    if (remaining[t] <= 0 || counts[t] >= 4) continue;
    counts[t] += 1;
    const afterDraw = calculateShanten(counts, 0, true);
    if (afterDraw === 0) {
      let bestWaitCount = 0;
      const seenDiscard = new Set();
      for (let d = 0; d < 34; d += 1) {
        if (counts[d] <= 0 || seenDiscard.has(d)) continue;
        seenDiscard.add(d);
        counts[d] -= 1;
        if (calculateShanten(counts, 0, true) === 0) {
          let waitCount = 0;
          for (let w = 0; w < 34; w += 1) {
            if (counts[w] >= 4) continue;
            const avail = remaining[w] - (w === t ? 1 : 0);
            if (avail <= 0) continue;
            counts[w] += 1;
            if (calculateShanten(counts, -1, true) === -1) waitCount += avail;
            counts[w] -= 1;
          }
          if (waitCount > bestWaitCount) bestWaitCount = waitCount;
        }
        counts[d] += 1;
      }
      const cnt = remaining[t];
      const isGoodShape = bestWaitCount >= 6;
      totalUkeire += cnt;
      if (isGoodShape) goodShapeUkeire += cnt;
      ukeire.push({ tile: TILE_CODES[t], count: cnt, bestWaitCount, isGoodShape });
    }
    counts[t] -= 1;
  }

  counts[discardIdx] += 1;
  return {
    totalUkeire,
    goodShapeUkeire,
    badShapeUkeire: totalUkeire - goodShapeUkeire,
    goodShapeRate: totalUkeire > 0 ? goodShapeUkeire / totalUkeire : null,
    ukeire,
  };
}

export function enrichGoodShape(analysis, { visibleTiles = [], topN = 5 } = {}) {
  if (!analysis || !Array.isArray(analysis.candidates)) return analysis;
  const targetCount = Math.min(analysis.candidates.length, Math.max(1, topN));
  const candidates = analysis.candidates.map((cand, idx) => {
    if (idx >= targetCount || cand.afterShanten !== 1) return cand;
    const gs = analyzeGoodShape(analysis.hand, cand.tile, visibleTiles);
    if (!gs) return cand;
    return {
      ...cand,
      goodShapeUkeire: gs.goodShapeUkeire,
      badShapeUkeire: gs.badShapeUkeire,
      goodShapeRate: gs.goodShapeRate,
      ukeireDetails: gs.ukeire,
    };
  });
  return { ...analysis, candidates };
}

function buildDeck() {
  const deck = [];
  for (let i = 0; i < 34; i += 1) {
    const base = TILE_CODES[i];
    if (base === '5m' || base === '5p' || base === '5s') {
      deck.push(base, base, base, `${base}r`);
    } else {
      deck.push(base, base, base, base);
    }
  }
  return deck;
}

function takeFromPool(pool, idx, count) {
  const picked = [];
  for (let k = pool.length - 1; k >= 0 && picked.length < count; k -= 1) {
    if (tileToIndex(pool[k]) === idx) {
      picked.push(pool.splice(k, 1)[0]);
    }
  }
  if (picked.length < count) {
    pool.push(...picked);
    return null;
  }
  return picked;
}

function takeTile(pool, targetIdx) {
  const pos = pool.findIndex(code => tileToIndex(code) === targetIdx);
  if (pos < 0) return null;
  return pool.splice(pos, 1)[0];
}

function sampleCandidateHand(targetShanten, rng) {
  const pool = buildDeck();
  // Shuffle deck first so red 5s appear naturally inside groups or fillers.
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const hand = [];
  const mentsuGoal = targetShanten === 1 ? (rng() < 0.65 ? 2 : 3) : (rng() < 0.6 ? 1 : 2);

  for (let m = 0; m < mentsuGoal && hand.length <= 11; m += 1) {
    if (rng() < 0.72) {
      const suit = Math.floor(rng() * 3);
      const start = Math.floor(rng() * 7);
      const a = takeTile(pool, suit * 9 + start);
      const b = a ? takeTile(pool, suit * 9 + start + 1) : null;
      const c = b ? takeTile(pool, suit * 9 + start + 2) : null;
      if (a && b && c) hand.push(a, b, c);
      else {
        if (a) pool.push(a);
        if (b) pool.push(b);
      }
    } else {
      const idx = Math.floor(rng() * 34);
      const group = takeFromPool(pool, idx, 3);
      if (group) hand.push(...group);
    }
  }

  // Add 2-3 partial shapes (pairs or ryanmen/kanchan) so target shanten hits quickly.
  const taatsuGoal = targetShanten === 1 ? 3 : 2;
  for (let t = 0; t < taatsuGoal && hand.length <= 12; t += 1) {
    if (rng() < 0.45) {
      const idx = Math.floor(rng() * 34);
      const pair = takeFromPool(pool, idx, 2);
      if (pair) hand.push(...pair);
    } else {
      const suit = Math.floor(rng() * 3);
      const gap = rng() < 0.72 ? 1 : 2;
      const start = Math.floor(rng() * (9 - gap));
      const a = takeTile(pool, suit * 9 + start);
      const b = a ? takeTile(pool, suit * 9 + start + gap) : null;
      if (a && b) hand.push(a, b);
      else if (a) pool.push(a);
    }
  }

  while (hand.length < 14 && pool.length > 0) {
    hand.push(pool.pop());
  }
  return hand.length === 14 ? hand : null;
}

export const FALLBACK_HANDS = {
  1: [
    ['1m', '2m', '3m', '4m', '5mr', '6p', '7p', '8p', '2s', '3s', '5s', '6s', 'E', 'E'],
    ['2m', '3m', '4m', '5mr', '6m', '3p', '4p', '5pr', '7p', '8p', '3s', '4s', '9s', '9s'],
    ['1m', '2m', '3m', '5m', '6m', '2p', '3p', '5p', '5pr', '8p', '7s', '8s', '9s', 'W'],
  ],
  2: [
    ['1m', '2m', '3m', '5mr', '6m', '2p', '3p', '5p', '8p', '9p', '3s', '4s', 'E', 'E'],
    ['2m', '3m', '4m', '5m', '7m', '2p', '4p', '5pr', '7p', '3s', '5sr', '6s', 'N', 'N'],
    ['1m', '2m', '3m', '5m', '8m', '3p', '4p', '6p', '2s', '4s', '5sr', '7s', 'F', 'F'],
  ],
  3: [
    ['1m', '2m', '5m', '7m', '2p', '3p', '6p', '8p', '4s', '5sr', '9s', 'E', 'E', 'W'],
    ['2m', '3m', '6m', '8m', '1p', '2p', '5pr', '6p', '2s', '4s', '7s', '7s', 'S', 'C'],
    ['2m', '3m', '7m', '9m', '1p', '3p', '6p', '7p', '2s', '5sr', '6s', '9s', 'F', 'F'],
  ],
  complex: [
    ['2m', '3m', '4m', '4m', '5mr', '6m', '2p', '3p', '7p', '8p', '5s', '6s', 'E', 'E'],
    ['3m', '4m', '5mr', '5m', '6m', '3p', '4p', '5p', '6p', '2s', '3s', '8s', '8s', 'W'],
    ['2m', '3m', '3m', '4m', '7m', '3p', '4p', '7p', '9p', '4s', '5sr', '7s', '9s', '9s'],
  ],
};

function hasComplexShape(hand) {
  const counts = handToCounts(hand);
  for (let s = 0; s < 3; s += 1) {
    const base = s * 9;
    // Middle bulge (e.g. 34556 or 4456 or 3345) or 4-tile connected run (3456)
    for (let r = 0; r <= 5; r += 1) {
      if (counts[base + r] > 0 && counts[base + r + 1] > 0 && counts[base + r + 2] > 0 && counts[base + r + 3] > 0) {
        return true;
      }
    }
    for (let r = 0; r <= 6; r += 1) {
      const a = counts[base + r];
      const b = counts[base + r + 1];
      const c = counts[base + r + 2];
      if (a > 0 && b > 0 && c > 0 && (a >= 2 || b >= 2 || c >= 2)) return true;
    }
  }
  return false;
}

function sampleOpeningHand(rng) {
  const pool = buildDeck();
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 14);
}

function matchesMode(shanten, mode) {
  if (mode === '1') return shanten === 1;
  if (mode === '2') return shanten === 2;
  if (mode === '3') return shanten === 3;
  return shanten === 1 || shanten === 2;
}

// Real-time discard ukeire / tenpai / furiten preview (supports closed 14-tile and open 11/8/5/2-tile hands).
export function previewDiscard(hand, discardTile, opts = {}) {
  if (!Array.isArray(hand) || hand.length % 3 !== 2 || hand.length < 2 || hand.length > 14) {
    return null;
  }
  const normHand = hand.map(normalizeTile);
  const normDiscard = normalizeTile(discardTile);
  const discardIdx = tileToIndex(normDiscard);
  if (discardIdx < 0) return null;

  let counts;
  try {
    counts = handToCounts(normHand);
  } catch {
    return null;
  }
  if (counts[discardIdx] <= 0) return null;

  const inferredMelds = opts.meldCount ?? Math.floor((14 - normHand.length) / 3);
  const shantenFn = inferredMelds > 0
    ? (c, tMin = -1, hasT = false) => calculateStandardShantenForMelds(c, inferredMelds, tMin, hasT)
    : calculateShanten;

  const remaining = counts.map(c => 4 - c);
  if (Array.isArray(opts.visibleTiles)) {
    for (const vis of opts.visibleTiles) {
      const vi = tileToIndex(vis);
      if (vi >= 0 && remaining[vi] > 0) remaining[vi] -= 1;
    }
  }

  const baseShanten = shantenFn(counts);
  counts[discardIdx] -= 1;
  const afterShanten = shantenFn(counts);
  const isBackslide = afterShanten > baseShanten;

  const ukeire = [];
  let totalUkeire = 0;
  const waits = [];
  const riverSet = new Set(
    Array.isArray(opts.riverTiles)
      ? opts.riverTiles.map(t => tileToIndex(t)).filter(i => i >= 0)
      : []
  );
  const is3p = Boolean(opts.is3p);
  // Check waits even if physically exhausted when at tenpai (for furiten detection).
  if (afterShanten >= 0) {
    for (let t = 0; t < 34; t += 1) {
      if (is3p && t >= 1 && t <= 7) continue;
      if (counts[t] >= 4) continue;
      counts[t] += 1;
      const improves = shantenFn(counts, afterShanten - 1, true) < afterShanten;
      counts[t] -= 1;
      if (!improves) continue;
      if (afterShanten === 0) waits.push(TILE_CODES[t]);
      if (remaining[t] > 0) {
        ukeire.push({ tile: TILE_CODES[t], count: remaining[t] });
        totalUkeire += remaining[t];
      }
    }
  }
  const furiten = afterShanten === 0 && waits.some(code => riverSet.has(tileToIndex(code)));

  return {
    tile: normDiscard,
    baseShanten,
    afterShanten,
    isBackslide,
    ukeire,
    totalUkeire,
    waits,
    furiten,
  };
}

function pickLegalDoraIndicator(hand, rng) {
  const pool = buildDeck();
  const handCopy = [...hand];
  for (const h of handCopy) {
    const pos = pool.indexOf(normalizeTile(h));
    if (pos >= 0) pool.splice(pos, 1);
  }
  if (!pool.length) return '1m';
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

export function generateHand(mode = '1-2', rng = Math.random) {
  const validMode = ['1', '2', '3', 'complex', '1-2'].includes(mode) ? mode : '1-2';
  const maxAttempts = validMode === 'complex' ? 320 : 200;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let hand;
    if (validMode === '3') {
      hand = sampleOpeningHand(rng);
    } else {
      const target = validMode === '1' ? 1 : validMode === '2' ? 2 : (rng() < 0.55 ? 1 : 2);
      hand = sampleCandidateHand(target, rng);
    }
    if (!hand) continue;
    let baseShanten;
    try {
      baseShanten = calculateShanten(handToCounts(hand));
    } catch {
      continue;
    }
    if (!matchesMode(baseShanten, validMode)) continue;
    if (validMode === 'complex' && !hasComplexShape(hand)) continue;
    // Pick doraIndicator BEFORE analyzeDiscards so all ukeire counts match previewDiscard/analyzeGoodShape.
    const doraIndicator = pickLegalDoraIndicator(hand, rng);
    const analysis = analyzeDiscards(hand, [doraIndicator]);
    const minUkeire = analysis.candidates[analysis.candidates.length - 1]?.totalUkeire ?? 0;
    if (analysis.bestUkeire > 0 && analysis.bestUkeire > minUkeire && analysis.candidates.length >= 4) {
      return { ...analysis, doraIndicator };
    }
  }
  const pool = validMode === '1'
    ? FALLBACK_HANDS[1]
    : validMode === '2'
      ? FALLBACK_HANDS[2]
      : validMode === '3'
        ? FALLBACK_HANDS[3]
        : validMode === 'complex'
          ? FALLBACK_HANDS.complex
          : [...FALLBACK_HANDS[1], ...FALLBACK_HANDS[2]];
  const chosen = pool[Math.floor(rng() * pool.length) % pool.length];
  const doraIndicator = pickLegalDoraIndicator(chosen, rng);
  const analysis = analyzeDiscards(chosen, [doraIndicator]);
  return { ...analysis, doraIndicator };
}

export function actionsMatch(a, b) {
  if (!a || !b) return false;
  if (a.type !== b.type) return false;
  if (normalizeTile(a.pai || '') !== normalizeTile(b.pai || '')) return false;
  const ca = Array.isArray(a.consumed) ? a.consumed.map(normalizeTile).sort() : [];
  const cb = Array.isArray(b.consumed) ? b.consumed.map(normalizeTile).sort() : [];
  if (ca.length !== cb.length) return false;
  return ca.every((val, i) => val === cb[i]);
}
