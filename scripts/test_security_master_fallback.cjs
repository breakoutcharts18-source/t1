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
assert.ok(workflow.includes('PREVIOUS_SESSION='), 'Workflow must locate the preceding exchange session');
assert.ok(workflow.includes('--expected-date "$PREVIOUS_SESSION"'), 'Workflow must try the prior session master');
assert.ok(workflow.includes('Its true source date is retained'), 'Workflow must not relabel the prior master as current');
assert.ok(workflow.includes('refusing to reset the historical archive'),
  'Missing prior PIT history must fail closed rather than reset the archive');
console.log('NSE security-master freshness fallback checks passed.');
