const assert = require('node:assert/strict');
const fs = require('node:fs');
require('./market_pulse.js');
const build = globalThis.T1MarketPulse?.build;
assert.equal(typeof build, 'function', 'Market Pulse adapter did not register');

const dailyPicks = {
  session_date: '2026-12-22',
  generated_at_utc: '2026-12-22T12:00:00Z',
  market_regime: { label: 'Strong', guidance: 'Selective-to-Full' },
};
const breadth = {
  schema: 't1-india-breadth-v1',
  latest: '2026-12-22',
  history: [
    { date: '2026-12-21', up4: 100, down4: 20, breadthRegime: 70 },
    { date: '2026-12-22', up4: 112, down4: 17, breadthRegime: 74 },
  ],
};
const health = {
  schema: 't1-market-health-v1',
  latest: '2026-12-22',
  healthScore: 78,
  exposurePosture: 'Risk-on',
  exposureBias: 'Higher',
  confidenceReason: 'Benchmark trend, distribution days and VIX are unavailable.',
};
const p = build({ dailyPicks, breadth, health });
assert.equal(p.sessionDate, '2026-12-22');
assert.equal(p.closeTime, null, 'Close time must not be fabricated');
assert.equal(p.status, 'Risk-on');
assert.equal(p.statusSource, 'Market Health');
assert.equal(p.healthScore, 78);
assert.equal(p.u4, 112);
assert.equal(p.u4Change, 12);
assert.equal(p.d4, 17);
assert.equal(p.d4Change, -3);
assert.equal(p.mr20, null);
assert.equal(p.w20, null);
assert.deepEqual(p.forward, { next: null, plus2: null, plus3: null, allThree: null, sampleSize: null });
assert.equal(p.sources.length, 3);
assert.equal(p.sources[0].provider, 'NSE bhavcopy mirror (EkDost)');
assert(p.sources[1].provider.includes('same EOD universe'));
assert(p.sources.every(x => x.asOf === '2026-12-22'));

const mismatchedHealth = build({ dailyPicks, breadth, health: { ...health, latest: '2026-12-19' } });
assert.equal(mismatchedHealth.status, 'Strong', 'Mismatched Market Health must not be joined');
assert.equal(mismatchedHealth.healthScore, null);
assert.equal(mismatchedHealth.sources.some(x => x.name === 'T1 Market Health'), false);

const mismatchedBreadth = build({ dailyPicks, breadth: { ...breadth, latest: '2026-12-19' }, health });
assert.equal(mismatchedBreadth.u4, null, 'Mismatched breadth must not be joined');
assert.equal(mismatchedBreadth.d4, null);

const absent = build({ dailyPicks });
assert.equal(absent.u4, null);
assert.equal(absent.d4, null);
assert.equal(absent.status, 'Strong');
assert.equal(absent.closeTime, null);
const ui = fs.readFileSync(require('node:path').join(__dirname, 'today_desk.js'), 'utf8');
for (const label of ['Market Pulse · Evidence-led','Exchange close time','MR20 range','U4 · +4% movers','D4 · −4% movers','W20','Think three sessions ahead','Sources:']) {
  assert(ui.includes(label), `Market Pulse UI missing ${label}`);
}
console.log('Market Pulse same-session, delta, missing-data and UI-content tests passed.');
