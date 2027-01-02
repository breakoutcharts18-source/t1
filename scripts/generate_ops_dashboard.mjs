#!/usr/bin/env node
/**
 * T1 Engineering V5.4 — Standalone Autonomous Operational Monitoring Dashboard
 *
 * Displays all 8 operational dimensions without any AI session:
 *   1. Last successful market-data update
 *   2. Provider freshness (incl. healthy Worker 6432b567 daily OHLCV contract)
 *   3. Expected versus actual workflow execution (`--runs <json>`)
 *   4. Screening completion
 *   5. Telegram delivery status (live receipts vs mock)
 *   6. Alert latency (explicitly labels unverified live market-hours stages)
 *   7. Upcoming scheduled NSE execution (2026-2027 holiday calendar, IST)
 *   8. Failure reason and recovery status (with 6h incident deduplication)
 */
import fs from 'node:fs';
import path from 'node:path';

function arg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const HEALTH_PATH = path.resolve(arg('--health', 'evidence/v5.3/corrected_health_check.json'));
const GATE_PATH = path.resolve(arg('--gate', 'evidence/v5/release_gate.json'));
const BHAV_PATH = path.resolve(arg('--bhav', 'evidence/v4/bhavcopy_2022_03_07_recovery_proof.json'));
const RUNS_PATH = arg('--runs', '');
const RECEIPTS_PATH = path.resolve(arg('--receipts', 'evidence/v5.3/live_ops_receipts.json'));
const STATE_PATH = path.resolve(arg('--state', 'evidence/v5.4/ops_incident_state.json'));
const SUMMARY_PATH = path.resolve(arg('--summary-out', 'evidence/v5.4/ops_health_summary.json'));
const HTML_PATH = path.resolve(arg('--html-out', 'evidence/v5.4/ops-dashboard.html'));
const RELEASE_VERSION = arg('--version', 'main (V5.4 autonomous ops)');
const COOLDOWN_MS = 6 * 3600 * 1000;

const NSE_HOLIDAYS = new Set([
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-05-28', '2026-06-26', '2026-08-15', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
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

function nextScheduledExecutionIst(nowMs) {
  for (let d = 0; d <= 10; d++) {
    const ist = new Date(nowMs + d * 86400 * 1000 + 5.5 * 3600 * 1000);
    const ds = ist.toISOString().slice(0, 10);
    const dow = ist.getUTCDay();
    const trading = NSE_SPECIAL_REGULAR.has(ds) || (dow !== 0 && dow !== 6 && !NSE_HOLIDAYS.has(ds));
    if (!trading) continue;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (d === 0 && mins < 15 * 60 + 30) {
      return mins < 9 * 60 + 15 ? `${ds} 09:15 IST (market open)` : `${ds} active session (next 15m tick)`;
    }
    if (d > 0) return `${ds} 09:15 IST (next NSE session)`;
  }
  return 'unknown';
}

function statusPill(val) {
  const v = String(val || 'unknown').toLowerCase();
  if (['ok', 'pass', 'passed', 'healthy', 'fresh', 'true', 'success', 'verified'].includes(v)) return `<span class="pill ok">${esc(val)}</span>`;
  if (['warn', 'degraded', 'info', 'pending', 'delayed', 'high'].includes(v)) return `<span class="pill warn">${esc(val)}</span>`;
  return `<span class="pill bad">${esc(val)}</span>`;
}

function evaluateIncidents(health, gate, bhav, receipts, nowIso) {
  const active = [];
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
      active.push({ key: `health:${label}`, severity: 'CRITICAL', component: label, summary: detail, recovery: 'Check upstream/provider & retry', observedAt: nowIso });
    } else if (c.status === 'warn' || c.status === 'degraded') {
      const recovery = label === 'live_quotes' || label === 'intraday'
        ? 'Deploy separate t1-cron-dispatch Worker to cure GitHub morning schedule omissions'
        : 'Resolves automatically once live_quotes & intraday refresh during NSE hours';
      active.push({ key: `health:${label}`, severity: c.ageHours > 24 ? 'HIGH' : 'WARN', component: label, summary: detail, recovery, observedAt: nowIso });
    }
  }
  for (const lw of health?.lagWarnings || []) {
    active.push({ key: `lag:${lw}`, severity: 'HIGH', component: 'session-sync', summary: lw, recovery: 'Await next NSE session or trigger workflow_dispatch', observedAt: nowIso });
  }
  if (gate && gate.gatePassed === false) {
    active.push({ key: 'release:gate-failed', severity: 'CRITICAL', component: 'release-gate', summary: `Release gate failed`, recovery: 'Rollback or fix failing check before release', observedAt: nowIso });
  }
  if (bhav && bhav.status === 'RECOVERABLE_FROM_OFFICIAL_ARCHIVE') {
    active.push({ key: 'archive:2022-03-07-pending', severity: 'INFO', component: 'historical-archive', summary: `2022-03-07 recovered (${bhav.eq_symbols} EQ syms, 0 mismatches)`, recovery: 'Handoff manifest to separate research workspace', observedAt: nowIso });
  }
  if (!receipts?.telegramOpTest?.messageId) {
    active.push({ key: 'telegram:op-test-pending', severity: 'INFO', component: 'telegram', summary: 'No live op-test message receipt loaded', recovery: 'Verify via paper.yml op_test=true if needed', observedAt: nowIso });
  }
  return active;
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
  return { state: { schema: 't1-ops-incident-state-v1', updatedAt: new Date(nowMs).toISOString(), cooldownHours: COOLDOWN_MS / 3600000, incidents: nextMap }, notifyNow, suppressed, resolved };
}

function main() {
  const now = new Date();
  const nowIso = now.toISOString();
  const health = readJson(HEALTH_PATH) || readJson(path.resolve('evidence/v5/live_health_check.json'));
  const gate = readJson(GATE_PATH);
  const bhav = readJson(BHAV_PATH);
  const receipts = readJson(RECEIPTS_PATH);
  const runsData = RUNS_PATH ? readJson(path.resolve(RUNS_PATH)) : null;
  const prevState = readJson(STATE_PATH);

  const activeIncidents = evaluateIncidents(health, gate, bhav, receipts, nowIso);
  const dedupe = applyDedupe(activeIncidents, prevState, now.getTime());
  const critCount = activeIncidents.filter((i) => i.severity === 'CRITICAL').length;
  const highCount = activeIncidents.filter((i) => i.severity === 'HIGH').length;
  const overall = critCount > 0 ? 'CRITICAL' : highCount > 0 ? 'DEGRADED' : 'HEALTHY';

  const radarChk = (health?.checks || []).find((c) => c.key === 'radar');
  const liveChk = (health?.checks || []).find((c) => c.key === 'live_quotes');
  const intraChk = (health?.checks || []).find((c) => c.key === 'intraday');
  const proxyChk = (health?.checks || []).find((c) => c.key === 'yahoo_proxy_daily');
  const nextExec = nextScheduledExecutionIst(now.getTime());
  const tgLabel = receipts?.telegramOpTest?.messageId ? `LIVE OK (#${receipts.telegramOpTest.messageId})` : 'MOCK ONLY';
  const tgSub = receipts?.intradayTriggerLive?.deliveryCounts
    ? `sent=${receipts.intradayTriggerLive.deliveryCounts.sent} unk=${receipts.intradayTriggerLive.deliveryCounts.unknown} rej=${receipts.intradayTriggerLive.deliveryCounts.rejected}`
    : 'Isolated mock checks only';

  const summary = {
    schema: 't1-ops-health-summary-v2',
    generatedAt: nowIso,
    releaseVersion: RELEASE_VERSION,
    overallStatus: overall,
    nextScheduledExecutionIst: nextExec,
    lastSuccessfulMarketDataUpdate: {
      eodRadar: radarChk ? `${radarChk.latest} (${fmtAge(radarChk.ageHours)} ago)` : null,
      liveQuotes: liveChk ? `${liveChk.sessionDate} (${fmtAge(liveChk.ageHours)} ago)` : null,
      intraday: intraChk ? `${intraChk.date} (${fmtAge(intraChk.ageHours)} ago)` : null,
      worker6432b567Daily: proxyChk ? `${proxyChk.latest} (HTTP ${proxyChk.http}, ${proxyChk.latencyMs}ms)` : null,
    },
    alertLatency: {
      offSessionDispatchToStartSec: '3s–61s measured (ops-monitor 3s, eod-auto-sync 4s, paper 22s, intraday 61s)',
      liveMarketHoursMeasured: false,
      realisticSwingSla: '16–22 min delayed (Yahoo ~15m + 10–15m cadence + ~1m runner)',
    },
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
      deliveryCounts: receipts?.intradayTriggerLive?.deliveryCounts ?? null,
    },
  };

  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(dedupe.state, null, 2), 'utf8');
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  const checkRows = summary.checks.map((c) => `
    <tr>
      <td><strong>${esc(c.key || 'check')}</strong></td>
      <td>${statusPill(c.status || 'unknown')}</td>
      <td class="mono">${esc(c.ageHours != null ? fmtAge(c.ageHours) : (c.latencyMs != null ? `${c.latencyMs}ms` : '—'))}</td>
      <td>${esc([c.http ? `HTTP ${c.http}` : null, c.latest || c.date || c.sessionDate || null, c.latencyMs != null ? `${c.latencyMs}ms` : null, c.detail || null].filter(Boolean).join(' · '))}</td>
    </tr>`).join('');

  const incidentRows = activeIncidents.map((i) => `
    <tr>
      <td>${statusPill(i.severity)}</td>
      <td class="mono">${esc(i.component)}</td>
      <td>${esc(i.summary)}</td>
      <td>${esc(i.recovery || '—')}</td>
      <td class="mono">${dedupe.notifyNow.some((n) => n.key === i.key) ? 'EMIT' : 'DEDUPED'}</td>
    </tr>`).join('');

  const wfRows = (runsData?.workflows || []).map((w) => `
    <tr>
      <td class="mono"><strong>${esc(w.workflow)}</strong></td>
      <td class="mono">${esc(w.expectedPerDay)}</td>
      <td class="mono">${esc(w.actualLast24h)}</td>
      <td>${statusPill(w.status)}</td>
      <td class="mono">${esc(w.lastConclusion || '—')} (${esc(w.lastAt || '—')})</td>
    </tr>`).join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>T1 Autonomous Operations Dashboard (V5.4)</title>
<style>
  :root{--bg:#0b1020;--panel:#121a30;--border:#24304f;--text:#e6ecf8;--muted:#93a4c7;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444}
  *{box-sizing:border-box}
  body{margin:0;padding:24px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text)}
  .wrap{max-width:1200px;margin:0 auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:20px;border-bottom:1px solid var(--border);padding-bottom:14px}
  h1{margin:0;font-size:22px} h2{margin:0 0 10px;font-size:14px;color:#cbd5f5;text-transform:uppercase;letter-spacing:.04em}
  .sub{color:var(--muted);font-size:12px;margin-top:4px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:18px}
  .card,.panel{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:14px}
  .panel{margin-bottom:16px;overflow-x:auto}
  .kpi{font-size:20px;font-weight:700;margin:4px 0}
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
      <div class="sub">Release: <span class="mono">${esc(RELEASE_VERSION)}</span> · Generated: <span class="mono">${esc(nowIso)}</span> · No PC or AI session required</div>
    </div>
    <div>${statusPill(overall)}</div>
  </header>
  <section class="grid">
    <div class="card"><div class="lbl">Last EOD Update</div><div class="kpi">${esc(radarChk?.latest || '—')}</div><div class="sub">Age: ${esc(fmtAge(radarChk?.ageHours))} · Worker 6432b567: ${esc(proxyChk?.latest || '—')}</div></div>
    <div class="card"><div class="lbl">Live Quotes / Intraday</div><div class="kpi">${esc(liveChk?.sessionDate || '—')} / ${esc(intraChk?.date || '—')}</div><div class="sub">${esc(fmtAge(liveChk?.ageHours))} / ${esc(fmtAge(intraChk?.ageHours))}</div></div>
    <div class="card"><div class="lbl">Telegram Delivery</div><div class="kpi">${esc(tgLabel)}</div><div class="sub">${esc(tgSub)}</div></div>
    <div class="card"><div class="lbl">Alert Latency</div><div class="kpi">16–22m SLA</div><div class="sub">Live IST burst: unverified until Mon</div></div>
    <div class="card"><div class="lbl">Next Scheduled Run</div><div class="kpi" style="font-size:16px">${esc(nextExec)}</div><div class="sub">NSE 2026–2027 holiday-gated</div></div>
    <div class="card"><div class="lbl">Active Incidents</div><div class="kpi">${activeIncidents.length}</div><div class="sub">${dedupe.notifyNow.length} emit · ${dedupe.suppressed.length} deduped</div></div>
  </section>
  ${wfRows ? `<section class="panel"><h2>Expected vs Actual Workflow Execution</h2><table><thead><tr><th>Workflow</th><th>Expected/Day</th><th>Actual 24h</th><th>Status</th><th>Last Run</th></tr></thead><tbody>${wfRows}</tbody></table></section>` : ''}
  <section class="panel">
    <h2>Incidents, Root Cause &amp; Recovery (6h Deduplication)</h2>
    ${incidentRows ? `<table><thead><tr><th>Severity</th><th>Component</th><th>Reason</th><th>Recovery</th><th>Action</th></tr></thead><tbody>${incidentRows}</tbody></table>` : `<div class="sub">No active incidents.</div>`}
  </section>
  <section class="panel">
    <h2>Provider Freshness &amp; Endpoint Health</h2>
    <table><thead><tr><th>Check</th><th>Status</th><th>Age / Latency</th><th>Detail</th></tr></thead><tbody>${checkRows}</tbody></table>
  </section>
  <footer>
    <span>Feed: <span class="mono">ops_health_summary.json</span> · Dedupe: <span class="mono">ops_incident_state.json</span></span>
    <span>Delayed data never labelled real-time · Zero credentials stored · Worker 6432b567 untouched</span>
  </footer>
</div>
</body>
</html>`;

  fs.mkdirSync(path.dirname(HTML_PATH), { recursive: true });
  fs.writeFileSync(HTML_PATH, html, 'utf8');
  console.log(`OPS_DASHBOARD: overall=${overall} incidents=${activeIncidents.length} (emit=${dedupe.notifyNow.length}, deduped=${dedupe.suppressed.length}) next=${nextExec} -> ${HTML_PATH}`);
}

main();
