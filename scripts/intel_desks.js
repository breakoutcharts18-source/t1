/* Expansion Intelligence Desks:
 *  - #events     : Corporate Events & Earnings Calendar (Monthly Grid + List + Watchlist + PDF links)
 *  - #datahealth : Data Integrity & System Monitoring Centre (server health + live OHLCV audit)
 *  - #assistant  : Grounded Local Research Assistant (deterministic queries via BCIntel — zero hallucination)
 */
(() => {
  'use strict';
  const BC = window.BC;
  const I = window.BCIntel;

  /* ================= 1. Corporate Events & Earnings Calendar (#events) ================= */
  const evState = { view: 'calendar', month: '', userPickedMonth: false, cat: 'All', watchOnly: false, search: '', limit: 80 };
  const CATS = ['All', 'Results', 'Dividend', 'Bonus / Split', 'Rights / Buyback', 'Board Meeting', 'Shareholding', 'Order Win', 'Capex', 'Announcement'];

  function renderEvents(host) {
    BC.ensureLiveOverlays?.();
    const lmEv = BC.getLiveMeta?.()?.events;
    const snap = BC.snapshot();
    const raw = BC.getModule('hub')?.loadEvents?.().events || [];
    const deals = (BC.getModule('flows')?.getAllDeals?.() || []).map(d => ({
      date: d.date,
      symbol: d.symbol,
      summary: `${d.side.toUpperCase()} ₹${BC.fmt(d.valueCr, 1)} cr — ${d.investor} (${d.exchange})`,
      category: 'Bulk / Block Deal',
      url: '',
      source: 'Baseline deals seed',
    }));
    const enriched = [
      ...raw.map(e => ({ ...e, category: I?.categorizeEvent ? I.categorizeEvent(e) : 'Announcement', source: e.source || 'Exchange Filing' })),
      ...deals,
    ].filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date)).sort((a, b) => b.date.localeCompare(a.date));

    const catCounts = new Map();
    for (const e of enriched) catCounts.set(e.category, (catCounts.get(e.category) || 0) + 1);
    const months = [...new Set(enriched.map(e => e.date.slice(0, 7)))].sort().reverse().slice(0, 12);
    const todayIso = new Date().toISOString().slice(0, 10);
    const curYm = todayIso.slice(0, 7);
    if (!evState.userPickedMonth || !evState.month || !months.includes(evState.month)) {
      evState.month = months.includes(curYm)
        ? curYm
        : (enriched.find(e => e.date <= todayIso)?.date?.slice(0, 7) || enriched[0]?.date?.slice(0, 7) || curYm);
    }
    const q = evState.search.trim().toLowerCase();
    const filtered = enriched.filter(e => {
      if (evState.cat !== 'All' && e.category !== evState.cat) return false;
      if (evState.watchOnly && !snap.watchlist.has(e.symbol)) return false;
      if (q && !(e.symbol + ' ' + (e.summary || '') + ' ' + e.category).toLowerCase().includes(q)) return false;
      return true;
    });

    let body = '';
    if (evState.view === 'calendar') {
      const [yr, mo] = evState.month.split('-').map(Number);
      const firstDow = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
      const byDay = new Map();
      for (const e of filtered) {
        if (e.date.startsWith(evState.month)) {
          const day = Number(e.date.slice(8, 10));
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push(e);
        }
      }
      const cells = [];
      for (let i = 0; i < firstDow; i++) cells.push('<div class="ev-cell ev-empty"></div>');
      for (let d = 1; d <= daysInMonth; d++) {
        const list = byDay.get(d) || [];
        cells.push(`<div class="ev-cell ${list.length ? 'has-ev' : ''}">
          <div class="ev-day">${d}${list.length ? `<span>${list.length}</span>` : ''}</div>
          ${list.slice(0, 3).map(x => `<button type="button" class="ev-chip" data-open="${BC.esc(x.symbol)}" title="${BC.esc(x.summary)}"><b>${BC.esc(x.symbol)}</b> ${BC.esc(x.category)}</button>`).join('')}
          ${list.length > 3 ? `<div class="ev-more">+${list.length - 3} more</div>` : ''}
        </div>`);
      }
      body = `<section class="bc-panel">
        <div class="bc-panel-head">
          <h2>${BC.esc(evState.month)} Calendar</h2>
          <div class="bc-controls">
            <select class="bc-select" id="evMonth">${months.map(m => `<option value="${m}" ${m === evState.month ? 'selected' : ''}>${m}</option>`).join('')}</select>
          </div>
        </div>
        <div class="ev-dow"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>
        <div class="ev-grid">${cells.join('')}</div>
      </section>`;
    } else {
      body = `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Chronological Feed (${filtered.length})</h2><span class="bc-panel-meta">Showing latest ${Math.min(evState.limit, filtered.length)}</span></div>
        <div class="bc-timeline">
          ${filtered.slice(0, evState.limit).map(e => {
            const url = /^https:\/\//i.test(e.url || '') ? e.url : '';
            return `<article class="bc-event">
              <div class="bc-event-date">${BC.esc(e.date)}</div>
              <div>
                <div class="bc-event-tags">
                  <button type="button" class="bc-link-sym" data-open="${BC.esc(e.symbol)}">${BC.esc(e.symbol)}</button>
                  <span class="bc-pill info">${BC.esc(e.category)}</span>
                  <span class="bc-panel-meta">${BC.esc(e.source)}</span>
                </div>
                <div class="bc-event-title">${BC.esc(e.summary || e.title || '—')}</div>
              </div>
              <div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Filing PDF ↗</a>` : ''}</div>
            </article>`;
          }).join('') || '<div class="bc-empty">No events match the active filters.</div>'}
        </div>
        ${filtered.length > evState.limit ? `<div style="text-align:center;margin-top:10px"><button type="button" class="bc-btn sm" id="evMore">Show more</button></div>` : ''}
      </section>`;
    }

    const latestFiling = raw[0]?.date || '—';
    const liveNote = lmEv
      ? `Live through ${BC.esc(lmEv.latest_date || latestFiling)} · Exchange filings + Archive`
      : `Archive baseline through ${BC.esc(latestFiling)}`;

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Corporate Events &amp; Disclosures · ${liveNote}</div>
          <h1>Events &amp; Earnings Calendar</h1>
          <p class="bc-sub">Categorized exchange filings (${raw.length.toLocaleString('en-IN')} events) and recorded institutional bulk/block deals with direct filing PDFs. Only exchange-published dates — zero fabricated forecasts.</p>
        </div>
        <div class="bc-tabs">
          <button type="button" class="${evState.view === 'calendar' ? 'active' : ''}" data-evv="calendar">Calendar Grid</button>
          <button type="button" class="${evState.view === 'list' ? 'active' : ''}" data-evv="list">List View</button>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Total Events</small><strong>${enriched.length.toLocaleString('en-IN')}</strong><span>Filings + Deals</span></div>
        <div class="bc-kpi"><small>Results / Concalls</small><strong>${(catCounts.get('Results') || 0).toLocaleString('en-IN')}</strong><span>Earnings disclosures</span></div>
        <div class="bc-kpi"><small>Dividends &amp; Actions</small><strong>${((catCounts.get('Dividend') || 0) + (catCounts.get('Bonus / Split') || 0) + (catCounts.get('Rights / Buyback') || 0)).toLocaleString('en-IN')}</strong><span>Div / Bonus / Split / BB</span></div>
        <div class="bc-kpi"><small>Orders &amp; Capex</small><strong class="bc-pos">${((catCounts.get('Order Win') || 0) + (catCounts.get('Capex') || 0)).toLocaleString('en-IN')}</strong><span>Growth catalysts</span></div>
      </div>

      <section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:8px">
          <div class="bc-controls">
            <input class="bc-input" id="evSearch" value="${BC.esc(evState.search)}" placeholder="Search symbol or event…" style="width:220px">
            <button type="button" class="bc-btn sm ${evState.watchOnly ? 'active' : ''}" id="evWatch">Watchlist Only (${snap.watchlist.size})</button>
          </div>
          <span class="bc-panel-meta">${filtered.length} matching</span>
        </div>
        <div class="smr-chip-row">
          ${[...CATS, 'Bulk / Block Deal'].map(c => `<button type="button" class="smr-chip ${evState.cat === c ? 'active' : ''}" data-evc="${BC.esc(c)}">${BC.esc(c)}${c !== 'All' ? ` (${catCounts.get(c) || 0})` : ''}</button>`).join('')}
        </div>
      </section>

      ${body}
    </div>`;

    host.querySelectorAll('[data-evv]').forEach(b => b.onclick = () => { evState.view = b.dataset.evv; renderEvents(host); });
    host.querySelectorAll('[data-evc]').forEach(b => b.onclick = () => { evState.cat = b.dataset.evc; evState.limit = 80; renderEvents(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelector('#evMonth')?.addEventListener('change', e => { evState.month = e.target.value; evState.userPickedMonth = true; renderEvents(host); });
    host.querySelector('#evWatch')?.addEventListener('click', () => { evState.watchOnly = !evState.watchOnly; renderEvents(host); });
    host.querySelector('#evMore')?.addEventListener('click', () => { evState.limit += 80; renderEvents(host); });
    const sr = host.querySelector('#evSearch');
    if (sr) sr.oninput = () => { evState.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { renderEvents(host); const n = host.querySelector('#evSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };
  }

  /* ================= 2. Data Integrity & System Monitoring Centre (#datahealth) ================= */
  let dhCache = { loaded: false, serverHealth: null, archiveHealth: null, picksHealth: null, productionQuality: null, errors: [] };

  async function loadHealthFeeds(host) {
    const errs = [];
    const getJson = async (url, label) => {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) { errs.push(`${label}: HTTP ${r.status}`); return null; }
        return await r.json();
      } catch (e) {
        errs.push(`${label}: ${e.message || 'Network error'}`);
        return null;
      }
    };
    const [sh, ah, ph, qa] = await Promise.all([
      getJson('./nse-health.json', 'NSE feed diagnostic'),
      getJson('./alpha/reports/data_health.json', 'Research archive gates'),
      getJson('./data/daily_picks.json', 'Daily picks status'),
      getJson('./data/data-quality.json', 'Production data audit'),
    ]);
    dhCache = { loaded: true, serverHealth: sh, archiveHealth: ah, picksHealth: ph, productionQuality: qa, errors: errs };
    if (window.BCHub?.current() === 'datahealth') renderDataHealth(host);
  }

  let baselineRequested = false;
  function renderDataHealth(host) {
    BC.ensureLiveOverlays?.();
    if (!dhCache.loaded) loadHealthFeeds(host);
    const snap = BC.snapshot();
    const audit = I?.auditTape ? I.auditTape(snap) : { ok: true, symbols: snap.metrics.length, totalBars: 0, badOHLC: [], duplicates: [], stale: [], bigGaps: [] };
    const mc = BC.getMcSnapshot();
    if (!baselineRequested && !Object.keys(mc.m || {}).length) {
      const loadBase = window.__t1EnsureBaselineMetrics || window.__t1LoadCompanyMetricsBaseline;
      if (typeof loadBase === 'function') {
        baselineRequested = true;
        Promise.resolve(loadBase()).then(() => { if (window.BCHub?.current() === 'datahealth') renderDataHealth(host); }).catch(() => { baselineRequested = false; });
      }
    }
    const lm = BC.getLiveMeta?.() || {};
    const lmEv = lm.events || null;
    const lmFn = lm.fundamentals || null;
    const ah = dhCache.archiveHealth;
    const ph = dhCache.picksHealth?.data_health;
    const sh = dhCache.serverHealth;
    const qa = dhCache.productionQuality;
    const qd = qa?.datasets || {};
    const qaBadge = x => { const status = x?.status || x?.overall_status; return status ? '<span class="bc-pill ' + (status === 'healthy' ? 'pos' : status === 'partial' || status === 'attention' || status === 'stale' ? 'warn' : 'neg') + '">' + BC.esc(status) + '</span>' : '<span class="bc-pill">Pending</span>'; };
    const qaNote = x => (x?.notes || []).map(note => BC.esc(note)).join(' · ');
    const phLabel = !ph ? 'Pending' : /ekdost/i.test(ph.provider || '') ? 'NSE EOD mirror' : /nse/i.test(ph.provider || '') ? 'NSE bhavcopy' : String(ph.provider || 'Bhavcopy').slice(0, 20);
    const phProviderShort = ph?.provider ? 'NSE cash archive' : '';
    const fmtTs = v => {
      const s = String(v || '');
      if (!s) return '—';
      const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      return m ? `${m[1]} ${m[2]} UTC` : s;
    };
    const allOk = audit.ok && (!ah || ah.all_gates_passed) && !!qa && qa.overall_status === 'healthy';
    const mcObjCount = Object.keys(mc.m || {}).length;
    const mcBaseCount = mcObjCount.toLocaleString('en-IN');
    const shpDate = (lmFn && lmFn.holdings_qe) || qd.fundamentals?.ownership_as_of || '—';

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">System Monitoring &amp; Provenance</div>
          <h1>Data Integrity Centre</h1>
          <p class="bc-sub">Live audit of browser OHLCV bars, server-side NSE feed health, research archive integrity gates, live corporate events &amp; XBRL fundamentals (auto-refreshed 4× daily), and explicit data coverage disclosures.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn sm" id="dhRefresh">Re-run Checks</button>
          <button type="button" class="bc-btn sm primary" id="dhSync">Sync Browser EOD</button>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Overall Status</small><strong class="${allOk ? 'bc-pos' : 'bc-neg'}">${allOk ? 'HEALTHY' : 'ATTENTION'}</strong><span>${audit.badOHLC.length + audit.duplicates.length} critical bar error(s)</span></div>
        <div class="bc-kpi"><small>Browser Tape</small><strong>${snap.isDemo ? 'SAMPLE' : 'LIVE EOD'}</strong><span>${audit.symbols} syms · ${audit.totalBars > 0 ? `${audit.totalBars.toLocaleString('en-IN')} bars` : 'Charts lazy-loaded'}</span></div>
        <div class="bc-kpi"><small>Daily Picker EOD</small><strong>${BC.esc(ph?.latest_session || '—')}</strong><span>${ph ? `${ph.eq_symbols || 0} EQ syms · ${BC.esc(dhCache.picksHealth?.data_status || '')}` : 'Unavailable'}</span></div>
        <div class="bc-kpi"><small>Archive Gates</small><strong class="${ah?.all_gates_passed ? 'bc-pos' : ''}">${ah ? (ah.all_gates_passed ? '7/7 PASSED' : 'FLAGGED') : 'PENDING'}</strong><span>${ah ? `Last ${BC.esc(ah.coverage?.last_verified_session || '—')}` : 'Loading…'}</span></div>
        <div class="bc-kpi"><small>Fundamentals (XBRL)</small><strong>${BC.esc(lmFn ? (shpDate !== '—' ? shpDate : lmFn.results_qe || 'LIVE') : (mc.date || '—'))}</strong><span>${lmFn ? `${lmFn.fund_count.toLocaleString('en-IN')} Q · ${lmFn.holdings_count.toLocaleString('en-IN')} SHP` : `${mcBaseCount} baseline cos`}</span></div>
      </div>

      <div class="dh-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Active Browser Tape OHLCV Audit</h2><span class="bc-pill ${audit.ok ? 'pos' : 'neg'}">${audit.ok ? 'CLEAN' : 'ISSUES'}</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Check</th><th class="num">Result</th><th>Impact</th></tr></thead>
            <tbody>
              <tr><td>Invalid OHLCV (H&lt;L, ≤0, NaN)</td><td class="num ${audit.badOHLC.length ? 'bc-neg' : 'bc-pos'}">${audit.badOHLC.length}</td><td class="muted">${audit.badOHLC.length ? audit.badOHLC.slice(0, 5).map(x => x.symbol).join(', ') : 'All bars valid'}</td></tr>
              <tr><td>Duplicate session dates</td><td class="num ${audit.duplicates.length ? 'bc-neg' : 'bc-pos'}">${audit.duplicates.length}</td><td class="muted">${audit.duplicates.length ? audit.duplicates.slice(0, 5).map(x => x.symbol).join(', ') : 'Unique per symbol'}</td></tr>
              <tr><td>Stale symbols (&lt; ${BC.esc(audit.latest || '—')})</td><td class="num ${audit.stale.length ? 'bc-warn' : 'bc-pos'}">${audit.stale.length}</td><td class="muted">${audit.stale.length ? 'Excluded from active breakout scans' : 'All aligned'}</td></tr>
              <tr><td>&gt;25% single-day jumps</td><td class="num">${audit.bigGaps.length}</td><td class="muted">${audit.bigGaps.length ? 'Review split/bonus adjustment' : 'No unadjusted jumps'}</td></tr>
            </tbody>
          </table></div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Dataset &amp; Feed Status</h2><span class="bc-panel-meta">Zero secrets in frontend</span></div>
          <div class="bc-table-wrap"><table class="bc-table dh-status-table">
            <colgroup><col class="dh-col-ds"><col class="dh-col-src"><col class="dh-col-cov"></colgroup>
            <thead><tr><th>Dataset</th><th>Source / Status</th><th>Coverage</th></tr></thead>
            <tbody>
              <tr><td>NSE EOD Daily Picker</td><td>${ph ? `<span class="bc-pill ${ph.ok ? 'pos' : 'warn'}">${BC.esc(phLabel)}</span>` : '<span class="bc-pill">Pending</span>'}</td><td class="muted">${ph ? `${ph.eq_symbols} EQ · Deliv ${ph.delivery_available ? 'ON' : 'OFF'}${phProviderShort ? ` · ${BC.esc(phProviderShort)}` : ''}` : '—'}</td></tr>
              <tr><td>Live Events &amp; Filings</td><td>${lmEv ? '<span class="bc-pill pos">Exchange Filings</span>' : '<span class="bc-pill warn">Archive only</span>'}</td><td class="muted">${lmEv ? `${lmEv.count.toLocaleString('en-IN')} live · latest ${BC.esc(lmEv.latest_date || '—')}${lmEv.ekdost_updated ? ` · Updated ${BC.esc(fmtTs(lmEv.ekdost_updated))}` : ''}` : 'Awaiting live-events.json overlay'}</td></tr>
              <tr><td>Fundamentals (XBRL)</td><td>${lmFn ? '<span class="bc-pill pos">NSE XBRL</span>' : '<span class="bc-pill warn">Baseline only</span>'}</td><td class="muted">${lmFn ? `${lmFn.fund_count.toLocaleString('en-IN')} Q (${BC.esc(lmFn.results_qe || '—')}) · ${lmFn.holdings_count.toLocaleString('en-IN')} SHP (${BC.esc(shpDate)}) · ${lmFn.pledge_count.toLocaleString('en-IN')} pledge · Filed ${BC.esc(lmFn.latest_filed || '—')}` : 'Company baseline snapshot fallback'}</td></tr>
              <tr><td>Ratios Baseline</td><td><span class="bc-pill ${mcObjCount ? 'info' : ''}">${mcObjCount ? `Baseline ${BC.esc(mc.date || '—')}` : 'Loading…'}</span></td><td class="muted">${mcObjCount ? `${mcBaseCount} cos · ROE/ROCE/D/E/P/B/MCap (not in quarterly XBRL)` : 'Hydrating baseline ratios snapshot (or NSE XBRL fallback)'}</td></tr>
              <tr><td>Historical Research Archive</td><td>${ah ? `<span class="bc-pill ${ah.all_gates_passed ? 'pos' : 'neg'}">Verified Archive</span>` : '<span class="bc-pill">Loading</span>'}</td><td class="muted">${ah ? `${ah.coverage?.total_sessions} sessions · ${ah.coverage?.isin_coverage_post2012_pct}% ISIN · Last ${BC.esc(ah.coverage?.last_verified_session || '—')}` : '—'}</td></tr>
              <tr><td>NSE Feed Diagnostic</td><td>${sh ? `<span class="bc-pill info">${BC.esc(sh.status || 'Checked')}</span>` : '<span class="bc-pill">See logs</span>'}</td><td class="muted">${BC.esc(fmtTs(sh?.checked_at || sh?.updated) !== '—' ? fmtTs(sh?.checked_at || sh?.updated) : 'Scheduled build job')}</td></tr>
              <tr><td>Production data audit</td><td>${qaBadge(qa)}</td><td class="muted">${qa ? qa.healthy + ' healthy · ' + qa.partial + ' partial · ' + qa.stale + ' stale · ' + qa.unavailable + ' unavailable · checked ' + BC.esc(fmtTs(qa.checked_at_utc)) : 'Manifest unavailable'}</td></tr>
              <tr><td>Quarterly XBRL &amp; FII/DII ownership</td><td>${qaBadge(qd.fundamentals)}</td><td class="muted">${qd.fundamentals ? qd.fundamentals.results_symbols + ' results symbols (' + BC.esc(qd.fundamentals.results_as_of || '—') + ') · ' + qd.fundamentals.ownership_symbols + ' ownership symbols (' + BC.esc(qd.fundamentals.ownership_as_of || '—') + ') · ' + qd.fundamentals.quarterly_records + ' quarter rows across ' + qd.fundamentals.quarterly_periods + ' periods · ownership history ' + qd.fundamentals.ownership_periods + ' periods · filed ' + BC.esc(qd.fundamentals.latest_filed || '—') : '—'} ${qaNote(qd.fundamentals)}</td></tr>
              <tr><td>Concalls &amp; notes</td><td>${qaBadge(qd.concalls)}</td><td class="muted">${qd.concalls ? `${qd.concalls.companies} companies · ${qd.concalls.call_items} calls · ${qd.concalls.published_summary_links ?? '—'} linked · ${qd.concalls.unlinked_call_items ?? qd.concalls.pending ?? 0} unlinked · AI ${BC.esc(qd.concalls.ai_status || '—')}` : '—'} ${qaNote(qd.concalls)}</td></tr>
              <tr><td>Bulk / block disclosures</td><td>${qaBadge(qd.deals)}</td><td class="muted">${qd.deals ? qd.deals.count + ' disclosed deals · NSE ' + BC.esc(qd.deals.nse_status || '—') + ' · BSE ' + BC.esc(qd.deals.bse_status || '—') : '—'} ${qaNote(qd.deals)}</td></tr>
              <tr><td>Daily FII / DII cash activity</td><td>${qaBadge(qd.institutional_flows)}</td><td class="muted">${qd.institutional_flows ? 'Latest ' + BC.esc(qd.institutional_flows.latest_date || '—') + ' · FII net ₹' + (qd.institutional_flows.fii_net_cr ?? '—') + ' cr · DII net ₹' + (qd.institutional_flows.dii_net_cr ?? '—') + ' cr · ' + qd.institutional_flows.sessions + ' sessions' : '—'} ${qaNote(qd.institutional_flows)}</td></tr>
              <tr><td>Corporate actions</td><td>${qaBadge(qd.corporate_actions)}</td><td class="muted">${qd.corporate_actions ? qd.corporate_actions.received + ' received · ' + qd.corporate_actions.applied + ' applied · ' + qd.corporate_actions.unresolved + ' unresolved' : '—'} ${qaNote(qd.corporate_actions)}</td></tr>
              <tr><td>Scanner / Breadth / Groups</td><td>${qaBadge(qd.scanner)}</td><td class="muted">${qd.scanner ? qd.scanner.symbols + ' scanner symbols · ' + (qd.breadth?.sessions || 0) + ' breadth sessions · ' + (qd.groups_rrg_matrix?.matrix_symbols || 0) + ' Matrix stocks' : '—'}</td></tr>
              <tr><td>Point-in-time universe</td><td>${qaBadge(qd.point_in_time_universe)}</td><td class="muted">${qd.point_in_time_universe ? qd.point_in_time_universe.sessions + ' archived sessions · ' + (qd.point_in_time_universe.coverage_pct ?? '—') + '% coverage' : '—'} ${qaNote(qd.point_in_time_universe)}</td></tr>
              ${(() => {
                const liveSnap = window.BCLive?.getSnapshot?.();
                const idxCnt = liveSnap?.indices ? Object.keys(liveSnap.indices).length : 0;
                return `<tr><td>Benchmark Indices</td><td><span class="bc-pill ${idxCnt ? 'pos' : 'warn'}">${idxCnt ? 'Delayed Overlay' : 'Not loaded'}</span></td><td class="muted">${idxCnt ? `${idxCnt} indices (NIFTY 50, BANK, 500, VIX, SENSEX) · ${BC.esc(fmtTs(liveSnap.fetchedAt))} (delayed overlay, never EOD regime substitute)` : 'Delayed overlay unavailable — never fabricated'}</td></tr>`;
              })()}
            </tbody>
          </table></div>
          ${dhCache.errors.length ? `<div class="bc-note warn" style="margin-top:10px"><strong>Feed notices:</strong> ${BC.esc(dhCache.errors.join(' · '))}</div>` : ''}
        </section>
      </div>

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Module Dependency &amp; Fault Isolation</h2><span class="bc-panel-meta">One feed failure never crashes other modules</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Workspace</th><th>Primary Data Source</th><th>Fallback Behavior</th></tr></thead>
          <tbody>
            <tr><td><strong>Overview (#today)</strong></td><td><code>data/daily_picks.json</code></td><td class="muted">Explicit unavailable banner; zero synthetic picks</td></tr>
            <tr><td><strong>Radar / Markets / Chart</strong></td><td>Browser EOD tape (or labeled Sample)</td><td class="muted">Stale/sample banner shown clearly; prior valid cache kept</td></tr>
            <tr><td><strong>Research / Events / Flows</strong></td><td>NSE XBRL + annual archive + exchange filings</td><td class="muted">Missing quarters/peers left blank (never zero-filled)</td></tr>
            <tr><td><strong>Portfolio / Alerts / Journal</strong></td><td>Browser <code>localStorage</code> / IndexedDB</td><td class="muted">Strictly local &amp; private; unaffected by feed outages</td></tr>
          </tbody>
        </table></div>
      </section>
    </div>`;

    host.querySelector('#dhRefresh')?.addEventListener('click', () => { dhCache.loaded = false; renderDataHealth(host); });
    host.querySelector('#dhSync')?.addEventListener('click', () => { window.BCHub?.close(true); document.getElementById('syncEod')?.click(); });
  }

  window.addEventListener('bc-live-data', () => {
    const hv = document.getElementById('hubView');
    const cur = window.BCHub?.current();
    if (!hv || hv.hidden) return;
    if (cur === 'events') renderEvents(hv);
    else if (cur === 'datahealth') renderDataHealth(hv);
  });

  /* ================= 3. Grounded Local Research Assistant (#assistant) ================= */
  const chatHistory = [];
  const PROMPTS = [
    'Analyse the current market regime',
    'Which sectors are gaining momentum?',
    'Find stocks approaching a breakout',
    'Find fundamentally strong stocks with improving RS',
    'Why has DIVISLAB outperformed its sector?',
    'Identify risks in my portfolio',
  ];

  function renderAssistant(host) {
    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Deterministic Local Engine · Zero Hallucination · Zero Paid API</div>
          <h1>Research Assistant</h1>
          <p class="bc-sub">Ask structured questions directly against your active market tape, BCIntel 12-factor scores, NSE XBRL / annual fundamentals, and private local portfolio. No external LLM receives your data.</p>
        </div>
        ${chatHistory.length ? '<button type="button" class="bc-btn sm" id="aiClear">Clear History</button>' : ''}
      </div>

      <section class="bc-panel">
        <form id="aiForm" style="display:flex;gap:8px;flex-wrap:wrap">
          <input class="bc-input" id="aiInput" placeholder="Ask about market regime, sectors, breakouts, DIVISLAB, compare X and Y, portfolio risks…" style="flex:1;min-width:240px;height:36px">
          <button type="submit" class="bc-btn primary" style="height:36px;padding:0 16px">Ask Assistant</button>
        </form>
        <div class="smr-chip-row" style="margin-top:10px">
          ${PROMPTS.map(p => `<button type="button" class="smr-chip" data-aip="${BC.esc(p)}">${BC.esc(p)}</button>`).join('')}
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:12px">
        ${chatHistory.length ? [...chatHistory].reverse().map(m => `<section class="bc-panel">
          <div style="font-size:11px;font-weight:600;color:var(--bc-accent);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px">Query</div>
          <div style="font-size:13.5px;font-weight:620;margin-bottom:10px">${BC.esc(m.q)}</div>
          <div style="font-size:13px;font-weight:650;margin-bottom:6px">${BC.esc(m.a.title)}</div>
          ${m.a.bullets?.length ? `<ul style="margin:0 0 10px 18px;padding:0;font-size:12.2px;line-height:1.6;color:var(--bc-ink-2)">${m.a.bullets.map(b => `<li>${BC.esc(b)}</li>`).join('')}</ul>` : ''}
          ${m.a.rows?.length ? `<div class="bc-controls" style="margin-bottom:10px">${m.a.rows.filter(r => r.symbol).map(r => `<button type="button" class="bc-btn sm" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)} ↗</button>`).join('')}</div>` : ''}
          <div style="font-size:11px;color:var(--bc-muted);padding-top:8px;border-top:1px solid var(--bc-line)">
            <strong>Sources:</strong> ${BC.esc((m.a.sources || []).join(' · '))} · <em>${BC.esc(m.a.note || '')}</em>
          </div>
        </section>`).join('') : `<div class="bc-empty">Select a suggested query above or type a question. Every answer is computed locally from verified loaded datasets with explicit source citations and zero invented numbers.</div>`}
      </div>
    </div>`;

    const submitQ = q => {
      const txt = q.trim();
      if (!txt || !I?.answerQuery) return;
      const snap = BC.snapshot();
      const mc = BC.getMcSnapshot();
      const weights = BC.readStore('bc-factor-weights-v1', {});
      const pf = BC.getModule('portfolio')?.getActivePortfolio?.() || BC.readStore('breakouts-portfolio-v1', { capital: 500000, positions: [] });
      const ans = I.answerQuery(txt, { snap, mc, weights, portfolio: pf });
      chatHistory.push({ q: txt, a: ans, ts: new Date().toISOString() });
      renderAssistant(host);
    };

    host.querySelector('#aiForm')?.addEventListener('submit', e => {
      e.preventDefault();
      submitQ(host.querySelector('#aiInput')?.value || '');
    });
    host.querySelectorAll('[data-aip]').forEach(b => b.onclick = () => submitQ(b.dataset.aip));
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelector('#aiClear')?.addEventListener('click', () => { chatHistory.length = 0; renderAssistant(host); });
  }

  BC.register('events', { render: renderEvents, title: 'Events Calendar' });
  BC.register('datahealth', { render: renderDataHealth, title: 'Data Health' });
  BC.register('assistant', { render: renderAssistant, title: 'Research Assistant' });
})();
