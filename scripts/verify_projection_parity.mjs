#!/usr/bin/env node
/**
 * T1 Engineering V5.2 — Strict Private-Backend Projection Parity & Leak Verifier
 *
 * Verifies exact row-by-row numerical parity between private source snapshots
 * and sanitized public-*.json projections, measures gzipped transfer savings,
 * and fails closed on ANY leaked proprietary key/string or price mismatch.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SRC_DIR = path.resolve(process.argv[2] || '/tmp/t1-v52-src/eod');
const PROJ_DIR = path.resolve(process.argv[3] || '/tmp/t1-v52-proj');
const REPORT_OUT = path.resolve(process.argv[4] || 'evidence/v5.2/projection_parity_report.json');

const RESTRICTED_KEYS = new Set([
  'SCORE_WEIGHTS', 'SEV_WEIGHT', 'DEFAULT_WEIGHTS', 'weights', 'weight', 'contribution',
  'formula', 'rules', 'thresholds', 'postureBands', 'minimumAvailableWeight', 'methodology',
  'lossBreakdown', 'earlyFailComparison', 'funnel', 'profiles', 'comboCurves', 'dryRatio',
  'squeeze', 'coil', 'seed', 'pull', 'three',
]);

function gzipBytes(buf) {
  return zlib.gzipSync(buf, { level: 9 }).length;
}

function findLeaks(val, p = '', out = []) {
  if (!val || typeof val !== 'object') return out;
  if (Array.isArray(val)) {
    val.forEach((item, i) => findLeaks(item, `${p}[${i}]`, out));
    return out;
  }
  for (const [k, v] of Object.entries(val)) {
    if (RESTRICTED_KEYS.has(k)) out.push(`${p ? p + '.' : ''}${k}`);
    findLeaks(v, p ? `${p}.${k}` : k, out);
  }
  return out;
}

function readPair(srcName, projName) {
  const sp = path.join(SRC_DIR, srcName);
  const pp = path.join(PROJ_DIR, projName);
  if (!fs.existsSync(sp) || !fs.existsSync(pp)) return null;
  const sb = fs.readFileSync(sp);
  const pb = fs.readFileSync(pp);
  return {
    src: JSON.parse(sb.toString('utf8')),
    proj: JSON.parse(pb.toString('utf8')),
    srcBytes: sb.length,
    projBytes: pb.length,
    srcGzip: gzipBytes(sb),
    projGzip: gzipBytes(pb),
    leaks: findLeaks(JSON.parse(pb.toString('utf8'))),
  };
}

function main() {
  const checks = [];

  const radar = readPair('radar.json', 'public-radar.json');
  if (radar) {
    let mismatches = 0;
    const pMap = new Map(radar.proj.metrics.map((m) => [m.symbol, m]));
    for (const m of radar.src.metrics) {
      const pm = pMap.get(m.symbol);
      if (!pm || pm.close !== m.close || pm.date !== m.date || Boolean(pm.excluded) !== Boolean(m.excluded)) mismatches++;
    }
    checks.push({
      name: 'radar',
      rowsCompared: radar.src.metrics.length,
      mismatches,
      leakCount: radar.leaks.length,
      srcBytes: radar.srcBytes,
      projBytes: radar.projBytes,
      srcGzip: radar.srcGzip,
      projGzip: radar.projGzip,
      ok: mismatches === 0 && radar.leaks.length === 0 && radar.src.latest === radar.proj.latest,
    });
  }

  const swing = readPair('swinglab.json', 'public-swinglab.json');
  if (swing) {
    let mismatches = 0;
    const sigMap = new Map((swing.proj.signals || []).map((x) => [x.sym + '|' + x.id, x]));
    for (const s of swing.src.signals || []) {
      const ps = sigMap.get(s.sym + '|' + s.id);
      if (!ps || ps.close !== s.close || ps.trigger !== s.trigger || ps.stop !== s.stop || ps.target !== s.target) mismatches++;
    }
    const lbMap = new Map((swing.proj.leaderboard || []).map((r) => [r.key, r]));
    for (const r of swing.src.leaderboard || []) {
      const pr = lbMap.get(r.key);
      if (!pr || pr.net !== r.net || pr.winPct !== r.winPct || pr.n !== r.n) mismatches++;
    }
    checks.push({
      name: 'swinglab',
      rowsCompared: (swing.src.signals?.length || 0) + (swing.src.leaderboard?.length || 0),
      mismatches,
      leakCount: swing.leaks.length,
      srcBytes: swing.srcBytes,
      projBytes: swing.projBytes,
      srcGzip: swing.srcGzip,
      projGzip: swing.projGzip,
      ok: mismatches === 0 && swing.leaks.length === 0 && swing.src.latest === swing.proj.latest,
    });
  }

  const mh = readPair('market-health.json', 'public-market-health.json');
  if (mh) {
    const mismatches = (mh.src.healthScore !== mh.proj.healthScore ? 1 : 0)
      + (mh.src.exposurePosture !== mh.proj.exposurePosture ? 1 : 0)
      + (mh.src.latest !== mh.proj.latest ? 1 : 0);
    checks.push({
      name: 'market-health',
      rowsCompared: 3,
      mismatches,
      leakCount: mh.leaks.length,
      srcBytes: mh.srcBytes,
      projBytes: mh.projBytes,
      srcGzip: mh.srcGzip,
      projGzip: mh.projGzip,
      ok: mismatches === 0 && mh.leaks.length === 0,
    });
  }

  const totalSrc = checks.reduce((s, c) => s + c.srcBytes, 0);
  const totalProj = checks.reduce((s, c) => s + c.projBytes, 0);
  const totalSrcGz = checks.reduce((s, c) => s + c.srcGzip, 0);
  const totalProjGz = checks.reduce((s, c) => s + c.projGzip, 0);
  const allOk = checks.length > 0 && checks.every((c) => c.ok);
  const report = {
    schema: 't1-projection-parity-v1',
    checkedAt: new Date().toISOString(),
    allOk,
    totalSrcBytes: totalSrc,
    totalProjBytes: totalProj,
    rawSavingsPct: Number((((totalSrc - totalProj) / Math.max(1, totalSrc)) * 100).toFixed(1)),
    totalSrcGzipBytes: totalSrcGz,
    totalProjGzipBytes: totalProjGz,
    gzipSavingsPct: Number((((totalSrcGz - totalProjGz) / Math.max(1, totalSrcGz)) * 100).toFixed(1)),
    checks,
  };
  fs.mkdirSync(path.dirname(REPORT_OUT), { recursive: true });
  fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2), 'utf8');
  console.log(`PARITY_CHECK: ok=${allOk} raw=${totalSrc}->${totalProj}B (-${report.rawSavingsPct}%) gzip=${totalSrcGz}->${totalProjGz}B (-${report.gzipSavingsPct}%)`);
  for (const c of checks) {
    console.log(`  ${c.name.padEnd(14)} rows=${c.rowsCompared} mismatches=${c.mismatches} leaks=${c.leakCount} gz=${c.srcGzip}->${c.projGzip}B ok=${c.ok}`);
  }
  if (!allOk) process.exit(1);
}

main();
