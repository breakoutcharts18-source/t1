/* Breakout Charts T1 v2 — Lightweight Native SVG Charts (zero external libraries) */
(() => {
  'use strict';
  const { esc, fmtNum } = window.T1UI;

  /** Grouped vertical bar chart (e.g. Sales & Net Profit). */
  function barChart({ title, labels, series, unit = '' }) {
    if (!labels.length || !series.length) return '';
    const W = 680, H = 210, pl = 56, pr = 16, pt = 28, pb = 32;
    const iw = W - pl - pr, ih = H - pt - pb;
    const allVals = series.flatMap(s => s.values.filter(v => Number.isFinite(v)));
    if (!allVals.length) return '';
    const maxV = Math.max(0, ...allVals);
    const minV = Math.min(0, ...allVals);
    const span = (maxV - minV) || 1;
    const y = v => pt + ih - ((v - minV) / span) * ih;
    const y0 = y(0);
    const groupW = iw / labels.length;
    const bw = Math.max(5, Math.min(22, (groupW * 0.72) / series.length));

    const bars = labels.map((lbl, i) => {
      const gx = pl + i * groupW + groupW / 2 - (series.length * bw + (series.length - 1) * 2) / 2;
      const rects = series.map((s, si) => {
        const v = s.values[i];
        if (!Number.isFinite(v)) return '';
        const x = gx + si * (bw + 2);
        const top = Math.min(y(v), y0);
        const h = Math.max(1.5, Math.abs(y(v) - y0));
        const fill = s.colorBySign ? (v >= 0 ? 'var(--up)' : 'var(--down)') : s.color;
        return `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${fill}"><title>${esc(lbl)} · ${esc(s.label)}: ${fmtNum(v, 1)}${esc(unit)}</title></rect>`;
      }).join('');
      const cx = pl + i * groupW + groupW / 2;
      return `${rects}<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(lbl)}</text>`;
    }).join('');

    const legend = series.map((s, i) =>
      `<tspan dx="${i ? 14 : 0}" fill="${s.colorBySign ? 'var(--up)' : s.color}">■</tspan><tspan dx="4" fill="var(--muted)">${esc(s.label)}</tspan>`
    ).join('');

    const midV = (maxV + minV) / 2;
    return `<div class="svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
      <text x="${pl}" y="14" font-size="11" font-weight="600" fill="var(--text)">${esc(title)}</text>
      <text x="${W - pr}" y="14" text-anchor="end" font-size="10">${legend}</text>
      <line x1="${pl}" y1="${pt}" x2="${W - pr}" y2="${pt}" stroke="var(--border)" stroke-dasharray="3 3"/>
      <line x1="${pl}" y1="${y(midV).toFixed(1)}" x2="${W - pr}" y2="${y(midV).toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3"/>
      <line x1="${pl}" y1="${y0.toFixed(1)}" x2="${W - pr}" y2="${y0.toFixed(1)}" stroke="var(--border)"/>
      <text x="${pl - 8}" y="${pt + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtNum(maxV, 0)}</text>
      <text x="${pl - 8}" y="${(y(midV) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtNum(midV, 0)}</text>
      <text x="${pl - 8}" y="${(y0 + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">0</text>
      ${bars}
    </svg></div>`;
  }

  /** Line chart (e.g. OPM %, ROE %, ROCE %, Borrowings). */
  function lineChart({ title, labels, series, unit = '' }) {
    if (!labels.length || !series.length) return '';
    const W = 680, H = 200, pl = 52, pr = 16, pt = 28, pb = 32;
    const iw = W - pl - pr, ih = H - pt - pb;
    const allVals = series.flatMap(s => s.values.filter(v => Number.isFinite(v)));
    if (!allVals.length) return '';
    let minV = Math.min(...allVals);
    let maxV = Math.max(...allVals);
    if (minV === maxV) { minV -= 1; maxV += 1; }
    const pad = (maxV - minV) * 0.1;
    minV -= pad;
    maxV += pad;
    const span = maxV - minV || 1;
    const xOf = i => labels.length === 1 ? pl + iw / 2 : pl + (i / (labels.length - 1)) * iw;
    const yOf = v => pt + ih - ((v - minV) / span) * ih;

    const lines = series.map(s => {
      const pts = [];
      const dots = [];
      s.values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = xOf(i), y = yOf(v);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="${s.color}"><title>${esc(labels[i])} · ${esc(s.label)}: ${fmtNum(v, 1)}${esc(unit)}</title></circle>`);
      });
      return (pts.length > 1 ? `<polyline points="${pts.join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>` : '') + dots.join('');
    }).join('');

    const xLabels = labels.map((lbl, i) =>
      `<text x="${xOf(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(lbl)}</text>`
    ).join('');

    const legend = series.map((s, i) =>
      `<tspan dx="${i ? 14 : 0}" fill="${s.color}">●</tspan><tspan dx="4" fill="var(--muted)">${esc(s.label)}</tspan>`
    ).join('');

    const midV = (maxV + minV) / 2;
    return `<div class="svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
      <text x="${pl}" y="14" font-size="11" font-weight="600" fill="var(--text)">${esc(title)}</text>
      <text x="${W - pr}" y="14" text-anchor="end" font-size="10">${legend}</text>
      <line x1="${pl}" y1="${pt}" x2="${W - pr}" y2="${pt}" stroke="var(--border)" stroke-dasharray="3 3"/>
      <line x1="${pl}" y1="${yOf(midV).toFixed(1)}" x2="${W - pr}" y2="${yOf(midV).toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3"/>
      <line x1="${pl}" y1="${(pt + ih).toFixed(1)}" x2="${W - pr}" y2="${(pt + ih).toFixed(1)}" stroke="var(--border)"/>
      <text x="${pl - 8}" y="${pt + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtNum(maxV, 1)}${esc(unit)}</text>
      <text x="${pl - 8}" y="${(yOf(midV) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtNum(midV, 1)}${esc(unit)}</text>
      <text x="${pl - 8}" y="${(pt + ih + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtNum(minV, 1)}${esc(unit)}</text>
      ${lines}
      ${xLabels}
    </svg></div>`;
  }

  /** Segmented range bar (e.g. <20 | 20-35 | 35-50 | 50-80 | 80+) with marker. */
  function rangeBar({ value, bands, label }) {
    const pct = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
    const bandHtml = bands.map(b => {
      const width = b.max - b.min;
      return `<div class="range-seg" style="width:${width}%;background:${b.bg}" title="${esc(b.label)}"><span>${esc(b.label)}</span></div>`;
    }).join('');
    const markerHtml = pct !== null
      ? `<div class="range-marker" style="left:${pct.toFixed(1)}%" role="img" aria-label="${esc(label)}: ${fmtNum(value, 1)}"><span class="range-marker-val tnum">${fmtNum(value, 1)}</span></div>`
      : '';
    return `<div class="range-bar-wrap"><div class="range-bar">${bandHtml}${markerHtml}</div></div>`;
  }

  window.T1SVG = { barChart, lineChart, rangeBar };
})();
