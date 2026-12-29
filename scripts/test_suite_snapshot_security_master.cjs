'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('scripts/suite_snapshot_audit.cjs', 'utf8');
const builder = fs.readFileSync('scripts/build_suite_snapshots.mjs', 'utf8');
assert.ok(builder.includes('securityMasterAgeDays,\n    securityMasterStatus'),
  'Groups snapshot must publish security-master age and status');
const start = source.indexOf('function validateSecurityMasterFreshness(');
const end = source.indexOf('\n}', start) + 2;
assert.ok(start >= 0 && end > start, 'Suite freshness audit helper anchors changed');
const context = { assert };
vm.runInNewContext(source.slice(start, end) +
  '\nglobalThis.validateSecurityMasterFreshness=validateSecurityMasterFreshness;', context);
const validate = context.validateSecurityMasterFreshness;
function snapshots(asOf, ageDays, status) {
  const assetUniverse = { securityMasterAsOf: asOf, securityMasterAgeDays: ageDays, securityMasterStatus: status, securityMasterSha256: 'abc' };
  return {
    groups: { assetUniverse },
    breadth: { source: { assetUniverse: { ...assetUniverse } } },
    scan: { assetUniverse: { ...assetUniverse } },
  };
}
let x = snapshots('2026-12-24', 0, 'current');
assert.equal(validate(x.groups, x.breadth, x.scan, '2026-12-24').status, 'current');
x = snapshots('2026-12-23', 1, 'previous_session_fallback');
assert.equal(validate(x.groups, x.breadth, x.scan, '2026-12-24').ageDays, 1);
x = snapshots('2026-12-17', 7, 'previous_session_fallback');
assert.equal(validate(x.groups, x.breadth, x.scan, '2026-12-24').ageDays, 7);
assert.throws(() => {
  const old = snapshots('2026-12-16', 8, 'previous_session_fallback');
  validate(old.groups, old.breadth, old.scan, '2026-12-24');
}, /between zero and seven days/);
assert.throws(() => {
  const future = snapshots('2026-12-25', -1, 'previous_session_fallback');
  validate(future.groups, future.breadth, future.scan, '2026-12-24');
}, /between zero and seven days/);
assert.throws(() => {
  const mismatch = snapshots('2026-12-23', 0, 'current');
  validate(mismatch.groups, mismatch.breadth, mismatch.scan, '2026-12-24');
}, /does not reconcile/);
console.log('Suite snapshot audit accepts only current or explicitly dated recent prior-session masters.');
