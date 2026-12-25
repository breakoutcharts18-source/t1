/* Suite 5: Public Research Hub — Announcements, Earnings/Concalls & Personal Notes */
(() => {
  'use strict';
  const BC = window.BC;
  let tab = 'timeline';
  let state = { tag: 'all', search: '', watchOnly: false, days: 0, limit: 60 };
  let concalls = null;
  let concallFetched = false;
  let cachedEvents = null;
  let cachedTags = null;
  const hasNumeric = v => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  const sortNumber = v => hasNumeric(v) ? Number(v) : -Infinity;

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
    concalls = null;
    concallFetched = false;
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current() === 'hub') render(hv);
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
      if (window.BCHub?.current() === 'hub') render(host);
    } catch { concallFetched = false; }
  }

  const labelTag = t => String(t).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const safeUrl = u => (typeof u === 'string' && /^https:\/\/(www\.)?(bseindia|nseindia|nsearchives\.nseindia)\.(com|in)\//.test(u) ? u : '');
  const safeGithubSummaryUrl = u => (typeof u === 'string' && /^https:\/\/github\.com\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');
  const safeGithubRawSummaryUrl = u => (typeof u === 'string' && /^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');

  function renderTimeline(events, tags, snap) {
    const maxDate = events[0]?.date || '';
    const cutoff = state.days > 0 && maxDate ? new Date(Date.parse(maxDate) - state.days * 86400000).toISOString().slice(0, 10) : '';
    const q = state.search.trim().toLowerCase();
    const filtered = events.filter(ev => {
      if (state.tag !== 'all' && !ev.tags.includes(state.tag)) return false;
      if (state.watchOnly && !snap.watchlist.has(ev.symbol)) return false;
      if (cutoff && ev.date < cutoff) return false;
      if (q && !(ev.symbol + ' ' + ev.summary + ' ' + ev.title).toLowerCase().includes(q)) return false;
      return true;
    });

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
        <div class="bc-controls">
          <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Search symbol, order, capex, guidance…" style="width:270px;height:32px">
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
        ${tags.slice(0, 12).map(([t, c]) => `<button class="bc-btn sm ${state.tag === t ? 'active' : ''}" data-htag="${BC.esc(t)}">${labelTag(t)} (${c})</button>`).join('')}
      </div>
      ${!filtered.length ? `<div class="bc-empty">No announcements match your filters. Try clearing Watchlist-only or changing the event tag.</div>` : `
      <div class="bc-timeline">
        ${filtered.slice(0, state.limit).map(ev => {
          const url = safeUrl(ev.url);
          return `<article class="bc-event">
            <div class="bc-event-date">${BC.esc(ev.date)}</div>
            <div>
              <div class="bc-event-tags">
                <button class="bc-link-sym" data-open="${BC.esc(ev.symbol)}">${BC.esc(ev.symbol)}</button>
                ${ev.tags.map(t => `<span class="bc-pill ${t === 'order_win' || t === 'capacity_expansion' ? 'pos' : t === 'litigation' ? 'neg' : t === 'earnings_call' ? 'info' : ''}">${labelTag(t)}</span>`).join('')}
              </div>
              <div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div>
              ${ev.title && ev.summary && ev.title !== ev.summary ? `<div class="muted" style="font-size:11.2px;margin-top:3px">${BC.esc(ev.title)}</div>` : ''}
            </div>
            <div class="bc-event-actions">
              ${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Filing ↗</a>` : ''}
              <button class="bc-btn sm" data-watch="${BC.esc(ev.symbol)}">${snap.watchlist.has(ev.symbol) ? '★' : '☆'}</button>
            </div>
          </article>`;
        }).join('')}
      </div>
      ${filtered.length > state.limit ? `<div style="text-align:center;margin-top:14px"><button class="bc-btn sm" id="bcHubMore">Load more (${(filtered.length - state.limit).toLocaleString('en-IN')} remaining)</button></div>` : ''}`}
    </section>`;
  }

  function renderConcalls(events) {
    const q = state.search.trim().toLowerCase();
    const callEvents = events.filter(e => e.tags.includes('earnings_call') || e.tags.includes('investor_presentation'));
    const liveList = [];
    if (concalls?.companies) {
      for (const [sym, items] of Object.entries(concalls.companies)) {
        for (const it of items) liveList.push({ symbol: sym, ...it });
      }
      liveList.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }
    const filteredCalls = callEvents.filter(e => !q || (e.symbol + ' ' + e.summary + ' ' + e.title).toLowerCase().includes(q));
    const filteredLive = liveList.filter(e => !q || (e.symbol + ' ' + (e.company || '') + ' ' + (e.period || '') + ' ' + (e.note || '')).toLowerCase().includes(q));
    const summaryCount = Number.isFinite(concalls?.summary_count) ? concalls.summary_count : liveList.filter(it => it.note_url || it.note).length;

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
        <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Filter company or topic…" style="width:260px;height:32px">
        <span class="bc-panel-meta">${liveList.length ? liveList.length + ' indexed transcripts (' + summaryCount + ' published AI summaries)' : 'GitHub Actions concall index optional'} · ${filteredCalls.length} archived call notices</span>
      </div>
      ${filteredLive.length ? `<div style="margin-bottom:16px">
        <h3 style="font-size:13px;margin:0 0 8px">Latest Indexed Earnings Calls (Actions feed)</h3>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th>Company</th><th>Period</th><th>Evidence</th><th class="num">Filing</th></tr></thead>
          <tbody>${filteredLive.slice(0, 40).map(it => {
            const pdf = safeUrl(it.report?.pdf || it.pdf) || safeUrl('https://www.bseindia.com/xml-data/corpfiling/Attach'+(it.bucket || 'His')+'/'+(it.file || ''));
            const summary = safeGithubSummaryUrl(it.note_url);
            const rawSummary = safeGithubRawSummaryUrl(it.note_raw_url);
            const evCount = it.report?.evidence?.length || 0;
            const gCount = it.report?.goals?.length || 0;
            const modelNote = typeof it.note_model === 'string' && it.note_model ? ' · ' + BC.esc(it.note_model) : '';
            const flagNote = Array.isArray(it.note_unverified) && it.note_unverified.length ? ' · ' + it.note_unverified.length + ' flagged' : '';
            const evidenceLabel = summary ? 'External published summary · not independently verified' + modelNote + flagNote : (evCount ? evCount + ' source excerpts' : 'Official filing indexed');
            const links = [
              rawSummary ? `<button type="button" class="bc-btn sm" data-read-summary="${BC.esc(rawSummary)}" data-read-title="${BC.esc(it.symbol + ' ' + (it.period || ''))}">Read</button>` : '',
              summary ? `<a class="bc-btn sm" href="${BC.esc(summary)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Provider summary ↗</a>` : '',
              pdf ? `<a class="bc-btn sm" href="${BC.esc(pdf)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Official filing ↗</a>` : ''
            ].filter(Boolean).join(' ');
            return `<tr><td>${BC.esc(it.date || '—')}</td><td><button class="bc-link-sym" data-open="${BC.esc(it.symbol)}">${BC.esc(it.symbol)}</button></td><td>${BC.esc(it.period || '—')}</td><td>${evidenceLabel}${gCount ? ' · '+gCount+' parsed targets' : ''}</td><td class="num" style="white-space:nowrap">${links || '—'}</td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>` : `<div class="bc-note info" style="margin-bottom:14px">Live transcript index (<code>./data/concall-index.json</code>) is generated by the GitHub Actions workflow on Pages deploy. Showing embedded earnings call &amp; presentation filings below.</div>`}
      <h3 style="font-size:13px;margin:0 0 8px">Earnings Calls &amp; Investor Presentations</h3>
      <div class="bc-timeline">
        ${filteredCalls.slice(0, state.limit).map(ev => {
          const url = safeUrl(ev.url);
          return `<article class="bc-event">
            <div class="bc-event-date">${BC.esc(ev.date)}</div>
            <div>
              <div class="bc-event-tags"><button class="bc-link-sym" data-open="${BC.esc(ev.symbol)}">${BC.esc(ev.symbol)}</button>${ev.tags.map(t => `<span class="bc-pill info">${labelTag(t)}</span>`).join('')}</div>
              <div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div>
            </div>
            <div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open ↗</a>` : ''}</div>
          </article>`;
        }).join('')}
      </div>
    </section>`;
  }

  function renderNotes(snap) {
    const store = typeof research !== 'undefined' ? research : BC.readStore('breakouts-research-v1', {});
    const entries = Object.entries(store || {}).map(([k, v]) => {
      const idx = k.indexOf(':');
      return { key: k, mode: idx > 0 ? k.slice(0, idx) : 'actual', symbol: idx > 0 ? k.slice(idx + 1) : k, ...(v || {}) };
    }).filter(x => x.star || x.notes || x.note || x.thesis || x.setup || x.rating);

    if (!entries.length) {
      return `<div class="bc-empty">No starred stocks or research notes saved yet. Star a symbol in the Screener or add notes inside any stock's Research panel to build your personal thesis index.</div>`;
    }
    return `<section class="bc-panel">
      <div class="bc-panel-head">
        <h2>Saved Watchlist &amp; Research Notes (${entries.length})</h2>
        <button class="bc-btn sm" id="bcNotesMd">Export Markdown</button>
      </div>
      <div class="bc-table-wrap"><table class="bc-table">
        <thead><tr><th>Symbol</th><th>Mode</th><th>Star</th><th>Setup / Notes</th><th class="num">Action</th></tr></thead>
        <tbody>${entries.map(x => `<tr>
          <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
          <td><span class="bc-pill">${BC.esc(x.mode)}</span></td>
          <td>${x.star ? '★' : '—'}</td>
          <td>${BC.esc(x.notes || x.note || x.thesis || x.setup || 'Watchlisted')}</td>
          <td class="num"><button class="bc-btn sm" data-open="${BC.esc(x.symbol)}">Chart</button></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </section>`;
  }

  let ddSubTab = 'overview';

  function renderDeepDive(events, snap) {
    const mc = BC.getMcSnapshot();
    const mcDt = mc.date || window.__bcMc?.date || (typeof mcDate !== 'undefined' ? mcDate : '');
    const pickSym = (state.company || (typeof selected !== 'undefined' ? selected : '') || snap.active[0]?.symbol || '').toUpperCase();
    const sym = pickSym;
    const mRow = mc?.m?.[sym] || null;
    // Macro snapshot period keys are not guaranteed to be strings (some feeds
    // emit numeric FY/quarter keys). Normalize before sorting or slicing.
    const periodText = value => String(value ?? '');
    const comparePeriod = (a, b) => periodText(a).localeCompare(periodText(b), undefined, { numeric: true });
    const qRows = (mc?.q?.[sym] || []).filter(r => Array.isArray(r) && r[0] != null && r[0] !== '').sort((a, b) => comparePeriod(a[0], b[0]));
    // Ownership feeds can contain a legacy CSV-serialized row beside the
    // normalized NSE XBRL array. Expand that row before rendering so its
    // comma-delimited payload never appears as one giant "Quarter" cell.
    const normalizeHoldingRow = raw => {
      if (!Array.isArray(raw)) return null;
      let r = raw;
      if (typeof r[0] === 'string' && r[0].includes(',')) {
        // Some imported snapshots wrap the entire CSV record in the first
        // cell and pad the remaining columns with null/empty values.
        const parts = r[0].split(',');
        r = parts.length >= 5 ? parts : [...parts, ...r.slice(1)];
      }
      if (!r.length || r[0] == null || r[0] === '') return null;
      const num = v => v == null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
      const rawPeriod = String(r[0]).replace(/^\uFEFF/, '').trim();
      // Canonicalize date keys so BOMs, whitespace, and slash-vs-dash
      // formatting cannot make one filing appear twice.
      const dateMatch = rawPeriod.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      const period = dateMatch
        ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`
        : rawPeriod.replace(/\s+/g, ' ');
      if (!period) return null;
      // Canonical NSE history: [period, promoter, FII, DII, other-public,
      // reserved, reserved, reserved, filed-date, mutual-fund, source-url].
      return [period, num(r[1]), num(r[2]), num(r[3]), num(r[4]), r[5] ?? null, r[6] ?? null, r[7] ?? null, r[8] || '', num(r[9]), r[10] || ''];
    };
    const holdingByPeriod = new Map();
    for (const raw of (mc?.h?.[sym] || [])) {
      const row = normalizeHoldingRow(raw);
      if (!row) continue;
      const key = row[0].replace(/\s+/g, '').toLowerCase();
      const prior = holdingByPeriod.get(key);
      const score = x => [x[1], x[2], x[3], x[4], x[8], x[9], x[10]].filter(v => v != null && v !== '').length;
      // Prefer the normalized, most complete row; a CSV-serialized duplicate
      // must never survive as a second visible history entry.
      if (!prior || score(row) > score(prior)) holdingByPeriod.set(key, row);
    }
    const hRows = [...holdingByPeriod.values()].sort((a, b) => comparePeriod(b[0], a[0]));
    const tech = snap.metricsMap?.get(sym) || null;
    const sm = tech && !tech.excluded && window.SmartMoney?.analyze ? (() => { const r = SmartMoney.analyze(snap.series(sym) || []); return r.error ? null : r; })() : null;
    const filings = events.filter(e => e.symbol === sym).slice(0, 12);

    // 360 ONE WAM is classified as a wealth/asset-management business.
    // Keep this verified business classification separate from the provider's
    // market-cap bucket (mRow[9]), which is not an industry field.
    const taxInfoPre = window.BCGroups?.resolveTaxonomy?.(sym, tech, mRow) || null;
    const taxInd = taxInfoPre && taxInfoPre.sector && taxInfoPre.sector !== 'Unknown sector' ? (taxInfoPre.group && taxInfoPre.group !== 'Unclassified Group' ? taxInfoPre.group : taxInfoPre.sector) : '';
    const ind = tech?.industry || (sym === '360ONE' ? 'Wealth & Asset Management' : taxInd);
    const indOf = x => x.industry || (() => { const t = window.BCGroups?.resolveTaxonomy?.(x.symbol, x, mc?.m?.[x.symbol]); return t && t.group && t.group !== 'Unclassified Group' ? t.group : ''; })();
    const peers = ind ? snap.active.filter(x => x.symbol !== sym && !x.excluded && (x.industry === ind || (taxInd && indOf(x) === taxInd))).sort((a, b) => sortNumber(b.rs) - sortNumber(a.rs)).slice(0, 10) : [];
    const classification = ind || (mRow?.[9] ? String(mRow[9]).toUpperCase() + '-CAP' : 'Industry unavailable');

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

    const pl = mc?.pledge?.[sym];
    const hNote = Array.isArray(pl) && Number.isFinite(pl[1])
      ? `<p class="bc-panel-meta" style="margin:6px 0 0">Promoter pledge (${BC.esc(pl[0])}): <strong>${BC.fmt(pl[1], 2)}%</strong> of promoter stake${Number.isFinite(pl[2]) ? ` · ${BC.fmt(pl[2], 2)}% of total` : ''}</p>`
      : '';
    const hTable = hRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Quarter</th><th class="num">Prom. %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Retail / Other %</th><th>Filing</th></tr></thead>
      <tbody>${hRows.map(r => {
        const source = safeUrl(r[10]);
        return `<tr><td>${BC.esc(r[0])}</td><td class="num">${BC.fmt(r[1], 2)}</td><td class="num">${BC.fmt(r[2], 2)}</td><td class="num">${BC.fmt(r[3], 2)}</td><td class="num">${BC.fmt(r[4], 2)}</td><td>${source ? `<a href="${BC.esc(source)}" target="_blank" rel="noopener noreferrer">NSE ↗</a>` : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table></div>${hNote}` : `<div class="bc-note">No shareholding history loaded for this symbol.</div>${hNote}`;

    const pTable = peers.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Peer</th><th class="num">RS</th><th class="num">21D %</th><th class="num">P/E</th><th class="num">ROE %</th><th class="num">ROCE %</th></tr></thead>
      <tbody>${peers.map(p => {
        const pm = mc?.m?.[p.symbol];
        return `<tr class="${p.symbol === sym ? 'is-selected' : ''}">
          <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
          <td class="num"><strong>${p.rs ?? '—'}</strong></td>
          <td class="num ${BC.clsSign(p.ret21)}">${BC.fmtSigned(p.ret21, 1, '%')}</td>
          <td class="num">${pm ? BC.fmt(pm[2], 1) + '×' : '—'}</td>
          <td class="num">${pm ? BC.fmt(pm[5], 1) : '—'}</td>
          <td class="num">${pm ? BC.fmt(pm[6], 1) : '—'}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : ind ? '<div class="bc-note">No verified same-industry peer mappings are available yet; no unrelated financial companies are substituted.</div>' : '<div class="bc-note">Industry mapping is unavailable for this symbol; peer comparison is withheld.</div>';

    const fList = filings.length ? `<div class="bc-timeline">${filings.map(ev => {
      const url = safeUrl(ev.url);
      return `<article class="bc-event"><div class="bc-event-date">${BC.esc(ev.date)}</div><div><div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div></div><div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}</div></article>`;
    }).join('')}</div>` : '<div class="bc-note">No exchange announcements matched for this symbol.</div>';

    const notePeers = peers.map(p => ({ symbol: p.symbol, pe: mc?.m?.[p.symbol]?.[2], mcapCr: mc?.m?.[p.symbol]?.[1] }));
    const taxInfo = window.BCGroups?.resolveTaxonomy?.(sym, tech, mRow) || null;
    const srvSec = window.BCGroupsServer?.sectors?.find(s => s.name === (taxInfo?.sector || ind));
    const u63 = window.BCGroupsServer?.benchByH?.['3m'];
    const srvExcess63 = srvSec && BC.finite(srvSec.r63) && BC.finite(u63) ? srvSec.r63 - u63 : undefined;
    const secRow = (ind ? snap.sectors.find(s => s.name === ind) : null) || (taxInfo?.sector ? snap.sectors.find(s => s.name === taxInfo.sector) : null);
    const plainNoteHtml = (ddSubTab === 'note' && window.BCResearchNote?.buildNote)
      ? window.BCResearchNote.renderNoteHTML(window.BCResearchNote.buildNote({
          symbol: sym,
          name: mRow?.[0] || taxInfo?.name || sym,
          sector: taxInfo?.sector || ind || '',
          industry: taxInfo?.group || ind || '',
          basicIndustry: taxInfo?.subIndustry || ind || '',
          mRow,
          qRows,
          tech,
          peers: notePeers,
          sectorRel3m: BC.finite(secRow?.excess63) ? secRow.excess63 : srvExcess63,
        }))
      : '';

    const subBody =
      ddSubTab === 'note'
        ? (plainNoteHtml || '<div class="bc-empty">Plain-language research note module unavailable.</div>')
        : ddSubTab === 'financials'
        ? `<div style="display:flex;flex-direction:column;gap:14px">${qSvg || ''}${qTable}</div>`
        : ddSubTab === 'ownership'
        ? `<div class="bc-grid-even"><div><div class="td-subhead">Shareholding History</div>${hTable}</div><div><div class="td-subhead">Industry Peers${ind ? ` · ${BC.esc(ind)}` : ''}</div>${pTable}</div></div>`
        : ddSubTab === 'filings'
        ? fList
        : `<div class="bc-grid-2">
            <div>
              <div class="td-subhead">Quarterly Revenue &amp; Profit Trend (${qRows.length} periods)</div>
              ${qSvg || '<div class="bc-empty">No quarterly financial series available.</div>'}
              ${qRows.length ? `<div style="margin-top:10px">${qTable}</div>` : ''}
            </div>
            <div style="display:flex;flex-direction:column;gap:12px">
              <div><div class="td-subhead">Shareholding Trend</div>${hTable}</div>
              <div><div class="td-subhead">Recent Exchange Filings (${filings.length})</div>${filings.slice(0, 3).length ? `<div class="bc-timeline">${filings.slice(0, 3).map(ev => {
                const url = safeUrl(ev.url);
                return `<article class="bc-event"><div class="bc-event-date">${BC.esc(ev.date)}</div><div><div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div></div><div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}</div></article>`;
              }).join('')}</div>` : '<div class="bc-note">No recent filings found.</div>'}</div>
            </div>
          </div>`;

    return `<section class="bc-panel">
      <div class="rh-header">
        <div class="rh-title">
          <h2>${BC.esc(sym)}</h2>
          ${mRow?.[0] && mRow[0] !== classification ? `<span>${BC.esc(mRow[0])}</span>` : (!ind || ind !== classification ? `<span>${BC.esc(ind || 'NSE Cash Equity')}</span>` : '')}
          <span class="bc-pill">${BC.esc(classification)}</span>
        </div>
        <div class="bc-controls">
          <input class="bc-input" id="bcCompInput" value="${BC.esc(sym)}" placeholder="NSE symbol…" style="width:150px;text-transform:uppercase">
          <button type="button" class="bc-btn sm primary" id="bcCompGo">Load</button>
          <button type="button" class="bc-btn sm" data-open="${BC.esc(sym)}">Open Chart ↗</button>
        </div>
      </div>

      <div class="bc-kpis" style="margin-bottom:14px">
        <div class="bc-kpi"><small>Market Cap</small><strong>${mRow && Number.isFinite(mRow[1]) ? '₹' + Math.round(mRow[1]).toLocaleString('en-IN') + ' cr' : '—'}</strong><span>Snapshot: ${BC.esc(mcDt || 'Unavailable')}</span></div>
        <div class="bc-kpi"><small>Valuation (P/E · P/B)</small><strong>${mRow ? `${BC.fmt(mRow[2], 1)}× / ${BC.fmt(mRow[3], 2)}×` : '—'}</strong><span>Div yield ${mRow ? BC.fmt(mRow[4], 2) + '%' : '—'}</span></div>
        <div class="bc-kpi"><small>ROE / ROCE</small><strong>${mRow ? `${BC.fmt(mRow[5], 1)}% / ${BC.fmt(mRow[6], 1)}%` : '—'}</strong><span>D/E ${mRow ? BC.fmt(mRow[7], 2) + '×' : '—'}</span></div>
        <div class="bc-kpi"><small>Latest YoY (${BC.esc(lastQ?.[0] || '—')})</small><strong class="${BC.clsSign(salesYoy)}">${BC.fmtSigned(salesYoy, 1, '%')}</strong><span>PAT ${BC.fmtSigned(patYoy, 1, '%')} · OPM Δ ${BC.fmtSigned(opmChg, 1, ' pp')}</span></div>
        <div class="bc-kpi"><small>Technical Strength</small><strong>${tech ? `RS ${tech.rs ?? '—'}` : '—'}</strong><span>${tech ? `₹${BC.fmt(tech.close, 2)} · ${BC.fmtSigned(tech.near, 1, '%')} 52W · ${BC.esc(sm?.bias || '—')}` : 'Not in loaded price tape'}</span></div>
      </div>

      <div class="bc-tabs" style="margin-bottom:14px" role="tablist">
        <button type="button" class="${ddSubTab === 'overview' ? 'active' : ''}" data-ddsub="overview">Overview</button>
        <button type="button" class="${ddSubTab === 'note' ? 'active' : ''}" data-ddsub="note">Plain-Language Note &amp; SWOT</button>
        <button type="button" class="${ddSubTab === 'financials' ? 'active' : ''}" data-ddsub="financials">Quarterly Results (${qRows.length})</button>
        <button type="button" class="${ddSubTab === 'ownership' ? 'active' : ''}" data-ddsub="ownership">Ownership &amp; Peers</button>
        <button type="button" class="${ddSubTab === 'filings' ? 'active' : ''}" data-ddsub="filings">Filings (${filings.length})</button>
      </div>

      ${subBody}
      <p class="bc-panel-meta" style="margin:12px 0 0">${(() => {
        const lm = BC.getLiveMeta?.()?.fundamentals;
        const xMeta = mc.xbrlMeta?.[sym];
        const xLink = xMeta?.url && safeUrl(xMeta.url) ? ` · <a href="${BC.esc(safeUrl(xMeta.url))}" target="_blank" rel="noopener noreferrer" style="color:var(--bc-accent)">NSE iXBRL ↗</a>` : '';
        if (xMeta) return `Quarterly &amp; shareholding: official NSE XBRL (basis: ${BC.esc(xMeta.basis)}, filed ${BC.esc(xMeta.filed)})${xLink}. Market cap, valuation and balance-sheet ratios: third-party market-metrics baseline as of ${BC.esc(mcDt || '—')}; not NSE-verified. Zero fabricated figures.`;
        if (lm) return `Live NSE XBRL feed active (${BC.esc(lm.results_qe || '—')}, updated ${BC.esc((lm.updated || '').slice(0, 10))}). Market cap, valuation and balance-sheet ratios: third-party market-metrics baseline as of ${BC.esc(mcDt || '—')}; not NSE-verified. Zero fabricated figures.`;
        return `Market metrics use the third-party baseline as of ${BC.esc(mcDt || '—')}; official exchange filings are linked separately where available. Zero estimated or fabricated financial data.`;
      })()}</p>
    </section>`;
  }

  function render(host) {
    ensureConcalls(host);
    const snap = BC.snapshot();
    const { events, tags } = loadEvents();
    const companiesCount = new Set(events.map(e => e.symbol)).size;
    const orderWins = events.filter(e => e.tags.includes('order_win')).length;
    const capex = events.filter(e => e.tags.includes('capacity_expansion')).length;
    const callCount = events.filter(e => e.tags.includes('earnings_call')).length;

    const body = tab === 'company' ? renderDeepDive(events, snap) : tab === 'timeline' ? renderTimeline(events, tags, snap) : tab === 'concalls' ? renderConcalls(events) : renderNotes(snap);

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Corporate Intelligence</div>
          <h1>Research &amp; Filings Hub</h1>
          <p class="bc-sub">Consolidated company fundamentals, quarterly trends, peer comparisons, ${events.length.toLocaleString('en-IN')} exchange announcements across ${companiesCount.toLocaleString('en-IN')} companies, concalls, and notes.</p>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Companies Covered</small><strong>${companiesCount.toLocaleString('en-IN')}</strong><span>${events.length.toLocaleString('en-IN')} total events</span></div>
        <div class="bc-kpi"><small>Order Wins</small><strong class="bc-pos">${orderWins.toLocaleString('en-IN')}</strong><span>New contracts &amp; LOAs</span></div>
        <div class="bc-kpi"><small>Capacity Expansions</small><strong class="bc-pos">${capex.toLocaleString('en-IN')}</strong><span>Greenfield &amp; capex updates</span></div>
        <div class="bc-kpi"><small>Earnings Calls</small><strong style="color:var(--bc-info)">${callCount.toLocaleString('en-IN')}</strong><span>Transcripts &amp; updates</span></div>
      </div>

      <div class="bc-tabs">
        <button class="${tab === 'company' ? 'active' : ''}" data-rtab="company">Company Deep Dive</button>
        <button class="${tab === 'timeline' ? 'active' : ''}" data-rtab="timeline">Announcements Timeline</button>
        <button class="${tab === 'concalls' ? 'active' : ''}" data-rtab="concalls">Earnings &amp; Concalls</button>
        <button class="${tab === 'notes' ? 'active' : ''}" data-rtab="notes">My Notes &amp; Watchlist</button>
      </div>

      ${body}
    </div>`;

    host.querySelectorAll('[data-rtab]').forEach(b => b.onclick = () => { tab = b.dataset.rtab; render(host); });
    host.querySelectorAll('[data-ddsub]').forEach(b => b.onclick = () => { ddSubTab = b.dataset.ddsub; render(host); });
    host.querySelectorAll('[data-htag]').forEach(b => b.onclick = () => { state.tag = b.dataset.htag; state.limit = 60; render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open, { keepCtx: true, forceChart: true, targetRoute: 'scan' }));
    host.querySelectorAll('[data-comp]').forEach(b => b.onclick = () => { state.company = b.dataset.comp; render(host); });
    const goC = host.querySelector('#bcCompGo'), inpC = host.querySelector('#bcCompInput');
    if (goC && inpC) {
      const load = () => { const v = inpC.value.trim().toUpperCase(); if (v) { state.company = v; render(host); } };
      goC.onclick = load;
      inpC.onkeydown = e => { if (e.key === 'Enter') load(); };
    }
    host.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => {
      const sym = b.dataset.watch;
      const next = !snap.watchlist.has(sym);
      BC.addToWatchlist(sym, next);
      BC.toast(next ? sym + ' starred' : sym + ' unstarred');
      render(host);
    });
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
    host.querySelectorAll('[data-read-summary]').forEach(b => b.onclick = async () => {
      const raw = safeGithubRawSummaryUrl(b.dataset.readSummary || '');
      const row = b.closest('tr');
      if (!raw || !row) return;
      const next = row.nextElementSibling;
      if (next?.classList?.contains('bc-summary-row') && next.dataset.failed !== '1') {
        next.hidden = !next.hidden;
        b.textContent = next.hidden ? 'Read' : 'Hide';
        return;
      }
      if (next?.classList?.contains('bc-summary-row')) next.remove();
      const readerRow = document.createElement('tr');
      readerRow.className = 'bc-summary-row';
      const td = document.createElement('td');
      td.colSpan = 5;
      const box = document.createElement('div');
      box.className = 'bc-md-summary';
      box.textContent = 'Loading published summary…';
      td.append(box);
      readerRow.append(td);
      row.after(readerRow);
      b.disabled = true;
      b.textContent = 'Loading…';
      try {
        const res = await fetch(raw, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        if (!text.trim() || text.length > 250000) throw new Error('Invalid summary length');
        td.replaceChildren(renderMdBox(text));
        b.textContent = 'Hide';
      } catch {
        box.textContent = 'Could not load the published summary right now. Use Provider summary ↗ or Official filing ↗.';
        readerRow.dataset.failed = '1';
        b.textContent = 'Retry';
      } finally {
        b.disabled = false;
      }
    });
    const sr = host.querySelector('#bcHubSearch');
    if (sr) sr.oninput = () => { state.search = sr.value; state.limit = 60; clearTimeout(sr._t); sr._t = setTimeout(() => { render(host); const n = host.querySelector('#bcHubSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const dy = host.querySelector('#bcHubDays'); if (dy) dy.onchange = () => { state.days = +dy.value; render(host); };
    const wt = host.querySelector('#bcHubWatch'); if (wt) wt.onclick = () => { state.watchOnly = !state.watchOnly; render(host); };
    const more = host.querySelector('#bcHubMore'); if (more) more.onclick = () => { state.limit += 60; render(host); };
    const mdBtn = host.querySelector('#bcNotesMd');
    if (mdBtn) mdBtn.onclick = () => {
      const store = typeof research !== 'undefined' ? research : BC.readStore('breakouts-research-v1', {});
      const lines = ['# Personal Research & Watchlist Notes', ''];
      for (const [k, v] of Object.entries(store || {})) {
        if (v && (v.star || v.notes || v.note || v.thesis)) {
          lines.push(`## ${k}${v.star ? ' ★' : ''}`, v.notes || v.note || v.thesis || 'Watchlisted', '');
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
    state.company = String(sym).toUpperCase();
    if (!keepSubTab || !wasDeep) ddSubTab = 'overview';
    window.BCHub?.open('hub');
  }

  BC.register('hub', { render, loadEvents, openCompany, title: 'Research Hub' });
})();
