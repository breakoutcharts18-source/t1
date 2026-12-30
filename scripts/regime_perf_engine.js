/* Breakout Charts T1 — Market Regime & Completed-Signal Breakout Performance Engine (BCRegimePerf)
 * Answers: "Are my trading setups working in the current market?"
 * Strictly counts COMPLETED forward outcome windows only (never counts unfinished signals).
 * Computes 20 / 60 / 120 / 252-session rolling stats, 8 breakdowns, 7-state market environment
 * classification, configurable model exposure posture, and explicit sample uncertainty.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCRegimePerf = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 1) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const median = arr => {
    const s = arr.filter(finite).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mean = arr => {
    const f = arr.filter(finite);
    return f.length ? f.reduce((s, x) => s + x, 0) / f.length : null;
  };

  function mcapBucket(mcapCr) {
    const m = Number(mcapCr);
    if (!finite(m) || m <= 0) return 'Unknown MCap';
    if (m >= 20000) return 'Large Cap (>=20k Cr)';
    if (m >= 5000) return 'Mid Cap (5k-20k Cr)';
    if (m >= 1000) return 'Small Cap (1k-5k Cr)';
    return 'Micro Cap (<1k Cr)';
  }

  /**
   * Scan loaded series for causal historical 20-day pivot breakouts and evaluate
   * strictly COMPLETED 5D, 10D, and 20D outcome windows.
   */
  function extractSignals(universe, { breadthByDate, mc, liveFundamentals } = {}) {
    const signals = [];
    const allDatesSet = new Set();

    for (const item of Array.isArray(universe) ? universe : []) {
      const a = item?.bars || item?.a;
      const sym = item?.symbol || item?.s;
      if (!sym || !Array.isArray(a) || a.length < 70) continue;
      for (const b of a) if (b?.[0]) allDatesSet.add(b[0]);

      const n = a.length;
      let cool = -99;
      for (let i = 64; i < n; i++) {
        const bar = a[i], prev = a[i - 1];
        if (!bar || !prev || bar[4] <= 0 || prev[4] <= 0 || bar[5] <= 0) continue;
        // Strict prior [i-20..i-1] pivot & prior-prior [i-21..i-2]
        let pivot = -Infinity, priorPivot = -Infinity, minLow10 = Infinity, maxHigh10 = -Infinity, sumVol20 = 0, volN = 0;
        for (let k = i - 20; k < i; k++) {
          if (a[k][2] > pivot) pivot = a[k][2];
          if (a[k][5] > 0) { sumVol20 += a[k][5]; volN++; }
        }
        for (let k = i - 21; k < i - 1; k++) if (a[k][2] > priorPivot) priorPivot = a[k][2];
        for (let k = i - 10; k < i; k++) {
          if (a[k][3] < minLow10) minLow10 = a[k][3];
          if (a[k][2] > maxHigh10) maxHigh10 = a[k][2];
        }
        const va20 = volN >= 10 ? sumVol20 / volN : NaN;
        const close = bar[4];
        if (!(close >= pivot && close <= pivot * 1.05 && prev[4] < priorPivot)) continue;
        if (i - cool < 5) continue; // avoid consecutive duplicate triggers inside 5 bars
        cool = i;

        const rvol = finite(va20) && va20 > 0 ? close && bar[5] / va20 : null;
        const baseDepthPct = minLow10 > 0 ? ((maxHigh10 / minLow10) - 1) * 100 : null;
        const rem = n - 1 - i;

        // Need at least next bar to execute entry at open[i+1]
        if (rem < 1) {
          signals.push({
            symbol: sym, date: bar[0], completed5D: false, completed10D: false, completed20D: false,
            rvol, baseDepthPct, sector: item.sector || item.g || 'Unclassified',
            rs: Number(item.rs), mcap: Number(item.mcap),
          });
          continue;
        }
        const nextOpen = a[i + 1][1] > 0 ? a[i + 1][1] : close;
        if (nextOpen > close * 1.06) continue; // gap too extended to execute breakout plan
        const stop = Math.min(bar[3], a[i - 1][3], minLow10 > 0 ? Math.max(nextOpen * 0.88, minLow10) : bar[3]);
        const risk = nextOpen - stop;
        if (!(risk > 0) || risk / nextOpen > 0.16) continue;

        const completed5D = rem >= 5;
        const completed10D = rem >= 10;
        const completed20D = rem >= 20;

        let hold5D = null, failed5D = null;
        if (completed5D) {
          hold5D = true;
          failed5D = false;
          for (let k = i + 1; k <= i + 5; k++) {
            if (a[k][4] < pivot * 0.99) hold5D = false;
            if (a[k][4] < stop || (k === i + 5 && a[k][4] < pivot * 0.98)) failed5D = true;
          }
        }

        const ret5 = completed5D ? ((a[i + 5][4] / nextOpen) - 1) * 100 : null;
        const ret10 = completed10D ? ((a[i + 10][4] / nextOpen) - 1) * 100 : null;
        const ret20 = completed20D ? ((a[i + 20][4] / nextOpen) - 1) * 100 : null;

        let hit1RBeforeStop = null, hit2RBeforeStop = null, mfe20 = null, mae20 = null;
        if (completed20D) {
          let maxH = -Infinity, minL = Infinity;
          let resolved1R = null, resolved2R = null;
          const tgt1 = nextOpen + risk, tgt2 = nextOpen + 2 * risk;
          for (let k = i + 1; k <= i + 20; k++) {
            const bk = a[k];
            if (bk[2] > maxH) maxH = bk[2];
            if (bk[3] < minL) minL = bk[3];
            // Conservative chronological ordering: open breach or intraday stop beats target on same bar
            const hitStop = bk[1] <= stop || bk[3] <= stop;
            if (resolved1R === null) {
              if (hitStop) resolved1R = false;
              else if (bk[2] >= tgt1) resolved1R = true;
            }
            if (resolved2R === null) {
              if (hitStop) resolved2R = false;
              else if (bk[2] >= tgt2) resolved2R = true;
            }
          }
          hit1RBeforeStop = resolved1R === true;
          hit2RBeforeStop = resolved2R === true;
          mfe20 = ((maxH / nextOpen) - 1) * 100;
          mae20 = ((minL / nextOpen) - 1) * 100;
        }

        // Earnings tier context if current/latest known (labeled as static metadata overlay, not backtest timing)
        const eaScore = item.eaQuality || 'Unknown';
        const rsVal = Number(item.rs);
        const rsBucket = finite(rsVal) ? (rsVal >= 90 ? 'RS >= 90' : rsVal >= 80 ? 'RS 80-89' : 'RS < 80') : 'RS Unavailable';
        const volBucket = finite(rvol) ? (rvol >= 2.0 ? 'RVOL >= 2.0x' : rvol >= 1.5 ? 'RVOL 1.5-2.0x' : 'RVOL < 1.5x') : 'Vol Unknown';
        const baseBucket = finite(baseDepthPct) ? (baseDepthPct <= 10 ? 'Tight Base (<=10%)' : 'Wide Base (>10%)') : 'Base Unknown';
        const setupType = (finite(rvol) && rvol >= 1.5 && finite(baseDepthPct) && baseDepthPct <= 12)
          ? 'Tight Base Breakout (Vol >= 1.5x)'
          : (finite(rvol) && rvol >= 1.5 ? 'High-Volume 20D Breakout' : 'Low-Volume 20D Breakout');
        const brDate = breadthByDate?.get?.(bar[0]);
        const marketRegimeBucket = finite(brDate)
          ? (brDate >= 55 ? 'Strong (>55% >20D)' : brDate >= 38 ? 'Mixed (38-55%)' : 'Weak (<38%)')
          : 'Unclassified';

        signals.push({
          symbol: sym,
          date: bar[0],
          pivot: round(pivot, 2),
          entry: round(nextOpen, 2),
          stop: round(stop, 2),
          rvol: round(rvol, 2),
          completed5D,
          completed10D,
          completed20D,
          hold5D,
          failed5D,
          ret5: round(ret5, 2),
          ret10: round(ret10, 2),
          ret20: round(ret20, 2),
          hit1RBeforeStop,
          hit2RBeforeStop,
          mfe20: round(mfe20, 2),
          mae20: round(mae20, 2),
          setupType,
          rsBucket,
          earningsBucket: eaScore,
          mcapBucket: mcapBucket(item.mcap),
          sector: item.sector || item.g || 'Unclassified',
          baseBucket,
          volBucket,
          marketRegimeBucket,
        });
      }
    }

    const sortedDates = [...allDatesSet].sort();
    signals.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol.localeCompare(b.symbol)));
    return { signals, sortedDates };
  }

  function summarizeCompletedSignals(signals) {
    const rawCount = signals.length;
    const c5 = signals.filter(s => s.completed5D);
    const c10 = signals.filter(s => s.completed10D);
    const c20 = signals.filter(s => s.completed20D);
    const excludedIncomplete = rawCount - c20.length;

    const hold5Count = c5.filter(s => s.hold5D === true).length;
    const fail5Count = c5.filter(s => s.failed5D === true).length;
    const neutral5Count = c5.filter(s => s.hold5D !== true && s.failed5D !== true).length;
    const distinctSymbols5D = new Set(c5.map(s => s.symbol)).size;
    const succ20Count = c20.filter(s => s.ret20 > 0).length;
    const hit1RCount = c20.filter(s => s.hit1RBeforeStop === true).length;
    const hit2RCount = c20.filter(s => s.hit2RBeforeStop === true).length;

    return {
      rawSignals: rawCount,
      incomplete5D: rawCount - c5.length,
      incomplete20DExcluded: excludedIncomplete,
      completed5D: c5.length,
      distinctSymbols5D,
      completed10D: c10.length,
      completed20D: c20.length,
      hold5Count,
      fail5Count,
      neutral5Count,
      hold5DRate: c5.length ? round((hold5Count / c5.length) * 100, 1) : null,
      failed5DRate: c5.length ? round((fail5Count / c5.length) * 100, 1) : null,
      successRate20D: c20.length ? round((succ20Count / c20.length) * 100, 1) : null,
      avgRet5D: round(mean(c5.map(s => s.ret5)), 2),
      avgRet10D: round(mean(c10.map(s => s.ret10)), 2),
      avgRet20D: round(mean(c20.map(s => s.ret20)), 2),
      medianRet20D: round(median(c20.map(s => s.ret20)), 2),
      pctHit1RBeforeMinus1R: c20.length ? round((hit1RCount / c20.length) * 100, 1) : null,
      pctHit2RBeforeMinus1R: c20.length ? round((hit2RCount / c20.length) * 100, 1) : null,
      avgMfe20D: round(mean(c20.map(s => s.mfe20)), 2),
      avgMae20D: round(mean(c20.map(s => s.mae20)), 2),
      lowSample5D: c5.length < 15,
      lowSampleUncertainty: c20.length < 15,
    };
  }

  function groupBreakdown(signals, key) {
    const groups = new Map();
    for (const s of signals) {
      if (!s.completed20D && !s.completed5D) continue;
      const k = s[key] || 'Unclassified';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    return [...groups.entries()]
      .map(([name, list]) => ({ name, ...summarizeCompletedSignals(list) }))
      .sort((a, b) => (b.completed20D || b.completed5D) - (a.completed20D || a.completed5D));
  }

  /**
   * Classify Market Environment into the exact 7 Phase 5 classes + configurable exposure model.
   */
  function classifyEnvironment({
    pctAbove20 = null,
    pctAbove50 = null,
    pctAbove200 = null,
    breadthAccel5d = null,
    newHighs52W = null,
    newLows52W = null,
    pctProfitableSectors = null,
    rolling20 = null,
    rolling60 = null,
    niftyAbove50 = null,
    niftyAbove200 = null,
    indiaVix = null,
  } = {}, config = {}) {
    const baseExposure = {
      strong: config.strong ?? 100,
      selectivelyBullish: config.selectivelyBullish ?? 75,
      improving: config.improving ?? 60,
      mixed: config.mixed ?? 40,
      deteriorating: config.deteriorating ?? 25,
      weak: config.weak ?? 15,
      highRisk: config.highRisk ?? 0,
    };
    const reasons = [];
    const missing = [];
    if (!finite(pctAbove20)) missing.push('% > 20 DMA');
    if (!finite(pctAbove50)) missing.push('% > 50 DMA');
    if (!finite(rolling60?.completed20D) || rolling60.completed20D < 15) missing.push('Completed 60D breakout sample (>=15)');

    if (!finite(pctAbove20) && !finite(pctAbove50)) {
      return {
        classification: 'Mixed',
        maxExposurePct: baseExposure.mixed,
        riskPerTradePct: 0.25,
        uncertainty: true,
        reasons: ['Insufficient loaded breadth history — defaulting to conservative exposure.'],
        missing,
      };
    }

    const p20 = finite(pctAbove20) ? pctAbove20 : 50;
    const p50 = finite(pctAbove50) ? pctAbove50 : 50;
    const p200 = finite(pctAbove200) ? pctAbove200 : 50;
    const accel = finite(breadthAccel5d) ? breadthAccel5d : 0;
    const hlPos = finite(newHighs52W) && finite(newLows52W) ? (newHighs52W >= newLows52W) : true;
    const bo5Hold = finite(rolling20?.hold5DRate) ? rolling20.hold5DRate : (finite(rolling60?.hold5DRate) ? rolling60.hold5DRate : null);
    const bo1R = finite(rolling60?.pctHit1RBeforeMinus1R) ? rolling60.pctHit1RBeforeMinus1R : null;

    if (finite(indiaVix) && indiaVix >= 25) reasons.push(`Elevated volatility (India VIX ${indiaVix})`);
    if (finite(p20)) reasons.push(`${round(p20, 1)}% > 20 DMA (${accel >= 0 ? '+' : ''}${round(accel, 1)} pp over 5D)`);
    if (finite(p50)) reasons.push(`${round(p50, 1)}% > 50 DMA, ${round(p200, 1)}% > 200 DMA`);
    if (finite(pctProfitableSectors)) reasons.push(`${round(pctProfitableSectors, 0)}% sectors positive over 21D`);
    if (bo5Hold !== null) reasons.push(`Recent 5D breakout hold rate: ${bo5Hold}% (n=${rolling20?.completed5D || rolling60?.completed5D || 0} completed)`);
    if (bo1R !== null) reasons.push(`60D +1R before -1R rate: ${bo1R}% (n=${rolling60?.completed20D || 0} completed)`);
    if (niftyAbove50 === false && niftyAbove200 === false) reasons.push('Nifty 500 below 50 & 200 DMA');
    else if (niftyAbove50 === true) reasons.push('Nifty 500 above rising 50 DMA');

    const severeVol = finite(indiaVix) && indiaVix >= 26;
    const boWorkingStrong = (bo5Hold === null || bo5Hold >= 52) && (bo1R === null || bo1R >= 45);
    const boFailing = (bo5Hold !== null && bo5Hold < 38) || (bo1R !== null && bo1R < 32);

    let classification = 'Mixed';
    let maxExposurePct = baseExposure.mixed;
    let riskPerTradePct = 0.5;

    if (severeVol || (p20 < 25 && p50 < 30 && accel <= -3 && boFailing)) {
      classification = 'High risk';
      maxExposurePct = baseExposure.highRisk;
      riskPerTradePct = 0;
    } else if (p20 >= 62 && p50 >= 58 && hlPos && boWorkingStrong && niftyAbove200 !== false) {
      classification = 'Strong';
      maxExposurePct = baseExposure.strong;
      riskPerTradePct = 0.75;
    } else if (p50 >= 50 && (p20 >= 48 || (bo5Hold !== null && bo5Hold >= 50)) && (pctProfitableSectors === null || pctProfitableSectors >= 45)) {
      classification = 'Selectively bullish';
      maxExposurePct = baseExposure.selectivelyBullish;
      riskPerTradePct = 0.5;
    } else if (p20 < 55 && accel >= 4 && p50 >= 35 && (!boFailing)) {
      classification = 'Improving';
      maxExposurePct = baseExposure.improving;
      riskPerTradePct = 0.4;
    } else if (p50 >= 40 && accel <= -4 && (boFailing || p20 < 40)) {
      classification = 'Deteriorating';
      maxExposurePct = baseExposure.deteriorating;
      riskPerTradePct = 0.25;
    } else if (p20 < 35 && p50 < 40) {
      classification = 'Weak';
      maxExposurePct = baseExposure.weak;
      riskPerTradePct = 0.25;
    }

    return {
      classification,
      maxExposurePct,
      riskPerTradePct,
      uncertainty: missing.length > 0 || (rolling60?.completed20D || 0) < 15,
      reasons,
      missing,
    };
  }

  /**
   * Full Phase 5 evaluation combining breadth history, sectors, Nifty/VIX benchmark, and completed signal performance.
   */
  function buildDashboard({ snap, sectors, breadthHistory, benchmark, exposureConfig, published = null, minCoveragePct = 80 } = {}) {
    if (published && typeof published === 'object' && published.schema === 't1-regime-perf-v1') {
      return {
        ...published,
        engineVersion: published.engineVersion || 't1-regime-perf-r2',
        source: 'published',
        coverageStatus: published.coverageStatus || 'complete',
        isPartialCoverage: false,
      };
    }
    const active = (Array.isArray(snap?.active) ? snap.active : []).filter(s => !s.excluded);
    const activeUniverseCount = active.length;
    const eaBySym = new Map();
    const universe = active.map(st => ({
      symbol: st.symbol,
      bars: typeof snap?.series === 'function' ? snap.series(st.symbol) : null,
      sector: st.sector || st.industry || 'Unclassified',
      rs: st.rs,
      mcap: st.mcap,
      eaQuality: eaBySym.get(st.symbol) || 'Not computed in tape',
    })).filter(u => Array.isArray(u.bars) && u.bars.length >= 70);
    const unavailableHistories = Math.max(0, activeUniverseCount - universe.length);
    const coveragePct = activeUniverseCount > 0 ? round((universe.length / activeUniverseCount) * 100, 1) : 0;
    const threshold = finite(Number(minCoveragePct)) ? Number(minCoveragePct) : 80;
    const coverageStatus = universe.length === 0
      ? 'unavailable'
      : (activeUniverseCount > 0 && coveragePct < threshold ? 'partial_cache' : 'complete');
    const isPartialCoverage = coverageStatus === 'partial_cache';

    // Date-indexed >20DMA breadth from loaded series
    const brDateCounts = new Map();
    for (const u of universe) {
      const a = u.bars;
      let sum20 = 0;
      for (let i = 0; i < a.length; i++) {
        sum20 += a[i][4];
        if (i >= 20) sum20 -= a[i - 20][4];
        if (i >= 19) {
          const sma20 = sum20 / 20;
          const cur = brDateCounts.get(a[i][0]) || [0, 0];
          cur[1]++;
          if (a[i][4] > sma20) cur[0]++;
          brDateCounts.set(a[i][0], cur);
        }
      }
    }
    const breadthByDate = new Map();
    for (const [d, [up, tot]] of brDateCounts) {
      if (tot >= 15) breadthByDate.set(d, (up / tot) * 100);
    }

    const { signals, sortedDates } = extractSignals(universe, { breadthByDate });
    const rolling = {};
    for (const win of [20, 60, 120, 252]) {
      const cutoffDate = sortedDates.length > win ? sortedDates[sortedDates.length - win] : (sortedDates[0] || '');
      const slice = signals.filter(s => s.date >= cutoffDate);
      const sum = summarizeCompletedSignals(slice);
      if (coverageStatus !== 'complete') {
        // Never emit a partial local chart cache as a market-wide hold/failure statistic.
        rolling[win] = {
          windowSessions: win,
          fromDate: cutoffDate,
          ...sum,
          hold5DRate: null,
          failed5DRate: null,
          successRate20D: null,
          pctHit1RBeforeMinus1R: null,
          pctHit2RBeforeMinus1R: null,
          suppressedReason: coverageStatus === 'partial_cache' ? 'partial_local_cache' : 'no_history',
        };
      } else {
        rolling[win] = { windowSessions: win, fromDate: cutoffDate, ...sum, suppressedReason: null };
      }
    }

    const allCompleted = signals.filter(s => s.completed20D || s.completed5D);
    const breakdowns = {
      setupType: groupBreakdown(allCompleted, 'setupType'),
      rsRange: groupBreakdown(allCompleted, 'rsBucket'),
      marketCap: groupBreakdown(allCompleted, 'mcapBucket'),
      sector: groupBreakdown(allCompleted, 'sector').slice(0, 12),
      baseQuality: groupBreakdown(allCompleted, 'baseBucket'),
      volume: groupBreakdown(allCompleted, 'volBucket'),
      marketRegime: groupBreakdown(allCompleted, 'marketRegimeBucket'),
    };

    const secList = Array.isArray(sectors) ? sectors : (snap?.sectors || []);
    const profitableSectors = secList.filter(s => finite(s.r21) && s.r21 > 0).length;
    const pctProfitableSectors = secList.length ? round((profitableSectors / secList.length) * 100, 1) : null;
    const leadershipChanges = secList.map(s => Math.abs(Number(s.move1m ?? s.rank_change_1m) || 0));
    const avgSectorChurn = leadershipChanges.length ? round(mean(leadershipChanges), 1) : null;

    const latestN52H = active.filter(s => finite(s.near) && s.near >= -2).length;
    const latestN52L = active.filter(s => finite(s.lowDist) && s.lowDist <= 2).length;
    const bh = Array.isArray(breadthHistory) ? breadthHistory : [];
    const lastB = bh.at(-1), prev5B = bh.length >= 6 ? bh[bh.length - 6] : bh[0];
    const breadthAccel5d = lastB && prev5B && finite(lastB.above20) && finite(prev5B.above20)
      ? round(lastB.above20 - prev5B.above20, 1)
      : null;

    const pctAbove20 = snap?.breadth?.above20 ?? (lastB?.above20 ?? null);
    const pctAbove50 = snap?.breadth?.above50 ?? (lastB?.above50 ?? null);
    const pctAbove200 = snap?.breadth?.above200 ?? (lastB?.above200 ?? null);
    const niftyCtx = benchmark?.nifty500 || null;
    const vixCtx = benchmark?.indiaVix || null;
    const indiaVixVal = finite(vixCtx?.last) ? round(vixCtx.last, 2) : null;

    const env = classifyEnvironment({
      pctAbove20,
      pctAbove50,
      pctAbove200,
      breadthAccel5d,
      newHighs52W: latestN52H,
      newLows52W: latestN52L,
      pctProfitableSectors,
      rolling20: rolling[20],
      rolling60: rolling[60],
      niftyAbove50: niftyCtx ? niftyCtx.last > niftyCtx.sma50 : null,
      niftyAbove200: niftyCtx ? niftyCtx.last > niftyCtx.sma200 : null,
      indiaVix: indiaVixVal,
    }, exposureConfig);

    return {
      schema: 't1-regime-perf-v1',
      engineVersion: 't1-regime-perf-r2',
      source: 'local_bars',
      latestSession: sortedDates.at(-1) || snap?.latest || '',
      activeUniverseCount,
      universeEvaluated: universe.length,
      unavailableHistories,
      coveragePct,
      coverageStatus,
      isPartialCoverage,
      environment: env,
      breadthMetrics: {
        pctAbove20: round(pctAbove20, 1),
        pctAbove50: round(pctAbove50, 1),
        pctAbove200: round(pctAbove200, 1),
        breadthAccel5d,
        newHighs52W: latestN52H,
        newLows52W: latestN52L,
        pctProfitableSectors,
        avgSectorChurn,
        nifty500: niftyCtx ? { last: niftyCtx.last, vs50: niftyCtx.vsSma50Pct, vs200: niftyCtx.vsSma200Pct } : 'Unavailable',
        indiaVix: indiaVixVal !== null ? indiaVixVal : 'Unavailable (verified VIX feed not loaded)',
      },
      rolling,
      breakdowns,
      answerToUser: coverageStatus === 'partial_cache'
        ? `Partial local chart cache (${universe.length}/${activeUniverseCount} bars loaded, ${coveragePct}%) — market-wide 5D hold unavailable.`
        : coverageStatus === 'unavailable'
          ? 'No usable chart history loaded — market-wide 5D hold unavailable.'
          : env.uncertainty
            ? `Insufficient completed signal sample (n=${rolling[60]?.completed20D || 0} completed 20D breakouts) — manage exposure cautiously.`
            : (rolling[60]?.pctHit1RBeforeMinus1R >= 45 && rolling[20]?.hold5DRate >= 50
                ? `YES — Setups are holding (${rolling[20].hold5DRate}% 5D hold, ${rolling[60].pctHit1RBeforeMinus1R}% reach +1R before -1R).`
                : `SELECTIVE / NO — Follow-through is mixed/weak (${rolling[20]?.hold5DRate ?? '—'}% 5D hold, ${rolling[60]?.pctHit1RBeforeMinus1R ?? '—'}% reach +1R before -1R). Tighten selection or hold cash.`),
    };
  }

  return {
    REVISION: 't1-regime-perf-r2',
    extractSignals,
    summarizeCompletedSignals,
    classifyEnvironment,
    buildDashboard,
  };
});
