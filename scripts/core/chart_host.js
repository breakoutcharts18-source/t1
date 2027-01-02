/* Breakout Charts T1 — Core Terminal State, Remote/Local EOD Scanner & Chart Host */
'use strict';

const demo = demoData();

var mode = 'demo';
var data = {};
var metrics = [];
var filtered = [];
var selected = '';
var watchOnly = false;
var limit = 100;
var period = 252;
var weekly = false;
var showMA = true;
var showPivot = true;
var offset = 0;
var hover = null;
var drag = null;
var monochrome = false;
var rankUniverse = 0;

var remoteSnapshot = null;
var remoteCharts = Object.create(null);
var remotePending = new Map();
var extraIndex = null;
var extraChartsMeta = Object.create(null);

const key = () => mode + ':' + selected;
const rec = () => research[key()] || {};

window.T1Hooks = window.T1Hooks || {
  onMarket: new Set(),
  onStock: new Set(),
  onFilter: new Set(),
  onMode: new Set(),
};

function draw() {
  if (window.proChart?.draw) {
    window.proChart.draw();
  } else if (typeof window.__t1EnsureChart === 'function') {
    window.__t1EnsureChart();
  }
}

window.__t1SetExtraIndex = idx => {
  if (idx && idx.schema === 1 && idx.symbols && typeof idx.symbols === 'object') {
    extraIndex = idx;
    if (mode === 'actual' && ($('search')?.value.trim() || watchOnly)) renderList();
  }
};

window.__t1ExtraMeta = sym => {
  const k = String(sym || '').toUpperCase();
  return extraChartsMeta[k] || extraIndex?.symbols?.[k] || null;
};

window.__t1OpenExtraChart = (sym, meta) => {
  const k = String(sym || '').toUpperCase();
  const m = meta || extraIndex?.symbols?.[k];
  if (!k || !m) return false;
  extraChartsMeta[k] = m;
  selected = k;
  offset = 0;
  hover = null;
  renderStock();
  draw();
  remoteChart(k);
  return true;
};

function remoteMetrics() {
  const equities = Array.isArray(remoteSnapshot?.equitySymbols) ? new Set(remoteSnapshot.equitySymbols) : null;
  const nums = ['change', 'near', 'high', 'adr', 'turn', 's20', 's50', 's200', 'vol', 'rvol', 'r1', 'r2', 'r3', 'pivot', 'gap', 'ret21', 'ret63', 'raw', 'rawPast'];
  return (remoteSnapshot?.metrics || []).map(base => {
    const x = { ...base };
    for (const k of nums) if (x[k] === null || !finite(x[k])) x[k] = NaN;
    const sym = x.symbol;
    const ref = Object.hasOwn(referenceMaster, sym) ? referenceMaster[sym] : {};
    const manual = Object.hasOwn(instrumentMaster, sym) ? instrumentMaster[sym] : {};
    const suspect = /(ETF|BEES|REIT|INVIT|GILT|LIQUID|LOWVOL|^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX)/i.test(sym) || ref.excluded === true;
    x.name = manual.name || ref.name || '';
    x.industry = manual.industry || (typeof window !== 'undefined' && window.autoResearch?.sector?.(sym)) || ref.sector || '';
    x.verified = manual.type === 'equity';
    const unresolved = base.excluded === true || base.adjustmentStatus === 'unresolved';
    x.excluded = unresolved || manual.type === 'exclude' || (equities ? !equities.has(sym) : (!x.verified && suspect));
    x.mapped = x.verified || (!!x.industry && !x.excluded);
    x.quality = !x.excluded && finite(x.turn) && x.turn >= 2 && x.close >= 30;
    return x;
  });
}

const _prunedCachePrefixes = new Set();
function pruneOldChartCaches(prefix, keepName) {
  if (!('caches' in window) || _prunedCachePrefixes.has(prefix + ':' + keepName)) return;
  _prunedCachePrefixes.add(prefix + ':' + keepName);
  caches.keys().then(keys => {
    for (const name of keys) {
      if (name.startsWith(prefix) && name !== keepName) caches.delete(name).catch(() => {});
    }
  }).catch(() => {});
}

async function loadExtraChart(sym, extra) {
  const k = 'extra:' + (extraIndex?.latest || '0') + ':' + sym;
  if (remotePending.has(k)) return;
  const task = (async () => {
    const url = new URL('./eod/extra-charts/' + encodeURIComponent(sym) + '.json', location.href);
    const cacheName = 'breakouts-extra-charts-' + (extraIndex?.latest || 'v1');
    let cached = null;
    try { if ('caches' in window) { cached = await caches.open(cacheName); pruneOldChartCaches('breakouts-extra-charts-', cacheName); } } catch {}
    let response = cached ? await cached.match(url) : null;
    if (!response) response = await fetch(url, { signal: AbortSignal.timeout(12000), credentials: 'same-origin' });
    if (!response.ok) throw Error('New-listing chart HTTP ' + response.status);
    const rows = await response.clone().json();
    if (!Array.isArray(rows) || !rows.length || rows.at(-1)?.[0] !== extra.last) throw Error('Invalid extra chart history');
    let prev = '';
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 6 || eodDateError(row[0]) || row[0] <= prev || !valid(sym, row[0], row.slice(1))) {
        throw Error('Invalid extra OHLCV');
      }
      prev = row[0];
    }
    if (cached) try { await cached.put(url, response.clone()); } catch {}
    if (mode === 'actual') {
      remoteCharts[sym] = rows;
      if (selected === sym) {
        draw();
        window.swingUI?.stock?.();
        document.dispatchEvent(new Event('terminal:data-ready'));
      }
    }
  })();
  remotePending.set(k, task);
  try {
    await task;
  } catch (e) {
    if (selected === sym && mode === 'actual') notice('Chart unavailable: ' + e.message + '. Select the stock again to retry.');
  } finally {
    remotePending.delete(k);
  }
}

async function remoteChart(sym) {
  const snap = remoteSnapshot;
  if (mode !== 'actual' || !snap || !sym || remoteCharts[sym]) return;
  const expected = snap.metrics.find(x => x.symbol === sym);
  if (!expected) {
    const extra = window.__t1ExtraMeta(sym);
    if (extra) {
      extraChartsMeta[sym] = extra;
      await loadExtraChart(sym, extra);
    }
    return;
  }
  const k = snap.version + ':' + sym;
  if (remotePending.has(k)) return;
  const task = (async () => {
    const url = new URL('./eod/' + snap.version + '/charts/' + encodeURIComponent(sym) + '.json', location.href);
    const cacheName = 'breakouts-charts-' + snap.version;
    let cached = null;
    try { if ('caches' in window) { cached = await caches.open(cacheName); pruneOldChartCaches('breakouts-charts-', cacheName); } } catch {}
    let response = cached ? await cached.match(url) : null;
    if (!response) response = await fetch(url, { signal: AbortSignal.timeout(12000), credentials: 'same-origin' });
    if (!response.ok) throw Error('Chart HTTP ' + response.status);
    const rows = await response.clone().json();
    if (!Array.isArray(rows) || rows.length !== expected.n || rows.at(-1)?.[0] !== expected.date || rows.at(-1)?.[4] !== expected.close) {
      throw Error('Chart does not match radar');
    }
    let prev = '';
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 6 || eodDateError(row[0]) || row[0] <= prev || !valid(sym, row[0], row.slice(1))) {
        throw Error('Invalid chart history');
      }
      prev = row[0];
    }
    if (cached) try { await cached.put(url, response.clone()); } catch {}
    if (remoteSnapshot?.version === snap.version && mode === 'actual') {
      remoteCharts[sym] = rows;
      if (selected === sym) {
        draw();
        window.swingUI?.stock?.();
        document.dispatchEvent(new Event('terminal:data-ready'));
      }
    }
  })();
  remotePending.set(k, task);
  try {
    await task;
  } catch (e) {
    if (remoteSnapshot?.version === snap.version && selected === sym && mode === 'actual') {
      notice('Chart unavailable: ' + e.message + '. Radar retained. Select the stock again to retry.');
    }
  } finally {
    remotePending.delete(k);
  }
}

function scan() {
  const remote = mode === 'actual' && remoteSnapshot;
  const latest = remote
    ? remote.latest
    : Object.values(data).reduce((d, a) => (a.length && last(a)[0] > d ? last(a)[0] : d), '');
  metrics = remote
    ? remoteMetrics()
    : Object.entries(data).filter(([, a]) => a.length).map(([s, a]) => calc(s, a));

  if (remote) {
    const modeEl = $('mode');
    if (modeEl) modeEl.textContent = 'EOD · NSE · ' + remote.latest;
    notice('');
  }

  const marketStale = mode === 'actual' && !!eodFreshness(latest);
  const flagged = !remote && mode === 'actual' && metadata.bridgeIssues || {};
  for (const x of metrics) {
    x.unverifiedBridge = Object.hasOwn(flagged, x.symbol);
    x.stale = marketStale || x.date !== latest || x.unverifiedBridge;
  }
  const pool = metrics.filter(x => !x.stale && !x.excluded);
  if (window.Swing?.attach) Swing.attach(metrics, data, !!remote);
  if (window.Lab?.decorate) Lab.decorate(metrics, data, mode === 'demo', !!remote);

  rankUniverse = rankRows(pool, 'raw', 'rs');
  const pastPool = pool.filter(x => finite(x.rawPast) && finite(x.raw));
  rankRows(pastPool, 'rawPast', 'pastRS');
  rankRows(pastPool, 'raw', 'matchedRS');
  for (const x of metrics) {
    if (x.stale) {
      for (const k of ['ready', 'forming', 'triggered', 'extended', 'power', 'vcp', 'tight', 'dry', 'inside', 'nearFlag']) x[k] = false;
    }
    x.rsDelta = x.pastRS != null && x.matchedRS != null ? x.matchedRS - x.pastRS : null;
    x.score = x.rs == null
      ? null
      : Math.round(x.rs * 0.35 + (x.trend ? 15 : 0) + (x.rising ? 5 : 0) + (x.nearFlag ? 15 : 0) + (x.contraction ? 15 : 0) + (x.dry ? 10 : 0) + (x.tight ? 5 : 0));
  }

  const good = pool.filter(x => x.quality);
  const breadth = good.filter(x => finite(x.s50));
  const summaryEl = $('summary');
  if (summaryEl) {
    summaryEl.innerHTML = [
      ['Data as of', latest || '—'],
      ['Symbols / quality', metrics.length + ' / ' + good.length],
      ['RS eligible', rankUniverse],
      ['Ready · RS ≥ 80', good.filter(x => x.ready && x.rs >= 80).length],
      ['Above SMA 50', breadth.length ? fmt(100 * breadth.filter(x => x.close > x.s50).length / breadth.length, 0) + '%' : '—'],
    ].map(([a, b]) => `<div class="stat"><small>${esc(String(a))}</small><b>${esc(String(b))}</b></div>`).join('');
    if (mode === 'actual' && latest && eodFreshness(latest)) {
      const first = summaryEl.firstElementChild;
      if (first) {
        first.querySelector('small').textContent = 'Data as of · STALE';
        first.querySelector('b').style.color = 'var(--bc-neg, #ef6461)';
        first.title = eodFreshness(latest);
      }
      notice('STALE EOD DATA · ' + eodFreshness(latest) + '. Historical research only; do not rely on stale signals for current trading.');
    }
  }

  const indSel = $('industryFilter');
  if (indSel) {
    const old = indSel.value;
    const industries = [...new Set(metrics.filter(x => !x.excluded).map(x => x.industry).filter(Boolean))].sort();
    indSel.innerHTML = '<option value="">All sectors / industries</option>' + industries.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    if (industries.includes(old)) indSel.value = old;
    const mappedCount = metrics.filter(x => x.mapped && !x.excluded).length;
    indSel.title = industries.length ? industries.length + ' classifications · ' + mappedCount + ' mapped symbols' : 'Waiting for automatic sector coverage.';
    indSel.disabled = mode === 'actual' && !industries.length;
  }

  window.swingUI?.market?.();
  window.studio?.market?.();
  window.marketStudies?.market?.();
  window.autoResearch?.refresh?.();
  window.swingPanel?.capture?.();
  for (const fn of window.T1Hooks.onMarket) { try { fn(); } catch {} }

  filter();
  if (!(remote ? (metrics.some(x => x.symbol === selected) || extraChartsMeta[selected]) : data[selected])) {
    select(filtered[0]?.symbol || '');
  } else {
    renderStock();
  }
}

function filter() {
  const rawSearch = $('search')?.value ?? '';
  const q = (window.BC?.normalizeSearch?.(rawSearch) ?? rawSearch.trim()).toUpperCase();
  const kind = $('setup')?.value || 'all';
  const minrs = +($('rs')?.value || 0);
  const liq = +($('liq')?.value || 0) || 0;
  const sort = $('sort')?.value || 'score';
  const universe = $('universe')?.value || 'quality';
  const industry = $('industryFilter')?.value || '';

  filtered = metrics.filter(x =>
    (x.symbol.includes(q) || x.name.toUpperCase().includes(q)) &&
    (!watchOnly || research[mode + ':' + x.symbol]?.star) &&
    (watchOnly || universe === 'all' || (universe === 'verified' ? x.verified && x.quality : universe === 'mapped' ? x.mapped && x.quality : x.quality)) &&
    (!industry || x.industry === industry) &&
    (kind === 'all' || (kind === 'near' ? x.nearFlag : x[kind])) &&
    (!minrs || x.rs >= minrs) &&
    (!liq || x.turn >= liq)
  );
  filtered.sort((a, b) => ((a.stale ? 1 : 0) - (b.stale ? 1 : 0)) || ((b[sort] ?? -Infinity) - (a[sort] ?? -Infinity)) || a.symbol.localeCompare(b.symbol));

  for (const fn of window.T1Hooks.onFilter) { try { fn(); } catch {} }
  renderList();
}

function renderList() {
  const rawSearch = $('search')?.value ?? '';
  const q = (window.BC?.normalizeSearch?.(rawSearch) ?? rawSearch.trim()).toUpperCase();
  let extraHits = [];
  if (mode === 'actual' && extraIndex?.symbols && (q.length >= 1 || watchOnly)) {
    const seen = new Set(filtered.map(x => x.symbol));
    const mcM = window.BC?.getMcSnapshot?.()?.m || {};
    for (const [sym, em] of Object.entries(extraIndex.symbols)) {
      if (seen.has(sym) || !em) continue;
      if (watchOnly && !research[mode + ':' + sym]?.star) continue;
      if (q) {
        const nm = String(em.name || mcM[sym]?.[0] || (Object.hasOwn(referenceMaster, sym) ? referenceMaster[sym].name : '') || '').toUpperCase();
        if (!sym.includes(q) && !nm.includes(q)) continue;
      }
      extraHits.push([sym, em]);
    }
    extraHits.sort((a, b) => (a[1].series === 'EQ' ? 0 : 1) - (b[1].series === 'EQ' ? 0 : 1) || String(b[1].first || '').localeCompare(String(a[1].first || '')) || a[0].localeCompare(b[0]));
    extraHits = extraHits.slice(0, 60);
  }
  const countEl = $('count');
  if (countEl) countEl.textContent = `${filtered.length} matches · ${Math.min(limit, filtered.length)} shown${extraHits.length ? ' · +' + extraHits.length + ' charts' : ''}`;
  const mainHtml = filtered.slice(0, limit).map(x => {
    const stageLbl = window.swingPanel?.label?.(x) || (stage(x) + (x.vcp ? ' · VCP' : x.tight ? ' · Tight' : ''));
    return `<div class="stock ${x.symbol === selected ? 'selected' : ''}" data-symbol="${esc(x.symbol)}" tabindex="0" role="button"><b>${esc(x.symbol)} ${research[mode + ':' + x.symbol]?.star ? '★' : ''}</b>${window.studio?.spark?.(data[x.symbol]) || ''}<b class="num">${fmt(x.close, 2)}</b><small class="${x.failed ? 'riskFlag' : ''}">RS ${x.rs ?? '—'} · ${esc(stageLbl)}</small><small class="num ${x.change >= 0 ? 'up' : 'down'}">${fmt(x.change, 2)}%</small></div>`;
  }).join('');
  const extraHtml = extraHits.map(([sym, em]) => `<div class="stock ${sym === selected ? 'selected' : ''}" data-symbol="${esc(sym)}" tabindex="0" role="button"><b>${esc(sym)} ${research[mode + ':' + sym]?.star ? '★' : ''}</b><b class="num">${fmt(em.close, 2)}</b><small>${esc(em.newListing ? 'New' : em.series)} · ${esc(String(em.n))}D${em.last !== extraIndex.latest ? ' · ' + esc(em.last) : ''}</small><small class="num ${finite(em.chg) && em.chg >= 0 ? 'up' : 'down'}">${finite(em.chg) ? fmt(em.chg, 2) + '%' : '—'}</small></div>`).join('');
  const listEl = $('list');
  if (listEl) listEl.innerHTML = (mainHtml + extraHtml) || '<div class="empty">No matching stocks</div>';
  if ($('more')) $('more').hidden = limit >= filtered.length;
}

function select(s) {
  selected = s;
  offset = 0;
  hover = null;
  for (const el of document.querySelectorAll('#list .stock')) {
    el.classList.toggle('selected', el.dataset.symbol === s);
  }
  renderStock();
}

function nav(d) {
  if (!filtered.length) return;
  const i = filtered.findIndex(x => x.symbol === selected);
  select(filtered[(i + d + filtered.length) % filtered.length].symbol);
}

function risk() {
  const e = +($('entry')?.value || 0);
  const s = +($('stop')?.value || 0);
  if ($('risk')) {
    $('risk').textContent = e > 0 && s > 0 && s < e
      ? 'Distance to invalidation: ' + fmt((e - s) / e * 100, 2) + '%'
      : e && s ? 'For a long setup, invalidation should be below entry.' : '';
  }
}

function saveResearch() {
  if (!selected) return;
  const r = { ...rec() };
  for (const f of ['theme', 'story', 'guidance', 'entry', 'stop', 'notes']) {
    if ($(f)) r[f] = $(f).value;
  }
  research[key()] = r;
  if ($('saved')) $('saved').textContent = persist() ? ' Saved locally' : ' Not saved';
  if ($('rightSub')) $('rightSub').textContent = mode === 'demo' ? 'Synthetic research example' : r.theme || 'Industry not classified';
}

function renderEarnings() {
  const rows = rec().earnings || [];
  if ($('earnings')) {
    $('earnings').innerHTML = rows.length
      ? '<table><thead><tr><th>Quarter</th><th>Sales YoY</th><th>EPS YoY</th><th>OPM</th><th>Source</th></tr></thead><tbody>' +
        rows.map(x => `<tr><td>${esc(x.quarter)}</td><td>${fmt(x.salesYoY)}%</td><td>${fmt(x.epsYoY)}%</td><td>${fmt(x.opm)}%</td><td>${/^https?:\/\//i.test(x.source || '') ? `<a href="${esc(x.source)}" target="_blank" rel="noopener noreferrer">Filing</a>` : esc(x.source || '—')}</td></tr>`).join('') +
        '</tbody></table>'
      : '<div class="muted">No local records. Check Financials for automatic coverage.</div>';
  }
}

function renderStock() {
  const x = metrics.find(z => z.symbol === selected);
  const em = !x ? window.__t1ExtraMeta?.(selected) : null;
  const r = rec();

  if (em && !x) {
    extraChartsMeta[selected] = em;
    const nm = em.name || window.BC?.getMcSnapshot?.()?.m?.[selected]?.[0] || (Object.hasOwn(referenceMaster, selected) ? referenceMaster[selected].name : '') || (em.newListing ? 'New NSE listing' : em.series + ' series listing');
    if ($('symbol')) $('symbol').textContent = selected;
    if ($('rightSymbol')) $('rightSymbol').textContent = selected;
    if ($('date')) $('date').textContent = `${em.last} · ${em.n} session${em.n === 1 ? '' : 's'} · ${em.newListing ? 'NEW LISTING' : em.series + ' SERIES'}${em.adjusted ? '' : ' · UNADJUSTED'}`;
    if ($('price')) $('price').textContent = '₹' + fmt(em.close, 2);
    if ($('change')) {
      $('change').textContent = finite(em.chg) ? fmt(em.chg, 2) + '%' : '—';
      $('change').className = finite(em.chg) && em.chg >= 0 ? 'up' : 'down';
    }
    if ($('star')) $('star').textContent = r.star ? '★' : '☆';
    if ($('rightSub')) $('rightSub').textContent = nm;
    if ($('chips')) $('chips').innerHTML = `<span class="chip stageChip">${em.newListing ? 'New listing' : 'Chart'} · ${esc(String(em.n))}D</span><span class="instrumentNote">${esc(em.series)} · ${em.adjusted ? 'Split/bonus adj.' : 'Raw OHLCV'}</span>`;
    if ($('checks')) $('checks').innerHTML = `<div class="check"><span class="dot"></span>Chart history active (${esc(em.first)} → ${esc(em.last)}, ${esc(String(em.n))} session${em.n === 1 ? '' : 's'}). RS and setup scans require 274 qualifying EQ sessions and a current, validated close.</div>`;
    if ($('scoreExplain')) $('scoreExplain').textContent = em.excluded ? 'Unresolved corporate action. Screening disabled.' : `Chart only · ${em.eqSessions ?? '—'} EQ sessions · Last traded ${em.last}`;
    if ($('metrics')) $('metrics').innerHTML = [['Close', '₹' + fmt(em.close, 2)], ['Day change', finite(em.chg) ? fmt(em.chg, 2) + '%' : '—'], ['Sessions', String(em.n)], ['Series', em.series], ['First bar', em.first], ['Latest bar', em.last]].map(([k, v]) => `<div class="metric"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('');
    renderEarnings();
    draw();
    remoteChart(selected);
    window.swingUI?.stock?.();
    window.studio?.stock?.();
    window.swingPanel?.stock?.();
    for (const fn of window.T1Hooks.onStock) { try { fn(); } catch {} }
    return;
  }

  if ($('symbol')) $('symbol').textContent = selected || 'No stock selected';
  if ($('rightSymbol')) $('rightSymbol').textContent = selected || '—';
  if ($('date')) $('date').textContent = x ? `${x.date} · ${x.n} sessions${x.unverifiedBridge ? ' · HISTORY CHECK' : x.stale || (mode === 'actual' && eodFreshness(x.date)) ? ' · STALE' : ''}` : 'Sync to load prices';
  if ($('price')) $('price').textContent = x ? '₹' + fmt(x.close, 2) : '—';
  if ($('change')) {
    $('change').textContent = x ? fmt(x.change, 2) + '%' : '';
    $('change').className = x?.change >= 0 ? 'up' : 'down';
  }
  if ($('star')) $('star').textContent = r.star ? '★' : '☆';
  if ($('rightSub')) $('rightSub').textContent = mode === 'demo' ? 'Synthetic research example' : x?.industry || r.theme || 'Industry not classified';
  if ($('chips')) {
    $('chips').innerHTML = x
      ? [x.rs != null ? ['RS ' + x.rs, 'rsChip', 'Relative strength percentile'] : null, [stage(x), 'stageChip', 'Current setup stage'], x.vcp ? ['VCP', 'patternChip', 'VCP candidate'] : x.tight ? ['Tight base', 'patternChip', 'Tight base'] : x.dry ? ['Dry volume', 'patternChip', 'Volume contraction'] : null].filter(Boolean).map(([a, c, t]) => `<span class="chip ${c}" title="${esc(t)}">${esc(a)}</span>`).join('') + (mode === 'actual' && !x.verified ? `<span class="instrumentNote" title="Instrument classification requires verification">${x.excluded ? 'Excluded / suspected fund' : 'Type unverified'}</span>` : '')
      : '';
  }
  if ($('checks')) {
    $('checks').innerHTML = x
      ? [[x.trend, 'Price > SMA50 > SMA200'], [x.rising, 'SMA200 rising over 20 sessions'], [x.ready, 'Within 3% below prior 20D pivot'], [x.nearFlag, 'Within 15% of 52-week high'], [x.contraction, 'Three contracting ranges'], [x.dry, '5D volume ≤ 65% of prior 50D'], [x.tight, '10D range ≤ 6%'], [x.inside, 'Prior completed week inside preceding week']].map(([yes, t]) => `<div class="check"><span class="dot ${yes ? 'yes' : ''}"></span>${t}</div>`).join('')
      : 'No price data';
  }
  if ($('scoreExplain')) $('scoreExplain').textContent = x ? `Heuristic setup score: ${x.score ?? 'not enough history'}/100 · Not a buy signal` : '—';
  if ($('metrics')) {
    $('metrics').innerHTML = x
      ? [['RS percentile', x.rs ?? '—'], ['RS change (21D)', x.rsDelta == null ? '—' : (x.rsDelta > 0 ? '+' : '') + x.rsDelta], ['1M return', fmt(x.ret21, 2) + '%'], ['3M return', fmt(x.ret63, 2) + '%'], ['Relative volume', finite(x.rvol) ? fmt(x.rvol, 2) + '×' : '—'], ['Pivot gap', finite(x.gap) ? fmt(x.gap, 2) + '%' : '—'], ['Setup score', x.score ?? '—'], ['52W high gap', x.n >= 252 ? fmt(x.near, 2) + '%' : '—'], ['ADR 20D', x.n >= 20 ? fmt(x.adr, 2) + '%' : '—'], ['Est. turnover 20D', x.n >= 20 ? '₹' + fmt(x.turn, 2) + ' cr' : '—'], ['Volume 5D/prior 50D', finite(x.vol) ? fmt(x.vol, 2) + '×' : '—'], ['20D pivot', '₹' + fmt(x.pivot, 2)], ['10D ranges', [x.r1, x.r2, x.r3].map(v => fmt(v, 1)).join(' / ') + '%']].map(([a, b]) => `<div class="metric"><small>${a}</small><b>${b}</b></div>`).join('')
      : '';
  }
  for (const field of ['theme', 'story', 'guidance', 'entry', 'stop', 'notes']) {
    if ($(field)) $(field).value = r[field] ?? '';
  }
  if ($('saved')) $('saved').textContent = '';

  renderEarnings();
  risk();
  draw();
  remoteChart(selected);
  window.swingUI?.stock?.();
  window.studio?.stock?.();
  window.swingPanel?.stock?.();
  for (const fn of window.T1Hooks.onStock) { try { fn(); } catch {} }
}

function setMode(m) {
  mode = m;
  data = m === 'demo' ? demo : remoteSnapshot ? remoteCharts : actual;
  selected = '';
  offset = 0;
  watchOnly = false;
  limit = 100;
  $('allTab')?.classList.add('active');
  $('watchTab')?.classList.remove('active');
  if ($('search')) $('search').value = '';
  if ($('setup')) $('setup').value = 'all';
  if ($('rs')) $('rs').value = '0';
  if ($('liq')) $('liq').value = '0';
  if ($('universe')) $('universe').value = 'quality';
  if ($('industryFilter')) $('industryFilter').value = '';
  const modeEl = $('mode');
  if (modeEl) {
    modeEl.textContent = m === 'demo'
      ? 'SAMPLE PRICES'
      : metadata.bridgeVersion
        ? 'EOD · CHECKED DATES'
        : metadata.adjusted
          ? (metadata.source === 'TejHQ' ? 'EOD · ADJUSTED' : 'EOD · USER-ADJUSTED')
          : 'EOD · UNADJUSTED';
    modeEl.classList.toggle('demo', m === 'demo');
  }
  notice(m === 'demo'
    ? 'Sample stocks and prices · Choose Sync to load end-of-day data.'
    : storeError || (!Object.keys(actual).length && !remoteSnapshot
      ? 'Choose Sync to load prices.'
      : metadata.bridgeVersion
        ? 'Historical adjusted + daily raw prices, continuity screened. Not fully corporate-action adjusted; verify charts and actions.'
        : metadata.adjusted
          ? (metadata.source === 'TejHQ' ? 'Adjusted prices · raw volume. Verify corporate actions and eligibility.' : 'Adjusted status is user-declared.')
          : 'Unadjusted data: verify corporate actions and eligibility.'));
  if (m === 'actual') refreshSectorReference();
  for (const fn of window.T1Hooks.onMode) { try { fn(m); } catch {} }
  scan();
  // Route listeners read metrics synchronously. Publish only after replacing demo rows.
  if (m === 'actual') window.dispatchEvent(new Event('prices-active'));
}

function preset(kind, rs, liq) {
  if ($('setup')) $('setup').value = kind;
  if ($('rs')) $('rs').value = rs;
  if ($('liq')) $('liq').value = liq;
  if ($('universe')) $('universe').value = 'quality';
  if ($('industryFilter')) $('industryFilter').value = '';
  if ($('search')) $('search').value = '';
  watchOnly = false;
  $('allTab')?.classList.add('active');
  $('watchTab')?.classList.remove('active');
  limit = 100;
  filter();
  if (filtered.length) select(filtered[0].symbol);
}

function bindChartHostEvents() {
  const cv = $('chart');
  if (cv && $('chartwrap')) {
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      period = Math.max(20, Math.min(3000, Math.round((period === 99999 ? (data[selected]?.length || 252) : period) * (e.deltaY > 0 ? 1.15 : 0.85))));
      draw();
    }, { passive: false });
    cv.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      drag = { x: e.clientX, offset };
      try { cv.setPointerCapture(e.pointerId); } catch {}
    });
    cv.addEventListener('pointermove', e => {
      const rect = cv.getBoundingClientRect();
      hover = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (drag) {
        const n = Math.min(weekly ? Math.ceil((data[selected]?.length || 0) / 5) : (data[selected]?.length || 0), weekly ? period / 5 : period);
        offset = Math.max(0, drag.offset + Math.round((e.clientX - drag.x) / Math.max(1, (rect.width - 74) / Math.max(1, n))));
      }
      draw();
    });
    cv.addEventListener('pointerup', () => drag = null);
    cv.addEventListener('pointercancel', () => drag = null);
    cv.addEventListener('pointerleave', () => { hover = null; draw(); });
    new ResizeObserver(draw).observe($('chartwrap'));
  }

  $('list')?.addEventListener('click', e => {
    const el = e.target.closest('[data-symbol]');
    if (el) {
      select(el.dataset.symbol);
      const ws = document.querySelector('.workspace');
      if (ws) ws.dataset.mobile = 'chart';
      document.querySelectorAll('.mobiletabs button').forEach(b => b.classList.toggle('active', b.dataset.mobile === 'chart'));
      draw();
    }
  });
  $('list')?.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.symbol) select(e.target.dataset.symbol); });
  for (const id of ['search', 'setup', 'rs', 'liq', 'sort', 'universe', 'industryFilter']) {
    $(id)?.addEventListener(id === 'search' || id === 'liq' ? 'input' : 'change', () => { limit = 100; filter(); });
  }
  $('more')?.addEventListener('click', () => { limit += 100; renderList(); });
  $('allTab')?.addEventListener('click', () => { watchOnly = false; $('allTab').classList.add('active'); $('watchTab')?.classList.remove('active'); filter(); });
  $('watchTab')?.addEventListener('click', () => { watchOnly = true; $('watchTab').classList.add('active'); $('allTab')?.classList.remove('active'); filter(); });
  $('scanBtn')?.addEventListener('click', scan);
  $('prev')?.addEventListener('click', () => nav(-1));
  $('next')?.addEventListener('click', () => nav(1));
  $('star')?.addEventListener('click', () => {
    if (!selected) return;
    research[key()] = { ...rec(), star: !rec().star };
    persist();
    $('star').textContent = rec().star ? '★' : '☆';
    filter();
  });

  document.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
      e.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]') ||
      (e.target.tagName === 'BUTTON' && !(window.marketStudies?.browsing && e.target.closest('.center,#deskNav,.mobiletabs')))) return;
    e.preventDefault();
    if (!$('next')?.disabled) nav(e.key === 'ArrowRight' ? 1 : -1);
  });

  document.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => {
    period = +b.dataset.period;
    offset = 0;
    document.querySelectorAll('[data-period]').forEach(x => x.classList.toggle('active', x === b));
    draw();
  }));
  $('weekly')?.addEventListener('click', () => { weekly = !weekly; $('weekly').textContent = weekly ? '1W' : '1D'; offset = 0; draw(); });
  $('ma')?.addEventListener('click', () => { showMA = !showMA; $('ma').classList.toggle('active', showMA); draw(); });
  $('pivot')?.addEventListener('click', () => { showPivot = !showPivot; $('pivot').classList.toggle('active', showPivot); draw(); });
  $('mono')?.addEventListener('click', () => { monochrome = !monochrome; $('mono').classList.toggle('active', monochrome); draw(); });
  $('reset')?.addEventListener('click', () => {
    period = 252;
    offset = 0;
    draw();
    document.querySelectorAll('[data-period]').forEach(x => x.classList.toggle('active', x.dataset.period === '252'));
  });

  $('entry')?.addEventListener('input', risk);
  $('stop')?.addEventListener('input', risk);
  $('saveNote')?.addEventListener('click', saveResearch);
  $('leaderPreset')?.addEventListener('click', () => preset('all', '90', 5));
  $('prePreset')?.addEventListener('click', () => preset('ready', '80', 2));
  $('clearPreset')?.addEventListener('click', () => preset('all', '0', 0));

  $('dataBtn')?.addEventListener('click', () => {
    if ($('dataDetails')) {
      $('dataDetails').textContent = `Saved symbols: ${Object.keys(actual).length}. Source: ${metadata.latestProvider || metadata.source || 'Imported files'}. Adjustment: ${metadata.bridgeVersion ? 'Historical adjusted / recent raw; continuity screened' : metadata.adjusted === null ? 'unknown' : metadata.adjusted ? 'user-confirmed adjusted' : 'unadjusted'}. Storage: ${storeError || 'local browser, not synced'}.`;
    }
    $('dataDialog')?.showModal();
  });
  $('closeData')?.addEventListener('click', () => $('dataDialog')?.close());
  $('exportResearch')?.addEventListener('click', () => download('breakouts-research.json', research));
  $('backupData')?.addEventListener('click', () => download('breakouts-eod.json', { format: 'breakouts-eod-v1', adjusted: metadata.adjusted, data: actual }));
  $('clearActual')?.addEventListener('click', async () => {
    if (!confirm('Clear saved prices in this browser? Research notes are retained.')) return;
    try {
      await writeDB({}, { adjusted: null }, true);
      actual = {};
      metadata = { adjusted: null };
      $('dataDialog')?.close();
      setMode('actual');
    } catch (e) {
      notice(e.message);
    }
  });

  document.querySelectorAll('.mobiletabs button').forEach(b => b.addEventListener('click', () => {
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.mobile = b.dataset.mobile;
    document.querySelectorAll('.mobiletabs button').forEach(x => x.classList.toggle('active', x === b));
    draw();
  }));
}

bindChartHostEvents();

(async () => {
  setMode('demo');
  try {
    db = await openDB();
    const hasCachedServerEod = !!window.__t1HasCachedServerEod?.();
    await loadDB(!hasCachedServerEod);
    storageReady = true;
    if (Object.keys(actual).length && !hasCachedServerEod) setMode('actual');
  } catch (e) {
    storeError = 'Local data storage unavailable: ' + e.message;
    notice(storeError);
  } finally {
    window.dispatchEvent(new Event('prices-ready'));
  }
})();
