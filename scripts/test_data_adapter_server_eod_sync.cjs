'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('ui/core/data_adapter.js', 'utf8');
const start = source.indexOf('function validateServerEodChart(');
const end = source.indexOf('\n  }', start) + 4;
assert.ok(start >= 0 && end > start, 'Server EOD chart validator anchors changed');
const context = {};
vm.runInNewContext(source.slice(start, end) +
  '\nglobalThis.validateServerEodChart=validateServerEodChart;', context);
const validate = context.validateServerEodChart;
const rows = [
  ['2026-12-22', 10, 11, 9, 10.5, 100],
  ['2026-12-23', 10.5, 11.5, 10, 11, 200],
];
const metric = { n: 2, date: '2026-12-23', close: 11 };
assert.equal(validate(rows, metric), true);
assert.equal(validate(rows, { ...metric, close: 10 }), false, 'Radar close must match chart close');
assert.equal(validate([rows[1], rows[0]], metric), false, 'Chart sessions must be strictly ordered');
assert.equal(validate([rows[0], ['2026-12-23', 10, 9, 10, 11, 200]], metric), false,
  'Invalid OHLC geometry must be rejected');
assert.equal(validate(rows, { ...metric, n: 3 }), false, 'Chart row count must match manifest');
assert.equal(validate(rows, { ...metric, date: '2026-12-24' }), false, 'Chart date must match manifest');
assert.ok(source.includes('async function fetchServerEodSymbol(symbol, localRow)'),
  'Per-symbol server EOD refresh must exist');
assert.ok(source.includes('const server = await fetchServerEodSymbol(sym, local)'),
  'readEodSymbol must prefer newer validated server bars');
assert.ok(source.includes('return local;'), 'Last locally validated history must remain the offline fallback');
assert.ok(source.includes("'./eod/' + radar.version + '/charts/'"),
  'Chart fetch must be pinned to the published radar version');

const fetchStart = source.indexOf('async function fetchServerEodSymbol(');
const fetchEnd = source.indexOf('\n  async function readEodSymbol', fetchStart);
assert.ok(fetchStart >= 0 && fetchEnd > fetchStart, 'Per-symbol fetch helper anchors changed');
let saved = null;
const serverRadar = {
  schema: 1, version: '0123456789abcdef01234567', latest: '2026-12-23',
  metrics: [{ symbol: 'SONACOMS', date: '2026-12-23', close: 11, n: 2 }],
};
const chartRows = rows;
const mock = {
  getServerEodRadar: async () => serverRadar,
  validateServerEodChart: validate,
  writeServerEodSymbol: async (symbol, data, radar) => { saved = { symbol, data, radar }; },
  fetch: async url => ({
    ok: true,
    json: async () => chartRows,
  }),
  AbortSignal: { timeout: () => ({}) },
  encodeURIComponent,
};
vm.runInNewContext(source.slice(fetchStart, fetchEnd) +
  '\nglobalThis.fetchServerEodSymbol=fetchServerEodSymbol;', mock);
(async () => {
  const refreshed = await mock.fetchServerEodSymbol('SONACOMS', {
    symbol: 'SONACOMS', rows: [['2026-12-18', 9, 10, 8, 9.5, 50]],
  });
  assert.equal(refreshed.latest, '2026-12-23');
  assert.equal(refreshed.rows.at(-1)[4], 11);
  assert.equal(saved.symbol, 'SONACOMS', 'Validated server bars must be cached in IndexedDB');
  const unchanged = await mock.fetchServerEodSymbol('SONACOMS', {
    symbol: 'SONACOMS', rows: chartRows, version: serverRadar.version,
  });
  assert.equal(unchanged, null, 'Current local bars for the same radar version must not be downloaded again');
  const rebuilt = await mock.fetchServerEodSymbol('SONACOMS', {
    symbol: 'SONACOMS', rows: chartRows, version: 'fedcba9876543210fedcba98',
  });
  assert.equal(rebuilt.version, serverRadar.version, 'Same-date rows from an older radar version must refresh');
  console.log('v2 IndexedDB server EOD refresh and validation checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
