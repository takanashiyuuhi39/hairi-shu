import { icon } from './icons.js';
import { renderRankStackBar, renderRadarChart, renderAreaSparkline } from './charts.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function fmtPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}

function fmtNum(v, digits = 2) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

function fmtTime(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false, dateStyle: 'short', timeStyle: 'short' });
}

function btnWithIcon(className, iconName, text) {
  const btn = el('button', className);
  btn.type = 'button';
  if (iconName) btn.append(icon(iconName, 'ic ic-sm'));
  if (text) btn.append(el('span', '', text));
  return btn;
}

function formatCooldownDuration(sec) {
  const s = typeof sec === 'number' && Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  if (s <= 0) return '无';
  if (s < 60) return `${s} 秒`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} 小时 ${remMins} 分钟` : `${hours} 小时`;
}

function formatWaitClock(sec, retryAtIso) {
  let remain = typeof sec === 'number' && Number.isFinite(sec) ? Math.max(0, Math.ceil(sec)) : 0;
  let targetTs = retryAtIso ? Date.parse(retryAtIso) : NaN;
  if (!remain && Number.isFinite(targetTs)) {
    remain = Math.max(0, Math.ceil((targetTs - Date.now()) / 1000));
  }
  if (!Number.isFinite(targetTs) && remain > 0) {
    targetTs = Date.now() + remain * 1000;
  }
  if (remain <= 0) return '';
  let phrase = '';
  if (remain < 60) phrase = `约 ${remain} 秒后`;
  else {
    const mins = Math.ceil(remain / 60);
    if (mins < 60) phrase = `约 ${mins} 分钟后`;
    else {
      const hours = Math.floor(mins / 60);
      const remMins = mins % 60;
      phrase = remMins > 0 ? `约 ${hours} 小时 ${remMins} 分钟后` : `约 ${hours} 小时后`;
    }
  }
  if (Number.isFinite(targetTs)) {
    const clock = new Date(targetTs).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
    return `${phrase}（${clock}）`;
  }
  return phrase;
}

const SCOPE_ORDER = ['rank_all', 'room_1', 'room_2', 'room_3', 'room_4', 'room_5', 'friend'];

export function createProfileView(root, deps) {
  let loaded = false, requestId = 0;
  let state = {
    pool: 'pl4',
    scopeKey: 'rank_all',
    showAllRanks: false,
    bindTab: 'friend',
    loading: false,
    busy: false,
    error: '',
    notice: '',
    storageEnabled: true,
    profile: null,
    mortalTrend: null,
    cooldownSec: 3600,
    friendCooldownSec: 3600,
    rebindCooldownSec: 600,
    amaeCooldownSec: 3600,
    cooldownRemainingSec: 0,
    rebindRemainingSec: 0,
    rebindRetryAt: null,
    retryAfterSec: 0,
    retryAt: null,
    candidates: [],
    friendIdValue: '',
    queryValue: '',
  };

  let sheetDialog = null;

  function poolQuery() {
    return `?pool=${encodeURIComponent(state.pool)}`;
  }

  function resolveActiveScope(profile) {
    const scopes = profile?.scopes;
    if (!scopes || typeof scopes !== 'object') {
      return { key: 'default', label: '战绩总览', stats: profile?.stats || null, available: [] };
    }
    const available = SCOPE_ORDER.filter(k => scopes[k] && typeof scopes[k] === 'object')
      .map(k => ({ key: k, label: scopes[k].label || k, stats: scopes[k] }));
    if (!available.length) {
      return { key: 'default', label: '战绩总览', stats: profile?.stats || null, available: [] };
    }
    const chosen = available.find(x => x.key === state.scopeKey) || available[0];
    state.scopeKey = chosen.key;
    return { ...chosen, available };
  }

  function switchPool(nextPool) {
    if (nextPool === state.pool || state.busy) return;
    loaded = false;
    state.loading = false;
    state.pool = nextPool;
    state.scopeKey = 'rank_all';
    state.showAllRanks = false;
    state.error = '';
    state.notice = '';
    state.candidates = [];
    state.profile = null;
    state.mortalTrend = null;
    state.cooldownRemainingSec = 0;
    state.retryAfterSec = 0;
    state.retryAt = null;
    load();
  }

  function parseAmaeInput(raw) {
    const val = String(raw || '').trim();
    if (!val) return null;
    if (/^\d{1,16}$/.test(val)) {
      const id = Number(val);
      if (Number.isSafeInteger(id) && id > 0) return { account_id: id };
    }
    return { nickname: val };
  }

  function applyServerPayload(data) {
    state.storageEnabled = Boolean(data.storage_enabled);
    if (Object.hasOwn(data, 'profile')) {
      state.profile = data.profile || null;
      if (!state.loading) deps.onSnapshot?.();
    }
    if (Object.hasOwn(data, 'mortal_trend')) state.mortalTrend = data.mortal_trend || null;
    if (typeof data.cooldown_sec === 'number') state.cooldownSec = data.cooldown_sec;
    if (typeof data.friend_cooldown_sec === 'number') state.friendCooldownSec = data.friend_cooldown_sec;
    if (typeof data.rebind_cooldown_sec === 'number') state.rebindCooldownSec = data.rebind_cooldown_sec;
    if (typeof data.amae_cooldown_sec === 'number') state.amaeCooldownSec = data.amae_cooldown_sec;
    if (typeof data.cooldown_remaining_sec === 'number') {
      state.cooldownRemainingSec = data.cooldown_remaining_sec;
    }
    if (typeof data.rebind_remaining_sec === 'number') {
      state.rebindRemainingSec = data.rebind_remaining_sec;
    }
    state.rebindRetryAt = data.rebind_retry_at || null;
    state.retryAfterSec = typeof data.retry_after_sec === 'number' ? data.retry_after_sec : 0;
    state.retryAt = data.retry_at || data.profile?.retry_after_at || null;
  }

  function closeSheet() {
    if (sheetDialog?.open) sheetDialog.close();
  }

  function openSheet(defaultTab = null) {
    if (defaultTab) state.bindTab = defaultTab;
    else if (state.profile?.source === 'amae') state.bindTab = 'amae';
    else state.bindTab = 'friend';
    state.error = '';
    state.candidates = [];
    renderSheetContent();
    if (sheetDialog && !sheetDialog.open) sheetDialog.showModal();
  }

  function reset() {
    ++requestId;
    loaded = false;
    state.loading = false;
    state.busy = false;
    state.error = '';
    state.notice = '';
    state.profile = null;
    state.mortalTrend = null;
    state.candidates = [];
    state.cooldownRemainingSec = 0;
    state.rebindRemainingSec = 0;
    state.rebindRetryAt = null;
    state.retryAfterSec = 0;
    state.retryAt = null;
    closeSheet();
    render();
  }

  async function load() {
    if (deps.isAuthed && !deps.isAuthed()) {
      state.loading = false;
      render();
      return;
    }
    if (state.loading) return;
    const id = ++requestId;
    state.loading = true;
    state.error = '';
    render();
    try {
      const data = await deps.apiJson(`/api/profile${poolQuery()}`);
      if (id !== requestId) return;
      loaded = true;
      applyServerPayload(data);
    } catch (err) {
      if (id !== requestId) return;
      state.error = err?.message || '加载战绩失败，请稍后重试。';
    } finally {
      if (id === requestId) {
        state.loading = false;
        render();
        if (sheetDialog?.open && !state.busy) renderSheetContent();
        deps.onSnapshot?.();
      }
    }
  }

  function askConfirm({ title, message, confirmText = '确认', danger = false }) {
    return new Promise(resolve => {
      const dlg = el('dialog', 'confirm-dialog');
      const inner = el('div', 'confirm-inner');
      inner.append(el('h3', '', title), el('p', 'confirm-msg', message));
      const actions = el('div', 'confirm-actions');
      const cancelBtn = el('button', 'secondary confirm-btn', '取消');
      cancelBtn.type = 'button';
      const okBtn = el('button', danger ? 'primary confirm-btn btn-danger' : 'primary confirm-btn', confirmText);
      okBtn.type = 'button';
      actions.append(cancelBtn, okBtn);
      inner.append(actions);
      dlg.append(inner);

      let settled = false;
      const done = answer => {
        if (settled) return;
        settled = true;
        if (dlg.open) dlg.close();
        dlg.remove();
        resolve(answer);
      };
      cancelBtn.addEventListener('click', () => done(false));
      okBtn.addEventListener('click', () => done(true));
      dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });
      dlg.addEventListener('click', e => { if (e.target === dlg) done(false); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  async function requestBind(payload) {
    if (state.busy) return;
    if (state.profile) {
      const sameCd = formatCooldownDuration(state.friendCooldownSec);
      const rebindCd = formatCooldownDuration(state.rebindCooldownSec);
      const curName = state.profile.nickname || state.profile.friend_id || state.profile.account_id || '当前账号';
      const ok = await askConfirm({
        title: '确认切换 / 重新绑定？',
        message: `当前已绑定「${curName}」。继续后将尝试切换绑定（同号 ${sameCd}冷却保护，切换不同好友 ID 需间隔 ${rebindCd}；冷却期内不会重复请求上游）。`,
        confirmText: '确认绑定',
      });
      if (!ok) return;
    }
    await bind(payload);
  }

  async function bind(payload) {
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    state.notice = '';
    state.candidates = [];
    renderSheetContent();
    try {
      const data = await deps.apiJson(`/api/profile/bind${poolQuery()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, pool: state.pool }),
      });
      if (data.status === 'ambiguous') {
        state.candidates = Array.isArray(data.candidates) ? data.candidates : [];
        state.notice = data.message || '找到多个同名或相近玩家，请选择对应账号。';
        renderSheetContent();
      } else {
        applyServerPayload(data);
        state.candidates = [];
        state.friendIdValue = '';
        state.queryValue = '';
        state.scopeKey = 'rank_all';
        state.notice = data.message
          || (data.warning ? '' : (payload.friend_id ? '已同步国服全段位战绩（含铜/银/金/玉/王座）。' : '已绑定账号并同步牌谱屋快照。'));
        closeSheet();
        render();
      }
    } catch (err) {
      if (err?.data) applyServerPayload({
        friend_cooldown_sec: err.data.friend_cooldown_sec,
        rebind_cooldown_sec: err.data.rebind_cooldown_sec,
        amae_cooldown_sec: err.data.amae_cooldown_sec,
        rebind_remaining_sec: err.data.rebind_remaining_sec,
        rebind_retry_at: err.data.rebind_retry_at,
        retry_after_sec: err.data.retry_after_sec,
        retry_at: err.data.retry_at,
      });
      const baseMsg = err?.message || '绑定失败，请稍后重试。';
      const waitTxt = (err?.data?.retry_after_sec || err?.data?.retry_at)
        ? formatWaitClock(err.data.retry_after_sec, err.data.retry_at)
        : '';
      state.error = waitTxt && !baseMsg.includes('（') ? `${baseMsg}（预计 ${waitTxt}可重试）` : baseMsg;
      renderSheetContent();
    } finally {
      state.busy = false;
      render();
      if (sheetDialog?.open) renderSheetContent();
    }
  }

  async function refresh() {
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const data = await deps.apiJson(`/api/profile/refresh${poolQuery()}`, { method: 'POST' });
      applyServerPayload(data);
      if (data.refreshed) {
        state.notice = '已刷新最新战绩快照。';
      } else if (data.message) {
        state.notice = data.message;
      }
    } catch (err) {
      state.error = err?.message || '刷新失败，请稍后重试。';
    } finally {
      state.busy = false;
      render();
    }
  }

  async function unbind() {
    if (state.busy) return;
    const sameCd = formatCooldownDuration(state.friendCooldownSec);
    const rebindCd = formatCooldownDuration(state.rebindCooldownSec);
    const ok = await askConfirm({
      title: '确认解除账号绑定？',
      message: `解绑不会删除已保存的复盘报告，也不会重置冷却计时（同号 ${sameCd}冷却，切换其他好友 ID 需间隔 ${rebindCd}）。`,
      confirmText: '确认解绑',
      danger: true,
    });
    if (!ok) return;
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      await deps.apiJson(`/api/profile${poolQuery()}`, { method: 'DELETE' });
      state.profile = null;
      state.candidates = [];
      state.cooldownRemainingSec = 0;
      state.notice = '已解除绑定（冷却计时仍受服务端保护）。';
      const data = await deps.apiJson(`/api/profile${poolQuery()}`);
      applyServerPayload(data);
    } catch (err) {
      state.error = err?.message || '解除绑定失败，请稍后重试。';
    } finally {
      state.busy = false;
      render();
    }
  }

  function ensureSheetDialog() {
    if (sheetDialog && document.body.contains(sheetDialog)) return sheetDialog;
    sheetDialog = el('dialog', 'sheet-dialog');
    sheetDialog.setAttribute('aria-label', '绑定雀魂账号');
    sheetDialog.addEventListener('click', e => {
      if (e.target === sheetDialog) closeSheet();
    });
    document.body.append(sheetDialog);
    return sheetDialog;
  }

  function renderSheetContent() {
    const dlg = ensureSheetDialog();
    dlg.replaceChildren();
    const wrap = el('div', 'sheet-inner');
    wrap.append(el('div', 'sheet-handle'));
    const head = el('div', 'row sheet-head');
    head.append(el('h2', '', state.profile ? '切换 / 更新绑定' : '绑定雀魂账号'));
    const closeBtn = btnWithIcon('sheet-close', 'close', '');
    closeBtn.setAttribute('aria-label', '关闭弹窗');
    closeBtn.addEventListener('click', closeSheet);
    head.append(closeBtn);
    wrap.append(head);

    const tabs = el('div', 'seg-tabs sheet-tabs');
    for (const [key, label] of [['friend', '好友 ID（全段位）'], ['amae', '牌谱屋（金之间+）']]) {
      const btn = el('button', `seg-tab${state.bindTab === key ? ' active' : ''}`, label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.bindTab = key;
        state.error = '';
        state.candidates = [];
        renderSheetContent();
      });
      tabs.append(btn);
    }
    wrap.append(tabs);

    if (state.bindTab === 'friend') {
      const sameCd = formatCooldownDuration(state.friendCooldownSec);
      const rebindCd = formatCooldownDuration(state.rebindCooldownSec);
      wrap.append(el('small', 'profile-sub', `输入 8–9 位国服好友 ID，一次同步四麻与三麻（含铜/银/金/玉/王座及友人场）。无需密码，同号 ${sameCd}冷却保护，换绑间隔 ${rebindCd}。`));
      if (state.rebindRemainingSec > 0) {
        const waitTxt = formatWaitClock(state.rebindRemainingSec, state.rebindRetryAt);
        if (waitTxt) wrap.append(el('p', 'profile-notice', `切换至其他好友 ID 需等待 ${waitTxt}；重绑原好友 ID 将直接从缓存恢复。`));
      }
      const form = el('form', 'sheet-form');
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.pattern = '\\d{6,12}';
      input.maxLength = 12;
      input.placeholder = '例如：12345678';
      input.value = state.friendIdValue;
      input.disabled = state.busy || !state.storageEnabled;
      input.setAttribute('aria-label', '国服好友 ID');
      input.addEventListener('input', () => { state.friendIdValue = input.value; });

      const submit = el('button', 'primary bind-submit', state.busy ? '查询中…' : '同步全段位战绩');
      submit.type = 'submit';
      submit.disabled = state.busy || !state.storageEnabled;

      form.append(input, submit);
      form.addEventListener('submit', e => {
        e.preventDefault();
        const val = String(input.value || '').trim();
        if (!/^\d{6,12}$/.test(val)) {
          state.error = '请输入 6 至 12 位纯数字好友 ID。';
          renderSheetContent();
          return;
        }
        requestBind({ friend_id: val });
      });
      wrap.append(form);
    } else {
      const amaeCd = formatCooldownDuration(state.amaeCooldownSec);
      wrap.append(el('small', 'profile-sub', `通过雀魂牌谱屋公开 API 查询（支持日服/国际服，但仅收录金之间及以上对局，同号 ${amaeCd}冷却保护）。`));
      const form = el('form', 'sheet-form');
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 64;
      input.placeholder = '输入雀魂昵称，或数字 account_id';
      input.value = state.queryValue;
      input.disabled = state.busy || !state.storageEnabled;
      input.setAttribute('aria-label', '雀魂昵称或 account_id');
      input.addEventListener('input', () => { state.queryValue = input.value; });

      const submit = el('button', 'primary bind-submit', state.busy ? '查询中…' : '查询并绑定');
      submit.type = 'submit';
      submit.disabled = state.busy || !state.storageEnabled;

      form.append(input, submit);
      form.addEventListener('submit', e => {
        e.preventDefault();
        const parsed = parseAmaeInput(input.value);
        if (!parsed) {
          state.error = '请输入雀魂昵称或数字 account_id。';
          renderSheetContent();
          return;
        }
        requestBind(parsed);
      });
      wrap.append(form);
    }

    if (!state.storageEnabled) {
      wrap.append(el('p', 'profile-warn', '当前未启用服务端持久化存储，账号绑定仅在开启持久化后可用。'));
    }
    if (state.error) {
      const p = el('p', 'profile-error', state.error);
      p.setAttribute('role', 'alert');
      wrap.append(p);
    }
    if (state.candidates.length) {
      const box = el('div', 'candidate-list');
      box.append(el('small', '', '请选择匹配的账号：'));
      for (const c of state.candidates) {
        const btn = el('button', 'candidate-item');
        btn.type = 'button';
        btn.disabled = state.busy;
        const lv = c.level?.label ? `${c.level.label} · ` : '';
        btn.append(el('span', 'cand-name', c.nickname), el('small', '', `${lv}ID ${c.account_id}`));
        btn.addEventListener('click', () => bind({ account_id: c.account_id, nickname: c.nickname }));
        box.append(btn);
      }
      wrap.append(box);
    }
    dlg.append(wrap);
  }

  function renderRankStrip(recentRanks, allowExpand = false) {
    const stripWrap = el('div', 'rank-strip-wrap');
    const shown = allowExpand && !state.showAllRanks ? recentRanks.slice(0, 10) : recentRanks;
    const head = el('div', 'dist-head');
    head.append(el('small', 'section-label', `最近 ${shown.length} 场顺位`));
    if (allowExpand && recentRanks.length > 10) {
      const toggle = el('button', 'text toggle-ranks', state.showAllRanks ? '收起' : `展开全部 ${recentRanks.length} 场`);
      toggle.type = 'button';
      toggle.addEventListener('click', () => {
        state.showAllRanks = !state.showAllRanks;
        render();
      });
      head.append(toggle);
    }
    stripWrap.append(head);
    const strip = el('div', 'rank-strip');
    for (const r of shown) {
      strip.append(el('span', `rank-chip rank-${r} tabular`, String(r)));
    }
    stripWrap.append(strip);
    return stripWrap;
  }

  function formatMatchTime(epochSec) {
    if (typeof epochSec !== 'number' || !Number.isFinite(epochSec) || epochSec <= 0) return '—';
    const ms = epochSec < 1e12 ? epochSec * 1000 : epochSec;
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return '—';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderRecentMatches(matches) {
    const valid = Array.isArray(matches)
      ? matches.filter(m => m && typeof m === 'object' && typeof m.uuid === 'string' && m.uuid.trim())
      : [];
    const wrap = el('div', 'recent-matches-wrap');
    const head = el('div', 'dist-head');
    head.append(el('small', 'section-label', '最近公开牌谱'));
    if (valid.length) head.append(el('small', 'recent-matches-count tabular', `${valid.length} 场`));
    wrap.append(head);

    if (valid.length) {
      const list = el('div', 'recent-matches-list');
      for (const m of valid.slice(0, 10)) {
        const row = el('div', 'recent-match-row');
        const info = el('div', 'recent-match-info');
        const top = el('div', 'recent-match-top');
        const rankNum = Number.isInteger(m.rank) ? m.rank : null;
        if (rankNum) top.append(el('span', `rank-chip rank-${rankNum} tabular recent-rank-chip`, `${rankNum}位`));
        if (m.mode_label) top.append(el('span', 'recent-match-mode', m.mode_label));
        const scText = typeof m.score === 'number' && Number.isFinite(m.score)
          ? m.score.toLocaleString()
          : '—';
        top.append(el('strong', 'recent-match-score tabular', scText));
        info.append(top);
        info.append(el('small', 'recent-match-time tabular', formatMatchTime(m.end_time)));

        const existingId = deps.getExistingReplayId?.(m.uuid, m.seat) || null;
        const btn = el(
          'button',
          existingId ? 'secondary recent-match-btn is-done' : 'primary recent-match-btn',
          existingId ? '已复盘 · 查看' : '一键复盘',
        );
        btn.type = 'button';
        if (existingId) {
          btn.addEventListener('click', () => deps.openReplay?.(existingId));
        } else {
          btn.disabled = Boolean(state.startingUuid === m.uuid);
          btn.addEventListener('click', () => {
            if (state.startingUuid) return;
            state.startingUuid = m.uuid;
            render();
            try {
              deps.onStartReview?.({ uuid: m.uuid, seat: m.seat });
            } finally {
              setTimeout(() => {
                if (state.startingUuid === m.uuid) {
                  state.startingUuid = '';
                  render();
                }
              }, 800);
            }
          });
        }
        row.append(info, btn);
        list.append(row);
      }
      wrap.append(list);
    }

    wrap.append(el('small', 'recent-matches-note', '仅收录金/玉/王座公开牌谱，铜/银及友人场请复制链接到复盘页'));
    return wrap;
  }

  function renderPoolTabs() {
    const tabs = el('div', 'seg-tabs profile-pool-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '战绩模式');
    for (const [key, label] of [['pl4', '四麻'], ['pl3', '三麻']]) {
      const btn = el('button', `seg-tab${state.pool === key ? ' active' : ''}`, label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.pool === key));
      btn.addEventListener('click', () => switchPool(key));
      tabs.append(btn);
    }
    return tabs;
  }

  function renderEmptyBindCard() {
    const card = el('section', 'card profile-card empty-profile-card');
    const head = el('div', 'row profile-head');
    head.append(el('h2', '', '绑定雀魂战绩'), icon('user', 'ic muted-ic'));
    card.append(head);
    card.append(el('p', 'profile-empty', '输入 8–9 位国服好友 ID，即可查看铜/银/金/玉/王座全段位与友人场战绩；亦支持切换牌谱屋查询金之间及以上数据。'));
    const actions = el('div', 'profile-actions');
    const primaryBtn = btnWithIcon('primary bind-cta', 'link', '绑定好友 ID / 切换数据源');
    primaryBtn.disabled = !state.storageEnabled;
    primaryBtn.addEventListener('click', () => openSheet('friend'));
    actions.append(primaryBtn);
    card.append(actions);
    if (!state.storageEnabled) {
      card.append(el('p', 'profile-warn', '当前未启用服务端持久化存储，账号绑定功能暂不可用，下方仍可查看本地复盘统计。'));
    }
    return card;
  }

  function renderProfileCard(p) {
    const card = el('section', 'card profile-card');
    const head = el('div', 'profile-identity');
    const titleWrap = el('div', 'profile-title-wrap');
    const nameRow = el('div', 'name-badge-row');
    nameRow.append(el('h2', '', p.nickname || `玩家 ${p.friend_id || p.account_id || ''}`));
    const isOfficial = p.source === 'official';
    nameRow.append(el('span', `source-badge${isOfficial ? ' is-official' : ''}`, isOfficial ? '国服全段位' : '牌谱屋'));
    titleWrap.append(nameRow);
    const metaParts = [];
    if (p.friend_id) metaParts.push(`好友ID ${p.friend_id}`);
    else if (p.account_id) metaParts.push(`ID ${p.account_id}`);
    const snapshotTime = fmtTime(p.fetched_at);
    if (snapshotTime) metaParts.push(`快照 ${snapshotTime}`);
    if (metaParts.length) titleWrap.append(el('small', 'tabular', metaParts.join(' · ')));

    const levelWrap = el('div', 'profile-level-wrap');
    if (p.level?.label) {
      levelWrap.append(el('span', 'rank-badge', p.level.label));
      if (typeof p.level.pt === 'number') {
        levelWrap.append(el('small', 'pt-text tabular', `${p.level.pt} pt`));
      }
    }
    const switchBtn = btnWithIcon('text switch-btn', 'sliders', '切换');
    switchBtn.addEventListener('click', () => openSheet());
    titleWrap.insertBefore(levelWrap, nameRow.nextSibling);
    const actionsHead = el('div', 'identity-actions');
    actionsHead.append(switchBtn);
    head.append(titleWrap, actionsHead);
    card.append(head);

    const resolved = resolveActiveScope(p);
    if (resolved.available.length > 1) {
      const pills = el('div', 'round-pills scope-pills');
      for (const sc of resolved.available) {
        const pill = el('button', `pill${sc.key === resolved.key ? ' active' : ''}`, `${sc.label} ${sc.stats.count ?? 0}`);
        pill.type = 'button';
        pill.addEventListener('click', () => {
          state.scopeKey = sc.key;
          render();
        });
        pills.append(pill);
      }
      const fade = () => pills.classList.toggle('more-rooms',
        pills.scrollLeft + pills.clientWidth < pills.scrollWidth - 1);
      pills.addEventListener('scroll', fade, {passive:true});
      card.append(pills);
      requestAnimationFrame(() => {
        const active = pills.querySelector('.active');
        if (active) pills.scrollLeft = active.offsetLeft - pills.clientWidth / 2 + active.offsetWidth / 2;
        fade();
      });
    }

    const stats = resolved.stats;
    if (stats || p.recent_matches?.length || p.recent_ranks?.length) {
      const share = btnWithIcon('share-report', 'card', '晒战报卡');
      share.type = 'button';
      share.addEventListener('click', () => deps.onCard?.(p, resolved));
      actionsHead.append(share);
    }
    const tags = Array.isArray(stats?.style_tags) && stats.style_tags.length ? stats.style_tags : (p.style_tags || []);
    if (tags.length) {
      const tagRow = el('div', 'style-tags');
      for (const tag of tags) tagRow.append(el('span', 'style-tag', tag));
      card.append(tagRow);
    }

    if (p.refresh_error) {
      const waitTxt = p.source_status === 'rate_limited'
        ? formatWaitClock(state.retryAfterSec, p.retry_after_at || state.retryAt)
        : '';
      const errText = waitTxt && !p.refresh_error.includes('（')
        ? `${p.refresh_error}（预计 ${waitTxt}可重试）`
        : p.refresh_error;
      card.append(el('p', 'profile-warn', errText));
    }
    if (!isOfficial && (p.source_status === 'not_found' || !p.stats || p.refresh_error)) {
      const migrate = el('div', 'migrate-friend-box');
      migrate.append(el('small', '', '银之间或友人场不在牌谱屋收录范围内，改用国服好友 ID 即可读取全段位统计。'));
      const migBtn = btnWithIcon('primary migrate-friend-btn', 'link', '改用 8 位好友 ID 绑定（支持铜/银之间）');
      migBtn.disabled = state.busy || !state.storageEnabled;
      migBtn.addEventListener('click', () => openSheet('friend'));
      migrate.append(migBtn);
      card.append(migrate);
    }
    if (state.notice) card.append(el('p', 'profile-notice', state.notice));

    if (stats && typeof stats === 'object') {
      if (Array.isArray(stats.rank_rates) && (stats.rank_rates.length === 3 || stats.rank_rates.length === 4)) {
        card.append(renderRankStackBar(stats.rank_rates, { count: stats.count, avgRank: stats.avg_rank }));
      }

      const kpiGrid = el('div', 'profile-metrics kpi-4');
      const riichiCall = (typeof stats.riichi_rate === 'number' || typeof stats.call_rate === 'number')
        ? `${fmtPct(stats.riichi_rate)} / ${fmtPct(stats.call_rate)}`
        : '—';
      for (const [label, value] of [
        ['均顺', fmtNum(stats.avg_rank, 2)],
        ['和牌率', fmtPct(stats.win_rate)],
        ['放铳率', fmtPct(stats.deal_in_rate)],
        ['立直 / 副露', riichiCall],
      ]) {
        const box = el('div', 'metric-box');
        box.append(el('strong', 'tabular', value), el('span', '', label));
        kpiGrid.append(box);
      }
      card.append(kpiGrid);

      const extras = [];
      if (typeof stats.avg_win_score === 'number') extras.push(['平均打点', String(stats.avg_win_score)]);
      if (typeof stats.avg_win_turn === 'number') extras.push(['均和巡目', fmtNum(stats.avg_win_turn, 1)]);
      if (typeof stats.tsumo_rate === 'number') extras.push(['自摸占比', fmtPct(stats.tsumo_rate)]);
      if (typeof stats.fly_rate === 'number') extras.push(['被飞率', fmtPct(stats.fly_rate)]);
      else if (typeof stats.draw_rate === 'number') extras.push(['流局率', fmtPct(stats.draw_rate)]);
      if (extras.length) {
        const subRow = el('div', 'sub-metrics');
        for (const [label, val] of extras) {
          const item = el('span', 'sub-metric tabular');
          item.append(el('small', '', label), el('strong', '', val));
          subRow.append(item);
        }
        card.append(subRow);
      }

      if (Array.isArray(p.recent_ranks) && p.recent_ranks.length) {
        card.append(renderRankStrip(p.recent_ranks, true));
      }

      card.append(renderRecentMatches(p.recent_matches));

      const radar = renderRadarChart(stats, { pool: state.pool });
      if (radar) card.append(radar);
    } else if (isOfficial) {
      card.append(el('p', 'profile-empty', state.pool === 'pl3' ? '该账号暂无三麻段位或友人场对局记录。' : '该账号暂无四麻段位或友人场对局记录。'));
    }

    const actions = el('div', 'profile-actions');
    const rem = state.cooldownRemainingSec;
    const waitLabel = rem > 0 ? formatWaitClock(rem, state.retryAt) : '';
    const refreshBtn = btnWithIcon(
      'secondary icon-btn',
      'refresh',
      waitLabel ? `冷却中，${waitLabel}可刷新` : '刷新战绩'
    );
    refreshBtn.disabled = state.busy || rem > 0;
    refreshBtn.addEventListener('click', refresh);

    const unbindBtn = btnWithIcon('text profile-unbind icon-btn', 'unlink', '解绑');
    unbindBtn.disabled = state.busy;
    unbindBtn.addEventListener('click', unbind);

    actions.append(refreshBtn, unbindBtn);
    card.append(actions);
    const poolLabel = state.pool === 'pl3' ? '三麻' : '四麻';
    const sourceText = isOfficial
      ? `数据来自雀魂官方只读统计 · ${poolLabel}（含铜/银/金/玉/王座及友人场，${formatCooldownDuration(state.friendCooldownSec)}冷却保护）`
      : `数据来自雀魂牌谱屋 · ${poolLabel}（仅含金之间及以上公开对局，${formatCooldownDuration(state.amaeCooldownSec)}冷却保护）`;
    card.append(el('small', 'profile-disclaimer', sourceText));
    return card;
  }

  function renderMortalCard() {
    const is3p = state.pool === 'pl3';
    const t = state.mortalTrend || {
      scope: 'empty', total_replays: 0, matched_replays: 0, sample_count: 0,
      avg_rating: null, avg_match_rate: null, avg_mistake_rate: null, avg_rank: null,
      rank_rates: [], recent_ranks: [], recent_10: [],
    };
    const card = el('section', 'card profile-card');
    const head = el('div', 'row profile-head');
    head.append(el('h2', '', is3p ? '本地三麻复盘汇总' : '本地复盘汇总'));
    let scopeLabel = '暂无复盘';
    if (t.scope === 'matched') scopeLabel = `匹配账号 ${t.sample_count} 场`;
    else if (t.scope === 'all_fallback') scopeLabel = `库内全部 ${t.sample_count} 场`;
    else if (t.scope === 'all') scopeLabel = `库内全部 ${t.sample_count} 场`;
    head.append(el('span', 'scope-pill tabular', scopeLabel));
    card.append(head);

    const metrics = el('div', 'profile-metrics');
    for (const [label, value] of [
      ['已复盘', String(t.sample_count ?? 0)],
      [is3p ? 'Mikiri 均分' : 'AI 均分', typeof t.avg_rating === 'number' ? (t.avg_rating * 100).toFixed(1) : '—'],
      ['一致率', fmtPct(t.avg_match_rate)],
      ['恶手率', fmtPct(t.avg_mistake_rate)],
    ]) {
      const box = el('div', 'metric-box');
      box.append(el('strong', 'tabular', value), el('span', '', label));
      metrics.append(box);
    }
    card.append(metrics);

    if (Array.isArray(t.recent_ranks) && t.recent_ranks.length) {
      card.append(renderRankStrip(t.recent_ranks, false));
    }
    const expectedLen = is3p ? 3 : 4;
    if (Array.isArray(t.rank_rates) && t.rank_rates.length === expectedLen) {
      card.append(renderRankStackBar(t.rank_rates, { count: t.sample_count, avgRank: t.avg_rank }));
    }

    card.append(renderAreaSparkline(t.recent_10, {
      onOpenReplay: deps.openReplay,
      emptyText: '完成至少 1 场云端复盘后，这里会展示评分趋势。',
    }));
    return card;
  }

  function renderCardEntry() {
    const card = el('section', 'hc-entry');
    const hasHistory = deps.hasReplay?.() || state.mortalTrend?.total_replays > 0 ||
      state.mortalTrend?.sample_count > 0;
    const empty = !state.loading && !state.error && !state.profile && !hasHistory;
    if (!empty) return null;
    const btn = el('button', 'text', '先抽今日雀运卡 →');
    btn.type = 'button';
    btn.addEventListener('click', () => deps.onCard?.());
    card.append(el('strong', '', '雀士出卡机'), btn);
    card.append(el('p', '', '绑定 8 位好友 ID 或导入牌谱完成复盘，即可生成真实牌局战报卡。'));
    return card;
  }

  function renderLockedCard() {
    const card = el('section', 'card profile-card invite-guide-card');
    const wrap = el('div', '');
    wrap.append(
      el('strong', '', '输入内测通行码后查看战绩中心'),
      el('p', '', '「练习」与「资料」免登录即可使用；绑定好友 ID 与全段位统计需凭专属内测通行码解锁。'),
    );
    const btn = el('button', 'primary', '输入通行码');
    btn.type = 'button';
    btn.addEventListener('click', () => deps.openAuthGate?.());
    card.append(wrap, btn);
    return card;
  }

  function render() {
    root.replaceChildren();
    const inner = el('div', 'profile-inner');
    const entry = renderCardEntry();
    if (entry) inner.append(entry);
    if (deps.isAuthed && !deps.isAuthed()) {
      inner.append(renderLockedCard());
      root.append(inner);
      return;
    }
    inner.append(renderPoolTabs());
    if (state.error && !sheetDialog?.open) {
      const errP = el('p', 'profile-error', state.error);
      errP.setAttribute('role', 'alert');
      inner.append(errP);
    }
    if (state.loading && !state.profile && !state.mortalTrend) {
      inner.append(el('section', 'card profile-card', '正在加载战绩…'));
      root.append(inner);
      return;
    }
    if (state.profile) inner.append(renderProfileCard(state.profile));
    else inner.append(renderEmptyBindCard());
    inner.append(renderMortalCard());
    root.append(inner);
  }

  render();
  return {
    load, refresh, reset,
    snapshot: () => ({ profile:state.profile, loaded, loading:state.loading, error:state.error }),
    openBinding: () => openSheet('friend'),
  };
}
