import test from 'node:test';
import assert from 'node:assert/strict';
import { solveChinitsuWaits, generateChinitsuPuzzle } from '../static/chinitsu_engine.js';
import {
  buildMajsoulScoreTable,
  calculateMajsoulScore,
  checkScoreAnswer,
  evaluateWinningHand,
  generateFuHanPuzzle,
  generateScenarioScorePuzzle,
  limitScorePreset,
  validateFuHanCombo,
} from '../static/score_engine.js';
import { isRedTile, normalizeTile, tileToIndex } from '../static/heqie_engine.js';
import { doraFromIndicator } from '../static/tiles.js';

test('chinitsu solver excludes 4-of-a-kind pseudo-waits, handles pure nine gates and chiitoitsu', () => {
  // Pure Nine Gates: 1112345678999 -> exact 9 waits [1..9]
  const nineGates = solveChinitsuWaits([3, 1, 1, 1, 1, 1, 1, 1, 3], 'm');
  assert.deepEqual(nineGates.waits, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(nineGates.waitDetails.find(w => w.rank === 1).remaining, 1);
  assert.equal(nineGates.waitDetails.find(w => w.rank === 5).remaining, 3);

  // 4 copies of 1m already in hand -> 1m MUST be excluded as a wait!
  const fourOnes = solveChinitsuWaits([4, 1, 1, 1, 1, 1, 1, 1, 2], 'p');
  assert.ok(!fourOnes.waits.includes(1), '4-of-a-kind 1p must not appear in waits');
  for (const w of fourOnes.waitDetails) {
    assert.ok(w.remaining >= 1 && w.remaining <= 4);
  }

  // Chiitoitsu single wait: 1122334455667 -> waits only on 7
  const chii = solveChinitsuWaits([2, 2, 2, 2, 2, 2, 1, 0, 0], 's');
  assert.ok(chii.waits.includes(7));
  assert.ok(chii.waitDetails.find(w => w.rank === 7).isChiitoitsu);

  // 4 copies of a rank cannot form two pairs for chiitoitsu
  const fourPair = solveChinitsuWaits([4, 2, 2, 2, 2, 1, 0, 0, 0], 'm');
  assert.equal(fourPair.waitDetails.some(w => w.isChiitoitsu), false);
});

test('chinitsu generator satisfies all 3 difficulty bands', () => {
  for (const [diff, minW, maxW] of [['easy', 1, 2], ['medium', 3, 4], ['hard', 5, 9]]) {
    for (let i = 0; i < 12; i += 1) {
      const p = generateChinitsuPuzzle({ difficulty: diff, suit: i % 2 === 0 ? 'random' : 'm' });
      assert.equal(p.hand.length, 13);
      assert.ok(p.waits.length >= minW && p.waits.length <= maxW,
        `expected ${diff} waits in [${minW},${maxW}], got ${p.waits.length} for ${p.hand.join('')}`);
      for (const w of p.waitDetails) {
        assert.ok(w.remaining >= 1);
      }
    }
  }
});

test('Mahjong Soul scoring table (strict non-kiriage mangan) and limit presets', () => {
  // 20fu pinfu tsumo
  assert.equal(calculateMajsoulScore({ han: 2, fu: 20, isDealer: false, isTsumo: true }).display, '400/700');
  assert.equal(calculateMajsoulScore({ han: 2, fu: 20, isDealer: true, isTsumo: true }).display, '700 ALL');
  assert.equal(calculateMajsoulScore({ han: 3, fu: 20, isDealer: false, isTsumo: true }).display, '700/1300');
  assert.equal(calculateMajsoulScore({ han: 4, fu: 20, isDealer: false, isTsumo: true }).display, '1300/2600');

  // 25fu chiitoitsu
  assert.equal(calculateMajsoulScore({ han: 2, fu: 25, isDealer: false, isTsumo: false }).ron, 1600);
  assert.equal(calculateMajsoulScore({ han: 2, fu: 25, isDealer: true, isTsumo: false }).ron, 2400);
  assert.equal(calculateMajsoulScore({ han: 3, fu: 25, isDealer: false, isTsumo: true }).display, '800/1600');

  // Non-kiriage mangan: 30fu 4han & 60fu 3han MUST NOT round up to mangan!
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: false }).ron, 7700);
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: true, isTsumo: false }).ron, 11600);
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: true }).display, '2000/3900');
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: true, isTsumo: true }).display, '3900 ALL');
  assert.equal(calculateMajsoulScore({ han: 3, fu: 60, isDealer: false, isTsumo: false }).ron, 7700);
  assert.equal(calculateMajsoulScore({ han: 3, fu: 60, isDealer: true, isTsumo: false }).ron, 11600);

  // 40fu 4han -> mangan
  assert.equal(calculateMajsoulScore({ han: 4, fu: 40, isDealer: false, isTsumo: false }).ron, 8000);
  assert.equal(calculateMajsoulScore({ han: 4, fu: 40, isDealer: true, isTsumo: false }).ron, 12000);

  // Limit hands
  assert.equal(calculateMajsoulScore({ han: 5, fu: 30, isDealer: false, isTsumo: false }).ron, 8000);
  assert.equal(calculateMajsoulScore({ han: 6, fu: 30, isDealer: false, isTsumo: false }).ron, 12000);
  assert.equal(calculateMajsoulScore({ han: 8, fu: 30, isDealer: true, isTsumo: false }).ron, 24000);
  assert.equal(calculateMajsoulScore({ han: 11, fu: 30, isDealer: false, isTsumo: true }).display, '6000/12000');
  assert.equal(calculateMajsoulScore({ han: 13, fu: 30, isDealer: true, isTsumo: true }).display, '16000 ALL');

  assert.equal(limitScorePreset('mangan', { isDealer: false, isTsumo: true }), '2000/4000');
  assert.equal(limitScorePreset('haneman', { isDealer: true, isTsumo: true }), '6000 ALL');
  assert.equal(limitScorePreset('yakuman', { isDealer: false, isTsumo: false }), '32000');
});

test('score answer parser supports Guardrail #1 tolerance formats', () => {
  const oyaTsumo = calculateMajsoulScore({ han: 3, fu: 30, isDealer: true, isTsumo: true }); // 2000 ALL
  assert.equal(checkScoreAnswer('2000', oyaTsumo, { isDealer: true, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('2000ALL', oyaTsumo, { isDealer: true, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('2000 all', oyaTsumo, { isDealer: true, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('2600', oyaTsumo, { isDealer: true, isTsumo: true }), false);

  const koTsumo = calculateMajsoulScore({ han: 3, fu: 30, isDealer: false, isTsumo: true }); // 1000/2000
  assert.equal(checkScoreAnswer('1000/2000', koTsumo, { isDealer: false, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('1000-2000', koTsumo, { isDealer: false, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('1000 2000', koTsumo, { isDealer: false, isTsumo: true }), true);
  assert.equal(checkScoreAnswer('2000/1000', koTsumo, { isDealer: false, isTsumo: true }), false);

  const koRon = calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: false }); // 7700
  assert.equal(checkScoreAnswer('7700', koRon, { isDealer: false, isTsumo: false }), true);
  assert.equal(checkScoreAnswer('8000', koRon, { isDealer: false, isTsumo: false }), false);
});

test('fu/han generator emits only valid combinations', () => {
  for (let i = 0; i < 60; i += 1) {
    const p = generateFuHanPuzzle();
    assert.ok(p.han >= 1 && p.fu >= 20);
    if (p.fu === 20) assert.equal(p.isTsumo, true);
    if (p.fu === 25) assert.ok(p.han >= 2);
  }
});

test('scenario generator passes 100-sample Guardrail #2 consistency verification', () => {
  // Known exact hand check: riichi + iipeikou + pinfu = 3 han 30 fu (ron)
  const iipeikouHand = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '2m', '3m', '4m', '4p', '5p', '6p', '6s', '7s', '8p', '8p'],
    winTile: '8s',
    melds: [],
    isTsumo: false,
    isRiichi: true,
    isDealer: false,
    roundWind: 'S',
    seatWind: 'W',
    doraIndicator: '1m',
  });
  const yakuNames = new Set(iipeikouHand.yakuList.map(y => y.name));
  assert.ok(yakuNames.has('立直'));
  assert.ok(yakuNames.has('平和'));
  assert.ok(yakuNames.has('一杯口'));
  assert.equal(iipeikouHand.fu, 30);

  for (let i = 0; i < 100; i += 1) {
    const p = generateScenarioScorePuzzle();
    const handTiles = [...p.concealed, p.winTile];
    for (const m of p.melds) handTiles.push(...m.tiles);
    const allVisible = [...handTiles, p.doraIndicator];

    // 1. Tile legality: <= 4 per kind and unique red fives across hand + melds + dora indicator.
    const counts = new Array(34).fill(0);
    const reds = new Set();
    for (const raw of allVisible) {
      const c = normalizeTile(raw);
      const idx = tileToIndex(c);
      assert.ok(idx >= 0, `invalid tile ${raw}`);
      if (isRedTile(c)) {
        assert.ok(!reds.has(c), `duplicate red tile ${c}`);
        reds.add(c);
      }
      counts[idx] += 1;
      assert.ok(counts[idx] <= 4, `tile overflow ${c} (${counts[idx]})`);
    }

    // 2. Re-evaluate independently and verify exact han, fu, score equality.
    const reEval = evaluateWinningHand({
      concealed: p.concealed,
      winTile: p.winTile,
      melds: p.melds,
      isTsumo: p.isTsumo,
      isRiichi: p.isRiichi,
      isDealer: p.isDealer,
      roundWind: p.roundWind,
      seatWind: p.seatWind,
      doraIndicator: p.doraIndicator,
    });
    assert.ok(reEval, 're-evaluation must succeed');
    assert.equal(reEval.han, p.han);
    assert.equal(reEval.fu, p.fu);
    assert.equal(reEval.score.display, p.score.display);
    assert.equal(p.han, p.yakuList.reduce((s, y) => s + y.han, 0));

    // 3. Explicit sanity checks for tanyao, riichi, menzen tsumo, dora, aka dora.
    const isClosed = p.melds.every(m => !m.open);
    const names = new Set(p.yakuList.map(y => y.name));
    const allSimple = handTiles.every(t => {
      const idx = tileToIndex(t);
      return idx < 27 && idx % 9 >= 1 && idx % 9 <= 7;
    });
    if (allSimple) assert.ok(names.has('断幺九'), 'missed tanyao');
    if (isClosed && p.isRiichi) assert.ok(names.has('立直'), 'missed riichi');
    if (isClosed && p.isTsumo) assert.ok(names.has('门前清自摸和'), 'missed menzen tsumo');

    const doraIdx = tileToIndex(doraFromIndicator(p.doraIndicator, false));
    const expectedDora = handTiles.filter(t => tileToIndex(t) === doraIdx).length;
    const actualDora = p.yakuList.find(y => y.name === '宝牌')?.han || 0;
    assert.equal(actualDora, expectedDora, 'dora mismatch');

    const expectedAka = handTiles.filter(t => isRedTile(t)).length;
    const actualAka = p.yakuList.find(y => y.name === '赤宝牌')?.han || 0;
    assert.equal(actualAka, expectedAka, 'aka dora mismatch');

    // 4. Score consistency check against direct calculator.
    const direct = calculateMajsoulScore({
      han: p.han,
      fu: p.fu,
      isDealer: p.isDealer,
      isTsumo: p.isTsumo,
    });
    assert.equal(direct.display, p.score.display);
  }
});

test('Phase 7: honba bonuses, validateFuHanCombo, and buildMajsoulScoreTable', () => {
  // Honba = 0..5 across all 4 modes
  for (let honba = 0; honba <= 5; honba += 1) {
    const koRon = calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: false, honba });
    assert.equal(koRon.ron, 7700 + honba * 300);
    assert.equal(koRon.honbaBonus, honba * 300);
    assert.equal(koRon.baseDisplay, '7700');

    const oyaRon = calculateMajsoulScore({ han: 4, fu: 30, isDealer: true, isTsumo: false, honba });
    assert.equal(oyaRon.ron, 11600 + honba * 300);

    const oyaTsumo = calculateMajsoulScore({ han: 3, fu: 30, isDealer: true, isTsumo: true, honba });
    assert.equal(oyaTsumo.all, 2000 + honba * 100);
    assert.equal(oyaTsumo.display, `${2000 + honba * 100} ALL`);
    assert.equal(oyaTsumo.total, (2000 + honba * 100) * 3);

    const koTsumo = calculateMajsoulScore({ han: 3, fu: 30, isDealer: false, isTsumo: true, honba });
    assert.equal(koTsumo.ko, 1000 + honba * 100);
    assert.equal(koTsumo.oya, 2000 + honba * 100);
    assert.equal(koTsumo.display, `${1000 + honba * 100}/${2000 + honba * 100}`);
    assert.equal(koTsumo.total, 4000 + honba * 300);
  }
  assert.throws(() => calculateMajsoulScore({ han: 3, fu: 30, honba: -1 }));

  // Combo validation
  assert.equal(validateFuHanCombo({ han: 1, fu: 20, isTsumo: true }).valid, false);
  assert.equal(validateFuHanCombo({ han: 2, fu: 20, isTsumo: false }).valid, false);
  assert.equal(validateFuHanCombo({ han: 2, fu: 20, isTsumo: true }).valid, true);
  assert.equal(validateFuHanCombo({ han: 1, fu: 25, isTsumo: false }).valid, false);
  assert.equal(validateFuHanCombo({ han: 2, fu: 25, isTsumo: true }).valid, false);
  assert.equal(validateFuHanCombo({ han: 2, fu: 25, isTsumo: false }).valid, true);
  assert.equal(validateFuHanCombo({ han: 5, fu: 20, isTsumo: false }).ignoreFu, true);

  // Score reference table keeps non-kiriage mangan on 30fu4han & 60fu3han
  const koTbl = buildMajsoulScoreTable({ isDealer: false });
  const oyaTbl = buildMajsoulScoreTable({ isDealer: true });
  const ko30_4 = koTbl.rows.find(r => r.fu === 30).cells.find(c => c.han === 4);
  assert.equal(ko30_4.ron.display, '7700');
  assert.equal(ko30_4.nonKiriage, true);
  const oya60_3 = oyaTbl.rows.find(r => r.fu === 60).cells.find(c => c.han === 3);
  assert.equal(oya60_3.ron.display, '11600');
  assert.equal(oya60_3.nonKiriage, true);
  assert.equal(koTbl.limits.length, 5);
  assert.equal(koTbl.limits[0].ron.display, '8000');
  assert.equal(oyaTbl.limits[4].ron.display, '48000');
});
