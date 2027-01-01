/* Suite 8: Integrated Project ALPHA Research Lab View (#alpha) inside unified T1 site */
(() => {
  'use strict';
  const BC = window.BC;
  let cachedReport = null;
  let cachedHealth = null;
  let cachedPicks = null;
  let cachedAnalogues = null;
  let picksError = '';
  let loadError = '';
  let loading = false;
  let listenerBound = false;
  let activeHost = null;

  function adoptMonitorPicks() {
    const p = window.BCEntryMonitor?.getPicksPayload?.();
    if (!p || p.schema !== 2) return false;
    const changed = p !== cachedPicks;
    cachedPicks = p;
    picksError = '';
    if (changed) window.BCRegime?.setPrimaryFromPicks?.(p);
    return changed;
  }

  function ensureMonitorListener() {
    if (listenerBound || typeof window === 'undefined') return;
    listenerBound = true;
    const rerender = () => {
      adoptMonitorPicks();
      if (activeHost && window.BCHub?.current?.() === 'alpha') render(activeHost);
    };
    window.addEventListener('bc-entry-monitor-updated', rerender);
    window.addEventListener('bc-lab-brain-ready', rerender);
  }

  async function ensureReport(host) {
    activeHost = host;
    ensureMonitorListener();
    window.BCLabBrain?.ensureLoaded?.();
    if (cachedReport || loading) return;
    loading = true;
    try {
      const [rRes, hRes, pRes, aRes] = await Promise.allSettled([
        fetch('./alpha/reports/discovery_summary.json', { cache: 'no-store' }),
        fetch('./alpha/reports/data_health.json', { cache: 'no-store' }),
        fetch('./data/daily_picks.json', { cache: 'no-store' }),
        fetch('./alpha/reports/analogues_index.json', { cache: 'no-store' }),
      ]);
      if (rRes.status === 'fulfilled' && rRes.value.ok) {
        try {
          cachedReport = await rRes.value.json();
          loadError = '';
        } catch { loadError = 'Invalid report JSON'; }
      } else {
        loadError = rRes.status === 'fulfilled' ? ('HTTP ' + rRes.value.status) : (rRes.reason?.message || 'Unavailable');
      }
      if (hRes.status === 'fulfilled' && hRes.value.ok) {
        try { cachedHealth = await hRes.value.json(); } catch {}
      }
      if (pRes.status === 'fulfilled' && pRes.value.ok) {
        let p = null; try { p = await pRes.value.json(); } catch { picksError = 'Invalid daily_picks JSON'; }
        if (p && p.schema === 2) {
          cachedPicks = p;
          if (!window.BCEntryMonitor?.getPicksPayload?.()) window.BCEntryMonitor?.setPicksPayload?.(p);
          if (!adoptMonitorPicks()) window.BCRegime?.setPrimaryFromPicks?.(cachedPicks);
          window.BCEntryMonitor?.refresh?.(false);
          picksError = '';
        } else picksError = 'Unsupported daily discovery data format';
      } else {
        picksError = pRes.status === 'fulfilled' ? ('HTTP ' + pRes.value.status) : (pRes.reason?.message || 'Unavailable');
      }
      if (aRes.status === 'fulfilled' && aRes.value.ok) {
        try { cachedAnalogues = await aRes.value.json(); } catch {}
      }
    } finally {
      adoptMonitorPicks();
      loading = false;
      if (window.BCHub?.current() === 'alpha') render(host);
    }
  }

  function render(host) {
    activeHost = host;
    ensureMonitorListener();
    if (!cachedReport && !loadError) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA · 2013–2023 Empirical Lab</div><h1>ALPHA · Multibagger Discovery</h1></div></div>
        <div class="bc-empty">Loading verified aggregate report &amp; Data Health gates…</div>
      </div>`;
      ensureReport(host);
      return;
    }

    const headerActions = `
      <div class="bc-head-actions">
        <a href="./paper/" target="_blank" rel="noopener noreferrer" class="bc-btn">Private paper trades</a>
        <button class="bc-btn" id="bcOpenEdgeLab">Open Edge Lab (Loaded Prices)</button>
      </div>`;

    if (loadError || !cachedReport) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA</div><h1>ALPHA · Multibagger Discovery</h1></div>${headerActions}</div>
        <div class="bc-note warn">Aggregate report (<code>./alpha/reports/discovery_summary.json</code>) could not be loaded (${BC.esc(loadError)}). You can still open the browser Edge Lab on loaded prices.</div>
      </div>`;
      host.querySelector('#bcOpenEdgeLab')?.addEventListener('click', () => document.getElementById('labBtn')?.click());
      return;
    }

    const d = cachedReport;
    const h = cachedHealth;
    const p = cachedPicks;
    const EM = window.BCEntryMonitor;
    const LB = window.BCLabBrain;
    LB?.ensureLoaded?.();
    const brainCtx = LB?.getContext ? LB.getContext(p) : null;
    const weather = brainCtx?.weather || null;
    const alphaPaperState = EM?.getAlphaPaper ? EM.getAlphaPaper() : { open: [], pending: [], skipped: [] };
    const alphaOpenCount = (alphaPaperState.open?.length || 0) + (alphaPaperState.pending?.length || 0);
    const alphaOpenExposureRs = (alphaPaperState.open || []).some(o => BC.finite(o?.positionVal))
      ? (alphaPaperState.open || []).reduce((s, o) => s + (BC.finite(o?.positionVal) ? Number(o.positionVal) : 0), 0)
      : null;
    const alphaEffRegime = LB?.resolveEffectiveRegime
      ? LB.resolveEffectiveRegime(weather, { capital: 1000000, openCount: alphaOpenCount, openExposureRs: alphaOpenExposureRs })
      : null;
    const alphaSlotsFree = alphaEffRegime
      ? alphaEffRegime.effectiveSlotsFree
      : (weather?.maxSlots > 0 ? Math.max(0, weather.maxSlots - alphaOpenCount) : 0);
    const enrichAlphaRow = (sym, rawPick, status, pivot, stop, riskPct, livePx) => {
      if (!LB?.enrichStock || !LB?.evaluateAutoTradeDecision || !brainCtx) return null;
      const enriched = LB.enrichStock(sym, {
        sector: rawPick?.sector || '',
        setup: rawPick?.primary_setup || rawPick?.setup || '',
        deliv20: rawPick?.deliv20_pct,
        delivDelta: rawPick?.deliv_delta_pp,
        turnCr: rawPick?.aturn20_cr,
        riskPct,
        pivot,
        stop,
        close: rawPick?.close,
        livePx,
        asOf: p?.session_date || '',
      }, brainCtx);
      const alreadyOpen = (alphaPaperState.open || []).some(o => o.symbol === sym);
      const sectorOpenCount = enriched?.sector
        ? (alphaPaperState.open || []).filter(o => o.sector && o.sector === enriched.sector).length
        : 0;
      const decision = LB.evaluateAutoTradeDecision(
        { lab: 'ALPHA', status, originalPivot: pivot, execPx: livePx ?? pivot ?? rawPick?.close, stop, close: rawPick?.close, riskPct, rsPct: rawPick?.rs_pct ?? rawPick?.rs ?? null, setup: rawPick?.primary_setup || rawPick?.setup || '', sector: enriched?.sector || rawPick?.sector || '', alreadyOpen },
        enriched,
        weather,
        { effectiveRegime: alphaEffRegime, openCount: alphaOpenCount, slotsFree: alphaSlotsFree, sectorOpenCount, openExposureRs: alphaOpenExposureRs }
      );
      const thesis = LB.buildStockThesis
        ? LB.buildStockThesis(sym, { setup: rawPick?.primary_setup || rawPick?.setup || '', pivot, stop, close: rawPick?.close, riskPct }, enriched, decision, weather, brainCtx.analogues || cachedAnalogues)
        : null;
      return {
        enriched,
        decision,
        thesis,
        badgesHtml: LB.renderBrainBadgesHTML(enriched, decision),
        thesisHtml: thesis && LB.renderThesisBlockHTML ? LB.renderThesisBlockHTML(thesis, { compact: true }) : '',
      };
    };
    const monSnap = EM?.getSnapshot?.() || null;
    const crossLab = LB?.computeCrossLabBrief ? LB.computeCrossLabBrief(monSnap, brainCtx) : null;
    const analystBriefHTML = LB?.renderAnalystBriefHTML && brainCtx?.brief ? LB.renderAnalystBriefHTML(brainCtx.brief, crossLab, { id: 'alphaAnalystBrief' }) : '';
    const confluence = p?.high_confluence?.picks || [];
    const emerging = p?.emerging_before_breakout || [];
    const invalidated = p?.recently_invalidated || [];
    const candidateRows = confluence.length ? confluence : (p?.technical_alpha?.picks || []);
    const candidateSymbols = candidateRows.map(x => x.symbol).filter(Boolean);
    // Both entry points use the same complete EOD screen. Alpha adds any
    // same-session SMC observations from its smaller liquid universe.
    const snap = BC.snapshot();
    const boData = window.BCThreeBO.read(snap, host, 'alpha', render);
    const bo = boData.report;
    const boRows = (bo?.rows || []).filter(x => {
      const stock = snap.metricsMap.get(x.symbol);
      return stock && !stock.stale && !stock.excluded && stock.close > 0;
    });
    const boSymbols = boRows.map(x => x.symbol);
    const smcRows = p?.three_patti?.as_of === bo?.latest ? p?.three_patti?.candidates || [] : [];
    const getLiveQ = sym => (window.BCLive?.getConfig?.()?.enabled !== false ? window.BCLive?.getQuote?.(sym) : null);
    const boCards = boRows.slice(0, 8).map(x => {
      const smc = smcRows.find(r => r.symbol === x.symbol)?.smc || {};
      const fvg = smc.fvg ? (smc.fvg.type + ' FVG · ' + smc.fvg.status) : 'No recent FVG';
      const liquidity = Number.isFinite(smc.liquidity?.distance_pct)
        ? ('Nearest confirmed liquidity ' + BC.fmt(smc.liquidity.distance_pct, 2) + '% away')
        : 'Confirmed liquidity level unavailable';
      const q = getLiveQ(x.symbol);
      const qNorm = q ? { price: q.price, tsIso: q.timestamp instanceof Date ? q.timestamp.toISOString() : '' } : null;
      const boDist = x.pivot > 0 && x.close > 0 ? (((x.pivot / x.close) - 1) * 100) : null;
      const boLiveTriggered = !!(qNorm && x.pivot > 0 && qNorm.price >= x.pivot && (!EM?.isQuoteEligibleForTrigger || EM.isQuoteEligibleForTrigger(qNorm, bo?.latest || '')));
      const boStatus = boLiveTriggered ? '<span class="bc-pill pos">Live ≥ Pivot</span>' : (x.close >= x.pivot ? '<span class="bc-pill pos">Above Pivot</span>' : '<span class="bc-pill warn">Watch</span>');
      return `<button type="button" class="alpha-candidate em-card" data-alpha-stock="${BC.esc(x.symbol)}" data-alpha-group="3bo">
        <span class="alpha-candidate-top"><strong>${BC.esc(x.symbol)}</strong><span>${boStatus} <span class="bc-pill ${x.pro ? 'pos' : ''}">${x.pro ? '3BO Pro' : '3BO'}</span></span></span>
        <span class="em-levels">
          <span><small>Close</small><b>₹${BC.fmt(x.close, 2)}</b></span>
          <span><small>Entry Pivot</small><b>₹${BC.fmt(x.pivot, 2)}</b></span>
          <span><small>To Pivot</small><b>${boDist !== null ? (boDist > 0 ? '+' : '') + BC.fmt(boDist, 1) + '%' : '—'}</b></span>
          <span><small>Live (Delayed)</small><b>${q ? '₹' + BC.fmt(q.price, 2) : '—'}</b></span>
        </span>
        <span class="alpha-candidate-why">Rally +${BC.fmt(x.gain, 1)}% (${x.age}d ago) · Vol ${BC.fmt(x.multiple, 2)}× · Pause ${BC.fmt(x.range, 1)}% · RSI ${x.rsi} · RS ${x.rs ?? '—'}</span>
        <span class="alpha-candidate-evidence">Entry rule: break above prior-week pivot ₹${BC.fmt(x.pivot, 2)} with volume expansion · EMA200 ₹${BC.fmt(x.averages[3], 2)}</span>
        ${smc.bias ? `<span class="alpha-candidate-evidence">SMC ${BC.esc(smc.bias)} · ${BC.esc(fvg)} · ${BC.esc(liquidity)}</span>` : ''}
      </button>`;
    }).join('');
    const asOf = p?.session_date || '—';
    const healthAge = p?.data_health?.age_days;
    const freshness = p?.data_status || 'UNAVAILABLE';
    const candidateCards = candidateRows.slice(0, 6).map(x => {
      const sym = String(x.symbol || '').toUpperCase();
      const q = getLiveQ(sym);
      const plan = EM?.classifyAlphaPick ? EM.classifyAlphaPick(x, asOf, q) : null;
      const brainInfo = enrichAlphaRow(sym, x, plan?.status || 'WATCH', plan?.pivot ?? x.pivot, plan?.stop ?? x.stop_ref, plan?.riskPct ?? x.risk_pct, plan?.liveQuote?.price ?? null);
      const stMeta = plan && EM?.statusBadgeMeta ? EM.statusBadgeMeta(plan.status) : { label: x.lifecycle || 'Watch', cls: '' };
      const swingMatch = monSnap?.swingMap?.get?.(sym) || null;
      const bothBadge = plan?.entered && swingMatch?.entered
        ? '<span class="bc-pill pos em-both-pill">BOTH LABS</span>'
        : swingMatch
          ? '<span class="bc-pill info">In Swing Lab</span>'
          : '';
      const ev = x.historical_evidence || {};
      const evidence = Number.isFinite(ev.hit_100_252d) ? `${BC.fmt(ev.hit_100_252d, 1)}% historical +100% touch rate` : 'Historical analogue evidence unavailable';
      const n = Number.isFinite(ev.n) ? ` · n=${ev.n.toLocaleString('en-IN')}` : '';
      const distTxt = plan?.distToPivotPct != null
        ? (plan.close >= plan.pivot ? `+${BC.fmt(Math.abs(plan.eodGapPct || 0), 1)}% above` : `${BC.fmt(plan.distToPivotPct, 1)}% below`)
        : '';
      const liveLabel = plan?.liveQuote
        ? (plan.liveQuote.eligible ? (plan.liveQuote.badgeLabel || 'Delayed') : (plan.liveQuote.badgeLabel || 'Stale'))
        : '';
      const liveTs = plan?.liveQuote?.tsIst || (plan?.liveQuote?.tsIso ? EM.fmtShortIst?.(plan.liveQuote.tsIso) || '' : '');
      const liveTxt = plan?.liveQuote && plan.liveQuote.canDisplay !== false
        ? `${EM.fmtPx(plan.liveQuote.price)}${plan.liveQuote.vsPivotPct != null ? ` (${plan.liveQuote.vsPivotPct >= 0 ? '+' : ''}${BC.fmt(plan.liveQuote.vsPivotPct, 1)}% vs piv)` : ` (${EM.fmtPct(plan.liveQuote.changePct, true, 1)})`}${liveTs ? ` · ${liveTs}` : ''}`
        : '';
      const fullThesisHtml = brainInfo?.thesis && LB?.renderThesisBlockHTML ? LB.renderThesisBlockHTML(brainInfo.thesis) : '';
      return `<button type="button" class="alpha-candidate em-card${brainInfo?.decision?.category === 'REJECTED' ? ' lb-card-blocked' : ''}" data-alpha-stock="${BC.esc(x.symbol)}" aria-label="Open ${BC.esc(x.symbol)} research">
        <span class="alpha-candidate-top"><strong>${BC.esc(x.symbol)}</strong><span class="em-card-pills">${bothBadge}<span class="bc-pill ${stMeta.cls}">${BC.esc(stMeta.label)}</span><span class="bc-pill">${BC.esc(x.primary_setup || x.lifecycle || 'Candidate')}</span></span></span>
        ${brainInfo?.badgesHtml || ''}
        <span class="alpha-candidate-name">${BC.esc(x.name || x.symbol)} · ${BC.esc(x.lifecycle || '—')}${liveTxt ? ` · ${BC.esc(liveLabel)} ${BC.esc(liveTxt)}` : ''}</span>
        <span class="em-levels">
          <span><small>EOD Close</small><b>${BC.fmtINR(x.close, 2)}</b></span>
          <span><small>Entry Pivot</small><b>${plan?.pivot != null ? EM.fmtPx(plan.pivot) : '—'}</b>${distTxt ? `<em>${BC.esc(distTxt)}</em>` : ''}</span>
          <span><small>Stop Loss</small><b>${plan?.stop != null ? EM.fmtPx(plan.stop) : '—'}</b>${plan?.riskPct != null ? `<em>−${BC.fmt(plan.riskPct, 1)}% risk</em>` : ''}</span>
          <span><small>Max Chase (+3%)</small><b>${plan?.maxChasePx != null ? EM.fmtPx(plan.maxChasePx) : '—'}</b></span>
        </span>
        ${fullThesisHtml}
        <span class="alpha-candidate-why">${BC.esc(x.why_now || x.why || 'Qualified by the current ALPHA research filters.')}</span>
        <span class="alpha-candidate-evidence">${evidence}${n}</span>
        <span class="alpha-candidate-risk">Invalidation: ${BC.esc(x.invalidation || 'Review chart structure and latest filings.')}</span>
      </button>`;
    }).join('');
    const alphaRiskHTML = LB?.renderRiskDashboardHTML && alphaEffRegime
      ? LB.renderRiskDashboardHTML(alphaEffRegime, { id: 'alphaRiskDashboard', lab: 'ALPHA', posSourceLabel: 'Filled + pending' })
      : '';
    const weatherHTML = LB?.renderMarketWeatherHTML && weather ? LB.renderMarketWeatherHTML(weather, { id: 'alphaWeather' }) : '';
    const asOfLine = EM?.renderMonitorPanel ? EM.renderMonitorPanel({ id: 'alphaEntryMonitor' }) : '';
    const alphaPreTrade = EM?.renderPreTradePanel && EM?.getPreTradeQueues
      ? EM.renderPreTradePanel('ALPHA', EM.getPreTradeQueues(null, { alphaEffectiveRegime: alphaEffRegime, alphaOpenPositions: alphaPaperState.open || [], alphaOpenCount }).alpha, {
        id: 'alphaPreTrade',
        enrichRow: r => enrichAlphaRow(r.symbol, brainCtx?.picksMetaMap?.get(r.symbol) || r, r.rawStatus || r.status, r.pivot, r.stop, r.riskPct, r.liveQuote?.price ?? null),
      })
      : '';
    const alphaBook = EM?.getLabBooks ? EM.getLabBooks().alpha : null;
    const bookOpen = alphaBook?.open || [];
    const bookPending = alphaBook?.pendingOrders || [];
    const bookClosed = alphaBook?.closed || [];
    const bookWatch = alphaBook?.watchlist || [];
    const skippedList = Array.isArray(alphaPaperState.skipped) ? alphaPaperState.skipped : [];
    const byVer = p?.selection_history?.by_version || null;
    const funnelObj = p?.decision_funnel || null;
    const verSummaryHtml = byVer && Object.keys(byVer).length
      ? `<div class="bc-note info" style="margin-top:8px"><strong>Version-isolated forward ledger (deduped symbol/date, never blended):</strong> ${Object.entries(byVer).map(([v, info]) => `<code>${BC.esc(v)}</code>: ${info.unique_pairs || 0} uniq (${info.horizons?.['5d'] ? `5D n=${info.horizons['5d'].n}, med ${BC.fmtSigned(info.horizons['5d'].median_ret_pct, 2, '%')}` : '0 mature 5D'})`).join(' · ')}</div>`
      : '';
    const funnelHtml = funnelObj
      ? `<div class="td-meta" style="margin-top:6px"><strong>Funnel:</strong> Liquid ${funnelObj.eligible_universe ?? '—'} → Shortlisted ${funnelObj.shortlisted ?? '—'} → Below-baseline held ${funnelObj.below_baseline_held ?? '—'} → Failed excl. ${funnelObj.failed_excluded ?? '—'} → Confluence ${funnelObj.confluence ?? '—'}</div>`
      : '';
    const effLine = alphaEffRegime
      ? `${alphaEffRegime.exposureCapPct}% cap · Max ${alphaEffRegime.maxSlots} slots · ₹${alphaEffRegime.maxExposureRs.toLocaleString('en-IN')} / ₹${alphaEffRegime.maxRiskPerTradeRs.toLocaleString('en-IN')} risk${alphaEffRegime.overrideReasons?.length ? ` (${alphaEffRegime.overrideReasons.join(' · ')})` : ''}`
      : (p?.market_regime?.guidance || '');
    const alphaBookHTML = `<section class="bc-panel" id="alphaPaperBook">
      <div class="bc-panel-head">
        <div>
          <div class="bc-eyebrow">ALPHA AUTO-PAPER TRADE BOOK · SIMULATED ONLY (NO REAL ORDERS)</div>
          <h2>Trades Entered &amp; Tracked</h2>
          <p class="bc-sub">Close-confirmed <strong>Breakout/Retest</strong> signals queue as <strong>Pending Next Open</strong> and only promote to <strong>Open</strong> on a verified next tradable session open (≤+3% chase). Open trades trail to breakeven at <strong>+1.5R</strong>, exit on SMA20 trend break (≥7 sessions) or 20 NSE trading sessions, and reconcile statutory Indian delivery costs in paise. Rejected lanes stay out.</p>
        </div>
        <button type="button" class="bc-btn sm" id="bcAlphaOpenPortfolio">Open in Portfolio ↗</button>
      </div>
      <div class="bc-kpis" style="margin-bottom:10px">
        <div class="bc-kpi"><small>Filled Open</small><strong>${bookOpen.length}</strong><span>Verified next-open fills</span></div>
        <div class="bc-kpi"><small>Pending Next Open</small><strong class="${bookPending.length ? 'bc-warn' : ''}">${bookPending.length}</strong><span>Awaiting verified bar</span></div>
        <div class="bc-kpi"><small>Closed Exits</small><strong>${bookClosed.length}</strong><span>${alphaBook?.stats?.winPct != null ? BC.fmt(alphaBook.stats.winPct, 1) + '% win' : 'Auto-exit on stop/20 sess'}</span></div>
        <div class="bc-kpi"><small>Blocked / Guarded</small><strong class="${skippedList.length ? 'bc-warn' : ''}">${skippedList.length}</strong><span>Skipped by risk checks</span></div>
        <div class="bc-kpi"><small>Watchlist Snapshots</small><strong>${bookWatch.length}</strong><span>Not entered (EOD log)</span></div>
      </div>
      ${bookPending.length ? `<div class="bc-table-wrap" style="margin-bottom:8px"><table class="bc-table compact">
        <thead><tr><th>Symbol</th><th>State / Setup</th><th>Signal Date</th><th class="num">Orig Pivot ₹</th><th class="num">Max Entry ₹</th><th class="num">Init Stop ₹</th><th class="num">Qty / Risk</th><th>Status</th></tr></thead>
        <tbody>${bookPending.map(r => `<tr>
          <td><button type="button" class="bc-link-sym" data-alpha-stock="${BC.esc(r.symbol)}"><strong>${BC.esc(r.symbol)}</strong></button></td>
          <td><strong>${BC.esc(r.setup)}</strong><div class="muted" style="font-size:9.4px">${BC.esc(r.source || '')}</div></td>
          <td class="smr-nowrap">${BC.esc(r.signalDate || r.entryDate || '—')}</td>
          <td class="num">${BC.finite(r.originalPivot ?? r.entry) ? BC.fmt(r.originalPivot ?? r.entry, 2) : '—'}</td>
          <td class="num">${BC.finite(r.originalPivot) ? BC.fmt(r.originalPivot * 1.03, 2) : '—'}</td>
          <td class="num">${BC.finite(r.stop) && r.stop > 0 ? BC.fmt(r.stop, 2) : '—'}</td>
          <td class="num">${BC.finite(r.qty) && r.qty > 0 ? `${r.qty} sh` : '—'}${BC.finite(r.riskRs) ? `<div class="muted" style="font-size:9px">₹${Math.round(r.riskRs)} risk</div>` : ''}</td>
          <td><span class="bc-pill warn">${BC.esc(r.status || 'PENDING_NEXT_OPEN')}</span></td>
        </tr>`).join('')}</tbody>
      </table></div>` : ''}
      ${bookOpen.length ? `<div class="bc-table-wrap"><table class="bc-table compact">
        <thead><tr><th>Symbol</th><th>Setup / Source</th><th>Fill Date</th><th class="num">Fill ₹</th><th class="num">LTP ₹</th><th class="num">Stop ₹</th><th class="num">Qty / Risk</th><th class="num">Unreal %</th><th class="num">R</th><th class="num">Sess</th><th>Gate</th></tr></thead>
        <tbody>${bookOpen.map(r => `<tr>
          <td><button type="button" class="bc-link-sym" data-alpha-stock="${BC.esc(r.symbol)}"><strong>${BC.esc(r.symbol)}</strong></button></td>
          <td><strong>${BC.esc(r.setup)}</strong><div class="muted" style="font-size:9.4px">${BC.esc(r.source || '')}</div></td>
          <td class="smr-nowrap">${BC.esc(r.entryDate || '—')}</td>
          <td class="num">${BC.finite(r.entry) ? BC.fmt(r.entry, 2) : '—'}</td>
          <td class="num">${BC.finite(r.ltp) ? BC.fmt(r.ltp, 2) : '—'}<div class="muted" style="font-size:9px">${r.isLive ? 'delayed live' : r.hasQuote ? 'EOD' : 'at cost'}</div></td>
          <td class="num">${BC.finite(r.stop) && r.stop > 0 ? BC.fmt(r.stop, 2) : '—'}</td>
          <td class="num">${BC.finite(r.qty) && r.qty > 0 ? `${r.qty} sh` : '—'}${BC.finite(r.riskRs) ? `<div class="muted" style="font-size:9px">₹${Math.round(r.riskRs)} risk</div>` : ''}</td>
          <td class="num ${BC.clsSign(r.netPct)}">${BC.finite(r.netPct) ? BC.fmtSigned(r.netPct, 2, '%') : '—'}</td>
          <td class="num ${BC.clsSign(r.r)}">${BC.finite(r.r) ? BC.fmtSigned(r.r, 2, 'R') : '—'}</td>
          <td class="num">${BC.finite(r.days) ? r.days : '—'}</td>
          <td><span class="bc-pill ${r.trapLevel === 'CLEAN' ? 'pos' : r.trapLevel === 'CAUTION' ? 'warn' : ''}">${BC.esc(r.trapLevel || r.status || 'OPEN')}</span></td>
        </tr>`).join('')}</tbody>
      </table></div>` : `<div class="bc-note info" style="margin-bottom:8px"><strong>No eligible open fills right now.</strong> ${bookPending.length ? `${bookPending.length} signal(s) queued for next verified open.` : 'Unlock condition: confirmed Breakout/Retest close clearing regime, delivery, deal-flow, results-blackout, and slot caps, followed by a tradable next-session open.'}</div>`}
      ${bookClosed.length ? `<details class="alpha-failures" style="margin-top:8px"><summary>Closed / Past Trades · ${bookClosed.length}</summary><div class="bc-table-wrap" style="margin-top:6px"><table class="bc-table compact">
        <thead><tr><th>Symbol</th><th>Setup</th><th>Entry → Exit</th><th class="num">Entry ₹ → Exit ₹</th><th>Reason</th><th class="num">Fees ₹</th><th class="num">Net %</th><th class="num">R</th></tr></thead>
        <tbody>${bookClosed.slice(0, 40).map(r => `<tr>
          <td><button type="button" class="bc-link-sym" data-alpha-stock="${BC.esc(r.symbol)}"><strong>${BC.esc(r.symbol)}</strong></button></td>
          <td>${BC.esc(r.setup)}</td>
          <td class="smr-nowrap">${BC.esc(r.entryDate || '—')} → ${BC.esc(r.exitDate || '—')}</td>
          <td class="num smr-nowrap">${BC.finite(r.entry) ? BC.fmt(r.entry, 2) : '—'} → ${BC.finite(r.exit) ? BC.fmt(r.exit, 2) : '—'}</td>
          <td><small>${BC.esc(r.reason || '—')}</small></td>
          <td class="num">${BC.finite(r.estCharges) ? BC.fmt(r.estCharges, 2) : '—'}</td>
          <td class="num ${BC.clsSign(r.netPct)}"><strong>${BC.finite(r.netPct) ? BC.fmtSigned(r.netPct, 2, '%') : '—'}</strong></td>
          <td class="num ${BC.clsSign(r.r)}">${BC.finite(r.r) ? BC.fmtSigned(r.r, 2, 'R') : '—'}</td>
        </tr>`).join('')}</tbody>
      </table></div></details>` : ''}
      ${skippedList.length ? `<details class="alpha-failures lb-skipped-drawer"><summary>Auto-Paper Guard · ${skippedList.length} entry(s) blocked/expired by checks</summary><div class="alpha-failure-list">${skippedList.slice(0, 10).map(s => `<button type="button" data-alpha-stock="${BC.esc(s.symbol)}"><strong>${BC.esc(s.symbol)}</strong><span>${BC.esc(s.entryDate)} · ${BC.esc(s.reason)}</span></button>`).join('')}</div></details>` : ''}
      ${bookWatch.length ? `<details class="alpha-failures" style="margin-top:8px"><summary>Dated Forward Watchlist Snapshots (${bookWatch.length}) — Not Entered Trades</summary><p class="td-meta" style="margin:6px 0">Immutable dated EOD snapshots (including un-triggered or research-only <code>PULLBACK20</code> / <code>EARLY_LEADER</code> picks). Day-0 entries show 0.00% when mark matches snapshot EOD close.</p><div class="bc-table-wrap"><table class="bc-table compact">
        <thead><tr><th>Symbol</th><th>Setup / Lane</th><th>Recorded</th><th class="num">Ref ₹</th><th class="num">Mark ₹</th><th class="num">Stop ₹</th><th class="num">Since Snap</th><th class="num">Sess</th></tr></thead>
        <tbody>${bookWatch.slice(0, 40).map(w => `<tr>
          <td><button type="button" class="bc-link-sym" data-alpha-stock="${BC.esc(w.symbol)}"><strong>${BC.esc(w.symbol)}</strong></button></td>
          <td>${BC.esc(w.setup)} <span class="muted">${BC.esc(w.source || '')}</span></td>
          <td class="smr-nowrap">${BC.esc(w.entryDate || '—')}</td>
          <td class="num">${BC.finite(w.entry) ? BC.fmt(w.entry, 2) : '—'}</td>
          <td class="num">${BC.finite(w.ltp) ? BC.fmt(w.ltp, 2) : '—'}</td>
          <td class="num">${BC.finite(w.stop) && w.stop > 0 ? BC.fmt(w.stop, 2) : '—'}</td>
          <td class="num ${BC.clsSign(w.netPct)}">${BC.finite(w.netPct) ? BC.fmtSigned(w.netPct, 2, '%') : '—'}</td>
          <td class="num">${BC.finite(w.days) ? w.days : '—'}</td>
        </tr>`).join('')}</tbody>
      </table></div></details>` : ''}
    </section>`;
    const rb = d.random_baseline_val_30_runs || {};
    const fb = d.false_breakout_model || {};
    const pillCls = s => s === 'PROMISING' ? 'pos' : s === 'REJECTED' ? 'neg' : s === 'WEAK_OR_NOISE' ? 'warn' : '';
    const validatedStrategies = (d.strategy_battery || []).filter(x => x.status === 'PROMISING').length;
    const winnerObs = d.winner_reverse_engineering?.observations || 0;
    const gatesRows = h ? Object.entries(h.gates || {}).map(([k, v]) => `<tr>
      <td><code>${BC.esc(k)}</code></td>
      <td><span class="bc-pill ${v ? 'pos' : 'neg'}">${v ? 'PASS' : 'FAIL'}</span></td>
    </tr>`).join('') : '';

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Project ALPHA · Macro &amp; Big-Winner Brain · Holdout 2024+ Sealed · Rev ${BC.esc(String(d.source_revision || '').slice(0, 10))}</div>
          <h1>ALPHA · Regime &amp; Multibagger Lab</h1>
          <p class="bc-sub">Multi-week big-winner intelligence fusing market breadth, NSDL FPI rotation, FII/DII cash flows, RRG groups, deduplicated bulk/block deals, results blackout checks &amp; the 2013–2023 survivorship-free NSE liquid-500 archive. <strong>Simulated paper-trade decisions only — no real broker orders.</strong></p>
        </div>
        ${headerActions}
      </div>

      ${alphaRiskHTML}
      ${weatherHTML}
      ${analystBriefHTML}
      ${asOfLine}
      ${alphaBookHTML}
      <div class="bc-note info"><strong>Research integrity:</strong> ${BC.esc(d.holdout_status)}. False-breakout model remains <strong>diagnostic only</strong> (AUC ${BC.fmt(fb.test_auc, 3)}, Brier ${BC.fmt(fb.test_brier, 4)} vs baseline ${BC.fmt(fb.base_brier, 4)} — does not block trades).</div>
      ${alphaPreTrade}
      <section class="bc-panel alpha-live">
        <div class="alpha-live-head">
          <div><div class="bc-eyebrow">LIVE DISCOVERY · ALL-NSE CASH EQUITIES</div><h2>Today's highest-confluence candidates</h2><p class="bc-sub">Executable entry cards combining technical pivot/stop levels, entry &amp; exit rules, fundamentals, market regime and historical analogues. Backtest fills occur at next-day open after signal close.</p></div>
          <div class="alpha-live-status"><span class="bc-pill ${freshness === 'FRESH' ? 'pos' : 'warn'}">${BC.esc(freshness)}</span><strong>${BC.esc(asOf)}</strong><small>${Number.isFinite(healthAge) ? `Data age ${healthAge} day(s)` : 'Data age unavailable'}</small></div>
        </div>
        ${p ? `<div class="alpha-regime-grid">
          <div><small>Effective regime</small><strong>${BC.esc(alphaEffRegime?.stance || p.market_regime?.label || '—')}</strong><span>${BC.esc(effLine)}</span></div>
          <div><small>Above 50-day average</small><strong>${BC.fmt(p.market_regime?.pct_abv50, 1)}%</strong><span>Market breadth</span></div>
          <div><small>High-confluence</small><strong>${confluence.length}</strong><span>Technical + fundamental</span></div>
          <div><small>Early discovery</small><strong>${emerging.length}</strong><span>Before breakout</span></div>
          <div><small>Recently invalidated</small><strong>${invalidated.length}</strong><span>Failure tracking matters</span></div>
          <div><small>Forward records</small><strong>${Number(p.selection_history?.total_recorded || 0).toLocaleString('en-IN')}</strong><span>Version-isolated ledger</span></div>
        </div>${funnelHtml}${verSummaryHtml}` : `<div class="bc-note warn">Live daily shortlist unavailable (${BC.esc(picksError)}). Advanced historical research remains available below. No stale candidate list is presented as live.</div>`}
        ${p && candidateCards ? `<div class='alpha-candidate-grid'>${candidateCards}</div>` : ''}
        ${p && invalidated.length ? `<details class="alpha-failures"><summary>Failed / invalidated setups · ${invalidated.length} · inspect what did not work</summary><div class="alpha-failure-list">${invalidated.slice(0, 8).map(x => `<button type="button" data-alpha-stock="${BC.esc(x.symbol)}"><strong>${BC.esc(x.symbol)}</strong><span>${BC.esc(x.reason || 'Setup invalidated')}</span></button>`).join('')}</div></details>` : ''}
        ${p ? `<div class="alpha-live-foot"><span>Selection model ${BC.esc(p.model_version || '—')} · ${Number(p.sessions_loaded || 0).toLocaleString('en-IN')} sessions · ${Number(p.eq_symbols_latest || 0).toLocaleString('en-IN')} EQ symbols</span><button type="button" class="bc-btn sm" id="bcAlphaOpenScanner">Open full 5-pillar scanner →</button></div>` : ''}
        <p class="alpha-caveat">Historical +100% figures are analogue touch rates, not predicted returns or guaranteed executable gains. Sample size and drawdown distribution matter; inspect each candidate's risks and invalidation.</p>
      </section>
      <section class="bc-panel alpha-3bo">
        <div class="bc-panel-head"><div><div class="bc-eyebrow">DAILY PRICE ACTION</div><h2>3BO · Rally &amp; low-volume pause</h2></div>
          <button type="button" class="bc-btn sm" id="bcAlphaOpen3BO">Open 3BO in Radar →</button></div>
        ${bo ? `<div class="bc-kpis">
          <div class="bc-kpi"><small>3BO</small><strong>${boRows.length}</strong><span>All five checks</span></div>
          <div class="bc-kpi"><small>3BO Pro</small><strong>${boRows.filter(x => x.pro).length}</strong><span>RS, volume and range</span></div>
          <div class="bc-kpi"><small>Eligible stocks</small><strong>${bo.eligible.toLocaleString('en-IN')}</strong><span>200 continuous sessions</span></div>
          <div class="bc-kpi"><small>As of</small><strong>${BC.esc(bo.latest)}</strong><span>Completed NSE session</span></div>
        </div>
        ${boCards ? `<div class="alpha-candidate-grid">${boCards}</div>` : '<div class="bc-note info">No 3BO matches for this session.</div>'}
        <p class="bc-sub">${boRows.length > 8 ? 'Showing 8 matches. ' : ''}Open Radar for the full list, selection rules and historical outcomes.</p>` : window.BCThreeBO.status(boData)}
      </section>
      <section class="bc-panel alpha-command">
        <div class="bc-eyebrow">THE DISCOVERY WORKFLOW</div>
        <h2 style="margin:5px 0 7px">Find candidates. Understand the setup. Verify the evidence.</h2>
        <p class="bc-sub">The live multibagger scanner is the action workspace. This page explains which historical patterns survived testing, where they failed, and how reliable the underlying data is.</p>
        <div class="bc-head-actions" style="margin-top:12px">
          <button class="bc-btn primary" id="bcAlphaOpenDiscovery">Open 5-Pillar Scanner →</button>
          <span class="bc-pill ${validatedStrategies ? 'pos' : 'warn'}">${validatedStrategies} promising historical strategies</span>
          <span class="bc-pill">${winnerObs.toLocaleString('en-IN')} historical observations</span>
        </div>
      </section>
      <details class="bc-panel alpha-evidence" style="margin-top:12px">
        <summary style="cursor:pointer;font-weight:700;padding:4px 0">Advanced Research Evidence · Backtests, validation, failure analysis &amp; data gates</summary>
        <p class="td-meta" style="margin:10px 0">Technical tables are retained for auditability and kept secondary to daily discovery.</p>
      <div class="bc-kpis">
        <div class="bc-kpi"><small>Strategies Tested</small><strong>${d.strategy_battery.length}</strong><span>BH-FDR &amp; DSR penalized</span></div>
        <div class="bc-kpi"><small>Random Baseline (2020–23)</small><strong>${BC.fmt(rb.median_cagr_pct, 1)}%</strong><span>p95 ${BC.fmt(rb.p95_cagr_pct, 1)}% · Sh ${BC.fmt(rb.median_sharpe, 2)}</span></div>
        <div class="bc-kpi"><small>Winner Obs. (2013–23)</small><strong>${d.winner_reverse_engineering.observations.toLocaleString('en-IN')}</strong><span>${d.winner_reverse_engineering.winners_60d_30pct.toLocaleString('en-IN')} hit +30% in 60d</span></div>
        <div class="bc-kpi"><small>False-Breakout AUC</small><strong>${fb.ok ? BC.fmt(fb.test_auc, 3) : '—'}</strong><span>vs ext ${fb.ok ? BC.fmt(fb.ext_only_baseline_auc, 3) : '—'} · ${fb.beats_baseline ? 'BEATS' : 'REJECTED (Brier)'}</span></div>
        <div class="bc-kpi"><small>Delivery-% Data</small><strong class="bc-pos">${d.delivery_data_included ? 'ACTIVE' : 'OFF'}</strong><span>17 yrs official NSE delivery</span></div>
      </div>

      ${h ? `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Phase 1 Data Health &amp; Integrity Gates</h2><span class="bc-pill ${h.all_gates_passed ? 'pos' : 'neg'}">${h.all_gates_passed ? 'ALL 7 GATES PASSED' : 'GATE FAILURE'}</span></div>
        <div class="bc-grid-2">
          <div>
            <p class="td-meta"><strong>Provider:</strong> ${BC.esc(/tejhq|ekdost|sandeep|github/i.test(h.provider || '') ? 'NSE cash-equity archive (EQ+BE+BZ)' : (h.provider || 'NSE archive'))} · Last verified: <strong>${BC.esc(h.coverage?.last_verified_session)}</strong> · EQ symbols: <strong>${h.coverage?.last_session_eq_symbols}</strong> (${h.coverage?.total_sessions} sessions)</p>
            <p class="td-meta" style="margin-top:6px"><strong>Delivery-%:</strong> ${BC.fmt(h.delivery?.eq_join_coverage_pct, 1)}% EQ join coverage · Bad pct rows: <strong>${h.delivery?.bad_pct_rows}</strong> · Bad qty: <strong>${h.delivery?.bad_qty_rows}</strong></p>
            <p class="td-meta" style="margin-top:6px"><strong>ISIN (2012+):</strong> ${BC.fmt(h.coverage?.isin_coverage_post2012_pct, 2)}% (missing pre-2012: ${h.coverage?.missing_isin_pre2012}) · Vanished/delisted liq-500 pre-2024: <strong>${h.coverage?.delisted_or_vanished_liq500_pre2024}</strong></p>
            <p class="td-meta" style="margin-top:6px"><strong>Anomalies audited:</strong> ${h.integrity?.pre2024_liq500_jumps_gt_40pct} liquid-500 jumps &gt;40% (${h.integrity?.pre2024_gap_driven_jumps} gap-driven), ${h.integrity?.pre2024_liq500_continuity_gaps_gt_14d} gaps &gt;14d, ${h.integrity?.thin_eq_dates?.length} thin dates (&lt;500 EQ).</p>
            <p class="td-meta" style="margin-top:6px">${BC.esc(h.price_separation?.unadjusted_events_caveat || '')}</p>
          </div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Integrity Gate</th><th>Status</th></tr></thead>
            <tbody>${gatesRows}</tbody>
          </table></div>
        </div>
      </section>` : ''}

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Causal Market-Breadth Regime Gating (100% Strong / 50% Mixed / 0% Weak)</h2><span class="bc-panel-meta">Cuts drawdown in 2020–23; Sharpe mixed across strategies</span></div>
        <p class="td-meta" style="margin-bottom:8px">Audit correction (ISS-002): Earlier UI header overstated uniform Sharpe improvement. Exact quarantined results below show gating cuts max drawdown on all 4 tested strategies in 2020–23 and lifts Sharpe strongly in 2013–19, while slightly trimming Sharpe on BASE-MOM63 and ALPHA-TIGHT10 in 2020–23.</p>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Strategy</th><th class="num">2013–19 Ungated</th><th class="num">2013–19 Gated</th><th class="num">2020–23 Ungated</th><th class="num">2020–23 Gated</th><th class="num">Val Util%</th></tr></thead>
          <tbody>${(d.regime_gating_val || []).map(r => {
            const shCls = (a, b) => b > a ? 'bc-pos' : b < a ? 'bc-neg' : '';
            return `<tr>
              <td><strong>${BC.esc(r.strategy)}</strong></td>
              <td class="num">${r.ungated_disc ? `${BC.fmt(r.ungated_disc.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.ungated_disc.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.ungated_disc.sharpe, 2)})` : '—'}</td>
              <td class="num">${r.regime_gated_disc ? `${BC.fmt(r.regime_gated_disc.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.regime_gated_disc.max_dd_pct, 1)}%</span> (<span class="${shCls(r.ungated_disc?.sharpe, r.regime_gated_disc.sharpe)}">Sh ${BC.fmt(r.regime_gated_disc.sharpe, 2)}</span>)` : '—'}</td>
              <td class="num">${BC.fmt(r.ungated_val.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.ungated_val.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.ungated_val.sharpe, 2)})</td>
              <td class="num">${BC.fmt(r.regime_gated_val.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.regime_gated_val.max_dd_pct, 1)}%</span> (<span class="${shCls(r.ungated_val.sharpe, r.regime_gated_val.sharpe)}">Sh ${BC.fmt(r.regime_gated_val.sharpe, 2)}</span>)</td>
              <td class="num">${BC.fmt(r.regime_gated_val.avg_utilization_pct, 1)}%</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Head-to-Head Cash-Ledger Strategy Battery (Anomaly-Quarantined)</h2><span class="bc-panel-meta">EQ+BE+BZ continuity · 1× normal &amp; 2× stress Indian delivery costs</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Strategy</th><th>Status</th><th class="num">Disc CAGR</th><th class="num">Disc DD</th><th class="num">Disc Sh</th><th class="num">Val 1×</th><th class="num">Val DD</th><th class="num">Val Sh</th><th class="num">Kurt</th><th class="num">Val 2×</th><th class="num">Win%</th><th class="num">Top5%</th><th class="num">BH q</th><th class="num">DSR</th></tr></thead>
          <tbody>${d.strategy_battery.map(s => `<tr>
            <td><strong>${BC.esc(s.id)}</strong></td>
            <td><span class="bc-pill ${pillCls(s.status)}">${BC.esc(s.status)}</span></td>
            <td class="num ${BC.clsSign(s.discovery_2013_2019.cagr_pct)}">${BC.fmt(s.discovery_2013_2019.cagr_pct, 1)}%</td>
            <td class="num bc-neg">${BC.fmt(s.discovery_2013_2019.max_dd_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.discovery_2013_2019.sharpe, 2)}</td>
            <td class="num ${BC.clsSign(s.validation_2020_2023_1x.cagr_pct)}">${BC.fmt(s.validation_2020_2023_1x.cagr_pct, 1)}%</td>
            <td class="num bc-neg">${BC.fmt(s.validation_2020_2023_1x.max_dd_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.sharpe, 2)}</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.kurt, 1)}</td>
            <td class="num ${BC.clsSign(s.validation_2020_2023_2x.cagr_pct)}">${BC.fmt(s.validation_2020_2023_2x.cagr_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.win_rate_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.top5_gross_win_share_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.val_bh_q, 3)}</td>
            <td class="num">${BC.fmt(s.val_dsr, 2)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Winner Reverse-Engineering (+30% / 60d vs &lt;15%)</h2><span class="bc-panel-meta">Sorted by discovery Cohen's d</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Feature</th><th class="num">Win μ</th><th class="num">Non μ</th><th class="num">Disc d</th><th class="num">Val d</th><th>Same?</th><th class="num">BH q</th></tr></thead>
            <tbody>${d.winner_reverse_engineering.pre_move_features.map(w => `<tr>
              <td><strong>${BC.esc(w.feature)}</strong></td>
              <td class="num">${BC.fmt(w.disc_winner_mean, 3)}</td>
              <td class="num">${BC.fmt(w.disc_loser_mean, 3)}</td>
              <td class="num ${BC.clsSign(w.disc_cohens_d)}">${BC.fmt(w.disc_cohens_d, 3)}</td>
              <td class="num ${BC.clsSign(w.val_cohens_d)}">${BC.fmt(w.val_cohens_d, 3)}</td>
              <td>${w.same_sign ? '<span class="bc-pos">YES</span>' : '<span class="bc-neg">NO</span>'}</td>
              <td class="num">${BC.fmt(w.bh_q_disc, 4)}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Exit &amp; Stop Ablation (2020–23)</h2><span class="bc-panel-meta">Fixed 2R cap vs trend exits</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Strategy</th><th>Variant</th><th class="num">CAGR</th><th class="num">DD</th><th class="num">Sh</th><th class="num">Calmar</th><th class="num">Top5%</th></tr></thead>
            <tbody>${(d.exit_stop_ablation_val || []).map(a => `<tr>
              <td><strong>${BC.esc(a.strategy)}</strong></td>
              <td class="muted">${BC.esc(a.variant)}</td>
              <td class="num ${BC.clsSign(a.cagr_pct)}">${BC.fmt(a.cagr_pct, 1)}%</td>
              <td class="num bc-neg">${BC.fmt(a.max_dd_pct, 1)}%</td>
              <td class="num">${BC.fmt(a.sharpe, 2)}</td>
              <td class="num">${BC.fmt(a.calmar, 2)}</td>
              <td class="num">${BC.fmt(a.top5_share_pct, 1)}%</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>

      ${(() => {
        if (!cachedAnalogues?.by_setup_regime || !cachedAnalogues?.base_rate_by_regime) return '';
        const regs = ['Strong', 'EarlyRecovery', 'Mixed', 'Weak'];
        const primLbl = window.BCRegime?.getPrimary?.()?.label;
        let curReg = (primLbl && primLbl !== 'Unknown') ? primLbl : (p?.market_regime?.label || 'Mixed');
        if (!cachedAnalogues.base_rate_by_regime[curReg]) curReg = 'Mixed';
        const base = cachedAnalogues.base_rate_by_regime[curReg]?.hit_20_60d;
        const rows = [];
        for (const [k, v] of Object.entries(cachedAnalogues.by_setup_regime)) {
          if (!k.endsWith('|' + curReg)) continue;
          const st = k.split('|')[0];
          const lift = (v.hit_20_60d != null && base != null) ? (v.hit_20_60d - base) : null;
          rows.push({ st, n: v.n, h20: v.hit_20_60d, h50: v.hit_50_120d, h100: v.hit_100_252d, med60: v.med_ret_60d, mae60: v.med_mae_60d, fail5: v.fail_5d_pct, lift });
        }
        rows.sort((a, b) => (b.lift ?? -99) - (a.lift ?? -99));
        if (!rows.length) return '';
        return `<section class="bc-panel">
          <div class="bc-panel-head"><h2>Setup vs Regime Baseline Matrix · ${BC.esc(curReg)} (n=${(cachedAnalogues.base_rate_by_regime[curReg]?.n || 0).toLocaleString('en-IN')})</h2><span class="bc-panel-meta">Pre-2024 base +20%/60d: <strong>${BC.fmt(base, 1)}%</strong> · ${BC.esc(regs.join(' / '))}</span></div>
          <p class="td-meta" style="margin-bottom:8px">Touch rates (not guaranteed executable P&amp;L). Notice the MAE trade-off: high-momentum leaders (<code>DELIV_ACCUM</code>, <code>EARLY_LEADER</code>, <code>PULLBACK20</code>) touch +20% far more often, while tight bases (<code>TIGHT10</code>) show smaller drawdowns (MAE) and higher 5D pivot-failure rates.</p>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Setup</th><th class="num">Obs (n)</th><th class="num">+20%/60d</th><th class="num">Lift vs Base</th><th class="num">+50%/120d</th><th class="num">+100%/252d</th><th class="num">Med 60d</th><th class="num">Med MAE</th><th class="num">5D Fail</th></tr></thead>
            <tbody>${rows.map(r => `<tr>
              <td><strong>${BC.esc(r.st.replace(/_/g, ' '))}</strong></td>
              <td class="num muted">${r.n.toLocaleString('en-IN')}</td>
              <td class="num">${BC.fmt(r.h20, 1)}%</td>
              <td class="num ${BC.clsSign(r.lift)}"><strong>${r.lift != null ? BC.fmtSigned(r.lift, 1, ' pp') : '—'}</strong></td>
              <td class="num">${BC.fmt(r.h50, 1)}%</td>
              <td class="num">${BC.fmt(r.h100, 1)}%</td>
              <td class="num ${BC.clsSign(r.med60)}">${BC.fmtSigned(r.med60, 2, '%')}</td>
              <td class="num bc-neg">${BC.fmt(r.mae60, 2)}%</td>
              <td class="num">${r.fail5 != null ? BC.fmt(r.fail5, 1) + '%' : '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>`;
      })()}

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>ALPHA Lab vs Browser Edge Lab — Methodology Reconciliation</h2><span class="bc-panel-meta">ISS-001/002 audit</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Dimension</th><th>ALPHA Lab (Server-Side Primary)</th><th>Browser Edge Lab (Exploratory Only)</th></tr></thead>
          <tbody>
            <tr><td><strong>Universe</strong></td><td>Survivorship-free monthly liquid-500 (EQ+BE+BZ continuity)</td><td>Loaded browser cache (survivorship-biased)</td></tr>
            <tr><td><strong>Holdout Seal</strong></td><td>2024+ strictly sealed (zero queries)</td><td>Loaded bars only (no holdout seal)</td></tr>
            <tr><td><strong>Delivery-% &amp; Costs</strong></td><td>17 yrs official NSE delivery-% + statutory Indian delivery costs (1×/2×)</td><td>No delivery-% · flat 0.30% round-trip</td></tr>
            <tr><td><strong>Tail / Anomaly Audit</strong></td><td>Uncapped R + anomaly quarantine (kurt 167 → 5.5 on TIGHT10)</td><td>Capped at 10R (hides tail outliers)</td></tr>
            <tr><td><strong>Multiple Testing</strong></td><td>BH-FDR + Deflated Sharpe Ratio (N=12)</td><td>None on 108-combo optimiser</td></tr>
            <tr><td><strong>False-Breakout Model</strong></td><td>AUC ${BC.fmt(fb.test_auc, 3)} vs ${BC.fmt(fb.ext_only_baseline_auc, 3)}, Brier ${BC.fmt(fb.test_brier, 4)} &gt; ${BC.fmt(fb.base_brier, 4)} → REJECTED</td><td>3-bin spread check on loaded bars only</td></tr>
          </tbody>
        </table></div>
      </section>
      </details>
    </div>`;

    EM?.bindMonitorPanel?.(host, () => render(host), symbol => {
      BC.openStock(symbol, { list: [symbol], label: 'Dual-Lab Monitor', originRoute: 'alpha', originTitle: 'ALPHA Discovery', targetRoute: 'hub' });
    });
    host.querySelector('#bcOpenEdgeLab')?.addEventListener('click', () => document.getElementById('labBtn')?.click());
    host.querySelector('#bcAlphaOpenPortfolio')?.addEventListener('click', () => window.BCHub?.open('portfolio'));
    host.querySelector('#bcAlphaOpenDiscovery')?.addEventListener('click', () => window.BCHub?.open('genesis'));
    host.querySelector('#bcAlphaOpenScanner')?.addEventListener('click', () => window.BCHub?.open('genesis'));
    host.querySelector('#bcAlphaOpen3BO')?.addEventListener('click', () => (BC.ensureRoute?.('radar') || Promise.resolve()).then(() => BC.getModule('radar')?.open3BO()));
    if (boData.error) window.BCThreeBO.bind(host, {}, [], () => render(host));
    host.querySelectorAll('[data-lb-stock]').forEach(b => b.addEventListener('click', () => {
      const symbol = b.dataset.lbStock;
      if (!symbol) return;
      BC.openStock(symbol, { list: [symbol], label: 'ALPHA · Bulk/Block Flow', originRoute: 'alpha', originTitle: 'ALPHA Discovery', targetRoute: 'hub' });
    }));
    host.querySelectorAll('[data-alpha-stock]').forEach(b => b.addEventListener('click', () => {
      const symbol = b.dataset.alphaStock;
      if (!symbol) return;
      const isBO = b.dataset.alphaGroup === '3bo';
      const list = isBO && boSymbols.length ? boSymbols : candidateSymbols.length ? candidateSymbols : [symbol];
      BC.openStock(symbol, { list, label: isBO ? '3BO' : 'ALPHA · High Confluence', originRoute: 'alpha', originTitle: 'ALPHA Discovery', targetRoute: 'hub' });
    }));
  }

  BC.register('alpha', { render, title: 'ALPHA · Multibagger Discovery' });
})();
