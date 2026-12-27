// This module runs in a dedicated worker. Never read or write T1's price database.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  if (!node && typeof WorkerGlobalScope === 'undefined') return;
  if (!node && !root.BCMyScreensEngine) {
    const version = location.search;
    importScripts('my_screens_engine.js' + version, 'my_screens_defs.js' + version);
  }
  const engine = node ? require('./my_screens_engine.js') : root.BCMyScreensEngine;
  const screens = node ? require('./my_screens_defs.js') : root.BCMyScreens;
  const archive = 'https://huggingface.co/datasets/tejhq/indian-markets';
  const api = 'https://huggingface.co/api/datasets/tejhq/indian-markets';
  const symbolOK = s => /^[A-Z0-9&_.-]{1,40}$/.test(s) && !['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE', '.', '..'].includes(s);
  const dateOK = d => /^20\d\d-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  const bucket = s => (s.charCodeAt(0) * 7 + (s.charCodeAt(1) || 0)) % 32;
  const progress = message => root.postMessage({ type: 'progress', message });
  const validBar = r => (r.length === 6 || (r.length === 7 && r[6] > 0)) && r.slice(1).every(Number.isFinite) && r[5] >= 0 &&
    r[3] > 0 && r[3] <= Math.min(r[1], r[4]) && r[2] >= Math.max(r[1], r[4]);

  async function fetchOK(url, timeout = 30000) {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeout), credentials: 'omit' });
    if (!r.ok) throw Error('Data request returned HTTP ' + r.status);
    return r;
  }

  function unpack(p, latest, version) {
    if (p?.schema !== 't1-my-screens-v1' || !dateOK(latest) || p.latest !== latest ||
        p.version !== version || p.sessions?.at(-1) !== latest ||
        !p.sessions.every((d, i) => dateOK(d) && (!i || d > p.sessions[i - 1])) ||
        !Object.keys(p.series || {}).length || !/^[a-f0-9]{40}$/.test(p.revision)) {
      throw Error('The screen data and Radar are out of sync. Sync T1 and retry.');
    }
    for (const [symbol, rows] of Object.entries(p.series)) {
      if (!symbolOK(symbol) || !rows.length) throw Error('Invalid EQ symbol or empty series');
      let last = '';
      for (const r of rows) {
        const date = p.sessions[r[0]];
        if (!date || date <= last || !validBar(r)) throw Error('Invalid EQ candle for ' + symbol);
        r[0] = last = date;
      }
      if (last !== latest) throw Error('Mixed price dates for ' + symbol);
    }
    return p;
  }

  async function loadTape({ local, latest, version, base }) {
    if (local) return local;
    const r = await fetchOK(new URL('eod/my-screens.json.gz', base));
    const bytes = await r.arrayBuffer();
    // Some static servers transparently decode .gz assets.
    const body = new Uint8Array(bytes)[0] === 31
      ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : bytes;
    return unpack(await new Response(body).json(), latest, version);
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('bc-longhistory-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('years');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  }
  function transaction(db, mode, work) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('years', mode);
      tx.onabort = () => reject(tx.error || Error('History storage unavailable'));
      const requests = work(tx.objectStore('years'));
      tx.oncomplete = () => resolve(requests.map(r => r.result));
    });
  }
  const read = (db, keys) => transaction(db, 'readonly', store => keys.map(k => store.get(k)));
  const write = (db, pairs) => transaction(db, 'readwrite', store => pairs.map(([k, v]) => store.put(v, k)));

  function planFiles(tree, start, latest, saved, aliases) {
    const end = Number(latest.slice(0, 4)), files = [];
    for (let year = start; year <= end; year++) {
      const file = tree.find(x => x.path === 'prices_adjusted/nse_' + year + '.parquet');
      if (!file && year === end && latest.slice(5, 7) <= '02') break;
      if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || !/^[a-f0-9]{64}$/.test(file.lfs?.oid)) {
        throw Error('No verified price file for ' + year);
      }
      const monthly = year < end - 6;
      const key = [file.lfs.oid, monthly, aliases].join('|');
      files.push({ year, monthly, key, path: file.path, size: file.size, digest: file.lfs.oid,
        needed: saved[year] !== key });
    }
    return files;
  }
  async function makePlan(db, p, start) {
    if (![2010, 2017].includes(start)) throw Error('Unsupported history range');
    const { sha } = await (await fetchOK(api + '/revision/main')).json();
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Missing price archive revision');
    const tree = await (await fetchOK(api + '/tree/' + sha + '/prices_adjusted')).json();
    const [saved] = await read(db, ['manifest']);
    const files = planFiles(tree, start, p.latest, saved || {}, JSON.stringify(p.aliases));
    return { start, sha, files, size: files.reduce((sum, f) => sum + (f.needed ? f.size : 0), 0) };
  }

  function addPrice(blocks, r, aliases, year) {
    if (r.series !== 'EQ') return;
    const d = r.date instanceof Date ? r.date : new Date(Number(r.date) * 86400000);
    const date = d.toISOString().slice(0, 10);
    const old = String(r.symbol).toUpperCase();
    if (!symbolOK(old) || +date.slice(0, 4) !== year) return;
    const symbol = aliases[old]?.find(([day]) => date < day)?.[1] || old;
    if (!symbolOK(symbol)) throw Error('Invalid symbol mapping');
    const f = Number(r.adj_factor_cumulative), c = Number(r.adj_close);
    const row = [date, Number(r.open) * f, Number(r.high) * f, Number(r.low) * f, c, Number(r.volume)];
    if (!(f > 0) || r.volume == null || !validBar(row) || Math.abs(Number(r.close) * f - c) > Math.max(0.01, c * 0.0001)) return;
    // Preserve the raw close for the overlap check, never for indicator calculation.
    row.push(Number(r.close));
    (blocks[bucket(symbol)][symbol] ||= []).push(row);
  }

  async function downloadYear(db, plan, file, aliases) {
    const { year, path, digest, monthly, key } = file;
    progress('Downloading ' + year + ' · ' + (file.size / 1e6).toFixed(1) + ' MB');
    const bytes = await (await fetchOK(archive + '/resolve/' + plan.sha + '/' + path + '?download=true', 180000)).arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== digest) throw Error('Invalid download for ' + year);
    progress('Checking ' + year + ' candles…');
    // Same Parquet readers and pinned versions as the personal import in index.html.
    const { parquetMetadata, parquetReadObjects } = await import('https://cdn.jsdelivr.net/npm/hyparquet@1.31.5/+esm');
    const { compressors } = await import('https://cdn.jsdelivr.net/npm/hyparquet-compressors@1.1.2/+esm');
    const columns = ['date', 'symbol', 'series', 'open', 'high', 'low', 'close', 'volume', 'adj_factor_cumulative', 'adj_close'];
    const metadata = parquetMetadata(bytes);
    const blocks = Array.from({ length: 32 }, () => Object.create(null));
    let rowStart = 0;
    for (const group of metadata.row_groups) {
      const rowEnd = rowStart + Number(group.num_rows);
      const rows = await parquetReadObjects({ file: bytes, metadata, columns, compressors, rowStart, rowEnd });
      for (const row of rows) addPrice(blocks, row, aliases, year);
      rowStart = rowEnd;
    }
    let count = 0;
    for (const block of blocks) {
      for (const [symbol, rows] of Object.entries(block)) {
        rows.sort((a, b) => a[0].localeCompare(b[0]));
        if (rows.some((r, i) => i && rows[i - 1][0] === r[0])) {
          delete block[symbol]; // Ambiguous identity. Do not splice two instruments.
          continue;
        }
        if (monthly) block[symbol] = engine.candles(rows, 'M');
        count += rows.length;
      }
    }
    if (count < 1000) throw Error('Incomplete EQ data for ' + year);
    const [manifest] = await read(db, ['manifest']);
    // A partial or failed year is never marked complete. Resume at the next missing key.
    await write(db, [...blocks.map((block, i) => [[year, i], { key, block }]),
      ['manifest', { ...manifest, [year]: key }]]);
  }

  // Rebase the whole archive on a common close. The latest mirror candles only
  // extend the adjusted history after that date. A split cannot move the join.
  function joinHistory(recent, archiveRows, months, listingDate) {
    const fallback = { daily: recent, olderMonths: [], joined: false };
    const last = archiveRows.at(-1);
    if (!last || last[0] < recent[0][0]) return fallback;
    const pivot = recent.findIndex(r => r[0] === last[0]);
    if (pivot < 0 || !(last[4] > 0) || !(last[6] > 0)) return fallback;
    const rawClose = recent[pivot][6] ?? recent[pivot][4];
    if (Math.abs(last[6] - rawClose) > 0.000001) return fallback;
    const factor = recent[pivot][4] / last[4];
    if (!(factor > 0) || !Number.isFinite(factor)) return fallback;
    const scale = r => [r[0], r[1] * factor, r[2] * factor, r[3] * factor, r[4] * factor, r[5]];
    const listed = r => !listingDate || r[0] >= listingDate;
    const daily = archiveRows.filter(listed).map(scale);
    if (!daily.length || daily.at(-1)[0] !== last[0]) return fallback;
    daily.push(...recent.slice(pivot + 1));
    return { daily, olderMonths: months.filter(listed).map(scale), joined: true };
  }

  function listsFor(p) {
    return Object.fromEntries(['nifty500', 'futures'].map(id => {
      const list = p.lists?.[id];
      return [id, list?.symbols?.length && dateOK(list.asOf) ? new Set(list.symbols) : null];
    }));
  }
  function startReport() {
    return screens.map(s => ({ id: s.id, total: 0, insufficient: 0, historyNeeded: 0, complete: 0, rows: [],
      funnel: s.children.map(() => 0), missing: s.children.map(() => 0) }));
  }
  function tally(report, input, symbol, lists) {
    const last = input.daily.at(-1), prev = input.daily.at(-2);
    const row = { symbol, close: last[4], change: prev ? (last[4] / prev[4] - 1) * 100 : null,
      volume: last[5], cap: input.metrics.cap };
    for (const [i, screen] of screens.entries()) {
      if (screen.universe !== 'eq' && !lists[screen.universe]?.has(symbol)) continue;
      const stats = report[i], result = engine.evaluate(screen, input);
      stats.total++;
      let passing = true, complete = true;
      for (const [j, rule] of result.children.entries()) {
        if (rule.status === 'insufficient') { stats.missing[j]++; complete = false; }
        if (rule.status !== 'pass') passing = false;
        if (passing) stats.funnel[j]++;
      }
      if (complete) stats.complete++;
      if (result.children.some(c => [c.left, c.right].some(x => x?.historyNeeded))) stats.historyNeeded++;
      if (result.status === 'insufficient') stats.insufficient++;
      if (result.status === 'pass') stats.rows.push(row);
    }
  }
  if (node) {
    module.exports = { unpack, planFiles, addPrice, joinHistory, startReport, tally, listsFor, bucket };
    return;
  }

  let tape, metrics, lists, db, plan, active, renamed;
  async function readBlock(i, files) {
    if (!files) return [];
    const chunks = await read(db, files.map(f => [f.year, i]));
    return chunks.map((chunk, j) => {
      if (!chunk || chunk.key !== files[j].key) throw Error('History changed. Refresh to resume.');
      return { monthly: files[j].monthly, block: chunk.block };
    });
  }
  function inputFor(symbol, chunks) {
    const recent = tape.series[symbol], listingDate = tape.listings?.[symbol];
    const rows = [], months = [];
    for (const { monthly, block } of chunks) {
      const target = monthly ? months : rows;
      for (const r of block[symbol] || []) if (r[0] <= tape.latest) target.push(r);
    }
    const history = joinHistory(recent, rows, months, listingDate);
    return { ...history, listingDate, renamed: renamed.has(symbol), sessions: tape.sessions,
      metrics: metrics[symbol] || {} };
  }
  async function scan(history, warning = '') {
    const report = startReport(), symbols = Object.keys(tape.series);
    const buckets = Array.from({ length: 32 }, () => []);
    for (const symbol of symbols) buckets[bucket(symbol)].push(symbol);
    let joined = 0, processed = 0;
    for (const [i, group] of buckets.entries()) {
      if (!(i % 4)) progress('Screening ' + processed + ' of ' + symbols.length + ' symbols…');
      const chunks = await readBlock(i, history?.files);
      for (const s of group) {
        const input = inputFor(s, chunks);
        if (input.joined) joined++;
        tally(report, input, s, lists);
        processed++;
      }
    }
    active = history;
    root.postMessage({ type: 'report', report, symbols, joined, start: active?.start, warning,
      lists: tape.lists, revision: tape.revision, excluded: tape.excluded || [] });
  }
  async function handle(msg) {
    if (msg.type === 'start') {
      progress('Loading EQ prices…');
      tape = await loadTape(msg);
      lists = listsFor(tape);
      metrics = msg.metrics;
      renamed = new Set(tape.renamed || []);
      if (!msg.local) {
        try {
          db = await openDB();
          const [enabled] = await read(db, ['enabled']);
          if (enabled) {
            progress('Rechecking historical price adjustments…');
            plan = await makePlan(db, tape, enabled);
            if (!plan.size) return await scan(plan);
            return scan(null, 'History has changed. Reload long history to update adjusted prices.');
          }
        } catch (e) { return scan(null, 'Using recent prices. ' + e.message); }
      }
      return scan(null);
    }
    if (msg.type === 'plan') {
      progress('Checking download size and cached years…');
      db ||= await openDB();
      plan = await makePlan(db, tape, msg.start);
      root.postMessage({ type: 'plan', start: plan.start, bytes: plan.size, years: plan.files.filter(f => f.needed).length });
    } else if (msg.type === 'load') {
      if (!plan) throw Error('Check download size first');
      for (const file of plan.files) if (file.needed) await downloadYear(db, plan, file, tape.aliases);
      await write(db, [['enabled', plan.start]]);
      await scan(plan);
    } else if (msg.type === 'inspect') {
      const screen = screens.find(s => s.id === msg.id);
      if (!screen || !Object.hasOwn(tape.series, msg.symbol)) throw Error('Symbol unavailable');
      const input = inputFor(msg.symbol, await readBlock(bucket(msg.symbol), active?.files));
      const member = screen.universe === 'eq' ? true : lists[screen.universe]?.has(msg.symbol) ?? null;
      root.postMessage({ type: 'trace', symbol: msg.symbol, id: msg.id, member,
        result: engine.evaluate(screen, input), joined: input.joined, length: input.daily.length });
    }
  }
  let queue = Promise.resolve();
  root.onmessage = e => {
    queue = queue.then(() => handle(e.data)).catch(error => root.postMessage({ type: 'error', message: error.message }));
  };
})(globalThis);
