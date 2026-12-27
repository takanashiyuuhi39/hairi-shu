import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createTileEl,
  deakaTile,
  doraFromIndicator,
  doraSetFromIndicators,
  tileSvgName,
} from '../static/tiles.js';
import { generateHand, previewDiscard } from '../static/heqie_engine.js';
import { buildRoundContexts, isSafeCutAgainstRiichi } from '../static/review_parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tilesDir = path.resolve(__dirname, '..', 'static', 'tiles');

test('doraFromIndicator follows 4-player Riichi wrap rules', () => {
  assert.equal(doraFromIndicator('1m'), '2m');
  assert.equal(doraFromIndicator('9m'), '1m');
  assert.equal(doraFromIndicator('9p'), '1p');
  assert.equal(doraFromIndicator('9s'), '1s');
  assert.equal(doraFromIndicator('5mr'), '6m');
  assert.equal(doraFromIndicator('0p'), '6p');
  assert.equal(doraFromIndicator('E'), 'S');
  assert.equal(doraFromIndicator('S'), 'W');
  assert.equal(doraFromIndicator('W'), 'N');
  assert.equal(doraFromIndicator('N'), 'E');
  assert.equal(doraFromIndicator('P'), 'F');
  assert.equal(doraFromIndicator('F'), 'C');
  assert.equal(doraFromIndicator('C'), 'P');
  // 3-player Sanma wraps 1m <-> 9m
  assert.equal(doraFromIndicator('1m', true), '9m');
  assert.equal(doraFromIndicator('9m', true), '1m');
  assert.equal(doraFromIndicator('5pr', true), '6p');
  assert.deepEqual([...doraSetFromIndicators(['1m', '9m'], true)].sort(), ['1m', '9m']);
  const set = doraSetFromIndicators(['9m', '5pr', 'N', 'C']);
  assert.deepEqual([...set].sort(), ['1m', '6p', 'E', 'P'].sort());
  assert.equal(deakaTile('0s'), '5s');
});

test('tileSvgName maps all tiles and static/tiles contains 39 safe SVGs plus MIT LICENSE', () => {
  const expectedTiles = [];
  for (const s of ['m', 'p', 's']) {
    for (let r = 1; r <= 9; r += 1) expectedTiles.push(`${r}${s}`);
    expectedTiles.push(`5${s}r`, `0${s}`);
  }
  expectedTiles.push('E', 'S', 'W', 'N', 'P', 'F', 'C', 'back', 'front');

  for (const code of expectedTiles) {
    const svg = tileSvgName(code);
    assert.ok(svg.endsWith('.svg'), `Missing SVG mapping for ${code}`);
    assert.ok(fs.existsSync(path.join(tilesDir, svg)), `Missing file ${svg}`);
  }

  const svgs = fs.readdirSync(tilesDir).filter(f => f.endsWith('.svg'));
  assert.equal(svgs.length, 39);
  assert.ok(fs.existsSync(path.join(tilesDir, 'LICENSE')));
  for (const name of svgs) {
    const txt = fs.readFileSync(path.join(tilesDir, name), 'utf8');
    assert.doesNotMatch(txt, /<script|javascript:|foreignobject|onload=|onerror=/i);
  }
});

test('previewDiscard handles closed 14-tile tenpai/furiten/backslide and open 11-tile hands', () => {
  const hand14 = ['1m', '2m', '3m', '4m', '5m', '6m', '2p', '3p', '5s', '6s', '7s', 'E', 'E', '9s'];
  const cut9s = previewDiscard(hand14, '9s', { riverTiles: ['1p'] });
  assert.equal(cut9s.afterShanten, 0);
  assert.deepEqual(cut9s.waits, ['1p', '4p']);
  assert.equal(cut9s.totalUkeire, 8);
  assert.equal(cut9s.furiten, true);
  assert.equal(cut9s.isBackslide, false);

  const safeRiver = previewDiscard(hand14, '9s', { riverTiles: ['8s'] });
  assert.equal(safeRiver.furiten, false);

  const backslide = previewDiscard(hand14, '1m');
  assert.equal(backslide.isBackslide, true);

  // Open hand with 1 meld (11 tiles): 23m 456p 789s EE 9s -> cut 9s = tenpai waiting 14m
  const open11 = ['2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', 'E', 'E', '9s'];
  const openRes = previewDiscard(open11, '9s', { meldCount: 1 });
  assert.equal(openRes.afterShanten, 0);
  assert.deepEqual(openRes.waits, ['1m', '4m']);
  assert.equal(openRes.totalUkeire, 8);

  // generateHand provides a legal doraIndicator
  const puzzle = generateHand('1-2');
  assert.ok(typeof puzzle.doraIndicator === 'string' && tileSvgName(puzzle.doraIndicator).endsWith('.svg'));

  // 3p previewDiscard excludes 2m..8m from waits & ukeire
  const hand3p = ['1m', '1m', '1m', '1p', '2p', '3p', '4p', '5p', '6p', '2s', '3s', '9m', '9m', 'E'];
  const p3 = previewDiscard(hand3p, 'E', { is3p: true });
  assert.equal(p3.afterShanten, 0);
  assert.equal(p3.waits.some(t => /^[2-8]m$/.test(t)), false);
  assert.deepEqual(p3.waits, ['1s', '4s']);
});

test('buildRoundContexts tracks riichi genbutsu excluding ron tiles and supports safe-cut check', () => {
  const events = [
    { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, oya: 0, dora_marker: '1m', scores: [25000, 25000, 25000, 25000] },
    { type: 'tsumo', actor: 0, pai: '1m' },
    { type: 'dahai', actor: 0, pai: '9p', tsumogiri: false },
    { type: 'tsumo', actor: 1, pai: '2m' },
    { type: 'reach', actor: 1 },
    { type: 'dahai', actor: 1, pai: '4s', tsumogiri: false },
    { type: 'reach_accepted', actor: 1 },
    { type: 'tsumo', actor: 2, pai: '3m' },
    { type: 'dahai', actor: 2, pai: '7m', tsumogiri: false },
    // Actor 0 turn right after seat 2's safe pass tile 7m
    { type: 'tsumo', actor: 0, pai: '5m' },
    // Suppose seat 3 discards 6p and gets ron'd by seat 1 -> 6p must NOT enter genbutsu
    { type: 'dahai', actor: 3, pai: '6p', tsumogiri: false },
    { type: 'hora', actor: 1, target: 3 },
  ];
  const map = buildRoundContexts(events, 0, { kyoku: 0, honba: 0 });
  // Actor 0's 2nd tsumo: left=66, turn=2, last_actor=0
  const ctx = map.get('66|2|0|false|false|false');
  assert.ok(ctx);
  assert.deepEqual(ctx.riichi_seats, [1]);
  assert.ok(ctx.riichi_genbutsu[1].includes('4s'));
  assert.ok(ctx.riichi_genbutsu[1].includes('7m'));
  assert.equal(ctx.riichi_genbutsu[1].includes('6p'), false);

  // Cutting 7m against seat 1 riichi when AI recommends pushing 5m -> safe cut badge
  const safe = isSafeCutAgainstRiichi({
    actual: { type: 'dahai', pai: '7m' },
    expected: { type: 'dahai', pai: '5m' },
    actor: 0,
    riichi_seats: ctx.riichi_seats,
    rivers: ctx.rivers,
    riichi_genbutsu: ctx.riichi_genbutsu,
  });
  assert.equal(safe.isSafeCut, true);
  assert.deepEqual(safe.safeAgainstSeats, [1]);

  // Double riichi: must be safe against BOTH seats [1, 2]
  const dblUnsafe = isSafeCutAgainstRiichi({
    actual: { type: 'dahai', pai: '7m' },
    expected: { type: 'dahai', pai: '5m' },
    actor: 0,
    riichi_seats: [1, 2],
    rivers: [[], ['4s'], ['8s'], []],
    riichi_genbutsu: [[], ['4s', '7m'], ['8s'], []],
  });
  assert.equal(dblUnsafe.isSafeCut, false);

  // Conservative fallback when riichi_genbutsu missing (old mistake records)
  const fallbackSafe = isSafeCutAgainstRiichi({
    actual: { type: 'dahai', pai: '4s' },
    expected: { type: 'dahai', pai: '5m' },
    actor: 0,
    riichi_seats: [1],
    rivers: [[], ['4s'], [], []],
  });
  assert.equal(fallbackSafe.isSafeCut, true);

  const fallbackUnsafe = isSafeCutAgainstRiichi({
    actual: { type: 'dahai', pai: '7m' },
    expected: { type: 'dahai', pai: '5m' },
    actor: 0,
    riichi_seats: [1],
    rivers: [[], ['4s'], ['7m'], []],
  });
  assert.equal(fallbackUnsafe.isSafeCut, false);
});

test('Phase 6: createTileEl renders sideways riichi slot and 3-tier danger bar', () => {
  const makeStubDoc = () => ({
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        className: '',
        title: '',
        dataset: {},
        attrs: {},
        children: [],
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k]; },
        append(...nodes) { this.children.push(...nodes); },
      };
    },
  });
  const doc = makeStubDoc();
  const sideways = createTileEl(doc, '4s', { extraClass: 'tile-xs', isSideways: true });
  assert.match(sideways.className, /\btile-sideways\b/);
  assert.match(sideways.getAttribute('aria-label'), /立直宣言/);

  const low = createTileEl(doc, '1m', { dangerProb: 0.02 });
  assert.equal(low.dataset.dangerTier, 'low');
  assert.ok(low.children.some(c => c.className === 'tile-danger-bar danger-low'));

  const mid = createTileEl(doc, '5pr', { dangerProb: 0.09 });
  assert.equal(mid.dataset.dangerTier, 'mid');
  assert.ok(mid.children.some(c => c.className === 'tile-danger-bar danger-mid'));

  const high = createTileEl(doc, '7p', { dangerProb: 0.21 });
  assert.equal(high.dataset.dangerTier, 'high');
  assert.match(high.title, /21\.0%/);
  assert.ok(high.children.some(c => c.className === 'tile-danger-bar danger-high'));
});
