'use strict';
const assert = require('node:assert/strict');
const I = require('./intelligence_engine.js');

const makeBars = (closes, vol = 100000) => closes.map((c, i) => [
  new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
  c * 0.995, c * 1.01, c * 0.99, c, vol,
]);

// 1. Indicators
const up = Array.from({ length: 80 }, (_, i) => 100 + i * 1.5);
const dn = Array.from({ length: 80 }, (_, i) => 220 - i * 1.5);
assert(I.rsiLast(up, 14) > 90, 'Monotone uptrend RSI must be high');
assert(I.rsiLast(dn, 14) < 10, 'Monotone downtrend RSI must be low');
const macdUp = I.macdSnapshot(up);
assert(Number.isFinite(macdUp.macd) && macdUp.macd > 0, 'Uptrend MACD > 0');
assert(I.atrPctLast(makeBars(up), 14) > 0, 'ATR% positive');
assert(I.obvTrend(makeBars(up), 20) === 1, 'Uptrend OBV rising');
assert(I.obvTrend(makeBars(dn), 20) === -1, 'Downtrend OBV falling');

// 2. 6-State Market Regime
const strongSnap = {
  active: [
    { symbol: 'A', change: 1.5, rvol: 1.3 },
    { symbol: 'B', change: 0.8, rvol: 1.1 },
  ],
  breadth: { above20: 72, above50: 75, above200: 68 },
  universe: { med5: 2.1, med21: 6.4 },
  sectors: [{ name: 'Auto', quadrant: 'Leading' }, { name: 'Pharma', quadrant: 'Weakening' }],
  series: () => makeBars(up),
};
const regS = I.classifyRegime(strongSnap);
assert.equal(regS.label, 'Strong bullish trend');
assert(regS.evidenceScore >= 60);

const bearSnap = {
  ...strongSnap,
  active: [{ symbol: 'A', change: -1.5, rvol: 1.4 }, { symbol: 'B', change: -2.0, rvol: 1.2 }],
  breadth: { above20: 22, above50: 28, above200: 35 },
  universe: { med5: -3.2, med21: -9.5 },
  series: () => makeBars(dn),
};
assert.equal(I.classifyRegime(bearSnap).label, 'Strong bearish trend');

// 3. 12-Factor Scoring (strictly omits missing fundamentals instead of inventing zeros)
const scoreSnap = {
  active: [
    { symbol: 'LEAD', industry: 'Alpha', close: 220, rs: 92, ret21: 12, rvol: 1.8, turn: 25, near: -1, triggered: true, failed: false },
    { symbol: 'FAIL', industry: 'Alpha', close: 100, rs: 30, ret21: -8, rvol: 0.8, turn: 10, near: -22, failed: true },
  ],
  sectors: [{ name: 'Alpha', r21: 4, members: [{ symbol: 'LEAD' }, { symbol: 'FAIL' }] }],
  series: s => makeBars(s === 'LEAD' ? up : dn),
};
const scores = I.scoreUniverse(scoreSnap, {}, { m: { LEAD: ['Leader Ltd', 50000, 22, 4, 0.5, 22, 26, 0.1] }, q: {}, date: '2026-12-13' });
assert.equal(scores[0].symbol, 'LEAD');
assert(scores[0].overall > scores[1].overall, 'Leader must outscore failed stock');
assert(scores[1].missing.includes('growth') && scores[1].missing.includes('profitability'), 'Missing fundamentals must be flagged');
assert.equal(scores[0].marketRank, 1);
assert.equal(scores[0].sectorRank, 1);

// 4. Data Integrity Audit
const badAudit = I.auditTape({
  latest: '2026-03-20',
  metrics: [{ symbol: 'BAD', date: '2026-03-19' }],
  series: () => [
    ['2026-03-18', 100, 95, 105, 100, 1000], // invalid high < low
    ['2026-03-18', 100, 101, 99, 100, 1000],  // duplicate
    ['2026-03-19', 150, 155, 148, 152, 1000], // >25% gap
  ],
});
assert.equal(badAudit.ok, false);
assert.equal(badAudit.badOHLC.length, 1);
assert.equal(badAudit.duplicates.length, 1);
assert.equal(badAudit.stale.length, 1);
assert.equal(badAudit.bigGaps.length, 1);

// 5. Event categorization & Grounded queries
assert.equal(I.categorizeEvent({ summary: 'Board approves interim dividend of Rs 5' }), 'Dividend');
assert.equal(I.categorizeEvent({ summary: '1:1 bonus share allotment' }), 'Bonus / Split');
assert.equal(I.categorizeEvent({ summary: 'Q2 FY27 quarterly results declared' }), 'Results');
const ans = I.answerQuery('Analyse the current market regime', { snap: strongSnap, mc: { m: {}, q: {}, date: '' } });
assert(ans.title.includes('Strong bullish trend'));
assert(ans.sources.length >= 1);

const pfAns = I.answerQuery('Identify risks in my portfolio', {
  snap: scoreSnap,
  mc: { m: {}, q: {}, date: '' },
  portfolio: { capital: 100000, positions: [{ symbol: 'LEAD', qty: 200, entry: 200, stop: 0 }] },
});
assert(pfAns.bullets.some(b => b.includes('Missing stop-loss')));

console.log('BCIntel unified engine tests passed.');
