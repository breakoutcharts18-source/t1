/* Breakout Charts — Shared Upgrade Core, Data Bridge & Pure Quantitative Helpers */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BC = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const mean = arr => {
    const vals = arr.filter(finite);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : NaN;
  };
  const median = arr => {
    const vals = arr.filter(finite).sort((a, b) => a - b);
    if (!vals.length) return NaN;
    const m = vals.length >> 1;
    return vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
  };
  const esc = s =>
    String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const inFmtCache = new Map();
  function fmt(v, d = 1) {
    if (!finite(v)) return '—';
    if (!inFmtCache.has(d)) {
      inFmtCache.set(d, new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
    }
    return inFmtCache.get(d).format(v);
  }
  const fmtSigned = (v, d = 1, suffix = '') => (!finite(v) ? '—' : (v > 0 ? '+' : '') + fmt(v, d) + suffix);
  const fmtCr = v => {
    if (!finite(v)) return '—';
    if (Math.abs(v) >= 100000) return '₹' + fmt(v / 100000, 2) + 'L cr';
    if (Math.abs(v) >= 1000) return '₹' + fmt(v, 0) + ' cr';
    return '₹' + fmt(v, 1) + ' cr';
  };
  const fmtINR = (v, d = 0) => (!finite(v) ? '—' : (v < 0 ? '-₹' : '₹') + fmt(Math.abs(v), d));
  const clsSign = v => (!finite(v) ? '' : v > 0 ? 'bc-pos' : v < 0 ? 'bc-neg' : 'bc-flat');

  /* ---------- Pure Quantitative Stats ---------- */
  function returnsFromBars(bars, n) {
    if (!Array.isArray(bars) || bars.length <= n) return NaN;
    const c = bars[bars.length - 1]?.[4];
    const p = bars[bars.length - 1 - n]?.[4];
    return finite(c) && finite(p) && p > 0 ? (c / p - 1) * 100 : NaN;
  }

  function dailyReturnMap(bars) {
    const map = new Map();
    if (!Array.isArray(bars)) return map;
    for (let i = 1; i < bars.length; i++) {
      const p = bars[i - 1][4];
      const c = bars[i][4];
      if (finite(p) && finite(c) && p > 0) map.set(bars[i][0], c / p - 1);
    }
    return map;
  }

  function pearson(xs, ys) {
    const n = Math.min(xs.length, ys.length);
    if (n < 5) return NaN;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, k = 0;
    for (let i = 0; i < n; i++) {
      const x = xs[i], y = ys[i];
      if (!finite(x) || !finite(y)) continue;
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; k++;
    }
    if (k < 5) return NaN;
    const dx = k * sxx - sx * sx;
    const dy = k * syy - sy * sy;
    if (dx <= 0 || dy <= 0) return NaN;
    return Math.max(-1, Math.min(1, (k * sxy - sx * sy) / Math.sqrt(dx * dy)));
  }

  function correlationMatrix(symbols, seriesBySym, lookback = 126) {
    const maps = new Map(symbols.map(s => [s, dailyReturnMap((seriesBySym[s] || []).slice(-(lookback + 1)))]));
    const matrix = symbols.map(() => symbols.map(() => NaN));
    for (let i = 0; i < symbols.length; i++) {
      matrix[i][i] = 1;
      for (let j = i + 1; j < symbols.length; j++) {
        const ma = maps.get(symbols[i]);
        const mb = maps.get(symbols[j]);
        const xs = [], ys = [];
        for (const [d, va] of ma) {
          if (mb.has(d)) { xs.push(va); ys.push(mb.get(d)); }
        }
        const r = pearson(xs, ys);
        matrix[i][j] = r;
        matrix[j][i] = r;
      }
    }
    return matrix;
  }

  function normalizeSeries(bars, lookback = 126, asPct = true) {
    if (!Array.isArray(bars) || !bars.length) return [];
    const slice = lookback > 0 && bars.length > lookback ? bars.slice(-lookback) : bars;
    const base = slice[0]?.[4];
    if (!finite(base) || base <= 0) return [];
    return slice.map(r => ({ date: r[0], close: r[4], value: asPct ? (r[4] / base - 1) * 100 : (r[4] / base) * 100 }));
  }

  function maxDrawdown(equityPoints) {
    let peak = -Infinity;
    let maxDD = 0;
    const curve = [];
    for (const pt of equityPoints) {
      if (!finite(pt)) continue;
      if (pt > peak) peak = pt;
      const dd = peak > 0 ? ((pt - peak) / peak) * 100 : 0;
      if (dd < maxDD) maxDD = dd;
      curve.push(dd);
    }
    return { maxDD, curve };
  }

  function tradeMetrics(trades) {
    const closed = trades.filter(t => finite(t.pnl));
    if (!closed.length) {
      return { count: 0, wins: 0, losses: 0, winRate: NaN, totalPnl: 0, grossWin: 0, grossLoss: 0, profitFactor: NaN, expectancyR: NaN, avgWinR: NaN, avgLossR: NaN, bestR: NaN, worstR: NaN, maxWinStreak: 0, maxLossStreak: 0, avgDays: NaN };
    }
    let wins = 0, losses = 0, grossWin = 0, grossLoss = 0, totalPnl = 0;
    let curW = 0, curL = 0, maxWinStreak = 0, maxLossStreak = 0;
    const rVals = [], winRs = [], lossRs = [], days = [];
    for (const t of closed) {
      totalPnl += t.pnl;
      if (t.pnl > 0) {
        wins++; grossWin += t.pnl; curW++; curL = 0;
        if (curW > maxWinStreak) maxWinStreak = curW;
        if (finite(t.r)) winRs.push(t.r);
      } else if (t.pnl < 0) {
        losses++; grossLoss += Math.abs(t.pnl); curL++; curW = 0;
        if (curL > maxLossStreak) maxLossStreak = curL;
        if (finite(t.r)) lossRs.push(t.r);
      } else {
        curW = 0; curL = 0;
      }
      if (finite(t.r)) rVals.push(t.r);
      if (finite(t.days)) days.push(t.days);
    }
    return {
      count: closed.length,
      wins,
      losses,
      winRate: (wins / closed.length) * 100,
      totalPnl,
      grossWin,
      grossLoss,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : NaN,
      expectancyR: mean(rVals),
      avgWinR: mean(winRs),
      avgLossR: mean(lossRs),
      bestR: rVals.length ? Math.max(...rVals) : NaN,
      worstR: rVals.length ? Math.min(...rVals) : NaN,
      maxWinStreak,
      maxLossStreak,
      avgDays: mean(days),
    };
  }

  function calcIndianCharges(entry, exit, qty, includeCharges = true) {
    if (!includeCharges || !finite(entry) || !finite(exit) || !finite(qty) || qty <= 0) return 0;
    const buyVal = entry * qty;
    const sellVal = exit * qty;
    const turnover = buyVal + sellVal;
    const stt = turnover * 0.001; // Delivery equity illustrative STT 0.1% each side
    const stamp = buyVal * 0.00015;
    const exchange = turnover * 0.0000297;
    const sebi = turnover * 0.000001;
    const gst = (exchange + sebi) * 0.18;
    return stt + stamp + exchange + sebi + gst;
  }

  function positionSize({ capital, riskPct, entry, stop, target, includeCharges = false }) {
    if (!finite(capital) || capital <= 0 || !finite(riskPct) || riskPct <= 0 || !finite(entry) || entry <= 0 || !finite(stop) || stop <= 0 || entry <= stop) {
      return null;
    }
    const maxRisk = capital * (riskPct / 100);
    const perShareRisk = entry - stop;
    const rawQty = Math.floor(maxRisk / perShareRisk);
    const cappedByCapital = Math.floor(capital / entry);
    const qty = Math.max(0, Math.min(rawQty, cappedByCapital));
    const positionVal = qty * entry;
    const allocationPct = (positionVal / capital) * 100;
    const stopCharges = calcIndianCharges(entry, stop, qty, includeCharges);
    const actualRisk = qty * perShareRisk + stopCharges;
    const actualRiskPct = (actualRisk / capital) * 100;
    const beCharges = calcIndianCharges(entry, entry, qty, includeCharges);
    const breakeven = qty > 0 ? entry + beCharges / qty : entry;
    const hasTarget = finite(target) && target > entry;
    const targetCharges = hasTarget ? calcIndianCharges(entry, target, qty, includeCharges) : 0;
    const targetProfit = hasTarget ? qty * (target - entry) - targetCharges : NaN;
    const rr = hasTarget ? (target - entry) / perShareRisk : NaN;
    const ladders = [1, 2, 3, 4].map(m => {
      const px = entry + perShareRisk * m;
      const ch = calcIndianCharges(entry, px, qty, includeCharges);
      return { r: m, price: px, profit: qty * (px - entry) - ch, pctGain: ((px / entry) - 1) * 100 };
    });
    return { qty, rawQty, capped: rawQty > cappedByCapital, positionVal, allocationPct, perShareRisk, stopPct: (perShareRisk / entry) * 100, actualRisk, actualRiskPct, maxRisk, stopCharges, breakeven, targetProfit, rr, ladders };
  }

  /* Compute sector rotation stats + RRG coordinates (RS-Ratio & RS-Momentum) */
  function computeSectorRotation(metrics, seriesBySym, fallbackSectorFn) {
    const groups = new Map();
    const uni1d = [], uni5d = [], uni21d = [], uni63d = [];
    const active = metrics.filter(x => x && !x.excluded && finite(x.close) && x.close > 0);
    for (const x of active) {
      const a = seriesBySym?.[x.symbol];
      const r1 = finite(x.change) ? x.change : returnsFromBars(a, 1);
      const r5 = returnsFromBars(a, 5);
      const r21 = finite(x.ret21) ? x.ret21 : returnsFromBars(a, 21);
      const r63 = finite(x.ret63) ? x.ret63 : returnsFromBars(a, 63);
      if (finite(r1)) uni1d.push(r1);
      if (finite(r5)) uni5d.push(r5);
      if (finite(r21)) uni21d.push(r21);
      if (finite(r63)) uni63d.push(r63);
      const name = x.industry || (fallbackSectorFn ? fallbackSectorFn(x.symbol) : '') || '';
      if (!name) continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({ x, a, r1, r5, r21, r63 });
    }
    const med1 = median(uni1d), med5 = median(uni5d), med21 = median(uni21d), med63 = median(uni63d);
    const out = [];
    for (const [name, members] of groups) {
      if (members.length < 2) continue;
      const g1 = median(members.map(m => m.r1));
      const g5 = median(members.map(m => m.r5));
      const g21 = median(members.map(m => m.r21));
      const g63 = median(members.map(m => m.r63));
      const gRS = median(members.map(m => m.x.rs));
      const above20 = (members.filter(m => finite(m.x.s20) && m.x.close > m.x.s20).length / members.length) * 100;
      const above50 = (members.filter(m => finite(m.x.s50) && m.x.close > m.x.s50).length / members.length) * 100;
      const above200 = (members.filter(m => finite(m.x.s200) && m.x.close > m.x.s200).length / members.length) * 100;
      const adv = members.filter(m => finite(m.r1) && m.r1 > 0).length;
      const dec = members.filter(m => finite(m.r1) && m.r1 < 0).length;
      const pctAdv = members.length ? (adv / members.length) * 100 : 0;
      const breakoutCount = members.filter(m => m.x.triggered || m.x.ready || m.x.vcp).length;
      const near52Count = members.filter(m => finite(m.x.near) && m.x.near >= -5).length;
      const volExpCount = members.filter(m => finite(m.x.rvol) && m.x.rvol >= 1.5).length;
      const turnTotal = members.reduce((s, m) => s + (finite(m.x.turn) ? m.x.turn : 0), 0);
      // Approximate JdK-inspired RS-Ratio (centered at 100) & RS-Momentum (centered at 100)
      const rel63 = finite(g63) && finite(med63) ? g63 - med63 : 0;
      const rel21 = finite(g21) && finite(med21) ? g21 - med21 : 0;
      const rel5 = finite(g5) && finite(med5) ? g5 - med5 : 0;
      const rsRatio = 100 + rel63 * 0.45 + rel21 * 0.55;
      const rsMom = 100 + rel21 * 0.4 + rel5 * 0.9 - rel63 * 0.15;
      // 5-session-ago trail point using shifted returns
      const trail = [10, 5, 0].map(shift => {
        const s21 = median(members.map(m => {
          const b = m.a;
          if (!Array.isArray(b) || b.length <= 21 + shift) return NaN;
          const c = b[b.length - 1 - shift][4], p = b[b.length - 22 - shift][4];
          return p > 0 ? (c / p - 1) * 100 : NaN;
        }));
        const s5 = median(members.map(m => {
          const b = m.a;
          if (!Array.isArray(b) || b.length <= 5 + shift) return NaN;
          const c = b[b.length - 1 - shift][4], p = b[b.length - 6 - shift][4];
          return p > 0 ? (c / p - 1) * 100 : NaN;
        }));
        const dRatio = shift === 0 ? rsRatio : 100 + (finite(s21) && finite(med21) ? (s21 - med21) * 0.85 : 0);
        const dMom = shift === 0 ? rsMom : 100 + (finite(s5) && finite(med5) ? (s5 - med5) * 1.1 : 0);
        return { ratio: dRatio, mom: dMom, shift };
      });
      const quadrant =
        rsRatio >= 100 && rsMom >= 100 ? 'Leading' :
        rsRatio < 100 && rsMom >= 100 ? 'Improving' :
        rsRatio >= 100 && rsMom < 100 ? 'Weakening' : 'Lagging';
      const sorted = [...members].sort((a, b) => (b.x.rs || 0) - (a.x.rs || 0));
      const byRet21 = [...members].sort((a, b) => (finite(b.r21) ? b.r21 : -999) - (finite(a.r21) ? a.r21 : -999));
      const rising = [...members].filter(m => finite(m.x.rsDelta) && m.x.rsDelta > 0).sort((a, b) => b.x.rsDelta - a.x.rsDelta)[0]?.x || null;
      out.push({
        name,
        n: members.length,
        r1: g1, r5: g5, r21: g21, r63: g63,
        excess1: finite(g1) && finite(med1) ? g1 - med1 : NaN,
        excess5: finite(g5) && finite(med5) ? g5 - med5 : NaN,
        excess21: finite(g21) && finite(med21) ? g21 - med21 : NaN,
        excess63: finite(g63) && finite(med63) ? g63 - med63 : NaN,
        rs: gRS,
        above20, above50, above200,
        adv, dec, pctAdv, breakoutCount, near52Count, volExpCount,
        turnTotal,
        rsRatio, rsMom, quadrant, trail,
        leaders: sorted.slice(0, 3).map(m => m.x),
        laggards: byRet21.slice(-3).reverse().map(m => m.x),
        rising,
        members: sorted.map(m => ({ ...m.x, r1: m.r1, r5: m.r5, r21: m.r21, r63: m.r63 })),
      });
    }
    out.sort((a, b) => (finite(b.r21) ? b.r21 : -999) - (finite(a.r21) ? a.r21 : -999));
    return { sectors: out, universe: { count: active.length, med1, med5, med21, med63 } };
  }

  /* Evaluate a custom screener rule against a metric row + optional ownership lookup */
  function evaluateRule(x, rule, own) {
    if (!x || x.excluded) return false;
    if (rule.minRS !== '' && rule.minRS != null && (!(finite(x.rs) && x.rs >= +rule.minRS))) return false;
    if (rule.maxRS !== '' && rule.maxRS != null && (!(finite(x.rs) && x.rs <= +rule.maxRS))) return false;
    if (rule.minClose !== '' && rule.minClose != null && (!(finite(x.close) && x.close >= +rule.minClose))) return false;
    if (rule.maxClose !== '' && rule.maxClose != null && (!(finite(x.close) && x.close <= +rule.maxClose))) return false;
    if (rule.minTurn !== '' && rule.minTurn != null && (!(finite(x.turn) && x.turn >= +rule.minTurn))) return false;
    if (rule.maxNear !== '' && rule.maxNear != null && (!(finite(x.near) && x.near >= -Math.abs(+rule.maxNear)))) return false;
    if (rule.minGap !== '' && rule.minGap != null && (!(finite(x.gap) && x.gap >= +rule.minGap))) return false;
    if (rule.maxGap !== '' && rule.maxGap != null && (!(finite(x.gap) && x.gap <= +rule.maxGap))) return false;
    if (rule.maxADR !== '' && rule.maxADR != null && (!(finite(x.adr) && x.adr <= +rule.maxADR))) return false;
    if (rule.minVol !== '' && rule.minVol != null && (!(finite(x.rvol) && x.rvol >= +rule.minVol))) return false;
    if (rule.above20 && !(finite(x.s20) && x.close > x.s20)) return false;
    if (rule.above50 && !(finite(x.s50) && x.close > x.s50)) return false;
    if (rule.above200 && !(finite(x.s200) && x.close > x.s200)) return false;
    if (rule.sector && (x.industry || '') !== rule.sector) return false;
    if (rule.setup && rule.setup !== 'all' && !x[rule.setup]) return false;
    if (rule.fii === 'up' && !(own && own.change > 0)) return false;
    if (rule.fii === 'both' && !(own && own.change > 0 && own.dii > 0)) return false;
    return true;
  }

  function evaluateAlert(alert, metricsMap, screenMap) {
    const x = metricsMap.get(alert.symbol);
    if (alert.type === 'screen') {
      const sc = screenMap.get(alert.screenId);
      if (!sc) return { triggered: false, note: 'Screen missing' };
      let matches = 0;
      for (const m of metricsMap.values()) if (evaluateRule(m, sc.rule, null)) matches++;
      return { triggered: matches > 0, note: matches + ' stock' + (matches === 1 ? '' : 's') + ' match', count: matches };
    }
    if (!x) return { triggered: false, note: 'Not in current dataset' };
    const t = +alert.value;
    switch (alert.type) {
      case 'price_above': return { triggered: finite(x.close) && finite(t) && x.close >= t, note: '₹' + fmt(x.close, 2) + ' vs ≥ ₹' + fmt(t, 2) };
      case 'price_below': return { triggered: finite(x.close) && finite(t) && x.close <= t, note: '₹' + fmt(x.close, 2) + ' vs ≤ ₹' + fmt(t, 2) };
      case 'pivot_cross': return { triggered: finite(x.pivot) && finite(x.close) && x.close >= x.pivot && !x.stale, note: 'Close ₹' + fmt(x.close, 2) + ' / Pivot ₹' + fmt(x.pivot, 2) };
      case 'rs_above': return { triggered: finite(x.rs) && finite(t) && x.rs >= t, note: 'RS ' + (x.rs ?? '—') + ' vs ≥ ' + fmt(t, 0) };
      case 'vol_above': return { triggered: finite(x.rvol) && finite(t) && x.rvol >= t, note: fmt(x.rvol, 2) + '× vs ≥ ' + fmt(t, 1) + '×' };
      default: return { triggered: false, note: 'Unknown rule' };
    }
  }

  /* ---------- Browser Helpers ---------- */
  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function writeStore(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
  }

  function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function toCSV(headers, rows) {
    const cell = v => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [headers.map(cell).join(','), ...rows.map(r => r.map(cell).join(','))].join('\n');
  }

  let toastTimer = null;
  function toast(msg, kind = '') {
    let el = document.getElementById('bcToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bcToast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.append(el);
    }
    el.textContent = msg;
    el.className = 'bc-toast show ' + kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  const DEMO_SECTORS = ['Specialty Chemicals', 'Capital Goods', 'Pharma & Healthcare', 'IT Services', 'Auto & Ancillary', 'Financial Services'];
  function fallbackDemoSector(sym) {
    if (typeof mode !== 'undefined' && mode !== 'demo') return '';
    let h = 0;
    for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) >>> 0;
    return DEMO_SECTORS[h % DEMO_SECTORS.length];
  }

  let _mcdCache = null;
  let _liveEvents = null;
  let _liveFund = null;
  let _liveStarted = false;
  let _mergedMcCache = null;
  let _mergedBaseRef = null;

  function ensureLiveOverlays() {
    if (_liveStarted || typeof fetch !== 'function') return;
    _liveStarted = true;
    const loadOne = (url, cb) =>
      fetch(url, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!d) return false;
          cb(d);
          return true;
        })
        .catch(() => false);
    Promise.all([
      loadOne('./data/live-events.json', d => {
        if (Array.isArray(d?.events) && d.events.length) _liveEvents = d;
      }),
      loadOne('./data/live-fundamentals.json', d => {
        if (d?.q || d?.h) {
          _liveFund = d;
          _mergedMcCache = null;
        }
      }),
    ]).then(flags => {
      if (flags.some(Boolean) && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bc-live-data', { detail: { events: flags[0], fundamentals: flags[1] } }));
      }
    });
  }
  function getLiveEvents() { return _liveEvents; }
  function getLiveMeta() {
    return {
      events: _liveEvents ? {
        count: _liveEvents.count || _liveEvents.events?.length || 0,
        latest_date: _liveEvents.latest_date || '',
        ekdost_updated: _liveEvents.ekdost_updated || '',
        desk_updated: _liveEvents.desk_updated || '',
        checked_at_utc: _liveEvents.checked_at_utc || '',
      } : null,
      fundamentals: _liveFund ? {
        updated: _liveFund.updated || '',
        results_qe: _liveFund.results_qe || '',
        holdings_qe: _liveFund.holdings_qe || '',
        latest_filed: _liveFund.latest_filed || '',
        fund_count: _liveFund.fund_count || Object.keys(_liveFund.q || {}).length,
        holdings_count: _liveFund.holdings_count || Object.keys(_liveFund.h || {}).length,
        pledge_count: _liveFund.pledge_count || Object.keys(_liveFund.pledge || {}).length,
        source: _liveFund.source || 'NSE XBRL',
        checked_at_utc: _liveFund.checked_at_utc || '',
      } : null,
    };
  }

  function getMcapitalData() {
    if (_mcdCache) return _mcdCache;
    try {
      const el = document.getElementById('mcapitalData');
      _mcdCache = el ? JSON.parse(el.textContent || '{}') : {};
    } catch { _mcdCache = {}; }
    return _mcdCache;
  }

  function getMcSnapshot() {
    try {
      ensureLiveOverlays();
      const raw = document.getElementById('fiiOwnershipData')?.textContent;
      const fiiData = raw ? JSON.parse(raw) : null;
      const liveMc = window.__bcMc?.mc || (typeof mcFull !== 'undefined' ? mcFull : null);
      const liveDt = window.__bcMc?.date || (typeof mcDate !== 'undefined' ? mcDate : '');
      // Merge the embedded fallback with the live shared object. The latter
      // can exist before hydration and still be empty; it must not mask filings.
      const baseH = { ...(fiiData?.h || {}), ...(liveMc?.h || {}) };
      const baseM = { ...(fiiData?.m || {}), ...(liveMc?.m || {}) };
      const baseQ = { ...(liveMc?.q || {}) };
      const baseDt = liveDt || fiiData?.date || '';
      const baseInd = Array.isArray(liveMc?.i) ? liveMc.i : [];
      if (!_liveFund) {
        return { h: baseH, m: baseM, q: baseQ, i: baseInd, pledge: {}, date: baseDt, ownershipArchive: null, liveMeta: null };
      }
      if (_mergedMcCache && _mergedBaseRef === baseM) return _mergedMcCache;
      const mergedQ = { ...baseQ };
      for (const [sym, lRows] of Object.entries(_liveFund.q || {})) {
        if (!Array.isArray(lRows) || !lRows.length) continue;
        const byQe = new Map();
        for (const r of (baseQ[sym] || [])) if (Array.isArray(r) && r[0]) byQe.set(r[0], r);
        for (const r of lRows) if (Array.isArray(r) && r[0]) byQe.set(r[0], r); // Live official XBRL wins on same/newer QE
        mergedQ[sym] = [...byQe.values()].sort((a, b) => b[0].localeCompare(a[0]));
      }
      const mergedH = { ...baseH };
      for (const [sym, lh] of Object.entries(_liveFund.h || {})) {
        if (!Array.isArray(lh) || !lh[0]) continue;
        const prev = Array.isArray(baseH[sym]) ? baseH[sym] : [];
        const byQe = new Map();
        for (const r of prev) if (Array.isArray(r) && r[0]) byQe.set(r[0], r);
        byQe.set(lh[0], lh); // Live official SHP XBRL wins on same/newer QE
        mergedH[sym] = [...byQe.values()].sort((a, b) => b[0].localeCompare(a[0]));
      }
      _mergedBaseRef = baseM;
      _mergedMcCache = {
        h: mergedH,
        m: baseM,
        q: mergedQ,
        i: baseInd,
        pledge: _liveFund.pledge || {},
        date: baseDt,
        xbrlMeta: _liveFund.meta || {},
        ownershipArchive: _liveFund.ownership_archive || null,
        liveMeta: getLiveMeta().fundamentals,
      };
      return _mergedMcCache;
    } catch { return { h: {}, m: {}, q: {}, i: [], pledge: {}, date: '', liveMeta: null }; }
  }

  function getOwnershipDeltaMap() {
    const snap = getMcSnapshot();
    const out = new Map();
    const h = snap.h || {};
    const valid = v => typeof v === 'number' && finite(v) && v >= 0 && v <= 100;
    for (const [sym, hist] of Object.entries(h)) {
      if (!Array.isArray(hist) || hist.length < 2) continue;
      const sorted = hist.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0])).sort((a, b) => b[0].localeCompare(a[0]));
      if (sorted.length < 2) continue;
      const a = sorted[0], b = sorted[1];
      const fiiChg = valid(a[2]) && valid(b[2]) ? Math.round((a[2] - b[2]) * 100) / 100 : null;
      const diiChg = valid(a[3]) && valid(b[3]) ? Math.round((a[3] - b[3]) * 100) / 100 : null;
      out.set(sym, { current: a[2], prev: b[2], change: fiiChg, diiCurrent: a[3], dii: diiChg, quarter: a[0], prevQuarter: b[0], hist: sorted });
    }
    return out;
  }

  function getWatchlist() {
    const res = typeof research !== 'undefined' ? research : readStore('breakouts-research-v1', {});
    const curMode = typeof mode !== 'undefined' ? mode : 'demo';
    const prefix = curMode + ':';
    const set = new Set();
    for (const [k, v] of Object.entries(res || {})) {
      if (k.startsWith(prefix) && v && v.star) set.add(k.slice(prefix.length));
    }
    return set;
  }

  function addToWatchlist(sym, star = true) {
    if (typeof research === 'undefined' || !sym) return false;
    const curMode = typeof mode !== 'undefined' ? mode : 'demo';
    const k = curMode + ':' + sym;
    research[k] = { ...(research[k] || {}), star };
    if (typeof persist === 'function') persist();
    if (typeof selected !== 'undefined' && selected === sym) {
      const btn = document.getElementById('star');
      if (btn) btn.textContent = star ? '★' : '☆';
    }
    if (typeof filter === 'function') filter();
    return true;
  }

  /* ---------- Persistent Unified Stock Research Context (Project Genesis) ---------- */
  const CTX_KEY = 'bc-stock-ctx-v1';
  let _ctx = (() => {
    try {
      const s = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(CTX_KEY) : null;
      const parsed = s ? JSON.parse(s) : null;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.list)) return parsed;
    } catch {}
    return { symbol: '', list: [], index: -1, label: '', originRoute: '', originTitle: '', updatedAt: 0 };
  })();

  function _saveCtx() {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(CTX_KEY, JSON.stringify(_ctx));
    } catch {}
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bc-ctx-change', { detail: { ..._ctx } }));
    }
  }

  const ctx = {
    get() { return { ..._ctx, list: [...(_ctx.list || [])] }; },
    set(patch) {
      if (!patch || typeof patch !== 'object') return this.get();
      const nextList = Array.isArray(patch.list)
        ? [...new Set(patch.list.map(x => String(x || '').trim().toUpperCase()).filter(Boolean))].slice(0, 500)
        : (_ctx.list || []);
      const sym = String(patch.symbol ?? _ctx.symbol ?? '').trim().toUpperCase();
      const idx = sym ? nextList.indexOf(sym) : -1;
      _ctx = {
        symbol: sym,
        list: nextList,
        index: idx,
        label: patch.label !== undefined ? String(patch.label || '') : (_ctx.label || ''),
        originRoute: patch.originRoute !== undefined ? String(patch.originRoute || '') : (_ctx.originRoute || ''),
        originTitle: patch.originTitle !== undefined ? String(patch.originTitle || '') : (_ctx.originTitle || ''),
        updatedAt: Date.now(),
      };
      _saveCtx();
      return this.get();
    },
    clear() {
      _ctx = { symbol: '', list: [], index: -1, label: '', originRoute: '', originTitle: '', updatedAt: 0 };
      _saveCtx();
    },
    step(delta, targetRoute) {
      const list = _ctx.list || [];
      if (!list.length) return null;
      const curIdx = _ctx.index >= 0 ? _ctx.index : list.indexOf(_ctx.symbol);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
      const nextSym = list[nextIdx];
      _ctx = { ..._ctx, symbol: nextSym, index: nextIdx, updatedAt: Date.now() };
      _saveCtx();
      if (targetRoute !== false) openStock(nextSym, { targetRoute: targetRoute || undefined, keepCtx: true });
      return nextSym;
    },
  };

  function snapshot() {
    const curMode = typeof mode !== 'undefined' ? mode : 'demo';
    const list = typeof metrics !== 'undefined' && Array.isArray(metrics) ? metrics : [];
    const seriesMap = typeof data !== 'undefined' && data ? data : {};
    const latest = list.reduce((d, x) => (x?.date && x.date > d ? x.date : d), '') || (typeof metadata !== 'undefined' ? metadata?.latest || '' : '');
    const active = list.filter(x => x && !x.excluded && finite(x.close) && x.close > 0);
    const above20 = active.length ? (active.filter(x => finite(x.s20) && x.close > x.s20).length / active.length) * 100 : NaN;
    const above50 = active.length ? (active.filter(x => finite(x.s50) && x.close > x.s50).length / active.length) * 100 : NaN;
    const above200 = active.length ? (active.filter(x => finite(x.s200) && x.close > x.s200).length / active.length) * 100 : NaN;
    const highs = active.filter(x => finite(x.near) && x.near >= -2).length;
    const lows = active.filter(x => finite(x.near) && x.near <= -30).length;
    const regime = !active.length
      ? 'No data'
      : above50 >= 55 && above20 >= 50
      ? 'Broad strength'
      : above50 < 40 && above20 < 40
      ? 'Weak breadth'
      : 'Mixed breadth';
    const { sectors, universe } = computeSectorRotation(list, seriesMap, curMode === 'demo' ? fallbackDemoSector : null);
    return {
      mode: curMode,
      isDemo: curMode === 'demo',
      latest,
      selected: typeof selected !== 'undefined' ? selected : '',
      metrics: list,
      active,
      metricsMap: new Map(list.map(x => [x.symbol, x])),
      series: sym => seriesMap[sym] || [],
      seriesMap,
      breadth: { above20, above50, above200, highs, lows, regime, total: active.length },
      sectors,
      universe,
      watchlist: getWatchlist(),
    };
  }

  function openStock(rawSym, opts = {}) {
    const sym = String(rawSym || '').trim().toUpperCase();
    if (!sym) return;
    const snap = snapshot();
    const curRoute = typeof window !== 'undefined' ? (window.BCHub?.current?.() || '') : '';
    const hasCtxList = Array.isArray(opts.list) && opts.list.length > 0;
    if (hasCtxList) {
      ctx.set({
        symbol: sym,
        list: opts.list,
        label: opts.label || '',
        originRoute: opts.originRoute !== undefined ? opts.originRoute : curRoute,
        originTitle: opts.originTitle || opts.label || curRoute,
      });
    } else if (opts.keepCtx || (_ctx.list?.length && _ctx.list.includes(sym))) {
      ctx.set({ symbol: sym });
    } else {
      ctx.set({ symbol: sym, list: _ctx.list?.length ? _ctx.list : [sym], label: _ctx.label || '', originRoute: _ctx.originRoute || curRoute, originTitle: _ctx.originTitle || '' });
    }

    const inTape = snap.metricsMap.has(sym);
    const want = opts.targetRoute || (curRoute === 'hub' && !opts.forceChart ? 'hub' : 'scan');
    if (want === 'hub' || (!inTape && want === 'scan')) {
      const hubMod = modules.hub;
      if (hubMod?.openCompany) hubMod.openCompany(sym);
      else if (typeof window !== 'undefined') window.BCHub?.open('hub');
      if (!inTape && want === 'scan') {
        toast(sym + ' opened in Research Hub (not in loaded price tape — sync EOD for live chart).', 'info');
      }
      return;
    }
    if (want === 'compare') {
      modules.compare?.addSymbol?.(sym);
      if (typeof window !== 'undefined') window.BCHub?.open('compare');
      return;
    }
    if (typeof window !== 'undefined') window.BCHub?.close();
    if (inTape && typeof select === 'function') {
      select(sym);
      if (typeof window !== 'undefined') {
        window.studio?.view('scan');
        if (matchMedia('(max-width:760px)').matches) {
          document.querySelector('.mobiletabs [data-mobile="chart"]')?.click();
        }
      }
    }
  }

  function sparkSVG(bars, width = 76, height = 22) {
    if (!Array.isArray(bars) || bars.length < 5) return '';
    const v = bars.slice(-26).map(r => r[4]).filter(finite);
    if (v.length < 3) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    const span = hi - lo || 1;
    const pts = v.map((n, i) => ((i * (width - 4)) / (v.length - 1) + 2).toFixed(1) + ',' + (height - 3 - ((n - lo) / span) * (height - 6)).toFixed(1)).join(' ');
    const up = v[v.length - 1] >= v[0];
    return `<svg class="bc-spark ${up ? 'bc-pos' : 'bc-neg'}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/></svg>`;
  }

  const modules = {};
  return {
    finite, mean, median, esc, fmt, fmtSigned, fmtCr, fmtINR, clsSign,
    returnsFromBars, dailyReturnMap, pearson, correlationMatrix, normalizeSeries,
    maxDrawdown, tradeMetrics, calcIndianCharges, positionSize,
    computeSectorRotation, evaluateRule, evaluateAlert,
    readStore, writeStore, downloadFile, toCSV, toast,
    getMcapitalData, getMcSnapshot, getOwnershipDeltaMap,
    ensureLiveOverlays, getLiveEvents, getLiveMeta,
    getWatchlist, addToWatchlist, snapshot, ctx, openStock, sparkSVG,
    register(id, mod) { modules[id] = mod; },
    getModule(id) { return modules[id]; },
    modules,
  };
});
