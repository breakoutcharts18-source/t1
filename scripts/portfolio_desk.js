/* Suite 3: Portfolio Tracker, Position Sizer, R-Multiple Calculator & Drawdown Curves */
(() => {
  'use strict';
  const BC = window.BC;
  const KEY = 'breakouts-portfolio-v1';
  const MULTI_KEY = 'breakouts-portfolios-v2';
  const defaultStore = () => ({ capital: 500000, positions: [], closed: [] });
  const VIRTUAL_ALPHA = '__lab_alpha__';
  const VIRTUAL_SWING = '__lab_swing__';
  let tab = 'positions';
  let activePortId = null;
  let viewPortId = ''; // '' = active real portfolio; or VIRTUAL_ALPHA / VIRTUAL_SWING (read-only)
  let labFilter = 'all';
  let labQuery = '';
  let labListenerBound = false;
  let labHost = null;
  let sizer = { symbol: '', riskPct: 1, entry: '', stop: '', target: '', charges: true };

  function ensureLabListener() {
    if (labListenerBound || typeof window === 'undefined') return;
    labListenerBound = true;
    window.addEventListener('bc-entry-monitor-updated', () => {
      if (labHost && window.BCHub?.current?.() === 'portfolio' && (viewPortId === VIRTUAL_ALPHA || viewPortId === VIRTUAL_SWING)) {
        render(labHost);
      }
    });
  }

  function loadAllPortfolios() {
    const multi = BC.readStore(MULTI_KEY, null);
    if (multi && typeof multi === 'object' && Array.isArray(multi.list) && multi.list.length) {
      activePortId = multi.list.some(p => p.id === multi.activeId) ? multi.activeId : multi.list[0].id;
      return multi;
    }
    activePortId = 'default';
    const leg = BC.readStore(KEY, null);
    const base = leg && typeof leg === 'object' ? { capital: +leg.capital || 500000, positions: Array.isArray(leg.positions) ? leg.positions : [], closed: Array.isArray(leg.closed) ? leg.closed : [] } : defaultStore();
    return { activeId: 'default', list: [{ id: 'default', name: 'Primary Portfolio', ...base }] };
  }
  const saveAllPortfolios = multi => {
    if (!BC.writeStore(MULTI_KEY, multi)) { BC.toast('Portfolio could not be saved. Check browser storage.', 'warn'); return; }
    const cur = multi.list.find(p => p.id === multi.activeId) || multi.list[0];
    if (cur) BC.writeStore(KEY, { capital: cur.capital, positions: cur.positions, closed: cur.closed });
    window.dispatchEvent(new Event('t1-portfolio-change'));
  };
  const load = () => {
    const multi = loadAllPortfolios();
    return multi.list.find(p => p.id === activePortId) || multi.list[0];
  };
  const save = store => {
    const multi = loadAllPortfolios();
    const idx = multi.list.findIndex(p => p.id === store.id);
    if (idx >= 0) multi.list[idx] = { ...multi.list[idx], capital: store.capital, positions: store.positions, closed: store.closed };
    multi.activeId = store.id || activePortId;
    saveAllPortfolios(multi);
  };
  const getActivePortfolio = () => load();

  function equitySVG(values, label, color) {
    if (values.length < 2) return `<div class="bc-empty">Close at least 2 trades to chart ${label}.</div>`;
    const W = 540, H = 200, pad = { l: 56, r: 16, t: 16, b: 26 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    let lo = Math.min(...values), hi = Math.max(...values);
    if (lo === hi) { lo -= 1; hi += 1; }
    const xOf = i => pad.l + (i / (values.length - 1)) * iw;
    const yOf = v => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
    const pts = values.map((v, i) => xOf(i).toFixed(1) + ',' + yOf(v).toFixed(1)).join(' ');
    const area = `${pad.l},${(pad.t + ih).toFixed(1)} ${pts} ${(pad.l + iw).toFixed(1)},${(pad.t + ih).toFixed(1)}`;
    const dark = document.documentElement.dataset.theme === 'dark';
    const gridCol = dark ? '#243341' : '#e2e9ef';
    const txtCol = dark ? '#93a7b8' : '#586c7b';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${BC.esc(label)}">
      ${[0, 0.5, 1].map(f => {
        const v = lo + (hi - lo) * f;
        return `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${pad.l + iw}" y2="${yOf(v).toFixed(1)}" stroke="${gridCol}"/>
        <text x="${pad.l - 7}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${txtCol}">${label.includes('Drawdown') ? BC.fmt(v, 1) + '%' : BC.fmt(v / 1000, 1) + 'k'}</text>`;
      }).join('')}
      <polygon points="${area}" fill="${color}" opacity="0.14"/>
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.1" stroke-linejoin="round"/>
    </svg>`;
  }

  function rHistSVG(rVals) {
    if (!rVals.length) return '<div class="bc-empty">R-multiple histogram appears once closed trades have stops recorded.</div>';
    const bins = [
      { label: '< -1R', fn: r => r < -1, count: 0, neg: true },
      { label: '-1..0R', fn: r => r >= -1 && r < 0, count: 0, neg: true },
      { label: '0..1R', fn: r => r >= 0 && r < 1, count: 0, neg: false },
      { label: '1..2R', fn: r => r >= 1 && r < 2, count: 0, neg: false },
      { label: '2..3R', fn: r => r >= 2 && r < 3, count: 0, neg: false },
      { label: '3R+', fn: r => r >= 3, count: 0, neg: false },
    ];
    for (const r of rVals) { const b = bins.find(x => x.fn(r)); if (b) b.count++; }
    const maxC = Math.max(1, ...bins.map(b => b.count));
    const dark = document.documentElement.dataset.theme === 'dark';
    return `<svg viewBox="0 0 460 170" role="img" aria-label="R-multiple distribution histogram">
      ${bins.map((b, i) => {
        const x = 18 + i * 72, bh = (b.count / maxC) * 112, y = 136 - bh;
        const fill = b.neg ? (dark ? '#f4838d' : '#b93847') : (dark ? '#54d5af' : '#0d7a58');
        return `<rect x="${x}" y="${y.toFixed(1)}" width="54" height="${Math.max(2, bh).toFixed(1)}" rx="4" fill="${fill}" opacity="${b.count ? 0.88 : 0.16}"/>
          <text x="${x + 27}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="680" fill="currentColor">${b.count}</text>
          <text x="${x + 27}" y="156" text-anchor="middle" font-size="10.5" fill="${dark ? '#93a7b8' : '#586c7b'}">${b.label}</text>`;
      }).join('')}
    </svg>`;
  }

  function renderPositions(host, store, snap) {
    let deployed = 0, mtmVal = 0, unreal = 0;
    const risk = window.T1Board.portfolio(store, snap);
    const secAlloc = new Map();
    const rows = store.positions.map((pos, idx) => {
      const m = snap.metricsMap.get(pos.symbol);
      const current = risk.positions[idx];
      const ltp = current.mark ?? pos.entry;
      const cost = pos.entry * pos.qty;
      const val = ltp * pos.qty;
      const pnl = val - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      const initial = pos.initialStop ?? pos.stop;
      const riskPer = initial > 0 && pos.entry > initial ? pos.entry - initial : NaN;
      const issues = current.issues;
      const openR = current.mark && BC.finite(riskPer) ? (ltp - pos.entry) / riskPer : NaN;
      const wt = store.capital > 0 ? (val / store.capital) * 100 : 0;
      const days = pos.date ? Math.max(0, Math.round((Date.now() - Date.parse(pos.date)) / 86400000)) : NaN;
      const sec = m?.industry || 'Unmapped';
      secAlloc.set(sec, (secAlloc.get(sec) || 0) + val);
      deployed += cost; mtmVal += val; unreal += pnl;
      return { ...pos, idx, ltp, cost, val, pnl, pnlPct, wt, openR, issues, days, sec, hasLive: !!current.mark };
    });
    const cash = store.capital - deployed;
    const heatPct = risk.pct;
    const secList = [...secAlloc.entries()].sort((a, b) => b[1] - a[1]);

    return `
      <div class="bc-kpis">
        <div class="bc-kpi"><small>Account Capital</small><strong>${BC.fmtINR(store.capital)}</strong><span>Cash left: ${BC.fmtINR(cash)}</span></div>
        <div class="bc-kpi"><small>Deployed (MTM)</small><strong>${BC.fmtINR(mtmVal)}</strong><span>${BC.fmt(store.capital > 0 ? (deployed / store.capital) * 100 : 0, 1)}% allocated</span></div>
        <div class="bc-kpi"><small>Unrealized P&amp;L</small><strong class="${BC.clsSign(unreal)}">${BC.fmtINR(unreal)}</strong><span>${deployed > 0 ? BC.fmtSigned((unreal / deployed) * 100, 2, '%') : '—'}</span></div>
        <div class="bc-kpi"><small>Open Portfolio Heat</small><strong class="${heatPct == null || heatPct > 6 ? 'bc-neg' : heatPct > 4 ? '' : 'bc-pos'}">${heatPct == null ? 'Unknown' : BC.fmt(heatPct, 2) + '%'}</strong><span>${BC.fmtINR(risk.known)} to known stops · ${risk.missing} to review</span></div>
      </div>

      ${risk.missing ? `<div class="bc-note warn">Total risk is unknown. Review ${risk.missing} flagged position(s). Known heat excludes breached stops, missing stops and missing prices. Overnight gaps can increase loss.</div>` : ''}
      ${heatPct > 6 ? `<div class="bc-note warn"><strong>High open risk:</strong> Current stop-loss heat is ${BC.fmt(heatPct, 2)}% of capital (above 6%). Consider tightening stops or trimming size before adding new risk.</div>` : ''}

      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>Add Open Position</h2>
          <div class="bc-controls">
            <label style="font-size:11.5px;color:var(--bc-muted)">Capital ₹ <input class="bc-input" id="bcPortCap" type="number" min="1000" step="1000" value="${store.capital}" style="width:120px;height:28px;margin-left:4px"></label>
          </div>
        </div>
        <form id="bcPosForm" class="bc-form-grid">
          <div class="bc-field"><label>Symbol</label><input class="bc-input" id="pfSym" required list="pfSymList" value="${BC.esc(snap.selected || '')}" placeholder="RELIANCE"><datalist id="pfSymList">${snap.active.slice(0, 400).map(x => `<option value="${BC.esc(x.symbol)}"></option>`).join('')}</datalist></div>
          <div class="bc-field"><label>Entry Date</label><input class="bc-input" id="pfDate" type="date" value="${snap.latest || new Date(Date.now() + 19800000).toISOString().slice(0, 10)}"></div>
          <div class="bc-field"><label>Entry ₹</label><input class="bc-input" id="pfEntry" type="number" step="0.01" min="0.01" required value="${snap.metricsMap.get(snap.selected)?.close?.toFixed(2) || ''}"></div>
          <div class="bc-field"><label>Qty</label><input class="bc-input" id="pfQty" type="number" step="1" min="1" required placeholder="50"></div>
          <div class="bc-field"><label>Stop ₹</label><input class="bc-input" id="pfStop" type="number" step="0.01" min="0" placeholder="Optional"></div>
          <div class="bc-field"><label>Target ₹</label><input class="bc-input" id="pfTarget" type="number" step="0.01" min="0" placeholder="Optional"></div>
          <div class="bc-field"><label>Setup Tag</label><input class="bc-input" id="pfTag" placeholder="VCP / Pullback"></div>
          <div class="bc-field"><button class="bc-btn primary" type="submit">+ Add Position</button></div>
        </form>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Open Positions (${rows.length})</h2><span class="bc-panel-meta">Stored locally in this browser</span></div>
          ${!rows.length ? `<div class="bc-empty">No open positions yet. Add one above or send a sized trade from the Position Sizer tab.</div>` : `
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr>
                <th>Symbol</th><th class="num">Qty</th><th class="num">Entry ₹</th><th class="num">LTP ₹</th><th class="num">Stop ₹</th><th class="num">Weight</th><th class="num">P&amp;L ₹</th><th class="num">R-Mult</th><th class="num">Days</th><th class="num">Manage</th>
              </tr></thead>
              <tbody>
                ${rows.map(r => {
                  const rf = window.BCRedFlags?.analyze ? window.BCRedFlags.analyze(r.symbol, { mc: BC.getMcSnapshot(), tech: snap.metricsMap.get(r.symbol), events: (BC.getModule('hub')?.loadEvents?.()?.events || []).filter(e => e.symbol === r.symbol), deals: (BC.getModule('hub')?.getDealsBySym?.()?.get(r.symbol) || []) }) : null;
                  const rfBadge = rf && rf.score > 0 ? ` <span class="bc-pill ${rf.level === 'CRITICAL' ? 'neg' : rf.level === 'ELEVATED' ? 'warn' : ''}" title="${BC.esc(rf.flags.map(f => f.label).join(' · '))}" style="font-size:9.5px;padding:1px 5px">${BC.esc(rf.level)} ${rf.score}</span>` : '';
                  return `<tr>
                  <td><button class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button>${rfBadge}${r.tag ? `<div class="muted">${BC.esc(r.tag)}</div>` : ''}</td>
                  <td class="num">${r.qty}</td>
                  <td class="num">${BC.fmt(r.entry, 2)}</td>
                  <td class="num">${BC.fmt(r.ltp, 2)}${r.hasLive ? '' : '<div class="muted">at cost</div>'}</td>
                  <td class="num">${r.stop > 0 ? BC.fmt(r.stop, 2) : '—'}${r.issues.length ? `<div class="bc-neg">${BC.esc(r.issues.join(' · '))}</div>` : ''}</td>
                  <td class="num">${BC.fmt(r.wt, 1)}%</td>
                  <td class="num ${BC.clsSign(r.pnl)}">${BC.fmtINR(r.pnl)}<div class="muted">${BC.fmtSigned(r.pnlPct, 1, '%')}</div></td>
                  <td class="num ${BC.clsSign(r.openR)}">${BC.finite(r.openR) ? BC.fmtSigned(r.openR, 2, 'R') : '—'}</td>
                  <td class="num">${BC.finite(r.days) ? r.days : '—'}</td>
                  <td class="num" style="white-space:nowrap">
                    <button class="bc-btn sm" data-edit-stop="${r.idx}">Edit</button>
                    <button class="bc-btn sm" data-close-pos="${r.idx}" data-ltp="${r.ltp}">Close</button>
                    <button class="bc-btn sm danger" data-del-pos="${r.idx}" aria-label="Delete ${BC.esc(r.symbol)}">×</button>
                  </td>
                </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Sector Concentration</h2><span class="bc-panel-meta">% of account capital</span></div>
          ${!secList.length ? `<div class="bc-empty">Sector exposure bars appear when positions are open.</div>` : secList.map(([sec, val]) => {
            const pct = store.capital > 0 ? (val / store.capital) * 100 : 0;
            return `<div style="margin-bottom:10px">
              <div style="display:flex;justify-content:space-between;font-size:12.2px;margin-bottom:4px"><strong>${BC.esc(sec)}</strong><span>${BC.fmtINR(val)} · ${BC.fmt(pct, 1)}%</span></div>
              <div style="height:8px;background:var(--bc-surface-3);border-radius:999px;overflow:hidden"><div style="height:100%;width:${Math.min(100, pct)}%;background:var(--bc-accent);border-radius:999px"></div></div>
            </div>`;
          }).join('')}
        </section>
      </div>`;
  }

  function renderSizer(host, store, snap) {
    const sel = snap.metricsMap.get(sizer.symbol || snap.selected);
    if (!sizer.entry && sel && BC.finite(sel.close)) sizer.entry = sel.close.toFixed(2);
    if (!sizer.stop && sel && BC.finite(sel.close)) sizer.stop = (sel.close * 0.94).toFixed(2);
    if (!sizer.symbol && snap.selected) sizer.symbol = snap.selected;

    const res = BC.positionSize({
      capital: store.capital,
      riskPct: +sizer.riskPct,
      entry: +sizer.entry,
      stop: +sizer.stop,
      target: sizer.target === '' ? NaN : +sizer.target,
      includeCharges: sizer.charges,
    });

    return `
      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Position Sizing Inputs</h2><span class="bc-panel-meta">Fixed-fractional risk model</span></div>
          <div class="bc-form-grid">
            <div class="bc-field"><label>Symbol</label><input class="bc-input" id="szSym" value="${BC.esc(sizer.symbol)}" placeholder="SYMBOL"></div>
            <div class="bc-field"><label>Account Capital ₹</label><input class="bc-input" id="szCap" type="number" min="1000" step="1000" value="${store.capital}"></div>
            <div class="bc-field"><label>Risk per Trade %</label><input class="bc-input" id="szRisk" type="number" min="0.1" max="10" step="0.1" value="${sizer.riskPct}"></div>
            <div class="bc-field"><label>Entry Price ₹</label><input class="bc-input" id="szEntry" type="number" min="0.01" step="0.01" value="${sizer.entry}"></div>
            <div class="bc-field"><label>Stop Loss ₹</label><input class="bc-input" id="szStop" type="number" min="0.01" step="0.01" value="${sizer.stop}"></div>
            <div class="bc-field"><label>Target ₹ (optional)</label><input class="bc-input" id="szTarget" type="number" min="0.01" step="0.01" value="${sizer.target}" placeholder="e.g. 3R"></div>
          </div>
          <div class="bc-controls" style="margin-top:12px">
            <label style="font-size:12.4px;display:inline-flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="szCharges" ${sizer.charges ? 'checked' : ''}> Include illustrative Indian delivery charges (STT, stamp, SEBI, GST)</label>
          </div>
          <div class="bc-controls" style="margin-top:14px">
            <button class="bc-btn primary" id="szAddPos" ${!res || !res.qty ? 'disabled' : ''}>Send to Open Positions</button>
            <button class="bc-btn" id="szCopyPlan" ${!res ? 'disabled' : ''}>Copy Trade Plan</button>
            <button class="bc-btn" id="szSnapDec" ${!sizer.symbol ? 'disabled' : ''}>Log Immutable Snapshot</button>
          </div>
          <p class="bc-note" style="margin-top:12px">Illustrative delivery estimate only (0.1% STT each side + stamp/exchange/SEBI/GST, zero brokerage assumption). Verify against your broker contract note.</p>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Sizing Output</h2><span class="bc-panel-meta">Risk-controlled quantity</span></div>
          ${!res ? `<div class="bc-empty">Enter valid Entry and Stop prices with Entry greater than Stop.</div>` : `
          <div class="bc-kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
            <div class="bc-kpi"><small>Suggested Quantity</small><strong>${BC.fmt(res.qty, 0)} sh</strong><span>${res.capped ? 'Capped by 100% capital (raw ' + res.rawQty + ')' : 'Exact risk-based size'}</span></div>
            <div class="bc-kpi"><small>Position Value</small><strong>${BC.fmtINR(res.positionVal)}</strong><span>${BC.fmt(res.allocationPct, 1)}% of capital</span></div>
            <div class="bc-kpi"><small>Max Loss (incl. charges)</small><strong class="bc-neg">${BC.fmtINR(res.actualRisk)}</strong><span>${BC.fmt(res.actualRiskPct, 2)}% of capital · Stop ${BC.fmt(res.stopPct, 2)}%</span></div>
            <div class="bc-kpi"><small>Target R : R</small><strong>${BC.finite(res.rr) ? '1 : ' + BC.fmt(res.rr, 2) : '—'}</strong><span>Breakeven ₹${BC.fmt(res.breakeven, 2)}${BC.finite(res.targetProfit) ? ' · Net ' + BC.fmtINR(res.targetProfit) : ''}</span></div>
          </div>
          <div style="margin-top:14px">
            <div style="font-size:11.6px;font-weight:660;color:var(--bc-muted);margin-bottom:8px;text-transform:uppercase;letter-spacing:0.03em">R-Multiple Target Ladder</div>
            <div class="bc-ladder">
              ${res.ladders.map(l => `<div class="bc-ladder-step"><small>${l.r}R TARGET</small><strong>₹${BC.fmt(l.price, 2)}</strong><span>+${BC.fmt(l.pctGain, 1)}% · ${BC.fmtINR(l.profit)}</span></div>`).join('')}
            </div>
          </div>`}
        </section>
      </div>
      ${(() => {
        const TP = window.BCTradePlanner;
        const PS = window.BCPortfolioSim;
        if (!TP?.buildTradePlan) return '';
        const symCode = (sizer.symbol || snap.selected || '').trim().toUpperCase();
        const st = snap.metricsMap.get(symCode);
        if (!symCode || !st) return '';
        const bars = snap.series(symCode) || [];
        const events = (BC.getLiveEvents?.()?.events || BC.getEventsSnapshot?.()?.events || []);
        const reg = window.BCRegime?.getPrimary?.(snap)?.adaptiveState || window.BCRegime?.getPrimary?.(snap)?.label || 'Unknown';
        const stopMethod = sizer.stopMethod || 'base_low';
        const bookSummary = PS?.analyzeBook ? PS.analyzeBook({ capital: store.capital, positions: store.positions, metricsMap: snap.metricsMap, seriesFn: s => snap.series(s), events }) : null;
        const plan = TP.buildTradePlan({
          symbol: symCode,
          bars,
          stockMeta: st,
          events,
          portfolioState: { availableCapital: bookSummary?.availableCapital ?? store.capital, currentHeatPct: bookSummary?.currentHeatPct ?? 0 },
          stopMethod,
          customStop: sizer.stop,
          capital: store.capital,
          riskBudgetPct: +sizer.riskPct || 0.5,
          slippageBps: 15,
          marketRegimeLabel: reg,
        });
        if (!plan.ok) return '';
        const primaryCap = window.BCRegime?.getPrimary?.(snap)?.exposureCapPct;
        const suit = PS?.evaluateOpportunitySuitability && bookSummary ? PS.evaluateOpportunitySuitability({
          symbol: symCode,
          stockQualityScore: null,
          entryPrice: plan.currentPrice,
          stopPrice: plan.invalidationLevel,
          qty: plan.positionSize,
          sector: st.sector || st.industry,
          bookAnalysis: bookSummary,
          seriesFn: s => snap.series(s),
          upcomingEarnings: !!plan.upcomingResults,
          exposureCapPct: Number.isFinite(Number(primaryCap)) ? Number(primaryCap) : null,
          accountConfigured: !!(store && Number.isFinite(Number(store.capital)) && Number(store.capital) > 0),
        }) : null;
        return `<section class="bc-panel" style="margin-top:12px">
          <div class="bc-panel-head">
            <div><h2>Phase 7 Trade Plan Engine — ${BC.esc(symCode)}</h2><div class="bc-sub">${BC.esc(plan.setupType)} (${BC.esc(plan.setupStage)}) · Uncapped structural stop distance</div></div>
            <label style="font-size:11.5px">Stop Method
              <select class="bc-select" id="szStopMethod" style="height:28px;margin-left:6px">
                ${TP.STOP_METHODS.map(m => `<option value="${BC.esc(m.id)}" ${m.id === stopMethod ? 'selected' : ''}>${BC.esc(m.label)}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="bc-kpis" style="margin-bottom:10px">
            <div class="bc-kpi"><small>Pivot / Permitted Zone</small><strong>₹${plan.pivot}</strong><span>Entry ${plan.entryRange} (Max ₹${plan.maxPermittedEntry})</span></div>
            <div class="bc-kpi"><small>Stop (${BC.esc(plan.stopMethod)})</small><strong class="bc-neg">₹${plan.invalidationLevel ?? '—'}</strong><span>Actual distance: ${plan.distanceToStopPct ?? '—'}% (ATR ₹${plan.atr14 ?? '—'})</span></div>
            <div class="bc-kpi"><small>Budgeted Qty &amp; Risk</small><strong>${plan.positionSize} sh (₹${Math.round(plan.capitalRequired).toLocaleString('en-IN')})</strong><span>Heat +${plan.portfolioRiskPct}% · ${BC.esc(plan.sizingCapReason)}</span></div>
            <div class="bc-kpi"><small>Portfolio Suitability</small><strong class="${suit?.portfolioSuitability === 'UNSUITABLE' ? 'bc-neg' : suit?.portfolioSuitability === 'CAUTION' ? 'bc-warn-txt' : 'bc-pos'}">${BC.esc(suit?.portfolioSuitability || plan.qualityPanel.portfolioSuitability)}</strong><span>${BC.esc(suit?.reasons?.[0] || '')}</span></div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
            <div class="bc-panel" style="padding:10px;margin:0">
              <div style="font-weight:700;font-size:12px;margin-bottom:6px">7-Dimension Trade Quality Panel</div>
              <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 10px;font-size:11px">
                <span class="muted">Entry quality:</span><strong>${BC.esc(plan.qualityPanel.entryQuality)}</strong>
                <span class="muted">Stop quality:</span><strong>${BC.esc(plan.qualityPanel.stopQuality)}</strong>
                <span class="muted">Upside evidence:</span><strong>${BC.esc(plan.qualityPanel.upsideEvidence)}</strong>
                <span class="muted">Liquidity:</span><strong>${BC.esc(plan.qualityPanel.liquidity)}</strong>
                <span class="muted">Event risk:</span><strong>${BC.esc(plan.qualityPanel.eventRisk)}</strong>
                <span class="muted">Market regime:</span><strong>${BC.esc(plan.qualityPanel.marketConditions)}</strong>
                <span class="muted">Charges + slip:</span><strong>₹${plan.estChargesAndSlippage.statutoryCharges} fees + ₹${plan.estChargesAndSlippage.roundTripSlippageRs} slip</strong>
              </div>
            </div>
            <div class="bc-panel" style="padding:10px;margin:0">
              <div style="font-weight:700;font-size:12px;margin-bottom:6px">Alternative Stops &amp; Mathematical R Scenarios</div>
              <div style="font-size:11px;margin-bottom:6px"><strong>Stops:</strong> ${Object.entries(plan.alternativeStops).filter(([,v])=>v!=null).map(([k,v])=>`${BC.esc(k)}: ₹${v}`).join(' · ')}</div>
              <div style="font-size:11px"><strong>Math scenarios (not predictions):</strong> ${plan.scenariosR.map(s=>`${s.multiple} ₹${s.price} (+${s.pctAboveEntry}%${s.estNetRupees!=null?', ~₹'+s.estNetRupees.toLocaleString('en-IN'):''})`).join(' · ') || '—'}</div>
              ${plan.reasonsToAvoid.length ? `<div class="bc-note warn" style="margin-top:8px;padding:6px"><strong>Reasons to avoid / caution:</strong> ${plan.reasonsToAvoid.map(r => BC.esc(r)).join('; ')}</div>` : ''}
            </div>
          </div>
        </section>`;
      })()}
      `;
  }

  function renderEquity(host, store) {
    const stats = BC.tradeMetrics(store.closed);
    const eq = [store.capital];
    let cur = store.capital;
    for (const t of store.closed) { if (BC.finite(t?.pnl)) { cur += t.pnl; eq.push(cur); } }
    const dd = BC.maxDrawdown(eq);
    const rVals = store.closed.map(t => t.r).filter(BC.finite);

    return `
      <div class="bc-kpis">
        <div class="bc-kpi"><small>Realized P&amp;L</small><strong class="${BC.clsSign(stats.totalPnl)}">${BC.fmtINR(stats.totalPnl)}</strong><span>${stats.count} closed trades</span></div>
        <div class="bc-kpi"><small>Win Rate</small><strong>${BC.finite(stats.winRate) ? BC.fmt(stats.winRate, 1) + '%' : '—'}</strong><span>${stats.wins}W / ${stats.losses}L · Streak ${stats.maxWinStreak}W / ${stats.maxLossStreak}L</span></div>
        <div class="bc-kpi"><small>Profit Factor</small><strong>${stats.profitFactor === Infinity ? '∞' : BC.fmt(stats.profitFactor, 2)}</strong><span>Gross +${BC.fmtINR(stats.grossWin)} / -${BC.fmtINR(stats.grossLoss)}</span></div>
        <div class="bc-kpi"><small>Expectancy (R)</small><strong class="${BC.clsSign(stats.expectancyR)}">${BC.finite(stats.expectancyR) ? BC.fmtSigned(stats.expectancyR, 2, 'R') : '—'}</strong><span>Avg W ${BC.fmt(stats.avgWinR, 2)}R · L ${BC.fmt(stats.avgLossR, 2)}R</span></div>
        <div class="bc-kpi"><small>Max Drawdown</small><strong class="bc-neg">${BC.fmt(dd.maxDD, 2)}%</strong><span>Peak-to-trough closed equity</span></div>
      </div>

      <div class="bc-grid-even">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Cumulative Equity Curve</h2><span class="bc-panel-meta">₹${BC.fmt(store.capital, 0)} start</span></div>
          <div class="bc-svg-box">${equitySVG(eq, 'Equity curve', 'var(--bc-accent)')}</div>
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Underwater Drawdown</h2><span class="bc-panel-meta">Max ${BC.fmt(dd.maxDD, 2)}%</span></div>
          <div class="bc-svg-box">${equitySVG(dd.curve, 'Drawdown %', 'var(--bc-neg)')}</div>
        </section>
      </div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Closed Trades Ledger</h2><span class="bc-panel-meta">Avg hold: ${BC.finite(stats.avgDays) ? BC.fmt(stats.avgDays, 1) + ' days' : '—'}</span></div>
          ${!store.closed.length ? `<div class="bc-empty">Close an open position to start tracking realized equity, expectancy, and drawdown.</div>` : `
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr><th>Symbol</th><th>Exit</th><th class="num">Qty</th><th class="num">Entry ₹</th><th class="num">Exit ₹</th><th class="num">Net P&amp;L ₹</th><th class="num">R-Mult</th><th class="num">Del</th></tr></thead>
              <tbody>
                ${[...store.closed].reverse().map((t, revI) => {
                  const origIdx = store.closed.length - 1 - revI;
                  return `<tr>
                    <td><strong>${BC.esc(t.symbol)}</strong>${t.tag ? `<div class="muted">${BC.esc(t.tag)}</div>` : ''}</td>
                    <td>${BC.esc(t.exitDate || '—')}</td>
                    <td class="num">${t.qty}</td>
                    <td class="num">${BC.fmt(t.entry, 2)}</td>
                    <td class="num">${BC.fmt(t.exit, 2)}</td>
                    <td class="num ${BC.clsSign(t.pnl)}">${BC.fmtINR(t.pnl)}</td>
                    <td class="num ${BC.clsSign(t.r)}">${BC.finite(t.r) ? BC.fmtSigned(t.r, 2, 'R') : '—'}</td>
                    <td class="num"><button class="bc-btn sm danger" data-del-closed="${origIdx}" aria-label="Delete closed trade">×</button></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>R-Multiple Distribution</h2><span class="bc-panel-meta">Best ${BC.finite(stats.bestR) ? BC.fmtSigned(stats.bestR, 2, 'R') : '—'} · Worst ${BC.finite(stats.worstR) ? BC.fmtSigned(stats.worstR, 2, 'R') : '—'}</span></div>
          <div class="bc-svg-box">${rHistSVG(rVals)}</div>
        </section>
      </div>`;
  }

  function renderRiskXRay(store, snap) {
    BC.ensureLiveOverlays?.();
    const mc = BC.getMcSnapshot();
    const eventsData = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const dealsBySym = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
    const allDeals = BC.getModule('flows')?.getAllDeals?.() || BC.getAllDeals?.() || [];
    const posBySym = new Map();
    let totalVal = 0;
    for (const pos of store.positions) {
      const m = snap.metricsMap.get(pos.symbol);
      const ltp = m && !m.excluded && BC.finite(m.close) ? m.close : pos.entry;
      const val = ltp * pos.qty;
      totalVal += val;
      const prev = posBySym.get(pos.symbol) || { symbol: pos.symbol, val: 0, qty: 0, sec: m?.industry || 'Unmapped' };
      prev.val += val;
      prev.qty += pos.qty;
      posBySym.set(pos.symbol, prev);
    }
    const holdings = [...posBySym.values()].sort((a, b) => b.val - a.val);
    const weights = holdings.map(h => totalVal > 0 ? h.val / totalVal : 0);
    const hhi = weights.reduce((a, w) => a + w * w, 0);
    const effN = hhi > 0 ? 1 / hhi : 0;
    const top1Pct = weights.length ? weights[0] * 100 : 0;
    const top3Pct = weights.slice(0, 3).reduce((a, w) => a + w, 0) * 100;

    const cutoffMs = Date.now() - 35 * 86400000;
    const analyzed = holdings.map((h, i) => {
      const symEvents = eventsData.filter(e => e.symbol === h.symbol);
      const symDeals = dealsBySym.get(h.symbol) || allDeals.filter(d => d.symbol === h.symbol);
      const rf = window.BCRedFlags?.analyze
        ? window.BCRedFlags.analyze(h.symbol, { mc, tech: snap.metricsMap.get(h.symbol), events: symEvents, deals: symDeals })
        : { symbol: h.symbol, score: 0, level: 'CLEAN', flags: [] };
      const plRow = mc?.pledge?.[h.symbol];
      const pledge = Array.isArray(plRow) && plRow[1] !== null && plRow[1] !== undefined && typeof plRow[1] !== 'boolean' && String(plRow[1]).trim() !== '' && Number.isFinite(Number(plRow[1])) ? Number(plRow[1]) : null;
      const de = mc.m?.[h.symbol]?.[7];
      return { ...h, wt: weights[i] * 100, rf, pledge, de, symEvents, symDeals };
    });

    const weightedRisk = analyzed.reduce((sum, x) => sum + (x.wt / 100) * (x.rf?.score || 0), 0);
    const critCount = analyzed.filter(x => x.rf?.level === 'CRITICAL').length;
    const highCount = analyzed.filter(x => x.rf?.level === 'ELEVATED').length;
    const recentEvents = analyzed.flatMap(x => x.symEvents.filter(e => !e.date || Date.parse(e.date) >= cutoffMs).slice(0, 4))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 12);
    const recentDeals = analyzed.flatMap(x => x.symDeals.slice(0, 4))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 10);

    // Pairwise correlation matrix across top 6 holdings (real overlapping EOD returns only)
    const corrSyms = holdings.slice(0, 6).map(h => h.symbol);
    const corrMat = corrSyms.length >= 2 ? BC.correlationMatrix(corrSyms, snap.seriesMap, 126) : null;

    if (!holdings.length) {
      return '<section class="bc-panel"><div class="bc-empty">Add open positions (or click "Add from Watchlist") to run Portfolio Risk X-Ray, Red-Flag Audit, and Holding Catalysts.</div></section>';
    }

    return `
      <div class="bc-kpis">
        <div class="bc-kpi"><small>Weighted Red-Flag Score</small><strong class="${weightedRisk >= 45 ? 'bc-neg' : weightedRisk >= 20 ? 'bc-warn-txt' : 'bc-pos'}">${BC.fmt(weightedRisk, 1)} / 100</strong><span>${critCount} critical · ${highCount} elevated holdings</span></div>
        <div class="bc-kpi"><small>Effective Holdings (1/Σw²)</small><strong>${BC.fmt(effN, 2)}</strong><span>of ${holdings.length} unique positions</span></div>
        <div class="bc-kpi"><small>Top-1 / Top-3 Weight</small><strong>${BC.fmt(top1Pct, 1)}% / ${BC.fmt(top3Pct, 1)}%</strong><span>% of deployed MTM value</span></div>
        <div class="bc-kpi"><small>Holding Catalysts (35D)</small><strong>${recentEvents.length} / ${recentDeals.length}</strong><span>filings / bulk &amp; block deals</span></div>
      </div>

      ${(critCount > 0 || top1Pct > 35) ? `<div class="bc-note warn"><strong>Concentration / Governance Check:</strong> ${critCount > 0 ? `${critCount} position(s) carry CRITICAL red flags. ` : ''}${top1Pct > 35 ? `Largest holding (${BC.esc(holdings[0].symbol)}) represents ${BC.fmt(top1Pct, 1)}% of deployed capital.` : ''}</div>` : ''}

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Per-Holding Red-Flag &amp; Balance-Sheet Audit</h2><span class="bc-panel-meta">Deterministic checks via BCRedFlags (zero fabricated scores)</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Symbol</th><th class="num">Weight</th><th>Risk Level</th><th class="num">Score</th><th class="num">D/E</th><th>Active Red-Flag Triggers</th><th class="num">Actions</th></tr></thead>
          <tbody>${analyzed.map(x => {
            const cls = x.rf.level === 'CRITICAL' ? 'neg' : x.rf.level === 'ELEVATED' ? 'warn' : x.rf.level === 'WATCH' ? 'info' : 'pos';
            return `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button><div class="muted" style="font-size:10.5px">${BC.esc(x.sec)}</div></td>
              <td class="num">${BC.fmt(x.wt, 1)}%</td>
              <td><span class="bc-pill ${cls}">${BC.esc(x.rf.level)}</span></td>
              <td class="num"><strong>${x.rf.score}</strong></td>
              <td class="num">${BC.finite(x.de) ? BC.fmt(x.de, 2) + '×' : '—'}</td>
              <td style="font-size:11.5px;max-width:340px">${x.rf.flags.length ? x.rf.flags.map(f => BC.esc(f.label)).join(' · ') : '<span class="muted">No active flags in loaded datasets</span>'}</td>
              <td class="num"><button class="bc-btn sm" data-pf-hub="${BC.esc(x.symbol)}">Deep Dive →</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Recent Filings for Your Holdings</h2><span class="bc-panel-meta">Last 35 days</span></div>
          ${recentEvents.length ? recentEvents.map(ev => {
            const isRisk = window.BCRedFlags?.isRiskFiling?.(ev);
            return `<div class="bc-event" style="padding:8px 0;border-bottom:1px solid var(--bc-line)">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                <span><button class="bc-link-sym" data-pf-hub="${BC.esc(ev.symbol)}">${BC.esc(ev.symbol)}</button>${isRisk ? ' <span class="bc-pill neg" style="font-size:9.5px">RISK</span>' : ''}</span>
                <span class="muted" style="font-size:11px">${BC.esc(ev.date || '')}</span>
              </div>
              <div style="font-size:12px;margin-top:2px">${BC.esc(ev.summary || ev.title || '')}</div>
            </div>`;
          }).join('') : '<div class="bc-empty">No recent filings matched your open holdings in the loaded archive.</div>'}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Holdings Return Correlation (126D)</h2><span class="bc-panel-meta">Pearson r (top 6 by weight)</span></div>
          ${corrMat ? `<div class="bc-table-wrap"><table class="bc-table bc-corr">
            <thead><tr><th></th>${corrSyms.map(s => `<th style="text-align:center">${BC.esc(s)}</th>`).join('')}</tr></thead>
            <tbody>${corrSyms.map((s, i) => `<tr><td><strong>${BC.esc(s)}</strong></td>${corrSyms.map((t, j) => {
              const r = corrMat[i][j];
              const hi = i !== j && BC.finite(r) && r >= 0.7;
              return `<td class="corr-cell ${hi ? 'bc-neg' : ''}" style="text-align:center;font-weight:${hi ? '700' : '500'}">${BC.finite(r) ? BC.fmt(r, 2) : '—'}</td>`;
            }).join('')}</tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-empty">Need ≥ 2 open positions with loaded price histories to compute correlation.</div>'}
          ${recentDeals.length ? `<div style="margin-top:12px"><div class="td-subhead">Bulk / Block Deals in Holdings</div>${recentDeals.map(d => `<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px solid var(--bc-line);font-size:11.5px">
            <span><strong>${BC.esc(d.symbol)}</strong> · ${BC.esc(d.investor || '')}</span>
            <span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${BC.esc(String(d.side || '').toUpperCase())} ₹${BC.fmt(d.valueCr, 1)} cr</span>
          </div>`).join('')}</div>` : ''}
        </section>
      </div>
      ${(() => {
        const PS = window.BCPortfolioSim;
        if (!PS?.analyzeBook || !PS?.simulateConcurrentTrigger) return '';
        const prefix = 'breakouts-swing-v1:' + location.pathname.replace(/index\.html$/, '');
        let pendingPlans = [];
        try {
          const eodP = JSON.parse(localStorage.getItem(prefix + 'plans-eod') || '[]');
          const perP = JSON.parse(localStorage.getItem(prefix + 'plans-personal') || '[]');
          pendingPlans = [...(Array.isArray(eodP) ? eodP : []), ...(Array.isArray(perP) ? perP : [])].filter(p => !p.pass && (!p.bookId || p.bookId === store.id));
        } catch {}
        const bookInfo = PS.analyzeBook({
          capital: store.capital,
          positions: store.positions,
          pendingPlans,
          metricsMap: snap.metricsMap,
          seriesFn: s => snap.series(s),
          events: eventsData,
        });
        const sim = PS.simulateConcurrentTrigger({
          bookAnalysis: bookInfo,
          pendingPlans,
          metricsMap: snap.metricsMap,
          seriesFn: s => snap.series(s),
        });
        return `<section class="bc-panel" style="margin-top:12px">
          <div class="bc-panel-head">
            <h2>What happens if all my planned trades trigger?</h2>
            <span class="bc-panel-meta">${sim.plannedCount} active pending plan(s) + ${holdings.length} open holding(s)</span>
          </div>
          <div class="bc-kpis" style="margin-bottom:10px">
            <div class="bc-kpi"><small>Total Capital Required</small><strong class="${sim.totalCapitalDeployed > store.capital ? 'bc-neg' : ''}">${BC.fmtINR(sim.totalCapitalDeployed)} (${sim.totalDeployedPct}%)</strong><span>Open + ₹${sim.plannedCapitalRequired.toLocaleString('en-IN')} plans</span></div>
            <div class="bc-kpi"><small>Combined Portfolio Heat</small><strong class="${sim.totalHeatPct > 6 ? 'bc-neg' : 'bc-pos'}">${sim.totalHeatPct}%</strong><span>${BC.fmtINR(sim.totalHeatRs)} risk · Fees ~₹${sim.expectedTransactionCosts}</span></div>
            <div class="bc-kpi"><small>Correlated Clusters (r≥0.65)</small><strong>${sim.correlatedPairsCount}</strong><span>${sim.correlatedPairs.slice(0, 2).map(p => `${p.a}↔${p.b} (${p.corr})`).join(', ') || 'None detected'}</span></div>
            <div class="bc-kpi"><small>Rule Violations</small><strong class="${sim.violations.length ? 'bc-neg' : 'bc-pos'}">${sim.violations.length}</strong><span>${sim.violations.length ? 'Check risk limits below' : 'All limits respected'}</span></div>
          </div>
          ${sim.violations.length ? `<div class="bc-note warn" style="margin-bottom:10px">${sim.violations.map(v => `<div>• ${BC.esc(v)}</div>`).join('')}</div>` : ''}
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Stress Scenario (Clearly Labeled Assumptions)</th><th class="num">Est. Loss ₹</th><th class="num">% Capital</th><th>Explicit Assumption</th></tr></thead>
            <tbody>${sim.stressScenarios.map(sc => `<tr>
              <td><strong>${BC.esc(sc.name)}</strong></td>
              <td class="num bc-neg">${BC.fmtINR(sc.lossRs)}</td>
              <td class="num bc-neg">−${sc.lossPctCap}%</td>
              <td style="font-size:11px;white-space:normal">${BC.esc(sc.assumption)}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>`;
      })()}`;
  }

  function renderPerfAndDecisions(host, store, snap) {
    const JI = window.BCJournalIntel;
    if (!JI?.analyzePerformance) return '<section class="bc-panel"><div class="bc-empty">Journal Intelligence module unavailable.</div></section>';
    const prefix = 'breakouts-swing-v1:' + location.pathname.replace(/index\.html$/, '');
    let plans = [];
    try {
      const eodP = JSON.parse(localStorage.getItem(prefix + 'plans-eod') || '[]');
      const perP = JSON.parse(localStorage.getItem(prefix + 'plans-personal') || '[]');
      plans = [...(Array.isArray(eodP) ? eodP : []), ...(Array.isArray(perP) ? perP : [])];
    } catch {}
    const perf = JI.analyzePerformance({
      closedTrades: store.closed,
      plans,
      capital: store.capital,
      seriesFn: s => snap.series(s),
      metricsMap: snap.metricsMap,
      events: (BC.getLiveEvents?.()?.events || BC.getEventsSnapshot?.()?.events || []),
    });
    const m = perf.metrics;
    const ledgerRaw = JI.readLedger();
    const ledgerReport = JI.analyzeDecisionLedger(ledgerRaw, {
      seriesFn: s => snap.series(s),
      realisedTrades: perf.trades,
    });
    const bkTable = (title, list) => `<section class="bc-panel" style="margin:0"><div class="bc-panel-head"><h3>${BC.esc(title)}</h3></div>
      <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Bucket</th><th class="num">Trades</th><th class="num">Win%</th><th class="num">Avg R</th><th class="num">Net ₹</th></tr></thead>
      <tbody>${(list || []).map(g => `<tr><td>${BC.esc(g.name)}</td><td class="num">${g.n}${g.lowSample ? '*' : ''}</td><td class="num">${g.winRatePct ?? '—'}%</td><td class="num ${BC.clsSign(g.avgR)}">${g.avgR != null ? g.avgR + 'R' : '—'}</td><td class="num ${BC.clsSign(g.netPnl)}">${BC.fmtINR(g.netPnl)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No trades recorded.</td></tr>'}</tbody></table></div></section>`;

    return `<div id="bcPerfDecisionsRoot" style="display:flex;flex-direction:column;gap:12px">
      ${perf.lowSample ? `<div class="bc-note info">Small sample note (n=${perf.count} closed trades). Wait for ≥ 15 completed trades before changing core system rules.</div>` : ''}
      <div class="bc-kpis">
        <div class="bc-kpi"><small>Net Expectancy / Profit Factor</small><strong class="${BC.clsSign(m.expectancyR)}">${m.expectancyR != null ? BC.fmtSigned(m.expectancyR, 2, 'R') : '—'} / ${m.profitFactor === Infinity ? '∞' : (m.profitFactor ?? '—')}</strong><span>Win ${m.winRatePct ?? '—'}% (${m.wins}W/${m.losses}L) · Charges ₹${(m.totalCharges || 0).toLocaleString('en-IN')}</span></div>
        <div class="bc-kpi"><small>Avg Winner / Avg Loser</small><strong>${m.avgWinnerRs != null ? BC.fmtINR(m.avgWinnerRs) : '—'} / ${m.avgLoserRs != null ? BC.fmtINR(-m.avgLoserRs) : '—'}</strong><span>Avg W ${m.avgWinR ?? '—'}R · L ${m.avgLossR ?? '—'}R · Streak ${m.maxConsecutiveLosses}L</span></div>
        <div class="bc-kpi"><small>MFE / MAE &amp; Exit Eff.</small><strong>${m.avgMfeR ?? '—'}R / ${m.avgMaeR ?? '—'}R</strong><span>Exit efficiency: ${m.avgExitEfficiencyPct != null ? m.avgExitEfficiencyPct + '%' : '—'} · Slip: ${m.avgEntrySlippagePct != null ? m.avgEntrySlippagePct + '%' : '—'}</span></div>
        <div class="bc-kpi"><small>Max DD / Capital Use</small><strong class="bc-neg">${m.maxDrawdownPct ?? 0}%</strong><span>Util: ${m.capitalUtilizationPct ?? '—'}% · Avg hold ${m.avgHoldingDays ?? '—'}d</span></div>
      </div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Personal Mistake Audit (Supported by Actual Trades)</h2><span class="bc-panel-meta">${perf.mistakes.length} active category(ies)</span></div>
          ${perf.mistakes.length ? `<div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Mistake</th><th class="num">Count</th><th class="num">Est Cost</th><th>Supporting Trades</th></tr></thead><tbody>
            ${perf.mistakes.map(mk => `<tr><td><strong>${BC.esc(mk.label)}</strong></td><td class="num">${mk.count}</td><td class="num bc-neg">${BC.fmtINR(mk.estCostRs)}</td><td style="font-size:11px">${mk.trades.map(t => `${BC.esc(t.symbol)} (${t.date})`).join(', ')}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="bc-empty">Zero recurring rule violations detected across recorded closed trades.</div>'}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Weekly 9-Question Edge Review</h2><span class="bc-panel-meta">Evidence-first self-audit</span></div>
          <div style="display:flex;flex-direction:column;gap:6px;font-size:11.5px;max-height:310px;overflow-y:auto">
            ${perf.weeklyReview9.map(item => `<div style="padding:5px 0;border-bottom:1px solid var(--bc-line)"><strong>${BC.esc(item.q)}</strong><div class="muted">${BC.esc(item.a)}</div></div>`).join('')}
          </div>
        </section>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
        ${bkTable('By Setup', perf.breakdowns.bySetup)}
        ${bkTable('By Market Regime', perf.breakdowns.byRegime)}
        ${bkTable('By Sector', perf.breakdowns.bySector)}
        ${bkTable('By Size / Entry Day / Hold', [...perf.breakdowns.bySize, ...perf.breakdowns.byEntryDay, ...perf.breakdowns.byHoldDuration])}
      </div>

      <section class="bc-panel">
        <div class="bc-panel-head">
          <div><h2>Immutable Decision History &amp; Missed Opportunity Attribution (Phase 11)</h2><div class="bc-sub">Realised P&amp;L is strictly isolated from counterfactual simulations (only triggered pre-set entries count — zero hindsight bias).</div></div>
          <button type="button" class="bc-btn sm primary" id="bcCaptureWlSnaps">Snapshot Watchlist Candidates</button>
        </div>
        <div class="bc-note info" style="margin-bottom:10px">
          <strong>Realised vs Counterfactual:</strong> Realised Trades Avg R = <strong>${ledgerReport.realisedPerformanceOnly.avgR ?? '—'}R</strong> (n=${ledgerReport.realisedPerformanceOnly.tradesN}) vs Hypothetical Qualified Triggered Avg R = <strong>${ledgerReport.hypotheticalBenchmarkOnly.allQualifiedAvgR ?? '—'}R</strong> (n=${ledgerReport.hypotheticalBenchmarkOnly.allQualifiedTriggeredN}; Skipped triggered Avg R = <strong>${ledgerReport.hypotheticalBenchmarkOnly.skippedAvgR ?? '—'}R</strong>). ${BC.esc(ledgerReport.hypotheticalBenchmarkOnly.attributionNote)}
        </div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th>Symbol</th><th>Immutable Snapshot</th><th>Decision Category</th><th>Hindsight-Free Outcome</th></tr></thead>
          <tbody>${ledgerReport.items.length ? [...ledgerReport.items].reverse().slice(0, 50).map(item => `<tr>
            <td>${BC.esc(item.date)}</td>
            <td><button type="button" class="bc-link-sym" data-open="${BC.esc(item.symbol)}">${BC.esc(item.symbol)}</button><div class="muted" style="font-size:10px">${BC.esc(item.setupStage)} · RS ${item.rs ?? '—'}</div></td>
            <td style="font-size:11px">Px ₹${item.price} · Pivot ₹${item.pivot} · Stop ₹${item.stop} · Regime: ${BC.esc(item.marketRegime)}</td>
            <td><select class="bc-select" data-dec-cat="${BC.esc(item.id)}" style="height:26px;font-size:11px">${JI.CATEGORIES.map(c => `<option value="${BC.esc(c)}" ${c === item.category ? 'selected' : ''}>${BC.esc(c)}</option>`).join('')}</select></td>
            <td style="font-size:11px">${item.counterfactual.triggered ? `<span class="${BC.clsSign(item.counterfactual.rMult)}">Triggered ${BC.esc(item.counterfactual.entryDate)} → ${item.counterfactual.rMult}R (${item.counterfactual.netRetPct}%) · ${BC.esc(item.counterfactual.outcomeReason)}</span>` : `<span class="muted">${BC.esc(item.counterfactual.reason)}</span>`}</td>
          </tr>`).join('') : '<tr><td colspan="5" class="bc-empty">No immutable decision snapshots yet. Save a trade plan or click "Snapshot Watchlist Candidates".</td></tr>'}</tbody>
        </table></div>
      </section>
    </div>`;
  }

  function renderLabBook(book) {
    const isAlpha = book.id === VIRTUAL_ALPHA;
    const stats = book.stats || {};
    const q = labQuery.trim().toUpperCase();
    const matchQ = r => !q || String(r.symbol || '').includes(q) || String(r.setup || '').toUpperCase().includes(q) || String(r.reason || r.source || '').toUpperCase().includes(q);
    const openRows = (book.open || []).filter(matchQ);
    const closedRows = (book.closed || []).filter(matchQ);
    const showOpen = labFilter === 'all' || labFilter === 'open';
    const showClosed = labFilter === 'all' || labFilter === 'closed';

    // Build chronological cumulative return % curve (assume ₹100 base per closed trade sequence for simple visual)
    const chron = [...(book.closed || [])].filter(c => BC.finite(c.netPct)).sort((a, b) => String(a.exitDate || '').localeCompare(String(b.exitDate || '')));
    let eq = 100000, peak = 100000;
    const eqVals = [eq];
    const ddVals = [0];
    for (const c of chron) {
      eq *= (1 + c.netPct / 1000); // 10% equal-slot illustrative scaling
      if (eq > peak) peak = eq;
      eqVals.push(eq);
      ddVals.push(peak > 0 ? ((eq / peak) - 1) * 100 : 0);
    }
    const rVals = (book.closed || []).map(c => c.r).filter(BC.finite);

    const capSnap = book.capacitySnapshot || null;
    const capStripHtml = capSnap ? `<div class="rd-grid" style="margin-bottom:10px">
      <div class="rd-cell"><small>Open / Max Slots</small><strong>${capSnap.totalCommittedSlots} / ${capSnap.maxSlots}</strong><span>${capSnap.openCount} open · ${capSnap.pendingCount} pending</span></div>
      <div class="rd-cell"><small>Committed Exposure</small><strong>${capSnap.exposureUnknown ? 'Unknown' : '₹' + Math.round(capSnap.totalCommittedExposureRs || 0).toLocaleString('en-IN')}</strong><span>${capSnap.exposureUnknown ? BC.esc('Missing: ' + capSnap.missingExposureSymbols.join(', ')) : `Cap ₹${Math.round(capSnap.maxExposureRs || 0).toLocaleString('en-IN')}`}</span></div>
      <div class="rd-cell"><small>Remaining Budget</small><strong>${capSnap.exposureUnknown ? '—' : '₹' + Math.round(capSnap.remainingExposureRs || 0).toLocaleString('en-IN')}</strong><span>${capSnap.exposureUnknown ? 'Blocked until valued' : `${capSnap.availableSlots} slot(s) free`}</span></div>
      <div class="rd-cell"><small>Open Risk</small><strong>${capSnap.openRiskRs !== null ? '₹' + Math.round(capSnap.openRiskRs).toLocaleString('en-IN') : 'Unknown'}</strong><span>${capSnap.missingRiskSymbols?.length ? BC.esc('Missing: ' + capSnap.missingRiskSymbols.join(', ')) : 'Initial stop basis'}</span></div>
    </div>${capSnap.exposureUnknown ? `<div class="bc-note warn" style="margin-bottom:8px"><strong>Unknown exposure:</strong> ${BC.esc(capSnap.sizingBlockedReason)}</div>` : ''}` : '';

    const openHtml = capStripHtml + (!openRows.length
      ? `<div class="bc-empty">${book.open?.length ? 'No open trades match your filter.' : (isAlpha ? 'No active ALPHA Lab trades recorded yet. Check back after the next EOD refresh or live pivot trigger.' : 'No open Swing Lab VCP trades on the latest snapshot.')}</div>`
      : `<div class="bc-table-wrap"><table class="bc-table compact">
          <thead><tr>
            <th>Symbol</th><th>Setup / Source</th><th>Entry Date</th><th class="num">Entry ₹</th><th class="num">LTP ₹</th><th class="num">Stop ₹</th><th class="num">Target ₹</th><th class="num">Unreal %</th><th class="num">Open R</th><th class="num">Days</th><th class="num">Action</th>
          </tr></thead>
          <tbody>${openRows.map((r, i) => `<tr>
            <td><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}"><strong>${BC.esc(r.symbol)}</strong></button> <span class="bc-pill ${r.status === 'New Signal' || r.status === 'Live ≥ Pivot' ? 'pos' : 'info'}" style="font-size:9.2px;padding:1px 5px">${BC.esc(r.status)}</span></td>
            <td><strong>${BC.esc(r.setup)}</strong><div class="muted" style="font-size:9.8px">${BC.esc(r.source)}</div></td>
            <td class="smr-nowrap">${BC.esc(r.entryDate || '—')}</td>
            <td class="num">${BC.finite(r.entry) ? BC.fmt(r.entry, 2) : '—'}${BC.finite(r.qty) && r.qty > 0 ? `<div class="muted" style="font-size:9.4px">${r.qty} sh${BC.finite(r.riskRs) ? ` · ₹${Math.round(r.riskRs)} risk` : ''}</div>` : ''}</td>
            <td class="num">${BC.finite(r.ltp) ? BC.fmt(r.ltp, 2) : '—'}<div class="muted" style="font-size:9.4px">${r.isLive ? 'delayed live' : r.hasQuote ? 'EOD' : 'at cost'}</div></td>
            <td class="num">${BC.finite(r.stop) && r.stop > 0 ? BC.fmt(r.stop, 2) : '—'}</td>
            <td class="num">${BC.finite(r.target) && r.target > 0 ? BC.fmt(r.target, 2) : '—'}</td>
            <td class="num ${BC.clsSign(r.netPct)}">${BC.finite(r.netPct) ? BC.fmtSigned(r.netPct, 2, '%') : '—'}</td>
            <td class="num ${BC.clsSign(r.r)}">${BC.finite(r.r) ? BC.fmtSigned(r.r, 2, 'R') : '—'}</td>
            <td class="num">${BC.finite(r.days) ? r.days : '—'}</td>
            <td class="num"><button type="button" class="bc-btn sm" data-copy-real="${i}">Copy to Real</button></td>
          </tr>`).join('')}</tbody>
        </table></div>`);

    const closedHtml = !closedRows.length
      ? `<div class="bc-empty">${book.closed?.length ? 'No closed trades match your filter.' : (isAlpha ? 'No closed ALPHA Lab forward trades yet. Triggered paper trades auto-close here on Failed Breakout / Invalidated, Stop Hit, or 20D Time Exit.' : 'No closed Swing Lab trades exported yet — rebuild eod/swinglab.json to populate historical closed VCP trades.')}</div>`
      : `<div class="bc-table-wrap"><table class="bc-table compact">
          <thead><tr>
            <th>Symbol</th><th>Setup</th><th>Entry → Exit</th><th class="num">Entry ₹ → Exit ₹</th><th class="num">Stop ₹</th><th>Reason</th><th class="num">Days</th><th class="num">Net %</th><th class="num">R</th><th>Result</th>
          </tr></thead>
          <tbody>${closedRows.slice(0, 200).map(r => {
            const win = BC.finite(r.netPct) && r.netPct > 0;
            const loss = BC.finite(r.netPct) && r.netPct < 0;
            return `<tr>
              <td><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}"><strong>${BC.esc(r.symbol)}</strong></button></td>
              <td><strong>${BC.esc(r.setup)}</strong><div class="muted" style="font-size:9.6px">${BC.esc(r.source || '')}</div></td>
              <td class="smr-nowrap">${BC.esc(r.entryDate || '—')} → ${BC.esc(r.exitDate || '—')}</td>
              <td class="num smr-nowrap">${BC.finite(r.entry) ? BC.fmt(r.entry, 2) : '—'} → ${BC.finite(r.exit) ? BC.fmt(r.exit, 2) : '—'}</td>
              <td class="num">${BC.finite(r.stop) && r.stop > 0 ? BC.fmt(r.stop, 2) : '—'}</td>
              <td><small>${BC.esc(r.reason || '—')}</small></td>
              <td class="num">${BC.finite(r.days) ? r.days : '—'}</td>
              <td class="num ${BC.clsSign(r.netPct)}"><strong>${BC.finite(r.netPct) ? BC.fmtSigned(r.netPct, 2, '%') : '—'}</strong></td>
              <td class="num ${BC.clsSign(r.r)}">${BC.finite(r.r) ? BC.fmtSigned(r.r, 2, 'R') : '—'}</td>
              <td><span class="bc-pill ${win ? 'pos' : loss ? 'neg' : ''}">${win ? 'Win' : loss ? 'Loss' : 'Flat'}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>`;

    const watchRows = isAlpha && Array.isArray(book.watchlist) ? book.watchlist : [];
    const watchHtml = watchRows.length
      ? `<details class="bc-panel" style="margin-top:12px">
          <summary style="cursor:pointer;font-weight:700">Dated Forward Watchlist Snapshots (${watchRows.length}) — Not Entered Trades</summary>
          <p class="td-meta" style="margin:6px 0 10px">Immutable dated selections (including <code>Pre-breakout</code>, <code>Contracting</code>, and research-only <code>PULLBACK20</code> / <code>EARLY_LEADER</code> picks) tracked from EOD reference close. Separated from Open Trades so Day-0 un-triggered snapshots never masquerade as entered paper trades.</p>
          <div class="bc-table-wrap"><table class="bc-table compact">
            <thead><tr><th>Symbol</th><th>Setup / Lane</th><th>Recorded</th><th class="num">Ref ₹</th><th class="num">Mark ₹</th><th class="num">Stop ₹</th><th class="num">Since Snap</th><th class="num">Days</th></tr></thead>
            <tbody>${watchRows.map(w => `<tr>
              <td><button type="button" class="bc-link-sym" data-open="${BC.esc(w.symbol)}"><strong>${BC.esc(w.symbol)}</strong></button> <span class="bc-pill">Watch</span></td>
              <td><strong>${BC.esc(w.setup)}</strong><div class="muted" style="font-size:9.6px">${BC.esc(w.source || '')}</div></td>
              <td class="smr-nowrap">${BC.esc(w.entryDate || '—')}</td>
              <td class="num">${BC.finite(w.entry) ? BC.fmt(w.entry, 2) : '—'}</td>
              <td class="num">${BC.finite(w.ltp) ? BC.fmt(w.ltp, 2) : '—'}<div class="muted" style="font-size:9.2px">${w.isLive ? 'delayed live' : w.hasQuote ? 'EOD' : 'at ref'}</div></td>
              <td class="num">${BC.finite(w.stop) && w.stop > 0 ? BC.fmt(w.stop, 2) : '—'}</td>
              <td class="num ${BC.clsSign(w.netPct)}">${BC.finite(w.netPct) ? BC.fmtSigned(w.netPct, 2, '%') : '—'}</td>
              <td class="num">${BC.finite(w.days) ? w.days : '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </details>`
      : '';

    const noteText = isAlpha
      ? `Read-only auto book of <strong>confirmed &amp; gated</strong> ALPHA Lab paper trades (Breakout/Retest or live delayed ≥ Pivot passing regime, results-blackout, trap &amp; sector-cap checks; stored in <code>bc-alpha-paper-v1</code>). Un-triggered or research-only dated snapshots (<code>PULLBACK20</code> / <code>EARLY_LEADER</code>) sit separately below. Your real portfolio is untouched.`
      : `Read-only auto book from <strong>Swing Lab</strong> (<code>eod/swinglab.json</code> — filtered VCP <code>3R / 40D</code> strategy${book.costPct ? `, ~${BC.fmt(book.costPct, 2)}% round-trip Indian delivery costs` : ''}). Open trades mark live using delayed market quotes when fresh. Your real portfolio is untouched.`;

    return {
      openRows,
      html: `
        <div class="bc-note info" style="margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <span><strong>${BC.esc(book.name)}</strong> · ${noteText}</span>
            <span class="bc-controls">
              <button type="button" class="bc-btn sm" id="bcLabRefresh">Refresh</button>
              <button type="button" class="bc-btn sm" id="bcLabOpenRoute">Open ${isAlpha ? 'ALPHA Lab' : 'Swing Lab'} ↗</button>
            </span>
          </div>
        </div>

        <div class="bc-kpis">
          <div class="bc-kpi"><small>Current / Open</small><strong>${stats.openCount ?? 0}</strong><span>As of ${BC.esc(book.asOf || '—')}</span></div>
          <div class="bc-kpi"><small>Closed Trades</small><strong>${stats.closedCount ?? 0}</strong><span>All tracked exits</span></div>
          <div class="bc-kpi"><small>Win Rate</small><strong class="${stats.winPct == null ? '' : stats.winPct >= 50 ? 'bc-pos' : 'bc-neg'}">${stats.winPct != null ? BC.fmt(stats.winPct, 1) + '%' : '—'}</strong><span>Closed trades only</span></div>
          <div class="bc-kpi"><small>Avg Net / Trade</small><strong class="${BC.clsSign(stats.avgNetPct)}">${stats.avgNetPct != null ? BC.fmtSigned(stats.avgNetPct, 2, '%') : '—'}</strong><span>${isAlpha ? 'Forward gross mark' : 'Net of delivery costs'}</span></div>
          <div class="bc-kpi"><small>Avg R / PF</small><strong class="${BC.clsSign(stats.avgR)}">${stats.avgR != null ? BC.fmtSigned(stats.avgR, 2, 'R') : '—'}</strong><span>PF ${stats.pf != null ? BC.fmt(stats.pf, 2) : '—'}</span></div>
        </div>

        <section class="bc-panel" style="padding:10px 14px">
          <div class="bc-controls" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
            <div class="ss-seg">
              <button type="button" class="${labFilter === 'all' ? 'active' : ''}" data-labfilter="all">All (${(book.open?.length || 0) + (book.closed?.length || 0)})</button>
              <button type="button" class="${labFilter === 'open' ? 'active' : ''}" data-labfilter="open">Current / Open (${book.open?.length || 0})</button>
              <button type="button" class="${labFilter === 'closed' ? 'active' : ''}" data-labfilter="closed">Closed / Past (${book.closed?.length || 0})</button>
            </div>
            <input class="bc-input" id="bcLabSearch" placeholder="Filter symbol, setup, or exit reason…" value="${BC.esc(labQuery)}" style="max-width:260px;height:30px">
          </div>
        </section>

        ${showOpen ? `<section class="bc-panel">
          <div class="bc-panel-head"><h2>Current / Open Trades (${openRows.length})</h2><span class="bc-panel-meta">Live MTM uses delayed quotes when fresh</span></div>
          ${openRows.length ? openHtml : `<div class="bc-empty">${isAlpha ? 'No triggered &amp; gated ALPHA paper trades open yet. Today\'s Pre-breakout, Contracting, and research-only picks wait until a confirmed Breakout/Retest close or live ≥ Pivot trigger passes regime, blackout &amp; trap checks.' : 'No open Swing Lab trades match your filter.'}</div>`}
        </section>` : ''}

        ${showClosed ? `<section class="bc-panel">
          <div class="bc-panel-head"><h2>All Closed / Past Trades (${closedRows.length})</h2><span class="bc-panel-meta">Newest exit first${closedRows.length > 200 ? ' · showing latest 200' : ''}</span></div>
          ${closedHtml}
        </section>` : ''}
        ${watchHtml}

        ${chron.length >= 2 ? `<div class="bc-grid-2">
          <section class="bc-panel"><div class="bc-panel-head"><h2>Illustrative Equity Curve (10% Equal Slot)</h2><span class="bc-panel-meta">Scaled from ₹1L base · Max DD ${BC.fmt(Math.min(...ddVals), 1)}%</span></div>${equitySVG(eqVals, 'Lab Equity', 'var(--bc-pos)')}</section>
          <section class="bc-panel"><div class="bc-panel-head"><h2>R-Multiple Distribution</h2><span class="bc-panel-meta">${rVals.length} trade(s) with stop recorded</span></div>${rHistSVG(rVals)}</section>
        </div>` : ''}
      `,
    };
  }

  function render(host) {
    labHost = host;
    ensureLabListener();
    const multi = loadAllPortfolios();
    const store = multi.list.find(p => p.id === activePortId) || multi.list[0];
    const isLabView = viewPortId === VIRTUAL_ALPHA || viewPortId === VIRTUAL_SWING;
    const EM = window.BCEntryMonitor;
    if (EM && !EM.getSnapshot()?.alphaDate && !EM.getSnapshot()?.swingDate) {
      EM.refresh?.(false);
    }
    const labBooks = EM?.getLabBooks ? EM.getLabBooks() : null;
    const alphaBook = labBooks?.alpha || { id: VIRTUAL_ALPHA, name: 'ALPHA Lab — Auto Book', asOf: '', open: [], closed: [], stats: { openCount: 0, closedCount: 0 } };
    const swingBook = labBooks?.swing || { id: VIRTUAL_SWING, name: 'Swing Lab — Auto Book', asOf: '', open: [], closed: [], stats: { openCount: 0, closedCount: 0 } };
    const activeLabBook = viewPortId === VIRTUAL_ALPHA ? alphaBook : viewPortId === VIRTUAL_SWING ? swingBook : null;

    const snap = BC.snapshot();
    if (!isLabView && tab === 'risk' && !Object.keys(window.__bcMc?.mc?.m || {}).length && typeof window.__t1EnsureBaselineMetrics === 'function') {
      window.__t1EnsureBaselineMetrics();
    }

    const selectHtml = `<select class="bc-select" id="bcPortPick" style="min-width:210px">
      ${multi.list.map(p => `<option value="${BC.esc(p.id)}" ${!isLabView && p.id === store.id ? 'selected' : ''}>${BC.esc(p.name)} (${p.positions.length} open)</option>`).join('')}
      <optgroup label="Lab Auto Books (Read-Only)">
        <option value="${VIRTUAL_ALPHA}" ${viewPortId === VIRTUAL_ALPHA ? 'selected' : ''}>ALPHA Lab — Auto (${alphaBook.open.length} open · ${alphaBook.closed.length} closed)</option>
        <option value="${VIRTUAL_SWING}" ${viewPortId === VIRTUAL_SWING ? 'selected' : ''}>Swing Lab — Auto (${Number.isFinite(swingBook.filteredOpenCount) ? `${swingBook.filteredOpenCount} sim · ${swingBook.open.length} raw` : `${swingBook.open.length} open`} · ${swingBook.closed.length} closed)</option>
      </optgroup>
    </select>`;

    if (isLabView && activeLabBook) {
      const renderedLab = renderLabBook(activeLabBook);
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head">
          <div>
            <div class="bc-eyebrow">Risk &amp; Execution · Read-Only Lab Tracking</div>
            <h1>Portfolio Intelligence &amp; Risk Desk</h1>
            <p class="bc-sub">Inspect every current and closed trade taken by ALPHA Lab and Swing Lab alongside your personal portfolios — completely isolated from real capital and stop-loss heat.</p>
          </div>
          <div class="bc-head-actions">
            <button class="bc-btn sm" id="bcPortExport">Export JSON</button>
          </div>
        </div>

        <section class="bc-panel" style="padding:10px 14px">
          <div class="bc-controls" style="justify-content:space-between">
            <div class="bc-controls">
              <span style="font-size:11px;font-weight:600;color:var(--bc-muted);text-transform:uppercase;letter-spacing:0.04em">Portfolio</span>
              ${selectHtml}
              <button type="button" class="bc-btn sm" id="bcPortNew">+ New</button>
            </div>
            <span class="bc-pill info">Read-only · Real book untouched</span>
          </div>
        </section>

        ${renderedLab.html}
      </div>`;

      host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
      host.querySelector('#bcPortPick')?.addEventListener('change', e => {
        const val = e.target.value;
        if (val === VIRTUAL_ALPHA || val === VIRTUAL_SWING) {
          viewPortId = val;
          labQuery = '';
          EM?.refresh?.(false);
        } else {
          viewPortId = '';
          activePortId = val;
          multi.activeId = activePortId;
          saveAllPortfolios(multi);
        }
        render(host);
      });
      host.querySelector('#bcPortNew')?.addEventListener('click', () => {
        const name = prompt('New portfolio name:', 'Swing Book ' + (multi.list.length + 1));
        if (!name || !name.trim()) return;
        const id = 'pf-' + Date.now();
        multi.list.push({ id, name: name.trim(), capital: 500000, positions: [], closed: [] });
        viewPortId = '';
        multi.activeId = activePortId = id;
        saveAllPortfolios(multi);
        render(host);
      });
      host.querySelector('#bcPortExport')?.addEventListener('click', () => {
        const fname = viewPortId === VIRTUAL_ALPHA ? 'alpha-lab-auto-book.json' : 'swing-lab-auto-book.json';
        BC.downloadFile(fname, JSON.stringify(activeLabBook, null, 2), 'application/json');
        BC.toast('Lab book exported');
      });
      host.querySelector('#bcLabRefresh')?.addEventListener('click', () => {
        Promise.allSettled([
          window.BCLive?.refresh ? window.BCLive.refresh(true) : Promise.resolve(),
          EM?.refresh ? EM.refresh(true) : Promise.resolve(),
        ]).finally(() => render(host));
      });
      host.querySelector('#bcLabOpenRoute')?.addEventListener('click', () => {
        window.BCHub?.open?.(viewPortId === VIRTUAL_ALPHA ? 'alpha' : 'swinglab');
      });
      host.querySelectorAll('[data-labfilter]').forEach(b => b.onclick = () => {
        labFilter = b.dataset.labfilter || 'all';
        render(host);
      });
      host.querySelector('#bcLabSearch')?.addEventListener('input', e => {
        labQuery = e.target.value;
        const pos = e.target.selectionStart;
        render(host);
        const inp = host.querySelector('#bcLabSearch');
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
      });
      host.querySelectorAll('[data-copy-real]').forEach(b => b.onclick = () => {
        const row = renderedLab.openRows[+b.dataset.copyReal];
        if (!row) return;
        sizer.symbol = row.symbol;
        sizer.entry = BC.finite(row.entry) ? String(row.entry) : '';
        sizer.stop = BC.finite(row.stop) && row.stop > 0 ? String(row.stop) : '';
        sizer.target = BC.finite(row.target) && row.target > 0 ? String(row.target) : '';
        viewPortId = '';
        tab = 'sizer';
        BC.toast(`Copied ${row.symbol} into ${store.name} Position Sizer`);
        render(host);
      });
      return;
    }

    const posSyms = [...new Set(store.positions.map(p => p.symbol))].slice(0, 5);
    let corrNote = '';
    if (posSyms.length >= 2) {
      const mat = BC.correlationMatrix(posSyms, snap.seriesMap, 126);
      let hi = null;
      for (let i = 0; i < posSyms.length; i++) for (let j = i + 1; j < posSyms.length; j++) {
        const r = mat[i][j];
        if (BC.finite(r) && (!hi || r > hi.r)) hi = { a: posSyms[i], b: posSyms[j], r };
      }
      if (hi) corrNote = `<div class="bc-note ${hi.r > 0.7 ? 'warn' : 'info'}" style="margin-bottom:10px"><strong>Overlapping exposure check (126D):</strong> Highest pairwise correlation in open positions is <strong>${BC.esc(hi.a)} &amp; ${BC.esc(hi.b)}</strong> (r = ${BC.fmt(hi.r, 2)})${hi.r > 0.7 ? ' — elevated cluster risk.' : ' — diversified.'} <em>Benchmark note: Nifty 50 TRI is not bundled; all data is strictly manual/local.</em></div>`;
    }
    const body = tab === 'positions' ? corrNote + renderPositions(host, store, snap)
      : tab === 'risk' ? renderRiskXRay(store, snap)
      : tab === 'sizer' ? renderSizer(host, store, snap)
      : tab === 'intel' ? renderPerfAndDecisions(host, store, snap)
      : renderEquity(host, store);

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Risk &amp; Execution · Manually Entered Local Data</div>
          <h1>Portfolio Intelligence &amp; Risk Desk</h1>
          <p class="bc-sub">Manage multiple portfolios, audit red-flag &amp; governance exposure, track open swing heat and overlapping correlation, size positions with Indian charges, and monitor closed equity drawdown.</p>
        </div>
        <div class="bc-head-actions">
          <button class="bc-btn sm" id="bcPortExport">Export JSON</button>
          <label class="bc-btn sm" style="cursor:pointer">Import JSON<input type="file" id="bcPortImport" accept=".json,application/json" hidden></label>
        </div>
      </div>

      <section class="bc-panel" style="padding:10px 14px">
        <div class="bc-controls" style="justify-content:space-between">
          <div class="bc-controls">
            <span style="font-size:11px;font-weight:600;color:var(--bc-muted);text-transform:uppercase;letter-spacing:0.04em">Portfolio</span>
            ${selectHtml}
            <button type="button" class="bc-btn sm" id="bcPortNew">+ New</button>
            ${multi.list.length > 1 ? '<button type="button" class="bc-btn sm danger" id="bcPortDel">Delete</button>' : ''}
          </div>
          <button type="button" class="bc-btn sm" id="bcPortFromWl" ${snap.watchlist.size ? '' : 'disabled'}>Add from Watchlist (${snap.watchlist.size})</button>
        </div>
      </section>

      <div class="bc-tabs">
        <button class="${tab === 'positions' ? 'active' : ''}" data-ptab="positions">Open Positions (${store.positions.length})</button>
        <button class="${tab === 'risk' ? 'active' : ''}" data-ptab="risk">Risk X-Ray</button>
        <button class="${tab === 'sizer' ? 'active' : ''}" data-ptab="sizer">Position Sizer &amp; R-Multiple</button>
        <button class="${tab === 'equity' ? 'active' : ''}" data-ptab="equity">Equity &amp; Drawdown (${store.closed.length})</button>
        <button class="${tab === 'intel' ? 'active' : ''}" data-ptab="intel">Performance &amp; Decisions</button>
      </div>

      ${body}
    </div>`;

    host.querySelectorAll('[data-ptab]').forEach(b => b.onclick = () => { tab = b.dataset.ptab; render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelectorAll('[data-pf-hub]').forEach(b => b.onclick = () => BC.openStock(b.dataset.pfHub, { targetRoute: 'hub' }));
    host.querySelector('#bcPortPick')?.addEventListener('change', e => {
      const val = e.target.value;
      if (val === VIRTUAL_ALPHA || val === VIRTUAL_SWING) {
        viewPortId = val;
        labQuery = '';
        EM?.refresh?.(false);
      } else {
        viewPortId = '';
        activePortId = val;
        multi.activeId = activePortId;
        saveAllPortfolios(multi);
      }
      render(host);
    });
    host.querySelector('#bcPortNew')?.addEventListener('click', () => {
      const name = prompt('New portfolio name:', 'Swing Book ' + (multi.list.length + 1));
      if (!name || !name.trim()) return;
      const id = 'pf-' + Date.now();
      multi.list.push({ id, name: name.trim(), capital: 500000, positions: [], closed: [] });
      multi.activeId = activePortId = id;
      saveAllPortfolios(multi);
      render(host);
    });
    host.querySelector('#bcPortDel')?.addEventListener('click', () => {
      if (multi.list.length <= 1 || !confirm(`Delete portfolio "${store.name}"?`)) return;
      multi.list = multi.list.filter(p => p.id !== store.id);
      multi.activeId = activePortId = multi.list[0].id;
      saveAllPortfolios(multi);
      render(host);
    });
    host.querySelector('#bcPortFromWl')?.addEventListener('click', () => {
      let added = 0;
      const existing = new Set(store.positions.map(p => p.symbol));
      for (const sym of snap.watchlist) {
        if (existing.has(sym)) continue;
        const m = snap.metricsMap.get(sym);
        if (!m || !BC.finite(m.close)) continue;
        store.positions.push({ symbol: sym, date: snap.latest || new Date(Date.now() + 19800000).toISOString().slice(0, 10), entry: Number(m.close.toFixed(2)), qty: 1, stop: 0, target: 0, placeholder: true, tag: 'From Watchlist' });
        added++;
      }
      save(store);
      BC.toast(added ? `Added ${added} watchlist stock(s) (qty 1 placeholder — edit stop/qty)` : 'All watchlist stocks already in portfolio');
      render(host);
    });

    host.querySelector('#bcPortExport').onclick = () => {
      BC.downloadFile('breakout-portfolio-backup.json', JSON.stringify(store, null, 2), 'application/json');
      BC.toast('Portfolio backup downloaded');
    };
    host.querySelector('#bcPortImport').onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (!parsed || !Array.isArray(parsed.positions) || !Array.isArray(parsed.closed)) throw Error('Invalid portfolio schema');
        const impCap = Number(parsed.capital);
        save({ id: store.id, name: store.name, capital: BC.finite(impCap) && impCap > 0 ? impCap : store.capital, positions: parsed.positions, closed: parsed.closed });
        BC.toast('Imported ' + parsed.positions.length + ' open & ' + parsed.closed.length + ' closed trades');
        render(host);
      } catch (err) { BC.toast('Import failed: ' + err.message, 'warn'); }
    };

    const capEl = host.querySelector('#bcPortCap');
    if (capEl) capEl.onchange = () => { const v = +capEl.value; if (v > 0) { store.capital = v; save(store); render(host); } };

    const form = host.querySelector('#bcPosForm');
    if (form) form.onsubmit = e => {
      e.preventDefault();
      const sym = host.querySelector('#pfSym').value.trim().toUpperCase();
      const entry = +host.querySelector('#pfEntry').value;
      const qty = Math.floor(+host.querySelector('#pfQty').value);
      const stop = +host.querySelector('#pfStop').value || 0;
      const target = +host.querySelector('#pfTarget').value || 0;
      const date = host.querySelector('#pfDate').value;
      const tag = host.querySelector('#pfTag').value.trim();
      if (!sym || !BC.finite(entry) || entry <= 0 || !Number.isSafeInteger(qty) || qty <= 0) return;
      store.positions.push({ symbol: sym, date, entry, qty, stop, target, tag });
      save(store); BC.toast('Added ' + sym + ' (' + qty + ' sh)'); render(host);
    };

    host.querySelectorAll('[data-edit-stop]').forEach(b => b.onclick = () => {
      const pos = store.positions[+b.dataset.editStop];
      const next = prompt('Current stop ₹ for ' + pos.symbol, pos.stop || '');
      if (next === null) return;
      const qty = prompt('Confirm share quantity for ' + pos.symbol, pos.qty);
      if (qty === null) return;
      if (!Number.isFinite(+next) || +next <= 0 || !Number.isSafeInteger(+qty) || +qty <= 0) {
        BC.toast('Enter a positive stop and whole share quantity.', 'warn'); return;
      }
      if (!(pos.initialStop > 0)) pos.initialStop = pos.stop > 0 ? pos.stop : +next;
      pos.stop = +next; pos.qty = +qty; pos.placeholder = false;
      save(store); render(host);
    });
    host.querySelectorAll('[data-del-pos]').forEach(b => b.onclick = () => {
      store.positions.splice(+b.dataset.delPos, 1); save(store); render(host);
    });
    host.querySelectorAll('[data-close-pos]').forEach(b => b.onclick = () => {
      const idx = +b.dataset.closePos;
      const pos = store.positions[idx];
      const raw = prompt('Exit price ₹ for ' + pos.symbol + ' (' + pos.qty + ' sh):', (+b.dataset.ltp).toFixed(2));
      if (raw === null) return;
      const exitPx = +raw;
      if (!BC.finite(exitPx) || exitPx <= 0) { BC.toast('Invalid exit price', 'warn'); return; }
      const charges = BC.calcIndianCharges(pos.entry, exitPx, pos.qty, true);
      const pnl = (exitPx - pos.entry) * pos.qty - charges;
      const initial = pos.initialStop ?? pos.stop;
      const riskPer = initial > 0 && pos.entry > initial ? pos.entry - initial : NaN;
      const r = BC.finite(riskPer) ? pnl / (riskPer * pos.qty) : null;
      const exitDate = snap.latest || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const days = pos.date ? Math.max(1, Math.round((Date.parse(exitDate) - Date.parse(pos.date)) / 86400000)) : null;
      store.positions.splice(idx, 1);
      store.closed.push({ symbol: pos.symbol, entryDate: pos.date, exitDate, entry: pos.entry, exit: exitPx, qty: pos.qty, charges: Math.round(charges * 100) / 100, pnl: Math.round(pnl * 100) / 100, r: BC.finite(r) ? Math.round(r * 100) / 100 : null, days, tag: pos.tag || '' });
      save(store); BC.toast('Closed ' + pos.symbol + ' · ' + BC.fmtINR(pnl)); render(host);
    });
    host.querySelectorAll('[data-del-closed]').forEach(b => b.onclick = () => {
      store.closed.splice(+b.dataset.delClosed, 1); save(store); render(host);
    });

    // Sizer bindings
    const bindSz = (id, fn) => { const el = host.querySelector(id); if (el) el.onchange = () => { fn(el); render(host); }; };
    bindSz('#szSym', el => { sizer.symbol = el.value.trim().toUpperCase(); });
    bindSz('#szCap', el => { const v = +el.value; if (v > 0) { store.capital = v; save(store); } });
    bindSz('#szRisk', el => { sizer.riskPct = el.value; });
    bindSz('#szEntry', el => { sizer.entry = el.value; });
    bindSz('#szStop', el => { sizer.stop = el.value; });
    bindSz('#szTarget', el => { sizer.target = el.value; });
    bindSz('#szCharges', el => { sizer.charges = el.checked; });
    const szAdd = host.querySelector('#szAddPos');
    if (szAdd) szAdd.onclick = () => {
      const calc = BC.positionSize({ capital: store.capital, riskPct: +sizer.riskPct, entry: +sizer.entry, stop: +sizer.stop, target: sizer.target === '' ? NaN : +sizer.target, includeCharges: sizer.charges });
      if (!calc || !calc.qty) return;
      store.positions.push({ symbol: sizer.symbol || snap.selected || 'TRADE', date: snap.latest || new Date(Date.now() + 19800000).toISOString().slice(0, 10), entry: +sizer.entry, qty: calc.qty, stop: +sizer.stop, target: +sizer.target || 0, tag: 'Sized ' + sizer.riskPct + '%R' });
      save(store); tab = 'positions'; BC.toast('Position added from sizer'); render(host);
    };
    const szCopy = host.querySelector('#szCopyPlan');
    if (szCopy) szCopy.onclick = () => {
      const calc = BC.positionSize({ capital: store.capital, riskPct: +sizer.riskPct, entry: +sizer.entry, stop: +sizer.stop, target: sizer.target === '' ? NaN : +sizer.target, includeCharges: sizer.charges });
      if (!calc) return;
      const text = `${sizer.symbol || 'TRADE'} Plan | Entry ₹${sizer.entry} | Stop ₹${sizer.stop} (${BC.fmt(calc.stopPct, 2)}%) | Qty ${calc.qty} (${BC.fmtINR(calc.positionVal)}, ${BC.fmt(calc.allocationPct, 1)}%) | Max Risk ${BC.fmtINR(calc.actualRisk)} | 2R ₹${BC.fmt(calc.ladders[1].price, 2)} | 3R ₹${BC.fmt(calc.ladders[2].price, 2)}`;
      navigator.clipboard?.writeText(text).then(() => BC.toast('Trade plan copied')).catch(() => BC.toast(text));
    };
    const szStopM = host.querySelector('#szStopMethod');
    if (szStopM) szStopM.onchange = () => { sizer.stopMethod = szStopM.value; render(host); };
    const szSnap = host.querySelector('#szSnapDec');
    if (szSnap) szSnap.onclick = () => {
      const symCode = (sizer.symbol || snap.selected || '').trim().toUpperCase();
      const st = snap.metricsMap.get(symCode);
      if (!symCode || !st) return;
      const reg = window.BCRegime?.getPrimary?.(snap)?.adaptiveState || window.BCRegime?.getPrimary?.(snap)?.label || 'Unknown';
      window.BCJournalIntel?.recordCandidateSnapshot?.({
        symbol: symCode,
        date: snap.latest || new Date().toISOString().slice(0, 10),
        price: +sizer.entry || st.close,
        pivot: +sizer.entry || st.close,
        stop: +sizer.stop || (st.close * 0.94),
        limit: (+sizer.entry || st.close) * 1.03,
        rs: st.rs,
        marketRegime: reg,
        setupStage: 'NEAR PIVOT',
        category: 'Planned but did not enter',
        reason: `Sized ${sizer.riskPct}% risk in Planner`,
      });
      BC.toast(`Immutable snapshot saved for ${symCode}`);
    };
    host.querySelectorAll('[data-dec-cat]').forEach(sel => sel.onchange = () => {
      window.BCJournalIntel?.updateDecisionCategory?.(sel.dataset.decCat, sel.value);
      BC.toast('Decision category updated');
      render(host);
    });
    const capWl = host.querySelector('#bcCaptureWlSnaps');
    if (capWl) capWl.onclick = () => {
      const reg = window.BCRegime?.getPrimary?.(snap)?.adaptiveState || window.BCRegime?.getPrimary?.(snap)?.label || 'Unknown';
      let cnt = 0;
      for (const symCode of snap.watchlist) {
        const m = snap.metricsMap.get(symCode);
        if (!m || !BC.finite(m.close)) continue;
        const pivot = m.high20 || m.close;
        const stop = m.swing?.low || (pivot * 0.93);
        window.BCJournalIntel?.recordCandidateSnapshot?.({
          symbol: symCode,
          date: snap.latest || new Date().toISOString().slice(0, 10),
          price: m.close,
          pivot,
          stop,
          limit: pivot * 1.03,
          rs: m.rs,
          marketRegime: reg,
          setupStage: m.triggered ? 'CONFIRMED BREAKOUT' : 'WATCH',
          category: 'Deliberately skipped',
          reason: 'Watchlist EOD snapshot',
        });
        cnt++;
      }
      BC.toast(cnt ? `Captured ${cnt} immutable watchlist snapshot(s)` : 'Add stocks to Watchlist first');
      render(host);
    };
  }

  BC.register('portfolio', { render, getActivePortfolio, title: 'Portfolio' });
})();
