'use strict';
const assert = require('node:assert/strict');
const { build } = require('./three_bo.cjs');

// Continuous synthetic sessions with a clean, isolated rally.
const dates = [];
for (let t = Date.UTC(2023, 0, 2); dates.length < 300; t += 86400000) {
  const d = new Date(t);
  if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
}
function bars(age = 3, price = 108, volume = 400) {
  const j = dates.length - 1 - age;
  return dates.map((day, i) => i < j ? [day, 100, 101, 99, 100, 100]
    : i === j ? [day, 101, price + 1, 100, price, volume]
    : [day, price, price + 1, price - 1, price, 95]);
}
const reference = bars(1, 101);
function scan(inputs, options = {}) {
  const series = { REF: reference, ...inputs };
  return build({ series, latest: dates.at(-1), version: 'test',
    active: Object.keys(series).map(symbol => ({ symbol })), ...options });
}
function test(a) { return scan({ A: a }).rows[0]; }
for (let age = 1; age <= 6; age++) {
  const x = test(bars(age));
  assert.equal(x?.age, age === 1 || age === 6 ? undefined : age);
}
assert.equal(test(bars(3, 105)), undefined, 'exactly 5% does not qualify');
assert.equal(test(bars(3, 105.01)).pro, true);
assert.equal(test(bars(3, 108, 190)), undefined, 'exactly half volume does not qualify');
for (const n of [1, 2]) {
  const a = bars();
  a.at(-n)[5] = 201;
  assert(!test(a));
}
for (const [v, accepted] of [[100.99, false], [101, true], [110.16, true], [110.17, false]]) {
  const a = bars();
  a[a.length - 2] = [dates.at(-2), 108, 111, 99, v, 95];
  assert.equal(!!test(a), accepted);
}
assert.equal(test(bars().slice(-200)).rs, null);
assert.equal(test(bars().slice(-200)).pro, false);
assert.equal(test(bars().slice(-199)), undefined);
assert.equal(test(bars().slice(0, -1)), undefined);
const gap = bars();
gap.splice(200, 1);
assert(!test(gap));
const zero = bars();
zero[130][5] = 0;
assert(!test(zero));
const oldZero = bars();
oldZero[20][5] = 0;
assert(test(oldZero));
const wide = bars();
wide.at(-2)[2] = 120;
assert.equal(test(wide).pro, false);
const highPivot = bars();
highPivot.at(-7)[2] = 150;
assert(!test(highPivot));
const ratio = bars(3, 108, 1000);
ratio.at(-1)[5] = 348;
assert.equal(test(ratio).ratio, 1.5);
ratio.at(-1)[5] = 400;
assert(!test(ratio));
assert.equal(scan({ A: bars(), B: bars(), C: bars() }, { active: [
  { symbol: 'A', excluded: true }, { symbol: 'B', adjustmentStatus: 'unresolved' },
  { symbol: 'C', stale: true }, { symbol: 'REF' }
] }).rows.length, 0);
const many = scan(Object.fromEntries(Array.from({ length: 41 }, (_, i) => ['SYM' + i, bars()])));
assert.equal(many.rows.length, 41);
assert(!JSON.stringify(many).includes('"bars"'));
assert.equal(many.research.results.base[0].n, 0);
assert.equal(many.research.results.base[0].pending, 41);
assert.equal(many.research.results.base[0].overlap, 41);
const replay = scan({ A: bars(10) });
assert.equal(replay.research.results.base[0].n, 1);
assert.equal(replay.research.results.base[0].net, -0.4);
assert.equal(replay.research.results.base[1].n, 0);
assert.equal(replay.rows.length, 0);
const blocked = new Map(dates.slice(-10).map(d => [d, new Set(['REF'])]));
assert.equal(scan({ A: bars(10) }, { membership: blocked }).research.results.base[0].n, 0);
// Task 06: Explicit Pro boundary checks (RS 80, multiple 1.5, pause range 6%)
const r149 = bars(3, 108, 149); r149.at(-1)[5] = 70; r149.at(-2)[5] = 70;
const hit149 = test(r149);
assert.equal(hit149.pro, false, 'multiple 1.49 < 1.5 must fail Pro');
const r150 = bars(3, 108, 150); r150.at(-1)[5] = 70; r150.at(-2)[5] = 70;
const hit150 = test(r150);
assert.equal(hit150.pro, true, 'multiple 1.50 >= 1.5 with RS>=80 and range<=6 must pass Pro');
const wide601 = bars(); wide601.at(-2)[2] = 109.2; wide601.at(-2)[3] = 103.0; // >6% range
assert.equal(test(wide601)?.pro, false, 'pause range > 6% must fail Pro');
console.log('3BO selection, limits, continuity, adjustment exclusions, Pro and replay checks passed.');
module.exports = { scan, bars, dates };
