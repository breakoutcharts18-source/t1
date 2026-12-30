/* Breakout Charts T1 — Dedicated Watchlist Workspace (#watchlist)
 * Synced directly with localStorage (breakouts-research-v1 under active mode: actual/demo).
 * Provides search, filter, sort, inline research notes, mini SVG chart, red-flag/event context,
 * and full in-tab + cross-workspace Prev/Next navigation (buttons + keyboard).
 */
(() => {
  'use strict';

  const BC = globalThis.BC;
  const state = {
    search: '',
    filter: 'all', // all | abv50 | near52w | flagged | noted
    sortKey: 'rs',
    sortDir: -1,
    selectedSym: '',
    showImport: false,
    importText: '',
  };
  let activeHost = null;
  let listenerBound = false;
  let isRendering = false;

  const finite = v => v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v));

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function normalizeTicker(raw) {
    const clean = String(raw || '').trim().toUpperCase().replace(/\.(NS|BO)$/i, '').replace(/[^A-Z0-9&-]/g, '');
    return clean.length >= 1 && clean.length <= 20 ? clean : '';
  }

  function parseTickerList(text, limit = 200) {
    if (typeof window !== 'undefined' && window.__t1TodayTools?.parseWatchlistInput) {
      return window.__t1TodayTools.parseWatchlistInput(text, limit);
    }
    const out = [];
    const seen = new Set();
    for (const tok of String(text || '').split(/[\s,;|]+/)) {
      const s = normalizeTicker(tok);
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function readResearchStore() {
    try {
      if (typeof research !== 'undefined' && research && typeof research === 'object') return research;
      return BC?.readStore?.('breakouts-research-v1', {}) || JSON.parse(localStorage.getItem('breakouts-research-v1') || '{}');
    } catch {
      return {};
    }
  }

  function getActiveMode(snap) {
    if (snap?.mode) return snap.mode;
    return typeof mode !== 'undefined' ? mode : 'demo';
  }

  function getNoteFor(sym, snap) {
    const store = readResearchStore();
    const rec = store?.[getActiveMode(snap) + ':' + sym];
    return String(rec?.notes || rec?.note || rec?.thesis || '').trim();
  }

  function saveNoteFor(sym, text, snap) {
    const curMode = getActiveMode(snap);
    const key = curMode + ':' + sym;
    const clean = String(text || '').trim();
    try {
      if (typeof research !== 'undefined' && research && typeof research === 'object') {
        research[key] = { ...(research[key] || {}), notes: clean, note: clean, star: research[key]?.star ?? true };
        if (typeof persist === 'function') persist();
        else localStorage.setItem('breakouts-research-v1', JSON.stringify(research));
      } else {
        const store = readResearchStore();
        store[key] = { ...(store[key] || {}), notes: clean, note: clean, star: store[key]?.star ?? true };
        localStorage.setItem('breakouts-research-v1', JSON.stringify(store));
      }
      return true;
    } catch {
      return false;
    }
  }

  function resolveSector(sym, mRow, mcRow) {
    const tax = globalThis.BCGroups?.resolveTaxonomy?.(sym, mRow, mcRow);
    return tax?.sector || mRow?.sector || mRow?.industry || '';
  }

  function getLiveQuote(sym) {
    try {
      if (globalThis.BCLive?.getConfig?.()?.enabled === false) return null;
      return globalThis.BCLive?.getQuote?.(sym) || null;
    } catch {
      return null;
    }
  }

  function buildRows(snap, mc, evAll, dealsBySym) {
    const wl = snap?.watchlist instanceof Set ? [...snap.watchlist] : [];
    const evBySym = new Map();
    for (const ev of (Array.isArray(evAll) ? evAll : [])) {
      const s = String(ev?.symbol || '').toUpperCase();
      if (!s) continue;
      if (!evBySym.has(s)) evBySym.set(s, []);
      evBySym.get(s).push(ev);
    }
    const rows = wl.map(sym => {
      const t = snap.metricsMap?.get?.(sym) || null;
      const m = mc?.m?.[sym] || null;
      const liveQ = getLiveQuote(sym);
      const close = liveQ && finite(liveQ.price) && liveQ.price > 0 ? Number(liveQ.price) : (finite(t?.close) ? Number(t.close) : null);
      const change = liveQ && finite(liveQ.changePct) ? Number(liveQ.changePct) : (finite(t?.change) ? Number(t.change) : null);
      const s50 = finite(t?.s50) && t.s50 > 0 ? Number(t.s50) : null;
      const s200 = finite(t?.s200) && t.s200 > 0 ? Number(t.s200) : null;
      const vs50Pct = close !== null && s50 !== null ? ((close / s50) - 1) * 100 : null;
      const near52w = finite(t?.near) ? Number(t.near) : null;
      const rs = finite(t?.rs) ? Number(t.rs) : null;
      const pe = m && finite(m[2]) && m[2] > 0 ? Number(m[2]) : null;
      const mcapCr = m && finite(m[1]) && m[1] > 0 ? Number(m[1]) : null;
      const name = String(m?.[0] || t?.name || '');
      const sector = resolveSector(sym, t, m);
      const note = getNoteFor(sym, snap);
      const evs = evBySym.get(sym) || [];
      let rf = null;
      if (globalThis.BCRedFlags?.analyze && (mc || t || evs.length)) {
        try {
          rf = globalThis.BCRedFlags.analyze(sym, { mc, tech: t, events: evs, deals: dealsBySym?.get?.(sym) || [] });
        } catch {}
      }
      const rfScore = finite(rf?.score) ? Number(rf.score) : 0;
      const rfLevel = rf?.level || 'NONE';
      const hasData = !!(t || m || liveQ);
      return {
        symbol: sym,
        name,
        sector,
        close,
        isLive: !!(liveQ && finite(liveQ.price) && liveQ.price > 0),
        change,
        rs,
        s50,
        s200,
        vs50Pct,
        near52w,
        adr: finite(t?.adr) ? Number(t.adr) : null,
        pe,
        mcapCr,
        note,
        events: evs,
        evCount: evs.length,
        rfScore,
        rfLevel,
        rfFlags: Array.isArray(rf?.flags) ? rf.flags : [],
        hasData,
        inTape: !!t,
      };
    });
    return rows;
  }

  function filterAndSortRows(rows, st = state) {
    const q = String(st.search || '').trim().toLowerCase();
    const filtered = rows.filter(r => {
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector + ' ' + r.note).toLowerCase().includes(q)) return false;
      if (st.filter === 'abv50' && !(r.vs50Pct !== null && r.vs50Pct >= 0)) return false;
      if (st.filter === 'near52w' && !(r.near52w !== null && r.near52w >= -10)) return false;
      if (st.filter === 'flagged' && !(r.rfScore > 0 || r.evCount > 0)) return false;
      if (st.filter === 'noted' && !r.note) return false;
      return true;
    });
    const k = st.sortKey || 'rs';
    const dir = st.sortDir === 1 ? 1 : -1;
    return filtered.sort((a, b) => {
      if (k === 'symbol' || k === 'sector') {
        return dir * String(a[k] || '').localeCompare(String(b[k] || ''));
      }
      const av = finite(a[k]) ? Number(a[k]) : (dir > 0 ? Infinity : -Infinity);
      const bv = finite(b[k]) ? Number(b[k]) : (dir > 0 ? Infinity : -Infinity);
      if (av !== bv) return dir * (av - bv);
      return a.symbol.localeCompare(b.symbol);
    });
  }

  function stepSymbol(list, curSym, delta) {
    if (!Array.isArray(list) || !list.length) return '';
    const idx = list.indexOf(curSym);
    const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
    return list[nextIdx];
  }

  function miniChartSVG(bars) {
    const slice = Array.isArray(bars) ? bars.slice(-120).filter(b => b && finite(b[4]) && b[4] > 0) : [];
    if (slice.length < 5) {
      return '<div class="wl-chart-empty">No EOD price history loaded for this ticker yet. Click <strong>Chart ↗</strong> or sync EOD data.</div>';
    }
    const closes = slice.map(b => Number(b[4]));
    const sma = (period) => closes.map((_, i) => {
      if (i + 1 < period) return null;
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += closes[j];
      return sum / period;
    });
    const s20 = sma(20);
    const s50 = sma(50);
    const allVals = [...closes, ...s20.filter(finite), ...s50.filter(finite)];
    const lo = Math.min(...allVals) * 0.985;
    const hi = Math.max(...allVals) * 1.015;
    const span = hi - lo || 1;
    const W = 420, H = 136, pl = 6, pr = 52, pt = 10, pb = 18;
    const iw = W - pl - pr, ih = H - pt - pb;
    const xOf = i => pl + (i / Math.max(1, slice.length - 1)) * iw;
    const yOf = v => pt + ih - ((v - lo) / span) * ih;
    const linePts = arr => arr.map((v, i) => (finite(v) ? `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}` : null)).filter(Boolean).join(' ');
    const up = closes[closes.length - 1] >= closes[0];
    const strokeCol = up ? 'var(--bc-pos)' : 'var(--bc-neg)';
    const areaPts = `${xOf(0).toFixed(1)},${(pt + ih).toFixed(1)} ${linePts(closes)} ${xOf(closes.length - 1).toFixed(1)},${(pt + ih).toFixed(1)}`;
    const fmt = v => (BC?.fmt ? BC.fmt(v, v >= 100 ? 0 : 2) : v.toFixed(1));
    return `<svg viewBox="0 0 ${W} ${H}" class="wl-mini-svg" role="img" aria-label="120-session price trend">
      <line x1="${pl}" y1="${yOf(hi).toFixed(1)}" x2="${pl + iw}" y2="${yOf(hi).toFixed(1)}" stroke="var(--bc-line)" stroke-dasharray="2,3"/>
      <line x1="${pl}" y1="${yOf(lo).toFixed(1)}" x2="${pl + iw}" y2="${yOf(lo).toFixed(1)}" stroke="var(--bc-line)" stroke-dasharray="2,3"/>
      <polygon points="${areaPts}" fill="${strokeCol}" fill-opacity="0.09"/>
      ${s50.some(finite) ? `<polyline points="${linePts(s50)}" fill="none" stroke="var(--bc-warn)" stroke-width="1.2" opacity="0.85"/>` : ''}
      ${s20.some(finite) ? `<polyline points="${linePts(s20)}" fill="none" stroke="var(--bc-accent)" stroke-width="1.2" opacity="0.85"/>` : ''}
      <polyline points="${linePts(closes)}" fill="none" stroke="${strokeCol}" stroke-width="1.9"/>
      <text x="${pl + iw + 5}" y="${(yOf(hi) + 3).toFixed(1)}" font-size="9.5" fill="var(--bc-muted)">₹${fmt(hi)}</text>
      <text x="${pl + iw + 5}" y="${(yOf(closes[closes.length - 1]) + 3).toFixed(1)}" font-size="9.5" font-weight="700" fill="${strokeCol}">₹${fmt(closes[closes.length - 1])}</text>
      <text x="${pl + iw + 5}" y="${(yOf(lo) + 3).toFixed(1)}" font-size="9.5" fill="var(--bc-muted)">₹${fmt(lo)}</text>
      <text x="${pl}" y="${H - 4}" font-size="9" fill="var(--bc-muted)">${esc(slice[0][0])}</text>
      <text x="${pl + iw}" y="${H - 4}" text-anchor="end" font-size="9" fill="var(--bc-muted)">${esc(slice[slice.length - 1][0])} · <tspan fill="var(--bc-accent)">20D</tspan> <tspan fill="var(--bc-warn)">50D</tspan></text>
    </svg>`;
  }

  function isEditable(el) {
    const tag = String(el?.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el?.isContentEditable;
  }

  function getVisibleOrderedSyms() {
    const snap = BC.snapshot();
    const mc = BC.getMcSnapshot?.() || {};
    const evAll = (BC.getModule?.('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const dealsBySym = BC.getModule?.('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
    return filterAndSortRows(buildRows(snap, mc, evAll, dealsBySym), state).map(r => r.symbol);
  }

  function ensureListeners() {
    if (listenerBound || typeof window === 'undefined') return;
    listenerBound = true;
    window.addEventListener('keydown', e => {
      if (window.BCHub?.current?.() !== 'watchlist' || !activeHost) return;
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
      const list = getVisibleOrderedSyms();
      if (!list.length) return;
      const k = e.key;
      if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'j' || k === ']') {
        e.preventDefault();
        state.selectedSym = stepSymbol(list, state.selectedSym, 1);
        render(activeHost, { scrollSelected: true });
      } else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'k' || k === '[') {
        e.preventDefault();
        state.selectedSym = stepSymbol(list, state.selectedSym, -1);
        render(activeHost, { scrollSelected: true });
      } else if ((k === 'Enter' || k === 'c') && state.selectedSym) {
        e.preventDefault();
        BC.openStock(state.selectedSym, { list, label: 'Watchlist', originRoute: 'watchlist', originTitle: 'Watchlist', targetRoute: 'scan', forceChart: true });
      } else if (k === 'r' && state.selectedSym) {
        e.preventDefault();
        BC.openStock(state.selectedSym, { list, label: 'Watchlist', originRoute: 'watchlist', originTitle: 'Watchlist', targetRoute: 'hub' });
      }
    });
    window.addEventListener('bc-live-quotes', () => {
      if (isRendering || !activeHost || window.BCHub?.current?.() !== 'watchlist') return;
      if (isEditable(document.activeElement) && activeHost.contains(document.activeElement)) return;
      render(activeHost);
    });
  }

  function render(host, opts = {}) {
    if (!host || isRendering) return;
    isRendering = true;
    activeHost = host;
    ensureListeners();
    try {
      const snap = BC.snapshot();
      const mc = BC.getMcSnapshot?.() || {};
      const evAll = (BC.getModule?.('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
      const dealsBySym = BC.getModule?.('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
      const allRows = buildRows(snap, mc, evAll, dealsBySym);
      const rows = filterAndSortRows(allRows, state);
      const orderedSyms = rows.map(r => r.symbol);

      if (orderedSyms.length) {
        if (!state.selectedSym || !orderedSyms.includes(state.selectedSym)) state.selectedSym = orderedSyms[0];
      } else {
        state.selectedSym = '';
      }
      const selIdx = orderedSyms.indexOf(state.selectedSym);
      const selRow = selIdx >= 0 ? rows[selIdx] : null;
      const modeLabel = snap.isDemo ? 'Sample / Demo' : `EOD ${snap.latest || 'Actual'}`;
      const abv50Count = allRows.filter(r => r.vs50Pct !== null && r.vs50Pct >= 0).length;
      const nearCount = allRows.filter(r => r.near52w !== null && r.near52w >= -10).length;
      const flagCount = allRows.filter(r => r.rfScore > 0 || r.evCount > 0).length;
      const notedCount = allRows.filter(r => !!r.note).length;
      const arrow = k => (state.sortKey === k ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '');
      const fmtPx = v => (finite(v) ? '₹' + BC.fmt(v, 2) : '—');

      const navBar = orderedSyms.length > 0 ? `<div class="wl-nav-group">
        <button type="button" class="bc-btn sm" id="wlPrev" ${orderedSyms.length > 1 ? '' : 'disabled'} title="Previous stock (← / ↑ / [)">‹ Prev</button>
        <span class="wl-nav-pos" aria-live="polite">${selIdx + 1} / ${orderedSyms.length}</span>
        <button type="button" class="bc-btn sm" id="wlNext" ${orderedSyms.length > 1 ? '' : 'disabled'} title="Next stock (→ / ↓ / ])">Next ›</button>
      </div>` : '';

      const inspectorHTML = selRow ? `<aside class="bc-panel wl-inspector" aria-label="${esc(selRow.symbol)} details">
        <div class="wl-ins-head">
          <div>
            <div class="bc-eyebrow">${esc(selRow.sector || 'Unmapped sector')} · ${selRow.isLive ? 'Delayed Live' : esc(modeLabel)}</div>
            <h2>${esc(selRow.symbol)} ${selRow.name ? `<small class="muted">${esc(selRow.name)}</small>` : ''}</h2>
          </div>
          ${navBar}
        </div>
        <div class="wl-ins-price">
          <strong>${fmtPx(selRow.close)}</strong>
          <span class="${BC.clsSign(selRow.change)}">${finite(selRow.change) ? BC.fmtSigned(selRow.change, 2, '%') : '—'}</span>
          ${selRow.rfScore > 0 ? `<span class="bc-pill ${selRow.rfLevel === 'CRITICAL' ? 'neg' : selRow.rfLevel === 'ELEVATED' ? 'warn' : ''}">${esc(selRow.rfLevel)} ${selRow.rfScore}</span>` : ''}
        </div>
        <div class="wl-ins-actions">
          <button type="button" class="bc-btn sm primary" id="wlOpenChart" title="Open full Chart Terminal with Watchlist context (Enter / c)">Chart ↗</button>
          <button type="button" class="bc-btn sm" id="wlOpenHub" title="Open Company Dossier with Watchlist context (r)">Research ↗</button>
          <button type="button" class="bc-btn sm" id="wlAddCompare">+ Compare</button>
          <button type="button" class="bc-btn sm" id="wlRemove">★ Remove</button>
        </div>
        ${miniChartSVG(snap.series?.(selRow.symbol))}
        <div class="wl-metrics">
          <div><small>RS Rank</small><strong>${selRow.rs !== null ? selRow.rs : '—'}</strong></div>
          <div><small>vs 50 DMA</small><strong class="${BC.clsSign(selRow.vs50Pct)}">${selRow.vs50Pct !== null ? BC.fmtSigned(selRow.vs50Pct, 1, '%') : '—'}</strong></div>
          <div><small>Off 52W High</small><strong class="${selRow.near52w !== null && selRow.near52w >= -10 ? 'bc-pos' : ''}">${selRow.near52w !== null ? BC.fmtSigned(selRow.near52w, 1, '%') : '—'}</strong></div>
          <div><small>ADR %</small><strong>${selRow.adr !== null ? BC.fmt(selRow.adr, 2) + '%' : '—'}</strong></div>
          <div><small>P/E</small><strong>${selRow.pe !== null ? BC.fmt(selRow.pe, 1) + '×' : '—'}</strong></div>
          <div><small>MCap Cr</small><strong>${selRow.mcapCr !== null ? '₹' + Math.round(selRow.mcapCr).toLocaleString('en-IN') : '—'}</strong></div>
        </div>
        <div class="wl-note-box">
          <label for="wlNoteInput">Research Note <small class="muted">(saved locally &amp; synced with Companies)</small></label>
          <textarea id="wlNoteInput" rows="3" placeholder="Thesis, trigger price, stop plan, or key watchpoint for ${esc(selRow.symbol)}…">${esc(selRow.note)}</textarea>
          <div class="wl-note-foot">
            <span class="muted" style="font-size:10.5px">Keys: ←/→ step · Enter chart · r research</span>
            <button type="button" class="bc-btn sm" id="wlSaveNote">Save Note</button>
          </div>
        </div>
        ${selRow.rfFlags.length ? `<div class="wl-sub-block"><h3>Risk Flags (${selRow.rfFlags.length})</h3><ul class="wl-list">${selRow.rfFlags.slice(0, 4).map(f => `<li><span class="bc-pill ${f.severity === 'HIGH' ? 'neg' : 'warn'}">${esc(f.severity || 'NOTE')}</span> ${esc(f.label || f.reason || f.title || String(f))}</li>`).join('')}</ul></div>` : ''}
        ${selRow.events.length ? `<div class="wl-sub-block"><h3>Recent / Upcoming Events (${selRow.events.length})</h3><ul class="wl-list">${selRow.events.slice(0, 4).map(ev => `<li><strong>${esc(ev.date || '')}</strong> · ${esc(ev.summary || ev.title || ev.category || 'Filing')}</li>`).join('')}</ul></div>` : ''}
      </aside>` : '';

      const importBox = state.showImport ? `<section class="bc-panel wl-import-panel">
        <div class="bc-panel-head"><div><h2>Import Tickers / CSV</h2><span class="bc-panel-meta">Paste NSE symbols separated by commas, spaces, or newlines (e.g. TCS, INFY, HDFCBANK).</span></div><button type="button" class="bc-btn sm" id="wlImportClose">Close</button></div>
        <textarea id="wlImportText" rows="3" placeholder="TCS, RELIANCE, HDFCBANK, HAL…">${esc(state.importText)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center">
          <button type="button" class="bc-btn sm primary" id="wlImportApply">Add to Watchlist</button>
          <span class="muted" style="font-size:11px">Saved only in this browser under <code>breakouts-research-v1</code> (${esc(getActiveMode(snap))}).</span>
        </div>
      </section>` : '';

      host.innerHTML = `<div class="bc-page wl-page">
        <div class="bc-page-head">
          <div>
            <div class="bc-eyebrow">Research · Local Browser Watchlist (${esc(modeLabel)}) · Key: breakouts-research-v1</div>
            <h1>Watchlist &amp; Quick Walkthrough</h1>
            <p class="bc-sub">All your starred symbols in one workspace. Step through them with <strong>‹ Prev / Next ›</strong> or arrow keys, jot thesis notes, check trend &amp; risk flags, or open the full Chart Terminal with watchlist navigation active.</p>
          </div>
          <div class="bc-head-actions">
            <button type="button" class="bc-btn sm" id="wlToggleImport">★ Import</button>
            <button type="button" class="bc-btn sm" id="wlBackup" title="Export workspace JSON backup">Backup</button>
            <button type="button" class="bc-btn sm" id="wlRestore" title="Restore workspace JSON backup">Restore</button>
            <button type="button" class="bc-btn sm" id="wlCompareTop" ${orderedSyms.length ? '' : 'disabled'}>Compare Top ${Math.min(5, orderedSyms.length)}</button>
            <button type="button" class="bc-btn sm primary" id="wlChartWalk" ${orderedSyms.length ? '' : 'disabled'}>Walkthrough in Chart →</button>
          </div>
        </div>

        ${importBox}

        <section class="bc-panel wl-toolbar">
          <form id="wlAddForm" class="wl-add-form">
            <input type="text" id="wlAddInput" class="bc-input" placeholder="Add ticker (e.g. TCS, HAL.NS)" aria-label="Add stock symbol to watchlist">
            <button type="submit" class="bc-btn sm primary">+ Add</button>
          </form>
          <input type="search" id="wlSearch" class="bc-input wl-search" placeholder="Filter symbol, company, sector, note…" value="${esc(state.search)}" aria-label="Filter watchlist">
          <div class="bc-tabs" role="tablist" aria-label="Watchlist filters">
            <button type="button" class="${state.filter === 'all' ? 'active' : ''}" data-wlfilt="all">All (${allRows.length})</button>
            <button type="button" class="${state.filter === 'abv50' ? 'active' : ''}" data-wlfilt="abv50">&gt; 50 DMA (${abv50Count})</button>
            <button type="button" class="${state.filter === 'near52w' ? 'active' : ''}" data-wlfilt="near52w">Near 52W (${nearCount})</button>
            <button type="button" class="${state.filter === 'flagged' ? 'active' : ''}" data-wlfilt="flagged">Events/Flags (${flagCount})</button>
            <button type="button" class="${state.filter === 'noted' ? 'active' : ''}" data-wlfilt="noted">Noted (${notedCount})</button>
          </div>
        </section>

        ${!allRows.length ? `<section class="bc-panel wl-empty-card">
          <h2>No stocks in your ${esc(modeLabel)} watchlist yet</h2>
          <p class="bc-sub">Star stocks from any chart, scanner, or desk — or add tickers above. Everything is stored locally in this browser (<code>localStorage: breakouts-research-v1</code>), separately for <strong>actual</strong> EOD and <strong>demo</strong> sample modes.</p>
          <div class="bc-head-actions" style="margin-top:12px">
            <button type="button" class="bc-btn sm primary" id="wlGoGenesis">Open 5-Pillar Scanner</button>
            <button type="button" class="bc-btn sm" id="wlGoRadar">Open Radar</button>
            <button type="button" class="bc-btn sm" id="wlEmptyImport">★ Import Ticker List</button>
          </div>
        </section>` : `<div class="wl-split">
          <section class="bc-panel wl-table-panel">
            ${rows.length ? `<div class="bc-table-wrap"><table class="bc-table compact wl-table">
              <thead><tr>
                <th data-wlsort="symbol">Symbol${arrow('symbol')}</th>
                <th class="num" data-wlsort="close">Close ₹${arrow('close')}</th>
                <th class="num" data-wlsort="change">1D %${arrow('change')}</th>
                <th class="num" data-wlsort="rs">RS${arrow('rs')}</th>
                <th class="num" data-wlsort="vs50Pct">vs 50D${arrow('vs50Pct')}</th>
                <th class="num" data-wlsort="near52w">52W %${arrow('near52w')}</th>
                <th data-wlsort="sector">Sector${arrow('sector')}</th>
                <th>Flags / Note</th>
              </tr></thead>
              <tbody>${rows.map(r => `<tr class="ss-click-row${r.symbol === state.selectedSym ? ' is-selected' : ''}" data-wlsym="${esc(r.symbol)}">
                <td class="wl-sym-cell"><strong>${esc(r.symbol)}</strong>${r.name ? `<div class="muted wl-subname">${esc(r.name)}</div>` : ''}</td>
                <td class="num smr-nowrap">${fmtPx(r.close)}${r.isLive ? '<div class="muted" style="font-size:8.8px">live</div>' : ''}</td>
                <td class="num smr-nowrap ${BC.clsSign(r.change)}">${finite(r.change) ? BC.fmtSigned(r.change, 2, '%') : '—'}</td>
                <td class="num"><strong>${r.rs !== null ? r.rs : '—'}</strong></td>
                <td class="num smr-nowrap ${BC.clsSign(r.vs50Pct)}">${r.vs50Pct !== null ? BC.fmtSigned(r.vs50Pct, 1, '%') : '—'}</td>
                <td class="num smr-nowrap ${r.near52w !== null && r.near52w >= -10 ? 'bc-pos' : ''}">${r.near52w !== null ? BC.fmtSigned(r.near52w, 1, '%') : '—'}</td>
                <td class="muted wl-sec" title="${esc(r.sector || '')}">${esc(r.sector || '—')}</td>
                <td class="wl-flags-cell">${r.rfScore > 0 ? `<span class="bc-pill ${r.rfLevel === 'CRITICAL' ? 'neg' : r.rfLevel === 'ELEVATED' ? 'warn' : ''}">${esc(r.rfLevel)}</span> ` : ''}${r.evCount ? `<span class="bc-pill info">${r.evCount} ev</span> ` : ''}${r.note ? `<span class="muted" title="${esc(r.note)}">✎ ${esc(r.note.slice(0, 22))}${r.note.length > 22 ? '…' : ''}</span>` : (!r.rfScore && !r.evCount ? '<span class="muted">—</span>' : '')}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : `<div class="bc-empty">No starred stocks match "${esc(state.search || state.filter)}". Clear the search or switch back to <strong>All</strong>.</div>`}
          </section>
          ${inspectorHTML}
        </div>`}
      </div>`;

      if (opts.scrollSelected && state.selectedSym) {
        const el = host.querySelector(`tr[data-wlsym="${CSS?.escape ? CSS.escape(state.selectedSym) : state.selectedSym}"]`);
        el?.scrollIntoView?.({ block: 'nearest' });
      }

      // Bind handlers
      host.querySelector('#wlAddForm')?.addEventListener('submit', e => {
        e.preventDefault();
        const inp = host.querySelector('#wlAddInput');
        const sym = normalizeTicker(inp?.value || '');
        if (!sym) { BC.toast?.('Enter a valid NSE symbol (e.g. TCS)', 'warn'); return; }
        BC.addToWatchlist?.(sym, true);
        state.selectedSym = sym;
        globalThis.BCHub?.updateBadge?.();
        BC.toast?.(`${sym} added to Watchlist`, 'ok');
        render(host);
      });
      host.querySelector('#wlSearch')?.addEventListener('input', e => {
        const val = e.target.value;
        const pos = e.target.selectionStart;
        state.search = val;
        render(host);
        const reInp = host.querySelector('#wlSearch');
        if (reInp) { reInp.focus(); try { reInp.setSelectionRange(pos, pos); } catch {} }
      });
      host.querySelectorAll('[data-wlfilt]').forEach(b => b.addEventListener('click', () => {
        state.filter = b.dataset.wlfilt || 'all';
        render(host);
      }));
      host.querySelectorAll('[data-wlsort]').forEach(th => th.addEventListener('click', () => {
        const k = th.dataset.wlsort;
        if (state.sortKey === k) state.sortDir *= -1;
        else { state.sortKey = k; state.sortDir = (k === 'symbol' || k === 'sector') ? 1 : -1; }
        render(host);
      }));
      host.querySelectorAll('[data-wlsym]').forEach(tr => tr.addEventListener('click', e => {
        if (e.target.closest('button')) return;
        state.selectedSym = tr.dataset.wlsym;
        render(host);
      }));
      host.querySelectorAll('#wlPrev').forEach(b => b.addEventListener('click', () => {
        state.selectedSym = stepSymbol(orderedSyms, state.selectedSym, -1);
        render(host, { scrollSelected: true });
      }));
      host.querySelectorAll('#wlNext').forEach(b => b.addEventListener('click', () => {
        state.selectedSym = stepSymbol(orderedSyms, state.selectedSym, 1);
        render(host, { scrollSelected: true });
      }));
      host.querySelector('#wlOpenChart')?.addEventListener('click', () => {
        if (!selRow) return;
        BC.openStock(selRow.symbol, { list: orderedSyms, label: 'Watchlist', originRoute: 'watchlist', originTitle: 'Watchlist', targetRoute: 'scan', forceChart: true });
      });
      host.querySelector('#wlOpenHub')?.addEventListener('click', () => {
        if (!selRow) return;
        BC.openStock(selRow.symbol, { list: orderedSyms, label: 'Watchlist', originRoute: 'watchlist', originTitle: 'Watchlist', targetRoute: 'hub' });
      });
      host.querySelector('#wlAddCompare')?.addEventListener('click', () => {
        if (!selRow) return;
        (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
          BC.getModule?.('compare')?.addSymbol?.(selRow.symbol);
          BC.toast?.(`${selRow.symbol} added to Compare`);
        });
      });
      host.querySelector('#wlRemove')?.addEventListener('click', () => {
        if (!selRow) return;
        BC.addToWatchlist?.(selRow.symbol, false);
        globalThis.BCHub?.updateBadge?.();
        BC.toast?.(`${selRow.symbol} removed from Watchlist`);
        render(host);
      });
      host.querySelector('#wlSaveNote')?.addEventListener('click', () => {
        if (!selRow) return;
        const txt = host.querySelector('#wlNoteInput')?.value || '';
        const ok = saveNoteFor(selRow.symbol, txt, snap);
        BC.toast?.(ok ? `Saved note for ${selRow.symbol}` : 'Could not save note in browser storage', ok ? 'ok' : 'warn');
        render(host);
      });
      host.querySelector('#wlChartWalk')?.addEventListener('click', () => {
        const startSym = state.selectedSym || orderedSyms[0];
        if (!startSym) return;
        BC.openStock(startSym, { list: orderedSyms, label: 'Watchlist', originRoute: 'watchlist', originTitle: 'Watchlist', targetRoute: 'scan', forceChart: true });
      });
      host.querySelector('#wlCompareTop')?.addEventListener('click', () => {
        const top = orderedSyms.slice(0, 5);
        if (!top.length) return;
        (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
          const cmp = BC.getModule?.('compare');
          if (cmp?.setSymbols) cmp.setSymbols(top);
          else top.forEach(s => cmp?.addSymbol?.(s));
          globalThis.BCHub?.open?.('compare');
        });
      });
      host.querySelector('#wlToggleImport')?.addEventListener('click', () => { state.showImport = !state.showImport; render(host); });
      host.querySelector('#wlEmptyImport')?.addEventListener('click', () => { state.showImport = true; render(host); });
      host.querySelector('#wlImportClose')?.addEventListener('click', () => { state.showImport = false; render(host); });
      host.querySelector('#wlImportApply')?.addEventListener('click', () => {
        const raw = host.querySelector('#wlImportText')?.value || '';
        const list = parseTickerList(raw);
        let added = 0;
        for (const s of list) if (BC.addToWatchlist?.(s, true)) added++;
        state.importText = '';
        state.showImport = false;
        if (list[0]) state.selectedSym = list[0];
        globalThis.BCHub?.updateBadge?.();
        BC.toast?.(added ? `Added ${added} ticker(s) to Watchlist` : 'No valid tickers found', added ? 'ok' : 'warn');
        render(host);
      });
      host.querySelector('#wlBackup')?.addEventListener('click', () => window.__t1ExportWorkspaceBackup?.());
      host.querySelector('#wlRestore')?.addEventListener('click', () => window.__t1ImportWorkspaceBackup?.());
      host.querySelector('#wlGoGenesis')?.addEventListener('click', () => globalThis.BCHub?.open?.('genesis'));
      host.querySelector('#wlGoRadar')?.addEventListener('click', () => globalThis.BCHub?.open?.('radar'));
    } finally {
      isRendering = false;
    }
  }

  function diffSinceLastClose(prevSnapshot, curRows, opts = {}) {
    const rows = Array.isArray(curRows) ? curRows : [];
    const snoozed = opts.snoozed && typeof opts.snoozed === 'object' ? opts.snoozed : {};
    if (!prevSnapshot || !Array.isArray(prevSnapshot.rows) || !prevSnapshot.rows.length) {
      return {
        firstObservation: true,
        baselineDate: prevSnapshot?.sessionDate || '',
        changed: [],
        unchangedCount: rows.length,
        message: 'First observation — snapshot saved for next session comparison.',
      };
    }
    const prevBySym = new Map(prevSnapshot.rows.map(r => [String(r.symbol || '').toUpperCase(), r]));
    const rfRank = lv => ({ NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 }[String(lv || 'NONE').toUpperCase()] ?? 0);
    const changed = [];
    let unchangedCount = 0;

    for (const r of rows) {
      const sym = String(r.symbol || '').toUpperCase();
      const prev = prevBySym.get(sym);
      const reasons = [];
      let materialRisk = false;
      let priority = 3;
      if (!prev) {
        reasons.push('Added to watchlist since last close');
        priority = 2;
      } else {
        if (rfRank(r.rfLevel) > rfRank(prev.rfLevel)) {
          reasons.push(`Risk worsened (${prev.rfLevel || 'NONE'} → ${r.rfLevel})`);
          materialRisk = true;
          priority = 0;
        }
        if (finite(prev.vs50Pct) && finite(r.vs50Pct) && prev.vs50Pct >= 0 && r.vs50Pct < 0) {
          reasons.push(`Crossed below 50 DMA (${prev.vs50Pct.toFixed(1)}% → ${r.vs50Pct.toFixed(1)}%)`);
          materialRisk = true;
          priority = Math.min(priority, 0);
        } else if (finite(prev.vs50Pct) && finite(r.vs50Pct) && prev.vs50Pct < 0 && r.vs50Pct >= 0) {
          reasons.push(`Reclaimed 50 DMA (${prev.vs50Pct.toFixed(1)}% → ${r.vs50Pct.toFixed(1)}%)`);
          priority = Math.min(priority, 1);
        }
        if (finite(prev.near52w) && finite(r.near52w) && prev.near52w < -5 && r.near52w >= -5) {
          reasons.push(`Moved within 5% of 52W high (${prev.near52w.toFixed(1)}% → ${r.near52w.toFixed(1)}%)`);
          priority = Math.min(priority, 1);
        }
        if (finite(prev.rs) && finite(r.rs) && Math.abs(r.rs - prev.rs) >= 5) {
          reasons.push(`RS moved ${prev.rs.toFixed(0)} → ${r.rs.toFixed(0)}`);
          priority = Math.min(priority, 2);
        }
        if (r.evCount > (prev.evCount || 0)) {
          reasons.push(`New filing/event (${prev.evCount || 0} → ${r.evCount})`);
          priority = Math.min(priority, 1);
        }
      }
      if (!reasons.length) {
        unchangedCount++;
        continue;
      }
      const isSnoozed = Boolean(snoozed[sym]) && !materialRisk;
      if (isSnoozed) {
        unchangedCount++;
        continue;
      }
      changed.push({
        symbol: sym,
        priority,
        materialRisk,
        unsnoozedByRisk: Boolean(snoozed[sym]) && materialRisk,
        whatChanged: reasons.join(' · '),
        whyItMatters: materialRisk ? 'Risk/trend threshold crossed — review stop or invalidation before open.' : 'Setup state shifted since prior close.',
        prevValues: prev || null,
        currValues: r,
      });
    }
    changed.sort((a, b) => a.priority - b.priority || a.symbol.localeCompare(b.symbol));
    return {
      firstObservation: false,
      baselineDate: prevSnapshot.sessionDate || '',
      changed,
      unchangedCount,
      message: changed.length ? `${changed.length} changed · ${unchangedCount} unchanged since ${prevSnapshot.sessionDate || 'last close'}` : `No material changes across ${unchangedCount} watched stocks.`,
    };
  }

  const api = {
    render,
    title: 'Watchlist',
    normalizeTicker,
    parseTickerList,
    filterAndSortRows,
    stepSymbol,
    miniChartSVG,
    diffSinceLastClose,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  if (BC?.register) BC.register('watchlist', api);
})();
