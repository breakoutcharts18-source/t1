/* T1 Unified Primary Market Regime Engine (Single Source of Truth)
 * Exact 1:1 parity with alpha/daily_picker.py classify_adaptive_regime().
 * Primary universe: Liquid-500 proxy (ATurn20 >= 2 cr, close >= Rs 30, top 500).
 * Full loaded universe & Market Health score are attached strictly as supporting context.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCRegime = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = v => v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v));
  const num = v => (finite(v) ? Number(v) : NaN);

  let serverRegime = null;
  let serverSession = '';
  let serverHealth = null;
  let serverBenchmark = null;
  let fetchStarted = false;

  function classifyAdaptive({
    pctAbv20,
    pctAbv50,
    pctAbv200 = NaN,
    chgAbv20_5d = 0,
    pctAbv50_10 = NaN,
    medVol20 = NaN,
    medRet5 = NaN,
    medRet21 = NaN,
  }) {
    const a20 = num(pctAbv20);
    const a50 = num(pctAbv50);
    const a200 = num(pctAbv200);
    const d20 = finite(chgAbv20_5d) ? Number(chgAbv20_5d) : 0;
    const p50_10 = finite(pctAbv50_10) ? Number(pctAbv50_10) : a50;
    const mv = num(medVol20);
    const r5 = num(medRet5);
    const r21 = num(medRet21);

    let primary = 'Mixed';
    if (a50 >= 0.55 && a20 >= 0.50) primary = 'Strong';
    else if (a50 < 0.40 && p50_10 < 0.35 && d20 >= 0.12) primary = 'EarlyRecovery';
    else if (a50 < 0.40 && a20 < 0.45) primary = 'Weak';

    let adaptiveState = 'Sideways market';
    let exposureCapPct = 50;
    let confidence = 'Moderate';
    let guidance = 'Selective (50% cap in validated research; favor pullbacks & delivery accumulation).';
    let tone = 'warn';

    if (Number.isFinite(mv) && mv >= 50) {
      adaptiveState = 'High-volatility instability';
      exposureCapPct = 0;
      confidence = 'High';
      guidance = 'Defensive — elevated realized volatility; stand aside on breakout exposure (0% cap).';
      tone = 'neg';
    } else if (primary === 'Strong' && Number.isFinite(a200) && a200 >= 0.55 && (!Number.isFinite(r21) || r21 >= 0)) {
      adaptiveState = 'Strong bullish trend';
      exposureCapPct = 100;
      confidence = a50 >= 0.65 ? 'High' : 'Moderate';
      guidance = 'Selective-to-Full (100% cap in validated research; favor leaders & pullbacks).';
      tone = 'pos';
    } else if (primary === 'Strong') {
      adaptiveState = 'Selective bullish market';
      exposureCapPct = 75;
      confidence = 'Moderate';
      guidance = 'Selective bullish (75% cap; favor strong sectors & RS≥80 bases).';
      tone = 'pos';
    } else if (primary === 'EarlyRecovery') {
      adaptiveState = 'Early bullish recovery';
      exposureCapPct = 75;
      confidence = 'Moderate';
      guidance = 'Emerging thrust — deploy selectively with tight structural stops (up to 75%–100% cap).';
      tone = 'info';
    } else if (primary === 'Weak') {
      adaptiveState = 'Bearish market';
      exposureCapPct = 0;
      confidence = a50 < 0.30 ? 'High' : 'Moderate';
      guidance = 'Defensive / Cash Preservation (0% new breakout exposure in research).';
      tone = 'neg';
    } else if (d20 <= -0.08 || (a20 < 0.40 && (!Number.isFinite(r5) || r5 < 0))) {
      adaptiveState = 'Deteriorating market';
      exposureCapPct = 25;
      confidence = 'Moderate';
      guidance = 'Caution (25% cap; tighten stops & require above-baseline historical edge).';
      tone = 'warn';
    }

    const shortMap = {
      'Strong bullish trend': 'Strong / Bullish',
      'Selective bullish market': 'Selective Bullish',
      'Early bullish recovery': 'Early Recovery',
      'Sideways market': 'Mixed / Sideways',
      'Deteriorating market': 'Mixed · Deteriorating',
      'Bearish market': 'Weak / Bearish',
      'High-volatility instability': 'High Volatility',
    };

    return {
      label: primary,
      adaptiveState,
      displayTitle: shortMap[adaptiveState] || primary,
      tone,
      exposureCapPct,
      confidence,
      guidance,
    };
  }

  function setPrimaryFromPicks(picksPayload) {
    if (!picksPayload?.market_regime || !picksPayload.market_regime.label) return;
    const r = picksPayload.market_regime;
    serverSession = String(picksPayload.session_date || '');
    const cls = classifyAdaptive({
      pctAbv20: num(r.pct_abv20) / 100,
      pctAbv50: num(r.pct_abv50) / 100,
      pctAbv200: num(r.pct_abv200) / 100,
      chgAbv20_5d: num(r.chg_abv20_5d_pp) / 100,
      pctAbv50_10: finite(r.pct_abv50_10) ? num(r.pct_abv50_10) / 100 : num(r.pct_abv50) / 100,
      medVol20: num(r.med_vol20_pct),
      medRet5: num(r.med_ret5_pct),
      medRet21: num(r.med_ret21_pct),
    });
    const shortMap = { 'Strong bullish trend': 'Strong / Bullish', 'Selective bullish market': 'Selective Bullish', 'Early bullish recovery': 'Early Recovery', 'Sideways market': 'Mixed / Sideways', 'Deteriorating market': 'Mixed · Deteriorating', 'Bearish market': 'Weak / Bearish', 'High-volatility instability': 'High Volatility' };
    const toneMap = { 'Strong bullish trend': 'pos', 'Selective bullish market': 'pos', 'Early bullish recovery': 'info', 'Sideways market': 'warn', 'Deteriorating market': 'warn', 'Bearish market': 'neg', 'High-volatility instability': 'neg' };
    const authState = r.adaptive_state || cls.adaptiveState;
    const authLabel = r.label || cls.label;
    serverRegime = {
      label: authLabel,
      adaptiveState: authState,
      displayTitle: shortMap[authState] || authLabel,
      tone: toneMap[authState] || cls.tone,
      exposureCapPct: finite(r.exposure_cap_pct) ? Number(r.exposure_cap_pct) : cls.exposureCapPct,
      confidence: r.confidence || cls.confidence,
      guidance: r.guidance || cls.guidance,
      universe: 'Liquid-500 proxy',
      source: 'ALPHA daily_picks.json',
      dataStatus: picksPayload.data_status || '',
      sessionDate: serverSession,
      pctAbv20: finite(r.pct_abv20) ? Number(r.pct_abv20) : NaN,
      pctAbv50: finite(r.pct_abv50) ? Number(r.pct_abv50) : NaN,
      pctAbv200: finite(r.pct_abv200) ? Number(r.pct_abv200) : NaN,
      chgAbv20_5d_pp: finite(r.chg_abv20_5d_pp) ? Number(r.chg_abv20_5d_pp) : NaN,
      pctNear52wh: finite(r.pct_near_52wh) ? Number(r.pct_near_52wh) : NaN,
      pctDd30: finite(r.pct_dd30) ? Number(r.pct_dd30) : NaN,
      medRet5: finite(r.med_ret5_pct) ? Number(r.med_ret5_pct) : NaN,
      medRet21: finite(r.med_ret21_pct) ? Number(r.med_ret21_pct) : NaN,
      medVol20: finite(r.med_vol20_pct) ? Number(r.med_vol20_pct) : NaN,
      advCount: finite(r.adv_count) ? Number(r.adv_count) : null,
      decCount: finite(r.dec_count) ? Number(r.dec_count) : null,
      advDecRatio: finite(r.adv_dec_ratio) ? Number(r.adv_dec_ratio) : null,
      history30d: Array.isArray(r.history_30d) ? r.history_30d : [],
      setupRegimeFit: Array.isArray(r.setup_regime_fit) ? r.setup_regime_fit : [],
      baseRate20: finite(r.base_rate_20_60d) ? Number(r.base_rate_20_60d) : null,
    };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bc-regime-ready', { detail: serverRegime }));
    }
  }

  function setSupportingHealth(healthPayload) {
    if (healthPayload && typeof healthPayload === 'object') {
      serverHealth = {
        healthScore: finite(healthPayload.healthScore) ? Number(healthPayload.healthScore) : null,
        exposurePosture: healthPayload.exposurePosture || '',
        latest: healthPayload.latest || '',
        confidence: healthPayload.confidence || '',
      };
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bc-regime-ready', { detail: serverRegime }));
      }
    }
  }

  function setSupportingBenchmark(ctxPayload) {
    if (!ctxPayload || typeof ctxPayload !== 'object') return;
    if (!ctxPayload.nifty500 && !ctxPayload.indiaVix) return;
    serverBenchmark = {
      source: ctxPayload.source || 'yahoo-chart-2y',
      fetchedAt: ctxPayload.fetchedAt || '',
      nifty500: ctxPayload.nifty500 && typeof ctxPayload.nifty500 === 'object' ? { ...ctxPayload.nifty500 } : null,
      indiaVix: ctxPayload.indiaVix && typeof ctxPayload.indiaVix === 'object' ? { ...ctxPayload.indiaVix } : null,
    };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bc-regime-ready', { detail: serverRegime }));
    }
  }

  function ensureLoaded() {
    if (fetchStarted || typeof fetch !== 'function') return;
    fetchStarted = true;
    Promise.allSettled([
      fetch('./data/daily_picks.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)),
      fetch('./eod/market-health.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)),
    ]).then(([pRes, hRes]) => {
      if (pRes.status === 'fulfilled' && pRes.value) setPrimaryFromPicks(pRes.value);
      if (hRes.status === 'fulfilled' && hRes.value) setSupportingHealth(hRes.value);
    }).catch(() => {});
  }

  function computeFromTape(snap) {
    const active = (snap?.active || []).filter(x => x && !x.excluded && Number.isFinite(x.close) && x.close > 0);
    if (!active.length) return null;
    const liquid = active
      .filter(x => Number.isFinite(x.turn) && x.turn >= 2 && x.close >= 30)
      .sort((a, b) => (b.turn || 0) - (a.turn || 0));
    const pool = liquid.length >= 100 ? liquid.slice(0, 500) : (liquid.length ? liquid : active);
    const n = pool.length;
    const a20 = pool.filter(x => Number.isFinite(x.s20) && x.close > x.s20).length / n;
    const a50 = pool.filter(x => Number.isFinite(x.s50) && x.close > x.s50).length / n;
    const a200List = pool.filter(x => Number.isFinite(x.s200));
    const a200 = a200List.length ? a200List.filter(x => x.close > x.s200).length / a200List.length : NaN;
    const cls = classifyAdaptive({ pctAbv20: a20, pctAbv50: a50, pctAbv200: a200, medRet21: snap?.universe?.med21, medRet5: snap?.universe?.med5 });
    return {
      ...cls,
      universe: liquid.length >= 100 ? `Liquid-500 proxy (loaded ${n})` : `Loaded universe (${n})`,
      source: 'Loaded EOD tape',
      sessionDate: snap?.latest || '',
      pctAbv20: Math.round(a20 * 1000) / 10,
      pctAbv50: Math.round(a50 * 1000) / 10,
      pctAbv200: Number.isFinite(a200) ? Math.round(a200 * 1000) / 10 : NaN,
      chgAbv20_5d_pp: NaN,
      medRet5: snap?.universe?.med5 ?? NaN,
      medRet21: snap?.universe?.med21 ?? NaN,
      medVol20: NaN,
      history30d: [],
      setupRegimeFit: [],
      baseRate20: null,
    };
  }

  function getPrimary(snap) {
    ensureLoaded();
    const tapeLatest = snap?.latest || '';
    const fullB = snap?.breadth || null;
    const useServer = serverRegime && (!tapeLatest || !serverSession || serverSession >= tapeLatest);
    const primary = useServer ? { ...serverRegime } : (computeFromTape(snap) || serverRegime || {
      label: 'Unknown',
      adaptiveState: 'Insufficient data',
      displayTitle: 'Insufficient data',
      tone: 'warn',
      exposureCapPct: 0,
      confidence: 'Limited',
      guidance: 'Sync EOD prices to compute market regime.',
      universe: 'None',
      source: 'Unavailable',
      sessionDate: '',
      pctAbv20: NaN, pctAbv50: NaN, pctAbv200: NaN,
      history30d: [], setupRegimeFit: [], baseRate20: null,
    });
    primary.supporting = {
      fullUniverse: fullB ? {
        total: fullB.total,
        above20: fullB.above20,
        above50: fullB.above50,
        above200: fullB.above200,
        label: fullB.regime,
      } : null,
      marketHealth: serverHealth,
      benchmark: serverBenchmark,
    };
    return primary;
  }

  return {
    classifyAdaptive,
    setPrimaryFromPicks,
    setSupportingHealth,
    setSupportingBenchmark,
    computeFromTape,
    getPrimary,
    ensureLoaded,
  };
});
