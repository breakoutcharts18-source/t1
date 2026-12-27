(() => {
  'use strict';
  const { BC, BCMyScreens: screens, BCMyScreensEngine: engine } = window;
  const { esc, fmt } = BC;
  const universes = { eq: 'Cash EQ', nifty500: 'Nifty 500', futures: 'Stock futures' };
  const linkIcon = '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 13L13 3M4 3h9v9"/></svg>';
  const columns = [['symbol', 'Symbol'], ['close', 'Close ₹'], ['change', 'Change %'], ['volume', 'Volume'], ['cap', 'Cap ₹ cr']];
  const state = { index: 8, sort: 'symbol', direction: 1, limit: 60, range: 2017 };
  let current, host;
  function worker() {
    const scripts = ['my_screens_engine.js', 'my_screens_defs.js', 'my_screens_history.js']
      .map(file => document.querySelector(`script[data-bc-mod="${file}"]`));
    if (scripts[2].src) return new Worker(scripts[2].src);
    // The personal build inlines the modules.
    const url = URL.createObjectURL(new Blob(scripts.map(s => s.textContent), { type: 'text/javascript' }));
    try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
  }
  function localTape(snap) {
    const series = Object.fromEntries(Object.entries(snap.seriesMap).filter(([s, rows]) =>
      rows.at(-1)?.[0] === snap.latest && !snap.metricsMap.get(s)?.unverifiedBridge));
    return { series, latest: snap.latest, sessions: [...new Set(Object.values(series).flatMap(a => a.map(r => r[0])))].sort() };
  }
  async function begin(run, snap) {
    try {
      await window.__t1EnsureBaselineMetrics?.();
      if (run !== current) return;
      const mc = window.__bcMc || {};
      run.metrics = mc.mc?.m;
      run.date = mc.date;
      const metrics = {};
      for (const [symbol, row] of Object.entries(run.metrics || {})) {
        metrics[symbol] = { cap: row?.[1], roce: row?.[6], date: mc.date };
      }
      run.worker = worker();
      run.worker.onerror = () => receive(run, { type: 'error', message: 'Cannot start the screening worker.' });
      run.worker.onmessage = e => receive(run, e.data);
      run.worker.postMessage({ type: 'start', latest: snap.latest, version: run.version,
        base: document.baseURI, metrics, local: run.version ? null : localTape(snap) });
    } catch (error) { receive(run, { type: 'error', message: error.message }); }
  }
  function receive(run, msg) {
    if (current !== run) return;
    if (msg.type === 'progress') {
      run.busy = msg.message;
      const label = host?.querySelector('[data-ms-progress]');
      if (label) label.textContent = msg.message;
      return;
    }
    run.busy = '';
    if (msg.type === 'report') {
      run.data = msg;
      run.data.symbols.sort();
      run.trace = null;
      run.error = '';
    } else if (msg.type === 'plan') run.plan = msg;
    else if (msg.type === 'error') run.error = msg.message;
    else if (msg.type === 'trace' && msg.id === screens[state.index].id) run.trace = msg;
    paint();
  }

  function availability(s, stats) {
    if (s.needs) return 'H3 needed';
    if (!stats) return '—';
    if (s.universe !== 'eq' && !current.data.lists?.[s.universe]?.symbols.length) return 'List unavailable';
    if (!stats.total) return 'No coverage';
    if (!stats.complete && !stats.rows.length) {
      return stats.historyNeeded === stats.total ? 'History needed' : 'Missing data';
    }
    return '';
  }
  function ordered(stats) {
    const key = state.sort;
    return [...(stats?.rows || [])].sort((a, b) => {
      if (a[key] == null || b[key] == null) return Number(a[key] == null) - Number(b[key] == null);
      return state.direction * (key === 'symbol' ? a.symbol.localeCompare(b.symbol) : a[key] - b[key])
        || a.symbol.localeCompare(b.symbol);
    });
  }
  function value(side) {
    const format = v => Number.isFinite(v) ? v.toLocaleString('en-IN', { maximumFractionDigits: 6 }) : '—';
    const dates = !side.from ? '' : side.from === side.to ? side.from : side.from + ' → ' + side.to;
    return `${'previous' in side ? format(side.previous) + ' → ' : ''}${format(side.value)}
      <small>${esc(dates)} ${esc(side.reason)}</small>`;
  }
  function evidence(rule, trace) {
    if (trace.children) return trace.children.map((item, i) => evidence(rule.children[i], item)).join('');
    return `<div class="ms-proof"><span class="ms-${trace.status}">${esc(trace.id)} · ${trace.status}</span>
      <div>${esc(engine.describe(rule))}</div>
      <div>${value(trace.left)}</div><div>${value(trace.right)}</div></div>`;
  }
  function why(s, trace) {
    if (!trace) return '';
    if (trace.message) return `<p role="status" class="bc-note warn">${esc(trace.message)}</p>`;
    const summary = trace.member === null ? 'Universe list unavailable' : !trace.member
      ? 'Outside ' + universes[s.universe] : s.needs || trace.result.status;
    return `<div class="ms-details" role="region" aria-label="Rule evidence">
      <div class="ms-line"><strong>${esc(trace.symbol)} · ${esc(summary)}</strong>
        <span>${fmt(trace.length, 0)} daily candles${trace.joined ? ' · long history' : ''}</span>
        <button type="button" class="bc-btn sm" data-ms="close">Close</button></div>
      <div class="ms-proof ms-head"><span>Rule</span><span>Condition</span><span>Left · dates</span><span>Right · dates</span></div>
      ${s.children.map((r, i) => evidence(r, trace.result.children[i])).join('')}
      <p class="bc-sub">Dates show the first and last candles used. Crossings show previous and current values. Comparisons use full precision.</p>
    </div>`;
  }
  function conditions(s, stats) {
    return `<details class="ms-rules" ${state.rules ? 'open' : ''}>
      <summary>Conditions &amp; funnel · ${s.children.length} rules</summary>
      <p class="bc-sub">${esc(universes[s.universe])} · ${stats ? fmt(stats.total, 0) : '—'} symbols. Each count shows how many still pass. Missing counts apply to each rule independently.</p>
      ${s.children.map((r, i) => `<div class="ms-rule"><strong>${r.id}</strong><span>${esc(engine.describe(r))}</span>
        <div class="ms-track"><div style="width:${stats?.total ? 100 * stats.funnel[i] / stats.total : 0}%"></div></div>
        <span>${stats ? fmt(stats.funnel[i], 0) : '—'} left${stats?.missing[i] ? `<small>${fmt(stats.missing[i], 0)} missing</small>` : ''}</span></div>`).join('')}
    </details>`;
  }
  function table(rows) {
    return `<div class="bc-table-wrap"><table class="bc-table" aria-label="Matching stocks">
      <thead><tr>${columns.map(([key, name]) => `<th aria-sort="${state.sort !== key ? 'none' : state.direction === 1 ? 'ascending' : 'descending'}">
        <button type="button" data-sort="${key}">${name} ${state.sort === key ? state.direction === 1 ? '↑' : '↓' : '↕'}</button></th>`).join('')}<th>Rules</th></tr></thead>
      <tbody>${rows.slice(0, state.limit).map(x => `<tr><td><button type="button" class="ms-symbol" data-chart="${esc(x.symbol)}" title="Open chart">${esc(x.symbol)} ${linkIcon}</button></td>
        <td>${fmt(x.close, 2)}</td><td class="${BC.clsSign(x.change)}">${BC.fmtSigned(x.change, 2)}</td>
        <td>${fmt(x.volume, 0)}</td><td>${fmt(x.cap, 2)}</td>
        <td><button type="button" class="bc-btn sm" data-why="${esc(x.symbol)}">Why</button></td></tr>`).join('')}</tbody>
    </table></div>${rows.length > state.limit ? `<button type="button" data-ms="more" class="bc-btn">Show more · ${state.limit} of ${rows.length}</button>` : ''}`;
  }
  function sources(run) {
    const d = run.data;
    if (!d) return '';
    if (!run.version) return '<p class="bc-sub">Local prices only. Exchange lists and verified listing dates are unavailable.</p>';
    const source = 'https://github.com/SandeepMandhan/ekdost-nse-data/blob/' + d.revision;
    return `<details class="ms-sources"><summary>Data sources &amp; coverage</summary>
      <p>NSE cash EQ from T1’s GitHub mirror. ${d.excluded.length} securities with unresolved corporate actions excluded. Raw volume and adjusted prices. Corporate action coverage is incomplete.</p>
      <p><a href="${source}/meta/nifty500.csv" target="_blank" rel="noopener">Nifty 500</a> · ${d.lists.nifty500.symbols.length || 'Unavailable'} · checked ${esc(d.lists.nifty500.asOf)}
        &nbsp; <a href="${source}/fo/${run.latest}.csv" target="_blank" rel="noopener">NSE stock futures</a> · ${d.lists.futures.symbols.length || 'Unavailable'} · ${run.latest}</p>
      <p>Market cap and ROCE use T1’s snapshot${run.date ? ' dated ' + esc(run.date) : ''}. Fundamentals may differ from Chartink. Missing values remain unknown.</p>
      <p>${d.start ? `TejHQ history from ${d.start} joined for ${fmt(d.joined, 0)} of ${fmt(d.symbols.length, 0)} symbols. Others use recent prices only.` : 'Recent data covers up to 300 sessions. Load long history for Retest, F&O Multi-Timeframe and Long Term.'}
      Calendar candles include the current period. Rolling highs require full windows. Chartink parity is unverified.</p>
    </details>`;
  }
  function historyControls(run) {
    if (!run.version || !run.data) return '';
    return `<div class="ms-line"><select class="bc-select" id="ms-range" aria-label="History start year" ${run.busy ? 'disabled' : ''}>
      <option value="2017">From 2017</option><option value="2010" ${state.range === 2010 ? 'selected' : ''}>From 2010</option></select>
      <button type="button" class="bc-btn" data-ms="plan" ${run.busy ? 'disabled' : ''}>${run.data.start ? 'Refresh' : 'Load'} long history</button></div>`;
  }
  function paint() {
    if (!host?.isConnected || window.BCHub.current() !== 'myscreens') return;
    const run = current, d = run.data, s = screens[state.index], stats = d?.report[state.index];
    const rows = ordered(stats), problem = availability(s, stats);
    const stale = run.latest && typeof eodFreshness === 'function' && eodFreshness(run.latest);
    const message = !d ? (run.busy || run.error || 'Sync T1 to run the screens with NSE prices.')
      : s.needs || (problem === 'History needed' ? 'Load long history to evaluate this screen.' : problem || 'No matches for this session.');
    host.innerHTML = `<div class="bc-page ms-desk">
      <div class="bc-page-head"><div><div class="bc-eyebrow">Discovery · NSE</div><h1>My Screens</h1>
        <p class="bc-sub">${d ? fmt(d.symbols.length, 0) + ' symbols · ' : ''}${esc(run.latest || 'Awaiting prices')}${d?.start ? ' · history from ' + d.start : ''}</p></div>
        <div class="ms-line">${historyControls(run)}
          ${document.getElementById('syncEod') ? '<button type="button" data-ms="sync" class="bc-btn active">Sync</button>' : ''}
        </div></div>
      ${run.demo ? '<div class="bc-note warn">Sample prices · Sync T1 to screen NSE stocks.</div>' : ''}
      ${stale ? `<div class="bc-note warn">Stale prices · ${esc(stale)}. Sync for a current session.</div>` : ''}
      ${run.busy ? `<div class="bc-note info" role="status" data-ms-progress>${esc(run.busy)}</div>` : ''}
      ${run.error || d?.warning ? `<div class="bc-note warn" role="alert">${esc(run.error || d.warning)}
        <button type="button" class="bc-btn sm" data-ms="retry">Retry</button></div>` : ''}
      ${run.plan ? `<div class="bc-panel ms-confirm"><strong>${(run.plan.bytes / 1e6).toFixed(1)} MB · ${run.plan.years} years to download</strong>
        <p>TejHQ adjusted NSE prices from ${run.plan.start}, for personal research. Saved only in this browser. Interrupted downloads resume by year.</p>
        <div class="ms-line"><button type="button" class="bc-btn active" data-ms="load">${run.plan.bytes ? 'Download and screen' : 'Use saved prices'}</button>
        <button type="button" class="bc-btn" data-ms="cancel">Cancel</button></div></div>` : ''}
      <div class="ms-grid" aria-label="Screens">${screens.map((screen, i) => {
        const a = d?.report[i], issue = availability(screen, a);
        return `<button type="button" class="ms-card" data-screen="${i}" aria-pressed="${state.index === i}">
          <span class="ms-id">${screen.id}</span><span>${esc(screen.title)}<small>${esc(universes[screen.universe])} · ${esc(run.latest || '—')}</small></span>
          <span class="${issue ? 'ms-issue' : 'ms-count'}">${issue || fmt(a.rows.length, 0)}${issue ? '' : '<small>matches</small>'}</span></button>`;
      }).join('')}</div>
      <section class="bc-panel ms-results" aria-label="Selected screen">
        <div class="ms-line"><h2>${s.id} · ${esc(s.title)}</h2>
          <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">Open original on Chartink ${linkIcon}</a>
          <button type="button" class="bc-btn" data-ms="csv" ${rows.length ? '' : 'disabled'}>Export CSV</button></div>
        ${stats ? `<p class="bc-sub">${problem ? esc(problem) : fmt(rows.length, 0) + ' matches'} · ${fmt(stats.total, 0)} in universe · ${fmt(stats.complete, 0)} with all inputs</p>` : ''}
        ${conditions(s, stats)}
        <form class="ms-line ms-why"><label for="ms-symbol">Why / why not</label>
          <input class="bc-input" type="search" placeholder="Enter NSE symbol" list="ms-names" maxlength="40" id="ms-symbol" value="${esc(run.trace?.symbol || '')}" required>
          <datalist id="ms-names">${(d?.symbols || []).map(sym => `<option value="${esc(sym)}"></option>`).join('')}</datalist>
          <button class="bc-btn" ${!d || run.busy ? 'disabled' : ''}>Check</button></form>
        ${why(s, run.trace)}
        ${rows.length ? table(rows) : `<div class="ms-empty">${esc(message)}</div>`}
      </section>
      ${sources(run)}
      <footer>Research filter, not investment advice</footer>
    </div>`;
    const desk = host.querySelector('.ms-desk');
    desk.querySelector('.ms-rules').ontoggle = e => { if (desk.isConnected) state.rules = e.target.open; };
    function inspect(symbol) {
      const key = symbol.trim().toUpperCase().replace(/\.NS$/, '');
      if (!d.symbols.includes(key)) {
        run.trace = { symbol: key, message: d.excluded.includes(key) ? 'Excluded because of unresolved corporate actions.' : 'No current EQ prices for this symbol.' };
        paint();
      } else run.worker.postMessage({ type: 'inspect', id: s.id, symbol: key });
    }
    desk.querySelector('.ms-why').onsubmit = e => { e.preventDefault(); if (d) inspect(desk.querySelector('#ms-symbol').value); };
    desk.onchange = e => { if (e.target.id === 'ms-range') { state.range = Number(e.target.value); run.plan = null; paint(); } };
    desk.onclick = e => {
      const button = e.target.closest('button[type="button"]');
      if (!button) return;
      const { screen, chart, sort, ms, why } = button.dataset;
      if (screen != null) {
        state.index = Number(screen);
        state.limit = 60;
        run.trace = null;
      } else if (sort) {
        state.direction = state.sort === sort ? -state.direction : sort === 'symbol' ? 1 : -1;
        state.sort = sort;
      } else if (chart) {
        return BC.openStock(chart, { list: rows.map(x => x.symbol), label: s.title, originRoute: 'myscreens', originTitle: 'My Screens' });
      } else if (why) {
        inspect(why);
        desk.querySelector('.ms-why').scrollIntoView({ block: 'start' });
        return;
      } else if (ms === 'csv') {
        const csv = BC.toCSV(['Session', ...columns.map(c => c[1])], rows.map(x => [run.latest, ...columns.map(([k]) => x[k])]));
        return BC.downloadFile('T1-' + s.id + '-' + run.latest + '.csv', csv, 'text/csv;charset=utf-8');
      } else if (ms === 'more') state.limit += 60;
      else if (ms === 'close') run.trace = null;
      else if (ms === 'sync') return document.getElementById('syncEod').click();
      else if (ms === 'retry') return render(host, true);
      else if (ms === 'cancel') run.plan = null;
      else if (ms === 'plan' || ms === 'load') {
        run.error = '';
        run.plan = null;
        run.busy = 'Checking historical prices…';
        run.worker.postMessage({ type: ms, start: state.range });
      }
      paint();
      if (screen != null && matchMedia('(max-width:760px)').matches) host.querySelector('.ms-results').scrollIntoView();
    };
  }
  function render(view, force = false) {
    host = view;
    const snap = BC.snapshot();
    const version = !snap.isDemo && typeof remoteSnapshot !== 'undefined' ? remoteSnapshot?.version : '';
    const key = [snap.mode, snap.latest, version].join('|');
    if (force || current?.key !== key || (!version && current.series !== snap.seriesMap) ||
        (current.data && current.metrics !== window.__bcMc?.mc?.m)) {
      current?.worker?.terminate();
      current = { key, latest: snap.isDemo ? '' : snap.latest, series: snap.seriesMap, demo: snap.isDemo, version };
      if (!snap.isDemo && snap.latest) {
        current.busy = 'Loading prices and fundamentals…';
        begin(current, snap);
      }
    }
    paint();
  }
  window.addEventListener('bc-sync-level', e => {
    if (window.BCHub?.current() !== 'myscreens') return;
    const button = host.querySelector('[data-ms="sync"]');
    if (button) {
      button.disabled = e.detail?.kind === 'busy';
      button.textContent = button.disabled ? 'Syncing…' : 'Sync';
    }
    if (e.detail?.kind === 'ok') render(host, true);
  });
  BC.register('myscreens', { render, title: 'My Screens' });
})();
