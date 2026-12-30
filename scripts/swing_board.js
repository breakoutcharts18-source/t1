/* Shared by the Overview, portfolio, read-only MCP tools and private broker monitor.
 * Inputs are dated observations. A plan, a quote and a fill are separate records. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./swing_engine.js'), require('./upgrade_core.js'));
  } else root.T1Board = factory(Swing, root.BC);
})(globalThis, function (calendar, BC) {
  'use strict';

  const DAY = 86400000;
  const IST = 19800000;
  const positive = n => Number.isFinite(n) && n > 0;
  const ist = ms => new Date(ms + IST).toISOString().slice(0, 19);
  const day = ms => ist(ms).slice(0, 10);
  const shift = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
  const round = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  const validSymbol = s => typeof s === 'string' && /^[A-Z0-9&_.-]{1,40}$/.test(s);
  const defaults = { readyPct: 2, maxPct: 3, heatPct: 4, holdMinutes: 15, volume: 1.5, reviewDays: 21 };
  const ranges = { readyPct: [0.1, 10], maxPct: [0.1, 15], heatPct: [0.1, 100], holdMinutes: [1, 120], volume: [0.1, 20], reviewDays: [1, 365] };
  function settings(input = {}) {
    const result = { ...defaults };
    for (const [k, [min, max]] of Object.entries(ranges)) {
      if (Number.isFinite(input?.[k]) && input[k] >= min && input[k] <= max) result[k] = input[k];
    }
    return result;
  }

  function priceValid(x, date) {
    return x && x.date === date && !x.stale && !x.excluded && !x.unverifiedBridge &&
      x.adjustmentStatus !== 'unresolved' && positive(x.close);
  }

  // Current mark to current stop, separate from initial risk used to compute R.
  function portfolio(book, snap, now = Date.now()) {
    const capital = Number(book.capital);
    const fresh = !snap.isDemo && snap.latest === calendar.expected(new Date(now));
    let known = 0, invested = 0, missing = 0, breached = 0;
    const positions = (book.positions || []).map(p => {
      const x = snap.metricsMap.get(p.symbol);
      const mark = fresh && priceValid(x, snap.latest) ? x.close : null;
      const qty = Number(p.qty), stop = Number(p.stop);
      const issues = [];
      if (!positive(stop)) issues.push('Missing stop');
      if (!positive(mark)) issues.push('No current close');
      if (!Number.isSafeInteger(qty) || qty < 1 || !positive(+p.entry)) issues.push('Check position');
      if (p.placeholder || (p.tag === 'From Watchlist' && !stop)) issues.push('Unconfirmed quantity');
      if (positive(mark) && positive(stop) && mark <= stop) {
        issues.push('Close at or below stop');
        breached++;
      }
      const heat = issues.length ? null : (mark - stop) * qty;
      if (heat === null) missing++;
      else known += heat;
      if (positive(qty) && positive(+p.entry)) invested += qty * +p.entry;
      return { symbol: p.symbol, qty, stop: positive(stop) ? stop : null, entry: +p.entry,
        mark, heat: round(heat), target: positive(+p.target) ? +p.target : null,
        weak: !!(mark && positive(x?.s20) && mark < x.s20),
        days: Number.isFinite(Date.parse(p.date)) ? Math.floor((Date.parse(day(now)) - Date.parse(p.date)) / DAY) : null,
        issues, date: p.date, industry: x?.industry || '' };
    });
    return { capital, positions, known: round(known), invested: round(invested), missing, breached,
      pct: missing || !positive(capital) ? null : round(known * 100 / capital),
      room: positive(capital) ? round(Math.max(0, capital - invested)) : null };
  }

  function preview(risk, entry, stop, qty, prefs) {
    if (![entry, stop].every(positive) || entry <= stop || !Number.isSafeInteger(qty) || qty < 1) return null;
    const loss = (entry - stop) * qty + BC.calcIndianCharges(entry, stop, qty);
    const cost = entry * qty;
    if (!Number.isFinite(loss + cost)) return null;
    const after = risk.pct == null ? null : (risk.known + loss) * 100 / risk.capital;
    return { cost: round(cost), loss: round(loss), after: round(after),
      verdict: after == null ? 'Unknown risk' : cost > risk.room ? 'Over capital' :
        after > prefs.heatPct ? 'Over heat limit' : 'Within limits' };
  }

  function budgetSize(risk, entry, stop, budgetPct, prefs) {
    if (risk.pct == null || !positive(budgetPct) || !positive(stop) || !positive(entry) || entry <= stop) return 0;
    const allowed = Math.min(risk.capital * budgetPct / 100, risk.capital * prefs.heatPct / 100 - risk.known);
    const perShare = entry - stop + BC.calcIndianCharges(entry, stop, 1);
    const qty = Math.min(Math.floor(allowed / perShare), Math.floor(risk.room / entry));
    return Number.isSafeInteger(qty) ? Math.max(0, qty) : 0;
  }

  function level(x, plan, bo) {
    if (positive(+plan?.entry)) return +plan.entry;
    if (bo?.pro && positive(bo?.high) && positive(bo?.pauseHigh)) return Math.max(bo.high, bo.pauseHigh);
    return positive(x?.pivot) ? x.pivot : null;
  }
  function classify(x, plan, pivot, limit, prefs, today, prior) {
    if (plan?.pass) return ['Passed', 'Logged pass'];
    if (plan && plan.until < today) return ['Expired', 'Plan ended ' + plan.until];
    if (!x) return ['Check data', 'No eligible close'];
    if (plan && x.close <= plan.stop) return ['Failed', 'Close at or below stop'];
    if (!positive(pivot)) return ['Watching', 'No reference pivot'];
    if (plan && prior?.planId === plan.id && prior.crossed && x.close < pivot) return ['Failed', 'Closed back below planned entry'];
    if (!plan && x.failed) return ['Failed', 'Failed breakout'];
    if (x.close > limit) return ['Extended', 'Above maximum entry'];
    if (x.close >= pivot) {
      if (x.rvol >= prefs.volume) return ['Triggered', 'Close and volume confirmed'];
      return ['Above pivot', 'Volume unconfirmed'];
    }
    if (x.close >= pivot * (1 - prefs.readyPct / 100)) return ['Ready', 'Near entry'];
    if (x.vcp || x.forming || x.ready || x.tight || x.contraction || x.pull) return ['Forming', 'Base or pullback'];
    return ['Emerging', 'Below entry zone'];
  }
  const order = ['Ready', 'Triggered', 'Forming', 'Emerging', 'Above pivot'];
  function rank(a, b) {
    return (order.indexOf(a.stage) - order.indexOf(b.stage)) ||
      (b.rs ?? -1) - (a.rs ?? -1) || Math.abs(a.gap) - Math.abs(b.gap) || a.symbol.localeCompare(b.symbol);
  }

  function decisions(plans, bookId) {
    const map = new Map();
    for (const p of plans) {
      if (!validSymbol(p?.symbol) || (p.bookId && p.bookId !== bookId) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(p.saved || '') || !Number.isFinite(Date.parse(p.saved + 'Z'))) continue;
      const until = p.until || shift(p.saved.slice(0, 10), 7);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || !Number.isFinite(Date.parse(until))) continue;
      if (!p.pass && (!positive(+p.entry) || !positive(+p.stop) || +p.entry <= +p.stop ||
          !Number.isSafeInteger(+p.qty) || +p.qty < 1 || (+p.limit > 0 && +p.limit < +p.entry))) continue;
      map.set(p.symbol, { id: p.saved, until, entry: +p.entry, stop: +p.stop, qty: +p.qty,
        limit: +p.limit || null, setup: p.setup || calendar.setups[p.kind] || p.kind || 'Manual', pass: !!p.pass });
    }
    return map;
  }

  function makeReport({ snap, book, plans, picks, groups, bo, events, prefs, previous, now = Date.now() }) {
    const today = day(now), session = snap.latest, config = settings(prefs);
    const expected = calendar.expected(new Date(now));
    const current = !snap.isDemo && expected === session;
    const risk = portfolio(book, snap, now);
    const active = decisions(plans, book.id);
    for (const [symbol, p] of active) {
      if (p.pass ? p.until < today : p.until < session) active.delete(symbol);
    }
    const prior = new Map((previous?.rows || []).map(r => [r.symbol, r]));
    const matched = picks?.session_date === session && picks.data_status === 'FRESH';
    const regime = matched ? picks.market_regime?.label || null : null;
    const rawCap = matched ? picks.market_regime?.exposure_cap_pct : null;
    const exposureCapPct = rawCap !== null && rawCap !== undefined && rawCap !== '' && Number.isFinite(Number(rawCap)) ? Number(rawCap) : null;
    const adaptiveState = matched ? picks.market_regime?.adaptive_state || null : null;
    const alpha = new Map();
    if (matched && regime !== 'Weak') {
      for (const pick of [...(picks.categories?.breakout_ready || []), ...(picks.technical_alpha?.picks || [])]) {
        alpha.set(pick.symbol, pick);
      }
    }
    const sectors = new Map(), sectorList = [];
    for (const g of groups?.latest === session ? groups.sectors || [] : []) {
      const info = { name: g.name, rank: g.rank, move: g.rank_change_1w ?? null, count: g.numStocks };
      for (const sym of g.memberSyms || g.members?.map(x => x.symbol) || []) sectors.set(sym, info);
      if (info.move > 0) sectorList.push(info);
    }
    const watch = new Set(snap.watchlist);
    const held = new Set(risk.positions.map(p => p.symbol));
    const universe = new Set([...watch, ...held, ...active.keys()]);
    if (current) for (const x of snap.metrics) {
      if (priceValid(x, session) && x.quality && !x.failed && !x.extended &&
        (alpha.has(x.symbol) || bo?.get(x.symbol)?.pro ||
         (x.rs >= 80 && (x.vcp || x.ready || x.pull || x.forming || x.triggered)))) universe.add(x.symbol);
    }
    const eventMap = new Map();
    const checked = Date.parse(events?.checked_at_utc);
    const eventFresh = Array.isArray(events?.events) && checked <= now && now - checked <= 36 * 3600000;
    for (const e of events?.events || []) {
      if (!universe.has(e.symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) ||
          e.date < (session || today) || e.date > shift(today, 7)) continue;
      const title = String(e.title || 'Filing'), summary = String(e.summary || '');
      const result = /results?|financial statements?|earnings/i.test(title + ' ' + summary);
      if (!eventMap.has(e.symbol)) eventMap.set(e.symbol, []);
      eventMap.get(e.symbol).push({ date: e.date, title, summary: summary.slice(0, 220), result });
    }
    const rows = [];
    for (const symbol of universe) {
      if (!validSymbol(symbol)) continue;
      const raw = snap.metricsMap.get(symbol);
      const x = current && priceValid(raw, session) ? raw : null;
      const plan = active.get(symbol), pick = x && alpha.get(symbol), signal = x && bo?.get(symbol);
      const pivot = level(x, plan, signal);
      const limit = positive(plan?.limit) ? plan.limit : pivot && round(pivot * (1 + config.maxPct / 100));
      const stop = plan?.stop || (signal?.pro && positive(signal.pauseLow) ? signal.pauseLow : positive(pick?.stop_ref) && pick.stop_ref < pivot ? pick.stop_ref : x?.swing?.low);
      const setup = plan?.setup || (signal?.pro ? '3BO Pro' : x?.vcp ? 'VCP' : x?.pull ? 'First pullback' :
        pick?.primary_setup?.replace(/_/g, ' ') || (x?.triggered ? 'Breakout' : x?.ready || x?.forming ? 'Tight base' : 'Watch'));
      const [stage, reason] = classify(x, plan, pivot, limit, config, today, prior.get(symbol));
      const news = (eventMap.get(symbol) || []).sort((a, b) => a.date.localeCompare(b.date));
      const result = news.find(e => e.result && e.date >= today);
      const planned = !!plan && !plan.pass;
      const eligible = !!(x && x.quality && positive(pivot) && positive(stop) && stop < pivot);
      const alerts = eligible && planned && !['Failed', 'Expired'].includes(stage);
      rows.push({ symbol, setup, stage, reason, pivot, limit, stop: positive(stop) ? stop : null,
        close: x?.close ?? null, rs: x?.rs ?? null, rvol: round(x?.rvol),
        gap: x && pivot ? round(100 * (x.close / pivot - 1)) : null,
        watch: watch.has(symbol), held: held.has(symbol), planned, planId: plan?.id,
        until: plan?.until, qty: plan?.qty, alerts, eligible,
        sector: sectors.get(symbol) || null, news, results: result?.date || null,
        check: eligible && planned ? preview(risk, limit, stop, plan.qty, config) : null });
    }
    const shortlist = rows.filter(r => regime !== 'Weak' && r.eligible && !r.held && !r.planned && !r.results && order.includes(r.stage))
      .sort(rank);
    for (const s of sectorList) s.leaders = shortlist.filter(r => r.sector === s).slice(0, 3).map(r => r.symbol);
    const changes = [];
    if (current && previous && previous.session < session) {
      for (const r of rows) {
        const old = prior.get(r.symbol);
        if (r.stage !== old?.stage) changes.push({ symbol: r.symbol, from: old?.stage || 'New', to: r.stage });
      }
      for (const old of prior.values()) if (!universe.has(old.symbol)) {
        changes.push({ symbol: old.symbol, from: old.stage, to: 'Off list' });
      }
    }
    return { schema: 't1-swing-v1', asOf: new Date(now).toISOString(), session, current, expected, regime, exposureCapPct, adaptiveState, config,
      previous: previous?.session || null, changes, eventFresh, checked: events?.checked_at_utc || null,
      risk, rows, shortlist: shortlist.map(r => r.symbol), sectors: sectorList.sort((a, b) => b.move - a.move) };
  }

  function checkpoint(report, old) {
    if (!report.current || old?.session > report.session) return old;
    const prior = new Map((old?.rows || []).map(r => [r.symbol, r]));
    return { session: report.session, rows: report.rows.map(r => {
      const prev = prior.get(r.symbol);
      const crossed = !!(r.planned && (r.close >= r.pivot || (prev?.planId === r.planId && prev?.crossed)));
      return { symbol: r.symbol, stage: r.stage, planId: r.planId, crossed };
    }) };
  }

  function marketOpen(ms) {
    const t = new Date(ms + IST);
    const minute = t.getUTCHours() * 60 + t.getUTCMinutes();
    return calendar.session(day(ms)) && minute >= 555 && minute <= 930;
  }
  function quoteStatus(q, now = Date.now()) {
    const ms = q?.timestamp instanceof Date ? q.timestamp.getTime() : q?.timestamp;
    const broker = q?.source === 'broker';
    const maxAge = broker ? 90000 : 6 * 60000;
    const age = now - ms;
    if (!positive(q?.price) || !positive(ms) || ms > now || !Number.isFinite(new Date(ms).getTime())) {
      return { valid: false, canDisplay: false, canFill: false, badgeLabel: 'Unavailable', label: 'No dated price' };
    }
    const elapsed = age < 60000 ? Math.floor(age / 1000) + 's' :
      age < 3600000 ? Math.floor(age / 60000) + 'm' : age < DAY ? Math.floor(age / 3600000) + 'h' : Math.floor(age / DAY) + 'd';
    const valid = marketOpen(now) && marketOpen(ms) && day(now) === day(ms) && age <= maxAge;
    const text = !marketOpen(now) ? 'Closed' : !valid ? 'Stale' : broker ? 'Broker' : 'Delayed';
    return { valid, canDisplay: true, canFill: false, badgeLabel: text, ms, maxAge, label: text + ' · ' + elapsed + ' ago' };
  }

  // Observations are discrete. Never infer an uninterrupted hold across gaps or a fill from a quote.
  function observe(report, row, quote, state, now = Date.now()) {
    const status = quoteStatus(quote, now);
    if (!status.valid || !report.current || (!row.held && row.until < day(now)) || report.session !== calendar.expected(new Date(now)) ||
        !positive(row.close) || (!row.alerts && !row.held)) return null;
    const { ms, maxAge } = status, price = quote.price, config = report.config;
    const source = quote.source === 'broker' ? 'broker' : 'delayed';
    const id = [day(ms), row.symbol, row.planId || '', row.pivot, source].join('|');
    const prev = state[id];
    if (prev && ms <= prev.ms) return null;
    const contiguous = prev && ms - prev.ms <= maxAge && ms > prev.ms;
    const active = row.alerts && row.until >= day(now);
    const above = active && price >= row.pivot;
    const since = above ? (contiguous && prev.since || ms) : null;
    const heldMinutes = since ? Math.floor((ms - since) / 60000) : 0;
    const stops = report.risk.positions.filter(p => p.symbol === row.symbol && positive(p.stop));
    const hit = stops.find(p => price <= p.stop), near = stops.find(p => price <= p.stop * 1.01);
    let event = '';
    if (hit) event = 'Holding at or below stop';
    else if (near) event = 'Within 1% of stop';
    else if (stops.some(p => p.target && price >= p.target)) event = 'Target reached';
    else if (active && !prev?.alerted.includes('Plan invalidated')) {
      if (price <= row.stop) event = 'Plan invalidated';
      else if (price > row.limit) event = 'Above maximum entry';
      else if (!above && contiguous && prev.above) event = 'Back below entry';
      else if (above && heldMinutes >= config.holdMinutes) event = 'Above entry for ' + config.holdMinutes + 'm of samples';
      else if (above && contiguous && !prev.above) event = prev.crossed ? 'Reclaimed entry' : 'Crossed entry';
      else if (above && !contiguous) event = 'Observed above entry';
      else if (!above && price >= row.pivot * (1 - config.readyPct / 100)) event = 'Approaching entry';
    }
    const alerted = prev?.alerted || [];
    const notify = event && !alerted.includes(event);
    state[id] = { ms, since, above, crossed: above || !!prev?.crossed, alerted: notify ? [...alerted, event] : alerted };
    if (!notify) return null;
    return { symbol: row.symbol, time: ist(ms), event, price, source, stage: row.stage,
      pivot: row.pivot, stop: (hit || near)?.stop ?? row.stop, limit: row.limit };
  }

  // Match a completed broker cycle to a decision that actually preceded it.
  // Ambiguous same-symbol, same-day matches and passes do not become planned trades.
  function reconcile(cycles, plans) {
    const used = new Set(), groups = new Map();
    let unmatched = 0, chased = 0, matched = 0;
    const candidates = plans.filter(p => validSymbol(p?.symbol) && typeof p.saved === 'string' && Number.isFinite(Date.parse(p.saved + 'Z')));
    for (const t of cycles.closed) {
      if (t.intraday) continue;
      const p = candidates.findLast(p => p.symbol === t.symbol && p.saved < t.start);
      if (!p || p.pass || used.has(p) || candidates.some(other => other !== p && other.symbol === p.symbol && other.saved === p.saved) || !(+p.entry > +p.stop && +p.stop > 0) ||
          (p.until || shift(p.saved.slice(0, 10), 7)) < t.start.slice(0, 10) ||
          t.fills.some(f => f.symbol !== p.symbol) || +p.held > 0 || t.qty !== +p.qty) {
        unmatched++; continue;
      }
      used.add(p);
      const setup = p.setup || calendar.setups[p.kind] || p.kind || 'Manual';
      const g = groups.get(setup) || { setup, n: 0, wins: 0, net: 0, totalR: 0, slippage: 0 };
      g.n++; matched++;
      if (t.net > 0) g.wins++;
      if (+p.limit > 0 && t.avg > +p.limit) chased++;
      g.net += t.net;
      g.totalR += t.net / ((+p.entry - +p.stop) * t.qty);
      g.slippage += (t.avg / +p.entry - 1) * 100;
      groups.set(setup, g);
    }
    return { matched, unmatched, chased, open: cycles.open.length, incomplete: cycles.unknown.length,
      groups: [...groups.values()].map(g => ({ setup: g.setup, n: g.n, win: round(100 * g.wins / g.n),
        net: round(g.net), avgR: round(g.totalR / g.n), entryDrift: round(g.slippage / g.n) })) };
  }

  return { defaults, settings, ranges, portfolio, preview, budgetSize, makeReport, checkpoint, quoteStatus,
    observe, reconcile, decisions, validSymbol, marketOpen, day, ist, shift, round };
});
