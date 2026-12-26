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
console.log('Delayed live overlay unit tests passed.');
