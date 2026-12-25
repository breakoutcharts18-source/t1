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
const buildSrc = fs.readFileSync('scripts/build_eod.mjs', 'utf8');
assert.ok(buildSrc.includes("latest_source:provenance.official_refresh?'NSE official archive':'GitHub-published EOD mirror'"), 'Producer latest_source must match official_refresh');
assert.ok(buildSrc.includes("n:rows.length,name:'',industry:''"), 'Excluded radar rows must emit empty name and industry strings');
assert.ok(source.includes('finally{busy=false;manualSync=false;level.open=false;'), 'Sync details popover must close automatically once sync completes');

const vm = require('node:vm');
const vStart = source.indexOf('function validate(j){');
const vEnd = source.indexOf('\nconst stored=', vStart);
assert.ok(vStart >= 0 && vEnd > vStart, 'validate() anchor missing');
const ctx = {
  Date,
  eodDateError: d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? '' : 'Invalid date',
};
vm.runInNewContext(source.slice(vStart, vEnd) + '\nglobalThis.validate=validate;', ctx);
const base = () => ({
  schema: 1,
  version: 'a'.repeat(24),
  source: 'SandeepMandhan/ekdost-nse-data published GitHub mirror',
  adjusted: true,
  latest: '2026-12-24',
  generatedAt: '2026-12-25T10:00:00.000Z',
  provenance: {
    latest_session: '2026-12-24',
    latest_source: 'GitHub-published EOD mirror',
    official_refresh: false,
    official_url: null,
    history_source: 'mirror',
    history_sessions: 280,
    symbols_with_274_sessions: 1200,
  },
  count: 2,
  metrics: [
    { symbol: 'RELIANCE', date: '2026-12-24', close: 1250, n: 280, name: 'Reliance', industry: 'Energy' },
    { symbol: 'SPLITCO', date: '2026-12-24', close: 500, n: 280, excluded: true },
  ],
});
assert.doesNotThrow(() => ctx.validate(base()), 'GitHub-published EOD mirror + excluded row without name/industry must validate');
const legacy = base(); legacy.provenance.latest_source = 'Public NSE-report mirror fallback';
assert.doesNotThrow(() => ctx.validate(legacy), 'Legacy fallback label must stay accepted');
const official = base(); official.provenance.official_refresh = true; official.provenance.latest_source = 'NSE official archive';
assert.doesNotThrow(() => ctx.validate(official), 'Official NSE archive label must validate');
const badSource = base(); badSource.provenance.latest_source = 'Unknown source';
assert.throws(() => ctx.validate(badSource), /Invalid source provenance/);
const badOfficial = base(); badOfficial.provenance.official_refresh = true; badOfficial.provenance.latest_source = 'GitHub-published EOD mirror';
assert.throws(() => ctx.validate(badOfficial), /Invalid source provenance/);
const badRow = base(); delete badRow.metrics[0].name;
assert.throws(() => ctx.validate(badRow), /Invalid radar row/);
console.log('EOD sync progress UI and provenance contract checks passed.');
