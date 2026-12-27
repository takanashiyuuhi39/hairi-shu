import { createTileEl, createTileBackEl, sortHandTiles, tileInfo } from './tiles.js';
import { isRedTile, normalizeTile, tileToIndex } from './heqie_engine.js';
import { evaluateWinningHand } from './score_engine.js';
import { icon } from './icons.js';

const DRAFT_KEY = 'mjai_lab_score_draft_v1';
const MAX_DIM = 1024;
const JPEG_QUALITY = 0.82;
const MELD_TYPES = [
  ['chi', '吃'],
  ['pon', '碰'],
  ['minkan', '明杠'],
  ['ankan', '暗杠'],
];
const MELD_LABEL = Object.fromEntries(MELD_TYPES);
const WIND_OPTIONS = [
  ['E', '东'],
  ['S', '南'],
  ['W', '西'],
  ['N', '北'],
];

const KBD_GROUPS = [
  { label: '万', tiles: ['1m', '2m', '3m', '4m', '5m', '5mr', '6m', '7m', '8m', '9m'] },
  { label: '筒', tiles: ['1p', '2p', '3p', '4p', '5p', '5pr', '6p', '7p', '8p', '9p'] },
  { label: '索', tiles: ['1s', '2s', '3s', '4s', '5s', '5sr', '6s', '7s', '8s', '9s'] },
  { label: '字', tiles: ['E', 'S', 'W', 'N', 'P', 'F', 'C'] },
];

// Realistic default showcase hand demonstrating 4-han 30-fu (7,700 non-kiriage vs 8,000 kiriage mangan).
function createSampleState() {
  return {
    closed: ['2p', '3p', '4p', '5p', '5pr', '6p', '7p', '8p', '9p', '9p'],
    melds: [{ type: 'pon', tiles: ['P', 'P', 'P'] }],
    winTile: '5p',
    kiriageMangan: true,
    isSanma: false,
    openTanyao: true,
    isDealer: false,
    isTsumo: false,
    riichi: false,
    doubleRiichi: false,
    ippatsu: false,
    rinshan: false,
    haitei: false,
    chankan: false,
    roundWind: 'E',
    seatWind: 'S',
    doraCount: 0,
    uradoraCount: 0,
    kitaCount: 0,
    honba: 0,
  };
}

function defaultState() {
  const s = createSampleState();
  // Ensure closed has exactly 10 tiles matching 1 meld + winTile = 14 tiles.
  return s;
}

function loadDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.closed)) {
      return defaultState();
    }
    return {
      ...defaultState(),
      ...parsed,
      closed: parsed.closed.filter(x => typeof x === 'string' && x).slice(0, 18),
      melds: Array.isArray(parsed.melds)
        ? parsed.melds
          .filter(m => m && typeof m === 'object' && Array.isArray(m.tiles) && MELD_LABEL[m.type])
          .slice(0, 4)
          .map(m => ({ type: m.type, tiles: m.tiles.filter(Boolean).slice(0, 4) }))
        : [],
      winTile: typeof parsed.winTile === 'string' && parsed.winTile ? parsed.winTile : null,
    };
  } catch {
    return defaultState();
  }
}

function saveDraft(st) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(st));
  } catch {}
}

function el(doc, tag, className = '', text = null) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function isSanmaDropped(code) {
  const idx = tileToIndex(code);
  return idx >= 1 && idx <= 7;
}

function baseCodeOf(code) {
  const norm = normalizeTile(code);
  return isRedTile(norm) ? norm.slice(0, 2) : norm;
}

function buildMeldTiles(type, pickedCode) {
  const norm = normalizeTile(pickedCode);
  const idx = tileToIndex(norm);
  if (idx < 0) return [];
  if (type === 'chi') {
    if (idx >= 27) return null; // Honors cannot form chi.
    const suit = norm[1];
    let rank = Number(norm[0]);
    if (rank >= 8) rank = 7;
    if (isRedTile(norm)) {
      // Picking red 5 builds 4-5r-6 sequence for convenience.
      return [`4${suit}`, `5${suit}r`, `6${suit}`];
    }
    return [`${rank}${suit}`, `${rank + 1}${suit}`, `${rank + 2}${suit}`];
  }
  const base = baseCodeOf(norm);
  if (type === 'pon') {
    return isRedTile(norm) ? [norm, base, base] : [base, base, base];
  }
  // minkan / ankan (4 tiles)
  return isRedTile(norm) ? [norm, base, base, base] : [base, base, base, base];
}

function computeCopyCounts(st) {
  const counts = new Map();
  const redCounts = new Map();
  const add = code => {
    if (!code) return;
    const norm = normalizeTile(code);
    if (tileToIndex(norm) < 0) return;
    const base = baseCodeOf(norm);
    counts.set(base, (counts.get(base) || 0) + 1);
    if (isRedTile(norm)) redCounts.set(norm, (redCounts.get(norm) || 0) + 1);
  };
  for (const t of st.closed) add(t);
  for (const m of st.melds) for (const t of m.tiles) add(t);
  if (st.winTile) add(st.winTile);
  if (st.isSanma && st.kitaCount > 0) {
    counts.set('N', (counts.get('N') || 0) + st.kitaCount);
  }
  return { counts, redCounts };
}

function isTileOverLimit(code, copyInfo) {
  if (!code) return false;
  const norm = normalizeTile(code);
  const base = baseCodeOf(norm);
  if ((copyInfo.counts.get(base) || 0) > 4) return true;
  if (isRedTile(norm) && (copyInfo.redCounts.get(norm) || 0) > 1) return true;
  return false;
}

function compressFileToJpeg(file) {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let canvas = null;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          reject(new Error('无法读取图片尺寸，请换一张图片重试。'));
          return;
        }
        const scale = Math.min(1, MAX_DIM / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('浏览器不支持 Canvas 图像处理。'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(img, 0, 0, tw, th);
        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        resolve({ dataUrl, width: tw, height: th });
      } catch {
        reject(new Error('图片压缩失败，请重试或改用相册选图。'));
      } finally {
        URL.revokeObjectURL(objUrl);
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('无法解码该图片（如为原始 HEIC 格式，请改用截图或「直接拍照」）。'));
    };
    img.src = objUrl;
  });
}

function rotateDataUrl90(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let canvas = null;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        canvas = document.createElement('canvas');
        canvas.width = h;
        canvas.height = w;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('旋转失败'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, h, w);
        ctx.translate(h / 2, w / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, -w / 2, -h / 2);
        const out = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        resolve({ dataUrl: out, width: h, height: w });
      } catch {
        reject(new Error('图片旋转失败'));
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
    img.onerror = () => reject(new Error('图片旋转失败'));
    img.src = dataUrl;
  });
}

function formatPointHeadline(score) {
  if (!score) return '—';
  if (score.all != null) return `${score.all.toLocaleString()} ALL`;
  if (score.ko != null && score.oya != null) {
    return `${score.ko.toLocaleString()} / ${score.oya.toLocaleString()}`;
  }
  return `${(score.ron ?? score.total).toLocaleString()} 点`;
}

function estimateAkaInHand(st) {
  let count = 0;
  for (const t of st.closed) if (isRedTile(t)) count += 1;
  for (const m of st.melds) for (const t of m.tiles) if (isRedTile(t)) count += 1;
  if (st.winTile && isRedTile(st.winTile)) count += 1;
  return count;
}

export function createPhotoScoreView(container, hooks = {}) {
  const {
    apiJson = null,
    isAuthed = () => false,
    openAuthGate = () => {},
    onBack = () => {},
    setVisionBusy = () => {},
  } = hooks;

  let state = loadDraft();
  let previewDataUrl = '';
  let previewMeta = '';
  let visionStatus = '';
  let visionIsError = false;
  let visionLoading = false;
  let visionWarnings = [];
  let visionConfidence = '';
  // editTarget: null | { kind: 'closed', index } | { kind: 'add-closed' } | { kind: 'win' } | { kind: 'meld', index } | { kind: 'add-meld', meldType }
  let editTarget = null;
  let extraOpen = false;
  let mounted = false;

  function persist() {
    saveDraft(state);
  }

  function hasOpenMelds() {
    return state.melds.some(m => m.type !== 'ankan');
  }

  function enforceOpenMeldRules() {
    if (hasOpenMelds()) {
      state.riichi = false;
      state.doubleRiichi = false;
      state.ippatsu = false;
    }
  }

  function syncDealerFromSeat() {
    state.isDealer = state.seatWind === 'E';
  }

  function setStatus(msg = '', isErr = false) {
    visionStatus = msg;
    visionIsError = isErr;
  }

  async function handleFileSelected(file) {
    if (!file) return;
    setStatus('正在压缩图片…', false);
    visionWarnings = [];
    visionConfidence = '';
    render();
    try {
      const { dataUrl, width, height } = await compressFileToJpeg(file);
      previewDataUrl = dataUrl;
      const approxKb = Math.round((dataUrl.length * 0.75) / 1024);
      const orientTip = height > width ? ' · 竖图可点旋转' : '';
      previewMeta = `${width}×${height} JPEG · 约 ${approxKb} KB${orientTip}`;
      setStatus('已就绪：核对牌排方向后点击「开始 AI 识别」。', false);
    } catch (err) {
      previewDataUrl = '';
      previewMeta = '';
      setStatus(err?.message || '读取图片失败，请重试。', true);
    }
    render();
  }

  async function handleRotate() {
    if (!previewDataUrl || visionLoading) return;
    try {
      const { dataUrl, width, height } = await rotateDataUrl90(previewDataUrl);
      previewDataUrl = dataUrl;
      const approxKb = Math.round((dataUrl.length * 0.75) / 1024);
      previewMeta = `${width}×${height} JPEG · 约 ${approxKb} KB`;
      setStatus('已顺时针旋转 90°。', false);
      render();
    } catch (err) {
      setStatus(err?.message || '旋转失败，请重试。', true);
      render();
    }
  }

  async function handleRecognize() {
    if (!previewDataUrl || visionLoading) return;
    if (!isAuthed()) {
      setStatus('AI 拍照识牌需先登录内测通行码（下方手动点牌免登录可用）。', true);
      render();
      openAuthGate('请输入专属内测通行码以使用 AI 拍照识牌（占用 1 次 AI 教练额度）。');
      return;
    }
    if (!apiJson) return;
    visionLoading = true;
    visionWarnings = [];
    visionConfidence = '';
    setStatus('正在识别手牌，请稍候…', false);
    setVisionBusy(true);
    render();
    try {
      const res = await apiJson('/api/vision/recognize-hand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: previewDataUrl }),
      });
      state.closed = Array.isArray(res.closed) ? res.closed : [];
      state.melds = Array.isArray(res.melds) ? res.melds : [];
      state.winTile = res.win_tile || null;
      enforceOpenMeldRules();
      persist();
      visionConfidence = res.confidence || 'medium';
      visionWarnings = Array.isArray(res.warnings) ? res.warnings : [];
      const confLabel = { high: '高', medium: '中', low: '低' }[visionConfidence] || '中';
      setStatus(`识别完成（置信度：${confLabel}），请核对牌面并点改修正。`, false);
    } catch (err) {
      setStatus(err?.message || 'AI 识牌失败，请重拍或直接手动点牌。', true);
    } finally {
      visionLoading = false;
      setVisionBusy(false);
      render();
    }
  }

  function applyKeyboardPick(code) {
    if (!editTarget) return;
    if (state.isSanma && isSanmaDropped(code)) return;
    if (editTarget.kind === 'closed') {
      state.closed[editTarget.index] = code;
      editTarget = null;
    } else if (editTarget.kind === 'add-closed') {
      if (state.closed.length < 18) state.closed.push(code);
    } else if (editTarget.kind === 'win') {
      state.winTile = code;
      editTarget = null;
    } else if (editTarget.kind === 'meld') {
      const m = state.melds[editTarget.index];
      if (!m) { editTarget = null; }
      else {
        const built = buildMeldTiles(m.type, code);
        if (built) {
          m.tiles = built;
          editTarget = null;
        } else {
          setStatus('字牌无法组成顺子（吃），请选择数牌。', true);
        }
      }
    } else if (editTarget.kind === 'add-meld') {
      const built = buildMeldTiles(editTarget.meldType, code);
      if (built) {
        if (state.melds.length < 4) state.melds.push({ type: editTarget.meldType, tiles: built });
        enforceOpenMeldRules();
        editTarget = null;
      } else {
        setStatus('字牌无法组成顺子（吃），请选择数牌。', true);
      }
    }
    persist();
    render();
  }

  function deleteActiveTile() {
    if (!editTarget) return;
    if (editTarget.kind === 'closed') {
      state.closed.splice(editTarget.index, 1);
    } else if (editTarget.kind === 'win') {
      state.winTile = null;
    } else if (editTarget.kind === 'meld') {
      state.melds.splice(editTarget.index, 1);
    }
    editTarget = null;
    enforceOpenMeldRules();
    persist();
    render();
  }

  function evaluateCurrent() {
    const logicalCount = state.closed.length + (state.winTile ? 1 : 0) + 3 * state.melds.length;
    if (!state.winTile) {
      return { ok: false, reason: '请点击「和牌张」空位补选和牌张。' };
    }
    if (logicalCount !== 14) {
      return {
        ok: false,
        reason: `当前等效牌数为 ${logicalCount} 张（需为 14 张标准和牌，杠子按 3 张计）。`,
      };
    }
    try {
      const res = evaluateWinningHand({
        concealed: state.closed,
        winTile: state.winTile,
        melds: state.melds,
        isTsumo: state.isTsumo,
        riichi: state.riichi,
        doubleRiichi: state.doubleRiichi,
        ippatsu: state.ippatsu,
        rinshan: state.rinshan,
        haitei: state.haitei,
        chankan: state.chankan,
        isDealer: state.isDealer,
        roundWind: state.roundWind,
        seatWind: state.seatWind,
        doraCount: state.doraCount,
        uradoraCount: state.uradoraCount,
        kitaCount: state.isSanma ? state.kitaCount : 0,
        honba: state.honba,
        kiriageMangan: state.kiriageMangan,
        isSanma: state.isSanma,
        openTanyao: state.openTanyao,
      });
      if (!res) {
        return {
          ok: false,
          reason: '当前手牌未构成有效和牌型或无役，请核对手牌、场风/自风或副露。',
        };
      }
      return { ok: true, result: res };
    } catch (err) {
      return { ok: false, reason: err?.message || '手牌校验未通过，请检查标红牌。' };
    }
  }

  function renderMeldVisual(doc, meld, mIdx, copyInfo) {
    const wrap = el(doc, 'div', 'lab-meld-chip');
    const isEditing = editTarget?.kind === 'meld' && editTarget.index === mIdx;
    if (isEditing) wrap.classList.add('is-editing');

    const head = el(doc, 'div', 'lab-meld-head');
    const typeSel = doc.createElement('select');
    typeSel.className = 'lab-meld-select';
    typeSel.setAttribute('aria-label', `第 ${mIdx + 1} 组副露类型`);
    for (const [val, lbl] of MELD_TYPES) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (state.isSanma && val === 'chi') opt.disabled = true;
      if (meld.type === val) opt.selected = true;
      typeSel.append(opt);
    }
    typeSel.onchange = () => {
      const nextType = typeSel.value;
      const built = buildMeldTiles(nextType, meld.tiles[0]);
      if (built) {
        meld.type = nextType;
        meld.tiles = built;
        enforceOpenMeldRules();
        persist();
        render();
      } else {
        setStatus('字牌不能改为「吃」，请选择数牌。', true);
        render();
      }
    };
    const delBtn = el(doc, 'button', 'lab-meld-del', '×');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', '删除此副露');
    delBtn.onclick = () => {
      state.melds.splice(mIdx, 1);
      if (editTarget?.kind === 'meld' && editTarget.index === mIdx) editTarget = null;
      enforceOpenMeldRules();
      persist();
      render();
    };
    head.append(typeSel, delBtn);

    const tileBtn = el(doc, 'button', 'lab-meld-tiles');
    tileBtn.type = 'button';
    tileBtn.setAttribute('aria-label', `编辑${MELD_LABEL[meld.type]}副露`);
    meld.tiles.forEach((code, tIdx) => {
      const isAnkanOuter = meld.type === 'ankan' && (tIdx === 0 || tIdx === meld.tiles.length - 1);
      const tEl = isAnkanOuter ? createTileBackEl(doc, 'tile-sm') : createTileEl(doc, code, { size: 'tile-sm' });
      if (isTileOverLimit(code, copyInfo) || (state.isSanma && isSanmaDropped(code))) {
        tEl.classList.add('tile-overlimit');
      }
      tileBtn.append(tEl);
    });
    tileBtn.onclick = () => {
      editTarget = isEditing ? null : { kind: 'meld', index: mIdx };
      render();
    };

    wrap.append(head, tileBtn);
    return wrap;
  }

  function renderKeyboard(doc) {
    const kbd = el(doc, 'div', 'lab-kbd');
    const head = el(doc, 'div', 'lab-kbd-head');
    let titleText = '选择牌面';
    if (editTarget.kind === 'closed') {
      const cur = state.closed[editTarget.index];
      titleText = `替换第 ${editTarget.index + 1} 张门前牌（当前：${tileInfo(cur).text}）`;
    } else if (editTarget.kind === 'add-closed') {
      titleText = '向门前手牌添加牌（可连续点击）';
    } else if (editTarget.kind === 'win') {
      titleText = '设置和牌张';
    } else if (editTarget.kind === 'meld') {
      const m = state.melds[editTarget.index];
      titleText = `点选基准牌更新「${MELD_LABEL[m?.type] || '副露'}」`;
    } else if (editTarget.kind === 'add-meld') {
      titleText = `新增「${MELD_LABEL[editTarget.meldType]}」：点选基准牌`;
    }
    head.append(el(doc, 'strong', 'lab-kbd-title', titleText));
    const headActions = el(doc, 'div', 'lab-kbd-actions');
    if (editTarget.kind === 'closed' || editTarget.kind === 'win' || editTarget.kind === 'meld') {
      const rmBtn = el(doc, 'button', 'lab-kbd-btn is-danger', editTarget.kind === 'meld' ? '删除副露' : '删除此张');
      rmBtn.type = 'button';
      rmBtn.onclick = deleteActiveTile;
      headActions.append(rmBtn);
    }
    const closeBtn = el(doc, 'button', 'lab-kbd-btn', '收起');
    closeBtn.type = 'button';
    closeBtn.onclick = () => { editTarget = null; render(); };
    headActions.append(closeBtn);
    head.append(headActions);
    kbd.append(head);

    for (const grp of KBD_GROUPS) {
      const row = el(doc, 'div', 'lab-kbd-row');
      row.append(el(doc, 'span', 'lab-kbd-lbl', grp.label));
      const tilesWrap = el(doc, 'div', 'lab-kbd-tiles');
      for (const code of grp.tiles) {
        const disabled = (state.isSanma && isSanmaDropped(code))
          || ((editTarget.kind === 'add-meld' && editTarget.meldType === 'chi') && grp.label === '字')
          || ((editTarget.kind === 'meld' && state.melds[editTarget.index]?.type === 'chi') && grp.label === '字');
        const btn = el(doc, 'button', 'lab-kbd-tile');
        btn.type = 'button';
        btn.disabled = disabled;
        btn.setAttribute('aria-label', tileInfo(code).text);
        btn.append(createTileEl(doc, code, { size: 'tile-sm' }));
        btn.onclick = () => applyKeyboardPick(code);
        tilesWrap.append(btn);
      }
      row.append(tilesWrap);
      kbd.append(row);
    }
    return kbd;
  }

  function renderStepper(doc, label, value, min, max, onChange, disabled = false) {
    const box = el(doc, 'div', `lab-stepper${disabled ? ' is-disabled' : ''}`);
    box.append(el(doc, 'span', 'lab-stepper-lbl', label));
    const ctrl = el(doc, 'div', 'lab-stepper-ctrl');
    const minus = el(doc, 'button', 'lab-step-btn', '−');
    minus.type = 'button';
    minus.disabled = disabled || value <= min;
    minus.setAttribute('aria-label', `减少${label}`);
    minus.onclick = () => onChange(Math.max(min, value - 1));
    const val = el(doc, 'span', 'lab-step-val tabular', String(value));
    const plus = el(doc, 'button', 'lab-step-btn', '+');
    plus.type = 'button';
    plus.disabled = disabled || value >= max;
    plus.setAttribute('aria-label', `增加${label}`);
    plus.onclick = () => onChange(Math.min(max, value + 1));
    ctrl.append(minus, val, plus);
    box.append(ctrl);
    return box;
  }

  function render() {
    if (!container) return;
    const doc = container.ownerDocument;
    container.replaceChildren();
    const wrap = el(doc, 'div', 'lab-score-inner');

    const copyInfo = computeCopyCounts(state);
    const overLimitItems = [];
    for (const [k, v] of copyInfo.counts.entries()) {
      if (v > 4) overLimitItems.push(`${tileInfo(k).text}×${v}`);
    }
    for (const [k, v] of copyInfo.redCounts.entries()) {
      if (v > 1) overLimitItems.push(`${tileInfo(k).text}×${v}`);
    }

    // Header bar
    const topBar = el(doc, 'div', 'lab-topbar');
    const backBtn = el(doc, 'button', 'lab-back-btn');
    backBtn.type = 'button';
    backBtn.id = 'labScoreBackBtn';
    backBtn.append(icon('arrowLeft', 'ic ic-sm'), el(doc, 'span', '', '返回首页'));
    backBtn.onclick = () => onBack();
    const titleBox = el(doc, 'div', 'lab-title-box');
    titleBox.append(
      el(doc, 'h2', 'lab-page-title', '线下拍照算点'),
      el(doc, 'span', 'lab-badge', '试验性 · Lab'),
    );
    topBar.append(backBtn, titleBox);
    wrap.append(topBar);

    const notice = el(
      doc,
      'div',
      'lab-disclaimer',
      '试验性功能，识别结果请核对后使用 · 手动点牌算点纯离线免登录可用。',
    );
    wrap.append(notice);

    // Rule switches
    const ruleBar = el(doc, 'div', 'lab-rule-bar');
    const kiriageSeg = el(doc, 'div', 'seg-tabs lab-seg-compact');
    kiriageSeg.setAttribute('role', 'tablist');
    kiriageSeg.setAttribute('aria-label', '满贯规则');
    for (const [val, lbl] of [[true, '线下切上满贯'], [false, '雀魂非切上']]) {
      const btn = el(doc, 'button', `seg-tab${state.kiriageMangan === val ? ' active' : ''}`, lbl);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.kiriageMangan === val));
      btn.onclick = () => { state.kiriageMangan = val; persist(); render(); };
      kiriageSeg.append(btn);
    }
    const modeSeg = el(doc, 'div', 'seg-tabs lab-seg-compact');
    modeSeg.setAttribute('role', 'tablist');
    modeSeg.setAttribute('aria-label', '人数规则');
    for (const [val, lbl] of [[false, '四麻'], [true, '三麻']]) {
      const btn = el(doc, 'button', `seg-tab${state.isSanma === val ? ' active' : ''}`, lbl);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.isSanma === val));
      btn.onclick = () => {
        state.isSanma = val;
        if (val && state.seatWind === 'N') {
          state.seatWind = 'S';
          syncDealerFromSeat();
        }
        persist();
        render();
      };
      modeSeg.append(btn);
    }
    ruleBar.append(kiriageSeg, modeSeg);
    wrap.append(ruleBar);

    // Step 1: Photo Capture Card
    const step1 = el(doc, 'section', 'card lab-card');
    const s1Head = el(doc, 'div', 'lab-step-head');
    s1Head.append(el(doc, 'span', 'lab-step-num', '01'), el(doc, 'h3', '', '拍照或选图识牌'));
    const skipBtn = el(doc, 'button', 'lab-text-link', '跳过拍照，手动点牌');
    skipBtn.type = 'button';
    skipBtn.onclick = () => {
      wrap.querySelector('#labStep2')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    s1Head.append(skipBtn);
    step1.append(s1Head);

    const camInput = doc.createElement('input');
    camInput.type = 'file';
    camInput.accept = 'image/*';
    camInput.setAttribute('capture', 'environment');
    camInput.hidden = true;
    camInput.onchange = () => {
      const file = camInput.files?.[0];
      camInput.value = '';
      handleFileSelected(file);
    };

    const albumInput = doc.createElement('input');
    albumInput.type = 'file';
    albumInput.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
    albumInput.hidden = true;
    albumInput.onchange = () => {
      const file = albumInput.files?.[0];
      albumInput.value = '';
      handleFileSelected(file);
    };

    const uploadRow = el(doc, 'div', 'lab-upload-row');
    const camBtn = el(doc, 'button', 'primary lab-upload-btn');
    camBtn.type = 'button';
    camBtn.append(icon('camera', 'ic ic-sm'), el(doc, 'span', '', '直接拍照'));
    camBtn.onclick = () => camInput.click();

    const albumBtn = el(doc, 'button', 'secondary lab-upload-btn');
    albumBtn.type = 'button';
    albumBtn.append(icon('image', 'ic ic-sm'), el(doc, 'span', '', '相册选图'));
    albumBtn.onclick = () => albumInput.click();

    uploadRow.append(camBtn, albumBtn, camInput, albumInput);
    step1.append(uploadRow);

    const tips = el(doc, 'div', 'lab-photo-tips');
    for (const tip of ['① 推倒平拍防反光', '② 副露放右侧', '③ 和牌张隔开']) {
      tips.append(el(doc, 'span', 'lab-tip-chip', tip));
    }
    step1.append(tips);

    if (previewDataUrl) {
      const preview = el(doc, 'div', 'lab-preview-box');
      const thumb = doc.createElement('img');
      thumb.src = previewDataUrl;
      thumb.alt = '待识别手牌预览';
      thumb.className = 'lab-preview-img';
      const metaCol = el(doc, 'div', 'lab-preview-meta');
      metaCol.append(el(doc, 'small', '', previewMeta));
      const pBtns = el(doc, 'div', 'lab-preview-actions');
      const rotBtn = el(doc, 'button', 'secondary lab-mini-btn');
      rotBtn.type = 'button';
      rotBtn.disabled = visionLoading;
      rotBtn.append(icon('rotateCw', 'ic ic-sm'), el(doc, 'span', '', '旋转 90°'));
      rotBtn.onclick = handleRotate;
      const runBtn = el(doc, 'button', 'primary lab-mini-btn', visionLoading ? '识别中…' : '开始 AI 识别');
      runBtn.type = 'button';
      runBtn.disabled = visionLoading;
      runBtn.onclick = handleRecognize;
      pBtns.append(rotBtn, runBtn);
      metaCol.append(pBtns);
      preview.append(thumb, metaCol);
      step1.append(preview);
    }

    if (visionStatus) {
      const stEl = el(doc, 'p', `lab-status${visionIsError ? ' is-error' : ''}`, visionStatus);
      step1.append(stEl);
    }
    if (visionWarnings.length > 0) {
      const warnBox = el(doc, 'div', 'lab-warn-box');
      for (const w of visionWarnings) warnBox.append(el(doc, 'div', '', `• ${w}`));
      step1.append(warnBox);
    }
    step1.append(el(doc, 'small', 'lab-pwa-hint', '提示：若拍照返回后页面被系统重载，请先用系统相机拍好再点「相册选图」。'));
    wrap.append(step1);

    // Step 2: Hand Editor Card
    const step2 = el(doc, 'section', 'card lab-card');
    step2.id = 'labStep2';
    const s2Head = el(doc, 'div', 'lab-step-head');
    s2Head.append(el(doc, 'span', 'lab-step-num', '02'), el(doc, 'h3', '', '牌面核对与点改'));
    const handActs = el(doc, 'div', 'lab-hand-actions');
    const sortBtn = el(doc, 'button', 'lab-chip-btn', '理牌');
    sortBtn.type = 'button';
    sortBtn.onclick = () => {
      state.closed = sortHandTiles(state.closed);
      persist();
      render();
    };
    const sampleBtn = el(doc, 'button', 'lab-chip-btn', '示例');
    sampleBtn.type = 'button';
    sampleBtn.onclick = () => {
      const curKiriage = state.kiriageMangan;
      const curSanma = state.isSanma;
      state = createSampleState();
      state.kiriageMangan = curKiriage;
      state.isSanma = curSanma;
      if (curSanma && state.seatWind === 'N') {
        state.seatWind = 'S';
        syncDealerFromSeat();
      }
      editTarget = null;
      visionWarnings = [];
      persist();
      render();
    };
    const clearBtn = el(doc, 'button', 'lab-chip-btn', '清空');
    clearBtn.type = 'button';
    clearBtn.onclick = () => {
      state.closed = [];
      state.melds = [];
      state.winTile = null;
      enforceOpenMeldRules();
      editTarget = { kind: 'add-closed' };
      visionWarnings = [];
      persist();
      render();
    };
    handActs.append(sortBtn, sampleBtn, clearBtn);
    s2Head.append(handActs);
    step2.append(s2Head);

    const handLabelRow = el(doc, 'div', 'lab-sub-lbl-row');
    handLabelRow.append(
      el(doc, 'span', 'lab-sub-lbl', `门前手牌（${state.closed.length}）`),
      el(doc, 'span', 'lab-sub-lbl', '和牌张'),
    );
    step2.append(handLabelRow);

    const closedAndWin = el(doc, 'div', 'lab-hand-editor-row');
    const closedRow = el(doc, 'div', 'lab-tile-row');
    state.closed.forEach((code, idx) => {
      const isEditing = editTarget?.kind === 'closed' && editTarget.index === idx;
      const btn = el(doc, 'button', `lab-tile-slot${isEditing ? ' is-editing' : ''}`);
      btn.type = 'button';
      btn.setAttribute('aria-label', `门前第 ${idx + 1} 张 ${tileInfo(code).text}`);
      const tEl = createTileEl(doc, code, { size: 'tile-sm' });
      if (isTileOverLimit(code, copyInfo) || (state.isSanma && isSanmaDropped(code))) {
        tEl.classList.add('tile-overlimit');
      }
      btn.append(tEl);
      btn.onclick = () => {
        editTarget = isEditing ? null : { kind: 'closed', index: idx };
        render();
      };
      closedRow.append(btn);
    });
    const addClosedBtn = el(
      doc,
      'button',
      `lab-add-tile-btn${editTarget?.kind === 'add-closed' ? ' is-editing' : ''}`,
      '+ 牌',
    );
    addClosedBtn.type = 'button';
    addClosedBtn.setAttribute('aria-label', '添加门前牌');
    addClosedBtn.onclick = () => {
      editTarget = editTarget?.kind === 'add-closed' ? null : { kind: 'add-closed' };
      render();
    };
    closedRow.append(addClosedBtn);

    const winBox = el(doc, 'div', 'lab-win-slot-wrap');
    const isWinEditing = editTarget?.kind === 'win';
    const winBtn = el(doc, 'button', `lab-win-slot${isWinEditing ? ' is-editing' : ''}`);
    winBtn.type = 'button';
    winBtn.setAttribute('aria-label', state.winTile ? `和牌张 ${tileInfo(state.winTile).text}` : '设置和牌张');
    if (state.winTile) {
      const wt = createTileEl(doc, state.winTile, { size: 'tile-sm', isDraw: true });
      if (isTileOverLimit(state.winTile, copyInfo) || (state.isSanma && isSanmaDropped(state.winTile))) {
        wt.classList.add('tile-overlimit');
      }
      winBtn.append(wt);
    } else {
      winBtn.append(el(doc, 'span', 'lab-win-empty', '+ 和牌'));
    }
    winBtn.onclick = () => {
      editTarget = isWinEditing ? null : { kind: 'win' };
      render();
    };
    winBox.append(winBtn);
    closedAndWin.append(closedRow, winBox);
    step2.append(closedAndWin);

    // Melds row
    const meldHead = el(doc, 'div', 'lab-sub-lbl-row lab-meld-bar-head');
    meldHead.append(el(doc, 'span', 'lab-sub-lbl', `副露（${state.melds.length}/4）`));
    const addMeldBtns = el(doc, 'div', 'lab-add-meld-group');
    for (const [val, lbl] of MELD_TYPES) {
      const btn = el(doc, 'button', 'lab-chip-btn', `+${lbl}`);
      btn.type = 'button';
      btn.disabled = state.melds.length >= 4 || (state.isSanma && val === 'chi');
      btn.onclick = () => {
        editTarget = { kind: 'add-meld', meldType: val };
        render();
      };
      addMeldBtns.append(btn);
    }
    meldHead.append(addMeldBtns);
    step2.append(meldHead);

    if (state.melds.length > 0) {
      const meldsRow = el(doc, 'div', 'lab-melds-row');
      state.melds.forEach((m, mIdx) => {
        meldsRow.append(renderMeldVisual(doc, m, mIdx, copyInfo));
      });
      step2.append(meldsRow);
    }

    if (overLimitItems.length > 0) {
      step2.append(
        el(doc, 'div', 'lab-overlimit-banner', `牌数超限告警：${overLimitItems.join('、')}（同种牌上限 4 张，赤五各 1 张）。`),
      );
    }

    if (editTarget) step2.append(renderKeyboard(doc));
    wrap.append(step2);

    // Step 3: Single-hand Context Capsules
    const step3 = el(doc, 'section', 'card lab-card');
    const s3Head = el(doc, 'div', 'lab-step-head');
    s3Head.append(el(doc, 'span', 'lab-step-num', '03'), el(doc, 'h3', '', '场况与宝牌'));
    const akaCount = estimateAkaInHand(state);
    s3Head.append(el(doc, 'span', 'lab-aka-pill tabular', `手牌赤宝 ×${akaCount}`));
    step3.append(s3Head);

    const openBlocked = hasOpenMelds();
    const row1 = el(doc, 'div', 'lab-capsule-row');
    for (const [lbl, active, onClick] of [
      ['庄家', state.isDealer, () => { state.isDealer = true; state.seatWind = 'E'; persist(); render(); }],
      ['闲家', !state.isDealer, () => {
        state.isDealer = false;
        if (state.seatWind === 'E') state.seatWind = 'S';
        persist();
        render();
      }],
    ]) {
      const b = el(doc, 'button', `pill lab-cap${active ? ' active' : ''}`, lbl);
      b.type = 'button';
      b.onclick = onClick;
      row1.append(b);
    }
    row1.append(el(doc, 'span', 'lab-cap-sep'));
    for (const [lbl, active, onClick] of [
      ['荣和', !state.isTsumo, () => { state.isTsumo = false; state.rinshan = false; persist(); render(); }],
      ['自摸', state.isTsumo, () => { state.isTsumo = true; state.chankan = false; persist(); render(); }],
    ]) {
      const b = el(doc, 'button', `pill lab-cap${active ? ' active' : ''}`, lbl);
      b.type = 'button';
      b.onclick = onClick;
      row1.append(b);
    }
    step3.append(row1);

    const row2 = el(doc, 'div', 'lab-capsule-row');
    const rBtn = el(doc, 'button', `pill lab-cap${state.riichi ? ' active' : ''}`, '立直');
    rBtn.type = 'button';
    rBtn.disabled = openBlocked;
    if (openBlocked) rBtn.title = '已有明副露，不可立直';
    rBtn.onclick = () => {
      state.riichi = !state.riichi;
      if (state.riichi) state.doubleRiichi = false;
      else state.ippatsu = false;
      persist();
      render();
    };
    const drBtn = el(doc, 'button', `pill lab-cap${state.doubleRiichi ? ' active' : ''}`, '两立直');
    drBtn.type = 'button';
    drBtn.disabled = openBlocked;
    drBtn.onclick = () => {
      state.doubleRiichi = !state.doubleRiichi;
      if (state.doubleRiichi) state.riichi = false;
      else state.ippatsu = false;
      persist();
      render();
    };
    const ipBtn = el(doc, 'button', `pill lab-cap${state.ippatsu ? ' active' : ''}`, '一发');
    ipBtn.type = 'button';
    ipBtn.disabled = openBlocked;
    ipBtn.onclick = () => {
      state.ippatsu = !state.ippatsu;
      if (state.ippatsu && !state.riichi && !state.doubleRiichi) state.riichi = true;
      persist();
      render();
    };
    row2.append(rBtn, drBtn, ipBtn);
    step3.append(row2);

    const windRow = el(doc, 'div', 'lab-wind-grid');
    const rwWrap = el(doc, 'div', 'lab-wind-group');
    rwWrap.append(el(doc, 'span', 'lab-sub-lbl', '场风'));
    const rwPills = el(doc, 'div', 'lab-wind-pills');
    for (const [val, lbl] of WIND_OPTIONS) {
      const b = el(doc, 'button', `pill lab-wind-btn${state.roundWind === val ? ' active' : ''}`, lbl);
      b.type = 'button';
      b.onclick = () => { state.roundWind = val; persist(); render(); };
      rwPills.append(b);
    }
    rwWrap.append(rwPills);

    const swWrap = el(doc, 'div', 'lab-wind-group');
    swWrap.append(el(doc, 'span', 'lab-sub-lbl', '自风'));
    const swPills = el(doc, 'div', 'lab-wind-pills');
    for (const [val, lbl] of WIND_OPTIONS) {
      if (state.isSanma && val === 'N') continue;
      const b = el(doc, 'button', `pill lab-wind-btn${state.seatWind === val ? ' active' : ''}`, lbl);
      b.type = 'button';
      b.onclick = () => {
        state.seatWind = val;
        syncDealerFromSeat();
        persist();
        render();
      };
      swPills.append(b);
    }
    swWrap.append(swPills);
    windRow.append(rwWrap, swWrap);
    step3.append(windRow);

    const steppers = el(doc, 'div', 'lab-stepper-grid');
    steppers.append(
      renderStepper(doc, '表宝牌', state.doraCount, 0, 12, v => { state.doraCount = v; persist(); render(); }),
      renderStepper(doc, '里宝牌', state.uradoraCount, 0, 12, v => { state.uradoraCount = v; persist(); render(); }, !(state.riichi || state.doubleRiichi)),
      renderStepper(doc, '本场', state.honba, 0, 8, v => { state.honba = v; persist(); render(); }),
    );
    if (state.isSanma) {
      steppers.append(
        renderStepper(doc, '拔北', state.kitaCount, 0, 4, v => { state.kitaCount = v; persist(); render(); }),
      );
    }
    step3.append(steppers);

    const extra = doc.createElement('details');
    extra.className = 'lab-extra-yaku';
    extra.open = extraOpen;
    extra.ontoggle = () => { extraOpen = extra.open; };
    extra.append(el(doc, 'summary', '', '特殊场况役与食断设置'));
    const extraRow = el(doc, 'div', 'lab-capsule-row lab-extra-row');
    const rsBtn = el(doc, 'button', `pill lab-cap${state.rinshan ? ' active' : ''}`, '岭上开花');
    rsBtn.type = 'button';
    rsBtn.disabled = !state.isTsumo;
    rsBtn.onclick = () => { state.rinshan = !state.rinshan; persist(); render(); };
    const htBtn = el(doc, 'button', `pill lab-cap${state.haitei ? ' active' : ''}`, state.isTsumo ? '海底摸月' : '河底捞鱼');
    htBtn.type = 'button';
    htBtn.onclick = () => { state.haitei = !state.haitei; persist(); render(); };
    const ckBtn = el(doc, 'button', `pill lab-cap${state.chankan ? ' active' : ''}`, '抢杠');
    ckBtn.type = 'button';
    ckBtn.disabled = state.isTsumo;
    ckBtn.onclick = () => { state.chankan = !state.chankan; persist(); render(); };
    const otBtn = el(doc, 'button', `pill lab-cap${state.openTanyao ? ' active' : ''}`, '食断（有）');
    otBtn.type = 'button';
    otBtn.onclick = () => { state.openTanyao = !state.openTanyao; persist(); render(); };
    extraRow.append(rsBtn, htBtn, ckBtn, otBtn);
    extra.append(extraRow);
    step3.append(extra);
    wrap.append(step3);

    // Step 4: Score Result & Breakdown Card
    const step4 = el(doc, 'section', 'card lab-card lab-result-card');
    const s4Head = el(doc, 'div', 'lab-step-head');
    s4Head.append(el(doc, 'span', 'lab-step-num', '04'), el(doc, 'h3', '', '点数与符番拆解'));
    s4Head.append(
      el(doc, 'span', 'lab-rule-tag', `${state.isSanma ? '三麻' : '四麻'} · ${state.kiriageMangan ? '切上满贯' : '非切上'}`),
    );
    step4.append(s4Head);

    const evalRes = evaluateCurrent();
    if (!evalRes.ok) {
      step4.append(el(doc, 'div', 'lab-result-empty', evalRes.reason));
    } else {
      const r = evalRes.result;
      const sc = r.score;
      const isKiriageHit = state.kiriageMangan && r.han < 5 && r.fu * (2 ** (r.han + 2)) === 1920;

      const hero = el(doc, 'div', 'score-result-hero');
      const heroTop = el(doc, 'div', 'score-hero-top');
      const hanFuText = r.yakumanCount >= 1
        ? sc.limit
        : `${r.han} 番 ${r.fu} 符`;
      heroTop.append(el(doc, 'span', 'score-han-fu tabular', hanFuText));
      if (sc.limit && r.yakumanCount === 0) {
        heroTop.append(el(doc, 'span', 'score-limit-badge', isKiriageHit ? `${sc.limit} · 切上` : sc.limit));
      }
      hero.append(heroTop);
      hero.append(el(doc, 'div', 'score-big-pts tabular', formatPointHeadline(sc)));

      const subParts = [];
      subParts.push(state.isDealer ? '庄家' : '闲家');
      subParts.push(state.isTsumo ? '自摸' : '荣和');
      if (state.isTsumo) {
        subParts.push(`合计实收 ${sc.total.toLocaleString()} 点`);
        if (state.isSanma) subParts.push('含三麻自摸损');
      }
      if (state.honba > 0) {
        subParts.push(`${state.honba}本场 +${sc.honbaBonus} 点`);
      }
      hero.append(el(doc, 'small', 'score-hero-sub tabular', subParts.join(' · ')));
      step4.append(hero);

      // Yaku list
      const yakuBox = el(doc, 'div', 'lab-breakdown-block');
      yakuBox.append(el(doc, 'h4', 'lab-block-title', '成立役种'));
      const yList = el(doc, 'div', 'yaku-breakdown-list');
      for (const y of (r.yakuBreakdown || r.yakuList || [])) {
        const yRow = el(doc, 'div', 'yaku-row');
        yRow.append(
          el(doc, 'span', 'yaku-name', y.name),
          el(doc, 'span', `yaku-han tabular${y.isYakuman ? ' is-yakuman' : ''}`, y.isYakuman ? (y.han > 13 ? `${Math.round(y.han / 13)}倍役满` : '役满') : `${y.han} 番`),
        );
        yList.append(yRow);
      }
      yakuBox.append(yList);
      step4.append(yakuBox);

      // Fu breakdown
      const fuBox = el(doc, 'div', 'lab-breakdown-block');
      fuBox.append(el(doc, 'h4', 'lab-block-title', '逐项符数拆解'));
      const fuFormula = el(doc, 'div', 'fu-formula-box tabular');
      const chips = el(doc, 'div', 'fu-chips-row');
      for (const item of r.fuBreakdown || []) {
        chips.append(el(doc, 'span', 'fu-chip', `${item.label} ${item.fu}`));
      }
      fuFormula.append(chips);
      const sumText = r.yakumanCount >= 1
        ? '役满牌型固定不计符'
        : r.rawFu === r.fu
          ? `合计 ${r.fu} 符（固定/整十）`
          : `原始 ${r.rawFu} 符 → 进位 ${r.fu} 符`;
      fuFormula.append(el(doc, 'div', 'fu-sum-line', sumText));
      fuBox.append(fuFormula);
      step4.append(fuBox);
    }
    wrap.append(step4);

    container.append(wrap);
  }

  return {
    show() {
      mounted = true;
      render();
    },
    isMounted() {
      return mounted;
    },
    refresh() {
      if (mounted) render();
    },
  };
}
