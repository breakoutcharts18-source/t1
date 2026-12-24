'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('scripts/build_suite_snapshots.mjs', 'utf8');
const start = source.indexOf('function securityMasterAgeDaysFor(');
const end = source.indexOf('\n}', start) + 2;
assert.ok(start >= 0 && end > start, 'Security-master freshness helper anchors changed');
const context = {};
vm.runInNewContext(source.slice(start, end) +
  '\nglobalThis.securityMasterAgeDaysFor=securityMasterAgeDaysFor;', context);
const age = context.securityMasterAgeDaysFor;
assert.equal(age('2026-12-24', '2026-12-24'), 0);
assert.equal(age('2026-12-24', '2026-12-23'), 1);
assert.equal(age('2026-12-24', '2026-12-20'), 4);
assert.equal(age('2026-12-24', '2026-12-19'), 5);
assert.equal(age('2026-12-24', '2026-12-25'), -1);
assert.equal(age('bad-date', '2026-12-23'), Infinity);
assert.ok(source.includes("securityMasterStatus = securityMasterAgeDays === 0 ? 'current' : 'previous_session_fallback'"));
assert.ok(source.includes('securityMasterWarning'), 'Fallback freshness warning must be published');
const workflow = fs.readFileSync('.github/workflows/nse-pages.yml', 'utf8');
assert.ok(workflow.includes('import_published_security_master.py'), 'Workflow must use the pinned GitHub security master');
assert.ok(workflow.includes('--commit b0dc670a401aaa9469015a7a896a4de7b44b4b4c'), 'Workflow must pin the MIT source revision');
assert.ok(workflow.includes('--as-of-date 2026-12-20'), 'Workflow must retain the true source date');
assert.ok(workflow.includes('SECURITY_MASTER_AGE') && workflow.includes('-gt 345600'), 'Workflow must reject security masters older than four days');
assert.ok(workflow.includes('refusing to reset the historical archive'),
  'Missing prior PIT history must fail closed rather than reset the archive');
console.log('Pinned GitHub security-master freshness checks passed.');
