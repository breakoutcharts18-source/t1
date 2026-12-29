/* Breakout Charts T1 — Stock Screener Groups (#groups) + Market Lab Sector Map Suite
 * Combines xang1234/stock-screener #/groups (Table, RRG, Matrix Grid & Clusters, Detail Modal,
 * Charts Grid, Breadth ±4% Attribution) with heysanjeevv/market-lab Sector Map (Horizon Bubbles,
 * Radial Mind-Map, Stock vs Sector card). Zero fabricated quotes; honest universe baselines.
 */
(() => {
  'use strict';
  const BC = window.BC;
  const G = window.BCGroups;
  const ML = window.MLData;

  const state = {
    view: 'table',            // 'table' | 'rrg' | 'matrix' | 'sectormap' | 'breadth' | 'scan' | 'health'
    moversPeriod: '1w',       // '1w' | '1m' | '3m' | '6m'
    rankMode: 'change',       // 'change' | 'prior'
    orderBy: 'rank',
    order: 'asc',
    rrgScope: 'groups',       // 'groups' | 'sectors'
    rrgTails: true,
    rrgLabels: false,
    rrgQuadrants: new Set(),
    rrgRankMin: 1,
    rrgRankMax: 999,
    rrgSearch: '',
    rrgZoom: null,            // { xMin, xMax, yMin, yMax } | null
    rrgHover: '',
    matrixLayout: 'grid',     // 'grid' | 'clusters'
    matrixMetric: 'price_change_1d',
    matrixSector: '',
    matrixGroup: '',
    matrixSearch: '',
    matrixTiers: new Set(G.CAP_TIERS.map(t => t.id)),
    matrixCoverageOpen: false,
    drawerStock: null,
    drawerList: null,         // { title, stocks }
    modalGroup: null,
    modalTab: 'overview',     // 'overview' | 'charts'
    modalUnlockedChart: '',
    mapRange: 'r1',           // 'r1' | 'r5' | 'r21' | 'r63'
    mapSector: '',
    mapStock: '',
    breadthSessionIdx: 0,
    breadthExpanded: new Set(),
    breadthSort: 'total',
    breadthDir: -1,
    scanType: 'minervini',
    scanSearch: '',
    scanLimit: 500,
    scanMinRs: 0,
  };

  let _cache = { key: '', data: null };
  let _srv = { data: null, version: '', loading: false, failed: false };
  let _breadthSrv = { data: null, version: '', loading: false, failed: false };
  let _scanSrv = { data: null, version: '', loading: false, failed: false };
  let _healthSrv = { data: null, version: '', loading: false, failed: false };
  const _chartCache = new Map();
  const _chartInFlight = new Set();

  function remoteVer() {
    try { return typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version ? remoteSnapshot.version : ''; } catch { return ''; }
  }

  function hydrateServerGroups(raw) {
    if (!raw || !Array.isArray(raw.groups) || !raw.matrix?.stocks) return null;
    const stockBySym = new Map();
    const sparks = raw.sparks || {};
    for (const s of raw.matrix.stocks) {
      const p30 = sparks[s.symbol] || null;
      const obj = { ...s, p30 };
      stockBySym.set(s.symbol, obj);
    }
    const hydrateList = arr => (arr || []).map(b => ({
      ...b,
      members: Array.isArray(b.members) ? b.members.map(m => ({ ...m, p30: m.p30 || sparks[m.symbol] || null }))
        : (b.memberSyms || []).map(sym => stockBySym.get(sym)).filter(Boolean),
    }));
    const groups = hydrateList(raw.groups);
    const sectors = hydrateList(raw.sectors);
    return {
      ...raw,
      groups,
      sectors,
      matrix: { ...raw.matrix, stocks: [...stockBySym.values()] },
    };
  }

  function ensureServerGroups(snap) {
    if (snap.isDemo) return;
    const ver = remoteVer();
    if (_srv.data && (!ver || _srv.data.version === ver || _srv.requestedVersion === ver)) return;
    if (_srv.loading || (_srv.failed && _srv.requestedVersion === ver)) return;
    if (typeof fetch !== 'function') return;
    _srv.loading = true;
    _srv.requestedVersion = ver;
    fetch('./eod/groups.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 1 && Array.isArray(j.groups)) {
          _srv.data = hydrateServerGroups(j);
          _srv.version = j.version || ver;
          _srv.failed = false;
          window.BCGroupsServer = _srv.data;
          window.dispatchEvent(new CustomEvent('bc-groups-ready', { detail: { latest: j.latest, version: j.version } }));
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'groups') render(hv);
        } else {
          _srv.failed = true;
        }
      })
      .catch(() => { _srv.failed = true; })
      .finally(() => { _srv.loading = false; });
  }


  function ensureServerBreadth(snap) {
    if (snap.isDemo || _breadthSrv.loading || typeof fetch !== 'function') return;
    const ver = remoteVer();
    if (_breadthSrv.data && (!ver || _breadthSrv.version === ver || _breadthSrv.requestedVersion === ver)) return;
    if (_breadthSrv.failed && _breadthSrv.requestedVersion === ver) return;
    _breadthSrv.loading = true;
    _breadthSrv.requestedVersion = ver;
    fetch('./eod/breadth.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 't1-india-breadth-v1' && Array.isArray(j.history)) {
          _breadthSrv.data = j;
          _breadthSrv.version = j.source?.eodVersion || ver;
          _breadthSrv.failed = false;
          window.T1BreadthServer = j;
          window.dispatchEvent(new CustomEvent('t1-breadth-ready', { detail: { latest: j.latest, revision: j.revision } }));
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'groups' && state.view === 'breadth') render(hv);
        } else {
          _breadthSrv.failed = true;
        }
      })
      .catch(() => { _breadthSrv.failed = true; })
      .finally(() => { _breadthSrv.loading = false; });
  }


  function ensureServerHealth(snap) {
    if (snap.isDemo || _healthSrv.loading || typeof fetch !== 'function') return;
    const ver = remoteVer();
    if (_healthSrv.data && (!ver || _healthSrv.version === ver || _healthSrv.requestedVersion === ver)) return;
    if (_healthSrv.failed && _healthSrv.requestedVersion === ver) return;
    _healthSrv.loading = true; _healthSrv.requestedVersion = ver;
    fetch('./eod/market-health.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 't1-market-health-v1' && j.latest && Array.isArray(j.components)) {
          _healthSrv.data = j; _healthSrv.version = j.version || ver; _healthSrv.failed = false;
          window.T1MarketHealthSnapshot = j;
          window.dispatchEvent(new CustomEvent('t1-market-health-ready', { detail: { latest: j.latest, revision: j.revision } }));
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'groups' && state.view === 'health') render(hv);
        } else _healthSrv.failed = true;
      }).catch(() => { _healthSrv.failed = true; }).finally(() => { _healthSrv.loading = false; });
  }

  function ensureServerScan(snap) {
    if (snap.isDemo || _scanSrv.loading || typeof fetch !== 'function') return;
    const ver = remoteVer();
    if (_scanSrv.data && (!ver || _scanSrv.version === ver || _scanSrv.requestedVersion === ver)) return;
    if (_scanSrv.failed && _scanSrv.requestedVersion === ver) return;
    _scanSrv.loading = true; _scanSrv.requestedVersion = ver;
    fetch('./eod/scan.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 't1-india-scan-v1' && Array.isArray(j.rows) && j.latest) {
          _scanSrv.data = j; _scanSrv.version = j.version || ver; _scanSrv.failed = false;
          window.T1ScanServer = j;
          window.dispatchEvent(new CustomEvent('t1-scan-ready', { detail: { latest: j.latest, revision: j.revision } }));
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'groups' && state.view === 'scan') render(hv);
        } else _scanSrv.failed = true;
      }).catch(() => { _scanSrv.failed = true; }).finally(() => { _scanSrv.loading = false; });
  }

  function renderMarketHealthView() {
    const p = _healthSrv.data || window.T1MarketHealthSnapshot;
    if (!p) return '<div class="bc-empty">Market Health snapshot is loading. If it remains unavailable, check the latest EOD build.</div>';
    const score = BC.finite(p.healthScore) ? p.healthScore.toFixed(0) : '—';
    const components = (p.components || []).map(x => '<tr><td><strong>' + BC.esc(x.label) + '</strong><div class="bc-panel-meta">' + BC.esc(x.source || '') + '</div></td><td class="num">' + (BC.finite(x.value) ? x.value.toFixed(1) + ' / 100' : 'Unavailable') + '</td><td class="num">' + (BC.finite(x.contribution) ? x.contribution.toFixed(1) : '—') + '</td><td>' + BC.esc(x.sourceDate || '—') + '</td></tr>').join('');
    const missing = (p.unavailableInputs || []).map(x => '<li><strong>' + BC.esc(x.label) + '</strong> — ' + BC.esc(x.reason) + '</li>').join('');
    const history = (p.history || []).slice(-15).reverse().map(x => '<tr><td>' + BC.esc(x.date) + '</td><td class="num">' + (BC.finite(x.score) ? x.score.toFixed(0) : '—') + '</td><td>' + BC.esc(x.stance || '—') + '</td><td>' + BC.esc(x.method || '') + '</td></tr>').join('');
    const bc = p.benchmarkContext;
    const benchPanel = bc ? '<div class="bc-panel" style="margin:12px 0"><div class="bc-panel-head"><h3>' + BC.esc(bc.symbol || 'NIFTY 500') + ' Benchmark Trend</h3><span class="bc-panel-meta">Verified archive as of ' + BC.esc(bc.latest || '—') + (bc.latest && bc.latest !== p.latest ? ' (EOD ' + BC.esc(p.latest) + ')' : '') + '</span></div>' +
      '<div class="bc-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">' +
        '<div><div class="bc-eyebrow">CLOSE</div><strong style="font-size:18px">' + (BC.finite(bc.last) ? bc.last.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—') + '</strong></div>' +
        '<div><div class="bc-eyebrow">VS 50 DMA</div><strong class="' + BC.clsSign(bc.vsSma50Pct) + '" style="font-size:18px">' + (BC.finite(bc.vsSma50Pct) ? BC.fmtSigned(bc.vsSma50Pct, 2, '%') : '—') + '</strong><div class="bc-panel-meta">50D ' + (BC.finite(bc.sma50) ? bc.sma50.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '—') + '</div></div>' +
        '<div><div class="bc-eyebrow">VS 200 DMA</div><strong class="' + BC.clsSign(bc.vsSma200Pct) + '" style="font-size:18px">' + (BC.finite(bc.vsSma200Pct) ? BC.fmtSigned(bc.vsSma200Pct, 2, '%') : '—') + '</strong><div class="bc-panel-meta">200D ' + (BC.finite(bc.sma200) ? bc.sma200.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '—') + '</div></div>' +
        '<div><div class="bc-eyebrow">OFF 52W HIGH</div><strong class="' + BC.clsSign(bc.off52whPct) + '" style="font-size:18px">' + (BC.finite(bc.off52whPct) ? BC.fmtSigned(bc.off52whPct, 2, '%') : '—') + '</strong></div>' +
        '<div><div class="bc-eyebrow">DIST. DAYS (25D)</div><strong style="font-size:18px">' + (BC.finite(bc.distDays25) ? String(bc.distDays25) : '—') + '</strong><div class="bc-panel-meta">' + (BC.finite(bc.distDays25) ? 'Close ≤−0.2% on ↑ vol' : 'Volume n/a') + '</div></div>' +
      '</div></div>' : '';
    return '<section class="bc-section">' +
      '<div class="bc-section-head"><div><div class="bc-eyebrow">INDIA MARKET REGIME · ' + BC.esc(p.latest) + ' · ' + BC.esc(p.revision) + '</div><h2>Market Health &amp; Exposure</h2><p class="bc-panel-meta">A transparent breadth-and-sector-rotation regime indicator. It does not generate a target portfolio allocation.</p></div></div>' +
      '<div class="bc-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:14px 0">' +
        '<div class="bc-panel"><div class="bc-eyebrow">MARKET HEALTH</div><div style="font-size:42px;font-weight:750;line-height:1.15">' + score + '<span style="font-size:14px;font-weight:500"> / 100</span></div><div class="bc-panel-meta">Weighted available inputs</div></div>' +
        '<div class="bc-panel"><div class="bc-eyebrow">REGIME</div><h2 style="margin:8px 0">' + BC.esc(p.exposurePosture || 'Unavailable') + '</h2><div class="bc-panel-meta">Qualitative exposure bias: ' + BC.esc(p.exposureBias || 'Unavailable') + '</div></div>' +
        '<div class="bc-panel"><div class="bc-eyebrow">CONFIDENCE</div><h2 style="margin:8px 0">' + BC.esc(p.confidence || '—') + '</h2><div class="bc-panel-meta">' + Math.round((p.coverage?.availableWeight || 0) * 100) + '% component-weight coverage · ' + (p.coverage?.sectorCount || 0) + ' sectors</div></div>' +
      '</div>' +
      benchPanel +
      '<div class="bc-panel" style="margin:12px 0"><div class="bc-panel-head"><h3>Score decomposition</h3><span class="bc-panel-meta">Contribution points after available-weight normalization</span></div><div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Component</th><th class="num">Score</th><th class="num">Contribution</th><th>As of</th></tr></thead><tbody>' + components + '</tbody></table></div></div>' +
      '<div class="bc-panel" style="margin:12px 0"><div class="bc-panel-head"><h3>Unavailable inputs</h3><span class="bc-panel-meta">Not inferred or replaced with zero</span></div><ul>' + missing + '</ul><p class="bc-panel-meta">' + BC.esc(p.confidenceReason || '') + '</p></div>' +
      '<div class="bc-panel" style="margin:12px 0"><div class="bc-panel-head"><h3>Historical breadth regime</h3><span class="bc-panel-meta">Breadth-only history; sector rotation is current-snapshot only</span></div><div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Date</th><th class="num">Score</th><th>Stance</th><th>Method</th></tr></thead><tbody>' + (history || '<tr><td colspan="4">No history available</td></tr>') + '</tbody></table></div></div>' +
      (() => {
        const RP = window.BCRegimePerf;
        if (!RP?.buildDashboard) return '';
        const snapNow = BC.snapshot();
        const dash = RP.buildDashboard({
          snap: snapNow,
          sectors: snapNow.sectors,
          breadthHistory: (_breadthSrv.data || window.T1BreadthServer)?.history || [],
          benchmark: p.benchmarkContext ? { nifty500: p.benchmarkContext, indiaVix: p.indiaVix || null } : null,
        });
        const r = dash.rolling || {};
        const rollRows = [20, 60, 120, 252].map(w => {
          const d = r[w] || {};
          return `<tr>
            <td><strong>${w} Sessions</strong><div class="bc-panel-meta">from ${BC.esc(d.fromDate || '—')}</div></td>
            <td class="num">${d.completed20D ?? 0} <small class="bc-muted">(+${d.incomplete20DExcluded ?? 0} open excl.)</small></td>
            <td class="num">${d.hold5DRate != null ? d.hold5DRate + '%' : '—'}</td>
            <td class="num">${d.failed5DRate != null ? d.failed5DRate + '%' : '—'}</td>
            <td class="num">${d.successRate20D != null ? d.successRate20D + '%' : '—'}</td>
            <td class="num">${d.avgRet5D != null ? BC.fmtSigned(d.avgRet5D, 2, '%') : '—'} / ${d.avgRet20D != null ? BC.fmtSigned(d.avgRet20D, 2, '%') : '—'}</td>
            <td class="num">${d.medianRet20D != null ? BC.fmtSigned(d.medianRet20D, 2, '%') : '—'}</td>
            <td class="num">${d.pctHit1RBeforeMinus1R != null ? d.pctHit1RBeforeMinus1R + '%' : '—'} / ${d.pctHit2RBeforeMinus1R != null ? d.pctHit2RBeforeMinus1R + '%' : '—'}</td>
            <td class="num">${d.avgMfe20D != null ? '+' + d.avgMfe20D + '%' : '—'} / ${d.avgMae20D != null ? d.avgMae20D + '%' : '—'}</td>
          </tr>`;
        }).join('');
        const bkRows = list => (list || []).slice(0, 6).map(x => `<tr><td>${BC.esc(x.name)}</td><td class="num">${x.completed20D}</td><td class="num">${x.hold5DRate ?? '—'}%</td><td class="num">${x.pctHit1RBeforeMinus1R ?? '—'}%</td><td class="num">${x.medianRet20D != null ? BC.fmtSigned(x.medianRet20D, 1, '%') : '—'}</td></tr>`).join('');
        return `<div class="bc-panel" style="margin:12px 0;border-left:3px solid ${dash.environment.classification === 'Strong' || dash.environment.classification === 'Selectively bullish' ? 'var(--bc-pos,var(--green,#059669))' : dash.environment.classification === 'High risk' || dash.environment.classification === 'Weak' ? 'var(--bc-neg,var(--red,#e11d48))' : 'var(--bc-warn,var(--amber,#b45309))'}">
          <div class="bc-panel-head">
            <div><h3>Are my trading setups working in the current market?</h3><div class="bc-panel-meta">${BC.esc(dash.answerToUser)}</div></div>
            <span class="bc-pill ${dash.environment.uncertainty ? 'warn' : 'info'}">${BC.esc(dash.environment.classification)} · Max Exp ${dash.environment.maxExposurePct}% · Risk/trade ${dash.environment.riskPerTradePct}%</span>
          </div>
          <div class="bc-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:10px">
            <div class="bc-kpi"><small>Profitable Sectors (21D)</small><strong>${dash.breadthMetrics.pctProfitableSectors ?? '—'}%</strong><span>Churn Δ: ${dash.breadthMetrics.avgSectorChurn ?? '—'}</span></div>
            <div class="bc-kpi"><small>52W Highs / Lows</small><strong>${dash.breadthMetrics.newHighs52W} / ${dash.breadthMetrics.newLows52W}</strong><span>Accel 5D: ${dash.breadthMetrics.breadthAccel5d != null ? BC.fmtSigned(dash.breadthMetrics.breadthAccel5d, 1, ' pp') : 'Unavailable'}</span></div>
            <div class="bc-kpi"><small>India VIX</small><strong>${typeof dash.breadthMetrics.indiaVix === 'number' ? dash.breadthMetrics.indiaVix : 'Unavailable'}</strong><span>${typeof dash.breadthMetrics.indiaVix === 'number' ? 'Verified' : 'Excluded until verified'}</span></div>
            <div class="bc-kpi"><small>Loaded Eval Sample</small><strong>${dash.universeEvaluated} stocks</strong><span>${dash.environment.uncertainty ? 'Low sample warning' : 'Statistically active'}</span></div>
          </div>
          <div class="bc-note" style="margin-bottom:10px"><strong>Driving conditions:</strong> ${dash.environment.reasons.map(s => BC.esc(s)).join(' · ') || '—'}</div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Window</th><th class="num">Completed 20D</th><th class="num">5D Hold</th><th class="num">5D Fail</th><th class="num">20D Win%</th><th class="num">Avg 5D / 20D</th><th class="num">Med 20D</th><th class="num">+1R / +2R bef -1R</th><th class="num">MFE / MAE</th></tr></thead>
            <tbody>${rollRows}</tbody>
          </table></div>
          <div class="bc-grid-2" style="margin-top:12px">
            <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>By Setup Type</th><th class="num">n</th><th class="num">5D Hold</th><th class="num">+1R bef -1R</th><th class="num">Med 20D</th></tr></thead><tbody>${bkRows(dash.breakdowns.setupType) || '<tr><td colspan="5" class="bc-muted">Sync chart history for completed-window breakdown.</td></tr>'}</tbody></table></div>
            <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>By Vol / RS / MCap / Base</th><th class="num">n</th><th class="num">5D Hold</th><th class="num">+1R bef -1R</th><th class="num">Med 20D</th></tr></thead><tbody>${bkRows([...(dash.breakdowns.volume || []), ...(dash.breakdowns.rsRange || []), ...(dash.breakdowns.baseQuality || [])]) || '<tr><td colspan="5" class="bc-muted">Sync chart history for completed-window breakdown.</td></tr>'}</tbody></table></div>
          </div>
        </div>`;
      })() +
      '</section>';
  }

  function filteredScanRows(p) {
    const source = p.screeners || {};
    const type = state.scanType;
    const rowBySymbol = new Map(p.rows.map(x => [x.symbol, x]));
    const rows = type === 'all' ? p.rows : (source[type] || []).map(symbol => rowBySymbol.get(symbol)).filter(Boolean);
    const q = BC.normalizeSearch(state.scanSearch).toUpperCase();
    return rows.filter(x => (!q || x.symbol.includes(q) || (x.name || '').toUpperCase().includes(q)) && (state.scanMinRs === 0 || (x.rs != null && x.rs >= state.scanMinRs)));
  }

  function renderScanView() {
    const p = _scanSrv.data || window.T1ScanServer;
    if (!p) return '<div class="bc-empty">India Scan snapshot is loading. If it remains unavailable, check the latest EOD build.</div>';
    const source = p.screeners || {};
    const type = state.scanType;
    const filtered = filteredScanRows(p);
    const visible = filtered.slice(0, state.scanLimit);
    const pct = v => BC.finite(v) ? (v > 0 ? '+' : '') + v.toFixed(1) + '%' : '—';
    const n = p.coverage?.symbolsEvaluated || p.rows.length;
    return `<section class="bc-section">
      <div class="bc-section-head"><div><div class="bc-eyebrow">NSE EOD · ${BC.esc(p.latest)} · ${n.toLocaleString('en-IN')} aligned symbols</div><h2>India Stock Scanner</h2><p class="bc-panel-meta">Technical scans only where source data supports them. Missing fundamentals and listing dates are not inferred.</p></div></div>
      <div class="bc-toolbar" style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">
        <select id="t1ScanType"><option value="minervini" ${type==='minervini'?'selected':''}>Minervini · ${source.minervini?.length||0}</option><option value="canslim" ${type==='canslim'?'selected':''}>CANSLIM technical proxy · ${source.canslim?.length||0}</option><option value="volume" ${type==='volume'?'selected':''}>Volume breakthrough · ${source.volume?.length||0}</option><option value="setups" ${type==='setups'?'selected':''}>Setup candidates · ${source.setups?.length||0}</option><option value="all" ${type==='all'?'selected':''}>All aligned stocks · ${p.rows.length}</option></select>
        <input id="t1ScanSearch" placeholder="Search symbol or company" value="${BC.esc(state.scanSearch)}" style="min-width:180px">
        <label>Minimum RS <input id="t1ScanRs" type="number" min="0" max="99" value="${state.scanMinRs}" style="width:64px"></label>
        <button id="t1ScanCsv" type="button">Export CSV</button>
      </div>
      <div class="bc-panel-meta" style="margin:8px 0">Showing ${visible.length} of ${filtered.length} results · CSV includes all matches · CANSLIM uses technical evidence only.</div>
      <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Symbol</th><th>RS</th><th>Close</th><th>1W</th><th>1M</th><th>3M</th><th>vs 52W high</th><th>RVOL</th><th>Setup / evidence</th></tr></thead><tbody>${visible.map(x=>`<tr><td><strong>${BC.esc(x.symbol)}</strong><div class="bc-panel-meta">${BC.esc(x.name||x.sector||'')}</div></td><td>${BC.fmt(x.rs,0)}</td><td>${BC.fmt(x.close,2)}</td><td>${pct(x.ret5)}</td><td>${pct(x.ret21)}</td><td>${pct(x.ret63)}</td><td>${pct(x.fromHigh)}</td><td>${BC.fmt(x.rvol50,2)}×</td><td>${BC.esc((x.setups?.signals||[]).join(', ') || (x.minervini?.pass?'Minervini pass':x.volumeBreakthrough?'Volume high':'' )||'—')}</td></tr>`).join('')}</tbody></table></div>
      ${visible.length < filtered.length ? `<button type="button" class="bc-btn sm" id="t1ScanMore">Show more (${filtered.length - visible.length} remaining)</button>` : ''}
      <details style="margin-top:14px"><summary>Methodology and data coverage</summary><p class="bc-panel-meta">Minervini: RS ≥70, price above stacked 50/150/200-day averages, rising 200-day average, 30% above 252-session low and within 25% of 252-session high. CANSLIM does not include current/annual EPS growth or institutional sponsorship. Volume records use 252 sessions, not five years. Setup labels are transparent proxies, not confirmed chart-pattern detections.</p><p class="bc-panel-meta">Coverage: ${p.coverage.fundamentalCoverage} fundamentals joined; ${p.coverage.listingDateCoverage} verified listing dates joined. Source: ${BC.esc(p.source.price)} and ${BC.esc(p.source.volume)}.</p></details>
    </section>`;
  }

  function ensureModalCharts(syms, host) {
    const ver = remoteVer() || _srv.version;
    if (!ver || typeof fetch !== 'function') return;
    if (_chartCache._ver !== ver) { _chartCache.clear(); _chartCache._ver = ver; }
    const todo = syms.filter(s => !_chartCache.has(s) && !_chartInFlight.has(ver + ':' + s)).slice(0, 6);
    if (!todo.length) return;
    todo.forEach(s => _chartInFlight.add(ver + ':' + s));
    Promise.all(todo.map(sym =>
      fetch(`./eod/${ver}/charts/${encodeURIComponent(sym)}.json`, { cache: 'force-cache' })
        .then(r => (r.ok ? r.json() : null))
        .then(rows => { if (_chartCache._ver !== ver) return; if (Array.isArray(rows) && rows.length) _chartCache.set(sym, rows); else _chartCache.set(sym, []); })
        .catch(() => { if (_chartCache._ver === ver) _chartCache.set(sym, []); })
        .finally(() => { _chartInFlight.delete(ver + ':' + sym); })
    )).then(() => {
      if (state.modalGroup && state.modalTab === 'charts' && window.BCHub?.current?.() === 'groups') render(host);
    });
  }

  const DEMO_SECS = ['Capital Goods', 'Pharma & Healthcare', 'IT Services', 'Financial Services'];
  function demoSec(sym) {
    let h = 0;
    for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) >>> 0;
    return DEMO_SECS[h % DEMO_SECS.length];
  }

  function getData(snap) {
    G.ensureTaxonomy();
    ensureServerGroups(snap);
    ensureServerBreadth(snap);
    ensureServerScan(snap);
    ensureServerHealth(snap);
    const ver = remoteVer();
    if (!snap.isDemo && _srv.data && (!ver || _srv.data.version === ver)) {
      return _srv.data;
    }
    const tax = G.getTaxonomy();
    const mc = BC.getMcSnapshot();
    const key = `${snap.mode}|${snap.latest}|${snap.active.length}|${tax ? tax.count : 0}|${mc?.date || ''}|${Object.keys(mc?.m || {}).length}`;
    if (_cache.key === key && _cache.data) return _cache.data;
    const secLookup = new Map();
    for (const s of (snap.sectors || [])) for (const m of (s.members || [])) secLookup.set(m.symbol, s.name);
    const enriched = snap.active.map(x => {
      if (x.industry) return x;
      if (secLookup.has(x.symbol)) return { ...x, industry: secLookup.get(x.symbol) };
      if (snap.isDemo) return { ...x, industry: demoSec(x.symbol) };
      return x;
    });
    const data = G.computeFullGroups(enriched, snap.seriesMap, mc, tax, { minMembers: snap.active.length >= 60 ? 3 : 2, tailWeeks: 8 });
    _cache = { key, data };
    return data;
  }

  const isDark = () => document.documentElement.dataset.theme === 'dark';

  function fmtVal(val, metric) {
    if (!BC.finite(val)) return '—';
    if (metric === 'rs_rating') return val.toFixed(1);
    return (val > 0 ? '+' : '') + val.toFixed(2) + '%';
  }

  function fmtMcap(cr) {
    if (!BC.finite(cr) || cr <= 0) return 'Unknown cap';
    if (cr >= 100000) return `₹${(cr / 100000).toFixed(2)}L cr`;
    if (cr >= 1000) return `₹${Math.round(cr).toLocaleString('en-IN')} cr`;
    return `₹${cr.toFixed(1)} cr`;
  }

  function rankBadge(rank, total) {
    if (!BC.finite(rank)) return '<span class="muted">—</span>';
    const col = G.rankColor(rank, total, isDark());
    return `<span class="ss-rank-badge" style="color:${col};border-color:${col}44;background:${col}1a">${rank}</span>`;
  }

  function deltaCell(val, rank, priorMode) {
    if (!BC.finite(val)) return '<span class="muted">—</span>';
    if (priorMode) {
      const prior = BC.finite(rank) ? rank + val : null;
      return prior ? `<span class="ss-mono">${prior}</span>` : '<span class="muted">—</span>';
    }
    if (val > 0) return `<span class="ss-delta up">↗ +${val}</span>`;
    if (val < 0) return `<span class="ss-delta down">↘ ${val}</span>`;
    return '<span class="ss-delta flat">0</span>';
  }

  /* ---------- 1. TABLE & MOVERS VIEW ---------- */
  function renderTableView(data) {
    const dark = isDark();
    const total = Math.max(1, data.groups.length);
    const mv = data.movers[state.moversPeriod] || { gainers: [], losers: [] };
    const sorted = G.sortGroupRows(data.groups, state.orderBy, state.order, state.rankMode === 'prior');
    const arrow = k => state.orderBy === k ? (state.order === 'asc' ? ' ↑' : ' ↓') : '';
    const pk = 'rank_change_' + state.moversPeriod;

    const moverTable = (rows, empty) => rows.length ? `<table class="bc-table compact">
      <thead><tr><th>Group</th><th class="num">Rank</th><th class="num">Change</th></tr></thead>
      <tbody>${rows.slice(0, 5).map(r => `<tr class="ss-click-row" data-gmodal="${BC.esc(r.name)}">
        <td><strong>${BC.esc(r.name)}</strong><div class="muted" style="font-size:10.5px">RS ${BC.fmt(r.avgRs, 1)} · ${r.numStocks} stocks</div></td>
        <td class="num">${rankBadge(r.rank, total)}</td>
        <td class="num">${deltaCell(r[pk], r.rank, false)}</td>
      </tr>`).join('')}</tbody>
    </table>` : `<div class="bc-panel-meta" style="padding:12px 0">${empty}</div>`;

    const rsTd = v => `<td class="num ss-rs-cell" style="${G.rsCellStyle(v, dark)}">${BC.finite(v) ? v.toFixed(1) : '—'}</td>`;

    return `<div class="ss-table-layout">
      <section class="bc-panel ss-movers-col">
        <div class="bc-panel-head">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <h2>Rank Movers</h2>
            <div class="bc-tabs" style="margin:0">
              ${[['1w', '1W'], ['1m', '1M'], ['3m', '3M'], ['6m', '6M']].map(([k, lbl]) => `<button type="button" class="${state.moversPeriod === k ? 'active' : ''}" data-gmover="${k}">${lbl}</button>`).join('')}
            </div>
          </div>
          <span class="bc-panel-meta">Top 5 gainers &amp; losers (${state.moversPeriod.toUpperCase()})</span>
        </div>
        <div class="ss-movers-pair">
          <div class="ss-mover-block">
            <div class="ss-mover-title up">Top Rank Gainers (${state.moversPeriod.toUpperCase()})</div>
            ${moverTable(mv.gainers, 'No positive rank gainers for this window.')}
          </div>
          <div class="ss-mover-block">
            <div class="ss-mover-title down">Top Rank Losers (${state.moversPeriod.toUpperCase()})</div>
            ${moverTable(mv.losers, 'No negative rank losers for this window.')}
          </div>
        </div>
      </section>
      <section class="bc-panel" style="min-width:0">
        <div class="bc-panel-head">
          <div>
            <h2>All Industry Groups (${data.groups.length})</h2>
            <span class="bc-panel-meta">Balanced RS (1M 20% · 3M 30% · 6M 20% · 9M 15% · 12M 15%) · Click row for detail &amp; charts</span>
          </div>
          <div class="bc-controls">
            <div class="ss-seg">
              <button type="button" class="${state.rankMode === 'change' ? 'active' : ''}" data-rmode="change">Change</button>
              <button type="button" class="${state.rankMode === 'prior' ? 'active' : ''}" data-rmode="prior">Prior Rank</button>
            </div>
            <button type="button" class="bc-btn sm" id="ssExportCsv">CSV</button>
          </div>
        </div>
        <div class="bc-table-wrap ss-scroll-table">
          <table class="bc-table ss-rank-tbl">
            <thead><tr>
              <th data-gsort="rank">Rank${arrow('rank')}</th>
              <th data-gsort="name">Industry Group${arrow('name')}</th>
              <th class="num" data-gsort="avgRs" title="Balanced 12m composite RS (1-99)">RS${arrow('avgRs')}</th>
              <th class="num" data-gsort="rs1d">1D RS${arrow('rs1d')}</th>
              <th class="num" data-gsort="rs1w">1W RS${arrow('rs1w')}</th>
              <th class="num" data-gsort="rs1m">1M RS${arrow('rs1m')}</th>
              <th class="num" data-gsort="rs3m">3M RS${arrow('rs3m')}</th>
              <th class="num" data-gsort="rs6m">6M RS${arrow('rs6m')}</th>
              <th class="num" data-gsort="medRs">Med RS${arrow('medRs')}</th>
              <th class="num" data-gsort="wtdRs" title="Market-cap weighted RS">Wtd RS${arrow('wtdRs')}</th>
              <th class="num" data-gsort="disp" title="RS standard deviation inside group">Disp${arrow('disp')}</th>
              <th class="num" data-gsort="numStocks">#${arrow('numStocks')}</th>
              <th class="num" data-gsort="pctAbove80" title="% of stocks with RS >= 80">80+%${arrow('pctAbove80')}</th>
              <th data-gsort="topSymbol">Top</th>
              <th class="num" data-gsort="rank_change_1w">1W${arrow('rank_change_1w')}</th>
              <th class="num" data-gsort="rank_change_1m">1M Δ${arrow('rank_change_1m')}</th>
              <th class="num" data-gsort="rank_change_3m">3M Δ${arrow('rank_change_3m')}</th>
              <th class="num" data-gsort="rank_change_6m">6M${arrow('rank_change_6m')}</th>
            </tr></thead>
            <tbody>
              ${sorted.map(g => `<tr class="ss-click-row" data-gmodal="${BC.esc(g.name)}">
                <td>${rankBadge(g.rank, total)}</td>
                <td class="ss-grp-name" title="${BC.esc(g.name)} · ${BC.esc(g.sector)}"><strong>${BC.esc(g.name)}</strong><div class="muted" style="font-size:10px">${BC.esc(g.sector)}</div></td>
                ${rsTd(g.avgRs)}${rsTd(g.rs1d)}${rsTd(g.rs1w)}${rsTd(g.rs1m)}${rsTd(g.rs3m)}${rsTd(g.rs6m)}${rsTd(g.medRs)}${rsTd(g.wtdRs)}
                <td class="num ss-mono">${BC.fmt(g.disp, 1)}</td>
                <td class="num ss-mono">${g.numStocks}</td>
                <td class="num ss-mono">${BC.finite(g.pctAbove80) ? g.pctAbove80.toFixed(1) + '%' : '—'}</td>
                <td class="smr-nowrap"><strong>${BC.esc(g.topSymbol || '—')}</strong>${g.topName ? `<div class="muted" style="font-size:9.6px;max-width:86px;overflow:hidden;text-overflow:ellipsis">${BC.esc(g.topName)}</div>` : ''}</td>
                <td class="num">${deltaCell(g.rank_change_1w, g.rank, state.rankMode === 'prior')}</td>
                <td class="num">${deltaCell(g.rank_change_1m, g.rank, state.rankMode === 'prior')}</td>
                <td class="num">${deltaCell(g.rank_change_3m, g.rank, state.rankMode === 'prior')}</td>
                <td class="num">${deltaCell(g.rank_change_6m, g.rank, state.rankMode === 'prior')}</td>
              </tr>`).join('') || '<tr><td colspan="18" class="muted" style="text-align:center;padding:24px">Not enough constituent stocks to rank groups yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    </div>`;
  }

  /* ---------- 2. TEMPORAL DOUBLE Z-SCORE RRG VIEW ---------- */
  function renderRRGView(data) {
    const dark = isDark();
    const raw = state.rrgScope === 'sectors' ? data.rrgSectors : data.rrgGroups;
    const maxRank = Math.max(1, ...raw.map(r => r.rank || 1));
    const rMin = Math.min(state.rrgRankMin, maxRank);
    const rMax = Math.min(state.rrgRankMax >= 999 ? maxRank : state.rrgRankMax, maxRank);
    const qStr = state.rrgSearch.trim().toLowerCase();

    const shown = raw.filter(item => {
      if (state.rrgQuadrants.size && !state.rrgQuadrants.has(item.quadrant)) return false;
      if (item.rank < rMin || item.rank > rMax) return false;
      if (qStr && !item.name.toLowerCase().includes(qStr)) return false;
      return true;
    });

    const W = 960, H = 440, pad = { l: 48, r: 32, t: 22, b: 36 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;

    const allPts = shown.flatMap(g => (state.rrgTails ? g.tail : [g.current]));
    let xMin = 92, xMax = 108, yMin = 92, yMax = 108;
    if (state.rrgZoom) {
      ({ xMin, xMax, yMin, yMax } = state.rrgZoom);
    } else if (allPts.length) {
      const maxAbs = Math.max(8, ...allPts.map(p => Math.max(Math.abs(p.x - 100), Math.abs(p.y - 100))));
      const bound = Math.min(20, Math.ceil(maxAbs) + 1);
      xMin = 100 - bound; xMax = 100 + bound; yMin = 100 - bound; yMax = 100 + bound;
    }

    const xOf = v => pad.l + ((v - xMin) / (xMax - xMin)) * iw;
    const yOf = v => pad.t + ih - ((v - yMin) / (yMax - yMin)) * ih;
    const cx = Math.max(pad.l, Math.min(pad.l + iw, xOf(100)));
    const cy = Math.max(pad.t, Math.min(pad.t + ih, yOf(100)));
    const qCol = q => G.QUADRANT_COLORS[q]?.[dark ? 'dark' : 'light'] || '#8b93a7';
    const detailMode = shown.length <= 20;
    const maxStocks = Math.max(1, ...shown.map(s => s.numStocks || 1));

    const tickCount = 5;
    const dec = (xMax - xMin) > 8 ? 0 : (xMax - xMin) > 2 ? 1 : 2;
    const xTicks = Array.from({ length: tickCount }, (_, i) => xMin + ((xMax - xMin) * i) / (tickCount - 1));
    const yTicks = Array.from({ length: tickCount }, (_, i) => yMin + ((yMax - yMin) * i) / (tickCount - 1));

    const heads = [];
    const seriesSVG = shown.map(g => {
      const col = qCol(g.quadrant);
      const isHov = state.rrgHover === g.name;
      const dimmed = state.rrgHover && !isHov;
      const op = dimmed ? 0.18 : 1;
      const tail = state.rrgTails ? g.tail : [g.current];
      const pts = tail.map(p => ({ x: xOf(p.x), y: yOf(p.y), raw: p }));
      const head = pts[pts.length - 1];
      const rArea = 60 + ((g.numStocks || 1) / maxStocks) * 440;
      const headR = Math.max(4.5, Math.min(13, Math.sqrt(rArea / Math.PI)));
      heads.push({ name: g.name, cx: head.x, cy: head.y, col });

      let pathEl = '', arrowsEl = '', dotsEl = '';
      if (state.rrgTails && pts.length >= 2) {
        const segs = G.catmullRomSegments(pts);
        const d = G.splinePathD(segs);
        pathEl = isHov
          ? `<path d="${d}" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="5" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#C9CCD1" stroke-width="2.6" stroke-linecap="round"/>`
          : `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" stroke-opacity="0.58" stroke-linecap="round"/>`;
        const segList = detailMode || isHov ? segs : [segs[segs.length - 1]];
        arrowsEl = segList.map(s => {
          const arr = G.segmentMidpointArrow(s);
          if (!arr) return '';
          return `<polygon points="-5,-3 5,0 -5,3" fill="${isHov ? '#C9CCD1' : col}" fill-opacity="0.9" transform="translate(${arr.x.toFixed(1)},${arr.y.toFixed(1)}) rotate(${arr.deg.toFixed(1)})"/>`;
        }).join('');
        if (detailMode || isHov) {
          dotsEl = pts.slice(0, -1).map((p, i) => {
            const t = i / Math.max(1, pts.length - 1);
            const rr = (isHov ? 3 : 2) + 2.5 * t;
            return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rr.toFixed(1)}" fill="${col}" fill-opacity="${(0.25 + 0.5 * t).toFixed(2)}"><title>${BC.esc(g.name)} · ${p.raw.date} · Ratio ${p.raw.x.toFixed(1)} · Mom ${p.raw.y.toFixed(1)}</title></circle>`;
          }).join('');
        }
      }
      const titleTxt = `${g.name} (${g.quadrant}${g.isProvisional ? ' · provisional' : ''}) · Rank #${g.rank} · RS ${BC.fmt(g.avgRs, 1)} · Ratio ${g.current.x.toFixed(1)} · Mom ${g.current.y.toFixed(1)} · ${g.numStocks} stocks`;
      return `<g class="ss-rrg-series" data-rrg-name="${BC.esc(g.name)}" style="opacity:${op};cursor:${state.rrgScope === 'groups' ? 'pointer' : 'default'}" clip-path="url(#ssRrgClip)">
        ${pathEl}${arrowsEl}${dotsEl}
        <circle cx="${head.x.toFixed(1)}" cy="${head.y.toFixed(1)}" r="${headR.toFixed(1)}" fill="${col}" fill-opacity="${g.isProvisional ? '0.45' : '0.92'}" stroke="${isHov ? '#eef2f6' : (dark ? '#131822' : '#ffffff')}" stroke-width="${isHov ? '3' : '1.4'}">
          <title>${BC.esc(titleTxt)}</title>
        </circle>
      </g>`;
    }).join('');

    const labels = state.rrgLabels ? G.layoutRrgLabels(heads, { l: pad.l, r: pad.l + iw, t: pad.t, b: pad.t + ih }) : [];
    const labelSVG = labels.map(lb => `<text x="${lb.lx.toFixed(1)}" y="${lb.ly.toFixed(1)}" text-anchor="${lb.anchor}" font-size="10" font-weight="600" fill="${dark ? '#eef2f6' : '#111827'}" style="pointer-events:none;paint-order:stroke;stroke:${dark ? '#131822' : '#ffffff'};stroke-width:3px">${BC.esc(lb.text)}</text>`).join('');

    const qCounts = { Improving: 0, Leading: 0, Weakening: 0, Lagging: 0 };
    for (const r of raw) if (qCounts[r.quadrant] !== undefined) qCounts[r.quadrant]++;

    return `<section class="bc-panel">
      <div class="bc-panel-head">
        <div>
          <h2>Relative Rotation Graph — ${state.rrgScope === 'sectors' ? 'Sectors' : 'Groups'} <span class="muted" style="font-weight:400">· drag to zoom</span></h2>
          <span class="bc-panel-meta">Temporal Double Z-Score: EMA(5)→26w z-score×5.0 (RS-Ratio) · 4w diff→EMA(3)→13w z-score×5.0 (RS-Momentum) · ${shown.length}/${raw.length} shown</span>
        </div>
        <div class="bc-controls">
          <div class="ss-seg">
            <button type="button" class="${state.rrgScope === 'groups' ? 'active' : ''}" data-rscope="groups">Groups (${data.rrgGroups.length})</button>
            <button type="button" class="${state.rrgScope === 'sectors' ? 'active' : ''}" data-rscope="sectors">Sectors (${data.rrgSectors.length})</button>
          </div>
          <label class="ss-switch"><input type="checkbox" id="ssRrgTails" ${state.rrgTails ? 'checked' : ''}> Tails</label>
          <label class="ss-switch"><input type="checkbox" id="ssRrgLabels" ${state.rrgLabels ? 'checked' : ''}> Labels</label>
          ${state.rrgZoom ? '<button type="button" class="bc-btn sm" id="ssRrgResetZoom">Reset zoom</button>' : ''}
        </div>
      </div>

      <div class="ss-rrg-filters">
        <div class="bc-controls">
          ${['Improving', 'Leading', 'Weakening', 'Lagging'].map(q => {
            const active = state.rrgQuadrants.has(q);
            const c = qCol(q);
            return `<button type="button" class="bc-btn sm ${active ? 'active' : ''}" data-rrgq="${q}" style="${active ? `background:${c};border-color:${c};color:#0b0d12` : `border-color:${c}66;color:${c}`}">${q} (${qCounts[q]})</button>`;
          }).join('')}
        </div>
        <div class="bc-controls">
          <label class="bc-panel-meta">Rank <input type="number" class="bc-input ss-num-in" id="ssRrgMin" min="1" max="${maxRank}" value="${rMin}"> – <input type="number" class="bc-input ss-num-in" id="ssRrgMax" min="1" max="${maxRank}" value="${rMax}"></label>
          <input class="bc-input" id="ssRrgSearch" value="${BC.esc(state.rrgSearch)}" placeholder="Filter name…" style="width:160px;height:30px">
        </div>
      </div>

      ${!raw.length ? `<div class="bc-empty">At least 12 weekly observations are required for Temporal Double Z-Score RRG. Load real EOD history via Sync to populate weekly trails.</div>` : `
      <div class="ss-rrg-wrap" id="ssRrgWrap" data-xmin="${xMin}" data-xmax="${xMax}" data-ymin="${yMin}" data-ymax="${yMax}" data-pl="${pad.l}" data-pt="${pad.t}" data-iw="${iw}" data-ih="${ih}">
        <svg viewBox="0 0 ${W} ${H}" id="ssRrgSvg" role="img" aria-label="Temporal Double Z-Score Relative Rotation Graph">
          <defs><clipPath id="ssRrgClip"><rect x="${pad.l}" y="${pad.t}" width="${iw}" height="${ih}"/></clipPath></defs>
          <rect x="${cx}" y="${pad.t}" width="${Math.max(0, pad.l + iw - cx)}" height="${Math.max(0, cy - pad.t)}" fill="${qCol('Leading')}" fill-opacity="0.08"/>
          <rect x="${pad.l}" y="${pad.t}" width="${Math.max(0, cx - pad.l)}" height="${Math.max(0, cy - pad.t)}" fill="${qCol('Improving')}" fill-opacity="0.08"/>
          <rect x="${cx}" y="${cy}" width="${Math.max(0, pad.l + iw - cx)}" height="${Math.max(0, pad.t + ih - cy)}" fill="${qCol('Weakening')}" fill-opacity="0.08"/>
          <rect x="${pad.l}" y="${cy}" width="${Math.max(0, cx - pad.l)}" height="${Math.max(0, pad.t + ih - cy)}" fill="${qCol('Lagging')}" fill-opacity="0.08"/>
          <rect x="${pad.l}" y="${pad.t}" width="${iw}" height="${ih}" fill="none" stroke="var(--bc-line-strong)"/>
          <line x1="${cx}" y1="${pad.t}" x2="${cx}" y2="${pad.t + ih}" stroke="var(--bc-muted)" stroke-dasharray="4,3"/>
          <line x1="${pad.l}" y1="${cy}" x2="${pad.l + iw}" y2="${cy}" stroke="var(--bc-muted)" stroke-dasharray="4,3"/>
          ${xTicks.map(t => `<text x="${xOf(t).toFixed(1)}" y="${H - 16}" text-anchor="middle" font-size="10" fill="var(--bc-muted)">${t.toFixed(dec)}</text>`).join('')}
          ${yTicks.map(t => `<text x="${pad.l - 6}" y="${(yOf(t) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--bc-muted)">${t.toFixed(dec)}</text>`).join('')}
          <text x="${pad.l + 8}" y="${pad.t + 16}" font-size="11.5" font-weight="700" fill="${qCol('Improving')}">Improving</text>
          <text x="${pad.l + iw - 8}" y="${pad.t + 16}" text-anchor="end" font-size="11.5" font-weight="700" fill="${qCol('Leading')}">Leading</text>
          <text x="${pad.l + iw - 8}" y="${pad.t + ih - 8}" text-anchor="end" font-size="11.5" font-weight="700" fill="${qCol('Weakening')}">Weakening</text>
          <text x="${pad.l + 8}" y="${pad.t + ih - 8}" font-size="11.5" font-weight="700" fill="${qCol('Lagging')}">Lagging</text>
          <text x="${pad.l + iw / 2}" y="${H - 2}" text-anchor="middle" font-size="11" fill="var(--bc-muted)">RS-Ratio (100 = trailing 26w mean)</text>
          <text x="13" y="${pad.t + ih / 2}" text-anchor="middle" font-size="11" fill="var(--bc-muted)" transform="rotate(-90 13 ${pad.t + ih / 2})">RS-Momentum (100 = neutral velocity)</text>
          ${seriesSVG}
          ${labelSVG}
          <rect id="ssRrgBrush" x="0" y="0" width="0" height="0" fill="rgba(123,147,255,0.2)" stroke="#7b93ff" stroke-width="1.2" visibility="hidden"/>
        </svg>
      </div>`}
      <div class="bc-panel-meta" style="margin-top:8px">Provisional series (&lt;30 weeks) render semi-transparent. Drag inside the plot to zoom; hover a dot or trail to spotlight it; click a group node to open its Detail Modal.</div>
    </section>`;
  }

  /* ---------- 3. STOCK MATRIX (GRID & CLUSTERS) ---------- */
  function renderMatrixLegend() {
    const m = state.matrixMetric;
    if (m === 'rs_rating') {
      return [['≤20', '#a83240'], ['20–30', '#854349'], ['30–70', '#444c5c'], ['70–80', '#326a50'], ['≥80', '#23713e'], ['— Missing', isDark() ? '#303540' : '#e8eaef']]
        .map(([lbl, bg]) => `<span class="ss-leg"><i style="background:${bg}"></i>${lbl}</span>`).join('');
    }
    const step = m === 'price_change_1w' ? 2 : m === 'price_change_1m' ? 4 : 1;
    const b = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map(v => v * step);
    const lbls = [`<${b[0]}%`, `${b[0]}–${b[1]}%`, `${b[1]}–${b[2]}%`, `${b[2]}–${b[3]}%`, `${b[3]}–${b[4]}%`, `${b[4]}–${b[5]}%`, `≥${b[5]}%`];
    return lbls.map((l, i) => `<span class="ss-leg"><i style="background:${G.DAILY_COLORS[i]}"></i>${l}</span>`).join('') +
      `<span class="ss-leg"><i class="ss-hatch" style="background:${isDark() ? '#303540' : '#e8eaef'}"></i>— Missing</span>`;
  }

  function metricVal(s, metric) {
    if (metric === 'price_change_1w') return s.r5;
    if (metric === 'price_change_1m') return s.r21;
    if (metric === 'rs_rating') return s.rs;
    return s.r1;
  }

  function renderMatrixView(data) {
    const mx = data.matrix;
    if (!mx || !mx.stocks.length) return '<div class="bc-empty">No stocks available for the Matrix. Sync EOD prices first.</div>';
    const dark = isDark();
    const allSectors = [...new Set(mx.stocks.map(s => s.sector))].sort();
    const availGroups = [...new Set(mx.stocks.filter(s => !state.matrixSector || s.sector === state.matrixSector).map(s => s.group))].sort();
    if (state.matrixGroup && !availGroups.includes(state.matrixGroup)) state.matrixGroup = '';
    const activeTiers = G.CAP_TIERS.filter(t => state.matrixTiers.has(t.id));
    const model = G.buildMatrixModel(mx.stocks, {
      sector: state.matrixSector,
      group: state.matrixGroup,
      search: state.matrixSearch,
      tiers: [...state.matrixTiers],
    });

    const gridHTML = activeTiers.length ? `<div class="ss-mx-scroll">
      <div class="ss-mx-grid" style="grid-template-columns:168px repeat(${activeTiers.length}, minmax(132px, 1fr))">
        <div class="ss-mx-corner">Sector / Industry Group</div>
        ${activeTiers.map(t => `<div class="ss-mx-colhead">${BC.esc(t.label)} <span class="muted">${BC.esc(t.hint)}</span></div>`).join('')}
        ${model.gridRows.slice(0, 120).map(r => {
          if (r.type === 'sector') {
            return `<div class="ss-mx-secrow" style="grid-column:1 / -1"><strong>${BC.esc(r.sector)}</strong> <span class="muted">${r.count} stocks</span></div>`;
          }
          return `<div class="ss-mx-lbl">
            <button type="button" class="bc-link-sym" data-mxgrp="${BC.esc(r.sector)}||${BC.esc(r.group)}">${BC.esc(r.group)}</button>
            <div class="muted" style="font-size:10px">${r.count} stock${r.count === 1 ? '' : 's'}</div>
          </div>` + activeTiers.map(t => {
            const list = r.byTier[t.id] || [];
            const shown = list.slice(0, 12);
            const extra = list.length - shown.length;
            return `<div class="ss-mx-cell">
              <div class="ss-mx-tiles">
                ${shown.map(s => {
                  const v = metricVal(s, state.matrixMetric);
                  const col = G.matrixColor(v, state.matrixMetric, dark);
                  return `<button type="button" class="ss-tile ${col.missing ? 'ss-hatch' : ''}" data-mxstock="${BC.esc(s.symbol)}" style="background:${col.bg};color:${col.fg}" title="${BC.esc(s.symbol)} ${fmtVal(v, state.matrixMetric)}">
                    <span class="sym">${BC.esc(s.symbol)}</span>
                    <span class="val">${fmtVal(v, state.matrixMetric)}</span>
                  </button>`;
                }).join('')}
                ${extra > 0 ? `<button type="button" class="ss-more-btn" data-mxgrp="${BC.esc(r.sector)}||${BC.esc(r.group)}||${t.id}">+${extra} more</button>` : ''}
              </div>
            </div>`;
          }).join('');
        }).join('')}
      </div>
    </div>` : '<div class="bc-empty">All market-cap tiers are deselected. Enable at least one tier or click Reset filters.</div>';

    const clustersHTML = activeTiers.length ? `<div class="bc-panel-meta" style="margin-bottom:8px">Bubble size: market cap (₹ cr) within each cluster, with a 1% minimum floor for visibility. Green centers → neutral → red perimeter. Unknown caps use equal sizes.</div>
    <div class="ss-cl-wrap">
      ${activeTiers.map(t => {
        const items = model.clustersByTier[t.id] || [];
        return `<div class="ss-cl-col">
          <div class="ss-cl-head">${BC.esc(t.label)} <span class="muted">${BC.esc(t.hint)}</span></div>
          <div class="ss-cl-body">
            ${items.slice(0, 60).map(it => {
              if (it.type === 'sector') return `<div class="ss-cl-sec">${BC.esc(it.sector)}</div>`;
              const packed = G.packCircles(it.stocks, state.matrixMetric, 64, 0.7);
              const extra = it.stocks.length - 64;
              return `<div class="ss-cl-card">
                <button type="button" class="ss-cl-title" data-mxgrp="${BC.esc(it.sector)}||${BC.esc(it.group)}||${t.id}">${BC.esc(it.group)} (${it.stocks.length})</button>
                <div class="ss-cl-stage">
                  ${packed.map(p => {
                    const col = G.matrixColor(p.rawVal, state.matrixMetric, dark);
                    const sz = (p.r * 2).toFixed(2);
                    const showSym = p.r >= 7.5;
                    const showVal = p.r >= 11;
                    return `<button type="button" class="ss-bub ${col.missing ? 'ss-hatch' : ''}" data-mxstock="${BC.esc(p.stock.symbol)}" aria-label="${BC.esc(p.stock.symbol + ' ' + fmtVal(p.rawVal, state.matrixMetric) + ', ' + p.stock.sector + ', ' + p.stock.group)}" style="left:${(p.x - p.r).toFixed(2)}%;top:${(p.y - p.r).toFixed(2)}%;width:${sz}%;height:${sz}%;background:${col.bg};color:${col.fg}">
                      ${showSym ? `<span class="sym">${BC.esc(p.stock.symbol)}</span>` : ''}
                      ${showVal ? `<span class="val">${fmtVal(p.rawVal, state.matrixMetric)}</span>` : ''}
                    </button>`;
                  }).join('')}
                </div>
                ${extra > 0 ? `<button type="button" class="ss-more-btn" data-mxgrp="${BC.esc(it.sector)}||${BC.esc(it.group)}||${t.id}">+${extra} more</button>` : ''}
              </div>`;
            }).join('') || '<div class="bc-panel-meta" style="padding:12px">No matching stocks.</div>'}
          </div>
        </div>`;
      }).join('')}
    </div>` : '<div class="bc-empty">Enable at least one market-cap tier.</div>';

    return `<section class="bc-panel">
      <div class="bc-panel-head">
        <div>
          <h2>IN Stock Matrix</h2>
          <span class="bc-panel-meta">Sector · Industry Group · Market Cap in ₹ cr · Daily data: ${BC.esc(mx.asOfDate || '—')} · Not intraday quotes</span>
        </div>
        <div class="bc-controls">
          <div class="ss-seg">
            <button type="button" class="${state.matrixLayout === 'grid' ? 'active' : ''}" data-mlay="grid">Grid</button>
            <button type="button" class="${state.matrixLayout === 'clusters' ? 'active' : ''}" data-mlay="clusters">Clusters</button>
          </div>
          <select class="bc-select" id="ssMxMetric" style="height:32px">
            <option value="price_change_1d" ${state.matrixMetric === 'price_change_1d' ? 'selected' : ''}>1-Day Change</option>
            <option value="price_change_1w" ${state.matrixMetric === 'price_change_1w' ? 'selected' : ''}>1-Week Change</option>
            <option value="price_change_1m" ${state.matrixMetric === 'price_change_1m' ? 'selected' : ''}>1-Month Change</option>
            <option value="rs_rating" ${state.matrixMetric === 'rs_rating' ? 'selected' : ''}>Stock RS</option>
          </select>
        </div>
      </div>

      <div class="bc-controls" style="margin-bottom:10px">
        <select class="bc-select" id="ssMxSec" style="height:32px;max-width:210px">
          <option value="">All sectors (${allSectors.length})</option>
          ${allSectors.map(s => `<option value="${BC.esc(s)}" ${state.matrixSector === s ? 'selected' : ''}>${BC.esc(s)}</option>`).join('')}
        </select>
        <select class="bc-select" id="ssMxGrp" style="height:32px;max-width:210px">
          <option value="">All groups (${availGroups.length})</option>
          ${availGroups.map(g => `<option value="${BC.esc(g)}" ${state.matrixGroup === g ? 'selected' : ''}>${BC.esc(g)}</option>`).join('')}
        </select>
        <input class="bc-input" id="ssMxSearch" value="${BC.esc(state.matrixSearch)}" placeholder="Search symbol or company…" style="height:32px;width:200px">
        <button type="button" class="bc-btn sm" id="ssMxReset">Reset filters</button>
      </div>

      <div class="bc-controls" style="margin-bottom:10px">
        <span class="bc-panel-meta">Market cap tiers:</span>
        ${G.CAP_TIERS.map(t => {
          const cnt = mx.stocks.filter(s => s.capTier === t.id).length;
          return `<button type="button" class="ss-tier-pill ${state.matrixTiers.has(t.id) ? 'active' : ''}" data-mxtier="${t.id}">${BC.esc(t.label)} (${cnt})</button>`;
        }).join('')}
      </div>

      <div class="ss-mx-status">
        <span><strong>${model.matched.length}</strong> shown / ${mx.stockCount} stocks · Taxonomy coverage <strong>${mx.coveragePct}%</strong></span>
        <div class="bc-controls">
          <button type="button" class="bc-btn sm" id="ssMxCovBtn">Data coverage</button>
          <button type="button" class="bc-btn sm" id="ssMxMatchBtn">View matching stocks</button>
        </div>
      </div>

      ${state.matrixCoverageOpen ? `<div class="bc-note info" style="margin:8px 0">
        Universe: ${mx.stockCount} · Unclassified sector: ${mx.missing.sector} · Unclassified group: ${mx.missing.group} · Unknown cap: ${mx.missing.cap} · Missing 1D: ${mx.missing.d1} · Missing 1W: ${mx.missing.w1} · Missing 1M: ${mx.missing.m1} · Missing RS: ${mx.missing.rs}. Note: Cap tiers are mapped to INR crore bands using baseline market-cap data.
      </div>` : ''}

      <div class="ss-leg-row">${renderMatrixLegend()}</div>
      ${state.matrixLayout === 'clusters' ? clustersHTML : gridHTML}
    </section>`;
  }

  /* ---------- 4. MARKET LAB SECTOR MAP (HORIZON + RADIAL MIND-MAP) ---------- */
  function renderSectorMapView(data, snap) {
    const dark = isDark();
    const groupsDef = ML?.sxGroups || ['Tech & media', 'Financials', 'Healthcare', 'Consumption', 'Commodities & energy', 'Industrials & PSU'];
    const mapRange = state.mapRange;
    const medOf = k => {
      const vals = data.matrix.stocks.map(s => s[k]).filter(BC.finite).sort((a, b) => a - b);
      if (!vals.length) return 0;
      const mid = vals.length >> 1;
      return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    };
    const baseMove = medOf(mapRange);

    // Map T1 sectors into Market Lab's 6 macro groups
    const bucketGroup = secName => {
      const n = String(secName || '').toLowerCase();
      if (/it |tech|software|media|telecom|data/.test(n)) return 'Tech & media';
      if (/bank|fin|nbfc|insur|cap/.test(n)) return 'Financials';
      if (/health|pharma|hosp/.test(n)) return 'Healthcare';
      if (/auto|fmcg|food|consumer|retail|hotel|travel|real|lifestyle|durables/.test(n)) return 'Consumption';
      if (/energy|oil|gas|metal|chem|cement|power|const|agri/.test(n)) return 'Commodities & energy';
      return 'Industrials & PSU';
    };

    const items = data.sectors.filter(s => BC.finite(s[mapRange])).map(s => ({
      ...s,
      macroGroup: bucketGroup(s.name),
      move: BC.finite(s[mapRange]) ? s[mapRange] : 0,
      vsBase: (BC.finite(s[mapRange]) ? s[mapRange] : 0) - baseMove,
    }));

    // Stock drill-down inside Sector Map
    if (state.mapStock) {
      const st = data.matrix.stocks.find(x => x.symbol === state.mapStock);
      if (st) {
        const secObj = data.sectors.find(x => x.name === st.sector);
        const rows = [['Today (1D)', st.r1, secObj?.r1], ['1 Week', st.r5, secObj?.r5], ['1 Month', st.r21, secObj?.r21], ['3 Months', st.r63, secObj?.r63]];
        const peers = data.matrix.stocks.filter(x => x.group === st.group && x.symbol !== st.symbol).slice(0, 10);
        return `<section class="bc-panel">
          <div class="bc-panel-head">
            <div><button type="button" class="bc-btn sm" id="ssMapBack">← ${BC.esc(st.sector || 'Sector Map')}</button> <strong style="font-size:16px;margin-left:8px">${BC.esc(st.symbol)}</strong> <span class="muted">${BC.esc(st.name)}</span></div>
            <div class="bc-controls">
              <button type="button" class="bc-btn sm primary" data-openchart="${BC.esc(st.symbol)}">Open Chart ↗</button>
              <button type="button" class="bc-btn sm" data-openhub="${BC.esc(st.symbol)}">Research Note</button>
            </div>
          </div>
          <div class="bc-grid-2">
            <div class="bc-panel" style="background:var(--bc-bg)">
              <h3>Against its sector (${BC.esc(st.sector)})</h3>
              <table class="bc-table">
                <thead><tr><th>Window</th><th class="num">Stock</th><th class="num">Sector med</th><th class="num">Gap</th></tr></thead>
                <tbody>${rows.map(([lbl, a, b]) => {
                  const gap = BC.finite(a) && BC.finite(b) ? a - b : NaN;
                  return `<tr><td>${lbl}</td><td class="num ${BC.clsSign(a)}">${BC.fmtSigned(a, 1, '%')}</td><td class="num ${BC.clsSign(b)}">${BC.fmtSigned(b, 1, '%')}</td><td class="num ${BC.clsSign(gap)}"><strong>${BC.fmtSigned(gap, 1, ' pp')}</strong></td></tr>`;
                }).join('')}</tbody>
              </table>
              <div class="bc-panel-meta" style="margin-top:8px">52W High dist: ${BC.fmtSigned(st.near, 1, '%')} · Stage S${st.stage ?? '—'} · RS ${BC.fmt(st.rs, 0)} · RVOL ${BC.fmt(st.rvol, 2)}×</div>
            </div>
            <div class="bc-panel" style="background:var(--bc-bg)">
              <h3>Group Peers (${BC.esc(st.group)})</h3>
              <div class="smr-chip-row">${peers.map(p => `<button type="button" class="smr-chip" data-mapstock="${BC.esc(p.symbol)}">${BC.esc(p.symbol)} <span class="${BC.clsSign(p.r1)}">${BC.fmtSigned(p.r1, 1, '%')}</span></button>`).join('') || '<span class="muted">No peers in loaded tape.</span>'}</div>
            </div>
          </div>
        </section>`;
      }
    }

    // Radial Mind-Map drill-down for one sector
    if (state.mapSector) {
      const sec = items.find(x => x.name === state.mapSector);
      if (sec) {
        const W = 720, H = 440, cx = W / 2, cy = H / 2;
        const ms = sec.members.slice(0, 20);
        const nodesSVG = ms.map((m, i) => {
          const ring = i < 8 ? 118 : 178;
          const cnt = i < 8 ? Math.min(8, ms.length) : Math.max(1, ms.length - 8);
          const idx = i < 8 ? i : i - 8;
          const ang = (idx / cnt) * Math.PI * 2 - Math.PI / 2;
          const x = cx + Math.cos(ang) * ring;
          const y = cy + Math.sin(ang) * ring;
          const mvVal = BC.finite(m[mapRange]) ? m[mapRange] : 0;
          const r = 13 + Math.min(13, Math.abs(mvVal) * 1.4);
          const col = mvVal >= 0 ? (dark ? '#38d388' : '#0c7d56') : (dark ? '#ef6461' : '#c92a37');
          const abv50 = BC.finite(m.s50) && m.close > m.s50;
          return `<g data-mapstock="${BC.esc(m.symbol)}" style="cursor:pointer">
            <line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--bc-line-strong)" stroke-width="1"/>
            <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.2" stroke="${col}" stroke-width="1.8" ${abv50 ? '' : 'stroke-dasharray="3,2"'}>
              <title>${BC.esc(m.symbol)} · ${BC.fmtSigned(mvVal, 1, '%')} · ${abv50 ? 'Above 50-DMA' : 'Below 50-DMA'}</title>
            </circle>
            <text x="${x.toFixed(1)}" y="${(y - 1).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--bc-ink)">${BC.esc(m.symbol.slice(0, 7))}</text>
            <text x="${x.toFixed(1)}" y="${(y + 9).toFixed(1)}" text-anchor="middle" font-size="8.5" fill="${col}">${BC.fmtSigned(mvVal, 1, '%')}</text>
          </g>`;
        }).join('');
        const movers = [...sec.members].sort((a, b) => (BC.finite(b[mapRange]) ? b[mapRange] : -Infinity) - (BC.finite(a[mapRange]) ? a[mapRange] : -Infinity));
        return `<section class="bc-panel">
          <div class="bc-panel-head">
            <div><button type="button" class="bc-btn sm" id="ssMapBack">← All Sectors</button> <strong style="font-size:16px;margin-left:8px">${BC.esc(sec.name)}</strong> <span class="bc-pill">Rank #${sec.rank}</span></div>
            <div class="ss-seg">${[['r1', 'Today'], ['r5', '1 Week'], ['r21', '1 Month'], ['r63', '3 Months']].map(([k, l]) => `<button type="button" class="${mapRange === k ? 'active' : ''}" data-mrange="${k}">${l}</button>`).join('')}</div>
          </div>
          <div class="bc-grid-2">
            <div class="bc-svg-box"><svg viewBox="0 0 ${W} ${H}">
              ${nodesSVG}
              <circle cx="${cx}" cy="${cy}" r="42" fill="var(--bc-surface-2)" stroke="var(--bc-accent)" stroke-width="2"/>
              <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--bc-ink)">${BC.esc(sec.name.slice(0, 14))}</text>
              <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="12" font-weight="700" fill="${sec.move >= 0 ? 'var(--bc-pos)' : 'var(--bc-neg)'}">${BC.fmtSigned(sec.move, 1, '%')}</text>
            </svg><div class="bc-panel-meta" style="margin-top:6px">Solid ring = above 50-DMA · Dashed ring = below 50-DMA · Click stock bubble for gap card</div></div>
            <div style="display:flex;flex-direction:column;gap:10px">
              <div class="bc-kpis" style="grid-template-columns:repeat(2,1fr)">
                <div class="bc-kpi"><small>vs Baseline</small><strong class="${BC.clsSign(sec.vsBase)}">${BC.fmtSigned(sec.vsBase, 1, ' pp')}</strong><span>${sec.numStocks} stocks</span></div>
                <div class="bc-kpi"><small>Above 50-DMA</small><strong>${BC.fmt(sec.above50, 0)}%</strong><span>Adv ${sec.adv} / Dec ${sec.dec}</span></div>
              </div>
              <div class="bc-panel" style="background:var(--bc-bg)">
                <div class="td-subhead">Strongest / Weakest</div>
                ${movers.slice(0, 5).map(m => `<button type="button" class="smr-wf-row" data-mapstock="${BC.esc(m.symbol)}"><span class="smr-wf-sym">${BC.esc(m.symbol)}</span><span class="muted">RS ${BC.fmt(m.rs, 0)}</span><span class="num ${BC.clsSign(m[mapRange])}">${BC.fmtSigned(m[mapRange], 1, '%')}</span></button>`).join('')}
                <hr style="border:0;border-top:1px solid var(--bc-line);margin:6px 0">
                ${movers.slice(-3).reverse().map(m => `<button type="button" class="smr-wf-row" data-mapstock="${BC.esc(m.symbol)}"><span class="smr-wf-sym">${BC.esc(m.symbol)}</span><span class="muted">RS ${BC.fmt(m.rs, 0)}</span><span class="num ${BC.clsSign(m[mapRange])}">${BC.fmtSigned(m[mapRange], 1, '%')}</span></button>`).join('')}
              </div>
            </div>
          </div>
        </section>`;
      }
    }

    // Main 6-Group Horizon Bubble Map (with iterative collision relaxation)
    const W = 900, H = 450, pad = { l: 52, r: 24, t: 36, b: 48 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const moves = items.map(x => x.move);
    const maxAbs = Math.max(2, ...moves.map(v => Math.abs(v - baseMove))) * 1.28;
    const yMin = baseMove - maxAbs, yMax = baseMove + maxAbs;
    const yOf = v => pad.t + ih - ((v - yMin) / (yMax - yMin)) * ih;
    const baseY = yOf(baseMove);
    const runY = yOf(baseMove + 1);
    const colW = iw / groupsDef.length;
    const maxN = Math.max(1, ...items.map(x => x.numStocks));
    const halo = dark ? '#131822' : '#ffffff';

    const nodes = items.map((s, idx) => {
      const gi = Math.max(0, groupsDef.indexOf(s.macroGroup));
      const sameIdx = items.slice(0, idx).filter(x => x.macroGroup === s.macroGroup).length;
      const colL = pad.l + gi * colW + 4;
      const colR = pad.l + (gi + 1) * colW - 4;
      const r = Math.max(12, Math.min(26, 11 + 15 * Math.sqrt(s.numStocks / maxN)));
      const x0 = pad.l + gi * colW + colW * 0.5 + (((sameIdx % 3) - 1) * Math.min(26, colW * 0.24));
      const y0 = Math.max(pad.t + r + 2, Math.min(pad.t + ih - r - 2, yOf(s.move)));
      return { s, r, x: Math.max(colL + r, Math.min(colR - r, x0)), y: y0, ty: y0, colL, colR, gi };
    });
    // Relax overlapping bubbles softly inside their macro-group column while respecting vertical move rank
    for (let iter = 0; iter < 36; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const minD = a.r + b.r + 3;
          let dx = b.x - a.x, dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          if (dist < minD) {
            const push = (minD - dist) * 0.52;
            const nx = dx / dist, ny = dy / dist;
            if (Math.abs(nx) < 0.15 && Math.abs(ny) < 0.15) { dx = (i % 2 ? 1 : -1); }
            a.x -= nx * push * (a.gi === b.gi ? 1.1 : 0.4);
            b.x += nx * push * (a.gi === b.gi ? 1.1 : 0.4);
            a.y -= ny * push * 0.55;
            b.y += ny * push * 0.55;
          }
        }
        // Gentle pull back to true y-value (move vs baseline) and clamp strictly inside bounds
        a.y += (a.ty - a.y) * 0.12;
        a.x = Math.max(a.colL + a.r, Math.min(a.colR - a.r, a.x));
        a.y = Math.max(pad.t + a.r + 2, Math.min(pad.t + ih - a.r - 2, a.y));
      }
    }

    const bubblesSVG = nodes.map(n => {
      const { s, x, y, r } = n;
      const beat = s.vsBase >= 0;
      const col = beat ? (dark ? '#38d388' : '#0c7d56') : (dark ? '#ef6461' : '#c92a37');
      const maxChars = Math.max(4, Math.floor((r * 1.75) / 5.4));
      const lbl = s.name.length > maxChars ? s.name.slice(0, maxChars - 1) + '…' : s.name;
      return `<g data-mapsec="${BC.esc(s.name)}" style="cursor:pointer">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.22" stroke="${col}" stroke-width="1.6">
          <title>${BC.esc(s.name)} · ${BC.fmtSigned(s.move, 1, '%')} (${BC.fmtSigned(s.vsBase, 1, ' pp')} vs baseline) · ${s.numStocks} stocks</title>
        </circle>
        <text x="${x.toFixed(1)}" y="${(y - 1).toFixed(1)}" text-anchor="middle" font-size="${r >= 20 ? 9 : 8}" font-weight="700" fill="var(--bc-ink)" style="paint-order:stroke;stroke:${halo};stroke-width:2.5px;stroke-linejoin:round">${BC.esc(lbl)}</text>
        <text x="${x.toFixed(1)}" y="${(y + 9).toFixed(1)}" text-anchor="middle" font-size="${r >= 18 ? 8.5 : 7.5}" font-weight="600" fill="${col}" style="paint-order:stroke;stroke:${halo};stroke-width:2.2px;stroke-linejoin:round">${BC.fmtSigned(s.move, 1, '%')}</text>
      </g>`;
    }).join('');

    const sortedItems = [...items].sort((a, b) => b.move - a.move);
    const beatingThemes = data.groups.filter(g => BC.finite(g[mapRange]) && g[mapRange] > baseMove).sort((a, b) => b[mapRange] - a[mapRange]).slice(0, 8);

    return `<div class="ss-map-layout">
      <section class="bc-panel" style="min-width:0">
        <div class="bc-panel-head">
          <div>
            <h2>Sector Map — Horizon Bubbles</h2>
            <span class="bc-panel-meta">Relative to active universe median (${BC.fmtSigned(baseMove, 2, '%')} — no live Nifty 50 quote bundled) · Click bubble for radial mind-map</span>
          </div>
          <div class="ss-seg">${[['r1', 'Today'], ['r5', '1 Week'], ['r21', '1 Month'], ['r63', '3 Months']].map(([k, l]) => `<button type="button" class="${mapRange === k ? 'active' : ''}" data-mrange="${k}">${l}</button>`).join('')}</div>
        </div>
        <div class="bc-svg-box"><svg viewBox="0 0 ${W} ${H}">
          <rect x="${pad.l}" y="${pad.t}" width="${iw}" height="${Math.max(0, runY - pad.t)}" fill="var(--bc-pos)" fill-opacity="0.06"/>
          <line x1="${pad.l}" y1="${runY.toFixed(1)}" x2="${pad.l + iw}" y2="${runY.toFixed(1)}" stroke="var(--bc-pos)" stroke-dasharray="5,4"/>
          <line x1="${pad.l}" y1="${baseY.toFixed(1)}" x2="${pad.l + iw}" y2="${baseY.toFixed(1)}" stroke="#3b82f6" stroke-width="1.6"/>
          ${groupsDef.map((g, i) => `<line x1="${(pad.l + i * colW).toFixed(1)}" y1="${pad.t}" x2="${(pad.l + i * colW).toFixed(1)}" y2="${pad.t + ih}" stroke="var(--bc-line)" stroke-dasharray="2,4"/><text x="${(pad.l + (i + 0.5) * colW).toFixed(1)}" y="${H - 16}" text-anchor="middle" font-size="10" font-weight="600" fill="var(--bc-muted)">${BC.esc(g)}</text>`).join('')}
          ${bubblesSVG}
          <rect x="${pad.l + iw - 210}" y="${Math.max(pad.t + 2, runY - 17).toFixed(1)}" width="208" height="14" rx="3" fill="${halo}" fill-opacity="0.88"/>
          <text x="${pad.l + iw - 6}" y="${Math.max(pad.t + 12, runY - 7).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="var(--bc-pos)">RUNNING ZONE (≥ +1 pp vs baseline)</text>
          <rect x="${pad.l + 4}" y="14" width="232" height="16" rx="4" fill="${halo}" fill-opacity="0.92" stroke="#3b82f6" stroke-opacity="0.5"/>
          <text x="${pad.l + 10}" y="25" font-size="9" font-weight="700" fill="#3b82f6">▲ BEATING / ▼ TRAILING BASELINE (${BC.fmtSigned(baseMove, 1, '%')})</text>
        </svg></div>
      </section>
      <aside class="bc-panel">
        <div class="bc-panel-head"><h2>Themes Beating Baseline</h2><span class="bc-panel-meta">${beatingThemes.length} shown</span></div>
        <div class="smr-wf">${beatingThemes.map(g => `<button type="button" class="smr-wf-row" data-gmodal="${BC.esc(g.name)}"><span class="smr-wf-sym">${BC.esc(g.name)}</span><span class="muted">${g.numStocks}</span><span class="num bc-pos">${BC.fmtSigned(g[mapRange], 1, '%')}</span></button>`).join('') || '<div class="bc-panel-meta">No groups beating baseline.</div>'}</div>
        <hr style="border:0;border-top:1px solid var(--bc-line);margin:12px 0">
        <div class="td-subhead">All Sectors Ranked</div>
        <div class="smr-wf">${sortedItems.map(s => `<button type="button" class="smr-wf-row" data-mapsec="${BC.esc(s.name)}"><span class="smr-wf-sym">${BC.esc(s.name)}</span><span class="muted">#${s.rank}</span><span class="num ${BC.clsSign(s.move)}">${BC.fmtSigned(s.move, 1, '%')}</span></button>`).join('')}</div>
      </aside>
    </div>`;
  }


  function renderStockBeeBreadth(data) {
    const payload = _breadthSrv.data || window.T1BreadthServer;
    if (!payload || !Array.isArray(payload.history) || !payload.history.length) {
      return renderBreadthView(data);
    }
    const history = payload.history.slice().reverse();
    const cur = history[0];
    const fmt = (v, suffix='') => BC.finite(v) ? (Number(v).toFixed(1) + suffix) : '—';
    const ratioTone = v => !BC.finite(v) ? 'muted' : v >= 1.5 ? 'bc-pos' : v < 0.7 ? 'bc-neg' : '';
    const cards = [
      ['Breadth Regime', cur.breadthRegime===null?'—':cur.breadthRegime + '/100', cur.breadthRegimeStance],
      ['Advance / Decline', cur.advancing + ' / ' + cur.declining, 'Unchanged ' + cur.unchanged],
      ['±4% Movers', '+' + cur.up4 + ' / −' + cur.down4, 'Liquid eligible ' + cur.liquidCount],
      ['5D Up / Down', fmt(cur.ratio5, '×'), 'Trailing five sessions'],
      ['10D Up / Down', fmt(cur.ratio10, '×'), 'Trailing ten sessions'],
      ['T2108', fmt(cur.t2108, '%'), cur.aboveSma40 + ' above SMA 40'],
      ['52W High / Low', cur.newHigh52 + ' / ' + cur.newLow52, 'Eligible ' + cur.highLowEligible],
      ['10× ATR Extension', String(cur.atrExtension10x), 'Eligible ' + cur.atrEligible],
      ['25% Month Movers', '+' + cur.up25Month + ' / −' + cur.down25Month, '20-session return · eligible ' + cur.monthlyEligibleCount],
      ['50% Month Movers', '+' + cur.up50Month + ' / −' + cur.down50Month, '20-session return · eligible ' + cur.monthlyEligibleCount],
      ['13% in 34 Sessions', '+' + cur.up13_34 + ' / −' + cur.down13_34, 'From 34-session low / high'],
      ['25% Quarter Movers', '+' + cur.up25Quarter + ' / −' + cur.down25Quarter, '65-session return'],
    ];
    const rows = history.slice(0, 30);
    return `
      <section class="bc-panel">
        <div class="bc-panel-head"><div><h2>India Market Breadth</h2>
          <span class="bc-panel-meta">StockBee-style internal strength · ${BC.esc(cur.date)} · ${cur.universeCount} listed symbols / ${cur.liquidCount} liquid eligible</span>
        </div><span class="bc-pill">${BC.esc(payload.revision)}</span></div>
        <div class="bc-grid-even" style="grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:9px">
          ${cards.map(([label,value,note])=>`<div class="bc-panel" style="padding:12px;min-width:0">
            <div class="bc-panel-meta">${label}</div><div style="font-size:21px;font-weight:750;margin:5px 0" class="${label==='5D Up / Down'||label==='10D Up / Down'?ratioTone(label==='5D Up / Down'?cur.ratio5:cur.ratio10):''}">${value}</div>
            <div class="bc-panel-meta">${note}</div></div>`).join('')}
        </div>
      </section>
      <section class="bc-panel">
        <div class="bc-panel-head"><div><h2>Breadth Recent History</h2>
          <span class="bc-panel-meta">Latest 30 sessions · ratios include the current session</span></div>
          <button type="button" class="bc-btn sm" id="t1BreadthCsv">Export CSV</button></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th class="num">Adv</th><th class="num">Dec</th><th class="num">Up 4%</th><th class="num">Down 4%</th><th class="num">5D</th><th class="num">10D</th><th class="num">T2108</th><th class="num">NH</th><th class="num">NL</th><th class="num">10× ATR</th></tr></thead>
          <tbody>${rows.map(r=>`<tr><td>${BC.esc(r.date)}</td><td class="num bc-pos">${r.advancing}</td><td class="num bc-neg">${r.declining}</td><td class="num bc-pos">${r.up4}</td><td class="num bc-neg">${r.down4}</td><td class="num">${fmt(r.ratio5,'×')}</td><td class="num">${fmt(r.ratio10,'×')}</td><td class="num">${fmt(r.t2108,'%')}</td><td class="num bc-pos">${r.newHigh52}</td><td class="num bc-neg">${r.newLow52}</td><td class="num">${r.atrExtension10x}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="bc-panel">
        <div class="bc-panel-head"><div><h2>Breadth Regime Components</h2><span class="bc-panel-meta">T1 breadth-only composite · not the full Market Health &amp; Exposure model</span></div></div>
        <div class="bc-grid-even">${(cur.breadthRegimeComponents||[]).map(x=>`<div class="bc-panel" style="padding:12px"><strong>${BC.esc(x.label)}</strong><div style="font-size:18px;font-weight:700;margin:5px 0">${fmt(x.value,'%')}</div><div class="bc-panel-meta">Weight ${(x.weight*100).toFixed(0)}% · contribution ${fmt(x.contribution,'')}</div></div>`).join('')}</div>
      </section>
      <section class="bc-panel">
        <div class="bc-panel-head"><div><h2>Methodology &amp; Data Quality</h2><span class="bc-panel-meta">Local INR eligibility policy; raw prices for liquidity, adjusted prices for returns</span></div></div>
        <div class="bc-grid-even">
          <div class="bc-panel" style="padding:12px"><strong>StockBee eligibility</strong><p class="bc-panel-meta">20-session average daily traded value ≥ ₹1 lakh; daily volume ≥ 15,000 shares; raw close ≥ ₹15.</p></div>
          <div class="bc-panel" style="padding:12px"><strong>Historical-universe caveat</strong><p class="bc-panel-meta">${BC.esc(payload.universe?.warning || 'Historical membership is not point-in-time verified.')}</p></div>
          <div class="bc-panel" style="padding:12px"><strong>Source</strong><p class="bc-panel-meta">${BC.esc(payload.source?.provider || 'T1 NSE-backed EOD')} · ${BC.esc(payload.source?.adjustment || 'Adjustment status unavailable')}</p></div>
        </div>
      </section>`;
  }

  /* ---------- 5. BREADTH ±4% GROUP ATTRIBUTION ---------- */
  function renderBreadthView(data) {
    const sessions = data.breadthAttr || [];
    if (!sessions.length) return '<div class="bc-empty">Not enough daily bars to compute ±4% breadth attribution.</div>';
    const curIdx = Math.min(state.breadthSessionIdx, sessions.length - 1);
    const cur = sessions[curIdx];
    const top10 = cur.rows.filter(r => r.group !== 'No Group').slice(0, 10);
    const maxTot = Math.max(1, ...top10.map(r => r.total));
    const maxAbsNet = Math.max(1, ...cur.rows.map(r => Math.abs(r.net)));
    const dark = isDark();

    const rowsSorted = [...cur.rows].sort((a, b) => {
      if (a.group === 'No Group') return 1;
      if (b.group === 'No Group') return -1;
      return state.breadthDir * ((a[state.breadthSort] ?? 0) - (b[state.breadthSort] ?? 0));
    });

    const barH = Math.max(180, top10.length * 26 + 32);
    const barSVG = `<svg viewBox="0 0 640 ${barH}" role="img" aria-label="Top 10 groups by ±4% daily movers">
      ${top10.map((r, i) => {
        const y = 14 + i * 26;
        const uw = (r.upCount / maxTot) * 410;
        const dw = (r.downCount / maxTot) * 410;
        return `<text x="176" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--bc-ink)">${BC.esc(r.group.length > 24 ? r.group.slice(0, 23) + '…' : r.group)}</text>
          <rect x="184" y="${y + 2}" width="${uw.toFixed(1)}" height="16" fill="${dark ? '#38d388' : '#0c7d56'}" rx="2"/>
          <rect x="${(184 + uw).toFixed(1)}" y="${y + 2}" width="${dw.toFixed(1)}" height="16" fill="${dark ? '#ef6461' : '#c92a37'}" rx="2"/>
          <text x="${(190 + uw + dw).toFixed(1)}" y="${y + 13}" font-size="10.5" fill="var(--bc-muted)">+${r.upCount} / −${r.downCount}</text>`;
      }).join('')}
    </svg>`;

    const netSpark = gName => {
      const vals = sessions.slice().reverse().map(sess => sess.rows.find(x => x.group === gName)?.net || 0);
      if (vals.length < 2) return '';
      const mx = Math.max(1, ...vals.map(Math.abs));
      const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 76 + 2).toFixed(1)},${(12 - (v / mx) * 10).toFixed(1)}`).join(' ');
      const col = vals[vals.length - 1] >= 0 ? 'var(--bc-pos)' : 'var(--bc-neg)';
      return `<svg viewBox="0 0 80 24" width="80" height="24"><line x1="0" y1="12" x2="80" y2="12" stroke="var(--bc-line-strong)"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.6"/></svg>`;
    };

    return `<section class="bc-panel">
      <div class="bc-panel-head">
        <div>
          <h2>Breadth ±4% Group Attribution</h2>
          <span class="bc-panel-meta">Daily stocks advancing or declining ≥ 4% grouped by industry group</span>
        </div>
        <div class="bc-controls">
          <select class="bc-select" id="ssBrDate" style="height:32px">${sessions.map((s, i) => `<option value="${i}" ${i === curIdx ? 'selected' : ''}>${s.date}</option>`).join('')}</select>
          <span class="bc-pill pos">Up 4%+: ${cur.totalUp}</span>
          <span class="bc-pill neg">Down 4%+: ${cur.totalDown}</span>
          <span class="bc-pill">Groups: ${cur.groupCount}</span>
        </div>
      </div>
      ${top10.length ? `<div class="bc-svg-box" style="margin-bottom:14px">${barSVG}</div>` : '<div class="bc-empty">No stocks moved ≥4% in this session.</div>'}
      <div class="bc-table-wrap">
        <table class="bc-table">
          <thead><tr>
            <th></th><th>Industry Group</th><th>Split</th>
            <th class="num" data-bsort="upCount">Up 4%+</th>
            <th class="num" data-bsort="downCount">Down 4%+</th>
            <th class="num" data-bsort="net">Net</th>
            <th class="num" data-bsort="total">Total</th>
            <th>10-Day Net</th>
          </tr></thead>
          <tbody>
            ${rowsSorted.map(r => {
              const exp = state.breadthExpanded.has(r.group);
              const uPct = r.total ? (r.upCount / r.total) * 100 : 0;
              const alpha = Math.min(1, Math.abs(r.net) / maxAbsNet) * 0.30;
              const netBg = r.net > 0 ? `rgba(46,189,133,${alpha.toFixed(2)})` : r.net < 0 ? `rgba(246,70,93,${alpha.toFixed(2)})` : 'transparent';
              return `<tr class="ss-click-row" data-bexp="${BC.esc(r.group)}">
                <td>${exp ? '▾' : '▸'}</td>
                <td><strong>${BC.esc(r.group)}</strong></td>
                <td><span class="ss-split-bar"><i class="up" style="width:${uPct.toFixed(0)}%"></i><i class="dn" style="width:${(100 - uPct).toFixed(0)}%"></i></span></td>
                <td class="num bc-pos">${r.upCount}</td>
                <td class="num bc-neg">${r.downCount}</td>
                <td class="num" style="background:${netBg};font-weight:700">${r.net > 0 ? '+' : ''}${r.net}</td>
                <td class="num">${r.total}</td>
                <td>${netSpark(r.group)}</td>
              </tr>${exp ? `<tr><td colspan="8" style="background:var(--bc-bg);padding:10px 14px">
                <div class="bc-grid-even">
                  <div><strong class="bc-pos">Up 4%+ (${r.up.length})</strong><div class="smr-chip-row" style="margin-top:6px">${r.up.map(x => `<button type="button" class="smr-chip" data-openchart="${BC.esc(x.symbol)}">${BC.esc(x.symbol)} <span class="bc-pos">+${x.pct.toFixed(2)}%</span></button>`).join('') || '<span class="muted">None</span>'}</div></div>
                  <div><strong class="bc-neg">Down 4%+ (${r.down.length})</strong><div class="smr-chip-row" style="margin-top:6px">${r.down.map(x => `<button type="button" class="smr-chip" data-openchart="${BC.esc(x.symbol)}">${BC.esc(x.symbol)} <span class="bc-neg">${x.pct.toFixed(2)}%</span></button>`).join('') || '<span class="muted">None</span>'}</div></div>
                </div>
              </td></tr>` : ''}`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
  }

  /* ---------- 6. GROUP DETAIL MODAL (OVERVIEW + 2-COL CHARTS GRID) ---------- */
  function rankHistorySVG(history, totalGroups) {
    if (!history || history.length < 2) return '<div class="bc-panel-meta">Insufficient history for rank curve.</div>';
    const pts = [...history].reverse(); // oldest -> newest
    const W = 720, H = 210, pl = 42, pr = 18, pt = 14, pb = 30;
    const iw = W - pl - pr, ih = H - pt - pb;
    const maxR = Math.max(20, totalGroups, 197);
    const yLog = r => pt + (Math.log(Math.max(1, r)) / Math.log(maxR)) * ih;
    const xOf = i => pl + (i / (pts.length - 1)) * iw;
    const line = pts.map((p, i) => `${xOf(i).toFixed(1)},${yLog(p.rank).toFixed(1)}`).join(' ');
    const ticks = [1, 5, 10, 20, 50, 100, 197].filter(t => t <= maxR);
    const step = Math.max(1, Math.floor(pts.length / 6));
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">
      ${ticks.map(t => `<line x1="${pl}" y1="${yLog(t).toFixed(1)}" x2="${W - pr}" y2="${yLog(t).toFixed(1)}" stroke="${t === 20 ? 'var(--bc-pos)' : 'var(--bc-line)'}" stroke-dasharray="${t === 20 ? '4,3' : '2,3'}" stroke-opacity="0.65"/><text x="${pl - 6}" y="${(yLog(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${t}</text>`).join('')}
      <polyline points="${line}" fill="none" stroke="var(--ss-primary,#7b93ff)" stroke-width="2" stroke-linejoin="round"/>
      ${pts.map((p, i) => {
        const isLast = i === pts.length - 1;
        const nearLast = !isLast && (pts.length - 1 - i) < Math.max(2, step * 0.65);
        return (isLast || (i % step === 0 && !nearLast)) ? `<text x="${xOf(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--bc-muted)">${BC.esc(p.date.slice(2, 7))}</text>` : '';
      }).join('')}
      <circle cx="${xOf(pts.length - 1).toFixed(1)}" cy="${yLog(pts.at(-1).rank).toFixed(1)}" r="4" fill="var(--ss-primary,#7b93ff)"/>
    </svg>`;
  }

  function candleCardSVG(bars, width = 440, height = 190) {
    const slice = (bars || []).slice(-126); // ~6mo
    if (slice.length < 5) return '<div class="bc-empty">Not enough bars</div>';
    const pl = 8, pr = 46, pt = 10, pb = 18;
    const iw = width - pl - pr, ih = height - pt - pb, ph = ih * 0.78, vh = ih * 0.18;
    const lo = Math.min(...slice.map(b => b[3]));
    const hi = Math.max(...slice.map(b => b[2]));
    const span = hi - lo || 1;
    const maxV = Math.max(1, ...slice.map(b => b[5] || 0));
    const yP = v => pt + ph - ((v - lo) / span) * ph;
    const xOf = i => pl + (i + 0.5) * (iw / slice.length);
    const bw = Math.max(1.4, (iw / slice.length) * 0.62);

    const smaLine = (n, col) => {
      const pts = [];
      for (let i = 0; i < slice.length; i++) {
        if (i + 1 < n) continue;
        let s = 0;
        for (let j = i - n + 1; j <= i; j++) s += slice[j][4];
        pts.push(`${xOf(i).toFixed(1)},${yP(s / n).toFixed(1)}`);
      }
      return pts.length > 1 ? `<polyline points="${pts.join(' ')}" fill="none" stroke="${col}" stroke-width="1.2" opacity="0.9"/>` : '';
    };

    const candles = slice.map((b, i) => {
      const x = xOf(i), up = b[4] >= b[1], c = up ? 'var(--bc-pos)' : 'var(--bc-neg)';
      const top = Math.min(yP(b[1]), yP(b[4])), h = Math.max(1, Math.abs(yP(b[4]) - yP(b[1])));
      const vH = ((b[5] || 0) / maxV) * vh;
      return `<line x1="${x.toFixed(1)}" y1="${yP(b[2]).toFixed(1)}" x2="${x.toFixed(1)}" y2="${yP(b[3]).toFixed(1)}" stroke="${c}" stroke-width="1"/>
        <rect x="${(x - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${c}"/>
        <rect x="${(x - bw / 2).toFixed(1)}" y="${(pt + ph + 4 + vh - vH).toFixed(1)}" width="${bw.toFixed(1)}" height="${vH.toFixed(1)}" fill="${c}" opacity="0.35"/>`;
    }).join('');
    const last = slice[slice.length - 1][4];
    return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block">
      ${candles}${smaLine(20, '#38bdf8')}${smaLine(50, '#fbbf24')}${smaLine(100, '#a78bfa')}
      <text x="${width - 4}" y="${(yP(last) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-ink)">${BC.fmt(last, 1)}</text>
      <text x="${width - 4}" y="${pt + 10}" text-anchor="end" font-size="8.5" fill="var(--bc-muted)">${BC.fmt(hi, 0)}</text>
      <text x="${width - 4}" y="${pt + ph}" text-anchor="end" font-size="8.5" fill="var(--bc-muted)">${BC.fmt(lo, 0)}</text>
    </svg>`;
  }

  function renderModal(data, host) {
    if (!state.modalGroup) return '';
    const g = data.groups.find(x => x.name === state.modalGroup);
    if (!g) return '';
    const total = data.groups.length;
    const mc = BC.getMcSnapshot();
    const chartsAllowed = g.rank <= 50 || total <= 60;

    const overview = `
      <div class="bc-kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:12px">
        <div class="bc-kpi"><small>Current Rank</small><strong>#${g.rank}</strong><span>of ${total} groups</span></div>
        <div class="bc-kpi"><small>Avg RS Rating</small><strong>${BC.fmt(g.avgRs, 1)}</strong><span>Med ${BC.fmt(g.medRs, 1)} · Wtd ${BC.fmt(g.wtdRs, 1)}</span></div>
        <div class="bc-kpi"><small>Stocks</small><strong>${g.numStocks}</strong><span>${BC.fmt(g.pctAbove80, 0)}% RS ≥ 80</span></div>
        <div class="bc-kpi"><small>Top Stock</small><strong>${BC.esc(g.topSymbol || '—')}</strong><span>RS ${BC.fmt(g.topRs, 1)}</span></div>
      </div>
      <section class="bc-panel" style="margin-bottom:12px;background:var(--bc-bg)">
        <div class="td-subhead">Rank History (Log Scale · Rank 1 at Top)</div>
        ${rankHistorySVG(g.history, total)}
      </section>
      <div class="bc-kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:12px">
        ${[['1 Week', g.rank_change_1w], ['1 Month', g.rank_change_1m], ['3 Months', g.rank_change_3m], ['6 Months', g.rank_change_6m]].map(([lbl, v]) => `<div class="bc-kpi"><small>${lbl}</small><strong>${deltaCell(v, g.rank, false)}</strong></div>`).join('')}
      </div>
      <section class="bc-panel" style="margin-bottom:12px">
        <div class="td-subhead">Constituent Stocks (${g.members.length})</div>
        <div class="bc-table-wrap" style="max-height:300px;overflow:auto">
          <table class="bc-table compact">
            <thead><tr><th>Sym</th><th>Price 30d</th><th>RS 30d</th><th class="num">Price</th><th class="num">RS</th><th class="num">1M</th><th class="num">3M</th><th class="num">P/E</th><th class="num">ROE</th><th>Stg</th></tr></thead>
            <tbody>${g.members.map(m => {
              const mr = mc?.m?.[m.symbol];
              const stgCol = m.stage === 2 ? 'pos' : m.stage === 4 ? 'neg' : '';
              return `<tr>
                <td><button type="button" class="bc-link-sym" data-openchart="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button>${m.name ? `<div class="muted" style="font-size:10px">${BC.esc(m.name.slice(0, 26))}</div>` : ''}</td>
                <td>${G.priceSparklineSVG(m.bars || m.p30)}</td>
                <td>${G.rsBarSparklineSVG(m.bars || m.p30)}</td>
                <td class="num">${BC.fmt(m.close, 2)}</td>
                <td class="num"><strong style="color:${!BC.finite(m.rs) ? 'var(--bc-muted)' : m.rs >= 80 ? 'var(--bc-pos)' : m.rs <= 30 ? 'var(--bc-neg)' : 'var(--bc-ink)'}">${BC.fmt(m.rs, 0)}</strong></td>
                <td class="num ${BC.clsSign(m.r21)}">${BC.fmtSigned(m.r21, 1, '%')}</td>
                <td class="num ${BC.clsSign(m.r63)}">${BC.fmtSigned(m.r63, 1, '%')}</td>
                <td class="num">${mr && BC.finite(mr[2]) ? BC.fmt(mr[2], 1) + '×' : '—'}</td>
                <td class="num">${mr && BC.finite(mr[5]) ? BC.fmt(mr[5], 1) + '%' : '—'}</td>
                <td>${m.stage ? `<span class="bc-pill ${stgCol}">S${m.stage}</span>` : '—'}</td>
              </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </section>
      <section class="bc-panel">
        <div class="td-subhead">Rank History Table (Latest 20)</div>
        <div class="bc-table-wrap" style="max-height:180px;overflow:auto"><table class="bc-table compact">
          <thead><tr><th>Date</th><th class="num">Rank</th><th class="num">Avg RS</th><th class="num">Stocks</th></tr></thead>
          <tbody>${(g.history || []).slice(0, 20).map(h => `<tr><td>${BC.esc(h.date)}</td><td class="num">#${h.rank}</td><td class="num">${BC.fmt(h.val, 1)}</td><td class="num">${h.numStocks}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>`;

    const visMembers = g.members.slice(0, 50);
    if (state.modalTab === 'charts' && chartsAllowed && host) {
      const missingSyms = visMembers.filter(m => (!m.bars || m.bars.length < 5) && !_chartCache.has(m.symbol)).map(m => m.symbol);
      if (missingSyms.length) ensureModalCharts(missingSyms, host);
    }

    const charts = `<div class="ss-charts-grid">
      ${visMembers.map(m => {
        const unlocked = state.modalUnlockedChart === m.symbol;
        const adrCol = BC.finite(m.adr) ? (m.adr >= 4 ? 'pos' : m.adr >= 2 ? 'warn' : 'neg') : '';
        const bars = (m.bars && m.bars.length >= 5) ? m.bars : (_chartCache.get(m.symbol) || null);
        const loading = !bars && _chartInFlight.has(m.symbol);
        return `<div class="ss-chart-card ${unlocked ? 'unlocked' : ''}" data-unlockchart="${BC.esc(m.symbol)}">
          <div class="ss-chart-head">
            <div><button type="button" class="bc-link-sym" data-openchart="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button> <span class="muted" style="font-size:10.5px">${BC.esc((m.name || '').slice(0, 22))}</span></div>
            <div class="bc-controls" style="gap:4px">
              <span class="bc-pill ${g.rank <= 20 ? 'pos' : 'warn'}">Grp #${g.rank}</span>
              ${BC.finite(m.adr) ? `<span class="bc-pill ${adrCol}">ADR ${m.adr.toFixed(1)}%</span>` : ''}
              <span class="bc-pill">RS ${BC.fmt(m.rs, 0)}</span>
            </div>
          </div>
          ${bars && bars.length >= 5 ? candleCardSVG(bars) : loading ? '<div class="bc-empty" style="padding:26px 8px">Loading 6M chart…</div>' : '<div class="bc-empty" style="padding:26px 8px">Queued for chart fetch…</div>'}
        </div>`;
      }).join('')}
    </div>`;

    return `<div class="ss-modal-backdrop" id="ssModalBackdrop">
      <div class="ss-modal" role="dialog" aria-modal="true" aria-label="${BC.esc(g.name)} group detail">
        <div class="ss-modal-head">
          <div><strong style="font-size:17px">${BC.esc(g.name)}</strong> <span class="muted">· ${BC.esc(g.sector)}</span></div>
          <button type="button" class="bc-btn sm" id="ssModalClose" aria-label="Close group detail">✕ Close</button>
        </div>
        <div class="bc-tabs" style="margin:8px 0 12px">
          <button type="button" class="${state.modalTab === 'overview' ? 'active' : ''}" data-mtab="overview">Overview</button>
          <button type="button" class="${state.modalTab === 'charts' ? 'active' : ''}" data-mtab="charts" ${chartsAllowed ? '' : 'disabled title="Charts available for top 50 groups only"'}>Charts (${Math.min(50, g.members.length)})</button>
        </div>
        <div class="ss-modal-body">${state.modalTab === 'charts' && chartsAllowed ? charts : overview}</div>
      </div>
    </div>`;
  }

  /* ---------- 7. MATRIX RIGHT-SIDE DRAWER ---------- */
  function renderDrawer(data) {
    if (state.drawerStock) {
      const s = data.matrix.stocks.find(x => x.symbol === state.drawerStock);
      if (!s) return '';
      const mc = BC.getMcSnapshot();
      const tier = G.CAP_TIERS.find(t => t.id === s.capTier)?.label || s.capTier;
      const rows = [
        ['Market', 'IN (NSE)'],
        ['Sector', s.sector],
        ['Industry Group', s.group],
        ['Sub-industry', s.subIndustry || '—'],
        ['Classification source', s.source || 'Unclassified'],
        ['Classification confidence', `${Math.round((s.confidence || 0) * 100)}%`],
        ['Market cap (₹ cr)', fmtMcap(s.mcapCr) + ` (${tier})`],
        ['1-Day Change', fmtVal(s.r1, 'price_change_1d')],
        ['1-Week Change', fmtVal(s.r5, 'price_change_1w')],
        ['1-Month Change', fmtVal(s.r21, 'price_change_1m')],
        ['Stock RS (1-99)', fmtVal(s.rs, 'rs_rating')],
        ['Daily data', data.latest || '—'],
        ['Fundamentals snapshot', mc?.date || 'Baseline'],
        ['Stage (50/200 DMA)', s.stage ? 'Stage ' + s.stage : '—'],
      ];
      return `<div class="ss-drawer-backdrop" id="ssDrawerCloseBg"><aside class="ss-drawer" role="dialog" aria-label="${BC.esc(s.symbol)} details">
        <div class="ss-modal-head">
          <div><strong style="font-size:17px">${BC.esc(s.symbol)}</strong><div class="muted" style="font-size:11.5px">${BC.esc(s.name)}</div></div>
          <button type="button" class="bc-btn sm" id="ssDrawerClose">✕</button>
        </div>
        <dl class="ss-dl">${rows.map(([k, v]) => `<div><dt>${BC.esc(k)}</dt><dd>${BC.esc(v)}</dd></div>`).join('')}</dl>
        <div class="bc-controls" style="margin-top:12px">
          <button type="button" class="bc-btn primary sm" data-openchart="${BC.esc(s.symbol)}">Open Chart ↗</button>
          <button type="button" class="bc-btn sm" data-openhub="${BC.esc(s.symbol)}">Research Note</button>
          <button type="button" class="bc-btn sm" id="ssDrawerConstit">View industry constituents</button>
        </div>
      </aside></div>`;
    }
    if (state.drawerList) {
      return `<div class="ss-drawer-backdrop" id="ssDrawerCloseBg"><aside class="ss-drawer" role="dialog" aria-label="${BC.esc(state.drawerList.title)}">
        <div class="ss-modal-head">
          <strong>${BC.esc(state.drawerList.title)} (${state.drawerList.stocks.length})</strong>
          <button type="button" class="bc-btn sm" id="ssDrawerClose">✕</button>
        </div>
        <div class="ss-drawer-list">
          ${state.drawerList.stocks.slice(0, 200).map(s => `<button type="button" class="ss-drawer-item" data-mxstock="${BC.esc(s.symbol)}">
            <div><strong>${BC.esc(s.symbol)}</strong><div class="muted" style="font-size:10.5px">${BC.esc(s.name.slice(0, 28))}</div></div>
            <div style="text-align:right"><div class="${BC.clsSign(s.r1)}">${fmtVal(s.r1, 'price_change_1d')}</div><div class="muted" style="font-size:10px">RS ${BC.fmt(s.rs, 0)}</div></div>
          </button>`).join('')}
        </div>
      </aside></div>`;
    }
    return '';
  }

  /* ---------- MAIN RENDER ---------- */
  function render(host) {
    const snap = BC.snapshot();
    const data = getData(snap);
    const body =
      state.view === 'rrg' ? renderRRGView(data) :
      state.view === 'matrix' ? renderMatrixView(data) :
      state.view === 'sectormap' ? renderSectorMapView(data, snap) :
      state.view === 'breadth' ? renderStockBeeBreadth(data) :
      state.view === 'scan' ? renderScanView() :
      state.view === 'health' ? renderMarketHealthView() :
      renderTableView(data);

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">India Group Rankings · ${snap.isDemo ? 'Sample Universe' : BC.esc(data.latest || 'Loaded EOD')}</div>
          <h1>Groups, RRG, Stock Matrix &amp; Market Health</h1>
          <p class="bc-sub">${data.groups.length} industry groups · ${data.sectors.length} sectors · ${data.matrix?.stockCount || 0} active symbols · Taxonomy: ${G.getTaxonomy() ? 'india-deep.csv (27 sectors / 175 groups)' : 'loading / T1 fallback'}.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn sm" id="ssOpenSectors">Classic Sector Rotation →</button>
        </div>
      </div>

      <div class="bc-tabs" role="tablist" aria-label="Group views" style="margin-bottom:12px">
        <button type="button" class="${state.view === 'table' ? 'active' : ''}" data-gview="table">Table</button>
        <button type="button" class="${state.view === 'rrg' ? 'active' : ''}" data-gview="rrg">RRG</button>
        <button type="button" class="${state.view === 'matrix' ? 'active' : ''}" data-gview="matrix">Matrix</button>
        <button type="button" class="${state.view === 'sectormap' ? 'active' : ''}" data-gview="sectormap">Sector Map</button>
        <button type="button" class="${state.view === 'breadth' ? 'active' : ''}" data-gview="breadth">Breadth</button>
        <button type="button" class="${state.view === 'scan' ? 'active' : ''}" data-gview="scan">Scan</button>
        <button type="button" class="${state.view === 'health' ? 'active' : ''}" data-gview="health">Market Health</button>
      </div>

      ${body}
      ${renderModal(data, host)}
      ${renderDrawer(data)}
    </div>`;

    wire(host, data);
  }

  function wire(host, data) {
    host.querySelector('#ssOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
    host.querySelector('#t1ScanMore')?.addEventListener('click', () => { state.scanLimit += 500; render(host); });
    host.querySelector('#t1ScanType')?.addEventListener('change', e => { state.scanLimit = 500; state.scanType = e.target.value; render(host); });
    host.querySelector('#t1ScanSearch')?.addEventListener('change', e => { state.scanLimit = 500; state.scanSearch = e.target.value; render(host); });
    host.querySelector('#t1ScanRs')?.addEventListener('change', e => { state.scanLimit = 500; state.scanMinRs = Math.max(0, Math.min(99, Number(e.target.value)||0)); render(host); });
    host.querySelector('#t1ScanCsv')?.addEventListener('click', () => {
      const p = _scanSrv.data || window.T1ScanServer; if (!p) return;
      const list = filteredScanRows(p);
      const keys = ['symbol','name','date','close','rs','ret5','ret21','ret63','fromHigh','fromLow','rvol50','upDownVolumeRatio'];
      const lines = [keys.join(','), ...list.map(x => keys.map(k => JSON.stringify(x[k] ?? '')).join(','))];
      BC.downloadFile('t1-india-scan-' + p.latest + '.csv', lines.join(String.fromCharCode(10)), 'text/csv');
    });

    host.querySelectorAll('[data-gview]').forEach(b => b.onclick = () => { state.view = b.dataset.gview; render(host); });
    host.querySelectorAll('[data-gmover]').forEach(b => b.onclick = () => { state.moversPeriod = b.dataset.gmover; render(host); });
    host.querySelectorAll('[data-rmode]').forEach(b => b.onclick = () => { state.rankMode = b.dataset.rmode; render(host); });
    host.querySelectorAll('[data-gsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.gsort;
      if (state.orderBy === k && state.order === 'asc') state.order = 'desc';
      else { state.orderBy = k; state.order = 'asc'; }
      render(host);
    });
    host.querySelector('#ssExportCsv')?.addEventListener('click', () => {
      const csv = BC.toCSV(
        ['Rank', 'Group', 'Sector', 'Stocks', 'Avg RS', '1D RS', '1W RS', '1M RS', '3M RS', '6M RS', 'Med RS', 'Wtd RS', 'Disp', '80+%', 'Top', '1W Δ', '1M Δ', '3M Δ', '6M Δ'],
        data.groups.map(g => [g.rank, g.name, g.sector, g.numStocks, BC.fmt(g.avgRs, 1), BC.fmt(g.rs1d, 1), BC.fmt(g.rs1w, 1), BC.fmt(g.rs1m, 1), BC.fmt(g.rs3m, 1), BC.fmt(g.rs6m, 1), BC.fmt(g.medRs, 1), BC.fmt(g.wtdRs, 1), BC.fmt(g.disp, 1), BC.fmt(g.pctAbove80, 1), g.topSymbol, g.rank_change_1w, g.rank_change_1m, g.rank_change_3m, g.rank_change_6m])
      );
      BC.downloadFile(`india-groups-${data.latest || 'sample'}.csv`, csv, 'text/csv');
      BC.toast('Group rankings CSV exported');
    });

    host.querySelector('#t1BreadthCsv')?.addEventListener('click', () => {
      const p = _breadthSrv.data || window.T1BreadthServer;
      if (!p?.history) return;
      const keys = ['date','advancing','declining','unchanged','up4','down4','ratio5','ratio10','t2108','newHigh52','newLow52','atrExtension10x','up25Month','down25Month','up50Month','down50Month','up13_34','down13_34','up25Quarter','down25Quarter'];
      const lines = [keys.join(','), ...p.history.slice().reverse().map(r => keys.map(k => r[k] ?? '').join(','))];
      BC.downloadFile('t1-india-breadth-' + p.latest + '.csv', lines.join('\n'), 'text/csv');
      BC.toast('Breadth history CSV exported');
    });

    // RRG wiring
    host.querySelectorAll('[data-rscope]').forEach(b => b.onclick = () => { state.rrgScope = b.dataset.rscope; state.rrgZoom = null; state.rrgRankMin = 1; state.rrgRankMax = 999; render(host); });
    host.querySelector('#ssRrgTails')?.addEventListener('change', e => { state.rrgTails = e.target.checked; render(host); });
    host.querySelector('#ssRrgLabels')?.addEventListener('change', e => { state.rrgLabels = e.target.checked; render(host); });
    host.querySelector('#ssRrgResetZoom')?.addEventListener('click', () => { state.rrgZoom = null; render(host); });
    host.querySelectorAll('[data-rrgq]').forEach(b => b.onclick = () => {
      const q = b.dataset.rrgq;
      if (state.rrgQuadrants.has(q)) state.rrgQuadrants.delete(q); else state.rrgQuadrants.add(q);
      render(host);
    });
    host.querySelector('#ssRrgMin')?.addEventListener('change', e => { state.rrgRankMin = Math.max(1, +e.target.value || 1); render(host); });
    host.querySelector('#ssRrgMax')?.addEventListener('change', e => { state.rrgRankMax = Math.max(state.rrgRankMin, +e.target.value || 999); render(host); });
    const rrgSr = host.querySelector('#ssRrgSearch');
    if (rrgSr) rrgSr.oninput = () => { state.rrgSearch = rrgSr.value; clearTimeout(rrgSr._t); rrgSr._t = setTimeout(() => { if (window.BCHub?.current() !== 'groups') return; render(host); const n = host.querySelector('#ssRrgSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };

    // RRG hover dimming + click + drag-to-zoom
    host.querySelectorAll('[data-rrg-name]').forEach(el => {
      el.addEventListener('mouseenter', () => {
        const nm = el.dataset.rrgName;
        if (state.rrgHover === nm) return;
        state.rrgHover = nm;
        host.querySelectorAll('[data-rrg-name]').forEach(x => x.style.opacity = x.dataset.rrgName === nm ? '1' : '0.18');
      });
      el.addEventListener('mouseleave', () => {
        state.rrgHover = '';
        host.querySelectorAll('[data-rrg-name]').forEach(x => x.style.opacity = '1');
      });
      el.addEventListener('click', () => {
        if (state.rrgScope === 'groups') { state.modalGroup = el.dataset.rrgName; state.modalTab = 'overview'; render(host); }
      });
    });

    const wrap = host.querySelector('#ssRrgWrap');
    const svg = host.querySelector('#ssRrgSvg');
    const brush = host.querySelector('#ssRrgBrush');
    if (wrap && svg && brush) {
      let drag = null;
      const toSvg = e => {
        const ctm = svg.getScreenCTM();
        if (!ctm) return null;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        return pt.matrixTransform(ctm.inverse());
      };
      svg.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        const p = toSvg(e);
        if (!p) return;
        drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      });
      svg.addEventListener('mousemove', e => {
        if (!drag) return;
        const p = toSvg(e);
        if (!p) return;
        drag.x1 = p.x; drag.y1 = p.y;
        brush.setAttribute('x', Math.min(drag.x0, drag.x1));
        brush.setAttribute('y', Math.min(drag.y0, drag.y1));
        brush.setAttribute('width', Math.abs(drag.x1 - drag.x0));
        brush.setAttribute('height', Math.abs(drag.y1 - drag.y0));
        brush.setAttribute('visibility', 'visible');
      });
      const endDrag = () => { if (drag) { brush.setAttribute('visibility', 'hidden'); drag = null; } };
      svg.addEventListener('mouseleave', endDrag);
      svg.addEventListener('mouseup', () => {
        if (!drag) return;
        brush.setAttribute('visibility', 'hidden');
        const dx = Math.abs(drag.x1 - drag.x0), dy = Math.abs(drag.y1 - drag.y0);
        if (dx >= 12 && dy >= 12) {
          const pl = +wrap.dataset.pl, pt = +wrap.dataset.pt, iw = +wrap.dataset.iw, ih = +wrap.dataset.ih;
          const xmin = +wrap.dataset.xmin, xmax = +wrap.dataset.xmax, ymin = +wrap.dataset.ymin, ymax = +wrap.dataset.ymax;
          const x1 = Math.max(pl, Math.min(pl + iw, Math.min(drag.x0, drag.x1)));
          const x2 = Math.max(pl, Math.min(pl + iw, Math.max(drag.x0, drag.x1)));
          const y1 = Math.max(pt, Math.min(pt + ih, Math.min(drag.y0, drag.y1)));
          const y2 = Math.max(pt, Math.min(pt + ih, Math.max(drag.y0, drag.y1)));
          if (x2 - x1 > 8 && y2 - y1 > 8) {
            state.rrgZoom = {
              xMin: xmin + ((x1 - pl) / iw) * (xmax - xmin),
              xMax: xmin + ((x2 - pl) / iw) * (xmax - xmin),
              yMax: ymax - ((y1 - pt) / ih) * (ymax - ymin),
              yMin: ymax - ((y2 - pt) / ih) * (ymax - ymin),
            };
            render(host);
          }
        }
        drag = null;
      });
    }

    // Matrix wiring
    host.querySelectorAll('[data-mlay]').forEach(b => b.onclick = () => { state.matrixLayout = b.dataset.mlay; render(host); });
    host.querySelector('#ssMxMetric')?.addEventListener('change', e => { state.matrixMetric = e.target.value; render(host); });
    host.querySelector('#ssMxSec')?.addEventListener('change', e => { state.matrixSector = e.target.value; render(host); });
    host.querySelector('#ssMxGrp')?.addEventListener('change', e => { state.matrixGroup = e.target.value; render(host); });
    host.querySelector('#ssMxReset')?.addEventListener('click', () => { state.matrixSector = ''; state.matrixGroup = ''; state.matrixSearch = ''; state.matrixTiers = new Set(G.CAP_TIERS.map(t => t.id)); render(host); });
    host.querySelector('#ssMxCovBtn')?.addEventListener('click', () => { state.matrixCoverageOpen = !state.matrixCoverageOpen; render(host); });
    host.querySelector('#ssMxMatchBtn')?.addEventListener('click', () => {
      const m = G.buildMatrixModel(data.matrix.stocks, { sector: state.matrixSector, group: state.matrixGroup, search: state.matrixSearch, tiers: [...state.matrixTiers] });
      state.drawerStock = null; state.drawerList = { title: 'Matching Stocks', stocks: m.matched }; render(host);
    });
    const mxSr = host.querySelector('#ssMxSearch');
    if (mxSr) mxSr.oninput = () => { state.matrixSearch = mxSr.value; clearTimeout(mxSr._t); mxSr._t = setTimeout(() => { if (window.BCHub?.current() !== 'groups') return; render(host); const n = host.querySelector('#ssMxSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    host.querySelectorAll('[data-mxtier]').forEach(b => b.onclick = () => {
      const id = b.dataset.mxtier;
      if (state.matrixTiers.has(id)) state.matrixTiers.delete(id); else state.matrixTiers.add(id);
      render(host);
    });
    host.querySelectorAll('[data-mxstock]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      state.drawerList = null; state.drawerStock = b.dataset.mxstock; render(host);
    });
    host.querySelectorAll('[data-mxgrp]').forEach(b => b.onclick = () => {
      const [sec, grp, tier] = b.dataset.mxgrp.split('||');
      const list = data.matrix.stocks.filter(s => s.sector === sec && s.group === grp && (!tier || s.capTier === tier));
      state.drawerStock = null; state.drawerList = { title: `${grp} (${sec})`, stocks: list }; render(host);
    });

    // Sector Map wiring
    host.querySelectorAll('[data-mrange]').forEach(b => b.onclick = () => { state.mapRange = b.dataset.mrange; render(host); });
    host.querySelectorAll('[data-mapsec]').forEach(el => el.onclick = () => { state.mapSector = el.dataset.mapsec; state.mapStock = ''; render(host); });
    host.querySelectorAll('[data-mapstock]').forEach(el => el.onclick = () => { state.mapStock = el.dataset.mapstock; render(host); });
    host.querySelector('#ssMapBack')?.addEventListener('click', () => {
      if (state.mapStock) state.mapStock = ''; else state.mapSector = '';
      render(host);
    });

    // Breadth wiring
    host.querySelector('#ssBrDate')?.addEventListener('change', e => { state.breadthSessionIdx = +e.target.value || 0; state.breadthExpanded.clear(); render(host); });
    host.querySelectorAll('[data-bsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.bsort;
      if (state.breadthSort === k) state.breadthDir *= -1; else { state.breadthSort = k; state.breadthDir = -1; }
      render(host);
    });
    host.querySelectorAll('[data-bexp]').forEach(el => el.onclick = e => {
      if (e.target.closest('[data-openchart]')) return;
      const g = el.dataset.bexp;
      if (state.breadthExpanded.has(g)) state.breadthExpanded.delete(g); else state.breadthExpanded.add(g);
      render(host);
    });

    // Modal & Drawer wiring
    host.querySelectorAll('[data-gmodal]').forEach(el => el.onclick = () => {
      state.modalGroup = el.dataset.gmodal; state.modalTab = 'overview'; render(host);
    });
    host.querySelector('#ssModalClose')?.addEventListener('click', () => { state.modalGroup = null; render(host); });
    host.querySelector('#ssModalBackdrop')?.addEventListener('click', e => { if (e.target.id === 'ssModalBackdrop') { state.modalGroup = null; render(host); } });
    host.querySelectorAll('[data-mtab]').forEach(b => b.onclick = () => { state.modalTab = b.dataset.mtab; render(host); });
    host.querySelectorAll('[data-unlockchart]').forEach(el => el.onclick = e => {
      if (e.target.closest('[data-openchart]')) return;
      state.modalUnlockedChart = state.modalUnlockedChart === el.dataset.unlockchart ? '' : el.dataset.unlockchart;
      render(host);
    });
    host.querySelector('#ssDrawerClose')?.addEventListener('click', () => { state.drawerStock = null; state.drawerList = null; render(host); });
    host.querySelector('#ssDrawerCloseBg')?.addEventListener('click', e => { if (e.target.id === 'ssDrawerCloseBg') { state.drawerStock = null; state.drawerList = null; render(host); } });
    host.querySelector('#ssDrawerConstit')?.addEventListener('click', () => {
      const s = data.matrix.stocks.find(x => x.symbol === state.drawerStock);
      if (!s) return;
      state.drawerStock = null;
      state.drawerList = { title: s.group, stocks: data.matrix.stocks.filter(x => x.sector === s.sector && x.group === s.group) };
      render(host);
    });

    host.querySelectorAll('[data-openchart]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      BC.openStock(b.dataset.openchart, { targetRoute: 'scan', forceChart: true, originRoute: 'groups', originTitle: 'Groups' });
    });
    host.querySelectorAll('[data-openhub]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const targetSym = b.dataset.openhub;
      (BC.ensureRoute?.('hub') || Promise.resolve()).then(() => BC.getModule('hub')?.openCompany?.(targetSym));
    });
  }

  window.addEventListener('bc-taxonomy-ready', () => {
    _cache.key = '';
    if (window.BCHub?.current?.() === 'groups') render(document.getElementById('hubView'));
  });

  function openView(v) {
    if (v) state.view = v;
    window.BCHub?.open('groups');
  }

  BC.register('groups', { render, openView, title: 'Groups & Matrix' });
})();
