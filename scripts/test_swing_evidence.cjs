'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('./swing_evidence.js');
const trial = require('./swing_trial.js');

const close = '2026-11-20';
const filings = () => ({
  xbrlMeta: { ABC: { qe: '2026-09-30', filed: '2026-10-28', basis: 'Consolidated' } },
  xbrlQ: { ABC: [
    ['2026-09-30', 120, 26, 3, 25, 20.8], ['2026-06-30', 110, 23, 2.6, 24, 21.8],
    ['2026-03-31', 130, 27, 3], ['2025-12-31', 90, 19, 2],
    ['2025-09-30', 100, 20, 2, 19, 19], ['2025-06-30', 100, 20, 2, 20, 20],
  ] },
});
test('two dated YoY comparisons use exact quarters, regardless of input order', () => {
  const mc = filings();
  mc.xbrlQ.ABC.reverse();
  const r = E.earnings(mc, 'ABC', close);
  assert.equal(r.label, 'Accelerating');
  assert.equal(r.supported, true);
  assert.deepEqual([r.latest.sales, r.latest.pat, r.latest.eps, r.latest.margin], [20, 30, 50, 1.8]);
  assert.deepEqual([r.salesDelta, r.patDelta, r.epsDelta], [10, 15, 20]);
  mc.xbrlMeta.ABC.basis = 'Standalone';
  mc.xbrlQ.ABC.at(-1)[1] = 110;
  mc.xbrlQ.ABC.at(-1)[3] = 2.3;
  assert.equal(E.earnings(mc, 'ABC', close).label, 'Two quarters of growth');
  mc.xbrlQ.ABC.at(-2)[2] = 20;
  assert.equal(E.earnings(mc, 'ABC', close).label, 'Mixed growth');
});

test('missing quarters, nonpositive bases and duplicates stay incomplete even with fallback ratios', () => {
  for (const mutate of [
    rows => rows.pop(), rows => rows.shift(), rows => rows.push(rows[5]),
    rows => { rows[4][3] = 0; }, rows => { rows[5][2] = -3; }, rows => { rows[4][1] = null; },
  ]) {
    const mc = filings();
    mc.q = filings().xbrlQ;
    mutate(mc.xbrlQ.ABC);
    const r = E.earnings(mc, 'ABC', close);
    assert.equal(r.supported, false);
    assert.equal(r.label, 'Incomplete');
  }
  assert.equal(E.earnings({ q: filings().xbrlQ }, 'ABC', close).supported, false);
});

test('stale, future, ambiguous and impossible filing dates do not qualify', () => {
  assert.equal(E.earnings(filings(), 'ABC', '2027-03-31').supported, false);
  for (const attrs of [{ basis: '' }, { filed: '2026-11-21' }, { filed: '2026-09-01' }, { filed: '2026-09-31' }]) {
    const mc = filings();
    Object.assign(mc.xbrlMeta.ABC, attrs);
    assert.equal(E.earnings(mc, 'ABC', close).supported, false);
  }
});

test('calendar covers today through day 7 in India, deduplicates and checks freshness', () => {
  const now = Date.parse('2026-11-19T18:31:00Z');
  const feed = { checked_at_utc: new Date(now).toISOString(), events: [
    { date: '2026-11-27', symbol: 'AA', tags: ['financial_results'] },
    { date: '2026-11-20', symbol: 'BB', title: 'Board meeting for Results' },
    { date: '2026-11-19', symbol: 'CC', title: 'Results' },
    { date: '2026-11-28', symbol: 'DD', title: 'Earnings' },
    { date: '2026-11-21', symbol: 'BB', title: 'Earnings' },
    { date: '2026-11-21', symbol: 'FF', title: 'AGM' },
  ] };
  const result = E.eventWindow(feed, now);
  assert.equal(result.today, close);
  assert.equal(result.fresh, true);
  assert.deepEqual([...result.results], [['AA', '2026-11-27'], ['BB', close]]);
  for (const f of [null, { ...feed, errors: ['failed'] }, { ...feed, events: [] }])
    assert.equal(E.eventWindow(f, now).fresh, false);
  assert.equal(E.eventWindow(feed, now + 37 * 3600000).fresh, false);
  assert.equal(E.eventWindow(feed, now - 1).fresh, false);
});

test('a breakout requires a fresh cross, volume and verified prices', () => {
  const x = { pivot: 100, close: 100, rvol: 1.5, triggered: true, study: { bottom: 75 }, swing: { low: 99 } };
  assert.deepEqual(E.levels(x), { pivot: 100, low20: 75, distance: 25, confirmed: true });
  assert.equal(E.levels({ ...x, close: 98 }).distance, 25);
  assert.equal(E.levels({ ...x, close: 103 }).confirmed, true);
  assert.equal(E.levels({ ...x, close: 103 }).distance, 2800 / 103);
  assert.equal(E.levels({ ...x, study: {} }).distance, null);
  assert.equal(E.levels({ ...x, close: 75 }).distance, null);
  for (const overrides of [{ close: 99.99 }, { close: 103.01 }, { rvol: 1.49 }, { rvol: null },
    { stale: true }, { failed: true }, { excluded: true }, { extended: true }, { unverifiedBridge: true },
    { adjustmentStatus: 'unresolved' }, { triggered: false }])
    assert.equal(E.levels({ ...x, ...overrides }).confirmed, false);
});

const candidate = (symbol, fields = {}) => ({
  symbol, stage2: true, rs: 83, near52: true, passPrice: true, passLiq: true, adr: 5, pivot: 100, close: 99,
  gap: -1, estRiskPct: 12, eventsFresh: true, bo: false, rvol20: 0.6, rf: { flags: [] },
  earnings: E.earnings(filings(), 'ABC', close), isin: 'INE0000000' + symbol + '1', ...fields,
});
test('separates watch, confirmation and exclusions, keeping the control group independent of growth', () => {
  const ready = candidate('A', { rs: 99 });
  const confirmed = candidate('B', { bo: true, close: 101, gap: 1, rvol20: 1.5 });
  const mixed = candidate('C', { earnings: { supported: false, reason: 'Mixed growth' } });
  const rows = E.shortlist([ready, confirmed, mixed]);
  assert.deepEqual(rows.map(r => [r.symbol, r.stage, r.eligible]), [
    ['B', 'Confirmed', true], ['A', 'Watch', true], ['C', 'Review', true],
  ]);
  for (const changes of [{ rs: 79 }, { adr: 6.01 }, { adr: null }, { passPrice: false }, { stage2: false },
    { passLiq: false }, { failed: true }, { extended: true }, { close: 94.99 }, { close: 103.01 }])
    assert.equal(E.shortlist([candidate('A', changes)]).length, 0);
  for (const changes of [{ estRiskPct: 12.01 }, { estRiskPct: null }, { eventsFresh: false }, { rvol20: null },
    { resultsDate: close }, { severeFlag: true }, { close: 100 }, { close: 100, rvol20: 2 }]) {
    const row = E.shortlist([candidate('A', changes)])[0];
    assert.equal(row.stage, 'Review');
    assert.equal(row.eligible, false);
    assert(row.issues.length > 0);
  }
  assert(E.shortlist([ready, confirmed], 'Market paused').every(r => !r.eligible && r.stage === 'Review'));
});

function study() {
  const rows = E.shortlist([
    candidate('A', { rs: 98, earnings: { supported: false } }), candidate('B', { rs: 97 }), candidate('C'),
    candidate('D', { rs: 99, isin: '' }), candidate('E', { rs: 99, resultsDate: close }),
  ]);
  const t = trial.freeze(rows, close, Date.parse('2026-11-23T06:00:00Z'));
  const dates = [close, '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30',
    '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'];
  const benchmark = { schema: 't1-benchmark-v1', symbol: 'NIFTY 500', bars: dates.map(d => [d, 20000]) };
  const scan = new Map(rows.map(r => [r.symbol, { listing: { isin: r.isin } }]));
  const snap = { latest: dates.at(-1), metricsMap: new Map(rows.map(r => [r.symbol, {
    date: dates.at(-1), close: 99, n: dates.length,
  }])) };
  const bars = sym => dates.map((d, i) => [d, i === 2 ? 100 : 90, 120, 80,
    i === 11 ? { A: 90, B: 100, C: 110 }[sym] : 99, 10000]);
  return { t, benchmark, scan, snap, bars };
}

test('trial locks two equal lists, uses the first open after saving and tenth close, deducts costs once', async () => {
  const { t, benchmark, scan, snap, bars } = study();
  assert(trial.valid(t));
  assert.equal(t.saved, '2026-11-23');
  assert.deepEqual(t.base.map(r => r.symbol), ['A', 'B']);
  assert.deepEqual(t.growth.map(r => r.symbol), ['B', 'C']);
  assert.equal(trial.freeze([], close), null);
  assert.equal(trial.valid({ ...t, growth: [t.growth[0]] }), false);
  const requests = [];
  const result = await trial.measure(t, snap, scan, benchmark, sym => { requests.push(sym); return bars(sym); });
  assert.deepEqual(requests.sort(), ['A', 'B', 'C']);
  assert.deepEqual([result.start, result.end], ['2026-11-24', '2026-12-07']);
  assert(Math.abs(result.base + 5.4) < 1e-8);
  assert(Math.abs(result.growth - 4.6) < 1e-8);
  assert(Math.abs(result.difference - 10) < 1e-8);
});

test('no early return and both results withheld for lost coverage, remaps or unverifiable price history', async () => {
  const { t, benchmark, scan, snap, bars } = study();
  let calls = 0;
  const early = await trial.measure(t, { ...snap, latest: '2026-12-04' }, scan, benchmark, () => calls++);
  assert.match(early.message, /9 of 10/);
  assert.equal(calls, 0);
  for (const change of [
    data => { data[0][4] = 98; }, data => data.splice(5, 1), data => { data[4][0] = data[3][0]; },
    data => { data[2][1] = null; }, data => { data[9][5] = 0; }, () => { throw Error('offline'); },
  ]) {
    const result = await trial.measure(t, snap, scan, benchmark, sym => {
      const data = bars(sym);
      if (sym === 'B') change(data);
      return data;
    });
    assert.match(result.message, /B.*withheld/);
    assert.equal(result.base, undefined);
    assert.equal(result.growth, undefined);
  }
  scan.get('C').listing.isin = 'INE0000000F1';
  assert.match((await trial.measure(t, snap, scan, benchmark, bars)).message, /C.*withheld/);
  snap.metricsMap.get('B').excluded = true;
  assert.match((await trial.measure(t, snap, scan, benchmark, bars)).message, /B, C.*withheld/);
  await assert.rejects(trial.measure(t, snap, scan, { ...benchmark, symbol: 'Other' }, bars), /Nifty/);
});
