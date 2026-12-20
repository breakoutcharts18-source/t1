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

  function loadEvents() {
    if (cachedEvents) return { events: cachedEvents, tags: cachedTags };
    const raw = BC.getMcapitalData();
    const events = [];
    const tagCounts = new Map();
    for (const [symbol, rows] of Object.entries(raw || {})) {
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if (!Array.isArray(r) || !r[0]) continue;
        const tags = Array.isArray(r[1]) ? r[1] : [];
        for (const t of tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
        events.push({ symbol, date: r[0], tags, summary: String(r[2] || ''), url: String(r[3] || ''), title: String(r[4] || '') });
      }
    }
    events.sort((a, b) => b.date.localeCompare(a.date));
    cachedEvents = events;
    cachedTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
    return { events, tags: cachedTags };
  }

  async function ensureConcalls(host) {
    if (concallFetched) return;
    concallFetched = true;
    try {
      const r = await fetch('./data/concall-index.json', { cache: 'no-store' });
      if (r.ok) {
        concalls = await r.json();
        if (window.BCHub?.current() === 'hub') render(host);
      }
    } catch {}
  }

  const labelTag = t => String(t).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const safeUrl = u => (typeof u === 'string' && /^https:\/\/(www\.)?(bseindia|nseindia|nsearchives\.nseindia)\.(com|in)\//.test(u) ? u : '');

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
    const filteredLive = liveList.filter(e => !q || (e.symbol + ' ' + (e.period || '') + ' ' + (e.note || '')).toLowerCase().includes(q));

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
        <input class="bc-input" id="bcHubSearch" value="${BC.esc(state.search)}" placeholder="Filter company or topic…" style="width:260px;height:32px">
        <span class="bc-panel-meta">${liveList.length ? liveList.length + ' indexed transcripts' : 'GitHub Actions concall index optional'} · ${filteredCalls.length} archived call notices</span>
      </div>
      ${filteredLive.length ? `<div style="margin-bottom:16px">
        <h3 style="font-size:13px;margin:0 0 8px">Latest Indexed Earnings Calls (Actions feed)</h3>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th>Company</th><th>Period</th><th>Evidence</th><th class="num">Filing</th></tr></thead>
          <tbody>${filteredLive.slice(0, 40).map(it => {
            const pdf = safeUrl(it.report?.pdf);
            const evCount = it.report?.evidence?.length || 0;
            const gCount = it.report?.goals?.length || 0;
            return `<tr><td>${BC.esc(it.date || '—')}</td><td><button class="bc-link-sym" data-open="${BC.esc(it.symbol)}">${BC.esc(it.symbol)}</button></td><td>${BC.esc(it.period || '—')}</td><td>${evCount ? evCount + ' snippets' : ''}${gCount ? ' · ' + gCount + ' targets' : ''}${!evCount && !gCount ? (it.note ? 'Summary note' : 'PDF indexed') : ''}</td><td class="num">${pdf ? `<a class="bc-btn sm" href="${BC.esc(pdf)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : '—'}</td></tr>`;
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

  function renderDeepDive(events, snap) {
    const mc = window.__bcMc?.mc || (typeof mcFull !== 'undefined' && mcFull ? mcFull : null);
    const mcDt = window.__bcMc?.date || (typeof mcDate !== 'undefined' ? mcDate : '');
    const pickSym = (state.company || (typeof selected !== 'undefined' ? selected : '') || snap.active[0]?.symbol || '').toUpperCase();
    const sym = pickSym;
    const mRow = mc?.m?.[sym] || null;
    const qRows = (mc?.q?.[sym] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => a[0].localeCompare(b[0]));
    const hRows = (mc?.h?.[sym] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => b[0].localeCompare(a[0]));
    const tech = snap.metricsMap?.get(sym) || null;
    const sm = tech && window.SmartMoney?.analyze ? (() => { const r = SmartMoney.analyze(snap.series(sym) || []); return r.error ? null : r; })() : null;
    const filings = events.filter(e => e.symbol === sym).slice(0, 6);

    const ind = tech?.industry || '';
    const peers = ind ? snap.active.filter(x => x.industry === ind && !x.excluded).sort((a, b) => (b.rs || 0) - (a.rs || 0)).slice(0, 8) : [];

    let qSvg = '';
    if (qRows.length >= 2) {
      const W = 680, H = 190, pl = 48, pr = 16, pt = 18, pb = 28, iw = W - pl - pr, ih = H - pt - pb;
      const maxVal = Math.max(1, ...qRows.map(r => Math.max(r[1] || 0, r[2] || 0)));
      const minVal = Math.min(0, ...qRows.map(r => Math.min(r[1] || 0, r[2] || 0)));
      const span = maxVal - minVal || 1;
      const y = v => pt + ih - ((v - minVal) / span) * ih;
      const y0 = y(0);
      const step = iw / qRows.length, bw = Math.max(6, Math.min(24, step * 0.34));
      const barsSvg = qRows.map((r, i) => {
        const cx = pl + (i + 0.5) * step;
        const rev = Number.isFinite(r[1]) ? r[1] : 0;
        const pat = Number.isFinite(r[2]) ? r[2] : 0;
        const rTop = Math.min(y(rev), y0), rH = Math.max(1, Math.abs(y(rev) - y0));
        const pTop = Math.min(y(pat), y0), pH = Math.max(1, Math.abs(y(pat) - y0));
        return `<rect x="${(cx - bw - 1).toFixed(1)}" y="${rTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${rH.toFixed(1)}" fill="#38bdf8" opacity="0.82"><title>${BC.esc(r[0])} Sales: ${rev} cr</title></rect>
          <rect x="${(cx + 1).toFixed(1)}" y="${pTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${pH.toFixed(1)}" fill="${pat >= 0 ? '#4fd1ae' : '#f3828c'}" opacity="0.9"><title>${BC.esc(r[0])} PAT: ${pat} cr</title></rect>
          <text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--bc-muted)">${BC.esc(String(r[0]).slice(2, 7))}</text>`;
      }).join('');
      qSvg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Quarterly revenue and profit trend">
        <line x1="${pl}" y1="${y0.toFixed(1)}" x2="${W - pr}" y2="${y0.toFixed(1)}" stroke="var(--bc-line)"/>
        <text x="${pl - 6}" y="${pt + 5}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${Math.round(maxVal)}</text>
        <text x="${pl - 6}" y="${y0.toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">0</text>
        ${barsSvg}
        <text x="${W - pr}" y="12" text-anchor="end" font-size="10" fill="#38bdf8">■ Sales (cr)  <tspan fill="#4fd1ae">■ PAT (cr)</tspan></text>
      </svg>`;
    }

    const lastQ = qRows.at(-1);
    const yoyQ = lastQ ? qRows.find(r => r[0].slice(0, 7) === `${Number(lastQ[0].slice(0, 4)) - 1}${lastQ[0].slice(4, 7)}`) : null;
    const yoy = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b > 0) ? ((a / b - 1) * 100) : NaN;
    const salesYoy = yoy(lastQ?.[1], yoyQ?.[1]);
    const patYoy = yoy(lastQ?.[2], yoyQ?.[2]);
    const opmChg = (Number.isFinite(lastQ?.[5]) && Number.isFinite(yoyQ?.[5])) ? lastQ[5] - yoyQ[5] : NaN;

    return `<section class="bc-panel">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
        <div class="bc-controls">
          <input class="bc-input" id="bcCompInput" value="${BC.esc(sym)}" placeholder="Enter NSE symbol (e.g. DIVISLAB)" style="width:200px;height:32px;text-transform:uppercase">
          <button type="button" class="bc-btn sm primary" id="bcCompGo">Load Company</button>
          <button type="button" class="bc-btn sm" data-open="${BC.esc(sym)}">Open Chart ↗</button>
        </div>
        <span class="bc-panel-meta">Snapshot: ${BC.esc(mcDt || 'Unavailable')} · Strictly reported data (no estimates)</span>
      </div>

      <div class="bc-kpis" style="margin-bottom:14px">
        <div class="bc-kpi"><small>${BC.esc(mRow?.[0] || sym)}</small><strong>${mRow && Number.isFinite(mRow[1]) ? '₹' + Math.round(mRow[1]).toLocaleString('en-IN') + ' cr' : '—'}</strong><span>Market cap · ${BC.esc(mRow?.[9] || '')}</span></div>
        <div class="bc-kpi"><small>Valuation (P/E · P/B)</small><strong>${mRow ? `${BC.fmt(mRow[2], 1)}× / ${BC.fmt(mRow[3], 2)}×` : '—'}</strong><span>Div yield ${mRow ? BC.fmt(mRow[4], 2) + '%' : '—'}</span></div>
        <div class="bc-kpi"><small>Profitability (ROE · ROCE)</small><strong>${mRow ? `${BC.fmt(mRow[5], 1)}% / ${BC.fmt(mRow[6], 1)}%` : '—'}</strong><span>D/E ${mRow ? BC.fmt(mRow[7], 2) + '×' : '—'}</span></div>
        <div class="bc-kpi"><small>Latest YoY (${BC.esc(lastQ?.[0] || '—')})</small><strong class="${BC.clsSign(salesYoy)}">${BC.fmtSigned(salesYoy, 1, '%')}</strong><span>PAT ${BC.fmtSigned(patYoy, 1, '%')} · OPM Δ ${BC.fmtSigned(opmChg, 1, ' pp')}</span></div>
        <div class="bc-kpi"><small>Technical Strength</small><strong>${tech ? `RS ${tech.rs ?? '—'}` : '—'}</strong><span>${tech ? `₹${BC.fmt(tech.close, 2)} · ${BC.fmtSigned(tech.near, 1, '%')} 52W · ${BC.esc(sm?.bias || '—')}` : 'Not in loaded price tape'}</span></div>
      </div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Quarterly Revenue &amp; Profit Trend</h2><span class="bc-panel-meta">${qRows.length} reported period(s)</span></div>
          ${qSvg || '<div class="bc-empty">No quarterly financial series available for this symbol.</div>'}
          ${qRows.length ? `<div class="bc-table-wrap" style="margin-top:10px"><table class="bc-table">
            <thead><tr><th>Quarter</th><th class="num">Sales (cr)</th><th class="num">PAT (cr)</th><th class="num">EPS</th><th class="num">OPM %</th></tr></thead>
            <tbody>${[...qRows].reverse().map(r => `<tr><td>${BC.esc(r[0])}</td><td class="num">${BC.fmt(r[1], 1)}</td><td class="num ${BC.clsSign(r[2])}">${BC.fmt(r[2], 1)}</td><td class="num">${BC.fmt(r[3], 2)}</td><td class="num">${BC.fmt(r[5], 1)}%</td></tr>`).join('')}</tbody>
          </table></div>` : ''}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Shareholding &amp; Industry Peers</h2><span class="bc-panel-meta">${BC.esc(ind || 'No peer group')}</span></div>
          ${hRows.length ? `<div class="bc-table-wrap" style="margin-bottom:12px"><table class="bc-table">
            <thead><tr><th>Quarter</th><th class="num">Prom. %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Public %</th></tr></thead>
            <tbody>${hRows.slice(0, 5).map(r => `<tr><td>${BC.esc(r[0])}</td><td class="num">${BC.fmt(r[1], 2)}</td><td class="num">${BC.fmt(r[2], 2)}</td><td class="num">${BC.fmt(r[3], 2)}</td><td class="num">${BC.fmt(r[4], 2)}</td></tr>`).join('')}</tbody>
          </table></div>` : '<p class="muted" style="font-size:12px">No shareholding history loaded.</p>'}
          ${peers.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Peer</th><th class="num">RS</th><th class="num">21D %</th><th class="num">P/E</th><th class="num">ROE %</th><th class="num">ROCE %</th></tr></thead>
            <tbody>${peers.map(p => {
              const pm = mc?.m?.[p.symbol];
              return `<tr ${p.symbol === sym ? 'style="background:var(--bc-accent-soft)"' : ''}>
                <td><button type="button" class="bc-link-sym" data-comp="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
                <td class="num"><strong>${p.rs ?? '—'}</strong></td>
                <td class="num ${BC.clsSign(p.ret21)}">${BC.fmtSigned(p.ret21, 1, '%')}</td>
                <td class="num">${pm ? BC.fmt(pm[2], 1) + '×' : '—'}</td>
                <td class="num">${pm ? BC.fmt(pm[5], 1) : '—'}</td>
                <td class="num">${pm ? BC.fmt(pm[6], 1) : '—'}</td>
              </tr>`;
            }).join('')}</tbody>
          </table></div>` : '<p class="muted" style="font-size:12px">Sync prices with industry mapping for peer comparison.</p>'}
        </section>
      </div>

      ${filings.length ? `<div style="margin-top:14px">
        <h3 style="font-size:13px;margin:0 0 8px">Recent Filings for ${BC.esc(sym)}</h3>
        <div class="bc-timeline">${filings.map(ev => {
          const url = safeUrl(ev.url);
          return `<article class="bc-event"><div class="bc-event-date">${BC.esc(ev.date)}</div><div><div class="bc-event-title">${BC.esc(ev.summary || ev.title)}</div></div><div class="bc-event-actions">${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}</div></article>`;
        }).join('')}</div>
      </div>` : ''}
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
    host.querySelectorAll('[data-htag]').forEach(b => b.onclick = () => { state.tag = b.dataset.htag; state.limit = 60; render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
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

  BC.register('hub', { render, loadEvents, title: 'Research Hub' });
})();
