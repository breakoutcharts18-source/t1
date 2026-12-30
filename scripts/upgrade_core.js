/* Breakout Charts — Shared Upgrade Core, Data Bridge & Pure Quantitative Helpers */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BC = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const hasValue = v => v !== null && v !== undefined && String(v).trim() !== '';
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
    const maps = new Map(symbols.map(s => [s, dailyReturnMap(lookback > 0 ? (seriesBySym[s] || []).slice(-(lookback + 1)) : (seriesBySym[s] || []))]));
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
    const groups = new Map(), active = metrics.filter(x => x && !x.excluded && finite(x.close) && x.close > 0);
    const barsFor = x => seriesBySym?.[x.symbol];
    const retAt = (bars, period, shift=0) => {
      if (!Array.isArray(bars) || bars.length <= period + shift) return NaN;
      const c=bars[bars.length-1-shift]?.[4], p=bars[bars.length-1-period-shift]?.[4];
      return finite(c)&&finite(p)&&p>0?(c/p-1)*100:NaN;
    };
    const periodStats = new Map();
    for (const period of [1,5,21,63,126]) {
      const values=active.map(x=>period===1&&finite(x.change)?x.change:period===21&&finite(x.ret21)?x.ret21:period===63&&finite(x.ret63)?x.ret63:retAt(barsFor(x),period)).filter(finite);
      periodStats.set(period,median(values));
    }
    for (const x of active) {
      const a=barsFor(x);
      let name=x.industry||'';
      if(!name && typeof window!=='undefined' && window.BCGroups?.resolveTaxonomy){
        const t=window.BCGroups.resolveTaxonomy(x.symbol,x,null);
        if(t && t.sector && t.sector!=='Unknown sector') name=t.sector;
      }
      if(!name && fallbackSectorFn) name=fallbackSectorFn(x.symbol)||'';
      if(!name)continue;
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push({x,a,r1:finite(x.change)?x.change:retAt(a,1),r5:retAt(a,5),
        r21:finite(x.ret21)?x.ret21:retAt(a,21),r63:finite(x.ret63)?x.ret63:retAt(a,63),r126:retAt(a,126)});
    }
    const rows=[];
    for(const [name,members] of groups){
      if(members.length<3)continue;
      const med=k=>median(members.map(m=>m[k]));
      const g1=med('r1'),g5=med('r5'),g21=med('r21'),g63=med('r63'),g126=med('r126');
      const above=k=>members.filter(m=>finite(m.x['s'+k])&&m.x.close>m.x['s'+k]).length/members.length*100;
      const adv=members.filter(m=>finite(m.r1)&&m.r1>0).length,dec=members.filter(m=>finite(m.r1)&&m.r1<0).length;
      const rel63=finite(g63)&&finite(periodStats.get(63))?g63-periodStats.get(63):NaN;
      const rel21=finite(g21)&&finite(periodStats.get(21))?g21-periodStats.get(21):NaN;
      const rel5=finite(g5)&&finite(periodStats.get(5))?g5-periodStats.get(5):NaN;
      const rsRatio=finite(rel63)&&finite(rel21)?100+.45*rel63+.55*rel21:NaN;
      const rsMom=finite(rel21)&&finite(rel5)?100+.4*rel21+.9*rel5-(finite(rel63)? .15*rel63:0):NaN;
      const quadrant=!finite(rsRatio)||!finite(rsMom)?'Insufficient history':
        rsRatio>=100&&rsMom>=100?'Leading':rsRatio<100&&rsMom>=100?'Improving':
        rsRatio>=100?'Weakening':'Lagging';
      const byRS=[...members].sort((a,b)=>(finite(b.x.rs)?b.x.rs:-Infinity)-(finite(a.x.rs)?a.x.rs:-Infinity));
      const byReturn=[...members].sort((a,b)=>(finite(b.r21)?b.r21:-Infinity)-(finite(a.r21)?a.r21:-Infinity));
      rows.push({name,n:members.length,r1:g1,r5:g5,r21:g21,r63:g63,r126:g126,
        excess1:finite(g1)&&finite(periodStats.get(1))?g1-periodStats.get(1):NaN,
        excess5:finite(g5)&&finite(periodStats.get(5))?g5-periodStats.get(5):NaN,
        excess21:finite(g21)&&finite(periodStats.get(21))?g21-periodStats.get(21):NaN,
        excess63:finite(g63)&&finite(periodStats.get(63))?g63-periodStats.get(63):NaN,
        rs:median(members.map(m=>m.x.rs)),above20:above(20),above50:above(50),above200:above(200),
        adv,dec,pctAdv:adv/members.length*100,
        breakoutCount:members.filter(m=>m.x.triggered||m.x.ready||m.x.vcp).length,
        near52Count:members.filter(m=>finite(m.x.near)&&m.x.near>=-5).length,
        volExpCount:members.filter(m=>finite(m.x.rvol)&&m.x.rvol>=1.5).length,
        turnTotal:members.reduce((v,m)=>v+(finite(m.x.turn)?m.x.turn:0),0),
        rsRatio,rsMom,quadrant,leaders:byRS.slice(0,3).map(m=>m.x),
        laggards:byReturn.slice(-3).reverse().map(m=>m.x),
        rising:[...members].filter(m=>finite(m.x.rsDelta)&&m.x.rsDelta>0).sort((a,b)=>b.x.rsDelta-a.x.rsDelta)[0]?.x||null,
        members:byRS.map(m=>({...m.x,r1:m.r1,r5:m.r5,r21:m.r21,r63:m.r63,r126:m.r126}))});
    }
    // Reconstruct historical group ranks on the same eligible constituent universe.
    // Each snapshot uses only bars available at that historical session.
    const rankShifts=[['1W',5],['1M',21],['3M',63],['6M',126]];
    const rankAt=shift=>{
      const values=rows.map(g=>{
        const ms=groups.get(g.name).map(m=>retAt(m.a,21,shift)).filter(finite);
        return {name:g.name,value:median(ms),n:ms.length};
      }).filter(x=>x.n>=3&&finite(x.value)).sort((a,b)=>b.value-a.value);
      return new Map(values.map((x,i)=>[x.name,i+1]));
    };
    const historical=new Map(rankShifts.map(([label,shift])=>[label,rankAt(shift)]));
    const current=[...rows].filter(g=>finite(g.r21)).sort((a,b)=>b.r21-a.r21);
    current.forEach((g,i)=>{g.rank=i+1;});
    for(const g of rows){
      g.rankChanges={};
      for(const [label] of rankShifts){
        const old=historical.get(label).get(g.name);
        g.rankChanges[label]=Number.isFinite(old)&&Number.isFinite(g.rank)?old-g.rank:null;
      }
      g.move1w=g.rankChanges['1W'];g.move1m=g.rankChanges['1M'];
      g.move3m=g.rankChanges['3M'];g.move6m=g.rankChanges['6M'];
      // Weekly RRG trail, each point calculated from the historical cross-section.
      g.trail=[];
      for(const shift of [35,30,25,20,15,10,5,0]){
        const group21=shift===0?g.r21:median(groups.get(g.name).map(m=>retAt(m.a,21,shift)));
        const group5=shift===0?g.r5:median(groups.get(g.name).map(m=>retAt(m.a,5,shift)));
        const uni21=shift===0?periodStats.get(21):median(active.map(x=>retAt(barsFor(x),21,shift)));
        const uni5=shift===0?periodStats.get(5):median(active.map(x=>retAt(barsFor(x),5,shift)));
        const group63=shift===0?g.r63:median(groups.get(g.name).map(m=>retAt(m.a,63,shift)));
        const uni63=shift===0?periodStats.get(63):median(active.map(x=>retAt(barsFor(x),63,shift)));
        const rel21=finite(group21)&&finite(uni21)?group21-uni21:NaN;
        const rel5=finite(group5)&&finite(uni5)?group5-uni5:NaN;
        const rel63=finite(group63)&&finite(uni63)?group63-uni63:NaN;
        const ratio=finite(rel21)&&finite(rel63)?100+.45*rel63+.55*rel21:NaN;
        const mom=finite(rel21)&&finite(rel5)?100+.4*rel21+.9*rel5-(finite(rel63)?.15*rel63:0):NaN;
        if(finite(ratio)&&finite(mom))g.trail.push({ratio,mom,shift});
      }
      g.trail.forEach(p=>{p.ratio=Math.max(80,Math.min(120,p.ratio));p.mom=Math.max(80,Math.min(120,p.mom));});
    }
    rows.sort((a,b)=>(Number.isFinite(a.rank)?a.rank:Infinity)-(Number.isFinite(b.rank)?b.rank:Infinity));
    return {sectors:rows,universe:{count:active.length,med1:periodStats.get(1),med5:periodStats.get(5),med21:periodStats.get(21),med63:periodStats.get(63)}};
  }

  /* Evaluate a custom screener rule against a metric row + optional ownership lookup */
  function evaluateRule(x, rule, own) {
    if (!x || x.excluded) return false;
    if (hasValue(rule.minRS) && (!(finite(x.rs) && x.rs >= +rule.minRS))) return false;
    if (hasValue(rule.maxRS) && (!(finite(x.rs) && x.rs <= +rule.maxRS))) return false;
    if (hasValue(rule.minClose) && (!(finite(x.close) && x.close >= +rule.minClose))) return false;
    if (hasValue(rule.maxClose) && (!(finite(x.close) && x.close <= +rule.maxClose))) return false;
    if (hasValue(rule.minTurn) && (!(finite(x.turn) && x.turn >= +rule.minTurn))) return false;
    if (hasValue(rule.maxNear) && (!(finite(x.near) && x.near >= -Math.abs(+rule.maxNear)))) return false;
    if (hasValue(rule.minGap) && (!(finite(x.gap) && x.gap >= +rule.minGap))) return false;
    if (hasValue(rule.maxGap) && (!(finite(x.gap) && x.gap <= +rule.maxGap))) return false;
    if (hasValue(rule.maxADR) && (!(finite(x.adr) && x.adr <= +rule.maxADR))) return false;
    if (hasValue(rule.minVol) && (!(finite(x.rvol) && x.rvol >= +rule.minVol))) return false;
    if (rule.above20 && !(finite(x.s20) && x.close > x.s20)) return false;
    if (rule.above50 && !(finite(x.s50) && x.close > x.s50)) return false;
    if (rule.above200 && !(finite(x.s200) && x.close > x.s200)) return false;
    if (rule.sector && (x.industry || '') !== rule.sector) return false;
    if (rule.setup && rule.setup !== 'all' && !x[rule.setup]) return false;
    if (rule.fii === 'up' && !(own && own.change > 0)) return false;
    if (rule.fii === 'both' && !(own && own.change > 0 && own.dii > 0)) return false;
    return true;
  }

  function evaluateAlert(alert, metricsMap, screenMap, ownMap = null) {
    const x = metricsMap.get(alert.symbol);
    if (alert.type === 'screen') {
      const sc = screenMap.get(alert.screenId);
      if (!sc) return { triggered: false, note: 'Screen missing' };
      const needOwn = !!sc.rule?.fii;
      const resolvedOwn = needOwn ? (ownMap || getOwnershipDeltaMap()) : null;
      let matches = 0;
      for (const m of metricsMap.values()) if (evaluateRule(m, sc.rule, resolvedOwn?.get(m.symbol) || null)) matches++;
      return { triggered: matches > 0, note: matches + ' stock' + (matches === 1 ? '' : 's') + ' match', count: matches };
    }
    if (!x) return { triggered: false, note: 'Not in current dataset' };
    if (x.excluded) return { triggered: false, note: 'Excluded: unresolved corporate action' };
    const t = alert.value !== null && alert.value !== undefined && String(alert.value).trim() !== '' ? Number(alert.value) : NaN;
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
      const isNum = typeof v === 'number' && finite(v);
      let s = String(v ?? '');
      if (!isNum && s && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?%?$/.test(s)) {
        s = "'" + s;
      }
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
  let _liveEventsLoaded = false;
  let _liveFundLoaded = false;
  let _liveLoading = false;
  let _liveRetryAfter = 0;
  let _mergedMcCache = null;
  let _mergedBaseKey = null;
  let _ownDeltaCache = null;
  let _ownDeltaSrc = null;

  function ensureLiveOverlays(force = false) {
    if (typeof loadExtraCharts === 'function') loadExtraCharts();
    if (typeof fetch !== 'function' || _liveLoading || (!force && ((_liveEventsLoaded && _liveFundLoaded) || Date.now() < _liveRetryAfter))) return;
    _liveLoading = true;
    const loadOne = (url, validate, cb) =>
      fetch(url, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!validate(d)) return false;
          cb(d);
          return true;
        })
        .catch(() => false);
    Promise.all([
      _liveEventsLoaded && !force ? Promise.resolve(false) : loadOne('./data/live-events.json', d => !!d && Array.isArray(d.events), d => { _liveEvents = d; }),
      _liveFundLoaded && !force ? Promise.resolve(false) : loadOne('./data/live-fundamentals.json', d => !!d && typeof d === 'object' && (!!d.q || !!d.h), d => {
        _liveFund = d;
        _mergedMcCache = null;
        _mergedBaseKey = null;
        _ownDeltaCache = null;
      }),
    ]).then(flags => {
      if (flags[0]) _liveEventsLoaded = true;
      if (flags[1]) _liveFundLoaded = true;
      if (!_liveEventsLoaded || !_liveFundLoaded) _liveRetryAfter = Date.now() + 60000;
      else _liveRetryAfter = 0;
      if (flags.some(Boolean) && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bc-live-data', { detail: { events: flags[0], fundamentals: flags[1] } }));
      }
    }).finally(() => { _liveLoading = false; });
  }
  function getLiveEvents() { return _liveEvents; }
  function getLiveFundamentals() { return _liveFund; }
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

  let _liveDeals = null;
  let _liveDealsLoaded = false;
  let _liveDealsPromise = null;
  const _dealSummaryCache = new Map();

  /**
   * Aggregate NSE/BSE bulk & block deals anchored to the dataset's latest date.
   * Deduplicates cross-tape BULK+BLOCK mirror reporting (same symbol, client,
   * date, side, exchange within 2% price) and nets same-day round-trip flips
   * by the same client BEFORE classifying directional accumulation.
   */
  function summarizeDeals(rows, opts = {}) {
    const out = new Map();
    if (!Array.isArray(rows) || !rows.length) return { bySym: out, windowEnd: '', cutoff: '', days: opts.days || 30 };
    const days = Number.isFinite(Number(opts.days)) && Number(opts.days) > 0 ? Number(opts.days) : 30;
    let windowEnd = String(opts.windowEnd || '');
    if (windowEnd && !/^\d{4}-\d{2}-\d{2}$/.test(windowEnd)) windowEnd = '';
    if (!windowEnd) {
      for (const r of rows) {
        const dt = String(r?.date || '');
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && dt > windowEnd) windowEnd = dt;
      }
    }
    if (!windowEnd) return { bySym: out, windowEnd: '', cutoff: '', days };
    const endMs = Date.parse(windowEnd + 'T00:00:00Z');
    const cutoff = Number.isFinite(endMs) ? new Date(endMs - days * 86400000).toISOString().slice(0, 10) : '';

    const tapeLegs = new Map();
    const rawCounts = new Map();
    for (const r of rows) {
      if (!r || !r.symbol || !r.date) continue;
      const dt = String(r.date).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || (cutoff && dt < cutoff) || dt > windowEnd) continue;
      const sym = String(r.symbol).trim().toUpperCase();
      const invRaw = String(r.investor || 'Disclosed client').trim();
      const inv = invRaw.toUpperCase();
      const side = String(r.side || '').toLowerCase();
      const val = Number(r.valueCr);
      if (!Number.isFinite(val) || val <= 0 || (side !== 'buy' && side !== 'sell')) continue;
      const exch = String(r.exchange || 'NSE').trim().toUpperCase();
      const isBlock = String(r.dealType || '').toUpperCase() === 'BLOCK';
      const px = Number(r.price);
      const tk = `${sym}|${inv}|${dt}|${side}|${exch}`;
      let t = tapeLegs.get(tk);
      if (!t) {
        t = { sym, invRaw, inv, dt, side, bulkCr: 0, blockCr: 0, bulkPxW: 0, bulkValW: 0, blockPxW: 0, blockValW: 0 };
        tapeLegs.set(tk, t);
      }
      if (isBlock) {
        t.blockCr += val;
        if (Number.isFinite(px) && px > 0) { t.blockPxW += px * val; t.blockValW += val; }
      } else {
        t.bulkCr += val;
        if (Number.isFinite(px) && px > 0) { t.bulkPxW += px * val; t.bulkValW += val; }
      }
      rawCounts.set(sym, (rawCounts.get(sym) || 0) + 1);
    }

    const clientDay = new Map();
    for (const t of tapeLegs.values()) {
      let eff = t.bulkCr + t.blockCr;
      let effBlock = t.blockCr;
      let overlap = 0;
      if (t.bulkCr > 0 && t.blockCr > 0 && t.bulkValW > 0 && t.blockValW > 0) {
        const pb = t.bulkPxW / t.bulkValW;
        const pl = t.blockPxW / t.blockValW;
        if (Math.abs(pb - pl) / Math.min(pb, pl) <= 0.02) {
          eff = Math.max(t.bulkCr, t.blockCr);
          effBlock = t.blockCr;
          overlap = 1;
        }
      }
      const k = `${t.sym}|${t.inv}|${t.dt}`;
      let leg = clientDay.get(k);
      if (!leg) {
        leg = { sym: t.sym, inv: t.invRaw, dt: t.dt, buyCr: 0, sellCr: 0, blkBuyCr: 0, overlapCount: 0 };
        clientDay.set(k, leg);
      }
      leg.overlapCount += overlap;
      if (t.side === 'buy') {
        leg.buyCr += eff;
        leg.blkBuyCr += effBlock;
      } else {
        leg.sellCr += eff;
      }
    }

    const buyerTotals = new Map();
    for (const leg of clientDay.values()) {
      let s = out.get(leg.sym);
      if (!s) {
        s = {
          symbol: leg.sym,
          buyCr: 0,
          sellCr: 0,
          netCr: 0,
          dirBuyCr: 0,
          dirSellCr: 0,
          dirBuyCount: 0,
          dirSellCount: 0,
          blockBuyCr: 0,
          bulkBuyCr: 0,
          flipCount: 0,
          overlapCount: 0,
          dealCount: rawCounts.get(leg.sym) || 0,
          latestBuyDate: '',
          latestDate: '',
          topBuyer: '',
          topBuyerCr: 0,
          buyers: [],
        };
        out.set(leg.sym, s);
      }
      s.buyCr += leg.buyCr;
      s.sellCr += leg.sellCr;
      s.overlapCount += leg.overlapCount;
      if (leg.dt > s.latestDate) s.latestDate = leg.dt;
      if (leg.buyCr > 0 && leg.sellCr > 0) s.flipCount += 1;
      const dayNet = leg.buyCr - leg.sellCr;
      if (dayNet > 0.01) {
        s.dirBuyCr += dayNet;
        s.dirBuyCount += 1;
        const blkPart = Math.min(leg.blkBuyCr, dayNet);
        s.blockBuyCr += blkPart;
        s.bulkBuyCr += Math.max(0, dayNet - blkPart);
        if (leg.dt > s.latestBuyDate) s.latestBuyDate = leg.dt;
        let bMap = buyerTotals.get(leg.sym);
        if (!bMap) { bMap = new Map(); buyerTotals.set(leg.sym, bMap); }
        bMap.set(leg.inv, (bMap.get(leg.inv) || 0) + dayNet);
      } else if (dayNet < -0.01) {
        s.dirSellCr += -dayNet;
        s.dirSellCount += 1;
      }
    }

    for (const s of out.values()) {
      s.netCr = s.dirBuyCr - s.dirSellCr;
      s.matchedBlockCr = s.blockBuyCr > 0 && s.dirSellCr > 0 ? Math.min(s.blockBuyCr, s.dirSellCr) : 0;
      s.isMatchedBlock = s.blockBuyCr >= 25 && Math.abs(s.netCr) < 5;
      const bMap = buyerTotals.get(s.symbol);
      if (bMap && bMap.size) {
        const sorted = [...bMap.entries()].sort((a, b) => b[1] - a[1]);
        s.topBuyer = sorted[0][0];
        s.topBuyerCr = sorted[0][1];
        s.buyers = sorted.slice(0, 3).map(([investor, valueCr]) => ({ investor, valueCr }));
      }
    }
    return { bySym: out, windowEnd, cutoff, days };
  }

  /**
   * Deduplicate cross-tape BULK+BLOCK mirror rows and net same-day flips per
   * (symbol, client, date) so chart pins show clean directional deals without
   * duplicate BLOCK+BULK diamonds or zero-net intraday arbitrage flips.
   */
  function dedupeDeals(rows) {
    if (!Array.isArray(rows) || !rows.length) return [];
    const tapeLegs = new Map();
    for (const r of rows) {
      if (!r || !r.symbol || !r.date) continue;
      const dt = String(r.date).slice(0, 10);
      const sym = String(r.symbol).trim().toUpperCase();
      const invRaw = String(r.investor || 'Client').trim();
      const inv = invRaw.toUpperCase();
      const side = String(r.side || '').toLowerCase();
      const val = Number(r.valueCr);
      if (!Number.isFinite(val) || val <= 0 || (side !== 'buy' && side !== 'sell')) continue;
      const exch = String(r.exchange || 'NSE').trim().toUpperCase();
      const isBlock = String(r.dealType || '').toUpperCase() === 'BLOCK';
      const px = Number(r.price);
      const tk = `${sym}|${inv}|${dt}|${side}|${exch}`;
      let t = tapeLegs.get(tk);
      if (!t) {
        t = { sym, invRaw, inv, dt, side, bulkCr: 0, blockCr: 0, bulkPxW: 0, bulkValW: 0, blockPxW: 0, blockValW: 0 };
        tapeLegs.set(tk, t);
      }
      if (isBlock) {
        t.blockCr += val;
        if (Number.isFinite(px) && px > 0) { t.blockPxW += px * val; t.blockValW += val; }
      } else {
        t.bulkCr += val;
        if (Number.isFinite(px) && px > 0) { t.bulkPxW += px * val; t.bulkValW += val; }
      }
    }
    const clientDay = new Map();
    for (const t of tapeLegs.values()) {
      let eff = t.bulkCr + t.blockCr;
      let hasBlock = t.blockCr > 0;
      if (t.bulkCr > 0 && t.blockCr > 0 && t.bulkValW > 0 && t.blockValW > 0) {
        const pb = t.bulkPxW / t.bulkValW;
        const pl = t.blockPxW / t.blockValW;
        if (Math.abs(pb - pl) / Math.min(pb, pl) <= 0.02) {
          eff = Math.max(t.bulkCr, t.blockCr);
          hasBlock = true;
        }
      }
      const k = `${t.sym}|${t.inv}|${t.dt}`;
      let leg = clientDay.get(k);
      if (!leg) {
        leg = { symbol: t.sym, investor: t.invRaw, date: t.dt, buyCr: 0, sellCr: 0, hasBlockBuy: false, hasBlockSell: false };
        clientDay.set(k, leg);
      }
      if (t.side === 'buy') { leg.buyCr += eff; if (hasBlock) leg.hasBlockBuy = true; }
      else { leg.sellCr += eff; if (hasBlock) leg.hasBlockSell = true; }
    }
    const clean = [];
    for (const leg of clientDay.values()) {
      const net = leg.buyCr - leg.sellCr;
      if (Math.abs(net) < 0.05) continue;
      const isBuy = net > 0;
      clean.push({
        symbol: leg.symbol,
        investor: leg.investor,
        date: leg.date,
        side: isBuy ? 'buy' : 'sell',
        valueCr: Math.abs(net),
        dealType: (isBuy ? leg.hasBlockBuy : leg.hasBlockSell) ? 'BLOCK' : 'BULK',
        nettedFlip: leg.buyCr > 0 && leg.sellCr > 0,
      });
    }
    return clean;
  }

  function loadLiveDeals(force = false) {
    if (!force && _liveDealsLoaded && _liveDeals) return Promise.resolve(_liveDeals);
    if (_liveDealsPromise) return _liveDealsPromise;
    if (typeof fetch !== 'function') return Promise.resolve(null);
    _liveDealsPromise = fetch('./data/live-deals.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (!d || !Array.isArray(d.rows)) return null;
        _dealsBySymCache = null;
        _liveDeals = d;
        _liveDealsLoaded = true;
        _dealSummaryCache.clear();
        _dealsBySymCache = null;
        if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bc-live-deals', { detail: { count: d.rows.length, windowEnd: d.window_end || '' } }));
        }
        return d;
      })
      .catch(() => null)
      .finally(() => { _liveDealsPromise = null; });
    return _liveDealsPromise;
  }

  let _dealsBySymCache = null;
  function getDealsBySym() {
    loadLiveDeals();
    if (!_liveDeals?.rows?.length) return new Map();
    if (_dealsBySymCache) return _dealsBySymCache;
    const rows = [..._liveDeals.rows].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.valueCr) || 0) - (Number(a.valueCr) || 0));
    const bySym = new Map();
    for (const d of rows) {
      const s = String(d.symbol || '').toUpperCase();
      if (!s) continue;
      if (!bySym.has(s)) bySym.set(s, []);
      bySym.get(s).push(d);
    }
    _dealsBySymCache = bySym;
    return bySym;
  }

  function getAllDeals() {
    loadLiveDeals();
    return Array.isArray(_liveDeals?.rows) ? _liveDeals.rows : [];
  }

  function getEventsSnapshot() {
    ensureLiveOverlays();
    const events = Array.isArray(_liveEvents?.events) ? _liveEvents.events : [];
    const bySym = new Map();
    for (const ev of events) {
      const s = String(ev?.symbol || '').toUpperCase();
      if (!s) continue;
      if (!bySym.has(s)) bySym.set(s, []);
      bySym.get(s).push(ev);
    }
    return { events, bySym };
  }

  let _chunkEnsurer = null;
  let _routeEnsurer = null;
  function setChunkLoaders(chunkFn, routeFn) {
    _chunkEnsurer = typeof chunkFn === 'function' ? chunkFn : null;
    _routeEnsurer = typeof routeFn === 'function' ? routeFn : null;
  }
  function ensureChunk(name) { return _chunkEnsurer ? _chunkEnsurer(name) : Promise.resolve(); }
  function ensureRoute(route) { return _routeEnsurer ? _routeEnsurer(route) : Promise.resolve(); }

  function getDealsState() {
    return {
      loaded: _liveDealsLoaded,
      count: _liveDeals?.rows?.length || 0,
      windowStart: _liveDeals?.window_start || '',
      windowEnd: _liveDeals?.window_end || '',
      checkedAt: _liveDeals?.checked_at_utc || '',
    };
  }

  function getAllDealSummaries(days = 30) {
    const d = Number(days) || 30;
    if (!_liveDeals?.rows?.length) {
      return { bySym: new Map(), windowEnd: '', cutoff: '', days: d };
    }
    let cached = _dealSummaryCache.get(d);
    if (!cached) {
      cached = summarizeDeals(_liveDeals.rows, { days: d, windowEnd: _liveDeals.window_end || '' });
      _dealSummaryCache.set(d, cached);
    }
    return cached;
  }

  function getDealSummary(symbol, days = 30) {
    if (!symbol) return null;
    const sym = String(symbol).trim().toUpperCase();
    return getAllDealSummaries(days).bySym.get(sym) || null;
  }

  function formatDealBadge(sum, compact = true) {
    if (!sum || !Number.isFinite(sum.netCr) || Math.abs(sum.netCr) < 0.5) return '';
    const isBuy = sum.netCr > 0;
    const abs = Math.abs(sum.netCr);
    const valTxt = abs >= 100 ? Math.round(abs).toLocaleString('en-IN') : abs.toFixed(1);
    const tipParts = [
      `Net ${isBuy ? 'Buy' : 'Sell'} ${isBuy ? '+' : '−'}₹${valTxt} cr`,
      sum.topBuyer ? `Top: ${sum.topBuyer} (₹${sum.topBuyerCr >= 10 ? Math.round(sum.topBuyerCr) : sum.topBuyerCr.toFixed(1)} cr)` : '',
      sum.latestBuyDate && isBuy ? `Latest buy: ${sum.latestBuyDate}` : sum.latestDate ? `Latest: ${sum.latestDate}` : '',
      sum.blockBuyCr > 0 ? `Block ₹${sum.blockBuyCr.toFixed(1)} cr` : '',
      sum.flipCount > 0 ? `${sum.flipCount} flip(s) netted` : '',
    ].filter(Boolean);
    const lbl = compact ? `${isBuy ? 'BLK +' : 'BLK −'}₹${valTxt}cr` : `${isBuy ? 'Buy +' : 'Sell −'}₹${valTxt}cr`;
    return `<span class="bc-pill ${isBuy ? 'pos' : 'neg'}" title="${esc(tipParts.join(' · '))}" style="font-size:9.5px;padding:1px 5px;white-space:nowrap">${lbl}</span>`;
  }

  function formatBlockBadge(sum, compact = true) {
    if (!sum || !sum.isMatchedBlock || !Number.isFinite(sum.blockBuyCr) || sum.blockBuyCr < 25) return '';
    const valTxt = sum.blockBuyCr >= 100 ? Math.round(sum.blockBuyCr).toLocaleString('en-IN') : sum.blockBuyCr.toFixed(1);
    const tipParts = [
      `Matched Block ₹${valTxt} cr (buyer ≈ seller, net ₹${sum.netCr.toFixed(1)} cr)`,
      sum.topBuyer ? `Top buyer: ${sum.topBuyer} (₹${sum.topBuyerCr >= 10 ? Math.round(sum.topBuyerCr) : sum.topBuyerCr.toFixed(1)} cr)` : '',
      sum.latestBuyDate ? `Date: ${sum.latestBuyDate}` : '',
    ].filter(Boolean);
    const lbl = compact ? `Block ₹${valTxt}cr` : `Match ₹${valTxt}cr`;
    return `<span class="bc-pill info" title="${esc(tipParts.join(' · '))}" style="font-size:9.5px;padding:1px 5px;white-space:nowrap">${lbl}</span>`;
  }

  function getMcapitalData() {
    if (_mcdCache) return _mcdCache;
    try {
      const el = document.getElementById('mcapitalData');
      _mcdCache = el ? JSON.parse(el.textContent || '{}') : {};
    } catch { _mcdCache = {}; }
    return _mcdCache;
  }

  let _fiiRawLen = -1;
  let _fiiParsed = null;
  // Query text can contain a ticker plus free text. Keep dots within names.
  function normalizeSearch(value) {
    return String(value || '').trim().replace(/([A-Za-z0-9&_-])\.(?:NS|BO)(?=\s|$)/gi, '$1');
  }

  // The browser may still have an older ownership archive cached during
  // deployment. Validate dates before overlays can replace a valid quarter.
  function eligibleHolding(row, cutoff) {
    if (!Array.isArray(row) || !/^\d{4}-(03-31|06-30|09-30|12-31)$/.test(row[0]) || row[0] > cutoff) return false;
    const filed = row[8];
    return !filed || (/^\d{4}-\d{2}-\d{2}$/.test(filed) && filed >= row[0] && filed <= cutoff);
  }

  function getMcSnapshot() {
    try {
      ensureLiveOverlays();
      const raw = document.getElementById('fiiOwnershipData')?.textContent || '';
      if (raw.length !== _fiiRawLen) {
        _fiiRawLen = raw.length;
        _fiiParsed = raw ? JSON.parse(raw) : null;
        _mergedMcCache = null;
      }
      const fiiData = _fiiParsed;
      const liveMc = window.__bcMc?.mc || (typeof mcFull !== 'undefined' ? mcFull : null);
      const liveDt = window.__bcMc?.date || (typeof mcDate !== 'undefined' ? mcDate : '');
      const cutoff = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
      const keyMatch = _mergedBaseKey &&
        _mergedBaseKey.m === liveMc?.m &&
        _mergedBaseKey.h === liveMc?.h &&
        _mergedBaseKey.q === liveMc?.q &&
        _mergedBaseKey.fii === fiiData &&
        _mergedBaseKey.live === _liveFund &&
        _mergedBaseKey.dt === liveDt &&
        _mergedBaseKey.cutoff === cutoff;
      if (_mergedMcCache && keyMatch) return _mergedMcCache;
      const baseH = { ...(fiiData?.h || {}), ...(liveMc?.h || {}) };
      for (const [sym, history] of Object.entries(baseH)) {
        const rows = Array.isArray(history) ? history.filter(row => eligibleHolding(row, cutoff)) : [];
        if (rows.length) baseH[sym] = rows;
        else delete baseH[sym];
      }
      const baseM = { ...(fiiData?.m || {}), ...(liveMc?.m || {}) };
      const baseQ = { ...(liveMc?.q || {}) };
      const baseDt = liveDt || fiiData?.date || '';
      const baseInd = Array.isArray(liveMc?.i) ? liveMc.i : [];
      if (!_liveFund) {
        _mergedBaseKey = { m: liveMc?.m, h: liveMc?.h, q: liveMc?.q, fii: fiiData, live: _liveFund, dt: liveDt, cutoff };
        _mergedMcCache = { h: baseH, m: baseM, q: baseQ, i: baseInd, pledge: {}, date: baseDt, ownershipArchive: null, liveMeta: null };
        return _mergedMcCache;
      }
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
        for (const r of prev) if (Array.isArray(r) && typeof r[0] === 'string' && r[0]) byQe.set(r[0], r);
        const incoming = Array.isArray(lh[0]) ? lh : [lh];
        for (const r of incoming) if (eligibleHolding(r, cutoff)) byQe.set(r[0], r); // Live official SHP XBRL wins on same/newer QE
        mergedH[sym] = [...byQe.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      }
      _mergedBaseKey = { m: liveMc?.m, h: liveMc?.h, q: liveMc?.q, fii: fiiData, live: _liveFund, dt: liveDt, cutoff };
      _mergedMcCache = {
        h: mergedH,
        m: baseM,
        q: mergedQ,
        i: baseInd,
        pledge: _liveFund.pledge || {},
        date: baseDt,
        xbrlMeta: _liveFund.meta || {},
        xbrlQ: _liveFund.q || {},
        statements: _liveFund.statements || {},
        ownershipArchive: _liveFund.ownership_archive || null,
        liveMeta: getLiveMeta().fundamentals,
      };
      return _mergedMcCache;
    } catch { return { h: {}, m: {}, q: {}, i: [], pledge: {}, date: '', liveMeta: null }; }
  }

  function getOwnershipDeltaMap() {
    const snap = getMcSnapshot();
    if (_ownDeltaCache && _ownDeltaSrc === snap) return _ownDeltaCache;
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
    _ownDeltaSrc = snap;
    _ownDeltaCache = out;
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
    if (typeof window !== 'undefined') window.BCHub?.updateBadge?.();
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
        ? [...new Set(patch.list.map(x => String(x || '').trim().toUpperCase()).filter(Boolean))].slice(0, 5000)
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

  let _snapCache = null;
  function snapshot() {
    const curMode = typeof mode !== 'undefined' ? mode : 'demo';
    const list = typeof metrics !== 'undefined' && Array.isArray(metrics) ? metrics : [];
    const seriesMap = typeof data !== 'undefined' && data ? data : {};
    const firstDate = list[0]?.date || '';
    const lastDate = list.length ? (list[list.length - 1]?.date || '') : '';
    const taxReady = typeof window !== 'undefined' && typeof window.BCGroups?.resolveTaxonomy === 'function' ? 1 : 0;
    const seriesCount = Object.keys(seriesMap).length;
    const now = Date.now();
    if (
      !_snapCache ||
      _snapCache.mode !== curMode ||
      _snapCache.list !== list ||
      _snapCache.len !== list.length ||
      _snapCache.firstDate !== firstDate ||
      _snapCache.lastDate !== lastDate ||
      _snapCache.seriesMap !== seriesMap ||
      _snapCache.seriesCount !== seriesCount ||
      _snapCache.taxReady !== taxReady ||
      now - _snapCache.at > 1500
    ) {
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
      _snapCache = {
        mode: curMode, list, len: list.length, firstDate, lastDate, seriesMap, seriesCount, taxReady, at: now,
        latest, active, metricsMap: new Map(list.map(x => [x.symbol, x])),
        breadth: { above20, above50, above200, highs, lows, regime, total: active.length },
        sectors, universe,
      };
    }
    return {
      mode: curMode,
      isDemo: curMode === 'demo',
      latest: _snapCache.latest,
      selected: typeof selected !== 'undefined' ? selected : '',
      metrics: list,
      active: _snapCache.active,
      metricsMap: _snapCache.metricsMap,
      series: sym => seriesMap[sym] || [],
      seriesMap,
      breadth: _snapCache.breadth,
      sectors: _snapCache.sectors,
      universe: _snapCache.universe,
      watchlist: getWatchlist(),
    };
  }

  let _extraIndex = null, _extraIndexLoaded = false, _extraIndexRetryAfter = 0, _extraIndexPromise = null, _openSeq = 0;
  function loadExtraCharts() {
    if (_extraIndexLoaded && _extraIndex) return Promise.resolve(_extraIndex);
    if (_extraIndexPromise) return _extraIndexPromise;
    if (Date.now() < _extraIndexRetryAfter) return Promise.resolve(null);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    _extraIndexPromise = fetch('./eod/extra-index.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d && d.schema === 1 && d.symbols && typeof d.symbols === 'object') {
          _extraIndex = d;
          _extraIndexLoaded = true;
          if (typeof window !== 'undefined') {
            window.__t1SetExtraIndex?.(d);
            window.dispatchEvent(new Event('bc-extra-ready'));
          }
          return d;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        if (!_extraIndexLoaded) _extraIndexRetryAfter = Date.now() + 60000;
        _extraIndexPromise = null;
      });
    return _extraIndexPromise;
  }
  function getExtraIndex() {
    return _extraIndex;
  }
  function getExtraChartMeta(rawSym) {
    const k = String(rawSym || '').trim().toUpperCase().replace(/\.NS$/i, '');
    return _extraIndex?.symbols?.[k] || (typeof window !== 'undefined' ? window.__t1ExtraMeta?.(k) : null) || null;
  }

  let _scanState = { status: 'idle', map: null, rows: [], version: '', latest: '', coverage: null, error: '', requestedFor: '', loaded: false };
  let _scanPromise = null;
  let _radarPresetPending = null;
  function getScanSnapshot() {
    return _scanState;
  }
  function loadScanSnapshot(force = false) {
    const target = typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version ? remoteSnapshot.version : '';
    if (_scanState.loaded && !force && (!target || _scanState.version === target || _scanState.requestedFor === target)) {
      return Promise.resolve(_scanState);
    }
    if (_scanPromise) return _scanPromise;
    if (typeof fetch !== 'function') return Promise.resolve(_scanState);
    _scanState = { ..._scanState, status: 'loading', error: '', requestedFor: target };
    _scanPromise = fetch('./eod/scan.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j?.schema === 't1-india-scan-v1' && Array.isArray(j.rows) && j.rows.length) {
          const m = new Map();
          for (const row of j.rows) {
            if (row?.symbol) m.set(String(row.symbol).toUpperCase(), row);
          }
          _scanState = {
            status: 'ready',
            map: m,
            rows: j.rows,
            version: j.version || '',
            latest: j.latest || '',
            coverage: j.coverage || null,
            error: '',
            requestedFor: target,
            loaded: true,
          };
        } else {
          _scanState = {
            ..._scanState,
            status: 'failed',
            map: null,
            rows: [],
            error: 'Invalid or empty scan.json',
            loaded: true,
          };
        }
      })
      .catch(err => {
        _scanState = {
          ..._scanState,
          status: 'failed',
          map: null,
          rows: [],
          error: err?.message || 'scan.json fetch failed',
          loaded: true,
        };
      })
      .finally(() => {
        _scanPromise = null;
        if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bc-scan-ready', { detail: { status: _scanState.status, latest: _scanState.latest, version: _scanState.version } }));
        }
      });
    return _scanPromise;
  }
  function openRadarPreset(preset) {
    _radarPresetPending = preset && typeof preset === 'object' ? { ...preset } : null;
    if (typeof window !== 'undefined') window.BCHub?.open('radar');
  }
  function consumeRadarPreset() {
    const p = _radarPresetPending;
    _radarPresetPending = null;
    return p;
  }

  function openStock(rawSym, opts = {}) {
    const sym = String(rawSym || '').trim().toUpperCase().replace(/\.NS$/i, '');
    if (!sym) return;
    ++_openSeq;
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
      ctx.set({ symbol: sym, list: [sym], label: '', originRoute: curRoute, originTitle: '' });
    }

    const inTape = snap.metricsMap.has(sym);
    const extraMeta = !inTape ? getExtraChartMeta(sym) : null;
    const want = opts.targetRoute || (curRoute === 'hub' && !opts.forceChart ? 'hub' : 'scan');

    if (want === 'scan' && !inTape && extraMeta && typeof window !== 'undefined' && typeof window.__t1OpenExtraChart === 'function') {
      window.BCHub?.close();
      window.__t1OpenExtraChart(sym, extraMeta);
      window.studio?.view('scan');
      if (matchMedia('(max-width:760px)').matches) {
        document.querySelector('.mobiletabs [data-mobile="chart"]')?.click();
      }
      return;
    }
    if (want === 'scan' && !inTape && !extraMeta && !_extraIndexLoaded && typeof window !== 'undefined') {
      const seq = ++_openSeq;
      loadExtraCharts().then(idx => {
        if (seq !== _openSeq) return;
        if (idx?.symbols?.[sym] && typeof window.__t1OpenExtraChart === 'function') {
          openStock(sym, { ...opts, targetRoute: 'scan', forceChart: true, keepCtx: true });
        } else {
          const hubMod = modules.hub;
          if (hubMod?.openCompany) hubMod.openCompany(sym);
          else {
            ensureRoute('hub').then(() => modules.hub?.openCompany?.(sym));
            window.BCHub?.open('hub');
          }
          toast(sym + ' opened in Research Hub (no NSE EOD chart history found for this symbol).', 'info');
        }
      });
      return;
    }
    if (want === 'hub' || (!inTape && want === 'scan')) {
      const hubMod = modules.hub;
      if (hubMod?.openCompany) hubMod.openCompany(sym);
      else {
        ensureRoute('hub').then(() => modules.hub?.openCompany?.(sym));
        if (typeof window !== 'undefined') window.BCHub?.open('hub');
      }
      if (!inTape && want === 'scan') {
        toast(sym + ' opened in Research Hub (no NSE EOD chart history found for this symbol).', 'info');
      }
      return;
    }
    if (want === 'compare') {
      if (modules.compare?.addSymbol) {
        modules.compare.addSymbol(sym);
        if (typeof window !== 'undefined') window.BCHub?.open('compare');
      } else {
        ensureRoute('compare').then(() => {
          modules.compare?.addSymbol?.(sym);
          if (typeof window !== 'undefined') window.BCHub?.open('compare');
        });
      }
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
        try {
          requestAnimationFrame(() => {
            const chartTarget = document.querySelector('.charthead') || document.getElementById('chart');
            chartTarget?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
          });
        } catch {}
      }
    }
  }

  function sparkSVG(bars, width = 76, height = 22) {
    if (!Array.isArray(bars) || bars.length < 5) return '';
    // Both OHLCV bars and the compact groups feed's closing-price series.
    const v = bars.slice(-26).map(r => Array.isArray(r) ? r[4] : r).filter(finite);
    if (v.length < 3) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    const span = hi - lo || 1;
    const pts = v.map((n, i) => ((i * (width - 4)) / (v.length - 1) + 2).toFixed(1) + ',' + (height - 3 - ((n - lo) / span) * (height - 6)).toFixed(1)).join(' ');
    const up = v[v.length - 1] >= v[0];
    return `<svg class="bc-spark ${up ? 'bc-pos' : 'bc-neg'}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/></svg>`;
  }

  const modules = {};
  return {
    normalizeSearch, finite, mean, median, esc, fmt, fmtSigned, fmtCr, fmtINR, clsSign,
    returnsFromBars, dailyReturnMap, pearson, correlationMatrix, normalizeSeries,
    maxDrawdown, tradeMetrics, calcIndianCharges, positionSize,
    computeSectorRotation, evaluateRule, evaluateAlert,
    readStore, writeStore, downloadFile, toCSV, toast,
    getMcapitalData, getMcSnapshot, getOwnershipDeltaMap,
    ensureLiveOverlays, getLiveEvents, getLiveFundamentals, getLiveMeta, loadExtraCharts, getExtraIndex, getExtraChartMeta,
    loadScanSnapshot, getScanSnapshot, openRadarPreset, consumeRadarPreset,
    getEventsSnapshot, getDealsBySym, getAllDeals, ensureChunk, ensureRoute, setChunkLoaders,
    summarizeDeals, dedupeDeals, loadLiveDeals, getDealsState, getAllDealSummaries, getDealSummary, formatDealBadge, formatBlockBadge,
    getWatchlist, addToWatchlist, snapshot, ctx, openStock, sparkSVG,
    register(id, mod) { modules[id] = mod; },
    getModule(id) { return modules[id]; },
    modules,
  };
});
