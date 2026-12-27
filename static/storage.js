const key = 'mahjong_coach_history_v1';
const access = 'mahjong_coach_access_code';
const mistakesKey = 'mahjong_coach_mistakes_v1';
export function readCode() {
  try { return localStorage.getItem(access) || ''; } catch { return ''; }
}
export function writeCode(value) {
  try {
    if (value) localStorage.setItem(access, value);
    else localStorage.removeItem(access);
    return true;
  } catch { return false; }
}
export function historyRecords() {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    return rows.filter(r => r && typeof r.id === 'string' && r.summary &&
      typeof r.coach_markdown === 'string' && Number.isFinite(r.timestamp)).slice(0, 30);
  } catch { return []; }
}
export function save(rows) {
  const next = rows.slice(0, 30);
  while (true) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      return next;
    } catch (err) {
      if (err.name !== 'QuotaExceededError' || next.length <= 1) return null;
      next.pop();
    }
  }
}
export function localMistakes() {
  try {
    const rows = JSON.parse(localStorage.getItem(mistakesKey) || '[]');
    return Array.isArray(rows) ? rows.filter(r => r && typeof r.mistake_id === 'string').slice(0, 100) : [];
  } catch { return []; }
}
export function saveLocalMistakes(rows) {
  const next = rows.slice(0, 100);
  while (true) {
    try {
      localStorage.setItem(mistakesKey, JSON.stringify(next));
      return next;
    } catch (err) {
      if (err.name !== 'QuotaExceededError' || next.length <= 1) return null;
      next.pop();
    }
  }
}
