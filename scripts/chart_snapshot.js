/* Chart Snapshot Card Exporter — zero-dependency 2x Retina PNG generator.
 * Composites the live #chart canvas, price header, technical stats strip, and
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

  function computeCardLayout({
    mode = 'full',
    width = 1200,
    chartH = 420,
    hasStats = true,
    hasResearch = true,
    includeBottom = true,
    hasDesc = false,
    chipRows = 0,
    holdingRows = 0,
    digestH = 0,
  } = {}) {
    const pad = 28;
    const innerPad = 22;
    const innerW = width - pad * 2;
    const headerH = 82;
    const legendH = 26;
    const statsH = hasStats ? 68 : 0;
    const topRowH = hasResearch ? (hasDesc ? 268 : 238) : 0;
    const bottomRowH = (hasResearch && includeBottom)
      ? Math.max(210, 96 + chipRows * 26 + holdingRows * 25, digestH)
      : 0;
    const footerH = 38;
    const gap = 14;

    let y = pad;
    const headerY = y; y += headerH;
    const chartY = y; y += legendH + chartH + 10;
    const statsY = y; y += statsH ? statsH + gap : gap;
    const researchTopY = mode === 'full' && hasResearch ? y : 0;
    if (mode === 'full' && hasResearch) y += topRowH + gap;
    const researchBottomY = mode === 'full' && hasResearch && includeBottom ? y : 0;
    if (mode === 'full' && hasResearch && includeBottom) y += bottomRowH + gap;
    const footerY = y; y += footerH;
    const totalH = y + pad - 6;

    return {
      width,
      height: totalH,
      pad,
      innerPad,
      innerW,
      headerY,
      headerH,
      chartY,
      legendH,
      chartH,
      statsY,
      statsH,
      researchTopY,
      topRowH,
      researchBottomY,
      bottomRowH,
      footerY,
      footerH,
      gap,
    };
  }

  function changeTone(changeText, pal) {
    const s = String(changeText || '').trim();
    if (/^[−-]/.test(s)) return { fg: pal.neg, bg: pal.negBg };
    if (/^\+/.test(s) || (/\d/.test(s) && parseFloat(s.replace(/[^0-9.-]/g, '')) > 0)) return { fg: pal.pos, bg: pal.posBg };
    return { fg: pal.ink2, bg: pal.surface2 };
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') {
      module.exports = { safeFilename, truncateText, resolveThemePalette, computeCardLayout, changeTone };
    }
    return;
  }

  if (document.getElementById('bcSnapDialog')) return;

  const $ = id => document.getElementById(id);

  const style = document.createElement('style');
  style.id = 'bcSnapCss';
  style.textContent = `
    #bcSnapDialog{max-width:min(96vw,960px);width:100%;border:1px solid var(--bc-line-strong,var(--line));border-radius:14px;background:var(--bc-surface,var(--pane,#181f2a));color:var(--bc-ink,var(--ink,#eef2f6));padding:0;box-shadow:var(--bc-shadow-lg,0 24px 60px rgba(0,0,0,.5));font-family:var(--bc-font,inherit)}
    #bcSnapDialog::backdrop{background:rgba(5,8,14,.72);backdrop-filter:blur(4px)}
    .snap-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-head h2{margin:0;font-size:14px;font-weight:650;letter-spacing:-.01em}
    .snap-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-bottom:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-modes{display:inline-flex;border:1px solid var(--bc-line-strong,var(--line));border-radius:8px;overflow:hidden}
    .snap-modes button{border:0;background:transparent;color:var(--bc-ink-2,var(--muted));padding:5px 11px;font-size:11.5px;font-weight:550;cursor:pointer}
    .snap-modes button.active{background:var(--bc-surface-2,var(--accent));color:var(--bc-ink,var(--ink))}
    .snap-opt{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--bc-ink-2,var(--muted));cursor:pointer}
    .snap-body{padding:14px 16px;max-height:68vh;overflow:auto;display:flex;justify-content:center;background:var(--bc-bg,#0f131a)}
    #bcSnapPreview{max-width:100%;height:auto;border-radius:10px;border:1px solid var(--bc-line,var(--line));display:block}
    .snap-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;border-top:1px solid var(--bc-line,var(--line));flex-wrap:wrap}
    .snap-status{font-size:11.5px;color:var(--bc-muted,var(--muted))}
    .snap-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .snap-btn{border:1px solid var(--bc-line-strong,var(--line));background:var(--bc-surface-2,transparent);color:var(--bc-ink,var(--ink));border-radius:7px;padding:6px 12px;font-size:12px;font-weight:580;cursor:pointer}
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

  function wrapLines(ctx, text, maxW, maxLines = 3) {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = cur + ' ' + words[i];
      if (ctx.measureText(next).width <= maxW) {
        cur = next;
      } else {
        lines.push(cur);
        if (lines.length >= maxLines - 1) {
          let rest = words.slice(i).join(' ');
          while (rest.length > 1 && ctx.measureText(rest + '…').width > maxW) {
            rest = rest.slice(0, -1).trimEnd();
          }
          lines.push(rest + '…');
          return lines;
        }
        cur = words[i];
      }
    }
    lines.push(cur);
    return lines;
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

  function drawMiniBars(ctx, x, y, w, h, metric, pal) {
    const pts = Array.isArray(metric?.points) ? metric.points : [];
    const valid = pts.map(p => p?.value).filter(Number.isFinite);
    if (!valid.length) {
      ctx.fillStyle = pal.muted;
      ctx.font = `500 10px ${pal.font}`;
      ctx.fillText('No quarters reported', x, y + h / 2);
      return;
    }
    const maxV = Math.max(0, ...valid);
    const minV = Math.min(0, ...valid);
    const span = (maxV - minV) || Math.max(1, Math.abs(maxV));
    const plotT = y + 4;
    const plotB = y + h - 14;
    const plotH = Math.max(12, plotB - plotT);
    const zeroY = plotT + (maxV / span) * plotH;

    ctx.strokeStyle = pal.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, zeroY);
    ctx.lineTo(x + w, zeroY);
    ctx.stroke();

    const n = pts.length;
    const slot = w / Math.max(1, n);
    const barW = Math.max(4, Math.min(13, slot * 0.66));
    let lastValid = -1;
    for (let i = n - 1; i >= 0; i--) if (Number.isFinite(pts[i]?.value)) { lastValid = i; break; }

    for (let i = 0; i < n; i++) {
      const v = pts[i]?.value;
      if (!Number.isFinite(v)) continue;
      const yVal = plotT + ((maxV - v) / span) * plotH;
      const top = Math.min(yVal, zeroY);
      const bh = Math.max(2, Math.abs(zeroY - yVal));
      const bx = x + i * slot + (slot - barW) / 2;
      ctx.globalAlpha = i === lastValid ? 1 : 0.68;
      ctx.fillStyle = v < 0 ? pal.neg : pal.pos;
      roundRect(ctx, bx, top, barW, bh, 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = pal.muted;
    ctx.font = `500 9px ${pal.font}`;
    ctx.textAlign = 'left';
    ctx.fillText(pts[0]?.short || '', x, y + h - 2);
    if (pts.length >= 5) {
      ctx.textAlign = 'center';
      ctx.fillText(pts[Math.floor((pts.length - 1) / 2)]?.short || '', x + w / 2, y + h - 2);
    }
    ctx.textAlign = 'right';
    ctx.fillText(pts[pts.length - 1]?.short || '', x + w, y + h - 2);
    ctx.textAlign = 'left';
  }

  function renderSnapshot() {
    const outCanvas = $('bcSnapPreview');
    if (!outCanvas) return;
    const dom = readChartDom();
    const rd = window.BCResearchDeck?.getSnapshotData?.(dom.symbol) || null;
    const hasResearch = Boolean(rd && mode === 'full');
    const isDark = document.documentElement.dataset.theme !== 'light';
    const rootCss = getComputedStyle(document.documentElement);
    const pal = resolveThemePalette(name => rootCss.getPropertyValue(name), isDark);

    const chartCanvas = dom.chartCanvas;
    const W = 1200;
    const srcW = chartCanvas?.width || 1140;
    const srcH = chartCanvas?.height || 420;
    const targetChartW = W - 56;
    const chartH = Math.max(300, Math.min(480, Math.round(targetChartW * (srcH / Math.max(1, srcW)))));
    const ctx = outCanvas.getContext('2d');
    const pad = 28;
    const colW = (W - pad * 2 - 14) / 2;
    const hasMf = Boolean(rd?.hRows?.some(r => Number.isFinite(r[9])));
    const holdingRows = rd?.hRows?.length ? (hasMf ? 5 : 4) : 0;
    let chipRows = 0;
    if (hasResearch && includeBottom && rd?.chips?.length) {
      ctx.font = `600 10px ${pal.font}`;
      let cx = 0;
      let rowsUsed = 1;
      for (const chip of rd.chips.slice(0, 4)) {
        const txt = truncateText(chip.text, 56);
        const cw = ctx.measureText(txt).width + 16;
        if (cx > 0 && cx + cw > colW - 32) {
          rowsUsed++;
          if (rowsUsed > 2) break;
          cx = cw + 6;
        } else {
          cx += cw + 6;
        }
      }
      chipRows = Math.min(2, rowsUsed);
    }

    let digestSummaryLines = [];
    let digestSecBlocks = [];
    let digestH = 0;
    if (hasResearch && includeBottom && rd?.digest) {
      if (rd.digest.summary) {
        ctx.font = `450 11.5px ${pal.font}`;
        digestSummaryLines = wrapLines(ctx, rd.digest.summary, colW - 32, 5);
      }
      if (rd.digest.sections?.length) {
        ctx.font = `450 10.5px ${pal.font}`;
        digestSecBlocks = rd.digest.sections.slice(0, 4).map(sec => {
          const rawTxt = sec.items.map(it => `${it.text}${it.page ? ' (p.' + it.page + ')' : ''}`).join(' · ');
          const lines = wrapLines(ctx, rawTxt, colW - 32, 4);
          return { label: truncateText(sec.label, 40), lines };
        });
      }
      digestH = 44 + 34;
      if (digestSummaryLines.length) digestH += digestSummaryLines.length * 16 + 12;
      if (digestSecBlocks.length) {
        digestH += digestSecBlocks.reduce((acc, b) => acc + 16 + b.lines.length * 14 + 12, 0);
      } else if (!digestSummaryLines.length) {
        digestH += 56;
      }
      digestH += 16;
    }

    const layout = computeCardLayout({
      mode,
      width: W,
      chartH,
      hasStats: dom.stats.length > 0,
      hasResearch,
      includeBottom,
      hasDesc: Boolean(rd?.desc),
      chipRows,
      holdingRows,
      digestH,
    });

    const SCALE = 2;
    outCanvas.width = W * SCALE;
    outCanvas.height = layout.height * SCALE;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.textBaseline = 'alphabetic';

    lastMeta = { symbol: dom.symbol, date: dom.date || 'EOD', tf: dom.tf || '1D' };

    // Background + outer card
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, layout.height);

    const x0 = layout.pad;
    const cW = layout.innerW;

    // Header
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.ink;
    ctx.font = `700 28px ${pal.font}`;
    ctx.fillText(dom.symbol, x0, layout.headerY + 26);

    const symW = ctx.measureText(dom.symbol).width;
    if (dom.tf || dom.range) {
      const tag = [dom.tf, dom.range].filter(Boolean).join(' · ');
      ctx.font = `600 11px ${pal.font}`;
      const tw = ctx.measureText(tag).width + 14;
      ctx.fillStyle = pal.surface2;
      roundRect(ctx, x0 + symW + 12, layout.headerY + 8, tw, 22, 6);
      ctx.fill();
      ctx.strokeStyle = pal.lineStrong;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = pal.ink2;
      ctx.fillText(tag, x0 + symW + 19, layout.headerY + 23);
    }

    const subBits = [
      rd?.companyName && rd.companyName !== dom.symbol ? rd.companyName : '',
      rd?.crumbs?.length ? rd.crumbs.join(' › ') : '',
    ].filter(Boolean).join(' · ');
    ctx.fillStyle = pal.ink2;
    ctx.font = `500 12.5px ${pal.font}`;
    ctx.fillText(truncateText(subBits || dom.dateLine, 84), x0, layout.headerY + 48);

    ctx.fillStyle = pal.muted;
    ctx.font = `500 11px ${pal.font}`;
    const metaLine = [dom.dateLine, dom.xRange].filter(Boolean).join(' · ');
    ctx.fillText(truncateText(metaLine, 96), x0, layout.headerY + 66);

    // Price + change pill (right)
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.ink;
    ctx.font = `700 26px ${pal.font}`;
    const chgText = dom.change;
    let chgW = 0;
    if (chgText) {
      ctx.font = `650 13px ${pal.font}`;
      chgW = ctx.measureText(chgText).width + 18;
      const tone = changeTone(chgText, pal);
      ctx.fillStyle = tone.bg;
      roundRect(ctx, x0 + cW - chgW, layout.headerY + 6, chgW, 28, 7);
      ctx.fill();
      ctx.fillStyle = tone.fg;
      ctx.textAlign = 'center';
      ctx.fillText(chgText, x0 + cW - chgW / 2, layout.headerY + 24);
      ctx.textAlign = 'right';
    }
    ctx.fillStyle = pal.ink;
    ctx.font = `700 26px ${pal.font}`;
    ctx.fillText(dom.price, x0 + cW - (chgW ? chgW + 12 : 0), layout.headerY + 27);
    ctx.fillStyle = pal.muted;
    ctx.font = `500 11px ${pal.font}`;
    ctx.fillText('EOD snapshot · Breakout Charts T1', x0 + cW, layout.headerY + 49);
    ctx.textAlign = 'left';

    // Chart frame + live canvas image
    const frameH = layout.legendH + layout.chartH + 10;
    ctx.fillStyle = pal.surface;
    roundRect(ctx, x0, layout.chartY, cW, frameH, 12);
    ctx.fill();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = pal.ink2;
    ctx.font = `500 10.5px ${pal.font}`;
    const legendTxt = truncateText([dom.xLegend, dom.xAverages].filter(Boolean).join('  ·  '), 165);
    ctx.fillText(legendTxt || 'OHLCV price chart', x0 + 14, layout.chartY + 18);

    if (chartCanvas && chartCanvas.width > 0 && chartCanvas.height > 0) {
      ctx.save();
      roundRect(ctx, x0 + 4, layout.chartY + layout.legendH, cW - 8, layout.chartH, 8);
      ctx.clip();
      ctx.drawImage(chartCanvas, x0 + 4, layout.chartY + layout.legendH, cW - 8, layout.chartH);
      ctx.restore();
    } else {
      ctx.fillStyle = pal.muted;
      ctx.font = `500 14px ${pal.font}`;
      ctx.textAlign = 'center';
      ctx.fillText('Chart canvas unavailable for this view.', x0 + cW / 2, layout.chartY + layout.legendH + layout.chartH / 2);
      ctx.textAlign = 'left';
    }

    // 6-cell technical stats strip
    if (dom.stats.length) {
      const gap = 8;
      const cellW = (cW - gap * (dom.stats.length - 1)) / dom.stats.length;
      dom.stats.forEach((st, i) => {
        const cx = x0 + i * (cellW + gap);
        ctx.fillStyle = pal.surface;
        roundRect(ctx, cx, layout.statsY, cellW, layout.statsH - 6, 10);
        ctx.fill();
        ctx.strokeStyle = pal.line;
        ctx.stroke();

        ctx.fillStyle = pal.muted;
        ctx.font = `600 10px ${pal.font}`;
        ctx.fillText(st.label.toUpperCase(), cx + 12, layout.statsY + 22);

        const isGap = /pivot gap/i.test(st.label);
        const isPos = isGap ? /^[-−]/.test(st.value) === false && /[1-9]/.test(st.value) : /^ready|^triggered|^vcp/i.test(st.value);
        ctx.fillStyle = isGap ? (isPos ? pal.pos : pal.ink) : (i === 0 && isPos ? pal.pos : pal.ink);
        ctx.font = `650 15px ${pal.font}`;
        ctx.fillText(truncateText(st.value, 22), cx + 12, layout.statsY + 46);
      });
    }

    // Full Research Deck 2x2 section
    if (hasResearch && rd) {
      const colW = (cW - layout.gap) / 2;
      const fmtCr = window.BCResearchDeck?.fmtCr || (v => String(v));
      const fmtEps = window.BCResearchDeck?.fmtEps || (v => String(v));
      const fmtSigned = window.BCResearchDeck?.fmtSigned || (v => String(v));
      const fmtPct = window.BCResearchDeck?.fmt || (v => String(v));
      const fmtShort = window.BCResearchDeck?.formatPeriodShort || (v => String(v));

      // Top-left: Company Snapshot & Ratios
      const lx = x0, ty = layout.researchTopY, th = layout.topRowH;
      ctx.fillStyle = pal.surface;
      roundRect(ctx, lx, ty, colW, th, 12);
      ctx.fill();
      ctx.strokeStyle = pal.line;
      ctx.stroke();

      ctx.fillStyle = pal.ink;
      ctx.font = `650 13.5px ${pal.font}`;
      ctx.fillText(truncateText(rd.companyName, 38), lx + 16, ty + 26);
      ctx.textAlign = 'right';
      ctx.fillStyle = pal.muted;
      ctx.font = `500 10.5px ${pal.font}`;
      ctx.fillText(rd.mcDate, lx + colW - 16, ty + 26);
      ctx.textAlign = 'left';

      if (rd.crumbs?.length) {
        ctx.fillStyle = pal.ink2;
        ctx.font = `500 10.5px ${pal.font}`;
        ctx.fillText(truncateText(rd.crumbs.join(' › '), 68), lx + 16, ty + 44);
      }

      const kpiW = (colW - 32 - 16) / 3;
      const kpiH = 48;
      const kpiStartY = ty + 58;
      rd.kpis.slice(0, 6).forEach(([k, v], i) => {
        const col = i % 3, row = Math.floor(i / 3);
        const kx = lx + 16 + col * (kpiW + 8);
        const ky = kpiStartY + row * (kpiH + 8);
        ctx.fillStyle = pal.surface2;
        roundRect(ctx, kx, ky, kpiW, kpiH, 8);
        ctx.fill();
        ctx.strokeStyle = pal.line;
        ctx.stroke();
        ctx.fillStyle = pal.muted;
        ctx.font = `600 9.5px ${pal.font}`;
        ctx.fillText(k, kx + 10, ky + 17);
        ctx.fillStyle = pal.ink;
        ctx.font = `700 14px ${pal.font}`;
        ctx.fillText(v, kx + 10, ky + 36);
      });

      const descY = kpiStartY + kpiH * 2 + 28;
      ctx.fillStyle = rd.desc ? pal.ink2 : pal.muted;
      ctx.font = `450 11px ${pal.font}`;
      const descLines = wrapLines(ctx, rd.desc || 'No business summary indexed yet. Open the Company dossier for filings & thesis.', colW - 32, 3);
      descLines.forEach((ln, idx) => ctx.fillText(ln, lx + 16, descY + idx * 15));

      // Top-right: Results at a glance (2x2 mini quarterly bar charts)
      const rx = x0 + colW + layout.gap;
      ctx.fillStyle = pal.surface;
      roundRect(ctx, rx, ty, colW, th, 12);
      ctx.fill();
      ctx.strokeStyle = pal.line;
      ctx.stroke();

      ctx.fillStyle = pal.ink;
      ctx.font = `650 13.5px ${pal.font}`;
      ctx.fillText('Results at a glance · Quarterly', rx + 16, ty + 26);
      ctx.textAlign = 'right';
      ctx.fillStyle = pal.muted;
      ctx.font = `500 10.5px ${pal.font}`;
      ctx.fillText(rd.stmtBasis || (rd.feedsLoaded ? 'XBRL / Baseline' : 'Loading…'), rx + colW - 16, ty + 26);
      ctx.textAlign = 'left';

      const mw = (colW - 32 - 10) / 2;
      const mh = Math.floor((th - 56 - 10) / 2);
      (rd.qMetrics || []).slice(0, 4).forEach((m, i) => {
        const mcCol = i % 2, mcRow = Math.floor(i / 2);
        const mx = rx + 16 + mcCol * (mw + 10);
        const my = ty + 42 + mcRow * (mh + 10);
        ctx.fillStyle = pal.surface2;
        roundRect(ctx, mx, my, mw, mh, 8);
        ctx.fill();
        ctx.strokeStyle = pal.line;
        ctx.stroke();

        ctx.fillStyle = pal.ink2;
        ctx.font = `600 10.5px ${pal.font}`;
        ctx.fillText(m.label, mx + 10, my + 16);
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.muted;
        ctx.font = `500 9.5px ${pal.font}`;
        ctx.fillText(m.periodLabel || '—', mx + mw - 10, my + 16);
        ctx.textAlign = 'left';

        const valStr = m.unit === 'eps' ? fmtEps(m.latest) : fmtCr(m.latest);
        ctx.fillStyle = pal.ink;
        ctx.font = `700 13.5px ${pal.font}`;
        ctx.fillText(valStr, mx + 10, my + 34);
        const vw = ctx.measureText(valStr).width;
        const yoyStr = Number.isFinite(m.yoy) ? `${fmtSigned(m.yoy, 1, '%')} YoY` : 'YoY —';
        ctx.fillStyle = Number.isFinite(m.yoy) ? (m.yoy > 0 ? pal.pos : m.yoy < 0 ? pal.neg : pal.muted) : pal.muted;
        ctx.font = `600 10px ${pal.font}`;
        ctx.fillText(yoyStr, mx + 10 + vw + 7, my + 34);

        drawMiniBars(ctx, mx + 10, my + 40, mw - 20, mh - 46, m, pal);
      });

      // Bottom row: Shareholding summary + Latest call digest
      if (includeBottom) {
        const by = layout.researchBottomY, bh = layout.bottomRowH;

        // Bottom-left: Shareholding
        ctx.fillStyle = pal.surface;
        roundRect(ctx, lx, by, colW, bh, 12);
        ctx.fill();
        ctx.strokeStyle = pal.line;
        ctx.stroke();

        ctx.fillStyle = pal.ink;
        ctx.font = `650 13.5px ${pal.font}`;
        ctx.fillText('Shareholding summary · Quarterly', lx + 16, by + 26);
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.muted;
        ctx.font = `500 10.5px ${pal.font}`;
        ctx.fillText(rd.totalHoldings ? `${rd.totalHoldings} Q indexed` : 'No data', lx + colW - 16, by + 26);
        ctx.textAlign = 'left';

        let curY = by + 40;
        if (rd.chips?.length) {
          let cx = lx + 16;
          let rowUsed = 0;
          ctx.font = `600 10px ${pal.font}`;
          for (const chip of rd.chips.slice(0, 4)) {
            const txt = truncateText(chip.text, 56);
            const cw = ctx.measureText(txt).width + 16;
            if (cx + cw > lx + colW - 16 && cx > lx + 16) {
              cx = lx + 16;
              curY += 24;
              rowUsed++;
              if (rowUsed >= 2) break;
            }
            ctx.fillStyle = chip.tone === 'pos' ? pal.posBg : chip.tone === 'neg' ? pal.negBg : chip.tone === 'warn' ? pal.warnBg : pal.surface2;
            roundRect(ctx, cx, curY, cw, 20, 99);
            ctx.fill();
            ctx.fillStyle = chip.tone === 'pos' ? pal.pos : chip.tone === 'neg' ? pal.neg : chip.tone === 'warn' ? pal.warn : pal.ink2;
            ctx.fillText(txt, cx + 8, curY + 13.5);
            cx += cw + 6;
          }
          curY += 30;
        }

        if (rd.hRows?.length) {
          const tableX = lx + 16, tableW = colW - 32;
          const catW = 112;
          const qW = (tableW - catW) / rd.hRows.length;
          ctx.fillStyle = pal.surface2;
          roundRect(ctx, tableX, curY, tableW, 24, 6);
          ctx.fill();
          ctx.fillStyle = pal.muted;
          ctx.font = `600 10px ${pal.font}`;
          ctx.fillText('Category', tableX + 8, curY + 15.5);
          ctx.textAlign = 'right';
          rd.hRows.forEach((hr, i) => ctx.fillText(fmtShort(hr[0]), tableX + catW + qW * (i + 1) - 8, curY + 15.5));
          ctx.textAlign = 'left';

          const hDefs = [
            ['Promoters', 1],
            ['FIIs', 2],
            ['DIIs', 3],
            ...(hasMf ? [['Mutual funds', 9]] : []),
            ['Public / other', 4],
          ];
          hDefs.forEach(([lbl, idx], ri) => {
            const ry = curY + 24 + ri * 24;
            ctx.strokeStyle = pal.line;
            ctx.beginPath();
            ctx.moveTo(tableX, ry + 24);
            ctx.lineTo(tableX + tableW, ry + 24);
            ctx.stroke();
            ctx.fillStyle = pal.ink2;
            ctx.font = `550 11px ${pal.font}`;
            ctx.fillText(lbl, tableX + 8, ry + 16);
            ctx.textAlign = 'right';
            ctx.fillStyle = pal.ink;
            ctx.font = `600 11px ${pal.font}`;
            rd.hRows.forEach((hr, ci) => {
              const v = hr[idx];
              ctx.fillText(Number.isFinite(v) ? fmtPct(v, 2) + '%' : '—', tableX + catW + qW * (ci + 1) - 8, ry + 16);
            });
            ctx.textAlign = 'left';
          });
        } else {
          ctx.fillStyle = pal.muted;
          ctx.font = `500 11.5px ${pal.font}`;
          ctx.fillText('No quarterly shareholding filings loaded for this symbol.', lx + 16, curY + 20);
        }

        // Bottom-right: Latest call digest
        ctx.fillStyle = pal.surface;
        roundRect(ctx, rx, by, colW, bh, 12);
        ctx.fill();
        ctx.strokeStyle = pal.line;
        ctx.stroke();

        ctx.fillStyle = pal.ink;
        ctx.font = `650 13.5px ${pal.font}`;
        ctx.fillText(rd.digest ? `Latest call · ${rd.digest.period}` : 'Latest call digest', rx + 16, by + 26);
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.muted;
        ctx.font = `500 10.5px ${pal.font}`;
        ctx.fillText(rd.digest ? rd.digest.date : 'Not available', rx + colW - 16, by + 26);
        ctx.textAlign = 'left';

        let callY = by + 44;
        if (rd.digest) {
          const badges = [
            { text: rd.digest.originLabel, tone: '' },
            ...(rd.digest.tone ? [{ text: rd.digest.tone, tone: /optimistic|constructive/i.test(rd.digest.tone) ? 'pos' : /cautious|defensive/i.test(rd.digest.tone) ? 'warn' : '' }] : []),
            ...(rd.digest.model ? [{ text: rd.digest.model, tone: '' }] : []),
            ...(rd.digest.unverifiedCount ? [{ text: `${rd.digest.unverifiedCount} unverified fig.`, tone: 'warn' }] : []),
          ];
          let bx = rx + 16;
          ctx.font = `600 10px ${pal.font}`;
          for (const b of badges) {
            const cw = ctx.measureText(b.text).width + 16;
            if (bx + cw > rx + colW - 16) break;
            ctx.fillStyle = b.tone === 'pos' ? pal.posBg : b.tone === 'warn' ? pal.warnBg : pal.surface2;
            roundRect(ctx, bx, callY, cw, 20, 99);
            ctx.fill();
            ctx.fillStyle = b.tone === 'pos' ? pal.pos : b.tone === 'warn' ? pal.warn : pal.ink2;
            ctx.fillText(b.text, bx + 8, callY + 13.5);
            bx += cw + 6;
          }
          callY += 34;

          if (digestSummaryLines.length) {
            ctx.fillStyle = pal.ink2;
            ctx.font = `450 11.5px ${pal.font}`;
            digestSummaryLines.forEach((ln, i) => { ctx.fillText(ln, rx + 16, callY + i * 16); });
            callY += digestSummaryLines.length * 16 + 10;
          }
          if (digestSecBlocks.length) {
            for (const sec of digestSecBlocks) {
              if (callY > by + bh - 20) break;
              ctx.strokeStyle = pal.line;
              ctx.beginPath();
              ctx.moveTo(rx + 16, callY - 6);
              ctx.lineTo(rx + colW - 16, callY - 6);
              ctx.stroke();
              ctx.fillStyle = pal.muted;
              ctx.font = `600 10px ${pal.font}`;
              ctx.fillText(sec.label, rx + 16, callY + 8);
              ctx.fillStyle = pal.ink2;
              ctx.font = `450 10.5px ${pal.font}`;
              sec.lines.forEach((ln, wi) => ctx.fillText(ln, rx + 16, callY + 24 + wi * 14));
              callY += 16 + sec.lines.length * 14 + 12;
            }
          } else if (!digestSummaryLines.length) {
            ctx.fillStyle = pal.muted;
            ctx.font = `500 11px ${pal.font}`;
            const hint = rd.digest.summaryLoading
              ? 'Loading published call summary…'
              : rd.digest.summaryFailed
                ? 'Could not load external summary right now. Verify via original transcript PDF or Source note.'
                : rd.digest.summaryLoaded
                  ? 'External published summary loaded. Click “Full note” inside Research Deck to inspect the full text.'
                  : rd.digest.extRaw
                    ? 'External published summary indexed. Preview inside Research Deck or verify via original transcript PDF.'
                    : 'Official transcript PDF indexed. No structured summary attached yet.';
            wrapLines(ctx, hint, colW - 32, 3).forEach((ln, i) => ctx.fillText(ln, rx + 16, callY + i * 16));
          }
        } else {
          ctx.fillStyle = pal.muted;
          ctx.font = `500 11.5px ${pal.font}`;
          wrapLines(ctx, `Not available — no verified earnings-call transcript indexed for ${dom.symbol}. Summaries are never generated from memory.`, colW - 32, 3)
            .forEach((ln, i) => ctx.fillText(ln, rx + 16, callY + 8 + i * 16));
        }
      }
    }

    // Footer watermark
    ctx.strokeStyle = pal.line;
    ctx.beginPath();
    ctx.moveTo(x0, layout.footerY + 4);
    ctx.lineTo(x0 + cW, layout.footerY + 4);
    ctx.stroke();
    ctx.fillStyle = pal.muted;
    ctx.font = `500 10.5px ${pal.font}`;
    ctx.fillText('Breakout Charts T1 · EOD research snapshot · Not investment advice', x0, layout.footerY + 24);
    ctx.textAlign = 'right';
    const stamp = new Date(Date.now() + 19800000).toISOString().slice(0, 16).replace('T', ' ') + ' IST';
    ctx.fillText(`Captured ${stamp} · ${outCanvas.width}×${outCanvas.height}px`, x0 + cW, layout.footerY + 24);
    ctx.textAlign = 'left';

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

  window.BCChartSnapshot = { open: openModal, render: renderSnapshot };
  mountButtons();
  window.addEventListener('load', mountButtons);
})();
