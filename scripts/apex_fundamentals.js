/* Apex Fundamentals Command — P&L Value-Flow Constellation, Peer Constellation,
 * 5Y Capital Allocation (CFO/PAT & Revenue/OPM), Interactive Monte Carlo Fair Value
 * Sensitivity, Live Filings/Concall/Deals Synthesis, Shareholding Trend & Quarterly P&L.
 * Strictly grounded in real XBRL, Phddata (CC BY 4.0), concall-index, events & deals.
 * Missing data is withheld rather than fabricated.
 */
(() => {
  'use strict';

  const ANNUAL_ROOT = 'https://raw.githubusercontent.com/PhdSatyam/Phddata/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/';
  const annualCache = new Map();
  const simState = new Map(); // symbol -> { growth, pe, spread, years }
  const SUMMARY_CACHE_MAX = 25;
  const summaryCache = new Map();
  const summaryInflight = new Map();
  const summaryCollapsed = new Set();
  const summaryAutoFailed = new Set();
  let flowMode = 'pnl'; // 'pnl' | 'peers'
  let capMode = 'cfo'; // 'cfo' | 'rev'

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => (v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN);
  const fmt = (v, d = 1) => Number.isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const fmtCr = v => {
    if (!Number.isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1000) return '₹' + Math.round(v).toLocaleString('en-IN') + ' Cr';
    return '₹' + fmt(v, abs >= 100 ? 0 : 1) + ' Cr';
  };
  const fmtSigned = (v, d = 1, suf = '') => Number.isFinite(v) ? (v > 0 ? '+' : '') + fmt(v, d) + suf : '—';
  const safeFilingUrl = u => (typeof u === 'string' && /^https:\/\/(www\.)?(bseindia|nseindia|nsearchives\.nseindia)\.(com|in)\//.test(u) ? u : '');
  const safeRawSummaryUrl = u => (typeof u === 'string' && /^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');
  const safeSummaryUrl = u => (typeof u === 'string' && /^https:\/\/github\.com\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\//.test(u) ? u : '');

  function periodText(v) { return String(v ?? ''); }
  function comparePeriod(a, b) { return periodText(a).localeCompare(periodText(b), undefined, { numeric: true }); }

  function yoyPct(cur, prev) {
    return Number.isFinite(cur) && Number.isFinite(prev) && prev > 0 ? ((cur / prev - 1) * 100) : NaN;
  }

  function findPriorYearRow(qRows, period) {
    const p = periodText(period);
    if (!/^\d{4}-\d{2}/.test(p)) return null;
    const target = `${Number(p.slice(0, 4)) - 1}${p.slice(4, 7)}`;
    return qRows.find(r => periodText(r[0]).slice(0, 7) === target) || null;
  }

  // Deterministic PRNG so bell curve smoothly updates as sliders move (no random flicker).
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function runMonteCarlo({ baseEps, currentPrice, growthPct, exitPe, spreadPct, years = 3, trials = 2000 }) {
    if (!Number.isFinite(baseEps) || baseEps <= 0 || !Number.isFinite(exitPe) || exitPe <= 0) {
      return null;
    }
    const g = Math.max(-0.4, Math.min(0.6, growthPct / 100));
    const sig = Math.max(0.03, Math.min(0.55, spreadPct / 100));
    const rng = mulberry32(Math.round((baseEps * 100 + exitPe * 10 + growthPct * 7 + spreadPct * 13 + years * 97) * 100));
    const values = new Array(trials);
    for (let i = 0; i < trials; i += 2) {
      const u1 = Math.max(1e-7, rng());
      const u2 = rng();
      const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const z1 = Math.sqrt(-2 * Math.log(u1)) * Math.sin(2 * Math.PI * u2);
      const g0 = g + z0 * sig;
      const g1 = g + z1 * sig;
      const pe0 = exitPe * Math.max(0.45, Math.min(1.65, 1 + z1 * (sig * 0.6)));
      const pe1 = exitPe * Math.max(0.45, Math.min(1.65, 1 + z0 * (sig * 0.6)));
      values[i] = Math.max(0.01, baseEps * Math.pow(Math.max(0.2, 1 + g0), years) * pe0);
      if (i + 1 < trials) values[i + 1] = Math.max(0.01, baseEps * Math.pow(Math.max(0.2, 1 + g1), years) * pe1);
    }
    values.sort((a, b) => a - b);
    const pct = p => values[Math.min(trials - 1, Math.max(0, Math.floor(p * (trials - 1))))];
    const p10 = pct(0.10), p25 = pct(0.25), p50 = pct(0.50), p75 = pct(0.75), p90 = pct(0.90);
    const aboveCmp = Number.isFinite(currentPrice) && currentPrice > 0
      ? (values.filter(v => v >= currentPrice).length / trials) * 100
      : NaN;
    const mos = Number.isFinite(currentPrice) && currentPrice > 0 ? ((p50 / currentPrice - 1) * 100) : NaN;
    // Build histogram clipped to [p10*0.65, p90*1.25] for clean bell visualization
    const lo = Math.max(0, Math.min(p10 * 0.72, Number.isFinite(currentPrice) ? currentPrice * 0.85 : p10 * 0.72));
    const hi = Math.max(lo + 1, p90 * 1.22, Number.isFinite(currentPrice) ? currentPrice * 1.15 : p90 * 1.22);
    const bins = 28;
    const counts = new Array(bins).fill(0);
    const step = (hi - lo) / bins;
    for (const v of values) {
      const idx = Math.floor((v - lo) / step);
      if (idx >= 0 && idx < bins) counts[idx]++;
    }
    // Gentle 3-tap smoothing for clean density curve
    const smooth = counts.map((_, i) => ((counts[i - 1] ?? counts[i]) + counts[i] * 2 + (counts[i + 1] ?? counts[i])) / 4);
    return { p10, p25, p50, p75, p90, aboveCmp, mos, lo, hi, bins: smooth, maxBin: Math.max(1, ...smooth) };
  }

  function computeQualityScore({ salesYoy, patYoy, opmLatest, opmChg, roe, roce, de, pledgePct, cfoPat }) {
    const checks = [];
    const add = (label, val, max, pts, note) => {
      if (pts === null) return;
      checks.push({ label, val, max, pts, note });
    };
    if (Number.isFinite(salesYoy)) add('Sales YoY', fmtSigned(salesYoy, 1, '%'), 15, salesYoy >= 20 ? 15 : salesYoy >= 12 ? 12 : salesYoy >= 5 ? 8 : salesYoy >= 0 ? 4 : 0, 'Quarterly YoY');
    if (Number.isFinite(patYoy)) add('PAT YoY', fmtSigned(patYoy, 1, '%'), 15, patYoy >= 25 ? 15 : patYoy >= 15 ? 12 : patYoy >= 5 ? 8 : patYoy >= 0 ? 4 : 0, 'Quarterly YoY');
    if (Number.isFinite(opmLatest)) {
      const trendBonus = Number.isFinite(opmChg) ? (opmChg >= 1 ? 5 : opmChg >= -0.5 ? 3 : 0) : 2;
      add('OPM %', fmt(opmLatest, 1) + '%', 15, (opmLatest >= 20 ? 10 : opmLatest >= 12 ? 8 : opmLatest >= 6 ? 5 : 2) + trendBonus, Number.isFinite(opmChg) ? `YoY Δ ${fmtSigned(opmChg, 1, ' pp')}` : 'Latest margin');
    }
    const retMetric = Number.isFinite(roce) ? ['ROCE', roce] : Number.isFinite(roe) ? ['ROE', roe] : null;
    if (retMetric) {
      const [lbl, v] = retMetric;
      add(lbl, fmt(v, 1) + '%', 20, v >= 22 ? 20 : v >= 16 ? 16 : v >= 12 ? 11 : v >= 8 ? 6 : 2, 'Capital efficiency');
    }
    if (Number.isFinite(de)) add('D/E Ratio', fmt(de, 2) + '×', 15, de <= 0.15 ? 15 : de <= 0.5 ? 12 : de <= 1 ? 8 : de <= 2 ? 4 : 0, 'Leverage');
    if (Number.isFinite(pledgePct)) add('Promoter Pledge', fmt(pledgePct, 1) + '%', 10, pledgePct === 0 ? 10 : pledgePct <= 5 ? 7 : pledgePct <= 15 ? 4 : 0, 'XBRL disclosure');
    if (Number.isFinite(cfoPat)) add('CFO / PAT', fmt(cfoPat, 0) + '%', 10, cfoPat >= 90 ? 10 : cfoPat >= 70 ? 7 : cfoPat >= 40 ? 4 : 0, 'Cash conversion');

    const earned = checks.reduce((s, c) => s + c.pts, 0);
    const possible = checks.reduce((s, c) => s + c.max, 0);
    const score = possible >= 30 ? Math.round((earned / possible) * 100) : null;
    const tier = score === null ? 'Insufficient data' : score >= 75 ? 'High Quality' : score >= 55 ? 'Solid' : score >= 35 ? 'Mixed' : 'Weak';
    const cls = score === null ? 'muted' : score >= 75 ? 'good' : score >= 55 ? 'warn' : 'bad';
    return { score, earned, possible, checks, tier, cls };
  }

  function buildPnLFlow(stmt, qRows) {
    // Prefer official NSE XBRL statement (TTM or latest full year); fall back to summing latest 4 quarters.
    const src = stmt?.trailing_twelve_months && Number.isFinite(num(stmt.trailing_twelve_months.rev))
      ? { label: 'TTM (XBRL)', basis: stmt.reporting_basis || 'As filed', o: stmt.trailing_twelve_months }
      : stmt?.latest_full_year && Number.isFinite(num(stmt.latest_full_year.rev))
        ? { label: `FY (${periodText(stmt.latest_full_year.e).slice(0, 4)})`, basis: stmt.reporting_basis || 'As filed', o: stmt.latest_full_year }
        : null;

    let rev = NaN, op = NaN, oi = NaN, dep = NaN, fin = NaN, tax = NaN, exc = NaN, pat = NaN, eps = NaN, label = '', basis = '';
    if (src) {
      label = src.label; basis = src.basis;
      rev = num(src.o.rev); op = num(src.o.op); oi = num(src.o.oi);
      dep = num(src.o.dep); fin = num(src.o.fin); tax = num(src.o.tax);
      exc = num(src.o.exc); pat = num(src.o.pat); eps = num(src.o.eps);
    } else if (qRows.length >= 4) {
      const last4 = qRows.slice(-4);
      const sum = idx => {
        const vals = last4.map(r => num(r[idx])).filter(Number.isFinite);
        return vals.length === 4 ? vals.reduce((a, b) => a + b, 0) : NaN;
      };
      rev = sum(1); pat = sum(2); eps = sum(3); op = sum(4);
      label = 'TTM (4Q sum)'; basis = stmt?.reporting_basis || 'Reported quarters';
    } else if (qRows.length >= 1) {
      const last = qRows.at(-1);
      rev = num(last[1]); pat = num(last[2]); eps = num(last[3]); op = num(last[4]);
      label = `Latest (${periodText(last[0])})`; basis = stmt?.reporting_basis || 'Reported quarter';
    }
    if (!Number.isFinite(rev) || rev <= 0) return null;
    const totalIn = rev + (Number.isFinite(oi) && oi > 0 ? oi : 0);
    const opCost = Number.isFinite(op) ? Math.max(0, rev - op) : NaN;
    const opm = Number.isFinite(op) ? (op / rev) * 100 : NaN;
    const npm = Number.isFinite(pat) ? (pat / rev) * 100 : NaN;
    const depFin = (Number.isFinite(dep) ? Math.max(0, dep) : 0) + (Number.isFinite(fin) ? Math.max(0, fin) : 0);
    const hasDepFin = Number.isFinite(dep) || Number.isFinite(fin);
    const taxVal = Number.isFinite(tax) ? tax : NaN;
    return { label, basis, rev, oi, totalIn, op, opCost, opm, dep, fin, depFin, hasDepFin, tax: taxVal, exc, pat, npm, eps };
  }

  async function fetchAnnual(sym) {
    if (!sym || /^DEMO/i.test(sym)) return null;
    if (annualCache.has(sym)) return annualCache.get(sym);
    const task = (async () => {
      try {
        const res = await fetch(ANNUAL_ROOT + encodeURIComponent(sym) + '.json', {
          cache: 'no-cache',
          credentials: 'omit',
          signal: AbortSignal.timeout(9000),
        });
        if (!res.ok) return null;
        const d = await res.json();
        if (d?.s !== sym || !Array.isArray(d.years) || !d.b) return null;
        const choices = [];
        for (const basis of ['consolidated', 'standalone']) {
          const b = d.b[basis];
          if (!b?.k || !Array.isArray(b.o)) continue;
          const rows = d.years.map((year, i) => ({
            year,
            flagged: b.o.includes(year),
            revenue: Number.isFinite(b.k.revenue?.[i]) ? b.k.revenue[i] : null,
            profit: Number.isFinite(b.k.profit?.[i]) ? b.k.profit[i] : null,
            eps: Number.isFinite(b.k.eps?.[i]) ? b.k.eps[i] : null,
            cfo: Number.isFinite(b.k.cfo?.[i]) ? b.k.cfo[i] : null,
            assets: Number.isFinite(b.k.assets?.[i]) ? b.k.assets[i] : null,
            equity: Number.isFinite(b.k.equity?.[i]) ? b.k.equity[i] : null,
          })).filter(r => !r.flagged);
          if (rows.length) choices.push({ basis, rows: rows.sort((a, b) => a.year - b.year) });
        }
        choices.sort((a, b) => (b.rows.at(-1)?.year || 0) - (a.rows.at(-1)?.year || 0) || Number(b.basis === 'consolidated') - Number(a.basis === 'consolidated'));
        return choices[0] || null;
      } catch {
        return null;
      }
    })();
    annualCache.set(sym, task);
    if (annualCache.size > 40) annualCache.delete(annualCache.keys().next().value);
    const result = await task;
    if (!result && annualCache.get(sym) === task) annualCache.delete(sym);
    return result;
  }

  function renderPnLConstellationSvg(sym, name, flow, annualLatest, growthMeta) {
    if (!flow) {
      return `<div class="bc-empty" style="padding:36px 16px">No XBRL or quarterly P&amp;L series loaded yet for ${esc(sym)} to draw the revenue-to-profit value flow.</div>`;
    }
    const pct = v => Number.isFinite(v) && flow.rev > 0 ? `${fmt((v / flow.rev) * 100, 1)}%` : '—';
    const leftNodes = [
      { y: 112, title: 'OPERATING REVENUE', sub: fmtCr(flow.rev), meta: `100.0% core sales`, color: '#10b981', leaves: [
        { y: 82, text: flow.basis || 'As filed' },
        { y: 112, text: flow.label },
        { y: 142, text: Number.isFinite(flow.eps) ? `EPS ₹${fmt(flow.eps, 2)}` : 'No EPS' },
      ] },
    ];
    if (Number.isFinite(flow.oi) && Math.abs(flow.oi) > 0.01) {
      leftNodes.push({
        y: 238, title: 'OTHER INCOME', sub: fmtCr(flow.oi), meta: `${pct(flow.oi)} of sales`, color: '#38bdf8',
        leaves: [
          { y: 222, text: 'Non-operating' },
          { y: 254, text: `Inflow ${fmtCr(flow.totalIn)}` },
        ],
      });
    } else if (Number.isFinite(growthMeta?.salesYoy) || Number.isFinite(growthMeta?.patYoy)) {
      leftNodes.push({
        y: 238, title: 'YOY MOMENTUM', sub: Number.isFinite(growthMeta.salesYoy) ? `Sales ${fmtSigned(growthMeta.salesYoy, 1, '%')}` : `PAT ${fmtSigned(growthMeta.patYoy, 1, '%')}`,
        meta: Number.isFinite(growthMeta.patYoy) ? `PAT ${fmtSigned(growthMeta.patYoy, 1, '%')} YoY` : 'Latest quarter YoY',
        color: (growthMeta.patYoy ?? growthMeta.salesYoy ?? 0) >= 0 ? '#38bdf8' : '#f59e0b',
        leaves: [
          { y: 222, text: Number.isFinite(growthMeta.opmChg) ? `OPM Δ ${fmtSigned(growthMeta.opmChg, 1, ' pp')}` : 'Latest vs PY' },
          { y: 254, text: Number.isFinite(growthMeta.patYoy) ? `PAT ${fmtSigned(growthMeta.patYoy, 1, '%')}` : 'XBRL Filing' },
        ],
      });
    }

    const rightNodes = [];
    if (Number.isFinite(flow.opCost)) {
      rightNodes.push({
        y: 66, title: 'OPERATING COSTS', sub: fmtCr(flow.opCost), meta: `${pct(flow.opCost)} of sales`, color: '#64748b',
        leaves: [{ y: 66, text: `EBITDA ${Number.isFinite(flow.opm) ? fmt(flow.opm, 1) + '%' : '—'}` }],
      });
    }
    if (flow.hasDepFin) {
      rightNodes.push({
        y: 152, title: 'DEP. & FINANCE COST', sub: fmtCr(flow.depFin), meta: `${pct(flow.depFin)} of sales`, color: '#f59e0b',
        leaves: [
          { y: 138, text: `Dep ${fmtCr(flow.dep)}` },
          { y: 166, text: `Int ${fmtCr(flow.fin)}` },
        ],
      });
    } else if (Number.isFinite(flow.op)) {
      rightNodes.push({
        y: 152, title: 'OPERATING PROFIT', sub: fmtCr(flow.op), meta: `${fmt(flow.opm, 1)}% OPM`, color: '#38bdf8',
        leaves: [{ y: 152, text: 'Core earnings' }],
      });
    }
    if (Number.isFinite(flow.tax)) {
      rightNodes.push({
        y: 232, title: 'TAX EXPENSE', sub: fmtCr(flow.tax), meta: `${pct(flow.tax)} of sales`, color: '#94a3b8',
        leaves: Number.isFinite(flow.exc) && Math.abs(flow.exc) > 0.01 ? [{ y: 232, text: `Exc ${fmtCr(flow.exc)}` }] : [],
      });
    }
    if (Number.isFinite(flow.pat)) {
      rightNodes.push({
        y: rightNodes.length >= 3 ? 302 : 254,
        title: 'NET PROFIT (PAT)',
        sub: fmtCr(flow.pat),
        meta: `${fmt(flow.npm, 1)}% net margin`,
        color: flow.pat >= 0 ? '#10b981' : '#ef4444',
        leaves: Number.isFinite(annualLatest?.cfo) && Number.isFinite(annualLatest?.profit) && annualLatest.profit > 0
          ? [{ y: rightNodes.length >= 3 ? 302 : 254, text: `CFO/PAT ${Math.round((annualLatest.cfo / annualLatest.profit) * 100)}%` }]
          : [],
      });
    }

    const cx = 500, cy = 180;
    const pathCurve = (x1, y1, x2, y2, color, width = 2.4, anim = true) => {
      const mx = (x1 + x2) / 2;
      return `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${color}" stroke-width="${width}" stroke-opacity="0.35"/>` +
        `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${color}" stroke-width="${Math.max(1.2, width * 0.65)}" class="${anim ? 'apx-flow-dash' : ''}" stroke-linecap="round"/>`;
    };

    const leftSvg = leftNodes.map(n => {
      const lx = 178, lw = 196, lh = 64;
      const leaves = n.leaves.map(lf =>
        `<path d="M${138},${lf.y} C158,${lf.y} 158,${n.y} ${lx},${n.y}" fill="none" stroke="${n.color}" stroke-opacity="0.35" stroke-width="1.3"/>` +
        `<rect x="14" y="${lf.y - 12}" width="124" height="24" rx="12" fill="#141b25" stroke="#283141"/>` +
        `<text x="76" y="${lf.y + 4}" text-anchor="middle" font-size="10.2" fill="#cbd5e1">${esc(lf.text)}</text>`
      ).join('');
      return `${leaves}${pathCurve(lx + lw, n.y, cx - 102, cy, n.color, 3)}
        <rect x="${lx}" y="${n.y - lh / 2}" width="${lw}" height="${lh}" rx="10" fill="#141e2c" stroke="${n.color}" stroke-opacity="0.7" stroke-width="1.3"/>
        <text x="${lx + 14}" y="${n.y - 10}" font-size="10" font-weight="700" letter-spacing="0.06em" fill="${n.color}">${esc(n.title)}</text>
        <text x="${lx + 14}" y="${n.y + 10}" font-size="14.5" font-weight="700" fill="#f1f5f9">${esc(n.sub)}</text>
        <text x="${lx + 14}" y="${n.y + 24}" font-size="10" fill="#94a3b8">${esc(n.meta)}</text>`;
    }).join('');

    const rightSvg = rightNodes.map(n => {
      const rx = 626, rw = 200, lh = 56;
      const leaves = n.leaves.map(lf =>
        `<path d="M${rx + rw},${n.y} C${rx + rw + 18},${n.y} ${rx + rw + 18},${lf.y} ${rx + rw + 34},${lf.y}" fill="none" stroke="${n.color}" stroke-opacity="0.38" stroke-width="1.2"/>` +
        `<rect x="${rx + rw + 34}" y="${lf.y - 11}" width="124" height="22" rx="11" fill="#141b25" stroke="#283141"/>` +
        `<text x="${rx + rw + 96}" y="${lf.y + 4}" text-anchor="middle" font-size="10" fill="#cbd5e1">${esc(lf.text)}</text>`
      ).join('');
      return `${pathCurve(cx + 102, cy, rx, n.y, n.color, n.title.includes('NET PROFIT') ? 3.2 : 2.2)}${leaves}
        <rect x="${rx}" y="${n.y - lh / 2}" width="${rw}" height="${lh}" rx="10" fill="#141e2c" stroke="${n.color}" stroke-opacity="0.72" stroke-width="1.3"/>
        <text x="${rx + 14}" y="${n.y - 10}" font-size="9.5" font-weight="700" letter-spacing="0.06em" fill="${n.color}">${esc(n.title)}</text>
        <text x="${rx + 14}" y="${n.y + 9}" font-size="14" font-weight="700" fill="#f1f5f9">${esc(n.sub)}</text>
        <text x="${rx + 14}" y="${n.y + 22}" font-size="9.8" fill="#94a3b8">${esc(n.meta)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 1000 356" class="apx-svg" role="img" aria-label="Revenue to profit value flow for ${esc(sym)}">
      <defs>
        <radialGradient id="apxCenterGlow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.22"/>
          <stop offset="60%" stop-color="#10b981" stop-opacity="0.07"/>
          <stop offset="100%" stop-color="#0f131a" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="${cx}" cy="${cy}" r="140" fill="url(#apxCenterGlow)"/>
      <ellipse cx="${cx}" cy="${cy}" rx="158" ry="118" fill="none" stroke="#38bdf8" stroke-opacity="0.13" stroke-dasharray="4 6"/>
      ${leftSvg}${rightSvg}
      <rect x="${cx - 102}" y="${cy - 62}" width="204" height="124" rx="14" fill="#101c28" stroke="#38bdf8" stroke-width="1.6"/>
      <text x="${cx}" y="${cy - 34}" text-anchor="middle" font-size="11.5" font-weight="700" letter-spacing="0.07em" fill="#f8fafc">${esc(sym)}</text>
      <text x="${cx}" y="${cy - 18}" text-anchor="middle" font-size="9.5" fill="#94a3b8">${esc((name || sym).slice(0, 28))}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="22" font-weight="700" fill="#34d399">${esc(fmtCr(flow.totalIn))}</text>
      <text x="${cx}" y="${cy + 34}" text-anchor="middle" font-size="10" fill="#cbd5e1">${esc(flow.label)} · ${esc(flow.basis)}</text>
      <text x="${cx}" y="${cy + 50}" text-anchor="middle" font-size="9.5" fill="#38bdf8">${Number.isFinite(flow.opm) ? `OPM ${fmt(flow.opm, 1)}%` : 'Core inflow'}${Number.isFinite(flow.npm) ? ` · NPM ${fmt(flow.npm, 1)}%` : ''}</text>
    </svg>`;
  }

  function renderPeerConstellationSvg(sym, ind, peers, mc, mRow) {
    if (!peers.length) {
      return `<div class="bc-empty" style="padding:36px 16px">No verified same-industry peers found for ${esc(sym)} to render the peer constellation.</div>`;
    }
    const show = peers.slice(0, 6);
    const cx = 500, cy = 178;
    const slots = [
      [188, 72], [188, 178], [188, 284],
      [812, 72], [812, 178], [812, 284],
    ];
    const nodes = show.map((p, i) => {
      const [x, y] = slots[i];
      const pm = mc?.m?.[p.symbol];
      const color = (p.rs ?? 0) >= 75 ? '#10b981' : (p.rs ?? 0) >= 50 ? '#38bdf8' : '#f59e0b';
      const isLeft = x < cx;
      const mx = isLeft ? (x + 100 + cx - 98) / 2 : (cx + 98 + x - 100) / 2;
      const line = `<path d="M${isLeft ? x + 100 : cx + 98},${isLeft ? y : cy} C${mx},${isLeft ? y : cy} ${mx},${isLeft ? cy : y} ${isLeft ? cx - 98 : x - 100},${isLeft ? cy : y}" fill="none" stroke="${color}" stroke-opacity="0.32" stroke-width="2"/>` +
        `<path d="M${isLeft ? x + 100 : cx + 98},${isLeft ? y : cy} C${mx},${isLeft ? y : cy} ${mx},${isLeft ? cy : y} ${isLeft ? cx - 98 : x - 100},${isLeft ? cy : y}" fill="none" stroke="${color}" stroke-width="1.3" class="apx-flow-dash"/>`;
      return `${line}<g class="apx-peer-node" data-apx-sym="${esc(p.symbol)}" role="button" tabindex="0" style="cursor:pointer">
        <rect x="${x - 100}" y="${y - 34}" width="200" height="68" rx="10" fill="#141e2c" stroke="${color}" stroke-opacity="0.65" stroke-width="1.2"/>
        <text x="${x - 86}" y="${y - 12}" font-size="12" font-weight="700" fill="#f1f5f9">${esc(p.symbol)}</text>
        <text x="${x + 86}" y="${y - 12}" text-anchor="end" font-size="10.5" font-weight="700" fill="${color}">RS ${p.rs ?? '—'}</text>
        <text x="${x - 86}" y="${y + 8}" font-size="10.2" fill="#cbd5e1">MCap ${pm && Number.isFinite(pm[1]) ? '₹' + Math.round(pm[1]).toLocaleString('en-IN') + ' Cr' : '—'}</text>
        <text x="${x - 86}" y="${y + 24}" font-size="9.8" fill="#94a3b8">P/E ${pm && Number.isFinite(pm[2]) ? fmt(pm[2], 1) + '×' : '—'} · ROE ${pm && Number.isFinite(pm[5]) ? fmt(pm[5], 1) + '%' : '—'}</text>
      </g>`;
    }).join('');
    return `<svg viewBox="0 0 1000 356" class="apx-svg" role="img" aria-label="Industry peer constellation for ${esc(sym)}">
      <ellipse cx="${cx}" cy="${cy}" rx="158" ry="118" fill="none" stroke="#38bdf8" stroke-opacity="0.12" stroke-dasharray="4 6"/>
      ${nodes}
      <rect x="${cx - 98}" y="${cy - 56}" width="196" height="112" rx="14" fill="#101c28" stroke="#10b981" stroke-width="1.6"/>
      <text x="${cx}" y="${cy - 26}" text-anchor="middle" font-size="13" font-weight="700" fill="#f8fafc">${esc(sym)}</text>
      <text x="${cx}" y="${cy - 8}" text-anchor="middle" font-size="9.6" fill="#94a3b8">${esc((ind || 'Sector peers').slice(0, 26))}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" font-size="15" font-weight="700" fill="#34d399">${mRow && Number.isFinite(mRow[1]) ? '₹' + Math.round(mRow[1]).toLocaleString('en-IN') + ' Cr' : 'Peer Hub'}</text>
      <text x="${cx}" y="${cy + 36}" text-anchor="middle" font-size="9.8" fill="#cbd5e1">Click any peer to switch view</text>
    </svg>`;
  }

  function renderCapitalAllocationSvg(annual, qRows, mode) {
    // Use Phddata annual rows when available; otherwise fall back to last 6 quarters.
    let series = [];
    let isAnnual = false;
    if (annual?.rows?.length >= 2) {
      isAnnual = true;
      series = annual.rows.slice(-5).map(r => ({
        label: 'FY' + String(r.year).slice(-2),
        rev: r.revenue,
        pat: r.profit,
        cfo: r.cfo,
        opm: Number.isFinite(r.revenue) && r.revenue > 0 && Number.isFinite(r.profit) ? (r.profit / r.revenue) * 100 : null,
      }));
    } else if (qRows.length >= 2) {
      series = qRows.slice(-6).map(r => ({
        label: periodText(r[0]).slice(2, 7),
        rev: num(r[1]),
        pat: num(r[2]),
        cfo: NaN,
        opm: num(r[5]),
      }));
    }
    if (!series.length) return { svg: '<div class="bc-empty">Loading 5-year annual cash flow data…</div>', footer: 'Awaiting annual dataset.' };

    const useCfo = mode === 'cfo' && isAnnual && series.some(r => Number.isFinite(r.cfo));
    const W = 460, H = 200, pl = 44, pr = 34, pt = 24, pb = 28, iw = W - pl - pr, ih = H - pt - pb;
    const barVals = series.flatMap(s => useCfo ? [s.cfo, s.pat] : [s.rev]).filter(Number.isFinite);
    const maxV = Math.max(1, ...barVals);
    const minV = Math.min(0, ...barVals);
    const span = maxV - minV || 1;
    const y = v => pt + ih - ((v - minV) / span) * ih;
    const y0 = y(0);
    const step = iw / series.length;
    const bw = Math.max(10, Math.min(useCfo ? 22 : 34, step * (useCfo ? 0.32 : 0.56)));

    const bars = series.map((s, i) => {
      const cx = pl + (i + 0.5) * step;
      if (useCfo) {
        const parts = [];
        if (Number.isFinite(s.cfo)) {
          const top = Math.min(y(s.cfo), y0), h = Math.max(2, Math.abs(y(s.cfo) - y0));
          parts.push(`<rect x="${(cx - bw - 1.5).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="#10b981"><title>${esc(s.label)} CFO: ${fmtCr(s.cfo)}</title></rect>`);
        }
        if (Number.isFinite(s.pat)) {
          const top = Math.min(y(s.pat), y0), h = Math.max(2, Math.abs(y(s.pat) - y0));
          parts.push(`<rect x="${(cx + 1.5).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="#38bdf8"><title>${esc(s.label)} PAT: ${fmtCr(s.pat)}</title></rect>`);
        }
        parts.push(`<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="10" fill="#94a3b8">${esc(s.label)}</text>`);
        return parts.join('');
      }
      const v = s.rev;
      const top = Number.isFinite(v) ? Math.min(y(v), y0) : y0;
      const h = Number.isFinite(v) ? Math.max(2, Math.abs(y(v) - y0)) : 0;
      return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="#10b981" fill-opacity="0.88"><title>${esc(s.label)} Revenue: ${fmtCr(v)}</title></rect>` +
        (Number.isFinite(v) ? `<text x="${cx.toFixed(1)}" y="${Math.max(pt + 8, top - 5).toFixed(1)}" text-anchor="middle" font-size="9" fill="#cbd5e1">${v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v)}</text>` : '') +
        `<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="10" fill="#94a3b8">${esc(s.label)}</text>`;
    }).join('');

    let lineSvg = '';
    if (!useCfo) {
      const mVals = series.map(s => s.opm).filter(Number.isFinite);
      if (mVals.length >= 2) {
        const mMin = Math.min(0, ...mVals) - 2;
        const mMax = Math.max(5, ...mVals) + 3;
        const my = v => pt + ih - ((v - mMin) / (mMax - mMin || 1)) * ih;
        const pts = series.map((s, i) => Number.isFinite(s.opm) ? `${(pl + (i + 0.5) * step).toFixed(1)},${my(s.opm).toFixed(1)}` : null).filter(Boolean);
        lineSvg = `<polyline fill="none" stroke="#f59e0b" stroke-width="2" points="${pts.join(' ')}"/>` +
          series.map((s, i) => Number.isFinite(s.opm) ? `<circle cx="${(pl + (i + 0.5) * step).toFixed(1)}" cy="${my(s.opm).toFixed(1)}" r="3.2" fill="#f59e0b"><title>${esc(s.label)} ${isAnnual ? 'Net Margin' : 'OPM'}: ${fmt(s.opm, 1)}%</title></circle>` : '').join('') +
          `<text x="${W - 4}" y="${pt + 5}" text-anchor="end" font-size="9" fill="#f59e0b">${Math.round(mMax)}%</text>` +
          `<text x="${W - 4}" y="${pt + ih}" text-anchor="end" font-size="9" fill="#f59e0b">${Math.round(mMin)}%</text>`;
      }
    }

    const latest = series.at(-1);
    const cfoConv = useCfo && Number.isFinite(latest?.cfo) && Number.isFinite(latest?.pat) && latest.pat > 0
      ? `Latest CFO/PAT: ${Math.round((latest.cfo / latest.pat) * 100)}%`
      : '';
    const legend = useCfo
      ? `<text x="${pl}" y="14" font-size="9.8" fill="#10b981">■ CFO (₹Cr)  <tspan fill="#38bdf8">■ PAT (₹Cr)</tspan></text>`
      : `<text x="${pl}" y="14" font-size="9.8" fill="#10b981">■ Revenue (₹Cr)  <tspan fill="#f59e0b">● ${isAnnual ? 'Net Margin %' : 'OPM %'}</tspan></text>`;

    return {
      svg: `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Capital allocation chart">
        <line x1="${pl}" y1="${y0.toFixed(1)}" x2="${W - pr}" y2="${y0.toFixed(1)}" stroke="#334155"/>
        <text x="${pl - 6}" y="${pt + 6}" text-anchor="end" font-size="9.5" fill="#64748b">${maxV >= 1000 ? (maxV / 1000).toFixed(1) + 'k' : Math.round(maxV)}</text>
        <text x="${pl - 6}" y="${y0.toFixed(1)}" text-anchor="end" font-size="9.5" fill="#64748b">0</text>
        ${legend}${bars}${lineSvg}
      </svg>`,
      footer: isAnnual
        ? `${annual.basis} · Annual dataset${cfoConv ? ' · ' + cfoConv : ''} · FCF/ROIC withheld (capex/debt not in feed)`
        : `Quarterly fallback (${series.length} periods) · Annual cash flow unavailable for this symbol`,
    };
  }

  function renderMonteCarloSvg(sim, currentPrice) {
    if (!sim) {
      return `<div class="bc-empty" style="padding:28px 12px">Positive TTM or annual EPS is required to run the P/E sensitivity bell curve.</div>`;
    }
    const W = 460, H = 192, pl = 16, pr = 16, pt = 28, pb = 34, iw = W - pl - pr, ih = H - pt - pb;
    const xOf = v => pl + ((v - sim.lo) / (sim.hi - sim.lo || 1)) * iw;
    const baseY = pt + ih;
    const n = sim.bins.length;
    const pts = sim.bins.map((c, i) => [pl + ((i + 0.5) / n) * iw, baseY - (c / sim.maxBin) * ih]);
    const pathD = `M${pts[0][0].toFixed(1)},${baseY} ` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ` L${pts.at(-1)[0].toFixed(1)},${baseY} Z`;
    const lineD = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const xMed = xOf(sim.p50);
    const xCmp = Number.isFinite(currentPrice) && currentPrice > 0 ? Math.max(pl, Math.min(W - pr, xOf(currentPrice))) : null;
    const clipId = 'apxMcRight';
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Scenario fair value distribution">
      <defs>
        <linearGradient id="apxMcGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.52"/>
          <stop offset="100%" stop-color="#10b981" stop-opacity="0.04"/>
        </linearGradient>
        <linearGradient id="apxMcLoss" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.03"/>
        </linearGradient>
        ${xCmp !== null ? `<clipPath id="${clipId}"><rect x="${xCmp.toFixed(1)}" y="0" width="${(W - xCmp).toFixed(1)}" height="${H}"/></clipPath>` : ''}
      </defs>
      <path d="${pathD}" fill="url(#apxMcLoss)"/>
      ${xCmp !== null ? `<path d="${pathD}" fill="url(#apxMcGrad)" clip-path="url(#${clipId})"/>` : `<path d="${pathD}" fill="url(#apxMcGrad)"/>`}
      <path d="${lineD}" fill="none" stroke="#38bdf8" stroke-width="1.8"/>
      <line x1="${pl}" y1="${baseY}" x2="${W - pr}" y2="${baseY}" stroke="#334155"/>
      <line x1="${xMed.toFixed(1)}" y1="${pt - 4}" x2="${xMed.toFixed(1)}" y2="${baseY}" stroke="#34d399" stroke-width="1.5" stroke-dasharray="3 3"/>
      <text x="${Math.max(56, Math.min(W - 56, xMed)).toFixed(1)}" y="${pt - 10}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#34d399">Median ₹${Math.round(sim.p50).toLocaleString('en-IN')}</text>
      ${xCmp !== null ? `<line x1="${xCmp.toFixed(1)}" y1="${pt + 12}" x2="${xCmp.toFixed(1)}" y2="${baseY}" stroke="#f87171" stroke-width="1.6" stroke-dasharray="3 2"/>
      <text x="${Math.max(46, Math.min(W - 46, xCmp)).toFixed(1)}" y="${pt + 7}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#f87171">CMP ₹${fmt(currentPrice, 0)}</text>` : ''}
      ${[[sim.p10, 'P10'], [sim.p25, 'P25'], [sim.p75, 'P75'], [sim.p90, 'P90']].map(([v, lbl]) => {
        const xv = Math.max(pl + 18, Math.min(W - pr - 18, xOf(v)));
        return `<text x="${xv.toFixed(1)}" y="${baseY + 13}" text-anchor="middle" font-size="8.6" fill="#64748b">${lbl}</text><text x="${xv.toFixed(1)}" y="${baseY + 25}" text-anchor="middle" font-size="9" fill="#cbd5e1">₹${Math.round(v).toLocaleString('en-IN')}</text>`;
      }).join('')}
    </svg>`;
  }

  function renderShareholdingSvg(hRows) {
    if (hRows.length < 2) return '<div class="bc-empty">At least 2 quarters of shareholding filings are needed for trend lines.</div>';
    const asc = [...hRows].slice(0, 10).reverse();
    const W = 540, H = 205, pl = 38, pr = 18, pt = 22, pb = 28, iw = W - pl - pr, ih = H - pt - pb;
    const allVals = asc.flatMap(r => [r[1], r[2], r[3], r[4]]).filter(Number.isFinite);
    const maxV = Math.min(100, Math.max(20, Math.ceil(Math.max(...allVals) / 10) * 10));
    const xOf = i => pl + (i / Math.max(1, asc.length - 1)) * iw;
    const yOf = v => pt + ih - (Math.max(0, Math.min(maxV, v)) / maxV) * ih;
    const series = [
      { idx: 1, name: 'Promoter', color: '#38bdf8' },
      { idx: 2, name: 'FII', color: '#10b981' },
      { idx: 3, name: 'DII', color: '#f59e0b' },
      { idx: 4, name: 'Public', color: '#94a3b8' },
    ];
    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const val = maxV * f, yy = yOf(val);
      return `<line x1="${pl}" y1="${yy.toFixed(1)}" x2="${W - pr}" y2="${yy.toFixed(1)}" stroke="#283141" stroke-dasharray="2 3"/>` +
        `<text x="${pl - 6}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${Math.round(val)}%</text>`;
    }).join('');
    const lines = series.map(s => {
      const pts = asc.map((r, i) => Number.isFinite(r[s.idx]) ? [xOf(i), yOf(r[s.idx]), r[s.idx]] : null).filter(Boolean);
      if (pts.length < 2) return '';
      return `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}"/>` +
        pts.map(p => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.7" fill="${s.color}"><title>${s.name}: ${fmt(p[2], 2)}%</title></circle>`).join('');
    }).join('');
    const xLbls = asc.map((r, i) => (i === 0 || i === asc.length - 1 || i % 2 === 0)
      ? `<text x="${xOf(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#64748b">${esc(periodText(r[0]).slice(2, 7))}</text>`
      : '').join('');
    const latest = asc.at(-1);
    const legend = series.map((s, i) => `<text x="${pl + i * 118}" y="13" font-size="9.5" fill="${s.color}">● ${s.name}: ${Number.isFinite(latest[s.idx]) ? fmt(latest[s.idx], 1) + '%' : '—'}</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Shareholding pattern trend">${grid}${legend}${lines}${xLbls}</svg>`;
  }

  function renderHTML(ctx) {
    const {
      sym, displayName, ind, isin, listingDate, mRow, tech, qRows, hRows, pledgeRow,
      stmt, annual, peers, symCalls, filings, symDeals, mc, allSymOptions,
    } = ctx;
    const price = Number.isFinite(tech?.close) ? tech.close : NaN;
    const chg = Number.isFinite(tech?.change) ? tech.change : NaN;
    const lastQ = qRows.at(-1);
    const priorQ = lastQ ? findPriorYearRow(qRows, lastQ[0]) : null;
    const salesYoy = yoyPct(num(lastQ?.[1]), num(priorQ?.[1]));
    const patYoy = yoyPct(num(lastQ?.[2]), num(priorQ?.[2]));
    const opmLatest = num(lastQ?.[5]);
    const opmChg = Number.isFinite(opmLatest) && Number.isFinite(num(priorQ?.[5])) ? opmLatest - num(priorQ[5]) : NaN;

    const flow = buildPnLFlow(stmt, qRows);
    const annualLatest = annual?.rows?.at(-1) || null;
    const annualCand = annual?.rows?.length >= 2 ? annual.rows.at(-2) : null;
    const annualPrev = annualLatest && annualCand && annualCand.year === annualLatest.year - 1 ? annualCand : null;
    const annualRoe = annualLatest && annualPrev && Number.isFinite(annualLatest.profit) && Number.isFinite(annualLatest.equity) && Number.isFinite(annualPrev.equity) && (annualLatest.equity + annualPrev.equity) > 0
      ? (annualLatest.profit / ((annualLatest.equity + annualPrev.equity) / 2)) * 100 : NaN;
    const cfoPat = annualLatest && Number.isFinite(annualLatest.cfo) && Number.isFinite(annualLatest.profit) && annualLatest.profit > 0
      ? (annualLatest.cfo / annualLatest.profit) * 100 : NaN;
    const roe = Number.isFinite(num(mRow?.[5])) ? num(mRow[5]) : annualRoe;
    const roce = num(mRow?.[6]);
    const pe = num(mRow?.[2]);
    const pb = num(mRow?.[3]);
    const de = num(mRow?.[7]);
    const mcap = num(mRow?.[1]);
    const promHold = Number.isFinite(num(hRows?.[0]?.[1])) ? num(hRows[0][1]) : num(mRow?.[8]);
    const pledgePct = Array.isArray(pledgeRow) && Number.isFinite(num(pledgeRow[1])) ? num(pledgeRow[1]) : NaN;

    const qScore = computeQualityScore({ salesYoy, patYoy, opmLatest, opmChg, roe, roce, de, pledgePct, cfoPat });

    // Base EPS for Monte Carlo sensitivity
    const baseEps = Number.isFinite(flow?.eps) && flow.eps > 0 && flow.label.startsWith('TTM')
      ? flow.eps
      : (Number.isFinite(annualLatest?.eps) && annualLatest.eps > 0 ? annualLatest.eps
        : (Number.isFinite(price) && price > 0 && Number.isFinite(pe) && pe > 0 ? price / pe : NaN));
    if (!simState.has(sym)) {
      const defPe = Number.isFinite(pe) && pe > 4 && pe < 95 ? Math.round(pe) : 22;
      const defGrowth = Number.isFinite(patYoy) ? Math.max(-5, Math.min(20, Math.round(patYoy * 0.5))) : 12;
      simState.set(sym, { growth: defGrowth, pe: defPe, spread: 14, years: 3 });
    }
    const sc = simState.get(sym);
    const sim = runMonteCarlo({ baseEps, currentPrice: price, growthPct: sc.growth, exitPe: sc.pe, spreadPct: sc.spread, years: sc.years });

    const cap = renderCapitalAllocationSvg(annual, qRows, capMode);

    // Unified synthesis feed (Concalls + Filings + Bulk/Block Deals)
    const feed = [];
    for (const c of symCalls.slice(0, 5)) {
      const rawUrl = safeRawSummaryUrl(c.note_raw_url);
      const srcUrl = safeSummaryUrl(c.note_url);
      feed.push({
        date: c.date || '',
        kind: 'Concall',
        cls: 'info',
        title: `${c.period || 'Earnings call'}${c.note_model ? ' · ' + c.note_model : ''}`,
        body: rawUrl ? 'External published AI summary · not independently verified.' : 'Official BSE transcript PDF indexed.',
        pdf: safeFilingUrl(c.pdf),
        rawUrl,
        srcUrl,
      });
    }
    for (const ev of filings.slice(0, 6)) {
      feed.push({
        date: ev.date || '',
        kind: ev.tags?.includes('order_win') ? 'Order' : ev.tags?.includes('capacity_expansion') ? 'Capex' : 'Filing',
        cls: ev.tags?.includes('order_win') || ev.tags?.includes('capacity_expansion') ? 'pos' : ev.tags?.includes('litigation') ? 'neg' : '',
        title: ev.tags?.slice(0, 2).map(t => t.replace(/_/g, ' ')).join(' · ') || 'Exchange Filing',
        body: ev.summary || ev.title || 'Exchange announcement',
        pdf: safeFilingUrl(ev.url),
      });
    }
    for (const d of symDeals.slice(0, 4)) {
      feed.push({
        date: d.date || '',
        kind: `${d.dealType || 'DEAL'} ${String(d.side || '').toUpperCase()}`,
        cls: d.side === 'buy' ? 'pos' : 'neg',
        title: `${d.investor || 'Disclosed client'}`,
        body: `₹${fmt(d.valueCr, 2)} Cr @ ₹${fmt(d.price, 2)}`,
      });
    }
    feed.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const latestSumIdx = feed.findIndex(f => !!f.rawUrl);
    if (latestSumIdx > 0) {
      const [latestCall] = feed.splice(latestSumIdx, 1);
      feed.unshift(latestCall);
    }

    const qRecent = [...qRows].slice(-6).reverse();
    const qTableHtml = qRecent.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Quarter</th><th class="num">Sales (₹Cr)</th><th class="num">Op. Profit</th><th class="num">OPM %</th><th class="num">PAT (₹Cr)</th><th class="num">EPS (₹)</th><th class="num">Sales YoY</th><th class="num">PAT YoY</th></tr></thead>
      <tbody>${qRecent.map(r => {
        const py = findPriorYearRow(qRows, r[0]);
        const sY = yoyPct(num(r[1]), num(py?.[1]));
        const pY = yoyPct(num(r[2]), num(py?.[2]));
        return `<tr>
          <td>${esc(r[0])}</td>
          <td class="num">${fmt(num(r[1]), 1)}</td>
          <td class="num">${fmt(num(r[4]), 1)}</td>
          <td class="num">${Number.isFinite(num(r[5])) ? fmt(num(r[5]), 1) + '%' : '—'}</td>
          <td class="num ${num(r[2]) < 0 ? 'bc-neg' : ''}">${fmt(num(r[2]), 1)}</td>
          <td class="num">${fmt(num(r[3]), 2)}</td>
          <td class="num ${sY > 0 ? 'bc-pos' : sY < 0 ? 'bc-neg' : ''}">${fmtSigned(sY, 1, '%')}</td>
          <td class="num ${pY > 0 ? 'bc-pos' : pY < 0 ? 'bc-neg' : ''}">${fmtSigned(pY, 1, '%')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<div class="bc-empty">No quarterly P&amp;L series available for this symbol.</div>';

    const peersTableHtml = peers.length ? `<div class="bc-table-wrap"><table class="bc-table">
      <thead><tr><th>Peer</th><th class="num">CMP ₹</th><th class="num">MCap (₹Cr)</th><th class="num">P/E</th><th class="num">ROE %</th><th class="num">ROCE %</th><th class="num">RS</th></tr></thead>
      <tbody>${peers.slice(0, 8).map(p => {
        const pm = mc?.m?.[p.symbol];
        return `<tr>
          <td><button type="button" class="bc-link-sym" data-apx-sym="${esc(p.symbol)}">${esc(p.symbol)}</button></td>
          <td class="num">${Number.isFinite(p.close) ? fmt(p.close, 2) : '—'}</td>
          <td class="num">${pm && Number.isFinite(pm[1]) ? Math.round(pm[1]).toLocaleString('en-IN') : '—'}</td>
          <td class="num">${pm && Number.isFinite(pm[2]) ? fmt(pm[2], 1) + '×' : '—'}</td>
          <td class="num">${pm && Number.isFinite(pm[5]) ? fmt(pm[5], 1) : '—'}</td>
          <td class="num">${pm && Number.isFinite(pm[6]) ? fmt(pm[6], 1) : '—'}</td>
          <td class="num"><strong>${p.rs ?? '—'}</strong></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<div class="bc-empty">No verified same-industry peers matched.</div>';

    const symDataAttr = esc(sym);
    return `<div class="apx-wrap" data-apx-root="${symDataAttr}">
      <section class="apx-hero">
        <div class="apx-hero-top">
          <div class="apx-id">
            <div class="apx-eyebrow">APEX FUNDAMENTALS · NSE/BSE EOD + XBRL</div>
            <div class="apx-title-row">
              <h2>${esc(sym)}</h2>
              <span class="apx-co-name">${esc(displayName || sym)}</span>
              ${ind ? `<span class="bc-pill">${esc(ind)}</span>` : ''}
            </div>
            <div class="apx-price-row">
              <strong class="apx-price">${Number.isFinite(price) ? '₹' + fmt(price, 2) : '—'}</strong>
              ${Number.isFinite(chg) ? `<span class="bc-pill ${chg >= 0 ? 'pos' : 'neg'}">${fmtSigned(chg, 2, '%')}</span>` : ''}
              <span class="apx-meta-inline">${[isin ? 'ISIN ' + isin : '', listingDate ? 'Listed ' + listingDate : '', stmt?.reporting_basis || ''].filter(Boolean).map(esc).join(' · ')}</span>
            </div>
          </div>
          <div class="apx-controls">
            <input class="bc-input" id="apxSymInput" list="apxSymList" value="${symDataAttr}" placeholder="Symbol…" style="width:140px;text-transform:uppercase">
            <datalist id="apxSymList">${allSymOptions}</datalist>
            <button type="button" class="bc-btn sm primary" id="apxLoadBtn">Load</button>
            <button type="button" class="bc-btn sm" data-open="${symDataAttr}">Chart ↗</button>
          </div>
        </div>
        <div class="apx-kpi-strip">
          <div class="apx-kpi ${qScore.cls}">
            <small>Quality Score (Rule-Based)</small>
            <strong>${qScore.score !== null ? `${qScore.score} <span class="apx-dim">/ 100</span>` : '—'}</strong>
            <span title="${esc(qScore.checks.map(c => `${c.label}: ${c.val} (${c.pts}/${c.max})`).join(' · '))}">${esc(qScore.tier)} · ${qScore.checks.length} real signals</span>
          </div>
          <div class="apx-kpi" id="apxMosCard">
            <small>Scenario Median (${sc.years}Y)</small>
            <strong id="apxMosVal" class="${sim?.mos >= 0 ? 'bc-pos' : sim?.mos < 0 ? 'bc-neg' : ''}">${sim ? (Number.isFinite(sim.mos) ? fmtSigned(sim.mos, 1, '%') : '₹' + Math.round(sim.p50).toLocaleString('en-IN')) : '—'}</strong>
            <span id="apxMosSub">${sim ? `Fair ₹${Math.round(sim.p50).toLocaleString('en-IN')} · user sliders` : 'Requires EPS > 0'}</span>
          </div>
          <div class="apx-kpi">
            <small>ROCE / ROE</small>
            <strong>${Number.isFinite(roce) ? fmt(roce, 1) + '%' : '—'} <span class="apx-dim">/</span> ${Number.isFinite(roe) ? fmt(roe, 1) + '%' : '—'}</strong>
            <span>D/E ${Number.isFinite(de) ? fmt(de, 2) + '×' : '—'}${Number.isFinite(cfoPat) ? ` · CFO/PAT ${Math.round(cfoPat)}%` : ''}</span>
          </div>
          <div class="apx-kpi">
            <small>Market Cap</small>
            <strong>${Number.isFinite(mcap) ? '₹' + Math.round(mcap).toLocaleString('en-IN') + ' Cr' : '—'}</strong>
            <span>P/E ${Number.isFinite(pe) ? fmt(pe, 1) + '×' : '—'} · P/B ${Number.isFinite(pb) ? fmt(pb, 2) + '×' : '—'}</span>
          </div>
          <div class="apx-kpi">
            <small>Promoter Holding</small>
            <strong>${Number.isFinite(promHold) ? fmt(promHold, 2) + '%' : '—'}</strong>
            <span>${Number.isFinite(pledgePct) ? `${fmt(pledgePct, 2)}% pledged (XBRL)` : 'Pledge unavailable'}</span>
          </div>
        </div>
      </section>

      ${globalThis.SwingGrowth?.company(mc, sym) || ''}
      <section class="apx-panel apx-constellation">
        <div class="apx-panel-head">
          <div>
            <h3>${flowMode === 'pnl' ? 'REVENUE-TO-PROFIT VALUE FLOW CONSTELLATION' : 'INDUSTRY PEER CONSTELLATION'}</h3>
            <span class="apx-meta-inline">${flowMode === 'pnl' ? 'Real reported P&amp;L flow from NSE XBRL / quarterly results (segment breakdown omitted — not in XBRL feed)' : 'Same-industry peers ranked by relative strength &amp; size'}</span>
          </div>
          <div class="apx-seg">
            <button type="button" class="apx-seg-btn ${flowMode === 'pnl' ? 'active' : ''}" data-apx-flow="pnl">P&amp;L Flow</button>
            <button type="button" class="apx-seg-btn ${flowMode === 'peers' ? 'active' : ''}" data-apx-flow="peers">Peer Graph (${peers.length})</button>
          </div>
        </div>
        <div class="apx-canvas">
          ${flowMode === 'pnl' ? renderPnLConstellationSvg(sym, displayName, flow, annualLatest, { salesYoy, patYoy, opmChg }) : renderPeerConstellationSvg(sym, ind, peers, mc, mRow)}
        </div>
      </section>

      <div class="apx-bento-3">
        <section class="apx-panel">
          <div class="apx-panel-head">
            <h3>5Y CAPITAL &amp; CASH VELOCITY</h3>
            <div class="apx-seg">
              <button type="button" class="apx-seg-btn ${capMode === 'cfo' ? 'active' : ''}" data-apx-cap="cfo">CFO/PAT</button>
              <button type="button" class="apx-seg-btn ${capMode === 'rev' ? 'active' : ''}" data-apx-cap="rev">Rev/Margin</button>
            </div>
          </div>
          ${cap.svg}
          <p class="apx-foot">${esc(cap.footer)}</p>
        </section>

        <section class="apx-panel">
          <div class="apx-panel-head">
            <h3>SCENARIO FAIR VALUE (MONTE CARLO)</h3>
            <span class="bc-pill info" id="apxMcBadge">${sim && Number.isFinite(sim.aboveCmp) ? `${Math.round(sim.aboveCmp)}% &gt; CMP` : 'Sensitivity'}</span>
          </div>
          <div id="apxMcChart">${renderMonteCarloSvg(sim, price)}</div>
          <div class="apx-sliders">
            <label>Growth % <b id="apxSG">${sc.growth}%</b><input type="range" min="-15" max="40" step="1" value="${sc.growth}" data-apx-sl="growth"></label>
            <label>Exit P/E <b id="apxSP">${sc.pe}×</b><input type="range" min="5" max="80" step="1" value="${sc.pe}" data-apx-sl="pe"></label>
            <label>Spread ± <b id="apxSS">${sc.spread}%</b><input type="range" min="4" max="35" step="1" value="${sc.spread}" data-apx-sl="spread"></label>
            <label>Horizon <b id="apxSY">${sc.years}Y</b><input type="range" min="1" max="5" step="1" value="${sc.years}" data-apx-sl="years"></label>
          </div>
          <p class="apx-foot">Deterministic simulation on base EPS ${Number.isFinite(baseEps) ? '₹' + fmt(baseEps, 2) : '—'}. User assumptions, not AI predictions.</p>
        </section>

        <section class="apx-panel">
          <div class="apx-panel-head">
            <h3>FILINGS, CONCALLS &amp; DEALS</h3>
            <span class="apx-meta-inline">${feed.length} recent items</span>
          </div>
          <div class="apx-feed">
            ${(() => {
              if (!feed.length) return '<div class="bc-empty">No recent filings, concalls or bulk deals matched for this symbol.</div>';
              let autoMarked = false;
              return feed.slice(0, 8).map(f => {
                const isAuto = !!(f.rawUrl && !autoMarked);
                if (isAuto) autoMarked = true;
                return `<div class="apx-feed-item">
              <div class="apx-feed-top">
                <span class="apx-feed-date">${esc(f.date || '—')}</span>
                <span class="bc-pill ${f.cls}">${esc(f.kind)}</span>
                <span class="apx-feed-title">${esc(f.title)}</span>
              </div>
              <div class="apx-feed-body">${esc(f.body)}</div>
              <div class="apx-feed-actions">
                ${f.rawUrl ? `<button type="button" class="apx-mini-btn" data-apx-read="${esc(f.rawUrl)}"${isAuto ? ' data-apx-auto="1"' : ''}>Read summary</button>` : ''}
                ${f.srcUrl ? `<a href="${esc(f.srcUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ''}
                ${f.pdf ? `<a href="${esc(f.pdf)}" target="_blank" rel="noopener noreferrer">PDF ↗</a>` : ''}
              </div>
            </div>`;
              }).join('');
            })()}
          </div>
        </section>
      </div>

      <div class="apx-lower-grid">
        <section class="apx-panel">
          <div class="apx-panel-head">
            <h3>SHAREHOLDING PATTERN TREND</h3>
            <span class="apx-meta-inline">${hRows.length} quarters (XBRL)</span>
          </div>
          ${renderShareholdingSvg(hRows)}
        </section>
        <section class="apx-panel">
          <div class="apx-panel-head">
            <h3>SECTOR PEER COMPARISON</h3>
            <span class="apx-meta-inline">${esc(ind || 'Industry peers')}</span>
          </div>
          ${peersTableHtml}
        </section>
      </div>

      <section class="apx-panel">
        <div class="apx-panel-head">
          <h3>QUARTERLY P&amp;L RESULTS (${esc(stmt?.reporting_basis || 'As filed')} · ₹ Cr)</h3>
          <span class="apx-meta-inline">${qRecent.length} latest quarters with YoY comparison</span>
        </div>
        ${qTableHtml}
      </section>
    </div>`;
  }

  function bindInteractions(host, ctx, rerender) {
    const root = host.querySelector('.apx-wrap');
    if (!root) return;
    const goSym = () => {
      const val = (host.querySelector('#apxSymInput')?.value || '').trim().toUpperCase();
      if (val && ctx.onSelectSymbol) ctx.onSelectSymbol(val);
    };
    host.querySelector('#apxLoadBtn')?.addEventListener('click', goSym);
    host.querySelector('#apxSymInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') goSym(); });
    host.querySelectorAll('[data-apx-sym]').forEach(el => {
      const handler = () => { const s = el.dataset.apxSym; if (s && ctx.onSelectSymbol) ctx.onSelectSymbol(s); };
      el.addEventListener('click', handler);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(); } });
    });
    host.querySelectorAll('[data-apx-flow]').forEach(btn => btn.addEventListener('click', () => {
      flowMode = btn.dataset.apxFlow;
      rerender();
    }));
    host.querySelectorAll('[data-apx-cap]').forEach(btn => btn.addEventListener('click', () => {
      capMode = btn.dataset.apxCap;
      rerender();
    }));

    // Live Monte Carlo slider updates without full DOM re-render
    const price = Number.isFinite(ctx.tech?.close) ? ctx.tech.close : NaN;
    const pe = num(ctx.mRow?.[2]);
    const flow = buildPnLFlow(ctx.stmt, ctx.qRows);
    const annualLatest = ctx.annual?.rows?.at(-1) || null;
    const baseEps = Number.isFinite(flow?.eps) && flow.eps > 0 && flow.label.startsWith('TTM')
      ? flow.eps
      : (Number.isFinite(annualLatest?.eps) && annualLatest.eps > 0 ? annualLatest.eps
        : (Number.isFinite(price) && price > 0 && Number.isFinite(pe) && pe > 0 ? price / pe : NaN));

    root.querySelectorAll('[data-apx-sl]').forEach(input => input.addEventListener('input', () => {
      const sc = simState.get(ctx.sym) || { growth: 12, pe: 22, spread: 14, years: 3 };
      sc[input.dataset.apxSl] = Number(input.value);
      simState.set(ctx.sym, sc);
      const sg = root.querySelector('#apxSG'); if (sg) sg.textContent = sc.growth + '%';
      const sp = root.querySelector('#apxSP'); if (sp) sp.textContent = sc.pe + '×';
      const ss = root.querySelector('#apxSS'); if (ss) ss.textContent = sc.spread + '%';
      const sy = root.querySelector('#apxSY'); if (sy) sy.textContent = sc.years + 'Y';
      const sim = runMonteCarlo({ baseEps, currentPrice: price, growthPct: sc.growth, exitPe: sc.pe, spreadPct: sc.spread, years: sc.years });
      const chart = root.querySelector('#apxMcChart'); if (chart) chart.innerHTML = renderMonteCarloSvg(sim, price);
      const badge = root.querySelector('#apxMcBadge'); if (badge) badge.textContent = sim && Number.isFinite(sim.aboveCmp) ? `${Math.round(sim.aboveCmp)}% > CMP` : 'Sensitivity';
      const mv = root.querySelector('#apxMosVal');
      const ms = root.querySelector('#apxMosSub');
      if (mv && sim) {
        mv.textContent = Number.isFinite(sim.mos) ? fmtSigned(sim.mos, 1, '%') : '₹' + Math.round(sim.p50).toLocaleString('en-IN');
        mv.className = sim.mos >= 0 ? 'bc-pos' : sim.mos < 0 ? 'bc-neg' : '';
      }
      if (ms && sim) ms.textContent = `Fair ₹${Math.round(sim.p50).toLocaleString('en-IN')} · ${sc.years}Y user sliders`;
      const small = root.querySelector('#apxMosCard small'); if (small) small.textContent = `Scenario Median (${sc.years}Y)`;
    }));

    // Inline safe plain-text concall reader with cache & auto-load for latest call
    const fetchApexSummary = raw => {
      if (summaryCache.has(raw)) return Promise.resolve(summaryCache.get(raw));
      if (summaryInflight.has(raw)) return summaryInflight.get(raw);
      const p = fetch(raw, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(12000) })
        .then(async res => {
          if (!res.ok) throw Error('HTTP ' + res.status);
          const text = await res.text();
          if (!text.trim() || text.length > 250000) throw Error('Invalid summary');
          if (summaryCache.size >= SUMMARY_CACHE_MAX) {
            const oldestKey = summaryCache.keys().next().value;
            if (oldestKey !== undefined) summaryCache.delete(oldestKey);
          }
          summaryCache.set(raw, text);
          return text;
        })
        .finally(() => { summaryInflight.delete(raw); });
      summaryInflight.set(raw, p);
      return p;
    };
    const loadApexSummary = async (btn, manual = true) => {
      const raw = safeRawSummaryUrl(btn.dataset.apxRead || '');
      const item = btn.closest('.apx-feed-item');
      if (!raw || !item) return;
      const existing = item.querySelector('.apx-summary-pre');
      if (existing && existing.dataset.failed !== '1') {
        if (!manual) return;
        existing.hidden = !existing.hidden;
        if (existing.hidden) summaryCollapsed.add(raw);
        else summaryCollapsed.delete(raw);
        btn.textContent = existing.hidden ? 'Read summary' : 'Hide summary';
        return;
      }
      if (existing) existing.remove();
      if (manual) {
        summaryCollapsed.delete(raw);
        summaryAutoFailed.delete(raw);
      }
      const pre = document.createElement('pre');
      pre.className = 'apx-summary-pre';
      item.append(pre);
      if (summaryCache.has(raw)) {
        pre.textContent = summaryCache.get(raw);
        btn.textContent = 'Hide summary';
        return;
      }
      pre.textContent = 'Loading published summary…';
      btn.disabled = true; btn.textContent = 'Loading…';
      try {
        const text = await fetchApexSummary(raw);
        if (!btn.isConnected || !pre.isConnected) return;
        pre.textContent = text;
        btn.textContent = 'Hide summary';
      } catch {
        summaryAutoFailed.add(raw);
        if (!btn.isConnected || !pre.isConnected) return;
        pre.textContent = 'Could not load published summary right now. Use Source ↗ or PDF ↗.';
        pre.dataset.failed = '1';
        btn.textContent = 'Retry';
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    };
    root.querySelectorAll('[data-apx-read]').forEach(btn => {
      btn.addEventListener('click', () => { loadApexSummary(btn, true); });
    });
    root.querySelectorAll('[data-apx-read][data-apx-auto="1"]').forEach(btn => {
      const raw = safeRawSummaryUrl(btn.dataset.apxRead || '');
      if (raw && !summaryCollapsed.has(raw) && !summaryAutoFailed.has(raw)) {
        loadApexSummary(btn, false);
      }
    });
  }

  const api = {
    renderHTML,
    bindInteractions,
    fetchAnnual,
    computeQualityScore,
    runMonteCarlo,
    buildPnLFlow,
  };
  if (typeof window !== 'undefined') window.BCApexFundamentals = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
