/* Edge Lab — Interactive 5-Strategy Portfolio Backtester (strictly causal, zero look-ahead).
 * Works standalone in Node (tests) and in-browser via window.EdgeBT.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EdgeBT = api;
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const STRATEGIES = {
    ma_trend: 'MA Trend Following (Close > SMA50 > SMA200)',
    mom_bo: 'Momentum Breakout (20D High Cross)',
    vol_bo: 'Volume-Confirmed Breakout (20D High + RVOL ≥ 1.5×)',
    rs_lead: 'Relative-Strength Leadership (Top 25% 63D RS)',
    ma_pullback: 'MA Pullback (Uptrend Reclaim of SMA20)',
  };

  function calcSMA(bars, len) {
    const out = new Float64Array(bars.length).fill(NaN);
    let s = 0;
    for (let i = 0; i < bars.length; i++) {
      s += bars[i][4];
      if (i >= len) s -= bars[i - len][4];
      if (i >= len - 1) out[i] = s / len;
    }
    return out;
  }

  function calcAvgVolPrev(bars, len) {
    const out = new Float64Array(bars.length).fill(NaN);
    let s = 0;
    for (let i = 0; i < bars.length; i++) {
      if (i >= 1) out[i] = i >= len ? s / len : NaN;
      s += bars[i][5];
      if (i >= len) s -= bars[i - len][5];
    }
    return out;
  }

  function maxHighPrev(bars, i, len) {
    let m = -Infinity;
    for (let k = Math.max(0, i - len); k < i; k++) if (bars[k][2] > m) m = bars[k][2];
    return m;
  }

  function run(universe, opts = {}) {
    const strategy = STRATEGIES[opts.strategy] ? opts.strategy : 'ma_trend';
    const initialCapital = Math.max(10000, Number(opts.initialCapital) || 500000);
    const maxPositions = Math.max(1, Math.min(25, Number(opts.maxPositions) || (universe.length === 1 ? 1 : 8)));
    const stopPct = Math.max(0, Math.min(35, Number(opts.stopPct ?? 7)));
    const targetR = Math.max(0, Number(opts.targetR ?? 0));
    const maxHold = Math.max(5, Math.min(250, Number(opts.maxHold ?? 60)));
    const exitMode = opts.exitMode || 'sma20';
    const entryMode = opts.entryMode === 'signal_close' ? 'signal_close' : 'next_open';
    const sizeMode = opts.sizeMode === 'risk_pct' ? 'risk_pct' : 'fixed_pct';
    const sizeVal = Math.max(0.25, Math.min(100, Number(opts.sizeVal ?? (sizeMode === 'risk_pct' ? 1.0 : (universe.length === 1 ? 100 : 12.5)))));
    const costBps = Math.max(0, Math.min(150, Number(opts.costBps ?? 15)));
    const slipBps = Math.max(0, Math.min(100, Number(opts.slipBps ?? 10)));
    const feeRate = (costBps + slipBps) / 10000;
    const periodDays = Math.max(0, Number(opts.periodDays ?? 0));

    // Precompute per-symbol causal indicators
    const items = [];
    const allDatesSet = new Set();
    for (const u of universe) {
      const a = Array.isArray(u.a) ? u.a : [];
      if (a.length < 30) continue;
      const idxByDate = new Map();
      a.forEach((b, i) => { idxByDate.set(b[0], i); allDatesSet.add(b[0]); });
      items.push({ s: u.s, a, idxByDate, s20: calcSMA(a, 20), s50: calcSMA(a, 50), s200: calcSMA(a, 200), va20: calcAvgVolPrev(a, 20) });
    }
    let dates = [...allDatesSet].sort();
    if (periodDays > 0 && dates.length > periodDays) dates = dates.slice(-periodDays);
    if (!dates.length || !items.length) {
      return { ok: false, reason: 'Insufficient OHLCV history for the selected stock/universe.' };
    }

    // Build causal RS rank map on each date for rs_lead strategy
    let cash = initialCapital;
    const positions = new Map(); // sym -> pos
    let pendingEntries = [];
    const trades = [];
    const equityCurve = [];
    let peakEq = initialCapital;
    let maxDdPct = 0;

    function closePos(sym, pos, d, rawFill, reason) {
      const fill = rawFill * (1 - feeRate);
      const proceeds = fill * pos.qty;
      cash += proceeds;
      const costBasis = pos.entryFill * pos.qty;
      const pnl = proceeds - costBasis;
      const retPct = (pnl / costBasis) * 100;
      const rMult = pos.riskPerShare > 0 ? pnl / (pos.riskPerShare * pos.qty) : null;
      trades.push({
        symbol: sym,
        entryDate: pos.entryDate,
        exitDate: d,
        qty: pos.qty,
        entryPx: pos.entryPx,
        exitPx: rawFill,
        pnl,
        retPct,
        rMult,
        bars: pos.bars,
        reason,
      });
      positions.delete(sym);
    }

    function checkSignal(it, i, rsCut) {
      const a = it.a, b = a[i];
      if (!b || b[4] <= 0 || b[5] <= 0 || b[2] < b[3]) return false;
      const c = b[4], s20 = it.s20[i], s50 = it.s50[i], s200 = it.s200[i];
      const prevC = i > 0 ? a[i - 1][4] : NaN;
      if (strategy === 'ma_trend') {
        return i >= 200 && Number.isFinite(s50) && Number.isFinite(s200) && c > s50 && s50 > s200 && prevC <= it.s50[i - 1];
      }
      if (strategy === 'mom_bo') {
        if (i < 21) return false;
        const piv = maxHighPrev(a, i, 20);
        const prevPiv = maxHighPrev(a, i - 1, 20);
        return c >= piv && prevC < prevPiv;
      }
      if (strategy === 'vol_bo') {
        if (i < 21) return false;
        const piv = maxHighPrev(a, i, 20);
        const prevPiv = maxHighPrev(a, i - 1, 20);
        return c >= piv && prevC < prevPiv && it.va20[i] > 0 && b[5] >= it.va20[i] * 1.5;
      }
      if (strategy === 'rs_lead') {
        if (i < 64 || !Number.isFinite(rsCut) || !Number.isFinite(s50)) return false;
        const r63 = c / a[i - 63][4] - 1;
        const piv = maxHighPrev(a, i, 20);
        return r63 >= rsCut && c > s50 && c >= piv * 0.98 && prevC < maxHighPrev(a, i - 1, 20);
      }
      if (strategy === 'ma_pullback') {
        if (i < 55 || !Number.isFinite(s20) || !Number.isFinite(s50)) return false;
        const trend = c > s50 && (!Number.isFinite(s200) || s50 > s200);
        return trend && b[3] <= s20 * 1.015 && c >= s20 && prevC > it.s20[i - 1];
      }
      return false;
    }

    function openPos(it, d, rawEntry) {
      if (positions.size >= maxPositions || positions.has(it.s)) return;
      const entryFill = rawEntry * (1 + feeRate);
      const stopPx = stopPct > 0 ? rawEntry * (1 - stopPct / 100) : null;
      const riskPerShare = stopPx ? (rawEntry - stopPx) : 0;
      const eq = cash + [...positions.values()].reduce((s, p) => s + p.lastClose * p.qty, 0);
      const maxBudget = Math.min(cash, eq * (sizeMode === 'fixed_pct' ? sizeVal / 100 : 1 / maxPositions));
      let qty = Math.floor(maxBudget / entryFill);
      if (sizeMode === 'risk_pct' && riskPerShare > 0) {
        qty = Math.min(qty, Math.floor((eq * (sizeVal / 100)) / riskPerShare));
      }
      if (qty < 1) return;
      cash -= qty * entryFill;
      const targetPx = (targetR > 0 && riskPerShare > 0) ? rawEntry + targetR * riskPerShare : null;
      positions.set(it.s, { entryDate: d, entryPx: rawEntry, entryFill, qty, stopPx, targetPx, riskPerShare, lastClose: rawEntry, bars: 1, pendingExit: null });
    }

    for (let di = 0; di < dates.length; di++) {
      const d = dates[di];

      // 1. Pending exits at today's open
      for (const it of items) {
        const pos = positions.get(it.s);
        if (!pos || !pos.pendingExit) continue;
        const idx = it.idxByDate.get(d);
        if (idx === undefined) continue;
        const b = it.a[idx];
        if (b[1] <= 0 || b[2] === b[3] || b[5] <= 0) continue; // Locked circuit / no volume
        closePos(it.s, pos, d, b[1], pos.pendingExit);
      }

      // 2. Pending entries at next-session open (strictly causal)
      if (entryMode === 'next_open' && pendingEntries.length) {
        for (const it of pendingEntries) {
          const idx = it.idxByDate.get(d);
          if (idx === undefined) continue;
          const b = it.a[idx];
          if (b[1] <= 0 || b[2] === b[3] || b[5] <= 0) continue;
          openPos(it, d, b[1]);
        }
        pendingEntries = [];
      }

      // 3. Manage open positions (conservative: stop beats target on same bar; gaps fill at open)
      for (const it of items) {
        const pos = positions.get(it.s);
        if (!pos) continue;
        const idx = it.idxByDate.get(d);
        if (idx === undefined) continue;
        const b = it.a[idx];
        const isEntryDay = pos.entryDate === d;
        if (!isEntryDay) pos.bars++;
        pos.lastClose = b[4];

        if (b[2] > b[3] && b[5] > 0) {
          if (!isEntryDay && pos.stopPx && b[1] <= pos.stopPx) { closePos(it.s, pos, d, b[1], 'stop_gap'); continue; }
          if (!isEntryDay && pos.targetPx && b[1] >= pos.targetPx) { closePos(it.s, pos, d, b[1], 'target_gap'); continue; }
          if (pos.stopPx && b[3] <= pos.stopPx) { closePos(it.s, pos, d, pos.stopPx, 'stop'); continue; }
          if (!isEntryDay && pos.targetPx && b[2] >= pos.targetPx) { closePos(it.s, pos, d, pos.targetPx, 'target'); continue; }
        }
        if (exitMode === 'sma20' && Number.isFinite(it.s20[idx]) && b[4] < it.s20[idx]) pos.pendingExit = 'sma20_exit';
        else if (exitMode === 'sma50' && Number.isFinite(it.s50[idx]) && b[4] < it.s50[idx]) pos.pendingExit = 'sma50_exit';
        else if (pos.bars >= maxHold) pos.pendingExit = 'time_exit';
      }

      // 4. End-of-day mark-to-market
      const mtm = [...positions.values()].reduce((s, p) => s + p.lastClose * p.qty, 0);
      const eq = cash + mtm;
      if (eq > peakEq) peakEq = eq;
      const dd = peakEq > 0 ? ((eq / peakEq) - 1) * 100 : 0;
      if (dd < maxDdPct) maxDdPct = dd;
      equityCurve.push({ d, eq });

      // 5. Evaluate EOD signals for next session open (or close if user explicitly toggled warning mode)
      let rsCut = NaN;
      if (strategy === 'rs_lead') {
        const vals = [];
        for (const it of items) {
          const idx = it.idxByDate.get(d);
          if (idx !== undefined && idx >= 63) vals.push(it.a[idx][4] / it.a[idx - 63][4] - 1);
        }
        if (vals.length >= 4) { vals.sort((a, b) => a - b); rsCut = vals[Math.floor(vals.length * 0.75)]; }
        else rsCut = items.length === 1 ? 0.05 : NaN;
      }
      const fired = [];
      for (const it of items) {
        const idx = it.idxByDate.get(d);
        if (idx === undefined || positions.has(it.s)) continue;
        if (checkSignal(it, idx, rsCut)) fired.push(it);
      }
      if (entryMode === 'signal_close') {
        for (const it of fired) {
          const idx = it.idxByDate.get(d);
          if (idx !== undefined) openPos(it, d, it.a[idx][4]);
        }
      } else {
        pendingEntries = fired;
      }
    }

    // Close remaining positions at last known close for accounting completeness
    const lastD = dates[dates.length - 1];
    for (const [sym, pos] of [...positions.entries()]) {
      closePos(sym, pos, lastD, pos.lastClose, 'end_of_test');
    }

    const finalEquity = cash;
    const netReturnPct = ((finalEquity / initialCapital) - 1) * 100;
    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl <= 0);
    const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
    const avgWin = wins.length ? grossWin / wins.length : 0;
    const avgLoss = losses.length ? -grossLoss / losses.length : 0;
    const avgWinPct = wins.length ? wins.reduce((s, t) => s + t.retPct, 0) / wins.length : 0;
    const avgLossPct = losses.length ? losses.reduce((s, t) => s + t.retPct, 0) / losses.length : 0;
    const rr = avgLoss < 0 ? Math.abs(avgWin / avgLoss) : (avgWin > 0 ? Infinity : 0);
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);

    return {
      ok: true,
      strategy,
      strategyLabel: STRATEGIES[strategy],
      startDate: dates[0],
      endDate: lastD,
      barsCount: dates.length,
      universeCount: items.length,
      entryMode,
      initialCapital,
      finalEquity,
      netReturnPct,
      maxDdPct,
      totalTrades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRatePct: trades.length ? (wins.length / trades.length) * 100 : 0,
      avgWin,
      avgLoss,
      avgWinPct,
      avgLossPct,
      rr,
      profitFactor,
      equityCurve,
      trades,
    };
  }

  return { STRATEGIES, run };
});
