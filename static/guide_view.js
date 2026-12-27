import {
  ADVANCED_RESOURCE_GROUPS,
  FU_RULES,
  GLOSSARY,
  NEWBIE_RESOURCE_GROUPS,
  NEWBIE_TRAPS,
} from './guide_data.js';
import {
  buildMajsoulScoreTable,
  calculateMajsoulScore,
  validateFuHanCombo,
} from './score_engine.js';
import { icon } from './icons.js';

const HAN_OPTIONS = [
  [1, '1番'],
  [2, '2番'],
  [3, '3番'],
  [4, '4番'],
  [5, '5(满)'],
  [6, '6–7(跳)'],
  [8, '8–10(倍)'],
  [11, '11–12(三倍)'],
  [13, '13+(役)'],
];
const FU_OPTIONS = [20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110];
const HONBA_OPTIONS = [0, 1, 2, 3, 4, 5];

function el(doc, tag, className = '', text = null) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function sourceClass(source) {
  switch (source) {
    case 'Wiki': return 'is-wiki';
    case 'B站': return 'is-bili';
    case '专栏': return 'is-blog';
    case '工具站': return 'is-tool';
    case '开源社区': return 'is-oss';
    default: return '';
  }
}

function renderResourceGroups(doc, wrap, groups) {
  for (const group of groups) {
    const card = el(doc, 'div', 'card guide-card');
    card.append(el(doc, 'h2', '', group.title));
    const list = el(doc, 'div', 'res-group-list');
    for (const item of group.items) {
      const box = el(doc, 'article', 'res-card');
      const head = el(doc, 'div', 'res-head');
      head.append(
        el(doc, 'strong', 'res-title', item.title),
        el(doc, 'span', `res-source ${sourceClass(item.source)}`, item.source),
      );
      const foot = el(doc, 'div', 'res-foot');
      foot.append(el(doc, 'p', 'res-desc', item.desc));
      const link = doc.createElement('a');
      link.className = 'res-jump-btn';
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.append(el(doc, 'span', '', '前往'), icon('external', 'ic ic-sm'));
      foot.append(link);
      box.append(head, foot);
      list.append(box);
    }
    card.append(list);
    wrap.append(card);
  }
}

export function createGuideView(container) {
  let section = 'newbie'; // 'newbie' | 'advanced'
  let subTab = 'score'; // 'score' | 'yaku' | 'glossary'

  // Score calculator state
  let calcDealer = false;
  let calcTsumo = false;
  let calcHan = 3;
  let calcFu = 30;
  let calcHonba = 0;

  // Quick reference table state
  let tableDealer = false;

  // Glossary search state
  let glossaryQuery = '';

  function renderPillGroup(doc, labelText, options, currentVal, onPick, extraClass = '') {
    const group = el(doc, 'div', `calc-group${extraClass ? ' ' + extraClass : ''}`);
    group.append(el(doc, 'small', 'calc-label', labelText));
    const row = el(doc, 'div', 'calc-pills');
    for (const [val, txt] of options) {
      const btn = el(doc, 'button', `pill calc-pill${val === currentVal ? ' active' : ''}`, txt);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(val === currentVal));
      btn.onclick = () => onPick(val);
      row.append(btn);
    }
    group.append(row);
    return group;
  }

  function renderScoreSub(doc, wrap) {
    // 1. Interactive Score Calculator
    const calcCard = el(doc, 'div', 'card guide-card');
    calcCard.append(el(doc, 'h2', '', '交互式点数计算器'));
    calcCard.append(el(doc, 'small', 'guide-sub', '雀魂标准非切上满贯口径，单手点选即时换算'));

    const toggleRow = el(doc, 'div', 'calc-toggle-row');
    toggleRow.append(
      renderPillGroup(doc, '身份', [[false, '闲家'], [true, '庄家']], calcDealer, v => { calcDealer = v; render(); }),
      renderPillGroup(doc, '方式', [[false, '荣和'], [true, '自摸']], calcTsumo, v => { calcTsumo = v; render(); }),
    );
    calcCard.append(toggleRow);

    calcCard.append(
      renderPillGroup(doc, '番数', HAN_OPTIONS, calcHan, v => { calcHan = v; render(); }),
      renderPillGroup(
        doc,
        calcHan >= 5 ? '符数（满贯及以上不计符）' : '符数',
        FU_OPTIONS.map(f => [f, String(f)]),
        calcFu,
        v => { calcFu = v; render(); },
        calcHan >= 5 ? 'is-dimmed' : '',
      ),
      renderPillGroup(doc, '本场', HONBA_OPTIONS.map(h => [h, `${h}本场`]), calcHonba, v => { calcHonba = v; render(); }),
    );

    const check = validateFuHanCombo({ han: calcHan, fu: calcFu, isTsumo: calcTsumo });
    const resBox = el(doc, 'div', `calc-result${check.valid ? '' : ' is-invalid'}`);
    if (!check.valid) {
      resBox.append(el(doc, 'strong', 'calc-invalid-title', '该符番组合不成立'));
      resBox.append(el(doc, 'small', 'calc-invalid-msg', check.reason));
    } else {
      const score = calculateMajsoulScore({
        han: calcHan,
        fu: calcFu,
        isDealer: calcDealer,
        isTsumo: calcTsumo,
        honba: calcHonba,
      });
      const tags = el(doc, 'div', 'calc-tags');
      tags.append(el(doc, 'span', 'scope-pill', `${calcDealer ? '庄家' : '闲家'} · ${calcTsumo ? '自摸' : '荣和'}`));
      if (score.limit) {
        tags.append(el(doc, 'span', 'badge badge-brilliant', score.limit));
      } else if ((calcFu === 30 && calcHan === 4) || (calcFu === 60 && calcHan === 3)) {
        tags.append(el(doc, 'span', 'badge badge-inaccuracy', '非切上（雀魂标准）'));
      }
      resBox.append(tags);
      resBox.append(el(doc, 'div', 'calc-score-big tabular', score.display));

      const meta = el(doc, 'div', 'calc-meta tabular');
      meta.append(el(doc, 'span', '', `基本点 ${score.base}`));
      meta.append(el(doc, 'span', '', `总计收入 ${score.total.toLocaleString()} 点`));
      if (calcHonba > 0) {
        meta.append(
          el(
            doc,
            'span',
            '',
            `含本场: 基础 ${score.baseDisplay} + ${calcHonba}本场 ${score.honbaBonus}`,
          ),
        );
      }
      resBox.append(meta);
    }
    calcCard.append(resBox);
    wrap.append(calcCard);

    // 2. Standard Quick Reference Table
    const tblCard = el(doc, 'div', 'card guide-card');
    const tblHead = el(doc, 'div', 'row guide-card-head');
    tblHead.append(el(doc, 'h2', '', '雀魂标准点数速查表'));
    const tblSwitch = el(doc, 'div', 'seg-tabs guide-mini-tabs');
    for (const [val, txt] of [[false, '闲家'], [true, '庄家']]) {
      const b = el(doc, 'button', `seg-tab${tableDealer === val ? ' active' : ''}`, txt);
      b.type = 'button';
      b.onclick = () => { tableDealer = val; render(); };
      tblSwitch.append(b);
    }
    tblHead.append(tblSwitch);
    tblCard.append(tblHead);
    tblCard.append(el(doc, 'small', 'guide-sub', '上行荣和 / 下行自摸；高亮格为雀魂「非切上」点数（30符4番 / 60符3番）'));

    const tableData = buildMajsoulScoreTable({ isDealer: tableDealer });
    const scroller = el(doc, 'div', 'score-table-wrap');
    const table = el(doc, 'table', 'score-table tabular');
    const thead = el(doc, 'thead');
    const htr = el(doc, 'tr');
    htr.append(el(doc, 'th', '', '符 \\ 番'));
    for (const h of tableData.hans) htr.append(el(doc, 'th', '', `${h}番`));
    thead.append(htr);
    table.append(thead);

    const tbody = el(doc, 'tbody');
    for (const row of tableData.rows) {
      const tr = el(doc, 'tr');
      tr.append(el(doc, 'th', '', `${row.fu}符`));
      for (const cell of row.cells) {
        const td = el(doc, 'td', `${cell.nonKiriage ? 'cell-nonkiriage' : cell.isMangan ? 'cell-mangan' : ''}`);
        if (!cell.ron && !cell.tsumo) {
          td.textContent = '—';
        } else {
          if (cell.ron) td.append(el(doc, 'div', 'cell-ron', cell.ron.display));
          if (cell.tsumo) td.append(el(doc, 'div', 'cell-tsumo', cell.tsumo.display));
          if (cell.nonKiriage) td.append(el(doc, 'em', 'cell-note', '非切上'));
        }
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(tbody);
    scroller.append(table);
    tblCard.append(scroller);

    const limitStrip = el(doc, 'div', 'limit-strip tabular');
    for (const lim of tableData.limits) {
      const box = el(doc, 'div', 'limit-item');
      box.append(
        el(doc, 'small', '', `${lim.name}（${lim.range}）`),
        el(doc, 'strong', '', lim.ron.display),
        el(doc, 'span', '', `自摸 ${lim.tsumo.display}`),
      );
      limitStrip.append(box);
    }
    tblCard.append(limitStrip);
    wrap.append(tblCard);

    // 3. Collapsible Fu Rules Cheat Sheet
    const fuAcc = el(doc, 'details', 'card guide-card tactic-acc');
    fuAcc.append(el(doc, 'summary', 'tactic-summary', '算符速查口诀表（点击展开）'));
    const fuBody = el(doc, 'div', 'fu-rules-grid');
    for (const sec of FU_RULES) {
      const box = el(doc, 'div', 'fu-sec');
      box.append(el(doc, 'h3', 'fu-sec-title', sec.title));
      for (const item of sec.items) {
        const line = el(doc, 'div', 'fu-item');
        line.append(
          el(doc, 'span', 'fu-item-name', item.label),
          el(doc, 'strong', 'fu-item-val tabular', item.fu),
          el(doc, 'small', 'fu-item-note', item.note),
        );
        box.append(line);
      }
      fuBody.append(box);
    }
    fuAcc.append(fuBody);
    wrap.append(fuAcc);
  }

  function renderYakuSub(doc, wrap) {
    const trapWrap = el(doc, 'div', 'card guide-card');
    trapWrap.append(el(doc, 'h2', '', '新手高频避坑'));
    for (const trap of NEWBIE_TRAPS) {
      const box = el(doc, 'div', 'trap-card');
      box.append(el(doc, 'h3', '', trap.title));
      const ul = el(doc, 'ul');
      for (const pt of trap.points) ul.append(el(doc, 'li', '', pt));
      box.append(ul);
      trapWrap.append(box);
    }
    wrap.append(trapWrap);

    renderResourceGroups(doc, wrap, NEWBIE_RESOURCE_GROUPS);
    wrap.append(el(doc, 'small', 'res-disclaimer', '外部资料链接均经连通性校验，仅作非商业学习导航；著作权归原作者或原站点所有。'));
  }

  function renderGlossaryList(doc, listEl, countEl, query) {
    listEl.replaceChildren();
    const q = query.trim().toLowerCase();
    const filtered = !q
      ? GLOSSARY
      : GLOSSARY.filter(g =>
        g.term.toLowerCase().includes(q)
        || g.alias.toLowerCase().includes(q)
        || g.category.toLowerCase().includes(q)
        || g.desc.toLowerCase().includes(q));
    countEl.textContent = q ? `匹配 ${filtered.length} / ${GLOSSARY.length} 条术语` : `共收录 ${GLOSSARY.length} 条高频术语`;
    if (!filtered.length) {
      listEl.append(el(doc, 'p', 'turn-empty', '未找到匹配术语，试试搜索「立直」「振听」「筋」「拔北」。'));
      return;
    }
    for (const g of filtered) {
      const card = el(doc, 'div', 'glossary-card');
      const head = el(doc, 'div', 'yaku-head');
      const left = el(doc, 'div', 'yaku-name-wrap');
      left.append(el(doc, 'strong', '', g.term), el(doc, 'small', 'yaku-alias', g.alias));
      head.append(left, el(doc, 'span', 'scope-pill', g.category));
      card.append(head, el(doc, 'p', 'yaku-desc', g.desc));
      listEl.append(card);
    }
  }

  function renderGlossarySub(doc, wrap) {
    const card = el(doc, 'div', 'card guide-card');
    card.append(el(doc, 'h2', '', '术语速搜'));
    const input = doc.createElement('input');
    input.type = 'search';
    input.className = 'glossary-search';
    input.placeholder = '搜索术语（如：筋、振听、向听、拔北、自摸损）';
    input.value = glossaryQuery;
    input.setAttribute('aria-label', '搜索麻将术语');
    const countEl = el(doc, 'small', 'guide-sub');
    const listEl = el(doc, 'div', 'glossary-list');
    input.addEventListener('input', () => {
      glossaryQuery = input.value;
      renderGlossaryList(doc, listEl, countEl, glossaryQuery);
    });
    renderGlossaryList(doc, listEl, countEl, glossaryQuery);
    card.append(input, countEl, listEl);
    wrap.append(card);
  }

  function renderCreditsCard(doc) {
    const card = el(doc, 'section', 'card guide-card credits-card');
    card.append(el(doc, 'h2', '', '关于、数据来源与开源致谢'));
    const list = el(doc, 'div', 'credits-list');
    const rows = [
      [
        'AI 复盘引擎',
        '四麻半庄采用 Mortal（Equim-chan/Mortal，AGPL-3.0-or-later）；四麻东风与三麻采用 Mikiri（nanomena/mikiri，MIT License，推理权重遵循 Miai Model License 1.0）。',
      ],
      [
        '战绩与牌谱数据源',
        '雀魂官方公开只读统计接口（好友 ID 汇总统计）；雀魂牌谱屋（amae-koromo，SAPikachu，公开金/玉/王座牌谱与玉之间均值参考）。',
      ],
      [
        '牌面素材、第三方库与题库',
        '牌面 SVG 源自 FluffyStuff/riichi-mahjong-tiles（CC BY 4.0，本地 static/tiles/LICENSE 附 MIT 声明）；前端库使用 marked（MIT）、DOMPurify（Apache-2.0 / MPL-2.0）、i18next（MIT）；内置 100 道何切题库为本站原创（MIT，heqie_bank.js）。',
      ],
    ];
    for (const [title, desc] of rows) {
      const item = el(doc, 'div', 'credits-item');
      item.append(el(doc, 'strong', 'credits-label', title), el(doc, 'p', 'credits-desc', desc));
      list.append(item);
    }
    card.append(list);
    card.append(
      el(
        doc,
        'p',
        'credits-disclaimer',
        'AI 辅助与免责声明：「问 AI 教练」由 Gemini 通用模型基于引擎客观指标辅助翻译生成，并非神经网络内部真实归因。本站仅用于离线牌谱复盘与基础练习，绝不介入实时对局，与雀魂（Mahjong Soul）官方无任何隶属关系。'
      )
    );
    return card;
  }

  function renderAdvanced(doc, wrap) {
    renderResourceGroups(doc, wrap, ADVANCED_RESOURCE_GROUPS);
    wrap.append(el(doc, 'small', 'res-disclaimer', '外部资料链接均经连通性校验，仅作非商业学习导航；著作权归原作者或原站点所有。'));
  }

  function render() {
    const doc = container.ownerDocument;
    container.replaceChildren();
    const wrap = el(doc, 'div', 'guide-inner');

    const seg = el(doc, 'div', 'seg-tabs guide-top-tabs');
    seg.setAttribute('role', 'tablist');
    seg.setAttribute('aria-label', '资料分区');
    for (const [key, label] of [['newbie', '新手向'], ['advanced', '进阶向']]) {
      const btn = el(doc, 'button', `seg-tab${section === key ? ' active' : ''}`, label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(section === key));
      btn.onclick = () => { section = key; render(); };
      seg.append(btn);
    }
    wrap.append(seg);

    if (section === 'newbie') {
      const subBar = el(doc, 'div', 'guide-sub-pills');
      subBar.setAttribute('role', 'tablist');
      subBar.setAttribute('aria-label', '新手资料子板块');
      for (const [key, label] of [['score', '点数速查'], ['yaku', '入门与役种'], ['glossary', '术语速搜']]) {
        const pill = el(doc, 'button', `pill guide-sub-pill${subTab === key ? ' active' : ''}`, label);
        pill.type = 'button';
        pill.setAttribute('role', 'tab');
        pill.setAttribute('aria-selected', String(subTab === key));
        pill.onclick = () => { subTab = key; render(); };
        subBar.append(pill);
      }
      wrap.append(subBar);

      if (subTab === 'score') renderScoreSub(doc, wrap);
      else if (subTab === 'yaku') renderYakuSub(doc, wrap);
      else renderGlossarySub(doc, wrap);
    } else {
      renderAdvanced(doc, wrap);
    }

    const creditsCard = renderCreditsCard(doc);
    creditsCard.id = 'guideCreditsCard';
    wrap.append(creditsCard);
    container.append(wrap);
  }

  return {
    show(opts = {}) {
      render();
      if (opts && opts.scrollToCredits) {
        const card = container.querySelector('#guideCreditsCard');
        if (card && typeof card.scrollIntoView === 'function') {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    },
  };
}
