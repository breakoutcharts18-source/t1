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

// 7. Section 7 causality, accounting, collision, anomaly, early-fail, sub-year & validation gate regressions
// 7a. Fixed indicator warm-up: extending dataset length cannot alter earlier entries
const shortBars = seriesMap.SYN1.slice(0, 260);
const longBars = seriesMap.SYN1.slice(0, 340);
const fShort = SW.computeFeatures(shortBars, SW.buildMarketProxy({ SYN1: shortBars }));
const fLong = SW.computeFeatures(longBars, SW.buildMarketProxy({ SYN1: longBars }));
const tShort = SW.runSymbolStrategy('SYN1', fShort, SW.STRATS.find(s => s.key === 'bo20') || SW.STRATS[0], 'rr3_40', 180);
const tLong = SW.runSymbolStrategy('SYN1', fLong, SW.STRATS.find(s => s.key === 'bo20') || SW.STRATS[0], 'rr3_40', 180);
const earlyCut = shortBars[240][0];
assert.deepEqual(
  tShort.filter(t => t.d_in <= earlyCut).map(t => `${t.d_in}|${t.entry.toFixed(4)}`),
  tLong.filter(t => t.d_in <= earlyCut).map(t => `${t.d_in}|${t.entry.toFixed(4)}`),
  'Extending dataset length must NOT alter earlier strategy entries'
);

// 7b. Unready 200-DMA must stay null (unknown) and block regime-filtered entries
const shortMkt = SW.buildMarketProxy({ SYN1: seriesMap.SYN1.slice(0, 120) });
assert.equal(shortMkt.mktUp.get(shortMkt.dates[100]), null, 'Unready 200-DMA must stay null, never true');
const pfUnk = SW.simulatePortfolio(
  [{ sym: 'SYN1', d_in: shortMkt.dates[101], d_out: shortMkt.dates[110], entry: 100, risk: 6, rs63: 20, gross: 5, net: 4.6 }],
  new Map([['SYN1', f1]]),
  shortMkt,
  { k: 10, useRegime: true }
);
assert.equal(pfUnk.metrics.trades, 0, 'Unknown prior regime must block regime-filtered entry');
assert.equal(pfUnk.metrics.skippedUnknownRegime, 1);

// 7c. Causal prior-session regime: tomorrow's market drop cannot alter today's open decision
assert.equal(mkt.priorMktUp(mkt.dates[220]), mkt.mktUp.get(mkt.dates[219]), 'priorMktUp(d) must read strictly prior session');

// 7d. Stop + target collision takes stop conservatively and sets collision=true
const colRes = SW.followExit({
  n: 3,
  o: Float64Array.from([100, 100, 100]),
  h: Float64Array.from([101, 130, 102]),
  l: Float64Array.from([99, 90, 99]),
  c: Float64Array.from([100, 125, 101]),
  atr: Float64Array.from([2, 2, 2]),
  sma5: Float64Array.from([100, 105, 105]),
  ema20: Float64Array.from([99, 100, 100]),
}, 0, 94, 'rr3_40');
assert.equal(colRes.collision, true);
assert.equal(colRes.reason, 'Stop');
assert.equal(colRes.px, 94);

// 7e. Opening gap through stop exits at opening price (not stop price)
const gapStopRes = SW.followExit({
  n: 3,
  o: Float64Array.from([100, 88, 90]),
  h: Float64Array.from([101, 91, 92]),
  l: Float64Array.from([99, 87, 89]),
  c: Float64Array.from([100, 90, 91]),
  atr: Float64Array.from([2, 2, 2]),
  sma5: Float64Array.from([100, 95, 93]),
  ema20: Float64Array.from([99, 98, 97]),
}, 0, 94, 'rr3_40');
assert.equal(gapStopRes.reason, 'Gap');
assert.equal(gapStopRes.px, 88);

// 7f. Post-entry extreme move (>35%) is FLAGGED, never deleted
const anomFeat = {
  n: 65,
  d: Array.from({ length: 65 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)),
  o: Float64Array.from({ length: 65 }, () => 100),
  h: Float64Array.from({ length: 65 }, (_, i) => (i === 62 ? 150 : 102)),
  l: Float64Array.from({ length: 65 }, () => 98),
  c: Float64Array.from({ length: 65 }, (_, i) => (i >= 62 ? 145 : 100)),
  vavg: Float64Array.from({ length: 65 }, () => 100000),
  chg: Float64Array.from({ length: 65 }, (_, i) => (i === 62 ? 45 : 0.5)),
  atr: Float64Array.from({ length: 65 }, () => 2),
  sma5: Float64Array.from({ length: 65 }, () => 100),
  ema20: Float64Array.from({ length: 65 }, () => 99),
  mktUp: new Uint8Array(65).fill(1),
  rs63: Float64Array.from({ length: 65 }, () => 20),
  roc126: Float64Array.from({ length: 65 }, () => 30),
};
const anomTrades = SW.runSymbolStrategy('ANOM', anomFeat, { key: 'a', name: 'A', fn: (f, i) => ({ ok: i === 60, stop: 95, pivot: 100 }) }, 'rr3_40', 60);
assert.equal(anomTrades.length, 1, 'Post-entry >35% move must be flagged, NEVER deleted');
assert.equal(anomTrades[0].anomalyFlag, true);

// 7g. finalVal === finalEq, cash + mtm === eq, isSubYear flag, and honest closed-fill winPct
assert.equal(lab.portFiltered.metrics.finalEq, lab.portFiltered.metrics.finalVal);
assert.equal(lab.portFiltered.metrics.isSubYear, lab.portFiltered.curve.length < 252);
for (const pt of lab.portFiltered.curve) {
  assert.ok(Math.abs((pt.cash + pt.mtm) - pt.eq) < 1e-6, `cash+mtm must equal eq on ${pt.d}`);
}
if (lab.portFiltered.metrics.closedTrades > 0) {
  assert.ok(Number.isFinite(lab.portFiltered.metrics.winPct), 'Closed fills must produce finite winPct');
}

// 7h. Validation gate rejects rows with null isNet or insufficient sample (<20 IS/OOS)
for (const row of lab.leaderboard) {
  if (!Number.isFinite(row.isNet) || row.isCount < 20 || row.oosCount < 20 || row.distinctDates < 20) {
    assert.equal(row.working, false, `Row ${row.key} with insufficient sample/null isNet must NOT be marked working`);
  }
}

// 7i. Early-Fail 3D (rr3_ef3) executes at next-day open strictly after close-below-pivot
const efRes = SW.followExit({
  n: 5,
  o: Float64Array.from([100, 99, 98.5, 97, 96]),
  h: Float64Array.from([101, 100, 99.5, 98, 97]),
  l: Float64Array.from([98, 98, 97.5, 96, 95]),
  c: Float64Array.from([98.5, 98.5, 98, 96.5, 95.5]),
  atr: Float64Array.from([2, 2, 2, 2, 2]),
  sma5: Float64Array.from([100, 99, 98, 97, 96]),
  ema20: Float64Array.from([99, 99, 98, 98, 97]),
}, 0, 92, 'rr3_ef3', { pivot: 100 });
assert.equal(efRes.reason, 'Early Fail 3D');
assert.equal(efRes.j, 1, 'Close below pivot on bar 0 queues Early Fail 3D at bar 1 open');
assert.equal(efRes.px, 99);

// 7j. Verify swing_lab_view.js eliminates ALPHA->Swing loading-order combo race
const fs = require('node:fs');
const viewSrc = fs.readFileSync(require('node:path').join(__dirname, 'swing_lab_view.js'), 'utf8');
assert.ok(viewSrc.includes('userSelectedCombo') && viewSrc.includes('resolveActiveCombo'), 'swing_lab_view.js must separate fallback from explicit user combo selection');
assert.ok(!viewSrc.includes('if (!state.selectedCombo) state.selectedCombo = res.simCombo;'), 'Fallback runFullLab must never lock state.selectedCombo');

// 7k. Task 03 acceptance tests: single versioned execution policy (3.0% inclusive vs 3.25% rejected vs legacy 3.5% identifiable)
const LabCosts = require('./lab_costs.js');
assert.equal(SW.POLICY_ID, 'EXEC_3PCT_V1');
const makeChaseFeat = open61 => ({
  n: 65,
  d: Array.from({ length: 65 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)),
  o: Float64Array.from({ length: 65 }, (_, i) => (i === 61 ? open61 : 100)),
  h: Float64Array.from({ length: 65 }, (_, i) => (i === 61 ? open61 + 1 : 101)),
  l: Float64Array.from({ length: 65 }, (_, i) => (i === 61 ? open61 - 1 : 99)),
  c: Float64Array.from({ length: 65 }, (_, i) => (i === 61 ? open61 + 0.25 : 100)),
  vavg: Float64Array.from({ length: 65 }, () => 100000),
  chg: Float64Array.from({ length: 65 }, () => 0.5),
  atr: Float64Array.from({ length: 65 }, () => 2),
  sma5: Float64Array.from({ length: 65 }, () => 100),
  ema20: Float64Array.from({ length: 65 }, () => 99),
  mktUp: new Uint8Array(65).fill(1),
  rs63: Float64Array.from({ length: 65 }, () => 20),
  roc126: Float64Array.from({ length: 65 }, () => 30),
});
const piv100Strat = { key: 'p100', name: 'P100', fn: (f, i) => ({ ok: i === 60, stop: 95, pivot: 100 }) };
const ok103 = SW.runSymbolStrategy('EX103', makeChaseFeat(103), piv100Strat, 'rr3_40', 60);
assert.equal(ok103.length, 1, 'Pivot ₹100 -> open ₹103.00 must be inclusive OK under EXEC_3PCT_V1');
assert.equal(ok103[0].policyId, 'EXEC_3PCT_V1');
assert.equal(ok103[0].initialRiskPerShare, 8);
const rej10325 = SW.runSymbolStrategy('EX10325', makeChaseFeat(103.25), piv100Strat, 'rr3_40', 60);
assert.equal(rej10325.length, 0, 'Pivot ₹100 -> open ₹103.25 must be rejected under EXEC_3PCT_V1');
const leg10325 = SW.runSymbolStrategy('LEG10325', makeChaseFeat(103.25), piv100Strat, 'rr3_40', 60, { policyId: 'SWING_LEGACY_35PCT_V0' });
assert.equal(leg10325.length, 1, 'Legacy SWING_LEGACY_35PCT_V0 study stays reproducible');
assert.equal(leg10325[0].policyId, 'SWING_LEGACY_35PCT_V0');
assert.equal(leg10325[0].maxChasePct, 3.5);

// Shared processPositionBars: locked open stays unresolved, gap-through-stop fills at open, holiday skipped, final-day exit, fixed initialRisk
const pBars = [
  ['2026-12-23', 100, 102, 99, 101, 50000],
  ['2026-12-24', 101, 101, 101, 101, 50000], // locked flat bar
  ['2026-12-25', 85, 86, 84, 85, 50000],    // NSE holiday (Christmas) - must be ignored!
  ['2026-12-28', 92, 95, 91, 94, 50000],    // gap through ₹94 stop -> fill at ₹92
];
const pRes = LabCosts.processPositionBars({ entryDate: '2026-12-23', entryPx: 100, initialStop: 94 }, pBars, {
  holidays: new Set(['2026-12-25']),
  includeEntryBar: true,
});
assert.equal(pRes.unresolvedBars.length, 1);
assert.equal(pRes.unresolvedBars[0].reason, 'LOCKED_OR_FLAT_BAR');
assert.equal(pRes.exit.date, '2026-12-28', 'Holiday 2026-12-25 must not trigger exit');
assert.equal(pRes.exit.px, 92, 'Gap through stop exits at open ₹92');
assert.equal(pRes.exit.initialRiskPerShare, 6);

const finRes = LabCosts.processPositionBars(
  { entryDate: '2026-12-21', entryPx: 100, initialStop: 94 },
  [['2026-12-21', 100, 102, 99, 101, 50000], ['2026-12-22', 101, 104, 100, 103.5, 50000]],
  { includeEntryBar: true, closeOnFinalBar: true }
);
assert.equal(finRes.exit.reason, 'Final-Day Exit');
assert.equal(finRes.exit.px, 103.5);

// Reconciliation across event log, cash, fees applied once, and equity
const rec = LabCosts.reconcileBookLedger({
  initialCash: 100000,
  events: [
    { id: 'f1', seq: 1, type: 'FILL', state: 'OPEN', symbol: 'AAA', sessionDate: '2026-12-21', payload: { fillPx: 100, qty: 100, initialStop: 94 } },
    { id: 'x1', seq: 2, type: 'EXIT', state: 'CLOSED', symbol: 'AAA', sessionDate: '2026-12-22', payload: { exitPx: 110, qty: 100 } },
    { id: 'x1', seq: 2, type: 'EXIT', state: 'CLOSED', symbol: 'AAA', sessionDate: '2026-12-22', payload: { exitPx: 110, qty: 100 } }, // duplicate ignored
  ],
  openPositions: [],
});
assert.equal(rec.ok, true);
const rtExpected = LabCosts.roundTripSummary(100, 110, 100, 1e8, 94);
assert.equal(rec.realizedNetPnl, rtExpected.netPnl);
assert.equal(rec.totalFees, rtExpected.totalFees);
assert.equal(rec.equity, LabCosts.roundPaise(100000 + rtExpected.netPnl));

console.log('All Market Lab Swing Lab (23 strategies), Portfolio Sim & Research Note tests passed.');
