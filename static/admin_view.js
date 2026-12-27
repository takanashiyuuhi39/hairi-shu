import { icon } from './icons.js';

const ADMIN_SESSION_KEY = 'mjai_admin_token';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function readSessionToken() {
  try {
    return window.sessionStorage.getItem(ADMIN_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

function writeSessionToken(value) {
  try {
    if (value) window.sessionStorage.setItem(ADMIN_SESSION_KEY, value);
    else window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch {
    // Ignore restricted sessionStorage; token stays in memory only.
  }
}

function formatShanghaiTime(iso) {
  if (!iso) return '从未活跃';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '从未活跃';
  return new Date(ts).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below.
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function askConfirm({ title, message, confirmText = '确认停用', danger = true }) {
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
    const finish = answer => {
      if (settled) return;
      settled = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      resolve(answer);
    };
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    dlg.addEventListener('cancel', e => {
      e.preventDefault();
      finish(false);
    });
    dlg.addEventListener('click', e => {
      if (e.target === dlg) finish(false);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

function parseIntInRange(raw, min, max, fallback) {
  const s = String(raw ?? '').trim();
  if (s === '') return fallback;
  if (!/^-?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) return null;
  return n;
}

export function createAdminView() {
  let dialog = null;
  let state = {
    adminToken: readSessionToken(),
    unlocked: false,
    loading: false,
    busy: false,
    error: '',
    notice: '',
    items: [],
    justIssued: null,
    draftLabel: '',
    draftReviewLimit: '5',
    draftLlmLimit: '20',
  };

  function lockAndClear(errorMsg = '') {
    state.adminToken = '';
    state.unlocked = false;
    state.items = [];
    state.justIssued = null;
    state.loading = false;
    state.busy = false;
    state.notice = '';
    state.error = errorMsg;
    writeSessionToken('');
  }

  async function adminFetch(path, options = {}, overrideToken = null) {
    const token = overrideToken !== null ? overrideToken : state.adminToken;
    const headers = {
      'X-Admin-Token': token,
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 503) {
      const msg = data.detail || '服务端尚未配置 ADMIN_TOKEN，管理接口当前已关闭。';
      lockAndClear(msg);
      const err = new Error(msg);
      err.status = 503;
      throw err;
    }
    if (res.status === 401) {
      const msg = data.detail || '管理员令牌无效，请核对后重试。';
      lockAndClear(msg);
      const err = new Error(msg);
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      const err = new Error(data.detail || '管理请求失败，请稍后重试。');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function loadInvites(tokenToVerify = null) {
    if (state.loading) return false;
    const token = tokenToVerify !== null ? tokenToVerify : state.adminToken;
    if (!token) {
      lockAndClear('');
      render();
      return false;
    }
    state.loading = true;
    state.error = '';
    render();
    try {
      const data = await adminFetch('/api/admin/invites', { method: 'GET' }, token);
      state.adminToken = token;
      writeSessionToken(token);
      state.unlocked = true;
      state.items = Array.isArray(data.items) ? data.items : [];
      return true;
    } catch (err) {
      if (err.status !== 401 && err.status !== 503) {
        state.error = err.message || '加载内测用户列表失败，请稍后重试。';
      }
      return false;
    } finally {
      state.loading = false;
      render();
    }
  }

  async function handleIssue(e) {
    e.preventDefault();
    if (state.busy) return;
    const label = state.draftLabel.trim();
    if (!label || label.length > 48) {
      state.error = '请填写 1 至 48 个字符的备注名。';
      render();
      return;
    }
    const reviewLimit = parseIntInRange(state.draftReviewLimit, 0, 1000, 5);
    const llmLimit = parseIntInRange(state.draftLlmLimit, 0, 5000, 20);
    if (reviewLimit === null) {
      state.error = '每日复盘上限须为 0 至 1000 的整数。';
      render();
      return;
    }
    if (llmLimit === null) {
      state.error = '每日教练上限须为 0 至 5000 的整数。';
      render();
      return;
    }
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const created = await adminFetch('/api/admin/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          daily_review_limit: reviewLimit,
          daily_llm_limit: llmLimit,
        }),
      });
      state.justIssued = created;
      const sanitized = { ...created };
      delete sanitized.token;
      state.items = [sanitized, ...state.items.filter(x => x.uid !== sanitized.uid)];
      state.draftLabel = '';
      state.notice = `已为「${created.label}」签发专属通行码。`;
    } catch (err) {
      if (err.status !== 401 && err.status !== 503) {
        state.error = err.message || '签发通行码失败，请稍后重试。';
      }
    } finally {
      state.busy = false;
      render();
    }
  }

  async function patchInvite(uid, payload) {
    const updated = await adminFetch(`/api/admin/invites/${encodeURIComponent(uid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.items = state.items.map(item => (item.uid === updated.uid ? updated : item));
    return updated;
  }

  function renderUnlockGate() {
    const form = el('form', 'admin-unlock-form');
    form.append(
      el('p', 'admin-unlock-desc', '请输入服务端配置的管理员令牌（ADMIN_TOKEN）以解锁内测用户管理。'),
    );
    const label = el('label', '', '管理员令牌');
    label.setAttribute('for', 'adminTokenInput');
    const input = el('input', '');
    input.id = 'adminTokenInput';
    input.type = 'password';
    input.autocomplete = 'off';
    input.required = true;
    input.maxLength = 256;
    input.placeholder = '输入 ADMIN_TOKEN 管理员令牌';
    const submitBtn = el('button', 'primary admin-unlock-btn', state.loading ? '验证中…' : '解锁管理面板');
    submitBtn.type = 'submit';
    submitBtn.disabled = state.loading;
    const hint = el('small', 'admin-sec-hint', '密钥仅保存在当前标签页 sessionStorage，关闭标签页自动销毁。');
    form.append(label, input, submitBtn, hint);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      loadInvites(val);
    });
    return form;
  }

  function renderKpis() {
    const wrap = el('section', 'admin-section');
    const total = state.items.length;
    const active = state.items.filter(x => x.enabled).length;
    const reviewSum = state.items.reduce((acc, x) => acc + (Number(x.usage_today?.review_used) || 0), 0);
    const llmSum = state.items.reduce((acc, x) => acc + (Number(x.usage_today?.llm_used) || 0), 0);
    const dateKey = state.items[0]?.usage_today?.date || '';
    const grid = el('div', 'admin-kpi-grid');
    for (const [label, val] of [
      ['总账号', String(total)],
      ['启用中', String(active)],
      ['今日复盘', String(reviewSum)],
      ['今日教练', String(llmSum)],
    ]) {
      const box = el('div', 'admin-kpi-box');
      box.append(el('strong', 'tabular', val), el('span', '', label));
      grid.append(box);
    }
    wrap.append(grid);
    if (dateKey) {
      wrap.append(el('small', 'admin-date-note tabular', `北京时间 ${dateKey} · 每日 00:00 重置`));
    }
    return wrap;
  }

  function makeCopyButton(labelText, getValue, primary = false) {
    const btn = el('button', primary ? 'primary admin-copy-btn' : 'secondary admin-copy-btn', labelText);
    btn.type = 'button';
    let timer = null;
    btn.addEventListener('click', async () => {
      const ok = await copyText(getValue());
      btn.textContent = ok ? '已复制 ✓' : '复制失败';
      btn.classList.toggle('is-copied', ok);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        btn.textContent = labelText;
        btn.classList.remove('is-copied');
      }, 2000);
    });
    return btn;
  }

  function renderIssuedCard() {
    const issued = state.justIssued;
    if (!issued || !issued.token) return null;
    const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(issued.token)}`;
    const card = el('section', 'admin-issued-card');
    card.setAttribute('role', 'status');
    const head = el('div', 'admin-issued-head');
    head.append(
      el('strong', '', `已签发：${issued.label} (${issued.uid})`),
      el('span', 'admin-once-badge', '仅此一次展示'),
    );
    card.append(head);
    card.append(el('p', 'admin-issued-warn', '通行码仅此一次展示，关闭面板或刷新后不可再查，请立即复制发送给对方。'));

    const linkBox = el('div', 'admin-token-box');
    linkBox.append(el('small', '', '一键解锁邀请链接'), el('code', 'tabular', inviteUrl));
    card.append(linkBox);

    const tokenBox = el('div', 'admin-token-box');
    tokenBox.append(el('small', '', '纯通行码'), el('code', 'tabular', issued.token));
    card.append(tokenBox);

    const actions = el('div', 'admin-issued-actions');
    actions.append(
      makeCopyButton('复制邀请链接', () => inviteUrl, true),
      makeCopyButton('复制纯通行码', () => issued.token, false),
    );
    const dismissBtn = el('button', 'text admin-dismiss-btn', '我已妥善保存');
    dismissBtn.type = 'button';
    dismissBtn.addEventListener('click', () => {
      state.justIssued = null;
      render();
    });
    card.append(actions, dismissBtn);
    return card;
  }

  function renderIssueForm() {
    const wrap = el('section', 'admin-section admin-issue-box');
    wrap.append(el('h3', 'admin-section-title', '签发新通行码'));
    const form = el('form', 'admin-issue-form');

    const labelWrap = el('div', 'admin-field admin-field-wide');
    const lTag = el('label', '', '备注名');
    lTag.setAttribute('for', 'adminIssueLabel');
    const lInput = el('input', '');
    lInput.id = 'adminIssueLabel';
    lInput.type = 'text';
    lInput.required = true;
    lInput.maxLength = 48;
    lInput.placeholder = '如：雀友阿明';
    lInput.value = state.draftLabel;
    lInput.addEventListener('input', () => { state.draftLabel = lInput.value; });
    labelWrap.append(lTag, lInput);

    const revWrap = el('div', 'admin-field');
    const rTag = el('label', '', '每日复盘上限');
    rTag.setAttribute('for', 'adminIssueReview');
    const rInput = el('input', 'tabular');
    rInput.id = 'adminIssueReview';
    rInput.type = 'number';
    rInput.min = '0';
    rInput.max = '1000';
    rInput.step = '1';
    rInput.required = true;
    rInput.value = state.draftReviewLimit;
    rInput.addEventListener('input', () => { state.draftReviewLimit = rInput.value; });
    revWrap.append(rTag, rInput);

    const llmWrap = el('div', 'admin-field');
    const cTag = el('label', '', '每日教练上限');
    cTag.setAttribute('for', 'adminIssueLlm');
    const cInput = el('input', 'tabular');
    cInput.id = 'adminIssueLlm';
    cInput.type = 'number';
    cInput.min = '0';
    cInput.max = '5000';
    cInput.step = '1';
    cInput.required = true;
    cInput.value = state.draftLlmLimit;
    cInput.addEventListener('input', () => { state.draftLlmLimit = cInput.value; });
    llmWrap.append(cTag, cInput);

    const btn = el('button', 'primary admin-issue-btn', state.busy ? '签发中…' : '签发专属通行码');
    btn.type = 'submit';
    btn.disabled = state.busy;

    form.append(labelWrap, revWrap, llmWrap, btn);
    form.addEventListener('submit', handleIssue);
    wrap.append(form);
    return wrap;
  }

  function renderUserCard(item) {
    const enabled = Boolean(item.enabled);
    const card = el('article', `admin-user-card${enabled ? '' : ' is-disabled'}`);

    const head = el('div', 'admin-user-head');
    const idWrap = el('div', 'admin-user-id');
    idWrap.append(
      el('strong', 'admin-user-label', item.label || '未命名'),
    );
    if (item.nickname) {
      idWrap.append(el('span', 'admin-user-nickname', `昵称：${item.nickname}`));
    }
    idWrap.append(
      el('code', 'admin-uid tabular', item.uid),
      el('span', `admin-status-badge ${enabled ? 'is-on' : 'is-off'}`, enabled ? '启用中' : '已停用'),
    );
    const toggleBtn = el('button', `secondary admin-toggle-btn${enabled ? ' is-warn' : ''}`, enabled ? '停用' : '恢复');
    toggleBtn.type = 'button';
    toggleBtn.disabled = state.busy;
    toggleBtn.addEventListener('click', async () => {
      if (enabled) {
        const ok = await askConfirm({
          title: '确认停用通行码',
          message: `确认停用「${item.label}」（${item.uid}）的内测通行码？停用后对方将立即无法使用复盘与战绩功能，随时可恢复。`,
          confirmText: '确认停用',
          danger: true,
        });
        if (!ok) return;
      }
      state.busy = true;
      state.error = '';
      state.notice = '';
      render();
      try {
        await patchInvite(item.uid, { enabled: !enabled });
        state.notice = !enabled ? `已恢复「${item.label}」。` : `已停用「${item.label}」。`;
      } catch (err) {
        if (err.status !== 401 && err.status !== 503) {
          state.error = err.message || '操作失败，请稍后重试。';
        }
      } finally {
        state.busy = false;
        render();
      }
    });
    head.append(idWrap, toggleBtn);
    card.append(head);

    const usage = item.usage_today || {};
    const revUsed = Number(usage.review_used) || 0;
    const revLim = Number(usage.review_limit ?? item.daily_review_limit) || 0;
    const llmUsed = Number(usage.llm_used) || 0;
    const llmLim = Number(usage.llm_limit ?? item.daily_llm_limit) || 0;
    const meta = el('div', 'admin-user-meta tabular');
    meta.append(
      el('span', '', `今日：复盘 ${revUsed}/${revLim} · 教练 ${llmUsed}/${llmLim}`),
      el('span', 'admin-last-used', `最近活跃：${formatShanghaiTime(item.last_used_at)}`),
    );
    card.append(meta);

    const editForm = el('form', 'admin-inline-edit');
    const nameField = el('div', 'admin-field');
    nameField.append(el('label', '', '备注名'));
    const nameInput = el('input', '');
    nameInput.type = 'text';
    nameInput.maxLength = 48;
    nameInput.required = true;
    nameInput.value = item.label || '';
    nameInput.setAttribute('aria-label', `${item.uid} 备注名`);
    nameField.append(nameInput);

    const nickField = el('div', 'admin-field');
    nickField.append(el('label', '', '用户昵称'));
    const nickInput = el('input', '');
    nickInput.type = 'text';
    nickInput.maxLength = 16;
    nickInput.placeholder = '留空可清除';
    nickInput.value = item.nickname || '';
    nickInput.setAttribute('aria-label', `${item.uid} 用户昵称`);
    nickField.append(nickInput);

    const revField = el('div', 'admin-field');
    revField.append(el('label', '', '复盘/日'));
    const revInput = el('input', 'tabular');
    revInput.type = 'number';
    revInput.min = '0';
    revInput.max = '1000';
    revInput.step = '1';
    revInput.required = true;
    revInput.value = String(item.daily_review_limit ?? 0);
    revInput.setAttribute('aria-label', `${item.uid} 每日复盘上限`);
    revField.append(revInput);

    const llmField = el('div', 'admin-field');
    llmField.append(el('label', '', '教练/日'));
    const llmInput = el('input', 'tabular');
    llmInput.type = 'number';
    llmInput.min = '0';
    llmInput.max = '5000';
    llmInput.step = '1';
    llmInput.required = true;
    llmInput.value = String(item.daily_llm_limit ?? 0);
    llmInput.setAttribute('aria-label', `${item.uid} 每日教练上限`);
    llmField.append(llmInput);

    const saveBtn = el('button', 'secondary admin-save-btn', '保存');
    saveBtn.type = 'submit';
    saveBtn.disabled = state.busy;

    editForm.append(nameField, nickField, revField, llmField, saveBtn);
    editForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (state.busy) return;
      const nextLabel = nameInput.value.trim();
      const nextNick = nickInput.value.trim();
      const nextRev = parseIntInRange(revInput.value, 0, 1000, null);
      const nextLlm = parseIntInRange(llmInput.value, 0, 5000, null);
      if (!nextLabel || nextLabel.length > 48) {
        state.error = '备注名长度须为 1 至 48 个字符。';
        render();
        return;
      }
      if (nextNick.length > 16) {
        state.error = '用户昵称最多 16 个字符。';
        render();
        return;
      }
      if (nextRev === null || nextLlm === null) {
        state.error = '复盘上限须为 0-1000，教练上限须为 0-5000。';
        render();
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      state.error = '';
      state.notice = '';
      try {
        await patchInvite(item.uid, {
          label: nextLabel,
          nickname: nextNick,
          daily_review_limit: nextRev,
          daily_llm_limit: nextLlm,
        });
        state.notice = `已更新「${nextLabel}」的配额与信息。`;
        render();
      } catch (err) {
        if (err.status !== 401 && err.status !== 503) {
          state.error = err.message || '保存失败，请稍后重试。';
        }
        render();
      }
    });
    card.append(editForm);
    return card;
  }

  function renderUserList() {
    const wrap = el('section', 'admin-section');
    const head = el('div', 'row admin-list-head');
    head.append(el('h3', 'admin-section-title', `内测用户（${state.items.length}）`));
    const refreshBtn = el('button', 'secondary admin-mini-btn');
    refreshBtn.type = 'button';
    refreshBtn.disabled = state.loading || state.busy;
    refreshBtn.append(icon('refresh', 'ic ic-sm'), el('span', '', state.loading ? '刷新中…' : '刷新'));
    refreshBtn.addEventListener('click', () => loadInvites());
    head.append(refreshBtn);
    wrap.append(head);

    if (!state.items.length) {
      wrap.append(el('p', 'admin-empty', state.loading ? '正在加载用户列表…' : '暂无内测通行码，可在上方一键签发。'));
      return wrap;
    }
    const list = el('div', 'admin-user-list');
    for (const item of state.items) {
      list.append(renderUserCard(item));
    }
    wrap.append(list);
    return wrap;
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = el('dialog', 'sheet-dialog admin-drawer');
    dialog.setAttribute('aria-label', '内测通行码管理');
    dialog.addEventListener('click', e => {
      if (e.target === dialog) close();
    });
    dialog.addEventListener('close', () => {
      if (state.justIssued) {
        state.justIssued = null;
        render();
      }
    });
    document.body.append(dialog);
    return dialog;
  }

  function render() {
    if (!dialog) return;
    const inner = el('div', 'sheet-inner admin-drawer-inner');
    const handle = el('div', 'sheet-handle');
    const head = el('div', 'row sheet-head admin-head');
    const titleWrap = el('div', 'admin-title-wrap');
    titleWrap.append(icon('shield', 'ic ic-sm'), el('h2', '', '内测通行码管理'));

    const headActions = el('div', 'admin-head-actions');
    if (state.unlocked) {
      const lockBtn = el('button', 'text admin-lock-btn', '锁定并清除密钥');
      lockBtn.type = 'button';
      lockBtn.addEventListener('click', () => {
        lockAndClear('');
        render();
      });
      headActions.append(lockBtn);
    }
    const closeBtn = el('button', 'sheet-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭管理面板');
    closeBtn.append(icon('close', 'ic ic-sm'));
    closeBtn.addEventListener('click', close);
    headActions.append(closeBtn);
    head.append(titleWrap, headActions);

    inner.append(handle, head);

    if (state.error) {
      const errP = el('p', 'admin-error', state.error);
      errP.setAttribute('role', 'alert');
      inner.append(errP);
    }
    if (state.notice && state.unlocked) {
      const noteP = el('p', 'admin-notice', state.notice);
      noteP.setAttribute('role', 'status');
      inner.append(noteP);
    }

    const body = el('div', 'admin-drawer-body');
    if (!state.unlocked) {
      body.append(renderUnlockGate());
    } else {
      const issuedCard = renderIssuedCard();
      if (issuedCard) body.append(issuedCard);
      body.append(renderKpis(), renderIssueForm(), renderUserList());
    }
    inner.append(body);
    dialog.replaceChildren(inner);
  }

  function open() {
    ensureDialog();
    state.error = '';
    state.notice = '';
    const saved = readSessionToken();
    if (saved) state.adminToken = saved;
    render();
    if (!dialog.open) dialog.showModal();
    if (state.adminToken && !state.unlocked) {
      loadInvites(state.adminToken);
    } else if (state.unlocked) {
      loadInvites();
    }
  }

  function close() {
    state.justIssued = null;
    if (dialog?.open) dialog.close();
  }

  function reset() {
    lockAndClear('');
    if (dialog?.open) dialog.close();
    if (dialog) render();
  }

  return { open, close, reset };
}
