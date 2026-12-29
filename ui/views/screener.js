/* Breakout Charts T1 v2 — Screener Tab (Phase 5: S1–S4)
 * Combines real fundamental ratios (mcFull.m + mcFull.q + mcFull.h) with technical picks/RS (daily_picks.json).
 * Supports presets, saved custom screens, column picker, sorting, CSV export, and Prev/Next chart traversal.
 */
(() => {
  'use strict';
  const { esc, fmtInt, fmtNum, sourceStrip, renderLoading, renderEmpty } = window.T1UI;
  const State = window.T1State;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const BC = window.BC;
  const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

  const CUSTOM_KEY = 'breakouts-custom-screens-v1';

  const ALL_COLS = [
    { id: 'symbol', label: 'Symbol', default: true },
    { id: 'sector', label: 'Sector', default: true },
    { id: 'mcapCr', label: 'Mkt Cap (cr)', num: true, default: true },
    { id: 'pe', label: 'P/E', num: true, default: true },
    { id: 'roe', label: 'ROE %', num: true, default: true },
    { id: 'roce', label: 'ROCE %', num: true, default: true },
    { id: 'de', label: 'D/E', num: true, default: false },
    { id: 'divYield', label: 'Div Yield %', num: true, default: false },
    { id: 'salesYoy', label: 'Sales YoY %', num: true, default: true },
    { id: 'patYoy', label: 'PAT YoY %', num: true, default: true },
    { id: 'annualEpsGrowth', label: 'Annual EPS YoY %', num: true, default: true },
    { id: 'ttmEpsGrowth', label: 'TTM EPS YoY %', num: true, default: false },
    { id: 'fiiDiiChangePp', label: 'FII+DII QoQ Δ pp', num: true, default: false },
    { id: 'annualEpsYear', label: 'EPS FY', num: true, default: false },
    { id: 'annualEpsSourceUrl', label: 'Annual EPS source', default: false },
    { id: 'promoter', label: 'Promoter %', num: true, default: false },
    { id: 'rs', label: 'RS (picks)', num: true, default: true },
    { id: 'setup', label: 'Setup', default: true },
    { id: 'listingAgeDays', label: 'NSE listing age (days)', num: true, default: false },
    { id: 'nseListingDate', label: 'NSE listing date', default: false },
  ];

  const PRESETS = [
    { id: 'all', label: 'All NSE', filters: {} },
    { id: 'breakout', label: 'Breakout ready', filters: { setupOnly: 'breakout', minRs: '70' } },
    { id: 'vcp', label: 'VCP candidate', filters: { setupOnly: 'vcp' } },
    { id: 'highrs', label: 'High RS', filters: { minRs: '80' } },
    { id: 'growth', label: 'Earnings growth', filters: { minSalesYoy: '15', minPatYoy: '20', minAnnualEpsGrowth: '25', minMcap: '500' } },
    { id: 'quality', label: 'Quality', filters: { minRoe: '15', minRoce: '18', maxDe: '0.5', minMcap: '1000' } },
  ];

  let state = {
    preset: 'all',
    search: '',
    sector: '',
    minMcap: '',
    maxPe: '',
    minRoe: '',
    minRoce: '',
    maxDe: '',
    minSalesYoy: '',
    minPatYoy: '',
    minPromoter: '',
    minRs: '',
    maxNseListingAge: '',
    setupOnly: '',
    sortBy: 'mcapCr',
    sortDir: -1,
    cols: new Set(ALL_COLS.filter(c => c.default).map(c => c.id)),
    showColPicker: false,
  };

  const UNIVERSE_TTL_MS = 5 * 60 * 1000;
  let cachedRows = null;
  let cachedAt = 0;

  const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

  function yoyPct(cur, prev) {
    return Number.isFinite(cur) && Number.isFinite(prev) && prev > 0 ? ((cur / prev) - 1) * 100 : NaN;
  }

  async function buildUniverseRows() {
    if (cachedRows && Date.now() - cachedAt < UNIVERSE_TTL_MS) return cachedRows;
    const [base, taxFeed, picksFeed, liveFundamentals, scanFeed] = await Promise.all([
      Data.loadEmbeddedBaseline(),
      Data.fetchFeed('taxonomy'),
      Data.fetchFeed('dailyPicks'),
      Data.fetchFeed('liveFundamentals'),
      Data.fetchFeed('eodScan'),
    ]);
    const mc = base.mcFull || { m: {}, q: {}, h: {} };
    const taxMap = taxFeed.ok ? (taxFeed.data.map || {}) : {};
    const secs = taxFeed.ok ? (taxFeed.data.sectors || []) : [];
    const liveQ = liveFundamentals.ok && liveFundamentals.data?.q ? liveFundamentals.data.q : {};
    const liveH = liveFundamentals.ok && liveFundamentals.data?.h ? liveFundamentals.data.h : {};
    const liveMeta = liveFundamentals.ok && liveFundamentals.data?.meta ? liveFundamentals.data.meta : {};

    // Prefer the dated NSE XBRL quarterly feed; retain the embedded baseline only as fallback.
    const techMap = new Map();
    if (scanFeed.ok && Array.isArray(scanFeed.data?.rows)) {
      for (const r of scanFeed.data.rows) {
        if (!r?.symbol) continue;
        techMap.set(r.symbol, {
          rs: hasNum(r.rs) ? Number(r.rs) : NaN,
          setup: Array.isArray(r.setups?.signals) ? r.setups.signals.join(', ') : '',
          minervini: !!r.minervini?.pass,
          listingAgeDays: hasNum(r.listing?.ageDays) ? Number(r.listing.ageDays) : NaN,
          nseListingDate: r.listing?.listingDate || '',
          annualEpsGrowth: hasNum(r.fundamentals?.annualEpsGrowth) ? Number(r.fundamentals.annualEpsGrowth) : NaN,
          annualEpsYear: hasNum(r.fundamentals?.annualEpsYear) ? Number(r.fundamentals.annualEpsYear) : NaN,
          ttmEpsGrowth: hasNum(r.fundamentals?.ttmEpsGrowth) ? Number(r.fundamentals.ttmEpsGrowth) : NaN,
          fiiDiiChangePp: hasNum(r.ownership?.fiiDiiChangePp) ? Number(r.ownership.fiiDiiChangePp) : NaN,
          annualEpsBasis: r.fundamentals?.annualEpsBasis || '',
          annualEpsSourceUrl: r.fundamentals?.annualEpsSourceUrl || '',
          scanDate: r.date || scanFeed.data.latest || '',
        });
      }
    }
    if (picksFeed.ok && picksFeed.data) {
      const addList = v => {
        const arr = Array.isArray(v) ? v : (Array.isArray(v?.picks) ? v.picks : []);
        for (const r of arr) {
          if (!r?.symbol) continue;
          const prev = techMap.get(r.symbol) || {};
          techMap.set(r.symbol, {
            ...prev,
            rs: hasNum(r.rs_pct) ? Number(r.rs_pct) : prev.rs,
            setup: r.primary_setup || r.lifecycle || prev.setup || '',
          });
        }
      };
      addList(picksFeed.data.high_confluence);
      addList(picksFeed.data.technical_alpha);
      addList(picksFeed.data.emerging_before_breakout);
      addList(picksFeed.data.fundamental_alpha);
    }

    const syms = new Set([...Object.keys(mc.m || {}), ...Object.keys(liveQ), ...Object.keys(liveH), ...techMap.keys()]);
    const rows = [];
    for (const sym of syms) {
      const m = mc.m?.[sym] || null;
      const qMap = new Map();
      for (const r of (Array.isArray(mc.q?.[sym]) ? mc.q[sym] : [])) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
      const hasLiveQ = Array.isArray(liveQ?.[sym]) && liveQ[sym].length > 0;
      for (const r of (hasLiveQ ? liveQ[sym] : [])) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
      const qArr = [...qMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      const q0 = qArr[0] || null;
      const qYoy = q0 && typeof q0[0] === 'string' && q0[0].length >= 7
        ? qArr.find(x => x && typeof x[0] === 'string' && x[0].slice(0, 7) === `${Number(q0[0].slice(0, 4)) - 1}${q0[0].slice(4, 7)}`)
        : null;
      const hMap = new Map();
      for (const r of (Array.isArray(mc.h?.[sym]) ? mc.h[sym] : [])) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
      for (const r of (Array.isArray(liveH?.[sym]) ? liveH[sym] : [])) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
      const hArr = [...hMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      const h0 = hArr[0] || null;
      const tInfo = taxMap[sym];
      const sector = Array.isArray(tInfo) ? (secs[tInfo[0]] || '') : (tInfo?.sector || '');
      const tech = techMap.get(sym) || {};
      rows.push({
        symbol: sym,
        name: m?.[0] || sym,
        sector,
        mcapCr: m && Number.isFinite(m[1]) ? m[1] : NaN,
        pe: m && Number.isFinite(m[2]) ? m[2] : NaN,
        pb: m && Number.isFinite(m[3]) ? m[3] : NaN,
        divYield: m && Number.isFinite(m[4]) ? m[4] : NaN,
        roe: m && Number.isFinite(m[5]) ? m[5] : NaN,
        roce: m && Number.isFinite(m[6]) ? m[6] : NaN,
        de: m && Number.isFinite(m[7]) ? m[7] : NaN,
        promoter: h0 && Number.isFinite(h0[1]) ? h0[1] : (m && Number.isFinite(m[8]) ? m[8] : NaN),
        salesYoy: q0 && qYoy ? yoyPct(q0[1], qYoy[1]) : NaN,
        patYoy: q0 && qYoy ? yoyPct(q0[2], qYoy[2]) : NaN,
        rs: Number.isFinite(tech.rs) ? tech.rs : NaN,
        setup: tech.setup || '',
        minervini: tech.minervini === true,
        listingAgeDays: Number.isFinite(tech.listingAgeDays) ? tech.listingAgeDays : NaN,
        nseListingDate: tech.nseListingDate || '',
        annualEpsGrowth: Number.isFinite(tech.annualEpsGrowth) ? tech.annualEpsGrowth : NaN,
        annualEpsYear: Number.isFinite(tech.annualEpsYear) ? tech.annualEpsYear : NaN,
        ttmEpsGrowth: Number.isFinite(tech.ttmEpsGrowth) ? tech.ttmEpsGrowth : NaN,
        fiiDiiChangePp: Number.isFinite(tech.fiiDiiChangePp) ? tech.fiiDiiChangePp : NaN,
        annualEpsBasis: tech.annualEpsBasis || '',
        annualEpsSourceUrl: tech.annualEpsSourceUrl || '',
        quarterlySource: hasLiveQ ? 'NSE XBRL' : 'Embedded baseline',
        latestQuarter: q0?.[0] || '',
        fundamentalsFiled: liveMeta?.[sym]?.filed || '',
      });
    }
    const fundamentalCount = rows.filter(r => r.quarterlySource === 'NSE XBRL').length;
    const quarterlyYoYCount = rows.filter(r => Number.isFinite(r.salesYoy) || Number.isFinite(r.patYoy)).length;
    const annualEpsCount = rows.filter(r => Number.isFinite(r.annualEpsGrowth)).length;
    const ttmEpsCount = rows.filter(r => Number.isFinite(r.ttmEpsGrowth)).length;
    const institutionalOwnershipCount = rows.filter(r => Number.isFinite(r.fiiDiiChangePp)).length;
    const res = { rows, mcDate: base.mcDate, techCount: techMap.size, scanCount: scanFeed.ok ? (scanFeed.data?.coverage?.symbolsEvaluated || techMap.size) : 0, listingDateCount: scanFeed.ok ? (scanFeed.data?.coverage?.listingDateCoverage || 0) : 0, listingDateAsOf: scanFeed.ok ? (scanFeed.data?.listingDateSource?.asOfDate || '') : '', fundamentalCount, quarterlyYoYCount, annualEpsCount, ttmEpsCount, institutionalOwnershipCount, fundamentalsFiled: liveFundamentals.ok ? (liveFundamentals.data?.latest_filed || '') : '', scanDate: scanFeed.ok ? (scanFeed.data?.latest || '') : '' };
    if (base.ok || liveFundamentals.ok || scanFeed.ok) {
      cachedRows = res;
      cachedAt = Date.now();
    }
    return res;
  }

  function applyFilters(rows) {
    const q = state.search.trim().toUpperCase();
    const num = v => v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
    const minMcap = num(state.minMcap), maxPe = num(state.maxPe);
    const minRoe = num(state.minRoe), minRoce = num(state.minRoce), maxDe = num(state.maxDe);
    const minSalesYoy = num(state.minSalesYoy), minPatYoy = num(state.minPatYoy);
    const minAnnualEpsGrowth = num(state.minAnnualEpsGrowth), minInstOwnershipChange = num(state.minInstOwnershipChange);
    const minProm = num(state.minPromoter), minRs = num(state.minRs), maxNseListingAge = num(state.maxNseListingAge);

    return rows.filter(r => {
      if (q && !r.symbol.includes(q) && !r.name.toUpperCase().includes(q) && !r.sector.toUpperCase().includes(q)) return false;
      if (state.sector && r.sector !== state.sector) return false;
      if (minMcap !== null && !(Number.isFinite(r.mcapCr) && r.mcapCr >= minMcap)) return false;
      if (maxPe !== null && !(Number.isFinite(r.pe) && r.pe > 0 && r.pe <= maxPe)) return false;
      if (minRoe !== null && !(Number.isFinite(r.roe) && r.roe >= minRoe)) return false;
      if (minRoce !== null && !(Number.isFinite(r.roce) && r.roce >= minRoce)) return false;
      if (maxDe !== null && !(Number.isFinite(r.de) && r.de <= maxDe)) return false;
      if (minSalesYoy !== null && !(Number.isFinite(r.salesYoy) && r.salesYoy >= minSalesYoy)) return false;
      if (minPatYoy !== null && !(Number.isFinite(r.patYoy) && r.patYoy >= minPatYoy)) return false;
      if (minAnnualEpsGrowth !== null && !(Number.isFinite(r.annualEpsGrowth) && r.annualEpsGrowth >= minAnnualEpsGrowth)) return false;
      if (minInstOwnershipChange !== null && !(Number.isFinite(r.fiiDiiChangePp) && r.fiiDiiChangePp >= minInstOwnershipChange)) return false;
      if (minProm !== null && !(Number.isFinite(r.promoter) && r.promoter >= minProm)) return false;
      if (minRs !== null && !(Number.isFinite(r.rs) && r.rs >= minRs)) return false;
      if (maxNseListingAge !== null && !(Number.isFinite(r.listingAgeDays) && r.listingAgeDays <= maxNseListingAge)) return false;
      if (state.setupOnly === 'vcp' && !/vcp/i.test(r.setup)) return false;
      if (state.setupOnly === 'breakout' && !/breakout|tight|vcp|ready|early_leader/i.test(r.setup)) return false;
      return true;
    }).sort((a, b) => {
      const k = state.sortBy;
      const av = a[k], bv = b[k];
      if (typeof av === 'string' || typeof bv === 'string') {
        return String(av || '').localeCompare(String(bv || '')) * state.sortDir;
      }
      const af = Number.isFinite(av), bf = Number.isFinite(bv);
      if (!af && !bf) return 0;
      if (!af) return 1;
      if (!bf) return -1;
      return (av - bv) * state.sortDir;
    });
  }

  function loadCustomScreens() {
    const arr = State.safeReadJSON(CUSTOM_KEY, []);
    return Array.isArray(arr) ? arr : [];
  }

  async function render(host) {
    host.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Screener</h1>
          <p class="page-subtitle">Combine fundamental ratios and technical setups across the NSE universe.</p>
        </div>
      </div>
      <div id="scrBody">${renderLoading('Loading universe', 'Preparing ~3,300 company ratios, quarterly growth, and daily picker signals.')}</div>
    `;
    const uni = await buildUniverseRows();
    paint(host, uni);
  }

  function paint(host, uni) {
    const body = host.querySelector('#scrBody');
    if (!body) return;
    const filtered = applyFilters(uni.rows);
    const sectors = [...new Set(uni.rows.map(r => r.sector).filter(Boolean))].sort();
    const activeCols = ALL_COLS.filter(c => state.cols.has(c.id));
    const customScreens = loadCustomScreens();
    const shown = filtered.slice(0, 100);
    const listSyms = filtered.slice(0, 500).map(r => r.symbol);

    const fmtCell = (r, c) => {
      const v = r[c.id];
      if (c.id === 'symbol') return `<strong>${esc(r.symbol)}</strong>`;
      if (c.id === 'nseListingDate') return esc(v || '—');
      if (c.id === 'annualEpsSourceUrl') {
        const safeUrl = Data.safeExternalUrl ? Data.safeExternalUrl(v) : (/^https:\/\//i.test(String(v || '')) ? v : '');
        return safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : '—';
      }
      if (c.id === 'sector') return `<span class="txt-muted">${esc(v || '—')}</span>`;
      if (c.id === 'setup') return v ? `<span class="badge badge-neutral">${esc(v)}</span>` : '<span class="txt-muted">—</span>';
      if (c.id === 'mcapCr') return Number.isFinite(v) ? fmtInt(v) : '—';
      if (c.id === 'pe') return Number.isFinite(v) ? `${fmtNum(v, 1)}×` : '—';
      if (c.id === 'de') return Number.isFinite(v) ? `${fmtNum(v, 2)}×` : '—';
      if (c.id === 'annualEpsYear') return Number.isFinite(v) ? String(v) : '—';
      if (c.id === 'fiiDiiChangePp') return Number.isFinite(v) ? `${v > 0 ? '+' : ''}${fmtNum(v, 2)} pp` : '—';
      if (c.id === 'annualEpsGrowth' || c.id === 'ttmEpsGrowth' || c.id === 'salesYoy' || c.id === 'patYoy') {
        if (!Number.isFinite(v)) return '—';
        return `<span class="${v > 0 ? 'txt-up' : v < 0 ? 'txt-down' : ''}">${v > 0 ? '+' : ''}${fmtNum(v, 1)}%</span>`;
      }
      return Number.isFinite(v) ? fmtNum(v, 1) : '—';
    };

    body.innerHTML = `
      ${sourceStrip([
        { label: 'Quarterly XBRL', value: `${fmtInt(uni.fundamentalCount)} symbols · ${uni.fundamentalsFiled || 'latest filing unavailable'}` },
        { label: 'YoY comparable', value: `${fmtInt(uni.quarterlyYoYCount)} symbols` },
        { label: 'Annual EPS growth', value: `${fmtInt(uni.annualEpsCount)} symbols · CC BY 4.0 extracts` },
        { label: 'TTM EPS growth', value: `${fmtInt(uni.ttmEpsCount)} symbols` },
        { label: 'FII+DII ownership change', value: `${fmtInt(uni.institutionalOwnershipCount)} symbols` },
        { label: 'Scan snapshot', value: `${fmtInt(uni.scanCount)} symbols · ${uni.scanDate || 'unavailable'}` },
        { label: 'NSE listing dates', value: `${fmtInt(uni.listingDateCount)} symbols · ${uni.listingDateAsOf || 'unavailable'}` },
        { label: 'Embedded baseline', value: `MCapital ${uni.mcDate} · fallback only` },
      ])}

      <div class="subtabs">
        ${PRESETS.map(p => `<button type="button" class="subtab-btn ${state.preset === p.id ? 'active' : ''}" data-preset="${p.id}">${esc(p.label)}</button>`).join('')}
        ${customScreens.map((cs, i) => `<button type="button" class="subtab-btn" data-cscreen="${i}">${esc(cs.name || 'Saved')}</button>`).join('')}
      </div>

      <div class="card">
        <div class="grid grid-4">
          <div class="field"><label for="sfQ">Search</label><input id="sfQ" class="input" value="${esc(state.search)}" placeholder="Symbol or name…"></div>
          <div class="field"><label for="sfSec">Sector</label><select id="sfSec" class="select"><option value="">All sectors</option>${sectors.map(s => `<option value="${esc(s)}" ${state.sector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
          <div class="field"><label for="sfMcap">Min Mkt Cap (cr)</label><input id="sfMcap" class="input" type="number" value="${esc(state.minMcap)}" placeholder="Any"></div>
          <div class="field"><label for="sfPe">Max P/E</label><input id="sfPe" class="input" type="number" step="any" value="${esc(state.maxPe)}" placeholder="Any"></div>
          <div class="field"><label for="sfRoe">Min ROE %</label><input id="sfRoe" class="input" type="number" step="any" value="${esc(state.minRoe)}" placeholder="Any"></div>
          <div class="field"><label for="sfRoce">Min ROCE %</label><input id="sfRoce" class="input" type="number" step="any" value="${esc(state.minRoce)}" placeholder="Any"></div>
          <div class="field"><label for="sfDe">Max D/E</label><input id="sfDe" class="input" type="number" step="any" value="${esc(state.maxDe)}" placeholder="Any"></div>
          <div class="field"><label for="sfSales">Min Sales YoY %</label><input id="sfSales" class="input" type="number" step="any" value="${esc(state.minSalesYoy)}" placeholder="Any"></div>
          <div class="field"><label for="sfPat">Min PAT YoY %</label><input id="sfPat" class="input" type="number" step="any" value="${esc(state.minPatYoy)}" placeholder="Any"></div>
          <div class="field"><label for="sfAnnualEps">Min annual EPS YoY %</label><input id="sfAnnualEps" class="input" type="number" step="any" value="${esc(state.minAnnualEpsGrowth)}" placeholder="Any"></div>
          <div class="field"><label for="sfInstChange">Min FII+DII QoQ change (pp)</label><input id="sfInstChange" class="input" type="number" step="any" value="${esc(state.minInstOwnershipChange)}" placeholder="Any"></div>
          <div class="field"><label for="sfProm">Min Promoter %</label><input id="sfProm" class="input" type="number" step="any" value="${esc(state.minPromoter)}" placeholder="Any"></div>
          <div class="field"><label for="sfRs">Min RS (picks)</label><input id="sfRs" class="input" type="number" step="any" value="${esc(state.minRs)}" placeholder="Any"></div>
          <div class="field"><label for="sfNseAge">NSE listing age ≤ days</label><input id="sfNseAge" class="input" type="number" min="0" step="1" value="${esc(state.maxNseListingAge)}" placeholder="Any"></div>
          <div class="field"><label for="sfSetup">Setup</label><select id="sfSetup" class="select"><option value="">Any</option><option value="vcp" ${state.setupOnly === 'vcp' ? 'selected' : ''}>VCP candidate</option><option value="breakout" ${state.setupOnly === 'breakout' ? 'selected' : ''}>Breakout / Tight / Early</option></select></div>
        </div>
        <div class="row-between" style="margin-top:16px">
          <div class="row">
            <button type="button" class="btn btn-sm btn-primary" id="sfApply">Apply filters</button>
            <button type="button" class="btn btn-sm" id="sfReset">Reset</button>
            <button type="button" class="btn btn-sm" id="sfSave">Save screen</button>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm" id="sfColsBtn">Columns</button>
            <button type="button" class="btn btn-sm" id="sfCsv">Export CSV</button>
          </div>
        </div>
        ${state.showColPicker ? `<div class="row" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
          ${ALL_COLS.filter(c => c.id !== 'symbol').map(c => `<label class="card-meta" style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" data-col="${c.id}" ${state.cols.has(c.id) ? 'checked' : ''}>${esc(c.label)}</label>`).join('')}
        </div>` : ''}
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Matches: ${fmtInt(filtered.length)}</h2>
          <span class="card-meta">Showing ${shown.length} · Click any row to open chart with Prev/Next</span>
        </div>
        ${shown.length ? `
          <div class="table-wrap"><table class="table">
            <thead><tr>
              ${activeCols.map(c => `<th class="${c.num ? 'num' : ''}" data-sort="${c.id}" style="cursor:pointer">${esc(c.label)}${state.sortBy === c.id ? (state.sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}
            </tr></thead>
            <tbody>
              ${shown.map(r => `<tr data-row-sym="${esc(r.symbol)}" style="cursor:pointer">
                ${activeCols.map(c => `<td class="${c.num ? 'num' : ''}">${fmtCell(r, c)}</td>`).join('')}
              </tr>`).join('')}
            </tbody>
          </table></div>
        ` : renderEmpty('No companies match these filters', 'Try relaxing a filter or picking another preset.')}
      </div>
    `;

    const syncInputs = () => {
      state.search = body.querySelector('#sfQ')?.value || '';
      state.sector = body.querySelector('#sfSec')?.value || '';
      state.minMcap = body.querySelector('#sfMcap')?.value || '';
      state.maxPe = body.querySelector('#sfPe')?.value || '';
      state.minRoe = body.querySelector('#sfRoe')?.value || '';
      state.minRoce = body.querySelector('#sfRoce')?.value || '';
      state.maxDe = body.querySelector('#sfDe')?.value || '';
      state.minSalesYoy = body.querySelector('#sfSales')?.value || '';
      state.minPatYoy = body.querySelector('#sfPat')?.value || '';
      state.minAnnualEpsGrowth = body.querySelector('#sfAnnualEps')?.value || '';
      state.minInstOwnershipChange = body.querySelector('#sfInstChange')?.value || '';
      state.minPromoter = body.querySelector('#sfProm')?.value || '';
      state.minRs = body.querySelector('#sfRs')?.value || '';
      state.maxNseListingAge = body.querySelector('#sfNseAge')?.value || '';
      state.setupOnly = body.querySelector('#sfSetup')?.value || '';
    };

    body.querySelector('#sfApply')?.addEventListener('click', () => { syncInputs(); state.preset = 'custom'; paint(host, uni); });
    body.querySelector('#sfReset')?.addEventListener('click', () => {
      Object.assign(state, { preset: 'all', search: '', sector: '', minMcap: '', maxPe: '', minRoe: '', minRoce: '', maxDe: '', minSalesYoy: '', minPatYoy: '', minAnnualEpsGrowth: '', minInstOwnershipChange: '', minPromoter: '', minRs: '', maxNseListingAge: '', setupOnly: '' });
      paint(host, uni);
    });
    body.querySelector('#sfSave')?.addEventListener('click', () => {
      syncInputs();
      const name = prompt('Name for this custom screen:');
      if (!name || !name.trim()) return;
      const list = loadCustomScreens();
      list.push({
        name: name.trim(),
        savedAt: istToday(),
        filters: {
          search: state.search, sector: state.sector, minMcap: state.minMcap, maxPe: state.maxPe,
          minRoe: state.minRoe, minRoce: state.minRoce, maxDe: state.maxDe, minSalesYoy: state.minSalesYoy,
          minPatYoy: state.minPatYoy, minAnnualEpsGrowth: state.minAnnualEpsGrowth, minInstOwnershipChange: state.minInstOwnershipChange, minPromoter: state.minPromoter, minRs: state.minRs, maxNseListingAge: state.maxNseListingAge, setupOnly: state.setupOnly,
        },
      });
      State.safeWriteJSON(CUSTOM_KEY, list);
      State.toast(`Saved screen "${name.trim()}".`);
      paint(host, uni);
    });
    body.querySelector('#sfColsBtn')?.addEventListener('click', () => { state.showColPicker = !state.showColPicker; paint(host, uni); });
    body.querySelectorAll('[data-col]').forEach(cb => cb.addEventListener('change', () => {
      if (cb.checked) state.cols.add(cb.dataset.col);
      else state.cols.delete(cb.dataset.col);
      paint(host, uni);
    }));
    body.querySelector('#sfCsv')?.addEventListener('click', () => {
      if (!BC?.toCSV || !BC?.downloadFile) return;
      const csv = BC.toCSV(activeCols.map(c => c.label), filtered.map(r => activeCols.map(c => Number.isFinite(r[c.id]) ? r[c.id] : (r[c.id] ?? ''))));
      BC.downloadFile(`t1-screener-${istToday()}.csv`, csv, 'text/csv;charset=utf-8');
    });
    body.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
      const p = PRESETS.find(x => x.id === btn.dataset.preset);
      Object.assign(state, { search: '', sector: '', minMcap: '', maxPe: '', minRoe: '', minRoce: '', maxDe: '', minSalesYoy: '', minPatYoy: '', minAnnualEpsGrowth: '', minInstOwnershipChange: '', minPromoter: '', minRs: '', maxNseListingAge: '', setupOnly: '' }, p?.filters || {}, { preset: p?.id || 'all' });
      paint(host, uni);
    }));
    body.querySelectorAll('[data-cscreen]').forEach(btn => btn.addEventListener('click', () => {
      const cs = loadCustomScreens()[Number(btn.dataset.cscreen)];
      if (!cs?.filters) return;
      Object.assign(state, { search: '', sector: '', minMcap: '', maxPe: '', minRoe: '', minRoce: '', maxDe: '', minSalesYoy: '', minPatYoy: '', minAnnualEpsGrowth: '', minInstOwnershipChange: '', minPromoter: '', minRs: '', maxNseListingAge: '', setupOnly: '' }, cs.filters, { preset: 'custom' });
      paint(host, uni);
    }));
    body.querySelectorAll('[data-sort]').forEach(th => th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (state.sortBy === k) state.sortDir *= -1;
      else { state.sortBy = k; state.sortDir = k === 'symbol' || k === 'sector' || k === 'setup' ? 1 : -1; }
      paint(host, uni);
    }));
    body.querySelectorAll('[data-row-sym]').forEach(tr => tr.addEventListener('click', e => {
      if (e.target.closest('a,button')) return;
      Router.navigate('charts', { symbol: tr.dataset.rowSym, list: listSyms, listLabel: `Screener (${filtered.length})` });
    }));
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.screener = { render };
})();
