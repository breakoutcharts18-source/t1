/* Shared, dated evidence for Radar and Companies. No price targets or inferred filings. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SwingEvidence = api;
})(globalThis, () => {
  'use strict';
  const finite = Number.isFinite;
  const positive = n => finite(n) && n > 0;
  const validDay = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
    finite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  const quarter = d => validDay(d) && /-(03-31|06-30|09-30|12-31)$/.test(d);
  const istDay = (now = Date.now()) => new Date(now + 19800000).toISOString().slice(0, 10);
  const round = n => Math.round(n * 10) / 10;
  const delta = (a, b) => finite(a) && finite(b) ? round(a - b) : null;
  const growth = (a, b) => finite(a) && positive(b) ? round(100 * (a / b - 1)) : null;
  const quarterEnd = (date, offset) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 3 * offset, 0)).toISOString().slice(0, 10);
  const serial = d => +d.slice(0, 4) * 4 + Math.ceil(+d.slice(5, 7) / 3);
  const recent = (end, asOf) => quarter(end) && validDay(asOf) && end <= asOf &&
    serial(end) >= serial(asOf) - (quarter(asOf) ? 1 : 2);

  // Use only the XBRL series attached to this filing. The fallback ratio snapshot
  // can include different profit definitions and must never extend this sequence.
  function earnings(mc, symbol, asOf) {
    const meta = mc?.xbrlMeta?.[symbol];
    const rows = mc?.xbrlQ?.[symbol];
    const unavailable = reason => ({ label: 'Incomplete', reason, supported: false, accelerating: false });
    if (!Array.isArray(rows) || !recent(meta?.qe, asOf) || !validDay(meta.filed) ||
        meta.filed < meta.qe || meta.filed > asOf || !['Consolidated', 'Standalone'].includes(meta.basis))
      return unavailable('No current filing with a verified reporting basis.');
    const dates = new Map();
    for (const row of rows) {
      if (!Array.isArray(row) || !quarter(row[0]) || row[0] > meta.qe) continue;
      // Reject ambiguous duplicates instead of depending on input order.
      dates.set(row[0], dates.has(row[0]) ? null : row);
    }
    const compare = offset => {
      const end = quarterEnd(meta.qe, offset);
      const row = dates.get(end), base = dates.get(quarterEnd(end, 4));
      return {
        end, sales: growth(row?.[1], base?.[1]), pat: growth(row?.[2], base?.[2]),
        eps: growth(row?.[3], base?.[3]), margin: delta(row?.[5], base?.[5]),
        nonpositive: [1, 2, 3].some(k => finite(base?.[k]) && base[k] <= 0),
      };
    };
    const latest = compare(0), previous = compare(1);
    const values = q => [q.sales, q.eps, q.pat];
    const complete = [latest, previous].every(q => values(q).every(finite));
    const salesDelta = delta(latest.sales, previous.sales);
    const epsDelta = delta(latest.eps, previous.eps);
    const reasons = [];
    if (!complete) reasons.push(latest.nonpositive || previous.nonpositive
      ? 'A prior-year base was zero or negative.' : 'Missing comparable quarters or values.');
    else {
      if (latest.sales < 10) reasons.push('Sales growth below 10%.');
      if (latest.eps < 15) reasons.push('EPS growth below 15%.');
      if (latest.pat <= 0) reasons.push('Profit did not grow.');
      if (!values(previous).every(positive)) reasons.push('Growth was mixed in the preceding quarter.');
    }
    const supported = reasons.length === 0;
    const accelerating = supported && salesDelta > 0 && epsDelta > 0;
    return { latest, previous, salesDelta, epsDelta, patDelta: delta(latest.pat, previous.pat), supported, accelerating,
      basis: meta.basis, filed: meta.filed, url: meta.url,
      label: !complete ? 'Incomplete' : accelerating ? 'Accelerating' : supported ? 'Two quarters of growth' : 'Mixed growth',
      reason: reasons.join(' ') };
  }

  function eventWindow(feed, now = Date.now()) {
    const today = istDay(now), end = istDay(now + 7 * 86400000);
    const checked = Date.parse(feed?.checked_at_utc);
    const rows = Array.isArray(feed?.events) ? feed.events : [];
    const fresh = rows.length > 0 && !feed.errors?.length && checked <= now && now - checked <= 36 * 3600000;
    const results = new Map();
    for (const e of rows) {
      if (!validDay(e?.date) || e.date < today || e.date > end || !e.symbol) continue;
      const tags = Array.isArray(e.tags) ? e.tags : [];
      if (!tags.includes('financial_results') && !/\b(results?|earnings|financial statements?)\b/i.test([e.title, e.summary].join(' '))) continue;
      const symbol = String(e.symbol).toUpperCase();
      if (!results.has(symbol) || results.get(symbol) > e.date) results.set(symbol, e.date);
    }
    return { today, end, fresh, results };
  }

  function levels(x) {
    const pivot = positive(x.pivot) ? x.pivot : null;
    const ref = pivot && positive(x.close) ? Math.max(x.close, pivot) : null;
    const low = x.study?.bottom;
    const low20 = positive(low) && low < pivot && low < x.close ? low : null;
    const distance = ref && low20 ? 100 * (ref - low20) / ref : null;
    // A fresh cross uses T1's prior close test and the same 20-session volume
    // denominator as the Swing desk. A close under the pivot cannot confirm.
    const confirmed = !!(ref && !x.stale && !x.excluded && !x.unverifiedBridge &&
      x.adjustmentStatus !== 'unresolved' && !x.failed && !x.extended && x.triggered &&
      x.close >= pivot && x.close <= pivot * 1.03 && finite(x.rvol) && x.rvol >= 1.5);
    return { pivot, low20, distance, confirmed };
  }

  function qualifies(r) {
    return r.stage2 && finite(r.rs) && r.rs >= 80 && r.near52 &&
      r.passPrice && r.passLiq && positive(r.adr) && r.adr <= 6 &&
      positive(r.pivot) && r.close >= r.pivot * .95 && r.close <= r.pivot * 1.03 &&
      !r.failed && !r.extended;
  }

  function rank(a, b) {
    return Number(b.bo) - Number(a.bo) || b.rs - a.rs ||
      Math.abs(a.gap) - Math.abs(b.gap) || a.symbol.localeCompare(b.symbol);
  }

  function shortlist(rows, pause = '') {
    return rows.filter(qualifies).map(r => {
      const issues = [];
      if (pause) issues.push(pause);
      if (r.severeFlag) issues.push(r.rf.flags[0]?.label || 'Elevated risk flags');
      if (!positive(r.estRiskPct)) issues.push('Missing or breached 20-session low');
      else if (r.estRiskPct > 12) issues.push('More than 12% to the 20-session low');
      if (!r.eventsFresh) issues.push('Check the results calendar');
      if (r.resultsDate) issues.push('Results event on ' + r.resultsDate);
      if (!positive(r.rvol20)) issues.push('No current volume comparison');
      else if (r.close >= r.pivot && !r.bo) issues.push(r.rvol20 < 1.5 ? 'Volume under 1.5×' : 'No fresh cross');
      const eligible = issues.length === 0;
      if (!r.earnings.supported) issues.push(r.earnings.reason);
      const stage = issues.length ? 'Review' : r.bo ? 'Confirmed' : 'Watch';
      return { ...r, stage, issues, eligible };
    }).sort(rank);
  }

  return { istDay, recent, validDay, earnings, eventWindow, levels, shortlist };
});
