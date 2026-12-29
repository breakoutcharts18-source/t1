const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseQuote, yahooSymbol } = require('./yahoo_quotes.js');

const bundler = fs.readFileSync('scripts/build_app.mjs', 'utf8');
const source = fs.readFileSync('scripts/yahoo_quotes.js', 'utf8');
assert(bundler.includes("mode === 'personal' ? ['scripts/yahoo_quotes.js'] : []"), 'EOD builds must omit polling Yahoo quote client');
assert(bundler.includes('window.__BC_DISABLE_YAHOO_QUOTES=true;'), 'EOD builds must set __BC_DISABLE_YAHOO_QUOTES defense-in-depth flag');
assert(source.includes('__BC_DISABLE_YAHOO_QUOTES'), 'Yahoo quote client must respect __BC_DISABLE_YAHOO_QUOTES');

assert.equal(yahooSymbol('reliance'), 'RELIANCE.NS');
assert.equal(yahooSymbol('TCS.NS'), 'TCS.NS');
assert.equal(yahooSymbol('DEMO-ALPHA'), '');
assert.equal(yahooSymbol('BAD SYMBOL'), '');

const chart = parseQuote(
  {
    chart: {
      result: [
        {
          meta: {
            symbol: 'RELIANCE.NS',
            regularMarketPrice: 1250.5,
            chartPreviousClose: 1250,
            regularMarketTime: 1797321600,
            currency: 'INR',
          },
        },
      ],
    },
  },
  'RELIANCE.NS',
);
assert.equal(chart.price, 1250.5);
assert.ok(Math.abs(chart.changePct - 0.04) < 1e-10);
assert.equal(chart.currency, 'INR');
assert.equal(chart.timestamp.toISOString(), '2026-12-15T08:00:00.000Z');

const quoteResponse = parseQuote(
  {
    quoteResponse: {
      result: [
        {
          symbol: 'TCS.NS',
          regularMarketPrice: { raw: 400 },
          regularMarketPreviousClose: { raw: 500 },
          regularMarketTime: { raw: 1797321600 },
          currency: 'INR',
        },
      ],
    },
  },
  'TCS.NS',
);
assert.ok(Math.abs(quoteResponse.changePct + 20) < 1e-10);

assert.throws(
  () => parseQuote({ symbol: 'INFY.NS', price: 1800 }, 'TCS.NS'),
  /different symbol/,
);
assert.throws(() => parseQuote({ symbol: 'TCS.NS', price: 0 }, 'TCS.NS'), /valid market price/);
assert.throws(() => parseQuote({ chart: { error: { description: 'No data' } } }, 'TCS.NS'), /No data/);

async function testSelectedQuoteRefresh() {
  const node = textContent => ({
    textContent: textContent || '',
    title: '',
    hidden: false,
    className: '',
    style: {},
    setAttribute() {},
    after(element) {
      this.afterNode = element;
    },
  });
  const symbolNode = node('RELIANCE');
  const modeNode = node('EOD');
  const changeNode = node('');
  const nodes = { symbol: symbolNode, mode: modeNode, change: changeNode };
  const observers = [];
  const requests = [];
  const document = {
    hidden: false,
    getElementById: id => nodes[id],
    createElement: () => node(''),
    addEventListener() {},
  };
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
  }
  const context = {
    mode: 'actual',
    selected: 'RELIANCE',
    document,
    MutationObserver,
    AbortController,
    URL,
    Intl,
    setInterval() {},
    fetch: async url => {
      requests.push(new URL(url));
      const ticker = new URL(url).searchParams.get('symbol');
      return {
        ok: true,
        json: async () => ({
          chart: {
            result: [
              {
                meta: {
                  symbol: ticker,
                  regularMarketPrice: 1250.5,
                  chartPreviousClose: 1250,
                  regularMarketTime: 1797321600,
                  currency: 'INR',
                },
              },
            ],
          },
        }),
      };
    },
  };
  vm.runInNewContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests[0].searchParams.get('symbol'), 'RELIANCE.NS');
  assert.match(changeNode.afterNode.textContent, /Yahoo ₹1,250\.50/);
  assert.match(changeNode.afterNode.textContent, /may be delayed/);

  context.selected = 'TCS';
  symbolNode.textContent = 'TCS';
  observers[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests[1].searchParams.get('symbol'), 'TCS.NS');
}

testSelectedQuoteRefresh().then(() => console.log('Yahoo quote tests passed'));
