const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {serve, converter} = require('../deploy/server.cjs');

function mock(actions, timeout = 500) {
  const children = [];
  const convert = converter(() => {
    const child = new EventEmitter();
    const action = actions.shift();
    children.push(child);
    child.kill = () => { child.killed = true; };
    child.send = ({key, id}) => setImmediate(() => {
      if (action === 'drop') child.emit('exit', 75);
      else child.emit('message', {key, data:{id}, error:action});
    });
    if (action === 'denied') setImmediate(() => child.emit('exit', 77));
    else if (action !== 'hang') setImmediate(() => child.emit('message', {ready:true}));
    return child;
  }, timeout);
  return {children, convert};
}

test('readiness has no login; overlapping requests share one login and then close', async t => {
  const {children, convert} = mock([]);
  const server = serve(convert, 0);
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(url+'/ready')).status, 200);
  assert.equal(children.length, 0);
  assert.deepEqual(await Promise.all([convert('a'), convert('b')]), [{id:'a'},{id:'b'}]);
  assert.equal(children.length, 1);
  assert(children[0].killed);
  assert.equal((await fetch(url + '/convert?id=' + 'x'.repeat(45))).status, 200);
  assert.equal(children.length, 2);
});

test('lost socket and timeout retry once; no reconnect loop', async () => {
  for (const first of ['drop','hang']) {
    const {children, convert} = mock([first], 50);
    assert.deepEqual(await convert('a'), {id:'a'});
    assert.equal(children.length, 2);
    assert(children.every(child => child.killed));
  }
  const {children, convert} = mock(['drop','drop']);
  await assert.rejects(convert('a'), /DISCONNECTED/);
  assert.equal(children.length, 2);
});

test('bad credentials, missing log and cancelled requests are not retried', async () => {
  for (const action of ['denied','NOT_FOUND','hang']) {
    const {children, convert} = mock([action]);
    const signal = new AbortController();
    const request = convert('a', signal.signal);
    if (action === 'hang') signal.abort();
    await assert.rejects(request, /LOGIN_FAILED|NOT_FOUND|ABORTED/);
    assert.equal(children.length, 1);
    assert(children[0].killed);
  }
});

const {gateway, authenticate, redact} = require('../deploy/server.cjs');

test('CN routes follow published ports, rotate and reject untrusted origins', () => {
  const cfg = {base:'https://game.maj-soul.com/1'};
  const routes = [{url:'https://route-2.maj-soul.com'}, {url:'https://route-3.maj-soul.com:8443'}];
  assert.equal(gateway(cfg, {routes}, 0), 'wss://route-2.maj-soul.com:443/gateway');
  assert.equal(gateway(cfg, {routes}, 1), 'wss://route-3.maj-soul.com:8443/gateway');
  assert.equal(gateway(cfg, {routes:[]}, 1), 'wss://route-3.maj-soul.com:8443/gateway');
  assert.throws(() => gateway({...cfg, gateway:'wss://route-2.maj-soul.com.invalid'}, {routes}, 0));
});

test('auth is explicit, with identical type for check and login', async () => {
  const calls = [];
  const client = {_condvar:new EventEmitter(), _mjsoul:{
    hash: () => 'fake-password-hash',
    sendAsync:async (name, req) => {calls.push([name,req]); return {has_account:true};}
  }};
  const config = {login:{type:10, access_token:'unused'}};
  await authenticate(client, config, {ACCESS_TOKEN:'mock'});
  await authenticate(client, config, {ACCESS_TOKEN:'another', MJS_LOGIN_TYPE:'0', MJS_OAUTH_CHECK:'1'});
  await authenticate(client, config, {MJS_BASE:'https://game.maj-soul.com/1', MJS_ACCOUNT:'test', MJS_PASSWORD:'test'});
  assert.deepEqual(calls.map(([name,req]) => [name,req.type]),
    [['oauth2Login',10],['oauth2Check',0],['oauth2Login',0],['login',undefined]]);
  assert.equal(calls[3][1].access_token, undefined);
  assert.equal(calls[3][1].password, 'fake-password-hash');
});

test('RPC diagnostics retain error codes but hide credentials and UUIDs', () => {
  const msg = redact({code:123, message:'failed: fake-token abc@example.com',
      str_params:['12345678-1234-1234-1234-123456789abc'], token:'raw', password:'pass-value'},
      ['fake-token']);
  assert.equal(JSON.parse(msg).code,123);
  assert.doesNotMatch(msg,/fake-token|abc@|12345678|raw|pass-value/);
});

const {routeHandshake, configureProtocol} = require('../deploy/server.cjs');

test('WebGL route handshake precedes Lobby and updates login and replay version', async () => {
  const fields = {};
  configureProtocol({liqi:{nested:{lq:{nested:{ReqRequestConnection:{fields}}}}}});
  assert.deepEqual(fields.platform, {type:'string',id:6});
  const calls = [];
  const api = {service:'.lq.Lobby.', async sendAsync(method, request) {
    calls.push([this.service + method,request]);
    return {result:1, has_account:true};
  }};
  const client = {_mjsoul:api, _condvar:new EventEmitter(), _serverVersion:'0.11.252.w'};
  await routeHandshake(api, 'route-2');
  await authenticate(client, {webgl:{package:'4.0.52',resource:'0.16.306'},
    login:{device:{platform:'pc'},reconnect:false}}, {ACCESS_TOKEN:'test',MJS_OAUTH_CHECK:'1'});
  assert.deepEqual(calls.map(c=>c[0]), ['.lq.Route.requestConnection','.lq.Route.heartbeat',
    '.lq.Lobby.oauth2Check','.lq.Lobby.oauth2Login']);
  assert.equal(calls[0][1].platform,'Web');
  assert.equal(calls[0][1].route_id,'route-2');
  assert.deepEqual(calls[2][1], {type:10, access_token:'test'});
  assert.equal(calls[3][1].client_version_string,'WebGL_2022-0.16.306');
  assert.deepEqual(calls[3][1].client_version,{package:'4.0.52',resource:'0.16.306'});
  assert.equal(client._clientVersionString,calls[3][1].client_version_string);
});

test('a refused route stops before login and restores the Lobby service', async () => {
  const api = {service:'.lq.Lobby.', async sendAsync(){return {result:0};}};
  await assert.rejects(routeHandshake(api, 'route-3'), /did not accept/);
  assert.equal(api.service, '.lq.Lobby.');
});

test('credential modes are mutually exclusive and passwords are CN only', () => {
  const {loginMode} = require('../deploy/server.cjs');
  const pair = {MJS_ACCOUNT:'user', MJS_PASSWORD:'secret', MJS_BASE:'https://game.maj-soul.com/1'};
  assert.equal(loginMode(pair), 'password');
  assert.equal(loginMode({ACCESS_TOKEN:'test'}), 'token');
  for (const invalid of [{}, {...pair, ACCESS_TOKEN:'test'}, {...pair, MJS_PASSWORD:''},
                         {...pair, MJS_BASE:'https://example.com'}]) {
    assert.throws(() => loginMode(invalid));
  }
});

test('patched upstream converter keeps unknown rooms, missing metadata and friendly logs',
     {skip: !process.env.TENSOUL_TEST_DIR}, () => {
  const {toTenhou} = require(require('node:path').resolve(process.env.TENSOUL_TEST_DIR, 'convert.js'));
  class RecordNewRound {}
  class RecordNoTile {}
  const round = Object.assign(new RecordNewRound(), {
    scores:[25000,25000,25000,25000], chang:0, ju:0, ben:0, liqibang:0, dora:'1m',
    tiles0:['2m'], tiles1:[], tiles2:[], tiles3:[]
  });
  const result = {players:[0,1,2,3].map(seat => ({seat,part_point_1:25000,total_point:0}))};
  const convert = config => toTenhou({head:{config, result, accounts:[{seat:0, nickname:'A'}]},
                                      data:[round, new RecordNoTile()]});
  for (const [meta, pattern] of [
    [{mode_id:2}, /銅の間南/], [{mode_id:502}, /^天外有天 南喰赤$/],
    [{mode_id:99999}, /Mode 99999 南/],
    [{mode_id:99999, room_id:123}, /友人戦南/], [{contest_uid:9}, /大会戦南/],
    [undefined, /Unknown 南/]
  ]) {
    const data = convert({meta,mode:{mode:2}});
    assert.match(data.rule.disp, pattern);
    assert.equal(data.log.length,1);
    assert.equal(data.sc[0],25000);
  }
  assert.match(convert(null).rule.disp, /Unknown/);
  assert.deepEqual(convert({meta:{mode_id:502},mode:{mode:2}})._mjai_rules.special, []);
  assert.ok(convert({meta:{mode_id:13},mode:{mode:2}})._mjai_rules.special.includes('open_guyi'));
  const variant = convert({meta:{mode_id:99999},mode:{mode:2,detail_rule:{
    guyi_mode:1, dora_count:4, init_point:30000, amusement_switches:[]}}});
  assert.deepEqual(variant._mjai_rules, {mode:2,special:['guyi_mode'],dora_count:4,init_point:30000});
  assert.match(convert({meta:{room_id:1}, mode:{mode:1}}).rule.disp, /友人戦東/);
});

test('prepare.cjs patches upstream convert.js@f840fae cleanly for friendly rooms', t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {execFileSync} = require('node:child_process');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tensoul-prepare-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));

  fs.writeFileSync(path.join(tmp, 'client.js'), [
    'require("superagent-proxy");',
    'class Client {',
    '  constructor() {',
    '    this._mjsoul.open(() => this.login());',
    '    this._mjsoul.on("NotifyAccountLogout", () => this.login());',
    '  }',
    '  init(scfg, log) {',
    '    for (let acc of log.head.accounts) {}',
    '    const root = pb.Root.fromJSON(scfg.liqi);',
    '    const o = { origin: this._config.mjsoul.base, };',
    '    let gateway = this._config.mjsoul.gateway;',
    '    return {root, o, gateway};',
    '  }',
    '  async login() {',
    '    return null;',
    '  }',
    '  async tenhouLogFromMjsoulID() {',
    '    return null;',
    '  }',
    '}',
  ].join('\n'));

  fs.writeFileSync(path.join(tmp, 'server_config.js'), [
    'function load(getServiceDiscoveryServers, liqiVersion) {',
    '  const x = req.proxy(process.env.https_proxy);',
    '  return { urls: getServiceDiscoveryServers.body.ip[0].region_urls.map(u => u), liqiVersion, };',
    '}',
  ].join('\n'));

  fs.writeFileSync(path.join(tmp, 'config.example.js'), [
    'console.error("example");',
    'if (!config.login.access_token) {}',
  ].join('\n'));

  // Exact upstream Equim-chan/tensoul@f840fae parse() metadata & red-dora block.
  fs.writeFileSync(path.join(tmp, 'convert.js'), [
    'const JPNAME = 0;',
    'const NAMEPREF = 0;',
    'const RUNES = {',
    '  tonpuu: ["東喰", " East", " East"],',
    '  hanchan: ["南喰", " South", " South"],',
    '  friendly: ["友人戦", "Friendly", "Friendly"],',
    '  tournament: ["大会戦", "Tounament", "Tournament"],',
    '  sanma: ["三", "3-Player ", "3-Player "],',
    '  red: ["赤", " Red", " Red Fives"],',
    '  nored: ["", " Aka Nashi", " No Red Fives"],',
    '};',
    'const cfg = { desktop: { matchmode: { map_: {} } }, level_definition: { level_definition: { map_: {} } } };',
    'let TSUMOLOSSOFF = false;',
    'function parse(record) {',
    '  let res = {};',
    '  let ruledisp = "";',
    '  let lobby = "";',
    '  let nplayers = record.head.result.players.length;',
    '  let nakas = nplayers - 1;',
    '  res["log"] = record.data;',
    '  res["ratingc"] = "PF" + nplayers;',
    '  if (3 == nplayers && JPNAME == NAMEPREF)',
    '    ruledisp += RUNES.sanma[JPNAME];',
    '    if (record.head.config.meta.mode_id) //ranked or casual',
    '      ruledisp += cfg.desktop.matchmode.map_[record.head.config.meta.mode_id].room_name_jp;',
    '    else if (record.head.config.meta.room_id) {',
    '      lobby = ": " + record.head.config.meta.room_id;',
    '      ruledisp += RUNES.friendly[NAMEPREF];',
    '      nakas = record.head.config.mode.detail_rule.dora_count;',
    '      TSUMOLOSSOFF = (3 == nplayers) ? ! record.head.config.mode.detail_rule.have_zimosun : false;',
    '    } else if (record.head.config.meta.contest_uid) {',
    '      lobby = ": " + record.head.config.meta.contest_uid;',
    '      ruledisp += RUNES.tournament[NAMEPREF];',
    '      nakas = record.head.config.mode.detail_rule.dora_count;',
    '      TSUMOLOSSOFF = (3 == nplayers) ? ! record.head.config.mode.detail_rule.have_zimosun : false;',
    '    }',
    '    if (1 == record.head.config.mode.mode || 11 == record.head.config.mode.mode) {',
    '      ruledisp += RUNES.tonpuu[NAMEPREF];',
    '    } else if (2 == record.head.config.mode.mode || 12 == record.head.config.mode.mode) {',
    '      ruledisp += RUNES.hanchan[NAMEPREF];',
    '    }',
    '    if (! record.head.config.meta.mode_id && ! record.head.config.mode.detail_rule.dora_count) {',
    '      if (JPNAME != NAMEPREF) ruledisp += RUNES.nored[NAMEPREF];',
    '      res["rule"] = {"disp" : ruledisp, "aka53" : 0, "aka52" : 0, "aka51": 0};',
    '    } else {',
    '      if (JPNAME == NAMEPREF) ruledisp += RUNES.red[JPNAME];',
    '      res["rule"] = {"disp" : ruledisp, "aka53" : 1, "aka52" : (4 == nakas ? 2 : 1), "aka51": (4 == nplayers ? 1 : 0)};',
    '    }',
    '  res["dan"] = new Array(4).fill("");',
    '  record.head.accounts.forEach(e => res["dan"][e.seat] = cfg.level_definition.level_definition.map_[e.level.id].full_name_jp);',
    '  record.head.accounts.forEach(e => res["dan"][e.seat] = cfg.level_definition.level_definition.map_[e.level.id].full_name_en);',
    '  res["rate"] = new Array(4).fill(0);',
    '  record.head.accounts.forEach(e => res["rate"][e.seat] = e.level.score || 0);',
    '  return res;',
    '}',
    'module.exports = { toTenhou: parse };',
  ].join('\n'));

  const prepareScript = path.resolve(__dirname, '../deploy/prepare.cjs');
  execFileSync(process.execPath, [prepareScript], {cwd: tmp});
  const {toTenhou} = require(path.join(tmp, 'convert.js'));

  const makeRecord = (config, nplayers = 4, data = []) => ({
    head: {
      config,
      result: { players: Array.from({length: nplayers}, (_, seat) => ({seat})) },
      accounts: [{seat: 0, level: {id: 10101, score: 0}}],
    },
    data,
  });

  // 1. Default omitted dora_count (empty detail_rule) -> keeps standard red fives.
  const omitted = toTenhou(makeRecord({meta: {room_id: 12345}, mode: {mode: 1, detail_rule: {}}}));
  assert.equal(omitted.rule.disp, '友人戦東喰赤');
  assert.deepEqual([omitted.rule.aka51, omitted.rule.aka52, omitted.rule.aka53], [1, 1, 1]);
  assert.deepEqual(omitted._mjai_rules.special, []);

  // 2. Omitted dora_count with other detail_rule fields but red tile present in log -> keeps red fives.
  const redLog = [[0, 0, 0, 0, [51], [11], [21]]];
  const inferredRed = toTenhou(makeRecord({meta: {room_id: 12345}, mode: {mode: 1, detail_rule: {init_point: 25000}}}, 4, redLog));
  assert.equal(inferredRed.rule.disp, '友人戦東喰赤');
  assert.deepEqual([inferredRed.rule.aka51, inferredRed.rule.aka52, inferredRed.rule.aka53], [1, 1, 1]);

  // 3. Explicit dora_count: 0 -> no-red branch.
  const noRed = toTenhou(makeRecord({meta: {room_id: 12345}, mode: {mode: 1, detail_rule: {dora_count: 0}}}));
  assert.equal(noRed.rule.disp, '友人戦東喰');
  assert.deepEqual([noRed.rule.aka51, noRed.rule.aka52, noRed.rule.aka53], [0, 0, 0]);

  // 4. Explicit dora_count: 3 with benign unknown *_mode field -> not falsely flagged as special.
  const explicitRed = toTenhou(makeRecord({
    meta: {room_id: 12345},
    mode: {mode: 1, detail_rule: {dora_count: 3, init_point: 25000, foo_mode: 1}},
  }));
  assert.equal(explicitRed.rule.disp, '友人戦東喰赤');
  assert.deepEqual([explicitRed.rule.aka51, explicitRed.rule.aka52, explicitRed.rule.aka53], [1, 1, 1]);
  assert.equal(explicitRed._mjai_rules.dora_count, 3);
  assert.deepEqual(explicitRed._mjai_rules.special, []);

  // 5. Friendly 3p South (mode 12, dora_count 2, init_point 35000) -> accepted shape.
  const sanma = toTenhou(makeRecord({
    meta: {room_id: 67890},
    mode: {mode: 12, detail_rule: {dora_count: 2, init_point: 35000}},
  }, 3));
  assert.equal(sanma.rule.disp, '三友人戦南喰赤');
  assert.deepEqual([sanma.rule.aka51, sanma.rule.aka52, sanma.rule.aka53], [0, 1, 1]);
  assert.equal(sanma._mjai_rules.mode, 12);
  assert.deepEqual(sanma._mjai_rules.special, []);

  // 6. Real variant rules remain flagged in _mjai_rules.special.
  const variant = toTenhou(makeRecord({
    meta: {room_id: 11111},
    mode: {mode: 2, detail_rule: {guyi_mode: 1, dora3_mode: 1, xuezhandaodi: 1}},
  }));
  assert.deepEqual(variant._mjai_rules.special.sort(), ['dora3_mode', 'guyi_mode', 'xuezhandaodi']);
});

test('account-stats helpers decode, sanitize private fields, and enforce rate limit without breaking /convert', async t => {
  const { decodeFriendId, sanitizeAccountStats, createRateLimiter } = require('../deploy/server.cjs');

  // decodeFriendId is deterministic and reversible against the public bitmask.
  const rawAccountId = 45678901;
  const x = rawAccountId ^ 6139246;
  const low = x & 67108863;
  const enc = (((low & 524287) << 7) | (low >>> 19)) + (x & ~67108863) + 10000000;
  assert.equal(decodeFriendId(enc), rawAccountId);

  // sanitizeAccountStats drops email/phone/gold/diamond/signature/fan.
  const sanitized = sanitizeAccountStats(
    String(enc),
    rawAccountId,
    {
      account: {
        account_id: rawAccountId,
        nickname: 'PlayerOne',
        email: 'secret@example.com',
        phone: '13800000000',
        gold: 99999,
        diamond: 500,
        signature: 'private bio',
        birthday: 19900101,
        level: { id: 10302, score: 1200 },
        level3: { id: 20401, score: 1800 },
      },
    },
    {
      statistic_data: [{
        mahjong_category: 2,
        game_category: 2,
        statistic: {
          final_position_counts: [37, 29, 44],
          recent_round: { total_count: 100, rong_count: 19, zimo_count: 10, fangchong_count: 17 },
          recent_10_game_result: [{ rank: 1, final_point: 52000 }],
        },
      }],
      detail_data: {
        rank_statistic: {
          total_statistic: {
            all_level_statistic: { game_mode: [{ mode: 12, game_count_sum: 110 }], fan: [{ fan_id: 1, sum: 99 }] },
            level_data_list: [{ rank_level: 3, statistic: { game_mode: [{ mode: 12, game_count_sum: 110 }] } }],
          },
        },
        friend_room_statistic: { game_mode: [] },
      },
    }
  );
  const serialized = JSON.stringify(sanitized);
  assert.doesNotMatch(serialized, /secret@example\.com|13800000000|private bio|"gold"|"diamond"|"birthday"|"fan"/);
  assert.equal(sanitized.account_id, rawAccountId);
  assert.equal(sanitized.friend_id, String(enc));
  assert.equal(sanitized.detail_data.rank_statistic.total_statistic.level_data_list[0].rank_level, 3);

  // HTTP /account-stats routing: 400, 200, 404, 429, and /convert isolation.
  const limiter = createRateLimiter(2, 60000);
  const mockConvert = async id => ({ id });
  mockConvert.accountStats = async ({ friendId }) => {
    if (friendId === '99999999') throw new Error('NOT_FOUND');
    return sanitized;
  };
  const server = serve(mockConvert, 0, limiter);
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;

  assert.equal((await fetch(`${base}/account-stats?friend_id=abc`)).status, 400);
  assert.equal((await fetch(`${base}/account-stats`)).status, 400);
  assert.equal((await fetch(`${base}/account-stats?friend_id=${enc}`)).status, 200);
  assert.equal((await fetch(`${base}/account-stats?friend_id=99999999`)).status, 404);
  // 3rd call hits sliding-window rate limit -> 429 with Retry-After header & retry_after_sec
  const limitedRes = await fetch(`${base}/account-stats?friend_id=${enc}`);
  assert.equal(limitedRes.status, 429);
  const retryHeader = Number(limitedRes.headers.get('retry-after'));
  const limitedBody = await limitedRes.json();
  assert.ok(retryHeader >= 1 && retryHeader <= 60);
  assert.ok(limitedBody.retry_after_sec >= 1 && limitedBody.retry_after_sec <= 60);
  // /convert remains completely unaffected
  assert.equal((await fetch(`${base}/convert?id=${'x'.repeat(45)}`)).status, 200);
});
