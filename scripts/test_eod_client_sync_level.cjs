'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('scripts/eod_client.js', 'utf8');
const apply = fs.readFileSync('scripts/apply_eod.py', 'utf8');
assert.ok(source.includes("wrap.id='syncControl'"), 'Sync control must have a dedicated wrapper');
assert.ok(source.includes("level.id='syncLevel'"), 'Sync-level disclosure must appear below the button');
assert.ok(source.includes('window.__t1HasCachedServerEod=()=>!!stored()'), 'Startup must detect an existing validated server snapshot');
assert.ok(source.includes('setTimeout(start,0)'), 'Server snapshot activation must not add a fixed one-second delay');
assert.ok(source.includes("attemptKey='breakouts-server-radar-next-auto-v1'"), 'EOD auto-refresh schedule must persist across page reloads');
assert.ok(source.includes("Date.now()>=nextAutoAt"), 'Auto-sync must respect the persisted next-refresh deadline');
assert.ok(source.includes("localStorage.setItem(attemptKey,String(nextAutoAt))"), 'Successful and failed attempts must persist a cooldown');
assert.ok(!source.includes('lastAttempt=0'), 'Reloads must not reset the auto-sync throttle');

assert.ok(apply.includes("if(Object.keys(actual).length&&!window.__t1HasCachedServerEod?.())setMode('actual')"), 'A cached server snapshot must prevent an expensive redundant local full-universe scan');
assert.ok(source.includes('syncLevelProgress'), 'Sync-level progress bar must be present');
assert.ok(source.includes("new CustomEvent('bc-sync-level'"), 'Actual sync stages must publish progress events for the mobile dock');
assert.ok(source.includes("setSyncLevel(1,'1 / 3 · Fetching'"), 'Fetch stage must be reported');
assert.ok(source.includes("setSyncLevel(2,'2 / 3 · Validating'"), 'Validation stage must be reported');
assert.ok(source.includes("setSyncLevel(3,'3 / 3 · Activating'"), 'Activation stage must be reported');
assert.ok(source.includes('Chart histories load individually when opened'), 'Must disclose chart-history lazy loading');
assert.ok(source.includes('Fundamentals, events, deals and FII/DII refresh on their own schedules'),
  'Sync panel must disclose the EOD-only scope');
assert.ok(source.includes('Previously validated data is retained'), 'Failure must disclose retained validated data');
assert.ok(source.includes("status('Server EOD switch cancelled"), 'Cancelled confirmation must update the status text');
assert.ok(source.includes("setSyncLevel(0,'Cancelled'"), 'Cancelled confirmation must leave a terminal progress state');
assert.ok(source.includes("status('Local import retained"), 'Automatic local-history preservation must update the status text');
assert.ok(source.includes("setSyncLevel(0,'Not switched'"), 'Automatic sync that preserves local history must leave a terminal progress state');
console.log('EOD sync progress UI checks passed.');
