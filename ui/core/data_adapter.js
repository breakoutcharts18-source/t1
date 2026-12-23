/* Breakout Charts T1 v2 — Real Data & IndexedDB Adapter
 * Fetches existing repo/CI JSON feeds honestly with status, source, and as-of metadata.
 * Never fabricates or substitutes sample data as real.
 */
(() => {
  'use strict';

  const FEEDS = [
    { id: 'taxonomy', label: 'India Taxonomy', url: './data/india-taxonomy.json', source: 'Repo · xang1234/stock-screener (Apache-2.0)', group: 'Core' },
    { id: 'dailyPicks', label: 'Daily Picks', url: './data/daily_picks.json', source: 'CI · alpha/daily_picker.py (EkDost EOD)', group: 'Core' },
    { id: 'fiiDeals', label: 'FII Deals Seed', url: './data/fii-deals.json', source: 'Repo partial seed · mcapital.in/deals', group: 'Flows' },
    { id: 'edgeHistory', label: '5Y Edge History', url: './data/edge-history.json', source: 'CI · studies/history.cjs', group: 'Quant' },
    { id: 'alphaHealth', label: 'ALPHA Data Health', url: './alpha/reports/data_health.json', source: 'Local sealed archive audit', group: 'Quant' },
    { id: 'alphaSummary', label: 'ALPHA Summary', url: './alpha/reports/discovery_summary.json', source: 'ALPHA discovery report (2024+ sealed)', group: 'Quant' },
    { id: 'eodRadar', label: 'Server EOD Radar', url: './eod/radar.json', source: 'CI · scripts/build_eod.mjs', group: 'Live CI' },
    { id: 'eodBreadth', label: 'Server Breadth (±4%)', url: './eod/breadth.json', source: 'CI · scripts/breadth_engine.js', group: 'Live CI' },
    { id: 'eodHealth', label: 'Market Health', url: './eod/market-health.json', source: 'CI · scripts/market_health_engine.js', group: 'Live CI' },
    { id: 'eodGroups', label: 'Groups Snapshot', url: './eod/groups.json', source: 'CI · scripts/build_suite_snapshots.mjs', group: 'Live CI' },
    { id: 'eodScan', label: 'Scan Snapshot', url: './eod/scan.json', source: 'CI · scripts/scan_engine.js', group: 'Live CI' },
    { id: 'liveEvents', label: 'Live Events & Filings', url: './data/live-events.json', source: 'CI · EkDost + NSE Fundamentals Desk', group: 'Live CI' },
    { id: 'liveFundamentals', label: 'Live NSE XBRL Fundamentals', url: './data/live-fundamentals.json', source: 'CI · NSE XBRL', group: 'Live CI' },
    { id: 'concalls', label: 'Concall & AI Index', url: './data/concall-index.json', source: 'CI · scripts/concalls.py + ai_research.py', group: 'Live CI' },
    { id: 'nseHealth', label: 'NSE Feed Diagnostic', url: './nse-health.json', source: 'CI · scripts/nse_health.py', group: 'Live CI' },
  ];

  const cache = new Map();
  const inflight = new Map();

  function extractAsOf(id, data) {
    if (!data || typeof data !== 'object') return '';
    return String(
      data.latest ||
      data.session_date ||
      data.end ||
      data.checked ||
      data.coverage?.last_verified_session ||
      data.updated_at ||
      data.updated ||
      data.generated_at_utc ||
      data.generatedAt ||
      data.date ||
      ''
    ).slice(0, 19).replace('T', ' ');
  }

  function extractCount(id, data) {
    if (!data || typeof data !== 'object') return '';
    if (id === 'taxonomy') return `${Object.keys(data.map || {}).length} symbols`;
    if (id === 'dailyPicks') return `${data.eq_symbols_latest ?? '—'} symbols`;
    if (id === 'fiiDeals') return `${(data.rows || []).length} rows (partial seed)`;
    if (id === 'edgeHistory') return `${Array.isArray(data.blocks) ? data.blocks.length : (data.blocks ? Object.keys(data.blocks).length : 0)} blocks`;
    if (id === 'alphaHealth') return `${data.coverage?.last_session_eq_symbols ?? '—'} EQ symbols`;
    if (id === 'eodRadar') return `${(data.rows || data.symbols || []).length || Object.keys(data.data || {}).length || '—'} symbols`;
    if (id === 'eodBreadth') return `${(data.history || []).length} sessions`;
    if (id === 'eodGroups') return `${(data.sectors || []).length} sectors`;
    if (id === 'liveFundamentals') return `${Object.keys(data.q || {}).length} quarterly`;
    if (id === 'concalls') return `${Object.keys(data.companies || {}).length} companies`;
    return '';
  }

  async function fetchFeed(id, opts = {}) {
    const spec = FEEDS.find(f => f.id === id);
    if (!spec) throw new Error(`Unknown feed: ${id}`);
    if (!opts.force && cache.has(id)) return cache.get(id);
    if (!opts.force && inflight.has(id)) return inflight.get(id);

    const p = (async () => {
      const started = performance.now();
      try {
        const res = await fetch(spec.url, { cache: opts.force ? 'no-store' : 'default' });
        const ms = Math.round(performance.now() - started);
        if (!res.ok) {
          const entry = {
            ...spec,
            ok: false,
            status: res.status,
            ms,
            error: res.status === 404 ? 'Not published in this environment (HTTP 404)' : `HTTP ${res.status}`,
            data: null,
            asOf: '',
            count: '',
          };
          cache.set(id, entry);
          return entry;
        }
        const data = await res.json();
        const entry = {
          ...spec,
          ok: true,
          status: res.status,
          ms,
          error: '',
          data,
          asOf: extractAsOf(id, data),
          count: extractCount(id, data),
        };
        cache.set(id, entry);
        return entry;
      } catch (err) {
        const ms = Math.round(performance.now() - started);
        const entry = {
          ...spec,
          ok: false,
          status: 0,
          ms,
          error: err?.message || 'Network or JSON parse error',
          data: null,
          asOf: '',
          count: '',
        };
        cache.set(id, entry);
        return entry;
      } finally {
        inflight.delete(id);
      }
    })();
    inflight.set(id, p);
    return p;
  }

  function getCached(id) {
    return cache.get(id) || null;
  }

  // ---------- IndexedDB (breakouts-eod-v1) — read/write compatible with legacy terminal ----------
  const IDB_NAME = 'breakouts-eod-v1';

  function openEodDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable in this browser.'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('symbols')) db.createObjectStore('symbols', { keyPath: 'symbol' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
    });
  }

  async function readEodSummary() {
    try {
      const db = await openEodDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(['symbols', 'meta'], 'readonly');
        const symStore = tx.objectStore('symbols');
        const metaStore = tx.objectStore('meta');
        const countReq = symStore.count();
        const metaReq = metaStore.get('info');
        let count = 0;
        let meta = null;
        countReq.onsuccess = () => { count = countReq.result || 0; };
        metaReq.onsuccess = () => { meta = metaReq.result || null; };
        tx.oncomplete = () => {
          db.close();
          resolve({ available: true, count, meta: meta || {} });
        };
        tx.onerror = () => {
          db.close();
          resolve({ available: false, count: 0, meta: {}, error: 'IndexedDB read error' });
        };
      });
    } catch (err) {
      return { available: false, count: 0, meta: {}, error: err?.message || 'IndexedDB unavailable' };
    }
  }

  async function readEodSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return null;
    try {
      const db = await openEodDB();
      return await new Promise((resolve) => {
        const tx = db.transaction('symbols', 'readonly');
        const req = tx.objectStore('symbols').get(sym);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
      });
    } catch {
      return null;
    }
  }

  async function readAllEodData(maxSymbols = 0) {
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readonly');
      const data = {};
      let meta = null;
      let n = 0;
      const metaReq = tx.objectStore('meta').get('info');
      metaReq.onsuccess = () => { meta = metaReq.result || {}; };
      const cursorReq = tx.objectStore('symbols').openCursor();
      cursorReq.onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (!maxSymbols || n < maxSymbols) {
          const val = c.value;
          const rows = Array.isArray(val?.rows) ? val.rows : Array.isArray(val?.bars) ? val.bars : [];
          if (rows.length) {
            data[val.symbol] = rows;
            n++;
          }
          c.continue();
        }
      };
      tx.oncomplete = () => { db.close(); resolve({ data, meta: meta || {}, count: n }); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('Failed reading EOD database.')); };
    });
  }

  async function writeEodBackup(payload) {
    if (!payload || payload.format !== 'breakouts-eod-v1' || !payload.data || typeof payload.data !== 'object') {
      throw new Error('Invalid EOD backup format. Expected { format: "breakouts-eod-v1", adjusted, data }.');
    }
    const entries = Object.entries(payload.data);
    if (!entries.length) throw new Error('EOD backup contains no symbols.');
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readwrite');
      const symStore = tx.objectStore('symbols');
      let count = 0;
      for (const [symbol, rows] of entries) {
        if (!/^[A-Z0-9&_.-]{1,40}$/.test(symbol) || !Array.isArray(rows) || !rows.length) continue;
        const clean = rows
          .filter(r => Array.isArray(r) && r.length >= 6 && /^\d{4}-\d{2}-\d{2}$/.test(r[0]))
          .sort((a, b) => a[0].localeCompare(b[0]));
        if (!clean.length) continue;
        symStore.put({ symbol, rows: clean });
        count++;
      }
      tx.objectStore('meta').put({
        adjusted: payload.adjusted ?? null,
        source: String(payload.source || 'Imported breakouts-eod-v1 backup'),
        updated: new Date().toISOString(),
      }, 'info');
      tx.oncomplete = () => { db.close(); resolve(count); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('Failed writing EOD database.')); };
    });
  }

  async function clearEodDB() {
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readwrite');
      tx.objectStore('symbols').clear();
      tx.objectStore('meta').clear();
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('Failed clearing EOD database.')); };
    });
  }

  // ---------- Lazy loader for embedded mcFull & mcapitalData in ./index.html ----------
  let embeddedPromise = null;
  let embeddedCache = null;

  function safeExternalUrl(raw) {
    try {
      const u = new URL(String(raw || ''));
      if (u.protocol !== 'https:') return '';
      const host = u.hostname.toLowerCase();
      const allowed = [
        'nseindia.com', 'www.nseindia.com', 'nsearchives.nseindia.com',
        'bseindia.com', 'www.bseindia.com',
        'www.screener.in', 'screener.in',
        'www.divislabs.com', 'www.rossari.com',
      ];
      if (allowed.includes(host) || host.endsWith('.nseindia.com') || host.endsWith('.bseindia.com')) {
        return u.href;
      }
      return '';
    } catch {
      return '';
    }
  }

  async function loadEmbeddedBaseline() {
    if (embeddedCache) return embeddedCache;
    if (embeddedPromise) return embeddedPromise;
    embeddedPromise = (async () => {
      try {
        const res = await fetch('./index.html', { cache: 'force-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        let mcFull = { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] };
        let announcements = {};
        let mcDate = '2026-12-13';

        const dtMatch = html.match(/mcDate='(\d{4}-\d{2}-\d{2})'/);
        if (dtMatch) mcDate = dtMatch[1];

        const mcIdx = html.indexOf('const mcFull=');
        if (mcIdx >= 0) {
          const jsonStart = mcIdx + 'const mcFull='.length;
          const jsonEnd = html.indexOf('};', jsonStart);
          if (jsonEnd > jsonStart) {
            mcFull = JSON.parse(html.slice(jsonStart, jsonEnd + 1));
          }
        }

        const capTag = '<script type="application/json" id="mcapitalData">';
        const capIdx = html.indexOf(capTag);
        if (capIdx >= 0) {
          const start = capIdx + capTag.length;
          const end = html.indexOf('</script>', start);
          if (end > start) {
            announcements = JSON.parse(html.slice(start, end));
          }
        }

        embeddedCache = { ok: true, mcDate, mcFull, announcements, error: '' };
      } catch (err) {
        embeddedCache = {
          ok: false,
          mcDate: '',
          mcFull: { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] },
          announcements: {},
          error: err?.message || 'Could not load baseline data from index.html',
        };
      } finally {
        embeddedPromise = null;
      }
      return embeddedCache;
    })();
    return embeddedPromise;
  }

  function isFinancialCompany(sector, group, sub) {
    const s = `${sector || ''} ${group || ''} ${sub || ''}`.toLowerCase();
    return /\b(bank|banks|banking|nbfc|housing finance|microfinance|insurance|life insurance|general insurance|financial service|wealth|asset management|broking|stockbroking|lending)\b/.test(s);
  }

  async function getCompanyBundle(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const [taxFeed, base, liveFund, liveEv, concallFeed] = await Promise.all([
      fetchFeed('taxonomy'),
      loadEmbeddedBaseline(),
      fetchFeed('liveFundamentals'),
      fetchFeed('liveEvents'),
      fetchFeed('concalls'),
    ]);

    let sector = '', group = '', subIndustry = '';
    if (taxFeed.ok && taxFeed.data?.map?.[sym]) {
      const info = taxFeed.data.map[sym];
      if (Array.isArray(info)) {
        sector = taxFeed.data.sectors?.[info[0]] || '';
        group = taxFeed.data.groups?.[info[1]] || '';
        subIndustry = taxFeed.data.subIndustries?.[info[2]] || '';
      } else {
        sector = info.sector || '';
        group = info.group || '';
        subIndustry = info.subIndustry || '';
      }
    }

    const mc = base.mcFull || { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] };
    const mRow = mc.m?.[sym] || null;
    const baseQ = Array.isArray(mc.q?.[sym]) ? mc.q[sym] : [];
    const liveQ = liveFund.ok && Array.isArray(liveFund.data?.q?.[sym]) ? liveFund.data.q[sym] : [];
    const qMap = new Map();
    for (const r of baseQ) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
    for (const r of liveQ) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
    const quarters = [...qMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

    const baseH = Array.isArray(mc.h?.[sym]) ? mc.h[sym] : [];
    const liveH = liveFund.ok && Array.isArray(liveFund.data?.h?.[sym]) ? liveFund.data.h[sym] : [];
    const hMap = new Map();
    for (const r of baseH) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
    for (const r of liveH) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
    const holdings = [...hMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

    const pledgeRow = liveFund.ok ? (liveFund.data?.pledge?.[sym] || null) : null;
    const peHistory = Array.isArray(mc.p?.[sym]) ? mc.p[sym] : [];
    const statements = mc.s?.[sym] || null;
    const xMeta = liveFund.ok ? (liveFund.data?.meta?.[sym] || null) : null;

    // Merge announcements (live-events.json + embedded mcapitalData)
    const anns = [];
    const seenUrl = new Set();
    const liveRows = liveEv.ok ? (Array.isArray(liveEv.data?.events) ? liveEv.data.events : Array.isArray(liveEv.data?.rows) ? liveEv.data.rows : []) : [];
    for (const ev of liveRows) {
      if ((ev?.symbol || '').toUpperCase() !== sym) continue;
      const url = safeExternalUrl(ev.url || ev.pdf || ev.link);
      const key = `${ev.date}|${url || ev.headline || ev.title}`;
      if (seenUrl.has(key)) continue;
      seenUrl.add(key);
      anns.push({
        date: ev.date || '',
        tags: Array.isArray(ev.tags) ? ev.tags : [],
        summary: ev.summary || ev.headline || ev.title || '',
        title: ev.title || ev.headline || '',
        url,
        source: 'Live exchange feed',
      });
    }
    const baseAnns = Array.isArray(base.announcements?.[sym]) ? base.announcements[sym] : [];
    for (const a of baseAnns) {
      if (!Array.isArray(a)) continue;
      const url = safeExternalUrl(a[3]);
      const key = `${a[0]}|${url || a[4]}`;
      if (seenUrl.has(key)) continue;
      seenUrl.add(key);
      anns.push({
        date: a[0] || '',
        tags: Array.isArray(a[1]) ? a[1] : [],
        summary: a[2] || '',
        title: a[4] || '',
        url,
        source: `MCapital snapshot (${base.mcDate})`,
      });
    }
    anns.sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const concalls = concallFeed.ok && Array.isArray(concallFeed.data?.companies?.[sym])
      ? concallFeed.data.companies[sym]
      : [];

    // Peers in same group (or sector fallback)
    const peers = [];
    if (taxFeed.ok && (group || sector) && mc.m) {
      const taxMap = taxFeed.data.map || {};
      const secs = taxFeed.data.sectors || [];
      const grps = taxFeed.data.groups || [];
      for (const [s, info] of Object.entries(taxMap)) {
        if (s === sym) continue;
        const pSec = Array.isArray(info) ? (secs[info[0]] || '') : (info?.sector || '');
        const pGrp = Array.isArray(info) ? (grps[info[1]] || '') : (info?.group || '');
        if ((group && pGrp === group) || (!group && sector && pSec === sector)) {
          const pm = mc.m[s];
          if (pm) {
            peers.push({
              symbol: s,
              name: pm[0] || s,
              mcapCr: pm[1],
              pe: pm[2],
              pb: pm[3],
              divYield: pm[4],
              roe: pm[5],
              roce: pm[6],
              de: pm[7],
              promoter: pm[8],
            });
          }
        }
      }
      peers.sort((a, b) => (Number(b.mcapCr) || 0) - (Number(a.mcapCr) || 0));
    }

    const basisLabel = xMeta?.basis
      ? `${xMeta.basis} (NSE XBRL)`
      : statements
        ? 'Basis not explicitly tagged in baseline export (verify against filing)'
        : liveQ.length
          ? 'NSE XBRL'
          : `MCapital baseline (${base.mcDate || 'undated'}) — verify consolidated vs standalone`;

    return {
      symbol: sym,
      name: mRow?.[0] || xMeta?.name || sym,
      sector,
      group,
      subIndustry,
      isFinancial: isFinancialCompany(sector, group, subIndustry),
      mcDate: base.mcDate,
      baselineOk: base.ok,
      baselineError: base.error,
      liveFundOk: liveFund.ok,
      liveEventsOk: liveEv.ok,
      concallOk: concallFeed.ok,
      concallStatus: concallFeed.ok ? concallFeed.data?.ai_status || null : null,
      basisLabel,
      xMeta,
      ratios: mRow ? {
        mcapCr: mRow[1],
        pe: mRow[2],
        pb: mRow[3],
        divYield: mRow[4],
        roe: mRow[5],
        roce: mRow[6],
        de: mRow[7],
        promoter: mRow[8],
        capTier: mRow[9] || '',
      } : null,
      quarters,
      holdings,
      pledgeRow,
      peHistory,
      statements,
      announcements: anns,
      concalls,
      peers: peers.slice(0, 15),
    };
  }

  window.T1Data = {
    FEEDS,
    fetchFeed,
    getCached,
    readEodSummary,
    readEodSymbol,
    readAllEodData,
    writeEodBackup,
    clearEodDB,
    safeExternalUrl,
    loadEmbeddedBaseline,
    isFinancialCompany,
    getCompanyBundle,
  };
})();
