/* Smart Money Radar Workstation (#radar): Institutional Screener, Quality Gate, Scan.json Join, Custom Filters & Inspector */
(() => {
  'use strict';
  const BC = window.BC;
  const evidence = window.SwingEvidence;
  const COL_PREF = 'bc-radar-cols-v2';
  const SAVED_KEY = 'bc-radar-saved-v1';
  const DEFAULT_COLS = {
    grade: true, stage: true, sector: true, r1: true, r21: false, turn: true, gap: true,
    rvol: true, udvr: false, rs: true, eps: true, sales: false, inst: true,
    adr: false, bulk: true, score: true, badges: true, why: false,
  };
  let cols = { ...DEFAULT_COLS };
  try { cols = { ...DEFAULT_COLS, ...JSON.parse(localStorage.getItem(COL_PREF) || '{}') }; } catch {}

  const DEFAULT_STATE = () => ({
    view: 'discovery',
    filter: 'aplus',
    qualityGate: true,
    excludeEarlyWatch: false,
    stageFilter: '',
    volClassFilter: '',
    basePatternFilter: '',
    resultsPreset: 'all',
    sector: '',
    search: '',
    minRs: 0,
    minPrice: 0,
    minTurn: 0,
    maxAdr: 0,
    minRvol: 0,
    minUdvr: 0,
    gapWin: '',
    minEps: '',
    minSales: '',
    minPat: '',
    minAnnual: '',
    growthMode: '',
    risingMargin: false,
    reportedZero: false,
    excludeResults: false,
    maxRisk: '',
    instFilter: '',
    stage2Only: false,
    hideExtended: false,
    hideFailed: false,
    hideRedFlags: false,
    sortKey: 'score',
    sortDir: -1,
    limit: 60,
    drawerOpen: false,
    showMovers: false,
    selected: '',
  });
  let state = DEFAULT_STATE();
  let beforeBO = null;
  // Restore the previous filters when leaving 3BO so its independent
  // liquidity settings do not change other screens.
  function enterBO() {
    if (state.filter !== '3bo') beforeBO = state;
    state = { ...DEFAULT_STATE(), filter: '3bo', sortKey: 'r1', qualityGate: false };
  }
  function leaveBO() {
    if (state.filter === '3bo') state = beforeBO || DEFAULT_STATE();
    beforeBO = null;
  }
  function applyUrlSetup() {
    if (typeof URLSearchParams === 'undefined') return;
    const sp = new URLSearchParams(window.location?.search).get('setup');
    if (sp === '3bo') enterBO();
    else if (sp === 'swing') { leaveBO(); state = { ...DEFAULT_STATE(), view: 'swing' }; }
    else if (sp === 'emerging') { leaveBO(); state = { ...DEFAULT_STATE(), filter: 'emerging', qualityGate: false }; }
    else if (sp === 'postresults') { leaveBO(); state = { ...DEFAULT_STATE(), filter: 'postresults', qualityGate: false }; }
    else if (sp === 'aplus') { leaveBO(); state = { ...DEFAULT_STATE(), filter: 'aplus', qualityGate: true }; }
  }
  applyUrlSetup();
  let cache = { key: '', rows: [], sectors: [], strongest: [], weakest: [], qualityPass: 0 };

  let scanMap = null;
  let scanVersion = '';
  let scanLatest = '';
  let scanCoverage = null;
  let scanLoaded = false;
  let scanFailed = false;
  let scanPromise = null;
  let scanRequestedFor = '';

  function syncFromSharedScan() {
    const shared = BC.getScanSnapshot?.();
    if (!shared || !shared.loaded) return false;
    scanLoaded = true;
    if (shared.status === 'ready' && shared.map) {
      scanMap = shared.map;
      scanVersion = shared.version;
      scanLatest = shared.latest;
      scanCoverage = shared.coverage;
      scanFailed = false;
      return true;
    }
    scanFailed = true;
    return false;
  }

  function loadScanJson(host, force = false) {
    // Retry a mismatched scan once when Sync moves the terminal to a new version.
    const target = typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version;
    if (!force && syncFromSharedScan() && (!target || scanVersion === target || scanRequestedFor === target)) {
      return Promise.resolve(scanMap);
    }
    if (typeof BC.loadScanSnapshot === 'function') {
      if (scanLoaded && !force && (!target || scanVersion === target || scanRequestedFor === target)) return Promise.resolve(scanMap);
      scanRequestedFor = target;
      return BC.loadScanSnapshot(force).then(() => {
        syncFromSharedScan();
        if (host && host.isConnected && window.BCHub?.current?.() === 'radar') render(host);
        return scanMap;
      });
    }
    if (scanLoaded && !force && (!target || scanVersion === target || scanRequestedFor === target)) return Promise.resolve(scanMap);
    if (scanPromise) return scanPromise;
    if (typeof fetch !== 'function') return Promise.resolve(null);
    scanRequestedFor = target;
    scanFailed = false;
    scanPromise = fetch('./eod/scan.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j?.schema === 't1-india-scan-v1' && Array.isArray(j.rows) && j.rows.length) {
          const m = new Map();
          for (const row of j.rows) {
            if (row?.symbol) m.set(String(row.symbol).toUpperCase(), row);
          }
          scanMap = m;
          scanVersion = j.version;
          scanLatest = j.latest;
          scanCoverage = j.coverage;
          scanFailed = false;
        } else {
          scanFailed = true;
        }
      })
      .catch(() => { scanFailed = true; })
      .finally(() => {
        scanLoaded = true;
        scanPromise = null;
        if (host && host.isConnected && window.BCHub?.current?.() === 'radar') render(host);
      });
    return scanPromise;
  }

  function saveCols() {
    try { localStorage.setItem(COL_PREF, JSON.stringify(cols)); } catch {}
  }

  function getSavedViews() {
    const raw = BC.readStore(SAVED_KEY, []);
    return Array.isArray(raw) ? raw.filter(v => v && typeof v.name === 'string' && v.state && typeof v.state === 'object') : [];
  }

  function gradeFor(score, failed, rfLevel) {
    if (failed || rfLevel === 'CRITICAL' || score < 30) return { label: 'Avoid', cls: 'neg' };
    if (score >= 82 && rfLevel !== 'ELEVATED') return { label: 'A+', cls: 'pos' };
    if (score >= 68) return { label: 'A', cls: 'pos' };
    if (score >= 52) return { label: 'B', cls: 'info' };
    return { label: 'C', cls: 'warn' };
  }

  function buildData(snap, scan, requireScan) {
    const ds = BC.getDealsState?.() || {};
    const mc = BC.getMcSnapshot?.() || {};
    const liveEvRaw = BC.getLiveEvents?.();
    const liveEv = Array.isArray(liveEvRaw) ? liveEvRaw : (Array.isArray(liveEvRaw?.events) ? liveEvRaw.events : []);
    const events = evidence.eventWindow(liveEvRaw);
    const ownDeltaMap = BC.getOwnershipDeltaMap?.() || new Map();
    const dealRawMap = BC.getDealsBySym();
    const key = `${events.today}|${events.fresh}|${snap.mode}|${snap.latest}|${snap.active.length}|${requireScan}|${scan ? scanVersion : ''}|${ds.loaded ? ds.windowEnd + ':' + ds.count : '0'}|${liveEv.length}|${ownDeltaMap.size}|${dealRawMap.size}|${(snap.sectors || []).length}|${Object.keys(mc?.m || {}).length}`;
    // The ownership overlay can finish after the events file with no change
    // in row counts. Invalidate on the data object, not just the count.
    if (cache.key === key && cache.mc === mc && cache.dealRawMap === dealRawMap && cache.liveEvRaw === liveEvRaw && cache.scan === scan && cache.metrics === snap.metrics) return cache;
    const checksReady = !requireScan || !!(mc.liveMeta && liveEvRaw && ds.loaded);

    const deals30 = BC.getAllDealSummaries?.(30)?.bySym || new Map();

    const evBySym = new Map();
    for (const ev of liveEv) {
      const s = String(ev?.symbol || '').toUpperCase();
      if (!s) continue;
      if (!evBySym.has(s)) evBySym.set(s, []);
      evBySym.get(s).push(ev);
    }

    const strongSectors = new Set((snap.sectors || []).filter(s => s.quadrant === 'Leading' || s.quadrant === 'Improving').map(s => s.name));
    const secMap = new Map((snap.sectors || []).map(s => [s.name, s]));
    const symToSector = new Map();
    for (const s of (snap.sectors || [])) for (const m of (s.members || [])) symToSector.set(m.symbol, s.name);

    const rows = [];
    let qualityPass = 0;

    for (const x of snap.active) {
      if (x.stale || x.excluded || x.unverifiedBridge || x.adjustmentStatus === 'unresolved' || x.date !== snap.latest) continue;
      const sym = x.symbol;
      const sc = scan?.get(sym) || null;
      // The published scan is the common-equity allowlist for this EOD build.
      // Do not silently reintroduce ETFs while the join is loading or offline.
      if (requireScan && (!sc || sc.date !== snap.latest || sc.close !== x.close)) continue;
      const bars = snap.series(sym) || [];
      const ind = bars.length >= 25 && window.BCIntel?.indicatorSnapshot ? window.BCIntel.indicatorSnapshot(bars) : null;

      // Resolve canonical sector & name cleanly using scan.json / taxonomy first.
      let secName = sc?.sector || '';
      if (!secName && window.BCGroups?.resolveTaxonomy) {
        const t = window.BCGroups.resolveTaxonomy(sym, x, null);
        if (t?.sector && t.sector !== 'Unknown sector') secName = t.sector;
      }
      if (!secName) secName = x.industry || symToSector.get(sym) || '';
      const dispName = sc?.name || x.name || mc?.m?.[sym]?.[0] || '';

      const r1 = BC.finite(x.change) ? x.change : (bars.length >= 2 && bars.at(-2)[4] > 0 ? (bars.at(-1)[4] / bars.at(-2)[4] - 1) * 100 : NaN);
      const r5 = BC.finite(sc?.ret5) ? sc.ret5 : (bars.length >= 6 && bars.at(-6)[4] > 0 ? (bars.at(-1)[4] / bars.at(-6)[4] - 1) * 100 : NaN);
      const r21 = BC.finite(x.ret21) ? x.ret21 : (BC.finite(sc?.ret21) ? sc.ret21 : NaN);
      const r63 = BC.finite(x.ret63) ? x.ret63 : (BC.finite(sc?.ret63) ? sc.ret63 : NaN);
      const rs = BC.finite(x.rs) ? x.rs : (BC.finite(sc?.rs) ? sc.rs : null);
      const rsDelta = BC.finite(x.rsDelta) ? x.rsDelta : null;
      // Breakout confirmation uses the prior 20 sessions, separate from the scan's RVOL50.
      const rvol20 = BC.finite(x.rvol) ? x.rvol : NaN;
      const rvol = sc ? sc.rvol50 : rvol20;
      const udvr = BC.finite(sc?.upDownVolumeRatio) ? sc.upDownVolumeRatio : (BC.finite(ind?.udvr20) ? ind.udvr20 : NaN);
      const adr = BC.finite(x.adr) ? x.adr : (BC.finite(sc?.adr20) ? sc.adr20 : (BC.finite(ind?.adr20Pct) ? ind.adr20Pct : NaN));
      const near = BC.finite(x.near) ? x.near : (BC.finite(sc?.fromHigh) ? sc.fromHigh : NaN);
      const turn = BC.finite(x.turn) ? x.turn : NaN;
      const gap = BC.finite(x.gap) ? x.gap : NaN;

      const stage2 = BC.finite(x.s50) && BC.finite(x.s200) && x.close > x.s50 && x.s50 > x.s200;
      const below200 = BC.finite(x.s200) && x.close < x.s200;
      const maAligned = stage2 && BC.finite(x.s20) && x.close > x.s20 && x.s20 > x.s50;
      const minerviniPass = !!sc?.minervini?.pass;
      const minerviniScore = BC.finite(sc?.minervini?.score) ? sc.minervini.score : NaN;
      const canslimTechScore = BC.finite(sc?.canslim?.technicalScore) ? sc.canslim.technicalScore : NaN;
      const epsYoy = BC.finite(sc?.fundamentals?.epsYoy) ? sc.fundamentals.epsYoy : NaN;
      const revYoy = BC.finite(sc?.fundamentals?.revenueYoy) ? sc.fundamentals.revenueYoy : NaN;
      const hasGrowthData = BC.finite(epsYoy) || BC.finite(revYoy);
      const canslimFundScore = hasGrowthData && BC.finite(sc?.canslim?.fundamentalScore) ? sc.canslim.fundamentalScore : NaN;
      const fundChecks = sc?.canslim?.fundamentalAvailable ?? 0;
      const annualYear = sc?.fundamentals?.annualEpsYear;
      const patYoy = BC.finite(sc?.fundamentals?.patYoy) ? sc.fundamentals.patYoy : NaN;
      const f = sc?.fundamentals;
      const annualGrowth = f?.annualEpsGrowth;
      let earnings = evidence.earnings(mc, sym, snap.latest);
      if (earnings.latest && (!f || earnings.latest.end !== f.latestQuarter || earnings.filed !== f.filed ||
          earnings.basis !== f.basis || earnings.latest.eps !== f.epsYoy || earnings.latest.sales !== f.revenueYoy ||
          earnings.latest.pat !== f.patYoy)) {
        earnings = { label: 'Incomplete', reason: 'Filing and dated scan do not match.' };
      }
      const pledgeRow = mc?.pledge?.[sym];
      const pledge = evidence.recent(pledgeRow?.[0], snap.latest) && BC.finite(pledgeRow[1]) &&
        pledgeRow[1] >= 0 && pledgeRow[1] <= 100 ? pledgeRow[1] : null;
      const resultsDate = events.results.get(sym) || '';

      // Ownership (quarterly FII/DII Δ in pp; scan.json carries combined fiiDiiChangePp)
      const own = ownDeltaMap.get(sym) || null;
      const fiiD = own && BC.finite(own.change) ? own.change : (BC.finite(sc?.ownership?.fiiDelta) ? sc.ownership.fiiDelta : NaN);
      const diiD = own && BC.finite(own.dii) ? own.dii : (BC.finite(sc?.ownership?.diiDelta) ? sc.ownership.diiDelta : NaN);
      const instDelta = BC.finite(fiiD) && BC.finite(diiD)
        ? fiiD + diiD
        : (BC.finite(sc?.ownership?.fiiDiiChangePp) ? sc.ownership.fiiDiiChangePp : NaN);
      const dualInstUp = BC.finite(fiiD) && BC.finite(diiD) && fiiD > 0 && diiD > 0;
      const anyInstUp = (BC.finite(fiiD) && fiiD > 0) || (BC.finite(diiD) && diiD > 0) || (BC.finite(instDelta) && instDelta > 0);

      // Works even without lazy OHLCV bars!
      const ext50Pct = BC.finite(x.s50) && x.s50 > 0 ? ((x.close - x.s50) / x.s50) * 100 : NaN;
      const extended = !!x.extended || (BC.finite(ext50Pct) && ext50Pct > 18) || (BC.finite(gap) && gap > 5);
      const actionablePivot = BC.finite(gap) && gap >= -5 && gap <= 3.5;

      const near52 = BC.finite(near) && near >= -15;
      const nearTight52 = BC.finite(near) && near >= -6;
      const volExp = BC.finite(rvol) && rvol >= 1.5;
      const unusualVol = BC.finite(rvol) && rvol >= 2.2;
      const rsLeader = rs !== null && rs >= 80;
      const momImp = rsDelta !== null && rsDelta >= 5;
      const secLead = strongSectors.has(secName);
      const { pivot, low20, distance: evRiskPct, confirmed } = evidence.levels(x);
      const bo = confirmed && !extended;
      const tightBase = !!(x.vcp || x.tight || x.contraction || x.swing?.three || x.dry);
      const approaching = (!!x.ready || !!x.vcp || (tightBase && actionablePivot)) && !x.failed;
      const pullback = !!(x.swing?.pull || x.swing?.seed || (stage2 && !extended && BC.finite(x.s20) && x.close >= x.s20 * 0.98 && x.close <= x.s20 * 1.03 && BC.finite(r21) && r21 > 0)) && !x.failed;
      const weak = rs !== null && rs <= 25 && BC.finite(x.s50) && x.close < x.s50;

      // Red flags (governance / promoter pledge / auditor / regulatory)
      const rf = window.BCRedFlags?.analyze
        ? window.BCRedFlags.analyze(sym, { mc, tech: x, events: evBySym.get(sym) || [], deals: dealRawMap.get(sym) || [] })
        : { score: 0, level: 'CLEAN', flags: [] };
      const severeFlag = rf.level === 'CRITICAL' || rf.level === 'HIGH' || rf.level === 'ELEVATED';

      // Bulk/block net-of-flip 30D
      const dealSum = deals30.get(sym) || null;
      const dealNetCr = dealSum && BC.finite(dealSum.netCr) ? dealSum.netCr : NaN;
      const dealBlockCr = dealSum && BC.finite(dealSum.blockBuyCr) ? dealSum.blockBuyCr : NaN;
      const hasBulkBuy = !!(dealSum && dealSum.netCr >= 5 && dealSum.dirBuyCount > 0);
      const isMatchedBlock = !!(dealSum && dealSum.isMatchedBlock);

      // Institutional Quality Gate (kills penny, illiquid, wild whipsaw, failed, extended & red-flag stocks!)
      const passPrice = x.close >= 50;
      const passLiq = BC.finite(turn) && turn >= 5;
      const passAdr = BC.finite(adr) && adr > 0 && adr <= 6.0;
      const passQuality = checksReady && passPrice && passLiq && passAdr && !x.failed && !extended && !severeFlag;
      if (passQuality) qualityPass++;

      // Optional lazy-bar extras when available
      const sqzOn = !!ind?.squeeze?.on;
      const sqzRel = !!ind?.squeeze?.released;
      const ppFired = !!ind?.pocketPivot?.fired;

      // Unified A+ Evaluation via BCAplus + BCEarnings (Single Source of Truth)
      const liveFundObj = BC.getLiveFundamentals?.() || null;
      const ea = window.BCEarnings?.analyzeCompany
        ? window.BCEarnings.analyzeCompany(sym, { mc, liveFundamentals: liveFundObj, events: evBySym.get(sym) || [], deals: dealRawMap.get(sym) || [] }, { sector: secName, industry: sc?.group || x.industry || '' })
        : null;
      const secObj = secMap.get(secName) || null;
      const aplus = window.BCAplus?.evaluateStock
        ? window.BCAplus.evaluateStock(sym, {
            tech: x,
            bars: null,
            rawBars: null,
            scanRow: sc,
            precomputed: sc?.aplus || null,
            earnings: ea,
            sectorInfo: secObj,
            industryMedianRet21: secObj?.r21 ?? null,
            redFlags: rf,
            nextResultsDate: resultsDate || null,
            latestSession: snap.latest,
          })
        : null;

      // Latest quarterly results drift when event exists
      const resEv = (evBySym.get(sym) || []).find(ev => Array.isArray(ev?.tags) && ev.tags.includes('financial_results')) || null;
      const postResult = resEv && window.BCPostResults?.evaluateEvent
        ? window.BCPostResults.evaluateEvent(sym, {
            announcementDate: resEv.date,
            timeIst: resEv.time_ist || null,
            filedUrl: resEv.url || null,
            headline: resEv.summary || resEv.title || 'Quarterly Results',
            bars: bars.length >= 25 ? bars : null,
            earnings: ea,
            sectorRet21: secObj?.r21 ?? null,
          })
        : null;

      const finalScore = aplus ? aplus.score : 0;
      const grade = gradeFor(finalScore, !!x.failed || aplus?.stage === 'FAILED', rf.level);
      const exclusionReasons = [];
      if (!checksReady) exclusionReasons.push('Pending filings/events/deals checks');
      if (!passPrice) exclusionReasons.push('Price < ₹50');
      if (!passLiq) exclusionReasons.push('ADTV20 < ₹5 Cr');
      if (!passAdr) exclusionReasons.push(`ADR ${BC.finite(adr) ? adr.toFixed(1) + '%' : 'missing'} > 6%`);
      if (extended) exclusionReasons.push('Extended (>18% above 50D or >5% past pivot)');
      if (x.failed) exclusionReasons.push('Failed setup');
      if (severeFlag) exclusionReasons.push(`Red flag (${rf.level})`);
      for (const issue of aplus?.eligibilityIssues || []) if (!exclusionReasons.includes(issue)) exclusionReasons.push(issue);
      const breakdown = aplus ? [
        [`Price Strength (${aplus.pillarScores.price}/20)`, aplus.pillarScores.price],
        [`Vol & Accum (${aplus.pillarScores.volume}/15)`, aplus.pillarScores.volume],
        [`Base Quality (${aplus.pillarScores.base}/15)`, aplus.pillarScores.base],
        [`Fundamentals (${aplus.pillarScores.fundamentals}/20)`, aplus.pillarScores.fundamentals],
        [`Sector Lead (${aplus.pillarScores.sector}/10)`, aplus.pillarScores.sector],
        [`Risk & Entry (${aplus.pillarScores.risk}/20)`, aplus.pillarScores.risk],
      ] : [];
      // True structural risk % — NEVER capped or artificially reduced
      const estRiskPct = aplus && BC.finite(aplus.trueRiskPct) ? aplus.trueRiskPct
        : (BC.finite(evRiskPct) ? evRiskPct : (BC.finite(x.swing?.low) && x.swing.low > 0 && x.swing.low < x.close ? ((x.close - x.swing.low) / x.close) * 100 : NaN));

      const effEpsYoy = ea?.growth?.epsYoy ?? epsYoy;
      const effRevYoy = ea?.growth?.revYoy ?? revYoy;
      const effPatYoy = ea?.growth?.patYoy ?? patYoy;

      rows.push({
        symbol: sym,
        name: dispName,
        sector: secName,
        group: sc?.group || '',
        close: x.close,
        r1, r5, r21, r63,
        turn, adr, gap, near, ext50Pct, estRiskPct, pivot, low20, rvol20,
        earnings, annualGrowth, pledge, resultsDate, eventsFresh: events.fresh,
        isin: sc?.listing?.isin || '', annualBasis: f?.annualEpsBasis || '', annualSource: f?.annualEpsSourceUrl || '',
        rvol, udvr, rvolDays: sc ? 50 : 20,
        rs, rsDelta,
        minerviniPass, minerviniScore, canslimFundScore, canslimTechScore, fundChecks, annualYear,
        epsYoy: BC.finite(effEpsYoy) ? effEpsYoy : NaN,
        revYoy: BC.finite(effRevYoy) ? effRevYoy : NaN,
        patYoy: BC.finite(effPatYoy) ? effPatYoy : NaN,
        fiiD, diiD, instDelta, dualInstUp, anyInstUp,
        stage2, below200, maAligned, near52, nearTight52, volExp, unusualVol, rsLeader, momImp, secLead,
        bo, approaching, tightBase, pullback, weak, actionablePivot,
        vcp: !!x.vcp, tight: !!(x.tight || x.swing?.three), dry: !!x.dry,
        failed: !!x.failed, extended,
        sqzOn, sqzRel, ppFired,
        rf, severeFlag,
        dealSum, dealNetCr, dealBlockCr, hasBulkBuy, isMatchedBlock,
        passQuality, passPrice, passLiq, passAdr,
        ea, aplus, postResult,
        stage: aplus?.stage || 'REVIEW',
        basePattern: aplus?.base?.pattern || (x.vcp ? 'VCP' : x.tight ? 'Tight' : '—'),
        volClass: aplus?.volume?.classification || 'Insufficient evidence',
        emergingLeader: !!aplus?.emergingLeader,
        aplusEligible: !!aplus?.aplusEligible,
        exclusionReasons,
        historyBasis: aplus?.historyBasis || 'snapshot_proxy',
        score: finalScore,
        grade: grade.label,
        gradeCls: grade.cls,
        breakdown,
        why: [aplus?.stage, aplus?.base?.pattern, aplus?.volume?.classification, ea?.acceleration?.epsAccelerating ? 'EPS Accel' : '']
          .filter(Boolean).join(' · ') || (weak ? 'Weak RS below 50 DMA' : 'Neutral tape'),
      });
    }

    rows.sort((a, b) => window.BCAplus?.compareRows
      ? window.BCAplus.compareRows(a, b)
      : (b.score - a.score || (BC.finite(b.rs) ? b.rs : -Infinity) - (BC.finite(a.rs) ? a.rs : -Infinity) || (BC.finite(b.turn) ? b.turn : -Infinity) - (BC.finite(a.turn) ? a.turn : -Infinity) || a.symbol.localeCompare(b.symbol)));
    const by1d = rows.filter(r => BC.finite(r.r1) && r.passQuality).sort((a, b) => b.r1 - a.r1);
    cache = {
      key, mc, dealRawMap, liveEvRaw, checksReady, events, scan, metrics: snap.metrics,
      rows,
      qualityPass,
      sectors: snap.sectors || [],
      strongest: by1d.slice(0, 6),
      weakest: by1d.slice(-6).reverse(),
    };
    return cache;
  }

  function matchesPreset(r, f) {
    if (f === '3bo') return !!r.boSignal && (!state.boPro || r.boSignal.pro);
    if (f === 'swing') {
      return !r.failed && BC.finite(r.close) && r.close >= 30 && BC.finite(r.turn) && r.turn >= 2 &&
        r.rs !== null && r.rs >= 80 && r.stage2 && (!BC.finite(r.gap) || r.gap <= 5);
    }
    if (f === 'aplus') {
      const stages = state.excludeEarlyWatch
        ? ['NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST']
        : ['EARLY WATCH', 'NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST'];
      return r.passQuality && r.aplusEligible && stages.includes(r.stage);
    }
    if (f === 'emerging') return r.emergingLeader && !r.failed && !r.severeFlag;
    if (f === 'nearpivot') return r.stage === 'NEAR PIVOT' && !r.failed;
    if (f === 'confirmed') return r.stage === 'CONFIRMED BREAKOUT';
    if (f === 'retest') return r.stage === 'RETEST';
    if (f === 'postresults') {
      return !!r.postResult && (state.resultsPreset === 'all' || r.postResult.presetsMatched.includes(state.resultsPreset));
    }
    if (f === 'minervini') return r.minerviniPass && !r.failed;
    if (f === 'canslim') return r.rs !== null && r.rs >= 80 && !r.failed && ((BC.finite(r.epsYoy) && r.epsYoy >= 15) || (BC.finite(r.revYoy) && r.revYoy >= 15 && !(BC.finite(r.epsYoy) && r.epsYoy < 0)));
    if (f === 'vcp') return r.stage2 && r.tightBase && !r.failed && !r.extended;
    if (f === 'breakout') return (r.bo || r.stage === 'CONFIRMED BREAKOUT') && r.rs !== null && r.rs >= 70 && !r.failed;
    if (f === 'pullback') return r.pullback;
    if (f === 'momentum') return r.maAligned && r.rs !== null && r.rs >= 85 && BC.finite(r.r21) && r.r21 > 0 && (!BC.finite(r.udvr) || r.udvr >= 1.15) && !r.failed;
    if (f === 'smart') return (r.dualInstUp || r.hasBulkBuy || (BC.finite(r.instDelta) && r.instDelta >= 0.5)) && !r.failed;
    if (f === 'bulk') return r.hasBulkBuy;
    if (f === 'blocks') return r.isMatchedBlock;
    if (f === 'volume') return r.volExp && BC.finite(r.r1) && r.r1 >= 0 && !r.failed;
    if (f === 'weak') return r.weak || r.failed || r.severeFlag || r.stage === 'FAILED';
    return true;
  }

  function matchesPriceAndSector(r, st) {
    if (st.sector && r.sector !== st.sector) return false;
    return !(st.minPrice > 0) || (BC.finite(r.close) && r.close >= st.minPrice);
  }

  function matchesCustom(r, st) {
    if (st.qualityGate && !['weak', 'swing', 'emerging', 'postresults'].includes(st.filter) && !r.passQuality) return false;
    if (!matchesPriceAndSector(r, st)) return false;
    if (st.stageFilter && r.stage !== st.stageFilter) return false;
    if (st.volClassFilter && r.volClass !== st.volClassFilter) return false;
    if (st.basePatternFilter && r.basePattern !== st.basePatternFilter) return false;
    if (st.minRs > 0 && (r.rs === null || r.rs < st.minRs)) return false;
    if (st.minTurn > 0 && (!BC.finite(r.turn) || r.turn < st.minTurn)) return false;
    if (st.maxAdr > 0 && (!BC.finite(r.adr) || r.adr > st.maxAdr)) return false;
    if (st.minRvol > 0 && (!BC.finite(r.rvol) || r.rvol < st.minRvol)) return false;
    if (st.minUdvr > 0 && (!BC.finite(r.udvr) || r.udvr < st.minUdvr)) return false;
    if (st.gapWin === 'tight' && !(BC.finite(r.gap) && r.gap >= -5 && r.gap <= 3)) return false;
    if (st.gapWin === 'very' && !(BC.finite(r.gap) && r.gap >= -3 && r.gap <= 2)) return false;
    if (st.gapWin === 'under' && !(BC.finite(r.gap) && r.gap >= -8 && r.gap <= 0)) return false;
    if (st.gapWin === 'above' && !(BC.finite(r.gap) && r.gap > 0 && r.gap <= 5)) return false;
    if (st.minEps !== '' && !(BC.finite(r.epsYoy) && r.epsYoy >= Number(st.minEps))) return false;
    if (st.minSales !== '' && !(BC.finite(r.revYoy) && r.revYoy >= Number(st.minSales))) return false;
    if (st.minPat !== '' && !(BC.finite(r.patYoy) && r.patYoy >= +st.minPat)) return false;
    if (st.minAnnual !== '' && !(BC.finite(r.annualGrowth) && r.annualGrowth >= +st.minAnnual)) return false;
    if (st.maxRisk !== '' && !(BC.finite(r.estRiskPct) && r.estRiskPct <= +st.maxRisk)) return false;
    if (st.growthMode === 'supported' && !r.earnings.supported) return false;
    if (st.growthMode === 'accelerating' && !r.earnings.accelerating) return false;
    if (st.risingMargin && !(r.earnings.latest?.margin > 0)) return false;
    if (st.reportedZero && r.pledge !== 0) return false;
    if (st.excludeResults && (!r.eventsFresh || r.resultsDate)) return false;
    if (st.instFilter === 'fii' && !(BC.finite(r.fiiD) && r.fiiD > 0)) return false;
    if (st.instFilter === 'dii' && !(BC.finite(r.diiD) && r.diiD > 0)) return false;
    if (st.instFilter === 'both' && !r.dualInstUp) return false;
    if (st.instFilter === 'bulk' && !r.hasBulkBuy) return false;
    if (st.stage2Only && !r.stage2) return false;
    if (st.hideExtended && r.extended) return false;
    if (st.hideFailed && r.failed) return false;
    if (st.hideRedFlags && r.severeFlag) return false;
    return true;
  }

  function stageBadgeCls(stage) {
    if (stage === 'CONFIRMED BREAKOUT' || stage === 'RETEST') return 'pos';
    if (stage === 'NEAR PIVOT' || stage === 'EARLY WATCH') return 'info';
    if (stage === 'EXTENDED' || stage === 'REVIEW') return 'warn';
    if (stage === 'FAILED') return 'neg';
    return '';
  }

  function showScoreModal(sel, latestDate) {
    if (!sel) return;
    let d = document.getElementById('smrFormulaDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'smrFormulaDialog';
      d.className = 'sd-dialog';
      d.style.width = 'min(640px, 95vw)';
      document.body.appendChild(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }
    const ap = sel.aplus;
    const w = window.BCAplus?.SCORE_WEIGHTS || { price: 20, volume: 15, base: 15, fundamentals: 20, sector: 10, risk: 20 };
    const rowHtml = (title, pts, maxPts, reasons = []) => `
      <div style="border:1px solid var(--bc-line);border-radius:8px;padding:8px 10px">
        <div style="display:flex;justify-content:space-between;align-items:center"><strong>${BC.esc(title)}</strong><strong>${BC.fmt(pts, 1)} / ${maxPts}</strong></div>
        <div class="smr-meter" style="margin:5px 0"><i style="width:${Math.min(100, (pts / maxPts) * 100)}%;background:var(--bc-accent)"></i></div>
        <div class="bc-panel-meta">${reasons.length ? reasons.map(x => BC.esc(x)).join(' · ') : 'No qualifying inputs on current session'}</div>
      </div>`;
    d.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <div><h3 style="margin:0">${BC.esc(sel.symbol)} · A+ Setup Score Formula (${sel.score}/100)</h3>
      <div class="bc-panel-meta">Stage: <strong>${BC.esc(sel.stage)}</strong> · As of ${BC.esc(latestDate || '—')} · Data confidence ${ap?.dataConfidencePct ?? '—'}%</div></div>
      <button type="button" class="bc-btn sm" id="smrFormulaClose">Close ×</button>
    </div>
    <div class="bc-note warn" style="margin-bottom:10px;font-size:11.5px">${BC.esc(ap?.formulaDisclaimer || 'Research hypothesis score — NOT a probability of success.')}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      ${rowHtml('1. Price Strength', ap?.pillarScores?.price ?? 0, w.price, ap?.reasons?.price)}
      ${rowHtml('2. Volume & Accumulation', ap?.pillarScores?.volume ?? 0, w.volume, ap?.reasons?.volume)}
      ${rowHtml('3. Base Quality', ap?.pillarScores?.base ?? 0, w.base, [`${ap?.base?.pattern || '—'} · Depth ${ap?.base?.baseDepthPct ?? '—'}%`, ap?.base?.isGenuineVcp ? 'Tightening VCP contractions verified' : ''].filter(Boolean))}
      ${rowHtml('4. Fundamentals & Earnings', ap?.pillarScores?.fundamentals ?? 0, w.fundamentals, ap?.reasons?.fundamentals)}
      ${rowHtml('5. Sector Leadership', ap?.pillarScores?.sector ?? 0, w.sector, ap?.reasons?.sector)}
      ${rowHtml('6. Trade Risk & Entry Quality', ap?.pillarScores?.risk ?? 0, w.risk, ap?.reasons?.risk)}
    </div>
    ${ap?.missingInputs?.length ? `<div class="bc-note info" style="margin-top:10px;font-size:11.5px"><strong>Missing inputs (awarded 0 pts, never guessed):</strong> ${BC.esc(ap.missingInputs.join(', '))}</div>` : ''}
    ${ap?.eligibilityIssues?.length ? `<div class="bc-panel-meta" style="margin-top:8px"><strong>Eligibility blockers:</strong> ${BC.esc(ap.eligibilityIssues.join(' · '))}</div>` : '<div class="bc-panel-meta" style="margin-top:8px;color:var(--bc-pos)">Passes all default A+ eligibility checks.</div>'}`;
    d.querySelector('#smrFormulaClose').onclick = () => d.close();
    d.showModal();
  }

  function fmtInstCell(r) {
    const parts = [];
    if (BC.finite(r.fiiD)) parts.push(`<span class="${BC.clsSign(r.fiiD)}">F${BC.fmtSigned(r.fiiD, 1)}</span>`);
    if (BC.finite(r.diiD)) parts.push(`<span class="${BC.clsSign(r.diiD)}">D${BC.fmtSigned(r.diiD, 1)}</span>`);
    if (!parts.length && BC.finite(r.instDelta)) return `<span class="${BC.clsSign(r.instDelta)}" title="Combined FII+DII pp change from scan.json">F+D${BC.fmtSigned(r.instDelta, 1)}</span>`;
    return parts.length ? parts.join(' ') : '<span class="muted">—</span>';
  }

  function renderInspector(sel, watchSet) {
    if (!sel && state.filter === '3bo') return '';
    if (!sel) return `<aside class="bc-panel smr-detail"><div class="bc-empty">No matching stocks — relax filters or toggle Quality Gate off to widen the scan.</div></aside>`;
    const starred = watchSet.has(sel.symbol);
    const rfCls = sel.rf.level === 'CRITICAL' || sel.rf.level === 'ELEVATED' || sel.rf.level === 'HIGH' ? 'neg' : sel.rf.level === 'WATCH' ? 'warn' : 'pos';
    const ap = sel.aplus;
    const contractionsTxt = ap?.base?.contractions?.length
      ? ap.base.contractions.map(c => `C${c.index}: −${c.depthPct}%`).join(' → ')
      : sel.historyBasis === 'precomputed_full_build'
        ? `Precomputed from full EOD build (${ap?.base?.contractionCount || 0} contractions)`
        : 'Summary proxy (precomputed evidence unavailable)';
    return `<aside class="bc-panel smr-detail" aria-label="Selected stock inspector">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--bc-line)">
        <div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em">${BC.esc(sel.symbol)}</span>
            <span class="bc-pill ${sel.gradeCls}">${sel.grade}</span>
            <span class="bc-pill ${stageBadgeCls(sel.stage)}">${BC.esc(sel.stage)}</span>
          </div>
          <div class="bc-panel-meta">${BC.esc(sel.name || sel.sector || 'NSE Equity')}</div>
          ${sel.group ? `<div class="bc-panel-meta" style="font-size:10px">${BC.esc(sel.sector)} · ${BC.esc(sel.group)}</div>` : ''}
        </div>
        <div style="text-align:right">
          <div style="font-size:15px;font-weight:650">₹${BC.fmt(sel.close, 2)}</div>
          <div class="${BC.clsSign(sel.r1)}" style="font-size:11.5px">${BC.fmtSigned(sel.r1, 2, '%')}</div>
        </div>
      </div>

      ${sel.boSignal ? window.BCThreeBO.inspector(sel.boSignal) : ''}
      ${window.SwingScreen.mini(sel)}
      <div class="bc-kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="bc-kpi" style="padding:8px 10px"><small>RS · Δ21D</small><strong style="font-size:15px">${sel.rs ?? '—'}</strong><span>Δ ${sel.rsDelta !== null ? BC.fmtSigned(sel.rsDelta, 0, '') : '—'} · Off 52W ${BC.fmtSigned(sel.near, 1, '%')}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>RVOL ${sel.rvolDays}D · UDVR</small><strong style="font-size:15px" class="${sel.volExp ? 'bc-pos' : ''}">${BC.finite(sel.rvol) ? BC.fmt(sel.rvol, 2) + '×' : '—'}</strong><span>UDVR ${BC.finite(sel.udvr) ? BC.fmt(sel.udvr, 2) + '×' : '—'} · ${BC.esc(sel.volClass)}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>Base Pattern · Liquidity</small><strong style="font-size:12.5px">${BC.esc(sel.basePattern)}</strong><span>${BC.finite(ap?.base?.baseDepthPct) ? `Depth ${ap.base.baseDepthPct}% · ` : ''}${BC.finite(sel.turn) ? '₹' + BC.fmt(sel.turn, 1) + 'cr · ' : ''}ADR ${BC.finite(sel.adr) ? BC.fmt(sel.adr, 1) + '%' : '—'}</span></div>
        <div class="bc-kpi" style="padding:8px 10px" title="Uncapped structural distance from current close to base/contraction low"><small>Pivot Gap · Structural Risk</small><strong style="font-size:13.5px" class="${sel.actionablePivot ? 'bc-pos' : sel.extended ? 'bc-neg' : ''}">${BC.finite(sel.gap) ? BC.fmtSigned(sel.gap, 1, '%') : '—'}</strong><span>Risk ${BC.finite(sel.estRiskPct) ? BC.fmt(sel.estRiskPct, 1) + '%' : '—'}${ap?.structuralLow ? ` (Stop ₹${BC.fmt(ap.structuralLow, 1)})` : ''}</span></div>
      </div>

      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <span style="font-size:10.5px;font-weight:650;text-transform:uppercase;letter-spacing:0.05em;color:var(--bc-muted)">A+ Score Pillars</span>
          <button type="button" class="bc-btn sm" id="smrInspectFormula"><strong>${sel.score}/100</strong> · Why?</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px">
          ${sel.breakdown.map(([lbl, pts]) => `<div class="smr-score-bar">
            <span>${BC.esc(lbl)}</span>
            <strong class="${pts <= 0 ? 'muted' : 'bc-pos'}">${pts}</strong>
            <span class="smr-meter"><i style="width:${Math.min(100, Math.abs(pts) * 5)}%;background:var(--bc-accent)"></i></span>
          </div>`).join('')}
        </div>
      </div>

      <div style="padding-top:8px;border-top:1px solid var(--bc-line);font-size:11.2px;display:grid;grid-template-columns:1fr 1fr;gap:4px 8px">
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Contractions:</span> <span>${BC.esc(contractionsTxt)}</span></div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Stage note:</span> <span>${BC.esc(ap?.stageNote || '—')}</span></div>
        <div><span class="bc-panel-meta">EPS YoY:</span> <strong class="${BC.clsSign(sel.epsYoy)}">${BC.finite(sel.epsYoy) ? BC.fmtSigned(sel.epsYoy, 1, '%') : 'Unavailable'}</strong></div>
        <div><span class="bc-panel-meta">Sales YoY:</span> <strong class="${BC.clsSign(sel.revYoy)}">${BC.finite(sel.revYoy) ? BC.fmtSigned(sel.revYoy, 1, '%') : 'Unavailable'}</strong></div>
        <div><span class="bc-panel-meta">OPM · ROCE:</span> <span>${BC.finite(sel.ea?.growth?.opm) ? sel.ea.growth.opm + '%' : '—'} · ${BC.finite(sel.ea?.capital?.roce) ? sel.ea.capital.roce + '%' : '—'}</span></div>
        <div><span class="bc-panel-meta">FII / DII Δ:</span> <span>${fmtInstCell(sel)}</span></div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Earnings Quality:</span> <strong>${BC.esc(sel.ea?.qualityStatus || 'Unavailable')}</strong></div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Red Flags:</span> <span class="bc-pill ${rfCls}">${sel.rf.level}</span>${sel.rf.flags.length ? ` <span class="bc-panel-meta">${BC.esc(sel.rf.flags[0].label)}</span>` : ''}</div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Bulk/Block 30D:</span> ${sel.dealSum && (sel.dealSum.dirBuyCount > 0 || sel.dealSum.dirSellCount > 0) ? `${sel.dealSum.isMatchedBlock ? BC.formatBlockBadge(sel.dealSum, false) : (BC.formatDealBadge(sel.dealSum, false) || `<span class="muted">Net ₹${BC.fmt(sel.dealSum.netCr, 1)} cr</span>`)}${sel.dealSum.topBuyer ? ` · <span class="bc-panel-meta">${BC.esc(sel.dealSum.topBuyer)}</span>` : ''}` : '<span class="muted">No disclosed deals</span>'}</div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button type="button" class="bc-btn primary sm" data-open="${BC.esc(sel.symbol)}">Open Chart ↗</button>
        <button type="button" class="bc-btn sm" id="smrWatchBtn">${starred ? '★ Saved' : '☆ Watch'}</button>
        <button type="button" class="bc-btn sm" style="grid-column:1/-1" id="smrResBtn">Company Research →</button>
      </div>
    </aside>`;
  }

  function renderExtraInspector(sel, watchSet) {
    if (!sel) return `<aside class="bc-panel smr-detail"><div class="bc-empty">No matching new listings found.</div></aside>`;
    const starred = watchSet.has(sel.symbol);
    return `<aside class="bc-panel smr-detail" aria-label="Selected new listing inspector">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--bc-line)">
        <div>
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em">${BC.esc(sel.symbol)}</span>
            <span class="bc-pill info">${BC.esc(sel.series === 'EQ' ? 'New · ' + sel.sessions + 'D' : sel.series + ' · ' + sel.sessions + 'D')}</span>
          </div>
          <div class="bc-panel-meta">${BC.esc(sel.name || sel.sector || 'NSE New Listing')}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:15px;font-weight:650">₹${BC.fmt(sel.close, 2)}</div>
          <div class="${BC.clsSign(sel.r1)}" style="font-size:11.5px">${BC.finite(sel.r1) ? BC.fmtSigned(sel.r1, 2, '%') : '—'}</div>
        </div>
      </div>
      <div class="bc-kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="bc-kpi" style="padding:8px 10px"><small>Sessions</small><strong style="font-size:15px">${sel.sessions}</strong><span>Needs ≥274D for RS</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>Series · Basis</small><strong style="font-size:13.5px">${BC.esc(sel.series)}</strong><span>${sel.adjusted ? 'Split/bonus adj.' : 'Raw OHLCV'}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>Listed on NSE</small><strong style="font-size:12.5px">${BC.esc(sel.listingDate)}</strong><span>${sel.eqSessions} EQ sessions</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>Latest Bar</small><strong style="font-size:12.5px">${BC.esc(sel.lastDate || '—')}</strong><span>Vol ${BC.finite(sel.vol) ? sel.vol.toLocaleString('en-IN') : '—'}</span></div>
      </div>
      <div class="bc-panel-meta" style="line-height:1.45">Official NSE EOD candlestick chart is ready to open. RS percentile, moving-average Stage-2 checks, and scanner scores are withheld until ≥274 EQ sessions accumulate.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button type="button" class="bc-btn primary sm" data-open-extra="${BC.esc(sel.symbol)}">Open Chart ↗</button>
        <button type="button" class="bc-btn sm" id="smrWatchBtn">${starred ? '★ Saved' : '☆ Watch'}</button>
        <button type="button" class="bc-btn sm" style="grid-column:1/-1" id="smrResBtn">Company Research →</button>
      </div>
    </aside>`;
  }

  function buildExtraRows() {
    const idx = BC.getExtraIndex?.();
    if (!idx?.symbols || typeof idx.symbols !== 'object') return [];
    const mc = BC.getMcSnapshot?.() || {};
    const rows = [];
    for (const [sym, em] of Object.entries(idx.symbols)) {
      if (!em?.newListing || em.excluded || !em.listingDate || em.last !== idx.latest || !(em.n > 0 && em.n < 274)) continue;
      let secName = '';
      if (window.BCGroups?.resolveTaxonomy) {
        const t = window.BCGroups.resolveTaxonomy(sym, null, null);
        if (t?.sector && t.sector !== 'Unknown sector') secName = t.sector;
      }
      rows.push({
        symbol: sym,
        name: em.name || mc?.m?.[sym]?.[0] || '',
        listingDate: em.listingDate,
        eqSessions: em.eqSessions,
        sector: secName,
        close: BC.finite(em.close) ? em.close : NaN,
        r1: BC.finite(em.chg) ? em.chg : NaN,
        vol: BC.finite(em.vol) ? em.vol : NaN,
        sessions: em.n || 0,
        firstDate: em.first || '',
        lastDate: em.last || '',
        series: em.series || 'EQ',
        adjusted: !!em.adjusted,
      });
    }
    rows.sort((a, b) => (a.series === 'EQ' ? 0 : 1) - (b.series === 'EQ' ? 0 : 1) || b.listingDate.localeCompare(a.listingDate) || a.symbol.localeCompare(b.symbol));
    return rows;
  }

  function render(host) {
    const incomingPreset = BC.consumeRadarPreset?.();
    if (incomingPreset) {
      leaveBO();
      state = { ...DEFAULT_STATE(), ...incomingPreset, limit: 60 };
    }
    BC.loadLiveDeals?.();
    BC.loadExtraCharts?.();
    loadScanJson(host);
    const snap = BC.snapshot();
    const serverVersion = !snap.isDemo && typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version;
    const scan = !snap.isDemo && scanLatest === snap.latest && (!serverVersion || scanVersion === serverVersion) ? scanMap : null;
    const d = buildData(snap, scan, !!serverVersion);
    const primaryReg = window.BCRegime?.getPrimary?.(snap);
    const volumeLabel = scan ? 'RVOL 50D' : 'RVOL 20D';
    const modeTabs = `<div class="bc-tabs" style="margin-bottom:2px">
      <button type="button" class="${state.view === 'discovery' ? 'active' : ''}" data-rview="discovery"><span class="smr-wide">Institutional </span>Screener</button>
      <button type="button" class="${state.view === 'swing' ? 'active' : ''}" data-rview="swing">Swing shortlist</button>
      <button type="button" class="${state.view === 'factors' ? 'active' : ''}" data-rview="factors">Multi-Factor<span class="smr-wide"> Ranking (12 Factors)</span></button>
    </div>`;

    if (state.view === 'swing') {
      window.SwingScreen.render(host, { snap, data: d, version: serverVersion, scan, primaryReg, modeTabs,
        refresh: () => render(host) });
      host.querySelectorAll('[data-rview]').forEach(b => b.onclick = () => { state.view = b.dataset.rview; render(host); });
      return;
    }
    const isBO = state.view === 'discovery' && state.filter === '3bo';
    const boData = isBO ? window.BCThreeBO.read(snap, host, 'radar', render) : null;
    // On missing or stale data, keep the result empty. Leave cached Radar rows untouched.
    const candidates = isBO ? d.rows.filter(r => boData?.bySymbol?.has(r.symbol))
      .map(r => ({ ...r, boSignal: boData.bySymbol.get(r.symbol) })) : d.rows;
    const q = BC.normalizeSearch(state.search).toLowerCase();
    const extraAll = (q || state.filter === 'newlist')
      ? buildExtraRows().filter(r => !state.qualityGate || r.series === 'EQ')
      : [];
    const extraFiltered = extraAll.filter(r => {
      if (!matchesPriceAndSector(r, state)) return false;
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector + ' ' + r.series + ' new listing').toLowerCase().includes(q)) return false;
      return true;
    });
    const extraSearchHits = q && !isBO && state.filter !== 'newlist'
      ? extraFiltered.slice(0, 10)
      : [];

    const filtered = candidates.filter(r => {
      if (!matchesPreset(r, state.filter)) return false;
      if (!matchesCustom(r, state)) return false;
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector + ' ' + r.group + ' ' + r.why).toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (state.sortKey === 'symbol') return state.sortDir * a.symbol.localeCompare(b.symbol);
      const va = a[state.sortKey];
      const vb = b[state.sortKey];
      const fa = typeof va === 'number' && BC.finite(va);
      const fb = typeof vb === 'number' && BC.finite(vb);
      if (!fa && !fb) return b.score - a.score;
      if (!fa) return 1;
      if (!fb) return -1;
      return state.sortDir * (va - vb);
    });

    const isNewView = state.filter === 'newlist';
    const selectedRow = isNewView
      ? (extraFiltered.find(r => r.symbol === state.selected) || extraFiltered[0] || null)
      : (filtered.find(r => r.symbol === state.selected) || filtered[0] || null);
    if (selectedRow) state.selected = selectedRow.symbol;

    const arrow = k => state.sortKey === k ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '';
    const PRESETS = [
      ['aplus', 'A+ Swing Setups'],
      ['swing', 'Swing Shortlist'],
      ['emerging', 'Emerging Leaders'],
      ['nearpivot', 'Near Pivot'],
      ['confirmed', 'Confirmed BO'],
      ['retest', 'Retest'],
      ['postresults', 'Post-Results Drift'],
      ['3bo', '3BO'],
      ['minervini', 'Minervini TT'],
      ['canslim', 'CANSLIM'],
      ['vcp', 'Tight / VCP'],
      ['breakout', 'Breakout Now'],
      ['pullback', 'Pullback'],
      ['momentum', 'Power Mom.'],
      ['smart', 'Smart Money'],
      ['bulk', 'Bulk Buys 30D'],
      ['blocks', 'Matched Blocks'],
      ['volume', 'Vol Expansion'],
      ['newlist', 'New Listings'],
      ['all', 'All'],
      ['weak', 'Weak / Avoid'],
    ];

    const gateOk = r => !state.qualityGate || r.passQuality;
    const aplusCount = d.rows.filter(r => matchesPreset(r, 'aplus')).length;
    const minerviniCount = d.rows.filter(r => gateOk(r) && r.minerviniPass && !r.failed).length;
    const vcpCount = d.rows.filter(r => gateOk(r) && r.stage2 && r.tightBase && !r.failed && !r.extended).length;
    const bulkBuyCount = d.rows.filter(r => gateOk(r) && r.hasBulkBuy).length;
    const avoidCount = d.rows.filter(r => r.failed || r.severeFlag || r.stage === 'FAILED').length;
    const activeFilterCount = (isNewView ? [state.sector, state.minPrice] : [
      state.sector, state.stageFilter, state.volClassFilter, state.basePatternFilter,
      state.minRs, state.minPrice, state.minTurn, state.maxAdr, state.minRvol,
      state.minUdvr, state.gapWin, state.minEps, state.minSales, state.instFilter,
      state.stage2Only, state.hideExtended, state.hideFailed, state.hideRedFlags,
      state.minPat, state.minAnnual, state.growthMode, state.risingMargin, state.reportedZero,
      state.excludeResults, state.maxRisk,
    ]).filter(v => v !== '' && v !== null && v !== undefined && v !== false).length;

    const regime = window.BCIntel?.classifyRegime ? window.BCIntel.classifyRegime(snap) : null;
    const regimeStrip = primaryReg ? `<section class="bc-panel" style="padding:10px 14px">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--bc-muted)">Primary Regime (${BC.esc(primaryReg.universe)})</span>
          <span class="bc-pill ${primaryReg.tone}">${BC.esc(primaryReg.displayTitle || primaryReg.label)}</span>
          <span class="bc-panel-meta">Cap ${primaryReg.exposureCapPct ?? '—'}% · ${BC.esc(primaryReg.adaptiveState || primaryReg.label)}${regime ? ` · A/D ${regime.advCount}/${regime.decCount}` : ''}</span>
        </div>
        <span class="bc-panel-meta">${scan && scanCoverage ? `Quarterly results ${scanCoverage.fundamentalCoverage.toLocaleString('en-IN')}/${scan.size.toLocaleString('en-IN')} · YoY comparisons ${scanCoverage.fundamentalYoYCoverage.toLocaleString('en-IN')}` : scanLoaded ? 'No matching quarterly snapshot' : 'Loading Minervini & EPS data…'}</span>
      </div>
    </section>` : '';

    if (state.view === 'factors' && window.BCIntel?.scoreUniverse) {
      const I = window.BCIntel;
      const savedW = BC.readStore('bc-factor-weights-v1', null) || {};
      const weights = { ...I.DEFAULT_WEIGHTS, ...savedW };
      const qSet = new Set(d.rows.filter(x => !state.qualityGate || x.passQuality).map(x => x.symbol));
      const ranked = I.scoreUniverse(snap, weights, BC.getMcSnapshot()).filter(r => qSet.has(r.symbol));
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head">
          <div>
            <div class="bc-eyebrow">BCIntel Engine · ${snap.isDemo ? 'Sample Universe' : BC.esc(snap.latest || 'Loaded EOD')}</div>
            <h1>Multi-Factor Stock Scoring Engine</h1>
            <p class="bc-sub">Transparent 12-factor composite ranking across ${ranked.length} active stocks. Missing values are excluded cleanly and flagged — zero invented numbers.</p>
          </div>
          <div class="bc-head-actions">
            <button type="button" class="bc-btn sm ${state.qualityGate ? 'is-on' : ''}" id="smrQualityGate" title="Requires price ≥ ₹50, turnover ≥ ₹5 cr, ADR ≤ 6%, not extended, not failed, and no elevated/critical red flag">Quality Gate: ${state.qualityGate ? 'ON' : 'OFF'}</button>
            <button type="button" class="bc-btn sm" id="mfResetW">Reset Weights</button>
            <button type="button" class="bc-btn sm" id="smrOpenSectors">Markets →</button>
          </div>
        </div>
        ${regimeStrip}
        ${modeTabs}
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Custom Factor Weights</h2><span class="bc-panel-meta">Saved locally · adjusts ranks live</span></div>
          <div class="mf-weights-grid">
            ${Object.entries(I.FACTOR_LABELS).map(([k, lbl]) => `<label class="mf-w-item">
              <span>${BC.esc(lbl)} <strong>${weights[k]}</strong></span>
              <input type="range" min="0" max="30" step="1" value="${weights[k]}" data-mfw="${k}">
            </label>`).join('')}
          </div>
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Ranked Universe (${ranked.length})</h2><span class="bc-panel-meta">High score ≠ guaranteed future return</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th class="num">#</th><th>Symbol</th><th>Sector</th><th class="num">Sec Rank</th><th class="num">Score</th><th class="num">Coverage</th><th class="num">Trend</th><th class="num">RS</th><th class="num">Mom</th><th class="num">Vol</th><th class="num">BO</th><th class="num">Growth</th><th>Missing</th></tr></thead>
            <tbody>${ranked.slice(0, 80).map(r => `<tr>
              <td class="num muted">${r.marketRank ?? '—'}</td>
              <td class="smr-nowrap"><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button></td>
              <td class="muted smr-nowrap">${BC.esc(r.sector || '—')}</td>
              <td class="num muted">${r.sectorRank ? `${r.sectorRank}/${r.sectorSize}` : '—'}</td>
              <td class="num"><strong>${BC.finite(r.overall) ? r.overall.toFixed(1) : '—'}</strong></td>
              <td class="num"><span class="bc-pill ${r.coveragePct >= 80 ? 'pos' : r.coveragePct >= 55 ? 'warn' : 'neg'}">${r.coveragePct}%</span></td>
              <td class="num">${BC.finite(r.factors.trend) ? Math.round(r.factors.trend) : '—'}</td>
              <td class="num">${BC.finite(r.factors.rsMarket) ? Math.round(r.factors.rsMarket) : '—'}</td>
              <td class="num">${BC.finite(r.factors.momentum) ? Math.round(r.factors.momentum) : '—'}</td>
              <td class="num">${BC.finite(r.factors.volume) ? Math.round(r.factors.volume) : '—'}</td>
              <td class="num">${BC.finite(r.factors.breakout) ? Math.round(r.factors.breakout) : '—'}</td>
              <td class="num">${BC.finite(r.factors.growth) ? Math.round(r.factors.growth) : '—'}</td>
              <td class="muted" style="font-size:10.5px">${r.missing.length ? BC.esc(r.missing.slice(0, 3).join(', ')) + (r.missing.length > 3 ? ` +${r.missing.length - 3}` : '') : 'None'}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>`;
      host.querySelectorAll('[data-rview]').forEach(b => b.onclick = () => { state.view = b.dataset.rview; render(host); });
      host.querySelector('#smrQualityGate')?.addEventListener('click', () => { state.qualityGate = !state.qualityGate; render(host); });
      host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
      host.querySelector('#smrOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
      host.querySelector('#mfResetW')?.addEventListener('click', () => { BC.writeStore('bc-factor-weights-v1', {}); render(host); });
      host.querySelectorAll('[data-mfw]').forEach(inp => inp.onchange = () => {
        BC.writeStore('bc-factor-weights-v1', { ...weights, [inp.dataset.mfw]: Number(inp.value) || 0 });
        render(host);
      });
      return;
    }

    const savedViews = getSavedViews();
    const maxAbs = Math.max(1, ...d.strongest.map(x => Math.abs(x.r1)), ...d.weakest.map(x => Math.abs(x.r1)));
    const barRow = (x, isPos) => `<button type="button" class="smr-wf-row" data-pick="${BC.esc(x.symbol)}">
      <span class="smr-wf-sym">${BC.esc(x.symbol)}</span>
      <span class="smr-wf-track"><i class="${isPos ? 'pos' : 'neg'}" style="width:${Math.max(4, Math.min(100, Math.abs(x.r1) / maxAbs * 100)).toFixed(1)}%"></i></span>
      <span class="num ${isPos ? 'bc-pos' : 'bc-neg'}">${BC.fmtSigned(x.r1, 2, '%')}</span>
    </button>`;
    const colSpan = (isBO ? 4 : 2) + Object.values(cols).filter(Boolean).length;
    const sectorRows = isNewView ? extraAll : d.rows;
    const canExport = isNewView ? !!BC.getExtraIndex?.() : !serverVersion || (!!scan && d.checksReady);
    const availSectors = [...new Set(sectorRows.map(r => r.sector).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Radar Workstation · ${snap.isDemo ? 'Sample Universe' : BC.esc(snap.latest || 'Loaded EOD')}</div>
          <h1>Institutional Screener &amp; Radar</h1>
          <p class="bc-sub">Combine liquidity, Stage-2 structure, RS leadership, pivot tightness, Minervini/CANSLIM checks, EPS/Sales growth, FII/DII filings, and red-flag exclusion across ${d.rows.length.toLocaleString('en-IN')} stocks.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn sm ${state.qualityGate ? 'is-on' : ''}" id="smrQualityGate" title="${isNewView ? 'Filter by the latest trading series' : 'Requires price ≥ ₹50, turnover ≥ ₹5 cr, ADR ≤ 6%, not extended, not failed, and no elevated/critical red flag'}">${isNewView ? 'EQ only' : 'Quality Gate'}: ${state.qualityGate ? 'ON' : 'OFF'}</button>
          <button type="button" class="bc-btn sm ${state.showMovers ? 'active' : ''}" id="smrToggleMovers">1D Movers</button>
          <button type="button" class="bc-btn sm ${state.drawerOpen ? 'active' : ''}" id="smrToggleDrawer">${isNewView ? 'Filters' : 'Filters &amp; Columns'}${activeFilterCount ? ` (${activeFilterCount})` : ''}</button>
          <button type="button" class="bc-btn sm" id="smrCsv" ${canExport ? '' : 'disabled'}>CSV</button>
        </div>
      </div>

      ${regimeStrip}
      ${modeTabs}

      <div class="smr-summary-strip">
        <div class="smr-stat"><small>Quality Pass</small><strong>${d.qualityPass} <span class="muted" style="font-size:10px">/ ${d.rows.length}</span></strong></div>
        <div class="smr-stat"><small>Matched</small><strong style="color:var(--bc-accent)">${isNewView ? extraFiltered.length : filtered.length}</strong></div>
        <div class="smr-stat"><small>A+ Swing Setups</small><strong class="bc-pos">${aplusCount}</strong></div>
        <div class="smr-stat"><small>Minervini TT</small><strong class="bc-pos">${minerviniCount}</strong></div>
        <div class="smr-stat"><small>Tight / VCP</small><strong>${vcpCount}</strong></div>
        <div class="smr-stat"><small>Bulk Buy 30D</small><strong class="bc-pos">${bulkBuyCount}</strong></div>
        <div class="smr-stat"><small>Flagged / Fail</small><strong class="bc-neg">${avoidCount}</strong></div>
      </div>

      ${state.showMovers ? `<div class="bc-grid-even">
        <section class="bc-panel">
          <div class="bc-panel-head"><h3>Quality 1D Leaders</h3><span class="bc-panel-meta">Quality Gate ON · Top 6</span></div>
          <div class="smr-wf">${d.strongest.map(x => barRow(x, true)).join('') || '<div class="bc-panel-meta">No data.</div>'}</div>
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h3>Quality 1D Laggards</h3><span class="bc-panel-meta">Quality Gate ON · Bottom 6</span></div>
          <div class="smr-wf">${d.weakest.map(x => barRow(x, false)).join('') || '<div class="bc-panel-meta">No data.</div>'}</div>
        </section>
      </div>` : ''}

      ${serverVersion && typeof eodFreshness === 'function' && eodFreshness(snap.latest) && !isNewView ? `<div class="bc-note warn">Historical prices through ${BC.esc(snap.latest)}. Current scans are paused until the next close is available.</div>` : ''}
      ${serverVersion && !scan && !isNewView ? `<div class="bc-note info">${scanLoaded ? 'The stock list is unavailable or belongs to another session. Refresh to retry.' : 'Loading eligible equities…'}</div>` : ''}
      ${!d.checksReady && !isNewView ? `<div class="bc-note info">Waiting for filings, ownership and deals. Quality checks and exports will resume when all three load. <button type="button" class="bc-btn sm" id="smrRetry">Retry</button></div>` : ''}
      <div class="smr-preset-bar">
        <input class="bc-input" id="smrSearch" value="${BC.esc(state.search)}" placeholder="Search symbol, sector, stage, pattern, signal…">
        <div class="smr-presets" role="group" aria-label="Screening presets">
          ${PRESETS.map(([k, lbl]) => `<button type="button" class="bc-btn sm ${state.filter === k ? 'active' : ''}" data-rfilt="${k}">${lbl}</button>`).join('')}
        </div>
      </div>

      ${isBO ? window.BCThreeBO.panel(boData, filtered, candidates, state) : ''}
      ${state.filter === 'bulk' ? `<div class="bc-note"><strong>Bulk Buys (30D):</strong> Net directional bulk/block buys ≥ ₹5 cr after netting same-day round-trip flips by the same client${BC.getDealsState?.()?.windowEnd ? ` (thru ${BC.esc(BC.getDealsState().windowEnd)})` : ''}. Disclosed clients are not automatically FII/DII. Toggle <strong>Quality Gate</strong> off to include illiquid/small names.</div>` : ''}
      ${state.filter === 'blocks' ? `<div class="bc-note info"><strong>Matched Blocks (30D):</strong> Large block transfers (≥ ₹25 cr) where buyer ≈ seller (net &lt; ₹5 cr${BC.getDealsState?.()?.windowEnd ? `, thru ${BC.esc(BC.getDealsState().windowEnd)}` : ''}). Cross-tape mirrors deduplicated; disclosed clients ≠ automatically FII/DII. Toggle <strong>Quality Gate</strong> off to include names below price/ADR/liquidity gates.</div>` : ''}
      ${state.filter === 'breakout' ? '<div class="bc-note info"><strong>Breakout Now</strong> · Fresh close at the prior 20-session high to 3% above it, volume ≥ 1.5× the prior 20 sessions, RS ≥ 70. Failed and extended setups excluded.</div>' : ''}
      ${state.excludeResults && !d.events.fresh && !isNewView ? '<div class="bc-note warn">Results calendar unavailable or stale. Results-filtered rows are withheld.</div>' : ''}
      ${state.filter === 'canslim' ? '<div class="bc-note info"><strong>CANSLIM:</strong> RS ≥ 80 with quarterly EPS YoY ≥ 15% (or Sales YoY ≥ 15% provided EPS is not contracting). Failed setups excluded.</div>' : ''}
      ${state.filter === 'vcp' ? '<div class="bc-note info"><strong>Tight / VCP:</strong> Stage 2 (Close &gt; 50 &gt; 200 DMA), tight/contracting base, non-extended, not failed.</div>' : ''}
      ${state.filter === 'aplus' ? (() => {
        const excludedSearchHits = q
          ? d.rows.filter(r => !matchesPreset(r, 'aplus') && (r.symbol + ' ' + r.name).toLowerCase().includes(q)).slice(0, 5)
          : [];
        return `<div class="bc-note info" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between">
          <div><strong>A+ Swing Setups (6-Pillar Hypothesis · 100 pts max · ${BC.esc(window.BCAplus?.REVISION || 't1-aplus-r2')}):</strong> Price ≥ ₹50 · ADTV ≥ ₹5 cr · RS ≥ 85 · Close &gt; 50 &amp; 200 SMA (50 &gt; 200) · within 15% of 52W high · ADR ≤ 6% · excludes stale/unresolved/extended/failed/flagged names. <em>Precomputed full-build evidence — independent of opened charts.</em></div>
          <label style="font-size:11.5px;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;cursor:pointer"><input type="checkbox" id="smrExclEarly" ${state.excludeEarlyWatch ? 'checked' : ''}> Exclude Early Watch (match Today)</label>
          ${excludedSearchHits.length ? `<div style="width:100%;font-size:11.2px;padding-top:4px;border-top:1px solid var(--bc-line)"><strong>Why excluded:</strong> ${excludedSearchHits.map(r => `<span><code>${BC.esc(r.symbol)}</code> (${BC.esc(r.stage)}): ${BC.esc((r.exclusionReasons || []).join(', ') || (state.excludeEarlyWatch && r.stage === 'EARLY WATCH' ? 'Early Watch excluded by match-Today toggle' : 'Criteria not met'))}</span>`).join(' · ')}</div>` : ''}
        </div>`;
      })() : ''}
      ${state.filter === 'swing' ? `<div class="bc-note info"><strong>Swing Shortlist (Legacy Preset · ?setup=swing#radar):</strong> Preserves original rules: Price ≥ ₹30 · ADTV ≥ ₹2 cr · RS ≥ 80 · Close &gt; 50 SMA · Pivot gap ≤ 5% · Failed setups excluded.</div>` : ''}
      ${state.filter === 'emerging' ? `<div class="bc-note info"><strong>Emerging Leaders:</strong> Stocks with RS 55–84 accelerating rapidly (RS Δ21 ≥ +7, RS Δ10 ≥ +4, or RS line hitting 63D high before price) above 50 &amp; 200 SMA before hitting top decile.</div>` : ''}
      ${state.filter === 'postresults' ? (() => {
        const prList = window.BCPostResults?.POST_RESULTS_PRESETS || [];
        const activePr = prList.find(p => p.id === state.resultsPreset) || prList[0];
        const valStats = window.BCPostResults?.validateContinuationSetups?.(filtered.map(r => r.postResult).filter(Boolean));
        return `<div class="bc-note info" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between">
          <div><strong>Post-Results Momentum &amp; Drift:</strong> ${BC.esc(activePr?.rule || '')} <em>Dated consensus unavailable — surprise/beat/miss labels withheld.</em>${valStats ? ` · Continuation sample n=${valStats.sampleSize}${valStats.completed10 ? ` (mean 10D ${BC.fmtSigned(valStats.mean10d, 1, '%')})` : ''}` : ''}</div>
          <label style="font-size:11.5px;display:flex;align-items:center;gap:6px">Preset <select class="bc-select" id="smrResPreset" style="height:28px">${prList.map(p => `<option value="${BC.esc(p.id)}" ${state.resultsPreset === p.id ? 'selected' : ''}>${BC.esc(p.name)}</option>`).join('')}</select></label>
        </div>`;
      })() : ''}
      ${isNewView ? `<div class="bc-note info"><strong>New Listings (&lt;274 sessions)</strong> · Verified NSE listing date and a current close required. ${state.qualityGate ? 'EQ series only.' : 'All eligible series.'} Price, sector and search apply to both results and CSV. Other charts remain available in search.</div>` : ''}
      ${extraSearchHits.length ? `<div class="bc-note info" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px"><strong>New listings matching "${BC.esc(state.search.trim())}":</strong> ${extraSearchHits.map(r => `<button type="button" class="smr-chip" data-open-extra="${BC.esc(r.symbol)}">${BC.esc(r.symbol)} · ${r.sessions}D ↗</button>`).join('')} <button type="button" class="bc-btn sm" data-rfilt="newlist" style="margin-left:auto">View all in New Listings</button></div>` : ''}

      ${state.drawerOpen ? `<section class="smr-drawer" aria-label="Custom screener filters and column controls">
        <div class="bc-form-grid">
          <div class="bc-field"><label for="smrMinPrice">Min Price (₹)</label><select class="bc-select" id="smrMinPrice">${[0, 50, 100, 250, 500].map(v => `<option value="${v}" ${state.minPrice === v ? 'selected' : ''}>${v ? '≥ ₹' + v : 'Any'}</option>`).join('')}</select></div>
          ${isNewView ? '' : `
          <div class="bc-field"><label for="smrStageFilter">Setup Stage</label><select class="bc-select" id="smrStageFilter">${['', 'EARLY WATCH', 'NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST', 'EXTENDED', 'FAILED', 'REVIEW'].map(v => `<option value="${v}" ${state.stageFilter === v ? 'selected' : ''}>${v || 'Any Stage'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrVolClass">Vol / Accum Class</label><select class="bc-select" id="smrVolClass">${['', 'Breakout participation', 'Potential accumulation', 'Short-term speculative activity', 'Distribution', 'Insufficient evidence'].map(v => `<option value="${v}" ${state.volClassFilter === v ? 'selected' : ''}>${v || 'Any Class'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinRs">Min RS Rating</label><select class="bc-select" id="smrMinRs">${[0, 60, 70, 80, 85, 90].map(v => `<option value="${v}" ${state.minRs === v ? 'selected' : ''}>${v ? 'RS ≥ ' + v : 'Any RS'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinTurn">Min Turnover</label><select class="bc-select" id="smrMinTurn">${[0, 2, 5, 10, 25, 50].map(v => `<option value="${v}" ${state.minTurn === v ? 'selected' : ''}>${v ? '≥ ₹' + v + ' cr' : 'Any'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMaxAdr">Max ADR (20D)</label><select class="bc-select" id="smrMaxAdr">${[0, 4, 5, 6, 8].map(v => `<option value="${v}" ${state.maxAdr === v ? 'selected' : ''}>${v ? '≤ ' + v + '%' : 'Any'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinRvol">Min ${volumeLabel}</label><select class="bc-select" id="smrMinRvol">${[0, 1.0, 1.2, 1.5, 2.0, 3.0].map(v => `<option value="${v}" ${state.minRvol === v ? 'selected' : ''}>${v ? '≥ ' + v + '×' : 'Any'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinUdvr">Min UDVR</label><select class="bc-select" id="smrMinUdvr">${[0, 1.0, 1.2, 1.4, 1.6].map(v => `<option value="${v}" ${state.minUdvr === v ? 'selected' : ''}>${v ? '≥ ' + v + '×' : 'Any'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrGapWin">Pivot Gap</label><select class="bc-select" id="smrGapWin">${[['','Any'],['tight','−5% to +3%'],['very','−3% to +2%'],['under','−8% to 0%'],['above','0% to +5%']].map(([v, l]) => `<option value="${v}" ${state.gapWin === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinEps">Min EPS YoY</label><select class="bc-select" id="smrMinEps">${[['','Any'],['0','≥ 0%'],['15','≥ 15%'],['25','≥ 25%'],['50','≥ 50%']].map(([v, l]) => `<option value="${v}" ${state.minEps === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinSales">Min Sales YoY</label><select class="bc-select" id="smrMinSales">${[['','Any'],['0','≥ 0%'],['10','≥ 10%'],['20','≥ 20%'],['30','≥ 30%']].map(([v, l]) => `<option value="${v}" ${state.minSales === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${[
            ['smrMinPat','Min PAT YoY','minPat',[0,10,20,30]],
            ['smrMinAnnual','Min annual EPS growth','minAnnual',[0,10,15,25]],
            ['smrMaxRisk','Max distance to 20D low','maxRisk',[5,8,10,12,15]],
          ].map(([id,label,key,values]) => `<div class="bc-field"><label for="${id}">${label}</label><select class="bc-select" id="${id}"><option value="">Any</option>${values.map(v => `<option value="${v}" ${String(v) === state[key] ? 'selected' : ''}>${v}%</option>`).join('')}</select></div>`).join('')}
          <div class="bc-field"><label for="smrGrowth">Earnings trend</label><select class="bc-select" id="smrGrowth"><option value="">Any</option><option value="supported" ${state.growthMode === 'supported' ? 'selected' : ''}>Two quarters of growth</option><option value="accelerating" ${state.growthMode === 'accelerating' ? 'selected' : ''}>Accelerating sales &amp; EPS</option></select></div>
          <div class="bc-field"><label for="smrInst">Institutions</label><select class="bc-select" id="smrInst">${[['','Any'],['fii','FII ↑'],['dii','DII ↑'],['both','Both FII+DII ↑'],['bulk','30D Bulk Buy']].map(([v, l]) => `<option value="${v}" ${state.instFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          `}
        </div>
        <div class="bc-controls" style="margin-top:8px">
          ${isNewView ? '' : [['stage2Only','Stage 2 (C>50>200)'],['hideExtended','Hide Extended'],['hideFailed','Hide Failed'],['hideRedFlags','Hide Red Flags'],['risingMargin','Operating margin up YoY'],['reportedZero','Reported zero pledge'],['excludeResults','Exclude known results within 7 days']].map(([k, lbl]) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.6px;color:var(--bc-ink-2);cursor:pointer"><input type="checkbox" data-rchk="${k}" ${state[k] ? 'checked' : ''}> ${lbl}</label>`).join('')}
          <button type="button" class="bc-btn sm" id="smrSaveView">Save Screen</button>
          <button type="button" class="bc-btn sm" id="smrResetFilters">Reset All</button>
        </div>
        ${savedViews.length ? `<div style="margin-top:8px"><div style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--bc-muted);margin-bottom:5px">Saved Custom Screens</div><div class="smr-chip-row">${savedViews.map((v, i) => `<span style="display:inline-flex;align-items:center;gap:3px"><button type="button" class="smr-chip" data-rload="${i}">${BC.esc(v.name)}</button><button type="button" class="bc-btn sm" style="padding:1px 5px" data-rdel="${i}" title="Delete saved screen">×</button></span>`).join('')}</div></div>` : ''}
        <div style="margin-top:8px">
          <div style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--bc-muted);margin-bottom:5px">Sector</div>
          <div class="smr-chip-row">
            <button type="button" class="smr-chip ${!state.sector ? 'active' : ''}" data-rsec="">All (${sectorRows.length})</button>
            ${availSectors.map(s => `<button type="button" class="smr-chip ${state.sector === s ? 'active' : ''}" data-rsec="${BC.esc(s)}">${BC.esc(s)}</button>`).join('')}
          </div>
        </div>
        ${isNewView ? '' : `<div style="margin-top:8px">
          <div style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--bc-muted);margin-bottom:5px">Visible Columns</div>
          <div class="bc-controls">
            ${[['grade','Grade'],['stage','Stage'],['sector','Sector'],['r1','1D %'],['r21','21D %'],['turn','Turn ₹cr'],['gap','Pivot Gap'],['rvol',volumeLabel],['udvr','UDVR'],['rs','RS'],['adr','ADR %'],['eps','EPS YoY'],['sales','Sales YoY'],['inst','FII/DII Δ'],['bulk','Bulk 30D'],['score','Score'],['badges','Signals'],['why','Rationale']].map(([k, lbl]) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.6px;color:var(--bc-ink-2);cursor:pointer"><input type="checkbox" data-rcol="${k}" ${cols[k] ? 'checked' : ''}> ${lbl}</label>`).join('')}
          </div>
        </div>`}
      </section>` : ''}

      <div class="smr-shell">
        <div style="min-width:0">
          <div class="bc-table-wrap">
            ${isNewView ? `<table class="bc-table">
              <thead><tr>
                <th>Stock</th>
                <th>Series</th>
                <th>Sector</th>
                <th class="num">Close ₹</th>
                <th class="num">1D %</th>
                <th class="num">Sessions</th>
                <th>NSE Listing</th>
                <th>Latest Bar</th>
                <th class="num">Volume</th>
                <th>Basis</th>
              </tr></thead>
              <tbody>
                ${extraFiltered.slice(0, state.limit).map(r => `<tr data-pick="${BC.esc(r.symbol)}" class="${selectedRow?.symbol === r.symbol ? 'is-selected' : ''}" style="cursor:pointer">
                  <td class="smr-nowrap"><button type="button" class="bc-link-sym" data-open-extra="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button><div class="bc-panel-meta" title="${BC.esc(r.name)}">${BC.esc(r.name.slice(0, 22))}</div></td>
                  <td class="smr-nowrap"><span class="bc-pill ${r.series === 'EQ' ? 'info' : 'warn'}">${BC.esc(r.series)}</span></td>
                  <td class="muted smr-nowrap">${BC.esc((r.sector || '—').slice(0, 22))}</td>
                  <td class="num smr-nowrap">${BC.fmt(r.close, 2)}</td>
                  <td class="num smr-nowrap ${BC.clsSign(r.r1)}">${BC.finite(r.r1) ? BC.fmtSigned(r.r1, 1, '%') : '—'}</td>
                  <td class="num smr-nowrap"><strong>${r.sessions}D</strong></td>
                  <td class="smr-nowrap muted">${BC.esc(r.listingDate)}</td>
                  <td class="smr-nowrap muted">${BC.esc(r.lastDate || '—')}</td>
                  <td class="num smr-nowrap muted">${BC.finite(r.vol) ? r.vol.toLocaleString('en-IN') : '—'}</td>
                  <td class="smr-nowrap"><span class="bc-pill ${r.adjusted ? 'pos' : 'warn'}">${r.adjusted ? 'Adj.' : 'Raw'}</span></td>
                </tr>`).join('') || `<tr><td colspan="10" class="muted" style="text-align:center;padding:22px">${BC.getExtraIndex?.() ? 'No matching new listings found.' : 'Loading newly listed NSE stocks…'}</td></tr>`}
              </tbody>
            </table>` : `<table class="bc-table">
              <thead><tr>
                <th data-rsort="symbol">Stock${arrow('symbol')}</th>
                ${isBO ? '<th class="num">Rally · Age</th><th class="num" title="Previous and latest volume as a percentage of rally volume">Vol / Rally</th>' : ''}
                ${cols.grade ? `<th data-rsort="score">Grade${arrow('score')}</th>` : ''}
                ${cols.stage ? '<th>Stage</th>' : ''}
                ${cols.sector ? '<th>Sector</th>' : ''}
                <th class="num" data-rsort="close">Close ₹${arrow('close')}</th>
                ${cols.r1 ? `<th class="num" data-rsort="r1">1D %${arrow('r1')}</th>` : ''}
                ${cols.r21 ? `<th class="num" data-rsort="r21">21D %${arrow('r21')}</th>` : ''}
                ${cols.turn ? `<th class="num" data-rsort="turn">Turn ₹cr${arrow('turn')}</th>` : ''}
                ${cols.gap ? `<th class="num" data-rsort="gap">Gap %${arrow('gap')}</th>` : ''}
                ${cols.rvol ? `<th class="num" data-rsort="rvol">${volumeLabel}${arrow('rvol')}</th>` : ''}
                ${cols.udvr ? `<th class="num" data-rsort="udvr">UDVR${arrow('udvr')}</th>` : ''}
                ${cols.rs ? `<th class="num" data-rsort="rs">RS${arrow('rs')}</th>` : ''}
                ${cols.adr ? `<th class="num" data-rsort="adr">ADR %${arrow('adr')}</th>` : ''}
                ${cols.eps ? `<th class="num" data-rsort="epsYoy">EPS YoY${arrow('epsYoy')}</th>` : ''}
                ${cols.sales ? `<th class="num" data-rsort="revYoy">Sales YoY${arrow('revYoy')}</th>` : ''}
                ${cols.inst ? '<th>FII/DII Δ</th>' : ''}
                ${cols.bulk ? (state.filter === 'blocks' ? `<th class="num" data-rsort="dealBlockCr">Block 30D${arrow('dealBlockCr')}</th>` : `<th class="num" data-rsort="dealNetCr">Bulk 30D${arrow('dealNetCr')}</th>`) : ''}
                ${cols.score ? `<th class="num" data-rsort="score">Score${arrow('score')}</th>` : ''}
                ${cols.badges ? '<th>Signals</th>' : ''}
                ${cols.why ? '<th>Why it appeared</th>' : ''}
              </tr></thead>
              <tbody>
                ${filtered.slice(0, state.limit).map(r => `<tr data-pick="${BC.esc(r.symbol)}" class="${selectedRow?.symbol === r.symbol ? 'is-selected' : ''}" style="cursor:pointer">
                  <td class="smr-nowrap"><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button></td>
                  ${isBO ? `<td class="num smr-nowrap">${r.boSignal.pro ? '<span class="bc-pill pos">Pro</span> ' : ''}+${BC.fmt(r.boSignal.gain, 1)}% · ${r.boSignal.age}D</td>
                    <td class="num smr-nowrap">${BC.fmt(r.boSignal.prev, 1)}% → ${BC.fmt(r.boSignal.last, 1)}%</td>` : ''}
                  ${cols.grade ? `<td class="smr-nowrap"><span class="bc-pill ${r.gradeCls}">${r.grade}</span></td>` : ''}
                  ${cols.stage ? `<td class="smr-nowrap"><span class="bc-pill ${stageBadgeCls(r.stage)}" style="font-size:9.5px">${BC.esc(r.stage)}</span></td>` : ''}
                  ${cols.sector ? `<td class="muted smr-nowrap">${BC.esc((r.sector || '—').slice(0, 22))}</td>` : ''}
                  <td class="num smr-nowrap">${BC.fmt(r.close, 2)}</td>
                  ${cols.r1 ? `<td class="num smr-nowrap ${BC.clsSign(r.r1)}">${BC.fmtSigned(r.r1, 1, '%')}</td>` : ''}
                  ${cols.r21 ? `<td class="num smr-nowrap ${BC.clsSign(r.r21)}">${BC.fmtSigned(r.r21, 1, '%')}</td>` : ''}
                  ${cols.turn ? `<td class="num smr-nowrap">${BC.finite(r.turn) ? BC.fmt(r.turn, r.turn >= 100 ? 0 : 1) : '—'}</td>` : ''}
                  ${cols.gap ? `<td class="num smr-nowrap ${r.actionablePivot ? 'bc-pos' : r.extended ? 'bc-neg' : ''}">${BC.finite(r.gap) ? BC.fmtSigned(r.gap, 1, '%') : '—'}</td>` : ''}
                  ${cols.rvol ? `<td class="num smr-nowrap ${r.volExp ? 'bc-pos' : ''}">${BC.finite(r.rvol) ? BC.fmt(r.rvol, 2) + '×' : '—'}</td>` : ''}
                  ${cols.udvr ? `<td class="num smr-nowrap ${BC.finite(r.udvr) && r.udvr >= 1.25 ? 'bc-pos' : ''}">${BC.finite(r.udvr) ? BC.fmt(r.udvr, 2) + '×' : '—'}</td>` : ''}
                  ${cols.rs ? `<td class="num smr-nowrap"><strong>${r.rs ?? '—'}</strong></td>` : ''}
                  ${cols.adr ? `<td class="num smr-nowrap">${BC.finite(r.adr) ? BC.fmt(r.adr, 1) + '%' : '—'}</td>` : ''}
                  ${cols.eps ? `<td class="num smr-nowrap ${BC.clsSign(r.epsYoy)}">${BC.finite(r.epsYoy) ? BC.fmtSigned(r.epsYoy, 0, '%') : '—'}</td>` : ''}
                  ${cols.sales ? `<td class="num smr-nowrap ${BC.clsSign(r.revYoy)}">${BC.finite(r.revYoy) ? BC.fmtSigned(r.revYoy, 0, '%') : '—'}</td>` : ''}
                  ${cols.inst ? `<td class="smr-nowrap" style="font-size:10.5px">${fmtInstCell(r)}</td>` : ''}
                  ${cols.bulk ? `<td class="num smr-nowrap">${(r.dealSum?.isMatchedBlock ? BC.formatBlockBadge(r.dealSum, false) : BC.formatDealBadge(r.dealSum, false)) || '<span class="muted">—</span>'}</td>` : ''}
                  ${cols.score ? `<td class="num smr-nowrap"><button type="button" class="bc-link-sym" data-score-open="${BC.esc(r.symbol)}" title="Inspect 6-pillar formula & evidence"><strong>${r.score}</strong></button></td>` : ''}
                  ${cols.badges ? `<td class="smr-nowrap">
                    ${r.minerviniPass ? '<span class="bc-pill pos">MTT</span> ' : ''}
                    ${r.vcp ? '<span class="bc-pill info">VCP</span> ' : r.tight ? '<span class="bc-pill info">Tight</span> ' : ''}
                    ${r.dry ? '<span class="bc-pill">Dry</span> ' : ''}
                    ${r.bo ? '<span class="bc-pill pos">BO</span> ' : r.pullback ? '<span class="bc-pill info">PB</span> ' : ''}
                    ${r.dualInstUp ? '<span class="bc-pill pos">F+D↑</span> ' : ''}
                    ${r.extended ? '<span class="bc-pill neg">Ext</span> ' : ''}
                    ${r.failed ? '<span class="bc-pill neg">Fail</span> ' : ''}
                    ${r.severeFlag ? `<span class="bc-pill neg">${r.rf.level === 'CRITICAL' ? 'CRIT' : 'Flag'}</span>` : ''}
                  </td>` : ''}
                  ${cols.why ? `<td class="muted smr-why" title="${BC.esc(r.why)}">${BC.esc(r.why)}</td>` : ''}
                </tr>`).join('') || `<tr><td colspan="${colSpan}" class="muted" style="text-align:center;padding:22px">${isBO ? BC.esc(boData?.message || (candidates.length ? 'No 3BO matches for the selected filters.' : 'No 3BO setups on this session.')) : (state.filter === 'bulk' || state.filter === 'blocks') && !BC.getDealsState?.()?.loaded ? 'Loading disclosed bulk/block deals…' : 'No stocks pass these filters. Try relaxing one filter or toggling Quality Gate off.'}</td></tr>`}
              </tbody>
            </table>`}
          </div>
          ${(isNewView ? extraFiltered.length : filtered.length) > state.limit ? `<div style="text-align:center;margin-top:10px"><button type="button" class="bc-btn sm" id="smrMore">Show more (${(isNewView ? extraFiltered.length : filtered.length) - state.limit} remaining)</button></div>` : ''}
        </div>

        ${isNewView ? renderExtraInspector(selectedRow, snap.watchlist) : renderInspector(selectedRow, snap.watchlist)}
      </div>
    </div>`;

    if (isBO) window.BCThreeBO.bind(host, state, filtered, () => render(host));
    host.querySelectorAll('[data-open-extra]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      try { sessionStorage.setItem('bc-radar-scroll', String(host.scrollTop || 0)); } catch {}
      const list = isNewView ? extraFiltered.map(r => r.symbol) : extraSearchHits.map(r => r.symbol);
      BC.openStock(b.dataset.openExtra, {
        list: list.length ? list : [b.dataset.openExtra],
        label: 'Radar · New Listings',
        originRoute: 'radar',
        originTitle: 'Radar',
        targetRoute: 'scan',
        forceChart: true,
      });
    });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      try { sessionStorage.setItem('bc-radar-scroll', String(host.scrollTop || 0)); } catch {}
      const ordered = [...new Set(filtered.map(r => r.symbol))];
      BC.openStock(b.dataset.open, {
        list: ordered.length ? ordered : [b.dataset.open],
        label: isBO ? (state.boPro ? '3BO Pro' : '3BO') : `Radar · ${state.filter}`,
        originRoute: 'radar',
        originTitle: 'Radar',
      });
    });
    try {
      const savedScroll = sessionStorage.getItem('bc-radar-scroll');
      if (savedScroll !== null && window.BCHub?.current?.() === 'radar') {
        const y = Number(savedScroll);
        sessionStorage.removeItem('bc-radar-scroll');
        if (Number.isFinite(y) && y > 0) requestAnimationFrame(() => { host.scrollTop = y; });
      }
    } catch {}
    host.querySelectorAll('[data-pick]').forEach(el => el.onclick = () => { state.selected = el.dataset.pick; render(host); });
    host.querySelectorAll('[data-rsec]').forEach(b => b.onclick = () => { state.sector = b.dataset.rsec; state.limit = 60; render(host); });
    host.querySelectorAll('[data-rview]').forEach(b => b.onclick = () => { state.view = b.dataset.rview; render(host); });
    host.querySelectorAll('[data-rfilt]').forEach(b => b.onclick = () => {
      const next = b.dataset.rfilt;
      if (next === '3bo') { enterBO(); render(host); return; }
      leaveBO();
      if (next === 'bulk' && state.filter !== 'bulk') { state.sortKey = 'dealNetCr'; state.sortDir = -1; }
      else if (next === 'blocks' && state.filter !== 'blocks') { state.sortKey = 'dealBlockCr'; state.sortDir = -1; }
      else if (next !== 'bulk' && next !== 'blocks' && (state.sortKey === 'dealNetCr' || state.sortKey === 'dealBlockCr')) { state.sortKey = 'score'; state.sortDir = -1; }
      if (next === 'weak') state.qualityGate = false;
      state.filter = next;
      state.limit = 60;
      render(host);
    });
    host.querySelectorAll('[data-rsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.rsort;
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    host.querySelectorAll('[data-rcol]').forEach(cb => cb.onchange = () => { cols[cb.dataset.rcol] = cb.checked; saveCols(); render(host); });
    host.querySelectorAll('[data-rchk]').forEach(cb => cb.onchange = () => { state[cb.dataset.rchk] = cb.checked; state.limit = 60; render(host); });
    host.querySelector('#smrQualityGate')?.addEventListener('click', () => { state.qualityGate = !state.qualityGate; state.limit = 60; render(host); });
    host.querySelector('#smrExclEarly')?.addEventListener('change', e => { state.excludeEarlyWatch = !!e.target.checked; state.limit = 60; render(host); });
    host.querySelector('#smrToggleDrawer')?.addEventListener('click', () => { state.drawerOpen = !state.drawerOpen; render(host); });
    host.querySelector('#smrToggleMovers')?.addEventListener('click', () => { state.showMovers = !state.showMovers; render(host); });
    host.querySelector('#smrInspectFormula')?.addEventListener('click', () => showScoreModal(selectedRow, snap.latest));
    host.querySelectorAll('[data-score-open]').forEach(btn => btn.onclick = e => {
      e.stopPropagation();
      const row = filtered.find(x => x.symbol === btn.dataset.scoreOpen);
      if (row) { state.selected = row.symbol; showScoreModal(row, snap.latest); }
    });
    const bindNum = (id, key) => host.querySelector(id)?.addEventListener('change', e => { state[key] = Number(e.target.value) || 0; state.limit = 60; render(host); });
    const bindStr = (id, key) => host.querySelector(id)?.addEventListener('change', e => { state[key] = e.target.value; state.limit = 60; render(host); });
    bindStr('#smrStageFilter', 'stageFilter');
    bindStr('#smrVolClass', 'volClassFilter');
    bindStr('#smrResPreset', 'resultsPreset');
    bindNum('#smrMinRs', 'minRs');
    bindNum('#smrMinPrice', 'minPrice');
    bindNum('#smrMinTurn', 'minTurn');
    bindNum('#smrMaxAdr', 'maxAdr');
    bindNum('#smrMinRvol', 'minRvol');
    bindNum('#smrMinUdvr', 'minUdvr');
    bindStr('#smrGapWin', 'gapWin');
    bindStr('#smrMinEps', 'minEps');
    bindStr('#smrMinSales', 'minSales');
    bindStr('#smrInst', 'instFilter');
    bindStr('#smrMinPat', 'minPat');
    bindStr('#smrMinAnnual', 'minAnnual');
    bindStr('#smrMaxRisk', 'maxRisk');
    bindStr('#smrGrowth', 'growthMode');

    host.querySelector('#smrSaveView')?.addEventListener('click', () => {
      const name = (prompt('Name this custom screener:') || '').trim().slice(0, 32);
      if (!name) return;
      const list = getSavedViews().filter(v => v.name !== name);
      list.push({ name, state: { ...state, selected: '', limit: 60 } });
      BC.writeStore(SAVED_KEY, list);
      BC.toast(`Saved screen "${name}"`);
      render(host);
    });
    host.querySelectorAll('[data-rload]').forEach(b => b.onclick = () => {
      const v = getSavedViews()[Number(b.dataset.rload)];
      if (!v) return;
      leaveBO();
      if (v.state.filter === '3bo') beforeBO = state;
      const loaded = { ...DEFAULT_STATE(), ...v.state, drawerOpen: true };
      for (const k of ['minRs', 'minPrice', 'minTurn', 'maxAdr', 'minRvol', 'minUdvr']) {
        const n = Number(loaded[k]);
        loaded[k] = BC.finite(n) && n >= 0 ? n : 0;
      }
      if (!['supported', 'accelerating'].includes(loaded.growthMode)) loaded.growthMode = '';
      state = loaded;
      render(host);
    });
    host.querySelectorAll('[data-rdel]').forEach(b => b.onclick = () => {
      const idx = Number(b.dataset.rdel);
      const list = getSavedViews().filter((_, i) => i !== idx);
      BC.writeStore(SAVED_KEY, list);
      render(host);
    });
    host.querySelector('#smrResetFilters')?.addEventListener('click', () => {
      if (isBO) { enterBO(); state.drawerOpen = true; }
      else state = { ...DEFAULT_STATE(), filter: state.filter, drawerOpen: state.drawerOpen };
      render(host);
    });
    host.querySelector('#smrRetry')?.addEventListener('click', () => {
      cache.key = '';
      loadScanJson(host, true);
      BC.loadLiveDeals?.(true);
      BC.ensureLiveOverlays?.(true);
      render(host);
    });
    host.querySelector('#smrCsv')?.addEventListener('click', () => {
      if (isBO && !filtered.length) { BC.toast('No 3BO rows to export'); return; }
      const csv = isNewView
        ? BC.toCSV(
          ['Symbol', 'Name', 'Series', 'Sector', 'Close', '1D %', 'Sessions', 'First Bar', 'Latest Bar', 'Volume', 'Adjusted', 'NSE Listing Date', 'EQ Sessions'],
          extraFiltered.map(r => [
            r.symbol, r.name, r.series, r.sector,
            BC.finite(r.close) ? r.close.toFixed(2) : '',
            BC.finite(r.r1) ? r.r1.toFixed(2) : '',
            r.sessions, r.firstDate, r.lastDate,
            BC.finite(r.vol) ? r.vol : '',
            r.adjusted ? 'YES' : 'NO', r.listingDate, r.eqSessions,
          ])
        )
        : BC.toCSV(
          ['Symbol', 'Name', 'Grade', 'Stage', 'Score', 'Base Pattern', 'Vol Class', 'Structural Risk %', 'Sector', 'Close', '1D %', '21D %', 'Turn Cr', 'Gap %', volumeLabel, 'UDVR', 'RS', 'ADR %', 'Minervini', 'EPS YoY %', 'Sales YoY %', 'FII Delta pp', 'DII Delta pp', 'Inst Delta pp', 'Bulk 30D Cr', 'Red Flag', 'Why',
            ...window.SwingScreen.csvHeaders,
            ...(isBO ? ['As of', '3BO Pro', '3BO RS', 'Rally date', 'Rally gain %', 'Rally high', 'Rally volume x', 'Pause range %', 'Prior volume %', 'Last volume %', 'RSI14', 'Vol / 9D', 'Weekly pivot'] : [])],
          filtered.map(r => [
            r.symbol, r.name, r.grade, r.stage, r.score, r.basePattern, r.volClass,
            BC.finite(r.estRiskPct) ? r.estRiskPct.toFixed(2) : '', r.sector,
            BC.finite(r.close) ? r.close.toFixed(2) : '',
            BC.finite(r.r1) ? r.r1.toFixed(2) : '', BC.finite(r.r21) ? r.r21.toFixed(2) : '',
            BC.finite(r.turn) ? r.turn.toFixed(2) : '', BC.finite(r.gap) ? r.gap.toFixed(2) : '',
            BC.finite(r.rvol) ? r.rvol.toFixed(2) : '', BC.finite(r.udvr) ? r.udvr.toFixed(2) : '',
            r.rs ?? '', BC.finite(r.adr) ? r.adr.toFixed(2) : '',
            r.minerviniPass ? 'PASS' : 'NO',
            BC.finite(r.epsYoy) ? r.epsYoy.toFixed(1) : '', BC.finite(r.revYoy) ? r.revYoy.toFixed(1) : '',
            BC.finite(r.fiiD) ? r.fiiD.toFixed(2) : '', BC.finite(r.diiD) ? r.diiD.toFixed(2) : '',
            BC.finite(r.instDelta) ? r.instDelta.toFixed(2) : '',
            BC.finite(r.dealNetCr) ? r.dealNetCr.toFixed(2) : '',
            r.rf.level, r.why, ...window.SwingScreen.csvValues(r),
            ...(isBO ? [snap.latest, r.boSignal?.pro ? 'YES' : 'NO', r.boSignal?.rs ?? '', r.boSignal?.date ?? '',
              ...['gain', 'high', 'multiple', 'range', 'prev', 'last', 'rsi', 'ratio', 'pivot'].map(k => BC.finite(r.boSignal?.[k]) ? r.boSignal[k].toFixed(2) : '')] : []),
          ])
        );
      BC.downloadFile(`t1-radar-${state.filter}-${snap.latest || 'screen'}.csv`, csv, 'text/csv');
      BC.toast(`Exported ${isNewView ? extraFiltered.length : filtered.length} ${isNewView ? 'new listings' : 'screened stocks'}`);
    });
    host.querySelector('#smrMore')?.addEventListener('click', () => { state.limit += 60; render(host); });
    host.querySelector('#smrOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
    host.querySelector('#smrWatchBtn')?.addEventListener('click', () => {
      if (!selectedRow) return;
      const nowStar = !snap.watchlist.has(selectedRow.symbol);
      BC.addToWatchlist(selectedRow.symbol, nowStar);
      BC.toast(`${selectedRow.symbol} ${nowStar ? 'added to' : 'removed from'} watchlist`);
      render(host);
    });
    host.querySelector('#smrResBtn')?.addEventListener('click', () => {
      if (!selectedRow) return;
      const sym = selectedRow.symbol;
      (BC.ensureRoute?.('hub') || Promise.resolve()).then(() => {
        const hub = BC.getModule('hub');
        if (hub?.openCompany) hub.openCompany(sym);
        else window.BCHub?.open('hub');
      });
    });
    const sr = host.querySelector('#smrSearch');
    if (sr) sr.oninput = () => { state.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { if (window.BCHub?.current() !== 'radar') return; render(host); const n = host.querySelector('#smrSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };
  }

  // A session rollover can invalidate signals without changing the published version.
  window.addEventListener('prices-active', () => { cache.key = ''; });
  window.addEventListener('bc-regime-ready', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'radar') render(hv);
  });
  window.addEventListener('bc-live-deals', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'radar') render(hv);
  });
  window.addEventListener('bc-extra-ready', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'radar') render(hv);
  });

  BC.register('radar', {
    render, title: 'Institutional Screener & Radar',
    openSwing() { state.view = 'swing'; window.BCHub?.open('radar'); },
    open3BO() { enterBO(); window.BCHub?.open('radar'); },
  });
})();
