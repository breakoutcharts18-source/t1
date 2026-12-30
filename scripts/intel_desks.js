/* Expansion Intelligence Desks:
 *  - #events     : Corporate Events & Earnings Calendar (Monthly Grid + List + Watchlist + PDF links)
 *  - #datahealth : Data Integrity & System Monitoring Centre (server health + live OHLCV audit)
 *  - #assistant  : Grounded Local Research Assistant (deterministic queries via BCIntel — zero hallucination)
 */
(() => {
  'use strict';
  const BC = window.BC;
  const I = window.BCIntel;

  /* ================= 1. Corporate Events & Catalysts Calendar (#events) ================= */
  const evState = { view: 'upcoming', month: '', selectedDay: '', userPickedMonth: false, cat: 'All', statusFilter: 'all', labelFilter: 'all', watchOnly: false, search: '', limit: 80 };
  const CATS = ['All', 'Results', 'Investor comm', 'Business', 'Capital', 'Ownership', 'Risk', 'External', 'Dividend', 'Bonus / Split', 'Rights / Buyback', 'Board Meeting', 'Shareholding', 'Order Win', 'Capex', 'Announcement'];

  function _istTodayIso() {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function _addDaysIso(baseIso, days) {
    const ms = Date.parse(baseIso + 'T00:00:00Z');
    return Number.isFinite(ms) ? new Date(ms + days * 86400000).toISOString().slice(0, 10) : baseIso;
  }

  function renderEvents(host) {
    BC.ensureLiveOverlays?.();
    const Cat = window.BCCatalysts;
    const rerender = () => { if (window.BCHub?.current() === 'events') renderEvents(host); };
    Cat?.ensureBase?.(rerender);
    Cat?.ensureIndex?.(rerender);
    Cat?.ensureUnexplained?.(rerender);

    const lmEv = BC.getLiveMeta?.()?.events;
    const snap = BC.snapshot();
    const todayIso = _istTodayIso();
    const weekEndIso = _addDaysIso(todayIso, 7);
    const next30Iso = _addDaysIso(todayIso, 30);
    const lastVisitIso = Cat?.getLastVisit?.() || null;

    const catIdx = Cat?.getIndexData?.();
    const raw = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const deals = (BC.getModule('flows')?.getAllDeals?.() || BC.getAllDeals?.() || []).map(d => ({
      date: d.date,
      symbol: d.symbol,
      summary: `${d.side.toUpperCase()} ₹${BC.fmt(d.valueCr, 1)} cr — ${d.investor} (${d.exchange})`,
      category: 'Bulk / Block Deal',
      status: 'confirmed',
      url: '',
      source: 'Baseline deals seed',
      time_ist: null,
      catalyst_label: null,
      ar_1d: null,
      ingested_at_utc: '',
      manual: false,
    }));

    const groupLbl = g => g === 'results' ? 'Results' : g === 'investor_comm' ? 'Investor comm' : g === 'business' ? 'Business' : g === 'capital' ? 'Capital' : g === 'ownership' ? 'Ownership' : g === 'risk' ? 'Risk' : g === 'external' ? 'External' : 'Announcement';
    const primaryRows = (catIdx?.events?.length)
      ? catIdx.events.map(e => ({
          event_id: e.event_id,
          date: e.date_ist,
          time_ist: e.time_ist || null,
          symbol: e.symbol,
          summary: e.headline || e.type_label || 'Exchange event',
          category: groupLbl(e.group),
          status: e.status || 'confirmed',
          url: e.primary_url || '',
          source: (e.exchanges || []).join(' + ') || 'SEBI Est.',
          catalyst_label: e.catalyst_label || null,
          ar_1d: Number.isFinite(e.ar_1d) ? e.ar_1d : null,
          vol_ratio_20d: Number.isFinite(e.vol_ratio_20d) ? e.vol_ratio_20d : null,
          z_score_1d: Number.isFinite(e.z_score_1d) ? e.z_score_1d : null,
          ingested_at_utc: e.ingested_at_utc || '',
          multi_cause_possible: !!e.multi_cause_possible,
          is_catalyst: !!e.is_catalyst,
          manual: false,
        }))
      : raw.map(e => ({
          ...e,
          category: I?.categorizeEvent ? I.categorizeEvent(e) : 'Announcement',
          status: 'confirmed',
          source: e.source || 'Exchange Filing',
          time_ist: null,
          catalyst_label: null,
          ar_1d: null,
          ingested_at_utc: '',
          manual: false,
        }));
    const manualRows = (Cat?.getManualEvents?.() || []).map(e => ({
      event_id: e.event_id,
      date: e.date_ist,
      time_ist: e.time_ist || null,
      symbol: e.symbol,
      summary: e.headline || e.summary || 'Manual event',
      category: groupLbl(e.group),
      status: e.status || 'confirmed',
      url: e.primary_url || '',
      source: 'Manual upload',
      catalyst_label: null,
      ar_1d: null,
      ingested_at_utc: '',
      manual: true,
    }));

    const seenEv = new Set();
    const enriched = [];
    for (const row of [...primaryRows, ...manualRows, ...deals]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
      const k = row.url
        ? `U|${String(row.url).replace('nsearchives.nseindia.in/', 'nsearchives.nseindia.com/')}`
        : `T|${row.symbol}|${row.date}|${row.category}|${String(row.summary || '').slice(0, 64).toLowerCase()}`;
      if (seenEv.has(k)) continue;
      seenEv.add(k);
      enriched.push(row);
    }
    enriched.sort((a, b) => b.date.localeCompare(a.date) || String(b.time_ist || '').localeCompare(String(a.time_ist || '')));

    const catCounts = new Map();
    for (const e of enriched) catCounts.set(e.category, (catCounts.get(e.category) || 0) + 1);
    const months = [...new Set(enriched.map(e => e.date.slice(0, 7)))].sort().reverse().slice(0, 14);
    const curYm = todayIso.slice(0, 7);
    if (!evState.userPickedMonth || !evState.month || !months.includes(evState.month)) {
      evState.month = months.includes(curYm)
        ? curYm
        : (enriched.find(e => e.date <= todayIso)?.date?.slice(0, 7) || enriched[0]?.date?.slice(0, 7) || curYm);
    }

    const q = evState.search.trim().toLowerCase();
    const baseFiltered = enriched.filter(e => {
      if (evState.cat !== 'All' && e.category !== evState.cat) return false;
      if (evState.statusFilter !== 'all' && e.status !== evState.statusFilter) return false;
      if (evState.labelFilter !== 'all' && (e.catalyst_label || '') !== evState.labelFilter) return false;
      if (evState.watchOnly && !snap.watchlist.has(e.symbol)) return false;
      if (q && !(e.symbol + ' ' + (e.summary || '') + ' ' + e.category + ' ' + (e.catalyst_label || '')).toLowerCase().includes(q)) return false;
      return true;
    });

    const ascByDate = (a, b) => a.date.localeCompare(b.date) || String(a.time_ist || '').localeCompare(String(b.time_ist || '')) || a.symbol.localeCompare(b.symbol);
    const overdueRows = baseFiltered.filter(e => e.status === 'overdue').sort(ascByDate);
    const todayRows = baseFiltered.filter(e => e.date === todayIso && e.status !== 'overdue').sort(ascByDate);
    const weekRows = baseFiltered.filter(e => e.date >= todayIso && e.date <= weekEndIso && e.status !== 'overdue').sort(ascByDate);
    const next30Rows = baseFiltered.filter(e => e.date >= todayIso && e.date <= next30Iso && e.status !== 'overdue').sort(ascByDate);
    const newSinceRows = lastVisitIso
      ? baseFiltered.filter(e => e.ingested_at_utc && e.ingested_at_utc > lastVisitIso)
      : baseFiltered.filter(e => e.date >= _addDaysIso(todayIso, -2) && e.date <= todayIso);
    const unexplainedRows = (Cat?.getUnexplainedData?.()?.moves || []).filter(m => {
      if (evState.watchOnly && !snap.watchlist.has(m.symbol)) return false;
      if (q && !(String(m.symbol || '') + ' ' + String(m.explanation || '') + ' ' + String(m.date_ist || '')).toLowerCase().includes(q)) return false;
      return true;
    });

    const stMeta = s => (Cat?.STATUS_META?.[s]) || { label: s || 'Confirmed', cls: 'cat-st-confirmed' };
    const lblCls = l => (Cat?.LABEL_CLS?.[l]) || (l === 'Reacted' ? 'pos' : l === 'Important but no reaction' ? 'warn' : l === 'Unexplained move' || l === 'Overdue' ? 'neg' : l === 'Upcoming' ? 'info' : '');
    const renderTimelineRows = (list, cap = evState.limit) => list.length
      ? `<div class="bc-timeline">${list.slice(0, cap).map(e => {
          const url = e.manual
            ? (Cat?.safeManualUrl ? Cat.safeManualUrl(e.url) : '')
            : (Cat?.safeUrl ? Cat.safeUrl(e.url) : '');
          const sm = stMeta(e.status);
          return `<article class="bc-event cat-ev-row ${sm.cls}">
            <div class="bc-event-date">${BC.esc(e.date)}${e.time_ist ? `<div class="muted" style="font-size:10px">${BC.esc(e.time_ist.slice(0, 5))} IST</div>` : ''}</div>
            <div>
              <div class="bc-event-tags">
                <button type="button" class="bc-link-sym" data-ev-hub="${BC.esc(e.symbol)}" data-ev-id="${BC.esc(e.event_id || '')}">${BC.esc(e.symbol)}</button>
                <span class="cat-status ${sm.cls}">${BC.esc(sm.label)}</span>
                <span class="bc-pill info">${BC.esc(e.category)}</span>
                ${e.catalyst_label ? `<span class="bc-pill ${lblCls(e.catalyst_label)}">${BC.esc(e.catalyst_label)}${Number.isFinite(e.ar_1d) ? ` ${e.ar_1d > 0 ? '+' : ''}${e.ar_1d.toFixed(1)}%` : ''}</span>` : ''}
                ${e.multi_cause_possible ? '<span class="bc-pill warn">Multi-cause</span>' : ''}
                <span class="bc-panel-meta">${BC.esc(e.source)}</span>
              </div>
              <div class="bc-event-title">${BC.esc(e.summary || e.title || '—')}</div>
            </div>
            <div class="bc-event-actions">
              <button type="button" class="bc-btn sm" data-open="${BC.esc(e.symbol)}">Chart ↗</button>
              ${url ? `<a class="bc-btn sm" href="${BC.esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">${/\.html?(?:$|\?)/i.test(url) ? 'XBRL ↗' : 'PDF ↗'}</a>` : ''}
            </div>
          </article>`;
        }).join('')}</div>${list.length > cap ? `<div style="text-align:center;margin-top:10px"><button type="button" class="bc-btn sm" data-ev-more="1">Show more (${list.length - cap} remaining)</button></div>` : ''}`
      : '<div class="bc-empty">No events match the active filters for this window.</div>';

    let body = '';
    if (evState.view === 'upcoming') {
      body = `<div class="bc-grid-even" style="gap:12px">
        <section class="bc-panel"><div class="bc-panel-head"><h2>Today (${todayIso})</h2><span class="bc-panel-meta">${todayRows.length}</span></div>${renderTimelineRows(todayRows, Math.max(20, evState.limit))}</section>
        <section class="bc-panel"><div class="bc-panel-head"><h2>This Week (7D, soonest first)</h2><span class="bc-panel-meta">${weekRows.length}</span></div>${renderTimelineRows(weekRows, Math.max(25, evState.limit))}</section>
      </div>
      ${overdueRows.length ? `<section class="bc-panel" style="margin-top:12px"><div class="bc-panel-head"><h2>Not Found in Feed / Est. Overdue (${overdueRows.length})</h2><span class="bc-panel-meta">Verify on NSE/BSE — free mirrors may omit filings</span></div>${renderTimelineRows(overdueRows, Math.min(evState.limit, 40))}</section>` : ''}
      <section class="bc-panel" style="margin-top:12px"><div class="bc-panel-head"><h2>Next 30 Days (${todayIso} → ${next30Iso}, soonest first)</h2><span class="bc-panel-meta">${next30Rows.length} confirmed &amp; ~estimated</span></div>${renderTimelineRows(next30Rows)}</section>`;
    } else if (evState.view === 'new') {
      body = `<section class="bc-panel">
        <div class="bc-panel-head">
          <h2>New Since Last Visit</h2>
          <div class="bc-controls">
            <span class="bc-panel-meta">${lastVisitIso ? `Since ${BC.esc(lastVisitIso.slice(0, 16).replace('T', ' '))} UTC` : 'First visit — showing last 2 days'}</span>
            <button type="button" class="bc-btn sm primary" id="evMarkSeen">Mark all seen</button>
          </div>
        </div>
        ${renderTimelineRows(newSinceRows)}
      </section>`;
    } else if (evState.view === 'unexplained') {
      body = `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Unexplained Moves (|z| ≥ 2 &amp; Vol ≥ 2×, no filing in 2d)</h2><span class="bc-panel-meta">${unexplainedRows.length} detected</span></div>
        ${unexplainedRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Date</th><th>Symbol</th><th class="num">1D AR</th><th class="num">Z-score</th><th class="num">Vol / 20D</th><th class="num">Deliv %</th><th>Reason</th></tr></thead>
          <tbody>${unexplainedRows.slice(0, 100).map(m => `<tr>
            <td style="white-space:nowrap">${BC.esc(m.date_ist)}</td>
            <td><button type="button" class="bc-link-sym" data-ev-hub="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button></td>
            <td class="num ${BC.clsSign(m.ar_1d)}" style="white-space:nowrap"><strong>${BC.fmtSigned(m.ar_1d, 2, '%')}</strong></td>
            <td class="num" style="white-space:nowrap">${BC.fmtSigned(m.z_score_1d, 2)}</td>
            <td class="num" style="white-space:nowrap">${BC.fmt(m.vol_ratio_20d, 2)}×</td>
            <td class="num" style="white-space:nowrap">${Number.isFinite(m.delivery_pct) ? BC.fmt(m.delivery_pct, 1) + '%' : '—'}</td>
            <td style="font-size:11px">${BC.esc(m.explanation || '')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="bc-empty">No unexplained moves match the active filters (or catalyst store not yet built).</div>'}
      </section>`;
    } else if (evState.view === 'calendar') {
      const [yr, mo] = evState.month.split('-').map(Number);
      const firstDow = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
      const byDay = new Map();
      for (const e of baseFiltered) {
        if (e.date.startsWith(evState.month)) {
          const day = Number(e.date.slice(8, 10));
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push(e);
        }
      }
      const selDayNum = evState.selectedDay && evState.selectedDay.startsWith(evState.month) ? Number(evState.selectedDay.slice(8, 10)) : null;
      const cells = [];
      for (let i = 0; i < firstDow; i++) cells.push('<div class="ev-cell ev-empty"></div>');
      for (let d = 1; d <= daysInMonth; d++) {
        const list = byDay.get(d) || [];
        const iso = `${evState.month}-${String(d).padStart(2, '0')}`;
        const tabAttr = list.length ? ' role="button" tabindex="0"' : '';
        cells.push(`<div class="ev-cell ${list.length ? 'has-ev' : ''} ${selDayNum === d ? 'ev-day-selected' : ''}" data-ev-day="${BC.esc(iso)}"${tabAttr}>
          <div class="ev-day">${d}${list.length ? `<span>${list.length}</span>` : ''}</div>
          ${list.length ? `<div class="ev-mobile-dots">${list.slice(0, 4).map(x => `<span class="ev-dot ${x.status === 'estimated' ? 'est' : x.status === 'overdue' ? 'ovd' : ''}"></span>`).join('')}</div>` : ''}
          ${list.slice(0, 3).map(x => `<button type="button" class="ev-chip ${x.status === 'estimated' ? 'cat-st-estimated' : ''}" data-ev-hub="${BC.esc(x.symbol)}" data-ev-id="${BC.esc(x.event_id || '')}" title="${BC.esc(x.summary)}"><b>${BC.esc(x.symbol)}</b> ${BC.esc(x.category)}</button>`).join('')}
          ${list.length > 3 ? `<div class="ev-more">+${list.length - 3} more</div>` : ''}
        </div>`);
      }
      const dayItems = selDayNum ? (byDay.get(selDayNum) || []) : [];
      body = `<section class="bc-panel">
        <div class="bc-panel-head">
          <h2>${BC.esc(evState.month)} Calendar</h2>
          <div class="bc-controls"><select class="bc-select" id="evMonth">${months.map(m => `<option value="${m}" ${m === evState.month ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
        </div>
        <div class="ev-dow"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>
        <div class="ev-grid">${cells.join('')}</div>
        ${selDayNum ? `<div class="ev-agenda"><h4>${BC.esc(evState.selectedDay)} (${dayItems.length})</h4>${dayItems.length ? renderTimelineRows(dayItems) : '<div class="cat-muted">No events on this date.</div>'}</div>` : '<p class="cat-muted" style="margin:8px 0 0">Tap any date to inspect that day’s events (mobile &amp; desktop).</p>'}
      </section>`;
    } else {
      body = `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Chronological Feed (${baseFiltered.length})</h2><span class="bc-panel-meta">Showing latest ${Math.min(evState.limit, baseFiltered.length)}${catIdx?.truncated ? ` · Prioritized top ${catIdx.count.toLocaleString('en-IN')} of ${catIdx.total_candidates.toLocaleString('en-IN')}` : ''}</span></div>
        ${renderTimelineRows(baseFiltered)}
      </section>`;
    }

    const latestFiling = enriched[0]?.date || '—';
    const idxCount = Number.isFinite(Number(catIdx?.count)) ? Number(catIdx.count) : 0;
    const liveNote = catIdx?.events?.length
      ? `Catalyst index (${idxCount.toLocaleString('en-IN')} events) · Latest ${BC.esc(latestFiling)}`
      : lmEv
        ? `Live through ${BC.esc(lmEv.latest_date || latestFiling)} · Exchange filings + Archive`
        : `Archive baseline through ${BC.esc(latestFiling)}`;

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Events &amp; Catalysts · ${liveNote}</div>
          <h1>Events &amp; Earnings Calendar</h1>
          <p class="bc-sub">Combined calendar for all NSE stocks &amp; your watchlist: confirmed filings, SEBI-rule ~estimated deadlines, cross-exchange dedup, reaction scores, and unexplained moves. Zero fabricated forecasts.</p>
        </div>
        <div class="bc-tabs" role="tablist">
          <button type="button" class="${evState.view === 'upcoming' ? 'active' : ''}" data-evv="upcoming">Upcoming</button>
          <button type="button" class="${evState.view === 'new' ? 'active' : ''}" data-evv="new">New (${newSinceRows.length})</button>
          <button type="button" class="${evState.view === 'calendar' ? 'active' : ''}" data-evv="calendar">Calendar</button>
          <button type="button" class="${evState.view === 'list' ? 'active' : ''}" data-evv="list">All (${baseFiltered.length})</button>
          <button type="button" class="${evState.view === 'unexplained' ? 'active' : ''}" data-evv="unexplained">Unexplained (${unexplainedRows.length})</button>
        </div>
      </div>

      ${Cat?.renderSourceStrip ? Cat.renderSourceStrip() : ''}

      <div class="bc-kpis" style="margin-top:10px">
        <div class="bc-kpi"><small>Today / This Week</small><strong>${todayRows.length} / ${weekRows.length}</strong><span>${todayIso}</span></div>
        <div class="bc-kpi"><small>Next 30 Days</small><strong>${next30Rows.length}</strong><span>Confirmed &amp; ~estimated</span></div>
        <div class="bc-kpi"><small>Not in Feed (Est.)</small><strong class="${overdueRows.length ? 'bc-neg' : ''}">${overdueRows.length}</strong><span>Verify on exchange</span></div>
        <div class="bc-kpi"><small>Unexplained Moves</small><strong class="bc-neg">${unexplainedRows.length}</strong><span>|z| ≥ 2 &amp; Vol ≥ 2×</span></div>
      </div>

      <section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:6px">
          <div class="bc-controls" style="flex-wrap:wrap">
            <input class="bc-input ev-search-inp" id="evSearch" value="${BC.esc(evState.search)}" placeholder="Search symbol, event, label…">
            <select class="bc-select" id="evStatus" style="height:30px">
              <option value="all">All statuses</option>
              <option value="confirmed"${evState.statusFilter === 'confirmed' ? ' selected' : ''}>Confirmed</option>
              <option value="estimated"${evState.statusFilter === 'estimated' ? ' selected' : ''}>~Estimated</option>
              <option value="overdue"${evState.statusFilter === 'overdue' ? ' selected' : ''}>Overdue</option>
              <option value="rescheduled"${evState.statusFilter === 'rescheduled' ? ' selected' : ''}>Rescheduled</option>
              <option value="cancelled"${evState.statusFilter === 'cancelled' ? ' selected' : ''}>Cancelled</option>
            </select>
            <select class="bc-select" id="evLabel" style="height:30px">
              <option value="all">All reactions</option>
              ${['Reacted', 'Important but no reaction', 'Overdue', 'Upcoming', 'Routine'].map(l => `<option value="${BC.esc(l)}"${evState.labelFilter === l ? ' selected' : ''}>${BC.esc(l)}</option>`).join('')}
            </select>
            <button type="button" class="bc-btn sm ${evState.watchOnly ? 'active' : ''}" id="evWatch">★ Watchlist (${snap.watchlist.size})</button>
          </div>
          <span class="bc-panel-meta">${baseFiltered.length} matching</span>
        </div>
        <div class="smr-chip-row">
          ${[...CATS, 'Bulk / Block Deal'].filter(c => c === 'All' || (catCounts.get(c) || 0) > 0).map(c => `<button type="button" class="smr-chip ${evState.cat === c ? 'active' : ''}" data-evc="${BC.esc(c)}">${BC.esc(c)}${c !== 'All' ? ` (${catCounts.get(c) || 0})` : ''}</button>`).join('')}
        </div>
      </section>

      ${body}
    </div>`;

    host.querySelectorAll('[data-evv]').forEach(b => b.onclick = () => { evState.view = b.dataset.evv; evState.limit = 80; renderEvents(host); });
    host.querySelectorAll('[data-evc]').forEach(b => b.onclick = () => { evState.cat = b.dataset.evc; evState.limit = 80; renderEvents(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelectorAll('[data-ev-hub]').forEach(b => b.onclick = () => {
      if (b.dataset.evId) Cat?.requestOpen?.(b.dataset.evHub, b.dataset.evId, 'timeline');
      BC.openStock(b.dataset.evHub, { targetRoute: 'hub' });
    });
    host.querySelectorAll('[data-ev-day]').forEach(c => {
      const pick = e => { if (!e.target?.closest?.('button')) { evState.selectedDay = c.dataset.evDay; renderEvents(host); } };
      c.onclick = pick;
      if (c.getAttribute('role') === 'button') c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
    });
    host.querySelector('#evMonth')?.addEventListener('change', e => { evState.month = e.target.value; evState.selectedDay = ''; evState.userPickedMonth = true; renderEvents(host); });
    host.querySelector('#evStatus')?.addEventListener('change', e => { evState.statusFilter = e.target.value; evState.limit = 80; renderEvents(host); });
    host.querySelector('#evLabel')?.addEventListener('change', e => { evState.labelFilter = e.target.value; evState.limit = 80; renderEvents(host); });
    host.querySelector('#evWatch')?.addEventListener('click', () => { evState.watchOnly = !evState.watchOnly; renderEvents(host); });
    host.querySelector('#evMarkSeen')?.addEventListener('click', () => {
      const ok = Cat?.markVisitedNow?.();
      BC.toast(ok === false ? 'Storage full — visit timestamp not saved' : 'Marked all events seen', ok === false ? 'warn' : '');
      renderEvents(host);
    });
    host.querySelectorAll('[data-ev-more]').forEach(b => b.addEventListener('click', () => { evState.limit += 80; renderEvents(host); }));
    const sr = host.querySelector('#evSearch');
    if (sr) sr.oninput = () => {
      evState.search = sr.value;
      clearTimeout(sr._t);
      sr._t = setTimeout(() => {
        if (window.BCHub?.current() !== 'events') return;
        renderEvents(host);
        const n = host.querySelector('#evSearch');
        if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
      }, 160);
    };
  }

  /* ================= 2. Data Integrity & System Monitoring Centre (#datahealth) ================= */
  let dhCache = { loaded: false, loading: false, serverHealth: null, archiveHealth: null, picksHealth: null, productionQuality: null, listingDates: null, errors: [] };

  async function loadHealthFeeds(host) {
    if (dhCache.loading) return;
    dhCache.loading = true;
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
    try {
      const [sh, ah, ph, qa, ld] = await Promise.all([
        getJson('./nse-health.json', 'NSE feed diagnostic'),
        getJson('./alpha/reports/data_health.json', 'Research archive gates'),
        getJson('./data/daily_picks.json', 'Daily picks status'),
        getJson('./data/data-quality.json', 'Production data audit'),
        getJson('./data/listing-dates.json', 'Listing dates & ISIN map'),
      ]);
      dhCache = { loaded: true, loading: false, serverHealth: sh, archiveHealth: ah, picksHealth: ph, productionQuality: qa, listingDates: ld, errors: errs };
    } catch {
      dhCache.loading = false;
    }
    if (window.BCHub?.current() === 'datahealth') renderDataHealth(host);
  }

  let baselineRequested = false;
  function renderDataHealth(host) {
    BC.ensureLiveOverlays?.();
    if (!dhCache.loaded && !dhCache.loading) loadHealthFeeds(host);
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
    const qaNote = x => [
      ...(x?.notes || []),
      x?.impact ? `Impact: ${x.impact}` : '',
      x?.remedy ? `Remedy: ${x.remedy}` : '',
    ].filter(Boolean).map(note => BC.esc(note)).join(' · ');
    const phLabel = !ph ? 'Pending' : /ekdost/i.test(ph.provider || '') ? 'NSE EOD archive' : /nse/i.test(ph.provider || '') ? 'NSE bhavcopy' : String(ph.provider || 'Bhavcopy').slice(0, 20);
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
        <div class="bc-kpi"><small>Published Universe</small><strong>${snap.isDemo ? 'SAMPLE' : audit.symbols.toLocaleString('en-IN') + ' syms'}</strong><span>Last valid close: ${BC.esc(qa?.last_verified_close || snap.latest || '—')}</span></div>
        <div class="bc-kpi"><small>Local Bars Inspected</small><strong>${audit.totalBars > 0 ? audit.totalBars.toLocaleString('en-IN') : '0 cached'}</strong><span>Lazy-loaded on demand (≠ universe gap)</span></div>
        <div class="bc-kpi"><small>Daily Picker EOD</small><strong>${BC.esc(ph?.latest_session || '—')}</strong><span>${ph ? `${ph.eq_symbols || 0} EQ syms · ${BC.esc(dhCache.picksHealth?.data_status || '')}` : 'Unavailable'}</span></div>
        <div class="bc-kpi"><small>Archive Gates</small><strong class="${ah?.all_gates_passed ? 'bc-pos' : ''}">${ah ? (ah.all_gates_passed ? '7/7 PASSED' : 'FLAGGED') : 'PENDING'}</strong><span>${ah ? `Last ${BC.esc(ah.coverage?.last_verified_session || '—')}` : 'Loading…'}</span></div>
        <div class="bc-kpi"><small>Fundamentals (XBRL)</small><strong>${BC.esc(lmFn ? (shpDate !== '—' ? shpDate : lmFn.results_qe || 'LIVE') : (mc.date || '—'))}</strong><span>${lmFn ? `${lmFn.fund_count.toLocaleString('en-IN')} Q · ${lmFn.holdings_count.toLocaleString('en-IN')} SHP` : `${mcBaseCount} baseline cos`}</span></div>
      </div>

      ${Array.isArray(qa?.reconciliation) && qa.reconciliation.length ? `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Dataset Membership Reconciliation</h2><span class="bc-panel-meta">Related datasets use distinct rules — counts are not forced to match</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Dataset</th><th class="num">Count</th><th>Session</th><th>Membership Rule</th></tr></thead>
          <tbody>${qa.reconciliation.map(r => `<tr>
            <td><strong>${BC.esc(r.label)}</strong></td>
            <td class="num">${r.count != null ? Number(r.count).toLocaleString('en-IN') : '—'}${r.equity_count != null ? ` <span class="muted">(${r.equity_count.toLocaleString('en-IN')} EQ)</span>` : ''}</td>
            <td class="muted">${BC.esc(r.session || '—')}</td>
            <td class="muted" style="font-size:11.2px">${BC.esc(r.membership_rule || '')}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        ${qa.next_retry_note ? `<div class="bc-sub" style="margin-top:6px"><strong>Next automatic retry:</strong> ${BC.esc(qa.next_retry_note)}</div>` : ''}
      </section>` : ''}

      <div class="dh-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Active Browser Tape OHLCV Audit</h2><span class="bc-pill ${audit.ok ? 'pos' : 'neg'}">${audit.ok ? 'CLEAN' : 'ISSUES'}</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Check</th><th class="num">Result</th><th>Impact</th></tr></thead>
            <tbody>
              <tr><td>Invalid OHLCV (H&lt;L, ≤0, NaN)</td><td class="num ${audit.badOHLC.length ? 'bc-neg' : 'bc-pos'}">${audit.badOHLC.length}</td><td class="muted">${audit.badOHLC.length ? audit.badOHLC.slice(0, 5).map(x => BC.esc(x.symbol)).join(', ') : 'All bars valid'}</td></tr>
              <tr><td>Duplicate session dates</td><td class="num ${audit.duplicates.length ? 'bc-neg' : 'bc-pos'}">${audit.duplicates.length}</td><td class="muted">${audit.duplicates.length ? audit.duplicates.slice(0, 5).map(x => BC.esc(x.symbol)).join(', ') : 'Unique per symbol'}</td></tr>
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
              <tr><td>Events &amp; Catalysts Store</td><td>${qaBadge(qd.events_catalysts)}</td><td class="muted">${qd.events_catalysts ? `${(qd.events_catalysts.companies || 0).toLocaleString('en-IN')} cos · ${(qd.events_catalysts.events || 0).toLocaleString('en-IN')} events · ${qd.events_catalysts.reacted || 0} reacted · ${qd.events_catalysts.overdue || 0} est. overdue · ${qd.events_catalysts.unexplained_moves || 0} unexplained · ${qd.events_catalysts.delivery_symbols || 0} deliv syms (${BC.esc(qd.events_catalysts.rule_version || 'cat-v1')})` : '—'} ${qaNote(qd.events_catalysts)}</td></tr>
              <tr><td>Fundamentals (XBRL)</td><td>${lmFn ? '<span class="bc-pill pos">NSE XBRL</span>' : '<span class="bc-pill warn">Baseline only</span>'}</td><td class="muted">${lmFn ? `${lmFn.fund_count.toLocaleString('en-IN')} Q (${BC.esc(lmFn.results_qe || '—')}) · ${lmFn.holdings_count.toLocaleString('en-IN')} SHP (${BC.esc(shpDate)}) · ${lmFn.pledge_count.toLocaleString('en-IN')} pledge · Filed ${BC.esc(lmFn.latest_filed || '—')}` : 'Company baseline snapshot fallback'}</td></tr>
              <tr><td>Ratios Baseline</td><td><span class="bc-pill ${mcObjCount ? 'info' : ''}">${mcObjCount ? `Baseline ${BC.esc(mc.date || '—')}` : 'Loading…'}</span></td><td class="muted">${mcObjCount ? `${mcBaseCount} cos · ROE/ROCE/D/E/P/B/MCap (not in quarterly XBRL)` : 'Hydrating baseline ratios snapshot (or NSE XBRL fallback)'}</td></tr>
              <tr><td>Historical Research Archive</td><td>${ah ? `<span class="bc-pill ${ah.all_gates_passed ? 'pos' : 'neg'}">Verified Archive</span>` : '<span class="bc-pill">Loading</span>'}</td><td class="muted">${ah ? `${ah.coverage?.total_sessions} sessions · ${ah.coverage?.isin_coverage_post2012_pct}% ISIN · Last ${BC.esc(ah.coverage?.last_verified_session || '—')}` : '—'}</td></tr>
              <tr><td>NSE Feed Diagnostic</td><td>${sh ? `<span class="bc-pill info">${BC.esc(sh.status || 'Checked')}</span>` : '<span class="bc-pill">See logs</span>'}</td><td class="muted">${BC.esc(fmtTs(sh?.checked_at || sh?.updated) !== '—' ? fmtTs(sh?.checked_at || sh?.updated) : 'Scheduled build job')}</td></tr>
              <tr><td>Production data audit</td><td>${qaBadge(qa)}</td><td class="muted">${qa ? qa.healthy + ' healthy · ' + qa.partial + ' partial · ' + qa.stale + ' stale · ' + qa.unavailable + ' unavailable · checked ' + BC.esc(fmtTs(qa.checked_at_utc)) : 'Manifest unavailable'}</td></tr>
              <tr><td>Quarterly XBRL &amp; FII/DII ownership</td><td>${qaBadge(qd.fundamentals)}</td><td class="muted">${qd.fundamentals && qd.fundamentals.status !== 'unavailable' ? (qd.fundamentals.results_symbols ?? '—') + ' results symbols (' + BC.esc(qd.fundamentals.results_as_of || '—') + ') · ' + (qd.fundamentals.ownership_symbols ?? '—') + ' ownership symbols (' + BC.esc(qd.fundamentals.ownership_as_of || '—') + ') · ' + (qd.fundamentals.quarterly_records ?? '—') + ' quarter rows across ' + (qd.fundamentals.quarterly_periods ?? '—') + ' periods · ownership history ' + (qd.fundamentals.ownership_periods ?? '—') + ' periods · filed ' + BC.esc(qd.fundamentals.latest_filed || '—') : '—'} ${qaNote(qd.fundamentals)}</td></tr>
              <tr><td>Concalls &amp; notes</td><td>${qaBadge(qd.concalls)}</td><td class="muted">${qd.concalls ? `${qd.concalls.companies} companies · ${qd.concalls.call_items} calls · ${qd.concalls.published_summary_links ?? '—'} linked · ${qd.concalls.unlinked_call_items ?? qd.concalls.pending ?? 0} unlinked · AI ${BC.esc(qd.concalls.ai_status || '—')}` : '—'} ${qaNote(qd.concalls)}</td></tr>
              <tr><td>Bulk / block disclosures</td><td>${qaBadge(qd.deals)}</td><td class="muted">${qd.deals && qd.deals.status !== 'unavailable' ? (qd.deals.count ?? '—') + ' disclosed deals · NSE ' + BC.esc(qd.deals.nse_status || '—') + ' · BSE ' + BC.esc(qd.deals.bse_status || '—') : '—'} ${qaNote(qd.deals)}</td></tr>
              <tr><td>Daily FII / DII cash activity</td><td>${qaBadge(qd.institutional_flows)}</td><td class="muted">${qd.institutional_flows && qd.institutional_flows.status !== 'unavailable' ? 'Latest ' + BC.esc(qd.institutional_flows.latest_date || '—') + ' · FII net ₹' + (qd.institutional_flows.fii_net_cr ?? '—') + ' cr · DII net ₹' + (qd.institutional_flows.dii_net_cr ?? '—') + ' cr · ' + (qd.institutional_flows.sessions ?? '—') + ' sessions' : '—'} ${qaNote(qd.institutional_flows)}</td></tr>
              <tr><td>Corporate actions</td><td>${qaBadge(qd.corporate_actions)}</td><td class="muted">${qd.corporate_actions && qd.corporate_actions.status !== 'unavailable' ? (qd.corporate_actions.received ?? '—') + ' received · ' + (qd.corporate_actions.applied ?? '—') + ' applied · ' + (qd.corporate_actions.unresolved ?? '—') + ' unresolved' : '—'} ${qaNote(qd.corporate_actions)}</td></tr>
              <tr><td>Scanner / Breadth / Groups</td><td>${qaBadge(qd.scanner)}</td><td class="muted">${qd.scanner ? qd.scanner.symbols + ' scanner symbols · ' + (qd.breadth?.sessions || 0) + ' breadth sessions · ' + (qd.groups_rrg_matrix?.matrix_symbols || 0) + ' Matrix stocks' : '—'}</td></tr>
              <tr><td>Point-in-time universe</td><td>${qaBadge(qd.point_in_time_universe)}</td><td class="muted">${qd.point_in_time_universe && qd.point_in_time_universe.status !== 'unavailable' ? (qd.point_in_time_universe.sessions ?? '—') + ' archived sessions · ' + (qd.point_in_time_universe.coverage_pct ?? '—') + '% coverage' : '—'} ${qaNote(qd.point_in_time_universe)}</td></tr>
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

      ${(() => {
        const dh = typeof window !== 'undefined' && window.BCDataHealth?.auditIntegrity
          ? window.BCDataHealth.auditIntegrity({
              snap,
              mc,
              liveFundamentals: BC.getLiveFundamentals?.(),
              liveEvents: BC.getLiveEvents?.(),
              liveDeals: { rows: BC.getAllDeals?.() || [] },
              listingDates: dhCache.listingDates,
              now: new Date(),
            })
          : null;
        if (!dh) return '';
        const fClass = dh.freshness.status === 'FRESH' ? 'bc-pos' : dh.freshness.status === 'DELAYED' ? 'bc-warn' : 'bc-neg';
        const c = dh.counts;
        const p = dh.coveragePct;
        return `<section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Deep Financial Integrity, IST Calendar &amp; Statement Audit</h2>
            <span class="bc-panel-meta">${BC.esc(dh.auditedAtIst)} · Expected EOD: ${BC.esc(dh.freshness.expectedSession)}</span>
          </div>
          <div class="bc-kpis">
            <div class="bc-kpi"><small>IST EOD Freshness</small><strong class="${fClass}">${BC.esc(dh.freshness.status)}</strong><span>${BC.esc(dh.freshness.reason)}</span></div>
            <div class="bc-kpi"><small>8Q TTM Coverage</small><strong>${p.ttmReady ?? '—'}%</strong><span>${c.ttmReadyCount}/${c.activeSymbols} active ready · ${c.missingQuartersCount} missing</span></div>
            <div class="bc-kpi"><small>Ownership &amp; ISIN</small><strong>${p.ownership ?? '—'}% / ${p.isin ?? '—'}%</strong><span>${c.ownCovered} SHP · ${c.uniqueIsins} unique ISINs</span></div>
            <div class="bc-kpi"><small>Basis &amp; P&amp;L Checks</small><strong class="${c.mixedBasisCount + c.inconsistentStatements > 0 ? 'bc-warn' : 'bc-pos'}">${c.mixedBasisCount} / ${c.inconsistentStatements}</strong><span>mixed basis / P&amp;L discrepancy</span></div>
            <div class="bc-kpi"><small>Unresolved Actions</small><strong class="${c.unresolvedCorpActions + c.unverifiedBridge > 0 ? 'bc-neg' : 'bc-pos'}">${c.unresolvedCorpActions + c.unverifiedBridge}</strong><span>${c.unresolvedCorpActions} corp · ${c.unverifiedBridge} bridge</span></div>
          </div>
          ${(dh.criticalIssues.length || dh.samples.sampleMixed.length || dh.samples.sampleInconsistent.length) ? `
            <div class="bc-note" style="margin-top:10px">
              ${dh.criticalIssues.length ? `<div><strong>Critical alerts:</strong> ${BC.esc(dh.criticalIssues.join('; '))}</div>` : ''}
              ${dh.samples.sampleMixed.length ? `<div><strong>Mixed Standalone/Consolidated samples:</strong> ${BC.esc(dh.samples.sampleMixed.join(', '))}</div>` : ''}
              ${dh.samples.sampleInconsistent.length ? `<div><strong>P&amp;L identity flags:</strong> ${dh.samples.sampleInconsistent.map(x => `${BC.esc(x.symbol)} (${BC.esc(x.issues[0] || '')})`).join(' · ')}</div>` : ''}
            </div>` : ''}
          <div class="bc-sub" style="margin-top:8px">Safeguards enforced: negative-base % growth blocked (labeled turnaround/loss-widened), missing values kept null/Unavailable, and stale EOD sessions suppressed from active breakout rankings.</div>
        </section>`;
      })()}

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
