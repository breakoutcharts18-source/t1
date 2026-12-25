'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('scripts/eod_client.js', 'utf8');
const start = source.indexOf('function validate(j){');
const end = source.indexOf('\nconst stored=', start);
assert.ok(start >= 0 && end > start, 'EOD manifest validator anchors changed');

const context = {
  eodDateError: date => /^\\d{4}-\\d{2}-\\d{2}$/.test(date) ? '' : 'invalid date',
};
vm.runInNewContext(source.slice(start, end) + '\nglobalThis.validate=validate;', context);

const latest = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const manifest = {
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

assert.equal(context.validate(manifest), manifest,
  'The browser must accept the exact latest_source label emitted by scripts/build_eod.mjs');
assert.throws(() => context.validate({
  ...manifest,
  provenance: { ...manifest.provenance, latest_source: 'invented source' },
}), /Invalid source provenance/, 'Unknown provenance labels must still fail closed');
assert.throws(() => context.validate({
  ...manifest,
  provenance: { ...manifest.provenance, latest_session: '2026-01-01' },
}), /Invalid source provenance/, 'Mismatched source session must still fail closed');

console.log('EOD sync manifest provenance contract checks passed.');
