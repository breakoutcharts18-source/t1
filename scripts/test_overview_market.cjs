'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { history, participation } = require('./overview_market.js');
const { sparkSVG } = require('./upgrade_core.js');

const archive = {
  schema: 't1-benchmark-v1', symbol: 'NIFTY 500', latest: '2025-01-06',
  bars: [['2025-01-03', 23780.05], ['2025-01-06', 23641.15]],
};

test('The benchmark uses its own date and accepts only a coherent index history', () => {
  assert.deepEqual(history(archive), archive.bars);
  for (const invalid of [
    null, {}, { ...archive, symbol: 'NIFTY 50' }, { ...archive, latest: '2025-01-07' },
    { ...archive, bars: [archive.bars[1]] }, { ...archive, bars: [null, archive.bars[1]] },
    ...[['2025-01-09', 100], ['2025-01-06', 100], ['2024-02-30', 100], ['2025-01-03', NaN],
      ['2025-01-03', -1]].map(bar => ({ ...archive, bars: [bar, archive.bars[1]] })),
  ]) assert.deepEqual(history(invalid), []);
});

test('Each breadth figure excludes stale and missing inputs from its own denominator', () => {
  const latest = '2025-01-07';
  const stock = { date: latest, close: 100, change: 1, s20: 90, s50: 90 };
  const snap = { latest, active: [
    stock, { ...stock, change: -1, s20: 110, s50: null },
    { ...stock, change: 0, s20: null, s50: 80 }, { ...stock, change: null, s20: NaN, s50: 100 },
    { ...stock, date: '2025-01-06' }, { ...stock, close: 0 }, null,
  ] };
  assert.deepEqual(participation(snap), {
    up: 1, down: 1, flat: 1, total: 3,
    above: [
      { days: 20, pct: 50, count: 2 },
      { days: 50, pct: 200 / 3, count: 3 },
      { days: 200, pct: null, count: 0 },
    ],
  });
  assert.equal(participation({ ...snap, isDemo: true }).total, 0);
  assert.equal(participation({}).total, 0);
});

test('Compact close prices draw the same sparkline as OHLCV bars', () => {
  const closes = [100, 103, 105, 103, 99];
  const chart = sparkSVG(closes);
  assert.match(chart, /bc-neg/);
  assert.equal(chart, sparkSVG(closes.map(n => ['date', 99, 100, 98, n, 1000])));
  assert.equal(sparkSVG([]), '');
});
