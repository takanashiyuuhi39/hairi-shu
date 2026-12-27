import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseReview } from '../static/review_parser.js';
import { buildRoundTimeline, buildWallView, computeRemainingTiles, findJunmeFrameIndex } from '../static/replay_timeline.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readFixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8'));

test('buildRoundTimeline tracks all 4 hands and links self decision turns without leaking tehais', () => {
  const review = readFixture('review');
  const paipu = readFixture('paipu');
  const parsed = parseReview(review, paipu, 0.5);
  const r0 = parsed.rounds[0];
  assert.ok(Array.isArray(r0.events) && r0.events.length > 0);
  // turn_context still never contains tehais
  assert.equal('tehais' in r0.turns[0].turn_context, false);

  const tl = buildRoundTimeline(r0.events, { actor: parsed.actor, is3p: false, turns: r0.turns });
  assert.ok(tl.frames.length > 10);
  // Initial frame: all 4 hands have 13 tiles
  assert.deepEqual(tl.frames[0].hands.map(h => h.length), [13, 13, 13, 13]);
  // Every decision turn maps to a valid frame
  assert.ok(tl.frameIndexByTurnKey.size >= r0.turns.length);
  for (const [fIdx, tk] of tl.turnKeyByFrame.entries()) {
    assert.equal(tl.frameIndexByTurnKey.get(tk), fIdx);
  }
  // Conservation check on every frame
  for (const f of tl.frames) {
    const p = computeRemainingTiles(f, { actor: 0, is3p: false, mode: 'practical' });
    const g = computeRemainingTiles(f, { actor: 0, is3p: false, mode: 'god' });
    assert.equal(p.totalSeen + p.totalRemaining, 136);
    assert.equal(g.totalSeen + g.totalRemaining, 136);
    assert.ok(g.totalRemaining <= p.totalRemaining);
  }
});

test('chi / pon / daiminkan / kakan / ankan never double-count claimed tiles (4p conservation == 136)', () => {
  const events = [
    {
      type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0,
      scores: [25000, 25000, 25000, 25000], dora_marker: '1m',
      tehais: [
        ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '1p', '1p', '1p', '1p'],
        ['2p', '3p', '4p', '5p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '4s'],
        ['2p', '3p', '4p', '6s', '7s', '8s', '9s', 'E', 'E', 'S', 'S', 'W', 'W'],
        ['5p', '5p', 'P', 'P', 'P', 'F', 'F', 'C', 'C', '1s', '2s', '3s', '4s'],
      ],
    },
    // Seat 0 ankan 1p x4
    { type: 'tsumo', actor: 0, pai: '5s' },
    { type: 'ankan', actor: 0, consumed: ['1p', '1p', '1p', '1p'] },
    { type: 'dora', dora_marker: '2m' },
    { type: 'tsumo', actor: 0, pai: '6s' },
    { type: 'dahai', actor: 0, pai: '2p', tsumogiri: false }, // not in hand, fallback ok; let's discard 5s
    // Seat 1 pon 5p from seat 0 after seat 0 discards 5m, wait - let's use exact tiles in hand
  ];
  // Build exact legal sequence
  const exactEvents = [
    {
      type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0,
      scores: [25000, 25000, 25000, 25000], dora_marker: '9p',
      tehais: [
        ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '1p', '1p', '1p', '1p'],
        ['2m', '3m', '5p', '5p', '6p', '7p', '8p', '1s', '2s', '3s', '4s', 'E', 'S'],
        ['4m', '5m', '6s', '7s', '8s', '9s', 'P', 'P', 'P', 'F', 'F', 'C', 'C'],
        ['5p', 'W', 'W', 'N', 'N', '1s', '2s', '3s', '4s', '6s', '7s', '8s', '9s'],
      ],
    },
    { type: 'tsumo', actor: 0, pai: '5p' },
    { type: 'ankan', actor: 0, consumed: ['1p', '1p', '1p', '1p'] },
    { type: 'dora', dora_marker: '8p' },
    { type: 'tsumo', actor: 0, pai: 'E' },
    { type: 'dahai', actor: 0, pai: '5p', tsumogiri: false },
    // Seat 1 pon 5p (consumes 2x 5p from hand; 5p in seat 0 river must NOT be double-counted)
    { type: 'pon', actor: 1, target: 0, pai: '5p', consumed: ['5p', '5p'] },
    { type: 'dahai', actor: 1, pai: '3m', tsumogiri: false },
    // Seat 2 chi 3m with 4m, 5m
    { type: 'chi', actor: 2, target: 1, pai: '3m', consumed: ['4m', '5m'] },
    { type: 'dahai', actor: 2, pai: 'P', tsumogiri: false },
    // Seat 1 draws 4th 5p and kakan
    { type: 'tsumo', actor: 1, pai: '5p' },
    { type: 'kakan', actor: 1, pai: '5p' },
    // Seat 3 discards P, seat 2 daiminkan
    { type: 'tsumo', actor: 3, pai: 'P' },
    { type: 'dahai', actor: 3, pai: 'P', tsumogiri: true },
    { type: 'daiminkan', actor: 2, target: 3, pai: 'P', consumed: ['P', 'P', 'P'] },
  ];

  const tl = buildRoundTimeline(exactEvents, { actor: 0, is3p: false, turns: [] });
  const last = tl.frames[tl.frames.length - 1];
  const prac = computeRemainingTiles(last, { actor: 0, is3p: false, mode: 'practical' });
  const god = computeRemainingTiles(last, { actor: 0, is3p: false, mode: 'god' });

  assert.equal(prac.totalSeen + prac.totalRemaining, 136);
  assert.equal(god.totalSeen + god.totalRemaining, 136);

  // 5p: 1 in river (seat 0) + 2 consumed (pon) + 1 added (kakan) = 4 seen -> 0 remaining in practical!
  const p5 = prac.rows.p.find(x => x.code === '5p');
  assert.equal(p5.seen, 4);
  assert.equal(p5.remaining, 0);

  // 1p: 4 consumed in ankan -> 4 seen, 0 remaining
  const p1 = prac.rows.p.find(x => x.code === '1p');
  assert.equal(p1.seen, 4);
  assert.equal(p1.remaining, 0);

  // 3m: 1 in river (seat 1), NOT double-counted by seat 2 chi
  const m3 = prac.rows.m.find(x => x.code === '3m');
  // 1 in seat 0 hand + 1 in seat 1 river = 2 seen
  assert.equal(m3.seen, 2);
  assert.equal(m3.remaining, 2);
});

test('3p Sanma kita deduction & 108-tile conservation (2m-8m hidden)', () => {
  const events3p = [
    {
      type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0,
      scores: [35000, 35000, 35000], dora_marker: '1m',
      tehais: [
        ['1m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '2s', '3s', '4s', 'N', 'P'],
        ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', 'N'],
        ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', 'E', 'S', 'W', 'C'],
      ],
    },
    { type: 'tsumo', actor: 0, pai: '5s' },
    { type: 'kita', actor: 0, pai: 'N' },
    { type: 'tsumo', actor: 0, pai: '6s' },
    { type: 'dahai', actor: 0, pai: 'P', tsumogiri: false },
  ];
  const tl = buildRoundTimeline(events3p, { actor: 0, is3p: true, turns: [] });
  const last = tl.frames[tl.frames.length - 1];
  const prac = computeRemainingTiles(last, { actor: 0, is3p: true, mode: 'practical' });
  const god = computeRemainingTiles(last, { actor: 0, is3p: true, mode: 'god' });

  assert.deepEqual(prac.rows.m.map(x => x.code), ['1m', '9m']);
  assert.equal(prac.totalSeen + prac.totalRemaining, 108);
  assert.equal(god.totalSeen + god.totalRemaining, 108);
  // N: 1 kita by seat 0 -> 1 seen in practical; + 1 in seat 1 hand -> 2 seen in god
  assert.equal(prac.rows.z.find(x => x.code === 'N').seen, 1);
  assert.equal(god.rows.z.find(x => x.code === 'N').seen, 2);
  // 1m dora indicator -> 9m is dora in 3p
  assert.equal(prac.rows.m.find(x => x.code === '9m').isDora, true);
});


test('Phase 12: buildWallView orders actual draws, slices drawn vs future, and appends unseen tiles', () => {
  const events = [
    {
      type: 'start_kyoku',
      bakaze: 'E',
      kyoku: 1,
      honba: 0,
      kyotaku: 0,
      oya: 0,
      scores: [25000, 25000, 25000, 25000],
      dora_marker: '1m',
      tehais: [
        ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '1p', '2p', '3p', 'E'],
        ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', 'S'],
        ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', 'W', 'N', 'P', 'F'],
        ['E', 'S', 'W', 'N', 'P', 'F', 'C', 'C', '4m', '5m', '6m', '7p', '8s'],
      ],
    },
    { type: 'tsumo', actor: 0, pai: '9p' },
    { type: 'dahai', actor: 0, pai: 'E', tsumogiri: false },
    { type: 'tsumo', actor: 1, pai: '5sr' },
    { type: 'dahai', actor: 1, pai: '5sr', tsumogiri: true },
    { type: 'tsumo', actor: 2, pai: '2m' },
  ];
  // Frame indices: 0=start_kyoku, 1=tsumo(9p), 2=dahai(E), 3=tsumo(5sr), 4=dahai(5sr), 5=tsumo(2m)
  const wall = buildWallView(events, 2, { is3p: false });
  assert.deepEqual(wall.orderedDraws.map(x => x.code), ['9p', '5sr', '2m']);
  assert.equal(wall.totalDrawn, 1);
  assert.equal(wall.totalFuture, 2);
  assert.equal(wall.orderedDraws[0].drawn, true);
  assert.equal(wall.orderedDraws[1].drawn, false);
  assert.equal(wall.orderedDraws[2].drawn, false);
  // 136 - (52 tehais + 1 dora + 3 draws) = 80 unseen tiles
  assert.equal(wall.totalUnseen, 80);
  // 2m is dora (indicator 1m)
  assert.equal(wall.orderedDraws[2].isDora, true);

  const tl = buildRoundTimeline(events, { actor: 0, is3p: false });
  assert.equal(findJunmeFrameIndex(tl.frames, 0), 0);
  assert.equal(findJunmeFrameIndex(tl.frames, 1), 1);
  assert.equal(findJunmeFrameIndex(tl.frames, 99), tl.frames.length - 1);
});
