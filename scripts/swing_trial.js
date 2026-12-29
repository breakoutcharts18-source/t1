/* Forward-only comparison. Both baskets keep the same risk and market exclusions.
 * Never reconstruct past earnings selections from today's filings. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./swing_evidence.js'));
  else root.SwingTrial = factory(root.SwingEvidence);
})(globalThis, evidence => {
  'use strict';
  const { istDay, validDay } = evidence;
  const key = 'breakouts-swing-trials-v1';
  const costPct = 0.40;
  const positive = n => Number.isFinite(n) && n > 0;
  const validPick = p => p && typeof p.symbol === 'string' && /^[A-Z0-9&_.-]{1,40}$/.test(p.symbol) &&
    typeof p.isin === 'string' && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(p.isin) && positive(p.close);
  const basketOk = a => Array.isArray(a) && a.length > 0 && a.length <= 5 && a.every(validPick) &&
    new Set(a.map(r => r.symbol)).size === a.length;
  function valid(t) {
    return t && validDay(t.session) && validDay(t.saved) && t.saved >= t.session &&
      basketOk(t.base) && basketOk(t.growth) && t.base.length === t.growth.length;
  }

  // Input is the fixed, ranked universe, before visual filters or user sorting.
  function freeze(ranked, session, now = Date.now()) {
    const base = ranked.filter(r => r.eligible && validPick(r));
    const growth = base.filter(r => r.earnings.supported).slice(0, 5);
    const pick = ({ symbol, isin, close, rs, gap, earnings: e }) => ({
      symbol, isin, close, rs, gap, quarter: e.latest?.end, filed: e.filed,
      sales: e.latest?.sales, eps: e.latest?.eps, pat: e.latest?.pat, label: e.label,
    });
    const trial = { session, saved: istDay(now), base: base.slice(0, growth.length).map(pick), growth: growth.map(pick) };
    return valid(trial) ? trial : null;
  }

  // Require the original date in the benchmark window. The entry cannot be
  // the open of a session that was already trading when the user saved.
  function dates(trial, benchmark, latest) {
    const bars = benchmark?.bars;
    if (benchmark?.schema !== 't1-benchmark-v1' || benchmark.symbol !== 'NIFTY 500' ||
        !Array.isArray(bars) || !bars.some(b => b?.[0] === trial.session) ||
        !bars.every((b, i) => Array.isArray(b) && validDay(b[0]) && positive(b[1]) && (!i || b[0] > bars[i - 1][0])))
      throw Error('Matching Nifty 500 sessions are unavailable.');
    return bars.map(b => b[0]).filter(d => d > trial.saved && d <= latest).slice(0, 10);
  }

  function netReturn(t, days, pick, bars, metric, listing, latest) {
    if (!metric || metric.excluded || metric.stale || metric.unverifiedBridge || metric.adjustmentStatus === 'unresolved' ||
        metric.date !== latest || listing?.isin !== pick.isin || !Array.isArray(bars) || bars.length !== metric.n ||
        bars.at(-1)?.[0] !== latest || bars.at(-1)?.[4] !== metric.close || days.length !== 10) return null;
    if (!bars.every((b, i) => Array.isArray(b) && validDay(b[0]) && (!i || b[0] > bars[i - 1][0]))) return null;
    const idx = bars.findIndex(b => b[0] === days[0]);
    const original = bars.find(b => b[0] === t.session);
    if (idx < 0 || original?.[4] !== pick.close) return null;
    for (let i = 0; i < days.length; i++) {
      const b = bars[idx + i];
      if (!b || b[0] !== days[i] || ![b[1], b[2], b[3], b[4], b[5]].every(positive) ||
          b[2] < Math.max(b[1], b[4]) || b[3] > Math.min(b[1], b[4])) return null;
    }
    return 100 * (bars[idx + 9][4] / bars[idx][1] - 1) - costPct;
  }

  async function measure(t, snap, scan, benchmark, load) {
    if (!valid(t) || snap.isDemo || !validDay(snap.latest)) throw Error('Check the saved scan and EOD source.');
    const days = dates(t, benchmark, snap.latest);
    if (days.length < 10) return { message: days.length + ' of 10 sessions available.' };
    const picks = new Map([...t.growth, ...t.base].map(p => [p.symbol, p]));
    const results = new Map();
    await Promise.all([...picks].map(async ([sym, pick]) => {
      const metric = snap.metricsMap.get(sym);
      const listing = scan.get(sym)?.listing;
      let value = null;
      if (metric && listing?.isin === pick.isin) {
        try {
          value = netReturn(t, days, pick, await load(sym), metric, listing, snap.latest);
        } catch { /* Keep a missing member in the denominator. */ }
      }
      results.set(sym, value);
    }));
    const missing = [...picks.keys()].filter(s => !Number.isFinite(results.get(s)));
    if (missing.length) return { message: 'Unresolved prices or identifiers for ' + missing.join(', ') + '. Both returns withheld.' };
    const mean = list => list.reduce((sum, p) => sum + results.get(p.symbol), 0) / list.length;
    const base = mean(t.base), growth = mean(t.growth);
    return { start: days[0], end: days[9], base, growth, difference: growth - base, returns: Object.fromEntries(results) };
  }
  return { key, costPct, valid, freeze, measure };
});
