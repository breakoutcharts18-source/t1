'use strict';
// Reconciled from PR #76 (fix/sync-manifest-provenance-contract) to protect
// eod_client.js manifest provenance validation against silent regressions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('scripts/eod_client.js', 'utf8');
const start = source.indexOf('function validate(j){');
const end = source.indexOf('\nconst stored=', start);
assert.ok(start >= 0 && end > start, 'EOD manifest validator anchors changed');

const context = {
  eodDateError: date => /^\d{4}-\d{2}-\d{2}$/.test(date) ? '' : 'invalid date',
};
vm.runInNewContext(source.slice(start, end) + '\nglobalThis.validate=validate;', context);

const latest = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const base = {
  schema: 1,
  version: '0123456789abcdef01234567',
  source: 'validated EOD source',
  adjusted: true,
  latest,
  generatedAt: new Date().toISOString(),
  provenance: {
    official_refresh: false,
    latest_source: 'GitHub-published EOD mirror',
    latest_session: latest,
    history_source: 'pinned historical archive',
    history_sessions: 274,
    symbols_with_274_sessions: 1,
  },
  metrics: [{ symbol: 'ABC', date: latest, close: 100, n: 274, name: 'ABC Ltd', industry: 'Industrials' }],
  count: 1,
};

assert.equal(context.validate(base), base,
  'The browser must accept GitHub-published EOD mirror emitted by scripts/build_eod.mjs');
const fallback = { ...base, provenance: { ...base.provenance, latest_source: 'Public NSE-report mirror fallback' } };
assert.equal(context.validate(fallback), fallback,
  'The browser must also accept Public NSE-report mirror fallback when official_refresh is false');
const official = { ...base, provenance: { ...base.provenance, official_refresh: true, latest_source: 'NSE official archive' } };
assert.equal(context.validate(official), official,
  'The browser must accept NSE official archive when official_refresh is true');
assert.throws(() => context.validate({
  ...base,
  provenance: { ...base.provenance, latest_source: 'invented source' },
}), /Invalid source provenance/, 'Unknown provenance labels must fail closed');
assert.throws(() => context.validate({
  ...base,
  provenance: { ...base.provenance, latest_session: '2026-01-01' },
}), /Invalid source provenance/, 'Mismatched source session must fail closed');

console.log('EOD sync manifest provenance contract checks passed.');
