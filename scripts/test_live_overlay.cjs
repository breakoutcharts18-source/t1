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
console.log('Delayed live overlay unit tests passed.');
