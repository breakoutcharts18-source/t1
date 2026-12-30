// Build precomputed multi-symbol static snapshots for Groups/RRG/Matrix/Breadth,
// Swing Lab (23 strategies), and Smart Money Tape (40-session replay).
// Reuses the exact client engines so GitHub Pages loads full-universe NSE EOD analytics
// instantaneously without downloading 1,853 individual chart files on first paint.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const G = require('./groups_engine.js');
const BR = require('./breadth_engine.js');
const SW = require('./swing_lab_engine.js');
const SM = require('./smart_money.js');
const ML = require('./market_lab_data.js');
const MH = require('./market_health_engine.js');
const UH = require('./build_universe_history.cjs');
const HUG = require('./historical_universe_guard.cjs');
const SU = require('./security_universe.cjs');
const ThreeBO = require('./three_bo.cjs');

const [htmlPath, inputPath, outDir] = process.argv.slice(2);
if (!htmlPath || !inputPath || !outDir) {
  throw Error('Usage: node scripts/build_suite_snapshots.mjs index.html input.json output/eod');
}
function writeAtomic(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, target);
}

const finite = Number.isFinite;
const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const sanitizeNum = (v, d = 2) => (finite(v) ? round(v, d) : null);

function extractMcMap(html) {
  const anchor = 'const mcFull=';
  const idx = html.indexOf(anchor);
  if (idx < 0) {
    const baselinePath = path.resolve(__dirname, '../data/company-metrics-baseline.json');
    if (fs.existsSync(baselinePath)) {
      const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      const m = parsed?.mc?.m || parsed?.m || parsed;
      if (m && typeof m === 'object') return m;
    }
    return {};
  }
  const start = html.indexOf('{', idx + anchor.length);
  if (start < 0) return {};
  let depth = 0, inStr = false, esc = false;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) return {};
  try {
    const parsed = JSON.parse(html.slice(start, end));
    return parsed && typeof parsed.m === 'object' && parsed.m ? parsed.m : {};
  } catch {
    return {};
  }
}

function chipSectorOf(sym, fallbackInd) {
  const c = ML?.smChips || {};
  if (c.INSURANCE?.includes(sym)) return 'INSURANCE';
  if (c.CAP_MKTS?.includes(sym)) return 'CAP MKTS';
  if (c.PSU_BANK?.includes(sym)) return 'PSU BANK';
  if (c.DEFENCE?.includes(sym)) return 'DEFENCE';
  if (c.NEW_AGE?.includes(sym)) return 'NEW-AGE';
  if (c.LOGISTICS?.includes(sym)) return 'LOGISTICS';
  if (c.TELECOM?.includes(sym)) return 'TELECOM';
  const raw = String(fallbackInd || '').toUpperCase();
  if (raw.includes('PHARMA')) return 'PHARMA';
  if (raw.includes('HEALTH') || raw.includes('HOSP')) return 'HEALTHCARE';
  if (raw.includes('BANK')) return 'BANK';
  if (raw.includes('NBFC') || raw.includes('FINAN')) return 'NBFC';
  if (/\b(?:IT|SOFTWARE|INFORMATION\s+TECH(?:NOLOGY)?|TECH(?:NOLOGY)?)\b/.test(raw) || raw.includes('SOFT')) return 'IT';
  if (raw.includes('AUTO')) return 'AUTO';
  if (raw.includes('OIL') || raw.includes('GAS') || raw.includes('ENERG')) return 'OIL & GAS';
  if (raw.includes('METAL') || raw.includes('STEEL') || raw.includes('MIN')) return 'METAL';
  if (raw.includes('CHEM')) return 'CHEM';
  if (raw.includes('POWER') || raw.includes('ELEC')) return 'POWER';
  if (raw.includes('CEMENT') || raw.includes('CONST')) return 'CEMENT';
  if (raw.includes('REAL')) return 'REALTY';
  if (raw.includes('FMCG') || raw.includes('FOOD')) return 'FMCG';
  if (raw.includes('CAP') || raw.includes('ENG') || raw.includes('DEF')) return 'CAP GOODS';
  if (raw.includes('CONS') || raw.includes('RETAIL') || raw.includes('HOTEL')) return 'CONSUMER';
  return 'OTHERS';
}

function medianSorted(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function compactMember(m) {
  return {
    symbol: m.symbol,
    name: m.name || '',
    sector: m.sector,
    group: m.group,
    close: sanitizeNum(m.close, 2),
    rs: sanitizeNum(m.rs, 1),
    r1: sanitizeNum(m.r1, 2),
    r5: sanitizeNum(m.r5, 2),
    r21: sanitizeNum(m.r21, 2),
    r63: sanitizeNum(m.r63, 2),
    r126: sanitizeNum(m.r126, 2),
    adr: sanitizeNum(m.adr, 2),
    s50: sanitizeNum(m.s50, 2),
    near: sanitizeNum(m.near, 2),
    rvol: sanitizeNum(m.rvol, 2),
    stage: m.stage ?? null,
    mcapCr: sanitizeNum(m.mcapCr, 1),
  };
}

function compactStock(s) {
  return {
    symbol: s.symbol,
    name: s.name || '',
    sector: s.sector,
    group: s.group,
    subIndustry: s.subIndustry || '',
    source: s.source || 'Unclassified',
    confidence: sanitizeNum(s.confidence, 2),
    mcapCr: sanitizeNum(s.mcapCr, 1),
    capTier: s.capTier,
    close: sanitizeNum(s.close, 2),
    s50: sanitizeNum(s.s50, 2),
    near: sanitizeNum(s.near, 2),
    rvol: sanitizeNum(s.rvol, 2),
    adr: sanitizeNum(s.adr, 2),
    r1: sanitizeNum(s.r1, 2),
    r5: sanitizeNum(s.r5, 2),
    r21: sanitizeNum(s.r21, 2),
    r63: sanitizeNum(s.r63, 2),
    r126: sanitizeNum(s.r126, 2),
    rs: sanitizeNum(s.rs, 1),
    stage: s.stage ?? null,
  };
}

function compactBucket(b) {
  return {
    name: b.name,
    sector: b.sector || b.name,
    rank: b.rank,
    numStocks: b.numStocks,
    avgRs: sanitizeNum(b.avgRs, 1),
    rs1d: sanitizeNum(b.rs1d, 1),
    rs1w: sanitizeNum(b.rs1w, 1),
    rs1m: sanitizeNum(b.rs1m, 1),
    rs3m: sanitizeNum(b.rs3m, 1),
    rs6m: sanitizeNum(b.rs6m, 1),
    medRs: sanitizeNum(b.medRs, 1),
    wtdRs: sanitizeNum(b.wtdRs, 1),
    disp: sanitizeNum(b.disp, 1),
    pctAbove80: sanitizeNum(b.pctAbove80, 1),
    r1: sanitizeNum(b.r1, 2),
    r5: sanitizeNum(b.r5, 2),
    r21: sanitizeNum(b.r21, 2),
    r63: sanitizeNum(b.r63, 2),
    r126: sanitizeNum(b.r126, 2),
    adv: sanitizeNum(b.adv, 0),
    dec: sanitizeNum(b.dec, 0),
    above50: sanitizeNum(b.above50, 1),
    topSymbol: b.topSymbol || '',
    topName: b.topName || '',
    topRs: sanitizeNum(b.topRs, 1),
    rank_change_1w: b.rank_change_1w ?? null,
    rank_change_1m: b.rank_change_1m ?? null,
    rank_change_3m: b.rank_change_3m ?? null,
    rank_change_6m: b.rank_change_6m ?? null,
    history: (b.history || []).slice(0, 40).map(h => ({
      date: h.date,
      val: sanitizeNum(h.val, 1),
      rank: h.rank,
      numStocks: h.numStocks,
    })),
    memberSyms: (b.members || []).map(m => m.symbol),
  };
}

function compactRrg(r) {
  return {
    name: r.name,
    sector: r.sector,
    rank: r.rank,
    numStocks: r.numStocks,
    avgRs: sanitizeNum(r.avgRs, 1),
    quadrant: r.quadrant,
    current: { x: sanitizeNum(r.current?.x, 2), y: sanitizeNum(r.current?.y, 2), date: r.current?.date || '' },
    tail: (r.tail || []).map(p => ({ x: sanitizeNum(p.x, 2), y: sanitizeNum(p.y, 2), date: p.date || '' })),
  };
}

const t0 = Date.now();
const html = fs.readFileSync(htmlPath, 'utf8');
const mcM = extractMcMap(html);
const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const radar = JSON.parse(fs.readFileSync(path.join(outDir, 'radar.json'), 'utf8'));
const taxPath = path.resolve(path.dirname(htmlPath), 'data', 'india-taxonomy.json');
const tax = fs.existsSync(taxPath) ? JSON.parse(fs.readFileSync(taxPath, 'utf8')) : { sectors: [], groups: [], subIndustries: [], map: {} };

// The browser loads this same generated company master at runtime. Merge it into
// the server snapshot too, or Groups/Matrix will have different taxonomy coverage.
const companyMasterPath = path.resolve(outDir, '..', 'data', 'company-master.json');
assert(fs.existsSync(companyMasterPath), 'Validated company-master.json is required for production Groups snapshots');
const companyMaster = JSON.parse(fs.readFileSync(companyMasterPath, 'utf8'));
assert(companyMaster?.schema === 't1-company-master-v1' && Array.isArray(companyMaster.companies),
  'Invalid company-master.json schema');
const mergedTax = G.mergeCompanyMaster(tax, companyMaster);
G.setTaxonomy(mergedTax);
console.log('Merged company master into Groups taxonomy:', {
  taxonomySymbols: Object.keys(tax.map || {}).length,
  companyMasterSymbols: companyMaster.count,
  addedSymbols: mergedTax.companyMaster?.added ?? null,
  mergedSymbols: Object.keys(mergedTax.map || {}).length,
  sourceRevision: companyMaster.source?.revision || null,
  sourceSha256: companyMaster.source?.sha256 || null,
});

const seriesMap = input.data || {};
const version = radar.version;
const latest = radar.latest;
const radarActive = (radar.metrics || []).filter(x => x && !x.excluded && finite(x.close) && x.close > 0);
assert(radarActive.length > 0 && version && latest, 'Radar metrics/version/latest required');

function securityMasterAgeDaysFor(latestDate, masterDate) {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(String(latestDate || '')) || !iso.test(String(masterDate || ''))) return Infinity;
  const age = Math.round((Date.parse(latestDate + 'T00:00:00Z') -
    Date.parse(masterDate + 'T00:00:00Z')) / 86400000);
  return Number.isFinite(age) ? age : Infinity;
}

// NSE MII ISINs distinguish listed ETF/fund units from ordinary EQ shares.
// Keep unverified symbols rather than silently deleting possible BSE-only stocks.
const securityMasterPath = path.join(outDir, 'nse-security-master.json');
assert(fs.existsSync(securityMasterPath), 'Validated NSE MII security master is required for stock analytics');
const securityMaster = JSON.parse(fs.readFileSync(securityMasterPath, 'utf8'));
const securityMasterAgeDays = securityMasterAgeDaysFor(latest, securityMaster?.asOf);
assert(securityMaster?.schema === 't1-nse-security-master-v1' &&
  /^\d{4}-\d{2}-\d{2}$/.test(securityMaster.asOf) &&
  Number.isFinite(securityMasterAgeDays) && securityMasterAgeDays >= 0 && securityMasterAgeDays <= 7,
  'NSE MII security master must be current or a validated recent prior-session master (maximum seven calendar days)');
const securityMasterStatus = securityMasterAgeDays === 0 ? 'current' : 'previous_session_fallback';
const assetUniverse = SU.classifyCommonEquity(radarActive, securityMaster);
const active = assetUniverse.common;
assert(active.length > 0, 'NSE common-equity universe is empty');
console.log('Classified NSE EOD stock universe:', {
  radarActive: radarActive.length,
  commonEquity: active.length,
  etfFundUnitsExcluded: assetUniverse.etfs.length,
  otherInstrumentsExcluded: assetUniverse.otherExcluded.length,
  unverifiedRetained: assetUniverse.unverified.length,
  securityMasterAsOf: assetUniverse.securityMasterAsOf,
  securityMasterAgeDays,
  securityMasterStatus,
  securityMasterWarning: securityMasterAgeDays ? 'Latest NSE CM MII master was not yet published; using the most recent validated prior-session master. Newly listed or renamed instruments may be absent.' : null,
  securityMasterSha256: assetUniverse.securityMasterSha256,
});

// 1. Groups, RRG (12-week tails), Matrix, Sector Map, Breadth ±4% (10 sessions)
const universeHistoryPath = path.join(outDir, 'universe-history', 'index.json');
const universeHistory = fs.existsSync(universeHistoryPath) ? JSON.parse(fs.readFileSync(universeHistoryPath, 'utf8')) : null;
const universeByDate = UH.toUniverseMap(universeHistory);

// Strict point-in-time audit: ISIN identity + available Nifty 500 membership +
// exact-date prices + explicit corporate-action/adjustment evidence. This is
// deliberately separate from legacy exploratory Groups/Breadth calculations.
const dataDir = path.resolve(outDir, '..', 'data');
const pitPath = path.join(dataDir, 'pit-nifty500-history.json');
const symbolHistoryPath = path.join(dataDir, 'nse-symbol-history.json');
const dailyIsinPath = path.join(dataDir, 'nse-isin-universe-history.json');
const symbolSpansPath = path.join(dataDir, 'nse-symbol-spans.json');
const pitUniverse = fs.existsSync(pitPath) ? JSON.parse(fs.readFileSync(pitPath, 'utf8')) : null;
const symbolHistory = fs.existsSync(symbolHistoryPath) ? JSON.parse(fs.readFileSync(symbolHistoryPath, 'utf8')) : null;
const dailyIsinArchive = fs.existsSync(dailyIsinPath) ? JSON.parse(fs.readFileSync(dailyIsinPath, 'utf8')) : null;
const symbolSpans = fs.existsSync(symbolSpansPath) ? JSON.parse(fs.readFileSync(symbolSpansPath, 'utf8')) : null;
assert(pitUniverse?.schema === 't1-pit-index-universe-v1', 'PIT Nifty 500 membership archive is required for strict consumer audit');
assert(symbolHistory?.schema === 't1-nse-isin-symbol-history-v1', 'Validated ISIN symbol-history archive is required for strict consumer audit');
assert(dailyIsinArchive?.schema === 't1-nse-isin-universe-history-v1', 'Daily NSE ISIN universe archive is required for strict consumer audit');
assert(symbolSpans?.schema === 't1-nse-isin-symbol-spans-v1' && symbolSpans.source?.license === 'MIT', 'Pinned PIT ISIN symbol-span archive is required for strict consumer audit');
const sessionReference = Object.values(seriesMap).sort((a, b) => (b?.length || 0) - (a?.length || 0))[0] || [];
const strictAuditDates = HUG.selectAuditDates(pitUniverse, sessionReference.map(r => r[0]), { maxDates: 12, maxMembershipAgeDays: 62 });
const barDateMaps = new Map(Object.entries(seriesMap).map(([symbol, bars]) => [symbol, new Map((bars || []).map(bar => [bar[0], bar]))]));
const strictSymbolsByDate = Object.fromEntries(strictAuditDates.map(({ date }) => [date,
  [...barDateMaps.entries()].filter(([, byDate]) => byDate.has(date)).map(([symbol]) => symbol)]));
const adjustmentEvidenceAvailable = radar.adjusted === true &&
  ['complete', 'partial'].includes(radar.adjustment?.status);
const unresolvedAdjustmentSymbols = new Set(radar.adjustment?.unresolved_symbols || []);
const strictEvidenceBySymbol = Object.fromEntries(Object.keys(seriesMap).map(symbol => {
  const symbolActionsResolved = adjustmentEvidenceAvailable && !unresolvedAdjustmentSymbols.has(symbol);
  return [symbol, {
    // The NSE event feed may contain unresolved events for other securities.
    // Do not poison every unrelated ISIN; fail closed only for the affected symbol.
    corporateActionStatus: symbolActionsResolved ? 'resolved' : 'unresolved',
    adjustmentStatus: radar.adjusted === true && symbolActionsResolved ? 'verified' : 'unverified',
  }];
}));
const historicalUniverseAudit = HUG.buildAudit({
  dates: strictAuditDates.map(x => x.date),
  symbolsByDate: strictSymbolsByDate,
  barsBySymbol: seriesMap,
  dailyArchive: dailyIsinArchive,
  symbolHistory,
  symbolSpans,
  pitUniverse,
  evidenceBySymbol: strictEvidenceBySymbol,
  maxMembershipAgeDays: 62,
});
fs.mkdirSync(dataDir, { recursive: true });
writeAtomic(path.join(dataDir, 'historical-universe-audit.json'), JSON.stringify(historicalUniverseAudit));
console.log('Built strict historical-universe consumer audit:', historicalUniverseAudit.coverage);
const strictAuditSummary = {
  sessions: historicalUniverseAudit.coverage.sessions,
  candidates: historicalUniverseAudit.coverage.candidates,
  identityResolved: historicalUniverseAudit.coverage.identityResolved,
  membershipResolved: historicalUniverseAudit.coverage.membershipResolved,
  fullyEligible: historicalUniverseAudit.coverage.fullyEligible,
  eligiblePct: historicalUniverseAudit.coverage.eligiblePct,
};
const full = G.computeFullGroups(active, seriesMap, { m: mcM }, mergedTax, { minMembers: 3, tailWeeks: 8, universeByDate });
const sparks = {};
for (const s of full.matrix.stocks) {
  const b = s.bars;
  if (Array.isArray(b) && b.length >= 3) {
    sparks[s.symbol] = b.slice(-30).map(r => round(r[4], 2));
  }
}
const movers = {};
for (const k of ['1w', '1m', '3m', '6m']) {
  const mv = full.movers[k] || { gainers: [], losers: [] };
  const slim = g => ({
    name: g.name,
    rank: g.rank,
    avgRs: sanitizeNum(g.avgRs, 1),
    numStocks: g.numStocks,
    ['rank_change_' + k]: g['rank_change_' + k] ?? null,
  });
  movers[k] = { gainers: mv.gainers.map(slim), losers: mv.losers.map(slim) };
}
const groupsPayload = {
  schema: 1,
  formulaRevision: 't1-groups-balanced-rs-r2',
  version,
  latest,
  taxonomySources: {
    primary: tax.source || 'T1 india-taxonomy.json',
    enrichment: companyMaster.source || null,
    securityMaster: securityMaster.source || null,
    taxonomyOverrides: tax.overrides || null,
    conflictPolicy: 'Existing T1 symbol classifications are never overwritten by company-master enrichment.',
  },
  assetUniverse: {
    radarActiveSymbols: radarActive.length,
    commonEquitySymbols: active.length,
    excludedEtfSymbols: assetUniverse.etfs.length,
    excludedEtfDetails: assetUniverse.etfs,
    excludedOtherInstruments: assetUniverse.otherExcluded.length,
    excludedOtherInstrumentDetails: assetUniverse.otherExcluded,
    unverifiedSecurityMasterSymbols: assetUniverse.unverified,
    securityMasterAsOf: assetUniverse.securityMasterAsOf,
    securityMasterAgeDays,
    securityMasterStatus,
    securityMasterWarning: securityMasterAgeDays ? 'Latest NSE CM MII master was not yet published; using the most recent validated prior-session master. Newly listed or renamed instruments may be absent.' : null,
    securityMasterCount: assetUniverse.securityMasterCount,
    securityMasterSha256: assetUniverse.securityMasterSha256,
  },
  historicalUniverse: {
    ...(full.historicalUniverse || {}),
    archiveSchema: universeHistory?.schema || null,
    archiveFirstDate: universeHistory?.firstDate || null,
    archiveLatestDate: universeHistory?.latest || null,
    archivedSessionCount: universeHistory?.coverage?.sessions ?? null,
    strictPitAudit: strictAuditSummary,
  },
  methodology: {
    currentAndHistoricalRs: 'Same seven-horizon balanced RS engine; historical ranks are anchored to exact exchange sessions.',
    historicalUniverse: 'Archived daily NSE radar membership is applied to historical sessions where available; earlier sessions fall back to the current available universe. This remains survivorship-biased because delisted price histories are not present.',
    historicalSampling: 'Every five trading sessions plus explicit 1w/1m/3m/6m rank checkpoints.',
    rrg: 'Weekly last-observation buckets; 5-week EMA RS-Ratio; trailing 26-week z-score; 4-week ratio ROC; 3-week EMA; trailing 13-week momentum z-score; display clamp 80-120.',
    matrix: 'Sector/group taxonomy and cap tiers from T1 reference data; missing classifications and values remain explicit.',
  },
  coverage: {
    activeUniverse: active.length,
    radarActiveUniverse: radarActive.length,
    excludedEtfSymbols: assetUniverse.etfs.length,
    heuristicEtfSymbols: assetUniverse.heuristicEtfCount || 0,
    excludedOtherInstruments: assetUniverse.otherExcluded.length,
    unverifiedSecurityMasterSymbols: assetUniverse.unverified.length,
    groupsRanked: full.groups.length,
    sectorsRanked: full.sectors.length,
    rrgGroups: full.rrgGroups.length,
    rrgSectors: full.rrgSectors.length,
    matrixSymbols: full.matrix.stockCount,
    mappedSymbols: full.matrix.mappedCount,
    exactSessionHistoricalRs: true,
    pointInTimeUniverse: false,
    companyMasterSymbols: companyMaster.count,
    companyMasterAdded: mergedTax.companyMaster?.added ?? null,
    mergedTaxonomySymbols: Object.keys(mergedTax.map || {}).length,
    archivedUniverseSessionsAvailable: full.historicalUniverse.availableSessions,
    historicalSampleSessions: full.historicalUniverse.sampledSessions,
    archivedUniverseCoveragePct: full.historicalUniverse.sampledSessions ? round(full.historicalUniverse.availableSessions / full.historicalUniverse.sampledSessions * 100, 1) : null,
  },
  generatedAt: new Date().toISOString(),
  groups: full.groups.map(compactBucket),
  sectors: full.sectors.map(compactBucket),
  movers,
  rrgGroups: full.rrgGroups.map(compactRrg),
  rrgSectors: full.rrgSectors.map(compactRrg),
  benchByH: Object.fromEntries(Object.entries(full.benchByH || {}).map(([k, v]) => [k, sanitizeNum(finite(v) ? v * 100 : v, 2)])),
  benchByHUnit: 'pct',
  matrix: {
    asOfDate: full.matrix.asOfDate,
    stockCount: full.matrix.stockCount,
    mappedCount: full.matrix.mappedCount,
    coveragePct: full.matrix.coveragePct,
    missing: full.matrix.missing,
    classificationGaps: {
      unclassifiedGroup: full.matrix.stocks.filter(s => s.group === 'Unclassified Group').map(s => ({ symbol: s.symbol, name: s.name, sector: s.sector, source: s.source, confidence: s.confidence })),
      unknownSector: full.matrix.stocks.filter(s => s.sector === 'Unknown sector').map(s => ({ symbol: s.symbol, name: s.name, group: s.group, source: s.source, confidence: s.confidence })),
      unknownCapTier: full.matrix.stocks.filter(s => s.capTier === 'unknown').map(s => ({ symbol: s.symbol, name: s.name, mcapCr: sanitizeNum(s.mcapCr, 1) })),
    },
    tiers: full.matrix.tiers,
    stocks: full.matrix.stocks.map(compactStock),
  },
  breadthAttr: (full.breadthAttr || []).map(sess => ({
    date: sess.date,
    totalUp: sess.totalUp,
    totalDown: sess.totalDown,
    groupCount: sess.groupCount,
    rows: (sess.rows || []).map(r => ({
      group: r.group,
      upCount: r.upCount,
      downCount: r.downCount,
      net: r.net,
      total: r.total,
      up: (r.up || []).slice(0, 30).map(x => ({ symbol: x.symbol, pct: round(x.pct, 2), close: round(x.close, 2) })),
      down: (r.down || []).slice(0, 30).map(x => ({ symbol: x.symbol, pct: round(x.pct, 2), close: round(x.close, 2) })),
    })),
  })),
  sparks,
};
const groupsJson = JSON.stringify(groupsPayload);
assert(Buffer.byteLength(groupsJson) <= 6_000_000, `groups.json exceeds budget (${Buffer.byteLength(groupsJson)} bytes)`);
writeAtomic(path.join(outDir, 'groups.json'), groupsJson);
console.log(`Built groups.json: ${groupsPayload.groups.length} groups, ${groupsPayload.sectors.length} sectors, ${groupsPayload.rrgGroups.length} RRG groups, ${groupsPayload.breadthAttr.length} breadth sessions; ${Buffer.byteLength(groupsJson)} bytes`);

 
// 1b. India StockBee-style breadth from the common-equity universe.
// Use archived membership on exact sessions where available; earlier sessions
// fall back to the current common-equity universe and remain explicitly labelled.
assert(input.raw_data && typeof input.raw_data === 'object', 'Raw OHLCV archive required for StockBee liquidity rules');
const breadthReference = active.filter(x => seriesMap[x.symbol]?.at(-1)?.[0] === latest).sort((a,b) =>
  (seriesMap[b.symbol]?.length || 0) - (seriesMap[a.symbol]?.length || 0))[0]?.symbol;
assert(breadthReference, 'No active stock history matches the latest radar session');
const breadthDates = (seriesMap[breadthReference] || []).slice(-252).map(r => r[0]);
const commonSymbols = new Set(active.map(x => x.symbol));
const breadthArchivedSessions = breadthDates.filter(d => universeByDate.has(d)).length;
const breadthUniverse = Object.fromEntries(breadthDates.map(d => {
  const archived = universeByDate.get(d);
  const members = archived ? [...archived].filter(sym => commonSymbols.has(sym)) : [...commonSymbols];
  return [d, members];
}));
const breadthPayload = BR.calculate({
  adjustedBySymbol: seriesMap,
  rawBySymbol: input.raw_data,
  dates: breadthDates,
  universeByDate: breadthUniverse,
});
breadthPayload.source = {
  provider: input.source,
  eodVersion: version,
  asOf: latest,
  adjustment: input.adjustment_provenance ? 'NSE-corporate-actions-adjusted' : 'unknown',
  rawBarsUsedForEligibility: true,
  assetUniverse: { commonEquitySymbols: active.length, excludedEtfSymbols: assetUniverse.etfs.length, securityMasterAsOf: assetUniverse.securityMasterAsOf, securityMasterAgeDays, securityMasterStatus, securityMasterSha256: assetUniverse.securityMasterSha256 },
  historicalMembership: { archivedSessionsAvailable: breadthArchivedSessions, sampledSessions: breadthDates.length, archiveFirstDate: universeHistory?.firstDate || null, archiveLatestDate: universeHistory?.latest || null, strictPitAudit: strictAuditSummary },
};
const breadthJson = JSON.stringify(breadthPayload);
assert(breadthPayload.latest === latest, 'Breadth latest session must match radar');
assert(breadthPayload.coverage.universeCount > 0, 'Breadth universe is empty');
assert(Buffer.byteLength(breadthJson) <= 1_500_000, 'breadth.json exceeds size budget');
writeAtomic(path.join(outDir, 'breadth.json'), breadthJson);
console.log(`Built breadth.json: ${breadthPayload.history.length} sessions, ${breadthPayload.coverage.universeCount} current-universe rows; ${Buffer.byteLength(breadthJson)} bytes`);

// 1c. Market Health & Exposure: transparent breadth/sector-rotation regime (+ optional Nifty 500 benchmark context).
const benchPath = path.join(outDir, 'nifty500.json');
const benchmarkSnap = fs.existsSync(benchPath) ? JSON.parse(fs.readFileSync(benchPath, 'utf8')) : null;
const marketHealthPayload = MH.build({ breadth: breadthPayload, groups: groupsPayload, latest, benchmark: benchmarkSnap });
const confirmed = benchmarkSnap?.archive_parity;
if (benchmarkSnap?.latest === latest && confirmed?.session === latest && Array.isArray(confirmed.indices)) {
  marketHealthPayload.closingIndices = confirmed.indices;
}
const marketHealthJson = JSON.stringify(marketHealthPayload);
assert(marketHealthPayload.latest === latest, 'Market Health latest session must match radar');
assert(marketHealthPayload.schema === 't1-market-health-v1', 'Unexpected Market Health schema');
assert(Buffer.byteLength(marketHealthJson) <= 500_000, 'market-health.json exceeds size budget');
writeAtomic(path.join(outDir, 'market-health.json'), marketHealthJson);
console.log(`Built market-health.json: score ${marketHealthPayload.healthScore ?? 'unavailable'}, ${marketHealthPayload.coverage.availableWeight * 100}% weight coverage${benchmarkSnap?.latest ? `, benchmark ${benchmarkSnap.latest}` : ''}; ${Buffer.byteLength(marketHealthJson)} bytes`);


// 1c. India Scan snapshot. Exact raw/adjusted date alignment is mandatory.
const SCAN = require('./scan_engine.js');
const liveFundamentalsPath = path.resolve(outDir, '..', 'data', 'live-fundamentals.json');
const liveFundamentals = fs.existsSync(liveFundamentalsPath) ? JSON.parse(fs.readFileSync(liveFundamentalsPath, 'utf8')) : {};
const listingDatesPath = path.resolve(outDir, '..', 'data', 'listing-dates.json');
const listingDates = fs.existsSync(listingDatesPath) ? JSON.parse(fs.readFileSync(listingDatesPath, 'utf8')) : {};
const annualEpsPath = path.resolve(outDir, '..', 'data', 'annual-eps-history.json');
const annualEpsHistory = fs.existsSync(annualEpsPath) ? JSON.parse(fs.readFileSync(annualEpsPath, 'utf8')) : {};
const annualEpsUsable = annualEpsHistory.schema === 't1-annual-eps-history-v1' && typeof annualEpsHistory.asOfDate === 'string' && annualEpsHistory.asOfDate <= latest ? annualEpsHistory : {};
// Start with the same eligible equities as Groups. A price history alone
// does not clear Radar's corporate-action or instrument-type exclusions.
const eligibleScanSymbols = new Set(active.map(row => row.symbol));
// Ship the validated classification with the price tape so the browser
// doesn't try to identify funds by ticker (e.g. PNBGILTS) on its own.
radar.equitySymbols = [...eligibleScanSymbols].sort();
const radarJson = JSON.stringify(radar);
assert(Buffer.byteLength(radarJson) <= 8_000_000, 'Radar snapshot exceeds size budget');
writeAtomic(path.join(outDir, 'radar.json'), radarJson);
const eligibleSeries = series => Object.fromEntries(
  Object.entries(series || {}).filter(([symbol]) => eligibleScanSymbols.has(symbol))
);
const scanSeriesMap = eligibleSeries(seriesMap);
const scanRawMap = eligibleSeries(input.raw_data);
const scanPayload = SCAN.build({ seriesBySymbol: scanSeriesMap, rawBySymbol: scanRawMap, stocks: full.matrix.stocks, latest, fundamentalsBySymbol: liveFundamentals.q || {}, fundamentalsMetaBySymbol: liveFundamentals.meta || {}, listingDateBySymbol: listingDates.records || {}, ownershipBySymbol: liveFundamentals.h || {}, annualEpsBySymbol: annualEpsUsable.records || {} });
scanPayload.fundamentalSource = { source: liveFundamentals.source || 'unavailable', resultsQuarterEnd: liveFundamentals.results_qe || null, latestFiled: liveFundamentals.latest_filed || null, ownershipQuarterEnd: liveFundamentals.holdings_qe || null, termsStatus: liveFundamentals.source_terms_status || 'not_assessed' };
scanPayload.annualEpsSource = annualEpsUsable.source ? { provider: annualEpsUsable.source.provider, commit: annualEpsUsable.source.commit, license: annualEpsUsable.source.license, asOfDate: annualEpsUsable.asOfDate, coverage: annualEpsUsable.count || 0, flaggedYearsExcluded: annualEpsUsable.source.flaggedYearsExcluded || 0, dataCaveat: annualEpsUsable.source.dataCaveat || '', termsStatus: 'CC BY 4.0' } : { provider: 'unavailable', coverage: 0 };
scanPayload.listingDateSource = { source: listingDates.source?.provider || 'unavailable', asOfDate: listingDates.asOfDate || null, count: listingDates.count || 0, sha256: listingDates.source?.sha256 || null, termsStatus: listingDates.source?.termsStatus || 'not_assessed', dateMeaning: listingDates.source?.dateMeaning || 'NSE listing date unavailable; IPO age not inferred' };
scanPayload.version = version;
scanPayload.assetUniverse = { commonEquitySymbols: active.length, excludedEtfSymbols: assetUniverse.etfs.length, securityMasterAsOf: assetUniverse.securityMasterAsOf, securityMasterAgeDays, securityMasterStatus, securityMasterSha256: assetUniverse.securityMasterSha256 };
assert(scanPayload.coverage.symbolsEvaluated > 0, 'Scan has no aligned stock histories');
const scanOutput = { ...scanPayload, rows: scanPayload.rows.map(SCAN.compactRow) };
const scanJson = JSON.stringify(scanOutput);
const scanBytes = Buffer.byteLength(scanJson);
assert(scanBytes <= 4_000_000, `scan.json exceeds size budget after compaction: ${scanBytes} bytes`);
writeAtomic(path.join(outDir, 'scan.json'), scanJson);
console.log(`Built compact scan.json: ${scanOutput.coverage.symbolsEvaluated} symbols, ${scanOutput.coverage.fundamentalCoverage} quarterly XBRL rows, ${scanOutput.coverage.listingDateCoverage} NSE listing dates, ${scanOutput.screeners.minervini.length} Minervini leaders, ${scanOutput.screeners.setups.length} setup candidates; ${scanBytes} bytes`);

// Use the adjusted equity histories, before the Swing Lab liquidity cut.
// Publish only current matches and aggregated historical outcomes.
const bo = ThreeBO.build({
  series: scanSeriesMap, active, latest, version,
  membership: universeByDate, breadth: breadthPayload.history,
});
assert(adjustmentEvidenceAvailable && bo.eligible > 0, '3BO requires verified EOD histories');
assert(bo.rows.every(x => !unresolvedAdjustmentSymbols.has(x.symbol)), '3BO unresolved adjustment');
writeAtomic(path.join(outDir, '3bo.json'), JSON.stringify(bo));
console.log(`Built 3bo.json for ${latest}: ${bo.eligible} eligible, ${bo.rows.length} base, ${bo.rows.filter(r => r.pro).length} Pro, ${bo.research.days} replay sessions`);

// 2. Swing Lab (top 260 liquid NSE symbols ranked by 20D median turnover)
const liqRanked = active
  .map(x => {
    const b = seriesMap[x.symbol];
    if (!Array.isArray(b) || b.length < 220) return null;
    const recent = b.slice(-20);
    const turnover = recent.filter(r => finite(r[4]) && finite(r[5]) && r[4] > 0 && r[5] >= 0).map(r => r[4] * r[5]);
    const medTurn = medianSorted(turnover);
    return finite(medTurn) ? { sym: x.symbol, turn: medTurn } : null;
  })
  .filter(Boolean)
  .sort((a, b) => b.turn - a.turn)
  .slice(0, 260);
const liqSeries = {};
for (const item of liqRanked) liqSeries[item.sym] = seriesMap[item.sym];
const secBySym = new Map();
for (const s of full.matrix.stocks) secBySym.set(s.symbol, s.sector);
const lab = SW.runFullLab(liqSeries, { m: mcM }, sym => secBySym.get(sym) || '', { maxSyms: 260, minStart: 180 });

const slimPort = (pf, includeDetails = false) => {
  const base = {
    metrics: {
      initialCapital: sanitizeNum(pf?.metrics?.initialCapital, 0),
      cagr: sanitizeNum(pf?.metrics?.cagr, 2),
      maxDD: sanitizeNum(pf?.metrics?.maxDD, 2),
      maxRecDays: pf?.metrics?.maxRecDays ?? 0,
      sharpe: sanitizeNum(pf?.metrics?.sharpe, 2),
      trades: pf?.metrics?.trades ?? 0,
      closedTrades: pf?.metrics?.closedTrades ?? 0,
      openCount: pf?.metrics?.openCount ?? 0,
      skippedRegime: pf?.metrics?.skippedRegime ?? 0,
      skippedUnknownRegime: pf?.metrics?.skippedUnknownRegime ?? 0,
      skippedSector: pf?.metrics?.skippedSector ?? 0,
      skippedSlot: pf?.metrics?.skippedSlot ?? 0,
      skippedCash: pf?.metrics?.skippedCash ?? 0,
      winPct: sanitizeNum(pf?.metrics?.winPct, 1),
      finalVal: sanitizeNum(pf?.metrics?.finalVal ?? pf?.metrics?.finalEq, 0),
      finalEq: sanitizeNum(pf?.metrics?.finalEq ?? pf?.metrics?.finalVal, 0),
      periodRetPct: sanitizeNum(pf?.metrics?.periodRetPct ?? pf?.metrics?.totalRet, 2),
      benchRetPct: sanitizeNum(pf?.metrics?.benchRetPct, 2),
      excessRetPct: sanitizeNum(pf?.metrics?.excessRetPct, 2),
      startDate: pf?.metrics?.startDate || '',
      endDate: pf?.metrics?.endDate || '',
      days: pf?.metrics?.days ?? 0,
      isSubYear: !!pf?.metrics?.isSubYear,
      annualizedSuppressed: !!pf?.metrics?.annualizedSuppressed,
      expectancyR: sanitizeNum(pf?.metrics?.expectancyR, 2),
      profitFactor: Number.isFinite(pf?.metrics?.profitFactor) ? sanitizeNum(pf?.metrics?.profitFactor, 2) : null,
      medianWinPct: sanitizeNum(pf?.metrics?.medianWinPct, 2),
      medianLossPct: sanitizeNum(pf?.metrics?.medianLossPct, 2),
      top5WinSharePct: sanitizeNum(pf?.metrics?.top5WinSharePct, 1),
      realizedPnl: sanitizeNum(pf?.metrics?.realizedPnl, 0),
      unrealizedPnl: sanitizeNum(pf?.metrics?.unrealizedPnl, 0),
      totalFees: sanitizeNum(pf?.metrics?.totalFees, 0),
      turnoverAnn: sanitizeNum(pf?.metrics?.turnoverAnn, 2),
    },
    curve: (pf?.curve || []).map(p => ({
      d: p.d,
      eqIdx: sanitizeNum(p.eqIdx, 2),
      ewIdx: sanitizeNum(p.ewIdx, 2),
      mktUp: !!p.mktUp,
      regimeKnown: p.regimeKnown !== false,
    })),
  };
  if (includeDetails) {
    base.fills = (pf?.fills || []).slice(-100).map(f => ({
      sym: f.sym,
      d_in: f.d_in,
      d_out: f.d_out,
      sh: f.sh,
      entry: sanitizeNum(f.entry, 2),
      exitPx: sanitizeNum(f.exitPx, 2),
      reason: f.reason || '',
      netPct: sanitizeNum(f.netPct, 2),
      netPnl: sanitizeNum(f.netPnl, 0),
      netR: sanitizeNum(f.netR, 2),
      fees: sanitizeNum(f.fees, 2),
    }));
    base.openPositions = (pf?.openPositions || []).slice(0, 40).map(p => ({
      sym: p.sym,
      d_in: p.d_in,
      sh: p.sh,
      entry: sanitizeNum(p.entry, 2),
      initialStop: sanitizeNum(p.initialStop, 2),
      markPx: sanitizeNum(p.markPx, 2),
      unrealizedPnl: sanitizeNum(p.unrealizedPnl, 0),
      unrealizedPct: sanitizeNum(p.unrealizedPct, 2),
    }));
    base.capacityRejections = (pf?.capacityRejections || []).slice(-100).map(r => ({
      sym: r.sym,
      d_in: r.d_in,
      reason: r.reason || '',
      detail: r.detail || '',
    }));
  }
  return base;
};

// Precompute portfolio curves for every leaderboard row so switching rows in UI is instant!
const comboCurves = {};
const sectorLookup = sym => secBySym.get(sym) || '';
for (const row of lab.leaderboard) {
  const ts = lab.tradesByCombo.get(row.key) || [];
  if (row.key === lab.simCombo) {
    comboCurves[row.key] = { f: slimPort(lab.portFiltered, false), u: slimPort(lab.portUnfiltered, false) };
  } else {
    comboCurves[row.key] = {
      f: slimPort(SW.simulatePortfolio(ts, lab.featMap, lab.mktProxy, { k: 10, useRegime: true, riskPct: 0.75, maxPerSector: 3, sectorOf: sectorLookup, costMultiplier: 1.0 }), false),
      u: slimPort(SW.simulatePortfolio(ts, lab.featMap, lab.mktProxy, { k: 10, useRegime: false, riskPct: 0.75, maxPerSector: 3, sectorOf: sectorLookup, costMultiplier: 1.0 }), false),
    };
  }
}

const swingPayload = {
  schema: 1,
  version,
  latest,
  generatedAt: new Date().toISOString(),
  symbolsScanned: lab.symbolsScanned,
  totalStrategies: lab.totalStrategies,
  totalTrades: lab.totalTrades,
  workingCount: lab.workingCount,
  costPct: sanitizeNum(lab.costPct, 3),
  cutDate: lab.cutDate,
  lastDate: lab.lastDate,
  mktUpNow: lab.mktUpNow === true,
  mktUpKnown: lab.mktUpKnown === true,
  simOpenCount: Number.isFinite(lab.simOpenCount) ? lab.simOpenCount : (lab.portFiltered?.openPositions?.length ?? null),
  simOpenSyms: Array.isArray(lab.simOpenSyms) ? lab.simOpenSyms : (lab.portFiltered?.openPositions || []).map(x => x.sym),
  allOpenSyms: Array.isArray(lab.allOpenSyms) ? lab.allOpenSyms : [...new Set((lab.openTrades || []).map(x => x.sym))],
  simCombo: lab.simCombo,
  leaderboard: lab.leaderboard.map(r => ({
    ...r,
    closedCount: r.closedCount ?? 0,
    openCount: r.openCount ?? 0,
    distinctDates: r.distinctDates ?? 0,
    isCount: r.isCount ?? 0,
    oosCount: r.oosCount ?? 0,
    winPct: sanitizeNum(r.winPct, 1),
    net: sanitizeNum(r.net, 2),
    net2x: sanitizeNum(r.net2x, 2),
    avgR: sanitizeNum(r.avgR, 2),
    days: sanitizeNum(r.days, 1),
    excess: sanitizeNum(r.excess, 2),
    isNet: sanitizeNum(r.isNet, 2),
    oosNet: sanitizeNum(r.oosNet, 2),
    oosNet2x: sanitizeNum(r.oosNet2x, 2),
    anomalyCount: r.anomalyCount ?? 0,
    collisionCount: r.collisionCount ?? 0,
    validationStatus: r.validationStatus || (r.working ? 'Shadow test' : 'Insufficient evidence'),
    years: (r.years || []).map(y => ({ y: y.y, avg: sanitizeNum(y.avg, 2), n: y.n })),
  })),
  forming: (lab.forming || []).map(x => ({
    id: `${x.sym}|${lab.lastDate || latest}|VCP_FORMING`,
    sym: x.sym,
    sector: x.sector || '',
    close: sanitizeNum(x.close, 2),
    dist_pct: sanitizeNum(x.dist_pct, 2),
    trigger: sanitizeNum(x.trigger, 2),
    stop: sanitizeNum(x.stop, 2),
    target: sanitizeNum(x.target, 2),
    risk_pct: sanitizeNum(x.risk_pct, 2),
    vol_need: sanitizeNum(x.vol_need, 0),
    from_high: sanitizeNum(x.from_high, 2),
    atr_pct: sanitizeNum(x.atr_pct, 2),
    rs63: sanitizeNum(x.rs63, 1),
    mkt_up: x.mkt_up === true,
  })),
  signals: (lab.signals || []).map(x => ({
    id: `${x.sym}|${lab.lastDate || latest}|VCP_SIGNAL`,
    sym: x.sym,
    sector: x.sector || '',
    close: sanitizeNum(x.close, 2),
    trigger: sanitizeNum(x.trigger, 2),
    stop: sanitizeNum(x.stop, 2),
    target: sanitizeNum(x.target, 2),
    risk_pct: sanitizeNum(x.risk_pct, 2),
    vol_need: sanitizeNum(x.vol_need, 0),
    from_high: sanitizeNum(x.from_high, 2),
    atr_pct: sanitizeNum(x.atr_pct, 2),
    rs63: sanitizeNum(x.rs63, 1),
    mkt_up: x.mkt_up === true,
  })),
  openTrades: (lab.openTrades || []).slice(0, 40).map(t => ({
    sym: t.sym,
    stratName: t.stratName || 'VCP',
    d_sig: t.d_sig || '',
    d_in: t.d_in,
    d_out: t.d_out,
    days: t.days,
    entry: sanitizeNum(t.entry, 2),
    stop: sanitizeNum(t.stop, 2),
    target: sanitizeNum(t.target, 2),
    risk: sanitizeNum(t.risk, 2),
    net: sanitizeNum(t.net, 2),
    R: sanitizeNum(t.R, 2),
  })),
  closedTrades: (lab.closedTrades || []).slice(0, 200).map(t => ({
    sym: t.sym,
    stratName: t.stratName || 'VCP',
    d_sig: t.d_sig || '',
    d_in: t.d_in,
    d_out: t.d_out,
    days: t.days,
    entry: sanitizeNum(t.entry, 2),
    stop: sanitizeNum(t.stop, 2),
    target: sanitizeNum(t.target, 2),
    exitPx: sanitizeNum(t.exitPx, 2),
    reason: t.reason || '',
    risk: sanitizeNum(t.risk, 2),
    net: sanitizeNum(t.net, 2),
    net2x: sanitizeNum(t.net2x, 2),
    R: sanitizeNum(t.R, 2),
    anomalyFlag: !!t.anomalyFlag,
    collision: !!t.collision,
  })),
  bestStocks: (lab.bestStocks || []).slice(0, 30).map(x => ({
    sym: x.sym,
    n: x.n,
    avg: sanitizeNum(x.avg, 2),
    win: sanitizeNum(x.win, 1),
  })),
  profiles: (lab.profiles || []).map(dim => ({
    name: dim.name,
    rows: (dim.rows || []).map(r => ({ label: r.label, n: r.n, avgNet: sanitizeNum(r.avgNet, 2) })),
  })),
  funnel: lab.funnel || null,
  lossBreakdown: lab.lossBreakdown || null,
  earlyFailComparison: lab.earlyFailComparison || null,
  portFiltered: slimPort(lab.portFiltered, true),
  portUnfiltered: slimPort(lab.portUnfiltered, true),
  comboCurves,
  exportCounts: {
    preCap: {
      forming: (lab.forming || []).length,
      signals: (lab.signals || []).length,
      openTrades: (lab.openTrades || []).length,
      closedTrades: (lab.closedTrades || []).length,
      bestStocks: (lab.bestStocks || []).length,
    },
    postCap: {
      forming: (lab.forming || []).length,
      signals: (lab.signals || []).length,
      openTrades: Math.min((lab.openTrades || []).length, 40),
      closedTrades: Math.min((lab.closedTrades || []).length, 200),
      bestStocks: Math.min((lab.bestStocks || []).length, 30),
    },
  },
};
const swingJson = JSON.stringify(swingPayload);
assert(Buffer.byteLength(swingJson) <= 6_000_000, `swinglab.json exceeds budget (${Buffer.byteLength(swingJson)} bytes)`);
writeAtomic(path.join(outDir, 'swinglab.json'), swingJson);
console.log(`Built swinglab.json: ${swingPayload.symbolsScanned} liquid syms, ${swingPayload.totalTrades} trades, ${swingPayload.leaderboard.length} combos, ${swingPayload.forming.length} VCP forming; ${Buffer.byteLength(swingJson)} bytes`);

// 3. Smart Money Tape (all active symbols × latest 40 EOD sessions)
const refBars = active.map(x => seriesMap[x.symbol] || []).sort((a, b) => b.length - a.length)[0] || [];
const maxReplay = Math.min(39, Math.max(0, refBars.length - 30));
const frames = [];
const chipBySym = new Map();
const nameBySym = new Map();
const idxBySymDate = new Map();
for (const x of active) {
  const taxRec = G.resolveTaxonomy(x.symbol, x, mcM[x.symbol], mergedTax);
  chipBySym.set(x.symbol, chipSectorOf(x.symbol, x.industry || taxRec?.sector || ''));
  nameBySym.set(x.symbol, x.name || taxRec?.name || '');
  const bars = seriesMap[x.symbol];
  if (Array.isArray(bars)) {
    const m = new Map();
    for (let i = 0; i < bars.length; i++) m.set(bars[i][0], i);
    idxBySymDate.set(x.symbol, m);
  }
}

for (let sh = 0; sh <= maxReplay; sh++) {
  const targetDate = refBars[refBars.length - 1 - sh]?.[0] || '';
  if (!targetDate) continue;
  const rows = [];
  const secMap = new Map();
  const events = [];
  const bins = new Array(81).fill(0); // -4.0% to +4.0% in 0.1% increments
  const pcts = [];
  let bullCount = 0, bearCount = 0;

  for (const x of active) {
    const bars = seriesMap[x.symbol];
    if (!Array.isArray(bars)) continue;
    const end = idxBySymDate.get(x.symbol)?.get(targetDate);
    if (end == null || end < 24) continue;
    const cur = bars[end], prev = bars[end - 1];
    if (!cur || !prev || !finite(prev[4]) || prev[4] <= 0) continue;
    const pct = (cur[4] / prev[4] - 1) * 100;
    pcts.push(pct);
    if (pct > 0) bullCount++; else if (pct < 0) bearCount++;
    const binIdx = Math.max(0, Math.min(80, Math.round((Math.max(-4, Math.min(4, pct)) + 4) * 10)));
    bins[binIdx]++;

    let rngSum = 0, cnt = 0;
    for (let i = Math.max(1, end - 20); i < end; i++) {
      if (bars[i][4] > 0) { rngSum += ((bars[i][2] - bars[i][3]) / bars[i][4]) * 100; cnt++; }
    }
    const avgRng = cnt ? Math.max(0.6, rngSum / cnt) : 2.0;
    const disp = pct / avgRng;
    const chip = chipBySym.get(x.symbol) || 'OTHERS';
    const rec = { sym: x.symbol, name: nameBySym.get(x.symbol) || '', sector: chip, close: cur[4], pct, avgRng, disp, end, bars };
    rows.push(rec);
    if (!secMap.has(chip)) secMap.set(chip, { name: chip, sum: 0, up: 0, down: 0, stocks: [] });
    const sb = secMap.get(chip);
    sb.sum += pct;
    if (pct > 0) sb.up++; else if (pct < 0) sb.down++;
    sb.stocks.push(rec);
  }

  const bullTop = rows.filter(r => r.pct > 0).sort((a, b) => b.disp - a.disp).slice(0, 20);
  const bearTop = rows.filter(r => r.pct < 0).sort((a, b) => a.disp - b.disp).slice(0, 20);

  const packTile = (list, isBull) => list.map(r => {
    const sub = r.bars.slice(Math.max(0, r.end - 35), r.end + 1);
    let smc = null;
    if (SM?.analyze && sub.length >= 35) {
      const a = SM.analyze(sub);
      if (!a.error) {
        smc = {
          bias: a.bias || '',
          event: a.event || '',
          obN: a.openBlocks?.length || 0,
          fvgN: a.activeFvg?.length || 0,
          liqN: a.sweeps?.length || 0,
        };
        if (a.event && a.event !== 'No confirmed structure break') {
          events.push({ sym: r.sym, kind: a.event.includes('CHoCH') ? 'CHoCH' : 'BOS', text: a.event, bull: isBull });
        }
        for (const sw of (a.sweeps || []).slice(0, 1)) {
          events.push({ sym: r.sym, kind: 'SWEEP', text: sw.side, bull: sw.side.includes('Sell-side') });
        }
      }
    }
    return {
      sym: r.sym,
      name: r.name,
      sector: r.sector,
      close: round(r.close, 2),
      pct: round(r.pct, 2),
      avgRng: round(r.avgRng, 2),
      disp: round(r.disp, 2),
      c35: sub.map(b => round(b[4], 2)),
      smc,
    };
  });

  const bull = packTile(bullTop, true);
  const bear = packTile(bearTop, false);
  const chips = [...secMap.values()].map(s => ({
    name: s.name,
    pct: round(s.stocks.length ? s.sum / s.stocks.length : 0, 2),
    up: s.up,
    down: s.down,
    n: s.stocks.length,
    stocks: s.stocks.sort((a, b) => b.pct - a.pct).slice(0, 18).map(st => [st.sym, round(st.close, 2), round(st.pct, 2)]),
  })).sort((a, b) => b.pct - a.pct);

  frames.push({
    date: targetDate,
    total: rows.length,
    bullCount,
    bearCount,
    medianPct: round(medianSorted(pcts), 2),
    beadsBins: bins,
    chips,
    bull,
    bear,
    events: events.slice(0, 40),
  });
}

const tapePayload = { schema: 1, version, latest, generatedAt: new Date().toISOString(), frames };
const tapeJson = JSON.stringify(tapePayload);
assert(Buffer.byteLength(tapeJson) <= 6_000_000, `smarttape.json exceeds budget (${Buffer.byteLength(tapeJson)} bytes)`);
writeAtomic(path.join(outDir, 'smarttape.json'), tapeJson);
console.log(`Built smarttape.json: ${frames.length} replay frames; ${Buffer.byteLength(tapeJson)} bytes (total ${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// Publish suite-manifest.json pointer LAST, only after all versioned snapshot files succeed.
const DH = require('./data_health_engine.js');
const manifestPayload = DH.buildSuiteManifest({
  sessionDate: latest,
  revision: version,
  schemaVersion: 1,
  modelVersion: 't1-lab-v1',
  policyId: SW.POLICY_ID || 'EXEC_3PCT_V1',
  generatedAt: new Date().toISOString(),
  dependencies: {
    alphaLab: ['data/daily_picks.json'],
    swingLab: ['eod/swinglab.json'],
    crossLabCombined: ['data/daily_picks.json', 'eod/swinglab.json'],
    smartTape: ['eod/smarttape.json'],
    groups: ['eod/groups.json'],
  },
  preCapCounts: swingPayload.exportCounts.preCap,
  postCapCounts: swingPayload.exportCounts.postCap,
  files: {
    swinglab: { schema: swingPayload.schema, sessionDate: swingPayload.lastDate || latest, bytes: Buffer.byteLength(swingJson) },
    smarttape: { schema: tapePayload.schema, sessionDate: tapePayload.latest, bytes: Buffer.byteLength(tapeJson) },
  },
});
writeAtomic(path.join(outDir, 'suite-manifest.json'), JSON.stringify(manifestPayload));
console.log(`Published suite-manifest.json for session ${latest} (rev ${version})`);
