/* Smart Money Radar Workstation (#radar): Presets, Filter Drawer, Column Picker, Dense Table & Stock Inspector */
(() => {
  'use strict';
  const BC = window.BC;
  const COL_PREF = 'bc-radar-cols-v1';
  const DEFAULT_COLS = { sector: true, r1: true, r21: true, rvol: true, rs: true, adx: false, mfi: false, ext: false, bulk: true, score: true, badges: true, why: true };
  let cols = { ...DEFAULT_COLS };
  try { cols = { ...DEFAULT_COLS, ...JSON.parse(localStorage.getItem(COL_PREF) || '{}') }; } catch {}

  const state = {
    filter: 'all',
    sector: '',
    search: '',
    minRs: 0,
    minRvol: 0,
    sortKey: 'score',
    sortDir: -1,
    limit: 60,
    drawerOpen: false,
    showMovers: false,
    selected: '',
  };
  let cache = { key: '', rows: [], sectors: [], strongest: [], weakest: [] };

  function saveCols() {
    try { localStorage.setItem(COL_PREF, JSON.stringify(cols)); } catch {}
  }

  function smcFor(bars) {
    if (!window.SmartMoney?.analyze || !Array.isArray(bars) || bars.length < 35) return null;
    try {
      const a = window.SmartMoney.analyze(bars);
      return a.error ? null : a;
    } catch { return null; }
  }

  function buildData(snap) {
    const ds = BC.getDealsState?.() || {};
    const key = `${snap.mode}|${snap.latest}|${snap.active.length}|${ds.loaded ? ds.windowEnd + ':' + ds.count : '0'}`;
    if (cache.key === key) return cache;
    const deals30 = BC.getAllDealSummaries?.(30)?.bySym || new Map();

    const I = window.BCIntel;
    const strongSectors = new Set(snap.sectors.filter(s => s.quadrant === 'Leading' || s.quadrant === 'Improving').map(s => s.name));
    const secMap = new Map(snap.sectors.map(s => [s.name, s]));
    const symToSector = new Map();
    for (const s of snap.sectors) for (const m of (s.members || [])) symToSector.set(m.symbol, s.name);
    const rows = [];

    for (const x of snap.active) {
      if (x.stale || x.excluded) continue;
      const bars = snap.series(x.symbol) || [];
      const ind = I?.indicatorSnapshot ? I.indicatorSnapshot(bars) : null;
      const r1 = BC.finite(x.change) ? x.change : (bars.length >= 2 && bars.at(-2)[4] > 0 ? (bars.at(-1)[4] / bars.at(-2)[4] - 1) * 100 : NaN);
      const r5 = bars.length >= 6 && bars.at(-6)[4] > 0 ? (bars.at(-1)[4] / bars.at(-6)[4] - 1) * 100 : NaN;
      const r21 = BC.finite(x.ret21) ? x.ret21 : NaN;
      const maAligned = BC.finite(x.s20) && BC.finite(x.s50) && BC.finite(x.s200) && x.close > x.s20 && x.s20 > x.s50 && x.s50 > x.s200;
      const near52 = BC.finite(x.near) && x.near >= -5;
      const volExp = BC.finite(x.rvol) && x.rvol >= 1.5;
      const unusualVol = BC.finite(x.rvol) && x.rvol >= 2.2;
      const rsLeader = BC.finite(x.rs) && x.rs >= 80;
      const momImp = BC.finite(x.rsDelta) && x.rsDelta >= 5;
      const secName = x.industry || symToSector.get(x.symbol) || '';
      const secLead = strongSectors.has(secName);
      const pullback = BC.finite(x.s20) && BC.finite(x.s50) && x.close > x.s50 && x.close >= x.s20 * 0.985 && x.close <= x.s20 * 1.03 && BC.finite(r21) && r21 > 0 && !x.failed;
      const weak = BC.finite(x.rs) && x.rs <= 25 && BC.finite(x.s50) && x.close < x.s50;
      const bo = !!x.triggered && !x.failed;
      const approaching = (!!x.ready || !!x.vcp) && !x.failed;
      const obv = ind?.obv ?? 0;
      const obvDiv = !!ind?.obvM?.bullDiv;
      const sqzOn = !!ind?.squeeze?.on;
      const sqzRel = !!ind?.squeeze?.released;
      const ppFired = !!ind?.pocketPivot?.fired;
      const adxVal = ind?.adx?.adx ?? NaN;
      const plusDi = ind?.adx?.plusDi ?? NaN;
      const minusDi = ind?.adx?.minusDi ?? NaN;
      const adxStrong = !!ind?.adx?.strongTrend && ind?.adx?.trendBias === 'bull';
      const udvr20 = ind?.udvr20 ?? NaN;
      const mfi14 = ind?.mfi14 ?? NaN;
      const ext50 = ind?.extSma50Atr ?? NaN;
      const extended = BC.finite(ext50) && ext50 > 3.5;
      const smc = smcFor(bars);
      const hasBos = smc?.event && smc.event !== 'No confirmed structure break';
      const hasChoch = hasBos && smc.event.includes('CHoCH');
      const hasSweep = (smc?.sweeps?.length || 0) > 0;
      const hasOb = (smc?.openBlocks?.length || 0) > 0;
      const hasFvg = (smc?.activeFvg?.length || 0) > 0;
      const dealSum = deals30.get(x.symbol) || null;
      const dealNetCr = dealSum ? dealSum.netCr : NaN;
      const hasBulkBuy = !!(dealSum && dealSum.netCr >= 5 && dealSum.dirBuyCount > 0);

      const breakdown = [];
      let score = 0;
      if (rsLeader) { score += 20; breakdown.push(['RS Leader', 20]); }
      if (bo) { score += 20; breakdown.push(['20D Breakout', 20]); }
      else if (approaching) { score += 16; breakdown.push([x.vcp ? 'VCP Tightening' : 'Pre-Breakout Pivot', 16]); }
      if (sqzRel && ind.squeeze.mom > 0) { score += 10; breakdown.push(['Squeeze Fired +', 10]); }
      else if (sqzOn) { score += 8; breakdown.push([`BB/KC Squeeze (${ind.squeeze.bars}d)`, 8]); }
      if (ppFired) { score += 10; breakdown.push(['Pocket Pivot', 10]); }
      if (unusualVol) { score += 16; breakdown.push([`Unusual Vol ${BC.fmt(x.rvol, 1)}×`, 16]); }
      else if (volExp) { score += 11; breakdown.push([`Vol Expansion ${BC.fmt(x.rvol, 1)}×`, 11]); }
      if (maAligned) { score += 12; breakdown.push(['MA 20>50>200', 12]); }
      if (adxStrong) { score += 6; breakdown.push([`ADX ${BC.fmt(adxVal, 0)} (+DI)`, 6]); }
      if (near52) { score += 10; breakdown.push([`${BC.fmt(x.near, 1)}% off 52W Hi`, 10]); }
      if (momImp) { score += 8; breakdown.push([`RS Δ +${x.rsDelta}`, 8]); }
      if (secLead) { score += 7; breakdown.push([`${secName} (${secMap.get(secName)?.quadrant})`, 7]); }
      if (obvDiv) { score += 8; breakdown.push(['OBV 60D Hi Div', 8]); }
      else if (obv > 0) { score += 4; breakdown.push(['OBV Rising', 4]); }
      if (BC.finite(udvr20) && udvr20 >= 1.35) { score += 5; breakdown.push([`UDVR ${BC.fmt(udvr20, 2)}`, 5]); }
      if (hasBos) { score += 8; breakdown.push([hasChoch ? 'Confirmed CHoCH' : 'Confirmed BOS', 8]); }
      if (hasSweep) { score += 6; breakdown.push(['Liquidity Sweep', 6]); }
      if (hasBulkBuy) { breakdown.push([`Bulk Net +₹${dealSum.netCr >= 100 ? Math.round(dealSum.netCr) : dealSum.netCr.toFixed(1)}cr (30D)`, 0]); }
      if (extended) { score -= 12; breakdown.push([`Extended +${BC.fmt(ext50, 1)} ATR`, -12]); }
      if (x.failed) { score -= 25; breakdown.push(['Failed Breakout', -25]); }

      rows.push({
        symbol: x.symbol,
        name: x.name || '',
        sector: secName,
        close: x.close,
        r1, r5, r21,
        rvol: x.rvol,
        rs: x.rs,
        rsDelta: x.rsDelta,
        near: x.near,
        turn: x.turn,
        maAligned, near52, volExp, unusualVol, rsLeader, momImp, secLead, pullback, weak, bo, approaching,
        failed: !!x.failed,
        obv, obvDiv, sqzOn, sqzRel, sqzBars: ind?.squeeze?.bars || 0,
        ppFired, ppRatio: ind?.pocketPivot?.ratioVsMaxDown ?? NaN,
        adx: adxVal, plusDi, minusDi, adxStrong,
        atrPct: ind?.atr14Pct ?? NaN,
        adrPct: ind?.adr20Pct ?? NaN,
        volContract: ind?.volContract ?? NaN,
        mfi: mfi14,
        udvr20,
        cr: ind?.closingRange ?? NaN,
        emaSpread: ind?.emaSpreadPct ?? NaN,
        ext50, extended,
        vwapDist: ind?.vwap20DistPct ?? NaN,
        smcBias: smc?.bias || '—',
        smcEvent: hasBos ? smc.event : 'No confirmed break',
        hasBos, hasChoch, hasSweep, hasOb, hasFvg,
        obCount: smc?.openBlocks?.length || 0,
        fvgCount: smc?.activeFvg?.length || 0,
        sweepCount: smc?.sweeps?.length || 0,
        dealSum, dealNetCr, hasBulkBuy,
        score,
        breakdown,
        why: breakdown.length ? breakdown.map(b => b[0]).join(' · ') : (weak ? 'Weak RS below 50 DMA' : 'Neutral tape'),
      });
    }

    rows.sort((a, b) => b.score - a.score);
    const by1d = rows.filter(r => BC.finite(r.r1)).sort((a, b) => b.r1 - a.r1);
    cache = {
      key,
      rows,
      sectors: snap.sectors,
      strongest: by1d.slice(0, 6),
      weakest: by1d.slice(-6).reverse(),
    };
    return cache;
  }

  function matchesFilter(r, f) {
    if (f === 'leaders') return r.rsLeader && r.maAligned && !r.failed;
    if (f === 'pre') return r.approaching && !r.failed;
    if (f === 'squeeze') return (r.sqzOn || r.sqzRel) && !r.failed;
    if (f === 'pocket') return r.ppFired && !r.failed;
    if (f === 'momentum') return r.maAligned && BC.finite(r.r21) && r.r21 > 0 && !r.failed;
    if (f === 'breakout') return (r.bo || r.approaching) && !r.failed;
    if (f === 'volume') return r.volExp && !r.failed;
    if (f === 'rs') return r.rsLeader && !r.failed;
    if (f === 'near52') return r.near52 && !r.failed;
    if (f === 'pullback') return r.pullback;
    if (f === 'bulk') return r.hasBulkBuy;
    if (f === 'weak') return r.weak || r.failed;
    if (f === 'sector') return r.secLead && r.rsLeader && !r.failed;
    if (f === 'smc') return r.hasBos || r.hasSweep || r.hasOb || r.hasFvg;
    return true;
  }

  function renderInspector(sel, watchSet) {
    if (!sel) return `<aside class="bc-panel smr-detail"><div class="bc-empty">Select any row to inspect signal breakdown, structure, and actions.</div></aside>`;
    const starred = watchSet.has(sel.symbol);
    return `<aside class="bc-panel smr-detail" aria-label="Selected stock inspector">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--bc-line)">
        <div>
          <div style="font-size:16px;font-weight:700;letter-spacing:-0.02em">${BC.esc(sel.symbol)}</div>
          <div class="bc-panel-meta">${BC.esc(sel.name || sel.sector || 'NSE Equity')}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:15px;font-weight:650">₹${BC.fmt(sel.close, 2)}</div>
          <div class="${BC.clsSign(sel.r1)}" style="font-size:11.5px">${BC.fmtSigned(sel.r1, 2, '%')}</div>
        </div>
      </div>

      <div class="bc-kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="bc-kpi" style="padding:8px 10px"><small>RS Rating</small><strong style="font-size:15px">${sel.rs ?? '—'}</strong><span>Δ ${BC.fmtSigned(sel.rsDelta, 0, '')}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>RVOL</small><strong style="font-size:15px" class="${sel.volExp ? 'bc-pos' : ''}">${BC.finite(sel.rvol) ? BC.fmt(sel.rvol, 2) + '×' : '—'}</strong><span>OBV ${sel.obv > 0 ? 'Rising' : sel.obv < 0 ? 'Falling' : 'Flat'}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>5D / 21D</small><strong style="font-size:13.5px" class="${BC.clsSign(sel.r21)}">${BC.fmtSigned(sel.r21, 1, '%')}</strong><span>5D ${BC.fmtSigned(sel.r5, 1, '%')}</span></div>
        <div class="bc-kpi" style="padding:8px 10px"><small>Off 52W Hi</small><strong style="font-size:13.5px">${BC.fmtSigned(sel.near, 1, '%')}</strong><span>${BC.esc(sel.sector || 'Unmapped')}</span></div>
      </div>

      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <span style="font-size:10.5px;font-weight:650;text-transform:uppercase;letter-spacing:0.05em;color:var(--bc-muted)">Heuristic Breakdown</span>
          <strong style="font-size:13px">${sel.score} pts</strong>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${sel.breakdown.length ? sel.breakdown.map(([lbl, pts]) => `<div class="smr-score-bar">
            <span>${BC.esc(lbl)}</span>
            <strong class="${pts < 0 ? 'bc-neg' : 'bc-pos'}">${pts > 0 ? '+' : ''}${pts}</strong>
            <span class="smr-meter"><i style="width:${Math.min(100, Math.abs(pts) * 4)}%;background:${pts < 0 ? 'var(--bc-neg)' : 'var(--bc-accent)'}"></i></span>
          </div>`).join('') : '<div class="bc-panel-meta">Neutral tape — no active signal factors.</div>'}
        </div>
      </div>

      <div style="padding-top:8px;border-top:1px solid var(--bc-line);font-size:11.2px;display:grid;grid-template-columns:1fr 1fr;gap:4px 8px">
        <div><span class="bc-panel-meta">ADX(14):</span> <strong class="${sel.adxStrong ? 'bc-pos' : ''}">${BC.finite(sel.adx) ? BC.fmt(sel.adx, 1) : '—'}</strong>${BC.finite(sel.plusDi) && BC.finite(sel.minusDi) ? ` <span class="bc-panel-meta">${sel.plusDi > sel.minusDi ? '+DI' : '−DI'}</span>` : ''}</div>
        <div><span class="bc-panel-meta">ATR / ADR:</span> ${BC.finite(sel.atrPct) ? BC.fmt(sel.atrPct, 1) + '%' : '—'} / ${BC.finite(sel.adrPct) ? BC.fmt(sel.adrPct, 1) + '%' : '—'}</div>
        <div><span class="bc-panel-meta">MFI(14):</span> ${BC.finite(sel.mfi) ? BC.fmt(sel.mfi, 0) : '—'}</div>
        <div><span class="bc-panel-meta">UDVR(20):</span> <strong class="${BC.finite(sel.udvr20) && sel.udvr20 >= 1.3 ? 'bc-pos' : ''}">${BC.finite(sel.udvr20) ? BC.fmt(sel.udvr20, 2) + '×' : '—'}</strong></div>
        <div><span class="bc-panel-meta">CR%:</span> ${BC.finite(sel.cr) ? BC.fmt(sel.cr, 0) + '%' : '—'}</div>
        <div><span class="bc-panel-meta">EMA Spd:</span> ${BC.finite(sel.emaSpread) ? BC.fmt(sel.emaSpread, 1) + '%' : '—'}</div>
        <div><span class="bc-panel-meta">Ext 50D:</span> <strong class="${sel.extended ? 'bc-neg' : ''}">${BC.finite(sel.ext50) ? BC.fmtSigned(sel.ext50, 1, ' ATR') : '—'}</strong></div>
        <div><span class="bc-panel-meta">VWAP20:</span> ${BC.finite(sel.vwapDist) ? BC.fmtSigned(sel.vwapDist, 1, '%') : '—'}</div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Squeeze:</span> ${sel.sqzOn ? `<strong class="bc-warn">ON (${sel.sqzBars}d)</strong>` : sel.sqzRel ? '<strong class="bc-pos">Fired today</strong>' : 'Off'}${sel.ppFired ? ' · <strong class="bc-pos">Pocket Pivot</strong>' : ''}${sel.obvDiv ? ' · <strong class="bc-pos">OBV 60D Hi</strong>' : ''}</div>
        <div style="grid-column:1/-1"><span class="bc-panel-meta">Bulk/Block 30D:</span> ${sel.dealSum && (sel.dealSum.dirBuyCount > 0 || sel.dealSum.dirSellCount > 0) ? `${BC.formatDealBadge(sel.dealSum, false) || `<span class="muted">Net ₹${BC.fmt(sel.dealSum.netCr, 1)} cr</span>`}${sel.dealSum.topBuyer ? ` · <span class="bc-panel-meta">${BC.esc(sel.dealSum.topBuyer)}</span>` : ''}${sel.dealSum.latestBuyDate && sel.dealSum.netCr > 0 ? ` <span class="bc-panel-meta">(${BC.esc(sel.dealSum.latestBuyDate)})</span>` : ''}${sel.dealSum.flipCount > 0 ? ` · <span class="bc-panel-meta">${sel.dealSum.flipCount} flip(s) netted</span>` : ''}` : '<span class="muted">No disclosed deals</span>'}</div>
      </div>

      <div style="padding-top:8px;border-top:1px solid var(--bc-line);font-size:11.6px;display:flex;flex-direction:column;gap:4px">
        <div><span class="bc-panel-meta">Structure Bias:</span> <strong>${BC.esc(sel.smcBias)}</strong></div>
        <div><span class="bc-panel-meta">Last Break:</span> ${BC.esc(sel.smcEvent)}</div>
        <div><span class="bc-panel-meta">Open Zones:</span> ${sel.obCount} OB · ${sel.fvgCount} FVG · ${sel.sweepCount} Sweep</div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button type="button" class="bc-btn primary sm" data-open="${BC.esc(sel.symbol)}">Open Chart ↗</button>
        <button type="button" class="bc-btn sm" id="smrWatchBtn">${starred ? '★ Saved' : '☆ Watch'}</button>
        <button type="button" class="bc-btn sm" style="grid-column:1/-1" id="smrResBtn">Company Research →</button>
      </div>
    </aside>`;
  }

  function render(host) {
    BC.loadLiveDeals?.();
    const snap = BC.snapshot();
    const d = buildData(snap);
    const q = state.search.trim().toLowerCase();
    const filtered = d.rows.filter(r => {
      if (state.sector && r.sector !== state.sector) return false;
      if (state.minRs > 0 && (!BC.finite(r.rs) || r.rs < state.minRs)) return false;
      if (state.minRvol > 0 && (!BC.finite(r.rvol) || r.rvol < state.minRvol)) return false;
      if (!matchesFilter(r, state.filter)) return false;
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector + ' ' + r.why).toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (state.sortKey === 'symbol') return state.sortDir * a.symbol.localeCompare(b.symbol);
      const va = BC.finite(a[state.sortKey]) ? a[state.sortKey] : -1e9;
      const vb = BC.finite(b[state.sortKey]) ? b[state.sortKey] : -1e9;
      return state.sortDir * (va - vb);
    });

    const selectedRow = filtered.find(r => r.symbol === state.selected) || filtered[0] || null;
    if (selectedRow) state.selected = selectedRow.symbol;

    const arrow = k => state.sortKey === k ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '';
    const PRESETS = [
      ['all', 'All'], ['leaders', 'Leaders'], ['bulk', 'Bulk Buys 30D'], ['pre', 'Pre-breakout'], ['squeeze', 'Squeeze'], ['pocket', 'Pocket Pivot'], ['momentum', 'Momentum'],
      ['volume', 'Vol Expansion'], ['rs', 'Rel. Strength'], ['near52', 'Near 52W Hi'],
      ['pullback', 'Pullbacks'], ['sector', 'Sector Leaders'], ['smc', 'BOS / Sweep / OB'], ['weak', 'Weak / Failed'],
    ];

    const boReadyCount = d.rows.filter(r => (r.bo || r.approaching) && !r.failed).length;
    const volExpCount = d.rows.filter(r => r.volExp && !r.failed).length;
    const rsCount = d.rows.filter(r => r.rsLeader && !r.failed).length;
    const bulkBuyCount = d.rows.filter(r => r.hasBulkBuy).length;
    const failCount = d.rows.filter(r => r.failed).length;
    const activeFilterCount = (state.sector ? 1 : 0) + (state.minRs > 0 ? 1 : 0) + (state.minRvol > 0 ? 1 : 0);

    const I = window.BCIntel;
    const primaryReg = window.BCRegime?.getPrimary ? window.BCRegime.getPrimary(snap) : null;
    const regime = I?.classifyRegime ? I.classifyRegime(snap) : null;
    const regimeStrip = primaryReg ? `<section class="bc-panel" style="padding:10px 14px">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--bc-muted)">Primary Regime (${BC.esc(primaryReg.universe)})</span>
          <span class="bc-pill ${primaryReg.tone}">${BC.esc(primaryReg.displayTitle || primaryReg.label)}</span>
          <span class="bc-panel-meta">Cap ${primaryReg.exposureCapPct ?? '—'}% · ${BC.esc(primaryReg.adaptiveState || primaryReg.label)}${primaryReg.supporting?.marketHealth?.healthScore != null ? ` · Health ${primaryReg.supporting.marketHealth.healthScore}/100` : ''}${regime ? ` · Supporting full tape (${snap.active.length}): A/D ${regime.advCount}/${regime.decCount}${BC.finite(snap.breadth?.above20) ? ` · &gt;20D ${BC.fmt(snap.breadth.above20, 0)}%` : ''}${BC.finite(snap.breadth?.above50) ? ` · &gt;50D ${BC.fmt(snap.breadth.above50, 0)}%` : ''}${BC.finite(regime.medVol) ? ` · Vol ${BC.fmt(regime.medVol, 1)}%` : ''}` : ''}</span>
        </div>
        ${regime ? `<span class="bc-panel-meta">Leading: ${BC.esc(regime.leadingSectors.slice(0, 3).join(', ') || 'None')} · Weak: ${BC.esc(regime.weakeningSectors.slice(0, 2).join(', ') || 'None')}</span>` : ''}
      </div>
    </section>` : '';

    const modeTabs = `<div class="bc-tabs" style="margin-bottom:2px">
      <button type="button" class="${state.view !== 'factors' ? 'active' : ''}" data-rview="discovery">Discovery &amp; SMC</button>
      <button type="button" class="${state.view === 'factors' ? 'active' : ''}" data-rview="factors">Multi-Factor Ranking (12 Factors)</button>
    </div>`;

    if (state.view === 'factors' && I?.scoreUniverse) {
      const savedW = BC.readStore('bc-factor-weights-v1', null) || {};
      const weights = { ...I.DEFAULT_WEIGHTS, ...savedW };
      const mc = BC.getMcSnapshot();
      const ranked = I.scoreUniverse(snap, weights, mc);
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head">
          <div>
            <div class="bc-eyebrow">BCIntel Engine · ${snap.isDemo ? 'Sample Universe' : BC.esc(snap.latest || 'Loaded EOD')}</div>
            <h1>Multi-Factor Stock Scoring Engine</h1>
            <p class="bc-sub">Transparent 12-factor composite ranking across ${ranked.length} active stocks. Re-weights strictly over available factors and flags missing fundamental/technical data explicitly — zero invented values.</p>
          </div>
          <div class="bc-head-actions">
            <button type="button" class="bc-btn sm" id="mfResetW">Reset Weights</button>
            <button type="button" class="bc-btn sm" id="smrOpenSectors">Markets →</button>
          </div>
        </div>
        ${regimeStrip}
        ${modeTabs}
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Custom Factor Weights</h2><span class="bc-panel-meta">Saved locally · adjusts market &amp; sector ranks live</span></div>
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
      host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
      host.querySelector('#smrOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
      host.querySelector('#mfResetW')?.addEventListener('click', () => { BC.writeStore('bc-factor-weights-v1', {}); render(host); });
      host.querySelectorAll('[data-mfw]').forEach(inp => inp.onchange = () => {
        const next = { ...weights, [inp.dataset.mfw]: Number(inp.value) || 0 };
        BC.writeStore('bc-factor-weights-v1', next);
        render(host);
      });
      return;
    }

    const maxAbs = Math.max(1, ...d.strongest.map(x => Math.abs(x.r1)), ...d.weakest.map(x => Math.abs(x.r1)));
    const barRow = (x, isPos) => `<button type="button" class="smr-wf-row" data-pick="${BC.esc(x.symbol)}">
      <span class="smr-wf-sym">${BC.esc(x.symbol)}</span>
      <span class="smr-wf-track"><i class="${isPos ? 'pos' : 'neg'}" style="width:${Math.max(4, Math.min(100, Math.abs(x.r1) / maxAbs * 100)).toFixed(1)}%"></i></span>
      <span class="num ${isPos ? 'bc-pos' : 'bc-neg'}">${BC.fmtSigned(x.r1, 2, '%')}</span>
    </button>`;

    const colSpan = 2 + Object.values(cols).filter(Boolean).length;

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Radar Workstation · ${snap.isDemo ? 'Sample Universe' : BC.esc(snap.latest || 'Loaded EOD')}</div>
          <h1>Price-Volume &amp; Structure Discovery</h1>
          <p class="bc-sub">Rule-based OHLCV heuristics across ${d.rows.length} active stocks. Volume surges, OBV trends, and order blocks are price-volume proxies — not confirmed institutional buying.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn sm ${state.showMovers ? 'active' : ''}" id="smrToggleMovers">1D Movers</button>
          <button type="button" class="bc-btn sm ${state.drawerOpen ? 'active' : ''}" id="smrToggleDrawer">Filters &amp; Columns${activeFilterCount ? ` (${activeFilterCount})` : ''}</button>
          <button type="button" class="bc-btn sm" id="smrOpenSectors">Markets →</button>
        </div>
      </div>

      ${regimeStrip}
      ${modeTabs}

      <div class="smr-summary-strip">
        <div class="smr-stat"><small>Scanned</small><strong>${d.rows.length}</strong></div>
        <div class="smr-stat"><small>Matched</small><strong style="color:var(--bc-accent)">${filtered.length}</strong></div>
        <div class="smr-stat"><small>BO / Ready</small><strong class="bc-pos">${boReadyCount}</strong></div>
        <div class="smr-stat"><small>Bulk Buy 30D</small><strong class="bc-pos">${bulkBuyCount}</strong></div>
        <div class="smr-stat"><small>Vol ≥1.5×</small><strong>${volExpCount}</strong></div>
        <div class="smr-stat"><small>RS ≥80</small><strong>${rsCount}</strong></div>
        <div class="smr-stat"><small>Failed</small><strong class="bc-neg">${failCount}</strong></div>
      </div>

      ${state.showMovers ? `<div class="bc-grid-even">
        <section class="bc-panel">
          <div class="bc-panel-head"><h3>Strongest 1D Movers</h3><span class="bc-panel-meta">Top 6</span></div>
          <div class="smr-wf">${d.strongest.map(x => barRow(x, true)).join('') || '<div class="bc-panel-meta">No data.</div>'}</div>
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h3>Weakest 1D Movers</h3><span class="bc-panel-meta">Bottom 6</span></div>
          <div class="smr-wf">${d.weakest.map(x => barRow(x, false)).join('') || '<div class="bc-panel-meta">No data.</div>'}</div>
        </section>
      </div>` : ''}

      <div class="smr-preset-bar">
        <input class="bc-input" id="smrSearch" value="${BC.esc(state.search)}" placeholder="Search symbol, sector, signal…">
        <div class="smr-presets" role="group" aria-label="Screening presets">
          ${PRESETS.map(([k, lbl]) => `<button type="button" class="bc-btn sm ${state.filter === k ? 'active' : ''}" data-rfilt="${k}">${lbl}</button>`).join('')}
        </div>
      </div>

      ${state.filter === 'bulk' ? `<div class="bc-note"><strong>Bulk Buys (30D):</strong> Net directional bulk/block buys ≥ ₹5 cr after netting same-day round-trip flips by the same client${BC.getDealsState?.()?.windowEnd ? ` (thru ${BC.esc(BC.getDealsState().windowEnd)})` : ''}. Disclosed clients are not automatically FII/DII.${!BC.getDealsState?.()?.loaded ? ' <em>Loading deals…</em>' : ''}</div>` : ''}

      ${state.drawerOpen ? `<section class="smr-drawer" aria-label="Advanced filters and column controls">
        <div class="bc-form-grid">
          <div class="bc-field"><label for="smrMinRs">Min RS Rating</label><select class="bc-select" id="smrMinRs">${[0, 50, 70, 80, 90].map(v => `<option value="${v}" ${state.minRs === v ? 'selected' : ''}>${v ? 'RS ≥ ' + v : 'Any RS'}</option>`).join('')}</select></div>
          <div class="bc-field"><label for="smrMinRvol">Min RVOL</label><select class="bc-select" id="smrMinRvol">${[0, 1.2, 1.5, 2, 3].map(v => `<option value="${v}" ${state.minRvol === v ? 'selected' : ''}>${v ? '≥ ' + v + '×' : 'Any RVOL'}</option>`).join('')}</select></div>
          <div class="bc-field"><button type="button" class="bc-btn sm" id="smrResetFilters">Reset filters</button></div>
        </div>
        <div>
          <div style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--bc-muted);margin-bottom:5px">Sector</div>
          <div class="smr-chip-row">
            <button type="button" class="smr-chip ${!state.sector ? 'active' : ''}" data-rsec="">All (${d.rows.length})</button>
            ${d.sectors.map(s => `<button type="button" class="smr-chip ${state.sector === s.name ? 'active' : ''}" data-rsec="${BC.esc(s.name)}">${BC.esc(s.name)} <span class="${BC.clsSign(s.r1)}">${BC.fmtSigned(s.r1, 1, '%')}</span></button>`).join('')}
          </div>
        </div>
        <div>
          <div style="font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--bc-muted);margin-bottom:5px">Visible Columns</div>
          <div class="bc-controls">
            ${[['sector','Sector'],['r1','1D %'],['r21','21D %'],['rvol','RVOL'],['rs','RS'],['adx','ADX'],['mfi','MFI'],['ext','Ext ATR'],['bulk','Bulk 30D'],['score','Score'],['badges','Signals'],['why','Rationale']].map(([k, lbl]) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.6px;color:var(--bc-ink-2);cursor:pointer"><input type="checkbox" data-rcol="${k}" ${cols[k] ? 'checked' : ''}> ${lbl}</label>`).join('')}
          </div>
        </div>
      </section>` : ''}

      <div class="smr-shell">
        <div style="min-width:0">
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr>
                <th data-rsort="symbol">Stock${arrow('symbol')}</th>
                ${cols.sector ? '<th>Sector</th>' : ''}
                <th class="num" data-rsort="close">Close ₹${arrow('close')}</th>
                ${cols.r1 ? `<th class="num" data-rsort="r1">1D %${arrow('r1')}</th>` : ''}
                ${cols.r21 ? `<th class="num" data-rsort="r21">21D %${arrow('r21')}</th>` : ''}
                ${cols.rvol ? `<th class="num" data-rsort="rvol">RVOL${arrow('rvol')}</th>` : ''}
                ${cols.rs ? `<th class="num" data-rsort="rs">RS${arrow('rs')}</th>` : ''}
                ${cols.adx ? `<th class="num" data-rsort="adx">ADX${arrow('adx')}</th>` : ''}
                ${cols.mfi ? `<th class="num" data-rsort="mfi">MFI${arrow('mfi')}</th>` : ''}
                ${cols.ext ? `<th class="num" data-rsort="ext50">Ext ATR${arrow('ext50')}</th>` : ''}
                ${cols.bulk ? `<th class="num" data-rsort="dealNetCr">Bulk 30D${arrow('dealNetCr')}</th>` : ''}
                ${cols.score ? `<th class="num" data-rsort="score">Score${arrow('score')}</th>` : ''}
                ${cols.badges ? '<th>Signals</th>' : ''}
                ${cols.why ? '<th>Why it appeared</th>' : ''}
              </tr></thead>
              <tbody>
                ${filtered.slice(0, state.limit).map(r => `<tr data-pick="${BC.esc(r.symbol)}" class="${selectedRow?.symbol === r.symbol ? 'is-selected' : ''}" style="cursor:pointer">
                  <td class="smr-nowrap"><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button></td>
                  ${cols.sector ? `<td class="muted smr-nowrap">${BC.esc(r.sector || '—')}</td>` : ''}
                  <td class="num smr-nowrap">${BC.fmt(r.close, 2)}</td>
                  ${cols.r1 ? `<td class="num smr-nowrap ${BC.clsSign(r.r1)}">${BC.fmtSigned(r.r1, 1, '%')}</td>` : ''}
                  ${cols.r21 ? `<td class="num smr-nowrap ${BC.clsSign(r.r21)}">${BC.fmtSigned(r.r21, 1, '%')}</td>` : ''}
                  ${cols.rvol ? `<td class="num smr-nowrap ${r.volExp ? 'bc-pos' : ''}">${BC.finite(r.rvol) ? BC.fmt(r.rvol, 2) + '×' : '—'}</td>` : ''}
                  ${cols.rs ? `<td class="num smr-nowrap"><strong>${r.rs ?? '—'}</strong></td>` : ''}
                  ${cols.adx ? `<td class="num smr-nowrap ${r.adxStrong ? 'bc-pos' : ''}">${BC.finite(r.adx) ? BC.fmt(r.adx, 0) : '—'}</td>` : ''}
                  ${cols.mfi ? `<td class="num smr-nowrap">${BC.finite(r.mfi) ? BC.fmt(r.mfi, 0) : '—'}</td>` : ''}
                  ${cols.ext ? `<td class="num smr-nowrap ${r.extended ? 'bc-neg' : ''}">${BC.finite(r.ext50) ? BC.fmtSigned(r.ext50, 1) : '—'}</td>` : ''}
                  ${cols.bulk ? `<td class="num smr-nowrap">${BC.formatDealBadge(r.dealSum, false) || '<span class="muted">—</span>'}</td>` : ''}
                  ${cols.score ? `<td class="num smr-nowrap"><strong>${r.score}</strong></td>` : ''}
                  ${cols.badges ? `<td class="smr-nowrap">
                    ${r.bo ? '<span class="bc-pill pos">BO</span> ' : ''}
                    ${r.approaching ? '<span class="bc-pill info">Ready</span> ' : ''}
                    ${r.sqzOn ? '<span class="bc-pill warn">SQZ</span> ' : r.sqzRel ? '<span class="bc-pill pos">SQZ↗</span> ' : ''}
                    ${r.ppFired ? '<span class="bc-pill pos">PP</span> ' : ''}
                    ${r.obvDiv ? '<span class="bc-pill info">OBV↗</span> ' : ''}
                    ${r.extended ? '<span class="bc-pill neg">Ext</span> ' : ''}
                    ${r.failed ? '<span class="bc-pill neg">Fail</span> ' : ''}
                    ${r.hasChoch ? '<span class="bc-pill warn">CHoCH</span> ' : r.hasBos ? '<span class="bc-pill info">BOS</span> ' : ''}
                    ${r.hasSweep ? '<span class="bc-pill warn">Sweep</span> ' : ''}
                    ${r.hasOb ? '<span class="bc-pill">OB</span> ' : ''}
                    ${r.hasFvg ? '<span class="bc-pill">FVG</span>' : ''}
                  </td>` : ''}
                  ${cols.why ? `<td class="muted smr-why" title="${BC.esc(r.why)}">${BC.esc(r.why)}</td>` : ''}
                </tr>`).join('') || `<tr><td colspan="${colSpan}" class="muted" style="text-align:center;padding:22px">${state.filter === 'bulk' && !BC.getDealsState?.()?.loaded ? 'Loading disclosed bulk/block deals…' : 'No stocks match the selected presets and filters.'}</td></tr>`}
              </tbody>
            </table>
          </div>
          ${filtered.length > state.limit ? `<div style="text-align:center;margin-top:10px"><button type="button" class="bc-btn sm" id="smrMore">Show more (${filtered.length - state.limit} remaining)</button></div>` : ''}
        </div>

        ${renderInspector(selectedRow, snap.watchlist)}
      </div>
    </div>`;

    host.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      try { sessionStorage.setItem('bc-radar-scroll', String(host.scrollTop || 0)); } catch {}
      const ordered = [...new Set(filtered.slice(0, 200).map(r => r.symbol))];
      BC.openStock(b.dataset.open, {
        list: ordered.length ? ordered : [b.dataset.open],
        label: `Radar · ${state.filter}`,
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
      if (next === 'bulk' && state.filter !== 'bulk') { state.sortKey = 'dealNetCr'; state.sortDir = -1; }
      else if (next !== 'bulk' && state.sortKey === 'dealNetCr') { state.sortKey = 'score'; state.sortDir = -1; }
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
    host.querySelectorAll('[data-rcol]').forEach(cb => cb.onchange = () => {
      cols[cb.dataset.rcol] = cb.checked;
      saveCols();
      render(host);
    });
    host.querySelector('#smrToggleDrawer')?.addEventListener('click', () => { state.drawerOpen = !state.drawerOpen; render(host); });
    host.querySelector('#smrToggleMovers')?.addEventListener('click', () => { state.showMovers = !state.showMovers; render(host); });
    host.querySelector('#smrMinRs')?.addEventListener('change', e => { state.minRs = Number(e.target.value) || 0; render(host); });
    host.querySelector('#smrMinRvol')?.addEventListener('change', e => { state.minRvol = Number(e.target.value) || 0; render(host); });
    host.querySelector('#smrResetFilters')?.addEventListener('click', () => { state.sector = ''; state.minRs = 0; state.minRvol = 0; state.search = ''; state.filter = 'all'; if (state.sortKey === 'dealNetCr') state.sortKey = 'score'; render(host); });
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
      const hub = BC.getModule('hub');
      if (hub?.openCompany) hub.openCompany(selectedRow.symbol);
      else window.BCHub?.open('hub');
    });
    const sr = host.querySelector('#smrSearch');
    if (sr) sr.oninput = () => { state.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { render(host); const n = host.querySelector('#smrSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };
  }

  window.addEventListener('bc-regime-ready', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'radar') render(hv);
  });
  window.addEventListener('bc-live-deals', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'radar') render(hv);
  });

  BC.register('radar', { render, title: 'Smart Money Radar' });
})();
