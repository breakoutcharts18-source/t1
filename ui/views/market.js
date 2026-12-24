/* Breakout Charts T1 v2 — Market Tab (Phase 2: M1–M6)
 * All numbers computed strictly from fetched JSON feeds (never hardcoded).
 * Shows only existing, source-backed breadth values; undefined metrics remain unavailable.
 */
(() => {
  'use strict';
  const { esc, fmtInt, fmtNum, statusBadge, sourceStrip, renderLoading, renderEmpty, renderError } = window.T1UI;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

  const getPicksList = v => Array.isArray(v) ? v : (Array.isArray(v?.picks) ? v.picks : []);

  // Indicative live quote overlay only. All scanner, RS, breadth and setup
  // calculations remain tied to the dated EOD snapshots.
  const LIVE_QUOTE_WORKER = 'https://yahoo-proxy.breakoutcharts18.workers.dev/';
  const liveQuoteStates = new WeakMap();
  const rawValue = value => value && typeof value === 'object' && 'raw' in value ? value.raw : value;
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
    const price = Number(rawValue(meta.regularMarketPrice ?? meta.price ?? meta.lastPrice ?? quote.price));
    if (!Number.isFinite(price) || price <= 0) throw Error('Invalid quote price');
    const previous = Number(rawValue(meta.chartPreviousClose ?? meta.previousClose ??
      meta.regularMarketPreviousClose ?? quote.previousClose));
    const timestampRaw = rawValue(meta.regularMarketTime ?? meta.timestamp ?? meta.time ??
      quote.regularMarketTime ?? quote.timestamp);
    const timestamp = Number.isFinite(Number(timestampRaw))
      ? new Date(Number(timestampRaw) < 1e12 ? Number(timestampRaw) * 1000 : Number(timestampRaw))
      : (typeof timestampRaw === 'string' ? new Date(timestampRaw) : null);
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
  function startLiveQuotes(body, symbols) {
    const unique = [...new Set(symbols.filter(s => /^[A-Z0-9&_.-]{1,40}$/.test(s)))].slice(0, 8);
    let state = liveQuoteStates.get(body);
    if (!state) {
      state = { symbols: unique, busy: false, timer: null };
      liveQuoteStates.set(body, state);
    } else state.symbols = unique;
    const refresh = async () => {
      if (state.busy || document.hidden || !body.isConnected) return;
      state.busy = true;
      try {
        await Promise.all(state.symbols.map(async symbol => {
          const node = body.querySelector('[data-live-quote="' + symbol + '"]');
          if (!node) return;
          node.textContent = 'Checking…';
          try {
            const ticker = symbol.endsWith('.NS') || symbol.endsWith('.BO') ? symbol : symbol + '.NS';
            const url = new URL(LIVE_QUOTE_WORKER);
            url.searchParams.set('symbol', ticker);
            const response = await fetch(url, {
              cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(9000),
            });
            if (!response.ok) throw Error('Quote HTTP ' + response.status);
            const quote = parseLiveQuote(await response.json(), ticker);
            if (!body.isConnected) return;
            const price = '₹' + quote.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const change = quote.changePct === null ? '' : ' · ' +
              (quote.changePct > 0 ? '+' : '') + quote.changePct.toFixed(2) + '%';
            const time = quote.timestamp
              ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(quote.timestamp) + ' IST'
              : 'time unavailable';
            node.textContent = price + change;
            node.className = 'num tnum ' + (quote.changePct > 0 ? 'txt-up' : quote.changePct < 0 ? 'txt-down' : 'txt-muted');
            node.title = 'Yahoo Finance indicative quote for ' + ticker + ' · ' + time +
              ' · may be delayed. EOD signals are unchanged.';
          } catch (error) {
            if (body.isConnected) { node.textContent = 'Unavailable'; node.title = error.message; }
          }
        }));
      } finally { state.busy = false; }
    };
    if (!state.timer) {
      refresh();
      state.timer = window.setInterval(() => {
        if (!body.isConnected) { window.clearInterval(state.timer); state.timer = null; return; }
        refresh();
      }, 60000);
    } else refresh();
  }

  function deltaHtml(val, suffix = '', decimals = 0) {
    if (!Number.isFinite(val)) return 'Prev day delta: Not available';
    const sign = val > 0 ? '+' : '';
    const arrow = val > 0 ? '▲ ' : val < 0 ? '▼ ' : '';
    const cls = val > 0 ? 'txt-up' : val < 0 ? 'txt-down' : 'txt-muted';
    return `<span class="tnum ${cls}">${arrow}${sign}${fmtNum(val, decimals)}${esc(suffix)} vs prior</span>`;
  }

  async function render(host) {
    host.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Market</h1>
          <p class="page-subtitle">Daily Indian equity market breadth, regime status, and forward-evidence summary.</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm" id="mktRefresh">Refresh feeds</button>
          <a class="btn btn-sm" href="#/settings/datahealth">Data health</a>
        </div>
      </div>
      <div id="mktBody">${renderLoading('Loading market feeds', 'Fetching daily picks, breadth, market health, and edge history.')}</div>
    `;
    host.querySelector('#mktRefresh')?.addEventListener('click', () => loadAndPaint(host, true));
    await loadAndPaint(host, false);
  }

  async function loadAndPaint(host, force) {
    const body = host.querySelector('#mktBody');
    if (!body) return;
    if (force) body.innerHTML = renderLoading('Refreshing market feeds', 'Re-fetching EOD snapshots without cache.');

    const [picks, breadth, health, edgeHist, eodDb] = await Promise.all([
      Data.fetchFeed('dailyPicks', { force }),
      Data.fetchFeed('eodBreadth', { force }),
      Data.fetchFeed('eodHealth', { force }),
      Data.fetchFeed('edgeHistory', { force }),
      Data.readEodSummary(),
    ]);

    if (!picks.ok && !breadth.ok && !health.ok && !eodDb.count) {
      body.innerHTML = renderError(
        'No market snapshot available',
        'Live CI snapshots (./eod/breadth.json, ./eod/market-health.json) and ./data/daily_picks.json could not be loaded.',
        'mktRetry'
      );
      body.querySelector('#mktRetry')?.addEventListener('click', () => loadAndPaint(host, true));
      return;
    }

    const pData = picks.ok ? picks.data : null;
    const reg = pData?.market_regime || null;
    const bHist = breadth.ok && Array.isArray(breadth.data?.history) ? breadth.data.history : [];
    const bCur = bHist.length ? bHist[bHist.length - 1] : null;
    const bPrev = bHist.length > 1 ? bHist[bHist.length - 2] : null;
    const hData = health.ok ? health.data : null;

    // M1: Status card
    const rawState = hData?.exposurePosture || reg?.label || 'Not available';
    const asOfDate = hData?.latest || bCur?.date || pData?.session_date || 'Not available';
    const sourceName = hData ? 'CI · market-health.json' : (bCur ? 'CI · breadth.json' : 'CI · daily_picks.json');
    const regimeTone = /risk-on|constructive|bull|strong/i.test(rawState)
      ? 'up'
      : /defensive|weak|bear/i.test(rawState)
        ? 'down'
        : /cautious|mixed|neutral/i.test(rawState)
          ? 'caution'
          : 'neutral';
    const lightLabel = regimeTone === 'up' ? 'Green' : regimeTone === 'down' ? 'Red' : regimeTone === 'caution' ? 'Amber' : 'Unclassified';
    const reasonLine = hData?.confidenceReason || reg?.guidance || 'Reason line not provided in feed.';

    // M3: Four cards with change from previous session/period (never invented)
    let cards = [];
    if (bCur) {
      cards = [
        {
          label: 'Above SMA 40 (T2108 %)',
          value: Number.isFinite(bCur.t2108) ? `${fmtNum(bCur.t2108, 1)}%` : 'Not available',
          foot: bPrev && Number.isFinite(bCur.t2108) && Number.isFinite(bPrev.t2108)
            ? deltaHtml(bCur.t2108 - bPrev.t2108, ' pp', 1)
            : 'Previous session delta not available',
        },
        {
          label: 'Up ≥ 4% (U4 / up4)',
          value: Number.isFinite(bCur.up4) ? fmtInt(bCur.up4) : 'Not available',
          foot: bPrev && Number.isFinite(bCur.up4) && Number.isFinite(bPrev.up4)
            ? deltaHtml(bCur.up4 - bPrev.up4, '', 0)
            : `Liquid EQ: ${fmtInt(bCur.liquidCount)}`,
        },
        {
          label: 'Down ≤ −4% (D4 / down4)',
          value: Number.isFinite(bCur.down4) ? fmtInt(bCur.down4) : 'Not available',
          foot: bPrev && Number.isFinite(bCur.down4) && Number.isFinite(bPrev.down4)
            ? deltaHtml(bCur.down4 - bPrev.down4, '', 0)
            : `Session: ${esc(bCur.date)}`,
        },
        {
          label: 'Above SMA 50 (W20 pending)',
          value: Number.isFinite(bCur.pctAboveSma50) ? `${fmtNum(bCur.pctAboveSma50, 1)}%` : 'Not available',
          foot: bPrev && Number.isFinite(bCur.pctAboveSma50) && Number.isFinite(bPrev.pctAboveSma50)
            ? deltaHtml(bCur.pctAboveSma50 - bPrev.pctAboveSma50, ' pp', 1)
            : `${fmtInt(bCur.aboveSma50)} / ${fmtInt(bCur.sma50Eligible)}`,
        },
      ];
    } else if (reg) {
      cards = [
        {
          label: 'Above 50-DMA',
          value: Number.isFinite(reg.pct_abv50) ? `${fmtNum(reg.pct_abv50, 1)}%` : 'Not available',
          foot: 'Reference breadth metric; not a U4 count',
        },
        {
          label: 'Above 200-DMA',
          value: Number.isFinite(reg.pct_abv200) ? `${fmtNum(reg.pct_abv200, 1)}%` : 'Not available',
          foot: Number.isFinite(reg.pct_dd30) ? `Drawdown ≥30%: ${fmtNum(reg.pct_dd30, 1)}%` : 'From daily_picks.json',
        },
        {
          label: 'Near 52W High',
          value: Number.isFinite(reg.pct_near_52wh) ? `${fmtNum(reg.pct_near_52wh, 1)}%` : 'Not available',
          foot: Number.isFinite(reg.med_ret21_pct)
            ? `Med 21D: ${reg.med_ret21_pct >= 0 ? '+' : ''}${fmtNum(reg.med_ret21_pct, 1)}% · 5D: ${fmtNum(reg.med_ret5_pct, 1)}%`
            : 'From daily_picks.json',
        },
      ];
    }
    // M4: Playbook (grounded in feed guidance; pending user Do/Don't confirmation)
    const playbookHtml = `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Playbook (${esc(rawState)})</h2>
          ${statusBadge('caution', 'Custom Do/Don\'t pending', '!')}
        </div>
        <div class="grid grid-2">
          <div class="kpi">
            <div class="kpi-label">Feed Posture Guidance (verbatim)</div>
            <p class="state-text" style="color:var(--text);margin-top:8px">${esc(reg?.guidance || hData?.exposureBias || 'Not available in feed.')}</p>
          </div>
          <div class="kpi">
            <div class="kpi-label">Do / Don't Checklist</div>
            <p class="state-text" style="margin-top:8px">Custom per-regime Do / Don't rules are not stored in the repository. Send your preferred rules for Bullish / Neutral / Weak to replace this notice without inventing rules.</p>
          </div>
        </div>
      </div>
    `;

    // M5: Think three days ahead (honest status + real evidence summary)
    const hcSample = getPicksList(pData?.high_confluence)[0]?.historical_evidence || null;
    const edgeData = edgeHist.ok ? edgeHist.data : null;
    const blocksCount = Array.isArray(edgeData?.blocks) ? edgeData.blocks.length : (edgeData?.blocks ? Object.keys(edgeData.blocks).length : 0);
    const sampleN = Number.isFinite(hcSample?.n) ? hcSample.n : null;
    const smallSampleWarn = sampleN !== null && sampleN < 30;

    const threeDayHtml = `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Think three days ahead</h2>
          ${statusBadge('caution', 'Model pending confirmation', '!')}
        </div>
        <div class="grid grid-4" style="margin-bottom:16px">
          <div class="kpi"><div class="kpi-label">Next session</div><div class="kpi-value" style="font-size:18px">Not available</div><div class="kpi-foot">Condition not confirmed</div></div>
          <div class="kpi"><div class="kpi-label">+2 sessions</div><div class="kpi-value" style="font-size:18px">Not available</div><div class="kpi-foot">Condition not confirmed</div></div>
          <div class="kpi"><div class="kpi-label">+3 sessions</div><div class="kpi-value" style="font-size:18px">Not available</div><div class="kpi-foot">Condition not confirmed</div></div>
          <div class="kpi"><div class="kpi-label">All-three figure</div><div class="kpi-value" style="font-size:18px">Not available</div><div class="kpi-foot">Needs exact rule</div></div>
        </div>
        <div class="callout">
          <div class="row">
            ${smallSampleWarn ? statusBadge('caution', `Small sample (n=${sampleN})`, '!') : statusBadge('neutral', sampleN !== null ? `Sample n=${sampleN} (analogue ref)` : 'No 3-day dataset', '•')}
            <strong>Available validated historical datasets</strong>
          </div>
          <p>
            5-year edge history (<code>data/edge-history.json</code>): ${edgeData ? `${blocksCount} blocks through ${esc(edgeData.end || '—')}, hold ${esc(edgeData.h ?? '—')} sessions, fee ${esc(edgeData.fee ?? '—')}%` : 'Not available'}.
            ${hcSample ? `Latest High-Confluence analogue bucket <code>${esc(hcSample.bucket)}</code>: n=${esc(hcSample.n)}, median 20D return ${fmtNum(hcSample.med_ret_20d, 2)}%, 60D return ${fmtNum(hcSample.med_ret_60d, 2)}%.` : ''}
          </p>
        </div>
      </div>
    `;

    // Daily picker preview table
    const hcList = getPicksList(pData?.high_confluence);
    const taList = getPicksList(pData?.technical_alpha);
    const samplePicks = hcList.length ? hcList : taList;
    const listSyms = samplePicks.map(r => r.symbol).filter(Boolean);

    const picksCard = samplePicks.length ? `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">${hcList.length ? 'High Confluence Picks' : 'Technical Alpha Picks'} (${esc(pData?.session_date || '—')})</h2>
          <a class="btn btn-sm" href="#/screener">Open Screener</a>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Symbol</th><th>Setup</th><th class="num">EOD close (₹)</th><th class="num">Indicative live quote</th><th class="num">RS</th><th class="num">Sales YoY</th><th class="num">PAT YoY</th><th>Open</th></tr></thead>
            <tbody>
              ${samplePicks.map(row => `<tr>
                <td><strong>${esc(row.symbol)}</strong></td>
                <td class="txt-muted">${esc(row.primary_setup || row.lifecycle || 'Not available')}</td>
                <td class="num">${fmtNum(row.close, 2)}</td>
                <td class="num"><span data-live-quote="${esc(row.symbol)}">Waiting…</span></td>
                <td class="num">${fmtNum(row.rs_pct, 1)}</td>
                <td class="num">${hasNum(row.sales_yoy_pct) ? `${fmtNum(row.sales_yoy_pct, 1)}%` : '—'}</td>
                <td class="num">${hasNum(row.pat_yoy_pct) ? `${fmtNum(row.pat_yoy_pct, 1)}%` : '—'}</td>
                <td>
                  <div class="row">
                    <button type="button" class="btn btn-sm" data-open-chart="${esc(row.symbol)}">Chart</button>
                    <button type="button" class="btn btn-sm" data-open-fund="${esc(row.symbol)}">Fundamentals</button>
                  </div>
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="page-subtitle" style="margin-top:8px">Indicative Yahoo Finance quotes via the existing quote worker; refreshes about once a minute and may be delayed or unavailable. Setup, RS, scanner rankings and historical calculations remain based on the dated EOD close above.</p>
      </div>
    ` : '';

    const internalsCard = bCur ? `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Breadth Internals (StockBee-style · ${esc(bCur.date)})</h2>
          <span class="card-meta">Composite: <strong>${Number.isFinite(bCur.breadthRegime) ? `${bCur.breadthRegime}/100` : '—'}</strong> · ${esc(bCur.breadthRegimeStance || '—')}</span>
        </div>
        <div class="stats-row">
          <div class="stat-mini"><small>5D ±4% Ratio</small><strong class="tnum">${Number.isFinite(bCur.ratio5) ? `${fmtNum(bCur.ratio5, 2)}×` : '—'}</strong></div>
          <div class="stat-mini"><small>10D ±4% Ratio</small><strong class="tnum">${Number.isFinite(bCur.ratio10) ? `${fmtNum(bCur.ratio10, 2)}×` : '—'}</strong></div>
          <div class="stat-mini"><small>Adv / Dec</small><strong class="tnum">${fmtInt(bCur.advancing)} / ${fmtInt(bCur.declining)}</strong></div>
          <div class="stat-mini"><small>52W H / L</small><strong class="tnum">${fmtInt(bCur.newHigh52)} / ${fmtInt(bCur.newLow52)}</strong></div>
          <div class="stat-mini"><small>±25% Month</small><strong class="tnum">${fmtInt(bCur.up25Month)} / ${fmtInt(bCur.down25Month)}</strong></div>
          <div class="stat-mini"><small>±13% (34D)</small><strong class="tnum">${fmtInt(bCur.up13_34)} / ${fmtInt(bCur.down13_34)}</strong></div>
        </div>
      </div>
    ` : '';

    // Real 5-component breadth regime breakdown & recent session trend (zero invented formulas)
    const comps = Array.isArray(bCur?.breadthRegimeComponents) ? bCur.breadthRegimeComponents : [];
    const regimeBreakdownHtml = comps.length ? `
      <div class="kpi">
        <div class="kpi-label">Regime Components (${esc(bCur.date)})</div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
          ${comps.map(c => {
            const pct = Number.isFinite(c.value) ? Math.max(0, Math.min(100, c.value)) : 0;
            const tone = pct >= 60 ? 'var(--up)' : pct >= 40 ? 'var(--caution)' : 'var(--down)';
            return `<div>
              <div class="row-between" style="font-size:12px;margin-bottom:3px">
                <span>${esc(c.label)} <span class="txt-muted">(${Math.round((c.weight || 0) * 100)}%)</span></span>
                <span class="tnum"><strong>${fmtNum(c.value, 1)}</strong> <span class="txt-muted">→ +${fmtNum(c.contribution, 1)}</span></span>
              </div>
              <div style="height:6px;border-radius:999px;background:var(--border);overflow:hidden">
                <div style="height:100%;width:${pct.toFixed(1)}%;background:${tone}"></div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
    ` : '';

    const trendSlice = bHist.slice(-30);
    const trendSvg = trendSlice.length > 2 && window.T1SVG?.lineChart
      ? window.T1SVG.lineChart({
          title: `Breadth Trend (${trendSlice.length} sessions · %)`,
          labels: trendSlice.map((r, i) => {
            const step = Math.max(1, Math.floor(trendSlice.length / 4));
            const show = i === 0 || i === trendSlice.length - 1 || (i % step === 0 && (trendSlice.length - 1 - i) >= 3);
            return show ? String(r.date || '').slice(5) : '';
          }),
          series: [
            { label: 'Regime Score', color: 'var(--accent)', values: trendSlice.map(r => Number.isFinite(r.breadthRegime) ? r.breadthRegime : null) },
            { label: 'Above SMA40 (T2108)', color: 'var(--up)', values: trendSlice.map(r => Number.isFinite(r.t2108) ? r.t2108 : null) },
          ],
          unit: '',
        })
      : '';

    const analyticsCard = (regimeBreakdownHtml || trendSvg) ? `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Breadth Regime Diagnostics</h2>
          <span class="card-meta">Source: <code>eod/breadth.json</code> (${esc(bCur?.calculationRevision || 'live')})</span>
        </div>
        <div class="grid ${regimeBreakdownHtml && trendSvg ? 'grid-2' : ''}">
          ${trendSvg ? `<div class="kpi">${trendSvg}</div>` : ''}
          ${regimeBreakdownHtml}
        </div>
      </div>
    ` : '';

    body.innerHTML = `
      ${sourceStrip([
        { label: 'Source', value: sourceName },
        { label: 'As of', value: asOfDate },
        { label: 'EQ symbols', value: pData?.eq_symbols_latest ? fmtInt(pData.eq_symbols_latest) : (bCur ? fmtInt(bCur.universeCount) : 'Not available') },
        { label: 'Local EOD DB', value: eodDb.count ? `${fmtInt(eodDb.count)} symbols` : 'Empty' },
      ])}

      <div class="card">
        <div class="row-between">
          <div>
            <div class="kpi-label">Market Status · Close time: Not available in feed</div>
            <div class="row" style="margin-top:8px">
              ${statusBadge(regimeTone, `${rawState} (${lightLabel})`)}
              <span class="card-meta">Session ${esc(asOfDate)}</span>
            </div>
            <p class="page-subtitle" style="margin-top:8px">${esc(reasonLine)}</p>
          </div>
          ${hData && Number.isFinite(hData.healthScore) ? `<div class="kpi" style="min-width:160px"><div class="kpi-label">Health Score</div><div class="kpi-value tnum">${hData.healthScore} / 100</div></div>` : ''}
        </div>

      </div>

      ${pData?.stale_warning ? `<div class="callout" style="margin-top:16px"><div class="row">${statusBadge('caution', 'Stale snapshot', '!')}<strong>Data freshness warning</strong></div><p>${esc(pData.stale_warning)}</p></div>` : ''}

      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-top:16px;margin-bottom:16px">
        ${cards.length ? cards.map(c => `
          <div class="kpi">
            <div class="kpi-label">${esc(c.label)}</div>
            <div class="kpi-value tnum">${esc(c.value)}</div>
            <div class="kpi-foot">${c.foot}</div>
          </div>`).join('') : renderEmpty('No breadth metrics', 'No breadth or regime snapshot loaded.')}
      </div>

      ${internalsCard}
      ${analyticsCard}
      ${playbookHtml}
      ${threeDayHtml}
      ${picksCard}
    `;

    startLiveQuotes(body, listSyms);
    body.querySelectorAll('[data-open-chart]').forEach(btn => {
      btn.addEventListener('click', () => Router.navigate('charts', { symbol: btn.dataset.openChart, list: listSyms, listLabel: 'Market Picks' }));
    });
    body.querySelectorAll('[data-open-fund]').forEach(btn => {
      btn.addEventListener('click', () => Router.navigate('fundamentals', { symbol: btn.dataset.openFund, list: listSyms, listLabel: 'Market Picks' }));
    });
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.market = { render };
})();
