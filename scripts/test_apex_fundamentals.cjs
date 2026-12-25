'use strict';
const assert = require('node:assert/strict');
const apex = require('./apex_fundamentals.js');

// Quality score tests
const strong = apex.computeQualityScore({
  salesYoy: 24, patYoy: 30, opmLatest: 22, opmChg: 1.5,
  roe: 24, roce: 26, de: 0.1, pledgePct: 0, cfoPat: 105,
});
assert.equal(strong.score, 100);
assert.equal(strong.tier, 'High Quality');
assert.equal(strong.checks.length, 7);

const sparse = apex.computeQualityScore({ salesYoy: 10 });
assert.equal(sparse.score, null);
assert.equal(sparse.tier, 'Insufficient data');

const leveraged = apex.computeQualityScore({
  salesYoy: -5, patYoy: -10, opmLatest: 4, opmChg: -2,
  roce: 5, de: 2.5, pledgePct: 40, cfoPat: 20,
});
assert.ok(leveraged.score !== null && leveraged.score < 20);
assert.equal(leveraged.tier, 'Weak');

// Monte Carlo sensitivity tests
const mc = apex.runMonteCarlo({
  baseEps: 40, currentPrice: 1200, growthPct: 15, exitPe: 28, spreadPct: 12, years: 3, trials: 2000,
});
assert.ok(mc);
assert.ok(mc.p10 < mc.p25 && mc.p25 < mc.p50 && mc.p50 < mc.p75 && mc.p75 < mc.p90);
assert.ok(Number.isFinite(mc.mos) && Number.isFinite(mc.aboveCmp));
assert.equal(mc.bins.length, 28);
// Deterministic repeatability
const mc2 = apex.runMonteCarlo({
  baseEps: 40, currentPrice: 1200, growthPct: 15, exitPe: 28, spreadPct: 12, years: 3, trials: 2000,
});
assert.equal(mc.p50, mc2.p50);
// Guard invalid EPS
assert.equal(apex.runMonteCarlo({ baseEps: -5, currentPrice: 100, growthPct: 10, exitPe: 20, spreadPct: 10 }), null);
assert.equal(apex.runMonteCarlo({ baseEps: NaN, currentPrice: 100, growthPct: 10, exitPe: 20, spreadPct: 10 }), null);

// P&L value flow tests
const flowXbrl = apex.buildPnLFlow({
  reporting_basis: 'Consolidated',
  trailing_twelve_months: { rev: 50000, oi: 500, op: 6000, dep: 600, fin: 300, tax: 1400, exc: 0, pat: 4200, eps: 47.3 },
}, []);
assert.ok(flowXbrl);
assert.equal(flowXbrl.label, 'TTM (XBRL)');
assert.equal(flowXbrl.totalIn, 50500);
assert.equal(flowXbrl.opCost, 44000);
assert.equal(flowXbrl.depFin, 900);
assert.equal(flowXbrl.pat, 4200);

const flowFallback = apex.buildPnLFlow(null, [
  ['2025-12-31', 100, 10, 1, 18, 18],
  ['2026-03-31', 110, 11, 1.1, 20, 18.2],
  ['2026-06-30', 120, 12, 1.2, 22, 18.3],
  ['2026-09-30', 130, 15, 1.5, 25, 19.2],
]);
assert.ok(flowFallback);
assert.equal(flowFallback.label, 'TTM (4Q sum)');
assert.equal(flowFallback.rev, 460);
assert.equal(flowFallback.pat, 48);

assert.equal(apex.buildPnLFlow(null, []), null);

// Render HTML smoke check
const html = apex.renderHTML({
  sym: 'TITAN', displayName: 'Titan Company Ltd', ind: 'Gems & Jewellery',
  isin: 'INE280A01028', listingDate: '2004-01-01',
  mRow: ['Titan Company Ltd', 425000, 71.8, 18.2, 0.3, 25.2, 20.5, 0.18, 52.9, 'large'],
  tech: { close: 3800, change: 1.2, rs: 78 },
  qRows: [
    ['2025-09-30', 12000, 800, 9, 1300, 10.8],
    ['2025-12-31', 14000, 900, 10, 1450, 10.4],
    ['2026-03-31', 11000, 700, 8, 1150, 10.5],
    ['2026-06-30', 13000, 850, 9.5, 1380, 10.6],
    ['2026-09-30', 14970, 982, 11.06, 1595, 10.7],
  ],
  hRows: [
    ['2026-06-30', 52.9, 16.5, 14.0, 16.6, '', '', '', '', '', ''],
    ['2026-09-30', 52.9, 16.4, 14.2, 16.5, '', '', '', '', '', ''],
  ],
  pledgeRow: ['2026-09-30', 0, 0],
  stmt: { reporting_basis: 'Consolidated', trailing_twelve_months: { rev: 52970, oi: 450, op: 5580, dep: 540, fin: 620, tax: 1120, pat: 3532, eps: 39.8 } },
  annual: { basis: 'consolidated', rows: [
    { year: 2023, revenue: 40000, profit: 3200, eps: 36, cfo: 3000, equity: 11000 },
    { year: 2024, revenue: 45000, profit: 3400, eps: 38, cfo: 3600, equity: 12500 },
    { year: 2025, revenue: 50000, profit: 3600, eps: 40, cfo: 4100, equity: 14200 },
  ] },
  peers: [{ symbol: 'KALYANKJIL', close: 645, rs: 84 }],
  symCalls: [{ date: '2026-11-05', period: 'Q2 FY27', note_model: 'gemini-3.5-flash-lite', pdf: 'https://www.bseindia.com/xml-data/corpfiling/AttachHis/11111111-1111-1111-1111-111111111111.pdf', note_raw_url: 'https://raw.githubusercontent.com/prasoonvj-del/concalls/' + 'a'.repeat(40) + '/summaries/Retail/Titan%20-%20Q2%20FY27.md' }],
  filings: [{ date: '2026-12-24', tags: ['earnings_call'], summary: 'Q3 update scheduled', url: 'https://www.bseindia.com/xml-data/corpfiling/AttachLive/22222222-2222-2222-2222-222222222222.pdf' }],
  symDeals: [{ date: '2026-12-20', dealType: 'BLOCK', side: 'buy', investor: 'HDFC MF', valueCr: 100.5, price: 3790 }],
  mc: { m: { KALYANKJIL: ['Kalyan', 66480, 54.1, 10, 0.2, 15.4, 14.9, 0.4] } },
  allSymOptions: '<option value="TITAN">Titan</option>',
});
assert.ok(html.includes('REVENUE-TO-PROFIT VALUE FLOW CONSTELLATION'));
assert.ok(html.includes('SCENARIO FAIR VALUE (MONTE CARLO)'));
assert.ok(html.includes('SHAREHOLDING PATTERN TREND'));
assert.ok(html.includes('QUARTERLY P&amp;L RESULTS'));
assert.ok(html.includes('0.00% pledged (XBRL)'));
assert.ok(html.includes('data-apx-read='));
console.log('Apex Fundamentals unit and render checks passed.');
