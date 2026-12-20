/* Suite: Smart Money Radar (#radar) — cross-sectional price-volume & SMC structure scanner.
 * Market Lab inspired layout: left sector chips, strongest/weakest waterfall strip, 9 filter views.
 * Labels are strictly rule-based OHLCV heuristics — NOT confirmed institutional buying.
 */
(() => {
  'use strict';
  const BC = window.BC;
  const state = { filter: 'all', sector: '', search: '', sortKey: 'score', sortDir: -1, limit: 60 };
  let cache = { key: '', rows: [], sectors: [], strongest: [], weakest: [] };

  function smcFor(bars) {
    if (!window.SmartMoney?.analyze || !Array.isArray(bars) || bars.length < 35) return null;
    try {
      const a = window.SmartMoney.analyze(bars);
      return a.error ? null : a;
    } catch { return null; }
  }

  function obvTrend(bars) {
    if (!Array.isArray(bars) || bars.length < 22) return 0;
    let obv = 0, obv20 = 0;
    const start = Math.max(1, bars.length - 45);
    for (let i = start; i < bars.length; i++) {
      if (bars[i][4] > bars[i - 1][4]) obv += bars[i][5];
      else if (bars[i][4] < bars[i - 1][4]) obv -= bars[i][5];
      if (i === bars.length - 21) obv20 = obv;
    }
    return obv > obv20 ? 1 : obv < obv20 ? -1 : 0;
  }

  function buildData(snap) {
    const key = `${snap.mode}|${snap.latest}|${snap.active.length}`;
    if (cache.key === key) return cache;

    const strongSectors = new Set(snap.sectors.filter(s => s.quadrant === 'Leading' || s.quadrant === 'Improving').map(s => s.name));
    const secMap = new Map(snap.sectors.map(s => [s.name, s]));
    const symToSector = new Map();
    for (const s of snap.sectors) for (const m of (s.members || [])) symToSector.set(m.symbol, s.name);
    const rows = [];

    for (const x of snap.active) {
      if (x.stale || x.excluded) continue;
      const bars = snap.series(x.symbol) || [];
      const r1 = BC.finite(x.change) ? x.change : (bars.length >= 2 && bars.at(-2)[4] > 0 ? (bars.at(-1)[4] / bars.at(-2)[4] - 1) * 100 : NaN);
      const r5 = bars.length >= 6 && bars.at(-6)[4] > 0 ? (bars.at(-1)[4] / bars.at(-6)[4] - 1) * 100 : NaN;
      const r21 = BC.finite(x.ret21) ? x.ret21 : NaN;
      const maAligned = BC.finite(x.s20) && BC.finite(x.s50) && BC.finite(x.s200) && x.close > x.s20 && x.s20 > x.s50 && x.s50 > x.s200;
      const near52 = BC.finite(x.near) && x.near >= -5;
      const volExp = BC.finite(x.rvol) && x.rvol >= 1.5;
      const unusualVol = BC.finite(x.rvol) && x.rvol >= 2.2;
      const rsLeader = BC.finite(x.rs) && x.rs >= 80;
      const momImp = BC.finite(x.rsDelta) && x.rsDelta >= 5;
      const secName = x.industry || symToSector.get(x.symbol) || '';
      const secLead = strongSectors.has(secName);
      const pullback = BC.finite(x.s20) && BC.finite(x.s50) && x.close > x.s50 && x.close >= x.s20 * 0.985 && x.close <= x.s20 * 1.03 && BC.finite(r21) && r21 > 0 && !x.failed;
      const weak = BC.finite(x.rs) && x.rs <= 25 && BC.finite(x.s50) && x.close < x.s50;
      const bo = !!x.triggered && !x.failed;
      const approaching = (!!x.ready || !!x.vcp) && !x.failed;
      const obv = obvTrend(bars);
      const smc = smcFor(bars);
      const hasBos = smc?.event && smc.event !== 'No confirmed structure break';
      const hasChoch = hasBos && smc.event.includes('CHoCH');
      const hasSweep = (smc?.sweeps?.length || 0) > 0;
      const hasOb = (smc?.openBlocks?.length || 0) > 0;
      const hasFvg = (smc?.activeFvg?.length || 0) > 0;

      // Transparent composite heuristic rank (0..100 scale, inspectable reasons!)
      const reasons = [];
      let score = 0;
      if (rsLeader) { score += 20; reasons.push(`RS ${x.rs}`); }
      if (bo) { score += 20; reasons.push('20D breakout'); }
      else if (approaching) { score += 16; reasons.push(x.vcp ? 'VCP tightening' : 'Near pivot'); }
      if (unusualVol) { score += 16; reasons.push(`Unusual vol ${BC.fmt(x.rvol, 1)}×`); }
      else if (volExp) { score += 11; reasons.push(`Vol exp ${BC.fmt(x.rvol, 1)}×`); }
      if (maAligned) { score += 12; reasons.push('MA 20>50>200'); }
      if (near52) { score += 10; reasons.push(`${BC.fmt(x.near, 1)}% off 52W hi`); }
      if (momImp) { score += 8; reasons.push(`RS Δ +${x.rsDelta}`); }
      if (secLead) { score += 7; reasons.push(`${secName} ${secMap.get(secName)?.quadrant}`); }
      if (obv > 0) { score += 4; reasons.push('OBV rising'); }
      if (hasBos) { score += 8; reasons.push(hasChoch ? 'CHoCH' : 'BOS'); }
      if (hasSweep) { score += 6; reasons.push('Liq sweep'); }
      if (x.failed) { score -= 25; reasons.push('Failed breakout'); }

      rows.push({
        symbol: x.symbol,
        name: x.name || '',
        sector: secName,
        close: x.close,
        r1, r5, r21,
        rvol: x.rvol,
        rs: x.rs,
        rsDelta: x.rsDelta,
        near: x.near,
        turn: x.turn,
        maAligned, near52, volExp, unusualVol, rsLeader, momImp, secLead, pullback, weak, bo, approaching,
        failed: !!x.failed,
        obv,
        smcBias: smc?.bias || '—',
        smcEvent: hasBos ? smc.event : '',
        hasBos, hasChoch, hasSweep, hasOb, hasFvg,
        score,
        why: reasons.length ? reasons.join(' · ') : (weak ? 'Weak RS below 50 DMA' : 'Neutral tape'),
      });
    }

    rows.sort((a, b) => b.score - a.score);
    const by1d = rows.filter(r => BC.finite(r.r1)).sort((a, b) => b.r1 - a.r1);
    cache = {
      key,
      rows,
      sectors: snap.sectors,
      strongest: by1d.slice(0, 6),
      weakest: by1d.slice(-6).reverse(),
    };
    return cache;
  }

  function matchesFilter(r, f) {
    if (f === 'momentum') return r.maAligned && BC.finite(r.r21) && r.r21 > 0 && !r.failed;
    if (f === 'breakout') return (r.bo || r.approaching) && !r.failed;
    if (f === 'volume') return r.volExp && !r.failed;
    if (f === 'rs') return r.rsLeader && !r.failed;
    if (f === 'near52') return r.near52 && !r.failed;
    if (f === 'pullback') return r.pullback;
    if (f === 'weak') return r.weak || r.failed;
    if (f === 'sector') return r.secLead && r.rsLeader && !r.failed;
    if (f === 'smc') return r.hasBos || r.hasSweep || r.hasOb || r.hasFvg;
    return true;
  }

  function render(host) {
    const snap = BC.snapshot();
    const d = buildData(snap);
    const q = state.search.trim().toLowerCase();
    const filtered = d.rows.filter(r => {
      if (state.sector && r.sector !== state.sector) return false;
      if (!matchesFilter(r, state.filter)) return false;
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector + ' ' + r.why).toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (state.sortKey === 'symbol') return state.sortDir * a.symbol.localeCompare(b.symbol);
      const va = BC.finite(a[state.sortKey]) ? a[state.sortKey] : -1e9;
      const vb = BC.finite(b[state.sortKey]) ? b[state.sortKey] : -1e9;
      return state.sortDir * (va - vb);
    });

    const arrow = k => state.sortKey === k ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '';
    const FILTERS = [
      ['all', 'All'], ['momentum', 'Strong Momentum'], ['breakout', 'Breakouts / Ready'],
      ['volume', 'Vol Expansion'], ['rs', 'RS Leaders'], ['near52', 'Near 52W Hi'],
      ['pullback', 'Pullbacks'], ['weak', 'Weak / Failed'], ['sector', 'Sector Leaders'], ['smc', 'BOS / Sweep / OB'],
    ];

    const maxAbs = Math.max(1, ...d.strongest.map(x => Math.abs(x.r1)), ...d.weakest.map(x => Math.abs(x.r1)));
    const barRow = (x, isPos) => `<button type="button" class="smr-wf-row" data-open="${BC.esc(x.symbol)}">
      <span class="smr-wf-sym">${BC.esc(x.symbol)}</span>
      <span class="smr-wf-track"><i class="${isPos ? 'pos' : 'neg'}" style="width:${Math.max(4, Math.min(100, Math.abs(x.r1) / maxAbs * 100)).toFixed(1)}%"></i></span>
      <span class="num ${isPos ? 'bc-pos' : 'bc-neg'}">${BC.fmtSigned(x.r1, 2, '%')}</span>
    </button>`;

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Smart Money Radar · ${snap.isDemo ? 'Sample Universe' : BC.esc(snap.latest || 'Loaded EOD')}</div>
          <h1>Price-Volume &amp; Structure Discovery Radar</h1>
          <p class="bc-sub">Cross-sectional scanner uniting Relative Strength, volume expansion, breakouts, sector participation, and rule-based BOS / CHoCH / Order Block / FVG / Liquidity Sweep detection across ${d.rows.length} loaded stocks.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn" id="smrOpenSectors">Market Intelligence →</button>
        </div>
      </div>

      <div class="bc-note info"><strong>Methodology disclosure:</strong> Signals are strictly rule-based OHLCV and price-volume heuristics (zero order-flow feed). Volume surges, OBV trends, and order blocks are <em>not</em> confirmed institutional buying.</div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Strongest Session Movers</h2><span class="bc-panel-meta">1D % waterfall</span></div>
          <div class="smr-wf">${d.strongest.map(x => barRow(x, true)).join('') || '<div class="muted">No data.</div>'}</div>
        </section>
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Weakest Session Movers</h2><span class="bc-panel-meta">1D % waterfall</span></div>
          <div class="smr-wf">${d.weakest.map(x => barRow(x, false)).join('') || '<div class="muted">No data.</div>'}</div>
        </section>
      </div>

      <div class="smr-layout">
        <aside class="bc-panel smr-sectors" aria-label="Filter by sector">
          <div class="bc-panel-head"><h2>Sectors</h2>${state.sector ? `<button type="button" class="bc-btn sm" id="smrClearSec">Clear</button>` : ''}</div>
          <div class="smr-chip-list">
            <button type="button" class="smr-chip ${!state.sector ? 'active' : ''}" data-rsec=""><span>All sectors</span><small>${d.rows.length}</small></button>
            ${d.sectors.map(s => `<button type="button" class="smr-chip ${state.sector === s.name ? 'active' : ''}" data-rsec="${BC.esc(s.name)}">
              <span>${BC.esc(s.name)}</span>
              <small class="${BC.clsSign(s.r1)}">${BC.fmtSigned(s.r1, 1, '%')}</small>
            </button>`).join('')}
          </div>
        </aside>

        <section class="bc-panel" style="min-width:0">
          <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
            <input class="bc-input" id="smrSearch" value="${BC.esc(state.search)}" placeholder="Filter symbol, sector, signal…" style="width:240px;height:32px">
            <span class="bc-panel-meta">${filtered.length} stock(s) matched</span>
          </div>
          <div class="bc-controls" style="margin-bottom:12px">
            ${FILTERS.map(([k, lbl]) => `<button type="button" class="bc-btn sm ${state.filter === k ? 'active' : ''}" data-rfilt="${k}">${lbl}</button>`).join('')}
          </div>
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr>
                <th data-rsort="symbol">Stock${arrow('symbol')}</th>
                <th>Sector</th>
                <th class="num" data-rsort="close">Close ₹${arrow('close')}</th>
                <th class="num" data-rsort="r1">1D %${arrow('r1')}</th>
                <th class="num" data-rsort="r21">21D %${arrow('r21')}</th>
                <th class="num" data-rsort="rvol">RVOL${arrow('rvol')}</th>
                <th class="num" data-rsort="rs">RS${arrow('rs')}</th>
                <th class="num" data-rsort="score">Score${arrow('score')}</th>
                <th>Structure / Badges</th>
                <th>Why it appeared</th>
              </tr></thead>
              <tbody>
                ${filtered.slice(0, state.limit).map(r => `<tr>
                  <td><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button>${r.name ? `<div class="muted">${BC.esc(r.name.slice(0, 26))}</div>` : ''}</td>
                  <td class="muted">${BC.esc(r.sector || '—')}</td>
                  <td class="num">${BC.fmt(r.close, 2)}</td>
                  <td class="num ${BC.clsSign(r.r1)}">${BC.fmtSigned(r.r1, 1, '%')}</td>
                  <td class="num ${BC.clsSign(r.r21)}">${BC.fmtSigned(r.r21, 1, '%')}</td>
                  <td class="num ${r.volExp ? 'bc-pos' : ''}">${BC.finite(r.rvol) ? BC.fmt(r.rvol, 2) + '×' : '—'}</td>
                  <td class="num"><strong>${r.rs ?? '—'}</strong></td>
                  <td class="num"><strong>${r.score}</strong></td>
                  <td>
                    ${r.bo ? '<span class="bc-pill pos">BO</span> ' : ''}
                    ${r.approaching ? '<span class="bc-pill info">Ready</span> ' : ''}
                    ${r.failed ? '<span class="bc-pill neg">Fail</span> ' : ''}
                    ${r.hasChoch ? '<span class="bc-pill warn">CHoCH</span> ' : r.hasBos ? '<span class="bc-pill info">BOS</span> ' : ''}
                    ${r.hasSweep ? '<span class="bc-pill warn">Sweep</span> ' : ''}
                    ${r.hasOb ? '<span class="bc-pill">OB</span> ' : ''}
                    ${r.hasFvg ? '<span class="bc-pill">FVG</span>' : ''}
                  </td>
                  <td class="muted" style="white-space:normal;min-width:190px;max-width:290px">${BC.esc(r.why)}</td>
                </tr>`).join('') || '<tr><td colspan="10" class="muted" style="text-align:center;padding:18px">No stocks match the selected filter and sector.</td></tr>'}
              </tbody>
            </table>
          </div>
          ${filtered.length > state.limit ? `<div style="text-align:center;margin-top:12px"><button type="button" class="bc-btn sm" id="smrMore">Show more (${filtered.length - state.limit} remaining)</button></div>` : ''}
        </section>
      </div>
    </div>`;

    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelectorAll('[data-rsec]').forEach(b => b.onclick = () => { state.sector = b.dataset.rsec; state.limit = 60; render(host); });
    host.querySelector('#smrClearSec')?.addEventListener('click', () => { state.sector = ''; render(host); });
    host.querySelectorAll('[data-rfilt]').forEach(b => b.onclick = () => { state.filter = b.dataset.rfilt; state.limit = 60; render(host); });
    host.querySelectorAll('[data-rsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.rsort;
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    const sr = host.querySelector('#smrSearch');
    if (sr) sr.oninput = () => { state.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { render(host); const n = host.querySelector('#smrSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160); };
    host.querySelector('#smrMore')?.addEventListener('click', () => { state.limit += 60; render(host); });
    host.querySelector('#smrOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
  }

  BC.register('radar', { render, title: 'Smart Money Radar' });
})();
