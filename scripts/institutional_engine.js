/* Breakout Charts T1 — Institutional Accumulation Intelligence Engine (BCInstitutional)
 * Unifies quarterly SHP filings (FII/DII/Promoter/MF disclosure), deduplicated & same-day-flip-netted
 * NSE/BSE bulk & block deals, repeated disclosed buyer persistence, insider/SAST disclosures, and separated
 * technical price/volume signals from BCAplus.
 * Strictly separates ownership filings from price/volume inference and never presents quarterly SHP as real-time.
 */
(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports ? require('./data_health_engine.js') : root.BCDataHealth
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCInstitutional = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (DH) {
  'use strict';

  const finite = Number.isFinite;
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  function normClient(name) {
    return String(name || '')
      .toUpperCase()
      .replace(/[.,()'"/-]+/g, ' ')
      .replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|INC|CORP|CO)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanDealRow(row) {
    if (!row || typeof row !== 'object') return null;
    const date = String(row.date || '').trim();
    const symbol = String(row.symbol || '').trim().toUpperCase();
    const investor = String(row.investor || '').trim();
    const side = String(row.side || '').trim().toLowerCase();
    const valueCr = Number(row.valueCr);
    const exchange = String(row.exchange || 'NSE').trim().toUpperCase();
    const dealType = String(row.dealType || row.deal_type || 'Bulk').trim();
    const quantity = Number(row.quantity);
    const price = Number(row.price);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !symbol || !investor || (side !== 'buy' && side !== 'sell') || !finite(valueCr) || valueCr <= 0) {
      return null;
    }
    return {
      date,
      symbol,
      name: String(row.name || symbol),
      investor,
      normInvestor: normClient(investor),
      classification: String(row.classification || 'Disclosed client'),
      dealType: /block/i.test(dealType) ? 'Block' : 'Bulk',
      side,
      valueCr: Math.round(valueCr * 1000) / 1000,
      exchange,
      quantity: finite(quantity) && quantity > 0 ? Math.round(quantity) : null,
      price: finite(price) && price > 0 ? round(price, 2) : null,
    };
  }

  /**
   * Deduplicate exact or mirrored records across overlapping feeds (NSE/BSE archives + live overlay).
   * Preserves genuine separate tranches (different investors or quantities).
   */
  function deduplicateDeals(rawRows) {
    const cleaned = (Array.isArray(rawRows) ? rawRows : []).map(cleanDealRow).filter(Boolean);
    const seen = new Set();
    const deduped = [];
    let mirroredRemoved = 0;

    for (const r of cleaned) {
      const qtyKey = r.quantity || Math.round(r.valueCr * 100);
      const exactKey = `${r.date}|${r.symbol}|${r.normInvestor}|${r.side}|${qtyKey}`;
      // Also catch cross-exchange mirrored block/bulk uploads within 2% value tolerance on identical date+sym+client+side
      const crossExKey = `${r.date}|${r.symbol}|${r.normInvestor}|${r.side}|${Math.round(r.valueCr * 10)}`;
      if (seen.has(exactKey) || seen.has(crossExKey)) {
        mirroredRemoved++;
        continue;
      }
      seen.add(exactKey);
      seen.add(crossExKey);
      deduped.push(r);
    }
    return { rows: deduped, mirroredRemoved, rawCount: cleaned.length };
  }

  function cutoffDate(days, refIso) {
    const baseMs = refIso && /^\d{4}-\d{2}-\d{2}$/.test(refIso) ? Date.parse(refIso + 'T00:00:00Z') : Date.now();
    return new Date(baseMs - days * 86400000).toISOString().slice(0, 10);
  }

  /**
   * Compute net directional bulk/block deal flow by removing same-day trading flips
   * (client buying and selling the same symbol on the same date nets down to directional remainder).
   */
  function computeNetDirectionalDeals(rawRows, { windowDays = 90, refDate } = {}) {
    const { rows, mirroredRemoved } = deduplicateDeals(rawRows);
    const allDates = rows.map(r => r.date).sort();
    const latestDealDate = refDate || allDates.at(-1) || '';
    const minDate = windowDays > 0 && latestDealDate ? cutoffDate(windowDays, latestDealDate) : '1900-01-01';
    const scoped = rows.filter(r => r.date >= minDate);

    // Group by symbol|date|normInvestor to net same-day flips cleanly
    const dayClientGroups = new Map();
    for (const r of scoped) {
      const k = `${r.symbol}|${r.date}|${r.normInvestor}`;
      let g = dayClientGroups.get(k);
      if (!g) {
        g = { symbol: r.symbol, date: r.date, investor: r.investor, normInvestor: r.normInvestor, buyBulk: 0, sellBulk: 0, buyBlock: 0, sellBlock: 0, rows: [] };
        dayClientGroups.set(k, g);
      }
      if (r.dealType === 'Block') {
        if (r.side === 'buy') g.buyBlock += r.valueCr; else g.sellBlock += r.valueCr;
      } else {
        if (r.side === 'buy') g.buyBulk += r.valueCr; else g.sellBulk += r.valueCr;
      }
      g.rows.push(r);
    }

    const bySymbol = new Map();
    const ensureSym = sym => {
      if (!bySymbol.has(sym)) {
        bySymbol.set(sym, {
          symbol: sym,
          bulkBuyCr: 0,
          bulkSellCr: 0,
          bulkNetCr: 0,
          blockBuyCr: 0,
          blockSellCr: 0,
          blockNetCr: 0,
          netDirectionalCr: 0,
          sameDayFlipVolumeCr: 0,
          sameDayFlipPairs: 0,
          directionalBuyDays: 0,
          directionalSellDays: 0,
          repeatedBuyers: [],
          insiderTrades: [],
          lastDealDate: '',
          buyersByClient: new Map(),
        });
      }
      return bySymbol.get(sym);
    };

    for (const g of dayClientGroups.values()) {
      const entry = ensureSym(g.symbol);
      const totBuy = g.buyBulk + g.buyBlock;
      const totSell = g.sellBulk + g.sellBlock;
      const matchedFlip = Math.min(totBuy, totSell);
      if (matchedFlip > 0) {
        entry.sameDayFlipVolumeCr += matchedFlip * 2;
        entry.sameDayFlipPairs++;
      }
      const netDay = totBuy - totSell;
      if (Math.abs(netDay) > 0.01) {
        // Allocate net directional value proportionally to bulk vs block on dominant side
        if (netDay > 0) {
          const shareBlock = totBuy > 0 ? g.buyBlock / totBuy : 0;
          entry.blockBuyCr += netDay * shareBlock;
          entry.bulkBuyCr += netDay * (1 - shareBlock);
          entry.directionalBuyDays++;
          const prev = entry.buyersByClient.get(g.normInvestor) || { name: g.investor, days: new Set(), netCr: 0 };
          prev.days.add(g.date);
          prev.netCr += netDay;
          entry.buyersByClient.set(g.normInvestor, prev);
        } else {
          const absNet = Math.abs(netDay);
          const shareBlock = totSell > 0 ? g.sellBlock / totSell : 0;
          entry.blockSellCr += absNet * shareBlock;
          entry.bulkSellCr += absNet * (1 - shareBlock);
          entry.directionalSellDays++;
        }
      }
      if (g.date > entry.lastDealDate) entry.lastDealDate = g.date;
      if (/(promoter|director|insider|kmp|acquirer)/i.test(g.rows[0]?.classification || '')) {
        entry.insiderTrades.push({ date: g.date, investor: g.investor, netCr: round(netDay, 2), dealType: g.rows[0].dealType });
      }
    }

    for (const e of bySymbol.values()) {
      e.bulkBuyCr = round(e.bulkBuyCr, 2);
      e.bulkSellCr = round(e.bulkSellCr, 2);
      e.bulkNetCr = round(e.bulkBuyCr - e.bulkSellCr, 2);
      e.blockBuyCr = round(e.blockBuyCr, 2);
      e.blockSellCr = round(e.blockSellCr, 2);
      e.blockNetCr = round(e.blockBuyCr - e.blockSellCr, 2);
      e.netDirectionalCr = round(e.bulkNetCr + e.blockNetCr, 2);
      e.sameDayFlipVolumeCr = round(e.sameDayFlipVolumeCr, 2);
      e.repeatedBuyers = [...e.buyersByClient.values()]
        .filter(b => b.days.size >= 2)
        .sort((a, b) => b.netCr - a.netCr)
        .map(b => ({ investor: b.name, buyDays: b.days.size, netCr: round(b.netCr, 2) }));
      delete e.buyersByClient;
    }

    return { latestDealDate, mirroredRemoved, rowsScanned: rows.length, bySymbol };
  }

  function extractInsiderFilings(sym, events) {
    const out = [];
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev || String(ev.symbol || '').toUpperCase() !== sym) continue;
      const subj = `${ev.desc || ''} ${ev.sm_text || ''} ${ev.attchmntText || ''}`;
      if (/\b(SAST|PIT|Reg(?:ulation)?\s*29|Reg(?:ulation)?\s*7|Insider|Promoter\s+Acqui|Creeping\s+Acqui)\b/i.test(subj)) {
        out.push({
          date: ev.dt || ev.sort_date || ev.an_dt || '',
          headline: String(ev.desc || ev.sm_text || 'Insider/SAST filing').slice(0, 120),
          url: ev.attchmntFile || '',
        });
      }
    }
    return out.slice(0, 6);
  }

  /**
   * Unified symbol-level Institutional Accumulation Intelligence (Phase 3).
   * Explicitly separates Ownership Filings / Deals from Price/Volume Technical Signals.
   */
  function analyzeSymbol(sym, { mc, liveFundamentals, dealsMap, events, stockMeta, techVol, ea } = {}) {
    const hRaw = liveFundamentals?.h?.[sym] || mc?.h?.[sym] || [];
    const h = [...(Array.isArray(hRaw) ? hRaw : [])].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    const pledgeArr = liveFundamentals?.pledge?.[sym] || mc?.pledge?.[sym] || null;
    const latestRow = h[0] || null;
    const prevRow = h[1] || null;
    const prev2Row = h[2] || null;

    const n = v => { const x = Number(v); return finite(x) ? x : null; };
    const prom = n(latestRow?.[1]), fii = n(latestRow?.[2]), dii = n(latestRow?.[3]), mf = n(latestRow?.[5]);
    const pProm = n(prevRow?.[1]), pFii = n(prevRow?.[2]), pDii = n(prevRow?.[3]), pMf = n(prevRow?.[5]);
    const p2Fii = n(prev2Row?.[2]), p2Dii = n(prev2Row?.[3]);

    const fiiDelta1Q = fii !== null && pFii !== null ? round(fii - pFii, 2) : null;
    const diiDelta1Q = dii !== null && pDii !== null ? round(dii - pDii, 2) : null;
    const mfDelta1Q = mf !== null && pMf !== null ? round(mf - pMf, 2) : null;
    const promDelta1Q = prom !== null && pProm !== null ? round(prom - pProm, 2) : null;
    const combInstCurr = (fii !== null || dii !== null) ? round((fii || 0) + (dii || 0), 2) : null;
    const combInstPrev = (pFii !== null || pDii !== null) ? round((pFii || 0) + (pDii || 0), 2) : null;
    const combInstPrev2 = (p2Fii !== null || p2Dii !== null) ? round((p2Fii || 0) + (p2Dii || 0), 2) : null;

    const combInstDelta1Q = (combInstCurr !== null && combInstPrev !== null) ? round(combInstCurr - combInstPrev, 2) : null;
    const combInstDeltaPriorQ = (combInstPrev !== null && combInstPrev2 !== null) ? round(combInstPrev - combInstPrev2, 2) : null;
    const instAcceleration = (combInstDelta1Q !== null && combInstDeltaPriorQ !== null) ? round(combInstDelta1Q - combInstDeltaPriorQ, 2) : null;

    // Count consecutive quarters of net FII+DII accumulation (>= +0.05 pp per quarter)
    let consecutiveAccQ = 0;
    for (let i = 0; i + 1 < h.length; i++) {
      const c = (n(h[i]?.[2]) || 0) + (n(h[i]?.[3]) || 0);
      const prev = (n(h[i + 1]?.[2]) || 0) + (n(h[i + 1]?.[3]) || 0);
      if ((n(h[i]?.[2]) !== null || n(h[i]?.[3]) !== null) && (n(h[i + 1]?.[2]) !== null || n(h[i + 1]?.[3]) !== null) && (c - prev) >= 0.05) {
        consecutiveAccQ++;
      } else {
        break;
      }
    }

    const dealInfo = dealsMap instanceof Map ? dealsMap.get(sym) : (dealsMap?.[sym] || null);
    const insiderFilings = extractInsiderFilings(sym, events);
    const allInsider = [...(dealInfo?.insiderTrades || []), ...insiderFilings];

    const freshEntry = (combInstPrev !== null && combInstCurr !== null && combInstPrev <= 0.5 && combInstCurr >= 1.5) ||
      ((dealInfo?.repeatedBuyers?.length || 0) >= 1 && (dealInfo?.netDirectionalCr || 0) >= 10);
    const largeExit = (combInstDelta1Q !== null && combInstDelta1Q <= -1.5) ||
      (dealInfo?.netDirectionalCr != null && dealInfo.netDirectionalCr <= -25);

    const reportingPeriod = latestRow?.[0] || null;
    const filedDate = typeof latestRow?.[8] === 'string' && latestRow[8] ? latestRow[8] : (reportingPeriod ? 'Archive quarter-end disclosure' : null);

    // Ownership Evidence vs Technical Evidence (kept strictly separate!)
    const ownershipEvidence = [];
    if (combInstDelta1Q !== null) ownershipEvidence.push(`Filed SHP (${reportingPeriod}, ${filedDate}): FII+DII ${combInstDelta1Q >= 0 ? '+' : ''}${combInstDelta1Q} pp (${consecutiveAccQ}Q streak)`);
    if (fiiDelta1Q !== null) ownershipEvidence.push(`FII ${fii}% (${fiiDelta1Q >= 0 ? '+' : ''}${fiiDelta1Q} pp) · DII ${dii ?? '—'}% (${diiDelta1Q != null ? (diiDelta1Q >= 0 ? '+' : '') + diiDelta1Q : '—'} pp)`);
    if (mfDelta1Q !== null) ownershipEvidence.push(`Mutual Fund ${mf}% (${mfDelta1Q >= 0 ? '+' : ''}${mfDelta1Q} pp)`);
    if (instAcceleration !== null && instAcceleration >= 0.25 && combInstDelta1Q > 0) ownershipEvidence.push(`Institutional buying accelerating (+${instAcceleration} pp QoQ speed-up)`);
    if (freshEntry) ownershipEvidence.push('Fresh institutional entry / repeated buyer accumulation detected');
    if (dealInfo && Math.abs(dealInfo.netDirectionalCr) > 0.5) {
      ownershipEvidence.push(`90D net directional bulk/block: ${dealInfo.netDirectionalCr >= 0 ? '+' : ''}₹${dealInfo.netDirectionalCr} Cr (${dealInfo.sameDayFlipPairs} day-flip(s) removed)`);
    }
    if (allInsider.length) ownershipEvidence.push(`${allInsider.length} insider / SAST / promoter disclosure(s)`);
    if (largeExit) ownershipEvidence.push('Large institutional / deal exit warning');

    const techAccumEvidence = [];
    if (techVol) {
      techAccumEvidence.push(`Footprint only (not verified inst): ${techVol.classification}`);
      if (finite(techVol.udvr20)) techAccumEvidence.push(`Up/Down Vol ${techVol.udvr20}× · Accum/Dist ${techVol.accumDays20 ?? 0}/${techVol.distDays20 ?? 0}`);
      if (techVol.pocketPivot) techAccumEvidence.push('Pocket pivot detected');
      if (finite(techVol.deliveryPct)) techAccumEvidence.push(`NSE delivery ${techVol.deliveryPct}%`);
    }

    // 6-class Phase 3 Classification (NEVER from price/vol alone if SHP contradicts or is Verified!)
    let classification = 'Insufficient information';
    const hasShp = combInstDelta1Q !== null;
    const hasDeal = !!dealInfo && (Math.abs(dealInfo.netDirectionalCr) >= 1 || dealInfo.repeatedBuyers?.length > 0);
    const techPositive = techVol && ['Potential accumulation', 'Breakout participation'].includes(techVol.classification);
    const techDist = techVol && techVol.classification === 'Distribution';
    const conflictSplit = (fiiDelta1Q !== null && diiDelta1Q !== null) && ((fiiDelta1Q >= 0.5 && diiDelta1Q <= -0.5) || (fiiDelta1Q <= -0.5 && diiDelta1Q >= 0.5));

    if (!hasShp && !hasDeal && !techVol) {
      classification = 'Insufficient information';
    } else if (largeExit || (hasShp && combInstDelta1Q <= -1.0 && (!dealInfo || dealInfo.netDirectionalCr <= 5)) || (techDist && (!hasShp || combInstDelta1Q < 0))) {
      classification = 'Distribution risk';
    } else if (hasShp && consecutiveAccQ >= 2 && combInstDelta1Q >= 0.4 && (!dealInfo || dealInfo.netDirectionalCr >= -2) && !conflictSplit) {
      classification = 'Sustained accumulation';
    } else if ((hasShp && combInstDelta1Q >= 0.5 && !conflictSplit && (!dealInfo || dealInfo.netDirectionalCr >= -2)) ||
      ((dealInfo?.netDirectionalCr || 0) >= 10 && (!hasShp || combInstDelta1Q >= 0))) {
      classification = 'Verified institutional accumulation';
    } else if (conflictSplit || (hasShp && combInstDelta1Q > 0.3 && (techDist || (dealInfo?.netDirectionalCr || 0) <= -5))) {
      classification = 'Mixed institutional activity';
    } else if (techPositive || (hasShp && combInstDelta1Q >= 0.15) || (dealInfo?.repeatedBuyers?.length || 0) >= 1) {
      classification = 'Potential early accumulation';
    } else if (hasShp || techVol) {
      classification = 'Mixed institutional activity';
    }

    // Screener qualification: rising inst + improving RS + support + contracting selling vol + constructive earnings + limited extension
    const rs = Number(stockMeta?.rs);
    const rsDelta = Number(stockMeta?.rsDelta21);
    const close = Number(stockMeta?.close);
    const s50 = Number(stockMeta?.sma50 ?? stockMeta?.s50);
    const pivot = Number(stockMeta?.high20) || close;
    const extPivot = (finite(close) && finite(pivot) && pivot > 0) ? ((close / pivot) - 1) * 100 : null;
    const ext50 = (finite(close) && finite(s50) && s50 > 0) ? ((close / s50) - 1) * 100 : null;

    const instRising = (combInstDelta1Q !== null && combInstDelta1Q >= 0.25) || (dealInfo?.netDirectionalCr || 0) >= 5;
    const improvingRs = (finite(rsDelta) && rsDelta >= 2) || (finite(rs) && rs >= 75);
    const strongSupport = finite(close) && finite(s50) && close >= s50;
    const contractingSellVol = techVol ? ((finite(techVol.udvr20) && techVol.udvr20 >= 1.1) || (finite(techVol.volDryUpRatio) && techVol.volDryUpRatio <= 0.7) || (techVol.distDays20 ?? 9) <= 3) : false;
    const constructiveEarnings = ea ? ((finite(ea.growth?.revYoy) && ea.growth.revYoy >= 8) || (finite(ea.growth?.epsYoy) && ea.growth.epsYoy >= 10) || !!ea.acceleration?.earningsTurnaround) : false;
    const limitedExtension = (extPivot === null || extPivot <= 6) && (ext50 === null || ext50 <= 16);

    const qualifiesScreener = instRising && improvingRs && strongSupport && contractingSellVol && constructiveEarnings && limitedExtension && classification !== 'Distribution risk';

    return {
      symbol: sym,
      classification,
      reportingPeriod,
      filedDate,
      periodDisclosureNote: reportingPeriod
        ? `Quarterly SHP period: ${reportingPeriod} (Filed: ${filedDate}). Quarterly SHP is delayed disclosure, never real-time flow.`
        : 'No quarterly SHP filing available.',
      promPct: prom,
      promDelta1Q,
      fiiPct: fii,
      fiiDelta1Q,
      diiPct: dii,
      diiDelta1Q,
      mfPct: mf,
      mfDelta1Q,
      mfStatus: mf !== null ? 'Available' : 'Unavailable (MF split not separated in SHP summary)',
      combInstCurr,
      combInstDelta1Q,
      consecutiveAccQ,
      instAcceleration,
      freshEntry,
      largeExit,
      pledgePct: Array.isArray(pledgeArr) && finite(Number(pledgeArr[1])) ? round(Number(pledgeArr[1]), 2) : null,
      deals: dealInfo || { bulkNetCr: 0, blockNetCr: 0, netDirectionalCr: 0, sameDayFlipVolumeCr: 0, sameDayFlipPairs: 0, repeatedBuyers: [] },
      insiderFilings: allInsider,
      insiderStatus: allInsider.length ? `${allInsider.length} filing(s)/deal(s)` : 'Unavailable / none in recent announcement window',
      ownershipEvidence,
      techAccumEvidence,
      screener: {
        qualifies: qualifiesScreener,
        instRising,
        improvingRs,
        strongSupport,
        contractingSellVol,
        constructiveEarnings,
        limitedExtension,
      },
    };
  }

  function buildScreenerList(universe, ctx) {
    const dealsAgg = computeNetDirectionalDeals(ctx.deals || [], { windowDays: 90, refDate: ctx.latestDate });
    const rows = [];
    for (const st of Array.isArray(universe) ? universe : []) {
      const res = analyzeSymbol(st.symbol, {
        mc: ctx.mc,
        liveFundamentals: ctx.liveFundamentals,
        dealsMap: dealsAgg.bySymbol,
        events: ctx.events,
        stockMeta: st,
        techVol: ctx.volBySym?.get?.(st.symbol) || null,
        ea: ctx.eaBySym?.get?.(st.symbol) || null,
      });
      rows.push({ ...res, stock: st });
    }
    return {
      dealsSummary: dealsAgg,
      rows,
      qualified: rows.filter(r => r.screener.qualifies).sort((a, b) => (b.combInstDelta1Q || 0) - (a.combInstDelta1Q || 0) || (b.deals.netDirectionalCr || 0) - (a.deals.netDirectionalCr || 0)),
    };
  }

  return {
    REVISION: 't1-institutional-r1',
    normClient,
    deduplicateDeals,
    computeNetDirectionalDeals,
    analyzeSymbol,
    buildScreenerList,
  };
});
