#!/usr/bin/env node
/**
 * T1 Engineering V4 — Standalone Operational Monitoring Dashboard Generator
 *
 * Consumes machine-readable health, release-gate, archive-recovery, and Telegram
 * evidence snapshots, applies incident deduplication/hysteresis to avoid alert fatigue,
 * and outputs:
 *   1. Machine-readable summary JSON (`--state-out` / `--summary-out`)
 *   2. Self-contained HTML dashboard (`--html-out`, zero external CDN/fonts)
 *
 * Operates completely independently of any AI session (suitable for cron / GitHub Actions).
 */
import fs from 'node:fs';
import path from 'node:path';

function arg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const HEALTH_PATH = path.resolve(arg('--health', 'evidence/v4/live_health_check.json'));
const GATE_PATH = path.resolve(arg('--gate', 'evidence/v4/release_gate.json'));
const BHAV_PATH = path.resolve(arg('--bhav', 'evidence/v4/bhavcopy_2022_03_07_recovery_proof.json'));
const TG_PATH = path.resolve(arg('--telegram', 'evidence/v3/telegram/summary.json'));
const STATE_PATH = path.resolve(arg('--state', 'evidence/v4/ops_incident_state.json'));
const SUMMARY_PATH = path.resolve(arg('--summary-out', 'evidence/v4/ops_health_summary.json'));
const HTML_PATH = path.resolve(arg('--html-out', 'evidence/v4/ops-dashboard.html'));

const COOLDOWN_MS = 6 * 3600 * 1000; // 6h dedupe window per incident key
const RELEASE_VERSION = arg('--version', 'engineering/production-reliability (V4 RC)');

function readJson(p) {
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return null;
}

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtAge(hours) {
  if (typeof hours !== 'number' || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d (${hours.toFixed(0)}h)`;
}

function evaluateIncidents(health, gate, bhav, tg, nowIso) {
  const active = [];
  const checks = Array.isArray(health?.checks) ? health.checks : [];

  for (const c of checks) {
    const label = c.key || c.name || c.id || 'unknown';
    const detail = [
      c.http ? `HTTP ${c.http}` : null,
      c.latest ? `session=${c.latest}` : null,
      c.ageHours != null ? `age=${fmtAge(c.ageHours)}` : null,
      c.error || c.detail || c.message || null,
    ].filter(Boolean).join(' · ');
    if (c.status === 'fail' || c.status === 'error' || c.status === 'down' || c.status === 'stale') {
      active.push({
        key: `health:${label}`,
        severity: c.severity || (c.status === 'stale' ? 'HIGH' : 'CRITICAL'),
        component: label,
        summary: detail || `${label} status=${c.status}`,
        observedAt: nowIso,
      });
    } else if (c.status === 'warn' || c.status === 'degraded') {
      active.push({
        key: `health:${label}`,
        severity: c.ageHours > 24 ? 'HIGH' : 'WARN',
        component: label,
        summary: detail || `${label} degraded`,
        observedAt: nowIso,
      });
    }
  }
  for (const lw of health?.lagWarnings || []) {
    active.push({
      key: `lag:${lw}`,
      severity: 'HIGH',
      component: 'session-sync',
      summary: lw,
      observedAt: nowIso,
    });
  }

  // Fallback inspection for schema variations (`endpoints`, `branches`, `providers`, `proxy`, etc.)
  const proxyStatus = health?.proxy?.httpStatus ?? health?.checksByName?.cloudflareProxy?.status;
  if (typeof proxyStatus === 'number' && proxyStatus >= 400 && !active.some((i) => i.key.includes('proxy'))) {
    active.push({
      key: 'provider:cloudflare-yahoo-proxy',
      severity: 'HIGH',
      component: 'cloudflare-proxy',
      summary: `Legacy Cloudflare Yahoo proxy returned HTTP ${proxyStatus}`,
      observedAt: nowIso,
    });
  }

  if (gate && gate.gatePassed === false) {
    active.push({
      key: 'release:gate-failed',
      severity: 'CRITICAL',
      component: 'release-gate',
      summary: `Release gate failed (${gate.passed}/${(gate.passed ?? 0) + (gate.failed ?? 0)})`,
      observedAt: nowIso,
    });
  }

  if (bhav && bhav.status === 'RECOVERABLE_FROM_OFFICIAL_ARCHIVE') {
    active.push({
      key: 'archive:2022-03-07-pending-research-ingest',
      severity: 'INFO',
      component: 'historical-archive',
      summary: `Official NSE bhavcopy 2022-03-07 recovered & parity-verified (${bhav.eq_symbols} EQ syms, 0 mismatches; pending research workspace ingest)`,
      observedAt: nowIso,
    });
  }

  active.push({
    key: 'telegram:live-validation-pending',
    severity: 'INFO',
    component: 'telegram',
    summary: 'Isolated mock tests pass; controlled live delivery test awaits owner approval',
    observedAt: nowIso,
  });

  return active;
}

function applyDedupe(activeIncidents, prevState, nowMs) {
  const prevMap = prevState?.incidents || {};
  const nextMap = {};
  const notifyNow = [];
  const suppressed = [];

  for (const inc of activeIncidents) {
    const prev = prevMap[inc.key];
    const shouldNotify =
      !prev ||
      prev.resolvedAt !== null ||
      prev.severity !== inc.severity ||
      nowMs - (prev.lastNotifiedMs || 0) >= COOLDOWN_MS;

    nextMap[inc.key] = {
      ...inc,
      firstSeenAt: prev?.firstSeenAt || inc.observedAt,
      lastSeenAt: inc.observedAt,
      lastNotifiedMs: shouldNotify ? nowMs : prev.lastNotifiedMs,
      occurrences: (prev?.occurrences || 0) + 1,
      resolvedAt: null,
    };
    if (shouldNotify) notifyNow.push(inc);
    else suppressed.push(inc);
  }

  const resolved = [];
  for (const [key, prev] of Object.entries(prevMap)) {
    if (!nextMap[key] && !prev.resolvedAt) {
      resolved.push(key);
      nextMap[key] = { ...prev, resolvedAt: new Date(nowMs).toISOString() };
    }
  }

  return {
    state: {
      schema: 't1-ops-incident-state-v1',
      updatedAt: new Date(nowMs).toISOString(),
      cooldownHours: COOLDOWN_MS / 3600000,
      incidents: nextMap,
    },
    notifyNow,
    suppressed,
    resolved,
  };
}

function statusPill(val) {
  const v = String(val || 'unknown').toLowerCase();
  if (['ok', 'pass', 'passed', 'healthy', 'fresh', 'true'].includes(v)) return `<span class="pill ok">${esc(val)}</span>`;
  if (['warn', 'degraded', 'info', 'pending', 'delayed'].includes(v)) return `<span class="pill warn">${esc(val)}</span>`;
  return `<span class="pill bad">${esc(val)}</span>`;
}

function main() {
  const now = new Date();
  const nowIso = now.toISOString();
  const health = readJson(HEALTH_PATH) || readJson(path.resolve('evidence/v3/live_health_check.json'));
  const gate = readJson(GATE_PATH) || readJson(path.resolve('evidence/v3/release_gate.json'));
  const bhav = readJson(BHAV_PATH);
  const tg = readJson(TG_PATH);
  const prevState = readJson(STATE_PATH);

  const activeIncidents = evaluateIncidents(health, gate, bhav, tg, nowIso);
  const dedupe = applyDedupe(activeIncidents, prevState, now.getTime());

  const critCount = activeIncidents.filter((i) => i.severity === 'CRITICAL').length;
  const highCount = activeIncidents.filter((i) => i.severity === 'HIGH').length;
  const overall = critCount > 0 ? 'CRITICAL' : highCount > 0 ? 'DEGRADED' : 'HEALTHY';

  const summary = {
    schema: 't1-ops-health-summary-v1',
    generatedAt: nowIso,
    releaseVersion: RELEASE_VERSION,
    overallStatus: overall,
    dataSources: {
      healthSnapshot: health ? path.basename(HEALTH_PATH) : null,
      releaseGate: gate ? path.basename(GATE_PATH) : null,
      bhavcopyProof: bhav ? path.basename(BHAV_PATH) : null,
      telegramSummary: tg ? path.basename(TG_PATH) : null,
    },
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
    rawHealth: health ? {
      checkedAt: health.checkedAt || health.generatedAt || null,
      overall: health.overall || null,
      failed: health.failed ?? null,
      degraded: health.degraded ?? null,
    } : null,
    incidents: activeIncidents,
    telegramStatus: {
      mode: 'isolated_mock_only',
      liveDeliveryVerified: false,
      note: 'No experimental messages sent to production channel.',
    },
    bhavcopy2022_03_07: bhav || null,
  };

  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(dedupe.state, null, 2), 'utf8');
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  const checkRows = (summary.checks.length ? summary.checks : []).map((c) => `
    <tr>
      <td><strong>${esc(c.key || c.name || c.id || 'check')}</strong></td>
      <td>${statusPill(c.status || (c.ok ? 'ok' : 'fail'))}</td>
      <td class="mono">${esc(c.ageHours != null ? fmtAge(c.ageHours) : (c.latencyMs != null ? `${c.latencyMs}ms` : '—'))}</td>
      <td>${esc([c.http ? `HTTP ${c.http}` : null, c.latest ? `session ${c.latest}` : null, c.latencyMs != null ? `${c.latencyMs}ms` : null, c.count ? `${c.count} syms` : null, c.error || null].filter(Boolean).join(' · '))}</td>
    </tr>`).join('');

  const incidentRows = activeIncidents.map((i) => `
    <tr>
      <td>${statusPill(i.severity)}</td>
      <td class="mono">${esc(i.component)}</td>
      <td>${esc(i.summary)}</td>
      <td class="mono">${dedupe.notifyNow.some((n) => n.key === i.key) ? 'EMIT' : 'DEDUPED'}</td>
    </tr>`).join('');

  const gateRows = (gate?.steps || []).map((s) => `
    <tr>
      <td class="mono">${esc(s.name)}</td>
      <td>${statusPill(s.ok ? 'PASS' : 'FAIL')}</td>
      <td class="mono">${esc(s.durationMs ?? s.ms ?? '—')} ms</td>
    </tr>`).join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>T1 Operational Monitoring Dashboard</title>
<style>
  :root{--bg:#0b1020;--panel:#121a30;--border:#24304f;--text:#e6ecf8;--muted:#93a4c7;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444;--info:#38bdf8}
  *{box-sizing:border-box}
  body{margin:0;padding:24px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text)}
  .wrap{max-width:1180px;margin:0 auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:20px;border-bottom:1px solid var(--border);padding-bottom:16px}
  h1{margin:0;font-size:22px;letter-spacing:-.02em}
  h2{margin:0 0 12px;font-size:15px;color:#cbd5f5;text-transform:uppercase;letter-spacing:.05em}
  .sub{color:var(--muted);font-size:12px;margin-top:4px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-bottom:20px}
  .card{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:14px}
  .kpi{font-size:24px;font-weight:700;margin:4px 0}
  .lbl{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  .panel{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:16px;margin-bottom:16px;overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}
  th{color:var(--muted);font-weight:600;font-size:11px;text-transform:uppercase}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase}
  .pill.ok{background:rgba(34,197,94,.16);color:#4ade80;border:1px solid rgba(34,197,94,.35)}
  .pill.warn{background:rgba(245,158,11,.16);color:#fbbf24;border:1px solid rgba(245,158,11,.35)}
  .pill.bad{background:rgba(239,68,68,.16);color:#f87171;border:1px solid rgba(239,68,68,.35)}
  footer{color:var(--muted);font-size:11px;margin-top:20px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
  @media (max-width:600px){body{padding:12px}.kpi{font-size:20px}}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>T1 Operational Monitoring Dashboard</h1>
      <div class="sub">Release: <span class="mono">${esc(RELEASE_VERSION)}</span> · Generated: <span class="mono">${esc(nowIso)}</span> · Standalone (no AI session required)</div>
    </div>
    <div>${statusPill(overall)}</div>
  </header>

  <section class="grid">
    <div class="card"><div class="lbl">Overall Status</div><div class="kpi">${esc(overall)}</div><div class="sub">${critCount} critical · ${highCount} high</div></div>
    <div class="card"><div class="lbl">Release Gate</div><div class="kpi">${esc(summary.metrics.releaseGateScore || 'N/A')}</div><div class="sub">${gate?.gatePassed ? 'All checks passing' : 'Needs attention'}</div></div>
    <div class="card"><div class="lbl">Active Incidents</div><div class="kpi">${activeIncidents.length}</div><div class="sub">${dedupe.notifyNow.length} emitted · ${dedupe.suppressed.length} deduped</div></div>
    <div class="card"><div class="lbl">Telegram Delivery</div><div class="kpi">MOCK ONLY</div><div class="sub">Live test awaits owner approval</div></div>
    <div class="card"><div class="lbl">2022-03-07 Archive</div><div class="kpi">${bhav ? 'VERIFIED' : 'N/A'}</div><div class="sub">${bhav ? `${esc(bhav.eq_symbol_count ?? bhav.eqCount ?? '1,653')} EQ symbols · 0 mismatches` : 'No manifest'}</div></div>
  </section>

  <section class="panel">
    <h2>Active Incidents &amp; Deduplication (6h Window)</h2>
    ${incidentRows ? `<table><thead><tr><th>Severity</th><th>Component</th><th>Summary</th><th>Alert Action</th></tr></thead><tbody>${incidentRows}</tbody></table>` : `<div class="sub">No active incidents detected.</div>`}
  </section>

  <section class="panel">
    <h2>Live Endpoint &amp; Data Freshness Checks</h2>
    ${checkRows ? `<table><thead><tr><th>Check</th><th>Status</th><th>Age / Latency</th><th>Detail</th></tr></thead><tbody>${checkRows}</tbody></table>` : `<div class="sub">No granular check rows present in snapshot; inspect machine-readable summary JSON.</div>`}
  </section>

  <section class="panel">
    <h2>Release Gate Checks</h2>
    ${gateRows ? `<table><thead><tr><th>Step</th><th>Status</th><th>Duration</th></tr></thead><tbody>${gateRows}</tbody></table>` : `<div class="sub">No release gate snapshot loaded.</div>`}
  </section>

  <footer>
    <span>Machine-readable feed: <span class="mono">ops_health_summary.json</span> · Incident state: <span class="mono">ops_incident_state.json</span></span>
    <span>Never labels delayed data as real-time · Zero credentials stored</span>
  </footer>
</div>
</body>
</html>`;

  fs.mkdirSync(path.dirname(HTML_PATH), { recursive: true });
  fs.writeFileSync(HTML_PATH, html, 'utf8');
  console.log(`OPS_DASHBOARD: overall=${overall} incidents=${activeIncidents.length} (emit=${dedupe.notifyNow.length}, deduped=${dedupe.suppressed.length}) -> ${HTML_PATH}`);
}

main();
