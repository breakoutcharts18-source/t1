/* Suite 6: Daily Market Briefing, Custom Multi-Rule Screener & Price/Setup Alerts Engine */
(() => {
  'use strict';
  const BC = window.BC;
  const SCREENS_KEY = 'breakouts-custom-screens-v1';
  const ALERTS_KEY = 'breakouts-alerts-v1';
  const THRESHOLD_TYPES = new Set(['price_above', 'price_below', 'rs_above', 'vol_above', 'rs_below', 'rsi_above', 'rsi_below', 'pledge_above', 'bulk_deal', 'net_bulk_buy', 'matched_block']);
  const hasNumeric = v => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  const sortNumber = v => hasNumeric(v) ? Number(v) : -Infinity;

  const BUILTIN_SCREENS = [
    { id: 'builtin-vcp', name: 'High-RS Tight Coils', builtin: true, rule: { minRS: 75, minTurn: 2, maxNear: 15, maxADR: 6, above50: true, above200: true, setup: 'all', fii: '' } },
    { id: 'builtin-inst', name: 'Institutional Accumulators', builtin: true, rule: { minRS: 65, minTurn: 2, above50: true, setup: 'all', fii: 'both' } },
    { id: 'builtin-vol', name: 'Fresh Volume Breaks', builtin: true, rule: { minRS: 70, minVol: 1.5, minGap: 0, maxGap: 6, above50: true, setup: 'all', fii: '' } },
    { id: 'builtin-trend', name: 'Low-ADR Trend Leaders', builtin: true, rule: { minRS: 80, maxADR: 4.2, maxNear: 12, above20: true, above50: true, above200: true, setup: 'all', fii: '' } },
    { id: 'builtin-quality', name: 'Quality Compounders', builtin: true, rule: { minRS: 65, minRoe: 15, maxDe: 0.8, maxRisk: 20, above50: true, setup: 'all', fii: '' } },
    { id: 'builtin-clean', name: 'Clean High-RS Leaders', builtin: true, rule: { minRS: 80, maxRisk: 10, minPatYoy: 10, above50: true, above200: true, setup: 'all', fii: '' } },
    { id: 'builtin-bulk-30d', name: 'Bulk Buy Leaders (30D)', builtin: true, rule: { minTurn: 2, bulkDays: 30, minNetBuyCr: 5, bulkType: 'net_buy', setup: 'all', fii: '' } },
    { id: 'builtin-bulk-quality', name: 'Smart Accumulation + Quality', builtin: true, rule: { minRS: 60, minRoe: 12, maxDe: 1.0, maxRisk: 20, bulkDays: 60, minNetBuyCr: 5, bulkType: 'net_buy', setup: 'all', fii: '' } },
    { id: 'builtin-blocks-30d', name: 'Matched Blocks (30D)', builtin: true, rule: { minTurn: 2, bulkDays: 30, minNetBuyCr: 25, bulkType: 'matched_block', setup: 'all', fii: '' } },
  ];

  let alertsTab = 'screener';
  const DEFAULT_RULE = { name: '', minRS: '', maxRS: '', minClose: '', maxClose: '', minTurn: '', maxNear: '', minGap: '', maxGap: '', maxADR: '', minVol: '', above20: false, above50: false, above200: false, sector: '', setup: 'all', fii: '', minRoe: '', maxPe: '', minSalesYoy: '', minPatYoy: '', maxDe: '', maxPledge: '', maxRisk: '', bulkDays: '', minNetBuyCr: '', bulkType: '' };
  let draftRule = { ...DEFAULT_RULE, minRS: 75, minClose: 30, minTurn: 2, maxNear: 15, above50: true };
  let selectedScreenId = 'builtin-vcp';
  let lastNotified = new Set();

  function qYoY(mc, sym, colIdx) {
    const q = (mc?.q?.[sym] || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    if (q.length < 2) return NaN;
    const lp = String(q[0][0]);
    const prev = lp.length >= 7 ? q.find(r => String(r[0]).slice(0, 7) === `${Number(lp.slice(0, 4)) - 1}${lp.slice(4, 7)}`) : null;
    if (!prev || !hasNumeric(q[0][colIdx]) || !hasNumeric(prev[colIdx]) || Number(prev[colIdx]) <= 0) return NaN;
    return ((Number(q[0][colIdx]) / Number(prev[colIdx])) - 1) * 100;
  }

  function passesFundRule(x, rule, mc, evBySym, dealsBySym) {
    const sym = x.symbol;
    const mRow = mc?.m?.[sym];
    const plRow = mc?.pledge?.[sym];
    const pledge = Array.isArray(plRow) && hasNumeric(plRow[1]) ? Number(plRow[1]) : NaN;
    const checks = [
      ['minRoe', 'min', mRow?.[5] != null && Number.isFinite(Number(mRow[5])) ? Number(mRow[5]) : NaN],
      ['maxPe', 'max', mRow?.[2] != null && Number.isFinite(Number(mRow[2])) && Number(mRow[2]) > 0 ? Number(mRow[2]) : NaN],
      ['maxDe', 'max', mRow?.[7] != null && Number.isFinite(Number(mRow[7])) ? Number(mRow[7]) : NaN],
      ['maxPledge', 'max', pledge],
      ['minSalesYoy', 'min', qYoY(mc, sym, 1)],
      ['minPatYoy', 'min', qYoY(mc, sym, 2)],
    ];
    for (const [k, dir, v] of checks) {
      if (!hasNumeric(rule[k])) continue;
      const th = Number(rule[k]);
      if (!Number.isFinite(v)) return false;
      if (dir === 'min' ? v < th : v > th) return false;
    }
    if (hasNumeric(rule.maxRisk) && window.BCRedFlags?.analyze) {
      const rf = window.BCRedFlags.analyze(sym, { mc, tech: x, events: evBySym.get(sym) || [], deals: dealsBySym.get(sym) || [] });
      if (rf.score > Number(rule.maxRisk)) return false;
    }
    const wantBulk = rule.bulkType === 'net_buy' || rule.bulkType === 'block_buy' || rule.bulkType === 'matched_block' || hasNumeric(rule.minNetBuyCr);
    if (wantBulk) {
      const days = hasNumeric(rule.bulkDays) ? Number(rule.bulkDays) : 30;
      const dSum = BC.getDealSummary?.(sym, days);
      if (!dSum) return false;
      const minCr = hasNumeric(rule.minNetBuyCr) ? Number(rule.minNetBuyCr) : 0;
      if (rule.bulkType === 'matched_block') {
        if (!dSum.isMatchedBlock || dSum.blockBuyCr < Math.max(25, minCr)) return false;
      } else {
        if (rule.bulkType === 'block_buy' && !(dSum.blockBuyCr > 0)) return false;
        if (rule.bulkType === 'net_buy' && !(dSum.netCr > 0 && dSum.dirBuyCount > 0)) return false;
        if (dSum.netCr < minCr) return false;
      }
    }
    return true;
  }

  const loadScreens = () => {
    const user = BC.readStore(SCREENS_KEY, []);
    return [...BUILTIN_SCREENS, ...(Array.isArray(user) ? user : [])];
  };
  const saveUserScreens = list => BC.writeStore(SCREENS_KEY, list.filter(s => !s.builtin));
  const loadAlerts = () => {
    const a = BC.readStore(ALERTS_KEY, []);
    return Array.isArray(a) ? a : [];
  };
  const saveAlerts = list => BC.writeStore(ALERTS_KEY, list);

  const ALERT_HIST_KEY = 'breakouts-alert-history-v1';
  const loadAlertHistory = () => { const h = BC.readStore(ALERT_HIST_KEY, []); return Array.isArray(h) ? h : []; };
  const saveAlertHistory = list => BC.writeStore(ALERT_HIST_KEY, list.slice(-120));

  function evaluateExtendedAlert(a, snap, sMap) {
    if (a.snoozed) return { triggered: false, note: 'Snoozed' };
    if (THRESHOLD_TYPES.has(a.type) && !hasNumeric(a.value)) return { triggered: false, note: 'Missing numeric threshold' };
    const baseTypes = new Set(['price_above', 'price_below', 'pivot_cross', 'rs_above', 'vol_above', 'screen']);
    if (a.type === 'screen') {
      const sc = sMap.get(a.screenId);
      if (!sc) return { triggered: false, note: 'Screen missing' };
      const mcSnap = BC.getMcSnapshot();
      const ownMap = BC.getOwnershipDeltaMap?.() || new Map();
      const evBySym = new Map();
      for (const ev of (BC.getModule('hub')?.loadEvents?.()?.events || [])) {
        if (!ev?.symbol) continue;
        if (!evBySym.has(ev.symbol)) evBySym.set(ev.symbol, []);
        evBySym.get(ev.symbol).push(ev);
      }
      const dealsBySym = BC.getModule('hub')?.getDealsBySym?.() || new Map();
      let matches = 0;
      for (const m of snap.metricsMap.values()) {
        if (BC.evaluateRule(m, sc.rule, ownMap.get(m.symbol)) && passesFundRule(m, sc.rule, mcSnap, evBySym, dealsBySym)) matches++;
      }
      return { triggered: matches > 0, note: matches + ' stock' + (matches === 1 ? '' : 's') + ' match', count: matches };
    }
    if (baseTypes.has(a.type)) return BC.evaluateAlert(a, snap.metricsMap, sMap, BC.getOwnershipDeltaMap?.() || null);
    const mc = BC.getMcSnapshot();
    const th = hasNumeric(a.value) ? Number(a.value) : null;
    if (a.watchOnly && a.symbol && !snap.watchlist.has(a.symbol)) return { triggered: false, note: 'Not in watchlist' };
    if (a.type === 'risk_filing') {
      const evs = ((BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || []).filter(e => e.symbol === a.symbol);
      const hit = evs.find(e => window.BCRedFlags?.isRiskFiling?.(e));
      return { triggered: !!hit, note: hit ? `${hit.date || ''} ${(hit.summary || hit.title || '').slice(0, 72)}` : 'No risk filings found' };
    }
    if (a.type === 'catalyst_reacted') {
      const evs = (window.BCCatalysts?.getIndexData?.()?.events || []).filter(e => e.symbol === a.symbol && e.catalyst_label === 'Reacted');
      const hit = evs[0];
      return { triggered: !!hit, note: hit ? `${hit.date_ist || ''} ${hit.type_label || ''}: AR ${Number.isFinite(hit.ar_1d) ? (hit.ar_1d > 0 ? '+' : '') + hit.ar_1d.toFixed(1) + '%' : '—'} (${String(hit.headline || '').slice(0, 48)})` : 'No recent Reacted catalyst' };
    }
    if (a.type === 'unexplained_move') {
      const hit = (window.BCCatalysts?.getUnexplainedData?.()?.moves || []).find(m => m.symbol === a.symbol);
      const arTxt = Number.isFinite(hit?.ar_1d) ? `${hit.ar_1d > 0 ? '+' : ''}${hit.ar_1d.toFixed(1)}%` : '—';
      return { triggered: !!hit, note: hit ? `${hit.date_ist || ''}: ${arTxt} (z=${hit.z_score_1d ?? '—'}, vol=${hit.vol_ratio_20d ?? '—'}×) — no filing` : 'No unexplained moves' };
    }
    if (a.type === 'filing_overdue') {
      const hit = (window.BCCatalysts?.getIndexData?.()?.events || []).find(e => e.symbol === a.symbol && e.status === 'overdue');
      return { triggered: !!hit, note: hit ? String(hit.headline || 'Overdue filing') : 'No overdue SEBI filings in feed' };
    }
    if (a.type === 'net_bulk_buy') {
      const dSum = BC.getDealSummary?.(a.symbol, 30);
      const ok = !!(dSum && dSum.netCr >= (th ?? 5) && dSum.dirBuyCount > 0);
      return {
        triggered: ok,
        note: dSum ? `30D net ${dSum.netCr >= 0 ? '+' : '−'}₹${BC.fmt(Math.abs(dSum.netCr), 1)} cr${dSum.topBuyer ? ` · Top: ${dSum.topBuyer}` : ''}` : 'No 30D bulk/block deals loaded',
      };
    }
    if (a.type === 'matched_block') {
      const dSum = BC.getDealSummary?.(a.symbol, 30);
      const minBlk = Math.max(25, th ?? 25);
      const ok = !!(dSum && dSum.isMatchedBlock && dSum.blockBuyCr >= minBlk);
      return {
        triggered: ok,
        note: dSum && dSum.blockBuyCr > 0 ? `30D block ₹${BC.fmt(dSum.blockBuyCr, 1)} cr (net ₹${BC.fmt(dSum.netCr, 1)} cr)${dSum.topBuyer ? ` · Top: ${dSum.topBuyer}` : ''}` : 'No 30D matched block transfers',
      };
    }
    if (a.type === 'bulk_deal') {
      const deals = (BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.())?.get(a.symbol) || (BC.getModule('flows')?.getAllDeals?.() || BC.getAllDeals?.() || []).filter(d => d.symbol === a.symbol);
      const hit = deals.find(d => Number.isFinite(Number(d.valueCr)) && Number(d.valueCr) >= (th ?? 25));
      return { triggered: !!hit, note: hit ? `${hit.date || ''} ${String(hit.side || '').toUpperCase()} ₹${BC.fmt(hit.valueCr, 1)} cr (${hit.investor || ''})` : `No deal ≥ ₹${th ?? 25} cr` };
    }
    if (a.type === 'pledge_above') {
      const pl = mc?.pledge?.[a.symbol];
      const pct = Array.isArray(pl) && hasNumeric(pl[1]) ? Number(pl[1]) : NaN;
      return { triggered: Number.isFinite(pct) && pct >= th, note: Number.isFinite(pct) ? `Promoter pledge ${BC.fmt(pct, 2)}% (≥ ${th}%)` : 'No pledge reported' };
    }
    const m = snap.metricsMap.get(a.symbol);
    if (!m) return { triggered: false, note: 'Symbol not in loaded tape' };
    if (m.excluded) return { triggered: false, note: 'Excluded: unresolved corporate action' };
    if (a.watchOnly && !snap.watchlist.has(a.symbol)) return { triggered: false, note: 'Not in watchlist' };
    const I = window.BCIntel;
    const ind = I?.indicatorSnapshot ? I.indicatorSnapshot(snap.series(a.symbol)) : null;
    if (a.type === 'breakdown_20d') {
      const ok = ind && BC.finite(ind.lo20Prev) && m.close < ind.lo20Prev;
      return { triggered: !!ok, note: ind && BC.finite(ind.lo20Prev) ? `Close ₹${BC.fmt(m.close, 2)} vs 20D low ₹${BC.fmt(ind.lo20Prev, 2)}` : 'Need ≥21 bars' };
    }
    if (a.type === 'rs_below') return { triggered: BC.finite(m.rs) && m.rs <= th, note: `RS ${m.rs ?? '—'} (threshold ≤ ${th})` };
    if (a.type === 'rsi_above') return { triggered: !!(ind && BC.finite(ind.rsi14) && ind.rsi14 >= th), note: `RSI(14) ${BC.fmt(ind?.rsi14, 1)} (≥ ${th})` };
    if (a.type === 'rsi_below') return { triggered: !!(ind && BC.finite(ind.rsi14) && ind.rsi14 <= th), note: `RSI(14) ${BC.fmt(ind?.rsi14, 1)} (≤ ${th})` };
    if (a.type === 'macd_bull') return { triggered: ind?.macd?.cross === 'bullish', note: `MACD cross: ${ind?.macd?.cross || 'none'} (hist ${BC.fmtSigned(ind?.macd?.hist, 2)})` };
    if (a.type === 'macd_bear') return { triggered: ind?.macd?.cross === 'bearish', note: `MACD cross: ${ind?.macd?.cross || 'none'} (hist ${BC.fmtSigned(ind?.macd?.hist, 2)})` };
    if (a.type === 'ma_cross_up') return { triggered: ind?.cross20_50 === 'bullish', note: `SMA 20/50 cross: ${ind?.cross20_50 || 'none'}` };
    if (a.type === 'ma_cross_dn') return { triggered: ind?.cross20_50 === 'bearish', note: `SMA 20/50 cross: ${ind?.cross20_50 || 'none'}` };
    if (a.type === 'near_52w_high') return { triggered: !!(ind && BC.finite(ind.off52Hi) && ind.off52Hi >= -Math.abs(th ?? 5)), note: `${BC.fmtSigned(ind?.off52Hi, 1, '%')} from 52W high` };
    if (a.type === 'near_52w_low') return { triggered: !!(ind && BC.finite(ind.off52Lo) && ind.off52Lo <= Math.abs(th ?? 5)), note: `${BC.fmtSigned(ind?.off52Lo, 1, '%')} above 52W low` };
    if (a.type === 'squeeze_on') return { triggered: !!ind?.squeeze?.on, note: ind?.squeeze?.on ? `BB/KC Squeeze active (${ind.squeeze.bars}d)` : 'No active squeeze' };
    if (a.type === 'squeeze_release') return { triggered: !!ind?.squeeze?.released, note: ind?.squeeze?.released ? `Squeeze fired (mom ${BC.fmtSigned(ind.squeeze.mom, 2)})` : 'No squeeze release today' };
    if (a.type === 'pocket_pivot') return { triggered: !!ind?.pocketPivot?.fired, note: ind?.pocketPivot?.fired ? `Pocket Pivot (${BC.fmt(ind.pocketPivot.ratioVsMaxDown, 2)}× max down vol)` : 'No pocket pivot today' };
    if (a.type === 'adx_above') return { triggered: !!(ind?.adx && BC.finite(ind.adx.adx) && ind.adx.adx >= (th ?? 25)), note: `ADX(14) ${BC.fmt(ind?.adx?.adx, 1)} (${ind?.adx?.trendBias || 'neutral'})` };
    if (a.type === 'mfi_below') { const lim = th ?? 25; return { triggered: !!(ind && BC.finite(ind.mfi14) && ind.mfi14 <= lim), note: `MFI(14) ${BC.fmt(ind?.mfi14, 1)} (≤ ${lim})` }; }
    if (a.type === 'obv_60d_div') return { triggered: !!ind?.obvM?.bullDiv, note: ind?.obvM?.bullDiv ? 'OBV at 60D high ahead of price' : 'No OBV 60D divergence' };
    if (a.type === 'ext_atr_above') return { triggered: !!(ind && BC.finite(ind.extSma50Atr) && ind.extSma50Atr >= (th ?? 3.5)), note: `Ext vs SMA50: ${BC.fmtSigned(ind?.extSma50Atr, 2, ' ATR')}` };
    return { triggered: false, note: 'Unsupported rule' };
  }

  function evaluateAllAlerts() {
    const snap = BC.snapshot();
    const screens = loadScreens();
    const sMap = new Map(screens.map(s => [s.id, s]));
    const alerts = loadAlerts();
    const evaluated = alerts.map(a => ({ ...a, ...evaluateExtendedAlert(a, snap, sMap) }));
    const triggeredCount = evaluated.filter(a => a.triggered).length;
    const hist = loadAlertHistory();
    const seen = new Set(hist.map(h => h.dedupeKey));
    const sess = snap.latest || new Date().toISOString().slice(0, 10);
    let histChanged = false;
    for (const a of evaluated) {
      if (!a.triggered) continue;
      const dedupeKey = `${a.id}|${sess}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        hist.push({ dedupeKey, ts: new Date().toISOString(), session: sess, target: a.symbol || a.screenName || 'Screen', type: a.type, note: a.note });
        histChanged = true;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && !lastNotified.has(dedupeKey)) {
        lastNotified.add(dedupeKey);
        try { new Notification('Breakout Charts Alert (Signal, not advice)', { body: (a.symbol || a.screenName || 'Screen') + ': ' + a.note }); } catch {}
      }
    }
    if (histChanged) saveAlertHistory(hist);
    return { evaluated, triggeredCount, history: hist };
  }

  function buildBriefingMarkdown(snap, triggered, topSectors, candidates, events, deals, rfPulse, wlDigest, highConv) {
    const lines = [
      `# Daily Market Briefing — ${snap.latest || 'Sample Session'}`,
      `Regime: **${snap.breadth.regime}** | Active: ${snap.breadth.total} | Above 20D: ${BC.fmt(snap.breadth.above20, 0)}% | 50D: ${BC.fmt(snap.breadth.above50, 0)}% | 200D: ${BC.fmt(snap.breadth.above200, 0)}%`,
      `Near 52W High (≤2%): ${snap.breadth.highs} | Down ≥30%: ${snap.breadth.lows} | Median 21D: ${BC.fmtSigned(snap.universe.med21, 1, '%')}`,
      '',
      ...(rfPulse?.total ? [`## Market Red-Flag Pulse`, `Critical: **${rfPulse.crit}** | Elevated: **${rfPulse.elev}** | Total Flagged: **${rfPulse.total}**`, ...rfPulse.top.map(r => `- **${r.symbol}** (${r.level} ${r.score}): ${r.flags.slice(0, 2).map(f => f.label).join(', ')}`), ''] : []),
      ...(highConv?.length ? ['## High-Conviction Intersection (RS ≥ 75 · Clean Risk ≤ 15)', ...highConv.map(x => `- **${x.symbol}** · ₹${BC.fmt(x.close, 2)} · RS ${x.rs} · Risk ${x.riskScore} · PAT YoY ${BC.fmtSigned(x.patYoy, 1, '%')}`), ''] : []),
      ...(wlDigest?.length ? ['## Watchlist Risk & Catalyst Digest', ...wlDigest.map(w => `- **${w.symbol}**: Risk ${w.rf.level} ${w.rf.score}${w.ev ? ` · Filing ${w.ev.date}: ${w.ev.summary.slice(0, 70)}` : ''}`), ''] : []),
      '## Top Leading Sectors (21D)',
      ...topSectors.map(g => `- **${g.name}** (${g.quadrant}): 21D ${BC.fmtSigned(g.r21, 1, '%')}, 5D ${BC.fmtSigned(g.r5, 1, '%')}, ${BC.fmt(g.above50, 0)}% > 50D`),
      '',
      '## Priority Radar Candidates',
      ...candidates.map(x => `- **${x.symbol}** · ₹${BC.fmt(x.close, 2)} · RS ${x.rs ?? '—'} · Gap ${BC.fmtSigned(x.gap, 1, '%')} · ${x.vcp ? 'VCP' : x.ready ? 'Pre-breakout' : x.triggered ? 'Pivot crossed' : 'Leader'}`),
      '',
      ...(triggered.length ? ['## Triggered Alerts', ...triggered.map(a => `- **${a.symbol || a.screenName}**: ${a.note}`), ''] : []),
      ...(events.length ? ['## Notable Corporate Announcements', ...events.map(e => `- ${e.date} **${e.symbol}**: ${e.summary}`), ''] : []),
      ...(deals.length ? ['## Recent Bulk / Block Deals', ...deals.map(d => `- ${d.date} **${d.symbol}** (${d.side.toUpperCase()} ₹${BC.fmt(d.valueCr, 2)} cr) — ${d.investor}`)] : []),
    ];
    return lines.join('\n');
  }

  function dealSymbolControl(symbol) {
    const match = /^BSE:(\d{1,12})$/.exec(String(symbol || '').toUpperCase());
    return match
      ? '<span class="bc-code-pill" title="BSE scrip code; chart ticker crosswalk unavailable">BSE ' + match[1] + '</span>'
      : '<button class="bc-link-sym" data-open="' + BC.esc(symbol) + '">' + BC.esc(symbol) + '</button>';
  }

  function renderBriefing(host) {
    BC.ensureLiveOverlays?.();
    const rerenderBrief = () => { if (window.BCHub?.current?.() === 'briefing') renderBriefing(host); };
    window.BCCatalysts?.ensureIndex?.(rerenderBrief);
    window.BCCatalysts?.ensureUnexplained?.(rerenderBrief);
    const snap = BC.snapshot();
    const mc = BC.getMcSnapshot();
    const { evaluated } = evaluateAllAlerts();
    const triggered = evaluated.filter(a => a.triggered);
    const topSectors = snap.sectors.slice(0, 4);
    const laggingSectors = [...snap.sectors].reverse().slice(0, 3);
    const candidates = [...snap.active]
      .filter(x => !x.stale && !x.failed && !x.excluded && (x.vcp || x.ready || x.triggered || (x.rs >= 85 && x.near >= -12)))
      .sort((a, b) => sortNumber(b.score) - sortNumber(a.score) || sortNumber(b.rs) - sortNumber(a.rs))
      .slice(0, 12);
    const failedList = [...snap.active]
      .filter(x => !x.stale && !x.excluded && x.failed)
      .sort((a, b) => sortNumber(b.rs) - sortNumber(a.rs))
      .slice(0, 6);
    const eventsData = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const evBySym = new Map();
    for (const ev of eventsData) {
      if (!evBySym.has(ev.symbol)) evBySym.set(ev.symbol, []);
      evBySym.get(ev.symbol).push(ev);
    }
    const dealsBySym = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
    const notableEvents = eventsData
      .filter(e => (Array.isArray(e.tags) && (e.tags.includes('order_win') || e.tags.includes('capacity_expansion'))) || snap.watchlist.has(e.symbol))
      .slice(0, 6);
    const deals = (BC.getModule('flows')?.getAllDeals?.() || BC.getAllDeals?.() || []).slice(0, 5);
    const regCls = snap.breadth.regime === 'Broad strength' ? 'pos' : snap.breadth.regime === 'Weak breadth' ? 'neg' : 'warn';

    // Phase 3: Market Red-Flag Pulse
    const rfAll = window.BCRedFlags?.scanAll
      ? window.BCRedFlags.scanAll({ mc, events: eventsData, dealsBySym, metricsMap: snap.metricsMap || new Map() })
      : [];
    const rfPulse = {
      total: rfAll.length,
      crit: rfAll.filter(r => r.level === 'CRITICAL').length,
      elev: rfAll.filter(r => r.level === 'ELEVATED').length,
      top: rfAll.slice(0, 6),
    };
    const rfMap = new Map(rfAll.map(r => [r.symbol, r]));

    // Phase 3: High-Conviction Intersection (RS >= 75, near high >= -15%, clean risk <= 15, positive YoY when reported)
    const highConv = [...snap.active]
      .filter(x => !x.stale && !x.failed && !x.excluded && (x.rs ?? 0) >= 75 && (x.near ?? -100) >= -15)
      .map(x => {
        const rf = rfMap.get(x.symbol) || { score: 0, level: 'CLEAN' };
        const salesYoy = qYoY(mc, x.symbol, 1);
        const patYoy = qYoY(mc, x.symbol, 2);
        return { ...x, riskScore: rf.score, riskLevel: rf.level, salesYoy, patYoy };
      })
      .filter(x => x.riskScore <= 15 && (!Number.isFinite(x.patYoy) || x.patYoy > 0) && (!Number.isFinite(x.salesYoy) || x.salesYoy > 0))
      .sort((a, b) => sortNumber(b.rs) - sortNumber(a.rs))
      .slice(0, 8);

    // Phase 3: Watchlist Catalyst & Risk Digest
    const wlDigest = [...snap.watchlist].map(sym => {
      const rf = rfMap.get(sym) || (window.BCRedFlags?.analyze ? window.BCRedFlags.analyze(sym, { mc, tech: snap.metricsMap.get(sym), events: evBySym.get(sym) || [], deals: dealsBySym.get(sym) || [] }) : { score: 0, level: 'CLEAN', flags: [] });
      const ev = (evBySym.get(sym) || [])[0] || null;
      const deal = (dealsBySym.get(sym) || [])[0] || null;
      return { symbol: sym, rf, ev, deal };
    }).sort((a, b) => b.rf.score - a.rf.score).slice(0, 8);

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Daily Digest ${snap.isDemo ? '· Sample prices (NOT live market)' : '· ' + BC.esc(snap.latest)}</div>
          <h1>Market Briefing</h1>
          <p class="bc-sub">Executive snapshot combining breadth regime, sector rotation, priority setups (failed breakouts strictly excluded), market-wide red-flag pulse, high-conviction intersections, watchlist digest, filings, and institutional deals.</p>
        </div>
        <div class="bc-head-actions bc-no-print">
          <button class="bc-btn" id="bcBriefBackOverview">← Overview</button>
          <button class="bc-btn" id="bcBriefCopy">Copy Markdown</button>
          <button class="bc-btn primary" id="bcBriefPrint">Print / Save PDF</button>
        </div>
      </div>

      ${snap.isDemo ? `<div class="bc-note warn"><strong>SAMPLE DATA ONLY:</strong> Displaying synthetic demo prices. Open <strong>Today</strong> for the latest automated server-side NSE shortlist, or click <strong>Sync</strong> in the Screener.</div>` : ''}
      ${triggered.length ? `<div class="bc-note warn"><strong>${triggered.length} alert(s) triggered:</strong> ${triggered.slice(0, 4).map(a => `<button class="bc-link-sym" style="color:inherit;text-decoration:underline;margin-right:10px" data-open="${BC.esc(a.symbol || '')}">${BC.esc(a.symbol || a.screenName)} (${BC.esc(a.note)})</button>`).join('')} <button class="bc-btn sm" id="bcBriefGoAlerts" style="margin-left:6px">Manage Alerts</button></div>` : ''}

      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>Market Regime &amp; Breadth</h2>
          <span class="bc-pill ${regCls}">${BC.esc(snap.breadth.regime)}</span>
        </div>
        <div class="bc-kpis">
          <div class="bc-kpi"><small>Above 20 DMA</small><strong>${BC.fmt(snap.breadth.above20, 0)}%</strong><span>Short-term thrust</span></div>
          <div class="bc-kpi"><small>Above 50 DMA</small><strong>${BC.fmt(snap.breadth.above50, 0)}%</strong><span>Swing trend health</span></div>
          <div class="bc-kpi"><small>Above 200 DMA</small><strong>${BC.fmt(snap.breadth.above200, 0)}%</strong><span>Primary regime</span></div>
          <div class="bc-kpi"><small>52W Highs vs Drawdowns</small><strong>${BC.fmt(snap.breadth.highs, 0)} / ${BC.fmt(snap.breadth.lows, 0)}</strong><span>≤2% off hi vs ≥30% down</span></div>
          <div class="bc-kpi"><small>Median 21D Return</small><strong class="${BC.clsSign(snap.universe.med21)}">${BC.fmtSigned(snap.universe.med21, 1, '%')}</strong><span>5D: ${BC.fmtSigned(snap.universe.med5, 1, '%')}</span></div>
        </div>
        <div style="margin-top:12px">
          <div style="display:flex;justify-content:space-between;font-size:11.6px;color:var(--bc-muted)"><span>Highs (${snap.breadth.highs})</span><span>50 DMA Breadth ${BC.fmt(snap.breadth.above50, 0)}%</span><span>≥30% off high (${snap.breadth.lows})</span></div>
          ${hasNumeric(snap.breadth.above50) ? `<div class="bc-breadth-meter"><div class="pos" style="width:${Math.max(0,Math.min(100,Number(snap.breadth.above50)))}%"></div><div class="neg" style="width:${100-Math.max(0,Math.min(100,Number(snap.breadth.above50)))}%"></div></div>` : '<div class="bc-note">50 DMA breadth unavailable</div>'}
        </div>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Market Red-Flag Pulse</h2><span class="bc-panel-meta">${rfPulse.crit} critical · ${rfPulse.elev} elevated · ${rfPulse.total} flagged</span></div>
          ${rfPulse.top.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Severity</th><th class="num">Score</th><th>Top Triggers</th></tr></thead>
            <tbody>${rfPulse.top.map(r => `<tr>
              <td><button class="bc-link-sym" data-br-hub="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button></td>
              <td><span class="bc-pill ${r.level === 'CRITICAL' ? 'neg' : 'warn'}">${BC.esc(r.level)}</span></td>
              <td class="num"><strong>${r.score}</strong></td>
              <td style="font-size:11.2px">${BC.esc(r.flags.slice(0, 2).map(f => f.label).join(' · '))}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-empty">Load fundamentals/filings in Research Hub to populate market-wide red flags.</div>'}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>High-Conviction Intersection</h2><span class="bc-panel-meta">RS ≥ 75 · Risk ≤ 15 · near high</span></div>
          ${highConv.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th class="num">RS</th><th class="num">Off Hi</th><th class="num">PAT YoY</th><th class="num">Risk</th></tr></thead>
            <tbody>${highConv.map(x => `<tr>
              <td><button class="bc-link-sym" data-br-hub="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
              <td class="num"><strong>${x.rs}</strong></td>
              <td class="num">${BC.fmtSigned(x.near, 1, '%')}</td>
              <td class="num ${BC.clsSign(x.patYoy)}">${Number.isFinite(x.patYoy) ? BC.fmtSigned(x.patYoy, 1, '%') : '—'}</td>
              <td class="num"><span class="bc-pill pos">${x.riskScore}</span></td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-empty">No stocks currently meet both strong RS (≥75) and clean risk (≤15) filters.</div>'}
        </section>
      </div>

      ${wlDigest.length ? `<section class="bc-panel">
        <div class="bc-panel-head"><h2>Watchlist Risk &amp; Catalyst Digest (${wlDigest.length})</h2><span class="bc-panel-meta">Starred symbols only</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Symbol</th><th>Risk</th><th>Latest Filing</th><th>Latest Deal</th></tr></thead>
          <tbody>${wlDigest.map(w => `<tr>
            <td><button class="bc-link-sym" data-br-hub="${BC.esc(w.symbol)}">${BC.esc(w.symbol)}</button></td>
            <td><span class="bc-pill ${w.rf.level === 'CRITICAL' ? 'neg' : w.rf.level === 'ELEVATED' ? 'warn' : w.rf.score > 0 ? 'info' : 'pos'}">${BC.esc(w.rf.level)} ${w.rf.score}</span></td>
            <td style="font-size:11.5px">${w.ev ? `${BC.esc(w.ev.date)} · ${BC.esc((w.ev.summary || w.ev.title || '').slice(0, 72))}` : '<span class="muted">—</span>'}</td>
            <td style="font-size:11.5px">${w.deal ? `${BC.esc(String(w.deal.side || '').toUpperCase())} ₹${BC.fmt(w.deal.valueCr, 1)} cr (${BC.esc(w.deal.date || '')})` : '<span class="muted">—</span>'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>` : ''}

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Priority Setup Candidates</h2><button class="bc-btn sm bc-no-print" data-nav="alerts">Custom Screener</button></div>
          ${!candidates.length ? `<div class="bc-empty">No qualifying setups on current session.</div>` : `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Setup</th><th class="num">Close ₹</th><th class="num">RS</th><th class="num">Gap</th></tr></thead>
            <tbody>${candidates.map(x => `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
              <td><span class="bc-pill ${x.vcp || x.triggered ? 'pos' : 'info'}">${x.vcp ? 'VCP' : x.ready ? 'Pre-breakout' : x.triggered ? 'Pivot crossed' : 'Leader'}</span></td>
              <td class="num">${BC.fmt(x.close, 2)}</td>
              <td class="num"><strong>${x.rs ?? '—'}</strong></td>
              <td class="num ${BC.clsSign(x.gap)}">${BC.fmtSigned(x.gap, 1, '%')}</td>
            </tr>`).join('')}</tbody>
          </table></div>`}
          ${failedList.length ? `<div class="bc-note warn" style="margin-top:10px"><strong>Excluded (Failed Breakouts):</strong> ${failedList.map(x => `<button class="bc-link-sym" style="color:inherit;text-decoration:underline;margin-right:8px" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button>`).join('')}</div>` : ''}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Sector Rotation Leaders</h2><button class="bc-btn sm bc-no-print" data-nav="sectors">Full Heatmap</button></div>
          ${topSectors.map(g => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bc-line)">
            <div><strong>${BC.esc(g.name)}</strong><div class="muted" style="font-size:11.2px">${g.n} stocks · ${BC.fmt(g.above50, 0)}% &gt; 50D</div></div>
            <div style="text-align:right"><span class="bc-pos">${BC.fmtSigned(g.r21, 1, '%')}</span><div class="muted" style="font-size:11px">${BC.esc(g.quadrant)}</div></div>
          </div>`).join('')}
          ${laggingSectors.length ? `<div style="margin-top:10px;font-size:11.6px;color:var(--bc-muted)"><strong>Laggards:</strong> ${laggingSectors.map(g => `${BC.esc(g.name)} (${BC.fmtSigned(g.r21, 1, '%')})`).join(' · ')}</div>` : ''}
        </section>
      </div>

      <div class="bc-grid-even">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Notable Catalysts &amp; Filings</h2><button class="bc-btn sm bc-no-print" data-nav="hub">Research Hub</button></div>
          ${notableEvents.map(e => `<div style="padding:8px 0;border-bottom:1px solid var(--bc-line);font-size:12.4px">
            <div style="display:flex;justify-content:space-between"><button class="bc-link-sym" data-open="${BC.esc(e.symbol)}">${BC.esc(e.symbol)}</button><span class="muted">${BC.esc(e.date)}</span></div>
            <div style="margin-top:2px;color:var(--bc-ink)">${BC.esc(e.summary)}</div>
          </div>`).join('') || '<div class="bc-empty">No archived events loaded.</div>'}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Recent Institutional Bulk Deals</h2><button class="bc-btn sm bc-no-print" data-nav="flows">FII / DII Desk</button></div>
          ${deals.map(d => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bc-line);font-size:12.4px">
            <div>${dealSymbolControl(d.symbol)}<div class="muted" style="font-size:11.2px">${BC.esc(d.investor)}</div></div>
            <div style="text-align:right"><span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${d.side.toUpperCase()} ₹${BC.fmt(d.valueCr, 1)} cr</span><div class="muted" style="font-size:11px">${d.date}</div></div>
          </div>`).join('') || '<div class="bc-empty">No deals recorded.</div>'}
        </section>
      </div>
    </div>`;

    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { if (b.dataset.open) BC.openStock(b.dataset.open); });
    host.querySelectorAll('[data-br-hub]').forEach(b => b.onclick = () => { if (b.dataset.brHub) BC.openStock(b.dataset.brHub, { targetRoute: 'hub' }); });
    host.querySelector('#bcBriefBackOverview')?.addEventListener('click', () => window.BCHub?.open('today'));
    host.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => window.BCHub?.open(b.dataset.nav));
    const goA = host.querySelector('#bcBriefGoAlerts'); if (goA) goA.onclick = () => { alertsTab = 'alerts'; window.BCHub?.open('alerts'); };
    host.querySelector('#bcBriefPrint').onclick = () => window.print();
    host.querySelector('#bcBriefCopy').onclick = () => {
      const md = buildBriefingMarkdown(snap, triggered, topSectors, candidates, notableEvents, deals, rfPulse, wlDigest, highConv);
      navigator.clipboard?.writeText(md).then(() => BC.toast('Briefing copied as Markdown')).catch(() => BC.downloadFile('briefing.md', md, 'text/markdown'));
    };
  }

  function renderAlertsDesk(host) {
    BC.ensureLiveOverlays?.();
    BC.loadLiveDeals?.();
    const rerenderAlerts = () => { if (window.BCHub?.current?.() === 'alerts') renderAlertsDesk(host); };
    window.BCCatalysts?.ensureIndex?.(rerenderAlerts);
    window.BCCatalysts?.ensureUnexplained?.(rerenderAlerts);
    const snap = BC.snapshot();
    const mc = BC.getMcSnapshot();
    const eventsData = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const evBySym = new Map();
    for (const ev of eventsData) {
      if (!evBySym.has(ev.symbol)) evBySym.set(ev.symbol, []);
      evBySym.get(ev.symbol).push(ev);
    }
    const dealsBySym = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
    const dealsState = BC.getDealsState?.() || {};
    const screens = loadScreens();
    const ownMap = BC.getOwnershipDeltaMap();
    const { evaluated, triggeredCount } = evaluateAllAlerts();
    const activeScreen = screens.find(s => s.id === selectedScreenId);
    const activeRule = activeScreen ? activeScreen.rule : draftRule;
    const bulkWinDays = hasNumeric(activeRule.bulkDays) ? Number(activeRule.bulkDays) : 30;
    const bulkRuleActive = activeRule.bulkType === 'net_buy' || activeRule.bulkType === 'block_buy' || activeRule.bulkType === 'matched_block' || hasNumeric(activeRule.minNetBuyCr);
    const isMatchedMode = activeRule.bulkType === 'matched_block';

    const matches = snap.active
      .filter(x => BC.evaluateRule(x, activeRule, ownMap.get(x.symbol)) && passesFundRule(x, activeRule, mc, evBySym, dealsBySym))
      .sort((a, b) => {
        if (bulkRuleActive) {
          const sa = BC.getDealSummary?.(a.symbol, bulkWinDays);
          const sb = BC.getDealSummary?.(b.symbol, bulkWinDays);
          const da = isMatchedMode ? sa?.blockBuyCr : sa?.netCr;
          const db = isMatchedMode ? sb?.blockBuyCr : sb?.netCr;
          const diff = (Number.isFinite(db) ? db : -1e9) - (Number.isFinite(da) ? da : -1e9);
          if (Math.abs(diff) > 0.01) return diff;
        }
        return (b.rs || 0) - (a.rs || 0);
      });

    let body = '';
    if (alertsTab === 'screener') {
      body = `
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Saved &amp; Built-In Screens</h2>
            <span class="bc-panel-meta">${matches.length} matching stocks</span>
          </div>
          <div class="bc-controls">
            <button type="button" class="bc-btn sm" data-open-3bo title="Open the 3BO daily scan in Radar">3BO ↗</button>
            ${screens.map(s => `<button class="bc-btn sm ${selectedScreenId === s.id ? 'active' : ''}" data-scpick="${BC.esc(s.id)}">${BC.esc(s.name)}</button>`).join('')}
            <button class="bc-btn sm ${selectedScreenId === 'custom' ? 'active' : ''}" data-scpick="custom">+ New Custom Rule</button>
          </div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Rule Builder</h2>
            <div class="bc-controls">
              <button class="bc-btn sm" id="bcScStarAll" ${!matches.length ? 'disabled' : ''}>Star Top 10</button>
              <button class="bc-btn sm" id="bcScCsv" ${!matches.length ? 'disabled' : ''}>Export CSV</button>
              <button class="bc-btn sm" id="bcAlertsExport">Backup JSON</button>
              <label class="bc-btn sm" style="cursor:pointer">Restore JSON<input type="file" id="bcAlertsImport" accept=".json,application/json" hidden></label>
              ${activeScreen && !activeScreen.builtin ? `<button class="bc-btn sm danger" id="bcScDel">Delete Screen</button>` : ''}
            </div>
          </div>
          <div class="bc-form-grid">
            <div class="bc-field"><label>Screen Name</label><input class="bc-input" id="rName" value="${BC.esc(draftRule.name)}" placeholder="My Swing Setup"></div>
            <div class="bc-field"><label>Min RS</label><input class="bc-input" id="rMinRS" type="number" value="${activeRule.minRS ?? ''}"></div>
            <div class="bc-field"><label>Min Close ₹</label><input class="bc-input" id="rMinClose" type="number" value="${activeRule.minClose ?? ''}"></div>
            <div class="bc-field"><label>Min ₹ cr/day</label><input class="bc-input" id="rMinTurn" type="number" step="0.5" value="${activeRule.minTurn ?? ''}"></div>
            <div class="bc-field"><label>Max % off 52W Hi</label><input class="bc-input" id="rMaxNear" type="number" value="${activeRule.maxNear ?? ''}"></div>
            <div class="bc-field"><label>Max ADR 20 %</label><input class="bc-input" id="rMaxADR" type="number" step="0.5" value="${activeRule.maxADR ?? ''}"></div>
            <div class="bc-field"><label>Min Vol Ratio</label><input class="bc-input" id="rMinVol" type="number" step="0.1" value="${activeRule.minVol ?? ''}"></div>
            <div class="bc-field"><label>Min / Max Pivot Gap %</label><div style="display:flex;gap:4px"><input class="bc-input" id="rMinGap" type="number" step="0.5" placeholder="min" value="${activeRule.minGap ?? ''}" style="width:50%"><input class="bc-input" id="rMaxGap" type="number" step="0.5" placeholder="max" value="${activeRule.maxGap ?? ''}" style="width:50%"></div></div>
            <div class="bc-field"><label>Ownership</label><select class="bc-select" id="rFii"><option value="">Any</option><option value="up" ${activeRule.fii === 'up' ? 'selected' : ''}>FII increased</option><option value="both" ${activeRule.fii === 'both' ? 'selected' : ''}>FII &amp; DII ↑</option></select></div>
            <div class="bc-field"><label>Sector</label><select class="bc-select" id="rSector"><option value="">All sectors</option>${snap.sectors.map(g => `<option value="${BC.esc(g.name)}" ${activeRule.sector === g.name ? 'selected' : ''}>${BC.esc(g.name)}</option>`).join('')}</select></div>
            <div class="bc-field"><label>Min ROE %</label><input class="bc-input" id="rMinRoe" type="number" step="1" placeholder="Any" value="${activeRule.minRoe ?? ''}"></div>
            <div class="bc-field"><label>Max P/E</label><input class="bc-input" id="rMaxPe" type="number" step="1" placeholder="Any" value="${activeRule.maxPe ?? ''}"></div>
            <div class="bc-field"><label>Min Sales YoY %</label><input class="bc-input" id="rMinSalesYoy" type="number" step="1" placeholder="Any" value="${activeRule.minSalesYoy ?? ''}"></div>
            <div class="bc-field"><label>Min PAT YoY %</label><input class="bc-input" id="rMinPatYoy" type="number" step="1" placeholder="Any" value="${activeRule.minPatYoy ?? ''}"></div>
            <div class="bc-field"><label>Max D/E</label><input class="bc-input" id="rMaxDe" type="number" step="0.1" placeholder="Any" value="${activeRule.maxDe ?? ''}"></div>
            <div class="bc-field"><label>Max Pledge %</label><input class="bc-input" id="rMaxPledge" type="number" step="1" placeholder="Any" value="${activeRule.maxPledge ?? ''}"></div>
            <div class="bc-field"><label>Max Risk Score</label><input class="bc-input" id="rMaxRisk" type="number" step="5" min="0" max="100" placeholder="Any" value="${activeRule.maxRisk ?? ''}"></div>
            <div class="bc-field"><label>Bulk Window</label><select class="bc-select" id="rBulkDays"><option value="" ${!activeRule.bulkDays ? 'selected' : ''}>Any (30D col)</option><option value="14" ${Number(activeRule.bulkDays) === 14 ? 'selected' : ''}>14 Days</option><option value="30" ${Number(activeRule.bulkDays) === 30 ? 'selected' : ''}>30 Days</option><option value="60" ${Number(activeRule.bulkDays) === 60 ? 'selected' : ''}>60 Days</option><option value="90" ${Number(activeRule.bulkDays) === 90 ? 'selected' : ''}>90 Days</option></select></div>
            <div class="bc-field"><label>Bulk / Block Type</label><select class="bc-select" id="rBulkType"><option value="" ${!activeRule.bulkType ? 'selected' : ''}>Any</option><option value="net_buy" ${activeRule.bulkType === 'net_buy' ? 'selected' : ''}>Directional Net Buy</option><option value="block_buy" ${activeRule.bulkType === 'block_buy' ? 'selected' : ''}>Block Buy Only</option><option value="matched_block" ${activeRule.bulkType === 'matched_block' ? 'selected' : ''}>Matched Block Transfer (≥ ₹ cr)</option></select></div>
            <div class="bc-field"><label>${isMatchedMode ? 'Min Block ₹cr' : 'Min Net Buy ₹cr'}</label><input class="bc-input" id="rMinNetBuyCr" type="number" step="1" min="0" placeholder="Any" value="${activeRule.minNetBuyCr ?? ''}"></div>
          </div>
          <div class="bc-controls" style="margin-top:12px">
            <label style="font-size:12.2px"><input type="checkbox" id="rA20" ${activeRule.above20 ? 'checked' : ''}> &gt; SMA 20</label>
            <label style="font-size:12.2px"><input type="checkbox" id="rA50" ${activeRule.above50 ? 'checked' : ''}> &gt; SMA 50</label>
            <label style="font-size:12.2px"><input type="checkbox" id="rA200" ${activeRule.above200 ? 'checked' : ''}> &gt; SMA 200</label>
            <button class="bc-btn primary sm" id="bcScSave" style="margin-left:auto">Save as Custom Screen</button>
          </div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Matching Stocks (${matches.length})</h2><span class="bc-panel-meta">${isMatchedMode ? 'Sorted by Matched Block ₹cr' : bulkRuleActive ? 'Sorted by Net Bulk Buy ₹cr' : 'Sorted by RS rating'}${!dealsState.loaded ? ' · Loading bulk deals…' : dealsState.windowEnd ? ` · Deals thru ${BC.esc(dealsState.windowEnd)}` : ''}</span></div>
          ${!matches.length ? `<div class="bc-empty">${bulkRuleActive && !dealsState.loaded ? 'Loading disclosed bulk/block deals…' : 'No stocks satisfy every active rule right now. Try relaxing RS, ADR, valuation, risk, bulk buy, or ownership filters.'}</div>` : `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Sector</th><th>Trend</th><th class="num">Close ₹</th><th class="num">RS</th><th class="num">Gap %</th><th class="num">ADR %</th><th class="num">Vol ×</th><th class="num">Turn ₹cr</th><th>Bulk ${bulkWinDays}D</th></tr></thead>
            <tbody>${matches.slice(0, 100).map(x => { const dSum = BC.getDealSummary?.(x.symbol, bulkWinDays); return `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
              <td class="muted">${BC.esc(x.industry || '—')}</td>
              <td>${(() => { const s = snap.series(x.symbol); if (Array.isArray(s) && s.length >= 2) return BC.sparkSVG(s); if (BC.finite(x.ret21)) return `<span class="bc-pill ${x.ret21 >= 0 ? 'pos' : 'neg'}">${BC.fmtSigned(x.ret21, 1, '%')}</span>`; return '<span class="muted">—</span>'; })()}</td>
              <td class="num">${BC.fmt(x.close, 2)}</td>
              <td class="num"><strong>${x.rs ?? '—'}</strong></td>
              <td class="num ${BC.clsSign(x.gap)}">${BC.fmtSigned(x.gap, 1, '%')}</td>
              <td class="num">${BC.fmt(x.adr, 1)}%</td>
              <td class="num">${BC.fmt(x.rvol, 2)}×</td>
              <td class="num">${BC.fmt(x.turn, 1)}</td>
              <td>${(dSum?.isMatchedBlock ? BC.formatBlockBadge(dSum, false) : BC.formatDealBadge(dSum, false)) || '<span class="muted">—</span>'}</td>
            </tr>`; }).join('')}</tbody>
          </table></div>`}
          <div class="bc-note" style="margin-top:10px">Same-day round-trip flips by the same client &amp; cross-tape bulk/block mirrors are deduplicated before ranking; disclosed bulk/block clients are not automatically FII/DII.</div>
        </section>`;
    } else {
      const histRows = loadAlertHistory().slice().reverse().slice(0, 20);
      const intelAlertPanel = (() => {
        const IA = window.BCIntelAlerts;
        if (!IA?.evaluateSystem) return '';
        const pfBook = BC.getModule('portfolio')?.getActivePortfolio?.() || {};
        const apRows = [];
        if (window.BCAplus?.evaluateStock) {
          for (const st of (snap.active || []).slice(0, 180)) {
            if (st.excluded || st.stale) continue;
            const b = snap.series(st.symbol);
            if (!Array.isArray(b) || b.length < 40) continue;
            const ap = window.BCAplus.evaluateStock(st.symbol, { tech: st, bars: b, rawBars: b, mc, liveFundamentals: BC.getLiveFundamentals?.() });
            if (ap && (ap.score >= 65 || snap.watchlist.has(st.symbol) || (pfBook.positions || []).some(p => p.symbol === st.symbol))) {
              apRows.push(ap);
            }
          }
        }
        const evList = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
        const sysRes = IA.evaluateSystem({
          snap,
          portfolio: pfBook,
          aplusRows: apRows,
          events: evList,
          sectors: snap.sectors,
          regime: window.BCRegime?.getPrimary?.(snap),
        });
        return `<section class="bc-panel" style="border-left:3px solid var(--bc-accent)">
          <div class="bc-panel-head">
            <div><h2>Intelligent Action Alerts (19 Categories · Prioritized &amp; Deduplicated)</h2><span class="bc-panel-meta">${sysRes.p1Count} Holding/Plan critical · ${sysRes.p2Count} Watchlist · ${sysRes.categoriesCovered} categories fired</span></div>
            <span class="bc-pill info">${sysRes.total} active</span>
          </div>
          <div class="bc-note info" style="margin-bottom:10px">Evaluates holdings &amp; planned entries first. Background alerts only evaluate while an active session or local companion monitor runs.</div>
          ${sysRes.alerts.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Priority</th><th>Symbol</th><th>Category &amp; What Changed</th><th>Why It Matters &amp; Evidence</th><th class="num">Level</th><th>Freshness &amp; Invalidation</th></tr></thead>
            <tbody>${sysRes.alerts.slice(0, 45).map(a => `<tr>
              <td><span class="bc-pill ${a.priority === 1 ? 'neg' : a.priority === 2 ? 'warn' : ''}">${BC.esc(a.priorityLabel)}</span></td>
              <td>${a.symbol === 'MARKET' ? '<strong>MARKET</strong>' : `<button type="button" class="bc-link-sym" data-open="${BC.esc(a.symbol)}">${BC.esc(a.symbol)}</button>`}<div class="muted" style="font-size:10px">${BC.esc(a.whenChanged)}</div></td>
              <td><strong>${BC.esc(a.category)}</strong><div style="font-size:11px">${BC.esc(a.whatChanged)}</div></td>
              <td style="font-size:11px;white-space:normal;min-width:200px">${BC.esc(a.whyItMatters)} <div class="muted">${BC.esc(a.supportingData)}</div></td>
              <td class="num">${a.priceLevel != null ? '₹' + BC.fmt(a.priceLevel, 2) : '—'}</td>
              <td style="font-size:11px;white-space:normal;min-width:170px"><span class="muted">${BC.esc(a.dataFreshness)}</span><div><strong>Invalidation:</strong> ${BC.esc(a.invalidationCondition)}</div></td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<div class="bc-empty">Zero alert triggers fired on current session across all 19 monitored categories.</div>'}
        </section>`;
      })();
      body = `
        ${intelAlertPanel}
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Create Alert Rule</h2>
            <div class="bc-controls">
              <button class="bc-btn sm" id="bcAlertsExport">Backup JSON</button>
              <label class="bc-btn sm" style="cursor:pointer">Restore JSON<input type="file" id="bcAlertsImport" accept=".json,application/json" hidden></label>
              <button class="bc-btn sm" id="bcNotifyPerm">${typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Browser alerts ON' : 'Enable Browser Notifications'}</button>
            </div>
          </div>
          <form id="bcAlertForm" class="bc-form-grid">
            <div class="bc-field"><label>Condition</label><select class="bc-select" id="alType">
              <option value="price_above">Price ≥ ₹</option>
              <option value="price_below">Price ≤ ₹</option>
              <option value="pivot_cross">Crosses 20D Pivot (Breakout)</option>
              <option value="breakdown_20d">Breaks 20D Low (Breakdown)</option>
              <option value="rs_above">RS ≥</option>
              <option value="rs_below">RS ≤</option>
              <option value="vol_above">RVOL ≥</option>
              <option value="rsi_above">RSI(14) ≥</option>
              <option value="rsi_below">RSI(14) ≤</option>
              <option value="macd_bull">MACD Bullish Cross</option>
              <option value="macd_bear">MACD Bearish Cross</option>
              <option value="ma_cross_up">SMA 20/50 Bull Cross</option>
              <option value="ma_cross_dn">SMA 20/50 Bear Cross</option>
              <option value="near_52w_high">Within % of 52W High</option>
              <option value="near_52w_low">Within % of 52W Low</option>
              <option value="squeeze_on">BB/KC Squeeze Active</option>
              <option value="squeeze_release">BB/KC Squeeze Fired</option>
              <option value="pocket_pivot">Pocket Pivot (Vol &gt; Max Dn)</option>
              <option value="adx_above">ADX(14) ≥</option>
              <option value="mfi_below">MFI(14) ≤</option>
              <option value="obv_60d_div">OBV 60D High Divergence</option>
              <option value="ext_atr_above">Extended vs SMA50 ≥ (ATR)</option>
              <option value="risk_filing">Risk / Governance Filing</option>
              <option value="catalyst_reacted">Catalyst Reacted (|z| ≥ 2 &amp; Vol ≥ 2×)</option>
              <option value="unexplained_move">Unexplained Move (no filing in 2d)</option>
              <option value="filing_overdue">SEBI Filing Overdue</option>
              <option value="bulk_deal">Bulk / Block Deal ≥ ₹ cr</option>
              <option value="net_bulk_buy">Net Bulk/Block Buy ≥ ₹ cr (30D, net of flips)</option>
              <option value="matched_block">Matched Block Transfer ≥ ₹ cr (30D, buyer ≈ seller)</option>
              <option value="pledge_above">Promoter Pledge ≥ %</option>
              <option value="screen">Custom Multi-Condition Screen</option>
            </select></div>
            <div class="bc-field" id="alSymWrap"><label>Symbol</label><input class="bc-input" id="alSym" list="alSymList" value="${BC.esc(snap.selected || '')}" placeholder="RELIANCE"><datalist id="alSymList">${snap.active.slice(0, 400).map(x => `<option value="${BC.esc(x.symbol)}"></option>`).join('')}</datalist></div>
            <div class="bc-field" id="alScrWrap" hidden><label>Screen</label><select class="bc-select" id="alScr">${screens.map(s => `<option value="${BC.esc(s.id)}">${BC.esc(s.name)}</option>`).join('')}</select></div>
            <div class="bc-field" id="alValWrap"><label>Threshold</label><input class="bc-input" id="alVal" type="number" step="0.05" placeholder="e.g. 1500 or 25"></div>
            <div class="bc-field"><label style="display:flex;align-items:center;gap:6px;margin-top:18px;cursor:pointer"><input type="checkbox" id="alWatchOnly"> Watchlist only</label></div>
            <div class="bc-field"><button class="bc-btn primary" type="submit">+ Add Alert</button></div>
          </form>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Active Alerts (${evaluated.length})</h2><span class="bc-panel-meta">${triggeredCount} triggered · signals are informational, not recommendations</span></div>
          ${!evaluated.length ? `<div class="bc-empty">No alerts configured yet. Alerts evaluate locally whenever prices load or sync, with duplicate suppression per session date.</div>` : `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Status</th><th>Target</th><th>Rule</th><th>Current Reading</th><th class="num">Actions</th></tr></thead>
            <tbody>${evaluated.map((a, idx) => `<tr>
              <td><span class="bc-pill ${a.snoozed ? '' : a.triggered ? 'neg' : 'pos'}">${a.snoozed ? 'Snoozed' : a.triggered ? 'TRIGGERED' : 'Watching'}</span></td>
              <td>${a.symbol ? `<button class="bc-link-sym" data-open="${BC.esc(a.symbol)}">${BC.esc(a.symbol)}</button>` : `<strong>${BC.esc(a.screenName || 'Screen')}</strong>`}${a.watchOnly ? ' <span class="bc-pill">WL</span>' : ''}</td>
              <td>${BC.esc(a.type.replace(/_/g, ' '))}${a.value !== undefined && a.value !== '' ? ' ' + BC.esc(a.value) : ''}</td>
              <td class="muted">${BC.esc(a.note)}</td>
              <td class="num" style="white-space:nowrap">
                <button class="bc-btn sm" data-al-snooze="${idx}">${a.snoozed ? 'Resume' : 'Snooze'}</button>
                <button class="bc-btn sm danger" data-al-del="${idx}">×</button>
              </td>
            </tr>`).join('')}</tbody>
          </table></div>`}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Alert History (${histRows.length} recent)</h2><button class="bc-btn sm" id="bcHistClear" ${histRows.length ? '' : 'disabled'}>Clear Log</button></div>
          ${!histRows.length ? '<div class="bc-note">Triggered alerts are logged once per session date (duplicate-alert suppression active).</div>' : `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Session</th><th>Target</th><th>Condition</th><th>Reading</th></tr></thead>
            <tbody>${histRows.map(h => `<tr><td class="muted">${BC.esc(h.session)}</td><td><strong>${BC.esc(h.target)}</strong></td><td>${BC.esc((h.type || '').replace(/_/g, ' '))}</td><td class="muted">${BC.esc(h.note)}</td></tr>`).join('')}</tbody>
          </table></div>`}
        </section>

        <div class="bc-note info"><strong>Notification scope:</strong> Alerts are stored in this browser and evaluate when T1 is open and market data loads or syncs. Unattended push or server-side notifications are not currently implemented; adding repository secrets alone will not enable them.</div>`;
    }

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Automation &amp; Scanning</div>
          <h1>Custom Screener &amp; Alerts</h1>
          <p class="bc-sub">Build reusable multi-factor technical, fundamental, ownership, and red-flag screens and set persistent browser alerts evaluated locally on every sync.</p>
        </div>
      </div>

      <div class="bc-tabs">
        <button class="${alertsTab === 'screener' ? 'active' : ''}" data-atab="screener">Custom Screener</button>
        <button class="${alertsTab === 'alerts' ? 'active' : ''}" data-atab="alerts">Alert Rules ${triggeredCount ? '(' + triggeredCount + ' triggered)' : '(' + evaluated.length + ')'}</button>
      </div>

      ${body}
    </div>`;

    host.querySelectorAll('[data-atab]').forEach(b => b.onclick = () => { alertsTab = b.dataset.atab; renderAlertsDesk(host); });
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => BC.openStock(b.dataset.open));
    host.querySelector('[data-open-3bo]')?.addEventListener('click', () => BC.getModule('radar')?.open3BO());
    host.querySelectorAll('[data-scpick]').forEach(b => b.onclick = () => {
      selectedScreenId = b.dataset.scpick;
      const found = screens.find(s => s.id === selectedScreenId);
      if (found) draftRule = { ...DEFAULT_RULE, ...found.rule, name: '' };
      renderAlertsDesk(host);
    });

    const readRule = () => ({
      minRS: host.querySelector('#rMinRS')?.value ?? '',
      minClose: host.querySelector('#rMinClose')?.value ?? '',
      minTurn: host.querySelector('#rMinTurn')?.value ?? '',
      maxNear: host.querySelector('#rMaxNear')?.value ?? '',
      maxADR: host.querySelector('#rMaxADR')?.value ?? '',
      minVol: host.querySelector('#rMinVol')?.value ?? '',
      minGap: host.querySelector('#rMinGap')?.value ?? '',
      maxGap: host.querySelector('#rMaxGap')?.value ?? '',
      above20: !!host.querySelector('#rA20')?.checked,
      above50: !!host.querySelector('#rA50')?.checked,
      above200: !!host.querySelector('#rA200')?.checked,
      fii: host.querySelector('#rFii')?.value ?? '',
      sector: host.querySelector('#rSector')?.value ?? '',
      minRoe: host.querySelector('#rMinRoe')?.value ?? '',
      maxPe: host.querySelector('#rMaxPe')?.value ?? '',
      minSalesYoy: host.querySelector('#rMinSalesYoy')?.value ?? '',
      minPatYoy: host.querySelector('#rMinPatYoy')?.value ?? '',
      maxDe: host.querySelector('#rMaxDe')?.value ?? '',
      maxPledge: host.querySelector('#rMaxPledge')?.value ?? '',
      maxRisk: host.querySelector('#rMaxRisk')?.value ?? '',
      bulkDays: host.querySelector('#rBulkDays')?.value ?? '',
      bulkType: host.querySelector('#rBulkType')?.value ?? '',
      minNetBuyCr: host.querySelector('#rMinNetBuyCr')?.value ?? '',
      setup: 'all',
    });
    ['#rMinRS', '#rMinClose', '#rMinTurn', '#rMaxNear', '#rMaxADR', '#rMinVol', '#rMinGap', '#rMaxGap', '#rFii', '#rSector', '#rA20', '#rA50', '#rA200', '#rMinRoe', '#rMaxPe', '#rMinSalesYoy', '#rMinPatYoy', '#rMaxDe', '#rMaxPledge', '#rMaxRisk', '#rBulkDays', '#rBulkType', '#rMinNetBuyCr'].forEach(sel => {
      const el = host.querySelector(sel);
      if (el) el.onchange = () => { selectedScreenId = 'custom'; draftRule = { ...draftRule, ...readRule(), name: host.querySelector('#rName')?.value || '' }; renderAlertsDesk(host); };
    });
    const saveBtn = host.querySelector('#bcScSave');
    if (saveBtn) saveBtn.onclick = () => {
      const name = (host.querySelector('#rName')?.value || '').trim() || 'Custom Screen ' + (screens.length - BUILTIN_SCREENS.length + 1);
      const id = 'scr-' + Date.now();
      const next = [...screens, { id, name, builtin: false, rule: readRule() }];
      saveUserScreens(next); selectedScreenId = id; BC.toast('Saved screen "' + name + '"'); renderAlertsDesk(host);
    };
    const delBtn = host.querySelector('#bcScDel');
    if (delBtn) delBtn.onclick = () => {
      saveUserScreens(screens.filter(s => s.id !== selectedScreenId)); selectedScreenId = 'builtin-vcp'; renderAlertsDesk(host);
    };
    const starAll = host.querySelector('#bcScStarAll');
    if (starAll) starAll.onclick = () => {
      const top = matches.slice(0, 10);
      top.forEach(x => BC.addToWatchlist(x.symbol, true));
      BC.toast('Starred ' + top.length + ' stock(s) into Watchlist');
    };
    const csvBtn = host.querySelector('#bcScCsv');
    if (csvBtn) csvBtn.onclick = () => {
      const csv = BC.toCSV(
        ['Symbol', 'Sector', 'Close', 'RS', 'Pivot Gap %', 'ADR %', 'Vol Ratio', 'Turnover Cr', `Net Bulk ${bulkWinDays}D Cr`, 'Top Buyer', 'Latest Buy Date'],
        matches.map(x => {
          const ds = BC.getDealSummary?.(x.symbol, bulkWinDays);
          return [x.symbol, x.industry || '', x.close, x.rs ?? '', BC.fmt(x.gap, 2), BC.fmt(x.adr, 2), BC.fmt(x.rvol, 2), BC.fmt(x.turn, 2), ds ? ds.netCr.toFixed(2) : '', ds?.topBuyer || '', ds?.latestBuyDate || ''];
        })
      );
      BC.downloadFile('custom-screen.csv', csv, 'text/csv');
      BC.toast('Screener CSV exported');
    };
    host.querySelector('#bcAlertsExport')?.addEventListener('click', () => {
      const payload = { schema: 't1-screens-alerts-v1', exportedAt: new Date().toISOString(), screens: loadScreens().filter(s => !s.builtin), alerts: loadAlerts() };
      BC.downloadFile('t1-screens-alerts-backup.json', JSON.stringify(payload, null, 2), 'application/json');
      BC.toast(`Backed up ${payload.screens.length} screen(s) & ${payload.alerts.length} alert(s)`);
    });
    host.querySelector('#bcAlertsImport')?.addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f || f.size > 2 * 1024 * 1024) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (!parsed || parsed.schema !== 't1-screens-alerts-v1' || !Array.isArray(parsed.screens) || !Array.isArray(parsed.alerts)) {
          throw new Error('Invalid screens/alerts backup schema');
        }
        saveUserScreens(parsed.screens);
        saveAlerts(parsed.alerts);
        window.BCHub?.updateBadge();
        BC.toast(`Restored ${parsed.screens.length} screen(s) & ${parsed.alerts.length} alert(s)`);
        renderAlertsDesk(host);
      } catch (err) {
        BC.toast('Restore failed: ' + (err.message || 'invalid file'), 'warn');
      }
    });

    const alType = host.querySelector('#alType');
    const noValTypes = new Set(['screen', 'pivot_cross', 'breakdown_20d', 'macd_bull', 'macd_bear', 'ma_cross_up', 'ma_cross_dn', 'squeeze_on', 'squeeze_release', 'pocket_pivot', 'obv_60d_div', 'risk_filing', 'catalyst_reacted', 'unexplained_move', 'filing_overdue']);
    if (alType) alType.onchange = () => {
      const isScr = alType.value === 'screen';
      host.querySelector('#alSymWrap').hidden = isScr;
      host.querySelector('#alScrWrap').hidden = !isScr;
      host.querySelector('#alValWrap').hidden = noValTypes.has(alType.value);
    };
    const alForm = host.querySelector('#bcAlertForm');
    if (alForm) alForm.onsubmit = e => {
      e.preventDefault();
      const type = host.querySelector('#alType').value;
      const watchOnly = !!host.querySelector('#alWatchOnly')?.checked;
      const list = loadAlerts();
      if (type === 'screen') {
        const sid = host.querySelector('#alScr').value;
        const sc = screens.find(s => s.id === sid);
        list.push({ id: 'al-' + Date.now(), type, screenId: sid, screenName: sc?.name || sid, watchOnly, snoozed: false });
      } else {
        const sym = host.querySelector('#alSym').value.trim().toUpperCase();
        const val = host.querySelector('#alVal').value;
        if (!sym) return;
        if (THRESHOLD_TYPES.has(type) && !hasNumeric(val)) { BC.toast('Enter a valid numeric threshold'); return; }
        list.push({ id: 'al-' + Date.now(), type, symbol: sym, value: noValTypes.has(type) ? '' : val, watchOnly, snoozed: false });
      }
      saveAlerts(list); window.BCHub?.updateBadge(); BC.toast('Alert created'); renderAlertsDesk(host);
    };
    host.querySelector('#bcHistClear')?.addEventListener('click', () => { saveAlertHistory([]); renderAlertsDesk(host); });
    host.querySelectorAll('[data-al-snooze]').forEach(b => b.onclick = () => {
      const list = loadAlerts(); const it = list[+b.dataset.alSnooze];
      if (it) { it.snoozed = !it.snoozed; saveAlerts(list); window.BCHub?.updateBadge(); renderAlertsDesk(host); }
    });
    host.querySelectorAll('[data-al-del]').forEach(b => b.onclick = () => {
      const list = loadAlerts(); list.splice(+b.dataset.alDel, 1); saveAlerts(list); window.BCHub?.updateBadge(); renderAlertsDesk(host);
    });
    const permBtn = host.querySelector('#bcNotifyPerm');
    if (permBtn) permBtn.onclick = async () => {
      if (typeof Notification === 'undefined') { BC.toast('Browser notifications not supported here', 'warn'); return; }
      const p = await Notification.requestPermission();
      BC.toast('Notification permission: ' + p);
      renderAlertsDesk(host);
    };
  }

  window.addEventListener('bc-live-deals', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'alerts') renderAlertsDesk(hv);
  });

  BC.register('briefing', { render: renderBriefing, title: 'Briefing' });
  BC.register('alerts', { render: renderAlertsDesk, evaluateAllAlerts, loadScreens, title: 'Screens & Alerts' });
})();
