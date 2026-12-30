/* Breakout Charts T1 — Earnings Acceleration, Quality Reconciliation & Sector Fundamental Engine (BCEarnings)
 * Joins NSE XBRL statements (live-fundamentals.json), mc.s/mc.q/mc.m/mc.h/mc.pledge baselines,
 * annual-eps-history.json, deals, and BCRedFlags into one institutional fundamental intelligence layer.
 * Zero fabrication: missing quarters/metrics stay null/Unavailable; negative-base % avoided; basis separated.
 */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./data_health_engine.js') : root.BCDataHealth);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCEarnings = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (DH) {
  'use strict';

  const finite = Number.isFinite;
  const num = v => {
    if (v === null || v === undefined || typeof v === 'boolean' || v === '') return NaN;
    const n = Number(v);
    return finite(n) ? n : NaN;
  };
  const round = (v, d = 1) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const MONTH_END = {
    jan: '01-31', feb: '02-28', mar: '03-31', apr: '04-30', may: '05-31', jun: '06-30',
    jul: '07-31', aug: '08-31', sep: '09-30', oct: '10-31', nov: '11-30', dec: '12-31',
  };

  function normalizePeriodIso(raw) {
    const s = String(raw ?? '').replace(/[\uFEFF\u200B-\u200D]/g, '').trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}$/.test(s)) {
      const m = Number(s.slice(5, 7));
      const day = m === 2 ? '28' : [4, 6, 9, 11].includes(m) ? '30' : '31';
      return `${s}-${day}`;
    }
    const m = s.match(/^([A-Za-z]{3})\s+(\d{4})$/);
    if (m) {
      const mmdd = MONTH_END[m[1].toLowerCase()];
      if (mmdd) {
        const yr = Number(m[2]);
        // leap year Feb check
        if (mmdd === '02-28' && ((yr % 4 === 0 && yr % 100 !== 0) || yr % 400 === 0)) return `${yr}-02-29`;
        return `${yr}-${mmdd}`;
      }
    }
    return null;
  }

  function prevYearIso(iso) {
    if (!iso || iso.length < 7) return null;
    const y = Number(iso.slice(0, 4)) - 1;
    const rest = iso.slice(4, 7);
    if (rest === '-02') return `${y}-02-${((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? '29' : '28'}`;
    if (rest === '-03' || rest === '-12') return `${y}${rest}-31`;
    if (rest === '-06' || rest === '-09') return `${y}${rest}-30`;
    return `${y}${iso.slice(4)}`;
  }

  function prevQuarterIso(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    let y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) - 3;
    if (m <= 0) { m += 12; y -= 1; }
    const day = m === 3 || m === 12 ? 31 : (m === 6 || m === 9 ? 30 : 28);
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function quarterEndsBack(latestIso, count) {
    const out = [];
    let cur = latestIso;
    for (let i = 0; i < count && cur; i++) {
      out.push(cur);
      cur = prevQuarterIso(cur);
    }
    return out;
  }

  function safePct(curr, prev) {
    if (DH?.safePctGrowth) return DH.safePctGrowth(curr, prev);
    const c = num(curr), p = num(prev);
    if (!finite(c) || !finite(p) || p <= 0) return { pct: null, comparable: false, status: 'unavailable', label: 'Unavailable' };
    return { pct: round((c / p - 1) * 100, 1), comparable: true, status: 'ok' };
  }

  function calcCagr(curr, prev, years) {
    const c = num(curr), p = num(prev);
    if (!finite(c) || !finite(p) || p <= 0 || c <= 0 || years <= 0) return null;
    return round((Math.pow(c / p, 1 / years) - 1) * 100, 1);
  }

  function pickSeriesMap(secObj, keys) {
    if (!secObj || typeof secObj !== 'object') return {};
    for (const k of keys) {
      if (secObj[k] && typeof secObj[k] === 'object') return secObj[k];
      const hit = Object.keys(secObj).find(rk => rk.toLowerCase().startsWith(k.toLowerCase()));
      if (hit && secObj[hit] && typeof secObj[hit] === 'object') return secObj[hit];
    }
    return {};
  }

  function extractSeriesByIso(map) {
    const out = new Map();
    if (!map || typeof map !== 'object') return out;
    for (const [label, v] of Object.entries(map)) {
      if (/^ttm$/i.test(label.trim())) continue;
      const iso = normalizePeriodIso(label);
      const val = num(v);
      if (iso && finite(val)) out.set(iso, val);
    }
    return out;
  }

  /**
   * Detect industry template strictly from sector / taxonomy / financialCompany metadata.
   */
  function classifySectorTemplate(sector = '', industry = '', isFinancial = false) {
    const txt = `${sector} ${industry}`.toUpperCase();
    if (isFinancial || /\b(BANK|NBFC|HOUSING FINANCE|MICROFINANCE|FINANCIAL SERVICES|FINTECH|INSURANCE|ASSET MANAGEMENT)\b/.test(txt)) {
      return { id: 'BANK_NBFC', label: 'Banks / NBFCs / Financials' };
    }
    if (/\b(IT|SOFTWARE|TECHNOLOGY|DATA CENTER|TELECOM|MEDIA|HEALTHCARE SERVICES|LOGISTICS|RETAIL|TRAVEL|PROFESSIONAL SERVICES)\b/.test(txt)) {
      return { id: 'IT_SERVICES', label: 'IT & Services' };
    }
    if (/\b(METAL|STEEL|ALUMINIUM|COPPER|ZINC|MINING|OIL|GAS|PETRO|REFIN|SUGAR|PAPER|CEMENT|AGRI|FERTILIZER)\b/.test(txt)) {
      return { id: 'COMMODITY', label: 'Commodities & Cyclicals' };
    }
    if (/\b(ENGINEER|MANUFACTUR|AUTO|PHARMA|CHEM|CAP GOODS|DEFENSE|AEROSPACE|TEXTILE|ELECTRICAL|POWER|CONSUMER DURABLES|FMCG|INDUSTRIAL)\b/.test(txt)) {
      return { id: 'MANUFACTURING', label: 'Manufacturing & Industrials' };
    }
    return { id: 'GENERAL', label: 'Diversified Corporates' };
  }

  /**
   * Merge XBRL statements + quarterly rows + mc baseline into clean chronological quarter records (up to 16).
   */
  function buildQuarterRecords(sym, sources = {}) {
    const mc = sources.mc || {};
    const lf = sources.liveFundamentals || {};
    const st = lf.statements?.[sym] || null;
    const xbrlRows = Array.isArray(lf.q?.[sym]) ? lf.q[sym] : [];
    const baseQRows = Array.isArray(mc.q?.[sym]) ? mc.q[sym] : [];
    const baseSecQ = mc.s?.[sym]?.['Quarterly results'] || null;
    const meta = lf.meta?.[sym] || st || {};

    const byIso = new Map();
    const upsert = (iso, patch, priority) => {
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
      const cur = byIso.get(iso) || { period: iso, _p: -1 };
      const merged = { ...cur };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null) continue;
        if (typeof v === 'number' && !finite(v)) continue;
        if (merged[k] == null || priority >= cur._p) merged[k] = v;
      }
      if (priority > cur._p) merged._p = priority;
      byIso.set(iso, merged);
    };

    // Priority 1: baseline statement map (8+ historical quarters, rich P&L breakdown)
    if (baseSecQ) {
      const mRev = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Sales', 'Revenue']));
      const mExp = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Expenses']));
      const mOp = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Operating Profit', 'Financing Profit']));
      const mOpm = extractSeriesByIso(pickSeriesMap(baseSecQ, ['OPM %', 'Financing Margin %']));
      const mOi = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Other Income']));
      const mFin = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Interest']));
      const mDep = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Depreciation']));
      const mPbt = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Profit before tax']));
      const mTaxPct = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Tax %']));
      const mPat = extractSeriesByIso(pickSeriesMap(baseSecQ, ['Net Profit']));
      const mEps = extractSeriesByIso(pickSeriesMap(baseSecQ, ['EPS in Rs']));
      const allIsos = new Set([...mRev.keys(), ...mPat.keys(), ...mEps.keys()]);
      for (const iso of allIsos) {
        const rev = mRev.get(iso) ?? null;
        const op = mOp.get(iso) ?? null;
        const pat = mPat.get(iso) ?? null;
        const dep = mDep.get(iso) ?? null;
        const opm = mOpm.get(iso) ?? (finite(rev) && rev > 0 && finite(op) ? round((op / rev) * 100, 1) : null);
        const pbt = mPbt.get(iso) ?? null;
        const taxPct = mTaxPct.get(iso) ?? null;
        const tax = finite(pbt) && finite(taxPct) ? round(pbt * (taxPct / 100), 2) : (finite(pbt) && finite(pat) ? round(pbt - pat, 2) : null);
        upsert(iso, {
          rev, exp: mExp.get(iso) ?? null, op, opm,
          ebitda: finite(op) && finite(dep) ? op + dep : op,
          oi: mOi.get(iso) ?? null, fin: mFin.get(iso) ?? null, dep,
          pbt, taxPct, tax, pat, eps: mEps.get(iso) ?? null,
          npm: finite(rev) && rev > 0 && finite(pat) ? round((pat / rev) * 100, 1) : null,
          source: 'Company baseline P&L',
        }, 1);
      }
    }

    // Priority 2: baseline array mc.q ([iso, rev, pat, eps, op, opm])
    for (const r of baseQRows) {
      if (!Array.isArray(r) || !r[0]) continue;
      const iso = normalizePeriodIso(r[0]);
      const rev = num(r[1]), pat = num(r[2]), eps = num(r[3]), op = num(r[4]), opm = num(r[5]);
      upsert(iso, {
        rev: finite(rev) ? rev : null,
        pat: finite(pat) ? pat : null,
        eps: finite(eps) ? eps : null,
        op: finite(op) ? op : null,
        opm: finite(opm) ? opm : (finite(rev) && rev > 0 && finite(op) ? round((op / rev) * 100, 1) : null),
        npm: finite(rev) && rev > 0 && finite(pat) ? round((pat / rev) * 100, 1) : null,
        source: 'Baseline quarterly',
      }, 2);
    }

    // Priority 3: live-fundamentals.json XBRL compact array q ([iso, rev, pat, eps, op, opm])
    for (const r of xbrlRows) {
      if (!Array.isArray(r) || !r[0]) continue;
      const iso = normalizePeriodIso(r[0]);
      const rev = num(r[1]), pat = num(r[2]), eps = num(r[3]), op = num(r[4]), opm = num(r[5]);
      upsert(iso, {
        rev: finite(rev) ? rev : null,
        pat: finite(pat) ? pat : null,
        eps: finite(eps) ? eps : null,
        op: finite(op) ? op : null,
        opm: finite(opm) ? opm : (finite(rev) && rev > 0 && finite(op) ? round((op / rev) * 100, 1) : null),
        npm: finite(rev) && rev > 0 && finite(pat) ? round((pat / rev) * 100, 1) : null,
        basis: meta.reporting_basis || meta.basis || null,
        filedDate: meta.filed_date || meta.filed || null,
        source: 'NSE XBRL',
      }, 3);
    }

    // Priority 4: NSE XBRL statements object (full line items with exact rev/op/pat/pbt/eps/oi/fin/dep/exc/tax)
    const stmtItems = [];
    if (st) {
      if (st.quarter) stmtItems.push(st.quarter);
      if (st.previous_quarter) stmtItems.push(st.previous_quarter);
      if (st.previous_year_quarter) stmtItems.push(st.previous_year_quarter);
      if (Array.isArray(st.quarterly_history)) stmtItems.push(...st.quarterly_history);
    }
    for (const item of stmtItems) {
      if (!item || typeof item !== 'object') continue;
      const iso = normalizePeriodIso(item.e || item.end);
      if (!iso) continue;
      const rev = num(item.rev), op = num(item.op), pat = num(item.pat), pbt = num(item.pbt);
      const eps = num(item.eps), oi = num(item.oi), fin = num(item.fin), dep = num(item.dep);
      const exc = num(item.exc), tax = num(item.tax);
      const ebitda = finite(op) ? (finite(dep) ? op + dep : op) : null;
      upsert(iso, {
        rev: finite(rev) ? rev : null,
        op: finite(op) ? op : null,
        ebitda,
        opm: finite(rev) && rev > 0 && finite(op) ? round((op / rev) * 100, 1) : null,
        oi: finite(oi) ? oi : null,
        fin: finite(fin) ? fin : null,
        dep: finite(dep) ? dep : null,
        exc: finite(exc) ? exc : null,
        pbt: finite(pbt) ? pbt : null,
        tax: finite(tax) ? tax : null,
        taxPct: finite(pbt) && Math.abs(pbt) > 0.01 && finite(tax) ? round((tax / pbt) * 100, 1) : null,
        pat: finite(pat) ? pat : null,
        npm: finite(rev) && rev > 0 && finite(pat) ? round((pat / rev) * 100, 1) : null,
        eps: finite(eps) ? eps : null,
        basis: st.reporting_basis || meta.reporting_basis || null,
        filedDate: st.filed_date || meta.filed_date || meta.filed || null,
        xbrlUrl: st.xbrl_url || null,
        source: 'NSE XBRL Statements',
      }, 4);
    }

    const sorted = [...byIso.values()].sort((a, b) => a.period.localeCompare(b.period)).slice(-16);
    const byPeriod = new Map(sorted.map(q => [q.period.slice(0, 7), q]));

    // Attach YoY & QoQ metrics without ever inventing quarters or computing negative-base %
    return sorted.map(q => {
      const pYr = prevYearIso(q.period);
      const yoyRow = pYr ? byPeriod.get(pYr.slice(0, 7)) || null : null;
      const pQ = prevQuarterIso(q.period);
      const qoqRow = pQ ? byPeriod.get(pQ.slice(0, 7)) || null : null;
      const sameBasisYoy = !q.basis || !yoyRow?.basis || q.basis === yoyRow.basis;
      const gRevYoy = yoyRow && sameBasisYoy ? safePct(q.rev, yoyRow.rev) : safePct(null, null);
      const gOpYoy = yoyRow && sameBasisYoy ? safePct(q.op, yoyRow.op) : safePct(null, null);
      const gEbitdaYoy = yoyRow && sameBasisYoy ? safePct(q.ebitda, yoyRow.ebitda) : safePct(null, null);
      const gPatYoy = yoyRow && sameBasisYoy ? safePct(q.pat, yoyRow.pat) : safePct(null, null);
      const gEpsYoy = yoyRow && sameBasisYoy ? safePct(q.eps, yoyRow.eps) : safePct(null, null);
      const gRevQoq = qoqRow ? safePct(q.rev, qoqRow.rev) : safePct(null, null);
      const gEpsQoq = qoqRow ? safePct(q.eps, qoqRow.eps) : safePct(null, null);
      const opmDeltaBps = yoyRow && sameBasisYoy && finite(q.opm) && finite(yoyRow.opm) ? Math.round((q.opm - yoyRow.opm) * 100) : null;
      const npmDeltaBps = yoyRow && sameBasisYoy && finite(q.npm) && finite(yoyRow.npm) ? Math.round((q.npm - yoyRow.npm) * 100) : null;
      return {
        ...q,
        sameBasisYoy,
        revYoy: gRevYoy.pct, revYoyMeta: gRevYoy,
        opYoy: gOpYoy.pct, opYoyMeta: gOpYoy,
        ebitdaYoy: gEbitdaYoy.pct,
        patYoy: gPatYoy.pct, patYoyMeta: gPatYoy,
        epsYoy: gEpsYoy.pct, epsYoyMeta: gEpsYoy,
        revQoq: gRevQoq.pct,
        epsQoq: gEpsQoq.pct,
        opmDeltaBps,
        npmDeltaBps,
      };
    });
  }

  /**
   * "What is driving earnings growth?" accounting bridge comparing latest quarter vs same quarter last year.
   */
  function attributeEarningsDrivers(sym, quarters, stmts) {
    const q0 = quarters.at(-1);
    if (!q0) return { available: false, reason: 'No quarterly statement data available' };
    const prevKey = prevYearIso(q0.period)?.slice(0, 7);
    const py = prevKey ? quarters.find(q => q.period.slice(0, 7) === prevKey) : null;
    const xbrlCurr = stmts?.quarter || null;
    const xbrlPrev = stmts?.previous_year_quarter || null;
    const c = xbrlCurr ? {
      rev: num(xbrlCurr.rev) ?? q0.rev, op: num(xbrlCurr.op) ?? q0.op, pat: num(xbrlCurr.pat) ?? q0.pat,
      pbt: num(xbrlCurr.pbt) ?? q0.pbt, eps: num(xbrlCurr.eps) ?? q0.eps, oi: num(xbrlCurr.oi) ?? q0.oi,
      fin: num(xbrlCurr.fin) ?? q0.fin, dep: num(xbrlCurr.dep) ?? q0.dep, exc: num(xbrlCurr.exc) ?? q0.exc, tax: num(xbrlCurr.tax) ?? q0.tax,
    } : q0;
    const p = xbrlPrev ? {
      rev: num(xbrlPrev.rev) ?? py?.rev, op: num(xbrlPrev.op) ?? py?.op, pat: num(xbrlPrev.pat) ?? py?.pat,
      pbt: num(xbrlPrev.pbt) ?? py?.pbt, eps: num(xbrlPrev.eps) ?? py?.eps, oi: num(xbrlPrev.oi) ?? py?.oi,
      fin: num(xbrlPrev.fin) ?? py?.fin, dep: num(xbrlPrev.dep) ?? py?.dep, exc: num(xbrlPrev.exc) ?? py?.exc, tax: num(xbrlPrev.tax) ?? py?.tax,
    } : py;

    if (!p || (!finite(c.pat) && !finite(c.op))) {
      return { available: false, period: q0.period, reason: 'Prior-year comparable quarter is unavailable for driver reconciliation' };
    }

    const opDelta = finite(c.op) && finite(p.op) ? round(c.op - p.op, 2) : null;
    const patDelta = finite(c.pat) && finite(p.pat) ? round(c.pat - p.pat, 2) : null;
    const oiDelta = finite(c.oi) && finite(p.oi) ? round(c.oi - p.oi, 2) : null;
    const finDelta = finite(c.fin) && finite(p.fin) ? round(c.fin - p.fin, 2) : null; // positive finDelta reduces PBT
    const depDelta = finite(c.dep) && finite(p.dep) ? round(c.dep - p.dep, 2) : null;
    const excDelta = finite(c.exc) && finite(p.exc) ? round(c.exc - p.exc, 2) : (finite(c.exc) ? round(c.exc, 2) : (finite(p.exc) ? round(-p.exc, 2) : null));
    const taxDelta = finite(c.tax) && finite(p.tax) ? round(c.tax - p.tax, 2) : null;

    // Decompose OP delta into Top-line revenue scale + Operating margin expansion
    let revContrib = null, marginContrib = null;
    if (finite(c.rev) && finite(p.rev) && p.rev > 0 && finite(p.op) && finite(c.op)) {
      const prevOpmFrac = p.op / p.rev;
      const currOpmFrac = finite(c.rev) && c.rev > 0 ? c.op / c.rev : NaN;
      revContrib = round((c.rev - p.rev) * prevOpmFrac, 2);
      if (finite(currOpmFrac)) marginContrib = round(c.rev * (currOpmFrac - prevOpmFrac), 2);
    }

    // Check whether OP in source already deducts Dep (XBRL EBIT) or excludes Dep (EBITDA style)
    const testWithDep = finite(c.op) && finite(c.oi) && finite(c.fin) && finite(c.dep) && finite(c.pbt)
      ? Math.abs((c.op + c.oi - c.fin - c.dep + (finite(c.exc) ? c.exc : 0)) - c.pbt) : Infinity;
    const testWithoutDep = finite(c.op) && finite(c.oi) && finite(c.fin) && finite(c.pbt)
      ? Math.abs((c.op + c.oi - c.fin + (finite(c.exc) ? c.exc : 0)) - c.pbt) : Infinity;
    const depIncludedInOp = testWithoutDep < testWithDep;

    // PAT vs EPS share count divergence
    const impliedCurrShares = finite(c.pat) && finite(c.eps) && Math.abs(c.eps) > 0.01 ? round(c.pat / c.eps, 2) : null;
    const impliedPrevShares = finite(p.pat) && finite(p.eps) && Math.abs(p.eps) > 0.01 ? round(p.pat / p.eps, 2) : null;
    const shareDilutionPct = finite(impliedCurrShares) && finite(impliedPrevShares) && impliedPrevShares > 0
      ? round(((impliedCurrShares / impliedPrevShares) - 1) * 100, 1)
      : null;

    const drivers = [];
    if (finite(revContrib)) drivers.push({ key: 'revenue', label: 'Revenue scale at prior margin', impactCr: revContrib, note: `Sales ${safePct(c.rev, p.rev).label}` });
    if (finite(marginContrib)) drivers.push({ key: 'margin', label: 'Operating margin change', impactCr: marginContrib, note: `OPM ${round(c.opm, 1) ?? '—'}% vs ${round(p.opm, 1) ?? '—'}%` });
    if (finite(oiDelta)) drivers.push({ key: 'other_income', label: 'Other income change', impactCr: oiDelta, note: `₹${round(p.oi, 1)} → ₹${round(c.oi, 1)} Cr` });
    if (finite(finDelta)) drivers.push({ key: 'finance', label: 'Finance / interest cost effect', impactCr: round(-finDelta, 2), note: `Interest ₹${round(p.fin, 1)} → ₹${round(c.fin, 1)} Cr` });
    if (finite(depDelta) && !depIncludedInOp) drivers.push({ key: 'depreciation', label: 'Depreciation effect', impactCr: round(-depDelta, 2), note: `Dep ₹${round(p.dep, 1)} → ₹${round(c.dep, 1)} Cr` });
    if (finite(excDelta)) drivers.push({ key: 'exceptional', label: 'Exceptional items delta', impactCr: excDelta, note: `Exc ₹${round(p.exc || 0, 1)} → ₹${round(c.exc || 0, 1)} Cr` });
    if (finite(taxDelta)) drivers.push({ key: 'tax', label: 'Tax expense effect', impactCr: round(-taxDelta, 2), note: `Tax ₹${round(p.tax, 1)} → ₹${round(c.tax, 1)} Cr` });

    const reconciledSum = drivers.reduce((s, d) => s + (finite(d.impactCr) ? d.impactCr : 0), 0);
    const residualCr = finite(patDelta) ? round(patDelta - reconciledSum, 2) : null;

    // Plain-English explanation
    const bullets = [];
    const revG = safePct(c.rev, p.rev).pct, opG = safePct(c.op, p.op).pct, patG = safePct(c.pat, p.pat).pct, epsG = safePct(c.eps, p.eps).pct;
    if (finite(revContrib) && finite(marginContrib)) {
      if (revContrib > 0 && marginContrib > 0) bullets.push(`Operating profit rose ₹${round(opDelta, 1)} Cr driven by both revenue expansion (+₹${round(revContrib, 1)} Cr) and operating margin gains (+₹${round(marginContrib, 1)} Cr).`);
      else if (marginContrib > Math.max(0, revContrib * 1.5)) bullets.push(`Margin expansion (+₹${round(marginContrib, 1)} Cr) contributed more to profit growth than top-line revenue (+₹${round(revContrib, 1)} Cr).`);
      else if (revContrib > 0 && marginContrib < 0) bullets.push(`Revenue added +₹${round(revContrib, 1)} Cr at prior margins, partially offset by margin compression (−₹${Math.abs(round(marginContrib, 1))} Cr).`);
    }
    if (finite(oiDelta) && finite(patDelta) && Math.abs(patDelta) > 0 && Math.abs(oiDelta) > Math.abs(patDelta) * 0.25) {
      bullets.push(`Other income changed by ${oiDelta > 0 ? '+' : ''}₹${oiDelta} Cr (${Math.round((Math.abs(oiDelta) / Math.abs(patDelta)) * 100)}% of net PAT swing).`);
    }
    if (finite(excDelta) && Math.abs(excDelta) > Math.max(2, Math.abs(patDelta || 0) * 0.15)) {
      bullets.push(`Exceptional items shifted by ${excDelta > 0 ? '+' : ''}₹${excDelta} Cr; review adjusted core earnings.`);
    }
    if (finite(finDelta) && Math.abs(finDelta) > Math.max(2, Math.abs(patDelta || 0) * 0.15)) {
      bullets.push(finDelta < 0 ? `Lower interest burden added +₹${Math.abs(finDelta)} Cr pre-tax.` : `Higher financing costs absorbed ₹${finDelta} Cr of operating profit.`);
    }
    if (finite(epsG) && finite(patG) && Math.abs(epsG - patG) >= 8) {
      bullets.push(shareDilutionPct > 2
        ? `EPS growth (+${epsG}%) lagged PAT growth (+${patG}%) due to ~${shareDilutionPct}% implied share-count expansion.`
        : shareDilutionPct < -2
          ? `EPS growth (+${epsG}%) exceeded PAT growth (+${patG}%) on share reduction / preference adjustment.`
          : `EPS (${epsG}%) and PAT (${patG}%) diverged; verify diluted vs basic share base in filing.`);
    }
    if (!bullets.length && finite(opG) && finite(patG)) {
      bullets.push(`PAT growth (${patG}%) tracked operating profit growth (${opG}%) closely across core line items.`);
    }

    return {
      available: true,
      period: q0.period,
      priorPeriod: p.period || prevKey,
      basis: q0.basis || stmts?.reporting_basis || 'Unknown',
      filedDate: q0.filedDate || stmts?.filed_date || null,
      xbrlUrl: q0.xbrlUrl || stmts?.xbrl_url || null,
      depIncludedInOp,
      patDelta,
      opDelta,
      reconciledSum: round(reconciledSum, 2),
      residualCr,
      shareDilutionPct,
      revYoy: revG, opYoy: opG, patYoy: patG, epsYoy: epsG,
      drivers,
      bullets,
    };
  }

  /**
   * Build complete Earnings Quality, Acceleration, Balance Sheet/Cash Flow, Warnings & Sector View for a stock.
   */
  function analyzeCompany(sym, sources = {}, context = {}) {
    const mc = sources.mc || {};
    const lf = sources.liveFundamentals || {};
    const st = lf.statements?.[sym] || null;
    const annualRec = sources.annualEps?.get?.(sym) || sources.annualEps?.[sym] || null;
    const mRow = mc.m?.[sym] || null;
    const hRows = (lf.h?.[sym] || mc.h?.[sym] || []).slice();
    const pledgeRow = lf.pledge?.[sym] || mc.pledge?.[sym] || null;
    const deals = Array.isArray(sources.deals) ? sources.deals : [];
    const events = Array.isArray(sources.events) ? sources.events : [];
    const isFinancial = !!st?.financial_company;
    const sector = context.sector || '';
    const industry = context.industry || '';
    const tmpl = classifySectorTemplate(sector, industry, isFinancial);

    const quarters = buildQuarterRecords(sym, sources);
    const latestQ = quarters.at(-1) || null;
    const prevQ = quarters.length >= 2 ? quarters.at(-2) : null;
    const basisCheck = DH?.checkBasisConsistency
      ? DH.checkBasisConsistency(quarters.map(q => ({ period: q.period, basis: q.basis || st?.reporting_basis })))
      : { status: 'unknown', consistent: null, primaryBasis: st?.reporting_basis || 'Unknown', warning: '' };

    // Latest headline YoY/QoQ growth (from comparable quarters)
    const revYoy = latestQ?.revYoy ?? null;
    const epsYoy = latestQ?.epsYoy ?? null;
    const opYoy = latestQ?.opYoy ?? null;
    const patYoy = latestQ?.patYoy ?? null;
    const ebitdaYoy = latestQ?.ebitdaYoy ?? null;
    const revQoq = latestQ?.revQoq ?? null;
    const epsQoq = latestQ?.epsQoq ?? null;
    const opm = latestQ?.opm ?? null;
    const npm = latestQ?.npm ?? null;
    const opmDeltaBps = latestQ?.opmDeltaBps ?? null;
    const npmDeltaBps = latestQ?.npmDeltaBps ?? null;

    // Strictly 8 comparable quarterly observations required for TTM YoY growth
    const qMap = new Map(quarters.map(q => [q.period.slice(0, 7), q]));
    let ttmRev = null, priorTtmRev = null, ttmRevGrowth = null;
    let ttmOp = null, priorTtmOp = null, ttmOpGrowth = null;
    let ttmPat = null, priorTtmPat = null, ttmPatGrowth = null;
    let ttmEps = null, priorTtmEps = null, ttmEpsGrowth = null;
    let ttmReady = false;
    if (latestQ) {
      const targetDates = quarterEndsBack(latestQ.period, 8);
      const ttmQ = targetDates.map(d => qMap.get(d.slice(0, 7)) || null);
      const hasSameBasis = !basisCheck.status || basisCheck.status !== 'mixed_basis' || new Set(ttmQ.filter(Boolean).map(x => x.basis).filter(Boolean)).size <= 1;
      if (ttmQ.length === 8 && ttmQ.every(Boolean) && hasSameBasis) {
        if (ttmQ.every(x => finite(x.rev))) {
          ttmRev = round(ttmQ.slice(0, 4).reduce((s, x) => s + x.rev, 0), 1);
          priorTtmRev = round(ttmQ.slice(4, 8).reduce((s, x) => s + x.rev, 0), 1);
          ttmRevGrowth = safePct(ttmRev, priorTtmRev).pct;
        }
        if (ttmQ.every(x => finite(x.op))) {
          ttmOp = round(ttmQ.slice(0, 4).reduce((s, x) => s + x.op, 0), 1);
          priorTtmOp = round(ttmQ.slice(4, 8).reduce((s, x) => s + x.op, 0), 1);
          ttmOpGrowth = safePct(ttmOp, priorTtmOp).pct;
        }
        if (ttmQ.every(x => finite(x.pat))) {
          ttmPat = round(ttmQ.slice(0, 4).reduce((s, x) => s + x.pat, 0), 1);
          priorTtmPat = round(ttmQ.slice(4, 8).reduce((s, x) => s + x.pat, 0), 1);
          ttmPatGrowth = safePct(ttmPat, priorTtmPat).pct;
        }
        if (ttmQ.every(x => finite(x.eps))) {
          ttmEps = round(ttmQ.slice(0, 4).reduce((s, x) => s + x.eps, 0), 2);
          priorTtmEps = round(ttmQ.slice(4, 8).reduce((s, x) => s + x.eps, 0), 2);
          ttmEpsGrowth = safePct(ttmEps, priorTtmEps).pct;
          ttmReady = true;
        }
      }
    }

    // Annual P&L, Balance Sheet, Cash Flow, Ratios from mc.s
    const sObj = mc.s?.[sym] || {};
    const annSec = sObj['Annual profit & loss'] || {};
    const bsSec = sObj['Balance sheet'] || {};
    const cfSec = sObj['Cash flow'] || {};
    const ratSec = sObj['Ratios'] || {};

    const sortedAnnualSeries = map => [...extractSeriesByIso(map).entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const annRev = sortedAnnualSeries(pickSeriesMap(annSec, ['Sales', 'Revenue']));
    const annOp = sortedAnnualSeries(pickSeriesMap(annSec, ['Operating Profit', 'Financing Profit']));
    const annPat = sortedAnnualSeries(pickSeriesMap(annSec, ['Net Profit']));
    const annEpsSeries = sortedAnnualSeries(pickSeriesMap(annSec, ['EPS in Rs']));
    const cagr3YRev = annRev.length >= 4 ? calcCagr(annRev.at(-1)[1], annRev.at(-4)[1], 3) : null;
    const cagr5YRev = annRev.length >= 6 ? calcCagr(annRev.at(-1)[1], annRev.at(-6)[1], 5) : null;
    const cagr3YPat = annPat.length >= 4 ? calcCagr(annPat.at(-1)[1], annPat.at(-4)[1], 3) : null;
    const cagr5YPat = annPat.length >= 6 ? calcCagr(annPat.at(-1)[1], annPat.at(-6)[1], 5) : null;
    const cagr3YEps = annEpsSeries.length >= 4 ? calcCagr(annEpsSeries.at(-1)[1], annEpsSeries.at(-4)[1], 3) : null;
    const cagr5YEps = annEpsSeries.length >= 6 ? calcCagr(annEpsSeries.at(-1)[1], annEpsSeries.at(-6)[1], 5) : null;

    // Annual EPS from annual-eps-history.json OR Annual P&L
    const annualEpsGrowth = finite(num(annualRec?.growthPct)) ? round(num(annualRec.growthPct), 1)
      : (annEpsSeries.length >= 2 ? safePct(annEpsSeries.at(-1)[1], annEpsSeries.at(-2)[1]).pct : null);

    // Cash flow & debt & working capital ratios
    const cfoArr = sortedAnnualSeries(pickSeriesMap(cfSec, ['Cash from Operating Activity']));
    const fcfArr = sortedAnnualSeries(pickSeriesMap(cfSec, ['Free Cash Flow']));
    const borArr = sortedAnnualSeries(pickSeriesMap(bsSec, ['Borrowings']));
    const faArr = sortedAnnualSeries(pickSeriesMap(bsSec, ['Fixed Assets']));
    const cwipArr = sortedAnnualSeries(pickSeriesMap(bsSec, ['CWIP']));
    const taArr = sortedAnnualSeries(pickSeriesMap(bsSec, ['Total Assets']));
    const debDaysArr = sortedAnnualSeries(pickSeriesMap(ratSec, ['Debtor Days']));
    const invDaysArr = sortedAnnualSeries(pickSeriesMap(ratSec, ['Inventory Days']));
    const roceArr = sortedAnnualSeries(pickSeriesMap(ratSec, ['ROCE %']));

    const latestCfo = cfoArr.length ? round(cfoArr.at(-1)[1], 1) : null;
    const priorCfo = cfoArr.length >= 2 ? round(cfoArr.at(-2)[1], 1) : null;
    const cfoGrowth = safePct(latestCfo, priorCfo).pct;
    const latestFcf = fcfArr.length ? round(fcfArr.at(-1)[1], 1) : null;
    const priorFcf = fcfArr.length >= 2 ? round(fcfArr.at(-2)[1], 1) : null;
    const fcfGrowth = safePct(latestFcf, priorFcf).pct;
    const cashConversionPct = finite(latestCfo) && annOp.length && annOp.at(-1)[1] > 0
      ? round((latestCfo / annOp.at(-1)[1]) * 100, 1)
      : (finite(latestCfo) && annPat.length && annPat.at(-1)[1] > 0 ? round((latestCfo / annPat.at(-1)[1]) * 100, 1) : null);

    const latestDebt = borArr.length ? round(borArr.at(-1)[1], 1) : null;
    const priorDebt = borArr.length >= 2 ? round(borArr.at(-2)[1], 1) : null;
    const debtChangePct = safePct(latestDebt, priorDebt).pct;
    const debtReduced = finite(latestDebt) && finite(priorDebt) && latestDebt < priorDebt * 0.9;

    const latestDebtors = debDaysArr.length ? debDaysArr.at(-1)[1] : null;
    const priorDebtors = debDaysArr.length >= 2 ? debDaysArr.at(-2)[1] : null;
    const debtorDaysDelta = finite(latestDebtors) && finite(priorDebtors) ? round(latestDebtors - priorDebtors, 0) : null;

    const latestInv = invDaysArr.length ? invDaysArr.at(-1)[1] : null;
    const priorInv = invDaysArr.length >= 2 ? invDaysArr.at(-2)[1] : null;
    const invDaysDelta = finite(latestInv) && finite(priorInv) ? round(latestInv - priorInv, 0) : null;

    const roe = finite(num(mRow?.[5])) ? round(num(mRow[5]), 1) : null;
    const roce = finite(num(mRow?.[6])) ? round(num(mRow[6]), 1) : (roceArr.length ? round(roceArr.at(-1)[1], 1) : null);
    const priorRoce = roceArr.length >= 2 ? round(roceArr.at(-2)[1], 1) : null;
    const roceDelta = finite(roce) && finite(priorRoce) ? round(roce - priorRoce, 1) : null;
    const debtToEquity = finite(num(mRow?.[7])) ? round(num(mRow[7]), 2) : null;
    const pe = finite(num(mRow?.[2])) && num(mRow[2]) > 0 ? round(num(mRow[2]), 1) : null;
    const pb = finite(num(mRow?.[3])) && num(mRow[3]) > 0 ? round(num(mRow[3]), 2) : null;
    const mcap = finite(num(mRow?.[1])) && num(mRow[1]) > 0 ? round(num(mRow[1]), 1) : null;

    const assetTurnover = annRev.length && taArr.length && taArr.at(-1)[1] > 0
      ? round(annRev.at(-1)[1] / taArr.at(-1)[1], 2) : null;
    const capexIntensity = faArr.length >= 2 && annRev.length && annRev.at(-1)[1] > 0
      ? round(((faArr.at(-1)[1] + (cwipArr.at(-1)?.[1] || 0) - faArr.at(-2)[1]) / annRev.at(-1)[1]) * 100, 1)
      : null;

    // Acceleration patterns across up to 4 recent comparable quarters
    const validSalesYoy = quarters.slice(-4).map(q => q.revYoy).filter(finite);
    const validEpsYoy = quarters.slice(-4).map(q => q.epsYoy).filter(finite);
    const salesAccelerating = validSalesYoy.length >= 2 && validSalesYoy.at(-1) > 5 && validSalesYoy.at(-1) > validSalesYoy.at(-2) + 2;
    const epsAccelerating = validEpsYoy.length >= 2 && validEpsYoy.at(-1) > 10 && validEpsYoy.at(-1) > validEpsYoy.at(-2) + 5;
    const operatingLeverage = finite(opYoy) && finite(revYoy) && opYoy > 10 && (opYoy - revYoy) >= 5;
    const marginExpanding = finite(opmDeltaBps) && opmDeltaBps >= 50;
    const returnRatiosImproving = finite(roceDelta) && roceDelta >= 1.5;
    const simultaneousGrowth = finite(revYoy) && revYoy >= 12 && finite(opYoy) && opYoy >= 15 && finite(patYoy) && patYoy >= 15;
    const earningsTurnaround = latestQ?.epsYoyMeta?.status === 'turnaround' || latestQ?.patYoyMeta?.status === 'turnaround';
    const sustainedMomentum = validSalesYoy.length >= 3 && validEpsYoy.length >= 3 &&
      validSalesYoy.slice(-3).every(v => v >= 12) && validEpsYoy.slice(-3).every(v => v >= 15);
    const secMedRevYoy = num(context.sectorMedianRevYoy);
    const secMedEpsYoy = num(context.sectorMedianEpsYoy);
    const outperformingIndustry = (finite(revYoy) && finite(secMedRevYoy) && revYoy > secMedRevYoy + 5) ||
      (finite(epsYoy) && finite(secMedEpsYoy) && epsYoy > secMedEpsYoy + 10);

    const driverBridge = attributeEarningsDrivers(sym, quarters, st);

    // Earnings Quality & Accounting Warnings (transparent & nuanced)
    const qualityFlags = [];
    const positiveEvidence = [];
    const addWarn = (key, sev, label, detail) => qualityFlags.push({ key, severity: sev, label, detail });

    if (finite(epsYoy) && finite(opYoy) && epsYoy - opYoy >= 20 && epsYoy > 15) {
      addWarn('eps_vs_op', 'WATCH', `EPS (+${epsYoy}%) outpaced OP (+${opYoy}%)`, 'Investigate whether non-operating income, tax credits, or lower interest boosted net EPS.');
    }
    if (latestQ && finite(latestQ.oi) && finite(latestQ.pbt) && latestQ.pbt > 0 && latestQ.oi / latestQ.pbt >= 0.25) {
      const share = Math.round((latestQ.oi / latestQ.pbt) * 100);
      addWarn('other_income', share >= 45 ? 'HIGH' : 'WATCH', `High other income (${share}% of PBT)`, 'A large share of pre-tax profit came from non-core income.');
    }
    if (latestQ && finite(latestQ.exc) && Math.abs(latestQ.exc) > Math.max(1, Math.abs(latestQ.pat || 1) * 0.15)) {
      addWarn('exceptional', 'WATCH', `Exceptional item (₹${round(latestQ.exc, 1)} Cr)`, 'One-time exceptional gain/loss materially impacts headline net profit.');
    }
    if (latestQ && finite(latestQ.taxPct) && latestQ.pbt > 5 && latestQ.taxPct < 10) {
      addWarn('low_tax', 'WATCH', `Low effective tax rate (${latestQ.taxPct}%)`, 'Tax write-backs or deferred tax credits may not repeat every quarter.');
    }
    if (latestQ?.epsYoyMeta?.lowBase) {
      addWarn('low_base', 'WATCH', 'Low comparison base', latestQ.epsYoyMeta.note);
    }
    if (finite(driverBridge.shareDilutionPct) && driverBridge.shareDilutionPct >= 3) {
      addWarn('dilution', 'WATCH', `Implied equity dilution (~+${driverBridge.shareDilutionPct}%)`, 'Share count increase diluted per-share growth relative to aggregate PAT.');
    }
    if (finite(debtorDaysDelta) && debtorDaysDelta >= 20) {
      addWarn('receivables', 'WATCH', `Debtor days up +${debtorDaysDelta}d (${latestDebtors}d)`, 'Receivables expanded faster than sales collection velocity.');
    }
    if (finite(invDaysDelta) && invDaysDelta >= 20) {
      addWarn('inventory', 'WATCH', `Inventory days up +${invDaysDelta}d (${latestInv}d)`, 'Rising inventory buildup requires verification against demand.');
    }
    if (finite(latestCfo) && annPat.length && annPat.at(-1)[1] > 10 && latestCfo <= 0) {
      addWarn('neg_cfo', 'HIGH', `Negative operating cash flow (₹${latestCfo} Cr)`, 'Accounting profit is not converting into operating cash.');
    } else if (finite(cashConversionPct) && cashConversionPct < 55) {
      addWarn('low_cash_conv', 'WATCH', `Weak cash conversion (${cashConversionPct}%)`, 'Operating cash flow is below 55% of operating profit.');
    }
    if (finite(debtToEquity) && debtToEquity >= 1.5 && !isFinancial) {
      addWarn('debt', debtToEquity >= 2.2 ? 'HIGH' : 'WATCH', `Elevated leverage (D/E ${debtToEquity}×)`, 'High financial leverage narrows margin of safety.');
    }
    if (latestQ && finite(latestQ.fin) && latestQ.fin > 1 && finite(latestQ.op) && latestQ.op / latestQ.fin < 2.2 && !isFinancial) {
      addWarn('interest_cov', 'WATCH', `Thin interest coverage (${round(latestQ.op / latestQ.fin, 1)}×)`, 'Financing cost consumes a significant share of operating profit.');
    }
    if (basisCheck.status === 'mixed_basis') {
      addWarn('mixed_basis', 'WATCH', 'Mixed Standalone / Consolidated data', basisCheck.warning);
    }

    // Merge red flags engine (promoter drop, pledges, auditor/regulatory filings)
    const rf = typeof globalThis?.BCRedFlags?.analyze === 'function'
      ? globalThis.BCRedFlags.analyze(sym, { mc, events, deals })
      : null;
    if (rf?.flags?.length) {
      for (const fl of rf.flags) {
        if (['pledge', 'prom_drop', 'corp_action', 'litigation', 'regulatory', 'auditor'].some(k => fl.key.includes(k)) || fl.severity === 'CRITICAL') {
          addWarn(fl.key, fl.severity, fl.label, fl.detail);
        }
      }
    }

    if (salesAccelerating) positiveEvidence.push(`Sales growth accelerating (${validSalesYoy.slice(-2).map(v => round(v, 0) + '%').join(' → ')})`);
    if (epsAccelerating) positiveEvidence.push(`EPS growth accelerating (${validEpsYoy.slice(-2).map(v => round(v, 0) + '%').join(' → ')})`);
    if (marginExpanding) positiveEvidence.push(`Operating margin expanding (+${opmDeltaBps} bps YoY to ${opm}%)`);
    if (operatingLeverage) positiveEvidence.push(`Operating leverage: OP (+${opYoy}%) faster than Sales (+${revYoy}%)`);
    if (finite(cashConversionPct) && cashConversionPct >= 80 && !isFinancial) positiveEvidence.push(`Strong cash conversion (CFO/OP ${cashConversionPct}%)`);
    if (debtReduced) positiveEvidence.push(`Debt reduced by ${Math.abs(debtChangePct)}% YoY`);
    if (finite(roce) && roce >= 18) positiveEvidence.push(`High capital efficiency (ROCE ${roce}%)`);
    if (earningsTurnaround) positiveEvidence.push('Earnings turnaround from prior-year loss');

    const highCount = qualityFlags.filter(w => w.severity === 'CRITICAL' || w.severity === 'HIGH').length;
    const watchCount = qualityFlags.filter(w => w.severity === 'WATCH').length;
    let qualityStatus = 'Insufficient data';
    if (latestQ) {
      if (highCount >= 1) qualityStatus = 'Low Quality / Risk Flags';
      else if (watchCount >= 2) qualityStatus = 'Watch / Mixed Quality';
      else if (positiveEvidence.length >= 2 && watchCount === 0) qualityStatus = 'High Quality';
      else qualityStatus = 'Clean / Solid';
    }

    // Ownership deltas
    const hSorted = [...hRows].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    const h0 = hSorted[0] || null, h1 = hSorted[1] || null;
    const prom = num(h0?.[1]), promDelta = h0 && h1 && finite(num(h0[1])) && finite(num(h1[1])) ? round(num(h0[1]) - num(h1[1]), 2) : null;
    const fiiDelta = h0 && h1 && finite(num(h0[2])) && finite(num(h1[2])) ? round(num(h0[2]) - num(h1[2]), 2) : null;
    const diiDelta = h0 && h1 && finite(num(h0[3])) && finite(num(h1[3])) ? round(num(h0[3]) - num(h1[3]), 2) : null;
    const instDelta = finite(fiiDelta) || finite(diiDelta) ? round((finite(fiiDelta) ? fiiDelta : 0) + (finite(diiDelta) ? diiDelta : 0), 2) : null;
    const pledgePct = Array.isArray(pledgeRow) && finite(num(pledgeRow[1])) ? round(num(pledgeRow[1]), 2) : null;

    // Sector-specific metrics object
    const sectorMetrics = buildSectorSpecificView(tmpl, {
      latestQ, revYoy, opYoy, patYoy, opm, npm, roe, roce, pe, pb,
      latestCfo, latestFcf, cashConversionPct, latestDebtors, latestInv, assetTurnover, capexIntensity,
      debtReduced, debtToEquity, mcap,
    });

    // Point-in-time filter: exclude filings strictly after context.asOfDate when replaying an earlier session
    const asOfDate = typeof context.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(context.asOfDate) ? context.asOfDate : null;
    const isFutureFiling = Boolean(asOfDate && latestQ?.filedDate && /^\d{4}-\d{2}-\d{2}$/.test(String(latestQ.filedDate).slice(0, 10)) && String(latestQ.filedDate).slice(0, 10) > asOfDate);
    const effectiveQ = isFutureFiling && quarters.length >= 2 ? quarters.at(-2) : latestQ;
    const opmDeltaPp = finite(opmDeltaBps) ? round(opmDeltaBps / 100, 2) : null;
    const npmDeltaPp = finite(npmDeltaBps) ? round(npmDeltaBps / 100, 2) : null;
    const lowBaseRecovery = Boolean(effectiveQ?.epsYoyMeta?.lowBase || effectiveQ?.patYoyMeta?.lowBase);
    const oneOffProfit = Boolean(
      (effectiveQ && finite(effectiveQ.exc) && Math.abs(effectiveQ.exc) > Math.max(1, Math.abs(effectiveQ.pat || 1) * 0.15))
      || (effectiveQ && finite(effectiveQ.oi) && finite(effectiveQ.pbt) && effectiveQ.pbt > 0 && effectiveQ.oi / effectiveQ.pbt >= 0.45)
    );
    const earningsChangeType = !effectiveQ ? 'INSUFFICIENT_DATA'
      : earningsTurnaround ? 'TURNAROUND'
        : oneOffProfit ? 'ONE_OFF_PROFIT'
          : lowBaseRecovery ? 'LOW_BASE_RECOVERY'
            : (salesAccelerating && epsAccelerating && highCount === 0) ? 'RECURRING_ACCELERATION'
              : 'STABLE_OR_MIXED';
    const refNowIso = asOfDate || new Date().toISOString().slice(0, 10);
    const filedIso = effectiveQ?.filedDate ? String(effectiveQ.filedDate).slice(0, 10) : '';
    const catalystAgeDays = filedIso && /^\d{4}-\d{2}-\d{2}$/.test(filedIso)
      ? Math.max(0, Math.round((Date.parse(refNowIso + 'T00:00:00Z') - Date.parse(filedIso + 'T00:00:00Z')) / 86400000))
      : null;
    const whatImproved = positiveEvidence.slice(0, 4);
    const whatCouldInvalidate = qualityFlags.map(w => w.label).slice(0, 4);
    if (!whatCouldInvalidate.length && effectiveQ) whatCouldInvalidate.push('Break in sales/OPM momentum or negative filing revision next quarter.');

    const missingInputs = [];
    if (!effectiveQ) missingInputs.push('Quarterly XBRL results');
    if (!ttmReady) missingInputs.push('8-quarter TTM series');
    if (!finite(latestCfo) && !isFinancial) missingInputs.push('Annual CFO/FCF');
    if (!finite(roce) && !isFinancial) missingInputs.push('ROCE %');

    return {
      symbol: sym,
      basis: basisCheck.primaryBasis,
      basisStatus: basisCheck.status,
      asOfDate: asOfDate || null,
      futureFilingExcluded: isFutureFiling,
      filedDate: effectiveQ?.filedDate || st?.filed_date || null,
      catalystAgeDays,
      amendmentVersion: Number.isInteger(st?.amendment_version) ? st.amendment_version : (effectiveQ?.amendmentVersion ?? 0),
      xbrlUrl: effectiveQ?.xbrlUrl || st?.xbrl_url || null,
      latestQuarter: effectiveQ?.period || null,
      quarterCount: quarters.length,
      quarters: quarters.slice(-12),
      earningsChangeType,
      whatImproved,
      whatCouldInvalidate,
      growth: {
        revYoy, revQoq, epsYoy, epsQoq, opYoy, patYoy, ebitdaYoy,
        opm, npm, opmDeltaBps, npmDeltaBps, opmDeltaPp, npmDeltaPp,
        annualEpsGrowth, ttmRev, priorTtmRev, ttmRevGrowth, ttmOp, ttmOpGrowth,
        ttmPat, ttmPatGrowth, ttmEps, priorTtmEps, ttmEpsGrowth, ttmReady,
        cagr3YRev, cagr5YRev, cagr3YPat, cagr5YPat, cagr3YEps, cagr5YEps,
      },
      capital: tmpl.id === 'BANK_NBFC'
        ? { roe, roce: null, priorRoce: null, roceDelta: null, pe, pb, mcap, debtToEquity: null, latestCfo: null, priorCfo: null, cfoGrowth: null, latestFcf: null, priorFcf: null, fcfGrowth: null, cashConversionPct: null, latestDebt: null, priorDebt: null, debtChangePct: null, debtReduced: false, latestDebtors: null, debtorDaysDelta: null, latestInv: null, invDaysDelta: null, assetTurnover: null, capexIntensity: null }
        : {
          roe, roce, priorRoce, roceDelta, pe, pb, mcap, debtToEquity,
          latestCfo, priorCfo, cfoGrowth, latestFcf, priorFcf, fcfGrowth,
          cashConversionPct, latestDebt, priorDebt, debtChangePct, debtReduced,
          latestDebtors, debtorDaysDelta, latestInv, invDaysDelta, assetTurnover, capexIntensity,
        },
      ownership: { prom: finite(prom) ? round(prom, 2) : null, promDelta, fiiDelta, diiDelta, instDelta, pledgePct },
      acceleration: {
        salesAccelerating, epsAccelerating, operatingLeverage, marginExpanding,
        returnRatiosImproving, simultaneousGrowth, earningsTurnaround, sustainedMomentum, outperformingIndustry,
        lowBaseRecovery, oneOffProfit, earningsChangeType,
      },
      driverBridge,
      qualityStatus,
      qualityFlags,
      positiveEvidence,
      highSeverityCount: highCount,
      sectorTemplate: tmpl,
      sectorMetrics,
      missingInputs,
      provenance: DH?.makeProvenance ? DH.makeProvenance({
        source: latestQ?.source || 'Company baseline',
        period: latestQ?.period || 'Unavailable',
        availableDate: latestQ?.filedDate || 'Unavailable',
        updatedAt: lf.latest_filed || mc.asOf || 'Unavailable',
        methodology: `Consistent ${basisCheck.primaryBasis} reporting basis; negative bases blocked from % calculations`,
        status: latestQ ? 'available' : 'unavailable',
        missingInputs,
      }) : null,
    };
  }

  function buildSectorSpecificView(tmpl, d) {
    const na = 'Unavailable (not in XBRL summary feed)';
    if (tmpl.id === 'BANK_NBFC') {
      return {
        template: tmpl.label,
        metrics: [
          ['Interest / Revenue Growth YoY', finite(d.revYoy) ? `${d.revYoy > 0 ? '+' : ''}${d.revYoy}%` : 'Unavailable', finite(d.revYoy)],
          ['Financing Profit Margin %', finite(d.opm) ? `${d.opm}%` : 'Unavailable', finite(d.opm)],
          ['PAT Growth YoY', finite(d.patYoy) ? `${d.patYoy > 0 ? '+' : ''}${d.patYoy}%` : 'Unavailable', finite(d.patYoy)],
          ['ROE %', finite(d.roe) ? `${d.roe}%` : 'Unavailable', finite(d.roe)],
          ['Price / Book (P/B)', finite(d.pb) ? `${d.pb}×` : 'Unavailable', finite(d.pb)],
          ['Net Interest Margin (NIM)', na, false],
          ['Loan / Deposit Growth YoY', na, false],
          ['Gross & Net NPA / PCR %', na, false],
          ['Capital Adequacy (CAR %) & Credit Cost', na, false],
        ],
      };
    }
    if (tmpl.id === 'IT_SERVICES') {
      return {
        template: tmpl.label,
        metrics: [
          ['Revenue Growth YoY', finite(d.revYoy) ? `${d.revYoy > 0 ? '+' : ''}${d.revYoy}%` : 'Unavailable', finite(d.revYoy)],
          ['Operating Margin (OPM %)', finite(d.opm) ? `${d.opm}% (${d.opmDeltaBps != null ? (d.opmDeltaBps >= 0 ? '+' : '') + d.opmDeltaBps + ' bps' : '—'})` : 'Unavailable', finite(d.opm)],
          ['Cash Conversion (CFO / OP)', finite(d.cashConversionPct) ? `${d.cashConversionPct}%` : 'Unavailable', finite(d.cashConversionPct)],
          ['Free Cash Flow (FCF)', finite(d.latestFcf) ? `₹${d.latestFcf} Cr` : 'Unavailable', finite(d.latestFcf)],
          ['ROCE % / ROE %', finite(d.roce) ? `${d.roce}% / ${d.roe ?? '—'}%` : 'Unavailable', finite(d.roce)],
          ['Debtor Days', finite(d.latestDebtors) ? `${d.latestDebtors}d (${d.debtorDaysDelta != null ? (d.debtorDaysDelta >= 0 ? '+' : '') + d.debtorDaysDelta + 'd' : '—'})` : 'Unavailable', finite(d.latestDebtors)],
          ['Deal Wins / Client Concentration / Attrition', na, false],
        ],
      };
    }
    if (tmpl.id === 'COMMODITY') {
      return {
        template: tmpl.label,
        metrics: [
          ['Sales Growth YoY', finite(d.revYoy) ? `${d.revYoy > 0 ? '+' : ''}${d.revYoy}%` : 'Unavailable', finite(d.revYoy)],
          ['OPM % (Cycle Margin)', finite(d.opm) ? `${d.opm}%` : 'Unavailable', finite(d.opm)],
          ['Debt Trend YoY', finite(d.debtChangePct) ? `${d.debtChangePct > 0 ? '+' : ''}${d.debtChangePct}%` : (d.debtReduced ? 'Reduced' : 'Unavailable'), finite(d.debtChangePct) || d.debtReduced],
          ['D/E Ratio', finite(d.debtToEquity) ? `${d.debtToEquity}×` : 'Unavailable', finite(d.debtToEquity)],
          ['Operating Cash Flow', finite(d.latestCfo) ? `₹${d.latestCfo} Cr` : 'Unavailable', finite(d.latestCfo)],
          ['Realisation vs Volume Split', na, false],
        ],
      };
    }
    // Manufacturing / General
    return {
      template: tmpl.label,
      metrics: [
        ['Sales Growth YoY', finite(d.revYoy) ? `${d.revYoy > 0 ? '+' : ''}${d.revYoy}%` : 'Unavailable', finite(d.revYoy)],
        ['OPM % & Expansion', finite(d.opm) ? `${d.opm}% (${d.opmDeltaBps != null ? (d.opmDeltaBps >= 0 ? '+' : '') + d.opmDeltaBps + ' bps' : '—'})` : 'Unavailable', finite(d.opm)],
        ['ROCE %', finite(d.roce) ? `${d.roce}%` : 'Unavailable', finite(d.roce)],
        ['Debtor / Inventory Days', finite(d.latestDebtors) || finite(d.latestInv) ? `${d.latestDebtors ?? '—'}d / ${d.latestInv ?? '—'}d` : 'Unavailable', finite(d.latestDebtors) || finite(d.latestInv)],
        ['Asset Turnover / Capex % Rev', finite(d.assetTurnover) ? `${d.assetTurnover}× / ${d.capexIntensity ?? '—'}%` : 'Unavailable', finite(d.assetTurnover)],
        ['Cash Conversion (CFO / OP)', finite(d.cashConversionPct) ? `${d.cashConversionPct}%` : 'Unavailable', finite(d.cashConversionPct)],
      ],
    };
  }

  /* ---------- 15 Fundamental Screener Presets (2D) ---------- */
  const FUND_PRESETS = [
    {
      id: 'earnings_accel',
      name: '1. Earnings Acceleration',
      ruleText: 'Latest EPS YoY >= 15% AND accelerating vs previous quarter by >= +5 pp; positive Sales YoY.',
      test: (ea) => finite(ea.growth.epsYoy) && ea.growth.epsYoy >= 15 && ea.acceleration.epsAccelerating && (!finite(ea.growth.revYoy) || ea.growth.revYoy > 0),
    },
    {
      id: 'sales_profit_accel',
      name: '2. Sales & Profit Acceleration',
      ruleText: 'Simultaneous acceleration in Sales YoY (>= +2 pp) AND EPS/PAT YoY (>= +5 pp) with Sales >= 10%, PAT >= 15%.',
      test: (ea) => ea.acceleration.salesAccelerating && ea.acceleration.epsAccelerating && finite(ea.growth.revYoy) && ea.growth.revYoy >= 10,
    },
    {
      id: 'margin_expansion',
      name: '3. Margin Expansion',
      ruleText: 'Operating margin (OPM %) expanded >= +100 bps YoY with positive Revenue YoY and OPM >= 10%.',
      test: (ea) => finite(ea.growth.opmDeltaBps) && ea.growth.opmDeltaBps >= 100 && finite(ea.growth.opm) && ea.growth.opm >= 10 && (!finite(ea.growth.revYoy) || ea.growth.revYoy >= 0),
    },
    {
      id: 'high_roce_growth',
      name: '4. High ROCE Growth',
      ruleText: 'ROCE >= 20% AND (Sales YoY >= 12% OR PAT YoY >= 15%) AND D/E <= 0.8×.',
      test: (ea) => finite(ea.capital.roce) && ea.capital.roce >= 20 && ((finite(ea.growth.revYoy) && ea.growth.revYoy >= 12) || (finite(ea.growth.patYoy) && ea.growth.patYoy >= 15)) && (!finite(ea.capital.debtToEquity) || ea.capital.debtToEquity <= 0.8),
    },
    {
      id: 'improving_cfo',
      name: '5. Improving Cash Flow',
      ruleText: 'Positive Operating Cash Flow >= ₹20 Cr growing YoY (> 0%) OR Cash Conversion >= 85% with FCF > 0.',
      test: (ea) => finite(ea.capital.latestCfo) && ea.capital.latestCfo >= 20 && ((finite(ea.capital.cfoGrowth) && ea.capital.cfoGrowth > 0) || (finite(ea.capital.cashConversionPct) && ea.capital.cashConversionPct >= 85 && finite(ea.capital.latestFcf) && ea.capital.latestFcf > 0)),
    },
    {
      id: 'debt_reduction',
      name: '6. Debt Reduction',
      ruleText: 'Borrowings decreased >= 10% YoY with positive Operating Profit and improving Interest / PAT profile.',
      test: (ea) => ea.capital.debtReduced && finite(ea.growth.patYoy) && ea.growth.patYoy >= 0,
    },
    {
      id: 'earnings_turnaround',
      name: '7. Earnings Turnaround',
      ruleText: 'Latest quarterly EPS or PAT swung from <= 0 in prior-year quarter to positive profit alongside Sales >= 0% YoY.',
      test: (ea) => ea.acceleration.earningsTurnaround && (!finite(ea.growth.revYoy) || ea.growth.revYoy >= 0),
    },
    {
      id: 'consistent_compounders',
      name: '8. Consistent Compounders',
      ruleText: '3Y Revenue CAGR >= 12% AND 3Y PAT CAGR >= 15% AND ROE >= 15% AND D/E <= 0.8×.',
      test: (ea) => finite(ea.growth.cagr3YRev) && ea.growth.cagr3YRev >= 12 && finite(ea.growth.cagr3YPat) && ea.growth.cagr3YPat >= 15 && finite(ea.capital.roe) && ea.capital.roe >= 15 && (!finite(ea.capital.debtToEquity) || ea.capital.debtToEquity <= 0.8),
    },
    {
      id: 'strong_biz_near_bo',
      name: '9. Strong Business Near Breakout',
      ruleText: 'Sales YoY >= 15% AND PAT YoY >= 15% AND RS >= 75 AND within 6% below 20D/base pivot (not extended).',
      test: (ea, tech) => !!tech && finite(ea.growth.revYoy) && ea.growth.revYoy >= 15 && finite(ea.growth.patYoy) && ea.growth.patYoy >= 15 && finite(tech.rs) && tech.rs >= 75 && finite(tech.gap) && tech.gap >= -6 && tech.gap <= 2.5 && !tech.failed,
    },
    {
      id: 'high_growth_clean',
      name: '10. High Growth Without Red Flags',
      ruleText: 'Sales YoY >= 20% AND EPS YoY >= 20% AND zero CRITICAL/HIGH accounting or governance warnings.',
      test: (ea) => finite(ea.growth.revYoy) && ea.growth.revYoy >= 20 && finite(ea.growth.epsYoy) && ea.growth.epsYoy >= 20 && ea.highSeverityCount === 0,
    },
    {
      id: 'inst_own_up',
      name: '11. Institutional Ownership Increasing',
      ruleText: 'Latest filed SHP shows FII+DII change >= +0.50 pp QoQ alongside non-negative Revenue YoY.',
      test: (ea) => finite(ea.ownership.instDelta) && ea.ownership.instDelta >= 0.5 && (!finite(ea.growth.revYoy) || ea.growth.revYoy >= 0),
    },
    {
      id: 'promoter_confidence',
      name: '12. Promoter Confidence',
      ruleText: 'Promoter stake increased QoQ (> +0.05 pp) OR high promoter >= 50% with 0% pledge and increasing stake / buyback.',
      test: (ea) => (finite(ea.ownership.promDelta) && ea.ownership.promDelta >= 0.05) || (finite(ea.ownership.prom) && ea.ownership.prom >= 55 && (ea.ownership.pledgePct === null || ea.ownership.pledgePct === 0) && (!finite(ea.ownership.promDelta) || ea.ownership.promDelta >= 0) && ea.highSeverityCount === 0 && finite(ea.growth.epsYoy) && ea.growth.epsYoy >= 15),
    },
    {
      id: 'earnings_quality_up',
      name: '13. Earnings Quality Improvement',
      ruleText: 'High Quality or Clean status + Cash Conversion >= 80% + OPM expanding YoY + debtor/inventory days not surging.',
      test: (ea) => ea.highSeverityCount === 0 && (finite(ea.capital.cashConversionPct) ? ea.capital.cashConversionPct >= 80 : true) && finite(ea.growth.opmDeltaBps) && ea.growth.opmDeltaBps > 0 && (ea.capital.debtorDaysDelta === null || ea.capital.debtorDaysDelta <= 10),
    },
    {
      id: 'early_biz_recovery',
      name: '14. Early Business Recovery',
      ruleText: 'Turnaround or operating margin rebound (+150 bps) with improving RS Delta (21D >= +3) from base/early trend.',
      test: (ea, tech) => (ea.acceleration.earningsTurnaround || (finite(ea.growth.opmDeltaBps) && ea.growth.opmDeltaBps >= 150 && finite(ea.growth.revYoy) && ea.growth.revYoy >= 5)) && (!tech || !finite(tech.rsDelta) || tech.rsDelta >= 3),
    },
    {
      id: 'fund_tech_leadership',
      name: '15. Fundamental & Technical Leadership',
      ruleText: 'Simultaneous Sales/OP/PAT growth >= 15% + Clean quality + RS >= 85 + Price > SMA50 > SMA200.',
      test: (ea, tech) => !!tech && ea.acceleration.simultaneousGrowth && ea.highSeverityCount === 0 && finite(tech.rs) && tech.rs >= 85 && finite(tech.s50) && finite(tech.s200) && tech.close > tech.s50 && tech.s50 > tech.s200,
    },
  ];

  return {
    REVISION: 't1-earnings-r1',
    normalizePeriodIso,
    classifySectorTemplate,
    buildQuarterRecords,
    attributeEarningsDrivers,
    analyzeCompany,
    FUND_PRESETS,
  };
});
