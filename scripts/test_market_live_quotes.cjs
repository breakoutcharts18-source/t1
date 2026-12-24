'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('ui/views/market.js', 'utf8');
const start = source.indexOf('const rawValue =');
const end = source.indexOf('function startLiveQuotes', start);
assert.ok(start >= 0 && end > start, 'Live quote parser anchors changed');
const context = {};
vm.runInNewContext(source.slice(start, end) + '\nglobalThis.parseLiveQuote=parseLiveQuote;', context);
const chart = context.parseLiveQuote({
  chart: { result: [{ meta: {
    symbol: 'RELIANCE.NS', regularMarketPrice: 1250.5,
    chartPreviousClose: 1250, regularMarketTime: Math.floor(Date.now() / 1000),
  } }] },
}, 'RELIANCE.NS');
assert.equal(chart.price, 1250.5);
assert.ok(Math.abs(chart.changePct - 0.04) < 1e-9);
assert.ok(Math.abs(Date.now() - chart.timestamp.getTime()) < 1000);
const quote = context.parseLiveQuote({
  quoteResponse: { result: [{
    symbol: 'TCS.NS', regularMarketPrice: { raw: 400 },
    regularMarketPreviousClose: { raw: 500 },
    regularMarketTime: { raw: Math.floor(Date.now() / 1000) },
  }] },
}, 'TCS.NS');
assert.equal(quote.price, 400);
assert.ok(Math.abs(quote.changePct + 20) < 1e-9);
assert.throws(() => context.parseLiveQuote({ symbol: 'INFY.NS', price: 10 }, 'TCS.NS'), /mismatch/);
assert.throws(() => context.parseLiveQuote({ symbol: 'TCS.NS', price: 0 }, 'TCS.NS'), /Invalid quote price/);
assert.throws(() => context.parseLiveQuote({ symbol: 'TCS.NS', price: 10, timestamp: Math.floor(Date.now()/1000)-3600 }, 'TCS.NS'), /stale/);
assert.throws(() => context.parseLiveQuote({ symbol: 'TCS.NS', price: 10 }, 'TCS.NS'), /timestamp unavailable/);
assert.ok(source.includes("}, 60000)"), 'Live quotes should refresh once per minute');
assert.ok(source.includes('EOD signals are unchanged'), 'Live quote overlay must not rewrite EOD signals');
assert.ok(source.includes('may be delayed'), 'Quote delay must be disclosed');

const chartView = fs.readFileSync('ui/views/charts.js', 'utf8');
const chartStart = chartView.indexOf('function parseLiveQuote(');
const chartEnd = chartView.indexOf('function startLiveQuote', chartStart);
assert.ok(chartStart >= 0 && chartEnd > chartStart, 'Chart live quote parser anchors changed');
const chartContext = {};
vm.runInNewContext(chartView.slice(chartStart, chartEnd) +
  '\nglobalThis.parseLiveQuote=parseLiveQuote;', chartContext);
const chartQuote = chartContext.parseLiveQuote({
  chart: { result: [{ meta: {
    symbol: 'SONACOMS.NS', regularMarketPrice: 984.2,
    chartPreviousClose: 978.8, regularMarketTime: Math.floor(Date.now() / 1000),
  } }] },
}, 'SONACOMS.NS');
assert.equal(chartQuote.price, 984.2);
const chartAlias = chartContext.parseLiveQuote({ symbol: 'SONACOMS', price: 984.2, timestamp: Math.floor(Date.now()/1000) }, 'SONACOMS.NS');
assert.equal(chartAlias.price, 984.2, 'Provider symbols without the exchange suffix are accepted safely');
assert.throws(() => chartContext.parseLiveQuote({ symbol: 'SONACOMS', price: 984.2 }, 'SONACOMS.NS'), /timestamp unavailable/);
assert.ok(chartView.includes('id="chLiveQuote"'), 'Chart header must show the separate live quote');
assert.ok(chartView.includes('symbol-meta">EOD close</span>'), 'Historical price must be labelled as EOD close');
assert.ok(chartView.includes('EOD as of'), 'Chart header must retain the EOD reference date');
assert.ok(chartView.includes('EOD close, indicators, RS and scanner signals are unchanged'),
  'Live quotes must not rewrite EOD analytics');
console.log('Market live quote parser and disclosure checks passed.');
