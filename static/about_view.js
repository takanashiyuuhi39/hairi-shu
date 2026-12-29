import { icon } from './icons.js';

const credits = [
  ['项目基础', '牌理集基于 hidacow/mjai-reviewer-ui 开发，采用 Apache License 2.0。'],
  ['复盘引擎', '四麻半庄采用 Equim-chan/Mortal 与 mjai-reviewer（AGPL-3.0-or-later）。四麻东风与三麻采用 Mikiri（nanomena/mikiri，MIT），推理权重遵循 Miai Model License 1.0。'],
  ['转换与可视化', 'Equim-chan/tensoul、killerducky/killer_mortal_gui 及参考项目 shinkuan/Akagi 的许可信息见各上游仓库。'],
  ['战绩与牌谱', '雀魂官方公开只读统计接口提供好友 ID 汇总统计。雀魂牌谱屋（amae-koromo，SAPikachu）提供公开金、玉、王座牌谱与玉之间均值参考。'],
  ['麻将牌面', 'FluffyStuff/riichi-mahjong-tiles（CC BY 4.0）。本地 static/tiles/LICENSE 随附原始 MIT 声明。'],
  ['前端与二维码', 'marked（MIT）、DOMPurify（Apache-2.0 / MPL-2.0）、i18next（MIT）、qrcode-generator 2.0.4 (MIT)，© 2009 Kazuhiko Arase。'],
  ['界面字体', '得意黑 Smiley Sans 2.0.1（atelierAnchor）、Zen Maru Gothic（Zen Maru Gothic Project Authors）、资源圆体 Resource Han Rounded CN 0.990（Cyano Hao、Adobe）。均采用 SIL OFL 1.1，本地子集分别更名为 HairiDisplay、HairiMaru、HairiRound。'],
  ['原创题库', '内置 100 道原创何切题，heqie_bank.js 采用 MIT 许可。'],
];

export function initAbout(root, back) {
  root.innerHTML = `
    <button type="button" class="text sub-back">返回</button>
    <section class="card about-brand">
      <h2>关于 · 牌理集</h2>
      <strong>HAIRI SHU　/　UI 2.1　·　PWA v31</strong>
      <p>从每日牌效练习到逐巡复盘，陪你打磨每一手立直麻将。</p>
      <div><a href="https://github.com/takanashiyuuhi39/hairi-shu" target="_blank" rel="noopener noreferrer">GitHub 源码 ↗</a>
      <a href="https://github.com/takanashiyuuhi39/hairi-shu/issues" target="_blank" rel="noopener noreferrer">问题反馈 ↗</a></div>
    </section>
    <section class="card">
      <h2>隐私与数据说明</h2>
      <p>仅供学习和赛后复盘，绝不介入实时对局。绑定好友 ID 无需提供雀魂账号密码，本站也不托管这些密码。</p>
      <p>卡片头像和自定义文案只在本机处理。云端复盘、战绩查询和拍照识别会将对应牌谱、查询信息或照片发送给服务端处理。</p>
      <p>AI 教练基于引擎指标辅助解释，不凭空推断对手手牌。Gemini 等通用模型的说明不代表神经网络的内部归因，可能出错，请对照牌谱判断。</p>
    </section>
    <section class="card about-credits">
      <h2>数据来源与开源致谢</h2>
      <a href="https://github.com/takanashiyuuhi39/hairi-shu/blob/main/NOTICE" target="_blank" rel="noopener noreferrer">查看完整 NOTICE ↗</a>
      <p>本站与雀魂（Mahjong Soul）官方无隶属关系，相关商标归原权利人所有。</p>
    </section>`;
  const button = root.querySelector('button');
  button.prepend(icon('arrowLeft'));
  button.onclick = back;
  root.querySelector('.about-brand').prepend(icon('crest','about-logo'));
  const link = root.querySelector('.about-credits a');
  for (const [title, description] of credits) {
    const entry = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = title;
    const text = document.createElement('p');
    text.textContent = description;
    entry.append(summary, text);
    link.before(entry);
  }
}
