/* Personal swing workspace. User plans and alert state stay in this browser. */
(() => {
  'use strict';
  const { BC, T1Board: board } = window;
  const key = 't1-swing-board-v1';
  const esc = v => BC.esc(String(v ?? ''));
  const money = n => Number.isFinite(n) ? '₹' + BC.fmt(n, 2) : '—';
  const pct = n => Number.isFinite(n) ? BC.fmt(n, 2) + '%' : 'Unknown';
  const empty = s => `<div class="sd-empty">${esc(s)}</div>`;
  const field = (id, label, value, min, max, step = 'any', type = 'number') =>
    `<label>${esc(label)}<input class="bc-input" required type="${type}" name="${id}" value="${esc(value)}" min="${min}" max="${max}" step="${step}"></label>`;
  const symbolLink = s => `<button class="bc-link-sym" data-sd-stock="${esc(s)}">${esc(s)}</button>`;
  const tabs = { evening: 'Evening · 15 min', morning: 'Morning · 5 min', live: 'Monitor', review: 'Review' };
  const fields = { readyPct: 'Ready distance %', maxPct: 'Max above pivot %', heatPct: 'Portfolio heat limit %',
    holdMinutes: 'Hold time in minutes', volume: 'Close volume multiple', reviewDays: 'Review after days held' };
  let host, report, book, plans, picks, state, tab, list = 'focus', expanded = false;
  let notify = false, privateFeed = false, feedError = '', quotes = {}, loading = false;
  let events, eventsLoading = false;
  let analytics = null, journalError = '', storageError = false;
  const visible = () => host?.isConnected && window.BCHub?.current() === 'today';
  const bySymbol = s => report.rows.find(x => x.symbol === s);
  const tracked = r => r.planned || r.held || r.watch;
  const watchers = r => r.alerts || r.held;
  const quote = symbol => privateFeed ? quotes[symbol] :
    (window.BCLive?.getConfig().enabled ? window.BCLive.getQuote(symbol) : null);
  const pill = r => `<span class="sd-stage ${['Expired','Check data','Failed','Extended'].includes(r.stage) ? 'bad' :
    ['Triggered','Ready'].includes(r.stage) ? 'good' : ''}">${esc(r.stage)}</span>`;

  function save() {
    const all = BC.readStore(key, {}) || {};
    all[book.id] = state;
    storageError = !BC.writeStore(key, all);
  }

  function refresh(persist = true) {
    const snap = BC.snapshot();
    if (!snap.isDemo && !events && !eventsLoading) {
      eventsLoading = true;
      // The production adapter loads the filings independently from the much larger fundamentals archive.
      const fetchEvents = window.__t1GetLiveEvents || (async () => {
        const response = await fetch('./data/live-events.json', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw Error('Unavailable');
        return response.json();
      });
      Promise.resolve(BC.getLiveEvents() || fetchEvents()).then(data => {
        if (Array.isArray(data?.events)) { events = data; refresh(); }
      }).catch(() => {}).finally(() => { eventsLoading = false; });
    }
    const nextBook = BC.getModule('portfolio').getActivePortfolio();
    if (book && book.id !== nextBook.id) { analytics = null; notify = false; }
    book = nextBook;
    const stored = BC.readStore(key, {}) || {};
    state = stored[book.id] || {};
    state.log ||= [];
    state.sessions ||= [];
    state.ticks ||= {};
    try { plans = snap.isDemo ? [] : window.swingUI.readPlans().filter(p => !p.bookId || p.bookId === book.id); }
    catch { plans = []; storageError = true; }
    const bo = visible() ? window.BCThreeBO?.read(snap, host, 'today', refresh) : null;
    const previous = state.sessions.findLast(s => s.session < snap.latest);
    report = board.makeReport({ snap, book, plans, picks, groups: window.BCGroupsServer,
      bo: bo?.bySymbol, events: events || BC.getLiveEvents(), prefs: state.prefs, previous });
    report.boStatus = bo?.message || '';
    if (persist && visible() && !document.hidden && report.current && (!bo || bo.bySymbol || bo.error)) {
      const next = board.checkpoint(report, previous);
      if (JSON.stringify(next) !== JSON.stringify(state.sessions.at(-1))) {
        state.sessions = [...state.sessions.filter(s => s.session < report.session).slice(-19), next];
        save();
      }
    }
    if (snap.isDemo) {
      report.risk.positions = [];
      report.rows = [];
    }
    if (persist) evaluate();
    paint();
  }

  function evaluate() {
    if (!report) return;
    const now = Date.now();
    if (report.expected !== Swing.expected(new Date(now)) || board.day(now) !== board.day(Date.parse(report.asOf))) {
      refresh(); return;
    }
    if (!report.current || !board.marketOpen(now)) return;
    const before = JSON.stringify(state.ticks);
    if (state.tickDay !== board.day(now)) {
      state.tickDay = board.day(now);
      state.ticks = {};
    }
    for (const r of report.rows.filter(watchers)) {
      const q = quote(r.symbol);
      if (!board.quoteStatus(q, now).valid) continue;
      const hit = board.observe(report, r, q, state.ticks, now);
      if (!hit) continue;
      state.log = [hit, ...state.log].slice(0, 100);
      if (notify && window.Notification?.permission === 'granted') {
        try {
          new Notification('T1 · ' + hit.symbol, { tag: hit.symbol + hit.event,
            body: hit.event + ' · ' + money(hit.price) + ' · ' + hit.source + ' · ' + hit.time.slice(11, 16) + ' IST' });
        } catch { notify = false; }
      }
    }
    if (before !== JSON.stringify(state.ticks)) save();
  }

  function attention() {
    const items = [];
    const add = (symbol, text) => items.push(`<div>${symbolLink(symbol)}<span>${esc(text)}</span></div>`);
    for (const p of report.risk.positions) {
      if (p.issues.length) add(p.symbol, p.issues.join(' · '));
      else if (p.mark <= p.stop * 1.01) add(p.symbol, 'Within 1% of stop ' + money(p.stop));
      else if (p.target && p.mark >= p.target) add(p.symbol, 'Target reached at close');
      else if (p.weak) add(p.symbol, 'Below the 20-day average · review exit plan');
      else if (p.days >= report.config.reviewDays) add(p.symbol, p.days + ' calendar days held · review time limit');
    }
    for (const r of report.rows.filter(tracked)) {
      if (r.results) add(r.symbol, 'Results or earnings event · ' + r.results);
      if (r.planned && ['Failed','Extended','Expired','Check data'].includes(r.stage)) add(r.symbol, r.reason);
      if (r.planned && r.alerts && r.check?.verdict !== 'Within limits') add(r.symbol, r.check?.verdict || 'Check levels');
    }
    return items;
  }

  function table(rows) {
    if (!rows.length) return empty(list === 'watch' ? 'Star a stock in Radar or save a plan to track it here.' :
      'No matching setups in this view. Open Radar to review the full universe.');
    const groups = window.BCGroupsServer;
    const closes = groups?.latest === report.session ? groups?.sparks : null;
    return `<div class="sd-rows">
      <div class="sd-row sd-cols"><span>Stock / setup</span><span>Stage</span><span>Close</span><span>Entry</span><span>Stop</span><span>RS</span><span>Decision</span></div>
      ${rows.map(r => `<div class="sd-row">
        <div>${symbolLink(r.symbol)}<small>${esc(r.setup)}${r.held ? ' · Held' : ''}${r.planned ? ' · Plan' : ''}</small></div>
        <div>${pill(r)}<small>${r.results ? 'Event ' + esc(r.results) : r.planned ? 'Until ' + esc(r.until) : r.gap == null ? '—' : BC.fmtSigned(r.gap, 1, '%') + ' vs entry'}</small></div>
        <div><i>Close</i>${money(r.close)}${closes?.[r.symbol] ? `<span class="sd-spark">${BC.sparkSVG(closes[r.symbol],66,19)}</span>` : ''}</div>
        <div><i>Entry</i>${money(r.pivot)}</div>
        <div><i>Stop</i>${money(r.stop)}</div>
        <div><i>RS</i>${esc(r.rs ?? '—')}</div>
        <div class="sd-actions"><button class="bc-btn sm" data-sd-plan="${esc(r.symbol)}">${r.planned ? 'Edit' : 'Plan'}</button>
        <button class="sd-star" aria-label="${r.watch ? 'Unstar' : 'Star'} ${esc(r.symbol)}" aria-pressed="${r.watch}" data-sd-watch="${esc(r.symbol)}">${r.watch ? '★' : '☆'}</button></div>
      </div>`).join('')}
    </div>`;
  }

  function evening() {
    const watch = report.rows.filter(tracked);
    const rows = list === 'focus' ? report.shortlist.map(bySymbol) : list === 'watch' ? watch : report.rows;
    return `<div class="sd-section"><div class="sd-flex">
      <div class="sd-switch">
        ${[['focus','Shortlist',report.shortlist.length],['watch','My list',watch.length],['all','All',report.rows.length]].map(
          ([value,label,n]) => `<button data-sd-list="${value}" aria-pressed="${value === list}">${label} ${n}</button>`).join('')}
      </div>
      <div class="sd-actions"><button class="bc-btn sm" data-sd-act="shortlist">Swing shortlist</button>
      <button class="bc-btn sm" data-sd-route="radar">Open Radar →</button></div></div>
      ${table(expanded ? rows : rows.slice(0, list === 'focus' ? 5 : 10))}
      ${rows.length > (list === 'focus' ? 5 : 10) ? `<button class="sd-more" data-sd-act="expand">${expanded ? 'Show fewer' : 'See all ' + rows.length}</button>` : ''}
      <p class="sd-meta">${list === 'focus' ? 'Ranked by stage, RS and pivot distance. Skips holdings, plans and known results in the next seven days. ' : ''}${esc(report.boStatus)} Prices and stages use the close. Review levels before saving.</p>
    </div>`;
  }

  function morning() {
    const events = report.rows.filter(tracked).flatMap(r => r.news.map(e => ({...e, symbol: r.symbol})));
    const changes = report.changes.slice().sort((a,b) => Number(!!(bySymbol(b.symbol)?.watch)) - Number(!!(bySymbol(a.symbol)?.watch)));
    const summary = report.previous ? `Changes since ${esc(report.previous)}` : 'Session changes';
    return `<div class="sd-section">
      <h3>${summary}</h3>
      ${changes.length ? `<div class="sd-scroll sd-lines">${changes.map(c => `<div>${symbolLink(c.symbol)}<span>${esc(c.from)} → <b>${esc(c.to)}</b></span></div>`).join('')}</div>` :
        empty(report.previous ? 'No stage changes detected.' : 'Changes appear after your second synced session.')}
      <h3>Filings &amp; events <small>Since the EOD date through the next 7 days</small></h3>
      ${events.length ? `<div class="sd-scroll sd-lines">${events.map(e => `<div>${symbolLink(e.symbol)}<span>${esc(e.date)} · ${esc(e.title)} · ${esc(e.summary)}</span></div>`).join('')}</div>` :
        empty(report.eventFresh ? 'No matching items in the loaded feed.' : 'Event coverage is unavailable or stale. Check exchange announcements.')}
      <h3>Saved plans</h3>${table(report.rows.filter(r => r.planned))}
    </div>`;
  }

  function liveRows() {
    const rows = report.rows.filter(watchers);
    return `<div class="sd-lines">${rows.map(r => {
      const q = quote(r.symbol), status = board.quoteStatus(q);
      return `<div>${symbolLink(r.symbol)}<span>${status.valid ? money(q.price) : 'Paused'} · ${esc(status.label)}
        ${r.alerts ? ' · Entry ' + money(r.pivot) + ' to ' + money(r.limit) : ''}
        ${r.held ? ' · Held' : ''}</span></div>`;
    }).join('') || empty('Save an eligible plan or add a holding to start monitoring.')}</div>
    <p class="sd-meta">${esc(feedError)} ${privateFeed ? 'Private companion · 90s maximum age' : 'Delayed overlay · 6 min maximum age'}. Observed prices only. Time-in-range checks use consecutive samples. Volume confirmation uses completed daily bars.</p>
    <h3>Recent alerts</h3>
    <div class="sd-lines sd-scroll">${state.log.map(a => `<div>${symbolLink(a.symbol)}<span>${esc(a.event)} · ${money(a.price)} <small>${esc(a.time.replace('T',' '))} IST · ${esc(a.source)}</small></span></div>`).join('') || empty('No recorded alerts yet.')}</div>`;
  }

  function live() {
    return `<div class="sd-section">
      <div class="sd-flex"><h3>Plans &amp; holdings</h3>
      <div class="sd-actions">
        <button class="bc-btn sm" data-sd-act="notify">${notify ? 'Mute' : 'Enable'} browser alerts</button>
        <button class="bc-btn sm" data-sd-act="feed">${privateFeed ? 'Disconnect' : 'Connect'} local feed</button>
      </div></div>
      <p class="sd-meta">Keep T1 running for browser alerts. For monitoring with the tab closed, use the private companion. No orders are sent.</p>
      <div id="sdLive">${liveRows()}</div>
    </div>`;
  }

  function review() {
    const a = analytics;
    const history = state.sessions.slice().reverse();
    return `<div class="sd-section">
      <div class="sd-flex"><h3>Planned trades vs broker fills</h3>
        <button class="bc-btn sm" data-sd-act="journal">Import in Journal →</button></div>
      ${a ? `<p class="sd-meta">${a.matched} matched · ${a.unmatched} unmatched · ${a.chased} above max entry · ${a.open} open · ${a.incomplete} incomplete</p>
        ${a.groups.length ? `<div class="sd-lines">${a.groups.map(g => `<div><b>${esc(g.setup)}</b><span>${g.n} trades · ${pct(g.win)} wins · ${BC.fmt(g.avgR,2)}R average · ${money(g.net)} net · ${pct(g.entryDrift)} entry drift</span></div>`).join('')}</div>` :
          empty('No matching closed delivery trades. Import your complete equity tradebook in Journal.')}` : empty(journalError || 'Reading local journal…')}
      <p class="sd-meta">Matches the latest prior plan with the same symbol and quantity. Net of estimated fees. R uses initial planned risk. Check matches against your contract notes.</p>
      ${(() => {
        const JI = window.BCJournalIntel;
        if (!JI?.analyzePerformance) return '';
        const snapNow = BC.snapshot();
        const storeCap = Number(book?.capital) || 500000;
        const closedSrc = analytics?.trades || (BC.getModule('portfolio')?.getActivePortfolio?.()?.closed || []);
        const perf = JI.analyzePerformance({
          closedTrades: closedSrc,
          plans,
          capital: storeCap,
          seriesFn: sym => snapNow.series(sym),
          metricsMap: snapNow.metricsMap,
        });
        if (!perf.count) return '';
        return `<div class="sd-attention" style="margin:10px 0">
          <h3>Performance &amp; Mistakes (${perf.count} trades · ${perf.metrics.expectancyR ?? '—'}R exp · ${perf.metrics.profitFactor ?? '—'} PF)</h3>
          <div class="sd-lines">
            ${perf.mistakes.slice(0, 3).map(m => `<div><b>${esc(m.label)}</b><span>${m.count}× · ~${money(m.estCostRs)} (${m.trades.slice(0, 3).map(t => esc(t.symbol)).join(', ')})</span></div>`).join('') || '<div><b>Mistake Audit</b><span>Zero recurring discipline violations triggered</span></div>'}
          </div>
          <button class="bc-btn sm" style="margin-top:6px" data-sd-route="portfolio">Open Full Journal &amp; Decision Ledger →</button>
        </div>`;
      })()}
      <h3>Decision history</h3>
      <div class="sd-scroll sd-lines">${plans.slice(-60).reverse().map(p => `<div>${symbolLink(p.symbol)}<span>${esc(p.saved)} · ${p.pass ? 'Pass' : 'Planned ' + money(+p.entry)} · ${esc(p.setup || p.kind || '')}
        ${p.pass && p.reference > 0 && bySymbol(p.symbol)?.close && report.session > p.date ?
          ' · Close since pass ' + BC.fmtSigned(100 * (bySymbol(p.symbol).close / p.reference - 1), 2, '%') : ''}
        <small>${esc(history.filter(s => s.session >= p.date).map(s => {
          const r = s.rows.find(r => r.symbol === p.symbol);
          return r ? s.session.slice(5) + ' ' + r.stage : '';
        }).filter(Boolean).join(' · '))}</small></span></div>`).join('') || empty('No plans or passes yet.')}</div>
    </div>`;
  }

  function paint() {
    if (!visible()) return;
    const alerts = attention(), risk = report.risk;
    const source = report.current ? 'EOD · ' + report.session : 'Sync required';
    const hour = Number(board.ist(Date.now()).slice(11, 13));
    tab ||= board.marketOpen(Date.now()) ? 'live' : (hour >= 5 && hour < 10) ? 'morning' : 'evening';
    const badge = report.current && board.marketOpen(Date.now()) ? 'Market hours' : source;
    const todayCount = state.log.filter(a => a.time.startsWith(board.day(Date.now()))).length;
    host.innerHTML = `<section class="sd-panel" aria-label="Swing desk">
      <div class="sd-head sd-flex"><div><h2>Swing desk</h2><small>${esc(book.name)} · ${esc(badge)}</small></div>
        <div class="sd-actions"><button class="bc-btn sm" data-sd-act="settings">Rules</button>
        <button class="bc-btn sm" data-sd-act="export" ${report.current ? '' : 'disabled'}>Export for MCP</button></div>
      </div>
      <div class="sd-metrics">
        <div><small>Market</small><b class="${!report.current || !report.regime ? '' : (report.regime === 'Weak' || report.adaptiveState === 'High-volatility instability' || report.exposureCapPct === 0 ? 'bc-neg' : (report.regime === 'Strong' || report.regime === 'EarlyRecovery' ? 'bc-pos' : 'bc-warn-txt'))}">${esc(report.current && report.regime ? (report.exposureCapPct != null ? `${report.regime} · Cap ${report.exposureCapPct}%` : report.regime) : '—')}</b></div>
        <button data-sd-route="portfolio"><small>Open risk →</small><b class="${risk.pct === null || risk.pct > report.config.heatPct ? 'bc-neg' : ''}">${pct(risk.pct)}</b></button>
        <button data-sd-tab="morning"><small>Changes</small><b>${report.previous && report.current ? report.changes.length : '—'}</b></button>
        <button data-sd-tab="live"><small>Alerts today</small><b id="sdAlertCount">${todayCount}</b></button>
      </div>
      ${storageError ? '<p class="sd-warn">Browser storage unavailable. Changes may not persist.</p>' : ''}
      ${!report.current ? `<p class="sd-warn">Monitoring paused. Sync the ${esc(report.expected)} NSE close to use this desk. Sample prices are excluded.</p>` : ''}
      ${report.current && !report.eventFresh ? '<p class="sd-warn">Event feed unavailable or older than 36 hours. Verify results dates separately.</p>' : ''}
      ${report.current && report.regime === 'Weak' ? '<p class="sd-warn">Weak market. New shortlists are paused. Existing plans and holdings remain visible.</p>' : ''}
      ${alerts.length ? `<div class="sd-attention"><h3>Needs attention · ${alerts.length}</h3><div class="sd-lines sd-scroll">${alerts.join('')}</div></div>` : ''}
      <div class="sd-tabs">${Object.entries(tabs).map(([id, label]) => `<button data-sd-tab="${id}" aria-pressed="${id === tab}">${label}</button>`).join('')}</div>
      <div class="sd-grid">
        <div>${({ evening, morning, live, review })[tab]()}</div>
        <aside class="sd-section">
          <div class="sd-flex"><h3>Rising sectors</h3><button class="sd-more" data-sd-route="groups">Groups →</button></div>
          <p class="sd-meta">Rank change over five sessions</p>
          ${report.current && report.sectors.length ? report.sectors.slice(0, 4).map(s => `<div class="sd-sector">
            <div class="sd-flex"><b>${esc(s.name)}</b><span>${esc(s.rank + s.move)} → <b>${esc(s.rank)}</b></span></div>
            <div>${s.leaders.map(symbolLink).join(' ') || '<small>No shortlist matches</small>'}</div>
          </div>`).join('') : empty('No matching sector rankings for this close.')}
          <div class="sd-foot">${risk.positions.length} holdings · ${report.rows.filter(r => r.planned).length} saved plans<br>${money(risk.known)} to known stops${risk.missing ? ' · ' + risk.missing + ' unresolved' : ''}</div>
        </aside>
      </div>
    </section>`;
  }

  function dialog(title, body, submit, saveLabel = 'Save') {
    const el = document.createElement('dialog');
    el.className = 'sd-dialog';
    el.setAttribute('aria-label', title);
    el.innerHTML = `<form><h2>${esc(title)}</h2>${body}<div class="sd-error" role="alert"></div>
      <div class="sd-actions"><button type="button" class="bc-btn" data-cancel>Cancel</button>
      <button type="submit" class="bc-btn primary">${esc(saveLabel)}</button></div></form>`;
    document.body.append(el);
    el.onclose = () => el.remove();
    el.querySelector('[data-cancel]').onclick = () => el.close();
    const form = el.querySelector('form');
    form.onsubmit = e => {
      e.preventDefault();
      try { submit(Object.fromEntries(new FormData(form))); el.close(); }
      catch (err) { el.querySelector('.sd-error').textContent = err.message; }
    };
    el.showModal();
    return form;
  }

  function editPlan(row) {
    if (!report.current || !row.close) return BC.toast('Sync an eligible NSE close first.', 'warn');
    const date = report.session, bookId = book.id, today = board.day(Date.now());
    const until = row.until && row.until > today ? row.until : board.shift(today, 7);
    const max = board.shift(today, 60);
    const record = (v, pass) => {
      if (board.day(Date.now()) !== today || Swing.fresh(date) || bookId !== book.id ||
          date !== BC.snapshot().latest) throw Error('Session or portfolio changed. Reopen the plan.');
      const known = { VCP: 'vcp', 'First pullback': 'pull', '3BO Pro': 'bo3', 'Tight base': 'ready' };
      const check = board.preview(report.risk, +v.limit, +v.stop, +v.qty, report.config);
      if (!pass && (!check || !(+v.entry > +v.stop && +v.limit >= +v.entry))) {
        throw Error('Use a stop below entry and a maximum at or above entry.');
      }
      window.swingUI.appendPlan({ symbol: row.symbol, setup: row.setup, kind: known[row.setup] || 'other',
        regime: report.regime || 'Unknown', reference: row.close, bookId, date, pass, until: v.until, qty: pass ? 0 : +v.qty,
        entry: +v.entry, stop: +v.stop, limit: +v.limit, loss: pass ? 0 : check.loss,
        capital: report.risk.capital, note: v.note, held: '', avg: '' });
      try {
        window.BCJournalIntel?.recordCandidateSnapshot?.({
          symbol: row.symbol, date, price: row.close, pivot: +v.entry || row.pivot, stop: +v.stop || row.stop,
          limit: +v.limit || row.limit, rs: row.rs, marketRegime: report.regime || 'Unknown',
          sectorRank: row.sector?.rank ?? null, setupStage: row.stage,
          category: pass ? 'Deliberately skipped' : 'Planned but did not enter',
          reason: v.note || row.reason || '',
        });
      } catch {}
      list = 'watch';
      refresh();
      BC.toast(pass ? 'Pass logged locally' : 'Plan saved locally · no order placed');
    };
    const last = plans.findLast(p => p.symbol === row.symbol);
    const form = dialog(row.symbol + ' · ' + row.setup, `
      <p class="sd-meta">Close ${money(row.close)} · ${esc(row.reason)}${row.results ? ' · Results ' + esc(row.results) : ''}</p>
      <div class="sd-fields">
      ${field('entry','Planned entry ₹',row.pivot || '',0.01,1e8)}
      ${field('limit','Maximum entry ₹',row.limit || '',0.01,1e8)}
      ${field('stop','Stop ₹',row.stop || '',0.01,1e8)}
      ${field('qty','Shares',row.qty || '',1,1e8,1)}
      ${field('until','Valid through',until,today,max,1,'date')}
      <label>Reason<input class="bc-input" name="note" maxlength="1600" value="${esc(last?.note)}" placeholder="What would invalidate it?"></label></div>
      <div class="sd-actions sd-qty"><span>Size by risk</span>
        ${[0.25,0.5,1].map(n => `<button type="button" class="bc-btn sm" data-budget="${n}">${n}%</button>`).join('')}</div>
      <output aria-live="polite"></output>
      <p class="sd-meta">Uses ${money(report.risk.capital)} capital from Portfolio. Verify your capital before sizing. At maximum entry, including estimated charges. Other unfilled plans are excluded. Gaps can increase losses. Alerts only, no orders.</p>
      <button type="button" class="sd-more" data-pass>Log pass instead</button>`, v => record(v, false), 'Save plan');
    form.querySelector('[data-pass]').onclick = () => {
      try { record(Object.fromEntries(new FormData(form)), true); form.closest('dialog').close(); }
      catch (err) { form.querySelector('.sd-error').textContent = err.message; }
    };
    form.querySelectorAll('[data-budget]').forEach(b => b.onclick = () => {
      const v = Object.fromEntries(new FormData(form));
      const qty = board.budgetSize(report.risk, +v.limit, +v.stop, +b.dataset.budget, report.config);
      form.elements.qty.value = qty || '';
      form.oninput();
      if (!qty) form.querySelector('output').textContent = 'Cannot size. Check portfolio risk, remaining capital, levels and heat limit.';
    });
    form.oninput = () => {
      const v = Object.fromEntries(new FormData(form));
      const check = board.preview(report.risk, +v.limit, +v.stop, +v.qty, report.config);
      const peers = row.sector && report.rows.filter(r => r.held && r.sector?.name === row.sector.name);
      form.querySelector('output').textContent = check && +v.entry > +v.stop && +v.entry <= +v.limit ?
        `${check.verdict} · Risk ${money(check.loss)} · Heat ${pct(report.risk.pct)} → ${pct(check.after)} · Capital ${money(check.cost)}` +
        (peers?.length ? ' · Same sector held ' + peers.map(p => p.symbol).join(', ') : '') :
        'Enter quantity and check levels for a risk preview.';
    };
    form.oninput();
  }

  function editRules() {
    dialog('Swing desk rules', `<div class="sd-fields">${Object.entries(fields).map(([k, name]) =>
      field(k, name, report.config[k], ...board.ranges[k], k === 'holdMinutes' ? 1 : 'any')).join('')}</div>
      <p class="sd-meta">Personal review thresholds. Saved entry limits stay fixed. Close volume uses the prior 20 sessions. Rules apply to this portfolio.</p>`,
    v => {
      state.prefs = board.settings(Object.fromEntries(Object.keys(fields).map(k => [k, +v[k]])));
      save();
      if (storageError) throw Error('Storage is full. Export a backup before retrying.');
      refresh();
    }, 'Save rules');
  }

  async function readJournal() {
    const id = book.id;
    try {
      const fills = await window.swingUI.readFills();
      if (id !== book.id) return;
      analytics = board.reconcile(Tradebook.cycles(fills), plans);
      journalError = '';
    } catch { analytics = null; journalError = 'Local broker fills unavailable.'; }
    if (tab === 'review') paint();
  }

  async function privateQuotes() {
    if (loading || !privateFeed) return;
    loading = true;
    try {
      const r = await fetch('http://127.0.0.1:8844/quotes', {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(4000)
      });
      const data = await r.json();
      if (!r.ok || data?.schema !== 't1-broker-v1' || !data.quotes) throw Error('Feed unavailable');
      if (!privateFeed) return;
      quotes = data.quotes;
      feedError = Object.keys(quotes).length ? '' : 'Waiting for broker ticks.';
    } catch {
      quotes = {};
      feedError = 'Local feed unavailable. Start the private monitor and allow local network access.';
    } finally { loading = false; }
    update();
  }

  function update() {
    evaluate();
    if (!visible() || !report) return;
    const log = host.querySelector('#sdLive');
    if (log) log.innerHTML = liveRows();
    const count = host.querySelector('#sdAlertCount');
    if (count) count.textContent = state.log.filter(a => a.time.startsWith(board.day(Date.now()))).length;
  }

  function exportReport() {
    if (!report.current || Swing.fresh(report.session)) return BC.toast('Sync prices before exporting.', 'warn');
    dialog('Export private snapshot', `<p class="sd-meta">Includes watchlist, levels, holdings, portfolio amounts, recent alerts and trading statistics. Keep this file private. No broker credentials, raw fills or personal notes are included.</p>
      <p class="sd-meta">For the local MCP server and background monitor, replace the snapshot after each close or plan change.</p>`,
    () => {
      const data = { ...report, alerts: state.log, journal: analytics };
      BC.downloadFile('t1-private.json', JSON.stringify(data), 'application/json');
    }, 'Download JSON');
  }

  async function click(e) {
    const b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    const d = b.dataset;
    if (d.sdAct === 'shortlist') return window.BCHub.openSwingShortlist();
    if (d.sdRoute) return window.BCHub.open(d.sdRoute);
    if (d.sdTab) {
      tab = d.sdTab; expanded = false; paint();
      if (tab === 'review') await readJournal();
      return;
    }
    if (d.sdList) { list = d.sdList; expanded = false; return paint(); }
    if (d.sdStock) {
      const symbols = [...new Set([...host.querySelectorAll('[data-sd-stock]')].map(el => el.dataset.sdStock))];
      return BC.openStock(d.sdStock, { list: symbols, label: 'Swing desk', originRoute: 'today', originTitle: 'Overview' });
    }
    if (d.sdWatch) { BC.addToWatchlist(d.sdWatch, !bySymbol(d.sdWatch).watch); return refresh(); }
    if (d.sdPlan) return editPlan(bySymbol(d.sdPlan));
    if (d.sdAct === 'expand') { expanded = !expanded; return paint(); }
    if (d.sdAct === 'settings') return editRules();
    if (d.sdAct === 'export') { refresh(); await readJournal(); return exportReport(); }
    if (d.sdAct === 'journal') {
      document.getElementById('journalBtn')?.click();
      document.querySelector('dialog[open]')?.addEventListener('close', () => { refresh(); readJournal(); }, { once:true });
      return;
    }
    if (d.sdAct === 'feed') {
      privateFeed = !privateFeed;
      feedError = ''; quotes = {};
      if (privateFeed) privateQuotes();
      paint();
    }
    if (d.sdAct === 'notify') {
      notify = !notify && !!window.Notification && await Notification.requestPermission() === 'granted';
      if (!notify && window.Notification?.permission !== 'granted') BC.toast('Browser notifications unavailable. Check the alert log.', 'warn');
      paint();
    }
  }

  window.T1Desk = { mount(el, data) {
    if (!el) return;
    if (picks && data && picks.session_date !== data.session_date) events = null;
    host = el; picks = data;
    host.onclick = click;
    refresh();
  } };
  window.addEventListener('bc-live-quotes', update);
  for (const evt of ['t1-plan-change', 't1-portfolio-change']) {
    window.addEventListener(evt, () => { if (report) refresh(); });
  }
  window.addEventListener('storage', e => {
    if (report && (e.key === key || e.key === 'breakouts-portfolios-v2' || e.key?.endsWith('plans-actual'))) refresh(false);
  });
  window.addEventListener('prices-active', () => { if (report && !visible()) refresh(); });
  setInterval(() => { if (privateFeed) privateQuotes(); }, 5000);
  setInterval(() => { if (report) update(); }, 30000);
})();
