import { initShell, savedPage } from './app_shell.js';
import { initAbout } from './about_view.js';
import { readCode, writeCode, historyRecords, save, localMistakes, saveLocalMistakes } from './storage.js';
import { createTurnView } from './turn_view.js';
import { createHeqieView } from './heqie_view.js';
import { createProfileView } from './profile_view.js';
import { createGuideView } from './guide_view.js';
import { createAdminView } from './admin_view.js';
import { createHomeView } from './home_view.js';
import { createPhotoScoreView } from './photo_score_view.js';
import { icon } from './icons.js';
import { formatAction } from './tiles.js';
import { GRADE_META, extractPaipuUrl } from './review_parser.js';
import { silentReadClipboard } from './clipboard_guard.js';

const ACTIVE_TAB_KEY = 'mjai_active_tab';
let checkingSession = true;

function hydrateIcons(root = document) {
  for (const node of root.querySelectorAll('[data-icon]')) {
    const name = node.getAttribute('data-icon');
    if (name && !node.childElementCount) node.append(icon(name, 'ic'));
  }
}

function readSavedTab() {
  try {
    const v = localStorage.getItem(ACTIVE_TAB_KEY);
    return savedPage(v);
  } catch {
    return 'home';
  }
}

function writeSavedTab(view) {
  try {
    if (savedPage(view) === view) localStorage.setItem(ACTIVE_TAB_KEY, view);
  } catch {}
}

const $ = id => document.getElementById(id);
let code = readCode();
let authUser = null;
let rows = historyRecords();
let serverRows = [];
let storageEnabled = false;
let mistakes = localMistakes();
let controller;
let blobUrl;
let latest;
let activeRow = null;
let currentAppView = 'home';
let visionBusy = false;
let swReloadPending = false;
let dismissedClipUrl = '';
let pendingClipUrl = '';
const explanationCache = new Map();
const adminView = createAdminView();

function isAuthed() {
  return Boolean(authUser && authUser.uid);
}

function quotaRemaining(q) {
  const rRem = typeof q.review_remaining === 'number'
    ? q.review_remaining
    : Math.max(0, (q.review_limit ?? 0) - (q.review_used ?? 0));
  const lRem = typeof q.llm_remaining === 'number'
    ? q.llm_remaining
    : Math.max(0, (q.llm_limit ?? 0) - (q.llm_used ?? 0));
  return { rRem, lRem };
}

// Phase 11A: compact chip text. Never shows the admin-only label.
function chipParts(user) {
  if (!user) return null;
  if (user.is_owner || user.quota?.unlimited) {
    return { name: '管理员', quota: '∞', title: '管理员 · 不限额，点击管理账号' };
  }
  const name = user.nickname || '内测';
  const q = user.quota;
  if (!q) return { name, quota: '—', title: `${name}，点击管理账号` };
  const { rRem, lRem } = quotaRemaining(q);
  return {
    name,
    quota: `${rRem}|${lRem}`,
    title: `${name}：复盘剩余 ${rRem}/${q.review_limit ?? 0}，AI 教练剩余 ${lRem}/${q.llm_limit ?? 0}，点击管理账号`,
  };
}

function formatQuotaPill(user) {
  const p = chipParts(user);
  return p ? `${p.name} · ${p.quota}` : '';
}

function renderAccountDialog() {
  const dlg = $('accountDialog');
  if (!dlg || !authUser) return;
  const box = $('accountQuota');
  box.replaceChildren();
  const q = authUser.quota;
  const unlimited = authUser.is_owner || q?.unlimited;
  const cells = unlimited
    ? [['复盘', '∞'], ['AI 教练', '∞']]
    : (() => {
      if (!q) return [['复盘', '—'], ['AI 教练', '—']];
      const { rRem, lRem } = quotaRemaining(q);
      return [['复盘', `${rRem}/${q.review_limit ?? 0}`], ['AI 教练', `${lRem}/${q.llm_limit ?? 0}`]];
    })();
  for (const [lbl, val] of cells) {
    const cell = document.createElement('div');
    const st = document.createElement('strong');
    st.textContent = val;
    const sm = document.createElement('small');
    sm.textContent = lbl;
    cell.append(st, sm);
    box.append(cell);
  }
  $('accountReset').textContent = unlimited ? '管理员账号不限额' : '额度于北京时间次日 00:00 重置';
  $('nicknameSection').hidden = Boolean(authUser.is_owner);
  if (!dlg.open) {
    $('nicknameInput').value = authUser.nickname || '';
    setNicknameMsg('');
  }
}

function setNicknameMsg(text, isError = false) {
  const el = $('nicknameMsg');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-error', isError);
}

function openAccountDialog() {
  if (!isAuthed()) return openAuthGate();
  renderAccountDialog();
  if (!$('accountDialog').open) $('accountDialog').showModal();
}

function closeAccountDialog() {
  if ($('accountDialog')?.open) $('accountDialog').close();
}

async function saveNickname(raw) {
  const nickname = String(raw ?? '').trim();
  if (nickname.length > 16) {
    setNicknameMsg('昵称最多 16 个字符。', true);
    return false;
  }
  $('nicknameSave').disabled = true;
  setNicknameMsg('保存中…');
  try {
    const res = await fetch('/api/me', {
      method: 'PATCH',
      headers: { 'X-Access-Code': code, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      closeAccountDialog();
      clearUserSessionState({ clearStoredCode: true, openGate: true, authMessage: data.detail || '通行码已失效，请重新输入。' });
      return false;
    }
    if (!res.ok) {
      setNicknameMsg(data.detail || '保存失败，请稍后重试。', true);
      return false;
    }
    authUser = { ...authUser, nickname: data.nickname || '' };
    $('nicknameInput').value = authUser.nickname;
    setNicknameMsg(authUser.nickname ? '昵称已保存。' : '昵称已清空。');
    updateAuthUi();
    return true;
  } catch {
    setNicknameMsg('网络异常，请稍后重试。', true);
    return false;
  } finally {
    $('nicknameSave').disabled = false;
  }
}

function applyQuotaUpdate(quota) {
  if (!authUser || !quota || typeof quota !== 'object') return;
  authUser = { ...authUser, quota };
  updateAuthUi();
}

function updateAuthUi() {
  const authed = isAuthed();
  const pill = $('quotaPill');
  const adminBtn = $('adminBtn');
  const btn = $('authBtn');
  const logoutBtn = $('logout');
  const gateCard = $('reviewGateCard');
  const analysisForm = $('analysis');
  if (pill) {
    pill.replaceChildren();
    const parts = authed ? chipParts(authUser) : null;
    if (parts) {
      const n = document.createElement('span');
      n.className = 'chip-name';
      n.textContent = parts.name;
      const sep = document.createTextNode(' · ');
      const qn = document.createElement('span');
      qn.className = 'chip-quota';
      qn.textContent = parts.quota;
      pill.append(n, sep, qn);
      pill.title = parts.title;
      pill.setAttribute('aria-label', parts.title);
    }
    pill.hidden = !authed;
  }
  if (adminBtn) adminBtn.hidden = !(authed && authUser?.is_owner);
  if (btn) {
    btn.textContent = '内测登录';
    btn.hidden = authed;
  }
  if ($('accountDialog')?.open) renderAccountDialog();
  if (logoutBtn) logoutBtn.hidden = !authed && !code;
  if (gateCard) gateCard.hidden = authed;
  if (analysisForm) {
    $('submit').disabled = !authed || Boolean(controller);
  }
}

function clearUserSessionState({ clearStoredCode = true, openGate = false, authMessage = '' } = {}) {
  if (controller) {
    controller.abort();
    controller = null;
  }
  if (clearStoredCode) {
    code = '';
    writeCode('');
  }
  authUser = null;
  serverRows = [];
  storageEnabled = false;
  activeRow = null;
  if (blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobUrl = null;
  }
  latest = null;
  explanationCache.clear();
  mistakes = localMistakes();
  $('mistakeNote').textContent = '登录后可同步云端错题本，当前暂存于此浏览器';
  $('storageNote').textContent = '仅保存在此浏览器，最多 30 条';
  if (!$('report').hidden) show('intro');
  profileView.reset();
  historyList();
  renderMistakes();
  turnView.refresh?.();
  if (!$('trainerView').hidden) heqieView.refreshMistakes();
  adminView.reset();
  closeAccountDialog();
  updateAuthUi();
  if (openGate) {
    $('code').value = '';
    $('authError').textContent = authMessage;
    if (!$('gate').open) $('gate').showModal();
  }
}

function consumeInviteParam() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('invite')) return '';
    const token = (url.searchParams.get('invite') || '').trim();
    url.searchParams.delete('invite');
    const clean = url.pathname + (url.search ? url.search : '') + url.hash;
    window.history.replaceState(null, '', clean || '/');
    return token;
  } catch {
    return '';
  }
}

const fmt = n => n == null ? '—' : (100 * n).toFixed(1) + '%';
const modeText = row => {
  const m = row.game_mode || row.summary?.game_mode;
  if (m === '3p_south') return '三南';
  if (m === '3p_east') return '三东';
  if (m === '4p_east') return '四东';
  return '四南';
};
const date = t => new Date(t).toLocaleString('zh-CN', {hour12:false, dateStyle:'medium', timeStyle:'short'});
const expKey = (replayId, turnKey) => `${replayId || 'ephemeral'}::${turnKey}`;
const localMistakeId = (replayId, turnKey) => `${replayId || 'local'}__${turnKey}`;

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let swReloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || swReloading) return;
    if (visionBusy) {
      swReloadPending = true;
      return;
    }
    swReloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then(reg => { reg.update?.().catch(() => {}); })
      .catch(() => {});
  });
}

function showClipBanner(message, { showFill = true, clipUrl = '' } = {}) {
  pendingClipUrl = clipUrl;
  $('clipText').textContent = message;
  $('clipFill').hidden = !showFill;
  $('clipBanner').hidden = false;
}

function hideClipBanner() {
  pendingClipUrl = '';
  $('clipBanner').hidden = true;
}

async function checkClipboardForPaipu() {
  if (currentAppView !== 'review') return;
  // Phase 11A: only read silently when permission is already 'granted';
  // 'prompt' / 'denied' / unsupported never call readText() (no system popup).
  const text = await silentReadClipboard();
  if (typeof text !== 'string' || currentAppView !== 'review') return;
  try {
    const found = extractPaipuUrl(text);
    const current = $('url').value.trim();
    if (!found || found === current || found === dismissedClipUrl) return;
    showClipBanner('检测到新牌谱，一键填入', { showFill: true, clipUrl: found });
  } catch {
    // Silently ignore clipboard/permission restrictions.
  }
}

function consumeShareTarget() {
  try {
    const params = new URLSearchParams(window.location.search);
    const candidates = [
      params.get('share_url'),
      params.get('share_text'),
      params.get('paipu'),
      params.get('url'),
    ];
    let found = '';
    for (const raw of candidates) {
      found = extractPaipuUrl(raw || '');
      if (found) break;
    }
    if (!found) return false;
    $('url').value = found;
    window.history.replaceState(null, '', '/');
    showClipBanner('已从分享导入牌谱，确认座位后点击开始复盘', { showFill: false });
    return true;
  } catch {
    return false;
  }
}

function note(text='') {
  $('error').textContent = text;
  $('error').hidden = !text;
}

function show(id) {
  for (const name of ['intro','progress','report']) $(name).hidden = name !== id;
  if (id !== 'intro') {
    $('desk').focus({preventScroll:true});
    $('desk').scrollIntoView({block:'start'});
  }
}

const PRIMARY_VIEWS = {
  home: 'homeView',
  trainer: 'trainerView',
  profile: 'profileView',
  review: 'reviewView',
  guide: 'guideView',
  about: 'aboutView',
};
const PRIMARY_TABS = {
  home: 'navHome',
  trainer: 'navTrainer',
  profile: 'navProfile',
  review: 'navReview',
};

function setActiveNavTab(tabKey) {
  for (const [key, id] of Object.entries(PRIMARY_TABS)) {
    const el = $(id);
    if (!el) continue;
    const active = key === tabKey;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
}

function switchAppView(view, trainerMode = 'efficiency', focusMistakeId = null, skipScroll = false, opts = {}) {
  const target = Object.hasOwn(PRIMARY_VIEWS, view) ? view : 'home';
  currentAppView = target;
  for (const [key, id] of Object.entries(PRIMARY_VIEWS)) $(id).hidden = key !== target;
  if ($('labScoreView')) $('labScoreView').hidden = true;
  setActiveNavTab(target);
  if (!opts.fromHistory && !opts.secondary) {
    history.replaceState({ mjaiPage:target }, '');
    writeSavedTab(target);
  }
  if (target === 'home') {
    homeView.show();
    const snapshot = profileView.snapshot();
    if (isAuthed() && !snapshot.loaded && !snapshot.loading) profileView.load();
  }
  if (target === 'trainer') heqieView.show(trainerMode, focusMistakeId);
  if (target === 'profile') profileView.load();
  if (target !== 'review') turnView.pause?.();
  if (target === 'review') checkClipboardForPaipu();
  if (target === 'guide') guideView.show();
  if (!skipScroll) window.scrollTo(0, 0);
}

function openSubpage(view) {
  if (view === currentAppView) return;
  history.replaceState({ ...history.state, scroll:window.scrollY }, '');
  history.pushState({ mjaiSubView:view }, '');
  showSubpage(view);
}

function showSubpage(view) {
  if (view !== 'lab-score') {
    switchAppView(view, 'efficiency', null, false, { secondary:true });
    return;
  }
  currentAppView = view;
  for (const id of Object.values(PRIMARY_VIEWS)) $(id).hidden = true;
  $('labScoreView').hidden = false;
  setActiveNavTab(null);
  turnView.pause?.();
  photoScoreView.show();
  window.scrollTo(0, 0);
}

function leaveSubpage() {
  if (history.state?.mjaiSubView) history.back();
  else switchAppView('home');
}

window.addEventListener('popstate', e => {
  if (e.state?.mjaiSubView) showSubpage(e.state.mjaiSubView);
  else switchAppView(savedPage(e.state?.mjaiPage), 'efficiency', null, true, { fromHistory:true });
  window.scrollTo(0, e.state?.scroll || 0);
});

$('brandHome').onclick = () => switchAppView('home');
$('brandHome').onkeydown = e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    switchAppView('home');
  }
};
$('navHome').onclick = () => switchAppView('home');
$('navReview').onclick = () => switchAppView('review');
$('navTrainer').onclick = () => switchAppView('trainer', 'efficiency');
$('navProfile').onclick = () => switchAppView('profile');
$('navCard').onclick = () => openHairiCard();
$('goRedo').onclick = () => switchAppView('trainer', 'mistakes');

function switchTab(tab) {
  if (tab !== 'turns') turnView.pause?.();
  const isTurns = tab === 'turns';
  $('coachPanel').hidden = isTurns;
  $('turnPanel').hidden = !isTurns;
  $('tabCoach').classList.toggle('active', !isTurns);
  $('tabCoach').setAttribute('aria-selected', String(!isTurns));
  $('tabTurns').classList.toggle('active', isTurns);
  $('tabTurns').setAttribute('aria-selected', String(isTurns));
}

$('tabCoach').onclick = () => switchTab('coach');
$('tabTurns').onclick = () => switchTab('turns');

function openAuthGate(message = '') {
  $('code').value = '';
  $('authError').textContent = message;
  if (!$('gate').open) $('gate').showModal();
}

function unlock(message = '通行码无效或已停用，请重新输入。') {
  clearUserSessionState({ clearStoredCode: true, openGate: true, authMessage: message });
}

async function apiJson(path, options = {}) {
  const headers = {'X-Access-Code': code, ...(options.headers || {})};
  const res = await fetch(path, {...options, headers, cache: 'no-store'});
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    unlock(data.detail || '通行码无效或已停用，请重新输入。');
    throw new Error(data.detail || '通行码无效或已停用，请重新输入。');
  }
  if (data && data.quota) applyQuotaUpdate(data.quota);
  if (!res.ok) {
    const err = new Error(data.detail || '请求失败，请稍后重试。');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function buildCleanTurnContext(raw) {
  const allowed = [
    'kyoku_index', 'entry_index', 'game_mode', 'players_count', 'round_label', 'honba', 'junme',
    'tiles_left', 'actor', 'self_wind', 'scores', 'dora_markers', 'riichi_seats', 'kita_counts',
    'rivers', 'calls', 'tehai', 'fuuros', 'shanten', 'at_furiten', 'trigger_tile',
    'last_actor', 'actual', 'expected', 'candidates', 'grade', 'delta_q', 'norm_loss',
  ];
  const out = {};
  for (const key of allowed) {
    if (Object.hasOwn(raw, key)) out[key] = raw[key];
  }
  return out;
}

async function callExplainTurn({ replayId, kyokuIndex, entryIndex, turnKey, turnContext, force }) {
  const body = {
    replay_id: storageEnabled ? replayId : null,
    kyoku_index: kyokuIndex,
    entry_index: entryIndex,
    force: Boolean(force),
    turn_context: buildCleanTurnContext(turnContext),
  };
  const res = await apiJson('/api/explain-turn', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  explanationCache.set(expKey(replayId, turnKey), {
    explanation: res.explanation,
    cached: Boolean(res.cached),
  });
  return res;
}

function updateLocalPractice(mistakeId, correct) {
  const now = new Date().toISOString();
  let updated = null;
  mistakes = mistakes.map(m => {
    if (m.mistake_id !== mistakeId) return m;
    updated = {
      ...m,
      practice_count: Number(m.practice_count || 0) + 1,
      correct_count: Number(m.correct_count || 0) + (correct ? 1 : 0),
      last_practiced_at: now,
      updated_at: now,
    };
    return updated;
  });
  saveLocalMistakes(mistakes);
  return updated;
}

const guideView = createGuideView($('guideRoot'));

const photoScoreView = createPhotoScoreView($('labScoreRoot'), {
  apiJson,
  isAuthed,
  openAuthGate: msg => openAuthGate(msg),
  onBack: leaveSubpage,
  setVisionBusy(busy) {
    visionBusy = Boolean(busy);
    if (!visionBusy && swReloadPending) {
      swReloadPending = false;
      window.location.reload();
    }
  },
});

let cardLoading = false;
async function openHairiCard(options) {
  if (cardLoading || document.querySelector('.hc-dialog')) return;
  cardLoading = true;
  const wait = window.hairiWait('正在生成卡片');
  try {
    const { openCard } = await import('./hairi_card.js');
    openCard(options, wait);
  } catch {
    wait.fail();
  } finally {
    cardLoading = false;
  }
}

function shellSnapshot() {
  const snapshot = profileView.snapshot();
  return { profile:snapshot.profile, error:snapshot.error,
    pending:checkingSession || (isAuthed() && !snapshot.loaded && !snapshot.error) };
}

function bindFromShell() {
  switchAppView('profile');
  if (isAuthed()) profileView.openBinding();
  else {
    $('gate').addEventListener('close', () => {
      if (isAuthed() && currentAppView === 'profile') profileView.openBinding();
    }, { once:true });
    openAuthGate('输入内测通行码后即可绑定好友 ID。');
  }
}

const homeView = createHomeView($('homeRoot'), {
  onCard: openHairiCard,
  getMistakeCount: () => mistakes.length,
  getSnapshot: shellSnapshot,
  onBind: bindFromShell,
  getLatestReplay: () => {
    const list = storageEnabled && serverRows.length ? serverRows : rows;
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  },
  onNavigate(view, trainerMode = 'efficiency') {
    switchAppView(view, trainerMode);
  },
  openSubpage,
  onOpenLatestReplay(row) {
    switchAppView('review');
    if (storageEnabled && serverRows.includes(row) && row.replay_id) openServerReplay(row.replay_id);
    else { note(); render(row, null, null, null, 'coach'); }
  },
});

function getExistingReplayId(uuid, seat) {
  if (typeof uuid !== 'string' || !uuid.trim()) return null;
  if (!Number.isInteger(seat) || seat < 0 || seat >= 4) return null;
  const matchId = uuid.trim().toLowerCase().split('_')[0];
  const targetId = `${matchId}_p${seat}`;
  if (serverRows.some(r => (r?.replay_id || r?.id) === targetId)) return targetId;
  if (rows.some(r => (r?.replay_id || r?.id) === targetId)) return targetId;
  return null;
}

const profileView = createProfileView($('profileRoot'), {
  onSnapshot: () => { refreshDrawer(); if (currentAppView === 'home') homeView.refresh(); },
  onCard: (profile, scope) => openHairiCard({profile, scope}),
  hasReplay: () => Boolean(rows.length || serverRows.length || activeRow?.summary || extractPaipuUrl($('url').value)),
  apiJson,
  isAuthed,
  openAuthGate: () => openAuthGate(),
  openReplay(replayId) {
    switchAppView('review');
    openServerReplay(replayId, null, 'coach');
  },
  getExistingReplayId,
  onStartReview({ uuid, seat } = {}) {
    if (controller) return;
    const existingId = getExistingReplayId(uuid, seat);
    if (existingId) {
      switchAppView('review');
      openServerReplay(existingId, null, 'coach');
      return;
    }
    const paipuUrl = extractPaipuUrl(String(uuid || ''));
    if (!paipuUrl) return;
    $('url').value = paipuUrl;
    $('actor').value = Number.isInteger(seat) && seat >= 0 && seat < 4 ? String(seat) : '-1';
    switchAppView('review');
    const form = $('analysis');
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  },
});

const heqieView = createHeqieView($('heqieRoot'), {
  getMistakes: () => mistakes,
  isStorageEnabled: () => storageEnabled,
  getCachedExplanation(replayId, turnKey) {
    return explanationCache.get(expKey(replayId, turnKey)) || null;
  },
  async recordPractice(mistake, correct) {
    let updated = null;
    if (storageEnabled) {
      try {
        updated = await apiJson(`/api/mistakes/${encodeURIComponent(mistake.mistake_id)}/practice`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({ correct: Boolean(correct) }),
        });
        mistakes = mistakes.map(m => (m.mistake_id === updated.mistake_id ? updated : m));
      } catch (err) {
        // Fallback to localStorage only when storage is unavailable (e.g. 503).
        if (String(err?.message || '').includes('未启用')) {
          updated = updateLocalPractice(mistake.mistake_id, correct);
        } else {
          throw err;
        }
      }
    } else {
      updated = updateLocalPractice(mistake.mistake_id, correct);
    }
    renderMistakes();
    return updated;
  },
  async explainTurn(args) {
    return callExplainTurn(args);
  },
  async deleteMistake(m) {
    if (storageEnabled) {
      await apiJson(`/api/mistakes/${encodeURIComponent(m.mistake_id)}`, { method: 'DELETE' });
      mistakes = mistakes.filter(x => x.mistake_id !== m.mistake_id);
    } else {
      mistakes = mistakes.filter(x => x.mistake_id !== m.mistake_id);
      saveLocalMistakes(mistakes);
    }
    renderMistakes();
    turnView.refresh();
  },
});

const turnView = createTurnView($('turnRoot'), {
  getCachedExplanation(replayId, turnKey) {
    return explanationCache.get(expKey(replayId, turnKey)) || null;
  },
  isMistakeSaved(replayId, turnKey) {
    const targetId = storageEnabled ? `${replayId}__${turnKey}` : localMistakeId(replayId, turnKey);
    return mistakes.some(m => m.mistake_id === targetId);
  },
  async explainTurn({ replayId, turn, force }) {
    return callExplainTurn({
      replayId,
      kyokuIndex: turn.kyoku_index,
      entryIndex: turn.entry_index,
      turnKey: turn.turn_key,
      turnContext: turn.turn_context,
      force,
    });
  },
  async toggleMistake({ replayId, turn, saved, explanation }) {
    if (storageEnabled && replayId) {
      const id = `${replayId}__${turn.turn_key}`;
      if (saved) {
        await apiJson(`/api/mistakes/${encodeURIComponent(id)}`, { method: 'DELETE' });
        mistakes = mistakes.filter(m => m.mistake_id !== id);
      } else {
        const created = await apiJson('/api/mistakes', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            replay_id: replayId,
            kyoku_index: turn.kyoku_index,
            entry_index: turn.entry_index,
            explanation: explanation || '',
            turn_context: turn.turn_context,
          }),
        });
        mistakes = [created, ...mistakes.filter(m => m.mistake_id !== created.mistake_id)];
      }
      renderMistakes();
      return;
    }
    // Stateless fallback: store mistakes in browser localStorage with explicit notice.
    const id = localMistakeId(replayId, turn.turn_key);
    if (saved) {
      mistakes = mistakes.filter(m => m.mistake_id !== id);
    } else {
      const rec = {
        mistake_id: id,
        replay_id: replayId || null,
        turn_key: turn.turn_key,
        ...turn.turn_context,
        explanation: explanation || '',
        created_at: new Date().toISOString(),
      };
      mistakes = [rec, ...mistakes.filter(m => m.mistake_id !== id)];
    }
    saveLocalMistakes(mistakes);
    renderMistakes();
  },
});

async function loadServerData() {
  try {
    const [replaysRes, mistakesRes] = await Promise.all([
      apiJson('/api/replays?limit=30'),
      apiJson('/api/mistakes?limit=50'),
    ]);
    storageEnabled = Boolean(replaysRes.storage_enabled);
    if (storageEnabled) {
      serverRows = Array.isArray(replaysRes.items) ? replaysRes.items : [];
      $('storageNote').textContent = '已同步至云端持久化存储，刷新可恢复逐巡视图';
      $('clear').hidden = true;
    } else {
      serverRows = [];
      $('storageNote').textContent = '仅保存在此浏览器，最多 30 条';
    }
    if (mistakesRes.storage_enabled) {
      mistakes = Array.isArray(mistakesRes.items) ? mistakesRes.items : [];
      $('mistakeNote').textContent = '已同步至错题本（点击可直达对应巡目）';
    } else {
      mistakes = localMistakes();
      $('mistakeNote').textContent = '服务端存储未启用，错题暂存于此浏览器';
    }
  } catch {
    storageEnabled = false;
    mistakes = localMistakes();
    $('mistakeNote').textContent = '暂时无法同步服务端，错题暂存于此浏览器';
  }
  historyList();
  renderMistakes();
  if (!$('trainerView').hidden) heqieView.refreshMistakes();
  if (currentAppView === 'profile' || (currentAppView === 'home' && !profileView.snapshot().loaded)) {
    await profileView.load();
  }
}

async function verify(value, { silent = false, fromInvite = false } = {}) {
  try {
    const res = await fetch('/api/verify', {headers:{'X-Access-Code':value},cache:'no-store'});
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const msg = data.detail || (value ? '通行码无效或已停用，请重新输入。' : '');
      clearUserSessionState({
        clearStoredCode: true,
        openGate: !silent || fromInvite,
        authMessage: msg,
      });
      return false;
    }
    if (!res.ok) throw Error();
    const prevUid = authUser?.uid || null;
    if (prevUid && data.uid && prevUid !== data.uid) {
      clearUserSessionState({ clearStoredCode: false, openGate: false });
    }
    code = value;
    authUser = {
      uid: data.uid || 'owner',
      nickname: data.is_owner ? '' : (typeof data.nickname === 'string' ? data.nickname : ''),
      is_owner: Boolean(data.is_owner),
      quota: data.quota || null,
    };
    if (value && !writeCode(value)) note('无法保存通行码，仅本次访问有效。');
    updateAuthUi();
    if ($('gate').open) $('gate').close();
    await loadServerData();
    return true;
  } catch {
    if ($('gate').open) $('authError').textContent = '校验失败，请检查网络及通行码格式。';
    else if (!silent) note('暂时无法连接服务器，仍可查看本地历史报告。');
    return false;
  }
}

$('login').onsubmit = e => { e.preventDefault(); verify($('code').value.trim(), { silent: false }); };
$('authBtn').onclick = () => openAuthGate();
$('quotaPill').onclick = () => openAccountDialog();
$('accountClose').onclick = () => closeAccountDialog();
$('accountSwitch').onclick = () => { closeAccountDialog(); openAuthGate(); };
$('accountLogout').onclick = () => {
  closeAccountDialog();
  clearUserSessionState({ clearStoredCode: true, openGate: false });
};
$('nicknameForm').onsubmit = e => { e.preventDefault(); saveNickname($('nicknameInput').value); };
$('adminBtn').onclick = () => {
  closeAccountDialog();
  if (isAuthed() && authUser?.is_owner) adminView.open();
};
$('reviewGateBtn').onclick = () => openAuthGate();
$('gateClose').onclick = () => $('gate').close();
$('gateCancel').onclick = () => $('gate').close();
$('logout').onclick = () => {
  clearUserSessionState({ clearStoredCode: true, openGate: false });
  if ($('gate').open) $('gate').close();
};
$('clipFill').onclick = () => {
  if (pendingClipUrl) {
    $('url').value = pendingClipUrl;
    note();
    $('submit').focus();
  }
  hideClipBanner();
};
$('clipDismiss').onclick = () => {
  if (pendingClipUrl) dismissedClipUrl = pendingClipUrl;
  hideClipBanner();
};
window.addEventListener('focus', () => {
  if (currentAppView === 'review') checkClipboardForPaipu();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && currentAppView === 'review') {
    checkClipboardForPaipu();
  }
});

function update(next) {
  const stored = save(next);
  rows = stored || next.slice(0,30);
  if (!stored) $('storageNote').textContent = '浏览器存储不可用，更改仅在本页生效。';
  historyList();
}

async function openServerReplay(replayId, initialTurnKey = null, defaultTab = null) {
  if (controller) return;
  note();
  try {
    const detail = await apiJson(
      `/api/replays/${encodeURIComponent(replayId)}?include_review=true&include_paipu=true`
    );
    const row = {
      id: detail.replay_id,
      replay_id: detail.replay_id,
      timestamp: Date.parse(detail.created_at) || Date.now(),
      paipu_url: detail.paipu_url,
      actor: detail.actor,
      game_mode: detail.game_mode || detail.summary?.game_mode || '4p_south',
      summary: detail.summary,
      coach_markdown: detail.coach_markdown || '',
    };
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
    latest = null;
    if (detail.review) {
      blobUrl = URL.createObjectURL(new Blob([JSON.stringify(detail.review)], {type:'application/json'}));
      latest = row.id;
    }
    render(row, detail.review || null, detail.paipu || null, initialTurnKey, defaultTab);
  } catch (err) {
    note(err.message || '加载历史复盘失败，请稍后重试。');
  }
}

function historyList() {
  const list = $('list');
  list.replaceChildren();
  const displayRows = storageEnabled ? serverRows : rows;
  $('clear').hidden = storageEnabled || !displayRows.length;
  if (!displayRows.length) {
    const p = document.createElement('p');
    p.textContent = '完成首次分析后，报告会出现在这里。';
    list.append(p);
    return;
  }
  for (const row of displayRows) {
    const item = document.createElement('div');
    item.className = 'row';
    const open = document.createElement('button');
    open.className = 'record';
    const star = row.starred ? '★ ' : '';
    open.textContent = `${star}${modeText(row)} · 第${row.summary.rank}位 · ${row.summary.score} 点`;
    const time = document.createElement('small');
    const ts = storageEnabled ? (Date.parse(row.created_at) || Date.now()) : row.timestamp;
    time.textContent = date(ts) + ' · ' + ('东南西北'[row.actor] || '') + '家';
    open.append(time);
    open.onclick = () => {
      if (controller) return;
      if (storageEnabled && serverRows.includes(row) && row.replay_id) openServerReplay(row.replay_id);
      else { note(); render(row, null, null, null, 'coach'); }
    };
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.setAttribute('aria-label','删除这条历史记录');
    remove.textContent = '×';
    remove.onclick = async () => {
      if (storageEnabled && row.replay_id) {
        try {
          await apiJson(`/api/replays/${encodeURIComponent(row.replay_id)}`, { method: 'DELETE' });
          serverRows = serverRows.filter(x => x.replay_id !== row.replay_id);
          mistakes = mistakes.filter(m => m.replay_id !== row.replay_id);
          historyList();
          renderMistakes();
        } catch (err) {
          note(err.message || '删除失败，请稍后重试。');
        }
        return;
      }
      update(rows.filter(x => x.id !== row.id));
    };
    item.append(open, remove);
    list.append(item);
  }
  if (currentAppView === 'home') homeView.refresh();
}

function renderMistakes() {
  const list = $('mistakeList');
  list.replaceChildren();
  const badge = $('mistakeBadge');
  badge.textContent = String(mistakes.length);
  badge.hidden = !mistakes.length;
  if (!mistakes.length) {
    const p = document.createElement('p');
    p.textContent = '在「逐巡对比」中点击「加入错题本」，可沉淀典型实战题。';
    list.append(p);
    return;
  }
  for (const m of mistakes) {
    const item = document.createElement('div');
    item.className = 'row mistake-row';
    const open = document.createElement('button');
    open.className = 'record';
    const gLabel = GRADE_META[m.grade]?.label || '恶手';
    const dqText = typeof m.delta_q === 'number' ? `ΔQ ${m.delta_q.toFixed(3)}` : '';
    open.textContent = `${m.round_label || ''} 第${m.junme ?? '?'}巡 · ${gLabel}${dqText ? ' · ' + dqText : ''}`;
    const sub = document.createElement('small');
    const pc = Number(m.practice_count || 0);
    const cc = Number(m.correct_count || 0);
    const pText = pc > 0 ? ` · 练${pc}对${cc}` : '';
    sub.textContent = `实际 ${formatAction(m.actual)} → 推荐 ${formatAction(m.expected)}${pText}`;
    open.append(sub);
    open.onclick = () => {
      if (controller) return;
      if (storageEnabled && m.replay_id) {
        openServerReplay(m.replay_id, m.turn_key, 'turns');
      } else if (activeRow && activeRow.replay_id === m.replay_id && turnView.hasData()) {
        turnView.load(activeRow._review, activeRow._paipu, activeRow, m.turn_key);
        show('report');
        switchTab('turns');
      } else {
        switchAppView('trainer', 'mistakes', m.mistake_id);
      }
    };
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.setAttribute('aria-label', '移出错题');
    remove.textContent = '×';
    remove.onclick = async () => {
      if (storageEnabled) {
        try {
          await apiJson(`/api/mistakes/${encodeURIComponent(m.mistake_id)}`, { method: 'DELETE' });
          mistakes = mistakes.filter(x => x.mistake_id !== m.mistake_id);
        } catch (err) {
          note(err.message || '移除错题失败。');
          return;
        }
      } else {
        mistakes = mistakes.filter(x => x.mistake_id !== m.mistake_id);
        saveLocalMistakes(mistakes);
      }
      renderMistakes();
      turnView.refresh();
    };
    item.append(open, remove);
    list.append(item);
  }
  if (currentAppView === 'home') homeView.refresh();
}

$('clear').onclick = () => { if (confirm('清空此浏览器的全部历史复盘？')) update([]); };
$('back').onclick = () => { show('intro'); window.scrollTo(0,0); };
$('reviewCard').onclick = () => openHairiCard({row:activeRow});

function render(row, reviewData = null, paipuData = null, initialTurnKey = null, defaultTab = null) {
  activeRow = { ...row, _review: reviewData, _paipu: paipuData };
  const s = row.summary;
  const isMikiri = (s?.engine === 'mikiri') || (reviewData?.engine === 'mikiri') || (modeText(row) !== '四南');
  $('date').textContent = date(row.timestamp) + ' · ' + modeText(row) + ' · 起始' + '东南西北'[row.actor] + '家';
  $('stats').replaceChildren();
  for (const [label,value] of [
    ['最终顺位','第 ' + s.rank + ' 位'],['最终点数',Number(s.score).toLocaleString()],
    [isMikiri ? 'Mikiri 评分' : 'Mortal 评分',(100*s.rating).toFixed(1)],['打法一致率',fmt(s.match_rate)],
    ['恶手数',s.mistake_count],['恶手率',fmt(s.mistake_rate)]]) {
    const card = document.createElement('div'), number = document.createElement('strong');
    number.textContent = value;
    card.append(number,label);
    $('stats').append(card);
  }
  $('explain').textContent = isMikiri
    ? modeText(row) + '使用 Mikiri v2613（策略 ' + (reviewData?.review?.model_tag || 'C') +
      '）估值损失口径，与四南 Mortal 评分独立。一致率为 ' + s.total_matches + ' / ' +
      s.total_reviewed + '。恶手指有损失且损失占候选估值范围的比例达到 ' +
      fmt(s.threshold) + ' 的分歧。教练按估值损失选取最多 6 项。'
    : '评分采用 Mortal 综合评分。一致率为 ' + s.total_matches + ' / ' +
      s.total_reviewed + '。恶手指有损失且损失占候选 Q 值范围的比例达到 ' +
      fmt(s.threshold) + ' 的分歧。教练按原始 Q 值损失选取最多 6 项。';
  $('markdown').innerHTML = DOMPurify.sanitize(marked.parse(row.coach_markdown || ''), {
    ALLOWED_TAGS:['p','h1','h2','h3','h4','strong','em','ol','ul','li','br','hr','blockquote',
      'table','thead','tbody','tr','td','th','code','pre','del'], ALLOWED_ATTR:[]
  });
  $('gui').hidden = isMikiri;
  $('gui').disabled = isMikiri || !blobUrl || latest !== row.id;
  $('availability').textContent = isMikiri
    ? modeText(row) + '采用 Mikiri 引擎，请使用「逐巡对比」查看逐手分析（旧版可视化仅支持四南）。'
    : $('gui').disabled
      ? '原始牌谱未保存，请重新分析后查看。'
      : storageEnabled
        ? '已持久化保存，刷新页面后仍可打开逐巡对比与原始可视化牌谱。'
        : '原始牌谱仅在当前页面保留，重新分析或刷新后失效。';
  const info = turnView.load(reviewData, paipuData, row, initialTurnKey);
  $('tabTurns').textContent = info.mistakeCount > 0 ? `逐巡对比 (${info.mistakeCount}恶手)` : '逐巡对比';
  const effectiveTab = defaultTab || (isMikiri && reviewData ? 'turns' : 'coach');
  switchTab(effectiveTab);
  show('report');
}

$('gui').onclick = () => window.open('/ui/?data=' + encodeURIComponent(blobUrl),'_blank','noopener');
$('cancel').onclick = () => controller?.abort();

async function* frames(body) {
  let buffer = '';
  const stream = body.pipeThrough(new TextDecoderStream());
  for await (const text of stream) {
    buffer = (buffer + text).replaceAll('\r\n','\n');
    let sep;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0,sep).split('\n');
      buffer = buffer.slice(sep+2);
      const type = block.find(line => line.startsWith('event:'));
      if (!type) continue;
      const data = block.filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
      yield [type.slice(6).trim(), JSON.parse(data)];
    }
  }
}

$('analysis').onsubmit = async e => {
  e.preventDefault();
  if (controller) return;
  if (!isAuthed()) {
    openAuthGate('请先输入专属内测通行码后再开始复盘。');
    return;
  }
  const raw = $('url').value.trim();
  const url = raw.match(/https?:\/\/[^\s?#]+\?[^\s#]*?paipu=[a-z0-9_-]+/i)?.[0] || raw;
  controller = new AbortController();
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  blobUrl = latest = null;
  note();
  $('submit').disabled = true;
  $('stage').textContent = '正在连接…';
  const steps = [...$('progress').querySelectorAll('li')];
  steps.forEach(li => li.className = '');
  const start = Date.now();
  const tick = () => $('elapsed').textContent = '已用时 ' + Math.floor((Date.now()-start)/1000) + ' 秒';
  tick();
  const timer = setInterval(tick,1000);
  show('progress');
  const parts = [];
  try {
    const res = await fetch('/api/analyze', {method:'POST', signal:controller.signal,
      headers:{'X-Access-Code':code,'Content-Type':'application/json'},
      body:JSON.stringify({url,actor:Number($('actor').value)})});
    if (res.status === 401) { unlock(); show('intro'); return; }
    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      if (data.quota) applyQuotaUpdate(data.quota);
      show('intro');
      note(data.detail || '今日额度已用完，将于次日 00:00（北京时间）重置。');
      return;
    }
    if (!res.ok || !res.body) throw Error();
    for await (const [type,data] of frames(res.body)) {
      if (type === 'progress') {
        $('stage').textContent = data.message;
        steps.forEach((li,i) => li.className = i+1 === data.step ? 'active' : i+1 < data.step ? 'complete' : '');
      } else if (type === 'review') parts.push(data.chunk);
      else if (type === 'error') {
        if (isAuthed() && !authUser.is_owner) {
          fetch('/api/verify', {headers:{'X-Access-Code':code},cache:'no-store'})
            .then(r => r.ok ? r.json() : null)
            .then(v => { if (v?.quota) applyQuotaUpdate(v.quota); })
            .catch(() => {});
        }
        if (data.summary) render({summary:data.summary, actor:data.actor ?? 0,
          timestamp:Date.now(), coach_markdown:data.message});
        else { show('intro'); note(data.message); $('url').focus(); }
        return;
      } else if (type === 'done') {
        if (data.quota) applyQuotaUpdate(data.quota);
        const row = {id:data.replay_id || data.task_id,replay_id:data.replay_id,timestamp:Date.now(),paipu_url:data.paipu_url,
          actor:data.actor,game_mode:data.game_mode || data.summary?.game_mode || '4p_south',
          summary:data.summary,coach_markdown:data.coach_markdown};
        let reviewObj = null;
        if (parts.length) {
          const rawJson = parts.join('');
          blobUrl = URL.createObjectURL(new Blob([rawJson],{type:'application/json'}));
          latest = row.id;
          try { reviewObj = JSON.parse(rawJson); } catch {}
        }
        if (storageEnabled) {
          await loadServerData();
        } else {
          update([row, ...rows.filter(x => x.paipu_url !== row.paipu_url || x.actor !== row.actor)]);
        }
        render(row, reviewObj, null, null, null);
        return;
      }
    }
    throw Error();
  } catch (err) {
    show('intro');
    note(err.name === 'AbortError' ? '分析已取消。' : '分析中断，请检查网络后重试。');
    $('url').focus();
  } finally {
    clearInterval(timer);
    controller = null;
    updateAuthUi();
  }
};

const refreshDrawer = initShell(openSubpage, shellSnapshot, () => {
  const snapshot = profileView.snapshot();
  if (isAuthed() && !snapshot.loaded && !snapshot.loading) profileView.load();
}, () => {
  const {profile, pending, error} = shellSnapshot();
  if (profile || pending || error) switchAppView('profile');
  else bindFromShell();
});
initAbout($('aboutView'), leaveSubpage);
hydrateIcons();
historyList();
renderMistakes();
updateAuthUi();
const inviteToken = consumeInviteParam();
const sharedImported = consumeShareTarget();
switchAppView(sharedImported ? 'review' : readSavedTab(), 'efficiency', null, true);
window.hairiStartup.stop();
const sessionWait = window.hairiWait('正在连接服务');
verify(inviteToken || code || '', { silent: !inviteToken, fromInvite: Boolean(inviteToken) })
  .finally(() => {
    sessionWait.stop();
    checkingSession = false;
    refreshDrawer(true);
    if (currentAppView === 'home') homeView.refresh();
  });
