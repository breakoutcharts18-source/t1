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

  const DEFAULT_POLICY_ID = 'EXEC_3PCT_V1';
  const EXECUTION_POLICIES = Object.freeze({
    EXEC_3PCT_V1: Object.freeze({
      policyId: 'EXEC_3PCT_V1',
      label: 'Operational 3.0% chase cap (next-open fill)',
      maxChasePct: 3.0,
      maxRiskPct: 12.0,
      expirySessions: 3,
      costModelRevision: 't1-lab-costs-v1',
      gapBeforeIntraday: true,
      conservativeStopFirst: true,
      closeDerivedExitNextOpen: true,
      fixedInitialRisk: true,
      legacy: false,
    }),
    SWING_LEGACY_35PCT_V0: Object.freeze({
      policyId: 'SWING_LEGACY_35PCT_V0',
      label: 'Legacy 3.5% chase cap (historical comparison only)',
      maxChasePct: 3.5,
      maxRiskPct: 12.0,
      expirySessions: 1,
      costModelRevision: 't1-lab-costs-v1',
      gapBeforeIntraday: true,
      conservativeStopFirst: true,
      closeDerivedExitNextOpen: true,
      fixedInitialRisk: true,
      legacy: true,
    }),
  });

  function resolveExecutionPolicy(policyId) {
    if (policyId && typeof policyId === 'object' && finite(policyId.maxChasePct)) return policyId;
    const key = String(policyId || DEFAULT_POLICY_ID);
    return EXECUTION_POLICIES[key] || EXECUTION_POLICIES[DEFAULT_POLICY_ID];
  }

  function maxChasePrice(pivot, policyId = DEFAULT_POLICY_ID) {
    if (!finite(pivot) || Number(pivot) <= 0) return null;
    const pol = resolveExecutionPolicy(policyId);
    return roundPaise(Number(pivot) * (1 + pol.maxChasePct / 100));
  }

  function evaluateEntryChase(entryPx, pivot, policyId = DEFAULT_POLICY_ID) {
    const pol = resolveExecutionPolicy(policyId);
    const e = Number(entryPx);
    const p = Number(pivot);
    if (!finite(e) || e <= 0) return { allowed: false, reason: 'INVALID_PRICE', maxChasePx: null, policyId: pol.policyId, maxChasePct: pol.maxChasePct, gapPct: null };
    if (!finite(p) || p <= 0) return { allowed: true, reason: 'NO_PIVOT', maxChasePx: null, policyId: pol.policyId, maxChasePct: pol.maxChasePct, gapPct: null };
    const maxPx = maxChasePrice(p, pol.policyId);
    const gapPct = Math.round(((e / p) - 1) * 10000) / 100;
    const allowed = roundPaise(e) <= maxPx;
    return {
      allowed,
      reason: allowed ? 'OK' : 'GAP_CHASE_EXCEEDED',
      maxChasePx: maxPx,
      policyId: pol.policyId,
      maxChasePct: pol.maxChasePct,
      gapPct,
    };
  }

  // Single chronological bar-by-bar event processor shared by paper replay and exit simulations.
  // Never invents high/low/volume from incomplete quotes; locked/incomplete bars stay unresolved.
  function processPositionBars(pos, bars, opts = {}) {
    const entryDate = String(pos?.entryDate || pos?.d_in || '');
    const entryPx = Number(pos?.entryPx ?? pos?.entry);
    const initialStop = Number(pos?.initialStop ?? pos?.initStop ?? pos?.stop);
    const initialRiskPerShare = finite(initialStop) && initialStop > 0 && entryPx > initialStop ? roundPaise(entryPx - initialStop) : null;
    const originalPivot = finite(pos?.originalPivot ?? pos?.pivot) && Number(pos?.originalPivot ?? pos?.pivot) > 0
      ? Number(pos.originalPivot ?? pos.pivot) : null;
    const targetPx = finite(pos?.targetPx ?? pos?.target) && Number(pos?.targetPx ?? pos?.target) > 0
      ? Number(pos.targetPx ?? pos.target) : null;
    const holidays = opts.holidays instanceof Set ? opts.holidays : null;
    const costFrac = finite(opts.costFrac) ? Number(opts.costFrac) : 0.0034;
    const beAtR = finite(opts.beAtR) ? Number(opts.beAtR) : 0;
    const earlyFailBars = finite(opts.earlyFailBars) ? Number(opts.earlyFailBars) : 0;
    const maxSessions = finite(opts.maxSessions) ? Number(opts.maxSessions) : 0;
    const smaExit = opts.smaExit === true;
    const minSessionsForSma = finite(opts.minSessionsForSma) ? Number(opts.minSessionsForSma) : 7;
    const closeOnFinalBar = opts.closeOnFinalBar === true;
    const includeEntryBar = opts.includeEntryBar === true;

    let activeStop = finite(pos?.activeStop ?? pos?.stop) && Number(pos?.activeStop ?? pos?.stop) > 0
      ? Number(pos.activeStop ?? pos.stop) : initialStop;
    let peakPx = finite(pos?.peakPx) && Number(pos.peakPx) > 0 ? Number(pos.peakPx) : entryPx;
    let beArmed = !!pos?.beArmed;
    let pendingCloseExit = pos?.pendingCloseExit || null;
    let sessionsHeld = finite(pos?.sessionsHeld) ? Number(pos.sessionsHeld) : (includeEntryBar ? 0 : 1);
    let lastProcessedDate = String(pos?.lastProcessedDate || entryDate);
    let exit = null;
    const unresolvedBars = [];
    const trailUpdates = [];

    const sorted = (Array.isArray(bars) ? bars : [])
      .map(b => (Array.isArray(b)
        ? { date: String(b[0] || ''), open: Number(b[1]), high: Number(b[2]), low: Number(b[3]), close: Number(b[4]), volume: Number(b[5]), sma20: b[6] !== undefined ? Number(b[6]) : NaN }
        : { date: String(b?.date || ''), open: Number(b?.open), high: Number(b?.high), low: Number(b?.low), close: Number(b?.close), volume: Number(b?.volume), sma20: b?.sma20 !== undefined ? Number(b.sma20) : NaN }))
      .filter(b => b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date))
      .sort((a, b) => a.date.localeCompare(b.date));

    const tradableBars = [];
    for (const b of sorted) {
      if (includeEntryBar ? b.date < entryDate : b.date <= lastProcessedDate) continue;
      const dow = new Date(Date.parse(b.date + 'T00:00:00Z')).getUTCDay();
      if (dow === 0 || dow === 6 || (holidays && holidays.has(b.date))) continue;
      tradableBars.push(b);
    }

    for (let idx = 0; idx < tradableBars.length; idx++) {
      const b = tradableBars[idx];
      const isEntryBar = includeEntryBar && b.date === entryDate;
      if (!isTradableBar(b.open, b.high, b.low, b.close, b.volume)) {
        unresolvedBars.push({ date: b.date, reason: (b.high === b.low && b.open > 0) ? 'LOCKED_OR_FLAT_BAR' : 'INCOMPLETE_BAR' });
        continue;
      }
      sessionsHeld += 1;

      // 1. Pending close-derived exit from prior session executes at today's open (zero look-ahead)
      if (!isEntryBar && pendingCloseExit) {
        exit = {
          date: b.date,
          px: roundPaise(b.open),
          reason: pendingCloseExit.reason,
          reasonCode: pendingCloseExit.code || 'CLOSE_SIGNAL_NEXT_OPEN',
          ambiguousCollision: false,
          signalDate: pendingCloseExit.signalDate || lastProcessedDate,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop: finite(activeStop) ? activeStop : null,
          initialRiskPerShare,
        };
        lastProcessedDate = b.date;
        pendingCloseExit = null;
        break;
      }

      // 2. Opening gap check before intraday levels
      if (!isEntryBar && finite(activeStop) && activeStop > 0 && b.open <= activeStop) {
        const trailed = finite(initialStop) && activeStop > initialStop;
        exit = {
          date: b.date,
          px: roundPaise(b.open),
          reason: trailed ? 'BE/Trail Gap' : 'Gap Stop',
          reasonCode: trailed ? 'BE_TRAIL_GAP' : 'GAP_STOP',
          ambiguousCollision: false,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop,
          initialRiskPerShare,
        };
        lastProcessedDate = b.date;
        break;
      }
      if (!isEntryBar && targetPx !== null && b.open >= targetPx && b.low > (finite(activeStop) ? activeStop : 0)) {
        exit = {
          date: b.date,
          px: roundPaise(b.open),
          reason: 'Target Gap',
          reasonCode: 'TARGET_GAP',
          ambiguousCollision: false,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop: finite(activeStop) ? activeStop : null,
          initialRiskPerShare,
        };
        lastProcessedDate = b.date;
        break;
      }

      // 3. Intraday stop/target (conservative stop-first with ambiguity flag)
      const hit = conservativeStopTargetFill(b.open, b.high, b.low, activeStop, targetPx, isEntryBar);
      if (hit.reason) {
        const trailed = (hit.reason === 'stop' || hit.reason === 'stop_gap') && finite(initialStop) && activeStop > initialStop;
        exit = {
          date: b.date,
          px: roundPaise(hit.px),
          reason: trailed ? 'BE/Trail' : (hit.reason === 'target' ? 'Target' : 'Stop'),
          reasonCode: trailed ? 'BE_TRAIL_STOP' : (hit.reason === 'target' ? 'TARGET_HIT' : 'STOP_HIT'),
          ambiguousCollision: !!hit.collision,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop: finite(activeStop) ? activeStop : null,
          initialRiskPerShare,
        };
        lastProcessedDate = b.date;
        break;
      }

      // 4. Close-derived exits queued for NEXT tradable session open (time exit closes at session close)
      if (maxSessions > 0 && sessionsHeld >= maxSessions) {
        exit = {
          date: b.date,
          px: roundPaise(b.close),
          reason: `${maxSessions}D Time Exit`,
          reasonCode: 'TIME_EXIT',
          ambiguousCollision: false,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop: finite(activeStop) ? activeStop : null,
          initialRiskPerShare,
        };
        lastProcessedDate = b.date;
        break;
      }
      if (earlyFailBars > 0 && originalPivot !== null && sessionsHeld <= earlyFailBars && b.close < originalPivot) {
        pendingCloseExit = { code: 'EARLY_FAIL', reason: `Early Fail ${earlyFailBars}D`, signalDate: b.date };
      } else if (smaExit && sessionsHeld >= minSessionsForSma && finite(b.sma20) && b.sma20 > 0 && b.close < b.sma20) {
        pendingCloseExit = { code: 'SMA20_EXIT', reason: 'SMA20 Trend Exit', signalDate: b.date };
      }

      // 5. Trail stop strictly AFTER close of bar b (effective next session); initialStop stays FIXED
      if (b.high > peakPx) peakPx = b.high;
      if (beAtR > 0 && initialRiskPerShare > 0 && !beArmed && peakPx >= entryPx + beAtR * initialRiskPerShare) {
        const beStop = roundPaise(entryPx * (1 + costFrac));
        if (beStop > activeStop) {
          activeStop = beStop;
          beArmed = true;
          trailUpdates.push({ date: b.date, newActiveStop: activeStop, reason: `BE_ARMED_${beAtR}R` });
        }
      }
      lastProcessedDate = b.date;

      if (closeOnFinalBar && idx === tradableBars.length - 1) {
        exit = {
          date: b.date,
          px: roundPaise(b.close),
          reason: 'Final-Day Exit',
          reasonCode: 'FINAL_DAY_EXIT',
          ambiguousCollision: false,
          sessionsHeld,
          initialStop: finite(initialStop) ? initialStop : null,
          activeStop: finite(activeStop) ? activeStop : null,
          initialRiskPerShare,
        };
      }
    }

    return {
      exit,
      openState: exit ? null : {
        activeStop,
        initialStop: finite(initialStop) ? initialStop : null,
        initialRiskPerShare,
        peakPx,
        beArmed,
        pendingCloseExit,
        sessionsHeld,
        lastProcessedDate,
      },
      unresolvedBars,
      trailUpdates,
    };
  }

  // Post-session reconciliation across event log, cash, open positions, and equity (charges applied once).
  function reconcileBookLedger({ initialCash = 1000000, events = [], openPositions = [], marksBySym = {}, avgTurnoverBySym = {}, costModel = null } = {}) {
    const cm = costModel || createCostModel();
    let cash = roundPaise(initialCash);
    let realizedNetPnl = 0;
    let totalFees = 0;
    const heldBySym = new Map();
    const diffs = [];
    const appliedIds = new Set();
    const numOrUndef = v => (finite(v) ? Number(v) : undefined);

    const sorted = [...(Array.isArray(events) ? events : [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0) || String(a.sessionDate || '').localeCompare(String(b.sessionDate || '')));
    for (const ev of sorted) {
      if (!ev || !ev.id || appliedIds.has(ev.id)) continue;
      appliedIds.add(ev.id);
      const sym = String(ev.symbol || '').toUpperCase();
      const turn = finite(avgTurnoverBySym[sym]) ? avgTurnoverBySym[sym] : 1e8;
      if (ev.type === 'FILL' && ev.state === 'OPEN') {
        const px = Number(ev.payload?.fillPx);
        const qty = Number(ev.payload?.qty);
        if (!finite(px) || px <= 0 || !finite(qty) || qty <= 0) {
          diffs.push({ code: 'INVALID_FILL_EVENT', symbol: sym, id: ev.id });
          continue;
        }
        const gross = roundPaise(px * qty);
        const buyFee = roundPaise(finite(ev.payload?.buyFee) ? ev.payload.buyFee : cm.buyCost(gross, turn));
        cash = roundPaise(cash - gross - buyFee);
        totalFees = roundPaise(totalFees + buyFee);
        heldBySym.set(sym, { symbol: sym, qty, entryPx: px, buyFee, buyGross: gross, initialStop: numOrUndef(ev.payload?.initialStop) });
      } else if (ev.type === 'EXIT') {
        const held = heldBySym.get(sym);
        const px = Number(ev.payload?.exitPx);
        const qty = finite(ev.payload?.qty) && Number(ev.payload.qty) > 0 ? Number(ev.payload.qty) : held?.qty;
        if (!held || !finite(px) || px <= 0 || !finite(qty) || qty <= 0) {
          diffs.push({ code: 'ORPHAN_OR_INVALID_EXIT', symbol: sym, id: ev.id });
          continue;
        }
        const gross = roundPaise(px * qty);
        const sellFee = roundPaise(finite(ev.payload?.sellFee) ? ev.payload.sellFee : cm.sellCost(gross, turn));
        cash = roundPaise(cash + gross - sellFee);
        totalFees = roundPaise(totalFees + sellFee);
        realizedNetPnl = roundPaise(realizedNetPnl + (gross - sellFee) - (held.buyGross + held.buyFee));
        heldBySym.delete(sym);
      }
    }

    let mtm = 0;
    const expectedOpenSyms = [...heldBySym.keys()].sort();
    const actualOpenSyms = (Array.isArray(openPositions) ? openPositions : []).map(p => String(p?.symbol || '').toUpperCase()).filter(Boolean).sort();
    if (expectedOpenSyms.join('|') !== actualOpenSyms.join('|')) {
      diffs.push({ code: 'OPEN_SET_MISMATCH', expected: expectedOpenSyms, actual: actualOpenSyms });
    }
    for (const [sym, h] of heldBySym.entries()) {
      const mark = Number(marksBySym[sym] ?? h.entryPx);
      mtm = roundPaise(mtm + (finite(mark) && mark > 0 ? mark * h.qty : 0));
    }
    const equity = roundPaise(cash + mtm);
    const expectedCashEqCheck = roundPaise((equity - initialCash) - realizedNetPnl);
    return {
      ok: diffs.length === 0,
      initialCash: roundPaise(initialCash),
      cash,
      mtm,
      equity,
      realizedNetPnl,
      unrealizedGrossPnl: expectedCashEqCheck,
      totalFees,
      openCount: heldBySym.size,
      diffs,
    };
  }

  const defaultModel = createCostModel();
  return {
    REVISION: 't1-lab-costs-v1',
    DEFAULT_MODEL,
    DEFAULT_POLICY_ID,
    EXECUTION_POLICIES,
    resolveExecutionPolicy,
    maxChasePrice,
    evaluateEntryChase,
    processPositionBars,
    reconcileBookLedger,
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
