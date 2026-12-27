// Daily training progress, 100-puzzle solved tracking, and 10-question challenge engine (zero DOM).
const STORAGE_KEY = 'mjai_daily_training_v1';
const SOLVED_KEY = 'mjai_heqie_solved_v1';
const BEST_CHALLENGE_KEY = 'mjai_challenge_best_v1';

export const CHALLENGE_TOTAL = 10;

const CHALLENGE_MODE_NAMES = {
  efficiency: '牌效何切',
  chinitsu: '清一色听牌',
  score: '点数速算',
};

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function emptyStats(dateKey) {
  return {
    date: dateKey,
    total: 0,
    correct: 0,
    streak: 0,
    bestStreak: 0,
    byMode: {},
  };
}

export function readDailyStats(now = new Date()) {
  const today = localDateKey(now);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyStats(today);
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.date !== today) return emptyStats(today);
    return {
      date: today,
      total: Number(parsed.total) || 0,
      correct: Number(parsed.correct) || 0,
      streak: Number(parsed.streak) || 0,
      bestStreak: Number(parsed.bestStreak) || 0,
      byMode: parsed.byMode && typeof parsed.byMode === 'object' ? parsed.byMode : {},
    };
  } catch {
    return emptyStats(today);
  }
}

export function recordDailyAnswer(mode, isCorrect, now = new Date()) {
  const stats = readDailyStats(now);
  stats.total += 1;
  if (isCorrect) {
    stats.correct += 1;
    stats.streak += 1;
    if (stats.streak > stats.bestStreak) stats.bestStreak = stats.streak;
  } else {
    stats.streak = 0;
  }
  const m = stats.byMode[mode] && typeof stats.byMode[mode] === 'object'
    ? stats.byMode[mode]
    : { total: 0, correct: 0 };
  m.total += 1;
  if (isCorrect) m.correct += 1;
  stats.byMode[mode] = m;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {}
  return stats;
}

// --- 100-puzzle curated bank solved tracking ---
export function readSolvedIds() {
  try {
    const raw = localStorage.getItem(SOLVED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter(id => typeof id === 'string' && id));
  } catch {
    return new Set();
  }
}

export function markCuratedSolved(id) {
  const set = readSolvedIds();
  if (typeof id === 'string' && id) {
    set.add(id);
    try {
      localStorage.setItem(SOLVED_KEY, JSON.stringify([...set]));
    } catch {}
  }
  return set;
}

export function countSolvedInBank(bank, solvedSet, topic = 'all') {
  const list = Array.isArray(bank) ? bank : [];
  const solved = solvedSet instanceof Set ? solvedSet : new Set(Array.isArray(solvedSet) ? solvedSet : []);
  const scoped = topic && topic !== 'all' ? list.filter(p => p.topic === topic) : list;
  let count = 0;
  for (const p of scoped) {
    if (solved.has(p.id)) count += 1;
  }
  return { solved: count, total: scoped.length };
}

// --- 10-question challenge engine ---
export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const sec = String(totalSec % 60).padStart(2, '0');
  return `${min}:${sec}`;
}

export function gradeChallenge(correct, elapsedMs, total = CHALLENGE_TOTAL) {
  const t = Math.max(1, Number(total) || CHALLENGE_TOTAL);
  const c = Math.max(0, Number(correct) || 0);
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  if (c >= t || (c >= Math.ceil(t * 0.9) && elapsed <= 120_000)) return 'S';
  if (c >= Math.ceil(t * 0.8)) return 'A';
  if (c >= Math.ceil(t * 0.6)) return 'B';
  return 'C';
}

export function createChallengeState(mode, { subLabel = '', total = CHALLENGE_TOTAL, nowMs = Date.now() } = {}) {
  return {
    active: true,
    finished: false,
    mode,
    subLabel,
    total,
    index: 0,
    correct: 0,
    answered: false,
    startedAt: nowMs,
    finishedAt: null,
    elapsedMs: 0,
    seenKeys: [],
    records: [],
    grade: null,
    isNewBest: false,
  };
}

export function recordChallengeAnswer(state, { key = '', prompt = '', userAnswer = '', expectedAnswer = '', correct = false }) {
  if (!state || state.finished || state.answered) return state;
  const nextSeen = key && !state.seenKeys.includes(key)
    ? [...state.seenKeys, key]
    : state.seenKeys.slice();
  const rec = {
    idx: state.index + 1,
    key,
    prompt,
    userAnswer,
    expectedAnswer,
    correct: Boolean(correct),
  };
  return {
    ...state,
    answered: true,
    correct: state.correct + (correct ? 1 : 0),
    seenKeys: nextSeen,
    records: [...state.records, rec],
  };
}

export function isBetterChallenge(next, prev) {
  if (!prev || typeof prev !== 'object') return true;
  if (next.correct !== prev.correct) return next.correct > prev.correct;
  return next.elapsedMs < prev.elapsedMs;
}

export function readBestChallenge(mode) {
  try {
    const raw = localStorage.getItem(BEST_CHALLENGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const rec = parsed && typeof parsed === 'object' ? parsed[mode] : null;
    if (!rec || !Number.isFinite(Number(rec.correct)) || !Number.isFinite(Number(rec.elapsedMs))) {
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export function saveBestChallenge(mode, result) {
  let all = {};
  try {
    const raw = localStorage.getItem(BEST_CHALLENGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) all = parsed;
  } catch {}
  const prev = all[mode] || null;
  const isNewBest = isBetterChallenge(result, prev);
  if (isNewBest) {
    all[mode] = {
      correct: result.correct,
      total: result.total,
      elapsedMs: result.elapsedMs,
      grade: result.grade,
      date: result.date || localDateKey(),
    };
    try {
      localStorage.setItem(BEST_CHALLENGE_KEY, JSON.stringify(all));
    } catch {}
  }
  return { best: isNewBest ? all[mode] : prev, isNewBest };
}

export function advanceChallenge(state, nowMs = Date.now()) {
  if (!state || state.finished) return state;
  const nextIndex = state.index + 1;
  if (nextIndex >= state.total) {
    const elapsedMs = Math.max(0, nowMs - state.startedAt);
    const grade = gradeChallenge(state.correct, elapsedMs, state.total);
    return {
      ...state,
      active: false,
      finished: true,
      answered: false,
      finishedAt: nowMs,
      elapsedMs,
      grade,
    };
  }
  return {
    ...state,
    index: nextIndex,
    answered: false,
  };
}

export function formatChallengeReport(state, bestRecord = null) {
  const modeName = CHALLENGE_MODE_NAMES[state.mode] || state.mode;
  const sub = state.subLabel ? `（${state.subLabel}）` : '';
  const dateStr = localDateKey(state.finishedAt ? new Date(state.finishedAt) : new Date());
  const lines = [
    `牌理集 · 10 题挑战战报`,
    `项目：${modeName}${sub}`,
    `评级：${state.grade || '-'} 级${state.isNewBest ? '（新纪录）' : ''}`,
    `得分：${state.correct} / ${state.total}`,
    `用时：${formatDuration(state.elapsedMs)}`,
  ];
  if (bestRecord && Number.isFinite(Number(bestRecord.correct))) {
    lines.push(`历史最佳：${bestRecord.correct}/${bestRecord.total || state.total} · ${formatDuration(bestRecord.elapsedMs)}`);
  }
  lines.push(`日期：${dateStr}`);
  return lines.join('\n');
}
