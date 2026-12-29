const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildAdjustmentGuard } = require('./eod_adjustment_guard.cjs');
const sourceMeta = {
  source: 'EkDost NSE GitHub mirror',
  source_commit: 'a'.repeat(40),
  source_coverage: { complete: false, scope: ['bonus', 'split', 'consolidation'], excluded_types: ['cash_dividend'], note: 'Partial source scope.' },
};
const base = {
  format: 'breakouts-eod-v1',
  adjustment_provenance: {
    ...sourceMeta,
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
assert.equal(partial.received, 2);
assert.equal(partial.unique, 2);
assert.equal(partial.source, 'EkDost NSE GitHub mirror');
assert.equal(partial.sourceCoverage.complete, false);
assert.equal(partial.sourceCoverage.excluded_types[0], 'cash_dividend');

const complete = buildAdjustmentGuard({
  adjusted: true,
  adjustment_complete: true,
  adjustment_status: 'complete',
  adjustment_provenance: {
    ...sourceMeta,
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
    ...sourceMeta,
    events_received: 0, events_unique: 0, events_applied: 0,
    events_unresolved: 0, unresolved_events: [],
  },
});
assert.equal(noActions.status, 'no_applicable_actions');

const rawUnadjusted = buildAdjustmentGuard({
  adjusted: false,
  adjustment_complete: false,
  adjustment_status: 'raw_unadjusted',
  adjustment_provenance: {
    ...sourceMeta,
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
assert.ok(builder.includes('source_coverage_excluded_types'), 'EOD snapshots must expose partial source coverage');
assert.ok(suiteBuilder.includes('!x.excluded'), 'suite snapshots must exclude unresolved corporate-action symbols');
const browserAdapter = fs.readFileSync(path.join(__dirname, 'core/chart_host.js'), 'utf8');
const remoteStart = browserAdapter.indexOf('function remoteMetrics() {');
const remoteEnd = browserAdapter.indexOf('async function remoteChart', remoteStart);
assert.ok(remoteStart >= 0 && remoteEnd > remoteStart, 'Browser EOD adapter must expose remoteMetrics');
const remoteContext = {
  remoteSnapshot: { metrics: [
    { symbol: 'ABC', date: '2026-12-23', close: 100, n: 300, turn: 10, excluded: true, adjustmentStatus: 'unresolved' },
    { symbol: 'XYZ', date: '2026-12-23', close: 100, n: 300, turn: 10, excluded: false, adjustmentStatus: 'resolved' },
  ] },
  referenceMaster: { ABC: { sector: 'Industrials' }, XYZ: { sector: 'Industrials' } },
  instrumentMaster: { ABC: { type: 'equity' }, XYZ: { type: 'equity' } },
  finite: Number.isFinite,
};
vm.runInNewContext(browserAdapter.slice(remoteStart, remoteEnd) + ';globalThis.remoteMetrics = remoteMetrics;', remoteContext);
const remoteRows = remoteContext.remoteMetrics();
assert.equal(remoteRows[0].excluded, true, 'Verified instrument metadata must never override unresolved corporate-action exclusion');
assert.equal(remoteRows[0].adjustmentStatus, 'unresolved');
assert.equal(remoteRows[1].excluded, false, 'Resolved verified equity must remain eligible');
remoteContext.remoteSnapshot.equitySymbols = ['ABC', 'XYZ', 'PNBGILTS'];
remoteContext.remoteSnapshot.metrics.push({symbol:'PNBGILTS'}, {symbol:'MODEFENCE'});
const classified = remoteContext.remoteMetrics();
assert.equal(classified[0].excluded, true, 'Corporate action takes precedence over master');
assert.equal(classified[2].excluded, false, 'A confirmed equity must survive a GILT substring');
assert.equal(classified[3].excluded, true, 'A fund cannot return through a missing name hint');
remoteContext.instrumentMaster.PNBGILTS = {type:'exclude'};
assert.equal(remoteContext.remoteMetrics()[2].excluded, true, 'Respect an explicit manual exclusion');
const eodBuilder = fs.readFileSync(path.join(__dirname, 'build_eod.mjs'), 'utf8');
assert.ok(eodBuilder.includes('events_received:adjustmentGuard.received'), 'Radar must publish received corporate-action count');
assert.ok(eodBuilder.includes('events_unique:adjustmentGuard.unique'), 'Radar must publish unique corporate-action count');
console.log('EOD corporate-action guard tests passed.');
