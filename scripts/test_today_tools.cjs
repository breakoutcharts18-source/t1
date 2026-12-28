'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'scripts', 'today_desk.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'scripts', 'upgrade.css'), 'utf8');

const win = {
  BC: {
    register() {},
    esc: s => String(s ?? ''),
    addToWatchlist: () => true,
    toast() {},
  },
  addEventListener() {},
  dispatchEvent() {},
};
vm.runInNewContext(src, {
  window: win,
  document: { getElementById: () => null, createElement: () => ({}) },
  localStorage: { length: 0, key: () => null, getItem: () => null, setItem() {} },
  fetch: async () => ({ ok: false, status: 404 }),
  CustomEvent: class CustomEvent {},
  console,
});

const tools = win.__t1TodayTools;
assert.ok(tools && typeof tools.parseWatchlistInput === 'function', 'missing parseWatchlistInput');
assert.equal(typeof tools.isBackupKey, 'function', 'missing isBackupKey');

// Zerodha Kite CSV
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Instrument,Qty.,Avg. cost,LTP\n"INFY",10,1800,1950\n"RELIANCE-EQ",5,2400,2500\nTOTAL,,,')),
  ['INFY', 'RELIANCE']
);

// Upstox / generic CSV with suffixes & RE entitlement
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Trading Symbol,ISIN,Quantity\nTCS.NS,INE467B01029,4\nHDFCBANK-EQ,INE040A01034,8\nFOO-RE1,INE999,1')),
  ['TCS', 'HDFCBANK']
);

// Groww CSV (Stock Name with spaces ignored when Symbol column exists)
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('Stock Name,Symbol,Quantity\n"Tata Consultancy Services",TCS,3\n"Infosys Ltd",INFY.BO,5')),
  ['TCS', 'INFY']
);

// Plain ticker paste
assert.deepEqual(
  Array.from(tools.parseWatchlistInput('nse:tcs, INFY.NS\nMANKIND-EQ  mankind  SYMBOL QTY 12345')),
  ['TCS', 'INFY', 'MANKIND']
);

// Backup key filter
assert.equal(tools.isBackupKey('breakouts-research-v1'), true);
assert.equal(tools.isBackupKey('bcl-log-scale-v1'), true);
assert.equal(tools.isBackupKey('t1-swing-board-v1'), true);
assert.equal(tools.isBackupKey('breakouts-server-radar-v1'), false);
assert.equal(tools.isBackupKey('breakouts-index-500'), false);
assert.equal(tools.isBackupKey('unrelated'), false);

// UI & layout markers (static-safe: zero /api/ calls)
assert.ok(src.includes('id="tdImportBtn"'), 'missing tdImportBtn');
assert.ok(src.includes('id="tdBackupBtn"'), 'missing tdBackupBtn');
assert.ok(src.includes('flex-wrap:nowrap;overflow-x:auto'), 'tablist should stay single-row');
assert.ok(!src.includes('/api/'), 'public today_desk.js must not hardcode /api/ routes');
assert.ok(css.includes('.bc-page { padding-bottom: 72px; }'), 'missing .bc-page bottom padding');
assert.ok(css.includes('.bc-panel-head .bc-tabs[role="tablist"]'), 'missing single-row tablist CSS');

console.log('test_today_tools.cjs: all assertions passed');
