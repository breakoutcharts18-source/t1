/* Breakout Charts T1 v2 — Native High-DPI Canvas Candlestick Chart Engine (C2, C3, C4)
 * Supports: Candles + Volume, 1D/1W/1M, 3M/6M/1Y/All, wheel zoom, drag pan, reset,
 * SMA 20/50/200, RS line, 20D base box & pivot line, drawing tools (level/line/box/undo),
 * and bar-by-bar candle Replay (Play/Pause/Step/Exit). Zero external libraries.
 */
(() => {
  'use strict';
  const { fmtNum, fmtInt } = window.T1UI;

  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN;
  const max = a => a.length ? Math.max(...a) : NaN;
  const min = a => a.length ? Math.min(...a) : NaN;

  function aggregateBars(dailyBars, tf) {
    if (!Array.isArray(dailyBars) || !dailyBars.length || tf === 'D') return dailyBars || [];
    const buckets = new Map();
    for (const b of dailyBars) {
      const dateStr = b[0];
      let key = dateStr.slice(0, 7); // Monthly
      if (tf === 'W') {
        const dt = new Date(dateStr + 'T00:00:00Z');
        const day = dt.getUTCDay() || 7;
        dt.setUTCDate(dt.getUTCDate() - day + 1);
        key = dt.toISOString().slice(0, 10);
      }
      const cur = buckets.get(key);
      if (!cur) {
        buckets.set(key, [b[0], b[1], b[2], b[3], b[4], b[5]]);
      } else {
        cur[0] = b[0];
        cur[2] = Math.max(cur[2], b[2]);
        cur[3] = Math.min(cur[3], b[3]);
        cur[4] = b[4];
        cur[5] += b[5];
      }
    }
    return [...buckets.values()];
  }

  function computeSMA(bars, period) {
    const out = new Array(bars.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i][4];
      if (i >= period) sum -= bars[i - period][4];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  /** Repo-faithful technical stats row (C4) */
  function computeTechStats(dailyBars, benchmarkMap = null, rsRating = null, rsDelta21 = null) {
    const n = dailyBars.length;
    if (!n) return null;
    const c = dailyBars[n - 1];
    const p = n > 1 ? dailyBars[n - 2] : null;
    const slice = k => dailyBars.slice(-k);
    const ma = k => n >= k ? mean(slice(k).map(x => x[4])) : NaN;
    const rngPct = arr => {
      if (!arr.length) return NaN;
      const hi = max(arr.map(x => x[2]));
      const lo = min(arr.map(x => x[3]));
      return lo > 0 ? ((hi - lo) / lo) * 100 : NaN;
    };

    const s20 = ma(20), s50 = ma(50), s200 = ma(200);
    const adr20 = n >= 20 ? mean(slice(20).map(x => x[3] > 0 ? (x[2] / x[3] - 1) * 100 : 0)) : NaN;
    const range5d = n >= 5 ? rngPct(slice(5)) : NaN;
    const r1 = n >= 30 ? rngPct(dailyBars.slice(-30, -20)) : NaN;
    const r2 = n >= 20 ? rngPct(dailyBars.slice(-20, -10)) : NaN;
    const r3 = n >= 10 ? rngPct(slice(10)) : NaN;

    const prior50AvgVol = n >= 55 ? mean(dailyBars.slice(-55, -5).map(x => x[5])) : NaN;
    const vol5dRatio = Number.isFinite(prior50AvgVol) && prior50AvgVol > 0 ? mean(slice(5).map(x => x[5])) / prior50AvgVol : NaN;

    const pivot = n >= 21 ? max(dailyBars.slice(-21, -1).map(x => x[2])) : NaN;
    const priorPivot = n >= 22 ? max(dailyBars.slice(-22, -2).map(x => x[2])) : NaN;
    const baseLow = n >= 21 ? min(dailyBars.slice(-21, -1).map(x => x[3])) : NaN;
    const gap = Number.isFinite(pivot) && pivot > 0 ? (c[4] / pivot - 1) * 100 : NaN;
    const high252 = n >= 252 ? max(slice(252).map(x => x[2])) : NaN;
    const near = Number.isFinite(high252) && high252 > 0 ? (c[4] / high252 - 1) * 100 : NaN;

    const trend = n >= 200 && c[4] > s50 && s50 > s200;
    const tight = n >= 10 && r3 <= 6;
    const contraction = n >= 30 && r1 > r2 && r2 > r3 && r3 <= 8;
    const dry = Number.isFinite(vol5dRatio) && vol5dRatio <= 0.65;
    const nearFlag = n >= 252 && near >= -15;
    const triggered = Number.isFinite(gap) && gap >= 0 && gap <= 5 && p && p[4] < priorPivot;
    const extended = Number.isFinite(gap) && gap > 5;
    const ready = trend && nearFlag && (tight || contraction) && gap < 0 && gap >= -3;
    const forming = trend && nearFlag && (tight || contraction) && gap < -3 && gap >= -10;
    const vcp = contraction && dry && trend && nearFlag;

    let structure = 'Tracking';
    if (extended) structure = 'Extended';
    else if (triggered) structure = 'Triggered';
    else if (Number.isFinite(gap) && gap >= 0) structure = 'Above pivot';
    else if (ready) structure = 'Ready';
    else if (forming) structure = 'Forming';
    if (vcp) structure += ' · VCP';
    else if (tight) structure += ' · Tight';

    return {
      close: c[4],
      changePct: p && p[4] > 0 ? ((c[4] / p[4]) - 1) * 100 : NaN,
      date: c[0],
      sessions: n,
      s20, s50, s200,
      adr20, range5d, vol5dRatio,
      pivot, baseLow, gap, near,
      trend, tight, dry, contraction, vcp, ready, triggered, extended,
      structure,
      rs: rsRating,
      rsDelta21,
      hasBenchmark: Boolean(benchmarkMap && benchmarkMap.size),
    };
  }

  function drawingsKey() {
    return 'breakouts-chart-v2:' + location.pathname + '-lines';
  }
  function loadDrawings() {
    try { return JSON.parse(localStorage.getItem(drawingsKey()) || '{}') || {}; } catch { return {}; }
  }
  function saveDrawings(all) {
    try { localStorage.setItem(drawingsKey(), JSON.stringify(all)); } catch {}
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function mount(canvas, legendEl, opts) {
    const state = {
      symbol: opts.symbol || '',
      dailyBars: opts.dailyBars || [],
      benchmarkMap: opts.benchmarkMap || null,
      tf: opts.tf || 'D',
      period: opts.period || 252,
      offset: 0,
      showMA: opts.showMA !== false,
      showPivot: opts.showPivot !== false,
      showRS: Boolean(opts.showRS),
      tool: 'pan', // 'pan' | 'level' | 'line' | 'box'
      scratch: null,
      replayEnd: null, // null = live end, else index count
      playing: false,
      playTimer: null,
      hoverIdx: -1,
      geom: null,
    };

    let allDrawings = loadDrawings();
    let drag = null;

    function activeDaily() {
      if (state.replayEnd !== null) {
        return state.dailyBars.slice(0, Math.max(25, Math.min(state.dailyBars.length, state.replayEnd)));
      }
      return state.dailyBars;
    }

    function activeBars() {
      return aggregateBars(activeDaily(), state.tf);
    }

    function visibleSlice(bars) {
      const len = bars.length;
      if (!len) return { start: 0, end: 0, rows: [] };
      const count = Math.min(len, Math.max(15, state.period));
      const maxOffset = Math.max(0, len - count);
      state.offset = Math.max(0, Math.min(maxOffset, state.offset));
      const end = len - state.offset;
      const start = Math.max(0, end - count);
      return { start, end, rows: bars.slice(start, end) };
    }

    function draw() {
      if (!canvas || !canvas.isConnected) return;
      const rect = canvas.parentElement.getBoundingClientRect();
      const W = Math.max(260, Math.floor(rect.width));
      const H = Math.max(280, Math.min(460, Math.floor(rect.height || 400)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = cssVar('--card', '#131823');
      const border = cssVar('--border', '#222938');
      const textCol = cssVar('--text', '#E8ECF4');
      const muted = cssVar('--muted', '#8A94A8');
      const up = cssVar('--up', '#2EBD85');
      const down = cssVar('--down', '#F6465D');
      const caution = cssVar('--caution', '#F0A23B');
      const accent = cssVar('--accent', '#6C8CFF');

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const bars = activeBars();
      const { start, end, rows } = visibleSlice(bars);
      if (!rows.length) {
        ctx.fillStyle = muted;
        ctx.font = '13px Inter, system-ui, sans-serif';
        ctx.fillText('No price bars to display.', 16, 36);
        return;
      }

      const pl = 10, pr = 64, pt = 14, pb = 26;
      const priceH = Math.floor((H - pt - pb) * 0.74);
      const volTop = pt + priceH + 10;
      const volH = Math.max(36, H - pb - volTop);
      const iw = W - pl - pr;

      const sma20 = state.showMA ? computeSMA(bars, 20) : null;
      const sma50 = state.showMA ? computeSMA(bars, 50) : null;
      const sma200 = state.showMA ? computeSMA(bars, 200) : null;

      let lo = Infinity, hi = -Infinity, maxVol = 0;
      for (let i = 0; i < rows.length; i++) {
        const b = rows[i];
        if (b[3] < lo) lo = b[3];
        if (b[2] > hi) hi = b[2];
        if (b[5] > maxVol) maxVol = b[5];
        const gi = start + i;
        if (state.showMA) {
          for (const arr of [sma20, sma50, sma200]) {
            const v = arr[gi];
            if (Number.isFinite(v)) {
              if (v < lo) lo = v;
              if (v > hi) hi = v;
            }
          }
        }
      }
      const daily = activeDaily();
      const pivotVal = daily.length >= 21 ? max(daily.slice(-21, -1).map(x => x[2])) : NaN;
      const baseLowVal = daily.length >= 21 ? min(daily.slice(-21, -1).map(x => x[3])) : NaN;
      const baseStartDate = daily.length >= 21 ? daily[daily.length - 21][0] : '';

      if (state.showPivot && Number.isFinite(pivotVal)) {
        if (pivotVal > hi) hi = pivotVal;
        if (pivotVal < lo) lo = pivotVal;
      }

      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
      if (lo === hi) {
        if (lo === 0) { lo = -1; hi = 1; }
        else { const d = Math.abs(lo) * 0.02; lo -= d; hi += d; }
      }
      const pad = (hi - lo) * 0.06;
      lo -= pad;
      hi += pad;

      const xOf = idx => pl + ((idx + 0.5) / rows.length) * iw;
      const yOf = p => pt + priceH - ((p - lo) / (hi - lo)) * priceH;
      const idxFromX = x => Math.max(0, Math.min(rows.length - 1, Math.floor(((x - pl) / iw) * rows.length)));
      const priceFromY = y => lo + (1 - (y - pt) / priceH) * (hi - lo);

      state.geom = { pl, pr, pt, pb, iw, priceH, start, end, rows, xOf, yOf, idxFromX, priceFromY };

      // Grid lines & right price axis
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.font = '11px Inter, system-ui, sans-serif';
      ctx.fillStyle = muted;
      ctx.textAlign = 'left';
      for (let g = 0; g <= 4; g++) {
        const val = lo + ((hi - lo) * g) / 4;
        const y = Math.round(yOf(val)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pl, y);
        ctx.lineTo(W - pr, y);
        ctx.stroke();
        ctx.fillText(fmtNum(val, val >= 1000 ? 0 : 2), W - pr + 6, y + 4);
      }

      // 20D Base shading & pivot line (daily timeframe or matching dates)
      if (state.showPivot && Number.isFinite(pivotVal) && Number.isFinite(baseLowVal)) {
        const baseStartIdx = rows.findIndex(r => r[0] >= baseStartDate);
        if (baseStartIdx >= 0) {
          const bx = xOf(baseStartIdx) - (iw / rows.length) * 0.4;
          const bw = Math.max(4, xOf(rows.length - 1) - bx + (iw / rows.length) * 0.4);
          const by = yOf(pivotVal);
          const bh = Math.max(2, yOf(baseLowVal) - by);
          ctx.fillStyle = 'rgba(108, 140, 255, 0.08)';
          ctx.fillRect(bx, by, bw, bh);
        }
        ctx.save();
        ctx.strokeStyle = caution;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(pl, yOf(pivotVal));
        ctx.lineTo(W - pr, yOf(pivotVal));
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = caution;
        ctx.fillText(`Pivot ₹${fmtNum(pivotVal, 1)}`, pl + 4, Math.max(pt + 12, yOf(pivotVal) - 5));
      }

      // Volume bars
      if (maxVol > 0) {
        const cw = Math.max(1.5, (iw / rows.length) * 0.68);
        for (let i = 0; i < rows.length; i++) {
          const b = rows[i];
          const vh = Math.max(1, (b[5] / maxVol) * volH);
          const x = xOf(i) - cw / 2;
          ctx.fillStyle = b[4] >= b[1] ? 'rgba(46, 189, 133, 0.42)' : 'rgba(246, 70, 93, 0.42)';
          ctx.fillRect(x, volTop + volH - vh, cw, vh);
        }
      }

      // Candles
      const cw = Math.max(2, Math.min(14, (iw / rows.length) * 0.68));
      for (let i = 0; i < rows.length; i++) {
        const b = rows[i];
        const x = Math.round(xOf(i));
        const isUp = b[4] >= b[1];
        const col = isUp ? up : down;
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, yOf(b[2]));
        ctx.lineTo(x + 0.5, yOf(b[3]));
        ctx.stroke();
        const top = yOf(Math.max(b[1], b[4]));
        const bot = yOf(Math.min(b[1], b[4]));
        ctx.fillRect(x - cw / 2, top, cw, Math.max(1.5, bot - top));
      }

      // Moving averages
      if (state.showMA) {
        const maDefs = [
          { arr: sma20, color: accent },
          { arr: sma50, color: caution },
          { arr: sma200, color: muted },
        ];
        for (const def of maDefs) {
          ctx.strokeStyle = def.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < rows.length; i++) {
            const v = def.arr[start + i];
            if (!Number.isFinite(v)) continue;
            const x = xOf(i), y = yOf(v);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }

      // Optional RS line vs equal-weight loaded universe / benchmark
      if (state.showRS && state.benchmarkMap && state.benchmarkMap.size) {
        const ratios = [];
        for (let i = 0; i < rows.length; i++) {
          const bv = state.benchmarkMap.get(rows[i][0]);
          ratios.push(Number.isFinite(bv) && bv > 0 ? rows[i][4] / bv : NaN);
        }
        const valid = ratios.filter(Number.isFinite);
        if (valid.length >= 2) {
          const rLo = Math.min(...valid), rHi = Math.max(...valid);
          const span = rHi - rLo || 1;
          ctx.save();
          ctx.strokeStyle = '#9E7BFF';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < ratios.length; i++) {
            if (!Number.isFinite(ratios[i])) continue;
            const x = xOf(i);
            const y = pt + priceH * 0.12 + (1 - (ratios[i] - rLo) / span) * (priceH * 0.76);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // User drawings (persisted in breakouts-chart-v2:<pathname>-lines)
      const symDrawings = allDrawings[state.symbol] || [];
      const toDraw = state.scratch ? [...symDrawings, state.scratch] : symDrawings;
      const barIdxByDate = d => {
        const gi = bars.findIndex(r => r[0] >= d);
        return gi >= 0 ? gi - start : -1;
      };
      for (const d of toDraw) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        if (d.type === 'level' && Number.isFinite(d.p1)) {
          const y = Math.round(yOf(d.p1)) + 0.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(pl, y);
          ctx.lineTo(W - pr, y);
          ctx.stroke();
          ctx.fillStyle = accent;
          ctx.fillText(`₹${fmtNum(d.p1, 1)}`, pl + 4, y - 4);
        } else if (d.type === 'line' && d.d1 && d.d2) {
          const i1 = barIdxByDate(d.d1);
          const i2 = barIdxByDate(d.d2);
          if (i1 !== -1 - start && i2 !== -1 - start) {
            ctx.beginPath();
            ctx.moveTo(xOf(i1), yOf(d.p1));
            ctx.lineTo(xOf(i2), yOf(d.p2));
            ctx.stroke();
          }
        } else if (d.type === 'box' && d.d1 && d.d2) {
          const i1 = barIdxByDate(d.d1);
          const i2 = barIdxByDate(d.d2);
          if (i1 !== -1 - start && i2 !== -1 - start) {
            const x1 = xOf(Math.min(i1, i2)), x2 = xOf(Math.max(i1, i2));
            const y1 = yOf(Math.max(d.p1, d.p2)), y2 = yOf(Math.min(d.p1, d.p2));
            ctx.fillStyle = 'rgba(108, 140, 255, 0.14)';
            ctx.fillRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
            ctx.strokeRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
          }
        }
        ctx.restore();
      }

      // Date ticks (responsive spacing & edge-safe alignment)
      ctx.fillStyle = muted;
      ctx.textAlign = 'center';
      const maxTicks = Math.max(3, Math.floor(iw / 76));
      const step = Math.max(1, Math.ceil(rows.length / maxTicks));
      for (let i = Math.floor(step / 2); i < rows.length; i += step) {
        const tx = xOf(i);
        if (tx < pl + 28 || tx > W - pr - 28) continue;
        ctx.fillText(rows[i][0].slice(2), tx, H - 8);
      }

      // Crosshair & Legend
      const hIdx = state.hoverIdx >= 0 && state.hoverIdx < rows.length ? state.hoverIdx : rows.length - 1;
      const hb = rows[hIdx];
      if (state.hoverIdx >= 0 && state.hoverIdx < rows.length) {
        const hx = Math.round(xOf(hIdx)) + 0.5;
        ctx.save();
        ctx.strokeStyle = border;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pt);
        ctx.lineTo(hx, H - pb);
        ctx.stroke();
        ctx.restore();
      }
      if (legendEl && hb) {
        const chg = hIdx > 0 && rows[hIdx - 1][4] > 0 ? ((hb[4] / rows[hIdx - 1][4]) - 1) * 100 : NaN;
        legendEl.innerHTML =
          `<span class="tnum">${hb[0]}</span> · O <b class="tnum">${fmtNum(hb[1], 2)}</b> H <b class="tnum">${fmtNum(hb[2], 2)}</b> L <b class="tnum">${fmtNum(hb[3], 2)}</b> C <b class="tnum">${fmtNum(hb[4], 2)}</b>` +
          (Number.isFinite(chg) ? ` <span class="tnum ${chg > 0 ? 'txt-up' : chg < 0 ? 'txt-down' : ''}">${chg > 0 ? '+' : ''}${fmtNum(chg, 2)}%</span>` : '') +
          ` · Vol <b class="tnum">${fmtInt(hb[5])}</b>` +
          (state.replayEnd !== null ? ` · <span class="txt-caution">REPLAY (${state.replayEnd}/${state.dailyBars.length})</span>` : '');
      }
    }

    function stopPlay() {
      state.playing = false;
      clearInterval(state.playTimer);
      state.playTimer = null;
    }

    function onWheel(e) {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.18 : 0.85;
      const len = activeBars().length;
      state.period = Math.max(15, Math.min(len, Math.round(state.period * factor)));
      draw();
    }

    function onPointerDown(e) {
      if (!state.geom) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const idx = state.geom.idxFromX(x);
      const price = state.geom.priceFromY(y);
      const date = state.geom.rows[idx]?.[0];

      if (state.tool === 'level') {
        const list = allDrawings[state.symbol] || [];
        list.push({ type: 'level', p1: Math.round(price * 100) / 100 });
        allDrawings[state.symbol] = list;
        saveDrawings(allDrawings);
        state.tool = 'pan';
        opts.onToolChange?.('pan');
        draw();
        return;
      }
      if (state.tool === 'line' || state.tool === 'box') {
        if (!state.scratch) {
          state.scratch = { type: state.tool, d1: date, p1: price, d2: date, p2: price };
        } else {
          state.scratch.d2 = date;
          state.scratch.p2 = price;
          const list = allDrawings[state.symbol] || [];
          list.push(state.scratch);
          allDrawings[state.symbol] = list;
          saveDrawings(allDrawings);
          state.scratch = null;
          state.tool = 'pan';
          opts.onToolChange?.('pan');
        }
        draw();
        return;
      }

      drag = { x, startOffset: state.offset };
      canvas.setPointerCapture?.(e.pointerId);
    }

    function onPointerMove(e) {
      if (!state.geom) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      state.hoverIdx = state.geom.idxFromX(x);

      if (state.scratch) {
        state.scratch.d2 = state.geom.rows[state.hoverIdx]?.[0];
        state.scratch.p2 = state.geom.priceFromY(y);
      } else if (drag) {
        const dx = x - drag.x;
        const barW = state.geom.iw / Math.max(1, state.geom.rows.length);
        state.offset = drag.startOffset + Math.round(dx / barW);
      }
      draw();
    }

    function onPointerUp() { drag = null; }
    function onPointerLeave() { drag = null; state.hoverIdx = -1; draw(); }

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null;
    ro?.observe(canvas.parentElement);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);

    draw();

    return {
      draw,
      setTimeframe(tf) { state.tf = tf; state.offset = 0; draw(); },
      setPeriod(p) { state.period = p >= 9999 ? Math.max(15, activeBars().length) : p; state.offset = 0; draw(); },
      toggleMA() { state.showMA = !state.showMA; draw(); return state.showMA; },
      togglePivot() { state.showPivot = !state.showPivot; draw(); return state.showPivot; },
      toggleRS() { state.showRS = !state.showRS; draw(); return state.showRS; },
      setTool(t) { state.tool = t; state.scratch = null; draw(); },
      undoDrawing() {
        const list = allDrawings[state.symbol] || [];
        if (list.length) {
          list.pop();
          allDrawings[state.symbol] = list;
          saveDrawings(allDrawings);
          draw();
        }
      },
      reset() { state.period = 252; state.offset = 0; state.tool = 'pan'; state.scratch = null; draw(); },
      startReplay() {
        if (state.dailyBars.length < 35) return false;
        state.replayEnd = Math.max(30, state.dailyBars.length - 60);
        state.offset = 0;
        draw();
        opts.onReplayChange?.(true, state.playing, state.replayEnd, state.dailyBars.length);
        return true;
      },
      stepReplay(delta) {
        if (state.replayEnd === null) return;
        state.replayEnd = Math.max(25, Math.min(state.dailyBars.length, state.replayEnd + delta));
        if (state.replayEnd >= state.dailyBars.length) stopPlay();
        draw();
        opts.onReplayChange?.(true, state.playing, state.replayEnd, state.dailyBars.length);
      },
      togglePlay() {
        if (state.replayEnd === null) this.startReplay();
        if (state.playing) {
          stopPlay();
        } else {
          state.playing = true;
          state.playTimer = setInterval(() => {
            if (!canvas.isConnected || state.replayEnd === null) { stopPlay(); return; }
            if (state.replayEnd >= state.dailyBars.length) { stopPlay(); }
            else { state.replayEnd++; }
            draw();
            opts.onReplayChange?.(state.replayEnd !== null, state.playing, state.replayEnd, state.dailyBars.length);
          }, 260);
        }
        opts.onReplayChange?.(state.replayEnd !== null, state.playing, state.replayEnd, state.dailyBars.length);
      },
      exitReplay() {
        stopPlay();
        state.replayEnd = null;
        draw();
        opts.onReplayChange?.(false, false, state.dailyBars.length, state.dailyBars.length);
      },
      destroy() {
        stopPlay();
        ro?.disconnect();
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        canvas.removeEventListener('pointerleave', onPointerLeave);
      },
    };
  }

  window.T1Chart = { mount, computeTechStats, aggregateBars };
})();
