#!/usr/bin/env node
/**
 * T1 Engineering V5.5 — Standalone Autonomous Operational Monitoring Dashboard
 *
 * Explicitly classifies operational state across 5 distinct categories:
 *   1. MARKET_CLOSED           — weekend, NSE holiday, or outside 09:15–15:30 IST (not stale panic)
 *   2. STALE_DATA              — market open (or EOD overdue) and quotes/intraday genuinely behind
 *   3. SCHEDULER_FAILURE       — workflow failures or missed trading-day scheduled executions
 *   4. INCOMPLETE_SCREENING    — partial universe coverage or corp-action adjustment exclusions
 *   5. ALERT_DELIVERY_FAILURE  — Telegram unknown/rejected deliveries or paused channel check
 *
 * Retains all 8 V5.4 dimensions + 6h incident deduplication + zero credentials + XSS escaping.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function arg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const HEALTH_PATH = path.resolve(arg('--health', 'evidence/v5.3/corrected_health_check.json'));
const GATE_PATH = path.resolve(arg('--gate', 'evidence/v5/release_gate.json'));
const BHAV_PATH = path.resolve(arg('--bhav', 'evidence/v4/bhavcopy_2022_03_07_recovery_proof.json'));
const RUNS_PATH = arg('--runs', '');
const COVERAGE_PATH = arg('--coverage', '');
const RECEIPTS_PATH = path.resolve(arg('--receipts', 'evidence/v5.3/live_ops_receipts.json'));
const STATE_PATH = path.resolve(arg('--state', 'evidence/v5.5/ops_incident_state.json'));
const SUMMARY_PATH = path.resolve(arg('--summary-out', 'evidence/v5.5/ops_health_summary.json'));
const HTML_PATH = path.resolve(arg('--html-out', 'evidence/v5.5/ops-dashboard.html'));
const RELEASE_VERSION = arg('--version', 'main (V5.5 autonomous ops)');
const NOW_OVERRIDE = arg('--now', '');
const COOLDOWN_MS = 6 * 3600 * 1000;

const NSE_HOLIDAYS = new Set([
  // Synced 1:1 with data/sebi-rules.json
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-05-28', '2026-06-26', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);
const NSE_SPECIAL_REGULAR = new Set(['2026-02-01']);

function readJson(p) {
  try {
    if (p && fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return null;
}

function esc(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function fmtAge(hours) {
  if (typeof hours !== 'number' || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d (${hours.toFixed(0)}h)`;
}

function marketClock(nowMs) {
  const ist = new Date(nowMs + 5.5 * 3600 * 1000);
  const dateStr = ist.toISOString().slice(0, 10);
  const dow = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const isTradingDay = NSE_SPECIAL_REGULAR.has(dateStr) || (dow !== 0 && dow !== 6 && !NSE_HOLIDAYS.has(dateStr));
  const isOpen = isTradingDay && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  let reason = 'NSE regular session OPEN';
  if (!isTradingDay) {
    reason = NSE_HOLIDAYS.has(dateStr) ? `NSE holiday (${dateStr})` : `Weekend (${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dow]})`;
  } else if (mins < 9 * 60 + 15) {
    reason = 'Pre-open (before 09:15 IST)';
  } else if (mins > 15 * 60 + 30) {
    reason = 'Post-close (after 15:30 IST)';
  }
  return { dateStr, istHHMM: ist.toISOString().slice(11, 16), dow, mins, isTradingDay, isOpen, reason };
}

function nextScheduledExecutionIst(nowMs) {
  for (let d = 0; d <= 10; d++) {
    const ist = new Date(nowMs + d * 86400 * 1000 + 5.5 * 3600 * 1000);
    const ds = ist.toISOString().slice(0, 10);
    const dow = ist.getUTCDay();
    const trading = NSE_SPECIAL_REGULAR.has(ds) || (dow !== 0 && dow !== 6 && !NSE_HOLIDAYS.has(ds));
    if (!trading) continue;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (d === 0 && mins < 15 * 60 + 30) {
      return mins < 9 * 60 + 15 ? `${ds} 09:15 IST (market open)` : `${ds} active session (next 5m tick)`;
    }
    if (d > 0) return `${ds} 09:15 IST (next NSE session)`;
  }
  return 'unknown';
}

function statusPill(val) {
  const v = String(val || 'unknown').toLowerCase();
  if (['ok', 'pass', 'passed', 'healthy', 'fresh', 'true', 'success', 'verified', 'open', 'complete'].includes(v)) return `<span class="pill ok">${esc(val)}</span>`;
  if (['warn', 'degraded', 'info', 'pending', 'delayed', 'high', 'market_closed', 'closed', 'partial_corp_action'].includes(v)) return `<span class="pill warn">${esc(val)}</span>`;
  return `<span class="pill bad">${esc(val)}</span>`;
}

function evaluateIncidents({ health, gate, bhav, receipts, runsData, coverage, clock, nowIso }) {
  const active = [];
  const taxonomy = {
    MARKET_CLOSED: { state: clock.isOpen ? 'OPEN' : 'MARKET_CLOSED', detail: clock.reason },
    STALE_DATA: { state: 'OK', detail: 'All required datasets within expected age' },
    SCHEDULER_FAILURE: { state: 'OK', detail: 'No failed or severely missed scheduled runs detected' },
    INCOMPLETE_SCREENING: { state: 'OK', detail: 'Eligible universe screened' },
    ALERT_DELIVERY_FAILURE: { state: 'OK', detail: 'No unknown or rejected Telegram receipts' },
  };

  if (!clock.isOpen) {
    active.push({
      key: 'market:closed',
      category: 'MARKET_CLOSED',
      severity: 'INFO',
      component: 'nse-session',
      summary: clock.reason,
      recovery: `No action needed; next session opens ${nextScheduledExecutionIst(Date.parse(nowIso))}`,
      observedAt: nowIso,
    });
  }

  // 1. Health checks -> STALE_DATA (distinguish genuine staleness vs market closure!)
  let staleHit = false;
  for (const c of health?.checks || []) {
    if (c.status === 'info' || c.optional === true) continue;
    const label = c.key || c.name || 'unknown';
    const detail = [
      c.http ? `HTTP ${c.http}` : null,
      c.latest || c.date || c.sessionDate ? `session=${c.latest || c.date || c.sessionDate}` : null,
      c.ageHours != null ? `age=${fmtAge(c.ageHours)}` : null,
      c.detail || null,
    ].filter(Boolean).join(' · ');

    if (c.status === 'fail' || c.status === 'error' || c.status === 'down' || c.status === 'stale') {
      staleHit = true;
      active.push({ key: `health:${label}`, category: 'STALE_DATA', severity: 'CRITICAL', component: label, summary: detail, recovery: 'Check upstream provider health & retry dispatch', observedAt: nowIso });
    } else if (c.status === 'warn' || c.status === 'degraded') {
      const isLiveIntra = label === 'live_quotes' || label === 'intraday';
      // Genuine stale data if market is open OR if observations are older than >24h on a weekday (or >48h live quotes even on Saturday = missed prior session!)
      const missedPriorSession = isLiveIntra && typeof c.ageHours === 'number' && c.ageHours > (clock.isOpen ? 0.5 : 48);
      if (clock.isOpen || missedPriorSession || label === 'data_quality') {
        staleHit = true;
        const sev = clock.isOpen ? 'CRITICAL' : 'HIGH';
        const recovery = isLiveIntra
          ? 'Deploy separate t1-cron-dispatch Worker to cure GitHub UTC morning schedule omissions'
          : 'Resolves automatically once live_quotes & intraday refresh during NSE hours';
        active.push({ key: `health:${label}`, category: 'STALE_DATA', severity: sev, component: label, summary: detail, recovery, observedAt: nowIso });
      }
    }
  }
  if (staleHit) {
    taxonomy.STALE_DATA = {
      state: clock.isOpen ? 'STALE_DATA' : 'DEGRADED',
      detail: clock.isOpen ? 'Live session data overdue' : 'Prior trading session data missed (market currently closed)',
    };
  }

  // 2. Scheduler failures / missed expected runs
  const schedIssues = [];
  for (const w of runsData?.workflows || []) {
    if (w.status === 'bad' || w.lastConclusion === 'failure') {
      schedIssues.push(`${w.workflow} failed (${w.lastAt || 'recent'})`);
      active.push({ key: `scheduler:fail:${w.workflow}`, category: 'SCHEDULER_FAILURE', severity: 'CRITICAL', component: w.workflow, summary: `Last run ${w.lastConclusion} at ${w.lastAt || 'unknown'}`, recovery: 'Inspect failed Actions run log and verify secrets/upstream', observedAt: nowIso });
    } else if (clock.isTradingDay && clock.mins >= 11 * 60 && ['live-quotes.yml', 'intraday.yml'].includes(w.workflow) && Number(w.actualLast24h) === 0) {
      schedIssues.push(`${w.workflow} 0 runs today`);
      active.push({ key: `scheduler:missed:${w.workflow}`, category: 'SCHEDULER_FAILURE', severity: 'CRITICAL', component: w.workflow, summary: `0 executions in last 24h on trading day (expected ${w.expectedPerDay})`, recovery: 'Activate t1-cron-dispatch Worker or trigger workflow_dispatch', observedAt: nowIso });
    } else if (w.status === 'warn' && Number(w.actualLast24h) < 1) {
      schedIssues.push(`${w.workflow} unavailable`);
    }
  }
  if (schedIssues.length) {
    taxonomy.SCHEDULER_FAILURE = { state: 'SCHEDULER_FAILURE', detail: schedIssues.join('; ') };
  }

  // 3. Incomplete screening coverage & corporate-action exclusions
  const screenNotes = [];
  let screenSeverity = null;
  if (coverage) {
    const intraRows = Number(coverage.intradayRows);
    const intraLevels = Number(coverage.intradayLevels);
    const intraUniv = Number(coverage.intradayUniverse);
    const radarCount = Number(coverage.radarCount);
    const radarEligible = Number(coverage.radarEligibleCount);
    const unresolvedEv = Number(coverage.unresolvedCorpActionEvents || 0);
    if (Number.isFinite(intraRows) && Number.isFinite(intraLevels) && intraLevels > 0 && intraRows < intraLevels) {
      screenSeverity = 'HIGH';
      const pct = ((intraRows / intraLevels) * 100).toFixed(1);
      screenNotes.push(`Intraday ${intraRows}/${intraLevels} eligible (${pct}%)`);
      active.push({ key: 'screening:intraday-incomplete', category: 'INCOMPLETE_SCREENING', severity: 'HIGH', component: 'intraday_feed', summary: `Only ${intraRows}/${intraLevels} eligible F&O stocks covered (${pct}%)`, recovery: 'Inspect Yahoo/Groww/NSE fallback logs in intraday.yml', observedAt: nowIso });
    }
    if (Number.isFinite(intraLevels) && Number.isFinite(intraUniv) && intraUniv > intraLevels) {
      const excl = intraUniv - intraLevels;
      screenNotes.push(`${excl} F&O held out (${intraLevels}/${intraUniv}) by corp-action guard`);
      active.push({ key: 'screening:fo-corp-action-excl', category: 'INCOMPLETE_SCREENING', severity: 'INFO', component: 'corp-action-guard', summary: `${excl} of ${intraUniv} F&O stocks excluded from intraday-levels.json (${unresolvedEv} unresolved corp-action events)`, recovery: 'Keep fail-closed guard active; resolve pending corporate actions in separate data task', observedAt: nowIso });
    }
    if (Number.isFinite(radarCount) && Number.isFinite(radarEligible) && radarCount > radarEligible) {
      screenNotes.push(`EOD ${radarEligible}/${radarCount} eligible`);
    }
  }
  if (screenNotes.length) {
    taxonomy.INCOMPLETE_SCREENING = {
      state: screenSeverity ? 'INCOMPLETE_SCREENING' : 'PARTIAL_CORP_ACTION',
      detail: screenNotes.join(' · '),
    };
  }

  // 4. Alert delivery health (Telegram receipts)
  const dc = receipts?.intradayTriggerLive?.deliveryCounts || receipts?.deliveryCounts || null;
  const unk = Number(dc?.unknown || 0);
  const rej = Number(dc?.rejected || 0);
  if (unk > 0 || rej > 0 || receipts?.channelError) {
    taxonomy.ALERT_DELIVERY_FAILURE = {
      state: 'ALERT_DELIVERY_FAILURE',
      detail: `unknown=${unk} rejected=${rej}${receipts?.channelError ? ` (${receipts.channelError})` : ''}`,
    };
    active.push({ key: 'telegram:delivery-error', category: 'ALERT_DELIVERY_FAILURE', severity: 'CRITICAL', component: 'telegram', summary: taxonomy.ALERT_DELIVERY_FAILURE.detail, recovery: 'Inspect private paper status before resending (never duplicate unknown receipts)', observedAt: nowIso });
  } else if (!receipts?.telegramOpTest?.messageId) {
    active.push({ key: 'telegram:op-test-pending', category: 'ALERT_DELIVERY_FAILURE', severity: 'INFO', component: 'telegram', summary: 'No live op-test message receipt loaded', recovery: 'Verify channel link via paper.yml op_test=true if needed', observedAt: nowIso });
  }

  // Legacy lagWarnings + release gate + historical bhavcopy
  for (const lw of health?.lagWarnings || []) {
    active.push({ key: `lag:${lw}`, category: 'STALE_DATA', severity: 'HIGH', component: 'session-sync', summary: lw, recovery: 'Await next NSE session or trigger workflow_dispatch', observedAt: nowIso });
  }
  if (gate && gate.gatePassed === false) {
    active.push({ key: 'release:gate-failed', category: 'SCHEDULER_FAILURE', severity: 'CRITICAL', component: 'release-gate', summary: 'Release gate failed', recovery: 'Rollback or fix failing check before release', observedAt: nowIso });
  }
  if (bhav && bhav.status === 'RECOVERABLE_FROM_OFFICIAL_ARCHIVE') {
    active.push({ key: 'archive:2022-03-07-pending', category: 'INCOMPLETE_SCREENING', severity: 'INFO', component: 'historical-archive', summary: `2022-03-07 recovered (${bhav.eq_symbols} EQ syms, 0 mismatches)`, recovery: 'Handoff manifest to separate research workspace', observedAt: nowIso });
  }

  return { active, taxonomy };
}

function applyDedupe(activeIncidents, prevState, nowMs) {
  const prevMap = prevState?.incidents || {};
  const nextMap = {};
  const notifyNow = [];
  const suppressed = [];
  for (const inc of activeIncidents) {
    const prev = prevMap[inc.key];
    const shouldNotify = !prev || prev.resolvedAt !== null || prev.severity !== inc.severity || nowMs - (prev.lastNotifiedMs || 0) >= COOLDOWN_MS;
    nextMap[inc.key] = { ...inc, firstSeenAt: prev?.firstSeenAt || inc.observedAt, lastSeenAt: inc.observedAt, lastNotifiedMs: shouldNotify ? nowMs : prev.lastNotifiedMs, occurrences: (prev?.occurrences || 0) + 1, resolvedAt: null };
    if (shouldNotify) notifyNow.push(inc); else suppressed.push(inc);
  }
  const resolved = [];
  for (const [key, prev] of Object.entries(prevMap)) {
    if (!nextMap[key] && !prev.resolvedAt) { resolved.push(key); nextMap[key] = { ...prev, resolvedAt: new Date(nowMs).toISOString() }; }
  }
  return { state: { schema: 't1-ops-incident-state-v2', updatedAt: new Date(nowMs).toISOString(), cooldownHours: COOLDOWN_MS / 3600000, incidents: nextMap }, notifyNow, suppressed, resolved };
}

export function buildDashboard(opts = {}) {
  const now = opts.nowMs ? new Date(opts.nowMs) : (NOW_OVERRIDE ? new Date(NOW_OVERRIDE) : new Date());
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const health = opts.health ?? (readJson(HEALTH_PATH) || readJson(path.resolve('evidence/v5/live_health_check.json')));
  const gate = opts.gate ?? readJson(GATE_PATH);
  const bhav = opts.bhav ?? readJson(BHAV_PATH);
  const receipts = opts.receipts ?? readJson(RECEIPTS_PATH);
  const runsData = opts.runsData ?? (RUNS_PATH ? readJson(path.resolve(RUNS_PATH)) : null);
  const coverage = opts.coverage ?? (COVERAGE_PATH ? readJson(path.resolve(COVERAGE_PATH)) : null);
  const prevState = opts.prevState ?? readJson(STATE_PATH);
  const clock = marketClock(nowMs);

  const { active: activeIncidents, taxonomy } = evaluateIncidents({ health, gate, bhav, receipts, runsData, coverage, clock, nowIso });
  const dedupe = applyDedupe(activeIncidents, prevState, nowMs);
  const critCount = activeIncidents.filter((i) => i.severity === 'CRITICAL').length;
  const highCount = activeIncidents.filter((i) => i.severity === 'HIGH').length;
  const overall = critCount > 0 ? 'CRITICAL' : highCount > 0 ? 'DEGRADED' : 'HEALTHY';

  const radarChk = (health?.checks || []).find((c) => c.key === 'radar');
  const liveChk = (health?.checks || []).find((c) => c.key === 'live_quotes');
  const intraChk = (health?.checks || []).find((c) => c.key === 'intraday');
  const proxyChk = (health?.checks || []).find((c) => c.key === 'yahoo_proxy_daily');
  const nextExec = nextScheduledExecutionIst(nowMs);
  const tgLabel = receipts?.telegramOpTest?.messageId ? `LIVE OK (#${receipts.telegramOpTest.messageId})` : 'MOCK ONLY';
  const dc = receipts?.intradayTriggerLive?.deliveryCounts || receipts?.deliveryCounts || null;
  const tgSub = dc ? `sent=${dc.sent} unk=${dc.unknown} rej=${dc.rejected}` : 'Isolated mock checks only';

  const summary = {
    schema: 't1-ops-health-summary-v3',
    generatedAt: nowIso,
    releaseVersion: opts.version || RELEASE_VERSION,
    overallStatus: overall,
    marketClock: clock,
    taxonomy,
    nextScheduledExecutionIst: nextExec,
    lastSuccessfulMarketDataUpdate: {
      eodRadar: radarChk ? `${radarChk.latest} (${fmtAge(radarChk.ageHours)} ago)` : null,
      liveQuotes: liveChk ? `${liveChk.sessionDate} (${fmtAge(liveChk.ageHours)} ago)` : null,
      intraday: intraChk ? `${intraChk.date} (${fmtAge(intraChk.ageHours)} ago)` : null,
      worker6432b567Daily: proxyChk ? `${proxyChk.latest} (HTTP ${proxyChk.http}, ${proxyChk.latencyMs}ms)` : null,
    },
    alertLatency: {
      yahooSparkHistoricalLagSec: 'p10=22s p50=40s p90=435s (n=1,856 on 2026-12-28)',
      offSessionDispatchToStartSec: '0s–61s measured (1 outlier push spike 834s on 2026-12-31)',
      pipelineEstimate5mCadence: '~3.5m median (40s Yahoo + 150s cadence + 18s runner + 2s chart)',
      liveMarketHoursVerified: false,
    },
    screeningCoverage: coverage || null,
    workflowExpectations: runsData || null,
    metrics: {
      releaseGatePassed: gate?.gatePassed ?? null,
      releaseGateScore: gate ? `${gate.passed ?? '?'}/${(gate.passed ?? 0) + (gate.failed ?? 0)}` : null,
      healthOverall: health?.overall ?? null,
      activeIncidentCount: activeIncidents.length,
      notificationsEmitted: dedupe.notifyNow.length,
      notificationsSuppressedByDedupe: dedupe.suppressed.length,
      resolvedSinceLastRun: dedupe.resolved.length,
    },
    checks: Array.isArray(health?.checks) ? health.checks : [],
    lagWarnings: Array.isArray(health?.lagWarnings) ? health.lagWarnings : [],
    incidents: activeIncidents,
    telegramStatus: {
      label: tgLabel,
      detail: tgSub,
      liveOpTestMessageId: receipts?.telegramOpTest?.messageId ?? null,
      deliveryCounts: dc,
    },
  };
  return { summary, state: dedupe.state, notifyNow: dedupe.notifyNow, suppressed: dedupe.suppressed, resolved: dedupe.resolved, radarChk, liveChk, intraChk, proxyChk, tgLabel, tgSub, nextExec };
}

function renderHtml(res) {
  const { summary, notifyNow, radarChk, liveChk, intraChk, proxyChk, tgLabel, tgSub, nextExec } = res;
  const taxCards = Object.entries(summary.taxonomy).map(([key, v]) => `
    <div class="card"><div class="lbl">${esc(key.replaceAll('_', ' '))}</div><div style="margin:6px 0">${statusPill(v.state)}</div><div class="sub">${esc(v.detail)}</div></div>`).join('');

  const checkRows = summary.checks.map((c) => `
    <tr>
      <td><strong>${esc(c.key || 'check')}</strong></td>
      <td>${statusPill(c.status || 'unknown')}</td>
      <td class="mono">${esc(c.ageHours != null ? fmtAge(c.ageHours) : (c.latencyMs != null ? `${c.latencyMs}ms` : '—'))}</td>
      <td>${esc([c.http ? `HTTP ${c.http}` : null, c.latest || c.date || c.sessionDate || null, c.latencyMs != null ? `${c.latencyMs}ms` : null, c.detail || null].filter(Boolean).join(' · '))}</td>
    </tr>`).join('');

  const incidentRows = summary.incidents.map((i) => `
    <tr>
      <td>${statusPill(i.severity)}</td>
      <td class="mono">${esc(i.category)}</td>
      <td class="mono">${esc(i.component)}</td>
      <td>${esc(i.summary)}</td>
      <td>${esc(i.recovery || '—')}</td>
      <td class="mono">${notifyNow.some((n) => n.key === i.key) ? 'EMIT' : 'DEDUPED'}</td>
    </tr>`).join('');

  const wfRows = (summary.workflowExpectations?.workflows || []).map((w) => `
    <tr>
      <td class="mono"><strong>${esc(w.workflow)}</strong></td>
      <td class="mono">${esc(w.expectedPerDay)}</td>
      <td class="mono">${esc(w.actualLast24h)}</td>
      <td>${statusPill(w.status)}</td>
      <td class="mono">${esc(w.lastConclusion || '—')} (${esc(w.lastAt || '—')})</td>
    </tr>`).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>T1 Autonomous Operations Dashboard (V5.5)</title>
<style>
  :root{--bg:#0b1020;--panel:#121a30;--border:#24304f;--text:#e6ecf8;--muted:#93a4c7;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444}
  *{box-sizing:border-box}
  body{margin:0;padding:24px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text)}
  .wrap{max-width:1240px;margin:0 auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:20px;border-bottom:1px solid var(--border);padding-bottom:14px}
  h1{margin:0;font-size:22px} h2{margin:0 0 10px;font-size:14px;color:#cbd5f5;text-transform:uppercase;letter-spacing:.04em}
  .sub{color:var(--muted);font-size:12px;margin-top:4px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:18px}
  .card,.panel{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:14px}
  .panel{margin-bottom:16px;overflow-x:auto}
  .kpi{font-size:19px;font-weight:700;margin:4px 0}
  .lbl{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}
  th{color:var(--muted);font-size:11px;text-transform:uppercase}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase}
  .pill.ok{background:rgba(34,197,94,.16);color:#4ade80;border:1px solid rgba(34,197,94,.35)}
  .pill.warn{background:rgba(245,158,11,.16);color:#fbbf24;border:1px solid rgba(245,158,11,.35)}
  .pill.bad{background:rgba(239,68,68,.16);color:#f87171;border:1px solid rgba(239,68,68,.35)}
  footer{color:var(--muted);font-size:11px;margin-top:16px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>T1 Autonomous Operations Dashboard</h1>
      <div class="sub">Release: <span class="mono">${esc(summary.releaseVersion)}</span> · Generated: <span class="mono">${esc(summary.generatedAt)}</span> · No PC or AI session required</div>
    </div>
    <div>${statusPill(summary.overallStatus)}</div>
  </header>
  <h2>5-Way Operational Classification</h2>
  <section class="grid">${taxCards}</section>
  <section class="grid">
    <div class="card"><div class="lbl">Last EOD Update</div><div class="kpi">${esc(radarChk?.latest || '—')}</div><div class="sub">Age: ${esc(fmtAge(radarChk?.ageHours))} · Worker 6432b567: ${esc(proxyChk?.latest || '—')}</div></div>
    <div class="card"><div class="lbl">Live Quotes / Intraday</div><div class="kpi">${esc(liveChk?.sessionDate || '—')} / ${esc(intraChk?.date || '—')}</div><div class="sub">${esc(fmtAge(liveChk?.ageHours))} / ${esc(fmtAge(intraChk?.ageHours))}</div></div>
    <div class="card"><div class="lbl">Telegram Delivery</div><div class="kpi">${esc(tgLabel)}</div><div class="sub">${esc(tgSub)}</div></div>
    <div class="card"><div class="lbl">Alert Latency (Est.)</div><div class="kpi">~3.5m @ 5m</div><div class="sub">Yahoo p50=40s (2026-12-28) · live Mon TBD</div></div>
    <div class="card"><div class="lbl">Next Scheduled Run</div><div class="kpi" style="font-size:15px">${esc(nextExec)}</div><div class="sub">NSE 2026–2027 holiday-gated</div></div>
    <div class="card"><div class="lbl">Active Incidents</div><div class="kpi">${summary.incidents.length}</div><div class="sub">${summary.metrics.notificationsEmitted} emit · ${summary.metrics.notificationsSuppressedByDedupe} deduped</div></div>
  </section>
  ${wfRows ? `<section class="panel"><h2>Expected vs Actual Workflow Execution</h2><table><thead><tr><th>Workflow</th><th>Expected/Day</th><th>Actual 24h</th><th>Status</th><th>Last Run</th></tr></thead><tbody>${wfRows}</tbody></table></section>` : ''}
  <section class="panel">
    <h2>Incidents, Category, Root Cause &amp; Recovery (6h Deduplication)</h2>
    ${incidentRows ? `<table><thead><tr><th>Severity</th><th>Category</th><th>Component</th><th>Reason</th><th>Recovery</th><th>Action</th></tr></thead><tbody>${incidentRows}</tbody></table>` : `<div class="sub">No active incidents.</div>`}
  </section>
  <section class="panel">
    <h2>Provider Freshness &amp; Endpoint Health</h2>
    <table><thead><tr><th>Check</th><th>Status</th><th>Age / Latency</th><th>Detail</th></tr></thead><tbody>${checkRows}</tbody></table>
  </section>
  <footer>
    <span>Feed: <span class="mono">ops_health_summary.json (v3)</span> · Dedupe: <span class="mono">ops_incident_state.json</span></span>
    <span>Delayed data never labelled real-time · Zero credentials stored · Worker 6432b567 untouched</span>
  </footer>
</div>
</body>
</html>`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const res = buildDashboard();
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(res.state, null, 2), 'utf8');
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(res.summary, null, 2), 'utf8');
  fs.mkdirSync(path.dirname(HTML_PATH), { recursive: true });
  fs.writeFileSync(HTML_PATH, renderHtml(res), 'utf8');
  console.log(`OPS_DASHBOARD: overall=${res.summary.overallStatus} market=${res.summary.taxonomy.MARKET_CLOSED.state} stale=${res.summary.taxonomy.STALE_DATA.state} sched=${res.summary.taxonomy.SCHEDULER_FAILURE.state} screen=${res.summary.taxonomy.INCOMPLETE_SCREENING.state} tg=${res.summary.taxonomy.ALERT_DELIVERY_FAILURE.state} incidents=${res.summary.incidents.length} (emit=${res.summary.metrics.notificationsEmitted}, deduped=${res.summary.metrics.notificationsSuppressedByDedupe}) -> ${HTML_PATH}`);
}
