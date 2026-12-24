/* Breakout Charts T1 v2 — Charts Tab (Phase 3: C1–C7)
 * Full native canvas candlestick chart + volume, 1D/1W/1M, 3M/6M/1Y/All, zoom/pan/reset,
 * SMA 20/50/200, RS line, base/pivot, drawing tools, candle replay, technical stats row,
 * and open/close resizable right panel (bottom sheet on mobile) with Financials, Business,
 * Trade Plan (saved to breakouts-research-v1), and published concall summary links.
 */
(() => {
  'use strict';
  const { esc, fmtNum, fmtInt, fmtINR, statusBadge, sourceStrip, renderLoading, renderEmpty } = window.T1UI;
  const State = window.T1State;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const Chart = window.T1Chart;
  const BC = window.BC;

  let activeChart = null;
  let liveQuoteTimer = null;
  let liveQuoteController = null;
  let liveQuoteRequest = 0;
  const LIVE_QUOTE_WORKER = 'https://yahoo-proxy.breakoutcharts18.workers.dev/';

  function stopLiveQuote() {
    liveQuoteRequest++;
    if (liveQuoteTimer) window.clearInterval(liveQuoteTimer);
    liveQuoteTimer = null;
    if (liveQuoteController) liveQuoteController.abort();
    liveQuoteController = null;
  }

  function parseLiveQuote(payload, requestedSymbol) {
    const quote = payload?.chart?.result?.[0] || payload?.quoteResponse?.result?.[0] ||
      payload?.result?.[0] || payload?.data?.quote || payload?.data?.result?.[0] ||
      payload?.quote || payload?.data || payload;
    if (!quote || typeof quote !== 'object' || payload?.chart?.error) {
      throw Error(payload?.chart?.error?.description || 'No quote returned');
    }
    const meta = quote.meta || quote;
    const returned = String(quote.symbol || meta.symbol || requestedSymbol).toUpperCase();
    if (returned !== requestedSymbol && returned !== requestedSymbol.replace(/\.(NS|BO)$/, '')) {
      throw Error('Quote symbol mismatch');
    }
    const raw = value => value && typeof value === 'object' && 'raw' in value ? value.raw : value;
    const price = Number(raw(meta.regularMarketPrice ?? meta.price ?? meta.lastPrice ?? quote.price));
    if (!Number.isFinite(price) || price <= 0) throw Error('Invalid quote price');
    const previous = Number(raw(meta.chartPreviousClose ?? meta.previousClose ??
      meta.regularMarketPreviousClose ?? quote.previousClose));
    const stamp = raw(meta.regularMarketTime ?? meta.timestamp ?? meta.time ??
      quote.regularMarketTime ?? quote.timestamp);
    const timestamp = Number.isFinite(Number(stamp))
      ? new Date(Number(stamp) < 1e12 ? Number(stamp) * 1000 : Number(stamp))
      : (typeof stamp === 'string' ? new Date(stamp) : null);
    if (!timestamp || !Number.isFinite(timestamp.getTime())) throw Error('Quote timestamp unavailable');
    const ageMs = Date.now() - timestamp.getTime();
    if (ageMs < -5 * 60 * 1000) throw Error('Quote timestamp is in the future');
    if (ageMs > 15 * 60 * 1000) throw Error('Quote is stale (older than 15 minutes)');
    return {
      price,
      changePct: Number.isFinite(previous) && previous > 0 ? (price / previous - 1) * 100 : null,
      timestamp,
    };
  }

  function startLiveQuote(host, symbol) {
    const node = host.querySelector('#chLiveQuote');
    if (!node) return;
    const request = ++liveQuoteRequest;
    const ticker = symbol.endsWith('.NS') || symbol.endsWith('.BO') ? symbol : symbol + '.NS';
    const refresh = async () => {
      if (!node.isConnected || host.querySelector('#chLiveQuote') !== node ||
          host.querySelector('.symbol-code')?.textContent !== symbol) return;
      if (liveQuoteController) liveQuoteController.abort();
      const controller = new AbortController();
      liveQuoteController = controller;
      node.textContent = 'Indicative quote · checking…';
      try {
        const url = new URL(LIVE_QUOTE_WORKER);
        url.searchParams.set('symbol', ticker);
        const response = await fetch(url, {
          cache: 'no-store', credentials: 'omit', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
        });
        if (!response.ok) throw Error('Quote HTTP ' + response.status);
        const quote = parseLiveQuote(await response.json(), ticker);
        if (request !== liveQuoteRequest || controller.signal.aborted || !node.isConnected) return;
        const price = '₹' + quote.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const change = quote.changePct === null ? '' : ' · ' +
          (quote.changePct > 0 ? '+' : '') + quote.changePct.toFixed(2) + '%';
        const time = quote.timestamp
          ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(quote.timestamp) + ' IST'
          : 'time unavailable';
        node.textContent = 'Indicative Yahoo quote · ' + price + change + ' · ' + time + ' · may be delayed';
        node.style.color = quote.changePct > 0 ? 'var(--up)' : quote.changePct < 0 ? 'var(--down)' : 'var(--muted)';
        node.title = ticker + ' · quote timestamp: ' +
          (quote.timestamp ? quote.timestamp.toISOString() : 'not supplied') +
          '. EOD close, indicators, RS and scanner signals are unchanged.';
      } catch (error) {
        if (request === liveQuoteRequest && !controller.signal.aborted && node.isConnected) {
          node.textContent = 'Indicative Yahoo quote · unavailable';
          node.title = error.message + '. EOD close and analysis remain available.';
          node.style.color = 'var(--muted)';
        }
      }
    };
    refresh();
    liveQuoteTimer = window.setInterval(refresh, 60000);
  }

  let ui = {
    tf: 'D',
    period: 252,
    showMA: true,
    showPivot: true,
    showRS: false,
    tool: 'pan',
    panelOpen: innerWidth > 760,
    panelTab: 'financials', // 'financials' | 'business' | 'plan' | 'concall'
    panelWidth: 360,
    replayActive: false,
    replayPlaying: false,
    replayIdx: 0,
    replayTotal: 0,
  };

  function cleanupChart() {
    if (activeChart) {
      try { activeChart.destroy(); } catch {}
      activeChart = null;
    }
  }

  async function render(host, routeCtx) {
    stopLiveQuote();
    cleanupChart();
    const sym = routeCtx.symbol || State.getSymbol();
    const listCtx = State.getListContext();

    if (!sym) {
      host.innerHTML = `
        <div class="page-head">
          <div>
            <h1 class="page-title">Charts</h1>
            <p class="page-subtitle">Candlesticks, indicators, drawings, candle replay, and company research panel.</p>
          </div>
        </div>
        ${renderEmpty(
          'No stock selected',
          'Search any NSE symbol (⌘K / Ctrl+K), or open a row from Market, Screener, or Groups.',
          `<button type="button" class="btn btn-primary btn-sm" id="chPickBtn">Search symbol</button>
           <a class="btn btn-sm" href="#/screener">Open Screener</a>
           <a class="btn btn-sm" href="#/groups">Browse Groups</a>`
        )}
      `;
      host.querySelector('#chPickBtn')?.addEventListener('click', () => window.T1Topbar.openSearch());
      return;
    }

    host.innerHTML = renderLoading(`Loading ${sym}`, 'Reading OHLCV bars, taxonomy, fundamentals, announcements, and concalls.');

    const [eodRow, bundle] = await Promise.all([
      Data.readEodSymbol(sym),
      Data.getCompanyBundle(sym),
    ]);

    const dailyBars = Array.isArray(eodRow?.rows) ? eodRow.rows : Array.isArray(eodRow?.bars) ? eodRow.bars : [];
    const stats = dailyBars.length ? Chart.computeTechStats(dailyBars) : null;
    const starred = State.isStarred(sym);
    const research = State.getResearchForSymbol(sym);
    const pf = State.getActivePortfolio();
    const hasList = listCtx.list.length > 1;
    const posText = hasList && listCtx.index >= 0 ? `${listCtx.index + 1} / ${listCtx.list.length}` : '';
    const adjustmentNotice = bundle.eodAdjustmentStatus?.excluded
      ? `<div class="card" style="padding:10px;margin:10px 0"><strong>Corporate action unresolved for ${esc(sym)}.</strong> This symbol is excluded from T1 RS, breadth, scan and Groups analytics. Its EOD history may remain unadjusted. As of ${esc(bundle.eodAdjustmentStatus.latest || 'unknown')}.</div>`
      : bundle.eodAdjustmentStatus && !bundle.eodAdjustmentStatus.complete
        ? `<div class="card" style="padding:10px;margin:10px 0">Some symbols have unresolved corporate actions and are excluded from derived analytics. This symbol is not on the unresolved list.</div>`
        : '';

    // C1 Header
    const headerHtml = `
      <div class="symbol-bar">
        <div class="symbol-heading">
          <span class="symbol-code">${esc(sym)}</span>
          ${bundle.sector ? `<span class="badge badge-neutral">${esc([bundle.sector, bundle.group].filter(Boolean).join(' · '))}</span>` : ''}
          ${stats ? `
            <span class="symbol-meta">EOD close</span>
            <span class="price-val tnum" style="font-size:18px;font-weight:600">₹${fmtNum(stats.close, 2)}</span>
            ${Number.isFinite(stats.changePct) ? statusBadge(stats.changePct > 0 ? 'up' : stats.changePct < 0 ? 'down' : 'neutral', `${stats.changePct > 0 ? '+' : ''}${fmtNum(stats.changePct, 2)}%`, stats.changePct > 0 ? '▲' : stats.changePct < 0 ? '▼' : '•') : ''}
            <span class="symbol-meta tnum">EOD as of ${esc(stats.date)}</span>
            <span id="chLiveQuote" class="symbol-meta" role="status" aria-live="polite" style="font-size:11px">Indicative Yahoo quote · checking…</span>
          ` : `<span class="symbol-meta">No local EOD bars</span>`}
          ${posText ? `<span class="symbol-meta tnum">${esc(listCtx.label ? `${listCtx.label} · ` : '')}${esc(posText)}</span>` : ''}
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm ${starred ? 'btn-active' : ''}" id="chStarBtn" aria-pressed="${starred}">${starred ? '★ Saved' : '☆ Watch'}</button>
          ${hasList ? `<button type="button" class="btn btn-sm" id="chPrevBtn" aria-label="Previous stock">← Prev</button>` : ''}
          ${hasList ? `<button type="button" class="btn btn-sm" id="chNextBtn" aria-label="Next stock">Next →</button>` : ''}
          <a class="btn btn-sm" href="${esc(Router.buildHash('fundamentals', { symbol: sym }))}">Fundamentals</a>
          <button type="button" class="btn btn-sm ${ui.panelOpen ? 'btn-active' : ''}" id="chPanelToggle">${ui.panelOpen ? 'Hide panel' : 'Research panel'}</button>
        </div>
      </div>
    `;

    // C4 Stats Row
    const statsRowHtml = `
      <div class="stats-row">
        <div class="stat-mini"><small>Structure</small><strong>${esc(stats ? stats.structure : 'Not available')}</strong></div>
        <div class="stat-mini"><small>RS / 21D Δ</small><strong class="tnum">${stats?.rs != null ? `${stats.rs} (${stats.rsDelta21 != null ? `${stats.rsDelta21 > 0 ? '+' : ''}${stats.rsDelta21}` : '—'})` : 'Not available'}</strong></div>
        <div class="stat-mini"><small>5D Range</small><strong class="tnum">${stats && Number.isFinite(stats.range5d) ? `${fmtNum(stats.range5d, 2)}%` : 'Not available'}</strong></div>
        <div class="stat-mini"><small>5D / 50D Vol</small><strong class="tnum">${stats && Number.isFinite(stats.vol5dRatio) ? `${fmtNum(stats.vol5dRatio, 2)}×` : 'Not available'}</strong></div>
        <div class="stat-mini"><small>Pivot Gap</small><strong class="tnum ${stats && Number.isFinite(stats.gap) ? (stats.gap >= 0 ? 'txt-up' : 'txt-caution') : ''}">${stats && Number.isFinite(stats.gap) ? `${stats.gap > 0 ? '+' : ''}${fmtNum(stats.gap, 2)}%` : 'Not available'}</strong></div>
        <div class="stat-mini"><small>ADR 20</small><strong class="tnum">${stats && Number.isFinite(stats.adr20) ? `${fmtNum(stats.adr20, 2)}%` : 'Not available'}</strong></div>
      </div>
    `;

    host.innerHTML = `
      ${headerHtml}
      ${adjustmentNotice}
      <div id="chartWs" class="chart-workspace ${ui.panelOpen ? '' : 'panel-closed'}" style="--right-panel-w:${ui.panelWidth}px">
        <div class="chart-main">
          <div class="card">
            ${dailyBars.length ? `
              <div class="chart-toolbar">
                <div class="row">
                  ${[['D', '1D'], ['W', '1W'], ['M', '1M']].map(([k, l]) => `<button type="button" class="btn btn-sm ${ui.tf === k ? 'btn-active' : ''}" data-tf="${k}">${l}</button>`).join('')}
                  <span style="width:1px;height:20px;background:var(--border)"></span>
                  ${[[63, '3M'], [126, '6M'], [252, '1Y'], [9999, 'All']].map(([p, l]) => `<button type="button" class="btn btn-sm ${ui.period === p ? 'btn-active' : ''}" data-period="${p}">${l}</button>`).join('')}
                </div>
                <div class="row">
                  <button type="button" class="btn btn-sm ${ui.showMA ? 'btn-active' : ''}" id="chMA">SMA 20/50/200</button>
                  <button type="button" class="btn btn-sm ${ui.showPivot ? 'btn-active' : ''}" id="chPivot">Base &amp; Pivot</button>
                  <button type="button" class="btn btn-sm ${ui.showRS ? 'btn-active' : ''}" id="chRS" title="Requires benchmark series">RS Line</button>
                  <select id="chTool" class="select" style="width:auto;height:32px;font-size:12px" aria-label="Drawing tool">
                    <option value="pan" ${ui.tool === 'pan' ? 'selected' : ''}>Pan / Zoom</option>
                    <option value="level" ${ui.tool === 'level' ? 'selected' : ''}>─ Level</option>
                    <option value="line" ${ui.tool === 'line' ? 'selected' : ''}>╱ Trendline</option>
                    <option value="box" ${ui.tool === 'box' ? 'selected' : ''}>▭ Range Box</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="chUndo">Undo</button>
                  <button type="button" class="btn btn-sm" id="chReplayBtn">Replay</button>
                  <button type="button" class="btn btn-sm" id="chReset">Reset</button>
                </div>
              </div>
              <div class="chart-canvas-wrap"><canvas id="chCanvas"></canvas></div>
              <div id="chLegend" class="chart-legend"></div>
              <div id="chReplayBar" class="replay-bar" hidden>
                <button type="button" class="btn btn-sm" id="rpPrev">‹ Step</button>
                <button type="button" class="btn btn-sm btn-primary" id="rpPlay">Play</button>
                <button type="button" class="btn btn-sm" id="rpNext">Step ›</button>
                <span id="rpStatus" class="card-meta tnum"></span>
                <button type="button" class="btn btn-sm" id="rpExit" style="margin-left:auto">Exit Replay</button>
              </div>
              <div class="card-meta" style="margin-top:8px">Scroll: zoom · Drag: pan · Drawings saved per symbol in <code>breakouts-chart-v2</code></div>
            ` : renderEmpty(
              `No local OHLCV bars for ${sym}`,
              'Import a breakouts-eod-v1 JSON file in Settings → Backup (or sync real history in v1 terminal). Fundamentals, Business, Trade Plan, and published concall links in the right panel work immediately.',
              `<a class="btn btn-sm btn-primary" href="#/settings/backup">Import EOD backup</a>
               <a class="btn btn-sm" href="./v1.html">Open v1 to sync</a>`
            )}
          </div>
          ${statsRowHtml}
        </div>

        <div class="chart-resizer" id="chResizer" title="Drag to resize panel" aria-hidden="true"></div>

        <aside class="chart-right ${ui.panelOpen ? 'sheet-open' : ''}" aria-label="Stock research panel">
          <div class="row-between" style="padding:8px 16px;border-bottom:1px solid var(--border)">
            <strong style="font-size:13px">${esc(sym)} Research</strong>
            <button type="button" class="btn btn-sm" id="chPanelClose" style="height:28px">Close</button>
          </div>
          <div class="panel-tabs" role="tablist" aria-label="Research panel tabs">
            ${[['financials', 'Financials'], ['business', 'Business'], ['plan', 'Trade Plan'], ['concall', 'Concall Summaries']].map(([k, l]) =>
              `<button type="button" class="panel-tab" role="tab" data-ptab="${k}" aria-selected="${ui.panelTab === k}">${l}</button>`
            ).join('')}
          </div>
          <div id="chPanelBody" class="panel-body"></div>
        </aside>
      </div>
    `;

    // Live quote is a separate, possibly delayed overlay; EOD calculations are never rewritten.
    if (stats) startLiveQuote(host, sym);

    // Paint right panel
    paintRightPanel(host.querySelector('#chPanelBody'), bundle, research, pf, stats);

    // Mount canvas chart if EOD bars exist
    if (dailyBars.length) {
      const canvas = host.querySelector('#chCanvas');
      const legend = host.querySelector('#chLegend');
      activeChart = Chart.mount(canvas, legend, {
        symbol: sym,
        dailyBars,
        tf: ui.tf,
        period: ui.period,
        showMA: ui.showMA,
        showPivot: ui.showPivot,
        showRS: ui.showRS,
        onToolChange: t => {
          ui.tool = t;
          const sel = host.querySelector('#chTool');
          if (sel) sel.value = t;
        },
        onReplayChange: (active, playing, idx, total) => {
          const bar = host.querySelector('#chReplayBar');
          const status = host.querySelector('#rpStatus');
          const playBtn = host.querySelector('#rpPlay');
          if (bar) bar.hidden = !active;
          if (status) status.textContent = `Bar ${idx} / ${total}`;
          if (playBtn) playBtn.textContent = playing ? 'Pause' : 'Play';
        },
      });

      host.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => {
        ui.tf = b.dataset.tf;
        activeChart.setTimeframe(ui.tf);
        host.querySelectorAll('[data-tf]').forEach(x => x.classList.toggle('btn-active', x.dataset.tf === ui.tf));
      }));
      host.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => {
        ui.period = Number(b.dataset.period);
        activeChart.setPeriod(ui.period);
        host.querySelectorAll('[data-period]').forEach(x => x.classList.toggle('btn-active', Number(x.dataset.period) === ui.period));
      }));
      host.querySelector('#chMA')?.addEventListener('click', e => { ui.showMA = activeChart.toggleMA(); e.target.classList.toggle('btn-active', ui.showMA); });
      host.querySelector('#chPivot')?.addEventListener('click', e => { ui.showPivot = activeChart.togglePivot(); e.target.classList.toggle('btn-active', ui.showPivot); });
      host.querySelector('#chRS')?.addEventListener('click', e => { ui.showRS = activeChart.toggleRS(); e.target.classList.toggle('btn-active', ui.showRS); if (ui.showRS) State.toast('RS line requires a loaded multi-stock benchmark series.'); });
      host.querySelector('#chTool')?.addEventListener('change', e => { ui.tool = e.target.value; activeChart.setTool(ui.tool); });
      host.querySelector('#chUndo')?.addEventListener('click', () => activeChart.undoDrawing());
      host.querySelector('#chReset')?.addEventListener('click', () => { ui.period = 252; ui.tool = 'pan'; activeChart.reset(); const sel = host.querySelector('#chTool'); if (sel) sel.value = 'pan'; });
      host.querySelector('#chReplayBtn')?.addEventListener('click', () => { if (!activeChart.startReplay()) State.toast('Need at least 35 sessions for candle replay.'); });
      host.querySelector('#rpPrev')?.addEventListener('click', () => activeChart.stepReplay(-1));
      host.querySelector('#rpNext')?.addEventListener('click', () => activeChart.stepReplay(1));
      host.querySelector('#rpPlay')?.addEventListener('click', () => activeChart.togglePlay());
      host.querySelector('#rpExit')?.addEventListener('click', () => activeChart.exitReplay());
    }

    // Header actions
    host.querySelector('#chStarBtn')?.addEventListener('click', () => {
      const next = State.toggleStar(sym);
      State.toast(next ? `${sym} added to watchlist.` : `${sym} removed from watchlist.`);
      render(host, routeCtx);
    });
    host.querySelector('#chPrevBtn')?.addEventListener('click', () => { const p = State.stepSymbol(-1); if (p) Router.navigate('charts', { symbol: p }); });
    host.querySelector('#chNextBtn')?.addEventListener('click', () => { const n = State.stepSymbol(1); if (n) Router.navigate('charts', { symbol: n }); });

    const togglePanel = open => {
      ui.panelOpen = open;
      const ws = host.querySelector('#chartWs');
      const aside = host.querySelector('.chart-right');
      const btn = host.querySelector('#chPanelToggle');
      ws?.classList.toggle('panel-closed', !open);
      aside?.classList.toggle('sheet-open', open);
      if (btn) {
        btn.classList.toggle('btn-active', open);
        btn.textContent = open ? 'Hide panel' : 'Research panel';
      }
      setTimeout(() => activeChart?.draw(), 50);
    };
    host.querySelector('#chPanelToggle')?.addEventListener('click', () => togglePanel(!ui.panelOpen));
    host.querySelector('#chPanelClose')?.addEventListener('click', () => togglePanel(false));

    // Panel tabs
    host.querySelectorAll('[data-ptab]').forEach(tab => {
      tab.addEventListener('click', () => {
        ui.panelTab = tab.dataset.ptab;
        host.querySelectorAll('[data-ptab]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.ptab === ui.panelTab)));
        paintRightPanel(host.querySelector('#chPanelBody'), bundle, State.getResearchForSymbol(sym), pf, stats);
      });
    });

    // Desktop drag-to-resize handle
    const resizer = host.querySelector('#chResizer');
    const ws = host.querySelector('#chartWs');
    resizer?.addEventListener('pointerdown', e => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = ui.panelWidth;
      const onMove = ev => {
        ui.panelWidth = Math.max(280, Math.min(560, startW + (startX - ev.clientX)));
        ws?.style.setProperty('--right-panel-w', ui.panelWidth + 'px');
        activeChart?.draw();
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  function paintRightPanel(body, b, research, pf, stats) {
    if (!body) return;
    if (ui.panelTab === 'financials') {
      const h0 = b.holdings[0] || null;
      const pl = b.pledgeRow;
      const qRows = b.quarters.slice(0, 6);
      const anns = b.announcements.slice(0, 8);
      body.innerHTML = `
        <div class="stack">
          <div class="card-meta">Source: ${esc(b.basisLabel)}</div>
          <div class="grid grid-2">
            <div class="stat-mini"><small>Promoter Holding</small><strong class="tnum">${h0 && Number.isFinite(h0[1]) ? `${fmtNum(h0[1], 2)}%` : 'Not available'}</strong></div>
            <div class="stat-mini"><small>Promoter Pledge</small><strong class="tnum">${pl && Number.isFinite(pl[1]) ? `${fmtNum(pl[1], 2)}%` : 'Not available'}</strong></div>
            <div class="stat-mini"><small>FII Holding</small><strong class="tnum">${h0 && Number.isFinite(h0[2]) ? `${fmtNum(h0[2], 2)}%` : 'Not available'}</strong></div>
            <div class="stat-mini"><small>DII Holding</small><strong class="tnum">${h0 && Number.isFinite(h0[3]) ? `${fmtNum(h0[3], 2)}%` : 'Not available'}</strong></div>
          </div>

          <div>
            <div class="kpi-label" style="margin-bottom:8px">Recent Quarterly Results (₹ Cr)</div>
            ${qRows.length ? `
              <div class="table-wrap"><table class="table">
                <thead><tr><th>Period</th><th class="num">Sales</th><th class="num">PAT</th><th class="num">OPM%</th></tr></thead>
                <tbody>
                  ${qRows.map(r => `<tr>
                    <td class="tnum" style="white-space:nowrap">${esc(r[0])}</td>
                    <td class="num">${Number.isFinite(r[1]) ? fmtNum(r[1], 0) : '—'}</td>
                    <td class="num">${Number.isFinite(r[2]) ? fmtNum(r[2], 0) : '—'}</td>
                    <td class="num">${Number.isFinite(r[5]) ? `${fmtNum(r[5], 1)}%` : '—'}</td>
                  </tr>`).join('')}
                </tbody>
              </table></div>
            ` : `<p class="card-meta">Not available for this symbol.</p>`}
          </div>

          <div>
            <div class="kpi-label" style="margin-bottom:8px">Announcements (${b.announcements.length})</div>
            ${anns.length ? `
              <div class="stack" style="gap:8px">
                ${anns.map(a => `
                  <div class="stat-mini">
                    <small class="tnum">${esc(a.date)} · ${esc(a.source)}</small>
                    <div style="font-size:12px;margin-top:4px">${esc(a.summary || a.title)}</div>
                    ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">Source PDF ↗</a>` : ''}
                  </div>`).join('')}
              </div>
            ` : `<p class="card-meta">No announcements loaded for ${esc(b.symbol)}.</p>`}
          </div>
        </div>
      `;
      return;
    }

    if (ui.panelTab === 'business') {
      body.innerHTML = `
        <div class="stack">
          <div class="stat-mini"><small>Company</small><strong>${esc(b.name)}</strong></div>
          <div class="stat-mini"><small>Sector / Group</small><strong>${esc([b.sector, b.group].filter(Boolean).join(' · ') || 'Not available')}</strong></div>
          <div class="stat-mini"><small>Sub-Industry</small><strong>${esc(b.subIndustry || 'Not available')}</strong></div>
          ${b.ratios ? `
            <div class="grid grid-2">
              <div class="stat-mini"><small>Market Cap</small><strong class="tnum">${Number.isFinite(b.ratios.mcapCr) ? `₹${fmtInt(b.ratios.mcapCr)} cr` : 'Not available'}</strong></div>
              <div class="stat-mini"><small>Cap Tier</small><strong>${esc(b.ratios.capTier ? b.ratios.capTier.toUpperCase() : 'Not available')}</strong></div>
              <div class="stat-mini"><small>P/E</small><strong class="tnum">${Number.isFinite(b.ratios.pe) ? `${fmtNum(b.ratios.pe, 1)}×` : 'Not available'}</strong></div>
              <div class="stat-mini"><small>ROE / ROCE</small><strong class="tnum">${Number.isFinite(b.ratios.roe) ? fmtNum(b.ratios.roe, 1) : '—'}% / ${Number.isFinite(b.ratios.roce) ? fmtNum(b.ratios.roce, 1) : '—'}%</strong></div>
            </div>
          ` : ''}
          <div class="stat-mini">
            <small>Saved Thesis</small>
            <div style="font-size:13px;margin-top:4px">${esc(research.data?.story || 'No saved thesis yet. Edit in Fundamentals tab.')}</div>
          </div>
          <a class="btn btn-sm" href="${esc(Router.buildHash('fundamentals', { symbol: b.symbol }))}">Open Full Fundamentals</a>
        </div>
      `;
      return;
    }

    if (ui.panelTab === 'plan') {
      const r = research.data || {};
      const defaultEntry = r.entry || (stats ? String(stats.pivot > stats.close ? stats.pivot.toFixed(2) : stats.close.toFixed(2)) : '');
      const capitalValue = pf.capital !== null && pf.capital !== undefined && String(pf.capital).trim() !== '' && Number.isFinite(Number(pf.capital)) ? Number(pf.capital) : 500000;
      const savedRisk = r.riskAmount !== null && r.riskAmount !== undefined && String(r.riskAmount).trim() !== '' && Number.isFinite(Number(r.riskAmount)) ? String(r.riskAmount) : null;
      const defaultRisk = savedRisk ?? String(Math.round(capitalValue * 0.01));
      body.innerHTML = `
        <form id="tpForm" class="stack">
          <div class="card-meta">Saved directly to <code>breakouts-research-v1</code> (${esc(research.mode)})</div>
          <div class="grid grid-2">
            <div class="field"><label for="tpEntry">Entry (₹)</label><input id="tpEntry" class="input" type="number" step="0.05" value="${esc(defaultEntry)}"></div>
            <div class="field"><label for="tpStop">Stop Loss (₹)</label><input id="tpStop" class="input" type="number" step="0.05" value="${esc(r.stop || '')}"></div>
            <div class="field"><label for="tpTarget">Target (₹)</label><input id="tpTarget" class="input" type="number" step="0.05" value="${esc(r.target || '')}"></div>
            <div class="field"><label for="tpRiskAmt">Risk Amount (₹)</label><input id="tpRiskAmt" class="input" type="number" step="100" value="${esc(defaultRisk)}"></div>
          </div>
          <div id="tpCalcOut" class="stat-mini"></div>
          <div class="field"><label for="tpNotes">Notes</label><textarea id="tpNotes" class="textarea" placeholder="Setup trigger, invalidation, earnings date…">${esc(r.notes || '')}</textarea></div>
          <div class="row">
            <button type="submit" class="btn btn-primary btn-sm">Save trade plan</button>
            <span id="tpMsg" class="card-meta"></span>
          </div>
        </form>
      `;

      const updateCalc = () => {
        const out = body.querySelector('#tpCalcOut');
        const entry = Number(body.querySelector('#tpEntry').value);
        const stop = Number(body.querySelector('#tpStop').value);
        const target = Number(body.querySelector('#tpTarget').value);
        const riskAmt = Number(body.querySelector('#tpRiskAmt').value);
        if (!(entry > 0) || !(stop > 0) || entry <= stop || !(riskAmt > 0)) {
          out.innerHTML = `<small>Position Sizing</small><div class="card-meta">Enter Entry &gt; Stop and a positive Risk Amount (₹) to calculate quantity.</div>`;
          return;
        }
        const qty = Math.floor(riskAmt / (entry - stop));
        const posVal = qty * entry;
        const charges = BC?.calcIndianCharges ? BC.calcIndianCharges(entry, stop, qty, true) : 0;
        const rr = target > entry ? (target - entry) / (entry - stop) : NaN;
        out.innerHTML = `<small>Calculated Quantity</small>
          <strong class="tnum">${fmtInt(qty)} shares · ${esc(fmtINR(posVal, 0))}</strong>
          <div class="card-meta tnum">Stop dist: ${fmtNum(((entry - stop) / entry) * 100, 2)}% · Est. stop charges: ${esc(fmtINR(charges, 0))}${Number.isFinite(rr) ? ` · R:R ${fmtNum(rr, 2)}` : ''}</div>`;
      };
      updateCalc();
      ['#tpEntry', '#tpStop', '#tpTarget', '#tpRiskAmt'].forEach(sel => {
        body.querySelector(sel)?.addEventListener('input', updateCalc);
      });
      body.querySelector('#tpForm')?.addEventListener('submit', e => {
        e.preventDefault();
        const ok = State.saveResearchForSymbol(b.symbol, {
          entry: body.querySelector('#tpEntry').value,
          stop: body.querySelector('#tpStop').value,
          target: body.querySelector('#tpTarget').value,
          riskAmount: body.querySelector('#tpRiskAmt').value,
          notes: body.querySelector('#tpNotes').value,
        }, research.mode);
        const msg = body.querySelector('#tpMsg');
        if (msg) msg.textContent = ok ? 'Saved locally.' : 'Save failed.';
        if (ok) State.toast(`Trade plan saved for ${b.symbol}.`);
      });
      return;
    }

    // Published concall summaries: external GitHub links only; T1 does not generate them.
    const calls = b.concalls || [];
    if (!calls.length) {
      body.innerHTML = renderEmpty(
        'Not available',
        b.concallOk
          ? `No verified earnings-call transcript indexed for ${b.symbol}. Summaries are never generated from memory.`
          : 'Concall index (./data/concall-index.json) is not published in this local environment. It is generated in GitHub Actions.'
      );
      return;
    }
    body.innerHTML = `
      <div class="stack">
        ${calls.slice(0, 4).map(c => {
          const pdfUrl = Data.safeExternalUrl(c.report?.pdf || c.pdf);
          const notePath = typeof c.note === 'string' && /^summaries\/[^/\\\x00-\x1f]{1,120}\/[^/\\\x00-\x1f]{1,210}\.md$/.test(c.note) && !c.note.includes('..') ? c.note : '';
          const noteRevision = b.concallMeta?.revision || '';
          const externalNote = notePath && b.concallMeta?.upstream === 'prasoonvj-del/concalls' && /^[a-f0-9]{40}$/.test(noteRevision)
            ? `https://github.com/prasoonvj-del/concalls/blob/${noteRevision}/${notePath.split('/').map(encodeURIComponent).join('/')}`
            : '';
          return `
            <div class="stat-mini">
              <div class="row-between">
                <strong>${esc(c.period || 'Call')}</strong>
                <span class="card-meta tnum">${esc(c.date || '')}</span>
              </div>
              ${pdfUrl ? `<a href="${esc(pdfUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">Official transcript PDF ↗</a>` : ''}
              ${externalNote ? `<a href="${esc(externalNote)}" target="_blank" rel="noopener noreferrer" style="font-size:12px;margin-left:10px">External GitHub summary (licence unverified) ↗</a>` : ''}
              <div class="card-meta" style="margin-top:6px">${externalNote ? 'Summary is published by an external GitHub provider and opens at its pinned source revision.' : 'No third-party summary is indexed for this call yet.'}</div>
            </div>`;
        }).join('')}
      </div>
    `;
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.charts = { render };
})();
