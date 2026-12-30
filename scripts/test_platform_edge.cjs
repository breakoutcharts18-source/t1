#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const DH = require(path.join(__dirname, 'data_health_engine.js'));
const EA = require(path.join(__dirname, 'earnings_engine.js'));
const AP = require(path.join(__dirname, 'aplus_screener.js'));
const PR = require(path.join(__dirname, 'post_results_engine.js'));
const Inst = require(path.join(__dirname, 'institutional_engine.js'));
const RP = require(path.join(__dirname, 'regime_perf_engine.js'));
const FB = require(path.join(__dirname, 'false_breakout_engine.js'));
const TP = require(path.join(__dirname, 'trade_planner_engine.js'));
const PS = require(path.join(__dirname, 'portfolio_sim_engine.js'));
const JI = require(path.join(__dirname, 'journal_intel_engine.js'));
const RC = require(path.join(__dirname, 'research_centre_engine.js'));
const IA = require(path.join(__dirname, 'intelligent_alerts.js'));

function makeBars(n, opts = {}) {
  const out = [];
  const startMs = Date.parse('2025-06-02T00:00:00Z');
  let px = opts.startPrice || 100;
  let dayOffset = 0;
  while (out.length < n) {
    const d = new Date(startMs + dayOffset * 86400000);
    dayOffset++;
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const iso = d.toISOString().slice(0, 10);
    const i = out.length;
    const drift = opts.driftAt ? opts.driftAt(i, px) : (0.002 + ((i % 7) - 3) * 0.004);
    const o = px;
    const c = Math.max(10, o * (1 + drift));
    const spread = opts.spreadAt ? opts.spreadAt(i) : 0.015;
    const h = Math.max(o, c) * (1 + spread);
    const l = Math.min(o, c) * (1 - spread);
    const v = opts.volAt ? opts.volAt(i) : (500000 + (i % 5) * 30000);
    out.push([iso, Number(o.toFixed(2)), Number(h.toFixed(2)), Number(l.toFixed(2)), Number(c.toFixed(2)), Math.round(v)]);
    px = c;
  }
  return out;
}

console.log('1. Testing BCDataHealth (Phase 17)...');
{
  const gTurn = DH.safePctGrowth(12, -4);
  assert.equal(gTurn.comparable, false);
  assert.equal(gTurn.status, 'turnaround');
  assert.equal(gTurn.pct, null);

  const gLoss = DH.safePctGrowth(-5, 10);
  assert.equal(gLoss.comparable, false);
  assert.equal(gLoss.status, 'deteriorated_to_loss');

  const gZero = DH.safePctGrowth(10, 0);
  assert.equal(gZero.comparable, false);

  const gValid = DH.safePctGrowth(125, 100);
  assert.equal(gValid.comparable, true);
  assert.equal(gValid.pct, 25);

  const mixChk = DH.checkBasisConsistency([
    { period: '2026-06-30', basis: 'Consolidated' },
    { period: '2026-03-31', basis: 'Standalone' },
  ]);
  assert.equal(mixChk.status, 'mixed_basis');

  const stmtChk = DH.checkStatementConsistency({ rev: 500, exp: 400, op: 60, pbt: 50, tax: 10, pat: 40 });
  assert.equal(stmtChk.ok, false);

  const audit = DH.auditIntegrity({
    snap: { latest: '2026-12-28', active: [{ symbol: 'AAA', close: 100 }, { symbol: 'BBB', close: 200 }], metrics: [{ symbol: 'AAA', close: 100 }, { symbol: 'AAA', close: 100, adjustmentStatus: 'unresolved' }] },
    mc: { s: {} },
    now: new Date('2026-12-29T12:00:00Z'),
  });
  assert.equal(audit.counts.duplicateSymbols, 1);
  assert.equal(audit.counts.unresolvedCorpActions, 1);
  assert.equal(audit.healthy, false);
}

console.log('2. Testing BCEarnings (Phase 2)...');
{
  const qMap = {
    'Dec 2024': 100, 'Mar 2025': 115, 'Jun 2025': 130, 'Sep 2025': 150,
    'Dec 2025': 125, 'Mar 2026': 160, 'Jun 2026': 195, 'Sep 2026': 240,
  };
  const opMap = {
    'Dec 2024': 12, 'Mar 2025': 15, 'Jun 2025': 18, 'Sep 2025': 22,
    'Dec 2025': 18, 'Mar 2026': 26, 'Jun 2026': 35, 'Sep 2026': 48,
  };
  const patMap = {
    'Dec 2024': 8, 'Mar 2025': 10, 'Jun 2025': 12, 'Sep 2025': 15,
    'Dec 2025': 12, 'Mar 2026': 18, 'Jun 2026': 25, 'Sep 2026': 34,
  };
  const epsMap = {
    'Dec 2024': 2.0, 'Mar 2025': 2.5, 'Jun 2025': 3.0, 'Sep 2025': 3.8,
    'Dec 2025': 3.0, 'Mar 2026': 4.5, 'Jun 2026': 6.2, 'Sep 2026': 8.5,
  };
  const mockMc = {
    s: {
      TESTCO: {
        'Quarterly results': { Sales: qMap, 'Operating Profit': opMap, 'Net Profit': patMap, 'EPS in Rs': epsMap, 'Other Income': { 'Sep 2026': 1, 'Sep 2025': 1 }, Interest: { 'Sep 2026': 2, 'Sep 2025': 2 }, 'Tax %': { 'Sep 2026': 25, 'Sep 2025': 25 } },
        'Cash flow': { 'Cash from Operating Activity': { 'Mar 2025': 40, 'Mar 2026': 95 }, 'Free Cash Flow': { 'Mar 2025': 20, 'Mar 2026': 65 } },
        'Ratios': { 'ROCE %': { 'Mar 2025': 18, 'Mar 2026': 24 } },
      },
    },
    m: { TESTCO: [24, 1500, 2.0, 24, 21, 18, 5, 0.2] },
    h: { TESTCO: [['2026-09-30', 60, 12, 8, 20, null, null, null, '2026-10-15'], ['2026-06-30', 60, 10, 7, 23]] },
  };
  const ea = EA.analyzeCompany('TESTCO', { mc: mockMc }, { industry: 'Software & IT Services' });
  assert.equal(ea.growth.ttmReady, true, '8 same-basis quarters enable TTM growth');
  assert.equal(ea.acceleration.salesAccelerating, true);
  assert.equal(ea.acceleration.epsAccelerating, true);
  assert.equal(ea.sectorTemplate.id, 'IT_SERVICES');
  assert(ea.sectorMetrics.metrics.some(([, v, ok]) => !ok && /Unavailable/i.test(v)), 'Missing IT deal wins explicitly labeled Unavailable');
  assert.equal(EA.FUND_PRESETS.length, 15);
  assert.equal(EA.FUND_PRESETS[0].test(ea), true, 'Earnings Acceleration preset must match');
  assert.equal(EA.FUND_PRESETS[1].test(ea), true, 'Sales & Profit Acceleration preset must match');
}

console.log('3. Testing BCAplus & BCPostResults (Phases 1 & 4)...');
{
  // Construct 140 bars forming a rising trend followed by contracting VCP & breakout on trigger bar
  const bars = makeBars(140, {
    startPrice: 100,
    driftAt: (i) => {
      if (i < 85) return 0.008; // strong uptrend
      if (i < 105) return i < 95 ? -0.015 : 0.015; // C1 ~15% contraction
      if (i < 122) return i < 114 ? -0.007 : 0.007; // C2 ~6% contraction
      if (i < 139) return i % 2 === 0 ? -0.001 : 0.0015; // C3 super tight consolidation <3%
      return 0.025; // trigger bar: breaks out cleanly within +3% of prior 20D high
    },
    spreadAt: i => (i >= 125 && i < 139 ? 0.005 : 0.015),
    volAt: i => (i >= 125 && i < 139 ? 180000 : i === 139 ? 1600000 : 500000),
  });
  const baseOnly = AP.analyzeBase(bars);
  const triggerBarClose = bars.at(-1)[4];
  assert(baseOnly.pivot < triggerBarClose, 'Pivot calculated from [0..n-2] must sit below breakout bar close');

  const stockMeta = {
    symbol: 'LEADER', close: triggerBarClose, rs: 92, rsDelta21: 6, turn: 25,
    s20: triggerBarClose * 0.96, s50: triggerBarClose * 0.91, s150: triggerBarClose * 0.80, s200: triggerBarClose * 0.74,
    near: -2, adr: 2.2, rvol: 2.5,
  };
  const ev = AP.evaluateStock('LEADER', { tech: stockMeta, bars, rawBars: bars });
  assert.equal(ev.stage, 'CONFIRMED BREAKOUT', 'Clean high-vol close above prior pivot must be CONFIRMED BREAKOUT');
  assert(/NOT/i.test(ev.formulaDisclaimer) && /hypothes/i.test(ev.formulaDisclaimer), 'Score disclaimer must warn score is a hypothesis, not probability');

  // Guard: If close < pivot, stage must NEVER be CONFIRMED BREAKOUT
  const belowBars = bars.slice(0, -1);
  const evBelow = AP.evaluateStock('LEADER', { tech: { ...stockMeta, close: belowBars.at(-1)[4] }, bars: belowBars, rawBars: belowBars });
  assert.notEqual(evBelow.stage, 'CONFIRMED BREAKOUT');

  // Volume classifier must never claim institutional buying from OHLCV
  const volCls = AP.analyzeVolume(bars, bars);
  assert(!/institutional buying/i.test(volCls.classification));

  // Post-results IST classification
  assert.equal(PR.classifyAnnouncementTiming('2026-11-02', '08:40').sessionType, 'Before market open');
  assert.equal(PR.classifyAnnouncementTiming('2026-11-02', '12:15').sessionType, 'During market hours');
  assert.equal(PR.classifyAnnouncementTiming('2026-11-02', '18:05').sessionType, 'After market close');
  assert.equal(PR.classifyAnnouncementTiming('2026-11-01', '10:00').sessionType, 'Non-trading day');
}

console.log('4. Testing BCInstitutional (Phase 3)...');
{
  const deals = [
    // Exact BSE/NSE mirrored duplicate
    { date: '2026-12-10', symbol: 'ACCUM', investor: 'Alpha Capital Ltd', side: 'buy', valueCr: 40, exchange: 'NSE', dealType: 'Bulk', quantity: 100000 },
    { date: '2026-12-10', symbol: 'ACCUM', investor: 'Alpha Capital Limited', side: 'buy', valueCr: 40, exchange: 'BSE', dealType: 'Bulk', quantity: 100000 },
    // Same-day trading flip that completely washes out (20Cr buy - 20Cr sell)
    { date: '2026-12-12', symbol: 'FLIPCO', investor: 'HFT Algo LLP', side: 'buy', valueCr: 20, exchange: 'NSE', dealType: 'Bulk', quantity: 50000 },
    { date: '2026-12-12', symbol: 'FLIPCO', investor: 'HFT Algo LLP', side: 'sell', valueCr: 20, exchange: 'NSE', dealType: 'Bulk', quantity: 50000 },
  ];
  const res = Inst.computeNetDirectionalDeals(deals, { refDate: '2026-12-20' });
  assert.equal(res.mirroredRemoved, 1, 'Mirrored cross-exchange row must be deduplicated');
  assert.equal(res.bySymbol.get('ACCUM').netDirectionalCr, 40, 'Mirrored buy must not be double counted as 80Cr');
  assert.equal(res.bySymbol.get('FLIPCO').netDirectionalCr, 0, 'Same-day round-trip flip must net to 0');
  assert.equal(res.bySymbol.get('FLIPCO').sameDayFlipVolumeCr, 40);

  const symRes = Inst.analyzeSymbol('ACCUM', {
    mc: { h: { ACCUM: [['2026-09-30', 52, 12.5, 9.0, 26.5, null, null, null, '2026-10-18'], ['2026-06-30', 53, 10.5, 8.0, 28.5], ['2026-03-31', 53, 9.5, 7.5, 30.0]] } },
    dealsMap: res.bySymbol,
  });
  assert.equal(symRes.classification, 'Sustained accumulation');
  assert.equal(symRes.consecutiveAccQ, 2);
  assert(/never real-time/i.test(symRes.periodDisclosureNote));
}

console.log('5. Testing BCRegimePerf & BCFalseBreakout (Phases 5 & 9)...');
{
  const symBars = makeBars(260, {
    startPrice: 100,
    driftAt: i => (i === 180 ? 0.045 : i === 258 ? 0.045 : (i % 6 === 0 ? -0.008 : 0.003)),
    volAt: i => (i === 180 || i === 258 ? 1500000 : 400000),
  });
  // Signal at index 258 only has 1 trailing bar -> incomplete 20D/5D! Must be excluded from completed20D
  const sigRes = RP.extractSignals([{ symbol: 'SYN', bars: symBars, rs: 90, sector: 'Capital Goods', mcap: 15000 }]);
  const summary = RP.summarizeCompletedSignals(sigRes.signals);
  const immatureSignals = sigRes.signals.filter(s => !s.completed20D).length;
  assert.equal(summary.incomplete20DExcluded, immatureSignals, 'Incomplete tail outcome windows must be explicitly excluded');

  // Test False Breakout benchmark gate
  const fbUniverse = Array.from({ length: 12 }, (_, idx) => ({
    s: 'SYM' + idx,
    a: makeBars(240, { startPrice: 80 + idx * 5, driftAt: i => (i % 19 === 0 ? 0.045 : (i % 3 === 0 ? -0.015 : 0.005)) }),
  }));
  const fbEvents = FB.extractEvents(fbUniverse);
  const fbVal = FB.validateOutOfSample(fbEvents);
  assert(fbVal && typeof fbVal.verdict === 'string');
  if (fbVal.ok && !fbVal.productionEnabled) {
    const scored = FB.scoreCandidate(fbEvents[0], fbVal);
    assert.equal(scored.calibratedProbPct, null, 'Model excluded from production must not output ML probabilities');
  }
}

console.log('6. Testing BCTradePlanner & BCPortfolioSim (Phases 7 & 8)...');
{
  // Wide structural stop of ~18% must NEVER be artificially capped/reduced
  const wideBars = makeBars(60, { startPrice: 100, spreadAt: i => (i === 48 ? 0.16 : 0.015) });
  // Force base low at 80 vs last close 100
  wideBars[48][3] = 80;
  const tpWide = TP.buildTradePlan({
    symbol: 'WIDE',
    bars: wideBars,
    stockMeta: { close: wideBars.at(-1)[4], rs: 88, avgVol20: 1000000 },
    stopMethod: 'base_low',
    capital: 500000,
    riskBudgetPct: 1,
  });
  assert(tpWide.ok && tpWide.distanceToStopPct > 15, 'Structural stop distance must NEVER be artificially capped below actual distance');
  assert.equal(tpWide.scenariosR.length, 3);

  // Portfolio suitability must flag UNSUITABLE when heat limit would breach, even on high stock score
  const book = PS.analyzeBook({
    capital: 500000,
    positions: [{ symbol: 'HELD1', qty: 100, entry: 2000, stop: 1700, sector: 'Chemicals' }], // 30k = 6% heat
    metricsMap: new Map([['HELD1', { close: 2000, sector: 'Chemicals' }]]),
    limits: { maxHeatPct: 6, maxSectorPct: 30 },
  });
  const suit = PS.evaluateOpportunitySuitability({
    symbol: 'CAND2',
    stockQualityScore: 95,
    entryPrice: 1000,
    stopPrice: 920,
    qty: 50,
    sector: 'Chemicals',
    bookAnalysis: book,
    exposureCapPct: 100,
  });
  assert.equal(suit.stockQualityScore, 95);
  assert.equal(suit.portfolioSuitability, 'UNSUITABLE');

  const sim = PS.simulateConcurrentTrigger({
    bookAnalysis: book,
    pendingPlans: [{ symbol: 'PLAN1', entry: 500, limit: 505, stop: 460, qty: 200 }],
    metricsMap: new Map([['PLAN1', { sector: 'Chemicals' }]]),
  });
  assert.equal(sim.stressScenarios.length, 5);
  assert(sim.violations.length >= 1);
}

console.log('7. Testing BCJournalIntel (Phases 10 & 11)...');
{
  const perf = JI.analyzePerformance({
    closedTrades: [
      { symbol: 'A', entryDate: '2026-10-01', exitDate: '2026-10-12', entry: 112, exit: 95, qty: 100, pnl: -1750, charges: 50, r: -1.6, setup: 'Breakout' },
      { symbol: 'B', entryDate: '2026-10-05', exitDate: '2026-10-15', entry: 200, exit: 230, qty: 100, pnl: 2920, charges: 80, r: 2.0, setup: 'VCP' },
    ],
    plans: [{ symbol: 'A', date: '2026-10-01', entry: 105, limit: 107, stop: 99, qty: 50, pass: false, setup: 'Breakout' }],
    capital: 500000,
  });
  assert.equal(perf.count, 2);
  assert(perf.mistakes.some(m => m.key === 'chasing'), 'Entry above limit must detect chasing');
  assert(perf.mistakes.some(m => m.key === 'oversizing'), 'Qty double planned must detect oversizing');
  assert.equal(perf.weeklyReview9.length, 9);

  // Hindsight-free counterfactual: skipped stock that soared BEFORE ever entering [pivot..limit] must NOT count!
  const barsNeverEntered = [
    ['2026-11-01', 98, 99, 97, 98, 100000],
    ['2026-11-02', 95, 96, 89, 90, 100000], // hits stop 92 first
    ['2026-11-03', 92, 130, 91, 128, 500000], // rallies later!
  ];
  const sim = JI.simulateCounterfactual({ date: '2026-11-01', pivot: 100, limit: 103, stop: 92 }, barsNeverEntered);
  assert.equal(sim.triggered, false, 'Stopped before entry trigger must remain untriggered (zero hindsight bias)');
}

console.log('8. Testing BCResearchCentre & BCIntelAlerts (Phases 12, 12A, 13)...');
{
  const univ = Array.from({ length: 18 }, (_, k) => ({
    symbol: 'U' + k,
    sector: k % 3 === 0 ? 'IT' : k % 3 === 1 ? 'Auto' : 'Pharma',
    bars: makeBars(180, { startPrice: 100 + k * 4, driftAt: i => (i % 15 === 0 ? 0.04 : 0.002) }),
  }));
  const bench = RC.benchmarkAllStrategies(univ);
  assert.equal(bench.results.length, 13);
  const abl = RC.runFilterAblation(univ);
  assert.equal(abl.ladder.length, 6); // Strategy A -> F
  assert.equal(abl.ablation.length, 5); // F minus each of 5 filters

  const alerts = IA.evaluateSystem({
    snap: {
      latest: '2026-12-28',
      active: [
        { symbol: 'HELD1', close: 90, rs: 80, rvol: 2.5, sma50: 100, s50: 100 },
        { symbol: 'HELD1', close: 90, rs: 80, rvol: 2.5, sma50: 100, s50: 100 },
      ],
      metricsMap: new Map([['HELD1', { symbol: 'HELD1', close: 90, rs: 80, rvol: 2.5, s50: 100 }]]),
      watchlist: new Set(['HELD1']),
      series: () => univ[0].bars,
    },
    portfolio: { capital: 500000, positions: [{ symbol: 'HELD1', qty: 100, entry: 100, stop: 95 }] },
  });
  assert(alerts.alerts.some(a => a.category === 'Stop-Loss Breach' && a.priority === 1));
  const stopBreaches = alerts.alerts.filter(a => a.category === 'Stop-Loss Breach' && a.symbol === 'HELD1');
  assert.equal(stopBreaches.length, 1, 'Duplicate alerts on same session must be suppressed');
}

console.log('ALL PRIORITY 1-4 ENGINE UNIT & INTEGRITY TESTS PASSED cleanly.');
