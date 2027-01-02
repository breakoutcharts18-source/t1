/* Breakout Charts T1 — Market Lab Swing Lab Engine (23 Long-Only CNC Strategies)
 * Ported faithfully from heysanjeevv/market-lab (MIT License: lab/swing.py, swing_live.py, swing_pf.py, swing_an.py).
 * Pure zero-dependency JS (UMD — works in Node tests & browser via window.BCSwingLab).
 * Note: Uses active universe equal-weight proxy when official Nifty 50 daily bars are not loaded.
 */
(function (root, factory) {
  const costs = (typeof module === 'object' && module.exports)
    ? (() => { try { return require('./lab_costs.js'); } catch { return null; } })()
    : (root.BCLabCosts || null);
  const api = factory(costs);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCSwingLab = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (LabCosts) {
  'use strict';

  const finite = Number.isFinite;
  const round2 = v => (finite(v) ? Math.round(v * 100) / 100 : null);
  const mean = arr => {
    let s = 0, n = 0;
    for (const v of arr) if (finite(v)) { s += v; n++; }
    return n ? s / n : NaN;
  };
  const median = arr => {
    const vals = arr.filter(finite).sort((a, b) => a - b);
    if (!vals.length) return NaN;
    const mid = vals.length >> 1;
    return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  };
  const stdev = arr => {
    const vals = arr.filter(finite);
    if (vals.length < 2) return NaN;
    const mu = mean(vals);
    let s = 0;
    for (const v of vals) s += (v - mu) * (v - mu);
    return Math.sqrt(s / (vals.length - 1));
  };

  /* ---------- Exact Indian Delivery Cost Model (parity with alpha/costs.py) ---------- */
  function deliveryCostFrac(notional = 100000, avgTurnoverInr = 1e8, multiplier = 1.0) {
    if (LabCosts?.createCostModel) {
      const cm = LabCosts.createCostModel({ multiplier });
      return cm.roundTripBps(notional, avgTurnoverInr) / 1e4;
    }
    const brok = 0;
    const stt = 0.002;
    const stamp = 0.00015;
    const txn = 2 * 0.0000297;
    const sebi = 2 * 0.000001;
    const dp = 15.93 / Math.max(1, notional);
    const slip = (avgTurnoverInr >= 5e8 ? 0.001 : avgTurnoverInr >= 1e8 ? 0.0024 : 0.005) * multiplier;
    const gst = 0.18 * (brok + txn + sebi);
    return brok + stt + stamp + txn + sebi + dp + gst + slip;
  }
  const COST = deliveryCostFrac(100000, 5e8, 1.0);
  const DEFAULT_CM = LabCosts?.createCostModel ? LabCosts.createCostModel({ multiplier: 1.0 }) : null;
  const DOUBLE_CM = LabCosts?.createCostModel ? LabCosts.createCostModel({ multiplier: 2.0 }) : null;

  /* ---------- Fast Array Indicator Helpers ---------- */
  function smaArr(a, n) {
    const out = new Float64Array(a.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      sum += a[i];
      if (i >= n) sum -= a[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  function emaArr(a, n) {
    const out = new Float64Array(a.length).fill(NaN);
    if (!a.length) return out;
    const k = 2 / (n + 1);
    let val = a[0];
    out[0] = val;
    for (let i = 1; i < a.length; i++) {
      val = a[i] * k + val * (1 - k);
      out[i] = val;
    }
    return out;
  }
  function rmaArr(a, n) {
    const out = new Float64Array(a.length).fill(NaN);
    if (!a.length) return out;
    const alpha = 1 / n;
    let val = a[0];
    out[0] = val;
    for (let i = 1; i < a.length; i++) {
      val = alpha * a[i] + (1 - alpha) * val;
      out[i] = val;
    }
    return out;
  }
  function rollMax(a, n, shift = 0) {
    const len = a.length;
    const out = new Float64Array(len).fill(NaN);
    for (let i = n - 1 + shift; i < len; i++) {
      let m = -Infinity;
      const end = i - shift;
      for (let j = end - n + 1; j <= end; j++) if (a[j] > m) m = a[j];
      out[i] = m;
    }
    return out;
  }
  function rollMin(a, n, shift = 0) {
    const len = a.length;
    const out = new Float64Array(len).fill(NaN);
    for (let i = n - 1 + shift; i < len; i++) {
      let m = Infinity;
      const end = i - shift;
      for (let j = end - n + 1; j <= end; j++) if (a[j] < m) m = a[j];
      out[i] = m;
    }
    return out;
  }
  function rollStd(a, n) {
    const out = new Float64Array(a.length).fill(NaN);
    for (let i = n - 1; i < a.length; i++) {
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += a[j];
      const mu = s / n;
      let v = 0;
      for (let j = i - n + 1; j <= i; j++) v += (a[j] - mu) * (a[j] - mu);
      out[i] = Math.sqrt(v / Math.max(1, n - 1));
    }
    return out;
  }
  function supertrend(h, l, c, atr10, mult = 3.0) {
    const n = c.length;
    const dir = new Int8Array(n).fill(1);
    const line = new Float64Array(n).fill(NaN);
    let upper = 0, lower = 0;
    for (let i = 0; i < n; i++) {
      const hl2 = (h[i] + l[i]) / 2;
      const bu = hl2 + mult * atr10[i];
      const bl = hl2 - mult * atr10[i];
      if (i === 0) {
        upper = bu; lower = bl; dir[i] = 1; line[i] = bl; continue;
      }
      upper = bu < upper || c[i - 1] > upper ? bu : upper;
      lower = bl > lower || c[i - 1] < lower ? bl : lower;
      if (dir[i - 1] === 1) {
        if (c[i] < lower) { dir[i] = -1; line[i] = upper; }
        else { dir[i] = 1; line[i] = lower; }
      } else {
        if (c[i] > upper) { dir[i] = 1; line[i] = lower; }
        else { dir[i] = -1; line[i] = upper; }
      }
    }
    return { dir, line };
  }

  /* ---------- Market Proxy Series (Equal-Weight Universe Close) ---------- */
  function buildMarketProxy(seriesBySym) {
    const dayRets = new Map();
    for (const bars of Object.values(seriesBySym || {})) {
      if (!Array.isArray(bars) || bars.length < 30) continue;
      for (let i = 1; i < bars.length; i++) {
        const p = bars[i - 1][4], c = bars[i][4], d = bars[i][0];
        if (finite(p) && finite(c) && p > 0) {
          const r = c / p - 1;
          if (Math.abs(r) < 0.35) {
            if (!dayRets.has(d)) dayRets.set(d, [0, 0]);
            const acc = dayRets.get(d);
            acc[0] += r; acc[1]++;
          }
        }
      }
    }
    const dates = [...dayRets.keys()].sort();
    let idx = 100;
    const closes = [];
    const byDate = new Map();
    for (const d of dates) {
      const [s, n] = dayRets.get(d);
      idx *= 1 + (n ? s / n : 0);
      closes.push(idx);
      byDate.set(d, closes.length - 1);
    }
    const sma200 = smaArr(closes, 200);
    const roc63 = closes.map((c, i) => (i >= 63 && closes[i - 63] > 0 ? (c / closes[i - 63] - 1) * 100 : NaN));
    const mktUp = new Map();
    const mktRoc63 = new Map();
    const ewIndex = new Map();
    const prevDateMap = new Map();
    for (let i = 0; i < dates.length; i++) {
      mktUp.set(dates[i], finite(sma200[i]) ? closes[i] > sma200[i] : null);
      mktRoc63.set(dates[i], roc63[i]);
      ewIndex.set(dates[i], closes[i]);
      prevDateMap.set(dates[i], i > 0 ? dates[i - 1] : null);
    }
    const priorMktUp = d => {
      const prev = prevDateMap.get(d);
      if (!prev) return null;
      return mktUp.has(prev) ? mktUp.get(prev) : null;
    };
    return { dates, closes, sma200, roc63, mktUp, mktRoc63, ewIndex, prevDateMap, priorMktUp };
  }

  /* ---------- Features Computation (matches lab/swing.py) ---------- */
  function computeFeatures(bars, mktProxy) {
    // Deduplicate by date keeping last, require volume >= 0 and positive OHLC
    const seen = new Map();
    for (const r of bars || []) {
      if (Array.isArray(r) && r.length >= 5 && r[0] && finite(r[1]) && finite(r[2]) && finite(r[3]) && finite(r[4]) && r[4] > 0) {
        seen.set(r[0], [r[0], r[1], r[2], r[3], r[4], finite(r[5]) ? r[5] : 0]);
      }
    }
    const clean = [...seen.values()].sort((a, b) => a[0].localeCompare(b[0]));
    const n = clean.length;
    const d = clean.map(r => r[0]);
    const o = Float64Array.from(clean, r => r[1]);
    const h = Float64Array.from(clean, r => r[2]);
    const l = Float64Array.from(clean, r => r[3]);
    const c = Float64Array.from(clean, r => r[4]);
    const v = Float64Array.from(clean, r => r[5]);

    const tr = new Float64Array(n);
    const pdm = new Float64Array(n);
    const mdm = new Float64Array(n);
    const gains = new Float64Array(n);
    const losses = new Float64Array(n);
    const rng = new Float64Array(n);
    const chg = new Float64Array(n);
    const gap = new Float64Array(n);
    const downVol = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      rng[i] = h[i] - l[i];
      if (i === 0) {
        tr[i] = rng[i];
      } else {
        const pc = c[i - 1];
        tr[i] = Math.max(rng[i], Math.abs(h[i] - pc), Math.abs(l[i] - pc));
        const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
        pdm[i] = up > dn && up > 0 ? up : 0;
        mdm[i] = dn > up && dn > 0 ? dn : 0;
        const delta = c[i] - pc;
        gains[i] = delta > 0 ? delta : 0;
        losses[i] = delta < 0 ? -delta : 0;
        chg[i] = pc > 0 ? (c[i] / pc - 1) * 100 : 0;
        gap[i] = pc > 0 ? (o[i] / pc - 1) * 100 : 0;
        if (c[i] < pc) downVol[i] = v[i];
      }
    }

    const atr = rmaArr(tr, 14);
    const atr10 = rmaArr(tr, 10);
    const pdi = new Float64Array(n);
    const mdi = new Float64Array(n);
    const dx = new Float64Array(n);
    const rPdm = rmaArr(pdm, 14), rMdm = rmaArr(mdm, 14);
    for (let i = 0; i < n; i++) {
      const denom = Math.max(atr[i], 1e-12);
      pdi[i] = (100 * rPdm[i]) / denom;
      mdi[i] = (100 * rMdm[i]) / denom;
      dx[i] = (100 * Math.abs(pdi[i] - mdi[i])) / Math.max(pdi[i] + mdi[i], 1e-12);
    }
    const adx = rmaArr(dx, 14);

    const g2 = rmaArr(gains, 2), ls2 = rmaArr(losses, 2);
    const rsi2 = new Float64Array(n);
    for (let i = 0; i < n; i++) rsi2[i] = (g2[i] === 0 && ls2[i] === 0) ? 50 : 100 - 100 / (1 + g2[i] / Math.max(ls2[i], 1e-12));

    const sma5 = smaArr(c, 5);
    const sma20 = smaArr(c, 20);
    const sma50 = smaArr(c, 50);
    const sma200 = smaArr(c, 200);
    const ema10 = emaArr(c, 10);
    const ema12 = emaArr(c, 12);
    const ema20 = emaArr(c, 20);
    const ema26 = emaArr(c, 26);
    const ema50 = emaArr(c, 50);
    const macd = new Float64Array(n);
    for (let i = 0; i < n; i++) macd[i] = ema12[i] - ema26[i];
    const macds = emaArr(macd, 9);

    const sd20 = rollStd(c, 20);
    const bbu = new Float64Array(n).fill(NaN);
    const bbl = new Float64Array(n).fill(NaN);
    const bbw = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (finite(sma20[i]) && finite(sd20[i]) && sma20[i] > 0) {
        bbu[i] = sma20[i] + 2 * sd20[i];
        bbl[i] = sma20[i] - 2 * sd20[i];
        bbw[i] = (4 * sd20[i]) / sma20[i];
      }
    }
    const bbwMin = rollMin(bbw, 120, 0);

    const hh10 = rollMax(h, 10, 1);
    const ll10s = rollMin(l, 10, 1);
    const ll10 = rollMin(l, 10, 0);
    const hh20 = rollMax(h, 20, 1);
    const hh55 = rollMax(h, 55, 1);
    const hh252 = rollMax(h, 252, 1);
    const fh5 = rollMax(h, 5, 1);
    const fl5 = rollMin(l, 5, 1);
    const nr7Min = rollMin(rng, 7, 0);
    const downVolMax10 = rollMax(downVol, 10, 1);

    const vavg = new Float64Array(n).fill(NaN);
    let vs = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) vs += v[i - 1];
      if (i > 50) vs -= v[i - 51];
      if (i >= 50) vavg[i] = vs / 50;
    }

    const { dir: stDir, line: stLine } = supertrend(h, l, c, atr10, 3.0);

    const roc63 = new Float64Array(n).fill(NaN);
    const roc126 = new Float64Array(n).fill(NaN);
    const rs63 = new Float64Array(n).fill(NaN);
    const mktUp = new Uint8Array(n);
    const uptrend = new Uint8Array(n);
    const sma200Rising = new Uint8Array(n);
    const clv = new Float64Array(n).fill(0.5);
    const nr7 = new Uint8Array(n);
    const inside = new Uint8Array(n);
    const bullEngulf = new Uint8Array(n);
    const hammer = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      if (i >= 63 && c[i - 63] > 0) roc63[i] = (c[i] / c[i - 63] - 1) * 100;
      if (i >= 126 && c[i - 126] > 0) roc126[i] = (c[i] / c[i - 126] - 1) * 100;
      const mRoc = mktProxy?.mktRoc63?.get(d[i]);
      rs63[i] = finite(roc63[i]) ? roc63[i] - (finite(mRoc) ? mRoc : 0) : NaN;
      const mu = mktProxy?.mktUp?.has?.(d[i]) ? mktProxy.mktUp.get(d[i]) : undefined;
      mktUp[i] = mu === true ? 1 : (mu === false ? 0 : 2);
      uptrend[i] = finite(sma200[i]) && finite(sma50[i]) && c[i] > sma200[i] && sma50[i] > sma200[i] && ema20[i] > sma50[i] ? 1 : 0;
      sma200Rising[i] = !finite(sma200[i]) || i < 220 || !finite(sma200[i - 20]) || sma200[i] >= sma200[i - 20] ? 1 : 0;
      clv[i] = rng[i] > 1e-9 ? (c[i] - l[i]) / rng[i] : 0.5;
      nr7[i] = finite(nr7Min[i]) && rng[i] <= nr7Min[i] ? 1 : 0;
      if (i >= 1) {
        inside[i] = h[i] < h[i - 1] && l[i] > l[i - 1] ? 1 : 0;
        bullEngulf[i] = c[i] > o[i] && c[i - 1] < o[i - 1] && c[i] >= o[i - 1] && o[i] <= c[i - 1] ? 1 : 0;
      }
      const body = Math.abs(c[i] - o[i]);
      hammer[i] = rng[i] > 0 && (Math.min(o[i], c[i]) - l[i]) >= 2 * body && (h[i] - Math.max(o[i], c[i])) <= 0.3 * rng[i] ? 1 : 0;
    }

    return {
      n, d, o, h, l, c, v, rng, chg, gap, atr, adx, pdi, mdi, rsi2,
      sma5, sma20, sma50, sma200, ema10, ema20, ema50, macd, macds,
      bbu, bbl, bbw, bbwMin, hh10, ll10s, ll10, hh20, hh55, hh252, fh5, fl5,
      vavg, downVolMax10, stDir, stLine, roc63, roc126, rs63, mktUp, uptrend, sma200Rising, clv,
      nr7, inside, bullEngulf, hammer,
    };
  }

  /* ---------- All 23 Swing Strategies (exact lab/swing.py rules) ---------- */
  const STRATS = [
    { key: 'breakout20', name: '20-day breakout', kind: 'trend', desc: 'Close > prior 20D high in uptrend · Stop: C − 2×ATR',
      fn: (f, i) => ({ ok: f.c[i] > f.hh20[i] && f.uptrend[i], stop: f.c[i] - 2 * f.atr[i] }) },
    { key: 'breakout55', name: '55-day breakout (Turtle)', kind: 'trend', desc: 'Close > prior 55D high in uptrend · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: f.c[i] > f.hh55[i] && f.uptrend[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'wk52', name: '52-week high + volume', kind: 'trend', desc: 'Close > 252D high with vol > 1.5× 50D avg · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: f.c[i] > f.hh252[i] && f.v[i] > 1.5 * f.vavg[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'pullback20', name: 'Pullback to 20 EMA', kind: 'trend', desc: 'Touches EMA20, closes green above EMA20 in uptrend · Stop: min(L,prev L) − 0.5×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.l[i] <= f.ema20[i] && f.c[i] > f.ema20[i] && f.c[i] > f.o[i] && f.uptrend[i], stop: Math.min(f.l[i], f.l[i - 1] ?? f.l[i]) - 0.5 * f.atr[i] }) },
    { key: 'pullback50', name: 'Pullback to 50 SMA', kind: 'trend', desc: 'Within 1% of SMA50, closes green above SMA50 & SMA200 · Stop: L − 0.5×ATR',
      fn: (f, i) => ({ ok: f.l[i] <= f.sma50[i] * 1.01 && f.c[i] > f.sma50[i] && f.c[i] > f.o[i] && f.c[i] > f.sma200[i] && f.sma50[i] > f.sma200[i], stop: f.l[i] - 0.5 * f.atr[i] }) },
    { key: 'rsi2', name: 'RSI(2) dip', kind: 'mr', desc: 'RSI(2) < 10 above SMA200 · Mean reversion · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: f.rsi2[i] < 10 && f.c[i] > f.sma200[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'down3', name: '3 down days in uptrend', kind: 'mr', desc: 'Three consecutive lower closes inside uptrend · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: i >= 3 && f.c[i] < f.c[i - 1] && f.c[i - 1] < f.c[i - 2] && f.c[i - 2] < f.c[i - 3] && f.uptrend[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'bb_low', name: 'Close under lower Bollinger', kind: 'mr', desc: 'Close < lower BB(20,2) above SMA200 · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: f.c[i] < f.bbl[i] && f.c[i] > f.sma200[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'squeeze', name: 'Volatility squeeze break', kind: 'trend', desc: 'BBW near 120D low then close > upper BB above SMA200 · Stop: SMA20 − 0.5×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.bbw[i - 1] <= f.bbwMin[i - 1] * 1.1 && f.c[i] > f.bbu[i] && f.c[i] > f.sma200[i], stop: f.sma20[i] - 0.5 * f.atr[i] }) },
    { key: 'nr7', name: 'NR7 breakout', kind: 'trend', desc: 'Prior narrowest 7D range then breaks prior high · Stop: prev L − 0.3×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.nr7[i - 1] && f.c[i] > f.h[i - 1] && f.uptrend[i], stop: (f.l[i - 1] ?? f.l[i]) - 0.3 * f.atr[i] }) },
    { key: 'inside', name: 'Inside-day breakout', kind: 'trend', desc: 'Prior inside bar breaks 2-bar high in uptrend · Stop: prev L − 0.3×ATR',
      fn: (f, i) => ({ ok: i >= 2 && f.inside[i - 1] && f.c[i] > f.h[i - 2] && f.uptrend[i], stop: (f.l[i - 1] ?? f.l[i]) - 0.3 * f.atr[i] }) },
    { key: 'flag', name: 'Bull flag', kind: 'trend', desc: '>12% 10D pole, tight 5D flag <2×ATR, close > flag high · Stop: flag L − 0.3×ATR',
      fn: (f, i) => ({ ok: i >= 15 && f.c[i - 15] > 0 && ((f.c[i - 5] / f.c[i - 15] - 1) * 100 > 12) && (f.fh5[i] - f.fl5[i]) < 2.0 * f.atr[i] && f.c[i] > f.fh5[i] && f.c[i] > f.sma50[i], stop: f.fl5[i] - 0.3 * f.atr[i] }) },
    { key: 'ema_cross', name: 'EMA20/SMA50 cross', kind: 'trend', desc: 'EMA20 crosses above SMA50 while above SMA200 · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.ema20[i] > f.sma50[i] && f.ema20[i - 1] <= f.sma50[i - 1] && f.c[i] > f.sma200[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'golden', name: 'Golden cross', kind: 'trend', desc: 'SMA50 crosses above SMA200 · Stop: C − 3×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.sma50[i] > f.sma200[i] && f.sma50[i - 1] <= f.sma200[i - 1], stop: f.c[i] - 3 * f.atr[i] }) },
    { key: 'macd', name: 'MACD cross > 0', kind: 'trend', desc: 'MACD crosses above signal above zero in uptrend · Stop: C − 2.5×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.macd[i] > f.macds[i] && f.macd[i - 1] <= f.macds[i - 1] && f.macd[i] > 0 && f.uptrend[i], stop: f.c[i] - 2.5 * f.atr[i] }) },
    { key: 'supertrend', name: 'Supertrend flip', kind: 'trend', desc: 'Supertrend(10,3) flips bullish above SMA200 · Stop: ST line',
      fn: (f, i) => ({ ok: i > 0 && f.stDir[i] > 0 && f.stDir[i - 1] < 0 && f.c[i] > f.sma200[i], stop: f.stLine[i] }) },
    { key: 'adx', name: 'ADX trend dip-buy', kind: 'trend', desc: 'ADX > 25, +DI > −DI, reclaims EMA10 in uptrend · Stop: LL10 − 0.3×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.adx[i] > 25 && f.pdi[i] > f.mdi[i] && f.c[i] > f.ema10[i] && f.c[i - 1] <= f.ema10[i - 1] && f.uptrend[i], stop: f.ll10[i] - 0.3 * f.atr[i] }) },
    { key: 'engulf', name: 'Bullish engulfing @EMA', kind: 'trend', desc: 'Bullish engulfing touching EMA20 in uptrend · Stop: min(L,prev L) − 0.3×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.bullEngulf[i] && f.l[i] <= f.ema20[i] * 1.01 && f.uptrend[i], stop: Math.min(f.l[i], f.l[i - 1] ?? f.l[i]) - 0.3 * f.atr[i] }) },
    { key: 'hammer', name: 'Hammer @MA', kind: 'trend', desc: 'Hammer candle at EMA20/SMA50 in uptrend · Stop: L − 0.3×ATR',
      fn: (f, i) => ({ ok: f.hammer[i] && (f.l[i] <= f.sma50[i] * 1.01 || f.l[i] <= f.ema20[i]) && f.uptrend[i], stop: f.l[i] - 0.3 * f.atr[i] }) },
    { key: 'pocket', name: 'Pocket pivot', kind: 'trend', desc: 'Up-day volume > max down-vol in 10D, above EMA10 near SMA50 · Stop: C − 2×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.c[i] > f.c[i - 1] && finite(f.downVolMax10[i]) && f.downVolMax10[i] > 0 && f.v[i] > f.downVolMax10[i] && f.c[i] > f.ema10[i] && f.uptrend[i] && f.l[i] <= f.sma50[i] * 1.05, stop: f.c[i] - 2 * f.atr[i] }) },
    { key: 'gap_go', name: 'Earnings-style gap & go', kind: 'trend', desc: 'Gap > 3%, vol > 2.5× 50D avg, green close above SMA50 · Stop: L − 0.3×ATR',
      fn: (f, i) => ({ ok: f.gap[i] > 3 && f.v[i] > 2.5 * f.vavg[i] && f.c[i] > f.o[i] && f.c[i] > f.sma50[i], stop: f.l[i] - 0.3 * f.atr[i] }) },
    { key: 'vcp', name: 'VCP tightening break', kind: 'trend', minBars: 220, desc: '10D range < 3.5×ATR & ≤10%, ≥92% of 52W hi, vol > 1.3× avg, breaks HH10 (CLV≥0.55, ≤+5% ext, rising 200DMA) · Stop: LL10 − 0.3×ATR',
      fn: (f, i) => {
        const tightBox = finite(f.hh252[i]) && finite(f.hh10[i]) && finite(f.ll10s[i]) && f.ll10s[i] > 0 && (f.hh10[i] - f.ll10s[i]) < 3.5 * f.atr[i] && ((f.hh10[i] - f.ll10s[i]) / f.ll10s[i]) <= 0.10;
        const cleanClose = (f.clv ? f.clv[i] : 0.5) >= 0.55 && f.c[i] <= f.hh10[i] * 1.05;
        const trend200 = !f.sma200Rising || f.sma200Rising[i] === 1;
        return { ok: tightBox && cleanClose && trend200 && f.c[i] >= 0.92 * f.hh252[i] && f.c[i] > f.hh10[i] && f.uptrend[i] && f.v[i] > 1.3 * f.vavg[i], stop: f.ll10s[i] - 0.3 * f.atr[i], pivot: f.hh10[i] };
      } },
    { key: 'rs_leader', name: 'RS leader dip-buy', kind: 'trend', desc: 'Reclaims EMA10 with 3M RS vs market > +15% in uptrend · Stop: LL10 − 0.3×ATR',
      fn: (f, i) => ({ ok: i > 0 && f.c[i] > f.ema10[i] && f.c[i - 1] <= f.ema10[i - 1] && f.rs63[i] > 15 && f.uptrend[i], stop: f.ll10[i] - 0.3 * f.atr[i] }) },
  ];

  const EXITS = {
    rr3_ef3: { key: 'rr3_ef3', name: '3R / 40D + 3D Pivot-Fail', maxd: 40, rr: 3, earlyFailBars: 3 },
    rr3_be40: { key: 'rr3_be40', name: '3R / 40D + BE@1.5R', maxd: 40, rr: 3, beAtR: 1.5 },
    rr3_40: { key: 'rr3_40', name: '3R or 40 days', maxd: 40, rr: 3 },
    rr2_20: { key: 'rr2_20', name: '2R or 20 days', maxd: 20, rr: 2 },
    trail3: { key: 'trail3', name: '3-ATR trailing stop', maxd: 120, trail: 3 },
    ema20: { key: 'ema20', name: 'Close under 20 EMA', maxd: 120, ema20: true },
    time5: { key: 'time5', name: '5 days', maxd: 5 },
    time10: { key: 'time10', name: '10 days', maxd: 10 },
    mr5: { key: 'mr5', name: 'Close above 5 SMA', maxd: 10, mr5: true, mrOnly: true },
  };

  function followExit(f, ie, stop, exitKey, opts = {}) {
    const mode = EXITS[exitKey] || EXITS.rr3_40;
    const e = f.o[ie];
    const r = e - stop;
    let st = stop;
    const tgt = mode.rr ? e + mode.rr * r : null;
    const origPivot = finite(opts.pivot) && opts.pivot > 0 ? opts.pivot : null;
    let peak = e;
    let pendingExit = '';
    let collision = false;
    const lastIdx = Math.min(f.n - 1, ie + mode.maxd - 1);
    for (let j = ie; j <= lastIdx; j++) {
      // 1. Opening gaps & close-derived exits queued strictly at prior session's close
      if (j > ie && pendingExit) {
        return { j, px: f.o[j], reason: pendingExit, collision };
      }
      if (j > ie && f.o[j] <= st) {
        return { j, px: f.o[j], reason: st > stop ? 'BE/Trail' : 'Gap', collision };
      }
      if (j > ie && tgt !== null && f.o[j] >= tgt && f.l[j] > st) {
        return { j, px: f.o[j], reason: mode.rr + 'R Target', collision };
      }
      // 2. Intraday stop & target (stop wins conservative collision check)
      const hitStop = f.l[j] <= st;
      const hitTgt = tgt !== null && f.h[j] >= tgt;
      if (hitStop && hitTgt) {
        collision = true;
        return { j, px: st, reason: st > stop ? 'BE/Trail' : 'Stop', collision };
      }
      if (hitStop) {
        return { j, px: st, reason: st > stop ? 'BE/Trail' : 'Stop', collision };
      }
      if (hitTgt) {
        return { j, px: tgt, reason: mode.rr + 'R Target', collision };
      }
      // 3. Close-derived exit signals execute at NEXT tradable session's open (zero look-ahead)
      if (mode.earlyFailBars && origPivot !== null && (j - ie + 1) <= mode.earlyFailBars && f.c[j] < origPivot) {
        pendingExit = 'Early Fail 3D';
      } else if (mode.mr5 && f.c[j] > f.sma5[j]) {
        pendingExit = 'SMA5';
      } else if (mode.ema20 && j > ie && f.c[j] < f.ema20[j]) {
        pendingExit = 'EMA20';
      }
      // 4. Trail updates strictly after close of bar j (effective starting bar j+1)
      if (f.h[j] > peak) peak = f.h[j];
      if (mode.beAtR && peak >= e + mode.beAtR * r) st = Math.max(st, e * (1 + COST));
      if (mode.trail) {
        if (peak >= e + r) st = Math.max(st, e);
        st = Math.max(st, peak - mode.trail * f.atr[j]);
      }
    }
    const isOpen = lastIdx === f.n - 1 && (ie + mode.maxd - 1) >= f.n;
    return { j: lastIdx, px: f.c[lastIdx], reason: isOpen ? 'Open Mark' : (mode.maxd + 'D Time'), open: isOpen, collision };
  }

  /* ---------- Backtest Single Symbol & Strategy ---------- */
  function runSymbolStrategy(sym, f, strat, exitKey, minStart = 200, opts = {}) {
    const trades = [];
    let busy = -1;
    // Fixed indicator warm-up (zero dependence on final dataset length f.n!)
    const start = Math.max(minStart, strat.minBars || 0);
    if (f.n < start + 2) return trades;
    const policy = LabCosts?.resolveExecutionPolicy ? LabCosts.resolveExecutionPolicy(opts.policyId || 'EXEC_3PCT_V1') : { policyId: 'EXEC_3PCT_V1', maxChasePct: 3.0, maxRiskPct: 12.0 };
    const cm1 = DEFAULT_CM;
    const cm2 = DOUBLE_CM;
    for (let i = start; i < f.n - 1; i++) {
      const ie = i + 1;
      if (ie <= busy) continue;
      const sig = strat.fn(f, i);
      if (!sig.ok || !finite(sig.stop)) continue;
      const e = f.o[ie];
      const r = e - sig.stop;
      // Reject wide stops (>policy.maxRiskPct, default 12%) and morning chase gap-ups (>+policy.maxChasePct above pivot, default 3.0% inclusive)
      if (!finite(e) || e <= 0 || r <= 0 || r / e > (policy.maxRiskPct || 12) / 100) continue;
      if (finite(sig.pivot) && sig.pivot > 0) {
        const chase = LabCosts?.evaluateEntryChase
          ? LabCosts.evaluateEntryChase(e, sig.pivot, policy)
          : { allowed: round2(e) <= round2(sig.pivot * (1 + (policy.maxChasePct || 3.0) / 100)) };
        if (!chase.allowed) continue;
      }
      // Causal pre-entry jump check only (past bars <= i); NEVER delete a trade using future bars!
      let preJump = false;
      for (let k = Math.max(0, i - 5); k <= i; k++) if (Math.abs(f.chg[k]) > 35) { preJump = true; break; }
      if (preJump) continue;
      const { j, px, reason, open: isOpen, collision } = followExit(f, ie, sig.stop, exitKey, { pivot: sig.pivot });
      // Flag (never delete!) post-entry extreme moves so corporate-action gaps stay visible for audit
      let anomalyFlag = false;
      for (let k = ie; k <= j; k++) if (Math.abs(f.chg[k]) > 35) { anomalyFlag = true; break; }
      const valCr = finite(f.vavg[i]) ? (f.c[i] * f.vavg[i]) / 1e7 : NaN;
      const avgTurnInr = finite(valCr) && valCr > 0 ? valCr * 1e7 : 1e8;
      const cost1Frac = cm1 ? cm1.roundTripBps(100000, avgTurnInr) / 1e4 : COST;
      const cost2Frac = cm2 ? cm2.roundTripBps(100000, avgTurnInr) / 1e4 : deliveryCostFrac(100000, avgTurnInr, 2.0);
      const gross = px / e - 1;
      const net = (gross - cost1Frac) * 100;
      const net2x = (gross - cost2Frac) * 100;
      const R = ((gross - cost1Frac) * e) / r;
      const r2x = ((gross - cost2Frac) * e) / r;
      const entryGapPct = finite(sig.pivot) && sig.pivot > 0 ? ((e / sig.pivot) - 1) * 100 : (f.c[i] > 0 ? ((e / f.c[i]) - 1) * 100 : 0);
      trades.push({
        sym,
        strat: strat.key,
        stratName: strat.name,
        exit: exitKey,
        policyId: policy.policyId,
        maxChasePct: policy.maxChasePct,
        d_sig: f.d[i],
        d_in: f.d[ie],
        d_out: f.d[j],
        i_in: ie,
        i_out: j,
        days: j - ie + 1,
        entry: e,
        pivot: finite(sig.pivot) ? sig.pivot : null,
        stop: sig.stop,
        initialStop: sig.stop,
        initialRiskPerShare: round2(r),
        target: EXITS[exitKey]?.rr ? e + EXITS[exitKey].rr * r : null,
        exitPx: px,
        reason,
        entryGapPct: round2(entryGapPct),
        gross: gross * 100,
        costPct: cost1Frac * 100,
        net,
        net2x,
        R,
        r2x,
        risk: (r / e) * 100,
        mkt_up: f.mktUp[i] === 1,
        mkt_known: f.mktUp[i] === 0 || f.mktUp[i] === 1,
        rs63: finite(f.rs63[i]) ? f.rs63[i] : 0,
        roc126: finite(f.roc126[i]) ? f.roc126[i] : 0,
        val_cr: valCr,
        open: !!isOpen,
        collision: !!collision,
        ambiguousCollision: !!collision,
        anomalyFlag,
      });
      busy = j;
    }
    return trades;
  }

  /* ---------- Forming-Pattern Radar (VCP Candidate from swing_live.py) ---------- */
  function vcpState(f) {
    const i = f.n - 1;
    if (i < 60 || !finite(f.atr[i]) || f.atr[i] <= 0) return { state: 'NONE' };
    let hh10 = -Infinity, ll10 = Infinity;
    for (let k = Math.max(0, i - 9); k <= i; k++) {
      if (f.h[k] > hh10) hh10 = f.h[k];
      if (f.l[k] < ll10) ll10 = f.l[k];
    }
    const hh252 = finite(f.hh252[i]) ? f.hh252[i] : -Infinity;
    const tight = ll10 > 0 && (hh10 - ll10) < 3.5 * f.atr[i] && ((hh10 - ll10) / ll10) <= 0.10;
    const near = hh252 > 0 && f.c[i] >= 0.92 * hh252;
    const trend = f.uptrend[i] === 1 && (!f.sma200Rising || f.sma200Rising[i] === 1);
    const base = {
      close: f.c[i],
      atr_pct: (f.atr[i] / f.c[i]) * 100,
      rs63: finite(f.rs63[i]) ? f.rs63[i] : 0,
      from_high: hh252 > 0 ? (f.c[i] / hh252 - 1) * 100 : NaN,
      trend, tight, near_high: near,
      mkt_up: f.mktUp[i] === 1,
    };
    const vcpSig = STRATS.find(s => s.key === 'vcp').fn(f, i);
    if (vcpSig.ok && finite(vcpSig.stop) && f.c[i] > vcpSig.stop) {
      const r = f.c[i] - vcpSig.stop;
      if (r / f.c[i] <= 0.12) {
        return {
          ...base,
          state: 'SIGNAL',
          trigger: f.c[i],
          stop: vcpSig.stop,
          target: f.c[i] + 3 * r,
          risk_pct: (r / f.c[i]) * 100,
          dist_pct: 0,
          vol_need: finite(f.vavg[i]) ? Math.round(1.3 * f.vavg[i]) : 0,
        };
      }
    }
    if (trend && near && tight) {
      const trigger = Math.round((hh10 + 0.05) * 100) / 100;
      const stop = Math.round((ll10 - 0.3 * f.atr[i]) * 100) / 100;
      const r = trigger - stop;
      if (r > 0 && r / trigger <= 0.12) {
        return {
          ...base,
          state: 'FORMING',
          trigger,
          stop,
          target: Math.round((trigger + 3 * r) * 100) / 100,
          risk_pct: Math.round((r / trigger) * 10000) / 100,
          dist_pct: Math.round(((trigger / f.c[i]) - 1) * 10000) / 100,
          vol_need: finite(f.vavg[i]) ? Math.round(1.3 * f.vavg[i]) : 0,
        };
      }
    }
    return { ...base, state: 'NONE' };
  }

  /* ---------- Portfolio Simulation (strictly causal prior-session regime + exact CostModel) ---------- */
  function simulatePortfolio(trades, featMap, mktProxy, { k = 10, capital = 1000000, useRegime = true, riskPct = 0.75, maxPerSector = 3, sectorOf = null, costMultiplier = 1.0 } = {}) {
    const cm = LabCosts?.createCostModel ? LabCosts.createCostModel({ multiplier: costMultiplier }) : null;
    const buyFeeOf = (notional, turnInr) => cm ? cm.buyCost(notional, turnInr) : notional * (deliveryCostFrac(notional, turnInr, costMultiplier) / 2);
    const sellFeeOf = (notional, turnInr) => cm ? cm.sellCost(notional, turnInr) : notional * (deliveryCostFrac(notional, turnInr, costMultiplier) / 2);

    const byDay = new Map();
    const riskScore = t => (finite(t.rs63) ? t.rs63 : 0) / Math.max(4, finite(t.risk) && t.risk > 0 ? t.risk : 8);
    const sorted = [...trades].sort((a, b) => a.d_in.localeCompare(b.d_in) || (riskScore(b) - riskScore(a)));
    for (const t of sorted) {
      if (!byDay.has(t.d_in)) byDay.set(t.d_in, []);
      byDay.get(t.d_in).push(t);
    }
    const allDates = mktProxy.dates || [];
    if (!allDates.length) return { curve: [], fills: [], openPositions: [], capacityRejections: [], metrics: null };
    const firstTrade = sorted[0]?.d_in || allDates[0];
    const startIdx = Math.max(0, allDates.findIndex(d => d >= firstTrade));
    const barLookup = new Map();
    for (const [sym, f] of featMap) {
      const m = new Map();
      for (let i = 0; i < f.n; i++) m.set(f.d[i], [f.o[i], f.c[i]]);
      barLookup.set(sym, m);
    }

    let cash = capital;
    let realizedPnl = 0;
    let totalBuyNotional = 0, totalSellNotional = 0, totalFees = 0;
    const pos = new Map(); // sym -> position record
    const curve = [];
    const fills = []; // CLOSED portfolio fills ONLY
    const executed = []; // all entered positions (closed + still open)
    const capacityRejections = [];
    let skippedRegime = 0, skippedNet = 0, skippedSector = 0, skippedSlot = 0, skippedCash = 0, skippedUnknownRegime = 0;

    for (let di = startIdx; di < allDates.length; di++) {
      const d = allDates[di];
      // 1. Settle exits strictly completed on prior sessions (p.d_out < d — never spend proceeds before they exist!)
      for (const [sym, p] of [...pos.entries()]) {
        if (p.d_out < d) {
          const exitPx = p.exitPx;
          const grossSell = p.sh * exitPx;
          const sellFee = sellFeeOf(grossSell, p.avgTurnInr);
          cash += grossSell - sellFee;
          totalSellNotional += grossSell;
          totalFees += sellFee;
          const netPnl = (grossSell - sellFee) - (p.grossBuy + p.buyFee);
          const costBasis = p.grossBuy + p.buyFee;
          const netPct = costBasis > 0 ? (netPnl / costBasis) * 100 : 0;
          const initRiskRs = p.initialStop > 0 && p.entry > p.initialStop ? (p.entry - p.initialStop) * p.sh : 0;
          const netR = initRiskRs > 0 ? netPnl / initRiskRs : null;
          realizedPnl += netPnl;
          fills.push({
            sym, d_in: p.d_in, d_out: p.d_out, sh: p.sh,
            entry: round2(p.entry), initialStop: round2(p.initialStop), exitPx: round2(exitPx),
            buyFee: round2(p.buyFee), sellFee: round2(sellFee),
            netPnl: round2(netPnl), netPct: round2(netPct), netR: finite(netR) ? Math.round(netR * 1000) / 1000 : null,
            reason: p.reason, sector: p.sector, anomalyFlag: !!p.anomalyFlag, closed: true,
          });
          pos.delete(sym);
        }
      }
      // 2. Causal prior-session regime check (known strictly BEFORE session d's open!)
      const priorRegime = mktProxy.priorMktUp ? mktProxy.priorMktUp(d) : (di > 0 ? mktProxy.mktUp?.get(allDates[di - 1]) : null);
      const regimeAllows = !useRegime || priorRegime === true;
      const cands = byDay.get(d) || [];
      if (cands.length) {
        if (regimeAllows) {
          let val = cash;
          for (const [sym, p] of pos) val += p.sh * (barLookup.get(sym)?.get(d)?.[0] ?? p.lastClose);
          for (const t of cands) {
            if (pos.size >= k) { skippedSlot++; capacityRejections.push({ d, sym: t.sym, reason: 'slot_cap' }); continue; }
            if (pos.has(t.sym)) { capacityRejections.push({ d, sym: t.sym, reason: 'duplicate_open' }); continue; }
            const sec = typeof sectorOf === 'function' ? (sectorOf(t.sym) || '') : '';
            if (sec && maxPerSector > 0) {
              let secCount = 0;
              for (const p of pos.values()) if (p.sector === sec) secCount++;
              if (secCount >= maxPerSector) { skippedSector++; capacityRejections.push({ d, sym: t.sym, reason: 'sector_cap' }); continue; }
            }
            const e = barLookup.get(t.sym)?.get(d)?.[0] ?? t.entry;
            if (!finite(e) || e <= 0) continue;
            const initStop = finite(t.initialStop) ? t.initialStop : t.stop;
            const riskFrac = initStop > 0 && initStop < e ? (e - initStop) / e : (finite(t.risk) && t.risk > 0 ? t.risk / 100 : 0.08);
            const avgTurnInr = finite(t.val_cr) && t.val_cr > 0 ? t.val_cr * 1e7 : 1e8;
            const riskCapAlloc = riskPct > 0 ? (val * (riskPct / 100)) / riskFrac : (val / k);
            const alloc = Math.min(val / k, riskCapAlloc, cash);
            let sh = Math.floor(alloc / e);
            let grossBuy = sh * e;
            let buyFee = sh > 0 ? buyFeeOf(grossBuy, avgTurnInr) : 0;
            while (sh > 0 && grossBuy + buyFee > cash) {
              sh--;
              grossBuy = sh * e;
              buyFee = sh > 0 ? buyFeeOf(grossBuy, avgTurnInr) : 0;
            }
            if (sh <= 0) { skippedCash++; capacityRejections.push({ d, sym: t.sym, reason: 'cash_exhausted' }); continue; }
            cash -= grossBuy + buyFee;
            totalBuyNotional += grossBuy;
            totalFees += buyFee;
            const exitPx = finite(t.exitPx) ? t.exitPx : (e * (1 + (finite(t.gross) ? t.gross / 100 : 0)));
            pos.set(t.sym, {
              sh, entry: e, initialStop: initStop, grossBuy, buyFee, avgTurnInr,
              d_in: d, d_out: t.d_out, exitPx, reason: t.reason || '', sector: sec,
              lastClose: e, anomalyFlag: !!t.anomalyFlag, tradeOpen: !!t.open,
            });
            executed.push(t);
          }
        } else {
          for (const t of cands) {
            skippedRegime++;
            if (priorRegime === null) skippedUnknownRegime++;
            skippedNet += finite(t.net) ? t.net : 0;
            capacityRejections.push({ d, sym: t.sym, reason: priorRegime === null ? 'regime_unknown' : 'regime_off' });
          }
        }
      }
      // 3. End-of-day mark-to-market & exact cash + MTM reconciliation check
      let mtm = 0;
      for (const [sym, p] of pos) {
        const cl = barLookup.get(sym)?.get(d)?.[1];
        if (finite(cl) && cl > 0) p.lastClose = cl;
        mtm += p.sh * p.lastClose;
      }
      const eq = cash + mtm;
      if (!Number.isFinite(cash) || !Number.isFinite(mtm) || !Number.isFinite(eq)) {
        throw new Error(`Portfolio reconciliation failed on ${d}: cash=${cash} mtm=${mtm}`);
      }
      const ew = mktProxy.ewIndex?.get(d);
      curve.push({ d, eq, cash, mtm, ew: finite(ew) ? ew : NaN, mktUp: priorRegime === true, regimeKnown: priorRegime !== null });
    }

    // Rebase equity & benchmark from INITIAL CAPITAL strictly before first fill (idle cash included)
    const eq0 = capital;
    const ew0 = curve.find(c => finite(c.ew))?.ew || 1;
    for (const pt of curve) {
      pt.eqIdx = (pt.eq / eq0) * 100;
      pt.ewIdx = finite(pt.ew) ? (pt.ew / ew0) * 100 : NaN;
    }

    // Open position unrealized P&L tracked separately from closed fills!
    const openPositions = [...pos.entries()].map(([sym, p]) => {
      const mktVal = p.sh * p.lastClose;
      const unrealPnl = mktVal - (p.grossBuy + p.buyFee);
      return {
        sym, d_in: p.d_in, d_out: p.d_out, sh: p.sh,
        entry: round2(p.entry), initialStop: round2(p.initialStop), markPx: round2(p.lastClose),
        unrealizedPnl: round2(unrealPnl),
        unrealizedPct: round2((unrealPnl / Math.max(1, p.grossBuy + p.buyFee)) * 100),
      };
    });
    const unrealizedPnl = openPositions.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);

    const eqVals = curve.map(c => c.eq);
    let peak = capital, peakIdx = 0, maxDD = 0, maxRecDays = 0;
    const rets = [];
    for (let i = 0; i < eqVals.length; i++) {
      if (eqVals[i] >= peak) {
        if (i - peakIdx > 1) maxRecDays = Math.max(maxRecDays, i - peakIdx);
        peak = eqVals[i];
        peakIdx = i;
      } else {
        const dd = peak > 0 ? (eqVals[i] / peak - 1) * 100 : 0;
        if (dd < maxDD) maxDD = dd;
      }
      if (i > 0 && eqVals[i - 1] > 0) rets.push(eqVals[i] / eqVals[i - 1] - 1);
    }
    if (eqVals.length && eqVals.at(-1) < peak) maxRecDays = Math.max(maxRecDays, eqVals.length - 1 - peakIdx);
    const nDays = curve.length;
    const isSubYear = nDays < 252;
    const yrs = Math.max(1 / 252, nDays / 252);
    const finalVal = eqVals.at(-1) ?? capital;
    const periodRetPct = eq0 > 0 ? (finalVal / eq0 - 1) * 100 : 0;
    const cagr = !isSubYear && eqVals.length >= 2 && eq0 > 0 && finalVal > 0 ? (Math.pow(finalVal / eq0, 1 / yrs) - 1) * 100 : NaN;
    const benchLast = curve.at(-1)?.ewIdx;
    const benchRetPct = finite(benchLast) ? benchLast - 100 : NaN;
    const sd = stdev(rets);
    const sharpe = finite(sd) && sd > 0 ? (mean(rets) / sd) * Math.sqrt(252) : 0;

    // Closed-fill statistics (NEVER inferred from raw trades!)
    const closedWins = fills.filter(f => f.netPnl > 0);
    const closedLosses = fills.filter(f => f.netPnl <= 0);
    const winPct = fills.length ? (closedWins.length / fills.length) * 100 : NaN;
    const grossWinRs = closedWins.reduce((s, f) => s + f.netPnl, 0);
    const grossLossRs = Math.abs(closedLosses.reduce((s, f) => s + f.netPnl, 0));
    const pf = grossLossRs > 0 ? grossWinRs / grossLossRs : (grossWinRs > 0 ? Infinity : NaN);
    const rVals = fills.map(f => f.netR).filter(finite);
    const expR = rVals.length ? mean(rVals) : NaN;
    const top5WinsRs = closedWins.map(f => f.netPnl).sort((a, b) => b - a).slice(0, 5).reduce((s, v) => s + v, 0);
    const top5WinSharePct = grossWinRs > 0 ? (top5WinsRs / grossWinRs) * 100 : NaN;
    const avgEq = eqVals.length ? mean(eqVals) : capital;
    const turnoverAnn = avgEq > 0 ? ((totalBuyNotional + totalSellNotional) / 2 / avgEq) / yrs : 0;

    return {
      curve,
      fills,
      openPositions,
      capacityRejections,
      metrics: {
        initialCapital: capital,
        finalVal,
        finalEq: finalVal, // alias fixing legacy finalVal vs finalEq mismatch
        totalRet: periodRetPct,
        periodRetPct,
        benchRetPct,
        excessRetPct: finite(benchRetPct) ? periodRetPct - benchRetPct : NaN,
        startDate: curve[0]?.d || '',
        endDate: curve.at(-1)?.d || '',
        days: nDays,
        isSubYear,
        annualizedSuppressed: isSubYear,
        cagr,
        maxDD,
        maxRecDays,
        sharpe,
        trades: executed.length,
        closedTrades: fills.length,
        openCount: openPositions.length,
        winPct,
        expectancyR: expR,
        profitFactor: pf,
        medianWinPct: closedWins.length ? median(closedWins.map(f => f.netPct)) : NaN,
        medianLossPct: closedLosses.length ? median(closedLosses.map(f => f.netPct)) : NaN,
        top5WinSharePct,
        realizedPnl: round2(realizedPnl),
        unrealizedPnl: round2(unrealizedPnl),
        totalFees: round2(totalFees),
        turnoverAnn: round2(turnoverAnn),
        skippedRegime,
        skippedUnknownRegime,
        skippedSector,
        skippedSlot,
        skippedCash,
        skippedAvgNet: skippedRegime ? skippedNet / skippedRegime : NaN,
      },
    };
  }

  /* ---------- Loss Breakdown & Paired Early-Fail VCP Experiment ---------- */
  function buildLossBreakdown(trades) {
    const byKey = (fn) => {
      const m = new Map();
      for (const t of (trades || [])) {
        if (t.open) continue;
        const k = fn(t) || 'Other';
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(t);
      }
      return [...m.entries()].map(([label, arr]) => ({
        label,
        n: arr.length,
        losses: arr.filter(x => x.net <= 0).length,
        avgNet: round2(mean(arr.map(x => x.net))),
        avgR: round2(mean(arr.map(x => x.R))),
        worstNet: round2(Math.min(...arr.map(x => x.net))),
      })).sort((a, b) => (a.avgNet ?? 0) - (b.avgNet ?? 0));
    };
    return {
      byReason: byKey(t => t.reason),
      byRegime: byKey(t => t.mkt_known === false ? 'Unknown' : (t.mkt_up ? 'Risk-ON' : 'CASH')),
      byEntryGap: byKey(t => {
        const g = t.entryGapPct;
        if (!finite(g)) return 'Unknown';
        if (g <= 0) return '≤ 0% gap';
        if (g <= 1.5) return '0–1.5% gap';
        if (g <= 3.0) return '1.5–3.0% gap';
        return '> 3.0% gap';
      }),
      anomalyCount: (trades || []).filter(t => t.anomalyFlag).length,
      collisionCount: (trades || []).filter(t => t.collision).length,
    };
  }

  function compareEarlyFailVcp(featMap, minStart = 200) {
    const vcpStrat = STRATS.find(s => s.key === 'vcp');
    if (!vcpStrat) return null;
    const ctrlTrades = [];
    const chalTrades = [];
    let earlyExits = 0, recoveredTo3R = 0, tailLossesAvoided = 0, deltaRSum = 0;
    const pairs = [];
    for (const [sym, f] of featMap) {
      const cList = runSymbolStrategy(sym, f, vcpStrat, 'rr3_40', minStart);
      for (const ct of cList) {
        if (ct.open) continue;
        // Exact same entry & initial stop fed into challenger exit rr3_ef3
        const chRes = followExit(f, ct.i_in, ct.initialStop, 'rr3_ef3', { pivot: ct.pivot });
        const avgTurnInr = finite(ct.val_cr) && ct.val_cr > 0 ? ct.val_cr * 1e7 : 1e8;
        const cost1 = DEFAULT_CM ? DEFAULT_CM.roundTripBps(100000, avgTurnInr) / 1e4 : COST;
        const chGross = chRes.px / ct.entry - 1;
        const rDist = ct.entry - ct.initialStop;
        const chR = rDist > 0 ? ((chGross - cost1) * ct.entry) / rDist : 0;
        const dR = chR - ct.R;
        deltaRSum += dR;
        if (chRes.reason === 'Early Fail 3D') {
          earlyExits++;
          if (ct.reason === '3R Target') recoveredTo3R++;
          if (ct.R <= -0.8 && chR > ct.R) tailLossesAvoided++;
        }
        ctrlTrades.push(ct);
        chalTrades.push({ ...ct, d_out: f.d[chRes.j], exitPx: chRes.px, reason: chRes.reason, net: (chGross - cost1) * 100, R: chR });
        pairs.push({ sym, d_in: ct.d_in, ctrlR: round2(ct.R), chalR: round2(chR), deltaR: round2(dR), chalReason: chRes.reason });
      }
    }
    return {
      nPairs: pairs.length,
      earlyExits,
      recoveredTo3R,
      tailLossesAvoided,
      avgDeltaR: pairs.length ? round2(deltaRSum / pairs.length) : null,
      ctrlAvgR: ctrlTrades.length ? round2(mean(ctrlTrades.map(x => x.R))) : null,
      chalAvgR: chalTrades.length ? round2(mean(chalTrades.map(x => x.R))) : null,
      autoPromotion: false,
      evaluatorVersion: 't1-exp-eval-v2',
      status: 'Insufficient evidence',
      statusNote: pairs.length >= 100
        ? 'Sample count met; requires dated walk-forward windows, adjusted CI, 2x costs, and shadow check via alpha/experiments/run_experiments.py before review.'
        : 'Below minimum sample (100 pairs) and missing full gate evaluation.',
    };
  }

  /* ---------- Stock Profile Breakdown (5 dimensions from swing_live.py) ---------- */
  function stockProfile(trades, mcData, sectorOf) {
    if (!trades.length) return [];
    const bucket = (name, labelFn, minN = 3) => {
      const m = new Map();
      for (const t of trades) {
        const k = labelFn(t);
        if (!k) continue;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(t);
      }
      const rows = [...m.entries()].filter(([, arr]) => arr.length >= minN).map(([label, arr]) => ({
        label,
        n: arr.length,
        winPct: (arr.filter(x => x.net > 0).length / arr.length) * 100,
        avgNet: mean(arr.map(x => x.net)),
        avgR: mean(arr.map(x => x.R)),
      })).sort((a, b) => b.avgNet - a.avgNet);
      return { name, rows };
    };
    const minN = trades.length >= 120 ? 10 : Math.max(2, Math.floor(trades.length / 20));
    return [
      bucket('Sector', t => sectorOf ? sectorOf(t.sym) : '', minN),
      bucket('Company size', t => {
        const c = mcData?.m?.[t.sym]?.[1];
        if (!finite(c) || c <= 0) return 'Unmapped';
        if (c >= 50000) return 'Large (≥₹50k cr)';
        if (c >= 15000) return 'Mid (₹15k–50k cr)';
        return 'Small (<₹15k cr)';
      }, minN),
      bucket('Liquidity (50D avg)', t => {
        if (!finite(t.val_cr)) return null;
        if (t.val_cr >= 100) return '≥ ₹100 cr/day';
        if (t.val_cr >= 30) return '₹30–100 cr';
        if (t.val_cr >= 10) return '₹10–30 cr';
        return '< ₹10 cr';
      }, minN),
      bucket('Base width (risk %)', t => {
        if (t.risk < 6) return '< 6%';
        if (t.risk < 9) return '6–9%';
        if (t.risk < 13) return '9–13%';
        return '≥ 13%';
      }, minN),
      bucket('3M RS vs market', t => {
        if (t.rs63 >= 30) return '≥ +30 pp';
        if (t.rs63 >= 15) return '+15 to +30 pp';
        if (t.rs63 >= 0) return '0 to +15 pp';
        return '< 0 pp';
      }, minN),
    ].filter(b => b.rows.length > 0);
  }

  /* ---------- Full Swing Lab Suite Run ---------- */
  function runFullLab(seriesBySym, mcData, sectorOf, opts = {}) {
    const syms = Object.keys(seriesBySym || {}).filter(s => Array.isArray(seriesBySym[s]) && seriesBySym[s].length >= 80);
    const maxSyms = opts.maxSyms || 350;
    const picked = syms.length > maxSyms
      ? syms.sort((a, b) => (seriesBySym[b].length - seriesBySym[a].length) || ((mcData?.m?.[b]?.[1] || 0) - (mcData?.m?.[a]?.[1] || 0))).slice(0, maxSyms)
      : syms;
    const subMap = {};
    for (const s of picked) subMap[s] = seriesBySym[s];

    const mktProxy = buildMarketProxy(subMap);
    const featMap = new Map();
    for (const s of picked) featMap.set(s, computeFeatures(subMap[s], mktProxy));

    const exitKeys = opts.exits || ['rr3_ef3', 'rr3_be40', 'rr3_40', 'rr2_20', 'trail3', 'ema20', 'time10', 'mr5'];
    const allDates = mktProxy.dates;
    const splitIdx = Math.floor(allDates.length * 0.67);
    const cutDate = allDates[splitIdx] || '2024-07-01';

    const leaderboard = [];
    const tradesByCombo = new Map();
    let totalTrades = 0;

    for (const st of STRATS) {
      for (const ek of exitKeys) {
        if (EXITS[ek]?.mrOnly && st.kind !== 'mr') continue;
        const ts = [];
        for (const [sym, f] of featMap) {
          ts.push(...runSymbolStrategy(sym, f, st, ek, opts.minStart || 200));
        }
        totalTrades += ts.length;
        tradesByCombo.set(`${st.key}|${ek}`, ts);
        if (ts.length < (opts.minTrades || 3)) continue;

        const closedTs = ts.filter(t => !t.open);
        const isTrades = closedTs.filter(t => t.d_in < cutDate);
        const oosTrades = closedTs.filter(t => t.d_in >= cutDate);
        const distinctDates = new Set(closedTs.map(t => t.d_in)).size;
        const yearsMap = new Map();
        const excesses = [];
        for (const t of closedTs) {
          const yr = t.d_in.slice(0, 4);
          if (!yearsMap.has(yr)) yearsMap.set(yr, []);
          yearsMap.get(yr).push(t.net);
          const ewIn = mktProxy.ewIndex.get(t.d_in);
          const ewOut = mktProxy.ewIndex.get(t.d_out);
          const bench = finite(ewIn) && finite(ewOut) && ewIn > 0 ? (ewOut / ewIn - 1) * 100 : 0;
          excesses.push(t.net - bench); // net-of-cost excess, NEVER gross!
        }
        const years = [...yearsMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([y, arr]) => ({ y, avg: mean(arr), n: arr.length }));
        const yrsPos = years.filter(x => x.avg > 0).length;
        const isNet = isTrades.length ? mean(isTrades.map(t => t.net)) : NaN;
        const oosNet = oosTrades.length ? mean(oosTrades.map(t => t.net)) : NaN;
        const oosNet2x = oosTrades.length ? mean(oosTrades.map(t => t.net2x)) : NaN;
        const avgExcess = excesses.length ? mean(excesses) : NaN;
        const hasAdequateSample = isTrades.length >= 20 && oosTrades.length >= 20 && distinctDates >= 20;
        const working = hasAdequateSample && finite(isNet) && finite(oosNet) && oosNet > 0 && oosNet2x > 0 && avgExcess > 0;
        const validationStatus = working
          ? 'Shadow test'
          : (oosTrades.length >= 20 && finite(oosNet) && oosNet <= 0 ? 'Rejected' : 'Insufficient evidence');
        leaderboard.push({
          key: `${st.key}|${ek}`,
          stratKey: st.key,
          stratName: st.name,
          kind: st.kind,
          exitKey: ek,
          exitName: EXITS[ek].name,
          n: ts.length,
          closedCount: closedTs.length,
          openCount: ts.length - closedTs.length,
          distinctDates,
          isCount: isTrades.length,
          oosCount: oosTrades.length,
          winPct: closedTs.length ? (closedTs.filter(t => t.net > 0).length / closedTs.length) * 100 : NaN,
          net: closedTs.length ? mean(closedTs.map(t => t.net)) : NaN,
          net2x: closedTs.length ? mean(closedTs.map(t => t.net2x)) : NaN,
          avgR: closedTs.length ? mean(closedTs.map(t => t.R)) : NaN,
          days: closedTs.length ? mean(closedTs.map(t => t.days)) : NaN,
          excess: avgExcess,
          isNet,
          oosNet,
          oosNet2x,
          anomalyCount: ts.filter(t => t.anomalyFlag).length,
          collisionCount: ts.filter(t => t.collision).length,
          yrsPos,
          yrsTotal: years.length,
          years,
          working,
          validationStatus,
        });
      }
    }
    leaderboard.sort((a, b) => (Number(b.working) - Number(a.working)) || ((finite(b.excess) ? b.excess : -1e9) - (finite(a.excess) ? a.excess : -1e9)) || ((finite(b.net) ? b.net : -1e9) - (finite(a.net) ? a.net : -1e9)));

    // VCP Forming-pattern Radar
    const forming = [], signals = [], openTrades = [], closedTrades = [];
    for (const [sym, f] of featMap) {
      const st = vcpState(f);
      if (st.state === 'FORMING') forming.push({ sym, sector: sectorOf ? sectorOf(sym) : '', ...st });
      else if (st.state === 'SIGNAL') signals.push({ sym, sector: sectorOf ? sectorOf(sym) : '', ...st });
    }
    forming.sort((a, b) => a.dist_pct - b.dist_pct);
    signals.sort((a, b) => b.rs63 - a.rs63);

    const candKey = 'vcp|rr3_40';
    const candTrades = tradesByCombo.get(candKey) || [];
    const candFiltered = candTrades.filter(t => t.mkt_up);
    const lastDate = allDates.at(-1) || '';
    const allOpenSet = new Set();
    for (const t of candTrades) {
      if (t.open && t.d_in <= lastDate) allOpenSet.add(t.sym);
    }
    for (const t of candFiltered) {
      if (t.open && t.d_in <= lastDate) openTrades.push(t);
      else if (!t.open && t.d_out && t.d_out <= lastDate) closedTrades.push(t);
    }
    openTrades.sort((a, b) => b.d_in.localeCompare(a.d_in));
    closedTrades.sort((a, b) => b.d_out.localeCompare(a.d_out) || b.d_in.localeCompare(a.d_in));

    const profileTrades = candFiltered.length >= 10 ? candFiltered : (tradesByCombo.get(leaderboard[0]?.key) || []);
    const bySym = new Map();
    for (const t of profileTrades) {
      if (!bySym.has(t.sym)) bySym.set(t.sym, []);
      bySym.get(t.sym).push(t);
    }
    const bestStocks = [...bySym.entries()]
      .filter(([, arr]) => arr.length >= (profileTrades.length > 60 ? 3 : 1))
      .map(([sym, arr]) => ({ sym, n: arr.length, avg: mean(arr.map(t => t.net)), win: (arr.filter(t => t.net > 0).length / arr.length) * 100 }))
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 30);

    const simCombo = tradesByCombo.get(candKey)?.length ? candKey : (leaderboard[0]?.key || candKey);
    const simTrades = tradesByCombo.get(simCombo) || [];
    const portFiltered = simulatePortfolio(simTrades, featMap, mktProxy, { k: 10, useRegime: true, riskPct: 0.75, maxPerSector: 3, sectorOf, costMultiplier: 1.0 });
    const portUnfiltered = simulatePortfolio(simTrades, featMap, mktProxy, { k: 10, useRegime: false, riskPct: 0.75, maxPerSector: 3, sectorOf, costMultiplier: 1.0 });
    const simOpenSyms = (portFiltered.openPositions || []).map(p => p.sym);

    const profiles = stockProfile(profileTrades, mcData, sectorOf);
    const mktUpLast = mktProxy.mktUp.get(lastDate);
    const earlyFailComparison = compareEarlyFailVcp(featMap, opts.minStart || 200);
    const lossBreakdown = buildLossBreakdown(simTrades);
    const funnel = {
      universe: picked.length,
      forming: forming.length,
      triggered: signals.length,
      rawComboTotal: simTrades.length,
      rawClosed: simTrades.filter(t => !t.open).length,
      rawOpen: simTrades.filter(t => t.open).length,
      blockedRegime: portFiltered.metrics?.skippedRegime ?? 0,
      blockedSector: portFiltered.metrics?.skippedSector ?? 0,
      blockedSlotOrCash: (portFiltered.metrics?.skippedSlot ?? 0) + (portFiltered.metrics?.skippedCash ?? 0),
      filled: portFiltered.metrics?.trades ?? 0,
      closedFills: portFiltered.metrics?.closedTrades ?? 0,
      openFills: portFiltered.metrics?.openCount ?? 0,
    };

    return {
      symbolsScanned: picked.length,
      totalStrategies: STRATS.length,
      totalTrades,
      workingCount: leaderboard.filter(r => r.working).length,
      costPct: COST * 100,
      cutDate,
      lastDate,
      mktUpNow: mktUpLast === true,
      mktUpKnown: mktUpLast === true || mktUpLast === false,
      simOpenCount: simOpenSyms.length,
      simOpenSyms,
      allOpenSyms: [...allOpenSet],
      leaderboard,
      forming,
      signals,
      openTrades,
      closedTrades,
      bestStocks,
      profiles,
      simCombo,
      portFiltered,
      portUnfiltered,
      funnel,
      lossBreakdown,
      earlyFailComparison,
      featMap,
      mktProxy,
      tradesByCombo,
    };
  }

  function tradesForSymbol(sym, bars, stratKey, exitKey = 'rr3_40', mktProxy = null) {
    const strat = STRATS.find(s => s.key === stratKey) || STRATS[0];
    const f = computeFeatures(bars, mktProxy);
    return { features: f, trades: runSymbolStrategy(sym, f, strat, exitKey, 60) };
  }

  return {
    COST, STRATS, EXITS,
    POLICY_ID: LabCosts?.DEFAULT_POLICY_ID || 'EXEC_3PCT_V1',
    deliveryCostFrac, buildMarketProxy, computeFeatures,
    runSymbolStrategy, followExit, vcpState,
    simulatePortfolio, buildLossBreakdown, compareEarlyFailVcp,
    stockProfile, runFullLab, tradesForSymbol,
  };
});
