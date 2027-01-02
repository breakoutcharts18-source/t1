/**
 * Breakout Charts T1 — Dedicated Autonomous Cron Dispatcher (Cloudflare Worker)
 * Worker name: `t1-cron-dispatch` (COMPLETELY SEPARATE from daily OHLCV Worker `6432b567`!)
 *
 * V5.6 Hardening:
 *   - Read-only `GET /auth-check` protected by encrypted `AUTH_PROBE_KEY` (header `X-Auth-Probe-Key`,
 *     SHA-256 constant-time comparison, never accepts query strings)
 *   - Probes `GH_DISPATCH_TOKEN` strictly via `GET` against `ops-monitor.yml/runs?per_page=1`
 *     without parsing/exposing GitHub response bodies, tokens, or request headers
 *   - 5-minute response cache (Cache API + bounded in-memory isolate fallback, keyed by repo + token hash)
 *   - Rate limiting for both valid probe calls (6 / 5m) and invalid key attempts (10 / 5m)
 *   - Sanitised JSON `console.log()` in `scheduled()` for future operational diagnostics
 *   - `DISPATCH_DRY_RUN` defaults to `"true"` (fail-safe; set `"false"` explicitly for live dispatches)
 *
 * V5.5 Hardening:
 *   - NSE 2026–2027 holiday calendar synced 1:1 with `data/sebi-rules.json` (NSE/CMTR/78111)
 *   - `intraday.yml` tightened to 5-min cadence (`intervalMin: 5`, `staleAfterMin: 8`) to align
 *     with `intraday.yml`'s own 5m design and prevent 3m/5m `screens.mjs` expiry
 *   - Safe `GH_REPO` / `GH_REF` validation + SSRF blocklist on `INCIDENT_WEBHOOK_URL`
 *   - `RECENT_RUN_COOLDOWN` guard prevents back-to-back dispatches after a manual run
 *   - Distinguishes `CHECK_RUNS_FAILED` (e.g. expired PAT 401/403) from `DISPATCH_FAILED`
 *   - Accurate free-tier budget math (`114 ticks/day` = `0.114%`, 112 unique timestamps/day)
 *   - Secret-safe `/status` JSON exposing zero tokens, headers, or private account data
 */

const NSE_HOLIDAYS = new Set([
  // Synced 1:1 with data/sebi-rules.json (trading_holidays_2026 + trading_holidays_2027)
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-05-28', '2026-06-26', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);
const NSE_SPECIAL_REGULAR = new Set(['2026-02-01']);
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const INCIDENT_COOLDOWN_SEC = 6 * 3600;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF_RE = /^[A-Za-z0-9._/-]{1,80}$/;

const AUTH_PROBE_WORKFLOW = 'ops-monitor.yml';
const AUTH_PROBE_CACHE_TTL_SEC = 300;
const AUTH_PROBE_WINDOW_MS = AUTH_PROBE_CACHE_TTL_SEC * 1000;
const AUTH_PROBE_MAX_VALID_PER_WINDOW = 6;
const AUTH_PROBE_MAX_FAILED_PER_WINDOW = 10;
const AUTH_PROBE_MEM_LIMIT = 100;
const authProbeCache = new Map();
const authProbeRateBuckets = new Map();

const SCHEDULE_RULES = [
  { workflow: 'live-quotes.yml', startMin: 9 * 60 + 15, endMin: 15 * 60 + 45, intervalMin: 15, staleAfterMin: 22, tradingOnly: true },
  { workflow: 'intraday.yml', startMin: 9 * 60 + 16, endMin: 15 * 60 + 35, intervalMin: 5, staleAfterMin: 8, tradingOnly: true },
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

function isSafeWebhookUrl(raw) {
  if (typeof raw !== 'string') return false;
  let u;
  try { u = new URL(raw.trim()); } catch { return false; }
  if (u.protocol !== 'https:' || !u.hostname) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]' || h.endsWith('.local') || h.endsWith('.internal')) return false;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h) || /^0\./.test(h)) return false;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return false;
  if (/^\[?(fc|fd|fe80)/i.test(h)) return false;
  return true;
}

function freeTierBudget() {
  // */5 3-10 * * 1-5 = 8h * 12 = 96 ticks/day; */30 10-18 * * 1-5 = 9h * 2 = 18 ticks/day.
  // 10:00Z and 10:30Z fire in both crons and are deduped by the 5-min Cache API slot key.
  const workerTicksPerDay = 114;
  const uniqueTimestampsPerDay = 112;
  const tradingDaysPerMonth = 22;
  const liveQuotesDispatchesPerDay = 27; // 09:15–15:45 IST / 15m
  const intradayDispatchesPerDay = 76;   // 09:16–15:35 IST / 5m
  const eodDispatchesPerDay = 15;        // 16:15–23:30 IST / 30m
  const opsDispatchesPerDay = 3;
  return {
    cloudflareFreeLimitPerDay: 100_000,
    expectedWorkerTicksPerDay: workerTicksPerDay,
    uniqueTimestampsPerDay,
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
    estimatedGithubApiCallsPerHourPeak: 32, // vs 5,000 req/hr authenticated PAT limit (0.64%)
    caveat: 'GitHub workflow_dispatch does NOT guarantee immediate execution; observed off-session queue lag was 0s–61s (1 outlier push spike 834s on 2026-12-31).',
  };
}

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 't1-cron-dispatch/1.1',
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
    if (!resp.ok) return { ok: false, active: false, lastCreatedMs: null, http: resp.status };
    const data = await resp.json();
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    const activeRun = runs.find(r => ['queued', 'in_progress', 'waiting'].includes(r?.status));
    const latestTs = runs.length ? Date.parse(runs[0].created_at || '') : NaN;
    return {
      ok: true,
      active: Boolean(activeRun),
      activeRunId: activeRun?.id ?? null,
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
  if (!isSafeWebhookUrl(url)) return false;
  const cache = getCache();
  const dedupePath = `${summary.workflow}/${summary.reason || 'ERROR'}`;
  const key = cache ? new Request(`https://cron-dispatch.internal/incident/${encodeURIComponent(dedupePath)}`, { method: 'GET' }) : null;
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
  const dryRun = String(env?.DISPATCH_DRY_RUN ?? 'true').toLowerCase() !== 'false';
  const token = typeof env?.GH_DISPATCH_TOKEN === 'string' ? env.GH_DISPATCH_TOKEN.trim() : '';
  if (!enabledFlag) return { skipped: true, reason: 'EMERGENCY_DISABLED', results: [] };
  if (!token) return { skipped: true, reason: 'MISSING_TOKEN', results: [] };

  const repo = String(env.GH_REPO || 'breakoutcharts18-source/t1').trim();
  const ref = String(env.GH_REF || 'main').trim();
  if (!REPO_RE.test(repo) || !REF_RE.test(ref) || ref.includes('..')) {
    return { skipped: true, reason: 'INVALID_REPO_OR_REF', results: [] };
  }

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
    if (!recent.ok && (recent.http === 401 || recent.http === 403)) {
      await reportIncident(env, { workflow: rule.workflow, reason: 'CHECK_RUNS_AUTH_FAILED', http: recent.http, at: new Date(nowMs).toISOString() });
      results.push({ workflow: rule.workflow, action: 'failed', reason: 'CHECK_RUNS_FAILED', http: recent.http });
      continue;
    }
    if (recent.active) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'ACTIVE_RUN_OVERLAP', activeRunId: recent.activeRunId });
      continue;
    }

    const missedMin = recent.lastCreatedMs ? (nowMs - recent.lastCreatedMs) / 60000 : Infinity;
    const minGapMin = Math.max(2, rule.intervalMin - 2);
    if (recent.ok && Number.isFinite(missedMin) && missedMin >= 0 && missedMin < minGapMin) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'RECENT_RUN_COOLDOWN', missedMin: Number(missedMin.toFixed(1)) });
      continue;
    }

    const needsRecovery = rule.staleAfterMin > 0 && recent.ok && missedMin >= rule.staleAfterMin;
    if (!onSchedule && !needsRecovery) {
      results.push({ workflow: rule.workflow, action: 'skipped', reason: 'NOT_DUE', missedMin: Number.isFinite(missedMin) ? Number(missedMin.toFixed(1)) : null });
      continue;
    }

    const reason = needsRecovery && !onSchedule ? 'MISSED_RUN_RECOVERY' : 'SCHEDULED_TICK';
    if (dryRun) {
      results.push({ workflow: rule.workflow, action: 'dry_run', reason, checkRunsHttp: recent.http });
      continue;
    }

    const disp = await dispatchWithRetry(repo, rule.workflow, ref, headers);
    if (disp.ok && dedupeReq) {
      await cache.put(dedupeReq, new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } }));
    } else if (!disp.ok) {
      await reportIncident(env, { workflow: rule.workflow, reason: 'DISPATCH_FAILED', http: disp.http, at: new Date(nowMs).toISOString() });
    }
    results.push({ workflow: rule.workflow, action: disp.ok ? 'dispatched' : 'failed', reason, http: disp.http, attempts: disp.attempts });
  }

  return { skipped: false, istDate: dateStr, istHHMM: ist.toISOString().slice(11, 16), dryRun, results };
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

async function sha256Bytes(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value))));
}

async function sha256Hex(value) {
  const bytes = await sha256Bytes(value);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function timingSafeKeyEqual(provided, expected) {
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function pruneMap(map, nowMs) {
  for (const [k, v] of map) {
    if (!v || v.expiresAt <= nowMs) map.delete(k);
  }
  while (map.size >= AUTH_PROBE_MEM_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function consumeRateLimit(bucketKey, maxHits, nowMs) {
  const cur = authProbeRateBuckets.get(bucketKey);
  if (!cur || nowMs >= cur.expiresAt) {
    pruneMap(authProbeRateBuckets, nowMs);
    authProbeRateBuckets.set(bucketKey, { count: 1, expiresAt: nowMs + AUTH_PROBE_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (cur.count >= maxHits) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((cur.expiresAt - nowMs) / 1000)) };
  }
  cur.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function isRateLimited(bucketKey, maxHits, nowMs) {
  const cur = authProbeRateBuckets.get(bucketKey);
  if (!cur || nowMs >= cur.expiresAt) return { limited: false, retryAfterSec: 0 };
  if (cur.count >= maxHits) {
    return { limited: true, retryAfterSec: Math.max(1, Math.ceil((cur.expiresAt - nowMs) / 1000)) };
  }
  return { limited: false, retryAfterSec: 0 };
}

async function readAuthProbeCache(cacheKey, nowMs) {
  const mem = authProbeCache.get(cacheKey);
  if (mem && mem.expiresAt > nowMs) return mem;
  if (mem) authProbeCache.delete(cacheKey);
  const cache = getCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(new Request(`https://cron-dispatch.internal/auth-check/${cacheKey}`, { method: 'GET' }));
    if (!hit) return null;
    const parsed = await hit.json();
    if (parsed && typeof parsed.expiresAt === 'number' && parsed.expiresAt > nowMs && parsed.payload) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

async function writeAuthProbeCache(cacheKey, entry, nowMs = Date.now()) {
  pruneMap(authProbeCache, nowMs);
  authProbeCache.set(cacheKey, entry);
  const cache = getCache();
  if (!cache) return;
  try {
    await cache.put(
      new Request(`https://cron-dispatch.internal/auth-check/${cacheKey}`, { method: 'GET' }),
      new Response(JSON.stringify(entry), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${AUTH_PROBE_CACHE_TTL_SEC}` },
      }),
    );
  } catch {
    // Best-effort Cache API write (no-op on *.workers.dev; in-memory fallback remains active)
  }
}

async function probeGithubAuth(repo, token, nowMs) {
  const checkedAt = new Date(nowMs).toISOString();
  try {
    const resp = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${AUTH_PROBE_WORKFLOW}/runs?per_page=1`,
      { method: 'GET', headers: ghHeaders(token), signal: AbortSignal.timeout(6000) },
    );
    // Discard body immediately — never parse, store, or return GitHub response payloads.
    if (resp?.body?.cancel) resp.body.cancel().catch(() => {});
    const http = Number.isInteger(resp?.status) ? resp.status : 0;
    if (http === 200) {
      return {
        httpStatus: 200,
        payload: { ok: true, status: 'authenticated', githubHttp: 200, workflow: AUTH_PROBE_WORKFLOW, method: 'GET', checkedAt },
      };
    }
    if (http === 401 || http === 403) {
      return {
        httpStatus: 502,
        payload: { ok: false, status: 'auth_failed', githubHttp: http, workflow: AUTH_PROBE_WORKFLOW, method: 'GET', checkedAt },
      };
    }
    return {
      httpStatus: 502,
      payload: { ok: false, status: 'upstream_error', githubHttp: http, workflow: AUTH_PROBE_WORKFLOW, method: 'GET', checkedAt },
    };
  } catch {
    return {
      httpStatus: 502,
      payload: { ok: false, status: 'upstream_error', githubHttp: 0, workflow: AUTH_PROBE_WORKFLOW, method: 'GET', checkedAt },
    };
  }
}

export async function handleAuthCheck(request, env, nowMs = Date.now()) {
  const configuredProbeKey = typeof env?.AUTH_PROBE_KEY === 'string' ? env.AUTH_PROBE_KEY.trim() : '';
  if (!configuredProbeKey) {
    return jsonResponse({ ok: false, error: 'AUTH_PROBE_NOT_CONFIGURED' }, 503);
  }

  const clientIp = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 64);
  const failBucketKey = `fail:${clientIp}`;
  const failStatus = isRateLimited(failBucketKey, AUTH_PROBE_MAX_FAILED_PER_WINDOW, nowMs);
  if (failStatus.limited) {
    return jsonResponse({ ok: false, error: 'RATE_LIMITED', retryAfterSec: failStatus.retryAfterSec }, 429, {
      'Retry-After': String(failStatus.retryAfterSec),
    });
  }

  const providedProbeKey = (request.headers.get('x-auth-probe-key') || '').trim();
  if (!providedProbeKey || !(await timingSafeKeyEqual(providedProbeKey, configuredProbeKey))) {
    const failed = consumeRateLimit(failBucketKey, AUTH_PROBE_MAX_FAILED_PER_WINDOW, nowMs);
    if (!failed.allowed) {
      return jsonResponse({ ok: false, error: 'RATE_LIMITED', retryAfterSec: failed.retryAfterSec }, 429, {
        'Retry-After': String(failed.retryAfterSec),
      });
    }
    return jsonResponse({ ok: false, error: 'UNAUTHORIZED' }, 401);
  }

  const validLimit = consumeRateLimit('valid:auth-check', AUTH_PROBE_MAX_VALID_PER_WINDOW, nowMs);
  if (!validLimit.allowed) {
    return jsonResponse({ ok: false, error: 'RATE_LIMITED', retryAfterSec: validLimit.retryAfterSec }, 429, {
      'Retry-After': String(validLimit.retryAfterSec),
    });
  }

  const token = typeof env?.GH_DISPATCH_TOKEN === 'string' ? env.GH_DISPATCH_TOKEN.trim() : '';
  if (!token) {
    return jsonResponse({ ok: false, error: 'MISSING_TOKEN' }, 503);
  }

  const repo = String(env?.GH_REPO || 'breakoutcharts18-source/t1').trim();
  if (!REPO_RE.test(repo)) {
    return jsonResponse({ ok: false, error: 'INVALID_REPO' }, 400);
  }

  // Key cache by repo + truncated one-way SHA-256 hash so PAT rotation invalidates automatically without storing token text.
  const tokenHashPrefix = (await sha256Hex(token)).slice(0, 12);
  const cacheKey = `${encodeURIComponent(repo)}-${tokenHashPrefix}`;
  const cached = await readAuthProbeCache(cacheKey, nowMs);
  if (cached) {
    return jsonResponse({ ...cached.payload, cached: true }, cached.httpStatus);
  }

  const result = await probeGithubAuth(repo, token, nowMs);
  await writeAuthProbeCache(cacheKey, {
    httpStatus: result.httpStatus,
    payload: result.payload,
    expiresAt: nowMs + AUTH_PROBE_WINDOW_MS,
  }, nowMs);
  return jsonResponse({ ...result.payload, cached: false }, result.httpStatus);
}

export function sanitizeRunSummary(res, nowMs) {
  return {
    service: 't1-cron-dispatch',
    event: 'scheduled',
    at: new Date(nowMs).toISOString(),
    skipped: Boolean(res?.skipped),
    reason: res?.reason || null,
    istDate: res?.istDate || null,
    istHHMM: res?.istHHMM || null,
    dryRun: typeof res?.dryRun === 'boolean' ? res.dryRun : null,
    results: Array.isArray(res?.results)
      ? res.results.map(r => ({
          workflow: r.workflow,
          action: r.action,
          reason: r.reason,
          ...(typeof r.http === 'number' ? { http: r.http } : {}),
          ...(typeof r.checkRunsHttp === 'number' ? { checkRunsHttp: r.checkRunsHttp } : {}),
          ...(typeof r.attempts === 'number' ? { attempts: r.attempts } : {}),
          ...(typeof r.missedMin === 'number' ? { missedMin: r.missedMin } : {}),
          ...(r.activeRunId != null ? { activeRunId: r.activeRunId } : {}),
        }))
      : [],
  };
}

export function resetAuthProbeState() {
  authProbeCache.clear();
  authProbeRateBuckets.clear();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }
    if (url.pathname === '/auth-check') {
      return handleAuthCheck(request, env);
    }
    if (url.pathname === '/health' || url.pathname === '/status' || url.pathname === '/') {
      const nowMs = Date.now();
      const ist = toIst(nowMs);
      const dateStr = ist.toISOString().slice(0, 10);
      return jsonResponse({
        ok: true,
        service: 't1-cron-dispatch',
        version: 'v5.6',
        separateFromDailyWorker: '6432b567 untouched',
        enabled: String(env?.DISPATCH_ENABLED ?? 'true').toLowerCase() !== 'false',
        dryRun: String(env?.DISPATCH_DRY_RUN ?? 'true').toLowerCase() !== 'false',
        tokenConfigured: Boolean(typeof env?.GH_DISPATCH_TOKEN === 'string' && env.GH_DISPATCH_TOKEN.trim()),
        authProbeConfigured: Boolean(typeof env?.AUTH_PROBE_KEY === 'string' && env.AUTH_PROBE_KEY.trim()),
        webhookConfigured: isSafeWebhookUrl(env?.INCIDENT_WEBHOOK_URL),
        tradingDayToday: isTradingDay(dateStr, ist.getUTCDay()),
        istNow: `${dateStr} ${ist.toISOString().slice(11, 16)} IST`,
        nextScheduledSession: nextTradingSession(nowMs),
        rules: SCHEDULE_RULES,
        budget: freeTierBudget(),
      }, 200);
    }
    return jsonResponse({ error: 'Not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    const nowMs = Number.isFinite(event?.scheduledTime) ? event.scheduledTime : Date.now();
    const p = runTick(nowMs, env)
      .then(res => {
        const summary = sanitizeRunSummary(res, nowMs);
        console.log(JSON.stringify(summary));
        return summary;
      })
      .catch(() => {
        const summary = sanitizeRunSummary({ skipped: true, reason: 'INTERNAL_ERROR', results: [] }, nowMs);
        console.log(JSON.stringify(summary));
        return summary;
      });
    if (ctx?.waitUntil) ctx.waitUntil(p);
    else await p;
  },
};

export { isTradingDay, nextTradingSession, freeTierBudget, isSafeWebhookUrl, NSE_HOLIDAYS, SCHEDULE_RULES };
