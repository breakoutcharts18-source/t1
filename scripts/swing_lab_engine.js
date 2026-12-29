/* Breakout Charts T1 — Market Lab Swing Lab Engine (23 Long-Only CNC Strategies)
 * Ported faithfully from heysanjeevv/market-lab (MIT License: lab/swing.py, swing_live.py, swing_pf.py, swing_an.py).
 * Pure zero-dependency JS (UMD — works in Node tests & browser via window.BCSwingLab).
 * Note: Uses active universe equal-weight proxy when official Nifty 50 daily bars are not loaded.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCSwingLab = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const mean = arr => {
    let s = 0, n = 0;
    for (const v of arr) if (finite(v)) { s += v; n++; }
    return n ? s / n : NaN;
  };
  const stdev = arr => {
    const vals = arr.filter(finite);
    if (vals.length < 2) return NaN;
    const mu = mean(vals);
    let s = 0;
    for (const v of vals) s += (v - mu) * (v - mu);
    return Math.sqrt(s / (vals.length - 1));
  };

  /* ---------- Exact Indian Delivery Cost Model (lab/swing.py) ---------- */
  function deliveryCostFrac(notional = 100000) {
    const brok = 0; // Zero delivery brokerage model in Market Lab
    const stt = 0.002;
    const stamp = 0.00015;
    const txn = 2 * 0.0000297;
    const sebi = 2 * 0.000001;
    const dp = 15.93 / Math.max(1, notional); // ₹15.93 already includes 18% GST
    const slip = 0.001;
    const gst = 0.18 * (brok + txn + sebi);
    return brok + stt + stamp + txn + sebi + dp + gst + slip; // ~0.003399 (~0.340%)
  }
  const COST = deliveryCostFrac(100000);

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
    for (let i = 0; i < dates.length; i++) {
      mktUp.set(dates[i], finite(sma200[i]) ? closes[i] > sma200[i] : true);
      mktRoc63.set(dates[i], roc63[i]);
      ewIndex.set(dates[i], closes[i]);
    }
    return { dates, closes, sma200, roc63, mktUp, mktRoc63, ewIndex };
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
      mktUp[i] = mktProxy?.mktUp?.get(d[i]) === false ? 0 : 1;
      uptrend[i] = finite(sma200[i]) && finite(sma50[i]) && c[i] > sma200[i] && sma50[i] > sma200[i] && ema20[i] > sma50[i] ? 1 : 0;
      sma200Rising[i] = !finite(sma200[i]) || i < 220 || !finite(sma200[i - 20]) || sma200[i] >= sma200[i - 20] ? 1 : 0;
      clv[i] = rng[i] > 1e-9 ? (c[i] - l[i]) / rng[i] : 0.5;
      nr7[i] = finite(nr7Min[i]) && rng[i] <= nr7Min[i] ? 1 : 0;
      if (i >= 1) {
        inside[i] = h[i] < h[i - 1] && l[i] > l[i - 1] ? 1 : 0;
        bullEngulf[i] = c[i] > o[i] && c[i - 1] < o[i - 1] && c[i] >= o[i - 1] && o[i] <= c[i - 1] ? 1 : 0;
      }
      const body = Math.abs(c[i] - o[i]);
      hammer[i] = (Math.min(o[i], c[i]) - l[i]) >= 2 * body && (h[i] - Math.max(o[i], c[i])) <= 0.3 * Math.max(rng[i], 1e-9) ? 1 : 0;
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
    { key: 'vcp', name: 'VCP tightening break', kind: 'trend', desc: '10D range < 3.5×ATR & ≤8%, ≥92% of 52W hi, vol > 1.3× avg, breaks HH10 (CLV≥0.55, ≤+5% ext, rising 200DMA) · Stop: LL10 − 0.3×ATR',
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
    rr3_be40: { key: 'rr3_be40', name: '3R / 40D + BE@1.5R', maxd: 40, rr: 3, beAtR: 1.5 },
    rr3_40: { key: 'rr3_40', name: '3R or 40 days', maxd: 40, rr: 3 },
    rr2_20: { key: 'rr2_20', name: '2R or 20 days', maxd: 20, rr: 2 },
    trail3: { key: 'trail3', name: '3-ATR trailing stop', maxd: 120, trail: 3 },
    ema20: { key: 'ema20', name: 'Close under 20 EMA', maxd: 120, ema20: true },
    time5: { key: 'time5', name: '5 days', maxd: 5 },
    time10: { key: 'time10', name: '10 days', maxd: 10 },
    mr5: { key: 'mr5', name: 'Close above 5 SMA', maxd: 10, mr5: true, mrOnly: true },
  };

  function followExit(f, ie, stop, exitKey) {
    const mode = EXITS[exitKey] || EXITS.rr3_40;
    const e = f.o[ie];
    const r = e - stop;
    let st = stop;
    const tgt = mode.rr ? e + mode.rr * r : null;
    let peak = e;
    const lastIdx = Math.min(f.n - 1, ie + mode.maxd - 1);
    for (let j = ie; j <= lastIdx; j++) {
      if (j > ie && f.o[j] <= st) return { j, px: f.o[j], reason: st > stop ? 'BE/Trail' : 'Gap' };
      if (f.l[j] <= st) return { j, px: st, reason: st > stop ? 'BE/Trail' : 'Stop' };
      if (tgt !== null && f.h[j] >= tgt) return { j, px: j > ie ? Math.max(tgt, f.o[j]) : tgt, reason: mode.rr + 'R Target' };
      if (mode.mr5 && f.c[j] > f.sma5[j]) return { j, px: f.c[j], reason: 'SMA5' };
      if (mode.ema20 && j > ie && f.c[j] < f.ema20[j]) return { j, px: f.c[j], reason: 'EMA20' };
      if (f.h[j] > peak) peak = f.h[j];
      if (mode.beAtR && peak >= e + mode.beAtR * r) st = Math.max(st, e * (1 + COST));
      if (mode.trail) {
        if (peak >= e + r) st = Math.max(st, e);
        st = Math.max(st, peak - mode.trail * f.atr[j]);
      }
    }
    return { j: lastIdx, px: f.c[lastIdx], reason: mode.maxd + 'D Time', open: lastIdx === f.n - 1 && (ie + mode.maxd - 1) >= f.n };
  }

  /* ---------- Backtest Single Symbol & Strategy ---------- */
  function runSymbolStrategy(sym, f, strat, exitKey, minStart = 200) {
    const trades = [];
    let busy = -1;
    const start = Math.min(minStart, Math.max(60, Math.floor(f.n * 0.25)));
    if (f.n < start + 10) return trades;
    for (let i = start; i < f.n - 1; i++) {
      const ie = i + 1;
      if (ie <= busy) continue;
      const sig = strat.fn(f, i);
      if (!sig.ok || !finite(sig.stop)) continue;
      const e = f.o[ie];
      const r = e - sig.stop;
      // Reject wide stops (>12% risk) and morning chase gap-ups (>+3.5% above pivot)
      if (!finite(e) || e <= 0 || r <= 0 || r / e > 0.12) continue;
      if (finite(sig.pivot) && sig.pivot > 0 && e > sig.pivot * 1.035) continue;
      // Split/anomaly guard: skip >35% single-bar moves near entry
      let bad = false;
      for (let k = Math.max(0, i - 5); k <= ie; k++) if (Math.abs(f.chg[k]) > 35) { bad = true; break; }
      if (bad) continue;
      const { j, px, reason, open: isOpen } = followExit(f, ie, sig.stop, exitKey);
      for (let k = ie; k <= j; k++) if (Math.abs(f.chg[k]) > 35) { bad = true; break; }
      if (bad) continue;
      const gross = px / e - 1;
      const net = (gross - COST) * 100;
      const R = ((gross - COST) * e) / r;
      const valCr = finite(f.vavg[i]) ? (f.c[i] * f.vavg[i]) / 1e7 : NaN;
      trades.push({
        sym,
        strat: strat.key,
        stratName: strat.name,
        exit: exitKey,
        d_sig: f.d[i],
        d_in: f.d[ie],
        d_out: f.d[j],
        i_in: ie,
        i_out: j,
        days: j - ie + 1,
        entry: e,
        stop: sig.stop,
        target: EXITS[exitKey]?.rr ? e + EXITS[exitKey].rr * r : null,
        exitPx: px,
        reason,
        gross: gross * 100,
        net,
        R,
        risk: (r / e) * 100,
        mkt_up: f.mktUp[i] === 1,
        rs63: finite(f.rs63[i]) ? f.rs63[i] : 0,
        roc126: finite(f.roc126[i]) ? f.roc126[i] : 0,
        val_cr: valCr,
        open: !!isOpen,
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

  /* ---------- Portfolio Simulation (swing_pf.py + risk-based sizing & sector cap) ---------- */
  function simulatePortfolio(trades, featMap, mktProxy, { k = 10, capital = 1000000, useRegime = true, riskPct = 0.75, maxPerSector = 3, sectorOf = null } = {}) {
    const byDay = new Map();
    const riskScore = t => (finite(t.rs63) ? t.rs63 : 0) / Math.max(4, finite(t.risk) && t.risk > 0 ? t.risk : 8);
    const sorted = [...trades].sort((a, b) => a.d_in.localeCompare(b.d_in) || (riskScore(b) - riskScore(a)));
    for (const t of sorted) {
      if (!byDay.has(t.d_in)) byDay.set(t.d_in, []);
      byDay.get(t.d_in).push(t);
    }
    const allDates = mktProxy.dates || [];
    if (!allDates.length) return { curve: [], metrics: null };
    const firstTrade = sorted[0]?.d_in || allDates[0];
    const startIdx = Math.max(0, allDates.findIndex(d => d >= firstTrade));
    const closeLookup = new Map();
    const openLookup = new Map();
    for (const [sym, f] of featMap) {
      const m = new Map();
      for (let i = 0; i < f.n; i++) m.set(f.d[i], [f.o[i], f.c[i]]);
      closeLookup.set(sym, m);
      openLookup.set(sym, m);
    }

    let cash = capital;
    const pos = new Map(); // sym -> {sh, entry, d_out, gross, sector}
    const curve = [];
    const executed = [];
    let skippedRegime = 0, skippedNet = 0, skippedSector = 0;

    for (let di = startIdx; di < allDates.length; di++) {
      const d = allDates[di];
      // Exits first
      for (const [sym, p] of [...pos.entries()]) {
        if (p.d_out < d) {
          const px = p.entry * (1 + p.gross / 100);
          cash += p.sh * px - p.sh * p.entry * COST;
          pos.delete(sym);
        }
      }
      const mktUp = mktProxy.mktUp?.get(d) !== false;
      const cands = byDay.get(d) || [];
      if (cands.length) {
        if (!useRegime || mktUp) {
          let val = cash;
          for (const [sym, p] of pos) val += p.sh * (openLookup.get(sym)?.get(d)?.[0] ?? p.entry);
          for (const t of cands) {
            if (pos.size >= k) break;
            if (pos.has(t.sym)) continue;
            const sec = typeof sectorOf === 'function' ? (sectorOf(t.sym) || '') : '';
            if (sec && maxPerSector > 0) {
              let secCount = 0;
              for (const p of pos.values()) if (p.sector === sec) secCount++;
              if (secCount >= maxPerSector) { skippedSector++; continue; }
            }
            const e = openLookup.get(t.sym)?.get(d)?.[0] ?? t.entry;
            if (!finite(e) || e <= 0) continue;
            const riskFrac = finite(t.risk) && t.risk > 0 ? t.risk / 100 : 0.08;
            const riskCapAlloc = riskPct > 0 ? (val * (riskPct / 100)) / riskFrac : (val / k);
            const alloc = Math.min(val / k, riskCapAlloc, cash);
            const sh = Math.floor(alloc / e);
            if (sh <= 0) continue;
            cash -= sh * e;
            pos.set(t.sym, { sh, entry: e, d_out: t.d_out, gross: t.gross, sector: sec });
            executed.push(t);
          }
        } else {
          for (const t of cands) { skippedRegime++; skippedNet += t.net; }
        }
      }
      let mtm = cash;
      for (const [sym, p] of pos) mtm += p.sh * (closeLookup.get(sym)?.get(d)?.[1] ?? p.entry);
      const ew = mktProxy.ewIndex?.get(d);
      curve.push({ d, eq: mtm, ew: finite(ew) ? ew : NaN, mktUp });
    }

    // Rebase curves to 100
    const eq0 = curve[0]?.eq || capital;
    const ew0 = curve.find(c => finite(c.ew))?.ew || 1;
    for (const pt of curve) {
      pt.eqIdx = (pt.eq / eq0) * 100;
      pt.ewIdx = finite(pt.ew) ? (pt.ew / ew0) * 100 : NaN;
    }

    const eqVals = curve.map(c => c.eq);
    let peak = -Infinity, maxDD = 0;
    const rets = [];
    for (let i = 0; i < eqVals.length; i++) {
      if (eqVals[i] > peak) peak = eqVals[i];
      const dd = peak > 0 ? (eqVals[i] / peak - 1) * 100 : 0;
      if (dd < maxDD) maxDD = dd;
      if (i > 0 && eqVals[i - 1] > 0) rets.push(eqVals[i] / eqVals[i - 1] - 1);
    }
    const yrs = Math.max(0.05, (Date.parse(curve.at(-1)?.d || '') - Date.parse(curve[0]?.d || '')) / (365.25 * 86400000));
    const cagr = eqVals.length >= 2 && eq0 > 0 ? (Math.pow(eqVals.at(-1) / eq0, 1 / yrs) - 1) * 100 : 0;
    const sd = stdev(rets);
    const sharpe = finite(sd) && sd > 0 ? (mean(rets) / sd) * Math.sqrt(252) : 0;

    return {
      curve,
      openPositions: [...pos.entries()].map(([sym, p]) => ({ sym, entry: p.entry, d_out: p.d_out })),
      metrics: {
        trades: executed.length,
        finalVal: eqVals.at(-1) || capital,
        totalRet: (eqVals.at(-1) / eq0 - 1) * 100,
        cagr,
        maxDD,
        sharpe,
        skippedRegime,
        skippedSector,
        skippedAvgNet: skippedRegime ? skippedNet / skippedRegime : NaN,
      },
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
    // Prefer largest/most liquid subset if universe is huge so browser stays instant
    const picked = syms.length > maxSyms
      ? syms.sort((a, b) => (seriesBySym[b].length - seriesBySym[a].length) || ((mcData?.m?.[b]?.[1] || 0) - (mcData?.m?.[a]?.[1] || 0))).slice(0, maxSyms)
      : syms;
    const subMap = {};
    for (const s of picked) subMap[s] = seriesBySym[s];

    const mktProxy = buildMarketProxy(subMap);
    const featMap = new Map();
    for (const s of picked) featMap.set(s, computeFeatures(subMap[s], mktProxy));

    // Default fast exit suite covering all Market Lab exit styles + breakeven-protected 3R
    const exitKeys = opts.exits || ['rr3_be40', 'rr3_40', 'rr2_20', 'trail3', 'ema20', 'time10', 'mr5'];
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

        const isTrades = ts.filter(t => t.d_in < cutDate);
        const oosTrades = ts.filter(t => t.d_in >= cutDate);
        const yearsMap = new Map();
        const excesses = [];
        for (const t of ts) {
          const yr = t.d_in.slice(0, 4);
          if (!yearsMap.has(yr)) yearsMap.set(yr, []);
          yearsMap.get(yr).push(t.net);
          const ewIn = mktProxy.ewIndex.get(t.d_in);
          const ewOut = mktProxy.ewIndex.get(t.d_out);
          const bench = finite(ewIn) && finite(ewOut) && ewIn > 0 ? (ewOut / ewIn - 1) * 100 : 0;
          excesses.push(t.gross - bench);
        }
        const years = [...yearsMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([y, arr]) => ({ y, avg: mean(arr), n: arr.length }));
        const yrsPos = years.filter(x => x.avg > 0).length;
        leaderboard.push({
          key: `${st.key}|${ek}`,
          stratKey: st.key,
          stratName: st.name,
          kind: st.kind,
          exitKey: ek,
          exitName: EXITS[ek].name,
          n: ts.length,
          winPct: (ts.filter(t => t.net > 0).length / ts.length) * 100,
          net: mean(ts.map(t => t.net)),
          avgR: mean(ts.map(t => t.R)),
          days: mean(ts.map(t => t.days)),
          excess: mean(excesses),
          isNet: isTrades.length ? mean(isTrades.map(t => t.net)) : NaN,
          oosNet: oosTrades.length ? mean(oosTrades.map(t => t.net)) : NaN,
          yrsPos,
          yrsTotal: years.length,
          years,
          working: mean(excesses) >= 0.25 && oosTrades.length > 0 && mean(oosTrades.map(t => t.net)) > 0 && mean(ts.map(t => t.net)) > 0,
        });
      }
    }
    leaderboard.sort((a, b) => (b.excess - a.excess) || (b.net - a.net));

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

    // Best stocks for VCP (or top working combo if VCP has few trades on small/demo sets)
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
    const portFiltered = simulatePortfolio(simTrades, featMap, mktProxy, { k: 10, useRegime: true, riskPct: 0.75, maxPerSector: 3, sectorOf });
    const portUnfiltered = simulatePortfolio(simTrades, featMap, mktProxy, { k: 10, useRegime: false, riskPct: 0.75, maxPerSector: 3, sectorOf });
    const simOpenSyms = (portFiltered.openPositions || []).map(p => p.sym);

    const profiles = stockProfile(profileTrades, mcData, sectorOf);

    return {
      symbolsScanned: picked.length,
      totalStrategies: STRATS.length,
      totalTrades,
      workingCount: leaderboard.filter(r => r.working).length,
      costPct: COST * 100,
      cutDate,
      lastDate,
      mktUpNow: mktProxy.mktUp.get(lastDate) !== false,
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
    deliveryCostFrac, buildMarketProxy, computeFeatures,
    runSymbolStrategy, followExit, vcpState,
    simulatePortfolio, stockProfile, runFullLab, tradesForSymbol,
  };
});
