import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyPanel, renderCharts } from './paper/charts.mjs';

test('screen_chart.py renders real 50-bar daily PNG (regression for Pillow rounded_rectangle crash)', () => {
  const rows = Array.from({ length: 65 }, (_, i) => {
    const d = new Date(Date.parse('2026-10-01') + i * 86400000).toISOString().slice(0, 10);
    const o = 100 + i * 0.6;
    return [d, o, o + 2.4, o - 1.5, o + 1.1, 120000 + i * 1000];
  });
  const panel = dailyPanel({
    symbol: 'RELIANCE',
    lab: 'Swing',
    side: 'BUY',
    day: rows.at(-1)[0],
    price: rows.at(-1)[4],
    stop: rows.at(-1)[4] - 5,
  }, rows);
  assert.ok(panel);
  assert.equal(panel.bars.length, 50);
  const pngs = renderCharts([panel]);
  assert.equal(pngs.length, 1);
  assert.equal(pngs[0].toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.ok(pngs[0].length > 10_000, `Expected full PNG, got ${pngs[0].length}B`);
});

test('screen_chart.py renders real 1-bar intraday PNG without geometry errors', () => {
  const pngs = renderCharts([{
    mode: 'bull',
    name: 'R1 breakout',
    symbol: 'TCS',
    date: '2027-01-04',
    width: 5,
    t: 560,
    c: 2520,
    level: 2510,
    cam: 2515,
    bars: [{ t: 560, o: 2508, h: 2524, l: 2506, c: 2520 }],
  }]);
  assert.equal(pngs.length, 1);
  assert.equal(pngs[0].toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.ok(pngs[0].length > 10_000);
});
