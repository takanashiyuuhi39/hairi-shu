// Pure ES module for Chinitsu (single-suit flush) wait solving and puzzle generation.
export const SUITS = ['m', 'p', 's'];
export const SUIT_LABELS = { m: '万子', p: '筒子', s: '索子' };

function isChiitoitsu(counts) {
  let pairs = 0;
  for (let i = 0; i < 9; i += 1) {
    if (counts[i] === 2) pairs += 1;
    else if (counts[i] !== 0) return false;
  }
  return pairs === 7;
}

function findStandardDecompositions(counts, limit = 6) {
  const results = [];
  const work = counts.slice();

  function dfs(idx, melds, pair) {
    if (results.length >= limit) return;
    if (melds.length === 4) {
      results.push({ pair, melds: melds.slice() });
      return;
    }
    while (idx < 9 && work[idx] === 0) idx += 1;
    if (idx >= 9) return;
    if (work[idx] >= 3) {
      work[idx] -= 3;
      melds.push({ type: 'koutsu', tiles: [idx, idx, idx] });
      dfs(idx, melds, pair);
      melds.pop();
      work[idx] += 3;
    }
    if (idx <= 6 && work[idx] > 0 && work[idx + 1] > 0 && work[idx + 2] > 0) {
      work[idx] -= 1;
      work[idx + 1] -= 1;
      work[idx + 2] -= 1;
      melds.push({ type: 'shuntsu', tiles: [idx, idx + 1, idx + 2] });
      dfs(idx, melds, pair);
      melds.pop();
      work[idx] += 1;
      work[idx + 1] += 1;
      work[idx + 2] += 1;
    }
  }

  for (let p = 0; p < 9; p += 1) {
    if (work[p] >= 2) {
      work[p] -= 2;
      dfs(0, [], p);
      work[p] += 2;
      if (results.length >= limit) break;
    }
  }
  return results;
}

function classifyWaitInDecomp(decomp, winIdx) {
  const shapes = new Set();
  if (decomp.pair === winIdx) shapes.add('单骑');
  for (const m of decomp.melds) {
    if (m.type === 'koutsu' && m.tiles[0] === winIdx) {
      shapes.add('双碰');
    } else if (m.type === 'shuntsu') {
      const [a, b, c] = m.tiles;
      if (winIdx === b) shapes.add('嵌张');
      else if (winIdx === a && c === 8) shapes.add('边张');
      else if (winIdx === c && a === 0) shapes.add('边张');
      else if (winIdx === a || winIdx === c) shapes.add('两面');
    }
  }
  return [...shapes];
}

function formatDecomp(decomp, suit) {
  const parts = [`雀头 ${decomp.pair + 1}${decomp.pair + 1}`];
  for (const m of decomp.melds) {
    const digits = m.tiles.map(t => String(t + 1)).join('');
    parts.push(m.type === 'koutsu' ? `刻子 ${digits}` : `顺子 ${digits}`);
  }
  return `${parts.join(' · ')}（${SUIT_LABELS[suit] || suit}）`;
}

export function countsToHand(counts, suit = 'm') {
  const hand = [];
  for (let i = 0; i < 9; i += 1) {
    for (let k = 0; k < counts[i]; k += 1) {
      hand.push(`${i + 1}${suit}`);
    }
  }
  return hand;
}

export function solveChinitsuWaits(countsInput, suit = 'm') {
  if (!Array.isArray(countsInput) || countsInput.length !== 9) {
    throw new Error('清一色计数必须为长度 9 的数组');
  }
  const counts = countsInput.map(v => Number(v));
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== 13 || counts.some(v => !Number.isInteger(v) || v < 0 || v > 4)) {
    throw new Error('清一色手牌必须恰好 13 张且单种牌不超过 4 张');
  }

  const waitDetails = [];
  for (let r = 0; r < 9; r += 1) {
    // Exclude impossible 5th-copy pseudo-waits.
    if (counts[r] >= 4) continue;
    counts[r] += 1;
    const decomps = findStandardDecompositions(counts, 4);
    const chii = isChiitoitsu(counts);
    counts[r] -= 1;
    if (!decomps.length && !chii) continue;

    const shapes = new Set();
    let decompositionText = '';
    if (decomps.length) {
      for (const d of decomps) {
        for (const s of classifyWaitInDecomp(d, r)) shapes.add(s);
      }
      decompositionText = formatDecomp(decomps[0], suit);
    }
    if (chii) {
      shapes.add('七对子');
      if (!decompositionText) decompositionText = `七对子 · 单骑 ${r + 1}`;
    }
    waitDetails.push({
      rank: r + 1,
      tile: `${r + 1}${suit}`,
      remaining: 4 - counts[r],
      isChiitoitsu: chii,
      shapes: [...shapes],
      decompositionText,
    });
  }

  return {
    suit,
    counts: counts.slice(),
    hand: countsToHand(counts, suit),
    waits: waitDetails.map(w => w.rank),
    waitDetails,
  };
}

function sampleWinning14(biasComplex, rng) {
  const counts = new Array(9).fill(0);
  // Occasional chiitoitsu base on easy/medium
  if (!biasComplex && rng() < 0.08) {
    const idxs = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (let i = idxs.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [idxs[i], idxs[j]] = [idxs[j], idxs[i]];
    }
    for (let k = 0; k < 7; k += 1) counts[idxs[k]] = 2;
    return counts;
  }

  const pair = biasComplex ? 1 + Math.floor(rng() * 7) : Math.floor(rng() * 9);
  counts[pair] += 2;
  let mentsu = 0;
  let guard = 0;
  while (mentsu < 4 && guard < 40) {
    guard += 1;
    const chooseRun = biasComplex ? rng() < 0.72 : rng() < 0.68;
    if (chooseRun) {
      const start = biasComplex
        ? Math.min(6, Math.max(0, Math.floor(rng() * 6) + (rng() < 0.5 ? 0 : 1)))
        : Math.floor(rng() * 7);
      if (counts[start] < 4 && counts[start + 1] < 4 && counts[start + 2] < 4) {
        counts[start] += 1;
        counts[start + 1] += 1;
        counts[start + 2] += 1;
        mentsu += 1;
      }
    } else {
      const r = biasComplex ? 1 + Math.floor(rng() * 7) : Math.floor(rng() * 9);
      if (counts[r] <= 1) {
        counts[r] += 3;
        mentsu += 1;
      }
    }
  }
  return mentsu === 4 ? counts : null;
}

const FALLBACK_COUNTS = {
  easy: [
    [3, 0, 2, 0, 1, 1, 1, 2, 3],
    [2, 1, 1, 1, 0, 2, 3, 2, 1],
  ],
  medium: [
    [1, 1, 1, 2, 2, 2, 2, 1, 1],
    [0, 3, 1, 2, 2, 1, 1, 3, 0],
  ],
  hard: [
    [3, 1, 1, 1, 1, 1, 1, 1, 3], // Pure nine gates: 9 waits
    [0, 3, 1, 1, 1, 1, 1, 3, 2],
  ],
};

function fitsDifficulty(waitCount, difficulty) {
  if (difficulty === 'easy') return waitCount >= 1 && waitCount <= 2;
  if (difficulty === 'hard') return waitCount >= 5;
  return waitCount >= 3 && waitCount <= 4;
}

export function generateChinitsuPuzzle({ difficulty = 'medium', suit = 'random', rng = Math.random } = {}) {
  const diff = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';
  const chosenSuit = SUITS.includes(suit) ? suit : SUITS[Math.floor(rng() * SUITS.length) % 3];
  const biasComplex = diff === 'hard';
  const maxAttempts = diff === 'hard' ? 400 : 200;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const win14 = sampleWinning14(biasComplex, rng);
    if (!win14) continue;
    const candidates = [];
    for (let i = 0; i < 9; i += 1) {
      if (win14[i] > 0) candidates.push(i);
    }
    const drop = candidates[Math.floor(rng() * candidates.length)];
    win14[drop] -= 1;
    const solved = solveChinitsuWaits(win14, chosenSuit);
    if (fitsDifficulty(solved.waits.length, diff)) {
      return { difficulty: diff, ...solved };
    }
  }

  const fbPool = FALLBACK_COUNTS[diff];
  for (const counts of fbPool) {
    const solved = solveChinitsuWaits(counts, chosenSuit);
    if (solved.waits.length >= 1) {
      return { difficulty: diff, ...solved };
    }
  }
  return { difficulty: diff, ...solveChinitsuWaits([3, 1, 1, 1, 1, 1, 1, 1, 3], chosenSuit) };
}
