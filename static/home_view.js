import { icon } from './icons.js';

const slips = [
  '先数向听，再数奇迹。','这张安全牌，值得一个座位。','牌河也有台词，偶尔读一读。',
  '断幺很忙，今天也来救场。','宝牌很香，和了才算。','先留两面，梦想稍后再谈。',
  '摸切很快，后悔也很快。','今天的课题：听牌后别振听。','立直棒是押金，记得来取。',
  '点棒会旅行，愿它记得回家。','好形值得等，末巡另说。','上家一声立直，计划开始放假。',
  '七对子也有自己的节奏。','一发没有来，下一巡还在。','弃和也是一次漂亮的选择。',
  '南四局，先算分再许愿。','现物不浪漫，但很可靠。','两面听牌，双倍期待。',
  '每一张孤张都有过搭档梦。','流局了，听牌也有出场费。','牌山守口如瓶，牌河比较健谈。',
  '赤五到了，先别急着改剧本。','今天不追役满，除非它先追我。','复盘一巡，也算向前一步。',
];

export function latestReport(row, profile) {
  if (row?.summary) return {summary:row.summary, options:{row}};
  const match = profile?.recent_matches?.filter(m => Number.isInteger(m?.rank) && m.rank >= 1 && m.rank <= 4)
    .sort((a,b) => (b.end_time || 0) - (a.end_time || 0))[0];
  return match ? {summary:match, options:{profile, scope:{label:'近期公开对局'}}} : null;
}

export function homeState({profile, pending, error}, latest, dismissed) {
  if (profile || latest) return 'dashboard';
  if (pending) return 'pending';
  return dismissed || error ? 'compact' : 'onboarding';
}

function tile(face, tone) {
  return `<span class="art-tile ${tone}" aria-hidden="true">${face}</span>`;
}

export function createHomeView(container, hooks) {
  let slip = Math.floor(Math.random() * slips.length);
  let dismissed = false;
  try { dismissed = sessionStorage.getItem('hairi_guide_hidden') === '1'; } catch {}
  function render() {
    const snapshot = hooks.getSnapshot();
    const latest = hooks.getLatestReplay();
    const state = homeState(snapshot, latest, dismissed);
    const mistakes = hooks.getMistakeCount();
    const wrap = document.createElement('div');
    wrap.className = 'home-inner';
    wrap.innerHTML = `
      <section class="card daily-panel ${state}" aria-live="polite"></section>
      <div class="home-core">
        <button class="review-feature" data-action="review">
          <span class="feature-kicker">REVIEW　/　AI</span>
          <strong>牌谱复盘</strong>
          <span class="engine">Mortal + Mikiri</span>
          <span class="review-art" aria-hidden="true">${tile('中','ruby')}${tile('<i></i>','dots')}</span>
          <span class="feature-go">开始复盘 <b>↗</b></span>
        </button>
        <button class="practice-feature" data-action="trainer">
          <span class="practice-symbol"></span>
          <strong>每日练习中心</strong>
          <span class="feature-detail">何切・清一色・算点</span>
        </button>
        <button class="card-feature hc-open" data-action="card">
          <span class="gold-tag">NEW!</span>${tile('發','jade')}
          <strong>雀士出卡机</strong>
          <span class="feature-detail">抽今日雀运卡 →</span>
        </button>
      </div>
      <div class="home-tools">
        <button class="daily-slip" data-action="slip" aria-label="换一张牌理纸片">
          <b>牌理纸片　/　Daily Slip　↻</b><span aria-live="polite"></span>
        </button>
        <button data-action="lab-score"><b class="gold-tag">LAB</b>拍照算点</button>
      </div>`;
    const panel = wrap.querySelector('.daily-panel');
    if (state === 'pending') {
      panel.innerHTML = '<span class="daily-kicker">HAIRI SHU</span><h2>正在读取雀士档案…</h2><div class="home-loading"></div>';
    } else if (state === 'onboarding') {
      panel.innerHTML = `
        <div class="daily-row"><span class="daily-kicker">MISSION　/　STEP 01</span><button class="text" data-action="dismiss">暂不提示</button></div>
        <h2>新手委托</h2>
        <div class="onboard-steps">
          <button data-action="bind">绑定档案</button>
          <button data-action="review">导入牌谱</button>
          <button data-action="trainer">日常练习</button>
        </div>
        <button class="daily-cta" data-action="bind">绑定 8 位好友 ID <span>→</span></button>`;
    } else if (state === 'compact') {
      panel.innerHTML = `
        <div class="daily-row"><h2>今日练习</h2><button class="text" data-action="bind">绑定好友 ID →</button></div>
        <button class="daily-cta" data-action="trainer">开始每日练习 <span>→</span></button>`;
    } else {
      panel.innerHTML = `
        <span class="daily-kicker">PLAYER　/　雀士名片</span>
        <div class="daily-row"><h2></h2><button class="level-pill" data-action="profile"></button></div>
        <div class="recent-line"></div>`;
      const player = snapshot.profile;
      panel.querySelector('h2').textContent = player?.nickname || '今日复盘';
      panel.querySelector('.level-pill').textContent = player?.level?.label ? '✦ ' + player.level.label : '战绩中心 →';
      const recent = panel.querySelector('.recent-line');
      const report = latestReport(latest, player);
      if (report) {
        const {rank,score} = report.summary;
        const parts = [report.options.row ? '最近复盘' : '近期对局'];
        if (Number.isInteger(rank)) parts.push(`第 ${rank} 位`);
        if (Number.isFinite(score)) parts.push(`${score.toLocaleString()} 点`);
        const resume = document.createElement(report.options.row ? 'button' : 'span');
        resume.textContent = parts.join(' · ') + (report.options.row ? ' ›' : '');
        if (report.options.row) resume.onclick = () => hooks.onOpenLatestReplay(latest);
        const share = document.createElement('button');
        share.textContent = '晒这局 ↗';
        share.onclick = () => hooks.onCard(report.options);
        recent.append(resume,share);
      } else recent.textContent = '尚无近期对局，导入牌谱后就能晒战报。';
    }
    const practice = wrap.querySelector('.practice-symbol');
    practice.append(icon('practice'), mistakes ? `错题 ${mistakes}` : '自由练习');
    const paper = wrap.querySelector('.daily-slip span');
    paper.textContent = slips[slip];
    function nextSlip() {
      slip = (slip + 1 + Math.floor(Math.random() * (slips.length - 1))) % slips.length;
      paper.textContent = slips[slip];
    }
    for (const button of wrap.querySelectorAll('[data-action]')) {
      const key = button.dataset.action;
      button.type = 'button';
      button.onclick = () => {
        if (key === 'dismiss') {
          dismissed = true;
          try { sessionStorage.setItem('hairi_guide_hidden','1'); } catch {}
          render();
        } else if (key === 'bind') hooks.onBind();
        else if (key === 'card') hooks.onCard();
        else if (key === 'slip') {
          nextSlip();
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            paper.animate([{opacity:0, transform:'translateY(5px)'},{opacity:1, transform:'none'}],180);
          }
        } else if (key === 'lab-score') hooks.openSubpage(key);
        else hooks.onNavigate(key);
      };
    }
    container.replaceChildren(wrap);
  }
  return {show() { slip = Math.floor(Math.random() * slips.length); render(); }, refresh:render};
}
