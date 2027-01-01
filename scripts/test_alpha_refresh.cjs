'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('./alpha_view.js'), 'utf8').replace("BC.register('alpha'", "globalThis.hooks = { ensureReport, picks: () => cachedPicks, error: () => picksError }; BC.register('alpha'");
function setup(initial, monitorPicks = null) {
  const listeners = {};
  let current = monitorPicks;
  const monitor = { getPicksPayload: () => current, setPicksPayload: () => {}, refresh: () => {} };
  const window = { BC: { register() {} }, BCHub: { current: () => 'other' }, BCLabBrain: {}, BCEntryMonitor: monitor, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const fetch = async url => url.includes('daily_picks') ? initial : { ok: true, json: async () => ({}) };
  const context = { window, fetch };
  vm.runInNewContext(source, context);
  return { hooks: context.hooks, update: p => { current = p; listeners['bc-entry-monitor-updated'](); } };
}
const response = p => ({ ok: true, json: async () => p });
test('Alpha adopts monitor updates without reload', async () => {
  const old = { schema: 2, session_date: '2026-12-31' };
  const next = { schema: 2, session_date: '2027-01-01' };
  const s = setup(response(old));
  await s.hooks.ensureReport({});
  assert.equal(s.hooks.picks(), old);
  s.update(next);
  assert.equal(s.hooks.picks(), next);
});
test('monitor recovery clears an initial picks fetch error', async () => {
  const next = { schema: 2, session_date: '2027-01-01' };
  const s = setup({ ok: false, status: 503 });
  await s.hooks.ensureReport({});
  assert.match(s.hooks.error(), /503/);
  s.update(next);
  assert.equal(s.hooks.picks(), next);
  assert.equal(s.hooks.error(), '');
});
test('initial stale response cannot overwrite monitor committed picks', async () => {
  const old = { schema: 2, session_date: '2026-12-31' };
  const next = { schema: 2, session_date: '2027-01-01' };
  const s = setup(response(old), next);
  await s.hooks.ensureReport({});
  assert.equal(s.hooks.picks(), next);
});
