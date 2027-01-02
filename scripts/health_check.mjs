#!/usr/bin/env node
// Automated operational health monitor for T1 public manifests and delayed quote feeds.
// Usage: node scripts/health_check.mjs [--live] [--json <path>] [--max-eod-age-hours 96] [--fail-on-degraded]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const live = args.includes('--live');
const failDegraded = args.includes('--fail-on-degraded');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : '';
const maxEodAgeH = args.includes('--max-eod-age-hours') ? Number(args[args.indexOf('--max-eod-age-hours') + 1]) : 96;

const sevenDaysAgoSec = Math.floor((Date.now() - 7 * 86400 * 1000) / 1000);
const ENDPOINTS = [
  {key: 'radar', url: 'https://breakoutcharts18-source.github.io/t1/eod/radar.json', maxBytes: 12_000_000},
  {key: 'swinglab', url: 'https://breakoutcharts18-source.github.io/t1/eod/swinglab.json', maxBytes: 12_000_000},
  {key: 'daily_picks', url: 'https://breakoutcharts18-source.github.io/t1/data/daily_picks.json', maxBytes: 4_000_000},
  {key: 'data_quality', url: 'https://breakoutcharts18-source.github.io/t1/data/data-quality.json', maxBytes: 1_000_000},
  {key: 'nse_health', url: 'https://breakoutcharts18-source.github.io/t1/nse-health.json', maxBytes: 500_000},
  {key: 'live_quotes', url: 'https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json', maxBytes: 4_000_000},
  {key: 'intraday', url: 'https://raw.githubusercontent.com/breakoutcharts18-source/t1/intraday-data/intraday.json', maxBytes: 4_000_000},
  {key: 'yahoo_proxy_daily', url: `https://yahoo-proxy.breakoutcharts18.workers.dev/?symbols=RELIANCE,TCS&from=${sevenDaysAgoSec}`, maxBytes: 250_000},
  {key: 'yahoo_proxy_spark_opt', url: 'https://yahoo-proxy.breakoutcharts18.workers.dev/spark?symbols=^NSEI,RELIANCE.NS', maxBytes: 50_000, optional: true},
];

const ageHours = iso => {
  const ms = Date.parse(iso || '');
  return Number.isFinite(ms) ? Number(((Date.now() - ms) / 3600000).toFixed(2)) : null;
};

async function fetchCheck(ep) {
  const t0 = Date.now();
  try {
    const res = await fetch(ep.url, {headers: {'User-Agent': 'T1-HealthCheck/1.0'}, signal: AbortSignal.timeout(15000)});
    const latencyMs = Date.now() - t0;
    const text = await res.text();
    if (!res.ok) {
      if (ep.optional) {
        return {key: ep.key, url: ep.url, status: 'info', optional: true, http: res.status, latencyMs, detail: 'Optional /spark route not deployed on daily OHLCV Worker 6432b567'};
      }
      return {key: ep.key, url: ep.url, status: 'fail', http: res.status, latencyMs, detail: text.slice(0, 120)};
    }
    if (text.length > ep.maxBytes) return {key: ep.key, url: ep.url, status: 'fail', http: res.status, latencyMs, detail: `oversize ${text.length}B`};
    const d = JSON.parse(text);
    const out = {key: ep.key, http: res.status, bytes: text.length, latencyMs, status: 'ok'};
    if (ep.key === 'radar') {
      out.latest = d.latest;
      out.count = d.count;
      out.version = d.version;
      out.adjustmentStatus = d.adjustment?.status || null;
      out.ageHours = ageHours(d.generatedAt);
      if (d.schema !== 1 || !d.latest || !d.count || (out.ageHours !== null && out.ageHours > maxEodAgeH)) out.status = 'degraded';
    } else if (ep.key === 'swinglab') {
      out.latest = d.lastDate;
      out.simOpenCount = d.simOpenCount;
      out.ageHours = ageHours(d.generatedAt);
      if (d.schema !== 1 || !d.lastDate) out.status = 'fail';
    } else if (ep.key === 'daily_picks') {
      out.latest = d.session_date;
      out.dataStatus = d.data_status;
      out.ageHours = ageHours(d.generated_at_utc);
      if (d.data_status !== 'FRESH') out.status = 'degraded';
    } else if (ep.key === 'data_quality') {
      out.overall = d.overall_status;
      out.healthy = d.healthy; out.partial = d.partial; out.stale = d.stale; out.unavailable = d.unavailable;
      out.hasLiveQuotes = !!d.datasets?.live_quotes;
      out.hasIntraday = !!d.datasets?.intraday_scans;
      if (!out.hasLiveQuotes || !out.hasIntraday || (d.stale || 0) > 0 || (d.unavailable || 0) > 0) out.status = 'degraded';
    } else if (ep.key === 'nse_health') {
      out.diagnosticVersion = d.diagnostic_version;
      out.latest = d.latest_session;
      out.sessions = d.available_sessions;
      out.ageHours = ageHours(d.checked_at_utc);
      if (d.status !== 'available') out.status = 'degraded';
    } else if (ep.key === 'live_quotes') {
      out.sessionDate = d.sessionDate;
      out.delayedMinutes = d.delayedMinutes || null;
      out.quotes = Object.keys(d.quotes || {}).length;
      out.ageHours = ageHours(d.lastObservationAt || d.fetchedAt);
      if (!d.sessionDate || (out.ageHours !== null && out.ageHours > 24)) out.status = 'degraded';
    } else if (ep.key === 'intraday') {
      out.date = d.date;
      out.rows = Object.keys(d.rows || {}).length;
      out.universe = d.universe;
      out.ageHours = ageHours(d.fetchedAt);
      if (!d.date || (out.ageHours !== null && out.ageHours > 24)) out.status = 'degraded';
    } else if (ep.key === 'yahoo_proxy_daily') {
      const results = Array.isArray(d.results) ? d.results : [];
      const rowDates = results.flatMap(r => (Array.isArray(r.rows) ? r.rows.map(row => row[0]) : [])).filter(Boolean).sort();
      out.symbolsReturned = results.length;
      out.latest = rowDates.at(-1) || null;
      out.acao = res.headers.get('access-control-allow-origin') || null;
      out.cacheControl = res.headers.get('cache-control') || null;
      out.detail = 'Daily OHLCV endpoint (does not serve intraday /spark or ^NSEI)';
      if (results.length < 1 || !out.latest) out.status = 'fail';
    } else if (ep.key === 'yahoo_proxy_spark_opt') {
      out.optional = true;
      out.updatedCount = d.updatedCount ?? null;
      if (!d.quotes && !d.indices) out.status = 'info';
    }
    return out;
  } catch (err) {
    if (ep.optional) return {key: ep.key, url: ep.url, status: 'info', optional: true, latencyMs: Date.now() - t0, detail: err.message};
    return {key: ep.key, url: ep.url, status: 'fail', latencyMs: Date.now() - t0, detail: err.message};
  }
}

async function main() {
  if (!live) {
    console.log('Usage: node scripts/health_check.mjs --live [--json out.json] [--fail-on-degraded]');
    return;
  }
  const results = await Promise.all(ENDPOINTS.map(fetchCheck));
  const radarLatest = results.find(r => r.key === 'radar')?.latest || '';
  const lagWarnings = [];
  for (const r of results) {
    if (['swinglab', 'daily_picks', 'nse_health'].includes(r.key) && radarLatest && r.latest && r.latest !== radarLatest) {
      lagWarnings.push(`${r.key} (${r.latest}) != radar (${radarLatest})`);
    }
    if (r.key === 'intraday' && radarLatest && r.date && r.date < radarLatest) {
      lagWarnings.push(`intraday (${r.date}) lags radar (${radarLatest})`);
    }
  }
  const failed = results.filter(r => r.status === 'fail').length;
  const degraded = results.filter(r => r.status === 'degraded').length;
  const report = {
    schema: 't1-health-check-v1',
    checkedAt: new Date().toISOString(),
    overall: failed > 0 ? 'fail' : (degraded > 0 || lagWarnings.length > 0 ? 'degraded' : 'ok'),
    failed,
    degraded,
    lagWarnings,
    checks: results,
  };
  if (jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(jsonOut)), {recursive: true});
    fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  }
  console.log(`T1 Health Check: ${report.overall.toUpperCase()} (ok=${results.length - failed - degraded}, degraded=${degraded}, fail=${failed})`);
  for (const r of results) {
    console.log(`  [${r.status.toUpperCase().padEnd(8)}] ${r.key.padEnd(14)} http=${r.http ?? '—'} ms=${r.latencyMs} ${r.latest || r.date || r.sessionDate || ''} ${r.ageHours != null ? `age=${r.ageHours}h` : ''} ${r.detail || ''}`.trimEnd());
  }
  if (lagWarnings.length) console.log('  LAG:', lagWarnings.join(' | '));
  if (failed > 0 && failDegraded) process.exitCode = 1;
  else if (degraded > 0 && failDegraded) process.exitCode = 2;
}

main();
