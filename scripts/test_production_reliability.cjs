'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sebi-rules.json'), 'utf8'));

// 1. swing_engine.js 2027 NSE calendar
const Swing = require('./swing_engine.js');
for (const h of rules.trading_holidays_2027) {
  assert.equal(Swing.covered(h), true, `2027 must be covered: ${h}`);
  assert.equal(Swing.session(h), false, `2027 holiday must be closed: ${h}`);
}
assert.equal(Swing.expected(new Date('2027-01-26T11:00:00Z')), '2027-01-25');
assert.equal(Swing.session('2027-01-27'), true);

// 2. entry_monitor.js holiday alignment & buildLabBooks filteredOpenCount
const EM = require('./entry_monitor.js');
for (const yr of ['trading_holidays_2026', 'trading_holidays_2027']) {
  for (const d of rules[yr]) {
    assert.ok(EM.NSE_HOLIDAYS_DEFAULT.has(d), `entry_monitor missing ${yr} holiday ${d}`);
  }
}
const books = EM.buildLabBooks(
  { session_date: '2027-01-01', technical_alpha: { picks: [] } },
  {
    lastDate: '2027-01-01',
    simOpenCount: 9,
    portFiltered: { openPositions: Array.from({ length: 9 }, (_, i) => ({ sym: `S${i}` })) },
    openTrades: Array.from({ length: 36 }, (_, i) => ({ sym: `S${i}`, d_in: '2026-12-20', entry: 100, stop: 95, target: 115 })),
    closedTrades: [],
    signals: [],
    forming: [],
  },
  { open: [], pending: [], closed: [] },
  () => null,
  () => null
);
assert.equal(books.swing.open.length, 36);
assert.equal(books.swing.filteredOpenCount, 9);

// 3. nse_diag.js v5.0 schema + legacy MCP compatibility
async function testNseDiag() {
  const diagSrc = fs.readFileSync(path.join(ROOT, 'scripts/core/nse_diag.js'), 'utf8');
  const els = {};
  const makeEl = () => ({ textContent: '', className: '', disabled: false, open: false, addEventListener() {}, click() {}, showModal() {}, close() {} });
  const runWith = async payload => {
    const listeners = {};
    const ctx = {
      URL, AbortController, setTimeout, clearTimeout, Date, Number, Object, String, Array, Error,
      location: { protocol: 'https:', origin: 'https://example.org', href: 'https://example.org/t1/' },
      document: {
        getElementById: id => (els[id] ||= makeEl()),
        addEventListener: (ev, fn) => { listeners[ev] = fn; },
      },
      fetch: async () => ({ ok: true, status: 200, json: async () => payload }),
    };
    vm.runInNewContext(diagSrc, ctx);
    listeners.DOMContentLoaded();
    const clickHandlers = {};
    // Re-run with captured click listener on nseDiag-connect
    const connectEl = {
      disabled: false,
      addEventListener: (ev, fn) => { clickHandlers[ev] = fn; },
    };
    els['nseDiag-connect'] = connectEl;
    listeners.DOMContentLoaded();
    await clickHandlers.click();
    return { status: els['nseDiag-status'].textContent, cls: els['nseDiag-status'].className, log: els['nseDiag-log'].textContent };
  };
  const v5 = await runWith({
    schema: 1,
    diagnostic_version: '5.0',
    checked_at_utc: new Date().toISOString(),
    status: 'available',
    latest_session: '2027-01-01',
    age_days: 1,
    available_sessions: 507,
    source_type: 'published_github_eod_archive',
    source_commit: 'a'.repeat(40),
    external_requests: false,
    recent_session_checks: { '2027-01-01': { status: 'available', eq_symbols: 2834 } },
    daily_feed: { note: 'EOD only.' },
  });
  assert.equal(v5.cls, 'ok');
  assert.match(v5.status, /Published EOD archive validated/);
  assert.match(v5.log, /2834 EQ/);

  const badV5 = await runWith({ schema: 1, diagnostic_version: '5.0', checked_at_utc: new Date().toISOString(), status: 'bogus', latest_session: '2027-01-01' });
  assert.equal(badV5.cls, 'bad');
  assert.match(badV5.status, /Invalid diagnostic report/);

  const legacy = await runWith({
    schema: 1,
    checked_at: new Date().toISOString(),
    market_data_published: false,
    status: 'connected',
    tool_count: 5,
    sample: 'RELIANCE',
    steps: [],
  });
  assert.equal(legacy.cls, 'ok');
  assert.match(legacy.status, /Server connection succeeded/);
}

// 4. intraday_feed.cjs combine() freshness priority & non-regressing merge
const intradayFeed = require('./intraday_feed.cjs');
const mergedStale = intradayFeed.combine(
  {
    schema: 't1-intraday-v1', date: '2027-01-01', version: 'a'.repeat(24),
    levels: { ABC: {} },
    rows: { ABC: { source: 'Groww delayed', five: { t: 840, c: 105 }, three: { t: 840, c: 105 }, counts: [95, 158] } },
  },
  {
    schema: 't1-intraday-v1', date: '2027-01-01', version: 'a'.repeat(24),
    levels: { ABC: {} },
    rows: { ABC: { source: 'Yahoo Finance', five: { t: 600, c: 100 }, three: { t: 600, c: 100 }, counts: [15, 25] } },
  }
);
assert.equal(mergedStale.rows.ABC.source, 'Groww delayed', 'Stale Yahoo must never overwrite fresher Groww');
assert.equal(mergedStale.rows.ABC.five.t, 840);

const mergedSameSrc = intradayFeed.combine(
  {
    schema: 't1-intraday-v1', date: '2027-01-01', version: 'a'.repeat(24),
    levels: { ABC: {} },
    rows: { ABC: { source: 'Yahoo Finance', five: { t: 840, c: 105 }, three: { t: 837, c: 104 }, bull: { t: 840 }, wave: null, counts: [95, 157] } },
  },
  {
    schema: 't1-intraday-v1', date: '2027-01-01', version: 'a'.repeat(24),
    levels: { ABC: {} },
    rows: { ABC: { source: 'Yahoo Finance', five: { t: 835, c: 103 }, three: { t: 840, c: 105 }, bull: null, wave: { t: 840 }, counts: [94, 158] } },
  }
);
assert.equal(mergedSameSrc.rows.ABC.five.t, 840, 'Must preserve newer 5m bar');
assert.equal(mergedSameSrc.rows.ABC.three.t, 840, 'Must advance 3m bar when tie max matches');
assert.deepEqual(mergedSameSrc.rows.ABC.wave, { t: 840 });

// 5. yahoo_quotes.js previousClose > chartPreviousClose
const yq = require('./yahoo_quotes.js');
const parsedQ = yq.parseQuote({
  chart: {
    result: [{
      meta: { symbol: 'RELIANCE.NS', regularMarketPrice: 1300, previousClose: 1290, chartPreviousClose: 1000, currency: 'INR', regularMarketTime: 1735800000 },
    }],
  },
}, 'RELIANCE.NS');
assert.ok(Math.abs(parsedQ.changePct - ((1300 / 1290 - 1) * 100)) < 1e-9, `Expected ~0.775%, got ${parsedQ.changePct}`);

// 6. workers/yahoo-proxy/worker.js chartPreviousClose zero guard
const workerSrc = fs.readFileSync(path.join(ROOT, 'workers/yahoo-proxy/worker.js'), 'utf8');
const wCtx = { Number, String, Array, Object, Math, Map, Set, Date, JSON, console };
vm.runInNewContext(workerSrc.slice(0, workerSrc.indexOf('export default {')) + '\nglobalThis.parseSparkChunk = parseSparkChunk;', wCtx);
const wIdx = {}, wQuotes = {};
wCtx.parseSparkChunk({
  spark: { result: [{ symbol: 'TEST.NS', response: [{ meta: { symbol: 'TEST.NS', regularMarketPrice: 100, previousClose: null, chartPreviousClose: 0, regularMarketTime: 1735800000 } }] }] },
}, wIdx, wQuotes);
assert.equal(wQuotes.TEST[1], null, 'Zero chartPreviousClose must become null');

// 7. sw.js cache poisoning guard & dynamic prefixes
const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
assert.ok(swSrc.includes("'/research-health.json'"));
assert.ok(swSrc.includes("'/alpha/reports/'"));
assert.ok(swSrc.includes('const isShellRoute = url.pathname.endsWith(\'/index.html\') || url.pathname.endsWith(\'/\');'));

// 8. indicators.js zero-volume denominator guard
const Ind = require('./core/indicators.js');
const zeroVolBars = Array.from({ length: 260 }, (_, i) => [
  new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10),
  100, 102, 99, 101, 0,
]);
const indRes = Ind.calc('ZEROVOL', zeroVolBars, { mode: 'actual' });
assert.ok(Number.isNaN(indRes.vol), 'Zero denominator vol must be NaN, not Infinity');
assert.ok(Number.isNaN(indRes.rvol), 'Zero denominator rvol must be NaN, not Infinity');

// 9. market_health_engine.js stale benchmark disclosure
const MH = require('./market_health_engine.js');
const mhRes = MH.build({
  breadth: { revision: 'r', latest: '2027-01-01', history: [{ date: '2027-01-01', breadthRegime: 55 }] },
  groups: { latest: '2027-01-01', sectors: [{ avgRs: 65 }], rrgSectors: [{ quadrant: 'Leading' }] },
  latest: '2027-01-01',
  benchmark: { symbol: 'NIFTY 500', latest: '2026-12-30', summary: { last: 23000, sma50: 22900, sma200: 22000, vsSma50Pct: 0.4, vsSma200Pct: 4.5, off52whPct: -2, distDays25: 2 } },
});
assert.equal(mhRes.benchmarkContext.stale, true);
assert.equal(mhRes.confidence, 'limited');

// 10. aplus_screener.js ELEVATED red-flag gating
const AP = require('./aplus_screener.js');
const apEval = AP.evaluateStock('RFTEST', {
  tech: { symbol: 'RFTEST', date: '2027-01-01', close: 105, turn: 10, adr: 3, rs: 92, s50: 98, s200: 90, near: -2, pivot: 100, rvol: 1.8, change: 4 },
  redFlags: { level: 'ELEVATED', flags: ['pledge'] },
  latestSession: '2027-01-01',
});
assert.equal(apEval.aplusEligible, false, 'ELEVATED red flag must block aplusEligible');
assert.ok(apEval.eligibilityIssues.some(r => /ELEVATED/.test(r)));

// 11. trade_lab.js phantom +3R win on retest gap-down
const TL = require('./trade_lab.js');
const tlBars = [];
for (let i = 0; i < 65; i++) {
  const d = new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
  tlBars.push([d, 100, 102, 99, 100, 500000]);
}
// Signal bar i=40, retest entry bar j=41 gaps BELOW stop (low/open=95, pivot=100, stop=98)
tlBars[40] = [tlBars[40][0], 99, 102, 98, 101, 1000000];
tlBars[41] = [tlBars[41][0], 95, 96, 94, 95.5, 1000000];
const tlRes = TL.simulate({ a: tlBars, i: 40, pivot: 100 }, 'retest', 'pivot', 'target3');
if (tlRes !== null) {
  assert.ok(tlRes.ret <= 0, `Gap-down below stop must never produce a positive return (got ${tlRes.ret})`);
}

// 12. portfolio_sim_engine.js resolveActivePlans tie-break
const PS = require('./portfolio_sim_engine.js');
const resolvedPlans = PS.resolveActivePlans([
  { symbol: 'ABC', saved: '2027-01-01T10:00:00Z', status: 'active', pivot: 110 },
  { symbol: 'ABC', status: 'active', pivot: 90 },
]);
assert.equal(resolvedPlans.activeBySym.get('ABC').pivot, 110, 'Untimestamped record must never overwrite timestamped plan');

// 13. ISIN & symbol history invalid calendar dates
const isinHist = require('./nse_isin_universe_history.cjs');
const symHist = require('./nse_symbol_history.cjs');
assert.equal(isinHist.snapshotAt({ schema: 't1-nse-isin-universe-history-v1', firstDate: '2026-01-01', latest: '2026-12-31', base: [] }, '2026-02-31'), null);
assert.equal(symHist.resolveIsinAt({ schema: 't1-nse-isin-symbol-history-v1', asOfDate: '2026-12-31', securities: [] }, 'INE000000001', '2026-02-31'), null);

// 14. market_lab_data.js invalid placeholders & duplicate ZOMATO
const ML = require('./market_lab_data.js');
assert.ok(!ML.smChips.INSURANCE.includes('MAXHEALTH_X'));
assert.ok(!ML.smChips.NEW_AGE.includes('DELHIVERY_X'));
assert.ok(!ML.smChips.NEW_AGE.includes('ZOMATO'));
assert.ok(ML.smChips.NEW_AGE.includes('ETERNAL'));

// 15. research_hub.js & live_overlay.js & eod-auto-sync.yml source invariants
const rhSrc = fs.readFileSync(path.join(ROOT, 'scripts/research_hub.js'), 'utf8');
assert.ok(!rhSrc.includes('AI concall summaries'));
assert.ok(!rhSrc.includes('Concalls &amp; AI Summaries'));
const loSrc = fs.readFileSync(path.join(ROOT, 'scripts/live_overlay.js'), 'utf8');
assert.ok(loSrc.includes("lastStatus = snapshot ? (lastError ? 'stale' : 'ok') : lastError ? 'error' : 'waiting';"));
const syncYml = fs.readFileSync(path.join(ROOT, '.github/workflows/eod-auto-sync.yml'), 'utf8');
assert.ok(syncYml.includes('max_bytes=12_000_000'));
assert.ok(syncYml.includes('data/sebi-rules.json'));
assert.ok(!syncYml.includes('skipping dispatch decision'));
const runMjs = fs.readFileSync(path.join(ROOT, 'scripts/paper/run.mjs'), 'utf8');
assert.ok(runMjs.includes('{history:paperHistories(null)}'));
const sourceMjs = fs.readFileSync(path.join(ROOT, 'scripts/paper/source.mjs'), 'utf8');
assert.ok(sourceMjs.includes('query1.finance.yahoo.com/v7/finance/spark'));

// 16. insights.js calendarGap 2027 default coverage
const insSrc = fs.readFileSync(path.join(ROOT, 'scripts/insights.js'), 'utf8');
assert.ok(insSrc.includes("d.startsWith('2027-')"));

// 17. worker.js calendar, canonical single-symbol cache key, index allowlist, nosniff, and delayCaveat
const wkSrc = fs.readFileSync(path.join(ROOT, 'workers/yahoo-proxy/worker.js'), 'utf8');
assert.ok(wkSrc.includes("'2027-10-29'") && wkSrc.includes("NSE_SPECIAL_REGULAR = new Set(['2026-02-01'])"));
assert.ok(wkSrc.includes("canonSingle.searchParams.set('symbol', sym)"));
assert.ok(wkSrc.includes("'X-Content-Type-Options': 'nosniff'"));
assert.ok(wkSrc.includes("if (INDEX_LABELS[clean]) return clean;"));
assert.ok(wkSrc.includes("delayCaveat"));

// 18. eod_client honest mirror label + chart_host cache eviction
const eodSrc = fs.readFileSync(path.join(ROOT, 'scripts/eod_client.js'), 'utf8');
assert.ok(eodSrc.includes("'Public EOD mirror'") && !eodSrc.includes("'NSE EOD archive'"));
const chSrc = fs.readFileSync(path.join(ROOT, 'scripts/core/chart_host.js'), 'utf8');
assert.ok(chSrc.includes('function pruneOldChartCaches('));

// 19. entry_monitor V2 fixes: special session, pinned expiry, FAILED_BD_REVERSAL, eod.high, inv.date, 3.5xATR docstring
const emSrc = fs.readFileSync(path.join(ROOT, 'scripts/entry_monitor.js'), 'utf8');
assert.ok(emSrc.includes("NSE_SPECIAL_REGULAR = new Set(['2026-02-01'])"));
assert.ok(emSrc.includes('3.5×ATR'));
assert.ok(emSrc.includes("new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR', 'FAILED_BD_REVERSAL'])"));
assert.ok(emSrc.includes('const latestSeen = sessionDate && sessionDate > fillDate ? sessionDate : fillDate;'));
assert.ok(emSrc.includes('(!inv.date || inv.date >= pos.entryDate)'));
const lbSrc = fs.readFileSync(path.join(ROOT, 'scripts/lab_brain.js'), 'utf8');
assert.ok(lbSrc.includes("'FAILED_BD_REVERSAL'"));

// 20. trade_planner_engine reads portfolioSuitability?.portfolioSuitability
const tpSrc = fs.readFileSync(path.join(ROOT, 'scripts/trade_planner_engine.js'), 'utf8');
assert.ok(tpSrc.includes('portfolioSuitability?.portfolioSuitability'));

// 21. portfolio_sim_engine distinguishes breached stop from missing stop
const psSrc = fs.readFileSync(path.join(ROOT, 'scripts/portfolio_sim_engine.js'), 'utf8');
assert.ok(psSrc.includes('else if (!(finite(stop) && stop > 0))'));

// 22. aplus_screener checks >18% SMA50 EXTENDED before CONFIRMED BREAKOUT
const apSrc = fs.readFileSync(path.join(ROOT, 'scripts/aplus_screener.js'), 'utf8');
assert.ok(apSrc.indexOf('ext50Pct > 18') < apSrc.indexOf("stage = 'CONFIRMED BREAKOUT'"));

// 23. swing_lab_engine guards flat-bar hammer and tautological reconciliation
const slSrc = fs.readFileSync(path.join(ROOT, 'scripts/swing_lab_engine.js'), 'utf8');
assert.ok(slSrc.includes('hammer[i] = rng[i] > 0 &&'));
assert.ok(slSrc.includes('!Number.isFinite(cash) || !Number.isFinite(mtm) || !Number.isFinite(eq)'));

// 24. three_bo_view prefers explicit snap.version & live_overlay avoids hardcoded 3-5m claim
const boSrc = fs.readFileSync(path.join(ROOT, 'scripts/three_bo_view.js'), 'utf8');
assert.ok(boSrc.includes('snap?.version'));
const loSrcV2 = fs.readFileSync(path.join(ROOT, 'scripts/live_overlay.js'), 'utf8');
assert.ok(!loSrcV2.includes("|| '3-5'") && loSrcV2.includes("|| 'delayed'"));

testNseDiag().then(() => {
  console.log('All T1 production reliability JS regression checks passed (24/24 groups).');
}).catch(err => {
  console.error(err);
  process.exitCode = 1;
});
