/* Suite 5: Public Research Hub — Corporate Intelligence, Deep Dive, Ownership/Signals, Announcements, Concalls & Notes */
(() => {
  'use strict';
  const BC = window.BC;
  let tab = 'company';
  let ddSubTab = 'overview';
  let sigSubTab = 'flows';
  let state = { tag: 'all', search: '', watchOnly: false, summaryOnly: false, dealFilter: 'all', days: 0, limit: 60, company: '' };
  let concalls = null;
  let concallFetched = false;
  let masterBySym = new Map();
  let masterCount = 0;
  let masterFetched = false;
  let listingBySym = new Map();
  let listingFetched = false;
  let annualEpsBySym = new Map();
  let annualEpsMeta = null;
  let annualEpsFetched = false;
  let dealsAll = [];
  let dealsBySym = new Map();
  let dealsMeta = null;
  let dealsFetched = false;
  let searchIndex = null;
  let searchIndexFetched = false;
  let globalQuery = '';
  let cachedEvents = null;
  let cachedTags = null;
  let baselineTriggered = false;
  let liveFundPayload = null;
  let liveFundRequested = false;
  let apexAnnualMap = new Map();
  let apexAnnualRequested = new Set();
  let lastApexCtx = null;
  const SUMMARY_CACHE_MAX = 40;
  const summaryTextCache = new Map();
  const summaryInflight = new Map();
  const summaryCollapsed = new Set();
  const summaryAutoFailed = new Set();

  const hasNumeric = v => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  const sortNumber = v => hasNumeric(v) ? Number(v) : -Infinity;
  const labelTag = t => String(t).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const safeUrl = u => (typeof u === 'string' && /^https:\/\/(www\.)?(bseindia|nseindia|nsearchives\.nseindia)\.(com|in)\//.test(u) ? u : '');
  const safeGithubSummaryUrl = u => (typeof u === 'string' && /^https:\/\/github\.com\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');
  const safeGithubRawSummaryUrl = u => (typeof u === 'string' && /^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');
  const safeAnnualUrl = u => (typeof u === 'string' && /^https:\/\/github\.com\/PhdSatyam\/Phddata\/blob\/[0-9a-f]{40}\/data\/f\//.test(u) ? u : '');
  const periodText = value => String(value ?? '');
  const comparePeriod = (a, b) => periodText(a).localeCompare(periodText(b), undefined, { numeric: true });

  let _rerenderTimer = 0;
  function rerenderIfActive(host) {
    if (_rerenderTimer) return;
    _rerenderTimer = setTimeout(() => {
      _rerenderTimer = 0;
      const target = host || document.getElementById('hubView');
      if (target && window.BCHub?.current() === 'hub') render(target);
    }, 80);
  }

  function loadEvents() {
    BC.ensureLiveOverlays?.();
    if (cachedEvents) return { events: cachedEvents, tags: cachedTags };
    const raw = BC.getMcapitalData();
    const live = BC.getLiveEvents?.()?.events || [];
    const events = [];
    const seen = new Set();
    const tagCounts = new Map();
    const pushEv = ev => {
      const symbol = typeof ev?.symbol === 'string' ? ev.symbol.trim().toUpperCase() : '';
      const date = typeof ev?.date === 'string' ? ev.date.trim().slice(0, 10) : '';
      const parsedDate = new Date(date + 'T00:00:00Z');
      if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return;
      const normalized = { ...ev, symbol, date, tags: Array.isArray(ev.tags) ? ev.tags : [],
        summary: String(ev.summary || ''), title: String(ev.title || ''), url: String(ev.url || '') };
      const urlKey = normalized.url ? normalized.url.replace('nsearchives.nseindia.in/', 'nsearchives.nseindia.com/') : '';
      const k = urlKey || `${symbol}|${date}|${normalized.summary.slice(0, 60)}`;
      if (seen.has(k)) return;
      seen.add(k);
      for (const t of normalized.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      events.push(normalized);
    };
    for (const ev of live) {
      pushEv({ symbol: ev.symbol, date: ev.date, tags: ev.tags || [], summary: String(ev.summary || ''), url: String(ev.url || ''), title: String(ev.title || ''), source: ev.source || 'Live NSE' });
    }
    for (const [symbol, rows] of Object.entries(raw || {})) {
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if (!Array.isArray(r) || !r[0]) continue;
        pushEv({ symbol, date: r[0], tags: Array.isArray(r[1]) ? r[1] : [], summary: String(r[2] || ''), url: String(r[3] || ''), title: String(r[4] || ''), source: 'Archive' });
      }
    }
    events.sort((a, b) => b.date.localeCompare(a.date));
    cachedEvents = events;
    cachedTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
    return { events, tags: cachedTags };
  }

  const refreshHubFromLiveData = () => {
    cachedEvents = null;
    cachedTags = null;
    if (!concalls) concallFetched = false;
    rerenderIfActive();
  };
  window.addEventListener('bc-live-data', refreshHubFromLiveData);
  document.addEventListener('t1:fundamentals-updated', refreshHubFromLiveData);

  async function ensureConcalls(host) {
    if (concallFetched) return;
    concallFetched = true;
    try {
      const r = await fetch('./data/concall-index.json', { cache: 'no-store' });
      if (!r.ok) { concallFetched = false; return; }
      const data = await r.json();
      if (!data || typeof data !== 'object' || !data.companies || typeof data.companies !== 'object') {
        concallFetched = false;
        return;
      }
      concalls = data;
      rerenderIfActive(host);
    } catch { concallFetched = false; }
  }

  async function ensureSearchIndex(host) {
    if (window.__t1SearchIndexCache?.schema === 't1-search-index-v1') {
      searchIndex = window.__t1SearchIndexCache;
      searchIndexFetched = true;
      return;
    }
    if (searchIndexFetched) return;
    searchIndexFetched = true;
    try {
      const loader = typeof window.__t1GetSearchIndex === 'function'
        ? window.__t1GetSearchIndex
        : async () => {
            const r = await fetch('./data/search-index.json', { cache: 'no-store' });
            if (!r.ok) { if (r.status !== 404) return null; return { _missing: true }; }
            return await r.json();
          };
      const data = await loader();
      if (data?._missing) return;
      if (data?.schema === 't1-search-index-v1' && Array.isArray(data.items)) {
        searchIndex = data;
        window.__t1SearchIndexCache = data;
        if (globalQuery.trim()) rerenderIfActive(host);
      } else searchIndexFetched = false;
    } catch { searchIndexFetched = false; }
  }

  async function ensureEnrichmentDatasets(host) {
    if (!baselineTriggered && !Object.keys(window.__bcMc?.mc?.m || {}).length) {
      baselineTriggered = true;
      const run = window.__t1EnsureBaselineMetrics || window.__t1LoadCompanyMetricsBaseline;
      if (typeof run === 'function') {
        Promise.resolve(run())
          .then(() => { rerenderIfActive(host); })
          .catch(() => {})
          .finally(() => { if (!Object.keys(window.__bcMc?.mc?.m || {}).length) baselineTriggered = false; });
      } else {
        baselineTriggered = false;
      }
    }
    if (!masterFetched) {
      masterFetched = true;
      fetch('./data/company-master.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(payload => {
          if (payload?.schema === 't1-company-master-v1' && Array.isArray(payload.companies)) {
            const map = new Map();
            const isinToNse = new Map();
            for (const row of payload.companies) {
              if (!row?.symbol) continue;
              const sym = String(row.symbol).toUpperCase();
              const prev = map.get(sym);
              if (!prev || (row.exchange === 'XNSE' && prev.exchange !== 'XNSE')) map.set(sym, row);
              if (row.source_symbol) {
                const srcSym = String(row.source_symbol).toUpperCase();
                if (!map.has(srcSym)) map.set(srcSym, row);
              }
              if ((row.exchange === 'XNSE' || sym.endsWith('.NS')) && row.isin) {
                const canon = String(row.source_symbol || sym.replace(/\.NS$/i, '')).toUpperCase();
                if (canon && !canon.endsWith('.BO')) isinToNse.set(String(row.isin).toUpperCase(), canon);
              }
            }
            window.__bcIsinToNse = isinToNse;
            masterBySym = map;
            masterCount = payload.count || map.size;
            rerenderIfActive(host);
          } else masterFetched = false;
        })
        .catch(() => { masterFetched = false; });
    }
    if (!listingFetched) {
      listingFetched = true;
      fetch('./data/listing-dates.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(payload => {
          if (payload?.schema === 't1-nse-listing-dates-v1' && payload.records && typeof payload.records === 'object') {
            const map = new Map();
            for (const [k, v] of Object.entries(payload.records)) map.set(String(k).toUpperCase(), v);
            listingBySym = map;
            rerenderIfActive(host);
          } else listingFetched = false;
        })
        .catch(() => { listingFetched = false; });
    }
    if (!annualEpsFetched) {
      annualEpsFetched = true;
      fetch('./data/annual-eps-history.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(payload => {
          if (payload?.schema === 't1-annual-eps-history-v1' && payload.records && typeof payload.records === 'object') {
            const map = new Map();
            for (const [k, v] of Object.entries(payload.records)) map.set(String(k).toUpperCase(), v);
            annualEpsBySym = map;
            annualEpsMeta = payload;
            rerenderIfActive(host);
          } else annualEpsFetched = false;
        })
        .catch(() => { annualEpsFetched = false; });
    }
    if (!dealsFetched) {
      dealsFetched = true;
      fetch('./data/live-deals.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(payload => {
          if (payload && Array.isArray(payload.rows)) {
            dealsAll = [...payload.rows].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.valueCr) || 0) - (Number(a.valueCr) || 0));
            const bySym = new Map();
            for (const d of dealsAll) {
              const s = String(d.symbol || '').toUpperCase();
              if (!s) continue;
              if (!bySym.has(s)) bySym.set(s, []);
              bySym.get(s).push(d);
            }
            dealsBySym = bySym;
            dealsMeta = payload;
            rerenderIfActive(host);
          } else dealsFetched = false;
        })
        .catch(() => { dealsFetched = false; });
    }
  }

  function normalizeHoldingRow(raw) {
    if (!Array.isArray(raw)) return null;
    let r = raw;
    if (typeof r[0] === 'string' && r[0].includes(',')) {
      const parts = r[0].split(',');
      r = parts.length >= 5 ? parts : [...parts, ...r.slice(1)];
    }
    if (!r.length || r[0] == null || r[0] === '') return null;
    const num = v => v == null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
    const rawPeriod = String(r[0]).replace(/^\uFEFF/, '').trim();
    const dateMatch = rawPeriod.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    const period = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`
      : rawPeriod.replace(/\s+/g, ' ');
    if (!period) return null;
    return [period, num(r[1]), num(r[2]), num(r[3]), num(r[4]), r[5] ?? null, r[6] ?? null, r[7] ?? null, r[8] || '', num(r[9]), r[10] || ''];
  }

  function companyNameFor(sym, mc) {
    return mc?.m?.[sym]?.[0] || masterBySym.get(sym)?.company_name || listingBySym.get(sym)?.companyName || '';
  }

  function renderConcallRows(items, showSym = false) {
    if (!items.length) return '';
    const cols = showSym ? 5 : 4;
    let autoMarked = false;
    return `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Date</th>${showSym ? '<th>Company</th>' : ''}<th>Period</th><th>Evidence</th><th class="num">Summary / Filing</th></tr></thead>
      <tbody>${items.map(it => {
        const pdf = safeUrl(it.report?.pdf || it.pdf) || (it.file ? safeUrl('https://www.bseindia.com/xml-data/corpfiling/Attach' + (it.bucket || 'His') + '/' + it.file) : '');
        const summary = safeGithubSummaryUrl(it.note_url);
        const rawSummary = safeGithubRawSummaryUrl(it.note_raw_url);
        const isAuto = !!(rawSummary && !autoMarked);
        if (isAuto) autoMarked = true;
        const evCount = it.report?.evidence?.length || 0;
        const gCount = it.report?.goals?.length || 0;
        const modelNote = typeof it.note_model === 'string' && it.note_model ? ' · ' + BC.esc(it.note_model) : '';
        const flagNote = Array.isArray(it.note_unverified) && it.note_unverified.length ? ' · ' + it.note_unverified.length + ' flagged' : '';
        const evidenceLabel = summary ? 'External published summary · not independently verified' + modelNote + flagNote : (evCount ? evCount + ' source excerpts' : 'Official filing indexed');
        const links = [
          rawSummary ? `<button type="button" class="bc-btn sm primary" data-read-summary="${BC.esc(rawSummary)}" data-read-cols="${cols}" data-read-title="${BC.esc((it.symbol || '') + ' ' + (it.period || ''))}"${isAuto ? ' data-auto-summary="1"' : ''}>Read</button>` : '',
          summary ? `<a class="bc-btn sm" href="${BC.esc(summary)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Provider summary ↗</a>` : '',
          pdf ? `<a class="bc-btn sm" href="${BC.esc(pdf)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Official filing ↗</a>` : ''
        ].filter(Boolean).join(' ');
        return `<tr><td>${BC.esc(it.date || '—')}</td>${showSym ? `<td><button type="button" class="bc-link-sym" data-comp="${BC.esc(it.symbol)}">${BC.esc(it.symbol)}</button></td>` : ''}<td>${BC.esc(it.period || '—')}</td><td>${evidenceLabel}${gCount ? ' · ' + gCount + ' parsed targets' : ''}</td><td class="num" style="white-space:nowrap">${links || '—'}</td></tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function renderTimeline(events, tags, snap, mc) {
    const maxDate = events[0]?.date || '';
    const cutoff = state.days > 0 && maxDate ? new Date(Date.parse(maxDate) - state.days * 86400000).toISOString().slice(0, 10) : '';
    const q = state.search.trim().toLowerCase();
    const filtered = events.filter(ev => {
      if (state.tag !== 'all' && !ev.tags.includes(state.tag)) return false;
      if (state.watchOnly && !snap.watchlist.has(ev.symbol)) return false;
      if (cutoff && ev.date < cutoff) return false;
      if (q) {
        const cname = companyNameFor(ev.symbol, mc);
        if (!(ev.symbol + ' ' + cname + ' ' + ev.summary + ' ' + ev.title).toLowerCase().includes(q)) return false;
      }
      return true;
    });

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
        <div class="bc-controls">
          <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Search symbol, company, order, capex…" style="width:280px;height:32px">
          <select class="bc-select" id="bcHubDays" style="height:32px">
            <option value="0" ${state.days === 0 ? 'selected' : ''}>All dates</option>
            <option value="7" ${state.days === 7 ? 'selected' : ''}>Last 7 days</option>
            <option value="30" ${state.days === 30 ? 'selected' : ''}>Last 30 days</option>
          </select>
          <button class="bc-btn sm ${state.watchOnly ? 'active' : ''}" id="bcHubWatch">★ Watchlist only</button>
        </div>
        <span class="bc-panel-meta">${filtered.length.toLocaleString('en-IN')} events · Latest ${BC.esc(maxDate || '—')}</span>
      </div>
      <div class="bc-controls" style="margin-bottom:12px">
        <button class="bc-btn sm ${state.tag === 'all' ? 'active' : ''}" data-htag="all">All (${events.length.toLocaleString('en-IN')})</button>
        ${tags.map(([t, c]) => `<button class="bc-btn sm ${state.tag === t ? 'active' : ''}" data-htag="${BC.esc(t)}">${BC.esc(labelTag(t))} (${c})</button>`).join('')}
      </div>
      ${!filtered.length ? `<div class="bc-empty">No announcements match your filters. Try clearing Watchlist-only or changing the event tag.</div>` : `
      <div class="bc-timeline">
        ${filtered.slice(0, state.limit).map(ev => {
          const url = safeUrl(ev.url);
          const cname = companyNameFor(ev.symbol, mc);
          return `<article class="bc-event">
            <div class="bc-event-date">${BC.esc(ev.date)}</div>
            <div>
              <div class="bc-event-tags">
                <button class="bc-link-sym" data-comp="${BC.esc(ev.symbol)}">${BC.esc(ev.symbol)}</button>
                ${cname ? `<span class="muted" style="font-size:11px">${BC.esc(cname)}</span>` : ''}
                ${ev.tags.map(t => `<span class="bc-pill ${t === 'order_win' || t === 'capacity_expansion' ? 'pos' : t === 'litigation' ? 'neg' : t === 'earnings_call' ? 'info' : ''}">${BC.esc(labelTag(t))}</span>`).join('')}
              </div>
              <div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div>
              ${ev.title && ev.summary && ev.title !== ev.summary ? `<div class="muted" style="font-size:11.2px;margin-top:3px">${BC.esc(ev.title)}</div>` : ''}
            </div>
            <div class="bc-event-actions">
              <button class="bc-btn sm" data-open="${BC.esc(ev.symbol)}">Chart ↗</button>
              ${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Filing ↗</a>` : ''}
              <button class="bc-btn sm" data-watch="${BC.esc(ev.symbol)}">${snap.watchlist.has(ev.symbol) ? '★' : '☆'}</button>
            </div>
          </article>`;
        }).join('')}
      </div>
      ${filtered.length > state.limit ? `<div style="text-align:center;margin-top:14px"><button class="bc-btn sm" id="bcHubMore">Load more (${(filtered.length - state.limit).toLocaleString('en-IN')} remaining)</button></div>` : ''}`}
    </section>`;
  }

  function renderConcalls(events, snap, mc) {
    const q = state.search.trim().toLowerCase();
    const callEvents = events.filter(e => e.tags.includes('earnings_call') || e.tags.includes('investor_presentation'));
    const liveList = [];
    if (concalls?.companies) {
      for (const [sym, items] of Object.entries(concalls.companies)) {
        for (const it of items) liveList.push({ symbol: sym, ...it });
      }
      liveList.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }
    const filteredCalls = callEvents.filter(e => {
      if (state.watchOnly && !snap.watchlist.has(e.symbol)) return false;
      if (!q) return true;
      return (e.symbol + ' ' + companyNameFor(e.symbol, mc) + ' ' + e.summary + ' ' + e.title).toLowerCase().includes(q);
    });
    const filteredLive = liveList.filter(e => {
      if (state.watchOnly && !snap.watchlist.has(e.symbol)) return false;
      if (state.summaryOnly && !safeGithubRawSummaryUrl(e.note_raw_url)) return false;
      if (!q) return true;
      return (e.symbol + ' ' + (e.company || companyNameFor(e.symbol, mc) || '') + ' ' + (e.period || '') + ' ' + (e.note || '')).toLowerCase().includes(q);
    });
    const summaryCount = Number.isFinite(concalls?.summary_count) ? concalls.summary_count : liveList.filter(it => it.note_url || it.note).length;

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
        <div class="bc-controls">
          <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Filter company, symbol, or period…" style="width:260px;height:32px">
          <button type="button" class="bc-btn sm ${state.summaryOnly ? 'active' : ''}" id="bcHubSummaryOnly">Readable AI summaries (${summaryCount})</button>
          <button type="button" class="bc-btn sm ${state.watchOnly ? 'active' : ''}" id="bcHubWatch">★ Watchlist only</button>
        </div>
        <span class="bc-panel-meta">${liveList.length ? liveList.length + ' indexed transcripts (' + summaryCount + ' published AI summaries)' : 'Transcript index optional'} · ${filteredCalls.length} archived call notices</span>
      </div>
      ${filteredLive.length ? `<div style="margin-bottom:16px">
        <h3 style="font-size:13px;margin:0 0 8px">Indexed Earnings Calls (${filteredLive.length})</h3>
        ${renderConcallRows(filteredLive.slice(0, state.limit), true)}
        ${filteredLive.length > state.limit ? `<div style="text-align:center;margin-top:10px"><button class="bc-btn sm" id="bcHubMore">Load more (${(filteredLive.length - state.limit).toLocaleString('en-IN')} remaining)</button></div>` : ''}
      </div>` : `<div class="bc-note info" style="margin-bottom:14px">${state.summaryOnly || state.watchOnly || q ? 'No indexed transcripts match the active filter.' : 'Live transcript index refreshes automatically after market hours. Showing embedded earnings call &amp; presentation filings below.'}</div>`}
      <h3 style="font-size:13px;margin:0 0 8px">Earnings Calls &amp; Investor Presentations (${filteredCalls.length})</h3>
      <div class="bc-timeline">
        ${filteredCalls.slice(0, state.limit).map(ev => {
          const url = safeUrl(ev.url);
          return `<article class="bc-event">
            <div class="bc-event-date">${BC.esc(ev.date)}</div>
            <div>
              <div class="bc-event-tags"><button class="bc-link-sym" data-comp="${BC.esc(ev.symbol)}">${BC.esc(ev.symbol)}</button>${ev.tags.map(t => `<span class="bc-pill info">${BC.esc(labelTag(t))}</span>`).join('')}</div>
              <div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div>
            </div>
            <div class="bc-event-actions"><button class="bc-btn sm" data-open="${BC.esc(ev.symbol)}">Chart ↗</button>${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open ↗</a>` : ''}</div>
          </article>`;
        }).join('')}
      </div>
    </section>`;
  }

  function renderSignalsAndOwnership(mc, snap, events = []) {
    const ownMap = BC.getOwnershipDeltaMap?.() || new Map();
    const ownRows = [...ownMap.entries()].map(([sym, d]) => ({ symbol: sym, name: companyNameFor(sym, mc), ...d }));
    const fiiUp = ownRows.filter(r => hasNumeric(r.change) && r.change > 0).sort((a, b) => b.change - a.change).slice(0, 20);
    const fiiDown = ownRows.filter(r => hasNumeric(r.change) && r.change < 0).sort((a, b) => a.change - b.change).slice(0, 20);
    const diiUp = ownRows.filter(r => hasNumeric(r.dii) && r.dii > 0).sort((a, b) => b.dii - a.dii).slice(0, 20);
    const pledgeRows = Object.entries(mc?.pledge || {})
      .filter(([, v]) => Array.isArray(v) && hasNumeric(v[1]) && Number(v[1]) > 0)
      .map(([sym, v]) => ({ symbol: sym, name: companyNameFor(sym, mc), date: v[0] || '', promPct: Number(v[1]), totPct: hasNumeric(v[2]) ? Number(v[2]) : null, rs: snap.metricsMap?.get(sym)?.rs ?? null }))
      .sort((a, b) => b.promPct - a.promPct);
    const epsRows = [...annualEpsBySym.values()]
      .filter(r => hasNumeric(r.growthPct) && hasNumeric(r.eps) && Number(r.eps) > 0)
      .sort((a, b) => Number(b.growthPct) - Number(a.growthPct));
    const q = state.search.trim().toLowerCase();
    const filteredDeals = dealsAll.filter(d => {
      if (state.dealFilter === 'buy' && d.side !== 'buy') return false;
      if (state.dealFilter === 'sell' && d.side !== 'sell') return false;
      if (state.dealFilter === 'bulk' && d.dealType !== 'BULK') return false;
      if (state.dealFilter === 'block' && d.dealType !== 'BLOCK') return false;
      if (q && !(String(d.symbol || '') + ' ' + String(d.investor || '') + ' ' + companyNameFor(d.symbol, mc)).toLowerCase().includes(q)) return false;
      return true;
    });

    const renderOwnTable = (title, list, deltaKey, latestKey, cls) => `<div class="bc-panel">
      <div class="bc-panel-head"><h3>${title}</h3><span class="bc-panel-meta">${list.length} shown</span></div>
      ${list.length ? `<div class="bc-table-wrap"><table class="bc-table">
        <thead><tr><th>Symbol</th><th class="num">Δ QoQ</th><th class="num">Latest</th><th class="num">RS</th></tr></thead>
        <tbody>${list.map(r => `<tr>
          <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button>${r.name ? `<div class="muted" style="font-size:10.5px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${BC.esc(r.name)}</div>` : ''}</td>
          <td class="num ${cls}"><strong>${BC.fmtSigned(r[deltaKey], 2, ' pp')}</strong></td>
          <td class="num">${BC.fmt(r[latestKey], 2)}%</td>
          <td class="num">${snap.metricsMap?.get(r.symbol)?.rs ?? '—'}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="bc-empty">Quarterly shareholding comparison unavailable yet.</div>'}
    </div>`;

    let inner = '';
    if (sigSubTab === 'flows') {
      inner = `<div class="bc-grid-even">
        ${renderOwnTable('Top FII Accumulation (QoQ)', fiiUp, 'change', 'current', 'bc-pos')}
        ${renderOwnTable('Top DII Accumulation (QoQ)', diiUp, 'dii', 'diiCurrent', 'bc-pos')}
      </div>
      <div style="margin-top:12px">${renderOwnTable('Largest FII Trimming (QoQ)', fiiDown, 'change', 'current', 'bc-neg')}</div>`;
    } else if (sigSubTab === 'deals') {
      inner = `<section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
          <div class="bc-controls">
            <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Search symbol or client…" style="width:240px;height:32px">
            ${[['all', 'All'], ['buy', 'Buys'], ['sell', 'Sells'], ['bulk', 'Bulk'], ['block', 'Block']].map(([k, lbl]) => `<button type="button" class="bc-btn sm ${state.dealFilter === k ? 'active' : ''}" data-dfilt="${k}">${lbl}</button>`).join('')}
          </div>
          <span class="bc-panel-meta">${filteredDeals.length.toLocaleString('en-IN')} deals${dealsMeta?.window_start ? ` · ${BC.esc(dealsMeta.window_start)} → ${BC.esc(dealsMeta.window_end)}` : ''}</span>
        </div>
        ${filteredDeals.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th>Symbol</th><th>Type</th><th>Side</th><th>Disclosed Client</th><th class="num">Value ₹cr</th><th class="num">Price ₹</th></tr></thead>
          <tbody>${filteredDeals.slice(0, state.limit).map(d => `<tr>
            <td>${BC.esc(d.date || '—')}</td>
            <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(d.symbol)}">${BC.esc(d.symbol)}</button></td>
            <td><span class="bc-pill">${BC.esc(d.dealType || 'DEAL')}</span></td>
            <td><span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${BC.esc(String(d.side || '').toUpperCase())}</span></td>
            <td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${BC.esc(d.investor || '')}">${BC.esc(d.investor || '—')}</td>
            <td class="num"><strong>${BC.fmt(d.valueCr, 2)}</strong></td>
            <td class="num">${BC.fmt(d.price, 2)}</td>
          </tr>`).join('')}</tbody>
        </table></div>${filteredDeals.length > state.limit ? `<div style="text-align:center;margin-top:10px"><button class="bc-btn sm" id="bcHubMore">Load more (${(filteredDeals.length - state.limit).toLocaleString('en-IN')} remaining)</button></div>` : ''}` : '<div class="bc-empty">No disclosed NSE bulk/block deals match your filter.</div>'}
        <p class="bc-panel-meta" style="margin:8px 0 0">Disclosed bulk/block clients are not automatically FII or DII.</p>
      </section>`;
    } else if (sigSubTab === 'pledge') {
      inner = `<section class="bc-panel">
        <div class="bc-panel-head"><h3>Promoter Pledge Watch</h3><span class="bc-panel-meta">${pledgeRows.length.toLocaleString('en-IN')} companies with reported pledge &gt; 0%</span></div>
        ${pledgeRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Symbol</th><th>As On</th><th class="num">% of Promoter</th><th class="num">% of Total</th><th class="num">RS</th><th class="num">Action</th></tr></thead>
          <tbody>${pledgeRows.slice(0, 80).map(p => `<tr>
            <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>${p.name ? `<div class="muted" style="font-size:10.5px">${BC.esc(p.name)}</div>` : ''}</td>
            <td>${BC.esc(p.date || '—')}</td>
            <td class="num ${p.promPct >= 25 ? 'bc-neg' : ''}"><strong>${BC.fmt(p.promPct, 2)}%</strong></td>
            <td class="num">${p.totPct !== null ? BC.fmt(p.totPct, 2) + '%' : '—'}</td>
            <td class="num">${p.rs ?? '—'}</td>
            <td class="num"><button type="button" class="bc-btn sm" data-open="${BC.esc(p.symbol)}">Chart ↗</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="bc-empty">No pledge records loaded yet.</div>'}
      </section>`;
    } else if (sigSubTab === 'risk') {
      const riskRows = window.BCRedFlags?.scanAll ? window.BCRedFlags.scanAll({ mc, events, dealsBySym, metricsMap: snap.metricsMap || new Map() }) : [];
      inner = `<section class="bc-panel">
        <div class="bc-panel-head"><h3>Market-Wide Red-Flag Watch</h3><span class="bc-panel-meta">${riskRows.length.toLocaleString('en-IN')} flagged companies (sorted by severity)</span></div>
        ${riskRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Symbol</th><th>Risk</th><th class="num">Score</th><th>Triggered Signals</th><th class="num">Action</th></tr></thead>
          <tbody>${riskRows.slice(0, 80).map(r => `<tr>
            <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button><div class="muted" style="font-size:10.5px">${BC.esc(companyNameFor(r.symbol, mc))}</div></td>
            <td><span class="bc-pill ${r.level === 'CRITICAL' ? 'neg' : r.level === 'ELEVATED' ? 'warn' : ''}">${BC.esc(r.level)}</span></td>
            <td class="num"><strong>${r.score}</strong></td>
            <td style="font-size:11.2px">${r.flags.slice(0, 3).map(f => `<span class="bc-pill ${f.severity === 'CRITICAL' ? 'neg' : f.severity === 'HIGH' ? 'warn' : ''}" style="margin:1px 3px 1px 0">${BC.esc(f.label)}</span>`).join('')}${r.flags.length > 3 ? ` <span class="muted">+${r.flags.length - 3}</span>` : ''}</td>
            <td class="num"><button type="button" class="bc-btn sm" data-comp="${BC.esc(r.symbol)}">Inspect</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="bc-empty">No red flags triggered in loaded datasets.</div>'}
        <p class="bc-panel-meta" style="margin:8px 0 0">Deterministic checks over pledge %, stake drops, D/E, P/E, YoY PAT/Sales/OPM, disclosed risk filings, large bulk/block sells, and unresolved corporate actions. Always verify against original filings.</p>
      </section>`;
    } else {
      inner = `<section class="bc-panel">
        <div class="bc-panel-head"><h3>Annual EPS Growth Leaders (CC BY 4.0 Archive)</h3><span class="bc-panel-meta">${epsRows.length.toLocaleString('en-IN')} companies with YoY EPS pair${annualEpsMeta?.asOfDate ? ` · as of ${BC.esc(annualEpsMeta.asOfDate)}` : ''}</span></div>
        ${epsRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Symbol</th><th>Basis</th><th>FY</th><th class="num">Prior EPS</th><th class="num">Latest EPS</th><th class="num">YoY %</th><th class="num">Source</th></tr></thead>
          <tbody>${epsRows.slice(0, 80).map(r => {
            const src = safeAnnualUrl(r.sourceUrl);
            return `<tr>
              <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button><div class="muted" style="font-size:10.5px">${BC.esc(companyNameFor(r.symbol, mc))}</div></td>
              <td><span class="bc-pill">${BC.esc(r.basis || '—')}</span></td>
              <td>FY${BC.esc(r.priorYear)} → FY${BC.esc(r.year)}</td>
              <td class="num">₹${BC.fmt(r.priorEps, 2)}</td>
              <td class="num"><strong>₹${BC.fmt(r.eps, 2)}</strong></td>
              <td class="num ${BC.clsSign(r.growthPct)}"><strong>${BC.fmtSigned(r.growthPct, 1, '%')}</strong></td>
              <td class="num">${src ? '<span class="muted">Annual report</span>' : '—'}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '<div class="bc-empty">Annual EPS archive loading or unavailable.</div>'}
        <p class="bc-panel-meta" style="margin:8px 0 0">Extracted from annual reports; flagged company-years excluded. Verify against original filings.</p>
      </section>`;
    }

    return `<div>
      <div class="bc-tabs" style="margin-bottom:12px" role="tablist">
        <button type="button" class="${sigSubTab === 'flows' ? 'active' : ''}" data-sigsub="flows">FII / DII Movers (${ownRows.length.toLocaleString('en-IN')})</button>
        <button type="button" class="${sigSubTab === 'deals' ? 'active' : ''}" data-sigsub="deals">Bulk &amp; Block Deals (${dealsAll.length.toLocaleString('en-IN')})</button>
        <button type="button" class="${sigSubTab === 'pledge' ? 'active' : ''}" data-sigsub="pledge">Promoter Pledge (${pledgeRows.length.toLocaleString('en-IN')})</button>
        <button type="button" class="${sigSubTab === 'eps' ? 'active' : ''}" data-sigsub="eps">Annual EPS Leaders (${epsRows.length.toLocaleString('en-IN')})</button>
        <button type="button" class="${sigSubTab === 'risk' ? 'active' : ''}" data-sigsub="risk">Risk Watch</button>
      </div>
      ${inner}
    </div>`;
  }

  function renderNotes(snap, mc, events) {
    const store = typeof research !== 'undefined' ? research : BC.readStore('breakouts-research-v1', {});
    const entries = Object.entries(store || {}).map(([k, v]) => {
      const idx = k.indexOf(':');
      return { key: k, mode: idx > 0 ? k.slice(0, idx) : 'actual', symbol: idx > 0 ? k.slice(idx + 1) : k, ...(v || {}) };
    }).filter(x => x.star || x.notes || x.note || x.thesis || x.setup || x.rating);

    if (!entries.length) {
      return `<div class="bc-empty">No starred stocks or research notes saved yet. Star a symbol in the Screener or add notes inside any stock's Research panel to build your personal thesis index.</div>`;
    }
    const evCountBySym = new Map();
    for (const ev of events) evCountBySym.set(ev.symbol, (evCountBySym.get(ev.symbol) || 0) + 1);

    return `<section class="bc-panel">
      <div class="bc-panel-head">
        <h2>Saved Watchlist &amp; Research Notes (${entries.length})</h2>
        <button class="bc-btn sm" id="bcNotesMd">Export Markdown</button>
      </div>
      <div class="bc-table-wrap"><table class="bc-table">
        <thead><tr><th>Symbol</th><th>Company</th><th class="num">Close ₹</th><th class="num">RS</th><th class="num">P/E</th><th class="num">Filings</th><th>Concalls</th><th>Setup / Notes</th><th class="num">Action</th></tr></thead>
        <tbody>${entries.map(x => {
          const t = snap.metricsMap?.get(x.symbol);
          const m = mc?.m?.[x.symbol];
          const calls = concalls?.companies?.[x.symbol]?.length || 0;
          return `<tr>
            <td><button class="bc-link-sym" data-comp="${BC.esc(x.symbol)}">${x.star ? '★ ' : ''}${BC.esc(x.symbol)}</button></td>
            <td class="muted" style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${BC.esc(companyNameFor(x.symbol, mc) || '—')}</td>
            <td class="num">${t ? BC.fmt(t.close, 2) : '—'}</td>
            <td class="num"><strong>${t?.rs ?? '—'}</strong></td>
            <td class="num">${m && Number.isFinite(m[2]) ? BC.fmt(m[2], 1) + '×' : '—'}</td>
            <td class="num">${evCountBySym.get(x.symbol) || 0}</td>
            <td>${calls ? `<span class="bc-pill info">${calls}</span>` : '—'}</td>
            <td>${BC.esc(x.notes || x.note || x.thesis || x.setup || 'Watchlisted')}</td>
            <td class="num" style="white-space:nowrap"><button class="bc-btn sm" data-comp="${BC.esc(x.symbol)}">Dive</button> <button class="bc-btn sm" data-open="${BC.esc(x.symbol)}">Chart</button></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>`;
  }

  function renderDeepDive(events, snap, mc) {
    const mcDt = mc.date || window.__bcMc?.date || (typeof mcDate !== 'undefined' ? mcDate : '');
    const pickSym = (state.company || (typeof selected !== 'undefined' ? selected : '') || snap.active[0]?.symbol || '').toUpperCase();
    const sym = pickSym;
    const mRow = mc?.m?.[sym] || null;
    const masterRow = masterBySym.get(sym) || null;
    const listingRow = listingBySym.get(sym) || null;
    const annualEps = annualEpsBySym.get(sym) || null;
    const symCalls = Array.isArray(concalls?.companies?.[sym]) ? [...concalls.companies[sym]].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
    const allSymDeals = dealsBySym.get(sym) || [];
    const symDeals = allSymDeals.slice(0, 12);
    const qRows = (mc?.q?.[sym] || []).filter(r => Array.isArray(r) && r[0] != null && r[0] !== '').sort((a, b) => comparePeriod(a[0], b[0]));

    const holdingByPeriod = new Map();
    for (const raw of (mc?.h?.[sym] || [])) {
      const row = normalizeHoldingRow(raw);
      if (!row) continue;
      const key = row[0].replace(/\s+/g, '').toLowerCase();
      const prior = holdingByPeriod.get(key);
      const score = x => [x[1], x[2], x[3], x[4], x[8], x[9], x[10]].filter(v => v != null && v !== '').length;
      if (!prior || score(row) > score(prior)) holdingByPeriod.set(key, row);
    }
    const hRows = [...holdingByPeriod.values()].sort((a, b) => comparePeriod(b[0], a[0]));
    const tech = snap.metricsMap?.get(sym) || null;
    const sm = tech && !tech.excluded && window.SmartMoney?.analyze ? (() => { const r = SmartMoney.analyze(snap.series(sym) || []); return r.error ? null : r; })() : null;
    const allFilings = events.filter(e => e.symbol === sym);
    const filings = allFilings.slice(0, 20);
    const ownDelta = (BC.getOwnershipDeltaMap?.() || new Map()).get(sym) || null;

    const taxInfoPre = window.BCGroups?.resolveTaxonomy?.(sym, tech, mRow) || null;
    const taxInd = taxInfoPre && taxInfoPre.sector && taxInfoPre.sector !== 'Unknown sector' ? (taxInfoPre.group && taxInfoPre.group !== 'Unclassified Group' ? taxInfoPre.group : taxInfoPre.sector) : '';
    const ind = tech?.industry || masterRow?.group || masterRow?.sector || (sym === '360ONE' ? 'Wealth & Asset Management' : taxInd);
    const indOf = x => x.industry || (() => { const t = window.BCGroups?.resolveTaxonomy?.(x.symbol, x, mc?.m?.[x.symbol]); return t && t.group && t.group !== 'Unclassified Group' ? t.group : ''; })();
    const peers = ind ? snap.active.filter(x => x.symbol !== sym && !x.excluded && (x.industry === ind || (taxInd && indOf(x) === taxInd))).sort((a, b) => sortNumber(b.rs) - sortNumber(a.rs)).slice(0, 10) : [];
    const classification = ind || (mRow?.[9] ? String(mRow[9]).toUpperCase() + '-CAP' : 'Industry unavailable');
    const displayName = companyNameFor(sym, mc);
    const isin = masterRow?.isin || listingRow?.isin || '';

    let qSvg = '';
    const chartValues = qRows.flatMap(r => [r[1], r[2]]).filter(Number.isFinite);
    if (qRows.length >= 2 && chartValues.length) {
      const W = 700, H = 200, pl = 50, pr = 16, pt = 22, pb = 28, iw = W - pl - pr, ih = H - pt - pb;
      const maxVal = Math.max(1, ...chartValues);
      const minVal = Math.min(0, ...chartValues);
      const span = maxVal - minVal || 1;
      const y = v => pt + ih - ((v - minVal) / span) * ih;
      const y0 = y(0), yMid = y((maxVal + minVal) / 2);
      const step = iw / qRows.length, bw = Math.max(6, Math.min(24, step * 0.34));
      const barsSvg = qRows.map((r, i) => {
        const cx = pl + (i + 0.5) * step;
        const rev = Number.isFinite(r[1]) ? r[1] : null;
        const pat = Number.isFinite(r[2]) ? r[2] : null;
        const bars = [];
        if (rev !== null) {
          const rTop = Math.min(y(rev), y0), rH = Math.max(1, Math.abs(y(rev) - y0));
          bars.push(`<rect x="${(cx - bw - 1).toFixed(1)}" y="${rTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${rH.toFixed(1)}" rx="1" fill="var(--bc-accent)" opacity="0.85"><title>${BC.esc(r[0])} Sales: ${rev} cr</title></rect>`);
        }
        if (pat !== null) {
          const pTop = Math.min(y(pat), y0), pH = Math.max(1, Math.abs(y(pat) - y0));
          bars.push(`<rect x="${(cx + 1).toFixed(1)}" y="${pTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${pH.toFixed(1)}" rx="1" fill="${pat >= 0 ? 'var(--bc-pos)' : 'var(--bc-neg)'}" opacity="0.92"><title>${BC.esc(r[0])} PAT: ${pat} cr</title></rect>`);
        }
        bars.push(`<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9.5" fill="var(--bc-muted)">${BC.esc(String(r[0]).slice(2, 7))}</text>`);
        return bars.join('');
      }).join('');
      qSvg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;background:var(--bc-bg);border:1px solid var(--bc-line);border-radius:6px" role="img" aria-label="Quarterly revenue and profit trend">
        <line x1="${pl}" y1="${pt}" x2="${W - pr}" y2="${pt}" stroke="var(--bc-line)" stroke-dasharray="2,3"/>
        <line x1="${pl}" y1="${yMid.toFixed(1)}" x2="${W - pr}" y2="${yMid.toFixed(1)}" stroke="var(--bc-line)" stroke-dasharray="2,3"/>
        <line x1="${pl}" y1="${y0.toFixed(1)}" x2="${W - pr}" y2="${y0.toFixed(1)}" stroke="var(--bc-line-strong)"/>
        <text x="${pl - 7}" y="${pt + 4}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${Math.round(maxVal)}</text>
        <text x="${pl - 7}" y="${(yMid + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${Math.round((maxVal + minVal) / 2)}</text>
        <text x="${pl - 7}" y="${y0.toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">0</text>
        ${barsSvg}
        <text x="${W - pr}" y="13" text-anchor="end" font-size="10" fill="var(--bc-accent)">■ Sales (cr)   <tspan fill="var(--bc-pos)">■ PAT (cr)</tspan></text>
      </svg>`;
    }

    const lastQ = qRows.at(-1);
    const lastPeriod = lastQ ? periodText(lastQ[0]) : '';
    const yoyQ = lastPeriod.length >= 7 ? qRows.find(r => {
      const period = periodText(r[0]);
      return period.slice(0, 7) === `${Number(lastPeriod.slice(0, 4)) - 1}${lastPeriod.slice(4, 7)}`;
    }) : null;
    const yoy = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b > 0) ? ((a / b - 1) * 100) : NaN;
    const salesYoy = yoy(lastQ?.[1], yoyQ?.[1]);
    const patYoy = yoy(lastQ?.[2], yoyQ?.[2]);
    const opmChg = (Number.isFinite(lastQ?.[5]) && Number.isFinite(yoyQ?.[5])) ? lastQ[5] - yoyQ[5] : NaN;

    const qTable = qRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Quarter</th><th class="num">Sales (cr)</th><th class="num">PAT (cr)</th><th class="num">EPS</th><th class="num">OPM %</th></tr></thead>
      <tbody>${[...qRows].reverse().map(r => `<tr><td>${BC.esc(r[0])}</td><td class="num">${BC.fmt(r[1], 1)}</td><td class="num ${BC.clsSign(r[2])}">${BC.fmt(r[2], 1)}</td><td class="num">${BC.fmt(r[3], 2)}</td><td class="num">${BC.fmt(r[5], 1)}%</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="bc-empty">No quarterly financial series available for this symbol.</div>';

    const annualCard = annualEps ? `<div class="bc-note info" style="margin-top:10px">
      <strong>Annual EPS (${BC.esc(annualEps.basis)}):</strong> FY${BC.esc(annualEps.priorYear)} ₹${BC.fmt(annualEps.priorEps, 2)} → FY${BC.esc(annualEps.year)} <strong>₹${BC.fmt(annualEps.eps, 2)}</strong>
      ${hasNumeric(annualEps.growthPct) ? ` (<span class="${BC.clsSign(annualEps.growthPct)}">${BC.fmtSigned(annualEps.growthPct, 1, '%')}</span> YoY)` : ''}
      ${safeAnnualUrl(annualEps.sourceUrl) ? ' · Annual dataset' : ''}
    </div>` : '';

    const pl = mc?.pledge?.[sym];
    const hasPledge = Array.isArray(pl) && Number.isFinite(pl[1]);
    const hNote = hasPledge
      ? `<p class="bc-panel-meta" style="margin:6px 0 0">Promoter pledge (${BC.esc(pl[0])}): <strong class="${pl[1] >= 25 ? 'bc-neg' : ''}">${BC.fmt(pl[1], 2)}%</strong> of promoter stake${Number.isFinite(pl[2]) ? ` · ${BC.fmt(pl[2], 2)}% of total` : ''}</p>`
      : '';
    const hTable = hRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Quarter</th><th class="num">Prom. %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Retail / Other %</th><th>Filing</th></tr></thead>
      <tbody>${hRows.map(r => {
        const source = safeUrl(r[10]);
        return `<tr><td>${BC.esc(r[0])}</td><td class="num">${BC.fmt(r[1], 2)}</td><td class="num">${BC.fmt(r[2], 2)}</td><td class="num">${BC.fmt(r[3], 2)}</td><td class="num">${BC.fmt(r[4], 2)}</td><td>${source ? `<a href="${BC.esc(source)}" target="_blank" rel="noopener noreferrer">NSE ↗</a>` : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table></div>${hNote}` : `<div class="bc-note">No shareholding history loaded for this symbol.</div>${hNote}`;

    const dealsCard = symDeals.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Date</th><th>Side</th><th>Client</th><th class="num">₹cr</th></tr></thead>
      <tbody>${symDeals.map(d => `<tr><td>${BC.esc(d.date)}</td><td><span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${BC.esc(String(d.side || '').toUpperCase())}</span></td><td style="max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${BC.esc(d.investor)}">${BC.esc(d.investor)}</td><td class="num">${BC.fmt(d.valueCr, 2)}</td></tr>`).join('')}</tbody>
    </table></div>` : '';

    const pTable = peers.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Peer</th><th class="num">RS</th><th class="num">21D %</th><th class="num">MCap cr</th><th class="num">P/E</th><th class="num">ROE %</th><th class="num">ROCE %</th></tr></thead>
      <tbody>${peers.map(p => {
        const pm = mc?.m?.[p.symbol];
        return `<tr class="${p.symbol === sym ? 'is-selected' : ''}">
          <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
          <td class="num"><strong>${p.rs ?? '—'}</strong></td>
          <td class="num ${BC.clsSign(p.ret21)}">${BC.fmtSigned(p.ret21, 1, '%')}</td>
          <td class="num">${pm && Number.isFinite(pm[1]) ? Math.round(pm[1]).toLocaleString('en-IN') : '—'}</td>
          <td class="num">${pm ? BC.fmt(pm[2], 1) + '×' : '—'}</td>
          <td class="num">${pm ? BC.fmt(pm[5], 1) : '—'}</td>
          <td class="num">${pm ? BC.fmt(pm[6], 1) : '—'}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : ind ? '<div class="bc-note">No verified same-industry peer mappings are available yet; no unrelated financial companies are substituted.</div>' : '<div class="bc-note">Industry mapping is unavailable for this symbol; peer comparison is withheld.</div>';

    const fList = filings.length ? `<div class="bc-timeline">${filings.map(ev => {
      const url = safeUrl(ev.url);
      return `<article class="bc-event"><div class="bc-event-date">${BC.esc(ev.date)}</div><div><div class="bc-event-tags">${ev.tags.map(t => `<span class="bc-pill ${t === 'order_win' || t === 'capacity_expansion' ? 'pos' : t === 'litigation' ? 'neg' : t === 'earnings_call' ? 'info' : ''}">${BC.esc(labelTag(t))}</span>`).join('')}</div><div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div></div><div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}</div></article>`;
    }).join('')}</div>` : '<div class="bc-note">No exchange announcements matched for this symbol.</div>';

    const callsBlock = symCalls.length ? `<div style="margin-bottom:12px"><div class="td-subhead">Earnings Call Transcripts &amp; Inline Summaries (${symCalls.length})</div>${renderConcallRows(symCalls.slice(0, 6).map(c => ({ symbol: sym, ...c })), false)}</div>` : '';

    const overviewCallsBlock = symCalls.length
      ? `<div style="margin-top:14px"><div class="td-subhead" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>Latest Earnings Call &amp; AI Summary (${symCalls.length})</span>${symCalls.length > 3 ? `<button type="button" class="bc-btn sm" data-ddsub="filings">All ${symCalls.length} calls →</button>` : ''}</div>${renderConcallRows(symCalls.slice(0, 3).map(c => ({ symbol: sym, ...c })), false)}</div>`
      : `<div class="bc-note" style="margin-top:14px">No indexed earnings call summary for ${BC.esc(sym)} yet.${filings.length ? ' See exchange notices in Filings &amp; Concalls.' : ''}</div>`;

    const notePeers = peers.map(p => ({ symbol: p.symbol, pe: mc?.m?.[p.symbol]?.[2], mcapCr: mc?.m?.[p.symbol]?.[1] }));
    const taxInfo = window.BCGroups?.resolveTaxonomy?.(sym, tech, mRow) || null;
    const srvSec = window.BCGroupsServer?.sectors?.find(s => s.name === (taxInfo?.sector || ind));
    const u63Raw = window.BCGroupsServer?.benchByH?.['3m'];
    const u63 = BC.finite(u63Raw) ? (window.BCGroupsServer?.benchByHUnit === 'pct' ? u63Raw : u63Raw * 100) : NaN;
    const srvExcess63 = srvSec && BC.finite(srvSec.r63) && BC.finite(u63) ? srvSec.r63 - u63 : undefined;
    const secRow = (ind ? snap.sectors.find(s => s.name === ind) : null) || (taxInfo?.sector ? snap.sectors.find(s => s.name === taxInfo.sector) : null);
    const isOverview = ddSubTab === 'overview' || ddSubTab === 'note';
    const plainNoteHtml = (isOverview && window.BCResearchNote?.buildNote)
      ? window.BCResearchNote.renderNoteHTML(window.BCResearchNote.buildNote({
          symbol: sym,
          name: displayName || sym,
          sector: taxInfo?.sector || masterRow?.sector || ind || '',
          industry: taxInfo?.group || masterRow?.group || ind || '',
          basicIndustry: taxInfo?.subIndustry || masterRow?.sub_industry || ind || '',
          mRow, qRows, tech, peers: notePeers,
          sectorRel3m: BC.finite(secRow?.excess63) ? secRow.excess63 : srvExcess63,
        }))
      : '';

    const renderEaPanel = () => {
      const EA = typeof window !== 'undefined' ? window.BCEarnings : null;
      if (!EA?.analyzeCompany) return '';
      const symObj = (Array.isArray(snap?.metrics) ? snap.metrics.find(x => x.symbol === sym) : null) || {};
      const tax = typeof window !== 'undefined' ? window.BCTaxonomy?.get?.(sym) : null;
      const ea = EA.analyzeCompany(sym, {
        mc,
        liveFundamentals: BC.getLiveFundamentals?.(),
        deals: BC.getAllDeals?.() || [],
        events: Array.isArray(events) ? events : [],
      }, { sector: tax?.sector || symObj.sector, industry: tax?.subIndustry || symObj.industry });
      const fmtPct = (v, meta) => {
        if (meta && !meta.comparable) return `<span class="bc-muted" title="${BC.esc(meta.note || '')}">${BC.esc(meta.label || 'Unavailable')}</span>`;
        if (!Number.isFinite(v)) return '<span class="bc-muted">—</span>';
        return `<span class="${v >= 0 ? 'bc-pos' : 'bc-neg'}">${v >= 0 ? '+' : ''}${v}%</span>`;
      };
      const qRows = ea.quarters.slice(-12);
      const bridge = ea.driverBridge || {};
      return `
        <section class="bc-panel" style="border-left:3px solid ${ea.highSeverityCount ? 'var(--bc-neg,var(--red,#e11d48))' : ea.qualityStatus === 'High Quality' ? 'var(--bc-pos,var(--green,#059669))' : 'var(--bc-warn,var(--amber,#b45309))'}">
          <div class="bc-panel-head">
            <div>
              <h2>Earnings Acceleration, Quality &amp; Drivers (${BC.esc(ea.basis)})</h2>
              <div class="bc-sub">Status: <strong>${BC.esc(ea.qualityStatus)}</strong> · Template: ${BC.esc(ea.sectorTemplate?.label || 'General')} · Filed: ${BC.esc(ea.filedDate || 'Baseline')} ${ea.xbrlUrl ? `· <a href="${BC.esc(ea.xbrlUrl)}" target="_blank" rel="noopener">Source XBRL</a>` : ''}</div>
            </div>
            <span class="bc-panel-meta">${ea.quarterCount}Q verified (${ea.growth.ttmReady ? '8Q TTM Ready' : '<8Q TTM Unavailable'})</span>
          </div>
          <div class="bc-kpis" style="margin-bottom:10px">
            <div class="bc-kpi"><small>Sales YoY / QoQ</small><strong>${fmtPct(ea.growth.revYoy)} / ${fmtPct(ea.growth.revQoq)}</strong><span>3Y CAGR: ${ea.growth.cagr3YRev != null ? ea.growth.cagr3YRev + '%' : 'Unavailable'}</span></div>
            <div class="bc-kpi"><small>EPS YoY / QoQ</small><strong>${fmtPct(ea.growth.epsYoy, ea.quarters.at(-1)?.epsYoyMeta)} / ${fmtPct(ea.growth.epsQoq)}</strong><span>3Y PAT CAGR: ${ea.growth.cagr3YPat != null ? ea.growth.cagr3YPat + '%' : 'Unavailable'}</span></div>
            <div class="bc-kpi"><small>OPM % &amp; Expansion</small><strong>${ea.growth.opm != null ? ea.growth.opm + '%' : '—'}</strong><span>${ea.growth.opmDeltaBps != null ? (ea.growth.opmDeltaBps >= 0 ? '+' : '') + ea.growth.opmDeltaBps + ' bps YoY' : 'Unavailable'}</span></div>
            <div class="bc-kpi"><small>ROCE / Cash Conv.</small><strong>${ea.capital.roce != null ? ea.capital.roce + '%' : '—'} / ${ea.capital.cashConversionPct != null ? ea.capital.cashConversionPct + '%' : '—'}</strong><span>CFO: ${ea.capital.latestCfo != null ? '₹' + ea.capital.latestCfo + ' Cr' : '—'} · FCF: ${ea.capital.latestFcf != null ? '₹' + ea.capital.latestFcf + ' Cr' : '—'}</span></div>
            <div class="bc-kpi"><small>TTM Growth (8Q req)</small><strong>${ea.growth.ttmReady ? `${fmtPct(ea.growth.ttmRevGrowth)} / ${fmtPct(ea.growth.ttmEpsGrowth)}` : 'Unavailable'}</strong><span>${ea.growth.ttmReady ? 'Sales TTM / EPS TTM' : 'Needs 8 same-basis quarters'}</span></div>
          </div>
          ${qRows.length ? `
          <div style="overflow-x:auto;margin-bottom:10px">
            <table class="bc-table" style="min-width:680px">
              <thead><tr><th>Metric (${qRows.length}Q)</th>${qRows.map(q => `<th>${BC.esc(q.label || q.period)}</th>`).join('')}</tr></thead>
              <tbody>
                <tr><td><strong>Sales (₹ Cr)</strong></td>${qRows.map(q => `<td>${q.rev != null ? Math.round(q.rev) : '—'}</td>`).join('')}</tr>
                <tr><td><strong>Sales YoY</strong></td>${qRows.map(q => `<td>${fmtPct(q.revYoy, q.revYoyMeta)}</td>`).join('')}</tr>
                <tr><td><strong>OP YoY</strong></td>${qRows.map(q => `<td>${fmtPct(q.opYoy, q.opYoyMeta)}</td>`).join('')}</tr>
                <tr><td><strong>OPM %</strong></td>${qRows.map(q => `<td>${q.opm != null ? q.opm + '%' : '—'}</td>`).join('')}</tr>
                <tr><td><strong>PAT YoY</strong></td>${qRows.map(q => `<td>${fmtPct(q.patYoy, q.patYoyMeta)}</td>`).join('')}</tr>
                <tr><td><strong>EPS YoY</strong></td>${qRows.map(q => `<td>${fmtPct(q.epsYoy, q.epsYoyMeta)}</td>`).join('')}</tr>
              </tbody>
            </table>
          </div>` : '<div class="bc-note">Quarterly XBRL history unavailable.</div>'}
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
            <div class="bc-panel" style="padding:10px;margin:0">
              <div style="font-weight:700;font-size:12px;margin-bottom:6px">What is driving earnings growth?</div>
              ${bridge.available ? `<div style="font-size:12px">${BC.esc(bridge.summary || '')}</div>
                <ul style="margin:6px 0 0 16px;font-size:11px;color:var(--muted)">
                  ${(bridge.items || []).map(it => `<li><strong>${BC.esc(it.driver)}:</strong> ${BC.esc(it.impact)} (${BC.esc(it.detail)})</li>`).join('')}
                </ul>` : `<div class="bc-muted" style="font-size:12px">${BC.esc(bridge.reason || 'Prior-year quarter bridge unavailable')}</div>`}
            </div>
            <div class="bc-panel" style="padding:10px;margin:0">
              <div style="font-weight:700;font-size:12px;margin-bottom:6px">${BC.esc(ea.sectorMetrics?.template || 'Sector Specific Metrics')}</div>
              <div style="display:grid;grid-template-columns:1fr auto;gap:4px 10px;font-size:11px">
                ${(ea.sectorMetrics?.metrics || []).map(([k, v, ok]) => `<span>${BC.esc(k)}</span><strong class="${ok ? '' : 'bc-muted'}">${BC.esc(v)}</strong>`).join('')}
              </div>
            </div>
          </div>
          ${(ea.positiveEvidence.length || ea.qualityFlags.length) ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:10px">
            <div class="bc-note" style="margin:0"><strong>Positive Earnings Evidence:</strong> ${ea.positiveEvidence.length ? ea.positiveEvidence.map(x => BC.esc(x)).join(' · ') : 'None triggered yet'}</div>
            <div class="bc-note" style="margin:0"><strong>Accounting &amp; Quality Checks:</strong> ${ea.qualityFlags.length ? ea.qualityFlags.map(f => `[${BC.esc(f.severity)}] ${BC.esc(f.label)}`).join(' · ') : 'No material accounting red flags detected'}</div>
          </div>` : ''}
        </section>`;
    };

    const subBody =
      ddSubTab === 'financials'
        ? `<div style="display:flex;flex-direction:column;gap:14px">${renderEaPanel()}${qSvg || ''}${qTable}${annualCard}</div>`
        : ddSubTab === 'ownership'
        ? `<div class="bc-grid-even"><div><div class="td-subhead">Shareholding History</div>${hTable}${dealsCard ? `<div style="margin-top:14px"><div class="td-subhead">NSE Bulk &amp; Block Deals (${symDeals.length})</div>${dealsCard}</div>` : ''}</div><div><div class="td-subhead">Industry Peers${ind ? ` · ${BC.esc(ind)}` : ''}</div>${pTable}</div></div>`
        : ddSubTab === 'catalysts'
        ? (window.BCCatalysts?.renderCompanyTab ? window.BCCatalysts.renderCompanyTab({ sym, isin, filings, symCalls }, () => rerenderIfActive()) : '<div class="bc-empty">Events &amp; Catalysts module is still loading…</div>')
        : ddSubTab === 'filings'
        ? `${callsBlock}${dealsCard ? `<div style="margin-bottom:14px"><div class="td-subhead">NSE Bulk &amp; Block Deals (${symDeals.length})</div>${dealsCard}</div>` : ''}<div class="td-subhead">Exchange Announcements (${filings.length})</div>${fList}`
        : `${plainNoteHtml || '<div class="bc-empty">Plain-language research note module unavailable.</div>'}
          ${overviewCallsBlock}
          ${annualCard}
          <div class="bc-controls" style="margin-top:12px">
            <button type="button" class="bc-btn sm" data-ddsub="catalysts">Events &amp; Catalysts →</button>
            <button type="button" class="bc-btn sm" data-ddsub="financials">Quarterly &amp; Annual (${qRows.length}) →</button>
            <button type="button" class="bc-btn sm" data-ddsub="ownership">Ownership, Deals &amp; Peers (${peers.length}) →</button>
            <button type="button" class="bc-btn sm" data-ddsub="filings">Filings &amp; Concalls (${filings.length + symCalls.length}) →</button>
            <button type="button" class="bc-btn sm" data-go-apex="${BC.esc(sym)}">Apex Fundamentals →</button>
          </div>`;

    const allSymSet = new Set([...snap.active.map(x => x.symbol), ...Object.keys(mc?.m || {}), ...masterBySym.keys()]);
    const datalistOpts = [...allSymSet].slice(0, 3500).map(s => `<option value="${BC.esc(s)}">${BC.esc(companyNameFor(s, mc))}</option>`).join('');
    const latestH = hRows[0];
    const identityMeta = [
      isin ? `ISIN ${BC.esc(isin)}` : '',
      listingRow?.listingDate ? `Listed ${BC.esc(listingRow.listingDate)}` : '',
      masterRow?.sub_industry && masterRow.sub_industry !== classification ? BC.esc(masterRow.sub_industry) : '',
    ].filter(Boolean).join(' · ');

    return `<section class="bc-panel">
      <div class="rh-header">
        <div class="rh-title" style="flex-wrap:wrap;gap:6px 10px">
          <h2>${BC.esc(sym)}</h2>
          ${displayName && displayName !== classification ? `<span>${BC.esc(displayName)}</span>` : (!ind || ind !== classification ? `<span>${BC.esc(ind || 'NSE Cash Equity')}</span>` : '')}
          <span class="bc-pill">${BC.esc(classification)}</span>
          ${identityMeta ? `<span class="bc-panel-meta" style="width:100%">${identityMeta}</span>` : ''}
        </div>
        <div class="bc-controls">
          <input class="bc-input" id="bcCompInput" list="bcSymList" value="${BC.esc(sym)}" placeholder="Search symbol / company…" style="width:190px;text-transform:uppercase">
          <datalist id="bcSymList">${datalistOpts}</datalist>
          <button type="button" class="bc-btn sm primary" id="bcCompGo">Load</button>
          <button type="button" class="bc-btn sm" data-watch="${BC.esc(sym)}">${snap.watchlist.has(sym) ? '★ Saved' : '☆ Watch'}</button>
          <button type="button" class="bc-btn sm" data-open="${BC.esc(sym)}">Open Chart ↗</button>
          <button type="button" class="bc-btn sm" data-go-apex="${BC.esc(sym)}">Apex View</button>
        </div>
      </div>

      ${(() => {
        if (!window.BCRedFlags?.analyze) return '';
        const rf = window.BCRedFlags.analyze(sym, { mc, tech, events: allFilings, deals: allSymDeals });
        const cls = rf.level === 'CLEAN' ? 'clean' : rf.level === 'WATCH' ? 'watch' : '';
        const pillCls = rf.level === 'CLEAN' ? 'pos' : rf.level === 'WATCH' ? 'warn' : 'neg';
        if (!rf.flags.length) {
          return `<div class="bc-rf-banner clean"><summary style="list-style:none"><span class="bc-pill pos">CLEAN</span><span>No automated red flags triggered from loaded filings, pledge, leverage, ownership, or YoY earnings.</span></summary></div>`;
        }
        return `<details class="bc-rf-banner ${cls}" ${rf.level === 'CRITICAL' ? 'open' : ''}>
          <summary><span class="bc-pill ${pillCls}">${BC.esc(rf.level)}</span><span>${rf.flags.length} red flag${rf.flags.length === 1 ? '' : 's'} detected (risk score ${rf.score}/100)</span><span class="muted" style="margin-left:auto;font-size:11px;font-weight:500">${rf.flags.slice(0, 2).map(f => BC.esc(f.label)).join(' · ')}</span></summary>
          <ul class="bc-rf-list">${rf.flags.map(f => `<li><span class="bc-pill ${f.severity === 'CRITICAL' ? 'neg' : f.severity === 'HIGH' ? 'warn' : ''}">${BC.esc(f.severity)}</span><span><strong>${BC.esc(f.label)}</strong> — ${BC.esc(f.detail)}${f.url ? ` <a href="${BC.esc(f.url)}" target="_blank" rel="noopener noreferrer">Filing ↗</a>` : ''}</span></li>`).join('')}</ul>
        </details>`;
      })()}

      ${window.SwingGrowth.company(mc, sym)}

      <div class="bc-kpis" style="margin-bottom:14px">
        <div class="bc-kpi"><small>Market Cap</small><strong>${mRow && Number.isFinite(mRow[1]) ? '₹' + Math.round(mRow[1]).toLocaleString('en-IN') + ' cr' : '—'}</strong><span>${mcDt ? 'Snapshot: ' + BC.esc(mcDt) : (baselineTriggered ? 'Loading baseline…' : 'Unavailable')}${mRow?.[9] ? ' · ' + BC.esc(String(mRow[9]).toUpperCase()) : ''}</span></div>
        <div class="bc-kpi"><small>Valuation (P/E · P/B)</small><strong>${mRow ? `${BC.fmt(mRow[2], 1)}× / ${BC.fmt(mRow[3], 2)}×` : '—'}</strong><span>Div yield ${mRow ? BC.fmt(mRow[4], 2) + '%' : '—'}</span></div>
        <div class="bc-kpi"><small>ROE / ROCE</small><strong>${mRow ? `${BC.fmt(mRow[5], 1)}% / ${BC.fmt(mRow[6], 1)}%` : '—'}</strong><span>D/E ${mRow ? BC.fmt(mRow[7], 2) + '×' : '—'}</span></div>
        <div class="bc-kpi"><small>Latest YoY (${BC.esc(lastQ?.[0] || '—')})</small><strong class="${BC.clsSign(salesYoy)}">${BC.fmtSigned(salesYoy, 1, '%')}</strong><span>PAT ${BC.fmtSigned(patYoy, 1, '%')} · OPM Δ ${BC.fmtSigned(opmChg, 1, ' pp')}</span></div>
        <div class="bc-kpi"><small>Annual EPS (${annualEps ? 'FY' + BC.esc(annualEps.year) : '—'})</small><strong>${annualEps ? '₹' + BC.fmt(annualEps.eps, 2) : '—'}</strong><span class="${annualEps && hasNumeric(annualEps.growthPct) ? BC.clsSign(annualEps.growthPct) : ''}">${annualEps && hasNumeric(annualEps.growthPct) ? BC.fmtSigned(annualEps.growthPct, 1, '% YoY') : 'No annual pair'}</span></div>
        <div class="bc-kpi"><small>Ownership &amp; Pledge</small><strong>${latestH && Number.isFinite(latestH[2]) ? 'FII ' + BC.fmt(latestH[2], 1) + '%' : '—'}</strong><span>${ownDelta && hasNumeric(ownDelta.change) ? `FII Δ ${BC.fmtSigned(ownDelta.change, 2, ' pp')}` : (hasPledge ? `Pledge ${BC.fmt(pl[1], 1)}%` : 'XBRL history')}</span></div>
        <div class="bc-kpi"><small>Technical Strength</small>${(() => {
          if (tech) return `<strong>RS ${tech.rs ?? '—'}</strong><span>₹${BC.fmt(tech.close, 2)} · ${BC.fmtSigned(tech.near, 1, '%')} 52W · ${BC.esc(sm?.bias || '—')}</span>`;
          const em = BC.getExtraChartMeta?.(sym);
          if (em) return `<strong>₹${BC.fmt(em.close, 2)}</strong><span>${em.newListing ? 'New listing' : 'Chart'} · ${em.n}D (${BC.esc(em.series)}) · ${BC.esc(em.last)}</span>`;
          return `<strong>—</strong><span>Not in loaded price tape</span>`;
        })()}</div>
      </div>

      <div class="bc-tabs" style="margin-bottom:14px" role="tablist">
        <button type="button" class="${isOverview ? 'active' : ''}" data-ddsub="overview">Overview</button>
        <button type="button" class="${ddSubTab === 'catalysts' ? 'active' : ''}" data-ddsub="catalysts">Events &amp; Catalysts</button>
        <button type="button" class="${ddSubTab === 'financials' ? 'active' : ''}" data-ddsub="financials">Quarterly &amp; Annual (${qRows.length})</button>
        <button type="button" class="${ddSubTab === 'ownership' ? 'active' : ''}" data-ddsub="ownership">Ownership, Deals &amp; Peers (${peers.length})</button>
        <button type="button" class="${ddSubTab === 'filings' ? 'active' : ''}" data-ddsub="filings">Filings &amp; Concalls (${filings.length + symCalls.length})</button>
      </div>

      ${subBody}
      <p class="bc-panel-meta" style="margin:12px 0 0">${(() => {
        const lm = BC.getLiveMeta?.()?.fundamentals;
        const xMeta = mc.xbrlMeta?.[sym];
        const xLink = xMeta?.url && safeUrl(xMeta.url) ? ` · <a href="${BC.esc(safeUrl(xMeta.url))}" target="_blank" rel="noopener noreferrer" style="color:var(--bc-accent)">NSE iXBRL ↗</a>` : '';
        if (xMeta) return `Quarterly &amp; shareholding: official NSE XBRL (basis: ${BC.esc(xMeta.basis)}, filed ${BC.esc(xMeta.filed)})${xLink}. Market cap, valuation and balance-sheet ratios: third-party market-metrics baseline as of ${BC.esc(mcDt || '—')}; not NSE-verified. Zero fabricated figures.`;
        if (lm) { const upd = (lm.updated || '').slice(0, 10); return `Live NSE XBRL feed active (${BC.esc(lm.results_qe || '—')}${upd ? `, updated ${BC.esc(upd)}` : ''}). Market cap, valuation and balance-sheet ratios: third-party market-metrics baseline as of ${BC.esc(mcDt || '—')}; not NSE-verified. Zero fabricated figures.`; }
        return `Market metrics use the third-party baseline as of ${BC.esc(mcDt || '—')}; official exchange filings are linked separately where available. Zero estimated or fabricated financial data.`;
      })()}</p>
    </section>`;
  }

  function renderInlineMd(target, text) {
    const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) target.append(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('**')) { const b = document.createElement('strong'); b.textContent = tok.slice(2, -2); target.append(b); }
      else if (tok.startsWith('`')) { const c = document.createElement('code'); c.textContent = tok.slice(1, -1); target.append(c); }
      else { const em = document.createElement('em'); em.textContent = tok.slice(1, -1); target.append(em); }
      last = re.lastIndex;
    }
    if (last < text.length) target.append(document.createTextNode(text.slice(last)));
  }

  function renderMdBox(md) {
    const box = document.createElement('div');
    box.className = 'bc-md-summary';
    let listEl = null;
    for (const rawLine of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
      const line = rawLine.trim();
      if (!line) { listEl = null; continue; }
      if (/^[-*_]{3,}$/.test(line)) { listEl = null; box.append(document.createElement('hr')); continue; }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { listEl = null; const el = document.createElement('h' + Math.min(5, h[1].length + 2)); renderInlineMd(el, h[2]); box.append(el); continue; }
      const ul = line.match(/^[-*•]\s+(.*)$/);
      const ol = !ul && line.match(/^\d+\.\s+(.*)$/);
      if (ul || ol) {
        const tag = ul ? 'ul' : 'ol';
        if (!listEl || listEl.tagName.toLowerCase() !== tag) { listEl = document.createElement(tag); box.append(listEl); }
        const li = document.createElement('li'); renderInlineMd(li, (ul || ol)[1]); listEl.append(li); continue;
      }
      listEl = null; const p = document.createElement('p'); renderInlineMd(p, line); box.append(p);
    }
    return box;
  }

  function resolveSearchSym(rawSym, isin) {
    const s = String(rawSym || '').trim().toUpperCase();
    const map = window.__bcIsinToNse;
    const isinKey = String(isin || '').trim().toUpperCase();
    if (s.endsWith('.BO') && isinKey && map?.has(isinKey)) return map.get(isinKey);
    if (s.endsWith('.NS')) return s.replace(/\.NS$/i, '');
    return s;
  }

  function renderGlobalSearch(events, mc) {
    const rawQ = BC.normalizeSearch(globalQuery);
    if (!rawQ) return '';
    const terms = rawQ.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    const seenCo = new Set();
    const pool = searchIndex?.items;
    if (Array.isArray(pool) && pool.length) {
      for (const it of pool) {
        if (matches.length >= 40) break;
        const hay = (
          (it.s || '') + ' ' + (it.n || '') + ' ' + (it.sec || '') + ' ' + (it.grp || '') + ' ' +
          (it.sub || '') + ' ' + (it.isin || '') + ' ' + (it.x || '') + ' ' + (it.ti || '') + ' ' +
          (Array.isArray(it.t) ? it.t.join(' ') : '') + ' ' + (it.p || '') + ' ' + (it.c || '') + ' ' +
          (it.cl || '') + ' ' + (it.side || '') + ' ' + (it.dt || '')
        ).toLowerCase();
        if (!terms.every(t => hay.includes(t))) continue;
        if (it.k === 'company') {
          const cs = resolveSearchSym(it.s, it.isin);
          if (seenCo.has(cs)) continue;
          seenCo.add(cs);
          matches.push({ ...it, s: cs });
        } else {
          matches.push(it);
        }
      }
    } else {
      for (const ev of events) {
        if (matches.length >= 25) break;
        const hay = `${ev.symbol} ${companyNameFor(ev.symbol, mc)} ${ev.summary} ${ev.title} ${ev.tags.join(' ')}`.toLowerCase();
        if (terms.every(t => hay.includes(t))) matches.push({ k: 'filing', d: ev.date, s: ev.symbol, t: ev.tags, x: ev.summary || ev.title, u: safeUrl(ev.url) });
      }
      for (const d of dealsAll) {
        if (matches.length >= 40) break;
        const hay = `${d.symbol} ${d.investor} ${d.side} ${d.dealType}`.toLowerCase();
        if (terms.every(t => hay.includes(t))) matches.push({ k: 'deal', d: d.date, s: d.symbol, side: d.side, dt: d.dealType, cl: d.investor, val: d.valueCr });
      }
    }
    if (!matches.length) {
      return `<div class="bc-gsearch-results"><div class="bc-empty" style="padding:12px">No matches for “${BC.esc(rawQ)}” across companies, filings, concall metadata, or deals.</div></div>`;
    }
    const kindPill = k => k === 'filing' ? ['info', 'Filing'] : k === 'concall' ? ['accent', 'Concall'] : k === 'deal' ? ['warn', 'Deal'] : ['pos', 'Company'];
    return `<div class="bc-gsearch-results">
      ${matches.map(it => {
        const [cls, lbl] = kindPill(it.k);
        const sym = resolveSearchSym(it.s, it.isin);
        const desc = it.k === 'company' ? `${it.n || sym} · ${[it.sec, it.grp, it.isin].filter(Boolean).join(' · ')}`
          : it.k === 'filing' ? (it.x || it.ti || 'Exchange filing')
          : it.k === 'concall' ? `${it.c || sym} · ${it.p || 'Call'}${it.r ? ' · AI summary ready' : ''}`
          : `${it.dt || 'DEAL'} ${String(it.side || '').toUpperCase()} · ${it.cl || 'Client'} · ₹${BC.fmt(it.val, 2)} cr`;
        const linkUrl = it.k === 'filing' ? safeUrl(it.u) : it.k === 'concall' ? safeUrl(it.f) : '';
        return `<div class="bc-gs-item">
          <div class="bc-gs-main">
            <div class="bc-gs-meta">
              <span class="bc-pill ${cls}">${lbl}</span>
              <button type="button" class="bc-link-sym" data-comp="${BC.esc(sym)}">${BC.esc(sym)}</button>
              ${it.d ? `<span class="muted" style="font-size:10.5px">${BC.esc(it.d)}</span>` : ''}
            </div>
            <div>${BC.esc(desc)}</div>
          </div>
          <div class="bc-controls" style="flex:none">
            <button type="button" class="bc-btn sm" data-comp="${BC.esc(sym)}">Dive</button>
            <button type="button" class="bc-btn sm" data-open="${BC.esc(sym)}">Chart ↗</button>
            ${linkUrl ? `<a class="bc-btn sm" href="${BC.esc(linkUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }

  function ensureApexFeeds(sym, host) {
    if (!liveFundRequested) {
      liveFundRequested = true;
      const loader = typeof window.__t1GetLiveFundamentals === 'function'
        ? window.__t1GetLiveFundamentals()
        : fetch('./data/live-fundamentals.json', { cache: 'no-store', credentials: 'omit' }).then(r => (r.ok ? r.json() : null));
      Promise.resolve(loader)
        .then(payload => {
          if (payload && typeof payload === 'object') {
            liveFundPayload = payload;
            rerenderIfActive(host);
          } else {
            liveFundRequested = false;
          }
        })
        .catch(() => { liveFundRequested = false; });
    }
    if (sym && !apexAnnualRequested.has(sym) && window.BCApexFundamentals?.fetchAnnual) {
      apexAnnualRequested.add(sym);
      window.BCApexFundamentals.fetchAnnual(sym)
        .then(data => {
          if (data) {
            apexAnnualMap.set(sym, data);
            rerenderIfActive(host);
          } else {
            apexAnnualRequested.delete(sym);
          }
        })
        .catch(() => { apexAnnualRequested.delete(sym); });
    }
  }

  function renderApex(events, snap, mc, host) {
    const pickSym = (state.company || (typeof selected !== 'undefined' ? selected : '') || snap.active[0]?.symbol || '').toUpperCase();
    const sym = pickSym;
    ensureApexFeeds(sym, host);
    const mRow = mc?.m?.[sym] || null;
    const masterRow = masterBySym.get(sym) || null;
    const listingRow = listingBySym.get(sym) || null;
    const tech = snap.metricsMap?.get(sym) || null;
    const qRows = (mc?.q?.[sym] || []).filter(r => Array.isArray(r) && r[0] != null && r[0] !== '').sort((a, b) => comparePeriod(a[0], b[0]));
    const holdingByPeriod = new Map();
    for (const raw of (mc?.h?.[sym] || [])) {
      const row = normalizeHoldingRow(raw);
      if (!row) continue;
      const key = row[0].replace(/\s+/g, '').toLowerCase();
      const prior = holdingByPeriod.get(key);
      const score = x => [x[1], x[2], x[3], x[4], x[8], x[9], x[10]].filter(v => v != null && v !== '').length;
      if (!prior || score(row) > score(prior)) holdingByPeriod.set(key, row);
    }
    const hRows = [...holdingByPeriod.values()].sort((a, b) => comparePeriod(b[0], a[0]));
    const taxInfo = window.BCGroups?.resolveTaxonomy?.(sym, tech, mRow) || null;
    const taxInd = taxInfo && taxInfo.sector && taxInfo.sector !== 'Unknown sector' ? (taxInfo.group && taxInfo.group !== 'Unclassified Group' ? taxInfo.group : taxInfo.sector) : '';
    const ind = tech?.industry || masterRow?.group || masterRow?.sector || (sym === '360ONE' ? 'Wealth & Asset Management' : taxInd);
    const indOf = x => x.industry || (() => { const t = window.BCGroups?.resolveTaxonomy?.(x.symbol, x, mc?.m?.[x.symbol]); return t && t.group && t.group !== 'Unclassified Group' ? t.group : ''; })();
    const peerPool = [];
    const seenPeer = new Set([sym]);
    if (ind) {
      for (const x of snap.active) {
        if (seenPeer.has(x.symbol) || x.excluded) continue;
        if (x.industry === ind || (taxInd && indOf(x) === taxInd)) {
          seenPeer.add(x.symbol);
          peerPool.push(x);
        }
      }
      if (!peerPool.length && masterRow) {
        const targetGrp = masterRow.group || '';
        const targetSub = masterRow.sub_industry || '';
        for (const [mSym, mItem] of masterBySym.entries()) {
          if (seenPeer.has(mSym) || !mc?.m?.[mSym]) continue;
          if ((targetSub && mItem.sub_industry === targetSub) || (targetGrp && mItem.group === targetGrp)) {
            seenPeer.add(mSym);
            const t = snap.metricsMap?.get(mSym);
            peerPool.push({ symbol: mSym, close: t?.close ?? NaN, rs: t?.rs ?? null, ret21: t?.ret21 ?? NaN });
          }
        }
        peerPool.sort((a, b) => sortNumber(mc?.m?.[b.symbol]?.[1]) - sortNumber(mc?.m?.[a.symbol]?.[1]));
      } else {
        peerPool.sort((a, b) => sortNumber(b.rs) - sortNumber(a.rs));
      }
    }
    const peers = peerPool.slice(0, 10);
    const symCalls = Array.isArray(concalls?.companies?.[sym]) ? [...concalls.companies[sym]].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
    const filings = events.filter(e => e.symbol === sym).slice(0, 15);
    const symDeals = (dealsBySym.get(sym) || []).slice(0, 10);
    const allSymSet = new Set([...snap.active.map(x => x.symbol), ...Object.keys(mc?.m || {}), ...masterBySym.keys()]);
    const allSymOptions = [...allSymSet].slice(0, 3500).map(s => `<option value="${BC.esc(s)}">${BC.esc(companyNameFor(s, mc))}</option>`).join('');
    const ctx = {
      sym,
      displayName: companyNameFor(sym, mc),
      ind,
      isin: masterRow?.isin || listingRow?.isin || '',
      listingDate: listingRow?.listingDate || '',
      mRow,
      tech,
      qRows,
      hRows,
      pledgeRow: mc?.pledge?.[sym] || liveFundPayload?.pledge?.[sym] || null,
      stmt: liveFundPayload?.statements?.[sym] || null,
      annual: apexAnnualMap.get(sym) || null,
      peers,
      symCalls,
      filings,
      symDeals,
      mc,
      allSymOptions,
      onSelectSymbol: next => {
        state.company = String(next || '').trim().toUpperCase();
        syncCtxToCompany(state.company);
        render(host);
      },
    };
    lastApexCtx = ctx;
    if (!window.BCApexFundamentals?.renderHTML) {
      return '<div class="bc-empty">Apex Fundamentals module is still loading…</div>';
    }
    return window.BCApexFundamentals.renderHTML(ctx);
  }

  let lastCtxSym = '';
  function syncCtxToCompany(sym) {
    const s = String(sym || '').trim().toUpperCase();
    const cur = String(BC.ctx?.get?.()?.symbol || '').trim().toUpperCase();
    if (s && cur && cur !== s && BC.ctx?.set) {
      BC.ctx.set({ symbol: s });
      lastCtxSym = s;
    } else {
      lastCtxSym = cur;
    }
  }
  function syncCompanyFromCtx() {
    const cur = String(BC.ctx?.get?.()?.symbol || '').trim().toUpperCase();
    if (cur && cur !== lastCtxSym) {
      lastCtxSym = cur;
      state.company = cur;
    }
    if (state.company && window.BCCatalysts?.peekPendingOpen?.(state.company)) {
      tab = 'company';
      ddSubTab = 'catalysts';
    }
  }

  function render(host) {
    syncCompanyFromCtx();
    ensureConcalls(host);
    ensureSearchIndex(host);
    ensureEnrichmentDatasets(host);
    const snap = BC.snapshot();
    const mc = BC.getMcSnapshot();
    const { events, tags } = loadEvents();
    const companiesCount = new Set(events.map(e => e.symbol)).size;
    const orderWins = events.filter(e => e.tags.includes('order_win')).length;
    const capex = events.filter(e => e.tags.includes('capacity_expansion')).length;
    const callCount = events.filter(e => e.tags.includes('earnings_call')).length;
    const indexedCalls = concalls?.companies ? Object.values(concalls.companies).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0) : 0;
    const summaryCount = Number.isFinite(concalls?.summary_count) ? concalls.summary_count : 0;
    const mcCount = Object.keys(mc?.m || {}).length;
    const pledgeCount = Object.values(mc?.pledge || {}).filter(v => Array.isArray(v) && Number(v[1]) > 0).length;

    const renderFundScreener = () => {
      const EA = typeof window !== 'undefined' ? window.BCEarnings : null;
      const presets = EA?.FUND_PRESETS || [];
      if (!presets.length || !EA?.analyzeCompany) {
        return '<div class="bc-panel"><div class="bc-note">Fundamental Screener requires verified company financial data.</div></div>';
      }
      const stKey = 'bc_fund_screen_state_v1';
      const savedKey = 'bc_fund_saved_screens_v1';
      const defState = { presetId: presets[0].id, minSalesYoy: '', minEpsYoy: '', minOpm: '', minRoce: '', cleanOnly: false, q: '' };
      let fsState = { ...defState };
      try { fsState = { ...defState, ...JSON.parse(localStorage.getItem(stKey) || '{}') }; } catch {}
      let savedScreens = [];
      try { savedScreens = JSON.parse(localStorage.getItem(savedKey) || '[]'); if (!Array.isArray(savedScreens)) savedScreens = []; } catch {}

      const activePreset = presets.find(p => p.id === fsState.presetId) || presets[0];
      const activeList = Array.isArray(snap?.active) ? snap.active : [];
      const liveFund = BC.getLiveFundamentals?.();
      const deals = BC.getAllDeals?.() || [];
      const matches = [];
      for (const stock of activeList) {
        const symCode = stock.symbol;
        if (!symCode) continue;
        if (fsState.q) {
          const qUp = fsState.q.trim().toUpperCase();
          if (!symCode.includes(qUp) && !(stock.name || '').toUpperCase().includes(qUp)) continue;
        }
        const ea = EA.analyzeCompany(symCode, { mc, liveFundamentals: liveFund, deals, events }, { sector: stock.sector, industry: stock.industry });
        if (!ea.latestQuarter && !Number.isFinite(ea.capital.roce)) continue;
        const close = Number(stock.close);
        const pivot = Number(stock.high20) || Number(stock.high52w) || close;
        const gap = (Number.isFinite(close) && Number.isFinite(pivot) && pivot > 0) ? ((close / pivot) - 1) * 100 : null;
        const tech = {
          rs: Number(stock.rs),
          rsDelta: Number(stock.rsDelta21),
          close,
          s50: Number(stock.sma50),
          s200: Number(stock.sma200),
          gap,
          failed: !!stock.excluded,
        };
        if (!activePreset.test(ea, tech)) continue;
        if (fsState.minSalesYoy !== '' && (!Number.isFinite(ea.growth.revYoy) || ea.growth.revYoy < Number(fsState.minSalesYoy))) continue;
        if (fsState.minEpsYoy !== '' && (!Number.isFinite(ea.growth.epsYoy) || ea.growth.epsYoy < Number(fsState.minEpsYoy))) continue;
        if (fsState.minOpm !== '' && (!Number.isFinite(ea.growth.opm) || ea.growth.opm < Number(fsState.minOpm))) continue;
        if (fsState.minRoce !== '' && (!Number.isFinite(ea.capital.roce) || ea.capital.roce < Number(fsState.minRoce))) continue;
        if (fsState.cleanOnly && ea.highSeverityCount > 0) continue;
        matches.push({ stock, ea, tech });
      }
      matches.sort((a, b) => (b.ea.growth.epsYoy ?? -999) - (a.ea.growth.epsYoy ?? -999) || (b.tech.rs || 0) - (a.tech.rs || 0));

      setTimeout(() => {
        const rootEl = host.querySelector('#bcFundScreenRoot');
        if (!rootEl) return;
        const saveAndRerender = patch => {
          fsState = { ...fsState, ...patch };
          try { localStorage.setItem(stKey, JSON.stringify(fsState)); } catch {}
          render(host);
        };
        rootEl.querySelector('#bcFsPreset')?.addEventListener('change', e => saveAndRerender({ presetId: e.target.value }));
        rootEl.querySelector('#bcFsMinSales')?.addEventListener('change', e => saveAndRerender({ minSalesYoy: e.target.value }));
        rootEl.querySelector('#bcFsMinEps')?.addEventListener('change', e => saveAndRerender({ minEpsYoy: e.target.value }));
        rootEl.querySelector('#bcFsMinOpm')?.addEventListener('change', e => saveAndRerender({ minOpm: e.target.value }));
        rootEl.querySelector('#bcFsMinRoce')?.addEventListener('change', e => saveAndRerender({ minRoce: e.target.value }));
        rootEl.querySelector('#bcFsClean')?.addEventListener('change', e => saveAndRerender({ cleanOnly: e.target.checked }));
        rootEl.querySelector('#bcFsSearch')?.addEventListener('change', e => saveAndRerender({ q: e.target.value }));
        rootEl.querySelector('#bcFsReset')?.addEventListener('click', () => {
          try { localStorage.removeItem(stKey); } catch {}
          render(host);
        });
        rootEl.querySelector('#bcFsSaveBtn')?.addEventListener('click', () => {
          const name = prompt('Save Fundamental Screen as:', activePreset.name);
          if (!name || !name.trim()) return;
          const next = savedScreens.filter(s => s.name !== name.trim()).concat([{ name: name.trim(), state: fsState }]);
          try { localStorage.setItem(savedKey, JSON.stringify(next.slice(-15))); } catch {}
          render(host);
        });
        rootEl.querySelector('#bcFsSavedPick')?.addEventListener('change', e => {
          const hit = savedScreens.find(s => s.name === e.target.value);
          if (hit?.state) saveAndRerender(hit.state);
        });
        rootEl.querySelector('#bcFsCsv')?.addEventListener('click', () => {
          const hdr = ['Symbol', 'Sector', 'Quarter', 'Sales_YoY_%', 'EPS_YoY_%', 'OPM_%', 'OPM_Delta_Bps', 'ROCE_%', 'Cash_Conv_%', 'Quality_Status', 'RS', 'Basis'];
          const lines = [hdr.join(',')].concat(matches.map(({ stock, ea, tech }) => [
            stock.symbol, stock.sector || '', ea.latestQuarter || '', ea.growth.revYoy ?? '', ea.growth.epsYoy ?? '',
            ea.growth.opm ?? '', ea.growth.opmDeltaBps ?? '', ea.capital.roce ?? '', ea.capital.cashConversionPct ?? '',
            ea.qualityStatus || '', Number.isFinite(tech.rs) ? tech.rs : '', ea.basis || '',
          ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')));
          const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `fundamental-${activePreset.id}.csv`;
          a.click();
        });
        rootEl.querySelectorAll('[data-fs-sym]').forEach(btn => btn.addEventListener('click', () => {
          const sy = btn.getAttribute('data-fs-sym');
          if (!sy) return;
          state.company = sy;
          syncCtxToCompany(sy);
          tab = 'company';
          render(host);
        }));
      }, 0);

      const fmtV = v => Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v}%` : '—';
      return `<div id="bcFundScreenRoot" style="display:flex;flex-direction:column;gap:12px">
        <section class="bc-panel">
          <div class="bc-panel-head">
            <div>
              <h2>Fundamental Screener Engine (15 Presets + Multi-Filter Combiner)</h2>
              <div class="bc-sub">Rule: <strong>${BC.esc(activePreset.ruleText)}</strong></div>
            </div>
            <span class="bc-panel-meta">${matches.length} qualifying companies</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-top:8px">
            <label style="font-size:11px">Preset<br>
              <select id="bcFsPreset" class="bc-input" style="min-width:240px">
                ${presets.map(p => `<option value="${BC.esc(p.id)}" ${p.id === activePreset.id ? 'selected' : ''}>${BC.esc(p.name)}</option>`).join('')}
              </select>
            </label>
            <label style="font-size:11px">Min Sales YoY%<br><input id="bcFsMinSales" type="number" class="bc-input" style="width:90px" value="${BC.esc(fsState.minSalesYoy)}" placeholder="e.g. 15"></label>
            <label style="font-size:11px">Min EPS YoY%<br><input id="bcFsMinEps" type="number" class="bc-input" style="width:90px" value="${BC.esc(fsState.minEpsYoy)}" placeholder="e.g. 20"></label>
            <label style="font-size:11px">Min OPM%<br><input id="bcFsMinOpm" type="number" class="bc-input" style="width:80px" value="${BC.esc(fsState.minOpm)}" placeholder="e.g. 12"></label>
            <label style="font-size:11px">Min ROCE%<br><input id="bcFsMinRoce" type="number" class="bc-input" style="width:80px" value="${BC.esc(fsState.minRoce)}" placeholder="e.g. 18"></label>
            <label style="font-size:11px">Search<br><input id="bcFsSearch" type="text" class="bc-input" style="width:120px" value="${BC.esc(fsState.q)}" placeholder="Symbol..."></label>
            <label style="display:flex;gap:5px;align-items:center;font-size:11px;padding-bottom:6px"><input id="bcFsClean" type="checkbox" ${fsState.cleanOnly ? 'checked' : ''}> Zero High/Critical flags</label>
            <button id="bcFsSaveBtn" type="button" class="bc-btn sm">Save Screen</button>
            ${savedScreens.length ? `<select id="bcFsSavedPick" class="bc-input" style="max-width:160px"><option value="">Load Saved (${savedScreens.length})</option>${savedScreens.map(s => `<option value="${BC.esc(s.name)}">${BC.esc(s.name)}</option>`).join('')}</select>` : ''}
            <button id="bcFsCsv" type="button" class="bc-btn sm">Export CSV</button>
            <button id="bcFsReset" type="button" class="bc-btn sm">Reset</button>
          </div>
        </section>
        <section class="bc-panel">
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Quarter</th><th>Sales YoY</th><th>EPS YoY</th><th>OPM % (Δbps)</th><th>ROCE %</th><th>CFO / OP</th><th>RS</th><th>Quality</th><th>Drivers / Acceleration</th></tr></thead>
            <tbody>
              ${matches.length ? matches.slice(0, 120).map(({ stock, ea, tech }) => `
                <tr>
                  <td><button type="button" class="bc-link" data-fs-sym="${BC.esc(stock.symbol)}">${BC.esc(stock.symbol)}</button></td>
                  <td>${BC.esc(ea.latestQuarter || '—')} <small class="bc-muted">(${BC.esc(ea.basis)})</small></td>
                  <td>${fmtV(ea.growth.revYoy)}</td>
                  <td>${ea.quarters.at(-1)?.epsYoyMeta && !ea.quarters.at(-1).epsYoyMeta.comparable ? BC.esc(ea.quarters.at(-1).epsYoyMeta.label) : fmtV(ea.growth.epsYoy)}</td>
                  <td>${ea.growth.opm ?? '—'}% <small class="${(ea.growth.opmDeltaBps || 0) >= 0 ? 'bc-pos' : 'bc-neg'}">(${ea.growth.opmDeltaBps != null ? (ea.growth.opmDeltaBps >= 0 ? '+' : '') + ea.growth.opmDeltaBps : '—'})</small></td>
                  <td>${ea.capital.roce ?? '—'}%</td>
                  <td>${ea.capital.cashConversionPct != null ? ea.capital.cashConversionPct + '%' : '—'}</td>
                  <td>${Number.isFinite(tech.rs) ? Math.round(tech.rs) : '—'}</td>
                  <td><span class="${ea.highSeverityCount ? 'bc-neg' : 'bc-pos'}">${BC.esc(ea.qualityStatus)}</span></td>
                  <td style="font-size:11px">${BC.esc(ea.positiveEvidence.slice(0, 2).join('; ') || ea.driverBridge?.summary || '—')}</td>
                </tr>`).join('') : '<tr><td colspan="10" class="bc-muted">No companies satisfy all active preset &amp; filter rules with verified financial history.</td></tr>'}
            </tbody>
          </table></div>
        </section>
      </div>`;
    };

    const renderStockCommandBrief = () => {
      const sym = (state.company || snap?.selected || '').trim().toUpperCase();
      if (!sym) return '';
      const st = snap?.metricsMap?.get(sym);
      const bars = snap?.series?.(sym) || [];
      const AP = window.BCAplus;
      const EA = window.BCEarnings;
      const Inst = window.BCInstitutional;
      const TP = window.BCTradePlanner;
      const PS = window.BCPortfolioSim;

      const ea = EA?.analyzeCompany ? EA.analyzeCompany(sym, { mc, liveFundamentals: BC.getLiveFundamentals?.(), deals: BC.getAllDeals?.() || [], events }, { sector: st?.sector, industry: st?.industry }) : null;
      const ap = AP?.evaluateStock && st ? AP.evaluateStock(sym, { tech: st, bars, rawBars: bars, mc, liveFundamentals: BC.getLiveFundamentals?.(), earnings: ea }) : null;
      const inst = Inst?.analyzeSymbol ? Inst.analyzeSymbol(sym, { mc, liveFundamentals: BC.getLiveFundamentals?.(), dealsMap: Inst.computeNetDirectionalDeals?.(BC.getAllDeals?.() || [], { windowDays: 90, refDate: snap?.latest })?.bySymbol, events, stockMeta: st, techVol: ap?.volume, ea }) : null;
      const pfBook = BC.getModule('portfolio')?.getActivePortfolio?.() || { capital: 500000, positions: [] };
      const regLabel = window.BCRegime?.getPrimary?.(snap)?.adaptiveState || window.BCRegime?.getPrimary?.(snap)?.label || 'Unknown';
      const pfBookInfo = PS?.analyzeBook ? PS.analyzeBook({ capital: pfBook.capital || 500000, positions: pfBook.positions || [], metricsMap: snap?.metricsMap, seriesFn: s => snap?.series(s), events }) : null;
      const tp = TP?.buildTradePlan && st ? TP.buildTradePlan({
        symbol: sym, bars, stockMeta: st, aplusEval: ap, baseAnalysis: ap?.base, ea, inst, events,
        portfolioState: { availableCapital: pfBookInfo?.availableCapital ?? (pfBook.capital || 500000), currentHeatPct: pfBookInfo?.currentHeatPct ?? 0 },
        capital: pfBook.capital || 500000, riskBudgetPct: 0.5, marketRegimeLabel: regLabel,
      }) : null;
      const primaryCapHub = window.BCRegime?.getPrimary?.(snap)?.exposureCapPct;
      const suit = PS?.evaluateOpportunitySuitability && pfBookInfo && tp?.ok ? PS.evaluateOpportunitySuitability({
        symbol: sym, stockQualityScore: ap?.score ?? null, entryPrice: tp.currentPrice, stopPrice: tp.invalidationLevel,
        qty: tp.positionSize, sector: st?.sector || st?.industry, bookAnalysis: pfBookInfo, seriesFn: s => snap?.series(s), upcomingEarnings: !!tp.upcomingResults,
        exposureCapPct: Number.isFinite(Number(primaryCapHub)) ? Number(primaryCapHub) : null,
        accountConfigured: !!(pfBook && Number.isFinite(Number(pfBook.capital)) && Number(pfBook.capital) > 0 && pfBook.isConfigured !== false),
      }) : null;

      // Assemble positive & negative evidence bullets strictly from real engine outputs
      const posEv = [];
      const negEv = [];
      if (ea?.positiveEvidence?.length) posEv.push(...ea.positiveEvidence.slice(0, 3));
      if (ap?.volume?.classification === 'Potential accumulation' || ap?.volume?.classification === 'Breakout participation') posEv.push(`Volume footprint: ${ap.volume.classification} (RVOL ${ap.volume.rvol20}×)`);
      if (ap?.base?.isGenuineVcp) posEv.push(`Contracting base (${ap.base.contractions.map(c => c.depthPct + '%').join(' → ')})`);
      if (st?.rs >= 80) posEv.push(`Strong RS leadership (${st.rs} percentile)`);
      if (inst && ['Verified institutional accumulation', 'Sustained accumulation'].includes(inst.classification)) posEv.push(`${inst.classification} (${inst.reportingPeriod})`);

      if (ea?.qualityFlags?.length) negEv.push(...ea.qualityFlags.slice(0, 2).map(f => `[${f.severity}] ${f.label}`));
      if (tp?.reasonsToAvoid?.length) negEv.push(...tp.reasonsToAvoid.slice(0, 2));
      if (suit?.portfolioSuitability === 'UNSUITABLE') negEv.push(`Portfolio conflict: ${suit.reasons?.[0] || 'Check heat/sector'}`);
      if (ap?.stage === 'EXTENDED' || ap?.stage === 'FAILED') negEv.push(`Setup stage is ${ap.stage}`);

      const q1Ans = !ea ? 'Insufficient fundamental data' : (ea.highSeverityCount === 0 && (ea.growth.revYoy >= 10 || ea.growth.epsYoy >= 12) ? `YES — ${ea.qualityStatus} (Rev ${ea.growth.revYoy ?? '—'}%, EPS ${ea.growth.epsYoy ?? '—'}%)` : `MIXED/CAUTION — ${ea.qualityStatus}`);
      const q2Ans = !st ? 'Unavailable' : (st.rs >= 80 && st.close > st.s50 ? `YES — RS ${st.rs}, > 50/200 DMA` : `NO / DEVELOPING — RS ${st.rs ?? '—'}`);
      const q3Ans = inst ? `${inst.classification} (${inst.reportingPeriod || 'Deals only'})` : 'Insufficient information';
      const q4Ans = ap ? `${ap.base?.pattern || 'Base'} · Stage: ${ap.stage} (Score ${ap.score}/100 · Risk ${tp?.distanceToStopPct ?? ap.trueRiskPct ?? '—'}%)` : 'Need full daily price bars';
      const q5Ans = tp?.ok ? `${suit?.portfolioSuitability || 'CHECK'} — Size ${tp.positionSize} sh (₹${Math.round(tp.capitalRequired).toLocaleString('en-IN')}, Risk ${tp.portfolioRiskPct}%)` : 'Verify price & capital';

      return `<section class="bc-panel" style="margin-bottom:12px;border-left:3px solid var(--bc-accent)">
        <div class="bc-panel-head">
          <div><h2>Phase 15 Decision Brief — ${BC.esc(sym)}</h2><div class="bc-sub">${BC.esc(st?.industry || st?.sector || '')} · Immediate evidence-backed answers to all 5 trading questions</div></div>
          <div style="display:flex;gap:6px">
            <button type="button" class="bc-btn sm" onclick="window.BC.openStock('${BC.esc(sym)}')">Open Chart →</button>
          </div>
        </div>
        <div class="bc-kpis" style="margin-bottom:10px">
          <div class="bc-kpi"><small>1. Financially Strong?</small><strong class="${q1Ans.startsWith('YES') ? 'bc-pos' : ''}" style="font-size:12px">${BC.esc(q1Ans)}</strong></div>
          <div class="bc-kpi"><small>2. Leadership?</small><strong class="${q2Ans.startsWith('YES') ? 'bc-pos' : ''}" style="font-size:12px">${BC.esc(q2Ans)}</strong></div>
          <div class="bc-kpi"><small>3. Accumulation?</small><strong style="font-size:12px">${BC.esc(q3Ans)}</strong></div>
          <div class="bc-kpi"><small>4. Technical Setup?</small><strong style="font-size:12px">${BC.esc(q4Ans)}</strong></div>
          <div class="bc-kpi"><small>5. Within Risk Limits?</small><strong class="${suit?.portfolioSuitability === 'UNSUITABLE' ? 'bc-neg' : 'bc-pos'}" style="font-size:12px">${BC.esc(q5Ans)}</strong></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;font-size:11.5px">
          <div class="bc-panel" style="padding:10px;margin:0">
            <div style="font-weight:700;margin-bottom:4px">Structured Snapshot</div>
            <div>Setup: <strong>${BC.esc(ap?.base?.pattern || '—')}</strong> (${BC.esc(ap?.stage || '—')}) · Contractions: ${ap?.base?.contractions?.length ? ap.base.contractions.map((c, idx) => `C${c.index ?? (idx + 1)} ${c.depthPct}%`).join(', ') : '—'}</div>
            <div>Pivot: <strong>₹${tp?.pivot ?? '—'}</strong> · Dist: ${ap?.base?.distanceToPivotPct != null ? ap.base.distanceToPivotPct + '%' : '—'} · Invalidation (${BC.esc(tp?.stopMethod || 'base_low')}): <strong>₹${tp?.invalidationLevel ?? '—'}</strong> (${tp?.distanceToStopPct ?? ap?.trueRiskPct ?? '—'}% actual risk)</div>
            <div>Event Risk: ${tp?.upcomingResults ? `<strong class="bc-neg">Upcoming results ${BC.esc(tp.upcomingResults.date)}</strong>` : 'No results in next 14D feed'} · Reg Posture: ${BC.esc(regLabel)}</div>
          </div>
          <div class="bc-panel" style="padding:10px;margin:0">
            <div style="font-weight:700;color:var(--bc-pos,var(--green,#059669));margin-bottom:4px">Positive Evidence (${posEv.length})</div>
            <ul style="margin:0 0 8px 16px">${posEv.length ? posEv.map(e => `<li>${BC.esc(e)}</li>`).join('') : '<li class="muted">No standout positive drivers fired</li>'}</ul>
            <div style="font-weight:700;color:var(--bc-neg,var(--red,#e11d48));margin-bottom:4px">Negative / Caution Evidence (${negEv.length})</div>
            <ul style="margin:0 0 0 16px">${negEv.length ? negEv.map(e => `<li>${BC.esc(e)}</li>`).join('') : '<li class="muted">No material negative risk flags active</li>'}</ul>
          </div>
        </div>
      </section>`;
    };

    lastApexCtx = null;
    const body =
      tab === 'apex' ? renderApex(events, snap, mc, host)
      : tab === 'company' ? renderStockCommandBrief() + renderDeepDive(events, snap, mc)
      : tab === 'fundscreen' ? renderFundScreener()
      : tab === 'signals' ? renderSignalsAndOwnership(mc, snap, events)
      : tab === 'timeline' ? renderTimeline(events, tags, snap, mc)
      : tab === 'concalls' ? renderConcalls(events, snap, mc)
      : renderNotes(snap, mc, events);

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Corporate Intelligence</div>
          <h1>Research &amp; Filings Hub</h1>
          <p class="bc-sub">Consolidated company fundamentals (${mcCount > 0 ? `${mcCount.toLocaleString('en-IN')} ratios` : 'loading ratios…'}), annual EPS (${annualEpsBySym.size.toLocaleString('en-IN')}), shareholding &amp; pledge, ${dealsAll.length.toLocaleString('en-IN')} bulk/block deals, ${events.length.toLocaleString('en-IN')} exchange announcements across ${companiesCount.toLocaleString('en-IN')} companies, and ${summaryCount.toLocaleString('en-IN')} published external concall summary links.</p>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Announcements &amp; Universe</small><strong>${events.length.toLocaleString('en-IN')}</strong><span>${companiesCount.toLocaleString('en-IN')} filing cos${masterCount ? ` · ${masterCount.toLocaleString('en-IN')} master` : ''}</span></div>
        <div class="bc-kpi"><small>Concalls &amp; Summaries</small><strong style="color:var(--bc-info)">${summaryCount.toLocaleString('en-IN')}</strong><span>${indexedCalls.toLocaleString('en-IN')} indexed · ${callCount.toLocaleString('en-IN')} call notices</span></div>
        <div class="bc-kpi"><small>Deals &amp; Pledge Watch</small><strong>${dealsAll.length.toLocaleString('en-IN')}</strong><span>NSE bulk/block · ${pledgeCount.toLocaleString('en-IN')} pledged cos</span></div>
        <div class="bc-kpi"><small>Catalysts &amp; Annual EPS</small><strong class="bc-pos">${orderWins.toLocaleString('en-IN')} / ${capex.toLocaleString('en-IN')}</strong><span>Orders / Capex · ${annualEpsBySym.size.toLocaleString('en-IN')} EPS pairs</span></div>
      </div>

      <div class="bc-gsearch-wrap">
        <div class="bc-gsearch-row">
          <input class="bc-input" id="bcGlobalSearch" type="search" value="${BC.esc(globalQuery)}" placeholder="Search all ${searchIndex?.total ? searchIndex.total.toLocaleString('en-IN') : ''} filings, concalls, deals &amp; companies (e.g. “capex”, “auditor”, “HDFCBANK”, “order win”)…" autocomplete="off" spellcheck="false">
          ${globalQuery ? '<button type="button" class="bc-btn sm" id="bcGlobalClear">Clear</button>' : ''}
        </div>
        ${renderGlobalSearch(events, mc)}
      </div>

      <div class="bc-tabs">
        <button class="${tab === 'company' ? 'active' : ''}" data-rtab="company">Company Deep Dive</button>
        <button class="${tab === 'apex' ? 'active' : ''}" data-rtab="apex">Apex Fundamentals</button>
        <button class="${tab === 'fundscreen' ? 'active' : ''}" data-rtab="fundscreen">Fundamental Screener (15 Presets)</button>
        <button class="${tab === 'signals' ? 'active' : ''}" data-rtab="signals">Ownership, Deals &amp; EPS</button>
        <button class="${tab === 'timeline' ? 'active' : ''}" data-rtab="timeline">Announcements Timeline</button>
        <button class="${tab === 'concalls' ? 'active' : ''}" data-rtab="concalls">Earnings &amp; Concalls</button>
        <button class="${tab === 'notes' ? 'active' : ''}" data-rtab="notes">My Notes &amp; Watchlist</button>
      </div>

      ${body}
    </div>`;

    const gs = host.querySelector('#bcGlobalSearch');
    if (gs) gs.oninput = () => { globalQuery = gs.value; clearTimeout(gs._t); gs._t = setTimeout(() => { if (window.BCHub?.current() !== 'hub') return; render(host); const n = host.querySelector('#bcGlobalSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };
    host.querySelector('#bcGlobalClear')?.addEventListener('click', () => { globalQuery = ''; render(host); });

    host.querySelectorAll('[data-rtab]').forEach(b => b.onclick = () => { tab = b.dataset.rtab; state.limit = 60; render(host); });
    host.querySelectorAll('[data-go-apex]').forEach(b => b.onclick = () => { state.company = b.dataset.goApex; syncCtxToCompany(state.company); tab = 'apex'; render(host); });
    if (tab === 'apex' && lastApexCtx && window.BCApexFundamentals?.bindInteractions) {
      window.BCApexFundamentals.bindInteractions(host, lastApexCtx, () => render(host));
    }
    host.querySelectorAll('[data-ddsub]').forEach(b => b.onclick = () => { ddSubTab = b.dataset.ddsub; render(host); });
    if (tab === 'company' && ddSubTab === 'catalysts' && window.BCCatalysts?.bindCompanyTab) {
      const activeDeepSym = (state.company || (typeof selected !== 'undefined' ? selected : '') || snap.active[0]?.symbol || '').toUpperCase();
      window.BCCatalysts.bindCompanyTab(host, activeDeepSym, () => render(host));
    }
    host.querySelectorAll('[data-sigsub]').forEach(b => b.onclick = () => { sigSubTab = b.dataset.sigsub; state.limit = 60; render(host); });
    host.querySelectorAll('[data-htag]').forEach(b => b.onclick = () => { state.tag = b.dataset.htag; state.limit = 60; render(host); });
    host.querySelectorAll('[data-dfilt]').forEach(b => b.onclick = () => { state.dealFilter = b.dataset.dfilt; state.limit = 60; render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open, { keepCtx: true, forceChart: true, targetRoute: 'scan' }));
    host.querySelectorAll('[data-comp]').forEach(b => b.onclick = () => { state.company = b.dataset.comp; syncCtxToCompany(state.company); tab = 'company'; ddSubTab = 'overview'; render(host); });
    const goC = host.querySelector('#bcCompGo'), inpC = host.querySelector('#bcCompInput');
    if (goC && inpC) {
      const load = () => { const v = BC.normalizeSearch(inpC.value).toUpperCase(); if (v) { state.company = v; syncCtxToCompany(state.company); render(host); } };
      goC.onclick = load;
      inpC.onkeydown = e => { if (e.key === 'Enter') load(); };
      inpC.onchange = () => { const v = BC.normalizeSearch(inpC.value).toUpperCase(); if (v && (snap.metricsMap?.has(v) || masterBySym.has(v) || mc?.m?.[v])) load(); };
    }
    host.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => {
      const sym = b.dataset.watch;
      const next = !snap.watchlist.has(sym);
      BC.addToWatchlist(sym, next);
      BC.toast(next ? sym + ' starred' : sym + ' unstarred');
      render(host);
    });
    const fetchSummaryText = raw => {
      if (summaryTextCache.has(raw)) return Promise.resolve(summaryTextCache.get(raw));
      if (summaryInflight.has(raw)) return summaryInflight.get(raw);
      const p = fetch(raw, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(12000) })
        .then(async res => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const text = await res.text();
          if (!text.trim() || text.length > 250000) throw new Error('Invalid summary length');
          if (summaryTextCache.size >= SUMMARY_CACHE_MAX) {
            const oldestKey = summaryTextCache.keys().next().value;
            if (oldestKey !== undefined) summaryTextCache.delete(oldestKey);
          }
          summaryTextCache.set(raw, text);
          return text;
        })
        .finally(() => { summaryInflight.delete(raw); });
      summaryInflight.set(raw, p);
      return p;
    };
    const mountSummaryReader = (td, text) => {
      const mdBox = renderMdBox(text);
      const filterBar = document.createElement('div');
      filterBar.className = 'bc-md-filter';
      const fInput = document.createElement('input');
      fInput.type = 'search';
      fInput.className = 'bc-input';
      fInput.placeholder = 'Filter summary (e.g. margin, capex, guidance)…';
      const fCount = document.createElement('span');
      fCount.className = 'bc-panel-meta';
      filterBar.append(fInput, fCount);
      fInput.addEventListener('input', () => {
        const kw = fInput.value.trim().toLowerCase();
        const blocks = mdBox.querySelectorAll('p, li');
        let hits = 0;
        blocks.forEach(el => {
          const orig = el.dataset.origText ?? (el.dataset.origText = el.textContent || '');
          if (!kw) { el.hidden = false; if (el.querySelector('mark.bc-md-hit')) el.textContent = orig; return; }
          const lower = orig.toLowerCase();
          if (!lower.includes(kw)) { el.hidden = true; return; }
          el.hidden = false;
          el.replaceChildren();
          let pos = 0, idx;
          while ((idx = lower.indexOf(kw, pos)) !== -1) {
            if (idx > pos) el.append(document.createTextNode(orig.slice(pos, idx)));
            const mk = document.createElement('mark');
            mk.className = 'bc-md-hit';
            mk.textContent = orig.slice(idx, idx + kw.length);
            el.append(mk);
            hits += 1;
            pos = idx + kw.length;
          }
          if (pos < orig.length) el.append(document.createTextNode(orig.slice(pos)));
        });
        fCount.textContent = kw ? `${hits} match${hits === 1 ? '' : 'es'}` : '';
      });
      td.replaceChildren(filterBar, mdBox);
    };
    const loadSummaryRow = async (b, manual = true) => {
      const raw = safeGithubRawSummaryUrl(b.dataset.readSummary || '');
      const row = b.closest('tr');
      if (!raw || !row) return;
      const next = row.nextElementSibling;
      if (next?.classList?.contains('bc-summary-row') && next.dataset.failed !== '1') {
        if (!manual) return;
        next.hidden = !next.hidden;
        if (next.hidden) summaryCollapsed.add(raw);
        else summaryCollapsed.delete(raw);
        b.textContent = next.hidden ? 'Read' : 'Hide';
        return;
      }
      if (next?.classList?.contains('bc-summary-row')) next.remove();
      if (manual) {
        summaryCollapsed.delete(raw);
        summaryAutoFailed.delete(raw);
      }
      const readerRow = document.createElement('tr');
      readerRow.className = 'bc-summary-row';
      const td = document.createElement('td');
      td.colSpan = Number(b.dataset.readCols) || 5;
      readerRow.append(td);
      row.after(readerRow);
      if (summaryTextCache.has(raw)) {
        mountSummaryReader(td, summaryTextCache.get(raw));
        b.textContent = 'Hide';
        return;
      }
      const box = document.createElement('div');
      box.className = 'bc-md-summary';
      box.textContent = 'Loading published summary…';
      td.append(box);
      b.disabled = true;
      b.textContent = 'Loading…';
      try {
        const text = await fetchSummaryText(raw);
        if (!b.isConnected || !readerRow.isConnected) return;
        mountSummaryReader(td, text);
        b.textContent = 'Hide';
      } catch {
        summaryAutoFailed.add(raw);
        if (!b.isConnected || !readerRow.isConnected) return;
        box.textContent = 'Could not load the published summary right now. Use Provider summary ↗ or Official filing ↗.';
        readerRow.dataset.failed = '1';
        b.textContent = 'Retry';
      } finally {
        if (b.isConnected) b.disabled = false;
      }
    };
    host.querySelectorAll('[data-read-summary]').forEach(b => {
      b.onclick = () => { loadSummaryRow(b, true); };
    });
    host.querySelectorAll('[data-read-summary][data-auto-summary="1"]').forEach(b => {
      const raw = safeGithubRawSummaryUrl(b.dataset.readSummary || '');
      if (raw && !summaryCollapsed.has(raw) && !summaryAutoFailed.has(raw)) {
        loadSummaryRow(b, false);
      }
    });
    const sr = host.querySelector('#bcHubSearch');
    if (sr) sr.oninput = () => { state.search = sr.value; state.limit = 60; clearTimeout(sr._t); sr._t = setTimeout(() => { if (window.BCHub?.current() !== 'hub') return; render(host); const n = host.querySelector('#bcHubSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const dy = host.querySelector('#bcHubDays'); if (dy) dy.onchange = () => { state.days = +dy.value; render(host); };
    const wt = host.querySelector('#bcHubWatch'); if (wt) wt.onclick = () => { state.watchOnly = !state.watchOnly; render(host); };
    const smOnly = host.querySelector('#bcHubSummaryOnly'); if (smOnly) smOnly.onclick = () => { state.summaryOnly = !state.summaryOnly; state.limit = 60; render(host); };
    const more = host.querySelector('#bcHubMore'); if (more) more.onclick = () => { state.limit += 60; render(host); };
    const mdBtn = host.querySelector('#bcNotesMd');
    if (mdBtn) mdBtn.onclick = () => {
      const store = typeof research !== 'undefined' ? research : BC.readStore('breakouts-research-v1', {});
      const lines = ['# Personal Research & Watchlist Notes', ''];
      for (const [k, v] of Object.entries(store || {})) {
        if (v && (v.star || v.notes || v.note || v.thesis || v.setup || v.rating)) {
          const extras = [v.setup ? 'Setup: ' + v.setup : '', v.rating ? 'Rating: ' + v.rating : ''].filter(Boolean).join(' · ');
          lines.push(`## ${k}${v.star ? ' ★' : ''}`, extras ? extras + '\n' + (v.notes || v.note || v.thesis || '') : (v.notes || v.note || v.thesis || 'Watchlisted'), '');
        }
      }
      BC.downloadFile('research-notes.md', lines.join('\n'), 'text/markdown');
      BC.toast('Notes exported as Markdown');
    };
  }

  function openCompany(sym, keepSubTab = true) {
    if (!sym) return;
    const wasDeep = tab === 'company';
    tab = 'company';
    const raw = String(sym).trim().toUpperCase();
    const mRow = masterBySym.get(raw);
    state.company = resolveSearchSym(raw, mRow?.isin);
    syncCtxToCompany(state.company);
    if (window.BCCatalysts?.peekPendingOpen?.(state.company)) ddSubTab = 'catalysts';
    else if (!keepSubTab || !wasDeep) ddSubTab = 'overview';
    window.BCHub?.open('hub');
  }

  function getDealsBySym() { return dealsBySym; }
  function getConcallsMap() { return concalls; }

  BC.register('hub', { render, loadEvents, openCompany, getDealsBySym, getConcallsMap, title: 'Research Hub' });
})();
