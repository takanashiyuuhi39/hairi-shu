// Pure SM-2 spaced repetition scheduling module (zero DOM dependency, Node-testable).
const STORAGE_KEY = 'mjai_mistake_sm2_v1';
export const DAY_MS = 86_400_000;

export function defaultSm2State() {
  return {
    ease: 2.5,
    intervalDays: 0,
    reps: 0,
    nextReviewAt: null,
    lastReviewAt: null,
  };
}

export function normalizeSm2State(raw) {
  if (!raw || typeof raw !== 'object') return defaultSm2State();
  const rawEase = Number(raw.ease);
  const ease = Number.isFinite(rawEase)
    ? Math.max(1.3, Math.min(3.0, Math.round(rawEase * 100) / 100))
    : 2.5;
  const rawInterval = Number(raw.intervalDays);
  const intervalDays = Number.isFinite(rawInterval) && rawInterval > 0
    ? Math.round(rawInterval)
    : 0;
  const rawReps = Number(raw.reps);
  const reps = Number.isFinite(rawReps) && rawReps > 0
    ? Math.floor(rawReps)
    : 0;
  const rawNext = raw.nextReviewAt;
  const nextReviewAt = rawNext !== null && rawNext !== undefined && Number.isFinite(Number(rawNext))
    ? Number(rawNext)
    : null;
  const rawLast = raw.lastReviewAt;
  const lastReviewAt = rawLast !== null && rawLast !== undefined && Number.isFinite(Number(rawLast))
    ? Number(rawLast)
    : null;
  return { ease, intervalDays, reps, nextReviewAt, lastReviewAt };
}

export function scheduleSm2(state, isCorrect, nowMs = Date.now()) {
  const s = normalizeSm2State(state);
  if (isCorrect) {
    const reps = s.reps + 1;
    let intervalDays;
    if (reps === 1) intervalDays = 1;
    else if (reps === 2) intervalDays = 3;
    else intervalDays = Math.max(1, Math.round(Math.max(1, s.intervalDays) * s.ease));
    const ease = Math.min(3.0, Math.round((s.ease + 0.1) * 100) / 100);
    return {
      ease,
      intervalDays,
      reps,
      nextReviewAt: nowMs + intervalDays * DAY_MS,
      lastReviewAt: nowMs,
    };
  }
  const ease = Math.max(1.3, Math.round((s.ease - 0.2) * 100) / 100);
  return {
    ease,
    intervalDays: 0,
    reps: 0,
    nextReviewAt: nowMs,
    lastReviewAt: nowMs,
  };
}

export function isDue(sm2State, nowMs = Date.now()) {
  const s = normalizeSm2State(sm2State);
  return s.nextReviewAt === null || s.nextReviewAt <= nowMs;
}

export function readSm2Map() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function writeSm2Map(map) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map || {}));
    return true;
  } catch {
    return false;
  }
}

export function getSm2For(mistakeId, sm2Map = null) {
  const map = sm2Map || readSm2Map();
  return normalizeSm2State(mistakeId ? map[mistakeId] : null);
}

export function recordSm2Review(mistakeId, isCorrect, nowMs = Date.now()) {
  const map = readSm2Map();
  const next = scheduleSm2(mistakeId ? map[mistakeId] : null, Boolean(isCorrect), nowMs);
  if (mistakeId) {
    map[mistakeId] = next;
    writeSm2Map(map);
  }
  return next;
}

export function deleteSm2For(mistakeId) {
  if (!mistakeId) return;
  const map = readSm2Map();
  if (Object.hasOwn(map, mistakeId)) {
    delete map[mistakeId];
    writeSm2Map(map);
  }
}

export function attachSm2(mistakes, sm2Map = null) {
  if (!Array.isArray(mistakes)) return [];
  const map = sm2Map || readSm2Map();
  return mistakes.map(m => ({
    ...m,
    sm2: normalizeSm2State((m && m.mistake_id && map[m.mistake_id]) || m?.sm2),
  }));
}

function compareDue(a, b) {
  const aNew = a.sm2.nextReviewAt === null;
  const bNew = b.sm2.nextReviewAt === null;
  if (aNew !== bNew) return aNew ? -1 : 1;
  if (!aNew && !bNew && a.sm2.nextReviewAt !== b.sm2.nextReviewAt) {
    return a.sm2.nextReviewAt - b.sm2.nextReviewAt;
  }
  const pa = Number(a.practice_count || 0);
  const pb = Number(b.practice_count || 0);
  const accA = pa ? Number(a.correct_count || 0) / pa : 0;
  const accB = pb ? Number(b.correct_count || 0) / pb : 0;
  if (accA !== accB) return accA - accB;
  return String(b.created_at || '').localeCompare(String(a.created_at || ''));
}

export function partitionAndSortMistakes(mistakes, nowMs = Date.now(), sm2Map = null) {
  const enriched = attachSm2(mistakes, sm2Map);
  const due = [];
  const mastered = [];
  for (const item of enriched) {
    if (isDue(item.sm2, nowMs)) due.push(item);
    else mastered.push(item);
  }
  due.sort(compareDue);
  mastered.sort((a, b) => (a.sm2.nextReviewAt || 0) - (b.sm2.nextReviewAt || 0));
  return {
    due,
    mastered,
    all: [...due, ...mastered],
    dueCount: due.length,
    masteredCount: mastered.length,
    nextDueAt: mastered.length ? mastered[0].sm2.nextReviewAt : null,
  };
}

export function moveItemToQueueTail(queue, index) {
  if (!Array.isArray(queue)) return [];
  const copy = [...queue];
  if (copy.length <= 1 || index < 0 || index >= copy.length) return copy;
  const [item] = copy.splice(index, 1);
  copy.push(item);
  return copy;
}

export function formatSm2Feedback(nextState, isCorrect) {
  const s = normalizeSm2State(nextState);
  const ef = s.ease.toFixed(2);
  if (isCorrect) {
    return `已安排 ${s.intervalDays} 天后复习 · EF ${ef}`;
  }
  return `已重置间隔，已移至队尾稍后重练 · EF ${ef}`;
}

export function formatNextDueCountdown(nextDueAt, nowMs = Date.now()) {
  if (!Number.isFinite(Number(nextDueAt))) return '暂无待复习安排';
  const diff = Number(nextDueAt) - nowMs;
  if (diff <= 0) return '即将到期';
  const totalMinutes = Math.ceil(diff / 60_000);
  if (totalMinutes < 60) return `约 ${totalMinutes} 分钟后到期`;
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const remMin = totalMinutes % 60;
    return remMin > 0 ? `约 ${totalHours} 小时 ${remMin} 分钟后到期` : `约 ${totalHours} 小时后到期`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `约 ${days} 天 ${remHours} 小时后到期` : `约 ${days} 天后到期`;
}
