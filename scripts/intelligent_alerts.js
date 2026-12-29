/* Breakout Charts T1 — Intelligent 19-Category Alert System (BCIntelAlerts)
 * Evaluates all 19 Phase 13 alert categories across holdings, saved trade plans, watchlist, and active universe.
 * Every alert states: What changed, When, Why it matters, Supporting data, Price level, Data freshness/delay/EOD status,
 * and Invalidation condition. Deduplicates per session + priority-sorts (Holdings/Plans first).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCIntelAlerts = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  const CATEGORIES = [
    'Entering A+ Watchlist',
    'Relative Strength Crossing Threshold',
    'Relative Strength Making New High',
    'Price Approaching Pivot',
    'Confirmed End-of-Day Breakout',
    'Breakout Retest Holding',
    'Unusual Volume',
    'Volume Dry-Up',
    'Earnings Acceleration',
    'Results Announcement',
    'Promoter Pledge Increase',
    'Institutional Accumulation',
    'Material Corporate Announcement',
    'Sector Leadership Change',
    'Market Deterioration',
    'Stop-Loss Breach',
    'Portfolio Risk Limit Exceeded',
    'Position Excessively Extended',
    'Distribution or Exit Warning',
  ];

  function evaluateSystem({
    snap,
    portfolio = {},
    plans = [],
    aplusRows = [],
    earningsMap = new Map(),
    instMap = new Map(),
    events = [],
    sectors = [],
    regime = null,
    heatLimitPct = 6,
    nowIso = null,
  } = {}) {
    const rawAlerts = [];
    const seen = new Set();
    const session = snap?.latest || nowIso || new Date().toISOString().slice(0, 10);
    const heldSyms = new Set((portfolio?.positions || []).map(p => String(p.symbol || '').toUpperCase()));
    const planSyms = new Set((plans || []).filter(p => !p.pass).map(p => String(p.symbol || '').toUpperCase()));
    const watchSyms = snap?.watchlist instanceof Set ? snap.watchlist : new Set();

    const prioOf = sym => (heldSyms.has(sym) || planSyms.has(sym)) ? 1 : watchSyms.has(sym) ? 2 : 3;
    const prioLabel = p => p === 1 ? 'P1 HOLDING / PLAN' : p === 2 ? 'P2 WATCHLIST' : 'P3 UNIVERSE';
    const freshnessTxt = snap?.isDemo ? 'Sample data (not live)' : `Confirmed EOD close (${session})`;

    const add = ({ category, symbol, whatChanged, whenChanged, whyItMatters, supportingData, priceLevel, invalidation, delayMode }) => {
      const sym = symbol ? String(symbol).toUpperCase() : 'MARKET';
      const dedupeKey = `${session}|${sym}|${category}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const priority = symbol ? prioOf(sym) : 1;
      rawAlerts.push({
        dedupeKey,
        category,
        symbol: sym,
        priority,
        priorityLabel: symbol ? prioLabel(priority) : 'P1 PORTFOLIO / MARKET',
        whatChanged,
        whenChanged: whenChanged || session,
        whyItMatters,
        supportingData,
        priceLevel: finite(Number(priceLevel)) ? round(Number(priceLevel), 2) : null,
        dataFreshness: delayMode || freshnessTxt,
        invalidationCondition: invalidation,
        sessionNotice: 'Browser-evaluated on loaded/synced sessions; background monitoring does not continue when tab/companion service is closed.',
      });
    };

    // Market / Portfolio-level alerts (15, 17, 14)
    if (regime && (/Weak|Deteriorating|High risk/i.test(regime.classification || regime.adaptiveState || regime.label || ''))) {
      add({
        category: 'Market Deterioration',
        whatChanged: `Regime classified as ${regime.classification || regime.adaptiveState || regime.label}`,
        whyItMatters: 'Breakout failure rates rise sharply when breadth and follow-through deteriorate.',
        supportingData: (regime.reasons || []).slice(0, 2).join(' · ') || regime.guidance || 'Reduced market exposure posture',
        invalidation: 'Breadth % > 20D reclaiming 50%+ and 5D breakout hold stabilizing above 50%.',
      });
    }

    const totalOpenRiskRs = (portfolio?.positions || []).reduce((s, p) => {
      const ltp = snap?.metricsMap?.get(p.symbol)?.close ?? p.entry;
      return s + (p.stop > 0 && ltp > p.stop ? (ltp - p.stop) * p.qty : 0);
    }, 0);
    const cap = Number(portfolio?.capital || 0);
    if (cap > 0 && (totalOpenRiskRs / cap) * 100 > heatLimitPct) {
      const heat = round((totalOpenRiskRs / cap) * 100, 2);
      add({
        category: 'Portfolio Risk Limit Exceeded',
        whatChanged: `Open portfolio heat reached ${heat}% (> ${heatLimitPct}% limit)`,
        whyItMatters: 'Simultaneous stop-outs exceed configured drawdown tolerance.',
        supportingData: `₹${Math.round(totalOpenRiskRs).toLocaleString('en-IN')} at risk on ₹${Math.round(cap).toLocaleString('en-IN')} capital`,
        invalidation: 'Trim weakest exposure or trail stops to cut open heat below budget.',
      });
    }

    for (const sc of Array.isArray(sectors) ? sectors : []) {
      if ((sc.move1w ?? sc.rank_change_1w) >= 4 || sc.phase6State === 'Emerging industries') {
        add({
          category: 'Sector Leadership Change',
          symbol: sc.leaders?.[0]?.symbol || sc.estLeader?.symbol || 'MARKET',
          whatChanged: `Industry "${sc.name}" advancing in rotation (${sc.phase6State || sc.quadrant})`,
          whyItMatters: 'Leading breakouts statistically concentrate inside strengthening industries.',
          supportingData: `1W rank Δ: ${sc.move1w ?? sc.rank_change_1w ?? '—'} · 21D ${round(sc.r21, 1)}% · RS≥80 ${round(sc.pctRs80, 0) ?? '—'}%`,
          invalidation: 'Industry falls below median RS and <40% above 50 DMA.',
        });
        if (rawAlerts.filter(a => a.category === 'Sector Leadership Change').length >= 3) break;
      }
    }

    // Holdings stop breach & excessive extension (16, 18)
    for (const pos of portfolio?.positions || []) {
      const m = snap?.metricsMap?.get(pos.symbol);
      if (!m || !finite(m.close)) continue;
      if (pos.stop > 0 && m.close <= pos.stop) {
        add({
          category: 'Stop-Loss Breach',
          symbol: pos.symbol,
          whatChanged: `Close ₹${round(m.close, 2)} breached defined stop ₹${pos.stop}`,
          whyItMatters: 'Trade invalidation level violated — protect capital immediately.',
          supportingData: `Entry ₹${pos.entry} · Qty ${pos.qty}`,
          priceLevel: pos.stop,
          invalidation: 'Closing recovery above pivot only applies after stop re-evaluation.',
        });
      }
      if (finite(m.s50) && m.s50 > 0 && ((m.close / m.s50) - 1) * 100 >= 22) {
        add({
          category: 'Position Excessively Extended',
          symbol: pos.symbol,
          whatChanged: `${pos.symbol} extended +${round(((m.close / m.s50) - 1) * 100, 1)}% above 50 DMA`,
          whyItMatters: 'Vertical moves far above moving averages face sharp mean-reversion pullbacks.',
          supportingData: `Close ₹${round(m.close, 2)} vs 50D ₹${round(m.s50, 2)}`,
          priceLevel: m.close,
          invalidation: 'Constructive tight pause allows 20 DMA / 50 DMA to catch up.',
        });
      }
    }

    // A+ Evaluated Candidates / Watchlist / Universe (Categories 1..13, 19)
    const aplusBySym = new Map((aplusRows || []).map(r => [r.symbol, r]));
    for (const m of (snap?.active || [])) {
      if (m.excluded || m.stale) continue;
      const sym = m.symbol;
      const isFocus = prioOf(sym) <= 2 || aplusBySym.has(sym);
      if (!isFocus) continue;
      const ap = aplusBySym.get(sym);
      const bars = snap?.series?.(sym) || [];
      const ea = earningsMap.get(sym);
      const inst = instMap.get(sym);

      if (ap && ap.aplusEligible && ap.score >= 70) {
        add({
          category: 'Entering A+ Watchlist',
          symbol: sym,
          whatChanged: `Qualified A+ Setup (${ap.base?.pattern || 'Base'} · Score ${ap.score}/100, ${ap.stage})`,
          whyItMatters: 'Combines RS leadership, clean structure, fundamental health, and controlled stop risk.',
          supportingData: `RS ${m.rs} · Pivot ₹${ap.pivot} · Stop Risk ${ap.trueRiskPct}%`,
          priceLevel: ap.pivot,
          invalidation: `Close below invalidation ₹${ap.structuralLow} or score below eligibility.`,
        });
      }
      if (finite(m.rs) && m.rs >= 85 && finite(m.rsDelta21) && m.rsDelta21 >= 4) {
        add({
          category: 'Relative Strength Crossing Threshold',
          symbol: sym,
          whatChanged: `RS crossed ${m.rs} (+${round(m.rsDelta21, 1)} over 21D)`,
          whyItMatters: 'Rapid RS transition marks emerging leadership before headline consensus.',
          supportingData: `RS ${m.rs} · 21D Δ +${round(m.rsDelta21, 1)}`,
          priceLevel: m.close,
          invalidation: 'RS falling back below 75 or underperforming Nifty 500 on bounce.',
        });
      }
      if (ap?.rsNewHighBeforePrice) {
        add({
          category: 'Relative Strength Making New High',
          symbol: sym,
          whatChanged: 'RS line hit new high ahead of price breakout',
          whyItMatters: 'Often precedes decisive price breakouts from constructive consolidations.',
          supportingData: `Close ₹${round(m.close, 2)} · RS ${m.rs}`,
          priceLevel: ap.pivot,
          invalidation: 'RS line breaks down beneath 20-day range.',
        });
      }
      if (ap?.stage === 'CONFIRMED BREAKOUT' && m.close >= ap.pivot) {
        add({
          category: 'Confirmed End-of-Day Breakout',
          symbol: sym,
          whatChanged: `Closed at ₹${round(m.close, 2)} above pivot ₹${ap.pivot} (+${round(ap.volume?.rvol20, 2)}× vol)`,
          whyItMatters: 'Confirmed EOD close inside permitted entry zone with institutional-grade volume participation.',
          supportingData: `RVOL20 ${ap.volume?.rvol20}× · Risk ${ap.trueRiskPct}%`,
          priceLevel: ap.pivot,
          invalidation: `Closing below ₹${ap.structuralLow} or failed pivot hold.`,
        });
      } else if (ap?.stage === 'NEAR PIVOT') {
        add({
          category: 'Price Approaching Pivot',
          symbol: sym,
          whatChanged: `Within ${Math.abs(ap.base?.distanceToPivotPct || 0)}% below pivot ₹${ap.pivot}`,
          whyItMatters: 'Actionable breakout trigger can fire next session — prepare risk-budget plan.',
          supportingData: `Pattern: ${ap.base?.pattern || 'Tight Base'} · Stop Risk ${ap.trueRiskPct}%`,
          priceLevel: ap.pivot,
          invalidation: 'Rejection with heavy volume down into lower half of base.',
        });
      } else if (ap?.stage === 'RETEST') {
        add({
          category: 'Breakout Retest Holding',
          symbol: sym,
          whatChanged: `Constructively retesting pivot/MA support near ₹${ap.pivot}`,
          whyItMatters: 'Lower-risk second chance entry when breakout supply gets absorbed lightly.',
          supportingData: `Vol ${ap.volume?.classification || 'Light'}`,
          priceLevel: ap.pivot,
          invalidation: 'Close beneath breakout candle / pivot support on expanding volume.',
        });
      }
      if (finite(m.rvol) && m.rvol >= 2.2) {
        add({
          category: 'Unusual Volume',
          symbol: sym,
          whatChanged: `Session volume ${round(m.rvol, 2)}× prior 20D average`,
          whyItMatters: 'Abnormal turnover expansion signals large participation change — verify direction.',
          supportingData: `Day move ${m.change >= 0 ? '+' : ''}${round(m.change, 2)}% · Close ₹${round(m.close, 2)}`,
          priceLevel: m.close,
          invalidation: 'Immediate high-volume reversal closing near day lows.',
        });
      }
      if ((finite(ap?.volume?.volDryUpRatio) && ap.volume.volDryUpRatio <= 0.6) || (finite(m.rvol) && m.rvol <= 0.5 && finite(m.s50) && m.close > m.s50)) {
        add({
          category: 'Volume Dry-Up',
          symbol: sym,
          whatChanged: `Volume contracted sharply (${ap?.volume?.volDryUpRatio != null ? Math.round(ap.volume.volDryUpRatio * 100) + '% of 50D' : 'low RVOL'}, RVOL ${round(m.rvol, 2)}×)`,
          whyItMatters: 'Selling pressure exhausted inside base ahead of potential pivot expansion.',
          supportingData: `Above 50 DMA · ATR compression`,
          priceLevel: ap?.pivot || m.close,
          invalidation: 'High-volume distribution break below base floor.',
        });
      }
      if (ap?.volume?.classification === 'Distribution' && (prioOf(sym) === 1 || (bars.length && m.change < -2))) {
        add({
          category: 'Distribution or Exit Warning',
          symbol: sym,
          whatChanged: `Elevated distribution days (${ap.volume.distDays20}) & negative up/down volume (${ap.volume.udvr20}×)`,
          whyItMatters: 'Sustained selling on heavier volume warns of institutional supply.',
          supportingData: `Dist days ${ap.volume.distDays20} · Up/Dn Vol ${ap.volume.udvr20}×`,
          priceLevel: m.s50 || m.close,
          invalidation: 'High-volume accumulation recovery reclaiming key MAs.',
        });
      }
      if (ea?.acceleration?.epsAccelerating && ea.highSeverityCount === 0) {
        add({
          category: 'Earnings Acceleration',
          symbol: sym,
          whatChanged: `Sales YoY ${ea.growth.revYoy ?? '—'}% / EPS YoY ${ea.growth.epsYoy ?? '—'}% accelerating (${ea.latestQuarter})`,
          whyItMatters: 'Sequential fundamental acceleration attracts sustained institutional sponsorship.',
          supportingData: `OPM ${ea.growth.opm ?? '—'}% · Quality: ${ea.qualityStatus}`,
          priceLevel: m.close,
          invalidation: 'High-severity margin compression or working-capital buildup in next quarter.',
        });
      }
      if (inst && ['Verified institutional accumulation', 'Sustained accumulation'].includes(inst.classification)) {
        add({
          category: 'Institutional Accumulation',
          symbol: sym,
          whatChanged: `${inst.classification} (${inst.reportingPeriod || 'Deals'})`,
          whyItMatters: 'Backed by filed SHP ownership rises or netted non-flip bulk/block buying.',
          supportingData: inst.ownershipEvidence.slice(0, 2).join(' · '),
          priceLevel: m.close,
          invalidation: 'Subsequent filing reversal or heavy net directional distribution.',
        });
      }
      if (inst?.pledgePct >= 15) {
        add({
          category: 'Promoter Pledge Increase',
          symbol: sym,
          whatChanged: `Promoter share pledge at ${inst.pledgePct}%`,
          whyItMatters: 'High pledged equity increases forced-selling risk during market volatility.',
          supportingData: `Pledge ${inst.pledgePct}% (Threshold >= 15%)`,
          priceLevel: m.close,
          invalidation: 'Verified pledge release below 10%.',
        });
      }
    }

    // Events-driven Results & Material Announcements (Categories 10 & 13)
    for (const ev of Array.isArray(events) ? events : []) {
      const sym = String(ev.symbol || '').toUpperCase();
      if (!sym || prioOf(sym) > 2) continue;
      const txt = `${ev.title || ''} ${ev.desc || ''} ${ev.summary || ''}`;
      if (/result|financial statement|quarterly/i.test(txt)) {
        add({
          category: 'Results Announcement',
          symbol: sym,
          whatChanged: `Results filing / scheduled announcement (${ev.date || 'Recent'})`,
          whenChanged: ev.date || session,
          whyItMatters: 'Avoid holding unhedged breakouts blindly into results gap risk; evaluate post-results reaction.',
          supportingData: String(ev.summary || ev.desc || txt).slice(0, 110),
          invalidation: 'Results digested calmly above post-results drift support.',
        });
      } else if (/order|capex|expansion|acqui|auditor|resign|regulat/i.test(txt)) {
        add({
          category: 'Material Corporate Announcement',
          symbol: sym,
          whatChanged: String(ev.title || ev.desc || 'Material exchange filing').slice(0, 75),
          whenChanged: ev.date || session,
          whyItMatters: 'Material business catalysts or governance events drive re-rating or sharp drawdowns.',
          supportingData: String(ev.summary || ev.desc || '').slice(0, 110),
          invalidation: 'Verify exchange attachment details directly before acting.',
        });
      }
    }

    rawAlerts.sort((a, b) => a.priority - b.priority || b.whenChanged.localeCompare(a.whenChanged) || a.symbol.localeCompare(b.symbol));
    return {
      schema: 't1-intel-alerts-v1',
      total: rawAlerts.length,
      p1Count: rawAlerts.filter(a => a.priority === 1).length,
      p2Count: rawAlerts.filter(a => a.priority === 2).length,
      categoriesCovered: new Set(rawAlerts.map(a => a.category)).size,
      alerts: rawAlerts,
    };
  }

  return {
    REVISION: 't1-intel-alerts-r1',
    CATEGORIES,
    evaluateSystem,
  };
});
