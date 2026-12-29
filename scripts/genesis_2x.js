/* 5-Pillar Equity Research Scanner (All NSE Equities · Route #genesis)
 * Transparent 5-pillar educational ranking + risk/exclusion engine + saved screens + dated snapshot log.
 * Pure scoring core is dual-exported (window.BCGenesis & module.exports) for deterministic Node unit testing.
 * Rule-based research filter — NOT SEBI-registered investment advice or a return forecast.
 * Strictly zero fabrication: missing metrics stay null and reduce Data Confidence honestly.
 */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./upgrade_core.js') : root.BC);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCGenesis = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (BC) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const avg = vals => {
    const ok = vals.filter(finite);
    return ok.length ? ok.reduce((s, v) => s + v, 0) / ok.length : null;
  };
  const round1 = v => (finite(v) ? Math.round(v * 10) / 10 : null);

  const DEFAULT_WEIGHTS = { growth: 30, quality: 25, valuation: 20, technical: 15, safety: 10 };

  function yoyPct(cur, prev) {
    if (!finite(cur) || !finite(prev) || prev <= 0) return null;
    return ((cur / prev - 1) * 100);
  }

  function prevYearQuarter(rows, lastRow) {
    if (!lastRow || !/^\d{4}-\d{2}-\d{2}$/.test(lastRow[0])) return null;
    const targetPrefix = `${Number(lastRow[0].slice(0, 4)) - 1}${lastRow[0].slice(4, 7)}`;
    return rows.find(r => Array.isArray(r) && typeof r[0] === 'string' && r[0].startsWith(targetPrefix)) || null;
  }

  function scoreCompany(sym, inputs) {
    const { mRow, qRowsRaw, hRowsRaw, pledgeRow, xMeta, tech } = inputs;
    const mcap = mRow && finite(mRow[1]) && mRow[1] > 0 ? mRow[1] : null;
    const pe = mRow && finite(mRow[2]) ? mRow[2] : null;
    const pb = mRow && finite(mRow[3]) ? mRow[3] : null;
    const divY = mRow && finite(mRow[4]) && mRow[4] >= 0 ? mRow[4] : null;
    const roe = mRow && finite(mRow[5]) ? mRow[5] : null;
    const roce = mRow && finite(mRow[6]) ? mRow[6] : null;
    const de = mRow && finite(mRow[7]) && mRow[7] >= 0 ? mRow[7] : null;
    const cap = mRow?.[9] || (mcap === null ? 'unknown' : mcap >= 50000 ? 'large' : mcap >= 15000 ? 'mid' : mcap >= 2000 ? 'small' : 'micro');
    const name = xMeta?.name || mRow?.[0] || sym;
    const isFinancial = /\b(bank|banking|nbfc|housing finance|financial services|insurance|lending|microfinance)\b/i.test(String(tech?.industry || name || ''));

    const qMap = new Map();
    const qScore = x => [x[1], x[2], x[3], x[4], x[5]].filter(finite).length;
    for (const r of (Array.isArray(qRowsRaw) ? qRowsRaw : [])) {
      if (!Array.isArray(r) || typeof r[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r[0])) continue;
      const key = r[0].slice(0, 7);
      const prev = qMap.get(key);
      if (!prev || qScore(r) > qScore(prev)) qMap.set(key, r);
    }
    const qRows = [...qMap.values()].sort((a, b) => a[0].localeCompare(b[0]));
    const _qGap = (a, b) => { const ta = Date.parse(String(a?.[0] || '') + 'T00:00:00Z'), tb = Date.parse(String(b?.[0] || '') + 'T00:00:00Z'); return finite(ta) && finite(tb) ? Math.abs(ta - tb) / 86400000 : NaN; };
    const lastQ = qRows.length ? qRows[qRows.length - 1] : null;
    const prevCand = qRows.length >= 2 ? qRows[qRows.length - 2] : null;
    const prevQ = prevCand && lastQ && _qGap(lastQ, prevCand) >= 60 && _qGap(lastQ, prevCand) <= 130 ? prevCand : null;
    const yoyQ = lastQ ? prevYearQuarter(qRows, lastQ) : null;

    const salesYoy = yoyPct(lastQ?.[1], yoyQ?.[1]);
    const patYoy = yoyPct(lastQ?.[2], yoyQ?.[2]);
    const isTurnaround = !!(lastQ && yoyQ && finite(lastQ[2]) && finite(yoyQ[2]) && yoyQ[2] <= 0 && lastQ[2] > 0);
    const opmChg = lastQ && yoyQ && finite(lastQ[5]) && finite(yoyQ[5]) ? lastQ[5] - yoyQ[5] : null;
    const salesQoq = yoyPct(lastQ?.[1], prevQ?.[1]);
    const patQoq = yoyPct(lastQ?.[2], prevQ?.[2]);
    const prevYoyQ = prevQ ? prevYearQuarter(qRows, prevQ) : null;
    const prevPatYoy = prevQ && prevYoyQ ? yoyPct(prevQ[2], prevYoyQ[2]) : null;
    const accelerating = finite(patYoy) && finite(prevPatYoy) && patYoy > prevPatYoy + 5;
    const lowSalesBase = !!(yoyQ && finite(yoyQ[1]) && yoyQ[1] > 0 && yoyQ[1] < 20);
    const lowPatBase = !!(yoyQ && finite(yoyQ[2]) && yoyQ[2] > 0 && yoyQ[2] < 5);

    const hMap = new Map();
    const hScore = x => [x[1], x[2], x[3], x[4]].filter(v => finite(Number(v)) && v !== null && v !== '').length;
    for (const raw of (Array.isArray(hRowsRaw) ? hRowsRaw : [])) {
      if (!Array.isArray(raw)) continue;
      let r = raw;
      if (typeof r[0] === 'string' && r[0].includes(',')) {
        const parts = r[0].split(',');
        r = parts.length >= 5 ? parts : [...parts, ...r.slice(1)];
      }
      if (typeof r[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r[0].trim())) continue;
      const pDate = r[0].trim();
      const norm = [pDate, ...r.slice(1, 5).map(v => (v === null || v === undefined || String(v).trim() === '' || !finite(Number(v))) ? null : Number(v)), ...r.slice(5)];
      const key = pDate.slice(0, 7);
      const prev = hMap.get(key);
      if (!prev || hScore(norm) > hScore(prev)) hMap.set(key, norm);
    }
    const hRows = [...hMap.values()].sort((a, b) => b[0].localeCompare(a[0]));
    const h0 = hRows[0] || null;
    const h1 = hRows[1] || null;
    const prom = h0 && finite(h0[1]) ? h0[1] : (mRow && finite(mRow[8]) ? mRow[8] : null);
    const promDelta = h0 && h1 && finite(h0[1]) && finite(h1[1]) ? h0[1] - h1[1] : null;
    const fiiDelta = h0 && h1 && finite(h0[2]) && finite(h1[2]) ? h0[2] - h1[2] : null;
    const diiDelta = h0 && h1 && finite(h0[3]) && finite(h1[3]) ? h0[3] - h1[3] : null;
    const instDelta = fiiDelta !== null && diiDelta !== null ? fiiDelta + diiDelta : null;
    const pledgePct = Array.isArray(pledgeRow) && finite(pledgeRow[1]) && pledgeRow[1] >= 0 ? pledgeRow[1] : null;
    const peg = pe !== null && pe > 0 && patYoy !== null && patYoy >= 8 && !lowPatBase ? pe / patYoy : null;

    const evidence = [];
    const weaknesses = [];
    const missing = ['EV/EBITDA', 'CFO/FCF'];
    const riskFlags = [];
    let hardExclude = false;

    /* 1. Growth Pillar (with low-base, turnaround & profit-vs-sales outlier guards) */
    const gParts = [];
    if (salesYoy !== null) {
      let sScore = clamp((salesYoy + 5) * 2.2, 0, 100);
      if (lowSalesBase && salesYoy >= 30) {
        sScore = Math.min(76, sScore * 0.78);
        weaknesses.push(`Low sales base (₹${round1(yoyQ[1])} cr yr ago)`);
      }
      gParts.push(sScore);
      if (salesYoy >= 18 && !lowSalesBase) evidence.push(`Sales YoY +${round1(salesYoy)}%`);
      else if (salesYoy < 0) weaknesses.push(`Sales contracting (${round1(salesYoy)}% YoY)`);
    }
    if (isTurnaround) {
      const qualTurn = (salesYoy ?? 0) >= 10 && finite(lastQ[5]) && lastQ[5] >= 5;
      gParts.push(qualTurn ? 72 : 58);
      evidence.push(`Profit turnaround (${lastQ[0]})`);
      if (!qualTurn) weaknesses.push('Early turnaround — confirm with next quarter');
    } else if (patYoy !== null) {
      let pScore = clamp((patYoy + 10) * 1.45, 0, 100);
      const spikeOutpacedSales = patYoy >= 60 && salesYoy !== null && salesYoy < 5;
      if (lowPatBase && patYoy >= 35) {
        pScore = Math.min(78, pScore * 0.78);
        weaknesses.push(`Low PAT base (₹${round1(yoyQ[2])} cr yr ago)`);
      }
      if (spikeOutpacedSales) {
        pScore = Math.min(68, pScore);
        weaknesses.push('PAT spike outpaced sales — check other income / tax');
      } else if (patYoy > 150) {
        weaknesses.push('Extreme YoY PAT spike — verify one-offs');
      }
      gParts.push(pScore);
      if (patYoy >= 25 && !lowPatBase && !spikeOutpacedSales) evidence.push(`PAT YoY +${round1(patYoy)}%`);
      else if (patYoy < -10) weaknesses.push(`PAT declining (${round1(patYoy)}% YoY)`);
    }
    if (opmChg !== null) {
      gParts.push(clamp(50 + opmChg * 5.5, 0, 100));
      if (opmChg >= 2) evidence.push(`OPM +${round1(opmChg)} pp YoY`);
      else if (opmChg <= -3) weaknesses.push(`Margin squeeze (${round1(opmChg)} pp YoY)`);
    }
    let growth = avg(gParts);
    if (growth !== null && accelerating && !lowPatBase) {
      growth = clamp(growth + 6, 0, 100);
      evidence.push('Earnings YoY accelerating');
    }
    if (growth === null) missing.push('Quarterly YoY financials');

    /* 2. Quality Pillar (skip corporate D/E penalty on Banks/NBFCs) */
    const qParts = [];
    if (roce !== null && !isFinancial) {
      qParts.push(clamp(roce * 2.6, 0, 100));
      if (roce >= 20) evidence.push(`ROCE ${round1(roce)}%`);
      else if (roce < 8) weaknesses.push(`Low ROCE (${round1(roce)}%)`);
    }
    if (roe !== null) qParts.push(clamp(roe * 2.8, 0, 100));
    if (isFinancial) {
      missing.push('Bank/NBFC metrics (CAR/GNPA/NIM)');
    } else if (de !== null) {
      const dScore = de <= 0.1 ? 100 : de <= 0.5 ? 84 : de <= 1.0 ? 64 : de <= 1.5 ? 42 : clamp(35 - (de - 1.5) * 15, 5, 35);
      qParts.push(dScore);
      if (de <= 0.25) evidence.push(`Low leverage (D/E ${round1(de)}×)`);
    }
    if (instDelta !== null) {
      qParts.push(clamp(50 + instDelta * 14, 0, 100));
      if (instDelta >= 1.0) evidence.push(`Inst. FII+DII +${round1(instDelta)} pp QoQ`);
      else if (instDelta <= -1.5) weaknesses.push(`Inst. outflow (${round1(instDelta)} pp QoQ)`);
    }
    if (promDelta !== null) {
      qParts.push(clamp(55 + promDelta * 10, 0, 100));
      if (promDelta >= 0.5) evidence.push(`Promoter +${round1(promDelta)} pp QoQ`);
    }
    let quality = avg(qParts);
    if (quality !== null && pledgePct !== null) {
      if (pledgePct > 25) quality = clamp(quality - 26, 0, 100);
      else if (pledgePct > 10) quality = clamp(quality - 14, 0, 100);
      else if (pledgePct > 2) quality = clamp(quality - 5, 0, 100);
    }
    if (pledgePct === null) missing.push('Promoter pledge');
    if (roce === null && roe === null) missing.push('ROE / ROCE');

    /* 3. Valuation Pillar */
    const vParts = [];
    if (pe !== null && pe > 0) {
      const peScore = pe <= 15 ? 90 : pe <= 25 ? 76 : pe <= 38 ? 58 : pe <= 55 ? 40 : pe <= 80 ? 24 : 10;
      vParts.push(peScore);
      if (pe <= 22 && (patYoy ?? 0) >= 15 && !lowPatBase) evidence.push(`Reasonable P/E vs growth (${round1(pe)}×)`);
    } else if (pe !== null && pe <= 0) {
      weaknesses.push('Negative / loss-making P/E');
    }
    if (pb !== null && pb > 0) {
      vParts.push(pb <= 2 ? 84 : pb <= 4 ? 68 : pb <= 7 ? 50 : pb <= 12 ? 32 : 16);
    }
    if (peg !== null) {
      vParts.push(peg <= 0.8 ? 95 : peg <= 1.3 ? 80 : peg <= 2.0 ? 62 : peg <= 3.0 ? 40 : 22);
      if (peg <= 1.0) evidence.push(`PEG (1Q YoY proxy) ${round1(peg)}×`);
      else if (peg > 3.0) weaknesses.push(`Rich vs growth (PEG ${round1(peg)}×)`);
    }
    const valuation = avg(vParts);
    if (valuation === null) missing.push('P/E & P/B ratios');

    /* 4. Technical Pillar (only when symbol is in active price tape — never invented!) */
    let technical = null;
    if (tech && !tech.excluded && finite(tech.close) && tech.close > 0) {
      const tParts = [];
      if (finite(tech.rs)) {
        tParts.push(clamp(tech.rs, 0, 100));
        if (tech.rs >= 75) evidence.push(`RS rank ${Math.round(tech.rs)}`);
      }
      if (finite(tech.s50) && finite(tech.s200)) {
        const align = tech.close > tech.s50 && tech.s50 > tech.s200 ? 92 : tech.close > tech.s50 ? 68 : tech.close > tech.s200 ? 48 : 22;
        tParts.push(align);
        if (align >= 90) evidence.push('Stage 2 MA alignment');
      }
      if (finite(tech.near)) tParts.push(clamp(100 + tech.near * 2.5, 0, 100));
      if (finite(tech.rvol)) tParts.push(clamp(35 + tech.rvol * 28, 0, 100));
      if (tech.triggered || tech.ready || tech.vcp) {
        tParts.push(92);
        evidence.push(tech.vcp ? 'VCP tightening' : tech.triggered ? 'Breakout active' : 'Pre-breakout ready');
      }
      technical = avg(tParts);
      if (technical !== null && tech.failed) {
        technical = clamp(technical - 22, 0, 100);
        weaknesses.push('Recent failed breakout');
        riskFlags.push('Failed Breakout');
      }
    } else {
      missing.push('Technical tape (sync EOD)');
    }

    /* 5. Risk & Exclusion Engine (higher safety = lower risk) */
    let safety = 92;
    if (de !== null && de > 2.5) {
      if (isFinancial) { riskFlags.push(`Financial leverage (D/E ${round1(de)}×) — check CAR/GNPA`); safety -= 12; }
      else { hardExclude = true; riskFlags.push(`High Debt (D/E ${round1(de)}×)`); safety -= 42; }
    } else if (de !== null && de > 1.5 && !isFinancial) {
      riskFlags.push(`Elevated Debt (D/E ${round1(de)}×)`); safety -= 20;
    }

    if (pledgePct !== null && pledgePct > 35) { hardExclude = true; riskFlags.push(`Heavy Pledge (${round1(pledgePct)}%)`); safety -= 45; }
    else if (pledgePct !== null && pledgePct > 10) { riskFlags.push(`Promoter Pledge (${round1(pledgePct)}%)`); safety -= 20; }

    if (pe !== null && pe > 100 && !((patYoy ?? 0) > 40 && !lowPatBase)) { hardExclude = true; riskFlags.push(`Extreme P/E (${round1(pe)}×)`); safety -= 35; }
    else if (pe !== null && pe > 60 && !((patYoy ?? 0) > 35 && !lowPatBase)) { riskFlags.push(`Rich P/E (${round1(pe)}×)`); safety -= 16; }

    if (promDelta !== null && promDelta < -5) { hardExclude = true; riskFlags.push(`Promoter Dilution (${round1(promDelta)} pp)`); safety -= 35; }
    else if (promDelta !== null && promDelta < -1.5) { riskFlags.push(`Promoter trimming (${round1(promDelta)} pp)`); safety -= 14; }

    if (lastQ && finite(lastQ[2]) && lastQ[2] < 0) {
      hardExclude = true;
      riskFlags.push('Latest Quarter Net Loss');
      safety -= 32;
    }
    if (lastQ && /^\d{4}-\d{2}-\d{2}$/.test(lastQ[0])) {
      const refMs = tech?.date && /^\d{4}-\d{2}-\d{2}$/.test(tech.date) ? Date.parse(tech.date + 'T00:00:00Z') : Date.now();
      const ageDays = (refMs - Date.parse(lastQ[0] + 'T00:00:00Z')) / 86400000;
      if (finite(ageDays) && ageDays > 210) {
        riskFlags.push(`Stale quarterly filing (${lastQ[0]})`);
        safety -= 12;
      }
    }
    if (mcap !== null && mcap < 500) { riskFlags.push('Microcap / Thin Liquidity'); safety -= 15; }
    if (!lastQ || !yoyQ) { riskFlags.push('Incomplete YoY Quarters'); safety -= 12; }
    if (prom !== null && prom < 25) { riskFlags.push(`Low Promoter Stake (${round1(prom)}%)`); safety -= 10; }
    safety = clamp(safety, 0, 100);

    for (const rf of riskFlags) weaknesses.push(rf);

    return {
      symbol: sym,
      name,
      industry: tech?.industry || '',
      cap,
      mcap,
      close: tech?.close ?? null,
      rs: tech?.rs ?? null,
      pe,
      pb,
      peg: round1(peg),
      divY,
      roe,
      roce,
      de,
      prom,
      promDelta: round1(promDelta),
      instDelta: round1(instDelta),
      pledgePct,
      pledgeDate: pledgeRow?.[0] || '',
      salesYoy: round1(salesYoy),
      patYoy: round1(patYoy),
      salesQoq: round1(salesQoq),
      patQoq: round1(patQoq),
      opmChg: round1(opmChg),
      isTurnaround,
      accelerating,
      lowBase: lowSalesBase || lowPatBase,
      isFinancial,
      lastQe: lastQ?.[0] || '',
      xbrlBasis: xMeta?.basis || '',
      xbrlFiled: xMeta?.filed || '',
      xbrlUrl: xMeta?.url || '',
      inTape: technical !== null,
      pillars: {
        growth: round1(growth),
        quality: round1(quality),
        valuation: round1(valuation),
        technical: round1(technical),
        safety: round1(safety),
      },
      evidence: evidence.slice(0, 6),
      weaknesses: [...new Set(weaknesses)].slice(0, 6),
      missing,
      riskFlags,
      hardExclude,
      invalidation: [
        'YoY PAT growth slows below +10% for two consecutive quarters or turns negative',
        'Operating margin compresses >3 pp YoY without clear one-off disclosure',
        pledgePct !== null ? 'Promoter pledge rises above 10% of promoter stake' : 'Verify promoter pledge in latest exchange filing',
        tech?.s50 ? `Weekly close decisively below 50-DMA (₹${round1(tech.s50)}) on elevated volume` : 'Confirm price holds above 50/200-DMA after syncing EOD tape',
      ],
    };
  }

  function computeComposite(row, weights = DEFAULT_WEIGHTS) {
    const p = row.pillars || {};
    const keys = ['growth', 'quality', 'valuation', 'technical', 'safety'];
    let wSum = 0, wTotal = 0, acc = 0, avail = 0;
    for (const k of keys) {
      const w = Math.max(0, Number(weights?.[k]) || 0);
      wTotal += w;
      if (finite(p[k]) && w > 0) {
        acc += p[k] * w;
        wSum += w;
        avail++;
      }
    }
    // Pure neutral-prior shrinkage: unobserved pillar weight contributes neutral 50 so sparse 1/5 or 2/5 rows cannot game the top rank
    const covFrac = wTotal > 0 ? wSum / wTotal : 0;
    const shrunkScore = wTotal > 0 && wSum > 0 ? (acc + 50 * (wTotal - wSum)) / wTotal : null;
    const score = shrunkScore !== null ? round1(row.hardExclude ? Math.min(shrunkScore, 39.9) : shrunkScore) : null;
    const coveragePct = Math.round(covFrac * 100);
    const confidence = avail >= 5 ? 'High' : avail === 4 ? 'Good' : avail >= 3 ? 'Partial' : 'Low';
    return { score, coveragePct, availPillars: avail, confidence };
  }

  function buildUniverse(mc, snap, weights = DEFAULT_WEIGHTS) {
    const mMap = mc?.m || {};
    const qMap = mc?.q || {};
    const hMap = mc?.h || {};
    const plMap = mc?.pledge || {};
    const xMap = mc?.xbrlMeta || {};
    const syms = new Set([...Object.keys(mMap), ...Object.keys(qMap)]);
    const out = [];
    for (const sym of syms) {
      const tech = snap?.metricsMap?.get(sym) || null;
      const base = scoreCompany(sym, {
        mRow: mMap[sym] || null,
        qRowsRaw: qMap[sym] || null,
        hRowsRaw: hMap[sym] || null,
        pledgeRow: plMap[sym] || null,
        xMeta: xMap[sym] || null,
        tech,
      });
      const comp = computeComposite(base, weights);
      out.push({ ...base, ...comp });
    }
    out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return out;
  }

  /* ---------------- Browser Workspace UI (#genesis) ---------------- */
  const SCREENS_KEY = 'bc-genesis-screens-v1';
  const SNAPS_KEY = 'bc-genesis-snapshots-v1';
  const WEIGHTS_KEY = 'bc-genesis-weights-v1';

  const PRESETS = [
    { id: 'all', label: 'All Eligible' },
    { id: 'bulk', label: 'Bulk Buys (30D)' },
    { id: 'accel', label: 'Earnings Accel' },
    { id: 'quality', label: 'Quality Compounders' },
    { id: 'turnaround', label: 'Turnaround' },
    { id: 'aligned', label: 'Tech + Fund' },
    { id: 'excluded', label: 'Excluded' },
  ];

  const st = {
    tab: 'discover', // 'discover' | 'screens' | 'snapshots'
    preset: 'all',
    cap: 'all',
    minConf: 'high', // Default: >= 4/5 pillars (or >= 3/5 fundamental pillars when tape not synced)
    minMcap: '500',  // Default: exclude sub-₹500 cr microcaps from top ranks (opt-in "All")
    search: '',
    minPatYoy: '',
    maxPe: '',
    maxDe: '',
    excludeRisk: false,
    bulkOnly: false,
    sortKey: 'score',
    sortDir: -1,
    limit: 60,
    selected: '',
    showWeights: false,
  };

  function readWeights() {
    const saved = BC?.readStore?.(WEIGHTS_KEY, null);
    return saved && typeof saved === 'object' ? { ...DEFAULT_WEIGHTS, ...saved } : { ...DEFAULT_WEIGHTS };
  }

  function applyFilters(rows) {
    const q = st.search.trim().toLowerCase();
    const parseOptNum = v => (v !== null && v !== undefined && String(v).trim() !== '' && finite(Number(v))) ? Number(v) : null;
    const minPat = parseOptNum(st.minPatYoy);
    const maxPe = parseOptNum(st.maxPe);
    const maxDe = parseOptNum(st.maxDe);
    const minMc = st.minMcap !== 'all' ? parseOptNum(st.minMcap) : null;
    const hasAnyMcap = rows.some(r => r.mcap !== null && r.mcap !== undefined);
    const hasHighConf = rows.some(r => !r.hardExclude && r.availPillars >= 4);
    return rows.filter(r => {
      if (st.preset === 'excluded') { if (!r.hardExclude) return false; }
      else if (r.hardExclude) return false;
      if (st.excludeRisk && r._rf && (r._rf.level === 'CRITICAL' || r._rf.level === 'ELEVATED')) return false;
      if ((st.preset === 'bulk' || st.bulkOnly) && !r._hasBulkBuy) return false;
      if (st.preset === 'accel' && !((r.patYoy ?? -999) >= 20 && (r.salesYoy ?? -999) >= 12)) return false;
      if (st.preset === 'quality' && !((r.roce ?? -1) >= 18 && (r.de ?? 99) <= 0.6 && (r.pledgePct === null || r.pledgePct <= 5))) return false;
      if (st.preset === 'turnaround' && !(r.isTurnaround && (r.pledgePct === null || r.pledgePct <= 10))) return false;
      if (st.preset === 'aligned' && !(r.inTape && (r.pillars.technical ?? 0) >= 60 && (r.pillars.growth ?? 0) >= 55)) return false;
      if (st.cap !== 'all' && r.cap !== st.cap) return false;
      if (st.preset !== 'excluded' && minMc !== null && finite(minMc) && hasAnyMcap && !((r.mcap ?? -1) >= minMc)) return false;
      if (st.preset !== 'excluded' && st.preset !== 'bulk' && st.minConf === 'high' && hasHighConf && r.availPillars < 4) return false;
      if (st.preset !== 'excluded' && st.preset !== 'bulk' && st.minConf === 'med' && r.availPillars < 3) return false;
      if (minPat !== null && finite(minPat) && !(finite(r.patYoy) && r.patYoy >= minPat)) return false;
      if (maxPe !== null && finite(maxPe) && !(r.pe !== null && r.pe > 0 && r.pe <= maxPe)) return false;
      if (maxDe !== null && finite(maxDe) && !(r.de !== null && r.de <= maxDe)) return false;
      if (q && !(r.symbol + ' ' + r.name + ' ' + r.industry + ' ' + r.evidence.join(' ')).toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function sortRows(rows) {
    const k = st.sortKey, dir = st.sortDir;
    const getVal = r => {
      if (k === 'symbol') return r.symbol;
      if (k === 'bulk') return r._bulkNetCr;
      if (k === 'growth' || k === 'quality' || k === 'valuation' || k === 'technical' || k === 'safety') return r.pillars[k];
      return r[k];
    };
    return [...rows].sort((a, b) => {
      const av = getVal(a), bv = getVal(b);
      if (k === 'symbol') return String(av || '').localeCompare(String(bv || '')) * dir;
      const af = finite(av), bf = finite(bv);
      if (!af && !bf) return 0;
      if (!af) return 1;
      if (!bf) return -1;
      return (av - bv) * dir;
    });
  }

  function pillarBar(label, val) {
    const pct = finite(val) ? clamp(val, 0, 100) : 0;
    const cls = !finite(val) ? 'var(--bc-line-strong)' : val >= 70 ? 'var(--bc-pos)' : val >= 48 ? 'var(--bc-accent)' : 'var(--bc-neg)';
    return `<div class="gen-pbar">
      <div class="gen-pbar-head"><span>${label}</span><strong>${finite(val) ? BC.fmt(val, 0) : 'N/A'}</strong></div>
      <div class="gen-pbar-track"><i style="width:${finite(val) ? pct : 0}%;background:${cls}"></i></div>
    </div>`;
  }

  function miniPillars(p) {
    const cols = [
      ['G', p.growth],
      ['Q', p.quality],
      ['V', p.valuation],
      ['T', p.technical],
      ['S', p.safety],
    ];
    const tip = `Growth ${p.growth ?? 'N/A'} · Quality ${p.quality ?? 'N/A'} · Valuation ${p.valuation ?? 'N/A'} · Tech ${p.technical ?? 'N/A'} · Safety ${p.safety ?? 'N/A'}`;
    return `<span class="gen-mini-p" title="${BC.esc(tip)}">${cols.map(([k, v]) => {
      const cls = !finite(v) ? 'na' : v >= 70 ? 'hi' : v >= 48 ? 'mid' : 'lo';
      return `<i class="${cls}">${k}</i>`;
    }).join('')}</span>`;
  }

  function renderDrawer(row, orderedSyms, watchlist, brainCtx) {
    if (!row) return `<aside class="smr-detail"><div class="bc-empty">Select any company to inspect its 5-pillar breakdown, supporting evidence, weaknesses, missing metrics, and invalidation triggers.</div></aside>`;
    const watched = watchlist.has(row.symbol);
    const idx = orderedSyms.indexOf(row.symbol);
    const hasNav = orderedSyms.length > 1 && idx >= 0;
    const safeXUrl = typeof row.xbrlUrl === 'string' && /^https:\/\/nsearchives\.nseindia\.(com|in)\//.test(row.xbrlUrl) ? row.xbrlUrl : '';
    const extraMeta = !row.inTape ? BC?.getExtraChartMeta?.(row.symbol) : null;
    const chartLabel = row.inTape ? 'Open Chart' : extraMeta ? `Open Chart (${extraMeta.n}D)` : 'Chart (Sync EOD)';
    const missingClean = extraMeta
      ? row.missing.map(m => m === 'Technical tape (sync EOD)' ? `Technical pillar (<274D; ${extraMeta.n}D chart available)` : m)
      : row.missing;
    const invalClean = extraMeta
      ? row.invalidation.map(x => /after syncing EOD tape/i.test(x) ? `New listing (${extraMeta.n}D chart): monitor base formation once ≥200D history builds` : x)
      : row.invalidation;
    const rf = row._rf || null;
    const rfHtml = rf && rf.flags?.length
      ? `<div class="gen-sec"><h4>Red-Flag Audit · <span class="bc-pill ${rf.level === 'CRITICAL' ? 'neg' : rf.level === 'ELEVATED' ? 'warn' : 'info'}">${BC.esc(rf.level)}</span></h4><ul>${rf.flags.slice(0, 5).map(f => `<li class="${rf.level === 'CRITICAL' ? 'bc-neg-li' : ''}">${BC.esc(f.label)}</li>`).join('')}</ul></div>`
      : '';
    const LB = typeof window !== 'undefined' ? window.BCLabBrain : null;
    const enr = brainCtx && LB?.enrichStock
      ? LB.enrichStock(row.symbol, { sector: row.industry, close: row.close }, brainCtx)
      : null;
    const liveChips = [];
    if (enr?.resultsSoon) liveChips.push(`<span class="bc-pill ${enr.resultsBlackout ? 'neg' : 'warn'}">Results in ${enr.resultsSoon.days}d (${BC.esc(enr.resultsSoon.date)})</span>`);
    if (enr?.fpiMatch) liveChips.push(`<span class="bc-pill info">FPI+ ${BC.esc(enr.fpiMatch.sector.split(/[\s-]+/)[0])}</span>`);
    if (enr?.grpMatch) liveChips.push(`<span class="bc-pill info">RRG ${BC.esc(enr.grpMatch.quadrant || 'RS')}</span>`);
    if (row.lowBase) liveChips.push('<span class="bc-pill warn">Low ₹ Base</span>');
    if (row.isFinancial) liveChips.push('<span class="bc-pill info">Financials (D/E exempt)</span>');

    return `<aside class="smr-detail gen-drawer">
      ${hasNav ? `<div class="gen-dnav">
        <button type="button" class="bc-btn sm" id="genPrev" title="Previous row (↑ / k)">‹ Prev</button>
        <span class="sl-mod-count">${idx + 1} / ${orderedSyms.length}</span>
        <button type="button" class="bc-btn sm" id="genNext" title="Next row (↓ / j)">Next ›</button>
      </div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
        <div style="min-width:0">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <h3 style="margin:0;font-size:16px;letter-spacing:-0.015em">${BC.esc(row.symbol)}</h3>
            <span class="bc-pill ${row.hardExclude ? 'neg' : row.score >= 70 ? 'pos' : 'info'}">${row.hardExclude ? 'Excluded' : `${BC.fmt(row.score, 1)} / 100`}</span>
            <span class="bc-pill">${BC.esc(row.confidence)} · ${row.availPillars}/5</span>
          </div>
          <div class="muted" style="font-size:11.4px;margin-top:2px">${BC.esc(row.name)} · ${BC.esc(row.cap.toUpperCase())}${row.mcap ? ` · ₹${Math.round(row.mcap).toLocaleString('en-IN')} cr` : ''}</div>
          ${liveChips.length ? `<div class="lb-badge-row" style="margin-top:5px">${liveChips.join('')}</div>` : ''}
        </div>
        <button type="button" class="bc-btn sm" id="genStar">${watched ? '★' : '☆'}</button>
      </div>

      <div class="bc-controls" style="margin-bottom:10px">
        <button type="button" class="bc-btn sm primary" data-gopen="${BC.esc(row.symbol)}" data-gdest="hub">Research Hub</button>
        <button type="button" class="bc-btn sm" data-gopen="${BC.esc(row.symbol)}" data-gdest="scan">${chartLabel}</button>
        <button type="button" class="bc-btn sm" id="genCmp">+ Compare</button>
      </div>

      <div class="gen-pillars">
        ${pillarBar('Growth', row.pillars.growth)}
        ${pillarBar('Quality', row.pillars.quality)}
        ${pillarBar('Valuation', row.pillars.valuation)}
        ${pillarBar('Technical', row.pillars.technical)}
        ${pillarBar('Safety', row.pillars.safety)}
      </div>

      <div class="gen-kv-grid">
        <div><small>Sales YoY</small><strong class="${BC.clsSign(row.salesYoy)}">${BC.fmtSigned(row.salesYoy, 1, '%')}</strong></div>
        <div><small>PAT YoY</small><strong class="${row.isTurnaround ? 'bc-pos' : BC.clsSign(row.patYoy)}">${row.isTurnaround ? 'Turnaround' : BC.fmtSigned(row.patYoy, 1, '%')}</strong></div>
        <div><small>OPM Δ YoY</small><strong class="${BC.clsSign(row.opmChg)}">${BC.fmtSigned(row.opmChg, 1, ' pp')}</strong></div>
        <div><small>ROCE / ROE</small><strong>${BC.fmt(row.roce, 1)}% / ${BC.fmt(row.roe, 1)}%</strong></div>
        <div><small>P/E · PEG (1Q proxy)</small><strong>${BC.fmt(row.pe, 1)}× · ${row.peg !== null ? BC.fmt(row.peg, 2) + '×' : '—'}</strong></div>
        <div><small>D/E · Pledge</small><strong>${row.isFinancial ? 'N/A (Fin)' : `${BC.fmt(row.de, 2)}×`} · ${row.pledgePct !== null ? BC.fmt(row.pledgePct, 1) + '%' : 'N/R'}</strong></div>
        <div style="grid-column:1/-1"><small>Bulk / Block 30D</small><span>${row._dealSum && (row._dealSum.dirBuyCount > 0 || row._dealSum.dirSellCount > 0) ? `${BC.formatDealBadge(row._dealSum, false) || `Net ₹${BC.fmt(row._dealSum.netCr, 1)} cr`}${row._dealSum.topBuyer ? ` · ${BC.esc(row._dealSum.topBuyer)}` : ''}${row._dealSum.latestBuyDate && row._dealSum.netCr > 0 ? ` (${BC.esc(row._dealSum.latestBuyDate)})` : ''}${row._dealSum.flipCount > 0 ? ` · ${row._dealSum.flipCount} flip(s) netted` : ''}` : '<span class="muted">No disclosed 30D deals</span>'}</span></div>
      </div>

      ${rfHtml}
      ${row.evidence.length ? `<div class="gen-sec"><h4>Supporting Evidence</h4><ul>${row.evidence.map(e => `<li class="bc-pos-li">${BC.esc(e)}</li>`).join('')}</ul></div>` : ''}
      ${row.weaknesses.length ? `<div class="gen-sec"><h4>Weaknesses &amp; Risk Flags</h4><ul>${row.weaknesses.map(w => `<li class="bc-neg-li">${BC.esc(w)}</li>`).join('')}</ul></div>` : ''}
      <div class="gen-sec"><h4>Invalidation Triggers</h4><ul>${invalClean.map(x => `<li>${BC.esc(x)}</li>`).join('')}</ul></div>
      <div class="gen-sec">
        <h4>Data Provenance &amp; Missing</h4>
        <div class="muted" style="font-size:11px;line-height:1.45">
          Qtr: ${BC.esc(row.lastQe || '—')}${row.xbrlBasis ? ` (${BC.esc(row.xbrlBasis)}, filed ${BC.esc(row.xbrlFiled)})` : ''}${safeXUrl ? ` · <a href="${BC.esc(safeXUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--bc-accent)">NSE iXBRL ↗</a>` : ''}<br>
          Missing (never zero-filled): ${BC.esc(missingClean.join(', '))}
        </div>
      </div>
    </aside>`;
  }

  let _lastHost = null;
  let _lastSyms = [];
  let _keyBound = false;
  function bindKeysOnce() {
    if (_keyBound || typeof window === 'undefined') return;
    _keyBound = true;
    window.addEventListener('keydown', e => {
      if (!_lastHost || !_lastSyms.length || st.tab !== 'discover' || window.BCHub?.current?.() !== 'genesis') return;
      const tag = String(e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const curIdx = _lastSyms.indexOf(st.selected);
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        st.selected = _lastSyms[Math.min(_lastSyms.length - 1, curIdx + 1)];
        render(_lastHost);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        st.selected = _lastSyms[Math.max(0, curIdx - 1)];
        render(_lastHost);
      }
    });
  }

  function render(host) {
    _lastHost = host;
    bindKeysOnce();
    BC.ensureLiveOverlays?.();
    BC.loadLiveDeals?.();
    BC.loadExtraCharts?.();
    const LB = typeof window !== 'undefined' ? window.BCLabBrain : null;
    LB?.ensureLoaded?.();
    const brainCtx = LB?.getContext ? LB.getContext(null) : null;
    const snap = BC.snapshot();
    const mc = BC.getMcSnapshot();
    const weights = readWeights();
    const weightSum = Object.values(weights).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0) || 1;
    const allRows = buildUniverse(mc, snap, weights);
    const dealsState = BC.getDealsState?.() || {};
    const deals30 = BC.getAllDealSummaries?.(30)?.bySym || new Map();
    for (const r of allRows) {
      const ds = deals30.get(r.symbol) || null;
      r._dealSum = ds;
      r._bulkNetCr = ds ? ds.netCr : NaN;
      r._hasBulkBuy = !!(ds && ds.netCr >= 5 && ds.dirBuyCount > 0);
    }
    if (window.BCRedFlags?.analyze) {
      const evAll = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
      const evBySym = new Map();
      for (const ev of evAll) {
        if (!evBySym.has(ev.symbol)) evBySym.set(ev.symbol, []);
        evBySym.get(ev.symbol).push(ev);
      }
      const dMap = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
      for (const r of allRows) {
        r._rf = window.BCRedFlags.analyze(r.symbol, { mc, tech: snap.metricsMap.get(r.symbol), events: evBySym.get(r.symbol) || [], deals: dMap.get(r.symbol) || [] });
      }
    }
    const filtered = sortRows(applyFilters(allRows));
    const orderedSyms = filtered.slice(0, 200).map(r => r.symbol);
    _lastSyms = orderedSyms;
    const lmFn = BC.getLiveMeta?.()?.fundamentals;
    const tapeCount = allRows.filter(r => r.inTape).length;
    const exclCount = allRows.filter(r => r.hardExclude).length;
    const accelCount = allRows.filter(r => !r.hardExclude && (r.patYoy ?? -999) >= 20 && (r.salesYoy ?? -999) >= 12).length;
    const hasCustomFilter = st.preset !== 'all' || st.cap !== 'all' || st.minMcap !== '500' || st.minConf !== 'high' || st.search || st.minPatYoy || st.maxPe || st.maxDe || st.excludeRisk || st.bulkOnly;

    const selectedRow = filtered.find(r => r.symbol === st.selected) || filtered[0] || null;
    if (selectedRow) st.selected = selectedRow.symbol;

    const savedScreens = BC.readStore(SCREENS_KEY, []);
    const snapshots = BC.readStore(SNAPS_KEY, []);

    let body = '';
    if (st.tab === 'screens') {
      body = `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Saved Screening Configurations (${savedScreens.length})</h2><button type="button" class="bc-btn sm primary" id="genSaveScr">+ Save Active Filter</button></div>
        ${savedScreens.length ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Screen Name</th><th>Preset</th><th>Cap</th><th>Filters</th><th>Saved</th><th class="num">Actions</th></tr></thead>
          <tbody>${savedScreens.map((s, idx) => `<tr>
            <td><strong>${BC.esc(s.name)}</strong></td>
            <td><span class="bc-pill info">${BC.esc(s.preset)}</span></td>
            <td>${BC.esc(s.cap)}</td>
            <td class="muted">PAT≥${BC.esc(s.minPatYoy || 'any')}% · P/E≤${BC.esc(s.maxPe || 'any')} · D/E≤${BC.esc(s.maxDe || 'any')}${s.excludeRisk ? ' · Safe' : ''}${s.bulkOnly ? ' · Bulk' : ''}</td>
            <td class="muted">${BC.esc((s.savedAt || '').slice(0, 10))}</td>
            <td class="num"><button type="button" class="bc-btn sm primary" data-sload="${idx}">Load</button> <button type="button" class="bc-btn sm" data-sdel="${idx}">Delete</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="bc-empty">Configure filters on the Screener tab and click "Save Screen" to track repeatable setups locally.</div>'}
      </section>`;
    } else if (st.tab === 'snapshots') {
      body = `<section class="bc-panel">
        <div class="bc-panel-head">
          <h2>Dated Shortlist Snapshot Log (${snapshots.length})</h2>
          <button type="button" class="bc-btn sm primary" id="genSaveSnap">+ Save Today's Top 20</button>
        </div>
        <p class="bc-panel-meta" style="margin:0 0 10px">Stores dated top-20 screen snapshots locally without hindsight rewriting. Compare later against EOD prices for objective educational review.</p>
        ${snapshots.length ? snapshots.slice().reverse().map((sn, rIdx) => {
          const idx = snapshots.length - 1 - rIdx;
          const items = sn.items || [];
          const tracked = items.map(it => {
            const mkt = snap.metricsMap.get(it.symbol);
            const nowPx = mkt && !mkt.excluded ? mkt.close : NaN;
            const ret = finite(it.entryClose) && it.entryClose > 0 && finite(nowPx) ? ((nowPx / it.entryClose - 1) * 100) : null;
            return { ...it, nowPx, ret };
          });
          return `<div class="bc-note" style="margin-bottom:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <strong>${BC.esc(sn.date)} · ${BC.esc(sn.preset)} (${items.length} symbols)</strong>
              <button type="button" class="bc-btn sm" data-sndel="${idx}">Delete</button>
            </div>
            <div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Symbol</th><th class="num">Score</th><th class="num">Ref ₹</th><th class="num">Latest ₹</th><th class="num">Change %</th></tr></thead>
              <tbody>${tracked.map(it => `<tr>
                <td><button type="button" class="bc-link-sym" data-gopen="${BC.esc(it.symbol)}" data-gdest="hub">${BC.esc(it.symbol)}</button></td>
                <td class="num">${BC.fmt(it.score, 1)}</td>
                <td class="num">${finite(it.entryClose) ? BC.fmt(it.entryClose, 1) : '—'}</td>
                <td class="num">${finite(it.nowPx) ? BC.fmt(it.nowPx, 1) : '—'}</td>
                <td class="num ${BC.clsSign(it.ret)}">${it.ret !== null ? BC.fmtSigned(it.ret, 1, '%') : 'Sync EOD'}</td>
              </tr>`).join('')}</tbody>
            </table></div>
          </div>`;
        }).join('') : '<div class="bc-empty">No dated snapshots saved yet. Click "+ Save Today\'s Top 20" to record a shortlist.</div>'}
      </section>`;
    } else {
      const sortArrow = k => (st.sortKey === k ? (st.sortDir < 0 ? ' ↓' : ' ↑') : '');
      body = `
        <section class="bc-panel gen-open-bar">
          <div class="bc-controls" style="gap:8px;margin-bottom:8px;flex-wrap:wrap">
            <input class="bc-input" id="genSearch" value="${BC.esc(st.search)}" placeholder="Search symbol, company, sector…" style="width:200px;height:30px">
            <div class="smr-chip-row" style="flex:1;min-width:0">
              ${PRESETS.map(p => `<button type="button" class="smr-chip ${st.preset === p.id ? 'active' : ''}" data-gpre="${p.id}">${p.label}</button>`).join('')}
            </div>
            <span class="bc-panel-meta" style="white-space:nowrap">${filtered.length.toLocaleString('en-IN')} matching</span>
          </div>
          <div class="gen-filter-row">
            <div class="gen-filter-inputs">
              <select class="bc-select" id="genCap" aria-label="Market cap filter">
                <option value="all" ${st.cap === 'all' ? 'selected' : ''}>All Caps</option>
                <option value="large" ${st.cap === 'large' ? 'selected' : ''}>Large Cap</option>
                <option value="mid" ${st.cap === 'mid' ? 'selected' : ''}>Mid Cap</option>
                <option value="small" ${st.cap === 'small' ? 'selected' : ''}>Small Cap</option>
                <option value="micro" ${st.cap === 'micro' ? 'selected' : ''}>Micro Cap</option>
              </select>
              <select class="bc-select" id="genMinMcap" aria-label="Minimum market cap filter">
                <option value="500" ${st.minMcap === '500' ? 'selected' : ''}>MCap ≥ ₹500 cr</option>
                <option value="2000" ${st.minMcap === '2000' ? 'selected' : ''}>MCap ≥ ₹2,000 cr</option>
                <option value="10000" ${st.minMcap === '10000' ? 'selected' : ''}>MCap ≥ ₹10,000 cr</option>
                <option value="all" ${st.minMcap === 'all' ? 'selected' : ''}>All incl. Micro</option>
              </select>
              <select class="bc-select" id="genConf" aria-label="Data confidence filter">
                <option value="high" ${st.minConf === 'high' ? 'selected' : ''}>4+ / 5 Pillars</option>
                <option value="med" ${st.minConf === 'med' ? 'selected' : ''}>3+ / 5 Pillars</option>
                <option value="all" ${st.minConf === 'all' ? 'selected' : ''}>Include Sparse</option>
              </select>
              <input class="bc-input" id="genMinPat" value="${BC.esc(st.minPatYoy)}" placeholder="Min PAT %" style="width:82px" inputmode="decimal">
              <input class="bc-input" id="genMaxPe" value="${BC.esc(st.maxPe)}" placeholder="Max P/E" style="width:74px" inputmode="decimal">
              <input class="bc-input" id="genMaxDe" value="${BC.esc(st.maxDe)}" placeholder="Max D/E" style="width:74px" inputmode="decimal">
              <label class="gen-chk"><input type="checkbox" id="genNoRisk" ${st.excludeRisk ? 'checked' : ''}> No Crit/Elev</label>
              <label class="gen-chk"><input type="checkbox" id="genBulkOnly" ${st.bulkOnly ? 'checked' : ''}> Bulk 30D</label>
            </div>
            <div class="gen-filter-actions">
              ${hasCustomFilter ? '<button type="button" class="bc-btn sm" id="genReset">Reset</button>' : ''}
              <button type="button" class="bc-btn sm" id="genCmpTop3" ${filtered.length >= 2 ? '' : 'disabled'}>Compare Top 3</button>
              <button type="button" class="bc-btn sm" id="genWeightTog">${st.showWeights ? 'Hide Weights' : 'Weights'}</button>
              <button type="button" class="bc-btn sm" id="genSaveScrTop">Save</button>
              <button type="button" class="bc-btn sm" id="genCsv">CSV</button>
            </div>
          </div>
          ${(st.preset === 'bulk' || st.bulkOnly) ? `<div class="bc-note" style="margin-top:8px"><strong>Bulk Buys (30D):</strong> Net directional bulk/block buys ≥ ₹5 cr after netting same-day round-trip flips by the same client${dealsState.windowEnd ? ` (thru ${BC.esc(dealsState.windowEnd)})` : ''}. Disclosed clients are not automatically FII/DII. Respects MCap filter; relaxes pillar-count filter.${!dealsState.loaded ? ' <em>Loading deals…</em>' : ''}</div>` : ''}
          ${st.showWeights ? `<div class="gen-weights-grid">
            ${['growth', 'quality', 'valuation', 'technical', 'safety'].map(k => `<label class="bc-field"><span>${k.toUpperCase()} (${Math.round(((Math.max(0, Number(weights[k]) || 0)) / weightSum) * 100)}%)</span><input type="range" min="0" max="50" step="5" data-gw="${k}" value="${weights[k]}"></label>`).join('')}
          </div>` : ''}
        </section>

        <div class="smr-shell gen-shell">
          <div style="min-width:0">
            <div class="bc-table-wrap">
              <table class="bc-table">
                <thead><tr>
                  <th data-gsort="symbol">Symbol${sortArrow('symbol')}</th>
                  <th class="num" data-gsort="score">Score${sortArrow('score')}</th>
                  <th title="Growth / Quality / Valuation / Technical / Safety pillar heatmap (green ≥70, amber ≥48, red <48)">G·Q·V·T·S</th>
                  <th class="num" data-gsort="salesYoy">Sales YoY${sortArrow('salesYoy')}</th>
                  <th class="num" data-gsort="patYoy">PAT YoY${sortArrow('patYoy')}</th>
                  <th class="num" data-gsort="roce">ROCE${sortArrow('roce')}</th>
                  <th class="num" data-gsort="pe">P/E${sortArrow('pe')}</th>
                  <th class="num" data-gsort="bulk">Bulk 30D${sortArrow('bulk')}</th>
                  <th>Conf.</th>
                </tr></thead>
                <tbody>
                  ${filtered.slice(0, st.limit).map(r => {
                    const rf = r._rf;
                    const rfTag = rf && (rf.level === 'CRITICAL' || rf.level === 'ELEVATED') ? ` <span class="bc-pill ${rf.level === 'CRITICAL' ? 'neg' : 'warn'}" title="${BC.esc(rf.flags.map(f => f.label).join(' · '))}" style="font-size:9px;padding:0 4px">${BC.esc(rf.level === 'CRITICAL' ? 'CRIT' : 'ELEV')}</span>` : '';
                    const baseTag = r.lowBase ? ' <span class="bc-pill warn" title="Low prior-year revenue or PAT base — verify scale" style="font-size:8.5px;padding:0 3px">BASE</span>' : '';
                    return `<tr data-gpick="${BC.esc(r.symbol)}" class="${r.symbol === st.selected ? 'is-selected' : ''}" style="cursor:pointer">
                    <td>
                      <button type="button" class="bc-link-sym" data-gopen="${BC.esc(r.symbol)}" data-gdest="hub">${BC.esc(r.symbol)}</button>${rfTag}${baseTag}
                      <div class="muted" style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${BC.esc(r.name)}</div>
                    </td>
                    <td class="num"><strong class="${r.hardExclude ? 'bc-neg' : r.score >= 70 ? 'bc-pos' : ''}">${r.score !== null ? BC.fmt(r.score, 1) : '—'}</strong></td>
                    <td>${miniPillars(r.pillars)}</td>
                    <td class="num ${BC.clsSign(r.salesYoy)}">${r.salesYoy !== null ? BC.fmtSigned(r.salesYoy, 1, '%') : '—'}</td>
                    <td class="num ${r.isTurnaround ? 'bc-pos' : BC.clsSign(r.patYoy)}">${r.isTurnaround ? 'Turn' : r.patYoy !== null ? BC.fmtSigned(r.patYoy, 1, '%') : '—'}</td>
                    <td class="num">${r.roce !== null ? BC.fmt(r.roce, 1) + '%' : '—'}</td>
                    <td class="num">${r.pe !== null && r.pe > 0 ? BC.fmt(r.pe, 1) + '×' : '—'}</td>
                    <td class="num">${BC.formatDealBadge(r._dealSum, false) || '<span class="muted">—</span>'}</td>
                    <td><span class="bc-pill ${r.hardExclude ? 'neg' : r.availPillars >= 4 ? 'pos' : 'warn'}">${r.hardExclude ? 'Excl' : `${r.availPillars}/5`}</span></td>
                  </tr>`;
                  }).join('') || `<tr><td colspan="9" class="muted" style="text-align:center;padding:22px">${(st.preset === 'bulk' || st.bulkOnly) && !dealsState.loaded ? 'Loading disclosed bulk/block deals…' : 'No companies match the active filters.'}</td></tr>`}
                </tbody>
              </table>
            </div>
            ${filtered.length > st.limit ? `<div style="text-align:center;margin-top:10px"><button type="button" class="bc-btn sm" id="genMore">Show more (${filtered.length - st.limit} remaining)</button></div>` : ''}
          </div>
          ${renderDrawer(selectedRow, orderedSyms, snap.watchlist, brainCtx)}
        </div>`;
    }

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">All-NSE Fundamental &amp; Technical Screen · Educational Research Only</div>
          <h1>5-Pillar Equity Research Scanner</h1>
          <p class="bc-sub">Rule-based 5-pillar screening across ${allRows.length.toLocaleString('en-IN')} NSE companies using ${lmFn ? `quarterly XBRL (${BC.esc(lmFn.results_qe || '—')}, filed ${BC.esc(lmFn.latest_filed || '—')})` : 'latest fundamentals'} + ${BC.esc(mc.date || '—')} ratios baseline. <strong>Not SEBI-registered investment advice or a return forecast</strong> — every rank exposes low-base flags, missing data, risk exclusions, and invalidation triggers.</p>
        </div>
        <div class="bc-tabs">
          <button type="button" class="${st.tab === 'discover' ? 'active' : ''}" data-gtab="discover">Screener</button>
          <button type="button" class="${st.tab === 'screens' ? 'active' : ''}" data-gtab="screens">Saved Screens (${savedScreens.length})</button>
          <button type="button" class="${st.tab === 'snapshots' ? 'active' : ''}" data-gtab="snapshots">Snapshot Log (${snapshots.length})</button>
        </div>
      </div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Universe Scored</small><strong>${allRows.length.toLocaleString('en-IN')}</strong><span>NSE companies</span></div>
        <div class="bc-kpi"><small>Earnings Accel</small><strong class="bc-pos">${accelCount.toLocaleString('en-IN')}</strong><span>PAT ≥20% &amp; Sales ≥12%</span></div>
        <div class="bc-kpi"><small>Risk-Excluded</small><strong class="bc-neg">${exclCount.toLocaleString('en-IN')}</strong><span>Debt / pledge / loss / P/E</span></div>
        <div class="bc-kpi"><small>Price Tape Joined</small><strong>${tapeCount.toLocaleString('en-IN')}</strong><span>${snap.isDemo ? 'Sample tape — Sync EOD!' : 'Live synced EOD'}</span></div>
      </div>

      ${tapeCount < 50 ? `<div class="bc-note warn"><strong>Technical pillar partial (${tapeCount} symbols loaded):</strong> Click <strong>Sync</strong> in the header to load full NSE EOD bars and unlock the 5th (Technical) pillar across all liquid stocks. Until then, missing technicals remain blank and reduce Data Confidence honestly.</div>` : ''}

      ${body}
    </div>`;

    /* Wire handlers */
    host.querySelectorAll('[data-gtab]').forEach(b => b.onclick = () => { st.tab = b.dataset.gtab; render(host); });
    host.querySelectorAll('[data-gpre]').forEach(b => b.onclick = () => {
      const next = b.dataset.gpre;
      if (next === 'bulk' && st.preset !== 'bulk') { st.sortKey = 'bulk'; st.sortDir = -1; }
      else if (next !== 'bulk' && st.sortKey === 'bulk') { st.sortKey = 'score'; st.sortDir = -1; }
      st.preset = next;
      st.limit = 60;
      render(host);
    });
    host.querySelectorAll('[data-gpick]').forEach(tr => tr.onclick = e => {
      if (e.target.closest('button')) return;
      st.selected = tr.dataset.gpick;
      render(host);
    });
    host.querySelector('#genPrev')?.addEventListener('click', () => {
      const i = orderedSyms.indexOf(st.selected);
      if (i > 0) { st.selected = orderedSyms[i - 1]; render(host); }
    });
    host.querySelector('#genNext')?.addEventListener('click', () => {
      const i = orderedSyms.indexOf(st.selected);
      if (i >= 0 && i < orderedSyms.length - 1) { st.selected = orderedSyms[i + 1]; render(host); }
    });
    host.querySelectorAll('[data-gopen]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const dest = b.dataset.gdest || 'hub';
      BC.openStock(b.dataset.gopen, {
        list: orderedSyms.length ? orderedSyms : [b.dataset.gopen],
        label: `5-Pillar · ${PRESETS.find(p => p.id === st.preset)?.label || st.preset}`,
        originRoute: 'genesis',
        originTitle: '5-Pillar Scan',
        targetRoute: dest,
        forceChart: dest === 'scan',
      });
    });
    host.querySelectorAll('[data-gsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.gsort;
      if (st.sortKey === k) st.sortDir *= -1;
      else { st.sortKey = k; st.sortDir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    host.querySelector('#genMore')?.addEventListener('click', () => { st.limit += 60; render(host); });
    host.querySelector('#genCap')?.addEventListener('change', e => { st.cap = e.target.value; st.limit = 60; render(host); });
    host.querySelector('#genMinMcap')?.addEventListener('change', e => { st.minMcap = e.target.value; st.limit = 60; render(host); });
    host.querySelector('#genConf')?.addEventListener('change', e => { st.minConf = e.target.value; st.limit = 60; render(host); });
    host.querySelector('#genNoRisk')?.addEventListener('change', e => { st.excludeRisk = e.target.checked; st.limit = 60; render(host); });
    host.querySelector('#genBulkOnly')?.addEventListener('change', e => { st.bulkOnly = e.target.checked; st.limit = 60; render(host); });
    host.querySelector('#genReset')?.addEventListener('click', () => {
      st.preset = 'all'; st.cap = 'all'; st.minMcap = '500'; st.minConf = 'high';
      st.search = ''; st.minPatYoy = ''; st.maxPe = ''; st.maxDe = '';
      st.excludeRisk = false; st.bulkOnly = false; st.sortKey = 'score'; st.sortDir = -1; st.limit = 60;
      render(host);
    });
    host.querySelector('#genCmpTop3')?.addEventListener('click', () => {
      const top = filtered.slice(0, 3).map(r => r.symbol);
      if (top.length < 2) return;
      (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
        BC.getModule('compare')?.setSymbols?.(top);
        BC.toast(`Loaded ${top.join(', ')} into Compare`);
        window.BCHub?.open('compare');
      });
    });
    host.querySelector('#genWeightTog')?.addEventListener('click', () => { st.showWeights = !st.showWeights; render(host); });
    host.querySelectorAll('[data-gw]').forEach(rng => rng.onchange = () => {
      const next = { ...readWeights(), [rng.dataset.gw]: Number(rng.value) };
      BC.writeStore(WEIGHTS_KEY, next);
      render(host);
    });

    const wireDebounced = (id, key) => {
      const el = host.querySelector(id);
      if (!el) return;
      el.oninput = () => {
        st[key] = el.value;
        st.limit = 60;
        clearTimeout(el._t);
        el._t = setTimeout(() => {
          if (window.BCHub?.current() !== 'genesis') return;
          render(host);
          const n = host.querySelector(id);
          if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
        }, 180);
      };
    };
    wireDebounced('#genSearch', 'search');
    wireDebounced('#genMinPat', 'minPatYoy');
    wireDebounced('#genMaxPe', 'maxPe');
    wireDebounced('#genMaxDe', 'maxDe');

    host.querySelector('#genStar')?.addEventListener('click', () => {
      if (!selectedRow) return;
      const next = !BC.snapshot().watchlist.has(selectedRow.symbol);
      BC.addToWatchlist(selectedRow.symbol, next);
      BC.toast(next ? `${selectedRow.symbol} starred` : `${selectedRow.symbol} unstarred`);
      render(host);
    });
    host.querySelector('#genCmp')?.addEventListener('click', () => {
      if (!selectedRow) return;
      const sym = selectedRow.symbol;
      (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
        BC.getModule('compare')?.addSymbol?.(sym);
        BC.toast(`${sym} added to Compare`);
      });
    });
    host.querySelector('#genCsv')?.addEventListener('click', () => {
      const csv = BC.toCSV(
        ['Symbol', 'Name', 'Cap', 'Score', 'Growth', 'Quality', 'Valuation', 'Technical', 'Safety', 'Sales YoY %', 'PAT YoY %', 'ROCE %', 'ROE %', 'P/E', 'P/B', 'D/E', 'Pledge %', 'Low Base', 'Bulk Net 30D Cr', 'Top Buyer', 'Latest Buy Date', 'Confidence', 'Excluded', 'Risk Flags'],
        filtered.slice(0, 500).map(r => [r.symbol, r.name, r.cap, r.score ?? '', r.pillars.growth ?? '', r.pillars.quality ?? '', r.pillars.valuation ?? '', r.pillars.technical ?? '', r.pillars.safety ?? '', r.salesYoy ?? '', r.patYoy ?? '', r.roce ?? '', r.roe ?? '', r.pe ?? '', r.pb ?? '', r.de ?? '', r.pledgePct ?? '', r.lowBase ? 'YES' : 'NO', finite(r._dealSum?.netCr) ? r._dealSum.netCr.toFixed(2) : '', r._dealSum?.topBuyer || '', r._dealSum?.latestBuyDate || '', r.confidence, r.hardExclude ? 'YES' : 'NO', r.riskFlags.join('; ')])
      );
      BC.downloadFile(`five-pillar-screen-${st.preset}-${new Date(Date.now() + 19800000).toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
      BC.toast('5-Pillar Scanner CSV exported');
    });

    const saveCurrentScreen = () => {
      const label = `${PRESETS.find(p => p.id === st.preset)?.label || st.preset}${st.cap !== 'all' ? ' · ' + st.cap : ''}`;
      const list = BC.readStore(SCREENS_KEY, []);
      list.push({ name: label, preset: st.preset, cap: st.cap, minMcap: st.minMcap, minConf: st.minConf, minPatYoy: st.minPatYoy, maxPe: st.maxPe, maxDe: st.maxDe, excludeRisk: st.excludeRisk, bulkOnly: st.bulkOnly, weights: readWeights(), savedAt: new Date().toISOString() });
      BC.writeStore(SCREENS_KEY, list);
      BC.toast('Screen saved locally');
      render(host);
    };
    host.querySelector('#genSaveScrTop')?.addEventListener('click', saveCurrentScreen);
    host.querySelector('#genSaveScr')?.addEventListener('click', saveCurrentScreen);
    host.querySelectorAll('[data-sload]').forEach(b => b.onclick = () => {
      const s = BC.readStore(SCREENS_KEY, [])[+b.dataset.sload];
      if (!s) return;
      st.preset = s.preset || 'all'; st.cap = s.cap || 'all'; st.minMcap = s.minMcap || '500'; st.minConf = s.minConf || 'high';
      st.minPatYoy = s.minPatYoy || ''; st.maxPe = s.maxPe || ''; st.maxDe = s.maxDe || '';
      st.excludeRisk = !!s.excludeRisk; st.bulkOnly = !!s.bulkOnly;
      if (s.weights) BC.writeStore(WEIGHTS_KEY, s.weights);
      st.tab = 'discover';
      render(host);
    });
    host.querySelectorAll('[data-sdel]').forEach(b => b.onclick = () => {
      const list = BC.readStore(SCREENS_KEY, []);
      list.splice(+b.dataset.sdel, 1);
      BC.writeStore(SCREENS_KEY, list);
      render(host);
    });

    host.querySelector('#genSaveSnap')?.addEventListener('click', () => {
      const date = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const list = BC.readStore(SNAPS_KEY, []);
      const items = filtered.slice(0, 20).map(r => ({ symbol: r.symbol, score: r.score, entryClose: r.close }));
      if (!items.length) { BC.toast('No matching rows to snapshot', 'warn'); return; }
      const existing = list.findIndex(x => x.date === date && x.preset === st.preset);
      const rec = { date, preset: st.preset, items };
      if (existing >= 0) list[existing] = rec; else list.push(rec);
      BC.writeStore(SNAPS_KEY, list);
      BC.toast(`Snapshot saved (${items.length} symbols for ${date})`);
      render(host);
    });
    host.querySelectorAll('[data-sndel]').forEach(b => b.onclick = () => {
      const list = BC.readStore(SNAPS_KEY, []);
      list.splice(+b.dataset.sndel, 1);
      BC.writeStore(SNAPS_KEY, list);
      render(host);
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('bc-live-deals', () => {
      const hv = document.getElementById('hubView');
      if (hv && window.BCHub?.current?.() === 'genesis') render(hv);
    });
    window.addEventListener('bc-extra-ready', () => {
      const hv = document.getElementById('hubView');
      if (hv && window.BCHub?.current?.() === 'genesis') render(hv);
    });
    window.addEventListener('bc-lab-brain-ready', () => {
      const hv = document.getElementById('hubView');
      if (hv && window.BCHub?.current?.() === 'genesis') render(hv);
    });
  }

  if (BC?.register) BC.register('genesis', { render, title: '5-Pillar Scanner' });

  return { DEFAULT_WEIGHTS, scoreCompany, computeComposite, buildUniverse };
});
