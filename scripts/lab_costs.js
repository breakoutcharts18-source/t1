/* Exact JavaScript parity port of alpha/costs.py CostModel & execution helpers.
 * Dual-exported UMD module (window.BCLabCosts & module.exports).
 * Ensures Python backtests and JS Swing Lab / ALPHA paper ledgers reconcile to the paise.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BCLabCosts = api;
})(globalThis, function () {
  'use strict';

  const finite = Number.isFinite;
  const roundPaise = v => (finite(v) ? Math.round((v + Number.EPSILON * (v >= 0 ? 1 : -1)) * 100) / 100 : null);

  const DEFAULT_MODEL = Object.freeze({
    brokerageBps: 0.0,
    sttBuyBps: 10.0,
    sttSellBps: 10.0,
    stampBuyBps: 1.5,
    exchangeBps: 0.297,
    sebiBps: 0.01,
    gstRate: 0.18,
    dpSellInr: 15.93,
    slipLargeBps: 5.0,   // >= Rs 50 cr avg daily turnover (5e8 INR)
    slipMidBps: 12.0,    // Rs 10-50 cr (1e8 .. 5e8 INR)
    slipSmallBps: 25.0,  // < Rs 10 cr (< 1e8 INR)
    multiplier: 1.0,
  });

  function createCostModel(overrides = {}) {
    const m = { ...DEFAULT_MODEL, ...(overrides || {}) };
    const slipBps = avgTurnoverInr => {
      let base;
      if (!finite(avgTurnoverInr) || avgTurnoverInr < 1e8) base = m.slipSmallBps;
      else if (avgTurnoverInr < 5e8) base = m.slipMidBps;
      else base = m.slipLargeBps;
      return base * m.multiplier;
    };
    const buyCost = (notional, avgTurnoverInr = 1e8) => {
      if (!finite(notional) || notional <= 0) return 0;
      const brok = notional * (m.brokerageBps * m.multiplier) / 1e4;
      const exch = notional * m.exchangeBps / 1e4;
      const sebi = notional * m.sebiBps / 1e4;
      const stt = notional * m.sttBuyBps / 1e4;
      const stamp = notional * m.stampBuyBps / 1e4;
      const gst = (brok + exch + sebi) * m.gstRate;
      const slip = notional * slipBps(avgTurnoverInr) / 1e4;
      return brok + exch + sebi + stt + stamp + gst + slip;
    };
    const sellCost = (notional, avgTurnoverInr = 1e8) => {
      if (!finite(notional) || notional <= 0) return 0;
      const brok = notional * (m.brokerageBps * m.multiplier) / 1e4;
      const exch = notional * m.exchangeBps / 1e4;
      const sebi = notional * m.sebiBps / 1e4;
      const stt = notional * m.sttSellBps / 1e4;
      const gst = (brok + exch + sebi) * m.gstRate;
      const slip = notional * slipBps(avgTurnoverInr) / 1e4;
      const dp = m.dpSellInr;
      return brok + exch + sebi + stt + gst + slip + dp;
    };
    const roundTripBps = (notional, avgTurnoverInr = 1e8) => {
      if (!finite(notional) || notional <= 0) return 0;
      return ((buyCost(notional, avgTurnoverInr) + sellCost(notional, avgTurnoverInr)) / notional) * 1e4;
    };
    const roundTripSummary = (entryPx, exitPx, qty, avgTurnoverInr = 1e8, initialStop = null) => {
      if (!finite(entryPx) || !finite(exitPx) || !finite(qty) || qty <= 0 || entryPx <= 0 || exitPx <= 0) return null;
      const buyGross = roundPaise(entryPx * qty);
      const sellGross = roundPaise(exitPx * qty);
      const bFee = roundPaise(buyCost(buyGross, avgTurnoverInr));
      const sFee = roundPaise(sellCost(sellGross, avgTurnoverInr));
      const totalFees = roundPaise(bFee + sFee);
      const netPnl = roundPaise((sellGross - sFee) - (buyGross + bFee));
      const totalCostBasis = roundPaise(buyGross + bFee);
      const netRetPct = totalCostBasis > 0 ? Math.round((netPnl / totalCostBasis) * 10000) / 100 : null;
      const initRiskRs = finite(initialStop) && initialStop > 0 && initialStop < entryPx
        ? roundPaise((entryPx - initialStop) * qty)
        : 0;
      const netR = initRiskRs > 0 ? Math.round((netPnl / initRiskRs) * 1000) / 1000 : null;
      return {
        qty,
        entryPx: roundPaise(entryPx),
        exitPx: roundPaise(exitPx),
        buyGross,
        sellGross,
        buyFee: bFee,
        sellFee: sFee,
        totalFees,
        netPnl,
        netRetPct,
        initRiskRs,
        netR,
      };
    };
    return { model: m, slipBps, buyCost, sellCost, roundTripBps, roundTripSummary };
  }

  function isTradableBar(o, h, l, c, v) {
    return (
      finite(o) && finite(h) && finite(l) && finite(c) && finite(v) &&
      o > 0 && h > 0 && l > 0 && c > 0 && v > 0 &&
      h > l && l <= Math.min(o, c) && h >= Math.max(o, c)
    );
  }

  function conservativeStopTargetFill(barOpen, barHigh, barLow, stopPx, targetPx, isEntryBar = false) {
    let hitStop = false, hitTarget = false;
    if (finite(stopPx) && stopPx > 0) {
      if (!isEntryBar && barOpen <= stopPx) return { reason: 'stop_gap', px: barOpen, collision: false };
      if (barLow <= stopPx) hitStop = true;
    }
    if (finite(targetPx) && targetPx > 0) {
      if (!isEntryBar && barOpen >= targetPx) {
        if (hitStop) return { reason: 'stop', px: stopPx, collision: true };
        return { reason: 'target_gap', px: barOpen, collision: false };
      }
      if (barHigh >= targetPx) hitTarget = true;
    }
    if (hitStop) return { reason: 'stop', px: stopPx, collision: hitTarget };
    if (hitTarget) return { reason: 'target', px: targetPx, collision: false };
    return { reason: null, px: null, collision: false };
  }

  const defaultModel = createCostModel();
  return {
    REVISION: 't1-lab-costs-v1',
    DEFAULT_MODEL,
    createCostModel,
    roundPaise,
    isTradableBar,
    conservativeStopTargetFill,
    slipBps: defaultModel.slipBps,
    buyCost: defaultModel.buyCost,
    sellCost: defaultModel.sellCost,
    roundTripBps: defaultModel.roundTripBps,
    roundTripSummary: defaultModel.roundTripSummary,
  };
});
