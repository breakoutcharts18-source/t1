/* Suite 2: Multi-Stock Comparison & Correlation Workspace */
(() => {
  'use strict';
  const BC = window.BC;
  const COLORS = ['#0284c7', '#0d9488', '#b45309', '#c2394a', '#475569'];
  const COLORS_DARK = ['#48bfff', '#20c997', '#eab96b', '#f16d78', '#91a0b3'];
  let state = { symbols: [], lookback: 126, asPct: true, showMedian: true };

  function ensureDefaults(snap) {
    const mc = BC.getMcSnapshot();
    const valid = state.symbols.filter(s => snap.metricsMap.has(s) || Object.hasOwn(mc?.m || {}, s));
    if (valid.length >= 1) { state.symbols = valid.slice(0, 5); return; }
    const top = [...snap.active].sort((a, b) => (b.rs || 0) - (a.rs || 0)).slice(0, 3).map(x => x.symbol);
    state.symbols = top;
  }

  function addSymbol(sym) {
    if (!sym) return;
    if (state.symbols.includes(sym)) return;
    if (state.symbols.length >= 5) state.symbols.shift();
    state.symbols.push(sym);
  }
  function setSymbols(list) {
    state.symbols = [...new Set(list)].slice(0, 5);
  }

  function corrStyle(r) {
    if (!BC.finite(r)) return '';
    const dark = document.documentElement.dataset.theme === 'dark';
    const a = Math.abs(r);
    if (r >= 0) {
      return dark
        ? `background:rgba(77,208,173,${(0.1 + a * 0.45).toFixed(2)});color:${a > 0.65 ? '#fff' : '#d7f4ec'}`
        : `background:rgba(13,110,87,${(0.06 + a * 0.42).toFixed(2)});color:${a > 0.68 ? '#fff' : '#102b24'}`;
    }
    return dark
      ? `background:rgba(244,131,141,${(0.1 + a * 0.45).toFixed(2)});color:${a > 0.65 ? '#fff' : '#f9dade'}`
      : `background:rgba(185,56,71,${(0.06 + a * 0.42).toFixed(2)});color:${a > 0.68 ? '#fff' : '#4a1219'}`;
  }

  function buildChart(snap, palette) {
    const syms = state.symbols;
    const raw = syms.map(s => ({ sym: s, pts: BC.normalizeSeries(snap.series(s), state.lookback, state.asPct) })).filter(x => x.pts.length >= 2);
    if (!raw.length) return { html: '<div class="bc-empty">Not enough price bars to overlay selected stocks.</div>', dates: [], series: [] };

    const allDates = [...new Set(raw.flatMap(x => x.pts.map(p => p.date)))].sort();
    const dateIdx = new Map(allDates.map((d, i) => [d, i]));
    const maps = raw.map(x => new Map(x.pts.map(p => [p.date, p.value])));

    let medLine = null;
    if (state.showMedian && snap.active.length >= 4) {
      const sample = snap.active.slice(0, 60).map(x => {
        const pts = BC.normalizeSeries(snap.series(x.symbol), state.lookback, state.asPct);
        return new Map(pts.map(p => [p.date, p.value]));
      });
      medLine = allDates.map(d => BC.median(sample.map(m => m.get(d))));
    }

    const allVals = raw.flatMap(x => x.pts.map(p => p.value)).concat(medLine ? medLine.filter(BC.finite) : []);
    let minV = Math.min(...allVals), maxV = Math.max(...allVals);
    if (minV === maxV) { minV -= 1; maxV += 1; }
    const padV = (maxV - minV) * 0.08;
    minV -= padV; maxV += padV;

    const W = 880, H = 310, pad = { l: 54, r: 138, t: 18, b: 30 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const xOf = i => pad.l + (allDates.length > 1 ? (i / (allDates.length - 1)) * iw : iw / 2);
    const yOf = v => pad.t + ih - ((v - minV) / (maxV - minV)) * ih;
    const dark = document.documentElement.dataset.theme === 'dark';
    const gridCol = dark ? '#243341' : '#e2e9ef';
    const txtCol = dark ? '#93a7b8' : '#586c7b';

    const ticks = Array.from({ length: 5 }, (_, i) => minV + ((maxV - minV) * i) / 4);
    const baseVal = state.asPct ? 0 : 100;
    const baseY = baseVal >= minV && baseVal <= maxV ? yOf(baseVal) : null;

    const paths = raw.map((item, idx) => {
      const col = palette[idx % palette.length];
      let d = '';
      let lastPt = null;
      item.pts.forEach(p => {
        const x = xOf(dateIdx.get(p.date));
        const y = yOf(p.value);
        d += (d ? ' L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
        lastPt = { x, y, v: p.value };
      });
      return `<path d="${d}" fill="none" stroke="${col}" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round"/>
        ${lastPt ? `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="3.2" fill="${col}"/><text x="${(pad.l + iw + 6).toFixed(1)}" y="${(lastPt.y + 3.5).toFixed(1)}" font-size="10.5" font-weight="680" fill="${col}">${BC.esc(item.sym)} ${state.asPct ? BC.fmtSigned(lastPt.v, 0, '%') : BC.fmt(lastPt.v, 0)}</text>` : ''}`;
    }).join('');

    let medPath = '';
    if (medLine) {
      let d = '';
      medLine.forEach((v, i) => {
        if (!BC.finite(v)) return;
        d += (d ? ' L' : 'M') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1);
      });
      if (d) medPath = `<path d="${d}" fill="none" stroke="${txtCol}" stroke-width="1.4" stroke-dasharray="4,4" opacity="0.8"/>`;
    }

    const html = `<div class="bc-svg-box" id="bcCmpChartBox">
      <svg viewBox="0 0 ${W} ${H}" id="bcCmpSvg" role="img" aria-label="Multi-stock normalized performance comparison chart">
        ${ticks.map(t => `<line x1="${pad.l}" y1="${yOf(t).toFixed(1)}" x2="${pad.l + iw}" y2="${yOf(t).toFixed(1)}" stroke="${gridCol}"/>
          <text x="${pad.l - 7}" y="${(yOf(t) + 3.5).toFixed(1)}" text-anchor="end" font-size="10.2" fill="${txtCol}">${state.asPct ? BC.fmtSigned(t, 0, '%') : BC.fmt(t, 0)}</text>`).join('')}
        ${baseY !== null ? `<line x1="${pad.l}" y1="${baseY.toFixed(1)}" x2="${pad.l + iw}" y2="${baseY.toFixed(1)}" stroke="${txtCol}" stroke-width="1" stroke-dasharray="2,3"/>` : ''}
        ${medPath}
        ${paths}
        <text x="${pad.l}" y="${H - 8}" font-size="10.2" fill="${txtCol}">${allDates[0]}</text>
        <text x="${pad.l + iw / 2}" y="${H - 8}" text-anchor="middle" font-size="10.2" fill="${txtCol}">${allDates[allDates.length >> 1]}</text>
        <text x="${pad.l + iw}" y="${H - 8}" text-anchor="end" font-size="10.2" fill="${txtCol}">${allDates[allDates.length - 1]}</text>
        <line id="bcCmpCross" x1="0" y1="${pad.t}" x2="0" y2="${pad.t + ih}" stroke="${txtCol}" stroke-width="1" stroke-dasharray="3,2" visibility="hidden"/>
      </svg>
      <div class="bc-chart-tip" id="bcCmpTip" hidden></div>
    </div>`;
    return { html, dates: allDates, maps, raw, pad, iw, W, medLine };
  }

  function render(host) {
    const snap = BC.snapshot();
    ensureDefaults(snap);
    const palette = document.documentElement.dataset.theme === 'dark' ? COLORS_DARK : COLORS;
    const mc = BC.getMcSnapshot();
    const own = BC.getOwnershipDeltaMap();
    const syms = state.symbols;
    const chart = buildChart(snap, palette);
    const corr = syms.length >= 2 ? BC.correlationMatrix(syms, snap.seriesMap, state.lookback) : [];

    // Find lowest & highest pair correlation
    let lowPair = null, highPair = null;
    for (let i = 0; i < syms.length; i++) {
      for (let j = i + 1; j < syms.length; j++) {
        const r = corr[i]?.[j];
        if (!BC.finite(r)) continue;
        if (!lowPair || r < lowPair.r) lowPair = { a: syms[i], b: syms[j], r };
        if (!highPair || r > highPair.r) highPair = { a: syms[i], b: syms[j], r };
      }
    }

    const indMap = new Map(syms.map(s => [s, window.BCIntel?.indicatorSnapshot ? window.BCIntel.indicatorSnapshot(snap.series(s)) : null]));
    const rowsDef = [
      { label: 'Close ₹', fn: s => snap.metricsMap.get(s)?.close, fmt: v => BC.fmt(v, 2), best: null },
      { label: '5D Return %', fn: s => BC.returnsFromBars(snap.series(s), 5), fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max', sign: true },
      { label: '21D Return %', fn: s => BC.returnsFromBars(snap.series(s), 21), fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max', sign: true },
      { label: '63D Return %', fn: s => BC.returnsFromBars(snap.series(s), 63), fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max', sign: true },
      { label: 'RS Rating', fn: s => snap.metricsMap.get(s)?.rs, fmt: v => BC.fmt(v, 0), best: 'max' },
      { label: 'RS 21D Δ', fn: s => snap.metricsMap.get(s)?.rsDelta, fmt: v => BC.fmtSigned(v, 0), best: 'max', sign: true },
      { label: 'Dist from 52W High', fn: s => snap.metricsMap.get(s)?.near, fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max' },
      { label: 'ADR 20 %', fn: s => indMap.get(s)?.adr20Pct ?? snap.metricsMap.get(s)?.adr, fmt: v => BC.fmt(v, 2) + '%', best: 'min' },
      { label: 'ATR 14 % (Wilder)', fn: s => indMap.get(s)?.atr14Pct, fmt: v => BC.fmt(v, 2) + '%', best: 'min' },
      { label: 'Pivot Gap %', fn: s => snap.metricsMap.get(s)?.gap, fmt: v => BC.fmtSigned(v, 1, '%'), best: null },
      { label: 'Vol Ratio (20D)', fn: s => snap.metricsMap.get(s)?.rvol, fmt: v => BC.fmt(v, 2) + '×', best: 'max' },
      { label: 'UDVR (20D)', fn: s => indMap.get(s)?.udvr20, fmt: v => BC.fmt(v, 2) + '×', best: 'max' },
      { label: 'Turnover (₹ cr/d)', fn: s => snap.metricsMap.get(s)?.turn, fmt: v => BC.fmtCr(v), best: 'max' },
      { label: 'Market Cap', fn: s => mc.m[s]?.[1], fmt: v => BC.fmtCr(v), best: null },
      { label: 'P/E Ratio', fn: s => mc.m[s]?.[2], fmt: v => BC.fmt(v, 1) + '×', best: 'min' },
      { label: 'P/B Ratio', fn: s => mc.m[s]?.[3], fmt: v => BC.fmt(v, 2) + '×', best: 'min' },
      { label: 'ROE %', fn: s => mc.m[s]?.[5], fmt: v => BC.fmt(v, 1) + '%', best: 'max' },
      { label: 'ROCE %', fn: s => mc.m[s]?.[6], fmt: v => BC.fmt(v, 1) + '%', best: 'max' },
      { label: 'Debt / Equity', fn: s => mc.m[s]?.[7], fmt: v => BC.fmt(v, 2), best: 'min' },
      { label: 'Sales YoY %', fn: s => {
        const q = (mc.q?.[s] || []).filter(r => Array.isArray(r) && typeof r[0] === 'string' && r[0].length >= 7).sort((a, b) => b[0].localeCompare(a[0]));
        const yoy = q[0] ? q.find(r => r[0].slice(0, 7) === `${Number(q[0][0].slice(0, 4)) - 1}${q[0][0].slice(4, 7)}`) : null;
        return q[0] && yoy && BC.finite(q[0][1]) && BC.finite(yoy[1]) && yoy[1] > 0 ? ((q[0][1] / yoy[1]) - 1) * 100 : NaN;
      }, fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max', sign: true },
      { label: 'PAT YoY %', fn: s => {
        const q = (mc.q?.[s] || []).filter(r => Array.isArray(r) && typeof r[0] === 'string' && r[0].length >= 7).sort((a, b) => b[0].localeCompare(a[0]));
        const yoy = q[0] ? q.find(r => r[0].slice(0, 7) === `${Number(q[0][0].slice(0, 4)) - 1}${q[0][0].slice(4, 7)}`) : null;
        return q[0] && yoy && BC.finite(q[0][2]) && BC.finite(yoy[2]) && yoy[2] > 0 ? ((q[0][2] / yoy[2]) - 1) * 100 : NaN;
      }, fmt: v => BC.fmtSigned(v, 1, '%'), best: 'max', sign: true },
      { label: 'RSI (14)', fn: s => indMap.get(s)?.rsi14, fmt: v => BC.fmt(v, 1), best: null },
      { label: 'MFI (14)', fn: s => indMap.get(s)?.mfi14, fmt: v => BC.fmt(v, 1), best: null },
      { label: 'MACD Hist', fn: s => indMap.get(s)?.macd?.hist, fmt: v => BC.fmtSigned(v, 2), best: 'max', sign: true },
      { label: 'ADX (14)', fn: s => indMap.get(s)?.adx?.adx, fmt: (v, s) => BC.finite(v) ? `${BC.fmt(v, 1)} (${indMap.get(s)?.adx?.trendBias === 'bull' ? '+DI' : '−DI'})` : '—', best: 'max' },
      { label: 'Closing Range %', fn: s => indMap.get(s)?.closingRange, fmt: v => BC.fmt(v, 0) + '%', best: 'max' },
      { label: 'EMA 10/20/50 Spread', fn: s => indMap.get(s)?.emaSpreadPct, fmt: v => BC.fmt(v, 2) + '%', best: 'min' },
      { label: 'BB/KC Squeeze', fn: s => indMap.get(s)?.squeeze?.on ? 1 : (indMap.get(s)?.squeeze?.released ? 0.5 : 0), fmt: (_, s) => indMap.get(s)?.squeeze?.on ? `ON (${indMap.get(s).squeeze.bars}d)` : indMap.get(s)?.squeeze?.released ? 'Fired' : 'Off', best: null },
      { label: 'Ext vs SMA50 (ATR)', fn: s => indMap.get(s)?.extSma50Atr, fmt: v => BC.fmtSigned(v, 2, ' ATR'), best: 'min' },
      { label: 'VWAP20 Δ %', fn: s => indMap.get(s)?.vwap20DistPct, fmt: v => BC.fmtSigned(v, 1, '%'), best: null, sign: true },
      { label: 'Sector', fn: s => snap.metricsMap.get(s)?.industry || '', fmt: v => BC.esc(v || '—'), best: null },
      { label: 'FII % (Δ QoQ)', fn: s => own.get(s)?.current, fmt: (v, s) => BC.finite(v) ? BC.fmt(v, 2) + '% (' + BC.fmtSigned(own.get(s)?.change, 2) + ')' : '—', best: null },
      { label: 'DII % (Δ QoQ)', fn: s => own.get(s)?.diiCurrent, fmt: (v, s) => BC.finite(v) ? BC.fmt(v, 2) + '% (' + BC.fmtSigned(own.get(s)?.dii, 2) + ')' : '—', best: null },
      { label: 'Promoter Holding %', fn: s => {
        const h = (Array.isArray(mc.h?.[s]) ? mc.h[s] : []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => String(b[0]).localeCompare(String(a[0])));
        const v = h[0]?.[1];
        return v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN;
      }, fmt: v => BC.fmt(v, 2) + '%', best: 'max' },
      { label: 'Promoter Pledge %', fn: s => {
        const pl = mc.pledge?.[s];
        const v = Array.isArray(pl) ? pl[1] : null;
        return v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN;
      }, fmt: v => BC.fmt(v, 2) + '%', best: 'min' },
      { label: 'Red-Flag Risk Score', fn: s => {
        if (!window.BCRedFlags?.analyze) return NaN;
        const evs = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === s);
        const deals = (BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(s) || [];
        return window.BCRedFlags.analyze(s, { mc, tech: snap.metricsMap.get(s), events: evs, deals }).score;
      }, fmt: (v, s) => {
        if (!BC.finite(v) || !window.BCRedFlags?.analyze) return '—';
        const evs = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === s);
        const deals = (BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(s) || [];
        const rf = window.BCRedFlags.analyze(s, { mc, tech: snap.metricsMap.get(s), events: evs, deals });
        const cls = rf.level === 'CRITICAL' ? 'neg' : rf.level === 'ELEVATED' ? 'warn' : rf.level === 'WATCH' ? 'info' : 'pos';
        return `<span class="bc-pill ${cls}">${BC.esc(rf.level)} ${rf.score}</span>`;
      }, best: 'min' },
      { label: 'Risk Flag Triggers', fn: s => {
        if (!window.BCRedFlags?.analyze) return NaN;
        const evs = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === s);
        const deals = (BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(s) || [];
        return window.BCRedFlags.analyze(s, { mc, tech: snap.metricsMap.get(s), events: evs, deals }).flags.length;
      }, fmt: v => BC.fmt(v, 0), best: 'min' },
      { label: 'Filings / Deals Count', fn: s => {
        const evC = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === s).length;
        const dC = ((BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(s) || []).length;
        return evC + dC;
      }, fmt: (_, s) => {
        const evC = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === s).length;
        const dC = ((BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(s) || []).length;
        return `${evC} / ${dC}`;
      }, best: null },
    ];

    const scatterPts = syms.map((s, i) => {
      const pe = Number(mc.m?.[s]?.[2]);
      const roe = Number(mc.m?.[s]?.[5]);
      if (!(mc.m?.[s]?.[2] != null && Number.isFinite(pe) && pe > 0 && mc.m?.[s]?.[5] != null && Number.isFinite(roe))) return null;
      return { s, pe: Math.min(pe, 180), rawPe: pe, roe, col: palette[i % palette.length] };
    }).filter(Boolean);
    const scatterSvg = scatterPts.length >= 2 ? (() => {
      const W = 420, H = 220, p = { l: 44, r: 22, t: 22, b: 32 };
      const iw = W - p.l - p.r, ih = H - p.t - p.b;
      const maxPe = Math.max(40, ...scatterPts.map(x => x.pe)) * 1.12;
      const minRoe = Math.min(0, ...scatterPts.map(x => x.roe)) - 2;
      const maxRoe = Math.max(25, ...scatterPts.map(x => x.roe)) * 1.18;
      const xOf = v => p.l + (v / maxPe) * iw;
      const yOf = v => p.t + ih - ((v - minRoe) / Math.max(1, maxRoe - minRoe)) * ih;
      const dark = document.documentElement.dataset.theme === 'dark';
      const grid = dark ? '#243341' : '#e2e9ef';
      const txt = dark ? '#93a7b8' : '#586c7b';
      return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="P/E versus ROE comparison scatter" style="width:100%;height:auto">
        <rect x="${p.l}" y="${p.t}" width="${iw}" height="${ih}" fill="none" stroke="${grid}"/>
        <line x1="${p.l}" y1="${yOf(15).toFixed(1)}" x2="${p.l + iw}" y2="${yOf(15).toFixed(1)}" stroke="${grid}" stroke-dasharray="3,3"/>
        <text x="${p.l + iw / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="${txt}">P/E Multiple (capped at 180× for scale)</text>
        <text x="12" y="${p.t + ih / 2}" transform="rotate(-90 12 ${p.t + ih / 2})" text-anchor="middle" font-size="10" fill="${txt}">ROE %</text>
        <text x="${p.l - 5}" y="${(yOf(15) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${txt}">15%</text>
        <text x="${p.l}" y="${H - 18}" font-size="9.5" fill="${txt}">0×</text>
        <text x="${p.l + iw}" y="${H - 18}" text-anchor="end" font-size="9.5" fill="${txt}">${Math.round(maxPe)}×</text>
        ${(() => {
          const placed = [];
          const items = scatterPts.map(pt => {
            const cx = xOf(pt.pe);
            const cy = yOf(pt.roe);
            const label = `${pt.s} (${BC.fmt(pt.rawPe, 0)}×, ${BC.fmt(pt.roe, 0)}%)`;
            const w = label.length * 5.7;
            const flipLeft = pt.pe > maxPe * 0.56 || (cx + 8 + w > W - 6);
            return { pt, cx, cy, label, w, flipLeft, ly: cy + 3.5 };
          }).sort((a, b) => a.cy - b.cy || a.cx - b.cx);

          const xRange = it => (it.flipLeft ? [it.cx - 8 - it.w, it.cx - 8] : [it.cx + 8, it.cx + 8 + it.w]);
          const overlaps = (a, b) => {
            const [a0, a1] = xRange(a), [b0, b1] = xRange(b);
            return Math.abs(a.ly - b.ly) < 12.5 && a0 < b1 + 3 && b0 < a1 + 3;
          };
          for (const it of items) {
            // Try preferred side, then alternate side if colliding, then step vertically inside plot bounds.
            let tries = 0;
            while (placed.some(p => overlaps(it, p)) && tries < 6) {
              if (tries === 0) {
                const origFlip = it.flipLeft;
                const [alt0, alt1] = !origFlip ? [it.cx - 8 - it.w, it.cx - 8] : [it.cx + 8, it.cx + 8 + it.w];
                if (alt0 >= p.l + 2 && alt1 <= W - 4) {
                  it.flipLeft = !origFlip;
                  if (!placed.some(p2 => overlaps(it, p2))) break;
                  it.flipLeft = origFlip;
                }
              }
              const dir = tries % 2 === 0 ? 1 : -1;
              const step = Math.ceil((tries + 1) / 2) * 13;
              it.ly = Math.max(p.t + 11, Math.min(p.t + ih - 4, it.cy + 3.5 + dir * step));
              tries += 1;
            }
            placed.push(it);
          }
          return items.map(it => {
            const tx = it.flipLeft ? it.cx - 8 : it.cx + 8;
            const anchor = it.flipLeft ? 'end' : 'start';
            return `<circle cx="${it.cx.toFixed(1)}" cy="${it.cy.toFixed(1)}" r="6" fill="${it.pt.col}" opacity="0.9"/><text x="${tx.toFixed(1)}" y="${it.ly.toFixed(1)}" text-anchor="${anchor}" font-size="10" font-weight="650" fill="${it.pt.col}">${BC.esc(it.label)}</text>`;
          }).join('');
        })()}
      </svg>`; })() : '<div class="bc-empty">Need ≥ 2 symbols with valid positive P/E and ROE data to plot valuation vs quality.</div>';

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Relative Analysis ${snap.isDemo ? '· Sample prices' : '· ' + BC.esc(snap.latest)}</div>
          <h1>Multi-Stock Comparison &amp; Correlation</h1>
          <p class="bc-sub">Overlay up to five stocks, measure daily return correlation to avoid clustered risk, and compare technical, fundamental, ownership, and red-flag metrics side by side.</p>
        </div>
        <div class="bc-head-actions">
          <button class="bc-btn" id="bcCmpCsv">Export Table CSV</button>
        </div>
      </div>

      <section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between">
          <div class="bc-chips">
            ${syms.map((s, i) => `<span class="bc-chip"><i class="bc-chip-dot" style="background:${palette[i % palette.length]}"></i><button class="bc-link-sym" style="color:inherit;font-size:12px" data-open="${BC.esc(s)}">${BC.esc(s)}</button><button data-rm="${BC.esc(s)}" aria-label="Remove ${BC.esc(s)}">×</button></span>`).join('')}
            ${syms.length < 5 ? `<input class="bc-input" id="bcCmpAdd" list="bcCmpList" placeholder="Add symbol…" aria-label="Add symbol to compare" style="width:146px;height:30px">
              <datalist id="bcCmpList">${snap.active.slice(0, 400).map(x => `<option value="${BC.esc(x.symbol)}"></option>`).join('')}</datalist>` : ''}
          </div>
          <div class="bc-controls">
            ${snap.selected && !syms.includes(snap.selected) ? `<button class="bc-btn sm" id="bcCmpAddCur">+ ${BC.esc(snap.selected)}</button>` : ''}
            <button class="bc-btn sm" id="bcCmpTop4">Top 4 RS</button>
            <button class="bc-btn sm" id="bcCmpWatch">From Watchlist</button>
          </div>
        </div>
        <div class="bc-controls" style="margin-top:12px;justify-content:space-between">
          <div class="bc-tabs">
            ${[[21, '1M'], [63, '3M'], [126, '6M'], [252, '1Y'], [0, 'All']].map(([n, l]) => `<button class="${state.lookback === n ? 'active' : ''}" data-lb="${n}">${l}</button>`).join('')}
          </div>
          <div class="bc-controls">
            <button class="bc-btn sm ${state.asPct ? 'active' : ''}" id="bcCmpPct">% Return</button>
            <button class="bc-btn sm ${!state.asPct ? 'active' : ''}" id="bcCmpIdx">Base 100</button>
            <button class="bc-btn sm ${state.showMedian ? 'active' : ''}" id="bcCmpMed">Universe median</button>
          </div>
        </div>
        <div style="margin-top:14px">${chart.html}</div>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Side-by-Side Metrics</h2>
            <span class="bc-panel-meta">Green cell marks best in row</span>
          </div>
          <div class="bc-table-wrap">
            <table class="bc-table">
              <thead><tr><th>Metric</th>${syms.map((s, i) => `<th class="num"><span class="bc-chip-dot" style="display:inline-block;margin-right:5px;background:${palette[i % palette.length]}"></span>${BC.esc(s)}</th>`).join('')}</tr></thead>
              <tbody>
                ${rowsDef.map(row => {
                  const vals = syms.map(s => row.fn(s));
                  const valid = vals.filter(BC.finite);
                  const bestVal = row.best && valid.length >= 2 ? (row.best === 'max' ? Math.max(...valid) : Math.min(...valid)) : null;
                  return `<tr><td><strong>${row.label}</strong></td>${syms.map((s, i) => {
                    const v = vals[i];
                    const isBest = bestVal !== null && BC.finite(v) && v === bestVal;
                    return `<td class="num ${isBest ? 'best' : row.sign ? BC.clsSign(v) : ''}">${row.fmt(v, s)}</td>`;
                  }).join('')}</tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
          <section class="bc-panel">
            <div class="bc-panel-head">
              <h2>Valuation vs Quality (P/E vs ROE)</h2>
              <span class="bc-panel-meta">Top-left = higher quality, lower multiple</span>
            </div>
            <div class="bc-svg-box">${scatterSvg}</div>
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head">
              <h2>Daily Return Correlation</h2>
              <span class="bc-panel-meta">${state.lookback ? state.lookback + ' sessions' : 'Full overlap'} · Pearson r</span>
            </div>
            ${syms.length < 2 ? `<div class="bc-empty">Add at least 2 stocks to compute correlation.</div>` : `
            <div class="bc-table-wrap">
              <table class="bc-table bc-corr">
                <thead><tr><th></th>${syms.map(s => `<th style="text-align:center">${BC.esc(s)}</th>`).join('')}</tr></thead>
                <tbody>
                  ${syms.map((s, i) => `<tr><td><strong>${BC.esc(s)}</strong></td>${syms.map((t, j) => {
                    const r = corr[i][j];
                    return `<td class="corr-cell" style="${corrStyle(r)}">${BC.finite(r) ? BC.fmt(r, 2) : '—'}</td>`;
                  }).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
            <div class="bc-note" style="margin-top:12px">
              ${lowPair ? `<strong>Lowest correlation (best diversifier):</strong> ${BC.esc(lowPair.a)} &amp; ${BC.esc(lowPair.b)} (${BC.fmt(lowPair.r, 2)})<br>` : ''}
              ${highPair ? `<strong>Highest correlation (clustered risk):</strong> ${BC.esc(highPair.a)} &amp; ${BC.esc(highPair.b)} (${BC.fmt(highPair.r, 2)})` : ''}
            </div>`}
          </section>
        </div>
      </div>
    </div>`;

    // Interactive crosshair tooltip on SVG chart
    const svg = host.querySelector('#bcCmpSvg');
    const tip = host.querySelector('#bcCmpTip');
    const cross = host.querySelector('#bcCmpCross');
    if (svg && chart.dates.length > 1) {
      svg.onpointermove = e => {
        const rect = svg.getBoundingClientRect();
        const vx = ((e.clientX - rect.left) / rect.width) * chart.W;
        const rel = Math.max(0, Math.min(1, (vx - chart.pad.l) / chart.iw));
        const idx = Math.round(rel * (chart.dates.length - 1));
        const date = chart.dates[idx];
        const cx = chart.pad.l + (idx / (chart.dates.length - 1)) * chart.iw;
        cross.setAttribute('x1', cx.toFixed(1));
        cross.setAttribute('x2', cx.toFixed(1));
        cross.setAttribute('visibility', 'visible');
        const rows = chart.raw.map((item, i) => {
          const v = chart.maps[i].get(date);
          return `<div style="display:flex;justify-content:space-between;gap:12px"><span style="color:${palette[i % palette.length]};font-weight:650">${BC.esc(item.sym)}</span><b>${state.asPct ? BC.fmtSigned(v, 2, '%') : BC.fmt(v, 1)}</b></div>`;
        }).join('');
        tip.innerHTML = `<div style="font-weight:700;margin-bottom:3px;color:var(--bc-muted)">${date}</div>${rows}`;
        tip.hidden = false;
        const leftPx = Math.min(rect.width - 150, Math.max(8, e.clientX - rect.left + 12));
        tip.style.left = leftPx + 'px';
        tip.style.top = '12px';
      };
      svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    }

    host.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { state.symbols = state.symbols.filter(x => x !== b.dataset.rm); render(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelectorAll('[data-lb]').forEach(b => b.onclick = () => { state.lookback = +b.dataset.lb; render(host); });
    const addEl = host.querySelector('#bcCmpAdd');
    if (addEl) {
      const commit = () => {
        const val = addEl.value.trim().toUpperCase();
        if (val && snap.metricsMap.has(val)) { addSymbol(val); render(host); }
        else if (val) BC.toast(val + ' not found in current price universe', 'warn');
      };
      addEl.onchange = commit;
      addEl.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } };
    }
    const addCur = host.querySelector('#bcCmpAddCur');
    if (addCur) addCur.onclick = () => { addSymbol(snap.selected); render(host); };
    host.querySelector('#bcCmpTop4').onclick = () => {
      setSymbols([...snap.active].sort((a, b) => (b.rs || 0) - (a.rs || 0)).slice(0, 4).map(x => x.symbol));
      render(host);
    };
    host.querySelector('#bcCmpWatch').onclick = () => {
      const w = [...snap.watchlist].filter(s => snap.metricsMap.has(s)).slice(0, 5);
      if (!w.length) { BC.toast('No starred watchlist stocks in current dataset yet', 'warn'); return; }
      setSymbols(w); render(host);
    };
    host.querySelector('#bcCmpPct').onclick = () => { state.asPct = true; render(host); };
    host.querySelector('#bcCmpIdx').onclick = () => { state.asPct = false; render(host); };
    host.querySelector('#bcCmpMed').onclick = () => { state.showMedian = !state.showMedian; render(host); };
    host.querySelector('#bcCmpCsv').onclick = () => {
      const csv = BC.toCSV(['Metric', ...syms], rowsDef.map(r => [r.label, ...syms.map(s => r.fn(s) ?? '')]));
      BC.downloadFile('stock-comparison-' + (snap.latest || 'sample') + '.csv', csv, 'text/csv');
      BC.toast('Comparison CSV exported');
    };
  }

  BC.register('compare', { render, addSymbol, setSymbols, title: 'Compare' });
})();
