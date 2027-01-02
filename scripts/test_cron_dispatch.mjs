import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { runTick, isTradingDay, nextTradingSession, freeTierBudget } from '../workers/t1-cron-dispatch/worker.js';

function installMockCaches() {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(req) { const hit = store.get(req.url); return hit ? hit.clone() : undefined; },
      async put(req, res) { store.set(req.url, res.clone()); },
    },
  };
  return store;
}

test('NSE trading calendar handles weekends, 2027 holidays, and 2026-02-01 special session', () => {
  assert.equal(isTradingDay('2026-02-01', 0), true);   // Budget Sunday special
  assert.equal(isTradingDay('2027-01-02', 6), false);  // Saturday
  assert.equal(isTradingDay('2027-01-04', 1), true);   // Monday regular
  assert.equal(isTradingDay('2027-01-26', 2), false);  // Republic Day
  assert.equal(nextTradingSession(Date.parse('2027-01-02T10:30:00Z')), '2027-01-04 09:15 IST');
});

test('Emergency disable switch and missing token are safe no-ops', async () => {
  installMockCaches();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(null, { status: 204 }); };
  const r1 = await runTick(Date.parse('2027-01-04T04:00:00Z'), { DISPATCH_ENABLED: 'false', GH_DISPATCH_TOKEN: 'tok' });
  assert.equal(r1.reason, 'EMERGENCY_DISABLED');
  const r2 = await runTick(Date.parse('2027-01-04T04:00:00Z'), {});
  assert.equal(r2.reason, 'MISSING_TOKEN');
  assert.equal(calls, 0);
});

test('Prevents overlap with active runs, deduplicates same 5-min slot, and recovers missed runs', async () => {
  installMockCaches();
  const dispatched = [];
  let liveActive = false;
  let lastIntradayAt = '2027-01-04T03:30:00Z'; // 30 min stale at 04:00Z -> triggers recovery!
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init?.method === 'POST' && u.includes('/dispatches')) {
      dispatched.push(u.split('/').at(-2));
      return new Response(null, { status: 204 });
    }
    if (u.includes('live-quotes.yml/runs')) {
      return Response.json({ workflow_runs: liveActive ? [{ id: 101, status: 'in_progress', created_at: '2027-01-04T03:59:00Z' }] : [{ id: 100, status: 'completed', conclusion: 'success', created_at: '2027-01-04T03:55:00Z' }] });
    }
    if (u.includes('intraday.yml/runs')) {
      return Response.json({ workflow_runs: [{ id: 200, status: 'completed', conclusion: 'success', created_at: lastIntradayAt }] });
    }
    return Response.json({ workflow_runs: [] });
  };

  // Monday 09:25 IST (03:55Z, 565 min): intraday off-schedule ((565-556)%10=9>=5) -> MUST fire MISSED_RUN_RECOVERY!
  const rRec = await runTick(Date.parse('2027-01-04T03:55:00Z'), { GH_DISPATCH_TOKEN: 'mock-pat' });
  assert.ok(rRec.results.some(x => x.workflow === 'intraday.yml' && x.action === 'dispatched' && x.reason === 'MISSED_RUN_RECOVERY'));
  // Monday 09:30 IST (04:00Z): live-quotes scheduled (onSchedule)
  const r1 = await runTick(Date.parse('2027-01-04T04:00:00Z'), { GH_DISPATCH_TOKEN: 'mock-pat' });
  assert.ok(r1.results.some(x => x.workflow === 'live-quotes.yml' && x.action === 'dispatched'));
  const firstCount = dispatched.length;

  // Duplicate fire in same 5-min slot -> completely deduped
  const r2 = await runTick(Date.parse('2027-01-04T04:00:00Z'), { GH_DISPATCH_TOKEN: 'mock-pat' });
  assert.equal(dispatched.length, firstCount);
  assert.ok(r2.results.every(x => x.reason === 'SLOT_DEDUPED'));

  // Next slot with active live-quotes run -> skipped for overlap!
  liveActive = true;
  lastIntradayAt = '2027-01-04T04:00:00Z';
  const r3 = await runTick(Date.parse('2027-01-04T04:05:00Z'), { GH_DISPATCH_TOKEN: 'mock-pat' });
  assert.ok(r3.results.some(x => x.workflow === 'live-quotes.yml' && x.reason === 'ACTIVE_RUN_OVERLAP'));
});

test('Retries 503 once and fires incident webhook with 6h dedupe on failure', async () => {
  installMockCaches();
  let postAttempts = 0;
  let webhookHits = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('hooks.example')) { webhookHits++; return new Response('ok', { status: 200 }); }
    if (init?.method === 'POST' && u.includes('/dispatches')) { postAttempts++; return new Response('err', { status: 503 }); }
    return Response.json({ workflow_runs: [{ id: 1, status: 'completed', conclusion: 'success', created_at: '2027-01-04T03:55:00Z' }] });
  };
  await runTick(Date.parse('2027-01-04T04:00:00Z'), { GH_DISPATCH_TOKEN: 'mock', INCIDENT_WEBHOOK_URL: 'https://hooks.example/alert' });
  assert.ok(postAttempts >= 2);
  assert.ok(webhookHits >= 1);
  const prevHits = webhookHits;
  // Next slot 5 min later: webhook deduped within 6h
  await runTick(Date.parse('2027-01-04T04:05:00Z'), { GH_DISPATCH_TOKEN: 'mock', INCIDENT_WEBHOOK_URL: 'https://hooks.example/alert' });
  assert.equal(webhookHits, prevHits);
});

test('/status exposes zero secrets and reports accurate free-tier budget math', async () => {
  const b = freeTierBudget();
  assert.ok(b.expectedWorkerTicksPerDay < b.cloudflareFreeLimitPerDay * 0.01);
  const res = await worker.fetch(new Request('https://t1-cron-dispatch.example/status'), { GH_DISPATCH_TOKEN: 'SUPER_SECRET_SHOULD_NOT_LEAK' });
  assert.equal(res.status, 200);
  const txt = await res.text();
  assert.doesNotMatch(txt, /SUPER_SECRET_SHOULD_NOT_LEAK/);
  const j = JSON.parse(txt);
  assert.equal(j.tokenConfigured, true);
  assert.equal(j.service, 't1-cron-dispatch');
  assert.equal(j.separateFromDailyWorker, '6432b567 untouched');
});
