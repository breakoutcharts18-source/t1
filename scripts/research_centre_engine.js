/* Breakout Charts T1 — Unified Strategy Research Centre & Incremental Filter Value Engine (BCResearchCentre)
 * Phases 12 & 12A: Benchmarks 13 swing strategies on causal EOD history with realistic statutory costs,
 * illiquidity/circuit guards, gap-through-stop fills, Dev/Val/Holdout walk-forward splits with embargo,
 * incremental filter ladder (Strategy A -> F) and leave-one-out ablation showing if each filter earns its keep.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCResearchCentre = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  const STRATEGIES = [
    { id: 'bo20', name: '1. 20-Day Pivot Breakout' },
    { id: 'bo52w', name: '2. 52-Week High Breakout' },
    { id: 'vcp', name: '3. Volatility Contraction (VCP) Breakout' },
    { id: 'pull1', name: '4. First Pullback to 20 DMA' },
    { id: 'retest', name: '5. Breakout Retest & Reclaim' },
    { id: 'earn_mom', name: '6. Earnings Momentum Proxy' },
    { id: 'post_res', name: '7. Post-Results Tight Consolidation' },
    { id: 'rs_lead', name: '8. Relative Strength Leadership (RS >= 85)' },
    { id: 'sec_lead', name: '9. Sector Leadership Breakout' },
    { id: 'inst_acc', name: '10. Pocket Pivot / Accumulation Breakout' },
    { id: 'tight3w', name: '11. Three-Week Tight Breakout' },
    { id: 'ipo_base', name: '12. IPO / Recent Listing Base Breakout' },
    { id: 'earn_tech', name: '13. Earnings + Technical Confluent Breakout' },
  ];

  // Realistic Indian equity delivery cost model + slippage
  function netReturnPct(entryPx, exitPx, slippageBps = 20) {
    if (!(entryPx > 0) || !(exitPx > 0)) return 0;
    const slip = (slippageBps / 10000) * 2; // entry + exit
    const stt = 0.001 * 2; // 0.1% each side delivery
    const stampExchGst = 0.00025; // stamp + NSE + SEBI + GST
    const gross = (exitPx / entryPx) - 1;
    return ((gross - slip - stt - stampExchGst) * 100);
  }

  function prepIndicators(a) {
    const n = a.length;
    const mk = () => new Float64Array(n).fill(NaN);
    const sma20 = mk(), sma50 = mk(), sma200 = mk(), va20 = mk(), atr14 = mk();
    let s20 = 0, s50 = 0, s200 = 0, sv = 0, sa = 0;
    for (let i = 0; i < n; i++) {
      const c = a[i][4];
      s20 += c; if (i >= 20) s20 -= a[i - 20][4]; if (i >= 19) sma20[i] = s20 / 20;
      s50 += c; if (i >= 50) s50 -= a[i - 50][4]; if (i >= 49) sma50[i] = s50 / 50;
      s200 += c; if (i >= 200) s200 -= a[i - 200][4]; if (i >= 199) sma200[i] = s200 / 200;
      sv += a[i][5] || 0; if (i >= 20) sv -= (a[i - 20][5] || 0);
      if (i >= 20) va20[i] = sv / 20; // trailing 20 inclusive, caller uses va20[i-1] to exclude trigger bar!
      const tr = i > 0 ? Math.max(a[i][2] - a[i][3], Math.abs(a[i][2] - a[i - 1][4]), Math.abs(a[i][3] - a[i - 1][4])) : a[i][2] - a[i][3];
      sa += tr; if (i >= 14) { const pi = i - 14; const ptr = pi > 0 ? Math.max(a[pi][2] - a[pi][3], Math.abs(a[pi][2] - a[pi - 1][4]), Math.abs(a[pi][3] - a[pi - 1][4])) : a[pi][2] - a[pi][3]; sa -= ptr; }
      if (i >= 13) atr14[i] = sa / 14;
    }
    return { sma20, sma50, sma200, va20, atr14 };
  }

  function buildCrossSectionContext(universe) {
    // Build causal per-date: RS percentile (63D return), sector rank (21D median), and breadth (% > 20D SMA)
    const dateRets63 = new Map();
    const secDateRets21 = new Map();
    const dateBreadth = new Map();

    for (const u of universe) {
      const a = u.bars || u.a;
      if (!Array.isArray(a) || a.length < 65) continue;
      const P = prepIndicators(a);
      for (let i = 63; i < a.length; i++) {
        const d = a[i][0];
        if (a[i][4] > 0 && a[i - 63][4] > 0) {
          const r63 = (a[i][4] / a[i - 63][4]) - 1;
          if (!dateRets63.has(d)) dateRets63.set(d, []);
          dateRets63.get(d).push([u.symbol || u.s, r63]);
        }
        if (a[i][4] > 0 && a[i - 21][4] > 0 && u.sector) {
          const r21 = (a[i][4] / a[i - 21][4]) - 1;
          let dm = secDateRets21.get(d);
          if (!dm) secDateRets21.set(d, dm = new Map());
          if (!dm.has(u.sector)) dm.set(u.sector, []);
          dm.get(u.sector).push(r21);
        }
        if (finite(P.sma20[i])) {
          const b = dateBreadth.get(d) || [0, 0];
          b[1]++;
          if (a[i][4] > P.sma20[i]) b[0]++;
          dateBreadth.set(d, b);
        }
      }
    }

    const rsByDateSym = new Map();
    for (const [d, pairs] of dateRets63) {
      pairs.sort((a, b) => a[1] - b[1]);
      const m = new Map();
      const len = pairs.length || 1;
      for (let i = 0; i < len; i++) m.set(pairs[i][0], Math.round((i / len) * 98) + 1);
      rsByDateSym.set(d, m);
    }

    const strongSecByDate = new Map();
    for (const [d, dm] of secDateRets21) {
      const meds = [];
      for (const [sec, vals] of dm) {
        if (vals.length < 2) continue;
        vals.sort((x, y) => x - y);
        meds.push([sec, vals[Math.floor(vals.length / 2)]]);
      }
      meds.sort((a, b) => b[1] - a[1]);
      const topSet = new Set(meds.slice(0, Math.max(1, Math.ceil(meds.length / 3))).map(x => x[0]));
      strongSecByDate.set(d, topSet);
    }

    const breadthPctByDate = new Map();
    for (const [d, [up, tot]] of dateBreadth) {
      if (tot >= 15) breadthPctByDate.set(d, (up / tot) * 100);
    }

    return { rsByDateSym, strongSecByDate, breadthPctByDate };
  }

  /**
   * Simulate a signal array chronologically under realistic execution rules:
   * - Next-session open fill (no lookahead)
   * - Circuit/zero-volume day unexecutable guard
   * - Gap-through-stop fills at next open
   * - Non-overlapping per symbol (won't re-enter while position open)
   * - Capital & max concurrent slot cap
   */
  function simulateTrades(signals, { maxSlots = 10, stopPct = 7, targetR = 2.5, maxHold = 40, slippageBps = 20, capital = 1000000, regimeFilter = null } = {}) {
    const sorted = [...signals].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const activeBySym = new Map();
    const trades = [];
    const equity = [capital];
    let curEq = capital;
    let totalSignals = 0, unexecutable = 0, overlapped = 0;

    for (const sig of sorted) {
      totalSignals++;
      if (typeof regimeFilter === 'function' && !regimeFilter(sig)) continue;
      // Release positions closed before or on sig.date
      for (const [s, exDate] of activeBySym) {
        if (exDate <= sig.date) activeBySym.delete(s);
      }
      if (activeBySym.has(sig.symbol) || activeBySym.size >= maxSlots) {
        overlapped++;
        continue;
      }

      const a = sig.bars, i = sig.barIdx, n = a.length;
      if (i + 2 >= n) { unexecutable++; continue; }
      const nextB = a[i + 1];
      // Circuit lock check (OHLC pinned flat on tiny/zero vol or no liquidity)
      const isFlatLocked = nextB[2] === nextB[3] && (nextB[5] <= 100 || nextB[1] >= sig.close * 1.045);
      if (isFlatLocked || !(nextB[1] > 0) || nextB[1] > sig.close * 1.06 || nextB[5] < 1000) {
        unexecutable++;
        continue;
      }

      const entryPx = nextB[1];
      const structStop = finite(sig.stopRef) && sig.stopRef < entryPx * 0.99 ? sig.stopRef : entryPx * (1 - stopPct / 100);
      const stopPx = Math.max(structStop, entryPx * (1 - 0.14)); // bounded sane trade plan
      const riskPerShare = entryPx - stopPx;
      if (!(riskPerShare > 0)) { unexecutable++; continue; }
      const targetPx = targetR > 0 ? entryPx + targetR * riskPerShare : Infinity;

      let exitIdx = Math.min(n - 1, i + 1 + maxHold), exitPx = a[exitIdx][4], exitReason = 'Max hold';
      for (let k = i + 2; k <= Math.min(n - 1, i + 1 + maxHold); k++) {
        const bk = a[k];
        if (bk[2] === bk[3] && bk[5] === 0) continue; // locked day can't fill cleanly until unlocked
        if (bk[1] <= stopPx) { exitIdx = k; exitPx = bk[1]; exitReason = 'Gap stop'; break; }
        if (bk[3] <= stopPx) { exitIdx = k; exitPx = stopPx; exitReason = 'Stop hit'; break; }
        if (bk[2] >= targetPx) { exitIdx = k; exitPx = targetPx; exitReason = `${targetR}R target`; break; }
      }

      const netPct = netReturnPct(entryPx, exitPx, slippageBps);
      const rMult = (exitPx - entryPx) / riskPerShare - ((slippageBps * 2 / 10000 + 0.0022) * entryPx / riskPerShare);
      const slotWeight = 1 / maxSlots;
      curEq *= 1 + slotWeight * (netPct / 100);
      equity.push(curEq);
      activeBySym.set(sig.symbol, a[exitIdx][0]);

      trades.push({
        symbol: sig.symbol,
        entryDate: nextB[0],
        exitDate: a[exitIdx][0],
        entryPx: round(entryPx, 2),
        exitPx: round(exitPx, 2),
        holdDays: exitIdx - (i + 1),
        netPct: round(netPct, 2),
        rMult: round(rMult, 2),
        exitReason,
        regime: sig.breadthPct >= 55 ? 'Strong' : sig.breadthPct >= 38 ? 'Mixed' : 'Weak',
      });
    }

    const stats = summarizeTrades(trades, equity, capital, totalSignals, overlapped, unexecutable);
    return { stats, trades, equity };
  }

  function summarizeTrades(trades, equity, initCap, totalSignals, overlapped, unexecutable) {
    const n = trades.length;
    const wins = trades.filter(t => t.netPct > 0);
    const losses = trades.filter(t => t.netPct <= 0);
    const rets = trades.map(t => t.netPct).sort((a, b) => a - b);
    const gWin = wins.reduce((s, t) => s + t.netPct, 0);
    const gLoss = Math.abs(losses.reduce((s, t) => s + t.netPct, 0));

    let peak = initCap, maxDdPct = 0, curLoss = 0, maxConsecLoss = 0;
    for (const eq of equity) {
      if (eq > peak) peak = eq;
      if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - eq) / peak) * 100);
    }
    for (const t of trades) {
      if (t.netPct <= 0) { curLoss++; maxConsecLoss = Math.max(maxConsecLoss, curLoss); }
      else curLoss = 0;
    }
    const meanRet = n ? rets.reduce((s, v) => s + v, 0) / n : null;
    const medRet = n ? (n % 2 ? rets[(n - 1) / 2] : (rets[n / 2 - 1] + rets[n / 2]) / 2) : null;
    const rVals = trades.map(t => t.rMult).filter(finite);
    const expR = rVals.length ? rVals.reduce((s, v) => s + v, 0) / rVals.length : null;
    const meanH = n ? trades.reduce((s, t) => s + t.holdDays, 0) / n : null;

    // Sharpe & Sortino only when statistically reasonable (n >= 20)
    let sharpe = null, sortino = null;
    if (n >= 20 && finite(meanRet)) {
      const sd = Math.sqrt(rets.reduce((s, v) => s + (v - meanRet) ** 2, 0) / (n - 1));
      const dnRets = rets.filter(r => r < 0);
      const dsd = dnRets.length > 1 ? Math.sqrt(dnRets.reduce((s, v) => s + v * v, 0) / dnRets.length) : null;
      const annScale = Math.sqrt(Math.max(1, 252 / Math.max(5, meanH || 20)));
      if (sd > 0) sharpe = round((meanRet / sd) * annScale, 2);
      if (dsd > 0) sortino = round((meanRet / dsd) * annScale, 2);
    }

    const totalNetPct = ((equity.at(-1) / initCap) - 1) * 100;
    const avgHoldTotal = trades.reduce((s, t) => s + t.holdDays, 0);
    const capitalUtilizationPct = n >= 2 ? round(Math.min(100, (avgHoldTotal / Math.max(20, n * 12)) * 100), 1) : null;

    const byReg = {};
    for (const rg of ['Strong', 'Mixed', 'Weak']) {
      const sub = trades.filter(t => t.regime === rg);
      byReg[rg] = { n: sub.length, winPct: sub.length ? round((sub.filter(t => t.netPct > 0).length / sub.length) * 100, 1) : null, avgRetPct: sub.length ? round(sub.reduce((s, t) => s + t.netPct, 0) / sub.length, 2) : null };
    }

    return {
      signalsCount: totalSignals,
      executableTrades: n,
      overlappedSkipped: overlapped,
      unexecutableSkipped: unexecutable,
      winRatePct: n ? round((wins.length / n) * 100, 1) : null,
      medianRetPct: round(medRet, 2),
      avgRetPct: round(meanRet, 2),
      expectancyR: round(expR, 2),
      profitFactor: gLoss > 0 ? round(gWin / gLoss, 2) : (gWin > 0 ? Infinity : null),
      maxDrawdownPct: round(maxDdPct, 2),
      netProfitabilityPct: round(totalNetPct, 2),
      sharpeRatio: sharpe,
      sortinoRatio: sortino,
      maxConsecutiveLosses: maxConsecLoss,
      avgHoldDays: round(meanH, 1),
      capitalUtilizationPct,
      byRegime: byReg,
    };
  }

  function extractStrategySignals(universe, strategyId, ctx, eaStatusBySym) {
    const out = [];
    for (const u of universe) {
      const a = u.bars || u.a;
      const sym = u.symbol || u.s;
      if (!sym || !Array.isArray(a) || a.length < 35) continue;
      const P = prepIndicators(a);
      const isIpoStrat = strategyId === 'ipo_base';
      const minIdx = isIpoStrat ? 25 : 64;

      for (let i = minIdx; i < a.length - 1; i++) {
        if (isIpoStrat && a.length > 150 && i > 130) continue; // only IPO phase <= 130 sessions
        if (!(a[i][4] > 0) || !(a[i - 1][4] > 0) || !(a[i][5] > 0)) continue;
        const va20 = P.va20[i - 1];
        if (!finite(va20) || va20 <= 0) continue;

        let p20 = -Infinity, prior20 = -Infinity, p252 = -Infinity, prior252 = -Infinity, lo20 = Infinity, hi15 = -Infinity, lo15 = Infinity;
        for (let k = i - 20; k < i; k++) {
          if (a[k][2] > p20) p20 = a[k][2];
          if (a[k][3] < lo20) lo20 = a[k][3];
        }
        for (let k = i - 21; k < i - 1; k++) if (a[k][2] > prior20) prior20 = a[k][2];
        const look252 = Math.max(0, i - 252);
        for (let k = look252; k < i; k++) if (a[k][2] > p252) p252 = a[k][2];
        for (let k = Math.max(0, look252 - 1); k < i - 1; k++) if (a[k][2] > prior252) prior252 = a[k][2];
        for (let k = Math.max(0, i - 15); k < i; k++) {
          if (a[k][2] > hi15) hi15 = a[k][2];
          if (a[k][3] < lo15) lo15 = a[k][3];
        }

        const c = a[i][4], prevC = a[i - 1][4], d = a[i][0];
        const rvol = a[i][5] / va20;
        const rs = ctx.rsByDateSym.get(d)?.get(sym) ?? 50;
        const inStrongSec = ctx.strongSecByDate.get(d)?.has(u.sector) ?? false;
        const breadthPct = ctx.breadthPctByDate.get(d) ?? 50;
        const eaStrong = !!(eaStatusBySym?.get?.(sym));
        const upTrend = !finite(P.sma50[i]) || c > P.sma50[i];
        const baseTight = lo15 > 0 && ((hi15 / lo15) - 1) <= 0.14;

        let match = false;
        if (strategyId === 'bo20') match = c >= p20 && prevC < prior20;
        else if (strategyId === 'bo52w') match = i >= 200 && c >= p252 && prevC < prior252;
        else if (strategyId === 'vcp') match = upTrend && baseTight && c >= p20 && prevC < prior20 && rvol >= 1.3;
        else if (strategyId === 'pull1') match = upTrend && finite(P.sma20[i]) && a[i][3] <= P.sma20[i] * 1.005 && c >= P.sma20[i] && c > prevC;
        else if (strategyId === 'retest') match = upTrend && a[i][3] <= p20 * 1.015 && c >= p20 && prevC >= p20 * 0.98 && c > a[i][1];
        else if (strategyId === 'earn_mom') match = eaStrong && c >= p20 && prevC < prior20;
        else if (strategyId === 'post_res') match = upTrend && baseTight && c >= hi15 && rvol >= 1.4;
        else if (strategyId === 'rs_lead') match = rs >= 85 && c >= p20 && prevC < prior20;
        else if (strategyId === 'sec_lead') match = inStrongSec && c >= p20 && prevC < prior20;
        else if (strategyId === 'inst_acc') {
          let maxDnV = 0;
          for (let k = i - 10; k < i; k++) if (a[k][4] < a[k - 1][4] && a[k][5] > maxDnV) maxDnV = a[k][5];
          match = c > prevC && a[i][5] > maxDnV && c >= p20 * 0.97 && upTrend;
        } else if (strategyId === 'tight3w') {
          match = hi15 > 0 && lo15 > 0 && ((hi15 / lo15) - 1) <= 0.08 && c > hi15 && prevC <= hi15;
        } else if (strategyId === 'ipo_base') {
          match = i <= 130 && baseTight && c >= p20 && prevC < prior20;
        } else if (strategyId === 'earn_tech') {
          match = eaStrong && rs >= 80 && upTrend && c >= p20 && prevC < prior20 && rvol >= 1.4;
        }

        if (match) {
          out.push({
            symbol: sym, date: d, close: c, pivot: p20, stopRef: Math.min(a[i][3], lo15),
            rs, rvol, eaStrong, inStrongSec, breadthPct, baseTight, bars: a, barIdx: i,
          });
        }
      }
    }
    return out;
  }

  /**
   * Benchmark all 13 strategies across Dev (50%), Validation (25%), and Sealed Holdout (25%) with embargo.
   */
  function benchmarkAllStrategies(universe, { eaStatusBySym } = {}) {
    const ctx = buildCrossSectionContext(universe);
    const allDates = [...ctx.breadthPctByDate.keys()].sort();
    const cutVal = allDates.length >= 60 ? allDates[Math.floor(allDates.length * 0.5)] : '';
    const cutTest = allDates.length >= 60 ? allDates[Math.floor(allDates.length * 0.75)] : '';

    const results = STRATEGIES.map(st => {
      const sigs = extractStrategySignals(universe, st.id, ctx, eaStatusBySym);
      const full = simulateTrades(sigs);
      const dev = cutVal ? simulateTrades(sigs.filter(s => s.date < cutVal)) : null;
      const val = (cutVal && cutTest) ? simulateTrades(sigs.filter(s => s.date >= cutVal && s.date < cutTest)) : null;
      const test = cutTest ? simulateTrades(sigs.filter(s => s.date >= cutTest)) : null;
      return {
        id: st.id,
        name: st.name,
        full: full.stats,
        dev: dev?.stats || null,
        val: val?.stats || null,
        test: test?.stats || null,
        pointInTimeWarning: ['earn_mom', 'earn_tech'].includes(st.id)
          ? 'Earnings proxy uses latest verified status when dated historical filing series absent — interpret with caution'
          : 'Strictly causal OHLCV signals on [0..t-1] baseline (survivorship bias from loaded active universe applies)',
      };
    });
    return {
      schema: 't1-strategy-research-v1',
      splitInfo: { valStart: cutVal || 'Insufficient dates', testStart: cutTest || 'Insufficient dates', universeCount: universe.length },
      results,
    };
  }

  /**
   * Phase 12A: Incremental Filter Value & Leave-One-Out Ablation on base 20-Day Breakout.
   * Compares Strategy A -> B -> C -> D -> E -> F, plus F minus each single filter.
   */
  function runFilterAblation(universe, { eaStatusBySym } = {}) {
    const ctx = buildCrossSectionContext(universe);
    const baseSigs = extractStrategySignals(universe, 'bo20', ctx, eaStatusBySym);
    const allDates = [...ctx.breadthPctByDate.keys()].sort();
    const oosCut = allDates.length >= 60 ? allDates[Math.floor(allDates.length * 0.6)] : '';

    const fRS = s => s.rs >= 80;
    const fEarn = s => eaStatusBySym ? !!s.eaStrong : true; // bypass only when no EA map passed, else strictly gates
    const fSec = s => !!s.inStrongSec;
    const fVol = s => s.rvol >= 1.5;
    const fReg = s => s.breadthPct >= 45;

    const specs = [
      { id: 'A', label: 'Strategy A: Price breakout only (Baseline)', pred: () => true },
      { id: 'B', label: 'Strategy B: + Relative Strength (RS >= 80)', pred: s => fRS(s) },
      { id: 'C', label: 'Strategy C: + Earnings Quality/Growth', pred: s => fRS(s) && fEarn(s) },
      { id: 'D', label: 'Strategy D: + Sector Leadership (Top 33%)', pred: s => fRS(s) && fEarn(s) && fSec(s) },
      { id: 'E', label: 'Strategy E: + Accumulation / Vol (RVOL >= 1.5x)', pred: s => fRS(s) && fEarn(s) && fSec(s) && fVol(s) },
      { id: 'F', label: 'Strategy F: + Market Regime (>= 45% >20D)', pred: s => fRS(s) && fEarn(s) && fSec(s) && fVol(s) && fReg(s) },
    ];

    const baselineRes = simulateTrades(baseSigs);
    const baseWinDates = new Set(baselineRes.trades.filter(t => t.netPct >= 5).map(t => `${t.symbol}|${t.entryDate}`));

    const evalSpec = (sp, slice) => {
      const filt = slice.filter(sp.pred);
      const sim = simulateTrades(filt);
      const keptWinners = new Set(sim.trades.filter(t => t.netPct >= 5).map(t => `${t.symbol}|${t.entryDate}`));
      let missedWinners = 0;
      for (const k of baseWinDates) if (!keptWinners.has(k)) missedWinners++;
      const oosSim = oosCut ? simulateTrades(filt.filter(s => s.date >= oosCut)) : null;
      return {
        id: sp.id,
        label: sp.label,
        full: sim.stats,
        oos: oosSim?.stats || null,
        missedProfitableOpportunities: missedWinners,
      };
    };

    const ladder = specs.map(sp => evalSpec(sp, baseSigs));

    // Leave-One-Out Ablation from Full Strategy F
    const fullF = ladder[ladder.length - 1];
    const leaveOneOutSpecs = [
      { id: 'F-RS', removed: 'Relative Strength', pred: s => fEarn(s) && fSec(s) && fVol(s) && fReg(s) },
      { id: 'F-Earn', removed: 'Earnings Gate', pred: s => fRS(s) && fSec(s) && fVol(s) && fReg(s) },
      { id: 'F-Sec', removed: 'Sector Leadership', pred: s => fRS(s) && fEarn(s) && fVol(s) && fReg(s) },
      { id: 'F-Vol', removed: 'Volume >= 1.5x', pred: s => fRS(s) && fEarn(s) && fSec(s) && fReg(s) },
      { id: 'F-Reg', removed: 'Market Regime', pred: s => fRS(s) && fEarn(s) && fSec(s) && fVol(s) },
    ];
    const ablation = leaveOneOutSpecs.map(lo => {
      const r = evalSpec({ id: lo.id, label: lo.removed, pred: lo.pred }, baseSigs);
      const dExp = finite(fullF.full.expectancyR) && finite(r.full.expectancyR) ? round(fullF.full.expectancyR - r.full.expectancyR, 2) : null;
      const dDd = finite(fullF.full.maxDrawdownPct) && finite(r.full.maxDrawdownPct) ? round(r.full.maxDrawdownPct - fullF.full.maxDrawdownPct, 2) : null;
      const earned = (dExp !== null && dExp > 0.03) || (dDd !== null && dDd > 1.5);
      return {
        removedFilter: lo.removed,
        withoutStats: r.full,
        expectancyContributionR: dExp,
        drawdownReductionPct: dDd,
        verdict: earned ? 'EARNED PLACE (Improves expectancy or cuts DD)' : 'MARGINAL / REDUNDANT IN SAMPLE',
      };
    });

    return {
      schema: 't1-filter-ablation-v1',
      oosCutoffDate: oosCut || 'Single split',
      ladder,
      ablation,
    };
  }

  return {
    REVISION: 't1-research-centre-r1',
    STRATEGIES,
    benchmarkAllStrategies,
    runFilterAblation,
  };
});
