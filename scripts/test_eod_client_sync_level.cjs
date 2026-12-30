'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('scripts/eod_client.js', 'utf8');
const hostSrc = fs.readFileSync('scripts/core/chart_host.js', 'utf8');
assert.ok(source.includes("wrap.id='syncControl'"), 'Sync control must have a dedicated wrapper');
assert.ok(source.includes("level.id='syncLevel'"), 'Sync-level disclosure must appear below the button');
assert.ok(source.includes('window.__t1HasCachedServerEod=()=>!!stored()'), 'Startup must detect an existing validated server snapshot');
assert.ok(source.includes('setTimeout(start,0)'), 'Server snapshot activation must not add a fixed one-second delay');
assert.ok(source.includes("attemptKey='breakouts-server-radar-next-auto-v1'"), 'EOD auto-refresh schedule must persist across page reloads');
assert.ok(source.includes("Date.now()>=nextAutoAt"), 'Auto-sync must respect the persisted next-refresh deadline');
assert.ok(source.includes("localStorage.setItem(attemptKey,String(nextAutoAt))"), 'Successful and failed attempts must persist a cooldown');
assert.ok(!source.includes('lastAttempt=0'), 'Reloads must not reset the auto-sync throttle');

assert.ok(hostSrc.includes("const hasCachedServerEod = !!window.__t1HasCachedServerEod?.();") && hostSrc.includes("if (Object.keys(actual).length && !hasCachedServerEod) setMode('actual');"), 'A cached server snapshot must prevent an expensive redundant local full-universe scan');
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

// Exercise the full client with the production session calendar and an in-memory browser.
function client(time, cached, local = {}) {
  let now = Date.parse(time), timer, start, calls = 0;
  const nodes = {}, values = new Map(), cacheKey = 'breakouts-server-radar-v1';
  const node = () => ({style:{}, dataset:{}, setAttribute(){}, append(){}, before(){}});
  const $ = id => nodes[id] ||= node();
  if (cached) values.set(cacheKey, JSON.stringify(cached));
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now(){ return now; }
  }
  const browser = {
    Date: Clock, AbortSignal, CustomEvent: class {}, Event: class {},
    document: {createElement(){const el=node(); Object.defineProperty(el,'id',{set(id){nodes[id]=el;}});return el;},
      querySelector:()=>null, addEventListener(){}},
    window: {dispatchEvent(){},addEventListener(){}}, $,
    localStorage: {getItem:key=>values.get(key), setItem:(key,v)=>values.set(key,v)},
    setTimeout: f => { start=f; }, setInterval: (f,ms) => {timer={f,ms};},
    actual:local, metadata:{}, mode:'demo', remoteSnapshot:null, storageReady:true, last:a=>a.at(-1),
    confirm:()=>false, notice(t){browser.message=t;},
    scan(){browser.message='';}, setMode(m){browser.mode=m;browser.scan();},
    eodDateError:d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&d<=new Clock().toISOString().slice(0,10)?'':'invalid date',
    async fetch(url){calls++;return {ok:true,text:async()=>JSON.stringify(browser.reply)};},
  };
  vm.createContext(browser);
  vm.runInContext(fs.readFileSync('scripts/swing_engine.js','utf8')+'\nfunction eodFreshness(d){return eodDateError(d)||Swing.fresh(d)}',browser);
  vm.runInContext(source, browser);
  return {browser, $, stored:()=>JSON.parse(values.get(cacheKey)||'null'), calls:()=>calls,
    start:async j=>{browser.reply=j;start();await new Promise(setImmediate);},
    manual:async j=>{browser.reply=j;await $('syncEod').onclick();},
    advance:async (minutes,j)=>{browser.reply=j;assert.ok(timer.ms<=300000);now+=minutes*60000;timer.f();await new Promise(setImmediate);}};
}

function dated(day, rev) {
  const j=base();
  j.latest=j.provenance.latest_session=day;
  j.version=rev.repeat(24);
  j.metrics.forEach(row=>{row.date=day;});
  return j;
}
async function publicationChecks(){
  const after='2026-12-28T10:30:00Z', prev=base(), fresh=dated('2026-12-28','b');
  const before=client('2026-12-28T10:29:59Z');
  await before.manual(prev);
  assert.equal(before.$('syncLevel').dataset.kind,'ok');
  await before.advance(1,prev);
  assert.equal(before.$('syncLevel').dataset.kind,'warning','Open tabs must roll over at 16:00 IST');
  const a=client(after);
  await a.start(prev);
  await a.manual(prev);

  assert.equal(a.browser.mode,'actual','Delayed close must not strand a new visitor in sample mode');
  assert.equal(a.stored().latest,prev.latest);
  assert.ok(a.browser.eodFreshness(prev.latest),'The old session must stay stale for signal checks');
  assert.equal(a.$('syncInfo').dataset.kind,'warning');
  assert.equal(a.$('syncLevel').dataset.kind,'warning');
  assert.match(a.browser.message,/2026-12-28.*2026-12-24/);
  assert.doesNotMatch(a.browser.message,/failed/i);
  const attempts=a.calls();
  await a.advance(4,fresh);
  assert.equal(a.calls(),attempts,'Respect retry cooldown');
  await a.advance(1,fresh);
  assert.equal(a.browser.remoteSnapshot.latest,fresh.latest,'Accept the published close on retry');
  assert.equal(a.stored().latest,fresh.latest);
  assert.equal(a.$('syncLevel').dataset.kind,'ok');
  assert.equal(a.browser.message,'');
  await a.manual(prev);
  assert.equal(a.$('syncLevel').dataset.kind,'error');
  assert.equal(a.stored().latest,fresh.latest,'Never roll prices backward');
  const delayed=client(after,dated('2026-12-23','c'));
  await delayed.start(prev);
  assert.equal(delayed.stored().latest,prev.latest,'Historical charts can advance to the prior valid trading session');
  const cached=client(after,prev);
  await cached.start(prev);
  assert.equal(cached.$('syncLevel').dataset.kind,'warning');
  const bad=base(); bad.count=1;bad.metrics.pop();
  await cached.manual(bad);
  assert.match(cached.browser.message,/coverage drop/);
  assert.equal(cached.stored().count,prev.count);
  const future=client('2026-12-28T10:28:00Z');
  await future.manual(fresh);
  assert.equal(future.stored(),null,'Do not accept today before the cutoff');
  for (const invalid of [dated('2026-12-23','c'), dated('2026-12-25','d'), dated('2026-12-29','e'),badSource]) {
    const c=client(after);
    await c.manual(invalid);
    assert.equal(c.$('syncLevel').dataset.kind,'error');
    assert.equal(c.stored(),null);
  }
  const local=client(after,null,{ABC:[['2026-12-24',1,2,1,2,5]]});
  await local.start(prev);
  assert.equal(local.browser.remoteSnapshot,null);
  await local.manual(prev);
  assert.equal(local.browser.remoteSnapshot,null,'Preserve local history when switch is declined');
  // Task 03: duplicate symbol rejection, truncated response, same-day version correction, failed retry recovery
  const dup = base();
  dup.metrics.push({ ...dup.metrics[0] });
  dup.count = dup.metrics.length;
  assert.throws(() => ctx.validate(dup), /Invalid radar row/);

  const corr1 = dated('2026-12-28', 'f');
  const corr2 = dated('2026-12-28', 'e');
  corr2.metrics[0].close = 1265;
  const revClient = client(after);
  await revClient.manual(corr1);
  assert.equal(revClient.stored().version, corr1.version);
  revClient.browser.fetch = async () => ({ ok: true, text: async () => '{"schema":1,"trunc' });
  await revClient.manual(corr2);
  assert.equal(revClient.$('syncLevel').dataset.kind, 'error');
  assert.equal(revClient.stored().version, corr1.version, 'truncated response must retain last verified close');
  revClient.browser.fetch = async () => ({ ok: true, text: async () => JSON.stringify(corr2) });
  await revClient.manual(corr2);
  assert.equal(revClient.stored().version, corr2.version, 'same-day versioned correction must apply cleanly on recovery');
  assert.equal(revClient.browser.remoteSnapshot.metrics[0].close, 1265);

  console.log('Delayed EOD, automatic recovery, coverage, provenance and rollback checks passed.');
}
publicationChecks().catch(err=>{console.error(err);process.exitCode=1;});
