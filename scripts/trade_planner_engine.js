/* Breakout Charts T1 — Professional Trade Planning Engine (BCTradePlanner)
 * Calculates explainable trade plans with 6 selectable stop methods, uncapped structural risk %,
 * exact risk-budget position sizing bounded by capital/concentration/liquidity, statutory costs + slippage,
 * event warnings, reasons to avoid, 7-dimension Trade Quality Panel, and 1R/2R/3R mathematical scenarios.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCTradePlanner = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  const STOP_METHODS = [
    { id: 'base_low', label: 'Base low (current consolidation)' },
    { id: 'swing_low', label: 'Recent confirmed swing low' },
    { id: 'bo_candle_low', label: 'Breakout / latest candle low' },
    { id: 'atr_stop', label: 'ATR-based stop (1.5 × ATR14)' },
    { id: 'ma_invalidation', label: 'Moving average invalidation (SMA20 / SMA50)' },
    { id: 'custom', label: 'Custom stop level' },
  ];

  function calcAtr14(bars) {
    if (!Array.isArray(bars) || bars.length < 15) return null;
    let sum = 0;
    const start = Math.max(1, bars.length - 14);
    for (let i = start; i < bars.length; i++) {
      const tr = Math.max(
        bars[i][2] - bars[i][3],
        Math.abs(bars[i][2] - bars[i - 1][4]),
        Math.abs(bars[i][3] - bars[i - 1][4])
      );
      sum += tr;
    }
    return sum / (bars.length - start);
  }

  function calcSma(bars, len) {
    if (!Array.isArray(bars) || bars.length < len) return null;
    let s = 0;
    for (let i = bars.length - len; i < bars.length; i++) s += bars[i][4];
    return s / len;
  }

  function estimateDeliveryCharges({ buyVal = 0, sellVal = 0, brokerageRate = 0 } = {}) {
    const turn = buyVal + sellVal;
    if (!(turn > 0)) return { total: 0, stt: 0, stamp: 0, exch: 0, gst: 0, dp: 0 };
    const brok = Math.min(40, turn * brokerageRate);
    const stt = Math.round(turn * 0.001); // 0.1% equity delivery both sides
    const stamp = Math.round(buyVal * 0.00015); // 0.015% buy side
    const exch = turn * 0.0000297 + turn * 0.000001 + turn * 0.000001; // NSE txn + SEBI + IPFT
    const gst = (brok + exch) * 0.18;
    const dp = sellVal > 0 ? 15.93 : 0;
    const total = brok + stt + stamp + exch + gst + dp;
    return { total: round(total, 2), stt, stamp, exch: round(exch, 2), gst: round(gst, 2), dp };
  }

  function computeStopReferences({ bars, entryPrice, baseAnalysis, stockMeta, customStop }) {
    const hasBars = Array.isArray(bars) && bars.length >= 10;
    const lastBar = hasBars ? bars[bars.length - 1] : null;
    const atr = calcAtr14(bars) || Number(stockMeta?.atr14) || null;
    const sma20 = calcSma(bars, 20) || Number(stockMeta?.s20) || null;
    const sma50 = calcSma(bars, 50) || Number(stockMeta?.s50) || null;

    // Prior confirmed swing low (strictly prior pivot low below entry)
    let swingLow = Number(stockMeta?.swing?.low);
    if (hasBars) {
      const look = bars.slice(-25, -1);
      let lowest = Infinity;
      for (let i = 2; i < look.length - 2; i++) {
        if (look[i][3] <= look[i - 1][3] && look[i][3] <= look[i - 2][3] && look[i][3] <= look[i + 1][3] && look[i][3] <= look[i + 2][3]) {
          swingLow = look[i][3];
        }
      }
      if (!finite(swingLow)) {
        for (const b of bars.slice(-15, -1)) if (b[3] < lowest) lowest = b[3];
        if (finite(lowest) && lowest < Infinity) swingLow = lowest;
      }
    }

    const baseLow = Number(baseAnalysis?.lastContractionLow) || Number(baseAnalysis?.baseLow) || (hasBars ? Math.min(...bars.slice(-20, -1).map(b => b[3])) : null);
    const candleLow = lastBar ? Math.min(lastBar[3], (bars.at(-2)?.[3] ?? lastBar[3])) : null;
    const atrStop = finite(entryPrice) && finite(atr) ? entryPrice - 1.5 * atr : null;
    const maStop = finite(sma20) && sma20 < entryPrice ? sma20 * 0.99 : (finite(sma50) && sma50 < entryPrice ? sma50 * 0.99 : null);

    const refs = {
      base_low: finite(baseLow) && baseLow > 0 ? round(baseLow, 2) : null,
      swing_low: finite(swingLow) && swingLow > 0 ? round(swingLow, 2) : null,
      bo_candle_low: finite(candleLow) && candleLow > 0 ? round(candleLow, 2) : null,
      atr_stop: finite(atrStop) && atrStop > 0 ? round(atrStop, 2) : null,
      ma_invalidation: finite(maStop) && maStop > 0 ? round(maStop, 2) : null,
      custom: finite(Number(customStop)) && Number(customStop) > 0 ? round(Number(customStop), 2) : null,
    };
    return { refs, atr: round(atr, 2), sma20: round(sma20, 2), sma50: round(sma50, 2) };
  }

  function findNearestOverheadResistance(bars, referencePrice) {
    if (!Array.isArray(bars) || bars.length < 30 || !finite(referencePrice)) return null;
    // Scan completed history [0..n-2] for swing highs above referencePrice
    let nearest = null;
    const limit = Math.max(0, bars.length - 1);
    for (let i = Math.max(3, limit - 252); i < limit - 2; i++) {
      if (bars[i][2] > bars[i - 1][2] && bars[i][2] >= bars[i + 1][2] && bars[i][2] > referencePrice * 1.005) {
        if (nearest === null || bars[i][2] < nearest) nearest = bars[i][2];
      }
    }
    if (nearest === null) {
      let max52 = -Infinity;
      for (let i = Math.max(0, limit - 252); i < limit; i++) if (bars[i][2] > max52) max52 = bars[i][2];
      if (max52 > referencePrice * 1.005) nearest = max52;
    }
    return nearest !== null ? round(nearest, 2) : null;
  }

  function buildTradePlan({
    symbol,
    bars = [],
    stockMeta = {},
    aplusEval = null,
    baseAnalysis = null,
    ea = null,
    inst = null,
    events = [],
    portfolioState = {},
    stopMethod = 'base_low',
    customStop = null,
    capital = 500000,
    riskBudgetPct = 0.5,
    maxPosCapPct = 20,
    maxHeatPct = 6,
    slippageBps = 15,
    marketRegimeLabel = 'Unknown',
    portfolioSuitability = null,
  } = {}) {
    const close = Number(bars?.at(-1)?.[4] ?? stockMeta?.close);
    if (!finite(close) || close <= 0) {
      return { ok: false, symbol, reason: 'Unavailable closing price.' };
    }
    const base = baseAnalysis || aplusEval?.base || null;
    const pivot = Number(aplusEval?.pivot || base?.pivot || stockMeta?.pivot || close);
    const entryPrice = finite(pivot) && close >= pivot * 0.99 ? close : pivot;
    const maxPermittedEntry = round(pivot * 1.03, 2);
    const entryZoneLow = round(pivot, 2);
    const entryZoneHigh = maxPermittedEntry;

    const { refs, atr, sma20, sma50 } = computeStopReferences({
      bars,
      entryPrice,
      baseAnalysis: base,
      stockMeta,
      customStop,
    });

    const selectedStop = refs[stopMethod] ?? refs.base_low ?? refs.swing_low ?? refs.bo_candle_low ?? refs.atr_stop;
    // Never artificially cap structural stop risk: always expose actual %
    const riskPerShare = finite(selectedStop) && entryPrice > selectedStop ? (entryPrice - selectedStop) : null;
    const stopDistancePct = riskPerShare ? round((riskPerShare / entryPrice) * 100, 2) : null;

    // 20-session average daily volume for liquidity ceiling (<= 2% ADV share volume per trade)
    let avgVol20 = Number(stockMeta?.avgVol20 || stockMeta?.va20 || 0);
    if (!avgVol20 && Array.isArray(bars) && bars.length >= 21) {
      avgVol20 = bars.slice(-21, -1).reduce((s, b) => s + (b[5] || 0), 0) / 20;
    }
    const avgTurnCr = avgVol20 > 0 ? round((avgVol20 * close) / 1e7, 2) : (Number(stockMeta?.turn) || null);
    const maxLiquidShares = avgVol20 > 0 ? Math.max(1, Math.floor(avgVol20 * 0.02)) : Infinity;

    const slipFactor = slippageBps / 10000;
    const effectiveEntry = entryPrice * (1 + slipFactor);
    const effectiveStop = selectedStop !== null ? selectedStop * (1 - slipFactor) : null;
    const effectiveRiskPerShare = effectiveStop !== null && effectiveEntry > effectiveStop
      ? (effectiveEntry - effectiveStop) + effectiveEntry * 0.0023 // incl. ~23 bps round-trip delivery fees
      : riskPerShare;

    const availableCapital = Number(portfolioState?.availableCapital ?? capital);
    const currentHeatPct = Number(portfolioState?.currentHeatPct ?? 0);
    const remainingHeatBudgetPct = Math.max(0, maxHeatPct - currentHeatPct);
    const permittedRiskRs = capital * (riskBudgetPct / 100);
    const remainingHeatRs = capital * (remainingHeatBudgetPct / 100);

    let qty = 0;
    let sizingCapReason = 'Sized directly by risk budget (permitted ₹ risk / risk per share)';
    if (finite(effectiveRiskPerShare) && effectiveRiskPerShare > 0 && capital > 0) {
      const rawRiskQty = Math.floor(permittedRiskRs / effectiveRiskPerShare);
      const maxCapQty = Math.floor((capital * (maxPosCapPct / 100)) / effectiveEntry);
      const availQty = Math.floor(Math.max(0, availableCapital) / effectiveEntry);
      const heatQty = Math.floor(remainingHeatRs / effectiveRiskPerShare);
      qty = Math.max(0, Math.min(rawRiskQty, maxCapQty, availQty, heatQty, maxLiquidShares));
      if (qty === heatQty && rawRiskQty > heatQty) sizingCapReason = `Constrained by remaining portfolio heat budget (${round(remainingHeatBudgetPct, 2)}% left)`;
      else if (qty === availQty && rawRiskQty > availQty) sizingCapReason = `Constrained by available cash (₹${Math.round(availableCapital).toLocaleString('en-IN')})`;
      else if (qty === maxCapQty && rawRiskQty > maxCapQty) sizingCapReason = `Constrained by single-stock cap (${maxPosCapPct}%)`;
      else if (qty === maxLiquidShares && rawRiskQty > maxLiquidShares) sizingCapReason = 'Constrained by 2% of 20D ADV liquidity limit';
    }

    const capitalRequired = round(qty * effectiveEntry, 2) || 0;
    const actualRiskRs = qty > 0 && effectiveRiskPerShare ? round(qty * effectiveRiskPerShare, 2) : 0;
    const portfolioRiskPct = capital > 0 && actualRiskRs > 0 ? round((actualRiskRs / capital) * 100, 2) : 0;
    const estCharges = qty > 0 ? estimateDeliveryCharges({ buyVal: qty * effectiveEntry, sellVal: qty * effectiveEntry }) : estimateDeliveryCharges();

    // Events in next 14 days
    const nowIso = bars?.at(-1)?.[0] || new Date().toISOString().slice(0, 10);
    const cutoff14 = new Date(Date.parse(nowIso + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
    const upcomingEvents = (Array.isArray(events) ? events : [])
      .filter(e => String(e?.symbol || '').toUpperCase() === symbol && e?.date >= nowIso && e?.date <= cutoff14);
    const upcomingResults = upcomingEvents.find(e => /result|earning|financial|board meeting/i.test(`${e.title || ''} ${e.desc || ''} ${e.summary || ''}`));

    const nearestResistance = findNearestOverheadResistance(bars, entryPrice);
    const upsideRoomPct = nearestResistance ? round(((nearestResistance / entryPrice) - 1) * 100, 1) : null;
    const roomInR = nearestResistance && riskPerShare > 0 ? round((nearestResistance - entryPrice) / riskPerShare, 2) : null;

    // 1R / 2R / 3R Mathematical Scenarios (never guaranteed!)
    const scenariosR = riskPerShare > 0 ? [1, 2, 3].map(mult => {
      const px = round(entryPrice + mult * riskPerShare, 2);
      const grossGainPct = round(((px / entryPrice) - 1) * 100, 1);
      const netRs = qty > 0 ? round(qty * (px - entryPrice) - estCharges.total - qty * entryPrice * slipFactor * 2, 0) : null;
      return {
        multiple: `${mult}R`,
        price: px,
        pctAboveEntry: grossGainPct,
        estNetRupees: netRs,
        disclaimer: 'Mathematical scenario (not a forecast)',
      };
    }) : [];

    // Defensible technical reference ONLY when clear resistance gives >= 1.5R room
    const defensibleTarget = (nearestResistance && roomInR >= 1.5)
      ? { price: nearestResistance, rMultiple: roomInR, basis: 'Nearest prior 252D swing high overhead supply' }
      : null;

    // Reasons to Avoid
    const reasonsToAvoid = [];
    if (stopDistancePct !== null && stopDistancePct > 10) reasonsToAvoid.push(`Wide structural stop (${stopDistancePct}% > 10%) requires reduced share size or tighter base`);
    if (close > maxPermittedEntry) reasonsToAvoid.push(`Extended ${round(((close / pivot) - 1) * 100, 1)}% above pivot (> 3% max permitted entry)`);
    if (upcomingResults) reasonsToAvoid.push(`Upcoming results / board event on ${upcomingResults.date} (gap risk)`);
    if (avgTurnCr !== null && avgTurnCr < 5) reasonsToAvoid.push(`Low liquidity (₹${avgTurnCr} Cr avg turnover < ₹5 Cr)`);
    if (roomInR !== null && roomInR < 1.5) reasonsToAvoid.push(`Limited room to nearby overhead resistance (₹${nearestResistance}, only ${roomInR}R)`);
    if (ea?.highSeverityCount > 0) reasonsToAvoid.push(`${ea.highSeverityCount} high-severity earnings/governance warning(s)`);
    if (/Weak|High risk/i.test(marketRegimeLabel)) reasonsToAvoid.push(`Unfavourable market regime (${marketRegimeLabel})`);
    const suitStatus = portfolioSuitability?.portfolioSuitability ?? portfolioSuitability?.status ?? null;
    if (suitStatus === 'UNSUITABLE') reasonsToAvoid.push(`Portfolio conflict: ${portfolioSuitability.reasons?.join('; ')}`);

    // 7-Dimension Trade Quality Panel
    const qualityPanel = {
      entryQuality: close <= maxPermittedEntry && close >= pivot * 0.95 ? 'Constructive (Inside/Near Pivot)' : close > maxPermittedEntry ? 'Extended (Wait for Retest)' : 'Developing Below Pivot',
      stopQuality: stopDistancePct === null ? 'Unavailable' : stopDistancePct <= 5 ? 'Tight (<= 5%)' : stopDistancePct <= 8.5 ? 'Reasonable (5–8.5%)' : 'Wide (> 8.5%)',
      upsideEvidence: defensibleTarget ? `Clear room (~${upsideRoomPct}% / ${roomInR}R to ₹${nearestResistance})` : nearestResistance ? `Capped room (~${upsideRoomPct}% / ${roomInR}R)` : 'Near 52W/all-time highs (no nearby overhead supply)',
      liquidity: avgTurnCr === null ? 'Unavailable' : avgTurnCr >= 20 ? `Liquid (₹${avgTurnCr} Cr/day)` : avgTurnCr >= 5 ? `Acceptable (₹${avgTurnCr} Cr/day)` : `Thin (₹${avgTurnCr} Cr/day)`,
      eventRisk: upcomingResults ? `ELEVATED (${upcomingResults.date})` : upcomingEvents.length ? `${upcomingEvents.length} non-results filing(s) next 14D` : 'Clear (no results scheduled next 14D in feed)',
      marketConditions: marketRegimeLabel,
      portfolioSuitability: suitStatus || (qty > 0 ? 'Fits current budget' : 'Size constrained / review heat'),
    };

    return {
      ok: true,
      symbol,
      currentPrice: round(close, 2),
      setupType: aplusEval?.base?.pattern || (stockMeta?.vcp ? 'VCP' : '20D Pivot Setup'),
      setupStage: aplusEval?.stage || 'WATCH',
      pivot: round(pivot, 2),
      entryRange: `${entryZoneLow} – ${entryZoneHigh}`,
      maxPermittedEntry,
      stopMethod,
      stopMethodLabel: STOP_METHODS.find(m => m.id === stopMethod)?.label || stopMethod,
      invalidationLevel: selectedStop,
      alternativeStops: refs,
      atr14: atr,
      sma20,
      sma50,
      distanceToStopPct: stopDistancePct,
      priorStructuralLow: refs.swing_low ?? refs.base_low,
      nearestResistance,
      initialRiskPerShare: riskPerShare ? round(riskPerShare, 2) : null,
      positionSize: qty,
      capitalRequired,
      portfolioRiskPct,
      actualRiskRupees: actualRiskRs,
      sizingCapReason,
      estChargesAndSlippage: {
        statutoryCharges: estCharges.total,
        slippagePerSideBps: slippageBps,
        roundTripSlippageRs: qty > 0 ? round(qty * entryPrice * slipFactor * 2, 2) : 0,
      },
      upcomingResults: upcomingResults || null,
      upcomingEventsCount: upcomingEvents.length,
      reasonsToAvoid,
      qualityPanel,
      scenariosR,
      defensibleTarget,
    };
  }

  return {
    REVISION: 't1-trade-planner-r1',
    STOP_METHODS,
    estimateDeliveryCharges,
    buildTradePlan,
  };
});
