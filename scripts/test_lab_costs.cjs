#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const LC = require('./lab_costs.js');

const cm1 = LC.createCostModel({ multiplier: 1.0 });
const cm2 = LC.createCostModel({ multiplier: 2.0 });

// Round-trip bps across small, mid, large turnovers
const bSmall = cm1.roundTripBps(100000, 1e7);
const bMid = cm1.roundTripBps(100000, 1e8);
const bLarge = cm1.roundTripBps(100000, 5e8);
assert.ok(bSmall > bMid && bMid > bLarge, `Slippage tier must decrease with liquidity: ${bSmall}, ${bMid}, ${bLarge}`);
assert.ok(bLarge > 30 && bLarge < 40, `Large-cap 1x round-trip should be ~34 bps, got ${bLarge}`);

const bLarge2 = cm2.roundTripBps(100000, 5e8);
assert.ok(Math.abs((bLarge2 - bLarge) - 10) < 0.05, `2x cost should double variable slippage (5 bps/side -> +10 bps RT): ${bLarge} vs ${bLarge2}`);

// Stop + target collision always takes stop conservatively
const col = LC.conservativeStopTargetFill(100, 120, 90, 95, 115);
assert.equal(col.reason, 'stop');
assert.equal(col.collision, true);
assert.equal(col.px, 95);

// Tradable bar checks
assert.equal(LC.isTradableBar(100, 105, 98, 102, 50000), true);
assert.equal(LC.isTradableBar(100, 100, 100, 100, 0), false);
assert.equal(LC.isTradableBar(0, 100, 95, 98, 50000), false);

// Exact paise round-trip summary
const rt = LC.roundTripSummary(100, 110, 100, 5e8, 95);
assert.equal(LC.roundPaise(rt.sellGross - rt.buyGross), 1000);
assert.equal(rt.netPnl, LC.roundPaise(1000 - rt.totalFees));
assert.ok(rt.totalFees > 40 && rt.totalFees < 60, `Expected Rs 10k round-trip incl. Rs 15.93 DP ~Rs 50, got ${rt.totalFees}`);
assert.ok(rt.netRetPct > 9 && rt.netRetPct < 10);
assert.ok(rt.netR > 1.8 && rt.netR < 2.0);

console.log('lab_costs.js unit tests passed.');
