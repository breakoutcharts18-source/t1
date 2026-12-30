'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'scripts', 'today_desk.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'scripts', 'upgrade.css'), 'utf8');

const win = {
  BC: {
    register() {},
    esc: s => String(s ?? ''),
    addToWatchlist: () => true,
    toast() {},
  },
  addEventListener() {},
  dispatchEvent() {},
};
vm.runInNewContext(src, {
  window: win,
  document: { getElementById: () => null, createElement: () => ({}) },
  localStorage: { length: 0, key: () => null, getItem: () => null, setItem() {} },
  fetch: async () => ({ ok: false, status: 404 }),
  CustomEvent: class CustomEvent {},
  console,
});

const tools = win.__t1TodayTools;
assert.ok(tools && typeof tools.parseWatchlistInput === 'function', 'missing parseWatchlistInput');
assert.equal(typeof tools.isBackupKey, 'function', 'missing isBackupKey');

// Zerodha Kite CSV
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Instrument,Qty.,Avg. cost,LTP\n"INFY",10,1800,1950\n"RELIANCE-EQ",5,2400,2500\nTOTAL,,,')),
  ['INFY', 'RELIANCE']
);

// Upstox / generic CSV with suffixes & RE entitlement
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Trading Symbol,ISIN,Quantity\nTCS.NS,INE467B01029,4\nHDFCBANK-EQ,INE040A01034,8\nFOO-RE1,INE999,1')),
  ['TCS', 'HDFCBANK']
);

// Groww CSV (Stock Name with spaces ignored when Symbol column exists)
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Stock Name,Symbol,Quantity\n"Tata Consultancy Services",TCS,3\n"Infosys Ltd",INFY.BO,5')),
  ['TCS', 'INFY']
);

// Plain ticker paste
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('nse:tcs, INFY.NS\nMANKIND-EQ  mankind  SYMBOL QTY 12345')),
  ['TCS', 'INFY', 'MANKIND']
);

// Backup key filter
assert.equal(tools.isBackupKey('breakouts-research-v1'), true);
assert.equal(tools.isBackupKey('bcl-log-scale-v1'), true);
assert.equal(tools.isBackupKey('t1-swing-board-v1'), true);
assert.equal(tools.isBackupKey('breakouts-server-radar-v1'), false);
assert.equal(tools.isBackupKey('breakouts-index-500'), false);
assert.equal(tools.isBackupKey('unrelated'), false);

// UI & layout markers (static-safe: zero /api/ calls)
assert.ok(src.includes('id="tdImportBtn"'), 'missing tdImportBtn');
assert.ok(src.includes('id="tdBackupBtn"'), 'missing tdBackupBtn');
assert.ok(src.includes('id="tdOpenAplus"'), 'missing tdOpenAplus');
assert.ok(!src.includes('.slice(0, 160)'), 'Today must never silently truncate snap.active at 160 rows');
assert.ok(src.includes('useLiveBars: false'), 'Today must not depend on on-demand chart cache');
assert.ok(src.includes("addEventListener('bc-scan-ready'"), 'Today must re-render when scan.json finishes');
assert.ok(src.includes('flex-wrap:nowrap;overflow-x:auto'), 'tablist should stay single-row');
assert.ok(!src.includes('/api/'), 'public today_desk.js must not hardcode /api/ routes');
assert.ok(css.includes('.bc-page { padding-bottom: 72px; }'), 'missing .bc-page bottom padding');
assert.ok(css.includes('.bc-panel-head .bc-tabs[role="tablist"]'), 'missing single-row tablist CSS');

// Task 01 acceptance checks: 650-row fixture, winner at row 601, shuffle & chart-cache invariance, failure safeguards
const AP = require(path.join(root, 'scripts', 'aplus_screener.js'));
const SCAN = require(path.join(root, 'scripts', 'scan_engine.js'));
const latest = '2026-10-18';
const mkBars = (base, step, vol, breakout = false) => {
  const arr = Array.from({ length: 140 }, (_, i) => {
    const c = base + i * step;
    const d = new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10);
    const bVol = i === 139 && breakout ? vol * 2.5 : (i >= 125 ? vol * 0.45 : vol);
    return [d, +(c * 0.998).toFixed(2), +(c * 1.008).toFixed(2), +(c * 0.992).toFixed(2), +c.toFixed(2), Math.round(bVol)];
  });
  arr[139][0] = latest;
  if (breakout) {
    const prevHigh = Math.max(...arr.slice(-21, -1).map(x => x[2]));
    arr[139][4] = +(prevHigh * 1.012).toFixed(2);
    arr[139][2] = +(prevHigh * 1.018).toFixed(2);
    arr[139][1] = +(prevHigh * 1.002).toFixed(2);
    arr[139][3] = +(prevHigh * 0.999).toFixed(2);
  }
  return arr;
};
const active650 = [];
const series650 = {};
const scanMap650 = new Map();
for (let i = 0; i < 650; i++) {
  const sym = i === 600 ? 'WIN601' : 'SYM' + String(i).padStart(3, '0');
  const isWin = i === 600;
  const isRow5 = i === 4;
  const bars = mkBars(isWin ? 130 : 80, isWin ? 0.5 : 0.28, 500000, isWin || isRow5);
  const c = bars[139][4];
  const st = {
    symbol: sym, date: latest, close: c,
    rs: isWin ? 99 : (isRow5 ? 88 : 50),
    turn: isWin ? 60 : (isRow5 ? 12 : 10),
    adr: isWin ? 1.8 : 2.5,
    s20: +(c * 0.97).toFixed(2), s50: +(c * 0.93).toFixed(2), s200: +(c * 0.80).toFixed(2),
    near: isWin ? -1 : -3, rvol: isWin || isRow5 ? 2.5 : 1.0, change: isWin || isRow5 ? 2.0 : 0.2,
    gap: 1.2, industry: 'Capital Goods',
  };
  active650.push(st);
  series650[sym] = bars;
  const scFull = SCAN.evaluate(sym, bars, bars, { symbol: sym, rs: st.rs, name: sym, sector: 'Industrials' }, latest);
  scanMap650.set(sym, SCAN.compactRow(scFull));
}
const evalWithCache = (rows, loadedSet) => AP.evaluateUniverse({
  snap: {
    latest,
    active: rows,
    sectors: [{ name: 'Industrials', quadrant: 'Leading', rank: 1, r21: 5 }],
    series: sym => (loadedSet.has(sym) ? series650[sym] : []),
  },
  scanMap: scanMap650,
  scanState: 'ready',
  requireScan: true,
  checksReadyOverride: true,
  stages: ['CONFIRMED BREAKOUT', 'RETEST', 'NEAR PIVOT'],
  displayLimit: 5,
  useLiveBars: false,
});
const res0 = evalWithCache(active650, new Set());
const res1 = evalWithCache(active650, new Set(['SYM004']));
const resAll = evalWithCache(active650, new Set(active650.map(x => x.symbol)));
assert.equal(res0.status, 'complete');
assert.equal(res0.counts.evaluated, 650);
assert.equal(res0.displayedRows[0].symbol, 'WIN601', 'strongest candidate at row 601 must rank first');
assert.deepEqual(res0.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`), res1.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`));
assert.deepEqual(res0.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`), resAll.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`));

// Shuffled input produces identical ranking
const shuffled = active650.slice().reverse();
const resShuf = evalWithCache(shuffled, new Set());
assert.deepEqual(resShuf.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`), res0.displayedRows.map(r => `${r.symbol}:${r.score}:${r.stage}`));

// Today vs Radar matching-stage symbol parity
const radarAll = AP.evaluateUniverse({
  snap: { latest, active: active650, sectors: [{ name: 'Industrials', quadrant: 'Leading', rank: 1, r21: 5 }] },
  scanMap: scanMap650, scanState: 'ready', requireScan: true, checksReadyOverride: true,
  stages: ['EARLY WATCH', 'NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST'], displayLimit: -1,
});
assert.deepEqual(
  radarAll.eligibleRows.filter(r => r.stage !== 'EARLY WATCH').map(r => r.symbol),
  res0.eligibleRows.map(r => r.symbol),
  'Today and Radar matching stage subset must agree symbol-for-symbol'
);

// Absent scan, stale row, unresolved action, missing precomputed cannot yield false all-clear
const noScan = AP.evaluateUniverse({ snap: { latest, active: active650 }, scanMap: null, scanState: 'failed', requireScan: true });
assert.equal(noScan.status, 'unavailable');
const dirty = active650.slice(0, 5).map((r, i) => i === 0 ? { ...r, date: '2026-10-17' } : i === 1 ? { ...r, adjustmentStatus: 'unresolved' } : r);
const dirtyRes = evalWithCache(dirty, new Set());
assert.equal(dirtyRes.status, 'incomplete');
assert.ok(dirtyRes.counts.exclusionsByReason.stale_session >= 1);
assert.ok(dirtyRes.counts.exclusionsByReason.unresolved_adjustment >= 1);

const noPreMap = new Map([...scanMap650.entries()].slice(0, 5).map(([k, v]) => [k, { ...v, aplus: null }]));
const noPreRes = AP.evaluateUniverse({ snap: { latest, active: active650.slice(0, 5) }, scanMap: noPreMap, scanState: 'ready', requireScan: true, checksReadyOverride: true });
assert.equal(noPreRes.status, 'incomplete');
assert.equal(noPreRes.counts.missingPrecomputed, 5);

// Fully evaluated zero-match session may return status='complete' with 0 eligible
const noMatchRows = active650.slice(0, 10).map(r => ({ ...r, rs: 30 }));
const noMatchRes = evalWithCache(noMatchRows, new Set());
assert.equal(noMatchRes.status, 'complete');
assert.equal(noMatchRes.counts.eligible, 0);
assert.equal(noMatchRes.counts.displayed, 0);

// Task 14 & Follow-up 03: Verified backup restore rollback, partial-recovery warning, strict schema & cross-project rejection
const BK_SCHEMA = 't1-workspace-backup-v1';
const storeData = new Map([['breakouts-research-v1', '{"old":1}'], ['t1-swing-board-v1', '{"plans":["keep"]}']]);
let writes = 0;
const flakyStorage = {
  getItem: k => (storeData.has(k) ? storeData.get(k) : null),
  setItem: (k, v) => {
    writes++;
    if (writes === 2) throw new Error('QuotaExceededError');
    storeData.set(k, v);
  },
  removeItem: k => storeData.delete(k),
};
assert.throws(() => tools.restoreBackupPayload({ keys: [] }, flakyStorage), /Unsupported backup schema/);
assert.throws(() => tools.restoreBackupPayload({ schema: BK_SCHEMA, keys: [] }, flakyStorage), /Invalid backup JSON/);
assert.throws(() => tools.restoreBackupPayload({ schema: 'unknown-v9', keys: { 'breakouts-research-v1': {} } }, flakyStorage), /Unsupported backup schema/);
assert.throws(() => tools.restoreBackupPayload({ schema: BK_SCHEMA, keys: { 'breakouts-swing-v1:/other/plans-actual': [] } }, flakyStorage), /cross-project/);
assert.throws(
  () => tools.restoreBackupPayload({ schema: BK_SCHEMA, keys: { 'breakouts-research-v1': { new: 2 }, 't1-swing-board-v1': { plans: ['overwrite'] } } }, flakyStorage),
  /verified equal to original/
);
assert.equal(storeData.get('breakouts-research-v1'), '{"old":1}', 'prior key must be restored and verified equal on recoverable quota failure');
assert.equal(storeData.get('t1-swing-board-v1'), '{"plans":["keep"]}', 'untouched key must stay intact');

// Probe 03: First write succeeds, second AND all rollback writes fail -> MUST report PARTIAL RECOVERY WARNING naming differing key (never intact!)
const p03Orig = new Map([['breakouts-watchlist-v1', '["TESTA"]'], ['breakouts-portfolio-v1', '{"capital":100000}']]);
let p03Writes = 0;
const unrecoverableStore = {
  getItem: k => (p03Orig.has(k) ? p03Orig.get(k) : null),
  setItem: (k, v) => {
    if (++p03Writes > 1) throw new Error('simulated write failure');
    p03Orig.set(k, String(v));
  },
  removeItem: k => p03Orig.delete(k),
};
let p03Err = null;
try {
  tools.restoreBackupPayload({
    schema: BK_SCHEMA,
    keys: { 'breakouts-watchlist-v1': ['TESTB'], 'breakouts-portfolio-v1': { capital: 200000 } },
  }, unrecoverableStore);
} catch (e) { p03Err = e; }
assert.ok(p03Err, 'Unrecoverable restore must throw');
assert.match(p03Err.message, /PARTIAL RECOVERY WARNING/);
assert.match(p03Err.message, /breakouts-watchlist-v1/);
assert.ok(!/previous records intact/i.test(p03Err.message), 'Must never claim intact when differing keys exist');
assert.deepEqual(Array.from(p03Err.recovery.differingKeys), ['breakouts-watchlist-v1']);

// Idempotent re-import & absent-key removal on rollback
const okMap = new Map([['breakouts-watchlist-v1', '["A"]']]);
let okWrites = 0;
const okStore = {
  getItem: k => (okMap.has(k) ? okMap.get(k) : null),
  setItem: (k, v) => { okWrites++; okMap.set(k, String(v)); },
  removeItem: k => okMap.delete(k),
};
assert.equal(tools.restoreBackupPayload({ schema: BK_SCHEMA, keys: { 'breakouts-watchlist-v1': ['A'] } }, okStore), 0);
assert.equal(okWrites, 0, 'Idempotent re-import must perform zero writes');
assert.equal(tools.restoreBackupPayload({ schema: BK_SCHEMA, keys: { 'breakouts-research-v1': { x: 1 } } }, okStore), 1);

console.log('test_today_tools.cjs: all assertions passed');
