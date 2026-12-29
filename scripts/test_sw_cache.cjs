'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const swTemplate = fs.readFileSync('sw.js', 'utf8');
  assert.ok(swTemplate.includes("'/eod/'") && swTemplate.includes("'/data/'") && swTemplate.includes("'/nse-health.json'"), 'Dynamic feeds must bypass cache');
  assert.ok(swTemplate.includes('__BC_CACHE_VERSION__'), 'sw.js must expose deterministic cache version placeholder');
  assert.ok(swTemplate.includes('__BC_PRECACHE_LIST__'), 'sw.js must expose precache list placeholder');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-sw-'));
  try {
    const { buildSite } = await import('./build_app.mjs');
    const summary = buildSite({ outDir: tmp, mode: 'eod' });
    const builtSw = fs.readFileSync(path.join(tmp, 'sw.js'), 'utf8');
    assert.ok(!builtSw.includes('__BC_CACHE_VERSION__'), 'Built sw.js must stamp cache version');
    assert.ok(!builtSw.includes('__BC_PRECACHE_LIST__'), 'Built sw.js must stamp precache assets');
    assert.ok(builtSw.includes(`bc-shell-v39-${summary.buildVersion}`), 'Built cache name must match buildVersion');
    assert.ok(builtSw.includes(summary.css.file), 'Built sw.js must precache hashed CSS bundle');
    assert.ok(builtSw.includes(summary.core.file), 'Built sw.js must precache hashed core JS bundle');
    for (const chunk of Object.values(summary.chunks)) {
      assert.ok(builtSw.includes(chunk.file), `Built sw.js must precache ${chunk.file}`);
    }
    const sandbox = {
      self: { addEventListener() {}, skipWaiting: async () => {}, clients: { claim: async () => {} }, location: { origin: 'https://example.org' } },
      caches: { open: async () => ({}), keys: async () => [], delete: async () => {} },
      Request: class {}, Response: { error: () => ({}) }, URL, fetch: async () => ({ ok: true }),
    };
    vm.runInNewContext(builtSw, sandbox);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('Service worker precache checks passed.');
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
