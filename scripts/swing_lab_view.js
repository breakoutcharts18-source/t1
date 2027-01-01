/* Breakout Charts T1 — Market Lab Swing Lab Workspace (#swinglab)
 * Renders all 23 swing strategies, VCP forming-pattern radar, regime-filtered portfolio
 * equity curve with CASH bands, 5-dimension stock profile bars, IS/OOS leaderboard, and
 * an interactive chart modal with SMC zones + Swing Trades & Risk:Reward boxes.
 */
(() => {
  'use strict';
  const BC = window.BC;
  const SW = window.BCSwingLab;

  const state = {
    sortKey: 'excess',
    sortDir: -1,
    kindFilter: 'all',
    selectedCombo: '',
    userSelectedCombo: false,
    modalSym: '',
    modalStrat: 'vcp',
    modalExit: 'rr3_40',
    modalList: [],
    modalListLabel: '',
  };
  let _cache = { key: '', res: null };
  let _srv = { data: null, version: '', loading: false, failed: false };
  const _chartCache = new Map();
  const _chartInFlight = new Set();
  let listenerBound = false;
  let activeHost = null;
  let isRendering = false;

  function resolveActiveCombo(res) {
    if (state.userSelectedCombo && state.selectedCombo) return state.selectedCombo;
    return res?.simCombo || 'vcp|rr3_40';
  }

  function stepModal(delta) {
    if (!state.modalSym || !state.modalList.length || !activeHost) return;
    const idx = state.modalList.indexOf(state.modalSym);
    const nextIdx = idx >= 0
      ? (idx + delta + state.modalList.length) % state.modalList.length
      : 0;
    const nextSym = state.modalList[nextIdx];
    if (nextSym && nextSym !== state.modalSym) {
      state.modalSym = nextSym;
      render(activeHost);
    }
  }

  function ensureMonitorListener() {
    if (listenerBound || typeof window === 'undefined') return;
    listenerBound = true;
    const rerender = () => {
      if (!isRendering && activeHost && window.BCHub?.current?.() === 'swinglab') render(activeHost);
    };
    window.addEventListener('bc-entry-monitor-updated', rerender);
    window.addEventListener('bc-lab-brain-ready', rerender);
    window.addEventListener('keydown', e => {
      if (!state.modalSym || window.BCHub?.current?.() !== 'swinglab') return;
      const tag = String(e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepModal(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepModal(1); }
      else if (e.key === 'Escape') { e.preventDefault(); state.modalSym = ''; if (activeHost) render(activeHost); }
    });
  }

  function remoteVer() {
    try { return typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version ? remoteSnapshot.version : ''; } catch { return ''; }
  }

  function ensureServerLab(snap) {
    if (snap.isDemo) return;
    const ver = remoteVer();
    if (_srv.data && (!ver || _srv.version === ver)) return;
    if (_srv.loading || (_srv.failed && _srv.requestedVer === ver && Date.now() < (_srv.retryAt || 0))) return;
    if (typeof fetch !== 'function') return;
    _srv.loading = true;
    _srv.requestedVer = ver;
    fetch('./eod/swinglab.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 1 && Array.isArray(j.leaderboard) && (!remoteVer() || j.version === remoteVer())) {
          _srv.data = j;
          _srv.version = j.version || ver;
          _srv.failed = false;
        _srv.retryAt = 0;
          if (!state.userSelectedCombo) state.selectedCombo = j.simCombo;
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'swinglab') render(hv);
        } else {
          _srv.failed = true; _srv.retryAt = Date.now() + 30000;
        }
      })
      .catch(() => { _srv.failed = true; _srv.retryAt = Date.now() + 30000; })
      .finally(() => {
        _srv.loading = false;
        if (_srv.failed && activeHost && window.BCHub?.current?.() === "swinglab" && typeof setTimeout === "function") {
          const host = activeHost;
          setTimeout(() => {
            if (host === activeHost && window.BCHub?.current?.() === "swinglab") render(host);
          }, 30000);
        }
      });
  }

  function ensureModalChart(sym, host) {
    const ver = remoteVer() || _srv.version;
    if (_chartCache._ver !== ver) { _chartCache.clear(); _chartCache._ver = ver; }
    const k = ver + ':' + sym;
    if (!ver || !sym || _chartCache.has(sym) || _chartInFlight.has(k) || typeof fetch !== 'function') return;
    _chartInFlight.add(k);
    fetch(`./eod/${ver}/charts/${encodeURIComponent(sym)}.json`, { cache: 'force-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(rows => { if (_chartCache._ver === ver) _chartCache.set(sym, Array.isArray(rows) ? rows : []); })
      .catch(() => { if (_chartCache._ver === ver) _chartCache.set(sym, []); })
      .finally(() => {
        _chartInFlight.delete(k);
        if (state.modalSym === sym && window.BCHub?.current?.() === 'swinglab') render(host);
      });
  }

  function runLab(snap) {
    ensureServerLab(snap);
    const ver = remoteVer();
    if (!snap.isDemo && _srv.data && (!ver || _srv.version === ver)) {
      if (!state.userSelectedCombo) state.selectedCombo = _srv.data.simCombo;
      return { ..._srv.data, _isServer: true };
    }
    const key = `${snap.mode}|${snap.latest}|${snap.active.length}`;
    if (_cache.key === key && _cache.res) return _cache.res;
    const mc = BC.getMcSnapshot();
    const secOf = sym => snap.metricsMap.get(sym)?.industry || window.BCGroups?.resolveTaxonomy?.(sym, snap.metricsMap.get(sym), mc?.m?.[sym])?.sector || '';
    const res = SW.runFullLab(snap.seriesMap, mc, secOf, { maxSyms: 260, minStart: snap.isDemo ? 80 : 180 });
    _cache = { key, res };
    // Never lock fallback simCombo into state.selectedCombo — server swinglab.json must win on load
    return res;
  }

  function equitySVG(portF, portU) {
    const cF = portF?.curve || [];
    const cU = portU?.curve || [];
    if (cF.length < 3) return '<div class="bc-empty">Not enough trades to plot a portfolio equity curve.</div>';
    const W = 820, H = 260, pl = 48, pr = 16, pt = 18, pb = 28;
    const iw = W - pl - pr, ih = H - pt - pb;
    const vals = [...cF.map(p => p.eqIdx), ...cF.map(p => p.ewIdx), ...cU.map(p => p.eqIdx)].filter(BC.finite);
    const lo = Math.min(...vals) * 0.96, hi = Math.max(...vals) * 1.04, span = hi - lo || 1;
    const xOf = i => pl + (i / (cF.length - 1)) * iw;
    const yOf = v => pt + ih - ((v - lo) / span) * ih;

    // CASH regime bands (where market <= 200 DMA proxy)
    let bands = '', inOff = false, startX = 0;
    for (let i = 0; i < cF.length; i++) {
      if (!cF[i].mktUp && !inOff) { inOff = true; startX = xOf(i); }
      else if (cF[i].mktUp && inOff) {
        inOff = false;
        bands += `<rect x="${startX.toFixed(1)}" y="${pt}" width="${Math.max(1, xOf(i) - startX).toFixed(1)}" height="${ih}" fill="var(--bc-muted)" fill-opacity="0.14"/>`;
      }
    }
    if (inOff) bands += `<rect x="${startX.toFixed(1)}" y="${pt}" width="${Math.max(1, pl + iw - startX).toFixed(1)}" height="${ih}" fill="var(--bc-muted)" fill-opacity="0.14"/>`;

    const poly = (arr, k) => arr.map((p, i) => BC.finite(p[k]) ? `${xOf(i).toFixed(1)},${yOf(p[k]).toFixed(1)}` : null).filter(Boolean).join(' ');
    const yTicks = [lo, (lo + hi) / 2, hi];
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">
      ${bands}
      ${yTicks.map(t => `<line x1="${pl}" y1="${yOf(t).toFixed(1)}" x2="${W - pr}" y2="${yOf(t).toFixed(1)}" stroke="var(--bc-line)" stroke-dasharray="2,3"/><text x="${pl - 6}" y="${(yOf(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${t.toFixed(0)}</text>`).join('')}
      <polyline points="${poly(cF, 'ewIdx')}" fill="none" stroke="var(--bc-muted)" stroke-width="1.4" stroke-dasharray="4,3"/>
      ${cU.length === cF.length ? `<polyline points="${poly(cU, 'eqIdx')}" fill="none" stroke="var(--bc-warn)" stroke-width="1.4" opacity="0.75"/>` : ''}
      <polyline points="${poly(cF, 'eqIdx')}" fill="none" stroke="var(--bc-pos)" stroke-width="2.2"/>
      <text x="${pl}" y="${H - 8}" font-size="9.5" fill="var(--bc-muted)">${BC.esc(cF[0].d)}</text>
      <text x="${W - pr}" y="${H - 8}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${BC.esc(cF.at(-1).d)}</text>
      <text x="${W - pr}" y="12" text-anchor="end" font-size="10" fill="var(--bc-pos)">━ Filtered  <tspan fill="var(--bc-warn)">━ Unfiltered</tspan>  <tspan fill="var(--bc-muted)">┄ EW Universe  ■ Cash regime</tspan></text>
    </svg>`;
  }

  function tradeOverlayChartSVG(sym, bars, stratKey, exitKey, mktProxy, upcomingPlan = null) {
    const { trades } = SW.tradesForSymbol(sym, bars, stratKey, exitKey, mktProxy);
    const slice = (bars || []).slice(-180);
    if (slice.length < 15) return { svg: '<div class="bc-empty">Not enough bars for chart overlay.</div>', trades };
    const startDt = slice[0][0];
    const dateIdx = new Map(slice.map((b, i) => [b[0], i]));
    const W = 820, H = 310, pl = 10, pr = 86, pt = 18, pb = 22;
    const iw = W - pl - pr, ih = H - pt - pb, ph = ih * 0.80;
    const planPrices = [];
    if (upcomingPlan) {
      if (BC.finite(upcomingPlan.trigger) && upcomingPlan.trigger > 0) planPrices.push(upcomingPlan.trigger);
      if (BC.finite(upcomingPlan.stop) && upcomingPlan.stop > 0) planPrices.push(upcomingPlan.stop);
      if (BC.finite(upcomingPlan.target) && upcomingPlan.target > 0) planPrices.push(upcomingPlan.target);
    }
    const lo = Math.min(...slice.map(b => b[3]), ...planPrices) * 0.97;
    const hi = Math.max(...slice.map(b => b[2]), ...planPrices) * 1.03;
    const span = hi - lo || 1;
    const xOf = i => pl + (i + 0.5) * (iw / slice.length);
    const yOf = v => pt + ph - ((v - lo) / span) * ph;
    const bw = Math.max(1.5, (iw / slice.length) * 0.62);

    // SMC FVG & OB overlay (from T1's SmartMoney module!)
    let smcBoxes = '';
    if (window.SmartMoney?.analyze) {
      const a = window.SmartMoney.analyze(slice);
      if (!a.error) {
        for (const z of (a.activeFvg || []).slice(0, 3)) {
          const xi = Math.max(0, slice.length - 45);
          const yt = Math.min(yOf(z.high), yOf(z.low)), h = Math.max(2, Math.abs(yOf(z.low) - yOf(z.high)));
          smcBoxes += `<rect x="${xOf(xi).toFixed(1)}" y="${yt.toFixed(1)}" width="${(pl + iw - xOf(xi)).toFixed(1)}" height="${h.toFixed(1)}" fill="${z.side === 'Bullish' ? 'rgba(56,211,136,0.12)' : 'rgba(239,100,97,0.12)'}" stroke="${z.side === 'Bullish' ? '#38d388' : '#ef6461'}" stroke-opacity="0.45" stroke-dasharray="2,2"/>`;
        }
        for (const ob of (a.allBlocks || []).slice(-2)) {
          const xi = Math.max(0, dateIdx.get(ob.date) ?? 0);
          const yt = Math.min(yOf(ob.high), yOf(ob.low)), h = Math.max(2, Math.abs(yOf(ob.low) - yOf(ob.high)));
          smcBoxes += `<rect x="${xOf(xi).toFixed(1)}" y="${yt.toFixed(1)}" width="${(pl + iw - xOf(xi)).toFixed(1)}" height="${h.toFixed(1)}" fill="${ob.side === 'Demand' ? 'rgba(56,189,248,0.12)' : 'rgba(251,191,36,0.12)'}" stroke="${ob.side === 'Demand' ? '#38bdf8' : '#fbbf24'}" stroke-opacity="0.5"/>`;
        }
      }
    }

    // Swing Trade R:R Boxes (explicitly labeled PAST vs OPEN so never confused with upcoming plan)
    const visTrades = trades.filter(t => t.d_out >= startDt);
    const rrBoxes = visTrades.map(t => {
      const i1 = dateIdx.get(t.d_in) ?? 0;
      const i2 = dateIdx.get(t.d_out) ?? (slice.length - 1);
      const x1 = xOf(i1), x2 = Math.max(x1 + 8, xOf(i2)), w = x2 - x1;
      const yE = yOf(t.entry), yS = yOf(t.stop);
      const yT = t.target ? yOf(Math.min(hi, Math.max(lo, t.target))) : yOf(t.exitPx);
      const boxTop = Math.min(yE, yS, yT);
      const lbl = t.open ? `OPEN · ${t.d_in.slice(5)}` : `PAST · ${t.d_out.slice(5)}`;
      const lblFill = t.open ? '#38bdf8' : '#94a3b8';
      const riskBox = `<rect x="${x1.toFixed(1)}" y="${Math.min(yE, yS).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(2, Math.abs(yS - yE)).toFixed(1)}" fill="rgba(244,63,94,0.16)" stroke="rgba(244,63,94,0.6)" stroke-width="0.9"/>`;
      const rewBox = `<rect x="${x1.toFixed(1)}" y="${Math.min(yE, yT).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(2, Math.abs(yE - yT)).toFixed(1)}" fill="rgba(16,185,129,0.16)" stroke="rgba(16,185,129,0.65)" stroke-width="0.9"/>`;
      return `${riskBox}${rewBox}<text x="${(x1 + 3).toFixed(1)}" y="${Math.max(pt + 9, boxTop - 3).toFixed(1)}" font-size="8.6" font-weight="600" fill="${lblFill}">${lbl}</text><circle cx="${x1.toFixed(1)}" cy="${yE.toFixed(1)}" r="3.5" fill="#38bdf8"><title>${t.open ? 'OPEN' : 'PAST'} ${BC.esc(t.d_in)} Entry ₹${BC.fmt(t.entry, 1)} · Stop ₹${BC.fmt(t.stop, 1)} · ${t.open ? 'Mark' : 'Exit'} ${BC.esc(t.d_out)} (${BC.esc(t.reason)}) ${BC.fmtSigned(t.net, 1, '%')}</title></circle>`;
    }).join('');

    // Upcoming VCP Trigger / Stop / 3R dashed plan lines (drawn on the right side)
    let planLines = '';
    if (upcomingPlan && BC.finite(upcomingPlan.trigger)) {
      const pxStart = xOf(Math.max(0, slice.length - 30));
      const pxEnd = pl + iw;
      const drawLvl = (val, col, tag) => {
        if (!BC.finite(val) || val <= 0) return '';
        const y = yOf(val);
        return `<line x1="${pxStart.toFixed(1)}" y1="${y.toFixed(1)}" x2="${pxEnd.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="1.4" stroke-dasharray="5,3"/>
          <text x="${(pxEnd + 4).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="8.8" font-weight="700" fill="${col}">${tag} ₹${BC.fmt(val, 0)}</text>`;
      };
      planLines = drawLvl(upcomingPlan.target, '#10b981', '3R') + drawLvl(upcomingPlan.trigger, '#f59e0b', 'TRIG') + drawLvl(upcomingPlan.stop, '#f43f5e', 'STOP');
    }

    const candles = slice.map((b, i) => {
      const x = xOf(i), up = b[4] >= b[1], c = up ? 'var(--bc-pos)' : 'var(--bc-neg)';
      return `<line x1="${x.toFixed(1)}" y1="${yOf(b[2]).toFixed(1)}" x2="${x.toFixed(1)}" y2="${yOf(b[3]).toFixed(1)}" stroke="${c}" stroke-width="1"/>
        <rect x="${(x - bw / 2).toFixed(1)}" y="${Math.min(yOf(b[1]), yOf(b[4])).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(yOf(b[4]) - yOf(b[1]))).toFixed(1)}" fill="${c}"/>`;
    }).join('');

    const svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;background:var(--bc-bg);border:1px solid var(--bc-line);border-radius:8px">
      ${smcBoxes}${rrBoxes}${candles}${planLines}
      <text x="${W - 6}" y="${pt + 10}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">₹${BC.fmt(hi, 0)}</text>
      <text x="${W - 6}" y="${pt + ph}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">₹${BC.fmt(lo, 0)}</text>
      <text x="${pl}" y="${H - 6}" font-size="9.5" fill="var(--bc-muted)">${BC.esc(slice[0][0])}</text>
      <text x="${W - pr}" y="${H - 6}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${BC.esc(slice.at(-1)[0])}</text>
    </svg>`;
    return { svg, trades: visTrades.reverse() };
  }

  function render(host) {
    if (isRendering) return;
    isRendering = true;
    activeHost = host;
    ensureMonitorListener();
    try {
      const snap = BC.snapshot();
      const res = runLab(snap);
      const EM = window.BCEntryMonitor;
      const LB = window.BCLabBrain;
      LB?.ensureLoaded?.();
      if (EM?.setSwingPayload) {
        EM.setSwingPayload(res, { silent: snap.isDemo });
        if (!EM.getSnapshot()?.alphaDate) EM.refresh?.(false);
      }
      const monSnap = EM?.getSnapshot?.() || null;
      const brainCtx = LB?.getContext ? LB.getContext(null) : null;
      const rawWeather = brainCtx?.weather || null;
      const mktUpKnown = res.mktUpKnown !== false;
      const mktUpFlag = mktUpKnown ? (res.mktUpNow !== false) : null;
      const simOpenCountNum = Number.isFinite(res.simOpenCount) ? res.simOpenCount : 0;
      const effRegime = LB?.resolveEffectiveRegime
        ? LB.resolveEffectiveRegime(rawWeather, { capital: 1000000, mktUpNow: mktUpFlag, mktUpKnown, openCount: simOpenCountNum })
        : null;
      // NEVER mutate allowNewEntries on rawWeather from portfolio capacity — pass rawWeather + effRegime separately!
      const swingSlotsFree = Number.isFinite(res.simOpenCount) && effRegime
        ? effRegime.effectiveSlotsFree
        : null;
      const openSymSet = new Set(
        (Array.isArray(res.simOpenSyms) ? res.simOpenSyms : (Array.isArray(res.portFiltered?.openPositions) ? res.portFiltered.openPositions.map(p => p?.sym) : []))
          .map(x => String(x || '').toUpperCase())
          .filter(Boolean)
      );
      const enrichSwingRow = (sym, item, status, pivot, stop, riskPct, livePx) => {
        if (!LB?.enrichStock || !LB?.evaluateAutoTradeDecision || !brainCtx) return null;
        const enriched = LB.enrichStock(sym, {
          sector: item?.sector || '',
          setup: item?.setup || 'VCP',
          riskPct,
          pivot,
          stop,
          close: item?.close,
          livePx,
          asOf: res.lastDate || '',
        }, brainCtx);
        const alreadyOpen = openSymSet.has(String(sym || '').toUpperCase());
        const decision = LB.evaluateAutoTradeDecision(
          { lab: 'SWING', status, pivot, trigger: pivot, stop, target: item?.target ?? null, close: item?.close, riskPct, rs63: item?.rs63 ?? item?.rs ?? null, atrPct: item?.atr_pct ?? item?.atrPct ?? null, fromHigh: item?.from_high ?? item?.fromHigh ?? null, sector: item?.sector || enriched?.sector || '', setup: item?.setup || 'VCP', alreadyOpen },
          enriched,
          rawWeather,
          { effectiveRegime: effRegime, slotsFree: swingSlotsFree ?? undefined, openCount: Number.isFinite(res.simOpenCount) ? res.simOpenCount : undefined, mktUpNow: mktUpFlag, mktUpKnown }
        );
        const thesis = LB.buildStockThesis
          ? LB.buildStockThesis(sym, { setup: item?.setup || 'VCP', pivot, trigger: pivot, stop, close: item?.close, riskPct }, enriched, decision, rawWeather, brainCtx.analogues)
          : null;
        return {
          enriched,
          decision,
          thesis,
          badgesHtml: LB.renderBrainBadgesHTML(enriched, decision),
          thesisHtml: thesis && LB.renderThesisBlockHTML ? LB.renderThesisBlockHTML(thesis, { compact: true }) : '',
        };
      };
      const getLiveQ = sym => (window.BCLive?.getConfig?.()?.enabled !== false ? window.BCLive?.getQuote?.(sym) : null);
      const stratMetaByKey = new Map(SW.STRATS.map(s => [s.key, s]));

      const activeCombo = resolveActiveCombo(res);
      const isOperationalCombo = activeCombo === res.simCombo;
      const mcFall = BC.getMcSnapshot?.();
      const secFall = sym => snap.metricsMap.get(sym)?.industry || window.BCGroups?.resolveTaxonomy?.(sym, snap.metricsMap.get(sym), mcFall?.m?.[sym])?.sector || '';
      let pfF, pfU;
      if (res._isServer) {
        const pair = res.comboCurves?.[activeCombo];
        pfF = pair?.f || res.portFiltered;
        pfU = pair?.u || res.portUnfiltered;
      } else {
        const simTrades = res.tradesByCombo.get(activeCombo) || [];
        pfF = activeCombo === res.simCombo ? res.portFiltered : SW.simulatePortfolio(simTrades, res.featMap, res.mktProxy, { k: 10, useRegime: true, riskPct: 0.75, maxPerSector: 3, sectorOf: secFall, costMultiplier: 1.0 });
        pfU = activeCombo === res.simCombo ? res.portUnfiltered : SW.simulatePortfolio(simTrades, res.featMap, res.mktProxy, { k: 10, useRegime: false, riskPct: 0.75, maxPerSector: 3, sectorOf: secFall, costMultiplier: 1.0 });
      }
      const activeBoardRow = res.leaderboard.find(r => r.key === activeCombo) || null;
      const pfM = pfF?.metrics || {};
      const isSubYr = !!(pfM.isSubYear || (BC.finite(pfM.days) && pfM.days > 0 && pfM.days < 252));

      const filteredBoard = res.leaderboard.filter(r => state.kindFilter === 'all' || r.kind === state.kindFilter)
        .sort((a, b) => {
          if (state.sortKey === 'stratName') return state.sortDir * a.stratName.localeCompare(b.stratName);
          return state.sortDir * ((BC.finite(a[state.sortKey]) ? a[state.sortKey] : -1e9) - (BC.finite(b[state.sortKey]) ? b[state.sortKey] : -1e9));
        });
      const arrow = k => state.sortKey === k ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '';
      const [sk, ek] = activeCombo.split('|');
      const activeStratMeta = stratMetaByKey.get(sk);
      const activeLabel = `${activeStratMeta?.name || sk} · ${SW.EXITS[ek]?.name || ek}`;

      let modalHTML = '';
      if (state.modalSym) {
        let bars = snap.series(state.modalSym);
        if ((!bars || bars.length < 20) && _chartCache.has(state.modalSym)) bars = _chartCache.get(state.modalSym);
        if ((!bars || bars.length < 20) && !_chartCache.has(state.modalSym)) {
          ensureModalChart(state.modalSym, host);
        }
        const loadingChart = (!bars || bars.length < 20) && _chartInFlight.has(state.modalSym);
        const upcomingPlan = state.modalStrat === 'vcp'
          ? (res.signals.find(x => x.sym === state.modalSym) || res.forming.find(x => x.sym === state.modalSym) || null)
          : null;
        const built = loadingChart ? { svg: '<div class="bc-empty">Loading EOD bar history…</div>', trades: [] } : tradeOverlayChartSVG(state.modalSym, bars, state.modalStrat, state.modalExit, res.mktProxy || null, upcomingPlan);
        const { svg, trades } = built;
        const modalStratMeta = stratMetaByKey.get(state.modalStrat);
        const openModalTrade = trades.find(t => t.open);
        const modalBrain = enrichSwingRow(
          state.modalSym,
          upcomingPlan || { close: bars?.at(-1)?.[4] },
          upcomingPlan ? (res.signals.some(x => x.sym === state.modalSym) ? 'ENTERED_NEW' : 'READY') : 'WATCH',
          upcomingPlan?.trigger ?? bars?.at(-1)?.[4],
          upcomingPlan?.stop ?? null,
          upcomingPlan?.risk_pct ?? upcomingPlan?.risk ?? null,
          getLiveQ(state.modalSym)?.price ?? null
        );
        const modalBrainBadges = modalBrain?.enriched && LB?.renderBrainBadgesHTML
          ? LB.renderBrainBadgesHTML(modalBrain.enriched, modalBrain.decision, { showSizing: false })
          : (modalBrain?.badgesHtml || '');
        const modalThesisHtml = modalBrain?.thesis && LB?.renderThesisBlockHTML ? LB.renderThesisBlockHTML(modalBrain.thesis) : '';
        let modalPlanHTML = '';
        if (Array.isArray(bars) && bars.length >= 20 && window.BCTradePlanner?.buildTradePlan) {
          const tp = window.BCTradePlanner.buildTradePlan({
            symbol: state.modalSym,
            bars,
            stockMeta: { pivot: upcomingPlan?.trigger, close: bars.at(-1)?.[4], vcp: !!upcomingPlan },
            customStop: upcomingPlan?.stop ?? null,
            stopMethod: upcomingPlan?.stop ? 'custom' : 'base_low',
            events: brainCtx?.events || [],
            capital: 1000000,
            riskBudgetPct: effRegime?.riskPerTradePct > 0 ? effRegime.riskPerTradePct : 0.5,
            marketRegimeLabel: effRegime?.stance || (!mktUpKnown ? 'DATA UNAVAILABLE' : (mktUpFlag ? 'ON' : 'CASH')),
          });
          if (tp?.ok) {
            const costTot = (tp.estChargesAndSlippage?.statutoryCharges || 0) + (tp.estChargesAndSlippage?.roundTripSlippageRs || 0);
            modalPlanHTML = `<div class="lb-modal-plan">
              <div class="lb-mp-grid">
                <div><small>Paper Qty (₹10L · ${BC.fmt(tp.portfolioRiskPct, 2)}% risk)</small><strong>${tp.positionSize.toLocaleString('en-IN')} sh</strong><span>Cap ₹${tp.capitalRequired.toLocaleString('en-IN')}</span></div>
                <div><small>Actual Risk</small><strong>₹${tp.actualRiskRupees.toLocaleString('en-IN')}</strong><span>Stop ${BC.fmt(tp.distanceToStopPct, 1)}% (${BC.esc(tp.stopMethodLabel)})</span></div>
                <div><small>Max Chase Entry</small><strong>₹${BC.fmt(tp.maxPermittedEntry, 2)}</strong><span>Pivot ₹${BC.fmt(tp.pivot, 2)}</span></div>
                <div><small>Est. Costs + Slip</small><strong>₹${Math.round(costTot).toLocaleString('en-IN')}</strong><span>Stat ₹${Math.round(tp.estChargesAndSlippage?.statutoryCharges || 0)} · Slip ₹${Math.round(tp.estChargesAndSlippage?.roundTripSlippageRs || 0)}</span></div>
              </div>
              ${modalBrainBadges}
              ${modalThesisHtml}
            </div>`;
          }
        } else if (modalBrain?.badgesHtml || modalThesisHtml) {
          modalPlanHTML = `<div class="lb-modal-plan">${modalBrain?.badgesHtml || ''}${modalThesisHtml}</div>`;
        }
        const navList = state.modalList.length ? state.modalList : [...new Set([...res.forming.map(x => x.sym), ...res.signals.map(x => x.sym), ...res.openTrades.map(x => x.sym)].filter(Boolean))];
        const navIdx = navList.indexOf(state.modalSym);
        const hasNav = navList.length > 1 && navIdx >= 0;
        if (hasNav) {
          const prevSym = navList[(navIdx - 1 + navList.length) % navList.length];
          const nextSym = navList[(navIdx + 1) % navList.length];
          if (prevSym && prevSym !== state.modalSym && !_chartCache.has(prevSym) && !snap.series(prevSym)?.length) ensureModalChart(prevSym, host);
          if (nextSym && nextSym !== state.modalSym && !_chartCache.has(nextSym) && !snap.series(nextSym)?.length) ensureModalChart(nextSym, host);
        }
        const navHtml = hasNav
          ? `<div class="sl-mod-nav">
              <button type="button" class="bc-btn sm" id="slModPrev" title="Previous chart (←)">‹ Prev</button>
              <span class="sl-mod-count">${navIdx + 1} / ${navList.length}${state.modalListLabel ? ` · ${BC.esc(state.modalListLabel)}` : ''}</span>
              <button type="button" class="bc-btn sm" id="slModNext" title="Next chart (→)">Next ›</button>
            </div>`
          : '';
        const planBanner = upcomingPlan
          ? `<div class="bc-note warn" style="margin-bottom:8px"><strong>Upcoming VCP Plan (dashed lines on right):</strong> Trigger <strong>₹${BC.fmt(upcomingPlan.trigger, 2)}</strong> · Stop <strong>₹${BC.fmt(upcomingPlan.stop, 2)}</strong> · 3R Target <strong>₹${BC.fmt(upcomingPlan.target, 2)}</strong>${openModalTrade ? ` · <strong>Note:</strong> An earlier unfiltered trade is already <strong>OPEN since ${BC.esc(openModalTrade.d_in)}</strong> (blue/red/green box).` : ' · Boxes labeled <strong>PAST</strong> are older closed trades.'}</div>`
          : '';
        modalHTML = `<div class="ss-modal-backdrop" id="slModalBg"><div class="ss-modal" role="dialog" aria-label="${BC.esc(state.modalSym)} swing trades">
          <div class="ss-modal-head">
            <div><strong style="font-size:17px">${BC.esc(state.modalSym)}</strong> <span class="muted">· Swing Trades, R:R Boxes &amp; SMC Layers</span></div>
            <div class="bc-controls">
              ${navHtml}
              <select class="bc-select" id="slModStrat" style="height:30px">${SW.STRATS.map(s => `<option value="${s.key}" ${state.modalStrat === s.key ? 'selected' : ''}>${BC.esc(s.name)}</option>`).join('')}</select>
              <select class="bc-select" id="slModExit" style="height:30px">${Object.values(SW.EXITS).map(x => `<option value="${x.key}" ${state.modalExit === x.key ? 'selected' : ''}>${BC.esc(x.name)}</option>`).join('')}</select>
              <button type="button" class="bc-btn sm primary" data-openchart="${BC.esc(state.modalSym)}">Terminal Chart ↗</button>
              <button type="button" class="bc-btn sm" id="slModClose" title="Close (Esc)">✕</button>
            </div>
          </div>
          <div class="ss-modal-body" style="margin-top:10px">
            <div class="bc-note info" style="margin-bottom:8px"><strong>Entry rule:</strong> ${BC.esc(modalStratMeta?.desc || 'See strategy rules.')} · <strong>Execution:</strong> backtest enters at <strong>next-day open</strong> after signal close.</div>
            ${planBanner}
            ${modalPlanHTML}
            ${svg}
            <div class="bc-panel-meta" style="margin:8px 0">Dashed lines = <strong>upcoming VCP plan</strong> (TRIG / STOP / 3R) · Solid boxes = <strong>PAST / OPEN historical trades</strong> (unfiltered per-symbol run; ignores 200-DMA market gate) · Shaded bands = FVG &amp; Order Blocks.</div>
            <div class="bc-table-wrap"><table class="bc-table compact">
              <thead><tr><th>Status</th><th>Entry</th><th>Exit / Mark</th><th>Reason</th><th class="num">Entry ₹</th><th class="num">Stop ₹</th><th class="num">Exit ₹</th><th class="num">Net %</th><th class="num">R</th></tr></thead>
              <tbody>${trades.slice(0, 15).map(t => `<tr><td><span class="bc-pill ${t.open ? 'info' : ''}">${t.open ? 'OPEN' : 'PAST'}</span></td><td>${t.d_in}</td><td>${t.d_out}</td><td>${BC.esc(t.reason)}</td><td class="num">${BC.fmt(t.entry, 2)}</td><td class="num">${BC.fmt(t.stop, 2)}</td><td class="num">${BC.fmt(t.exitPx, 2)}</td><td class="num ${BC.clsSign(t.net)}">${BC.fmtSigned(t.net, 1, '%')}</td><td class="num ${BC.clsSign(t.R)}">${BC.fmtSigned(t.R, 2, 'R')}</td></tr>`).join('') || '<tr><td colspan="9" class="muted" style="text-align:center;padding:12px">No signals in visible window.</td></tr>'}</tbody>
            </table></div>
          </div>
        </div></div>`;
      }

      const fmtRisk = (x, refPx) => {
        if (BC.finite(x?.risk_pct)) return BC.fmt(x.risk_pct, 1) + '%';
        if (BC.finite(x?.risk)) return BC.fmt(x.risk, 1) + '%';
        if (BC.finite(refPx) && refPx > 0 && BC.finite(x?.stop) && x.stop < refPx) return BC.fmt(((refPx - x.stop) / refPx) * 100, 1) + '%';
        return '—';
      };
      const alphaBadgeFor = (sym, swingEntered) => {
        const a = monSnap?.alphaMap?.get?.(String(sym || '').toUpperCase());
        if (!a) return '';
        if (swingEntered && a.entered) return '<span class="bc-pill pos em-both-pill">BOTH LABS</span> ';
        return '<span class="bc-pill info">In ALPHA</span> ';
      };

      const formingRows = res.forming.slice(0, 12).map(x => {
        const q = getLiveQ(x.sym);
        const cls = EM?.classifySwingItem ? EM.classifySwingItem(x, 'forming', res.lastDate, q) : null;
        const stMeta = cls && EM?.statusBadgeMeta ? EM.statusBadgeMeta(cls.status) : { label: 'Watch', cls: '' };
        const maxChase = BC.finite(x.trigger) ? x.trigger * 1.03 : NaN;
        const volTxt = BC.finite(x.vol_need) && x.vol_need > 0 ? (EM?.fmtVol ? EM.fmtVol(x.vol_need) : x.vol_need.toLocaleString('en-IN')) : '—';
        const qLbl = cls?.liveQuote ? (cls.liveQuote.eligible ? (cls.liveQuote.badgeLabel || 'Delayed') : (cls.liveQuote.badgeLabel || 'Stale')) : '';
        const qTs = cls?.liveQuote?.tsIso && EM?.fmtShortIst ? ` ${EM.fmtShortIst(cls.liveQuote.tsIso)}` : '';
        const bInfo = enrichSwingRow(x.sym, x, cls?.status || 'WATCH', x.trigger, x.stop, cls?.riskPct ?? x.risk_pct, cls?.liveQuote?.eligible ? cls.liveQuote.price : null);
        return `<button type="button" class="smr-wf-row em-swing-row${bInfo?.decision?.category === 'REJECTED' ? ' lb-card-blocked' : ''}" data-slsym="${BC.esc(x.sym)}" data-slstrat="vcp">
          <span class="smr-wf-sym">
            <div>${alphaBadgeFor(x.sym, !!cls?.entered)}<strong>${BC.esc(x.sym)}</strong> <span class="bc-pill ${stMeta.cls}">${BC.esc(stMeta.label)}</span></div>
            <div class="muted" style="font-size:9.8px">Trig ₹${BC.fmt(x.trigger, 1)} · Stop ₹${BC.fmt(x.stop, 1)} (${fmtRisk(x, x.trigger)}) · Chase ≤₹${BC.finite(maxChase) ? BC.fmt(maxChase, 1) : '—'}</div>
            <div class="muted" style="font-size:9.6px">Vol need &gt;1.3× (≈ ${BC.esc(volTxt)})${cls?.liveQuote && cls.liveQuote.canDisplay !== false ? ` · ${BC.esc(qLbl)} ₹${BC.fmt(cls.liveQuote.price, 1)}${BC.esc(qTs)}` : ''} · 3R ₹${BC.fmt(x.target, 0)}</div>
            ${bInfo?.badgesHtml || ''}
          </span>
          <span class="num ${cls?.status === 'LIVE_TRIGGER' ? 'bc-pos' : 'muted'}">${cls?.status === 'LIVE_TRIGGER' ? '≥ Trig' : x.dist_pct.toFixed(1) + '%'}</span>
        </button>`;
      }).join('');

      const signalRows = res.signals.slice(0, 8).map(x => {
        const q = getLiveQ(x.sym);
        const qChk = EM?.validateQuoteForTrigger && q ? EM.validateQuoteForTrigger(EM.normalizeQuote ? EM.normalizeQuote(q) : q, res.lastDate) : null;
        const qLbl = qChk ? (qChk.eligible ? (qChk.badgeLabel || 'Delayed') : (qChk.badgeLabel || 'Stale')) : 'Delayed';
        const qShow = q && (!qChk || qChk.canDisplay !== false);
        const volTxt = BC.finite(x.vol_need) && x.vol_need > 0 ? (EM?.fmtVol ? EM.fmtVol(x.vol_need) : x.vol_need.toLocaleString('en-IN')) : '—';
        const bInfo = enrichSwingRow(x.sym, x, 'ENTERED_NEW', x.trigger, x.stop, x.risk_pct ?? x.risk, qChk?.eligible ? q.price : null);
        return `<button type="button" class="smr-wf-row em-swing-row${bInfo?.decision?.category === 'REJECTED' ? ' lb-card-blocked' : ''}" data-slsym="${BC.esc(x.sym)}" data-slstrat="vcp">
          <span class="smr-wf-sym">
            <div>${alphaBadgeFor(x.sym, true)}<span class="bc-pill pos">NEW</span> <strong>${BC.esc(x.sym)}</strong> <span class="muted">RS63 ${BC.fmtSigned(x.rs63, 0, '')}</span></div>
            <div class="muted" style="font-size:9.8px">Fill next open · Trig ₹${BC.fmt(x.trigger, 1)} · Stop ₹${BC.fmt(x.stop, 1)} (${fmtRisk(x, x.trigger)}) · 3R ₹${BC.fmt(x.target, 0)}</div>
            <div class="muted" style="font-size:9.6px">VCP breakout &gt;1.3× vol (≈ ${BC.esc(volTxt)})${qShow ? ` · ${BC.esc(qLbl)} ₹${BC.fmt(q.price, 1)}` : ''}</div>
            ${bInfo?.badgesHtml || ''}
          </span>
          <span class="num">₹${BC.fmt(x.trigger, 1)}</span>
        </button>`;
      }).join('');

      const openRows = res.openTrades.slice(0, 8).map(t => `<button type="button" class="smr-wf-row em-swing-row" data-slsym="${BC.esc(t.sym)}" data-slstrat="vcp">
        <span class="smr-wf-sym">
          <div>${alphaBadgeFor(t.sym, true)}<strong>${BC.esc(t.sym)}</strong> <span class="muted">Entered ${BC.esc(t.d_in)}</span></div>
          <div class="muted" style="font-size:9.8px">${BC.finite(t.entry) ? `Entry ₹${BC.fmt(t.entry, 1)} · ` : ''}${BC.finite(t.stop) ? `Stop ₹${BC.fmt(t.stop, 1)} · ` : ''}${BC.finite(t.target) ? `3R ₹${BC.fmt(t.target, 0)} · ` : ''}${t.days}d held</div>
        </span>
        <span class="num ${BC.clsSign(t.net)}">${BC.fmtSigned(t.net, 1, '%')}</span>
      </button>`).join('');

      const swingRiskHTML = LB?.renderRiskDashboardHTML && effRegime
        ? LB.renderRiskDashboardHTML(effRegime, { id: 'swingRiskDashboard', lab: 'SWING', posSourceLabel: 'Simulated book' })
        : '';
      const monitorHTML = EM?.renderMonitorPanel ? EM.renderMonitorPanel({ id: 'swingEntryMonitor' }) : '';
      const swingPreTrade = EM?.renderPreTradePanel && EM?.getPreTradeQueues
        ? EM.renderPreTradePanel('SWING', EM.getPreTradeQueues(res, { swingEffectiveRegime: effRegime }).swing, {
          id: 'swingPreTrade',
          enrichRow: r => enrichSwingRow(r.symbol, r, r.rawStatus || r.status, r.pivot, r.stop, r.riskPct, r.liveQuote?.price ?? null),
        })
        : '';
      const mktPillCls = !mktUpKnown ? 'warn' : (mktUpFlag ? 'pos' : 'neg');
      const mktPillTxt = !mktUpKnown ? 'DATA UNAVAILABLE (needs ≥200 sess)' : (mktUpFlag ? 'ON (> 200 DMA proxy)' : 'OFF (≤ 200 DMA proxy)');
      const slotKpiTxt = Number.isFinite(res.simOpenCount)
        ? `${res.simOpenCount}/${effRegime?.maxSlots ?? '—'} sim slots`
        : `${res.openTrades.length} raw open`;

      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head">
          <div>
            <div class="bc-eyebrow">Swing Lab · Tactical 2–6W Execution Brain · ${snap.isDemo ? 'Sample Universe' : BC.esc(res.lastDate || 'EOD')}</div>
            <h1>Swing Execution &amp; VCP Radar</h1>
            <p class="bc-sub">Long-only CNC delivery backtest across ${res.symbolsScanned} stocks (${res.totalTrades.toLocaleString('en-IN')} simulated trades, ~${res.costPct.toFixed(2)}% round-trip Indian delivery costs including STT, stamp, GST, DP ₹15.93 &amp; slippage) with live bulk/block, delivery, results-blackout &amp; trap checks. <strong>Simulated paper decisions only — no real broker orders.</strong></p>
          </div>
          <div class="bc-head-actions">
            <a href="./paper/" target="_blank" rel="noopener noreferrer" class="bc-btn">Private paper trades</a>
            <span class="bc-pill ${mktPillCls}">Market Filter: ${BC.esc(mktPillTxt)}</span>
          </div>
        </div>

        ${swingRiskHTML}
        <div class="bc-note warn" style="margin-bottom:12px">
          <strong>Survivorship &amp; honesty notice:</strong> Running on today's loaded stock universe creates survivorship bias. Historical backtests are not promises. Uses equal-weight active universe &gt; 200-DMA as market regime proxy when official Nifty 50 daily bars are absent.
        </div>

        ${monitorHTML}

        <div class="bc-kpis">
          <div class="bc-kpi"><small>Strategies Tested</small><strong>${res.totalStrategies}</strong><span>${res.workingCount} shadow-qualified</span></div>
          <div class="bc-kpi"><small>${isSubYr ? 'Active Period Return' : 'Active Combo CAGR'}</small><strong class="${BC.clsSign(isSubYr ? pfM.periodRetPct : pfM.cagr)}">${isSubYr ? BC.fmtSigned(pfM.periodRetPct, 2, '%') : BC.fmtSigned(pfM.cagr, 1, '%')}</strong><span>${isSubYr ? `EW ${BC.fmtSigned(pfM.benchRetPct, 2, '%')} · ${pfM.days || 0} sess (no ann.)` : `Unfiltered ${BC.fmtSigned(pfU.metrics?.cagr, 1, '%')}`}</span></div>
          <div class="bc-kpi"><small>Max Drawdown</small><strong class="bc-neg">${BC.fmt(pfM.maxDD, 2)}%</strong><span>Sharpe ${BC.fmt(pfM.sharpe, 2)} · ${BC.finite(pfM.finalEq) ? 'Eq ₹' + Math.round(pfM.finalEq).toLocaleString('en-IN') : 'Eq —'}</span></div>
          <div class="bc-kpi"><small>Portfolio Fills</small><strong>${pfM.trades ?? 0}</strong><span>${pfM.closedTrades ?? 0} closed (${BC.finite(pfM.winPct) ? BC.fmt(pfM.winPct, 1) + '% win' : '—'}) · ${pfM.openCount ?? 0} open</span></div>
          <div class="bc-kpi"><small>VCP Forming / Signal</small><strong class="bc-pos">${res.forming.length} / ${res.signals.length}</strong><span>${BC.esc(slotKpiTxt)}</span></div>
        </div>

        <section class="bc-panel">
          <div class="bc-panel-head">
            <div><h2>Portfolio Equity Curve — ${BC.esc(activeLabel)}</h2><span class="bc-panel-meta">${BC.esc(activeStratMeta?.desc || '')} · ${pfM.startDate ? `${BC.esc(pfM.startDate)} → ${BC.esc(pfM.endDate)} (${pfM.days} sessions)` : '₹10L starting capital'} · historical backtest max 10 slots · exits before entries · grey bands = cash regime${BC.finite(pfM.totalFees) ? ` · Fees ₹${Math.round(pfM.totalFees).toLocaleString('en-IN')}` : ''}${activeBoardRow?.validationStatus ? ` · Gate: ${BC.esc(activeBoardRow.validationStatus)}` : ''}</span></div>
            ${!isOperationalCombo ? `<span class="bc-pill warn">Viewing ${BC.esc(activeLabel)} · Book below uses ${BC.esc(res.simCombo)}</span>` : ''}
          </div>
          ${equitySVG(pfF, pfU)}
          ${isSubYr ? `<div class="bc-note warn" style="margin-top:8px"><strong>Sub-year window (${pfM.days || 0} sessions &lt; 252):</strong> Annualized CAGR headline suppressed to avoid misleading extrapolation. Period return is ${BC.fmtSigned(pfM.periodRetPct, 2, '%')} vs equal-weight universe ${BC.fmtSigned(pfM.benchRetPct, 2, '%')} (excess ${BC.fmtSigned(pfM.excessRetPct, 2, ' pp')}).</div>` : ''}
        </section>

        ${res.funnel || res.lossBreakdown || res.earlyFailComparison ? `<section class="bc-panel">
          <div class="bc-panel-head"><h2>Research Diagnostics — Funnel, Losses &amp; Early-Fail VCP Experiment</h2><span class="bc-panel-meta">Fixed ${BC.esc(res.simCombo)} baseline · anomalies flagged, not deleted · stop-first collision rule</span></div>
          <div class="bc-grid-3">
            ${res.funnel ? `<div class="sl-prof-card"><h3>Decision Funnel</h3>
              <div class="sl-prof-row"><span>Liquid universe</span><strong>${res.funnel.universe}</strong></div>
              <div class="sl-prof-row"><span>Forming / Triggered</span><strong>${res.funnel.forming} / ${res.funnel.triggered}</strong></div>
              <div class="sl-prof-row"><span>Raw setups (closed/open)</span><strong>${res.funnel.rawComboTotal} (${res.funnel.rawClosed}/${res.funnel.rawOpen})</strong></div>
              <div class="sl-prof-row"><span>Blocked (Regime / Sector / Slot)</span><strong>${res.funnel.blockedRegime} / ${res.funnel.blockedSector} / ${res.funnel.blockedSlotOrCash}</strong></div>
              <div class="sl-prof-row"><span>Portfolio fills (closed/open)</span><strong>${res.funnel.filled} (${res.funnel.closedFills}/${res.funnel.openFills})</strong></div>
            </div>` : ''}
            ${res.lossBreakdown ? `<div class="sl-prof-card"><h3>Loss Breakdown (Closed Raw)</h3>
              ${(res.lossBreakdown.byReason || []).slice(0, 5).map(x => `<div class="sl-prof-row"><span>${BC.esc(x.label)} <small class="muted">(${x.n})</small></span><strong class="num ${BC.clsSign(x.avgNet)}">${BC.fmtSigned(x.avgNet, 2, '%')}</strong></div>`).join('') || '<div class="muted">No closed trades yet.</div>'}
              <div class="td-meta" style="margin-top:6px">Anomalies flagged: ${res.lossBreakdown.anomalyCount || 0} · Stop+Target collisions: ${res.lossBreakdown.collisionCount || 0}</div>
            </div>` : ''}
            ${res.earlyFailComparison ? `<div class="sl-prof-card"><h3>VCP Exit: 3R/40D vs Early-Fail 3D</h3>
              <div class="sl-prof-row"><span>Paired entries</span><strong>${res.earlyFailComparison.nPairs}</strong></div>
              <div class="sl-prof-row"><span>Early Fail 3D exits</span><strong>${res.earlyFailComparison.earlyExits}</strong></div>
              <div class="sl-prof-row"><span>Recovered to 3R</span><strong>${res.earlyFailComparison.recoveredTo3R}</strong></div>
              <div class="sl-prof-row"><span>Tail losses avoided</span><strong>${res.earlyFailComparison.tailLossesAvoided}</strong></div>
              <div class="sl-prof-row"><span>Avg ΔR (EF3 − ctrl)</span><strong class="num ${BC.clsSign(res.earlyFailComparison.avgDeltaR)}">${res.earlyFailComparison.avgDeltaR != null ? BC.fmtSigned(res.earlyFailComparison.avgDeltaR, 2, 'R') : '—'}</strong></div>
              <div class="td-meta" style="margin-top:6px">Status: <strong>${BC.esc(res.earlyFailComparison.status)}</strong></div>
            </div>` : ''}
          </div>
        </section>` : ''}

        ${swingPreTrade}

        <div class="bc-grid-3">
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>VCP Setup Ready</h2><span class="bc-panel-meta">Break 10D high &gt;1.3× vol</span></div>
            <div class="smr-wf">${formingRows || `<div class="bc-note info"><strong>No eligible entries.</strong> Unlock condition: ${BC.esc(!mktUpKnown ? '≥200 sessions of market proxy history' : (mktUpFlag === false ? 'market proxy closes above 200-DMA' : (swingSlotsFree === 0 ? (effRegime?.capacityState?.reason || 'an exit frees a portfolio slot') : 'stock tightens ≤10% 10D range within 8% of 52W high')))}.</div>`}</div>
          </section>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Signals &amp; Raw Open Trades</h2><span class="bc-panel-meta">Historical strategy runs (not sim holdings) · 3R / 40d</span></div>
            <div class="smr-wf">
              ${signalRows}
              ${openRows || (!res.signals.length ? `<div class="bc-note info"><strong>No eligible entries.</strong> Unlock condition: prior-close VCP breakout above 10D high on &gt;1.3× 50D avg vol${mktUpFlag === false ? ' with market proxy &gt; 200-DMA' : ''}.</div>` : '')}
            </div>
          </section>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Where Rules Worked Best</h2><span class="bc-panel-meta">Click to inspect R:R</span></div>
            <div class="smr-wf">${res.bestStocks.slice(0, 12).map(x => `<button type="button" class="smr-wf-row" data-slsym="${BC.esc(x.sym)}" data-slstrat="${BC.esc(sk)}">
              <span class="smr-wf-sym">${BC.esc(x.sym)} <span class="muted">(${x.n})</span></span>
              <span class="muted">${BC.fmt(x.win, 0)}% win</span>
              <span class="num ${BC.clsSign(x.avg)}">${BC.fmtSigned(x.avg, 1, '%')}</span>
            </button>`).join('') || '<div class="bc-panel-meta">Run on full EOD history for symbol-level stats.</div>'}</div>
          </section>
        </div>

        ${res.profiles.length ? `<section class="bc-panel">
          <div class="bc-panel-head"><h2>What Kind of Stocks It Worked In (5 Dimensions)</h2><span class="bc-panel-meta">Avg net % per trade after delivery costs</span></div>
          <div class="sl-prof-grid">
            ${res.profiles.map(dim => `<div class="sl-prof-card">
              <h3>${BC.esc(dim.name)}</h3>
              ${dim.rows.slice(0, 6).map(r => `<div class="sl-prof-row">
                <span title="${BC.esc(r.label)}">${BC.esc(r.label)} <small class="muted">(${r.n})</small></span>
                <span class="sl-prof-bar"><i class="${r.avgNet >= 0 ? 'pos' : 'neg'}" style="width:${Math.min(100, Math.abs(r.avgNet) * 8).toFixed(0)}%"></i></span>
                <strong class="num ${BC.clsSign(r.avgNet)}">${BC.fmtSigned(r.avgNet, 1, '%')}</strong>
              </div>`).join('')}
            </div>`).join('')}
          </div>
        </section>` : ''}

        ${(() => {
          const RC = window.BCResearchCentre;
          if (!RC?.benchmarkAllStrategies || !RC?.runFilterAblation) return '';
          const univ = [];
          for (const st of (snap.active || []).slice(0, 120)) {
            if (st.excluded) continue;
            const b = snap.series(st.symbol);
            if (Array.isArray(b) && b.length >= 75) {
              univ.push({ symbol: st.symbol, sector: st.sector || st.industry || '', bars: b });
            }
          }
          if (univ.length < 15) return '<section class="bc-panel"><div class="bc-note">Sync ≥ 15 equities with 75+ sessions to unlock Phase 12 Strategy Research Centre &amp; Filter Ablation.</div></section>';
          const mcRc = BC.getMcSnapshot?.();
          const lfRc = BC.getLiveFundamentals?.();
          const eaStatus = new Map();
          if (window.BCEarnings?.analyzeCompany && (mcRc || lfRc)) {
            for (const u of univ) {
              const ea = window.BCEarnings.analyzeCompany(u.symbol, { mc: mcRc, liveFundamentals: lfRc });
              eaStatus.set(u.symbol, !!(ea && (ea.growth?.revYoy >= 12 || ea.growth?.epsYoy >= 15 || ea.acceleration?.earningsTurnaround) && ea.highSeverityCount === 0));
            }
          }
          const bench = RC.benchmarkAllStrategies(univ, { eaStatusBySym: eaStatus.size ? eaStatus : null });
          const abl = RC.runFilterAblation(univ, { eaStatusBySym: eaStatus.size ? eaStatus : null });
          return `<section class="bc-panel" style="margin-bottom:12px">
            <div class="bc-panel-head">
              <div>
                <h2>Phase 12: Unified Strategy Research Centre (13 Strategies)</h2>
                <span class="bc-panel-meta">Next-open execution, Indian statutory costs + 20bps slip, circuit/illiquid skips, chronological Val (${BC.esc(bench.splitInfo.valStart)}) &amp; Test (${BC.esc(bench.splitInfo.testStart)}) splits</span>
              </div>
              <span class="bc-pill warn">Survivorship Bias Disclosed (${bench.splitInfo.universeCount} active symbols)</span>
            </div>
            <div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Strategy</th><th class="num">Signals (Exec)</th><th class="num">Win%</th><th class="num">Avg / Med Net%</th><th class="num">Exp R</th><th class="num">PF</th><th class="num">MaxDD</th><th class="num">Sharpe / Sortino</th><th class="num">Test OOS Exp</th></tr></thead>
              <tbody>${bench.results.map(r => {
                const s = r.full;
                return `<tr>
                  <td><strong>${BC.esc(r.name)}</strong><div class="muted" style="font-size:10px">${BC.esc(r.pointInTimeWarning)}</div></td>
                  <td class="num">${s.signalsCount} (${s.executableTrades})</td>
                  <td class="num">${s.winRatePct != null ? s.winRatePct + '%' : '—'}</td>
                  <td class="num ${BC.clsSign(s.avgRetPct)}">${s.avgRetPct != null ? BC.fmtSigned(s.avgRetPct, 2, '%') : '—'} / ${s.medianRetPct != null ? BC.fmtSigned(s.medianRetPct, 2, '%') : '—'}</td>
                  <td class="num ${BC.clsSign(s.expectancyR)}"><strong>${s.expectancyR != null ? BC.fmtSigned(s.expectancyR, 2, 'R') : '—'}</strong></td>
                  <td class="num">${s.profitFactor === Infinity ? '∞' : (s.profitFactor ?? '—')}</td>
                  <td class="num bc-neg">${s.maxDrawdownPct != null ? s.maxDrawdownPct + '%' : '—'}</td>
                  <td class="num">${s.sharpeRatio ?? 'n/a'} / ${s.sortinoRatio ?? 'n/a'}</td>
                  <td class="num ${BC.clsSign(r.test?.expectancyR)}">${r.test?.executableTrades >= 5 && r.test?.expectancyR != null ? `${BC.fmtSigned(r.test.expectancyR, 2, 'R')} (n=${r.test.executableTrades})` : `<span class="muted">Low n (${r.test?.executableTrades || 0})</span>`}</td>
                </tr>`;
              }).join('')}</tbody>
            </table></div>
          </section>

          <section class="bc-panel" style="margin-bottom:12px">
            <div class="bc-panel-head">
              <div>
                <h2>Phase 12A: Incremental Filter Value &amp; Leave-One-Out Ablation</h2>
                <span class="bc-panel-meta">Tests whether each filter earns its place vs unchanged Strategy A baseline · OOS from ${BC.esc(abl.oosCutoffDate)}</span>
              </div>
            </div>
            <div class="bc-grid-2">
              <div class="bc-table-wrap"><table class="bc-table">
                <thead><tr><th>Incremental Ladder (A → F)</th><th class="num">Trades</th><th class="num">Win%</th><th class="num">Exp R</th><th class="num">Net%</th><th class="num">MaxDD</th><th class="num">Missed Win</th></tr></thead>
                <tbody>${abl.ladder.map(l => `<tr>
                  <td><strong>${BC.esc(l.label)}</strong></td>
                  <td class="num">${l.full.executableTrades}</td>
                  <td class="num">${l.full.winRatePct ?? '—'}%</td>
                  <td class="num ${BC.clsSign(l.full.expectancyR)}">${l.full.expectancyR != null ? BC.fmtSigned(l.full.expectancyR, 2, 'R') : '—'}</td>
                  <td class="num ${BC.clsSign(l.full.netProfitabilityPct)}">${l.full.netProfitabilityPct != null ? BC.fmtSigned(l.full.netProfitabilityPct, 1, '%') : '—'}</td>
                  <td class="num bc-neg">${l.full.maxDrawdownPct ?? '—'}%</td>
                  <td class="num muted">${l.missedProfitableOpportunities}</td>
                </tr>`).join('')}</tbody>
              </table></div>
              <div class="bc-table-wrap"><table class="bc-table">
                <thead><tr><th>Leave-One-Out (F minus Filter)</th><th class="num">Exp Δ</th><th class="num">DD Cut</th><th>Verdict</th></tr></thead>
                <tbody>${abl.ablation.map(a => `<tr>
                  <td><strong>− ${BC.esc(a.removedFilter)}</strong></td>
                  <td class="num ${BC.clsSign(a.expectancyContributionR)}">${a.expectancyContributionR != null ? BC.fmtSigned(a.expectancyContributionR, 2, 'R') : '—'}</td>
                  <td class="num ${BC.clsSign(a.drawdownReductionPct)}">${a.drawdownReductionPct != null ? BC.fmtSigned(a.drawdownReductionPct, 1, '%') : '—'}</td>
                  <td><span class="bc-pill ${a.verdict.startsWith('EARNED') ? 'pos' : 'warn'}">${BC.esc(a.verdict)}</span></td>
                </tr>`).join('')}</tbody>
              </table></div>
            </div>
          </section>`;
        })()}

        <section class="bc-panel">
          <div class="bc-panel-head">
            <div><h2>23-Strategy Swing Leaderboard (${filteredBoard.length})</h2><span class="bc-panel-meta">Click any row to simulate its portfolio equity curve · Entries fill next-day open · IS/OOS cut: ${BC.esc(res.cutDate)}</span></div>
            <div class="ss-seg">
              <button type="button" class="${state.kindFilter === 'all' ? 'active' : ''}" data-slkind="all">All</button>
              <button type="button" class="${state.kindFilter === 'trend' ? 'active' : ''}" data-slkind="trend">Trend</button>
              <button type="button" class="${state.kindFilter === 'mr' ? 'active' : ''}" data-slkind="mr">Mean-Rev</button>
            </div>
          </div>
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr>
                <th data-slsort="stratName">Strategy / Entry Rule${arrow('stratName')}</th>
                <th>Exit</th><th>Type</th>
                <th class="num" data-slsort="n">Trades (C/O)${arrow('n')}</th>
                <th class="num" data-slsort="winPct">Win%${arrow('winPct')}</th>
                <th class="num" data-slsort="net">Avg Net%${arrow('net')}</th>
                <th class="num" data-slsort="avgR">Avg R${arrow('avgR')}</th>
                <th class="num" data-slsort="days">Days${arrow('days')}</th>
                <th class="num" data-slsort="excess">Excess%${arrow('excess')}</th>
                <th class="num" data-slsort="isNet">IS Net${arrow('isNet')}</th>
                <th class="num" data-slsort="oosNet">OOS Net${arrow('oosNet')}</th>
                <th class="num" data-slsort="oosNet2x">OOS 2×${arrow('oosNet2x')}</th>
                <th>Gate</th>
                <th>Years</th>
              </tr></thead>
              <tbody>${filteredBoard.slice(0, 60).map(r => {
                const desc = stratMetaByKey.get(r.stratKey)?.desc || '';
                const vSt = r.validationStatus || (r.working ? 'Shadow test' : 'Insufficient evidence');
                const vCls = vSt === 'Ready for review' || vSt === 'Shadow test' ? 'pos' : (vSt === 'Rejected' ? 'neg' : 'warn');
                const cCnt = BC.finite(r.closedCount) ? r.closedCount : r.n;
                const oCnt = BC.finite(r.openCount) ? r.openCount : 0;
                return `<tr class="ss-click-row ${r.key === activeCombo ? 'is-selected' : ''}" data-slcombo="${BC.esc(r.key)}" title="${BC.esc(desc)}">
                <td><strong>${BC.esc(r.stratName)}</strong>${desc ? `<div class="muted" style="font-size:9.8px;font-weight:400;max-width:300px;white-space:normal">${BC.esc(desc)}</div>` : ''}</td>
                <td class="muted smr-nowrap">${BC.esc(r.exitName)}</td>
                <td><span class="bc-pill">${r.kind === 'mr' ? 'MR' : 'Trend'}</span></td>
                <td class="num">${r.n}${oCnt ? `<div class="muted" style="font-size:9px">${cCnt}/${oCnt}</div>` : ''}</td>
                <td class="num">${BC.finite(r.winPct) ? r.winPct.toFixed(1) + '%' : '—'}</td>
                <td class="num ${BC.clsSign(r.net)}">${BC.finite(r.net) ? BC.fmtSigned(r.net, 2, '%') : '—'}</td>
                <td class="num ${BC.clsSign(r.avgR)}">${BC.finite(r.avgR) ? BC.fmtSigned(r.avgR, 2, 'R') : '—'}</td>
                <td class="num">${BC.finite(r.days) ? r.days.toFixed(1) : '—'}</td>
                <td class="num ${BC.clsSign(r.excess)}"><strong>${BC.finite(r.excess) ? BC.fmtSigned(r.excess, 2, '%') : '—'}</strong></td>
                <td class="num ${BC.clsSign(r.isNet)}">${BC.finite(r.isNet) ? BC.fmtSigned(r.isNet, 2, '%') : '—'}</td>
                <td class="num ${BC.clsSign(r.oosNet)}">${BC.finite(r.oosNet) ? BC.fmtSigned(r.oosNet, 2, '%') : '—'}</td>
                <td class="num ${BC.clsSign(r.oosNet2x)}">${BC.finite(r.oosNet2x) ? BC.fmtSigned(r.oosNet2x, 2, '%') : '—'}</td>
                <td><span class="bc-pill ${vCls}">${BC.esc(vSt)}</span></td>
                <td class="smr-nowrap">${r.years.map(y => `<span class="sl-yr ${y.avg >= 0 ? 'pos' : 'neg'}" title="${y.y}: ${y.avg.toFixed(1)}% (${y.n})">${y.y.slice(2)}</span>`).join('')}</td>
              </tr>`;
              }).join('')}</tbody>
            </table>
          </div>
        </section>
        ${modalHTML}
      </div>`;

      EM?.bindMonitorPanel?.(host, () => render(host), symbol => {
        state.modalSym = symbol;
        state.modalStrat = 'vcp';
        render(host);
      });
      host.querySelectorAll('[data-slkind]').forEach(b => b.onclick = () => { state.kindFilter = b.dataset.slkind; render(host); });
      host.querySelectorAll('[data-slsort]').forEach(th => th.onclick = () => {
        const k = th.dataset.slsort;
        if (state.sortKey === k) state.sortDir *= -1; else { state.sortKey = k; state.sortDir = k === 'stratName' ? 1 : -1; }
        render(host);
      });
      host.querySelectorAll('[data-slcombo]').forEach(el => el.onclick = () => {
        state.userSelectedCombo = true;
        state.selectedCombo = el.dataset.slcombo;
        render(host);
      });
      host.querySelectorAll('[data-slsym]').forEach(el => el.onclick = () => {
        const container = el.closest('.em-pt-list, .smr-wf, #swingEntryMonitor');
        if (container) {
          const syms = [...new Set([...container.querySelectorAll('[data-slsym]')].map(n => n.dataset.slsym).filter(Boolean))];
          state.modalList = syms;
          const headTxt = el.closest('section, .em-pt-group')?.querySelector('h2, h3')?.textContent || '';
          state.modalListLabel = headTxt.replace(/\s+\d+$/, '').trim().slice(0, 22);
        } else {
          state.modalList = [...new Set([...res.forming.map(x => x.sym), ...res.signals.map(x => x.sym), ...res.openTrades.map(x => x.sym)].filter(Boolean))];
          state.modalListLabel = 'VCP';
        }
        state.modalSym = el.dataset.slsym;
        state.modalStrat = el.dataset.slstrat || 'vcp';
        render(host);
      });
      host.querySelector('#slModPrev')?.addEventListener('click', () => stepModal(-1));
      host.querySelector('#slModNext')?.addEventListener('click', () => stepModal(1));
      host.querySelector('#slModClose')?.addEventListener('click', () => { state.modalSym = ''; render(host); });
      host.querySelector('#slModalBg')?.addEventListener('click', e => { if (e.target.id === 'slModalBg') { state.modalSym = ''; render(host); } });
      host.querySelector('#slModStrat')?.addEventListener('change', e => { state.modalStrat = e.target.value; render(host); });
      host.querySelector('#slModExit')?.addEventListener('change', e => { state.modalExit = e.target.value; render(host); });
      host.querySelectorAll('[data-openchart]').forEach(b => b.onclick = () => BC.openStock(b.dataset.openchart, { targetRoute: 'scan', forceChart: true, originRoute: 'swinglab', originTitle: 'Swing Lab' }));
    } finally {
      isRendering = false;
    }
  }

  BC.register('swinglab', { render, title: 'Swing Lab (23 Strategies)' });
})();
