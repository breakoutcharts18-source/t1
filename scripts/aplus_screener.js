/* Breakout Charts T1 — A+ Swing Setups Screener, Objective Base Quality Engine & Volume Accumulation Classifier (BCAplus)
 * Implements Phases 1A–1D:
 *   - 100-pt Transparent Scoring Model (Research Hypothesis: Price 20 + Volume 15 + Base 15 + Fundamentals 20 + Sector 10 + Risk/Entry 20)
 *   - Objective Base Detection (VCP w/ individual contractions, Flat, Cup & Handle, HTF, 3WT, Ascending Triangle, Pullback, Retest, IPO Base, Uncertain)
 *   - Strict Non-Contaminating Baselines (pivot & volume averages computed on strictly completed prior sessions [0 .. n-2])
 *   - Volume/Accumulation Classifier (Potential accumulation, Breakout participation, Short-term speculative activity, Distribution, Insufficient evidence)
 *   - Configurable A+ Eligibility & 7 Opportunity Stages (EARLY WATCH, NEAR PIVOT, CONFIRMED BREAKOUT, RETEST, EXTENDED, FAILED, REVIEW)
 */
(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports ? require('./data_health_engine.js') : root.BCDataHealth,
    typeof module === 'object' && module.exports ? require('./earnings_engine.js') : root.BCEarnings
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCAplus = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (DH, EE) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const mean = arr => {
    let s = 0, n = 0;
    for (const v of arr) if (finite(v)) { s += v; n++; }
    return n ? s / n : NaN;
  };
  const smaAt = (closes, len, endIdx) => {
    if (endIdx + 1 < len || len <= 0) return NaN;
    let s = 0;
    for (let i = endIdx - len + 1; i <= endIdx; i++) {
      if (!finite(closes[i])) return NaN;
      s += closes[i];
    }
    return s / len;
  };
  const maxHigh = (bars, from, to) => {
    let m = -Infinity;
    for (let i = Math.max(0, from); i <= Math.min(bars.length - 1, to); i++) if (bars[i][2] > m) m = bars[i][2];
    return m === -Infinity ? NaN : m;
  };
  const minLow = (bars, from, to) => {
    let m = Infinity;
    for (let i = Math.max(0, from); i <= Math.min(bars.length - 1, to); i++) if (bars[i][3] < m) m = bars[i][3];
    return m === Infinity ? NaN : m;
  };

  const DEFAULT_ELIGIBILITY = Object.freeze({
    minPrice: 50,
    minTurnCr: 5,
    minRs: 85,
    maxOffHighPct: 15,
    maxAdrPct: 6,
    requireAbove50And200: true,
    require50Above200: true,
  });

  const SCORE_WEIGHTS = Object.freeze({
    price: 20,
    volume: 15,
    base: 15,
    fundamentals: 20,
    sector: 10,
    risk: 20,
  });

  const SCORE_DISCLAIMER = 'Research hypothesis score (0–100 across 6 independent pillars). Validate expectancy & win rate in Strategy Lab — a score of 90 is NOT a 90% probability of success.';

  function atrAt(bars, endIdx, period = 14) {
    if (endIdx < period) return NaN;
    let s = 0;
    for (let i = endIdx - period + 1; i <= endIdx; i++) {
      const h = bars[i][2], l = bars[i][3], pc = bars[i - 1][4];
      s += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    return s / period;
  }

  function mfi14(bars, endIdx) {
    if (endIdx < 14) return null;
    let pos = 0, neg = 0;
    for (let i = endIdx - 13; i <= endIdx; i++) {
      const tp = (bars[i][2] + bars[i][3] + bars[i][4]) / 3;
      const ptp = (bars[i - 1][2] + bars[i - 1][3] + bars[i - 1][4]) / 3;
      const flow = tp * (bars[i][5] || 0);
      if (tp > ptp) pos += flow;
      else if (tp < ptp) neg += flow;
    }
    if (pos + neg <= 0) return null;
    if (neg === 0) return 100;
    const ratio = pos / neg;
    return round(100 - (100 / (1 + ratio)), 1);
  }

  function obvTrend(bars, endIdx) {
    if (endIdx < 25) return { slope20: null, nearHigh63: false, newHighBeforePrice: false };
    const start = Math.max(0, endIdx - 90);
    const obv = new Array(endIdx - start + 1).fill(0);
    for (let i = 1; i < obv.length; i++) {
      const idx = start + i;
      const dir = bars[idx][4] > bars[idx - 1][4] ? 1 : (bars[idx][4] < bars[idx - 1][4] ? -1 : 0);
      obv[i] = obv[i - 1] + dir * (bars[idx][5] || 0);
    }
    const currObv = obv[obv.length - 1];
    const past20 = obv[Math.max(0, obv.length - 21)];
    const maxObv63 = Math.max(...obv.slice(-Math.min(63, obv.length), -1));
    const maxPrice63 = maxHigh(bars, Math.max(0, endIdx - 63), endIdx - 1);
    const nearHigh63 = finite(maxObv63) && currObv >= maxObv63 - Math.abs(maxObv63) * 0.005;
    const newHighBeforePrice = finite(maxObv63) && currObv > maxObv63 && finite(maxPrice63) && bars[endIdx][4] < maxPrice63;
    const avgVol = mean(bars.slice(Math.max(0, endIdx - 20), endIdx).map(b => b[5]));
    const normSlope = avgVol > 0 ? round((currObv - past20) / (avgVol * 20), 2) : null;
    return { slope20: normSlope, nearHigh63, newHighBeforePrice };
  }

  /* ---------- 1C. Objective Base Quality Engine (Strictly [0 .. n-2] baseline) ---------- */
  function analyzeBase(bars, opts = {}) {
    if (!Array.isArray(bars) || bars.length < 30) {
      return {
        pattern: 'Uncertain / Ambiguous',
        confidence: 'Low',
        reason: 'Insufficient bar history (< 30 sessions)',
        contractions: [],
        contractionCount: 0,
        isGenuineVcp: false,
        baseDuration: null,
        baseDepthPct: null,
        pivot: null,
        distanceToPivotPct: null,
        atrContractionRatio: null,
        rangeCompressionRatio: null,
        volumeContractionRatio: null,
        supportConsistencyPct: null,
        resistanceConsistencyPct: null,
        failedAttemptsCount: 0,
        overheadSupplyPct: null,
        structuralLow: null,
        trendPosition: 'Unavailable',
        score15: 0,
        unavailable: ['Complete price history'],
      };
    }

    const n = bars.length;
    const lastIdx = n - 1;
    const close = bars[lastIdx][4];
    const priorEnd = lastIdx - 1; // NEVER contaminate baseline with triggering bar lastIdx!

    // Locate base anchor high within strictly prior 15..110 completed sessions
    const searchStart = Math.max(0, priorEnd - 109);
    let leftPeakIdx = Math.max(0, priorEnd - 25);
    let leftPeakHi = -Infinity;
    for (let i = searchStart; i <= Math.max(searchStart, priorEnd - 4); i++) {
      if (bars[i][2] > leftPeakHi) {
        leftPeakHi = bars[i][2];
        leftPeakIdx = i;
      }
    }
    const baseStartIdx = leftPeakIdx;
    const baseDuration = Math.max(1, priorEnd - baseStartIdx + 1);
    const baseLow = minLow(bars, baseStartIdx, priorEnd);
    const baseDepthPct = leftPeakHi > 0 && finite(baseLow) ? round(((leftPeakHi - baseLow) / leftPeakHi) * 100, 1) : null;

    // Objective sequential contractions across completed base (up to 4 segments using progressive tightening)
    const contractions = [];
    const span = priorEnd - baseStartIdx + 1;
    if (span >= 15) {
      // Split base chronologically into up to 4 non-overlapping swing windows
      const segs = span >= 44 ? 4 : span >= 28 ? 3 : 2;
      const step = Math.floor(span / segs);
      const baseVolMean = mean(bars.slice(baseStartIdx, priorEnd + 1).map(b => b[5]));
      for (let k = 0; k < segs; k++) {
        const sIdx = baseStartIdx + k * step;
        const eIdx = k === segs - 1 ? priorEnd : Math.min(priorEnd, sIdx + step - 1);
        if (eIdx <= sIdx) continue;
        const hh = maxHigh(bars, sIdx, eIdx);
        const ll = minLow(bars, sIdx, eIdx);
        const depth = hh > 0 && finite(ll) ? round(((hh - ll) / hh) * 100, 1) : null;
        const segAtr = atrAt(bars, eIdx, Math.min(10, eIdx - sIdx + 1));
        const segVol = mean(bars.slice(sIdx, eIdx + 1).map(b => b[5]));
        contractions.push({
          index: contractions.length + 1,
          startIdx: sIdx,
          endIdx: eIdx,
          startDate: bars[sIdx][0],
          endDate: bars[eIdx][0],
          high: round(hh, 2),
          low: round(ll, 2),
          depthPct: depth,
          atrPct: finite(segAtr) && bars[eIdx][4] > 0 ? round((segAtr / bars[eIdx][4]) * 100, 2) : null,
          volRatio: baseVolMean > 0 && finite(segVol) ? round(segVol / baseVolMean, 2) : null,
        });
      }
    }

    // Also compute trailing 10/10/10 range contraction on strictly completed bars [..priorEnd]
    const w3Start = Math.max(0, priorEnd - 29);
    const seg10 = n >= 31 ? [
      [w3Start, Math.max(w3Start, priorEnd - 20)],
      [Math.max(0, priorEnd - 19), Math.max(0, priorEnd - 10)],
      [Math.max(0, priorEnd - 9), priorEnd],
    ].map(([a, b]) => {
      const hh = maxHigh(bars, a, b), ll = minLow(bars, a, b);
      return hh > 0 && finite(ll) ? round(((hh - ll) / hh) * 100, 1) : null;
    }) : [];

    // Check strict genuine decreasing contractions (either structural segments or 10D windows)
    let isGenuineVcp = false;
    if (contractions.length >= 2) {
      let strictlyTightening = true;
      for (let i = 1; i < contractions.length; i++) {
        if (!finite(contractions[i].depthPct) || !finite(contractions[i - 1].depthPct) ||
            contractions[i].depthPct >= contractions[i - 1].depthPct * 0.92) {
          strictlyTightening = false; break;
        }
      }
      if (strictlyTightening && contractions.at(-1).depthPct <= 11) isGenuineVcp = true;
    }
    if (!isGenuineVcp && seg10.length === 3 && seg10.every(finite) &&
        seg10[1] <= seg10[0] * 0.92 && seg10[2] <= seg10[1] * 0.92 && seg10[2] <= 8.5) {
      isGenuineVcp = true;
    }

    // Compression ratios (recent vs base start)
    const atrEarly = atrAt(bars, Math.min(priorEnd, baseStartIdx + 14), 10);
    const atrLate = atrAt(bars, priorEnd, 10);
    const atrContractionRatio = finite(atrEarly) && atrEarly > 0 && finite(atrLate) ? round(atrLate / atrEarly, 2) : null;

    const rangeEarly = mean(bars.slice(baseStartIdx, Math.min(priorEnd + 1, baseStartIdx + 10)).map(b => (b[2] - b[3]) / b[4] * 100));
    const rangeLate = mean(bars.slice(Math.max(0, priorEnd - 9), priorEnd + 1).map(b => (b[2] - b[3]) / b[4] * 100));
    const rangeCompressionRatio = finite(rangeEarly) && rangeEarly > 0 && finite(rangeLate) ? round(rangeLate / rangeEarly, 2) : null;

    const vol50 = mean(bars.slice(Math.max(0, priorEnd - 49), priorEnd + 1).map(b => b[5]));
    const vol5 = mean(bars.slice(Math.max(0, priorEnd - 4), priorEnd + 1).map(b => b[5]));
    const volumeContractionRatio = vol50 > 0 && finite(vol5) ? round(vol5 / vol50, 2) : null;

    // Pivot: prior right-side resistance / completed 20-session high strictly up to priorEnd
    const rightPivotWindow = bars.slice(Math.max(baseStartIdx, priorEnd - 19), priorEnd + 1);
    const pivot = maxHigh(bars, Math.max(baseStartIdx, priorEnd - 19), priorEnd);
    const distanceToPivotPct = finite(pivot) && pivot > 0 ? round(((close / pivot) - 1) * 100, 2) : null;

    // Resistance & support consistency (% of last 20 completed sessions clustered cleanly)
    const upperBandHits = finite(pivot) && pivot > 0 ? rightPivotWindow.filter(b => b[2] >= pivot * 0.96).length : 0;
    const resistanceConsistencyPct = rightPivotWindow.length ? round((upperBandHits / rightPivotWindow.length) * 100, 0) : null;
    const tightLow = minLow(bars, Math.max(baseStartIdx, priorEnd - 19), priorEnd);
    const supportHits = finite(tightLow) && tightLow > 0 ? rightPivotWindow.filter(b => b[4] >= tightLow * 1.005).length : 0;
    const supportConsistencyPct = rightPivotWindow.length ? round((supportHits / rightPivotWindow.length) * 100, 0) : null;

    // Failed breakout attempts over trailing 60 completed sessions
    let failedAttemptsCount = 0;
    for (let i = Math.max(21, priorEnd - 59); i <= priorEnd - 5; i++) {
      const p20 = maxHigh(bars, i - 20, i - 1);
      const prevP = maxHigh(bars, i - 21, i - 2);
      if (bars[i][4] >= p20 && bars[i - 1][4] < prevP) {
        let failed = false;
        for (let k = i + 1; k <= i + 5; k++) if (bars[k][4] < p20) { failed = true; break; }
        if (failed) failedAttemptsCount++;
      }
    }

    // Distance to nearest overhead supply above pivot across longer lookback
    const look252Hi = n >= 60 ? maxHigh(bars, Math.max(0, priorEnd - 251), priorEnd) : leftPeakHi;
    const overheadSupplyPct = finite(look252Hi) && look252Hi > close * 1.005
      ? round(((look252Hi / close) - 1) * 100, 1)
      : null;

    // Moving average trend context
    const cArr = bars.map(b => b[4]);
    const s20 = smaAt(cArr, 20, lastIdx), s50 = smaAt(cArr, 50, lastIdx), s150 = smaAt(cArr, 150, lastIdx), s200 = smaAt(cArr, 200, lastIdx);
    const s200Prev = smaAt(cArr, 200, Math.max(0, lastIdx - 20));
    let trendPosition = 'Base-Building';
    if (finite(s50) && finite(s200) && close > s50 && s50 > s200 && finite(s200Prev) && s200 > s200Prev) {
      trendPosition = finite(distanceToPivotPct) && distanceToPivotPct > 12 ? 'Stage 2 Extended' : 'Stage 2 Advancing';
    } else if (finite(s50) && close > s50) {
      trendPosition = 'Early Stage 2 / Emerging';
    } else if (finite(s200) && close < s200) {
      trendPosition = 'Stage 4 / Weak Below 200D';
    }

    // Structural stop low (final contraction low or 10D low before breakout)
    const lastContraction = contractions.at(-1);
    const structuralLow = lastContraction?.low && lastContraction.low < close
      ? lastContraction.low
      : minLow(bars, Math.max(0, priorEnd - 9), priorEnd);

    // Objective pattern classification
    const low60 = n >= 60 ? minLow(bars, Math.max(0, priorEnd - 59), priorEnd) : NaN;
    const priorLow40 = baseStartIdx >= 40 ? minLow(bars, baseStartIdx - 40, baseStartIdx) : NaN;
    const priorSurgePct = finite(leftPeakHi) && finite(priorLow40) && priorLow40 > 0 ? ((leftPeakHi / priorLow40) - 1) * 100 : 0;
    const swingThreeTight = !!opts.threeWeeksTight;
    const ipoDays = opts.listingAgeDays;

    // Ascending triangle: flat ceiling across recent 20 bars & >= 2 rising swing lows
    let ascendingTriangle = false;
    if (contractions.length >= 2) {
      const highsMatch = contractions.slice(-2).every(c => finite(c.high) && finite(pivot) && Math.abs(c.high / pivot - 1) <= 0.025);
      const risingLows = contractions.slice(-2).length === 2 && contractions.at(-1).low > contractions.at(-2).low * 1.01;
      if (highsMatch && risingLows) ascendingTriangle = true;
    }

    // Breakout retest: crossed pivot 2..12 sessions ago and now near pivot within [-1.5%, +2.5%] with lower vol
    let breakoutRetest = false;
    if (n >= 35 && finite(pivot)) {
      for (let k = Math.max(21, priorEnd - 11); k <= priorEnd - 2; k++) {
        const pK = maxHigh(bars, k - 20, k - 1);
        if (bars[k][4] >= pK && bars[k - 1][4] < maxHigh(bars, k - 21, k - 2)) {
          if (Math.abs((close / pK) - 1) <= 0.025 && bars[lastIdx][5] < bars[k][5] * 0.85 && close >= pK * 0.985) {
            breakoutRetest = true; break;
          }
        }
      }
    }

    // Pullback #1/#2 count vs SMA20/SMA50
    let pullbackLabel = null;
    if (finite(s50) && close >= s50 * 0.985 && (bars[lastIdx][3] <= s20 * 1.01 || bars[lastIdx][3] <= s50 * 1.01) && baseDepthPct !== null && baseDepthPct <= 20) {
      pullbackLabel = opts.isFirstPullback ? 'First Pullback' : 'Pullback to MA Support';
    }

    let pattern = 'Uncertain / Ambiguous';
    let confidence = 'Low';
    if (finite(ipoDays) && ipoDays >= 45 && ipoDays <= 180 && baseDuration >= 12 && finite(baseDepthPct) && baseDepthPct <= 28) {
      pattern = 'IPO Base'; confidence = 'Moderate';
    } else if (priorSurgePct >= 85 && baseDuration >= 8 && baseDuration <= 28 && finite(baseDepthPct) && baseDepthPct <= 25) {
      pattern = 'High Tight Flag'; confidence = 'High';
    } else if (swingThreeTight) {
      pattern = 'Three Weeks Tight'; confidence = 'High';
    } else if (breakoutRetest) {
      pattern = 'Breakout Retest'; confidence = 'Moderate';
    } else if (isGenuineVcp && baseDuration >= 15) {
      pattern = 'Volatility Contraction (VCP)'; confidence = 'High';
    } else if (ascendingTriangle) {
      pattern = 'Ascending Triangle'; confidence = 'Moderate';
    } else if (baseDuration >= 20 && finite(baseDepthPct) && baseDepthPct <= 15) {
      pattern = 'Flat Base'; confidence = 'High';
    } else if (baseDuration >= 25 && finite(baseDepthPct) && baseDepthPct > 15 && baseDepthPct <= 35 && contractions.length >= 2 && contractions.at(-1).depthPct <= 12) {
      pattern = 'Cup & Handle'; confidence = 'Moderate';
    } else if (pullbackLabel) {
      pattern = pullbackLabel; confidence = 'Moderate';
    } else if (finite(rangeLate) && rangeLate <= 4.5 && finite(baseDepthPct) && baseDepthPct <= 22) {
      pattern = 'Tight Consolidation'; confidence = 'Moderate';
    } else if (finite(baseDepthPct) && baseDepthPct > 35) {
      pattern = 'Loose / Wide Base'; confidence = 'Low';
    }

    // Score 0–15 pts for Base Quality
    let score15 = 0;
    if (isGenuineVcp) score15 += 6;
    else if (['Flat Base', 'High Tight Flag', 'Three Weeks Tight', 'Cup & Handle', 'Ascending Triangle'].includes(pattern)) score15 += 4.5;
    else if (['Breakout Retest', 'First Pullback', 'Tight Consolidation', 'IPO Base'].includes(pattern)) score15 += 3.5;

    if (finite(baseDepthPct)) {
      if (baseDepthPct <= 15) score15 += 3;
      else if (baseDepthPct <= 25) score15 += 2;
      else if (baseDepthPct <= 35) score15 += 1;
    }
    if (finite(volumeContractionRatio) && volumeContractionRatio <= 0.65) score15 += 2.5;
    else if (finite(volumeContractionRatio) && volumeContractionRatio <= 0.85) score15 += 1.5;

    if (finite(atrContractionRatio) && atrContractionRatio <= 0.78) score15 += 2;
    if (failedAttemptsCount === 0) score15 += 1.5;
    else if (failedAttemptsCount >= 2) score15 -= 2;

    return {
      pattern,
      confidence,
      baseDuration,
      baseStartDate: bars[baseStartIdx][0],
      baseDepthPct,
      contractions,
      contractionCount: contractions.length,
      seg10Ranges: seg10,
      isGenuineVcp,
      atrContractionRatio,
      rangeCompressionRatio,
      volumeContractionRatio,
      supportConsistencyPct,
      resistanceConsistencyPct,
      pivot: round(pivot, 2),
      distanceToPivotPct,
      failedAttemptsCount,
      overheadSupplyPct,
      structuralLow: round(structuralLow, 2),
      trendPosition,
      score15: clamp(round(score15, 1), 0, 15),
    };
  }

  /* ---------- 1B. Volume & Accumulation Classifier (Strictly completed prior baselines) ---------- */
  function analyzeVolume(bars, rawBars, deliveryInfo = null) {
    const useBars = Array.isArray(rawBars) && rawBars.length >= 25 ? rawBars : bars;
    if (!Array.isArray(useBars) || useBars.length < 25) {
      return {
        classification: 'Insufficient evidence',
        rvol10: null, rvol20: null, rvol50: null,
        udvr20: null, udvr50: null, accumDays20: 0, distDays20: 0,
        volDryUpRatio: null, pocketPivot: false, obvTrend: null, mfi14: null,
        deliveryPct: null, deliveryAvg20: null, deliveryRatio: null,
        evidence: ['Price-volume history shorter than 25 sessions'],
        score15: 0,
        note: 'Volume behavior alone never confirms institutional buying without ownership disclosures.',
      };
    }

    const n = useBars.length;
    const last = n - 1;
    const prevEnd = last - 1; // Strictly exclude triggering bar from baseline!
    const vLast = useBars[last][5];
    const avg10 = mean(useBars.slice(Math.max(0, prevEnd - 9), prevEnd + 1).map(b => b[5]));
    const avg20 = mean(useBars.slice(Math.max(0, prevEnd - 19), prevEnd + 1).map(b => b[5]));
    const avg50 = n >= 52 ? mean(useBars.slice(Math.max(0, prevEnd - 49), prevEnd + 1).map(b => b[5])) : avg20;

    const rvol10 = avg10 > 0 ? round(vLast / avg10, 2) : null;
    const rvol20 = avg20 > 0 ? round(vLast / avg20, 2) : null;
    const rvol50 = avg50 > 0 ? round(vLast / avg50, 2) : null;

    let upVol20 = 0, dnVol20 = 0, upVol50 = 0, dnVol50 = 0, accumDays20 = 0, distDays20 = 0, lowVolPullbacks = 0, highVolAdvances = 0;
    for (let i = Math.max(1, n - 50); i < n; i++) {
      const chg = (useBars[i][4] / useBars[i - 1][4] - 1) * 100;
      const vol = useBars[i][5] || 0;
      const prevVol = useBars[i - 1][5] || 0;
      if (chg >= 0.2) upVol50 += vol;
      else if (chg <= -0.2) dnVol50 += vol;
      if (i >= n - 20) {
        if (chg >= 0.2) {
          upVol20 += vol;
          if (vol > prevVol && avg20 > 0 && vol >= avg20 * 1.1) accumDays20++;
          if (chg >= 2.0 && avg20 > 0 && vol >= avg20 * 1.5) highVolAdvances++;
        } else if (chg <= -0.2) {
          dnVol20 += vol;
          if (vol > prevVol && avg20 > 0 && vol >= avg20 * 1.0) distDays20++;
          if (avg20 > 0 && vol <= avg20 * 0.75) lowVolPullbacks++;
        }
      }
    }
    const udvr20 = dnVol20 > 0 ? round(upVol20 / dnVol20, 2) : (upVol20 > 0 ? 3.0 : null);
    const udvr50 = dnVol50 > 0 ? round(upVol50 / dnVol50, 2) : (upVol50 > 0 ? 3.0 : null);

    const vol5 = mean(useBars.slice(Math.max(0, prevEnd - 4), prevEnd + 1).map(b => b[5]));
    const volDryUpRatio = avg50 > 0 && finite(vol5) ? round(vol5 / avg50, 2) : null;

    // Pocket pivot on recent 1-3 bars: up close with volume > max down-day volume in preceding 10 sessions
    let pocketPivot = false;
    for (let idx = Math.max(11, n - 3); idx <= last; idx++) {
      if (useBars[idx][4] <= useBars[idx - 1][4] || useBars[idx][4] < useBars[idx][1]) continue;
      let maxDn = 0;
      for (let k = idx - 10; k < idx; k++) {
        if (useBars[k][4] < useBars[k - 1][4]) maxDn = Math.max(maxDn, useBars[k][5]);
      }
      if (maxDn > 0 && useBars[idx][5] > maxDn) { pocketPivot = true; break; }
    }

    const obv = obvTrend(useBars, last);
    const mfi = mfi14(useBars, last);

    const delPct = finite(Number(deliveryInfo?.deliveryPct)) ? round(Number(deliveryInfo.deliveryPct), 1) : null;
    const delAvg = finite(Number(deliveryInfo?.avgDeliveryPct20)) ? round(Number(deliveryInfo.avgDeliveryPct20), 1) : null;
    const delRatio = finite(delPct) && finite(delAvg) && delAvg > 0 ? round(delPct / delAvg, 2) : null;

    const evidence = [];
    if (finite(rvol20) && rvol20 >= 1.5 && useBars[last][4] >= useBars[last - 1][4]) evidence.push(`Breakout/up volume ${rvol20}× 20D prior avg`);
    if (finite(udvr20) && udvr20 >= 1.3) evidence.push(`Up/Down Vol 20D ${udvr20}× (${accumDays20} accum vs ${distDays20} dist days)`);
    if (finite(volDryUpRatio) && volDryUpRatio <= 0.65) evidence.push(`Volume dry-up ${(volDryUpRatio * 100).toFixed(0)}% of 50D prior avg`);
    if (pocketPivot) evidence.push('Pocket pivot behaviour in recent 3 sessions');
    if (obv.newHighBeforePrice) evidence.push('OBV hitting 63D high before price');
    else if (obv.nearHigh63) evidence.push('OBV holding near 63D peak');
    if (finite(delPct)) evidence.push(`NSE delivery ${delPct}%${delRatio >= 1.2 ? ` (${delRatio}× 20D avg)` : ''}`);
    if (distDays20 >= 5) evidence.push(`Elevated distribution (${distDays20} heavy down sessions in 20D)`);

    // 5-class evidence classification
    const dayChg = useBars[last - 1][4] > 0 ? (useBars[last][4] / useBars[last - 1][4] - 1) * 100 : 0;
    let classification = 'Insufficient evidence';
    if (distDays20 >= 5 || (finite(udvr20) && udvr20 < 0.78 && distDays20 > accumDays20 + 1)) {
      classification = 'Distribution';
    } else if (finite(rvol20) && rvol20 >= 1.5 && dayChg > 1 && (!finite(delRatio) || delRatio >= 0.85)) {
      classification = finite(delPct) && delPct < 25 && dayChg >= 5 ? 'Short-term speculative activity' : 'Breakout participation';
    } else if (accumDays20 >= distDays20 && ((finite(udvr20) && udvr20 >= 1.2) || pocketPivot || obv.nearHigh63 || (finite(volDryUpRatio) && volDryUpRatio <= 0.7 && lowVolPullbacks >= 2))) {
      classification = 'Potential accumulation';
    } else if (finite(rvol20) && rvol20 >= 2.2 && (finite(delPct) ? delPct < 25 : dayChg > 4)) {
      classification = 'Short-term speculative activity';
    }

    let score15 = 0;
    if (classification === 'Breakout participation') score15 += 5;
    else if (classification === 'Potential accumulation') score15 += 4;
    else if (classification === 'Short-term speculative activity') score15 += 1.5;

    if (finite(udvr20) && udvr20 >= 1.4) score15 += 3;
    else if (finite(udvr20) && udvr20 >= 1.15) score15 += 1.5;
    if (pocketPivot) score15 += 2.5;
    if (finite(volDryUpRatio) && volDryUpRatio <= 0.65) score15 += 2;
    if (obv.nearHigh63) score15 += 1.5;
    if (finite(mfi) && mfi >= 55 && mfi <= 82) score15 += 1;
    if (finite(delPct) && delPct >= 45 && delRatio >= 1.1) score15 += 1.5;
    if (classification === 'Distribution') score15 = Math.max(0, score15 - 6);

    return {
      classification,
      rvol10, rvol20, rvol50,
      udvr20, udvr50, accumDays20, distDays20,
      highVolAdvances, lowVolPullbacks,
      volDryUpRatio,
      pocketPivot,
      obvSlope20: obv.slope20,
      obvNearHigh63: obv.nearHigh63,
      obvNewHighBeforePrice: obv.newHighBeforePrice,
      mfi14: mfi,
      deliveryPct: delPct,
      deliveryAvg20: delAvg,
      deliveryRatio: delRatio,
      evidence,
      score15: clamp(round(score15, 1), 0, 15),
      note: 'Volume & delivery metrics indicate trading participation, never confirmed institutional intent alone.',
    };
  }

  const PATTERN_CODES = [
    'Uncertain / Ambiguous', 'Volatility Contraction (VCP)', 'Flat Base', 'Cup & Handle',
    'High Tight Flag', 'Three Weeks Tight', 'Ascending Triangle', 'Pullback to MA Support',
    'Breakout Retest', 'IPO / New-Listing Base', 'Tight Consolidation', 'First Pullback',
  ];
  const CONF_CODES = ['Low', 'Moderate', 'High', 'Snapshot Proxy'];
  const TREND_CODES = ['Unavailable', 'Developing', 'Stage 2', 'Stage 2 Advancing'];
  const VOL_CODES = [
    'Insufficient evidence', 'Potential accumulation', 'Breakout participation',
    'Short-term speculative activity', 'Distribution',
  ];
  const enc = (arr, v) => { const i = arr.indexOf(v); return i >= 0 ? i : v; };
  const dec = (arr, v) => (typeof v === 'number' && v >= 0 && v < arr.length ? arr[v] : v);

  function packPrecomputed(p) {
    if (!p || !p.base || !p.volume) return null;
    const b = p.base, v = p.volume;
    return [
      2,
      p.barsCount ?? null,
      p.rising50 === null || p.rising50 === undefined ? null : (p.rising50 ? 1 : 0),
      p.ret10 ?? null,
      p.offAthPct ?? null,
      p.upBar === null || p.upBar === undefined ? null : (p.upBar ? 1 : 0),
      p.s150 ?? null,
      enc(PATTERN_CODES, b.pattern),
      enc(CONF_CODES, b.confidence),
      b.baseDuration ?? null,
      b.baseDepthPct ?? null,
      b.contractionCount ?? 0,
      b.isGenuineVcp ? 1 : 0,
      b.atrContractionRatio ?? null,
      b.rangeCompressionRatio ?? null,
      b.volumeContractionRatio ?? null,
      b.pivot ?? null,
      b.distanceToPivotPct ?? null,
      b.failedAttemptsCount ?? 0,
      b.overheadSupplyPct ?? null,
      b.structuralLow ?? null,
      enc(TREND_CODES, b.trendPosition),
      b.score15 ?? 0,
      enc(VOL_CODES, v.classification),
      v.rvol10 ?? null,
      v.rvol20 ?? null,
      v.udvr20 ?? null,
      v.udvr50 ?? null,
      v.accumDays20 ?? null,
      v.distDays20 ?? null,
      v.volDryUpRatio ?? null,
      v.pocketPivot ? 1 : 0,
      v.obvSlope20 ?? null,
      v.obvNearHigh63 ? 1 : 0,
      v.obvNewHighBeforePrice ? 1 : 0,
      v.mfi14 ?? null,
      v.deliveryPct ?? null,
      v.deliveryAvg20 ?? null,
      v.deliveryRatio ?? null,
      v.score15 ?? 0,
      Array.isArray(v.evidence) ? v.evidence.slice(0, 3) : [],
    ];
  }

  function unpackPrecomputed(raw) {
    if (!raw) return null;
    if (!Array.isArray(raw)) return raw.base && raw.volume ? raw : null;
    if (raw[0] !== 2 || raw.length < 40) return null;
    return {
      v: 't1-aplus-r2',
      barsCount: raw[1],
      rising50: raw[2] === null ? null : !!raw[2],
      ret10: raw[3],
      offAthPct: raw[4],
      upBar: raw[5] === null ? null : !!raw[5],
      s150: raw[6],
      base: {
        pattern: dec(PATTERN_CODES, raw[7]),
        confidence: dec(CONF_CODES, raw[8]),
        baseDuration: raw[9],
        baseDepthPct: raw[10],
        contractionCount: raw[11],
        isGenuineVcp: !!raw[12],
        atrContractionRatio: raw[13],
        rangeCompressionRatio: raw[14],
        volumeContractionRatio: raw[15],
        pivot: raw[16],
        distanceToPivotPct: raw[17],
        failedAttemptsCount: raw[18],
        overheadSupplyPct: raw[19],
        structuralLow: raw[20],
        trendPosition: dec(TREND_CODES, raw[21]),
        score15: raw[22],
      },
      volume: {
        classification: dec(VOL_CODES, raw[23]),
        rvol10: raw[24],
        rvol20: raw[25],
        udvr20: raw[26],
        udvr50: raw[27],
        accumDays20: raw[28],
        distDays20: raw[29],
        volDryUpRatio: raw[30],
        pocketPivot: !!raw[31],
        obvSlope20: raw[32],
        obvNearHigh63: !!raw[33],
        obvNewHighBeforePrice: !!raw[34],
        mfi14: raw[35],
        deliveryPct: raw[36],
        deliveryAvg20: raw[37],
        deliveryRatio: raw[38],
        score15: raw[39],
        evidence: Array.isArray(raw[40]) ? raw[40] : [],
      },
    };
  }

  /* ---------- 1A + 1D Full A+ Swing Setup Scorer ---------- */
  function evaluateStock(sym, {
    tech,
    bars = null,
    rawBars = null,
    scanRow = null,
    precomputed = null,
    earnings = null,
    sectorInfo = null,
    industryMedianRet21 = null,
    benchBars = null,
    deliveryInfo = null,
    redFlags = null,
    nextResultsDate = null,
    latestSession = null,
    eligibilityCfg = {},
  } = {}) {
    if (!tech) return null;
    const cfg = { ...DEFAULT_ELIGIBILITY, ...eligibilityCfg };
    const pre = unpackPrecomputed(precomputed) || unpackPrecomputed(scanRow?.aplus);
    const hasPre = !!(pre && pre.base && pre.volume);
    const close = Number(tech.close);
    const rs = finite(tech.rs) ? tech.rs : (finite(scanRow?.rs) ? scanRow.rs : null);
    const rsDelta21 = finite(tech.rsDelta) ? tech.rsDelta : null;
    const cArr = Array.isArray(bars) ? bars.map(b => b[4]) : null;
    const n = Array.isArray(bars) ? bars.length : (finite(pre?.barsCount) ? pre.barsCount : (tech.n || 0));
    const s20 = finite(tech.s20) ? tech.s20 : (finite(pre?.s20) ? pre.s20 : (cArr ? smaAt(cArr, 20, cArr.length - 1) : NaN));
    const s50 = finite(tech.s50) ? tech.s50 : (finite(pre?.s50) ? pre.s50 : (cArr ? smaAt(cArr, 50, cArr.length - 1) : NaN));
    const s150 = finite(scanRow?.s150) ? scanRow.s150 : (finite(pre?.s150) ? pre.s150 : (cArr && cArr.length >= 150 ? smaAt(cArr, 150, cArr.length - 1) : NaN));
    const s200 = finite(tech.s200) ? tech.s200 : (finite(pre?.s200) ? pre.s200 : (cArr ? smaAt(cArr, 200, cArr.length - 1) : NaN));
    const s50Prev = cArr && cArr.length >= 70 ? smaAt(cArr, 50, cArr.length - 21) : NaN;
    const rising50 = typeof pre?.rising50 === 'boolean'
      ? pre.rising50
      : (finite(s50) && finite(s50Prev) ? s50 > s50Prev : (finite(tech.ret21) ? tech.ret21 > 0 : null));
    const rising200 = !!tech.rising || !!scanRow?.minervini?.checks?.rising200;
    const maAligned = finite(s20) && finite(s50) && finite(s200) && close > s20 && s20 > s50 && s50 > s200;
    const above50And200 = finite(s50) && finite(s200) && close > s50 && close > s200;
    const sma50Above200 = finite(s50) && finite(s200) && s50 > s200;

    const near52Pct = finite(tech.near) ? tech.near : (finite(scanRow?.fromHigh) ? scanRow.fromHigh : NaN);
    const offAthPct = finite(pre?.offAthPct)
      ? pre.offAthPct
      : (Array.isArray(bars) && bars.length >= 252
          ? round(((close / Math.max(...bars.map(b => b[2]))) - 1) * 100, 1)
          : null);

    // 5/10/21-session returns & benchmark-relative strength
    const ret5 = finite(scanRow?.ret5) ? scanRow.ret5 : (bars && bars.length >= 6 ? round((close / bars[bars.length - 6][4] - 1) * 100, 2) : null);
    const ret10 = finite(pre?.ret10) ? pre.ret10 : (bars && bars.length >= 11 ? round((close / bars[bars.length - 11][4] - 1) * 100, 2) : null);
    const ret21 = finite(tech.ret21) ? tech.ret21 : (bars && bars.length >= 22 ? round((close / bars[bars.length - 22][4] - 1) * 100, 2) : null);
    const vsIndustry21 = finite(ret21) && finite(industryMedianRet21) ? round(ret21 - industryMedianRet21, 1) : null;

    // RS line breakout & down-market resilience when benchmark OHLCV loaded
    let rsLineBreakout = false;
    let rsNewHighBeforePrice = false;
    let downMarketAlpha = null;
    let rsDelta5 = null, rsDelta10 = null;
    if (Array.isArray(bars) && bars.length >= 65 && Array.isArray(benchBars) && benchBars.length >= 65) {
      const bMap = new Map(benchBars.map(r => [r[0], r[4]]));
      const rsSeries = [];
      const downStock = [], downBench = [];
      for (let i = Math.max(0, bars.length - 252); i < bars.length; i++) {
        const bc = bMap.get(bars[i][0]);
        if (bc > 0) rsSeries.push({ i, d: bars[i][0], ratio: bars[i][4] / bc });
        if (i > 0) {
          const pbc = bMap.get(bars[i - 1][0]);
          if (bc > 0 && pbc > 0) {
            const br = (bc / pbc - 1) * 100;
            const sr = (bars[i][4] / bars[i - 1][4] - 1) * 100;
            if (br <= -0.5 && rsSeries.length >= 1) {
              downStock.push(sr); downBench.push(br);
            }
          }
        }
      }
      if (rsSeries.length >= 30) {
        const curR = rsSeries.at(-1).ratio;
        const maxR63 = Math.max(...rsSeries.slice(-63, -1).map(x => x.ratio));
        rsLineBreakout = curR > maxR63;
        const maxP63 = maxHigh(bars, Math.max(0, bars.length - 63), bars.length - 2);
        rsNewHighBeforePrice = rsLineBreakout && finite(maxP63) && close < maxP63 * 0.99;
        if (rsSeries.length >= 11) rsDelta10 = round((curR / rsSeries[rsSeries.length - 11].ratio - 1) * 100, 1);
        if (rsSeries.length >= 6) rsDelta5 = round((curR / rsSeries[rsSeries.length - 6].ratio - 1) * 100, 1);
      }
      if (downStock.length >= 4) {
        downMarketAlpha = round(mean(downStock) - mean(downBench), 2);
      }
    }

    const adr = finite(tech.adr) ? tech.adr : (finite(scanRow?.adr20) ? scanRow.adr20 : null);
    const turn = finite(tech.turn) ? tech.turn : null;

    // Base Analysis & Volume Analysis (prefer precomputed full-build evidence so chart caching never alters scores)
    const historyBasis = hasPre
      ? 'precomputed_full_build'
      : (Array.isArray(bars) && bars.length >= 30 ? 'live_bars' : 'snapshot_proxy');

    const base = hasPre
      ? {
          contractions: [],
          unavailable: [],
          ...pre.base,
          trendPosition: pre.base.trendPosition || (maAligned ? 'Stage 2 Advancing' : above50And200 ? 'Stage 2' : 'Developing'),
        }
      : (Array.isArray(bars) && bars.length >= 30
        ? analyzeBase(bars, {
            threeWeeksTight: !!tech.swing?.three,
            listingAgeDays: scanRow?.listing?.ageDays ?? null,
            isFirstPullback: !!tech.swing?.pull,
          })
        : {
            // Summary fallback when neither precomputed scan evidence nor full history exists
            pattern: tech.vcp ? 'Volatility Contraction (VCP)' : tech.swing?.three ? 'Three Weeks Tight' : tech.swing?.pull ? 'First Pullback' : tech.tight ? 'Tight Consolidation' : 'Uncertain / Ambiguous',
            confidence: 'Snapshot Proxy',
            baseDuration: null,
            baseDepthPct: finite(tech.swing?.depth) ? round(tech.swing.depth, 1) : null,
            contractions: [],
            contractionCount: 0,
            isGenuineVcp: !!tech.vcp,
            atrContractionRatio: null,
            rangeCompressionRatio: null,
            volumeContractionRatio: finite(tech.vol) ? round(tech.vol, 2) : null,
            supportConsistencyPct: null,
            resistanceConsistencyPct: null,
            pivot: finite(tech.pivot) ? round(tech.pivot, 2) : null,
            distanceToPivotPct: finite(tech.gap) ? round(tech.gap, 2) : null,
            failedAttemptsCount: tech.failed ? 1 : 0,
            overheadSupplyPct: finite(near52Pct) && near52Pct < -1 ? round(-near52Pct, 1) : null,
            structuralLow: finite(tech.swing?.low) ? round(tech.swing.low, 2) : null,
            trendPosition: maAligned ? 'Stage 2 Advancing' : above50And200 ? 'Stage 2' : 'Developing',
            score15: clamp(round((tech.vcp ? 9.5 : tech.swing?.three || tech.swing?.pull ? 8.5 : tech.tight ? 6.5 : 3) + (finite(tech.dry) ? (tech.dry ? 2.5 : 0) : 0), 1), 0, 15),
          });

    const volume = hasPre
      ? {
          evidence: [],
          note: 'Precomputed from adjusted prices and raw NSE volume during full-data EOD build.',
          ...pre.volume,
        }
      : (Array.isArray(bars) && bars.length >= 25
        ? analyzeVolume(bars, rawBars, deliveryInfo)
        : {
            classification: tech.triggered && finite(tech.rvol) && tech.rvol >= 1.5 ? 'Breakout participation'
              : (tech.dry && finite(tech.udvr) && tech.udvr >= 1.2) ? 'Potential accumulation'
              : finite(tech.rvol) && tech.rvol >= 2.2 ? 'Short-term speculative activity'
              : 'Insufficient evidence',
            rvol10: null,
            rvol20: finite(tech.rvol) ? round(tech.rvol, 2) : null,
            rvol50: finite(scanRow?.rvol50) ? round(scanRow.rvol50, 2) : null,
            udvr20: finite(scanRow?.upDownVolumeRatio) ? round(scanRow.upDownVolumeRatio, 2) : null,
            udvr50: null, accumDays20: null, distDays20: null,
            volDryUpRatio: finite(tech.vol) ? round(tech.vol, 2) : null,
            pocketPivot: false, obvSlope20: null, obvNearHigh63: false, obvNewHighBeforePrice: false, mfi14: null,
            deliveryPct: finite(Number(deliveryInfo?.deliveryPct)) ? round(Number(deliveryInfo.deliveryPct), 1) : null,
            deliveryAvg20: null, deliveryRatio: null,
            evidence: [
              finite(tech.rvol) ? `RVOL20 ${round(tech.rvol, 2)}×` : 'RVOL unavailable',
              tech.dry ? 'Volume dry-up present' : null,
              finite(Number(deliveryInfo?.deliveryPct)) ? `Delivery ${round(Number(deliveryInfo.deliveryPct), 1)}%` : null,
            ].filter(Boolean),
            score15: clamp(round((finite(tech.rvol) && tech.rvol >= 1.5 && (tech.change ?? 0) > 0 ? 5 : 2) + (tech.dry ? 3 : 0) + (finite(scanRow?.upDownVolumeRatio) && scanRow.upDownVolumeRatio >= 1.2 ? 3 : 0), 1), 0, 15),
            note: 'Computed from EOD summary (precomputed full-build evidence unavailable).',
          });

    // Emerging Leaders detection BEFORE reaching RS >= 85
    const emergingLeader = !!(!tech.stale && !tech.failed && rs !== null && rs >= 55 && rs < cfg.minRs &&
      above50And200 &&
      ((finite(rsDelta21) && rsDelta21 >= 7) || (finite(rsDelta10) && rsDelta10 >= 4) || rsNewHighBeforePrice));

    // Pillar 1: Price Strength (0–20 pts)
    let pricePts = 0;
    const priceReasons = [];
    if (rs !== null) {
      if (rs >= 92) { pricePts += 7; priceReasons.push(`RS ${rs} (+7)`); }
      else if (rs >= 85) { pricePts += 5.5; priceReasons.push(`RS ${rs} (+5.5)`); }
      else if (rs >= 75) { pricePts += 3.5; priceReasons.push(`RS ${rs} (+3.5)`); }
      else if (rs >= 60) { pricePts += 1.5; priceReasons.push(`RS ${rs} (+1.5)`); }
    }
    if (maAligned) { pricePts += 4; priceReasons.push('MA stack C>20>50>200 (+4)'); }
    else if (above50And200) { pricePts += 2.5; priceReasons.push('C>50 & 200 SMA (+2.5)'); }
    if (rising200) { pricePts += 2; priceReasons.push('200 SMA rising (+2)'); }
    if (finite(near52Pct) && near52Pct >= -6) { pricePts += 3; priceReasons.push(`Within ${Math.abs(near52Pct).toFixed(1)}% of 52W High (+3)`); }
    else if (finite(near52Pct) && near52Pct >= -15) { pricePts += 2; priceReasons.push(`Within ${Math.abs(near52Pct).toFixed(1)}% of 52W High (+2)`); }
    if (finite(rsDelta21) && rsDelta21 >= 5) { pricePts += 2; priceReasons.push(`RS Δ21 +${rsDelta21} (+2)`); }
    if (rsLineBreakout || (finite(downMarketAlpha) && downMarketAlpha >= 0.8)) {
      pricePts += 2;
      priceReasons.push(rsNewHighBeforePrice ? 'RS new high before price (+2)' : 'Down-market / RS resilience (+2)');
    }
    pricePts = clamp(round(pricePts, 1), 0, 20);

    // Pillar 4: Fundamentals & Earnings Quality (0–20 pts)
    let fundPts = 0;
    const fundReasons = [];
    const ea = earnings;
    if (ea && ea.latestQuarter) {
      if (finite(ea.growth.epsYoy) && ea.growth.epsYoy >= 25) { fundPts += 6; fundReasons.push(`EPS YoY +${ea.growth.epsYoy}% (+6)`); }
      else if (finite(ea.growth.epsYoy) && ea.growth.epsYoy >= 12) { fundPts += 3.5; fundReasons.push(`EPS YoY +${ea.growth.epsYoy}% (+3.5)`); }
      if (finite(ea.growth.revYoy) && ea.growth.revYoy >= 18) { fundPts += 4; fundReasons.push(`Sales YoY +${ea.growth.revYoy}% (+4)`); }
      else if (finite(ea.growth.revYoy) && ea.growth.revYoy >= 10) { fundPts += 2; fundReasons.push(`Sales YoY +${ea.growth.revYoy}% (+2)`); }
      if (ea.acceleration.epsAccelerating || ea.acceleration.salesAccelerating) { fundPts += 3.5; fundReasons.push('Earnings/Sales accelerating (+3.5)'); }
      if (ea.acceleration.marginExpanding) { fundPts += 2; fundReasons.push('OPM expanding (+2)'); }
      if (finite(ea.capital.roce) && ea.capital.roce >= 18) { fundPts += 2; fundReasons.push(`ROCE ${ea.capital.roce}% (+2)`); }
      if (ea.highSeverityCount === 0 && ea.qualityFlags.length <= 1) { fundPts += 2.5; fundReasons.push('Clean earnings quality (+2.5)'); }
      else if (ea.highSeverityCount > 0) { fundPts = Math.max(0, fundPts - 4); fundReasons.push('Accounting/governance flags (−4)'); }
    } else if (scanRow?.fundamentals) {
      const f = scanRow.fundamentals;
      if (finite(f.epsYoy) && f.epsYoy >= 20) fundPts += 6;
      else if (finite(f.epsYoy) && f.epsYoy >= 10) fundPts += 3;
      if (finite(f.revenueYoy) && f.revenueYoy >= 15) fundPts += 4;
      if (finite(f.ttmEpsGrowth) && f.ttmEpsGrowth >= 20) fundPts += 4;
    }
    fundPts = clamp(round(fundPts, 1), 0, 20);

    // Pillar 5: Sector Leadership (0–10 pts)
    let sectorPts = 0;
    const sectorReasons = [];
    if (sectorInfo) {
      if (sectorInfo.quadrant === 'Leading') { sectorPts += 6; sectorReasons.push('Sector Leading (+6)'); }
      else if (sectorInfo.quadrant === 'Improving') { sectorPts += 5; sectorReasons.push('Sector Improving (+5)'); }
      else if (sectorInfo.quadrant === 'Weakening') { sectorPts += 2; }
      if (finite(sectorInfo.rank) && sectorInfo.rank <= 6) { sectorPts += 2.5; sectorReasons.push(`Sector rank #${sectorInfo.rank} (+2.5)`); }
      else if (finite(sectorInfo.rank) && sectorInfo.rank <= 12) { sectorPts += 1.5; }
      if (finite(vsIndustry21) && vsIndustry21 >= 4) { sectorPts += 1.5; sectorReasons.push(`Outperforming peers +${vsIndustry21}% (+1.5)`); }
    }
    sectorPts = clamp(round(sectorPts, 1), 0, 10);

    // Pillar 6: Trade Risk & Entry Quality (0–20 pts) — NEVER artificially reduces displayed stop risk!
    const pivot = base.pivot;
    const structuralLow = finite(base.structuralLow) && base.structuralLow > 0 && base.structuralLow < close
      ? base.structuralLow
      : (finite(s20) && s20 < close ? round(s20, 2) : null);
    const trueRiskPct = finite(structuralLow) && structuralLow < close ? round(((close - structuralLow) / close) * 100, 2) : null;
    const gapPct = finite(base.distanceToPivotPct) ? base.distanceToPivotPct : (finite(tech.gap) ? tech.gap : null);
    const rvol = volume.rvol20;

    // Event blackout check
    let upcomingResultsDays = null;
    if (nextResultsDate && latestSession) {
      const diff = DH?.calendarDaysBetween ? DH.calendarDaysBetween(latestSession, nextResultsDate) : null;
      if (diff !== null && diff >= 0) upcomingResultsDays = diff;
    }

    let riskPts = 0;
    const riskReasons = [];
    if (finite(trueRiskPct)) {
      if (trueRiskPct <= 6.5) { riskPts += 7; riskReasons.push(`Tight structural stop ${trueRiskPct}% (+7)`); }
      else if (trueRiskPct <= 9.5) { riskPts += 5; riskReasons.push(`Moderate structural stop ${trueRiskPct}% (+5)`); }
      else if (trueRiskPct <= 13) { riskPts += 2.5; riskReasons.push(`Wide structural stop ${trueRiskPct}% (+2.5)`); }
      else riskReasons.push(`Excessive stop ${trueRiskPct}% (+0)`);
    }
    if (finite(gapPct) && gapPct >= -4.5 && gapPct <= 3.0) { riskPts += 6; riskReasons.push(`Actionable entry zone ${gapPct >= 0 ? '+' : ''}${gapPct}% (+6)`); }
    else if (finite(gapPct) && gapPct >= -8 && gapPct < -4.5) { riskPts += 3.5; riskReasons.push(`Building toward pivot ${gapPct}% (+3.5)`); }

    if (finite(turn) && turn >= 20) { riskPts += 4; riskReasons.push(`Deep liquidity ₹${round(turn, 0)}Cr (+4)`); }
    else if (finite(turn) && turn >= cfg.minTurnCr) { riskPts += 3; riskReasons.push(`Liquidity ₹${round(turn, 1)}Cr (+3)`); }

    if (base.overheadSupplyPct === null || (finite(trueRiskPct) && base.overheadSupplyPct >= trueRiskPct * 1.8)) {
      riskPts += 3; riskReasons.push('Clear headroom above pivot (+3)');
    }
    if (upcomingResultsDays !== null && upcomingResultsDays <= 5) {
      riskPts = Math.max(0, riskPts - 5);
      riskReasons.push(`Results event risk in ${upcomingResultsDays}d (−5)`);
    }
    const rfLevel = redFlags?.level || 'CLEAN';
    const rfSevere = rfLevel === 'CRITICAL' || rfLevel === 'HIGH' || rfLevel === 'ELEVATED';
    if (rfSevere) {
      riskPts = Math.max(0, riskPts - 12);
      riskReasons.push(`Governance/Financial Red Flag (${rfLevel}) (−12)`);
    }
    riskPts = clamp(round(riskPts, 1), 0, 20);

    const pillarScores = {
      price: pricePts,
      volume: volume.score15,
      base: base.score15,
      fundamentals: fundPts,
      sector: sectorPts,
      risk: riskPts,
    };
    const totalScore = clamp(Math.round(pricePts + volume.score15 + base.score15 + fundPts + sectorPts + riskPts), 0, 100);

    // Eligibility Checks (1D rules)
    const missingInputs = [];
    if (rs === null) missingInputs.push('RS rank');
    if (!finite(turn)) missingInputs.push('ADTV20');
    if (!finite(adr)) missingInputs.push('ADR20');
    if (!ea?.latestQuarter && !scanRow?.fundamentals?.latestQuarter) missingInputs.push('Quarterly results');
    if (volume.deliveryPct === null) missingInputs.push('Delivery %');

    const failReasons = [];
    const staleBlocked = !!(tech.stale || (latestSession && tech.date && tech.date < latestSession));
    const corpActionUnresolved = tech.adjustmentStatus === 'unresolved' || (tech.excluded && !tech.stale);
    if (staleBlocked) failReasons.push('Stale price session');
    if (corpActionUnresolved) failReasons.push('Unresolved corporate action');
    if (!finite(close) || close < cfg.minPrice) failReasons.push(`Price < ₹${cfg.minPrice}`);
    if (!finite(turn) || turn < cfg.minTurnCr) failReasons.push(`ADTV20 < ₹${cfg.minTurnCr} Cr`);
    if (rs === null || rs < cfg.minRs) failReasons.push(`RS ${rs ?? '—'} < ${cfg.minRs}`);
    if (cfg.requireAbove50And200 && !above50And200) failReasons.push('Not above 50 & 200 SMA');
    if (cfg.require50Above200 && !sma50Above200) failReasons.push('50 SMA not above 200 SMA');
    if (!finite(near52Pct) || near52Pct < -cfg.maxOffHighPct) failReasons.push(`More than ${cfg.maxOffHighPct}% off 52W High`);
    if (finite(adr) && adr > cfg.maxAdrPct) failReasons.push(`ADR ${round(adr, 1)}% > ${cfg.maxAdrPct}%`);
    if (rfSevere) failReasons.push(`Material governance/risk warning (${rfLevel})`);
    if (tech.failed) failReasons.push('Confirmed setup failure');

    const aplusEligible = failReasons.length === 0;

    // 7 Opportunity Stages (Strict invariant: close < pivot NEVER classified as CONFIRMED BREAKOUT)
    let stage = 'REVIEW';
    let stageNote = '';
    const hasRecentBreakoutFailure = !!tech.failed || (finite(pivot) && close < pivot && finite(s50) && close < s50);
    if (staleBlocked || corpActionUnresolved || rfLevel === 'CRITICAL' || (finite(adr) && adr > 9)) {
      stage = 'REVIEW';
      stageNote = failReasons[0] || 'Requires manual review';
    } else if (hasRecentBreakoutFailure) {
      stage = 'FAILED';
      stageNote = 'Setup violated pivot hold or key structural support';
    } else if (finite(pivot) && close >= pivot) {
      const abovePct = ((close / pivot) - 1) * 100;
      const volOk = finite(rvol) && rvol >= 1.5;
      const upBar = pre && typeof pre.upBar === 'boolean'
        ? pre.upBar
        : (Array.isArray(bars) && bars.length >= 2 ? bars.at(-1)[4] > bars.at(-2)[4] : (tech.change ?? 0) > 0);
      const ext50Pct = finite(s50) && s50 > 0 ? ((close / s50 - 1) * 100) : null;
      if (abovePct > 3.0 || (ext50Pct !== null && ext50Pct > 18)) {
        stage = 'EXTENDED';
        stageNote = abovePct > 3.0
          ? `+${round(abovePct, 1)}% past pivot (beyond +3% entry ceiling)`
          : `+${round(ext50Pct, 1)}% above 50-DMA (beyond +18% extension ceiling)`;
      } else if (abovePct <= 3.0 && volOk && upBar) {
        stage = 'CONFIRMED BREAKOUT';
        stageNote = `Closed +${round(abovePct, 2)}% above completed pivot ₹${pivot} on ${rvol}× prior 20D avg vol`;
      } else {
        // Above pivot <= 3% without 1.5x vol confirmation -> Review / Watch
        stage = base.pattern === 'Breakout Retest' ? 'RETEST' : 'REVIEW';
        stageNote = base.pattern === 'Breakout Retest'
          ? 'Holding prior pivot retest on lighter volume'
          : `Closed +${round(abovePct, 2)}% above pivot on ${finite(rvol) ? rvol + '×' : 'unconfirmed'} vol (< 1.5× threshold)`;
      }
    } else if (base.pattern === 'Breakout Retest') {
      stage = 'RETEST';
      stageNote = 'Returning constructively toward prior breakout support';
    } else if (finite(gapPct) && gapPct >= -5.0 && gapPct < 0 && aplusEligible) {
      stage = 'NEAR PIVOT';
      stageNote = `${round(gapPct, 2)}% below pivot ₹${pivot} with A+ criteria met`;
    } else if (aplusEligible || emergingLeader || (above50And200 && rs >= 70 && base.score15 >= 6)) {
      stage = 'EARLY WATCH';
      stageNote = emergingLeader ? `Emerging RS leader (${rs}, Δ21 ${rsDelta21 >= 0 ? '+' : ''}${rsDelta21})` : 'Constructive base developing below pivot';
    } else {
      stage = 'REVIEW';
      stageNote = failReasons[0] || 'Criteria outside A+ thresholds';
    }

    // Strict runtime assertion inside module: close < pivot NEVER confirmed breakout
    if (finite(pivot) && close < pivot && stage === 'CONFIRMED BREAKOUT') {
      stage = 'NEAR PIVOT';
    }

    return {
      symbol: sym,
      close: round(close, 2),
      pivot,
      gapPct,
      maxEntryPrice: finite(pivot) ? round(pivot * 1.03, 2) : null,
      structuralLow,
      trueRiskPct,
      rs,
      rsDelta21,
      rsDelta10,
      rsDelta5,
      emergingLeader,
      ret5, ret10, ret21,
      vsIndustry21,
      rsLineBreakout,
      rsNewHighBeforePrice,
      downMarketAlpha,
      above50And200,
      maAligned,
      rising50,
      rising200,
      near52Pct: round(near52Pct, 1),
      offAthPct,
      adr: round(adr, 2),
      turn: round(turn, 2),
      historyBasis,
      evaluatorVersion: 't1-aplus-r2',
      base,
      volume,
      pillarScores,
      score: totalScore,
      aplusEligible,
      eligibilityIssues: failReasons,
      stage,
      stageNote,
      upcomingResultsDays,
      missingInputs,
      dataConfidencePct: Math.round(((5 - missingInputs.length) / 5) * 100),
      formulaDisclaimer: SCORE_DISCLAIMER,
      reasons: {
        price: priceReasons,
        volume: volume.evidence,
        fundamentals: fundReasons,
        sector: sectorReasons,
        risk: riskReasons,
      },
    };
  }

  function compareRows(a, b) {
    const scoreDiff = (finite(b?.score) ? b.score : -Infinity) - (finite(a?.score) ? a.score : -Infinity);
    if (scoreDiff !== 0) return scoreDiff;
    const rsDiff = (finite(b?.rs) ? b.rs : -Infinity) - (finite(a?.rs) ? a.rs : -Infinity);
    if (rsDiff !== 0) return rsDiff;
    const turnDiff = (finite(b?.turn) ? b.turn : -Infinity) - (finite(a?.turn) ? a.turn : -Infinity);
    if (turnDiff !== 0) return turnDiff;
    return String(a?.symbol || '').localeCompare(String(b?.symbol || ''));
  }

  function evaluateUniverse({
    snap,
    scanMap = null,
    scanState = 'ready',
    requireScan = true,
    mc = null,
    liveFundamentals = null,
    liveEvents = null,
    dealsBySym = null,
    dealsState = null,
    eligibilityCfg = {},
    stages = ['CONFIRMED BREAKOUT', 'RETEST', 'NEAR PIVOT'],
    displayLimit = 5,
    useLiveBars = false,
    checksReadyOverride = null,
    redFlagsMod = null,
    earningsMod = null,
    groupsMod = null,
  } = {}) {
    const cfg = { ...DEFAULT_ELIGIBILITY, ...eligibilityCfg };
    const stageSet = new Set(stages);
    const activeRows = Array.isArray(snap?.active) ? snap.active : [];
    const latestSession = snap?.latest || '';
    const exclusionsByReason = {};
    const bumpExcl = code => { exclusionsByReason[code] = (exclusionsByReason[code] || 0) + 1; };

    const emptyResult = (status, statusMessage) => ({
      evaluatorVersion: 't1-aplus-r2',
      status,
      statusMessage,
      latestSession,
      checksReady: false,
      stagesIncluded: [...stageSet],
      counts: {
        activeTotal: activeRows.length,
        evaluated: 0,
        excluded: activeRows.length,
        eligibleAllStages: 0,
        eligible: 0,
        displayed: 0,
        missingPrecomputed: 0,
        exclusionsByReason,
      },
      rows: [],
      eligibleAllStagesRows: [],
      eligibleRows: [],
      displayedRows: [],
      excludedRows: [],
      bySymbol: new Map(),
    });

    if (!snap || !Array.isArray(snap.active) || !activeRows.length) {
      return emptyResult(scanState === 'loading' ? 'loading' : 'unavailable', 'No active market universe loaded yet.');
    }
    if (requireScan && scanState === 'loading') {
      return emptyResult('loading', 'Loading validated EOD scan snapshot (scan.json)…');
    }
    if (requireScan && (!scanMap || typeof scanMap.get !== 'function')) {
      const msg = scanState === 'mismatch'
        ? 'Validated scan.json belongs to a different EOD session. Refresh to align.'
        : 'Validated scan.json is unavailable. Withholding A+ shortlist rather than showing a false zero.';
      return emptyResult('unavailable', msg);
    }

    const evArr = Array.isArray(liveEvents) ? liveEvents : (Array.isArray(liveEvents?.events) ? liveEvents.events : []);
    const evBySym = new Map();
    const resultsBySym = new Map();
    for (const ev of evArr) {
      const s = String(ev?.symbol || '').toUpperCase();
      if (!s) continue;
      if (!evBySym.has(s)) evBySym.set(s, []);
      evBySym.get(s).push(ev);
      if (Array.isArray(ev?.tags) && ev.tags.includes('financial_results') && ev.date && ev.date >= latestSession) {
        const prev = resultsBySym.get(s);
        if (!prev || ev.date < prev) resultsBySym.set(s, ev.date);
      }
    }

    const secList = Array.isArray(snap.sectors) ? snap.sectors : [];
    const secMap = new Map(secList.map(s => [s.name, s]));
    const symToSector = new Map();
    for (const s of secList) for (const m of (s.members || [])) symToSector.set(m.symbol, s.name);

    const ds = dealsState || {};
    const checksReady = checksReadyOverride !== null
      ? !!checksReadyOverride
      : (!requireScan || !!(mc?.liveMeta && liveEvents && ds.loaded));

    const rfMod = redFlagsMod || (typeof globalThis !== 'undefined' ? globalThis.BCRedFlags : null);
    const eaMod = earningsMod || EE || (typeof globalThis !== 'undefined' ? globalThis.BCEarnings : null);
    const grpMod = groupsMod || (typeof globalThis !== 'undefined' ? globalThis.BCGroups : null);
    const dealMap = dealsBySym && typeof dealsBySym.get === 'function' ? dealsBySym : new Map();

    const rows = [];
    const excludedRows = [];
    const bySymbol = new Map();
    let missingPrecomputed = 0;
    let staleOrMismatchCount = 0;

    for (const x of activeRows) {
      const sym = String(x?.symbol || '').toUpperCase();
      if (!sym) continue;
      const drop = (code, reason) => {
        bumpExcl(code);
        const rec = { symbol: sym, code, reason, stage: null, score: null, close: finite(x?.close) ? x.close : null };
        excludedRows.push(rec);
        bySymbol.set(sym, { excluded: true, exclusionCode: code, exclusionReason: reason, ...rec });
      };
      if (x.excluded) { drop('excluded_universe', 'Excluded from common-equity universe'); continue; }
      if (x.unverifiedBridge) { staleOrMismatchCount++; drop('unverified_bridge', 'Unverified price history bridge'); continue; }
      if (x.adjustmentStatus === 'unresolved') { staleOrMismatchCount++; drop('unresolved_adjustment', 'Unresolved corporate action adjustment'); continue; }
      if (x.stale || (latestSession && x.date && x.date !== latestSession)) {
        staleOrMismatchCount++;
        drop('stale_session', `Stale bar date (${x.date || 'missing'} vs ${latestSession})`);
        continue;
      }
      const sc = scanMap?.get?.(sym) || null;
      if (requireScan) {
        if (!sc) { drop('missing_scan_row', 'Not in validated EQ scan.json allowlist'); continue; }
        if (sc.date !== latestSession || sc.close !== x.close) {
          staleOrMismatchCount++;
          drop('scan_mismatch', `scan.json mismatch (${sc.date}/${sc.close} vs ${latestSession}/${x.close})`);
          continue;
        }
      }
      const pre = unpackPrecomputed(sc?.aplus);
      if (!pre) missingPrecomputed++;

      let secName = sc?.sector || '';
      if (!secName && grpMod?.resolveTaxonomy) {
        const t = grpMod.resolveTaxonomy(sym, x, null);
        if (t?.sector && t.sector !== 'Unknown sector') secName = t.sector;
      }
      if (!secName) secName = x.industry || symToSector.get(sym) || '';
      const secObj = secMap.get(secName) || null;
      const rf = rfMod?.analyze
        ? rfMod.analyze(sym, { mc: mc || {}, tech: x, events: evBySym.get(sym) || [], deals: dealMap.get(sym) || [] })
        : { score: 0, level: 'CLEAN', flags: [] };
      const severeFlag = rf.level === 'CRITICAL' || rf.level === 'HIGH' || rf.level === 'ELEVATED';
      const ea = eaMod?.analyzeCompany
        ? eaMod.analyzeCompany(sym, { mc: mc || {}, liveFundamentals, events: evBySym.get(sym) || [], deals: dealMap.get(sym) || [] }, { sector: secName, industry: sc?.group || x.industry || '' })
        : null;

      const ext50Pct = finite(x.s50) && x.s50 > 0 ? ((x.close - x.s50) / x.s50) * 100 : NaN;
      const extended = !!x.extended || (finite(ext50Pct) && ext50Pct > 18) || (finite(x.gap) && x.gap > 5);
      const passPrice = x.close >= cfg.minPrice;
      const passLiq = finite(x.turn) && x.turn >= cfg.minTurnCr;
      const passAdr = finite(x.adr) && x.adr > 0 && x.adr <= cfg.maxAdrPct;
      const passQuality = checksReady && passPrice && passLiq && passAdr && !x.failed && !extended && !severeFlag;

      // Never consult on-demand chart cache unless caller explicitly opts into live bars.
      const bars = useLiveBars && typeof snap.series === 'function' ? (snap.series(sym) || null) : null;
      const ev = evaluateStock(sym, {
        tech: x,
        bars: !pre && Array.isArray(bars) && bars.length >= 25 ? bars : null,
        rawBars: null,
        scanRow: sc,
        precomputed: pre,
        earnings: ea,
        sectorInfo: secObj,
        industryMedianRet21: secObj?.r21 ?? null,
        redFlags: rf,
        nextResultsDate: resultsBySym.get(sym) || null,
        latestSession,
        eligibilityCfg: cfg,
      });
      if (!ev) { drop('eval_failed', 'Evaluation returned null'); continue; }

      const allStagesEligible = passQuality && ev.aplusEligible && ['EARLY WATCH', 'NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST'].includes(ev.stage);
      const targetStageEligible = passQuality && ev.aplusEligible && stageSet.has(ev.stage);
      const reasons = [];
      if (!checksReady) reasons.push('Pending filings/events/deals checks');
      if (!passPrice) reasons.push(`Price < ₹${cfg.minPrice}`);
      if (!passLiq) reasons.push(`ADTV20 < ₹${cfg.minTurnCr} Cr`);
      if (!passAdr) reasons.push(`ADR ${finite(x.adr) ? round(x.adr, 1) + '%' : 'missing'} > ${cfg.maxAdrPct}%`);
      if (extended) reasons.push('Extended (>18% above 50D or >5% past pivot)');
      if (x.failed) reasons.push('Failed setup');
      if (severeFlag) reasons.push(`Red flag (${rf.level})`);
      for (const issue of ev.eligibilityIssues || []) if (!reasons.includes(issue)) reasons.push(issue);
      if (passQuality && ev.aplusEligible && !stageSet.has(ev.stage)) {
        reasons.push(`Stage ${ev.stage} excluded by this view`);
      }

      const row = {
        ...ev,
        st: x,
        sc,
        ea,
        rf,
        sector: secName,
        passQuality,
        severeFlag,
        extended,
        allStagesEligible,
        targetStageEligible,
        exclusionReasons: reasons,
      };
      rows.push(row);
      bySymbol.set(sym, row);
      if (!targetStageEligible) {
        const primaryCode = !checksReady ? 'checks_pending'
          : !passQuality ? 'quality_gate'
          : !ev.aplusEligible ? 'aplus_ineligible'
          : 'stage_excluded';
        bumpExcl(primaryCode);
        excludedRows.push({
          symbol: sym,
          code: primaryCode,
          reason: reasons.join(' · ') || 'Did not meet criteria',
          stage: ev.stage,
          score: ev.score,
          close: ev.close,
        });
      }
    }

    rows.sort(compareRows);
    const eligibleAllStagesRows = rows.filter(r => r.allStagesEligible);
    const eligibleRows = rows.filter(r => r.targetStageEligible);
    const displayedRows = Number.isInteger(displayLimit) && displayLimit >= 0
      ? eligibleRows.slice(0, displayLimit)
      : eligibleRows;

    let status = 'complete';
    let statusMessage = '';
    if (!checksReady) {
      status = 'incomplete';
      statusMessage = 'Waiting for filings, events, and deals checks before confirming A+ eligibility.';
    } else if (rows.length === 0) {
      status = 'unavailable';
      statusMessage = 'Zero aligned equities could be evaluated from the current snapshot.';
    } else if (missingPrecomputed > 0 && requireScan) {
      status = 'incomplete';
      statusMessage = `${missingPrecomputed}/${rows.length} evaluated row(s) lack precomputed full-build base/volume evidence (using summary proxy).`;
    } else if (staleOrMismatchCount > 0 && requireScan) {
      status = 'incomplete';
      statusMessage = `${staleOrMismatchCount} row(s) excluded due to stale date, unresolved action, or scan mismatch.`;
    }

    return {
      evaluatorVersion: 't1-aplus-r2',
      status,
      statusMessage,
      latestSession,
      checksReady,
      stagesIncluded: [...stageSet],
      counts: {
        activeTotal: activeRows.length,
        evaluated: rows.length,
        excluded: excludedRows.length,
        eligibleAllStages: eligibleAllStagesRows.length,
        eligible: eligibleRows.length,
        displayed: displayedRows.length,
        missingPrecomputed,
        staleOrMismatchCount,
        exclusionsByReason,
      },
      rows,
      eligibleAllStagesRows,
      eligibleRows,
      displayedRows,
      excludedRows,
      bySymbol,
    };
  }

  return {
    REVISION: 't1-aplus-r2',
    DEFAULT_ELIGIBILITY,
    SCORE_WEIGHTS,
    SCORE_DISCLAIMER,
    compareRows,
    packPrecomputed,
    unpackPrecomputed,
    analyzeBase,
    analyzeVolume,
    evaluateStock,
    evaluateUniverse,
  };
});
