/* Shared Entry Plan & Live Dual-Lab Entry Monitor (ALPHA Lab + Swing Lab)
 * Dual-exported UMD module (window.BCEntryMonitor & module.exports) for deterministic Node unit testing.
 * Strictly zero fabrication: missing trigger/stop/volume/quote values stay null and render honestly.
 * Live monitoring uses the existing delayed Yahoo Finance overlay (BCLive / live-data branch) plus EOD JSON snapshots.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BCEntryMonitor = api;
  if (root.document && !root.__BC_DISABLE_ENTRY_MONITOR) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', () => api.start());
    } else {
      setTimeout(() => api.start(), 0);
    }
  }
})(globalThis, function (root) {
  'use strict';

  const PREF_KEY = 'bc-entry-alerts-prefs-v1';
  const LOG_KEY = 'bc-entry-alerts-log-v1';
  const DEFAULT_MAX_CHASE_PCT = 3.0;
  const READY_DIST_PCT = 4.0;
  const REFRESH_COOLDOWN_MS = 60_000;
  const OPEN_POLL_MS = 3 * 60 * 1000;
  const CLOSED_POLL_MS = 15 * 60 * 1000;
  const MAX_LOG = 100;

  const ALPHA_SETUP_RULES = {
    VCP: 'Trend up (50>200) with contracting 10D ranges & volume dry-up (≤0.70× 50D). Wait for close/live break above pivot; backtest fills next-day open.',
    TIGHT10: 'Strong 63D momentum (>10%) with tight 10D range (≤6%) near 20D pivot. Enter on pivot break; backtest fills next-day open.',
    '52WH_BREAKOUT': 'Close within 2% of 52W high on ≥1.2× 20D volume (prior close < 98% of 52W high). Backtest fills next-day open.',
    RETEST: 'Pullback retest holding prior 20D pivot (low ≤1.015× pivot, close ≥ pivot, 5D ret <6%). Backtest fills next-day open.',
    DELIV_ACCUM: 'Uptrend near 52W high (≥−10%) with 20D delivery ≥45% and rising ≥+8 pp vs 60D. Backtest fills next-day open.',
    EARLY_LEADER: 'RS ≥85 within 7% of 52W high with positive 21D return (research-only lane; rejected in 2013–19).',
    PULLBACK20: 'Uptrend pullback touching SMA20 on quiet volume (≤1.2×) (research-only lane; rejected in 2013–19).',
    INSIDE_BAR: 'Inside-day compression with 10D range ≤8% in uptrend (weak OOS lane).',
  };

  const ALPHA_EXIT_PLAN = 'Swing evidence: hold ~20 sessions or exit on daily close below SMA20 (plus initial structural stop). Avoid tight 2R caps.';
  const SWING_VCP_ENTRY_RULE = '10D range <3.6×ATR, ≥92% of 52W high, breaks 10D high on >1.3× 50D avg volume. Backtest fills next-day open.';
  const SWING_VCP_EXIT_RULE = 'Default VCP sim: 3R target or 40 sessions (or stop hit / gap-through open).';

  const finite = v => v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v));
  const num = v => (finite(v) ? Number(v) : null);
  const round2 = v => (finite(v) ? Math.round(Number(v) * 100) / 100 : null);

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function fmtPx(v, dec = 2) {
    if (!finite(v)) return '—';
    return '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function fmtPct(v, signed = false, dec = 1) {
    if (!finite(v)) return '—';
    const n = Number(v);
    const prefix = signed && n > 0 ? '+' : '';
    return prefix + n.toFixed(dec) + '%';
  }

  function fmtVol(v) {
    if (!finite(v) || Number(v) <= 0) return '—';
    const n = Number(v);
    if (n >= 1e7) return (n / 1e7).toFixed(2) + ' cr';
    if (n >= 1e5) return (n / 1e5).toFixed(2) + ' L';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function fmtIstTime(ts) {
    if (!ts) return '';
    const d = ts instanceof Date ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d) + ' IST';
    } catch {
      return d.toISOString().slice(11, 16) + ' UTC';
    }
  }

  function normalizeQuote(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const price = num(raw.price ?? raw.ltp);
    if (price === null || price <= 0) return null;
    const tsRaw = raw.timestamp ?? raw.ts ?? null;
    const tsDate = tsRaw instanceof Date ? tsRaw : (tsRaw ? new Date(tsRaw) : null);
    const tsIso = tsDate && !Number.isNaN(tsDate.getTime()) ? tsDate.toISOString() : '';
    return {
      price,
      changePct: num(raw.changePct),
      volume: num(raw.volume),
      tsIso,
      delayed: raw.delayed !== false,
    };
  }

  function quoteIstDate(quote) {
    if (!quote?.tsIso) return '';
    const ms = Date.parse(quote.tsIso);
    if (!Number.isFinite(ms)) return '';
    return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function isQuoteEligibleForTrigger(quote, sessionDate) {
    if (!quote || !finite(quote.price) || quote.price <= 0) return false;
    const qDay = quoteIstDate(quote);
    if (!qDay) return false; // Undated quotes cannot trigger live entry alerts
    if (sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(sessionDate) && qDay < sessionDate) return false;
    const nowIstDay = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    if (qDay > nowIstDay) return false;
    return true;
  }

  function defaultQuoteLookup(sym) {
    try {
      if (root.BCLive?.getConfig?.()?.enabled === false) return null;
      return root.BCLive?.getQuote?.(sym) || null;
    } catch {
      return null;
    }
  }

  function statusRank(status) {
    if (status === 'ENTERED_BOTH') return 5;
    if (status === 'ENTERED_EOD' || status === 'ENTERED_NEW' || status === 'LIVE_TRIGGER') return 4;
    if (status === 'OPEN') return 3;
    if (status === 'READY') return 2;
    return 1;
  }

  function isEnteredStatus(status) {
    return status === 'ENTERED_EOD' || status === 'ENTERED_NEW' || status === 'LIVE_TRIGGER' || status === 'OPEN';
  }

  function isFreshEntryStatus(status) {
    return status === 'ENTERED_EOD' || status === 'ENTERED_NEW' || status === 'LIVE_TRIGGER';
  }

  function statusBadgeMeta(status) {
    switch (status) {
      case 'ENTERED_EOD': return { label: 'Entered (EOD)', cls: 'pos' };
      case 'ENTERED_NEW': return { label: 'New Signal', cls: 'pos' };
      case 'LIVE_TRIGGER': return { label: 'Live ≥ Trigger', cls: 'pos' };
      case 'EXTENDED': return { label: 'Skip · Extended', cls: 'warn' };
      case 'OPEN': return { label: 'Open Trade', cls: 'info' };
      case 'READY': return { label: 'Ready', cls: 'warn' };
      case 'WATCH': return { label: 'Watch', cls: '' };
      default: return { label: 'No Trigger', cls: '' };
    }
  }

  function classifyAlphaPick(pick, sessionDate, quoteRaw) {
    const sym = String(pick?.symbol || '').trim().toUpperCase();
    const close = num(pick?.close);
    const pivot = num(pick?.pivot);
    const stop = num(pick?.stop_ref ?? pick?.stop);
    const quote = normalizeQuote(quoteRaw);
    const setup = String(pick?.primary_setup || '').trim();
    const lifecycle = String(pick?.lifecycle || '').trim();
    const maxChasePx = pivot !== null && pivot > 0 ? round2(pivot * (1 + DEFAULT_MAX_CHASE_PCT / 100)) : null;

    const eodGapPct = close !== null && pivot !== null && pivot > 0 ? round2(((close / pivot) - 1) * 100) : null;
    const distToPivotPct = close !== null && pivot !== null && pivot > 0 && close < pivot ? round2(((pivot / close) - 1) * 100) : 0;
    const liveGapPct = quote && pivot !== null && pivot > 0 ? round2(((quote.price / pivot) - 1) * 100) : null;

    let riskPct = num(pick?.risk_pct);
    const refEntry = pivot !== null && pivot > 0 ? pivot : close;
    if (riskPct === null && refEntry !== null && refEntry > 0 && stop !== null && stop > 0 && stop < refEntry) {
      riskPct = round2(((refEntry - stop) / refEntry) * 100);
    }

    let status = 'WATCH';
    let triggerNote = '';
    const lcLow = lifecycle.toLowerCase();
    const closeClearedPivot = pivot === null || close === null || close >= pivot * 0.995;
    if ((lcLow === 'breakout' || lcLow === 'retest') && closeClearedPivot) {
      if (maxChasePx !== null && close !== null && close > maxChasePx) {
        status = 'EXTENDED';
        triggerNote = `${lifecycle} extended +${eodGapPct}% past pivot ${fmtPx(pivot)} — skip chase, wait for pullback`;
      } else {
        status = 'ENTERED_EOD';
        triggerNote = `${lifecycle} close on ${sessionDate || 'latest EOD'} · backtest fills next-day open`;
      }
    } else if (isQuoteEligibleForTrigger(quote, sessionDate) && pivot !== null && pivot > 0 && quote.price >= pivot) {
      if (maxChasePx !== null && quote.price > maxChasePx) {
        status = 'EXTENDED';
        triggerNote = `Delayed quote ${fmtPx(quote.price)} extended +${liveGapPct}% past max chase ${fmtPx(maxChasePx)} — skip chase`;
      } else {
        status = 'LIVE_TRIGGER';
        triggerNote = `Delayed quote ${fmtPx(quote.price)} ≥ pivot ${fmtPx(pivot)} (within ${DEFAULT_MAX_CHASE_PCT}% chase cap)`;
      }
    } else if (lcLow === 'breakout' || lcLow === 'retest') {
      status = 'READY';
      triggerNote = `Unconfirmed ${lifecycle}: close ${fmtPx(close)} still below pivot ${fmtPx(pivot)}`;
    } else if (lcLow === 'pre-breakout' || (pivot !== null && close !== null && close < pivot && distToPivotPct <= READY_DIST_PCT)) {
      status = 'READY';
      triggerNote = pivot !== null && close !== null ? `${fmtPct(distToPivotPct)} below pivot ${fmtPx(pivot)}` : 'Near breakout pivot';
    } else if (pivot !== null && close !== null && close < pivot) {
      status = 'WATCH';
      triggerNote = `Wait: ${fmtPct(distToPivotPct)} below pivot ${fmtPx(pivot)}`;
    } else if (pivot !== null && close !== null && close >= pivot) {
      status = 'READY';
      triggerNote = `At/above pivot ${fmtPx(pivot)} (${lifecycle || 'confirm setup'})`;
    } else {
      status = 'WATCH';
      triggerNote = 'Pivot level unavailable';
    }

    const entryRule = ALPHA_SETUP_RULES[setup] || (setup ? `${setup} setup — verify breakout pivot & volume; backtest fills next-day open.` : 'No technical entry rule assigned.');
    return {
      lab: 'ALPHA',
      symbol: sym,
      name: pick?.name || sym,
      setup: setup || lifecycle || 'Candidate',
      lifecycle: lifecycle || '—',
      lanes: Array.isArray(pick?._lanes) ? pick._lanes : [],
      status,
      entered: isEnteredStatus(status),
      freshEntry: isFreshEntryStatus(status),
      sessionDate: sessionDate || '',
      close,
      pivot,
      stop,
      target: null,
      riskPct,
      maxChasePx,
      volNeed: null,
      eodGapPct,
      distToPivotPct: pivot !== null && close !== null ? distToPivotPct : null,
      liveQuote: quote ? { ...quote, vsPivotPct: liveGapPct } : null,
      entryRule,
      exitRule: ALPHA_EXIT_PLAN,
      triggerNote,
      invalidation: pick?.invalidation || (stop !== null ? `Daily close below ${fmtPx(stop)}` : ''),
      why: pick?.why || '',
      whyNow: pick?.why_now || '',
      pillars: Array.isArray(pick?.pillars) ? pick.pillars : [],
      risks: Array.isArray(pick?.risks) ? pick.risks : [],
      rs: num(pick?.rs_pct),
      deliv20: num(pick?.deliv20_pct),
      delivDelta: num(pick?.deliv_delta_pp),
      turnCr: num(pick?.aturn20_cr),
      evidence: pick?.historical_evidence || null,
    };
  }

  function classifySwingItem(item, kind, lastDate, quoteRaw) {
    const sym = String(item?.sym || item?.symbol || '').trim().toUpperCase();
    const quote = normalizeQuote(quoteRaw);
    const trigger = num(item?.trigger ?? item?.entry);
    const stop = num(item?.stop);
    const target = num(item?.target);
    const close = num(item?.close);
    const volNeed = num(item?.vol_need);
    const maxChasePx = trigger !== null && trigger > 0 ? round2(trigger * (1 + DEFAULT_MAX_CHASE_PCT / 100)) : null;

    let riskPct = num(item?.risk_pct ?? item?.risk);
    if (riskPct === null && trigger !== null && trigger > 0 && stop !== null && stop > 0 && stop < trigger) {
      riskPct = round2(((trigger - stop) / trigger) * 100);
    }

    const distPct = num(item?.dist_pct) ?? (close !== null && trigger !== null && trigger > 0 && close < trigger ? round2(((trigger / close) - 1) * 100) : null);
    const liveGapPct = quote && trigger !== null && trigger > 0 ? round2(((quote.price / trigger) - 1) * 100) : null;

    let status = 'WATCH';
    let triggerNote = '';
    const dIn = String(item?.d_in || '');
    if (kind === 'signal') {
      status = 'ENTERED_NEW';
      triggerNote = `VCP breakout fired on ${lastDate || 'latest EOD'} · backtest enters next-day open`;
    } else if (kind === 'open') {
      status = 'OPEN';
      triggerNote = dIn ? `Opened ${dIn}${finite(item?.days) ? ` · ${item.days}d held` : ''}` : 'Active simulated VCP trade';
    } else if (isQuoteEligibleForTrigger(quote, lastDate) && trigger !== null && trigger > 0 && quote.price >= trigger) {
      if (maxChasePx !== null && quote.price > maxChasePx) {
        status = 'EXTENDED';
        triggerNote = `Delayed quote ${fmtPx(quote.price)} extended +${liveGapPct}% past max chase ${fmtPx(maxChasePx)} — skip chase`;
      } else {
        status = 'LIVE_TRIGGER';
        triggerNote = `Delayed quote ${fmtPx(quote.price)} ≥ trigger ${fmtPx(trigger)} (within ${DEFAULT_MAX_CHASE_PCT}% chase cap)`;
      }
    } else if (distPct !== null && distPct <= READY_DIST_PCT) {
      status = 'READY';
      triggerNote = `${fmtPct(distPct)} below trigger ${fmtPx(trigger)}`;
    } else {
      status = 'WATCH';
      triggerNote = distPct !== null ? `Wait: ${fmtPct(distPct)} below trigger ${fmtPx(trigger)}` : 'Tightening near 52W high';
    }

    return {
      lab: 'SWING',
      symbol: sym,
      name: sym,
      setup: item?.stratName || 'VCP',
      lifecycle: kind === 'signal' ? 'Signal' : kind === 'open' ? 'Open' : 'Forming',
      status,
      entered: isEnteredStatus(status),
      freshEntry: isFreshEntryStatus(status),
      sessionDate: dIn || lastDate || '',
      close,
      pivot: trigger,
      stop,
      target,
      riskPct,
      maxChasePx,
      volNeed,
      distToPivotPct: distPct,
      liveQuote: quote ? { ...quote, vsPivotPct: liveGapPct } : null,
      days: num(item?.days),
      net: num(item?.net),
      R: num(item?.R),
      rs: num(item?.rs63),
      fromHigh: num(item?.from_high),
      atrPct: num(item?.atr_pct),
      mktUp: item?.mkt_up !== false,
      sector: item?.sector || '',
      entryRule: SWING_VCP_ENTRY_RULE,
      exitRule: SWING_VCP_EXIT_RULE,
      triggerNote,
    };
  }

  function extractAlphaRows(picksPayload) {
    if (!picksPayload || typeof picksPayload !== 'object') return [];
    const bySym = new Map();
    const add = (lane, list) => {
      const arr = Array.isArray(list) ? list : (Array.isArray(list?.picks) ? list.picks : []);
      for (const r of arr) {
        const sym = String(r?.symbol || '').trim().toUpperCase();
        if (!sym) continue;
        const prev = bySym.get(sym);
        if (!prev) {
          bySym.set(sym, { ...r, _lanes: [lane] });
        } else {
          if (!prev._lanes.includes(lane)) prev._lanes.push(lane);
          if (prev.pivot == null && r.pivot != null) prev.pivot = r.pivot;
          if (prev.stop_ref == null && r.stop_ref != null) prev.stop_ref = r.stop_ref;
        }
      }
    };
    add('High Confluence', picksPayload.high_confluence);
    add('Technical Alpha', picksPayload.technical_alpha);
    add('Emerging', picksPayload.emerging_before_breakout);
    return [...bySym.values()];
  }

  function buildMonitorSnapshot(picksPayload, swingPayload, quoteLookup = () => null) {
    const alphaDate = String(picksPayload?.session_date || '');
    const swingDate = String(swingPayload?.lastDate || '');

    const alphaItems = extractAlphaRows(picksPayload).map(r => classifyAlphaPick(r, alphaDate, quoteLookup(r.symbol)));
    const alphaMap = new Map(alphaItems.map(x => [x.symbol, x]));

    const swingMap = new Map();
    const putSwing = (item, kind) => {
      const row = classifySwingItem(item, kind, swingDate, quoteLookup(item?.sym || item?.symbol));
      if (!row.symbol) return;
      const prev = swingMap.get(row.symbol);
      if (!prev || statusRank(row.status) > statusRank(prev.status)) swingMap.set(row.symbol, row);
    };
    for (const s of (swingPayload?.signals || [])) putSwing(s, 'signal');
    for (const t of (swingPayload?.openTrades || [])) putSwing(t, 'open');
    for (const f of (swingPayload?.forming || [])) putSwing(f, 'forming');
    const swingItems = [...swingMap.values()];

    const allSyms = new Set([...alphaMap.keys(), ...swingMap.keys()]);
    const bothEntered = [];
    const bothWatching = [];
    const alphaEntered = alphaItems.filter(x => x.entered);
    const swingEntered = swingItems.filter(x => x.entered);
    const combined = [];

    for (const sym of allSyms) {
      const a = alphaMap.get(sym) || null;
      const s = swingMap.get(sym) || null;
      const isBothEntered = !!(a?.entered && s?.entered);
      const isBothPresent = !!(a && s);
      const group = isBothEntered ? 'both_entered' : (a?.entered ? 'alpha_entered' : (s?.entered ? 'swing_entered' : (isBothPresent ? 'both_watching' : 'watching')));
      const row = {
        symbol: sym,
        alpha: a,
        swing: s,
        bothEntered: isBothEntered,
        bothPresent: isBothPresent,
        group,
        liveQuote: a?.liveQuote || s?.liveQuote || null,
        priority: isBothEntered ? 5 : ((a?.freshEntry && s?.freshEntry) ? 5 : (a?.freshEntry || s?.freshEntry ? 4 : (a?.entered || s?.entered ? 3 : (isBothPresent ? 2 : 1)))),
      };
      combined.push(row);
      if (isBothEntered) bothEntered.push(row);
      else if (isBothPresent) bothWatching.push(row);
    }

    combined.sort((x, y) => y.priority - x.priority || ((y.alpha?.rs ?? y.swing?.rs ?? 0) - (x.alpha?.rs ?? x.swing?.rs ?? 0)) || x.symbol.localeCompare(y.symbol));
    bothEntered.sort((x, y) => x.symbol.localeCompare(y.symbol));
    bothWatching.sort((x, y) => x.symbol.localeCompare(y.symbol));

    return {
      checkedAt: new Date().toISOString(),
      alphaDate,
      swingDate,
      alphaMap,
      swingMap,
      alphaItems,
      swingItems,
      alphaEntered,
      swingEntered,
      bothEntered,
      bothWatching,
      combined,
    };
  }

  function detectNewAlerts(snap, prevLog, prefs = {}) {
    const existing = Array.isArray(prevLog) ? prevLog : [];
    const seen = new Set(existing.map(x => x.dedupeKey));
    const bothOnly = prefs.notifyScope !== 'all';
    const nowIso = new Date().toISOString();
    const emitted = [];

    // 1. Highest priority: BOTH labs entered the same symbol
    for (const row of (snap?.bothEntered || [])) {
      const sess = [snap.alphaDate || 'na', snap.swingDate || 'na', row.alpha?.status || '', row.swing?.status || ''].join(':');
      const dedupeKey = `BOTH|${row.symbol}|${sess}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      emitted.push({
        dedupeKey,
        ts: nowIso,
        scope: 'BOTH',
        symbol: row.symbol,
        session: snap.alphaDate || snap.swingDate || '',
        title: `BOTH LABS ENTERED: ${row.symbol}`,
        body: `ALPHA: ${row.alpha?.setup} (${statusBadgeMeta(row.alpha?.status).label}${row.alpha?.pivot ? ' @ ' + fmtPx(row.alpha.pivot) : ''}) · Swing: ${row.swing?.setup} (${statusBadgeMeta(row.swing?.status).label}${row.swing?.pivot ? ' @ ' + fmtPx(row.swing.pivot) : ''})`,
        alphaStatus: row.alpha?.status || '',
        swingStatus: row.swing?.status || '',
      });
    }

    // 2. Single-lab fresh entries (unless user restricted notifications to both-only)
    if (!bothOnly) {
      for (const a of (snap?.alphaItems || [])) {
        if (!a.freshEntry || snap.bothEntered?.some(b => b.symbol === a.symbol)) continue;
        const dedupeKey = `ALPHA|${a.symbol}|${a.sessionDate || 'na'}|${a.status}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        emitted.push({
          dedupeKey,
          ts: nowIso,
          scope: 'ALPHA',
          symbol: a.symbol,
          session: a.sessionDate || '',
          title: `ALPHA Entry: ${a.symbol} (${statusBadgeMeta(a.status).label})`,
          body: `${a.setup}${a.pivot ? ' · Pivot ' + fmtPx(a.pivot) : ''}${a.stop ? ' · Stop ' + fmtPx(a.stop) : ''} · ${a.triggerNote}`,
          alphaStatus: a.status,
          swingStatus: '',
        });
      }
      for (const s of (snap?.swingItems || [])) {
        if (!s.freshEntry || snap.bothEntered?.some(b => b.symbol === s.symbol)) continue;
        const dedupeKey = `SWING|${s.symbol}|${s.sessionDate || 'na'}|${s.status}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        emitted.push({
          dedupeKey,
          ts: nowIso,
          scope: 'SWING',
          symbol: s.symbol,
          session: s.sessionDate || '',
          title: `Swing Lab Entry: ${s.symbol} (${statusBadgeMeta(s.status).label})`,
          body: `${s.setup}${s.pivot ? ' · Trig ' + fmtPx(s.pivot) : ''}${s.stop ? ' · Stop ' + fmtPx(s.stop) : ''} · ${s.triggerNote}`,
          alphaStatus: '',
          swingStatus: s.status,
        });
      }
    }

    return {
      emitted,
      nextLog: [...emitted, ...existing].slice(0, MAX_LOG),
    };
  }

  /* ---------- Browser State, Persistence & Polling ---------- */
  let prefs = { browserNotify: false, notifyScope: 'both' };
  let alertLog = [];
  let cachedPicks = null;
  let cachedSwing = null;
  const ALPHA_PAPER_KEY = 'bc-alpha-paper-v1';
  let alphaPaper = { open: [], closed: [], skipped: [], watchlist: [] };
  let lastSnap = null;
  let lastFetchMs = 0;
  let fetching = false;
  let started = false;
  let pollTimer = null;
  let panelFilter = 'all';
  let swingIsDemo = false;

  function loadStorage() {
    try {
      const pRaw = root.localStorage?.getItem(PREF_KEY);
      if (pRaw) {
        const parsed = JSON.parse(pRaw);
        if (parsed && typeof parsed === 'object') {
          prefs = {
            browserNotify: parsed.browserNotify === true,
            notifyScope: parsed.notifyScope === 'all' ? 'all' : 'both',
          };
        }
      }
      const lRaw = root.localStorage?.getItem(LOG_KEY);
      if (lRaw) {
        const parsed = JSON.parse(lRaw);
        if (Array.isArray(parsed)) alertLog = parsed.slice(0, MAX_LOG);
      }
      const aRaw = root.localStorage?.getItem(ALPHA_PAPER_KEY);
      if (aRaw) {
        const parsed = JSON.parse(aRaw);
        if (parsed && Array.isArray(parsed.open) && Array.isArray(parsed.closed)) {
          alphaPaper = {
            open: parsed.open.slice(0, 120),
            closed: parsed.closed.slice(0, 300),
            skipped: Array.isArray(parsed.skipped) ? parsed.skipped.slice(0, 40) : [],
            watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist.slice(0, 120) : [],
          };
        }
      }
    } catch {}
  }

  function savePrefs() {
    try { root.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {}
  }

  function saveLog() {
    try { root.localStorage?.setItem(LOG_KEY, JSON.stringify(alertLog.slice(0, MAX_LOG))); } catch {}
  }

  function saveAlphaPaper() {
    try { root.localStorage?.setItem(ALPHA_PAPER_KEY, JSON.stringify(alphaPaper)); } catch {}
  }

  function defaultEodLookup(sym) {
    try {
      const m = root.BC?.snapshot?.()?.metricsMap?.get?.(String(sym || '').toUpperCase());
      if (!m || !finite(m.close) || m.close <= 0) return null;
      const sma20 = num(m.s20 ?? m.sma20);
      return { close: Number(m.close), date: String(m.date || root.BC?.snapshot?.()?.latest || ''), ...(sma20 > 0 ? { sma20 } : {}) };
    } catch {
      return null;
    }
  }

  function calcNetAndR(entry, exitPx, stop) {
    if (!finite(entry) || entry <= 0 || !finite(exitPx) || exitPx <= 0) return { netPct: null, r: null };
    const netPct = round2(((exitPx / entry) - 1) * 100);
    const r = finite(stop) && stop > 0 && stop < entry ? round2((exitPx - entry) / (entry - stop)) : null;
    return { netPct, r };
  }

  const LEGACY_RECORDED_SRC = /^Recorded (?:Confluence|Technical)$/i;

  function syncAlphaPaperLedger(picksPayload, alphaItems, prevLedger, quoteLookup = () => null, eodLookup = () => null, opts = {}) {
    const rawOpen = Array.isArray(prevLedger?.open) ? prevLedger.open.map(x => ({ ...x })) : [];
    const ledger = {
      open: [],
      closed: Array.isArray(prevLedger?.closed) ? prevLedger.closed.map(x => ({ ...x })) : [],
      skipped: Array.isArray(prevLedger?.skipped) ? prevLedger.skipped.map(x => ({ ...x })) : [],
      watchlist: Array.isArray(prevLedger?.watchlist) ? prevLedger.watchlist.map(x => ({ ...x })) : [],
    };
    let changed = false;
    const seenWatch = new Set(ledger.watchlist.map(x => x.key));
    const addWatch = row => {
      if (!row.symbol || !(row.entry > 0) || !row.entryDate) return;
      const key = `${row.symbol}|${row.entryDate}`;
      if (seenWatch.has(key)) return;
      seenWatch.add(key);
      ledger.watchlist.unshift({ ...row, key });
      changed = true;
    };

    // Migrate legacy snapshot-only rows out of active open trades (never masquerade un-triggered picks as entered trades)
    for (const pos of rawOpen) {
      if (LEGACY_RECORDED_SRC.test(String(pos.source || ''))) {
        addWatch({
          symbol: pos.symbol,
          setup: pos.setup || 'ALPHA',
          source: pos.source,
          entryDate: pos.entryDate,
          entry: pos.entry,
          stop: pos.stop ?? null,
          riskPct: pos.riskPct ?? null,
        });
        changed = true;
      } else {
        ledger.open.push(pos);
      }
    }

    if (!picksPayload || typeof picksPayload !== 'object') return { ledger, changed };
    const sessionDate = String(picksPayload.session_date || '');
    const seenKeys = new Set([
      ...ledger.open.map(x => x.key),
      ...ledger.closed.map(x => x.key),
    ]);
    const seenSkipped = new Set(ledger.skipped.map(x => x.key));

    const addOpen = row => {
      if (!row.symbol || !(row.entry > 0) || !row.entryDate) return;
      const key = `${row.symbol}|${row.entryDate}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      ledger.open.unshift({ ...row, key });
      changed = true;
    };

    const addSkipped = row => {
      const key = `${row.symbol}|${row.entryDate}`;
      if (!row.symbol || !row.entryDate || seenSkipped.has(key) || seenKeys.has(key)) return;
      seenSkipped.add(key);
      ledger.skipped.unshift({ ...row, key });
      changed = true;
    };

    const ALPHA_REJECTED_LANES = new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR']);
    const brainCtx = opts.brainCtx || null;
    const decisionFn = typeof opts.decisionFn === 'function' ? opts.decisionFn : null;
    const brainLoaded = !brainCtx || brainCtx.loaded !== false;
    const LB = root.BCLabBrain;
    const roundTripCostPct = finite(opts.costPct) ? Number(opts.costPct) : 0;

    // 1. Live/EOD triggered entries from current ALPHA snapshot (gated by situational brain when active)
    for (const a of (alphaItems || [])) {
      if (!a.entered) continue;
      if (ALPHA_REJECTED_LANES.has(String(a.setup || '').toUpperCase())) {
        addSkipped({
          symbol: a.symbol,
          setup: a.setup || 'ALPHA',
          entryDate: a.sessionDate || sessionDate,
          decision: 'SKIP_BLOCKED',
          reason: `Rejected/research-only lane (${a.setup})`,
          trapLevel: 'TRAP RISK',
          stance: brainCtx?.weather?.stance || '',
        });
        continue;
      }
      if (ledger.open.some(o => o.symbol === a.symbol)) continue;
      if (!brainLoaded && !decisionFn) continue;
      const entryPx = a.status === 'LIVE_TRIGGER' && a.liveQuote?.price > 0
        ? a.liveQuote.price
        : (a.close ?? a.pivot);
      const entryDate = a.status === 'LIVE_TRIGGER' ? (quoteIstDate(a.liveQuote) || sessionDate) : sessionDate;
      let brainMeta = {};
      let evalRes = null;
      if (decisionFn) {
        evalRes = decisionFn(a, entryPx, entryDate);
      } else if (brainCtx && LB?.enrichStock && LB?.evaluateAutoTradeDecision) {
        const enriched = LB.enrichStock(a.symbol, {
          sector: a.sector || '',
          setup: a.setup || '',
          deliv20: a.deliv20 ?? undefined,
          delivDelta: a.delivDelta ?? undefined,
          turnCr: a.turnCr ?? undefined,
          riskPct: a.riskPct,
          pivot: a.pivot,
          stop: a.stop,
          close: a.close,
          livePx: a.liveQuote?.price ?? null,
          asOf: sessionDate,
        }, brainCtx);
        const sectorOpenCount = enriched?.sector
          ? ledger.open.filter(o => o.sector && o.sector === enriched.sector).length
          : 0;
        const openExposureRs = ledger.open.reduce((sum, o) => sum + (finite(o.positionVal) ? Number(o.positionVal) : 0), 0);
        const decision = LB.evaluateAutoTradeDecision(
          { ...a, pivot: entryPx, stop: a.stop, alreadyOpen: ledger.open.some(o => o.symbol === a.symbol) },
          enriched,
          brainCtx.weather,
          {
            slotsFree: brainCtx.weather?.maxSlots > 0 ? Math.max(0, brainCtx.weather.maxSlots - ledger.open.length) : 0,
            sectorOpenCount,
            openExposureRs: ledger.open.some(o => finite(o.positionVal)) ? openExposureRs : undefined,
          }
        );
        evalRes = { enriched, decision };
      }
      if (evalRes?.decision?.decision === 'SKIP_BLOCKED' || evalRes?.decision?.decision === 'WAIT_SLOT' || evalRes?.decision?.decision === 'WAIT_SECTOR') {
        addSkipped({
          symbol: a.symbol,
          setup: a.setup || 'ALPHA',
          entryDate,
          decision: evalRes.decision.decision,
          reason: (evalRes.decision.blockReasons || []).join('; ') || 'Blocked by situational check',
          trapLevel: evalRes.enriched?.trapLevel || '',
          stance: brainCtx?.weather?.stance || '',
        });
        continue;
      }
      if (evalRes?.decision?.decision === 'ALREADY_OPEN') continue;
      if (evalRes) {
        const sz = evalRes.decision?.sizing;
        brainMeta = {
          qty: sz?.qty ?? null,
          positionVal: sz?.positionVal ?? null,
          riskRs: sz?.riskRs ?? null,
          estCharges: sz?.estCharges ?? null,
          riskPctBudget: sz?.riskPctBudget ?? null,
          trapLevel: evalRes.enriched?.trapLevel || '',
          dealNetCr: evalRes.enriched?.dealNetCr ?? null,
          deliv20: evalRes.enriched?.deliv20 ?? null,
          sector: evalRes.enriched?.sector || a.sector || '',
          stance: brainCtx?.weather?.stance || '',
        };
      }
      addOpen({
        symbol: a.symbol,
        setup: a.setup || 'ALPHA',
        source: a.status === 'LIVE_TRIGGER' ? 'Live ≥ Pivot (delayed)' : (a.lanes?.[0] || 'ALPHA EOD'),
        entryDate,
        entry: round2(entryPx),
        stop: a.stop,
        initStop: a.stop,
        peakPx: round2(entryPx),
        beArmed: false,
        target: null,
        riskPct: a.riskPct,
        ...brainMeta,
      });
    }

    // 2. Dated selection_history.recent technical/confluence picks -> separate Watchlist Log (NOT entered trades)
    const techMap = new Map((alphaItems || []).map(a => [a.symbol, a]));
    for (const h of (picksPayload.selection_history?.recent || [])) {
      if (h?.bucket !== 'confluence' && h?.bucket !== 'technical') continue;
      const sym = String(h.symbol || '').trim().toUpperCase();
      const entry = num(h.entry_ref_close);
      const entryDate = String(h.date || '');
      const ref = techMap.get(sym);
      addWatch({
        symbol: sym,
        setup: h.setup || ref?.setup || 'ALPHA',
        source: h.bucket === 'confluence' ? 'Recorded Confluence' : 'Recorded Technical',
        entryDate,
        entry: round2(entry),
        stop: ref?.stop ?? null,
        riskPct: ref?.riskPct ?? null,
      });
    }

    // 3. Auto-close open forward trades on failure/invalidation, trailing breakeven (+1.5R), stop breach, SMA20 break, or 20-session horizon
    const invalidMap = new Map();
    for (const inv of (picksPayload.recently_invalidated || [])) {
      const sym = String(inv?.symbol || '').trim().toUpperCase();
      if (sym) invalidMap.set(sym, inv);
    }
    const stillOpen = [];
    for (const pos of ledger.open) {
      const inv = invalidMap.get(pos.symbol);
      const q = normalizeQuote(quoteLookup(pos.symbol));
      const eod = eodLookup(pos.symbol);
      const curPx = (isQuoteEligibleForTrigger(q, pos.entryDate) ? q.price : null) ?? num(eod?.close);
      const curDate = (isQuoteEligibleForTrigger(q, pos.entryDate) ? quoteIstDate(q) : '') || String(eod?.date || sessionDate || pos.entryDate);
      const daysHeld = pos.entryDate && curDate ? Math.max(0, Math.round((Date.parse(curDate + 'T00:00:00Z') - Date.parse(pos.entryDate + 'T00:00:00Z')) / 86400000)) : 0;

      // Track peak & trail stop to breakeven (+0.4% cost buffer) once +1.5R is reached
      const initStop = num(pos.initStop ?? pos.stop);
      let activeStop = num(pos.stop);
      let peakPx = Math.max(num(pos.peakPx) ?? pos.entry, curPx ?? pos.entry);
      let beArmed = !!pos.beArmed;
      if (initStop > 0 && initStop < pos.entry && peakPx >= pos.entry + 1.5 * (pos.entry - initStop)) {
        const beStop = round2(pos.entry * 1.004);
        if (!activeStop || beStop > activeStop) {
          activeStop = beStop;
          beArmed = true;
          pos.stop = activeStop;
          pos.beArmed = true;
          changed = true;
        }
      }
      if (peakPx > (num(pos.peakPx) ?? 0)) {
        pos.peakPx = round2(peakPx);
        changed = true;
      }

      let exitReason = '';
      let exitPx = null;
      let exitDate = curDate || sessionDate;
      if (inv && sessionDate && sessionDate >= pos.entryDate) {
        exitReason = 'Failed BO / Invalidated';
        exitPx = num(inv.close) ?? curPx ?? pos.entry;
        exitDate = sessionDate;
      } else if (activeStop > 0 && curPx !== null && curPx <= activeStop) {
        exitReason = beArmed ? 'BE Trail Stop (+1.5R)' : 'Stop Hit';
        exitPx = curPx;
      } else if (daysHeld >= 7 && finite(eod?.sma20) && curPx !== null && eod.sma20 > 0 && curPx < eod.sma20) {
        exitReason = 'SMA20 Trend Exit';
        exitPx = curPx;
      } else if (daysHeld >= 28 && curPx !== null) {
        exitReason = '20D Time Exit';
        exitPx = curPx;
      }

      if (exitReason && exitPx > 0) {
        const gross = calcNetAndR(pos.entry, exitPx, initStop);
        const netPct = gross.netPct !== null ? round2(gross.netPct - roundTripCostPct) : null;
        const r = finite(initStop) && initStop > 0 && initStop < pos.entry
          ? round2((((exitPx / pos.entry) - 1) - (roundTripCostPct / 100)) * pos.entry / (pos.entry - initStop))
          : null;
        ledger.closed.unshift({
          key: pos.key,
          symbol: pos.symbol,
          setup: pos.setup,
          source: pos.source,
          entryDate: pos.entryDate,
          exitDate,
          entry: pos.entry,
          exit: round2(exitPx),
          stop: initStop,
          finalStop: activeStop,
          peakPx: round2(peakPx),
          target: null,
          days: Math.max(1, daysHeld),
          reason: exitReason,
          grossPct: gross.netPct,
          costPct: roundTripCostPct,
          netPct,
          r,
          qty: pos.qty ?? null,
          riskRs: pos.riskRs ?? null,
          estCharges: pos.estCharges ?? null,
          trapLevel: pos.trapLevel || '',
          stance: pos.stance || '',
        });
        changed = true;
      } else {
        stillOpen.push(pos);
      }
    }
    ledger.open = stillOpen.slice(0, 120);
    ledger.closed = ledger.closed.slice(0, 300);
    ledger.skipped = ledger.skipped.slice(0, 40);
    ledger.watchlist = ledger.watchlist.slice(0, 120);
    return { ledger, changed };
  }

  function buildLabBooks(picksPayload, swingPayload, paperLedger, quoteLookup = () => null, eodLookup = () => null) {
    const alphaDate = String(picksPayload?.session_date || '');
    const swingDate = String(swingPayload?.lastDate || '');

    const liveMark = (sym, refDate) => {
      const q = normalizeQuote(quoteLookup(sym));
      if (isQuoteEligibleForTrigger(q, refDate)) {
        return { px: q.price, isLive: true, tsIso: q.tsIso, date: quoteIstDate(q) };
      }
      const eod = eodLookup(sym);
      if (eod && finite(eod.close) && eod.close > 0) {
        return { px: Number(eod.close), isLive: false, tsIso: '', date: String(eod.date || '') };
      }
      return { px: null, isLive: false, tsIso: '', date: '' };
    };

    const mapAlphaRow = (p, defaultStatus) => {
      const m = liveMark(p.symbol, p.entryDate);
      const ltp = m.px ?? p.entry;
      const { netPct, r } = calcNetAndR(p.entry, ltp, p.stop);
      const refD = m.date || alphaDate || p.entryDate;
      const days = p.entryDate && refD ? Math.max(0, Math.round((Date.parse(refD + 'T00:00:00Z') - Date.parse(p.entryDate + 'T00:00:00Z')) / 86400000)) : null;
      return {
        symbol: p.symbol,
        setup: p.setup || 'ALPHA',
        source: p.source || 'Forward Paper',
        entryDate: p.entryDate || '',
        entry: p.entry,
        ltp: round2(ltp),
        hasQuote: m.px !== null,
        isLive: m.isLive,
        stop: p.stop,
        target: p.target ?? null,
        riskPct: p.riskPct ?? (p.stop > 0 && p.entry > p.stop ? round2(((p.entry - p.stop) / p.entry) * 100) : null),
        days,
        netPct,
        r,
        status: defaultStatus || (p.source?.includes('Live') ? 'Live ≥ Pivot' : 'Open'),
        qty: p.qty ?? null,
        riskRs: p.riskRs ?? null,
        estCharges: p.estCharges ?? null,
        trapLevel: p.trapLevel || '',
        dealNetCr: p.dealNetCr ?? null,
        deliv20: p.deliv20 ?? null,
        sector: p.sector || '',
        stance: p.stance || '',
      };
    };

    // ALPHA real triggered open + closed + legacy/snapshot watchlist log (kept separate!)
    const rawOpen = Array.isArray(paperLedger?.open) ? paperLedger.open : [];
    const realOpen = rawOpen.filter(p => !LEGACY_RECORDED_SRC.test(String(p.source || '')));
    const legacyWatch = rawOpen.filter(p => LEGACY_RECORDED_SRC.test(String(p.source || '')));
    const alphaOpen = realOpen.map(p => mapAlphaRow(p));
    const alphaClosed = (paperLedger?.closed || []).map(c => ({ ...c }));
    const alphaSkipped = Array.isArray(paperLedger?.skipped) ? paperLedger.skipped.map(s => ({ ...s })) : [];
    const watchSeen = new Set();
    const alphaWatchlist = [...(Array.isArray(paperLedger?.watchlist) ? paperLedger.watchlist : []), ...legacyWatch]
      .filter(w => {
        const k = w.key || `${w.symbol}|${w.entryDate}`;
        if (!w.symbol || watchSeen.has(k)) return false;
        watchSeen.add(k);
        return true;
      })
      .map(w => mapAlphaRow(w, 'Snapshot'));

    // Also surface any recently_invalidated ALPHA setups not yet in closed as informational? No — keep closed strictly to tracked trades.

    // Swing Lab open (active trades + pending new VCP signals) + closed
    const swingOpen = [];
    for (const s of (swingPayload?.signals || [])) {
      const sym = String(s?.sym || '').toUpperCase();
      if (!sym) continue;
      const m = liveMark(sym, swingDate);
      const entry = num(s.trigger ?? s.close);
      const ltp = m.px ?? entry;
      const { netPct, r } = calcNetAndR(entry, ltp, num(s.stop));
      swingOpen.push({
        symbol: sym,
        setup: 'VCP',
        source: 'New Signal (fill next open)',
        entryDate: swingDate,
        entry,
        ltp: round2(ltp),
        hasQuote: m.px !== null,
        isLive: m.isLive,
        stop: num(s.stop),
        target: num(s.target),
        riskPct: num(s.risk_pct) ?? (num(s.stop) > 0 && entry > num(s.stop) ? round2(((entry - num(s.stop)) / entry) * 100) : null),
        days: 0,
        netPct,
        r,
        status: 'New Signal',
      });
    }
    for (const t of (swingPayload?.openTrades || [])) {
      const sym = String(t?.sym || '').toUpperCase();
      if (!sym) continue;
      const m = liveMark(sym, String(t.d_in || swingDate));
      const entry = num(t.entry);
      const fallbackNet = num(t.net);
      const computed = m.px !== null && entry > 0 ? calcNetAndR(entry, m.px, num(t.stop)) : { netPct: fallbackNet, r: num(t.R) };
      swingOpen.push({
        symbol: sym,
        setup: t.stratName || 'VCP',
        source: 'VCP · 3R / 40D',
        entryDate: String(t.d_in || ''),
        entry,
        ltp: round2(m.px ?? (entry > 0 && fallbackNet !== null ? entry * (1 + fallbackNet / 100) : null)),
        hasQuote: m.px !== null,
        isLive: m.isLive,
        stop: num(t.stop),
        target: num(t.target),
        riskPct: num(t.risk) ?? (num(t.stop) > 0 && entry > num(t.stop) ? round2(((entry - num(t.stop)) / entry) * 100) : null),
        days: num(t.days),
        netPct: computed.netPct,
        r: computed.r,
        status: 'Open',
      });
    }
    const swingClosed = (swingPayload?.closedTrades || []).map(t => ({
      symbol: String(t?.sym || '').toUpperCase(),
      setup: t.stratName || 'VCP',
      source: 'VCP · 3R / 40D',
      entryDate: String(t.d_in || ''),
      exitDate: String(t.d_out || ''),
      entry: num(t.entry),
      exit: num(t.exitPx),
      stop: num(t.stop),
      target: num(t.target),
      days: num(t.days),
      reason: String(t.reason || ''),
      netPct: num(t.net),
      r: num(t.R),
    })).filter(t => t.symbol);

    const summarize = (open, closed) => {
      const nets = closed.map(x => x.netPct).filter(finite);
      const rs = closed.map(x => x.r).filter(finite);
      const wins = nets.filter(v => v > 0).length;
      const up = nets.reduce((s, v) => s + Math.max(v, 0), 0);
      const dn = nets.reduce((s, v) => s + Math.max(-v, 0), 0);
      return {
        openCount: open.length,
        closedCount: closed.length,
        winPct: nets.length ? round2((wins / nets.length) * 100) : null,
        avgNetPct: nets.length ? round2(nets.reduce((s, v) => s + v, 0) / nets.length) : null,
        avgR: rs.length ? round2(rs.reduce((s, v) => s + v, 0) / rs.length) : null,
        pf: dn > 0 ? round2(up / dn) : null,
      };
    };

    return {
      alpha: { id: '__lab_alpha__', name: 'ALPHA Lab — Auto Book', asOf: alphaDate, open: alphaOpen, closed: alphaClosed, skipped: alphaSkipped, watchlist: alphaWatchlist, stats: summarize(alphaOpen, alphaClosed) },
      swing: { id: '__lab_swing__', name: 'Swing Lab — Auto Book', asOf: swingDate, costPct: num(swingPayload?.costPct), open: swingOpen, closed: swingClosed, stats: summarize(swingOpen, swingClosed) },
    };
  }

  function getLabBooks() {
    return buildLabBooks(cachedPicks, swingIsDemo ? null : cachedSwing, alphaPaper, defaultQuoteLookup, defaultEodLookup);
  }

  const ALPHA_RESEARCH_ONLY_SETUPS = new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR']);

  function buildPreTradeQueues(picksPayload, swingPayload, quoteLookup = () => null) {
    const snap = buildMonitorSnapshot(picksPayload, swingPayload, quoteLookup);
    const regimeLabel = String(picksPayload?.market_regime?.label || '');
    const regimeGuidance = String(picksPayload?.market_regime?.guidance || '');
    const alphaBlocked = regimeLabel === 'Weak';
    const alphaCapPct = regimeLabel === 'Weak' ? 0 : (regimeLabel === 'Mixed' ? 50 : (regimeLabel === 'Strong' || regimeLabel === 'EarlyRecovery' ? 100 : null));

    const buildAlphaEntry = a => {
      const reasons = [];
      if (a.rs !== null) reasons.push(`RS ${Math.round(a.rs)}`);
      if (a.whyNow) reasons.push(a.whyNow);
      else if (a.why) reasons.push(a.why);
      if (a.pillars?.length) reasons.push(...a.pillars.slice(0, 3));
      if (a.evidence && finite(a.evidence.hit_100_252d) && finite(a.evidence.n)) {
        reasons.push(`Analogue +100%/252d touch rate: ${Number(a.evidence.hit_100_252d).toFixed(1)}% (n=${a.evidence.n})`);
      }
      if (snap.swingMap.has(a.symbol)) reasons.push('Also tracked in Swing Lab');
      const cautions = [...(a.risks || [])];
      if (ALPHA_RESEARCH_ONLY_SETUPS.has(a.setup)) cautions.unshift(`Research-only lane (${a.setup} did not pass pre-2024 validation)`);
      if (alphaBlocked) cautions.unshift('Market regime is Weak (0% cap) — lab pauses new breakout buys');
      const action = a.status === 'ENTERED_EOD'
        ? 'Buy next open'
        : a.status === 'EXTENDED'
          ? 'Skip · Extended'
          : a.status === 'LIVE_TRIGGER'
            ? 'Live ≥ Pivot'
            : a.status === 'READY'
              ? 'Buy if ≥ Pivot'
              : 'Watch';
      const condition = a.status === 'ENTERED_EOD'
        ? `${a.lifecycle} fired on ${snap.alphaDate || 'prior close'} · backtest fills next-day open`
        : a.status === 'EXTENDED'
          ? a.triggerNote
          : a.pivot !== null
            ? `Trigger ≥ ${fmtPx(a.pivot)}${a.maxChasePx !== null ? ` (max chase ${fmtPx(a.maxChasePx)})` : ''}${a.distToPivotPct !== null && a.close !== null && a.close < a.pivot ? ` · ${fmtPct(a.distToPivotPct)} away` : ''}`
            : 'Waiting for breakout pivot level';
      return {
        symbol: a.symbol,
        setup: a.setup,
        status: a.status,
        action,
        condition,
        close: a.close,
        pivot: a.pivot,
        stop: a.stop,
        target: null,
        maxChasePx: a.maxChasePx,
        riskPct: a.riskPct,
        volNeed: null,
        distPct: a.distToPivotPct,
        liveQuote: a.liveQuote,
        inOtherLab: snap.swingMap.has(a.symbol),
        reasons,
        cautions,
      };
    };

    const alphaNextOpen = snap.alphaItems.filter(a => a.status === 'ENTERED_EOD').map(buildAlphaEntry);
    const alphaOnTrigger = snap.alphaItems
      .filter(a => a.status !== 'ENTERED_EOD')
      .sort((a, b) => statusRank(b.status) - statusRank(a.status) || ((a.distToPivotPct ?? 999) - (b.distToPivotPct ?? 999)) || ((b.rs ?? 0) - (a.rs ?? 0)))
      .map(buildAlphaEntry);

    const mktUpNow = swingPayload?.mktUpNow !== false;
    const rawOpenCount = Array.isArray(swingPayload?.openTrades) ? swingPayload.openTrades.length : 0;
    const simOpenCount = finite(swingPayload?.simOpenCount) ? Number(swingPayload.simOpenCount) : null;
    const slotsFree = simOpenCount !== null ? Math.max(0, 10 - simOpenCount) : null;
    const openSymSet = new Set([
      ...((Array.isArray(swingPayload?.allOpenSyms) ? swingPayload.allOpenSyms : []).map(x => String(x || '').toUpperCase())),
      ...((Array.isArray(swingPayload?.simOpenSyms) ? swingPayload.simOpenSyms : []).map(x => String(x || '').toUpperCase())),
      ...((Array.isArray(swingPayload?.openTrades) ? swingPayload.openTrades : []).map(t => String(t?.sym || '').toUpperCase())),
    ].filter(Boolean));
    const swingBlockedReason = !mktUpNow
      ? 'Market filter is CASH (≤ 200-DMA proxy) — Swing Lab skips new entries until the market proxy recovers above 200-DMA.'
      : slotsFree === 0
        ? 'All 10 portfolio simulator slots are occupied — Swing Lab waits for an exit before buying.'
        : '';

    const fmtShortIst = tsIso => {
      if (!tsIso) return '';
      const d = new Date(tsIso);
      if (Number.isNaN(d.getTime())) return '';
      try {
        return new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(d) + ' IST';
      } catch {
        return '';
      }
    };

    const buildSwingEntry = s => {
      const alreadyOpen = openSymSet.has(s.symbol);
      const reasons = [];
      if (s.rs !== null) reasons.push(`3M RS vs market ${s.rs >= 0 ? '+' : ''}${s.rs.toFixed(1)} pp`);
      if (s.fromHigh !== null) reasons.push(`${Math.abs(s.fromHigh).toFixed(1)}% off 52W high (must be ≤8%)`);
      reasons.push('10D range tightened (<3.6× ATR) in uptrend');
      if (s.atrPct !== null) reasons.push(`ATR ${s.atrPct.toFixed(1)}% of price`);
      if (s.sector) reasons.push(`Sector: ${s.sector}`);
      if (snap.alphaMap.has(s.symbol)) reasons.push('Also tracked in ALPHA Lab');
      const cautions = [];
      if (alreadyOpen) cautions.push('Already holds an open VCP trade — no duplicate entry');
      if (!mktUpNow) cautions.push('Will be skipped while market filter is CASH (≤200 DMA proxy)');
      else if (slotsFree === 0) cautions.push('Waiting for a free slot (10/10 simulator slots occupied)');
      if (s.riskPct !== null && s.riskPct > 10) cautions.push(`Wide base risk (${s.riskPct.toFixed(1)}%)`);
      const volStr = s.volNeed !== null && s.volNeed > 0 ? `>1.3× vol (≈ ${fmtVol(s.volNeed)})` : '>1.3× 50D avg vol';
      const action = s.status === 'ENTERED_NEW'
        ? 'Buy next open'
        : alreadyOpen
          ? 'Already Open'
          : s.status === 'EXTENDED'
            ? 'Skip · Extended'
            : s.status === 'LIVE_TRIGGER'
              ? 'Live ≥ Trigger'
              : s.status === 'READY'
                ? 'Buy if ≥ Trigger'
                : 'Watch';
      const eodAway = s.distToPivotPct !== null ? ` · ${fmtPct(s.distToPivotPct)} below (EOD)` : '';
      const condition = s.status === 'ENTERED_NEW'
        ? `VCP signal fired on ${snap.swingDate || 'prior close'} (${volStr}) · fills next-day open`
        : s.status === 'EXTENDED'
          ? s.triggerNote
          : alreadyOpen
            ? `Active VCP trade already open — new base trigger ${s.pivot !== null ? fmtPx(s.pivot) : '—'} is for reference only`
            : s.pivot !== null
              ? `Break ${fmtPx(s.pivot)} on ${volStr}${s.maxChasePx !== null ? ` (max chase ${fmtPx(s.maxChasePx)})` : ''}${eodAway}`
              : `Wait for 10D high break on ${volStr}`;
      return {
        symbol: s.symbol,
        setup: s.setup || 'VCP',
        status: alreadyOpen && s.status !== 'ENTERED_NEW' ? 'OPEN' : s.status,
        alreadyOpen,
        action,
        condition,
        close: s.close,
        pivot: s.pivot,
        stop: s.stop,
        target: s.target,
        maxChasePx: s.maxChasePx,
        riskPct: s.riskPct,
        volNeed: s.volNeed,
        distPct: s.distToPivotPct,
        liveQuote: s.liveQuote,
        inOtherLab: snap.alphaMap.has(s.symbol),
        reasons,
        cautions,
      };
    };

    const swingNextOpen = snap.swingItems.filter(s => s.status === 'ENTERED_NEW').map(buildSwingEntry);
    const swingOnTrigger = snap.swingItems
      .filter(s => s.lifecycle === 'Forming')
      .map(buildSwingEntry)
      .sort((a, b) => Number(a.alreadyOpen) - Number(b.alreadyOpen) || statusRank(b.status) - statusRank(a.status) || ((a.distPct ?? 999) - (b.distPct ?? 999)))
      .slice(0, 15);

    return {
      alpha: {
        asOf: snap.alphaDate,
        regimeLabel,
        regimeCapPct: alphaCapPct,
        regimeGuidance,
        blockedReason: alphaBlocked ? 'Market regime is Weak (0% exposure cap) — watchlist only; ALPHA pauses new breakout buys.' : '',
        nextOpen: alphaNextOpen,
        onTrigger: alphaOnTrigger,
      },
      swing: {
        asOf: snap.swingDate,
        mktUpNow,
        openCount: rawOpenCount,
        simOpenCount,
        slotsFree,
        blockedReason: swingBlockedReason,
        nextOpen: swingNextOpen,
        onTrigger: swingOnTrigger,
      },
    };
  }

  function getPreTradeQueues(swingOverride = null) {
    const sw = swingOverride || (swingIsDemo ? null : cachedSwing);
    return buildPreTradeQueues(cachedPicks, sw, defaultQuoteLookup);
  }

  function renderPreTradePanel(lab, queue, opts = {}) {
    if (!queue) return '';
    const isAlpha = lab === 'ALPHA';
    const dataAttr = opts.dataAttr || (isAlpha ? 'data-alpha-stock' : 'data-slsym');
    const extraAttr = isAlpha ? '' : ' data-slstrat="vcp"';
    const fmtShortIst = tsIso => {
      if (!tsIso) return '';
      const d = new Date(tsIso);
      if (Number.isNaN(d.getTime())) return '';
      try {
        return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + ' IST';
      } catch { return ''; }
    };
    const pillClassFor = r => {
      if (r.alreadyOpen && r.status === 'OPEN') return 'info';
      if (r.status === 'ENTERED_EOD' || r.status === 'ENTERED_NEW' || r.status === 'LIVE_TRIGGER') return 'pos';
      if (r.status === 'READY') return 'warn';
      return '';
    };
    const renderLiveSpan = r => {
      if (!r.liveQuote) return '';
      const t = fmtShortIst(r.liveQuote.tsIso);
      const vsPiv = finite(r.liveQuote.vsPivotPct) ? ` (${r.liveQuote.vsPivotPct >= 0 ? '+' : ''}${Number(r.liveQuote.vsPivotPct).toFixed(1)}% vs ${isAlpha ? 'piv' : 'trig'})` : '';
      return `<span class="em-live-span" title="Delayed market quote${t ? ' at ' + t : ''}${vsPiv}">Live <b>${fmtPx(r.liveQuote.price)}</b>${t ? ` <small>${esc(t)}</small>` : ''}</span>`;
    };
    const enrichRow = typeof opts.enrichRow === 'function' ? opts.enrichRow : null;
    const renderGroup = (title, emptyText, rows, badgeCls) => `
      <div class="em-pt-group">
        <div class="em-pt-head"><h3>${esc(title)} <span class="bc-pill ${badgeCls}">${rows.length}</span></h3></div>
        ${rows.length ? `<div class="em-pt-list">${rows.map(r => {
          const info = enrichRow ? enrichRow(r) : null;
          const badgesHtml = info?.badgesHtml || '';
          const blockWarn = info?.decision?.blockReasons?.length ? info.decision.blockReasons.join(' · ') : '';
          const allWarns = [
            ...(blockWarn ? [blockWarn] : []),
            ...(r.cautions || []),
            ...(info?.enriched?.trapFlags || []),
          ].filter((v, i, arr) => v && arr.indexOf(v) === i);
          const extraWhy = info?.enriched?.earningsSummary?.driver || (info?.enriched?.positives?.slice(0, 2).join(' · ') || '');
          const thesisHtml = info?.thesisHtml || '';
          return `
          <button type="button" class="em-pt-card${info?.decision?.decision === 'SKIP_BLOCKED' ? ' lb-card-blocked' : ''}" ${dataAttr}="${esc(r.symbol)}"${extraAttr}>
            <div class="em-pt-top">
              <strong>${esc(r.symbol)}</strong>
              <span class="em-card-pills">
                ${r.inOtherLab ? `<span class="bc-pill info">In ${isAlpha ? 'Swing' : 'ALPHA'}</span>` : ''}
                <span class="bc-pill ${pillClassFor(r)}">${esc(r.action)}</span>
                <span class="bc-pill">${esc(r.setup)}</span>
              </span>
            </div>
            ${badgesHtml}
            <div class="em-pt-cond"><strong>Plan:</strong> ${esc(r.condition)}</div>
            <div class="em-pt-lvls">
              <span>${isAlpha ? 'Pivot' : 'Trigger'} <b>${r.pivot !== null ? fmtPx(r.pivot) : '—'}</b></span>
              <span>Stop <b>${r.stop !== null ? fmtPx(r.stop) : '—'}</b>${r.riskPct !== null ? ` (−${Number(r.riskPct).toFixed(1)}%)` : ''}</span>
              ${r.target !== null ? `<span>3R <b>${fmtPx(r.target)}</b></span>` : `<span>Chase ≤ <b>${r.maxChasePx !== null ? fmtPx(r.maxChasePx) : '—'}</b></span>`}
              ${renderLiveSpan(r)}
            </div>
            ${thesisHtml || `<div class="em-pt-why"><strong>Why:</strong> ${esc(r.reasons.join(' · ') || 'Qualified by latest close screen.')}${extraWhy ? ` · ${esc(extraWhy)}` : ''}</div>
            ${allWarns.length ? `<div class="em-pt-warn"><strong>Watch out:</strong> ${esc(allWarns.slice(0, 3).join(' · '))}</div>` : ''}`}
          </button>`;
        }).join('')}</div>` : `<div class="td-meta" style="padding:6px 0">${esc(emptyText)}</div>`}
      </div>`;

    const slotMeta = queue.slotsFree !== null
      ? `Free sim slots: ${queue.slotsFree}/10`
      : `Raw open signals: ${queue.openCount} (10-slot count rebuilds on next snapshot)`;
    const metaBits = isAlpha
      ? `Prior close ${queue.asOf || '—'} · Regime: ${queue.regimeLabel || 'Unknown'}${queue.regimeCapPct !== null ? ` (${queue.regimeCapPct}% cap)` : ''}`
      : `Prior close ${queue.asOf || '—'} · Market filter: ${queue.mktUpNow ? 'ON (>200 DMA proxy)' : 'CASH (≤200 DMA proxy)'} · ${slotMeta}`;

    return `<section class="bc-panel em-pt-panel" id="${esc(opts.id || (isAlpha ? 'alphaPreTrade' : 'swingPreTrade'))}">
      <div class="bc-panel-head">
        <div>
          <div class="bc-eyebrow">BEFORE TRADE · NEXT SESSION PLAN · ${esc(metaBits)}</div>
          <h2>What ${isAlpha ? 'ALPHA Lab' : 'Swing Lab'} Might Buy Next &amp; Why</h2>
          <p class="bc-sub">Prepared from the prior EOD close so you can review exact triggers, volume requirements, stops, and reasons <em>before</em> the next session opens. Distance % uses EOD close; delayed Live ₹ shows its IST quote time.</p>
        </div>
      </div>
      ${queue.blockedReason ? `<div class="bc-note warn" style="margin-bottom:10px"><strong>Paused / Blocked:</strong> ${esc(queue.blockedReason)}</div>` : ''}
      ${renderGroup('Buy at Next Open (Signal Fired at Prior Close)', isAlpha ? 'No Breakout/Retest signals fired at the latest close.' : 'No new VCP breakout signals fired at the latest close.', queue.nextOpen, queue.nextOpen.length ? 'pos' : '')}
      ${renderGroup('Might Buy on Trigger (Watch / Pre-Breakout)', isAlpha ? 'No pre-breakout or watch setups in the current snapshot.' : 'No VCP bases currently tightening within 8% of 52W high.', queue.onTrigger, queue.onTrigger.some(r => r.status === 'READY' || r.status === 'LIVE_TRIGGER') ? 'warn' : '')}
    </section>`;
  }

  function fireBrowserNotification(title, body) {
    if (typeof root.Notification === 'undefined' || root.Notification.permission !== 'granted') return false;
    try {
      new root.Notification(title, { body });
      return true;
    } catch {
      return false;
    }
  }

  function notifyEvents(emitted) {
    if (!emitted.length) return;
    const top = emitted[0];
    if (root.BC?.toast) {
      root.BC.toast(emitted.length === 1 ? `${top.title} — ${top.body}` : `${emitted.length} new trade entry alert(s): ${emitted.slice(0, 3).map(e => e.symbol).join(', ')}`, top.scope === 'BOTH' ? 'ok' : 'info');
    }
    if (prefs.browserNotify) {
      for (const ev of emitted.slice(0, 5)) {
        fireBrowserNotification(ev.title, ev.body + ' (Signal, not advice)');
      }
    }
  }

  function recompute(opts = {}) {
    if (!cachedPicks && !cachedSwing) return null;
    lastSnap = buildMonitorSnapshot(cachedPicks, swingIsDemo ? null : cachedSwing, defaultQuoteLookup);
    if (cachedPicks) {
      const brainCtx = root.BCLabBrain?.getContext ? root.BCLabBrain.getContext(cachedPicks) : null;
      const synced = syncAlphaPaperLedger(cachedPicks, lastSnap.alphaItems, alphaPaper, defaultQuoteLookup, defaultEodLookup, { brainCtx, costPct: 0.34 });
      if (synced.changed) {
        alphaPaper = synced.ledger;
        saveAlphaPaper();
      }
    }
    const { emitted, nextLog } = detectNewAlerts(lastSnap, alertLog, prefs);
    if (emitted.length) {
      alertLog = nextLog;
      saveLog();
      if (!opts.silent) notifyEvents(emitted);
    }
    try {
      root.dispatchEvent?.(new CustomEvent('bc-entry-monitor-updated', { detail: lastSnap }));
    } catch {}
    return lastSnap;
  }

  function setPicksPayload(picks, opts = {}) {
    if (picks && picks.schema === 2) {
      cachedPicks = picks;
      return recompute(opts);
    }
    return lastSnap;
  }

  function setSwingPayload(swing, opts = {}) {
    if (swing && typeof swing === 'object' && (Array.isArray(swing.forming) || Array.isArray(swing.signals) || Array.isArray(swing.openTrades))) {
      swingIsDemo = opts.silent === true;
      if (!swingIsDemo) cachedSwing = swing;
      return recompute(opts);
    }
    return lastSnap;
  }

  async function refresh(force = false) {
    if (fetching || typeof root.fetch !== 'function') return lastSnap;
    const now = Date.now();
    if (!force && lastSnap && (now - lastFetchMs) < REFRESH_COOLDOWN_MS) return recompute();
    fetching = true;
    lastFetchMs = now;
    try {
      const [pRes, sRes] = await Promise.allSettled([
        root.fetch('./data/daily_picks.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)),
        root.fetch('./eod/swinglab.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)),
      ]);
      if (pRes.status === 'fulfilled' && pRes.value?.schema === 2) cachedPicks = pRes.value;
      if (sRes.status === 'fulfilled' && sRes.value?.schema === 1) {
        cachedSwing = sRes.value;
        swingIsDemo = false;
      }
      return recompute();
    } catch {
      return lastSnap;
    } finally {
      fetching = false;
    }
  }

  function schedulePoll() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    const open = root.BCLive?.isNseCashOpen ? root.BCLive.isNseCashOpen() : false;
    const waitMs = open ? OPEN_POLL_MS : CLOSED_POLL_MS;
    pollTimer = setTimeout(() => {
      if (!root.document?.hidden) refresh(true).finally(schedulePoll);
      else schedulePoll();
    }, waitMs);
  }

  function start() {
    if (started || !root.document) return;
    started = true;
    loadStorage();
    root.addEventListener?.('bc-live-quotes', () => { recompute(); });
    root.addEventListener?.('bc-lab-brain-ready', () => { recompute(); });
    root.addEventListener?.('prices-active', () => { refresh(true); });
    root.document.addEventListener('visibilitychange', () => {
      if (!root.document.hidden) refresh(false);
    });
    setTimeout(() => {
      root.BCLabBrain?.ensureLoaded?.();
      refresh(true);
      schedulePoll();
    }, 2500);
  }

  /* ---------- Shared Monitor Panel UI (reused by ALPHA Lab & Swing Lab) ---------- */
  function renderMonitorPanel(opts = {}) {
    const snap = lastSnap || (cachedPicks || cachedSwing ? recompute({ silent: true }) : null);
    const liveSnap = root.BCLive?.getSnapshot?.();
    const liveTs = liveSnap?.fetchedAt ? fmtIstTime(liveSnap.fetchedAt) : '';
    const notifSupported = typeof root.Notification !== 'undefined';
    const notifPerm = notifSupported ? root.Notification.permission : 'unsupported';
    const notifyLabel = !notifSupported
      ? 'Notifications unavailable'
      : notifPerm === 'denied'
        ? 'Blocked in browser'
        : (prefs.browserNotify && notifPerm === 'granted' ? 'Browser alerts ON' : 'Enable browser alerts');

    const rows = (snap?.combined || []).filter(r => {
      if (panelFilter === 'both_entered') return r.bothEntered;
      if (panelFilter === 'both_all') return r.bothPresent;
      if (panelFilter === 'alpha_entered') return !!r.alpha?.entered;
      if (panelFilter === 'swing_entered') return !!r.swing?.entered;
      if (panelFilter === 'entered') return !!(r.alpha?.entered || r.swing?.entered);
      return true;
    });

    const labCell = item => {
      if (!item) return '<span class="muted">—</span>';
      const meta = statusBadgeMeta(item.status);
      const lvl = item.pivot !== null ? fmtPx(item.pivot) : (item.close !== null ? fmtPx(item.close) : '—');
      return `<div class="em-lab-cell"><span class="bc-pill ${meta.cls}">${esc(meta.label)}</span><strong>${esc(item.setup)}</strong><small class="muted">${item.lab === 'ALPHA' ? 'Pivot' : 'Trig'} ${lvl}${item.stop !== null ? ` · Stop ${fmtPx(item.stop)}` : ''}</small></div>`;
    };

    const bodyRows = rows.slice(0, 20).map(r => {
      const q = r.liveQuote;
      const qHtml = q
        ? `<div><strong>${fmtPx(q.price)}</strong></div><small class="${q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : 'muted'}">${fmtPct(q.changePct, true, 2)} · delayed</small>`
        : '<span class="muted">EOD only</span>';
      const crossBadge = r.bothEntered
        ? '<span class="bc-pill pos em-both-pill">BOTH ENTERED</span>'
        : r.bothPresent
          ? '<span class="bc-pill warn">Watching Both</span>'
          : '';
      return `<tr>
        <td><button type="button" class="bc-link-sym" data-em-stock="${esc(r.symbol)}"><strong>${esc(r.symbol)}</strong></button>${crossBadge ? `<div>${crossBadge}</div>` : ''}</td>
        <td>${labCell(r.alpha)}</td>
        <td>${labCell(r.swing)}</td>
        <td class="num">${qHtml}</td>
        <td><small>${esc((r.bothEntered ? 'Both labs active · ' : '') + (r.alpha?.triggerNote || r.swing?.triggerNote || ''))}</small></td>
      </tr>`;
    }).join('');

    const logHtml = alertLog.slice(0, 12).map(ev => `<li><span class="bc-pill ${ev.scope === 'BOTH' ? 'pos' : 'info'}">${esc(ev.scope)}</span> <strong>${esc(ev.title)}</strong> <small class="muted">${esc(fmtIstTime(ev.ts))}</small><div><small>${esc(ev.body)}</small></div></li>`).join('');

    const bothCount = snap?.bothEntered?.length || 0;
    const alphaCount = snap?.alphaEntered?.length || 0;
    const swingCount = snap?.swingEntered?.length || 0;
    const watchBothCount = snap?.bothWatching?.length || 0;
    const drawerOpen = opts.expanded === true || panelFilter !== 'all' ? ' open' : '';

    return `<section class="bc-panel em-panel em-strip" id="${esc(opts.id || 'bcEntryMonitorPanel')}">
      <div class="em-strip-row">
        <div class="em-strip-stats">
          <span class="em-strip-title">Cross-Lab Alerts</span>
          <span class="bc-pill ${bothCount ? 'pos em-both-pill' : ''}">Both Entered: ${snap ? bothCount : '—'}</span>
          <span class="bc-pill">ALPHA: ${snap ? alphaCount : '—'}</span>
          <span class="bc-pill">Swing: ${snap ? swingCount : '—'}</span>
          <span class="bc-pill ${watchBothCount ? 'warn' : ''}">Watching Both: ${snap ? watchBothCount : '—'}</span>
          <small class="muted">${liveTs ? `Delayed feed ${esc(liveTs)}` : 'EOD active'}</small>
        </div>
        <div class="em-controls">
          <select class="bc-select" data-em-scope aria-label="Alert trigger scope" style="height:28px;font-size:11px">
            <option value="both" ${prefs.notifyScope === 'both' ? 'selected' : ''}>Notify: Both labs only</option>
            <option value="all" ${prefs.notifyScope === 'all' ? 'selected' : ''}>Notify: Any lab entry</option>
          </select>
          <button type="button" class="bc-btn sm ${prefs.browserNotify && notifPerm === 'granted' ? 'primary' : ''}" data-em-notify ${notifSupported && notifPerm !== 'denied' ? '' : 'disabled'}>${esc(notifyLabel)}</button>
          <button type="button" class="bc-btn sm" data-em-test>Test Alert</button>
          <button type="button" class="bc-btn sm" data-em-refresh>${fetching ? 'Checking…' : 'Check Now'}</button>
        </div>
      </div>

      <details class="em-drawer"${drawerOpen}>
        <summary>View combined ALPHA + Swing overlap table (${snap?.combined?.length || 0}) &amp; alert log (${alertLog.length})</summary>
        <p class="td-meta" style="margin:8px 0">Alerts fire once per session/event when both labs trigger the same stock (or any single lab if toggled). Uses 15-min delayed quotes while T1 is open + EOD snapshots — not real-time ticks or closed-tab push.</p>
        <div class="ss-seg em-filters">
          <button type="button" class="${panelFilter === 'all' ? 'active' : ''}" data-em-filter="all">All (${snap?.combined?.length || 0})</button>
          <button type="button" class="${panelFilter === 'both_entered' ? 'active' : ''}" data-em-filter="both_entered">Both Entered (${bothCount})</button>
          <button type="button" class="${panelFilter === 'entered' ? 'active' : ''}" data-em-filter="entered">Any Entered (${(snap?.combined || []).filter(r => r.alpha?.entered || r.swing?.entered).length})</button>
          <button type="button" class="${panelFilter === 'alpha_entered' ? 'active' : ''}" data-em-filter="alpha_entered">ALPHA (${alphaCount})</button>
          <button type="button" class="${panelFilter === 'swing_entered' ? 'active' : ''}" data-em-filter="swing_entered">Swing (${swingCount})</button>
          <button type="button" class="${panelFilter === 'both_all' ? 'active' : ''}" data-em-filter="both_all">Watching Both (${watchBothCount})</button>
        </div>
        ${bodyRows ? `<div class="bc-table-wrap"><table class="bc-table compact em-monitor-table">
          <thead><tr><th>Symbol</th><th>ALPHA Lab</th><th>Swing Lab</th><th class="num">Live (Delayed)</th><th>Entry Trigger Status</th></tr></thead>
          <tbody>${bodyRows}</tbody>
        </table></div>` : `<div class="bc-empty">${snap ? 'No symbols match this filter on the current snapshot.' : 'Loading ALPHA & Swing Lab snapshots…'}</div>`}
        <details class="em-log">
          <summary>Alert history log (${alertLog.length})${alertLog.length ? ' · latest: ' + esc(alertLog[0].title) : ''}</summary>
          ${logHtml ? `<ul class="em-log-list">${logHtml}</ul><button type="button" class="bc-btn sm" data-em-clear-log style="margin-top:6px">Clear Log</button>` : '<p class="td-meta" style="margin:6px 0 0">No entry alerts recorded yet. When both labs (or any lab, depending on your filter) enter a trade, it is logged and notified here once.</p>'}
        </details>
      </details>
    </section>`;
  }

  function bindMonitorPanel(host, onChange, onOpenStock) {
    if (!host) return;
    host.querySelectorAll('[data-em-filter]').forEach(b => {
      b.addEventListener('click', () => {
        panelFilter = b.dataset.emFilter || 'all';
        onChange?.();
      });
    });
    host.querySelector('[data-em-scope]')?.addEventListener('change', e => {
      prefs.notifyScope = e.target.value === 'all' ? 'all' : 'both';
      savePrefs();
      recompute({ silent: true });
      onChange?.();
    });
    host.querySelector('[data-em-notify]')?.addEventListener('click', async () => {
      if (typeof root.Notification === 'undefined') {
        root.BC?.toast?.('Browser notifications are not supported on this device/browser.', 'warn');
        return;
      }
      if (prefs.browserNotify && root.Notification.permission === 'granted') {
        prefs.browserNotify = false;
        savePrefs();
        root.BC?.toast?.('Entry browser notifications paused.');
        onChange?.();
        return;
      }
      try {
        const perm = root.Notification.permission === 'granted' ? 'granted' : await root.Notification.requestPermission();
        prefs.browserNotify = perm === 'granted';
        savePrefs();
        root.BC?.toast?.(perm === 'granted' ? 'Entry browser alerts enabled.' : 'Notification permission: ' + perm, perm === 'granted' ? 'ok' : 'warn');
      } catch {
        root.BC?.toast?.('Could not request notification permission.', 'warn');
      }
      onChange?.();
    });
    host.querySelector('[data-em-test]')?.addEventListener('click', () => {
      const msg = 'Test: Dual-Lab monitor is active (delayed quotes + EOD).';
      root.BC?.toast?.(msg, 'ok');
      const sent = fireBrowserNotification('Breakout Charts Entry Alert (Test)', msg);
      if (!sent && typeof root.Notification !== 'undefined' && root.Notification.permission !== 'granted') {
        root.BC?.toast?.('Click "Enable browser alerts" to allow OS/desktop popups.', 'info');
      }
    });
    host.querySelector('[data-em-refresh]')?.addEventListener('click', () => {
      Promise.allSettled([
        root.BCLive?.refresh ? root.BCLive.refresh(true) : Promise.resolve(),
        refresh(true),
      ]).finally(() => onChange?.());
    });
    host.querySelector('[data-em-clear-log]')?.addEventListener('click', () => {
      alertLog = [];
      saveLog();
      onChange?.();
    });
    host.querySelectorAll('[data-em-stock]').forEach(b => {
      b.addEventListener('click', () => {
        const sym = b.dataset.emStock;
        if (!sym) return;
        if (onOpenStock) onOpenStock(sym);
        else root.BC?.openStock?.(sym, { targetRoute: 'hub', originRoute: root.BCHub?.current?.() || 'alpha', originTitle: 'Entry Monitor' });
      });
    });
  }

  return {
    ALPHA_SETUP_RULES,
    ALPHA_EXIT_PLAN,
    SWING_VCP_ENTRY_RULE,
    SWING_VCP_EXIT_RULE,
    DEFAULT_MAX_CHASE_PCT,
    classifyAlphaPick,
    classifySwingItem,
    buildMonitorSnapshot,
    syncAlphaPaperLedger,
    buildLabBooks,
    getLabBooks,
    buildPreTradeQueues,
    getPreTradeQueues,
    renderPreTradePanel,
    detectNewAlerts,
    isQuoteEligibleForTrigger,
    statusBadgeMeta,
    fmtPx,
    fmtPct,
    fmtVol,
    fmtIstTime,
    start,
    refresh,
    setPicksPayload,
    setSwingPayload,
    getSnapshot: () => lastSnap,
    getPrefs: () => ({ ...prefs }),
    getAlertLog: () => [...alertLog],
    getAlphaPaper: () => ({ open: [...alphaPaper.open], closed: [...alphaPaper.closed], skipped: [...(alphaPaper.skipped || [])], watchlist: [...(alphaPaper.watchlist || [])] }),
    renderMonitorPanel,
    bindMonitorPanel,
  };
});
