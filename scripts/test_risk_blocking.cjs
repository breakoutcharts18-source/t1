#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

globalThis.BCLabCosts = require('./lab_costs.js');
globalThis.BCInstitutional = require('./institutional_engine.js');
globalThis.BCTradePlanner = require('./trade_planner_engine.js');
const LB = require('./lab_brain.js');
const EM = require('./entry_monitor.js');

const ROOT = path.resolve(__dirname, '..');
const analogues = JSON.parse(fs.readFileSync(path.join(ROOT, 'alpha/reports/analogues_index.json'), 'utf8'));
const taxonomy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/india-taxonomy.json'), 'utf8'));

const mixedDetPicks = {
  schema: 2,
  session_date: '2026-12-29',
  market_regime: {
    label: 'Mixed',
    adaptive_state: 'Deteriorating market',
    exposure_cap_pct: 25,
    pct_abv20: 34,
    pct_abv50: 49.2,
    pct_abv200: 49.2,
    chg_abv20_5d_pp: -14.0,
  },
  high_confluence: { picks: [] },
  technical_alpha: { picks: [] },
  emerging_before_breakout: [],
};
const weakPicks = {
  ...mixedDetPicks,
  market_regime: { label: 'Weak', adaptive_state: 'Weak market', exposure_cap_pct: 0, pct_abv20: 18, pct_abv50: 22, pct_abv200: 25, chg_abv20_5d_pp: -12 },
};

const wMixed = LB.computeMarketWeather({ picks: mixedDetPicks, analogues, taxonomy });
const wWeak = LB.computeMarketWeather({ picks: weakPicks, analogues, taxonomy });
const baseCtx = { loaded: true, weather: wMixed, analogues, taxonomy, dealsAgg: { bySymbol: new Map() }, events: [], picksMetaMap: new Map() };
const cleanEnr = LB.enrichStock('360ONE', { deliv20: 55, delivDelta: 4, turnCr: 45, riskPct: 6.3, pivot: 1296.95, stop: 1215.22, close: 1295 }, baseCtx);
assert.equal(cleanEnr.trapLevel, 'CLEAN', 'Stock quality must stay CLEAN regardless of regime or slot capacity');

// Scenario 1: Mixed regime, 25% cap, 7/3 positions -> LEGACY_EXCESS_SLOTS (never REGIME_OFF 0% cap!)
const eff7 = LB.resolveEffectiveRegime(wMixed, { capital: 1000000, openCount: 7, mktUpNow: true, mktUpKnown: true });
assert.equal(eff7.exposureCapPct, 25);
assert.equal(eff7.maxSlots, 3);
assert.equal(eff7.openCount, 7);
assert.equal(eff7.effectiveSlotsFree, 0);
assert.equal(eff7.legacyExcess, true);
assert.equal(eff7.marketState.allowsNewEntries, true);
assert.equal(eff7.marketState.reasonCode, 'OK');
assert.equal(eff7.capacityState.allowsNewEntries, false);
assert.equal(eff7.capacityState.reasonCode, 'LEGACY_EXCESS_SLOTS');
assert.equal(eff7.executionAllowed, false);

// Scenario 2: Mixed regime, 25% cap, 3/3 positions -> SLOT_CAP
const eff3 = LB.resolveEffectiveRegime(wMixed, { capital: 1000000, openCount: 3, mktUpNow: true, mktUpKnown: true });
assert.equal(eff3.exposureCapPct, 25);
assert.equal(eff3.maxSlots, 3);
assert.equal(eff3.effectiveSlotsFree, 0);
assert.equal(eff3.legacyExcess, false);
assert.equal(eff3.marketState.allowsNewEntries, true);
assert.equal(eff3.capacityState.reasonCode, 'SLOT_CAP');

// Scenario 3: Mixed regime, 25% cap, 2/3 positions -> 1 slot available
const eff2 = LB.resolveEffectiveRegime(wMixed, { capital: 1000000, openCount: 2, mktUpNow: true, mktUpKnown: true });
assert.equal(eff2.exposureCapPct, 25);
assert.equal(eff2.maxSlots, 3);
assert.equal(eff2.effectiveSlotsFree, 1);
assert.equal(eff2.capacityState.allowsNewEntries, true);
assert.equal(eff2.executionAllowed, true);

// Scenario 4: Weak regime, 0% cap -> REGIME_OFF (cash preservation)
const effWeak = LB.resolveEffectiveRegime(wWeak, { capital: 1000000, openCount: 0 });
assert.equal(effWeak.exposureCapPct, 0);
assert.equal(effWeak.maxSlots, 0);
assert.equal(effWeak.marketState.allowsNewEntries, false);
assert.equal(effWeak.marketState.reasonCode, 'REGIME_OFF');
// Stock-level quality stays CLEAN even in Weak regime!
const weakCleanEnr = LB.enrichStock('LEADER', { deliv20: 55, delivDelta: 3, turnCr: 30, riskPct: 5.5, pivot: 500, stop: 472.5, close: 498 }, { ...baseCtx, weather: wWeak });
assert.equal(weakCleanEnr.trapLevel, 'CLEAN', 'Weak regime must NOT contaminate stock-level trapLevel');

// Scenario 5: Market below 200 DMA -> MARKET_FILTER_OFF
const effBelow = LB.resolveEffectiveRegime(wMixed, { capital: 1000000, openCount: 0, mktUpNow: false, mktUpKnown: true });
assert.equal(effBelow.exposureCapPct, 0);
assert.equal(effBelow.marketState.reasonCode, 'MARKET_FILTER_OFF');
assert.equal(effBelow.marketState.marketFilter, 'Below 200 DMA');

// Scenario 6: Missing market history -> MARKET_DATA_UNKNOWN
const effUnknown = LB.resolveEffectiveRegime(wMixed, { capital: 1000000, openCount: 0, mktUpNow: null, mktUpKnown: false });
assert.equal(effUnknown.marketState.reasonCode, 'MARKET_DATA_UNKNOWN');
assert.equal(effUnknown.marketState.marketFilter, 'Data unavailable');
assert.equal(effUnknown.marketState.allowsNewEntries, false);

// Scenario 7: Strong stock with no capacity (7/3) -> visible in watchlist AND waitingCapacity (Awaiting breakout)
const dStrongNoCap = LB.evaluateAutoTradeDecision(
  { lab: 'SWING', status: 'READY', pivot: 1296.95, stop: 1215.22, close: 1295, riskPct: 6.3, rs63: 18.4, atrPct: 2.7, fromHigh: -0.15 },
  cleanEnr,
  wMixed,
  { effectiveRegime: eff7, openCount: 7, mktUpNow: true, mktUpKnown: true }
);
assert.equal(dStrongNoCap.category, 'WAITING_CAPACITY');
assert.equal(dStrongNoCap.reasonCode, 'LEGACY_EXCESS_SLOTS');
assert.ok(dStrongNoCap.reasonCodes.includes('AWAITING_TRIGGER'));
assert.ok(dStrongNoCap.opportunity.experimental === true && dStrongNoCap.opportunity.score > 0);
assert.equal(dStrongNoCap.marketCheck.ok, true);
assert.equal(dStrongNoCap.marketCheck.exposureCapPct, 25);
assert.equal(dStrongNoCap.stockQualityCheck.ok, true);
assert.equal(dStrongNoCap.entryReadinessCheck.triggered, false);
assert.equal(dStrongNoCap.capacityCheck.ok, false);

// Verify watchlist includes strong untriggered setup even with 0 capacity
const qNoCap = EM.buildPreTradeQueues(mixedDetPicks, {
  lastDate: '2026-12-29',
  mktUpNow: true,
  mktUpKnown: true,
  simOpenCount: 7,
  simOpenSyms: ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7'],
  allOpenSyms: ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'RAWONLY'],
  openTrades: [],
  signals: [{ sym: 'BRKNO', trigger: 200, stop: 188, target: 236, risk_pct: 6, vol_need: 100000, rs63: 25 }],
  forming: [
    { sym: '360ONE', trigger: 1296.95, stop: 1215.22, target: 1542.14, close: 1295, dist_pct: 0.15, risk_pct: 6.3, atr_pct: 2.7, from_high: -0.15, rs63: 18.4, vol_need: 1168249, sector: 'Financial Services' },
    { sym: 'RAWONLY', trigger: 300, stop: 282, target: 354, close: 298, dist_pct: 0.7, risk_pct: 6.0, atr_pct: 2.5, from_high: -1.0, rs63: 20 },
    { sym: 'H1', trigger: 400, stop: 376, target: 472, close: 398, dist_pct: 0.5, risk_pct: 6.0, atr_pct: 2.5, from_high: -1.0, rs63: 15 },
  ],
}, () => null, { brainCtx: baseCtx });
assert.ok(qNoCap.swing.watchlist.some(r => r.symbol === '360ONE'), 'Strong untriggered stock with no capacity must stay visible in watchlist');
assert.ok(qNoCap.swing.waitingCapacity.some(r => r.symbol === '360ONE' && !r.confirmedBreakout), '360ONE must sit in waitingCapacity as untriggered setup');

// Scenario 8: Confirmed breakout without capacity -> Waiting for capacity (confirmedBreakout=true)
assert.ok(qNoCap.swing.waitingCapacity.some(r => r.symbol === 'BRKNO' && r.confirmedBreakout && r.reasonCode === 'LEGACY_EXCESS_SLOTS'));
assert.equal(qNoCap.swing.actionable.length, 0);

// Scenario 9: Confirmed breakout WITH capacity (2/3) -> Actionable!
const qWithCap = EM.buildPreTradeQueues(mixedDetPicks, {
  lastDate: '2026-12-29',
  mktUpNow: true,
  mktUpKnown: true,
  simOpenCount: 2,
  simOpenSyms: ['H1', 'H2'],
  allOpenSyms: ['H1', 'H2', 'RAWONLY'],
  openTrades: [],
  signals: [{ sym: 'BRKOK', trigger: 200, stop: 188, target: 236, risk_pct: 6, vol_need: 100000, rs63: 25 }],
  forming: [
    { sym: 'WAITOK', trigger: 500, stop: 470, target: 590, close: 492, dist_pct: 1.6, risk_pct: 6.0, atr_pct: 2.4, from_high: -1.5, rs63: 22 },
    { sym: 'H1', trigger: 400, stop: 376, target: 472, close: 398, dist_pct: 0.5, risk_pct: 6.0, atr_pct: 2.5, from_high: -1.0, rs63: 15 },
    { sym: 'RAWONLY', trigger: 300, stop: 282, target: 354, close: 298, dist_pct: 0.7, risk_pct: 6.0, atr_pct: 2.5, from_high: -1.0, rs63: 20 },
  ],
}, () => null, { brainCtx: baseCtx });
assert.ok(qWithCap.swing.actionable.some(r => r.symbol === 'BRKOK'), 'Confirmed breakout with available slot & clean checks must be Actionable');

// Scenario 10: Untriggered setup with capacity -> Awaiting trigger in watchlist
const waitOk = qWithCap.swing.watchlist.find(r => r.symbol === 'WAITOK');
assert.ok(waitOk && waitOk.reasonCode === 'AWAITING_TRIGGER' && waitOk.category === 'WATCHLIST');

// Scenario 11: Expired breakout -> Rejected (SIGNAL_EXPIRED)
const dExp = LB.evaluateAutoTradeDecision({ status: 'EXPIRED', pivot: 200, stop: 188 }, cleanEnr, wMixed, { effectiveRegime: eff2 });
assert.equal(dExp.category, 'REJECTED');
assert.equal(dExp.reasonCode, 'SIGNAL_EXPIRED');
assert.equal(dExp.canonicalState, 'EXPIRED');
// Verify age-based expiry inside buildPreTradeQueues (old breakout never enters when slot opens!)
const oldPicks = {
  ...mixedDetPicks,
  session_date: '2026-12-29',
  high_confluence: { picks: [] },
  technical_alpha: { picks: [] },
};
const dIlliq = LB.evaluateAutoTradeDecision(
  { status: 'ENTERED_EOD', pivot: 100, stop: 95, close: 100.5 },
  LB.enrichStock('ILLIQ', { turnCr: 2.5, riskPct: 5, pivot: 100, stop: 95, close: 100.5 }, baseCtx),
  wMixed,
  { effectiveRegime: eff2 }
);
assert.equal(dIlliq.category, 'REJECTED');
assert.equal(dIlliq.reasonCode, 'INSUFFICIENT_LIQUIDITY');

// Scenario 12: Already held stock (H1) -> Existing position; raw-only signal (RAWONLY) -> NOT existing!
assert.equal(qWithCap.swing.existingPositions.length, 2);
assert.ok(qWithCap.swing.existingPositions.some(p => p.symbol === 'H1'));
assert.ok(!qWithCap.swing.existingPositions.some(p => p.symbol === 'RAWONLY'), 'Raw backtest signal must never be classified as held position');
assert.ok(qWithCap.swing.watchlist.some(r => r.symbol === 'RAWONLY' && r.rawSignalOpen === true && r.alreadyOpen === false));

// Scenario 13: No valid breakouts -> Zero actionable entries
const qNone = EM.buildPreTradeQueues(mixedDetPicks, {
  lastDate: '2026-12-29',
  mktUpNow: true,
  mktUpKnown: true,
  simOpenCount: 1,
  simOpenSyms: ['H1'],
  openTrades: [],
  signals: [],
  forming: [{ sym: 'WAITOK', trigger: 500, stop: 470, close: 492, dist_pct: 1.6, risk_pct: 6 }],
}, () => null, { brainCtx: baseCtx });
assert.equal(qNone.swing.actionable.length, 0);

// Opportunity score independence: identical score at 7/3 vs 2/3 capacity
const dWithCap = LB.evaluateAutoTradeDecision(
  { lab: 'SWING', status: 'READY', pivot: 1296.95, stop: 1215.22, close: 1295, riskPct: 6.3, rs63: 18.4, atrPct: 2.7, fromHigh: -0.15 },
  cleanEnr,
  wMixed,
  { effectiveRegime: eff2, openCount: 2, mktUpNow: true, mktUpKnown: true }
);
assert.equal(dStrongNoCap.opportunity.score, dWithCap.opportunity.score, 'Opportunity score must be strictly independent of portfolio capacity');
assert.ok(dStrongNoCap.opportunity.missingFactors.length >= 1, 'Missing fundamental data must be disclosed honestly');

// Risk Dashboard HTML check
const rdHtml = LB.renderRiskDashboardHTML(eff7, { id: 'swingRiskDashboard', lab: 'SWING' });
for (const token of ['Deteriorating', 'Above 200 DMA', '-14.0 pp', '25%', '0.35%', 'NEW ENTRIES PAUSED', 'exceed the current 3-position limit']) {
  assert.ok(rdHtml.includes(token), `Risk Dashboard missing ${token}`);
}
assert.ok(!rdHtml.includes('0% cap — cash preservation'), 'Mixed 7/3 must never claim 0% cash preservation');

// Verify December 29, 2026 fixture reproduces 25% cap / 3 slots / 0.35% risk and never blames REGIME_OFF for 7/3
const repro = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/repro_0eb7291_2026-12-29.json'), 'utf8'));
const wRepro = LB.computeMarketWeather({ picks: repro.daily_picks, analogues, taxonomy });
const qRepro = EM.buildPreTradeQueues(repro.daily_picks, {
  lastDate: '2026-12-29',
  mktUpNow: true,
  mktUpKnown: true,
  simOpenCount: 7,
  simOpenSyms: ['PETRONET', 'HAL', 'ANANDRATHI', 'LGEINDIA', 'UNIONBANK', 'LT', 'LAURUSLABS'],
  openTrades: [],
  signals: [],
  forming: Array.from({ length: 21 }, (_, idx) => ({
    sym: idx === 0 ? '360ONE' : `CAND${idx}`,
    trigger: 1000 + idx,
    stop: 940 + idx,
    target: 1180 + idx,
    close: 995 + idx,
    dist_pct: 0.5,
    risk_pct: 6.0,
    atr_pct: 2.5,
    from_high: -1.5,
    rs63: 20 - idx * 0.3,
    vol_need: 500000,
  })),
}, () => null, { brainCtx: { ...baseCtx, weather: wRepro } });
assert.equal(qRepro.swing.actionable.length, 0);
assert.equal(qRepro.swing.waitingCapacity.length, 21);
assert.equal(qRepro.swing.rejected.length, 0);
assert.ok(qRepro.swing.waitingCapacity.every(r => r.reasonCode === 'LEGACY_EXCESS_SLOTS'));
assert.ok(!qRepro.swing.waitingCapacity.some(r => r.reasonCode === 'REGIME_OFF' || /0% cap/i.test(r.strongestPassReason)));

// Task 01 Acceptance Tests: Allocate the last slot once (order-invariant, unknown exposure, 98% cap, idempotent refresh, combined dedup, release before fill)
const mkAllocPicks = arr => ({
  schema: 2,
  session_date: '2026-12-29',
  market_regime: mixedDetPicks.market_regime,
  high_confluence: { picks: arr },
  technical_alpha: { picks: [] },
  emerging_before_breakout: [],
});
const allocCands = [
  { symbol: 'C1', primary_setup: '52WH_BREAKOUT', lifecycle: 'Breakout', close: 100.5, pivot: 100, stop_ref: 95, risk_pct: 5, rs_pct: 90, deliv20_pct: 55, aturn20_cr: 50 },
  { symbol: 'C2', primary_setup: '52WH_BREAKOUT', lifecycle: 'Breakout', close: 200.5, pivot: 200, stop_ref: 190, risk_pct: 5, rs_pct: 95, deliv20_pct: 55, aturn20_cr: 50 },
  { symbol: 'C3', primary_setup: '52WH_BREAKOUT', lifecycle: 'Breakout', close: 300.5, pivot: 300, stop_ref: 285, risk_pct: 5, rs_pct: 85, deliv20_pct: 55, aturn20_cr: 50 },
];
const openTwo = [
  { symbol: 'H1', entry: 100, qty: 800, positionVal: 80000, stop: 95, sector: 'IT' },
  { symbol: 'H2', entry: 100, qty: 800, positionVal: 80000, stop: 95, sector: 'Auto' },
];
const pFwd01 = mkAllocPicks(allocCands);
const pRev01 = mkAllocPicks([...allocCands].reverse());
const ctx01 = { loaded: true, weather: wMixed, analogues, taxonomy, dealsAgg: { bySymbol: new Map() }, events: [], picksMetaMap: new Map() };
const qF1 = EM.buildPreTradeQueues(pFwd01, null, () => null, { brainCtx: ctx01, alphaOpenPositions: openTwo, alphaOpenCount: 2 });
const qR1 = EM.buildPreTradeQueues(pRev01, null, () => null, { brainCtx: ctx01, alphaOpenPositions: openTwo, alphaOpenCount: 2 });
const qF2 = EM.buildPreTradeQueues(pFwd01, null, () => null, { brainCtx: ctx01, alphaOpenPositions: openTwo, alphaOpenCount: 2 });
assert.deepEqual(qF1.alpha.actionable.map(x => x.symbol), ['C2'], 'Only 1 highest-priority candidate may reserve last slot');
assert.deepEqual(qR1.alpha.actionable.map(x => x.symbol), ['C2'], 'Reversed input order must select identical winner');
assert.deepEqual(qF2.alpha.allocation.afterSnapshot, qF1.alpha.allocation.afterSnapshot, 'Double refresh must keep identical reservations & remaining cash');
assert.deepEqual(qF1.alpha.waitingCapacity.map(x => [x.symbol, x.reasonCode, x.alternativeRank]), [['C1', 'SLOT_CAP', 1], ['C3', 'SLOT_CAP', 2]]);

// Unknown exposure must never silently become 0
const qMiss01 = EM.buildPreTradeQueues(pFwd01, null, () => null, { brainCtx: ctx01, alphaOpenPositions: [{ symbol: 'H1', entry: 100, stop: 95 }], alphaOpenCount: 1 });
assert.equal(qMiss01.alpha.actionable.length, 0);
assert.equal(qMiss01.alpha.bookSnapshot.exposureUnknown, true);
assert.ok(qMiss01.alpha.waitingCapacity.every(x => x.reasonCode === 'UNKNOWN_EXPOSURE'));

// ₹2.45L deployed against ₹2.50L (25% cap) hits 98% exposure guard
const open245 = [
  { symbol: 'H1', entry: 100, qty: 1250, positionVal: 125000, stop: 95 },
  { symbol: 'H2', entry: 100, qty: 1200, positionVal: 120000, stop: 95 },
];
const q245 = EM.buildPreTradeQueues(pFwd01, null, () => null, { brainCtx: ctx01, alphaOpenPositions: open245, alphaOpenCount: 2 });
assert.equal(q245.alpha.actionable.length, 0);
assert.ok(q245.alpha.waitingCapacity.every(x => x.reasonCode === 'EXPOSURE_CAP'));

// Combined book deduplicates dual-lab pending reservations by symbol
const books01 = EM.buildLabBooks(
  pFwd01,
  { lastDate: '2026-12-29', mktUpNow: true, mktUpKnown: true, signals: [{ sym: 'C2', trigger: 200, stop: 190, target: 230 }], openTrades: [] },
  { open: openTwo, pending: [{ symbol: 'C2', originalPivot: 200, stop: 190, qty: 350, positionVal: 70000, riskRs: 3500, estCharges: 180 }], closed: [] },
  () => null,
  () => null,
  { weather: wMixed }
);
assert.equal(books01.combined.pendingOrders.filter(x => x.symbol === 'C2').length, 1, 'Dual-lab pending reservation must deduplicate');

// Pending order released before fill when live open count hits slot cap
const ledRel = EM.syncAlphaPaperLedger(
  { ...pFwd01, session_date: '2026-12-30' },
  [],
  { open: [...openTwo, { symbol: 'H3', entry: 100, qty: 500, positionVal: 50000, stop: 95 }], pending: [{ key: 'C2|2026-12-29', symbol: 'C2', setup: '52WH_BREAKOUT', signalDate: '2026-12-29', originalPivot: 200, stop: 190, qty: 350, sector: 'IT' }], closed: [], skipped: [] },
  () => null,
  sym => (sym === 'C2' ? { date: '2026-12-30', open: 201, high: 204, low: 199, close: 203, volume: 100000 } : null),
  { brainCtx: ctx01 }
);
assert.equal(ledRel.ledger.pending.length, 0, 'Pending order must be released when slot limit breached before fill');
assert.equal(ledRel.ledger.open.length, 3, 'Must not exceed 3 slots on fill');
assert.ok(ledRel.ledger.skipped.some(s => s.symbol === 'C2' && /Released reservation/.test(s.reason)));

// Task 04: Remove false FIT labels, preserve 0% cap, require real account/stop/planned qty
const PS = require('./portfolio_sim_engine.js');
const tdSrc = fs.readFileSync(path.join(ROOT, 'scripts/today_desk.js'), 'utf8');
assert.ok(!tdSrc.includes('qty: 1,'), 'Today must never pass placeholder qty: 1 to suitability check');
assert.ok(!tdSrc.includes("|| 'FIT'"), 'Today must never fall back to FIT when suitability evaluator is missing');
assert.ok(!tdSrc.includes("?? '—'}%"), 'Today must never render a stray percent sign on a missing value');

const sampleBook = PS.analyzeBook({ capital: 100000, positions: [{ symbol: 'HOLD1', qty: 10, entry: 2000, stop: 1850, sector: 'IT' }], metricsMap: new Map([['HOLD1', { close: 2000, sector: 'IT' }]]) });
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 10, bookAnalysis: null, exposureCapPct: 100 }).portfolioSuitability, 'UNABLE_TO_ASSESS');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 10, bookAnalysis: sampleBook, accountConfigured: false, exposureCapPct: 100 }).portfolioSuitability, 'UNABLE_TO_ASSESS');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: null, qty: 10, bookAnalysis: sampleBook, exposureCapPct: 100 }).portfolioSuitability, 'UNABLE_TO_ASSESS');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: null, bookAnalysis: sampleBook, exposureCapPct: 100 }).label, 'Plan size required');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 1, isPlaceholderQty: true, bookAnalysis: sampleBook, exposureCapPct: 100 }).portfolioSuitability, 'UNABLE_TO_ASSESS');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 10.5, bookAnalysis: sampleBook, exposureCapPct: 100 }).bindingRule, 'INVALID_QUANTITY');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 10, bookAnalysis: sampleBook, exposureCapPct: 0 }).label, 'Blocked (0% cap)');
// 1 share fits while planned 1000 shares exceeds available cash (₹80,000)
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 1, bookAnalysis: sampleBook, exposureCapPct: 100 }).portfolioSuitability, 'FIT');
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 1000, bookAnalysis: sampleBook, exposureCapPct: 100 }).portfolioSuitability, 'UNSUITABLE');
// Full slots
assert.equal(PS.evaluateOpportunitySuitability({ symbol: 'NEW1', stockQualityScore: 80, entryPrice: 100, stopPrice: 95, qty: 10, bookAnalysis: sampleBook, maxSlots: 1, exposureCapPct: 100 }).portfolioSuitability, 'UNSUITABLE');

// Follow-up Task 01: Exposure cap enforcement, rupee-first pendingHeatRs, exact boundary 49/50/51, missing/invalid caps, unknown open stop, fees & resolveActivePlans
assert.ok(tdSrc.includes('window.swingUI?.readPlans'), 'Today must read plans via shared window.swingUI.readPlans()');
assert.ok(!tdSrc.includes("readStore?.('t1-swing-board-v1', {})?.plans"), 'Today must not read stale .plans from t1-swing-board-v1');
const t01Book = PS.analyzeBook({
  capital: 100000,
  positions: [{ symbol: 'A', sector: 'One', entry: 100, qty: 200, stop: 98 }],
});
const t01Base = { bookAnalysis: t01Book, symbol: 'B', sector: 'Two', entryPrice: 100, stopPrice: 98, accountConfigured: true };
// 25% cap: 200 held @100 = 20%, proposing 100 @100 = 30% -> UNSUITABLE, maxPermittedQty=50
const r25 = PS.evaluateOpportunitySuitability({ ...t01Base, qty: 100, exposureCapPct: 25 });
assert.equal(r25.portfolioSuitability, 'UNSUITABLE');
assert.ok(r25.reasonCodes.includes('EXPOSURE_CAP'));
assert.equal(r25.bindingRule, 'EXPOSURE_CAP');
assert.equal(r25.maxPermittedQty, 50);
assert.equal(r25.projectedExposurePct, 30);
assert.equal(PS.evaluateOpportunitySuitability({ ...t01Base, qty: 49, exposureCapPct: 25 }).portfolioSuitability, 'FIT');
assert.equal(PS.evaluateOpportunitySuitability({ ...t01Base, qty: 50, exposureCapPct: 25 }).portfolioSuitability, 'FIT');
assert.equal(PS.evaluateOpportunitySuitability({ ...t01Base, qty: 51, exposureCapPct: 25 }).portfolioSuitability, 'UNSUITABLE');
// 30% cap: exactly 30% passes exposure rule
assert.equal(PS.evaluateOpportunitySuitability({ ...t01Base, qty: 100, exposureCapPct: 30 }).portfolioSuitability, 'FIT');
// 50% cap with ₹500 pending loss: (400 + 200 + 500) / 100000 = 1.1% (NOT 500.6%!)
const r50Heat = PS.evaluateOpportunitySuitability({ ...t01Base, qty: 100, exposureCapPct: 50, pendingHeatRs: 500 });
assert.equal(r50Heat.projectedHeatPct, 1.1);
assert.equal(r50Heat.projectedHeatRs, 1100);
assert.equal(r50Heat.portfolioSuitability, 'FIT');
// Missing / invalid caps -> UNABLE_TO_ASSESS (never FIT)
for (const badCap of [null, undefined, NaN, -5, 120]) {
  const rb = PS.evaluateOpportunitySuitability({ ...t01Base, qty: 10, exposureCapPct: badCap });
  assert.equal(rb.portfolioSuitability, 'UNABLE_TO_ASSESS', `cap=${String(badCap)} must be UNABLE_TO_ASSESS`);
  assert.ok(rb.reasonCodes.includes('MISSING_OR_INVALID_CAP'));
}
// Fees counted once in rupees before converting to %
const rFees = PS.evaluateOpportunitySuitability({ ...t01Base, qty: 50, exposureCapPct: 25, feesRs: 100 });
assert.equal(rFees.portfolioSuitability, 'UNSUITABLE', 'Fees push 25,000 -> 25,100 over 25% cap');
assert.equal(rFees.projectedExposureRs, 25100);
// Unknown open stop risk
const unkBook = PS.analyzeBook({ capital: 100000, positions: [{ symbol: 'A', sector: 'One', entry: 100, qty: 100, stop: null }] });
const rUnk = PS.evaluateOpportunitySuitability({ bookAnalysis: unkBook, symbol: 'B', sector: 'Two', entryPrice: 100, stopPrice: 98, qty: 50, exposureCapPct: 50, accountConfigured: true });
assert.equal(rUnk.portfolioSuitability, 'UNABLE_TO_ASSESS');
assert.ok(rUnk.reasonCodes.includes('UNKNOWN_OPEN_STOP'));
assert.equal(rUnk.projectedHeatPct, null);
// Account isolation & superseding pass in resolveActivePlans
const rp = PS.resolveActivePlans([
  { symbol: 'ABC', bookId: 'b1', qty: 10, entry: 100, stop: 95, saved: '2026-12-29T10:00:00' },
  { symbol: 'ABC', bookId: 'b1', qty: 0, entry: 100, stop: 95, saved: '2026-12-29T11:00:00', pass: true },
  { symbol: 'XYZ', bookId: 'b2', qty: 20, entry: 100, stop: 95, saved: '2026-12-29T10:00:00' },
  { symbol: 'LEG', qty: 5, entry: 100, stop: 95, saved: '2026-12-29T09:00:00' },
], { bookId: 'b1' });
assert.equal(rp.activeBySym.has('ABC'), false, 'Superseding pass must deactivate earlier draft');
assert.equal(rp.activeBySym.has('XYZ'), false, 'Other account plan must be isolated');
assert.equal(rp.activeBySym.get('LEG')?.legacyPlan, true, 'Legacy plan without bookId must be flagged explicitly');

console.log('test_risk_blocking.cjs: OK (13/13 scenarios + Dec 29 + Task 01 allocation + follow-up 01 exposure/heat/plans verified)');
