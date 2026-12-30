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

    // India VIX caution check (never fabricates missing VIX)
    const vix = num(bench?.indiaVix?.last ?? bench?.indiaVix?.price ?? bench?.indiaVix?.close);
    const vixBand = String(bench?.indiaVix?.band || '');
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
    const isRejectedLane = ['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR'].includes(setupKey);
    if (resultsBlackout) {
      const m = `Results in ${resultsSoon.days}d (${resultsSoon.date})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (extAbovePivotPct !== null && extAbovePivotPct > 3.0) {
      const m = `Extended +${extAbovePivotPct}% past pivot (max +3.0% chase)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (turnCr !== null && turnCr < 5) {
      const m = `Thin liquidity (₹${turnCr.toFixed(1)} cr/d)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (riskPct !== null && riskPct > 10) {
      const m = `Wide stop risk (${riskPct.toFixed(1)}%)`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (delivDelta !== null && delivDelta <= -3) trapFlags.push(`Delivery cooling (${delivDelta.toFixed(1)} pp)`);
    if (dealNetCr !== null && dealNetCr <= -5) {
      const m = `Net bulk/block selling (${fmtCr(dealNetCr)})`;
      trapFlags.push(m); hardBlockFlags.push(m);
    }
    if (weather && !weather.allowNewEntries) {
      const m = `Weak breadth regime (0% cap)`;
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
      trapLevel,
      positives,
    };
  }

  /* ---------- 2b. Canonical Effective Regime & Budget Resolver ---------- */
  function resolveEffectiveRegime(weather, opts = {}) {
    const capital = finite(opts.capital) ? Number(opts.capital) : 1000000;
    const openCount = finite(opts.openCount) ? Number(opts.openCount) : 0;
    const openExposureRs = finite(opts.openExposureRs) ? Number(opts.openExposureRs) : null;
    const mktUpNow = opts.mktUpNow; // false = Swing 200-DMA proxy CASH override; undefined/true = no override
    const baseLabel = String(weather?.regimeLabel || 'Unknown');
    const adaptiveState = String(weather?.adaptiveState || baseLabel);
    const overrideReasons = Array.isArray(weather?.overrideReasons) ? [...weather.overrideReasons] : [];
    let stance = String(weather?.stance || 'SELECTIVE');
    let tone = String(weather?.tone || 'warn');
    let exposureCapPct = weather && finite(weather.exposureCapPct) ? Number(weather.exposureCapPct) : 50;
    let maxSlots = weather && finite(weather.maxSlots) ? Number(weather.maxSlots) : 6;
    let riskPerTradePct = weather && finite(weather.riskPerTradePct) ? Number(weather.riskPerTradePct) : 0.5;
    let allowNewEntries = weather ? weather.allowNewEntries !== false : true;

    if (mktUpNow === false) {
      exposureCapPct = 0;
      maxSlots = 0;
      riskPerTradePct = 0;
      allowNewEntries = false;
      stance = 'CASH · ≤200 DMA';
      tone = 'neg';
      if (!overrideReasons.some(r => /200-DMA|200 DMA/i.test(r))) {
        overrideReasons.push('Swing 200-DMA proxy is CASH (≤200 DMA)');
      }
    }

    const maxExposureRs = Math.round((capital * exposureCapPct) / 100);
    const maxRiskPerTradeRs = Math.round((capital * riskPerTradePct) / 100);
    const legacyExcess = maxSlots >= 0 && openCount > maxSlots;
    const effectiveSlotsFree = allowNewEntries ? Math.max(0, maxSlots - openCount) : 0;
    const remainingExposureRs = openExposureRs !== null ? Math.max(0, maxExposureRs - openExposureRs) : maxExposureRs;
    const exposureExhausted = openExposureRs !== null && openExposureRs >= maxExposureRs * 0.98 && maxExposureRs > 0;
    const blockedByCapacity = allowNewEntries && (effectiveSlotsFree === 0 || exposureExhausted);
    let legacyExcessMsg = '';
    if (legacyExcess) {
      allowNewEntries = false;
      legacyExcessMsg = `${openCount} existing open position(s) exceed the ${maxSlots}-slot limit — 0 new entries allowed; manage existing stops/exits only.`;
      overrideReasons.push(legacyExcessMsg);
    }

    return {
      baseLabel,
      adaptiveState,
      stance,
      tone,
      overrideReasons,
      capital,
      exposureCapPct,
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
      allowNewEntries,
      asOf: String(weather?.asOf || ''),
    };
  }

  /* ---------- 2c. Canonical Shared Decision Object ---------- */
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
    const latestAcceptableEntry = originalPivot > 0 ? round2(originalPivot * 1.03) : null;
    return {
      id,
      symbol,
      signalDate,
      lab,
      book,
      strategy,
      exitPolicy,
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
    };
  }

  /* ---------- 3. Situational Auto-Paper-Trade Decision ---------- */
  function evaluateAutoTradeDecision(candidate, enriched, weather, opts = {}) {
    const capital = finite(opts.capital) ? Number(opts.capital) : 1000000;
    const originalPivot = num(candidate?.originalPivot ?? candidate?.pivot ?? candidate?.trigger);
    const execPx = num(candidate?.execPx ?? candidate?.fillPx ?? originalPivot ?? candidate?.close);
    const stopPx = num(candidate?.initialStop ?? candidate?.stop);
    const alreadyOpen = !!candidate?.alreadyOpen;
    const isFreshSignal = candidate?.status === 'ENTERED_EOD' || candidate?.status === 'ENTERED_NEW' || candidate?.status === 'LIVE_TRIGGER';
    const slotsFree = opts.slotsFree;
    const maxPerSector = finite(opts.maxPerSector) ? Number(opts.maxPerSector) : 3;
    const sectorOpenCount = finite(opts.sectorOpenCount) ? Number(opts.sectorOpenCount) : 0;
    const openCount = finite(opts.openCount) ? Number(opts.openCount) : undefined;
    const openExposureRs = finite(opts.openExposureRs) ? Number(opts.openExposureRs) : null;
    const eff = resolveEffectiveRegime(weather, { capital, openCount: openCount ?? 0, openExposureRs, mktUpNow: opts.mktUpNow });
    const riskPctBudget = weather ? eff.riskPerTradePct : 0.5;
    const capRs = weather ? eff.maxExposureRs : capital;
    const latestAcceptableEntry = originalPivot > 0 ? round2(originalPivot * 1.03) : null;

    let decision = 'HOLD_WATCH';
    let canonicalState = 'WATCH';
    let reasonCode = 'WATCH';
    let tone = '';
    const blockReasons = [];

    if (alreadyOpen) {
      decision = 'ALREADY_OPEN';
      canonicalState = 'OPEN';
      reasonCode = 'ALREADY_OPEN';
      tone = 'info';
      blockReasons.push('Position already open (no duplicate add)');
    } else if (candidate?.status === 'EXPIRED') {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'EXPIRED';
      reasonCode = 'SIGNAL_EXPIRED';
      tone = '';
      blockReasons.push('Signal expired before executable fill');
    } else if (candidate?.status === 'EXTENDED') {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = 'EXTENDED_CHASE';
      tone = 'neg';
      blockReasons.push('Extended >3% past pivot — skip chase');
    } else if (enriched?.resultsBlackout) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = 'RESULTS_BLACKOUT';
      tone = 'neg';
      blockReasons.push(`Results blackout (${enriched.resultsSoon.days}d away)`);
    } else if (weather && weather.allowNewEntries === false) {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = 'REGIME_OFF';
      tone = 'neg';
      blockReasons.push(`Regime ${weather.regimeLabel} (0% cap — cash preservation)`);
    } else if (eff.legacyExcess && openCount !== undefined) {
      decision = 'WAIT_SLOT';
      canonicalState = 'BLOCKED';
      reasonCode = 'LEGACY_EXCESS_SLOTS';
      tone = 'warn';
      blockReasons.push(eff.legacyExcessMsg);
    } else if (enriched?.trapLevel === 'TRAP RISK') {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = 'TRAP_RISK';
      tone = 'neg';
      const primaryBlocks = enriched.hardBlockFlags?.length ? enriched.hardBlockFlags : enriched.trapFlags;
      blockReasons.push(`Trap Risk (${primaryBlocks.slice(0, 2).join('; ')})`);
    } else if (weather && eff.exposureCapPct <= 25 && enriched?.trapLevel === 'CAUTION') {
      decision = 'SKIP_BLOCKED';
      canonicalState = 'BLOCKED';
      reasonCode = 'CAUTION_REGIME_STRICT';
      tone = 'warn';
      blockReasons.push(`Cautious regime (${eff.stance}) requires CLEAN setup (${enriched.trapFlags.slice(0, 2).join('; ')})`);
    } else if (slotsFree === 0 || (openCount !== undefined && eff.effectiveSlotsFree === 0)) {
      decision = 'WAIT_SLOT';
      canonicalState = 'BLOCKED';
      reasonCode = 'SLOT_CAP';
      tone = 'warn';
      blockReasons.push(`All ${eff.maxSlots} slots occupied`);
    } else if (openExposureRs !== null && openExposureRs >= capRs * 0.98) {
      decision = 'WAIT_SLOT';
      canonicalState = 'BLOCKED';
      reasonCode = 'EXPOSURE_CAP';
      tone = 'warn';
      blockReasons.push(`Exposure cap reached (${eff.exposureCapPct}%)`);
    } else if (enriched?.sector && sectorOpenCount >= maxPerSector) {
      decision = 'WAIT_SECTOR';
      canonicalState = 'BLOCKED';
      reasonCode = 'SECTOR_CAP';
      tone = 'warn';
      blockReasons.push(`Sector cap reached (${sectorOpenCount}/${maxPerSector} open in ${enriched.sector})`);
    } else if (isFreshSignal) {
      decision = 'AUTO_ENTER';
      canonicalState = candidate?.status === 'LIVE_TRIGGER' ? 'AWAITING_TRIGGER' : 'PENDING_NEXT_OPEN';
      reasonCode = candidate?.status === 'LIVE_TRIGGER' ? 'QUOTE_CROSSED_OBSERVATION' : 'SIGNAL_CONFIRMED_PENDING_OPEN';
      tone = 'pos';
    } else if (candidate?.status === 'READY') {
      decision = 'ARMED_TRIGGER';
      canonicalState = 'AWAITING_TRIGGER';
      reasonCode = 'ARMED_NEAR_PIVOT';
      tone = 'warn';
    }

    // Situation-aware sizing (uses canonical BCLabCosts when present for Python/JS parity!)
    let sizing = null;
    if (execPx > 0 && stopPx > 0 && stopPx < execPx && riskPctBudget > 0 && decision !== 'SKIP_BLOCKED' && canonicalState !== 'BLOCKED') {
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
          : decision === 'WAIT_SLOT' ? (eff.legacyExcess ? 'SLOT LIMIT' : 'WAIT SLOT')
            : decision === 'WAIT_SECTOR' ? 'SECTOR CAP'
              : decision === 'SKIP_BLOCKED' ? 'BLOCKED'
                : 'WATCH';

    const strongestPassReason = blockReasons[0]
      || (enriched?.trapFlags?.[0] || '')
      || '';

    return {
      decision,
      canonicalState,
      reasonCode,
      label,
      tone,
      blockReasons,
      strongestPassReason,
      originalPivot,
      latestAcceptableEntry,
      effectiveBudget: {
        stance: eff.stance,
        exposureCapPct: eff.exposureCapPct,
        maxSlots: eff.maxSlots,
        riskPerTradePct: eff.riskPerTradePct,
        maxExposureRs: eff.maxExposureRs,
        maxRiskPerTradeRs: eff.maxRiskPerTradeRs,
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
    if (!weather.allowNewEntries) {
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
    const maxChase = pivot > 0 ? round2(pivot * 1.03) : null;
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
  async function ensureLoaded(force = false) {
    if (state.loading || typeof root.fetch !== 'function') return state;
    if (!force && state.loaded && (Date.now() - state.lastFetchMs) < 10 * 60 * 1000) return state;
    state.loading = true;
    state.lastFetchMs = Date.now();
    const getJson = url => root.fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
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
        <span class="bc-pill info">Auto-Paper: ${weather.allowNewEntries ? 'ACTIVE' : 'CASH PAUSE'}</span>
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

  return {
    REVISION: 't1-lab-brain-r5',
    CANONICAL_STATES,
    sectorMatches,
    getDealsAgg,
    computeMarketWeather,
    resolveEffectiveRegime,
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
    fmtCr,
    fmtPx,
  };
});
