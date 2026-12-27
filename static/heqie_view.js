import {
  WINDS,
  bindSameTileHighlight,
  createTileEl,
  deakaTile,
  doraSetFromIndicators,
  formatAction,
  formatTileText,
  renderDoraWall,
  sortHandTiles,
} from './tiles.js';
import { GRADE_META, isSafeCutAgainstRiichi } from './review_parser.js';
import { actionsMatch, enrichGoodShape, generateHand, previewDiscard } from './heqie_engine.js';
import {
  FOCUS_LABELS,
  HEQIE_BANK,
  HEQIE_TOPICS,
  isCuratedAnswerOptimal,
  pickNextCuratedPuzzle,
} from './heqie_bank.js';
import { SUIT_LABELS, generateChinitsuPuzzle } from './chinitsu_engine.js';
import {
  checkScoreAnswer,
  generateFuHanPuzzle,
  generateScenarioScorePuzzle,
  limitScorePreset,
} from './score_engine.js';
import {
  CHALLENGE_TOTAL,
  advanceChallenge,
  countSolvedInBank,
  createChallengeState,
  formatChallengeReport,
  formatDuration,
  markCuratedSolved,
  readBestChallenge,
  readDailyStats,
  readSolvedIds,
  recordChallengeAnswer,
  recordDailyAnswer,
  saveBestChallenge,
} from './training_stats.js';
import {
  deleteSm2For,
  formatNextDueCountdown,
  formatSm2Feedback,
  moveItemToQueueTail,
  partitionAndSortMistakes,
  recordSm2Review,
} from './sm2.js';
import {
  FILTER_PANEL_DEFAULT_OPEN,
  buildFilterSummary,
  formatCompactStats,
} from './trainer_filters.js';

const DIFFICULTIES = [
  ['curated', '精选专题'],
  ['1', '1向听(好形)'],
  ['2', '2向听'],
  ['3', '3向听配牌'],
  ['complex', '复合形强化'],
];

const CHINITSU_DIFFS = [
  ['easy', '入门 1–2面'],
  ['medium', '进阶 3–4面'],
  ['hard', '挑战 5+面'],
];

const CHINITSU_SUITS = [
  ['random', '随机'],
  ['m', '万'],
  ['p', '筒'],
  ['s', '索'],
];

const LIMIT_KEYS = [
  ['mangan', '满贯'],
  ['haneman', '跳满'],
  ['baiman', '倍满'],
  ['sanbaiman', '三倍满'],
  ['yakuman', '役满'],
];

const VALID_MODES = new Set(['efficiency', 'chinitsu', 'score', 'mistakes']);
const MISTAKE_REMIND_KEY = 'mjai_mistake_remind';

function readMistakeRemind() {
  try {
    const raw = localStorage.getItem(MISTAKE_REMIND_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function writeMistakeRemind(enabled) {
  try {
    localStorage.setItem(MISTAKE_REMIND_KEY, enabled ? '1' : '0');
  } catch {}
}

function shantenText(n) {
  if (n === null || n === undefined) return '未知';
  if (n <= -1) return '和牌';
  if (n === 0) return '听牌';
  return `${n}向听`;
}

function sanitizeMarkdown(md) {
  if (typeof DOMPurify === 'undefined' || typeof marked === 'undefined') return null;
  return DOMPurify.sanitize(marked.parse(md || ''), {
    ALLOWED_TAGS: ['p', 'h1', 'h2', 'h3', 'h4', 'strong', 'em', 'ol', 'ul', 'li', 'br', 'hr',
      'blockquote', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'code', 'pre', 'del'],
    ALLOWED_ATTR: [],
  });
}

function renderMarkdownInto(el, md) {
  const html = sanitizeMarkdown(md);
  if (html !== null) el.innerHTML = html;
  else el.textContent = md || '';
}

function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatCopyFallback(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  return formatCopyFallback(text);
}

function getEffKey(puzzle) {
  if (!puzzle) return '';
  if (puzzle.curated?.id) return `curated:${puzzle.curated.id}`;
  return `gen:${(puzzle.hand || []).join(',')}`;
}

function getChinitsuKey(puzzle) {
  if (!puzzle) return '';
  return `chi:${puzzle.suit}:${(puzzle.hand || []).join(',')}`;
}

function getScoreKey(puzzle) {
  if (!puzzle) return '';
  return `sc:${puzzle.kind}:${puzzle.han}:${puzzle.fu}:${puzzle.isDealer ? 1 : 0}:${puzzle.isTsumo ? 1 : 0}:${puzzle.winTile || ''}:${puzzle.doraIndicator || ''}`;
}

function buildScorePromptText(p) {
  if (!p) return '';
  const role = p.isDealer ? '庄' : '闲';
  const win = p.isTsumo ? '自摸' : '荣和';
  if (p.kind === 'fuhan') return `${p.fu}符${p.han}番 ${role}${win}`;
  return `场况牌型 ${role}${win}（${p.han}番${p.fu}符）`;
}

function renderPreviewBar(doc, el, info, emptyText = '悬停或点击手牌预览向听与进张') {
  el.replaceChildren();
  if (!info) {
    const hint = doc.createElement('span');
    hint.className = 'preview-hint';
    hint.textContent = emptyText;
    el.append(hint);
    return;
  }
  const lead = doc.createElement('span');
  lead.className = 'preview-main';
  if (info.afterShanten === 0 && info.waits.length) {
    lead.textContent = `切 ${formatTileText(info.tile)} → 听 ${info.waits.map(formatTileText).join(' ')}（余 ${info.totalUkeire} 枚）`;
  } else {
    lead.textContent = `切 ${formatTileText(info.tile)} → ${shantenText(info.afterShanten)} · 进张 ${info.totalUkeire} 枚`;
  }
  el.append(lead);
  if (info.isBackslide) {
    const b = doc.createElement('span');
    b.className = 'badge badge-mistake preview-badge';
    b.textContent = '退向';
    el.append(b);
  }
  if (info.furiten) {
    const f = doc.createElement('span');
    f.className = 'badge badge-mistake preview-badge';
    f.textContent = '振听';
    el.append(f);
  }
}

export function createHeqieView(container, callbacks) {
  let mode = 'efficiency';
  let mistakeRemind = readMistakeRemind();
  // Phase 11A: compact control bar; filter panel collapsed by default.
  let filtersOpen = FILTER_PANEL_DEFAULT_OPEN;
  let filterHost = null;
  let filterDocListener = null;

  // Mode 1: Efficiency heqie
  let difficulty = 'curated';
  let curatedTopic = 'all';
  let onlyUnsolved = false;
  let solvedIds = readSolvedIds();
  let currentPuzzle = pickNextCuratedPuzzle({ topic: curatedTopic, solvedIds, onlyUnsolved });
  let enrichedCache = currentPuzzle?.curated ? currentPuzzle : null;
  let chosenTile = null;

  // Mode 2: Chinitsu waits
  let chinitsuDiff = 'medium';
  let chinitsuSuit = 'random';
  let chinitsuPuzzle = generateChinitsuPuzzle({ difficulty: chinitsuDiff, suit: chinitsuSuit });
  let chinitsuSelected = new Set();
  let chinitsuResult = null;

  // Mode 3: Score drill
  let scoreSubMode = 'fuhan';
  let scorePuzzle = generateFuHanPuzzle();
  let scoreInput = '';
  let scoreResult = null;

  // 10-question Challenge state (shared across efficiency / chinitsu / score)
  let challenge = null;
  let challengeTimerId = null;
  let challengeTimerEl = null;
  let copyReportDone = false;

  // Mode 4: Mistake redo (SM-2)
  let mistakeQueue = [];
  let mistakeDueCount = 0;
  let mistakeMasteredCount = 0;
  let mistakeNextDueAt = null;
  let mistakeTotalCount = 0;
  let reviewAllEarly = false;
  let mistakeIndex = 0;
  let mistakeChoice = null;
  let mistakeResult = null;
  let mistakeSm2Feedback = '';
  let pendingTailShift = false;
  let shuffledActions = [];
  let explainLoading = false;
  let explainError = '';
  let practiceBusy = false;
  let cleanupHighlight = null;

  function stopChallengeTimer() {
    if (challengeTimerId !== null) {
      clearInterval(challengeTimerId);
      challengeTimerId = null;
    }
    challengeTimerEl = null;
  }

  function startChallengeTimer() {
    stopChallengeTimer();
    if (!challenge || !challenge.active) return;
    challengeTimerId = setInterval(() => {
      if (!challenge || !challenge.active) {
        stopChallengeTimer();
        return;
      }
      if (challengeTimerEl) {
        challengeTimerEl.textContent = formatDuration(Date.now() - challenge.startedAt);
      }
    }, 1000);
  }

  function currentChallengeSubLabel() {
    if (mode === 'efficiency') {
      if (difficulty === 'curated') {
        const t = HEQIE_TOPICS.find(x => x.key === curatedTopic);
        return t ? `专题·${t.shortLabel}` : '精选专题';
      }
      return DIFFICULTIES.find(d => d[0] === difficulty)?.[1] || '';
    }
    if (mode === 'chinitsu') {
      return CHINITSU_DIFFS.find(d => d[0] === chinitsuDiff)?.[1] || '';
    }
    if (mode === 'score') {
      return scoreSubMode === 'scenario' ? '场况符番判定' : '符番速算';
    }
    return '';
  }

  function pickUniqueEfficiencyPuzzle(seenKeys = []) {
    const excludeIds = [];
    const seenSet = new Set(seenKeys);
    for (const k of seenSet) {
      if (k.startsWith('curated:')) excludeIds.push(k.slice(8));
    }
    if (difficulty === 'curated') {
      const picked = pickNextCuratedPuzzle({
        lastId: currentPuzzle?.curated?.id || null,
        topic: curatedTopic,
        excludeIds,
        solvedIds,
        onlyUnsolved: challenge ? false : onlyUnsolved,
      });
      return picked;
    }
    for (let i = 0; i < 30; i += 1) {
      const p = generateHand(difficulty);
      if (!seenSet.has(getEffKey(p))) return p;
    }
    return generateHand(difficulty);
  }

  function pickUniqueChinitsuPuzzle(seenKeys = []) {
    const seenSet = new Set(seenKeys);
    for (let i = 0; i < 30; i += 1) {
      const p = generateChinitsuPuzzle({ difficulty: chinitsuDiff, suit: chinitsuSuit });
      if (!seenSet.has(getChinitsuKey(p))) return p;
    }
    return generateChinitsuPuzzle({ difficulty: chinitsuDiff, suit: chinitsuSuit });
  }

  function pickUniqueScorePuzzle(seenKeys = []) {
    const seenSet = new Set(seenKeys);
    for (let i = 0; i < 30; i += 1) {
      const p = scoreSubMode === 'scenario' ? generateScenarioScorePuzzle() : generateFuHanPuzzle();
      if (!seenSet.has(getScoreKey(p))) return p;
    }
    return scoreSubMode === 'scenario' ? generateScenarioScorePuzzle() : generateFuHanPuzzle();
  }

  function startChallenge(targetMode = mode) {
    stopChallengeTimer();
    copyReportDone = false;
    challenge = createChallengeState(targetMode, { subLabel: currentChallengeSubLabel(), total: CHALLENGE_TOTAL });
    if (targetMode === 'efficiency') {
      currentPuzzle = pickUniqueEfficiencyPuzzle([]);
      enrichedCache = currentPuzzle?.curated ? currentPuzzle : null;
      chosenTile = null;
    } else if (targetMode === 'chinitsu') {
      chinitsuPuzzle = pickUniqueChinitsuPuzzle([]);
      chinitsuSelected = new Set();
      chinitsuResult = null;
    } else if (targetMode === 'score') {
      scorePuzzle = pickUniqueScorePuzzle([]);
      scoreInput = '';
      scoreResult = null;
    }
    startChallengeTimer();
    render();
  }

  function exitChallenge() {
    stopChallengeTimer();
    challenge = null;
    copyReportDone = false;
    render();
  }

  function advanceActiveChallenge() {
    if (!challenge) return;
    const next = advanceChallenge(challenge);
    challenge = next;
    if (challenge.finished) {
      stopChallengeTimer();
      const saved = saveBestChallenge(challenge.mode, {
        correct: challenge.correct,
        total: challenge.total,
        elapsedMs: challenge.elapsedMs,
        grade: challenge.grade,
      });
      challenge = { ...challenge, isNewBest: saved.isNewBest };
      render();
      return;
    }
    if (challenge.mode === 'efficiency') {
      currentPuzzle = pickUniqueEfficiencyPuzzle(challenge.seenKeys);
      enrichedCache = currentPuzzle?.curated ? currentPuzzle : null;
      chosenTile = null;
    } else if (challenge.mode === 'chinitsu') {
      chinitsuPuzzle = pickUniqueChinitsuPuzzle(challenge.seenKeys);
      chinitsuSelected = new Set();
      chinitsuResult = null;
    } else if (challenge.mode === 'score') {
      scorePuzzle = pickUniqueScorePuzzle(challenge.seenKeys);
      scoreInput = '';
      scoreResult = null;
    }
    render();
  }

  // Optional desktop keyboard shortcut listener for score mode only (scoped safely).
  const onScoreKeydown = e => {
    if (mode !== 'score') return;
    if (container.closest('[hidden]')) return;
    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.closest?.('dialog[open]')) return;
    if (scoreResult) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        nextScorePuzzle();
      }
      return;
    }
    if (/^[0-9/]$/.test(e.key)) {
      e.preventDefault();
      appendScoreKey(e.key);
    } else if (e.key === '-') {
      e.preventDefault();
      appendScoreKey('/');
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      scoreInput = scoreInput.slice(0, -1);
      render();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      scoreInput = '';
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submitScoreAnswer();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onScoreKeydown);
  }

  function nextEfficiencyPuzzle() {
    if (challenge && challenge.active && challenge.mode === 'efficiency') {
      advanceActiveChallenge();
      return;
    }
    solvedIds = readSolvedIds();
    if (difficulty === 'curated') {
      currentPuzzle = pickNextCuratedPuzzle({
        lastId: currentPuzzle?.curated?.id || null,
        topic: curatedTopic,
        solvedIds,
        onlyUnsolved,
      });
      enrichedCache = currentPuzzle;
    } else {
      currentPuzzle = generateHand(difficulty);
      enrichedCache = null;
    }
    chosenTile = null;
    render();
  }

  function nextChinitsuPuzzle() {
    if (challenge && challenge.active && challenge.mode === 'chinitsu') {
      advanceActiveChallenge();
      return;
    }
    chinitsuPuzzle = generateChinitsuPuzzle({ difficulty: chinitsuDiff, suit: chinitsuSuit });
    chinitsuSelected = new Set();
    chinitsuResult = null;
    render();
  }

  function nextScorePuzzle() {
    if (challenge && challenge.active && challenge.mode === 'score') {
      advanceActiveChallenge();
      return;
    }
    scorePuzzle = scoreSubMode === 'scenario' ? generateScenarioScorePuzzle() : generateFuHanPuzzle();
    scoreInput = '';
    scoreResult = null;
    render();
  }

  function appendScoreKey(key) {
    if (scoreResult) return;
    if (scoreInput.includes('ALL')) scoreInput = '';
    if (scoreInput.length >= 12) return;
    scoreInput += key;
    render();
  }

  function submitScoreAnswer() {
    if (scoreResult || !scoreInput.trim()) return;
    const ok = checkScoreAnswer(scoreInput, scorePuzzle.score, {
      isDealer: scorePuzzle.isDealer,
      isTsumo: scorePuzzle.isTsumo,
    });
    scoreResult = { correct: ok, submitted: scoreInput.trim() };
    recordDailyAnswer('score', ok);
    if (challenge && challenge.active && challenge.mode === 'score') {
      challenge = recordChallengeAnswer(challenge, {
        key: getScoreKey(scorePuzzle),
        prompt: buildScorePromptText(scorePuzzle),
        userAnswer: scoreInput.trim(),
        expectedAnswer: scorePuzzle.score.display,
        correct: ok,
      });
    }
    render();
  }

  function syncQueue(focusMistakeId = null) {
    const all = callbacks.getMistakes?.() || [];
    const part = partitionAndSortMistakes(all);
    mistakeTotalCount = all.length;
    mistakeDueCount = part.dueCount;
    mistakeMasteredCount = part.masteredCount;
    mistakeNextDueAt = part.nextDueAt;
    mistakeQueue = reviewAllEarly ? part.all : part.due;
    if (focusMistakeId) {
      const idx = mistakeQueue.findIndex(m => m.mistake_id === focusMistakeId);
      if (idx >= 0) mistakeIndex = idx;
    }
    if (mistakeIndex >= mistakeQueue.length) mistakeIndex = Math.max(0, mistakeQueue.length - 1);
    prepareMistakeActions();
  }

  function prepareMistakeActions() {
    mistakeChoice = null;
    mistakeResult = null;
    mistakeSm2Feedback = '';
    pendingTailShift = false;
    explainError = '';
    const m = mistakeQueue[mistakeIndex];
    if (!m) {
      shuffledActions = [];
      return;
    }
    const cands = Array.isArray(m.candidates) ? m.candidates : [];
    const hasDahai = cands.some(c => c.action?.type === 'dahai');
    const nonDahai = cands.filter(c => c.action && c.action.type !== 'dahai');
    shuffledActions = hasDahai
      ? shuffled(nonDahai.map(c => c.action))
      : shuffled(cands.map(c => c.action).filter(Boolean));
  }

  function renderDailyBar(doc) {
    const d = readDailyStats();
    const acc = d.total ? `${Math.round((d.correct / d.total) * 100)}%` : '—';
    const bar = doc.createElement('div');
    bar.className = 'daily-bar tabular';
    for (const [lbl, val] of [
      ['今日', `${d.total} 题`],
      ['正确率', acc],
      ['连对', String(d.streak)],
    ]) {
      const chip = doc.createElement('span');
      chip.className = 'daily-item';
      const sm = doc.createElement('small');
      sm.textContent = lbl;
      const st = doc.createElement('strong');
      st.textContent = val;
      chip.append(sm, st);
      bar.append(chip);
    }
    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = `daily-remind-btn${mistakeRemind ? ' is-on' : ''}`;
    toggle.setAttribute('aria-pressed', String(mistakeRemind));
    toggle.textContent = mistakeRemind ? '错题提醒 开' : '错题提醒 关';
    toggle.onclick = () => {
      mistakeRemind = !mistakeRemind;
      writeMistakeRemind(mistakeRemind);
      render();
    };
    bar.append(toggle);
    return bar;
  }

  function renderModeSwitch(doc) {
    const bar = doc.createElement('div');
    bar.className = 'trainer-mode-pills';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '训练模式');
    const allMistakes = callbacks.getMistakes?.() || [];
    const dueCount = partitionAndSortMistakes(allMistakes).dueCount;
    const items = [
      ['efficiency', '牌效何切', 0],
      ['chinitsu', '清一色听牌', 0],
      ['score', '点数速算', 0],
      ['mistakes', '错题重做', mistakeRemind ? dueCount : 0],
    ];
    for (const [key, label, badge] of items) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(mode === key));
      btn.className = `pill trainer-pill${mode === key ? ' active' : ''}`;
      btn.textContent = label;
      if (badge > 0) {
        const b = doc.createElement('em');
        b.className = 'pill-soft-count tabular';
        b.textContent = String(badge);
        btn.append(b);
      }
      btn.onclick = () => {
        if (challenge) {
          stopChallengeTimer();
          challenge = null;
          copyReportDone = false;
        }
        mode = key;
        filtersOpen = false;
        if (mode === 'mistakes') {
          reviewAllEarly = false;
          syncQueue();
        }
        render();
      };
      bar.append(btn);
    }
    return bar;
  }

  function renderChallengeSegToggle(doc, targetMode) {
    const isChall = Boolean(challenge && challenge.mode === targetMode);
    const row = doc.createElement('div');
    row.className = 'challenge-seg-row';
    const seg = doc.createElement('div');
    seg.className = 'seg-tabs trainer-tabs';
    for (const [active, label, onClick] of [
      [!isChall, '自由练习', () => { if (isChall) exitChallenge(); }],
      [isChall, '10 题挑战', () => { if (!isChall || challenge.finished) startChallenge(targetMode); }],
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `seg-tab${active ? ' active' : ''}`;
      btn.textContent = label;
      btn.onclick = onClick;
      seg.append(btn);
    }
    row.append(seg);
    const best = readBestChallenge(targetMode);
    if (best && !isChall) {
      const hint = doc.createElement('span');
      hint.className = 'challenge-best-hint tabular';
      hint.textContent = `最佳 ${best.grade} · ${best.correct}/${best.total || CHALLENGE_TOTAL} (${formatDuration(best.elapsedMs)})`;
      row.append(hint);
    }
    return row;
  }

  function renderChallengeBar(doc) {
    const bar = doc.createElement('div');
    bar.className = 'challenge-bar';
    const step = doc.createElement('span');
    step.className = 'challenge-step tabular';
    step.textContent = `第 ${Math.min(challenge.total, challenge.index + 1)} / ${challenge.total} 题`;
    const track = doc.createElement('div');
    track.className = 'challenge-track';
    const fill = doc.createElement('div');
    fill.className = 'challenge-fill';
    const done = challenge.index + (challenge.answered ? 1 : 0);
    fill.style.width = `${Math.round((done / challenge.total) * 100)}%`;
    track.append(fill);
    const timer = doc.createElement('span');
    timer.className = 'challenge-timer tabular';
    timer.textContent = formatDuration(Date.now() - challenge.startedAt);
    challengeTimerEl = timer;
    const quit = doc.createElement('button');
    quit.type = 'button';
    quit.className = 'challenge-quit';
    quit.textContent = '退出';
    quit.onclick = exitChallenge;
    bar.append(step, track, timer, quit);
    return bar;
  }

  function renderChallengeSummary(doc, wrap) {
    const best = readBestChallenge(challenge.mode);
    const card = doc.createElement('div');
    card.className = 'card heqie-card challenge-summary';

    const gWrap = doc.createElement('div');
    gWrap.className = 'challenge-grade-wrap';
    const chip = doc.createElement('div');
    chip.className = `grade-chip grade-chip-${challenge.grade || 'C'}`;
    chip.textContent = challenge.grade || 'C';
    gWrap.append(chip);
    const h2 = doc.createElement('h2');
    h2.textContent = '10 题挑战完成';
    gWrap.append(h2);
    if (challenge.isNewBest) {
      const nb = doc.createElement('span');
      nb.className = 'new-best-badge';
      nb.textContent = '新纪录！';
      gWrap.append(nb);
    }
    card.append(gWrap);

    const kpis = doc.createElement('div');
    kpis.className = 'challenge-kpi-grid tabular';
    for (const [val, lbl] of [
      [`${challenge.correct} / ${challenge.total}`, '得分'],
      [formatDuration(challenge.elapsedMs), '用时'],
      [best ? `${best.grade} · ${best.correct}/${best.total || challenge.total}` : '—', '历史最佳'],
    ]) {
      const box = doc.createElement('div');
      box.className = 'challenge-kpi';
      const st = doc.createElement('strong');
      st.textContent = val;
      const sp = doc.createElement('span');
      sp.textContent = lbl;
      box.append(st, sp);
      kpis.append(box);
    }
    card.append(kpis);

    const wrongs = challenge.records.filter(r => !r.correct);
    if (wrongs.length) {
      const det = doc.createElement('details');
      det.className = 'challenge-wrongs';
      const sum = doc.createElement('summary');
      sum.textContent = `回顾本次错题（${wrongs.length} 题）`;
      det.append(sum);
      const list = doc.createElement('div');
      list.className = 'challenge-wrong-list';
      for (const w of wrongs) {
        const row = doc.createElement('div');
        row.className = 'challenge-wrong-row';
        const st = doc.createElement('strong');
        st.textContent = `第 ${w.idx} 题 · ${w.prompt}`;
        const sm = doc.createElement('small');
        sm.textContent = `你的作答：${w.userAnswer} ｜ 正解：${w.expectedAnswer}`;
        row.append(st, sm);
        list.append(row);
      }
      det.append(list);
      card.append(det);
    } else {
      const perfect = doc.createElement('p');
      perfect.className = 'curated-tip';
      perfect.textContent = '10 题全部命中，表现非常出色！';
      card.append(perfect);
    }

    const actions = doc.createElement('div');
    actions.className = 'challenge-actions';
    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'secondary challenge-copy-btn';
    copyBtn.textContent = copyReportDone ? '已复制战报' : '复制纯文本战报';
    copyBtn.onclick = async () => {
      const text = formatChallengeReport(challenge, best);
      const ok = await copyTextSafe(text);
      if (ok) {
        copyReportDone = true;
        render();
      }
    };
    const replayBtn = doc.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'primary';
    replayBtn.textContent = '再来一局';
    replayBtn.onclick = () => startChallenge(challenge.mode);
    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'secondary';
    backBtn.textContent = '返回自由练习';
    backBtn.onclick = exitChallenge;
    actions.append(copyBtn, replayBtn, backBtn);
    card.append(actions);

    wrap.append(card);
  }

  function renderUkeireList(doc, ukeire, details = null) {
    const box = doc.createElement('div');
    box.className = 'ukeire-list';
    if (!Array.isArray(ukeire) || !ukeire.length) {
      const none = doc.createElement('span');
      none.className = 'ukeire-empty';
      none.textContent = '无直接进张';
      box.append(none);
      return box;
    }
    const detailMap = new Map(Array.isArray(details) ? details.map(d => [d.tile, d]) : []);
    for (const u of ukeire) {
      const det = detailMap.get(u.tile);
      const item = doc.createElement('span');
      item.className = `ukeire-chip${det ? (det.isGoodShape ? ' is-good-shape' : ' is-bad-shape') : ''}`;
      item.append(createTileEl(doc, u.tile, 'tile-xs'));
      const cnt = doc.createElement('small');
      cnt.textContent = det ? `×${u.count}${det.isGoodShape ? '好' : ''}` : `×${u.count}`;
      item.append(cnt);
      if (det) item.title = `${formatTileText(u.tile)}：听牌余 ${det.bestWaitCount} 枚（${det.isGoodShape ? '好形' : '愚形'}）`;
      box.append(item);
    }
    return box;
  }

  function renderEfficiency(doc, wrap) {
    if (challenge && challenge.mode === 'efficiency' && challenge.finished) {
      renderChallengeSummary(doc, wrap);
      return;
    }
    const inChallenge = Boolean(challenge && challenge.active && challenge.mode === 'efficiency');

    if (!inChallenge) {
      const pills = doc.createElement('div');
      pills.className = 'filter-chips';
      for (const [key, label] of DIFFICULTIES) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `chip${difficulty === key ? ' active' : ''}`;
        btn.textContent = label;
        btn.onclick = () => {
          difficulty = key; filtersOpen = false;
          nextEfficiencyPuzzle();
        };
        pills.append(btn);
      }
      filterHost.append(pills);

      if (difficulty === 'curated') {
        const topicRow = doc.createElement('div');
        topicRow.className = 'filter-chips curated-topic-row';
        const topicOptions = [
          ['all', `全部(${HEQIE_BANK.length})`],
          ...HEQIE_TOPICS.map(t => [t.key, `${t.shortLabel}(${t.count})`]),
        ];
        for (const [key, label] of topicOptions) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = `chip${curatedTopic === key ? ' active' : ''}`;
          btn.textContent = label;
          btn.onclick = () => {
            curatedTopic = key; filtersOpen = false;
            nextEfficiencyPuzzle();
          };
          topicRow.append(btn);
        }
        filterHost.append(topicRow);

        solvedIds = readSolvedIds();
        const totalProg = countSolvedInBank(HEQIE_BANK, solvedIds, 'all');
        const topicProg = countSolvedInBank(HEQIE_BANK, solvedIds, curatedTopic);
        const progBar = doc.createElement('div');
        progBar.className = 'curated-progress-bar tabular';
        const progText = doc.createElement('span');
        progText.className = 'curated-progress-text';
        progText.textContent = curatedTopic === 'all'
          ? `已攻克 ${totalProg.solved} / ${totalProg.total}`
          : `已攻克 ${totalProg.solved}/${totalProg.total} · 本专题 ${topicProg.solved}/${topicProg.total}`;
        const track = doc.createElement('div');
        track.className = 'curated-progress-track';
        const fill = doc.createElement('div');
        fill.className = 'curated-progress-fill';
        const pct = topicProg.total ? Math.round((topicProg.solved / topicProg.total) * 100) : 0;
        fill.style.width = `${pct}%`;
        track.append(fill);
        const unsolvedBtn = doc.createElement('button');
        unsolvedBtn.type = 'button';
        unsolvedBtn.className = `unsolved-toggle-btn${onlyUnsolved ? ' is-on' : ''}`;
        unsolvedBtn.setAttribute('aria-pressed', String(onlyUnsolved));
        unsolvedBtn.textContent = onlyUnsolved ? '只刷未做 开' : '只刷未做';
        unsolvedBtn.onclick = () => {
          onlyUnsolved = !onlyUnsolved;
          nextEfficiencyPuzzle();
        };
        progBar.append(progText, track, unsolvedBtn);
        filterHost.append(progBar);
      }
    }

    if (!currentPuzzle) {
      const done = doc.createElement('div');
      done.className = 'card sm2-done-card';
      const h = doc.createElement('h3');
      h.textContent = '当前专题已全部攻克！';
      const p = doc.createElement('p');
      p.textContent = '你可以关闭「只刷未做」复习已做题目，或切换其他专题继续巩固。';
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'primary';
      btn.textContent = '显示全部题目';
      btn.onclick = () => {
        onlyUnsolved = false;
        nextEfficiencyPuzzle();
      };
      done.append(h, p, btn);
      wrap.append(done);
      return;
    }

    const card = doc.createElement('div');
    card.className = 'card heqie-card';
    if (inChallenge) card.append(renderChallengeBar(doc));
    const doraIndicators = currentPuzzle.doraIndicator ? [currentPuzzle.doraIndicator] : [];
    const doraSet = doraSetFromIndicators(doraIndicators);
    const curated = currentPuzzle.curated || null;
    const focusKey = curated?.focus || 'ukeire';
    const focusLabel = FOCUS_LABELS[focusKey] || '最大进张';

    const info = doc.createElement('div');
    info.className = 'heqie-head';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'heqie-title-wrap';
    const title = doc.createElement('h2');
    title.textContent = `当前 ${shantenText(currentPuzzle.baseShanten)}`;
    titleWrap.append(title);
    if (curated?.topicLabel) {
      const tBadge = doc.createElement('span');
      tBadge.className = 'scope-pill curated-topic-pill';
      tBadge.textContent = curated.topicLabel;
      titleWrap.append(tBadge);
      const fBadge = doc.createElement('span');
      fBadge.className = `focus-pill focus-${focusKey}`;
      fBadge.textContent = focusLabel;
      titleWrap.append(fBadge);
    }
    const hint = doc.createElement('span');
    hint.textContent = chosenTile ? '点击下方行展开进张' : '点击要切出的手牌';
    info.append(titleWrap, hint);
    card.append(info);

    const doraRow = doc.createElement('div');
    doraRow.className = 'turn-dora heqie-dora';
    const dLbl = doc.createElement('span');
    dLbl.textContent = '宝牌指示';
    doraRow.append(dLbl, renderDoraWall(doc, doraIndicators, 'tile-sm'));
    card.append(doraRow);

    const activePuzzle = chosenTile
      ? (enrichedCache || (enrichedCache = enrichGoodShape(currentPuzzle, { visibleTiles: doraIndicators, topN: 14 })))
      : currentPuzzle;
    const isCandBest = c => (curated ? isCuratedAnswerOptimal(curated, c.tile) : Boolean(c.isOptimal));
    const best = (curated
      ? activePuzzle.candidates.find(c => isCuratedAnswerOptimal(curated, c.tile))
      : activePuzzle.candidates[0]) || activePuzzle.candidates[0];
    const pickedCand = chosenTile
      ? activePuzzle.candidates.find(c => c.tile === chosenTile)
      : null;

    const previewBar = doc.createElement('div');
    previewBar.className = 'preview-bar';
    if (chosenTile) {
      renderPreviewBar(
        doc,
        previewBar,
        previewDiscard(activePuzzle.hand, chosenTile, { visibleTiles: doraIndicators }),
      );
    }

    const hand = doc.createElement('div');
    hand.className = 'heqie-hand';
    activePuzzle.hand.forEach((code, idx) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      let extra = 'heqie-tile-btn';
      if (chosenTile) {
        const cand = activePuzzle.candidates.find(c => c.tile === code);
        const opt = cand ? isCandBest(cand) : false;
        if (code === chosenTile) extra += opt ? ' is-correct' : ' is-chosen-wrong';
        else if (opt) extra += ' is-optimal';
      }
      if (idx === activePuzzle.hand.length - 1) extra += ' is-last';
      btn.className = extra;
      btn.setAttribute('aria-label', `切 ${formatTileText(code)}`);
      btn.append(createTileEl(doc, code, { isDora: doraSet.has(deakaTile(code)) }));

      if (chosenTile) {
        const showPv = () => renderPreviewBar(
          doc,
          previewBar,
          previewDiscard(activePuzzle.hand, code, { visibleTiles: doraIndicators }),
        );
        btn.addEventListener('mouseenter', showPv);
        btn.addEventListener('focus', showPv);
        btn.addEventListener('click', showPv);
      } else {
        btn.onclick = () => {
          if (chosenTile) return;
          chosenTile = code;
          const cand = currentPuzzle.candidates.find(c => c.tile === code);
          const ok = curated
            ? isCuratedAnswerOptimal(curated, code)
            : Boolean(cand?.isOptimal);
          recordDailyAnswer('efficiency', ok);
          if (ok && curated?.id) {
            solvedIds = markCuratedSolved(curated.id);
          }
          if (inChallenge) {
            const bestList = curated?.bestDiscards || [currentPuzzle.candidates[0]?.tile].filter(Boolean);
            challenge = recordChallengeAnswer(challenge, {
              key: getEffKey(currentPuzzle),
              prompt: curated ? `${curated.topicLabel}（${shantenText(currentPuzzle.baseShanten)}）` : `${shantenText(currentPuzzle.baseShanten)} 何切`,
              userAnswer: `切 ${formatTileText(code)}`,
              expectedAnswer: bestList.slice(0, 3).map(t => `切 ${formatTileText(t)}`).join(' / '),
              correct: ok,
            });
          }
          render();
        };
      }
      hand.append(btn);
    });
    card.append(hand);
    if (chosenTile) {
      card.append(previewBar);
      cleanupHighlight = bindSameTileHighlight(card, hand);
    }

    if (pickedCand) {
      const pickedIsBest = isCandBest(pickedCand);
      const result = doc.createElement('div');
      result.className = 'heqie-result';

      // Minimal Xpilot-style inline verdict bar + right-aligned zero-scroll "下一题 →" button.
      const verdictBar = doc.createElement('div');
      verdictBar.className = 'verdict-action-bar';
      const verdictLeft = doc.createElement('div');
      verdictLeft.className = 'verdict-left';
      const badge = doc.createElement('span');
      let tip = '';
      if (pickedIsBest) {
        badge.className = 'badge badge-brilliant';
        badge.textContent = '最优解！';
      } else if (pickedCand.isBackslide) {
        badge.className = 'badge badge-mistake';
        badge.textContent = '退向了';
      } else if (
        pickedCand.isRed &&
        pickedCand.afterShanten === best.afterShanten &&
        pickedCand.totalUkeire === best.totalUkeire
      ) {
        badge.className = 'badge badge-inaccuracy';
        badge.textContent = '可留赤宝';
        tip = '切普通 5 与切赤 5 的进张一致，优先留赤宝牌提升打点。';
      } else {
        badge.className = 'badge badge-inaccuracy';
        badge.textContent = '可优化';
      }
      const diffTxt = doc.createElement('span');
      diffTxt.className = 'dq-text tabular';
      const gap = best.totalUkeire - pickedCand.totalUkeire;
      if (pickedCand.isBackslide) {
        diffTxt.textContent = `切后 ${shantenText(pickedCand.afterShanten)}`;
      } else if (curated?.focus === 'good_shape' && typeof best.goodShapeRate === 'number' && typeof pickedCand.goodShapeRate === 'number') {
        diffTxt.textContent = pickedIsBest
          ? `好形${Math.round(pickedCand.goodShapeRate * 100)}% · ${pickedCand.totalUkeire}枚`
          : `好形${Math.round(pickedCand.goodShapeRate * 100)}% vs 最优${Math.round(best.goodShapeRate * 100)}%`;
      } else {
        diffTxt.textContent = gap > 0
          ? `少 ${gap} 枚`
          : `最优 ${best.totalUkeire} 枚`;
      }
      verdictLeft.append(badge, diffTxt);
      if (curated) {
        const fTag = doc.createElement('span');
        fTag.className = `focus-pill focus-${focusKey}`;
        fTag.textContent = focusLabel;
        verdictLeft.append(fTag);
      }

      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'primary next-inline';
      nextBtn.textContent = inChallenge && challenge.index >= challenge.total - 1
        ? '查看成绩单 →'
        : '下一题 →';
      nextBtn.onclick = nextEfficiencyPuzzle;
      verdictBar.append(verdictLeft, nextBtn);
      result.append(verdictBar);

      const tacticalTip = tip || curated?.tip || '';
      if (tacticalTip) {
        const tipP = doc.createElement('p');
        tipP.className = 'curated-tip';
        tipP.textContent = tacticalTip;
        result.append(tipP);
      }

      // Single unified collapsed accordion list (Top-5 + user pick pinned first if outside Top-5).
      const topFive = activePuzzle.candidates.slice(0, 5);
      const bestPinned = curated ? activePuzzle.candidates.filter(c => isCandBest(c)) : [];
      const baseList = [...topFive];
      for (const bp of bestPinned) {
        if (!baseList.some(c => c.tile === bp.tile)) baseList.unshift(bp);
      }
      const displayList = baseList.some(c => c.tile === chosenTile)
        ? baseList
        : [pickedCand, ...baseList];
      const list = doc.createElement('div');
      list.className = 'cand-list cand-list-minimal';
      const maxU = Math.max(1, ...displayList.map(c => c.totalUkeire), best.totalUkeire);
      for (const c of displayList) {
        const opt = isCandBest(c);
        const det = doc.createElement('details');
        det.className = `cand-row cand-accordion${opt ? ' is-expected' : ''}${c.tile === chosenTile ? ' is-actual' : ''}`;
        // Always start collapsed for calm, distraction-free mobile scanning.
        det.open = false;

        const sum = doc.createElement('summary');
        sum.className = 'cand-acc-summary';
        const rTop = doc.createElement('div');
        rTop.className = 'cand-top';
        const act = doc.createElement('span');
        act.className = 'cand-action';
        act.textContent = `切 ${formatTileText(c.tile)}`;
        if (opt) {
          const b = doc.createElement('em');
          b.className = 'tag-expected';
          b.textContent = '最优';
          act.append(b);
        }
        if (c.tile === chosenTile) {
          const b = doc.createElement('em');
          b.className = 'tag-actual';
          b.textContent = '你的';
          act.append(b);
        }
        const met = doc.createElement('span');
        met.className = 'cand-metrics tabular';
        const gsText = typeof c.goodShapeRate === 'number'
          ? ` · 好形${Math.round(c.goodShapeRate * 100)}%`
          : '';
        const shText = c.isBackslide ? '·退' : '';
        met.textContent = `${shantenText(c.afterShanten)}${shText} · ${c.totalUkeire}枚${gsText}`;
        const chev = doc.createElement('span');
        chev.className = 'acc-chev';
        chev.textContent = '▾';
        met.append(chev);
        rTop.append(act, met);

        const track = doc.createElement('div');
        track.className = 'bar-track bar-slim';
        const fill = doc.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${Math.max(2, Math.min(100, (c.totalUkeire / maxU) * 100))}%`;
        track.append(fill);

        sum.append(rTop, track);
        det.append(sum);

        const body = doc.createElement('div');
        body.className = 'cand-acc-body';
        body.append(renderUkeireList(doc, c.ukeire, c.ukeireDetails));
        if (typeof c.goodShapeRate === 'number') {
          const note = doc.createElement('small');
          note.className = 'good-shape-note tabular';
          note.textContent = `好形进张 ${c.goodShapeUkeire}/${c.totalUkeire} 枚（摸入后听牌余 ≥6 枚为好形，标「好」）`;
          body.append(note);
        }
        det.append(body);
        list.append(det);
      }
      result.append(list);
      card.append(result);
    }

    wrap.append(card);
  }

  function renderChinitsu(doc, wrap) {
    if (challenge && challenge.mode === 'chinitsu' && challenge.finished) {
      renderChallengeSummary(doc, wrap);
      return;
    }
    const inChallenge = Boolean(challenge && challenge.active && challenge.mode === 'chinitsu');

    if (!inChallenge) {
      const controls = doc.createElement('div');
      controls.className = 'heqie-top';

      const diffRow = doc.createElement('div');
      diffRow.className = 'filter-chips';
      for (const [key, label] of CHINITSU_DIFFS) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `chip${chinitsuDiff === key ? ' active' : ''}`;
        btn.textContent = label;
        btn.onclick = () => {
          chinitsuDiff = key; filtersOpen = false;
          nextChinitsuPuzzle();
        };
        diffRow.append(btn);
      }

      const suitRow = doc.createElement('div');
      suitRow.className = 'filter-chips';
      for (const [key, label] of CHINITSU_SUITS) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `chip${chinitsuSuit === key ? ' active' : ''}`;
        btn.textContent = label;
        btn.onclick = () => {
          chinitsuSuit = key; filtersOpen = false;
          nextChinitsuPuzzle();
        };
        suitRow.append(btn);
      }
      controls.append(diffRow, suitRow);
      filterHost.append(controls);
    }

    const card = doc.createElement('div');
    card.className = 'card heqie-card';
    if (inChallenge) card.append(renderChallengeBar(doc));

    const head = doc.createElement('div');
    head.className = 'heqie-head';
    const title = doc.createElement('h2');
    title.textContent = `清一色听牌 · ${SUIT_LABELS[chinitsuPuzzle.suit] || ''}`;
    const hint = doc.createElement('span');
    hint.textContent = chinitsuResult
      ? `共 ${chinitsuPuzzle.waits.length} 面听`
      : '点选全部可胡的听牌（已排除满4张伪听）';
    head.append(title, hint);
    card.append(head);

    const hand = doc.createElement('div');
    hand.className = 'chinitsu-hand';
    for (const code of chinitsuPuzzle.hand) {
      hand.append(createTileEl(doc, code, { extraClass: 'chinitsu-tile' }));
    }
    card.append(hand);

    const pad = doc.createElement('div');
    pad.className = 'chinitsu-pad';
    const waitSet = new Set(chinitsuPuzzle.waits);
    for (let r = 1; r <= 9; r += 1) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const picked = chinitsuSelected.has(r);
      const isWait = waitSet.has(r);
      let cls = 'chinitsu-key';
      if (chinitsuResult) {
        if (picked && isWait) cls += ' is-hit';
        else if (!picked && isWait) cls += ' is-missed';
        else if (picked && !isWait) cls += ' is-wrong';
      } else if (picked) {
        cls += ' is-selected';
      }
      btn.className = cls;
      btn.disabled = Boolean(chinitsuResult);
      btn.setAttribute('aria-pressed', String(picked));
      btn.setAttribute('aria-label', `${r}${chinitsuPuzzle.suit}`);
      btn.append(createTileEl(doc, `${r}${chinitsuPuzzle.suit}`, 'tile-sm'));
      const num = doc.createElement('small');
      num.textContent = String(r);
      btn.append(num);
      btn.onclick = () => {
        if (chinitsuResult) return;
        if (chinitsuSelected.has(r)) chinitsuSelected.delete(r);
        else chinitsuSelected.add(r);
        render();
      };
      pad.append(btn);
    }
    card.append(pad);

    if (!chinitsuResult) {
      const submit = doc.createElement('button');
      submit.type = 'button';
      submit.className = 'primary';
      submit.disabled = chinitsuSelected.size === 0;
      submit.textContent = chinitsuSelected.size
        ? `确认听牌（已选 ${chinitsuSelected.size} 张）`
        : '请先选择听牌';
      submit.onclick = () => {
        if (!chinitsuSelected.size) return;
        const hits = chinitsuPuzzle.waits.filter(w => chinitsuSelected.has(w));
        const missed = chinitsuPuzzle.waits.filter(w => !chinitsuSelected.has(w));
        const wrong = [...chinitsuSelected].filter(w => !waitSet.has(w));
        const perfect = missed.length === 0 && wrong.length === 0;
        chinitsuResult = { perfect, hits, missed, wrong };
        recordDailyAnswer('chinitsu', perfect);
        if (inChallenge) {
          const pickedRanks = [...chinitsuSelected].sort((a, b) => a - b);
          challenge = recordChallengeAnswer(challenge, {
            key: getChinitsuKey(chinitsuPuzzle),
            prompt: `清一色·${SUIT_LABELS[chinitsuPuzzle.suit] || ''}（${chinitsuPuzzle.waits.length}面听）`,
            userAnswer: pickedRanks.length ? pickedRanks.join(' ') : '未选',
            expectedAnswer: chinitsuPuzzle.waits.join(' '),
            correct: perfect,
          });
        }
        render();
      };
      card.append(submit);
    } else {
      const res = doc.createElement('div');
      res.className = 'heqie-result';
      const verdictBar = doc.createElement('div');
      verdictBar.className = 'verdict-action-bar';
      const verdictLeft = doc.createElement('div');
      verdictLeft.className = 'verdict-left';
      const b = doc.createElement('span');
      b.className = chinitsuResult.perfect ? 'badge badge-brilliant' : 'badge badge-mistake';
      b.textContent = chinitsuResult.perfect
        ? '全部找对！'
        : `漏听 ${chinitsuResult.missed.length} · 误选 ${chinitsuResult.wrong.length}`;
      const legend = doc.createElement('span');
      legend.className = 'chinitsu-legend';
      legend.textContent = '绿=对 · 金=漏 · 红=误';
      verdictLeft.append(b, legend);
      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'primary next-inline';
      nextBtn.textContent = inChallenge && challenge.index >= challenge.total - 1
        ? '查看成绩单 →'
        : '下一题 →';
      nextBtn.onclick = nextChinitsuPuzzle;
      verdictBar.append(verdictLeft, nextBtn);
      res.append(verdictBar);

      const decWrap = doc.createElement('details');
      decWrap.className = 'cand-row cand-accordion';
      const decSum = doc.createElement('summary');
      decSum.className = 'cand-acc-summary';
      const decHead = doc.createElement('div');
      decHead.className = 'cand-top';
      decHead.append(
        Object.assign(doc.createElement('span'), { className: 'cand-action', textContent: `展开面子拆解（共 ${chinitsuPuzzle.waits.length} 面听）` }),
        Object.assign(doc.createElement('span'), { className: 'acc-chev', textContent: '▾' })
      );
      decSum.append(decHead);
      decWrap.append(decSum);
      const list = doc.createElement('div');
      list.className = 'wait-decomp-list cand-acc-body';
      for (const w of chinitsuPuzzle.waitDetails) {
        const row = doc.createElement('div');
        row.className = 'wait-decomp-row';
        const left = doc.createElement('div');
        left.className = 'wait-decomp-head';
        left.append(createTileEl(doc, w.tile, 'tile-xs'));
        const st = doc.createElement('strong');
        st.textContent = `${formatTileText(w.tile)}（余 ${w.remaining} 枚）`;
        const tags = doc.createElement('span');
        tags.className = 'wait-shapes';
        tags.textContent = w.shapes.join(' / ');
        left.append(st, tags);
        const dec = doc.createElement('small');
        dec.textContent = w.decompositionText;
        row.append(left, dec);
        list.append(row);
      }
      decWrap.append(list);
      res.append(decWrap);
      card.append(res);
    }

    wrap.append(card);
  }

  function renderScore(doc, wrap) {
    if (challenge && challenge.mode === 'score' && challenge.finished) {
      renderChallengeSummary(doc, wrap);
      return;
    }
    const inChallenge = Boolean(challenge && challenge.active && challenge.mode === 'score');

    if (!inChallenge) {
      const subTabs = doc.createElement('div');
      subTabs.className = 'seg-tabs trainer-tabs';
      for (const [key, label] of [['fuhan', '符番速算'], ['scenario', '场况符番判定']]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `seg-tab${scoreSubMode === key ? ' active' : ''}`;
        btn.textContent = label;
        btn.onclick = () => {
          if (scoreSubMode === key) return;
          scoreSubMode = key; filtersOpen = false;
          nextScorePuzzle();
        };
        subTabs.append(btn);
      }
      filterHost.append(subTabs);
    }

    const card = doc.createElement('div');
    card.className = 'card heqie-card';
    if (inChallenge) card.append(renderChallengeBar(doc));
    const p = scorePuzzle;
    const roleLabel = p.isDealer ? '庄家' : '闲家';
    const winLabel = p.isTsumo ? '自摸' : '荣和';

    const promptBox = doc.createElement('div');
    promptBox.className = 'score-prompt';
    const badgeRow = doc.createElement('div');
    badgeRow.className = 'score-tags';
    const rTag = doc.createElement('span');
    rTag.className = `badge ${p.isDealer ? 'badge-brilliant' : 'badge-good'}`;
    rTag.textContent = roleLabel;
    const wTag = doc.createElement('span');
    wTag.className = 'badge badge-inaccuracy';
    wTag.textContent = winLabel;
    badgeRow.append(rTag, wTag);
    if (p.kind === 'scenario') {
      const windTag = doc.createElement('span');
      windTag.className = 'scope-pill';
      windTag.textContent = `场${formatTileText(p.roundWind)} / 自${formatTileText(p.seatWind)}`;
      badgeRow.append(windTag);
      if (p.isRiichi) {
        const lTag = doc.createElement('span');
        lTag.className = 'badge badge-mistake';
        lTag.textContent = '立直';
        badgeRow.append(lTag);
      }
    }
    promptBox.append(badgeRow);

    if (p.kind === 'fuhan') {
      const big = doc.createElement('div');
      big.className = 'score-fuhan-big tabular';
      big.textContent = `${p.fu}符 ${p.han}番`;
      const sub = doc.createElement('small');
      sub.textContent = p.isTsumo
        ? (p.isDealer ? '输入各家支付（如 2000 或 2000 ALL）' : '输入 子/亲 支付（如 1000/2000）')
        : '雀魂标准计分（非切上满贯），输入荣和点数';
      promptBox.append(big, sub);
    } else {
      const doraRow = doc.createElement('div');
      doraRow.className = 'turn-dora heqie-dora';
      const dl = doc.createElement('span');
      dl.textContent = '宝牌指示';
      doraRow.append(dl, renderDoraWall(doc, [p.doraIndicator], 'tile-sm'));
      promptBox.append(doraRow);

      const handRow = doc.createElement('div');
      handRow.className = 'hand-tiles hand-row-single';
      const sorted = sortHandTiles(p.concealed, false);
      sorted.forEach(c => {
        const el = createTileEl(doc, c);
        el.classList.add('hand-slot-tile');
        handRow.append(el);
      });
      const winEl = createTileEl(doc, p.winTile, { isDraw: true });
      winEl.classList.add('hand-slot-tile');
      handRow.append(winEl);
      promptBox.append(handRow);

      if (Array.isArray(p.melds) && p.melds.length) {
        const mRow = doc.createElement('div');
        mRow.className = 'fuuro-row';
        const ml = doc.createElement('span');
        ml.textContent = '副露：';
        mRow.append(ml);
        for (const m of p.melds) {
          const box = doc.createElement('span');
          box.className = 'meld-tile-group';
          const lbl = doc.createElement('small');
          lbl.textContent = m.open ? '明' : '暗杠';
          box.append(lbl);
          for (const t of m.tiles) box.append(createTileEl(doc, t, 'tile-xs'));
          mRow.append(box);
        }
        promptBox.append(mRow);
      }

      const sub = doc.createElement('small');
      sub.textContent = p.isTsumo
        ? (p.isDealer ? '计算最终点数（输入各家支付，如 2000 或 2000 ALL）' : '计算最终点数（子/亲，如 1000/2000）')
        : '计算荣和最终点数（雀魂非切上满贯）';
      promptBox.append(sub);
    }
    card.append(promptBox);

    // Custom display box (never triggers mobile soft keyboard).
    const display = doc.createElement('div');
    display.className = `score-display tabular${scoreResult ? (scoreResult.correct ? ' is-correct' : ' is-wrong') : ''}`;
    display.setAttribute('aria-live', 'polite');
    display.textContent = scoreInput || (p.isTsumo && !p.isDealer ? '例如 1000/2000' : '点击下方按键输入');
    if (!scoreInput) display.classList.add('is-placeholder');
    card.append(display);

    if (!scoreResult) {
      const limits = doc.createElement('div');
      limits.className = 'score-limits';
      for (const [key, label] of LIMIT_KEYS) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'score-limit-btn';
        btn.textContent = label;
        btn.onclick = () => {
          scoreInput = limitScorePreset(key, { isDealer: p.isDealer, isTsumo: p.isTsumo });
          render();
        };
        limits.append(btn);
      }
      card.append(limits);

      const keypad = doc.createElement('div');
      keypad.className = 'score-keypad';
      const keys = ['7', '8', '9', '退格', '4', '5', '6', '/', '1', '2', '3', '清空', '0', '00', '确认'];
      for (const k of keys) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `score-key tabular${k === '确认' ? ' is-submit' : ''}`;
        btn.textContent = k;
        if (k === '确认') {
          btn.disabled = !scoreInput.trim();
          btn.onclick = submitScoreAnswer;
        } else if (k === '退格') {
          btn.onclick = () => {
            scoreInput = scoreInput.includes('ALL') ? '' : scoreInput.slice(0, -1);
            render();
          };
        } else if (k === '清空') {
          btn.onclick = () => {
            scoreInput = '';
            render();
          };
        } else {
          btn.onclick = () => appendScoreKey(k);
        }
        keypad.append(btn);
      }
      card.append(keypad);
    } else {
      const res = doc.createElement('div');
      res.className = 'heqie-result';
      const verdictBar = doc.createElement('div');
      verdictBar.className = 'verdict-action-bar';
      const verdictLeft = doc.createElement('div');
      verdictLeft.className = 'verdict-left';
      const b = doc.createElement('span');
      b.className = scoreResult.correct ? 'badge badge-brilliant' : 'badge badge-mistake';
      b.textContent = scoreResult.correct ? '回答正确！' : '差一点';
      const ans = doc.createElement('strong');
      ans.className = 'tabular';
      ans.textContent = `${p.score.display}${p.score.limit ? `（${p.score.limit}）` : ''}`;
      verdictLeft.append(b, ans);
      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'primary next-inline';
      nextBtn.textContent = inChallenge && challenge.index >= challenge.total - 1
        ? '查看成绩单 →'
        : '下一题 →';
      nextBtn.onclick = nextScorePuzzle;
      verdictBar.append(verdictLeft, nextBtn);
      res.append(verdictBar);

      if (p.kind === 'fuhan') {
        const formula = doc.createElement('div');
        formula.className = 'fu-breakdown tabular';
        const rawBase = p.fu * (2 ** (p.han + 2));
        formula.textContent = p.han >= 5
          ? `${p.han}番 → 固定满贯系基本点 ${p.score.base} → ${roleLabel}${winLabel} ${p.score.display}`
          : `基本点 = ${p.fu} × 2^(${p.han}+2) = ${rawBase}${rawBase >= 2000 ? '（满贯封顶 2000）' : ''} → 向上取整至百位 = ${p.score.display}`;
        res.append(formula);
      } else {
        const yakuBox = doc.createElement('div');
        yakuBox.className = 'yaku-list';
        for (const y of p.yakuList) {
          const tag = doc.createElement('span');
          tag.className = 'style-tag tabular';
          tag.textContent = `${y.name} ${y.han}番`;
          yakuBox.append(tag);
        }
        res.append(yakuBox);

        const fuBox = doc.createElement('div');
        fuBox.className = 'fu-breakdown tabular';
        const itemsTxt = p.fuBreakdown.map(x => `${x.label} +${x.fu}`).join(' · ');
        fuBox.textContent = `总计 ${p.han}番 ${p.fu}符（${itemsTxt}${p.rawFu !== p.fu ? ` → 进位 ${p.fu}` : ''}）`;
        res.append(fuBox);
      }
      card.append(res);
    }

    wrap.append(card);
  }

  function isAnswerCorrect(mistake, action) {
    if (actionsMatch(action, mistake.expected)) return true;
    const cands = Array.isArray(mistake.candidates) ? mistake.candidates : [];
    const qs = cands.map(c => c.q_value).filter(q => typeof q === 'number' && Number.isFinite(q));
    if (!qs.length) return false;
    const bestQ = Math.max(...qs);
    return cands.some(c => actionsMatch(action, c.action) && c.q_value >= bestQ - 1e-6);
  }

  async function submitMistakeAnswer(mistake, action) {
    if (mistakeResult || practiceBusy) return;
    mistakeChoice = action;
    const correct = isAnswerCorrect(mistake, action);
    mistakeResult = { correct, action };
    const nextSm2 = recordSm2Review(mistake.mistake_id, correct);
    mistakeSm2Feedback = formatSm2Feedback(nextSm2, correct);
    pendingTailShift = !correct && mistakeQueue.length > 1;
    recordDailyAnswer('mistakes', correct);
    practiceBusy = true;
    render();
    try {
      const updated = await callbacks.recordPractice?.(mistake, correct);
      if (updated && mistakeQueue[mistakeIndex]?.mistake_id === updated.mistake_id) {
        mistakeQueue[mistakeIndex] = { ...updated, sm2: nextSm2 };
      }
    } catch (err) {
      explainError = err?.message || '练习进度保存失败。';
    } finally {
      practiceBusy = false;
      render();
    }
  }

  function renderMistakeRedo(doc, wrap) {
    const statusBar = doc.createElement('div');
    statusBar.className = 'sm2-status-bar tabular';
    const stText = doc.createElement('span');
    stText.className = 'sm2-status-text';
    stText.innerHTML = `今日待复习 <strong>${mistakeDueCount}</strong> 题 · 已掌握 <strong>${mistakeMasteredCount}</strong> 题`;
    statusBar.append(stText);
    if (reviewAllEarly) {
      const exitEarly = doc.createElement('button');
      exitEarly.type = 'button';
      exitEarly.className = 'unsolved-toggle-btn is-on';
      exitEarly.textContent = '提前巩固中 · 切回待复习';
      exitEarly.onclick = () => {
        reviewAllEarly = false;
        mistakeIndex = 0;
        syncQueue();
        render();
      };
      statusBar.append(exitEarly);
    }
    filterHost.append(statusBar);

    const notice = doc.createElement('small');
    notice.className = 'trainer-note';
    notice.textContent = callbacks.isStorageEnabled?.()
      ? '练习进度已同步至服务端；SM-2 复习计划保存于此浏览器。'
      : '服务端存储未启用，错题与 SM-2 复习计划均暂存于此浏览器。';
    filterHost.append(notice);

    if (!mistakeTotalCount) {
      const empty = doc.createElement('div');
      empty.className = 'card turn-empty';
      empty.textContent = '错题本暂时为空。先去「复盘 → 逐巡对比」中收藏几道典型恶手或关键抉择吧！';
      wrap.append(empty);
      return;
    }

    if (!mistakeQueue.length) {
      const done = doc.createElement('div');
      done.className = 'card sm2-done-card';
      const h = doc.createElement('h3');
      h.textContent = '今日到期错题已全部完成！';
      const p = doc.createElement('p');
      p.textContent = `已掌握 ${mistakeMasteredCount} 题 · ${formatNextDueCountdown(mistakeNextDueAt)}`;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'primary';
      btn.textContent = '提前巩固全部错题';
      btn.onclick = () => {
        reviewAllEarly = true;
        mistakeIndex = 0;
        syncQueue();
        render();
      };
      done.append(h, p, btn);
      wrap.append(done);
      return;
    }

    const m = mistakeQueue[mistakeIndex];
    const is3p = String(m.game_mode || '').startsWith('3p_') || (Array.isArray(m.scores) && m.scores.length === 3);
    const nplayers = is3p ? 3 : 4;
    const doraSet = doraSetFromIndicators(m.dora_markers, is3p);
    const nav = doc.createElement('div');
    nav.className = 'turn-nav';
    const prev = doc.createElement('button');
    prev.type = 'button';
    prev.className = 'nav-btn';
    prev.disabled = mistakeIndex <= 0;
    prev.textContent = '← 上一题';
    prev.onclick = () => {
      mistakeIndex = Math.max(0, mistakeIndex - 1);
      prepareMistakeActions();
      render();
    };
    const pos = doc.createElement('span');
    pos.className = 'tabular';
    const pc = Number(m.practice_count || 0);
    const cc = Number(m.correct_count || 0);
    pos.textContent = `${mistakeIndex + 1} / ${mistakeQueue.length} · 已练${pc}次(对${cc})`;
    const next = doc.createElement('button');
    next.type = 'button';
    next.className = 'nav-btn';
    next.disabled = mistakeIndex >= mistakeQueue.length - 1;
    next.textContent = '下一题 →';
    next.onclick = () => {
      mistakeIndex = Math.min(mistakeQueue.length - 1, mistakeIndex + 1);
      prepareMistakeActions();
      render();
    };
    nav.append(prev, pos, next);
    wrap.append(nav);

    const card = doc.createElement('div');
    card.className = 'card heqie-card';

    const table = doc.createElement('div');
    table.className = 'turn-table';
    const head = doc.createElement('div');
    head.className = 'turn-meta';
    const tTitle = doc.createElement('strong');
    tTitle.textContent = `${m.round_label || ''}${m.honba ? ` ${m.honba}本场` : ''} · 第${m.junme ?? '?'}巡`;
    const tSub = doc.createElement('span');
    tSub.textContent = `余牌 ${m.tiles_left ?? '?'}${m.self_wind ? ` · 自风${m.self_wind}` : ''}`;
    head.append(tTitle, tSub);
    table.append(head);

    const doraRow = doc.createElement('div');
    doraRow.className = 'turn-dora';
    const dl = doc.createElement('span');
    dl.textContent = '宝牌指示';
    doraRow.append(dl, renderDoraWall(doc, m.dora_markers || [], 'tile-sm'));
    if (m.trigger_tile && m.last_actor !== m.actor && m.last_actor !== null && m.last_actor !== undefined) {
      const trig = doc.createElement('span');
      trig.className = 'turn-trigger';
      trig.textContent = `触发: ${WINDS[m.last_actor] || ''}家 ${formatTileText(m.trigger_tile)}`;
      doraRow.append(trig);
    }
    table.append(doraRow);

    if (Array.isArray(m.scores) && m.scores.length === nplayers) {
      const scoresGrid = doc.createElement('div');
      scoresGrid.className = 'turn-scores';
      for (let s = 0; s < nplayers; s += 1) {
        const seat = doc.createElement('div');
        const isRiichi = Array.isArray(m.riichi_seats) && m.riichi_seats.includes(s);
        seat.className = `seat-pill${s === m.actor ? ' is-self' : ''}${isRiichi ? ' is-riichi' : ''}`;
        const n = doc.createElement('span');
        n.textContent = s === m.actor ? '自家' : `${WINDS[s]}家`;
        const v = doc.createElement('strong');
        v.className = 'tabular';
        v.textContent = Number(m.scores[s]).toLocaleString();
        seat.append(n, v);
        if (isRiichi) {
          const r = doc.createElement('em');
          r.textContent = '立直';
          seat.append(r);
        }
        if (is3p && (m.kita_counts?.[s] || 0) > 0) {
          const k = doc.createElement('em');
          k.textContent = `北×${m.kita_counts[s]}`;
          seat.append(k);
        }
        scoresGrid.append(seat);
      }
      table.append(scoresGrid);
    }

    if (Array.isArray(m.rivers) && m.rivers.some(r => Array.isArray(r) && r.length)) {
      const det = doc.createElement('details');
      det.className = 'turn-rivers';
      const sum = doc.createElement('summary');
      sum.textContent = is3p ? '查看三家牌河' : '查看四家牌河';
      det.append(sum);
      for (let s = 0; s < nplayers; s += 1) {
        const row = doc.createElement('div');
        row.className = 'river-row';
        const lbl = doc.createElement('span');
        lbl.className = 'river-seat';
        lbl.textContent = s === m.actor ? '自' : WINDS[s];
        const tilesWrap = doc.createElement('div');
        tilesWrap.className = 'river-tiles';
        for (const c of m.rivers[s] || []) {
          tilesWrap.append(createTileEl(doc, c, {
            extraClass: 'tile-xs',
            isDora: doraSet.has(deakaTile(c)),
          }));
        }
        row.append(lbl, tilesWrap);
        det.append(row);
      }
      table.append(det);
    }

    const cands = Array.isArray(m.candidates) ? m.candidates : [];
    const hasDahai = cands.some(c => c.action?.type === 'dahai');
    const handHead = doc.createElement('div');
    handHead.className = 'turn-hand-head';
    const ht = doc.createElement('span');
    ht.textContent = `自家手牌 · ${shantenText(m.shanten)}${hasDahai && !mistakeResult ? ' · 点击手牌切出' : ''}`;
    handHead.append(ht);
    if (m.at_furiten) {
      const fur = doc.createElement('span');
      fur.className = 'badge badge-mistake';
      fur.textContent = '振听';
      handHead.append(fur);
    }
    table.append(handHead);

    const rawTehai = Array.isArray(m.tehai) ? m.tehai : [];
    const tehai = sortHandTiles(rawTehai, rawTehai.length % 3 === 2 && m.last_actor === m.actor);
    const handRow = doc.createElement('div');
    handRow.className = hasDahai ? 'heqie-hand' : 'hand-tiles hand-row-single';
    tehai.forEach((code, idx) => {
      const isDora = doraSet.has(deakaTile(code));
      const isDraw = tehai.length % 3 === 2 && idx === tehai.length - 1 && m.last_actor === m.actor;
      if (hasDahai) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        let cls = 'heqie-tile-btn';
        const action = { type: 'dahai', pai: code };
        if (mistakeResult) {
          if (actionsMatch(action, mistakeChoice)) {
            cls += mistakeResult.correct ? ' is-correct' : ' is-chosen-wrong';
          } else if (actionsMatch(action, m.expected)) {
            cls += ' is-optimal';
          }
        }
        if (isDraw) cls += ' is-last';
        btn.className = cls;
        btn.disabled = Boolean(mistakeResult || practiceBusy);
        btn.append(createTileEl(doc, code, { isDora }));
        btn.onclick = () => submitMistakeAnswer(m, action);
        handRow.append(btn);
      } else {
        const el = createTileEl(doc, code, { isDora, isDraw });
        el.classList.add('hand-slot-tile');
        handRow.append(el);
      }
    });
    table.append(handRow);

    if (Array.isArray(m.fuuros) && m.fuuros.length) {
      const fRow = doc.createElement('div');
      fRow.className = 'fuuro-row';
      const fl = doc.createElement('span');
      fl.textContent = '副露：';
      fRow.append(fl);
      for (const f of m.fuuros) {
        const chip = doc.createElement('span');
        chip.className = 'fuuro-chip';
        chip.textContent = formatAction(f);
        fRow.append(chip);
      }
      table.append(fRow);
    }

    if (shuffledActions.length) {
      const actPrompt = doc.createElement('div');
      actPrompt.className = 'action-prompt';
      const apLbl = doc.createElement('small');
      apLbl.textContent = hasDahai ? '或选择其他动作：' : '请选择你的动作：';
      actPrompt.append(apLbl);
      const actGrid = doc.createElement('div');
      actGrid.className = 'action-btn-grid';
      for (const action of shuffledActions) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        let cls = 'choice-btn';
        if (mistakeResult) {
          if (actionsMatch(action, mistakeChoice)) {
            cls += mistakeResult.correct ? ' is-correct' : ' is-chosen-wrong';
          } else if (actionsMatch(action, m.expected)) {
            cls += ' is-optimal';
          }
        }
        btn.className = cls;
        btn.disabled = Boolean(mistakeResult || practiceBusy);
        btn.textContent = formatAction(action);
        btn.onclick = () => submitMistakeAnswer(m, action);
        actGrid.append(btn);
      }
      actPrompt.append(actGrid);
      table.append(actPrompt);
    }

    card.append(table);
    cleanupHighlight = bindSameTileHighlight(card, handRow);

    if (mistakeResult) {
      const rev = doc.createElement('div');
      rev.className = 'heqie-result';
      const headLine = doc.createElement('div');
      headLine.className = 'cmp-head';
      const badgeGroup = doc.createElement('div');
      badgeGroup.className = 'badge-group';
      const vb = doc.createElement('span');
      vb.className = mistakeResult.correct ? 'badge badge-brilliant' : 'badge badge-mistake';
      vb.textContent = mistakeResult.correct ? '回答正确！' : '再想想';
      badgeGroup.append(vb);

      const safeInfo = isSafeCutAgainstRiichi({
        actual: mistakeChoice,
        expected: m.expected,
        actor: m.actor,
        riichi_seats: m.riichi_seats,
        rivers: m.rivers,
        riichi_genbutsu: m.riichi_genbutsu,
      });
      const origSafeInfo = isSafeCutAgainstRiichi({
        actual: m.actual,
        expected: m.expected,
        actor: m.actor,
        riichi_seats: m.riichi_seats,
        rivers: m.rivers,
        riichi_genbutsu: m.riichi_genbutsu,
      });
      if (safeInfo.isSafeCut || origSafeInfo.isSafeCut) {
        const sb = doc.createElement('span');
        sb.className = 'badge badge-safe-cut';
        sb.textContent = safeInfo.isSafeCut ? '本次防守安全切' : '实战为防守安全切';
        sb.title = '对所有已立直他家均为现物，不改变原 ΔQ 评级';
        badgeGroup.append(sb);
      }

      const gb = doc.createElement('span');
      gb.className = `badge badge-${m.grade || 'mistake'} tabular`;
      gb.textContent = `原评 ${GRADE_META[m.grade]?.label || '恶手'} · ΔQ ${(m.delta_q ?? 0).toFixed(3)}`;
      headLine.append(badgeGroup, gb);
      rev.append(headLine);

      const triple = doc.createElement('div');
      triple.className = 'cmp-triple';
      for (const [label, act] of [
        ['本次作答', mistakeChoice],
        ['实战当时', m.actual],
        ['引擎推荐', m.expected],
      ]) {
        const box = doc.createElement('div');
        const sm = doc.createElement('small');
        sm.textContent = label;
        const st = doc.createElement('strong');
        st.textContent = formatAction(act);
        box.append(sm, st);
        triple.append(box);
      }
      rev.append(triple);

      const bars = doc.createElement('div');
      bars.className = 'cand-list';
      const bestQ = Math.max(...cands.map(c => c.q_value ?? -Infinity));
      for (const c of cands) {
        const isExp = c.q_value >= bestQ - 1e-6;
        const isAct = actionsMatch(c.action, m.actual);
        const row = doc.createElement('div');
        row.className = `cand-row${isExp ? ' is-expected' : ''}${isAct ? ' is-actual' : ''}`;
        const rTop = doc.createElement('div');
        rTop.className = 'cand-top';
        const al = doc.createElement('span');
        al.className = 'cand-action';
        al.textContent = formatAction(c.action);
        if (isExp) {
          const t = doc.createElement('em');
          t.className = 'tag-expected';
          t.textContent = '推荐';
          al.append(t);
        }
        if (isAct) {
          const t = doc.createElement('em');
          t.className = 'tag-actual';
          t.textContent = '实战';
          al.append(t);
        }
        const met = doc.createElement('span');
        met.className = 'cand-metrics tabular';
        const p = c.prob !== null && c.prob !== undefined ? `${(c.prob * 100).toFixed(1)}%` : '—';
        met.textContent = `Q ${Number(c.q_value).toFixed(3)} · ${p}`;
        rTop.append(al, met);
        const track = doc.createElement('div');
        track.className = 'bar-track';
        const fill = doc.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${c.prob !== null && c.prob !== undefined ? Math.max(2, Math.min(100, c.prob * 100)) : (isExp ? 100 : 12)}%`;
        track.append(fill);
        row.append(rTop, track);
        bars.append(row);
      }
      rev.append(bars);

      const cached = callbacks.getCachedExplanation?.(m.replay_id, m.turn_key) ||
        (m.explanation ? { explanation: m.explanation, cached: true } : null);

      const actionBar = doc.createElement('div');
      actionBar.className = 'turn-actions';

      const askBtn = doc.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'btn-explain';
      askBtn.disabled = explainLoading;
      askBtn.textContent = explainLoading ? '请教教练中…' : cached ? '重新请教教练' : '问 AI 教练';
      askBtn.onclick = async () => {
        explainLoading = true;
        explainError = '';
        render();
        try {
          const res = await callbacks.explainTurn?.({
            replayId: m.replay_id,
            kyokuIndex: m.kyoku_index,
            entryIndex: m.entry_index,
            turnKey: m.turn_key,
            turnContext: m,
            force: Boolean(cached),
          });
          if (res?.explanation) {
            mistakeQueue[mistakeIndex] = { ...mistakeQueue[mistakeIndex], explanation: res.explanation };
          }
        } catch (err) {
          explainError = err?.message || 'AI 教练暂时无法解析。';
        } finally {
          explainLoading = false;
          render();
        }
      };

      const rmBtn = doc.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn-mistake is-saved';
      rmBtn.textContent = '移出错题本';
      rmBtn.onclick = async () => {
        try {
          deleteSm2For(m.mistake_id);
          await callbacks.deleteMistake?.(m);
          syncQueue();
          render();
        } catch (err) {
          explainError = err?.message || '移除失败。';
          render();
        }
      };
      actionBar.append(askBtn, rmBtn);
      rev.append(actionBar);

      if (mistakeSm2Feedback) {
        const sm2El = doc.createElement('p');
        sm2El.className = 'sm2-feedback tabular';
        sm2El.textContent = mistakeSm2Feedback;
        rev.append(sm2El);
      }

      if (explainError) {
        const er = doc.createElement('p');
        er.className = 'turn-error';
        er.textContent = explainError;
        rev.append(er);
      }

      if (cached?.explanation) {
        const box = doc.createElement('div');
        box.className = 'turn-explanation';
        const eh = doc.createElement('div');
        eh.className = 'exp-head';
        eh.textContent = cached.cached ? 'AI 教练解析（已缓存）' : 'AI 教练解析';
        const eb = doc.createElement('div');
        eb.className = 'exp-body';
        renderMarkdownInto(eb, cached.explanation);
        box.append(eh, eb);
        rev.append(box);
      }

      const advanceBtn = doc.createElement('button');
      advanceBtn.type = 'button';
      advanceBtn.className = 'primary';
      if (pendingTailShift) {
        advanceBtn.textContent = '继续下一题（本题稍后重练）→';
        advanceBtn.onclick = () => {
          mistakeQueue = moveItemToQueueTail(mistakeQueue, mistakeIndex);
          if (mistakeIndex >= mistakeQueue.length) mistakeIndex = 0;
          prepareMistakeActions();
          render();
        };
      } else if (mistakeIndex < mistakeQueue.length - 1) {
        advanceBtn.textContent = '下一道错题 →';
        advanceBtn.onclick = () => {
          mistakeIndex += 1;
          prepareMistakeActions();
          render();
        };
      } else if (mistakeResult.correct && !reviewAllEarly) {
        advanceBtn.textContent = '完成本轮复习 →';
        advanceBtn.onclick = () => {
          syncQueue();
          render();
        };
      } else {
        advanceBtn.textContent = '再练一次';
        advanceBtn.onclick = () => {
          prepareMistakeActions();
          render();
        };
      }
      rev.append(advanceBtn);

      card.append(rev);
    }

    wrap.append(card);
  }

  function render() {
    const doc = container.ownerDocument;
    if (cleanupHighlight) {
      cleanupHighlight();
      cleanupHighlight = null;
    }
    if (filterDocListener) {
      doc.removeEventListener('pointerdown', filterDocListener, true);
      doc.removeEventListener('keydown', filterDocListener, true);
      filterDocListener = null;
    }
    container.replaceChildren();
    const wrap = doc.createElement('div');
    wrap.className = 'trainer-inner';
    wrap.append(renderModeSwitch(doc));

    const ctrlWrap = doc.createElement('div');
    ctrlWrap.className = 'trainer-ctrl-wrap';
    const panel = doc.createElement('div');
    panel.className = 'trainer-filter-panel';
    panel.id = 'trainerFilterPanel';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '题型筛选');
    filterHost = panel;

    if (mode === 'efficiency') renderEfficiency(doc, wrap);
    else if (mode === 'chinitsu') renderChinitsu(doc, wrap);
    else if (mode === 'score') renderScore(doc, wrap);
    else renderMistakeRedo(doc, wrap);
    filterHost = null;

    // Shared toggles live inside the panel too.
    const extras = doc.createElement('div');
    extras.className = 'trainer-filter-extras';
    const remind = doc.createElement('button');
    remind.type = 'button';
    remind.className = `daily-remind-btn${mistakeRemind ? ' is-on' : ''}`;
    remind.setAttribute('aria-pressed', String(mistakeRemind));
    remind.textContent = mistakeRemind ? '错题提醒 开' : '错题提醒 关';
    remind.onclick = () => {
      mistakeRemind = !mistakeRemind;
      writeMistakeRemind(mistakeRemind);
      render();
    };
    extras.append(remind);
    if (mode !== 'mistakes') {
      const best = readBestChallenge(mode);
      if (best) {
        const hint = doc.createElement('span');
        hint.className = 'challenge-best-hint tabular';
        hint.textContent = `10题最佳 ${best.grade} · ${best.correct}/${best.total || CHALLENGE_TOTAL} (${formatDuration(best.elapsedMs)})`;
        extras.append(hint);
      }
    }
    panel.append(extras);

    const inChallenge = Boolean(challenge && challenge.mode === mode);
    const bar = doc.createElement('div');
    bar.className = 'trainer-ctrl-bar';
    const filterBtn = doc.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = `trainer-filter-btn${filtersOpen ? ' is-open' : ''}`;
    filterBtn.setAttribute('aria-expanded', String(filtersOpen && !inChallenge));
    filterBtn.setAttribute('aria-controls', 'trainerFilterPanel');
    const summary = buildFilterSummary({
      mode,
      difficulty,
      curatedTopic,
      topics: HEQIE_TOPICS,
      bankSize: HEQIE_BANK.length,
      onlyUnsolved,
      chinitsuDiff,
      chinitsuSuit,
      scoreSubMode,
      dueCount: mistakeDueCount,
      reviewAllEarly,
    });
    if (inChallenge && challenge.active) {
      filterBtn.disabled = true;
      filterBtn.textContent = `挑战中·第${Math.min(challenge.total, challenge.index + 1)}/${challenge.total}题`;
    } else {
      filterBtn.textContent = `筛选：${summary} ${filtersOpen ? '▴' : '▾'}`;
      filterBtn.onclick = () => {
        filtersOpen = !filtersOpen;
        render();
      };
    }
    bar.append(filterBtn);

    if (mode !== 'mistakes') {
      const chall = doc.createElement('button');
      chall.type = 'button';
      chall.className = `trainer-chall-btn${inChallenge ? ' is-on' : ''}`;
      chall.setAttribute('aria-pressed', String(inChallenge));
      chall.textContent = inChallenge ? (challenge.finished ? '再来10题' : '退出挑战') : '10题挑战';
      chall.onclick = () => {
        filtersOpen = false;
        if (inChallenge && !challenge.finished) exitChallenge();
        else startChallenge(mode);
      };
      bar.append(chall);
    }

    const stats = doc.createElement('span');
    stats.className = 'trainer-ctrl-stats tabular';
    stats.textContent = formatCompactStats(readDailyStats());
    stats.title = '今日练习题数 · 正确率 · 连对';
    bar.append(stats);

    ctrlWrap.append(bar);
    const showPanel = filtersOpen && !(inChallenge && challenge.active);
    if (showPanel) {
      ctrlWrap.append(panel);
      filterDocListener = ev => {
        const outside = ev.type === 'pointerdown' && !ctrlWrap.contains(ev.target);
        const esc = ev.type === 'keydown' && ev.key === 'Escape';
        if (outside || esc) {
          filtersOpen = false;
          render();
        }
      };
      doc.addEventListener('pointerdown', filterDocListener, true);
      doc.addEventListener('keydown', filterDocListener, true);
    }
    // Insert the control bar right after the mode pills (before the puzzle card).
    wrap.insertBefore(ctrlWrap, wrap.children[1] || null);
    container.append(wrap);
  }

  return {
    show(targetMode = 'efficiency', focusMistakeId = null) {
      if (challenge && challenge.mode !== targetMode) {
        stopChallengeTimer();
        challenge = null;
        copyReportDone = false;
      }
      mode = VALID_MODES.has(targetMode) ? targetMode : 'efficiency';
      filtersOpen = FILTER_PANEL_DEFAULT_OPEN;
      if (mode === 'mistakes') syncQueue(focusMistakeId);
      render();
    },
    refreshMistakes() {
      if (mode === 'mistakes') {
        const currentId = mistakeQueue[mistakeIndex]?.mistake_id || null;
        syncQueue(currentId);
      }
      render();
    },
  };
}
