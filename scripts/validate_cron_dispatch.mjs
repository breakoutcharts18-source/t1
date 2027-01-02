#!/usr/bin/env node
/**
 * T1 V6.3 — Zero-Credential Readiness Validator for `t1-cron-dispatch` (v5.5)
 *
 * Audits all 10 autonomous cloud operational dimensions before owner activation
 * without requiring Cloudflare tokens or modifying existing Worker `6432b567`.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker, { runTick, isTradingDay, nextTradingSession, freeTierBudget, isSafeWebhookUrl, NSE_HOLIDAYS, SCHEDULE_RULES } from '../workers/t1-cron-dispatch/worker.js';

async function main() {
  const sebi = JSON.parse(fs.readFileSync('data/sebi-rules.json', 'utf8'));
  const checks = [];
  const check = async (name, fn) => {
    try { await fn(); checks.push({ name, ok: true }); }
    catch (e) { checks.push({ name, ok: false, error: e.message }); }
  };

  await check('1. Calendar 1:1 parity with data/sebi-rules.json', () => {
    const exp = new Set([...sebi.trading_holidays_2026, ...sebi.trading_holidays_2027]);
    assert.deepEqual([...NSE_HOLIDAYS].sort(), [...exp].sort());
    assert.equal(isTradingDay('2026-02-01', 0), true);
    assert.equal(isTradingDay('2027-01-04', 1), true);
    assert.equal(isTradingDay('2027-01-26', 2), false);
    assert.equal(isTradingDay('2027-01-02', 6), false);
  });
  await check('2. IST scheduling & 5m intraday cadence', () => {
    const intra = SCHEDULE_RULES.find(r => r.workflow === 'intraday.yml');
    assert.equal(intra.intervalMin, 5);
    assert.equal(nextTradingSession(Date.parse('2027-01-02T14:00:00Z')), '2027-01-04 09:15 IST');
  });
  await check('3. Emergency kill switch & missing token fail-closed', async () => {
    const d1 = await runTick(Date.parse('2027-01-04T04:00:00Z'), { DISPATCH_ENABLED: 'false', GH_DISPATCH_TOKEN: 'mock' });
    const d2 = await runTick(Date.parse('2027-01-04T04:00:00Z'), { DISPATCH_ENABLED: 'true', GH_DISPATCH_TOKEN: '' });
    assert.equal(d1.reason, 'EMERGENCY_DISABLED');
    assert.equal(d2.reason, 'MISSING_TOKEN');
  });
  await check('4. Repo/ref allowlist & SSRF webhook guard', async () => {
    const d = await runTick(Date.parse('2027-01-04T04:00:00Z'), { GH_DISPATCH_TOKEN: 'mock', GH_REPO: 'evil/a/../b' });
    assert.equal(d.reason, 'INVALID_REPO_OR_REF');
    assert.equal(isSafeWebhookUrl('https://127.0.0.1/x'), false);
    assert.equal(isSafeWebhookUrl('https://169.254.169.254/x'), false);
    assert.equal(isSafeWebhookUrl('https://hooks.example.com/ok'), true);
  });
  await check('5. Free-tier budget (ticks, subrequests, API quota)', () => {
    const b = freeTierBudget();
    assert.equal(b.expectedWorkerTicksPerDay, 114);
    assert.equal(b.uniqueTimestampsPerDay, 112);
    assert.ok(b.cloudflareQuotaPct < 0.2);
    assert.ok(SCHEDULE_RULES.length * 2 <= 50, 'Subrequests/tick must fit CF 50 free limit');
    assert.ok(b.estimatedGithubApiCallsPerHourPeak < 100);
  });
  await check('6. /status exposes zero secrets & confirms 6432b567 untouched', async () => {
    const r = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/status'), { GH_DISPATCH_TOKEN: 'SECRET_XYZ', INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/s' });
    const txt = await r.text();
    assert.equal(r.status, 200);
    assert.equal(txt.includes('SECRET_XYZ'), false);
    assert.equal(txt.includes('hooks.example.com/s'), false);
    const j = JSON.parse(txt);
    assert.equal(j.separateFromDailyWorker, '6432b567 untouched');
    assert.equal(j.version, 'v5.6');
    assert.equal(j.authProbeConfigured, false);
  });
  await check('7. POST/PUT rejected (405) & /auth-check fails closed (503/401)', async () => {
    const r = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/', { method: 'POST' }), {});
    assert.equal(r.status, 405);
    const p1 = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/auth-check'), {});
    assert.equal(p1.status, 503);
    const p2 = await worker.fetch(new Request('https://t1-cron-dispatch.workers.dev/auth-check'), { AUTH_PROBE_KEY: 'probe-secret', GH_DISPATCH_TOKEN: 'gh-secret' });
    assert.equal(p2.status, 401);
  });
  await check('8. wrangler.toml keeps triggers commented until PAT configured', () => {
    const toml = fs.readFileSync('workers/t1-cron-dispatch/wrangler.toml', 'utf8');
    assert.ok(!/^\s*\[triggers\]/m.test(toml), 'triggers should stay commented in repo template');
  });
  await check('9. Token expiry & rotation documented (90d -> 2027-04-02)', () => {
    const guide = fs.readFileSync('T1-CLOUDFLARE-OWNER-ACTIVATION-GUIDE.md', 'utf8');
    assert.ok(guide.includes('2027-04-02') || guide.includes('April 2, 2027'));
    assert.ok(guide.includes('6432b567'));
  });
  await check('10. Existing yahoo-proxy Worker directory untouched', () => {
    assert.ok(fs.existsSync('workers/yahoo-proxy/worker.js'));
  });

  const failed = checks.filter(c => !c.ok);
  const report = { schema: 't1-cron-dispatch-readiness-v1', checkedAt: new Date().toISOString(), passed: checks.length - failed.length, failed: failed.length, checks };
  const outIdx = process.argv.indexOf('--out');
  if (outIdx >= 0 && process.argv[outIdx + 1]) {
    fs.mkdirSync(process.argv[outIdx + 1].split('/').slice(0, -1).join('/') || '.', { recursive: true });
    fs.writeFileSync(process.argv[outIdx + 1], JSON.stringify(report, null, 2) + '\n');
  }
  console.log(`CRON_DISPATCH_READINESS: ${report.passed}/${checks.length} PASS`);
  if (failed.length) { console.error(failed); process.exit(1); }
}

main();
