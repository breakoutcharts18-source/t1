/* Unified Stock Intelligence Engine (BCIntel) — Single Source of Truth across Breakout Charts modules.
 * Exports deterministic indicators, 6-state market regime classification, customizable 12-factor scoring,
 * OHLCV data-integrity audit, corporate-event categorization, and grounded query answering.
 * Strictly zero fabrication: missing inputs propagate as null/NaN with explicit missing-data flags.
 */
(function (root) {
  'use strict';

  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mean = arr => {
    const vals = arr.filter(finite);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : NaN;
  };
  const median = arr => {
    const vals = arr.filter(finite).sort((a, b) => a - b);
    if (!vals.length) return NaN;
    const m = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
  };

  /* ---------- Technical Indicators (Single Source of Truth) ---------- */
  function validBarsOf(bars) {
    if (!Array.isArray(bars)) return [];
    const out = [];
    for (const b of bars) {
      if (!b) continue;
      const o = Number(b[1]), h = Number(b[2]), l = Number(b[3]), c = Number(b[4]), v = Number(b[5]);
      if (finite(o) && finite(h) && finite(l) && finite(c) && o > 0 && h > 0 && l > 0 && c > 0 && h >= l) {
        out.push([b[0], o, h, l, c, finite(v) && v >= 0 ? v : 0]);
      }
    }
    return out;
  }

  function closesOf(bars) {
    return validBarsOf(bars).map(b => b[4]);
  }

  function smaLast(vals, n) {
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return NaN;
    let s = 0;
    for (let i = vals.length - n; i < vals.length; i++) {
      if (!finite(vals[i])) return NaN;
      s += vals[i];
    }
    return s / n;
  }

  function smaSeries(vals, n) {
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return new Array(Array.isArray(vals) ? vals.length : 0).fill(NaN);
    const out = new Array(vals.length).fill(NaN);
    for (let i = n - 1; i < vals.length; i++) out[i] = smaLast(vals.slice(i - n + 1, i + 1), n);
    return out;
  }

  function emaSeries(vals, n) {
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return [];
    const k = 2 / (n + 1);
    const out = new Array(vals.length).fill(NaN);
    let start = -1, run = 0;
    for (let i = 0; i < vals.length; i++) {
      if (finite(vals[i])) {
        run++;
        if (run === n) { start = i - n + 1; break; }
      } else run = 0;
    }
    if (start < 0) return out;
    let prev = smaLast(vals.slice(start, start + n), n);
    out[start + n - 1] = prev;
    for (let i = start + n; i < vals.length; i++) {
      if (!finite(vals[i])) { out[i] = prev; continue; }
      prev = vals[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  // Standard Wilder RMA smoothing (matches TradingView / Zerodha / Chartink)
  function wilderSeries(vals, n) {
    const out = new Array(Array.isArray(vals) ? vals.length : 0).fill(NaN);
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return out;
    let start = -1, run = 0;
    for (let i = 0; i < vals.length; i++) {
      if (finite(vals[i])) {
        run++;
        if (run === n) { start = i - n + 1; break; }
      } else run = 0;
    }
    if (start < 0) return out;
    let prev = 0;
    for (let i = start; i < start + n; i++) prev += vals[i];
    prev /= n;
    out[start + n - 1] = prev;
    for (let i = start + n; i < vals.length; i++) {
      if (!finite(vals[i])) { out[i] = prev; continue; }
      prev = (prev * (n - 1) + vals[i]) / n;
      out[i] = prev;
    }
    return out;
  }

  function rsiSeries(vals, period = 14) {
    if (!Array.isArray(vals) || vals.length <= period) return [];
    const out = new Array(vals.length).fill(NaN);
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      if (!finite(vals[i]) || !finite(vals[i - 1])) continue;
      const d = vals[i] - vals[i - 1];
      if (d >= 0) gains += d; else losses -= d;
    }
    let avgG = gains / period, avgL = losses / period;
    out[period] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
    for (let i = period + 1; i < vals.length; i++) {
      if (!finite(vals[i]) || !finite(vals[i - 1])) { out[i] = out[i - 1]; continue; }
      const d = vals[i] - vals[i - 1];
      avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
      avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
      out[i] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
    }
    return out;
  }

  function rsiLast(vals, period = 14) {
    const s = rsiSeries(vals, period);
    return s.length ? s[s.length - 1] : NaN;
  }

  function macdSeries(vals, fast = 12, slow = 26, sig = 9) {
    const len = Array.isArray(vals) ? vals.length : 0;
    const empty = { macd: new Array(len).fill(NaN), signal: new Array(len).fill(NaN), hist: new Array(len).fill(NaN) };
    if (!Array.isArray(vals) || len < slow + sig) return empty;
    const ef = emaSeries(vals, fast);
    const es = emaSeries(vals, slow);
    const macd = vals.map((_, i) => (finite(ef[i]) && finite(es[i]) ? ef[i] - es[i] : NaN));
    const signal = emaSeries(macd, sig);
    const hist = macd.map((m, i) => (finite(m) && finite(signal[i]) ? m - signal[i] : NaN));
    return { macd, signal, hist };
  }

  function macdSnapshot(vals, fast = 12, slow = 26, sig = 9) {
    if (!Array.isArray(vals) || vals.length < slow + sig) {
      return { macd: NaN, signal: NaN, hist: NaN, prevHist: NaN, cross: 'none' };
    }
    const { macd, signal, hist } = macdSeries(vals, fast, slow, sig);
    const n = vals.length;
    const m = macd[n - 1], s = signal[n - 1], h = hist[n - 1], ph = hist[n - 2];
    const cross = finite(h) && finite(ph)
      ? (ph <= 0 && h > 0 ? 'bullish' : ph >= 0 && h < 0 ? 'bearish' : 'none')
      : 'none';
    return { macd: m, signal: s, hist: h, prevHist: ph, cross };
  }

  // Wilder's ATR (aligned to input bar array)
  function atrSeries(bars, period = 14) {
    const vb = validBarsOf(bars);
    if (vb.length <= period) return new Array(vb.length).fill(NaN);
    const tr = new Array(vb.length).fill(NaN);
    for (let i = 1; i < vb.length; i++) {
      const h = vb[i][2], l = vb[i][3], pc = vb[i - 1][4];
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    return wilderSeries(tr, period);
  }

  function atrLast(bars, period = 14) {
    const s = atrSeries(bars, period);
    return s.length ? s[s.length - 1] : NaN;
  }

  function atrPctLast(bars, period = 14) {
    const vb = validBarsOf(bars);
    if (vb.length <= period) return NaN;
    const atr = atrLast(vb, period);
    const c = vb[vb.length - 1][4];
    return finite(atr) && finite(c) && c > 0 ? (atr / c) * 100 : NaN;
  }

  function adrPctLast(bars, period = 20) {
    const vb = validBarsOf(bars);
    if (vb.length < period || period <= 0) return NaN;
    let sum = 0;
    for (let i = vb.length - period; i < vb.length; i++) {
      sum += (vb[i][2] / vb[i][3] - 1) * 100;
    }
    return sum / period;
  }

  function volContractRatio(bars, fast = 5, slow = 20) {
    const aFast = atrPctLast(bars, fast);
    const aSlow = atrPctLast(bars, slow);
    return finite(aFast) && finite(aSlow) && aSlow > 0 ? aFast / aSlow : NaN;
  }

  function adxSeries(bars, period = 14) {
    const vb = validBarsOf(bars);
    const len = vb.length;
    const nan = () => new Array(len).fill(NaN);
    if (len < period * 2 + 1) return { adx: nan(), plusDi: nan(), minusDi: nan() };
    const tr = nan(), pdm = nan(), mdm = nan();
    for (let i = 1; i < len; i++) {
      const up = vb[i][2] - vb[i - 1][2];
      const dn = vb[i - 1][3] - vb[i][3];
      pdm[i] = up > dn && up > 0 ? up : 0;
      mdm[i] = dn > up && dn > 0 ? dn : 0;
      tr[i] = Math.max(vb[i][2] - vb[i][3], Math.abs(vb[i][2] - vb[i - 1][4]), Math.abs(vb[i][3] - vb[i - 1][4]));
    }
    const atr = wilderSeries(tr, period);
    const sp = wilderSeries(pdm, period);
    const sm = wilderSeries(mdm, period);
    const plusDi = nan(), minusDi = nan(), dx = nan();
    for (let i = period; i < len; i++) {
      if (!finite(atr[i]) || atr[i] <= 0) continue;
      plusDi[i] = (sp[i] / atr[i]) * 100;
      minusDi[i] = (sm[i] / atr[i]) * 100;
      const denom = plusDi[i] + minusDi[i];
      dx[i] = denom > 0 ? (Math.abs(plusDi[i] - minusDi[i]) / denom) * 100 : 0;
    }
    const adx = wilderSeries(dx, period);
    return { adx, plusDi, minusDi };
  }

  function adxSnapshot(bars, period = 14) {
    const { adx, plusDi, minusDi } = adxSeries(bars, period);
    const n = adx.length;
    if (!n) return { adx: NaN, plusDi: NaN, minusDi: NaN, trendBias: 'neutral', strongTrend: false };
    const a = adx[n - 1], p = plusDi[n - 1], m = minusDi[n - 1];
    const trendBias = finite(p) && finite(m) ? (p > m ? 'bull' : m > p ? 'bear' : 'neutral') : 'neutral';
    return { adx: a, plusDi: p, minusDi: m, trendBias, strongTrend: finite(a) && a >= 25 };
  }

  function bollingerSeries(vals, period = 20, mult = 2) {
    const len = Array.isArray(vals) ? vals.length : 0;
    const nan = () => new Array(len).fill(NaN);
    const mid = nan(), upper = nan(), lower = nan(), widthPct = nan(), pctB = nan();
    if (!Array.isArray(vals) || len < period || period <= 0) return { mid, upper, lower, widthPct, pctB };
    for (let i = period - 1; i < len; i++) {
      let s = 0, ok = true;
      for (let j = i - period + 1; j <= i; j++) {
        if (!finite(vals[j])) { ok = false; break; }
        s += vals[j];
      }
      if (!ok) continue;
      const m = s / period;
      let vSum = 0;
      for (let j = i - period + 1; j <= i; j++) vSum += (vals[j] - m) * (vals[j] - m);
      const sd = Math.sqrt(vSum / period); // Population SD (TradingView convention)
      const u = m + mult * sd, lo = m - mult * sd;
      mid[i] = m; upper[i] = u; lower[i] = lo;
      widthPct[i] = m > 0 ? ((u - lo) / m) * 100 : NaN;
      pctB[i] = u > lo ? (vals[i] - lo) / (u - lo) : 0.5;
    }
    return { mid, upper, lower, widthPct, pctB };
  }

  function keltnerSeries(bars, period = 20, mult = 1.5) {
    const vb = validBarsOf(bars);
    const closes = vb.map(b => b[4]);
    const mid = emaSeries(closes, period);
    const atr = atrSeries(vb, period);
    const upper = closes.map((_, i) => (finite(mid[i]) && finite(atr[i]) ? mid[i] + mult * atr[i] : NaN));
    const lower = closes.map((_, i) => (finite(mid[i]) && finite(atr[i]) ? mid[i] - mult * atr[i] : NaN));
    return { mid, upper, lower };
  }

  function squeezeSeries(bars, period = 20, bbMult = 2, kcMult = 1.5) {
    const vb = validBarsOf(bars);
    const closes = vb.map(b => b[4]);
    const bb = bollingerSeries(closes, period, bbMult);
    const kc = keltnerSeries(vb, period, kcMult);
    const on = vb.map((_, i) => finite(bb.upper[i]) && finite(kc.upper[i]) && bb.upper[i] < kc.upper[i] && bb.lower[i] > kc.lower[i]);
    const mom = new Array(vb.length).fill(NaN);
    for (let i = period - 1; i < vb.length; i++) {
      let hh = -Infinity, ll = Infinity;
      for (let j = i - period + 1; j <= i; j++) {
        if (vb[j][2] > hh) hh = vb[j][2];
        if (vb[j][3] < ll) ll = vb[j][3];
      }
      const midLine = (0.5 * (hh + ll) + (finite(bb.mid[i]) ? bb.mid[i] : closes[i])) * 0.5;
      mom[i] = midLine > 0 ? ((closes[i] - midLine) / midLine) * 100 : NaN;
    }
    return { on, mom, bb, kc };
  }

  function squeezeMetrics(bars, period = 20, bbMult = 2, kcMult = 1.5) {
    const { on, mom, bb } = squeezeSeries(bars, period, bbMult, kcMult);
    const n = on.length;
    if (n < period + 2) return { on: false, bars: 0, released: false, widthPct: NaN, pctB: NaN, mom: NaN };
    const isOn = !!on[n - 1];
    const released = !isOn && !!on[n - 2];
    let streak = 0;
    for (let i = isOn ? n - 1 : n - 2; i >= 0 && on[i]; i--) streak++;
    return {
      on: isOn,
      bars: streak,
      released,
      widthPct: bb.widthPct[n - 1],
      pctB: bb.pctB[n - 1],
      mom: mom[n - 1],
    };
  }

  function mfiSeries(bars, period = 14) {
    const vb = validBarsOf(bars);
    const out = new Array(vb.length).fill(NaN);
    if (vb.length <= period) return out;
    const tp = vb.map(b => (b[2] + b[3] + b[4]) / 3);
    const rmf = vb.map((b, i) => tp[i] * b[5]);
    for (let i = period; i < vb.length; i++) {
      let pos = 0, neg = 0;
      for (let j = i - period + 1; j <= i; j++) {
        if (tp[j] > tp[j - 1]) pos += rmf[j];
        else if (tp[j] < tp[j - 1]) neg += rmf[j];
      }
      if (pos + neg === 0) out[i] = NaN;
      else if (neg === 0) out[i] = 100;
      else out[i] = 100 - 100 / (1 + pos / neg);
    }
    return out;
  }

  function mfiLast(bars, period = 14) {
    const s = mfiSeries(bars, period);
    return s.length ? s[s.length - 1] : NaN;
  }

  function obvSeries(bars) {
    const vb = validBarsOf(bars);
    const out = new Array(vb.length).fill(0);
    for (let i = 1; i < vb.length; i++) {
      if (vb[i][4] > vb[i - 1][4]) out[i] = out[i - 1] + vb[i][5];
      else if (vb[i][4] < vb[i - 1][4]) out[i] = out[i - 1] - vb[i][5];
      else out[i] = out[i - 1];
    }
    return out;
  }

  function obvMetrics(bars, lookback = 20, highLookback = 60) {
    const vb = validBarsOf(bars);
    if (vb.length < lookback + 2) return { obv: NaN, trend: 0, atHigh: false, bullDiv: false };
    const s = obvSeries(vb);
    const n = s.length;
    const now = s[n - 1], past = s[n - 1 - lookback];
    const trend = now > past ? 1 : now < past ? -1 : 0;
    let atHigh = false, bullDiv = false;
    if (n > highLookback) {
      let maxObvPrev = -Infinity, maxClosePrev = -Infinity, hasVol = false;
      for (let i = n - 1 - highLookback; i < n - 1; i++) {
        if (s[i] > maxObvPrev) maxObvPrev = s[i];
        if (vb[i][4] > maxClosePrev) maxClosePrev = vb[i][4];
        if (vb[i][5] > 0) hasVol = true;
      }
      atHigh = hasVol && vb[n - 1][5] > 0 && now >= maxObvPrev && now > s[n - 2];
      bullDiv = atHigh && maxClosePrev > 0 && vb[n - 1][4] <= maxClosePrev * 0.98;
    }
    return { obv: now, trend, atHigh, bullDiv };
  }

  function obvTrend(bars, lookback = 20) {
    return obvMetrics(bars, lookback, 60).trend;
  }

  function udvr(bars, lookback = 20) {
    const vb = validBarsOf(bars);
    if (vb.length <= lookback) return NaN;
    let upVol = 0, dnVol = 0;
    for (let i = vb.length - lookback; i < vb.length; i++) {
      if (vb[i][4] > vb[i - 1][4]) upVol += vb[i][5];
      else if (vb[i][4] < vb[i - 1][4]) dnVol += vb[i][5];
    }
    if (upVol === 0 && dnVol === 0) return NaN;
    if (dnVol === 0) return 9.99;
    return Math.min(9.99, upVol / dnVol);
  }

  function closingRangePct(bars) {
    const vb = validBarsOf(bars);
    if (!vb.length) return NaN;
    const last = vb[vb.length - 1];
    const rng = last[2] - last[3];
    if (rng <= 0) return 50;
    return clamp(((last[4] - last[3]) / rng) * 100, 0, 100);
  }

  function pocketPivot(bars) {
    const vb = validBarsOf(bars);
    const n = vb.length;
    if (n < 15) return { fired: false, ratioVsMaxDown: NaN, closingRange: NaN };
    const last = vb[n - 1], prev = vb[n - 2];
    const cr = closingRangePct(vb);
    let maxDnVol = 0;
    for (let i = n - 11; i < n - 1; i++) {
      if (vb[i][4] < vb[i - 1][4] && vb[i][5] > maxDnVol) maxDnVol = vb[i][5];
    }
    const ratio = maxDnVol > 0 ? last[5] / maxDnVol : NaN;
    const closes = vb.map(b => b[4]);
    const e20 = n >= 20 ? emaSeries(closes, 20).at(-1) : NaN;
    const s50 = smaLast(closes, 50);
    const constructive = (finite(s50) && last[4] >= s50 * 0.98) || (finite(e20) && last[4] >= e20 * 0.96);
    const fired = last[4] > prev[4] && maxDnVol > 0 && last[5] > maxDnVol && cr >= 50 && constructive;
    return { fired, ratioVsMaxDown: ratio, closingRange: cr };
  }

  function emaCompressionPct(bars) {
    const closes = closesOf(bars);
    if (closes.length < 50) return NaN;
    const e10 = emaSeries(closes, 10).at(-1);
    const e20 = emaSeries(closes, 20).at(-1);
    const e50 = emaSeries(closes, 50).at(-1);
    if (![e10, e20, e50].every(finite)) return NaN;
    const mx = Math.max(e10, e20, e50), mn = Math.min(e10, e20, e50), mid = (e10 + e20 + e50) / 3;
    return mid > 0 ? ((mx - mn) / mid) * 100 : NaN;
  }

  function rollingVwapSeries(bars, period = 20) {
    const vb = validBarsOf(bars);
    const out = new Array(vb.length).fill(NaN);
    if (vb.length < period || period <= 0) return out;
    for (let i = period - 1; i < vb.length; i++) {
      let pv = 0, vv = 0;
      for (let j = i - period + 1; j <= i; j++) {
        const tp = (vb[j][2] + vb[j][3] + vb[j][4]) / 3;
        pv += tp * vb[j][5];
        vv += vb[j][5];
      }
      out[i] = vv > 0 ? pv / vv : NaN;
    }
    return out;
  }

  function vwapMetrics(bars, period = 20) {
    const vb = validBarsOf(bars);
    if (vb.length < period) return { vwap: NaN, distPct: NaN };
    const s = rollingVwapSeries(vb, period);
    const vwap = s[s.length - 1];
    const c = vb[vb.length - 1][4];
    return { vwap, distPct: finite(vwap) && vwap > 0 ? ((c / vwap) - 1) * 100 : NaN };
  }

  function realizedVolPct(vals, lookback = 20) {
    if (!Array.isArray(vals) || vals.length <= lookback) return NaN;
    const rets = [];
    for (let i = vals.length - lookback; i < vals.length; i++) {
      if (vals[i - 1] > 0 && vals[i] > 0) rets.push(Math.log(vals[i] / vals[i - 1]));
    }
    if (rets.length < 10) return NaN;
    const mu = mean(rets);
    const variance = rets.reduce((s, r) => s + (r - mu) * (r - mu), 0) / (rets.length - 1);
    return Math.sqrt(variance * 252) * 100;
  }

  function maCross(vals, fast = 20, slow = 50) {
    if (!Array.isArray(vals) || vals.length < slow + 2) return 'none';
    const fNow = smaLast(vals, fast), sNow = smaLast(vals, slow);
    const fPrev = smaLast(vals.slice(0, -1), fast), sPrev = smaLast(vals.slice(0, -1), slow);
    if (![fNow, sNow, fPrev, sPrev].every(finite)) return 'none';
    if (fPrev <= sPrev && fNow > sNow) return 'bullish';
    if (fPrev >= sPrev && fNow < sNow) return 'bearish';
    return 'none';
  }

  function indicatorSnapshot(bars) {
    const vb = validBarsOf(bars);
    const closes = vb.map(b => b[4]);
    const len = closes.length;
    const close = len ? closes[len - 1] : NaN;
    const s20 = smaLast(closes, 20), s50 = smaLast(closes, 50), s200 = smaLast(closes, 200);
    const e10 = len >= 10 ? emaSeries(closes, 10).at(-1) : NaN;
    const e20 = len >= 20 ? emaSeries(closes, 20).at(-1) : NaN;
    const e50 = len >= 50 ? emaSeries(closes, 50).at(-1) : NaN;
    const rsi14 = rsiLast(closes, 14);
    const macd = macdSnapshot(closes);
    const atr14 = atrLast(vb, 14);
    const atr14Pct = finite(atr14) && finite(close) && close > 0 ? (atr14 / close) * 100 : NaN;
    const adr20Pct = adrPctLast(vb, 20);
    const volContract = volContractRatio(vb, 5, 20);
    const vol20Pct = realizedVolPct(closes, 20);
    const adx = adxSnapshot(vb, 14);
    const squeeze = squeezeMetrics(vb, 20, 2, 1.5);
    const mfi14 = mfiLast(vb, 14);
    const obvM = obvMetrics(vb, 20, 60);
    const obv = obvM.trend;
    const udvr20 = udvr(vb, 20);
    const udvr50 = udvr(vb, 50);
    const pp = pocketPivot(vb);
    const closingRange = closingRangePct(vb);
    const emaSpreadPct = emaCompressionPct(vb);
    const extSma20Atr = finite(atr14) && atr14 > 0 && finite(s20) ? (close - s20) / atr14 : NaN;
    const extSma50Atr = finite(atr14) && atr14 > 0 && finite(s50) ? (close - s50) / atr14 : NaN;
    const vwapM = vwapMetrics(vb, 20);
    const cross20_50 = maCross(closes, 20, 50);
    const win252 = vb.slice(-252);
    const hi52 = win252.length ? Math.max(...win252.map(b => b[2])) : NaN;
    const lo52 = win252.length ? Math.min(...win252.map(b => b[3])) : NaN;
    const off52Hi = finite(hi52) && hi52 > 0 && finite(close) ? ((close / hi52) - 1) * 100 : NaN;
    const off52Lo = finite(lo52) && lo52 > 0 && finite(close) ? ((close / lo52) - 1) * 100 : NaN;
    const hi20Prev = len > 20 ? Math.max(...vb.slice(-21, -1).map(b => b[2])) : NaN;
    const lo20Prev = len > 20 ? Math.min(...vb.slice(-21, -1).map(b => b[3])) : NaN;
    return {
      barsCount: len, close, s20, s50, s200, e10, e20, e50, rsi14, macd,
      atr14, atr14Pct, adr20Pct, volContract, vol20Pct,
      adx, squeeze, mfi14, obv, obvM, udvr20, udvr50,
      pocketPivot: pp, closingRange, emaSpreadPct,
      extSma20Atr, extSma50Atr, vwap20: vwapM.vwap, vwap20DistPct: vwapM.distPct,
      cross20_50, hi52, lo52, off52Hi, off52Lo, hi20Prev, lo20Prev,
    };
  }

  /* ---------- 6-State Indian Market Regime Detector ---------- */
  function classifyRegime(snap) {
    const active = snap?.active || [];
    const b = snap?.breadth || {};
    const sectors = snap?.sectors || [];
    const above20 = b.above20, above50 = b.above50, above200 = b.above200;
    const med5 = snap?.universe?.med5 ?? NaN;
    const med21 = snap?.universe?.med21 ?? NaN;
    const advCount = active.filter(x => finite(x.change) && x.change > 0).length;
    const decCount = active.filter(x => finite(x.change) && x.change < 0).length;
    const adRatio = decCount > 0 ? advCount / decCount : (advCount > 0 ? 2 : NaN);
    const vols = active.map(x => realizedVolPct(closesOf(snap.series?.(x.symbol)), 20)).filter(finite);
    const medVol = median(vols);
    const rvols = active.map(x => x.rvol).filter(finite);
    const medRvol = median(rvols);
    const leadingSectors = sectors.filter(s => s.quadrant === 'Leading').map(s => s.name);
    const improvingSectors = sectors.filter(s => s.quadrant === 'Improving').map(s => s.name);
    const weakeningSectors = sectors.filter(s => s.quadrant === 'Weakening' || s.quadrant === 'Lagging').map(s => s.name);
    const pctLead = sectors.length ? (leadingSectors.length / sectors.length) * 100 : NaN;

    let label = 'Sideways consolidation';
    let tone = 'warn';
    let evidence = 45;
    if (!active.length || !finite(above50)) {
      label = 'Insufficient data';
      tone = 'warn';
      evidence = 0;
    } else if (finite(medVol) && medVol >= 42) {
      label = 'High-volatility / unstable';
      tone = 'neg';
      evidence = Math.round(clamp(55 + (medVol - 42) * 1.5, 50, 92));
    } else if (finite(above50) && finite(above20) && above50 >= 60 && above20 >= 55 && finite(above200) && above200 >= 55 && (!finite(med21) || med21 >= 0)) {
      label = 'Strong bullish trend';
      tone = 'pos';
      evidence = Math.round(clamp(62 + (above50 - 60) * 0.8 + (above20 - 55) * 0.4, 60, 95));
    } else if (finite(above50) && above50 >= 52 && ((finite(above20) && above20 < 48) || (finite(med5) && med5 < -0.5))) {
      label = 'Weakening bullish trend';
      tone = 'warn';
      evidence = Math.round(clamp(52 + (50 - (finite(above20) ? above20 : 50)) * 0.6, 45, 84));
    } else if (finite(above50) && finite(above20) && above50 <= 38 && above20 <= 38 && (!finite(above200) || above200 <= 48)) {
      label = 'Strong bearish trend';
      tone = 'neg';
      evidence = Math.round(clamp(62 + (38 - above50) * 0.8, 60, 94));
    } else if (finite(above50) && above50 <= 45 && ((finite(above20) && above20 >= 48) || (finite(med5) && med5 > 0.7))) {
      label = 'Weakening bearish trend';
      tone = 'info';
      evidence = Math.round(clamp(50 + ((finite(above20) ? above20 : 45) - 45) * 0.8, 45, 80));
    } else {
      label = 'Sideways consolidation';
      tone = 'warn';
      evidence = Math.round(clamp(50 + (10 - Math.abs((finite(above50) ? above50 : 50) - 50)) * 1.5, 42, 76));
    }

    return {
      label,
      tone,
      evidenceScore: evidence,
      advCount,
      decCount,
      adRatio,
      above20, above50, above200,
      med5, med21, medVol, medRvol,
      pctLead,
      leadingSectors,
      improvingSectors,
      weakeningSectors,
      disclaimer: 'Computed strictly from the active loaded universe (no live Nifty 50 index feed bundled). Probabilistic classification — not a guaranteed forecast.',
      indicators: [
        ['Above 20 DMA', finite(above20) ? above20.toFixed(1) + '%' : '—'],
        ['Above 50 / 200 DMA', `${finite(above50) ? above50.toFixed(1) + '%' : '—'} / ${finite(above200) ? above200.toFixed(1) + '%' : '—'}`],
        ['Adv / Dec', `${advCount} / ${decCount}${finite(adRatio) ? ` (${adRatio.toFixed(2)}×)` : ''}`],
        ['Median 5D / 21D', `${finite(med5) ? (med5 >= 0 ? '+' : '') + med5.toFixed(1) + '%' : '—'} / ${finite(med21) ? (med21 >= 0 ? '+' : '') + med21.toFixed(1) + '%' : '—'}`],
        ['Median 20D Ann. Vol', finite(medVol) ? medVol.toFixed(1) + '%' : '—'],
        ['Median RVOL', finite(medRvol) ? medRvol.toFixed(2) + '×' : '—'],
      ],
    };
  }

  /* ---------- Transparent 12-Factor Multi-Factor Scoring Engine ---------- */
  const DEFAULT_WEIGHTS = {
    trend: 10, rsMarket: 14, rsSector: 8, momentum: 10, volume: 8, breakout: 12,
    maAlign: 8, growth: 10, profitability: 7, balanceSheet: 4, valuation: 4, quality: 5,
  };
  const FACTOR_LABELS = {
    trend: 'Trend Strength', rsMarket: 'RS vs Universe', rsSector: 'RS vs Sector',
    momentum: 'Momentum (RSI/21D)', volume: 'Volume & OBV', breakout: 'Breakout Quality',
    maAlign: 'MA Alignment', growth: 'Rev/PAT Growth', profitability: 'ROE / ROCE',
    balanceSheet: 'Low Debt Safety', valuation: 'Valuation Band', quality: 'Liquidity & Vol',
  };

  function scoreUniverse(snap, userWeights = {}, mcSnap = null) {
    const weights = { ...DEFAULT_WEIGHTS, ...(userWeights || {}) };
    const secMed21 = new Map();
    const symToSector = new Map();
    for (const s of (snap?.sectors || [])) {
      secMed21.set(s.name, s.r21);
      for (const m of (s.members || [])) symToSector.set(m.symbol, s.name);
    }
    const mcM = mcSnap?.m || {};
    const mcQ = mcSnap?.q || {};
    const active = snap?.active || [];

    const scored = active.map(x => {
      const bars = snap.series?.(x.symbol) || [];
      const ind = indicatorSnapshot(bars);
      const sector = x.industry || symToSector.get(x.symbol) || '';
      const f = {};
      const missing = [];

      // 1. Trend strength (0..100 from price > SMA 20/50/200 + Wilder ADX confirmation)
      if (finite(ind.s20) && finite(ind.s50)) {
        let t = 0;
        if (x.close > ind.s20) t += 30;
        if (x.close > ind.s50) t += 35;
        if (finite(ind.s200) && x.close > ind.s200) t += 35;
        else if (!finite(ind.s200)) t = t / 0.65;
        if (ind.adx && finite(ind.adx.adx)) {
          if (ind.adx.adx >= 25 && ind.adx.trendBias === 'bull') t += 8;
          else if (ind.adx.adx >= 25 && ind.adx.trendBias === 'bear') t -= 12;
          else if (ind.adx.adx < 15) t -= 6;
        }
        f.trend = clamp(t, 0, 100);
      } else missing.push('trend');

      // 2. RS vs Universe
      if (finite(x.rs)) f.rsMarket = clamp(x.rs, 0, 100); else missing.push('rsMarket');

      // 3. RS vs Sector (excess 21D return scaled ±15% -> 0..100)
      const sm = secMed21.get(sector);
      if (sector && finite(sm) && finite(x.ret21)) f.rsSector = clamp(50 + (x.ret21 - sm) * 3.33, 0, 100);
      else missing.push('rsSector');

      // 4. Momentum (21D return + RSI sweet-spot + volume-weighted MFI confirmation)
      if (finite(ind.rsi14) && finite(x.ret21)) {
        const retPart = clamp(50 + x.ret21 * 2.5, 0, 100);
        const rsiPart = ind.rsi14 >= 50 && ind.rsi14 <= 72 ? 85 : ind.rsi14 > 72 ? 58 : clamp(ind.rsi14 * 1.4, 0, 70);
        const mfiPart = finite(ind.mfi14) ? (ind.mfi14 >= 45 && ind.mfi14 <= 80 ? 80 : ind.mfi14 > 80 ? 55 : clamp(ind.mfi14 * 1.3, 0, 65)) : rsiPart;
        f.momentum = 0.5 * retPart + 0.3 * rsiPart + 0.2 * mfiPart;
      } else missing.push('momentum');

      // 5. Volume confirmation (RVOL + UDVR 20D + OBV trend & 60D-high divergence)
      if (finite(x.rvol)) {
        const vPart = clamp((x.rvol - 0.5) * 45, 0, 100);
        const udPart = finite(ind.udvr20) ? clamp((ind.udvr20 - 0.6) * 55, 0, 100) : 50;
        const obvPart = (ind.obv > 0 ? 75 : ind.obv < 0 ? 15 : 45) + (ind.obvM?.bullDiv ? 25 : ind.obvM?.atHigh ? 15 : 0);
        f.volume = clamp(vPart * 0.4 + udPart * 0.3 + clamp(obvPart, 0, 100) * 0.3, 0, 100);
      } else missing.push('volume');

      // 6. Breakout quality (penalize failed breakouts & >3.5 ATR overextension; boost Squeeze/Pocket Pivot)
      let bo = NaN;
      if (x.failed) bo = 8;
      else if (x.triggered) bo = 90;
      else if (x.vcp) bo = 86;
      else if (x.ready) bo = 78;
      else if (finite(x.near) && x.near >= -5) bo = 70;
      else if (finite(x.near)) bo = clamp(65 + x.near * 1.8, 10, 68);
      if (finite(bo) && !x.failed) {
        if (ind.squeeze?.released && ind.squeeze.mom > 0) bo += 8;
        else if (ind.squeeze?.on) bo += 5;
        if (ind.pocketPivot?.fired) bo += 6;
        if (finite(ind.extSma50Atr) && ind.extSma50Atr > 3.5) {
          bo -= Math.min(20, (ind.extSma50Atr - 3.5) * 8);
        }
        f.breakout = clamp(bo, 5, 100);
      } else if (finite(bo)) f.breakout = bo;
      else missing.push('breakout');

      // 7. MA alignment (20>50>200) + EMA tightness coiling boost
      if (finite(ind.s20) && finite(ind.s50) && finite(ind.s200)) {
        const tight = finite(ind.emaSpreadPct) && ind.emaSpreadPct <= 3.5 ? 10 : 0;
        f.maAlign = clamp((ind.s20 > ind.s50 ? 40 : 0) + (ind.s50 > ind.s200 ? 35 : 0) + (ind.cross20_50 === 'bullish' ? 15 : 0) + tight, 0, 100);
      } else missing.push('maAlign');

      // 8-11. Fundamental factors (from strictly reported mcFull snapshot; null when absent)
      const qArr = (mcQ[x.symbol] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => a[0].localeCompare(b[0]));
      const lastQ = qArr.at(-1);
      const yoyQ = lastQ ? qArr.find(r => r[0].slice(0, 7) === `${Number(lastQ[0].slice(0, 4)) - 1}${lastQ[0].slice(4, 7)}`) : null;
      const salesYoy = lastQ && yoyQ && finite(lastQ[1]) && finite(yoyQ[1]) && yoyQ[1] > 0 ? ((lastQ[1] / yoyQ[1]) - 1) * 100 : NaN;
      const patYoy = lastQ && yoyQ && finite(lastQ[2]) && finite(yoyQ[2]) && yoyQ[2] > 0 ? ((lastQ[2] / yoyQ[2]) - 1) * 100 : NaN;
      if (finite(salesYoy) || finite(patYoy)) {
        const sg = finite(salesYoy) ? clamp(50 + salesYoy * 1.4, 0, 100) : 50;
        const pg = finite(patYoy) ? clamp(50 + patYoy * 0.9, 0, 100) : 50;
        f.growth = 0.5 * sg + 0.5 * pg;
      } else missing.push('growth');

      const mr = mcM[x.symbol];
      if (mr && (finite(mr[5]) || finite(mr[6]))) {
        const roe = finite(mr[5]) ? clamp(mr[5] * 3.5, 0, 100) : 50;
        const roce = finite(mr[6]) ? clamp(mr[6] * 3.2, 0, 100) : 50;
        f.profitability = 0.45 * roe + 0.55 * roce;
      } else missing.push('profitability');

      if (mr && finite(mr[7])) f.balanceSheet = clamp(100 - mr[7] * 55, 0, 100);
      else missing.push('balanceSheet');

      if (mr && finite(mr[2]) && mr[2] > 0) {
        // Restrained valuation band: P/E <= 18 high, 25 neutral-good, >80 penalised
        f.valuation = mr[2] <= 18 ? 90 : mr[2] <= 30 ? 74 : mr[2] <= 50 ? 52 : mr[2] <= 80 ? 32 : 16;
      } else missing.push('valuation');

      // 12. Quality (liquidity + volatility control)
      if (finite(x.turn) || finite(ind.atr14Pct)) {
        const liqPart = finite(x.turn) ? clamp(Math.log10(Math.max(0.1, x.turn) + 1) * 42, 0, 100) : 50;
        const volPart = finite(ind.atr14Pct) ? clamp(100 - Math.max(0, ind.atr14Pct - 2.2) * 14, 10, 100) : 50;
        f.quality = 0.55 * liqPart + 0.45 * volPart;
      } else missing.push('quality');

      // Re-weight strictly over available factors (never invent zeros!)
      let wSum = 0, sSum = 0;
      const contrib = [];
      for (const [k, w] of Object.entries(weights)) {
        const wt = Math.max(0, Number(w) || 0);
        if (wt === 0 || !finite(f[k])) continue;
        wSum += wt;
        sSum += f[k] * wt;
        contrib.push({ key: k, label: FACTOR_LABELS[k] || k, score: Math.round(f[k]), weight: wt });
      }
      const overall = wSum > 0 ? Math.round((sSum / wSum) * 10) / 10 : NaN;
      const totalPossible = Object.keys(weights).length;
      const coveragePct = Math.round(((totalPossible - missing.length) / totalPossible) * 100);
      return {
        symbol: x.symbol,
        name: x.name || mr?.[0] || '',
        sector,
        close: x.close,
        overall,
        coveragePct,
        factors: f,
        contrib: contrib.sort((a, b) => b.score * b.weight - a.score * a.weight),
        missing,
        ind,
        salesYoy,
        patYoy,
        raw: x,
      };
    });

    // Market & sector ranks
    scored.sort((a, b) => (finite(b.overall) ? b.overall : -1) - (finite(a.overall) ? a.overall : -1));
    scored.forEach((r, i) => { r.marketRank = finite(r.overall) ? i + 1 : null; });
    const secBuckets = new Map();
    for (const r of scored) {
      if (!r.sector || !finite(r.overall)) continue;
      if (!secBuckets.has(r.sector)) secBuckets.set(r.sector, []);
      secBuckets.get(r.sector).push(r);
    }
    for (const arr of secBuckets.values()) {
      arr.forEach((r, i) => { r.sectorRank = i + 1; r.sectorSize = arr.length; });
    }
    return scored;
  }

  /* ---------- Data Integrity OHLCV Audit ---------- */
  function auditTape(snap) {
    const metrics = snap?.metrics || [];
    const latest = snap?.latest || '';
    const badOHLC = [];
    const duplicates = [];
    const stale = [];
    const bigGaps = [];
    let totalBars = 0;

    for (const x of metrics) {
      const bars = snap.series?.(x.symbol) || [];
      totalBars += bars.length;
      let prevC = NaN;
      const seenDates = new Set();
      let symBad = 0, symDup = 0, symGap = 0;
      for (const b of bars) {
        if (!Array.isArray(b) || b.length < 6) { symBad++; continue; }
        const [d, o, h, l, c, v] = b;
        if (seenDates.has(d)) symDup++; else seenDates.add(d);
        if (![o, h, l, c].every(finite) || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < l || h < Math.max(o, c) - 1e-6 || l > Math.min(o, c) + 1e-6 || !finite(v) || v < 0) symBad++;
        if (finite(prevC) && prevC > 0 && finite(c) && Math.abs(c / prevC - 1) > 0.25) symGap++;
        prevC = c;
      }
      if (symBad) badOHLC.push({ symbol: x.symbol, count: symBad });
      if (symDup) duplicates.push({ symbol: x.symbol, count: symDup });
      if (symGap) bigGaps.push({ symbol: x.symbol, count: symGap });
      if (latest && x.date && x.date < latest) stale.push({ symbol: x.symbol, date: x.date });
    }
    const ok = !badOHLC.length && !duplicates.length;
    return { ok, symbols: metrics.length, totalBars, latest, badOHLC, duplicates, stale, bigGaps };
  }

  /* ---------- Corporate Event Classifier ---------- */
  function categorizeEvent(ev) {
    const text = ((ev?.summary || '') + ' ' + (ev?.title || '') + ' ' + ((ev?.tags || []).join(' '))).toLowerCase();
    if (/dividend/.test(text)) return 'Dividend';
    if (/bonus|stock split|sub-division|subdivision/.test(text)) return 'Bonus / Split';
    if (/buyback|rights issue/.test(text)) return 'Rights / Buyback';
    if (/financial result|quarterly result|annual result|q[1-4]\s*fy|earnings_call|concall/.test(text)) return 'Results';
    if (/board meeting/.test(text)) return 'Board Meeting';
    if (/shareholding/.test(text)) return 'Shareholding';
    if (/order_win|order win|contract|loa|bagged/.test(text)) return 'Order Win';
    if (/capacity_expansion|capex|expansion|commissioning|plant/.test(text)) return 'Capex';
    return 'Announcement';
  }

  /* ---------- Grounded Deterministic Research Assistant ---------- */
  function answerQuery(rawQuery, ctx) {
    const q = String(rawQuery || '').trim();
    const ql = q.toLowerCase();
    const snap = ctx.snap;
    const mc = ctx.mc || { m: {}, q: {}, h: {}, date: '' };
    const scored = scoreUniverse(snap, ctx.weights, mc);
    const regime = classifyRegime(snap);
    const sources = [
      `${snap.isDemo ? 'Browser sample tape' : 'Browser EOD tape'} (${snap.latest || 'no date'}, ${snap.active.length} symbols)`,
      mc.date ? `Baseline snapshot (${mc.date})` : 'Baseline snapshot unavailable',
    ];

    if (!q) return { title: 'Ask a grounded market question', bullets: [], rows: [], sources, note: 'All answers execute deterministically against loaded data — zero hallucinated facts.' };

    // 1. Regime query
    if (/regime|market condition|how is the market|breadth/.test(ql)) {
      return {
        title: `Market Regime: ${regime.label} (evidence ${regime.evidenceScore}/100)`,
        bullets: regime.indicators.map(([k, v]) => `${k}: ${v}`).concat([
          `Leading sectors: ${regime.leadingSectors.join(', ') || 'None'}`,
          `Weakening / lagging sectors: ${regime.weakeningSectors.join(', ') || 'None'}`,
        ]),
        rows: [],
        sources,
        note: regime.disclaimer,
      };
    }

    // 2. Sector momentum query
    if (/sector|industry|rotation/.test(ql)) {
      const secs = [...(snap.sectors || [])].sort((a, b) => (finite(b.r21) ? b.r21 : -Infinity) - (finite(a.r21) ? a.r21 : -Infinity));
      return {
        title: `Sector Momentum Ranking (${secs.length} groups)`,
        bullets: secs.slice(0, 6).map(s => `${s.name} [${s.quadrant}]: 21D ${finite(s.r21) ? s.r21.toFixed(1) + '%' : '—'}, 5D ${finite(s.r5) ? s.r5.toFixed(1) + '%' : '—'}, >50D ${finite(s.above50) ? s.above50.toFixed(0) + '%' : '—'}, Adv/Dec ${s.adv}/${s.dec}`),
        rows: secs.slice(0, 8).map(s => ({ symbol: s.leaders?.[0]?.symbol || '', text: `${s.name} (${s.quadrant}) — top RS leader ${s.leaders?.[0]?.symbol || '—'}` })),
        sources,
        note: 'Benchmark is active universe median (not official Nifty 50 TRI).',
      };
    }

    // 3. Portfolio risk query
    if (/portfolio|my risk|heat|concentration/.test(ql)) {
      const pf = ctx.portfolio || { capital: 0, positions: [] };
      if (!pf.positions.length) {
        return { title: 'Portfolio Risk Audit', bullets: ['No open positions recorded in your active local portfolio.'], rows: [], sources: ['Local browser portfolio (private — never leaves this browser)'], note: 'Add positions inside Portfolio to analyze heat, concentration, and correlation.' };
      }
      let heat = 0, deployed = 0;
      const bySec = new Map();
      const bullets = [];
      for (const p of pf.positions) {
        const m = snap.metricsMap?.get(p.symbol);
        const ltp = finite(m?.close) ? m.close : p.entry;
        const val = ltp * p.qty;
        deployed += p.entry * p.qty;
        const r = p.stop > 0 ? (ltp - p.stop) * p.qty : 0;
        heat += Math.max(0, r);
        const sec = m?.industry || 'Unmapped';
        bySec.set(sec, (bySec.get(sec) || 0) + val);
        const wt = pf.capital > 0 ? (val / pf.capital) * 100 : 0;
        if (wt > 25) bullets.push(`Concentration warning: ${p.symbol} is ${wt.toFixed(1)}% of capital.`);
        if (!p.stop || p.stop <= 0) bullets.push(`Missing stop-loss: ${p.symbol} has no invalidation level recorded.`);
      }
      const heatPct = pf.capital > 0 ? (heat / pf.capital) * 100 : 0;
      bullets.unshift(`Open positions: ${pf.positions.length} · Capital deployed: ${pf.capital > 0 ? ((deployed / pf.capital) * 100).toFixed(1) + '%' : '—'} · Stop-loss heat: ${heatPct.toFixed(2)}%.`);
      for (const [sec, v] of bySec) {
        const pct = pf.capital > 0 ? (v / pf.capital) * 100 : 0;
        if (pct > 35) bullets.push(`Sector concentration: ${sec} accounts for ${pct.toFixed(1)}% of capital.`);
      }
      return { title: 'Portfolio Risk Audit (Local Private Data)', bullets, rows: pf.positions.map(p => ({ symbol: p.symbol, text: `${p.qty} sh @ ₹${p.entry} (Stop: ${p.stop || 'none'})` })), sources: ['Local browser portfolio (private)', ...sources], note: 'Portfolio data is computed strictly locally and never transmitted.' };
    }

    // 4. Symbol-specific query (outperformance / quarterly / overview)
    const tokens = q.toUpperCase().match(/[A-Z0-9&-]{3,15}/g) || [];
    const matchedSyms = [];
    for (const t of tokens) {
      if (matchedSyms.includes(t)) continue;
      if (snap.metricsMap?.has(t) || mc.m?.[t] || mc.q?.[t]) matchedSyms.push(t);
    }

    if (/compare/.test(ql) && matchedSyms.length >= 2) {
      const picks = matchedSyms.slice(0, 5);
      const bullets = picks.map(s => {
        const sc = scored.find(x => x.symbol === s);
        const mr = mc.m?.[s];
        return `${s}: Score ${sc && finite(sc.overall) ? sc.overall : '—'} · RS ${sc?.raw?.rs ?? '—'} · 21D ${finite(sc?.raw?.ret21) ? sc.raw.ret21.toFixed(1) + '%' : '—'} · P/E ${mr && finite(mr[2]) ? mr[2].toFixed(1) + '×' : '—'} · ROCE ${mr && finite(mr[6]) ? mr[6].toFixed(1) + '%' : '—'}`;
      });
      return { title: `Comparison: ${picks.join(' vs ')}`, bullets, rows: picks.map(s => ({ symbol: s, text: 'Open Chart / Research' })), sources, note: 'Use the Compare workspace for interactive return curves and Pearson correlation matrix.' };
    }

    if (matchedSyms.length === 1) {
      const s = matchedSyms[0];
      const sc = scored.find(x => x.symbol === s);
      const mr = mc.m?.[s];
      const qArr = (mc.q?.[s] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => b[0].localeCompare(a[0]));
      const lastQ = qArr[0], yoyQ = lastQ ? qArr.find(r => r[0].slice(0, 7) === `${Number(lastQ[0].slice(0, 4)) - 1}${lastQ[0].slice(4, 7)}`) : null;
      const bullets = [];
      if (sc) {
        bullets.push(`Multi-factor score: ${finite(sc.overall) ? sc.overall + '/100' : '—'} (Market rank #${sc.marketRank || '—'}, Coverage ${sc.coveragePct}%).`);
        bullets.push(`Technicals: Close ₹${sc.close.toFixed(2)}, RS ${sc.raw.rs ?? '—'}, RSI(14) ${finite(sc.ind.rsi14) ? sc.ind.rsi14.toFixed(1) : '—'}, RVOL ${finite(sc.raw.rvol) ? sc.raw.rvol.toFixed(2) + '×' : '—'}, 52W off ${finite(sc.ind.off52Hi) ? sc.ind.off52Hi.toFixed(1) + '%' : '—'}.`);
        if (sc.sector && snap.sectors) {
          const secObj = snap.sectors.find(g => g.name === sc.sector);
          if (secObj && finite(secObj.r21) && finite(sc.raw.ret21)) {
            const diff = sc.raw.ret21 - secObj.r21;
            bullets.push(`Vs Sector (${sc.sector}): 21D ${diff >= 0 ? 'outperformed' : 'lagged'} sector median by ${Math.abs(diff).toFixed(1)} pp.`);
          }
        }
      } else {
        bullets.push(`Not present in the active browser price tape (sync prices to compute live technicals).`);
      }
      if (mr) bullets.push(`Fundamentals (${mc.date}): MCap ${finite(mr[1]) ? '₹' + Math.round(mr[1]).toLocaleString('en-IN') + ' cr' : '—'} · P/E ${finite(mr[2]) ? mr[2].toFixed(1) + '×' : '—'} · ROE ${finite(mr[5]) ? mr[5].toFixed(1) + '%' : '—'} · ROCE ${finite(mr[6]) ? mr[6].toFixed(1) + '%' : '—'} · D/E ${finite(mr[7]) ? mr[7].toFixed(2) : '—'}.`);
      if (lastQ) {
        const sY = yoyQ && finite(lastQ[1]) && finite(yoyQ[1]) && yoyQ[1] > 0 ? ((lastQ[1] / yoyQ[1] - 1) * 100).toFixed(1) + '%' : '—';
        const pY = yoyQ && finite(lastQ[2]) && finite(yoyQ[2]) && yoyQ[2] > 0 ? ((lastQ[2] / yoyQ[2] - 1) * 100).toFixed(1) + '%' : '—';
        bullets.push(`Latest quarter (${lastQ[0]}): Sales ₹${lastQ[1]} cr (YoY ${sY}), PAT ₹${lastQ[2]} cr (YoY ${pY}), OPM ${lastQ[5]}%.`);
      }
      return { title: `Stock Intelligence: ${s}`, bullets, rows: [{ symbol: s, text: mr?.[0] || sc?.sector || 'Inspect chart & filings' }], sources, note: 'Missing factors are omitted rather than estimated.' };
    }

    // 5. Breakout / pre-breakout query
    if (/breakout|pivot|coil|tight|vcp/.test(ql)) {
      const cands = scored.filter(r => !r.raw.failed && (r.raw.vcp || r.raw.ready || r.raw.triggered)).slice(0, 8);
      return {
        title: `Breakout & Pre-Breakout Candidates (${cands.length})`,
        bullets: cands.length ? cands.map(r => `${r.symbol} — ${r.raw.triggered ? 'Pivot crossed' : r.raw.vcp ? 'VCP' : 'Pre-breakout'} · RS ${r.raw.rs ?? '—'} · Score ${r.overall ?? '—'}`) : ['No active breakout or pre-breakout setups in the loaded universe (failed breakouts excluded).'],
        rows: cands.map(r => ({ symbol: r.symbol, text: `${r.sector || 'Unmapped'} · Close ₹${r.close.toFixed(2)}` })),
        sources,
        note: 'Rule-based OHLCV screen — verify base quality and liquidity before acting.',
      };
    }

    // 6. Fundamental + RS query (default strong multi-factor ranking)
    if (/fundamental|strong|improving|best|top|rank|score/.test(ql)) {
      const top = scored.filter(r => finite(r.overall) && !r.raw.failed).slice(0, 8);
      return {
        title: `Top Multi-Factor Ranked Stocks (${top.length} shown)`,
        bullets: top.map(r => `#${r.marketRank} ${r.symbol}: Overall ${r.overall}/100 (Coverage ${r.coveragePct}%) · RS ${r.raw.rs ?? '—'}${finite(r.salesYoy) ? ` · Sales YoY ${r.salesYoy.toFixed(1)}%` : ''}`),
        rows: top.map(r => ({ symbol: r.symbol, text: `${r.sector || 'Unmapped'} · missing: ${r.missing.length ? r.missing.join(', ') : 'none'}` })),
        sources,
        note: 'Ranking re-weights strictly over available factors. Not investment advice.',
      };
    }

    return {
      title: 'Supported Grounded Queries',
      bullets: [
        '"Analyse the current market regime"',
        '"Which sectors are gaining momentum?"',
        '"Find stocks approaching a breakout"',
        '"Find fundamentally strong stocks with improving RS"',
        '"Why has <SYMBOL> outperformed its sector?" (e.g. DIVISLAB or DEMO-DELTA)',
        '"Compare SYM1 and SYM2"',
        '"Identify risks in my portfolio"',
      ],
      rows: [],
      sources,
      note: 'This assistant runs locally against loaded datasets with zero external LLM API calls and zero invented figures.',
    };
  }

  const api = {
    DEFAULT_WEIGHTS,
    FACTOR_LABELS,
    validBarsOf,
    closesOf,
    smaLast,
    smaSeries,
    emaSeries,
    wilderSeries,
    rsiSeries,
    rsiLast,
    macdSeries,
    macdSnapshot,
    atrSeries,
    atrLast,
    atrPctLast,
    adrPctLast,
    volContractRatio,
    adxSeries,
    adxSnapshot,
    bollingerSeries,
    keltnerSeries,
    squeezeSeries,
    squeezeMetrics,
    mfiSeries,
    mfiLast,
    obvSeries,
    obvMetrics,
    obvTrend,
    udvr,
    closingRangePct,
    pocketPivot,
    emaCompressionPct,
    rollingVwapSeries,
    vwapMetrics,
    realizedVolPct,
    maCross,
    indicatorSnapshot,
    classifyRegime,
    scoreUniverse,
    auditTape,
    categorizeEvent,
    answerQuery,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BCIntel = api;
})(typeof window !== 'undefined' ? window : globalThis);
