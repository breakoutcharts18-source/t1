/* Deterministic Red-Flag Detector — zero fabricated signals, strictly sourced from loaded T1 datasets. */
(() => {
  'use strict';

  const RISK_RE = /\b(auditor\s+resign\w*|resignation\s+of\s+(?:the\s+)?(?:statutory\s+)?(?:auditor|cfo|chief\s+financial\s+officer)|cfo\s+resign\w*|forensic\s+audit|fraud|default(?:ed)?\s+on|npa\b|insolvenc\w*|nclt\b|cirp\b|sebi\s+(?:penalty|order|debar\w*|fine)|show\s+cause\s+notice|pledge\s+invoc\w*|invok\w*\s+pledge|rating\s+downgrad\w*|downgrad\w*\s+(?:to|credit|rating)|trading\s+suspens\w*|suspen\w*\s+from\s+trading|qualified\s+opinion|going\s+concern|litigation|income\s+tax\s+(?:search|raid|demand))\b/i;

  const SEV_WEIGHT = { CRITICAL: 40, HIGH: 22, WATCH: 9 };

  function isRiskFiling(ev) {
    if (!ev) return false;
    const tags = Array.isArray(ev.tags) ? ev.tags : [];
    if (tags.includes('litigation') || tags.includes('default') || tags.includes('downgrade')) return true;
    const text = `${ev.title || ''} ${ev.summary || ''}`;
    return RISK_RE.test(text);
  }

  function safeFilingUrl(u) {
    return typeof u === 'string' && /^https:\/\/(www\.)?(bseindia|nseindia|nsearchives\.nseindia)\.(com|in)\//.test(u) ? u : '';
  }

  function parseHoldings(rawList) {
    if (!Array.isArray(rawList)) return [];
    const byPeriod = new Map();
    for (const raw of rawList) {
      if (!Array.isArray(raw) || raw[0] == null || raw[0] === '') continue;
      let r = raw;
      if (typeof r[0] === 'string' && r[0].includes(',')) {
        const parts = r[0].split(',');
        if (parts.length >= 5) r = parts;
      }
      const p = String(r[0]).replace(/^\uFEFF/, '').trim();
      const m = p.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      const period = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : p;
      const num = v => (v == null || String(v).trim() === '' || !Number.isFinite(Number(v))) ? null : Number(v);
      const row = [period, num(r[1]), num(r[2]), num(r[3]), num(r[4])];
      if (!byPeriod.has(period)) byPeriod.set(period, row);
    }
    return [...byPeriod.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  }

  function analyze(sym, ctx = {}) {
    const symbol = String(sym || '').trim().toUpperCase();
    const flags = [];
    if (!symbol) return { symbol: '', score: 0, level: 'CLEAN', flags };

    const mc = ctx.mc || window.BC?.getMcSnapshot?.() || {};
    const tech = ctx.tech !== undefined ? ctx.tech : (window.BC?.snapshot?.()?.metricsMap?.get?.(symbol) || null);
    const events = Array.isArray(ctx.events) ? ctx.events : [];
    const deals = Array.isArray(ctx.deals) ? ctx.deals : [];

    // 1. Unresolved corporate action (price continuity unsafe)
    if (tech?.excluded && tech?.adjustmentStatus === 'unresolved') {
      flags.push({ key: 'corp_action', severity: 'CRITICAL', label: 'Unresolved corporate action', detail: 'Price adjustment status is unresolved; technical signals suspended.' });
    }

    // 2. Promoter pledge %
    const pl = mc?.pledge?.[symbol];
    if (Array.isArray(pl) && Number.isFinite(Number(pl[1]))) {
      const pct = Number(pl[1]);
      if (pct >= 50) flags.push({ key: 'pledge', severity: 'CRITICAL', label: `Very high pledge (${pct.toFixed(1)}%)`, detail: `${pct.toFixed(2)}% of promoter holding pledged (${pl[0] || 'latest'}).`, date: pl[0] || '' });
      else if (pct >= 25) flags.push({ key: 'pledge', severity: 'HIGH', label: `High pledge (${pct.toFixed(1)}%)`, detail: `${pct.toFixed(2)}% of promoter holding pledged (${pl[0] || 'latest'}).`, date: pl[0] || '' });
      else if (pct >= 10) flags.push({ key: 'pledge', severity: 'WATCH', label: `Elevated pledge (${pct.toFixed(1)}%)`, detail: `${pct.toFixed(2)}% of promoter holding pledged (${pl[0] || 'latest'}).`, date: pl[0] || '' });
    }

    // 3. Shareholding QoQ drops (promoter & FII)
    const hist = parseHoldings(mc?.h?.[symbol]);
    const _qGapDays = (a, b) => { const ta = Date.parse(a + 'T00:00:00Z'), tb = Date.parse(b + 'T00:00:00Z'); return Number.isFinite(ta) && Number.isFinite(tb) ? Math.abs(ta - tb) / 86400000 : NaN; };
    if (hist.length >= 2 && _qGapDays(hist[0][0], hist[1][0]) >= 60 && _qGapDays(hist[0][0], hist[1][0]) <= 130) {
      const [curr, prev] = hist;
      if (curr[1] !== null && prev[1] !== null) {
        const promChg = curr[1] - prev[1];
        if (promChg <= -3) flags.push({ key: 'prom_drop', severity: 'HIGH', label: `Promoter stake −${Math.abs(promChg).toFixed(2)} pp`, detail: `${prev[1].toFixed(2)}% → ${curr[1].toFixed(2)}% (${prev[0]} → ${curr[0]}).`, date: curr[0] });
        else if (promChg <= -1) flags.push({ key: 'prom_drop', severity: 'WATCH', label: `Promoter stake −${Math.abs(promChg).toFixed(2)} pp`, detail: `${prev[1].toFixed(2)}% → ${curr[1].toFixed(2)}% (${prev[0]} → ${curr[0]}).`, date: curr[0] });
      }
      if (curr[2] !== null && prev[2] !== null) {
        const fiiChg = curr[2] - prev[2];
        if (fiiChg <= -3) flags.push({ key: 'fii_exit', severity: 'WATCH', label: `FII trimming −${Math.abs(fiiChg).toFixed(2)} pp`, detail: `${prev[2].toFixed(2)}% → ${curr[2].toFixed(2)}% (${prev[0]} → ${curr[0]}).`, date: curr[0] });
      }
    }

    // 4. Leverage & valuation extremes
    const mRow = mc?.m?.[symbol];
    if (Array.isArray(mRow)) {
      const de = Number(mRow[7]);
      // Industrial leverage thresholds are not comparable for financial companies.
      if (!mc.statements?.[symbol]?.financial_company && mRow[7] != null && Number.isFinite(de)) {
        if (de >= 2.0) flags.push({ key: 'leverage', severity: 'HIGH', label: `High leverage (D/E ${de.toFixed(2)}×)`, detail: 'Debt-to-equity at or above 2.0× in metrics baseline.' });
        else if (de >= 1.2) flags.push({ key: 'leverage', severity: 'WATCH', label: `Elevated debt (D/E ${de.toFixed(2)}×)`, detail: 'Debt-to-equity between 1.2× and 2.0× in metrics baseline.' });
      }
      const pe = Number(mRow[2]);
      if (mRow[2] != null && Number.isFinite(pe) && pe >= 100) {
        flags.push({ key: 'valuation', severity: 'WATCH', label: `Rich P/E (${pe.toFixed(1)}×)`, detail: 'P/E exceeds 100× in baseline ratios; high execution expectations.' });
      }
    }

    // 5. Quarterly earnings & margin contraction (YoY)
    const qRows = (mc?.q?.[symbol] || []).filter(r => Array.isArray(r) && r[0] != null && r[0] !== '').sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    if (qRows.length >= 2) {
      const lastQ = qRows.at(-1);
      const lp = String(lastQ[0]);
      const yoyQ = lp.length >= 7 ? qRows.find(r => String(r[0]).slice(0, 7) === `${Number(lp.slice(0, 4)) - 1}${lp.slice(4, 7)}`) : null;
      if (yoyQ) {
        if (Number.isFinite(lastQ[2]) && Number.isFinite(yoyQ[2]) && yoyQ[2] > 0) {
          const patYoy = (lastQ[2] / yoyQ[2] - 1) * 100;
          if (patYoy <= -30) flags.push({ key: 'pat_drop', severity: 'HIGH', label: `PAT down ${patYoy.toFixed(1)}% YoY`, detail: `Latest quarter ${lp}: ₹${lastQ[2]} cr vs ₹${yoyQ[2]} cr YoY.`, date: lp });
        }
        if (Number.isFinite(lastQ[1]) && Number.isFinite(yoyQ[1]) && yoyQ[1] > 0) {
          const revYoy = (lastQ[1] / yoyQ[1] - 1) * 100;
          if (revYoy <= -15) flags.push({ key: 'rev_drop', severity: 'WATCH', label: `Sales down ${revYoy.toFixed(1)}% YoY`, detail: `Latest quarter ${lp}: ₹${lastQ[1]} cr vs ₹${yoyQ[1]} cr YoY.`, date: lp });
        }
        if (Number.isFinite(lastQ[5]) && Number.isFinite(yoyQ[5]) && lastQ[5] - yoyQ[5] <= -5) {
          const chg = lastQ[5] - yoyQ[5];
          flags.push({ key: 'opm_drop', severity: 'WATCH', label: `OPM compressed ${chg.toFixed(1)} pp`, detail: `Operating margin ${yoyQ[5].toFixed(1)}% → ${lastQ[5].toFixed(1)}% YoY (${lp}).`, date: lp });
        }
      }
    }

    // 6. Governance / risk exchange filings
    let riskFilingCount = 0;
    for (const ev of events) {
      if (!isRiskFiling(ev) || riskFilingCount >= 3) continue;
      const text = `${ev.title || ''} ${ev.summary || ''}`.trim();
      const match = text.match(RISK_RE);
      const sev = /auditor\s+resign|resignation\s+of\s+(?:the\s+)?(?:statutory\s+)?(?:auditor|cfo|chief\s+financial\s+officer)|cfo\s+resign|fraud|forensic\s+audit|default(?:ed)?\s+on|insolvenc|nclt|cirp|sebi\s+(?:penalty|order|debar|fine)|pledge\s+invoc|invok\w*\s+pledge|trading\s+suspens|suspen\w*\s+from\s+trading/i.test(text) ? 'CRITICAL' : 'HIGH';
      flags.push({
        key: 'filing_' + riskFilingCount,
        severity: sev,
        label: match ? `Filing: ${match[0]}` : 'Risk / litigation filing',
        detail: text.slice(0, 180),
        date: ev.date || '',
        url: safeFilingUrl(ev.url),
      });
      riskFilingCount += 1;
    }

    // 7. Large recent bulk/block sell (≥ ₹50 cr within 30 days)
    const nowMs = Date.now();
    const seenDeals = new Set();
    const bigSell = deals
      .filter(d => {
        if (!d || String(d.side).toLowerCase() !== 'sell' || !Number.isFinite(Number(d.valueCr)) || Number(d.valueCr) < 50 || !d.date) return false;
        const ageMs = nowMs - Date.parse(d.date);
        if (!Number.isFinite(ageMs) || ageMs < -86400000 || ageMs > 30 * 86400000) return false;
        const dk = `${d.date}|${String(d.investor || '').toUpperCase()}|${d.valueCr}|${d.exchange || ''}|${d.dealType || ''}`;
        if (seenDeals.has(dk)) return false;
        seenDeals.add(dk);
        return true;
      })
      .sort((a, b) => Number(b.valueCr) - Number(a.valueCr))[0];
    if (bigSell) {
      flags.push({
        key: 'big_sell',
        severity: 'WATCH',
        label: `Large ${String(bigSell.dealType || 'DEAL').toLowerCase()} sell (₹${Number(bigSell.valueCr).toFixed(0)} cr)`,
        detail: `${bigSell.investor || 'Disclosed client'} sold ₹${Number(bigSell.valueCr).toFixed(2)} cr on ${bigSell.date}. Disclosed clients are not automatically FII/DII.`,
        date: bigSell.date,
      });
    }

    flags.sort((a, b) => (SEV_WEIGHT[b.severity] || 0) - (SEV_WEIGHT[a.severity] || 0));
    const score = Math.min(100, flags.reduce((s, f) => s + (SEV_WEIGHT[f.severity] || 0), 0));
    const hasCrit = flags.some(f => f.severity === 'CRITICAL');
    const hasHigh = flags.some(f => f.severity === 'HIGH');
    const level = hasCrit ? 'CRITICAL' : (hasHigh || score >= 25) ? 'ELEVATED' : flags.length ? 'WATCH' : 'CLEAN';
    return { symbol, score, level, flags };
  }

  function scanAll({ mc, events = [], dealsBySym = new Map(), metricsMap = new Map() } = {}) {
    const evBySym = new Map();
    for (const ev of events) {
      const s = String(ev?.symbol || '').toUpperCase();
      if (!s) continue;
      if (!evBySym.has(s)) evBySym.set(s, []);
      evBySym.get(s).push(ev);
    }
    const syms = new Set([
      ...Object.keys(mc?.pledge || {}),
      ...Object.keys(mc?.m || {}),
      ...Object.keys(mc?.h || {}),
      ...Object.keys(mc?.q || {}),
      ...evBySym.keys(),
      ...(dealsBySym?.keys ? [...dealsBySym.keys()] : []),
    ]);
    const results = [];
    for (const sym of syms) {
      const r = analyze(sym, { mc, tech: metricsMap.get?.(sym) || null, events: evBySym.get(sym) || [], deals: dealsBySym.get?.(sym) || [] });
      if (r.flags.length) results.push(r);
    }
    results.sort((a, b) => b.score - a.score || b.flags.length - a.flags.length || a.symbol.localeCompare(b.symbol));
    return results;
  }

  window.BCRedFlags = { analyze, scanAll, isRiskFiling, RISK_RE };
})();
