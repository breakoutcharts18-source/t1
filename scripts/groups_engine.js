/* Breakout Charts T1 — Stock Screener Groups, RRG, Stock Matrix & Breadth Attribution Engine
 * Ported from xang1234/stock-screener (Apache-2.0 License) into pure zero-dependency JS.
 * Supports Node unit tests (CommonJS) and browser runtime (window.BCGroups).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCGroups = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mean = arr => {
    let s = 0, n = 0;
    for (const v of arr) if (finite(v)) { s += v; n++; }
    return n ? s / n : NaN;
  };
  const median = arr => {
    const vals = arr.filter(finite).sort((a, b) => a - b);
    if (!vals.length) return NaN;
    const m = vals.length >> 1;
    return vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
  };
  const pstdev = arr => {
    const vals = arr.filter(finite);
    if (!vals.length) return NaN;
    const mu = mean(vals);
    let s = 0;
    for (const v of vals) s += (v - mu) * (v - mu);
    return Math.sqrt(s / vals.length);
  };

  /* ---------- Exact Color & Encoding Tables (from stock-screener) ---------- */
  const DAILY_COLORS = ['#b52d40', '#91404a', '#6b4854', '#444c5c', '#3e6255', '#327749', '#23783e'];
  const RS_SOLID_COLORS = {
    'down-strong': '#a83240',
    'down-soft': '#854349',
    'neutral': '#444c5c',
    'up-soft': '#326a50',
    'up-strong': '#23713e',
  };
  const QUADRANT_COLORS = {
    Leading: { dark: '#2ebd85', light: '#0c7d56' },
    Improving: { dark: '#7b93ff', light: '#3b5bdb' },
    Weakening: { dark: '#ffa726', light: '#b45309' },
    Lagging: { dark: '#f6465d', light: '#c92a37' },
    'Insufficient history': { dark: '#8b93a7', light: '#5f6b7f' },
  };
  const CAP_TIERS = [
    { id: 'large_mega', label: 'Large/Mega', hint: '≥ ₹50,000 cr', min: 50000, max: Infinity },
    { id: 'mid', label: 'Mid', hint: '₹15k–50k cr', min: 15000, max: 50000 },
    { id: 'small', label: 'Small', hint: '₹2.5k–15k cr', min: 2500, max: 15000 },
    { id: 'micro', label: 'Micro', hint: '₹500–2.5k cr', min: 500, max: 2500 },
    { id: 'nano', label: 'Nano', hint: '< ₹500 cr', min: 0.0001, max: 500 },
    { id: 'unknown', label: 'Unknown cap', hint: 'Unmapped', min: -Infinity, max: 0 },
  ];
  const HORIZONS = [
    { key: '1d', n: 1, w: null },
    { key: '1w', n: 5, w: null },
    { key: '1m', n: 21, w: 0.20 },
    { key: '3m', n: 63, w: 0.30 },
    { key: '6m', n: 126, w: 0.20 },
    { key: '9m', n: 189, w: 0.15 },
    { key: '12m', n: 252, w: 0.15 },
  ];

  function capTierFor(mcapCr) {
    if (!finite(mcapCr) || mcapCr <= 0) return 'unknown';
    if (mcapCr >= 50000) return 'large_mega';
    if (mcapCr >= 15000) return 'mid';
    if (mcapCr >= 2500) return 'small';
    if (mcapCr >= 500) return 'micro';
    return 'nano';
  }

  function rsTone(val) {
    if (!finite(val)) return 'neutral';
    const d = Number(val.toFixed(1));
    if (d >= 80) return 'up-strong';
    if (d >= 70) return 'up-soft';
    if (d <= 20) return 'down-strong';
    if (d <= 30) return 'down-soft';
    return 'neutral';
  }

  function rsCellStyle(val, dark = true) {
    const tone = rsTone(val);
    if (tone === 'up-strong') return dark ? 'background:rgba(46,189,133,0.42);color:#f0fdf9' : 'background:rgba(12,125,86,0.34);color:#063b29';
    if (tone === 'up-soft') return dark ? 'background:rgba(46,189,133,0.20);color:#d8f5ec' : 'background:rgba(12,125,86,0.16);color:#0b4f37';
    if (tone === 'down-strong') return dark ? 'background:rgba(246,70,93,0.34);color:#fff1f2' : 'background:rgba(201,42,55,0.28);color:#5c0d14';
    if (tone === 'down-soft') return dark ? 'background:rgba(246,70,93,0.20);color:#ffd6dc' : 'background:rgba(201,42,55,0.14);color:#751721';
    return '';
  }

  function matrixColor(val, metric = 'price_change_1d', dark = true) {
    if (!finite(val)) {
      return {
        bg: dark ? '#303540' : '#e8eaef',
        fg: dark ? '#cbd5e1' : '#334155',
        missing: true,
      };
    }
    if (metric === 'rs_rating') {
      const tone = rsTone(val);
      return { bg: RS_SOLID_COLORS[tone], fg: '#ffffff', missing: false };
    }
    const step = metric === 'price_change_1w' ? 2 : metric === 'price_change_1m' ? 4 : 1;
    const idx = Math.round(clamp(val / step, -3, 3)) + 3;
    return { bg: DAILY_COLORS[idx], fg: '#ffffff', missing: false };
  }

  function rankColor(rank, total = 197, dark = true) {
    if (!finite(rank) || rank <= 0) return dark ? '#8b93a7' : '#5f6b7f';
    const topCut = Math.max(3, Math.round(total * 0.10));
    const botCut = total - Math.max(3, Math.round(total * 0.10)) + 1;
    if (rank <= topCut) return dark ? '#2ebd85' : '#0c7d56';
    if (rank >= botCut) return dark ? '#f6465d' : '#c92a37';
    return dark ? '#ffa726' : '#b45309';
  }

  /* ---------- Taxonomy Loader & Resolver ---------- */
  let _taxonomy = null;
  let _taxLoading = false;

  function setTaxonomy(obj) {
    if (obj && obj.map && Array.isArray(obj.sectors) && Array.isArray(obj.groups)) {
      _taxonomy = obj;
    }
  }
  function getTaxonomy() { return _taxonomy; }

  function mergeCompanyMaster(tax, payload) {
    if (!tax || !tax.map || !Array.isArray(payload?.companies)) return tax;
    const merged = {
      ...tax,
      map: { ...tax.map },
      sectors: Array.isArray(tax.sectors) ? [...tax.sectors] : [],
      groups: Array.isArray(tax.groups) ? [...tax.groups] : [],
      subIndustries: Array.isArray(tax.subIndustries) ? [...tax.subIndustries] : [],
    };
    const sectorIndex = new Map(merged.sectors.map((value, index) => [value, index]));
    const groupIndex = new Map(merged.groups.map((value, index) => [value, index]));
    const subIndustryIndex = new Map(merged.subIndustries.map((value, index) => [value, index]));
    const rows = payload.companies.slice().sort((a, b) =>
      Number(b?.exchange === 'XNSE') - Number(a?.exchange === 'XNSE'));
    let added = 0;
    for (const row of rows) {
      const key = String(row?.symbol || '').trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
      if (!/^[A-Z0-9&_.-]{1,40}$/.test(key) || Object.prototype.hasOwnProperty.call(merged.map, key)) continue;
      const sector = String(row.sector || '').trim();
      const group = String(row.group || '').trim();
      const subIndustry = String(row.sub_industry || '').trim();
      const indexFor = (value, values, lookup) => {
        if (!value) return -1;
        if (!lookup.has(value)) {
          lookup.set(value, values.length);
          values.push(value);
        }
        return lookup.get(value);
      };
      merged.map[key] = [
        indexFor(sector, merged.sectors, sectorIndex),
        indexFor(group, merged.groups, groupIndex),
        indexFor(subIndustry, merged.subIndustries, subIndustryIndex),
        String(row.company_name || ''),
        String(row.isin || ''),
        String(row.exchange || 'XNSE'),
      ];
      added++;
    }
    merged.count = Object.keys(merged.map).length;
    merged.companyMaster = {
      source: payload.source || null,
      count: payload.count || payload.companies.length,
      added,
    };
    return merged;
  }

  function ensureTaxonomy() {
    if (_taxonomy || _taxLoading || typeof fetch !== 'function') return;
    _taxLoading = true;
    fetch('./data/india-taxonomy.json', { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(async d => {
        if (!d || !d.map) return;
        let companyMaster = null;
        try {
          const response = await fetch('./data/company-master.json', { cache: 'no-cache' });
          if (response.ok) {
            const payload = await response.json();
            if (payload?.schema === 't1-company-master-v1' && Array.isArray(payload.companies)) companyMaster = payload;
          }
        } catch {}
        _taxonomy = companyMaster ? mergeCompanyMaster(d, companyMaster) : d;
        if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bc-taxonomy-ready', { detail: {
            count: _taxonomy.count, sectors: _taxonomy.sectors.length, groups: _taxonomy.groups.length,
            companyMasterAdded: _taxonomy.companyMaster?.added || 0
          } }));
        }
      })
      .catch(() => {})
      .finally(() => { _taxLoading = false; });
  }

  function resolveTaxonomy(sym, metricRow, mcRow, taxOverride) {
    const tax = taxOverride || _taxonomy;
    const key = String(sym || '').trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
    if (tax?.map && Object.prototype.hasOwnProperty.call(tax.map, key)) {
      const rec = tax.map[key];
      const sector = rec[0] >= 0 ? tax.sectors[rec[0]] : 'Unknown sector';
      const group = rec[1] >= 0 ? tax.groups[rec[1]] : 'Unclassified Group';
      const subIndustry = rec[2] >= 0 ? tax.subIndustries[rec[2]] : '';
      return {
        sector: sector || 'Unknown sector',
        group: group || 'Unclassified Group',
        subIndustry,
        name: rec[3] || metricRow?.name || mcRow?.[0] || '',
        isin: rec[4] || '',
        exchange: rec[5] || 'XNSE',
        source: 'india-deep taxonomy',
        confidence: 1.0,
      };
    }
    const fallbackInd = (metricRow?.industry || '').trim();
    return {
      sector: fallbackInd || 'Unknown sector',
      group: fallbackInd || 'Unclassified Group',
      subIndustry: fallbackInd || '',
      name: metricRow?.name || mcRow?.[0] || '',
      isin: '',
      exchange: 'NSE',
      source: fallbackInd ? 'T1 symbol mapping' : 'Unclassified',
      confidence: fallbackInd ? 0.7 : 0,
    };
  }

  /* ---------- Balanced-Horizon Percentile RS (v2) ---------- */
  function percentileRatings(pairs) {
    // pairs: [{sym, val}] with finite vals -> Map<sym, int 1..99>
    const valid = pairs.filter(p => finite(p.val)).sort((a, b) => a.val - b.val);
    const out = new Map();
    const n = valid.length;
    if (!n) return out;
    if (n === 1) { out.set(valid[0].sym, 50); return out; }
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && valid[j + 1].val === valid[i].val) j++;
      const avgRank = ((i + 1) + (j + 1)) / 2;
      const rating = Math.trunc(1 + Math.floor(98 * (avgRank - 1) / (n - 1) + 0.5));
      for (let k = i; k <= j; k++) out.set(valid[k].sym, clamp(rating, 1, 99));
      i = j + 1;
    }
    return out;
  }

  function retAt(bars, n, shift = 0, asOfDate = '') {
    if (!Array.isArray(bars) || bars.length <= n + shift) return NaN;
    let end = bars.length - 1 - shift;
    if (asOfDate) {
      // Historical rankings must use the exact reference session. Never silently
      // substitute a stale prior close when a symbol missed that exchange session.
      let lo = 0, hi = bars.length - 1, found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const d = String(bars[mid]?.[0] || '');
        if (d === asOfDate) { found = mid; break; }
        if (d < asOfDate) lo = mid + 1; else hi = mid - 1;
      }
      if (found < 0) return NaN;
      end = found - shift;
    }
    if (end < n || end >= bars.length) return NaN;
    const c = bars[end]?.[4];
    const p = bars[end - n]?.[4];
    return finite(c) && finite(p) && p > 0 ? (c / p - 1) : NaN;
  }

  function computeBalancedRS(active, seriesBySym, shift = 0, asOfDate = '') {
    const syms = active.map(x => x.symbol);
    const rawByH = {};
    const benchByH = {};
    const ratingByH = {};
    for (const h of HORIZONS) {
      const vals = [];
      const map = new Map();
      for (const s of syms) {
        const r = retAt(seriesBySym?.[s], h.n, shift, asOfDate);
        if (finite(r)) { vals.push(r); map.set(s, r); }
      }
      const med = median(vals);
      rawByH[h.key] = map;
      benchByH[h.key] = finite(med) ? med : 0;
      const excessPairs = [];
      for (const [s, r] of map) excessPairs.push({ sym: s, val: r - benchByH[h.key] });
      ratingByH[h.key] = percentileRatings(excessPairs);
    }

    const compPairs = [];
    for (const s of syms) {
      let sum = 0, wSum = 0;
      for (const h of HORIZONS) {
        if (!h.w) continue;
        const r = ratingByH[h.key].get(s);
        if (finite(r)) { sum += r * h.w; wSum += h.w; }
      }
      // Require at least 45% weight coverage for composite; fall back cleanly on shorter histories
      if (wSum >= 0.45) compPairs.push({ sym: s, val: sum / wSum });
    }
    const overall = percentileRatings(compPairs);
    const result = new Map();
    for (const s of syms) {
      const o = overall.get(s);
      const r1 = rawByH['1d'].get(s);
      const r5 = rawByH['1w'].get(s);
      const r21 = rawByH['1m'].get(s);
      const r63 = rawByH['3m'].get(s);
      const r126 = rawByH['6m'].get(s);
      result.set(s, {
        rs: finite(o) ? o : NaN,
        rs1d: ratingByH['1d'].get(s) ?? NaN,
        rs1w: ratingByH['1w'].get(s) ?? NaN,
        rs1m: ratingByH['1m'].get(s) ?? NaN,
        rs3m: ratingByH['3m'].get(s) ?? NaN,
        rs6m: ratingByH['6m'].get(s) ?? NaN,
        rs9m: ratingByH['9m'].get(s) ?? NaN,
        rs12m: ratingByH['12m'].get(s) ?? NaN,
        r1: finite(r1) ? r1 * 100 : NaN,
        r5: finite(r5) ? r5 * 100 : NaN,
        r21: finite(r21) ? r21 * 100 : NaN,
        r63: finite(r63) ? r63 * 100 : NaN,
        r126: finite(r126) ? r126 * 100 : NaN,
      });
    }
    return { rsMap: result, benchByH };
  }

  /* ---------- Temporal Double Z-Score RRG (Exact stock-screener math) ---------- */
  function ema(values, span) {
    if (!values.length) return [];
    const alpha = 2 / (span + 1);
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) {
      out.push(alpha * values[i] + (1 - alpha) * out[i - 1]);
    }
    return out;
  }

  function centeredZScore(values, windowLen, scale = 5.0) {
    const out = [];
    for (let i = 0; i < values.length; i++) {
      const start = Math.max(0, i - windowLen + 1);
      const slice = values.slice(start, i + 1);
      const mu = mean(slice);
      const sd = pstdev(slice);
      const z = !finite(sd) || sd < 1e-6 ? 0 : (values[i] - mu) / sd;
      out.push(clamp(100 + scale * z, 80, 120));
    }
    return out;
  }

  function sundayWeekKey(dateStr) {
    const d = new Date(dateStr + 'T00:00:00Z');
    if (isNaN(d.getTime())) return dateStr;
    const shift = (d.getUTCDay()); // Sunday = 0
    d.setUTCDate(d.getUTCDate() - shift);
    return d.toISOString().slice(0, 10);
  }

  function bucketWeekly(series) {
    // series: [{date, val}] sorted asc -> keeps latest observation per UTC Sunday-origin week
    const byWeek = new Map();
    for (const pt of series) {
      if (!pt || !finite(pt.val) || !pt.date) continue;
      const wk = sundayWeekKey(pt.date);
      const prev = byWeek.get(wk);
      if (!prev || pt.date >= prev.obsDate) {
        byWeek.set(wk, { date: wk, obsDate: pt.date, val: pt.val });
      }
    }
    return [...byWeek.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  function classifyQuadrant(x, y) {
    if (!finite(x) || !finite(y)) return 'Insufficient history';
    if (x >= 100 && y >= 100) return 'Leading';
    if (x >= 100 && y < 100) return 'Weakening';
    if (x < 100 && y < 100) return 'Lagging';
    return 'Improving';
  }

  function computeGroupRRGSeries(dailySeries, tailWeeks = 8, minWeeks = 12) {
    const weekly = bucketWeekly(dailySeries);
    if (weekly.length < minWeeks) return null;
    const vals = weekly.map(w => w.val);
    const smooth = ema(vals, 5);
    const rsRatio = centeredZScore(smooth, 26, 5.0);
    const roc = [];
    for (let i = 4; i < rsRatio.length; i++) roc.push(rsRatio[i] - rsRatio[i - 4]);
    if (!roc.length) return null;
    const rocSmooth = ema(roc, 3);
    const rsMom = centeredZScore(rocSmooth, 13, 5.0);
    const pts = [];
    for (let j = 0; j < rsMom.length; j++) {
      const i = 4 + j;
      pts.push({
        date: weekly[i].obsDate || weekly[i].date,
        week: weekly[i].date,
        x: Math.round(rsRatio[i] * 10000) / 10000,
        y: Math.round(rsMom[j] * 10000) / 10000,
      });
    }
    const tail = pts.slice(-tailWeeks);
    const cur = tail[tail.length - 1];
    return {
      current: cur,
      tail,
      quadrant: classifyQuadrant(cur.x, cur.y),
      isProvisional: weekly.length < 30,
      weeksAvailable: weekly.length,
    };
  }

  /* ---------- Stage Classification (Weinstein proxy from daily bars) ---------- */
  function deriveStage(m, bars) {
    if (!m || !finite(m.close)) return null;
    const s50 = m.s50, s200 = m.s200;
    if (!finite(s50) || !finite(s200)) return null;
    let s50Prev = NaN;
    if (Array.isArray(bars) && bars.length >= 65) {
      let sum = 0, ok = true;
      for (let i = bars.length - 65; i < bars.length - 15; i++) { const c = bars[i]?.[4]; if (!finite(c)) { ok = false; break; } sum += c; }
      if (ok) s50Prev = sum / 50;
    }
    const slope = finite(s50Prev) ? (s50 - s50Prev) : 0;
    if (m.close > s50 && s50 > s200 && slope >= 0) return 2; // Advancing
    if (m.close < s50 && s50 < s200 && slope <= 0) return 4; // Declining
    if (m.close >= s200 && m.close <= s50) return 3; // Topping / Consolidation
    return 1; // Basing
  }

  /* ---------- Complete Group Rankings, Movers, History & RRG Builder ---------- */
  function computeFullGroups(active, seriesBySym, mcData, taxOverride, opts = {}) {
    const minMembers = opts.minMembers || 3;
    const tailWeeks = opts.tailWeeks || 8;
    const universeByDate = opts.universeByDate instanceof Map ? opts.universeByDate : null;
    const list = (active || []).filter(x => x && !x.excluded && finite(x.close) && x.close > 0);
    if (!list.length) {
      return { groups: [], sectors: [], movers: {}, rrgGroups: [], rrgSectors: [], rsMap: new Map(), benchByH: {}, historyDates: [], latest: '', matrix: null, breadthAttr: null, historicalUniverse: { availableSessions: 0, sampledSessions: 0 } };
    }

    const { rsMap, benchByH } = computeBalancedRS(list, seriesBySym, 0);
    const latest = list.reduce((d, x) => (x.date && x.date > d ? x.date : d), '');

    // Assign taxonomy & enrich member records
    const byGroup = new Map();
    const bySector = new Map();
    const stockRecords = [];
    for (const x of list) {
      const mcRow = mcData?.m?.[x.symbol] || null;
      const tax = resolveTaxonomy(x.symbol, x, mcRow, taxOverride);
      const rse = rsMap.get(x.symbol) || {};
      const mcapCr = mcRow && finite(mcRow[1]) ? mcRow[1] : NaN;
      const bars = seriesBySym?.[x.symbol] || [];
      const rsUse = finite(rse.rs) ? rse.rs : (finite(x.rs) ? x.rs : NaN);
      const r1 = finite(x.change) ? x.change : rse.r1;
      const r5 = rse.r5;
      const r21 = finite(x.ret21) ? x.ret21 : rse.r21;
      const r63 = finite(x.ret63) ? x.ret63 : rse.r63;
      const r126 = rse.r126;
      const rec = {
        symbol: x.symbol,
        name: tax.name,
        sector: tax.sector,
        group: tax.group,
        subIndustry: tax.subIndustry,
        source: tax.source,
        confidence: tax.confidence,
        exchange: tax.exchange,
        close: x.close,
        mcapCr,
        capTier: capTierFor(mcapCr),
        rs: rsUse,
        rs1d: rse.rs1d,
        rs1w: rse.rs1w,
        rs1m: rse.rs1m,
        rs3m: rse.rs3m,
        rs6m: rse.rs6m,
        r1, r5, r21, r63, r126,
        rvol: x.rvol,
        near: x.near,
        adr: x.adr,
        s20: x.s20, s50: x.s50, s200: x.s200,
        stage: deriveStage(x, bars),
        triggered: !!x.triggered,
        ready: !!x.ready,
        vcp: !!x.vcp,
        failed: !!x.failed,
        bars,
      };
      stockRecords.push(rec);
      if (!byGroup.has(tax.group)) byGroup.set(tax.group, []);
      byGroup.get(tax.group).push(rec);
      if (!bySector.has(tax.sector)) bySector.set(tax.sector, []);
      bySector.get(tax.sector).push(rec);
    }

    // Aggregate a bucket (group or sector)
    const aggregateBucket = (name, members, minReq) => {
      if (members.length < minReq) return null;
      const rsVals = members.map(m => m.rs).filter(finite);
      const avgRs = mean(rsVals);
      const medRs = median(rsVals);
      const disp = pstdev(rsVals);
      let wNum = 0, wDen = 0;
      for (const m of members) {
        if (finite(m.rs) && finite(m.mcapCr) && m.mcapCr > 0) {
          wNum += m.rs * m.mcapCr; wDen += m.mcapCr;
        }
      }
      const wtdRs = wDen > 0 ? wNum / wDen : NaN;
      const above80 = rsVals.filter(v => v >= 80).length;
      const pctAbove80 = rsVals.length ? (above80 / rsVals.length) * 100 : NaN;
      const sortedTop = [...members].sort((a, b) =>
        ((finite(b.rs) ? b.rs : -1) - (finite(a.rs) ? a.rs : -1)) ||
        ((finite(b.rs1m) ? b.rs1m : -1) - (finite(a.rs1m) ? a.rs1m : -1)) ||
        ((finite(b.mcapCr) ? b.mcapCr : 0) - (finite(a.mcapCr) ? a.mcapCr : 0)) ||
        a.symbol.localeCompare(b.symbol)
      );
      const top = sortedTop[0];
      const sectorVotes = new Map();
      for (const m of members) sectorVotes.set(m.sector, (sectorVotes.get(m.sector) || 0) + 1);
      const dominantSector = [...sectorVotes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
      return {
        name,
        sector: dominantSector,
        numStocks: members.length,
        avgRs,
        rs1d: mean(members.map(m => m.rs1d)),
        rs1w: mean(members.map(m => m.rs1w)),
        rs1m: mean(members.map(m => m.rs1m)),
        rs3m: mean(members.map(m => m.rs3m)),
        rs6m: mean(members.map(m => m.rs6m)),
        medRs,
        wtdRs,
        disp,
        above80,
        pctAbove80,
        r1: median(members.map(m => m.r1)),
        r5: median(members.map(m => m.r5)),
        r21: median(members.map(m => m.r21)),
        r63: median(members.map(m => m.r63)),
        r126: median(members.map(m => m.r126)),
        adv: members.filter(m => finite(m.r1) && m.r1 > 0).length,
        dec: members.filter(m => finite(m.r1) && m.r1 < 0).length,
        above50: members.filter(m => finite(m.s50) && m.close > m.s50).length / members.length * 100,
        topSymbol: top?.symbol || '',
        topName: top?.name || '',
        topRs: finite(top?.rs) ? top.rs : NaN,
        members: sortedTop,
      };
    };

    const groups = [];
    for (const [name, ms] of byGroup) {
      const agg = aggregateBucket(name, ms, minMembers);
      if (agg) groups.push(agg);
    }
    const sectors = [];
    for (const [name, ms] of bySector) {
      const agg = aggregateBucket(name, ms, Math.min(2, minMembers));
      if (agg) sectors.push(agg);
    }

    const assignRanks = arr => {
      const useRs = arr.some(g => finite(g.avgRs));
      arr.sort((a, b) => {
        const va = useRs ? (finite(a.avgRs) ? a.avgRs : -1e9) : (finite(a.r21) ? a.r21 : -1e9);
        const vb = useRs ? (finite(b.avgRs) ? b.avgRs : -1e9) : (finite(b.r21) ? b.r21 : -1e9);
        return (vb - va) || a.name.localeCompare(b.name);
      });
      arr.forEach((g, i) => { g.rank = i + 1; });
    };
    assignRanks(groups);
    assignRanks(sectors);

    // Reconstruct point-in-time historical weekly/session group RS & rank series (fast sampling)
    const maxLen = list.reduce((mx, x) => Math.max(mx, (seriesBySym?.[x.symbol] || []).length), 0);
    const refBars = list.map(x => seriesBySym?.[x.symbol] || []).sort((a, b) => b.length - a.length)[0] || [];
    const sampleShifts = [];
    // Sample every 5 trading sessions up to ~190 sessions back (~38 weeks) + key mover shifts
    const maxShift = Math.max(0, maxLen - 25);
    const stepSet = new Set([0, 5, 21, 63, 126]);
    for (let s = 0; s <= Math.min(maxShift, 200); s += 5) stepSet.add(s);
    for (const s of [...stepSet].sort((a, b) => b - a)) {
      if (s <= maxShift) sampleShifts.push(s);
    }

    const grpHistMap = new Map(groups.map(g => [g.name, []]));
    const secHistMap = new Map(sectors.map(s => [s.name, []]));
    const rankAtShift = new Map();
    const sectorRankAtShift = new Map();
    let historicalUniverseSessions = 0;

    // Fast historical composite strength score per shift using available 21/63/126d returns
    // When a dated archive exists, only symbols present in that exchange-session universe
    // participate. Earlier sessions explicitly fall back to the current available universe.
    for (const sh of sampleShifts) {
      const dt = refBars[refBars.length - 1 - sh]?.[0] || '';
      if (!dt) continue;
      // Reuse the same seven-horizon balanced RS calculation as the current
      // snapshot. Historical points are anchored to an exact exchange session;
      // a missing symbol bar is excluded instead of shifting its calendar.
      const archivedUniverse = universeByDate?.get(dt);
      const historicalStocks = archivedUniverse
        ? stockRecords.filter(s => archivedUniverse.has(s.symbol))
        : stockRecords;
      if (archivedUniverse) historicalUniverseSessions++;
      const { rsMap: histRs } = computeBalancedRS(historicalStocks, seriesBySym, 0, dt);
      const grpScores = [];
      for (const g of groups) {
        const vals = g.members.map(m => histRs.get(m.symbol)?.rs).filter(finite);
        if (vals.length >= minMembers) {
          const avg = mean(vals);
          grpScores.push({ name: g.name, avg, n: vals.length });
        }
      }
      grpScores.sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
      const rMap = new Map();
      grpScores.forEach((gs, i) => {
        const rk = i + 1;
        rMap.set(gs.name, { rank: rk, avg: gs.avg, n: gs.n, date: dt });
        grpHistMap.get(gs.name)?.push({ date: dt, val: gs.avg, rank: rk, numStocks: gs.n });
      });
      rankAtShift.set(sh, rMap);

      // Sector roll-up weighted by numStocks / constituent RS
      const secScores = [];
      for (const sObj of sectors) {
        const vals = sObj.members.map(m => histRs.get(m.symbol)?.rs).filter(finite);
        if (vals.length >= Math.min(2, minMembers)) {
          secScores.push({ name: sObj.name, avg: mean(vals), n: vals.length });
        }
      }
      secScores.sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
      const secRankMap = new Map();
      secScores.forEach((ss, i) => {
        const rank = i + 1;
        secRankMap.set(ss.name, { rank, avg: ss.avg, n: ss.n, date: dt });
        secHistMap.get(ss.name)?.push({ date: dt, val: ss.avg, rank, numStocks: ss.n });
      });
      sectorRankAtShift.set(sh, secRankMap);
    }

    // Attach rank changes (1W=5, 1M=21, 3M=63, 6M=126) & history (newest first for modal)
    const moveDefs = [['1w', 5], ['1m', 21], ['3m', 63], ['6m', 126]];
    for (const g of groups) {
      g.history = (grpHistMap.get(g.name) || []).slice().reverse();
      g.rankChanges = {};
      for (const [label, sh] of moveDefs) {
        const old = rankAtShift.get(sh)?.get(g.name)?.rank;
        const delta = finite(old) ? old - g.rank : null;
        g.rankChanges[label] = delta;
        g['rank_change_' + label] = delta;
      }
    }
    for (const sObj of sectors) {
      sObj.history = (secHistMap.get(sObj.name) || []).slice().reverse();
      sObj.rankChanges = {};
      for (const [label, sh] of moveDefs) {
        const old = sectorRankAtShift.get(sh)?.get(sObj.name)?.rank;
        const delta = finite(old) ? old - sObj.rank : null;
        sObj.rankChanges[label] = delta;
        sObj['rank_change_' + label] = delta;
      }
    }

    // Build movers (strictly split by sign)
    const movers = {};
    for (const [label] of moveDefs) {
      const k = 'rank_change_' + label;
      const gainers = groups.filter(g => finite(g[k]) && g[k] > 0).sort((a, b) => b[k] - a[k] || a.rank - b.rank).slice(0, 10);
      const losers = groups.filter(g => finite(g[k]) && g[k] < 0).sort((a, b) => a[k] - b[k] || a.rank - b.rank).slice(0, 10);
      movers[label] = { gainers, losers };
    }

    // Build Temporal Double Z-Score RRG payloads
    const buildRrg = (arr, histMap) => {
      const out = [];
      for (const g of arr) {
        const series = histMap.get(g.name) || [];
        const rrg = computeGroupRRGSeries(series, tailWeeks, 12);
        if (rrg) {
          out.push({
            name: g.name,
            rank: g.rank,
            numStocks: g.numStocks,
            avgRs: g.avgRs,
            sector: g.sector,
            ...rrg,
          });
        }
      }
      return out;
    };
    const rrgGroups = buildRrg(groups, grpHistMap);
    const rrgSectors = buildRrg(sectors, secHistMap);

    // Coverage stats & Matrix payload
    const missing = {
      sector: stockRecords.filter(s => s.sector === 'Unknown sector').length,
      group: stockRecords.filter(s => s.group === 'Unclassified Group').length,
      cap: stockRecords.filter(s => s.capTier === 'unknown').length,
      d1: stockRecords.filter(s => !finite(s.r1)).length,
      w1: stockRecords.filter(s => !finite(s.r5)).length,
      m1: stockRecords.filter(s => !finite(s.r21)).length,
      rs: stockRecords.filter(s => !finite(s.rs)).length,
    };
    const mappedCount = stockRecords.length - missing.group;
    const matrix = {
      asOfDate: latest,
      stockCount: stockRecords.length,
      mappedCount,
      coveragePct: stockRecords.length ? Math.round((mappedCount / stockRecords.length) * 100) : 0,
      missing,
      tiers: CAP_TIERS,
      stocks: stockRecords,
    };

    const breadthAttr = computeBreadthAttribution(stockRecords, refBars);

    return {
      groups,
      sectors,
      movers,
      rrgGroups,
      rrgSectors,
      rsMap,
      benchByH,
      latest,
      matrix,
      breadthAttr,
      historicalUniverse: {
        availableSessions: historicalUniverseSessions,
        sampledSessions: sampleShifts.length,
        firstArchivedDate: universeByDate?.size ? [...universeByDate.keys()].sort()[0] : null,
        latestArchivedDate: universeByDate?.size ? [...universeByDate.keys()].sort().at(-1) : null,
        method: 'Archived daily radar membership where available; current-universe fallback before archive coverage begins. Delisted price histories remain unavailable.',
      },
    };
  }

  /* ---------- Breadth ±4% Group Attribution ---------- */
  function computeBreadthAttribution(stockRecords, refBars) {
    const idxBySym = new Map();
    for (const s of stockRecords) {
      const m = new Map();
      if (Array.isArray(s.bars)) for (let i = 0; i < s.bars.length; i++) { const d = s.bars[i]?.[0]; if (d) m.set(d, i); }
      idxBySym.set(s.symbol, m);
    }
    const sessions = [];
    const maxHist = Math.min(10, Math.max(0, (refBars?.length || 0) - 2));
    for (let sh = 0; sh < maxHist; sh++) {
      const date = refBars[refBars.length - 1 - sh]?.[0] || '';
      if (!date) continue;
      const gMap = new Map();
      let totalUp = 0, totalDown = 0;
      for (const s of stockRecords) {
        const bars = s.bars;
        const idx = idxBySym.get(s.symbol)?.get(date);
        if (!Array.isArray(bars) || idx === undefined || idx < 1) continue;
        const c = bars[idx]?.[4];
        const p = bars[idx - 1]?.[4];
        if (!finite(c) || !finite(p) || p <= 0) continue;
        const pct = (c / p - 1) * 100;
        if (Math.abs(pct) < 4) continue;
        const gName = s.group === 'Unclassified Group' ? 'No Group' : s.group;
        if (!gMap.has(gName)) gMap.set(gName, { group: gName, up: [], down: [] });
        const bucket = gMap.get(gName);
        if (pct >= 4) { bucket.up.push({ symbol: s.symbol, name: s.name, pct, close: c }); totalUp++; }
        else { bucket.down.push({ symbol: s.symbol, name: s.name, pct, close: c }); totalDown++; }
      }
      const rows = [...gMap.values()].map(b => {
        b.up.sort((a, z) => z.pct - a.pct);
        b.down.sort((a, z) => a.pct - z.pct);
        return {
          group: b.group,
          upCount: b.up.length,
          downCount: b.down.length,
          net: b.up.length - b.down.length,
          total: b.up.length + b.down.length,
          up: b.up,
          down: b.down,
        };
      }).sort((a, b) => (a.group === 'No Group' ? 1 : b.group === 'No Group' ? -1 : b.total - a.total || Math.abs(b.net) - Math.abs(a.net)));
      sessions.push({ date, totalUp, totalDown, groupCount: rows.length, rows });
    }
    return sessions;
  }

  /* ---------- Matrix Model Grouping ---------- */
  function buildMatrixModel(stocks, filters = {}) {
    const q = String(filters.search || '').trim().toLowerCase();
    const secFilter = filters.sector || '';
    const grpFilter = filters.group || '';
    const tierSet = new Set(filters.tiers || CAP_TIERS.map(t => t.id));

    const matched = stocks.filter(s => {
      if (secFilter && s.sector !== secFilter) return false;
      if (grpFilter && s.group !== grpFilter) return false;
      if (!tierSet.has(s.capTier)) return false;
      if (q && !(s.symbol + ' ' + s.name + ' ' + s.sector + ' ' + s.group).toLowerCase().includes(q)) return false;
      return true;
    });

    const secMap = new Map();
    for (const s of matched) {
      if (!secMap.has(s.sector)) secMap.set(s.sector, new Map());
      const gMap = secMap.get(s.sector);
      if (!gMap.has(s.group)) gMap.set(s.group, []);
      gMap.get(s.group).push(s);
    }

    const sortNullLast = (a, b, sentinel) => {
      const aNull = a === sentinel, bNull = b === sentinel;
      if (aNull !== bNull) return aNull ? 1 : -1;
      return a.localeCompare(b);
    };

    const gridRows = [];
    const sectors = [...secMap.keys()].sort((a, b) => sortNullLast(a, b, 'Unknown sector'));
    for (const sec of sectors) {
      const gMap = secMap.get(sec);
      const grps = [...gMap.keys()].sort((a, b) => sortNullLast(a, b, 'Unclassified Group'));
      let secCount = 0;
      const indRows = [];
      for (const grp of grps) {
        const ms = gMap.get(grp).sort((a, b) => ((finite(b.mcapCr) ? b.mcapCr : 0) - (finite(a.mcapCr) ? a.mcapCr : 0)) || a.symbol.localeCompare(b.symbol));
        secCount += ms.length;
        const byTier = {};
        for (const t of CAP_TIERS) byTier[t.id] = [];
        for (const m of ms) byTier[m.capTier].push(m);
        indRows.push({ type: 'group', sector: sec, group: grp, count: ms.length, stocks: ms, byTier });
      }
      gridRows.push({ type: 'sector', sector: sec, count: secCount });
      gridRows.push(...indRows);
    }

    const clustersByTier = {};
    for (const t of CAP_TIERS) {
      if (!tierSet.has(t.id)) { clustersByTier[t.id] = []; continue; }
      const cols = [];
      let lastSec = '';
      for (const r of gridRows) {
        if (r.type !== 'group') continue;
        const ts = r.byTier[t.id];
        if (!ts || !ts.length) continue;
        if (r.sector !== lastSec) {
          cols.push({ type: 'sector', sector: r.sector });
          lastSec = r.sector;
        }
        cols.push({ type: 'cluster', sector: r.sector, group: r.group, stocks: ts });
      }
      clustersByTier[t.id] = cols;
    }

    return { matched, gridRows, clustersByTier };
  }

  /* ---------- Pure-JS Circle Packing (d3-hierarchy pack equivalent) ---------- */
  function packCircles(stocks, metric = 'price_change_1d', limit = 64, padding = 0.7) {
    const preview = stocks.slice(0, limit);
    if (!preview.length) return [];
    const largest = Math.max(1, ...preview.map(s => (finite(s.mcapCr) && s.mcapCr > 0 ? s.mcapCr : 0)));
    const getVal = s => {
      if (metric === 'price_change_1w') return s.r5;
      if (metric === 'price_change_1m') return s.r21;
      if (metric === 'rs_rating') return s.rs;
      return s.r1;
    };
    const neutralPos = metric === 'rs_rating' ? 50 : 0;

    // Sort: green center -> neutral middle -> red perimeter, then cap desc, symbol asc
    const nodes = preview.map(s => {
      const capW = finite(s.mcapCr) && s.mcapCr > 0 ? Math.max(s.mcapCr / largest, 0.01) : 0.01;
      const cv = getVal(s);
      return {
        stock: s,
        value: capW,
        colorVal: finite(cv) ? cv : neutralPos,
        rawVal: cv,
        r: Math.sqrt(capW),
        x: 0,
        y: 0,
      };
    }).sort((a, b) => (b.colorVal - a.colorVal) || (b.value - a.value) || a.stock.symbol.localeCompare(b.stock.symbol));

    // Scale radii with tiny spacing so first circles touch cleanly at origin
    const placed = [];
    const gap = 0.03;
    if (nodes.length === 1) {
      return [{ ...nodes[0], x: 50, y: 50, r: Math.max(12, 46 - padding) }];
    }
    const overlap = (cx, cy, cr) => {
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        const minD = cr + p.r + gap;
        const dx = cx - p.x, dy = cy - p.y;
        if (dx * dx + dy * dy < (minD - 1e-6) * (minD - 1e-6)) return true;
      }
      return false;
    };

    nodes[0].x = 0; nodes[0].y = 0; placed.push(nodes[0]);
    if (nodes.length > 1) {
      nodes[1].x = nodes[0].r + nodes[1].r + gap;
      nodes[1].y = 0;
      placed.push(nodes[1]);
    }
    for (let i = 2; i < nodes.length; i++) {
      const c = nodes[i];
      let bestX = 0, bestY = 0, bestD2 = Infinity;
      // Check tangent positions against every recent placed circle pair (fast spiral pack)
      const cap = Math.min(placed.length, 24);
      const start = Math.max(0, placed.length - cap);
      for (let aIdx = start; aIdx < placed.length; aIdx++) {
        const a = placed[aIdx];
        const ra = a.r + c.r + gap;
        for (let step = 0; step < 18; step++) {
          const ang = (step / 18) * Math.PI * 2 + (i * 0.618);
          const tx = a.x + Math.cos(ang) * ra;
          const ty = a.y + Math.sin(ang) * ra;
          const d2 = tx * tx + ty * ty;
          if (d2 >= bestD2) continue;
          if (!overlap(tx, ty, c.r)) {
            bestD2 = d2; bestX = tx; bestY = ty;
          }
        }
      }
      if (!finite(bestD2)) {
        // Guaranteed fallback on bounding ring
        let maxR = 0;
        for (const p of placed) maxR = Math.max(maxR, Math.hypot(p.x, p.y) + p.r);
        bestX = maxR + c.r + gap; bestY = 0;
      }
      c.x = bestX; c.y = bestY;
      placed.push(c);
    }

    // Fit tightly into [0..100, 0..100] square
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of placed) {
      minX = Math.min(minX, p.x - p.r);
      maxX = Math.max(maxX, p.x + p.r);
      minY = Math.min(minY, p.y - p.r);
      maxY = Math.max(maxY, p.y + p.r);
    }
    const span = Math.max(maxX - minX, maxY - minY, 1e-6);
    const scale = (100 - padding * 4) / span;
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    return placed.map(p => ({
      stock: p.stock,
      rawVal: p.rawVal,
      x: 50 + (p.x - midX) * scale,
      y: 50 + (p.y - midY) * scale,
      r: Math.max(1.2, p.r * scale - padding * 0.35),
    }));
  }

  /* ---------- Catmull-Rom Spline & Midpoint Arrowhead (RRG) ---------- */
  function catmullRomSegments(pts) {
    if (!pts || pts.length < 2) return [];
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
      const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      segs.push({ p1, c1, c2, p2 });
    }
    return segs;
  }

  function splinePathD(segs) {
    if (!segs.length) return '';
    let d = `M ${segs[0].p1.x.toFixed(1)} ${segs[0].p1.y.toFixed(1)}`;
    for (const s of segs) {
      d += ` C ${s.c1.x.toFixed(1)} ${s.c1.y.toFixed(1)}, ${s.c2.x.toFixed(1)} ${s.c2.y.toFixed(1)}, ${s.p2.x.toFixed(1)} ${s.p2.y.toFixed(1)}`;
    }
    return d;
  }

  function segmentMidpointArrow(s) {
    // Cubic Bezier evaluation and derivative at t=0.5
    const t = 0.5, u = 0.5;
    const x = u*u*u*s.p1.x + 3*u*u*t*s.c1.x + 3*u*t*t*s.c2.x + t*t*t*s.p2.x;
    const y = u*u*u*s.p1.y + 3*u*u*t*s.c1.y + 3*u*t*t*s.c2.y + t*t*t*s.p2.y;
    const dx = 3*u*u*(s.c1.x - s.p1.x) + 6*u*t*(s.c2.x - s.c1.x) + 3*t*t*(s.p2.x - s.c2.x);
    const dy = 3*u*u*(s.c1.y - s.p1.y) + 6*u*t*(s.c2.y - s.c1.y) + 3*t*t*(s.p2.y - s.c2.y);
    if (Math.hypot(dx, dy) < 2) return null;
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { x, y, deg };
  }

  function layoutRrgLabels(heads, bounds) {
    const boxes = [];
    const placed = [];
    for (const h of heads) {
      if (h.cx < bounds.l || h.cx > bounds.r || h.cy < bounds.t || h.cy > bounds.b) continue;
      const text = h.name.length > 22 ? h.name.slice(0, 21) + '…' : h.name;
      const w = Math.max(24, text.length * 5.8);
      const height = 12;
      const candidates = [
        { x: h.cx + 7, y: h.cy - 7, anchor: 'start', left: h.cx + 7, right: h.cx + 7 + w },
        { x: h.cx + 7, y: h.cy + 14, anchor: 'start', left: h.cx + 7, right: h.cx + 7 + w },
        { x: h.cx - 7, y: h.cy - 7, anchor: 'end', left: h.cx - 7 - w, right: h.cx - 7 },
        { x: h.cx - 7, y: h.cy + 14, anchor: 'end', left: h.cx - 7 - w, right: h.cx - 7 },
        { x: h.cx + 7, y: h.cy - 20, anchor: 'start', left: h.cx + 7, right: h.cx + 7 + w },
        { x: h.cx + 7, y: h.cy + 27, anchor: 'start', left: h.cx + 7, right: h.cx + 7 + w },
      ];
      for (const c of candidates) {
        const top = c.y - height + 2, bottom = c.y + 2;
        if (c.left < bounds.l + 2 || c.right > bounds.r - 2 || top < bounds.t + 16 || bottom > bounds.b - 14) continue;
        if (!boxes.some(b => c.left < b.right + 3 && c.right + 3 > b.left && top < b.bottom + 2 && bottom + 2 > b.top)) {
          boxes.push({ left: c.left, right: c.right, top, bottom });
          placed.push({ ...h, text, lx: c.x, ly: c.y, anchor: c.anchor });
          break;
        }
      }
    }
    return placed;
  }

  /* ---------- Sorting helper (nulls always last) ---------- */
  function sortGroupRows(rows, orderBy = 'rank', order = 'asc', priorRankMode = false) {
    const dir = order === 'desc' ? -1 : 1;
    const valOf = (r, key) => {
      if (priorRankMode && key.startsWith('rank_change_')) {
        const ch = r[key];
        return finite(ch) && finite(r.rank) ? r.rank + ch : null;
      }
      return r[key];
    };
    return [...rows].sort((a, b) => {
      const va = valOf(a, orderBy), vb = valOf(b, orderBy);
      const aMissing = va == null || va === '' || (typeof va === 'number' && !finite(va));
      const bMissing = vb == null || vb === '' || (typeof vb === 'number' && !finite(vb));
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      if (!aMissing && !bMissing) {
        let cmp = 0;
        if (typeof va === 'string' || typeof vb === 'string') {
          cmp = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        } else {
          cmp = Number(va) - Number(vb);
        }
        if (cmp !== 0) return cmp * dir;
      }
      return ((a.rank ?? 9999) - (b.rank ?? 9999)) || String(a.name || '').localeCompare(String(b.name || ''));
    });
  }

  /* ---------- Sparklines (Price 30d Area + RS 30d Bar Chart) ---------- */
  function priceSparklineSVG(bars, width = 80, height = 22) {
    if (!Array.isArray(bars) || bars.length < 3) return '';
    const slice = bars.slice(-30).map(b => (typeof b === 'number' ? b : b?.[4])).filter(finite);
    if (slice.length < 3) return '';
    const lo = Math.min(...slice), hi = Math.max(...slice);
    const pad = (hi - lo) * 0.05 || 1;
    const min = lo - pad, max = hi + pad, span = max - min || 1;
    const pts = slice.map((v, i) => [
      ((i / (slice.length - 1)) * width).toFixed(1),
      (height - ((v - min) / span) * (height - 2) - 1).toFixed(1),
    ]);
    if (!(slice[0] > 0)) return '';
    const pct = ((slice[slice.length - 1] / slice[0]) - 1) * 100;
    const col = pct > 0.2 ? 'var(--bc-pos)' : pct < -0.2 ? 'var(--bc-neg)' : 'var(--bc-muted)';
    const line = pts.map(p => p.join(',')).join(' ');
    const area = `0,${height} ${line} ${width},${height}`;
    const label = `30d: ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% (${pct > 0 ? 'Up' : pct < 0 ? 'Down' : 'Flat'})`;
    return `<svg class="bc-g-spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${label}"><title>${label}</title><polygon points="${area}" fill="${col}" fill-opacity="0.22"/><polyline points="${line}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  }

  function rsBarSparklineSVG(bars, width = 60, height = 20) {
    if (!Array.isArray(bars) || bars.length < 15) return '';
    const closes = bars.map(b => (typeof b === 'number' ? b : b?.[4]));
    const lookback = closes.length >= 25 ? 10 : Math.max(3, Math.floor(closes.length / 3));
    const step = Math.max(1, Math.floor(Math.min(30, closes.length - lookback) / 12));
    const vals = [];
    for (let i = Math.max(lookback, closes.length - 30); i < closes.length; i += step) {
      const base = closes[Math.max(0, i - lookback)];
      const cur = closes[i];
      if (finite(base) && finite(cur) && base > 0) vals.push((cur / base - 1) * 100);
    }
    if (vals.length < 3) return '';
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const range = hi - lo || 1;
    const maxI = vals.indexOf(hi), minI = vals.indexOf(lo);
    const bw = Math.max(2, Math.min(4, (width - 2) / vals.length - 1));
    const gap = vals.length > 1 ? (width - bw * vals.length) / (vals.length - 1) : 0;
    const chg = vals[vals.length - 1] - vals[0];
    const title = `Momentum ${chg > 1 ? 'Improving' : chg < -1 ? 'Declining' : 'Flat'} (${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% over 30d)`;
    const rects = vals.map((v, i) => {
      const x = (i * (bw + gap)).toFixed(1);
      const h = Math.max(2, ((v - lo) / range) * (height - 4) + 2);
      const y = (height - h).toFixed(1);
      const fill = i === maxI ? 'var(--ss-primary,#7b93ff)' : i === minI ? 'var(--bc-neg)' : 'var(--bc-pos)';
      const op = (i === maxI || i === minI) ? '0.95' : '0.55';
      return `<rect x="${x}" y="${y}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="0.6" fill="${fill}" fill-opacity="${op}"/>`;
    }).join('');
    return `<svg class="bc-g-spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${title}"><title>${title}</title>${rects}</svg>`;
  }

  /**
   * Task 08: Distinguish broad advancing participation from a move driven by one heavyweight.
   */
  function analyzeSectorLeadership(groupList = [], benchRet21 = null) {
    const out = [];
    const round1 = v => (finite(v) ? Math.round(v * 10) / 10 : null);
    for (const g of (Array.isArray(groupList) ? groupList : [])) {
      const members = Array.isArray(g?.members) ? g.members : [];
      const rets = members
        .map(m => ({ sym: String(m?.symbol || '').toUpperCase(), r: finite(m?.r21) ? Number(m.r21) : (finite(m?.r1) ? Number(m.r1) : null) }))
        .filter(x => x.r !== null)
        .sort((a, b) => b.r - a.r);
      const n = rets.length;
      if (!n) {
        out.push({ name: g?.name || '', eligibleCount: 0, tinyGroupFlag: true, medianReturn: null, leaderReturn: null, exLeaderMeanReturn: null, advancingPct: null, narrowParticipation: false, classification: 'Insufficient data' });
        continue;
      }
      const sortedVals = rets.map(x => x.r).sort((a, b) => a - b);
      const mid = sortedVals.length >> 1;
      const medRet = sortedVals.length % 2 ? sortedVals[mid] : (sortedVals[mid - 1] + sortedVals[mid]) / 2;
      const leader = rets[0];
      const exLeader = rets.slice(1);
      const exLeaderMean = exLeader.length ? exLeader.reduce((s, x) => s + x.r, 0) / exLeader.length : null;
      const advCount = rets.filter(x => x.r > 0).length;
      const advPct = (advCount / n) * 100;
      const relVsBench = finite(benchRet21) ? round1(medRet - benchRet21) : null;
      const narrowParticipation = n >= 3 && (leader.r - medRet >= 12) && advPct < 40;
      const tinyGroupFlag = n < 5;
      const classification = tinyGroupFlag ? 'Tiny group (low sample)'
        : narrowParticipation ? 'Narrow heavyweight-driven'
          : (advPct >= 65 && medRet > 0) ? 'Broad leader'
            : (medRet > 0 && advPct >= 45) ? 'Emerging participation'
              : 'Weakening / Lagging';
      out.push({
        name: g?.name || '',
        eligibleCount: n,
        tinyGroupFlag,
        leaderSymbol: leader.sym,
        leaderReturn: round1(leader.r),
        medianReturn: round1(medRet),
        exLeaderMeanReturn: round1(exLeaderMean),
        advancingCount: advCount,
        advancingPct: round1(advPct),
        relVsBench,
        narrowParticipation,
        classification,
      });
    }
    return out;
  }

  return {
    DAILY_COLORS, RS_SOLID_COLORS, QUADRANT_COLORS, CAP_TIERS, HORIZONS,
    capTierFor, rsTone, rsCellStyle, matrixColor, rankColor,
    setTaxonomy, getTaxonomy, ensureTaxonomy, resolveTaxonomy, mergeCompanyMaster,
    percentileRatings, computeBalancedRS, retAt,
    ema, centeredZScore, bucketWeekly, classifyQuadrant, computeGroupRRGSeries,
    deriveStage, computeFullGroups, computeBreadthAttribution, analyzeSectorLeadership,
    buildMatrixModel, packCircles,
    catmullRomSegments, splinePathD, segmentMidpointArrow, layoutRrgLabels,
    sortGroupRows, priceSparklineSVG, rsBarSparklineSVG,
  };
});
