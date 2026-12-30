'use strict';
const assert = require('node:assert/strict');
const R = require('./regime_engine.js');

// Exact 2026-12-24 production snapshot values: must match alpha/daily_picker.py 1:1
const det = R.classifyAdaptive({
  pctAbv20: 0.37, pctAbv50: 0.508, pctAbv200: 0.502,
  chgAbv20_5d: -0.118, pctAbv50_10: 0.55, medRet5: -1.31, medRet21: 0.01,
});
assert.equal(det.label, 'Mixed');
assert.equal(det.adaptiveState, 'Deteriorating market');
assert.equal(det.displayTitle, 'Mixed · Deteriorating');
assert.equal(det.exposureCapPct, 25);

const bull = R.classifyAdaptive({ pctAbv20: 0.65, pctAbv50: 0.72, pctAbv200: 0.68, medRet21: 3.5 });
assert.equal(bull.label, 'Strong');
assert.equal(bull.adaptiveState, 'Strong bullish trend');
assert.equal(bull.exposureCapPct, 100);

const selBull = R.classifyAdaptive({ pctAbv20: 0.55, pctAbv50: 0.58, pctAbv200: 0.45 });
assert.equal(selBull.label, 'Strong');
assert.equal(selBull.adaptiveState, 'Selective bullish market');

const rec = R.classifyAdaptive({ pctAbv20: 0.48, pctAbv50: 0.32, pctAbv50_10: 0.25, chgAbv20_5d: 0.16 });
assert.equal(rec.label, 'EarlyRecovery');
assert.equal(rec.adaptiveState, 'Early bullish recovery');

const side = R.classifyAdaptive({ pctAbv20: 0.46, pctAbv50: 0.48, chgAbv20_5d: 0.01, medRet5: 0.3 });
assert.equal(side.label, 'Mixed');
assert.equal(side.adaptiveState, 'Sideways market');

const bear = R.classifyAdaptive({ pctAbv20: 0.25, pctAbv50: 0.28, chgAbv20_5d: -0.05 });
assert.equal(bear.label, 'Weak');
assert.equal(bear.adaptiveState, 'Bearish market');
assert.equal(bear.exposureCapPct, 0);

const vol = R.classifyAdaptive({ pctAbv20: 0.55, pctAbv50: 0.60, medVol20: 54.0 });
assert.equal(vol.adaptiveState, 'High-volatility instability');
assert.equal(vol.exposureCapPct, 0);

// Supporting reads must never override primary label
R.setPrimaryFromPicks({
  session_date: '2026-12-24',
  market_regime: { label: 'Mixed', adaptive_state: 'Deteriorating market', pct_abv20: 37.0, pct_abv50: 50.8, pct_abv200: 50.2, chg_abv20_5d_pp: -11.8, exposure_cap_pct: 25 },
});
R.setSupportingHealth({ healthScore: 31, exposurePosture: 'Defensive', latest: '2026-12-24' });
R.setSupportingBenchmark({
  source: 'yahoo-chart-2y',
  nifty500: { last: 23664.05, vsSma50Pct: -1.4, vsSma200Pct: 2.8, off52whPct: -6.2 },
  indiaVix: { last: 12.655, band: 'Low', pctRank1y: 12.5 },
});
const prim = R.getPrimary({ latest: '2026-12-24', active: [], breadth: { total: 1857, above20: 32, above50: 35, regime: 'Weak breadth' } });
assert.equal(prim.label, 'Mixed');
assert.equal(prim.adaptiveState, 'Deteriorating market');
assert.equal(prim.supporting.marketHealth.healthScore, 31);
assert.equal(prim.supporting.fullUniverse.total, 1857);
assert.equal(prim.supporting.benchmark.nifty500.last, 23664.05);
assert.equal(prim.supporting.benchmark.indiaVix.band, 'Low');

// Task 04: Zero exposure cap must survive all fallbacks without coalescing to non-zero
R.setPrimaryFromPicks({
  session_date: '2026-12-29',
  market_regime: { label: 'Mixed', adaptive_state: 'High-volatility instability', pct_abv20: 55.0, pct_abv50: 60.0, exposure_cap_pct: 0 },
});
assert.equal(R.getPrimary({ latest: '2026-12-29', active: [] }).exposureCapPct, 0, '0% cap must never fall back to non-zero');

console.log('T1 unified regime engine tests passed (all 7 adaptive states + parity + zero-cap verified).');
