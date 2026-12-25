/* Suite 6: Daily Market Briefing, Custom Multi-Rule Screener & Price/Setup Alerts Engine */
(() => {
  'use strict';
  const BC = window.BC;
  const SCREENS_KEY = 'breakouts-custom-screens-v1';
  const ALERTS_KEY = 'breakouts-alerts-v1';
  const THRESHOLD_TYPES = new Set(['price_above', 'price_below', 'rs_above', 'vol_above', 'rs_below', 'rsi_above', 'rsi_below']);
  const hasNumeric = v => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  const sortNumber = v => hasNumeric(v) ? Number(v) : -Infinity;

  const BUILTIN_SCREENS = [
    { id: 'builtin-vcp', name: 'High-RS Tight Coils', builtin: true, rule: { minRS: 75, minTurn: 2, maxNear: 15, maxADR: 6, above50: true, above200: true, setup: 'all', fii: '' } },
    { id: 'builtin-inst', name: 'Institutional Accumulators', builtin: true, rule: { minRS: 65, minTurn: 2, above50: true, setup: 'all', fii: 'both' } },
    { id: 'builtin-vol', name: 'Fresh Volume Breaks', builtin: true, rule: { minRS: 70, minVol: 1.5, minGap: 0, maxGap: 6, above50: true, setup: 'all', fii: '' } },
    { id: 'builtin-trend', name: 'Low-ADR Trend Leaders', builtin: true, rule: { minRS: 80, maxADR: 4.2, maxNear: 12, above20: true, above50: true, above200: true, setup: 'all', fii: '' } },
  ];

  let alertsTab = 'screener';
  let draftRule = { name: '', minRS: 75, maxRS: '', minClose: 30, maxClose: '', minTurn: 2, maxNear: 15, minGap: '', maxGap: '', maxADR: '', minVol: '', above20: false, above50: true, above200: false, sector: '', setup: 'all', fii: '' };
  let selectedScreenId = 'builtin-vcp';
  let lastNotified = new Set();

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
    if (baseTypes.has(a.type)) return BC.evaluateAlert(a, snap.metricsMap, sMap);
    const m = snap.metricsMap.get(a.symbol);
    if (!m) return { triggered: false, note: 'Symbol not in loaded tape' };
    if (m.excluded) return { triggered: false, note: 'Excluded: unresolved corporate action' };
    if (a.watchOnly && !snap.watchlist.has(a.symbol)) return { triggered: false, note: 'Not in watchlist' };
    const I = window.BCIntel;
    const ind = I?.indicatorSnapshot ? I.indicatorSnapshot(snap.series(a.symbol)) : null;
    const th = hasNumeric(a.value) ? Number(a.value) : null;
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
    if (a.type === 'mfi_below') return { triggered: !!(ind && BC.finite(ind.mfi14) && ind.mfi14 <= th), note: `MFI(14) ${BC.fmt(ind?.mfi14, 1)} (≤ ${th || 25})` };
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

  function buildBriefingMarkdown(snap, triggered, topSectors, candidates, events, deals) {
    const lines = [
      `# Daily Market Briefing — ${snap.latest || 'Sample Session'}`,
      `Regime: **${snap.breadth.regime}** | Active: ${snap.breadth.total} | Above 20D: ${BC.fmt(snap.breadth.above20, 0)}% | 50D: ${BC.fmt(snap.breadth.above50, 0)}% | 200D: ${BC.fmt(snap.breadth.above200, 0)}%`,
      `Near 52W High (≤2%): ${snap.breadth.highs} | Down ≥30%: ${snap.breadth.lows} | Median 21D: ${BC.fmtSigned(snap.universe.med21, 1, '%')}`,
      '',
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
    const snap = BC.snapshot();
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
    const eventsData = BC.getModule('hub')?.loadEvents?.().events || [];
    const notableEvents = eventsData
      .filter(e => (Array.isArray(e.tags) && (e.tags.includes('order_win') || e.tags.includes('capacity_expansion'))) || snap.watchlist.has(e.symbol))
      .slice(0, 6);
    const deals = (BC.getModule('flows')?.getAllDeals?.() || []).slice(0, 5);
    const regCls = snap.breadth.regime === 'Broad strength' ? 'pos' : snap.breadth.regime === 'Weak breadth' ? 'neg' : 'warn';

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Daily Digest ${snap.isDemo ? '· Sample prices (NOT live market)' : '· ' + BC.esc(snap.latest)}</div>
          <h1>Market Briefing</h1>
          <p class="bc-sub">Executive snapshot combining breadth regime, sector rotation, priority setups (failed breakouts strictly excluded), triggered alerts, corporate filings, and institutional deals.</p>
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
    host.querySelector('#bcBriefBackOverview')?.addEventListener('click', () => window.BCHub?.open('today'));
    host.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => window.BCHub?.open(b.dataset.nav));
    const goA = host.querySelector('#bcBriefGoAlerts'); if (goA) goA.onclick = () => { alertsTab = 'alerts'; window.BCHub?.open('alerts'); };
    host.querySelector('#bcBriefPrint').onclick = () => window.print();
    host.querySelector('#bcBriefCopy').onclick = () => {
      const md = buildBriefingMarkdown(snap, triggered, topSectors, candidates, notableEvents, deals);
      navigator.clipboard?.writeText(md).then(() => BC.toast('Briefing copied as Markdown')).catch(() => BC.downloadFile('briefing.md', md, 'text/markdown'));
    };
  }

  function renderAlertsDesk(host) {
    const snap = BC.snapshot();
    const screens = loadScreens();
    const ownMap = BC.getOwnershipDeltaMap();
    const { evaluated, triggeredCount } = evaluateAllAlerts();
    const activeScreen = screens.find(s => s.id === selectedScreenId);
    const activeRule = activeScreen ? activeScreen.rule : draftRule;

    const matches = snap.active.filter(x => BC.evaluateRule(x, activeRule, ownMap.get(x.symbol)))
      .sort((a, b) => (b.rs || 0) - (a.rs || 0));

    let body = '';
    if (alertsTab === 'screener') {
      body = `
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Saved &amp; Built-In Screens</h2>
            <span class="bc-panel-meta">${matches.length} matching stocks</span>
          </div>
          <div class="bc-controls">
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
          </div>
          <div class="bc-controls" style="margin-top:12px">
            <label style="font-size:12.2px"><input type="checkbox" id="rA20" ${activeRule.above20 ? 'checked' : ''}> &gt; SMA 20</label>
            <label style="font-size:12.2px"><input type="checkbox" id="rA50" ${activeRule.above50 ? 'checked' : ''}> &gt; SMA 50</label>
            <label style="font-size:12.2px"><input type="checkbox" id="rA200" ${activeRule.above200 ? 'checked' : ''}> &gt; SMA 200</label>
            <button class="bc-btn primary sm" id="bcScSave" style="margin-left:auto">Save as Custom Screen</button>
          </div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Matching Stocks (${matches.length})</h2><span class="bc-panel-meta">Sorted by RS rating</span></div>
          ${!matches.length ? `<div class="bc-empty">No stocks satisfy every active rule right now. Try relaxing RS, ADR, or ownership filters.</div>` : `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Sector</th><th>Trend</th><th class="num">Close ₹</th><th class="num">RS</th><th class="num">Gap %</th><th class="num">ADR %</th><th class="num">Vol ×</th><th class="num">Turn ₹cr</th></tr></thead>
            <tbody>${matches.slice(0, 100).map(x => `<tr>
              <td><button class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
              <td class="muted">${BC.esc(x.industry || '—')}</td>
              <td>${(() => { const s = snap.series(x.symbol); if (Array.isArray(s) && s.length >= 2) return BC.sparkSVG(s); if (BC.finite(x.ret21)) return `<span class="bc-pill ${x.ret21 >= 0 ? 'pos' : 'neg'}">${BC.fmtSigned(x.ret21, 1, '%')}</span>`; return '<span class="muted">—</span>'; })()}</td>
              <td class="num">${BC.fmt(x.close, 2)}</td>
              <td class="num"><strong>${x.rs ?? '—'}</strong></td>
              <td class="num ${BC.clsSign(x.gap)}">${BC.fmtSigned(x.gap, 1, '%')}</td>
              <td class="num">${BC.fmt(x.adr, 1)}%</td>
              <td class="num">${BC.fmt(x.rvol, 2)}×</td>
              <td class="num">${BC.fmt(x.turn, 1)}</td>
            </tr>`).join('')}</tbody>
          </table></div>`}
        </section>`;
    } else {
      const histRows = loadAlertHistory().slice().reverse().slice(0, 20);
      body = `
        <section class="bc-panel">
          <div class="bc-panel-head">
            <h2>Create Alert Rule</h2>
            <button class="bc-btn sm" id="bcNotifyPerm">${typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Browser alerts ON' : 'Enable Browser Notifications'}</button>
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
              <option value="screen">Custom Multi-Condition Screen</option>
            </select></div>
            <div class="bc-field" id="alSymWrap"><label>Symbol</label><input class="bc-input" id="alSym" list="alSymList" value="${BC.esc(snap.selected || '')}" placeholder="RELIANCE"><datalist id="alSymList">${snap.active.slice(0, 400).map(x => `<option value="${BC.esc(x.symbol)}"></option>`).join('')}</datalist></div>
            <div class="bc-field" id="alScrWrap" hidden><label>Screen</label><select class="bc-select" id="alScr">${screens.map(s => `<option value="${BC.esc(s.id)}">${BC.esc(s.name)}</option>`).join('')}</select></div>
            <div class="bc-field" id="alValWrap"><label>Threshold</label><input class="bc-input" id="alVal" type="number" step="0.05" placeholder="e.g. 1500 or 60"></div>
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

        <div class="bc-note info"><strong>Notification scope:</strong> Alerts are stored in this browser and evaluate when T1 is open and market data loads or syncs. Unattended Telegram or server-side notifications are not currently implemented; adding repository secrets alone will not enable them.</div>`;
    }

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Automation &amp; Scanning</div>
          <h1>Custom Screener &amp; Alerts</h1>
          <p class="bc-sub">Build reusable multi-factor technical + institutional screens and set persistent browser alerts evaluated locally on every sync.</p>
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
    host.querySelectorAll('[data-scpick]').forEach(b => b.onclick = () => {
      selectedScreenId = b.dataset.scpick;
      const found = screens.find(s => s.id === selectedScreenId);
      if (found) draftRule = { ...draftRule, ...found.rule, name: '' };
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
      setup: 'all',
    });
    ['#rMinRS', '#rMinClose', '#rMinTurn', '#rMaxNear', '#rMaxADR', '#rMinVol', '#rMinGap', '#rMaxGap', '#rFii', '#rSector', '#rA20', '#rA50', '#rA200'].forEach(sel => {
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
      const csv = BC.toCSV(['Symbol', 'Sector', 'Close', 'RS', 'Pivot Gap %', 'ADR %', 'Vol Ratio', 'Turnover Cr'], matches.map(x => [x.symbol, x.industry || '', x.close, x.rs ?? '', BC.fmt(x.gap, 2), BC.fmt(x.adr, 2), BC.fmt(x.rvol, 2), BC.fmt(x.turn, 2)]));
      BC.downloadFile('custom-screen.csv', csv, 'text/csv');
      BC.toast('Screener CSV exported');
    };

    const alType = host.querySelector('#alType');
    const noValTypes = new Set(['screen', 'pivot_cross', 'breakdown_20d', 'macd_bull', 'macd_bear', 'ma_cross_up', 'ma_cross_dn', 'squeeze_on', 'squeeze_release', 'pocket_pivot', 'obv_60d_div']);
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

  BC.register('briefing', { render: renderBriefing, title: 'Briefing' });
  BC.register('alerts', { render: renderAlertsDesk, evaluateAllAlerts, loadScreens, title: 'Screens & Alerts' });
})();
