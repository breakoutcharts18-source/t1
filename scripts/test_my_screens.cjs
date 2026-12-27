'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const screens = require('./my_screens_defs.js');
const { candles, indicator, evaluate, describe } = require('./my_screens_engine.js');
const history = require('./my_screens_history.js');

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 0.001, actual + ' vs ' + expected);
const day = i => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const bars = values => values.map((c, i) => [day(i), c, c + 2, c - 2, c, 300000]);
const rule = (id, daily, extra = {}) => {
  const [s, n] = id.split('.').map(Number);
  return evaluate(screens[s - 1].children[n - 1], { daily, ...extra });
};
const avg = bars([10, 11, 12, 13, 14]);
for (const fn of ['sma', 'ema']) for (const i of [2, 3, 4]) near(indicator(avg, i, fn, 3, 'close'), 9 + i);
near(indicator(bars([1, 2, 3, 4]), 3, 'wma', 4, 'close'), 3);
const rsi = bars([100, 102, 101, 103, 102, 104, 103, 105, 104, 106, 105, 107, 106, 108, 107, 110]);
near(indicator(rsi, 14, 'rsi', 14, 'close'), 66.667);
near(indicator(rsi, 15, 'rsi', 14, 'close'), 71.111);
const flat = bars(Array(15).fill(100));
flat.push([day(15), 100, 118, 100, 110, 300000]);
near(indicator(flat, 14, 'atr', 14, 'close'), 4);
near(indicator(flat, 15, 'atr', 14, 'close'), 5);
const trend = Array.from({ length: 16 }, (_, i) => [day(i), 100 + i, 101 + i, 99 + i, 100 + i, 1]);
near(indicator(trend, 15, 'adx', 8, 'close'), 100);
assert.ok(Number.isNaN(indicator(trend, 14, 'adx', 8, 'close')));

assert.deepEqual(screens.map(s => s.children.length), [5, 10, 10, 10, 8, 9, 11, 6, 6]);
for (const [i, screen] of screens.entries()) {
  assert.equal(screen.id, 'S' + (i + 1));
  assert.match(screen.url, /^https:\/\/chartink\.com\/screener\//);
  for (const [j, r] of screen.children.entries()) {
    assert.equal(r.id, screen.id + '.' + (j + 1));
    assert.ok(!describe(r).includes('undefined'));
  }
  assert.equal(evaluate(screen, { daily: [] }).status, 'insufficient');
}
assert.throws(() => evaluate({ test: 'xor', children: [] }, { daily: [] }), /Unknown comparison/);
assert.throws(() => indicator(avg, 2, 'maxx', 3, 'close'), /Unknown function/);
const retest = bars(Array(200).fill(900));
retest[182][2] = 1500;
retest.at(-1)[2] = 1000;
assert.equal(rule('2.5', retest).status, 'pass');
assert.equal(rule('2.5', retest).right.value, 850);
assert.equal(rule('2.10', retest).status, 'insufficient');
retest[102][5] = 900000;
retest[110][5] = 900000;
retest[100][4] = 800;
assert.equal(rule('2.8', retest).left.value, 1);
assert.equal(rule('2.9', retest).left.value, 1);
assert.equal(rule('2.8', retest).left.from, day(21));
const cap = { metrics: { cap: 500, roce: 20 } };
assert.equal(rule('2.7', avg, cap).status, 'fail');
assert.equal(rule('7.9', avg, cap).status, 'pass');
assert.equal(rule('9.1', avg, cap).status, 'pass');
assert.equal(rule('3.9', avg, cap).status, 'pass');
assert.equal(rule('4.9', avg, cap).status, 'fail');
assert.equal(rule('9.1', avg, { metrics: { cap: null } }).status, 'insufficient');
assert.equal(rule('6.5', retest).right.to, day(195));

const week = candles([avg[0], avg[1], avg[4], [day(7), 20, 21, 18, 20, 2]], 'W');
assert.deepEqual(week[0], [day(4), 10, 16, 8, 14, 900000]);
assert.equal(week.length, 2);
const quarterly = candles([0, 59, 90, 91, 182, 366].map(i => [day(i), 10, 12, 8, 11, 1]), 'Q');
assert.deepEqual(quarterly.map(r => r[5]), [3, 1, 1, 1]);
const years = ['2018', '2019', '2021', '2022', '2023', '2024'].map(y => [y + '-05-02', 2, 6, 1, 5, 1]);
assert.equal(rule('4.10', years).right.to, '2019-05-02');
assert.equal(rule('3.10', years.filter(r => !r[0].startsWith('2019'))).status, 'insufficient');
assert.equal(rule('1.4', years).status, 'insufficient');
assert.equal(rule('1.4', years, { custom: { 'Camarilla H3': { '2023-05-02': 5 } } }).status, 'pass');
const two = bars([100, 100]);
for (const [previous, latest, expected] of [[100, 101, 'pass'], [100, 99, 'pass'], [99, 100, 'pass'], [101, 101, 'fail']]) {
  two[0][1] = previous;
  two[1][1] = latest;
  assert.equal(rule('7.5', two).status, expected);
}
const sessions = Array.from({ length: 100 }, (_, i) => day(i));
const ipo = bars(Array(100).fill(100)).slice(-30);
const fresh = { sessions, listingDate: ipo[0][0], metrics: { cap: 101 } };
assert.equal(evaluate(screens[7], { ...fresh, daily: ipo }).status, 'pass');
assert.equal(rule('8.3', ipo, { ...fresh, renamed: true }).status, 'insufficient');
assert.equal(rule('8.3', ipo, { ...fresh, listingDate: day(0) }).status, 'insufficient');
assert.equal(rule('8.3', ipo.filter((_, i) => i !== 5), fresh).status, 'insufficient');
assert.equal(rule('8.3', retest).status, 'fail');
assert.equal(rule('8.3', ipo).status, 'insufficient');
const report = history.startReport();
history.tally(report, { ...fresh, daily: ipo }, 'NEW', { nifty500: null, futures: new Set() });
assert.equal(report[0].total, 0);
assert.equal(report[2].total, 0);
assert.equal(report[7].rows[0].symbol, 'NEW');
assert.deepEqual(report[7].funnel, [1, 1, 1, 1, 1, 1]);

const blocks = Array.from({ length: 32 }, () => Object.create(null));
const source = { series: 'EQ', date: new Date(day(0)), symbol: 'OLD', open: 100, high: 110, low: 90,
  close: 100, adj_close: 50, adj_factor_cumulative: 0.5, volume: 123 };
history.addPrice(blocks, source, { OLD: [[day(1), 'NEW']] }, 2024);
history.addPrice(blocks, { ...source, series: 'BE' }, {}, 2024);
const stored = blocks[history.bucket('NEW')].NEW;
assert.deepEqual(stored, [[day(0), 50, 55, 45, 50, 123, 100]]);
const overlap = [[day(0), 25, 27.5, 22.5, 25, 123, 100], [day(1), 27, 29, 26, 28, 140]];
const joined = history.joinHistory(overlap, stored, [['2023-12-29', 40, 42, 38, 41, 456]]);
assert.equal(joined.joined, true);
assert.equal(joined.olderMonths[0][4], 20.5);
assert.equal(joined.olderMonths[0][5], 456);
assert.equal(joined.daily.length, 2);
assert.equal(history.joinHistory(overlap, [[...stored[0].slice(0, 6), 101]], []).joined, false);
const tree = Array.from({ length: 10 }, (_, i) => ({ path: 'prices_adjusted/nse_' + (2017 + i) + '.parquet', size: 123, lfs: { oid: 'a'.repeat(64) } }));
const plan = saved => history.planFiles(tree, 2017, '2026-12-24', saved, 'aliases');
const files = plan({});
assert.equal(files.filter(f => f.monthly).length, 3);
const saved = Object.fromEntries(files.map(f => [f.year, f.key]));
tree[2].lfs.oid = 'b'.repeat(64);
assert.deepEqual(plan(saved).filter(f => f.needed).map(f => f.year), [2019]);
assert.throws(() => history.unpack({}, day(0), 'version'), /out of sync/);
const shell = fs.readFileSync(path.join(__dirname, 'upgrade_shell.js'), 'utf8');
assert.ok(shell.includes('data-mhub="myscreens"') && !shell.includes('data-hub="myscreens"'));
new (require('node:vm').Script)(fs.readFileSync(path.join(__dirname, 'my_screens_view.js'), 'utf8'));
console.log('My Screens passed formula vectors, 75 clauses, grouping, IPO guards, dates, universe, history and route checks.');

if (process.argv[2]) {
  const eod = path.join(process.argv[2], 'eod');
  const radar = JSON.parse(fs.readFileSync(path.join(eod, 'radar.json')));
  const p = history.unpack(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(eod, 'my-screens.json.gz')))), radar.latest, radar.version);
  const universe = history.listsFor(p);
  assert.ok(Object.keys(p.series).length >= 1000);
  for (const stock of radar.metrics) {
    if (stock.excluded) assert.ok(!p.series[stock.symbol]);
    if (p.series[stock.symbol]) assert.equal(p.series[stock.symbol].at(-1)[4], stock.close);
  }
  for (const [name, set] of Object.entries(universe)) if (!set) console.warn('::warning::No current membership for ' + name);
  console.log('Verified screen price dates, common closes and exclusions for ' + radar.latest);
}
