'use strict';
const assert=require('node:assert/strict');
const loadPrices=require('./prices.cjs');
assert.equal(loadPrices.sourceBehind({latest:'2026-12-23'},'2026-12-24'),true);
assert.equal(loadPrices.sourceBehind({latest:'2026-12-24'},'2026-12-24'),false);
assert.throws(()=>loadPrices.sourceBehind({latest:'2026-12-25'},'2026-12-24'),/ahead of or missing/);
console.log('Adjusted EOD source-lag handling passed.');
