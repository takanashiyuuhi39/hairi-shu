// Only direct connections are used by the private adapter. Remove the old PAC
// plugin and its transitive dependencies, and avoid printing upstream payloads.
const fs = require('node:fs');
for (const file of ['client.js', 'server_config.js', 'config.example.js', 'convert.js']) {
  const original = fs.readFileSync(file, 'utf8');
  const source = original.split(/\r?\n/).filter(line =>
    !line.includes('require("superagent-proxy")') &&
    !line.includes('.proxy(process.env.https_proxy)') &&
    !line.includes('console.error(')
  ).join('\n');
  if (source === original && file !== 'convert.js') throw new Error('Unexpected tensoul source: ' + file);
  let patched = source;
  function replace(before, after) {
    if (!patched.includes(before)) throw new Error('Unexpected tensoul source: ' + before);
    patched = patched.replaceAll(before, after);
  }
  if (file === 'convert.js') {
    // Keep the upstream score and round conversion. Its bundled name tables
    // can lag behind live CN mode IDs and player ranks.
    replace('record.head.config.meta.', 'meta.');
    replace('record.head.config.mode.detail_rule.', 'rules.');
    replace('record.head.config.mode.mode', 'mode.mode');
    const begin = patched.indexOf('    if (meta.mode_id) //ranked or casual');
    const end = patched.indexOf('    if (1 == mode.mode', begin);
    if (begin < 0 || end < 0) throw new Error('Unexpected tensoul room metadata block');
    patched = patched.slice(0, begin) + `
    const meta = record.head.config?.meta ?? {};
    const mode = record.head.config?.mode ?? {};
    const rules = mode.detail_rule ?? {};
    const room = cfg.desktop?.matchmode?.map_?.[meta.mode_id];
    // Tenhou's display label cannot represent all the variants of a South game.
    // Carry only rule metadata, excluding lobby identifiers and player data.
    const flags = new Set([
        "open_guyi", "guyi_mode", "dora3_mode", "begin_open_mode", "jiuchao_mode",
        "muyu_mode", "xuezhan_mode", "chuanma_mode", "huanzhang_mode", "field_spell_mode",
        "tianming_mode", "yongchang_mode", "hunyise_mode",
        "open_hand", "xuezhandaodi", "huansanzhang", "chuanma", "reveal_discard",
        "zhanxing", "enable_renhe", "enable_nontsumo_liqi",
        "enable_baopai_extend_settings", "amusement_switches"
    ]);
    const special = new Set();
    for (const source of [room || {}, rules]) {
        for (const [key, value] of Object.entries(source)) {
            if (!flags.has(key)) continue;
            if (Array.isArray(value) ? value.some(Boolean) : value && value !== "0") special.add(key);
        }
    }
    res._mjai_rules = { mode: mode.mode, special: [...special],
        dora_count: Object.hasOwn(rules, "dora_count") ? rules.dora_count : undefined,
        init_point: rules.init_point || undefined };
    const hasRedInLog = (res.log || []).some(round => {
        for (let i = 4; i <= 15; i++) {
            const seq = round?.[i];
            if (Array.isArray(seq) && seq.some(t => t === 51 || t === 52 || t === 53)) return true;
        }
        return false;
    });
    const hasExplicitNoRed = Object.hasOwn(rules, "dora_count")
        ? Number(rules.dora_count) === 0
        : (Object.keys(rules).length > 0 && !hasRedInLog);
    if (meta.room_id || meta.contest_uid) {
        lobby = ": " + (meta.room_id || meta.contest_uid);
        ruledisp += (meta.room_id ? RUNES.friendly : RUNES.tournament)[NAMEPREF];
        nakas = rules.dora_count ?? nakas;
        TSUMOLOSSOFF = nplayers === 3 && rules.have_zimosun === false;
    } else if (Number(meta.mode_id) === 502) {
        ruledisp += "天外有天 ";
    } else {
        const label = JPNAME === NAMEPREF ? room?.room_name_jp : room?.room_name_en;
        ruledisp += label || room?.room_name_chs || room?.room_name_jp || room?.room_name_en
            || (meta.mode_id ? "Mode " + meta.mode_id + " " : "Unknown ");
    }
` + patched.slice(end);
    replace('if (! meta.mode_id && ! rules.dora_count)', 'if (! meta.mode_id && hasExplicitNoRed)');
    replace('record.head.accounts.forEach', '(record.head.accounts ?? []).forEach');
    for (const lang of ['jp', 'en']) {
      replace('cfg.level_definition.level_definition.map_[e.level.id].full_name_' + lang,
              '(cfg.level_definition?.level_definition?.map_?.[e.level?.id]?.full_name_' + lang + ' ?? "")');
    }
    replace('e.level.score', 'e.level?.score');
  } else if (file === 'config.example.js') {
    replace('if (!config.login.access_token)', 'if (!config.login.access_token && !process.env.MJS_PASSWORD)');
  } else if (file === 'server_config.js') {
    // The CN web config provides gateways instead of region_urls. Those route
    // entries are not equivalent to the legacy service discovery API.
    replace('getServiceDiscoveryServers.body.ip[0].region_urls.map',
            '(getServiceDiscoveryServers.body.ip[0].region_urls || []).map');
    replace('liqiVersion,', 'liqiVersion,\n      routes: getServiceDiscoveryServers.body.ip[0].gateways || [],');
  } else {
    replace('for (let acc of log.head.accounts)', 'for (let acc of log.head.accounts ?? [])');
    replace('const root = pb.Root.fromJSON(scfg.liqi);',
            'this._config.configureProtocol(scfg);\n    const root = pb.Root.fromJSON(scfg.liqi);');
    replace('origin: this._config.mjsoul.base,', 'origin: new URL(this._config.mjsoul.base).origin,');
    replace('let gateway = this._config.mjsoul.gateway;',
            'let gateway = this._config.selectGateway(scfg);');
    // The worker opens the socket after metadata and protocol discovery finish.
    replace('this._mjsoul.open(() => this.login());', '');
    // Leave reconnects to the request owner, including logout during a fetch.
    replace('this._mjsoul.on("NotifyAccountLogout", () => this.login());',
            'this._mjsoul.on("NotifyAccountLogout", () => process.exit(75));');
    // server.cjs handles RPC errors and signals logged_in to the converter.
    const start = patched.indexOf('  async login() {');
    const end = patched.indexOf('  async tenhouLogFromMjsoulID(');
    if (start < 0 || end <= start) throw new Error('Unexpected login implementation');
    patched = patched.slice(0, start) + patched.slice(end);
  }
  fs.writeFileSync(file, patched);
}
