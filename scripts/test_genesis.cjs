/* Project Genesis unit tests: 5-Pillar Equity Research Scanner + BC.ctx persistent stock context */
'use strict';
const assert = require('node:assert/strict');
const BC = require('./upgrade_core.js');
const G = require('./genesis_2x.js');

// 1. Compounder with strong growth, quality, reasonable P/E, low pledge, and tape tech
const compounder = G.scoreCompany('LEADER', {
  mRow: ['Leader Ltd', 18000, 18.5, 3.2, 1.0, 22, 26, 0.12, 62, 'mid'],
  qRowsRaw: [
    ['2026-09-30', 1400, 210, 14.0, 350, 25],
    ['2026-06-30', 1250, 175, 11.7, 300, 24],
    ['2025-09-30', 1050, 140, 9.3, 231, 22],
    ['2025-06-30', 1000, 130, 8.6, 220, 22],
  ],
  hRowsRaw: [
    ['2026-09-30', 62.5, 15.0, 12.0, 10.5],
    ['2026-06-30', 62.0, 14.0, 11.5, 12.5],
  ],
  pledgeRow: ['2026-09-30', 0, 0],
  xMeta: { basis: 'Consolidated', filed: '2026-11-05', url: 'https://nsearchives.nseindia.com/test.html' },
  tech: { close: 420, rs: 86, s50: 380, s200: 320, near: -3.2, rvol: 1.8, vcp: true, failed: false },
});
const cComp = G.computeComposite(compounder);
assert.equal(compounder.hardExclude, false);
assert.equal(cComp.availPillars, 5);
assert.equal(cComp.confidence, 'High');
assert.ok(cComp.score >= 75, `Expected compounder score >= 75, got ${cComp.score}`);
assert.ok(compounder.missing.includes('EV/EBITDA') && compounder.missing.includes('CFO/FCF'));
assert.ok(compounder.salesYoy > 30 && compounder.patYoy === 50);

// 2. Risk-excluded company (high leverage + heavy pledge + extreme P/E)
const risky = G.scoreCompany('RISKY', {
  mRow: ['Risky Corp', 900, 120, 8.0, 0, 5, 6, 3.4, 30, 'micro'],
  qRowsRaw: [
    ['2026-09-30', 100, -15, -1.2, 5, 5],
    ['2025-09-30', 110, 10, 0.8, 12, 11],
  ],
  hRowsRaw: [
    ['2026-09-30', 22, 5, 5, 68],
    ['2026-06-30', 30, 6, 6, 58],
  ],
  pledgeRow: ['2026-09-30', 48.5, 10.6],
  xMeta: null,
  tech: null,
});
const rComp = G.computeComposite(risky);
assert.equal(risky.hardExclude, true);
assert.ok(rComp.score <= 39.9, `Excluded stock must be capped <= 39.9, got ${rComp.score}`);
assert.equal(risky.pillars.technical, null, 'Missing tape must leave technical null, never 0');
assert.ok(risky.riskFlags.some(f => /Debt/i.test(f)));
assert.ok(risky.riskFlags.some(f => /Pledge/i.test(f)));
assert.ok(risky.riskFlags.some(f => /Dilution/i.test(f)));
assert.ok(risky.riskFlags.some(f => /Net Loss/i.test(f)));

// 3. Turnaround handling (negative base PAT -> positive PAT, no divide-by-zero)
const turn = G.scoreCompany('TURN', {
  mRow: ['Turn Corp', 4500, 20, 2.5, 0, 12, 14, 0.3, 55, 'small'],
  qRowsRaw: [
    ['2026-09-30', 300, 28, 2.8, 45, 15],
    ['2025-09-30', 250, -10, -1.0, 5, 2],
  ],
  hRowsRaw: [],
  pledgeRow: null,
  xMeta: null,
  tech: null,
});
assert.equal(turn.isTurnaround, true);
assert.equal(turn.patYoy, null);
assert.equal(turn.pledgePct, null, 'Missing pledge must stay null, never 0');
assert.ok(turn.missing.includes('Promoter pledge'));

// 4. buildUniverse ranking order
const uni = G.buildUniverse({
  m: {
    LEADER: ['Leader Ltd', 18000, 18.5, 3.2, 1.0, 22, 26, 0.12, 62, 'mid'],
    RISKY: ['Risky Corp', 900, 120, 8.0, 0, 5, 6, 3.4, 30, 'micro'],
  },
  q: {
    LEADER: [['2026-09-30', 1400, 210, 14.0, 350, 25], ['2025-09-30', 1050, 140, 9.3, 231, 22]],
    RISKY: [['2026-09-30', 100, -15, -1.2, 5, 5], ['2025-09-30', 110, 10, 0.8, 12, 11]],
  },
  h: {},
  pledge: { RISKY: ['2026-09-30', 48.5, 10.6] },
}, { metricsMap: new Map() });
assert.equal(uni.length, 2);
assert.equal(uni[0].symbol, 'LEADER');
assert.equal(uni[1].symbol, 'RISKY');

// 4b. Sparse 1/5 stock must shrink toward neutral 50 and not beat a strong complete compounder
const sparse = G.computeComposite({ pillars: { growth: null, quality: null, valuation: null, technical: null, safety: 92 }, hardExclude: false });
assert.ok(sparse.score < 60, `Expected sparse 1/5 stock shrunk < 60, got ${sparse.score}`);
assert.ok(cComp.score > sparse.score + 15);

// 5. BC.ctx persistent stock research context (set, step forward/back wrap, clear)
BC.ctx.set({ symbol: 'ICICIBANK', list: ['HDFCBANK', 'ICICIBANK', 'SBIN'], label: 'Sector · Banking', originRoute: 'sectors', originTitle: 'Banking' });
let c = BC.ctx.get();
assert.equal(c.index, 1);
assert.equal(BC.ctx.step(1, false), 'SBIN');
assert.equal(BC.ctx.step(1, false), 'HDFCBANK'); // wrap forward
assert.equal(BC.ctx.step(-1, false), 'SBIN');    // wrap backward
assert.equal(BC.ctx.get().originRoute, 'sectors');
BC.ctx.clear();
assert.equal(BC.ctx.get().symbol, '');

// 6. Deduplicate legacy CSV-in-first-cell / duplicate holdings & avoid false bank D/E hardExclude
const bankDup = G.scoreCompany('HDFCBANK', {
  mRow: ['HDFC Bank', 1200000, 18.0, 2.6, 1.1, 16, 8, 6.2, 0, 'large'],
  qRowsRaw: [
    ['2026-09-30', null, null, null, null, null],
    ['2026-09-30', 50000, 16500, 21.5, 22000, 44],
    ['2025-09-30', 45000, 15000, 19.6, 20000, 44],
  ],
  hRowsRaw: [
    ['2026-09-30,0,48.5,35.2,16.3'],
    ['2026-09-30', 0, 48.5, 35.2, 16.3],
    ['2026-06-30', 0, 47.0, 34.8, 18.2],
  ],
  pledgeRow: null,
  xMeta: null,
  tech: { close: 1750, rs: 72, s50: 1700, s200: 1620, near: -4.0, rvol: 1.1, industry: 'Private Sector Bank' },
});
assert.equal(bankDup.hardExclude, false, 'bank must not be hard-excluded solely for D/E > 2.5');
assert.ok(bankDup.riskFlags.some(f => /CAR\/GNPA/i.test(f)));
assert.ok(Math.abs(bankDup.instDelta - 1.9) < 1e-6, `duplicate holdings must deduplicate; got instDelta=${bankDup.instDelta}`);
assert.ok(Math.abs(bankDup.patYoy - 10) < 1e-6, `richer duplicate quarter must win; got patYoy=${bankDup.patYoy}`);
assert.equal(bankDup.isFinancial, true);
assert.ok(bankDup.missing.some(m => /CAR\/GNPA\/NIM/.test(m)), 'bank must note CAR/GNPA/NIM instead of corporate D/E');
assert.ok(bankDup.pillars.quality >= 50, `bank Quality must not be crushed by corporate D/E; got ${bankDup.pillars.quality}`);

// 7. Low-base distortion, turnaround realism, PAT-vs-sales outlier, and stale filing check
const lowBaseCo = G.scoreCompany('LOWBASE', {
  mRow: ['Tiny Base Ltd', 800, 22, 3.0, 0, 18, 22, 0.1, 60, 'small'],
  qRowsRaw: [
    ['2026-09-30', 22, 4.4, 2.0, 6, 20],
    ['2025-09-30', 12, 2.0, 0.9, 2.5, 16],
  ],
  hRowsRaw: [],
  pledgeRow: null,
  xMeta: null,
  tech: null,
});
assert.equal(lowBaseCo.lowBase, true, 'must flag small prior-year base');
assert.ok(lowBaseCo.weaknesses.some(w => /Low .* base/i.test(w)));
assert.ok(lowBaseCo.pillars.growth < 88, `low-base +120% PAT must not max out Growth at 100; got ${lowBaseCo.pillars.growth}`);

const weakTurn = G.scoreCompany('WEAKTURN', {
  mRow: ['Weak Turn Ltd', 1500, 30, 2.5, 0, 8, 9, 0.4, 52, 'small'],
  qRowsRaw: [
    ['2026-09-30', 100, 1.5, 0.5, 3, 3],
    ['2025-09-30', 102, -5.0, -1.6, -2, -2],
  ],
  hRowsRaw: [],
  pledgeRow: null,
  xMeta: null,
  tech: null,
});
assert.equal(weakTurn.isTurnaround, true);
assert.ok(weakTurn.pillars.growth <= 68, `weak turnaround must not score 86; got ${weakTurn.pillars.growth}`);

const oneOff = G.scoreCompany('ONEOFF', {
  mRow: ['One Off Ltd', 3500, 20, 2.5, 0, 14, 16, 0.2, 55, 'small'],
  qRowsRaw: [
    ['2026-09-30', 202, 40, 4.0, 24, 12],
    ['2025-09-30', 200, 20, 2.0, 24, 12],
  ],
  hRowsRaw: [],
  pledgeRow: null,
  xMeta: null,
  tech: { close: 200, date: '2026-12-29', rs: 65, s50: 195, s200: 185, near: -5, rvol: 1.0 },
});
assert.ok(oneOff.weaknesses.some(w => /other income/i.test(w)), 'PAT +100% with flat sales must flag other income check');

const staleCo = G.scoreCompany('STALEQ', {
  mRow: ['Stale Ltd', 2500, 20, 2.0, 0, 15, 18, 0.2, 60, 'small'],
  qRowsRaw: [
    ['2025-12-31', 300, 30, 3.0, 50, 16],
    ['2024-12-31', 250, 25, 2.5, 42, 16],
  ],
  hRowsRaw: [],
  pledgeRow: null,
  xMeta: null,
  tech: { close: 150, date: '2026-12-29', rs: 60, s50: 145, s200: 140, near: -8, rvol: 1.0 },
});
assert.ok(staleCo.riskFlags.some(f => /Stale quarterly/i.test(f)));

const fs = require('node:fs');
const gSrc = fs.readFileSync(require('node:path').join(__dirname, 'genesis_2x.js'), 'utf8');
assert.ok(gSrc.includes('5-Pillar Equity Research Scanner'));
assert.ok(!gSrc.includes('2X Winner Discovery Engine'));
assert.ok(!gSrc.includes('All Asymmetric'));

console.log('5-Pillar Equity Research Scanner & BC.ctx unit tests passed.');
