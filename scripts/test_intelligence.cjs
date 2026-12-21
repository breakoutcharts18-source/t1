'use strict';
const assert = require('node:assert/strict');
const I = require('./intelligence_engine.js');

const makeBars = (closes, vol = 100000) => closes.map((c, i) => [
  new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
  c * 0.995, c * 1.01, c * 0.99, c, vol,
]);

// 1. Indicators (strict Wilder smoothing + alignment + swing signals)
const up = Array.from({ length: 80 }, (_, i) => 100 + i * 1.5);
const dn = Array.from({ length: 80 }, (_, i) => 220 - i * 1.5);
assert(I.rsiLast(up, 14) > 90, 'Monotone uptrend RSI must be high');
assert(I.rsiLast(dn, 14) < 10, 'Monotone downtrend RSI must be low');
const flat = Array.from({ length: 30 }, () => 100);
assert.equal(I.rsiLast(flat, 14), 50, 'Flat series RSI must equal 50');

// Wilder RMA exact check: seed mean(1,2,3)=2, next=(2*2+4)/3=2.6667
const w = I.wilderSeries([NaN, 1, 2, 3, 4], 3);
assert(Math.abs(w[3] - 2) < 1e-9 && Math.abs(w[4] - 8 / 3) < 1e-9, 'Wilder RMA exact check');

// Bar-alignment guard strips bad OHLC rows without shifting H/L vs C
const dirty = [...makeBars(up.slice(0, 30)), ['2026-02-15', 100, 90, 110, 105, 1000], ['2026-02-16', 0, 10, 5, 8, 100]];
assert.equal(I.validBarsOf(dirty).length, 30, 'Invalid OHLC bars dropped cleanly');

const macdS = I.macdSeries(up);
assert.equal(macdS.macd.length, up.length, 'MACD series aligned to closes length');
const macdUp = I.macdSnapshot(up);
assert(Number.isFinite(macdUp.macd) && macdUp.macd > 0, 'Uptrend MACD > 0');
assert(Math.abs(macdUp.macd - macdS.macd.at(-1)) < 1e-9, 'macdSnapshot matches macdSeries');

const upBars = makeBars(up);
const dnBars = makeBars(dn);
assert(I.atrLast(upBars, 14) > 0 && I.atrPctLast(upBars, 14) > 0, 'Wilder ATR & ATR% positive');
assert(I.adrPctLast(upBars, 20) > 1.5, 'ADR20% computed from H/L');
assert(I.obvTrend(upBars, 20) === 1, 'Uptrend OBV rising');
assert(I.obvTrend(dnBars, 20) === -1, 'Downtrend OBV falling');

const adxUp = I.adxSnapshot(upBars, 14);
assert(adxUp.strongTrend && adxUp.trendBias === 'bull' && adxUp.adx > 40, 'Monotone uptrend ADX strong bull');
const adxDn = I.adxSnapshot(dnBars, 14);
assert(adxDn.strongTrend && adxDn.trendBias === 'bear', 'Monotone downtrend ADX strong bear');

const bb = I.bollingerSeries(up, 20, 2);
assert(bb.upper.at(-1) > bb.mid.at(-1) && bb.mid.at(-1) > bb.lower.at(-1), 'Bollinger ordering');
const kc = I.keltnerSeries(upBars, 20, 1.5);
assert(kc.upper.at(-1) > kc.lower.at(-1), 'Keltner ordering');

// Tight flat coil triggers BB/KC Squeeze
const tightCoil = Array.from({ length: 60 }, (_, i) => ['2026-01-' + String((i % 28) + 1).padStart(2, '0'), 100, 101.5, 98.5, 100 + Math.sin(i) * 0.2, 100000]);
assert.equal(I.squeezeMetrics(tightCoil, 20, 2, 1.5).on, true, 'Tight coil triggers BB/KC Squeeze');

assert(I.mfiLast(upBars, 14) > 95, 'Monotone uptrend MFI > 95');
assert(I.mfiLast(dnBars, 14) < 5, 'Monotone downtrend MFI < 5');
assert(I.udvr(upBars, 20) === 9.99, 'All-up volume ratio capped safely');
assert(Math.abs(I.closingRangePct(upBars) - 50) < 1e-6, 'Symmetric candle closing range % equals 50');
assert(I.emaCompressionPct(tightCoil) < 1, 'Tight coil EMA spread < 1%');
assert(Math.abs(I.vwapMetrics(upBars, 20).distPct) < 20 && I.vwapMetrics(upBars, 20).vwap > 0, 'Rolling 20D VWAP finite');

// Pocket Pivot test: up day with volume > max down-day vol in prior 10 sessions
const ppBars = makeBars(Array.from({ length: 60 }, (_, i) => 100 + i * 0.5), 100000);
ppBars[55] = [ppBars[55][0], 128, 129, 126, 126.5, 150000]; // down day inside last 10
ppBars[59] = [ppBars[59][0], 129, 132, 128.5, 131.8, 220000]; // up day beating 150k, strong close
assert(I.closingRangePct(ppBars) > 90, 'Strong close near high yields >90% closing range');
assert.equal(I.pocketPivot(ppBars).fired, true, 'Pocket pivot fires cleanly');

// OBV 60D-high bullish divergence test (price below prior 60D high, OBV breaks higher on big up-day volume)
const divBars = makeBars(Array.from({ length: 75 }, (_, i) => i < 40 ? 100 + i : 140 - (i - 40) * 0.3), 100000);
divBars[74] = [divBars[74][0], 130, 132, 129, 131.5, 4000000]; // close ~131.5 < 140 high, OBV breaks past bar-39 peak
assert.equal(I.obvMetrics(divBars, 20, 60).bullDiv, true, 'OBV 60D-high divergence detected');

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
