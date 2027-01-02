#!/usr/bin/env node
/**
 * T1 Engineering V4 — Isolated Private-Backend Staging Prototype
 *
 * Demonstrates strict separation between private computation/raw research outputs
 * and sanitized public read-only JSON projections served to the static frontend.
 *
 * Does NOT modify build_app.mjs, production workflows, or repo visibility.
 *
 * Usage:
 *   node scripts/private_backend_prototype.mjs [inputDir=/tmp/t1-v4-stage/eod] [outDir=/tmp/t1-v4-private-proto] [reportJson=evidence/v4/private_backend_prototype_report.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const INPUT_DIR = path.resolve(process.argv[2] || '/tmp/t1-v4-stage/eod');
const OUT_DIR = path.resolve(process.argv[3] || '/tmp/t1-v4-private-proto');
const REPORT_PATH = path.resolve(process.argv[4] || 'evidence/v4/private_backend_prototype_report.json');
const DAILY_PICKS_PATH = path.resolve('data/daily_picks.json');

const FORBIDDEN_KEYS = new Set([
  'SCORE_WEIGHTS',
  'SEV_WEIGHT',
  'DEFAULT_WEIGHTS',
  'weights',
  'weight',
  'contribution',
  'formula',
  'rules',
  'thresholds',
  'postureBands',
  'minimumAvailableWeight',
  'methodology',
  'lossBreakdown',
  'earlyFailComparison',
  'funnel',
  'profiles',
  'comboCurves',
  'rawMetrics',
  'subScores',
  'factorScores',
  'internal',
  'params',
  'dryRatio',
  'squeeze',
  'coil',
  'seed',
  'pull',
  'three',
]);

const FORBIDDEN_STRINGS = [
  'SCORE_WEIGHTS',
  'SEV_WEIGHT',
  'DEFAULT_WEIGHTS',
  'Share of sectors with average balanced RS',
  'Leading sectors count 1.0',
];

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  return { raw, data: JSON.parse(raw), bytes: Buffer.byteLength(raw) };
}

function scanForLeaks(obj, trail = '', hits = []) {
  if (obj === null || obj === undefined) return hits;
  if (typeof obj === 'string') {
    for (const pat of FORBIDDEN_STRINGS) {
      if (obj.includes(pat)) hits.push({ kind: 'string', path: trail, pattern: pat });
    }
    return hits;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      scanForLeaks(obj[i], `${trail}[${i}]`, hits);
    }
    return hits;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (FORBIDDEN_KEYS.has(k)) hits.push({ kind: 'key', path: trail ? `${trail}.${k}` : k, pattern: k });
      scanForLeaks(v, trail ? `${trail}.${k}` : k, hits);
    }
  }
  return hits;
}

function projectRadar(src) {
  const rows = (src.metrics || []).map((m) => ({
    symbol: m.symbol,
    date: m.date,
    close: m.close,
    n: m.n,
    name: m.name,
    industry: m.industry,
    excluded: Boolean(m.excluded),
    adjustmentStatus: m.adjustmentStatus ?? null,
    exclusionReason: m.exclusionReason ?? null,
    // Public display tags only — raw feature dictionaries (`swing`, `study`) stripped.
    setupTags: [
      m.swing?.held ? 'HELD' : null,
      m.swing?.cross ? 'CROSS' : null,
      m.study?.retest ? 'RETEST' : null,
      m.study?.failed ? 'FAILED_FLAG' : null,
    ].filter(Boolean),
  }));
  return {
    schema: 't1-public-radar-v1',
    version: src.version,
    latest: src.latest,
    generatedAt: src.generatedAt,
    adjusted: src.adjusted,
    count: rows.length,
    eligibleCount: src.eligibleCount ?? rows.filter((r) => !r.excluded).length,
    provenance: {
      official_refresh: Boolean(src.provenance?.official_refresh),
      history_sessions: src.provenance?.history_sessions ?? null,
      symbols_with_274_sessions: src.provenance?.symbols_with_274_sessions ?? null,
      latest_session: src.provenance?.latest_session ?? src.latest,
    },
    metrics: rows,
    equitySymbols: Array.isArray(src.equitySymbols) ? src.equitySymbols : [],
  };
}

function projectSwingLab(src) {
  const forming = (src.forming || []).map((x) => ({
    id: x.id,
    sym: x.sym,
    sector: x.sector,
    close: x.close,
    dist_pct: x.dist_pct,
    trigger: x.trigger,
    stop: x.stop,
    target: x.target,
    risk_pct: x.risk_pct,
    vol_need: x.vol_need,
    mkt_up: x.mkt_up,
  }));
  const signals = (src.signals || []).map((x) => ({
    id: x.id,
    sym: x.sym,
    sector: x.sector,
    close: x.close,
    trigger: x.trigger,
    stop: x.stop,
    target: x.target,
    risk_pct: x.risk_pct,
    vol_need: x.vol_need,
    mkt_up: x.mkt_up,
  }));
  const leaderboard = (src.leaderboard || []).map((r) => ({
    key: r.key,
    stratName: r.stratName,
    kind: r.kind,
    exitName: r.exitName,
    n: r.n,
    closedCount: r.closedCount,
    openCount: r.openCount,
    winPct: r.winPct,
    net: r.net,
    avgR: r.avgR,
    days: r.days,
    excess: r.excess,
    validationStatus: r.validationStatus,
    working: Boolean(r.working),
  }));
  return {
    schema: 't1-public-swinglab-v1',
    version: src.version,
    latest: src.latest,
    lastDate: src.lastDate,
    generatedAt: src.generatedAt,
    symbolsScanned: src.symbolsScanned,
    totalStrategies: src.totalStrategies,
    mktUpNow: src.mktUpNow,
    mktUpKnown: src.mktUpKnown,
    simOpenCount: src.simOpenCount,
    simOpenSyms: src.simOpenSyms || [],
    simCombo: src.simCombo,
    forming,
    signals,
    leaderboard,
    openTrades: (src.openTrades || []).map((t) => ({
      sym: t.sym,
      d_in: t.d_in,
      entry: t.entry,
      stop: t.stop,
      target: t.target,
      stratName: t.stratName,
    })),
    // Deliberately omitted: funnel, lossBreakdown, earlyFailComparison, profiles, comboCurves, closedTrades history.
  };
}

function projectMarketHealth(src) {
  return {
    schema: 't1-public-market-health-v1',
    latest: src.latest,
    version: src.version,
    generatedAt: src.generatedAt,
    market: src.market,
    healthScore: src.healthScore,
    exposurePosture: src.exposurePosture,
    exposureBias: src.exposureBias,
    confidence: src.confidence,
    confidenceReason: src.confidenceReason,
    // Public status summary only — exact weights, contributions, methodology, and postureBands stripped.
    componentStatuses: (src.components || []).map((c) => ({
      key: c.key,
      label: c.label,
      status: c.status,
      sourceDate: c.sourceDate,
    })),
    coverage: src.coverage,
    unavailableInputs: src.unavailableInputs,
  };
}

function projectDailyPicks(src) {
  const strip = (arr) =>
    (Array.isArray(arr) ? arr : []).map((x) => ({
      symbol: x.symbol || x.sym,
      setup: x.setup || x.pattern || null,
      status: x.status || x.stage || null,
      pivot: x.pivot ?? x.trigger ?? null,
      stop: x.stop ?? null,
      target: x.target ?? null,
      sector: x.sector ?? null,
    }));
  return {
    schema: 't1-public-daily-picks-v1',
    session_date: src.session_date,
    generated_at_utc: src.generated_at_utc,
    data_status: src.data_status,
    stale_warning: src.stale_warning ?? null,
    market_regime: typeof src.market_regime === 'string'
      ? src.market_regime
      : (src.market_regime?.regime || src.market_regime?.label || 'UNKNOWN'),
    technical_alpha: strip(src.technical_alpha),
    fundamental_alpha: strip(src.fundamental_alpha),
    high_confluence: strip(src.high_confluence),
    emerging_before_breakout: strip(src.emerging_before_breakout),
    disclaimer: src.disclaimer || 'Informational output only; not investment advice.',
  };
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const specs = [
    { name: 'radar', file: path.join(INPUT_DIR, 'radar.json'), out: 'public-radar.json', fn: projectRadar },
    { name: 'swinglab', file: path.join(INPUT_DIR, 'swinglab.json'), out: 'public-swinglab.json', fn: projectSwingLab },
    { name: 'market-health', file: path.join(INPUT_DIR, 'market-health.json'), out: 'public-market-health.json', fn: projectMarketHealth },
    { name: 'daily_picks', file: DAILY_PICKS_PATH, out: 'public-daily-picks.json', fn: projectDailyPicks },
  ];

  const artifacts = [];
  const manifest = { schema: 't1-public-projection-manifest-v1', generatedAt: new Date().toISOString(), files: {} };

  for (const spec of specs) {
    const loaded = readJsonIfExists(spec.file);
    if (!loaded) {
      artifacts.push({ name: spec.name, skipped: true, reason: `Missing ${spec.file}` });
      continue;
    }
    const sourceLeaks = scanForLeaks(loaded.data);
    const projected = spec.fn(loaded.data);
    const outText = JSON.stringify(projected);
    const outPath = path.join(OUT_DIR, spec.out);
    fs.writeFileSync(outPath, outText, 'utf8');
    const projectedLeaks = scanForLeaks(projected);

    const parity = {};
    if (spec.name === 'radar') {
      parity.symbolCountMatch = (loaded.data.metrics?.length || 0) === projected.metrics.length;
      parity.latestMatch = loaded.data.latest === projected.latest;
      parity.versionMatch = loaded.data.version === projected.version;
      parity.sourceRows = loaded.data.metrics?.length || 0;
      parity.projectedRows = projected.metrics.length;
    } else if (spec.name === 'swinglab') {
      parity.formingCountMatch = (loaded.data.forming?.length || 0) === projected.forming.length;
      parity.signalCountMatch = (loaded.data.signals?.length || 0) === projected.signals.length;
      parity.leaderboardCountMatch = (loaded.data.leaderboard?.length || 0) === projected.leaderboard.length;
      parity.openTradesCountMatch = (loaded.data.openTrades?.length || 0) === projected.openTrades.length;
      parity.latestMatch = loaded.data.latest === projected.latest;
    } else if (spec.name === 'market-health') {
      parity.scoreMatch = loaded.data.healthScore === projected.healthScore;
      parity.postureMatch = loaded.data.exposurePosture === projected.exposurePosture;
      parity.latestMatch = loaded.data.latest === projected.latest;
    } else if (spec.name === 'daily_picks') {
      parity.sessionMatch = loaded.data.session_date === projected.session_date;
      parity.emergingCountMatch = (loaded.data.emerging_before_breakout?.length || 0) === projected.emerging_before_breakout.length;
    }

    const parityOk = Object.values(parity).every((v) => typeof v !== 'boolean' || v === true);
    const outBytes = Buffer.byteLength(outText);
    const digest = sha256(outText);
    manifest.files[spec.out] = { bytes: outBytes, sha256: digest };

    artifacts.push({
      name: spec.name,
      sourceBytes: loaded.bytes,
      projectedBytes: outBytes,
      reductionPct: Number((((loaded.bytes - outBytes) / Math.max(1, loaded.bytes)) * 100).toFixed(1)),
      sourceLeakCount: sourceLeaks.length,
      sourceLeakSample: [...new Set(sourceLeaks.map((l) => l.pattern))].slice(0, 12),
      projectedLeakCount: projectedLeaks.length,
      projectedLeaks: projectedLeaks.slice(0, 10),
      parityOk,
      parity,
      sha256: digest,
    });
  }

  fs.writeFileSync(path.join(OUT_DIR, 'projection-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const active = artifacts.filter((a) => !a.skipped);
  const allParityOk = active.length > 0 && active.every((a) => a.parityOk);
  const zeroProjectedLeaks = active.every((a) => a.projectedLeakCount === 0);
  const report = {
    schema: 't1-private-backend-prototype-report-v1',
    generatedAt: new Date().toISOString(),
    inputDir: INPUT_DIR,
    outDir: OUT_DIR,
    totalSourceBytes: active.reduce((s, a) => s + a.sourceBytes, 0),
    totalProjectedBytes: active.reduce((s, a) => s + a.projectedBytes, 0),
    overallReductionPct: Number(
      (
        ((active.reduce((s, a) => s + a.sourceBytes, 0) - active.reduce((s, a) => s + a.projectedBytes, 0)) /
          Math.max(1, active.reduce((s, a) => s + a.sourceBytes, 0))) *
        100
      ).toFixed(1)
    ),
    allParityOk,
    zeroProjectedLeaks,
    gatePassed: allParityOk && zeroProjectedLeaks,
    artifacts,
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(
    `PRIVATE_BACKEND_PROTO: gatePassed=${report.gatePassed} parity=${allParityOk} leaks=0:${zeroProjectedLeaks} bytes=${report.totalSourceBytes}->${report.totalProjectedBytes} (-${report.overallReductionPct}%)`
  );
  for (const a of active) {
    console.log(
      `  ${a.name.padEnd(14)} ${a.sourceBytes} -> ${a.projectedBytes} B (-${a.reductionPct}%) | sourceLeaks=${a.sourceLeakCount} (${a.sourceLeakSample.join(',')}) | projLeaks=${a.projectedLeakCount} | parity=${a.parityOk}`
    );
  }
  if (!report.gatePassed) process.exit(1);
}

main();
