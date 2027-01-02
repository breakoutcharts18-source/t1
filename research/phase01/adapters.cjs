'use strict';
// Invoke the audited JS definitions. No forked/translated indicators or website changes.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname,'../..');
const catalog = require('./registry.json');
function verify() {
  for (const [name,sha] of Object.entries(catalog.sources)) {
    const source = fs.readFileSync(path.join(root,name),'utf8').replace(/\r\n/g,'\n');
    if (crypto.createHash('sha256').update(source).digest('hex') !== sha)
      throw Error('Rule version changed. Re-audit before replay: '+name);
  }
}
verify();
const swing = require('../../scripts/swing_lab_engine.js');
const clock = require('../../scripts/intraday_engine.js');
// three_bo.build only returns matches for its last day. Expose the same private prefix
// helpers inside an isolated evaluation of the pinned file, never write to its exports.
const source = fs.readFileSync(path.join(root,'scripts/three_bo.cjs'),'utf8');
const bo = vm.runInNewContext(source+'\n;({signals,ranks,isPro,valid})', {
  module:{exports:{}},require(name) {
    if (name!=='node:assert/strict') throw Error('Unexpected import');
    return require(name);
  }
}, {timeout:1000});

function three(series) {
  const pools = new Map(), matches = [];
  for (const [sym,a] of Object.entries(series)) {
    for (let i=199;i<a.length;i++) {
      const row = {sym,d:a[i][0],rs:null};
      if (i>=252) {
        const ret = n=>a[i][4]/a[i-n][4]-1;
        row.raw = .5*ret(63)+.3*ret(126)+.2*ret(252);
        if (!pools.has(row.d)) pools.set(row.d,[]);
        pools.get(row.d).push(row);
      }
      const signal = bo.signals(a,i)?.base;
      if (signal) matches.push({row,signal});
    }
  }
  for (const pool of pools.values()) bo.ranks(pool);
  return matches.map(({row,signal})=>({...row,pro:bo.isPro(signal,row.rs),age:signal.age,
    level:Math.max(signal.high,signal.pauseHigh)}));
}

function daily(sym,bars,proxy) {
  const f = swing.computeFeatures(bars,proxy);
  const events=[], trades=[];
  for (const st of swing.STRATS) {
    for (let i=Math.max(180,st.minBars||0);i<f.n;i++) {
      const s=st.fn(f,i);
      if (s.ok && Number.isFinite(s.stop)) events.push([st.key,f.d[i],s.stop,s.pivot??null]);
    }
    for (const t of swing.runSymbolStrategy(sym,f,st,'rr3_40',180)) {
      trades.push({id:st.key,d:t.d_sig,entryDay:t.d_in,exitDay:t.d_out,entry:t.entry,
        px:t.exitPx,stop:t.initialStop,reason:t.reason,open:t.open,collision:t.collision,
        rs:t.rs63,market:t.mkt_known?t.mkt_up:null,anomaly:t.anomalyFlag});
    }
  }
  return {events,trades};
}

// Cache holds genuine completed 5m bars. Never upsample into minutes or create Wave.
function five(day,dates,bars,tape) {
  const r=clock.reference(bars,clock.periods(day,dates));
  if (!r || !tape.length || tape[0][0]!==clock.OPEN || Math.abs(tape[0][1]/r.c-1)>.35)
    return {status:'missing-reference-or-open',hits:{}};
  const hits={};
  for (const [i,b] of tape.entries()) {
    if (b[0]!==clock.OPEN+i*5 || !clock.validBar(b.slice(1)) || !(b[5]>0))
      return {status:'gap',hits};
    const bar={t:b[0]+5,c:b[4]};
    for (const mode of ['bull','bear']) {
      if (!hits[mode] && clock.checks(mode,r,tape[0][1],bar).every(x=>x[1])) hits[mode]=bar;
    }
  }
  return {status:tape.length===75?'complete':'partial',hits};
}

async function alpha(packs) {
  const {empty,alphaBook}=await import('../../scripts/paper/books.mjs');
  const state=empty(0), diagnostics=[];
  let last='';
  for (const {picks,radar,charts,ctx,observedAt,version} of packs) {
    const d=radar.latest, now=Date.parse(observedAt);
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || d<=last || d>='2024-01-01' ||
        clock.session(now)!==d || now<clock.midnight(d)+clock.CLOSE*clock.MIN ||
        picks.model_version!=='ALPHA-PICKER-v2.4' || version!==radar.version ||
        !/^[0-9a-f]{24}$/.test(version) || ctx?.weather?.asOf!==d ||
        Object.values(charts).some(a=>!Array.isArray(a)||a.some(b=>b[0]>d)))
      throw Error('Unaligned or unversioned ALPHA snapshot');
    const note=alphaBook(state,picks,radar,new Map(Object.entries(charts)),ctx,now);
    if (state.alpha.date!==d) throw Error('ALPHA rejected snapshot: '+d);
    diagnostics.push({d,note,pending:state.alpha.pending.length,open:state.alpha.open.length});
    last=d;
  }
  return {diagnostics,events:state.events,open:state.alpha.open.length,pending:state.alpha.pending.length};
}
module.exports={daily,three,five,alpha,verify};

if(require.main===module) {
  const lines=require('node:readline').createInterface({input:process.stdin,crlfDelay:Infinity});
  let proxy;
  (async()=>{
    for await (const line of lines) {
      const arg=JSON.parse(line);
      let value;
      if (arg.type==='market') {
        proxy=swing.buildMarketProxy(arg.series);
        value=three(arg.series);
      } else if (arg.type==='daily') {
        value=daily(arg.sym,arg.bars,proxy);
      } else if (arg.type==='five') {
        value=arg.sessions.map(([d,tape])=>[d,five(d,arg.dates,arg.bars,tape)]);
      } else if (arg.type==='alpha') {
        value=await alpha(arg.packs);
      } else throw Error('Unknown research command');
      process.stdout.write(JSON.stringify(value)+'\n');
    }
  })().catch(e=>{console.error(e.message);process.exitCode=1;lines.close();process.stdin.destroy();});
}
