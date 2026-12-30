'use strict';
const assert = require('node:assert/strict');
const EM = require('./entry_monitor.js');

// 1. ALPHA classification: unconfirmed close<pivot demoted to READY, confirmed close>=pivot ENTERED_EOD, >+3% chase EXTENDED
const unconfBreak = EM.classifyAlphaPick(
  { symbol: 'MOCAPITAL', primary_setup: 'TIGHT10', lifecycle: 'Breakout', close: 62.64, pivot: 63.08, stop_ref: 58.26, risk_pct: 7.5 },
  '2026-12-18',
  null
);
assert.equal(unconfBreak.status, 'READY', 'Close below pivot must NOT enter even if lifecycle says Breakout');
assert.equal(unconfBreak.entered, false);
assert.match(unconfBreak.triggerNote, /Unconfirmed/i);

const eodBreak = EM.classifyAlphaPick(
  { symbol: 'CONFIRMED', primary_setup: '52WH_BREAKOUT', lifecycle: 'Breakout', close: 63.80, pivot: 63.08, stop_ref: 58.26, risk_pct: 7.5 },
  '2026-12-18',
  null
);
assert.equal(eodBreak.status, 'ENTERED_EOD');
assert.equal(eodBreak.entered, true);
assert.equal(eodBreak.freshEntry, true);
assert.ok(eodBreak.maxChasePx > 63.08 && eodBreak.maxChasePx < 65.5);
assert.match(eodBreak.entryRule, /next-day open/i);

const extBreak = EM.classifyAlphaPick(
  { symbol: 'CHASE', primary_setup: '52WH_BREAKOUT', lifecycle: 'Breakout', close: 67.50, pivot: 63.08, stop_ref: 58.26 },
  '2026-12-18',
  null
);
assert.equal(extBreak.status, 'EXTENDED', 'Extended >+3% close past pivot must skip chase');
assert.equal(extBreak.entered, false);

const watchPick = EM.classifyAlphaPick(
  { symbol: 'KDDL', primary_setup: 'VCP', lifecycle: 'Contracting', close: 4432.3, pivot: 4895.5, stop_ref: 4195.77, risk_pct: 5.6 },
  '2026-12-18',
  null
);
assert.equal(watchPick.status, 'WATCH');
assert.equal(watchPick.entered, false);
assert.ok(watchPick.distToPivotPct > 9 && watchPick.distToPivotPct < 11);

const liveTrig = EM.classifyAlphaPick(
  { symbol: 'KDDL', primary_setup: 'VCP', lifecycle: 'Contracting', close: 4432.3, pivot: 4895.5, stop_ref: 4195.77, risk_pct: 5.6 },
  '2026-12-18',
  { price: 4910, changePct: 10.7, timestamp: new Date('2026-12-29T05:30:00Z') }
);
assert.equal(liveTrig.status, 'LIVE_TRIGGER');
assert.equal(liveTrig.entered, true);
assert.equal(liveTrig.freshEntry, true);
assert.match(liveTrig.triggerNote, /4,910/);

const liveChase = EM.classifyAlphaPick(
  { symbol: 'KDDL', primary_setup: 'VCP', lifecycle: 'Contracting', close: 4432.3, pivot: 4895.5, stop_ref: 4195.77, risk_pct: 5.6 },
  '2026-12-18',
  { price: 5150, changePct: 16.2, timestamp: new Date('2026-12-29T05:30:00Z') }
);
assert.equal(liveChase.status, 'EXTENDED', 'Live quote >+3% past pivot must skip chase');
assert.equal(liveChase.entered, false);

// 2. Swing Lab classification: Signal / Open / Forming / Live trigger / Extended chase
const swSig = EM.classifySwingItem({ sym: 'ABC', trigger: 100, stop: 94, target: 118, vol_need: 450000, rs63: 24 }, 'signal', '2026-12-28', null);
assert.equal(swSig.status, 'ENTERED_NEW');
assert.equal(swSig.entered, true);
assert.equal(swSig.riskPct, 6);
assert.equal(swSig.volNeed, 450000);

const swOpen = EM.classifySwingItem({ sym: 'XYZ', d_in: '2026-12-20', entry: 200, stop: 188, target: 236, days: 5, net: 2.1 }, 'open', '2026-12-28', null);
assert.equal(swOpen.status, 'OPEN');
assert.equal(swOpen.entered, true);
assert.equal(swOpen.freshEntry, false);

const swFormLive = EM.classifySwingItem({ sym: 'KDDL', trigger: 4895, stop: 4600, target: 5780, dist_pct: 2.5, vol_need: 125000 }, 'forming', '2026-12-28', { price: 4910, changePct: 3.1, timestamp: new Date('2026-12-29T05:30:00Z') });
assert.equal(swFormLive.status, 'LIVE_TRIGGER');
assert.equal(swFormLive.entered, true);

const swChase = EM.classifySwingItem({ sym: 'KDDL', trigger: 4895, stop: 4600, target: 5780, dist_pct: 2.5, vol_need: 125000 }, 'forming', '2026-12-28', { price: 5200, changePct: 9.0, timestamp: new Date('2026-12-29T05:30:00Z') });
assert.equal(swChase.status, 'EXTENDED', 'Swing quote >+3% past trigger must skip chase');
assert.equal(swChase.entered, false);

// Stale and undated quotes must NEVER trigger LIVE_TRIGGER
const swStale = EM.classifySwingItem({ sym: 'KDDL', trigger: 4895, stop: 4600, target: 5780, dist_pct: 2.5, vol_need: 125000 }, 'forming', '2026-12-28', { price: 4950, changePct: 3.1, timestamp: new Date('2026-12-24T05:30:00Z') });
assert.equal(swStale.status, 'READY', 'Stale quote dated before EOD session must not trigger LIVE_TRIGGER');
const alphaUndated = EM.classifyAlphaPick({ symbol: 'KDDL', primary_setup: 'VCP', lifecycle: 'Contracting', close: 4780, pivot: 4895.5, stop_ref: 4550 }, '2026-12-28', { price: 4950, changePct: 3.1 });
assert.equal(alphaUndated.status, 'READY', 'Undated quote must not trigger LIVE_TRIGGER');

// 3. Cross-lab overlap + dedupe alert detection
const picks = {
  schema: 2,
  session_date: '2026-12-28',
  high_confluence: { picks: [
    { symbol: 'KDDL', primary_setup: 'VCP', lifecycle: 'Contracting', close: 4780, pivot: 4895.5, stop_ref: 4550, risk_pct: 7.0 },
    { symbol: 'ONLYA', primary_setup: 'TIGHT10', lifecycle: 'Breakout', close: 102, pivot: 100, stop_ref: 95, risk_pct: 5.0 },
  ] },
  technical_alpha: { picks: [] },
  emerging_before_breakout: [],
};
const swing = {
  schema: 1,
  lastDate: '2026-12-28',
  signals: [{ sym: 'ONLYS', trigger: 300, stop: 285, target: 345, vol_need: 200000, rs63: 20 }],
  openTrades: [],
  forming: [{ sym: 'KDDL', trigger: 4895, stop: 4600, target: 5780, dist_pct: 2.4, vol_need: 125000, rs63: 32 }],
};

// Before live breakout, KDDL is watching both — not both entered
const snapBefore = EM.buildMonitorSnapshot(picks, swing, () => null);
assert.equal(snapBefore.bothEntered.length, 0);
assert.equal(snapBefore.bothWatching.length, 1);
assert.equal(snapBefore.bothWatching[0].symbol, 'KDDL');

const alertBothNone = EM.detectNewAlerts(snapBefore, [], { notifyScope: 'both' });
assert.equal(alertBothNone.emitted.length, 0);

// In 'all' mode, ONLYA + ONLYS trigger single-lab alerts
const alertAllFirst = EM.detectNewAlerts(snapBefore, [], { notifyScope: 'all' });
assert.equal(alertAllFirst.emitted.length, 2);
const alertAllSecond = EM.detectNewAlerts(snapBefore, alertAllFirst.nextLog, { notifyScope: 'all' });
assert.equal(alertAllSecond.emitted.length, 0, 'Duplicate alerts must be suppressed');

// Once fresh delayed live quote crosses 4895.5, BOTH labs enter KDDL!
const snapAfter = EM.buildMonitorSnapshot(picks, swing, sym => (sym === 'KDDL' ? { price: 4910, changePct: 2.7, timestamp: new Date('2026-12-29T05:30:00Z') } : null));
assert.equal(snapAfter.bothEntered.length, 1);
assert.equal(snapAfter.bothEntered[0].symbol, 'KDDL');

const bothEmit = EM.detectNewAlerts(snapAfter, alertAllFirst.nextLog, { notifyScope: 'both' });
assert.equal(bothEmit.emitted.length, 1);
assert.equal(bothEmit.emitted[0].scope, 'BOTH');
assert.match(bothEmit.emitted[0].title, /BOTH LABS ENTERED: KDDL/);

// Repeat check suppresses duplicate BOTH alert
const bothEmitAgain = EM.detectNewAlerts(snapAfter, bothEmit.nextLog, { notifyScope: 'both' });
assert.equal(bothEmitAgain.emitted.length, 0);

// 4. Missing values stay null and format honestly
const missing = EM.classifyAlphaPick({ symbol: 'MISS', close: 100 }, '2026-12-28', null);
assert.equal(missing.pivot, null);
assert.equal(missing.stop, null);
assert.equal(missing.maxChasePx, null);
assert.equal(EM.fmtPx(null), '—');
assert.equal(EM.fmtVol(null), '—');

// 5. Real repo data smoke check
const fs = require('node:fs');
const path = require('node:path');
const realPicks = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/daily_picks.json'), 'utf8'));
const realSnap = EM.buildMonitorSnapshot(realPicks, { lastDate: '', signals: [], openTrades: [], forming: [] }, () => null);
assert.ok(realSnap.alphaItems.length >= 5, 'Should parse real daily_picks.json');
assert.ok(realSnap.alphaMap.get('KDDL')?.pivot > 0, 'KDDL pivot should be preserved');
assert.equal(realSnap.alphaMap.get('MOCAPITAL')?.status, 'READY', 'MOCAPITAL close<pivot must stay READY, not falsely entered');

// 6. ALPHA forward paper ledger & Lab Books (open + closed + rejected-lane block + BE trail + SMA20 + costs)
globalThis.BCLabCosts = require('./lab_costs.js');
globalThis.BCInstitutional = require('./institutional_engine.js');
const LB = require('./lab_brain.js');
const seedPicks = {
  schema: 2,
  session_date: '2026-12-18',
  high_confluence: { picks: [
    { symbol: 'AAA', primary_setup: 'VCP', lifecycle: 'Breakout', close: 100, pivot: 99, stop_ref: 92, risk_pct: 7 },
    { symbol: 'REJ', primary_setup: 'PULLBACK20', lifecycle: 'Breakout', close: 100, pivot: 99, stop_ref: 92, risk_pct: 7 },
  ] },
  technical_alpha: { picks: [] },
  emerging_before_breakout: [],
  selection_history: { recent: [{ date: '2026-12-18', bucket: 'confluence', symbol: 'BBB', entry_ref_close: 200, setup: 'TIGHT10' }] },
  recently_invalidated: [],
};
const s1 = EM.buildMonitorSnapshot(seedPicks, null, () => null);
const synced1 = EM.syncAlphaPaperLedger(seedPicks, s1.alphaItems, { open: [], pending: [], closed: [] }, () => null, () => null);
assert.equal(synced1.changed, true);
assert.equal(synced1.ledger.open.length, 0, 'Close-confirmed AAA must queue as PENDING_NEXT_OPEN, never fill at signal close');
assert.equal(synced1.ledger.pending.length, 1);
assert.equal(synced1.ledger.pending[0].symbol, 'AAA');
assert.equal(synced1.ledger.skipped.length, 1);
assert.equal(synced1.ledger.skipped[0].symbol, 'REJ');
assert.equal(synced1.ledger.watchlist.length, 1, 'selection_history snapshot BBB belongs in watchlist, not open');
assert.equal(synced1.ledger.watchlist[0].symbol, 'BBB');

// Promote pending AAA on next tradable session open (strictly > 2026-12-18)
const syncedFill = EM.syncAlphaPaperLedger(
  { ...seedPicks, session_date: '2026-12-21' },
  s1.alphaItems,
  synced1.ledger,
  () => null,
  sym => (sym === 'AAA' ? { date: '2026-12-21', open: 100, high: 102, low: 99, close: 101, volume: 50000 } : null)
);
assert.equal(syncedFill.ledger.pending.length, 0);
assert.equal(syncedFill.ledger.open.length, 1, 'AAA promotes to OPEN at verified next-session open');
assert.equal(syncedFill.ledger.open[0].entry, 100);
assert.equal(syncedFill.ledger.open[0].entryDate, '2026-12-21');

// Duplicate sync makes zero extra entries (even on a later session date)
const syncedDup = EM.syncAlphaPaperLedger({ ...seedPicks, session_date: '2026-12-22' }, s1.alphaItems, syncedFill.ledger, () => null, () => null);
assert.equal(syncedDup.ledger.open.length, 1, 'Must never double-open the same symbol across dates');
assert.equal(syncedDup.ledger.watchlist.length, 1);

// Legacy Recorded Confluence/Technical entries migrate cleanly out of open into watchlist
const legacyLedger = {
  open: [{ key: 'OLD|2026-12-29', symbol: 'OLD', setup: 'PULLBACK20', source: 'Recorded Confluence', entryDate: '2026-12-29', entry: 500, stop: 465 }],
  closed: [],
};
const migrated = EM.syncAlphaPaperLedger(seedPicks, [], legacyLedger, () => null, () => null);
assert.equal(migrated.changed, true);
assert.equal(migrated.ledger.open.length, 0, 'Legacy Recorded Confluence must migrate out of open');
assert.ok(migrated.ledger.watchlist.some(w => w.symbol === 'OLD'), 'Legacy entry preserved in watchlist');

// Failed breakout invalidation closes AAA and deducts costPct when specified
const nextPicks = {
  ...seedPicks,
  session_date: '2026-12-22',
  high_confluence: { picks: [] },
  recently_invalidated: [{ symbol: 'AAA', close: 90, reason: 'Closed below pivot' }],
};
const synced2 = EM.syncAlphaPaperLedger(nextPicks, [], syncedFill.ledger, () => null, sym => (sym === 'BBB' ? { close: 210, date: '2026-12-22' } : null), { costPct: 0.34 });
assert.equal(synced2.ledger.open.length, 0);
assert.equal(synced2.ledger.closed.length, 1);
assert.equal(synced2.ledger.closed[0].symbol, 'AAA');
assert.equal(synced2.ledger.closed[0].reason, 'Failed BO / Invalidated');
assert.equal(synced2.ledger.closed[0].grossPct, -10);
assert.equal(synced2.ledger.closed[0].netPct, -10.34);

// +1.5R breakeven stop trail, SMA20 trend exit (>=7 NSE sessions), and 20 NSE trading-session time exit
const trailOpen = { open: [{ key: 'TRL|2026-12-01', symbol: 'TRL', setup: 'DELIV_ACCUM', source: 'ALPHA EOD', entryDate: '2026-12-01', entry: 100, stop: 92, initStop: 92, peakPx: 100 }], closed: [] };
const armed = EM.syncAlphaPaperLedger({ session_date: '2026-12-04' }, [], trailOpen, () => null, () => ({ close: 113, date: '2026-12-04' }), { costPct: 0.34 });
assert.equal(armed.ledger.open[0].beArmed, true, 'Hitting +1.5R (112) must arm breakeven stop');
assert.equal(armed.ledger.open[0].stop, 100.4);
const beExit = EM.syncAlphaPaperLedger({ session_date: '2026-12-09' }, [], armed.ledger, () => null, () => ({ close: 100.1, date: '2026-12-09' }), { costPct: 0.34 });
assert.equal(beExit.ledger.open.length, 0);
assert.match(beExit.ledger.closed[0].reason, /BE Trail/);

const smaOpen = { open: [{ key: 'SMA|2026-12-01', symbol: 'SMA', setup: 'VCP', source: 'ALPHA EOD', entryDate: '2026-12-01', entry: 100, stop: 92, initStop: 92, peakPx: 106 }], closed: [] };
const smaExit = EM.syncAlphaPaperLedger({ session_date: '2026-12-10' }, [], smaOpen, () => null, () => ({ close: 103, sma20: 105, date: '2026-12-10' }), { costPct: 0.34 });
assert.equal(smaExit.ledger.open.length, 0);
assert.equal(smaExit.ledger.closed[0].reason, 'SMA20 Trend Exit');

assert.equal(EM.nseTradingDaysBetween('2026-12-01', '2026-12-30'), 20, 'Dec 1 -> Dec 30 2026 excludes weekends + Dec 25 holiday = 20 NSE sessions');
const timeOpen = { open: [{ key: 'TIME|2026-12-01', symbol: 'TIME', setup: 'VCP', source: 'ALPHA EOD', entryDate: '2026-12-01', entry: 100, stop: 92, initStop: 92, peakPx: 105 }], closed: [] };
const timeExit = EM.syncAlphaPaperLedger({ session_date: '2026-12-30' }, [], timeOpen, () => null, () => ({ close: 104, date: '2026-12-30' }), { costPct: 0.34 });
assert.equal(timeExit.ledger.open.length, 0);
assert.equal(timeExit.ledger.closed[0].reason, '20D Time Exit');

// Exact paise reconciliation via BCLabCosts when qty > 0 and no explicit costPct override
const paiseOpen = { open: [{ key: 'PAISE|2026-12-01', symbol: 'PAISE', setup: 'VCP', source: 'ALPHA EOD', entryDate: '2026-12-01', entry: 100, stop: 95, initStop: 95, qty: 100, turnCr: 50, peakPx: 105 }], closed: [] };
const paiseClose = EM.syncAlphaPaperLedger({ session_date: '2026-12-30' }, [], paiseOpen, () => null, () => ({ close: 110, date: '2026-12-30' }));
const expectedRt = globalThis.BCLabCosts.roundTripSummary(100, 110, 100, 5e8, 95);
assert.equal(paiseClose.ledger.closed[0].estCharges, expectedRt.totalFees);
assert.equal(paiseClose.ledger.closed[0].netPnlRs, expectedRt.netPnl);

// Event log determinism & missed-session replay
let evLog = [];
const ev1 = EM.appendEvent(evLog, { type: 'SIGNAL_PENDING', lab: 'ALPHA', symbol: 'REP', sessionDate: '2026-12-18', strategy: 'VCP', modelVersion: 'v2.4', state: 'PENDING_NEXT_OPEN', payload: { originalPivot: 100, initialStop: 94, qty: 50 } });
evLog = ev1.events;
assert.equal(ev1.appended, true);
assert.equal(EM.appendEvent(evLog, { type: 'SIGNAL_PENDING', lab: 'ALPHA', symbol: 'REP', sessionDate: '2026-12-18', strategy: 'VCP', modelVersion: 'v2.4', state: 'PENDING_NEXT_OPEN' }).appended, false, 'duplicate event ID must be ignored');
const rep1 = EM.replayMissedSessions(evLog, { REP: [['2026-12-18', 99, 101, 98, 100.5, 50000], ['2026-12-21', 101, 104, 100, 103, 50000]] });
assert.equal(rep1.newEvents.length, 1);
assert.equal(rep1.newEvents[0].type, 'FILL');
assert.equal(rep1.newEvents[0].sessionDate, '2026-12-21');
assert.equal(rep1.newEvents[0].payload.fillPx, 101);
const rep2 = EM.replayMissedSessions(rep1.events, { REP: [['2026-12-21', 101, 104, 100, 103, 50000]] });
assert.equal(rep2.newEvents.length, 0, 'replaying missed sessions twice produces zero duplicates');

const books = EM.buildLabBooks(
  nextPicks,
  {
    lastDate: '2026-12-22',
    costPct: 0.34,
    signals: [{ sym: 'NEWVCP', trigger: 500, stop: 470, target: 590, risk_pct: 6 }],
    openTrades: [
      { sym: 'OPENVCP', stratName: 'VCP', d_in: '2026-12-10', entry: 300, stop: 285, target: 345, days: 8, net: 4.5, R: 0.9 },
      { sym: 'DUAL', stratName: 'VCP', d_in: '2026-12-12', entry: 200, stop: 190, target: 230, days: 6, net: 2.0, R: 0.4 },
    ],
    closedTrades: [{ sym: 'CLSVCP', stratName: 'VCP', d_in: '2026-11-01', d_out: '2026-11-20', entry: 100, exitPx: 115, stop: 95, target: 115, days: 14, reason: '3R Target', net: 14.66, R: 2.93 }],
  },
  { ...synced2.ledger, open: [{ key: 'DUAL|2026-12-12', symbol: 'DUAL', setup: 'TIGHT10', source: 'Next-Open Fill', entryDate: '2026-12-12', entry: 200, stop: 188, positionVal: 50000 }] },
  () => null,
  sym => (sym === 'BBB' ? { close: 210, date: '2026-12-22' } : null)
);
assert.equal(books.alpha.open.length, 1);
assert.equal(books.alpha.watchlist.length, 1);
assert.equal(books.alpha.watchlist[0].netPct, 5);
assert.equal(books.alpha.closed.length, 1);
assert.equal(books.alpha.stats.winPct, 0);
assert.equal(books.swing.pendingOrders.length, 1, 'NEWVCP signal belongs in pendingOrders, not filled open');
assert.equal(books.swing.open.length, 2, 'Swing filled open contains OPENVCP + DUAL');
assert.equal(books.swing.closed.length, 1);
assert.equal(books.swing.stats.winPct, 100);
assert.equal(books.swing.stats.avgNetPct, 14.66);
// Combined book deduplicates DUAL into ONE position with both reasons & explicit exitOwner
const dualPos = books.combined.open.find(x => x.symbol === 'DUAL');
assert.equal(books.combined.open.filter(x => x.symbol === 'DUAL').length, 1, 'DUAL must appear once in combined book');
assert.deepEqual(dualPos.labs, ['ALPHA', 'SWING']);
assert.equal(dualPos.exitOwner, 'SWING');
assert.equal(dualPos.reasons.length, 2);

// 7. Repro fixture 0eb7291 (2026-12-29): 25% cap (never 50%), DIVISLAB blocked -> NEVER in nextOpen!
const repro = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/repro_0eb7291_2026-12-29.json'), 'utf8'));
const wRepro = LB.computeMarketWeather({ picks: repro.daily_picks });
const reproCtx = {
  loaded: true,
  weather: wRepro,
  dealsAgg: LB.getDealsAgg([{ date: '2026-12-28', symbol: 'DIVISLAB', investor: 'Seller', side: 'sell', quantity: 10000, price: 13000, valueCr: 13, exchange: 'NSE', dealType: 'Block' }], 30, '2026-12-29'),
  events: [],
};
const qRepro = EM.buildPreTradeQueues(repro.daily_picks, null, () => null, { brainCtx: reproCtx, alphaOpenCount: 0 });
assert.equal(qRepro.alpha.regimeCapPct, 25, 'Repro must resolve 25% cap, never hardcoded 50%');
assert.equal(qRepro.alpha.maxExposureRs, 250000);
assert.equal(qRepro.alpha.maxRiskPerTradeRs, 3500);
assert.ok(!qRepro.alpha.nextOpen.some(x => x.symbol === 'DIVISLAB'), 'Blocked DIVISLAB must NEVER appear in nextOpen');
assert.ok(qRepro.alpha.blocked.some(x => x.symbol === 'DIVISLAB' && x.state === 'BLOCKED'), 'DIVISLAB must sit in blocked with single canonical state');

// 7b. Before-Trade Next-Session queues (ALPHA + Swing)
const queues = EM.buildPreTradeQueues(
  realPicks,
  {
    lastDate: '2026-12-28',
    mktUpNow: false,
    mktUpKnown: true,
    simOpenCount: 3,
    simOpenSyms: ['H1', 'H2', 'H3'],
    allOpenSyms: ['H1', 'H2', 'H3', 'ETERNAL'],
    openTrades: [{ sym: 'H1' }],
    signals: [{ sym: 'VCPNOW', trigger: 250, stop: 235, target: 295, risk_pct: 6, vol_need: 320000, from_high: -1.5, atr_pct: 2.8, rs63: 28, sector: 'Pharma' }],
    forming: [
      { sym: 'ETERNAL', trigger: 414.05, stop: 391.68, target: 481.16, dist_pct: 0.4, vol_need: 32100000, from_high: -0.4, atr_pct: 2.3, rs63: 20.8 },
      { sym: 'KDDL', trigger: 4895, stop: 4600, target: 5780, dist_pct: 2.4, vol_need: 125000, from_high: -4.2, atr_pct: 3.1, rs63: 32, sector: 'Consumer' },
      { sym: 'FARVCP', trigger: 900, stop: 820, target: 1140, dist_pct: 6.8, vol_need: 80000, from_high: -7.1, atr_pct: 3.9, rs63: 18 },
    ],
  },
  sym => (sym === 'KDDL' ? { price: 4790, changePct: 1.2, timestamp: new Date('2026-12-29T09:15:00Z') } : null)
);
assert.ok(queues.alpha.onTrigger.some(x => x.symbol === 'MOCAPITAL' && x.rawStatus === 'READY'), 'Unconfirmed MOCAPITAL sits in onTrigger READY');
assert.ok(queues.alpha.onTrigger.length >= 2, 'ALPHA onTrigger should list unblocked pre-breakout/watch candidates');
const kddlRow = queues.alpha.onTrigger.find(x => x.symbol === 'KDDL') || queues.alpha.blocked.find(x => x.symbol === 'KDDL');
assert.ok(kddlRow?.inOtherLab, 'KDDL should flag overlap in Swing Lab');
assert.ok(kddlRow?.reasons.length >= 2, 'KDDL should explain why');
const sansRow = queues.alpha.blocked.find(x => x.symbol === 'SANSERA') || queues.alpha.onTrigger.find(x => x.symbol === 'SANSERA');
assert.ok(sansRow?.cautions.some(c => /Research-only/i.test(c)), 'EARLY_LEADER must carry research-only caution');
assert.equal(queues.swing.mktUpNow, false);
assert.match(queues.swing.blockedReason, /below 200 DMA|OFF/i, 'Swing queue must explain below-200-DMA market filter block');
assert.equal(queues.swing.simOpenCount, 3);
assert.equal(queues.swing.maxSlots, 0, 'Market filter OFF (0% cap) sets dynamic maxSlots to 0, never hardcoded 10');
assert.equal(queues.swing.slotsFree, 0, 'Market filter OFF (0% cap) yields 0 available slots');
assert.equal(queues.swing.nextOpen.length, 0, 'Below-200-DMA market filter blocks VCPNOW from actionable nextOpen');
assert.ok(queues.swing.waitingCapacity.some(x => x.symbol === 'VCPNOW' && x.reasonCode === 'MARKET_FILTER_OFF'));
assert.ok(queues.swing.blocked.some(x => x.symbol === 'VCPNOW' && x.state === 'BLOCKED'));
const etRow = queues.swing.onTrigger.find(x => x.symbol === 'ETERNAL');
assert.equal(etRow?.alreadyOpen, false, 'Raw unfiltered allOpenSyms signal must NOT mark ETERNAL as an actual portfolio holding');
assert.equal(etRow?.rawSignalOpen, true, 'Raw unfiltered allOpenSyms signal should stay disclosed separately as rawSignalOpen');

const ptHtml = EM.renderPreTradePanel('SWING', queues.swing, { id: 'testPT' });
assert.match(ptHtml, /What Swing Lab Might Buy Next/);
assert.match(ptHtml, /Free slots: 0\/0/);
assert.match(ptHtml, /No eligible entries/);
assert.match(ptHtml, /Qualified — Waiting for Capacity/);
assert.match(ptHtml, /High-Quality Watchlist/);
assert.match(ptHtml, /Rejected — Stock-Level Risk/);
assert.match(ptHtml, /Existing Positions/);

// Legacy snapshot without simOpenCount must NOT fake 10/10 occupied
const legacyQ = EM.buildPreTradeQueues(null, { lastDate: '2026-12-28', mktUpNow: true, openTrades: Array.from({ length: 25 }, (_, i) => ({ sym: 'S' + i })), forming: [] }, () => null);
assert.equal(legacyQ.swing.slotsFree, null);
assert.equal(legacyQ.swing.blockedReason, '', 'Missing simOpenCount must not falsely block queue');

const stripHtml = EM.renderMonitorPanel({ id: 'testStrip' });
assert.match(stripHtml, /Cross-Lab Alerts/);
assert.match(stripHtml, /<details class="em-drawer">/);

console.log('Entry monitor unit tests passed.');
