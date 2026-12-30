#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WL = require('./watchlist_view.js');

// 1. Ticker normalization & list parsing
assert.equal(WL.normalizeTicker('tcs.ns'), 'TCS');
assert.equal(WL.normalizeTicker('  HAL.BO '), 'HAL');
assert.equal(WL.normalizeTicker('M&M'), 'M&M');
assert.equal(WL.normalizeTicker('   '), '');
assert.deepEqual(WL.parseTickerList('TCS, infy.ns\nHDFCBANK; TCS | RELIANCE.BO'), ['TCS', 'INFY', 'HDFCBANK', 'RELIANCE']);

// 2. Wrap-around step navigation
assert.equal(WL.stepSymbol(['A', 'B', 'C'], 'A', 1), 'B');
assert.equal(WL.stepSymbol(['A', 'B', 'C'], 'C', 1), 'A');
assert.equal(WL.stepSymbol(['A', 'B', 'C'], 'A', -1), 'C');
assert.equal(WL.stepSymbol(['A', 'B', 'C'], 'MISSING', 1), 'A');
assert.equal(WL.stepSymbol([], 'A', 1), '');

// 3. Filtering & sorting
const sample = [
  { symbol: 'AAA', name: 'Alpha', sector: 'IT', rs: 82, vs50Pct: 4.2, near52w: -3.5, rfScore: 0, evCount: 1, note: 'tight base', close: 100, pe: 22 },
  { symbol: 'BBB', name: 'Beta', sector: 'Pharma', rs: 94, vs50Pct: -2.1, near52w: -18.0, rfScore: 45, evCount: 0, note: '', close: 200, pe: 35 },
  { symbol: 'CCC', name: 'Gamma', sector: 'Auto', rs: 65, vs50Pct: 8.5, near52w: -1.2, rfScore: 0, evCount: 0, note: '', close: 300, pe: null },
];
assert.deepEqual(WL.filterAndSortRows(sample, { search: '', filter: 'all', sortKey: 'rs', sortDir: -1 }).map(r => r.symbol), ['BBB', 'AAA', 'CCC']);
assert.deepEqual(WL.filterAndSortRows(sample, { search: '', filter: 'abv50', sortKey: 'symbol', sortDir: 1 }).map(r => r.symbol), ['AAA', 'CCC']);
assert.deepEqual(WL.filterAndSortRows(sample, { search: '', filter: 'near52w', sortKey: 'near52w', sortDir: -1 }).map(r => r.symbol), ['CCC', 'AAA']);
assert.deepEqual(WL.filterAndSortRows(sample, { search: '', filter: 'flagged', sortKey: 'symbol', sortDir: 1 }).map(r => r.symbol), ['AAA', 'BBB']);
assert.deepEqual(WL.filterAndSortRows(sample, { search: 'tight', filter: 'noted', sortKey: 'symbol', sortDir: 1 }).map(r => r.symbol), ['AAA']);
assert.deepEqual(WL.filterAndSortRows(sample, { search: '', filter: 'all', sortKey: 'pe', sortDir: 1 }).map(r => r.symbol), ['AAA', 'BBB', 'CCC']);

// 4. Mini SVG chart (valid bars & honest empty state)
const bars = Array.from({ length: 60 }, (_, i) => [`2026-10-${String((i % 28) + 1).padStart(2, '0')}`, 100 + i, 102 + i, 99 + i, 101 + i, 50000]);
const svg = WL.miniChartSVG(bars);
assert.ok(svg.includes('<svg') && svg.includes('wl-mini-svg') && !svg.includes('NaN'));
assert.ok(WL.miniChartSVG([]).includes('No EOD price history loaded'));

// 5. Shell & build wiring
const root = path.resolve(__dirname, '..');
const shell = fs.readFileSync(path.join(root, 'scripts/upgrade_shell.js'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build_app.mjs'), 'utf8');
assert.ok(shell.includes("'watchlist'") && shell.includes('data-hub="watchlist"') && shell.includes('watchlist: \'core\''));
assert.ok(shell.includes('data-mhub="watchlist"') && shell.includes("open('watchlist')") && shell.includes('bcWatchBadge'));
assert.ok(build.includes("'scripts/watchlist_view.js'"));

// 6. Task 06 CSV formula neutralization + Task 07 201/501 walkthrough list completeness
const BC = require('./upgrade_core.js');
const csvOut = BC.toCSV(['Sym', 'Note', 'Num', 'Neg'], [['=CMD|x', '@sum(A1)', 42, -12.5]]);
assert.ok(csvOut.includes("'=CMD|x"), 'formula starting with = must be neutralized');
assert.ok(csvOut.includes("'@sum(A1)"), 'formula starting with @ must be neutralized');
assert.ok(csvOut.includes(',42,-12.5'), 'numeric values including negative numbers must stay uncorrupted');

const list501 = Array.from({ length: 501 }, (_, i) => 'S' + String(i + 1).padStart(3, '0'));
BC.ctx.set({ symbol: 'S200', list: list501, label: 'Long Radar', originRoute: 'radar', originTitle: 'Radar' });
assert.equal(BC.ctx.get().list.length, 501, 'ctx must preserve all 501 symbols without slicing at 500');
assert.equal(BC.ctx.step(1, false), 'S201', 'must step cleanly across old 200 boundary');
BC.ctx.set({ symbol: 'S500', list: list501 });
assert.equal(BC.ctx.step(1, false), 'S501', 'must step cleanly across old 500 boundary');
const radarSrc = fs.readFileSync(path.join(root, 'scripts/smart_radar.js'), 'utf8');
assert.ok(!radarSrc.includes('filtered.slice(0, 200)'), 'Radar handoff must not truncate at 200 rows');
assert.ok(!radarSrc.includes('extraFiltered.slice(0, 200)'), 'Extra listings handoff must not truncate at 200 rows');

console.log('test_watchlist.cjs: OK');
