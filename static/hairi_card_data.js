// Local calendar days, including near midnight outside UTC.
export function day(time = Date.now()) {
  const d = new Date(time);
  if (!Number.isFinite(d.getTime())) return '';
  return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2, '0')).join('.');
}

function seed(value) {
  let h = 2166136261;
  for (const ch of value) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}

export const themes = { UR:'blue', SR:'lime', R:'lime', N:'pop' };
const fortunes = [
  ['早巡立直','追着宝牌跑','平和','手牌很平和，希望你也能做到。'],
  ['留好安全牌','意气用事','断幺九','该断的除了幺九，还有执念。'],
  ['耐心摸牌','迷信单骑','七对子','对子可以凑，缘分请随缘。'],
  ['看清牌河','盲目加杠','一气通贯','今天最连贯的，可能是你的叹气。'],
  ['整理手牌','强求染手','混一色','花色可以统一，意见就算了。'],
  ['适时收手','见碰就碰','役牌','有些机会，按过也是一种参与。'],
];
const tiles = ['中','發','東','南','西','北','一筒','二筒','三筒','五筒','六筒','九筒','三萬','五萬','八萬'];

export function fortune(nick = '', date = day()) {
  const key = date + '/' + nick.trim();
  const pick = (salt, n) => seed(salt + key) % n;
  const roll = pick('rare', 100);
  const grade = roll < 6 ? 'UR' : roll < 32 ? 'SR' : roll < 90 ? 'R' : 'N';
  const tile = tiles[pick('tile', tiles.length)];
  const [yes,no,yaku,quote] = fortunes[pick('slip', fortunes.length)];
  return { fortune:true, nick, date, grade, tile, theme:themes[grade], source:'今日雀运卡',
    sideNote:grade === 'N' ? '记得深呼吸' : '今日宜开心',
    title:{ UR:'星运全开', SR:'好运上桌', R:'平常心上桌', N:'大凶，稳住！' }[grade],
    tags:['趣味抽签', grade === 'N' ? '非酋认证' : '今日限定'],
    fields:[['幸运牌',tile],['推荐役',yaku],['今日宜',yes],['今日忌',no]], quote };
}

const validRank = n => Number.isInteger(n) && n >= 1 && n <= 4;
export const copyLimits = { title:10, quote:28, sideNote:7 };

// Only these three strings may override the generated card.
export function withCopy(card, edits = {}) {
  const result = { ...card };
  for (const key of Object.keys(copyLimits)) {
    const value = edits[key]?.trim();
    if (value) result[key] = Array.from(value).slice(0, copyLimits[key]).join('');
  }
  return result;
}

const pct = n => Number.isFinite(n) ? (100*n).toFixed(1)+'%' : null;
function fields(rows) {
  return rows.filter(([,v]) => typeof v === 'string' ? v.length : Number.isFinite(v)).slice(0,4);
}
function result(rank, score) {
  const grade = validRank(rank) ? ['S','A','B','D'][rank-1] : '';
  const loss = (validRank(rank) && rank >= 3) || (Number.isFinite(score) && score < 0);
  return {
    rank:validRank(rank) ? rank : null,
    sideNote:loss ? '记得深呼吸' : '今日宜开心',
    grade, theme:loss ? 'pop' : 'blue', tile:({S:'中',A:'發',B:'三筒',D:'一筒'})[grade] || '東',
    title:({ S:'一位到手', A:'二位收工', B:'三位，挺住！', D:'四位，着陆！' })[grade] || '战绩速写',
    quote:({ S:'先截图。下一局的事，下一局再说。', A:'离第一只差一位，数学上很近。',
      B:'领奖台有三个位置，幸好。', D:'从另一个方向数，确实是第一。' })[grade] || '数据已经整理好，心情还在整理。',
    tags:[grade ? '顺位评级' : '战绩摘要',loss ? '下局再战' : '今日存档'],
  };
}

export function reviewCard(row) {
  const s = row.summary;
  return { ...result(s.rank,s.score), nick:'', source:'牌局战报 · 复盘日', date:row.timestamp ? day(row.timestamp) : '',
    fields:fields([['最终点数',s.score],['一致率',pct(s.match_rate)],['恶手数',s.mistake_count],
      ['恶手率',pct(s.mistake_rate)],['决策数',s.total_reviewed]]) };
}

export function profileCard(p, scope) {
  const match = p.recent_matches?.filter(m => validRank(m?.rank))
    .sort((a,b) => (b.end_time || 0)-(a.end_time || 0))[0];
  const base = { nick:p.nickname || '', tags:['战绩快照','未导入复盘'] };
  const ranks = p.recent_ranks?.filter(validRank).slice(0,5);
  if (match) return { ...result(match.rank,match.score), ...base, source:'近期公开对局',
    date:match.end_time ? day(match.end_time*1000) : '',
    fields:fields([['最终点数',match.score],['场次',match.mode_label],['近期顺位',ranks?.join('·')],['当前段位',p.level?.label]]) };
  const s = scope.stats || {};
  return { ...result(), ...base, source:scope.label+' · 快照', date:p.fetched_at ? day(p.fetched_at) : '',
    fields:fields([['近期顺位',ranks?.join('·')],['场数',s.count],['均顺',Number.isFinite(s.avg_rank) ? s.avg_rank.toFixed(2) : null],
      ['和牌率',pct(s.win_rate)],['放铳率',pct(s.deal_in_rate)],['段位',p.level?.label]]) };
}

export function example() {
  return { ...reviewCard({timestamp:Date.now(),summary:{rank:4,score:4800,match_rate:0.72,mistake_count:6}}),
    source:'趣味剧本 · 虚构示例', tags:['虚构示例','下局再战'] };
}
