import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { extractPaipuUrl, formatTurnShareText } from '../static/review_parser.js';
import { JADE_BENCHMARK, renderRadarChart } from '../static/charts.js';
import { createTileBackEl, createTileEl, tilePngName, tileSpriteSlot } from '../static/tiles.js';

test('extractPaipuUrl normalizes bare UUID and preserves full URL', () => {
  const uuid = '250101-12345678-1234-1234-1234-123456789ab1';
  assert.equal(
    extractPaipuUrl(uuid),
    `https://game.maj-soul.com/1/?paipu=${uuid}`,
  );
  assert.equal(
    extractPaipuUrl(`${uuid}_a12345678_0`),
    `https://game.maj-soul.com/1/?paipu=${uuid}_a12345678_0`,
  );
  const full = `https://mahjongsoul.game.yo-star.com/?paipu=${uuid}_a99`;
  assert.equal(extractPaipuUrl(`分享：${full} 看看`), full);
  assert.equal(extractPaipuUrl('not a link'), '');
});

test('formatTurnShareText supports spoiler-free and includeAi modes', () => {
  const turn = {
    game_mode: '4p_south',
    players_count: 4,
    engine: 'mortal',
    round_label: '东2局',
    honba: 1,
    junme: 8,
    tiles_left: 42,
    actor: 1,
    oya: 0,
    self_wind: '南',
    scores: [32000, 24000, 22000, 22000],
    dora_markers: ['2m'],
    riichi_seats: [2],
    tehai: ['2m', '3m', '4m', '4p', '5p', '6p', '6p', '7p', '3s', '4s', '5s', '7s', '7s', '5pr'],
    fuuros: [],
    shanten: 1,
    last_actor: 1,
    actual: { type: 'dahai', pai: '5pr', tsumogiri: true },
    expected: { type: 'dahai', pai: '7p', tsumogiri: false },
    delta_q: 0.082,
    candidates: [
      { action: { type: 'dahai', pai: '7p' }, q_value: 0, prob: 0.74 },
      { action: { type: 'dahai', pai: '5pr' }, q_value: -0.082, prob: 0.18 },
    ],
  };

  const plain = formatTurnShareText(turn, { includeAi: false });
  assert.match(plain, /东2局 1本场 第8巡/);
  assert.match(plain, /实战选择：摸切 赤5筒/);
  assert.doesNotMatch(plain, /Mortal首选/);
  assert.doesNotMatch(plain, /74\.0%/);

  const withAi = formatTurnShareText(turn, {
    includeAi: true,
    previewActual: { afterShanten: 1, totalUkeire: 12 },
    previewExpected: { afterShanten: 1, totalUkeire: 20 },
  });
  assert.match(withAi, /Mortal首选：切 7筒（权重 74\.0%）/);
  assert.match(withAi, /次选 切 赤5筒（18\.0%）/);
  assert.match(withAi, /实战1向听进张12枚 vs 首选1向听进张20枚/);
});

test('renderRadarChart uses fixed physical bounds and plots missing axes at 0', () => {
  const prevDoc = globalThis.document;
  const makeNode = (tag) => ({
    tag,
    className: '',
    textContent: '',
    attrs: {},
    children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...nodes) { this.children.push(...nodes); },
  });
  globalThis.document = {
    createElement: makeNode,
    createElementNS: (_ns, tag) => makeNode(tag),
  };
  try {
    const wrap = renderRadarChart({
      win_rate: 0.14, // exact lower bound -> radius 0 (cx=120, cy=124)
      deal_in_rate: 0.24, // exact lower bound for 避铳 (76%) -> 0
      riichi_rate: 0.26, // exact upper bound -> 100
      call_rate: 0.31,
      avg_win_score: null, // missing -> MUST plot at 0, not 50
    }, { pool: 'pl4' });
    const note = wrap.children.find(c => c.className === 'radar-scale-note');
    assert.ok(note && note.textContent.includes('14%–28%') && note.textContent.includes('避铳(100%-放铳率) 76%–92%') && note.textContent.includes('4600–8200') && note.textContent.includes('amae-koromo') && note.textContent.includes('缺失项归零'));
    const head = wrap.children.find(c => c.className === 'dist-head');
    assert.ok(head.children.some(c => c.className === 'radar-legend' && c.textContent.includes('玉之间均值')));
    // Verify JADE_BENCHMARK exists and is mapped dynamically (no stale 57/43 constants)
    assert.equal(JADE_BENCHMARK.pl4.win, 0.22);
    assert.equal(JADE_BENCHMARK.pl4.safe, 0.87);
    assert.equal(JADE_BENCHMARK.pl3.score, 8200);
    const svg = wrap.children.find(c => c.tag === 'svg');
    const userPoly = svg.children.find(c => c.attrs.class === 'radar-user');
    const pts = userPoly.attrs.points.split(' ').map(s => s.split(',').map(Number));
    // First axis (和牌=14% -> 0), second axis (避铳=76% -> 0) and last axis (打点=null -> 0) sit at center (120, 124)
    assert.deepEqual(pts[0], [120, 124]);
    assert.deepEqual(pts[1], [120, 124]);
    assert.deepEqual(pts[4], [120, 124]);
    // Verify real-world sample (26.0% win / 17.6% deal-in -> 82.4% safe / 15.4% riichi / 52.3% call / 5331 score)
    // does NOT collapse 避铳 or 打点 to center (120, 124)
    const wrap2 = renderRadarChart({
      win_rate: 0.260,
      deal_in_rate: 0.176,
      riichi_rate: 0.154,
      call_rate: 0.523,
      avg_win_score: 5331,
    }, { pool: 'pl4' });
    const svg2 = wrap2.children.find(c => c.tag === 'svg');
    assert.ok(svg2.attrs['aria-label'].includes('避铳 82.4%'));
    const pts2 = svg2.children.find(c => c.attrs.class === 'radar-user').attrs.points.split(' ').map(s => s.split(',').map(Number));
    assert.ok(Math.hypot(pts2[1][0] - 120, pts2[1][1] - 124) > 20, `避铳 collapsed: ${pts2[1]}`);
    assert.ok(Math.hypot(pts2[4][0] - 120, pts2[4][1] - 124) > 10, `打点 collapsed: ${pts2[4]}`);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Phase 13.4: tileSpriteSlot and static/tiles_png/tiles_sprite.png (single opaque sprite under 250 KiB)', () => {
  assert.equal(tilePngName('5mr'), 'Man5-Dora.png');
  assert.equal(tilePngName('P'), 'Haku.png');
  assert.equal(tilePngName('back'), 'Back.png');

  const backSlot = tileSpriteSlot('back');
  assert.deepEqual({ index: backSlot.index, col: backSlot.col, row: backSlot.row, sx: backSlot.sx, sy: backSlot.sy }, { index: 0, col: 0, row: 0, sx: 0, sy: 0 });
  const hakuSlot = tileSpriteSlot('P');
  assert.deepEqual({ index: hakuSlot.index, col: hakuSlot.col, row: hakuSlot.row, sx: hakuSlot.sx, sy: hakuSlot.sy }, { index: 3, col: 3, row: 0, sx: 360, sy: 0 });
  const man5rSlot = tileSpriteSlot('5mr');
  assert.deepEqual({ index: man5rSlot.index, col: man5rSlot.col, row: man5rSlot.row, sx: man5rSlot.sx, sy: man5rSlot.sy }, { index: 9, col: 9, row: 0, sx: 1080, sy: 0 });
  const man5Slot = tileSpriteSlot('5m');
  assert.deepEqual({ index: man5Slot.index, col: man5Slot.col, row: man5Slot.row, sx: man5Slot.sx, sy: man5Slot.sy }, { index: 10, col: 0, row: 1, sx: 0, sy: 160 });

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
  const face = createTileEl(doc, '5p');
  assert.ok(face.children.some(c => c.tagName === 'CANVAS' && c.className === 'tile-canvas'));
  const back = createTileBackEl(doc);
  assert.ok(back.children.some(c => c.tagName === 'CANVAS' && c.className === 'tile-canvas'));

  const dir = path.resolve(import.meta.dirname, '..', 'static', 'tiles_png');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.png'));
  assert.deepEqual(files, ['tiles_sprite.png']);
  const totalBytes = fs.statSync(path.join(dir, 'tiles_sprite.png')).size;
  assert.ok(totalBytes < 250 * 1024, `tiles_sprite.png too large: ${totalBytes} bytes`);
});
