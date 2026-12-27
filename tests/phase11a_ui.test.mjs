import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canSilentlyReadClipboard,
  getClipboardReadState,
  silentReadClipboard,
} from '../static/clipboard_guard.js';
import {
  FILTER_PANEL_DEFAULT_OPEN,
  buildFilterSummary,
  formatCompactStats,
  shouldCollapseAfter,
} from '../static/trainer_filters.js';

function makeNav(state, { throwQuery = false, noPermissions = false, text = 'https://game.maj-soul.com/1/?paipu=abc' } = {}) {
  let readCalls = 0;
  const nav = {
    clipboard: {
      async readText() {
        readCalls += 1;
        return text;
      },
    },
    ...(noPermissions
      ? {}
      : {
          permissions: {
            async query(desc) {
              assert.equal(desc.name, 'clipboard-read');
              if (throwQuery) throw new TypeError('unsupported');
              return { state };
            },
          },
        }),
  };
  return { nav, getReadCalls: () => readCalls };
}

test('clipboard_guard: granted allows silent read and calls readText once', async () => {
  const { nav, getReadCalls } = makeNav('granted', { text: 'paipu-text' });
  assert.equal(await getClipboardReadState(nav), 'granted');
  assert.equal(await canSilentlyReadClipboard(nav), true);
  assert.equal(await silentReadClipboard(nav), 'paipu-text');
  assert.equal(getReadCalls(), 1);
});

test('clipboard_guard: prompt / denied / unsupported / throwing never call readText', async () => {
  for (const opts of [
    ['prompt', {}],
    ['denied', {}],
    ['granted', { throwQuery: true }],
    ['granted', { noPermissions: true }],
  ]) {
    const { nav, getReadCalls } = makeNav(opts[0], opts[1]);
    assert.equal(await canSilentlyReadClipboard(nav), false);
    assert.equal(await silentReadClipboard(nav), null);
    assert.equal(getReadCalls(), 0);
  }
});

test('trainer_filters: default collapsed and summaries cover all modes', () => {
  assert.equal(FILTER_PANEL_DEFAULT_OPEN, false);
  const topics = [{ key: 'isolated', shortLabel: '孤张搭子', count: 16 }];
  assert.equal(
    buildFilterSummary({ mode: 'efficiency', difficulty: 'curated', curatedTopic: 'all', bankSize: 100 }),
    '精选·全部(100)',
  );
  assert.equal(
    buildFilterSummary({
      mode: 'efficiency',
      difficulty: 'curated',
      curatedTopic: 'isolated',
      topics,
      bankSize: 100,
      onlyUnsolved: true,
    }),
    '精选·孤张搭子(16)·未做',
  );
  assert.equal(buildFilterSummary({ mode: 'efficiency', difficulty: '1' }), '1向听(好形)');
  assert.equal(buildFilterSummary({ mode: 'chinitsu', chinitsuDiff: 'hard', chinitsuSuit: 'm' }), '挑战·万子');
  assert.equal(buildFilterSummary({ mode: 'score', scoreSubMode: 'scenario' }), '场况判定');
  assert.equal(buildFilterSummary({ mode: 'mistakes', dueCount: 3 }), '待复习 3 题');
  assert.equal(buildFilterSummary({ mode: 'mistakes', dueCount: 0, reviewAllEarly: true }), '提前巩固全部');
});

test('trainer_filters: compact stats and collapse policy', () => {
  assert.equal(formatCompactStats({ total: 0, correct: 0, streak: 0 }), '0题 · —');
  assert.equal(formatCompactStats({ total: 10, correct: 8, streak: 1 }), '10题 · 80%');
  assert.equal(formatCompactStats({ total: 12, correct: 10, streak: 5 }), '12题 · 83% · 连5');
  assert.equal(shouldCollapseAfter('select'), true);
  assert.equal(shouldCollapseAfter('toggle'), false);
});
