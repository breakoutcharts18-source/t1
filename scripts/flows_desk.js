/* Suite 4: Enhanced FII/DII Institutional Flows, Bulk/Block Deals & Shareholding Explorer */
(() => {
  'use strict';
  const BC = window.BC;
  const DEALS_KEY = 'breakouts-fii-deals-v1';
  let tab = 'ownership';
  let ownState = { filter: 'up', horizon: 1, search: '', sort: 'fiiDelta', dir: -1, limit: 80, expanded: '' };
  let dealState = { side: 'all', exchange: 'all', search: '', view: 'agg' };
  let fetchedSeed = null;
  let fetchDone = false;

  let dealMeta = null;

  async function ensureSeedDeals(host) {
    if (fetchDone) return;
    fetchDone = true;
    try {
      const r = await fetch('./data/live-deals.json', { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j.rows)) fetchedSeed = j.rows;
        dealMeta = j;
        if (window.BCHub?.current() === 'flows') render(host);
      }
    } catch {}
  }

  function cleanDeal(row) {
    if (!row || typeof row !== 'object') return null;
    const date = String(row.date || '').trim();
    const symbol = String(row.symbol || '').trim().toUpperCase();
    const investor = String(row.investor || '').trim();
    const side = String(row.side || '').trim().toLowerCase();
    const valueCr = Number(row.valueCr);
    const exchange = String(row.exchange || 'NSE').trim().toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !symbol || !investor || !['buy', 'sell'].includes(side) || !BC.finite(valueCr) || valueCr <= 0 || !['NSE', 'BSE'].includes(exchange)) {
      return null;
    }
    return { date, symbol, name: String(row.name || symbol), investor, classification: String(row.classification || 'Unclassified disclosed client'), dealType: String(row.dealType || 'Imported'), side, valueCr, exchange };
  }

  function dealSymbolControl(symbol) {
    const match = /^BSE:(\d{1,12})$/.exec(String(symbol || '').toUpperCase());
    return match
      ? '<span class="bc-code-pill" title="BSE scrip code; chart ticker crosswalk unavailable">BSE ' + match[1] + '</span>'
      : '<button class="bc-link-sym" data-open="' + BC.esc(symbol) + '">' + BC.esc(symbol) + '</button>';
  }

  function getAllDeals() {
    const saved = BC.readStore(DEALS_KEY, []);
    const seed = fetchedSeed || [];
    const map = new Map();
    for (const r of [...seed, ...(Array.isArray(saved) ? saved : [])]) {
      const x = cleanDeal(r);
      if (!x) continue;
      map.set([x.date, x.symbol, x.investor.toLowerCase(), x.side, x.exchange].join('|'), x);
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.valueCr - a.valueCr);
  }

  function computeOwnershipRows(horizon) {
    const snap = BC.getMcSnapshot();
    const h = snap.h || {}, m = snap.m || {};
    const valid = v => typeof v === 'number' && BC.finite(v) && v >= 0 && v <= 100;
    const priorQuarter = qe => {
      const year = Number(qe.slice(0, 4)), month = Number(qe.slice(5, 7));
      const previousMonth = month === 3 ? 12 : month - 3;
      const previousYear = month === 3 ? year - 1 : year;
      const day = previousMonth === 3 || previousMonth === 12 ? '31' : '30';
      return previousYear + '-' + String(previousMonth).padStart(2, '0') + '-' + day;
    };
    const rows = []; let historySymbols = 0, currentFiiSymbols = 0;
    for (const [sym, rawHist] of Object.entries(h)) {
      if (!Array.isArray(rawHist)) continue;
      const byQuarter = new Map();
      for (const r of rawHist) if (Array.isArray(r) && /^\d{4}-(03-31|06-30|09-30|12-31)$/.test(r[0]) && !byQuarter.has(r[0])) byQuarter.set(r[0], r);
      const hist = [...byQuarter.values()].sort((a, b) => b[0].localeCompare(a[0]));
      if (hist.length > horizon) historySymbols++;
      if (!hist.length || !valid(hist[0][2])) continue;
      currentFiiSymbols++;
      let bDate = hist[0][0]; for (let i = 0; i < horizon; i++) bDate = priorQuarter(bDate);
      const a = hist[0], b = byQuarter.get(bDate);
      if (!b || !valid(b[2])) continue;
      const fiiDelta = Math.round((a[2] - b[2]) * 100) / 100;
      const diiCur = valid(a[3]) ? a[3] : null;
      const diiDelta = valid(a[3]) && valid(b[3]) ? Math.round((a[3] - b[3]) * 100) / 100 : null;
      let streak = 0;
      for (let i = 0; i < hist.length - 1; i++) {
        if (priorQuarter(hist[i][0]) !== hist[i + 1][0]) break;
        if (valid(hist[i][2]) && valid(hist[i + 1][2]) && hist[i][2] > hist[i + 1][2]) streak++; else break;
      }
      rows.push({ symbol: sym, name: m[sym]?.[0] || sym, period: a[0], prevPeriod: b[0], fiiCur: a[2], fiiPrev: b[2], fiiDelta, diiCur, diiDelta, streak, promoter: valid(a[1]) ? a[1] : null, hist });
    }
    return { rows, date: snap.date, rawSymbols: Object.keys(h).length, historySymbols, currentFiiSymbols, archiveMeta: snap.ownershipArchive || null };
  }
  function miniTrendSVG(hist) {
    const pts = [...hist].slice(0, 6).reverse().map(r => r[2]).filter(v => typeof v === 'number' && BC.finite(v));
    if (pts.length < 2) return '';
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const W = 54, H = 18;
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${pts.map((v, i) => {
      const bw = Math.floor((W - 6) / pts.length) - 2;
      const h = Math.max(2, ((v - lo) / span) * (H - 4) + 2);
      return `<rect x="${2 + i * (bw + 2)}" y="${(H - h).toFixed(1)}" width="${Math.max(3, bw)}" height="${h.toFixed(1)}" rx="1.5" fill="var(--bc-accent)" opacity="${i === pts.length - 1 ? 1 : 0.45}"/>`;
    }).join('')}</svg>`;
  }

  function divergingBarsSVG(aggList) {
    const items = [...aggList].sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 10);
    if (!items.length) return '<div class="bc-empty">No deals match the current filters.</div>';
    const maxAbs = Math.max(1, ...items.map(x => Math.abs(x.net)));
    const W = 640, rowH = 27, H = items.length * rowH + 22, cx = 370, half = 135;
    const dark = document.documentElement.dataset.theme === 'dark';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Net institutional bulk deal flows by stock">
      <line x1="${cx}" y1="4" x2="${cx}" y2="${H - 8}" stroke="${dark ? '#334657' : '#c2cfd8'}" stroke-width="1"/>
      ${items.map((x, i) => {
        const y = 10 + i * rowH;
        const bw = Math.max(3, (Math.abs(x.net) / maxAbs) * half);
        const bx = x.net >= 0 ? cx : cx - bw;
        const fill = x.net >= 0 ? (dark ? '#54d5af' : '#0d7a58') : (dark ? '#f4838d' : '#b93847');
        const label = x.symbol.length > 14 ? x.symbol.slice(0, 13) + '…' : x.symbol;
        return `<text x="128" y="${y + 13}" text-anchor="end" font-size="11" font-weight="640" fill="currentColor">${BC.esc(label)}</text>
          <rect x="${bx.toFixed(1)}" y="${y + 2}" width="${bw.toFixed(1)}" height="16" rx="3" fill="${fill}" opacity="0.88"/>
          <text x="${x.net >= 0 ? (bx + bw + 7).toFixed(1) : (bx - 7).toFixed(1)}" y="${y + 13}" text-anchor="${x.net >= 0 ? 'start' : 'end'}" font-size="10.4" font-weight="640" fill="${fill}">${BC.fmtSigned(x.net, 1)} cr</text>`;
      }).join('')}
    </svg>`;
  }

  function aggregateDeals(deals) {
    const map = new Map();
    for (const r of deals) {
      const cur = map.get(r.symbol) || { symbol: r.symbol, name: r.name, buy: 0, sell: 0, count: 0, investors: new Set(), lastDate: r.date };
      cur[r.side] += r.valueCr;
      cur.count++;
      cur.investors.add(r.investor);
      if (r.date > cur.lastDate) cur.lastDate = r.date;
      map.set(r.symbol, cur);
    }
    return [...map.values()].map(x => ({ ...x, net: Math.round((x.buy - x.sell) * 100) / 100, invCount: x.investors.size })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  }

  function render(host) {
    ensureSeedDeals(host);
    const { rows: allOwn, date: mcDate, rawSymbols, historySymbols, currentFiiSymbols, archiveMeta } = computeOwnershipRows(ownState.horizon);
    const allDeals = getAllDeals();
    const officialDeals = (fetchedSeed || []).map(cleanDeal).filter(Boolean);
    const totalBuy = officialDeals.filter(d => d.side === 'buy').reduce((s, d) => s + d.valueCr, 0);
    const totalSell = officialDeals.filter(d => d.side === 'sell').reduce((s, d) => s + d.valueCr, 0);
    const netFlow = totalBuy - totalSell;
    const officialFeedReady = !!dealMeta && Array.isArray(dealMeta.rows);
    const fiiUp = allOwn.filter(r => r.fiiDelta > 0).length;
    const fiiDown = allOwn.filter(r => r.fiiDelta < 0).length;
    const dualUp = allOwn.filter(r => r.fiiDelta > 0 && r.diiDelta > 0).length;
    const streaks = allOwn.filter(r => r.streak >= 3).length;

    let body = '';
    if (tab === 'ownership') {
      const q = ownState.search.trim().toLowerCase();
      const filtered = allOwn.filter(r => {
        if (ownState.filter === 'up' && !(r.fiiDelta > 0)) return false;
        if (ownState.filter === 'both' && !(r.fiiDelta > 0 && r.diiDelta > 0)) return false;
        if (ownState.filter === 'streak' && r.streak < 2) return false;
        if (ownState.filter === 'down' && !(r.fiiDelta < 0)) return false;
        if (q && !(r.symbol + ' ' + r.name).toLowerCase().includes(q)) return false;
        return true;
      }).sort((a, b) => {
        if (ownState.sort === 'symbol') return ownState.dir * a.symbol.localeCompare(b.symbol);
        const va = BC.finite(a[ownState.sort]) ? a[ownState.sort] : -999;
        const vb = BC.finite(b[ownState.sort]) ? b[ownState.sort] : -999;
        return ownState.dir * (va - vb);
      });
      const arrow = k => (ownState.sort === k ? (ownState.dir > 0 ? ' ↑' : ' ↓') : '');
      body = `<section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
          <div class="bc-controls">
            ${[['up', 'FII ↑'], ['both', 'FII & DII ↑'], ['streak', 'Streak ≥ 2Q'], ['down', 'FII ↓'], ['all', 'All']].map(([k, l]) => `<button class="bc-btn sm ${ownState.filter === k ? 'active' : ''}" data-ofilter="${k}">${l}</button>`).join('')}
            <select class="bc-select" id="bcOwnHor" style="height:30px">
              <option value="1" ${ownState.horizon === 1 ? 'selected' : ''}>1Q change</option>
              <option value="2" ${ownState.horizon === 2 ? 'selected' : ''}>2Q change</option>
              <option value="4" ${ownState.horizon === 4 ? 'selected' : ''}>4Q (YoY) change</option>
            </select>
          </div>
          <div class="bc-controls">
            <input class="bc-input" id="bcOwnSearch" value="${BC.esc(ownState.search)}" placeholder="Search company…" style="height:30px;width:190px">
            <button class="bc-btn sm" id="bcOwnCsv">CSV</button>
          </div>
        </div>
        <div class="bc-panel-meta" style="margin-bottom:10px">${filtered.length.toLocaleString('en-IN')} matching stocks · ${allOwn.length.toLocaleString('en-IN')} comparable of ${rawSymbols.toLocaleString('en-IN')} companies · ${historySymbols.toLocaleString('en-IN')} with quarter records · ${currentFiiSymbols.toLocaleString('en-IN')} with a valid latest FII value · Snapshot ${BC.esc(mcDate || '—')} · Changes in percentage points (pp). Click row to view quarterly history.${archiveMeta ? ' Historical enrichment: ' + Number(archiveMeta.historical_rows_added || 0).toLocaleString('en-IN') + ' archive rows added from ' + BC.esc(archiveMeta.source || 'public NSE-derived archive') + '; checked ' + BC.esc(archiveMeta.checked_at_utc || 'timestamp unavailable') + '.' : ''}${allOwn.length ? '' : ' No comparable filings are available; zero results are not evidence of zero institutional activity.'}</div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr>
              <th data-osort="symbol">Stock${arrow('symbol')}</th>
              <th>Trend</th>
              <th class="num" data-osort="fiiCur">FII %${arrow('fiiCur')}</th>
              <th class="num" data-osort="fiiDelta">FII Δ${arrow('fiiDelta')}</th>
              <th class="num" data-osort="diiCur">DII %${arrow('diiCur')}</th>
              <th class="num" data-osort="diiDelta">DII Δ${arrow('diiDelta')}</th>
              <th class="num" data-osort="streak">Streak${arrow('streak')}</th>
              <th class="num">Action</th>
            </tr></thead>
            <tbody>
              ${filtered.slice(0, ownState.limit).map(r => {
                const exp = ownState.expanded === r.symbol;
                const filingIndex = archiveMeta?.symbol_filing_indexes?.[r.symbol]?.filing_index_url || '';
                const safeIndex = filingIndex.startsWith('https://raw.githubusercontent.com/aditya-jha/nse-historical-membership/main/') ? filingIndex : '';
                return `<tr data-exp="${BC.esc(r.symbol)}" style="cursor:pointer">
                  <td><strong>${BC.esc(r.symbol)}</strong><div class="muted">${BC.esc(r.name.slice(0, 34))}</div></td>
                  <td>${miniTrendSVG(r.hist)}</td>
                  <td class="num">${BC.fmt(r.fiiCur, 2)}%</td>
                  <td class="num ${BC.clsSign(r.fiiDelta)}">${BC.fmtSigned(r.fiiDelta, 2)}</td>
                  <td class="num">${r.diiCur !== null ? BC.fmt(r.diiCur, 2) + '%' : '—'}</td>
                  <td class="num ${BC.clsSign(r.diiDelta)}">${r.diiDelta !== null ? BC.fmtSigned(r.diiDelta, 2) : '—'}</td>
                  <td class="num">${r.streak ? `<span class="bc-pill pos">${r.streak}Q</span>` : '—'}</td>
                  <td class="num"><button class="bc-btn sm" data-open="${BC.esc(r.symbol)}">Chart</button></td>
                </tr>
                ${exp ? `<tr style="background:var(--bc-surface-2)"><td colspan="8" style="padding:12px 16px">
                   <div style="font-size:12px;font-weight:660;margin-bottom:6px">${BC.esc(r.symbol)} — Shareholding History ${safeIndex ? `· <a href="${BC.esc(safeIndex)}" target="_blank" rel="noopener noreferrer">Filing index / revision history ↗</a>` : ''}</div>
                  <div class="bc-table-wrap"><table class="bc-table">
                     <thead><tr><th>Quarter</th><th>Filed</th><th class="num">Promoter %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Public %</th><th>Evidence</th></tr></thead>
                     <tbody>${r.hist.slice(0, 8).map(q => { const xurl = typeof q[10] === 'string' && /^https:\/\/nsearchives\.nseindia\.(?:com|in)\//.test(q[10]) ? q[10] : ''; return `<tr><td>${BC.esc(q[0])}</td><td>${BC.esc(typeof q[8] === 'string' ? q[8] : 'Archive')}</td><td class="num">${BC.finite(q[1]) ? BC.fmt(q[1], 2) + '%' : '—'}</td><td class="num">${BC.finite(q[2]) ? BC.fmt(q[2], 2) + '%' : '—'}</td><td class="num">${BC.finite(q[3]) ? BC.fmt(q[3], 2) + '%' : '—'}</td><td class="num">${BC.finite(q[4]) ? BC.fmt(q[4], 2) + '%' : '—'}</td><td>${xurl ? `<a href="${BC.esc(xurl)}" target="_blank" rel="noopener noreferrer">NSE XBRL ↗</a>` : 'Historical archive'}</td></tr>`; }).join('')}</tbody>
                  </table></div>
                </td></tr>` : ''}`;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${filtered.length > ownState.limit ? `<div style="text-align:center;margin-top:12px"><button class="bc-btn sm" id="bcOwnMore">Show more (${filtered.length - ownState.limit} remaining)</button></div>` : ''}
      </section>`;
    } else if (tab === 'deals') {
      const q = dealState.search.trim().toLowerCase();
      const filteredDeals = allDeals.filter(d => {
        if (dealState.side !== 'all' && d.side !== dealState.side) return false;
        if (dealState.exchange !== 'all' && d.exchange !== dealState.exchange) return false;
        if (q && !(d.symbol + ' ' + d.name + ' ' + d.investor).toLowerCase().includes(q)) return false;
        return true;
      });
      const agg = aggregateDeals(filteredDeals);
      body = `
        <div class="bc-grid-2">
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Net Flow by Stock (₹ cr)</h2><span class="bc-panel-meta">Official NSE/BSE feeds + separately retained local imports</span></div>
            <div class="bc-svg-box">${divergingBarsSVG(agg)}</div>
          </section>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Import Bulk / Block Deals</h2><span class="bc-panel-meta">JSON or CSV · saved locally</span></div>
            <p class="bc-sub" style="margin-bottom:10px">Append your own NSE/BSE bulk or block deal rows. Format: <code>date,symbol,name,investor,side,valueCr,exchange</code></p>
            <div class="bc-controls">
              <label class="bc-btn primary" style="cursor:pointer">Import CSV / JSON<input type="file" id="bcDealsImport" accept=".csv,.json,text/csv,application/json" hidden></label>
              <button class="bc-btn" id="bcDealsExport">Export Saved</button>
              <button class="bc-btn danger sm" id="bcDealsClear">Clear Local</button>
            </div>
            <p class="bc-note" style="margin-top:12px">Official NSE/BSE snapshot: ${officialFeedReady ? (officialDeals.length + ' validated rows · checked ' + BC.esc(dealMeta.checked_at_utc || 'timestamp unavailable')) : 'not available; no official flow is calculated'}. NSE rolling 366-day history; BSE ${BC.esc(dealMeta?.sources?.BSE?.status || 'not verified')} (${Number(dealMeta?.sources?.BSE?.rows || 0).toLocaleString('en-IN')} rows, current-day tables only). Disclosed clients are not presumed to be FII/DII. Local imports are shown in the ledger but excluded from the official KPI.</p>
          </section>
        </div>
        <section class="bc-panel">
          <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px">
            <div class="bc-controls">
              <button class="bc-btn sm ${dealState.view === 'agg' ? 'active' : ''}" data-dview="agg">By Stock (${agg.length})</button>
              <button class="bc-btn sm ${dealState.view === 'raw' ? 'active' : ''}" data-dview="raw">Deal Ledger (${filteredDeals.length})</button>
              <select class="bc-select" id="bcDealSide" style="height:30px"><option value="all">Buy &amp; Sell</option><option value="buy" ${dealState.side === 'buy' ? 'selected' : ''}>Buy only</option><option value="sell" ${dealState.side === 'sell' ? 'selected' : ''}>Sell only</option></select>
              <select class="bc-select" id="bcDealEx" style="height:30px"><option value="all">NSE &amp; BSE</option><option value="NSE" ${dealState.exchange === 'NSE' ? 'selected' : ''}>NSE</option><option value="BSE" ${dealState.exchange === 'BSE' ? 'selected' : ''}>BSE</option></select>
            </div>
            <input class="bc-input" id="bcDealSearch" value="${BC.esc(dealState.search)}" placeholder="Search stock or investor…" style="height:30px;width:210px">
          </div>
          <div class="bc-table-wrap">
            ${dealState.view === 'agg' ? `<table class="bc-table">
              <thead><tr><th>Stock</th><th class="num">Deals</th><th class="num">Buy ₹ cr</th><th class="num">Sell ₹ cr</th><th class="num">Net ₹ cr</th><th>Last Date</th></tr></thead>
              <tbody>${agg.map(x => `<tr><td>${dealSymbolControl(x.symbol)}<div class="muted">${BC.esc(x.name)} · ${x.invCount} investor(s)</div></td><td class="num">${x.count}</td><td class="num bc-pos">${BC.fmt(x.buy, 2)}</td><td class="num bc-neg">${BC.fmt(x.sell, 2)}</td><td class="num ${BC.clsSign(x.net)}">${BC.fmtSigned(x.net, 2)}</td><td>${x.lastDate}</td></tr>`).join('')}</tbody>
            </table>` : `<table class="bc-table">
              <thead><tr><th>Date</th><th>Type</th><th>Stock</th><th>Disclosed client</th><th>Exch</th><th>Side</th><th class="num">Value ₹ cr</th></tr></thead>
              <tbody>${filteredDeals.map(d => `<tr><td>${d.date}</td><td>${BC.esc(d.dealType)}</td><td>${dealSymbolControl(d.symbol)}<div class="muted">${BC.esc(d.name)}</div></td><td>${BC.esc(d.investor)}</td><td>${d.exchange}</td><td><span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${d.side.toUpperCase()}</span></td><td class="num">${BC.fmt(d.valueCr, 2)}</td></tr>`).join('')}</tbody>
            </table>`}
          </div>
        </section>`;
    } else if (tab === 'accum') {
      const snap = BC.snapshot();
      const I = window.BCIntel;
      const ownBySym = new Map(allOwn.map(r => [r.symbol, r]));
      const dealNetBySym = new Map();
      for (const d of allDeals) dealNetBySym.set(d.symbol, (dealNetBySym.get(d.symbol) || 0) + (d.side === 'buy' ? d.valueCr : -d.valueCr));
      const evidenceRows = snap.active.map(x => {
        const bars = snap.series(x.symbol) || [];
        const ind = I?.indicatorSnapshot ? I.indicatorSnapshot(bars) : { obv: 0, off52Hi: x.near };
        const own = ownBySym.get(x.symbol);
        const dealNet = dealNetBySym.get(x.symbol) || 0;
        const signals = [];
        let biasScore = 0;
        if (BC.finite(x.rvol) && x.rvol >= 1.5 && BC.finite(x.change) && x.change > 0) { biasScore += 2; signals.push(`Up-day vol ${BC.fmt(x.rvol, 2)}×`); }
        if (BC.finite(x.rvol) && x.rvol >= 1.5 && BC.finite(x.change) && x.change < 0) { biasScore -= 2; signals.push(`Down-day vol ${BC.fmt(x.rvol, 2)}×`); }
        if (ind.obv > 0) { biasScore += 1; signals.push('OBV rising'); }
        else if (ind.obv < 0) { biasScore -= 1; signals.push('OBV falling'); }
        if (own && own.fiiDelta > 0 && own.diiDelta > 0) { biasScore += 2; signals.push(`FII+DII ↑ (${BC.fmtSigned(own.fiiDelta, 1)}/${BC.fmtSigned(own.diiDelta, 1)} pp)`); }
        else if (own && own.fiiDelta > 0) { biasScore += 1; signals.push(`FII ↑ ${BC.fmtSigned(own.fiiDelta, 1)} pp`); }
        else if (own && own.fiiDelta < -0.5) { biasScore -= 1; signals.push(`FII ↓ ${BC.fmtSigned(own.fiiDelta, 1)} pp`); }
        if (dealNet > 0) { biasScore += 1; signals.push(`Net bulk +₹${BC.fmt(dealNet, 1)}cr`); }
        else if (dealNet < 0) { biasScore -= 1; signals.push(`Net bulk ₹${BC.fmt(dealNet, 1)}cr`); }
        const label = biasScore >= 2 ? 'Possible accumulation' : biasScore <= -2 ? 'Possible distribution' : 'Neutral / mixed';
        return { symbol: x.symbol, close: x.close, rvol: x.rvol, obv: ind.obv, near: x.near, fiiD: own?.fiiDelta, diiD: own?.diiDelta, dealNet, biasScore, label, signals };
      }).sort((a, b) => Math.abs(b.biasScore) - Math.abs(a.biasScore) || b.biasScore - a.biasScore);

      body = `<div class="bc-note info" style="margin-bottom:10px"><strong>Evidence disclosure:</strong> Combines price-volume proxies (RVOL, OBV), reported quarterly FII/DII ownership changes, and verified bulk deals. OHLCV data alone <em>cannot</em> prove institutional intent.</div>
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Accumulation &amp; Distribution Evidence (${evidenceRows.length})</h2><span class="bc-panel-meta">Active universe tape + quarterly filings</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Assessment</th><th class="num">Close ₹</th><th class="num">RVOL</th><th>OBV</th><th class="num">Off 52W</th><th class="num">FII Δ</th><th>Supporting Evidence</th></tr></thead>
            <tbody>${evidenceRows.slice(0, 60).map(r => `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button></td>
              <td><span class="bc-pill ${r.biasScore >= 2 ? 'pos' : r.biasScore <= -2 ? 'neg' : ''}">${BC.esc(r.label)}</span></td>
              <td class="num">${BC.fmt(r.close, 2)}</td>
              <td class="num">${BC.finite(r.rvol) ? BC.fmt(r.rvol, 2) + '×' : '—'}</td>
              <td class="${r.obv > 0 ? 'bc-pos' : r.obv < 0 ? 'bc-neg' : 'muted'}">${r.obv > 0 ? 'Rising' : r.obv < 0 ? 'Falling' : 'Flat'}</td>
              <td class="num">${BC.fmtSigned(r.near, 1, '%')}</td>
              <td class="num ${BC.clsSign(r.fiiD)}">${BC.finite(r.fiiD) ? BC.fmtSigned(r.fiiD, 2, ' pp') : '—'}</td>
              <td class="muted" style="white-space:normal;min-width:190px">${BC.esc(r.signals.join(' · ') || 'No strong signal')}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>`;
    }

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Smart Money &amp; Ownership</div>
          <h1>FII / DII Flows &amp; Institutional Activity</h1>
          <p class="bc-sub">Screen ${allOwn.length.toLocaleString('en-IN')} companies for quarterly institutional ownership changes, bulk/block deals, and combined price-volume accumulation/distribution evidence.</p>
        </div>
        <div class="bc-head-actions">
          <button class="bc-btn" id="bcOpenLegacyFii">Live Filing Dialog</button>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>FII Increased (${ownState.horizon}Q)</small><strong class="bc-pos">${fiiUp.toLocaleString('en-IN')}</strong><span>vs ${fiiDown.toLocaleString('en-IN')} decreased</span></div>
        <div class="bc-kpi"><small>Dual FII + DII Increased</small><strong class="bc-pos">${dualUp.toLocaleString('en-IN')}</strong><span>Simultaneous accumulation</span></div>
        <div class="bc-kpi"><small>Streaks (≥ 3 Quarters)</small><strong style="color:var(--bc-info)">${streaks.toLocaleString('en-IN')}</strong><span>Consecutive FII raises</span></div>
        <div class="bc-kpi"><small>Bulk / Block Net Flow · NSE rolling 1Y</small><strong class="${BC.clsSign(netFlow)}">${officialFeedReady ? BC.fmtSigned(netFlow, 1) + ' cr' : 'Feed unavailable'}</strong><span>${officialFeedReady ? (officialDeals.length + ' official NSE rows · Buy ₹' + BC.fmt(totalBuy, 1) + ' / Sell ₹' + BC.fmt(totalSell, 1) + ' cr') : 'No verified official snapshot · BSE pending'} · Local imports excluded from this KPI</span></div>
      </div>

      <div class="bc-tabs">
        <button class="${tab === 'ownership' ? 'active' : ''}" data-ftab="ownership">Shareholding Explorer</button>
        <button class="${tab === 'deals' ? 'active' : ''}" data-ftab="deals">Bulk &amp; Block Deals (${allDeals.length})</button>
        <button class="${tab === 'accum' ? 'active' : ''}" data-ftab="accum">Accumulation / Distribution</button>
      </div>

      ${body}
    </div>`;

    host.querySelector('#bcOpenLegacyFii').onclick = () => document.getElementById('fiiOpen')?.click();
    host.querySelectorAll('[data-ftab]').forEach(b => b.onclick = () => { tab = b.dataset.ftab; render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const syms = [...new Set([...host.querySelectorAll('tbody [data-open]')].map(x => x.dataset.open))];
      BC.openStock(b.dataset.open, {
        list: syms.length ? syms : [b.dataset.open],
        label: `FII / DII · ${tab}`,
        originRoute: 'flows',
        originTitle: 'FII / DII',
      });
    });
    host.querySelectorAll('[data-ofilter]').forEach(b => b.onclick = () => { ownState.filter = b.dataset.ofilter; ownState.limit = 80; render(host); });
    host.querySelectorAll('[data-osort]').forEach(th => th.onclick = () => {
      const k = th.dataset.osort;
      if (ownState.sort === k) ownState.dir *= -1;
      else { ownState.sort = k; ownState.dir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    host.querySelectorAll('[data-exp]').forEach(tr => tr.onclick = e => {
      if (e.target.closest('button')) return;
      ownState.expanded = ownState.expanded === tr.dataset.exp ? '' : tr.dataset.exp;
      render(host);
    });
    const hor = host.querySelector('#bcOwnHor');
    if (hor) hor.onchange = () => { ownState.horizon = +hor.value; render(host); };
    const sr = host.querySelector('#bcOwnSearch');
    if (sr) sr.oninput = () => { ownState.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { render(host); const n = host.querySelector('#bcOwnSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const more = host.querySelector('#bcOwnMore');
    if (more) more.onclick = () => { ownState.limit += 80; render(host); };
    const csvBtn = host.querySelector('#bcOwnCsv');
    if (csvBtn) csvBtn.onclick = () => {
      const csv = BC.toCSV(['Symbol', 'Name', 'Period', 'FII %', 'FII Delta pp', 'DII %', 'DII Delta pp', 'Streak Q'], allOwn.map(r => [r.symbol, r.name, r.period, r.fiiCur, r.fiiDelta, r.diiCur ?? '', r.diiDelta ?? '', r.streak]));
      BC.downloadFile('fii-dii-ownership-' + ownState.horizon + 'Q.csv', csv, 'text/csv');
      BC.toast('Ownership CSV exported');
    };
    host.querySelectorAll('[data-dview]').forEach(b => b.onclick = () => { dealState.view = b.dataset.dview; render(host); });
    const dSide = host.querySelector('#bcDealSide'); if (dSide) dSide.onchange = () => { dealState.side = dSide.value; render(host); };
    const dEx = host.querySelector('#bcDealEx'); if (dEx) dEx.onchange = () => { dealState.exchange = dEx.value; render(host); };
    const dSr = host.querySelector('#bcDealSearch'); if (dSr) dSr.oninput = () => { dealState.search = dSr.value; clearTimeout(dSr._t); dSr._t = setTimeout(() => { render(host); const n = host.querySelector('#bcDealSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const dImp = host.querySelector('#bcDealsImport');
    if (dImp) dImp.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        let rows = [];
        if (f.name.endsWith('.json')) {
          const parsed = JSON.parse(text);
          rows = Array.isArray(parsed) ? parsed : (parsed.rows || []);
        } else {
          const lines = text.split(/\r?\n/).filter(Boolean);
          const head = lines[0].split(',').map(s => s.trim().toLowerCase());
          for (const line of lines.slice(1)) {
            const cols = line.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
            const obj = {};
            head.forEach((h, i) => { obj[h === 'valuecr' ? 'valueCr' : h] = cols[i]; });
            rows.push(obj);
          }
        }
        const valid = rows.map(cleanDeal).filter(Boolean);
        if (!valid.length) throw Error('No valid deal rows found');
        const prev = BC.readStore(DEALS_KEY, []);
        BC.writeStore(DEALS_KEY, [...(Array.isArray(prev) ? prev : []), ...valid]);
        BC.toast('Imported ' + valid.length + ' deal row(s)');
        render(host);
      } catch (err) { BC.toast('Deal import failed: ' + err.message, 'warn'); }
    };
    const dExp = host.querySelector('#bcDealsExport');
    if (dExp) dExp.onclick = () => { BC.downloadFile('fii-deals-export.json', JSON.stringify(allDeals, null, 2), 'application/json'); BC.toast('Deals exported'); };
    const dClr = host.querySelector('#bcDealsClear');
    if (dClr) dClr.onclick = () => { if (confirm('Remove locally imported deals? Built-in verified seed rows stay intact.')) { BC.writeStore(DEALS_KEY, []); render(host); } };
  }

  BC.register('flows', { render, getAllDeals, title: 'FII / DII' });
})();
