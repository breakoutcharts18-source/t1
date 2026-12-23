'use strict';
const assert = require('node:assert/strict');
const { inject, ANCHOR, LINK } = require('./inject_v2_entrypoint.cjs');
const input = '<html><body><header><button id="importBtn">Import</button></div></header></body></html>';
const output = inject(input);
assert.ok(output.includes(LINK), 'v2 entry point must be added to the legacy header');
assert.equal(inject(output), output, 'injector must be idempotent');
assert.throws(() => inject('<html><body></body></html>'), /Expected one legacy header anchor/);
console.log('v2 entry point injection tests passed.');
