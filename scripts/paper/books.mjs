// Forward observation only. Never treat a screener match, delayed tick or missing symbol as a fill.
import '../lab_costs.js';
import '../lab_brain.js';
import monitor from '../entry_monitor.js';
import clock from '../intraday_engine.js';
import {createRequire} from 'node:module';
const rules = createRequire(import.meta.url)('../../data/sebi-rules.json');
const holidays = new Set(Object.entries(rules).filter(([k]) => k.startsWith('trading_holidays_')).flatMap(([,v]) => v));
const pos = n => Number.isFinite(n) && n > 0;
const qty = n => Number.isSafeInteger(n) && n > 0;
const date = d => typeof d === 'string' && /^20\d\d-\d\d-\d\d$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
const trading = d => date(d) && clock.tradingDay(d,rules);
const next = d => clock.nextSession(d,rules);
const at = (d,min) => clock.midnight(d) + min*60000;
export const freshClose = (d,now) => trading(d) && now >= at(d,clock.CLOSE) && now < at(next(d),clock.CLOSE);
const beforeNextOpen = (d,now) => now < at(next(d),clock.OPEN);
const validStamp = (stamp,d,now) => Date.parse(stamp) >= at(d,clock.CLOSE) && Date.parse(stamp) <= now;
const safeSym = s => clock.validSymbol(s) && !s.includes('..');
const label = x => String(x || '').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,80);
const noQuote = () => null;

export function empty(now) {
  return {schema:1, since:new Date(now).toISOString(), events:[], swing:{open:[]},
    alpha:{open:[],pending:[],closed:[]}, status:{}, marks:{}, telegram:{}};
}

function record(state, row, side, day, price, info={}) {
  const id = [row.lab,row.symbol,row.entryDate,side].join('|');
  if (state.events.some(e => e.id === id)) return;
  const triggerAlreadySent = side === 'BUY' && state.events.some(e =>
    e.side === 'TRIGGER' && e.lab === row.lab && e.symbol === row.symbol && e.day === day &&
    ['sent','unknown'].includes(e.channelDelivery));
  state.events.push({id, lab:row.lab, symbol:row.symbol, entryDate:row.entryDate, side, day, price,
    qty:row.qty, stop:row.initStop ?? row.stop, strategy:label(row.setup), regime:label(row.regime),
    carry:!!row.carry, ...info,
    channelDelivery:triggerAlreadySent ? 'history only' :
      (state.telegram.channel && day>=state.telegram.channel.day ? 'queued' : 'history only')});
}

function swingBook(state, snap, radar, now) {
  const old = state.swing, d = radar.latest, pf = snap?.portFiltered;
  if (!monitor.validateSuitePayload('swing',snap).ok || snap.schema !== 1 || d !== snap.lastDate ||
      d !== snap.latest || radar.version !== snap.version || !validStamp(snap.generatedAt,d,now) ||
      !Array.isArray(pf?.openPositions) || !Array.isArray(pf?.fills) || !snap.simCombo ||
      snap.simOpenCount !== pf.openPositions.length) return 'Waiting for matching Swing data';
  if (old.date && old.combo !== snap.simCombo) return 'Strategy changed · review required';
  if (old.date && d < old.date) return 'Older Swing snapshot ignored';
  if (old.date === d) return old.note;
  const excluded = new Set(radar.adjustment?.excluded_symbols || []);
  const known = new Map(old.open.map(r => [r.symbol,r]));
  const current = new Map();
  for (const p of pf.openPositions) {
    if (!safeSym(p.sym) || !trading(p.d_in) || p.d_in > d || !pos(p.entry) || !qty(p.sh) || current.has(p.sym)) {
      return 'Swing snapshot incomplete';
    }
    current.set(p.sym,p);
  }
  const open = [], warnings = new Set();
  const same = (p,r) => p && p.sym === r.symbol && p.d_in === r.entryDate &&
    p.sh === r.qty && p.entry === r.entry;
  for (const r of known.values()) {
    const p = current.get(r.symbol);
    const exit = pf.fills.find(f => same(f,r) && trading(f.d_out) && f.d_out >= r.entryDate &&
      f.d_out <= d && f.d_out >= old.date && pos(f.exitPx));
    if (!excluded.has(r.symbol) && exit && !same(p,r)) {
      record(state,r,'SELL',exit.d_out,exit.exitPx,{reason:label(exit.reason),net:exit.netPnl,netPct:exit.netPct});
    } else {
      const unverified = excluded.has(r.symbol) || !same(p,r);
      if (unverified) warnings.add('Position change unconfirmed');
      open.push({...r,unverified,mark:!unverified && pos(p.markPx) ? p.markPx : null});
    }
  }
  // Do not backfill recalculations. A prior holding is tracked for its explicit
  // exit, separately from new forward entries and the performance sample.
  for (const p of current.values()) {
    if (open.some(x => x.symbol === p.sym)) continue;
    if (excluded.has(p.sym)) { warnings.add('Adjustment pending'); continue; }
    const carry = !old.date || p.d_in !== d || at(d,clock.OPEN) <= Date.parse(state.since);
    if (old.date && p.d_in <= old.date) { warnings.add('Retrospective change ignored'); continue; }
    const r = {lab:'Swing',symbol:p.sym,qty:p.sh,entryDate:p.d_in,entry:p.entry,
      stop:p.initialStop,setup:snap.simCombo,mark:p.markPx,carry,
      regime:old.date && next(old.date) === d && old.trend || 'Unknown'};
    open.push(r);
    if (!carry) record(state,r,'BUY',d,p.entry);
  }
  if (old.date && next(old.date) !== d) warnings.add('Gap in published sessions');
  const note = [...warnings].join(' · ') || 'Filtered simulation';
  state.swing = {date:d,combo:snap.simCombo,open,note,
    trend:snap.mktUpKnown ? (snap.mktUpNow ? 'Uptrend' : 'Filter off') : 'Unknown'};
  return note;
}

function verifiedBar(rows,d) {
  if (!Array.isArray(rows)) return null;
  const last = rows.at(-1);
  if (!Array.isArray(last) || last[0] !== d || !clock.validBar(last.slice(1)) || !pos(last[5])) return null;
  const [,open,high,low,close,volume] = last;
  const trail = rows.slice(-20);
  if (!trail.every((b,i) => Array.isArray(b) && date(b[0]) && pos(b[4]) && (!i || b[0] > trail[i-1][0]))) return null;
  return {date:d,open,high,low,close,volume,sma20:trail.length === 20 ? trail.reduce((n,b) => n+b[4],0)/20 : null};
}

export function alphaBook(state, picks, radar, charts, ctx, now) {
  const prev = state.alpha, d = radar.latest;
  if (prev.date && prev.date > d) return 'Older ALPHA snapshot ignored';
  if (prev.date === d) return prev.note;
  const fresh = monitor.validateSuitePayload('alpha',picks).ok && picks.session_date === d &&
    picks.data_status === 'FRESH' && validStamp(picks.generated_at_utc,d,now) && picks.market_regime?.label;
  if (!fresh || !ctx?.loaded || !ctx.weather) return 'Waiting for matching ALPHA data';
  const excluded = new Set(radar.adjustment?.excluded_symbols || []);
  const bars = new Map();
  for (const r of [...prev.pending,...prev.open]) {
    const b = verifiedBar(charts.get(r.symbol),d);
    if (b && !excluded.has(r.symbol)) bars.set(r.symbol,b);
  }
  const lookup = sym => bars.get(sym);
  const gap = prev.date && next(prev.date) !== d;
  const missing = [...prev.open,...prev.pending].filter(p => !bars.has(p.symbol));
  // A temporary chart request failure should not consume the opening order.
  // Retry in the same publication window, then allow other positions to progress.
  if (!gap && missing.some(r => charts.has(r.symbol) && charts.get(r.symbol) === null) &&
      now < at(next(d),clock.OPEN) - 3600000) return 'Chart unavailable · retry pending';
  const warnings = [];
  if (gap) warnings.push('Session gap · missed orders skipped');
  if (missing.length) warnings.push('Missing bars · entries paused');
  const usable = p => bars.has(p.symbol);
  // No same-close lookahead. Yesterday's saved market controls govern today's
  // opening fills. Today's controls only size new orders for the next open.
  const book = {...prev, pending:gap ? [] : prev.pending.filter(p => usable(p) &&
    p.signalDate === prev.date && p.publishedSessionDate === prev.date && qty(p.qty))};
  const invalidated = (picks.recently_invalidated || []).filter(r => bars.has(r.symbol) &&
    (!r.date || r.date === d)).map(r => ({...r,close:lookup(r.symbol).close}));
  const prior = monitor.syncAlphaPaperLedger({...picks, recently_invalidated:invalidated, selection_history:null},
    [],book,noQuote,lookup,{brainCtx:{loaded:true,weather:prev.weather || ctx.weather},holidays}).ledger;
  const known = new Map([...prev.open,...prev.pending].map(r=>[r.symbol,r]));
  for (const p of [...prior.open,...prior.closed.filter(p=>p.exitDate===d)]) {
    if (!known.has(p.symbol) || !qty(p.qty) || !pos(p.entry)) throw Error('Unexpected ALPHA position');
    const row = {...p,lab:'ALPHA',regime:known.get(p.symbol).regime};
    if (p.entryDate === d) record(state,row,'BUY',d,p.entry);
    if (p.exitDate === d) record(state,row,'SELL',d,p.exit,{reason:label(p.reason),net:p.netPnlRs,netPct:p.netPct});
  }
  // Missing or locked first bars cannot silently turn into later fills.
  prior.pending = [];
  const onTime = beforeNextOpen(d,now);
  if (!onTime) warnings.push('Observed after open · new entries skipped');
  const candidates = onTime && !missing.length
    ? monitor.buildMonitorSnapshot(picks,null,noQuote).alphaItems.filter(x =>
      x.status === 'ENTERED_EOD' && safeSym(x.symbol) && !excluded.has(x.symbol) &&
      pos(x.pivot) && pos(x.close) && pos(x.stop) && x.stop < x.pivot)
    : [];
  // A queue-only pass has no bar or quote lookup and cannot execute a signal.
  const queue = monitor.syncAlphaPaperLedger({...picks, recently_invalidated:[],selection_history:null},
    candidates,prior,noQuote,noQuote,{brainCtx:ctx,holidays}).ledger;
  const pending = queue.pending.filter(x => qty(x.qty)).map(r=>({...r,regime:label(picks.market_regime.label)}));
  const open = prior.open.map(r=>({...r,lab:'ALPHA',mark:lookup(r.symbol)?.close ?? null,unverified:!usable(r)}));
  const note = warnings.join(' · ') || 'Next-open simulation';
  const {asOf,regimeLabel,adaptiveState,stance,exposureCapPct,maxSlots,riskPerTradePct,allowNewEntries,
    vix,vixBand,chg20_5d,abv20,abv50,abv200,overrideReasons} = ctx.weather;
  state.alpha = {date:d,note,open,pending,closed:prior.closed.slice(0,80),
    weather:{asOf,regimeLabel,adaptiveState,stance,exposureCapPct,maxSlots,riskPerTradePct,allowNewEntries,
      vix,vixBand,chg20_5d,abv20,abv50,abv200,overrideReasons}};
  return note;
}

export function mark(state,feed,now) {
  const d = clock.session(now);
  if (feed?.schema !== 't1-live-quotes-v1' || feed.sessionDate !== d || !trading(d)) return;
  for (const p of [...state.swing.open,...state.alpha.open]) {
    const rec = feed.quotes?.[p.symbol];
    if (p.unverified || !Array.isArray(rec) || !pos(rec[0]) || !pos(rec[6])) continue;
    const ms = rec[6]*1000;
    if (ms > now || ms <= (state.marks[p.symbol]?.ms || 0)) continue;
    const q = monitor.normalizeQuote({price:rec[0],timestamp:ms,source:'Yahoo',delayed:true});
    if (monitor.validateQuoteForTrigger(q,p.entryDate,{nowMs:now,holidays}).eligible) {
      state.marks[p.symbol] = {ms,price:rec[0]};
    }
  }
}

export function advance(state,{radar,swing,picks,charts,ctx,quotes},now) {
  if (radar?.schema === 1 && /^[0-9a-f]{24}$/.test(radar.version) &&
      radar.provenance?.latest_session === radar.latest && freshClose(radar.latest,now)) {
    for (const [key,fn] of [['swing',() => swingBook(state,swing,radar,now)],
                          ['alpha',() => alphaBook(state,picks,radar,charts,ctx,now)]]) {
      const count = state.events.length;
      try {
        state.status[key] = fn();
        // Pin new alert charts to this exact EOD publication, even on a later retry.
        for (const e of state.events.slice(count)) e.chartVersion=radar.version;
      }
      catch { state.events.length = count; state.status[key] = 'Invalid input · retry pending'; }
    }
    state.marks = Object.fromEntries(Object.entries(state.marks).filter(([,m])=>clock.session(m.ms)>radar.latest));
  } else {
    state.status = {swing:'Waiting for final EOD',alpha:'Waiting for final EOD'};
  }
  mark(state,quotes,now);
  return state;
}
