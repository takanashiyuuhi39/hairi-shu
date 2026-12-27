'use strict';
const http = require('node:http');
const { fork, execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { promisify } = require('node:util');

function decodeFriendId(friendId) {
  const v = Number(friendId) - 10000000;
  const low = v & 67108863;
  const unrot = ((low >>> 7) | ((low & 127) << 19)) & 67108863;
  return (unrot + (v & ~67108863)) ^ 6139246;
}

function createRateLimiter(maxPerWindow = 3, windowMs = 60000) {
  const hits = [];
  return {
    check(now = Date.now()) {
      const cutoff = now - windowMs;
      while (hits.length && hits[0] <= cutoff) hits.shift();
      if (hits.length >= maxPerWindow) {
        const retryAfterSec = Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000));
        return { allowed: false, retryAfterSec };
      }
      hits.push(now);
      return { allowed: true, retryAfterSec: 0 };
    },
    allow(now = Date.now()) {
      return this.check(now).allowed;
    },
  };
}

function _summarizeDetailStat(stat) {
  if (!stat || typeof stat !== 'object') return null;
  const gameMode = Array.isArray(stat.game_mode) ? stat.game_mode.map(m => ({
    mode: Number(m.mode),
    game_count_sum: Number(m.game_count_sum || 0),
    game_final_position: Array.isArray(m.game_final_position) ? m.game_final_position.map(x => Number(x || 0)) : [],
    fly_count: Number(m.fly_count || 0),
    round_count_sum: Number(m.round_count_sum || 0),
    dadian_sum: Number(m.dadian_sum || 0),
    ming_count_sum: Number(m.ming_count_sum || 0),
    liqi_count_sum: Number(m.liqi_count_sum || 0),
    xun_count_sum: Number(m.xun_count_sum || 0),
    highest_lianzhuang: Number(m.highest_lianzhuang || 0),
    round_end: Array.isArray(m.round_end) ? m.round_end.map(r => ({
      type: Number(r.type),
      sum: Number(r.sum || 0),
    })) : [],
  })) : [];
  return { game_mode: gameMode };
}

function _pickLevel(lv) {
  if (!lv || typeof lv !== 'object' || typeof lv.id !== 'number') return null;
  return {
    id: lv.id,
    score: typeof lv.score === 'number' ? lv.score : null,
  };
}

function sanitizeAccountStats(friendId, accountId, infoRes, statRes) {
  const acc = infoRes?.account || {};
  const sd = Array.isArray(statRes?.statistic_data) ? statRes.statistic_data.map(item => {
    const s = item?.statistic || {};
    return {
      mahjong_category: item.mahjong_category,
      game_category: item.game_category,
      statistic: {
        final_position_counts: Array.isArray(s.final_position_counts) ? s.final_position_counts.map(x => Number(x || 0)) : [],
        recent_round: s.recent_round ? {
          total_count: Number(s.recent_round.total_count || 0),
          rong_count: Number(s.recent_round.rong_count || 0),
          zimo_count: Number(s.recent_round.zimo_count || 0),
          fangchong_count: Number(s.recent_round.fangchong_count || 0),
        } : null,
        recent_hu: s.recent_hu ? {
          total_count: Number(s.recent_hu.total_count || 0),
          dora_round_count: Number(s.recent_hu.dora_round_count || 0),
          total_fan: Number(s.recent_hu.total_fan || 0),
        } : null,
        recent_20_hu_summary: s.recent_20_hu_summary ? {
          total_count: Number(s.recent_20_hu_summary.total_count || 0),
          total_lidora_count: Number(s.recent_20_hu_summary.total_lidora_count || 0),
          average_hu_point: Number(s.recent_20_hu_summary.average_hu_point || 0),
        } : null,
        recent_10_game_result: Array.isArray(s.recent_10_game_result) ? s.recent_10_game_result.map(r => ({
          rank: Number(r.rank || 0),
          final_point: Number(r.final_point || 0),
        })) : [],
      },
    };
  }) : [];

  const dd = statRes?.detail_data || {};
  const rankTotal = dd?.rank_statistic?.total_statistic || {};
  const levelList = Array.isArray(rankTotal.level_data_list) ? rankTotal.level_data_list.map(lv => ({
    rank_level: Number(lv.rank_level),
    statistic: _summarizeDetailStat(lv.statistic),
  })) : [];

  return {
    account_id: Number(acc.account_id || accountId || 0) || null,
    friend_id: friendId ? String(friendId) : null,
    nickname: typeof acc.nickname === 'string' ? acc.nickname.slice(0, 64) : '',
    level_4p: _pickLevel(acc.level),
    level_3p: _pickLevel(acc.level3),
    statistic_data: sd,
    detail_data: {
      rank_statistic: {
        total_statistic: {
          all_level_statistic: _summarizeDetailStat(rankTotal.all_level_statistic),
          level_data_list: levelList,
        },
      },
      friend_room_statistic: _summarizeDetailStat(dd?.friend_room_statistic),
    },
  };
}

// The pinned client may exit on login errors. Isolate it from the HTTP server.
// Concurrent conversions share a login; the last completion closes the socket.
function converter(spawn = attempt => fork(__filename, ['--worker', String(attempt)], {
  stdio: ['ignore', 'ignore', 'ignore', 'ipc']
}), timeout = process.argv[2] === '--check' ? 40000 : 22000) {
  let active;
  let sequence = 0;

  function open(index) {
    const child = spawn(index);
    let stage = 'startup';
    const pending = new Map();
    const session = { child, pending, ready: false, close };
    function close(code) {
      if (active === session) active = undefined;
      if (code === 'TIMEOUT' && process.env.MJS_DEBUG === '1') console.error('Timeout at ' + stage);
      if (!child.killed && child.exitCode == null) child.kill();
      for (const task of pending.values()) task.finish(code);
      pending.clear();
    }
    child.once('error', () => close('DISCONNECTED'));
    child.once('exit', status => close(status === 77 ? 'LOGIN_FAILED' : 'DISCONNECTED'));
    child.on('message', msg => {
      if (msg.diagnostic) {
        stage = msg.stage;
        if (process.env.MJS_DEBUG === '1') console.error('[tensoul ' + (index+1) + '] ' + msg.diagnostic);
      } else if (msg.ready) {
        session.ready = true;
        for (const task of pending.values()) task.send();
      } else {
        pending.get(msg.key)?.finish(msg.error, msg.data);
      }
    });
    return session;
  }

  function attempt(message, signal, index = 0) {
    return new Promise((resolve, reject) => {
      const session = active ||= open(index);
      const key = ++sequence;
      const timer = setTimeout(() => session.close('TIMEOUT'), timeout);
      const abort = () => finish('ABORTED');
      function finish(code, data) {
        if (!session.pending.delete(key)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (!session.pending.size && active === session) session.close();
        if (code) reject(new Error(code));
        else resolve(data);
      }
      function send() {
        session.child.send({key, ...message}, err => {
          if (err) session.close('DISCONNECTED');
        });
      }
      session.pending.set(key, {finish, send});
      signal?.addEventListener('abort', abort, {once:true});
      if (signal?.aborted) abort();
      else if (session.ready) send();
    });
  }

  const convert = async (id, signal) => {
    try {
      return await attempt({id}, signal);
    } catch (err) {
      if (signal?.aborted || !['DISCONNECTED','TIMEOUT'].includes(err.message)) throw err;
      return attempt({id}, signal, 1);
    }
  };
  // Zero automatic retry for account-stats to prevent retry storms / rate limits.
  convert.accountStats = (params, signal) => attempt({
    type: 'account_stats',
    friendId: params?.friendId || null,
    accountId: params?.accountId || null,
  }, signal);
  return convert;
}

const secrets = ['ACCESS_TOKEN','MJS_ACCOUNT','MJS_PASSWORD','PAIPU_URL']
  .map(key => process.env[key]).filter(Boolean);

function redact(value, privateValues = secrets) {
  function filter(key, v) {
    if (key !== 'has_account' && /password|token|authorization|cookie|secret|account|email|random_key/i.test(key)) return '[hidden]';
    if (typeof v !== 'string') return v;
    for (const secret of privateValues) {
      if (secret) v = v.replaceAll(secret, '[hidden]').replaceAll(encodeURIComponent(secret), '[hidden]');
    }
    return v.replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, '[uuid]')
      .replace(/[^\s"<>]+@[^\s"<>]+/g, '[email]')
      .replace(/\b[a-f0-9]{32,}\b/gi, '[hidden]');
  }
  return JSON.stringify(value, filter).slice(0, 1800);
}

function trace(stage, data) {
  if (process.connected && process.env.MJS_DEBUG === '1') {
    process.send({stage, diagnostic: stage + ' ' + redact(data)});
  }
}

function errorInfo(err) {
  return err?.error || {code:err?.code, status:err?.status, message:err?.message || 'unknown error'};
}

function gateway(config, scfg, index) {
  const cn = new URL(config.base).hostname === 'game.maj-soul.com';
  if (!cn) return config.gateway;
  const routes = config.gateway ? [config.gateway] : scfg.routes.map(item => item.url);
  const valid = [];
  for (const raw of routes) {
    try {
      const u = new URL(raw);
      if (!['https:', 'wss:'].includes(u.protocol) || u.username || u.password ||
          !/^(?:route-\d+|gateway-cdn)\.maj-soul\.com$/.test(u.hostname)) continue;
      valid.push('wss://' + u.hostname + ':' + (u.port || '443') + '/gateway');
    } catch { /* ignore malformed discovery entries */ }
  }
  if (config.gateway && !valid.length) throw new Error('Invalid CN MJS_GATEWAY');
  if (!valid.length) valid.push('wss://route-2.maj-soul.com:443/gateway',
                                'wss://route-3.maj-soul.com:8443/gateway');
  return valid[index % valid.length];
}

async function webglVersion() {
  // The metadata parser needs no account, replay, or application secrets.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(path|home|systemroot|temp|tmp|userprofile|localappdata|lang)$/i.test(k)));
  const {stdout} = await promisify(execFile)(process.env.MJS_PYTHON || 'python',
    ['-I', join(__dirname, 'webgl_version.py')], {env, timeout:18000, windowsHide:true});
  return JSON.parse(stdout);
}

function configureProtocol(scfg) {
  const fields = scfg.liqi.nested.lq.nested.ReqRequestConnection.fields;
  // Legacy web liqi omits the current WebGL platform field. Never overwrite a new field.
  if (!fields.platform) {
    if (Object.values(fields).some(f => f.id === 6)) throw new Error('Route schema changed');
    fields.platform = {type:'string', id:6};
  }
}

async function routeHandshake(api, routeId) {
  // mjsoul.send prepends the current service. No Lobby RPC may overlap this block.
  const service = api.service;
  api.service = '.lq.Route.';
  try {
    const request = {type:1, route_id:routeId, timestamp:Math.floor(Date.now()/1000), platform:'Web'};
    trace('Route.requestConnection', request);
    const response = await api.sendAsync('requestConnection', request);
    trace('Route.response', {result:response.result});
    if (response.result !== 1) throw new Error('Route did not accept the connection');
    await api.sendAsync('heartbeat', {platform:11});
    trace('Route.heartbeat', {ok:true});
  } catch (err) {
    trace('Route error', errorInfo(err));
    throw err;
  } finally {
    api.service = service;
  }
}

function loginMode(env) {
  const pair = Boolean(env.MJS_ACCOUNT && env.MJS_PASSWORD);
  if (Boolean(env.MJS_ACCOUNT) !== Boolean(env.MJS_PASSWORD) || pair === Boolean(env.ACCESS_TOKEN)) {
    throw new Error('Set either MJS_ACCOUNT + MJS_PASSWORD or ACCESS_TOKEN');
  }
  if (pair && env.MJS_BASE?.replace(/\/+$/, '') !== 'https://game.maj-soul.com/1') {
    throw new Error('Password login requires the CN MJS_BASE');
  }
  return pair ? 'password' : 'token';
}

async function authenticate(client, config, env = process.env) {
  const api = client._mjsoul;
  const {device, random_key, reconnect} = config.login;
  const base = {device, random_key, reconnect, client_version_string:client._clientVersionString,
                client_version:{resource:client._serverVersion}};
  if (config.webgl) {
    const {package:pkg, resource} = config.webgl;
    client._clientVersionString = 'WebGL_2022-' + resource;
    base.client_version_string = client._clientVersionString;
    base.client_version = {package:pkg, resource};
    base.device = {...device, screen_type:1};
    base.random_key = randomUUID();
    base.currency_platforms = [1, 2, 5, 6, 8, 10, 11];
    trace('WebGL version', {...base.client_version, client_version_string:base.client_version_string});
  }
  const rpc = async (method, request) => {
    trace('RPC ' + method, {type:request.type});
    try {
      const result = await api.sendAsync(method, request);
      if (result.error?.code) throw result;
      return result;
    } catch (err) {
      trace('RPC ' + method + ' error', errorInfo(err));
      throw err;
    }
  };
  if (loginMode(env) === 'password') {
    const password = api.hash(env.MJS_PASSWORD);
    secrets.push(password);
    await rpc('login', {...base, account:env.MJS_ACCOUNT, password});
  } else {
    const type = env.MJS_LOGIN_TYPE || '10';
    if (!env.ACCESS_TOKEN || !['0','10'].includes(type)) throw new Error('Invalid login configuration');
    const auth = {type:Number(type), access_token:env.ACCESS_TOKEN};
    if (env.MJS_OAUTH_CHECK === '1') {
      const check = await rpc('oauth2Check', auth);
      trace('oauth2Check result', {has_account:!!check.has_account});
      if (!check.has_account) throw new Error('No account for this token type');
    }
    await rpc('oauth2Login', {...base, ...auth});
  }
  client._is_logged_in = true;
  client._condvar.emit('logged_in');
  trace('login', {ok:true});
}

let exiting = false;
function stop(status) {
  if (exiting) return;
  exiting = true;
  if (!process.connected || process.env.MJS_DEBUG !== '1') process.exit(status);
  process.send({stage:'exit', diagnostic:'worker exit ' + status}, () => process.exit(status));
}

function connect(client) {
  const api = client._mjsoul;
  const target = new URL(api.url);
  trace('WebSocket connecting', {gateway:target.protocol + '//' + target.hostname + ':' +
      (target.port || '443') + target.pathname, origin:api.wsOption.origin});
  api.on('error', err => {
    trace('WebSocket error', errorInfo(err));
    setTimeout(() => stop(75), 200).unref();
  });
  api.open(async () => {
    trace('WebSocket open', {status:101});
    try {
      if (client._config.webgl) await routeHandshake(api, client._config.routeId);
      await authenticate(client, client._config);
    } catch (err) {
      if (!err?.error) trace('login failed', errorInfo(err));
      stop([9997,9999].includes(err?.error?.code) ? 75 : 77);
    }
  });
  // mjsoul's higher-level close event discards both of these arguments.
  api.ws.once('close', (code, reason) => {
    trace('WebSocket close', {code, reason:reason?.toString('utf8') || ''});
    stop(75);
  });
}

async function worker() {
  const Client = require('./client');
  const config = require('./config.example.js');
  config.mjsoul.base = config.mjsoul.base.replace(/\/+$/, '');
  const cn = new URL(config.mjsoul.base).hostname === 'game.maj-soul.com';
  config.configureProtocol = scfg => { if (cn) configureProtocol(scfg); };
  config.selectGateway = scfg => {
    trace('configuration loaded', {version:scfg.version, routes:scfg.routes.length});
    const address = gateway(config.mjsoul, scfg, Number(process.argv[3] || 0));
    if (cn) {
      const host = new URL(address).host;
      config.routeId = scfg.routes.find(row => new URL(row.url).host === host)?.id ||
        new URL(address).hostname.split('.')[0];
    }
    return address;
  };
  const versions = cn ? webglVersion() : Promise.resolve(null);
  const client = new Client(config);
  const lost = () => stop(75);
  process.once('disconnect', lost);
  trace('fetching configuration', {base:config.mjsoul.base});
  const [, webgl] = await Promise.all([client.init(), versions]);
  config.webgl = webgl;
  connect(client);
  if (!client._is_logged_in) {
    await new Promise(resolve => client._condvar.once('logged_in', resolve));
  }
  process.on('message', async msg => {
    const { id, key, type, friendId, accountId } = msg || {};
    if (!client._is_logged_in || client._mjsoul.status !== 'connected') return lost();
    if (type === 'account_stats') {
      try {
        let targetId = null;
        if (friendId) {
          const searchRes = await client._mjsoul.sendAsync('searchAccountByPattern', {
            search_next: false,
            pattern: String(friendId),
          });
          if (searchRes?.error?.code) throw searchRes;
          const matches = Array.isArray(searchRes?.match_accounts) ? searchRes.match_accounts : [];
          targetId = Number(searchRes?.decode_id || matches[0] || 0) || null;
          if (!targetId) return process.send({key, error: 'NOT_FOUND'});
        } else if (accountId) {
          targetId = Number(accountId) || null;
        }
        if (!targetId) return process.send({key, error: 'NOT_FOUND'});
        const infoRes = await client._mjsoul.sendAsync('fetchAccountInfo', { account_id: targetId });
        if (infoRes?.error?.code) throw infoRes;
        if (!infoRes?.account?.account_id) return process.send({key, error: 'NOT_FOUND'});
        const statRes = await client._mjsoul.sendAsync('fetchAccountStatisticInfo', { account_id: targetId });
        if (statRes?.error?.code) throw statRes;
        process.send({key, data: sanitizeAccountStats(friendId, targetId, infoRes, statRes)});
      } catch (err) {
        trace('accountStats error', errorInfo(err));
        const code = err?.error?.code;
        if ([9997, 9999].includes(code) || !client._is_logged_in) return lost();
        process.send({key, error: code === 1203 ? 'NOT_FOUND' : 'STATS_FAILED'});
      }
      return;
    }
    try {
      const data = await client.tenhouLogFromMjsoulID(id);
      process.send({key, data});
    } catch (err) {
      trace('fetchGameRecord error', errorInfo(err));
      const code = err?.error?.code;
      if ([9997, 9999].includes(code) || !client._is_logged_in) return lost();
      process.send({key, error:code === 1203 ? 'NOT_FOUND' : 'CONVERT_FAILED'});
    }
  });
  process.send({ready:true});
}

function serve(convert = converter(), port = 2563, statsLimiter = createRateLimiter(3, 60000)) {
  return http.createServer(async (req, res) => {
    function reply(status, value) {
      if (res.destroyed) return;
      res.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
      res.end(JSON.stringify(value));
    }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/ready') return reply(200, {ready:true});
    if (req.method === 'GET' && url.pathname === '/account-stats') {
      const friendId = (url.searchParams.get('friend_id') || '').trim();
      const accountIdRaw = (url.searchParams.get('account_id') || '').trim();
      const validFriend = /^\d{6,12}$/.test(friendId);
      const validAccount = /^\d{1,12}$/.test(accountIdRaw);
      if ((!validFriend && !validAccount) || (friendId && !validFriend) || (accountIdRaw && !validAccount)) {
        return reply(400, {error:'INVALID_REQUEST'});
      }
      const limitState = typeof statsLimiter.check === 'function'
        ? statsLimiter.check()
        : { allowed: statsLimiter.allow(), retryAfterSec: 60 };
      if (!limitState.allowed) {
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Retry-After': String(limitState.retryAfterSec),
        });
        res.end(JSON.stringify({error:'RATE_LIMITED', retry_after_sec: limitState.retryAfterSec}));
        return;
      }
      if (typeof convert.accountStats !== 'function') {
        return reply(502, {error:'STATS_FAILED'});
      }
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      try {
        const data = await convert.accountStats({
          friendId: validFriend ? friendId : null,
          accountId: validAccount ? Number(accountIdRaw) : null,
        }, controller.signal);
        return reply(200, data);
      } catch (err) {
        if (err.message === 'NOT_FOUND') return reply(404, {error:'NOT_FOUND'});
        if (err.message === 'RATE_LIMITED') return reply(429, {error:'RATE_LIMITED'});
        const code = ['LOGIN_FAILED','TIMEOUT','DISCONNECTED'].includes(err.message)
          ? err.message : 'STATS_FAILED';
        console.error('tensoul stats: ' + code);
        return reply(502, {error:code});
      }
    }
    const id = url.searchParams.get('id');
    if (req.method !== 'GET' || url.pathname !== '/convert' || !/^[a-zA-Z0-9_-]{40,120}$/.test(id || '')) {
      return reply(400, {error:'INVALID_REQUEST'});
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      reply(200, await convert(id, controller.signal));
    } catch (err) {
      if (err.message === 'NOT_FOUND') return reply(404, {error:{code:1203}});
      const code = ['LOGIN_FAILED','TIMEOUT','DISCONNECTED'].includes(err.message)
        ? err.message : 'CONVERT_FAILED';
      console.error('tensoul: ' + code);
      reply(502, {error:code});
    }
  }).listen(port, '127.0.0.1');
}

async function check() {
  const url = new URL(process.env.PAIPU_URL);
  const id = url.searchParams.get('paipu');
  if (url.hostname !== 'game.maj-soul.com' || !/^[\w-]{40,120}$/.test(id || '')) {
    throw new Error('INVALID_LINK');
  }
  const server = serve(converter(), 0);
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/convert?id=' + id);
    const data = await response.json();
    if (!response.ok || !data.log?.length) throw new Error(data.error?.code || data.error || 'BAD_LOG');
    console.log('OK: rounds=' + data.log.length + ', rule=' + data.rule?.disp);
  } finally {
    server.close();
  }
}

module.exports = {serve, converter, gateway, authenticate, redact, configureProtocol, routeHandshake, loginMode, decodeFriendId, sanitizeAccountStats, createRateLimiter};
if (require.main === module) {
  loginMode(process.env);
  if (process.argv[2] === '--worker') worker().catch(err => {
    trace('initialization failed', errorInfo(err));
    stop(75);
  });
  else if (process.argv[2] === '--check') check().catch(err => {
    console.error('Check failed: ' + err.message);
    process.exitCode = 1;
  });
  else serve();
}
