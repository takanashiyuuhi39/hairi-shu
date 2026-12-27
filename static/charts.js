const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function fmtPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}

export function renderRankStackBar(rankRates, { count = null, avgRank = null } = {}) {
  const wrap = el('div', 'stack-wrap');
  const head = el('div', 'dist-head');
  const left = count != null ? `总场数 ${count}` : '顺位分布';
  const right = typeof avgRank === 'number' && Number.isFinite(avgRank) ? `均顺 ${avgRank.toFixed(2)}` : '';
  head.append(el('span', 'tabular', left), el('strong', 'tabular', right));
  wrap.append(head);

  const bar = el('div', 'stack-bar');
  bar.setAttribute('role', 'img');
  const labels = rankRates.length === 3 ? ['一位', '二位', '三位'] : ['一位', '二位', '三位', '四位'];
  bar.setAttribute(
    'aria-label',
    rankRates.map((r, i) => `${labels[i]} ${(r * 100).toFixed(1)}%`).join('，')
  );
  rankRates.forEach((rate, idx) => {
    const pct = clamp(Number(rate || 0) * 100, 0, 100);
    if (pct <= 0) return;
    const seg = el('div', `stack-seg rank-bar-${idx + 1}`);
    seg.style.width = `${pct.toFixed(2)}%`;
    seg.title = `${labels[idx]} ${pct.toFixed(1)}%`;
    if (pct >= 16) seg.textContent = `${pct.toFixed(0)}%`;
    bar.append(seg);
  });
  wrap.append(bar);

  const legend = el('div', 'stack-legend');
  rankRates.forEach((rate, idx) => {
    const item = el('span', 'stack-leg-item tabular');
    const dot = el('i', `stack-dot rank-bar-${idx + 1}`);
    item.append(dot, el('span', '', `${labels[idx]} ${fmtPct(rate)}`));
    legend.append(item);
  });
  wrap.append(legend);
  return wrap;
}

export const JADE_BENCHMARK = {
  pl4: { win: 0.22, safe: 0.87, riichi: 0.19, call: 0.33, score: 6500 },
  pl3: { win: 0.29, safe: 0.86, riichi: 0.25, call: 0.30, score: 8200 },
};

export function renderRadarChart(stats, { pool = 'pl4' } = {}) {
  if (!stats || typeof stats !== 'object') return null;
  const is3p = pool === 'pl3';
  const win = typeof stats.win_rate === 'number' ? stats.win_rate : null;
  const dealIn = typeof stats.deal_in_rate === 'number' ? stats.deal_in_rate : null;
  const riichi = typeof stats.riichi_rate === 'number' ? stats.riichi_rate : null;
  const call = typeof stats.call_rate === 'number' ? stats.call_rate : null;
  const score = typeof stats.avg_win_score === 'number' ? stats.avg_win_score : null;

  const hasEnough = [win, dealIn, riichi, call].filter(v => v !== null).length >= 3;
  if (!hasEnough) return null;

  const norm = (val, lo, hi) =>
    val === null ? 0 : clamp(((val - lo) / (hi - lo)) * 100, 0, 100);
  const safe = dealIn === null ? null : clamp(1 - dealIn, 0, 1);
  const ref = is3p ? JADE_BENCHMARK.pl3 : JADE_BENCHMARK.pl4;

  const axes = is3p
    ? [
        { label: '和牌', value: norm(win, 0.20, 0.36), base: norm(ref.win, 0.20, 0.36), raw: fmtPct(win) },
        { label: '避铳', value: norm(safe, 0.74, 0.92), base: norm(ref.safe, 0.74, 0.92), raw: fmtPct(safe) },
        { label: '立直', value: norm(riichi, 0.10, 0.34), base: norm(ref.riichi, 0.10, 0.34), raw: fmtPct(riichi) },
        { label: '副露', value: norm(call, 0.15, 0.48), base: norm(ref.call, 0.15, 0.48), raw: fmtPct(call) },
        { label: '打点', value: norm(score, 5600, 10500), base: norm(ref.score, 5600, 10500), raw: score ? String(score) : '—' },
      ]
    : [
        { label: '和牌', value: norm(win, 0.14, 0.28), base: norm(ref.win, 0.14, 0.28), raw: fmtPct(win) },
        { label: '避铳', value: norm(safe, 0.76, 0.92), base: norm(ref.safe, 0.76, 0.92), raw: fmtPct(safe) },
        { label: '立直', value: norm(riichi, 0.10, 0.26), base: norm(ref.riichi, 0.10, 0.26), raw: fmtPct(riichi) },
        { label: '副露', value: norm(call, 0.15, 0.50), base: norm(ref.call, 0.15, 0.50), raw: fmtPct(call) },
        { label: '打点', value: norm(score, 4600, 8200), base: norm(ref.score, 4600, 8200), raw: score ? String(score) : '—' },
      ];
  const scaleNote = is3p
    ? '固定标尺：和牌 20%–36% · 避铳(100%-放铳率) 74%–92% · 立直 10%–34% · 副露 15%–48% · 打点 5600–10500；虚线参考：三南玉之间公开均值(amae-koromo)（缺失项归零）'
    : '固定标尺：和牌 14%–28% · 避铳(100%-放铳率) 76%–92% · 立直 10%–26% · 副露 15%–50% · 打点 4600–8200；虚线参考：四南玉之间公开均值(amae-koromo)（缺失项归零）';

  const size = 240;
  const cx = size / 2;
  const cy = size / 2 + 4;
  const maxR = 74;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${size} ${size}`,
    class: 'radar-svg',
    role: 'img',
    'aria-label': '五维风格雷达图：' + axes.map(a => `${a.label} ${a.raw}`).join('，'),
  });

  const pt = (idx, ratio) => {
    const angle = (-Math.PI / 2) + (idx * 2 * Math.PI) / axes.length;
    return [cx + Math.cos(angle) * maxR * ratio, cy + Math.sin(angle) * maxR * ratio];
  };
  const poly = values => values.map((v, i) => pt(i, v / 100).map(n => n.toFixed(1)).join(',')).join(' ');

  for (const level of [0.33, 0.66, 1]) {
    svg.append(svgEl('polygon', {
      points: poly(axes.map(() => level * 100)),
      class: 'radar-grid',
    }));
  }
  axes.forEach((_, idx) => {
    const [x, y] = pt(idx, 1);
    svg.append(svgEl('line', { x1: cx, y1: cy, x2: x.toFixed(1), y2: y.toFixed(1), class: 'radar-spoke' }));
  });

  svg.append(svgEl('polygon', {
    points: poly(axes.map(a => a.base)),
    class: 'radar-base',
  }));
  svg.append(svgEl('polygon', {
    points: poly(axes.map(a => a.value)),
    class: 'radar-user',
  }));

  axes.forEach((a, idx) => {
    const [dx, dy] = pt(idx, a.value / 100);
    const dot = svgEl('circle', { cx: dx.toFixed(1), cy: dy.toFixed(1), r: '3.2', class: 'radar-dot' });
    const tip = svgEl('title');
    tip.textContent = `${a.label}: ${a.raw}`;
    dot.append(tip);
    svg.append(dot);

    const [lx, ly] = pt(idx, 1.28);
    const label = svgEl('text', {
      x: lx.toFixed(1),
      y: (ly - 2).toFixed(1),
      class: 'radar-label',
      'text-anchor': 'middle',
    });
    label.textContent = a.label;
    svg.append(label);

    const val = svgEl('text', {
      x: lx.toFixed(1),
      y: (ly + 10).toFixed(1),
      class: 'radar-val',
      'text-anchor': 'middle',
    });
    val.textContent = a.raw;
    svg.append(val);
  });

  const wrap = el('div', 'radar-wrap');
  const head = el('div', 'dist-head');
  head.append(el('span', '', '五维牌风雷达'), el('small', 'radar-legend', '实线本人 · 虚线玉之间均值'));
  wrap.append(head, svg, el('small', 'radar-scale-note', scaleNote));
  return wrap;
}

export function renderAreaSparkline(recent, { onOpenReplay = null, emptyText = '' } = {}) {
  const items = (recent || []).filter(item => typeof item?.rating === 'number' && Number.isFinite(item.rating));
  if (!items.length) {
    return el('p', 'profile-empty', emptyText || '完成至少 1 场云端复盘后，这里会展示评分趋势。');
  }
  const scores = items.map(x => x.rating * 100);
  const minRaw = Math.min(...scores);
  const maxRaw = Math.max(...scores);
  const minY = Math.max(0, Math.floor((minRaw - 4) / 5) * 5);
  const maxY = Math.min(100, Math.ceil((maxRaw + 4) / 5) * 5);
  const spanY = Math.max(10, maxY - minY);

  const w = 320;
  const h = 118;
  const padL = 32;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const gradId = `area-grad-${Math.random().toString(36).slice(2, 8)}`;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${w} ${h}`,
    class: 'mortal-svg-chart',
    role: 'img',
    'aria-label': `最近 ${items.length} 场复盘评分趋势面积折线图`,
  });

  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.append(
    svgEl('stop', { offset: '0%', class: 'chart-stop-top' }),
    svgEl('stop', { offset: '100%', class: 'chart-stop-bottom' })
  );
  defs.append(grad);
  svg.append(defs);

  for (let i = 0; i <= 2; i++) {
    const val = maxY - (spanY * i) / 2;
    const y = padT + (innerH * i) / 2;
    svg.append(svgEl('line', { x1: padL, y1: y, x2: w - padR, y2: y, class: 'chart-grid' }));
    const label = svgEl('text', { x: padL - 5, y: y + 3, class: 'chart-axis', 'text-anchor': 'end' });
    label.textContent = val.toFixed(0);
    svg.append(label);
  }

  const xAt = idx => (items.length === 1 ? padL + innerW / 2 : padL + (innerW * idx) / (items.length - 1));
  const yAt = val => padT + innerH - ((val - minY) / spanY) * innerH;

  if (items.length >= 2) {
    const pts = items.map((item, idx) => [xAt(idx), yAt(item.rating * 100)]);
    const linePath = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const baseY = (padT + innerH).toFixed(1);
    const areaPath = `${linePath} L ${pts[pts.length - 1][0].toFixed(1)} ${baseY} L ${pts[0][0].toFixed(1)} ${baseY} Z`;
    svg.append(svgEl('path', { d: areaPath, fill: `url(#${gradId})`, class: 'chart-area' }));
    svg.append(svgEl('path', { d: linePath, class: 'chart-line' }));
  }

  items.forEach((item, idx) => {
    const val = item.rating * 100;
    const cx = xAt(idx);
    const cy = yAt(val);
    const dot = svgEl('circle', {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: item.replay_id ? 4.5 : 3.5,
      class: item.replay_id ? 'chart-dot is-link' : 'chart-dot',
    });
    const tip = svgEl('title');
    const rankTxt = item.rank ? `第${item.rank}位` : '';
    tip.textContent = `#${idx + 1} ${val.toFixed(1)}分 ${rankTxt}`.trim();
    dot.append(tip);
    if (item.replay_id && onOpenReplay) {
      dot.addEventListener('click', () => onOpenReplay(item.replay_id));
    }
    svg.append(dot);

    const xLabel = svgEl('text', { x: cx.toFixed(1), y: h - 5, class: 'chart-axis', 'text-anchor': 'middle' });
    xLabel.textContent = `#${idx + 1}`;
    svg.append(xLabel);
  });

  const wrap = el('div', 'chart-wrap');
  wrap.append(svg, el('small', 'chart-hint', '点击节点可打开对应复盘报告'));
  return wrap;
}

export function renderTurnTimeline(turns, activeTurnKey, { roundLabel = '', onSelect = null } = {}) {
  if (!Array.isArray(turns) || !turns.length) return null;
  const w = 320;
  const h = 56;
  const padL = 12;
  const padR = 12;
  const padT = 10;
  const padB = 10;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const gradId = `tl-grad-${Math.random().toString(36).slice(2, 8)}`;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${w} ${h}`,
    class: 'timeline-svg',
    role: 'img',
    'aria-label': `${roundLabel ? roundLabel + ' ' : ''}本局 ΔQ 恶手拐点时间轴`,
  });

  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.append(
    svgEl('stop', { offset: '0%', class: 'timeline-stop-top' }),
    svgEl('stop', { offset: '100%', class: 'timeline-stop-bottom' })
  );
  defs.append(grad);
  svg.append(defs);

  // Top zero-loss baseline
  svg.append(svgEl('line', {
    x1: padL, y1: padT, x2: w - padR, y2: padT, class: 'timeline-base',
  }));

  const xAt = idx => (turns.length === 1 ? padL + innerW / 2 : padL + (innerW * idx) / (turns.length - 1));
  const severity = t => {
    const nl = typeof t?.norm_loss === 'number' && Number.isFinite(t.norm_loss) ? t.norm_loss : 0;
    const dq = typeof t?.delta_q === 'number' && Number.isFinite(t.delta_q) ? t.delta_q / 0.25 : 0;
    return clamp(Math.max(nl, dq), 0, 1);
  };
  const pts = turns.map((t, idx) => [xAt(idx), padT + severity(t) * innerH]);

  if (turns.length >= 2) {
    const linePath = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const baseY = padT.toFixed(1);
    const areaPath = `${linePath} L ${pts[pts.length - 1][0].toFixed(1)} ${baseY} L ${pts[0][0].toFixed(1)} ${baseY} Z`;
    svg.append(svgEl('path', { d: areaPath, fill: `url(#${gradId})`, class: 'timeline-area' }));
    svg.append(svgEl('path', { d: linePath, class: 'timeline-line' }));
  }

  turns.forEach((turn, idx) => {
    const [cx, cy] = pts[idx];
    const isActive = turn.turn_key === activeTurnKey;
    if (isActive) {
      svg.append(svgEl('line', {
        x1: cx.toFixed(1), y1: 2, x2: cx.toFixed(1), y2: h - 2, class: 'timeline-active-line',
      }));
      svg.append(svgEl('circle', {
        cx: cx.toFixed(1), cy: cy.toFixed(1), r: '6.5', class: 'timeline-active-ring',
      }));
    }

    const grade = turn.grade || 'good';
    const isMistake = grade === 'mistake';
    const isInacc = grade === 'inaccuracy';
    const dotClass = isMistake
      ? 'timeline-dot-mistake'
      : isInacc
        ? 'timeline-dot-inaccuracy'
        : 'timeline-dot-ok';
    const r = isMistake ? 4.2 : isInacc ? 3.2 : 2.2;
    svg.append(svgEl('circle', {
      cx: cx.toFixed(1), cy: cy.toFixed(1), r: String(r), class: dotClass,
    }));

    const hit = svgEl('circle', {
      cx: cx.toFixed(1), cy: cy.toFixed(1), r: '11', class: 'timeline-hit',
      role: 'button',
      tabindex: '0',
      'aria-label': `跳到第${turn.junme}巡（${turn.grade_label || grade}）`,
    });
    const tip = svgEl('title');
    const dqTxt = typeof turn.delta_q === 'number' ? `ΔQ -${turn.delta_q.toFixed(3)}` : '';
    tip.textContent = `第${turn.junme}巡 · ${turn.grade_label || grade}${dqTxt ? ' · ' + dqTxt : ''}`;
    hit.append(tip);
    if (onSelect) {
      hit.addEventListener('click', () => onSelect(turn));
      hit.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(turn);
        }
      });
    }
    svg.append(hit);
  });

  const wrap = el('div', 'timeline-wrap');
  const head = el('div', 'timeline-head');
  head.append(
    el('span', 'timeline-title', `本局拐点${roundLabel ? ` · ${roundLabel}` : ''}`),
    el('small', 'timeline-hint', '红点恶手 · 点按直达 · 左右滑切巡')
  );
  wrap.append(head, svg);
  return wrap;
}
