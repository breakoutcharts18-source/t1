const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildAdjustmentGuard } = require('./eod_adjustment_guard.cjs');
const base = {
  format: 'breakouts-eod-v1',
  adjustment_provenance: {
    source: 'NSE corporate-actions API',
    events_received: 2,
    events_unique: 2,
    events_applied: 1,
    events_unresolved: 1,
    unresolved_events: [{ symbol: 'ABC', kind: 'unadjusted' }],
  },
  adjusted: true,
  adjustment_complete: false,
  adjustment_status: 'partial',
};
const partial = buildAdjustmentGuard(base);
assert.equal(partial.status, 'partial');
assert.deepEqual(partial.unresolvedSymbols, ['ABC']);
assert.equal(partial.complete, false);

const complete = buildAdjustmentGuard({
  adjusted: true,
  adjustment_complete: true,
  adjustment_status: 'complete',
  adjustment_provenance: {
    source: 'NSE corporate-actions API',
    events_received: 1, events_unique: 1, events_applied: 1,
    events_unresolved: 0, unresolved_events: [],
  },
});
assert.equal(complete.complete, true);
assert.deepEqual(complete.unresolvedSymbols, []);

const noActions = buildAdjustmentGuard({
  adjusted: false,
  adjustment_complete: true,
  adjustment_status: 'no_applicable_actions',
  adjustment_provenance: {
    source: 'NSE corporate-actions API',
    events_received: 1, events_unique: 1, events_applied: 0,
    events_unresolved: 0, unresolved_events: [],
  },
});
assert.equal(noActions.status, 'no_applicable_actions');

const rawUnadjusted = buildAdjustmentGuard({
  adjusted: false,
  adjustment_complete: false,
  adjustment_status: 'raw_unadjusted',
  adjustment_provenance: {
    source: 'NSE corporate-actions API',
    events_received: 1, events_unique: 1, events_applied: 0,
    events_unresolved: 1, unresolved_events: [{ symbol: 'ABC' }],
  },
});
assert.deepEqual(rawUnadjusted.unresolvedSymbols, ['ABC']);

assert.throws(() => buildAdjustmentGuard({
  ...base,
  adjustment_provenance: { ...base.adjustment_provenance, unresolved_events: [{ kind: 'unadjusted' }] },
}), /no valid symbol/);
assert.throws(() => buildAdjustmentGuard({
  ...base,
  adjustment_provenance: { ...base.adjustment_provenance, events_unresolved: 0 },
}), /counters are inconsistent/);
assert.throws(() => buildAdjustmentGuard({ ...base, adjustment_status: 'complete' }), /status does not match/);
const builder = fs.readFileSync(path.join(__dirname, 'build_eod.mjs'), 'utf8');
const suiteBuilder = fs.readFileSync(path.join(__dirname, 'build_suite_snapshots.mjs'), 'utf8');
assert.ok(builder.includes('excluded,adjustmentStatus'), 'EOD metrics must carry per-symbol exclusion state');
assert.ok(builder.includes("'adjustment-status.json'"), 'EOD builder must publish adjustment diagnostics');
assert.ok(suiteBuilder.includes('!x.excluded'), 'suite snapshots must exclude unresolved corporate-action symbols');
console.log('EOD corporate-action guard tests passed.');
