'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const kit=require('./daily.js'),Swing=require('./swing_engine.js');
const d='2026-12-11',target='2026-12-16';
assert.deepEqual(kit.days(d,target,Swing.session),['2026-12-14','2026-12-15','2026-12-16']);
const dayBars=day=>Array.from({length:1100},(_,i)=>({symbol:'SIM'+i,series:'EQ',date:day,open:100,high:110,low:92,close:100,volume:2200000,prev_close:100}));
const header='SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY';
const file=day=>[header,...dayBars(day).map(x=>[x.symbol,'EQ',day.slice(8)+'-Dec-2026',100,100,110,92,99,100,104,2200000].join(', '))].join('\n');
assert.equal(kit.parse(kit.csv(file(target),target).rows,target).size,1100);
assert.throws(()=>kit.csv(file(target),d),/date mismatch/);
assert.throws(()=>kit.parse(dayBars(d),target),/date/);
assert.throws(()=>kit.parse(dayBars(d).slice(0,500),d),/coverage/);
assert.throws(()=>kit.parse(dayBars(d).concat(dayBars(d)),d),/Duplicate/);
const saved=Object.fromEntries(dayBars(d).map(({symbol})=>[symbol,[[d,100,110,92,100,2200000]]]));
const copy=structuredClone(saved);
const flags={};
const wrong=dayBars(target);wrong[0].prev_close=12;
kit.append(copy,d,kit.parse(wrong,target),flags);
assert(flags.SIM0);assert.equal(copy.SIM0.at(-1)[0],d);
const noMatch=dayBars(d).map(x=>({...x,open:98}));
assert.throws(()=>kit.align(saved,d,kit.parse(noMatch,d),{}),/Legacy/);
assert.throws(()=>kit.restore([],{days:[target],baseDate:d},new Map()),/missing/);
const workerSrc=fs.readFileSync(process.argv[2]&&fs.existsSync(process.argv[2])?process.argv[2]:'scripts/core/personal_sync.js','utf8');
const actor=workerSrc.slice(workerSrc.indexOf('function workerMain() {')!==-1?workerSrc.indexOf('function workerMain() {'):workerSrc.indexOf('function workerMain(){'),workerSrc.indexOf('async function sync('));
assert(actor.includes('fetchDaily')&&!actor.includes('catchUp('));
async function run(out,base,hashes={},broken=false,pending=false,alternate=false){
  let result,historyRequests=0,network=0;
  const context={AbortSignal,TextEncoder,URL,crypto:globalThis.crypto,Date,setTimeout,console,
    self:{postMessage:v=>{if(!v.status)result=v}},
    fetch:async uri=>{
      network++;
      if(uri.includes('parquet')){historyRequests++;throw Error('Full refresh')}
      if(alternate?!uri.startsWith('https://archives.nseindia.com/'):!uri.includes('githubusercontent'))return {ok:false,status:403};
      const day='2026-12-'+uri.match(/full_(\d\d)/)[1];
      if(pending&&day===target)return {ok:false,status:404};
      return {ok:true,text:async()=>broken&&day==='2026-12-15'?'bad data':file(day)};
    }};
  vm.runInNewContext(fs.readFileSync('scripts/daily.js','utf8')+'\n'+actor+';workerMain()',context);
  await context.self.onmessage({data:{incremental:{out:structuredClone(out),base,issues:{}},options:{
    legacy:base===d,page:'https://example.org/terminal/',allowPrevious:pending,proof:hashes,target,floor:'2025-12-16',calendar:kit.days(base,target,Swing.session)}}});
  assert.equal(historyRequests,0);
  return {result,network};
}
async function checks(){
  const hash=await kit.digest(kit.csv(file(target),target).canonical);
  const {result,network}=await run(saved,d,{[target]:hash});
  assert.equal(network,4,'One file per session plus the legacy anchor, without failed provider probes');
  assert(!result.error,result.error);assert(result.checked);assert.equal(result.snapshots.length,3);
  assert.equal(result.latestProvider,'EkDost mirror');
  const blocks=new Map(result.snapshots.map(b=>['session:'+b.date,b]));
  const reloaded=kit.restore(Object.entries(structuredClone(saved)).map(([symbol,rows])=>({symbol,rows})),{days:result.snapshots.map(x=>x.date),latest:target,baseDate:d},blocks);
  assert.equal(reloaded.SIM0.length,4);
  assert.equal((await run(reloaded,target)).network,0);
  assert.match((await run(saved,d,{},true)).result.error,/No validated session/);
  assert.match((await run(saved,d,{[target]:'bad'})).result.error,/fingerprint/);
  const secondary=(await run(saved,d,{[target]:hash},false,false,true)).result;
  assert.equal(secondary.latestProvider,'NSE alternate archive');
  assert.equal(secondary.checked,true);assert.equal(secondary.snapshots.length,3);
  assert.match((await run(saved,d,{[target]:'bad'},false,false,true)).result.error,/fingerprint/);
  const prior=(await run(saved,d,{},false,true)).result;
  assert.equal(prior.latest,'2026-12-15');
  assert.deepEqual(Array.from(prior.snapshots,b=>b.date),['2026-12-14','2026-12-15']);
  assert.equal(saved.SIM0.length,1);
  console.log('Incremental cache migration, daily fallback, integrity, restore and no-op sync passed.');
}
checks().catch(e=>{console.error(e);process.exitCode=1});

const Lab=require('./lab.js');
const series=[
  ['2026-08-27',100,105,99,103,51],['2026-08-28',103,110,98,107,42],
  ['2026-08-31',107,115,100,101,35],['2026-09-01',103,109,97,102,50]
];
assert.deepEqual(Lab.fold(series,'W')[0],['2026-08-28',100,110,98,107,93]);
assert.deepEqual(Lab.fold(series,'M')[0],['2026-08-31',100,115,98,101,128]);
assert.deepEqual(Lab.average(series,2),[null,105,104,101.5]);
assert.equal(Lab.average(series,2,true)[2],105-8/3);
const bars=Array.from({length:80},(_,i)=>[new Date(Date.UTC(2026,5,i+1)).toISOString().slice(0,10),100,101,99,100,50000]);
const br=structuredClone(bars);br.at(-2).splice(1,5,100,106,99,104,90000);br.at(-1).splice(1,5,103,104,100.9,102,55000);
assert(Lab.signals(br).retest);
br.at(-1).splice(1,5,101,104,99,100,20000);assert(Lab.signals(br).failed);
const burst=structuredClone(bars);burst.at(-1).splice(1,5,101,108,100,107,80000);
assert(Lab.signals(burst).rush);
const benchmark=new Map(bars.map((b,i)=>[b[0],100-i/5]));
assert(Lab.signals(bars,benchmark).lead);benchmark.delete(bars.at(-2)[0]);assert(!Lab.signals(bars,benchmark).lead);
const fake=(_,a)=>({test:a.length===21});
const cfg={trigger:'high',exit:'two',fee:0,limit:3};
const example=structuredClone(bars);
example[21].splice(1,4,100,107,98,103);
assert.equal(Lab.run('SIM',example,'test',fake,cfg).logs[0].r,-1,'Stop before target on an ambiguous day');
example[21][3]=99.5;
assert.equal(Lab.run('SIM',example,'test',fake,cfg).logs[0].r,2);
assert.equal(Lab.run('SIM',example,'test',fake,{...cfg,to:example[20][0]}).logs.length,0);
assert.equal(Lab.run('SIM',example,'test',fake,{...cfg,limit:1}).skipped,1);
console.log('Weekly/monthly OHLC, EMA, advanced signals, aligned RS and conservative simulated execution passed.');


// The normal Markets panel must not suspend the refresh clock. Replay and
// dialogs with edits stay isolated. A second tab must reuse committed prices.
async function refreshSchedule(){
  let latest=d,stored,consent=false,dialog=false,replay=false,syncs=0,adoptions=0;
  const ui=()=>({append(){},classList:{contains:()=>replay},querySelector:ui});
  const c={
    document:{hidden:false,querySelector:sel=>sel.includes(':not(#tape)')?dialog:true,createElement:ui,addEventListener(){}},
    window:{addEventListener(){}},navigator:{},button:{},$:ui,setInterval(){},setTimeout(){},
    localLatest:()=>latest,Swing:{expected:()=>target},busy:false,storageReady:true,db:{},
    hasConsent:()=>consent,mode:'actual',metadata:{source:'TejHQ',updated:'a',latest},actual:{SIM:[]},
    readSavedMeta:async()=>stored,lastAttempt:0,status(){},notice(){},
    sync:async()=>{syncs++},loadDB:async()=>{latest=stored.latest;c.metadata=stored},scan:()=>{adoptions++}
  };
  vm.runInNewContext(fs.readFileSync('scripts/refresh_prices.js','utf8'),c);
  async function tick(){c.autoCheck();await new Promise(resolve=>setImmediate(resolve))}
  await tick();assert.equal(syncs,0);
  consent=true;c.document.hidden=true;await tick();assert.equal(syncs,0);
  c.document.hidden=false;dialog=true;await tick();assert.equal(syncs,0);
  dialog=false;replay=true;await tick();assert.equal(syncs,0);
  replay=false;await tick();assert.equal(syncs,1);
  c.lastAttempt=Date.now();await tick();assert.equal(syncs,1);
  c.lastAttempt=0;stored={source:'TejHQ',updated:'b',latest:target};
  await tick();assert.equal(adoptions,1);assert.equal(syncs,1);
  await tick();assert.equal(adoptions,1);assert.equal(syncs,1);
  console.log('Consent, open Markets, replay, throttling and multi-tab refresh passed.');
}
refreshSchedule().catch(e=>{console.error(e);process.exitCode=1});
