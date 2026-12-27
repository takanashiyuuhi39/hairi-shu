// Phase 11A: pure helpers for the compact trainer control bar (no DOM access).

export const FILTER_PANEL_DEFAULT_OPEN = false;

const EFF_DIFF_LABELS = {
  curated: '精选',
  '1': '1向听(好形)',
  '2': '2向听',
  '3': '3向听配牌',
  complex: '复合形强化',
};
const CHINITSU_DIFF_LABELS = { easy: '入门', medium: '进阶', hard: '挑战' };
const CHINITSU_SUIT_LABELS = { random: '随机', m: '万子', p: '筒子', s: '索子' };
const SCORE_SUB_LABELS = { fuhan: '符番速算', scenario: '场况判定' };

export function buildFilterSummary(state = {}) {
  const {
    mode = 'efficiency',
    difficulty = 'curated',
    curatedTopic = 'all',
    topics = [],
    bankSize = 0,
    onlyUnsolved = false,
    chinitsuDiff = 'medium',
    chinitsuSuit = 'random',
    scoreSubMode = 'fuhan',
    dueCount = 0,
    reviewAllEarly = false,
  } = state;
  if (mode === 'chinitsu') {
    return `${CHINITSU_DIFF_LABELS[chinitsuDiff] || '进阶'}·${CHINITSU_SUIT_LABELS[chinitsuSuit] || '随机'}`;
  }
  if (mode === 'score') return SCORE_SUB_LABELS[scoreSubMode] || '符番速算';
  if (mode === 'mistakes') return reviewAllEarly ? '提前巩固全部' : `待复习 ${dueCount} 题`;
  let text;
  if (difficulty === 'curated') {
    if (curatedTopic === 'all') {
      text = `精选·全部(${bankSize})`;
    } else {
      const t = topics.find(x => x.key === curatedTopic);
      text = t ? `精选·${t.shortLabel}(${t.count})` : '精选';
    }
    if (onlyUnsolved) text += '·未做';
  } else {
    text = EFF_DIFF_LABELS[difficulty] || '自定义';
  }
  return text;
}

export function formatCompactStats(daily) {
  const total = Number(daily?.total) || 0;
  if (!total) return '0题 · —';
  const correct = Number(daily?.correct) || 0;
  const acc = Math.round((correct / total) * 100);
  const streak = Number(daily?.streak) || 0;
  return streak > 1 ? `${total}题 · ${acc}% · 连${streak}` : `${total}题 · ${acc}%`;
}

// Single-choice filters collapse the panel after selection; toggles keep it open.
export function shouldCollapseAfter(kind) {
  return kind !== 'toggle';
}
