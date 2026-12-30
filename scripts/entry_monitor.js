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
  const EVENT_LOG_KEY = 'bc-lab-events-v1';
  const DEFAULT_MAX_CHASE_PCT = 3.0;
  const READY_DIST_PCT = 4.0;
  const REFRESH_COOLDOWN_MS = 60_000;
  const OPEN_POLL_MS = 3 * 60 * 1000;
  const CLOSED_POLL_MS = 15 * 60 * 1000;
  const MAX_LOG = 100;
  const MAX_EVENTS = 1000;

  // Documented major NSE cash-equity holidays (2025-2027) for weekday session counting; weekends always excluded.
  const NSE_HOLIDAYS_DEFAULT = new Set([
    '2025-01-26', '2025-02-26', '2025-03-14', '2025-03-31', '2025-04-10', '2025-04-14', '2025-04-18',
    '2025-05-01', '2025-08-15', '2025-08-27', '2025-10-02', '2025-10-21', '2025-10-22', '2025-11-05', '2025-12-25',
    '2026-01-26', '2026-03-03', '2026-03-26', '2026-04-03', '2026-04-14', '2026-05-01', '2026-05-28',
    '2026-06-26', '2026-08-15', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
    '2027-01-26', '2027-03-22', '2027-03-26', '2027-04-14', '2027-05-01', '2027-08-15', '2027-10-02', '2027-12-25',
  ]);

  function nseTradingDaysBetween(startDate, endDate, holidaySet = NSE_HOLIDAYS_DEFAULT) {
    if (!startDate || !endDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return 0;
    if (endDate <= startDate) return 0;
    const h = holidaySet instanceof Set ? holidaySet : NSE_HOLIDAYS_DEFAULT;
    let count = 0;
    const cur = new Date(Date.parse(startDate + 'T00:00:00Z'));
    const endMs = Date.parse(endDate + 'T00:00:00Z');
    while (cur.getTime() < endMs) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      const dow = cur.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const iso = cur.toISOString().slice(0, 10);
      if (!h.has(iso)) count++;
    }
    return count;
  }

  function deterministicEventId(ev) {
    const type = String(ev?.type || 'EVENT').toUpperCase();
    const lab = String(ev?.lab || 'ALPHA').toUpperCase();
    const sym = String(ev?.symbol || '').trim().toUpperCase();
    const sess = String(ev?.sessionDate || 'na');
    const strat = String(ev?.strategy || 'GEN').toUpperCase();
    const ver = String(ev?.modelVersion || 'v1');
    return `${type}|${lab}|${sym}|${sess}|${strat}|${ver}`;
  }

  function appendEvent(eventLog, ev) {
    const list = Array.isArray(eventLog) ? eventLog : [];
    const id = ev?.id || deterministicEventId(ev);
    if (list.some(x => x.id === id)) return { events: list, appended: false, id };
    const seq = list.length ? Math.max(...list.map(x => Number(x.seq) || 0)) + 1 : 1;
    const entry = {
      id,
      seq,
      schema: 'bc-lab-events-v1',
      recordedAtUtc: ev?.recordedAtUtc || new Date().toISOString(),
      type: String(ev?.type || 'EVENT').toUpperCase(),
      lab: String(ev?.lab || 'ALPHA').toUpperCase(),
      symbol: String(ev?.symbol || '').trim().toUpperCase(),
      sessionDate: String(ev?.sessionDate || ''),
      strategy: String(ev?.strategy || 'GEN'),
      exitPolicy: String(ev?.exitPolicy || ''),
      modelVersion: String(ev?.modelVersion || 'v1'),
      dataVersion: String(ev?.dataVersion || ''),
      state: String(ev?.state || ''),
      reasonCode: String(ev?.reasonCode || ''),
      payload: ev?.payload && typeof ev.payload === 'object' ? { ...ev.payload } : {},
    };
    return { events: [...list, entry].slice(-MAX_EVENTS), appended: true, id, entry };
  }

  function replayMissedSessions(eventLog, barsBySym = {}, opts = {}) {
    let events = Array.isArray(eventLog) ? [...eventLog] : [];
    const expirySessions = finite(opts.expirySessions) ? Number(opts.expirySessions) : 3;
    const Costs = root.BCLabCosts;
    const pendingById = new Map();
    const resolvedIds = new Set();
    for (const ev of events) {
      if (ev.type === 'SIGNAL_PENDING' && ev.state === 'PENDING_NEXT_OPEN') pendingById.set(ev.id, ev);
      if ((ev.type === 'FILL' || ev.type === 'EXPIRE' || ev.type === 'CANCEL') && ev.payload?.refEventId) {
        resolvedIds.add(ev.payload.refEventId);
      }
    }
    const newEvents = [];
    for (const [pendId, pend] of pendingById) {
      if (resolvedIds.has(pendId)) continue;
      const sym = pend.symbol;
      const bars = Array.isArray(barsBySym[sym]) ? [...barsBySym[sym]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))) : [];
      const sigDate = pend.sessionDate;
      const origPivot = num(pend.payload?.originalPivot ?? pend.payload?.pivot);
      const maxChase = origPivot > 0 ? round2(origPivot * 1.03) : null;
      const pubDate = pend.payload?.publishedSessionDate || sigDate;
      let sessionsSeen = 0;
      let resolved = false;
      for (const b of bars) {
        const bd = String(b[0] || '');
        if (!bd || bd <= sigDate || bd <= pubDate) continue; // never grant an earlier open than publication
        const tradable = Costs?.isTradableBar ? Costs.isTradableBar(Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4]), Number(b[5])) : (b[1] > 0 && b[5] > 0);
        sessionsSeen++;
        if (!tradable) {
          if (sessionsSeen >= expirySessions) {
            const r = appendEvent(events, {
              type: 'EXPIRE',
              lab: pend.lab,
              symbol: sym,
              sessionDate: bd,
              strategy: pend.strategy,
              modelVersion: pend.modelVersion,
              state: 'EXPIRED',
              reasonCode: 'UNTRADABLE_EXPIRED',
              payload: { refEventId: pendId, signalDate: sigDate, sessionsSeen },
            });
            if (r.appended) { events = r.events; newEvents.push(r.entry); }
            resolved = true;
            break;
          }
          continue;
        }
        const openPx = Number(b[1]);
        if (maxChase !== null && openPx > maxChase) {
          const r = appendEvent(events, {
            type: 'EXPIRE',
            lab: pend.lab,
            symbol: sym,
            sessionDate: bd,
            strategy: pend.strategy,
            modelVersion: pend.modelVersion,
            state: 'BLOCKED',
            reasonCode: 'GAP_CHASE_EXCEEDED',
            payload: { refEventId: pendId, signalDate: sigDate, openPx: round2(openPx), maxChase },
          });
          if (r.appended) { events = r.events; newEvents.push(r.entry); }
          resolved = true;
          break;
        }
        const r = appendEvent(events, {
          type: 'FILL',
          lab: pend.lab,
          symbol: sym,
          sessionDate: bd,
          strategy: pend.strategy,
          exitPolicy: pend.exitPolicy,
          modelVersion: pend.modelVersion,
          dataVersion: pend.dataVersion,
          state: 'OPEN',
          reasonCode: 'NEXT_OPEN_FILL',
          payload: {
            refEventId: pendId,
            signalDate: sigDate,
            fillPx: round2(openPx),
            originalPivot: origPivot,
            initialStop: num(pend.payload?.initialStop ?? pend.payload?.stop),
            qty: num(pend.payload?.qty),
          },
        });
        if (r.appended) { events = r.events; newEvents.push(r.entry); }
        resolved = true;
        break;
      }
      if (!resolved && sessionsSeen >= expirySessions) {
        const r = appendEvent(events, {
          type: 'EXPIRE',
          lab: pend.lab,
          symbol: sym,
          sessionDate: sigDate,
          strategy: pend.strategy,
          modelVersion: pend.modelVersion,
          state: 'EXPIRED',
          reasonCode: 'TTL_EXPIRED',
          payload: { refEventId: pendId, signalDate: sigDate, sessionsSeen },
        });
        if (r.appended) { events = r.events; newEvents.push(r.entry); }
      }
    }
    return { events, newEvents };
  }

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
          for (const fk of ['pivot', 'stop_ref', 'stop', 'risk_pct', 'rs_pct', 'deliv20_pct', 'deliv_delta_pp', 'aturn20_cr', 'sector', 'why', 'why_now', 'invalidation', 'primary_setup']) {
            if (prev[fk] == null && r[fk] != null) prev[fk] = r[fk];
          }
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
  let labEventLog = [];
  let cachedPicks = null;
  let cachedSwing = null;
  const ALPHA_PAPER_KEY = 'bc-alpha-paper-v1';
  let alphaPaper = { open: [], pending: [], closed: [], skipped: [], watchlist: [] };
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
      const eRaw = root.localStorage?.getItem(EVENT_LOG_KEY);
      if (eRaw) {
        const parsed = JSON.parse(eRaw);
        if (Array.isArray(parsed)) labEventLog = parsed.slice(-MAX_EVENTS);
      }
      const aRaw = root.localStorage?.getItem(ALPHA_PAPER_KEY);
      if (aRaw) {
        const parsed = JSON.parse(aRaw);
        if (parsed && Array.isArray(parsed.open) && Array.isArray(parsed.closed)) {
          alphaPaper = {
            open: parsed.open.slice(0, 120),
            pending: Array.isArray(parsed.pending) ? parsed.pending.slice(0, 80) : [],
            closed: parsed.closed.slice(0, 300),
            skipped: Array.isArray(parsed.skipped) ? parsed.skipped.slice(0, 80) : [],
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

  function saveEventLog() {
    try { root.localStorage?.setItem(EVENT_LOG_KEY, JSON.stringify(labEventLog.slice(-MAX_EVENTS))); } catch {}
  }

  function saveAlphaPaper() {
    try { root.localStorage?.setItem(ALPHA_PAPER_KEY, JSON.stringify(alphaPaper)); } catch {}
  }

  function defaultEodLookup(sym) {
    try {
      const m = root.BC?.snapshot?.()?.metricsMap?.get?.(String(sym || '').toUpperCase());
      if (!m || !finite(m.close) || m.close <= 0) return null;
      const sma20 = num(m.s20 ?? m.sma20);
      const open = num(m.open);
      const vol = num(m.volume ?? m.vol);
      return {
        close: Number(m.close),
        date: String(m.date || root.BC?.snapshot?.()?.latest || ''),
        ...(open > 0 ? { open } : {}),
        ...(vol !== null ? { volume: vol } : {}),
        ...(sma20 > 0 ? { sma20 } : {}),
      };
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
      pending: Array.isArray(prevLedger?.pending) ? prevLedger.pending.map(x => ({ ...x })) : [],
      closed: Array.isArray(prevLedger?.closed) ? prevLedger.closed.map(x => ({ ...x })) : [],
      skipped: Array.isArray(prevLedger?.skipped) ? prevLedger.skipped.map(x => ({ ...x })) : [],
      watchlist: Array.isArray(prevLedger?.watchlist) ? prevLedger.watchlist.map(x => ({ ...x })) : [],
    };
    let events = Array.isArray(opts.eventLog) ? [...opts.eventLog] : [];
    let changed = false;
    const Costs = root.BCLabCosts;
    const LB = root.BCLabBrain;
    const modelVersion = String(picksPayload?.model_version || 'ALPHA');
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

    if (!picksPayload || typeof picksPayload !== 'object') return { ledger, changed, eventLog: events };
    const sessionDate = String(picksPayload.session_date || '');
    const seenKeys = new Set([
      ...ledger.open.map(x => x.key),
      ...ledger.closed.map(x => x.key),
      ...ledger.pending.map(x => x.key),
    ]);
    const seenSkipped = new Set(ledger.skipped.map(x => x.key));
    const barsBySym = opts.barsBySym || {};
    const expirySessions = finite(opts.expirySessions) ? Number(opts.expirySessions) : 3;

    const recordEv = ev => {
      const r = appendEvent(events, { modelVersion, ...ev });
      if (r.appended) { events = r.events; changed = true; }
    };

    const addSkipped = row => {
      const key = `${row.symbol}|${row.entryDate}`;
      if (!row.symbol || !row.entryDate || seenSkipped.has(key) || seenKeys.has(key)) return;
      seenSkipped.add(key);
      ledger.skipped.unshift({ ...row, key });
      recordEv({
        type: 'BLOCKED',
        lab: 'ALPHA',
        symbol: row.symbol,
        sessionDate: row.entryDate,
        strategy: row.setup,
        state: row.state || 'BLOCKED',
        reasonCode: row.decision || 'SKIP_BLOCKED',
        payload: { reason: row.reason },
      });
      changed = true;
    };

    // 0. Promote queued PENDING_NEXT_OPEN orders ONLY on a verified tradable session bar strictly after signalDate
    const stillPending = [];
    for (const pend of ledger.pending) {
      if (ledger.open.some(o => o.symbol === pend.symbol)) {
        changed = true;
        continue;
      }
      const sigDate = pend.signalDate || pend.entryDate || '';
      const pubDate = pend.publishedSessionDate || sigDate;
      const origPivot = num(pend.originalPivot ?? pend.pivot);
      const maxChase = origPivot > 0 ? round2(origPivot * 1.03) : null;
      const bars = Array.isArray(barsBySym[pend.symbol])
        ? [...barsBySym[pend.symbol]].sort((a, b) => String(a[0]).localeCompare(String(b[0])))
        : [];
      let candidateBar = bars.find(b => String(b[0] || '') > sigDate && String(b[0] || '') > pubDate) || null;
      if (!candidateBar) {
        const eod = eodLookup(pend.symbol);
        if (eod && eod.date && eod.date > sigDate && eod.date > pubDate && finite(eod.open) && eod.open > 0) {
          const cPx = finite(eod.close) && eod.close > 0 ? eod.close : eod.open;
          const hPx = finite(eod.high) && eod.high > 0 ? eod.high : Math.max(eod.open, cPx);
          const lPx = finite(eod.low) && eod.low > 0 ? eod.low : Math.min(eod.open, cPx);
          candidateBar = [eod.date, eod.open, hPx, lPx, cPx, eod.volume ?? 1000];
        }
      }
      if (!candidateBar) {
        const latestSeen = sessionDate || sigDate;
        const waited = nseTradingDaysBetween(sigDate, latestSeen);
        if (waited >= (pend.expirySessions || expirySessions)) {
          addSkipped({
            symbol: pend.symbol,
            setup: pend.setup || 'ALPHA',
            entryDate: sigDate,
            decision: 'EXPIRED',
            state: 'EXPIRED',
            reason: `Expired after ${waited} session(s) without verified next-open fill`,
          });
        } else {
          stillPending.push(pend);
        }
        continue;
      }
      const fillDate = String(candidateBar[0]);
      const tradable = Costs?.isTradableBar ? Costs.isTradableBar(Number(candidateBar[1]), Number(candidateBar[2]), Number(candidateBar[3]), Number(candidateBar[4]), Number(candidateBar[5])) : (candidateBar[1] > 0 && (candidateBar[5] === undefined || candidateBar[5] > 0));
      if (!tradable) {
        const waited = nseTradingDaysBetween(sigDate, fillDate);
        if (waited >= (pend.expirySessions || expirySessions)) {
          addSkipped({
            symbol: pend.symbol,
            setup: pend.setup || 'ALPHA',
            entryDate: sigDate,
            decision: 'EXPIRED',
            state: 'EXPIRED',
            reason: `Untradable session(s) — expired on ${fillDate}`,
          });
        } else {
          stillPending.push(pend);
        }
        continue;
      }
      const fillPx = round2(Number(candidateBar[1]));
      if (maxChase !== null && fillPx > maxChase) {
        addSkipped({
          symbol: pend.symbol,
          setup: pend.setup || 'ALPHA',
          entryDate: fillDate,
          decision: 'SKIP_BLOCKED',
          state: 'BLOCKED',
          reason: `Gap-chase exceeded at open ${fmtPx(fillPx)} > max ${fmtPx(maxChase)}`,
        });
        continue;
      }
      const initStop = num(pend.initialStop ?? pend.stop);
      if (initStop > 0 && fillPx <= initStop) {
        addSkipped({
          symbol: pend.symbol,
          setup: pend.setup || 'ALPHA',
          entryDate: fillDate,
          decision: 'SKIP_BLOCKED',
          state: 'BLOCKED',
          reason: `Opened at/below initial stop (${fmtPx(fillPx)} ≤ ${fmtPx(initStop)})`,
        });
        continue;
      }
      const openPos = {
        ...pend,
        key: `${pend.symbol}|${fillDate}`,
        entryDate: fillDate,
        signalDate: sigDate,
        entry: fillPx,
        originalPivot: origPivot,
        stop: initStop,
        initStop,
        initialStop: initStop,
        peakPx: fillPx,
        beArmed: false,
        state: 'OPEN',
        source: `Next-Open Fill (sig ${sigDate})`,
      };
      ledger.open.unshift(openPos);
      seenKeys.add(openPos.key);
      recordEv({
        type: 'FILL',
        lab: 'ALPHA',
        symbol: openPos.symbol,
        sessionDate: fillDate,
        strategy: openPos.setup,
        state: 'OPEN',
        reasonCode: 'NEXT_OPEN_FILL',
        payload: { signalDate: sigDate, fillPx, originalPivot: origPivot, initialStop: initStop, qty: openPos.qty ?? null },
      });
      changed = true;
    }
    ledger.pending = stillPending;

    const ALPHA_REJECTED_LANES = new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR']);
    const brainCtx = opts.brainCtx || null;
    const decisionFn = typeof opts.decisionFn === 'function' ? opts.decisionFn : null;
    const brainLoaded = !brainCtx || brainCtx.loaded !== false;
    const hasExplicitCostPct = finite(opts.costPct);
    const roundTripCostPct = hasExplicitCostPct ? Number(opts.costPct) : 0.34;

    // 1. Live/EOD triggered entries -> queue as PENDING_NEXT_OPEN (never book signal close as a fill!)
    for (const a of (alphaItems || [])) {
      if (!a.entered) continue;
      if (ALPHA_REJECTED_LANES.has(String(a.setup || '').toUpperCase())) {
        addSkipped({
          symbol: a.symbol,
          setup: a.setup || 'ALPHA',
          entryDate: a.sessionDate || sessionDate,
          decision: 'SKIP_BLOCKED',
          state: 'BLOCKED',
          reason: `Rejected/research-only lane (${a.setup})`,
          trapLevel: 'TRAP RISK',
          stance: brainCtx?.weather?.stance || '',
        });
        continue;
      }
      if (ledger.open.some(o => o.symbol === a.symbol) || ledger.pending.some(p => p.symbol === a.symbol)) continue;
      if (!brainLoaded && !decisionFn) continue;
      const origPivot = num(a.pivot ?? a.close);
      const refPx = a.status === 'LIVE_TRIGGER' && a.liveQuote?.price > 0
        ? a.liveQuote.price
        : (a.close ?? origPivot);
      const sigDate = a.status === 'LIVE_TRIGGER' ? (quoteIstDate(a.liveQuote) || sessionDate) : (a.sessionDate || sessionDate);
      const pendKey = `${a.symbol}|${sigDate}`;
      if (seenKeys.has(pendKey)) continue;

      let brainMeta = {};
      let evalRes = null;
      if (decisionFn) {
        evalRes = decisionFn(a, refPx, sigDate);
      } else if (brainCtx && LB?.enrichStock && LB?.evaluateAutoTradeDecision) {
        const enriched = LB.enrichStock(a.symbol, {
          sector: a.sector || '',
          setup: a.setup || '',
          deliv20: a.deliv20 ?? undefined,
          delivDelta: a.delivDelta ?? undefined,
          turnCr: a.turnCr ?? undefined,
          riskPct: a.riskPct,
          pivot: origPivot,
          stop: a.stop,
          close: a.close,
          livePx: a.liveQuote?.price ?? null,
          asOf: sessionDate,
        }, brainCtx);
        const sectorOpenCount = enriched?.sector
          ? [...ledger.open, ...ledger.pending].filter(o => o.sector && o.sector === enriched.sector).length
          : 0;
        const openExposureRs = ledger.open.reduce((sum, o) => sum + (finite(o.positionVal) ? Number(o.positionVal) : 0), 0);
        const effReg = LB.resolveEffectiveRegime
          ? LB.resolveEffectiveRegime(brainCtx.weather, {
            capital: 1000000,
            openCount: ledger.open.length + ledger.pending.length,
            openExposureRs: ledger.open.some(o => finite(o.positionVal)) ? openExposureRs : null,
          })
          : null;
        const decision = LB.evaluateAutoTradeDecision(
          { ...a, originalPivot: origPivot, execPx: refPx, stop: a.stop, alreadyOpen: ledger.open.some(o => o.symbol === a.symbol) },
          enriched,
          brainCtx.weather,
          {
            effectiveRegime: effReg,
            openCount: ledger.open.length + ledger.pending.length,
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
          entryDate: sigDate,
          decision: evalRes.decision.decision,
          reasonCode: evalRes.decision.reasonCode || evalRes.decision.decision,
          state: evalRes.decision.canonicalState || 'BLOCKED',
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
          turnCr: evalRes.enriched?.turnCr ?? a.turnCr ?? null,
          sector: evalRes.enriched?.sector || a.sector || '',
          stance: brainCtx?.weather?.stance || '',
        };
      }
      const pendRow = {
        key: pendKey,
        symbol: a.symbol,
        setup: a.setup || 'ALPHA',
        source: a.status === 'LIVE_TRIGGER' ? 'Live ≥ Pivot (pending bar)' : (a.lanes?.[0] || 'ALPHA EOD (pending open)'),
        state: a.status === 'LIVE_TRIGGER' ? 'AWAITING_TRIGGER' : 'PENDING_NEXT_OPEN',
        signalDate: sigDate,
        publishedSessionDate: sigDate,
        entryDate: sigDate,
        originalPivot: round2(origPivot),
        pivot: round2(origPivot),
        refClose: round2(refPx),
        maxChasePx: origPivot > 0 ? round2(origPivot * 1.03) : null,
        stop: a.stop,
        initialStop: a.stop,
        target: null,
        riskPct: a.riskPct,
        expirySessions,
        modelVersion,
        ...brainMeta,
      };
      // Check immediately if a strictly later verified bar is already present in barsBySym/eodLookup
      const bars = Array.isArray(barsBySym[a.symbol])
        ? [...barsBySym[a.symbol]].sort((x, y) => String(x[0]).localeCompare(String(y[0])))
        : [];
      const nextBar = bars.find(b => String(b[0] || '') > sigDate) || null;
      if (nextBar && (Costs?.isTradableBar ? Costs.isTradableBar(nextBar) : nextBar[1] > 0)) {
        const fillPx = round2(Number(nextBar[1]));
        const maxChase = origPivot > 0 ? round2(origPivot * 1.03) : null;
        if (maxChase !== null && fillPx > maxChase) {
          addSkipped({
            symbol: a.symbol,
            setup: a.setup || 'ALPHA',
            entryDate: String(nextBar[0]),
            decision: 'SKIP_BLOCKED',
            state: 'BLOCKED',
            reason: `Gap-chase exceeded at open ${fmtPx(fillPx)} > max ${fmtPx(maxChase)}`,
          });
          continue;
        }
        const openKey = `${a.symbol}|${nextBar[0]}`;
        ledger.open.unshift({
          ...pendRow,
          key: openKey,
          entryDate: String(nextBar[0]),
          entry: fillPx,
          initStop: a.stop,
          peakPx: fillPx,
          beArmed: false,
          state: 'OPEN',
          source: `Next-Open Fill (sig ${sigDate})`,
        });
        seenKeys.add(openKey);
        recordEv({
          type: 'FILL',
          lab: 'ALPHA',
          symbol: a.symbol,
          sessionDate: String(nextBar[0]),
          strategy: pendRow.setup,
          state: 'OPEN',
          reasonCode: 'NEXT_OPEN_FILL',
          payload: { signalDate: sigDate, fillPx, originalPivot: pendRow.originalPivot, initialStop: a.stop, qty: pendRow.qty ?? null },
        });
      } else {
        ledger.pending.unshift(pendRow);
        seenKeys.add(pendKey);
        recordEv({
          type: 'SIGNAL_PENDING',
          lab: 'ALPHA',
          symbol: a.symbol,
          sessionDate: sigDate,
          strategy: pendRow.setup,
          state: pendRow.state,
          reasonCode: a.status === 'LIVE_TRIGGER' ? 'QUOTE_CROSSED_OBSERVATION' : 'SIGNAL_CONFIRMED_PENDING_OPEN',
          payload: { originalPivot: pendRow.originalPivot, initialStop: a.stop, maxChasePx: pendRow.maxChasePx, qty: pendRow.qty ?? null },
        });
      }
      changed = true;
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
        modelVersion: String(h.model_version || ''),
      });
    }

    // 3. Auto-close open forward trades on failure/invalidation, trailing breakeven (+1.5R), stop breach, SMA20 break, or 20 NSE trading sessions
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
      const sessionsHeld = nseTradingDaysBetween(pos.entryDate, curDate, opts.holidays);

      // Track peak & trail stop to breakeven (+0.4% cost buffer) once +1.5R is reached
      const initStop = num(pos.initStop ?? pos.initialStop ?? pos.stop);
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
      } else if (sessionsHeld >= 7 && finite(eod?.sma20) && curPx !== null && eod.sma20 > 0 && curPx < eod.sma20) {
        exitReason = 'SMA20 Trend Exit';
        exitPx = curPx;
      } else if (sessionsHeld >= 20 && curPx !== null) {
        exitReason = '20D Time Exit';
        exitPx = curPx;
      }

      if (exitReason && exitPx > 0) {
        const gross = calcNetAndR(pos.entry, exitPx, initStop);
        const qty = num(pos.qty);
        const turnInr = (num(pos.turnCr) || 10) * 1e7;
        let feesRs = pos.estCharges ?? null;
        let netPct = gross.netPct !== null ? round2(gross.netPct - roundTripCostPct) : null;
        let netPnlRs = null;
        let costPctUsed = roundTripCostPct;
        let r = finite(initStop) && initStop > 0 && initStop < pos.entry
          ? round2((((exitPx / pos.entry) - 1) - (roundTripCostPct / 100)) * pos.entry / (pos.entry - initStop))
          : null;
        if (Costs?.roundTripSummary && qty > 0 && !hasExplicitCostPct) {
          const rt = Costs.roundTripSummary(pos.entry, exitPx, qty, turnInr, initStop);
          feesRs = rt.totalFees;
          netPnlRs = rt.netPnl;
          netPct = rt.netRetPct;
          r = rt.netR;
          costPctUsed = round2(((rt.totalFees / Math.max(1, pos.entry * qty)) * 100));
        }
        const closedRow = {
          key: pos.key,
          symbol: pos.symbol,
          setup: pos.setup,
          source: pos.source,
          entryDate: pos.entryDate,
          signalDate: pos.signalDate || pos.entryDate,
          exitDate,
          entry: pos.entry,
          exit: round2(exitPx),
          stop: initStop,
          originalPivot: pos.originalPivot ?? pos.pivot ?? null,
          finalStop: activeStop,
          peakPx: round2(peakPx),
          target: null,
          days: Math.max(1, sessionsHeld),
          reason: exitReason,
          grossPct: gross.netPct,
          costPct: costPctUsed,
          netPct,
          netPnlRs,
          r,
          qty: qty ?? null,
          riskRs: pos.riskRs ?? null,
          estCharges: feesRs,
          trapLevel: pos.trapLevel || '',
          stance: pos.stance || '',
        };
        ledger.closed.unshift(closedRow);
        recordEv({
          type: 'EXIT',
          lab: 'ALPHA',
          symbol: pos.symbol,
          sessionDate: exitDate,
          strategy: pos.setup,
          state: 'CLOSED',
          reasonCode: exitReason,
          payload: { entryDate: pos.entryDate, entry: pos.entry, exit: round2(exitPx), netPct, feesRs, netPnlRs, r, sessionsHeld },
        });
        changed = true;
      } else {
        stillOpen.push(pos);
      }
    }
    ledger.open = stillOpen.slice(0, 120);
    ledger.pending = ledger.pending.slice(0, 80);
    ledger.closed = ledger.closed.slice(0, 300);
    ledger.skipped = ledger.skipped.slice(0, 80);
    ledger.watchlist = ledger.watchlist.slice(0, 120);
    return { ledger, changed, eventLog: events };
  }

  function buildLabBooks(picksPayload, swingPayload, paperLedger, quoteLookup = () => null, eodLookup = () => null, opts = {}) {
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
      const m = liveMark(p.symbol, p.entryDate || p.signalDate);
      const refEntry = p.entry ?? p.originalPivot ?? p.refClose;
      const ltp = m.px ?? refEntry;
      const { netPct, r } = calcNetAndR(refEntry, ltp, p.stop);
      const refD = m.date || alphaDate || p.entryDate;
      const days = p.entryDate && refD ? nseTradingDaysBetween(p.entryDate, refD) : null;
      return {
        symbol: p.symbol,
        setup: p.setup || 'ALPHA',
        source: p.source || 'Forward Paper',
        entryDate: p.entryDate || '',
        signalDate: p.signalDate || p.entryDate || '',
        entry: refEntry,
        originalPivot: p.originalPivot ?? p.pivot ?? null,
        ltp: round2(ltp),
        hasQuote: m.px !== null,
        isLive: m.isLive,
        stop: p.stop,
        target: p.target ?? null,
        riskPct: p.riskPct ?? (p.stop > 0 && refEntry > p.stop ? round2(((refEntry - p.stop) / refEntry) * 100) : null),
        days,
        netPct,
        r,
        status: defaultStatus || p.state || (p.source?.includes('Live') ? 'Live ≥ Pivot' : 'Open'),
        qty: p.qty ?? null,
        positionVal: p.positionVal ?? null,
        riskRs: p.riskRs ?? null,
        estCharges: p.estCharges ?? null,
        trapLevel: p.trapLevel || '',
        dealNetCr: p.dealNetCr ?? null,
        deliv20: p.deliv20 ?? null,
        sector: p.sector || '',
        stance: p.stance || '',
      };
    };

    // ALPHA real filled open + pending orders + capacity rejections + closed + watchlist
    const rawOpen = Array.isArray(paperLedger?.open) ? paperLedger.open : [];
    const realOpen = rawOpen.filter(p => !LEGACY_RECORDED_SRC.test(String(p.source || '')));
    const legacyWatch = rawOpen.filter(p => LEGACY_RECORDED_SRC.test(String(p.source || '')));
    const alphaOpen = realOpen.map(p => mapAlphaRow(p, 'OPEN'));
    const alphaPending = (Array.isArray(paperLedger?.pending) ? paperLedger.pending : []).map(p => mapAlphaRow(p, p.state || 'PENDING_NEXT_OPEN'));
    const alphaClosed = (paperLedger?.closed || []).map(c => ({ ...c }));
    const alphaSkipped = Array.isArray(paperLedger?.skipped) ? paperLedger.skipped.map(s => ({ ...s })) : [];
    const alphaCapRej = alphaSkipped.filter(s => s.decision === 'WAIT_SLOT' || s.decision === 'WAIT_SECTOR');
    const watchSeen = new Set();
    const alphaWatchlist = [...(Array.isArray(paperLedger?.watchlist) ? paperLedger.watchlist : []), ...legacyWatch]
      .filter(w => {
        const k = w.key || `${w.symbol}|${w.entryDate}`;
        if (!w.symbol || watchSeen.has(k)) return false;
        watchSeen.add(k);
        return true;
      })
      .map(w => mapAlphaRow(w, 'Snapshot'));

    // Swing Lab: separate rawSetups, pendingOrders, capacityRejections, open fills, and closed fills
    const swingPending = [];
    for (const s of (swingPayload?.signals || [])) {
      const sym = String(s?.sym || '').toUpperCase();
      if (!sym) continue;
      const m = liveMark(sym, swingDate);
      const entry = num(s.trigger ?? s.close);
      const ltp = m.px ?? entry;
      const { netPct, r } = calcNetAndR(entry, ltp, num(s.stop));
      swingPending.push({
        symbol: sym,
        setup: 'VCP',
        source: 'Pending Next Open',
        entryDate: swingDate,
        entry,
        originalPivot: num(s.trigger),
        ltp: round2(ltp),
        hasQuote: m.px !== null,
        isLive: m.isLive,
        stop: num(s.stop),
        target: num(s.target),
        riskPct: num(s.risk_pct) ?? (num(s.stop) > 0 && entry > num(s.stop) ? round2(((entry - num(s.stop)) / entry) * 100) : null),
        days: 0,
        netPct,
        r,
        status: 'PENDING_NEXT_OPEN',
      });
    }
    const swingOpen = [];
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
        status: 'OPEN',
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
    const swingCapRej = Array.isArray(swingPayload?.portFiltered?.capacityRejections) ? swingPayload.portFiltered.capacityRejections : [];
    const swingRawSetups = [
      ...(swingPayload?.forming || []).map(f => ({ symbol: f.sym, setup: 'VCP', status: 'WATCH', trigger: num(f.trigger), stop: num(f.stop) })),
      ...(swingPayload?.signals || []).map(s => ({ symbol: s.sym, setup: 'VCP', status: 'PENDING_NEXT_OPEN', trigger: num(s.trigger), stop: num(s.stop) })),
    ];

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

    // Combined book: deduplicate dual-lab symbols into ONE position preserving both reasons & explicit exitOwner
    const combinedBySym = new Map();
    for (const a of alphaOpen) {
      combinedBySym.set(a.symbol, {
        ...a,
        labs: ['ALPHA'],
        reasons: [`ALPHA ${a.setup}: ${a.source}`],
        exitOwner: 'ALPHA',
        exitRule: ALPHA_EXIT_PLAN,
      });
    }
    for (const s of swingOpen) {
      const prev = combinedBySym.get(s.symbol);
      if (prev) {
        prev.labs.push('SWING');
        prev.reasons.push(`SWING ${s.setup}: ${s.source}`);
        // Confirmed Swing VCP fill owns bracket exit (3R / 40D / stop) so one position never gets contradictory exits
        prev.exitOwner = 'SWING';
        prev.exitRule = SWING_VCP_EXIT_RULE;
        prev.target = s.target ?? prev.target;
        prev.stop = Math.max(num(prev.stop) || 0, num(s.stop) || 0) || prev.stop;
      } else {
        combinedBySym.set(s.symbol, {
          ...s,
          labs: ['SWING'],
          reasons: [`SWING ${s.setup}: ${s.source}`],
          exitOwner: 'SWING',
          exitRule: SWING_VCP_EXIT_RULE,
        });
      }
    }
    const combinedOpen = [...combinedBySym.values()];
    const weather = opts.weather || (root.BCLabBrain?.computeMarketWeather && picksPayload ? root.BCLabBrain.computeMarketWeather({ picks: picksPayload }) : null);
    const effRegime = root.BCLabBrain?.resolveEffectiveRegime
      ? root.BCLabBrain.resolveEffectiveRegime(weather, { capital: opts.capital ?? 1000000, openCount: combinedOpen.length, mktUpNow: swingPayload?.mktUpNow, mktUpKnown: swingPayload?.mktUpKnown })
      : null;

    return {
      alpha: {
        id: '__lab_alpha__',
        name: 'ALPHA Lab — Auto Book',
        asOf: alphaDate,
        rawSetups: (picksPayload?.technical_alpha?.picks || []).map(x => ({ symbol: x.symbol, setup: x.primary_setup, lifecycle: x.lifecycle })),
        pendingOrders: alphaPending,
        capacityRejections: alphaCapRej,
        open: alphaOpen,
        closed: alphaClosed,
        skipped: alphaSkipped,
        watchlist: alphaWatchlist,
        stats: summarize(alphaOpen, alphaClosed),
      },
      swing: {
        id: '__lab_swing__',
        name: 'Swing Lab — Auto Book',
        asOf: swingDate,
        costPct: num(swingPayload?.costPct),
        rawSetups: swingRawSetups,
        pendingOrders: swingPending,
        capacityRejections: swingCapRej,
        open: swingOpen,
        closed: swingClosed,
        stats: summarize(swingOpen, swingClosed),
      },
      combined: {
        id: '__lab_combined__',
        name: 'Combined Dual-Lab Book (Deduplicated)',
        asOf: alphaDate >= swingDate ? alphaDate : swingDate,
        open: combinedOpen,
        closed: [...alphaClosed.map(c => ({ ...c, lab: 'ALPHA' })), ...swingClosed.map(c => ({ ...c, lab: 'SWING' }))],
        budget: effRegime ? {
          exposureCapPct: effRegime.exposureCapPct,
          maxSlots: effRegime.maxSlots,
          maxExposureRs: effRegime.maxExposureRs,
          maxRiskPerTradeRs: effRegime.maxRiskPerTradeRs,
          legacyExcess: effRegime.legacyExcess,
        } : null,
        stats: summarize(combinedOpen, [...alphaClosed, ...swingClosed]),
      },
    };
  }

  function getLabBooks() {
    return buildLabBooks(cachedPicks, swingIsDemo ? null : cachedSwing, alphaPaper, defaultQuoteLookup, defaultEodLookup);
  }

  const ALPHA_RESEARCH_ONLY_SETUPS = new Set(['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR']);

  function addNseTradingDays(startDate, addDays, holidaySet = NSE_HOLIDAYS_DEFAULT) {
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return '';
    const h = holidaySet instanceof Set ? holidaySet : NSE_HOLIDAYS_DEFAULT;
    const cur = new Date(Date.parse(startDate + 'T00:00:00Z'));
    let added = 0;
    const target = Math.max(0, Number(addDays) || 0);
    while (added < target) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      const dow = cur.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const iso = cur.toISOString().slice(0, 10);
      if (h.has(iso)) continue;
      added++;
    }
    return cur.toISOString().slice(0, 10);
  }

  function buildPreTradeQueues(picksPayload, swingPayload, quoteLookup = () => null, opts = {}) {
    const snap = buildMonitorSnapshot(picksPayload, swingPayload, quoteLookup);
    const LB = root.BCLabBrain;
    const capital = finite(opts.capital) ? Number(opts.capital) : 1000000;
    const brainCtx = opts.brainCtx || null;
    const alphaWeather = brainCtx?.weather
      || (LB?.computeMarketWeather && picksPayload ? LB.computeMarketWeather({ picks: picksPayload }) : null);
    const alphaOpenArr = Array.isArray(opts.alphaOpenPositions) ? opts.alphaOpenPositions : [];
    const alphaOpenCount = finite(opts.alphaOpenCount) ? Number(opts.alphaOpenCount) : alphaOpenArr.length;
    const alphaOpenSymSet = new Set(alphaOpenArr.map(o => String(o?.symbol || '').toUpperCase()).filter(Boolean));
    const alphaExposureRs = alphaOpenArr.some(o => finite(o?.positionVal))
      ? alphaOpenArr.reduce((s, o) => s + (finite(o?.positionVal) ? Number(o.positionVal) : 0), 0)
      : (finite(opts.alphaOpenExposureRs) ? Number(opts.alphaOpenExposureRs) : null);
    const alphaEff = opts.alphaEffectiveRegime || (LB?.resolveEffectiveRegime
      ? LB.resolveEffectiveRegime(alphaWeather, { capital, openCount: alphaOpenCount, openExposureRs: alphaExposureRs })
      : null);
    const regimeLabel = String(picksPayload?.market_regime?.label || alphaWeather?.regimeLabel || '');
    const regimeGuidance = String(picksPayload?.market_regime?.guidance || '');
    const explicitCapPct = num(picksPayload?.market_regime?.exposure_cap_pct);
    const alphaCapPct = alphaEff
      ? alphaEff.exposureCapPct
      : (explicitCapPct !== null ? explicitCapPct : (regimeLabel === 'Weak' ? 0 : (regimeLabel === 'Mixed' ? 50 : (regimeLabel === 'Strong' || regimeLabel === 'EarlyRecovery' ? 100 : null))));
    const alphaMarketAllows = alphaEff ? alphaEff.marketState.allowsNewEntries : (alphaCapPct !== 0 && regimeLabel !== 'Weak');
    const alphaOverrideReasons = alphaEff?.overrideReasons || [];
    const alphaModelVersion = String(picksPayload?.model_version || '');
    const expirySessions = finite(opts.expirySessions) ? Number(opts.expirySessions) : 3;

    const evalCandidate = (lab, item, status, origPivot, stop, riskPct, livePx, optsEval = {}) => {
      const asOfDate = lab === 'ALPHA' ? snap.alphaDate : snap.swingDate;
      const sigDate = item.sessionDate || asOfDate;
      const expDate = sigDate ? addNseTradingDays(sigDate, expirySessions, opts.holidays) : '';
      const isFreshCand = status === 'ENTERED_EOD' || status === 'ENTERED_NEW';
      const expiredByAge = isFreshCand && sigDate && asOfDate && asOfDate > sigDate && nseTradingDaysBetween(sigDate, asOfDate, opts.holidays) > expirySessions;
      const effectiveStatus = expiredByAge ? 'EXPIRED' : status;

      const enriched = LB?.enrichStock
        ? LB.enrichStock(item.symbol, {
          sector: item.sector || '',
          setup: item.setup || '',
          deliv20: item.deliv20 ?? undefined,
          delivDelta: item.delivDelta ?? undefined,
          turnCr: item.turnCr ?? undefined,
          riskPct,
          pivot: origPivot,
          stop,
          close: item.close,
          livePx,
          asOf: asOfDate,
        }, brainCtx || { weather: optsEval.weather, loaded: true })
        : null;
      const decision = LB?.evaluateAutoTradeDecision
        ? LB.evaluateAutoTradeDecision(
          {
            lab,
            status: effectiveStatus,
            originalPivot: origPivot,
            execPx: livePx ?? origPivot ?? item.close,
            stop,
            target: item.target ?? null,
            close: item.close,
            riskPct,
            rs: item.rs ?? null,
            rs63: lab === 'SWING' ? (item.rs ?? null) : null,
            rsPct: lab === 'ALPHA' ? (item.rs ?? null) : null,
            atrPct: item.atrPct ?? null,
            fromHigh: item.fromHigh ?? null,
            distPct: item.distToPivotPct ?? null,
            deliv20: item.deliv20 ?? null,
            delivDelta: item.delivDelta ?? null,
            sector: item.sector || enriched?.sector || '',
            setup: item.setup || '',
            alreadyOpen: !!optsEval.alreadyOpen,
          },
          enriched,
          optsEval.weather,
          {
            capital,
            effectiveRegime: optsEval.effectiveRegime,
            openCount: optsEval.openCount,
            slotsFree: optsEval.slotsFree,
            mktUpNow: optsEval.mktUpNow,
            mktUpKnown: optsEval.mktUpKnown,
            sectorOpenCount: optsEval.sectorOpenCount || 0,
          }
        )
        : null;

      let canonicalState = decision?.canonicalState || (optsEval.alreadyOpen
        ? 'OPEN'
        : (effectiveStatus === 'EXPIRED' ? 'EXPIRED' : effectiveStatus === 'EXTENDED' ? 'BLOCKED' : (effectiveStatus === 'ENTERED_EOD' || effectiveStatus === 'ENTERED_NEW' ? 'PENDING_NEXT_OPEN' : (effectiveStatus === 'LIVE_TRIGGER' || effectiveStatus === 'READY' ? 'AWAITING_TRIGGER' : 'WATCH'))));
      const blockReasons = [...(decision?.blockReasons || [])];
      let reasonCode = decision?.reasonCode || canonicalState;
      let category = decision?.category || (optsEval.alreadyOpen ? 'EXISTING' : (effectiveStatus === 'EXPIRED' || effectiveStatus === 'EXTENDED' ? 'REJECTED' : (effectiveStatus === 'ENTERED_EOD' || effectiveStatus === 'ENTERED_NEW' ? 'ACTIONABLE' : 'WATCHLIST')));

      if (lab === 'ALPHA' && !optsEval.alreadyOpen && ALPHA_RESEARCH_ONLY_SETUPS.has(String(item.setup || '').toUpperCase())) {
        canonicalState = 'BLOCKED';
        category = 'REJECTED';
        reasonCode = 'TRAP_RISK';
        if (!blockReasons.some(r => /research-only/i.test(r))) blockReasons.unshift(`Research-only lane (${item.setup})`);
      }

      const decisionRecord = LB?.buildDecisionRecord
        ? LB.buildDecisionRecord({
          lab,
          book: 'paper',
          strategy: item.setup || (lab === 'SWING' ? 'VCP' : 'ALPHA'),
          exitPolicy: lab === 'SWING' ? 'rr3_40' : '20d_sma20_be15r',
          modelVersion: lab === 'ALPHA' ? alphaModelVersion : String(swingPayload?.version || ''),
          signalDate: sigDate,
          symbol: item.symbol,
          state: canonicalState,
          reasonCode,
          reason: blockReasons[0] || item.triggerNote || '',
          originalPivot: origPivot,
          initialStop: stop,
          invalidation: item.invalidation || (stop > 0 ? `Close below ${fmtPx(stop)}` : ''),
          exitRule: lab === 'SWING' ? SWING_VCP_EXIT_RULE : ALPHA_EXIT_PLAN,
          expirySessions,
          resultsDate: enriched?.resultsSoon?.date || '',
          strongestPassReason: blockReasons[0] || decision?.strongestPassReason || '',
          positionSizing: decision?.sizing || null,
          blockReasons,
          reasonCodes: decision?.reasonCodes || [reasonCode],
          category,
        })
        : null;
      return { enriched, decision, canonicalState, blockReasons, reasonCode, category, effectiveStatus, expDate, sigDate, decisionRecord };
    };

    const byOppDesc = (a, b) => ((b.opportunityScore ?? -1) - (a.opportunityScore ?? -1)) || statusRank(b.rawStatus) - statusRank(a.rawStatus) || ((a.distPct ?? 999) - (b.distPct ?? 999)) || a.symbol.localeCompare(b.symbol);

    const buildAlphaEntry = a => {
      const alreadyOpen = alphaOpenSymSet.has(a.symbol);
      const secName = a.sector || (brainCtx?.taxonomy && LB?.getDealsAgg ? '' : '');
      const sectorOpenCount = secName ? alphaOpenArr.filter(o => o.sector && o.sector === secName).length : 0;
      const ev = evalCandidate('ALPHA', a, a.status, a.pivot, a.stop, a.riskPct, a.liveQuote?.price ?? null, {
        weather: alphaWeather,
        effectiveRegime: alphaEff,
        alreadyOpen,
        openCount: alphaOpenCount,
        sectorOpenCount,
      });
      const reasons = [];
      if (a.rs !== null) reasons.push(`RS ${Math.round(a.rs)}`);
      if (a.whyNow) reasons.push(a.whyNow);
      else if (a.why) reasons.push(a.why);
      if (a.pillars?.length) reasons.push(...a.pillars.slice(0, 3));
      if (a.evidence && finite(a.evidence.hit_100_252d) && finite(a.evidence.n)) {
        reasons.push(`Analogue +100%/252d touch rate: ${Number(a.evidence.hit_100_252d).toFixed(1)}% (n=${a.evidence.n})`);
      }
      if (snap.swingMap.has(a.symbol)) reasons.push('Also tracked in Swing Lab');
      const cautions = [...new Set([...ev.blockReasons, ...(a.risks || [])])];
      if (ALPHA_RESEARCH_ONLY_SETUPS.has(a.setup) && !cautions.some(c => /research-only/i.test(c))) {
        cautions.unshift(`Research-only lane (${a.setup} did not pass pre-2024 validation)`);
      }
      const isRejected = ev.category === 'REJECTED';
      const isWaitingCap = ev.category === 'WAITING_CAPACITY';
      const isBlocked = isRejected || isWaitingCap || ev.canonicalState === 'BLOCKED' || ev.canonicalState === 'EXPIRED';
      const action = alreadyOpen
        ? 'Already Open'
        : isRejected
          ? (ev.effectiveStatus === 'EXTENDED' ? 'Skip · Extended' : ev.effectiveStatus === 'EXPIRED' ? 'Expired' : 'Rejected')
          : isWaitingCap
            ? (ev.decision?.label || 'Waiting Cap')
            : ev.canonicalState === 'PENDING_NEXT_OPEN'
              ? 'Buy next open'
              : ev.effectiveStatus === 'LIVE_TRIGGER'
                ? 'Trigger observed'
                : ev.effectiveStatus === 'READY'
                  ? 'Buy if ≥ Pivot'
                  : 'Watch';
      const condition = isBlocked
        ? (ev.blockReasons[0] || a.triggerNote || 'Held back by risk/capacity check')
        : ev.effectiveStatus === 'ENTERED_EOD'
          ? `${a.lifecycle} fired on ${snap.alphaDate || 'prior close'} · queued for next-day open`
          : a.pivot !== null
            ? `Trigger ≥ ${fmtPx(a.pivot)}${a.maxChasePx !== null ? ` (max chase ${fmtPx(a.maxChasePx)})` : ''}${a.distToPivotPct !== null && a.close !== null && a.close < a.pivot ? ` · ${fmtPct(a.distToPivotPct)} away` : ''}`
            : 'Waiting for breakout pivot level';
      const opp = ev.decision?.opportunity || null;
      return {
        symbol: a.symbol,
        setup: a.setup,
        status: alreadyOpen ? 'OPEN' : (isBlocked ? 'BLOCKED' : ev.effectiveStatus),
        rawStatus: ev.effectiveStatus,
        state: ev.canonicalState,
        category: ev.category,
        reasonCode: ev.reasonCode,
        reasonCodes: ev.decision?.reasonCodes || [ev.reasonCode],
        confirmedBreakout: ev.effectiveStatus === 'ENTERED_EOD' || ev.effectiveStatus === 'ENTERED_NEW',
        technicalLabel: ev.decision?.entryReadinessCheck?.technicalLabel || a.lifecycle || 'Watching',
        trapLevel: ev.enriched?.trapLevel || 'UNKNOWN',
        sector: ev.enriched?.sector || a.sector || '',
        deliv20: ev.enriched?.deliv20 ?? a.deliv20 ?? null,
        delivDelta: ev.enriched?.delivDelta ?? a.delivDelta ?? null,
        dealNetCr: ev.enriched?.dealNetCr ?? null,
        rs: a.rs ?? null,
        atrPct: null,
        opportunity: opp,
        opportunityScore: opp?.score ?? null,
        activationCondition: ev.decision?.activationCondition || '',
        marketCheck: ev.decision?.marketCheck || null,
        stockQualityCheck: ev.decision?.stockQualityCheck || null,
        entryReadinessCheck: ev.decision?.entryReadinessCheck || null,
        capacityCheck: ev.decision?.capacityCheck || null,
        executionPermission: ev.decision?.executionPermission || null,
        decisionRecord: ev.decisionRecord,
        alreadyOpen,
        action,
        condition,
        close: a.close,
        pivot: a.pivot,
        originalPivot: a.pivot,
        stop: a.stop,
        target: null,
        maxChasePx: a.maxChasePx,
        latestAcceptableEntry: a.maxChasePx,
        riskPct: a.riskPct,
        volNeed: null,
        distPct: a.distToPivotPct,
        liveQuote: a.liveQuote,
        invalidation: a.invalidation || (a.stop > 0 ? `Close below ${fmtPx(a.stop)}` : ''),
        exitRule: ALPHA_EXIT_PLAN,
        signalDate: ev.sigDate,
        expiryDate: ev.expDate,
        expirySessions,
        resultsDate: ev.enriched?.resultsSoon?.date || '',
        sizing: ev.decision?.sizing || null,
        strongestPassReason: ev.blockReasons[0] || ev.decision?.strongestPassReason || '',
        inOtherLab: snap.swingMap.has(a.symbol),
        reasons,
        cautions,
      };
    };

    const allAlphaEntries = snap.alphaItems.map(buildAlphaEntry);
    const alphaActionable = allAlphaEntries.filter(r => r.category === 'ACTIONABLE').sort(byOppDesc);
    const alphaWaitingCap = allAlphaEntries.filter(r => r.category === 'WAITING_CAPACITY').sort((a, b) => Number(b.confirmedBreakout) - Number(a.confirmedBreakout) || byOppDesc(a, b));
    const alphaRejected = allAlphaEntries.filter(r => r.category === 'REJECTED').sort(byOppDesc);
    const alphaExisting = allAlphaEntries.filter(r => r.category === 'EXISTING');
    // Watchlist keeps ALL clean untriggered setups visible, even when portfolio capacity is restricted!
    const alphaWatchlist = allAlphaEntries
      .filter(r => r.category === 'WATCHLIST' || (r.category === 'WAITING_CAPACITY' && !r.confirmedBreakout))
      .sort(byOppDesc);

    // Swing Lab: strictly separate actual simulated holdings (simOpenSyms) from unfiltered raw backtest signals (allOpenSyms / openTrades)
    const mktUpKnown = swingPayload?.mktUpKnown !== false;
    const mktUpNow = mktUpKnown ? (swingPayload?.mktUpNow !== false) : null;
    const rawOpenCount = Array.isArray(swingPayload?.openTrades) ? swingPayload.openTrades.length : 0;
    const simOpenCount = finite(swingPayload?.simOpenCount) ? Number(swingPayload.simOpenCount) : null;
    const swingEff = opts.swingEffectiveRegime || opts.effectiveRegime || (LB?.resolveEffectiveRegime
      ? LB.resolveEffectiveRegime(alphaWeather, { capital, openCount: simOpenCount ?? 0, mktUpNow, mktUpKnown })
      : null);
    const swingMaxSlots = swingEff ? swingEff.maxSlots : null;
    const slotsFree = simOpenCount !== null && swingEff ? swingEff.effectiveSlotsFree : null;

    const simOpenSymList = Array.isArray(swingPayload?.simOpenSyms)
      ? swingPayload.simOpenSyms.map(x => String(x || '').toUpperCase()).filter(Boolean)
      : (Array.isArray(swingPayload?.portFiltered?.openPositions)
        ? swingPayload.portFiltered.openPositions.map(p => String(p?.sym || '').toUpperCase()).filter(Boolean)
        : []);
    const simOpenSymSet = new Set(simOpenSymList);
    const rawOpenSymSet = new Set([
      ...((Array.isArray(swingPayload?.allOpenSyms) ? swingPayload.allOpenSyms : []).map(x => String(x || '').toUpperCase())),
      ...((Array.isArray(swingPayload?.openTrades) ? swingPayload.openTrades : []).map(t => String(t?.sym || '').toUpperCase())),
    ].filter(Boolean));
    const openTradeBySym = new Map((swingPayload?.openTrades || []).map(t => [String(t?.sym || '').toUpperCase(), t]));
    const simPosBySym = new Map((swingPayload?.portFiltered?.openPositions || []).map(p => [String(p?.sym || '').toUpperCase(), p]));
    const swingExistingPositions = simOpenSymList.map(sym => {
      const p = simPosBySym.get(sym) || openTradeBySym.get(sym) || {};
      return {
        symbol: sym,
        setup: p.stratName || 'VCP',
        entryDate: String(p.d_in || ''),
        entry: num(p.entry),
        markPx: num(p.markPx ?? p.exitPx),
        stop: num(p.initialStop ?? p.stop),
        target: num(p.target),
        days: num(p.days),
        netPct: num(p.unrealizedPct ?? p.net),
        source: 'Simulated Portfolio Position',
        category: 'EXISTING',
      };
    });

    const swingBlockedReason = !mktUpKnown
      ? 'Market data unavailable (200-DMA proxy needs ≥200 sessions) — Swing Lab pauses new entries.'
      : mktUpNow === false
        ? 'Market filter is OFF (below 200 DMA proxy, 0% cap) — Swing Lab pauses new entries until above 200 DMA.'
        : swingEff?.legacyExcess
          ? swingEff.legacyExcessMsg
          : slotsFree === 0
            ? `All ${swingMaxSlots} permitted positions occupied (${simOpenCount} / ${swingMaxSlots}) — waiting for an exit.`
            : '';

    const buildSwingEntry = s => {
      // ONLY actual simulated portfolio holdings count as alreadyOpen — NEVER unfiltered raw backtest signals!
      const alreadyOpen = simOpenSymSet.has(s.symbol);
      const rawSignalOpen = rawOpenSymSet.has(s.symbol) && !alreadyOpen;
      const sectorOpenCount = s.sector
        ? simOpenSymList.filter(sym => (simPosBySym.get(sym)?.sector || openTradeBySym.get(sym)?.sector || '') === s.sector).length
        : 0;
      const ev = evalCandidate('SWING', s, s.status, s.pivot, s.stop, s.riskPct, s.liveQuote?.price ?? null, {
        weather: alphaWeather,
        effectiveRegime: swingEff,
        alreadyOpen,
        openCount: simOpenCount ?? undefined,
        slotsFree: slotsFree ?? undefined,
        mktUpNow,
        mktUpKnown,
        sectorOpenCount,
      });
      const reasons = [];
      if (s.rs !== null) reasons.push(`3M RS vs market ${s.rs >= 0 ? '+' : ''}${s.rs.toFixed(1)} pp`);
      if (s.fromHigh !== null) reasons.push(`${Math.abs(s.fromHigh).toFixed(1)}% off 52W high (≤8%)`);
      reasons.push('10D range tightened (≤10% & <3.5× ATR) in uptrend');
      if (s.atrPct !== null) reasons.push(`ATR ${s.atrPct.toFixed(1)}% of price`);
      if (s.sector) reasons.push(`Sector: ${s.sector}`);
      if (rawSignalOpen) reasons.push('Note: unfiltered historical backtest signal open (not a held portfolio slot)');
      if (snap.alphaMap.has(s.symbol)) reasons.push('Also tracked in ALPHA Lab');
      const cautions = [...new Set([...ev.blockReasons])];
      if (alreadyOpen && !cautions.some(c => /already/i.test(c))) cautions.push('Actual simulated position already open — no duplicate entry');
      if (s.riskPct !== null && s.riskPct > 10) cautions.push(`Wide base risk (${s.riskPct.toFixed(1)}%)`);
      const volStr = s.volNeed !== null && s.volNeed > 0 ? `>1.3× vol (≈ ${fmtVol(s.volNeed)})` : '>1.3× 50D avg vol';
      const isRejected = ev.category === 'REJECTED';
      const isWaitingCap = ev.category === 'WAITING_CAPACITY';
      const isBlocked = !alreadyOpen && (isRejected || isWaitingCap || ev.canonicalState === 'BLOCKED' || ev.canonicalState === 'EXPIRED');
      const action = alreadyOpen
        ? 'Already Open'
        : isRejected
          ? (ev.effectiveStatus === 'EXTENDED' ? 'Skip · Extended' : ev.effectiveStatus === 'EXPIRED' ? 'Expired' : 'Rejected')
          : isWaitingCap
            ? (ev.decision?.label || 'Waiting Cap')
            : ev.effectiveStatus === 'ENTERED_NEW'
              ? 'Buy next open'
              : ev.effectiveStatus === 'LIVE_TRIGGER'
                ? 'Trigger observed'
                : ev.effectiveStatus === 'READY'
                  ? 'Buy if ≥ Trigger'
                  : 'Watch';
      const eodAway = s.distToPivotPct !== null ? ` · ${fmtPct(s.distToPivotPct)} below (EOD)` : '';
      const condition = isBlocked
        ? (ev.blockReasons[0] || s.triggerNote)
        : alreadyOpen
          ? `Actual simulated position open — new base trigger ${s.pivot !== null ? fmtPx(s.pivot) : '—'} is reference only`
          : ev.effectiveStatus === 'ENTERED_NEW'
            ? `VCP signal fired on ${snap.swingDate || 'prior close'} (${volStr}) · fills next-day open`
            : s.pivot !== null
              ? `Break ${fmtPx(s.pivot)} on ${volStr}${s.maxChasePx !== null ? ` (max chase ${fmtPx(s.maxChasePx)})` : ''}${eodAway}`
              : `Wait for 10D high break on ${volStr}`;
      const opp = ev.decision?.opportunity || null;
      return {
        symbol: s.symbol,
        setup: s.setup || 'VCP',
        status: alreadyOpen ? 'OPEN' : (isBlocked ? 'BLOCKED' : ev.effectiveStatus),
        rawStatus: ev.effectiveStatus,
        state: alreadyOpen ? 'OPEN' : ev.canonicalState,
        category: alreadyOpen ? 'EXISTING' : ev.category,
        reasonCode: alreadyOpen ? 'ALREADY_OPEN' : ev.reasonCode,
        reasonCodes: ev.decision?.reasonCodes || [ev.reasonCode],
        confirmedBreakout: ev.effectiveStatus === 'ENTERED_NEW' || ev.effectiveStatus === 'ENTERED_EOD',
        technicalLabel: ev.decision?.entryReadinessCheck?.technicalLabel || (s.lifecycle === 'Signal' ? 'Confirmed breakout' : 'Awaiting breakout'),
        trapLevel: ev.enriched?.trapLevel || 'UNKNOWN',
        sector: ev.enriched?.sector || s.sector || '',
        deliv20: ev.enriched?.deliv20 ?? null,
        delivDelta: ev.enriched?.delivDelta ?? null,
        dealNetCr: ev.enriched?.dealNetCr ?? null,
        rs: s.rs ?? null,
        atrPct: s.atrPct ?? null,
        fromHigh: s.fromHigh ?? null,
        opportunity: opp,
        opportunityScore: opp?.score ?? null,
        activationCondition: ev.decision?.activationCondition || '',
        marketCheck: ev.decision?.marketCheck || null,
        stockQualityCheck: ev.decision?.stockQualityCheck || null,
        entryReadinessCheck: ev.decision?.entryReadinessCheck || null,
        capacityCheck: ev.decision?.capacityCheck || null,
        executionPermission: ev.decision?.executionPermission || null,
        decisionRecord: ev.decisionRecord,
        alreadyOpen,
        rawSignalOpen,
        action,
        condition,
        close: s.close,
        pivot: s.pivot,
        originalPivot: s.pivot,
        stop: s.stop,
        target: s.target,
        maxChasePx: s.maxChasePx,
        latestAcceptableEntry: s.maxChasePx,
        riskPct: s.riskPct,
        volNeed: s.volNeed,
        distPct: s.distToPivotPct,
        liveQuote: s.liveQuote,
        invalidation: s.stop > 0 ? `Close/stop below ${fmtPx(s.stop)}` : '',
        exitRule: SWING_VCP_EXIT_RULE,
        signalDate: ev.sigDate,
        expiryDate: ev.expDate,
        expirySessions,
        resultsDate: ev.enriched?.resultsSoon?.date || '',
        sizing: ev.decision?.sizing || null,
        strongestPassReason: ev.blockReasons[0] || ev.decision?.strongestPassReason || '',
        inOtherLab: snap.alphaMap.has(s.symbol),
        reasons,
        cautions,
      };
    };

    const allSwingSignals = (swingPayload?.signals || [])
      .map(raw => classifySwingItem(raw, 'signal', snap.swingDate, quoteLookup(raw?.sym || raw?.symbol)))
      .filter(s => s.symbol)
      .map(buildSwingEntry);
    const sigSymSet = new Set(allSwingSignals.map(s => s.symbol));
    const formSeen = new Set();
    const allSwingForming = [];
    for (const raw of (swingPayload?.forming || [])) {
      const s = classifySwingItem(raw, 'forming', snap.swingDate, quoteLookup(raw?.sym || raw?.symbol));
      if (!s.symbol || sigSymSet.has(s.symbol) || formSeen.has(s.symbol)) continue;
      formSeen.add(s.symbol);
      allSwingForming.push(buildSwingEntry(s));
    }
    const allSwingCands = [...allSwingSignals, ...allSwingForming];

    const swingActionable = allSwingCands.filter(r => r.category === 'ACTIONABLE').sort(byOppDesc);
    const swingWaitingCap = allSwingCands.filter(r => r.category === 'WAITING_CAPACITY').sort((a, b) => Number(b.confirmedBreakout) - Number(a.confirmedBreakout) || byOppDesc(a, b));
    const swingRejected = allSwingCands.filter(r => r.category === 'REJECTED').sort(byOppDesc);
    // High-Quality Watchlist shows ALL clean untriggered setups, ranked independently of capacity
    const swingWatchlist = allSwingCands
      .filter(r => r.category === 'WATCHLIST' || (r.category === 'WAITING_CAPACITY' && !r.confirmedBreakout))
      .sort(byOppDesc);
    const rawOnlyCount = [...rawOpenSymSet].filter(s => !simOpenSymSet.has(s)).length;

    return {
      alpha: {
        asOf: snap.alphaDate,
        regimeLabel,
        adaptiveState: alphaEff?.adaptiveState || regimeLabel,
        stance: alphaEff?.stance || regimeLabel,
        regimeCapPct: alphaCapPct,
        maxSlots: alphaEff?.maxSlots ?? null,
        openCount: alphaOpenCount,
        slotsFree: alphaEff ? alphaEff.effectiveSlotsFree : null,
        riskPerTradePct: alphaEff?.riskPerTradePct ?? null,
        maxExposureRs: alphaEff?.maxExposureRs ?? null,
        maxRiskPerTradeRs: alphaEff?.maxRiskPerTradeRs ?? null,
        overrideReasons: alphaOverrideReasons,
        effectiveRegime: alphaEff,
        regimeGuidance,
        blockedReason: alphaEff?.legacyExcess
          ? alphaEff.legacyExcessMsg
          : (!alphaMarketAllows ? (alphaEff?.marketState?.reason || `Market regime is ${alphaEff?.stance || regimeLabel} (${alphaCapPct}% exposure cap) — ALPHA pauses new entries.`) : (alphaEff?.capacityState?.reason || '')),
        actionable: alphaActionable,
        watchlist: alphaWatchlist,
        waitingCapacity: alphaWaitingCap,
        rejected: alphaRejected,
        existingPositions: alphaExisting,
        rawBacktestOpenCount: 0,
        // Backward-compatible aliases
        nextOpen: alphaActionable,
        onTrigger: alphaWatchlist,
        blocked: [...alphaRejected, ...alphaWaitingCap],
      },
      swing: {
        asOf: snap.swingDate,
        mktUpNow,
        mktUpKnown,
        openCount: rawOpenCount,
        simOpenCount,
        maxSlots: swingMaxSlots,
        slotsFree,
        effectiveRegime: swingEff,
        blockedReason: swingBlockedReason,
        actionable: swingActionable,
        watchlist: swingWatchlist,
        waitingCapacity: swingWaitingCap,
        rejected: swingRejected,
        existingPositions: swingExistingPositions,
        rawBacktestOpenCount: rawOnlyCount,
        // Backward-compatible aliases
        nextOpen: swingActionable,
        onTrigger: swingWatchlist,
        blocked: [...swingRejected, ...swingWaitingCap],
      },
    };
  }

  function getPreTradeQueues(swingOverride = null, opts = {}) {
    const sw = swingOverride || (swingIsDemo ? null : cachedSwing);
    const brainCtx = opts.brainCtx || (root.BCLabBrain?.getContext ? root.BCLabBrain.getContext(cachedPicks) : null);
    const openArr = Array.isArray(opts.alphaOpenPositions) ? opts.alphaOpenPositions : (alphaPaper?.open || []);
    const pendCount = alphaPaper?.pending?.length || 0;
    return buildPreTradeQueues(cachedPicks, sw, defaultQuoteLookup, {
      ...opts,
      brainCtx,
      alphaOpenPositions: openArr,
      alphaOpenCount: finite(opts.alphaOpenCount) ? opts.alphaOpenCount : (openArr.length + pendCount),
    });
  }

  function renderPreTradePanel(lab, queue, opts = {}) {
    if (!queue) return '';
    const isAlpha = lab === 'ALPHA';
    const dataAttr = opts.dataAttr || (isAlpha ? 'data-alpha-stock' : 'data-slsym');
    const extraAttr = isAlpha ? '' : ' data-slstrat="vcp"';
    const eff = queue.effectiveRegime || null;
    const mkt = eff?.marketState || null;
    const cap = eff?.capacityState || null;
    const fmtShortIst = tsIso => {
      if (!tsIso) return '';
      const d = new Date(tsIso);
      if (Number.isNaN(d.getTime())) return '';
      try {
        return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + ' IST';
      } catch { return ''; }
    };
    const renderLiveSpan = r => {
      if (!r.liveQuote) return '';
      const t = fmtShortIst(r.liveQuote.tsIso);
      const vsPiv = finite(r.liveQuote.vsPivotPct) ? ` (${r.liveQuote.vsPivotPct >= 0 ? '+' : ''}${Number(r.liveQuote.vsPivotPct).toFixed(1)}% vs ${isAlpha ? 'piv' : 'trig'})` : '';
      return `<span class="em-live-span" title="Delayed market quote${t ? ' at ' + t : ''}${vsPiv}">Live <b>${fmtPx(r.liveQuote.price)}</b>${t ? ` <small>${esc(t)}</small>` : ''}</span>`;
    };
    const enrichRow = typeof opts.enrichRow === 'function' ? opts.enrichRow : null;
    const regDisplay = mkt ? `${mkt.regimeLabel || 'Unknown'}${/deteriorat/i.test(mkt.adaptiveState || '') ? ' / Deteriorating' : ''}` : (queue.regimeLabel || '—');
    const capLimitTxt = eff ? `${eff.exposureCapPct}%` : (queue.regimeCapPct !== null && queue.regimeCapPct !== undefined ? `${queue.regimeCapPct}%` : '—');
    const posTxt = cap ? `${cap.openCount} / ${cap.maxSlots}` : (queue.simOpenCount !== null && queue.maxSlots !== null ? `${queue.simOpenCount} / ${queue.maxSlots}` : '—');
    const availTxt = cap ? String(cap.availableSlots) : (queue.slotsFree !== null && queue.slotsFree !== undefined ? String(queue.slotsFree) : '—');

    const renderOppPill = r => {
      const opp = r.opportunity;
      if (!opp || opp.score === null) return '<span class="bc-pill" title="Experimental 7-factor score unavailable (missing inputs)">Score —</span>';
      const miss = opp.missingFactors?.length ? ` · missing: ${opp.missingFactors.join(', ')}` : '';
      const cls = opp.score >= 75 ? 'pos' : opp.score >= 60 ? 'info' : 'warn';
      return `<span class="bc-pill ${cls}" title="Experimental 7-factor opportunity score (${opp.coveragePct}% factor coverage${miss})">Score ${opp.score} <small>(${opp.coveragePct}% exp.)</small></span>`;
    };

    const renderWaitingCard = r => {
      const info = enrichRow ? enrichRow(r) : null;
      const trapLvl = r.trapLevel || info?.enriched?.trapLevel || 'CLEAN';
      const trapCls = trapLvl === 'CLEAN' ? 'pos' : (trapLvl === 'CAUTION' ? 'warn' : 'neg');
      const restrictTxt = r.strongestPassReason || r.capacityCheck?.reason || r.marketCheck?.reason || 'Portfolio restriction';
      return `<button type="button" class="em-pt-card opp-wait-card" ${dataAttr}="${esc(r.symbol)}"${extraAttr}>
        <div class="em-pt-top">
          <strong>${esc(r.symbol)}</strong>
          <span class="em-card-pills">
            ${r.inOtherLab ? `<span class="bc-pill info">In ${isAlpha ? 'Swing' : 'ALPHA'}</span>` : ''}
            <span class="bc-pill ${trapCls}">${esc(trapLvl === 'CLEAN' ? 'CLEAN SETUP' : trapLvl)}</span>
            <span class="bc-pill ${r.confirmedBreakout ? 'pos' : 'info'}">${esc(r.confirmedBreakout ? 'Confirmed BO' : 'Awaiting BO')}</span>
            <span class="bc-pill warn">${esc(r.reasonCode)}</span>
          </span>
        </div>
        <div class="opp-kv">
          <span>Technical status</span><b>${esc(r.technicalLabel || (r.confirmedBreakout ? 'Confirmed breakout' : 'Awaiting breakout'))}</b>
          <span>Market regime</span><b>${esc(regDisplay)}</b>
          <span>Exposure limit</span><b>${esc(capLimitTxt)}</b>
          <span>Portfolio positions</span><b>${esc(posTxt)}</b>
          <span>Available slots</span><b>${esc(availTxt)}</b>
          <span>Opportunity score</span><b>${r.opportunityScore !== null ? `${r.opportunityScore}/100 (${r.opportunity?.coveragePct ?? 0}% exp.)` : '—'}</b>
        </div>
        <div class="opp-restrict"><strong>Restriction:</strong> ${esc(restrictTxt)}</div>
        <div class="opp-activate"><strong>Activation condition:</strong> ${esc(r.activationCondition || 'Capacity clears and entry remains valid.')}</div>
        <div class="em-pt-lvls">
          <span>${isAlpha ? 'Pivot' : 'Trigger'} <b>${r.pivot !== null ? fmtPx(r.pivot) : '—'}</b></span>
          <span>Max Entry <b>${r.maxChasePx !== null ? fmtPx(r.maxChasePx) : '—'}</b></span>
          <span>Stop <b>${r.stop !== null ? fmtPx(r.stop) : '—'}</b>${r.riskPct !== null ? ` (−${Number(r.riskPct).toFixed(1)}%)` : ''}</span>
          ${r.target !== null ? `<span>3R <b>${fmtPx(r.target)}</b></span>` : ''}
          ${renderLiveSpan(r)}
        </div>
      </button>`;
    };

    const renderWatchCard = r => {
      const info = enrichRow ? enrichRow(r) : null;
      const isCapPaused = r.category === 'WAITING_CAPACITY';
      const volTxt = r.volNeed !== null && r.volNeed > 0 ? `>1.3× (≈ ${fmtVol(r.volNeed)})` : 'Vol expansion';
      const delivTxt = r.deliv20 !== null ? `${r.deliv20.toFixed(0)}%${r.delivDelta !== null ? ` (${r.delivDelta >= 0 ? '+' : ''}${r.delivDelta.toFixed(1)}pp)` : ''}` : '—';
      const rsTxt = r.rs !== null ? (isAlpha ? `RS ${Math.round(r.rs)}` : `${r.rs >= 0 ? '+' : ''}${r.rs.toFixed(1)} pp`) : '—';
      const distTxt = r.distPct !== null ? `${Number(r.distPct).toFixed(1)}%` : '—';
      const oppMiss = r.opportunity?.missingFactors?.length ? `Missing: ${r.opportunity.missingFactors.slice(0, 3).join(', ')}` : '';
      return `<button type="button" class="em-pt-card" ${dataAttr}="${esc(r.symbol)}"${extraAttr}>
        <div class="em-pt-top">
          <strong>${esc(r.symbol)}</strong>
          <span class="em-card-pills">
            ${renderOppPill(r)}
            ${isCapPaused ? `<span class="bc-pill warn" title="${esc(r.strongestPassReason || '')}">${esc(r.reasonCode)}</span>` : `<span class="bc-pill ${r.rawStatus === 'READY' ? 'warn' : ''}">${esc(r.action)}</span>`}
            ${r.inOtherLab ? `<span class="bc-pill info">In ${isAlpha ? 'Swing' : 'ALPHA'}</span>` : ''}
            <span class="bc-pill">${esc(r.setup)}</span>
          </span>
        </div>
        ${info?.badgesHtml || ''}
        <div class="em-pt-lvls">
          <span>Dist <b>${esc(distTxt)}</b></span>
          <span>RS <b>${esc(rsTxt)}</b></span>
          <span>${isAlpha ? 'Deliv' : 'ATR'} <b>${esc(isAlpha ? delivTxt : (r.atrPct !== null ? r.atrPct.toFixed(1) + '%' : '—'))}</b></span>
          <span>Vol req <b>${esc(volTxt)}</b></span>
          ${r.sector ? `<span>Sector <b>${esc(r.sector.split('&')[0].trim().slice(0, 20))}</b></span>` : ''}
        </div>
        <div class="em-pt-lvls">
          <span>${isAlpha ? 'Pivot' : 'Trigger'} <b>${r.pivot !== null ? fmtPx(r.pivot) : '—'}</b></span>
          <span>Max Entry <b>${r.maxChasePx !== null ? fmtPx(r.maxChasePx) : '—'}</b></span>
          <span>Stop <b>${r.stop !== null ? fmtPx(r.stop) : '—'}</b>${r.riskPct !== null ? ` (−${Number(r.riskPct).toFixed(1)}%)` : ''}</span>
          ${r.target !== null ? `<span>3R <b>${fmtPx(r.target)}</b></span>` : ''}
          ${renderLiveSpan(r)}
        </div>
        <div class="em-pt-why"><strong>Activation:</strong> ${esc(r.activationCondition || r.condition)}</div>
        ${oppMiss ? `<div class="muted" style="font-size:9.2px">${esc(oppMiss)}</div>` : ''}
      </button>`;
    };

    const renderSimpleCard = (r, badgeCls) => {
      const info = enrichRow ? enrichRow(r) : null;
      const sz = r.sizing || info?.decision?.sizing;
      const szTxt = sz?.qty > 0 ? `<span>Size <b>${sz.qty} sh</b> (₹${Math.round(sz.riskRs || 0).toLocaleString('en-IN')} risk)</span>` : '';
      return `<button type="button" class="em-pt-card${r.category === 'REJECTED' ? ' lb-card-blocked' : ''}" ${dataAttr}="${esc(r.symbol)}"${extraAttr}>
        <div class="em-pt-top">
          <strong>${esc(r.symbol)}</strong>
          <span class="em-card-pills">
            ${renderOppPill(r)}
            <span class="bc-pill ${badgeCls}">${esc(r.reasonCode && r.category === 'REJECTED' ? r.reasonCode : r.action)}</span>
            <span class="bc-pill">${esc(r.setup)}</span>
          </span>
        </div>
        ${info?.badgesHtml || ''}
        <div class="em-pt-cond"><strong>${r.category === 'REJECTED' ? 'Risk veto:' : 'Plan:'}</strong> ${esc(r.strongestPassReason || r.condition)}</div>
        <div class="em-pt-lvls">
          <span>${isAlpha ? 'Pivot' : 'Trigger'} <b>${r.pivot !== null ? fmtPx(r.pivot) : '—'}</b></span>
          <span>Max Entry <b>${r.maxChasePx !== null ? fmtPx(r.maxChasePx) : '—'}</b></span>
          <span>Stop <b>${r.stop !== null ? fmtPx(r.stop) : '—'}</b>${r.riskPct !== null ? ` (−${Number(r.riskPct).toFixed(1)}%)` : ''}</span>
          ${r.target !== null ? `<span>3R <b>${fmtPx(r.target)}</b></span>` : ''}
          ${szTxt}
          ${r.expiryDate ? `<span>Expires <b>${esc(r.expiryDate)}</b></span>` : ''}
          ${renderLiveSpan(r)}
        </div>
        <div class="em-pt-why"><strong>Next:</strong> ${esc(r.activationCondition || r.exitRule || '')}</div>
      </button>`;
    };

    const actionable = Array.isArray(queue.actionable) ? queue.actionable : (queue.nextOpen || []);
    const waitingCap = Array.isArray(queue.waitingCapacity) ? queue.waitingCapacity : [];
    const waitConfirmed = waitingCap.filter(r => r.confirmedBreakout);
    const waitUntriggered = waitingCap.filter(r => !r.confirmedBreakout);
    const watchlist = Array.isArray(queue.watchlist) ? queue.watchlist : (queue.onTrigger || []);
    const rejected = Array.isArray(queue.rejected) ? queue.rejected : [];
    const existing = Array.isArray(queue.existingPositions) ? queue.existingPositions : [];
    const rawCount = Number(queue.rawBacktestOpenCount || 0);

    const slotMeta = queue.slotsFree !== null && queue.maxSlots !== null
      ? `Free slots: ${queue.slotsFree}/${queue.maxSlots}`
      : (queue.simOpenCount === null ? `Raw open signals: ${queue.openCount} (sim slot count unavailable)` : `Slots: ${queue.openCount}/${queue.maxSlots ?? '—'}`);
    const metaBits = isAlpha
      ? `Prior close ${queue.asOf || '—'} · Regime: ${regDisplay} (${capLimitTxt} cap) · ${slotMeta}`
      : `Prior close ${queue.asOf || '—'} · Market filter: ${queue.mktUpKnown === false ? 'DATA UNAVAILABLE' : (queue.mktUpNow === false ? 'Below 200 DMA' : 'Above 200 DMA')} · ${slotMeta}`;

    return `<section class="bc-panel em-pt-panel" id="${esc(opts.id || (isAlpha ? 'alphaPreTrade' : 'swingPreTrade'))}">
      <div class="bc-panel-head">
        <div>
          <div class="bc-eyebrow">BEFORE TRADE · 5-SECTION OPPORTUNITY CLASSIFICATION · ${esc(metaBits)}</div>
          <h2>What ${isAlpha ? 'ALPHA Lab' : 'Swing Lab'} Might Buy Next &amp; Why</h2>
          <p class="bc-sub">Market regime, stock quality, entry readiness, portfolio capacity, and execution permission are evaluated independently. Original breakout pivots and expiry dates are preserved.</p>
        </div>
      </div>

      <div class="em-pt-group opp-sec-actionable">
        <div class="em-pt-head"><h3>🟢 Actionable — Next Open <span class="bc-pill ${actionable.length ? 'pos' : ''}">${actionable.length}</span></h3></div>
        ${actionable.length ? `<div class="em-pt-list">${actionable.map(r => renderSimpleCard(r, 'pos')).join('')}</div>` : `<div class="bc-note info" style="margin:6px 0"><strong>No eligible entries.</strong> ${esc(queue.blockedReason || 'No confirmed breakout cleared all checks with available capacity.')}</div>`}
      </div>

      <div class="em-pt-group opp-sec-waiting">
        <div class="em-pt-head"><h3>🔵 Qualified — Waiting for Capacity <span class="bc-pill ${waitingCap.length ? 'warn' : ''}">${waitingCap.length}</span></h3><span class="muted" style="font-size:10.5px">${waitConfirmed.length} confirmed · ${waitUntriggered.length} untriggered</span></div>
        ${waitingCap.length ? `
          ${waitConfirmed.length ? `<div class="opp-subhead">Confirmed Breakouts Waiting for Capacity (${waitConfirmed.length})</div><div class="em-pt-list">${waitConfirmed.map(renderWaitingCard).join('')}</div>` : ''}
          ${waitUntriggered.length ? `<div class="opp-subhead">Untriggered Clean Setups Waiting for Capacity (${waitUntriggered.length})</div><div class="em-pt-list">${waitUntriggered.slice(0, 18).map(renderWaitingCard).join('')}</div>${waitUntriggered.length > 18 ? `<details class="alpha-failures" style="margin-top:6px"><summary>Show remaining ${waitUntriggered.length - 18} untriggered setups waiting for capacity</summary><div class="em-pt-list" style="margin-top:6px">${waitUntriggered.slice(18).map(renderWaitingCard).join('')}</div></details>` : ''}` : ''}
        ` : `<div class="bc-note info" style="margin:6px 0">No clean candidates currently waiting on portfolio capacity.</div>`}
      </div>

      <div class="em-pt-group opp-sec-watch">
        <div class="em-pt-head"><h3>🟡 High-Quality Watchlist <span class="bc-pill ${watchlist.length ? 'info' : ''}">${watchlist.length}</span></h3><span class="muted" style="font-size:10.5px">Ranked by experimental 7-factor score (independent of capacity)</span></div>
        ${watchlist.length ? `<div class="em-pt-list">${watchlist.slice(0, 12).map(renderWatchCard).join('')}</div>${watchlist.length > 12 ? `<details class="alpha-failures" style="margin-top:6px"><summary>Show remaining ${watchlist.length - 12} watchlist candidates</summary><div class="em-pt-list" style="margin-top:6px">${watchlist.slice(12).map(renderWatchCard).join('')}</div></details>` : ''}` : `<div class="bc-note info" style="margin:6px 0">No clean untriggered setups currently in watchlist.</div>`}
      </div>

      <div class="em-pt-group opp-sec-rejected">
        <details class="alpha-failures"${rejected.length && rejected.length <= 6 ? ' open' : ''}>
          <summary>🔴 Rejected — Stock-Level Risk (${rejected.length})</summary>
          ${rejected.length ? `<div class="em-pt-list" style="margin-top:8px">${rejected.map(r => renderSimpleCard(r, 'neg')).join('')}</div>` : `<div class="bc-note info" style="margin:6px 0">No candidates rejected for stock-level risk.</div>`}
        </details>
      </div>

      <div class="em-pt-group opp-sec-existing">
        <div class="em-pt-head"><h3>⚪ Existing Positions <span class="bc-pill info">${existing.length}</span></h3>${rawCount > 0 ? `<span class="muted" style="font-size:10.5px">${rawCount} unfiltered raw backtest signal(s) excluded from held count</span>` : ''}</div>
        ${existing.length ? `<div class="opp-existing-grid">${existing.map(p => `<button type="button" class="opp-pos-chip" ${dataAttr}="${esc(p.symbol)}"${extraAttr}><strong>${esc(p.symbol)}</strong><span>${esc(p.setup || 'OPEN')}${p.entryDate ? ` · ${esc(p.entryDate)}` : ''}</span>${finite(p.netPct) ? `<em class="${p.netPct >= 0 ? 'bc-pos' : 'bc-neg'}">${p.netPct >= 0 ? '+' : ''}${p.netPct.toFixed(1)}%</em>` : ''}</button>`).join('')}</div>` : `<div class="bc-note info" style="margin:6px 0">No actual simulated portfolio holdings open in this lab.</div>`}
      </div>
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
      const synced = syncAlphaPaperLedger(cachedPicks, lastSnap.alphaItems, alphaPaper, defaultQuoteLookup, defaultEodLookup, { brainCtx, eventLog: labEventLog });
      if (synced.changed) {
        alphaPaper = synced.ledger;
        saveAlphaPaper();
        if (Array.isArray(synced.eventLog)) {
          labEventLog = synced.eventLog;
          saveEventLog();
        }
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
    EVENT_LOG_KEY,
    NSE_HOLIDAYS_DEFAULT,
    nseTradingDaysBetween,
    deterministicEventId,
    appendEvent,
    replayMissedSessions,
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
    getEventLog: () => [...labEventLog],
    getAlphaPaper: () => ({ open: [...alphaPaper.open], pending: [...(alphaPaper.pending || [])], closed: [...alphaPaper.closed], skipped: [...(alphaPaper.skipped || [])], watchlist: [...(alphaPaper.watchlist || [])] }),
    renderMonitorPanel,
    bindMonitorPanel,
  };
});
