/* T1 Zero-AI Situational Lab Brain (ALPHA Lab + Swing Lab Intelligence Fusion)
 * Dual-exported UMD module (window.BCLabBrain & module.exports) for deterministic Node unit testing.
 * Strictly zero AI/LLM, zero fabricated probabilities, zero real broker orders (paper/simulated execution only).
 * Fuses existing repo feeds & Phase 1-17 engines:
 *   - Market Weather: BCRegime + analogues_index.json + fii-dii-activity.json + BCLive (Nifty 500 / India VIX)
 *   - Theme Rotation: fpi-sectors.json (NSDL 24 fortnights) + groups.json (RRG/RS) + live-deals.json (BCInstitutional)
 *   - Stock Intelligence: deliv20/delta + BCEarnings + BCRedFlags + live-events results blackout + rule-based trap check
 *   - Auto-Trade Decisions: regime-aware exposure caps, slot/risk sizing, and transparent PASS/BLOCK reason codes
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BCLabBrain = api;
})(globalThis, function (root) {
  'use strict';

  const finite = v => v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v));
  const num = v => (finite(v) ? Number(v) : null);
  const round1 = v => (finite(v) ? Math.round(Number(v) * 10) / 10 : null);
  const round2 = v => (finite(v) ? Math.round(Number(v) * 100) / 100 : null);

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function fmtCr(v, signed = true) {
    if (!finite(v)) return '—';
    const n = Number(v);
    const sign = signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : (n < 0 ? '−' : '');
    return sign + '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }) + ' cr';
  }

  function fmtPx(v) {
    if (!finite(v)) return '—';
    return '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* Simple mapping from NSDL FPI sector strings to common T1 taxonomy keywords */
  const FPI_KEY_TOKENS = [
    [/financial|bank/i, /bank|financ|nbfc|insurance/i],
    [/information technology|\bit\b|software/i, /it|software|tech/i],
    [/oil|gas|fuel|energy/i, /oil|gas|energy|refin|petro/i],
    [/auto/i, /auto/i],
    [/health|pharma/i, /pharma|health|hospital|diag/i],
    [/capital goods|engineer/i, /capital|engineer|indus|defen|aerospace|electr/i],
    [/metal|mining/i, /metal|steel|min/i],
    [/fast moving|fmcg|consumer staples/i, /fmcg|staples|consumer/i],
    [/consumer durables|retail/i, /durable|retail|lifestyle|jewel|apparel/i],
    [/power|utilit/i, /power|utilit|renew/i],
    [/realty|real estate/i, /real|hous/i],
    [/telecom/i, /telecom/i],
    [/chemical/i, /chem|fert/i],
    [/construction|infra/i, /infra|constr|cement/i],
  ];

  function sectorMatches(a, b) {
    const sa = String(a || '').toLowerCase();
    const sb = String(b || '').toLowerCase();
    if (!sa || !sb) return false;
    if (sa === sb || sa.includes(sb) || sb.includes(sa)) return true;
    for (const [re1, re2] of FPI_KEY_TOKENS) {
      if ((re1.test(sa) && re2.test(sb)) || (re2.test(sa) && re1.test(sb))) return true;
    }
    return false;
  }

  /* ---------- Cached Live Feeds ---------- */
  const state = {
    loaded: false,
    loading: false,
    lastFetchMs: 0,
    fpiSectors: null,
    fiiDii: null,
    groups: null,
    analogues: null,
    taxonomy: null,
    deals: null,
    events: null,
    picks: null,
    liveFund: null,
    dealsAggCacheKey: '',
    dealsAgg: null,
  };

  function getDealsAgg(dealsRows, lookbackDays = 30, refDate = '') {
    const rows = Array.isArray(dealsRows) ? dealsRows : [];
    const Inst = root.BCInstitutional;
    if (!rows.length || !Inst?.computeNetDirectionalDeals) {
      return { bySymbol: new Map(), topBuys: [], topSells: [], mirroredRemoved: 0, latestDealDate: '' };
    }
    const agg = Inst.computeNetDirectionalDeals(rows, {
      windowDays: lookbackDays,
      refDate: refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate) ? refDate : undefined,
    });
    const allSyms = [...(agg.bySymbol?.values?.() || [])];
    const topBuys = allSyms
      .filter(x => x.netDirectionalCr > 0)
      .sort((a, b) => b.netDirectionalCr - a.netDirectionalCr)
      .slice(0, 8);
    const topSells = allSyms
      .filter(x => x.netDirectionalCr < 0)
      .sort((a, b) => a.netDirectionalCr - b.netDirectionalCr)
      .slice(0, 6);
    return {
      bySymbol: agg.bySymbol || new Map(),
      topBuys,
      topSells,
      mirroredRemoved: agg.mirroredRemoved || 0,
      latestDealDate: agg.latestDealDate || '',
    };
  }

  function resolveSector(sym, taxonomy) {
    const clean = String(sym || '').trim().toUpperCase();
    const map = taxonomy?.map;
    const secs = taxonomy?.sectors;
    if (map && clean && map[clean]) {
      const info = map[clean];
      if (Array.isArray(info) && Array.isArray(secs)) return secs[info[0]] || '';
      if (info?.sector) return String(info.sector);
    }
    try {
      const m = root.BC?.snapshot?.()?.metricsMap?.get?.(clean);
      return m?.sector || m?.industry || '';
    } catch {
      return '';
    }
  }

  function eventsForSymbol(sym, events) {
    const clean = String(sym || '').trim().toUpperCase();
    if (!clean || !events) return [];
    if (Array.isArray(events)) {
      return events.filter(ev => String(ev?.symbol || '').trim().toUpperCase() === clean);
    }
    if (typeof events === 'object' && Array.isArray(events[clean])) {
      return events[clean].map(row => Array.isArray(row)
        ? { symbol: clean, date: row[0], tags: row[1], summary: row[2], url: row[3], title: row[4] }
        : row);
    }
    return [];
  }

  function findUpcomingResultsDays(sym, events, refDate) {
    const list = eventsForSymbol(sym, events);
    if (!list.length) return null;
    const baseMs = refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate)
      ? Date.parse(refDate + 'T00:00:00Z')
      : Date.now();
    let soonest = null;
    for (const ev of list) {
      const tagsTxt = Array.isArray(ev?.tags) ? ev.tags.join(' ') : String(ev?.tags || '');
      const txt = `${tagsTxt} ${ev?.category || ''} ${ev?.type || ''} ${ev?.title || ''} ${ev?.summary || ''}`.toLowerCase();
      if (!/result|financial|earning|quarterly|audited|unaudited/i.test(txt)) continue;
      const dtStr = String(ev.event_date || ev.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dtStr)) continue;
      const diffDays = Math.round((Date.parse(dtStr + 'T00:00:00Z') - baseMs) / 86400000);
      if (diffDays >= 0 && diffDays <= 14) {
        if (soonest === null || diffDays < soonest.days) {
          soonest = { days: diffDays, date: dtStr, title: String(ev.summary || ev.title || ev.category || 'Results').slice(0, 80) };
        }
      }
    }
    return soonest;
  }

  /* ---------- 1. Market Weather & Theme Rotation ---------- */
  function computeMarketWeather(inputs = {}) {
    const picks = inputs.picks || state.picks;
    const analogues = inputs.analogues || state.analogues;
    const fpi = inputs.fpiSectors || state.fpiSectors;
    const fiiDii = inputs.fiiDii || state.fiiDii;
    const groups = inputs.groups || state.groups;
    const taxonomy = inputs.taxonomy || state.taxonomy;
    const dealsRows = inputs.dealsRows || state.deals?.rows || [];
    const bench = inputs.benchmark
      || root.BCLive?.getRegimeContext?.()
      || root.BCRegime?.getPrimary?.()?.supporting?.benchmark
      || null;

    const regimeObj = picks?.market_regime || {};
    const regimeLabel = String(regimeObj.label || 'Mixed');
    const adaptiveState = String(regimeObj.adaptive_state || '');
    const explicitCapPct = num(regimeObj.exposure_cap_pct);
    const abv20 = num(regimeObj.pct_abv20);
    const abv50 = num(regimeObj.pct_abv50);
    const abv200 = num(regimeObj.pct_abv200);
    const chg20_5d = num(regimeObj.chg_abv20_5d_pp);
    const medRet21 = num(regimeObj.med_ret21_pct);
    const medRet5 = num(regimeObj.med_ret5_pct);
    const asOf = String(picks?.session_date || '');

    // Situational stance & dynamic auto-trading parameters (SINGLE source of truth!)
    const overrideReasons = [];
    let stance = 'SELECTIVE';
    let tone = 'warn';
    let exposureCapPct = 50;
    let maxSlots = 6;
    let riskPerTradePct = 0.5;
    let allowNewEntries = true;
    if (regimeLabel === 'Strong') {
      stance = abv200 !== null && abv200 >= 55 && (chg20_5d === null || chg20_5d > -8) ? 'FULL OFFENSE' : 'SELECTIVE BULLISH';
      tone = 'pos';
      exposureCapPct = stance === 'FULL OFFENSE' ? 100 : 75;
      maxSlots = stance === 'FULL OFFENSE' ? 10 : 8;
      riskPerTradePct = stance === 'FULL OFFENSE' ? 1.0 : 0.75;
    } else if (regimeLabel === 'EarlyRecovery') {
      stance = 'EARLY RECOVERY';
      tone = 'info';
      exposureCapPct = 75;
      maxSlots = 7;
      riskPerTradePct = 0.75;
    } else if (regimeLabel === 'Weak') {
      stance = 'DEFENSIVE · CASH';
      tone = 'neg';
      exposureCapPct = 0;
      maxSlots = 0;
      riskPerTradePct = 0;
      allowNewEntries = false;
      overrideReasons.push('Weak breadth regime (0% cap)');
    } else if ((chg20_5d !== null && chg20_5d <= -8) || /deteriorat/i.test(adaptiveState)) {
      stance = 'DETERIORATING · CAUTION';
      tone = 'warn';
      exposureCapPct = 25;
      maxSlots = 3;
      riskPerTradePct = 0.35;
      overrideReasons.push(chg20_5d !== null && chg20_5d <= -8 ? `20-DMA breadth 5D Δ ${chg20_5d.toFixed(1)} pp` : `Adaptive state: ${adaptiveState}`);
    }
    // Never loosen past picker's explicit exposure_cap_pct override
    if (explicitCapPct !== null && explicitCapPct < exposureCapPct) {
      exposureCapPct = explicitCapPct;
      if (exposureCapPct === 0) { maxSlots = 0; riskPerTradePct = 0; allowNewEntries = false; stance = 'DEFENSIVE · CASH'; tone = 'neg'; }
      else if (exposureCapPct <= 25) { maxSlots = Math.min(maxSlots, 3); riskPerTradePct = Math.min(riskPerTradePct, 0.35); stance = 'DETERIORATING · CAUTION'; tone = 'warn'; }
      else if (exposureCapPct <= 50) { maxSlots = Math.min(maxSlots, 6); riskPerTradePct = Math.min(riskPerTradePct, 0.5); }
      overrideReasons.push(`Picker cap override: ${exposureCapPct}%`);
    }

    // FII/DII recent net cash flow (last 1 & 5 sessions)
    const fiiRows = Array.isArray(fiiDii?.rows) ? [...fiiDii.rows].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
    const fiiLatest = fiiRows[0] || null;
    const fii5d = fiiRows.slice(0, 5);
    const fiiNet1d = num(fiiLatest?.fii_net_cr ?? fiiLatest?.fiiNetCr ?? fiiLatest?.fii_net);
    const diiNet1d = num(fiiLatest?.dii_net_cr ?? fiiLatest?.diiNetCr ?? fiiLatest?.dii_net);
    const fiiNet5d = fii5d.length ? round1(fii5d.reduce((s, r) => s + (num(r.fii_net_cr ?? r.fiiNetCr ?? r.fii_net) || 0), 0)) : null;
    const diiNet5d = fii5d.length ? round1(fii5d.reduce((s, r) => s + (num(r.dii_net_cr ?? r.diiNetCr ?? r.dii_net) || 0), 0)) : null;

    // Historical analogue base rates & best/worst setups for THIS exact regime (2013-2023)
    // Apply empirical-Bayes shrinkage (n / (n + 120)), require n >= 50, and keep rejected lanes out of bestSetups.
    const REJECTED_SETUPS = new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR', 'FAILED_BD_REVERSAL']);
    const baseRegime = analogues?.base_rate_by_regime?.[regimeLabel] || analogues?.base_rate_by_regime?.Mixed || null;
    const setupRanking = [];
    if (analogues?.by_setup_regime && baseRegime) {
      for (const [k, v] of Object.entries(analogues.by_setup_regime)) {
        if (!k.endsWith('|' + regimeLabel) || !v || (v.n || 0) < 50) continue;
        const st = k.split('|')[0];
        const nObs = v.n || 0;
        const lift = finite(v.hit_20_60d) && finite(baseRegime.hit_20_60d) ? round1(v.hit_20_60d - baseRegime.hit_20_60d) : null;
        const fail5 = num(v.fail_5d_pct);
        const failPenalty = fail5 !== null && fail5 >= 60 ? (fail5 - 55) * 0.25 : 0;
        const score = lift !== null ? (lift * (nObs / (nObs + 120)) - failPenalty) : -999;
        setupRanking.push({
          setup: st,
          rejected: REJECTED_SETUPS.has(st),
          n: nObs,
          hit20: num(v.hit_20_60d),
          hit50: num(v.hit_50_120d),
          hit100: num(v.hit_100_252d),
          med60: num(v.med_ret_60d),
          mae60: num(v.med_mae_60d),
          fail5,
          lift,
          score: round1(score),
        });
      }
      setupRanking.sort((a, b) => (b.score ?? -999) - (a.score ?? -999));
    }
    const eligibleBestSetups = setupRanking.filter(s => !s.rejected && (s.lift ?? -999) >= -2);

    // India VIX caution check (never fabricates missing VIX or treats stale VIX as fresh!)
    const vixRaw = num(bench?.indiaVix?.last ?? bench?.indiaVix?.price ?? bench?.indiaVix?.close);
    const vixAsOf = String(bench?.indiaVix?.asOf || '');
    const vixStale = bench?.vixFresh === false
      || (asOf && vixAsOf && Math.round((Date.parse(asOf + 'T00:00:00Z') - Date.parse(vixAsOf + 'T00:00:00Z')) / 86400000) > 4);
    const vix = vixStale ? null : vixRaw;
    const vixBand = vixStale ? 'Stale' : String(bench?.indiaVix?.band || '');
    const vixWarning = vix !== null && vix >= 22;
    if (vixWarning && exposureCapPct > 25) {
      exposureCapPct = 25;
      maxSlots = Math.min(maxSlots, 3);
      riskPerTradePct = Math.min(riskPerTradePct, 0.35);
      stance = 'ELEVATED VIX · CAUTION';
      tone = 'warn';
      overrideReasons.push(`India VIX ${vix.toFixed(1)} ≥ 22`);
    }

    // Deals aggregation & sector deal flow
    const dealsAgg = getDealsAgg(dealsRows, 30, asOf);
    const secDeals = new Map();
    for (const d of (dealsAgg.bySymbol?.values?.() || [])) {
      const sec = resolveSector(d.symbol, taxonomy);
      if (!sec) continue;
      secDeals.set(sec, round1((secDeals.get(sec) || 0) + (d.netDirectionalCr || 0)));
    }

    // FPI Sector Rotation (fortnight + 3m)
    const fpi3m = Array.isArray(fpi?.rollups?.['3m']?.rows) ? fpi.rollups['3m'].rows : [];
    const fpiFn = Array.isArray(fpi?.rollups?.fortnight?.rows) ? fpi.rollups.fortnight.rows : [];
    const fpiByName = new Map();
    for (const r of fpi3m) fpiByName.set(r.sector, { sector: r.sector, net3m: num(r.net_cr), netFn: null, sharePct: num(r.share_pct) });
    for (const r of fpiFn) {
      const prev = fpiByName.get(r.sector) || { sector: r.sector, net3m: null, netFn: null, sharePct: num(r.share_pct) };
      prev.netFn = num(r.net_cr);
      fpiByName.set(r.sector, prev);
    }
    const fpiTop = [...fpiByName.values()]
      .filter(x => (x.net3m ?? 0) > 0 || (x.netFn ?? 0) > 0)
      .sort((a, b) => ((b.netFn ?? b.net3m ?? 0) - (a.netFn ?? a.net3m ?? 0)))
      .slice(0, 6);

    // Groups RRG Leaders (groups.json stores quadrants in rrgGroups/rrgSectors)
    const rrgRows = [
      ...(Array.isArray(groups?.rrgGroups) ? groups.rrgGroups : []),
      ...(Array.isArray(groups?.rrgSectors) ? groups.rrgSectors : []),
    ];
    const fallbackGrpRows = Array.isArray(groups?.groups) ? groups.groups : (Array.isArray(groups?.rows) ? groups.rows : []);
    const grpLeaders = rrgRows.length
      ? rrgRows
        .filter(g => g && /leading|improving/i.test(String(g.quadrant || '')))
        .sort((a, b) => (num(b.avgRs ?? b.rs ?? b.rsScore) ?? 0) - (num(a.avgRs ?? a.rs ?? a.rsScore) ?? 0))
        .slice(0, 8)
        .map(g => ({ name: g.name || g.group || '', sector: g.sector || '', quadrant: g.quadrant || '', rs: num(g.avgRs ?? g.rs ?? g.rsScore), r1m: null, r3m: null }))
      : fallbackGrpRows
        .filter(g => g && (/leading|improving/i.test(String(g.quadrant || '')) || (num(g.avgRs ?? g.rsRank ?? g.rs_pct ?? g.rank) ?? 0) >= 75))
        .sort((a, b) => (num(b.avgRs ?? b.rs ?? b.rsScore ?? b.r63) ?? 0) - (num(a.avgRs ?? a.rs ?? a.rsScore ?? a.r63) ?? 0))
        .slice(0, 8)
        .map(g => ({ name: g.name || g.group || '', sector: g.sector || '', quadrant: g.quadrant || (finite(g.avgRs) ? `RS ${g.avgRs}` : ''), rs: num(g.avgRs ?? g.rs ?? g.rsScore), r1m: num(g.r21 ?? g.r1m ?? g.ret1m), r3m: num(g.r63 ?? g.r3m ?? g.ret3m) }));

    // Triple-checked themes (FPI inflows + Improving sector fundamentals + Bulk/Block flow)
    const secImp = Array.isArray(picks?.sectors?.improving) ? picks.sectors.improving : [];
    const themeCandidates = new Map();
    const touchTheme = name => {
      if (!name) return null;
      if (!themeCandidates.has(name)) themeCandidates.set(name, { name, signals: [], score: 0, fpiFn: null, fpi3m: null, dealNetCr: null, salesGrowth: null, rrg: '' });
      return themeCandidates.get(name);
    };
    for (const s of fpiTop) {
      const t = touchTheme(s.sector);
      t.fpiFn = s.netFn; t.fpi3m = s.net3m;
      t.signals.push(s.netFn > 0 ? `FPI fortnight ${fmtCr(s.netFn)}` : `FPI 3M ${fmtCr(s.net3m)}`);
      t.score += (s.netFn > 0 ? 2 : 0) + (s.net3m > 0 ? 1 : 0);
    }
    for (const imp of secImp.slice(0, 8)) {
      const t = touchTheme(imp.name);
      t.salesGrowth = num(imp.medianSalesGrowth);
      t.signals.push(`Sales med +${imp.medianSalesGrowth ?? '—'}%`);
      t.score += 1;
      for (const ft of fpiTop) if (sectorMatches(ft.sector, imp.name)) { t.fpiFn ??= ft.netFn; t.fpi3m ??= ft.net3m; t.score += 1; }
    }
    for (const [sec, cr] of secDeals.entries()) {
      if (cr <= 0) continue;
      for (const t of themeCandidates.values()) {
        if (sectorMatches(t.name, sec)) {
          t.dealNetCr = round1((t.dealNetCr || 0) + cr);
          if (!t.signals.some(x => x.includes('Deals'))) t.signals.push(`Deals ${fmtCr(t.dealNetCr)}`);
          t.score += 2;
        }
      }
      if (![...themeCandidates.values()].some(t => sectorMatches(t.name, sec)) && cr >= 10) {
        const t = touchTheme(sec);
        t.dealNetCr = cr;
        t.signals.push(`Deals ${fmtCr(cr)}`);
        t.score += 2;
      }
    }
    for (const gl of grpLeaders) {
      for (const t of themeCandidates.values()) {
        if (sectorMatches(t.name, gl.name)) {
          t.rrg = gl.quadrant || 'RS Leader';
          if (!t.signals.some(x => x.includes('RRG'))) t.signals.push(`RRG ${t.rrg}`);
          t.score += 1;
        }
      }
    }
    const topThemes = [...themeCandidates.values()]
      .sort((a, b) => b.score - a.score || ((b.dealNetCr || 0) - (a.dealNetCr || 0)))
      .slice(0, 6);

    const reasons = [];
    if (abv50 !== null) reasons.push(`${abv50.toFixed(1)}% above 50-DMA`);
    if (abv200 !== null) reasons.push(`${abv200.toFixed(1)}% above 200-DMA`);
    if (chg20_5d !== null) reasons.push(`20-DMA breadth 5D Δ ${chg20_5d >= 0 ? '+' : ''}${chg20_5d.toFixed(1)} pp`);
    if (fiiNet5d !== null) reasons.push(`FII 5D cash ${fmtCr(fiiNet5d)}`);
    if (diiNet5d !== null) reasons.push(`DII 5D cash ${fmtCr(diiNet5d)}`);
    if (vix !== null) reasons.push(`India VIX ${vix.toFixed(1)}${vixBand ? ` (${vixBand})` : ''}`);

    return {
      asOf,
      regimeLabel,
      adaptiveState: adaptiveState || regimeLabel,
      overrideReasons,
      modelVersion: String(picks?.model_version || ''),
      stance,
      tone,
      exposureCapPct,
      maxSlots,
      riskPerTradePct,
      allowNewEntries,
      abv20,
      abv50,
      abv200,
      chg20_5d,
      medRet5,
      medRet21,
      vix,
      vixBand,
      vixWarning,
      fiiLatestDate: fiiLatest?.date || '',
      fiiNet1d,
      diiNet1d,
      fiiNet5d,
      diiNet5d,
      baseRegime: baseRegime ? {
        n: baseRegime.n || 0,
        hit20: num(baseRegime.hit_20_60d),
        hit50: num(baseRegime.hit_50_120d),
        hit100: num(baseRegime.hit_100_252d),
        med60: num(baseRegime.med_ret_60d),
        mae60: num(baseRegime.med_mae_60d),
      } : null,
      bestSetups: eligibleBestSetups.slice(0, 3),
      worstSetups: setupRanking.slice(-2).reverse(),
      fpiTop,
      fpiDate: fpi?.latest_period || fpi?.as_of || '',
      grpLeaders,
      topThemes,
      dealsAgg,
      reasons,
    };
  }

  /* ---------- 2. Per-Stock Intelligence Enrichment & Trap Check ---------- */
  function enrichStock(sym, base = {}, ctx = {}) {
    const clean = String(sym || '').trim().toUpperCase();
    const weather = ctx.weather || null;
    const dealsAgg = ctx.dealsAgg || weather?.dealsAgg || { bySymbol: new Map() };
    const taxonomy = ctx.taxonomy || state.taxonomy;
    const events = ctx.events || state.events?.events || [];
    const picksMap = ctx.picksMetaMap || new Map();
    const techPick = picksMap.get(clean) || {};

    const sector = base.sector || resolveSector(clean, taxonomy);
    const deal = dealsAgg.bySymbol?.get?.(clean) || null;
    const dealNetCr = deal ? round1(deal.netDirectionalCr) : null;
    const blockBuyCr = deal ? round1(deal.blockBuyCr) : null;
    const repeatedBuyers = deal?.repeatedBuyers || [];

    const deliv20 = num(base.deliv20 ?? techPick.deliv20_pct);
    const delivDelta = num(base.delivDelta ?? techPick.deliv_delta_pp);
    const turnCr = num(base.turnCr ?? techPick.aturn20_cr);
    const riskPct = num(base.riskPct ?? techPick.risk_pct);
    const distPct = num(base.distPct);
    const pivot = num(base.pivot ?? techPick.pivot);
    const stop = num(base.stop ?? techPick.stop_ref);
    const close = num(base.close ?? techPick.close);
    const livePx = num(base.livePx);
    const extAbovePivotPct = (livePx ?? close) !== null && pivot > 0 ? round1((((livePx ?? close) / pivot) - 1) * 100) : null;

    // Theme / FPI tailwind match
    let fpiMatch = null;
    for (const f of (weather?.fpiTop || [])) {
      if (sectorMatches(f.sector, sector)) { fpiMatch = f; break; }
    }
    let grpMatch = null;
    for (const g of (weather?.grpLeaders || [])) {
      if (sectorMatches(g.name, sector) || sectorMatches(g.sector, sector)) { grpMatch = g; break; }
    }

    // Upcoming results blackout check (≤7 calendar days)
    const resultsSoon = findUpcomingResultsDays(clean, events, weather?.asOf || base.asOf || '');
    const resultsBlackout = !!(resultsSoon && resultsSoon.days <= 7);

    // Earnings summary (if BCEarnings loaded)
    let earningsSummary = null;
    if (root.BCEarnings?.analyzeCompany && (ctx.mc || ctx.liveFund)) {
      try {
        const ea = root.BCEarnings.analyzeCompany(clean, { mc: ctx.mc, liveFundamentals: ctx.liveFund });
        const driver = ea?.driverBridge?.bullets?.[0] || '';
        if (ea && (finite(ea.growth?.revYoy) || finite(ea.growth?.epsYoy) || ea.acceleration?.earningsTurnaround || ea.highSeverityCount > 0 || driver)) {
          earningsSummary = {
            revYoy: num(ea.growth?.revYoy),
            epsYoy: num(ea.growth?.epsYoy),
            turnaround: !!ea.acceleration?.earningsTurnaround,
            highSeverityCount: ea.highSeverityCount || 0,
            driver,
          };
        }
      } catch {}
    }

    // Deterministic trap flags (rule-based false-breakout checklist)
    const trapFlags = [];
    const hardBlockFlags = [];
    const setupKey = String(base.setup || '').toUpperCase();
    const isRejectedLane = ['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR', 'FAILED_BD_REVERSAL'].includes(setupKey);
    if (resultsBlackout) {
      const m = `Results in ${resultsSoon.days}d (${resultsSoon.date})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (extAbovePivotPct !== null && extAbovePivotPct > 3.0) {
      const m = `Extended +${extAbovePivotPct}% past pivot (max +3.0% chase)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    const liquidityBlocked = turnCr !== null && turnCr < 5;
    if (liquidityBlocked) {
      const m = `Thin liquidity (₹${turnCr.toFixed(1)} cr/d)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    const invalidStop = stop !== null && (stop <= 0 || ((livePx ?? close) > 0 && stop >= (livePx ?? close)));
    if (invalidStop) {
      const m = `Invalid stop-loss (${stop > 0 ? fmtPx(stop) : 'missing/non-positive'})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    } else if (riskPct !== null && riskPct > 10) {
      const m = `Wide stop risk (${riskPct.toFixed(1)}%)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (delivDelta !== null && delivDelta <= -3) trapFlags.push(`Delivery cooling (${delivDelta.toFixed(1)} pp)`);
    if (dealNetCr !== null && dealNetCr <= -5) {
      const m = `Net bulk/block selling (${fmtCr(dealNetCr)})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (earningsSummary && earningsSummary.highSeverityCount > 0) trapFlags.push(`${earningsSummary.highSeverityCount} earnings red flag(s)`);
    if (isRejectedLane) {
      const m = `Research-only lane (${setupKey})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }

    const trapLevel = (hardBlockFlags.length > 0 || trapFlags.length >= 3) ? 'TRAP RISK' : (trapFlags.length >= 1 ? 'CAUTION' : 'CLEAN');

    // Transparent Evidence Alignment checklist (NOT a probability!)
    const positives = [];
    if (dealNetCr !== null && dealNetCr > 0) positives.push(`Bulk/Block net buy ${fmtCr(dealNetCr)}${repeatedBuyers.length ? ` (${repeatedBuyers.length} repeat)` : ''}`);
    if (deliv20 !== null && deliv20 >= 45) positives.push(`Strong delivery ${deliv20.toFixed(1)}%${delivDelta !== null ? ` (${delivDelta >= 0 ? '+' : ''}${delivDelta.toFixed(1)} pp)` : ''}`);
    if (fpiMatch) positives.push(`FPI tailwind: ${fpiMatch.sector} ${fmtCr(fpiMatch.netFn ?? fpiMatch.net3m)}`);
    if (grpMatch) positives.push(`Group RRG: ${grpMatch.quadrant || 'RS Leader'}`);
    if (earningsSummary && (earningsSummary.revYoy >= 12 || earningsSummary.epsYoy >= 15 || earningsSummary.turnaround)) {
      positives.push(`Earnings: ${earningsSummary.turnaround ? 'Turnaround' : `Rev ${earningsSummary.revYoy ?? '—'}% / EPS ${earningsSummary.epsYoy ?? '—'}%`}`);
    }
    if (turnCr !== null && turnCr >= 10) positives.push(`Liquid (₹${turnCr.toFixed(0)} cr/d)`);

    return {
      symbol: clean,
      sector,
      dealNetCr,
      blockBuyCr,
      sameDayFlipCr: deal ? round1(deal.sameDayFlipVolumeCr) : 0,
      deliv20,
      delivDelta,
      turnCr,
      fpiMatch,
      grpMatch,
      resultsSoon,
      resultsBlackout,
      earningsSummary,
      extAbovePivotPct,
      trapFlags,
      hardBlockFlags,
      liquidityBlocked,
      invalidStop,
      trapLevel,
      positives,
    };
  }

  /* ---------- 2a. Explicit Canonical Restriction Reason Codes ---------- */
  const REASON_CODES = Object.freeze({
    REGIME_OFF: 'REGIME_OFF',
    MARKET_FILTER_OFF: 'MARKET_FILTER_OFF',
    MARKET_DATA_UNKNOWN: 'MARKET_DATA_UNKNOWN',
    LEGACY_EXCESS_SLOTS: 'LEGACY_EXCESS_SLOTS',
    SLOT_CAP: 'SLOT_CAP',
    EXPOSURE_CAP: 'EXPOSURE_CAP',
    SECTOR_CAP: 'SECTOR_CAP',
    RESULTS_BLACKOUT: 'RESULTS_BLACKOUT',
    EXTENDED_CHASE: 'EXTENDED_CHASE',
    TRAP_RISK: 'TRAP_RISK',
    INSUFFICIENT_LIQUIDITY: 'INSUFFICIENT_LIQUIDITY',
    AWAITING_TRIGGER: 'AWAITING_TRIGGER',
    SIGNAL_EXPIRED: 'SIGNAL_EXPIRED',
    ALREADY_OPEN: 'ALREADY_OPEN',
    INVALID_STOP: 'INVALID_STOP',
    CAUTION_REGIME_STRICT: 'CAUTION_REGIME_STRICT',
    UNKNOWN_EXPOSURE: 'UNKNOWN_EXPOSURE',
    CASH_EXHAUSTED: 'CASH_EXHAUSTED',
    OK: 'OK',
  });

  const OPPORTUNITY_WEIGHTS = Object.freeze({
    relativeStrength: 0.20,
    baseQuality: 0.20,
    volumeDelivery: 0.15,
    sectorLeadership: 0.15,
    breakoutReadiness: 0.10,
    fundamentalQuality: 0.10,
    riskRewardQuality: 0.10,
  });

  const clamp100 = v => Math.max(0, Math.min(100, Math.round(v)));

  /* ---------- 2b. Independent Experimental Opportunity Scoring ---------- */
  function computeOpportunityScore(candidate = {}, enriched = null, weather = null) {
    const factors = [];
    const pushFactor = (key, label, weight, rawScore, detail) => {
      const score = finite(rawScore) ? clamp100(rawScore) : null;
      factors.push({ key, label, weightPct: Math.round(weight * 100), score, detail: score !== null ? detail : 'Missing data' });
    };

    // 1. Relative strength (20%): accepts 0-100 RS percentile OR 3M RS pp vs market
    const rsPct = num(candidate.rsPct);
    const rs63 = num(candidate.rs63);
    const rsGeneric = num(candidate.rs);
    if (rsPct !== null) {
      pushFactor('relativeStrength', 'Relative strength', OPPORTUNITY_WEIGHTS.relativeStrength, rsPct, `RS pct ${round1(rsPct)}`);
    } else if (rs63 !== null) {
      pushFactor('relativeStrength', 'Relative strength', OPPORTUNITY_WEIGHTS.relativeStrength, 50 + rs63 * 1.6, `3M RS ${rs63 >= 0 ? '+' : ''}${round1(rs63)} pp`);
    } else if (rsGeneric !== null) {
      // Distinguish Swing 3M RS pp vs ALPHA percentile heuristics cleanly
      const asPct = candidate.lab === 'ALPHA' || (rsGeneric >= 50 && rsGeneric <= 100 && candidate.lab !== 'SWING');
      pushFactor('relativeStrength', 'Relative strength', OPPORTUNITY_WEIGHTS.relativeStrength, asPct ? rsGeneric : 50 + rsGeneric * 1.6, asPct ? `RS ${round1(rsGeneric)}` : `3M RS ${rsGeneric >= 0 ? '+' : ''}${round1(rsGeneric)} pp`);
    } else {
      pushFactor('relativeStrength', 'Relative strength', OPPORTUNITY_WEIGHTS.relativeStrength, null, '');
    }

    // 2. Base quality & contraction (20%)
    const atrPct = num(candidate.atrPct);
    const fromHigh = num(candidate.fromHigh);
    const riskPct = num(candidate.riskPct);
    const setupKey = String(candidate.setup || '').toUpperCase();
    const baseParts = [];
    if (atrPct !== null) baseParts.push(atrPct <= 2.5 ? 92 : atrPct <= 3.5 ? 80 : atrPct <= 4.5 ? 62 : 42);
    if (fromHigh !== null) {
      const off = Math.abs(fromHigh);
      baseParts.push(off <= 3 ? 95 : off <= 6 ? 82 : off <= 10 ? 66 : 40);
    }
    if (riskPct !== null && riskPct > 0 && riskPct <= 12) {
      baseParts.push(riskPct <= 6 ? 90 : riskPct <= 8 ? 78 : riskPct <= 10 ? 62 : 35);
    }
    if (baseParts.length) {
      const bonus = /VCP|TIGHT/.test(setupKey) ? 6 : 0;
      const avgBase = baseParts.reduce((a, b) => a + b, 0) / baseParts.length + bonus;
      const det = [atrPct !== null ? `ATR ${round1(atrPct)}%` : '', fromHigh !== null ? `${round1(fromHigh)}% 52W` : '', riskPct !== null ? `risk ${round1(riskPct)}%` : ''].filter(Boolean).join(' · ');
      pushFactor('baseQuality', 'Base contraction', OPPORTUNITY_WEIGHTS.baseQuality, avgBase, det);
    } else {
      pushFactor('baseQuality', 'Base contraction', OPPORTUNITY_WEIGHTS.baseQuality, null, '');
    }

    // 3. Volume & delivery behaviour (15%)
    const deliv20 = num(enriched?.deliv20 ?? candidate.deliv20);
    const delivDelta = num(enriched?.delivDelta ?? candidate.delivDelta);
    const dealNetCr = num(enriched?.dealNetCr);
    const vdParts = [];
    if (deliv20 !== null) vdParts.push(deliv20 >= 55 ? 88 : deliv20 >= 45 ? 74 : deliv20 >= 35 ? 56 : 36);
    if (delivDelta !== null) vdParts.push(delivDelta >= 8 ? 95 : delivDelta >= 2 ? 78 : delivDelta >= -2 ? 60 : 30);
    if (dealNetCr !== null && Math.abs(dealNetCr) >= 1) vdParts.push(dealNetCr >= 10 ? 92 : dealNetCr > 0 ? 74 : dealNetCr <= -5 ? 18 : 42);
    if (vdParts.length) {
      const det = [deliv20 !== null ? `Deliv ${round1(deliv20)}%` : '', delivDelta !== null ? `${delivDelta >= 0 ? '+' : ''}${round1(delivDelta)}pp` : '', dealNetCr !== null ? `Deals ${fmtCr(dealNetCr)}` : ''].filter(Boolean).join(' · ');
      pushFactor('volumeDelivery', 'Volume & delivery', OPPORTUNITY_WEIGHTS.volumeDelivery, vdParts.reduce((a, b) => a + b, 0) / vdParts.length, det);
    } else {
      pushFactor('volumeDelivery', 'Volume & delivery', OPPORTUNITY_WEIGHTS.volumeDelivery, null, '');
    }

    // 4. Sector leadership (15%)
    const secName = String(enriched?.sector || candidate.sector || '');
    const hasSectorData = Boolean(enriched?.fpiMatch || enriched?.grpMatch || (weather?.topThemes?.length && secName));
    if (hasSectorData) {
      let sScore = 50;
      const sBits = [];
      if (enriched?.fpiMatch) { sScore += (enriched.fpiMatch.netFn ?? enriched.fpiMatch.net3m ?? 0) > 0 ? 28 : -10; sBits.push('FPI+'); }
      if (enriched?.grpMatch) {
        sScore += /leading/i.test(enriched.grpMatch.quadrant || '') ? 22 : /improving/i.test(enriched.grpMatch.quadrant || '') ? 14 : 5;
        sBits.push(enriched.grpMatch.quadrant || 'RS');
      }
      if (!sBits.length && weather?.topThemes?.some(t => sectorMatches(t.name, secName))) {
        sScore += 18;
        sBits.push('Theme lead');
      } else if (!sBits.length && secName) {
        sScore = 44;
        sBits.push('Neutral sector');
      }
      pushFactor('sectorLeadership', 'Sector leadership', OPPORTUNITY_WEIGHTS.sectorLeadership, sScore, sBits.join(' · '));
    } else {
      pushFactor('sectorLeadership', 'Sector leadership', OPPORTUNITY_WEIGHTS.sectorLeadership, null, '');
    }

    // 5. Breakout readiness (10%)
    const dist = num(candidate.distPct ?? candidate.distToPivotPct);
    const pivot = num(candidate.originalPivot ?? candidate.pivot ?? candidate.trigger);
    const close = num(candidate.close);
    const effDist = dist !== null ? dist : (pivot > 0 && close > 0 ? (close >= pivot ? 0 : ((pivot / close) - 1) * 100) : null);
    if (effDist !== null) {
      const rScore = effDist <= 0.5 ? 96 : effDist <= 2 ? 86 : effDist <= 4 ? 72 : effDist <= 7 ? 52 : 30;
      pushFactor('breakoutReadiness', 'Breakout readiness', OPPORTUNITY_WEIGHTS.breakoutReadiness, rScore, effDist <= 0 ? 'At/above pivot' : `${round1(effDist)}% below pivot`);
    } else {
      pushFactor('breakoutReadiness', 'Breakout readiness', OPPORTUNITY_WEIGHTS.breakoutReadiness, null, '');
    }

    // 6. Fundamental quality (10%)
    const ea = enriched?.earningsSummary;
    if (ea && (finite(ea.revYoy) || finite(ea.epsYoy) || ea.turnaround || ea.highSeverityCount > 0)) {
      let fScore = 55;
      if (ea.turnaround) fScore += 25;
      if (finite(ea.revYoy)) fScore += ea.revYoy >= 20 ? 20 : ea.revYoy >= 10 ? 10 : ea.revYoy < 0 ? -15 : 0;
      if (finite(ea.epsYoy)) fScore += ea.epsYoy >= 25 ? 20 : ea.epsYoy >= 12 ? 10 : ea.epsYoy < 0 ? -15 : 0;
      if (ea.highSeverityCount > 0) fScore -= Math.min(45, ea.highSeverityCount * 20);
      const det = ea.turnaround ? 'Earnings turnaround' : `Rev ${ea.revYoy ?? '—'}% / EPS ${ea.epsYoy ?? '—'}%`;
      pushFactor('fundamentalQuality', 'Fundamental quality', OPPORTUNITY_WEIGHTS.fundamentalQuality, fScore, det);
    } else {
      pushFactor('fundamentalQuality', 'Fundamental quality', OPPORTUNITY_WEIGHTS.fundamentalQuality, null, '');
    }

    // 7. Risk-to-reward quality (10%)
    const stop = num(candidate.initialStop ?? candidate.stop);
    const target = num(candidate.target);
    if (riskPct !== null && riskPct > 0) {
      let rr = null;
      if (pivot > 0 && stop > 0 && stop < pivot && target > pivot) rr = (target - pivot) / (pivot - stop);
      let rrScore = riskPct <= 6 ? 88 : riskPct <= 8 ? 74 : riskPct <= 10 ? 58 : 25;
      if (rr !== null) rrScore = rr >= 3 ? Math.min(100, rrScore + 8) : rr >= 2 ? rrScore : rrScore - 18;
      pushFactor('riskRewardQuality', 'Risk-to-reward', OPPORTUNITY_WEIGHTS.riskRewardQuality, rrScore, rr !== null ? `${round1(rr)}R · −${round1(riskPct)}% risk` : `−${round1(riskPct)}% stop risk`);
    } else {
      pushFactor('riskRewardQuality', 'Risk-to-reward', OPPORTUNITY_WEIGHTS.riskRewardQuality, null, '');
    }

    let wSum = 0;
    let totalW = 0;
    const missingFactors = [];
    for (const f of factors) {
      if (f.score !== null) {
        wSum += f.score * (f.weightPct / 100);
        totalW += f.weightPct / 100;
      } else {
        missingFactors.push(f.label);
      }
    }
    const coveragePct = Math.round(totalW * 100);
    const score = totalW > 0 ? Math.round(wSum / totalW) : null;
    const unscaledScore = totalW > 0 ? Math.round(wSum) : null;
    const coreKeys = ['relativeStrength', 'baseQuality', 'breakoutReadiness', 'riskRewardQuality'];
    const coreEvidenceComplete = coreKeys.every(k => factors.find(f => f.key === k)?.score !== null);
    const coverageLabel = score !== null ? `${score}/100 · ${coveragePct}% of factor weight available` : `— · 0% of factor weight available`;
    return {
      score,
      unscaledScore,
      coveragePct,
      coverageLabel,
      coreEvidenceComplete,
      missingFactors,
      factors,
      experimental: true,
      probabilityDisclaimer: 'Informational composite only — not a win probability.',
    };
  }

  /* ---------- 2c. Canonical Effective Regime & Portfolio Capacity Resolver ---------- */
  function resolveEffectiveRegime(weather, opts = {}) {
    const capital = finite(opts.capital) ? Number(opts.capital) : 1000000;
    const openCountProvided = finite(opts.openCount);
    const openCount = openCountProvided ? Number(opts.openCount) : 0;
    const openExposureRs = finite(opts.openExposureRs) ? Number(opts.openExposureRs) : null;
    const mktUpKnown = opts.mktUpKnown !== undefined ? opts.mktUpKnown !== false : (opts.mktUpNow !== null);
    const mktUpNow = opts.mktUpNow; // false = <=200 DMA, true = >200 DMA, undefined = not supplied (ALPHA)
    const baseLabel = String(weather?.regimeLabel || 'Unknown');
    const adaptiveState = String(weather?.adaptiveState || baseLabel);
    const overrideReasons = Array.isArray(weather?.overrideReasons) ? [...weather.overrideReasons] : [];
    const baseExposureCapPct = weather && finite(weather.exposureCapPct) ? Number(weather.exposureCapPct) : 50;
    const baseMaxSlots = weather && finite(weather.maxSlots) ? Number(weather.maxSlots) : 6;
    const baseRiskPerTradePct = weather && finite(weather.riskPerTradePct) ? Number(weather.riskPerTradePct) : 0.5;
    const pureWeatherAllows = weather ? (weather.exposureCapPct > 0 && weather.regimeLabel !== 'Weak') : true;

    let stance = String(weather?.stance || 'SELECTIVE');
    let tone = String(weather?.tone || 'warn');
    let exposureCapPct = baseExposureCapPct;
    let maxSlots = baseMaxSlots;
    let riskPerTradePct = baseRiskPerTradePct;
    let marketAllowsNewEntries = pureWeatherAllows;
    let marketReasonCode = pureWeatherAllows ? REASON_CODES.OK : REASON_CODES.REGIME_OFF;
    let marketReason = pureWeatherAllows ? '' : `Regime ${baseLabel} (0% cap — cash preservation)`;
    let marketFilter = mktUpNow === true ? 'Above 200 DMA' : (mktUpNow === false ? 'Below 200 DMA' : (mktUpKnown === false ? 'Data unavailable' : (weather?.abv200 !== null && weather?.abv200 !== undefined ? `${weather.abv200.toFixed(1)}% > 200 DMA` : 'Not available')));

    if (mktUpKnown === false) {
      marketAllowsNewEntries = false;
      marketReasonCode = REASON_CODES.MARKET_DATA_UNKNOWN;
      marketReason = 'Market data unavailable — 200-DMA proxy needs ≥200 sessions of history';
      marketFilter = 'Data unavailable';
      stance = 'DATA UNAVAILABLE';
      tone = 'warn';
      if (!overrideReasons.some(r => /unavailable|history|≥200/i.test(r))) {
        overrideReasons.push(marketReason);
      }
    } else if (mktUpNow === false) {
      exposureCapPct = 0;
      maxSlots = 0;
      riskPerTradePct = 0;
      marketAllowsNewEntries = false;
      marketReasonCode = REASON_CODES.MARKET_FILTER_OFF;
      marketReason = 'Market filter off — benchmark proxy closed below 200 DMA (0% cap)';
      marketFilter = 'Below 200 DMA';
      stance = 'CASH · ≤200 DMA';
      tone = 'neg';
      if (!overrideReasons.some(r => /200-DMA|200 DMA/i.test(r))) {
        overrideReasons.push(marketReason);
      }
    }

    const maxExposureRs = Math.round((capital * exposureCapPct) / 100);
    const maxRiskPerTradeRs = Math.round((capital * riskPerTradePct) / 100);

    // Independent portfolio capacity evaluation (NEVER mutates exposureCapPct or marketAllowsNewEntries!)
    const hasSlotCap = maxSlots > 0;
    const legacyExcess = hasSlotCap && openCount > maxSlots;
    const rawSlotsFree = hasSlotCap ? Math.max(0, maxSlots - openCount) : 0;
    const explicitSlotsZero = !openCountProvided && opts.slotsFree === 0;
    const effectiveSlotsFree = (!hasSlotCap || explicitSlotsZero) ? 0 : rawSlotsFree;
    const exposureUnknown = opts.exposureUnknown === true;
    const missingExposureSymbols = Array.isArray(opts.missingExposureSymbols) ? opts.missingExposureSymbols.filter(Boolean) : [];
    const remainingExposureRs = exposureUnknown ? null : (openExposureRs !== null ? Math.max(0, maxExposureRs - openExposureRs) : maxExposureRs);
    const exposureExhausted = !exposureUnknown && openExposureRs !== null && maxExposureRs > 0 && openExposureRs >= maxExposureRs * 0.98;

    let capacityAllowsNewEntries = true;
    let capacityReasonCode = REASON_CODES.OK;
    let capacityReason = '';
    let legacyExcessMsg = '';
    if (legacyExcess) {
      capacityAllowsNewEntries = false;
      capacityReasonCode = REASON_CODES.LEGACY_EXCESS_SLOTS;
      legacyExcessMsg = `Portfolio capacity exceeded: ${openCount} existing open position(s) exceed the ${maxSlots}-position limit (0 available slots). Continue monitoring qualified setups and managing existing exits.`;
      capacityReason = legacyExcessMsg;
      overrideReasons.push(legacyExcessMsg);
    } else if (exposureUnknown) {
      capacityAllowsNewEntries = false;
      capacityReasonCode = REASON_CODES.UNKNOWN_EXPOSURE;
      capacityReason = `Open exposure unknown — missing quantity/mark for ${missingExposureSymbols.length ? missingExposureSymbols.join(', ') : 'open position(s)'}. Never treated as ₹0.`;
    } else if (hasSlotCap && (rawSlotsFree === 0 || explicitSlotsZero)) {
      capacityAllowsNewEntries = false;
      capacityReasonCode = REASON_CODES.SLOT_CAP;
      capacityReason = explicitSlotsZero
        ? `All ${maxSlots} permitted slots occupied (0 available slots)`
        : `All ${maxSlots} permitted positions occupied (${openCount} / ${maxSlots}, 0 available slots)`;
    } else if (exposureExhausted) {
      capacityAllowsNewEntries = false;
      capacityReasonCode = REASON_CODES.EXPOSURE_CAP;
      capacityReason = `Exposure cap reached (${exposureCapPct}% · ₹${maxExposureRs.toLocaleString('en-IN')})`;
    } else if (!hasSlotCap && !marketAllowsNewEntries) {
      capacityAllowsNewEntries = false;
      capacityReasonCode = marketReasonCode;
      capacityReason = marketReason;
    }

    const blockedByCapacity = marketAllowsNewEntries && !capacityAllowsNewEntries;
    const executionAllowed = marketAllowsNewEntries && capacityAllowsNewEntries;

    const marketState = {
      regimeLabel: baseLabel,
      adaptiveState,
      stance,
      tone,
      exposureCapPct,
      baseExposureCapPct,
      maxSlots,
      riskPerTradePct,
      maxExposureRs,
      maxRiskPerTradeRs,
      marketFilter,
      mktUpNow: mktUpNow === true ? true : (mktUpNow === false ? false : null),
      mktUpKnown: mktUpKnown !== false,
      chg20_5d: num(weather?.chg20_5d),
      abv20: num(weather?.abv20),
      abv50: num(weather?.abv50),
      abv200: num(weather?.abv200),
      vix: num(weather?.vix),
      vixWarning: !!weather?.vixWarning,
      allowsNewEntries: marketAllowsNewEntries,
      reasonCode: marketReasonCode,
      reason: marketReason,
      overrideReasons,
    };

    const capacityState = {
      capital,
      openCount,
      maxSlots,
      availableSlots: effectiveSlotsFree,
      legacyExcess,
      openExposureRs: exposureUnknown ? null : openExposureRs,
      exposureUnknown,
      missingExposureSymbols,
      maxExposureRs,
      remainingExposureRs,
      exposureExhausted,
      allowsNewEntries: capacityAllowsNewEntries,
      reasonCode: capacityReasonCode,
      reason: capacityReason,
    };

    return {
      baseLabel,
      adaptiveState,
      stance,
      tone,
      overrideReasons,
      capital,
      exposureCapPct,
      baseExposureCapPct,
      maxSlots,
      riskPerTradePct,
      maxExposureRs,
      maxRiskPerTradeRs,
      openCount,
      effectiveSlotsFree,
      openExposureRs,
      remainingExposureRs,
      legacyExcess,
      legacyExcessMsg,
      blockedByCapacity,
      marketAllowsNewEntries,
      capacityAllowsNewEntries,
      executionAllowed,
      // allowNewEntries strictly tracks combined execution permission; callers must inspect marketState/capacityState for cause!
      allowNewEntries: executionAllowed,
      marketState,
      capacityState,
      asOf: String(weather?.asOf || ''),
    };
  }

  /* ---------- 2c-ii. Consistent Book Snapshot & Deterministic Joint Allocator ---------- */
  function buildBookSnapshot(openPositions = [], pendingOrders = [], effRegime = null, opts = {}) {
    const capital = finite(effRegime?.capital ?? opts.capital) ? Number(effRegime?.capital ?? opts.capital) : 1000000;
    const maxExposureRs = finite(effRegime?.maxExposureRs) ? Number(effRegime.maxExposureRs) : capital;
    const maxSlots = finite(effRegime?.maxSlots) ? Number(effRegime.maxSlots) : 0;
    const maxPerSector = finite(opts.maxPerSector) ? Number(opts.maxPerSector) : 3;
    const openArr = Array.isArray(openPositions) ? openPositions : [];
    const pendArr = Array.isArray(pendingOrders) ? pendingOrders : [];

    const openSymSet = new Set();
    const pendingSymSet = new Set();
    const sectorCounts = {};
    const missingExposureSymbols = [];
    const missingPendingSymbols = [];
    const missingRiskSymbols = [];

    let openExposureRs = 0;
    let pendingExposureRs = 0;
    let pendingChargesRs = 0;
    let openRiskRs = 0;

    const valOf = p => {
      if (finite(p?.positionVal) && Number(p.positionVal) > 0) return Number(p.positionVal);
      const q = num(p?.qty ?? p?.sh);
      const px = num(p?.markPx ?? p?.ltp ?? p?.originalPivot ?? p?.entry ?? p?.refClose);
      if (q !== null && q > 0 && px !== null && px > 0) return round2(q * px);
      return null;
    };
    const riskOf = p => {
      if (finite(p?.riskRs) && Number(p.riskRs) >= 0) return Number(p.riskRs);
      const q = num(p?.qty ?? p?.sh);
      const entry = num(p?.entry ?? p?.originalPivot ?? p?.refClose);
      const stop = num(p?.initialStop ?? p?.stop);
      if (q !== null && q > 0 && entry !== null && stop !== null && stop > 0 && entry > stop) {
        return round2(q * (entry - stop));
      }
      return null;
    };

    for (const p of openArr) {
      const sym = String(p?.symbol || p?.sym || '').trim().toUpperCase();
      if (sym) openSymSet.add(sym);
      const sec = String(p?.sector || '').trim();
      if (sec) sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;
      const v = valOf(p);
      if (v === null) missingExposureSymbols.push(sym || 'UNKNOWN');
      else openExposureRs += v;
      const r = riskOf(p);
      if (r === null) missingRiskSymbols.push(sym || 'UNKNOWN');
      else openRiskRs += r;
    }

    for (const p of pendArr) {
      const sym = String(p?.symbol || p?.sym || '').trim().toUpperCase();
      if (sym) pendingSymSet.add(sym);
      const sec = String(p?.sector || '').trim();
      if (sec) sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;
      const v = valOf(p);
      if (v === null) missingPendingSymbols.push(sym || 'UNKNOWN');
      else pendingExposureRs += v;
      if (finite(p?.estCharges) && Number(p.estCharges) > 0) pendingChargesRs += Number(p.estCharges);
      const r = riskOf(p);
      if (r === null) missingRiskSymbols.push(sym || 'UNKNOWN');
      else openRiskRs += r;
    }

    const exposureUnknown = missingExposureSymbols.length > 0 || missingPendingSymbols.length > 0;
    const allMissingExp = [...new Set([...missingExposureSymbols, ...missingPendingSymbols])];
    const totalCommittedExposureRs = exposureUnknown ? null : round2(openExposureRs + pendingExposureRs + pendingChargesRs);
    const remainingExposureRs = exposureUnknown ? null : Math.max(0, round2(maxExposureRs - totalCommittedExposureRs));
    const usableCashRs = exposureUnknown ? null : Math.max(0, round2(Math.min(capital, maxExposureRs) - totalCommittedExposureRs));
    const openCount = openArr.length;
    const pendingCount = pendArr.length;
    const totalCommittedSlots = openCount + pendingCount;
    const availableSlots = maxSlots > 0 ? Math.max(0, maxSlots - totalCommittedSlots) : 0;
    const exposureExhausted = !exposureUnknown && maxExposureRs > 0 && totalCommittedExposureRs >= maxExposureRs * 0.98;
    const legacyExcess = maxSlots > 0 && totalCommittedSlots > maxSlots;

    return {
      capital,
      maxExposureRs,
      maxSlots,
      maxPerSector,
      openCount,
      pendingCount,
      totalCommittedSlots,
      availableSlots,
      openExposureRs: missingExposureSymbols.length ? null : round2(openExposureRs),
      pendingExposureRs: missingPendingSymbols.length ? null : round2(pendingExposureRs),
      pendingChargesRs: round2(pendingChargesRs),
      totalCommittedExposureRs,
      remainingExposureRs,
      usableCashRs,
      openRiskRs: missingRiskSymbols.length ? null : round2(openRiskRs),
      missingExposureSymbols: allMissingExp,
      missingRiskSymbols: [...new Set(missingRiskSymbols)],
      exposureUnknown,
      exposureExhausted,
      legacyExcess,
      sectorCounts,
      reservedSymbols: [...new Set([...openSymSet, ...pendingSymSet])],
      sizingBlockedReason: exposureUnknown
        ? `Missing position value/qty/mark for: ${allMissingExp.join(', ')} (never treated as ₹0)`
        : '',
    };
  }

  // Declared, outcome-free deterministic priority for joint slot allocation (independent of input order)
  function compareAllocationPriority(a, b) {
    const scoreA = finite(a?.opportunityScore ?? a?.opportunity?.score) ? Number(a.opportunityScore ?? a.opportunity.score) : -1;
    const scoreB = finite(b?.opportunityScore ?? b?.opportunity?.score) ? Number(b.opportunityScore ?? b.opportunity.score) : -1;
    if (scoreB !== scoreA) return scoreB - scoreA;
    const rsA = finite(a?.rs ?? a?.rsPct ?? a?.rs63) ? Number(a.rs ?? a.rsPct ?? a.rs63) : -999;
    const rsB = finite(b?.rs ?? b?.rsPct ?? b?.rs63) ? Number(b.rs ?? b.rsPct ?? b.rs63) : -999;
    if (rsB !== rsA) return rsB - rsA;
    const riskA = finite(a?.riskPct) ? Number(a.riskPct) : 999;
    const riskB = finite(b?.riskPct) ? Number(b.riskPct) : 999;
    if (riskA !== riskB) return riskA - riskB;
    const dtA = String(a?.signalDate || '');
    const dtB = String(b?.signalDate || '');
    if (dtA !== dtB) return dtA.localeCompare(dtB);
    return String(a?.symbol || '').localeCompare(String(b?.symbol || ''));
  }

  function allocateConfirmedCandidates(candidates = [], bookSnap, effRegime, opts = {}) {
    const sorted = [...candidates].sort(compareAllocationPriority);
    const capital = finite(effRegime?.capital ?? bookSnap?.capital) ? Number(effRegime?.capital ?? bookSnap?.capital) : 1000000;
    const maxSlots = finite(effRegime?.maxSlots ?? bookSnap?.maxSlots) ? Number(effRegime?.maxSlots ?? bookSnap?.maxSlots) : 0;
    const maxExposureRs = finite(effRegime?.maxExposureRs ?? bookSnap?.maxExposureRs) ? Number(effRegime?.maxExposureRs ?? bookSnap?.maxExposureRs) : capital;
    const riskPctBudget = finite(effRegime?.riskPerTradePct) ? Number(effRegime.riskPerTradePct) : 0.5;
    const maxPerSector = finite(opts.maxPerSector ?? bookSnap?.maxPerSector) ? Number(opts.maxPerSector ?? bookSnap.maxPerSector) : 3;
    const Costs = root.BCLabCosts;

    let slotsLeft = finite(bookSnap?.availableSlots) ? Number(bookSnap.availableSlots) : 0;
    let remainingExposureRs = bookSnap?.exposureUnknown ? null : (finite(bookSnap?.remainingExposureRs) ? Number(bookSnap.remainingExposureRs) : maxExposureRs);
    let committedExposureRs = bookSnap?.exposureUnknown ? null : (finite(bookSnap?.totalCommittedExposureRs) ? Number(bookSnap.totalCommittedExposureRs) : 0);
    let openRiskRs = finite(bookSnap?.openRiskRs) ? Number(bookSnap.openRiskRs) : 0;
    const sectorCounts = { ...(bookSnap?.sectorCounts || {}) };
    const reservedSyms = new Set((bookSnap?.reservedSymbols || []).map(s => String(s || '').toUpperCase()));
    const exposureUnknown = Boolean(bookSnap?.exposureUnknown);

    const reserved = [];
    const deferred = [];
    let priRank = 0;
    let altRank = 0;

    for (const c of sorted) {
      const sym = String(c?.symbol || '').trim().toUpperCase();
      const sec = String(c?.sector || '').trim();
      const px = num(c?.execPx ?? c?.originalPivot ?? c?.pivot ?? c?.close);
      const stop = num(c?.initialStop ?? c?.stop);
      const turnInr = (num(c?.turnCr) || 10) * 1e7;

      const reject = (code, reason) => {
        altRank++;
        deferred.push({ ...c, reserved: false, alternativeRank: altRank, deferCode: code, deferReason: reason });
      };

      if (reservedSyms.has(sym)) {
        reject(REASON_CODES.ALREADY_OPEN, 'Position or pending reservation already exists for ' + sym);
        continue;
      }
      if (exposureUnknown) {
        reject(REASON_CODES.UNKNOWN_EXPOSURE, bookSnap.sizingBlockedReason || 'Open exposure unknown — missing qty/mark');
        continue;
      }
      if (bookSnap?.legacyExcess) {
        reject(REASON_CODES.LEGACY_EXCESS_SLOTS, `Portfolio capacity exceeded (${bookSnap.totalCommittedSlots}/${maxSlots} positions)`);
        continue;
      }
      if (slotsLeft <= 0) {
        reject(REASON_CODES.SLOT_CAP, `No slots left (${maxSlots - slotsLeft}/${maxSlots} reserved)`);
        continue;
      }
      if (maxExposureRs > 0 && committedExposureRs >= maxExposureRs * 0.98) {
        reject(REASON_CODES.EXPOSURE_CAP, `Exposure cap reached (₹${Math.round(committedExposureRs).toLocaleString('en-IN')} / ₹${Math.round(maxExposureRs).toLocaleString('en-IN')}, ${effRegime?.exposureCapPct ?? 0}%)`);
        continue;
      }
      if (sec && (sectorCounts[sec] || 0) >= maxPerSector) {
        reject(REASON_CODES.SECTOR_CAP, `Sector cap reached (${sectorCounts[sec]}/${maxPerSector} in ${sec})`);
        continue;
      }
      if (!(px > 0) || !(stop > 0) || stop >= px) {
        reject(REASON_CODES.INVALID_STOP, 'Missing or invalid entry/stop for position sizing');
        continue;
      }

      const riskRsBudget = (capital * riskPctBudget) / 100;
      const rPerShare = px - stop;
      const capPerSlot = maxSlots > 0 ? maxExposureRs / maxSlots : capital * 0.1;
      const qtyByRisk = Math.floor(riskRsBudget / rPerShare);
      const qtyByCap = Math.floor(Math.min(capPerSlot, Math.max(0, remainingExposureRs)) / px);
      let qty = Math.max(0, Math.min(qtyByRisk, qtyByCap));
      let estCharges = 0;
      while (qty > 0) {
        estCharges = Costs?.roundTripSummary
          ? Costs.roundTripSummary(px, px, qty, turnInr, stop).totalFees
          : (root.BCTradePlanner?.estimateDeliveryCharges
            ? root.BCTradePlanner.estimateDeliveryCharges({ buyVal: px * qty, sellVal: px * qty }).total
            : 0);
        if ((qty * px + estCharges) <= remainingExposureRs + 0.01) break;
        qty--;
      }
      if (qty <= 0) {
        reject(REASON_CODES.CASH_EXHAUSTED, `Remaining budget ₹${Math.round(remainingExposureRs).toLocaleString('en-IN')} cannot fund 1 share + charges`);
        continue;
      }

      const positionVal = round2(qty * px);
      const riskRs = round2(qty * rPerShare);
      priRank++;
      slotsLeft--;
      committedExposureRs = round2(committedExposureRs + positionVal + estCharges);
      remainingExposureRs = Math.max(0, round2(maxExposureRs - committedExposureRs));
      openRiskRs = round2(openRiskRs + riskRs);
      reservedSyms.add(sym);
      if (sec) sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;

      reserved.push({
        ...c,
        reserved: true,
        priorityRank: priRank,
        sizing: { qty, positionVal: Math.round(positionVal), riskRs: Math.round(riskRs), riskPctBudget, estCharges: round2(estCharges) },
      });
    }

    return {
      reserved,
      deferred,
      priorityRule: 'opportunityScore DESC -> RS DESC -> riskPct ASC -> signalDate ASC -> symbol ASC',
      afterSnapshot: {
        slotsLeft,
        reservedExposureRs: committedExposureRs,
        remainingExposureRs,
        openRiskRs: round2(openRiskRs),
        sectorCounts,
        exposureUnknown,
      },
    };
  }

  /* ---------- 2d. Canonical Shared Decision Object ---------- */
  const CANONICAL_STATES = Object.freeze([
    'WATCH',
    'AWAITING_TRIGGER',
    'PENDING_NEXT_OPEN',
    'BLOCKED',
    'EXPIRED',
    'OPEN',
    'CLOSED',
  ]);

  function buildDecisionRecord(input = {}) {
    const lab = String(input.lab || 'ALPHA').toUpperCase();
    const book = String(input.book || 'paper').toLowerCase();
    const strategy = String(input.strategy || input.setup || 'UNSPECIFIED');
    const exitPolicy = String(input.exitPolicy || (lab === 'SWING' ? 'rr3_40' : '20d_sma20_be15r'));
    const modelVersion = String(input.modelVersion || '');
    const dataVersion = String(input.dataVersion || '');
    const signalDate = String(input.signalDate || '');
    const symbol = String(input.symbol || '').trim().toUpperCase();
    const id = `${lab}|${book}|${strategy}|${exitPolicy}|${modelVersion || 'na'}|${signalDate || 'na'}|${symbol}`;
    const stateVal = CANONICAL_STATES.includes(input.state) ? input.state : 'WATCH';
    const prevTransitions = Array.isArray(input.transitions) ? input.transitions : [];
    const lastTr = prevTransitions[prevTransitions.length - 1];
    const transitions = lastTr && lastTr.to === stateVal
      ? prevTransitions
      : [...prevTransitions, {
        at: input.at || new Date().toISOString(),
        from: lastTr?.to || null,
        to: stateVal,
        code: String(input.reasonCode || stateVal),
        reason: String(input.reason || ''),
      }];
    const originalPivot = num(input.originalPivot ?? input.pivot);
    const initialStop = num(input.initialStop ?? input.stop);
    const Costs = root.BCLabCosts;
    const pol = Costs?.resolveExecutionPolicy ? Costs.resolveExecutionPolicy(input.policyId) : { policyId: 'EXEC_3PCT_V1', maxChasePct: 3.0 };
    const latestAcceptableEntry = originalPivot > 0
      ? (Costs?.maxChasePrice ? Costs.maxChasePrice(originalPivot, pol.policyId) : round2(originalPivot * 1.03))
      : null;
    return {
      id,
      symbol,
      signalDate,
      lab,
      book,
      strategy,
      exitPolicy,
      policyId: pol.policyId,
      modelVersion,
      dataVersion,
      state: stateVal,
      transitions,
      originalPivot,
      initialStop,
      latestAcceptableEntry,
      invalidation: String(input.invalidation || (initialStop > 0 ? `Close below ${fmtPx(initialStop)}` : '')),
      exitRule: String(input.exitRule || ''),
      expirySessions: finite(input.expirySessions) ? Number(input.expirySessions) : 3,
      resultsDate: String(input.resultsDate || ''),
      strongestPassReason: String(input.strongestPassReason || ''),
      positionSizing: input.positionSizing || null,
      reasons: Array.isArray(input.reasons) ? input.reasons : [],
      blockReasons: Array.isArray(input.blockReasons) ? input.blockReasons : [],
      reasonCodes: Array.isArray(input.reasonCodes) ? input.reasonCodes : [],
      category: input.category || '',
    };
  }

  /* ---------- 3. Independent 5-Component Auto-Paper-Trade Decision ---------- */
  function evaluateAutoTradeDecision(candidate, enriched, weather, opts = {}) {
    const Costs = root.BCLabCosts;
    const pol = Costs?.resolveExecutionPolicy ? Costs.resolveExecutionPolicy(opts.policyId || candidate?.policyId) : { policyId: 'EXEC_3PCT_V1', maxChasePct: 3.0 };
    const capital = finite(opts.capital) ? Number(opts.capital) : 1000000;
    const originalPivot = num(candidate?.originalPivot ?? candidate?.pivot ?? candidate?.trigger);
    const execPx = num(candidate?.execPx ?? candidate?.fillPx ?? originalPivot ?? candidate?.close);
    const stopPx = num(candidate?.initialStop ?? candidate?.stop);
    const alreadyOpen = !!candidate?.alreadyOpen;
    const isConfirmedBreakout = candidate?.status === 'ENTERED_EOD' || candidate?.status === 'ENTERED_NEW';
    const isLiveCross = candidate?.status === 'LIVE_TRIGGER';
    const isFreshSignal = isConfirmedBreakout || isLiveCross;
    const isExpired = candidate?.status === 'EXPIRED';
    const isExtended = candidate?.status === 'EXTENDED' || (num(enriched?.extAbovePivotPct) !== null && enriched.extAbovePivotPct > pol.maxChasePct);
    const maxPerSector = finite(opts.maxPerSector) ? Number(opts.maxPerSector) : 3;
    const sectorOpenCount = finite(opts.sectorOpenCount) ? Number(opts.sectorOpenCount) : 0;
    const openCount = finite(opts.openCount) ? Number(opts.openCount) : undefined;
    const openExposureRs = finite(opts.openExposureRs) ? Number(opts.openExposureRs) : null;
    const eff = opts.effectiveRegime || resolveEffectiveRegime(weather, {
      capital,
      openCount,
      openExposureRs,
      mktUpNow: opts.mktUpNow,
      mktUpKnown: opts.mktUpKnown,
      slotsFree: opts.slotsFree,
    });
    const mkt = eff.marketState;
    const cap = eff.capacityState;
    const riskPctBudget = weather || opts.effectiveRegime ? eff.riskPerTradePct : 0.5;
    const capRs = weather || opts.effectiveRegime ? eff.maxExposureRs : capital;
    const latestAcceptableEntry = originalPivot > 0
      ? (Costs?.maxChasePrice ? Costs.maxChasePrice(originalPivot, pol.policyId) : round2(originalPivot * (1 + pol.maxChasePct / 100)))
      : null;

    // Component 1: Market regime & benchmark filter check (independent of portfolio slots)
    const marketCheck = {
      ok: mkt.allowsNewEntries,
      reasonCode: mkt.reasonCode,
      reason: mkt.reason,
      regimeLabel: mkt.regimeLabel,
      adaptiveState: mkt.adaptiveState,
      stance: mkt.stance,
      exposureCapPct: mkt.exposureCapPct,
      marketFilter: mkt.marketFilter,
    };

    // Component 2: Stock quality check (purely stock-level; never polluted by regime/capacity!)
    const stockHardBlocks = [];
    let stockReasonCode = REASON_CODES.OK;
    const invalidStop = Boolean(enriched?.invalidStop) || (stopPx !== null && (stopPx <= 0 || (execPx > 0 && stopPx >= execPx)));
    const liquidityFail = Boolean(enriched?.liquidityBlocked) || (num(enriched?.turnCr) !== null && num(enriched.turnCr) < 5);
    if (isExtended) {
      stockReasonCode = REASON_CODES.EXTENDED_CHASE;
      stockHardBlocks.push('Extended >3% past pivot — skip chase');
    } else if (enriched?.resultsBlackout) {
      stockReasonCode = REASON_CODES.RESULTS_BLACKOUT;
      stockHardBlocks.push(`Results blackout (${enriched.resultsSoon.days}d away)`);
    } else if (invalidStop) {
      stockReasonCode = REASON_CODES.INVALID_STOP;
      stockHardBlocks.push(`Invalid stop-loss (${stopPx > 0 ? fmtPx(stopPx) : 'missing/non-positive'})`);
    } else if (liquidityFail) {
      stockReasonCode = REASON_CODES.INSUFFICIENT_LIQUIDITY;
      stockHardBlocks.push(`Thin liquidity (₹${num(enriched.turnCr).toFixed(1)} cr/d < ₹5 cr minimum)`);
    } else if (enriched?.trapLevel === 'TRAP RISK') {
      stockReasonCode = REASON_CODES.TRAP_RISK;
      const primaryBlocks = enriched.hardBlockFlags?.length ? enriched.hardBlockFlags : enriched.trapFlags;
      stockHardBlocks.push(`Trap Risk (${primaryBlocks.slice(0, 2).join('; ')})`);
    }
    const cautiousStrictFail = mkt.allowsNewEntries && mkt.exposureCapPct > 0 && mkt.exposureCapPct <= 25 && enriched?.trapLevel === 'CAUTION';
    const stockQualityCheck = {
      ok: stockHardBlocks.length === 0,
      reasonCode: stockReasonCode,
      trapLevel: enriched?.trapLevel || 'UNKNOWN',
      hardBlocks: stockHardBlocks,
      cautions: Array.isArray(enriched?.trapFlags) ? enriched.trapFlags.filter(f => !stockHardBlocks.includes(f)) : [],
      cautiousStrictFail,
    };

    // Component 3: Entry readiness check (purely technical trigger & expiry)
    const entryReadinessCheck = {
      triggered: isFreshSignal,
      confirmedClose: isConfirmedBreakout,
      liveCross: isLiveCross,
      expired: isExpired,
      extended: isExtended,
      status: candidate?.status || 'WATCH',
      reasonCode: isExpired
        ? REASON_CODES.SIGNAL_EXPIRED
        : isExtended
          ? REASON_CODES.EXTENDED_CHASE
          : isConfirmedBreakout
            ? 'SIGNAL_CONFIRMED_PENDING_OPEN'
            : isLiveCross
              ? 'QUOTE_CROSSED_OBSERVATION'
              : REASON_CODES.AWAITING_TRIGGER,
      originalPivot,
      execPx,
      maxChasePx: latestAcceptableEntry,
      stopPx,
      riskPct: originalPivot > 0 && stopPx > 0 && stopPx < originalPivot ? round1(((originalPivot - stopPx) / originalPivot) * 100) : num(candidate?.riskPct),
      technicalLabel: isExpired ? 'Expired setup' : isExtended ? 'Extended (>+3%)' : isConfirmedBreakout ? 'Confirmed breakout' : isLiveCross ? 'Intraday ≥ pivot' : (candidate?.status === 'READY' ? 'Awaiting breakout' : 'Watching base'),
    };

    // Component 4: Portfolio capacity check (independent of market regime & stock quality)
    const sectorBlocked = Boolean(enriched?.sector && sectorOpenCount >= maxPerSector);
    const slotCapExplicit = opts.slotsFree === 0 && !cap.legacyExcess && mkt.allowsNewEntries;
    let capacityReasonCode = cap.reasonCode;
    let capacityReason = cap.reason;
    let capacityOk = cap.allowsNewEntries;
    if (capacityOk && slotCapExplicit) {
      capacityOk = false;
      capacityReasonCode = REASON_CODES.SLOT_CAP;
      capacityReason = `All ${eff.maxSlots} permitted slots occupied`;
    } else if (capacityOk && openExposureRs !== null && capRs > 0 && openExposureRs >= capRs * 0.98) {
      capacityOk = false;
      capacityReasonCode = REASON_CODES.EXPOSURE_CAP;
      capacityReason = `Exposure cap reached (${eff.exposureCapPct}%)`;
    } else if (capacityOk && sectorBlocked) {
      capacityOk = false;
      capacityReasonCode = REASON_CODES.SECTOR_CAP;
      capacityReason = `Sector cap reached (${sectorOpenCount}/${maxPerSector} open in ${enriched.sector})`;
    }
    const capacityCheck = {
      ok: capacityOk,
      reasonCode: capacityOk ? REASON_CODES.OK : capacityReasonCode,
      reason: capacityOk ? '' : capacityReason,
      openCount: cap.openCount,
      maxSlots: cap.maxSlots,
      availableSlots: cap.availableSlots,
      legacyExcess: cap.legacyExcess,
      openExposureRs: cap.openExposureRs,
      maxExposureRs: cap.maxExposureRs,
      sectorOpenCount,
      maxPerSector,
    };

    // Collect EVERY active restriction code honestly
    const reasonCodes = [];
    if (alreadyOpen) reasonCodes.push(REASON_CODES.ALREADY_OPEN);
    if (isExpired) reasonCodes.push(REASON_CODES.SIGNAL_EXPIRED);
    if (!stockQualityCheck.ok) reasonCodes.push(stockQualityCheck.reasonCode);
    if (!mkt.allowsNewEntries) reasonCodes.push(mkt.reasonCode);
    if (mkt.allowsNewEntries && !capacityCheck.ok) reasonCodes.push(capacityCheck.reasonCode);
    if (cautiousStrictFail) reasonCodes.push(REASON_CODES.CAUTION_REGIME_STRICT);
    if (!isFreshSignal && !isExpired && !isExtended && !alreadyOpen) reasonCodes.push(REASON_CODES.AWAITING_TRIGGER);

    // Component 5: Execution permission & 5-section category classification
    let decision = 'HOLD_WATCH';
    let canonicalState = 'WATCH';
    let reasonCode = REASON_CODES.AWAITING_TRIGGER;
    let category = 'WATCHLIST';
    let tone = '';
    const blockReasons = [];
    let activationCondition = '';

    if (alreadyOpen) {
      decision = 'ALREADY_OPEN';
      canonicalState = 'OPEN';
      reasonCode = REASON_CODES.ALREADY_OPEN;
      category = 'EXISTING';
      tone = 'info';
      blockReasons.push('Position already open (no duplicate add)');
      activationCondition = 'Manage existing position stop/exit rules.';
    } else if (isExpired) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'EXPIRED';
      reasonCode = REASON_CODES.SIGNAL_EXPIRED;
      category = 'REJECTED';
      tone = '';
      blockReasons.push('Signal expired before executable fill');
      activationCondition = 'Wait for a fresh base and new valid pivot.';
    } else if (!stockQualityCheck.ok) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = stockQualityCheck.reasonCode;
      category = 'REJECTED';
      tone = 'neg';
      blockReasons.push(...stockQualityCheck.hardBlocks);
      activationCondition = stockQualityCheck.reasonCode === REASON_CODES.EXTENDED_CHASE
        ? 'Wait for a pullback/retest within +3% of pivot.'
        : stockQualityCheck.reasonCode === REASON_CODES.RESULTS_BLACKOUT
          ? 'Re-evaluate after quarterly results announcement clears.'
          : 'Stock-level risk flag must clear before entry.';
    } else if (!mkt.allowsNewEntries) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = mkt.reasonCode;
      category = isFreshSignal ? 'WAITING_CAPACITY' : 'WATCHLIST';
      tone = mkt.reasonCode === REASON_CODES.MARKET_DATA_UNKNOWN ? 'warn' : 'neg';
      blockReasons.push(mkt.reason);
      activationCondition = mkt.reasonCode === REASON_CODES.MARKET_DATA_UNKNOWN
        ? 'Requires ≥200 sessions of market proxy history before enabling entries.'
        : mkt.reasonCode === REASON_CODES.MARKET_FILTER_OFF
          ? 'Market proxy must reclaim above 200 DMA, and all remaining entry checks must pass.'
          : 'Breadth regime must exit Weak (0% cap), and all remaining entry checks must pass.';
    } else if (!capacityCheck.ok) {
      decision = capacityCheck.reasonCode === REASON_CODES.SECTOR_CAP ? 'WAIT_SECTOR' : 'WAIT_SLOT';
      canonicalState = 'BLOCKED';
      reasonCode = capacityCheck.reasonCode;
      category = 'WAITING_CAPACITY';
      tone = 'warn';
      blockReasons.push(capacityCheck.reason);
      activationCondition = capacityCheck.reasonCode === REASON_CODES.LEGACY_EXCESS_SLOTS
        ? `Positions fall below ${eff.maxSlots}, or the permitted position limit increases, and all remaining entry requirements (fresh valid pivot, ≤+3% chase, stop/size) are satisfied.`
        : capacityCheck.reasonCode === REASON_CODES.SECTOR_CAP
          ? `Open positions in ${enriched?.sector || 'sector'} drop below ${maxPerSector}, and entry price remains within +3% of original pivot.`
          : capacityCheck.reasonCode === REASON_CODES.EXPOSURE_CAP
            ? `Open exposure drops below ${eff.exposureCapPct}% cap, and entry price remains valid.`
            : `An open slot becomes available (<${eff.maxSlots} positions) and entry price remains valid before expiry.`;
    } else if (cautiousStrictFail) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = REASON_CODES.CAUTION_REGIME_STRICT;
      category = 'WATCHLIST';
      tone = 'warn';
      blockReasons.push(`Cautious regime (${eff.stance}) requires CLEAN setup (${enriched.trapFlags.slice(0, 2).join('; ')})`);
      activationCondition = 'Stock caution flags clear or market regime improves above 25% cap.';
    } else if (isConfirmedBreakout) {
      decision = 'AUTO_ENTER';
      canonicalState = 'PENDING_NEXT_OPEN';
      reasonCode = 'SIGNAL_CONFIRMED_PENDING_OPEN';
      category = 'ACTIONABLE';
      tone = 'pos';
      activationCondition = 'Execute at next tradable session open if open ≤ +3% above original pivot.';
    } else if (isLiveCross) {
      decision = 'AUTO_ENTER';
      canonicalState = 'AWAITING_TRIGGER';
      reasonCode = 'QUOTE_CROSSED_OBSERVATION';
      category = 'WATCHLIST';
      tone = 'pos';
      activationCondition = 'Confirm daily close above pivot within +3% max chase before queuing next-open entry.';
    } else if (candidate?.status === 'READY') {
      decision = 'ARMED_TRIGGER';
      canonicalState = 'AWAITING_TRIGGER';
      reasonCode = REASON_CODES.AWAITING_TRIGGER;
      category = 'WATCHLIST';
      tone = 'warn';
      activationCondition = originalPivot > 0 ? `Break above ${fmtPx(originalPivot)} (≤ ${fmtPx(latestAcceptableEntry)}) on volume confirmation.` : 'Confirm breakout pivot and volume.';
    } else {
      activationCondition = originalPivot > 0 ? `Tighten toward ${fmtPx(originalPivot)} and break on volume confirmation.` : 'Wait for tighter base and defined pivot.';
    }

    // Situation-aware sizing (uses canonical BCLabCosts when present for Python/JS parity!)
    let sizing = null;
    if (execPx > 0 && stopPx > 0 && stopPx < execPx && riskPctBudget > 0 && stockQualityCheck.ok && mkt.allowsNewEntries && !alreadyOpen && !isExpired) {
      const riskRs = (capital * riskPctBudget) / 100;
      const rPerShare = execPx - stopPx;
      const capPerSlot = eff.maxSlots > 0 ? capRs / eff.maxSlots : capital * 0.1;
      const availCap = openExposureRs !== null ? Math.max(0, capRs - openExposureRs) : capPerSlot;
      const qtyByRisk = Math.floor(riskRs / rPerShare);
      const qtyBySlot = Math.floor(Math.min(capPerSlot, availCap) / execPx);
      const qty = Math.max(0, Math.min(qtyByRisk, qtyBySlot));
      const Costs = root.BCLabCosts;
      const turnInr = (num(enriched?.turnCr) || 10) * 1e7;
      const estCharges = qty > 0
        ? (Costs?.roundTripSummary
          ? Costs.roundTripSummary(execPx, execPx, qty, turnInr, stopPx).totalFees
          : (root.BCTradePlanner?.estimateDeliveryCharges
            ? root.BCTradePlanner.estimateDeliveryCharges({ buyVal: execPx * qty, sellVal: execPx * qty }).total
            : 0))
        : 0;
      sizing = {
        qty,
        positionVal: Math.round(qty * execPx),
        riskRs: Math.round(qty * rPerShare),
        riskPctBudget,
        estCharges,
      };
    }

    const label = decision === 'AUTO_ENTER' ? (canonicalState === 'PENDING_NEXT_OPEN' ? 'PENDING NEXT OPEN' : 'TRIGGER OBSERVED')
      : decision === 'ARMED_TRIGGER' ? 'AWAITING TRIGGER'
        : decision === 'ALREADY_OPEN' ? 'ALREADY OPEN'
          : reasonCode === REASON_CODES.LEGACY_EXCESS_SLOTS ? 'CAPACITY EXCEEDED'
            : decision === 'WAIT_SLOT' ? (reasonCode === REASON_CODES.EXPOSURE_CAP ? 'EXPOSURE CAP' : 'SLOT CAP')
              : decision === 'WAIT_SECTOR' ? 'SECTOR CAP'
                : reasonCode === REASON_CODES.MARKET_DATA_UNKNOWN ? 'MARKET DATA N/A'
                  : reasonCode === REASON_CODES.MARKET_FILTER_OFF ? 'FILTER OFF (≤200D)'
                    : reasonCode === REASON_CODES.REGIME_OFF ? 'REGIME OFF (0%)'
                      : decision === 'SKIP_BLOCKED' ? 'BLOCKED'
                        : 'WATCH';

    const strongestPassReason = blockReasons[0]
      || (enriched?.trapFlags?.[0] || '')
      || '';

    const opportunity = computeOpportunityScore({ ...candidate, originalPivot, stop: stopPx }, enriched, weather);

    return {
      decision,
      canonicalState,
      reasonCode,
      reasonCodes,
      category,
      label,
      tone,
      blockReasons,
      strongestPassReason,
      activationCondition,
      originalPivot,
      latestAcceptableEntry,
      marketCheck,
      stockQualityCheck,
      entryReadinessCheck,
      capacityCheck,
      executionPermission: {
        allowed: decision === 'AUTO_ENTER' && canonicalState === 'PENDING_NEXT_OPEN',
        category,
        primaryReasonCode: reasonCode,
        reasonCodes,
        decision,
        canonicalState,
        activationCondition,
      },
      opportunity,
      effectiveBudget: {
        stance: eff.stance,
        regimeLabel: eff.baseLabel,
        adaptiveState: eff.adaptiveState,
        exposureCapPct: eff.exposureCapPct,
        maxSlots: eff.maxSlots,
        openCount: eff.openCount,
        availableSlots: eff.effectiveSlotsFree,
        riskPerTradePct: eff.riskPerTradePct,
        maxExposureRs: eff.maxExposureRs,
        maxRiskPerTradeRs: eff.maxRiskPerTradeRs,
        legacyExcess: eff.legacyExcess,
        marketAllowsNewEntries: eff.marketAllowsNewEntries,
        capacityAllowsNewEntries: eff.capacityAllowsNewEntries,
        executionAllowed: eff.executionAllowed,
        overrideReasons: eff.overrideReasons,
      },
      sizing,
    };
  }

  /* ---------- 4. Deterministic Senior-Analyst Reasoning Engine (Zero AI) ---------- */
  const SETUP_ALIAS_MAP = [
    [/52W|HIGH52|52WH/, '52WH_BREAKOUT'],
    [/DELIV/, 'DELIV_ACCUM'],
    [/TIGHT/, 'TIGHT10'],
    [/RETEST/, 'RETEST'],
    [/EARLY/, 'EARLY_LEADER'],
    [/PULL/, 'PULLBACK20'],
    [/INSIDE/, 'INSIDE_BAR'],
    [/FAIL/, 'FAILED_BD_REVERSAL'],
    [/VCP/, 'VCP'],
  ];

  function lookupAnalogue(setupName, regimeLabel, analogues) {
    const an = analogues || state.analogues;
    if (!an?.by_setup_regime || !an?.base_rate_by_regime) return null;
    const raw = String(setupName || '').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const reg = an.base_rate_by_regime[regimeLabel] ? regimeLabel : 'Mixed';
    const base = an.base_rate_by_regime[reg];
    const candidates = [raw];
    for (const [re, key] of SETUP_ALIAS_MAP) {
      if (re.test(raw) && !candidates.includes(key)) candidates.push(key);
    }
    for (const key of candidates) {
      const hit = an.by_setup_regime[`${key}|${reg}`];
      if (hit && hit.n > 0) {
        const lift = finite(hit.hit_20_60d) && finite(base?.hit_20_60d)
          ? round1(hit.hit_20_60d - base.hit_20_60d)
          : null;
        return {
          setup: key,
          regime: reg,
          n: hit.n,
          hit20: num(hit.hit_20_60d),
          hit50: num(hit.hit_50_120d),
          hit100: num(hit.hit_100_252d),
          med60: num(hit.med_ret_60d),
          mae60: num(hit.med_mae_60d),
          fail5: num(hit.fail_5d_pct),
          lift,
        };
      }
    }
    return null;
  }

  function synthesizeMarketBrief(weather) {
    if (!weather) return null;
    const fii = weather.fiiNet5d;
    const dii = weather.diiNet5d;
    const chg = weather.chg20_5d;
    const best = weather.bestSetups?.[0] || null;
    const worst = weather.worstSetups?.[0] || null;
    const topTheme = weather.topThemes?.[0] || null;
    const topBuys = (weather.dealsAgg?.topBuys || []).slice(0, 3);
    const topSells = (weather.dealsAgg?.topSells || []).slice(0, 3);

    let headline = '';
    if (weather.vixWarning) {
      headline = `Elevated volatility (VIX ${weather.vix.toFixed(1)}) — cut risk per trade to ${weather.riskPerTradePct}% and wait for tight closes instead of chasing spikes.`;
    } else if (weather.regimeLabel === 'Weak') {
      headline = 'Breadth breakdown — cash preservation wins over breakouts. Monitor tight bases quietly for the next recovery thrust.';
    } else if (weather.regimeLabel === 'EarlyRecovery') {
      headline = 'Early recovery thrust — test leading high-delivery setups selectively with tight stops and partial deployment.';
    } else if (weather.stance === 'FULL OFFENSE') {
      headline = 'Broad risk-on regime — offense unlocked, prioritizing liquid high-delivery bases aligned with institutional flow.';
    } else if (weather.regimeLabel === 'Strong') {
      headline = 'Constructive uptrend with selective pullbacks — deploy steadily into tight pivots and avoid chasing extended leaders.';
    } else if (chg !== null && chg <= -8) {
      headline = 'Mixed tape with rapid 5D breadth deterioration — tighten stops, slash new risk, and demand bulk/delivery confirmation.';
    } else {
      headline = 'Selective, two-way market — skip average setups and only act where price, delivery, and institutional flow agree.';
    }

    let regimeShift = '';
    if (chg !== null && chg <= -8) {
      regimeShift = `Early Warning: 20-DMA breadth fell ${chg.toFixed(1)} pp in 5 sessions — stay alert for regime rollover.`;
    } else if (chg !== null && chg >= 8) {
      regimeShift = `Momentum Thrust: 20-DMA breadth jumped +${chg.toFixed(1)} pp in 5 sessions — breakouts have tailwind.`;
    }

    let flowNarrative = 'FII/DII 5D cash flow pending — relying on breadth and disclosed bulk/block deals.';
    if (fii !== null && dii !== null) {
      if (fii > 0 && dii > 0) flowNarrative = `Broad Institutional Bid: both FII (${fmtCr(fii)}) and DII (${fmtCr(dii)}) bought cash over the last 5 sessions.`;
      else if (fii < 0 && dii > 0) flowNarrative = `Domestic Absorption: DII (${fmtCr(dii)}) is absorbing FII selling (${fmtCr(fii)}) — favor domestic-bid sectors over crowded FII exits.`;
      else if (fii > 0 && dii < 0) flowNarrative = `Foreign-Led Bid: FII (${fmtCr(fii)}) buying while DII (${fmtCr(dii)}) trims — watch large-cap & index leaders.`;
      else if (fii < 0 && dii < 0) flowNarrative = `Broad Cash Distribution: both FII (${fmtCr(fii)}) and DII (${fmtCr(dii)}) sold over 5D — raise entry bar sharply.`;
    }

    const setupPlaybook = best
      ? `Empirically strongest in ${weather.regimeLabel}: ${best.setup.replace(/_/g, ' ')} (${best.lift !== null ? (best.lift >= 0 ? '+' : '') + best.lift + ' pp vs base' : 'top rank'}, med 60D ${best.med60 !== null ? (best.med60 >= 0 ? '+' : '') + best.med60 + '%' : '—'}, med MAE ${best.mae60 ?? '—'}%)${worst ? ` · weakest: ${worst.setup.replace(/_/g, ' ')} (${worst.lift !== null ? (worst.lift >= 0 ? '+' : '') + worst.lift + ' pp' : 'lagging'}).` : '.'}`
      : 'Historical setup-vs-regime matrix loading.';

    const nextActions = [];
    if (weather.exposureCapPct === 0 || weather.regimeLabel === 'Weak') {
      nextActions.push('Pause new paper breakout entries (0% exposure cap) until breadth reclaims Mixed/EarlyRecovery.');
      nextActions.push('Track high-delivery stocks holding near 52W highs so your next-cycle watchlist is ready.');
    } else {
      if (topTheme) nextActions.push(`Focus hunting in ${topTheme.name} (highest multi-signal alignment: ${topTheme.signals.slice(0, 2).join(', ')}).`);
      nextActions.push(`Size each new paper trade at ≤ ${weather.riskPerTradePct}% risk (max ${weather.maxSlots} slots, ${weather.exposureCapPct}% cap, max 3/sector).`);
      if (topBuys.length) nextActions.push(`Inspect net 30D accumulation: ${topBuys.map(x => `${x.symbol} (${fmtCr(x.netDirectionalCr)})`).join(', ')}.`);
    }
    if (topSells.length) {
      nextActions.push(`Watch out for net institutional selling in: ${topSells.map(x => `${x.symbol} (${fmtCr(x.netDirectionalCr)})`).join(', ')}.`);
    }

    return {
      headline,
      regimeShift,
      flowNarrative,
      setupPlaybook,
      distributionWatch: topSells,
      nextActions: nextActions.slice(0, 4),
    };
  }

  function buildStockThesis(sym, candidate, enriched, decision, weather, analogues) {
    const clean = String(sym || '').trim().toUpperCase();
    const setup = candidate?.setup || candidate?.primary_setup || '';
    const regLbl = weather?.regimeLabel || 'Mixed';
    const analogue = lookupAnalogue(setup, regLbl, analogues);
    const pivot = num(candidate?.pivot ?? candidate?.trigger ?? candidate?.close);
    const stop = num(candidate?.stop);
    const Costs = root.BCLabCosts;
    const maxChase = pivot > 0
      ? (Costs?.maxChasePrice ? Costs.maxChasePrice(pivot, candidate?.policyId) : round2(pivot * 1.03))
      : null;
    const riskPct = pivot > 0 && stop > 0 && stop < pivot ? round1(((pivot - stop) / pivot) * 100) : num(candidate?.riskPct);

    // Devil's Advocate: actively seek contradictions between technicals, flows, fundamentals, and regime
    const devilsAdvocate = [];
    if (enriched?.resultsBlackout) devilsAdvocate.push(`Binary gap risk: results due in ${enriched.resultsSoon.days}d (${enriched.resultsSoon.date}) — technical stops cannot protect against overnight gaps.`);
    if (enriched?.dealNetCr !== null && enriched.dealNetCr < -5) devilsAdvocate.push(`Smart-money conflict: price looks constructive, yet net 30D bulk/block flow is ${fmtCr(enriched.dealNetCr)}.`);
    if (enriched?.extAbovePivotPct !== null && enriched.extAbovePivotPct > 3.5) devilsAdvocate.push(`Chase risk: already +${enriched.extAbovePivotPct}% past pivot — buying late raises odds of a shakeout back toward ${fmtPx(pivot)}.`);
    if (enriched?.delivDelta !== null && enriched.delivDelta <= -3) devilsAdvocate.push(`Participation fade: 20D delivery cooled ${enriched.delivDelta.toFixed(1)} pp — watch for low-conviction supply.`);
    if (enriched?.turnCr !== null && enriched.turnCr < 5) devilsAdvocate.push(`Thin liquidity (₹${enriched.turnCr.toFixed(1)} cr/day) increases slippage and gap risk.`);
    if (riskPct !== null && riskPct > 10) devilsAdvocate.push(`Wide base stop (−${riskPct.toFixed(1)}%) forces smaller share sizing to keep ₹ risk fixed.`);
    if (enriched?.earningsSummary?.highSeverityCount > 0) devilsAdvocate.push(`${enriched.earningsSummary.highSeverityCount} high-severity earnings/governance warning(s) flagged.`);
    if (weather?.chg20_5d !== null && weather.chg20_5d <= -8) devilsAdvocate.push(`Tape headwind: 20-DMA breadth dropped ${weather.chg20_5d.toFixed(1)} pp in 5D — breakouts fail faster in fading breadth.`);
    if (enriched?.sector && !enriched.fpiMatch && !enriched.grpMatch && weather?.topThemes?.length) {
      devilsAdvocate.push(`Solo name: ${enriched.sector} is not currently leading FPI inflows or RRG quadrants.`);
    }
    if (analogue?.fail5 !== null && analogue?.fail5 >= 25) {
      devilsAdvocate.push(`Historical whip risk: ${analogue.setup.replace(/_/g, ' ')} saw ${analogue.fail5.toFixed(1)}% 5-day pivot failures in ${analogue.regime} regimes.`);
    }

    let verdict = 'Monitor setup';
    let verdictTone = '';
    if (decision?.decision === 'ALREADY_OPEN') { verdict = 'Already held — manage stop, do not add'; verdictTone = 'info'; }
    else if (candidate?.status === 'EXTENDED') { verdict = 'Skip / Extended — wait for pullback or retest'; verdictTone = 'warn'; }
    else if (decision?.decision === 'SKIP_BLOCKED') { verdict = `Skip / Blocked — ${decision.blockReasons[0] || 'risk gate triggered'}`; verdictTone = 'neg'; }
    else if (decision?.decision === 'WAIT_SECTOR' || decision?.decision === 'WAIT_SLOT') { verdict = `Wait — ${decision.blockReasons[0] || 'capacity cap'}`; verdictTone = 'warn'; }
    else if (decision?.decision === 'AUTO_ENTER' && (enriched?.positives?.length || 0) >= 2 && devilsAdvocate.length <= 1) {
      verdict = 'High-alignment breakout (paper-eligible)';
      verdictTone = 'pos';
    } else if (decision?.decision === 'AUTO_ENTER' && enriched?.dealNetCr !== null && enriched.dealNetCr < -5) {
      verdict = 'Conflicted breakout — chart strong vs deal selling';
      verdictTone = 'warn';
    } else if (decision?.decision === 'AUTO_ENTER') {
      verdict = 'Active signal — verify volume & follow stop';
      verdictTone = 'pos';
    } else if (decision?.decision === 'ARMED_TRIGGER') {
      verdict = devilsAdvocate.length >= 2 ? 'Pre-breakout with caveats — stay selective' : 'Armed tight base — wait for clean trigger';
      verdictTone = 'warn';
    }

    const whyBits = [];
    if (enriched?.positives?.length) whyBits.push(enriched.positives.slice(0, 3).join('; '));
    if (analogue) {
      const liftTxt = analogue.lift !== null ? ` (${analogue.lift >= 0 ? '+' : ''}${analogue.lift} pp vs ${analogue.regime} base)` : '';
      whyBits.push(`2013–23 ${analogue.setup.replace(/_/g, ' ')}: ${analogue.hit20 ?? '—'}% touched +20%/60d${liftTxt}, med MAE ${analogue.mae60 ?? '—'}% (n=${analogue.n})`);
    }
    if (enriched?.earningsSummary?.driver) whyBits.push(enriched.earningsSummary.driver);
    const whyNow = whyBits.join(' · ') || 'Qualified by technical screen; awaiting additional smart-money/filing confirmation.';

    let playbook = '';
    if (decision?.decision === 'SKIP_BLOCKED' || decision?.decision === 'WAIT_SLOT' || decision?.decision === 'WAIT_SECTOR') {
      playbook = `Hold off for now (${decision.blockReasons.join('; ')}). Re-evaluate once cleared.`;
    } else if (pivot > 0 && stop > 0) {
      const szTxt = decision?.sizing?.qty > 0
        ? `paper size ${decision.sizing.qty.toLocaleString('en-IN')} sh (risk ₹${decision.sizing.riskRs.toLocaleString('en-IN')}${decision.sizing.estCharges ? `, est. costs ₹${Math.round(decision.sizing.estCharges)}` : ''})`
        : 'check position size';
      playbook = `If price confirms ≥ ${fmtPx(pivot)} (chase ≤ ${fmtPx(maxChase)}) → ${szTxt} · Invalid < ${fmtPx(stop)}${riskPct !== null ? ` (−${riskPct.toFixed(1)}%)` : ''}.`;
    } else {
      playbook = 'Wait for verified pivot and stop levels before sizing.';
    }

    return {
      symbol: clean,
      verdict,
      verdictTone,
      whyNow,
      devilsAdvocate: devilsAdvocate.slice(0, 3),
      playbook,
      analogue,
    };
  }

  function computeCrossLabBrief(monSnap, brainCtx) {
    const dualEntered = [];
    const dualWatching = [];
    const divergenceAlerts = [];
    const sectorCounts = {};
    const dealsBySym = brainCtx?.dealsAgg?.bySymbol || new Map();
    const events = brainCtx?.events || [];
    const refDate = brainCtx?.weather?.asOf || '';

    for (const r of (monSnap?.combined || [])) {
      const d = dealsBySym.get?.(r.symbol);
      const resSoon = findUpcomingResultsDays(r.symbol, events, refDate);
      if (r.bothEntered) dualEntered.push(r.symbol);
      else if (r.bothPresent) {
        const aLbl = r.alpha?.entered ? 'ALPHA entered' : 'ALPHA watching';
        const sLbl = r.swing?.entered ? 'Swing entered' : 'Swing waiting';
        dualWatching.push({ symbol: r.symbol, note: `${aLbl} / ${sLbl}` });
      }
      if ((r.alpha?.entered || r.swing?.entered || r.bothPresent)) {
        if (d && d.netDirectionalCr <= -5) divergenceAlerts.push(`${r.symbol}: Net bulk/block selling ${fmtCr(d.netDirectionalCr)}`);
        else if (resSoon && resSoon.days <= 7) divergenceAlerts.push(`${r.symbol}: Results in ${resSoon.days}d (${resSoon.date})`);
      }
      if (r.alpha?.entered || r.swing?.entered) {
        const sec = resolveSector(r.symbol, brainCtx?.taxonomy);
        if (sec) sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;
      }
    }
    return { dualEntered, dualWatching: dualWatching.slice(0, 5), divergenceAlerts: divergenceAlerts.slice(0, 5), sectorCounts };
  }

  /* ---------- Async Loader ---------- */
  async function ensureLoaded(force = false, request = null) {
    if (state.loading || typeof root.fetch !== 'function') return state;
    if (!force && state.loaded && (Date.now() - state.lastFetchMs) < 10 * 60 * 1000) return state;
    state.loading = true;
    state.lastFetchMs = Date.now();
    const getJson = url => (request ? request(url) : root.fetch(url, { cache: 'no-store' })).then(r => (r.ok ? r.json() : null)).catch(() => null);
    try {
      const [fpi, fii, grp, an, tax, deals, ev, picks, lf] = await Promise.all([
        getJson('./data/fpi-sectors.json'),
        getJson('./data/fii-dii-activity.json'),
        getJson('./eod/groups.json'),
        getJson('./alpha/reports/analogues_index.json'),
        getJson('./data/india-taxonomy.json'),
        getJson('./data/live-deals.json'),
        getJson('./data/live-events.json'),
        getJson('./data/daily_picks.json'),
        getJson('./data/live-fundamentals.json'),
      ]);
      if (fpi?.rollups) state.fpiSectors = fpi;
      if (Array.isArray(fii?.rows)) state.fiiDii = fii;
      if (grp) state.groups = grp;
      if (an?.by_setup_regime) state.analogues = an;
      if (tax?.map) state.taxonomy = tax;
      if (Array.isArray(deals?.rows)) { state.deals = deals; state.dealsAggCacheKey = ''; }
      if (Array.isArray(ev?.events)) state.events = ev;
      if (picks?.schema === 2) state.picks = picks;
      if (lf && (lf.q || lf.h)) state.liveFund = lf;
      state.loaded = true;
      try { root.dispatchEvent?.(new CustomEvent('bc-lab-brain-ready')); } catch {}
    } finally {
      state.loading = false;
    }
    return state;
  }

  function buildPicksMetaMap(picks) {
    const map = new Map();
    const add = list => {
      const arr = Array.isArray(list) ? list : (Array.isArray(list?.picks) ? list.picks : []);
      for (const r of arr) {
        const s = String(r?.symbol || '').toUpperCase();
        if (!s) continue;
        map.set(s, { ...(map.get(s) || {}), ...r });
      }
    };
    if (picks) {
      add(picks.emerging_before_breakout);
      add(picks.technical_alpha);
      add(picks.high_confluence);
    }
    return map;
  }

  function getContext(picksOverride = null) {
    const picks = picksOverride || state.picks;
    const dealsRows = state.deals?.rows || root.BC?.getAllDeals?.() || [];
    const weather = computeMarketWeather({
      picks,
      analogues: state.analogues,
      fpiSectors: state.fpiSectors,
      fiiDii: state.fiiDii,
      groups: state.groups,
      taxonomy: state.taxonomy,
      dealsRows,
    });
    const events = state.events?.events || root.BC?.getEventsSnapshot?.()?.events || [];
    const mc = root.BC?.getMcSnapshot?.() || null;
    return {
      loaded: state.loaded,
      weather,
      brief: synthesizeMarketBrief(weather),
      analogues: state.analogues,
      dealsAgg: weather.dealsAgg,
      taxonomy: state.taxonomy,
      events,
      mc,
      liveFund: state.liveFund,
      picksMetaMap: buildPicksMetaMap(picks),
    };
  }

  /* ---------- Reusable HTML Widgets ---------- */
  function renderBrainBadgesHTML(enriched, decision, opts = {}) {
    const bits = [];
    if (decision && opts.showDecision !== false) {
      const cls = decision.tone || '';
      const title = decision.blockReasons?.length ? ` title="${esc(decision.blockReasons.join(' · '))}"` : '';
      bits.push(`<span class="bc-pill ${cls}"${title}>${esc(decision.label)}</span>`);
    }
    if (enriched) {
      const tCls = enriched.trapLevel === 'CLEAN' ? 'pos' : (enriched.trapLevel === 'CAUTION' ? 'warn' : 'neg');
      const tTitle = enriched.trapFlags?.length ? ` title="${esc(enriched.trapFlags.join(' · '))}"` : ' title="No active rule-based trap flags"';
      bits.push(`<span class="bc-pill ${tCls}"${tTitle}>${esc(enriched.trapLevel)}</span>`);
      if (enriched.dealNetCr !== null && Math.abs(enriched.dealNetCr) >= 1) {
        bits.push(`<span class="bc-pill ${enriched.dealNetCr > 0 ? 'pos' : 'neg'}">Deals ${esc(fmtCr(enriched.dealNetCr))}</span>`);
      }
      if (enriched.deliv20 !== null) {
        const dStr = enriched.delivDelta !== null ? ` (${enriched.delivDelta >= 0 ? '+' : ''}${enriched.delivDelta.toFixed(1)}pp)` : '';
        bits.push(`<span class="bc-pill ${enriched.deliv20 >= 45 && (enriched.delivDelta ?? 0) > -3 ? 'info' : ''}">Deliv ${enriched.deliv20.toFixed(0)}%${esc(dStr)}</span>`);
      }
      if (enriched.resultsSoon) {
        bits.push(`<span class="bc-pill ${enriched.resultsBlackout ? 'neg' : 'warn'}">Results ${enriched.resultsSoon.days}d</span>`);
      }
      if (enriched.fpiMatch) {
        bits.push(`<span class="bc-pill info">FPI+ ${esc(enriched.fpiMatch.sector.split(/[\s-]+/)[0])}</span>`);
      } else if (enriched.grpMatch) {
        bits.push(`<span class="bc-pill info">RRG ${esc(enriched.grpMatch.quadrant || 'RS')}</span>`);
      }
    }
    if (decision?.sizing?.qty > 0 && opts.showSizing !== false) {
      bits.push(`<span class="lb-size-chip">Size: <b>${decision.sizing.qty.toLocaleString('en-IN')} sh</b> · Risk ₹${decision.sizing.riskRs.toLocaleString('en-IN')}</span>`);
    }
    return bits.length ? `<div class="lb-badge-row">${bits.join('')}</div>` : '';
  }

  function renderThesisBlockHTML(thesis, opts = {}) {
    if (!thesis) return '';
    const da = thesis.devilsAdvocate?.length
      ? `<div class="lb-thesis-da"><strong>Devil's Advocate:</strong> ${esc(thesis.devilsAdvocate.join(' · '))}</div>`
      : '';
    return `<div class="lb-thesis${opts.compact ? ' is-compact' : ''}">
      <div class="lb-thesis-verdict"><span class="bc-pill ${thesis.verdictTone || ''}">${esc(thesis.verdict)}</span></div>
      ${opts.compact ? '' : `<div class="lb-thesis-line"><strong>Why:</strong> ${esc(thesis.whyNow)}</div>`}
      ${da}
      <div class="lb-thesis-play"><strong>Playbook:</strong> ${esc(thesis.playbook)}</div>
    </div>`;
  }

  function renderAnalystBriefHTML(brief, crossLab = null, opts = {}) {
    if (!brief) return '';
    const actionsHtml = (brief.nextActions || []).map(a => `<li>${esc(a)}</li>`).join('');
    const dualTxt = crossLab?.dualEntered?.length
      ? `<span class="bc-pill pos">Dual-Lab Triggered: ${esc(crossLab.dualEntered.slice(0, 4).join(', '))}</span>`
      : crossLab?.dualWatching?.length
        ? `<span class="bc-pill info">Dual-Lab Overlap: ${crossLab.dualWatching.length} (${esc(crossLab.dualWatching.slice(0, 2).map(x => x.symbol).join(', '))})</span>`
        : '';
    const divHtml = crossLab?.divergenceAlerts?.length
      ? `<div class="lb-brief-alert"><strong>Active Conflict Alerts:</strong> ${esc(crossLab.divergenceAlerts.join(' · '))}</div>`
      : '';
    return `<section class="bc-panel lb-brief" id="${esc(opts.id || 'lbAnalystBrief')}">
      <div class="lb-brief-head">
        <div>
          <div class="bc-eyebrow">DETERMINISTIC ANALYST BRIEF · RULES + EMPIRICAL HISTORY (NO AI / NO GUESSING)</div>
          <h3>${esc(brief.headline)}</h3>
        </div>
        ${dualTxt}
      </div>
      ${brief.regimeShift ? `<div class="lb-brief-shift">${esc(brief.regimeShift)}</div>` : ''}
      <div class="lb-brief-grid">
        <div><small>Institutional Flow Read</small><p>${esc(brief.flowNarrative)}</p></div>
        <div><small>Historical Setup Edge</small><p>${esc(brief.setupPlaybook)}</p></div>
        <div><small>Ranked Next Actions</small><ul>${actionsHtml}</ul></div>
      </div>
      ${divHtml}
    </section>`;
  }

  function renderTacticalGateHTML(weather, opts = {}) {
    if (!weather) return '';
    const brief = opts.brief || synthesizeMarketBrief(weather);
    const fiiStr = weather.fiiNet5d !== null ? `FII 5D ${fmtCr(weather.fiiNet5d)}` : 'FII 5D —';
    const diiStr = weather.diiNet5d !== null ? `DII 5D ${fmtCr(weather.diiNet5d)}` : 'DII 5D —';
    const vixStr = weather.vix !== null ? `VIX ${weather.vix.toFixed(1)}${weather.vixBand ? ` (${weather.vixBand})` : ''}` : 'VIX —';
    const topSetup = weather.bestSetups?.[0];
    const topTheme = weather.topThemes?.[0];
    const mktNote = opts.mktUpNow === false ? ' · Swing 200-DMA proxy: CASH' : (opts.mktUpNow === true ? ' · Swing 200-DMA proxy: ON' : '');
    return `<section class="bc-panel lb-tac-gate" id="${esc(opts.id || 'swingTacGate')}">
      <div class="lb-tac-row">
        <div class="lb-tac-main">
          <span class="lb-tac-eyebrow">TACTICAL REGIME GATE</span>
          <span class="bc-pill ${weather.tone}">${esc(weather.stance)}</span>
          <span class="lb-tac-stat"><b>${weather.exposureCapPct}%</b> cap · Max <b>${weather.maxSlots}</b> slots · <b>${weather.riskPerTradePct}%</b> risk/trade</span>
        </div>
        <div class="lb-tac-meta">
          <span>${esc(fiiStr)}</span>
          <span>${esc(diiStr)}</span>
          <span class="${weather.vixWarning ? 'bc-neg' : ''}">${esc(vixStr)}</span>
          ${topTheme ? `<span>Leader: <b>${esc(topTheme.name)}</b></span>` : ''}
          ${topSetup ? `<span>Best fit: <b>${esc(topSetup.setup.replace(/_/g, ' '))}</b></span>` : ''}
          <span class="muted">${esc(weather.asOf || '—')}${esc(mktNote)}</span>
        </div>
      </div>
      ${brief ? `<div class="lb-tac-read">${esc(brief.regimeShift ? brief.regimeShift + ' · ' : '')}${esc(brief.headline)}</div>` : ''}
    </section>`;
  }

  function renderMarketWeatherHTML(weather, opts = {}) {
    if (!weather) return '';
    const base = weather.baseRegime;
    const fiiTxt = weather.fiiNet5d !== null ? `FII 5D ${fmtCr(weather.fiiNet5d)} · DII 5D ${fmtCr(weather.diiNet5d)}` : 'FII/DII daily cash flow pending';
    const bestHtml = (weather.bestSetups || []).map(s => `<span class="bc-pill pos">${esc(s.setup.replace(/_/g, ' '))} ${s.lift !== null ? (s.lift >= 0 ? '+' : '') + s.lift + ' pp' : ''}</span>`).join(' ');
    const worstHtml = (weather.worstSetups || []).map(s => `<span class="bc-pill neg">${esc(s.setup.replace(/_/g, ' '))} ${s.lift !== null ? (s.lift >= 0 ? '+' : '') + s.lift + ' pp' : ''}</span>`).join(' ');
    const dealsChips = (weather.dealsAgg?.topBuys || []).slice(0, 5).map(d => `<button type="button" class="lb-deal-chip" data-lb-stock="${esc(d.symbol)}"><strong>${esc(d.symbol)}</strong> <span class="bc-pos">${fmtCr(d.netDirectionalCr)}</span></button>`).join('');
    const sellChips = (weather.dealsAgg?.topSells || []).slice(0, 4).map(d => `<button type="button" class="lb-deal-chip is-sell" data-lb-stock="${esc(d.symbol)}"><strong>${esc(d.symbol)}</strong> <span class="bc-neg">${fmtCr(d.netDirectionalCr)}</span></button>`).join('');
    const themeRows = (weather.topThemes || []).slice(0, 5).map(t => `<div class="lb-theme-row">
      <strong>${esc(t.name)}</strong>
      <span class="lb-theme-sigs">${t.signals.map(s => `<span class="bc-pill">${esc(s)}</span>`).join(' ')}</span>
    </div>`).join('');

    return `<section class="bc-panel lb-weather" id="${esc(opts.id || 'lbMarketWeather')}">
      <div class="bc-panel-head">
        <div>
          <div class="bc-eyebrow">SITUATIONAL MARKET WEATHER · ${esc(weather.asOf || '—')} · SIMULATED PAPER ENGINE</div>
          <h2>${esc(weather.stance)} <span class="bc-pill ${weather.tone}">${weather.exposureCapPct}% Cap · Max ${weather.maxSlots} Slots · ${weather.riskPerTradePct}% Risk/Trade</span></h2>
          <p class="bc-sub">${esc(weather.reasons.join(' · ') || 'Evaluating breadth & institutional context…')}</p>
        </div>
        <span class="bc-pill ${weather.exposureCapPct === 0 || weather.regimeLabel === 'Weak' ? 'neg' : 'info'}">Auto-Paper: ${weather.exposureCapPct === 0 || weather.regimeLabel === 'Weak' ? 'CASH PAUSE' : 'ACTIVE'}</span>
      </div>
      <div class="lb-weather-grid">
        <div class="lb-w-card">
          <h3>Analogue Outlook (${esc(weather.regimeLabel)} Regime)</h3>
          ${base ? `<div class="lb-w-kpi"><strong>${base.hit20 ?? '—'}%</strong><span>hit +20% / 60d (n=${base.n.toLocaleString('en-IN')})</span></div>
          <small class="muted">Med 60D ${base.med60 >= 0 ? '+' : ''}${base.med60 ?? '—'}% · Med MAE ${base.mae60 ?? '—'}% · +100%/252d ${base.hit100 ?? '—'}%</small>` : '<small class="muted">Loading 2013–2023 regime analogue matrix…</small>'}
          <div class="lb-setup-pills"><small>Best:</small> ${bestHtml || '<span class="muted">—</span>'}</div>
          <div class="lb-setup-pills"><small>Avoid:</small> ${worstHtml || '<span class="muted">—</span>'}</div>
        </div>
        <div class="lb-w-card">
          <h3>Triple-Check Theme Rotation</h3>
          ${themeRows || '<small class="muted">Loading NSDL FPI sectors, RRG groups &amp; sector block deals…</small>'}
          <small class="muted" style="display:block;margin-top:4px">${esc(fiiTxt)}${weather.fpiDate ? ` · NSDL ${esc(weather.fpiDate)}` : ''}</small>
        </div>
        <div class="lb-w-card">
          <h3>Bulk &amp; Block Flow (30D Net)</h3>
          <small class="muted">Cross-exchange dupes &amp; intraday flips stripped (${weather.dealsAgg?.mirroredRemoved || 0} dupes removed)</small>
          <div class="lb-deal-grid">${dealsChips || '<small class="muted">No net directional bulk/block buys loaded yet.</small>'}</div>
          ${sellChips ? `<small class="muted" style="margin-top:4px">Net distribution (caution):</small><div class="lb-deal-grid">${sellChips}</div>` : ''}
          ${weather.dealsAgg?.latestDealDate ? `<small class="muted">Latest deal feed: ${esc(weather.dealsAgg.latestDealDate)}</small>` : ''}
        </div>
      </div>
    </section>`;
  }

  function renderRiskDashboardHTML(effRegime, opts = {}) {
    if (!effRegime) return '';
    const mkt = effRegime.marketState || effRegime;
    const cap = effRegime.capacityState || effRegime;
    const labLbl = String(opts.lab || 'LAB').toUpperCase();
    const id = String(opts.id || (labLbl === 'SWING' ? 'swingRiskDashboard' : 'alphaRiskDashboard'));
    const adaptiveTxt = String(mkt.adaptiveState || effRegime.adaptiveState || mkt.regimeLabel || 'Unknown');
    const shortRegime = /deteriorat/i.test(adaptiveTxt)
      ? 'Deteriorating'
      : adaptiveTxt.replace(/\s+market$/i, '') || mkt.regimeLabel || 'Unknown';
    const chgVal = finite(mkt.chg20_5d) ? Number(mkt.chg20_5d) : null;
    const chgStr = chgVal !== null ? `${chgVal >= 0 ? '+' : ''}${chgVal.toFixed(1)} pp` : '—';
    const chgCls = chgVal === null ? '' : (chgVal <= -8 ? 'bc-neg' : (chgVal >= 5 ? 'bc-pos' : ''));
    const maxExpPct = finite(mkt.exposureCapPct) ? Number(mkt.exposureCapPct) : 0;
    const maxSlots = finite(cap.maxSlots) ? Number(cap.maxSlots) : (finite(mkt.maxSlots) ? Number(mkt.maxSlots) : 0);
    const openCount = finite(cap.openCount) ? Number(cap.openCount) : 0;
    const availSlots = finite(cap.availableSlots) ? Number(cap.availableSlots) : (finite(effRegime.effectiveSlotsFree) ? Number(effRegime.effectiveSlotsFree) : 0);
    const riskPct = finite(mkt.riskPerTradePct) ? Number(mkt.riskPerTradePct) : 0;

    let bannerTitle = 'EXECUTION ACTIVE';
    let bannerTone = 'pos';
    let bannerBody = `${availSlots} slot(s) available within the ${maxExpPct}% exposure cap (${effRegime.maxExposureRs ? '₹' + Math.round(effRegime.maxExposureRs).toLocaleString('en-IN') : '—'}). New entries still require confirmed triggers and clean stock-level checks.`;
    if (mkt.reasonCode === REASON_CODES.MARKET_DATA_UNKNOWN) {
      bannerTitle = 'NEW ENTRIES PAUSED · MARKET DATA UNAVAILABLE';
      bannerTone = 'warn';
      bannerBody = 'Market proxy lacks sufficient history (≥200 sessions). Continue tracking setups until verified market history loads.';
    } else if (mkt.reasonCode === REASON_CODES.MARKET_FILTER_OFF) {
      bannerTitle = 'CASH PRESERVATION · BELOW 200 DMA';
      bannerTone = 'neg';
      bannerBody = 'Market proxy is below 200 DMA (0% exposure cap). Continue monitoring high-quality setups and managing existing exits.';
    } else if (mkt.reasonCode === REASON_CODES.REGIME_OFF || maxExpPct === 0) {
      bannerTitle = 'CASH PRESERVATION · WEAK REGIME';
      bannerTone = 'neg';
      bannerBody = 'Broad market breadth is Weak (0% exposure cap). Opportunity discovery stays active while new entries remain paused.';
    } else if (cap.reasonCode === REASON_CODES.LEGACY_EXCESS_SLOTS || cap.legacyExcess) {
      bannerTitle = 'NEW ENTRIES PAUSED';
      bannerTone = 'warn';
      bannerBody = `Existing positions (${openCount}) exceed the current ${maxSlots}-position limit. Continue monitoring qualified setups and managing existing exits.`;
    } else if (cap.reasonCode === REASON_CODES.SLOT_CAP || availSlots === 0) {
      bannerTitle = 'NEW ENTRIES PAUSED · ALL SLOTS OCCUPIED';
      bannerTone = 'warn';
      bannerBody = `All ${maxSlots} permitted positions are currently occupied (${openCount} / ${maxSlots}). Continue monitoring qualified setups and managing existing exits.`;
    } else if (cap.reasonCode === REASON_CODES.EXPOSURE_CAP) {
      bannerTitle = 'NEW ENTRIES PAUSED · EXPOSURE CAP REACHED';
      bannerTone = 'warn';
      bannerBody = `Open exposure has reached the ${maxExpPct}% cap. Continue monitoring qualified setups and managing existing exits.`;
    }

    const posSubtitle = opts.posSourceLabel || (labLbl === 'SWING' ? 'Simulated book' : 'Filled + pending');
    return `<section class="bc-panel rd-panel" id="${esc(id)}" aria-label="${esc(labLbl)} risk dashboard">
      <div class="rd-head">
        <div>
          <div class="bc-eyebrow">MARKET CONDITIONS · ${esc(labLbl)} RISK ENGINE · ${esc(effRegime.asOf || '—')}</div>
          <span class="rd-meta muted">Regime: ${esc(mkt.regimeLabel || 'Unknown')}${mkt.vix !== null ? ` · VIX ${mkt.vix.toFixed(1)}` : ''} · Experimental ranking active</span>
        </div>
        <span class="bc-pill ${bannerTone}">${esc(mkt.allowsNewEntries ? `${maxExpPct}% Cap` : mkt.reasonCode)}</span>
      </div>
      <div class="rd-grid">
        <div class="rd-cell"><small>Regime</small><strong>${esc(shortRegime)}</strong><span>${esc(mkt.regimeLabel || 'Unknown')}</span></div>
        <div class="rd-cell"><small>Market filter</small><strong>${esc(mkt.marketFilter || '—')}</strong><span>${mkt.mktUpKnown === false ? 'HISTORY MISSING' : (mkt.mktUpNow === false ? 'FILTER OFF' : 'TREND CHECK')}</span></div>
        <div class="rd-cell"><small>Breadth change</small><strong class="${chgCls}">${esc(chgStr)}</strong><span>5D Δ % &gt; 20 DMA</span></div>
        <div class="rd-cell"><small>Maximum exposure</small><strong>${maxExpPct}%</strong><span>₹${Math.round(effRegime.maxExposureRs || 0).toLocaleString('en-IN')}</span></div>
        <div class="rd-cell"><small>Maximum positions</small><strong>${maxSlots}</strong><span>Regime-gated</span></div>
        <div class="rd-cell"><small>Current positions</small><strong>${openCount}</strong><span>${esc(posSubtitle)}</span></div>
        <div class="rd-cell"><small>Available slots</small><strong class="${availSlots > 0 ? 'bc-pos' : 'bc-warn'}">${availSlots}</strong><span>${cap.legacyExcess ? 'EXCESS OPEN' : (availSlots > 0 ? 'OPEN CAPACITY' : 'FULL')}</span></div>
        <div class="rd-cell"><small>Risk per trade</small><strong>${riskPct.toFixed(2)}%</strong><span>₹${Math.round(effRegime.maxRiskPerTradeRs || 0).toLocaleString('en-IN')}</span></div>
      </div>
      <div class="rd-banner is-${esc(bannerTone)}">
        <strong>${esc(bannerTitle)}</strong>
        <span>${esc(bannerBody)}</span>
      </div>
    </section>`;
  }

  return {
    REVISION: 't1-lab-brain-r6',
    CANONICAL_STATES,
    REASON_CODES,
    OPPORTUNITY_WEIGHTS,
    sectorMatches,
    getDealsAgg,
    computeMarketWeather,
    computeOpportunityScore,
    resolveEffectiveRegime,
    buildBookSnapshot,
    compareAllocationPriority,
    allocateConfirmedCandidates,
    buildDecisionRecord,
    enrichStock,
    evaluateAutoTradeDecision,
    lookupAnalogue,
    synthesizeMarketBrief,
    buildStockThesis,
    computeCrossLabBrief,
    ensureLoaded,
    getContext,
    renderBrainBadgesHTML,
    renderThesisBlockHTML,
    renderAnalystBriefHTML,
    renderTacticalGateHTML,
    renderMarketWeatherHTML,
    renderRiskDashboardHTML,
    fmtCr,
    fmtPx,
  };
});
