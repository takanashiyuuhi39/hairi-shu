import test from 'node:test';
import assert from 'node:assert/strict';
import { day, fortune, reviewCard, profileCard, example, withCopy } from '../static/hairi_card_data.js';
import { draw } from '../static/hairi_card_render.js';

const edits = { title:'我先收工', quote:'明天再战。', sideNote:'先喝杯茶' };

test('custom copy cannot override rank, date, source or stats', () => {
  const base = example();
  const card = withCopy(base,{...edits,rank:1,grade:'S',fields:[],date:'x',source:'x'});
  assert.deepEqual(card,{...base,...edits});
  assert.equal(card.rank,4);
  assert.match(card.source,/虚构/);
});

test('empty overrides restore generated text including the current side note', () => {
  for (const base of [example(),fortune('小雀')]) {
    const changed = withCopy(base,edits);
    assert.notEqual(changed.title,base.title);
    assert.deepEqual(withCopy(base,{title:' ',quote:'',sideNote:''}),base);
    assert.equal(withCopy(base,{quote:'签文'}).title,base.title);
  }
});

// Record the text that reaches Canvas, using one em per character.
function recordText(card,theme) {
  const calls = [];
  const ctx = new Proxy({
    measureText(s) {
      return {width:Array.from(s).length * parseInt(this.font.split(' ')[1],10)};
    },
    fillText(s,x,y) { calls.push({s,x,y,width:this.measureText(s).width}); },
  },{get:(obj,key)=>obj[key] ?? (()=>{})});
  draw({getContext:()=>ctx},card,theme,{},null,false);
  return calls;
}

test('switching render themes preserves custom copy and explicit placement', () => {
  const card = withCopy(example(),edits);
  for (const theme of ['blue','lime','pop']) {
    const strings = recordText(card,theme).map(t=>t.s);
    for (const value of [edits.title,edits.quote,...edits.sideNote,'RANK / 第4位']) {
      assert.ok(strings.includes(value));
    }
  }
});

test('long copy is bounded and drawn inside the headline, quote and side regions', () => {
  const card = withCopy(example(),{title:'牌'.repeat(100),quote:'签'.repeat(100),sideNote:'雀'.repeat(100)});
  assert.deepEqual([card.title.length,card.quote.length,card.sideNote.length],[10,28,7]);
  for (const theme of ['blue','pop']) {
    const calls = recordText(card,theme);
    assert.ok(calls.find(t=>t.s===card.title).width <= 912);
    assert.ok(calls.find(t=>t.s===card.quote).width <= 825);
    const side = calls.filter(t=>t.s==='雀');
    assert.equal(side.length,7);
    assert.ok(side.every(t=>t.y>=390 && t.y<=680 && t.width<=36));
  }
});

test('local day and nickname give reproducible draws with all four rarities', () => {
  const date = day(new Date(2026,0,2,0,1));
  assert.equal(date,'2026.01.02');
  const seen = {};
  for (let i=0;i<300;i++) {
    const card=fortune('玩家'+i,date);
    assert.deepEqual(card,fortune('玩家'+i,date));
    seen[card.grade]=card.theme;
  }
  assert.deepEqual(seen,{UR:'blue',SR:'lime',R:'lime',N:'pop'});
});

test('rank fallback, zero metrics, no fabricated net score', () => {
  for (const rank of [1,2,3,4]) {
    const card=reviewCard({summary:{rank,score:0,match_rate:0,mistake_count:0}});
    assert.equal(card.theme,rank>2?'pop':'blue');
    assert.deepEqual(card.fields,[['最终点数',0],['一致率','0.0%'],['恶手数',0]]);
  }
  assert.match(example().source,/虚构/);
});

test('profile uses newest public game, no private ID or aggregate rates', () => {
  const card=profileCard({nickname:'甲',friend_id:'12345678',recent_matches:[
    {rank:1,end_time:100},{rank:4,score:-2300,end_time:200}
  ]},{stats:{count:120}});
  assert.equal(card.nick,'甲');
  assert.equal(card.grade,'D');
  assert.deepEqual(card.fields,[['最终点数',-2300]]);
  assert.ok(!JSON.stringify(card).includes('12345678'));
});

test('summary alone has no invented rank or grade', () => {
  const card=profileCard({recent_ranks:[1,2,1]},{label:'四南',stats:{count:9,avg_rank:2.1,win_rate:0}});
  assert.equal(card.grade,'');
  assert.deepEqual(card.fields,[['近期顺位','1·2·1'],['场数',9],['均顺','2.10'],['和牌率','0.0%']]);
});
