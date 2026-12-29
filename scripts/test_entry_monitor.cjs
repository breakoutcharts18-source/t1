'use strict';
const assert = require('node:assert/strict');
const EM = require('./entry_monitor.js');

// 1. ALPHA classification: EOD Breakout vs Ready vs Watch vs Live delayed trigger
const eodBreak = EM.classifyAlphaPick(
  { symbol: 'MOCAPITAL', primary_setup: 'TIGHT10', lifecycle: 'Breakout', close: 62.64, pivot: 63.08, stop_ref: 58.26, risk_pct: 7.5 },
  '2026-12-18',
  null
);
assert.equal(eodBreak.status, 'ENTERED_EOD');
assert.equal(eodBreak.entered, true);
assert.equal(eodBreak.freshEntry, true);
assert.ok(eodBreak.maxChasePx > 63.08 && eodBreak.maxChasePx < 65.5);
assert.match(eodBreak.entryRule, /next-day open/i);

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

// 2. Swing Lab classification: Signal / Open / Forming / Live trigger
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
assert.ok(realSnap.alphaEntered.some(x => x.symbol === 'MOCAPITAL'), 'MOCAPITAL Breakout should classify as entered');

// 6. ALPHA forward paper ledger & Lab Books (open + closed)
const seedPicks = {
  schema: 2,
  session_date: '2026-12-18',
  high_confluence: { picks: [{ symbol: 'AAA', primary_setup: 'VCP', lifecycle: 'Breakout', close: 100, pivot: 99, stop_ref: 92, risk_pct: 7 }] },
  technical_alpha: { picks: [] },
  emerging_before_breakout: [],
  selection_history: { recent: [{ date: '2026-12-18', bucket: 'confluence', symbol: 'BBB', entry_ref_close: 200, setup: 'TIGHT10' }] },
  recently_invalidated: [],
};
const s1 = EM.buildMonitorSnapshot(seedPicks, null, () => null);
const synced1 = EM.syncAlphaPaperLedger(seedPicks, s1.alphaItems, { open: [], closed: [] }, () => null, () => null);
assert.equal(synced1.changed, true);
assert.equal(synced1.ledger.open.length, 1, 'Should open AAA (Breakout) only');
assert.equal(synced1.ledger.open[0].symbol, 'AAA');
assert.equal(synced1.ledger.watchlist.length, 1, 'selection_history snapshot BBB belongs in watchlist, not open');
assert.equal(synced1.ledger.watchlist[0].symbol, 'BBB');

// Duplicate sync makes zero extra entries
const syncedDup = EM.syncAlphaPaperLedger(seedPicks, s1.alphaItems, synced1.ledger, () => null, () => null);
assert.equal(syncedDup.changed, false);
assert.equal(syncedDup.ledger.open.length, 1);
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

// Failed breakout invalidation closes AAA
const nextPicks = {
  ...seedPicks,
  session_date: '2026-12-21',
  high_confluence: { picks: [] },
  recently_invalidated: [{ symbol: 'AAA', close: 90, reason: 'Closed below pivot' }],
};
const synced2 = EM.syncAlphaPaperLedger(nextPicks, [], synced1.ledger, () => null, sym => (sym === 'BBB' ? { close: 210, date: '2026-12-21' } : null));
assert.equal(synced2.ledger.open.length, 0);
assert.equal(synced2.ledger.closed.length, 1);
assert.equal(synced2.ledger.closed[0].symbol, 'AAA');
assert.equal(synced2.ledger.closed[0].reason, 'Failed BO / Invalidated');
assert.equal(synced2.ledger.closed[0].netPct, -10);

const books = EM.buildLabBooks(
  nextPicks,
  {
    lastDate: '2026-12-21',
    costPct: 0.34,
    signals: [{ sym: 'NEWVCP', trigger: 500, stop: 470, target: 590, risk_pct: 6 }],
    openTrades: [{ sym: 'OPENVCP', stratName: 'VCP', d_in: '2026-12-10', entry: 300, stop: 285, target: 345, days: 8, net: 4.5, R: 0.9 }],
    closedTrades: [{ sym: 'CLSVCP', stratName: 'VCP', d_in: '2026-11-01', d_out: '2026-11-20', entry: 100, exitPx: 115, stop: 95, target: 115, days: 14, reason: '3R Target', net: 14.66, R: 2.93 }],
  },
  synced2.ledger,
  () => null,
  sym => (sym === 'BBB' ? { close: 210, date: '2026-12-21' } : null)
);
assert.equal(books.alpha.open.length, 0);
assert.equal(books.alpha.watchlist.length, 1);
assert.equal(books.alpha.watchlist[0].netPct, 5);
assert.equal(books.alpha.closed.length, 1);
assert.equal(books.alpha.stats.winPct, 0);
assert.equal(books.swing.open.length, 2, 'Should include pending NEW signal + active open trade');
assert.equal(books.swing.closed.length, 1);
assert.equal(books.swing.stats.winPct, 100);
assert.equal(books.swing.stats.avgNetPct, 14.66);

// 7. Before-Trade Next-Session queues (ALPHA + Swing)
const queues = EM.buildPreTradeQueues(
  realPicks,
  {
    lastDate: '2026-12-28',
    mktUpNow: false,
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
assert.ok(queues.alpha.nextOpen.some(x => x.symbol === 'MOCAPITAL'), 'ALPHA nextOpen should list MOCAPITAL Breakout');
assert.ok(queues.alpha.onTrigger.length >= 4, 'ALPHA onTrigger should list pre-breakout/watch candidates');
assert.ok(queues.alpha.onTrigger.find(x => x.symbol === 'KDDL')?.inOtherLab, 'KDDL should flag overlap in Swing Lab');
assert.ok(queues.alpha.onTrigger.find(x => x.symbol === 'KDDL')?.reasons.length >= 2, 'KDDL should explain why');
assert.ok(queues.alpha.onTrigger.find(x => x.symbol === 'SANSERA')?.cautions.some(c => /Research-only/i.test(c)), 'EARLY_LEADER must carry research-only caution');
assert.equal(queues.swing.mktUpNow, false);
assert.match(queues.swing.blockedReason, /CASH/i, 'Swing queue must explain CASH market filter block');
assert.equal(queues.swing.simOpenCount, 3);
assert.equal(queues.swing.slotsFree, 7, 'Must use real 10-slot simulator open count, not raw openTrades length');
assert.equal(queues.swing.nextOpen[0].symbol, 'VCPNOW');
assert.equal(queues.swing.onTrigger[0].symbol, 'KDDL', 'Fresh triggerable candidate must sort ahead of already-open stock');
assert.match(queues.swing.onTrigger[0].condition, /1\.25 L/, 'Should show formatted volume needed');
const etRow = queues.swing.onTrigger.find(x => x.symbol === 'ETERNAL');
assert.equal(etRow?.alreadyOpen, true, 'ETERNAL in allOpenSyms must be marked alreadyOpen');
assert.equal(etRow?.action, 'Already Open');

const ptHtml = EM.renderPreTradePanel('SWING', queues.swing, { id: 'testPT' });
assert.match(ptHtml, /What Swing Lab Might Buy Next/);
assert.match(ptHtml, /Free sim slots: 7\/10/);
assert.match(ptHtml, /IST/, 'Live quote must show IST timestamp');
assert.match(ptHtml, /Already Open/);

// Legacy snapshot without simOpenCount must NOT fake 10/10 occupied
const legacyQ = EM.buildPreTradeQueues(null, { lastDate: '2026-12-28', mktUpNow: true, openTrades: Array.from({ length: 25 }, (_, i) => ({ sym: 'S' + i })), forming: [] }, () => null);
assert.equal(legacyQ.swing.slotsFree, null);
assert.equal(legacyQ.swing.blockedReason, '', 'Missing simOpenCount must not falsely block queue');

const stripHtml = EM.renderMonitorPanel({ id: 'testStrip' });
assert.match(stripHtml, /Cross-Lab Alerts/);
assert.match(stripHtml, /<details class="em-drawer">/);

console.log('Entry monitor unit tests passed.');
