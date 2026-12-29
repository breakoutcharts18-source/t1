/* Suite 1: Sector Rotation, Industry Heatmap & Relative-Strength Rankings */
(() => {
  'use strict';
  const BC = window.BC;
  let state = { metric: 'r21', sortKey: 'r21', sortDir: -1, selectedSector: '', quadrantFilter: 'all', matrixMode: 'grid' };

  function tileColor(val, metric) {
    const dark = document.documentElement.dataset.theme === 'dark';
    if (!BC.finite(val)) {
      return dark ? 'background:#1e2933;color:#93a7b8' : 'background:#e8eef2;color:#586c7b';
    }
    let norm = 0;
    if (metric === 'rs' || metric === 'above50') norm = (val - 50) / 40;
    else if (metric === 'r1') norm = val / 3.5;
    else if (metric === 'r5') norm = val / 7;
    else if (metric === 'r21') norm = val / 15;
    else norm = val / 28;
    norm = Math.max(-1, Math.min(1, norm));
    if (dark) {
      if (norm >= 0) {
        const a = 0.16 + norm * 0.44;
        return `background:rgba(32,201,151,${a.toFixed(2)});color:${norm > 0.42 ? '#f0fdf9' : '#d8f5ec'};border-color:rgba(32,201,151,0.26)`;
      } else {
        const a = 0.16 + Math.abs(norm) * 0.44;
        return `background:rgba(241,109,120,${a.toFixed(2)});color:${norm < -0.42 ? '#fff1f2' : '#f8d7dc'};border-color:rgba(241,109,120,0.26)`;
      }
    } else {
      if (norm >= 0) {
        const l = Math.round(93 - norm * 48);
        const s = Math.round(35 + norm * 32);
        return `background:hsl(160 ${s}% ${l}%);color:${norm > 0.48 ? '#ffffff' : '#0b382b'};border-color:hsl(160 ${s}% ${Math.max(25, l - 8)}%)`;
      } else {
        const m = Math.abs(norm);
        const l = Math.round(94 - m * 46);
        const s = Math.round(42 + m * 28);
        return `background:hsl(352 ${s}% ${l}%);color:${m > 0.48 ? '#ffffff' : '#4e121a'};border-color:hsl(352 ${s}% ${Math.max(28, l - 8)}%)`;
      }
    }
  }

  function formatMetric(g, metric) {
    if (metric === 'rs') return BC.finite(g.rs) ? 'RS ' + BC.fmt(g.rs, 0) : '—';
    if (metric === 'above50') return BC.finite(g.above50) ? BC.fmt(g.above50, 0) + '%' : '—';
    return BC.fmtSigned(g[metric], 1, '%');
  }

  function rrgSVG(sectors, selectedName) {
    const W = 540, H = 370, pad = { l: 46, r: 22, t: 22, b: 36 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const pts = sectors.flatMap(g => g.trail.map(t => t));
    const maxDX = Math.max(8, ...pts.map(p => Math.abs(p.ratio - 100))) * 1.15;
    const maxDY = Math.max(8, ...pts.map(p => Math.abs(p.mom - 100))) * 1.15;
    const xOf = v => pad.l + ((v - (100 - maxDX)) / (2 * maxDX)) * iw;
    const yOf = v => pad.t + ih - ((v - (100 - maxDY)) / (2 * maxDY)) * ih;
    const cx = xOf(100), cy = yOf(100);
    const dark = document.documentElement.dataset.theme === 'dark';
    const qFill = {
      lead: dark ? 'rgba(32,201,151,0.07)' : 'rgba(13,148,136,0.07)',
      imp: dark ? 'rgba(72,191,255,0.07)' : 'rgba(2,132,199,0.06)',
      weak: dark ? 'rgba(234,185,107,0.07)' : 'rgba(161,98,7,0.06)',
      lag: dark ? 'rgba(241,109,120,0.07)' : 'rgba(200,62,77,0.06)',
    };
    const dotCol = { Leading: dark ? '#10b981' : '#0d9488', Improving: dark ? '#f4f4f5' : '#0284c7', Weakening: dark ? '#f59e0b' : '#a16207', Lagging: dark ? '#f43f5e' : '#c83e4d' };
    const gridCol = dark ? '#253243' : '#cfdbe4';
    const textCol = dark ? '#91a0b3' : '#5a6b80';
    const inkCol = dark ? '#e4e4e7' : '#0f172a';

    // Place labels with a 2D collision check. The old renderer only compared
    // endpoint x/y values, so dense sectors around the neutral crosshair stacked
    // their names on top of one another.
    const labelBoxes = [];
    const nodeData = sectors.slice(0, 28).map(g => {
      const end = g.trail[g.trail.length - 1];
      const ex = xOf(end.ratio), ey = yOf(end.mom);
      return { g, ex, ey, selected: g.name === selectedName };
    }).sort((a, b) => {
      if (a.selected !== b.selected) return a.selected ? -1 : 1;
      const da = Math.hypot(a.ex - cx, a.ey - cy);
      const db = Math.hypot(b.ex - cx, b.ey - cy);
      return db - da;
    });
    const nodes = nodeData.map(({ g, ex, ey, selected }) => {
      const active = !selectedName || selected;
      const col = dotCol[g.quadrant];
      const op = active ? 1 : 0.62;
      const trailPts = g.trail.map(p => xOf(p.ratio).toFixed(1) + ',' + yOf(p.mom).toFixed(1)).join(' ');
      const start = g.trail[0];
      const r = selected ? 7 : 5;
      const shortName = g.name.length > 22 ? g.name.slice(0, 21) + '…' : g.name;
      const textW = Math.max(28, shortName.length * 5.9);
      const gap = 9;
      const candidates = [];
      // Try both sides of the point and progressively wider vertical offsets.
      for (const dy of [0, -14, 14, -28, 28, -42, 42, -56, 56, -70, 70, -84, 84]) {
        candidates.push({ x: ex + gap, y: ey + 4 + dy, anchor: 'start', left: ex + gap, right: ex + gap + textW });
        candidates.push({ x: ex - gap, y: ey + 4 + dy, anchor: 'end', left: ex - gap - textW, right: ex - gap });
      }
      let chosen = null;
      for (const c of candidates) {
        const top = c.y - 9, bottom = c.y + 3;
        if (c.left < pad.l + 4 || c.right > pad.l + iw - 4 || top < pad.t + 22 || bottom > pad.t + ih - 17) continue;
        const collision = labelBoxes.some(b => c.left < b.right + 3 && c.right + 3 > b.left && top < b.bottom + 2 && bottom + 2 > b.top);
        if (!collision) { chosen = { ...c, top, bottom }; break; }
      }
      // Keep the chart legible when the neutral cluster is exceptionally dense:
      // retain every node/tooltip, but only label nodes that have clear space.
      if (chosen) labelBoxes.push({ left: chosen.left, right: chosen.right, top: chosen.top, bottom: chosen.bottom });
      const label = chosen ? `<text x="${chosen.x.toFixed(1)}" y="${chosen.y.toFixed(1)}" text-anchor="${chosen.anchor}" font-size="${selected ? 10.8 : 9.8}" font-weight="${selected ? 700 : 560}" fill="${inkCol}" style="paint-order:stroke;stroke:${dark ? '#050506' : '#ffffff'};stroke-width:3.5px;stroke-linejoin:round">${BC.esc(shortName)}</text>` : '';
      const leader = chosen && Math.abs(chosen.y - (ey + 4)) > 18
        ? `<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${chosen.x.toFixed(1)}" y2="${(chosen.y - 3).toFixed(1)}" stroke="${col}" stroke-width="0.8" opacity="0.55"/>`
        : '';
      return `<g class="bc-rrg-node" data-sector="${BC.esc(g.name)}" style="cursor:pointer;opacity:${op}">
        <polyline points="${trailPts}" fill="none" stroke="${col}" stroke-width="${selected ? 2.4 : 1.5}" stroke-dasharray="${selected ? '' : '3,2'}"/>
        <circle cx="${xOf(start.ratio).toFixed(1)}" cy="${yOf(start.mom).toFixed(1)}" r="2.2" fill="${col}" opacity="0.65"/>
        <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="${r}" fill="${col}" stroke="${dark ? '#050506' : '#fff'}" stroke-width="1.6"/>
        ${leader}${label}
        <title>${BC.esc(g.name)} (${g.quadrant}) · RS-Ratio ${BC.fmt(g.rsRatio, 1)} · RS-Mom ${BC.fmt(g.rsMom, 1)} · ${g.n} stocks</title>
      </g>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Relative rotation graph comparing sector RS-Ratio and RS-Momentum">
      <rect x="${cx}" y="${pad.t}" width="${pad.l + iw - cx}" height="${cy - pad.t}" fill="${qFill.lead}"/>
      <rect x="${pad.l}" y="${pad.t}" width="${cx - pad.l}" height="${cy - pad.t}" fill="${qFill.imp}"/>
      <rect x="${cx}" y="${cy}" width="${pad.l + iw - cx}" height="${pad.t + ih - cy}" fill="${qFill.weak}"/>
      <rect x="${pad.l}" y="${cy}" width="${cx - pad.l}" height="${pad.t + ih - cy}" fill="${qFill.lag}"/>
      <rect x="${pad.l}" y="${pad.t}" width="${iw}" height="${ih}" fill="none" stroke="${gridCol}"/>
      <line x1="${cx}" y1="${pad.t}" x2="${cx}" y2="${pad.t + ih}" stroke="${textCol}" stroke-width="1.1" stroke-dasharray="4,3"/>
      <line x1="${pad.l}" y1="${cy}" x2="${pad.l + iw}" y2="${cy}" stroke="${textCol}" stroke-width="1.1" stroke-dasharray="4,3"/>
      <text x="${pad.l + iw - 6}" y="${pad.t + 15}" text-anchor="end" font-size="10.5" font-weight="700" fill="${dotCol.Leading}">LEADING</text>
      <text x="${pad.l + 6}" y="${pad.t + 15}" font-size="10.5" font-weight="700" fill="${dotCol.Improving}">IMPROVING</text>
      <text x="${pad.l + iw - 6}" y="${pad.t + ih - 7}" text-anchor="end" font-size="10.5" font-weight="700" fill="${dotCol.Weakening}">WEAKENING</text>
      <text x="${pad.l + 6}" y="${pad.t + ih - 7}" font-size="10.5" font-weight="700" fill="${dotCol.Lagging}">LAGGING</text>
      <text x="${pad.l + iw / 2}" y="${H - 9}" text-anchor="middle" font-size="11" fill="${textCol}">RS-Ratio (vs universe median = 100)</text>
      <text x="14" y="${pad.t + ih / 2}" text-anchor="middle" font-size="11" fill="${textCol}" transform="rotate(-90 14 ${pad.t + ih / 2})">RS-Momentum (100 = neutral)</text>
      ${nodes}
    </svg>`;
  }

  let _srvFetching = false;
  function ensureGroupsForSectors(snap) {
    if (snap.isDemo || (window.BCGroupsServer && (!snap.latest || window.BCGroupsServer.latest === snap.latest)) || _srvFetching || typeof fetch !== 'function') return;
    _srvFetching = true;
    fetch('./eod/groups.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 1 && Array.isArray(j.sectors)) {
          const stockBySym = new Map((j.matrix?.stocks || []).map(s => [s.symbol, { ...s, p30: j.sparks?.[s.symbol] || null }]));
          const hyd = arr => (arr || []).map(b => ({ ...b, members: Array.isArray(b.members) ? b.members : (b.memberSyms || []).map(sym => stockBySym.get(sym)).filter(Boolean) }));
          window.BCGroupsServer = { ...j, groups: hyd(j.groups), sectors: hyd(j.sectors), matrix: { ...j.matrix, stocks: [...stockBySym.values()] } };
          window.dispatchEvent(new CustomEvent('bc-groups-ready', { detail: { latest: j.latest, version: j.version } }));
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'sectors') render(hv);
        }
      })
      .catch(() => {})
      .finally(() => { _srvFetching = false; });
  }

  function render(host) {
    const snap = BC.snapshot();
    ensureGroupsForSectors(snap);
    let allSectors = snap.sectors;
    const srv = !snap.isDemo ? window.BCGroupsServer : null;
    if (srv && Array.isArray(srv.sectors) && srv.sectors.length && (!snap.latest || !srv.latest || srv.latest === snap.latest)) {
      const rrgByName = new Map((srv.rrgSectors || []).map(r => [r.name, r]));
      const rawU21 = srv.benchByH?.['1m'];
      const u21 = BC.finite(rawU21) ? (srv.benchByHUnit === 'pct' ? rawU21 : rawU21 * 100) : snap.universe.med21;
      allSectors = srv.sectors.map(s => {
        const rrg = rrgByName.get(s.name);
        const members = (s.members || []).map(m => {
          const live = snap.metricsMap?.get(m.symbol) || {};
          return { ...live, ...m, ret21: m.r21 };
        });
        const sortedMs = [...members].sort((a, b) => (b.rs ?? -1) - (a.rs ?? -1));
        const trail = rrg?.tail?.length ? rrg.tail.map(p => ({ ratio: p.x, mom: p.y })) : [];
        return {
          name: s.name,
          rank: s.rank,
          n: s.numStocks,
          r1: s.r1,
          r5: s.r5,
          r21: s.r21,
          r63: s.r63,
          r126: s.r126,
          excess21: BC.finite(s.r21) && BC.finite(u21) ? s.r21 - u21 : NaN,
          rs: s.medRs ?? s.avgRs,
          above20: members.length ? members.filter(m => BC.finite(snap.metricsMap?.get(m.symbol)?.s20) && m.close > snap.metricsMap.get(m.symbol).s20).length / members.length * 100 : NaN,
          above50: s.above50,
          above200: members.length ? members.filter(m => BC.finite(snap.metricsMap?.get(m.symbol)?.s200) && m.close > snap.metricsMap.get(m.symbol).s200).length / members.length * 100 : NaN,
          adv: s.adv,
          dec: s.dec,
          pctAdv: s.numStocks ? (s.adv / s.numStocks) * 100 : 0,
          move1w: s.rank_change_1w,
          move1m: s.rank_change_1m,
          move3m: s.rank_change_3m,
          move6m: s.rank_change_6m,
          rsRatio: rrg?.current?.x ?? NaN,
          rsMom: rrg?.current?.y ?? NaN,
          quadrant: rrg?.quadrant || 'Insufficient history',
          trail,
          breakoutCount: members.filter(m => m.triggered || m.ready || m.vcp).length,
          near52Count: members.filter(m => BC.finite(m.near) && m.near >= -5).length,
          volExpCount: members.filter(m => BC.finite(m.rvol) && m.rvol >= 1.5).length,
          leaders: sortedMs.slice(0, 3),
          laggards: sortedMs.slice(-3).reverse(),
          members: sortedMs,
        };
      });
    }
    const finite = BC.finite;
    const medNum = arr => {
      const s = arr.filter(finite).sort((a, b) => a - b);
      if (!s.length) return NaN;
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };
    const meanNum = arr => {
      const f = arr.filter(finite);
      return f.length ? f.reduce((s, v) => s + v, 0) / f.length : NaN;
    };
    const mc = BC.getMcSnapshot ? BC.getMcSnapshot() : null;
    const lf = BC.getLiveFundamentals ? BC.getLiveFundamentals() : null;
    const dealsRaw = BC.getAllDeals ? BC.getAllDeals() : [];
    const dealsAgg = window.BCInstitutional?.computeNetDirectionalDeals ? window.BCInstitutional.computeNetDirectionalDeals(dealsRaw, { windowDays: 90, refDate: snap.latest }) : null;
    const eaCache = new Map();
    const getEa = sym => {
      if (!window.BCEarnings?.analyzeCompany || (!mc && !lf)) return null;
      if (!eaCache.has(sym)) eaCache.set(sym, window.BCEarnings.analyzeCompany(sym, { mc, liveFundamentals: lf }));
      return eaCache.get(sym);
    };

    // Enrich each group with 10D return, RS>=80%, near-52W%, avg earnings & inst delta, completed breakout rate, 6 states & top picks
    allSectors = allSectors.map(g => {
      const members = Array.isArray(g.members) ? g.members : [];
      const r10Vals = [];
      const eaRev = [], eaAccList = [], instDeltas = [];
      let rs80Cnt = 0, near15Cnt = 0, dist5Cnt = 0;
      let boSample = 0, boHold = 0;
      const setupCands = [], riskDefCands = [], instCands = [];

      for (const m of members) {
        const ms = snap.metricsMap?.get(m.symbol) || m;
        if (finite(ms.rs) && ms.rs >= 80) rs80Cnt++;
        if (finite(ms.near) && ms.near >= -15) near15Cnt++;
        const ser = snap.series ? snap.series(m.symbol) : null;
        if (Array.isArray(ser) && ser.length >= 12) {
          const c0 = ser.at(-1)?.[4], c10 = ser.at(-11)?.[4];
          if (c0 > 0 && c10 > 0) r10Vals.push(((c0 / c10) - 1) * 100);
          // Recent completed 5D breakout follow-through across last 40 bars
          for (let i = Math.max(21, ser.length - 45); i < ser.length - 5; i++) {
            let p20 = -Infinity;
            for (let q = i - 20; q < i; q++) if (ser[q][2] > p20) p20 = ser[q][2];
            if (ser[i][4] >= p20 && ser[i][4] <= p20 * 1.05 && ser[i - 1][4] < p20) {
              boSample++;
              let held = true;
              for (let k = i + 1; k <= i + 5; k++) if (ser[k][4] < p20 * 0.99) { held = false; break; }
              if (held) boHold++;
              break;
            }
          }
          // Count dist days in recent 10 bars
          let dist10 = 0;
          for (let k = Math.max(1, ser.length - 10); k < ser.length; k++) {
            if (ser[k][4] < ser[k - 1][4] * 0.998 && ser[k][5] > ser[k - 1][5]) dist10++;
          }
          if (dist10 >= 4) dist5Cnt++;
        }
        const ea = getEa(m.symbol);
        if (ea) {
          if (finite(ea.growth?.revYoy)) eaRev.push(ea.growth.revYoy);
          if (ea.acceleration?.epsAccelerating || ea.acceleration?.salesAccelerating) eaAccList.push(1);
          else if (ea.latestQuarter) eaAccList.push(0);
        }
        if (window.BCInstitutional?.analyzeSymbol) {
          const inst = window.BCInstitutional.analyzeSymbol(m.symbol, { mc, liveFundamentals: lf, dealsMap: dealsAgg?.bySymbol, stockMeta: ms });
          if (finite(inst.combInstDelta1Q)) instDeltas.push(inst.combInstDelta1Q);
          if (['Verified institutional accumulation', 'Sustained accumulation', 'Potential early accumulation'].includes(inst.classification)) {
            instCands.push({ symbol: m.symbol, cls: inst.classification, delta: inst.combInstDelta1Q });
          }
        }
        if (window.BCAplus?.evaluateStock && Array.isArray(ser) && ser.length >= 60) {
          const ap = window.BCAplus.evaluateStock(m.symbol, {
            tech: ms,
            bars: ser,
            rawBars: ser,
            mc,
            liveFundamentals: lf,
            earnings: ea,
            sectorInfo: g,
          });
          if (ap && ap.aplusEligible !== false) {
            setupCands.push({ symbol: m.symbol, score: ap.score, stage: ap.stage, riskPct: ap.trueRiskPct });
            if (['NEAR PIVOT', 'CONFIRMED BREAKOUT', 'RETEST'].includes(ap.stage) && finite(ap.trueRiskPct)) {
              riskDefCands.push({ symbol: m.symbol, riskPct: ap.trueRiskPct, score: ap.score, stage: ap.stage });
            }
          }
        }
      }

      const nCnt = members.length || g.n || 1;
      const r10 = medNum(r10Vals);
      const pctRs80 = (rs80Cnt / nCnt) * 100;
      const pctNear52 = (near15Cnt / nCnt) * 100;
      const avgRevYoy = meanNum(eaRev);
      const pctEpsAccel = eaAccList.length ? (eaAccList.filter(x => x === 1).length / eaAccList.length) * 100 : NaN;
      const avgInstDelta = meanNum(instDeltas);
      const breakoutFreqPct = (Number(g.breakoutCount || 0) / nCnt) * 100;
      const boSuccessRate = boSample >= 2 ? (boHold / boSample) * 100 : NaN;
      const relMom = (finite(g.r5) ? g.r5 : 0) + (finite(r10) ? r10 : 0) * 0.5 - (snap.universe.med5 || 0);

      // 6 Phase-6 classifications
      let phase6State = 'Weakening industries';
      if ((g.quadrant === 'Weakening' || (finite(g.r63) && g.r63 > 8 && finite(g.r10 ?? r10) && (g.r10 ?? r10) < 0)) && ((dist5Cnt / nCnt) >= 0.25 || (finite(avgInstDelta) && avgInstDelta < -0.3) || (finite(g.r21) && g.r21 < -2))) {
        phase6State = 'Industries showing distribution';
      } else if (g.quadrant === 'Leading' && (g.above50 || 0) >= 55 && pctRs80 >= 30) {
        phase6State = 'Established leaders';
      } else if (g.quadrant === 'Improving' || ((finite(r10) && r10 > 2 || finite(g.r5) && g.r5 > 1.5) && (g.r63 || 0) < 12 && (g.rsMom || 100) >= 100 && (g.move1w || 0) > 0)) {
        phase6State = (finite(g.r63) && g.r63 < -6) ? 'Oversold recoveries' : 'Emerging industries';
      } else if ((g.rsRatio || 100) >= 99 && (g.rsMom || 100) >= 100 && (g.above50 || 0) >= 48) {
        phase6State = 'Strengthening industries';
      } else if (finite(g.r126) && g.r126 < -8 && finite(g.r5) && g.r5 > 1) {
        phase6State = 'Oversold recoveries';
      } else if (g.quadrant === 'Lagging' && ((dist5Cnt / nCnt) >= 0.2 || (finite(avgInstDelta) && avgInstDelta < -0.2))) {
        phase6State = 'Industries showing distribution';
      }

      const estLeader = [...members].filter(m => finite(m.rs)).sort((a, b) => b.rs - a.rs)[0] || g.leaders?.[0] || null;
      const emgLeader = [...members].filter(m => finite(snap.metricsMap?.get(m.symbol)?.rsDelta21 ?? m.r21)).sort((a, b) => (snap.metricsMap?.get(b.symbol)?.rsDelta21 ?? b.r21 ?? -99) - (snap.metricsMap?.get(a.symbol)?.rsDelta21 ?? a.r21 ?? -99))[0] || null;
      const bestGrowthCand = [...members].map(m => ({ m, ea: getEa(m.symbol) })).filter(x => x.ea && finite(x.ea.growth?.epsYoy)).sort((a, b) => b.ea.growth.epsYoy - a.ea.growth.epsYoy)[0] || null;
      setupCands.sort((a, b) => b.score - a.score);
      riskDefCands.sort((a, b) => a.riskPct - b.riskPct || b.score - a.score);
      instCands.sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0));

      return {
        ...g,
        r10,
        relMom,
        pctRs80,
        pctNear52,
        avgRevYoy,
        pctEpsAccel,
        avgInstDelta,
        breakoutFreqPct,
        boSuccessRate,
        boSample,
        phase6State,
        estLeader,
        emgLeader,
        bestGrowth: bestGrowthCand ? { symbol: bestGrowthCand.m.symbol, epsYoy: bestGrowthCand.ea.growth.epsYoy } : null,
        bestSetup: setupCands[0] || null,
        bestRiskDef: riskDefCands[0] || null,
        instPick: instCands[0] || null,
      };
    });

    const p6Filter = state.p6Filter || 'all';
    const filtered = allSectors.filter(g => {
      if (state.quadrantFilter !== 'all' && g.quadrant !== state.quadrantFilter) return false;
      if (p6Filter !== 'all' && g.phase6State !== p6Filter) return false;
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      if (state.sortKey === 'name') return state.sortDir * a.name.localeCompare(b.name);
      const af = BC.finite(a[state.sortKey]), bf = BC.finite(b[state.sortKey]);
      if (!af && !bf) return 0;
      if (!af) return 1;
      if (!bf) return -1;
      return state.sortDir * (a[state.sortKey] - b[state.sortKey]);
    });
    const activeSector = allSectors.find(g => g.name === state.selectedSector) || sorted[0] || null;
    const rrgSectors = allSectors.filter(g => Array.isArray(g.trail) && g.trail.length >= 2);
    const qOrder = q => { const i = ['Leading','Improving','Weakening','Lagging'].indexOf(q); return i < 0 ? 4 : i; };
    const matrixSorted = state.matrixMode === 'clusters' ? [...allSectors].sort((a,b) => qOrder(a.quadrant)-qOrder(b.quadrant) || (BC.finite(a.rank)?a.rank:1e9)-(BC.finite(b.rank)?b.rank:1e9)) : allSectors;
    const qCounts = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0, 'Insufficient history': 0 };
    for (const g of allSectors) qCounts[g.quadrant]++;
    const p6Counts = {};
    for (const g of allSectors) p6Counts[g.phase6State] = (p6Counts[g.phase6State] || 0) + 1;
    const earlyImprovingIndustries = allSectors.filter(g => ['Emerging industries', 'Strengthening industries'].includes(g.phase6State)).sort((a, b) => (b.move1w || 0) - (a.move1w || 0) || b.relMom - a.relMom).slice(0, 6);
    const counterSectorStrong = [];
    for (const g of allSectors) {
      if (!['Weakening industries', 'Industries showing distribution'].includes(g.phase6State)) continue;
      for (const m of g.members || []) {
        const ms = snap.metricsMap?.get(m.symbol) || m;
        if (finite(ms.rs) && ms.rs >= 82 && finite(ms.s50) && ms.close > ms.s50 && (ms.r21 ?? 0) > 2) {
          counterSectorStrong.push({ symbol: m.symbol, sector: g.name, sectorState: g.phase6State, rs: ms.rs, r21: ms.r21, sectorR21: g.r21 });
        }
      }
    }
    counterSectorStrong.sort((a, b) => b.rs - a.rs);
    const metricLabels = { r1: '1D Median %', r5: '5D Median %', r10: '10D Median %', r21: '21D Median %', r63: '63D Median %', rs: 'Median RS', above50: '% Above 50 DMA' };

    if (!allSectors.length) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Market Structure</div><h1>Sector Rotation &amp; Heatmap</h1></div></div>
        <div class="bc-empty">Sector labels are still loading or fewer than two stocks share a group. Sync EOD prices or open Sample prices to explore sector rotation.</div>
      </div>`;
      return;
    }

    const qPill = q => q === 'Leading' ? 'pos' : q === 'Improving' ? 'info' : q === 'Weakening' ? 'warn' : 'neg';
    const p6Pill = s => s === 'Established leaders' ? 'pos' : (s === 'Emerging industries' || s === 'Strengthening industries') ? 'info' : s === 'Oversold recoveries' ? 'warn' : 'neg';
    const arrow = key => (state.sortKey === key ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '');

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Market Structure ${snap.isDemo ? '· Sample groups' : '· ' + BC.esc(snap.latest)}</div>
          <h1>Sector Rotation &amp; RS Rankings</h1>
          <p class="bc-sub">Cross-sectional industry-group rankings across 5D/10D/21D/63D/126D horizons, RS≥80 concentration, earnings &amp; SHP ownership shifts, completed breakout rates, and emerging leadership discovery across ${snap.universe.count} active symbols.</p>
        </div>
        <div class="bc-head-actions">
          <button class="bc-btn primary" id="bcSecOpenGroups">Groups · RRG · Matrix · Map →</button>
          <button class="bc-btn" id="bcSecCsv">Export CSV</button>
          <button class="bc-btn" id="bcSecCompareTop">Compare top leaders</button>
        </div>
      </div>

      ${snap.isDemo ? `<div class="bc-note info">Showing deterministic sample sector groupings for the bundled demo universe. Click <strong>Sync</strong> in the header to load real NSE EOD histories and live sector mappings.</div>` : ''}

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Universe 21D Median</small><strong class="${BC.clsSign(snap.universe.med21)}">${BC.fmtSigned(snap.universe.med21, 1, '%')}</strong><span>5D: ${BC.fmtSigned(snap.universe.med5, 1, '%')}</span></div>
        <div class="bc-kpi"><small>Leading / Strengthening</small><strong class="bc-pos">${(p6Counts['Established leaders'] || 0)} / ${(p6Counts['Strengthening industries'] || 0)}</strong><span>High RS≥80% &amp; breadth</span></div>
        <div class="bc-kpi"><small>Emerging / Recoveries</small><strong style="color:var(--bc-info)">${(p6Counts['Emerging industries'] || 0)} / ${(p6Counts['Oversold recoveries'] || 0)}</strong><span>Turning up early</span></div>
        <div class="bc-kpi"><small>Weakening / Distribution</small><strong class="bc-neg">${(p6Counts['Weakening industries'] || 0)} / ${(p6Counts['Industries showing distribution'] || 0)}</strong><span>Losing relative velocity</span></div>
        <div class="bc-kpi"><small>Market Above 50 DMA</small><strong>${BC.fmt(snap.breadth.above50, 0)}%</strong><span>20D: ${BC.fmt(snap.breadth.above20, 0)}% · 200D: ${BC.fmt(snap.breadth.above200, 0)}%</span></div>
      </div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Early Improving Industries (Before Consensus)</h2>
            <span class="bc-panel-meta">Emerging &amp; Strengthening groups turning up early</span>
          </div>
          ${earlyImprovingIndustries.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Industry</th><th>State</th><th class="num">5D%</th><th class="num">10D%</th><th class="num">RS≥80</th><th class="num">Avg EPS/Rev</th><th>Emerging Pick</th></tr></thead>
            <tbody>${earlyImprovingIndustries.map(g => `<tr data-sector="${BC.esc(g.name)}" style="cursor:pointer">
              <td><strong>${BC.esc(g.name)}</strong></td>
              <td><span class="bc-pill ${p6Pill(g.phase6State)}">${BC.esc(g.phase6State)}</span></td>
              <td class="num ${BC.clsSign(g.r5)}">${BC.fmtSigned(g.r5, 1, '%')}</td>
              <td class="num ${BC.clsSign(g.r10)}">${BC.finite(g.r10) ? BC.fmtSigned(g.r10, 1, '%') : '—'}</td>
              <td class="num">${BC.fmt(g.pctRs80, 0)}%</td>
              <td class="num">${BC.finite(g.avgRevYoy) ? BC.fmtSigned(g.avgRevYoy, 1, '%') : '—'}</td>
              <td>${g.emgLeader ? `<button class="bc-link-sym" data-open="${BC.esc(g.emgLeader.symbol)}">${BC.esc(g.emgLeader.symbol)}</button>` : '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-muted">No industries currently meet Emerging/Strengthening thresholds.</div>'}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Stocks Strong Despite Weakening Industry</h2>
            <span class="bc-panel-meta">RS ≥ 82 &amp; above 50 DMA inside weak/distributing sectors</span>
          </div>
          ${counterSectorStrong.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Weak Industry</th><th class="num">Stock RS</th><th class="num">Stock 21D</th><th class="num">Industry 21D</th></tr></thead>
            <tbody>${counterSectorStrong.slice(0, 8).map(x => `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
              <td style="font-size:11px">${BC.esc(x.sector)} <small class="bc-muted">(${BC.esc(x.sectorState)})</small></td>
              <td class="num"><strong>${Math.round(x.rs)}</strong></td>
              <td class="num bc-pos">${BC.fmtSigned(x.r21, 1, '%')}</td>
              <td class="num bc-neg">${BC.fmtSigned(x.sectorR21, 1, '%')}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-muted">No relative-strength outliers flagged in weak industries today.</div>'}
        </section>
      </div>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Industry Group Matrix</h2><div class="bc-controls"><button class="bc-btn sm" data-matrix="grid">Grid</button><button class="bc-btn sm" data-matrix="clusters">Clusters</button></div>
            <div class="bc-controls">
              ${Object.entries(metricLabels).map(([k, lbl]) => `<button class="bc-btn sm ${state.metric === k ? 'active' : ''}" data-hmetric="${k}">${lbl.replace(' Median %', '').replace('Median ', '')}</button>`).join('')}
            </div>
          </div>
          <div class="bc-heatmap">
            ${matrixSorted.map(g => `<button class="bc-tile ${activeSector?.name === g.name ? 'selected' : ''}" style="${tileColor(g[state.metric], state.metric)}" data-sector="${BC.esc(g.name)}">
              <div class="bc-tile-name">${BC.esc(g.name)}</div>
              <div class="bc-tile-val">${formatMetric(g, state.metric)}</div>
              <div class="bc-tile-meta"><span>${g.n} stocks</span><span>${BC.esc(g.quadrant)}</span></div>
            </button>`).join('')}
          </div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Relative Rotation Graph</h2>
            <span class="bc-panel-meta">Weekly 8-point trail · click node</span>
          </div>
          <div class="bc-svg-box">${rrgSVG(rrgSectors, activeSector?.name)}</div>
          <div class="bc-controls" style="margin-top:10px">
            ${['all', 'Leading', 'Improving', 'Weakening', 'Lagging'].map(q => `<button class="bc-btn sm ${state.quadrantFilter === q ? 'active' : ''}" data-qfilter="${q}">${q === 'all' ? 'All (' + allSectors.length + ')' : q + ' (' + qCounts[q] + ')'}</button>`).join('')}
          </div>
        </section>
      </div>

      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>Industry Rotation Leadership Matrix (6 Phase-6 Regimes)</h2>
          <div class="bc-controls" style="flex-wrap:wrap">
            ${['all', 'Emerging industries', 'Strengthening industries', 'Established leaders', 'Weakening industries', 'Oversold recoveries', 'Industries showing distribution'].map(st => `<button class="bc-btn sm ${p6Filter === st ? 'active' : ''}" data-p6filter="${BC.esc(st)}">${st === 'all' ? 'All Regimes' : st + ' (' + (p6Counts[st] || 0) + ')'}</button>`).join('')}
          </div>
        </div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr>
              <th data-sort="rank">Rank</th><th data-sort="name">Industry${arrow('name')}</th>
              <th>Lifecycle State</th>
              <th class="num" data-sort="r5">5D%${arrow('r5')}</th>
              <th class="num" data-sort="r10">10D%${arrow('r10')}</th>
              <th class="num" data-sort="r21">21D%${arrow('r21')}</th>
              <th class="num" data-sort="r63">63D%${arrow('r63')}</th>
              <th class="num" data-sort="r126">126D%${arrow('r126')}</th>
              <th class="num" data-sort="pctRs80">RS≥80</th>
              <th class="num" data-sort="pctNear52">Near52W</th>
              <th class="num" data-sort="avgRevYoy">Rev YoY</th>
              <th class="num" data-sort="avgInstDelta">Inst Δ</th>
              <th class="num" data-sort="boSuccessRate">BO 5D Hold</th>
              <th>Established / Emerging</th>
              <th>Best Growth / Setup</th>
              <th>Risk-Def / Inst</th>
            </tr></thead>
            <tbody>
              ${sorted.map(g => `<tr data-sector="${BC.esc(g.name)}" style="cursor:pointer;${activeSector?.name === g.name ? 'background:var(--bc-accent-soft)' : ''}">
                <td class="num"><strong>${g.rank ?? '—'}</strong></td>
                <td><strong>${BC.esc(g.name)}</strong> <small class="bc-muted">(${g.n})</small></td>
                <td><span class="bc-pill ${p6Pill(g.phase6State)}">${BC.esc(g.phase6State)}</span></td>
                <td class="num ${BC.clsSign(g.r5)}">${BC.fmtSigned(g.r5, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r10)}">${BC.finite(g.r10) ? BC.fmtSigned(g.r10, 1, '%') : '—'}</td>
                <td class="num ${BC.clsSign(g.r21)}">${BC.fmtSigned(g.r21, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r63)}">${BC.fmtSigned(g.r63, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r126)}">${BC.fmtSigned(g.r126, 1, '%')}</td>
                <td class="num">${BC.fmt(g.pctRs80, 0)}%</td>
                <td class="num">${BC.fmt(g.pctNear52, 0)}%</td>
                <td class="num ${BC.clsSign(g.avgRevYoy)}">${BC.finite(g.avgRevYoy) ? BC.fmtSigned(g.avgRevYoy, 1, '%') : '—'}</td>
                <td class="num ${BC.clsSign(g.avgInstDelta)}">${BC.finite(g.avgInstDelta) ? BC.fmtSigned(g.avgInstDelta, 2) : '—'}</td>
                <td class="num">${BC.finite(g.boSuccessRate) ? `${BC.fmt(g.boSuccessRate, 0)}% (${g.boSample})` : '—'}</td>
                <td style="font-size:11px">${g.estLeader ? `<button class="bc-link-sym" data-open="${BC.esc(g.estLeader.symbol)}">${BC.esc(g.estLeader.symbol)}</button>` : '—'} / ${g.emgLeader ? `<button class="bc-link-sym" data-open="${BC.esc(g.emgLeader.symbol)}">${BC.esc(g.emgLeader.symbol)}</button>` : '—'}</td>
                <td style="font-size:11px">${g.bestGrowth ? `<button class="bc-link-sym" data-open="${BC.esc(g.bestGrowth.symbol)}">${BC.esc(g.bestGrowth.symbol)}</button> (+${g.bestGrowth.epsYoy}%)` : '—'} / ${g.bestSetup ? `<button class="bc-link-sym" data-open="${BC.esc(g.bestSetup.symbol)}">${BC.esc(g.bestSetup.symbol)}</button> (${g.bestSetup.score})` : '—'}</td>
                <td style="font-size:11px">${g.bestRiskDef ? `<button class="bc-link-sym" data-open="${BC.esc(g.bestRiskDef.symbol)}">${BC.esc(g.bestRiskDef.symbol)}</button> (${g.bestRiskDef.riskPct}%)` : '—'} / ${g.instPick ? `<button class="bc-link-sym" data-open="${BC.esc(g.instPick.symbol)}">${BC.esc(g.instPick.symbol)}</button>` : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>Industry Group Rankings &amp; Breadth</h2>
          <span class="bc-panel-meta">Click column to sort · click row to drill down</span>
        </div>
        <div class="bc-note info" style="margin-bottom:10px"><strong>How to read:</strong> Positive rank change means the group climbed the rankings; negative means it fell. Historical ranks are recalculated from constituent EOD bars at each past session, requiring at least three constituents. Group return/RS aggregates use the median to reduce single-stock outlier influence. RRG is an approximate cross-sectional relative-strength model, not an official Nifty sector index or fund-flow measure. <strong>Rotation formula:</strong> <code>RS-Ratio = 100 + 0.45·(63D−univ) + 0.55·(21D−univ)</code> · <code>RS-Mom = 100 + 0.40·(21D−univ) + 0.90·(5D−univ) − 0.15·(63D−univ)</code>. Benchmark is the active universe median (not official Nifty 50 TRI). Classifications reflect relative price strength, <em>not</em> institutional fund flows.</div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr>
              <th data-sort="rank">Rank</th><th data-sort="name">Industry group${arrow('name')}</th>
              <th>Quadrant</th>
              <th class="num" data-sort="move1w">1W Δ</th><th class="num" data-sort="move1m">1M Δ</th><th class="num" data-sort="move3m">3M Δ</th><th class="num" data-sort="move6m">6M Δ</th>
              <th class="num" data-sort="n">Stocks${arrow('n')}</th>
              <th class="num" data-sort="pctAdv">Adv / Dec${arrow('pctAdv')}</th>
              <th class="num" data-sort="r1">1D %${arrow('r1')}</th>
              <th class="num" data-sort="r5">5D %${arrow('r5')}</th>
              <th class="num" data-sort="r21">21D %${arrow('r21')}</th>
              <th class="num" data-sort="excess21">vs Univ${arrow('excess21')}</th>
              <th class="num" data-sort="r63">63D %${arrow('r63')}</th>
              <th class="num" data-sort="r126">126D %${arrow('r126')}</th>
              <th class="num" data-sort="rs">Med RS${arrow('rs')}</th>
              <th class="num" data-sort="above50">Above 50D${arrow('above50')}</th>
              <th>Top Leader</th>
            </tr></thead>
            <tbody>
              ${sorted.map(g => `<tr data-sector="${BC.esc(g.name)}" style="cursor:pointer;${activeSector?.name === g.name ? 'background:var(--bc-accent-soft)' : ''}">
                <td class="num"><strong>${g.rank ?? '—'}</strong></td><td><strong>${BC.esc(g.name)}</strong></td>
                <td><span class="bc-pill ${qPill(g.quadrant)}">${g.quadrant}</span></td>
                <td class="num">${g.move1w ?? '—'}</td><td class="num">${g.move1m ?? '—'}</td><td class="num">${g.move3m ?? '—'}</td><td class="num">${g.move6m ?? '—'}</td><td class="num">${g.n}</td>
                <td class="num"><span class="bc-pos">${g.adv ?? 0}</span> / <span class="bc-neg">${g.dec ?? 0}</span></td>
                <td class="num ${BC.clsSign(g.r1)}">${BC.fmtSigned(g.r1, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r5)}">${BC.fmtSigned(g.r5, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r21)}">${BC.fmtSigned(g.r21, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.excess21)}">${BC.fmtSigned(g.excess21, 1, ' pp')}</td>
                <td class="num ${BC.clsSign(g.r63)}">${BC.fmtSigned(g.r63, 1, '%')}</td>
                <td class="num ${BC.clsSign(g.r126)}">${BC.fmtSigned(g.r126, 1, '%')}</td>
                <td class="num">${BC.fmt(g.rs, 0)}</td>
                <td class="num"><span class="bc-bar"><i style="width:${Math.round(g.above50)}%"></i></span>${BC.fmt(g.above50, 0)}%</td>
                <td>${g.leaders[0] ? `<button class="bc-link-sym" data-open="${BC.esc(g.leaders[0].symbol)}">${BC.esc(g.leaders[0].symbol)} <span class="muted">RS ${g.leaders[0].rs ?? '—'}</span></button>` : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${activeSector ? (() => {
        const mf = state.memberFilter || 'all';
        const filteredMembers = activeSector.members.filter(m => {
          if (mf === 'breakout') return m.triggered || m.ready || m.vcp;
          if (mf === 'near52') return BC.finite(m.near) && m.near >= -5;
          if (mf === 'volexp') return BC.finite(m.rvol) && m.rvol >= 1.5;
          if (mf === 'abv50') return BC.finite(m.s50) && m.close > m.s50;
          if (mf === 'blw50') return BC.finite(m.s50) && m.close < m.s50;
          return true;
        });
        return `<section class="bc-panel">
        <div class="bc-panel-head">
          <div>
            <h2>${BC.esc(activeSector.name)} — Drill-Down (${activeSector.n})</h2>
            <span class="bc-panel-meta">Adv/Dec: ${activeSector.adv ?? 0}/${activeSector.dec ?? 0} · &gt;20D: ${BC.fmt(activeSector.above20, 0)}% · &gt;50D: ${BC.fmt(activeSector.above50, 0)}% · &gt;200D: ${BC.fmt(activeSector.above200, 0)}% · Breakouts: ${activeSector.breakoutCount ?? 0} · Near 52W: ${activeSector.near52Count ?? 0} · Vol ≥1.5×: ${activeSector.volExpCount ?? 0}</span>
          </div>
          <button class="bc-btn sm" id="bcSecCompareGroup">Compare top 4 in sector</button>
        </div>
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
          <div class="bc-controls">
            ${[['all', 'All (' + activeSector.members.length + ')'], ['breakout', 'Breakouts (' + (activeSector.breakoutCount ?? 0) + ')'], ['near52', 'Near 52W (' + (activeSector.near52Count ?? 0) + ')'], ['volexp', 'Vol ≥1.5× (' + (activeSector.volExpCount ?? 0) + ')'], ['abv50', '> 50 DMA'], ['blw50', '< 50 DMA']].map(([k, lbl]) => `<button class="bc-btn sm ${mf === k ? 'active' : ''}" data-mfilter="${k}">${lbl}</button>`).join('')}
          </div>
          <div class="muted" style="font-size:11.6px">
            Best: ${(activeSector.leaders || []).slice(0, 2).map(m => `<button class="bc-link-sym" data-open="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button>`).join(', ') || '—'}
            · Weakest: ${(activeSector.laggards || []).slice(0, 2).map(m => `<button class="bc-link-sym" style="color:var(--bc-neg)" data-open="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button>`).join(', ') || '—'}
          </div>
        </div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr>
              <th>Symbol</th>
              <th>Trend</th>
              <th class="num">Close ₹</th>
              <th class="num">1D %</th>
              <th class="num">5D %</th>
              <th class="num">21D %</th>
              <th class="num">RVOL</th>
              <th class="num">RS</th>
              <th class="num">From 52W Hi</th>
              <th>Signal</th>
              <th class="num">Action</th>
            </tr></thead>
            <tbody>
              ${filteredMembers.slice(0, 50).map(m => `<tr>
                <td><button class="bc-link-sym" data-open="${BC.esc(m.symbol)}">${BC.esc(m.symbol)}</button>${m.name ? `<div class="muted">${BC.esc(m.name.slice(0, 32))}</div>` : ''}</td>
                <td>${BC.sparkSVG(snap.series(m.symbol))}</td>
                <td class="num">${BC.fmt(m.close, 2)}</td>
                <td class="num ${BC.clsSign(m.r1)}">${BC.fmtSigned(m.r1, 1, '%')}</td>
                <td class="num ${BC.clsSign(m.r5)}">${BC.fmtSigned(m.r5, 1, '%')}</td>
                <td class="num ${BC.clsSign(m.r21)}">${BC.fmtSigned(m.r21, 1, '%')}</td>
                <td class="num ${BC.finite(m.rvol) && m.rvol >= 1.5 ? 'bc-pos' : ''}">${BC.finite(m.rvol) ? BC.fmt(m.rvol, 2) + '×' : '—'}</td>
                <td class="num"><strong>${m.rs ?? '—'}</strong></td>
                <td class="num">${BC.fmtSigned(m.near, 1, '%')}</td>
                <td>${m.vcp ? '<span class="bc-pill pos">VCP</span>' : m.triggered ? '<span class="bc-pill pos">BO</span>' : m.ready ? '<span class="bc-pill info">Ready</span>' : m.failed ? '<span class="bc-pill neg">Failed</span>' : '—'}</td>
                <td class="num"><button class="bc-btn sm" data-cmp="${BC.esc(m.symbol)}">+ Compare</button></td>
              </tr>`).join('') || '<tr><td colspan="11" class="muted" style="text-align:center;padding:14px">No constituents match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`;
      })() : ''}
    </div>`;

    host.querySelectorAll('[data-matrix]').forEach(b => b.onclick = () => { state.matrixMode=b.dataset.matrix; render(host); });
    host.querySelectorAll('[data-hmetric]').forEach(b => b.onclick = () => { state.metric = b.dataset.hmetric; render(host); });
    host.querySelectorAll('[data-qfilter]').forEach(b => b.onclick = () => { state.quadrantFilter = b.dataset.qfilter; render(host); });
    host.querySelectorAll('[data-p6filter]').forEach(b => b.onclick = () => { state.p6Filter = b.dataset.p6filter; render(host); });
    host.querySelectorAll('[data-mfilter]').forEach(b => b.onclick = () => { state.memberFilter = b.dataset.mfilter; render(host); });
    host.querySelectorAll('[data-sort]').forEach(th => th.onclick = () => {
      const k = th.dataset.sort;
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = k === 'name' ? 1 : -1; }
      render(host);
    });
    host.querySelectorAll('[data-sector]').forEach(el => el.onclick = e => {
      if (e.target.closest('[data-open]')) return;
      state.selectedSector = el.dataset.sector;
      state.memberFilter = 'all';
      render(host);
    });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const tblSyms = [...host.querySelectorAll('tbody [data-open]')].map(x => x.dataset.open);
      const secName = activeSector?.name || state.selectedSector || '';
      BC.openStock(b.dataset.open, {
        list: tblSyms.length ? tblSyms : [b.dataset.open],
        label: secName ? `Sector · ${secName}` : 'Markets',
        originRoute: 'sectors',
        originTitle: secName ? `${secName}` : 'Markets',
      });
    });
    host.querySelectorAll('[data-cmp]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const sym = b.dataset.cmp;
      (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
        BC.getModule('compare')?.addSymbol(sym);
        BC.toast(sym + ' added to Compare');
      });
    });
    const csvBtn = host.querySelector('#bcSecCsv');
    if (csvBtn) csvBtn.onclick = () => {
      const csv = BC.toCSV(
        ['Rank','Industry group','Lifecycle State','Quadrant','1W rank change','1M rank change','3M rank change','6M rank change','Stocks','Adv','Dec','1D %','5D %','10D %','21D %','63D %','126D %','Excess 21D pp','Median RS','RS>=80 %','Near 52W %','Avg Rev YoY %','Inst Delta pp','BO 5D Hold %','Above 20D %','Above 50D %','Above 200D %','RS-Ratio','RS-Momentum'],
        sorted.map(g => [g.rank,g.name,g.phase6State,g.quadrant,g.move1w,g.move1m,g.move3m,g.move6m,g.n,g.adv ?? 0,g.dec ?? 0,BC.fmt(g.r1,2),BC.fmt(g.r5,2),BC.finite(g.r10)?BC.fmt(g.r10,2):'',BC.fmt(g.r21,2),BC.fmt(g.r63,2),BC.fmt(g.r126,2),BC.fmt(g.excess21,2),BC.fmt(g.rs,0),BC.fmt(g.pctRs80,1),BC.fmt(g.pctNear52,1),BC.finite(g.avgRevYoy)?BC.fmt(g.avgRevYoy,1):'',BC.finite(g.avgInstDelta)?BC.fmt(g.avgInstDelta,2):'',BC.finite(g.boSuccessRate)?BC.fmt(g.boSuccessRate,1):'',BC.fmt(g.above20,1),BC.fmt(g.above50,1),BC.fmt(g.above200,1),BC.fmt(g.rsRatio,2),BC.fmt(g.rsMom,2)])
      );
      BC.downloadFile('sector-rotation-' + (snap.latest || 'sample') + '.csv', csv, 'text/csv');
      BC.toast('Sector rotation CSV exported');
    };
    const cmpTop = host.querySelector('#bcSecCompareTop');
    if (cmpTop) cmpTop.onclick = () => {
      const picks = [...new Set(allSectors.flatMap(g => g.leaders.slice(0, 1).map(m => m.symbol)))].slice(0, 4);
      if (picks.length) (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => { BC.getModule('compare')?.setSymbols(picks); window.BCHub?.open('compare'); });
    };
    const openGrpBtn = host.querySelector('#bcSecOpenGroups');
    if (openGrpBtn) openGrpBtn.onclick = () => window.BCHub?.open('groups');
    const cmpGrp = host.querySelector('#bcSecCompareGroup');
    if (cmpGrp && activeSector) cmpGrp.onclick = () => {
      const picks = activeSector.members.slice(0, 4).map(m => m.symbol);
      if (picks.length) (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => { BC.getModule('compare')?.setSymbols(picks); window.BCHub?.open('compare'); });
    };
  }

  function selectSector(name) {
    if (!name) return;
    state.selectedSector = name;
    state.memberFilter = 'all';
  }

  BC.register('sectors', { render, selectSector, title: 'Sectors' });
})();
