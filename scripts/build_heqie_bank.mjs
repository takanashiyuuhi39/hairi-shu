// Offline deterministic generator & strict verifier for 100 original MIT heqie puzzles.
// Usage: node scripts/build_heqie_bank.mjs
// NOT included in Cloud Run deployment ZIP.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TILE_CODES,
  analyzeDiscards,
  analyzeGoodShape,
  calculateChiitoitsuShanten,
  calculateShanten,
  handToCounts,
  isRedTile,
  previewDiscard,
  sortHand,
  tileToIndex,
} from '../static/heqie_engine.js';
import { deakaTile, doraFromIndicator, formatTileText } from '../static/tiles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../static/heqie_bank.js');

const TOPIC_SPECS = [
  { key: 'isolated', label: '孤张与搭子取舍', shortLabel: '孤张搭子', count: 18, focus: 'ukeire', focusLabel: '最大进张' },
  { key: 'complex', label: '复合形与多面听', shortLabel: '复合形', count: 18, focus: 'ukeire', focusLabel: '最大进张' },
  { key: 'good_shape', label: '一向听好形率', shortLabel: '好形率', count: 18, focus: 'good_shape', focusLabel: '好形率优先' },
  { key: 'pair_head', label: '雀头固定与对子', shortLabel: '雀头对子', count: 16, focus: 'ukeire', focusLabel: '最大进张' },
  { key: 'dora_yaku', label: '宝牌与役牌取舍', shortLabel: '宝牌役牌', count: 15, focus: 'dora_yaku', focusLabel: '留宝留赤' },
  { key: 'wait_choice', label: '听牌选张与立直', shortLabel: '听牌选张', count: 15, focus: 'wait_choice', focusLabel: '听口宽度优先' },
];

function seededRng(seed = 20261001) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function buildDeck() {
  const deck = [];
  for (const base of TILE_CODES) {
    if (base === '5m' || base === '5p' || base === '5s') {
      deck.push(base, base, base, `${base}r`);
    } else {
      deck.push(base, base, base, base);
    }
  }
  return deck;
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function takeIdx(pool, idx) {
  const pos = pool.findIndex(c => tileToIndex(c) === idx);
  return pos >= 0 ? pool.splice(pos, 1)[0] : null;
}

function takeIdxCount(pool, idx, n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const t = takeIdx(pool, idx);
    if (!t) {
      pool.push(...out);
      return null;
    }
    out.push(t);
  }
  return out;
}

function pickDoraIndicator(hand, rng) {
  const pool = buildDeck();
  for (const h of hand) {
    const pos = pool.indexOf(h);
    if (pos >= 0) pool.splice(pos, 1);
  }
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

function pickDoraIndicatorForTile(hand, targetDoraBase, rng) {
  // Inverse dora mapping for 4p standard rules
  const inv = { E: 'N', S: 'E', W: 'S', N: 'W', P: 'C', F: 'P', C: 'F' };
  let indBase = inv[targetDoraBase] || '';
  if (!indBase) {
    const m = targetDoraBase.match(/^([1-9])([mps])$/);
    if (m) {
      const r = Number(m[1]);
      indBase = `${r === 1 ? 9 : r - 1}${m[2]}`;
    }
  }
  const counts = handToCounts(hand);
  const idx = tileToIndex(indBase);
  if (idx >= 0 && counts[idx] < 4) return indBase;
  return pickDoraIndicator(hand, rng);
}

function hasComplexShape(hand) {
  const counts = handToCounts(hand);
  for (let s = 0; s < 3; s += 1) {
    const base = s * 9;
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

function countPairs(hand) {
  const counts = handToCounts(hand);
  let pairs = 0;
  for (let i = 0; i < 34; i += 1) if (counts[i] >= 2) pairs += 1;
  return pairs;
}

function isYakuhaiPair(hand) {
  const counts = handToCounts(hand);
  // E(27), S(28), P(31), F(32), C(33)
  return [27, 28, 31, 32, 33].some(i => counts[i] >= 2);
}

function addMentsu(pool, hand, rng, preferSeqProb = 0.78) {
  if (rng() < preferSeqProb) {
    const suit = Math.floor(rng() * 3);
    const start = Math.floor(rng() * 7);
    const a = takeIdx(pool, suit * 9 + start);
    const b = a ? takeIdx(pool, suit * 9 + start + 1) : null;
    const c = b ? takeIdx(pool, suit * 9 + start + 2) : null;
    if (a && b && c) {
      hand.push(a, b, c);
      return true;
    }
    if (a) pool.push(a);
    if (b) pool.push(b);
    return false;
  }
  const idx = Math.floor(rng() * 34);
  const g = takeIdxCount(pool, idx, 3);
  if (g) {
    hand.push(...g);
    return true;
  }
  return false;
}

function addTaatsu(pool, hand, rng, ryanmenProb = 0.75) {
  const suit = Math.floor(rng() * 3);
  const gap = rng() < ryanmenProb ? 1 : 2;
  const start = gap === 1 ? (1 + Math.floor(rng() * 6)) : Math.floor(rng() * (9 - gap));
  const a = takeIdx(pool, suit * 9 + start);
  const b = a ? takeIdx(pool, suit * 9 + start + gap) : null;
  if (a && b) {
    hand.push(a, b);
    return true;
  }
  if (a) pool.push(a);
  return false;
}

function sampleIsolated(rng) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  const targetMentsu = rng() < 0.4 ? 2 : rng() < 0.75 ? 1 : 0;
  for (let i = 0; i < targetMentsu; i += 1) addMentsu(pool, hand, rng, 0.8);
  const targetTaatsu = 3 + (rng() < 0.5 ? 1 : 0);
  for (let i = 0; i < targetTaatsu && hand.length <= 12; i += 1) addTaatsu(pool, hand, rng, 0.55);
  if (rng() < 0.65 && hand.length <= 12) {
    const p = takeIdxCount(pool, Math.floor(rng() * 34), 2);
    if (p) hand.push(...p);
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function sampleComplex(rng) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  const suit = Math.floor(rng() * 3);
  const pattern = Math.floor(rng() * 3);
  if (pattern === 0) {
    // 5-tile middle bulge: r, r+1, r+1, r+2, r+3 (e.g. 34456)
    const r = Math.floor(rng() * 5);
    const need = [r, r + 1, r + 1, r + 2, r + 3];
    for (const x of need) {
      const t = takeIdx(pool, suit * 9 + x);
      if (t) hand.push(t);
    }
  } else if (pattern === 1) {
    // 4-tile run: r, r+1, r+2, r+3 (e.g. 3456)
    const r = Math.floor(rng() * 6);
    for (const x of [r, r + 1, r + 2, r + 3]) {
      const t = takeIdx(pool, suit * 9 + x);
      if (t) hand.push(t);
    }
  } else {
    // 6-tile connected/bulge: r, r+1, r+2, r+2, r+3, r+4
    const r = Math.floor(rng() * 4);
    for (const x of [r, r + 1, r + 2, r + 2, r + 3, r + 4]) {
      const t = takeIdx(pool, suit * 9 + x);
      if (t) hand.push(t);
    }
  }
  while (hand.length <= 10 && rng() < 0.75) {
    if (!addMentsu(pool, hand, rng, 0.85)) break;
  }
  if (hand.length <= 12) {
    const p = takeIdxCount(pool, Math.floor(rng() * 34), 2);
    if (p) hand.push(...p);
  }
  while (hand.length <= 12) {
    if (!addTaatsu(pool, hand, rng, 0.78)) break;
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function sampleGoodShape(rng) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  const mentsuGoal = rng() < 0.7 ? 2 : 3;
  for (let i = 0; i < mentsuGoal; i += 1) addMentsu(pool, hand, rng, 0.85);
  // Mix one ryanmen and one kanchan/penchan/pair to trigger genuine good-shape divergence!
  if (hand.length <= 12) addTaatsu(pool, hand, rng, 0.9);
  if (hand.length <= 12) addTaatsu(pool, hand, rng, 0.25);
  if (hand.length <= 12) {
    const p = takeIdxCount(pool, Math.floor(rng() * 34), 2);
    if (p) hand.push(...p);
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function samplePairHead(rng, idxCount) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  if (idxCount % 3 === 0) {
    // Chiitoitsu vs standard: 5 or 6 pairs
    const pairCount = rng() < 0.55 ? 6 : 5;
    const used = new Set();
    let tries = 0;
    while (used.size < pairCount && tries < 60) {
      tries += 1;
      const idx = Math.floor(rng() * 34);
      if (used.has(idx)) continue;
      const p = takeIdxCount(pool, idx, 2);
      if (p) {
        hand.push(...p);
        used.add(idx);
      }
    }
  } else {
    // Multi-pair standard: 3-4 pairs + 1-2 sequences
    const mCount = rng() < 0.5 ? 1 : 2;
    for (let i = 0; i < mCount; i += 1) addMentsu(pool, hand, rng, 0.85);
    const pGoal = 3 + (rng() < 0.45 ? 1 : 0);
    for (let i = 0; i < pGoal && hand.length <= 12; i += 1) {
      const idx = Math.floor(rng() * 34);
      if (hand.some(t => tileToIndex(t) === idx)) continue;
      const p = takeIdxCount(pool, idx, 2);
      if (p) hand.push(...p);
    }
  }
  const usedIdx = new Set(hand.map(tileToIndex));
  for (let i = pool.length - 1; i >= 0 && hand.length < 14; i -= 1) {
    const idx = tileToIndex(pool[i]);
    if (usedIdx.has(idx)) continue;
    hand.push(pool.splice(i, 1)[0]);
    usedIdx.add(idx);
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function sampleDoraYaku(rng) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  // Ensure at least one red 5 or yakuhai pair
  if (rng() < 0.65) {
    const reds = ['5mr', '5pr', '5sr'];
    const red = reds[Math.floor(rng() * reds.length)];
    const pos = pool.indexOf(red);
    if (pos >= 0) {
      hand.push(pool.splice(pos, 1)[0]);
      // Occasionally also pair a neighbor so red 5 stays useful
      const idx = tileToIndex(red);
      if (rng() < 0.55) {
        const plain5 = takeIdx(pool, idx);
        if (plain5) hand.push(plain5);
      } else {
        const nb = takeIdx(pool, idx - 1);
        if (nb) hand.push(nb);
      }
    }
  } else {
    const yakus = [27, 28, 31, 32, 33];
    const y = yakus[Math.floor(rng() * yakus.length)];
    const p = takeIdxCount(pool, y, 2);
    if (p) hand.push(...p);
  }
  const mGoal = rng() < 0.65 ? 2 : 1;
  for (let i = 0; i < mGoal && hand.length <= 11; i += 1) addMentsu(pool, hand, rng, 0.8);
  while (hand.length <= 11) {
    if (!addTaatsu(pool, hand, rng, 0.7)) break;
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function sampleWaitChoice(rng) {
  const pool = shuffle(buildDeck(), rng);
  const hand = [];
  // Build 3 completed melds + 1 connected 4-tile or 5-tile block to guarantee >=2 distinct tenpai cuts
  const mGoal = rng() < 0.55 ? 3 : 2;
  for (let i = 0; i < mGoal; i += 1) addMentsu(pool, hand, rng, 0.85);
  if (mGoal === 2) {
    // 4-tile connected run or bulge + pair
    const suit = Math.floor(rng() * 3);
    const r = Math.floor(rng() * 5);
    const shape = rng() < 0.5 ? [r, r + 1, r + 2, r + 3, r + 4] : [r, r + 1, r + 1, r + 2, r + 3];
    for (const x of shape) {
      const t = takeIdx(pool, suit * 9 + x);
      if (t) hand.push(t);
    }
    const p = takeIdxCount(pool, Math.floor(rng() * 34), 2);
    if (p) hand.push(...p);
  } else {
    // 3 melds -> 5 tiles remaining: add pair + 3-tile proto-shape
    const suit = Math.floor(rng() * 3);
    const r = Math.floor(rng() * 6);
    const extras = rng() < 0.55 ? [r, r + 1, r + 2] : [r, r + 1, r + 3];
    for (const x of extras) {
      const t = takeIdx(pool, suit * 9 + x);
      if (t) hand.push(t);
    }
    const p = takeIdxCount(pool, Math.floor(rng() * 34), 2);
    if (p) hand.push(...p);
  }
  while (hand.length < 14 && pool.length) hand.push(pool.pop());
  return hand.length === 14 ? hand : null;
}

function shantenLabel(n) {
  if (n <= -1) return '和牌';
  if (n === 0) return '听牌';
  return `${n}向听`;
}

function makeTip(topic, hand, doraInd, analysis, bestDiscards, meta) {
  const lead = formatTileText(bestDiscards[0]);
  const altStr = bestDiscards.length > 1
    ? `（或 ${bestDiscards.slice(1, 3).map(formatTileText).join('/')}）`
    : '';
  const bestCand = analysis.candidates.find(c => c.tile === bestDiscards[0]);
  const uke = bestCand ? bestCand.totalUkeire : analysis.bestUkeire;

  if (topic === 'isolated') {
    if (analysis.baseShanten >= 3) {
      return `3 向听配牌阶段优先清理孤张 ${lead}${altStr}，保留最高关联度搭子，总有效进张 ${uke} 枚。`;
    }
    return `当前 ${shantenLabel(analysis.baseShanten)}，拆舍低效张 ${lead}${altStr}可锁定最大进张 ${uke} 枚，避免搭子超载或冗余。`;
  }
  if (topic === 'complex') {
    return `保留核心复合形（中膨/四连/亚两面）的弹性，切 ${lead}${altStr}保持 ${shantenLabel(bestCand.afterShanten)}最大进张 ${uke} 枚。`;
  }
  if (topic === 'good_shape') {
    const gsPct = Math.round((meta.maxGoodShapeRate || 0) * 100);
    const badPct = Math.round((meta.minGoodShapeRate || 0) * 100);
    return `1 向听优先考虑听牌质量：切 ${lead}${altStr}好形进张率达 ${gsPct}%（共 ${uke} 枚），明显优于低好形分支（最低 ${badPct}%）。`;
  }
  if (topic === 'pair_head') {
    if (meta.isChiitoi) {
      return `多对子结构下七对子已接近听牌，切 ${lead}${altStr}兼顾路线转换与有效进张（${uke} 枚）。`;
    }
    return `多对子局面先理清雀头候选，切 ${lead}${altStr}维持 ${shantenLabel(bestCand.afterShanten)}最大进张 ${uke} 枚。`;
  }
  if (topic === 'dora_yaku') {
    const doraTile = doraFromIndicator(doraInd, false);
    const keepBits = [];
    if (hand.some(t => isRedTile(t))) keepBits.push('赤宝');
    if (doraTile && hand.some(t => deakaTile(t) === doraTile)) keepBits.push(`宝牌 ${formatTileText(doraTile)}`);
    if (isYakuhaiPair(hand)) keepBits.push('役牌对子');
    const keepTxt = keepBits.length ? keepBits.join('与') : '打点核心';
    return `优先留住 ${keepTxt}，切 ${lead}${altStr}在不损失最高进张（${uke} 枚）的前提下保住打点上限。`;
  }
  // wait_choice
  const waitsTxt = bestCand.ukeire.slice(0, 4).map(u => formatTileText(u.tile)).join('、');
  return `听牌选张以听口宽度为准：切 ${lead}${altStr}听 ${waitsTxt}${bestCand.ukeire.length > 4 ? ' 等' : ''}，剩余 ${uke} 枚（优于其他 ${meta.secondWait} 枚听口）。`;
}

function buildBank() {
  const rng = seededRng(20261001);
  const bank = [];
  const seenHands = new Set();

  for (const spec of TOPIC_SPECS) {
    let attempts = 0;
    let built = 0;
    const maxAttempts = spec.count * 2500;
    while (built < spec.count && attempts < maxAttempts) {
      attempts += 1;
      let rawHand = null;
      if (spec.key === 'isolated') rawHand = sampleIsolated(rng);
      else if (spec.key === 'complex') rawHand = sampleComplex(rng);
      else if (spec.key === 'good_shape') rawHand = sampleGoodShape(rng);
      else if (spec.key === 'pair_head') rawHand = samplePairHead(rng, built);
      else if (spec.key === 'dora_yaku') rawHand = sampleDoraYaku(rng);
      else if (spec.key === 'wait_choice') rawHand = sampleWaitChoice(rng);

      if (!rawHand || rawHand.length !== 14) continue;
      let hand;
      try {
        hand = sortHand(rawHand);
        handToCounts(hand);
      } catch {
        continue;
      }
      const key = hand.join(',');
      if (seenHands.has(key)) continue;

      let baseShanten;
      try {
        baseShanten = calculateShanten(handToCounts(hand));
      } catch {
        continue;
      }

      if (spec.key === 'isolated') {
        if (baseShanten < 1 || baseShanten > 3) continue;
      } else if (spec.key === 'complex') {
        if (baseShanten !== 1 && baseShanten !== 2) continue;
        if (!hasComplexShape(hand)) continue;
      } else if (spec.key === 'good_shape') {
        if (baseShanten !== 1) continue;
      } else if (spec.key === 'pair_head') {
        if (baseShanten < 0 || baseShanten > 2) continue;
        if (countPairs(hand) < 3) continue;
        const cnts = handToCounts(hand);
        if (cnts.some(c => c >= 3) && calculateChiitoitsuShanten(cnts) <= 1) continue;
      } else if (spec.key === 'dora_yaku') {
        if (baseShanten < 1 || baseShanten > 2) continue;
      } else if (spec.key === 'wait_choice') {
        if (baseShanten !== 0) continue;
      }

      let doraIndicator = pickDoraIndicator(hand, rng);
      if (spec.key === 'dora_yaku' && !hand.some(t => isRedTile(t))) {
        // Point dora indicator at a tile already in hand so the puzzle truly holds dora.
        const candidateDora = hand.find(t => {
          const b = deakaTile(t);
          return b !== 'E' && b !== 'S' && b !== 'W' && b !== 'N';
        }) || hand[0];
        doraIndicator = pickDoraIndicatorForTile(hand, deakaTile(candidateDora), rng);
      }

      try {
        handToCounts([...hand, doraIndicator]);
      } catch {
        continue;
      }

      const doraTile = doraFromIndicator(doraIndicator, false);
      const analysis = analyzeDiscards(hand, [doraIndicator]);
      const minUkeire = analysis.candidates[analysis.candidates.length - 1]?.totalUkeire ?? 0;
      if (analysis.bestUkeire <= 0 || analysis.bestUkeire <= minUkeire || analysis.candidates.length < 4) {
        continue;
      }

      let bestDiscards = [];
      const meta = {};

      if (spec.key === 'good_shape') {
        if (analysis.bestShanten !== 1) continue;
        const oneShanten = analysis.candidates.filter(c => c.afterShanten === 1);
        if (oneShanten.length < 3) continue;
        const scored = oneShanten.map(c => {
          const gs = analyzeGoodShape(hand, c.tile, [doraIndicator]);
          return { cand: c, rate: gs?.goodShapeRate ?? 0, gsUke: gs?.goodShapeUkeire ?? 0 };
        });
        const maxRate = Math.max(...scored.map(s => s.rate));
        const minRate = Math.min(...scored.map(s => s.rate));
        if (maxRate < 0.4 || maxRate - minRate < 0.15) continue;
        const topRateCands = scored.filter(s => Math.abs(s.rate - maxRate) < 1e-9);
        const maxUkeAtRate = Math.max(...topRateCands.map(s => s.cand.totalUkeire));
        const winners = topRateCands.filter(s => s.cand.totalUkeire === maxUkeAtRate);
        const hasPlainWinner = winners.some(w => !w.cand.isRed);
        bestDiscards = winners
          .filter(w => !hasPlainWinner || !w.cand.isRed || !winners.some(x => !x.cand.isRed && tileToIndex(x.cand.tile) === tileToIndex(w.cand.tile)))
          .map(w => w.cand.tile);
        meta.maxGoodShapeRate = maxRate;
        meta.minGoodShapeRate = minRate;
      } else if (spec.key === 'dora_yaku') {
        const hasRed = hand.some(t => isRedTile(t));
        const hasDora = doraTile && hand.some(t => deakaTile(t) === doraTile);
        const hasYakuhai = isYakuhaiPair(hand);
        if (!hasRed && !hasDora && !hasYakuhai) continue;
        const optCands = analysis.candidates.filter(c => c.isOptimal);
        const keepValue = optCands.filter(c => !isRedTile(c.tile) && deakaTile(c.tile) !== doraTile);
        if (!keepValue.length) continue;
        // Prefer puzzles where either a plain 5 beats red 5, or cutting non-dora beats cutting dora.
        const redOrDoraInHand = hand.some(t => isRedTile(t) || deakaTile(t) === doraTile);
        if (!redOrDoraInHand) continue;
        bestDiscards = keepValue.map(c => c.tile);
      } else if (spec.key === 'wait_choice') {
        if (analysis.bestShanten !== 0) continue;
        const tenpaiCands = analysis.candidates.filter(c => c.afterShanten === 0);
        if (tenpaiCands.length < 2) continue;
        const bestTenpaiUke = tenpaiCands[0].totalUkeire;
        const lower = tenpaiCands.find(c => c.totalUkeire < bestTenpaiUke);
        if (!lower) continue;
        bestDiscards = analysis.candidates.filter(c => c.isOptimal).map(c => c.tile);
        meta.secondWait = lower.totalUkeire;
      } else {
        if (spec.key === 'pair_head') {
          if (analysis.bestUkeire > 60) continue;
          meta.isChiitoi = calculateChiitoitsuShanten(handToCounts(hand)) <= 1;
        }
        bestDiscards = analysis.candidates.filter(c => c.isOptimal).map(c => c.tile);
      }

      if (!bestDiscards.length) continue;
      // Strict parity assertion with previewDiscard for every optimal cut.
      let parityOk = true;
      for (const t of bestDiscards) {
        const cand = analysis.candidates.find(c => c.tile === t);
        const pv = previewDiscard(hand, t, { visibleTiles: [doraIndicator] });
        if (!cand || !pv || pv.totalUkeire !== cand.totalUkeire) {
          parityOk = false;
          break;
        }
      }
      if (!parityOk) continue;

      seenHands.add(key);
      built += 1;
      const prefix = {
        isolated: 'iso',
        complex: 'cpx',
        good_shape: 'gs',
        pair_head: 'ph',
        dora_yaku: 'dy',
        wait_choice: 'wc',
      }[spec.key];
      bank.push({
        id: `${prefix}-${String(built).padStart(2, '0')}`,
        topic: spec.key,
        topicLabel: spec.label,
        focus: spec.focus,
        hand,
        doraIndicator,
        expected: bestDiscards[0],
        bestDiscards,
        tip: makeTip(spec.key, hand, doraIndicator, analysis, bestDiscards, meta),
      });
    }
    if (built !== spec.count) {
      throw new Error(`Topic ${spec.key} only built ${built}/${spec.count} puzzles after ${attempts} attempts`);
    }
  }
  return bank;
}

const bank = buildBank();

const header = `// Original MIT-licensed curated tactical heqie puzzles (6 topics, 100 puzzles).
// Generated deterministically by scripts/build_heqie_bank.mjs and verified against heqie_engine.js.
import { analyzeDiscards, enrichGoodShape } from './heqie_engine.js';

export const FOCUS_LABELS = {
  ukeire: '最大进张',
  good_shape: '好形率优先',
  dora_yaku: '留宝留赤',
  wait_choice: '听口宽度优先',
};

export const HEQIE_TOPICS = ${JSON.stringify(
  TOPIC_SPECS.map(({ key, label, shortLabel, count, focusLabel }) => ({
    key,
    label,
    shortLabel,
    count,
    focusLabel,
  })),
  null,
  2,
)};

export const HEQIE_BANK = [
`;

const body = bank
  .map(
    p => `  { id: ${JSON.stringify(p.id)}, topic: ${JSON.stringify(p.topic)}, topicLabel: ${JSON.stringify(p.topicLabel)}, focus: ${JSON.stringify(p.focus)}, hand: ${JSON.stringify(p.hand)}, doraIndicator: ${JSON.stringify(p.doraIndicator)}, expected: ${JSON.stringify(p.expected)}, bestDiscards: ${JSON.stringify(p.bestDiscards)}, tip: ${JSON.stringify(p.tip)} },`,
  )
  .join('\n');

const footer = `
];

export function isCuratedAnswerOptimal(entry, tile) {
  if (!entry || !tile) return false;
  if (Array.isArray(entry.bestDiscards) && entry.bestDiscards.length) {
    return entry.bestDiscards.includes(tile);
  }
  return entry.expected === tile;
}

export function buildCuratedPuzzle(entry) {
  const dora = entry.doraIndicator || '1m';
  const analysis = enrichGoodShape(analyzeDiscards(entry.hand, [dora]), {
    visibleTiles: [dora],
    topN: 14,
  });
  const candidates = analysis.candidates.map(cand => ({
    ...cand,
    isCuratedOptimal: isCuratedAnswerOptimal(entry, cand.tile),
  }));
  return {
    ...analysis,
    candidates,
    doraIndicator: dora,
    curated: entry,
  };
}

export function pickNextCuratedPuzzle(lastIdOrOpts = null, rng = Math.random) {
  const opts = lastIdOrOpts && typeof lastIdOrOpts === 'object'
    ? lastIdOrOpts
    : { lastId: lastIdOrOpts, rng };
  const useRng = typeof opts.rng === 'function' ? opts.rng : rng;
  const topic = opts.topic || 'all';
  const lastId = opts.lastId || null;
  const excludeSet = new Set(Array.isArray(opts.excludeIds) ? opts.excludeIds : opts.excludeIds || []);
  const solvedSet = opts.solvedIds instanceof Set ? opts.solvedIds : new Set(Array.isArray(opts.solvedIds) ? opts.solvedIds : []);
  const onlyUnsolved = Boolean(opts.onlyUnsolved);

  let pool = topic && topic !== 'all'
    ? HEQIE_BANK.filter(p => p.topic === topic)
    : HEQIE_BANK;

  if (onlyUnsolved) {
    pool = pool.filter(p => !solvedSet.has(p.id));
    if (!pool.length) return null;
  }

  let filtered = pool.filter(p => !excludeSet.has(p.id));
  if (!filtered.length) filtered = pool;
  if (lastId && filtered.length > 1) {
    const noLast = filtered.filter(p => p.id !== lastId);
    if (noLast.length) filtered = noLast;
  }
  const chosen = filtered[Math.floor(useRng() * filtered.length) % filtered.length];
  return buildCuratedPuzzle(chosen);
}
`;

fs.writeFileSync(OUT_FILE, header + body + footer, 'utf8');
const stats = fs.statSync(OUT_FILE);
console.log(`Generated ${bank.length} puzzles -> ${OUT_FILE} (${stats.size} bytes)`);
for (const spec of TOPIC_SPECS) {
  const n = bank.filter(p => p.topic === spec.key).length;
  console.log(`  - ${spec.key}: ${n}/${spec.count}`);
}
