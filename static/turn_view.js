import {
  WINDS,
  bindSameTileHighlight,
  createTileBackEl,
  createTileEl,
  deakaTile,
  doraSetFromIndicators,
  formatAction,
  formatTileText,
  renderDoraWall,
  sortHandTiles,
} from './tiles.js';
import {
  GRADE_META,
  dangerTier,
  filterTurns,
  formatCompactMeld,
  formatTurnShareText,
  groupSeatCalls,
  parseReview,
} from './review_parser.js';
export { formatTurnShareText };
import { previewDiscard } from './heqie_engine.js';
import { renderTurnTimeline } from './charts.js';
import { icon } from './icons.js';
import { buildRoundTimeline, buildWallView, findJunmeFrameIndex } from './replay_timeline.js';

const FILTERS = [
  ['all', '全部'],
  ['diff', '仅不一致'],
  ['mistake', '仅恶手'],
  ['riichi', '仅立直'],
  ['fuuro', '仅副露'],
];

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

function shantenLabel(shanten) {
  if (shanten === null || shanten === undefined) return '向听未知';
  if (shanten <= -1) return '和牌形';
  if (shanten === 0) return '听牌';
  return `${shanten}向听`;
}

function shortName(name, max = 6) {
  const s = String(name || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function renderPreviewBar(doc, el, info, dangerProb = null) {
  el.replaceChildren();
  if (!info) {
    const hint = doc.createElement('span');
    hint.className = 'preview-hint';
    hint.textContent = '悬停或点击手牌预览向听、进张与危度';
    el.append(hint);
    return;
  }
  const lead = doc.createElement('span');
  lead.className = 'preview-main';
  if (info.afterShanten === 0 && info.waits.length) {
    lead.textContent = `切 ${formatTileText(info.tile)} → 听 ${info.waits.map(formatTileText).join(' ')}（余 ${info.totalUkeire} 枚）`;
  } else {
    lead.textContent = `切 ${formatTileText(info.tile)} → ${shantenLabel(info.afterShanten)} · 进张 ${info.totalUkeire} 枚`;
  }
  el.append(lead);
  const tier = dangerTier(dangerProb);
  if (tier) {
    const db = doc.createElement('span');
    db.className = `badge preview-badge badge-danger-${tier}`;
    db.textContent = `即铳 ${(dangerProb * 100).toFixed(1)}%`;
    el.append(db);
  }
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

function buildTop3RecAssignments(displayTehai, candidates) {
  const slots = new Map();
  if (!Array.isArray(candidates) || !Array.isArray(displayTehai)) return slots;
  const usedIndices = new Set();
  const top3 = candidates.slice(0, 3);
  top3.forEach((cand, idx) => {
    const act = cand?.action;
    if (!act || (act.type !== 'dahai' && act.type !== 'reach_dahai') || !act.pai) return;
    const isReach = act.type === 'reach_dahai';
    let hit = displayTehai.findIndex((t, i) => !usedIndices.has(i) && t === act.pai);
    if (hit < 0) {
      const targetBase = deakaTile(act.pai);
      hit = displayTehai.findIndex((t, i) => !usedIndices.has(i) && deakaTile(t) === targetBase);
    }
    if (hit >= 0) {
      usedIndices.add(hit);
      slots.set(hit, { rank: idx + 1, isReach });
    }
  });
  return slots;
}

function findActualCutIndex(displayTehai, actual) {
  if (!actual || (actual.type !== 'dahai' && actual.type !== 'reach_dahai') || !actual.pai) return -1;
  const exact = displayTehai.findIndex(t => t === actual.pai);
  if (exact >= 0) return exact;
  const base = deakaTile(actual.pai);
  return displayTehai.findIndex(t => deakaTile(t) === base);
}

export function createTurnView(container, callbacks) {
  let parsed = null;
  let meta = null;
  let roundIdx = 0;
  let filter = 'all';
  let turnIdx = 0;
  let showAllCandidates = false;
  let loadingExplain = false;
  let loadingMistake = false;
  let explainError = '';
  let cleanupHighlight = null;
  let cleanupSwipe = null;
  let coachDrawer = null;
  let drawerTurnKey = null;
  // Phase 12: isolated fullscreen landscape replay state
  let landscapeOpen = false;
  let lsShowHands = false;
  let lsPlayAnim = true;
  let lsShowNicknames = true;
  let lsToolsCollapsed = true;
  let lsWallOpen = false;
  let replayFrameIdx = 0;
  let playing = false;
  let playSpeed = 1;
  let playTimerId = null;
  let roundTimelines = new Map();
  let lsOverlay = null;

  function stopPlayback() {
    if (playTimerId !== null) {
      clearInterval(playTimerId);
      playTimerId = null;
    }
    playing = false;
  }

  function getRoundTimeline(rIdx = roundIdx) {
    if (!parsed || !parsed.rounds[rIdx]) return { frames: [], turnKeyByFrame: new Map(), frameIndexByTurnKey: new Map() };
    if (roundTimelines.has(rIdx)) return roundTimelines.get(rIdx);
    const r = parsed.rounds[rIdx];
    const is3p = String(parsed.game_mode || '').startsWith('3p_');
    const tl = buildRoundTimeline(r.events || [], { actor: parsed.actor, is3p, turns: r.turns || [] });
    roundTimelines.set(rIdx, tl);
    return tl;
  }

  function startPlayback() {
    stopPlayback();
    const tl = getRoundTimeline();
    if (!tl.frames.length) return;
    if (replayFrameIdx >= tl.frames.length - 1) replayFrameIdx = 0;
    playing = true;
    const ms = playSpeed === 2 ? 450 : 900;
    playTimerId = setInterval(() => {
      const cur = getRoundTimeline();
      if (!cur.frames.length || replayFrameIdx >= cur.frames.length - 1) {
        stopPlayback();
        renderLandscapeOverlay();
        return;
      }
      replayFrameIdx += 1;
      renderLandscapeOverlay();
    }, ms);
    renderLandscapeOverlay();
  }

  function modeDisplayName() {
    const m = String(parsed?.game_mode || '4p_south');
    if (m === '4p_east') return '四人东风';
    if (m === '3p_south') return '三人南风';
    if (m === '3p_east') return '三人东风';
    return '四人半庄';
  }

  function ensureLandscapeOverlay(doc) {
    if (!doc.body) return null;
    if (lsOverlay && doc.body.contains(lsOverlay)) return lsOverlay;
    lsOverlay = doc.createElement('div');
    lsOverlay.className = 'ls-replay-overlay';
    lsOverlay.setAttribute('role', 'dialog');
    lsOverlay.setAttribute('aria-modal', 'true');
    lsOverlay.setAttribute('aria-label', '横屏逐打回放');
    lsOverlay.hidden = true;
    doc.body.append(lsOverlay);
    return lsOverlay;
  }

  function openLandscapeReplay() {
    const doc = container.ownerDocument;
    const tl = getRoundTimeline();
    const cur = currentTurn();
    const mapped = cur ? tl.frameIndexByTurnKey.get(cur.turn_key) : null;
    replayFrameIdx = Number.isInteger(mapped) ? mapped : 0;
    lsWallOpen = false;
    landscapeOpen = true;
    const overlay = ensureLandscapeOverlay(doc);
    if (overlay) {
      overlay.hidden = false;
      renderLandscapeOverlay();
      try {
        const req = overlay.requestFullscreen?.();
        if (req && typeof req.then === 'function') {
          req.then(() => {
            try { screen.orientation?.lock?.('landscape')?.catch?.(() => {}); } catch {}
          }).catch(() => {});
        }
      } catch {
        // Fallback to CSS 90deg landscape container automatically.
      }
    }
  }

  function closeLandscapeReplay() {
    stopPlayback();
    landscapeOpen = false;
    lsWallOpen = false;
    const doc = container.ownerDocument;
    if (lsOverlay) {
      lsOverlay.hidden = true;
      lsOverlay.replaceChildren();
    }
    try {
      if (doc.fullscreenElement) doc.exitFullscreen?.()?.catch?.(() => {});
      screen.orientation?.unlock?.();
    } catch {
      // Ignore fullscreen/orientation unlock errors.
    }
  }

  function renderLsRiver(doc, riverList, riichiIdx, doraSet, freshDiscard) {
    const wrap = doc.createElement('div');
    wrap.className = 'ls-replay-river';
    if (!riverList.length) return wrap;
    const lastIdx = riverList.length - 1;
    for (let start = 0; start < riverList.length; start += 6) {
      const row = doc.createElement('div');
      row.className = 'ls-replay-river-row';
      const chunk = riverList.slice(start, start + 6);
      chunk.forEach((code, offset) => {
        const absIdx = start + offset;
        const t = createTileEl(doc, code, {
          extraClass: 'ls-replay-river-tile',
          isDora: doraSet.has(deakaTile(code)),
          isSideways: absIdx === riichiIdx,
        });
        if (freshDiscard && absIdx === lastIdx) {
          t.classList.add('tile-trigger-hi');
          if (lsPlayAnim) t.classList.add('is-fresh-tile');
        }
        row.append(t);
      });
      wrap.append(row);
    }
    return wrap;
  }

  function renderLsHand(doc, hand, { isSelf, isDraw, doraSet }) {
    const row = doc.createElement('div');
    row.className = `ls-replay-hand${isSelf ? ' is-self' : ''}`;
    const showFace = isSelf || lsShowHands;
    const lastIdx = hand.length - 1;
    hand.forEach((code, idx) => {
      const tileEl = showFace
        ? createTileEl(doc, code, {
          extraClass: isSelf ? 'ls-replay-self-tile' : 'ls-replay-opp-tile',
          isDora: doraSet.has(deakaTile(code)),
        })
        : createTileBackEl(doc, 'ls-replay-opp-tile');
      if (isDraw && idx === lastIdx) {
        tileEl.classList.add('is-ls-draw');
        if (lsPlayAnim) tileEl.classList.add('is-fresh-tile');
      }
      row.append(tileEl);
    });
    return row;
  }

  function renderLsWallModal(doc, roundEvents, is3p) {
    const backdrop = doc.createElement('div');
    backdrop.className = 'ls-replay-wall-backdrop';
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) {
        lsWallOpen = false;
        renderLandscapeOverlay();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ls-replay-wall-modal';
    const head = doc.createElement('div');
    head.className = 'ls-replay-wall-head';
    const wall = buildWallView(roundEvents, replayFrameIdx, { is3p });
    const title = doc.createElement('strong');
    title.textContent = `牌山视图（已摸 ${wall.totalDrawn} · 待摸 ${wall.totalFuture} · 未摸 ${wall.totalUnseen}）`;
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ls-replay-wall-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭牌山视图');
    closeBtn.onclick = () => {
      lsWallOpen = false;
      renderLandscapeOverlay();
    };
    head.append(title, closeBtn);
    modal.append(head);

    const grid = doc.createElement('div');
    grid.className = 'ls-replay-wall-grid';
    for (const item of wall.orderedDraws) {
      const cell = doc.createElement('span');
      cell.className = `ls-replay-wall-cell ${item.drawn ? 'is-drawn' : 'is-future'}`;
      cell.append(createTileEl(doc, item.code, { extraClass: 'ls-replay-wall-tile', isDora: item.isDora }));
      grid.append(cell);
    }
    if (wall.unseenTiles.length) {
      const sep = doc.createElement('div');
      sep.className = 'ls-replay-wall-sep';
      sep.textContent = '本局未摸余牌（按花色）';
      grid.append(sep);
      for (const item of wall.unseenTiles) {
        const cell = doc.createElement('span');
        cell.className = 'ls-replay-wall-cell is-unseen';
        cell.append(createTileEl(doc, item.code, { extraClass: 'ls-replay-wall-tile', isDora: item.isDora }));
        grid.append(cell);
      }
    }
    modal.append(grid);

    const legend = doc.createElement('div');
    legend.className = 'ls-replay-wall-legend';
    legend.innerHTML = '<span><i class="dot-drawn"></i>已摸出</span><span><i class="dot-future"></i>即将摸出</span><span><i class="dot-unseen"></i>未摸余牌</span>';
    modal.append(legend);

    backdrop.append(modal);
    return backdrop;
  }

  function renderLandscapeOverlay() {
    if (!landscapeOpen || !lsOverlay || !parsed) return;
    const doc = container.ownerDocument;
    lsOverlay.replaceChildren();

    const tl = getRoundTimeline();
    const is3p = String(parsed.game_mode || '').startsWith('3p_');
    const nplayers = is3p ? 3 : 4;
    if (replayFrameIdx >= tl.frames.length) replayFrameIdx = Math.max(0, tl.frames.length - 1);
    if (replayFrameIdx < 0) replayFrameIdx = 0;
    const frame = tl.frames[replayFrameIdx] || null;

    const stage = doc.createElement('div');
    stage.className = `ls-replay-stage${is3p ? ' is-3p' : ''}${lsPlayAnim ? '' : ' no-anim'}`;

    // Top-left HUD: 5-slot dora + kyotaku/honba + mode name
    const topLeft = doc.createElement('div');
    topLeft.className = 'ls-replay-top-left';
    const doraBox = doc.createElement('div');
    doraBox.className = 'ls-replay-dora';
    doraBox.append(renderDoraWall(doc, frame?.dora_markers || [], 'ls-replay-dora-tile'));
    const sticks = doc.createElement('div');
    sticks.className = 'ls-replay-sticks tabular';
    sticks.textContent = `供托×${frame?.kyotaku || 0}  本场×${frame?.honba || 0}  ·  ${modeDisplayName()}`;
    topLeft.append(doraBox, sticks);
    stage.append(topLeft);

    // Top-right Exit button
    const exitBtn = doc.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'ls-replay-exit';
    exitBtn.textContent = '退出';
    exitBtn.onclick = () => closeLandscapeReplay();
    stage.append(exitBtn);

    // Left collapsible toolbar
    const tools = doc.createElement('div');
    tools.className = `ls-replay-tools${lsToolsCollapsed ? ' is-collapsed' : ''}`;
    const toggleTools = doc.createElement('button');
    toggleTools.type = 'button';
    toggleTools.className = 'ls-replay-tool-toggle';
    toggleTools.textContent = lsToolsCollapsed ? '▸' : '◂';
    toggleTools.setAttribute('aria-label', lsToolsCollapsed ? '展开工具栏' : '收起工具栏');
    toggleTools.onclick = () => {
      lsToolsCollapsed = !lsToolsCollapsed;
      renderLandscapeOverlay();
    };
    tools.append(toggleTools);

    if (!lsToolsCollapsed) {
      const mkTool = (label, active, onClick) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `ls-replay-tool-btn${active ? ' is-on' : ''}`;
        b.setAttribute('aria-pressed', String(active));
        b.textContent = label;
        b.onclick = onClick;
        return b;
      };
      tools.append(
        mkTool('显示手牌', lsShowHands, () => { lsShowHands = !lsShowHands; renderLandscapeOverlay(); }),
        mkTool('播放动画', lsPlayAnim, () => { lsPlayAnim = !lsPlayAnim; renderLandscapeOverlay(); }),
        mkTool('显示昵称', lsShowNicknames, () => { lsShowNicknames = !lsShowNicknames; renderLandscapeOverlay(); }),
      );
    }
    stage.append(tools);

    // Main table area
    const table = doc.createElement('div');
    table.className = `ls-replay-table${is3p ? ' is-3p' : ''}`;

    if (frame) {
      const doraSet = doraSetFromIndicators(frame.dora_markers || [], is3p);
      const seatMelds = groupSeatCalls(frame.calls || [], nplayers);
      const oya = Number.isInteger(frame.oya) ? frame.oya : 0;
      const bottomSeat = parsed.actor;
      const rightSeat = (parsed.actor + 1) % nplayers;
      const topSeat = is3p ? null : (parsed.actor + 2) % 4;
      const leftSeat = is3p ? (parsed.actor + 2) % 3 : (parsed.actor + 3) % 4;

      const buildSeat = (pos, seat) => {
        if (seat === null || seat === undefined) return null;
        const isSelf = seat === parsed.actor;
        const wind = WINDS[((seat - oya) % nplayers + nplayers) % nplayers];
        const hand = frame.hands?.[seat] || [];
        const isDraw = frame.drawn_seat === seat && hand.length % 3 === 2;

        // 1. Hand container (rotated as a unit around seat edge)
        const handAnchor = doc.createElement('div');
        handAnchor.className = `ls-replay-hand-anchor ls-pos-${pos}${frame.active_seat === seat ? ' is-active' : ''}`;
        const handEl = renderLsHand(doc, hand, { isSelf, isDraw, doraSet });
        const metaBar = doc.createElement('div');
        metaBar.className = 'ls-replay-seat-meta';
        if (lsShowNicknames) {
          const nm = doc.createElement('span');
          nm.className = 'ls-replay-nick';
          nm.textContent = shortName(parsed.player_names[seat] || `${wind}家`, 6);
          metaBar.append(nm);
        }
        const melds = seatMelds[seat] || [];
        for (const m of melds) {
          const chip = doc.createElement('span');
          chip.className = 'ls-replay-meld';
          chip.textContent = formatCompactMeld(m);
          metaBar.append(chip);
        }
        if (is3p && (frame.kita_counts?.[seat] || 0) > 0) {
          const k = doc.createElement('span');
          k.className = 'ls-replay-meld';
          k.textContent = `北×${frame.kita_counts[seat]}`;
          metaBar.append(k);
        }
        handAnchor.append(handEl);
        if (metaBar.childNodes.length) handAnchor.append(metaBar);

        // 2. River container (rotated as a unit facing center HUD)
        const riverAnchor = doc.createElement('div');
        riverAnchor.className = `ls-replay-river-anchor ls-pos-${pos}`;
        const riverEl = renderLsRiver(
          doc,
          frame.rivers?.[seat] || [],
          frame.riichi_discard_indices?.[seat] ?? -1,
          doraSet,
          frame.last_discard_seat === seat,
        );
        riverAnchor.append(riverEl);

        return { handAnchor, riverAnchor };
      };

      for (const [pos, seat] of [['top', topSeat], ['left', leftSeat], ['right', rightSeat], ['bottom', bottomSeat]]) {
        const built = buildSeat(pos, seat);
        if (built) table.append(built.handAnchor, built.riverAnchor);
      }

      // Center compact black-gold 4-dir HUD
      const center = doc.createElement('div');
      center.className = `ls-replay-center${is3p ? ' is-3p' : ''}`;
      const mkEdge = (pos, seat) => {
        if (seat === null || seat === undefined) return null;
        const wind = WINDS[((seat - oya) % nplayers + nplayers) % nplayers];
        const isRiichi = (frame.riichi_seats || []).includes(seat);
        const edge = doc.createElement('div');
        edge.className = `ls-hud-edge ls-hud-${pos}${seat === oya ? ' is-dealer' : ''}${frame.active_seat === seat ? ' is-active' : ''}`;
        const w = doc.createElement('em');
        w.textContent = wind;
        const sc = doc.createElement('strong');
        sc.className = 'tabular';
        sc.textContent = frame.scores?.[seat] !== undefined ? Number(frame.scores[seat]).toLocaleString() : '—';
        edge.append(w, sc);
        if (isRiichi) {
          const bar = doc.createElement('i');
          bar.className = 'ls-riichi-stick';
          edge.append(bar);
        }
        return edge;
      };
      const te = mkEdge('top', topSeat);
      if (te) center.append(te);
      const le = mkEdge('left', leftSeat);
      if (le) center.append(le);
      const core = doc.createElement('div');
      core.className = 'ls-hud-core tabular';
      const rnd = doc.createElement('strong');
      rnd.textContent = frame.round_label;
      const rem = doc.createElement('span');
      rem.textContent = `余${frame.tiles_left}`;
      core.append(rnd, rem);
      center.append(core);
      const re = mkEdge('right', rightSeat);
      if (re) center.append(re);
      const be = mkEdge('bottom', bottomSeat);
      if (be) center.append(be);
      table.append(center);
    }
    stage.append(table);

    // Bottom centered playback control bar
    const controls = doc.createElement('div');
    controls.className = 'ls-replay-controls';

    const wallBtn = doc.createElement('button');
    wallBtn.type = 'button';
    wallBtn.className = `ls-ctrl-btn ls-ctrl-wall${lsWallOpen ? ' is-on' : ''}`;
    wallBtn.textContent = '牌山';
    wallBtn.onclick = () => {
      lsWallOpen = !lsWallOpen;
      renderLandscapeOverlay();
    };

    const prevRoundBtn = doc.createElement('button');
    prevRoundBtn.type = 'button';
    prevRoundBtn.className = 'ls-ctrl-btn';
    prevRoundBtn.textContent = '⏮';
    prevRoundBtn.disabled = roundIdx <= 0;
    prevRoundBtn.setAttribute('aria-label', '上一局');
    prevRoundBtn.onclick = () => {
      stopPlayback();
      roundIdx = Math.max(0, roundIdx - 1);
      turnIdx = 0;
      replayFrameIdx = 0;
      lsWallOpen = false;
      render();
      renderLandscapeOverlay();
    };

    const roundLbl = doc.createElement('span');
    roundLbl.className = 'ls-ctrl-lbl tabular';
    roundLbl.textContent = parsed.rounds[roundIdx]?.short_label || '东1';

    const nextRoundBtn = doc.createElement('button');
    nextRoundBtn.type = 'button';
    nextRoundBtn.className = 'ls-ctrl-btn';
    nextRoundBtn.textContent = '⏭';
    nextRoundBtn.disabled = roundIdx >= parsed.rounds.length - 1;
    nextRoundBtn.setAttribute('aria-label', '下一局');
    nextRoundBtn.onclick = () => {
      stopPlayback();
      roundIdx = Math.min(parsed.rounds.length - 1, roundIdx + 1);
      turnIdx = 0;
      replayFrameIdx = 0;
      lsWallOpen = false;
      render();
      renderLandscapeOverlay();
    };

    const curJunme = frame?.junme || 0;
    const prevJunmeBtn = doc.createElement('button');
    prevJunmeBtn.type = 'button';
    prevJunmeBtn.className = 'ls-ctrl-btn';
    prevJunmeBtn.textContent = '⏪';
    prevJunmeBtn.disabled = curJunme <= 0 && replayFrameIdx <= 0;
    prevJunmeBtn.setAttribute('aria-label', '上一巡');
    prevJunmeBtn.onclick = () => {
      stopPlayback();
      replayFrameIdx = findJunmeFrameIndex(tl.frames, Math.max(0, curJunme - 1));
      renderLandscapeOverlay();
    };

    const junmeLbl = doc.createElement('span');
    junmeLbl.className = 'ls-ctrl-lbl tabular';
    junmeLbl.textContent = `${curJunme}巡`;

    const nextJunmeBtn = doc.createElement('button');
    nextJunmeBtn.type = 'button';
    nextJunmeBtn.className = 'ls-ctrl-btn';
    nextJunmeBtn.textContent = '⏩';
    nextJunmeBtn.disabled = replayFrameIdx >= tl.frames.length - 1;
    nextJunmeBtn.setAttribute('aria-label', '下一巡');
    nextJunmeBtn.onclick = () => {
      stopPlayback();
      replayFrameIdx = findJunmeFrameIndex(tl.frames, curJunme + 1);
      renderLandscapeOverlay();
    };

    const stepPrevBtn = doc.createElement('button');
    stepPrevBtn.type = 'button';
    stepPrevBtn.className = 'ls-ctrl-btn';
    stepPrevBtn.textContent = '◀';
    stepPrevBtn.disabled = replayFrameIdx <= 0;
    stepPrevBtn.setAttribute('aria-label', '上一打');
    stepPrevBtn.onclick = () => {
      stopPlayback();
      replayFrameIdx = Math.max(0, replayFrameIdx - 1);
      renderLandscapeOverlay();
    };

    const playBtn = doc.createElement('button');
    playBtn.type = 'button';
    playBtn.className = `ls-ctrl-btn ls-ctrl-play${playing ? ' is-playing' : ''}`;
    playBtn.textContent = playing ? '⏸' : '▶';
    playBtn.setAttribute('aria-label', playing ? '暂停' : '自动播放');
    playBtn.onclick = () => {
      if (playing) { stopPlayback(); renderLandscapeOverlay(); }
      else startPlayback();
    };

    const stepNextBtn = doc.createElement('button');
    stepNextBtn.type = 'button';
    stepNextBtn.className = 'ls-ctrl-btn';
    stepNextBtn.textContent = '▶|';
    stepNextBtn.disabled = replayFrameIdx >= tl.frames.length - 1;
    stepNextBtn.setAttribute('aria-label', '下一打');
    stepNextBtn.onclick = () => {
      stopPlayback();
      replayFrameIdx = Math.min(tl.frames.length - 1, replayFrameIdx + 1);
      renderLandscapeOverlay();
    };

    const spdBtn = doc.createElement('button');
    spdBtn.type = 'button';
    spdBtn.className = 'ls-ctrl-btn ls-ctrl-spd tabular';
    spdBtn.textContent = `${playSpeed}x`;
    spdBtn.onclick = () => {
      playSpeed = playSpeed === 1 ? 2 : 1;
      if (playing) startPlayback();
      else renderLandscapeOverlay();
    };

    controls.append(
      wallBtn,
      prevRoundBtn, roundLbl, nextRoundBtn,
      prevJunmeBtn, junmeLbl, nextJunmeBtn,
      stepPrevBtn, playBtn, stepNextBtn, spdBtn,
    );
    stage.append(controls);

    if (lsWallOpen) {
      stage.append(renderLsWallModal(doc, parsed.rounds[roundIdx]?.events || [], is3p));
    }

    lsOverlay.append(stage);
  }

  function currentTurns() {
    if (!parsed || !parsed.rounds[roundIdx]) return [];
    return filterTurns(parsed.rounds[roundIdx].turns, filter);
  }

  function currentTurn() {
    const list = currentTurns();
    if (!list.length) return null;
    if (turnIdx >= list.length) turnIdx = list.length - 1;
    if (turnIdx < 0) turnIdx = 0;
    return list[turnIdx];
  }

  function ensureCoachDrawer(doc) {
    if (!doc.body) return null;
    if (coachDrawer && doc.body.contains(coachDrawer)) return coachDrawer;
    coachDrawer = doc.createElement('dialog');
    coachDrawer.className = 'sheet-dialog coach-drawer';
    coachDrawer.setAttribute('aria-label', 'AI 教练单巡解析');
    coachDrawer.addEventListener('click', e => {
      if (e.target === coachDrawer) coachDrawer.close();
    });
    doc.body.append(coachDrawer);
    return coachDrawer;
  }

  function renderCoachDrawerContent(doc, turn) {
    const dlg = ensureCoachDrawer(doc);
    if (!dlg || !turn) return;
    dlg.replaceChildren();
    const inner = doc.createElement('div');
    inner.className = 'sheet-inner coach-drawer-inner';

    const handle = doc.createElement('div');
    handle.className = 'sheet-handle';
    inner.append(handle);

    const head = doc.createElement('div');
    head.className = 'row sheet-head';
    const title = doc.createElement('h2');
    title.textContent = `${turn.round_label} · 第${turn.junme}巡 教练解析`;
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sheet-close';
    closeBtn.setAttribute('aria-label', '关闭抽屉');
    closeBtn.append(icon('close', 'ic ic-sm'));
    closeBtn.onclick = () => dlg.close();
    head.append(title, closeBtn);
    inner.append(head);

    const summary = doc.createElement('div');
    summary.className = 'coach-drawer-meta';
    const grade = doc.createElement('span');
    grade.className = `badge badge-${turn.grade}`;
    grade.textContent = `${GRADE_META[turn.grade]?.label || turn.grade_label} · ΔQ ${turn.delta_q.toFixed(3)}`;
    const act = doc.createElement('span');
    act.className = 'scope-pill';
    act.textContent = `实际 ${formatAction(turn.actual)}`;
    const exp = doc.createElement('span');
    exp.className = 'scope-pill';
    exp.textContent = `推荐 ${formatAction(turn.expected)}`;
    summary.append(grade, act, exp);
    inner.append(summary);

    const cachedExp = callbacks.getCachedExplanation?.(meta?.replay_id, turn.turn_key) || null;
    const body = doc.createElement('div');
    body.className = 'coach-drawer-body';
    if (loadingExplain) {
      const p = doc.createElement('p');
      p.className = 'turn-empty';
      p.textContent = '正在结合公开场况请教 AI 教练，请稍候…';
      body.append(p);
    } else if (explainError) {
      const errEl = doc.createElement('p');
      errEl.className = 'turn-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = explainError;
      body.append(errEl);
    } else if (cachedExp?.explanation) {
      const expHead = doc.createElement('div');
      expHead.className = 'exp-head';
      expHead.textContent = cachedExp.cached ? 'AI 教练单巡解析（已缓存）' : 'AI 教练单巡解析';
      const expBody = doc.createElement('div');
      expBody.className = 'exp-body';
      renderMarkdownInto(expBody, cachedExp.explanation);
      body.append(expHead, expBody);
    } else {
      const p = doc.createElement('p');
      p.className = 'turn-empty';
      p.textContent = '点击下方按钮生成本巡中文攻守解析。';
      body.append(p);
    }
    inner.append(body);

    const foot = doc.createElement('div');
    foot.className = 'coach-drawer-foot';
    const regenBtn = doc.createElement('button');
    regenBtn.type = 'button';
    regenBtn.className = cachedExp?.explanation ? 'secondary coach-drawer-btn' : 'primary coach-drawer-btn';
    regenBtn.disabled = loadingExplain;
    regenBtn.textContent = loadingExplain
      ? '生成中…'
      : cachedExp?.explanation
        ? '重新生成解析'
        : '生成本巡解析';
    regenBtn.onclick = () => triggerExplain(turn, Boolean(cachedExp?.explanation));
    foot.append(regenBtn);
    inner.append(foot);

    dlg.append(inner);
  }

  async function triggerExplain(turn, force = false) {
    const doc = container.ownerDocument;
    if (loadingExplain || !turn) return;
    drawerTurnKey = turn.turn_key;
    const dlg = ensureCoachDrawer(doc);
    loadingExplain = true;
    explainError = '';
    renderCoachDrawerContent(doc, turn);
    if (dlg && !dlg.open) dlg.showModal();
    render();
    try {
      await callbacks.explainTurn?.({
        replayId: meta?.replay_id || null,
        turn,
        force,
      });
    } catch (err) {
      explainError = err?.message || 'AI 教练暂时无法解释这一巡，请稍后重试。';
    } finally {
      loadingExplain = false;
      render();
      if (dlg?.open && drawerTurnKey === turn.turn_key) {
        renderCoachDrawerContent(doc, turn);
      }
    }
  }

  function openCoachDrawer(turn) {
    const doc = container.ownerDocument;
    if (!turn) return;
    drawerTurnKey = turn.turn_key;
    const cachedExp = callbacks.getCachedExplanation?.(meta?.replay_id, turn.turn_key) || null;
    if (!cachedExp?.explanation && !loadingExplain) {
      triggerExplain(turn, false);
      return;
    }
    explainError = '';
    const dlg = ensureCoachDrawer(doc);
    renderCoachDrawerContent(doc, turn);
    if (dlg && !dlg.open) dlg.showModal();
  }

  function renderRiverGrid(doc, riverList, riichiIdx, doraSet, { centered = false, highlightLast = false } = {}) {
    const wrap = doc.createElement('div');
    wrap.className = `river-tiles river-lines${centered ? ' is-centered' : ''}`;
    if (!riverList.length) {
      const empty = doc.createElement('span');
      empty.className = 'maka-river-empty';
      empty.textContent = '—';
      wrap.append(empty);
      return wrap;
    }
    const lastIdx = riverList.length - 1;
    for (let start = 0; start < riverList.length; start += 6) {
      const lineEl = doc.createElement('div');
      lineEl.className = 'river-line';
      const chunk = riverList.slice(start, start + 6);
      chunk.forEach((code, offset) => {
        const absIdx = start + offset;
        const tileEl = createTileEl(doc, code, {
          extraClass: 'tile-river',
          isDora: doraSet.has(deakaTile(code)),
          isSideways: absIdx === riichiIdx,
        });
        if (highlightLast && absIdx === lastIdx) {
          tileEl.classList.add('tile-trigger-hi');
        }
        lineEl.append(tileEl);
      });
      wrap.append(lineEl);
    }
    return wrap;
  }

  function renderSeatZone(doc, { zoneClass, relLabel, seat, state, seatMelds, doraSet, is3p, centered = false }) {
    const nplayers = is3p ? 3 : 4;
    const oya = Number.isInteger(state.oya) ? state.oya : 0;
    const wind = WINDS[((seat - oya) % nplayers + nplayers) % nplayers];
    const isRiichi = (state.riichi_seats || []).includes(seat);
    const kita = is3p ? (state.kita_counts?.[seat] || 0) : 0;
    const name = shortName(parsed.player_names[seat] || `${wind}家`, 5);
    const isTriggerSeat = Boolean(
      state.trigger_tile &&
      state.last_actor === seat &&
      state.last_actor !== parsed.actor
    );

    const zone = doc.createElement('div');
    zone.className = `maka-zone ${zoneClass}${isRiichi ? ' is-riichi' : ''}${seat === parsed.actor ? ' is-self' : ''}`;

    // Phase 8B classic seat header: wind + rel/name + score + riichi/kita badges
    const head = doc.createElement('div');
    head.className = 'maka-seat-head';
    const windEl = doc.createElement('em');
    windEl.className = `maka-seat-wind${seat === oya ? ' is-dealer' : ''}`;
    windEl.textContent = wind;
    const nameEl = doc.createElement('span');
    nameEl.className = 'maka-seat-name';
    nameEl.textContent = seat === parsed.actor ? relLabel : `${relLabel}·${name}`;
    const scoreEl = doc.createElement('strong');
    scoreEl.className = 'maka-seat-score tabular';
    scoreEl.textContent = state.scores?.[seat] !== undefined ? Number(state.scores[seat]).toLocaleString() : '—';
    head.append(windEl, nameEl, scoreEl);
    if (isRiichi) {
      const rBadge = doc.createElement('i');
      rBadge.className = 'maka-riichi-badge';
      rBadge.textContent = '立';
      head.append(rBadge);
    }
    if (kita > 0) {
      const k = doc.createElement('i');
      k.className = 'maka-kita-badge tabular';
      k.textContent = `北×${kita}`;
      head.append(k);
    }
    zone.append(head);

    const riverList = state.rivers?.[seat] || [];
    const riichiIdx = state.riichi_discard_indices?.[seat] ?? -1;
    const grid = renderRiverGrid(doc, riverList, riichiIdx, doraSet, { centered, highlightLast: isTriggerSeat });
    zone.append(grid);

    const melds = seatMelds[seat] || [];
    if (melds.length) {
      const meldRow = doc.createElement('div');
      meldRow.className = 'maka-meld-row';
      for (const m of melds) {
        const chip = doc.createElement('span');
        chip.className = 'meld-mini-chip';
        chip.textContent = formatCompactMeld(m);
        meldRow.append(chip);
      }
      zone.append(meldRow);
    }
    return zone;
  }

  function renderCenterHud(doc, state, { is3p }) {
    const nplayers = is3p ? 3 : 4;
    const oya = Number.isInteger(state.oya) ? state.oya : 0;
    const hud = doc.createElement('div');
    hud.className = 'maka-center-hud';

    const topLine = doc.createElement('div');
    topLine.className = 'maka-hud-status tabular';
    const kyotakuPts = (state.kyotaku || 0) * 1000;
    topLine.textContent = `${state.round_label}${state.honba ? ` ${state.honba}本场` : ''} · 第${state.junme}巡 · 余${state.tiles_left}枚${kyotakuPts ? ` · 供托${kyotakuPts}` : ''}`;
    hud.append(topLine);

    const doraLine = doc.createElement('div');
    doraLine.className = 'maka-hud-dora';
    doraLine.append(renderDoraWall(doc, state.dora_markers || [], 'tile-dora-mini'));
    hud.append(doraLine);

    if (state.trigger_tile && state.last_actor !== parsed.actor && state.last_actor !== null) {
      const trig = doc.createElement('span');
      trig.className = 'maka-hud-trigger';
      const whoWind = WINDS[((state.last_actor - oya) % nplayers + nplayers) % nplayers];
      trig.textContent = `触发 ${whoWind}家·${formatTileText(state.trigger_tile)}`;
      hud.append(trig);
    }

    return hud;
  }

  function renderTableToolbar(doc) {
    const bar = doc.createElement('div');
    bar.className = 'table-toolbar portrait-table-toolbar';
    const title = doc.createElement('span');
    title.className = 'portrait-table-title';
    title.textContent = '决策巡牌桌';
    const lsBtn = doc.createElement('button');
    lsBtn.type = 'button';
    lsBtn.className = 'ls-entry-btn';
    lsBtn.textContent = '横屏逐打回放 ⛶';
    lsBtn.onclick = () => openLandscapeReplay();
    bar.append(title, lsBtn);
    return bar;
  }

  function renderTurnCard(turn) {
    const doc = container.ownerDocument;
    const card = doc.createElement('div');
    card.className = 'turn-card maka-layout';
    const state = turn;
    const is3p = String(parsed.game_mode || turn?.game_mode || '').startsWith('3p_') || turn?.players_count === 3;
    const nplayers = is3p ? 3 : 4;
    const doraSet = doraSetFromIndicators(state.dora_markers || [], is3p);
    const seatMelds = groupSeatCalls(state.calls || [], nplayers);

    const bottomSeat = parsed.actor;
    const rightSeat = (parsed.actor + 1) % nplayers;
    const topSeat = is3p ? null : (parsed.actor + 2) % 4;
    const leftSeat = is3p ? (parsed.actor + 2) % 3 : (parsed.actor + 3) % 4;

    // 1. Phase 8B classic 4-band vertical MAKA table shell
    const tableShell = doc.createElement('div');
    tableShell.className = 'maka-table-shell';
    tableShell.append(renderTableToolbar(doc));

    const board = doc.createElement('div');
    board.className = `maka-board${is3p ? ' is-3p' : ''}`;

    if (is3p) {
      const topPlaceholder = doc.createElement('div');
      topPlaceholder.className = 'maka-zone maka-zone-top maka-3p-placeholder';
      topPlaceholder.textContent = '三人麻将 · 无对家';
      board.append(topPlaceholder);
    } else {
      board.append(renderSeatZone(doc, {
        zoneClass: 'maka-zone-top',
        relLabel: '对家',
        seat: topSeat,
        state,
        seatMelds,
        doraSet,
        is3p,
        centered: true,
      }));
    }

    board.append(renderCenterHud(doc, state, { is3p }));
    board.append(renderSeatZone(doc, {
      zoneClass: 'maka-zone-left',
      relLabel: '上家',
      seat: leftSeat,
      state,
      seatMelds,
      doraSet,
      is3p,
    }));
    board.append(renderSeatZone(doc, {
      zoneClass: 'maka-zone-right',
      relLabel: '下家',
      seat: rightSeat,
      state,
      seatMelds,
      doraSet,
      is3p,
    }));
    board.append(renderSeatZone(doc, {
      zoneClass: 'maka-zone-bottom',
      relLabel: '自家',
      seat: bottomSeat,
      state,
      seatMelds,
      doraSet,
      is3p,
      centered: true,
    }));

    tableShell.append(board);

    // Self hand tray (full width below felt board)
    const selfTehai = turn?.tehai || [];
    const selfFuuros = turn ? turn.fuuros : [];
    const dangerSummary = turn?.tile_danger_summary && typeof turn.tile_danger_summary === 'object'
      ? turn.tile_danger_summary
      : null;
    const hasDanger = Boolean(dangerSummary && Object.keys(dangerSummary).length > 0);
    const lookupDanger = code => {
      if (!hasDanger) return null;
      const raw = dangerSummary[code] ?? dangerSummary[deakaTile(code)];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    };

    const handTray = doc.createElement('div');
    handTray.className = 'maka-hand-tray';

    const handHead = doc.createElement('div');
    handHead.className = 'turn-hand-head';
    const handTitle = doc.createElement('span');
    handTitle.textContent = `自家手牌 · ${shantenLabel(turn.shanten)}`;
    handHead.append(handTitle);
    if (turn?.at_furiten) {
      const furiten = doc.createElement('span');
      furiten.className = 'badge badge-mistake';
      furiten.textContent = '振听';
      handHead.append(furiten);
    }
    if (hasDanger) {
      const leg = doc.createElement('span');
      leg.className = 'danger-legend';
      leg.textContent = '危度: 绿<5% · 黄5-14% · 红≥14%';
      handHead.append(leg);
    }
    handTray.append(handHead);

    const canPreview = selfTehai.length % 3 === 2;
    const previewBar = doc.createElement('div');
    previewBar.className = 'preview-bar';
    if (canPreview) renderPreviewBar(doc, previewBar, null);

    const handRow = doc.createElement('div');
    handRow.className = 'hand-tiles hand-row-single has-rec-gutter';
    const isSelfDraw = canPreview && turn?.last_actor === parsed.actor;
    const displayTehai = sortHandTiles(selfTehai, isSelfDraw);
    const recMap = buildTop3RecAssignments(displayTehai, turn.candidates);
    const actualCutIdx = findActualCutIndex(displayTehai, turn.actual);
    const lastIdx = displayTehai.length - 1;
    const visibleTiles = [...(state.dora_markers || [])];
    for (const r of state.rivers || []) visibleTiles.push(...r);
    const selfRiver = state.rivers?.[parsed.actor] || [];

    displayTehai.forEach((code, idx) => {
      const isDraw = isSelfDraw && idx === lastIdx;
      const rec = recMap.get(idx);
      const isActualDiff = Boolean(!turn.is_equal && idx === actualCutIdx && rec?.rank !== 1);
      const slot = doc.createElement('span');
      slot.className = `hand-slot${isDraw ? ' is-draw-slot' : ''}${isActualDiff ? ' is-actual-slot' : ''}`;
      if (rec) {
        const badge = doc.createElement('em');
        badge.className = `hand-rec-badge rank-${rec.rank}${rec.isReach ? ' is-reach' : ''}`;
        badge.textContent = rec.isReach ? `${rec.rank}·立` : `#${rec.rank}`;
        slot.append(badge);
      }

      const dangerProb = lookupDanger(code);
      const tileEl = createTileEl(doc, code, {
        isDora: doraSet.has(deakaTile(code)),
        isDraw: false,
        dangerProb,
      });
      tileEl.classList.add('hand-slot-inner-tile');
      if (canPreview) {
        tileEl.tabIndex = 0;
        const showPreview = () => {
          const info = previewDiscard(displayTehai, code, {
            riverTiles: selfRiver,
            visibleTiles,
            meldCount: selfFuuros.length,
            is3p,
          });
          renderPreviewBar(doc, previewBar, info, dangerProb);
        };
        tileEl.addEventListener('mouseenter', showPreview);
        tileEl.addEventListener('focus', showPreview);
        tileEl.addEventListener('click', showPreview);
      }
      slot.append(tileEl);
      handRow.append(slot);
    });
    if (canPreview) {
      handRow.addEventListener('mouseleave', () => renderPreviewBar(doc, previewBar, null));
    }
    handTray.append(handRow);
    if (canPreview) handTray.append(previewBar);

    if (selfFuuros.length) {
      const fuuroRow = doc.createElement('div');
      fuuroRow.className = 'fuuro-row';
      const lbl = doc.createElement('span');
      lbl.textContent = '自家副露：';
      fuuroRow.append(lbl);
      for (const f of selfFuuros) {
        const chip = doc.createElement('span');
        chip.className = 'fuuro-chip';
        chip.textContent = formatAction(f);
        fuuroRow.append(chip);
      }
      handTray.append(fuuroRow);
    }

    tableShell.append(handTray);
    card.append(tableShell);

    if (cleanupHighlight) cleanupHighlight();
    cleanupHighlight = bindSameTileHighlight(tableShell, handRow);

    if (!turn) {
      const noteDock = doc.createElement('div');
      noteDock.className = 'turn-compare maka-dock replay-event-dock';
      const evLine = doc.createElement('div');
      evLine.className = 'replay-event-line';
      evLine.textContent = replayFrame?.description || '逐打回放中';
      const sub = doc.createElement('small');
      sub.textContent = '停在自家决策帧时，下方将自动展示 AI 推荐与 ΔQ 对比。';
      noteDock.append(evLine, sub);
      card.append(noteDock);
      return card;
    }

    // 2. Minimalist Decision Dock below table
    const dock = doc.createElement('div');
    dock.className = 'turn-compare maka-dock';

    const cmpHead = doc.createElement('div');
    cmpHead.className = 'cmp-head maka-verdict-row';
    const badgeGroup = doc.createElement('div');
    badgeGroup.className = 'badge-group';
    const gradeBadge = doc.createElement('span');
    gradeBadge.className = `badge badge-${turn.grade}`;
    gradeBadge.textContent = GRADE_META[turn.grade]?.label || turn.grade_label;
    badgeGroup.append(gradeBadge);
    if (turn.safe_cut?.isSafeCut) {
      const safeBadge = doc.createElement('span');
      safeBadge.className = 'badge badge-safe-cut';
      safeBadge.textContent = '防守安全切';
      safeBadge.title = '对所有已立直他家均为现物，不改变原 ΔQ 评级';
      badgeGroup.append(safeBadge);
    }
    const dq = doc.createElement('span');
    dq.className = 'dq-text tabular';
    dq.textContent = turn.ev !== null
      ? `ΔQ ${turn.delta_q.toFixed(3)} · EV ${turn.ev.toFixed(2)}`
      : `ΔQ ${turn.delta_q.toFixed(3)}`;
    cmpHead.append(badgeGroup, dq);
    dock.append(cmpHead);

    const summaryLine = doc.createElement('div');
    summaryLine.className = 'cmp-summary maka-summary-compact';
    const actualSpan = doc.createElement('div');
    const aLbl = doc.createElement('small');
    aLbl.textContent = '实际操作';
    const aVal = doc.createElement('strong');
    aVal.textContent = formatAction(turn.actual);
    actualSpan.append(aLbl, aVal);

    const expSpan = doc.createElement('div');
    const eLbl = doc.createElement('small');
    eLbl.textContent = (turn.engine === 'mikiri' || turn.game_mode !== '4p_south') ? 'Mikiri 推荐' : 'Mortal 推荐';
    const eVal = doc.createElement('strong');
    eVal.textContent = formatAction(turn.expected);
    expSpan.append(eLbl, eVal);
    summaryLine.append(actualSpan, expSpan);
    dock.append(summaryLine);

    const allCands = Array.isArray(turn.candidates) ? turn.candidates : [];
    const defaultSlice = allCands.slice(0, 3);
    const extraActual = allCands.slice(3).filter(c => c.is_actual);
    const shownCands = showAllCandidates ? allCands : [...defaultSlice, ...extraActual];

    const bars = doc.createElement('div');
    bars.className = 'cand-list';
    for (const c of shownCands) {
      const row = doc.createElement('div');
      row.className = `cand-row${c.is_actual ? ' is-actual' : ''}${c.is_expected ? ' is-expected' : ''}`;
      const top = doc.createElement('div');
      top.className = 'cand-top';
      const label = doc.createElement('span');
      label.className = 'cand-action';
      label.textContent = formatAction(c.action);
      if (c.is_expected) {
        const b = doc.createElement('em');
        b.className = 'tag-expected';
        b.textContent = '推荐';
        label.append(b);
      }
      if (c.is_actual) {
        const b = doc.createElement('em');
        b.className = 'tag-actual';
        b.textContent = '实际';
        label.append(b);
      }
      const metrics = doc.createElement('span');
      metrics.className = 'cand-metrics tabular';
      const probPct = c.prob !== null ? `${(c.prob * 100).toFixed(1)}%` : '—';
      metrics.textContent = `Q ${c.q_value.toFixed(3)} · ${probPct}`;
      top.append(label, metrics);

      const track = doc.createElement('div');
      track.className = 'bar-track bar-slim';
      const fill = doc.createElement('div');
      fill.className = 'bar-fill';
      const pct = c.prob !== null ? Math.max(2, Math.min(100, c.prob * 100)) : (c.is_expected ? 100 : 12);
      fill.style.width = `${pct}%`;
      track.append(fill);

      row.append(top, track);
      bars.append(row);
    }
    dock.append(bars);

    if (allCands.length > defaultSlice.length + extraActual.length || (showAllCandidates && allCands.length > 3)) {
      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'cand-toggle-btn';
      toggleBtn.textContent = showAllCandidates
        ? '收起至 Top-3 ▴'
        : `展开全部 ${allCands.length} 项候选 ▾`;
      toggleBtn.onclick = () => {
        showAllCandidates = !showAllCandidates;
        render();
      };
      dock.append(toggleBtn);
    }

  async function copyTextWithFallback(doc, text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      doc.body.append(ta);
      ta.select();
      const ok = doc.execCommand?.('copy') ?? false;
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function buildCopyHandler(doc, btn, defaultLabel, turn, includeAi, selfTehai, selfFuuros, visibleTiles, selfRiver, is3p) {
    return async () => {
      let previewActual = null;
      let previewExpected = null;
      if (includeAi && selfTehai.length % 3 === 2) {
        const evalAct = act => {
          if (!act || (act.type !== 'dahai' && act.type !== 'reach_dahai') || !act.pai) return null;
          return previewDiscard(selfTehai, act.pai, {
            riverTiles: selfRiver,
            visibleTiles,
            meldCount: selfFuuros.length,
            is3p,
          });
        };
        previewActual = evalAct(turn.actual);
        previewExpected = evalAct(turn.expected);
      }
      const text = formatTurnShareText(turn, { includeAi, previewActual, previewExpected });
      const ok = await copyTextWithFallback(doc, text);
      if (ok) {
        btn.textContent = '已复制 ✓';
        btn.classList.add('is-copied');
        setTimeout(() => {
          btn.textContent = defaultLabel;
          btn.classList.remove('is-copied');
        }, 2000);
      } else {
        btn.textContent = '复制失败';
        setTimeout(() => { btn.textContent = defaultLabel; }, 2000);
      }
    };
  }

    // Two-row compact action grid: row 1 = AI Coach + Bookmark, row 2 = Copy plain + Copy w/ AI
    const actions = doc.createElement('div');
    actions.className = 'turn-actions';

    const cachedExp = callbacks.getCachedExplanation?.(meta?.replay_id, turn.turn_key) || null;
    const saved = Boolean(callbacks.isMistakeSaved?.(meta?.replay_id, turn.turn_key));

    const askBtn = doc.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'btn-explain';
    askBtn.disabled = loadingExplain;
    askBtn.textContent = loadingExplain
      ? '请教中…'
      : cachedExp?.explanation
        ? '查看教练解析'
        : '问 AI 教练';
    askBtn.onclick = () => openCoachDrawer(turn);

    const bookmarkBtn = doc.createElement('button');
    bookmarkBtn.type = 'button';
    bookmarkBtn.className = `btn-mistake${saved ? ' is-saved' : ''}`;
    bookmarkBtn.disabled = loadingMistake;
    bookmarkBtn.textContent = loadingMistake ? '处理中…' : saved ? '移出错题本' : '加入错题本';
    bookmarkBtn.onclick = async () => {
      if (loadingMistake) return;
      loadingMistake = true;
      render();
      try {
        await callbacks.toggleMistake?.({
          replayId: meta?.replay_id || null,
          turn,
          saved,
          explanation: cachedExp?.explanation || '',
        });
      } catch (err) {
        explainError = err?.message || '错题本操作失败，请稍后重试。';
      } finally {
        loadingMistake = false;
        render();
      }
    };

    const copyPlainBtn = doc.createElement('button');
    copyPlainBtn.type = 'button';
    copyPlainBtn.className = 'btn-copy';
    copyPlainBtn.textContent = '复制局面（发群）';
    copyPlainBtn.onclick = buildCopyHandler(
      doc, copyPlainBtn, '复制局面（发群）', turn, false, displayTehai, selfFuuros, visibleTiles, selfRiver, is3p,
    );

    const copyAiBtn = doc.createElement('button');
    copyAiBtn.type = 'button';
    copyAiBtn.className = 'btn-copy btn-copy-ai';
    copyAiBtn.textContent = '复制（含AI推荐）';
    copyAiBtn.onclick = buildCopyHandler(
      doc, copyAiBtn, '复制（含AI推荐）', turn, true, displayTehai, selfFuuros, visibleTiles, selfRiver, is3p,
    );

    actions.append(askBtn, bookmarkBtn, copyPlainBtn, copyAiBtn);
    dock.append(actions);

    if (explainError && (!coachDrawer || !coachDrawer.open)) {
      const errEl = doc.createElement('p');
      errEl.className = 'turn-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = explainError;
      dock.append(errEl);
    }

    card.append(dock);
    return card;
  }

  function render() {
    const doc = container.ownerDocument;
    if (cleanupHighlight) {
      cleanupHighlight();
      cleanupHighlight = null;
    }
    if (cleanupSwipe) {
      cleanupSwipe();
      cleanupSwipe = null;
    }
    container.replaceChildren();
    if (!parsed || !parsed.rounds.length) {
      const empty = doc.createElement('p');
      empty.className = 'turn-empty';
      empty.textContent = '当前记录未包含逐巡复盘数据，请重新分析或开启服务端存储后查看。';
      container.append(empty);
      return;
    }

    // Round selector pills
    const roundBar = doc.createElement('div');
    roundBar.className = 'round-pills';
    parsed.rounds.forEach((r, idx) => {
      const pill = doc.createElement('button');
      pill.type = 'button';
      pill.className = `pill${idx === roundIdx ? ' active' : ''}`;
      pill.textContent = r.honba ? `${r.short_label}·${r.honba}` : r.short_label;
      if (r.mistake_count > 0) {
        const dot = doc.createElement('em');
        dot.className = 'pill-count';
        dot.textContent = String(r.mistake_count);
        pill.append(dot);
      }
      pill.onclick = () => {
        stopPlayback();
        roundIdx = idx;
        turnIdx = 0;
        replayFrameIdx = 0;
        showAllCandidates = false;
        explainError = '';
        render();
      };
      roundBar.append(pill);
    });
    container.append(roundBar);

    const roundTurns = parsed.rounds[roundIdx]?.turns || [];
    const list = currentTurns();
    const activeTurn = list.length ? list[Math.max(0, Math.min(turnIdx, list.length - 1))] : null;

    // Inflection timeline strip
    const timeline = renderTurnTimeline(roundTurns, activeTurn?.turn_key || null, {
      roundLabel: parsed.rounds[roundIdx]?.round_label || '',
      onSelect(targetTurn) {
        const inFiltered = list.findIndex(t => t.turn_key === targetTurn.turn_key);
        if (inFiltered >= 0) {
          turnIdx = inFiltered;
        } else {
          filter = 'all';
          const inAll = roundTurns.findIndex(t => t.turn_key === targetTurn.turn_key);
          turnIdx = inAll >= 0 ? inAll : 0;
        }
        showAllCandidates = false;
        explainError = '';
        render();
      },
    });
    if (timeline) container.append(timeline);

    // Filter chips
    const filterBar = doc.createElement('div');
    filterBar.className = 'filter-chips';
    for (const [key, label] of FILTERS) {
      const count = filterTurns(roundTurns, key).length;
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = `chip${filter === key ? ' active' : ''}`;
      chip.textContent = `${label} (${count})`;
      chip.onclick = () => {
        filter = key;
        turnIdx = 0;
        showAllCandidates = false;
        explainError = '';
        render();
      };
      filterBar.append(chip);
    }
    container.append(filterBar);

    if (!list.length) {
      const none = doc.createElement('p');
      none.className = 'turn-empty';
      none.textContent = '本局没有符合当前筛选条件的巡目。';
      container.append(none);
      return;
    }

    // Prev / Next turn navigation
    const nav = doc.createElement('div');
    nav.className = 'turn-nav';
    const prev = doc.createElement('button');
    prev.type = 'button';
    prev.className = 'nav-btn';
    prev.disabled = turnIdx <= 0;
    prev.textContent = '← 上一巡';
    prev.onclick = () => {
      turnIdx = Math.max(0, turnIdx - 1);
      showAllCandidates = false;
      explainError = '';
      render();
    };
    const pos = doc.createElement('span');
    pos.className = 'tabular';
    pos.textContent = `${turnIdx + 1} / ${list.length}`;
    const next = doc.createElement('button');
    next.type = 'button';
    next.className = 'nav-btn';
    next.disabled = turnIdx >= list.length - 1;
    next.textContent = '下一巡 →';
    next.onclick = () => {
      turnIdx = Math.min(list.length - 1, turnIdx + 1);
      showAllCandidates = false;
      explainError = '';
      render();
    };
    nav.append(prev, pos, next);
    container.append(nav);

    const turn = currentTurn();
    if (turn) {
      const card = renderTurnCard(turn);
      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let tracking = false;
      const onTouchStart = e => {
        if (!e.touches || e.touches.length !== 1) {
          tracking = false;
          return;
        }
        if (e.target?.closest?.('button, a, input, summary, dialog, .turn-rivers')) {
          tracking = false;
          return;
        }
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startTime = Date.now();
        tracking = true;
      };
      const onTouchEnd = e => {
        if (!tracking || !e.changedTouches || !e.changedTouches.length) return;
        tracking = false;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        const dt = Date.now() - startTime;
        if (dt > 600 || Math.abs(dx) < 56 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
        if (dx < 0 && turnIdx < list.length - 1) {
          turnIdx += 1;
          showAllCandidates = false;
          explainError = '';
          render();
        } else if (dx > 0 && turnIdx > 0) {
          turnIdx -= 1;
          showAllCandidates = false;
          explainError = '';
          render();
        }
      };
      card.addEventListener('touchstart', onTouchStart, { passive: true });
      card.addEventListener('touchend', onTouchEnd, { passive: true });
      cleanupSwipe = () => {
        card.removeEventListener('touchstart', onTouchStart);
        card.removeEventListener('touchend', onTouchEnd);
      };
      container.append(card);
    }
  }

  return {
    load(report, paipu, rowMeta, initialTurnKey = null) {
      closeLandscapeReplay();
      replayFrameIdx = 0;
      roundTimelines = new Map();
      meta = rowMeta || {};
      explainError = '';
      showAllCandidates = false;
      loadingExplain = false;
      loadingMistake = false;
      if (coachDrawer?.open) coachDrawer.close();
      if (!report) {
        parsed = null;
        render();
        return { mistakeCount: 0, turnCount: 0 };
      }
      const threshold = meta?.summary?.threshold ?? 0.5;
      parsed = parseReview(report, paipu || null, threshold);
      roundIdx = 0;
      filter = 'all';
      turnIdx = 0;
      if (initialTurnKey) {
        for (let ri = 0; ri < parsed.rounds.length; ri += 1) {
          const ti = parsed.rounds[ri].turns.findIndex(t => t.turn_key === initialTurnKey);
          if (ti >= 0) {
            roundIdx = ri;
            turnIdx = ti;
            break;
          }
        }
      } else {
        const firstMistakeRound = parsed.rounds.findIndex(r => r.mistake_count > 0);
        if (firstMistakeRound >= 0) roundIdx = firstMistakeRound;
      }
      render();
      return { mistakeCount: parsed.mistake_count, turnCount: parsed.turns.length };
    },
    refresh() {
      render();
    },
    pause() {
      closeLandscapeReplay();
    },
    hasData() {
      return Boolean(parsed && parsed.turns.length);
    },
  };
}
