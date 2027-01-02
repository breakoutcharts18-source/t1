/**
 * Breakout Charts T1 — Dedicated Autonomous Cron Dispatcher (Cloudflare Worker)
 * Worker name: `t1-cron-dispatch` (COMPLETELY SEPARATE from daily OHLCV Worker `6432b567`!)
 *
 * Purpose:
 *   Eliminate GitHub Actions UTC morning `schedule` omissions (03:45–10:30Z) without
 *   modifying existing `yahoo-proxy` Worker `6432b567`.
 *
 * Guarantees:
 *   - NSE 2026–2027 trading-calendar + special-session awareness (IST)
 *   - Emergency disable switch: `env.DISPATCH_ENABLED === 'false'` OR missing `GH_DISPATCH_TOKEN`
 *   - Least-privilege auth: fine-grained PAT with `Actions: Read and write` on `t1` only
 *   - Duplicate-run prevention: 5-min Cache API slot key + GitHub active-run overlap check
 *   - Missed-execution recovery: detects stale gaps during market hours and dispatches catch-up
 *   - Bounded retries: max 1 retry on 429/5xx respecting `Retry-After` (capped 2000ms)
 *   - Incident reporting: optional `env.INCIDENT_WEBHOOK_URL` on repeated dispatch failure (6h dedupe)
 *   - Secret-safe `/status` JSON: zero tokens, headers, or private account data exposed
 */

const NSE_HOLIDAYS = new Set([
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-05-28', '2026-06-26', '2026-08-15', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);
const NSE_SPECIAL_REGULAR = new Set(['2026-02-01']);
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const INCIDENT_COOLDOWN_SEC = 6 * 3600;

const SCHEDULE_RULES = [
  { workflow: 'live-quotes.yml', startMin: 9 * 60 + 15, endMin: 15 * 60 + 45, intervalMin: 15, staleAfterMin: 22, tradingOnly: true },
  { workflow: 'intraday.yml', startMin: 9 * 60 + 16, endMin: 15 * 60 + 35, intervalMin: 10, staleAfterMin: 16, tradingOnly: true },
  { workflow: 'eod-auto-sync.yml', startMin: 16 * 60 + 15, endMin: 23 * 60 + 30, intervalMin: 30, staleAfterMin: 45, tradingOnly: true },
  { workflow: 'ops-monitor.yml', startMin: 9 * 60 + 45, endMin: 19 * 60 + 15, intervalMin: 360, staleAfterMin: 0, tradingOnly: true },
];

function toIst(ms) {
  return new Date(ms + 5.5 * 3600 * 1000);
}

function isTradingDay(dateStr, dow) {
  if (NSE_SPECIAL_REGULAR.has(dateStr)) return true;
  if (dow === 0 || dow === 6 || NSE_HOLIDAYS.has(dateStr)) return false;
  return true;
}

function nextTradingSession(nowMs = Date.now()) {
  const ist = toIst(nowMs);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const todayStr = ist.toISOString().slice(0, 10);
  if (isTradingDay(todayStr, ist.getUTCDay()) && mins < 15 * 60 + 45) {
    return `${todayStr} ${mins < 9 * 60 + 15 ? '09:15' : String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0')} IST`;
  }
  for (let d = 1; d <= 10; d++) {
    const nextIst = toIst(nowMs + d * 86400 * 1000);
    const ds = nextIst.toISOString().slice(0, 10);
    if (isTradingDay(ds, nextIst.getUTCDay())) return `${ds} 09:15 IST`;
  }
  return 'unknown';
}

function freeTierBudget() {
  // Expected monthly ticks for */5 3-10 * * 1-5 (~96/day) + */30 10-18 * * 1-5 (~17/day) ≈ 113/day.
  const workerTicksPerDay = 113;
  const tradingDaysPerMonth = 22;
  const liveQuotesDispatchesPerDay = 27; // 09:15–15:45 IST / 15m
  const intradayDispatchesPerDay = 38;   // 09:16–15:35 IST / 10m
  const eodDispatchesPerDay = 15;        // 16:15–23:30 IST / 30m
  const opsDispatchesPerDay = 3;
  return {
    cloudflareFreeLimitPerDay: 100_000,
    expectedWorkerTicksPerDay: workerTicksPerDay,
    expectedWorkerTicksPerMonth: workerTicksPerDay * tradingDaysPerMonth,
    cloudflareQuotaPct: Number(((workerTicksPerDay / 100_000) * 100).toFixed(3)),
    githubActionsPublicRepoCost: '₹0 (standard runners free for public repos)',
    expectedDispatchesPerDay: {
      'live-quotes.yml': liveQuotesDispatchesPerDay,
      'intraday.yml': intradayDispatchesPerDay,
      'eod-auto-sync.yml': eodDispatchesPerDay,
      'ops-monitor.yml': opsDispatchesPerDay,
      total: liveQuotesDispatchesPerDay + intradayDispatchesPerDay + eodDispatchesPerDay + opsDispatchesPerDay,
    },
    caveat: 'GitHub workflow_dispatch does NOT guarantee immediate execution; observed off-session queue lag was 3s–61s.',
  };
}

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 't1-cron-dispatch/1.0',
    'Content-Type': 'application/json',
  };
}

function getCache() {
  return typeof caches !== 'undefined' && caches?.default ? caches.default : null;
}

async function sleepBounded(ms) {
  const capped = Math.min(2000, Math.max(0, ms));
  if (capped > 0) await new Promise(r => setTimeout(r, capped));
}

async function checkRecentRuns(repo, workflow, headers) {
  try {
    const resp = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?per_page=3`,
      { method: 'GET', headers, signal: AbortSignal.timeout(6000) },
    );
    if (!resp.ok) return { ok: false, active: false, lastCompletedMs: null, http: resp.status };
    const data = await resp.json();
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    const active = runs.some(r => ['queued', 'in_progress', 'waiting'].includes(r?.status));
    const latestTs = runs.length ? Date.parse(runs[0].created_at || '') : NaN;
    return {
      ok: true,
      active,
      activeRunId: runs.find(r => ['queued', 'in_progress', 'waiting'].includes(r?.status))?.id ?? null,
      lastCreatedMs: Number.isFinite(latestTs) ? latestTs : null,
      lastConclusion: runs[0]?.conclusion || null,
      http: resp.status,
    };
  } catch {
    return { ok: false, active: false, lastCreatedMs: null, http: 0 };
  }
}

async function dispatchWithRetry(repo, workflow, ref, headers) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ ref }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (resp.ok) return { ok: true, http: resp.status, attempts: attempt + 1 };
      if (!RETRY_STATUSES.has(resp.status) || attempt === 1) {
        return { ok: false, http: resp.status, attempts: attempt + 1 };
      }
      const ra = Number(resp.headers?.get?.('Retry-After'));
      await sleepBounded(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 250);
    } catch {
      if (attempt === 1) return { ok: false, http: 0, attempts: 2 };
      await sleepBounded(250);
    }
  }
  return { ok: false, http: 0, attempts: 2 };
}

async function reportIncident(env, summary) {
  const url = typeof env?.INCIDENT_WEBHOOK_URL === 'string' ? env.INCIDENT_WEBHOOK_URL.trim() : '';
  if (!url || !url.startsWith('https://')) return false;
  const cache = getCache();
  const key = cache ? new Request(`https://cron-dispatch.internal/incident/${encodeURIComponent(summary.workflow)}`, { method: 'GET' }) : null;
  if (key && await cache.match(key)) return false;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service: 't1-cron-dispatch', ...summary }),
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok && key) {
      await cache.put(key, new Response('1', { status: 200, headers: { 'Cache-Control': `public, max-age=${INCIDENT_COOLDOWN_SEC}` } }));
    }
    return resp.ok;
  } catch {
    return false;
  }
}

export async function runTick(nowMs, env) {
  const enabledFlag = String(env?.DISPATCH_ENABLED ?? 'true').toLowerCase() !== 'false';
  const token = typeof env?.GH_DISPATCH_TOKEN === 'string' ? env.GH_DISPATCH_TOKEN.trim() : '';
  if (!enabledFlag) return { skipped: true, reason: 'EMERGENCY_DISABLED', results: [] };
  if (!token) return { skipped: true, reason: 'MISSING_TOKEN', results: [] };

  const repo = env.GH_REPO || 'breakoutcharts18-source/t1';
  const ref = env.GH_REF || 'main';
  const ist = toIst(nowMs);
  const dateStr = ist.toISOString().slice(0, 10);
  const dow = ist.getUTCDay();
  if (!isTradingDay(dateStr, dow)) {
    return { skipped: true, reason: 'NON_TRADING_DAY', istDate: dateStr, nextSession: nextTradingSession(nowMs), results: [] };
  }

  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const slotKey = Math.floor(mins / 5);
  const cache = getCache();
  const headers = ghHeaders(token);
  const results = [];

  for (const rule of SCHEDULE_RULES) {
    if (mins < rule.startMin || mins > rule.endMin) continue;
    const onSchedule = (mins - rule.startMin) % rule.intervalMin < 5;
    const dedupeReq = cache ? new Request(`https://cron-dispatch.internal/${rule.workflow}/${dateStr}/${slotKey}`, { method: 'GET' }) : null;
    if (dedupeReq && await cache.match(dedupeReq)) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'SLOT_DEDUPED' });
      continue;
    }

    const recent = await checkRecentRuns(repo, rule.workflow, headers);
    if (recent.active) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'ACTIVE_RUN_OVERLAP', activeRunId: recent.activeRunId });
      continue;
    }

    const missedMin = recent.lastCreatedMs ? (nowMs - recent.lastCreatedMs) / 60000 : Infinity;
    const needsRecovery = rule.staleAfterMin > 0 && recent.ok && missedMin >= rule.staleAfterMin;
    if (!onSchedule && !needsRecovery) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'NOT_DUE', missedMin: Number.isFinite(missedMin) ? Number(missedMin.toFixed(1)) : null });
      continue;
    }

    const disp = await dispatchWithRetry(repo, rule.workflow, ref, headers);
    const reason = needsRecovery && !onSchedule ? 'MISSED_RUN_RECOVERY' : 'SCHEDULED_TICK';
    if (disp.ok && dedupeReq) {
      await cache.put(dedupeReq, new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } }));
    } else if (!disp.ok) {
      await reportIncident(env, { workflow: rule.workflow, reason: 'DISPATCH_FAILED', http: disp.http, at: new Date(nowMs).toISOString() });
    }
    results.push({ workflow: rule.workflow, action: disp.ok ? 'dispatched' : 'failed', reason, http: disp.http, attempts: disp.attempts });
  }

  return { skipped: false, istDate: dateStr, istHHMM: ist.toISOString().slice(11, 16), results };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    if (url.pathname === '/health' || url.pathname === '/status' || url.pathname === '/') {
      const nowMs = Date.now();
      const ist = toIst(nowMs);
      const dateStr = ist.toISOString().slice(0, 10);
      return new Response(JSON.stringify({
        ok: true,
        service: 't1-cron-dispatch',
        separateFromDailyWorker: '6432b567 untouched',
        enabled: String(env?.DISPATCH_ENABLED ?? 'true').toLowerCase() !== 'false',
        tokenConfigured: Boolean(typeof env?.GH_DISPATCH_TOKEN === 'string' && env.GH_DISPATCH_TOKEN.trim()),
        tradingDayToday: isTradingDay(dateStr, ist.getUTCDay()),
        istNow: `${dateStr} ${ist.toISOString().slice(11, 16)} IST`,
        nextScheduledSession: nextTradingSession(nowMs),
        rules: SCHEDULE_RULES,
        budget: freeTierBudget(),
      }, null, 2), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' },
    });
  },

  async scheduled(event, env, ctx) {
    const nowMs = Number.isFinite(event?.scheduledTime) ? event.scheduledTime : Date.now();
    const p = runTick(nowMs, env).catch(() => ({ skipped: true, reason: 'INTERNAL_ERROR' }));
    if (ctx?.waitUntil) ctx.waitUntil(p);
    else await p;
  },
};

export { isTradingDay, nextTradingSession, freeTierBudget };
