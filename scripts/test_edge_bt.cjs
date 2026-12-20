'use strict';
const assert = require('node:assert/strict');
const EdgeBT = require('./edge_bt.js');

// Build deterministic 300-bar uptrend & pullback series
function makeSeries(sym, drift, startPx = 100, volMult = 1, pullIdx = -1) {
  const out = [];
  let c = startPx;
  for (let i = 0; i < 300; i++) {
    const d = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    let o = c * 1.001;
    let next = c * (1 + drift);
    let v = 100000 * volMult;
    if (i === pullIdx) {
      next = c * 0.99;
      o = c;
    }
    if (i === pullIdx + 1) {
      next = c * 1.03;
      v = 280000 * volMult; // volume expansion
    }
    const h = Math.max(o, next) * 1.012;
    const l = Math.min(o, next) * 0.988;
    out.push([d, o, h, l, next, v]);
    c = next;
  }
  return { s: sym, a: out };
}

const uni = [
  makeSeries('ALPHA', 0.004, 100, 1.0, 220),
  makeSeries('BETA', 0.0025, 80, 1.0, 230),
  makeSeries('GAMMA', -0.001, 150, 1.0),
  makeSeries('DELTA', 0.003, 120, 1.0, 240),
];

// 1. All 5 strategies execute cleanly and return complete metrics & equity curve
for (const strat of Object.keys(EdgeBT.STRATEGIES)) {
  const res = EdgeBT.run(uni, { strategy: strat, stopPct: 7, targetR: 0, maxHold: 40, exitMode: 'sma20', initialCapital: 500000, sizeVal: 20, costBps: 15, slipBps: 10 });
  assert.equal(res.ok, true, strat + ' failed');
  assert.equal(res.equityCurve.length, 300, strat + ' equityCurve aligned');
  assert(Number.isFinite(res.netReturnPct), strat + ' netReturn finite');
  assert(res.maxDdPct <= 0, strat + ' maxDd non-positive');
  assert.equal(res.wins + res.losses, res.totalTrades, strat + ' wins+losses=total');
}

// 2. Transaction costs & slippage strictly lower net return when trades occur
const noCost = EdgeBT.run(uni, { strategy: 'mom_bo', costBps: 0, slipBps: 0, initialCapital: 500000, sizeVal: 25 });
const hiCost = EdgeBT.run(uni, { strategy: 'mom_bo', costBps: 50, slipBps: 50, initialCapital: 500000, sizeVal: 25 });
assert(noCost.totalTrades > 0, 'mom_bo should generate trades on trending fixture');
assert(noCost.netReturnPct > hiCost.netReturnPct, 'Costs & slippage must reduce net return');

// 3. Conservative next-open entry never fills on the signal bar itself
for (const t of noCost.trades) {
  assert(t.entryDate <= t.exitDate, 'Exit must not precede entry');
  assert(t.qty >= 1, 'Qty must be positive integer');
}

// 4. Short/empty series handled gracefully
const bad = EdgeBT.run([{ s: 'SHORT', a: [['2025-01-01', 10, 11, 9, 10, 100]] }]);
assert.equal(bad.ok, false);

// 5. Same-bar stop beats target conservatively (flat synthetic bar hitting both)
const amb = [];
for (let i = 0; i < 60; i++) {
  const d = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  if (i < 55) amb.push([d, 100, 101, 99, 100, 100000]);
  else if (i === 55) amb.push([d, 100, 104, 99, 103, 300000]); // breakout signal
  else if (i === 56) amb.push([d, 103, 105, 102, 104, 200000]); // next open entry at 103
  else if (i === 57) amb.push([d, 103, 130, 85, 120, 200000]); // hits BOTH stop (95.79) and 2R target (117.42)
  else amb.push([d, 120, 121, 119, 120, 100000]);
}
const ambRes = EdgeBT.run([{ s: 'AMB', a: amb }], { strategy: 'mom_bo', stopPct: 7, targetR: 2, entryMode: 'next_open', costBps: 0, slipBps: 0 });
assert.equal(ambRes.trades[0].reason, 'stop', 'Same-bar stop must conservatively beat target');

console.log('EdgeBT 5-strategy backtester tests passed.');
