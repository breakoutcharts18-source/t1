'use strict';
const assert = require('node:assert/strict');
const BCLive = require('./live_overlay.js');

assert.equal(BCLive.isNseCashOpen(Date.UTC(2026, 11, 21, 4, 0)), true, 'Mon 09:30 IST should be open');
assert.equal(BCLive.isNseCashOpen(Date.UTC(2026, 11, 21, 10, 5)), false, 'Mon 15:35 IST should be closed');
assert.equal(BCLive.isNseCashOpen(Date.UTC(2026, 11, 20, 5, 0)), false, 'Sun 10:30 IST should be closed');

assert.equal(BCLive._isValidSnapshot({ schema: 't1-live-quotes-v1', indices: {}, quotes: {} }), true);
assert.equal(BCLive._isValidSnapshot({ schema: 'bad', indices: {}, quotes: {} }), false);

const q = BCLive._decodeRecord('RELIANCE', [1228.8, 1235.0, -0.5, 1235.6, 1223.0, 9095754, 1798106887], false);
assert.equal(q.symbol, 'RELIANCE');
assert.equal(q.price, 1228.8);
assert.equal(q.changePct, -0.5);
assert.equal(q.volume, 9095754);
assert.ok(q.timestamp instanceof Date);

const idx = BCLive._decodeRecord('^NSEI', [25280.4, 25300.0, null, 25350, 25210, 0, 1798106887, 'NIFTY 50'], true);
assert.equal(idx.label, 'NIFTY 50');
assert.ok(Math.abs(idx.changePct - ((25280.4 / 25300.0 - 1) * 100)) < 1e-6);

assert.equal(BCLive._decodeRecord('BAD', [0, 100, 0], false), null);
assert.equal(typeof BCLive.getRegimeContext, 'function');
assert.equal(BCLive._fmtNum(''), '—', 'empty string must not coerce to 0');
assert.equal(BCLive._fmtSignedPct(''), '—', 'empty string pct must not coerce to 0.00%');
assert.equal(BCLive._fmtSignedPct(null), '—');
const merged = BCLive._mergeRecordsByTimestamp(
  { RELIANCE: [1230, 1235, -0.4, 1236, 1223, 100, 2000], TCS: [2475, 2500, -1, 2509, 2470, 50, 1000] },
  { RELIANCE: [1220, 1235, -1.2, 1236, 1218, 90, 1500], TCS: [2480, 2500, -0.8, 2509, 2470, 60, 1200], INFY: [1500, 1490, 0.67, 1510, 1488, 10, 1200] },
);
assert.equal(merged.RELIANCE[0], 1230, 'older quote must not overwrite newer quote');
assert.equal(merged.TCS[0], 2480, 'newer quote must update older quote');
assert.equal(merged.INFY[0], 1500, 'new symbol must be added');

// Task 02 fake-clock checks: future quote, unchanged response, stale ticker collapse, stale VIX & disabled overlay
const nowMs = Date.UTC(2026, 11, 29, 5, 0, 0); // 10:30 IST Tuesday
const staleSec = Math.floor((nowMs - 40 * 60 * 1000) / 1000);
const futureSec = Math.floor((nowMs + 15 * 60 * 1000) / 1000);
const futMerged = BCLive._mergeRecordsByTimestamp({}, { FUT: [999, 100, 1, 999, 999, 1, futureSec] }, nowMs);
assert.equal(futMerged.FUT, undefined, 'future quote timestamp must be rejected');

BCLive._mergePatch({
  schema: 't1-live-quotes-v1',
  source: 'yahoo-spark',
  fetchedAt: new Date(nowMs - 30 * 60 * 1000).toISOString(),
  indices: {
    '^NSEI': [25000, 24900, 0.4, 25050, 24890, 0, staleSec, 'NIFTY 50'],
    '^NSEBANK': [52000, 51900, 0.2, 52100, 51800, 0, staleSec, 'BANK NIFTY'],
  },
  quotes: { TCS: [3500, 3490, 0.3, 3510, 3480, 100, staleSec] },
  regimeContext: {
    fetchedAt: new Date(nowMs - 48 * 3600 * 1000).toISOString(),
    indiaVix: { asOf: '2026-12-20', last: 28.5, band: 'Stress' },
    nifty500: { asOf: '2026-12-20', last: 22000 },
  },
}, nowMs);
const staleCtx = BCLive.getRegimeContext(nowMs);
assert.equal(staleCtx.vixFresh, false, 'old VIX must not report fresh');
assert.equal(staleCtx.indiaVix, null, 'stale VIX must be withheld from live caution checks');

// Unchanged response must not advance fetchedAt
const fetchedBefore = BCLive.getFeedStatus().fetchedAt;
BCLive._mergePatch({
  schema: 't1-live-quotes-v1',
  source: 'yahoo-spark',
  fetchedAt: new Date(nowMs).toISOString(),
  indices: { '^NSEI': [25000, 24900, 0.4, 25050, 24890, 0, staleSec, 'NIFTY 50'] },
  quotes: { TCS: [3500, 3490, 0.3, 3510, 3480, 100, staleSec] },
}, nowMs);
assert.equal(BCLive.getFeedStatus().fetchedAt, fetchedBefore, 'unchanged quote response must not bump fetchedAt');
assert.equal(BCLive.getFeedStatus().outcome, 'no_newer_rows');

// Stale ticker strip collapses to a single warning banner
const stripHtml = BCLive.renderIndicesHtml(nowMs);
assert.ok(stripHtml.includes('bc-live-stale-warn') && /STALE|CLOSED/.test(stripHtml), 'stale strip must collapse to one warning banner');
assert.equal((stripHtml.match(/bc-live-idx-item/g) || []).length, 0, 'stale strip must not render individual stale index pills');

// Recovery with newer observation updates outcome and timestamp
BCLive._mergePatch({
  schema: 't1-live-quotes-v1',
  source: 'yahoo-spark',
  fetchedAt: new Date(nowMs).toISOString(),
  indices: { '^NSEI': [25050, 24900, 0.6, 25060, 24890, 0, Math.floor((nowMs - 60000) / 1000), 'NIFTY 50'] },
  quotes: {},
}, nowMs);
assert.equal(BCLive.getFeedStatus().outcome, 'published');

// Disabled overlay produces empty strip
BCLive.setConfig({ enabled: false });
assert.equal(BCLive.renderIndicesHtml(nowMs), '');
BCLive.setConfig({ enabled: true });

console.log('Delayed live overlay unit tests passed.');
