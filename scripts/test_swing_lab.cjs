'use strict';
const assert = require('node:assert/strict');
const SW = require('./swing_lab_engine.js');
const ML = require('./market_lab_data.js');
const RN = require('./research_note.js');

// 1. Verify Market Lab reference tables
assert.equal(Object.keys(ML.industries).length, 124, 'Expected 124 basic industries');
assert.equal(ML.sxSectors.length, 20, 'Expected 20 Sector Map definitions');
assert.equal(ML.brokers.length, 12, 'Expected 12 Indian brokers');
assert.equal(SW.STRATS.length, 23, 'Expected all 23 swing strategies');
assert(SW.COST > 0.003 && SW.COST < 0.004, 'Indian delivery cost ~0.34%, got ' + SW.COST);

// 2. Build deterministic synthetic OHLCV series (340 bars with uptrend + dips + breakouts)
const genBars = (seed, drift) => {
  const bars = [];
  let px = 100 + seed * 5;
  for (let i = 0; i < 340; i++) {
    const wave = Math.sin((i + seed) / 9) * 0.018 + (i % 19 === 0 ? -0.025 : 0);
    const o = px;
    px = Math.max(20, px * (1 + drift + wave * 0.45));
    const h = Math.max(o, px) * (1.008 + (i % 5 === 0 ? 0.008 : 0));
    const l = Math.min(o, px) * (0.992 - (i % 7 === 0 ? 0.008 : 0));
    const v = 100000 + (i % 11 === 0 ? 220000 : 15000 * (i % 4));
    const d = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    bars.push([d, o, h, l, px, v]);
  }
  return bars;
};

const seriesMap = {
  SYN1: genBars(1, 0.0025),
  SYN2: genBars(2, 0.0018),
  SYN3: genBars(3, 0.0030),
  SYN4: genBars(4, -0.0005),
  SYN5: genBars(5, 0.0020),
};
const mc = { m: { SYN1: ['Synth One', 65000, 18, 3, 1, 20, 22, 0.2], SYN2: ['Synth Two', 20000, 24, 4, 0.5, 16, 18, 0.5], SYN3: ['Synth Three', 5000, 15, 2, 0, 14, 15, 0.1] } };

// 3. Execute every single one of the 23 strategies cleanly
const mkt = SW.buildMarketProxy(seriesMap);
const f1 = SW.computeFeatures(seriesMap.SYN1, mkt);
for (const st of SW.STRATS) {
  const trades = SW.runSymbolStrategy('SYN1', f1, st, 'rr3_40', 200);
  assert(Array.isArray(trades), 'Strategy failed: ' + st.key);
  for (const t of trades) {
    assert(t.d_in > t.d_sig, 'Entry must be strictly after signal bar (no look-ahead)');
    assert(t.d_out >= t.d_in, 'Exit must be on or after entry');
    assert(Number.isFinite(t.net) && Number.isFinite(t.R));
  }
}

// 4. Verify full Swing Lab run & portfolio sim bounds
const lab = SW.runFullLab(seriesMap, mc, s => s === 'SYN1' ? 'IT' : 'Pharma', { maxSyms: 10, minStart: 120, minTrades: 1 });
assert.equal(lab.totalStrategies, 23);
assert(lab.portFiltered.curve.length > 0, 'Expected equity curve points');
assert(lab.portFiltered.metrics.maxDD <= 0, 'Max drawdown must be <= 0');
assert(lab.leaderboard.length > 0, 'Expected non-empty leaderboard');

// 5. Verify Research Note 0-100 score ring, economy drivers, and SWOT
const note = RN.buildNote({
  symbol: 'TESTCO',
  name: 'Test Pharma Ltd',
  sector: 'Healthcare',
  industry: 'Pharmaceuticals',
  basicIndustry: 'Pharmaceuticals',
  mRow: ['Test Pharma Ltd', 60000, 18, 4, 1, 22, 24, 0.15],
  qRows: [
    ['2024-06-30', 100, 15, 2, 0, 15], ['2024-09-30', 105, 16, 2.1, 0, 15.2],
    ['2024-12-31', 110, 17, 2.2, 0, 15.4], ['2025-03-31', 115, 18, 2.3, 0, 15.6],
    ['2025-06-30', 130, 22, 2.8, 0, 16.9], ['2025-09-30', 135, 23, 2.9, 0, 17.0],
    ['2025-12-31', 140, 24, 3.0, 0, 17.1], ['2026-03-31', 145, 25, 3.1, 0, 17.2],
  ],
  tech: { close: 200, s50: 185, s200: 160, near: -3, ret63: 14, adr: 2.1 },
  peers: [{ pe: 24, mcapCr: 40000 }, { pe: 26, mcapCr: 30000 }],
  sectorRel3m: 5.2,
});
assert(note.total >= 60 && note.total <= 100, 'Strong synthetic company should score high, got ' + note.total);
assert(note.drivers.length >= 2, 'Pharmaceuticals should map macro drivers');
assert(note.swot.strengths.length >= 3, 'Should populate SWOT strengths');
const html = RN.renderNoteHTML(note);
assert(html.includes('In simple words') && html.includes('Strengths') && html.includes('Weaknesses'));

// 6. Verify v2 Swing Lab safety upgrades: rr3_be40, gap-chase skip, 12% risk cap, and sector cap
assert.ok(SW.EXITS.rr3_be40 && SW.EXITS.rr3_be40.beAtR === 1.5, 'Expected rr3_be40 breakeven exit');
const beBars = [];
for (let i = 0; i < 80; i++) {
  const px = i < 60 ? 100 : (i === 60 ? 100 : i <= 65 ? 100 + (i - 60) * 3 : 98);
  beBars.push([`2025-01-${String(Math.min(28, 1 + (i % 28))).padStart(2, '0')}_${i}`, px, px + 1, px - 1, px, 100000]);
}
const beRes = SW.followExit({
  n: 6,
  o: Float64Array.from([100, 105, 113, 112, 100.1, 95]),
  h: Float64Array.from([106, 114, 115, 113, 102, 96]),
  l: Float64Array.from([99, 104, 110, 101, 99.5, 92]),
  c: Float64Array.from([105, 113, 112, 102, 100, 93]),
  atr: Float64Array.from([3, 3, 3, 3, 3, 3]),
  sma5: Float64Array.from([100, 102, 105, 106, 105, 102]),
  ema20: Float64Array.from([98, 99, 100, 101, 100, 99]),
}, 0, 92, 'rr3_be40');
assert.equal(beRes.reason, 'BE/Trail', 'Once +1.5R (112) is touched, reversal must stop out at breakeven instead of -1R');
assert.ok(beRes.px >= 100, `BE stop must protect entry cost; got ${beRes.px}`);

// Gap-chase skip (>+3.5% above pivot) & 12% max risk cap
const fakeFeat = {
  n: 65,
  d: Array.from({ length: 65 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)),
  o: Float64Array.from({ length: 65 }, (_, i) => (i === 61 ? 108 : 100)),
  h: Float64Array.from({ length: 65 }, () => 109),
  l: Float64Array.from({ length: 65 }, () => 99),
  c: Float64Array.from({ length: 65 }, () => 101),
  vavg: Float64Array.from({ length: 65 }, () => 100000),
  chg: Float64Array.from({ length: 65 }, () => 1),
  atr: Float64Array.from({ length: 65 }, () => 2),
  sma5: Float64Array.from({ length: 65 }, () => 100),
  ema20: Float64Array.from({ length: 65 }, () => 99),
  mktUp: new Uint8Array(65).fill(1),
  rs63: Float64Array.from({ length: 65 }, () => 20),
  roc126: Float64Array.from({ length: 65 }, () => 30),
};
const gapTrades = SW.runSymbolStrategy('GAP', fakeFeat, { key: 't', name: 'T', fn: (f, i) => ({ ok: i === 60, stop: 95, pivot: 100 }) }, 'rr3_40', 60);
assert.equal(gapTrades.length, 0, 'Open > +3.5% past pivot must be skipped (no chasing gap-ups)');
const wideTrades = SW.runSymbolStrategy('WIDE', fakeFeat, { key: 'w', name: 'W', fn: (f, i) => ({ ok: i === 60, stop: 80 }) }, 'rr3_40', 60);
assert.equal(wideTrades.length, 0, 'Stop risk >12% must be skipped');

// Sector concentration cap in simulatePortfolio (max 3 open per sector)
const d0 = mkt.dates[20];
const d1 = mkt.dates[30];
const sameSecTrades = ['SYN1', 'SYN2', 'SYN3', 'SYN4'].map((sym, idx) => ({
  sym, d_in: d0, d_out: d1, entry: 100, risk: 6, rs63: 30 - idx, gross: 5, net: 4.6,
}));
const pfSec = SW.simulatePortfolio(sameSecTrades, new Map([
  ['SYN1', f1], ['SYN2', f1], ['SYN3', f1], ['SYN4', f1],
]), mkt, { k: 10, useRegime: false, maxPerSector: 3, sectorOf: () => 'IT' });
assert.equal(pfSec.metrics.trades, 3, 'Same-sector cap must block 4th IT position');
assert.equal(pfSec.metrics.skippedSector, 1);

console.log('All Market Lab Swing Lab (23 strategies), Portfolio Sim & Research Note tests passed.');
