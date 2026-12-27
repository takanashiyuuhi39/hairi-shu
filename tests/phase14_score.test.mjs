import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMajsoulScore, evaluateWinningHand } from '../static/score_engine.js';

test('kiriageMangan rounds up 30fu 4han and 60fu 3han without affecting non-kiriage default', () => {
  // Default (non-kiriage): 7700 / 11600 / 2000-3900 / 3900 ALL
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: false }).ron, 7700);
  assert.equal(calculateMajsoulScore({ han: 4, fu: 30, isDealer: true, isTsumo: false }).ron, 11600);
  assert.equal(calculateMajsoulScore({ han: 3, fu: 60, isDealer: false, isTsumo: false }).ron, 7700);
  assert.equal(calculateMajsoulScore({ han: 3, fu: 60, isDealer: false, isTsumo: true }).display, '2000/3900');

  // Kiriage enabled: 8000 / 12000 / 2000-4000 / 4000 ALL
  const ko430 = calculateMajsoulScore({ han: 4, fu: 30, isDealer: false, isTsumo: false, kiriageMangan: true });
  assert.equal(ko430.ron, 8000);
  assert.equal(ko430.limit, '满贯');
  const oya430 = calculateMajsoulScore({ han: 4, fu: 30, isDealer: true, isTsumo: false, kiriageMangan: true });
  assert.equal(oya430.ron, 12000);
  assert.equal(oya430.limit, '满贯');
  const ko360 = calculateMajsoulScore({ han: 3, fu: 60, isDealer: false, isTsumo: true, kiriageMangan: true });
  assert.equal(ko360.display, '2000/4000');
  assert.equal(ko360.limit, '满贯');
  const oya360 = calculateMajsoulScore({ han: 3, fu: 60, isDealer: true, isTsumo: true, kiriageMangan: true });
  assert.equal(oya360.display, '4000 ALL');
  assert.equal(oya360.limit, '满贯');

  // 3han 30fu must NOT become mangan even with kiriage
  const ko330 = calculateMajsoulScore({ han: 3, fu: 30, isDealer: false, isTsumo: false, kiriageMangan: true });
  assert.equal(ko330.ron, 3900);
  assert.equal(ko330.limit, '');
});

test('isSanma tsumo-loss payouts, 200pt honba, kita dora, and tile/chi validation', () => {
  // Sanma non-dealer mangan tsumo: 2000/4000, total 6000 (tsumo loss vs 8000 ron)
  const koTsumo = calculateMajsoulScore({ han: 5, fu: 30, isDealer: false, isTsumo: true, isSanma: true });
  assert.equal(koTsumo.display, '2000/4000');
  assert.equal(koTsumo.total, 6000);

  // Sanma dealer mangan tsumo: 4000 ALL, total 8000 (2 payers)
  const oyaTsumo = calculateMajsoulScore({ han: 5, fu: 30, isDealer: true, isTsumo: true, isSanma: true });
  assert.equal(oyaTsumo.display, '4000 ALL');
  assert.equal(oyaTsumo.total, 8000);

  // Sanma honba: 200 per honba on ron, 100 per payer on tsumo
  const sanmaRon = calculateMajsoulScore({ han: 5, fu: 30, isDealer: false, isTsumo: false, honba: 2, isSanma: true });
  assert.equal(sanmaRon.ron, 8400);
  assert.equal(sanmaRon.honbaBonus, 400);
  const sanmaTsumoH = calculateMajsoulScore({ han: 5, fu: 30, isDealer: false, isTsumo: true, honba: 2, isSanma: true });
  assert.equal(sanmaTsumoH.display, '2200/4200');
  assert.equal(sanmaTsumoH.total, 6400);
  assert.equal(sanmaTsumoH.honbaBonus, 400);

  // Sanma rejects 2m-8m and open chi
  assert.throws(() => evaluateWinningHand({
    concealed: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1p', '1p', '1p', 'E'],
    winTile: 'E',
    isSanma: true,
  }), /二万至八万/);

  assert.throws(() => evaluateWinningHand({
    concealed: ['1p', '2p', '3p', '4s', '5s', '6s', '9m', '9m', '9m', 'P'],
    melds: [{ type: 'chi', tiles: ['1s', '2s', '3s'] }],
    winTile: 'P',
    isSanma: true,
  }), /吃/);

  // Sanma accepts kitaCount and 1m->9m dora indicator wrap
  const sanmaWin = evaluateWinningHand({
    concealed: ['1p', '2p', '3p', '4p', '5pr', '6p', '7s', '8s', '9s', '9m', '9m', '9m', 'E'],
    winTile: 'E',
    isTsumo: true,
    roundWind: 'E',
    seatWind: 'S',
    doraIndicators: ['1m'],
    kitaCount: 2,
    isSanma: true,
  });
  assert.ok(sanmaWin);
  const names = sanmaWin.yakuBreakdown.map(y => y.name);
  assert.ok(names.includes('宝牌'));
  assert.ok(names.includes('赤宝牌'));
  assert.ok(names.includes('拔北宝牌'));
  assert.equal(sanmaWin.yakuBreakdown.find(y => y.name === '宝牌').han, 3);
  assert.equal(sanmaWin.yakuBreakdown.find(y => y.name === '拔北宝牌').han, 2);
});

test('evaluateWinningHand default showcase hand contrasts kiriage vs non-kiriage with fuBreakdown', () => {
  const spec = {
    concealed: ['2p', '3p', '4p', '6p', '7p', '8p', '5pr', '5p', '9p', '9p'],
    melds: [{ type: 'pon', tiles: ['P', 'P', 'P'] }],
    winTile: '5p',
    isTsumo: false,
    roundWind: 'E',
    seatWind: 'S',
  };
  const nonK = evaluateWinningHand({ ...spec, kiriageMangan: false });
  const k = evaluateWinningHand({ ...spec, kiriageMangan: true });
  assert.equal(nonK.han, 4);
  assert.equal(nonK.fu, 30);
  assert.equal(nonK.score.ron, 7700);
  assert.equal(k.han, 4);
  assert.equal(k.fu, 30);
  assert.equal(k.score.ron, 8000);
  assert.equal(k.score.limit, '满贯');
  assert.ok(k.fuBreakdown.some(f => f.label === '副底' && f.fu === 20));
  assert.ok(k.fuBreakdown.some(f => f.label.includes('明刻') && f.fu === 4));
  assert.ok(k.yakuBreakdown.some(y => y.name === '混一色' && y.han === 2));
  assert.ok(k.yakuBreakdown.some(y => y.name === '役牌 白' && y.han === 1));
  assert.ok(k.yakuBreakdown.some(y => y.name === '赤宝牌' && y.han === 1));
});

test('yakuman hands evaluate accurately (kokushi, suuankou, daisangen, shousuushii, daisuushii, tsuuiisou, ryuuiisou, chinroutou, chuuren, suukantsu)', () => {
  // Kokushi 1-wait vs 13-wait
  const kokushi1 = evaluateWinningHand({
    concealed: ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'F'],
    winTile: 'C',
    isDealer: false,
    isTsumo: false,
  });
  assert.equal(kokushi1.yakumanCount, 1);
  assert.equal(kokushi1.score.ron, 32000);
  assert.equal(kokushi1.yakuBreakdown[0].name, '国士无双');

  const kokushi13 = evaluateWinningHand({
    concealed: ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'],
    winTile: 'C',
    isDealer: false,
    isTsumo: false,
  });
  assert.equal(kokushi13.yakumanCount, 2);
  assert.equal(kokushi13.score.ron, 64000);
  assert.equal(kokushi13.yakuBreakdown[0].name, '国士无双十三面');

  // Suuankou (tsumo) & Suuankou Tanki (ron)
  const suuankou = evaluateWinningHand({
    concealed: ['2m', '2m', '2m', '5p', '5p', '5p', '7s', '7s', '7s', 'E', 'E', '9m', '9m'],
    winTile: 'E',
    isTsumo: true,
  });
  assert.equal(suuankou.yakumanCount, 1);
  assert.ok(suuankou.yakuBreakdown.some(y => y.name === '四暗刻'));

  const suuankouTanki = evaluateWinningHand({
    concealed: ['2m', '2m', '2m', '5p', '5p', '5p', '7s', '7s', '7s', 'E', 'E', 'E', '9m'],
    winTile: '9m',
    isTsumo: false,
  });
  assert.equal(suuankouTanki.yakumanCount, 2);
  assert.ok(suuankouTanki.yakuBreakdown.some(y => y.name === '四暗刻单骑'));

  // Daisangen + Tsuuiisou stacking
  const daisangenTsuu = evaluateWinningHand({
    concealed: ['P', 'P', 'P', 'F', 'F', 'F', 'E', 'E', 'E', 'N'],
    melds: [{ type: 'pon', tiles: ['C', 'C', 'C'] }],
    winTile: 'N',
  });
  assert.equal(daisangenTsuu.yakumanCount, 2);
  assert.equal(daisangenTsuu.score.ron, 64000);
  const dsNames = daisangenTsuu.yakuBreakdown.map(y => y.name);
  assert.ok(dsNames.includes('大三元') && dsNames.includes('字一色'));

  // Tsuuiisou 7 pairs
  const tsuu7 = evaluateWinningHand({
    concealed: ['E', 'E', 'S', 'S', 'W', 'W', 'N', 'N', 'P', 'P', 'F', 'F', 'C'],
    winTile: 'C',
  });
  assert.equal(tsuu7.yakumanCount, 1);
  assert.equal(tsuu7.yakuBreakdown[0].name, '字一色');

  // Daisuushii & Shousuushii
  const daisuushii = evaluateWinningHand({
    concealed: ['E', 'E', 'E', 'S', 'S', 'S', 'W', 'W', 'W', '1m'],
    melds: [{ type: 'pon', tiles: ['N', 'N', 'N'] }],
    winTile: '1m',
  });
  assert.equal(daisuushii.yakumanCount, 2);
  assert.ok(daisuushii.yakuBreakdown.some(y => y.name === '大四喜'));

  const shousuushii = evaluateWinningHand({
    concealed: ['E', 'E', 'E', 'S', 'S', 'S', 'W', 'W', 'W', 'N'],
    melds: [{ type: 'pon', tiles: ['2m', '2m', '2m'] }],
    winTile: 'N',
  });
  assert.equal(shousuushii.yakumanCount, 1);
  assert.ok(shousuushii.yakuBreakdown.some(y => y.name === '小四喜'));

  // Ryuuiisou
  const ryuu = evaluateWinningHand({
    concealed: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', 'F', 'F'],
    winTile: 'F',
  });
  assert.equal(ryuu.yakumanCount, 1);
  assert.ok(ryuu.yakuBreakdown.some(y => y.name === '绿一色'));

  // Chinroutou
  const chinrou = evaluateWinningHand({
    concealed: ['1m', '1m', '1m', '9m', '9m', '9m', '1p', '1p', '1p', '9p', '9p', '1s', '1s'],
    winTile: '9p',
    isTsumo: true,
  });
  assert.ok(chinrou.yakuBreakdown.some(y => y.name === '清老头'));

  // Chuuren & Pure Chuuren
  const chuuren = evaluateWinningHand({
    concealed: ['1m', '1m', '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m'],
    winTile: '5m',
  });
  assert.equal(chuuren.yakumanCount, 2);
  assert.equal(chuuren.yakuBreakdown[0].name, '纯正九莲宝灯');

  const chuurenImpure = evaluateWinningHand({
    concealed: ['1m', '1m', '1m', '2m', '3m', '4m', '5m', '5m', '6m', '7m', '8m', '9m', '9m'],
    winTile: '9m',
  });
  assert.equal(chuurenImpure.yakumanCount, 1);
  assert.equal(chuurenImpure.yakuBreakdown[0].name, '九莲宝灯');

  // Suukantsu
  const suukantsu = evaluateWinningHand({
    concealed: ['1m'],
    melds: [
      { type: 'ankan', tiles: ['2p', '2p', '2p', '2p'] },
      { type: 'minkan', tiles: ['3s', '3s', '3s', '3s'] },
      { type: 'minkan', tiles: ['7m', '7m', '7m', '7m'] },
      { type: 'minkan', tiles: ['P', 'P', 'P', 'P'] },
    ],
    winTile: '1m',
  });
  assert.equal(suukantsu.yakumanCount, 1);
  assert.ok(suukantsu.yakuBreakdown.some(y => y.name === '四杠子'));
});

test('situational yaku, openTanyao switch, sanshoku doukou, sankantsu, shousangen', () => {
  // Double riichi + ippatsu + haitei tsumo + uradora
  const sit = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '4p', '5p', '6p', '3s', '4s', '5s', '7p', '8p', '9p', '6s'],
    winTile: '6s',
    isTsumo: true,
    doubleRiichi: true,
    ippatsu: true,
    haitei: true,
    doraCount: 1,
    uradoraCount: 2,
  });
  const sNames = sit.yakuBreakdown.map(y => y.name);
  assert.ok(sNames.includes('两立直'));
  assert.ok(sNames.includes('一发'));
  assert.ok(sNames.includes('门前清自摸和'));
  assert.ok(sNames.includes('海底摸月'));
  assert.ok(sNames.includes('宝牌'));
  assert.ok(sNames.includes('里宝牌'));

  // Open tanyao disabled returns null when no other yaku
  const openTan = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '8s', '8s'],
    melds: [{ type: 'chi', tiles: ['2s', '3s', '4s'] }],
    winTile: '5s',
    openTanyao: false,
  });
  assert.equal(openTan, null);

  // Rinshan + Chankan (chankan ron only)
  const chankanWin = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '8s', '8s'],
    melds: [{ type: 'chi', tiles: ['2s', '3s', '4s'] }],
    winTile: '5s',
    chankan: true,
    openTanyao: false,
  });
  assert.ok(chankanWin.yakuBreakdown.some(y => y.name === '抢杠'));

  const rinshanWin = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '8s', '8s'],
    melds: [{ type: 'minkan', tiles: ['9p', '9p', '9p', '9p'] }],
    winTile: '5s',
    isTsumo: true,
    rinshan: true,
    openTanyao: false,
  });
  assert.ok(rinshanWin.yakuBreakdown.some(y => y.name === '岭上开花'));

  // Sanshoku doukou + Sankantsu + Shousangen
  const sankantsu = evaluateWinningHand({
    concealed: ['C', 'C', 'C', 'P'],
    melds: [
      { type: 'minkan', tiles: ['2m', '2m', '2m', '2m'] },
      { type: 'minkan', tiles: ['2p', '2p', '2p', '2p'] },
      { type: 'minkan', tiles: ['2s', '2s', '2s', '2s'] },
    ],
    winTile: 'P',
    isTsumo: false,
  });
  const skNames = sankantsu.yakuBreakdown.map(y => y.name);
  assert.ok(skNames.includes('三色同刻'));
  assert.ok(skNames.includes('三杠子'));
  assert.ok(skNames.includes('对对和'));

  const shousangen = evaluateWinningHand({
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', 'P', 'P', 'P', 'F'],
    melds: [{ type: 'pon', tiles: ['C', 'C', 'C'] }],
    winTile: 'F',
  });
  assert.ok(shousangen.yakuBreakdown.some(y => y.name === '小三元'));
});
