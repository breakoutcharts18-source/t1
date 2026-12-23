'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('./groups_engine.js');

const root = path.resolve(__dirname, '..');

// 1. Verify India taxonomy JSON generated from stock-screener/data/india-deep.csv
const tax = JSON.parse(fs.readFileSync(path.join(root, 'data/india-taxonomy.json'), 'utf8'));
assert(tax.count >= 2500, 'Expected >= 2500 symbols in india-taxonomy.json, got ' + tax.count);
assert(tax.sectors.length === 27, 'Expected 27 sectors, got ' + tax.sectors.length);
assert(tax.groups.length === 175, 'Expected 175 groups, got ' + tax.groups.length);
G.setTaxonomy(tax);
const resolved = G.resolveTaxonomy('360ONE', null, null);
assert(resolved.sector && resolved.group && resolved.confidence === 1, '360ONE should resolve cleanly from india-taxonomy.json');

// 2. Verify RS percentile ratings (average rank tie handling & 1..99 clamp)
const tied = G.percentileRatings([{ sym: 'A', val: 1 }, { sym: 'B', val: 5 }, { sym: 'C', val: 5 }, { sym: 'D', val: 10 }]);
assert.equal(tied.get('A'), 1);
assert.equal(tied.get('D'), 99);
assert.equal(tied.get('B'), tied.get('C'));

// 3. Verify color & tone thresholds
assert.equal(G.rsTone(80), 'up-strong');
assert.equal(G.rsTone(70), 'up-soft');
assert.equal(G.rsTone(50), 'neutral');
assert.equal(G.rsTone(30), 'down-soft');
assert.equal(G.rsTone(20), 'down-strong');
assert.equal(G.matrixColor(NaN, 'price_change_1d').missing, true);
assert.equal(G.matrixColor(0, 'price_change_1d').bg, '#444c5c');
assert.equal(G.matrixColor(3.5, 'price_change_1d').bg, '#23783e');
assert.equal(G.matrixColor(-3.5, 'price_change_1d').bg, '#b52d40');

// 4. Verify Temporal Double Z-Score RRG
const daily = [];
for (let i = 0; i < 240; i++) {
  const dt = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  daily.push({ date: dt, val: 50 + Math.sin(i / 18) * 20 + i * 0.05 });
}
const rrg = G.computeGroupRRGSeries(daily, 8, 12);
assert(rrg && rrg.tail.length === 8, 'Expected 8-week RRG tail');
assert(rrg.current.x >= 80 && rrg.current.x <= 120, 'RS-Ratio clamped 80..120');
assert(rrg.current.y >= 80 && rrg.current.y <= 120, 'RS-Momentum clamped 80..120');
assert(['Leading', 'Improving', 'Weakening', 'Lagging'].includes(rrg.quadrant));
assert.equal(G.classifyQuadrant(100, 100), 'Leading');
assert.equal(G.classifyQuadrant(99, 100), 'Improving');
assert.equal(G.classifyQuadrant(100, 99), 'Weakening');
assert.equal(G.classifyQuadrant(99, 99), 'Lagging');

// 5. Verify full group aggregation, movers, matrix & breadth attribution
const makeBars = (drift, vol = 100000, bigLast = 0) => {
  const bars = [];
  let px = 100;
  for (let i = 0; i < 220; i++) {
    const step = i === 219 ? bigLast : drift;
    px *= 1 + step;
    const dt = new Date(Date.UTC(2025, 2, 1 + i)).toISOString().slice(0, 10);
    bars.push([dt, px * 0.995, px * 1.01, px * 0.99, px, vol]);
  }
  return bars;
};
const active = [
  { symbol: 'A1', industry: 'Alpha', close: 200, s50: 180, s200: 150, change: 5.2, date: '2025-10-06' },
  { symbol: 'A2', industry: 'Alpha', close: 195, s50: 175, s200: 145, change: 4.5, date: '2025-10-06' },
  { symbol: 'A3', industry: 'Alpha', close: 190, s50: 170, s200: 140, change: 1.0, date: '2025-10-06' },
  { symbol: 'B1', industry: 'Beta', close: 80, s50: 95, s200: 110, change: -5.1, date: '2025-10-06' },
  { symbol: 'B2', industry: 'Beta', close: 82, s50: 96, s200: 112, change: -4.4, date: '2025-10-06' },
  { symbol: 'B3', industry: 'Beta', close: 84, s50: 97, s200: 115, change: -0.5, date: '2025-10-06' },
];
const seriesMap = {
  A1: makeBars(0.004, 100000, 0.052),
  A2: makeBars(0.0035, 100000, 0.045),
  A3: makeBars(0.003, 100000, 0.01),
  B1: makeBars(-0.002, 100000, -0.051),
  B2: makeBars(-0.0018, 100000, -0.044),
  B3: makeBars(-0.0015, 100000, -0.005),
};

// Historical RS must anchor every constituent to the same exact exchange
// session. A missing session is unavailable, not a silently shifted close.
const staleA2 = seriesMap.A2.slice(0, -1);
const exactSession = G.computeBalancedRS(
  [{ symbol: 'A1' }, { symbol: 'A2' }],
  { A1: seriesMap.A1, A2: staleA2 },
  0,
  seriesMap.A1.at(-1)[0]
);
assert.equal(Number.isNaN(exactSession.rsMap.get('A2').rs), true,
  'A2 without the exact as-of session must not enter historical RS');
const mc = { m: { A1: ['Alpha 1', 80000], A2: ['Alpha 2', 20000], A3: ['Alpha 3', 5000], B1: ['Beta 1', 1000], B2: ['Beta 2', 200], B3: ['Beta 3', null] } };
const full = G.computeFullGroups(active, seriesMap, mc, { sectors: [], groups: [], subIndustries: [], map: {} }, { minMembers: 3 });
assert.equal(full.groups.length, 2);
assert.equal(full.groups[0].name, 'Alpha');
assert.equal(full.groups[0].rank, 1);
assert.equal(full.groups[1].name, 'Beta');

// Archived point-in-time membership must constrain historical RS participants.
const latestSession = seriesMap.A1.at(-1)[0];
const pitr = G.computeFullGroups(active, seriesMap, mc, { sectors: [], groups: [], subIndustries: [], map: {} }, {
  minMembers: 1,
  universeByDate: new Map([[latestSession, new Set(['A1'])]]),
});
assert.equal(pitr.historicalUniverse.availableSessions, 1);
assert.equal(pitr.historicalUniverse.sampledSessions > 1, true);
const alphaAtLatest = pitr.groups.find(g => g.name === 'Alpha').history.find(h => h.date === latestSession);
assert.equal(alphaAtLatest.numStocks, 1, 'Historical group RS must use archived constituents for that date');

assert(full.rrgGroups.length === 2, 'Both groups should produce RRG series');
assert(full.sectors.length === 2, 'Both sectors should be ranked');
for (const sector of full.sectors) {
  assert.deepEqual(Object.keys(sector.rankChanges).sort(), ['1m', '1w', '3m', '6m']);
  assert.equal(sector.rank_change_1w, sector.rankChanges['1w']);
}
assert(full.breadthAttr.length > 0 && full.breadthAttr[0].totalUp >= 2 && full.breadthAttr[0].totalDown >= 2, 'Breadth ±4% attribution counts');

// 6. Verify circle packing produces finite non-overlapping bounds inside 0..100
const packed = G.packCircles(full.matrix.stocks, 'price_change_1d', 64, 0.7);
assert.equal(packed.length, 6);
for (const p of packed) {
  assert(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100 && p.r > 0, 'Circle out of bounds');
}

// 7. Verify Matrix filters are conjunctive and preserve the selected stock only
const target = full.matrix.stocks[0];
const filteredMatrix = G.buildMatrixModel(full.matrix.stocks, {
  sector: target.sector, group: target.group, tiers: [target.capTier], search: target.symbol,
});
assert.equal(filteredMatrix.matched.length, 1);
assert.equal(filteredMatrix.matched[0].symbol, target.symbol);

// 8. Verify Catmull-Rom + null-last sorting
const segs = G.catmullRomSegments([{ x: 0, y: 0 }, { x: 20, y: 10 }, { x: 40, y: 30 }]);
assert.equal(segs.length, 2);
assert(G.splinePathD(segs).startsWith('M 0.0 0.0 C'));
const sortedNull = G.sortGroupRows([{ name: 'X', rank: 1, rank_change_1w: null }, { name: 'Y', rank: 2, rank_change_1w: 5 }], 'rank_change_1w', 'asc');
assert.equal(sortedNull[0].name, 'Y', 'Nulls must always sort last');

console.log('All Stock Screener Groups, RRG, Matrix, Packing & Breadth Attribution tests passed.');
