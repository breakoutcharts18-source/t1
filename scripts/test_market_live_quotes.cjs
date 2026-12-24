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
    chartPreviousClose: 1250, regularMarketTime: 1797321600,
  } }] },
}, 'RELIANCE.NS');
assert.equal(chart.price, 1250.5);
assert.ok(Math.abs(chart.changePct - 0.04) < 1e-9);
assert.equal(chart.timestamp.toISOString(), '2026-12-15T08:00:00.000Z');
const quote = context.parseLiveQuote({
  quoteResponse: { result: [{
    symbol: 'TCS.NS', regularMarketPrice: { raw: 400 },
    regularMarketPreviousClose: { raw: 500 },
    regularMarketTime: { raw: 1797321600 },
  }] },
}, 'TCS.NS');
assert.equal(quote.price, 400);
assert.equal(quote.changePct, -20);
assert.throws(() => context.parseLiveQuote({ symbol: 'INFY.NS', price: 10 }, 'TCS.NS'), /mismatch/);
assert.throws(() => context.parseLiveQuote({ symbol: 'TCS.NS', price: 0 }, 'TCS.NS'), /Invalid quote price/);
assert.ok(source.includes("}, 60000)"), 'Live quotes should refresh once per minute');
assert.ok(source.includes('EOD signals are unchanged'), 'Live quote overlay must not rewrite EOD signals');
assert.ok(source.includes('may be delayed'), 'Quote delay must be disclosed');
console.log('Market live quote parser and disclosure checks passed.');
