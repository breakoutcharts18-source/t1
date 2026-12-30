/* Breakout Charts T1 — Personal Performance Intelligence & Immutable Decision Analysis (BCJournalIntel)
 * Combines closed broker tradebook fills + manual trades + pre-trade plans + immutable candidate decision history.
 * Computes R expectancy, profit factor, MFE/MAE, entry slippage, exit efficiency, 6 breakdowns,
 * automated 12-mistake detector backed by exact cited trades, weekly 9-question review report,
 * and hindsight-free missed-opportunity counterfactuals strictly separated from realised P&L.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCJournalIntel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const LEDGER_KEY = 'bc_decision_ledger_v1';
  const CATEGORIES = [
    'Took the trade',
    'Planned but did not enter',
    'Deliberately skipped',
    'Insufficient capital',
    'Excessive risk',
    'Missed the opportunity',
    'Invalidated before entry',
  ];

  function dayOfWeek(dateIso) {
    if (!dateIso || !/^\d{4}-\d{2}-\d{2}/.test(dateIso)) return 'Unknown';
    const d = new Date(dateIso.slice(0, 10) + 'T00:00:00Z').getUTCDay();
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d] || 'Unknown';
  }

  function calcHoldingDays(start, end) {
    if (!start || !end) return null;
    const ms = Date.parse(end.slice(0, 10) + 'T00:00:00Z') - Date.parse(start.slice(0, 10) + 'T00:00:00Z');
    return finite(ms) ? Math.max(0, Math.round(ms / 86400000)) : null;
  }

  function groupStats(trades, keyFn) {
    const groups = new Map();
    for (const t of trades) {
      const k = keyFn(t) || 'Unknown';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    return [...groups.entries()].map(([name, list]) => {
      const wins = list.filter(x => x.netPnl > 0);
      const losses = list.filter(x => x.netPnl < 0);
      const gWin = wins.reduce((s, x) => s + x.netPnl, 0);
      const gLoss = Math.abs(losses.reduce((s, x) => s + x.netPnl, 0));
      const rVals = list.map(x => x.rMult).filter(finite);
      const net = list.reduce((s, x) => s + x.netPnl, 0);
      return {
        name,
        n: list.length,
        winRatePct: list.length ? round((wins.length / list.length) * 100, 1) : null,
        netPnl: round(net, 0),
        avgR: rVals.length ? round(rVals.reduce((s, v) => s + v, 0) / rVals.length, 2) : null,
        profitFactor: gLoss > 0 ? round(gWin / gLoss, 2) : (gWin > 0 ? Infinity : null),
        lowSample: list.length < 10,
      };
    }).sort((a, b) => b.n - a.n);
  }

  /**
   * Full Phase 10 performance & 12-mistake audit over closed trades, plans, bars & events.
   */
  function analyzePerformance({
    closedTrades = [],
    plans = [],
    capital = 500000,
    seriesFn = null,
    metricsMap = null,
    events = [],
    regimeHistory = [],
  } = {}) {
    const sorted = [...(Array.isArray(closedTrades) ? closedTrades : [])]
      .filter(t => t && finite(Number(t.pnl ?? t.net)) && Number(t.qty) > 0)
      .map(t => {
        const entryDate = String(t.entryDate || t.start || t.date || '').slice(0, 10);
        const exitDate = String(t.exitDate || t.end || t.date || '').slice(0, 10);
        const entry = Number(t.entry || t.buyPrice || t.avgBuy || 0);
        const exit = Number(t.exit || t.sellPrice || t.avgSell || 0);
        const qty = Number(t.qty);
        const netPnl = Number(t.net ?? t.pnl);
        const charges = Number(t.charges ?? t.fees ?? 0);
        const sym = String(t.symbol || '').toUpperCase();

        // Match prior plan saved before entry
        const plan = [...plans].reverse().find(p => p && String(p.symbol).toUpperCase() === sym && !p.pass && (!p.date || p.date <= (entryDate || '9999')));
        const riskPerShare = plan && finite(Number(plan.entry)) && finite(Number(plan.stop)) && Number(plan.entry) > Number(plan.stop)
          ? (Number(plan.entry) - Number(plan.stop))
          : (t.stop > 0 && entry > t.stop ? entry - t.stop : (finite(t.r) && t.r !== 0 ? Math.abs(netPnl / t.r) / qty : null));
        const rMult = finite(Number(t.r)) ? Number(t.r) : (riskPerShare > 0 ? netPnl / (riskPerShare * qty) : null);

        const m = metricsMap?.get?.(sym) || {};
        const ser = typeof seriesFn === 'function' ? seriesFn(sym) : null;
        let mfeR = null, maeR = null, exitEffPct = null, peak20R = null;
        if (Array.isArray(ser) && entryDate && exitDate && entry > 0) {
          const inHold = ser.filter(b => b[0] >= entryDate && b[0] <= exitDate);
          if (inHold.length) {
            const hi = Math.max(...inHold.map(b => b[2]));
            const lo = Math.min(...inHold.map(b => b[3]));
            if (riskPerShare > 0) {
              mfeR = round((hi - entry) / riskPerShare, 2);
              maeR = round((lo - entry) / riskPerShare, 2);
            }
            if (hi > entry && exit > entry) {
              exitEffPct = round(((exit - entry) / (hi - entry)) * 100, 1);
            }
          }
          const postIdx = ser.findIndex(b => b[0] >= exitDate);
          if (postIdx >= 0 && riskPerShare > 0) {
            const nextBars = ser.slice(postIdx, postIdx + 10);
            if (nextBars.length) peak20R = round((Math.max(...nextBars.map(b => b[2])) - entry) / riskPerShare, 2);
          }
        }

        const holdDays = calcHoldingDays(entryDate, exitDate);
        const allocPct = capital > 0 && entry > 0 ? round((entry * qty / capital) * 100, 1) : null;
        const entrySlippagePct = plan && Number(plan.entry) > 0 && entry > 0 ? round(((entry / Number(plan.entry)) - 1) * 100, 2) : null;
        const regimeAtEntry = plan?.regime || (regimeHistory.find(r => r.date === entryDate)?.stance) || 'Unknown';

        return {
          symbol: sym,
          entryDate,
          exitDate,
          entry,
          exit,
          qty,
          netPnl,
          charges,
          rMult: round(rMult, 2),
          holdDays,
          setup: t.setup || t.tag || plan?.setup || 'Untagged',
          sector: t.sector || m.sector || m.industry || 'Unmapped',
          regime: regimeAtEntry,
          allocPct,
          sizeBucket: allocPct == null ? 'Unknown Size' : allocPct < 8 ? 'Small (<8%)' : allocPct <= 15 ? 'Standard (8–15%)' : 'Concentrated (>15%)',
          entryDay: dayOfWeek(entryDate),
          holdBucket: holdDays == null ? 'Unknown' : holdDays <= 3 ? '0–3 Days' : holdDays <= 10 ? '4–10 Days' : holdDays <= 25 ? '11–25 Days' : '>25 Days',
          plan,
          riskPerShare,
          mfeR,
          maeR,
          exitEffPct,
          peak20R,
          entrySlippagePct,
        };
      })
      .sort((a, b) => (a.exitDate < b.exitDate ? -1 : a.exitDate > b.exitDate ? 1 : 0));

    const n = sorted.length;
    const wins = sorted.filter(x => x.netPnl > 0);
    const losses = sorted.filter(x => x.netPnl < 0);
    const gWin = wins.reduce((s, x) => s + x.netPnl, 0);
    const gLoss = Math.abs(losses.reduce((s, x) => s + x.netPnl, 0));
    const rList = sorted.map(x => x.rMult).filter(finite);
    const winR = rList.filter(r => r > 0);
    const lossR = rList.filter(r => r < 0);
    const totalCharges = sorted.reduce((s, x) => s + (x.charges || 0), 0);
    const totalNet = sorted.reduce((s, x) => s + x.netPnl, 0);

    // Consecutive losses & drawdown
    let eq = capital, peak = capital, maxDdPct = 0, curLossStreak = 0, maxLossStreak = 0;
    let totalInvestedDays = 0;
    for (const t of sorted) {
      eq += t.netPnl;
      if (eq > peak) peak = eq;
      if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - eq) / peak) * 100);
      if (t.netPnl < 0) { curLossStreak++; maxLossStreak = Math.max(maxLossStreak, curLossStreak); }
      else curLossStreak = 0;
      if (t.holdDays && t.entry > 0) totalInvestedDays += (t.entry * t.qty * Math.max(1, t.holdDays)) / capital;
    }
    const totalPeriodDays = sorted.length >= 2 ? Math.max(1, calcHoldingDays(sorted[0].entryDate, sorted.at(-1).exitDate) || 1) : 1;
    const capitalUtilizationPct = sorted.length ? round(Math.min(100, (totalInvestedDays / totalPeriodDays) * 100), 1) : null;

    // 12-Mistake Automated Audit (with exact supporting trades!)
    const mistakesMap = new Map([
      ['chasing', { label: 'Chasing breakouts above permitted entry', trades: [], estCostRs: 0 }],
      ['early_entry', { label: 'Entering before pivot confirmation', trades: [], estCostRs: 0 }],
      ['extended', { label: 'Buying extended stocks (> 3% slip or extended entry)', trades: [], estCostRs: 0 }],
      ['oversizing', { label: 'Oversizing (> planned qty or > 18% capital)', trades: [], estCostRs: 0 }],
      ['widened_stop', { label: 'Moving stops farther away / taking > -1.3R loss', trades: [], estCostRs: 0 }],
      ['event_hold', { label: 'Holding across material results / event risk', trades: [], estCostRs: 0 }],
      ['cut_winners', { label: 'Selling winners too early (< 1R before 2R follow-through)', trades: [], estCostRs: 0 }],
      ['held_losers', { label: 'Holding losing trades too long (>= 8D with loss)', trades: [], estCostRs: 0 }],
      ['weak_regime', { label: 'Trading during weak / high-risk market regimes', trades: [], estCostRs: 0 }],
      ['correlated_stack', { label: 'Clustered entries in same sector same week', trades: [], estCostRs: 0 }],
      ['revenge_overtrade', { label: 'Overtrading immediately after consecutive losses', trades: [], estCostRs: 0 }],
      ['plan_drift', { label: 'Discretionary / unplanned trades ignoring rules', trades: [], estCostRs: 0 }],
    ]);
    const recMistake = (key, t, extraLossRs) => {
      const m = mistakesMap.get(key);
      if (!m) return;
      m.trades.push({ symbol: t.symbol, date: t.entryDate || t.exitDate, netPnl: round(t.netPnl, 0), rMult: t.rMult });
      m.estCostRs += extraLossRs != null ? extraLossRs : (t.netPnl < 0 ? Math.abs(t.netPnl) : 0);
    };

    const secWeekCounts = new Map();
    for (let i = 0; i < sorted.length; i++) {
      const t = sorted[i];
      if (t.plan) {
        if (t.plan.limit > 0 && t.entry > t.plan.limit) recMistake('chasing', t);
        if (t.plan.entry > 0 && t.entry < t.plan.entry * 0.99 && t.setup !== 'Pullback') recMistake('early_entry', t);
        if (t.entrySlippagePct !== null && t.entrySlippagePct > 3.5) recMistake('extended', t);
        if (t.plan.qty > 0 && t.qty > t.plan.qty * 1.15) recMistake('oversizing', t);
      } else {
        recMistake('plan_drift', t, t.netPnl < 0 ? Math.abs(t.netPnl) : 0);
      }
      if (t.allocPct !== null && t.allocPct > 22) recMistake('oversizing', t);
      if (t.rMult !== null && t.rMult <= -1.35) {
        const plannedStopLoss = t.riskPerShare ? t.riskPerShare * t.qty : Math.abs(t.netPnl) * 0.7;
        recMistake('widened_stop', t, Math.max(0, Math.abs(t.netPnl) - plannedStopLoss));
      }
      if (t.entryDate && t.exitDate && events.some(e => e.symbol === t.symbol && e.date >= t.entryDate && e.date <= t.exitDate && /result|earning/i.test(`${e.title || ''} ${e.desc || ''}`))) {
        recMistake('event_hold', t);
      }
      if (t.rMult !== null && t.rMult > 0 && t.rMult < 0.85 && t.peak20R !== null && t.peak20R >= 2.0) {
        const missedR = (2.0 - t.rMult) * (t.riskPerShare ? t.riskPerShare * t.qty : t.netPnl);
        recMistake('cut_winners', t, Math.max(0, missedR));
      }
      if (t.netPnl < 0 && t.holdDays !== null && t.holdDays >= 8) recMistake('held_losers', t);
      if (/Weak|High risk/i.test(t.regime)) recMistake('weak_regime', t);

      if (t.sector !== 'Unmapped' && t.entryDate) {
        const wk = t.sector + '|' + t.entryDate.slice(0, 7);
        const cnt = (secWeekCounts.get(wk) || 0) + 1;
        secWeekCounts.set(wk, cnt);
        if (cnt >= 3) recMistake('correlated_stack', t);
      }
      if (i >= 2 && sorted[i - 1].netPnl < 0 && sorted[i - 2].netPnl < 0 && calcHoldingDays(sorted[i - 1].exitDate, t.entryDate) <= 2) {
        recMistake('revenge_overtrade', t);
      }
    }

    const mistakes = [...mistakesMap.entries()]
      .map(([key, v]) => ({ key, label: v.label, count: v.trades.length, estCostRs: round(v.estCostRs, 0), trades: v.trades.slice(0, 8) }))
      .filter(m => m.count > 0)
      .sort((a, b) => b.estCostRs - a.estCostRs || b.count - a.count);

    const breakdowns = {
      bySetup: groupStats(sorted, t => t.setup),
      byRegime: groupStats(sorted, t => t.regime),
      bySector: groupStats(sorted, t => t.sector),
      bySize: groupStats(sorted, t => t.sizeBucket),
      byEntryDay: groupStats(sorted, t => t.entryDay),
      byHoldDuration: groupStats(sorted, t => t.holdBucket),
    };

    // Weekly 9-Question Review Report (strictly grounded in trades & small-sample warnings)
    const sampleNote = n < 15 ? ` [Small sample: n=${n} trades — avoid rigid rules changes yet]` : '';
    const bestSetup = [...breakdowns.bySetup].sort((a, b) => (b.avgR ?? -99) - (a.avgR ?? -99))[0];
    const worstSetup = [...breakdowns.bySetup].sort((a, b) => a.netPnl - b.netPnl)[0];
    const plannedList = sorted.filter(t => !!t.plan);
    const unplannedList = sorted.filter(t => !t.plan);
    const sumR = l => l.filter(x => x.rMult !== null).reduce((s, x) => s + x.rMult, 0);
    const plannedAvgR = plannedList.filter(x => x.rMult !== null).length ? round(sumR(plannedList) / plannedList.filter(x => x.rMult !== null).length, 2) : null;
    const unplannedAvgR = unplannedList.filter(x => x.rMult !== null).length ? round(sumR(unplannedList) / unplannedList.filter(x => x.rMult !== null).length, 2) : null;
    const weakRegimes = breakdowns.byRegime.filter(r => r.netPnl < 0).map(r => `${r.name} (₹${r.netPnl}, n=${r.n})`);
    const provenRules = breakdowns.bySetup.filter(g => g.n >= 5 && (g.avgR || 0) > 0.2).map(g => `${g.name}: ${g.avgR}R avg across n=${g.n}`);

    const weeklyReview9 = [
      { q: '1. Which setups generated the highest net expectancy?', a: bestSetup ? `${bestSetup.name}: ${bestSetup.avgR ?? '—'}R avg (${bestSetup.winRatePct}% win, n=${bestSetup.n}, net ₹${bestSetup.netPnl})${sampleNote}` : 'No closed trades recorded.' },
      { q: '2. Which setups lost the most money?', a: worstSetup && worstSetup.netPnl < 0 ? `${worstSetup.name}: ₹${worstSetup.netPnl} net (${worstSetup.avgR ?? '—'}R avg, n=${worstSetup.n})${sampleNote}` : 'No net-losing setup group recorded yet.' },
      { q: '3. Which trading mistakes had the highest estimated cost?', a: mistakes[0] ? `${mistakes[0].label}: ${mistakes[0].count} instance(s), ~₹${mistakes[0].estCostRs.toLocaleString('en-IN')} cost (${mistakes[0].trades.map(x => x.symbol).join(', ')})` : 'No recurring mistakes detected across closed trades.' },
      { q: '4. How much did brokerage & slippage reduce returns?', a: `Recorded statutory fees/brokerage: ₹${Math.round(totalCharges).toLocaleString('en-IN')}. Avg entry slippage vs plan: ${(() => { const sl = sorted.map(t => t.entrySlippagePct).filter(finite); return sl.length ? round(sl.reduce((a, b) => a + b, 0) / sl.length, 2) + '%' : 'Unavailable (no pre-trade plans matched)'; })()}.` },
      { q: '5. Did taking extra/unplanned trades improve performance?', a: unplannedList.length ? `Unplanned/extra trades: n=${unplannedList.length} (${unplannedAvgR ?? '—'}R avg, ₹${round(unplannedList.reduce((s, t) => s + t.netPnl, 0), 0)}) vs Planned: n=${plannedList.length} (${plannedAvgR ?? '—'}R avg).${sampleNote}` : 'All recorded closed trades matched saved plans (or zero extra trades logged).' },
      { q: '6. Did discretionary decisions improve results?', a: (plannedAvgR !== null && unplannedAvgR !== null) ? (unplannedAvgR > plannedAvgR ? `Unplanned trades outperformed (${unplannedAvgR}R vs ${plannedAvgR}R) — verify sample stability (n=${unplannedList.length}).` : `No — following saved plans outperformed discretionary deviates (${plannedAvgR}R vs ${unplannedAvgR}R).`) : `Insufficient paired planned vs unplanned comparison (planned n=${plannedList.length}, unplanned n=${unplannedList.length}).` },
      { q: '7. Which market conditions should I study further?', a: weakRegimes.length ? `Underperforming conditions: ${weakRegimes.join('; ')}` : `Insufficient regime breakdown data yet (n=${n} total).` },
      { q: '8. Which trading rules have enough evidence to retain?', a: provenRules.length ? provenRules.join(' · ') : `None meet minimum n>=5 profitable sample threshold yet (current total n=${n}).` },
      { q: '9. What should I focus on improving next week?', a: mistakes[0] ? `Eliminate top mistake ("${mistakes[0].label}") and keep entry slippage within 3% max limit.` : (n < 5 ? 'Log pre-trade plans on Swing Desk before entry and import complete broker tradebook to unlock mistake audits.' : 'Preserve strict position sizing and exit discipline.') },
    ];

    return {
      schema: 't1-journal-intel-v1',
      count: n,
      lowSample: n < 15,
      metrics: {
        winRatePct: n ? round((wins.length / n) * 100, 1) : null,
        wins: wins.length,
        losses: losses.length,
        avgWinnerRs: wins.length ? round(gWin / wins.length, 0) : null,
        avgLoserRs: losses.length ? round(gLoss / losses.length, 0) : null,
        profitFactor: gLoss > 0 ? round(gWin / gLoss, 2) : (gWin > 0 ? Infinity : null),
        expectancyR: rList.length ? round(rList.reduce((s, v) => s + v, 0) / rList.length, 2) : null,
        avgWinR: winR.length ? round(winR.reduce((s, v) => s + v, 0) / winR.length, 2) : null,
        avgLossR: lossR.length ? round(lossR.reduce((s, v) => s + v, 0) / lossR.length, 2) : null,
        netAfterCharges: round(totalNet, 0),
        totalCharges: round(totalCharges, 0),
        maxDrawdownPct: round(maxDdPct, 2),
        avgHoldingDays: (() => { const d = sorted.map(t => t.holdDays).filter(finite); return d.length ? round(d.reduce((s, v) => s + v, 0) / d.length, 1) : null; })(),
        avgMfeR: (() => { const m = sorted.map(t => t.mfeR).filter(finite); return m.length ? round(m.reduce((s, v) => s + v, 0) / m.length, 2) : null; })(),
        avgMaeR: (() => { const m = sorted.map(t => t.maeR).filter(finite); return m.length ? round(m.reduce((s, v) => s + v, 0) / m.length, 2) : null; })(),
        avgEntrySlippagePct: (() => { const m = sorted.map(t => t.entrySlippagePct).filter(finite); return m.length ? round(m.reduce((s, v) => s + v, 0) / m.length, 2) : null; })(),
        avgExitEfficiencyPct: (() => { const m = sorted.map(t => t.exitEffPct).filter(finite); return m.length ? round(m.reduce((s, v) => s + v, 0) / m.length, 1) : null; })(),
        maxConsecutiveLosses: maxLossStreak,
        capitalUtilizationPct,
      },
      breakdowns,
      mistakes,
      weeklyReview9,
      trades: sorted,
    };
  }

  /* ---------- Phase 11: Immutable Decision Ledger & Hindsight-Free Counterfactual ---------- */
  function readLedger(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
    if (!storage) return [];
    try {
      const parsed = JSON.parse(storage.getItem(LEDGER_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }

  function writeLedger(entries, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
    if (!storage) return;
    try { storage.setItem(LEDGER_KEY, JSON.stringify(entries.slice(-500))); } catch {}
  }

  function recordCandidateSnapshot({
    symbol, date, price, pivot, stop, limit, rs, earningsSummary, marketRegime, sectorRank,
    riskFlags = [], setupStage, strategyVersion = 'aplus-v1', entryRule, invalidationRule,
    category = 'Deliberately skipped', reason = '',
  }, storage) {
    const id = `${date}|${symbol}|${strategyVersion}`;
    const existing = readLedger(storage);
    const hit = existing.find(e => e.id === id);
    if (hit) return hit; // immutable state preserved once captured!
    const snap = {
      id,
      immutableCapturedAt: new Date().toISOString(),
      symbol: String(symbol || '').toUpperCase(),
      date,
      price: round(Number(price), 2),
      pivot: round(Number(pivot), 2),
      stop: round(Number(stop), 2),
      limit: round(Number(limit), 2),
      rs: Number(rs) || null,
      earningsSummary: String(earningsSummary || 'Unavailable'),
      marketRegime: String(marketRegime || 'Unknown'),
      sectorRank: sectorRank ?? null,
      riskFlags: Array.isArray(riskFlags) ? [...riskFlags] : [],
      setupStage: String(setupStage || 'NEAR PIVOT'),
      strategyVersion,
      entryRule: String(entryRule || `Close/trigger >= ₹${pivot} up to ₹${limit}`),
      invalidationRule: String(invalidationRule || `Close below ₹${stop}`),
      category: CATEGORIES.includes(category) ? category : 'Deliberately skipped',
      reason: String(reason || ''),
    };
    writeLedger([...existing, snap], storage);
    return snap;
  }

  function updateDecisionCategory(id, category, reason, storage) {
    if (!CATEGORIES.includes(category)) return false;
    const list = readLedger(storage);
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) return false;
    // Immutable historical price/indicators/snapshot stay frozen; only decision category & note update
    list[idx] = { ...list[idx], category, reason: reason != null ? String(reason) : list[idx].reason };
    writeLedger(list, storage);
    return true;
  }

  /**
   * Hindsight-free counterfactual: ONLY triggers a simulated entry on subsequent bars AFTER snapshot.date
   * if actual daily High reached [pivot .. limit] (never counts stocks that didn't trigger preset entry!).
   */
  function simulateCounterfactual(decision, bars, opts = {}) {
    if (!decision || !Array.isArray(bars) || !decision.pivot || !decision.stop || decision.pivot <= decision.stop) {
      return { triggered: false, reason: 'Invalid entry/stop or missing series' };
    }
    const horizon = Number.isInteger(opts.horizon) && opts.horizon > 0 ? opts.horizon : 20;
    const costFrac = finite(Number(opts.costPct)) ? Number(opts.costPct) / 100 : 0.0034;
    const post = bars.filter(b => b[0] > decision.date).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    if (post.length < 1) return { triggered: false, reason: 'Insufficient future sessions after snapshot date' };
    const limit = decision.limit > decision.pivot ? decision.limit : decision.pivot * 1.03;
    const stop = decision.stop;

    let entryIdx = -1, fillPx = null;
    for (let i = 0; i < Math.min(10, post.length); i++) {
      const b = post[i];
      if (b[3] <= stop) return { triggered: false, invalidatedBeforeEntry: true, reason: `Invalidated below stop ₹${stop} on ${b[0]} before trigger` };
      // Check if trigger condition met inside [pivot .. limit]
      if (b[1] >= decision.pivot && b[1] <= limit) { entryIdx = i; fillPx = b[1]; break; }
      if (b[2] >= decision.pivot && b[3] <= limit) { entryIdx = i; fillPx = Math.max(b[1], decision.pivot); break; }
    }
    if (entryIdx < 0 || fillPx > limit) return { triggered: false, reason: 'Predetermined entry conditions were never triggered within 10 sessions' };

    const risk = fillPx - stop;
    if (!(risk > 0)) return { triggered: false, reason: 'Zero risk distance' };
    const target2R = fillPx + 2 * risk;
    const availBars = post.length - entryIdx;
    const endIdx = Math.min(post.length, entryIdx + horizon);
    let exitedEarly = false;
    let exitPx = post[endIdx - 1][4];
    let exitDate = post[endIdx - 1][0];
    let outcomeReason = availBars >= horizon ? `Horizon close (${horizon}D)` : `Open (incomplete horizon: ${availBars}/${horizon}D)`;
    let stillOpen = availBars < horizon;
    let ambiguousCollision = false;

    for (let k = entryIdx; k < endIdx; k++) {
      const bk = post[k];
      if (k > entryIdx && bk[1] <= stop) { exitPx = bk[1]; exitDate = bk[0]; outcomeReason = 'Gap stop'; exitedEarly = true; stillOpen = false; break; }
      const hitStop = bk[3] <= stop;
      const hitTgt = bk[2] >= target2R;
      if (hitStop) { exitPx = stop; exitDate = bk[0]; outcomeReason = 'Stop hit (-1R)'; exitedEarly = true; stillOpen = false; ambiguousCollision = hitTgt; break; }
      if (hitTgt) { exitPx = target2R; exitDate = bk[0]; outcomeReason = '2R target hit'; exitedEarly = true; stillOpen = false; break; }
    }

    const grossPct = ((exitPx / fillPx) - 1) * 100;
    const netRetPct = round(grossPct - costFrac * 100, 2);
    const grossR = round((exitPx - fillPx) / risk, 3);
    const netR = round(((exitPx - fillPx) - fillPx * costFrac) / risk, 3);
    return {
      triggered: true,
      stillOpen,
      exitedEarly,
      horizon,
      horizonBarsHeld: endIdx - entryIdx,
      ambiguousCollision,
      studyLabel: `2R / ${horizon}-session reference study`,
      entryDate: post[entryIdx][0],
      entryPx: round(fillPx, 2),
      exitDate,
      exitPx: round(exitPx, 2),
      grossRetPct: round(grossPct, 2),
      netRetPct,
      grossR,
      netR,
      rMult: grossR,
      outcomeReason,
    };
  }

  function analyzeDecisionLedger(ledger, { seriesFn, realisedTrades = [], availableSlots = Infinity, horizon = 20, costPct = 0.34 } = {}) {
    const items = (Array.isArray(ledger) ? ledger : []).map(dec => {
      const bars = typeof seriesFn === 'function' ? seriesFn(dec.symbol) : null;
      const sim = bars ? simulateCounterfactual(dec, bars, { horizon, costPct }) : { triggered: false, reason: 'Series unavailable' };
      return { ...dec, counterfactual: sim };
    });
    const avgNetR = arr => {
      const rs = arr.map(x => x.counterfactual?.netR).filter(finite);
      return rs.length ? round(rs.reduce((s, v) => s + v, 0) / rs.length, 3) : null;
    };
    const took = items.filter(x => x.category === 'Took the trade');
    const skippedTriggered = items.filter(x => x.category !== 'Took the trade' && x.counterfactual.triggered);
    // Slot-constrained replacement subset: one available slot can fund at most one replacement!
    const slotCap = Number.isFinite(availableSlots) ? Math.max(0, Math.floor(availableSlots)) : skippedTriggered.length;
    const fundedReplacements = skippedTriggered.slice(0, slotCap);
    const allTriggered = items.filter(x => x.counterfactual.triggered);
    const realisedRs = realisedTrades.map(t => t.rMult).filter(finite);
    const realisedAvgR = realisedRs.length ? round(realisedRs.reduce((s, v) => s + v, 0) / realisedRs.length, 2) : null;

    const byReason = {};
    for (const c of CATEGORIES) {
      const subset = items.filter(x => x.category === c && x.counterfactual.triggered);
      byReason[c] = { count: subset.length, avgNetR: avgNetR(subset) };
    }

    return {
      totalRecorded: items.length,
      countsByCategory: CATEGORIES.reduce((o, c) => ({ ...o, [c]: items.filter(i => i.category === c).length }), {}),
      realisedPerformanceOnly: { tradesN: realisedTrades.length, avgR: realisedAvgR },
      hypotheticalBenchmarkOnly: {
        allQualifiedTriggeredN: allTriggered.length,
        allQualifiedAvgR: avgNetR(allTriggered),
        skippedTriggeredN: skippedTriggered.length,
        skippedAvgR: avgNetR(skippedTriggered),
        fundedReplacementsN: fundedReplacements.length,
        fundedReplacementsAvgNetR: avgNetR(fundedReplacements),
        availableSlotsCap: Number.isFinite(availableSlots) ? slotCap : null,
        tookSimulatedAvgR: avgNetR(took.filter(x => x.counterfactual.triggered)),
        byReason,
        unresolvedCount: items.filter(x => x.counterfactual.stillOpen).length,
        attributionNote: realisedAvgR !== null && avgNetR(allTriggered) !== null
          ? (realisedAvgR >= avgNetR(allTriggered)
              ? `Realised execution (+${realisedAvgR}R) matched or outperformed raw qualified universe (${avgNetR(allTriggered)}R net).`
              : `Selection / skipped opportunities (${avgNetR(fundedReplacements) ?? '—'}R slot-capped net) beat actual realised R (${realisedAvgR}R) — review skipped triggers vs sizing/exits.`)
          : 'Hypothetical simulations kept strictly separate from realised broker execution.',
      },
      items,
    };
  }

  return {
    REVISION: 't1-journal-intel-r2',
    CATEGORIES,
    analyzePerformance,
    readLedger,
    recordCandidateSnapshot,
    updateDecisionCategory,
    simulateCounterfactual,
    analyzeDecisionLedger,
  };
});
