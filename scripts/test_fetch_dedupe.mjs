import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadSandbox(origFetchImpl) {
  const ctx = {
    URL,
    Headers,
    Response,
    Date,
    Map,
    setTimeout,
    clearTimeout,
    location: { href: 'https://breakoutcharts18-source.github.io/t1/', origin: 'https://breakoutcharts18-source.github.io' },
    fetch: origFetchImpl,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('scripts/core/fetch_dedupe.js', 'utf8'), ctx);
  return ctx;
}

test('fetch_dedupe deduplicates concurrent and repeated static JSON GETs with independent Response bodies', async () => {
  let netCalls = 0;
  const ctx = loadSandbox(async () => {
    netCalls++;
    await new Promise(r => setTimeout(r, 15));
    return new Response(JSON.stringify({ ok: true, n: netCalls }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const [r1, r2, r3] = await Promise.all([
    ctx.fetch('./data/live-fundamentals.json'),
    ctx.fetch('./data/live-fundamentals.json', { cache: 'no-store' }),
    ctx.fetch('https://breakoutcharts18-source.github.io/t1/data/live-fundamentals.json'),
  ]);
  assert.equal(netCalls, 1);
  assert.deepEqual(await r1.json(), { ok: true, n: 1 });
  assert.deepEqual(await r2.json(), { ok: true, n: 1 });
  assert.deepEqual(await r3.json(), { ok: true, n: 1 });
  assert.equal(ctx.__bcFetchDedupeStats.hits, 2);
  assert.equal(ctx.__bcFetchDedupeStats.misses, 1);
  assert.ok(ctx.__bcFetchDedupeStats.savedEstimatedBytes > 0);
});

test('fetch_dedupe bypasses live quotes, external origins, query strings, and POSTs, and clears errors', async () => {
  let netCalls = 0;
  const ctx = loadSandbox(async (url) => {
    netCalls++;
    if (String(url).includes('groups.json') && netCalls === 1) return new Response('err', { status: 502 });
    return new Response(JSON.stringify({ call: netCalls }), { status: 200 });
  });
  // Error response is NOT cached
  const bad = await ctx.fetch('./eod/groups.json');
  assert.equal(bad.status, 502);
  const retry = await ctx.fetch('./eod/groups.json');
  assert.equal(retry.status, 200);
  // Bypassed paths always hit network
  const before = netCalls;
  await ctx.fetch('https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json');
  await ctx.fetch('./data/live-fundamentals.json?v=123');
  await ctx.fetch('./eod/radar.json', { method: 'POST' });
  await ctx.fetch('./data/live-quotes.json');
  assert.equal(netCalls - before, 4);
});
