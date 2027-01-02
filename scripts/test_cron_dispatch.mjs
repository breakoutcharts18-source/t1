import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { runTick, isTradingDay, nextTradingSession, freeTierBudget, isSafeWebhookUrl, NSE_HOLIDAYS, SCHEDULE_RULES } from '../workers/t1-cron-dispatch/worker.js';

function makeMockCache() {
  const store = new Map();
  return {
    async match(req) { return store.get(req.url)?.clone(); },
    async put(req, res) { store.set(req.url, res.clone()); },
  };
}

test('NSE calendar parity with data/sebi-rules.json (2026–2027 + special sessions)', () => {
  const sebi = JSON.parse(fs.readFileSync('data/sebi-rules.json', 'utf8'));
  const expected = new Set([...sebi.trading_holidays_2026, ...sebi.trading_holidays_2027]);
  assert.deepEqual([...NSE_HOLIDAYS].sort(), [...expected].sort());
  assert.equal(isTradingDay('2026-02-01', 0), true);   // Union Budget Sunday special session
  assert.equal(isTradingDay('2027-01-02', 6), false);  // Saturday
  assert.equal(isTradingDay('2027-01-04', 1), true);   // Monday regular session
  assert.equal(isTradingDay('2027-01-26', 2), false);  // Republic Day
  assert.equal(isTradingDay('2027-10-29', 5), false);  // Diwali closure
  assert.equal(nextTradingSession(Date.parse('2027-01-02T10:00:00Z')), '2027-01-04 09:15 IST');
});

test('Emergency disable, missing token, and invalid repo/ref reject safely', async () => {
  const now = Date.parse('2027-01-04T04:00:00Z');
  const d1 = await runTick(now, { DISPATCH_ENABLED: 'false', GH_DISPATCH_TOKEN: 'mock-pat' });
  assert.equal(d1.skipped, true);
  assert.equal(d1.reason, 'EMERGENCY_DISABLED');
  const d2 = await runTick(now, { DISPATCH_ENABLED: 'true', GH_DISPATCH_TOKEN: '' });
  assert.equal(d2.skipped, true);
  assert.equal(d2.reason, 'MISSING_TOKEN');
  const d3 = await runTick(now, { DISPATCH_ENABLED: 'true', GH_DISPATCH_TOKEN: 'mock-pat', GH_REPO: '../evil/repo' });
  assert.equal(d3.skipped, true);
  assert.equal(d3.reason, 'INVALID_REPO_OR_REF');
  const d4 = await runTick(now, { DISPATCH_ENABLED: 'true', GH_DISPATCH_TOKEN: 'mock-pat', GH_REF: 'main..bad' });
  assert.equal(d4.skipped, true);
  assert.equal(d4.reason, 'INVALID_REPO_OR_REF');
});

test('SSRF webhook guard blocks localhost, HTTP, and private IP ranges', () => {
  assert.equal(isSafeWebhookUrl('https://hooks.example.com/t1'), true);
  assert.equal(isSafeWebhookUrl('http://hooks.example.com/t1'), false);
  assert.equal(isSafeWebhookUrl('https://localhost/hook'), false);
  assert.equal(isSafeWebhookUrl('https://127.0.0.1/hook'), false);
  assert.equal(isSafeWebhookUrl('https://169.254.169.254/latest'), false);
  assert.equal(isSafeWebhookUrl('https://10.0.0.1/hook'), false);
  assert.equal(isSafeWebhookUrl('https://192.168.1.5/hook'), false);
  assert.equal(isSafeWebhookUrl('https://172.16.0.1/hook'), false);
  assert.equal(isSafeWebhookUrl('https://[::1]/hook'), false);
  assert.equal(isSafeWebhookUrl('https://internal.local/hook'), false);
});

test('5m intraday cadence, dry-run mode, slot dedupe, and active-run overlap guard', async () => {
  const intra = SCHEDULE_RULES.find(r => r.workflow === 'intraday.yml');
  assert.equal(intra.intervalMin, 5);
  assert.equal(intra.staleAfterMin, 8);

  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  let posts = 0;
  try {
    const t = Date.parse('2027-01-04T04:00:00Z'); // Mon 09:30 IST
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') { posts++; return new Response(null, { status: 204 }); }
      if (String(url).includes('live-quotes.yml')) {
        return Response.json({ workflow_runs: [{ id: 10, status: 'queued', created_at: new Date(t - 60000).toISOString() }] });
      }
      return Response.json({ workflow_runs: [{ id: 11, status: 'completed', conclusion: 'success', created_at: new Date(t - 600000).toISOString() }] });
    };
    // Unset and empty DISPATCH_DRY_RUN default to dry-run (fail-safe: 0 POSTs)
    const drUnset = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat' });
    assert.equal(drUnset.dryRun, true);
    assert.equal(posts, 0);
    assert.equal(drUnset.results.find(r => r.workflow === 'intraday.yml').action, 'dry_run');
    const drEmpty = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: '' });
    assert.equal(drEmpty.dryRun, true);
    assert.equal(posts, 0);
    // Explicit DISPATCH_DRY_RUN='true' validates without dispatching
    const dr = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: 'true' });
    assert.equal(posts, 0);
    assert.equal(dr.results.find(r => r.workflow === 'intraday.yml').action, 'dry_run');

    // Explicit DISPATCH_DRY_RUN='false' dispatches intraday, skips live-quotes on overlap
    const r1 = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: 'false' });
    assert.equal(r1.results.find(r => r.workflow === 'live-quotes.yml').reason, 'ACTIVE_RUN_OVERLAP');
    assert.equal(r1.results.find(r => r.workflow === 'intraday.yml').action, 'dispatched');
    const postsAfter1 = posts;
    // Duplicate tick in same 5-min slot is deduped
    const r2 = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: 'false' });
    assert.equal(r2.results.find(r => r.workflow === 'intraday.yml').reason, 'SLOT_DEDUPED');
    assert.equal(posts, postsAfter1);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
});

test('Recent-run cooldown prevents back-to-back dispatches after a manual run', async () => {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  let posts = 0;
  try {
    const t = Date.parse('2027-01-04T04:00:00Z'); // Mon 09:30 IST
    globalThis.fetch = async (_url, init) => {
      if (init?.method === 'POST') { posts++; return new Response(null, { status: 204 }); }
      return Response.json({ workflow_runs: [{ id: 99, status: 'completed', conclusion: 'success', created_at: new Date(t - 90000).toISOString() }] }); // 1.5m ago
    };
    const r = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: 'false' });
    assert.equal(r.results.find(x => x.workflow === 'intraday.yml').reason, 'RECENT_RUN_COOLDOWN');
    assert.equal(r.results.find(x => x.workflow === 'live-quotes.yml').reason, 'RECENT_RUN_COOLDOWN');
    assert.equal(posts, 0);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
});

test('Bounded 1-retry on 503, missed-run recovery, and 401 CHECK_RUNS_FAILED webhook', async () => {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  let postAttempts = 0;
  let webhookHits = 0;
  try {
    const t = Date.parse('2027-01-04T03:55:00Z'); // Mon 09:25 IST (off live-quotes 15m grid)
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://hooks.example.com/')) { webhookHits++; return new Response('ok', { status: 200 }); }
      if (init?.method === 'POST') {
        postAttempts++;
        return postAttempts === 1 ? new Response('', { status: 503, headers: { 'Retry-After': '0' } }) : new Response(null, { status: 204 });
      }
      return Response.json({ workflow_runs: [{ id: 1, status: 'completed', conclusion: 'success', created_at: new Date(t - 40 * 60000).toISOString() }] });
    };
    const r = await runTick(t, { GH_DISPATCH_TOKEN: 'mock-pat', DISPATCH_DRY_RUN: 'false' });
    const lq = r.results.find(x => x.workflow === 'live-quotes.yml');
    assert.equal(lq.action, 'dispatched');
    assert.equal(lq.reason, 'MISSED_RUN_RECOVERY');
    assert.equal(lq.attempts, 2);

    // Now simulate expired PAT (401 on GET /runs)
    globalThis.caches = { default: makeMockCache() };
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://hooks.example.com/')) { webhookHits++; return new Response('ok', { status: 200 }); }
      return new Response('', { status: 401 });
    };
    const rAuth = await runTick(t, { GH_DISPATCH_TOKEN: 'expired-pat', INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/t1' });
    assert.equal(rAuth.results.find(x => x.workflow === 'intraday.yml').reason, 'CHECK_RUNS_FAILED');
    assert.ok(webhookHits >= 1);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
});

test('/status endpoint leaks zero tokens and reports 114 ticks/day (0.114% free tier)', async () => {
  const b = freeTierBudget();
  assert.equal(b.expectedWorkerTicksPerDay, 114);
  assert.equal(b.uniqueTimestampsPerDay, 112);
  assert.ok(b.cloudflareQuotaPct < 0.2);
  const res = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/status'), {
    GH_DISPATCH_TOKEN: 'SUPER_SECRET_NEVER_LEAK',
    INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/secret',
    DISPATCH_ENABLED: 'true',
  });
  assert.equal(res.status, 200);
  const txt = await res.text();
  assert.equal(txt.includes('SUPER_SECRET_NEVER_LEAK'), false);
  assert.equal(txt.includes('hooks.example.com/secret'), false);
  const json = JSON.parse(txt);
  assert.equal(json.tokenConfigured, true);
  assert.equal(json.webhookConfigured, true);
  assert.equal(json.dryRun, true);
  assert.equal(json.version, 'v5.5');
  assert.equal(json.separateFromDailyWorker, '6432b567 untouched');
  const postRes = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/status', { method: 'POST' }), {});
  assert.equal(postRes.status, 405);
});
