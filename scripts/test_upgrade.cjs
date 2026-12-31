'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const BC = require('./upgrade_core.js');
assert.equal(BC.normalizeSearch(' TCS.NS '), 'TCS');
assert.equal(BC.normalizeSearch('INCRDFIN.ns results'), 'INCRDFIN results');
assert.equal(BC.normalizeSearch('M&M.BO'), 'M&M');
assert.equal(BC.normalizeSearch('A.Bond'), 'A.Bond');

// 1. Check JS syntax on every new script & service worker
const root = path.resolve(__dirname, '..');
const files = [
  'scripts/upgrade_core.js',
  'scripts/swing_evidence.js',
  'scripts/swing_growth_view.js',
  'scripts/swing_trial.js',
  'scripts/swing_screen.js',
  'scripts/swing_board.js',
  'scripts/swing_board_view.js',
  'scripts/intelligence_engine.js',
  'scripts/overview_market.js',
  'scripts/today_desk.js',
  'scripts/sector_rotation.js',
  'scripts/compare_desk.js',
  'scripts/portfolio_desk.js',
  'scripts/flows_desk.js',
  'scripts/research_hub.js',
  'scripts/alerts_briefing.js',
  'scripts/alpha_view.js',
  'scripts/swing_lab_view.js',
  'scripts/entry_monitor.js',
  'scripts/lab_brain.js',
  'scripts/smart_money.js',
  'scripts/smart_radar.js',
  'scripts/intel_desks.js',
  'scripts/edge_bt.js',
  'scripts/chart.js',
  'scripts/upgrade_shell.js',
  'scripts/live_overlay.js',
  'scripts/pwa.js',
  'sw.js',
];
for (const f of files) {
  execFileSync('node', ['--check', path.join(root, f)]);
}
execFileSync(process.execPath, ['--test', path.join(root, 'scripts/test_swing_board.cjs'),
  path.join(root, 'scripts/test_overview_market.cjs'),
  path.join(root, 'scripts/test_swing_evidence.cjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(root, 'scripts/test_entry_monitor.cjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(root, 'scripts/test_lab_brain.cjs')], { stdio: 'inherit' });
execFileSync(process.execPath, ['--test', path.join(root, 'scripts/test_intraday.cjs')], { stdio: 'inherit' });
// Minimal navigation keeps core workspaces visible and moves secondary tools into More.
const shellSrc = fs.readFileSync(path.join(root, 'scripts/upgrade_shell.js'), 'utf8');
for (const route of ['intraday', 'today', 'sectors', 'groups', 'radar', 'alerts', 'hub', 'scan', 'smartmoney', 'flows', 'events', 'briefing', 'genesis', 'alpha', 'compare', 'assistant', 'swinglab', 'portfolio', 'brokers', 'datahealth']) {
  assert(shellSrc.includes('data-hub="' + route + '"') || shellSrc.includes('data-mhub="' + route + '"'), 'Navigation route missing: ' + route);
}
assert(shellSrc.includes('bcMoreEdgeLab') && shellSrc.includes('bcMoreJournal') && shellSrc.includes('bcMoreTheme'), 'More workspace actions missing');
assert(shellSrc.includes('data-mhub="groups"') && shellSrc.includes('data-mhub="scan"'), 'Mobile More drawer must expose desktop-only Groups and Chart routes');
assert.equal((shellSrc.match(/data-hub="(?:today|sectors|groups|radar|alerts|hub|scan)"/g) || []).length, 7, 'Core navigation should stay focused');
// Regression checks for ISS-002 (honest regime gating claim) & ISS-003 (failed breakouts excluded)
const alphaSrc = fs.readFileSync(path.join(root, 'scripts/alpha_view.js'), 'utf8');
assert(!alphaSrc.includes('Improves Sharpe in both 2013–19 &amp; 2020–23') && !alphaSrc.includes('Improves Sharpe in both 2013-19'), 'ISS-002 false Sharpe claim must stay removed');
const briefSrc = fs.readFileSync(path.join(root, 'scripts/alerts_briefing.js'), 'utf8');
assert(briefSrc.includes('!x.stale && !x.failed && !x.excluded'), 'ISS-003 failed breakout exclusion must remain active');

// 2. Pearson correlation & correlation matrix
const xs = [0.01, 0.02, -0.01, 0.03, 0.0, -0.02, 0.04];
const ys = xs.map(v => v * 2);
const zs = xs.map(v => -v * 1.5);
assert(Math.abs(BC.pearson(xs, ys) - 1) < 1e-9, 'Perfect positive correlation');
assert(Math.abs(BC.pearson(xs, zs) + 1) < 1e-9, 'Perfect negative correlation');
assert(Number.isNaN(BC.pearson([1, 2], [1, 2])), 'Short series returns NaN');

const makeBars = rets => {
  const out = [];
  let px = 100;
  for (let i = 0; i < rets.length + 1; i++) {
    if (i > 0) px *= 1 + rets[i - 1];
    const d = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
    out.push([d, px, px * 1.01, px * 0.99, px, 100000]);
  }
  return out;
};
const sA = makeBars(xs);
const sB = makeBars(ys);
const sC = makeBars(zs);
const mat = BC.correlationMatrix(['A', 'B', 'C'], { A: sA, B: sB, C: sC }, 126);
assert.equal(mat[0][0], 1);
assert(mat[0][1] > 0.99, 'A-B positive corr');
assert(mat[0][2] < -0.99, 'A-C negative corr');

// 3. Normalize series
const normPct = BC.normalizeSeries(sA, 5, true);
assert.equal(normPct.length, 5);
assert.equal(normPct[0].value, 0);
const normIdx = BC.normalizeSeries(sA, 5, false);
assert.equal(normIdx[0].value, 100);

// 4. Max drawdown & trade metrics
const dd = BC.maxDrawdown([100, 120, 90, 110, 130, 117]);
assert(Math.abs(dd.maxDD - -25) < 1e-9, 'Max DD 120 -> 90 is -25%');
const tm = BC.tradeMetrics([
  { pnl: 2000, r: 2, days: 10 },
  { pnl: -1000, r: -1, days: 4 },
  { pnl: 3000, r: 3, days: 12 },
  { pnl: -1000, r: -1, days: 3 },
]);
assert.equal(tm.count, 4);
assert.equal(tm.winRate, 50);
assert.equal(tm.profitFactor, 2.5);
assert(Math.abs(tm.expectancyR - 0.75) < 1e-9);
assert.equal(tm.bestR, 3);
assert.equal(tm.worstR, -1);

// 5. Indian charges & position sizing
const ch = BC.calcIndianCharges(100, 110, 100, true);
assert(ch > 20 && ch < 35, 'Illustrative delivery charge range reasonable: ' + ch);
assert.equal(BC.calcIndianCharges(100, 110, 100, false), 0);
const sz = BC.positionSize({ capital: 500000, riskPct: 1, entry: 1000, stop: 950, target: 1150, includeCharges: true });
assert.equal(sz.qty, 100);
assert.equal(sz.positionVal, 100000);
assert.equal(sz.rr, 3);
assert.equal(sz.ladders.length, 4);
assert.equal(sz.ladders[1].price, 1100);
assert.equal(BC.positionSize({ capital: 100000, riskPct: 1, entry: 100, stop: 110 }), null, 'Invalid stop >= entry');
const capped = BC.positionSize({ capital: 100000, riskPct: 5, entry: 100, stop: 99 });
assert.equal(capped.capped, true);
assert.equal(capped.qty, 1000);

// 6. Sector rotation & RRG coordinates
const longBars = drift => Array.from({ length: 150 }, (_, i) => {
  const px = 100 * Math.pow(1 + drift, i);
  const d = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
  return [d, px, px * 1.01, px * 0.99, px, 200000];
});
const mList = [
  { symbol: 'A1', industry: 'Alpha', close: 150, s20: 140, s50: 130, s200: 110, rs: 92, rsDelta: 8, turn: 10, near: -2, change: 1.5, ret21: 12.5, ret63: 24.0 },
  { symbol: 'A2', industry: 'Alpha', close: 145, s20: 135, s50: 125, s200: 108, rs: 88, rsDelta: 6, turn: 8, near: -3, change: 1.2, ret21: 10.5, ret63: 20.0 },
  { symbol: 'A3', industry: 'Alpha', close: 142, s20: 132, s50: 122, s200: 106, rs: 90, rsDelta: 7, turn: 7, near: -4, change: 1.3, ret21: 11.5, ret63: 22.0 },
  { symbol: 'B1', industry: 'Beta', close: 80, s20: 85, s50: 90, s200: 95, rs: 22, rsDelta: -7, turn: 5, near: -28, change: -1.1, ret21: -6.0, ret63: -15.0 },
  { symbol: 'B2', industry: 'Beta', close: 82, s20: 86, s50: 92, s200: 97, rs: 25, rsDelta: -4, turn: 4, near: -25, change: -0.9, ret21: -4.0, ret63: -12.0 },
  { symbol: 'B3', industry: 'Beta', close: 81, s20: 85, s50: 91, s200: 96, rs: 24, rsDelta: -5, turn: 4, near: -26, change: -1.0, ret21: -5.0, ret63: -13.5 },
];
const sMap = { A1: longBars(0.008), A2: longBars(0.007), A3: longBars(0.0075), B1: longBars(-0.004), B2: longBars(-0.003), B3: longBars(-0.0035) };
const rot = BC.computeSectorRotation(mList, sMap);
assert.equal(rot.sectors.length, 2);
assert.equal(rot.sectors[0].name, 'Alpha');
assert.equal(rot.sectors[0].r21, 11.5, 'ret21 must already be treated as percentage');
assert.equal(rot.sectors[0].r63, 22.0, 'ret63 must already be treated as percentage');
assert.equal(rot.sectors[0].quadrant, 'Leading');
assert.equal(rot.sectors[1].quadrant, 'Lagging');
assert.equal(rot.sectors[0].trail.length, 8);
assert.equal(rot.sectors[0].rank, 1);
assert.equal(typeof rot.sectors[0].move1w, 'number');

// 7. Custom rule & alert evaluation
assert.equal(BC.evaluateRule({ close: 150, rs: 88, turn: 5, near: -4, gap: -1, adr: 3.5, rvol: 1.8, s20: 145, s50: 140, s200: 120, industry: 'Alpha' }, { minRS: 80, minTurn: 2, maxNear: 10, above50: true, fii: 'up' }, { change: 1.2 }), true);
assert.equal(BC.evaluateRule({ close: 150, rs: 65, turn: 5, near: -4, s50: 140 }, { minRS: 80, above50: true }, null), false);
const mMap = new Map([['TEST', { symbol: 'TEST', close: 105, pivot: 100, rs: 85, rvol: 2.1, stale: false }]]);
assert.equal(BC.evaluateAlert({ type: 'price_above', symbol: 'TEST', value: 104 }, mMap, new Map()).triggered, true);
assert.equal(BC.evaluateAlert({ type: 'price_below', symbol: 'TEST', value: 100 }, mMap, new Map()).triggered, false);
assert.equal(BC.evaluateAlert({ type: 'pivot_cross', symbol: 'TEST' }, mMap, new Map()).triggered, true);
assert.equal(BC.evaluateAlert({ type: 'rs_above', symbol: 'TEST', value: 80 }, mMap, new Map()).triggered, true);
assert.equal(BC.evaluateAlert({ type: 'vol_above', symbol: 'TEST', value: 2.5 }, mMap, new Map()).triggered, false);

// 8. CSV escaping
assert.equal(BC.toCSV(['A', 'B'], [['x,y', 'he "said"']]), 'A,B\n"x,y","he ""said"""');

// 9. Manifest & icons exist and manifest parses
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
assert(!sw.includes("'./v2.html'"), 'Retired second terminal must not be cached');
assert(sw.includes('bc-shell-v39') || sw.includes('__BC_CACHE_VERSION__'), 'Single-terminal shell cache must be versioned');
const groupsSuiteSrc = fs.readFileSync(path.join(root, 'scripts/groups_suite.js'), 'utf8');
assert(groupsSuiteSrc.includes('p.benchmarkContext') && groupsSuiteSrc.includes('Benchmark Trend'), 'Market Health view must display joined benchmarkContext');
assert(briefSrc.includes("a.type === 'matched_block'") && briefSrc.includes('value="matched_block">Matched Block Transfer'), 'Alerts must support matched_block rule and dropdown option');
const upgradeCssSrc = fs.readFileSync(path.join(root, 'scripts/upgrade.css'), 'utf8');
assert(upgradeCssSrc.includes('.smr-shell .bc-table tbody td:first-child:not([colspan]){position:sticky;left:0;'), 'Radar STOCK column must be sticky');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
assert(manifest.name && manifest.icons.length >= 2);
for (const ic of manifest.icons) {
  assert(fs.existsSync(path.join(root, ic.src.replace(/^\.\//, ''))), 'Missing icon ' + ic.src);
}

// 9b. Bulk/block deal summarization nets same-day flips, deduplicates cross-tape mirrors, and respects window cutoff
const rawDealsFixture = [
  { symbol: 'ASTEC', investor: 'HRTI PRIVATE LIMITED', date: '2026-12-20', side: 'buy', valueCr: 8.98, price: 100, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'ASTEC', investor: 'HRTI PRIVATE LIMITED', date: '2026-12-20', side: 'sell', valueCr: 9.38, price: 100, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'SYRMA', investor: 'Alpha Fund', date: '2026-12-22', side: 'buy', valueCr: 120.5, price: 1614, dealType: 'BLOCK', exchange: 'NSE' },
  { symbol: 'SYRMA', investor: 'Alpha Fund', date: '2026-12-22', side: 'buy', valueCr: 120.5, price: 1614, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'SYRMA', investor: 'Beta Fund', date: '2026-12-21', side: 'buy', valueCr: 10.0, price: 1600, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'SANSERA', investor: 'Kotak MF', date: '2026-12-16', side: 'buy', valueCr: 544.96, price: 5400, dealType: 'BLOCK', exchange: 'NSE' },
  { symbol: 'SANSERA', investor: 'Kotak MF', date: '2026-12-16', side: 'buy', valueCr: 399.97, price: 5400, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'SANSERA', investor: 'Promoter', date: '2026-12-16', side: 'sell', valueCr: 544.96, price: 5400, dealType: 'BLOCK', exchange: 'NSE' },
  { symbol: 'HRTI_ZERO', investor: 'HRTI PRIVATE LIMITED', date: '2026-12-21', side: 'buy', valueCr: 5.0, price: 100, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'HRTI_ZERO', investor: 'HRTI PRIVATE LIMITED', date: '2026-12-21', side: 'sell', valueCr: 5.0, price: 100, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'OLDCO', investor: 'Long Ago Fund', date: '2026-10-01', side: 'buy', valueCr: 50.0, price: 250, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'MIXED', investor: 'Split Fund', date: '2026-12-23', side: 'buy', valueCr: 15.0, price: 50, dealType: 'BULK', exchange: 'NSE' },
  { symbol: 'MIXED', investor: 'Exit Fund', date: '2026-12-23', side: 'sell', valueCr: 6.0, price: 50, dealType: 'BULK', exchange: 'NSE' },
];
const dealSum = BC.summarizeDeals(rawDealsFixture, { days: 30, windowEnd: '2026-12-24' });
assert.equal(dealSum.bySym.has('OLDCO'), false, 'Deals older than window cutoff must be excluded');
const astec = dealSum.bySym.get('ASTEC');
assert(astec && astec.flipCount === 1 && astec.dirBuyCount === 0 && Math.abs(astec.netCr - -0.4) < 1e-6, 'Same-day round-trip flip must be netted');
const syrma = dealSum.bySym.get('SYRMA');
assert(syrma && syrma.dirBuyCount === 2 && syrma.blockBuyCr === 120.5 && syrma.bulkBuyCr === 10.0 && syrma.overlapCount === 1 && syrma.topBuyer === 'Alpha Fund' && syrma.latestBuyDate === '2026-12-22', 'Cross-tape BULK+BLOCK mirror must not double-count');
const sansera = dealSum.bySym.get('SANSERA');
assert(sansera && Math.abs(sansera.dirBuyCr - 544.96) < 1e-6 && Math.abs(sansera.netCr) < 1e-6, 'Partial overlapping BULK leg at same block price must take max, not sum');
assert(sansera.isMatchedBlock === true && Math.abs(sansera.matchedBlockCr - 544.96) < 1e-6, 'Large balanced block transfer must set isMatchedBlock and matchedBlockCr');
assert.equal(syrma.isMatchedBlock, false, 'Directional net buy must not be classified as matched block');
const mixed = dealSum.bySym.get('MIXED');
assert(mixed && Math.abs(mixed.netCr - 9.0) < 1e-6, 'Directional buys and sells across different clients must net correctly');
assert(BC.formatDealBadge(syrma, true).includes('BLK +₹131cr'), 'Compact bulk badge must format rounded crore value');
assert.equal(BC.formatDealBadge(astec, true), '', 'Sub-0.5cr net flip residue must not render a badge');
assert(BC.formatBlockBadge(sansera, true).includes('Block ₹545cr'), 'Compact matched block badge must format rounded block value');
assert(BC.formatBlockBadge(sansera, false).includes('Match ₹545cr'), 'Table matched block badge must format Match label');
assert.equal(BC.formatBlockBadge(syrma, true), '', 'Directional net buy must not emit matched block badge');
const cleanPins = BC.dedupeDeals(rawDealsFixture);
assert.equal(cleanPins.filter(r => r.symbol === 'HRTI_ZERO').length, 0, 'dedupeDeals must drop zero-net intraday flips');
const syrmaAlphaPins = cleanPins.filter(r => r.symbol === 'SYRMA' && r.investor === 'Alpha Fund');
assert.equal(syrmaAlphaPins.length, 1, 'dedupeDeals must collapse BULK+BLOCK mirror into one pin');
assert.equal(syrmaAlphaPins[0].dealType, 'BLOCK', 'Collapsed mirror pin must retain BLOCK type');
assert(Math.abs(syrmaAlphaPins[0].valueCr - 120.5) < 1e-6, 'Collapsed mirror pin must keep max leg value');
const astecPins = cleanPins.filter(r => r.symbol === 'ASTEC');
assert(astecPins.length === 1 && astecPins[0].nettedFlip === true && astecPins[0].side === 'sell', 'Netted flip residual must flag nettedFlip');

// 10. Verify build_app.mjs determinism
const os = require('node:os');
const b1 = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-t1-'));
const b2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-t2-'));
try {
  execFileSync('node', [path.join(root, 'scripts/build_app.mjs'), b1, '--mode', 'eod'], { cwd: root });
  execFileSync('node', [path.join(root, 'scripts/build_app.mjs'), b2, '--mode', 'eod'], { cwd: root });
  assert.equal(fs.readFileSync(path.join(b1, 'index.html'), 'utf8'), fs.readFileSync(path.join(b2, 'index.html'), 'utf8'), 'build_app.mjs must be deterministic');
} finally {
  fs.rmSync(b1, { recursive: true, force: true });
  fs.rmSync(b2, { recursive: true, force: true });
}

console.log('All upgrade suite unit tests passed.');
