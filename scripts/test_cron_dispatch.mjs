import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { runTick, handleAuthCheck, resetAuthProbeState, isTradingDay, nextTradingSession, freeTierBudget, isSafeWebhookUrl, NSE_HOLIDAYS, SCHEDULE_RULES } from '../workers/t1-cron-dispatch/worker.js';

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
    AUTH_PROBE_KEY: 'SUPER_PROBE_KEY_NEVER_LEAK',
    INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/secret',
    DISPATCH_ENABLED: 'true',
  });
  assert.equal(res.status, 200);
  const txt = await res.text();
  assert.equal(txt.includes('SUPER_SECRET_NEVER_LEAK'), false);
  assert.equal(txt.includes('SUPER_PROBE_KEY_NEVER_LEAK'), false);
  assert.equal(txt.includes('hooks.example.com/secret'), false);
  const json = JSON.parse(txt);
  assert.equal(json.tokenConfigured, true);
  assert.equal(json.authProbeConfigured, true);
  assert.equal(json.webhookConfigured, true);
  assert.equal(json.dryRun, true);
  assert.equal(json.version, 'v5.6');
  assert.equal(json.separateFromDailyWorker, '6432b567 untouched');
  const postRes = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/status', { method: 'POST' }), {});
  assert.equal(postRes.status, 405);
});

test('/auth-check rejects missing credentials, invalid keys, query-string keys, bad repo, and POST with zero GitHub calls', async () => {
  resetAuthProbeState();
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return new Response('nope', { status: 500 }); };
    const t0 = Date.parse('2027-01-02T16:30:00Z');

    // Missing AUTH_PROBE_KEY -> 503
    const rMissingKey = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check'),
      { GH_DISPATCH_TOKEN: 'pat-1' },
      t0,
    );
    assert.equal(rMissingKey.status, 503);
    assert.equal((await rMissingKey.json()).error, 'AUTH_PROBE_NOT_CONFIGURED');

    // Missing / wrong header -> 401
    const rNoHdr = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check'),
      { AUTH_PROBE_KEY: 'probe-123456', GH_DISPATCH_TOKEN: 'pat-1' },
      t0,
    );
    assert.equal(rNoHdr.status, 401);

    const rWrong = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check', { headers: { 'X-Auth-Probe-Key': 'wrong-key' } }),
      { AUTH_PROBE_KEY: 'probe-123456', GH_DISPATCH_TOKEN: 'pat-1' },
      t0,
    );
    assert.equal(rWrong.status, 401);

    // Query-string key rejected -> 401
    const rQs = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check?key=probe-123456'),
      { AUTH_PROBE_KEY: 'probe-123456', GH_DISPATCH_TOKEN: 'pat-1' },
      t0,
    );
    assert.equal(rQs.status, 401);

    // Missing GH_DISPATCH_TOKEN -> 503
    const rNoPat = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check', { headers: { 'X-Auth-Probe-Key': 'probe-123456' } }),
      { AUTH_PROBE_KEY: 'probe-123456', GH_DISPATCH_TOKEN: '   ' },
      t0,
    );
    assert.equal(rNoPat.status, 503);
    assert.equal((await rNoPat.json()).error, 'MISSING_TOKEN');

    // Invalid GH_REPO -> 400
    const rBadRepo = await handleAuthCheck(
      new Request('https://t1-cron-dispatch.workers.dev/auth-check', { headers: { 'X-Auth-Probe-Key': 'probe-123456' } }),
      { AUTH_PROBE_KEY: 'probe-123456', GH_DISPATCH_TOKEN: 'pat-1', GH_REPO: '../evil/repo' },
      t0,
    );
    assert.equal(rBadRepo.status, 400);

    // Non-GET -> 405
    const rPost = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/auth-check', { method: 'POST' }), {
      AUTH_PROBE_KEY: 'probe-123456',
      GH_DISPATCH_TOKEN: 'pat-1',
    });
    assert.equal(rPost.status, 405);

    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
    resetAuthProbeState();
  }
});

test('/auth-check valid GET-only probe, sanitisation, 5m cache, expiry, PAT rotation, and zero dispatch side effects', async () => {
  resetAuthProbeState();
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  const requests = [];
  try {
    const t0 = Date.parse('2027-01-02T16:30:00Z');
    globalThis.fetch = async (url, init) => {
      requests.push({ url: String(url), method: init?.method || 'GET' });
      return new Response(JSON.stringify({ workflow_runs: [{ id: 1, private_secret: 'LEAK_CHECK_BODY' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const env = { AUTH_PROBE_KEY: 'valid-probe-key-123', GH_DISPATCH_TOKEN: 'SECRET_GH_PAT_VALUE' };
    const req = () => new Request('https://t1-cron-dispatch.workers.dev/auth-check', {
      headers: { 'X-Auth-Probe-Key': 'valid-probe-key-123' },
    });

    // First call hits GitHub GET ops-monitor.yml/runs?per_page=1 only
    const r1 = await handleAuthCheck(req(), env, t0);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('Cache-Control'), 'no-store');
    const txt1 = await r1.text();
    assert.equal(txt1.includes('SECRET_GH_PAT_VALUE'), false);
    assert.equal(txt1.includes('valid-probe-key-123'), false);
    assert.equal(txt1.includes('LEAK_CHECK_BODY'), false);
    assert.equal(txt1.includes('Authorization'), false);
    const j1 = JSON.parse(txt1);
    assert.equal(j1.ok, true);
    assert.equal(j1.status, 'authenticated');
    assert.equal(j1.githubHttp, 200);
    assert.equal(j1.workflow, 'ops-monitor.yml');
    assert.equal(j1.method, 'GET');
    assert.equal(j1.cached, false);
    assert.equal(j1.checkedAt, '2027-01-02T16:30:00.000Z');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].url, 'https://api.github.com/repos/breakoutcharts18-source/t1/actions/workflows/ops-monitor.yml/runs?per_page=1');

    // Second call within 5 min returns cached response with zero extra GitHub calls
    const r2 = await handleAuthCheck(req(), env, t0 + 60_000);
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.cached, true);
    assert.equal(requests.length, 1);

    // Rotating GH_DISPATCH_TOKEN busts cache cleanly without storing raw token
    const rRot = await handleAuthCheck(req(), { ...env, GH_DISPATCH_TOKEN: 'ROTATED_GH_PAT_VALUE' }, t0 + 120_000);
    assert.equal(rRot.status, 200);
    assert.equal((await rRot.json()).cached, false);
    assert.equal(requests.length, 2);

    // After 5 min window expires, refreshes upstream again
    const r3 = await handleAuthCheck(req(), env, t0 + 301_000);
    assert.equal(r3.status, 200);
    assert.equal((await r3.json()).cached, false);
    assert.equal(requests.length, 3);
    assert.equal(requests.some(x => x.method !== 'GET' || x.url.includes('/dispatches')), false);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
    resetAuthProbeState();
  }
});

test('/auth-check handles expired PAT (401/403), upstream 503, and enforces rate limits', async () => {
  resetAuthProbeState();
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = { default: makeMockCache() };
  let upstreamCalls = 0;
  try {
    const t0 = Date.parse('2027-01-02T16:40:00Z');
    globalThis.fetch = async () => {
      upstreamCalls++;
      return new Response(JSON.stringify({ message: 'Bad credentials SECRET_DETAIL' }), { status: 401 });
    };
    const env = { AUTH_PROBE_KEY: 'probe-key-xyz', GH_DISPATCH_TOKEN: 'expired-pat-123' };
    const req = (key = 'probe-key-xyz', ip = '203.0.113.10') => new Request('https://t1-cron-dispatch.workers.dev/auth-check', {
      headers: { 'X-Auth-Probe-Key': key, 'cf-connecting-ip': ip },
    });

    // Expired PAT returns 502 auth_failed with zero private body leakage
    const r1 = await handleAuthCheck(req(), env, t0);
    assert.equal(r1.status, 502);
    const txt = await r1.text();
    assert.equal(txt.includes('SECRET_DETAIL'), false);
    assert.equal(txt.includes('expired-pat-123'), false);
    const j1 = JSON.parse(txt);
    assert.equal(j1.ok, false);
    assert.equal(j1.status, 'auth_failed');
    assert.equal(j1.githubHttp, 401);
    assert.equal(j1.cached, false);

    // Calls 2..6 within 5 min hit cache (no extra upstream calls); call 7 hits 429 rate limit
    for (let i = 2; i <= 6; i++) {
      const ri = await handleAuthCheck(req(), env, t0 + i * 1000);
      assert.equal(ri.status, 502);
      assert.equal((await ri.json()).cached, true);
    }
    assert.equal(upstreamCalls, 1);

    const r7 = await handleAuthCheck(req(), env, t0 + 7000);
    assert.equal(r7.status, 429);
    assert.equal((await r7.json()).error, 'RATE_LIMITED');
    assert.ok(Number(r7.headers.get('Retry-After')) > 0);
    assert.equal(upstreamCalls, 1);

    // Invalid probe key brute-force lockout: 10 x 401, 11th -> 429
    for (let i = 1; i <= 10; i++) {
      const rf = await handleAuthCheck(req('bad-key', '198.51.100.7'), env, t0 + i * 500);
      assert.equal(rf.status, 401);
    }
    const rLocked = await handleAuthCheck(req('bad-key', '198.51.100.7'), env, t0 + 6000);
    assert.equal(rLocked.status, 429);
    assert.equal(upstreamCalls, 1);

    // Upstream 503 after window rollover -> upstream_error
    globalThis.fetch = async () => { upstreamCalls++; return new Response('down', { status: 503 }); };
    const r503 = await handleAuthCheck(req(), { ...env, GH_DISPATCH_TOKEN: 'other-pat' }, t0 + 305_000);
    assert.equal(r503.status, 502);
    assert.equal((await r503.json()).status, 'upstream_error');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
    resetAuthProbeState();
  }
});

test('scheduled() preserves trading-calendar gate and emits sanitised diagnostic logs', async () => {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const origLog = console.log;
  const logs = [];
  let posts = 0;
  let gets = 0;
  globalThis.caches = { default: makeMockCache() };
  console.log = (...args) => logs.push(args.join(' '));
  try {
    globalThis.fetch = async (_url, init) => {
      if (init?.method === 'POST') { posts++; return new Response(null, { status: 204 }); }
      gets++;
      return Response.json({ workflow_runs: [{ id: 5, status: 'completed', conclusion: 'success', created_at: '2027-01-04T03:00:00Z' }] });
    };

    // Saturday 2027-01-02: calendar gate skips BEFORE any GitHub request
    await worker.scheduled(
      { scheduledTime: Date.parse('2027-01-02T16:30:00Z') },
      { GH_DISPATCH_TOKEN: 'DO_NOT_LOG_PAT', AUTH_PROBE_KEY: 'DO_NOT_LOG_KEY', DISPATCH_DRY_RUN: 'true' },
      null,
    );
    assert.equal(gets, 0);
    assert.equal(posts, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].includes('DO_NOT_LOG_PAT'), false);
    assert.equal(logs[0].includes('DO_NOT_LOG_KEY'), false);
    const satLog = JSON.parse(logs[0]);
    assert.equal(satLog.skipped, true);
    assert.equal(satLog.reason, 'NON_TRADING_DAY');
    assert.equal(satLog.istDate, '2027-01-02');

    // Monday 2027-01-04 09:30 IST in dry-run: logs checkRunsHttp=200 with zero POSTs or secrets
    await worker.scheduled(
      { scheduledTime: Date.parse('2027-01-04T04:00:00Z') },
      { GH_DISPATCH_TOKEN: 'DO_NOT_LOG_PAT', DISPATCH_DRY_RUN: 'true' },
      null,
    );
    assert.equal(posts, 0);
    assert.ok(gets >= 1);
    assert.equal(logs.length, 2);
    assert.equal(logs[1].includes('DO_NOT_LOG_PAT'), false);
    const monLog = JSON.parse(logs[1]);
    assert.equal(monLog.dryRun, true);
    assert.equal(monLog.results.find(r => r.workflow === 'intraday.yml').checkRunsHttp, 200);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
    console.log = origLog;
  }
});
