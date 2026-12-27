// Original MIT-licensed reference data & HTTP-200 verified external resource links (Node-importable).

export const FU_RULES = [
  {
    title: '底符与和牌方式',
    items: [
      { label: '副底（基础符）', fu: '+20符', note: '所有标准形和牌必加' },
      { label: '门清荣和', fu: '+10符', note: '未副露且荣和他家打牌' },
      { label: '自摸', fu: '+2符', note: '平和自摸不加，固定20符' },
    ],
  },
  {
    title: '听牌形与雀头',
    items: [
      { label: '嵌张 / 边张 / 单骑', fu: '+2符', note: '两面与双碰为0符' },
      { label: '役牌雀头', fu: '+2符', note: '白/发/中、场风、自风' },
      { label: '连风雀头', fu: '+4符', note: '如东场东家双东雀头' },
    ],
  },
  {
    title: '刻子与杠子（中张 2–8）',
    items: [
      { label: '明刻', fu: '+2符', note: '幺九/字牌翻倍为 +4符' },
      { label: '暗刻', fu: '+4符', note: '幺九/字牌翻倍为 +8符' },
      { label: '明杠（大明/加杠）', fu: '+8符', note: '幺九/字牌翻倍为 +16符' },
      { label: '暗杠', fu: '+16符', note: '幺九/字牌翻倍为 +32符' },
    ],
  },
  {
    title: '进位与两大特例',
    items: [
      { label: '向上进十', fu: '切上', note: '合计后个位进十，如32→40符' },
      { label: '平和自摸', fu: '20符', note: '不计自摸+2符，固定20符' },
      { label: '七对子', fu: '25符', note: '固定25符，不再进位' },
      { label: '副露平和形荣和', fu: '30符', note: '20符无加算时兜底升至30符' },
    ],
  },
];

export const NEWBIE_TRAPS = [
  {
    title: '无役不能和牌',
    points: [
      '宝牌、赤宝牌、里宝牌和三麻拔北都只能「加番」，本身不算役。',
      '副露前先确认至少成立「断幺九 / 役牌 / 混一色 / 对对和」之一。',
    ],
  },
  {
    title: '振听的三类情况',
    points: [
      '舍牌振听（自己牌河打过任一听牌）、同巡振听（跳过荣和直到下次摸牌）、立直后振听（立直后跳过永久振听）。',
      '记住口诀：振听只禁止「荣和」，依然可以「自摸」和牌。',
    ],
  },
];

export const VALID_RESOURCE_SOURCES = ['Wiki', 'B站', '专栏', '工具站', '开源社区'];

// Strictly HTTP-200 verified public links only (zero dead or unverified URLs).
export const NEWBIE_RESOURCE_GROUPS = [
  {
    id: 'newbie-wiki',
    title: '规则与役种权威百科',
    items: [
      {
        id: 'wiki-riichi',
        title: '维基百科：日本麻将基础规则总览',
        source: 'Wiki',
        url: 'https://zh.wikipedia.org/wiki/%E6%97%A5%E6%9C%AC%E9%BA%BB%E5%B0%87',
        desc: '系统梳理立直麻将牌具、行牌流程、门清与副露、流局与计分规则。',
      },
      {
        id: 'wiki-yaku',
        title: '维基百科：日本麻将和牌牌型列表（全役种图解）',
        source: 'Wiki',
        url: 'https://zh.wikipedia.org/wiki/%E6%97%A5%E6%9C%AC%E9%BA%BB%E5%B0%86%E7%9A%84%E5%92%8C%E7%89%8C%E7%89%8C%E5%9E%8B%E5%88%97%E8%A1%A8',
        desc: '按番数与门清/食下条件完整列出全部标准役种与牌例图解。',
      },
      {
        id: 'majsoul-cn',
        title: '雀魂麻将国服官方网站',
        source: '工具站',
        url: 'https://www.maj-soul.com/',
        desc: '雀魂官方入口与公告资讯，可在游戏内结合役种图鉴对照练习。',
      },
    ],
  },
  {
    id: 'newbie-video',
    title: '零基础视频与入门课程',
    items: [
      {
        id: 'bili-guang',
        title: '光之行方：第一课 基本麻将规则（重制版）',
        source: 'B站',
        url: 'https://www.bilibili.com/video/BV1eM4m1o7ys/',
        desc: '魂天选手录制的零基础入门课，从面子、雀头到吃碰杠与局数一次讲透。',
      },
      {
        id: 'bili-shuilangu',
        title: '水蓝菇：《从零开始上雀圣》新手教学播单',
        source: 'B站',
        url: 'https://www.bilibili.com/list/ml1785047939',
        desc: '围绕雀魂界面与新手常见误区编排的循序渐进教学视频合集。',
      },
      {
        id: 'bili-loki',
        title: '功夫猫Loki：《有效率的和牌方法》常见牌形快速切',
        source: 'B站',
        url: 'https://www.bilibili.com/video/BV1nR4y1S7NF/',
        desc: '用直观动画演示常见搭子与复合形的切牌取舍，适合摆脱凭感觉打牌。',
      },
    ],
  },
];

export const ADVANCED_RESOURCE_GROUPS = [
  {
    id: 'adv-theory',
    title: '牌效、攻守与科学麻将专栏',
    items: [
      {
        id: 'bili-cukey',
        title: 'iamcukey：给新人的系统牌效迎新讲座录播',
        source: 'B站',
        url: 'https://www.bilibili.com/video/BV1QM411X7Sg/',
        desc: '口碑极佳的系统牌效长视频讲座，深入拆解五搭子与一向听进张取舍。',
      },
      {
        id: 'bili-pairi-opus',
        title: '《麻将学习·牌效率》形状分类专栏目录',
        source: 'B站',
        url: 'https://www.bilibili.com/opus/614434752904604248',
        desc: '按牌形结构归纳的图文牌效索引，适合作为日常查漏补缺的案头目录。',
      },
      {
        id: 'bili-kouza-list',
        title: '《日本麻雀讲座译文》经典战术专栏文集',
        source: 'B站',
        url: 'https://www.bilibili.com/read/mobile-readlist/rl45758',
        desc: '汇总日麻牌效、立直判断与防守读牌的多篇进阶中文译文合集。',
      },
      {
        id: 'bili-kagaku',
        title: '《新科学化麻将》现代数据流理论连载',
        source: 'B站',
        url: 'https://www.bilibili.com/opus/593595438432663262',
        desc: '以统计与期望值视角剖析攻守平衡，帮助建立现代数据流麻将观。',
      },
    ],
  },
  {
    id: 'adv-books',
    title: '战术书籍合集与中文资料导航',
    items: [
      {
        id: 'xpilot-books',
        title: 'Xpilot：立直麻将书籍与学习资料导航',
        source: '工具站',
        url: 'https://mj.fyisvia.cn/books/',
        desc: '按主题整理的立直麻将经典战术书目、译本索引与配套牌效训练入口。',
      },
      {
        id: 'blog-wangjiezhe',
        title: '如鱼饮水：《立直麻将的相关资料整理》',
        source: '专栏',
        url: 'https://wangjiezhe.com/posts/2020-08-02-Riichi-mahjong-resources/',
        desc: '长期维护的中文立直麻将书单、理论导读与线上平台学习路径汇总。',
      },
      {
        id: 'gh-b2d',
        title: 'Mahjong-B2D：日麻从入门到入土开源资料库',
        source: '开源社区',
        url: 'https://github.com/Jackey-Marine/Mahjong-B2D',
        desc: '社区整理的立直麻将入门至进阶学习路线与经典公开讲义索引仓库。',
      },
      {
        id: 'gh-genma',
        title: 'ssdh233/genma：《现代麻将技术论》中文翻译项目',
        source: '开源社区',
        url: 'https://github.com/ssdh233/genma',
        desc: '针对现代立直麻将核心技术体系展开的开源中文翻译与整理仓库。',
      },
    ],
  },
  {
    id: 'adv-tools',
    title: '战绩统计与开源 AI 复盘生态',
    items: [
      {
        id: 'amae-4p',
        title: '雀魂牌谱屋（四麻金之间+公开战绩数据库）',
        source: '工具站',
        url: 'https://amae-koromo.sapk.ch/',
        desc: '查询雀魂四麻金/玉/王座玩家详细顺位、和铳率、立直副露与牌谱记录。',
      },
      {
        id: 'amae-3p',
        title: '雀魂牌谱屋·三麻版（三麻公开战绩数据库）',
        source: '工具站',
        url: 'https://ikeda.sapk.ch/',
        desc: '专为雀魂三人麻将金/玉/王座对局提供的公开统计与趋势查询站。',
      },
      {
        id: 'gh-mortal',
        title: 'Equim-chan/Mortal：开源立直麻将强化学习 AI',
        source: '开源社区',
        url: 'https://github.com/Equim-chan/Mortal',
        desc: '本站四南复盘采用的底层深度强化学习引擎源码与架构文档。',
      },
      {
        id: 'gh-mjai-reviewer',
        title: 'Equim-chan/mjai-reviewer：开源牌谱 AI 复盘框架',
        source: '开源社区',
        url: 'https://github.com/Equim-chan/mjai-reviewer',
        desc: '连接天凤/雀魂牌谱与 Mortal 等 MJAI 引擎的标准命令行复盘工具。',
      },
      {
        id: 'gh-mikiri',
        title: 'nanomena/mikiri：四麻与三麻高性能推理引擎',
        source: '开源社区',
        url: 'https://github.com/nanomena/mikiri',
        desc: '本站四东与三麻复盘采用的 C++ 引擎，支持胜率估值与逐张放铳危度分析。',
      },
      {
        id: 'gh-mahjong-utils',
        title: 'ssttkkl/mahjong-utils-app：跨平台牌理与算点工具',
        source: '开源社区',
        url: 'https://github.com/ssttkkl/mahjong-utils-app',
        desc: '开源立直麻将牌效进张、向听计算与和牌符番算点跨平台应用仓库。',
      },
      {
        id: 'gh-mahjong-helper',
        title: 'EndlessCheng/mahjong-helper：日麻牌效与防守研究库',
        source: '开源社区',
        url: 'https://github.com/EndlessCheng/mahjong-helper',
        desc: '包含丰富的向听牌理、进张改良与安牌危险度算法实现的开源参考项目。',
      },
    ],
  },
];

export const GLOSSARY = [
  { term: '立直', alias: 'Riichi', category: '规则', desc: '门清听牌时横置一牌并投入1000点供托的宣言，禁止换牌但获得一发与里宝资格。' },
  { term: '向听数', alias: 'Shanten', category: '牌效', desc: '距离听牌还差的有效进张步数；0向听即为听牌，1向听表示再进1张有效牌即可听牌。' },
  { term: '进张 / 枚数', alias: 'Ukeire', category: '牌效', desc: '能让向听数减少（或听牌时能和牌）的牌种与当前牌山可见余枚总数。' },
  { term: '搭子', alias: 'Taatsu', category: '牌效', desc: '只差1张就能组成面子的两张牌组合，包括两面、嵌张、边张与对子。' },
  { term: '好形 / 愚形', alias: 'Shape', category: '牌效', desc: '两面听牌（理论最多8枚）通常称好形；嵌张、边张、单骑（最多4枚）常称愚形。' },
  { term: '两面听', alias: 'Ryanmen', category: '听牌', desc: '如 45m 听 3m/6m，是速度与立直期待值最高的基础好形。' },
  { term: '嵌张 / 边张', alias: 'Kanchan / Penchan', category: '听牌', desc: '嵌张如 46m 听 5m，边张如 12m 听 3m；荣和时各 +2符，但进张较窄。' },
  { term: '双碰 / 单骑', alias: 'Shanpon / Tanki', category: '听牌', desc: '双碰是两组对子各等1张成刻；单骑是四面子齐备后靠1张孤牌找雀头。' },
  { term: '复合形', alias: 'Complex Shape', category: '牌效', desc: '由 3–4 张以上连续或重叠牌组成的强搭子（如中膨 4556、亚两面 3445、连形 3456）。' },
  { term: '赤宝牌', alias: 'Aka Dora', category: '规则', desc: '四麻默认 5mr/5pr/5sr 各 1 张（三麻无 5mr），打进手牌即自动 +1番，但不算役。' },
  { term: '宝牌指示牌', alias: 'Dora Indicator', category: '规则', desc: '王牌区翻开的牌，其「下一张」才是真宝牌；注意三麻 1m 指示牌对应的宝牌是 9m。' },
  { term: '里宝牌', alias: 'Ura Dora', category: '规则', desc: '只有立直和牌后才翻开的宝牌指示牌下方暗牌，命中同样每张 +1番。' },
  { term: '门清', alias: 'Menzen', category: '规则', desc: '没有吃、碰、大明杠的状态（允许暗杠），是立直、平和、一杯口等役的前提。' },
  { term: '副露 / 食下', alias: 'Fuuro / Kuisagari', category: '规则', desc: '吃/碰/明杠称副露；混一色、三色、一气、全带、清一色副露后减少 1番称食下。' },
  { term: '役牌 / 客风', alias: 'Yakuhai / Otakaze', category: '规则', desc: '三元牌、场风、自风刻子有役；既非场风也非自风的风牌称客风，刻子无役。' },
  { term: '振听', alias: 'Furiten', category: '规则', desc: '因舍牌或跳过导致禁止荣和的状态，仍可自摸，在牌局结束时也算形式听牌。' },
  { term: '现物', alias: 'Genbutsu', category: '攻守', desc: '立直家自己打过或立直宣言后经过且未放铳的牌，对该立直家 100% 安全。' },
  { term: '筋（Suji）', alias: 'Suji', category: '攻守', desc: '依据两面振听规律：立直家打过 4 之后，1/7 两面放铳风险大幅降低（注意双碰/嵌张仍可铳）。' },
  { term: '壁 / No Chance', alias: 'Kabe', category: '攻守', desc: '场上已现 4 张同牌（如 4 张 2m）时，依赖它组成的两面顺子听牌被物理封死。' },
  { term: '兜牌（回绕）', alias: 'Mawashi-uchi', category: '攻守', desc: '面对攻击先打出安全牌，同时保留进张向听，寻找反击或听牌机会。' },
  { term: '弃和', alias: 'Betaori', category: '攻守', desc: '判断进攻回报远低于放铳损失时，彻底放弃和牌、优先打现物与高安牌稳守。' },
  { term: '对攻 / 日', alias: 'Oshi / Push', category: '攻守', desc: '在好形高打点听牌或关键顺位局面下，承受放铳风险继续摸切/追立进攻。' },
  { term: '本场与供托', alias: 'Honba / Kyotaku', category: '规则', desc: '每 1 本场为和牌者加 300 点（自摸每家 100）；场上立直棒每根供托 1000 点。' },
  { term: '形式听牌', alias: 'Keiten', category: '规则', desc: '荒牌流局时只要处于听牌形（即便无役或振听），即可参与收取不听罚符（合计 3000 点）。' },
  { term: '流局满贯', alias: 'Nagashi Mangan', category: '规则', desc: '荒牌流局时自己牌河全为幺九/字牌且未被人鸣走，直接按满贯自摸结算。' },
  { term: '拔北', alias: 'Kita / Nukidora', category: '三麻', desc: '三人麻将专属动作：将手牌北风公开拔出计 1 张宝牌并从岭上补 1 张牌，可被荣和（抢北）。' },
  { term: '自摸损', alias: 'Tsumozon', category: '三麻', desc: '三麻自摸只有 2 家付点，相比四麻少收 1 家闲家分摊，导致三麻自摸总收入低于荣和。' },
  { term: 'オーラス', alias: 'All Last', category: '战术', desc: '半庄南 4 局或东风战东 4 局的最终局，所有打法都需围绕顺位逆转与保位条件展开。' },
];
