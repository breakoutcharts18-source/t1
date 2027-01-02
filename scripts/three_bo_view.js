// The two views share one small, versioned EOD report. Never scan partial chart caches.
(() => {
  'use strict';
  const BC = window.BC;
  let cache = null;

  function read(snap, host, route, render) {
    if (snap.isDemo || !snap.latest) return { message: 'Waiting for NSE end-of-day data…' };
    const version = snap?.version || (typeof remoteSnapshot !== 'undefined' ? remoteSnapshot?.version : '');
    const key = [snap.latest, version].join('|');
    if (key !== cache?.key) {
      const entry = cache = { key, message: 'Loading 3BO matches…' };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      fetch('./eod/3bo.json', { cache: 'no-store', signal: controller.signal })
        .then(r => {
          if (!r.ok) throw Error('unavailable');
          return r.json();
        })
        .then(report => {
          if (report?.schema !== 't1-3bo-v1' || !Array.isArray(report.rows) ||
              !Number.isInteger(report.eligible) || report.eligible < 1 ||
              report.rows.length > report.eligible || !report.research?.results) throw Error('invalid');
          if (report.latest !== snap.latest || (version && report.version !== version)) throw Error('session');
          const { results, byBreadth, days, fee, archived } = report.research;
          const validStats = x => Number.isInteger(x?.n) && Number.isInteger(x?.h) &&
            Array.isArray(x.hits) && [x.pending, x.missing, x.overlap].every(Number.isInteger);
          if (![days, fee, archived].every(Number.isFinite) || !Array.isArray(byBreadth) ||
              !byBreadth.every(x => Array.isArray(x) && validStats(x[1])) ||
              !['base', 'pro', 'dry40', 'dry60'].every(k => results[k]?.length === 5 &&
                results[k].every(validStats))) throw Error('invalid');
          const bySymbol = new Map();
          for (const r of report.rows) {
            if (typeof r?.symbol !== 'string' || !r.symbol || bySymbol.has(r.symbol) ||
                !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || typeof r.pro !== 'boolean' ||
                ![r.close, r.gain, r.prev, r.last, r.age, r.pivot, r.multiple, r.range, r.high,
                  r.open, r.cap, r.rsi, r.ratio].every(Number.isFinite) ||
                (r.rs !== null && !Number.isFinite(r.rs)) ||
                r.averages?.length !== 4 || !r.averages.every(Number.isFinite)) throw Error('invalid');
            bySymbol.set(r.symbol, r);
          }
          Object.assign(entry, { report, bySymbol, message: '' });
        })
        .catch(e => {
          entry.error = true;
          entry.message = e.message === 'session'
            ? '3BO and Radar have different EOD snapshots. Sync the terminal to see matches.'
            : '3BO data is unavailable for this session.';
        })
        .finally(() => {
          clearTimeout(timeout);
          if (entry === cache) entry.refresh?.();
        });
    }
    cache.refresh = () => {
      if (host.isConnected && window.BCHub?.current?.() === route) render(host);
    };
    return cache;
  }

  function status(data) {
    return `<div role="status" class="bc-note ${data.error ? 'warn' : 'info'}">${BC.esc(data.message)}
      ${data.error ? '<button class="bc-btn sm" type="button" data-bo-retry>Retry</button>' : ''}</div>`;
  }

  function researchPanel(research, open) {
    const { results, from, days, fee, archived, byBreadth } = research;
    const pct = x => Number.isFinite(x) ? BC.fmt(x, 1) + '%' : '—';
    const tr = (label, x) => `<tr><td class="smr-nowrap">${BC.esc(label)}</td><td class="num">${x.h}D</td>
      <td class="num">${x.n}</td><td class="num">${pct(x.win)}</td>
      <td class="num ${BC.clsSign(x.net)}">${pct(x.net)}</td>
      <td class="num">${pct(x.mfe)}</td><td class="num">${pct(x.mae)}</td>
      <td class="num">${pct(x.hits[1])}</td><td class="num">${x.pending}</td>
      <td class="num">${x.missing}</td><td class="num">${x.overlap}</td></tr>`;
    return `<details data-bo-research ${open ? 'open' : ''}>
      <summary style="cursor:pointer;font-weight:600">3BO Research · ${days} sessions</summary>
      <p class="bc-sub" style="margin:8px 0">Since ${BC.esc(from)}, before personal filters. Entry at the next open, exit at the stated close, ${fee}% round-trip cost. Repeated signals during a hold are skipped. Peak and trough are average intraday excursions. +20% is the share touching that level.</p>
      <div class="bc-table-wrap" style="max-height:300px"><table class="bc-table">
        <thead><tr><th>Screen</th><th>Hold</th><th>Closed</th><th>Win</th><th>Avg net</th><th>Peak</th><th>Trough</th><th>+20%</th><th>Pending</th><th>Missing</th><th>Skipped</th></tr></thead>
        <tbody>${results.base.map((r, i) => tr('3BO', r) + tr('3BO Pro', results.pro[i])).join('')}
          ${tr('Volume below 40%', results.dry40[2])}${tr('Volume below 60%', results.dry60[2])}
          ${byBreadth.map(([label, r]) => tr('3BO · ' + label, r)).join('')}</tbody></table></div>
      <p class="bc-sub" style="margin-top:6px">The 20-day comparisons vary the pause volume threshold or group base matches by signal-day breadth. Replay uses stocks with available histories today and archived membership on ${archived} of ${days} dates. Survivorship bias and small samples can distort results. A dash means no completed observations.</p>
    </details>`;
  }

  function panel(data, filtered, available, state) {
    if (!data.report) return status(data);
    const { rows, latest, eligible, research } = data.report;
    const pro = available.filter(r => r.boSignal.pro).length;
    return `<section class="bc-panel" aria-label="3BO" style="padding:10px 12px;margin-bottom:10px;min-width:0">
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px">
        <button type="button" data-bo-mode="all" aria-pressed="${!state.boPro}" class="bc-btn sm ${!state.boPro ? 'active' : ''}">3BO · ${available.length}</button>
        <button type="button" data-bo-mode="pro" aria-pressed="${!!state.boPro}" class="bc-btn sm ${state.boPro ? 'active' : ''}">3BO Pro · ${pro}</button>
        <span class="bc-panel-meta" role="status">${filtered.length} shown · ${eligible.toLocaleString('en-IN')} eligible · ${BC.esc(latest)}</span>
        <button type="button" data-bo-copy class="bc-btn sm" style="margin-left:auto" ${filtered.length ? '' : 'disabled'}>Copy tickers</button>
      </div>
      <p class="bc-sub" style="margin:7px 0">${state.boPro
        ? 'Pro requires 3BO RS ≥ 80, rally volume ≥ 1.5× its prior 20-day average and a pause range ≤ 6%.'
        : 'A gain above 5% two to five sessions ago, followed by two sessions below half the rally volume.'}
        ${rows.length !== available.length ? BC.esc((rows.length - available.length) + ' matches outside this Radar universe.') : ''}</p>
      <div style="font-size:12px;line-height:1.6">
        <details data-bo-rules ${state.boRules ? 'open' : ''}><summary style="cursor:pointer;font-weight:600">How stocks qualify</summary>
          <p class="bc-sub">At least 200 consecutive valid sessions. The most recent qualifying rally gained over 5% from the previous close. Every later close stayed between the rally open and 102% of its close. Both latest volumes were below 50% of rally volume.</p>
          <p class="bc-sub">The close exceeds the 10, 20, 50 and 200 EMAs and last week’s (high + low + close) / 3. Rounded Wilder RSI(14) ≥ 55. Volume divided by the trailing nine-session mean, including today, rounds to ≤ 1.5×.</p>
          <p class="bc-sub">3BO RS ranks 63, 126 and 252-session returns weighted 50%, 30% and 20% among stocks with 253 continuous sessions. Radar’s general RS can differ. Pro also requires 1.5× rally volume and a high-to-low pause range of at most 6%.</p>
        </details>
        ${researchPanel(research, state.boResearch)}
      </div>
    </section>`;
  }

  function inspector(x) {
    const fmt = v => BC.fmt(v, 2);
    return `<section class="bc-note info" aria-label="3BO evidence" style="margin:0;font-size:12px;line-height:1.65">
      <strong>${x.pro ? '3BO Pro' : '3BO'} · ${BC.esc(x.date)} · +${fmt(x.gain)}%</strong>
      <div>Rally high ₹${fmt(x.high)} · volume ${fmt(x.multiple)}×</div>
      <div>Last two volumes · ${fmt(x.prev)}% → ${fmt(x.last)}% of rally</div>
      <div>Close limits ₹${fmt(x.open)} – ₹${fmt(x.cap)}</div>
      <div>Pause range ${fmt(x.range)}% · 3BO RS ${x.rs ?? '—'}</div>
      <div>RSI ${x.rsi} · Vol / 9D ${BC.fmt(x.ratio, 1)}× · Weekly pivot ₹${fmt(x.pivot)}</div>
      <div>EMA 10 / 20 / 50 / 200<br>${x.averages.map(fmt).join(' · ')}</div>
    </section>`;
  }

  function bind(host, state, filtered, refresh) {
    host.querySelector('[data-bo-retry]')?.addEventListener('click', () => { cache = null; refresh(); });
    host.querySelectorAll('[data-bo-mode]').forEach(b => b.onclick = () => {
      state.boPro = b.dataset.boMode === 'pro';
      state.limit = 60;
      refresh();
    });
    for (const which of ['rules', 'research']) {
      const el = host.querySelector('[data-bo-' + which + ']');
      el?.addEventListener('toggle', () => {
        if (el.isConnected) state[which === 'rules' ? 'boRules' : 'boResearch'] = el.open;
      });
    }
    host.querySelector('[data-bo-copy]')?.addEventListener('click', async () => {
      if (!filtered.length) return;
      const text = filtered.map(r => r.symbol).join(',');
      try {
        await navigator.clipboard.writeText(text);
        BC.toast('Copied ' + filtered.length + ' tickers');
      } catch { window.prompt('Copy tickers', text); }
    });
  }

  window.BCThreeBO = { read, panel, inspector, bind, status };
})();
