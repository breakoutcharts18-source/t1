/* Breakout Charts T1 — Post-Results Momentum & Earnings Drift Engine (BCPostResults)
 * Implements Phase 4:
 *   - Public announcement IST timing classification (Before Open / During Hours / After Close / Non-Trading Day)
 *   - Actionable session alignment (T0 if pre/during open; next trading session if after close / holiday)
 *   - Drift & retention metrics (gap, RVOL, closing range %, 1/3/5/10/20d returns, vs Nifty 500/sector, % gains retained, consolidation depth/vol)
 *   - 8 Research Presets + Empirical Continuation Setup Validation (explicitly NO beat/miss surprise without consensus)
 */
(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports ? require('./data_health_engine.js') : root.BCDataHealth,
    typeof module === 'object' && module.exports ? require('./earnings_engine.js') : root.BCEarnings
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCPostResults = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (DH, EE) {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const mean = arr => {
    const f = arr.filter(finite);
    return f.length ? f.reduce((s, v) => s + v, 0) / f.length : null;
  };
  const median = arr => {
    const f = arr.filter(finite).sort((a, b) => a - b);
    if (!f.length) return null;
    const m = f.length >> 1;
    return f.length % 2 ? f[m] : (f[m - 1] + f[m]) / 2;
  };

  function classifyAnnouncementTiming(dateIso, timeIstStr = null) {
    if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
      return { sessionType: 'Unknown', actionableOffset: null, timeIst: null };
    }
    const dow = new Date(dateIso + 'T00:00:00Z').getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    if (isWeekend) {
      return { sessionType: 'Non-trading day', actionableOffset: 1, timeIst: timeIstStr || null };
    }
    if (!timeIstStr || typeof timeIstStr !== 'string') {
      return { sessionType: 'Timestamp unverified', actionableOffset: 1, timeIst: null };
    }
    const m = timeIstStr.trim().match(/^(\d{1,2}):(\d{2})/);
    if (!m) return { sessionType: 'Timestamp unverified', actionableOffset: 1, timeIst: null };
    const hhmm = Number(m[1]) * 100 + Number(m[2]);
    if (hhmm < 915) return { sessionType: 'Before market open', actionableOffset: 0, timeIst: m[0] };
    if (hhmm <= 1530) return { sessionType: 'During market hours', actionableOffset: 0, timeIst: m[0] };
    return { sessionType: 'After market close', actionableOffset: 1, timeIst: m[0] };
  }

  function findActionableIndex(bars, annDate, timing) {
    if (!Array.isArray(bars) || !bars.length || !annDate) return -1;
    if (timing.actionableOffset === 0) {
      const exact = bars.findIndex(b => b[0] === annDate);
      if (exact >= 0) return exact;
    }
    const after = bars.findIndex(b => b[0] > annDate);
    if (after >= 0) return after;
    if (timing.actionableOffset !== 0) {
      const exact = bars.findIndex(b => b[0] === annDate);
      return exact;
    }
    return -1;
  }

  function evaluateEvent(sym, {
    announcementDate,
    timeIst = null,
    filedUrl = null,
    headline = '',
    catalystEv = null,
    bars = null,
    rawBars = null,
    earnings = null,
    benchBars = null,
    sectorRet21 = null,
  } = {}) {
    if (!sym || !announcementDate) return null;
    const timing = classifyAnnouncementTiming(announcementDate, timeIst);
    const revYoy = earnings?.growth?.revYoy ?? null;
    const epsYoy = earnings?.growth?.epsYoy ?? null;
    const patYoy = earnings?.growth?.patYoy ?? null;
    const opYoy = earnings?.growth?.opYoy ?? null;
    const opmChgBps = earnings?.growth?.opmDeltaBps ?? null;

    // Bar-level reaction & drift analytics when OHLCV history loaded
    let actionableDate = catalystEv?.effective_session || announcementDate;
    let dayChangePct = finite(catalystEv?.ar_1d) ? round(catalystEv.ar_1d, 2) : null;
    let openingGapPct = null;
    let rvol20 = finite(catalystEv?.vol_ratio_20d) ? round(catalystEv.vol_ratio_20d, 2) : null;
    let closingRangePct = null;
    let ret1d = null, ret3d = finite(catalystEv?.ar_3d) ? round(catalystEv.ar_3d, 2) : null;
    let ret5d = finite(catalystEv?.ar_5d) ? round(catalystEv.ar_5d, 2) : null;
    let ret10d = null, ret20d = finite(catalystEv?.ar_20d) ? round(catalystEv.ar_20d, 2) : null;
    let vsNifty500Pct = finite(catalystEv?.ar_1d) ? round(catalystEv.ar_1d, 2) : null;
    let vsSectorPct = null;
    let gainsRetainedPct = null;
    let consolidationDays = null;
    let consolidationDepthPct = null;
    let consolidationVolRatio = null;
    let postFlagBreakout = false;
    let closePrice = null;

    if (Array.isArray(bars) && bars.length >= 25) {
      const idx = findActionableIndex(bars, announcementDate, timing);
      if (idx >= 21) {
        const pre = bars[idx - 1];
        const act = bars[idx];
        const volSrc = Array.isArray(rawBars) && rawBars.length === bars.length ? rawBars : bars;
        actionableDate = act[0];
        const baseClose = pre[4];
        dayChangePct = baseClose > 0 ? round(((act[4] / baseClose) - 1) * 100, 2) : null;
        openingGapPct = baseClose > 0 ? round(((act[1] / baseClose) - 1) * 100, 2) : null;
        const rng = act[2] - act[3];
        closingRangePct = rng > 0 ? round(((act[4] - act[3]) / rng) * 100, 1) : 50;
        const v20 = mean(volSrc.slice(idx - 20, idx).map(b => b[5]));
        rvol20 = v20 > 0 ? round(volSrc[idx][5] / v20, 2) : null;

        const retAt = offset => (idx + offset < bars.length && baseClose > 0 ? round(((bars[idx + offset][4] / baseClose) - 1) * 100, 2) : null);
        ret1d = dayChangePct;
        ret3d = retAt(2);
        ret5d = retAt(4);
        ret10d = retAt(9);
        ret20d = retAt(19);

        const last = bars.at(-1);
        closePrice = round(last[4], 2);
        const daysAfter = bars.length - 1 - idx;
        consolidationDays = Math.max(0, daysAfter);

        // Gain retention: current move vs peak close since actionable bar relative to pre-results close
        if (daysAfter >= 1 && baseClose > 0) {
          const postSlice = bars.slice(idx);
          const peakClose = Math.max(...postSlice.map(b => b[4]));
          const initGain = Math.max(act[4] - baseClose, peakClose - baseClose);
          const curGain = last[4] - baseClose;
          if (initGain > 0) {
            gainsRetainedPct = round((curGain / initGain) * 100, 1);
          } else if (initGain < 0) {
            gainsRetainedPct = 0;
          }
          if (daysAfter >= 2 && daysAfter <= 25) {
            const conSlice = bars.slice(idx + 1, bars.length);
            const cHi = Math.max(...conSlice.map(b => b[2]));
            const cLo = Math.min(...conSlice.map(b => b[3]));
            consolidationDepthPct = cHi > 0 ? round(((cHi - cLo) / cHi) * 100, 1) : null;
            const conVol = mean(volSrc.slice(idx + 1, bars.length - 1).map(b => b[5]));
            consolidationVolRatio = volSrc[idx][5] > 0 && finite(conVol) ? round(conVol / volSrc[idx][5], 2) : null;
            // Fresh flag breakout today above prior consolidation highs
            if (bars.length >= idx + 4) {
              const priorConHi = Math.max(...bars.slice(idx, bars.length - 1).map(b => b[2]));
              if (last[4] > priorConHi && last[4] <= priorConHi * 1.04 && v20 > 0 && volSrc.at(-1)[5] >= v20 * 1.3) {
                postFlagBreakout = true;
              }
            }
          }
        }

        if (Array.isArray(benchBars) && benchBars.length >= 25) {
          const bMap = new Map(benchBars.map(r => [r[0], r[4]]));
          const bPre = bMap.get(pre[0]), bAct = bMap.get(act[0]);
          if (bPre > 0 && bAct > 0 && finite(dayChangePct)) {
            vsNifty500Pct = round(dayChangePct - ((bAct / bPre) - 1) * 100, 2);
          }
        }
        if (finite(sectorRet21) && finite(ret20d)) {
          vsSectorPct = round(ret20d - sectorRet21, 2);
        }
      }
    }

    const strongFundamentals = (finite(revYoy) && revYoy >= 10) && ((finite(epsYoy) && epsYoy >= 15) || (finite(patYoy) && patYoy >= 15));
    const veryStrongFundamentals = (finite(revYoy) && revYoy >= 18) && ((finite(epsYoy) && epsYoy >= 20) || (finite(patYoy) && patYoy >= 20));

    // Match 8 Research Presets
    const presetsMatched = [];
    if (strongFundamentals && finite(openingGapPct) && openingGapPct >= 3 && (!finite(closingRangePct) || closingRangePct >= 50)) {
      presetsMatched.push('earnings_gap_up');
    }
    if ((strongFundamentals || (finite(patYoy) && patYoy > 0 && finite(revYoy) && revYoy > 0)) && finite(rvol20) && rvol20 >= 2.0 && finite(dayChangePct) && dayChangePct >= 2.5 && (!finite(closingRangePct) || closingRangePct >= 60)) {
      presetsMatched.push('hv_results_breakout');
    }
    if (strongFundamentals && finite(rvol20) && rvol20 >= 1.8 && finite(dayChangePct) && dayChangePct >= 2 && finite(gainsRetainedPct) && gainsRetainedPct >= 70 && finite(consolidationDays) && consolidationDays >= 3 && consolidationDays <= 15 && (!finite(consolidationDepthPct) || consolidationDepthPct <= 11)) {
      presetsMatched.push('tight_consolidation');
    }
    if (strongFundamentals && finite(dayChangePct) && dayChangePct >= 2 && finite(consolidationDays) && consolidationDays >= 2 && consolidationDays <= 15 && finite(gainsRetainedPct) && gainsRetainedPct >= 55 && gainsRetainedPct <= 95 && (!finite(consolidationVolRatio) || consolidationVolRatio <= 0.75)) {
      presetsMatched.push('first_pullback');
    }
    if (strongFundamentals && postFlagBreakout) {
      presetsMatched.push('flag_breakout');
    }
    if (veryStrongFundamentals && finite(dayChangePct) && Math.abs(dayChangePct) <= 2.2 && ((finite(ret5d) && ret5d >= 3) || (finite(ret10d) && ret10d >= 4))) {
      presetsMatched.push('delayed_reaction');
    }
    if (veryStrongFundamentals && finite(dayChangePct) && (dayChangePct <= -2 || (finite(closingRangePct) && closingRangePct <= 25 && finite(rvol20) && rvol20 >= 1.5))) {
      presetsMatched.push('weak_reaction');
    }
    if (finite(dayChangePct) && dayChangePct >= 2 && finite(gainsRetainedPct) && gainsRetainedPct <= 25 && finite(consolidationDays) && consolidationDays >= 2) {
      presetsMatched.push('reversal_risk');
    }

    // Initial continuation setup eligibility check (Phase 4 specification)
    const continuationSetup = !!(
      finite(revYoy) && revYoy > 0 &&
      ((finite(epsYoy) && epsYoy > 0) || (finite(patYoy) && patYoy > 0)) &&
      finite(rvol20) && rvol20 >= 2.0 &&
      (!finite(closingRangePct) || closingRangePct >= 60) &&
      (consolidationDays === 0 || (finite(gainsRetainedPct) && gainsRetainedPct >= 70 && consolidationDays >= 3 && consolidationDays <= 15 && (!finite(consolidationVolRatio) || consolidationVolRatio <= 0.8)))
    );

    return {
      symbol: sym,
      announcementDate,
      actionableDate,
      timing,
      headline: headline || 'Quarterly Financial Results',
      filedUrl,
      consensusAvailable: false,
      consensusNote: 'Dated analyst consensus unavailable — earnings surprise / beat-miss labels are withheld.',
      revYoy, patYoy, epsYoy, opYoy, opmChgBps,
      closePrice,
      dayChangePct, openingGapPct, rvol20, closingRangePct,
      vsNifty500Pct, vsSectorPct,
      ret1d, ret3d, ret5d, ret10d, ret20d,
      gainsRetainedPct,
      consolidationDays, consolidationDepthPct, consolidationVolRatio,
      postFlagBreakout,
      continuationSetup,
      presetsMatched,
    };
  }

  const POST_RESULTS_PRESETS = [
    { id: 'all', name: 'All Recent Results', rule: 'All stocks with verified recent quarterly filing / announcement reaction data.' },
    { id: 'earnings_gap_up', name: '1. Earnings Gap-Up', rule: 'Rev/EPS positive YoY, opening gap >= +3%, closed in upper 50% of session range.' },
    { id: 'hv_results_breakout', name: '2. High-Volume Results Breakout', rule: 'Positive Rev & PAT/EPS YoY, RVOL >= 2.0× 20D avg, close >= +2.5% in upper 40% range.' },
    { id: 'tight_consolidation', name: '3. Post-Results Tight Consolidation', rule: 'Strong initial RVOL >= 1.8×, retained >= 70% of gain over 3–15d tight range (<= 11% depth).' },
    { id: 'first_pullback', name: '4. First Pullback After Results', rule: 'Strong results followed by low-volume pullback retaining 55–95% of initial surge.' },
    { id: 'flag_breakout', name: '5. Post-Results Flag Breakout', rule: 'Fresh breakout above completed 3–25d post-results consolidation range on >= 1.3× vol.' },
    { id: 'delayed_reaction', name: '6. Strong Results, Delayed Reaction', rule: 'Rev & EPS >= +18% YoY with flat day-1 reaction (±2.2%) followed by positive 5–10d drift.' },
    { id: 'weak_reaction', name: '7. Strong Results, Weak Reaction', rule: 'Rev & EPS >= +18% YoY met with <= -2% selloff or bottom-quartile close (supply check).' },
    { id: 'reversal_risk', name: '8. Earnings Reversal Risk', rule: 'Positive initial reaction (>= +2%) that surrendered >= 75% of initial gains.' },
  ];

  function validateContinuationSetups(events = []) {
    const matched = events.filter(e => e && e.continuationSetup);
    const completed5 = matched.map(e => e.ret5d).filter(finite);
    const completed10 = matched.map(e => e.ret10d).filter(finite);
    const completed20 = matched.map(e => e.ret20d).filter(finite);
    return {
      sampleSize: matched.length,
      completed5: completed5.length,
      mean5d: round(mean(completed5), 2),
      median5d: round(median(completed5), 2),
      mean10d: round(mean(completed10), 2),
      median10d: round(median(completed10), 2),
      mean20d: round(mean(completed20), 2),
      median20d: round(median(completed20), 2),
      insufficientSample: completed10.length < 15,
      note: completed10.length < 15
        ? `Small sample (${completed10.length} completed 10D observations) — collect more sessions before tuning thresholds.`
        : `Empirical check across ${completed10.length} completed continuation setups.`,
    };
  }

  return {
    REVISION: 't1-post-results-r1',
    POST_RESULTS_PRESETS,
    classifyAnnouncementTiming,
    evaluateEvent,
    validateContinuationSetups,
  };
});
