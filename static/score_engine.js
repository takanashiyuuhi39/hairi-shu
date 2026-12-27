// Pure ES module for Mahjong Soul standard scoring (non-kiriage mangan), answer parsing,
// fu/han drills, and self-consistent winning-hand scenario generation.
import { TILE_CODES, isRedTile, normalizeTile, tileToIndex } from './heqie_engine.js';
import { doraFromIndicator } from './tiles.js';

const WIND_LABELS = { E: '东', S: '南', W: '西', N: '北' };
const WIND_INDEX = { E: 27, S: 28, W: 29, N: 30 };
const DRAGON_INDEX = [31, 32, 33];
const YAOCHU_LIST = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
const YAOCHU_SET = new Set(YAOCHU_LIST);
const GREEN_SET = new Set([19, 20, 21, 23, 25, 32]); // 2s, 3s, 4s, 6s, 8s, F

function yakumanLimitLabel(count) {
  if (count === 1) return '役满';
  if (count === 2) return '两倍役满';
  if (count === 3) return '三倍役满';
  if (count === 4) return '四倍役满';
  if (count === 5) return '五倍役满';
  if (count === 6) return '六倍役满';
  return `${count}倍役满`;
}

function ceil10(n) {
  return Math.ceil(n / 10) * 10;
}

function ceil100(n) {
  return Math.ceil(n / 100) * 100;
}

export function calculateMajsoulScore({
  han,
  fu = 30,
  isDealer = false,
  isTsumo = false,
  honba = 0,
  kiriageMangan = false,
  isSanma = false,
  yakumanCount = 0,
}) {
  if (!Number.isInteger(yakumanCount) || yakumanCount < 0) throw new Error('役满倍数不合法');
  if (yakumanCount === 0 && (!Number.isInteger(han) || han < 1)) throw new Error('番数必须为正整数');
  if (!Number.isInteger(fu) || fu < 20) throw new Error('符数不合法');
  if (!Number.isInteger(honba) || honba < 0) throw new Error('本场数必须为非负整数');

  let base;
  let limit = '';
  if (yakumanCount >= 1) {
    base = 8000 * yakumanCount;
    limit = yakumanLimitLabel(yakumanCount);
  } else if (han >= 13) {
    base = 8000;
    limit = '役满';
  } else if (han >= 11) {
    base = 6000;
    limit = '三倍满';
  } else if (han >= 8) {
    base = 4000;
    limit = '倍满';
  } else if (han >= 6) {
    base = 3000;
    limit = '跳满';
  } else if (han === 5) {
    base = 2000;
    limit = '满贯';
  } else {
    // Non-kiriage mangan (default): 30fu 4han / 60fu 3han -> rawBase = 1920 < 2000 -> 7700 / 11600.
    // Kiriage mangan: rawBase === 1920 rounds up to base 2000 -> 8000 / 12000.
    const rawBase = fu * (2 ** (han + 2));
    if (rawBase >= 2000 || (kiriageMangan && rawBase === 1920)) {
      base = 2000;
      limit = '满贯';
    } else {
      base = rawBase;
    }
  }

  const honbaBonusRon = honba * (isSanma ? 200 : 300);
  if (isDealer && !isTsumo) {
    const baseRon = ceil100(base * 6);
    const ron = baseRon + honbaBonusRon;
    return {
      base,
      limit,
      ron,
      total: ron,
      display: String(ron),
      baseDisplay: String(baseRon),
      honba,
      honbaBonus: honbaBonusRon,
      isSanma: Boolean(isSanma),
      kiriageMangan: Boolean(kiriageMangan),
      yakumanCount,
    };
  }
  if (!isDealer && !isTsumo) {
    const baseRon = ceil100(base * 4);
    const ron = baseRon + honbaBonusRon;
    return {
      base,
      limit,
      ron,
      total: ron,
      display: String(ron),
      baseDisplay: String(baseRon),
      honba,
      honbaBonus: honbaBonusRon,
      isSanma: Boolean(isSanma),
      kiriageMangan: Boolean(kiriageMangan),
      yakumanCount,
    };
  }
  if (isDealer && isTsumo) {
    const baseAll = ceil100(base * 2);
    const all = baseAll + honba * 100;
    const payers = isSanma ? 2 : 3;
    return {
      base,
      limit,
      all,
      total: all * payers,
      display: `${all} ALL`,
      baseDisplay: `${baseAll} ALL`,
      honba,
      honbaBonus: honba * 100 * payers,
      isSanma: Boolean(isSanma),
      kiriageMangan: Boolean(kiriageMangan),
      yakumanCount,
    };
  }
  const baseKo = ceil100(base);
  const baseOya = ceil100(base * 2);
  const ko = baseKo + honba * 100;
  const oya = baseOya + honba * 100;
  const honbaBonusTsumo = honba * 100 * (isSanma ? 2 : 3);
  return {
    base,
    limit,
    ko,
    oya,
    total: isSanma ? (ko + oya) : (ko * 2 + oya),
    display: `${ko}/${oya}`,
    baseDisplay: `${baseKo}/${baseOya}`,
    honba,
    honbaBonus: honbaBonusTsumo,
    isSanma: Boolean(isSanma),
    kiriageMangan: Boolean(kiriageMangan),
    yakumanCount,
  };
}

export function validateFuHanCombo({ han, fu = 30, isTsumo = false }) {
  if (!Number.isInteger(han) || han < 1) {
    return { valid: false, reason: '番数必须为正整数。', ignoreFu: false };
  }
  if (han >= 5) {
    return { valid: true, reason: '5番及以上直接按满贯档位计分，无需算符。', ignoreFu: true };
  }
  if (fu === 20) {
    if (!isTsumo) {
      return { valid: false, reason: '20符仅适用于平和自摸（2番起）；荣和最低为30符（七对子25符）。', ignoreFu: false };
    }
    if (han === 1) {
      return { valid: false, reason: '平和自摸至少为2番（平和1番+门清自摸1番），不存在1番20符。', ignoreFu: false };
    }
  }
  if (fu === 25) {
    if (han === 1) {
      return { valid: false, reason: '25符为七对子专用（至少2番），不存在1番25符。', ignoreFu: false };
    }
    if (han === 2 && isTsumo) {
      return { valid: false, reason: '七对子自摸至少3番（七对子2番+门清自摸1番），2番25符仅限荣和。', ignoreFu: false };
    }
  }
  if (fu === 110 && han === 1 && isTsumo) {
    return { valid: false, reason: '门清自摸本身已计1番，且常规牌型难以凑出1番110符自摸。', ignoreFu: false };
  }
  return { valid: true, reason: '', ignoreFu: false };
}

export function buildMajsoulScoreTable({ isDealer = false } = {}) {
  const hans = [1, 2, 3, 4];
  const fus = [20, 25, 30, 40, 50, 60, 70];
  const rows = fus.map(fu => ({
    fu,
    cells: hans.map(han => {
      const ronValid = validateFuHanCombo({ han, fu, isTsumo: false }).valid;
      const tsumoValid = validateFuHanCombo({ han, fu, isTsumo: true }).valid;
      const ron = ronValid ? calculateMajsoulScore({ han, fu, isDealer, isTsumo: false }) : null;
      const tsumo = tsumoValid ? calculateMajsoulScore({ han, fu, isDealer, isTsumo: true }) : null;
      return {
        han,
        fu,
        ron,
        tsumo,
        nonKiriage: (fu === 30 && han === 4) || (fu === 60 && han === 3),
        isMangan: Boolean((ron && ron.limit === '满贯') || (tsumo && tsumo.limit === '满贯')),
      };
    }),
  }));

  const limitSpecs = [
    [5, '满贯', '5番'],
    [6, '跳满', '6–7番'],
    [8, '倍满', '8–10番'],
    [11, '三倍满', '11–12番'],
    [13, '役满', '13番+'],
  ];
  const limits = limitSpecs.map(([han, name, range]) => ({
    han,
    name,
    range,
    ron: calculateMajsoulScore({ han, fu: 30, isDealer, isTsumo: false }),
    tsumo: calculateMajsoulScore({ han, fu: 30, isDealer, isTsumo: true }),
  }));

  return { isDealer, hans, rows, limits };
}

const LIMIT_HAN = {
  mangan: 5,
  haneman: 6,
  baiman: 8,
  sanbaiman: 11,
  yakuman: 13,
};

export function limitScorePreset(limitKey, { isDealer = false, isTsumo = false } = {}) {
  const han = LIMIT_HAN[limitKey];
  if (!han) return '';
  const res = calculateMajsoulScore({ han, fu: 30, isDealer, isTsumo });
  if (isDealer && isTsumo) return `${res.all} ALL`;
  if (!isDealer && isTsumo) return `${res.ko}/${res.oya}`;
  return String(res.ron);
}

function toHalfWidth(str) {
  return String(str || '').replace(/[\uFF01-\uFF5E]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)
  ).replace(/\u3000/g, ' ');
}

export function checkScoreAnswer(input, expectedScore, { isDealer = false, isTsumo = false } = {}) {
  const clean = toHalfWidth(input)
    .trim()
    .toUpperCase()
    .replace(/点数?|PTS?|分/g, '')
    .trim();
  if (!clean) return false;

  if (isDealer && isTsumo) {
    // Accept both "2000" and "2000ALL" / "2000 ALL" / "2000全".
    const m = clean.match(/^(\d+)(?:\s*(?:ALL|全))?$/);
    if (!m) return false;
    return Number(m[1]) === expectedScore.all;
  }
  if (!isDealer && isTsumo) {
    // Accept "1000/2000", "1000-2000", or space-separated "1000 2000".
    const parts = clean.split(/[\/\-\s,]+/).filter(Boolean);
    if (parts.length !== 2 || !parts.every(p => /^\d+$/.test(p))) return false;
    return Number(parts[0]) === expectedScore.ko && Number(parts[1]) === expectedScore.oya;
  }
  if (!/^\d+$/.test(clean)) return false;
  return Number(clean) === expectedScore.ron;
}

const VALID_FU_HAN_POOL = [
  // 20fu: pinfu tsumo only (2-4 han)
  { han: 2, fu: 20, tsumoOnly: true, w: 3 },
  { han: 3, fu: 20, tsumoOnly: true, w: 3 },
  { han: 4, fu: 20, tsumoOnly: true, w: 2 },
  // 25fu: chiitoitsu (2 han ron only, 3-4 han both)
  { han: 2, fu: 25, ronOnly: true, w: 3 },
  { han: 3, fu: 25, w: 3 },
  { han: 4, fu: 25, w: 2 },
  // 30fu (most common, includes non-kiriage 30fu 4han!)
  { han: 1, fu: 30, w: 3 },
  { han: 2, fu: 30, w: 4 },
  { han: 3, fu: 30, w: 4 },
  { han: 4, fu: 30, w: 5 },
  // 40fu
  { han: 1, fu: 40, w: 3 },
  { han: 2, fu: 40, w: 4 },
  { han: 3, fu: 40, w: 4 },
  { han: 4, fu: 40, w: 2 },
  // 50fu
  { han: 1, fu: 50, w: 2 },
  { han: 2, fu: 50, w: 3 },
  { han: 3, fu: 50, w: 3 },
  // 60fu (includes non-kiriage 60fu 3han!)
  { han: 1, fu: 60, w: 2 },
  { han: 2, fu: 60, w: 2 },
  { han: 3, fu: 60, w: 4 },
  // 70-110fu
  { han: 1, fu: 70, w: 1 },
  { han: 2, fu: 70, w: 2 },
  { han: 3, fu: 70, w: 2 },
  { han: 2, fu: 80, w: 1 },
  { han: 2, fu: 90, w: 1 },
  { han: 2, fu: 100, w: 1 },
  { han: 2, fu: 110, w: 1 },
  // Limit hands
  { han: 5, fu: 30, w: 2 },
  { han: 6, fu: 30, w: 2 },
  { han: 7, fu: 30, w: 1 },
  { han: 8, fu: 30, w: 2 },
  { han: 11, fu: 30, w: 1 },
  { han: 13, fu: 30, w: 1 },
];

export function generateFuHanPuzzle(rng = Math.random) {
  const totalW = VALID_FU_HAN_POOL.reduce((s, x) => s + x.w, 0);
  let pick = rng() * totalW;
  let item = VALID_FU_HAN_POOL[0];
  for (const row of VALID_FU_HAN_POOL) {
    pick -= row.w;
    if (pick <= 0) {
      item = row;
      break;
    }
  }
  const isDealer = rng() < 0.35;
  const isTsumo = item.tsumoOnly ? true : item.ronOnly ? false : rng() < 0.45;
  const score = calculateMajsoulScore({ han: item.han, fu: item.fu, isDealer, isTsumo });
  return {
    kind: 'fuhan',
    han: item.han,
    fu: item.fu,
    isDealer,
    isTsumo,
    score,
  };
}

function isSimple(idx) {
  return idx >= 0 && idx < 27 && idx % 9 >= 1 && idx % 9 <= 7;
}

function isTerminal(idx) {
  return idx >= 0 && idx < 27 && (idx % 9 === 0 || idx % 9 === 8);
}

function isHonor(idx) {
  return idx >= 27 && idx < 34;
}

function suitOf(idx) {
  if (idx < 9) return 0;
  if (idx < 18) return 1;
  if (idx < 27) return 2;
  return 3;
}

function findClosedDecompositions(counts, needMelds, limit = 8) {
  const results = [];
  const work = counts.slice();

  function dfs(idx, melds, pair) {
    if (results.length >= limit) return;
    if (melds.length === needMelds) {
      results.push({ pair, melds: melds.slice() });
      return;
    }
    while (idx < 34 && work[idx] === 0) idx += 1;
    if (idx >= 34) return;
    if (work[idx] >= 3) {
      work[idx] -= 3;
      melds.push({ type: 'koutsu', tiles: [idx, idx, idx], open: false });
      dfs(idx, melds, pair);
      melds.pop();
      work[idx] += 3;
    }
    if (idx < 27 && idx % 9 <= 6 && work[idx] > 0 && work[idx + 1] > 0 && work[idx + 2] > 0) {
      work[idx] -= 1;
      work[idx + 1] -= 1;
      work[idx + 2] -= 1;
      melds.push({ type: 'shuntsu', tiles: [idx, idx + 1, idx + 2], open: false });
      dfs(idx, melds, pair);
      melds.pop();
      work[idx] += 1;
      work[idx + 1] += 1;
      work[idx + 2] += 1;
    }
  }

  for (let p = 0; p < 34; p += 1) {
    if (work[p] >= 2) {
      work[p] -= 2;
      dfs(0, [], p);
      work[p] += 2;
      if (results.length >= limit) break;
    }
  }
  return results;
}

function isYakuhaiIndex(idx, roundWind, seatWind) {
  if (DRAGON_INDEX.includes(idx)) return 1;
  let han = 0;
  if (idx === WIND_INDEX[roundWind]) han += 1;
  if (idx === WIND_INDEX[seatWind]) han += 1;
  return han;
}

function waitOptionsForDecomp(closedMelds, pair, winIdx) {
  const opts = [];
  if (pair === winIdx) opts.push({ kind: 'tanki', fu: 2, isRyanmen: false, closedIndex: -1 });
  closedMelds.forEach((m, i) => {
    if (m.type === 'koutsu' && m.tiles[0] === winIdx) {
      opts.push({ kind: 'shanpon', fu: 0, isRyanmen: false, closedIndex: i });
    } else if (m.type === 'shuntsu') {
      const [a, b, c] = m.tiles;
      if (winIdx === b) opts.push({ kind: 'kanchan', fu: 2, isRyanmen: false, closedIndex: i });
      else if ((winIdx === a && c % 9 === 8) || (winIdx === c && a % 9 === 0)) {
        opts.push({ kind: 'penchan', fu: 2, isRyanmen: false, closedIndex: i });
      } else if (winIdx === a || winIdx === c) {
        opts.push({ kind: 'ryanmen', fu: 0, isRyanmen: true, closedIndex: i });
      }
    }
  });
  return opts;
}

function countDora(allCodes, { doraIndicators = [], doraCount = null, akaCount = null, isSanma = false } = {}) {
  let dora = 0;
  if (Number.isInteger(doraCount) && doraCount >= 0) {
    dora = doraCount;
  } else if (Array.isArray(doraIndicators) && doraIndicators.length > 0) {
    const targetCounts = new Map();
    for (const ind of doraIndicators) {
      if (!ind) continue;
      const target = doraFromIndicator(ind, isSanma);
      const tIdx = target ? tileToIndex(target) : -1;
      if (tIdx >= 0) targetCounts.set(tIdx, (targetCounts.get(tIdx) || 0) + 1);
    }
    for (const raw of allCodes) {
      const tIdx = tileToIndex(normalizeTile(raw));
      if (targetCounts.has(tIdx)) dora += targetCounts.get(tIdx);
    }
  }
  let aka = 0;
  if (Number.isInteger(akaCount) && akaCount >= 0) {
    aka = akaCount;
  } else {
    for (const raw of allCodes) {
      if (isRedTile(normalizeTile(raw))) aka += 1;
    }
  }
  return { dora, aka };
}

function normalizeMeldSpec(m) {
  const rawType = String(m?.type || '').trim().toLowerCase();
  const tiles = Array.isArray(m?.tiles) ? m.tiles.map(normalizeTile) : [];
  if (rawType === 'chi') return { type: 'shuntsu', open: true, tiles };
  if (rawType === 'pon') return { type: 'koutsu', open: true, tiles };
  if (rawType === 'minkan' || rawType === 'daiminkan' || rawType === 'kakan') {
    return { type: 'kan', open: true, tiles };
  }
  if (rawType === 'ankan') return { type: 'kan', open: false, tiles };
  return { type: rawType, open: Boolean(m?.open), tiles };
}

function evaluateStandardOption({
  allMelds,
  closedMeldCount,
  closedCounts,
  winIdx,
  pair,
  waitOpt,
  isClosed,
  isTsumo,
  hasRiichi,
  hasDoubleRiichi,
  hasIppatsu,
  hasRinshan,
  hasHaitei,
  hasChankan,
  isDealer,
  roundWind,
  seatWind,
  allCodes,
  doraIndicators,
  doraCount,
  uradoraCount,
  akaCount,
  kitaCount,
  honba,
  kiriageMangan,
  isSanma,
  openTanyao,
  meldCount,
}) {
  const allTileIdxs = allCodes.map(tileToIndex);
  const tripMelds = allMelds.filter(m => m.type === 'koutsu' || m.type === 'kan');
  const tripCount = tripMelds.length;
  const kanCount = allMelds.filter(m => m.type === 'kan').length;
  let concealedTrips = 0;
  allMelds.forEach((m, idx) => {
    if (m.type !== 'koutsu' && m.type !== 'kan') return;
    if (m.open) return;
    // Ron-completed triplet counts as open for sanankou, suuankou & fu.
    if (!isTsumo && idx === waitOpt.closedIndex) return;
    concealedTrips += 1;
  });

  // --- Yakuman check (multiple yakuman stack; regular yaku & dora do NOT stack on top) ---
  const yakuman = [];
  const addYakuman = (name, mult = 1) => {
    yakuman.push({ name, han: 13 * mult, mult, isYakuman: true });
  };

  if (isClosed && tripCount === 4 && concealedTrips === 4) {
    if (waitOpt.kind === 'tanki') addYakuman('四暗刻单骑', 2);
    else if (isTsumo) addYakuman('四暗刻', 1);
  }

  const dragonTrips = tripMelds.filter(m => DRAGON_INDEX.includes(m.tiles[0])).length;
  if (dragonTrips === 3) addYakuman('大三元', 1);

  const windTrips = tripMelds.filter(m => m.tiles[0] >= 27 && m.tiles[0] <= 30).length;
  if (windTrips === 4) addYakuman('大四喜', 2);
  else if (windTrips === 3 && pair >= 27 && pair <= 30) addYakuman('小四喜', 1);

  if (allTileIdxs.every(isHonor)) addYakuman('字一色', 1);
  if (allTileIdxs.every(isTerminal)) addYakuman('清老头', 1);
  if (allTileIdxs.every(t => GREEN_SET.has(t))) addYakuman('绿一色', 1);
  if (kanCount === 4) addYakuman('四杠子', 1);

  if (isClosed && meldCount === 0) {
    const suitSet = new Set(allTileIdxs.filter(t => !isHonor(t)).map(suitOf));
    const hasH = allTileIdxs.some(isHonor);
    if (!hasH && suitSet.size === 1) {
      const s = [...suitSet][0];
      const baseOff = s * 9;
      let isChuuren = true;
      for (let r = 0; r < 9; r += 1) {
        const minC = (r === 0 || r === 8) ? 3 : 1;
        if (closedCounts[baseOff + r] < minC) {
          isChuuren = false;
          break;
        }
      }
      if (isChuuren) {
        const wr = winIdx - baseOff;
        const isPure = (wr === 0 || wr === 8) ? closedCounts[winIdx] === 4 : closedCounts[winIdx] === 2;
        if (isPure) addYakuman('纯正九莲宝灯', 2);
        else addYakuman('九莲宝灯', 1);
      }
    }
  }

  if (yakuman.length > 0) {
    const yakumanCount = yakuman.reduce((s, y) => s + y.mult, 0);
    const totalHan = yakumanCount * 13;
    const yList = yakuman.map(({ name, han }) => ({ name, han, isYakuman: true }));
    return {
      han: totalHan,
      fu: 30,
      rawFu: 30,
      yakumanCount,
      fuBreakdown: [{ label: '役满固定（不计符）', fu: 30 }],
      yakuList: yList,
      yakuBreakdown: yList,
      score: calculateMajsoulScore({
        han: totalHan,
        fu: 30,
        isDealer,
        isTsumo,
        honba,
        kiriageMangan,
        isSanma,
        yakumanCount,
      }),
    };
  }

  // --- Regular yaku ---
  const yaku = [];
  const addYaku = (name, han) => { if (han > 0) yaku.push({ name, han }); };
  const pairYakuhai = isYakuhaiIndex(pair, roundWind, seatWind);
  const allShuntsu = allMelds.every(m => m.type === 'shuntsu');
  const isPinfu = isClosed && allShuntsu && pairYakuhai === 0 && waitOpt.isRyanmen;

  if (hasDoubleRiichi && isClosed) addYaku('两立直', 2);
  else if (hasRiichi && isClosed) addYaku('立直', 1);
  if (hasIppatsu && isClosed && (hasRiichi || hasDoubleRiichi)) addYaku('一发', 1);
  if (isTsumo && isClosed) addYaku('门前清自摸和', 1);
  if (hasRinshan && isTsumo) addYaku('岭上开花', 1);
  if (hasHaitei && isTsumo && !hasRinshan) addYaku('海底摸月', 1);
  if (hasHaitei && !isTsumo) addYaku('河底捞鱼', 1);
  if (hasChankan && !isTsumo) addYaku('抢杠', 1);
  if (isPinfu) addYaku('平和', 1);
  if (allTileIdxs.every(isSimple) && (isClosed || openTanyao)) addYaku('断幺九', 1);

  if (isClosed) {
    const seqCounts = new Map();
    for (const m of allMelds) {
      if (m.type === 'shuntsu') {
        const key = m.tiles[0];
        seqCounts.set(key, (seqCounts.get(key) || 0) + 1);
      }
    }
    let pairsOfSeq = 0;
    for (const cnt of seqCounts.values()) pairsOfSeq += Math.floor(cnt / 2);
    if (pairsOfSeq === 2) addYaku('两杯口', 3);
    else if (pairsOfSeq === 1) addYaku('一杯口', 1);
  }

  // Yakuhai triplets/kans
  for (const m of tripMelds) {
    const t = m.tiles[0];
    if (t === 31) addYaku('役牌 白', 1);
    else if (t === 32) addYaku('役牌 发', 1);
    else if (t === 33) addYaku('役牌 中', 1);
    else {
      if (t === WIND_INDEX[roundWind]) addYaku(`场风 ${WIND_LABELS[roundWind]}`, 1);
      if (t === WIND_INDEX[seatWind]) addYaku(`自风 ${WIND_LABELS[seatWind]}`, 1);
    }
  }

  if (dragonTrips === 2 && DRAGON_INDEX.includes(pair)) addYaku('小三元', 2);
  if (tripCount === 4) addYaku('对对和', 2);
  if (concealedTrips >= 3) addYaku('三暗刻', 2);

  // Sanshoku doukou (same triplet/kan in m/p/s)
  const tripRanks = new Set(tripMelds.map(m => m.tiles[0]));
  for (let r = 0; r <= 8; r += 1) {
    if (tripRanks.has(r) && tripRanks.has(r + 9) && tripRanks.has(r + 18)) {
      addYaku('三色同刻', 2);
      break;
    }
  }

  if (kanCount === 3) addYaku('三杠子', 2);

  // Sanshoku doujun (same sequence in m/p/s)
  const seqStarts = new Set(allMelds.filter(m => m.type === 'shuntsu').map(m => m.tiles[0]));
  for (let r = 0; r <= 6; r += 1) {
    if (seqStarts.has(r) && seqStarts.has(r + 9) && seqStarts.has(r + 18)) {
      addYaku('三色同顺', isClosed ? 2 : 1);
      break;
    }
  }

  // Ittsuu (123, 456, 789 of same suit)
  for (let s = 0; s < 3; s += 1) {
    if (seqStarts.has(s * 9) && seqStarts.has(s * 9 + 3) && seqStarts.has(s * 9 + 6)) {
      addYaku('一气通贯', isClosed ? 2 : 1);
      break;
    }
  }

  // Chanta / Junchan / Honroutou
  const allGroupsYaochu =
    YAOCHU_SET.has(pair) && allMelds.every(m => m.tiles.some(t => YAOCHU_SET.has(t)));
  const allYaochu = allTileIdxs.every(t => YAOCHU_SET.has(t));
  const hasHonor = allTileIdxs.some(isHonor);
  if (allYaochu && tripCount === 4) {
    addYaku('混老头', 2);
  } else if (allGroupsYaochu && allMelds.some(m => m.type === 'shuntsu')) {
    if (hasHonor) addYaku('混全带幺九', isClosed ? 2 : 1);
    else addYaku('纯全带幺九', isClosed ? 3 : 2);
  }

  // Honitsu / Chinitsu
  const suits = new Set(allTileIdxs.filter(t => !isHonor(t)).map(suitOf));
  if (suits.size === 1) {
    if (hasHonor) addYaku('混一色', isClosed ? 3 : 2);
    else addYaku('清一色', isClosed ? 6 : 5);
  }

  const baseHan = yaku.reduce((s, y) => s + y.han, 0);
  if (baseHan < 1) return null;

  const { dora, aka } = countDora(allCodes, { doraIndicators, doraCount, akaCount, isSanma });
  const ura = (hasRiichi || hasDoubleRiichi) && Number.isInteger(uradoraCount) && uradoraCount > 0 ? uradoraCount : 0;
  const kita = isSanma && Number.isInteger(kitaCount) && kitaCount > 0 ? kitaCount : 0;
  if (dora > 0) yaku.push({ name: '宝牌', han: dora });
  if (aka > 0) yaku.push({ name: '赤宝牌', han: aka });
  if (ura > 0) yaku.push({ name: '里宝牌', han: ura });
  if (kita > 0) yaku.push({ name: '拔北宝牌', han: kita });
  const totalHan = baseHan + dora + aka + ura + kita;

  // Fu breakdown
  const fuItems = [];
  let roundedFu;
  if (isPinfu && isTsumo) {
    fuItems.push({ label: '门清平和自摸', fu: 20 });
    roundedFu = 20;
  } else {
    fuItems.push({ label: '副底', fu: 20 });
    if (isClosed && !isTsumo) fuItems.push({ label: '门清荣和', fu: 10 });
    if (isTsumo && !isPinfu) fuItems.push({ label: '自摸', fu: 2 });
    if (waitOpt.fu > 0) {
      const waitLabel = { kanchan: '嵌张听牌', penchan: '边张听牌', tanki: '单骑听牌' }[waitOpt.kind];
      fuItems.push({ label: waitLabel, fu: waitOpt.fu });
    }
    if (pairYakuhai > 0) {
      fuItems.push({ label: pairYakuhai === 2 ? '双风雀头' : '役牌雀头', fu: pairYakuhai * 2 });
    }
    allMelds.forEach((m, idx) => {
      if (m.type !== 'koutsu' && m.type !== 'kan') return;
      const t = m.tiles[0];
      const yaochu = YAOCHU_SET.has(t);
      const isOpen = m.open || (!isTsumo && idx === waitOpt.closedIndex);
      if (m.type === 'kan') {
        const fu = isOpen ? (yaochu ? 16 : 8) : (yaochu ? 32 : 16);
        fuItems.push({ label: `${isOpen ? '明杠' : '暗杠'}${yaochu ? '幺九/字' : '中张'}`, fu });
      } else {
        const fu = isOpen ? (yaochu ? 4 : 2) : (yaochu ? 8 : 4);
        fuItems.push({ label: `${isOpen ? '明刻' : '暗刻'}${yaochu ? '幺九/字' : '中张'}`, fu });
      }
    });
    const rawFu = fuItems.reduce((s, item) => s + item.fu, 0);
    roundedFu = !isClosed && !isTsumo && rawFu === 20 ? 30 : ceil10(rawFu);
  }
  const rawFu = fuItems.reduce((s, item) => s + item.fu, 0);
  const score = calculateMajsoulScore({
    han: totalHan,
    fu: roundedFu,
    isDealer,
    isTsumo,
    honba,
    kiriageMangan,
    isSanma,
    yakumanCount: 0,
  });
  return {
    han: totalHan,
    fu: roundedFu,
    rawFu,
    yakumanCount: 0,
    fuBreakdown: fuItems,
    yakuList: yaku,
    yakuBreakdown: yaku,
    score,
  };
}

export function evaluateWinningHand({
  concealed,
  winTile,
  melds = [],
  isTsumo = false,
  isRiichi = false,
  riichi = false,
  doubleRiichi = false,
  ippatsu = false,
  rinshan = false,
  haitei = false,
  chankan = false,
  isDealer = false,
  roundWind = 'E',
  seatWind = 'S',
  doraIndicator = null,
  doraIndicators = null,
  doraCount = null,
  uradoraCount = 0,
  akaCount = null,
  kitaCount = 0,
  honba = 0,
  kiriageMangan = false,
  isSanma = false,
  openTanyao = true,
}) {
  const normConcealed = concealed.map(normalizeTile);
  const normWin = normalizeTile(winTile);
  const normMelds = melds.map(normalizeMeldSpec);
  const hasDoubleRiichi = Boolean(doubleRiichi);
  const hasRiichi = Boolean(isRiichi || riichi || hasDoubleRiichi);
  const hasIppatsu = Boolean(ippatsu);
  const hasRinshan = Boolean(rinshan);
  const hasHaitei = Boolean(haitei);
  const hasChankan = Boolean(chankan);
  const effectiveDoraIndicators = Array.isArray(doraIndicators)
    ? doraIndicators
    : (doraIndicator ? [doraIndicator] : []);

  const handCodes = [...normConcealed, normWin];
  for (const m of normMelds) handCodes.push(...m.tiles);
  const allVisible = [...handCodes, ...effectiveDoraIndicators.map(normalizeTile).filter(Boolean)];

  if (isSanma) {
    if (!Number.isInteger(kitaCount) || kitaCount < 0 || kitaCount > 4) {
      throw new Error('拔北数必须为 0 到 4');
    }
    if (normMelds.some(m => m.type === 'shuntsu' && m.open)) {
      throw new Error('三人麻将不可吃牌');
    }
  }

  // Enforce strict 4-copy and unique-red-five limits across hand + melds + dora indicators + kita.
  const totalCounts = new Array(34).fill(0);
  const redSeen = new Set();
  for (const c of allVisible) {
    const idx = tileToIndex(c);
    if (idx < 0) throw new Error(`无效牌面: ${c}`);
    if (isSanma && idx >= 1 && idx <= 7) {
      throw new Error('三人麻将不含二万至八万');
    }
    if (isRedTile(c)) {
      if (redSeen.has(c)) throw new Error(`赤宝牌重复: ${c}`);
      redSeen.add(c);
    }
    totalCounts[idx] += 1;
    if (totalCounts[idx] > 4) throw new Error(`牌数超过 4 张: ${TILE_CODES[idx]}`);
  }
  if (isSanma && totalCounts[30] + kitaCount > 4) {
    throw new Error('北风（含拔北）超过 4 张');
  }

  const isClosed = normMelds.every(m => !m.open);
  const closedCounts = new Array(34).fill(0);
  for (const c of [...normConcealed, normWin]) closedCounts[tileToIndex(c)] += 1;
  const winIdx = tileToIndex(normWin);

  const candidates = [];

  // 0) Kokushi Musou (Thirteen Orphans)
  if (isClosed && normMelds.length === 0 && handCodes.length === 14) {
    let validKokushi = true;
    let sum = 0;
    for (const idx of YAOCHU_LIST) {
      if (closedCounts[idx] < 1) {
        validKokushi = false;
        break;
      }
      sum += closedCounts[idx];
    }
    if (validKokushi && sum === 14) {
      const is13Wait = closedCounts[winIdx] === 2;
      const mult = is13Wait ? 2 : 1;
      const yList = [{ name: is13Wait ? '国士无双十三面' : '国士无双', han: 13 * mult, isYakuman: true }];
      candidates.push({
        han: 13 * mult,
        fu: 30,
        rawFu: 30,
        yakumanCount: mult,
        fuBreakdown: [{ label: '役满固定（不计符）', fu: 30 }],
        yakuList: yList,
        yakuBreakdown: yList,
        score: calculateMajsoulScore({
          han: 13 * mult,
          fu: 30,
          isDealer,
          isTsumo,
          honba,
          kiriageMangan,
          isSanma,
          yakumanCount: mult,
        }),
      });
    }
  }

  // 1) Chiitoitsu evaluation
  if (isClosed && normMelds.length === 0) {
    let pairs = 0;
    let validChii = true;
    for (let i = 0; i < 34; i += 1) {
      if (closedCounts[i] === 2) pairs += 1;
      else if (closedCounts[i] !== 0) { validChii = false; break; }
    }
    if (validChii && pairs === 7) {
      const idxs = handCodes.map(tileToIndex);
      if (idxs.every(isHonor)) {
        const yList = [{ name: '字一色', han: 13, isYakuman: true }];
        candidates.push({
          han: 13,
          fu: 25,
          rawFu: 25,
          yakumanCount: 1,
          fuBreakdown: [{ label: '役满固定（七对型）', fu: 25 }],
          yakuList: yList,
          yakuBreakdown: yList,
          score: calculateMajsoulScore({
            han: 13,
            fu: 25,
            isDealer,
            isTsumo,
            honba,
            kiriageMangan,
            isSanma,
            yakumanCount: 1,
          }),
        });
      } else {
        const yaku = [];
        if (hasDoubleRiichi) yaku.push({ name: '两立直', han: 2 });
        else if (hasRiichi) yaku.push({ name: '立直', han: 1 });
        if (hasIppatsu && hasRiichi) yaku.push({ name: '一发', han: 1 });
        if (isTsumo) yaku.push({ name: '门前清自摸和', han: 1 });
        if (hasHaitei && isTsumo && !hasRinshan) yaku.push({ name: '海底摸月', han: 1 });
        if (hasHaitei && !isTsumo) yaku.push({ name: '河底捞鱼', han: 1 });
        if (hasChankan && !isTsumo) yaku.push({ name: '抢杠', han: 1 });
        yaku.push({ name: '七对子', han: 2 });
        if (idxs.every(isSimple)) yaku.push({ name: '断幺九', han: 1 });
        if (idxs.every(t => YAOCHU_SET.has(t))) yaku.push({ name: '混老头', han: 2 });
        const suits = new Set(idxs.filter(t => !isHonor(t)).map(suitOf));
        if (suits.size === 1) {
          yaku.push(idxs.some(isHonor) ? { name: '混一色', han: 3 } : { name: '清一色', han: 6 });
        }
        const { dora, aka } = countDora(handCodes, {
          doraIndicators: effectiveDoraIndicators,
          doraCount,
          akaCount,
          isSanma,
        });
        const ura = hasRiichi && Number.isInteger(uradoraCount) && uradoraCount > 0 ? uradoraCount : 0;
        const kita = isSanma && Number.isInteger(kitaCount) && kitaCount > 0 ? kitaCount : 0;
        if (dora > 0) yaku.push({ name: '宝牌', han: dora });
        if (aka > 0) yaku.push({ name: '赤宝牌', han: aka });
        if (ura > 0) yaku.push({ name: '里宝牌', han: ura });
        if (kita > 0) yaku.push({ name: '拔北宝牌', han: kita });
        const totalHan = yaku.reduce((s, y) => s + y.han, 0);
        candidates.push({
          han: totalHan,
          fu: 25,
          rawFu: 25,
          yakumanCount: 0,
          fuBreakdown: [{ label: '七对子固定', fu: 25 }],
          yakuList: yaku,
          yakuBreakdown: yaku,
          score: calculateMajsoulScore({
            han: totalHan,
            fu: 25,
            isDealer,
            isTsumo,
            honba,
            kiriageMangan,
            isSanma,
            yakumanCount: 0,
          }),
        });
      }
    }
  }

  // 2) Standard 4-mentsu + 1-pair evaluation
  const needMelds = 4 - normMelds.length;
  const openMelds = normMelds.map(m => ({
    type: m.type,
    open: m.open,
    tiles: m.tiles.map(tileToIndex),
  }));
  if (needMelds >= 0) {
    for (const dec of findClosedDecompositions(closedCounts, needMelds, 32)) {
      const allMelds = [...dec.melds, ...openMelds];
      for (const waitOpt of waitOptionsForDecomp(dec.melds, dec.pair, winIdx)) {
        const res = evaluateStandardOption({
          allMelds,
          closedMeldCount: dec.melds.length,
          closedCounts,
          winIdx,
          pair: dec.pair,
          waitOpt,
          isClosed,
          isTsumo,
          hasRiichi,
          hasDoubleRiichi,
          hasIppatsu,
          hasRinshan,
          hasHaitei,
          hasChankan,
          isDealer,
          roundWind,
          seatWind,
          allCodes: handCodes,
          doraIndicators: effectiveDoraIndicators,
          doraCount,
          uradoraCount,
          akaCount,
          kitaCount,
          honba,
          kiriageMangan,
          isSanma,
          openTanyao,
          meldCount: normMelds.length,
        });
        if (res) candidates.push(res);
      }
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (a.score.total !== b.score.total) return b.score.total - a.score.total;
    if ((a.yakumanCount || 0) !== (b.yakumanCount || 0)) return (b.yakumanCount || 0) - (a.yakumanCount || 0);
    if (a.han !== b.han) return b.han - a.han;
    return b.fu - a.fu;
  });
  return candidates[0];
}

function pickLegalDora(usedCodes, rng) {
  const counts = new Array(34).fill(0);
  const redSeen = new Set();
  for (const c of usedCodes) {
    const nc = normalizeTile(c);
    counts[tileToIndex(nc)] += 1;
    if (isRedTile(nc)) redSeen.add(nc);
  }
  const pool = [];
  for (let i = 0; i < 34; i += 1) {
    const code = TILE_CODES[i];
    if (counts[i] < 4) pool.push(code);
  }
  if (!pool.length) return '1m';
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

// Carefully constructed legal winning-hand templates (all verified dynamically by evaluateWinningHand).
const VALID_ARCHETYPES = [
  // Clean 20fu pinfu tsumo
  {
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '6s', '7s', '8s', '9p', '9p'],
    winTile: '5s',
    melds: [], isTsumo: true, isRiichi: false, isDealer: false, roundWind: 'E', seatWind: 'S',
  },
  // Riichi pinfu tsumo 20fu (with red 5)
  {
    concealed: ['1m', '2m', '3m', '3p', '4p', '5pr', '6s', '7s', '2s', '3s', '4s', '7m', '7m'],
    winTile: '8s',
    melds: [], isTsumo: true, isRiichi: true, isDealer: true, roundWind: 'E', seatWind: 'E',
  },
  // Closed riichi ron 40fu (kanchan wait)
  {
    concealed: ['1m', '2m', '3m', '4p', '5p', '6p', '2s', '4s', '7s', '8s', '9s', '5s', '5s'],
    winTile: '3s',
    melds: [], isTsumo: false, isRiichi: true, isDealer: false, roundWind: 'E', seatWind: 'W',
  },
  // Closed riichi ron 40fu (triplet + ryanmen)
  {
    concealed: ['2m', '2m', '2m', '3p', '4p', '5p', '5s', '6s', '7s', '8p', '8p', '4m', '5m'],
    winTile: '6m',
    melds: [], isTsumo: false, isRiichi: true, isDealer: true, roundWind: 'E', seatWind: 'E',
  },
  // Chiitoitsu 25fu (ron)
  {
    concealed: ['2m', '2m', '5m', '5m', '8m', '8m', '3p', '3p', '7p', '7p', '4s', '4s', 'N'],
    winTile: 'N',
    melds: [], isTsumo: false, isRiichi: true, isDealer: false, roundWind: 'E', seatWind: 'S',
  },
  // Chiitoitsu 25fu (tsumo, tanyao)
  {
    concealed: ['2m', '2m', '4m', '4m', '6m', '6m', '3p', '3p', '5p', '5pr', '7s', '7s', '8s'],
    winTile: '8s',
    melds: [], isTsumo: true, isRiichi: false, isDealer: false, roundWind: 'E', seatWind: 'N',
  },
  // Open tanyao 30fu
  {
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '4s', '4s', '5s', '6s'],
    winTile: '7s',
    melds: [{ type: 'shuntsu', open: true, tiles: ['2s', '3s', '4s'] }],
    isTsumo: false, isRiichi: false, isDealer: false, roundWind: 'E', seatWind: 'S',
  },
  // Open yakuhai 30fu (dealer)
  {
    concealed: ['2m', '3m', '4m', '3p', '4p', '5pr', '6s', '7s', '8s', '9m'],
    winTile: '9m',
    melds: [{ type: 'koutsu', open: true, tiles: ['P', 'P', 'P'] }],
    isTsumo: false, isRiichi: false, isDealer: true, roundWind: 'E', seatWind: 'E',
  },
  // High-fu closed ankou + yakuhai (50-60fu)
  {
    concealed: ['1m', '1m', '1m', '9p', '9p', '9p', '3s', '4s', '5s', 'C', 'C', 'C', '6m'],
    winTile: '6m',
    melds: [], isTsumo: false, isRiichi: true, isDealer: false, roundWind: 'E', seatWind: 'W',
  },
  // Closed ankan + tsumo (60fu)
  {
    concealed: ['2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '8s', '8s'],
    winTile: '5s',
    melds: [{ type: 'kan', open: false, tiles: ['1p', '1p', '1p', '1p'] }],
    isTsumo: true, isRiichi: false, isDealer: false, roundWind: 'E', seatWind: 'S',
  },
  // Iipeikou + pinfu + riichi
  {
    concealed: ['2m', '3m', '4m', '2m', '3m', '4m', '4p', '5p', '6p', '6s', '7s', '8p', '8p'],
    winTile: '8s',
    melds: [], isTsumo: false, isRiichi: true, isDealer: false, roundWind: 'S', seatWind: 'W',
  },
  // Double wind + honitsu (mangan+)
  {
    concealed: ['2p', '3p', '4p', '6p', '7p', '8p', '5p', '5pr', '5p', 'F'],
    winTile: 'F',
    melds: [{ type: 'koutsu', open: true, tiles: ['E', 'E', 'E'] }],
    isTsumo: false, isRiichi: false, isDealer: true, roundWind: 'E', seatWind: 'E',
  },
  // Chinitsu closed tsumo (haneman+)
  {
    concealed: ['1s', '2s', '3s', '3s', '4s', '5sr', '5s', '6s', '7s', '7s', '8s', '9s', '2s'],
    winTile: '2s',
    melds: [], isTsumo: true, isRiichi: false, isDealer: false, roundWind: 'E', seatWind: 'S',
  },
];

export function generateScenarioScorePuzzle(rng = Math.random) {
  const tpl = VALID_ARCHETYPES[Math.floor(rng() * VALID_ARCHETYPES.length) % VALID_ARCHETYPES.length];
  const used = [...tpl.concealed, tpl.winTile];
  for (const m of tpl.melds) used.push(...m.tiles);
  // Randomize dora indicator legally (sometimes matches a tile for exciting hands).
  const doraIndicator = pickLegalDora(used, rng);
  const spec = {
    concealed: tpl.concealed.slice(),
    winTile: tpl.winTile,
    melds: tpl.melds.map(m => ({ ...m, tiles: m.tiles.slice() })),
    isTsumo: tpl.isTsumo,
    isRiichi: tpl.isRiichi,
    isDealer: tpl.isDealer,
    roundWind: tpl.roundWind,
    seatWind: tpl.seatWind,
    doraIndicator,
  };
  const evaluated = evaluateWinningHand(spec);
  if (!evaluated) throw new Error('内部和牌模板校验失败');
  return {
    kind: 'scenario',
    ...spec,
    ...evaluated,
  };
}
