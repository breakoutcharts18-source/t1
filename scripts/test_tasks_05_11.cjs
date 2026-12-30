'use strict';
const assert = require('node:assert/strict');
globalThis.BCLabCosts = require('./lab_costs.js');
globalThis.BCDataHealth = require('./data_health_engine.js');
const LB = require('./lab_brain.js');
const EA = require('./earnings_engine.js');
const GR = require('./groups_engine.js');
const PS = require('./portfolio_sim_engine.js');
const WL = require('./watchlist_view.js');
const JI = require('./journal_intel_engine.js');

// --- Task 05: Score coverage disclosure, unscaled score, core completeness, zero vs null ---
const sparseOpp = LB.computeOpportunityScore({ symbol: 'SPARSE', lab: 'ALPHA', rsPct: 95, atrPct: 2.0, fromHigh: -1, riskPct: 5, distPct: 0.2 }, null, null);
assert.ok(sparseOpp.coveragePct < 100, 'Sparse input must disclose partial weight coverage');
assert.match(sparseOpp.coverageLabel, /\/100 · \d+% of factor weight available/);
assert.ok(sparseOpp.unscaledScore < sparseOpp.score, 'Unscaled score must stay strictly below rescaled score when factors are missing');
assert.match(sparseOpp.probabilityDisclaimer, /not a win probability/i);
assert.equal(sparseOpp.coreEvidenceComplete, true);

const zeroRsOpp = LB.computeOpportunityScore({ symbol: 'ZERO', lab: 'ALPHA', rsPct: 0, atrPct: 2.5, fromHigh: -2, riskPct: 5 }, null, null);
const rsFactor = zeroRsOpp.factors.find(f => f.key === 'relativeStrength');
assert.equal(rsFactor.score, 0, 'Genuine zero score must stay 0, never treated as missing');
assert.equal(zeroRsOpp.missingFactors.includes('Relative strength'), false);

// --- Task 06: Turnaround, one-off, lender non-manufacturing guard, zero margin delta, future filing exclusion ---
const lossToProfit = EA.analyzeCompany('LTP', {
  liveFundamentals: {
    statements: {
      LTP: {
        reporting_basis: 'Consolidated',
        filed_date: '2026-11-10',
        quarter: { e: '2026-09-30', rev: 120, op: 18, pat: 12, pbt: 16, eps: 2.0, tax: 4, oi: 1, fin: 1, dep: 2 },
        previous_year_quarter: { e: '2025-09-30', rev: 100, op: -5, pat: -4, pbt: -5, eps: -0.7, tax: 0, oi: 0, fin: 1, dep: 2 },
      },
    },
  },
}, { sector: 'Manufacturing', asOfDate: '2026-12-01' });
assert.equal(lossToProfit.earningsChangeType, 'TURNAROUND');
assert.equal(lossToProfit.growth.epsYoy, null, 'Prior loss must not produce misleading EPS growth %');

const lender = EA.analyzeCompany('HDFCTEST', {
  liveFundamentals: {
    statements: {
      HDFCTEST: {
        financial_company: true,
        reporting_basis: 'Consolidated',
        filed_date: '2026-11-01',
        quarter: { e: '2026-09-30', rev: 500, op: 200, pat: 140, pbt: 185, eps: 10, oi: 5, fin: 0, dep: 0 },
        previous_year_quarter: { e: '2025-09-30', rev: 450, op: 180, pat: 126, pbt: 166, eps: 9, oi: 5, fin: 0, dep: 0 },
      },
    },
  },
}, { sector: 'Banking', asOfDate: '2026-12-01' });
assert.equal(lender.capital.assetTurnover, null, 'Lenders must not expose manufacturing assetTurnover');
assert.equal(lender.capital.cashConversionPct, null, 'Lenders must not expose manufacturing cash conversion');
assert.equal(lender.growth.opmDeltaPp, 0, 'Zero margin change must be preserved as literal 0');

const futureReplay = EA.analyzeCompany('FUT', {
  liveFundamentals: {
    statements: {
      FUT: {
        reporting_basis: 'Consolidated',
        filed_date: '2026-12-15',
        quarter: { e: '2026-09-30', rev: 120, op: 20, pat: 15, pbt: 20, eps: 3.0 },
        previous_quarter: { e: '2026-06-30', rev: 100, op: 10, pat: 8, pbt: 10, eps: 1.6, filed_date: '2026-08-10' },
      },
    },
  },
}, { sector: 'IT', asOfDate: '2026-12-01' });
assert.equal(futureReplay.futureFilingExcluded, true, 'Filing strictly after asOfDate must be excluded on historical replay');

// --- Task 08: Narrow heavyweight-driven vs broad advancing sector ---
const heavyGroup = {
  name: 'NarrowTech',
  members: [
    { symbol: 'BIG', r21: 30 },
    ...Array.from({ length: 9 }, (_, i) => ({ symbol: 'L' + i, r21: -1 })),
  ],
};
const broadGroup = {
  name: 'BroadCap',
  members: [
    ...Array.from({ length: 8 }, (_, i) => ({ symbol: 'W' + i, r21: 6 + i * 0.5 })),
    { symbol: 'D1', r21: -1 },
    { symbol: 'D2', r21: -0.5 },
  ],
};
const tinyGroup = { name: 'Tiny', members: [{ symbol: 'T1', r21: 5 }, { symbol: 'T2', r21: 3 }] };
const secRes = GR.analyzeSectorLeadership([heavyGroup, broadGroup, tinyGroup], 1.0);
assert.equal(secRes[0].medianReturn, -1);
assert.equal(secRes[0].exLeaderMeanReturn, -1);
assert.equal(secRes[0].narrowParticipation, true);
assert.equal(secRes[0].classification, 'Narrow heavyweight-driven');
assert.equal(secRes[1].advancingPct, 80);
assert.equal(secRes[1].narrowParticipation, false);
assert.equal(secRes[1].classification, 'Broad leader');
assert.equal(secRes[2].tinyGroupFlag, true);

// --- Task 09: 100 sh @ 100, mark 125, stop 115 -> Rs 1,000 mark-to-stop downside & Rs 1,500 protected gain ---
const stRes = PS.stressTestNextPosition({
  capital: 1000000,
  positions: [{ symbol: 'WIN1', sector: 'Pharma', qty: 100, entry: 100, ltp: 125, stop: 115, initialStop: 95 }],
  proposed: { symbol: 'NEW1', sector: 'Pharma', entry: 200, stop: 190 },
  limits: { maxHeatPct: 6, maxSectorPct: 30, maxStockPct: 20, maxExposurePct: 100, maxSingleRiskPct: 1.0 },
  seriesFn: () => [['2026-12-01', 100, 101, 99, 100, 1000]], // short history -> unknown correlation!
});
assert.equal(stRes.markToStopDownsideRs, 1000);
assert.equal(stRes.protectedGainVsEntryRs, 1500);
assert.equal(stRes.hasUnknownDiversification, true, 'Short price history must stay unknown risk, never assumed diversified');
assert.equal(stRes.previewOnly, true);
assert.ok(stRes.maxWholeShares > 0 && stRes.limitingConstraint !== 'NONE');

const missStop = PS.stressTestNextPosition({ capital: 500000, positions: [{ symbol: 'NS', sector: 'IT', qty: 10, entry: 100, ltp: 100, stop: null }] });
assert.equal(missStop.unknownRiskCount, 1);

// --- Task 10: First observation vs 30 watched with 2 changes + material risk auto-unsnooze ---
const baseRows = Array.from({ length: 30 }, (_, i) => ({ symbol: `W${String(i).padStart(2, '0')}`, rs: 70, vs50Pct: 3, near52w: -8, rfLevel: 'NONE', evCount: 0 }));
const firstObs = WL.diffSinceLastClose(null, baseRows);
assert.equal(firstObs.firstObservation, true);
assert.equal(firstObs.changed.length, 0, 'First observation / cache clear must never flag entire list as new');

const nextRows = baseRows.map((r, i) => (
  i === 0 ? { ...r, rfLevel: 'HIGH' }
    : i === 5 ? { ...r, vs50Pct: -1.5 }
      : r
));
const diff = WL.diffSinceLastClose({ sessionDate: '2026-12-28', rows: baseRows }, nextRows, { snoozed: { W00: true } });
assert.equal(diff.changed.length, 2);
assert.equal(diff.unchangedCount, 28);
assert.equal(diff.changed[0].symbol, 'W00');
assert.equal(diff.changed[0].unsnoozedByRisk, true, 'Material risk change must override snooze automatically');

// --- Task 11: 20-session horizon invariance (bars 21-25), 3-bar stays open, grossR=0 at flat exit, slot-capped replacement ---
const make25Bars = tailClose => Array.from({ length: 25 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
  const c = i < 20 ? 100 : tailClose;
  return [d, 100, 101, 99, c, 50000];
});
const dec = { date: '2026-10-31', pivot: 100, limit: 103, stop: 95, symbol: 'HZ', category: 'Deliberately skipped' };
const simA = JI.simulateCounterfactual(dec, make25Bars(100), { horizon: 20, costPct: 0.34 });
const simB = JI.simulateCounterfactual(dec, make25Bars(140), { horizon: 20, costPct: 0.34 });
assert.equal(simA.exitPx, simB.exitPx, 'Changing bars 21-25 must not alter 20-session result');
assert.equal(simA.grossR, 0, 'Identical entry and exit prices must give grossR = 0');
assert.ok(simA.netR < 0, 'Net R must reflect costs when grossR = 0');
assert.equal(simA.stillOpen, false);

const sim3 = JI.simulateCounterfactual(dec, make25Bars(100).slice(0, 3), { horizon: 20, costPct: 0.34 });
assert.equal(sim3.stillOpen, true, '3 bars on a 20-session rule must remain OPEN, not Horizon close (20D)');
assert.match(sim3.outcomeReason, /Open/i);

const ledRes = JI.analyzeDecisionLedger(
  [{ ...dec, symbol: 'A' }, { ...dec, symbol: 'B' }],
  { seriesFn: () => make25Bars(100), availableSlots: 1 }
);
assert.equal(ledRes.hypotheticalBenchmarkOnly.skippedTriggeredN, 2);
assert.equal(ledRes.hypotheticalBenchmarkOnly.fundedReplacementsN, 1, 'One available slot cannot fund two hypothetical replacements');

console.log('test_tasks_05_11.cjs: OK (Tasks 05, 06, 08, 09, 10, 11 verified)');
