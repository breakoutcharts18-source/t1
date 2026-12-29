/* Chart Snapshot Card Exporter — zero-dependency 2x Retina PNG generator.
 * Renders the selected price series, price header, technical stats strip, and
 * synced Research Deck (ratios, 2x2 quarterly bars, shareholding, latest call)
 * into a shareable Dark/Light card matching T1 design tokens.
 * Zero external libraries, zero CORS canvas taint, works offline in PWA.
 */
(function () {
  'use strict';

  function safeFilename(symbol, date, tf) {
    const clean = (s, fb) => String(s || fb).toUpperCase().replace(/[^A-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || fb;
    const sym = clean(symbol, 'CHART');
    const dt = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '').trim()) ? String(date).trim() : 'EOD';
    const frame = clean(tf, '1D');
    return `${sym}-${dt}-${frame}.png`.toLowerCase();
  }

  function truncateText(text, maxChars) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!maxChars || s.length <= maxChars) return s;
    return s.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
  }

  function resolveThemePalette(getter, isDark = true) {
    const get = (name, fb) => {
      try {
        const v = getter(name);
        return v && String(v).trim() ? String(v).trim() : fb;
      } catch {
        return fb;
      }
    };
    const d = isDark;
    return {
      bg: get('--bc-bg', d ? '#0f131a' : '#f6f6f7'),
      surface: get('--bc-surface', d ? '#181f2a' : '#ffffff'),
      surface2: get('--bc-surface-2', d ? '#1f2735' : '#f4f4f5'),
      line: get('--bc-line', d ? '#283141' : 'rgba(9,9,11,0.10)'),
      lineStrong: get('--bc-line-strong', d ? '#364256' : 'rgba(9,9,11,0.18)'),
      ink: get('--bc-ink', d ? '#eef2f6' : '#09090b'),
      ink2: get('--bc-ink-2', d ? '#a9b4c4' : '#52525b'),
      muted: get('--bc-muted', d ? '#8391a6' : '#71717a'),
      pos: get('--bc-pos', d ? '#38d388' : '#059669'),
      posBg: get('--bc-pos-bg', d ? 'rgba(56,211,136,0.14)' : 'rgba(5,150,105,0.10)'),
      neg: get('--bc-neg', d ? '#ef6461' : '#e11d48'),
      negBg: get('--bc-neg-bg', d ? 'rgba(239,100,97,0.14)' : 'rgba(225,29,72,0.09)'),
      warn: get('--bc-warn', d ? '#f59042' : '#b45309'),
      warnBg: get('--bc-warn-bg', d ? 'rgba(245,144,66,0.14)' : 'rgba(180,83,9,0.10)'),
      font: get('--bc-font', "'Inter', ui-sans-serif, system-ui, -apple-system, sans-serif"),
    };
  }

  // All layout measurements are logical pixels. The canvas and chart use the same 2× scale.
  function computeCardLayout({
    mode = 'full', width = 1200, chartH, hasStats = true,
    hasResearch = true, includeBottom = true, hasDesc = false,
    chipRows = 0, holdingRows = 0, digestH = 0,
  } = {}) {
    const research = mode === 'full' && hasResearch;
    const bottom = research && includeBottom;
    const pad = 24, gap = 12, innerW = width - 2 * pad;
    const chartY = 82, legendH = 40, statsH = hasStats ? 60 : 0, footerH = research ? 46 : 44;
    const plot = chartH ?? (bottom ? 446 : research ? 504 : 567);
    const statsY = chartY + legendH + plot + 1;
    const researchTopY = research ? statsY + statsH + gap : 0;
    const infoH = 141 + (hasDesc ? 50 : 0);
    const tableH = 73 + (chipRows ? chipRows * 24 : 0) + Math.ceil(holdingRows * 22.5);
    const topRowH = !research ? 0 : bottom ? Math.max(364, infoH + gap + tableH) : 310;
    const companyH = bottom ? infoH : topRowH;
    const holdingY = bottom ? researchTopY + companyH + gap : 0;
    const holdingH = bottom ? topRowH - companyH - gap : 0;
    const researchBottomY = bottom ? researchTopY + topRowH + gap : 0;
    const bottomRowH = bottom ? Math.max(176, digestH) : 0;
    const footerY = bottom ? researchBottomY + bottomRowH
      : research ? researchTopY + topRowH : statsY + statsH;
    return {
      width, height: footerY + footerH, pad, gap, innerW, colW: (innerW - gap) / 2,
      chartY, legendH, chartH: plot, statsY, statsH, researchTopY, companyH,
      holdingY, holdingH, topRowH, researchBottomY, bottomRowH, footerY, footerH,
    };
  }

  function fitText(ctx, text, maxW) {
    const s = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (ctx.measureText(s).width <= maxW) return s;
    if (ctx.measureText('…').width > maxW) return '';
    const chars = Array.from(s);
    let lo = 0, hi = chars.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return chars.slice(0, lo).join('').trimEnd() + '…';
  }

  function wrapLines(ctx, text, maxW, limit) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    for (let i = 0; i < words.length;) {
      if (lines.length === limit - 1) {
        lines.push(fitText(ctx, words.slice(i).join(' '), maxW));
        break;
      }
      let row = words[i++];
      while (i < words.length && ctx.measureText(row + ' ' + words[i]).width <= maxW) {
        row += ' ' + words[i++];
      }
      lines.push(fitText(ctx, row, maxW));
    }
    return lines;
  }

  // A missing quarter leaves a gap. Negative values extend below the shared zero line.
  function barScale(points, top, bottom) {
    const values = points.map(p => p?.value).filter(Number.isFinite);
    if (!values.length) return null;
    const min = Math.min(0, ...values), max = Math.max(0, ...values);
    const at = n => bottom - (n - min) * (bottom - top) / (max - min || 1);
    return { at, zero: at(0), last: points.findLastIndex(p => Number.isFinite(p?.value)) };
  }

  function changeTone(changeText, pal) {
    const s = String(changeText || '').trim();
    if (/^[−-]/.test(s)) return { fg: pal.neg, bg: pal.negBg };
    if (/^\+/.test(s) || (/\d/.test(s) && parseFloat(s.replace(/[^0-9.-]/g, '')) > 0)) return { fg: pal.pos, bg: pal.posBg };
    return { fg: pal.ink2, bg: pal.surface2 };
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') {
      module.exports = { safeFilename, truncateText, resolveThemePalette, computeCardLayout, changeTone, fitText, wrapLines, barScale };
    }
    return;
  }

  if (document.getElementById('bcSnapDialog')) return;

  const $ = id => document.getElementById(id);

  const style = document.createElement('style');
  style.id = 'bcSnapCss';
  style.textContent = `
    #bcSnapDialog{max-width:min(96vw,1234px);width:100%;border:1px solid var(--bc-line-strong,var(--line));border-radius:14px;background:var(--bc-surface,var(--pane,#181f2a));color:var(--bc-ink,var(--ink,#eef2f6));padding:0;box-shadow:var(--bc-shadow-lg,0 24px 60px rgba(0,0,0,.5));font-family:var(--bc-font,inherit)}
    #bcSnapDialog[open]{display:flex;flex-direction:column;max-height:96dvh}
    #bcSnapDialog .snap-opt[hidden]{display:none}
    #bcSnapDialog::backdrop{background:rgba(5,8,14,.72);backdrop-filter:blur(4px)}
    .snap-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-head h2{margin:0;font-size:14px;font-weight:650;letter-spacing:-.01em}
    .snap-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-bottom:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-modes{display:inline-flex;border:1px solid var(--bc-line-strong,var(--line));border-radius:8px;overflow:hidden}
    .snap-modes button{border:0;background:transparent;color:var(--bc-ink-2,var(--muted));padding:5px 11px;font-size:11.5px;font-weight:550;cursor:pointer}
    .snap-modes button.active{background:var(--bc-surface-2,var(--accent));color:var(--bc-ink,var(--ink))}
    .snap-opt{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--bc-ink-2,var(--muted));cursor:pointer}
    .snap-body{padding:8px;overflow:auto;min-height:0;background:var(--bc-bg,#0f131a)}
    #bcSnapPreview{width:100%;max-width:100%;height:auto;box-sizing:border-box;border-radius:10px;border:1px solid var(--bc-line,var(--line));display:block}
    .snap-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;border-top:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-status{font-size:11.5px;color:var(--bc-muted,var(--muted))}
    .snap-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .snap-btn{border:1px solid var(--bc-line-strong,var(--line));background:var(--bc-surface-2,transparent);color:var(--bc-ink,var(--ink));border-radius:7px;padding:6px 12px;font-size:12px;font-weight:580;cursor:pointer}
    @media(max-width:700px){
      #bcSnapDialog{max-width:98vw}
      #bcSnapDialog .snap-body{padding:0}
      #bcSnapDialog .snap-head,#bcSnapDialog .snap-bar,#bcSnapDialog .snap-foot{padding:8px 10px;gap:7px}
    }
    .snap-btn:hover{filter:brightness(1.08)}
    .snap-btn.primary{background:var(--bc-ink,#eef2f6);color:var(--bc-bg,#0f131a);border-color:transparent}
  `;
  document.head.appendChild(style);

  const dialog = document.createElement('dialog');
  dialog.id = 'bcSnapDialog';
  dialog.setAttribute('aria-labelledby', 'bcSnapTitle');
  dialog.innerHTML = `
    <div class="snap-head">
      <h2 id="bcSnapTitle">Chart Snapshot · 2× Retina PNG</h2>
      <button type="button" class="snap-btn" id="bcSnapClose" style="padding:4px 9px">Close ×</button>
    </div>
    <div class="snap-bar">
      <div class="snap-modes" role="tablist" aria-label="Snapshot layout">
        <button type="button" data-snap-mode="full" class="active">Full Research Card</button>
        <button type="button" data-snap-mode="chart">Chart Only</button>
      </div>
      <label class="snap-opt" id="bcSnapIncWrap"><input type="checkbox" id="bcSnapIncBottom" checked> Include shareholding &amp; call digest</label>
    </div>
    <div class="snap-body"><canvas id="bcSnapPreview"></canvas></div>
    <div class="snap-foot">
      <span class="snap-status" id="bcSnapStatus">Ready · 2400px crisp PNG</span>
      <div class="snap-actions">
        <button type="button" class="snap-btn" id="bcSnapCopy">Copy image</button>
        <button type="button" class="snap-btn primary" id="bcSnapDownload">Download PNG</button>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  let mode = 'full';
  let includeBottom = true;
  let lastMeta = { symbol: 'CHART', date: 'EOD', tf: '1D' };

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function readChartDom() {
    const symbol = ($('symbol')?.textContent || $('rightSymbol')?.textContent || '').trim().toUpperCase();
    const dateLine = ($('date')?.textContent || '').trim();
    const dateMatch = dateLine.match(/\d{4}-\d{2}-\d{2}/);
    const price = ($('price')?.textContent || '—').trim();
    const change = ($('change')?.textContent || '').trim();
    const tf = (document.querySelector('.charttools [data-tf].active')?.textContent || '1D').trim();
    const range = (document.querySelector('.charttools [data-range].active')?.textContent || '').trim();
    const xRange = ($('xRange')?.textContent || '').trim();
    const xLegend = ($('xLegend')?.textContent || $('legend')?.textContent || '').replace(/\s+/g, ' ').trim();
    const avgEl = $('xAverages');
    const xAverages = avgEl
      ? ([...avgEl.children].length
          ? [...avgEl.children].map(el => (el.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('  ·  ')
          : (avgEl.textContent || '').replace(/\s+/g, ' ').trim())
      : '';
    const stats = [...document.querySelectorAll('#xStats > div')].slice(0, 6).map(div => ({
      label: (div.querySelector('small')?.textContent || '').trim(),
      value: (div.querySelector('b')?.textContent || '—').trim(),
    }));
    return {
      symbol: symbol && symbol !== '—' ? symbol : 'CHART',
      date: dateMatch ? dateMatch[0] : '',
      dateLine,
      price,
      change,
      tf,
      range,
      xRange,
      xLegend,
      xAverages,
      stats,
      chartCanvas: $('chart'),
    };
  }

  function paint(ctx, p) {
    const font = (size, weight = 400) => { ctx.font = weight + ' ' + size + 'px ' + p.font; };
    function text(s, x, y, size = 13, weight = 400, color = p.ink, align = 'left', max = Infinity) {
      font(size, weight);
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      const label = fitText(ctx, s, max);
      ctx.fillText(label, x, y);
      return ctx.measureText(label).width;
    }
    function box(x, y, w, h, radius, fill, stroke) {
      roundRect(ctx, x, y, w, h, radius);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    function rule(x, y, x2, y2, color = p.lineStrong, width = 1) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }
    function tag(label, x, y, size, fg, bg, right = false, max = 300, h = 24) {
      font(size, 700);
      const s = fitText(ctx, label, max - 18);
      const width = ctx.measureText(s).width + 18;
      const left = right ? x - width : x;
      box(left, y - h / 2, width, h, 6, bg);
      text(s, left + width / 2, y, size, 700, fg, 'center');
      return width;
    }
    return { ctx, p, font, text, box, rule, tag };
  }

  function drawHeader(d, layout, dom, rd, plot, stamp) {
    const { text, tag, p } = d;
    const l = layout.pad, r = l + layout.innerW;
    const tone = changeTone(dom.change, p);
    const change = /^\d/.test(dom.change) && parseFloat(dom.change) > 0 ? '+' + dom.change : dom.change;
    const changeW = change ? tag(change, r, 32, 15, tone.fg, tone.bg, true, 170, 30) + 13 : 0;
    const priceW = text(dom.price, r - changeW, 32, 29, 700, p.ink, 'right', 275);
    const rightEdge = r - changeW - priceW - 20;
    let x = l + text(dom.symbol, l, 32, 30, 700, p.ink, 'left', rightEdge - l - 160) + 14;
    x += tag([dom.tf, dom.range].filter(Boolean).join(' · '), x, 32, 13, p.ink2, p.surface2, false, 130) + 13;
    if (rd?.companyName && rd.companyName !== dom.symbol && rightEdge > x + 24) {
      text(rd.companyName, x, 33, 16, 400, p.ink2, 'left', rightEdge - x);
    }
    // Keep the terminal's freshness and adjustment flags with the original quote.
    const details = [dom.dateLine, plot?.range || dom.xRange].filter(Boolean).join('   ·   ');
    text(details, l + 1, 61, 13.5, 500, p.muted, 'left', layout.innerW - 270);
    text('Captured ' + stamp, r, 61, 13, 500, p.muted, 'right', 265);
  }

  function drawLegend(d, layout, dom, plot) {
    const { ctx, text, rule, font, p } = d;
    const left = layout.pad + 17, right = layout.width - left;
    const y = layout.chartY + layout.legendH / 2;
    if (!plot) {
      const label = [dom.xLegend, dom.xAverages].filter(Boolean).join('  ·  ');
      text(label || 'Price and volume', left, y, 13, 500, p.ink2, 'left', right - left);
      return;
    }
    let x = left + text(plot.day, left, y, 13.5, 700, p.ink2) + 17;
    rule(x, y - 8, x, y + 8);
    x += 17;
    plot.ohlc.forEach((value, i) => {
      x += text('OHLC'[i], x, y, 13, 500, p.muted) + 6;
      x += text(value, x, y, 14, 700, i === 3 ? (plot.up ? p.pos : p.neg) : p.ink) + 19;
    });
    // Scale the complete legend together if several optional studies are enabled.
    const studies = plot.studies;
    if (!studies.length) return;
    let required = -20;
    for (const s of studies) {
      font(13.5, 700);
      required += ctx.measureText(s.value).width + 50;
      font(12.5, 500);
      required += ctx.measureText(s.label).width;
    }
    ctx.save();
    ctx.translate(right, y);
    const scale = required > 0 ? Math.min(1, Math.max(0, right - x) / required) : 1;
    ctx.scale(scale, scale);
    let end = 0;
    for (let i = studies.length - 1; i >= 0; i--) {
      const s = studies[i];
      end -= text(s.value, end, 0, 13.5, 700, p.ink, 'right') + 6;
      end -= text(s.label, end, 0, 12.5, 500, p.ink2, 'right') + 7;
      rule(end - 17, 0, end, 0, s.color, 2.6);
      end -= 37;
    }
    ctx.restore();
  }

  function drawMain(d, layout, dom, plot) {
    const { ctx, text, box, rule, p } = d;
    const { pad, chartY, statsY, statsH, legendH, chartH, innerW } = layout;
    const top = chartY + legendH;
    box(pad, chartY, innerW, statsY + statsH - chartY, 12, p.surface, p.line);
    drawLegend(d, layout, dom, plot);
    const canvas = plot?.canvas || (window.proChart?.snapshot ? null : dom.chartCanvas);
    if (canvas?.width && canvas.height) {
      ctx.save();
      roundRect(ctx, pad + 1, chartY + 1, innerW - 2, statsY + statsH - chartY - 2, 11);
      ctx.clip();
      ctx.fillStyle = plot?.background || p.bg;
      ctx.fillRect(pad + 1, top, innerW - 2, chartH);
      if (plot) {
        ctx.drawImage(canvas, pad + 6, top, innerW - 12, chartH);
      } else {
        // A browser may briefly have the previous cached shell. Never distort its canvas.
        const scale = Math.min((innerW - 12) / canvas.width, chartH / canvas.height);
        const w = canvas.width * scale, h = canvas.height * scale;
        ctx.drawImage(canvas, (layout.width - w) / 2, top + (chartH - h) / 2, w, h);
      }
      ctx.restore();
    } else {
      text('Waiting for price history', layout.width / 2, top + chartH / 2, 16, 500, p.muted, 'center');
    }
    if (!statsH) return;
    rule(pad + 1, statsY, pad + innerW - 1, statsY, p.line);
    const w = innerW / dom.stats.length;
    dom.stats.forEach((stat, i) => {
      const x = pad + w * i;
      if (i) rule(x, statsY + 12, x, statsY + statsH - 12);
      text(stat.label.toUpperCase(), x + 17, statsY + 17, 12, 700, p.muted, 'left', w - 28);
      const highlight = i === 0 && /^(ready|triggered|vcp)/i.test(stat.value);
      text(stat.value, x + 17, statsY + 40, 17.5, 700, highlight ? p.pos : p.ink, 'left', w - 28);
    });
  }

  function drawCompany(d, layout, rd) {
    const { ctx, p, text, font, rule, box } = d;
    const { pad: x, researchTopY: y, colW: w, companyH: h, holdingH } = layout;
    box(x, y, w, h, 11, p.surface, p.line);
    text('Company ratios', x + 15, y + 20, 15, 700);
    text(rd.mcDate, x + w - 15, y + 20, 12.5, 500, p.muted, 'right', w - 185);
    const crumbs = (rd.crumbs || []).join('  ›  ');
    text(crumbs || rd.companyName, x + 15, y + 41, 12, 500, p.ink2, 'left', w - 30);
    const cell = (w - 30) / 3;
    const start = holdingH ? 65 : 83, step = holdingH ? 41 : 75;
    for (let i = 1; i < 3; i++) {
      const sx = x + 15 + i * cell;
      rule(sx, y + start - 6, sx, y + start + step + (holdingH ? 22 : 35));
    }
    (rd.kpis || []).slice(0, 6).forEach(([name, value], i) => {
      const col = i % 3;
      const xx = x + 15 + cell * col + (col ? 15 : 0);
      const yy = y + start + Math.floor(i / 3) * step;
      text(name === 'MCAP' ? 'Market cap' : name, xx, yy, holdingH ? 12.5 : 14, 500, p.muted, 'left', cell - 23);
      text(value ?? '—', xx, yy + (holdingH ? 18 : 25), holdingH ? 16.5 : 19, 700, p.ink, 'left', cell - 23);
    });
    if (rd.desc) {
      font(12.5);
      wrapLines(ctx, rd.desc, w - 30, holdingH ? 3 : 5).forEach((line, i) =>
        text(line, x + 15, y + (holdingH ? 143 : 220) + i * 15.5, 12.5, 400, p.ink2));
    }
  }

  function drawBars(d, points, x, y, w, h) {
    const { ctx, p, text, box, rule } = d;
    const bottom = y + h;
    const scale = barScale(points, y, bottom);
    if (!scale) {
      text('No quarters reported', x + w / 2, y + h / 2, 12, 500, p.muted, 'center');
      return;
    }
    const slot = w / points.length, bw = Math.min(30, slot * .62);
    ctx.setLineDash([3, 4]);
    rule(x, y + h / 2, x + w, y + h / 2, p.lineStrong, .8);
    ctx.setLineDash([]);
    rule(x, scale.zero, x + w, scale.zero, p.lineStrong);
    points.forEach((point, i) => {
      const v = point?.value;
      if (!Number.isFinite(v) || v === 0) return;
      const end = scale.at(v);
      const height = Math.abs(end - scale.zero);
      ctx.globalAlpha = i === scale.last ? 1 : .68;
      box(x + (i + .5) * slot - bw / 2, Math.min(scale.zero, end), bw, height, 2, v < 0 ? p.neg : p.pos);
      ctx.globalAlpha = 1;
    });
    text(points[0]?.short || '', x, bottom + 14, 12, 500, p.muted, 'left', w * .33);
    if (points.length >= 5) {
      const mid = Math.floor((points.length - 1) / 2);
      text(points[mid]?.short || '', x + (mid + .5) * slot, bottom + 14, 12, 500, p.muted, 'center', w * .3);
    }
    if (points.length > 1) text(points.at(-1)?.short || '', x + w, bottom + 14, 12, 500, p.muted, 'right', w * .33);
  }

  function drawResults(d, layout, rd) {
    const { p, text, box } = d;
    const { colW: w, pad, gap, researchTopY: y, topRowH: h } = layout;
    const x = pad + w + gap;
    const deck = window.BCResearchDeck;
    const metrics = (rd.qMetrics || []).slice(0, 4);
    const period = metrics[0]?.periodLabel;
    const common = period && metrics.every(m => m.periodLabel === period);
    const basis = rd.stmtBasis || (rd.feedsLoaded ? 'XBRL / Baseline' : 'Loading…');
    box(x, y, w, h, 11, p.surface, p.line);
    text('Quarterly results', x + 15, y + 20, 15, 700);
    text(common ? basis + '   ·   ' + period : basis, x + w - 15, y + 20, 12.5, 500, p.muted, 'right', w - 190);
    if (!metrics.length) text('No quarterly data available', x + 15, y + 65, 14, 500, p.muted);
    const cw = (w - 38) / 2, ch = (h - 64) / 2;
    metrics.forEach((m, i) => {
      const xx = x + 14 + i % 2 * (cw + 10), yy = y + 40 + Math.floor(i / 2) * (ch + 10);
      box(xx, yy, cw, ch, 8, p.surface2);
      text(m.label, xx + 12, yy + 17, 14, 500, p.ink2, 'left', common ? cw - 24 : cw - 105);
      if (!common) text(m.periodLabel || '—', xx + cw - 12, yy + 17, 11.5, 500, p.muted, 'right', 82);
      const value = m.unit === 'eps' ? deck.fmtEps(m.latest) : deck.fmtCr(m.latest);
      const yoy = Number.isFinite(m.yoy) ? deck.fmtSigned(m.yoy, 1, '%') + ' YoY' : 'YoY —';
      const tone = m.yoy > 0 ? p.pos : m.yoy < 0 ? p.neg : p.muted;
      const valWidth = text(value, xx + 12, yy + 40, 18, 700, p.ink, 'left', cw - 114);
      text(yoy, xx + cw - 12, yy + 40, 13, 700, tone, 'right', cw - valWidth - 32);
      drawBars(d, m.points || [], xx + 12, yy + 57, cw - 24, ch - 83);
    });
  }

  function ownershipChips(d, rd, available) {
    const { font, ctx } = d;
    font(11.5, 700);
    const chips = [];
    let row = 0, x = 0;
    for (const chip of (rd.chips || []).slice(0, 4)) {
      const label = fitText(ctx, chip.text.replace(/(\d)Q running/, '$1Q'), available - 18);
      const w = ctx.measureText(label).width + 18;
      if (x && x + w > available) { x = 0; row++; }
      if (row > 1) break;
      chips.push({ x, row, label, tone: chip.tone });
      x += w + 8;
    }
    return chips;
  }

  function drawOwnership(d, layout, rd, chips, holders) {
    const { p, text, box, rule, tag } = d;
    const { pad: x, holdingY: y, holdingH: h, colW: w } = layout;
    const rows = (rd.hRows || []).slice(-4);
    const deck = window.BCResearchDeck;
    box(x, y, w, h, 11, p.surface, p.line);
    text('Quarterly shareholding', x + 15, y + 20, 15, 700);
    text(rd.totalHoldings ? rd.totalHoldings + ' Q indexed' : 'No data', x + w - 15, y + 20, 12.5, 500, p.muted, 'right');
    chips.forEach(chip => {
      const tone = ['pos', 'neg', 'warn'].includes(chip.tone) ? chip.tone : '';
      tag(chip.label, x + 15 + chip.x, y + 45 + 24 * chip.row, 11.5,
        tone ? p[tone] : p.ink2, tone ? p[tone + 'Bg'] : p.surface2, false, w - 30, 22);
    });
    if (!rows.length) {
      text('No quarterly shareholding filings loaded.', x + 15, y + h / 2, 13, 400, p.muted);
      return;
    }
    const first = x + 14, tableW = w - 28;
    const header = y + 50 + ((chips.at(-1)?.row ?? -1) + 1) * 24;
    const step = (tableW - 119) / rows.length;
    const rowH = (y + h - header - 24) / holders.length;
    const right = i => first + 119 + step * (i + 1) - 9;
    box(first, header - 11, tableW, 22, 5, p.surface2);
    text('Holder', first + 7, header, 11.5, 700, p.muted);
    rows.forEach((row, i) => text(deck.formatPeriodShort(row[0]), right(i), header, 11.5, 700,
      i === rows.length - 1 ? p.ink : p.muted, 'right', step - 10));
    holders.forEach(([label, k], j) => {
      const cy = header + 11 + (j + .5) * rowH;
      if (j) rule(first, cy - rowH / 2, first + tableW, cy - rowH / 2, p.line, .8);
      text(label, first + 7, cy, 13, 500, p.ink2);
      rows.forEach((row, i) => {
        const latest = i === rows.length - 1;
        const value = Number.isFinite(row[k]) ? deck.fmt(row[k], 2) + '%' : '—';
        text(value, right(i), cy, 13, latest ? 700 : 500, latest ? p.ink : p.ink2, 'right', step - 10);
      });
    });
  }

  // Use only the selected report's own words. Keep verification warnings visible
  // independently of the available room for the source, model or call summary.
  function callColumns(digest) {
    if (!digest) return [];
    const sections = (digest.sections || []).map(sec => ({
      label: sec.label,
      body: (sec.items || []).map(it => it.text + (it.page ? ' (p.' + it.page + ')' : '')).join(' · '),
    })).filter(s => s.body);
    const summary = String(digest.summary || '').trim();
    if (summary) {
      // Some external reports repeat the report heading and filing metadata as a
      // fourth topic. Prefer the actual results, changes and business segments.
      if (sections.length > 3 && /concall|earnings call/i.test(sections[0].label)) sections.shift();
      const key = sections.findIndex(sec => /^key (numbers|metrics|figures)/i.test(sec.label));
      if (key > 0) sections.unshift(...sections.splice(key, 1));
      if (sections.length < 3) sections.unshift({ label: 'Summary', body: summary });
      else sections[0].body = summary + ' ' + sections[0].body;
    }
    return sections.slice(0, 3);
  }

  function drawCall(d, layout, digest) {
    const { ctx, p, box, text, rule, font, tag } = d;
    const { pad: x, innerW: w, researchBottomY: y, bottomRowH: h } = layout;
    box(x, y, w, h, 11, p.surface, p.line);
    const title = ['Latest call', digest?.period].filter(Boolean).join('   ·   ');
    const lw = text(title, x + 16, y + 22, 15, 700, p.ink, 'left', 295);
    text(digest?.date, x + lw + 30, y + 22, 12.5, 500, p.muted, 'left', 115);
    let end = x + w - 16;
    if (digest?.unverifiedCount) {
      const warning = digest.unverifiedCount + ' unverified ' + (digest.unverifiedCount === 1 ? 'figure' : 'figures');
      end -= tag(warning, end, y + 22, 11.5, p.warn, p.warnBg, true, 240, 23) + 14;
    }
    const source = [digest?.originLabel, digest?.tone, digest?.model].filter(Boolean).join('  ·  ');
    text(source, end, y + 22, 12, 500, p.muted, 'right', end - x - lw - 160);
    rule(x + 16, y + 43, x + w - 16, y + 43);
    const cols = callColumns(digest);
    if (!cols.length) {
      const note = !digest ? 'No verified earnings-call transcript indexed for this company.'
        : digest.summaryLoading ? 'Loading published call summary…'
        : digest.summaryFailed ? 'Published summary unavailable. Check the source note in the Research Deck.'
        : digest.extRaw ? 'Open the full note in the Research Deck to read this report.'
        : 'Transcript indexed. No structured summary is available.';
      text(note, x + 17, y + 72, 14, 500, p.ink2);
      return;
    }
    const cw = w / cols.length;
    cols.forEach((col, i) => {
      const xx = x + i * cw;
      if (i) rule(xx, y + 57, xx, y + h - 16);
      text(col.label, xx + 17, y + 65, 14, 700, p.ink, 'left', cw - 34);
      font(14);
      let lines = wrapLines(ctx, col.body, cw - 34, 5);
      // Prefer complete source bullets to a cut-off number where possible.
      if (lines.at(-1)?.endsWith('…') && col.body.includes(' · ')) {
        const first = wrapLines(ctx, col.body.split(' · ')[0], cw - 34, 5);
        if (first.length >= 3 && !first.at(-1).endsWith('…')) lines = first;
      }
      lines.forEach((line, j) => text(line, xx + 17, y + 88 + j * 18, 14, 400, p.ink2));
    });
  }

  function renderSnapshot() {
    const outCanvas = $('bcSnapPreview');
    if (!outCanvas) return;
    const dom = readChartDom();
    const rd = window.BCResearchDeck?.getSnapshotData?.(dom.symbol) || null;
    const hasResearch = Boolean(rd && mode === 'full');
    const isDark = document.documentElement.dataset.theme !== 'light';
    const css = getComputedStyle(document.documentElement);
    const pal = resolveThemePalette(name => css.getPropertyValue(name), isDark);
    if (isDark) Object.assign(pal, {
      bg: '#0c1119', surface: '#161f2c', surface2: '#1d2939', line: '#2b3849', lineStrong: '#304053',
      ink: '#f2f6fc', ink2: '#c8d5e4', muted: '#a3b3c8', pos: '#42daa1', neg: '#ff6d70',
      posBg: '#153633', warn: '#ffb967', warnBg: '#3a2c21',
    });
    const ctx = outCanvas.getContext('2d');
    const d = paint(ctx, pal);
    const holders = [['Promoters', 1], ['FIIs', 2], ['DIIs', 3]];
    if (rd?.hRows?.some(row => Number.isFinite(row[9]))) holders.push(['Mutual funds', 9]);
    holders.push(['Public / other', 4]);
    const options = { mode, hasStats: !!dom.stats.length, hasResearch, includeBottom, hasDesc: !!rd?.desc };
    const chips = hasResearch && includeBottom ? ownershipChips(d, rd, computeCardLayout(options).colW - 30) : [];
    const layout = computeCardLayout({
      ...options, chipRows: (chips.at(-1)?.row ?? -1) + 1, holdingRows: holders.length,
    });
    const plot = window.proChart?.snapshot?.(layout.innerW - 12, layout.chartH);
    const stamp = new Date(Date.now() + 19800000).toISOString().slice(0, 16).replace('T', ' ') + ' IST';
    lastMeta = { symbol: dom.symbol, date: dom.date || 'EOD', tf: dom.tf || '1D' };
    outCanvas.width = layout.width * 2;
    outCanvas.height = layout.height * 2;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, layout.width, layout.height);
    drawHeader(d, layout, dom, rd, plot, stamp);
    drawMain(d, layout, dom, plot);
    if (hasResearch) {
      drawCompany(d, layout, rd);
      drawResults(d, layout, rd);
      if (includeBottom) {
        drawOwnership(d, layout, rd, chips, holders);
        drawCall(d, layout, rd.digest);
      }
    }
    const footer = layout.height - 22;
    const brand = d.text('Breakout Charts T1', layout.pad, footer, 12, 700, pal.ink2);
    d.text('·    Research snapshot    ·    Not investment advice', layout.pad + brand + 12, footer, 12, 500, pal.muted);
    d.text(dom.symbol + '   /   ' + dom.tf + '     ·     ' + outCanvas.width + ' × ' + outCanvas.height + ' px',
      layout.width - layout.pad, footer, 12, 500, pal.muted, 'right', 560);

    const status = $('bcSnapStatus');
    if (status) {
      const loadingNote = mode === 'full' && rd
        ? (!rd.feedsLoaded && rd.feedsState === 'loading'
            ? ' · loading live Research Deck feeds…'
            : (rd.digest?.summaryLoading ? ' · loading call summary…' : ''))
        : '';
      status.textContent = `${safeFilename(lastMeta.symbol, lastMeta.date, lastMeta.tf)} · ${outCanvas.width}×${outCanvas.height}px${loadingNote}`;
    }
  }

  function ensureSnapshotData() {
    window.BCResearchDeck?.ensureFeeds?.();
    const dom = readChartDom();
    const rd = window.BCResearchDeck?.getSnapshotData?.(dom.symbol);
    if (rd?.digest?.extRaw && !rd.digest.summary && !rd.digest.sections?.length && !rd.digest.summaryLoaded && !rd.digest.summaryFailed) {
      window.BCResearchDeck?.ensureConcallSummary?.(rd.digest.extRaw);
    }
  }

  function openModal(initialMode = 'full') {
    mode = initialMode === 'chart' ? 'chart' : 'full';
    dialog.querySelectorAll('[data-snap-mode]').forEach(b => b.classList.toggle('active', b.dataset.snapMode === mode));
    const incWrap = $('bcSnapIncWrap');
    if (incWrap) incWrap.hidden = mode !== 'full';
    if (mode === 'full') ensureSnapshotData();
    renderSnapshot();
    if (!dialog.open) dialog.showModal();
  }

  // Modal listeners
  $('bcSnapClose')?.addEventListener('click', () => dialog.close());
  dialog.querySelectorAll('[data-snap-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.snapMode;
      dialog.querySelectorAll('[data-snap-mode]').forEach(b => b.classList.toggle('active', b.dataset.snapMode === mode));
      const incWrap = $('bcSnapIncWrap');
      if (incWrap) incWrap.hidden = mode !== 'full';
      if (mode === 'full') ensureSnapshotData();
      renderSnapshot();
    });
  });
  $('bcSnapIncBottom')?.addEventListener('change', e => {
    includeBottom = !!e.target.checked;
    renderSnapshot();
  });
  $('bcSnapDownload')?.addEventListener('click', () => {
    const outCanvas = $('bcSnapPreview');
    if (!outCanvas) return;
    const filename = safeFilename(lastMeta.symbol, lastMeta.date, lastMeta.tf);
    outCanvas.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      window.BC?.toast?.(`Saved ${filename}`);
    }, 'image/png');
  });
  $('bcSnapCopy')?.addEventListener('click', () => {
    const outCanvas = $('bcSnapPreview');
    const status = $('bcSnapStatus');
    if (!outCanvas || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      if (status) status.textContent = 'Clipboard image copy unavailable in this browser — use Download PNG.';
      return;
    }
    outCanvas.toBlob(async blob => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        if (status) status.textContent = 'Copied PNG to clipboard!';
        window.BC?.toast?.('Snapshot copied to clipboard');
      } catch {
        if (status) status.textContent = 'Clipboard blocked — use Download PNG instead.';
      }
    }, 'image/png');
  });

  window.addEventListener('bc-research-deck-ready', () => {
    if (dialog.open && mode === 'full') {
      ensureSnapshotData();
      renderSnapshot();
    }
  });

  // Mount Snapshot button in chart toolbar (right before #xFocus)
  function mountButtons() {
    const tools = document.querySelector('.charttools');
    if (tools && !$('bcSnapBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'bcSnapBtn';
      btn.title = 'Export crisp 2× PNG snapshot (chart + Research Deck)';
      btn.setAttribute('aria-label', 'Export chart snapshot PNG');
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
      btn.addEventListener('click', () => openModal('full'));
      const focusBtn = $('xFocus');
      if (focusBtn && focusBtn.parentElement === tools) tools.insertBefore(btn, focusBtn);
      else tools.appendChild(btn);
    }
    const rdActions = document.querySelector('#bcResearchDeck .rd-actions');
    if (rdActions && !$('rdSnapBtn')) {
      const rdBtn = document.createElement('button');
      rdBtn.type = 'button';
      rdBtn.id = 'rdSnapBtn';
      rdBtn.className = 'rd-btn';
      rdBtn.textContent = 'Snapshot PNG';
      rdBtn.title = 'Export full chart + Research Deck snapshot card';
      rdBtn.addEventListener('click', () => openModal('full'));
      rdActions.prepend(rdBtn);
    }
  }

  // Redraw a pending export when its symbol's history or fonts finish loading.
  const refreshOpen = () => { if (dialog.open) renderSnapshot(); };
  document.addEventListener('terminal:data-ready', refreshOpen);
  document.fonts?.addEventListener?.('loadingdone', refreshOpen);
  window.BCChartSnapshot = { open: openModal, render: renderSnapshot };
  mountButtons();
  window.addEventListener('load', mountButtons);
})();
