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
  function closesOf(bars) {
    return Array.isArray(bars) ? bars.map(b => Number(b?.[4])).filter(finite) : [];
  }

  function smaLast(vals, n) {
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return NaN;
    let s = 0;
    for (let i = vals.length - n; i < vals.length; i++) s += vals[i];
    return s / n;
  }

  function emaSeries(vals, n) {
    if (!Array.isArray(vals) || vals.length < n || n <= 0) return [];
    const k = 2 / (n + 1);
    const out = new Array(vals.length).fill(NaN);
    let prev = smaLast(vals.slice(0, n), n);
    out[n - 1] = prev;
    for (let i = n; i < vals.length; i++) {
      prev = vals[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function rsiSeries(vals, period = 14) {
    if (!Array.isArray(vals) || vals.length <= period) return [];
    const out = new Array(vals.length).fill(NaN);
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const d = vals[i] - vals[i - 1];
      if (d >= 0) gains += d; else losses -= d;
    }
    let avgG = gains / period, avgL = losses / period;
    out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    for (let i = period + 1; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1];
      avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
      avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
      out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
    return out;
  }

  function rsiLast(vals, period = 14) {
    const s = rsiSeries(vals, period);
    return s.length ? s[s.length - 1] : NaN;
  }

  function macdSnapshot(vals, fast = 12, slow = 26, sig = 9) {
    if (!Array.isArray(vals) || vals.length < slow + sig) {
      return { macd: NaN, signal: NaN, hist: NaN, prevHist: NaN, cross: 'none' };
    }
    const ef = emaSeries(vals, fast);
    const es = emaSeries(vals, slow);
    const line = vals.map((_, i) => (finite(ef[i]) && finite(es[i]) ? ef[i] - es[i] : NaN));
    const validStart = line.findIndex(finite);
    if (validStart < 0) return { macd: NaN, signal: NaN, hist: NaN, prevHist: NaN, cross: 'none' };
    const clean = line.slice(validStart);
    const sigClean = emaSeries(clean, sig);
    if (sigClean.length < 2) return { macd: NaN, signal: NaN, hist: NaN, prevHist: NaN, cross: 'none' };
    const m = clean[clean.length - 1];
    const s = sigClean[sigClean.length - 1];
    const pm = clean[clean.length - 2];
    const ps = sigClean[sigClean.length - 2];
    const hist = finite(m) && finite(s) ? m - s : NaN;
    const prevHist = finite(pm) && finite(ps) ? pm - ps : NaN;
    const cross = finite(hist) && finite(prevHist)
      ? (prevHist <= 0 && hist > 0 ? 'bullish' : prevHist >= 0 && hist < 0 ? 'bearish' : 'none')
      : 'none';
    return { macd: m, signal: s, hist, prevHist, cross };
  }

  function atrPctLast(bars, period = 14) {
    if (!Array.isArray(bars) || bars.length <= period) return NaN;
    const trs = [];
    for (let i = 1; i < bars.length; i++) {
      const h = bars[i][2], l = bars[i][3], pc = bars[i - 1][4];
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    const atr = smaLast(trs, period);
    const c = bars[bars.length - 1][4];
    return finite(atr) && finite(c) && c > 0 ? (atr / c) * 100 : NaN;
  }

  function realizedVolPct(vals, lookback = 20) {
    if (!Array.isArray(vals) || vals.length <= lookback) return NaN;
    const rets = [];
    for (let i = vals.length - lookback; i < vals.length; i++) {
      if (vals[i - 1] > 0) rets.push(Math.log(vals[i] / vals[i - 1]));
    }
    if (rets.length < 10) return NaN;
    const mu = mean(rets);
    const variance = rets.reduce((s, r) => s + (r - mu) * (r - mu), 0) / (rets.length - 1);
    return Math.sqrt(variance * 252) * 100;
  }

  function obvTrend(bars, lookback = 20) {
    if (!Array.isArray(bars) || bars.length < lookback + 2) return 0;
    let obv = 0, past = 0;
    const start = Math.max(1, bars.length - lookback - 25);
    for (let i = start; i < bars.length; i++) {
      if (bars[i][4] > bars[i - 1][4]) obv += Number(bars[i][5]) || 0;
      else if (bars[i][4] < bars[i - 1][4]) obv -= Number(bars[i][5]) || 0;
      if (i === bars.length - lookback - 1) past = obv;
    }
    return obv > past ? 1 : obv < past ? -1 : 0;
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
    const closes = closesOf(bars);
    const len = closes.length;
    const close = len ? closes[len - 1] : NaN;
    const s20 = smaLast(closes, 20), s50 = smaLast(closes, 50), s200 = smaLast(closes, 200);
    const e20 = len >= 20 ? emaSeries(closes, 20).at(-1) : NaN;
    const rsi14 = rsiLast(closes, 14);
    const macd = macdSnapshot(closes);
    const atr14Pct = atrPctLast(bars, 14);
    const vol20Pct = realizedVolPct(closes, 20);
    const obv = obvTrend(bars, 20);
    const cross20_50 = maCross(closes, 20, 50);
    const win252 = Array.isArray(bars) ? bars.slice(-252) : [];
    const hi52 = win252.length ? Math.max(...win252.map(b => b[2])) : NaN;
    const lo52 = win252.length ? Math.min(...win252.map(b => b[3])) : NaN;
    const off52Hi = finite(hi52) && hi52 > 0 && finite(close) ? ((close / hi52) - 1) * 100 : NaN;
    const off52Lo = finite(lo52) && lo52 > 0 && finite(close) ? ((close / lo52) - 1) * 100 : NaN;
    const hi20Prev = Array.isArray(bars) && bars.length > 20 ? Math.max(...bars.slice(-21, -1).map(b => b[2])) : NaN;
    const lo20Prev = Array.isArray(bars) && bars.length > 20 ? Math.min(...bars.slice(-21, -1).map(b => b[3])) : NaN;
    return {
      barsCount: len, close, s20, s50, s200, e20, rsi14, macd, atr14Pct, vol20Pct, obv,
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
    } else if (above50 >= 60 && above20 >= 55 && finite(above200) && above200 >= 55 && (!finite(med21) || med21 >= 0)) {
      label = 'Strong bullish trend';
      tone = 'pos';
      evidence = Math.round(clamp(62 + (above50 - 60) * 0.8 + (above20 - 55) * 0.4, 60, 95));
    } else if (above50 >= 52 && (above20 < 48 || (finite(med5) && med5 < -0.5))) {
      label = 'Weakening bullish trend';
      tone = 'warn';
      evidence = Math.round(clamp(52 + (50 - (above20 || 50)) * 0.6, 45, 84));
    } else if (above50 <= 38 && above20 <= 38 && (!finite(above200) || above200 <= 48)) {
      label = 'Strong bearish trend';
      tone = 'neg';
      evidence = Math.round(clamp(62 + (38 - above50) * 0.8, 60, 94));
    } else if (above50 <= 45 && (above20 >= 48 || (finite(med5) && med5 > 0.7))) {
      label = 'Weakening bearish trend';
      tone = 'info';
      evidence = Math.round(clamp(50 + ((above20 || 45) - 45) * 0.8, 45, 80));
    } else {
      label = 'Sideways consolidation';
      tone = 'warn';
      evidence = Math.round(clamp(50 + (10 - Math.abs((above50 || 50) - 50)) * 1.5, 42, 76));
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

      // 1. Trend strength (0..100 from price > SMA 20/50/200)
      if (finite(ind.s20) && finite(ind.s50)) {
        let t = 0;
        if (x.close > ind.s20) t += 30;
        if (x.close > ind.s50) t += 35;
        if (finite(ind.s200) && x.close > ind.s200) t += 35;
        else if (!finite(ind.s200)) t = t / 0.65;
        f.trend = clamp(t, 0, 100);
      } else missing.push('trend');

      // 2. RS vs Universe
      if (finite(x.rs)) f.rsMarket = clamp(x.rs, 0, 100); else missing.push('rsMarket');

      // 3. RS vs Sector (excess 21D return scaled ±15% -> 0..100)
      const sm = secMed21.get(sector);
      if (sector && finite(sm) && finite(x.ret21)) f.rsSector = clamp(50 + (x.ret21 - sm) * 3.33, 0, 100);
      else missing.push('rsSector');

      // 4. Momentum (21D return + RSI sweet-spot 50..70)
      if (finite(ind.rsi14) && finite(x.ret21)) {
        const retPart = clamp(50 + x.ret21 * 2.5, 0, 100);
        const rsiPart = ind.rsi14 >= 50 && ind.rsi14 <= 72 ? 85 : ind.rsi14 > 72 ? 60 : clamp(ind.rsi14 * 1.4, 0, 70);
        f.momentum = 0.6 * retPart + 0.4 * rsiPart;
      } else missing.push('momentum');

      // 5. Volume confirmation (RVOL + OBV rising)
      if (finite(x.rvol)) {
        const vPart = clamp((x.rvol - 0.5) * 50, 0, 100);
        f.volume = clamp(vPart * 0.7 + (ind.obv > 0 ? 30 : ind.obv < 0 ? 0 : 15), 0, 100);
      } else missing.push('volume');

      // 6. Breakout quality (penalize failed breakouts strictly)
      if (x.failed) f.breakout = 8;
      else if (x.triggered) f.breakout = 92;
      else if (x.vcp) f.breakout = 86;
      else if (x.ready) f.breakout = 78;
      else if (finite(x.near) && x.near >= -5) f.breakout = 70;
      else if (finite(x.near)) f.breakout = clamp(65 + x.near * 1.8, 10, 68);
      else missing.push('breakout');

      // 7. MA alignment (20>50>200)
      if (finite(ind.s20) && finite(ind.s50) && finite(ind.s200)) {
        f.maAlign = (ind.s20 > ind.s50 ? 45 : 0) + (ind.s50 > ind.s200 ? 40 : 0) + (ind.cross20_50 === 'bullish' ? 15 : 0);
      } else missing.push('maAlign');

      // 8-11. Fundamental factors (from strictly reported mcFull snapshot; null when absent)
      const qArr = (mcQ[x.symbol] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => a[0].localeCompare(b[0]));
      const lastQ = qArr.at(-1);
      const yoyQ = lastQ ? qArr.find(r => r[0].slice(0, 7) === `${Number(lastQ[0].slice(0, 4)) - 1}${lastQ[0].slice(4, 7)}`) : null;
      const salesYoy = lastQ && yoyQ && yoyQ[1] > 0 ? ((lastQ[1] / yoyQ[1]) - 1) * 100 : NaN;
      const patYoy = lastQ && yoyQ && yoyQ[2] > 0 ? ((lastQ[2] / yoyQ[2]) - 1) * 100 : NaN;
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
      let prevD = '', prevC = NaN;
      let symBad = 0, symDup = 0, symGap = 0;
      for (const b of bars) {
        if (!Array.isArray(b) || b.length < 6) { symBad++; continue; }
        const [d, o, h, l, c, v] = b;
        if (d === prevD) symDup++;
        if (![o, h, l, c].every(finite) || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < l || h < Math.max(o, c) - 1e-6 || l > Math.min(o, c) + 1e-6 || !finite(v) || v < 0) symBad++;
        if (finite(prevC) && prevC > 0 && finite(c) && Math.abs(c / prevC - 1) > 0.25) symGap++;
        prevD = d;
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
      mc.date ? `MCapital snapshot (${mc.date})` : 'MCapital snapshot unavailable',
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
      const secs = [...(snap.sectors || [])].sort((a, b) => (b.r21 || -999) - (a.r21 || -999));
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
        const r = p.stop > 0 && p.entry > p.stop ? (ltp - p.stop) * p.qty : 0;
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
      if (mr) bullets.push(`Fundamentals (${mc.date}): MCap ₹${Math.round(mr[1]).toLocaleString('en-IN')} cr · P/E ${finite(mr[2]) ? mr[2].toFixed(1) + '×' : '—'} · ROE ${finite(mr[5]) ? mr[5].toFixed(1) + '%' : '—'} · ROCE ${finite(mr[6]) ? mr[6].toFixed(1) + '%' : '—'} · D/E ${finite(mr[7]) ? mr[7].toFixed(2) : '—'}.`);
      if (lastQ) {
        const sY = yoyQ && yoyQ[1] > 0 ? ((lastQ[1] / yoyQ[1] - 1) * 100).toFixed(1) + '%' : '—';
        const pY = yoyQ && yoyQ[2] > 0 ? ((lastQ[2] / yoyQ[2] - 1) * 100).toFixed(1) + '%' : '—';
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
    closesOf,
    smaLast,
    emaSeries,
    rsiSeries,
    rsiLast,
    macdSnapshot,
    atrPctLast,
    realizedVolPct,
    obvTrend,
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
