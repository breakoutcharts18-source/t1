/* Breakout Charts T1 — Portfolio-Aware Opportunity Ranking & Concurrent Execution Simulator (BCPortfolioSim)
 * Unifies open portfolio positions + pending trade plans + new candidates to compute:
 * available capital, portfolio heat, sector/industry/stock concentration, pairwise correlation Clusters,
 * upcoming earnings exposure, "What happens if all planned trades trigger?" simulation,
 * and 5 clearly labeled stress scenarios. Strictly separates Stock Quality from Portfolio Suitability.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCPortfolioSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  function computePairwiseCorr(seriesA, seriesB, lookback = 90) {
    if (!Array.isArray(seriesA) || !Array.isArray(seriesB)) return null;
    const mapB = new Map();
    const tailB = seriesB.slice(-lookback - 1);
    for (let i = 1; i < tailB.length; i++) {
      if (tailB[i][4] > 0 && tailB[i - 1][4] > 0) mapB.set(tailB[i][0], tailB[i][4] / tailB[i - 1][4] - 1);
    }
    const xs = [], ys = [];
    const tailA = seriesA.slice(-lookback - 1);
    for (let i = 1; i < tailA.length; i++) {
      const rA = tailA[i][4] > 0 && tailA[i - 1][4] > 0 ? tailA[i][4] / tailA[i - 1][4] - 1 : null;
      const rB = mapB.get(tailA[i][0]);
      if (finite(rA) && finite(rB)) { xs.push(rA); ys.push(rB); }
    }
    if (xs.length < 20) return null;
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
    const my = ys.reduce((s, v) => s + v, 0) / ys.length;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < xs.length; i++) {
      const ax = xs[i] - mx, ay = ys[i] - my;
      num += ax * ay; dx += ax * ax; dy += ay * ay;
    }
    const den = Math.sqrt(dx * dy);
    return den > 0 ? round(num / den, 2) : null;
  }

  function analyzeBook({
    capital = 500000,
    positions = [],
    pendingPlans = [],
    metricsMap = new Map(),
    seriesFn = null,
    events = [],
    limits = {},
    nowIso = null,
  } = {}) {
    const cap = Math.max(1, Number(capital) || 500000);
    const maxHeatPct = Number(limits.maxHeatPct ?? 6);
    const maxSectorPct = Number(limits.maxSectorPct ?? 30);
    const maxStockPct = Number(limits.maxStockPct ?? 20);
    const maxSingleRiskPct = Number(limits.maxSingleRiskPct ?? 1.5);

    const today = nowIso || new Date().toISOString().slice(0, 10);
    const cutoff14 = new Date(Date.parse(today + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);

    let openDeployed = 0, openMtm = 0, openKnownRiskRs = 0, openUnknownCount = 0;
    const sectorCapital = new Map();
    const industryCapital = new Map();
    const openSymbols = [];

    const enrichedOpen = (Array.isArray(positions) ? positions : []).map(p => {
      const sym = String(p.symbol || '').toUpperCase();
      const m = metricsMap.get?.(sym) || metricsMap[sym] || {};
      const ltp = Number(m.close || p.entry);
      const qty = Math.max(0, Number(p.qty) || 0);
      const val = ltp * qty;
      const cost = Number(p.entry) * qty;
      openDeployed += cost;
      openMtm += val;
      openSymbols.push(sym);
      const sec = m.sector || p.sector || 'Unclassified';
      const ind = m.industry || p.industry || sec;
      sectorCapital.set(sec, (sectorCapital.get(sec) || 0) + val);
      industryCapital.set(ind, (industryCapital.get(ind) || 0) + val);

      const stop = Number(p.stop);
      let riskRs = null;
      if (finite(stop) && stop > 0 && ltp > stop) {
        riskRs = (ltp - stop) * qty;
        openKnownRiskRs += riskRs;
      } else if (!(finite(stop) && stop > 0)) {
        openUnknownCount++;
      }

      const ser = typeof seriesFn === 'function' ? seriesFn(sym) : null;
      const avgVol20 = Array.isArray(ser) && ser.length >= 21 ? ser.slice(-21, -1).reduce((s, b) => s + (b[5] || 0), 0) / 20 : Number(m.va20 || 0);
      const daysToExit5PctAdv = avgVol20 > 0 ? round(qty / (avgVol20 * 0.05), 2) : null;
      const resSoon = (Array.isArray(events) ? events : []).some(e => e.symbol === sym && e.date >= today && e.date <= cutoff14 && /result|earning|board/i.test(`${e.title || ''} ${e.desc || ''}`));

      return { symbol: sym, qty, ltp, cost: round(cost, 2), val, stop, riskRs, sec, ind, daysToExit5PctAdv, resSoon, stockWeightPct: round((val / cap) * 100, 1) };
    });

    const availableCapital = Math.max(0, cap - openDeployed);
    const currentHeatPct = round((openKnownRiskRs / cap) * 100, 2);
    const remainingRiskBudgetPct = round(Math.max(0, maxHeatPct - currentHeatPct), 2);

    // Correlations among open symbols
    const highCorrPairs = [];
    for (let i = 0; i < openSymbols.length; i++) {
      for (let j = i + 1; j < openSymbols.length; j++) {
        const sA = typeof seriesFn === 'function' ? seriesFn(openSymbols[i]) : null;
        const sB = typeof seriesFn === 'function' ? seriesFn(openSymbols[j]) : null;
        const r = computePairwiseCorr(sA, sB);
        if (r !== null && r >= 0.65) highCorrPairs.push({ a: openSymbols[i], b: openSymbols[j], corr: r });
      }
    }

    const sectorBreakdown = [...sectorCapital.entries()]
      .map(([sector, val]) => ({ sector, val: round(val, 0), pct: round((val / cap) * 100, 1) }))
      .sort((a, b) => b.pct - a.pct);

    return {
      capital: cap,
      valuationBasis: 'entry_cost',
      openExposureRs: round(openDeployed, 2),
      openKnownRiskRs: round(openKnownRiskRs, 2),
      availableCapital: round(availableCapital, 0),
      deployedPct: round((openDeployed / cap) * 100, 1),
      openMtm: round(openMtm, 0),
      currentHeatRs: round(openKnownRiskRs, 0),
      currentHeatPct,
      remainingRiskBudgetPct,
      openUnknownRiskCount: openUnknownCount,
      sectorBreakdown,
      industryCount: industryCapital.size,
      highCorrPairs,
      earningsExposedCount: enrichedOpen.filter(x => x.resSoon).length,
      illiquidPositions: enrichedOpen.filter(x => x.daysToExit5PctAdv !== null && x.daysToExit5PctAdv > 1.5),
      enrichedOpen,
      limits: { maxHeatPct, maxSectorPct, maxStockPct, maxSingleRiskPct },
      pendingCount: (Array.isArray(pendingPlans) ? pendingPlans.filter(p => !p.pass) : []).length,
    };
  }

  /**
   * Resolve the latest valid saved plan per symbol for the active account.
   * Reuses the same record stream as window.swingUI.readPlans() without mutating stored plans.
   * A later pass/expired/cancelled record supersedes earlier drafts for that symbol.
   */
  function resolveActivePlans(plans = [], { bookId = null } = {}) {
    const list = Array.isArray(plans) ? plans : [];
    const latestBySym = new Map();
    const superseded = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.symbol) continue;
      const pBook = p.bookId ?? null;
      if (bookId && pBook && pBook !== bookId) continue;
      const sym = String(p.symbol).toUpperCase();
      const stamp = String(p.saved || p.updatedAt || p.date || '');
      const prev = latestBySym.get(sym);
      const rev = { ...p, symbol: sym, legacyPlan: !pBook, _idx: i, _stamp: stamp };
      // Chronological append order wins ties; explicit ISO/IST timestamps compare lexicographically when shaped alike.
      // Never allow an untimestamped record to overwrite a newer timestamped plan.
      const shouldReplace = !prev
        || (stamp && !prev._stamp)
        || (stamp && prev._stamp && stamp >= prev._stamp)
        || (!stamp && !prev._stamp);
      if (shouldReplace) {
        if (prev) superseded.push(prev.symbol);
        latestBySym.set(sym, rev);
      }
    }
    const activeBySym = new Map();
    for (const [sym, rec] of latestBySym.entries()) {
      const st = String(rec.status || '').toLowerCase();
      const closed = rec.pass === true || st === 'passed' || st === 'expired' || st === 'cancelled' || st === 'closed';
      if (!closed) activeBySym.set(sym, rec);
    }
    return {
      activeBySym,
      activeList: [...activeBySym.values()],
      latestBySym,
      supersededSymbols: [...new Set(superseded)],
    };
  }

  /**
   * Separate Stock Quality from Portfolio Suitability (Phase 8).
   * Valuation basis: entry_cost (matching analyzeBook.availableCapital).
   * All exposure & heat math runs in rupees first and compares BEFORE rounding.
   */
  function evaluateOpportunitySuitability({
    symbol,
    stockQualityScore,
    entryPrice,
    stopPrice,
    qty,
    isPlaceholderQty = false,
    sector,
    industry,
    bookAnalysis,
    seriesFn = null,
    upcomingEarnings = false,
    feesRs = 0,
    pendingCapitalRs = 0,
    pendingHeatRs = 0,
    maxSlots = null,
    exposureCapPct,
    accountConfigured = true,
  }) {
    const emptyBase = (extra = {}) => ({
      symbol,
      stockQualityScore,
      valuationBasis: 'entry_cost',
      currentExposurePct: null,
      projectedExposurePct: null,
      currentHeatPct: null,
      projectedHeatPct: null,
      projectedSectorPct: null,
      projectedExposureRs: null,
      projectedHeatRs: null,
      maxPermittedQty: null,
      bindingRule: 'NONE',
      reasonCodes: [],
      maxCorrWithHeld: null,
      maxCorrSym: null,
      ...extra,
    });

    if (!bookAnalysis || !accountConfigured || !finite(bookAnalysis.capital) || bookAnalysis.capital <= 0) {
      return emptyBase({
        portfolioSuitability: 'UNABLE_TO_ASSESS',
        label: 'Unable to assess',
        bindingRule: 'ACCOUNT_UNCONFIGURED',
        reasonCodes: ['ACCOUNT_UNCONFIGURED'],
        reasons: ['Select a sized account in Portfolio before assessing personal suitability'],
      });
    }

    const cap = Number(bookAnalysis.capital);
    const openExposureRs = finite(Number(bookAnalysis.openExposureRs))
      ? Number(bookAnalysis.openExposureRs)
      : (Array.isArray(bookAnalysis.enrichedOpen)
        ? bookAnalysis.enrichedOpen.reduce((s, x) => s + (finite(Number(x.cost)) ? Number(x.cost) : (finite(Number(x.val)) ? Number(x.val) : 0)), 0)
        : 0);
    const openHeatRs = finite(Number(bookAnalysis.openKnownRiskRs))
      ? Number(bookAnalysis.openKnownRiskRs)
      : (finite(Number(bookAnalysis.currentHeatPct)) ? (Number(bookAnalysis.currentHeatPct) / 100) * cap : 0);
    const currentExposurePctRaw = (openExposureRs / cap) * 100;
    const currentHeatPctRaw = (openHeatRs / cap) * 100;
    const openUnknownCount = Number(bookAnalysis.openUnknownRiskCount || 0);

    // Require an explicit, valid governing exposure cap in [0, 100]. Never fall through on null/undefined/NaN.
    const capNum = (exposureCapPct === null || exposureCapPct === undefined || exposureCapPct === '')
      ? NaN
      : Number(exposureCapPct);
    if (!finite(capNum) || capNum < 0 || capNum > 100) {
      return emptyBase({
        portfolioSuitability: 'UNABLE_TO_ASSESS',
        label: 'Unable to assess',
        bindingRule: 'MISSING_OR_INVALID_CAP',
        reasonCodes: ['MISSING_OR_INVALID_CAP'],
        currentExposurePct: round(currentExposurePctRaw, 2),
        currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        reasons: ['Valid governing exposure cap (0–100%) is missing or invalid'],
      });
    }
    if (capNum === 0) {
      return emptyBase({
        portfolioSuitability: 'UNSUITABLE',
        label: 'Blocked (0% cap)',
        bindingRule: 'EXPOSURE_CAP',
        reasonCodes: ['REGIME_ZERO_CAP'],
        maxPermittedQty: 0,
        currentExposurePct: round(currentExposurePctRaw, 2),
        projectedExposurePct: round(currentExposurePctRaw, 2),
        currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        projectedHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        reasons: ['Primary governing policy sets 0% exposure cap (cash preservation)'],
      });
    }
    if (!finite(entryPrice) || entryPrice <= 0 || !finite(stopPrice) || stopPrice <= 0 || entryPrice <= stopPrice) {
      return emptyBase({
        portfolioSuitability: 'UNABLE_TO_ASSESS',
        label: 'Unable to assess',
        bindingRule: 'INVALID_LEVELS',
        reasonCodes: ['INVALID_LEVELS'],
        currentExposurePct: round(currentExposurePctRaw, 2),
        currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        reasons: ['Valid entry price and structural stop below entry are required'],
      });
    }
    if (isPlaceholderQty || !finite(qty) || qty <= 0) {
      return emptyBase({
        portfolioSuitability: 'UNABLE_TO_ASSESS',
        label: 'Plan size required',
        bindingRule: 'MISSING_QUANTITY',
        reasonCodes: ['MISSING_QUANTITY'],
        currentExposurePct: round(currentExposurePctRaw, 2),
        currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        reasons: ['Specify planned share quantity in Trade Planner before assessing portfolio fit'],
      });
    }
    if (!Number.isInteger(qty)) {
      return emptyBase({
        portfolioSuitability: 'UNABLE_TO_ASSESS',
        label: 'Unable to assess',
        bindingRule: 'INVALID_QUANTITY',
        reasonCodes: ['INVALID_QUANTITY'],
        currentExposurePct: round(currentExposurePctRaw, 2),
        currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
        reasons: ['Planned share quantity must be a positive whole integer'],
      });
    }

    const limits = bookAnalysis.limits || { maxHeatPct: 6, maxSectorPct: 30, maxStockPct: 20, maxSingleRiskPct: 1.5 };
    const conflicts = [];
    const reasonCodes = [];
    const hardCodes = new Set();
    const notes = [];

    const effFees = finite(Number(feesRs)) && Number(feesRs) > 0 ? Number(feesRs) : 0;
    const effPendCapRs = finite(Number(pendingCapitalRs)) && Number(pendingCapitalRs) > 0 ? Number(pendingCapitalRs) : 0;
    const effPendHeatRs = finite(Number(pendingHeatRs)) && Number(pendingHeatRs) > 0 ? Number(pendingHeatRs) : 0;
    const availCashRs = Math.max(0, cap - openExposureRs - effPendCapRs);
    const maxExposureRs = cap * (capNum / 100);
    const posValRs = entryPrice * qty + effFees;
    const riskRs = (entryPrice - stopPrice) * qty + effFees;
    const perShareRisk = entryPrice - stopPrice;

    const projectedExposureRs = openExposureRs + effPendCapRs + posValRs;
    const projectedExposurePctRaw = (projectedExposureRs / cap) * 100;
    const projectedHeatRs = openHeatRs + effPendHeatRs + riskRs;
    const projectedHeatPctRaw = (projectedHeatRs / cap) * 100;
    const addWeightPctRaw = (posValRs / cap) * 100;
    const addHeatPctRaw = (riskRs / cap) * 100;

    // Max whole shares permitted under each rupee constraint
    const eps = 1e-9;
    const qtyCaps = [
      ['EXPOSURE_CAP', Math.max(0, Math.floor((maxExposureRs - openExposureRs - effPendCapRs - effFees + eps) / entryPrice))],
      ['CASH_CAP', Math.max(0, Math.floor((availCashRs - effFees + eps) / entryPrice))],
      ['HEAT_CAP', Math.max(0, Math.floor((((limits.maxHeatPct / 100) * cap) - openHeatRs - effPendHeatRs - effFees + eps) / perShareRisk))],
      ['SINGLE_RISK_CAP', Math.max(0, Math.floor((((limits.maxSingleRiskPct / 100) * cap) - effFees + eps) / perShareRisk))],
      ['STOCK_CAP', Math.max(0, Math.floor((((limits.maxStockPct / 100) * cap) - effFees + eps) / entryPrice))],
    ];

    const existingSecPctRaw = bookAnalysis.sectorBreakdown?.find(s => s.sector === sector)?.pct || 0;
    const existingSecRs = (existingSecPctRaw / 100) * cap;
    qtyCaps.push(['SECTOR_CAP', Math.max(0, Math.floor((((limits.maxSectorPct / 100) * cap) - existingSecRs - effFees + eps) / entryPrice))]);

    const symUp = String(symbol || '').toUpperCase();
    const alreadyOpen = (bookAnalysis.enrichedOpen || []).some(x => String(x.symbol || '').toUpperCase() === symUp);
    if (alreadyOpen) {
      reasonCodes.push('ALREADY_OPEN');
      hardCodes.add('ALREADY_OPEN');
      conflicts.push(`Already held in portfolio (${symUp})`);
      qtyCaps.push(['ALREADY_OPEN', 0]);
    }
    const maxSlotsNum = (maxSlots !== null && maxSlots !== undefined && finite(Number(maxSlots))) ? Number(maxSlots) : null;
    if (maxSlotsNum !== null && (bookAnalysis.enrichedOpen || []).length >= maxSlotsNum) {
      reasonCodes.push('SLOT_CAP');
      hardCodes.add('SLOT_CAP');
      conflicts.push(`All portfolio slots occupied (${(bookAnalysis.enrichedOpen || []).length}/${maxSlotsNum})`);
      qtyCaps.push(['SLOT_CAP', 0]);
    }
    if (projectedExposureRs > maxExposureRs + eps) {
      reasonCodes.push('EXPOSURE_CAP');
      hardCodes.add('EXPOSURE_CAP');
      conflicts.push(`Projected exposure ${round(projectedExposurePctRaw, 2)}% (₹${Math.round(projectedExposureRs).toLocaleString('en-IN')}) exceeds ${capNum}% cap (₹${Math.round(maxExposureRs).toLocaleString('en-IN')})`);
    }
    if (posValRs > availCashRs + eps) {
      reasonCodes.push('CASH_CAP');
      hardCodes.add('CASH_CAP');
      conflicts.push(`Requires ₹${Math.round(posValRs).toLocaleString('en-IN')} (incl. fees) vs available ₹${Math.round(availCashRs).toLocaleString('en-IN')}`);
    }
    if (openUnknownCount > 0) {
      reasonCodes.push('UNKNOWN_OPEN_STOP');
      conflicts.push(`${openUnknownCount} open holding(s) lack a valid stop — total portfolio risk is unknown`);
    } else if (projectedHeatPctRaw > limits.maxHeatPct + eps) {
      reasonCodes.push('HEAT_CAP');
      hardCodes.add('HEAT_CAP');
      conflicts.push(`Portfolio heat rises to ${round(projectedHeatPctRaw, 2)}% (exceeds ${limits.maxHeatPct}% limit)`);
    }
    const projectedSectorPctRaw = ((existingSecRs + posValRs) / cap) * 100;
    if (projectedSectorPctRaw > limits.maxSectorPct + eps) {
      reasonCodes.push('SECTOR_CAP');
      hardCodes.add('SECTOR_CAP');
      conflicts.push(`Sector ${sector || 'Unknown'} reaches ${round(projectedSectorPctRaw, 1)}% (> ${limits.maxSectorPct}% cap)`);
    }
    if (addWeightPctRaw > limits.maxStockPct + eps) {
      reasonCodes.push('STOCK_CAP');
      hardCodes.add('STOCK_CAP');
      conflicts.push(`Single-stock weight ${round(addWeightPctRaw, 1)}% > ${limits.maxStockPct}% limit`);
    }
    if (addHeatPctRaw > limits.maxSingleRiskPct + eps) {
      reasonCodes.push('SINGLE_RISK_CAP');
      hardCodes.add('SINGLE_RISK_CAP');
      conflicts.push(`Single-trade risk ${round(addHeatPctRaw, 2)}% > ${limits.maxSingleRiskPct}% budget`);
    }
    if (upcomingEarnings) {
      reasonCodes.push('UPCOMING_EARNINGS');
      notes.push('Upcoming results in 14D adds event risk');
    }

    // Correlation with existing holdings
    let maxCorrWithHeld = null, maxCorrSym = null;
    if (typeof seriesFn === 'function') {
      const candSer = seriesFn(symbol);
      for (const h of (bookAnalysis.enrichedOpen || [])) {
        if (h.symbol === symbol) continue;
        const c = computePairwiseCorr(candSer, seriesFn(h.symbol));
        if (c !== null && (maxCorrWithHeld === null || c > maxCorrWithHeld)) {
          maxCorrWithHeld = c; maxCorrSym = h.symbol;
        }
      }
    }
    if (maxCorrWithHeld !== null && maxCorrWithHeld >= 0.72) {
      reasonCodes.push('CORRELATION_HIGH');
      conflicts.push(`High correlation (r=${maxCorrWithHeld}) with existing holding ${maxCorrSym}`);
    }

    qtyCaps.sort((a, b) => a[1] - b[1]);
    const maxPermittedQty = qtyCaps[0][1];
    const bindingRule = reasonCodes.includes('UNKNOWN_OPEN_STOP')
      ? 'UNKNOWN_OPEN_STOP'
      : (hardCodes.size > 0
        ? (['ALREADY_OPEN', 'SLOT_CAP', 'EXPOSURE_CAP', 'CASH_CAP', 'HEAT_CAP', 'SECTOR_CAP', 'STOCK_CAP', 'SINGLE_RISK_CAP'].find(c => hardCodes.has(c)) || qtyCaps[0][0])
        : (reasonCodes.includes('CORRELATION_HIGH') ? 'CORRELATION_HIGH' : 'NONE'));

    // Structured status classification — never match English phrases.
    let status;
    let label;
    if (hardCodes.size > 0 || (reasonCodes.includes('CORRELATION_HIGH') && conflicts.length >= 2)) {
      status = 'UNSUITABLE';
      label = 'UNSUITABLE';
    } else if (reasonCodes.includes('UNKNOWN_OPEN_STOP')) {
      status = 'UNABLE_TO_ASSESS';
      label = 'Unknown open stop risk';
    } else if (reasonCodes.includes('CORRELATION_HIGH') || notes.length >= 1) {
      status = 'CAUTION';
      label = 'CAUTION';
    } else {
      status = 'FIT';
      label = 'FIT';
    }

    return {
      symbol,
      stockQualityScore,
      valuationBasis: 'entry_cost',
      portfolioSuitability: status,
      label,
      reasonCodes,
      bindingRule,
      maxPermittedQty,
      currentExposurePct: round(currentExposurePctRaw, 2),
      projectedExposurePct: round(projectedExposurePctRaw, 2),
      projectedExposureRs: round(projectedExposureRs, 2),
      currentHeatPct: openUnknownCount > 0 ? null : round(currentHeatPctRaw, 2),
      projectedHeatPct: openUnknownCount > 0 ? null : round(projectedHeatPctRaw, 2),
      projectedHeatRs: openUnknownCount > 0 ? null : round(projectedHeatRs, 2),
      openHeatUnknown: openUnknownCount > 0,
      projectedSectorPct: round(projectedSectorPctRaw, 1),
      reasons: conflicts.length ? conflicts : notes.length ? notes : ['Fits available cash, exposure cap, heat budget, sector limit, and correlation tolerance'],
      maxCorrWithHeld,
      maxCorrSym,
    };
  }

  /**
   * "What happens if all my planned trades trigger?" Concurrent Execution Simulator + 5 Stress Scenarios.
   */
  function simulateConcurrentTrigger({ bookAnalysis, pendingPlans = [], metricsMap = new Map(), seriesFn = null } = {}) {
    const cap = bookAnalysis.capital;
    const limits = bookAnalysis.limits;
    const activePlans = (Array.isArray(pendingPlans) ? pendingPlans : []).filter(p => p && !p.pass && finite(Number(p.entry)) && finite(Number(p.stop)) && Number(p.qty) > 0);

    let plannedCapitalRequired = 0, plannedRiskRs = 0, plannedChargesRs = 0;
    const postSectorMap = new Map(bookAnalysis.sectorBreakdown.map(s => [s.sector, (s.pct / 100) * cap]));
    const allCombined = [...bookAnalysis.enrichedOpen.map(h => ({ ...h, source: 'open' }))];

    for (const p of activePlans) {
      const sym = String(p.symbol).toUpperCase();
      const entry = Number(p.limit || p.entry);
      const stop = Number(p.stop);
      const qty = Math.floor(Number(p.qty));
      const val = entry * qty;
      const riskRs = Math.max(0, entry - stop) * qty;
      const m = metricsMap.get?.(sym) || metricsMap[sym] || {};
      const sec = m.sector || p.sector || 'Unclassified';
      plannedCapitalRequired += val;
      plannedRiskRs += riskRs;
      plannedChargesRs += val * 0.0023; // ~23 bps round-trip statutory delivery charges
      postSectorMap.set(sec, (postSectorMap.get(sec) || 0) + val);
      allCombined.push({ symbol: sym, val, qty, ltp: entry, stop, riskRs, sec, source: 'planned' });
    }

    const totalCapitalDeployed = bookAnalysis.openMtm + plannedCapitalRequired;
    const totalHeatRs = bookAnalysis.currentHeatRs + plannedRiskRs;
    const totalHeatPct = round((totalHeatRs / cap) * 100, 2);
    const totalDeployedPct = round((totalCapitalDeployed / cap) * 100, 1);

    const postSectorExposure = [...postSectorMap.entries()]
      .map(([sector, val]) => ({ sector, val: round(val, 0), pct: round((val / cap) * 100, 1) }))
      .sort((a, b) => b.pct - a.pct);

    const corrPairsPost = [];
    for (let i = 0; i < allCombined.length; i++) {
      for (let j = i + 1; j < allCombined.length; j++) {
        if (allCombined[i].symbol === allCombined[j].symbol) continue;
        const c = typeof seriesFn === 'function' ? computePairwiseCorr(seriesFn(allCombined[i].symbol), seriesFn(allCombined[j].symbol)) : null;
        if (c !== null && c >= 0.65) corrPairsPost.push({ a: allCombined[i].symbol, b: allCombined[j].symbol, corr: c });
      }
    }

    const violations = [];
    if (totalCapitalDeployed > cap) violations.push(`Total deployed (₹${Math.round(totalCapitalDeployed).toLocaleString('en-IN')}) exceeds account capital (₹${Math.round(cap).toLocaleString('en-IN')})`);
    if (totalHeatPct > limits.maxHeatPct) violations.push(`Combined open + planned heat (${totalHeatPct}%) breaches max heat (${limits.maxHeatPct}%)`);
    for (const s of postSectorExposure) {
      if (s.pct > limits.maxSectorPct) violations.push(`Sector "${s.sector}" concentrates to ${s.pct}% (above ${limits.maxSectorPct}% limit)`);
    }
    const dupes = activePlans.filter(p => bookAnalysis.enrichedOpen.some(o => o.symbol === String(p.symbol).toUpperCase())).map(p => p.symbol);
    if (dupes.length) violations.push(`Duplicate symbol(s) already held & pending: ${dupes.join(', ')}`);

    // 5 Clearly Labeled Stress Scenarios across combined (open + triggered plans) book
    const topSec = postSectorExposure[0];
    const stressScenarios = [
      {
        name: '1. Nifty 500 falls 3%',
        lossRs: round(allCombined.reduce((s, p) => s + p.val * 0.036, 0), 0), // 1.2x high-beta swing sensitivity
        lossPctCap: round((allCombined.reduce((s, p) => s + p.val * 0.036, 0) / cap) * 100, 2),
        assumption: 'Assumes 1.2× mid/small-cap beta to a -3% Nifty 500 drop without intra-day stops triggering early.',
      },
      {
        name: `2. Worst sector (${topSec?.sector || 'Top Sector'}) falls 5%`,
        lossRs: round((topSec?.val || 0) * 0.05, 0),
        lossPctCap: round(((topSec?.val || 0) * 0.05 / cap) * 100, 2),
        assumption: `Assumes a 5% sudden drawdown concentrated in highest-weight sector (${topSec?.sector || 'None'}, ₹${Math.round(topSec?.val || 0).toLocaleString('en-IN')}).`,
      },
      {
        name: '3. All positions hit exact stop-losses',
        lossRs: round(totalHeatRs + plannedChargesRs, 0),
        lossPctCap: round(((totalHeatRs + plannedChargesRs) / cap) * 100, 2),
        assumption: 'Assumes clean fill at every defined stop plus statutory delivery charges across all open & planned positions.',
      },
      {
        name: '4. Overnight gap 3% below every stop',
        lossRs: round(allCombined.reduce((s, p) => s + (p.riskRs || 0) + p.val * 0.03, 0) + plannedChargesRs, 0),
        lossPctCap: round(((allCombined.reduce((s, p) => s + (p.riskRs || 0) + p.val * 0.03, 0) + plannedChargesRs) / cap) * 100, 2),
        assumption: 'Assumes a severe overnight shock fills exits 3% worse than every planned stop level simultaneously.',
      },
      {
        name: '5. Correlated cluster stops fail together',
        lossRs: (() => {
          const clusterSyms = new Set(corrPairsPost.flatMap(cp => [cp.a, cp.b]));
          const affected = clusterSyms.size ? allCombined.filter(p => clusterSyms.has(p.symbol)) : allCombined.slice(0, Math.min(3, allCombined.length));
          return round(affected.reduce((s, p) => s + (p.riskRs || p.val * 0.06) + p.val * 0.015, 0), 0);
        })(),
        lossPctCap: (() => {
          const clusterSyms = new Set(corrPairsPost.flatMap(cp => [cp.a, cp.b]));
          const affected = clusterSyms.size ? allCombined.filter(p => clusterSyms.has(p.symbol)) : allCombined.slice(0, Math.min(3, allCombined.length));
          const loss = affected.reduce((s, p) => s + (p.riskRs || p.val * 0.06) + p.val * 0.015, 0);
          return round((loss / cap) * 100, 2);
        })(),
        assumption: 'Assumes correlated positions (r >= 0.65, or top 3 holdings if series missing) fail with +1.5% stop slippage together.',
      },
    ];

    return {
      plannedCount: activePlans.length,
      plannedCapitalRequired: round(plannedCapitalRequired, 0),
      totalCapitalDeployed: round(totalCapitalDeployed, 0),
      totalDeployedPct,
      plannedRiskRs: round(plannedRiskRs, 0),
      totalHeatRs: round(totalHeatRs, 0),
      totalHeatPct,
      expectedTransactionCosts: round(plannedChargesRs, 0),
      postSectorExposure,
      correlatedPairsCount: corrPairsPost.length,
      correlatedPairs: corrPairsPost.slice(0, 10),
      violations,
      stressScenarios,
    };
  }

  /**
   * Task 09: Before-and-after stress test & largest whole-share sizer for one proposed position.
   * Never consumes a slot or mutates the ledger.
   */
  function stressTestNextPosition({
    capital = 1000000,
    positions = [],
    reservedCash = 0,
    proposed = null,
    limits = {},
    scenarios = {},
    seriesFn = null,
    costPct = 0.34,
  } = {}) {
    const cap = Math.max(1, Number(capital) || 1000000);
    const maxHeatPct = Number(limits.maxHeatPct ?? 6);
    const maxSectorPct = Number(limits.maxSectorPct ?? 30);
    const maxStockPct = Number(limits.maxStockPct ?? 20);
    const maxExposurePct = Number(limits.maxExposurePct ?? 100);
    const maxSingleRiskPct = Number(limits.maxSingleRiskPct ?? 1.0);
    const costFrac = Math.max(0, Number(costPct) || 0) / 100;
    const indGapPct = Number(scenarios.industryGapPct ?? 5) / 100;
    const beyondStopGapPct = Number(scenarios.beyondStopGapPct ?? 2) / 100;

    let investedCapital = 0;
    let openMtm = 0;
    let originalTradeRiskRs = 0;
    let markToStopDownsideRs = 0;
    let protectedGainVsEntryRs = 0;
    let unknownRiskCount = 0;
    const sectorVal = new Map();
    const bookRows = [];

    for (const p of (Array.isArray(positions) ? positions : [])) {
      const sym = String(p?.symbol || '').toUpperCase();
      const qty = Math.max(0, Number(p?.qty) || 0);
      const entry = Number(p?.entry) || 0;
      const mark = Number(p?.ltp ?? p?.mark ?? entry) || 0;
      const stop = Number(p?.stop);
      const initStop = Number(p?.initialStop ?? p?.initStop ?? stop);
      const sec = String(p?.sector || 'Unclassified');
      const cost = entry * qty;
      const val = mark * qty;
      investedCapital += cost;
      openMtm += val;
      sectorVal.set(sec, (sectorVal.get(sec) || 0) + val);
      const hasStop = finite(stop) && stop > 0;
      if (!hasStop) unknownRiskCount++;
      const origR = finite(initStop) && initStop > 0 && entry > initStop ? (entry - initStop) * qty : 0;
      const m2s = hasStop && mark > stop ? (mark - stop) * qty : 0;
      const prot = hasStop && stop > entry ? (stop - entry) * qty : 0;
      originalTradeRiskRs += origR;
      markToStopDownsideRs += m2s;
      protectedGainVsEntryRs += prot;
      bookRows.push({ symbol: sym, sector: sec, qty, entry, mark, stop: hasStop ? stop : null, val, origR, markToStop: m2s, protectedGain: prot });
    }

    const availableCash = Math.max(0, cap - investedCapital - Math.max(0, Number(reservedCash) || 0));
    const calcScenarios = rows => {
      const allStopsLoss = rows.reduce((s, r) => s + (r.markToStop > 0 ? r.markToStop + r.val * costFrac : 0), 0);
      const topSec = [...rows.reduce((m, r) => m.set(r.sector, (m.get(r.sector) || 0) + r.val), new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const indLoss = rows.filter(r => r.sector === topSec).reduce((s, r) => s + r.val * (indGapPct + costFrac), 0);
      const gap2Loss = rows.reduce((s, r) => s + (r.markToStop > 0 ? r.markToStop + r.val * (beyondStopGapPct + costFrac) : r.val * beyondStopGapPct), 0);
      const topContribs = rows
        .map(r => ({ symbol: r.symbol, sector: r.sector, lossRs: round(r.markToStop + r.val * (beyondStopGapPct + costFrac), 0) }))
        .sort((a, b) => b.lossRs - a.lossRs)
        .slice(0, 3);
      return {
        allReachStops: { lossRs: round(allStopsLoss, 0), lossPctEquity: round((allStopsLoss / cap) * 100, 2) },
        industryGap5Pct: { sector: topSec, lossRs: round(indLoss, 0), lossPctEquity: round((indLoss / cap) * 100, 2) },
        gapBeyondStops2Pct: { lossRs: round(gap2Loss, 0), lossPctEquity: round((gap2Loss / cap) * 100, 2) },
        top3Contributors: topContribs,
      };
    };

    const corrMeta = [];
    if (proposed && typeof seriesFn === 'function') {
      const pSym = String(proposed.symbol || '').toUpperCase();
      const sProp = seriesFn(pSym);
      for (const r of bookRows) {
        if (r.symbol === pSym) continue;
        const sH = seriesFn(r.symbol);
        let obsCount = 0;
        if (Array.isArray(sProp) && Array.isArray(sH)) {
          const dH = new Set(sH.map(b => b[0]));
          obsCount = sProp.filter(b => dH.has(b[0])).length;
        }
        const corr = obsCount >= 20 ? computePairwiseCorr(sProp, sH) : null;
        corrMeta.push({ with: r.symbol, corr, obsCount, status: corr === null ? 'UNKNOWN_SHORT_HISTORY' : 'OK' });
      }
    }

    let maxWholeShares = 0;
    let limitingConstraint = 'NONE';
    let afterRows = [...bookRows];
    if (proposed && Number(proposed.entry) > 0) {
      const pSym = String(proposed.symbol || '').toUpperCase();
      const pEntry = Number(proposed.entry);
      const pStop = Number(proposed.stop);
      const pSec = String(proposed.sector || 'Unclassified');
      const dup = bookRows.some(r => r.symbol === pSym);
      if (dup) {
        limitingConstraint = 'DUPLICATE_HOLDING';
      } else if (!(finite(pStop) && pStop > 0 && pStop < pEntry)) {
        limitingConstraint = 'MISSING_OR_INVALID_STOP';
      } else {
        const riskSh = pEntry - pStop;
        const byCash = Math.floor(availableCash / (pEntry * (1 + costFrac)));
        const byExp = Math.floor(Math.max(0, cap * (maxExposurePct / 100) - openMtm) / pEntry);
        const byStock = Math.floor((cap * (maxStockPct / 100)) / pEntry);
        const bySec = Math.floor(Math.max(0, cap * (maxSectorPct / 100) - (sectorVal.get(pSec) || 0)) / pEntry);
        const bySingleRisk = Math.floor((cap * (maxSingleRiskPct / 100)) / riskSh);
        const byHeat = Math.floor(Math.max(0, cap * (maxHeatPct / 100) - markToStopDownsideRs) / riskSh);
        const caps = [
          ['CASH', byCash], ['EXPOSURE', byExp], ['STOCK_CAP', byStock],
          ['SECTOR_CAP', bySec], ['SINGLE_RISK', bySingleRisk], ['PORTFOLIO_HEAT', byHeat],
        ].sort((a, b) => a[1] - b[1]);
        maxWholeShares = Math.max(0, caps[0][1]);
        limitingConstraint = caps[0][0];
      }
      const simQty = finite(Number(proposed.qty)) && Number(proposed.qty) >= 0 ? Math.floor(Number(proposed.qty)) : maxWholeShares;
      if (simQty > 0 && finite(pStop) && pStop > 0 && pStop < pEntry && !dup) {
        const pVal = pEntry * simQty;
        const pRisk = (pEntry - pStop) * simQty;
        afterRows = [...bookRows, { symbol: pSym, sector: pSec, qty: simQty, entry: pEntry, mark: pEntry, stop: pStop, val: pVal, origR: pRisk, markToStop: pRisk, protectedGain: 0 }];
      }
    }

    const before = calcScenarios(bookRows);
    const after = calcScenarios(afterRows);
    const halfRows = proposed && maxWholeShares >= 2
      ? [...bookRows, { symbol: String(proposed.symbol || '').toUpperCase(), sector: String(proposed.sector || 'Unclassified'), qty: Math.floor(maxWholeShares / 2), entry: Number(proposed.entry), mark: Number(proposed.entry), stop: Number(proposed.stop), val: Number(proposed.entry) * Math.floor(maxWholeShares / 2), origR: (Number(proposed.entry) - Number(proposed.stop)) * Math.floor(maxWholeShares / 2), markToStop: (Number(proposed.entry) - Number(proposed.stop)) * Math.floor(maxWholeShares / 2), protectedGain: 0 }]
      : bookRows;

    return {
      capital: cap,
      investedCapital: round(investedCapital, 2),
      reservedCash: round(Math.max(0, Number(reservedCash) || 0), 2),
      availableCash: round(availableCash, 2),
      originalTradeRiskRs: round(originalTradeRiskRs, 2),
      markToStopDownsideRs: round(markToStopDownsideRs, 2),
      protectedGainVsEntryRs: round(protectedGainVsEntryRs, 2),
      unknownRiskCount,
      hasUnknownDiversification: corrMeta.some(c => c.corr === null),
      correlations: corrMeta,
      maxWholeShares,
      limitingConstraint,
      before,
      after,
      halfSize: calcScenarios(halfRows),
      skipEffect: before,
      previewOnly: true,
    };
  }

  return {
    REVISION: 't1-portfolio-sim-r3',
    computePairwiseCorr,
    analyzeBook,
    resolveActivePlans,
    evaluateOpportunitySuitability,
    simulateConcurrentTrigger,
    stressTestNextPosition,
  };
});
