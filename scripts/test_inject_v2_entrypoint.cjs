'use strict';
const assert = require('node:assert/strict');
const { inject, LINK } = require('./inject_v2_entrypoint.cjs');

const oldHeader = '<html><body><header><span id="mode">Demo</span><div class="toolbar"><button id="importBtn">Import</button></div></header></body></html>';
const currentHeader = '<html><body><header><span id="mode" class="pill">Demo</span><div class="toolbar"><button id="themeToggle">Theme</button><button hidden id="nseDiag-open">NSE diagnostics</button></div></header></body></html>';

for (const input of [oldHeader, currentHeader]) {
  const output = inject(input);
  assert.ok(output.includes(LINK), 'v2 entry point must be added to the main terminal header');
  assert.equal(inject(output), output, 'injector must be idempotent');
  assert.ok(output.indexOf(LINK) < output.indexOf('</div></header>'), 'link must remain inside the toolbar');
}
assert.throws(() => inject('<html><body></body></html>'), /Main terminal header marker is missing/);
console.log('v2 entry point injection tests passed.');
