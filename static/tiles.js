// Pure ES module for rendering MIT SVG mahjong tiles, dora wall, same-tile highlight, and Chinese action text (Node-compatible).
export const WINDS = ['东', '南', '西', '北'];

const HONOR_TEXT = {
  E: '东',
  S: '南',
  W: '西',
  N: '北',
  P: '白',
  F: '发',
  C: '中',
};

const HONOR_SVG = {
  E: 'Ton.svg',
  S: 'Nan.svg',
  W: 'Shaa.svg',
  N: 'Pei.svg',
  P: 'Haku.svg',
  F: 'Hatsu.svg',
  C: 'Chun.svg',
};

const SUIT_LABEL = {
  m: '万',
  p: '筒',
  s: '索',
};

const SUIT_SVG = {
  m: 'Man',
  p: 'Pin',
  s: 'Sou',
};

const WIND_CYCLE = { E: 'S', S: 'W', W: 'N', N: 'E' };
const DRAGON_CYCLE = { P: 'F', F: 'C', C: 'P' };

export function deakaTile(code) {
  if (typeof code !== 'string' || !code) return '';
  const trimmed = code.trim();
  const tenhouRed = trimmed.match(/^0([mps])$/);
  if (tenhouRed) return `5${tenhouRed[1]}`;
  return trimmed.endsWith('r') ? trimmed.slice(0, -1) : trimmed;
}

export function tileInfo(code) {
  if (typeof code !== 'string' || !code) {
    return { code: '', baseCode: '', text: '?', suit: 'unknown', rank: '', suitLabel: '', red: false };
  }
  const trimmed = code.trim();
  const tenhouRed = trimmed.match(/^0([mps])$/);
  if (tenhouRed) {
    const suit = tenhouRed[1];
    return {
      code: `5${suit}r`,
      baseCode: `5${suit}`,
      text: `赤5${SUIT_LABEL[suit]}`,
      rank: '5',
      suitLabel: SUIT_LABEL[suit],
      suit,
      red: true,
    };
  }
  const num = trimmed.match(/^([1-9])([mps])(r?)$/);
  if (num) {
    const [, rank, suit, redFlag] = num;
    const red = redFlag === 'r';
    return {
      code: trimmed,
      baseCode: `${rank}${suit}`,
      text: `${red ? '赤' : ''}${rank}${SUIT_LABEL[suit]}`,
      rank,
      suitLabel: SUIT_LABEL[suit],
      suit,
      red,
    };
  }
  if (Object.hasOwn(HONOR_TEXT, trimmed)) {
    return {
      code: trimmed,
      baseCode: trimmed,
      text: HONOR_TEXT[trimmed],
      rank: HONOR_TEXT[trimmed],
      suitLabel: '',
      suit: trimmed === 'F' ? 'green' : trimmed === 'C' ? 'red-dragon' : trimmed === 'P' ? 'white' : 'z',
      red: false,
    };
  }
  return { code: trimmed, baseCode: trimmed, text: trimmed, rank: trimmed, suitLabel: '', suit: 'unknown', red: false };
}

export function tileSvgName(code) {
  if (code === 'back') return 'Back.svg';
  if (code === 'front') return 'Front.svg';
  const info = tileInfo(code);
  if (Object.hasOwn(HONOR_SVG, info.code)) return HONOR_SVG[info.code];
  const num = info.baseCode.match(/^([1-9])([mps])$/);
  if (num) {
    const [, rank, suit] = num;
    return info.red ? `${SUIT_SVG[suit]}${rank}-Dora.svg` : `${SUIT_SVG[suit]}${rank}.svg`;
  }
  return '';
}

export const TILE_SPRITE_COLS = 10;
export const TILE_SPRITE_CELL_W = 120;
export const TILE_SPRITE_CELL_H = 160;
export const TILE_SPRITE_URL = '/static/tiles_png/tiles_sprite.png?v=26';

// Strictly matches Python sorted(Path("static/tiles").glob("*.svg"), key=lambda p: p.name)
export const TILE_SPRITE_NAMES = [
  'Back.svg', 'Chun.svg', 'Front.svg', 'Haku.svg', 'Hatsu.svg',
  'Man1.svg', 'Man2.svg', 'Man3.svg', 'Man4.svg', 'Man5-Dora.svg',
  'Man5.svg', 'Man6.svg', 'Man7.svg', 'Man8.svg', 'Man9.svg',
  'Nan.svg', 'Pei.svg',
  'Pin1.svg', 'Pin2.svg', 'Pin3.svg', 'Pin4.svg', 'Pin5-Dora.svg',
  'Pin5.svg', 'Pin6.svg', 'Pin7.svg', 'Pin8.svg', 'Pin9.svg',
  'Shaa.svg',
  'Sou1.svg', 'Sou2.svg', 'Sou3.svg', 'Sou4.svg', 'Sou5-Dora.svg',
  'Sou5.svg', 'Sou6.svg', 'Sou7.svg', 'Sou8.svg', 'Sou9.svg',
  'Ton.svg',
];

export const TILE_SPRITE_INDEX = Object.fromEntries(
  TILE_SPRITE_NAMES.map((name, idx) => [name, idx])
);

export function tileSpriteSlot(code) {
  const name = code === 'back' ? 'Back.svg' : code === 'front' ? 'Front.svg' : tileSvgName(code);
  const idx = Object.hasOwn(TILE_SPRITE_INDEX, name) ? TILE_SPRITE_INDEX[name] : -1;
  if (idx < 0) return null;
  const col = idx % TILE_SPRITE_COLS;
  const row = Math.floor(idx / TILE_SPRITE_COLS);
  return {
    index: idx,
    col,
    row,
    sx: col * TILE_SPRITE_CELL_W,
    sy: row * TILE_SPRITE_CELL_H,
    sw: TILE_SPRITE_CELL_W,
    sh: TILE_SPRITE_CELL_H,
  };
}

let _spriteImg = null;
let _spriteReady = false;
const _spriteQueue = [];

function _drawSpriteToCanvas(canvas, slot) {
  if (!canvas || !slot || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx || !_spriteImg) return;
  ctx.drawImage(_spriteImg, slot.sx, slot.sy, slot.sw, slot.sh, 0, 0, TILE_SPRITE_CELL_W, TILE_SPRITE_CELL_H);
}

function _ensureSpriteCanvas(canvas, slot) {
  if (!canvas || !slot || typeof Image === 'undefined') return;
  if (_spriteReady && _spriteImg) {
    _drawSpriteToCanvas(canvas, slot);
    return;
  }
  _spriteQueue.push({ canvas, slot });
  if (_spriteImg) return;
  const img = new Image();
  _spriteImg = img;
  img.onload = () => {
    _spriteReady = true;
    while (_spriteQueue.length) {
      const item = _spriteQueue.shift();
      _drawSpriteToCanvas(item.canvas, item.slot);
    }
  };
  img.onerror = () => {
    _spriteImg = null;
    _spriteReady = false;
  };
  img.src = TILE_SPRITE_URL;
}

export function tilePngName(code) {
  const svg = tileSvgName(code);
  return svg ? svg.replace(/\.svg$/i, '.png') : '';
}

// Riichi dora indicator -> actual dora tile (3p wraps 1m<->9m; 4p wraps 9->1).
export function doraFromIndicator(code, is3p = false) {
  const base = deakaTile(code);
  if (is3p && base === '1m') return '9m';
  if (is3p && base === '9m') return '1m';
  const num = base.match(/^([1-9])([mps])$/);
  if (num) {
    const rank = Number(num[1]);
    return `${rank === 9 ? 1 : rank + 1}${num[2]}`;
  }
  if (Object.hasOwn(WIND_CYCLE, base)) return WIND_CYCLE[base];
  if (Object.hasOwn(DRAGON_CYCLE, base)) return DRAGON_CYCLE[base];
  return '';
}

export function doraSetFromIndicators(indicators, is3p = false) {
  const set = new Set();
  for (const ind of indicators || []) {
    const dora = doraFromIndicator(ind, is3p);
    if (dora) set.add(dora);
  }
  return set;
}

const SORT_SUIT_ORDER = { m: 0, p: 9, s: 18 };
const SORT_HONOR_ORDER = { E: 27, S: 28, W: 29, N: 30, P: 31, F: 32, C: 33 };

function sortTileKey(code) {
  const info = tileInfo(code);
  const num = info.baseCode.match(/^([1-9])([mps])$/);
  let baseIdx = 99;
  if (num) baseIdx = SORT_SUIT_ORDER[num[2]] + Number(num[1]) - 1;
  else if (Object.hasOwn(SORT_HONOR_ORDER, info.baseCode)) baseIdx = SORT_HONOR_ORDER[info.baseCode];
  return [baseIdx, info.red ? 1 : 0, info.code];
}

// Standard mahjong hand sort (man -> pin -> sou -> honors, red 5 right after normal 5).
// When keepLastSeparate=true, keeps the rightmost drawn tile separated at the end.
export function sortHandTiles(tiles, keepLastSeparate = false) {
  if (!Array.isArray(tiles)) return [];
  const copy = tiles.map(t => tileInfo(t).code || t);
  const cmp = (a, b) => {
    const ka = sortTileKey(a);
    const kb = sortTileKey(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] - kb[1];
    return String(ka[2]).localeCompare(String(kb[2]));
  };
  if (keepLastSeparate && copy.length >= 2) {
    const last = copy.pop();
    copy.sort(cmp);
    copy.push(last);
    return copy;
  }
  copy.sort(cmp);
  return copy;
}

export function formatTileText(code) {
  return tileInfo(code).text;
}

export function formatAction(action) {
  if (!action || typeof action !== 'object') return '—';
  const pai = action.pai ? formatTileText(action.pai) : '';
  const consumed = Array.isArray(action.consumed)
    ? action.consumed.map(formatTileText).join('')
    : '';
  switch (action.type) {
    case 'dahai':
      return `${action.tsumogiri ? '摸切 ' : '切 '}${pai}`;
    case 'reach':
      return '立直';
    case 'reach_dahai':
      return `立直切 ${pai}`;
    case 'chi':
      return consumed ? `吃 ${pai}(${consumed})` : `吃 ${pai}`;
    case 'pon':
      return consumed ? `碰 ${pai}(${consumed})` : `碰 ${pai}`;
    case 'daiminkan':
      return `大明杠 ${pai}`;
    case 'kakan':
      return `加杠 ${pai}`;
    case 'ankan':
      return `暗杠 ${pai || consumed}`;
    case 'kita':
      return '拔北';
    case 'hora':
      return '和牌';
    case 'ryukyoku':
      return '九种九牌流局';
    case 'none':
      return '跳过 / 过';
    default:
      return action.type || '—';
  }
}

export function createTileEl(doc, code, optsOrClass = '') {
  const opts = typeof optsOrClass === 'string' ? { extraClass: optsOrClass } : (optsOrClass || {});
  const info = tileInfo(code);
  const svg = tileSvgName(info.code);
  const classes = ['tile'];
  if (info.suit) classes.push(`tile-${info.suit}`);
  if (info.red) classes.push('tile-red');
  if (opts.isDora) classes.push('tile-dora');
  if (opts.isDraw) classes.push('tile-draw');
  if (opts.isSideways) classes.push('tile-sideways');
  if (opts.size) classes.push(opts.size);
  if (opts.extraClass) classes.push(opts.extraClass);

  const el = doc.createElement('span');
  el.className = classes.join(' ');
  if (info.baseCode) el.setAttribute('data-tile-key', info.baseCode);

  const hasDangerProb = typeof opts.dangerProb === 'number' && Number.isFinite(opts.dangerProb) && opts.dangerProb >= 0;
  const resolvedTier = opts.dangerLevel
    || (hasDangerProb ? (opts.dangerProb >= 0.14 ? 'high' : opts.dangerProb >= 0.05 ? 'mid' : 'low') : null);

  const ariaParts = [opts.isDora ? `${info.text}（宝牌）` : info.text];
  if (opts.isSideways) ariaParts.push('（立直宣言）');
  const titleParts = [opts.isDora ? `${info.text} · 宝牌` : info.text];
  if (opts.isSideways) titleParts.push('立直宣言');
  if (hasDangerProb) titleParts.push(`即铳危度 ${(opts.dangerProb * 100).toFixed(1)}%`);

  el.setAttribute('aria-label', ariaParts.join(''));
  el.title = titleParts.join(' · ');

  const slot = tileSpriteSlot(info.code);
  if (slot) {
    const canvas = doc.createElement('canvas');
    canvas.className = 'tile-canvas';
    canvas.width = TILE_SPRITE_CELL_W;
    canvas.height = TILE_SPRITE_CELL_H;
    canvas.setAttribute('aria-hidden', 'true');
    el.append(canvas);
    _ensureSpriteCanvas(canvas, slot);
  } else {
    const top = doc.createElement('b');
    top.textContent = info.rank || info.text;
    el.append(top);
  }

  if (resolvedTier) {
    el.dataset.dangerTier = resolvedTier;
    const bar = doc.createElement('i');
    bar.className = `tile-danger-bar danger-${resolvedTier}`;
    bar.setAttribute('aria-hidden', 'true');
    el.append(bar);
  }
  return el;
}

export function createTileBackEl(doc, extraClass = '') {
  const el = doc.createElement('span');
  el.className = `tile tile-back${extraClass ? ' ' + extraClass : ''}`;
  el.setAttribute('aria-label', '牌背');
  const slot = tileSpriteSlot('back');
  const canvas = doc.createElement('canvas');
  canvas.className = 'tile-canvas';
  canvas.width = TILE_SPRITE_CELL_W;
  canvas.height = TILE_SPRITE_CELL_H;
  canvas.setAttribute('aria-hidden', 'true');
  el.append(canvas);
  _ensureSpriteCanvas(canvas, slot);
  return el;
}

// Xpilot-style 5-slot dead wall: [Back, ...indicators (up to 4), ...Back to 5 slots].
export function renderDoraWall(doc, indicators = [], sizeClass = 'tile-sm') {
  const wrap = doc.createElement('div');
  wrap.className = 'dora-wall';
  wrap.setAttribute('aria-label', '宝牌指示牌');
  const list = Array.isArray(indicators) ? indicators.filter(Boolean).slice(0, 4) : [];
  wrap.append(createTileBackEl(doc, sizeClass));
  for (const ind of list) {
    wrap.append(createTileEl(doc, ind, { extraClass: `tile-indicator ${sizeClass}` }));
  }
  const remain = Math.max(0, 4 - list.length);
  for (let i = 0; i < remain; i += 1) {
    wrap.append(createTileBackEl(doc, sizeClass));
  }
  return wrap;
}

// Highlight matching tiles (rivers, melds, dora wall) when hovering/tapping a hand tile.
export function bindSameTileHighlight(rootEl, handEl) {
  if (!rootEl || !handEl) return () => {};
  let activeKey = null;
  const clear = () => {
    activeKey = null;
    rootEl.querySelectorAll('.tile.same-hi').forEach(el => el.classList.remove('same-hi'));
  };
  const apply = key => {
    if (!key) {
      clear();
      return;
    }
    if (key === activeKey) return;
    clear();
    activeKey = key;
    const selector = `.river-tiles .tile[data-tile-key="${key}"], .dora-wall .tile[data-tile-key="${key}"], .fuuro-row .tile[data-tile-key="${key}"]`;
    rootEl.querySelectorAll(selector).forEach(el => el.classList.add('same-hi'));
  };
  const onOver = e => {
    const tile = e.target?.closest?.('.tile[data-tile-key]');
    if (tile && handEl.contains(tile)) apply(tile.getAttribute('data-tile-key'));
  };
  const onClick = e => {
    const tile = e.target?.closest?.('.tile[data-tile-key]');
    if (tile && handEl.contains(tile)) {
      const key = tile.getAttribute('data-tile-key');
      if (key === activeKey) clear();
      else apply(key);
    }
  };
  handEl.addEventListener('mouseover', onOver);
  handEl.addEventListener('focusin', onOver);
  handEl.addEventListener('click', onClick);
  handEl.addEventListener('mouseleave', clear);
  return () => {
    clear();
    handEl.removeEventListener('mouseover', onOver);
    handEl.removeEventListener('focusin', onOver);
    handEl.removeEventListener('click', onClick);
    handEl.removeEventListener('mouseleave', clear);
  };
}
