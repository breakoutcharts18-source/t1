/* Breakout Charts T1 v2 — Market Tab (Phase 2: M1–M6)
 * All numbers computed strictly from fetched JSON feeds (never hardcoded).
 * Transparently labels pending user confirmation for MR20, U4/D4, W20, Do/Don't, and 3-day-ahead model.
 */
(() => {
  'use strict';
  const { esc, fmtInt, fmtNum, statusBadge, sourceStrip, renderLoading, renderEmpty, renderError } = window.T1UI;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const SVG = window.T1SVG;

  const getPicksList = v => Array.isArray(v) ? v : (Array.isArray(v?.picks) ? v.picks : []);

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

    // M2: Segmented range bar (<20, 20-35, 35-50, 50-80, 80+)
    const barMetricVal = Number.isFinite(bCur?.t2108)
      ? bCur.t2108
      : Number.isFinite(reg?.pct_abv20)
        ? reg.pct_abv20
        : NaN;
    const barMetricLabel = Number.isFinite(bCur?.t2108)
      ? 'Above SMA 40 (T2108, breadth.json)'
      : 'Above 20-DMA % (daily_picks.json)';
    const rangeBarHtml = SVG.rangeBar({
      value: barMetricVal,
      label: barMetricLabel,
      bands: [
        { min: 0, max: 20, label: '<20', bg: 'var(--down-soft)' },
        { min: 20, max: 35, label: '20–35', bg: 'var(--caution-soft)' },
        { min: 35, max: 50, label: '35–50', bg: 'var(--card-subtle)' },
        { min: 50, max: 80, label: '50–80', bg: 'var(--accent-soft)' },
        { min: 80, max: 100, label: '80+', bg: 'var(--up-soft)' },
      ],
    });

    // M3: Four cards with change from previous session/period (never invented)
    let cards = [];
    if (bCur) {
      cards = [
        {
          label: 'Above SMA 40 (T2108 %)',
          value: Number.isFinite(bCur.t2108) ? `${fmtNum(bCur.t2108, 1)}%` : 'Not available',
          foot: bPrev && Number.isFinite(bCur.t2108) && Number.isFinite(bPrev.t2108)
            ? deltaHtml(bCur.t2108 - bPrev.t2108, ' pp', 1)
            : 'MR20 formula pending confirmation',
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
          label: 'Above 20-DMA (MR20 pending)',
          value: Number.isFinite(reg.pct_abv20) ? `${fmtNum(reg.pct_abv20, 1)}%` : 'Not available',
          foot: Number.isFinite(reg.chg_abv20_5d_pp)
            ? deltaHtml(reg.chg_abv20_5d_pp, ' pp (5D)', 1)
            : 'Prev day delta: Not available',
        },
        {
          label: 'Above 50-DMA (U4 pending)',
          value: Number.isFinite(reg.pct_abv50) ? `${fmtNum(reg.pct_abv50, 1)}%` : 'Not available',
          foot: 'breadth.json not published locally (HTTP 404)',
        },
        {
          label: 'Above 200-DMA (D4 pending)',
          value: Number.isFinite(reg.pct_abv200) ? `${fmtNum(reg.pct_abv200, 1)}%` : 'Not available',
          foot: Number.isFinite(reg.pct_dd30) ? `Drawdown ≥30%: ${fmtNum(reg.pct_dd30, 1)}%` : 'From daily_picks.json',
        },
        {
          label: 'Near 52W High (W20 pending)',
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
            <thead><tr><th>Symbol</th><th>Setup</th><th class="num">Close (₹)</th><th class="num">RS</th><th class="num">Sales YoY</th><th class="num">PAT YoY</th><th>Open</th></tr></thead>
            <tbody>
              ${samplePicks.map(row => `<tr>
                <td><strong>${esc(row.symbol)}</strong></td>
                <td class="txt-muted">${esc(row.primary_setup || row.lifecycle || 'Not available')}</td>
                <td class="num">${fmtNum(row.close, 2)}</td>
                <td class="num">${fmtNum(row.rs_pct, 1)}</td>
                <td class="num">${Number.isFinite(Number(row.sales_yoy_pct)) ? `${fmtNum(row.sales_yoy_pct, 1)}%` : '—'}</td>
                <td class="num">${Number.isFinite(Number(row.pat_yoy_pct)) ? `${fmtNum(row.pat_yoy_pct, 1)}%` : '—'}</td>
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
        ${Number.isFinite(barMetricVal) ? `
          <div style="margin-top:16px">
            <div class="row-between">
              <span class="kpi-label">${esc(barMetricLabel)}</span>
              <span class="card-meta">Bands: &lt;20 · 20–35 · 35–50 · 50–80 · 80+ (MR20 pending confirmation)</span>
            </div>
            ${rangeBarHtml}
          </div>
        ` : ''}
      </div>

      ${pData?.stale_warning ? `<div class="callout" style="margin-top:16px"><div class="row">${statusBadge('caution', 'Stale snapshot', '!')}<strong>Data freshness warning</strong></div><p>${esc(pData.stale_warning)}</p></div>` : ''}

      <div class="grid grid-4" style="margin-top:16px">
        ${cards.length ? cards.map(c => `
          <div class="kpi">
            <div class="kpi-label">${esc(c.label)}</div>
            <div class="kpi-value tnum">${esc(c.value)}</div>
            <div class="kpi-foot">${c.foot}</div>
          </div>`).join('') : renderEmpty('No breadth metrics', 'No breadth or regime snapshot loaded.')}
      </div>

      ${playbookHtml}
      ${threeDayHtml}
      ${picksCard}
    `;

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
