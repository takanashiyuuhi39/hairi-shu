import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { tileInfo, formatAction } from '../static/tiles.js';
import {
  gradeEntry,
  parseReview,
  filterTurns,
  buildRoundContexts,
  dangerTier,
  extractPaipuUrl,
  groupSeatCalls,
  formatCompactMeld,
} from '../static/review_parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readFixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8'));

test('tiles and actions format into readable Chinese labels', () => {
  assert.equal(tileInfo('5mr').text, '赤5万');
  assert.equal(tileInfo('0p').text, '赤5筒');
  assert.equal(tileInfo('F').text, '发');
  assert.equal(tileInfo('C').text, '中');
  assert.equal(formatAction({ type: 'dahai', pai: '5sr', tsumogiri: true }), '摸切 赤5索');
  assert.equal(formatAction({ type: 'dahai', pai: '2m', tsumogiri: false }), '切 2万');
  assert.equal(formatAction({ type: 'pon', pai: 'P', consumed: ['P', 'P'] }), '碰 白(白白)');
  assert.equal(formatAction({ type: 'reach' }), '立直');
  assert.equal(formatAction({ type: 'reach_dahai', pai: '9m', tsumogiri: false }), '立直切 9万');
  assert.equal(formatAction({ type: 'kita', pai: 'N' }), '拔北');
  assert.equal(formatAction({ type: 'none' }), '跳过 / 过');
});

test('gradeEntry matches all four tiers', () => {
  assert.equal(gradeEntry({ is_equal: true, actual_index: 0, details: [{ q_value: 0.8 }, { q_value: 0.5 }] }, 0.5).grade, 'brilliant');
  assert.equal(gradeEntry({ is_equal: true, actual_index: 0, details: [{ q_value: 0.8 }, { q_value: 0.72 }] }, 0.5).grade, 'good');
  assert.equal(gradeEntry({ is_equal: false, actual_index: 1, details: [{ q_value: 0.5 }, { q_value: 0.47 }, { q_value: -0.5 }] }, 0.5).grade, 'good');
  assert.equal(gradeEntry({ is_equal: false, actual_index: 1, details: [{ q_value: 0.5 }, { q_value: 0.2 }, { q_value: -0.5 }] }, 0.5).grade, 'inaccuracy');
  assert.equal(gradeEntry({ is_equal: false, actual_index: 2, details: [{ q_value: 0.5 }, { q_value: 0.2 }, { q_value: -0.5 }] }, 0.5).grade, 'mistake');
});

test('parseReview aligns public context, mistake count, and filters with Python backend', () => {
  const review = readFixture('review');
  const paipu = readFixture('paipu');
  review.mjai_log.splice(11, 0,
    { type: 'reach_accepted', actor: 2 },
    { type: 'dora', dora_marker: '5mr' },
  );
  const parsed = parseReview(review, paipu, 0.5);
  assert.equal(parsed.game_mode, '4p_south');
  assert.equal(parsed.rounds.length, 1);
  assert.equal(parsed.turns.length, 18);
  // Matches llm_coach.py extract_mistakes count == 4 at threshold 0.5.
  assert.equal(parsed.mistake_count, 4);

  const first = parsed.turns[0];
  assert.equal(first.round_label, '东1局');
  assert.equal(first.self_wind, '东');
  assert.equal(first.scores[2], 25000);
  assert.deepEqual(first.dora_markers, ['4m']);

  const beforeRiichi = parsed.turns[1];
  assert.equal(beforeRiichi.scores[2], 25000);
  assert.deepEqual(beforeRiichi.dora_markers, ['4m']);

  // Splice at index 11 falls between turn 2 (mjai_log[10]) and turn 3 (mjai_log[18]).
  const afterRiichi = parsed.turns[2];
  assert.equal(afterRiichi.scores[2], 24000);
  assert.ok(afterRiichi.riichi_seats.includes(2));
  assert.deepEqual(afterRiichi.dora_markers, ['4m', '5mr']);

  // Verify no hidden opponent hands leak into turn_context.
  assert.equal('tehais' in first.turn_context, false);
  assert.equal(filterTurns(parsed.turns, 'all').length, 18);
  assert.equal(filterTurns(parsed.turns, 'mistake').length, 4);
  assert.ok(filterTurns(parsed.turns, 'diff').length >= 4);
  assert.equal(filterTurns(parsed.turns, 'riichi').length, 0);
  assert.equal(filterTurns(parsed.turns, 'fuuro').length, 0);

  // Check riichi & fuuro filter matching.
  const synthetic = [
    { ...first, is_riichi: true, is_fuuro: false },
    { ...first, is_riichi: false, is_fuuro: true },
  ];
  assert.equal(filterTurns(synthetic, 'riichi').length, 1);
  assert.equal(filterTurns(synthetic, 'fuuro').length, 1);
});

test('parseReview supports Mikiri reach_dahai, ev, and tile_danger_summary passthrough', () => {
  const review = readFixture('review');
  const paipu = readFixture('paipu');
  paipu.rule.disp = '玉の間東喰赤';
  review.engine = 'mikiri';
  review.game_length = 'tonpuusen';
  const entry = review.review.kyokus[0].entries[0];
  entry.expected = { type: 'reach_dahai', actor: 0, pai: '9m', tsumogiri: false };
  entry.actual = { type: 'reach_dahai', actor: 0, pai: '9m', tsumogiri: false };
  entry.details[0].action = entry.expected;
  entry.ev = -0.2113;
  entry.tile_danger_summary = { '9m': 0.0123 };

  const parsed = parseReview(review, paipu, 0.5);
  assert.equal(parsed.game_mode, '4p_east');
  const first = parsed.turns[0];
  assert.equal(first.is_riichi, true);
  assert.equal(first.ev, -0.2113);
  assert.deepEqual(first.tile_danger_summary, { '9m': 0.0123 });
  assert.ok(filterTurns(parsed.turns, 'riichi').length >= 1);
});

test('parseReview sorts unsorted hand tiles and keeps drawn tile separate on the right, plus 3p kita/left=55', () => {
  const review = readFixture('review');
  const paipu = readFixture('paipu');
  const entry = review.review.kyokus[0].entries[0];
  entry.last_actor = 0;
  entry.at_self_chi_pon = false;
  entry.state.tehai = ['C', '5mr', '1p', '5m', '9s', '1m', 'E', '5sr', '2s', '5p', '5s', '5pr', '9m', '3s'];
  const parsed = parseReview(review, paipu, 0.5);
  assert.deepEqual(
    parsed.turns[0].tehai,
    ['1m', '5m', '5mr', '9m', '1p', '5p', '5pr', '2s', '5s', '5sr', '9s', 'E', 'C', '3s']
  );

  // 3p Sanma round context: left starts at 55, tracks kita_counts, wraps 1m->9m
  const report3p = {
    engine: 'mikiri',
    game_length: 'hanchan',
    players: 3,
    player_id: 0,
    mjai_log: [
      { type: 'start_game', names: ['甲', '乙', '丙'] },
      {
        type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0,
        scores: [35000, 35000, 35000], dora_marker: '1m',
        tehais: [['1m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '2s', '3s', '4s', 'N', 'P'], ['1p'], ['2p']],
      },
      { type: 'tsumo', actor: 0, pai: '5s' },
      { type: 'kita', actor: 0, pai: 'N' },
      { type: 'tsumo', actor: 0, pai: '6s' },
      { type: 'dahai', actor: 0, pai: 'P', tsumogiri: false },
    ],
    review: {
      kyokus: [{
        kyoku: 0, honba: 0,
        entries: [{
          junme: 2, tiles_left: 53, last_actor: 0, tile: '6s',
          state: { tehai: ['P', '6s', '1m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '2s', '3s', '4s', '5s'], fuuros: [] },
          at_self_chi_pon: false, at_self_riichi: false, at_opponent_kakan: false,
          expected: { type: 'dahai', actor: 0, pai: 'P', tsumogiri: false },
          actual: { type: 'dahai', actor: 0, pai: 'P', tsumogiri: false },
          is_equal: true,
          details: [{ action: { type: 'dahai', actor: 0, pai: 'P', tsumogiri: false }, q_value: 0, prob: 0.9 }],
          shanten: 1, at_furiten: false, actual_index: 0,
        }],
      }],
    },
  };
  const paipu3p = { name: ['甲', '乙', '丙', ''], ratingc: 'PF3', rule: { disp: '三玉の間南喰赤', aka51: 0, aka52: 1, aka53: 1 } };
  const p3 = parseReview(report3p, paipu3p, 0.5);
  assert.equal(p3.game_mode, '3p_south');
  assert.equal(p3.player_names.length, 3);
  assert.deepEqual(p3.turns[0].kita_counts, [1, 0, 0]);
  assert.deepEqual(p3.turns[0].dora_tiles, ['9m']);
  assert.equal(p3.turns[0].tehai[p3.turns[0].tehai.length - 1], '5s');
});

test('Phase 6: riichi_discard_indices tracks normal & called-shift declaration tiles', () => {
  // Normal riichi declaration on seat 1's 2nd discard (index 1).
  const eventsNormal = [
    { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, oya: 0, dora_marker: '1m', scores: [25000, 25000, 25000, 25000] },
    { type: 'tsumo', actor: 1, pai: '2m' },
    { type: 'dahai', actor: 1, pai: '9p', tsumogiri: false },
    { type: 'tsumo', actor: 1, pai: '3m' },
    { type: 'reach', actor: 1 },
    { type: 'dahai', actor: 1, pai: '4s', tsumogiri: false },
    { type: 'reach_accepted', actor: 1 },
    { type: 'tsumo', actor: 0, pai: '5m' },
  ];
  const mapNormal = buildRoundContexts(eventsNormal, 0, { kyoku: 0, honba: 0 });
  const snapNormal = mapNormal.get('67|1|0|false|false|false');
  assert.ok(snapNormal);
  assert.deepEqual(snapNormal.riichi_discard_indices, [-1, 1, -1, -1]);

  // Called riichi declaration tile shifts sideways marker to seat 1's next discard (index 1).
  const eventsCalled = [
    { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, oya: 0, dora_marker: '1m', scores: [25000, 25000, 25000, 25000] },
    { type: 'tsumo', actor: 1, pai: '3m' },
    { type: 'reach', actor: 1 },
    { type: 'dahai', actor: 1, pai: '4s', tsumogiri: false },
    { type: 'pon', actor: 2, target: 1, pai: '4s', consumed: ['4s', '4s'] },
    { type: 'dahai', actor: 2, pai: '9m', tsumogiri: false },
    { type: 'tsumo', actor: 1, pai: '7p' },
    { type: 'dahai', actor: 1, pai: '7p', tsumogiri: true },
    { type: 'reach_accepted', actor: 1 },
    { type: 'tsumo', actor: 0, pai: '5m' },
  ];
  const mapCalled = buildRoundContexts(eventsCalled, 0, { kyoku: 0, honba: 0 });
  const snapCalled = mapCalled.get('67|1|0|false|false|false');
  assert.ok(snapCalled);
  assert.deepEqual(snapCalled.riichi_discard_indices, [-1, 1, -1, -1]);
});

test('Phase 6: dangerTier thresholds and extractPaipuUrl parsing', () => {
  assert.equal(dangerTier(0), 'low');
  assert.equal(dangerTier(0.049), 'low');
  assert.equal(dangerTier(0.05), 'mid');
  assert.equal(dangerTier(0.139), 'mid');
  assert.equal(dangerTier(0.14), 'high');
  assert.equal(dangerTier(0.82), 'high');
  assert.equal(dangerTier(-0.1), null);
  assert.equal(dangerTier(null), null);
  assert.equal(dangerTier(NaN), null);

  const shareText = '雀魂牌谱: https://game.maj-soul.com/1/?paipu=261224-49800573-7984-463e-a22f-b40660e78402_a41912954 来复盘吧';
  assert.equal(
    extractPaipuUrl(shareText),
    'https://game.maj-soul.com/1/?paipu=261224-49800573-7984-463e-a22f-b40660e78402_a41912954'
  );
  assert.equal(
    extractPaipuUrl('https://mahjongsoul.game.yo-star.com/?paipu=abc123_456'),
    'https://mahjongsoul.game.yo-star.com/?paipu=abc123_456'
  );
  assert.equal(extractPaipuUrl('这里没有牌谱链接'), '');
  assert.equal(extractPaipuUrl(''), '');
});

test('Phase 8B: oya/kyotaku tracking (without altering turn_context) and groupSeatCalls with kakan merge', () => {
  const events = [
    { type: 'start_kyoku', bakaze: 'E', kyoku: 2, honba: 1, kyotaku: 1, oya: 1, scores: [24000, 25000, 25000, 25000], dora_marker: '3p' },
    { type: 'tsumo', actor: 2, pai: '5m' },
    { type: 'reach', actor: 2 },
    { type: 'dahai', actor: 2, pai: '9s', tsumogiri: false },
    { type: 'reach_accepted', actor: 2 },
    { type: 'tsumo', actor: 0, pai: '2p' },
  ];
  const map = buildRoundContexts(events, 0, { kyoku: 1, honba: 1 });
  const snap = map.get('68|1|0|false|false|false');
  assert.ok(snap);
  assert.equal(snap.oya, 1);
  assert.equal(snap.kyotaku, 2);

  // Verify turn_context omits oya/kyotaku so backend /api/explain-turn schema stays identical.
  const review = readFixture('review');
  const paipu = readFixture('paipu');
  review.mjai_log[1].kyotaku = 1;
  review.mjai_log.splice(11, 0, { type: 'reach_accepted', actor: 2 });
  const parsed = parseReview(review, paipu, 0.5);
  assert.equal(parsed.turns[0].kyotaku, 1);
  assert.equal(parsed.turns[2].kyotaku, 2);
  assert.equal('kyotaku' in parsed.turns[0].turn_context, false);
  assert.equal('oya' in parsed.turns[0].turn_context, false);

  // groupSeatCalls merges kakan onto matching pon in-place.
  const calls = [
    { type: 'chi', actor: 1, target: 0, pai: '3m', consumed: ['2m', '4m'] },
    { type: 'pon', actor: 2, target: 0, pai: 'P', consumed: ['P', 'P'] },
    { type: 'kakan', actor: 2, pai: 'P', consumed: ['P', 'P', 'P'] },
    { type: 'ankan', actor: 3, consumed: ['9s', '9s', '9s', '9s'] },
  ];
  const grouped = groupSeatCalls(calls, 4);
  assert.equal(grouped[0].length, 1 - 1);
  assert.equal(grouped[1].length, 1);
  assert.equal(grouped[2].length, 1);
  assert.equal(grouped[2][0].type, 'kakan');
  assert.equal(grouped[3].length, 1);
  assert.equal(formatCompactMeld(grouped[1][0]), '吃234万');
  assert.equal(formatCompactMeld(grouped[2][0]), '加杠白');
  assert.equal(formatCompactMeld(grouped[3][0]), '暗杠9索');
});
