import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FALLBACK_HANDS,
  actionsMatch,
  analyzeDiscards,
  analyzeGoodShape,
  calculateChiitoitsuShanten,
  calculateKokushiShanten,
  calculateShanten,
  enrichGoodShape,
  generateHand,
  handToCounts,
  previewDiscard,
} from '../static/heqie_engine.js';
import { HEQIE_BANK, HEQIE_TOPICS, buildCuratedPuzzle, isCuratedAnswerOptimal } from '../static/heqie_bank.js';
import { deakaTile, doraFromIndicator } from '../static/tiles.js';
import { isRedTile } from '../static/heqie_engine.js';

function seededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('handToCounts validates illegal hands and red fives', () => {
  assert.throws(() => handToCounts(['1m', '1m', '1m', '1m', '1m']));
  assert.throws(() => handToCounts(['5mr', '5mr']));
  assert.throws(() => handToCounts(['9z']));
  assert.throws(() => analyzeDiscards(['1m', '2m', '3m']));
  const counts = handToCounts(['5m', '5mr', '0p', '0s']);
  assert.equal(counts[4], 2);
  assert.equal(counts[13], 1);
  assert.equal(counts[22], 1);
});

test('shanten calculation covers standard, chiitoitsu, and kokushi', () => {
  // Complete hand (14 tiles): -1
  assert.equal(calculateShanten(handToCounts(['1m','2m','3m','4m','5m','6m','7m','8m','9m','2p','3p','4p','E','E'])), -1);
  // Tenpai (13 tiles): 0
  assert.equal(calculateShanten(handToCounts(['1m','2m','3m','4m','5m','6m','7m','8m','9m','2p','3p','E','E'])), 0);
  // 1-shanten (13 tiles)
  assert.equal(calculateShanten(handToCounts(['1m','2m','3m','4m','5m','6m','2p','3p','6s','7s','E','E','P'])), 1);
  // Chiitoitsu tenpai & 1-shanten
  assert.equal(calculateChiitoitsuShanten(handToCounts(['1m','1m','3m','3m','5p','5p','7s','7s','E','E','S','S','P'])), 0);
  assert.equal(calculateChiitoitsuShanten(handToCounts(['1m','1m','3m','3m','5p','5p','7s','7s','E','E','S','W','P'])), 1);
  // Kokushi 13-wait tenpai (0) & 1-shanten (1)
  assert.equal(calculateKokushiShanten(handToCounts(['1m','9m','1p','9p','1s','9s','E','S','W','N','P','F','C'])), 0);
  assert.equal(calculateKokushiShanten(handToCounts(['1m','9m','1p','9p','1s','9s','E','S','W','N','P','F','2m'])), 1);
});

test('analyzeDiscards computes ukeire, backslide, and red-five preference', () => {
  // Classic 1-shanten: 123m 456m 23p 56s EE P + 9p -> cutting P or 9p maximizes ukeire? Let's test explicit hand.
  const hand = ['1m','2m','3m','4m','5m','6m','2p','3p','5s','6s','E','E','5p','9s'];
  const res = analyzeDiscards(hand);
  assert.equal(res.baseShanten, 1);
  const cut9s = res.candidates.find(c => c.tile === '9s');
  assert.equal(cut9s.afterShanten, 1);
  assert.equal(cut9s.isBackslide, false);
  // Cutting 1m breaks completed 123m -> backslide to 2-shanten
  const cut1m = res.candidates.find(c => c.tile === '1m');
  assert.equal(cut1m.isBackslide, true);
  assert.equal(cut1m.afterShanten, 2);

  // Red-five tie-breaker: holding both 5m and 5mr keeps 5mr optimal (cut 5m first).
  const redHand = ['1m','2m','3m','5m','5mr','7m','8m','3p','4p','5p','7s','8s','9s','N'];
  const redRes = analyzeDiscards(redHand);
  const c5 = redRes.candidates.find(c => c.tile === '5m');
  const c5r = redRes.candidates.find(c => c.tile === '5mr');
  assert.equal(c5.afterShanten, c5r.afterShanten);
  assert.equal(c5.totalUkeire, c5r.totalUkeire);
  assert.ok(redRes.candidates.indexOf(c5) < redRes.candidates.indexOf(c5r));
  // If 5m/5mr happens to be tied for top, 5m is optimal and 5mr is not.
  if (c5.afterShanten === redRes.bestShanten && c5.totalUkeire === redRes.bestUkeire) {
    assert.equal(c5.isOptimal, true);
    assert.equal(c5r.isOptimal, false);
  }
  const redTie = analyzeDiscards(['1m','2m','3m','4p','5p','6p','7s','8s','9s','2p','2p','5m','5mr','6s']);
  const t5 = redTie.candidates.find(c => c.tile === '5m');
  const t5r = redTie.candidates.find(c => c.tile === '5mr');
  assert.ok(redTie.candidates.indexOf(t5) < redTie.candidates.indexOf(t5r));
});

test('generateHand yields legal 1-2 shanten hands across difficulties', () => {
  const rng = seededRng(20261224);
  for (const mode of ['1', '2', '1-2']) {
    for (let i = 0; i < 20; i += 1) {
      const p = generateHand(mode, rng);
      assert.equal(p.hand.length, 14);
      handToCounts(p.hand);
      if (mode === '1') assert.equal(p.baseShanten, 1);
      else if (mode === '2') assert.equal(p.baseShanten, 2);
      else assert.ok(p.baseShanten === 1 || p.baseShanten === 2);
      assert.ok(p.bestUkeire > 0);
      assert.ok(p.candidates.length >= 2);
      assert.equal(p.candidates[0].isOptimal, true);
    }
  }
});

test('actionsMatch ignores tsumogiri flag and normalizes red fives', () => {
  assert.equal(
    actionsMatch({ type: 'dahai', pai: '5mr', tsumogiri: true }, { type: 'dahai', pai: '0m', tsumogiri: false }),
    true,
  );
  assert.equal(
    actionsMatch({ type: 'pon', pai: 'P', consumed: ['P', 'P'] }, { type: 'pon', pai: 'P', consumed: ['P', 'P'] }),
    true,
  );
  assert.equal(
    actionsMatch({ type: 'dahai', pai: '5m' }, { type: 'dahai', pai: '5mr' }),
    false,
  );
});

test('analyzeGoodShape and enrichGoodShape compute 1-shanten good-shape ratio and skip 2-shanten', () => {
  // 1-shanten ryanmen + ryanmen + pair: cutting 9s leaves 23p + 56s + EE -> 1p/4p/4s/7s all lead to >= 6 waits (100% good shape)
  const hand1 = ['1m','2m','3m','4m','5m','6m','2p','3p','5s','6s','E','E','9s','9s'];
  const gs1 = analyzeGoodShape(['1m','2m','3m','4m','5m','6m','2p','3p','5s','6s','E','E','5p','9s'], '9s');
  assert.ok(gs1 && gs1.totalUkeire > 0);
  assert.ok(gs1.goodShapeRate >= 0 && gs1.goodShapeRate <= 1);
  assert.equal(gs1.goodShapeUkeire + gs1.badShapeUkeire, gs1.totalUkeire);

  // Double-ryanmen 1-shanten: 123m 456m 23p 56s 88p 9m -> cut 9m leaves 23p+56s+88p (1p/4p/4s/7s all yield ryanmen tenpai = 8 waits >= 6)
  const goodHand = ['1m','2m','3m','4m','5m','6m','2p','3p','5s','6s','8p','8p','9m','9m'];
  const enriched = enrichGoodShape(analyzeDiscards(goodHand), { topN: 3 });
  const best = enriched.candidates[0];
  assert.equal(best.afterShanten, 1);
  assert.ok(typeof best.goodShapeRate === 'number');
  assert.ok(best.goodShapeRate > 0.5);
  assert.ok(Array.isArray(best.ukeireDetails) && best.ukeireDetails.length > 0);

  // 2-shanten hand -> analyzeGoodShape returns null
  const hand2 = ['1m','2m','3m','5m','8m','2p','3p','6p','2s','4s','7s','E','E','N'];
  const gs2 = analyzeGoodShape(hand2, 'N');
  assert.equal(gs2, null);
  assert.ok(hand1.length === 14);
});

test('ukeire parity: analyzeDiscards, previewDiscard, and analyzeGoodShape deduct doraIndicator identically', () => {
  // Hand where cutting 9s leaves 1-shanten waiting on 1p/4p/4s/7s — place doraIndicator directly on '1p'!
  const hand = ['1m','2m','3m','4m','5m','6m','2p','3p','5s','6s','8p','8p','9s','9s'];
  const dora = '1p';
  const analysis = analyzeDiscards(hand, [dora]);
  const noDora = analyzeDiscards(hand);
  const cutWithDora = analysis.candidates.find(c => c.tile === '9s');
  const cutWithoutDora = noDora.candidates.find(c => c.tile === '9s');
  assert.equal(cutWithDora.totalUkeire, cutWithoutDora.totalUkeire - 1, 'dora indicator on improving tile must reduce count by 1');

  const pv = previewDiscard(hand, '9s', { visibleTiles: [dora] });
  const gs = analyzeGoodShape(hand, '9s', [dora]);
  assert.equal(pv.totalUkeire, cutWithDora.totalUkeire);
  assert.equal(gs.totalUkeire, cutWithDora.totalUkeire);

  // Verify ALL fallback hands satisfy their target mode shanten strictly.
  for (const h of FALLBACK_HANDS[1]) assert.equal(calculateShanten(handToCounts(h)), 1);
  for (const h of FALLBACK_HANDS[2]) assert.equal(calculateShanten(handToCounts(h)), 2);
  for (const h of FALLBACK_HANDS[3]) assert.equal(calculateShanten(handToCounts(h)), 3);
  for (const h of FALLBACK_HANDS.complex) {
    const sh = calculateShanten(handToCounts(h));
    assert.ok(sh === 1 || sh === 2, `FALLBACK_HANDS.complex hand must be 1-2 shanten, got ${sh}: ${h.join('')}`);
  }

  // Generated 3-shanten opening and complex shapes preserve parity and constraints deterministically.
  const rng = seededRng(20261225);
  for (let i = 0; i < 10; i += 1) {
    const p3 = generateHand('3', rng);
    assert.equal(p3.baseShanten, 3);
    const first = p3.candidates[0];
    assert.equal(previewDiscard(p3.hand, first.tile, { visibleTiles: [p3.doraIndicator] }).totalUkeire, first.totalUkeire);
    const pc = generateHand('complex', rng);
    assert.ok(pc.baseShanten === 1 || pc.baseShanten === 2);
    const fc = pc.candidates[0];
    assert.equal(previewDiscard(pc.hand, fc.tile, { visibleTiles: [pc.doraIndicator] }).totalUkeire, fc.totalUkeire);
  }
});

test('all 100 original MIT puzzles in HEQIE_BANK are legal and match engine optimal cuts (BAD: 0)', () => {
  assert.equal(HEQIE_BANK.length, 100);
  const expectedCounts = {
    isolated: 18,
    complex: 18,
    good_shape: 18,
    pair_head: 16,
    dora_yaku: 15,
    wait_choice: 15,
  };
  assert.equal(HEQIE_TOPICS.length, 6);
  const seenIds = new Set();
  const seenHands = new Set();
  const actualCounts = {};
  let bad = 0;

  for (const entry of HEQIE_BANK) {
    assert.ok(!seenIds.has(entry.id), `duplicate id ${entry.id}`);
    seenIds.add(entry.id);
    actualCounts[entry.topic] = (actualCounts[entry.topic] || 0) + 1;

    assert.equal(entry.hand.length, 14, `${entry.id} hand must have 14 tiles`);
    handToCounts([...entry.hand, entry.doraIndicator]);
    const built = buildCuratedPuzzle(entry);
    const handKey = built.hand.join(',');
    assert.ok(!seenHands.has(handKey), `duplicate hand ${entry.id}: ${handKey}`);
    seenHands.add(handKey);

    assert.ok(Array.isArray(entry.bestDiscards) && entry.bestDiscards.length >= 1, `${entry.id} missing bestDiscards`);
    assert.equal(entry.expected, entry.bestDiscards[0], `${entry.id} expected must equal bestDiscards[0]`);
    assert.ok(typeof entry.tip === 'string' && entry.tip.trim().length >= 8, `${entry.id} missing tip`);

    if (entry.topic === 'good_shape') {
      assert.equal(built.baseShanten, 1, `${entry.id} must be 1-shanten`);
      const sameShanten = built.candidates.filter(c => c.afterShanten === 1 && typeof c.goodShapeRate === 'number');
      const maxGs = Math.max(...sameShanten.map(c => c.goodShapeRate));
      const topRate = sameShanten.filter(c => Math.abs(c.goodShapeRate - maxGs) < 1e-9);
      const maxUkeAtRate = Math.max(...topRate.map(c => c.totalUkeire));
      for (const tile of entry.bestDiscards) {
        const picked = built.candidates.find(c => c.tile === tile);
        if (!picked || picked.afterShanten !== 1 || Math.abs(picked.goodShapeRate - maxGs) >= 1e-9 || picked.totalUkeire !== maxUkeAtRate) {
          bad += 1;
        }
      }
    } else if (entry.topic === 'wait_choice') {
      assert.equal(built.baseShanten, 0, `${entry.id} must be tenpai (0-shanten)`);
      const tenpaiCands = built.candidates.filter(c => c.afterShanten === 0);
      assert.ok(tenpaiCands.length >= 2, `${entry.id} must have >=2 tenpai cuts`);
      for (const tile of entry.bestDiscards) {
        const picked = built.candidates.find(c => c.tile === tile);
        if (!picked || !picked.isOptimal) bad += 1;
      }
    } else if (entry.topic === 'dora_yaku') {
      const doraTile = doraFromIndicator(entry.doraIndicator, false);
      assert.ok(
        entry.hand.some(t => isRedTile(t) || deakaTile(t) === doraTile),
        `${entry.id} must contain red 5 or dora tile`,
      );
      for (const tile of entry.bestDiscards) {
        const picked = built.candidates.find(c => c.tile === tile);
        if (!picked || !picked.isOptimal || isRedTile(tile) || deakaTile(tile) === doraTile) {
          bad += 1;
        }
      }
    } else {
      if (entry.topic === 'isolated') assert.ok(built.baseShanten >= 1 && built.baseShanten <= 3);
      if (entry.topic === 'complex') assert.ok(built.baseShanten === 1 || built.baseShanten === 2);
      if (entry.topic === 'pair_head') assert.ok(built.baseShanten >= 0 && built.baseShanten <= 2);
      for (const tile of entry.bestDiscards) {
        const picked = built.candidates.find(c => c.tile === tile);
        if (!picked || !picked.isOptimal) bad += 1;
      }
    }

    for (const tile of entry.bestDiscards) {
      assert.equal(isCuratedAnswerOptimal(entry, tile), true);
      const picked = built.candidates.find(c => c.tile === tile);
      assert.ok(picked, `${entry.id} bestDiscard ${tile} missing`);
      assert.equal(
        previewDiscard(built.hand, picked.tile, { visibleTiles: [entry.doraIndicator] }).totalUkeire,
        picked.totalUkeire,
        `${entry.id} ukeire mismatch with previewDiscard`,
      );
    }
  }

  assert.deepEqual(actualCounts, expectedCounts);
  assert.equal(bad, 0, `Expected BAD: 0 across all 100 puzzles, got ${bad}`);
});
