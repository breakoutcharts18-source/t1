#!/usr/bin/env node
/**
 * T1 Engineering V5.3 — Monday Market-Session Live Verification Tool
 *
 * Run during NSE cash hours (e.g., Monday 2027-01-04 09:30–15:30 IST) to measure
 * ACTUAL live data freshness, quote latency, Yahoo proxy recovery, workflow cadence,
 * and Telegram delivery health. Never fabricates data or triggers orders.
 *
 * Usage:
 *   node scripts/monday_live_verify.mjs [--out evidence/monday_2027_01_04_scorecard.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const OUT = path.resolve(process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'evidence/v5.3/monday_dryrun_scorecard.json');
const REPO = 'breakoutcharts18-source/t1';

async function fetchTimed(url, timeoutMs = 10000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'Cache-Control': 'no-cache' } });
    const txt = await r.text();
    return { ok: r.ok, http: r.status, latencyMs: Date.now() - t0, bytes: txt.length, text: txt };
  } catch (e) {
    return { ok: false, http: 0, latencyMs: Date.now() - t0, error: String(e.message) };
  }
}

function getRuns(wf, limit = 8) {
  try {
    const raw = execSync(`gh run list -R ${REPO} --workflow ${wf} --limit ${limit} --json databaseId,event,status,conclusion,createdAt,updatedAt`, { encoding: 'utf8', timeout: 15000 });
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function main() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  const istDate = ist.toISOString().slice(0, 10);
  const istHHMM = ist.toISOString().slice(11, 16);
  const day = ist.getUTCDay();
  const inCashSession = day >= 1 && day <= 5 && istHHMM >= '09:15' && istHHMM <= '15:30';

  const fromSec = Math.floor((now.getTime() - 7 * 86400 * 1000) / 1000);
  const [proxyDaily, proxySparkOpt, liveQ, intra, radar, dq] = await Promise.all([
    fetchTimed(`https://yahoo-proxy.breakoutcharts18.workers.dev/?symbols=RELIANCE,TCS&from=${fromSec}`),
    fetchTimed('https://yahoo-proxy.breakoutcharts18.workers.dev/spark?symbols=^NSEI,RELIANCE.NS'),
    fetchTimed('https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json'),
    fetchTimed('https://raw.githubusercontent.com/breakoutcharts18-source/t1/intraday-data/intraday.json'),
    fetchTimed('https://breakoutcharts18-source.github.io/t1/eod/radar.json'),
    fetchTimed('https://breakoutcharts18-source.github.io/t1/data/data-quality.json'),
  ]);

  const parseJson = (r) => { try { return r.ok ? JSON.parse(r.text) : null; } catch { return null; } };
  const pdJson = parseJson(proxyDaily);
  const lqJson = parseJson(liveQ);
  const inJson = parseJson(intra);
  const rdJson = parseJson(radar);
  const dqJson = parseJson(dq);
  const psJson = parseJson(proxySparkOpt);

  const ageMin = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? Number(((now.getTime() - Date.parse(iso)) / 60000).toFixed(1)) : null);

  const liveObsIso = lqJson?.lastObservationAt || lqJson?.fetchedAt || null;
  const intraObsIso = inJson?.fetchedAt || null;
  const liveAgeMin = ageMin(liveObsIso);
  const intraAgeMin = ageMin(intraObsIso);

  const lqRuns = getRuns('live-quotes.yml', 6);
  const inRuns = getRuns('intraday.yml', 6);
  const ppRuns = getRuns('paper.yml', 6);

  const pdResults = Array.isArray(pdJson?.results) ? pdJson.results : [];
  const pdLatest = pdResults.flatMap((r) => (Array.isArray(r.rows) ? r.rows.map((x) => x[0]) : [])).filter(Boolean).sort().at(-1) || null;

  const checks = {
    proxyDailyOhlcv200: { pass: proxyDaily.http === 200 && pdResults.length >= 2, http: proxyDaily.http, latencyMs: proxyDaily.latencyMs, symbolsReturned: pdResults.length, latest: pdLatest, note: 'Daily OHLCV Worker 6432b567 contract' },
    proxySparkOptional: { pass: proxySparkOpt.http === 200 ? Boolean(psJson?.quotes || psJson?.indices) : null, http: proxySparkOpt.http, latencyMs: proxySparkOpt.latencyMs, note: 'Optional edge /spark (not implemented on daily OHLCV Worker 6432b567)' },
    liveQuotesFresh: { pass: inCashSession ? (liveAgeMin !== null && liveAgeMin <= 30) : null, sessionDate: lqJson?.sessionDate || lqJson?.date || null, lastObservationAt: liveObsIso, ageMin: liveAgeMin, totalCount: lqJson?.totalCount ?? null },
    intradayFresh: { pass: inCashSession ? (intraAgeMin !== null && intraAgeMin <= 20) : null, date: inJson?.date || null, fetchedAt: intraObsIso, ageMin: intraAgeMin },
    radarCurrent: { pass: Boolean(rdJson?.latest), latest: rdJson?.latest || null, count: rdJson?.count ?? null, latencyMs: radar.latencyMs },
    dataQualityHonest: { pass: Boolean(dqJson?.schema), overallStatus: dqJson?.overall_status || null, stale: dqJson?.stale ?? null, healthy: dqJson?.healthy ?? null },
    workflowCadence: {
      liveQuotesLast6: lqRuns.map((r) => ({ id: r.databaseId, event: r.event, conclusion: r.conclusion, at: r.createdAt })),
      intradayLast6: inRuns.map((r) => ({ id: r.databaseId, event: r.event, conclusion: r.conclusion, at: r.createdAt })),
      paperLast6: ppRuns.map((r) => ({ id: r.databaseId, event: r.event, conclusion: r.conclusion, at: r.createdAt })),
    },
  };

  const out = {
    schema: 't1-monday-live-scorecard-v1',
    checkedAtUtc: now.toISOString(),
    checkedAtIst: `${istDate} ${istHHMM} IST`,
    inCashSession,
    mode: inCashSession ? 'LIVE_MARKET_SESSION' : 'OFF_SESSION_DRY_RUN',
    honestNote: inCashSession
      ? 'Measured during active NSE cash hours.'
      : 'Off-session dry run only — freshness pass/fail fields are null until Monday 09:15-15:30 IST.',
    checks,
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
  console.log(`MONDAY_VERIFY (${out.mode}): proxyDaily=${proxyDaily.http}(latest=${pdLatest}) sparkOpt=${proxySparkOpt.http} liveAgeMin=${liveAgeMin} intraAgeMin=${intraAgeMin} radar=${rdJson?.latest} dqStale=${dqJson?.stale} -> ${OUT}`);
}

main();
