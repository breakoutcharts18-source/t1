'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, 'flows_desk.js'), 'utf8');

// Extract pure helper functions from flows_desk.js without needing a DOM
const pickFn = name => {
  const m = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n  \\}`));
  assert.ok(m, `Missing helper function ${name}`);
  return m[0];
};
const BC = { finite: v => typeof v === 'number' && Number.isFinite(v) };
const helpers = new Function('BC', [
  pickFn('sameDayKey'),
  pickFn('getSameDayInOutKeys'),
  pickFn('classifyDealClient'),
  pickFn('matchesWhoFilter'),
  pickFn('pctOfCompany'),
  'return { sameDayKey, getSameDayInOutKeys, classifyDealClient, matchesWhoFilter, pctOfCompany };',
].join('\n'))(BC);

// 1. Same-day in-and-out detection
const sampleRows = [
  { date: '2026-12-24', symbol: 'ASTEC', investor: 'HRTI PRIVATE LIMITED', side: 'buy' },
  { date: '2026-12-24', symbol: 'astec', investor: 'hrti private limited', side: 'sell' },
  { date: '2026-12-24', symbol: 'DIVISLAB', investor: 'VALIANT CAPITAL MASTER FUND L P', side: 'buy' },
  { date: '2026-12-23', symbol: 'DIVISLAB', investor: 'VALIANT CAPITAL MASTER FUND L P', side: 'sell' },
];
const keys = helpers.getSameDayInOutKeys(sampleRows.map(r => ({ ...r, symbol: r.symbol.toUpperCase() })));
assert.equal(keys.size, 1);
assert.ok(keys.has('2026-12-24|ASTEC|HRTI PRIVATE LIMITED'));
assert.ok(!keys.has('2026-12-24|DIVISLAB|VALIANT CAPITAL MASTER FUND L P'));

// 2. Client heuristic classification
assert.equal(helpers.classifyDealClient('HRTI PRIVATE LIMITED', ''), 'prop');
assert.equal(helpers.classifyDealClient('AXIS SECURITIES LIMITED', ''), 'prop');
assert.equal(helpers.classifyDealClient('VALIANT CAPITAL MASTER FUND L P', ''), 'fii');
assert.equal(helpers.classifyDealClient('GOLDMAN SACHS INVESTMENTS (MAURITIUS)', ''), 'fii');
assert.equal(helpers.classifyDealClient('QUANT MUTUAL FUND', ''), 'mf_dii');
assert.equal(helpers.classifyDealClient('STATE BANK OF INDIA', ''), 'mf_dii');
assert.equal(helpers.classifyDealClient('ACME PROMOTER FAMILY TRUST', ''), 'promoter');
assert.equal(helpers.classifyDealClient('RAMESH SHARMA', ''), 'other');

assert.equal(helpers.matchesWhoFilter('fii', 'inst'), true);
assert.equal(helpers.matchesWhoFilter('mf_dii', 'inst'), true);
assert.equal(helpers.matchesWhoFilter('prop', 'inst'), false);
assert.equal(helpers.matchesWhoFilter('other', 'all'), true);

// 3. % of company calculation
assert.ok(Math.abs(helpers.pctOfCompany(525, 10542) - 4.9800796) < 0.01);
assert.equal(helpers.pctOfCompany(525, 0), null);
assert.equal(helpers.pctOfCompany(525, NaN), null);

// 4. Required UI controls and sortable columns
for (const marker of [
  'bcDealWho',
  'bcDealType',
  'bcDealStarred',
  'bcDealHideSameDay',
  'bcDealResetFilters',
  '★ Starred only',
  'Hide same-day in-and-out',
  'data-dsort="date"',
  'data-dsort="side"',
  'data-dsort="exchange"',
  'data-dsort="dealType"',
  'data-dsort="pctCo"',
  'data-dsort="quantity"',
  'data-dsort="valueCr"',
  'data-asort="netPctCo"',
]) {
  assert.ok(src.includes(marker), `Missing UI marker: ${marker}`);
}

console.log('Flows Bulk Deals tests passed.');
