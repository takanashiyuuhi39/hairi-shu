import { icon } from './icons.js';

function el(doc, tag, className = '', text = null) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

const BENTO_ITEMS = [
  {
    key: 'trainer',
    title: '练习中心',
    badge: '免登录',
    iconName: 'practice',
    desc: '何切牌效、清一色听牌、番符算点与实战错题重做',
    tone: 'jade',
  },
  {
    key: 'profile',
    title: '战绩中心',
    badge: '全段位',
    iconName: 'stats',
    desc: '四麻与三麻段位画像、五维雷达与近期公开牌谱',
    tone: 'teal',
  },
  {
    key: 'review',
    title: '牌谱复盘',
    badge: '双引擎',
    iconName: 'review',
    desc: 'Mortal + Mikiri 逐巡 ΔQ 评估与 AI 教练解析',
    tone: 'gold',
  },
  {
    key: 'guide',
    title: '资料专区',
    badge: '速查',
    iconName: 'book',
    desc: '点数速查表、役种图鉴、常见误区与术语检索',
    tone: 'slate',
  },
];

function modeLabel(row) {
  const m = row?.game_mode || row?.summary?.game_mode;
  if (m === '3p_south') return '三南';
  if (m === '3p_east') return '三东';
  if (m === '4p_east') return '四东';
  return '四南';
}

export function createHomeView(container, hooks = {}) {
  const {
    getMistakeCount = () => 0,
    getLatestReplay = () => null,
    onNavigate = () => {},
    onOpenLabScore = () => {},
    onOpenLatestReplay = () => {},
    onOpenCredits = () => {},
  } = hooks;

  function render() {
    if (!container) return;
    const doc = container.ownerDocument;
    container.replaceChildren();
    const wrap = el(doc, 'div', 'home-inner');

    const mistakeCount = Math.max(0, Number(getMistakeCount() || 0));
    const latest = getLatestReplay();

    // 1. Compact Hero Quick Card
    const hero = el(doc, 'section', 'card home-hero-card');
    hero.append(
      el(doc, 'div', 'home-eyebrow', 'RIICHI COMPANION · OFFLINE & AI'),
      el(doc, 'h2', 'home-hero-title', '随时随地打磨你的下一手'),
      el(doc, 'p', 'home-hero-sub', '离线牌效练习、四/三麻双引擎复盘与实牌算点伴侣。'),
    );
    const ctaRow = el(doc, 'div', 'home-hero-ctas');
    const practiceBtn = el(doc, 'button', 'primary home-cta-btn');
    practiceBtn.type = 'button';
    practiceBtn.id = 'homeStartPractice';
    practiceBtn.append(icon('practice', 'ic ic-sm'), el(doc, 'span', '', '开始今日练习'));
    if (mistakeCount > 0) {
      practiceBtn.append(el(doc, 'span', 'home-cta-badge tabular', `错题 ${mistakeCount}`));
    }
    practiceBtn.onclick = () => onNavigate('trainer', mistakeCount > 0 ? 'mistakes' : 'efficiency');

    const reviewBtn = el(doc, 'button', 'secondary home-cta-btn');
    reviewBtn.type = 'button';
    reviewBtn.id = 'homeGoReview';
    reviewBtn.append(icon('review', 'ic ic-sm'), el(doc, 'span', '', '粘贴牌谱复盘'));
    reviewBtn.onclick = () => onNavigate('review');

    ctaRow.append(practiceBtn, reviewBtn);
    hero.append(ctaRow);
    wrap.append(hero);

    const cardBtn = el(doc, 'button', 'hc-open');
    cardBtn.type = 'button';
    cardBtn.append(
      el(doc, 'span', 'hc-mark', '發'),
      el(doc, 'strong', '', '雀士出卡机'),
      el(doc, 'span', 'hc-new', 'NEW'),
      el(doc, 'span', 'hc-action', '抽今日雀运卡 →'),
    );
    cardBtn.addEventListener('click', () => hooks.onCard?.());
    wrap.append(cardBtn);

    // 2. Bento 2x2 Core Modules Grid
    const bento = el(doc, 'section', 'home-bento-grid');
    bento.setAttribute('aria-label', '核心功能');
    for (const item of BENTO_ITEMS) {
      const card = el(doc, 'button', `card home-bento-card tone-${item.tone}`);
      card.type = 'button';
      card.dataset.homeNav = item.key;
      const top = el(doc, 'div', 'home-bento-top');
      const icBox = el(doc, 'span', 'home-bento-ic');
      icBox.append(icon(item.iconName, 'ic'));
      const badge = el(doc, 'span', 'home-bento-badge', item.badge);
      top.append(icBox, badge);
      const title = el(doc, 'strong', 'home-bento-title', item.title);
      const desc = el(doc, 'span', 'home-bento-desc', item.desc);
      card.append(top, title, desc);
      card.onclick = () => onNavigate(item.key);
      bento.append(card);
    }
    wrap.append(bento);

    // 3. Standalone Lab Card (Experimental)
    const lab = el(doc, 'button', 'card home-lab-card');
    lab.type = 'button';
    lab.id = 'homeLabScoreBtn';
    const labHead = el(doc, 'div', 'home-lab-head');
    const labTitleWrap = el(doc, 'div', 'home-lab-title-wrap');
    const labIc = el(doc, 'span', 'home-lab-ic');
    labIc.append(icon('camera', 'ic'));
    labTitleWrap.append(labIc, el(doc, 'strong', 'home-lab-title', '线下拍照算点'));
    const labBadge = el(doc, 'span', 'lab-badge', '试验性 · Lab');
    labHead.append(labTitleWrap, labBadge);
    const labDesc = el(
      doc,
      'p',
      'home-lab-desc',
      '拍实牌自动识牌 + 牌面点改容错，一键输出番数、逐项符数拆解与点数。',
    );
    const labNote = el(
      doc,
      'small',
      'home-lab-note',
      '试验性功能，识别结果请核对后使用',
    );
    lab.append(labHead, labDesc, labNote);
    lab.onclick = () => onOpenLabScore();
    wrap.append(lab);

    // 4. Bottom Minimal Shortcut Bar
    const foot = el(doc, 'div', 'home-foot-bar');
    if (latest && latest.summary) {
      const resume = el(doc, 'button', 'home-resume-btn');
      resume.type = 'button';
      resume.id = 'homeResumeReplay';
      const rank = latest.summary.rank ?? '—';
      const score = latest.summary.score != null ? Number(latest.summary.score).toLocaleString() : '—';
      resume.append(
        el(doc, 'span', 'home-resume-tag', '最近复盘'),
        el(doc, 'span', 'home-resume-text tabular', `${modeLabel(latest)} · 第${rank}位 · ${score} 点 →`),
      );
      resume.onclick = () => onOpenLatestReplay(latest);
      foot.append(resume);
    }
    const creditsBtn = el(doc, 'button', 'home-credits-link', '使用说明与开源致谢');
    creditsBtn.type = 'button';
    creditsBtn.id = 'homeCreditsBtn';
    creditsBtn.onclick = () => onOpenCredits();
    foot.append(creditsBtn);
    wrap.append(foot);

    container.append(wrap);
  }

  return {
    show() {
      render();
    },
    refresh() {
      render();
    },
  };
}
