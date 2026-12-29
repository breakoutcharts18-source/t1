/* An independent Radar view. It consumes the same version-checked rows as the main screener. */
(() => {
  'use strict';
  const { BC, SwingEvidence: E, SwingTrial: trial } = window;
  const { esc, finite, fmt } = BC;
  const pct = v => finite(v) ? fmt(v, 1) + '%' : '—';
  const signed = (v, unit = '%') => BC.fmtSigned(v, 1, unit);
  const money = v => finite(v) ? '₹' + fmt(v, 2) : '—';
  const multiple = v => finite(v) ? fmt(v, 2) + '×' : '—';
  const { growthCard, growthRule, date, period, calendarText, filingUrl, annualUrl } = window.SwingGrowth;
  const mode = { tab: 'Shortlist', search: '', filter: '', selected: '', panel: '', sort: '', direction: -1 };
  const csvHeaders = ['Prior 20D high', 'Prior 20D low', 'Distance to low %', 'RVOL prior 20', 'Confirmed cross',
    'Quarter', 'Filed', 'Basis', 'PAT YoY %', 'Prior quarter sales YoY %', 'Prior quarter EPS YoY %', 'Prior quarter PAT YoY %',
    'Sales acceleration pp', 'EPS acceleration pp', 'Margin change YoY pp', 'Growth trend', 'Annual EPS year',
    'Annual EPS growth %', 'Annual basis', 'Pledge %', 'Results through 7 days', 'Calendar fresh',
    'Risk flags', 'NSE filing', 'Annual EPS source (PhdSatyam/Phddata CC BY 4.0)'];
  function csvValues(r) {
    const e = r.earnings;
    return [r.pivot, r.low20, r.estRiskPct, r.rvol20, r.bo ? 'Yes' : 'No', e.latest?.end, e.filed, e.basis, r.patYoy,
      e.previous?.sales, e.previous?.eps, e.previous?.pat, e.salesDelta, e.epsDelta, e.latest?.margin, e.label,
      r.annualYear, r.annualGrowth, r.annualBasis, r.pledge, r.resultsDate, r.eventsFresh ? 'Yes' : 'No',
      r.rf.flags.map(f => f.label).join(' | '), filingUrl(e.url), annualUrl(r.annualSource)]
      .map(v => typeof v === 'number' ? finite(v) ? +v.toFixed(2) : '' : v ?? '');
  }

  function mini(r) {
    const e = r.earnings;
    return `<div class="se-mini" title="${esc(growthRule)}">
      <b>${esc(e.label)}</b> · ${e.latest ? period(e.latest.end) : 'XBRL'}
      <div>Pivot ${money(r.pivot)} · RVOL 20D ${multiple(r.rvol20)}</div>
      <div>PAT YoY ${signed(r.patYoy)} · Pledge ${pct(r.pledge)}</div>
      <div>Annual EPS growth ${signed(r.annualGrowth)}${r.annualYear ? ' · FY' + esc(r.annualYear) : ''}</div>
      <div class="${r.resultsDate || !r.eventsFresh ? 'bc-warn-txt' : ''}">${calendarText(r)}</div>
    </div>`;
  }

  function inspector(r, watchlist) {
    if (!r) return '';
    const pin = watchlist.has(r.symbol);
    const annual = annualUrl(r.annualSource);
    const periodLabel = r.annualYear ? 'FY' + esc(r.annualYear) + ' · ' + esc(r.annualBasis) : '';
    const width = r.low20 ? Math.min(100, Math.max(0, 100 * (r.close - r.low20) / (r.pivot - r.low20))) : 0;
    const verdict = r.stage === 'Watch' ? 'Below pivot. Look for a fresh close at or above ' + money(r.pivot) + ' on at least 1.5× volume.'
      : r.stage === 'Confirmed' ? 'Fresh cross on ' + multiple(r.rvol20) + ' volume. Check your stop and portfolio risk before planning.'
      : r.issues.join(' · ');
    return `<aside class="se-detail" aria-label="Setup details" tabindex="-1">
      <div class="se-line">
        <div><h2>${esc(r.symbol)}</h2><div class="se-quiet">${esc(r.name || r.group)}</div></div>
        <div class="se-price"><b>${money(r.close)}</b><div class="${BC.clsSign(r.r1)}">${signed(r.r1)}</div></div>
      </div>
      <div class="se-actions">
        <button class="bc-btn sm primary" data-se-go="scan">Chart ↗</button>
        <button class="bc-btn sm" data-se-go="hub">Fundamentals</button>
        <button class="bc-btn sm" aria-pressed="${pin}" data-se-star>${pin ? '★ Saved' : '☆ Watch'}</button>
      </div>
      <div class="se-note ${r.stage === 'Review' ? 'se-warn' : ''}">${esc(verdict)}</div>
      <div>
        <div class="se-line"><span>Prior 20D low</span><span>Pivot</span></div>
        ${r.low20 ? `<div class="se-ruler" aria-hidden="true"><i style="width:${width}%"></i></div>` : ''}
        <div class="se-line"><b>${money(r.low20)}</b><b>${money(r.pivot)}</b></div>
        <div class="se-quiet">Distance to low from the higher of close and pivot · <b>${pct(r.estRiskPct)}</b></div>
      </div>
      ${growthCard(r.earnings)}
      <div class="se-metrics">
        <div class="se-line"><span>Annual EPS growth</span><b>${signed(r.annualGrowth)}</b></div>
        ${periodLabel ? `<div class="se-line se-quiet"><span>${periodLabel}</span>
          ${annual ? `<a href="${esc(annual)}" target="_blank" rel="noopener noreferrer">Phddata ↗</a>` : ''}</div>` : ''}
        <div class="se-line"><span>FII / DII change</span><b>${signed(r.fiiD, '')} / ${signed(r.diiD, '')} pp</b></div>
        <div class="se-line"><span>Promoter pledge</span><b>${finite(r.pledge) ? pct(r.pledge) : 'Unknown'}</b></div>
        <div class="se-line"><span>20D turnover</span><b>₹${fmt(r.turn, 1)} cr</b></div>
      </div>
      ${r.rf.flags.length ? `<div class="se-quiet"><b>Risk flags</b> · ${r.rf.flags.map(f => esc(f.label)).join(' · ')}</div>` : ''}
      <div class="se-quiet ${r.resultsDate || !r.eventsFresh ? 'bc-warn-txt' : ''}">${calendarText(r)}. Verify exchange notices.</div>
      <button class="bc-btn sm se-back" data-se-back>↑ Back to results</button>
    </aside>`;
  }

  function rules() {
    return `<section class="se-rules">
      <div><b>Price and liquidity</b><p>Close ≥ ₹50, turnover ≥ ₹5 cr, ADR ≤ 6%, RS ≥ 80, close above the 50D average above the 200D average. Within 15% of the 52-week high and −5% to +3% of the prior 20D high. Failed and extended names are excluded.</p></div>
      <div><b>Timing and risk</b><p>Watch below pivot. Confirm on a fresh cross with ≥ 1.5× the prior 20 sessions’ mean volume. Review elevated risk flags, results through day 7 and distances over 12% to the prior 20D low. That low is a reference. Gaps can lead to larger losses.</p></div>
      <div><b>Two-quarter growth</b><p>${growthRule} Acceleration requires both sales and EPS growth to rise. A dash means unavailable. Annual EPS uses <a href="https://github.com/PhdSatyam/Phddata" rel="noopener noreferrer" target="_blank">PhdSatyam / Phddata</a> (CC BY 4.0). Verify extracted values. These thresholds are research assumptions.</p></div>
    </section>`;
  }

  const trials = () => {
    const raw = BC.readStore(trial.key, []);
    return Array.isArray(raw) ? raw.filter(trial.valid) : [];
  };
  let pending = '', message = '';
  const resultReady = t => ['base', 'growth', 'difference'].every(k => finite(t.result?.[k]));
  const names = picks => picks.map(r => esc(r.symbol)).join(', ');
  function trialPanel(ranked, snap, paused) {
    const saved = trials();
    const current = saved.find(t => t.session === snap.latest);
    const sample = current || (!paused && trial.freeze(ranked, snap.latest));
    const done = saved.filter(resultReady);
    const average = done.length ? done.reduce((s, t) => s + t.result.difference, 0) / done.length : null;
    return `<section class="se-trial">
      <div class="se-line"><b>Does the earnings filter help?</b>
        <button class="bc-btn sm primary" data-se-save ${!sample || current || paused ? 'disabled' : ''}>${current ? 'Scan saved' : 'Save this scan'}</button>
      </div>
      <p>Compare up to five leaders before and after the earnings rule. Both lists keep the same risk checks and size. Confirmed crosses rank first, then higher RS and smaller gaps. Only stocks with ISINs qualify. Display filters do not change the test.</p>
      ${sample ? `<div class="se-pair"><div><small>Without earnings filter</small>${names(sample.base)}</div>
        <div><small>With earnings filter</small>${names(sample.growth)}</div></div>` : '<p>No eligible pair to save for this close.</p>'}
      <p>Equal weights, from the first NSE open after the save date in India to the tenth session’s close, less ${trial.costPct.toFixed(2)}% round trip. No stops or dividends. Watch candidates are included. This measures stock selection only. Dates and stocks can overlap.</p>
      <div class="se-line"><b>${done.length} of ${saved.length} completed · Average difference ${signed(average, ' pp')}</b>
        <span>Saved in this browser</span></div>
      ${saved.map(t => `<div class="se-trial-row"><details><summary>${date(t.session)} · ${t.base.length} per list</summary>
        <p>Saved ${date(t.saved)} IST<br>Without filter · ${names(t.base)}<br>With filter · ${names(t.growth)}</p></details>
        ${resultReady(t) ? `<span>${date(t.result.start)} – ${date(t.result.end)} · Without ${signed(t.result.base)} / With ${signed(t.result.growth)} · <b>${signed(t.result.difference, ' pp')}</b></span>` :
          `<button class="bc-btn sm" data-se-check="${t.session}" ${pending || !snap.latest || snap.isDemo ? 'disabled' : ''}>${pending === t.session ? 'Checking…' : 'Check outcome'}</button>`}
      </div>`).join('')}
      <div role="status">${esc(message)}</div>
    </section>`;
  }

  async function checkTrial(session, ctx) {
    const { version, scan, snap, refresh } = ctx;
    const t = trials().find(x => x.session === session);
    if (!t || pending || resultReady(t)) return;
    if (!scan || !version || typeof remoteSnapshot === 'undefined' || !remoteSnapshot?.adjusted) return BC.toast('Sync adjusted prices to check outcomes.', 'warn');
    pending = session;
    message = '';
    refresh();
    async function get(path) {
      const res = await fetch('./eod/' + path, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw Error('Price history unavailable. Retry after sync.');
      return res.json();
    }
    try {
      const result = await trial.measure(t, snap, scan, await get('nifty500.json'),
        symbol => get(version + '/charts/' + encodeURIComponent(symbol) + '.json'));
      if (result.message) message = result.message;
      else {
        const latest = trials();
        const match = latest.find(x => JSON.stringify(x) === JSON.stringify(t));
        if (!match) throw Error('Saved scan changed. Retry.');
        match.result = result;
        if (!BC.writeStore(trial.key, latest)) throw Error('Unable to save results. Check browser storage.');
        message = 'Both lists measured with complete histories.';
      }
    } catch (err) { message = err.message; }
    finally {
      pending = '';
      if (window.BCHub?.current() === 'radar') refresh();
    }
  }

  function pauseReason({ snap, scan, version, data, primaryReg }) {
    if (snap.isDemo || !version) return 'Sync the published NSE close to enable the shortlist.';
    if (Swing.fresh(snap.latest)) return 'Waiting for the ' + Swing.expected() + ' close. Current screening is paused.';
    if (!scan) return 'Waiting for the equity scan matching these prices.';
    if (!data.checksReady || !Object.keys(data.mc.m || {}).length) return 'Waiting for company metrics, filings and deals.';
    if (!data.events.fresh) return 'The results calendar is incomplete or over 36 hours old. Check notices before trading.';
    if (primaryReg?.sessionDate !== snap.latest || primaryReg?.dataStatus !== 'FRESH' || !finite(primaryReg.exposureCapPct))
      return 'Waiting for a matching market regime.';
    if (primaryReg.label === 'Weak' || primaryReg.exposureCapPct <= 0) return 'Market conditions have paused new setups.';
    return '';
  }

  const filters = [
    ['', 'All candidates', () => true],
    ['fast', 'Accelerating growth', r => r.earnings.accelerating],
    ['margin', 'Margin rising', r => r.earnings.latest?.margin > 0],
    ['tight', 'Distance ≤ 8%', r => finite(r.estRiskPct) && r.estRiskPct <= 8],
    ['pledge', 'Reported zero pledge', r => r.pledge === 0],
    ['inst', 'FII & DII rising', r => r.dualInstUp],
    ['stars', 'My watchlist', (r, snap) => snap.watchlist.has(r.symbol)],
  ];
  const columns = [
    ['symbol', 'Stock'], ['stage', 'Stage'], ['rs', 'RS', 'Relative strength percentile'],
    ['gap', 'Gap', 'Close relative to the prior 20-session high'],
    ['rvol20', 'Vol 20D', 'Volume divided by the prior 20-session average'],
    ['revYoy', 'Sales', 'Latest sales growth YoY'], ['epsYoy', 'EPS', 'Latest EPS growth YoY'],
    ['estRiskPct', 'To low', 'Distance from the higher of close and pivot to the prior 20-session low'],
  ];
  function table(rows, selected, watch) {
    const heading = columns.map(([key, label, title], i) => {
      const active = key === mode.sort;
      return `<th class="${i > 1 ? 'num' : ''} se-${key}" aria-sort="${!active ? 'none' : mode.direction === 1 ? 'ascending' : 'descending'}">
        <button type="button" title="${title || label}" data-se-sort="${key}">${label}${active ? mode.direction === 1 ? ' ↑' : ' ↓' : ''}</button></th>`;
    }).join('');
    return `<div class="se-table" tabindex="-1"><table aria-label="Swing candidates"><thead><tr>${heading}</tr></thead>
      <tbody>${rows.map(r => `<tr data-se-pick="${esc(r.symbol)}" class="${r === selected ? 'se-selected' : ''}">
        <td><button type="button" aria-pressed="${r === selected}">${watch.has(r.symbol) ? '★ ' : ''}${esc(r.symbol)}</button>
        <small>${esc(r.stage === 'Review' ? r.issues[0] : r.group || r.sector)}</small></td>
        <td class="se-stage"><span class="bc-pill ${r.stage === 'Confirmed' ? 'pos' : r.stage === 'Watch' ? 'info' : 'warn'}">${r.stage}</span></td>
        <td class="num"><b>${r.rs}</b></td>
        <td class="num">${signed(r.gap)}</td>
        <td class="num se-rvol20 ${r.rvol20 >= 1.5 ? 'bc-pos' : ''}">${multiple(r.rvol20)}</td>
        <td class="num se-revYoy">${signed(r.revYoy)}</td>
        <td class="num se-epsYoy ${BC.clsSign(r.epsYoy)}">${signed(r.epsYoy)}</td>
        <td class="num se-estRiskPct ${r.estRiskPct > 12 ? 'bc-warn-txt' : ''}">${pct(r.estRiskPct)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function compare(a, b) {
    const k = mode.sort;
    if (k === 'symbol' || k === 'stage') return mode.direction * a[k].localeCompare(b[k]);
    if (!finite(a[k]) || !finite(b[k])) return +finite(b[k]) - +finite(a[k]);
    return mode.direction * (a[k] - b[k]);
  }

  function exportRows(list, session) {
    const header = ['Session', 'Symbol', 'Stage', 'Review reasons', 'Group', 'Close', 'RS', 'Gap %', 'Sales YoY %', 'EPS YoY %',
      'Turnover 20D Cr', 'ADR %', 'FII delta pp', 'DII delta pp', ...csvHeaders];
    const rows = list.map(r => [session, r.symbol, r.stage, r.issues.join(' | '), r.group, r.close, r.rs, +r.gap.toFixed(2),
      finite(r.revYoy) ? r.revYoy : '', finite(r.epsYoy) ? r.epsYoy : '',
      ...[r.turn, r.adr, r.fiiD, r.diiD].map(v => finite(v) ? +v.toFixed(2) : ''), ...csvValues(r)]);
    BC.downloadFile('swing-shortlist-' + session + '.csv', BC.toCSV(header, rows), 'text/csv');
  }

  function render(host, ctx) {
    const { snap, data, modeTabs, primaryReg, refresh } = ctx;
    const paused = pauseReason(ctx);
    const source = ctx.version && ctx.scan && !snap.isDemo && !Swing.fresh(snap.latest) ? data.rows : [];
    const ranked = E.shortlist(source, paused);
    const pass = ranked.filter(r => r.stage !== 'Review');
    const summary = [[source.length, 'NSE equities'], [ranked.length, 'Near pivot'],
      [ranked.filter(r => r.eligible).length, 'Risk checks passed'], [pass.length, 'With earnings growth']];
    const q = BC.normalizeSearch(mode.search).toLowerCase();
    const filter = filters.find(f => f[0] === mode.filter)[2];
    const pool = ranked.filter(r => filter(r, snap) && (!q || [r.symbol, r.name, r.group, r.sector].join(' ').toLowerCase().includes(q)));
    const tabs = ['Shortlist', 'Confirmed', 'Watch', 'Review'];
    const subset = tab => pool.filter(r => tab === 'Shortlist' ? r.stage !== 'Review' : r.stage === tab);
    const rows = subset(mode.tab);
    if (mode.sort) rows.sort(compare);
    const selected = rows.find(r => r.symbol === mode.selected) || rows[0];
    const caret = host.querySelector('[data-se-search]:focus')?.selectionStart;
    const prior = host.querySelector('.se-table');
    const sy = prior?.scrollTop || 0, sx = prior?.scrollLeft || 0;
    const sameSession = primaryReg?.dataStatus === 'FRESH' && primaryReg?.sessionDate === snap.latest;
    const blank = mode.search || mode.filter ? 'No candidates match these filters.' :
      mode.tab === 'Confirmed' ? 'No qualifying close above the pivot on 1.5× volume.' :
      paused ? 'Screening is paused. Review the data checks above.' : 'No stocks met these rules for this close.';
    host.innerHTML = `<div class="bc-page se-page">
      <div class="bc-page-head">
        <div><div class="bc-eyebrow">Radar · NSE close · ${ctx.version && !snap.isDemo ? date(snap.latest) : 'Awaiting sync'}</div>
          <h1>Swing shortlist</h1></div>
        <div class="se-actions">
          <button class="bc-btn sm" data-se-panel="rules" aria-expanded="${mode.panel === 'rules'}">Screen rules</button>
          <button class="bc-btn sm" data-se-panel="trial" aria-expanded="${mode.panel === 'trial'}">Forward test</button>
          <button class="bc-btn sm" data-se-csv ${rows.length ? '' : 'disabled'}>Export CSV ↓</button>
        </div>
      </div>
      <div class="se-line">${modeTabs}
        ${sameSession ? `<div class="se-market"><span class="bc-pill ${primaryReg.tone}">${esc(primaryReg.displayTitle)}</span>
          <span>Model exposure cap <b>${primaryReg.exposureCapPct}%</b></span></div>` : ''}
      </div>
      ${mode.panel === 'rules' ? rules() : mode.panel === 'trial' ? trialPanel(ranked, snap, paused) : ''}
      ${paused ? `<div class="se-note se-warn se-line" role="status">${esc(paused)}<button class="bc-btn sm" data-se-retry>Reload data</button></div>` : ''}
      <div class="se-summary" aria-label="Screening steps">
        ${summary.map(([n, label]) => `<div><b>${fmt(n, 0)}</b><small>${label}</small></div>`).join('')}
      </div>
      <div class="se-layout ${selected ? '' : 'se-empty'}">
        <section class="se-results" aria-label="Screened stocks">
          <div class="se-filters">
            <div class="se-line"><div class="se-tabs" aria-label="Setup stage">${tabs.map(t =>
              `<button data-se-tab="${t}" aria-pressed="${mode.tab === t}">${t}<span>${subset(t).length}</span></button>`).join('')}</div>
              <select class="bc-select" aria-label="Narrow candidates" data-se-filter>
                ${filters.map(([id, label]) => `<option value="${id}" ${mode.filter === id ? 'selected' : ''}>${label}</option>`).join('')}
              </select>
            </div>
            <div class="se-line">
              <input class="bc-input" data-se-search aria-label="Search candidates" placeholder="Search stock or industry…" value="${esc(mode.search)}">
              <span class="se-quiet">${mode.sort || mode.search || mode.filter ? '<button class="bc-btn sm" data-se-reset>Clear filters &amp; sort</button>' : 'Ranked by cross, RS and pivot gap'}</span>
            </div>
          </div>
          ${rows.length ? table(rows, selected, snap.watchlist) :
            `<div class="bc-empty">${blank} ${mode.tab !== 'Review' && subset('Review').length ? '<button class="bc-btn sm" data-se-tab="Review">See exclusions →</button>' : ''}</div>`}
          <div class="se-foot">Growth is year over year. Volume is relative to the prior 20 sessions. A dash means unavailable.</div>
        </section>
        ${inspector(selected, snap.watchlist)}
      </div>
    </div>`;
    const el = key => host.querySelector('[data-se-' + key + ']');
    const bind = (key, fn) => host.querySelectorAll('[data-se-' + key + ']').forEach(node => {
      node.onclick = () => fn(node.getAttribute('data-se-' + key));
    });
    const wrap = host.querySelector('.se-table');
    if (wrap) { wrap.scrollTop = sy; wrap.scrollLeft = sx; }
    const resetSelection = () => {
      mode.selected = '';
      if (wrap) wrap.scrollTop = 0;
      refresh();
    };
    bind('tab', tab => { mode.tab = tab; resetSelection(); });
    bind('panel', key => { mode.panel = mode.panel === key ? '' : key; refresh(); });
    bind('reset', () => { mode.search = mode.sort = mode.filter = ''; resetSelection(); });
    bind('sort', key => {
      mode.direction = key === mode.sort ? -mode.direction : ['symbol','stage','estRiskPct'].includes(key) ? 1 : -1;
      mode.sort = key;
      resetSelection();
    });
    el('filter').onchange = e => { mode.filter = e.target.value; resetSelection(); };
    if (caret != null) {
      el('search').focus({ preventScroll: true });
      el('search').setSelectionRange(caret, caret);
    }
    el('search').oninput = e => { mode.search = e.target.value; resetSelection(); };
    bind('pick', symbol => {
      mode.selected = symbol;
      refresh();
      const detail = host.querySelector('.se-detail');
      if (detail && matchMedia('(max-width: 1060px)').matches) {
        detail.focus({ preventScroll: true });
        detail.scrollIntoView({ block: 'start' });
      }
    });
    bind('back', () => {
      host.querySelector('.se-filters')?.scrollIntoView({ block: 'start' });
      wrap?.focus({ preventScroll: true });
    });
    bind('go', targetRoute => BC.openStock(selected.symbol, {
      targetRoute, originRoute: 'radar', originTitle: 'Swing shortlist', label: 'Swing shortlist', list: rows.map(r => r.symbol),
    }));
    bind('star', () => { BC.addToWatchlist(selected.symbol, !snap.watchlist.has(selected.symbol)); refresh(); });
    bind('retry', () => {
      const url = new URL(location.href);
      url.searchParams.set('setup', 'swing');
      url.hash = 'radar';
      history.replaceState(history.state, '', url);
      location.reload();
    });
    bind('csv', () => exportRows(rows, snap.latest));
    bind('save', () => {
      const prev = trials();
      if (pauseReason(ctx) || prev.some(t => t.session === snap.latest) || E.istDay() !== data.events.today ||
          !E.eventWindow(BC.getLiveEvents()).fresh) return refresh();
      const t = trial.freeze(ranked, snap.latest);
      if (!t) return;
      message = BC.writeStore(trial.key, [t, ...prev]) ? 'Lists saved for ' + date(t.session) + '.' : 'Unable to save. Check browser storage.';
      refresh();
    });
    bind('check', session => checkTrial(session, ctx));
  }

  window.SwingScreen = { render, mini, csvHeaders, csvValues };
})();
