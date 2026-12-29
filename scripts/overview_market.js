/* Overview rendering only. A benchmark and an equity snapshot retain their own as-of dates. */
(() => {
  'use strict';

  // Do not splice a delayed quote or a stock session into the index history.
  function history(archive) {
    if (archive?.schema !== 't1-benchmark-v1' || archive.symbol !== 'NIFTY 500' || !Array.isArray(archive.bars)) return [];
    const bars = archive.bars.slice(-120);
    if (bars.length < 2 || bars[bars.length - 1]?.[0] !== archive.latest) return [];
    const valid = bars.every((row, i) => Array.isArray(row) && /^\d{4}-\d{2}-\d{2}$/.test(row[0])
      && new Date(row[0]).toJSON()?.slice(0,10) === row[0]
      && Number.isFinite(row[1]) && row[1] > 0 && (!i || row[0] > bars[i - 1][0]));
    return valid ? bars : [];
  }

  function participation(snap) {
    const rows = Array.isArray(snap?.active) && snap.latest && !snap.isDemo
      ? snap.active.filter(m => m?.date === snap.latest && Number.isFinite(m.close) && m.close > 0)
      : [];
    const changes = rows.filter(m => Number.isFinite(m.change));
    const above = [20, 50, 200].map(days => {
      const field = `s${days}`;
      const covered = rows.filter(m => Number.isFinite(m[field]) && m[field] > 0);
      const pct = covered.length ? 100 * covered.filter(m => m.close > m[field]).length / covered.length : null;
      return { days, pct, count: covered.length };
    });
    const up = changes.filter(m => m.change > 0).length;
    const down = changes.filter(m => m.change < 0).length;
    return { up, down, flat: changes.length - up - down, total: changes.length, above };
  }

  const pretty = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  });
  let sessions = 60;

  function breadth(snap) {
    const { fmt, esc } = window.BC;
    const { up, down, flat, total, above } = participation(snap);
    const bars = above.map(({ days, pct, count }) =>
      `<div title="${count} stocks with a ${days}-day average">
        <div class="co-pair"><span>Above ${days}-day MA</span><b>${pct == null ? '—' : fmt(pct, 1) + '%'}</b></div>
        <div class="co-bar"><i style="width:${pct ?? 0}%"></i></div>
      </div>`).join('');
    return `<section class="co-breadth" aria-label="Market breadth">
      <div class="co-pair"><h2>Market breadth</h2><button type="button" data-td-go="sectors" aria-label="Open markets" class="co-open">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg>
      </button></div>
      ${snap.isDemo || !total ? '<div class="co-empty">Sync the market close to see breadth.</div>' : `
      <div class="co-totals co-pair"><div>Advances<strong class="bc-pos">${fmt(up,0)}</strong></div>
        <div>Declines<strong class="bc-neg">${fmt(down,0)}</strong></div></div>
      <div class="co-bar co-ratio" aria-hidden="true">${[up,flat,down].map((v,i)=>v?`<i style="flex:${v};background:var(--bc-${['pos','muted','neg'][i]})"></i>`:'').join('')}</div>
      <div class="co-pair"><span>${fmt(100 * up / total,1)}% advancing</span><span>${fmt(flat,0)} unchanged</span></div>
      <div class="co-averages">${bars}</div>
      <div class="co-pair co-caption"><span>${fmt(total,0)} stocks</span><span>${esc(pretty(snap.latest))}</span></div>`}
    </section>`;
  }

  function benchmark(data, latest) {
    const { fmt, fmtSigned, clsSign } = window.BC;
    const bars = history(data);
    if (!bars.length) return `<section class="co-index"><h2>Nifty 500</h2>
      <div class="co-empty">Index history unavailable. Use Refresh to try again.</div></section>`;
    const last = bars[bars.length-1][1];
    const delta = last - bars[bars.length-2][1];
    const pct = delta * 100 / bars[bars.length-2][1];
    const controls = [20,60,120].filter(n => n <= bars.length);
    const range = controls.includes(sessions) ? sessions : (controls.at(-1) || bars.length);
    const values = bars.slice(-range);
    const closes = values.map(b => b[1]);
    const min = Math.min(...closes), max = Math.max(...closes);
    const span = max - min || 1;
    const x = i => 1000 * i / (values.length - 1);
    const y = v => max === min ? 90 : 164 - 148 * (v - min) / span;
    const path = closes.map((v,i) => `${i?'L':'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
    const axes = [max, (max + min)/2, min].map((v,i) =>
      `<span style="top:${(16+74*i)/1.8}%">${fmt(v,0)}</span>`).join('');
    const stats = [[50,'50-day MA'], [200,'200-day MA']].map(([n,label]) => {
      const v = data.summary?.[`sma${n}`];
      if (data.summary?.last !== last || !Number.isFinite(v) || v <= 0) return '';
      const change = 100 * (last/v - 1);
      return `<span>${label} <b>${fmt(v,2)}</b> <span class="${clsSign(change)}">${fmtSigned(change,2,'%')}</span></span>`;
    }).join('');
    return `<section class="co-index" aria-label="Nifty 500 closing history">
      <div class="co-pair">
        <div class="co-index-label"><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 18l8-9 4 4 8-10m-7 0h7v7"/></svg>Nifty 500</h2>
          <span class="${latest && latest !== data.latest ? 'co-lag' : ''}">Close · ${pretty(data.latest)}</span>
        </div>
        <div class="co-ranges" role="group" aria-label="Chart sessions">${controls.map(n =>
          `<button type="button" data-co-days="${n}" aria-pressed="${n===range}">${n}D</button>`).join('')}</div>
      </div>
      <div class="co-quote"><strong>${fmt(last,2)}</strong>
        <span class="${clsSign(delta)}">${fmtSigned(delta,2,'')} (${fmtSigned(pct,2,'%')})</span></div>
      <div class="co-graph">
        <div class="co-plot" role="img" aria-label="${range} sessions, ${pretty(values[0][0])} to ${pretty(data.latest)}. Low ${fmt(min,2)}, high ${fmt(max,2)}.">
          <svg viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="co-area" x2="0" y2="1">
              <stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
            </linearGradient></defs>
            <path d="M0 16H1000M0 90H1000M0 164H1000" stroke="var(--bc-line)" vector-effect="non-scaling-stroke" fill="none"/>
            <path d="${path}V180H0Z" fill="url(#co-area)"/>
            <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
          </svg>
          <span class="co-point" style="top:${y(last)/1.8}%"></span>
          <div class="co-axis">${max===min?'':axes}</div>
          <div class="co-dates">${[0,1,2,3,4].map(i=>`<span>${pretty(values[Math.round(i*(range-1)/4)][0]).slice(0,-5)}</span>`).join('')}</div>
          <span class="co-guide" hidden><span></span></span>
        </div>
      </div>
      <div class="co-stats">${stats}</div>
    </section>`;
  }

  function mount(host, data, snap) {
    if (!host) return;
    host.innerHTML = benchmark(data, snap.latest) + breadth(snap);
    function bindPlot() {
      const plot = host.querySelector('.co-plot');
      if (!plot) return;
      const guide = plot.querySelector('.co-guide');
      const selected = host.querySelector('[data-co-days][aria-pressed="true"]');
      const bars = history(data).slice(-Number(selected?.dataset.coDays || 120));
      plot.onpointerdown = plot.onpointermove = e => {
        const rect = plot.getBoundingClientRect();
        const point = Math.max(0, Math.min(1,(e.clientX - rect.left)/rect.width));
        const i = Math.round(point*(bars.length-1));
        guide.hidden = false;
        guide.style.left = `${100*i/(bars.length-1)}%`;
        guide.firstElementChild.style.transform = `translateX(-${point * 100}%)`;
        guide.firstElementChild.textContent = `${pretty(bars[i][0])} · ${window.BC.fmt(bars[i][1],2)}`;
      };
      plot.onpointerleave = plot.onpointercancel = () => { guide.hidden = true; };
    }
    bindPlot();
    host.onclick = e => {
      const btn = e.target.closest('[data-co-days]');
      if (!btn) return;
      sessions = Number(btn.dataset.coDays);
      host.querySelector('.co-index').outerHTML = benchmark(data, snap.latest);
      bindPlot();
      if (e.detail === 0) host.querySelector('[data-co-days][aria-pressed="true"]')?.focus({preventScroll:true});
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = { history, participation };
  else window.BCOverviewMarket = { mount };
})();
