'use strict';
const assert=require('node:assert/strict');
const R=require('./entries.cjs'),Edge=require('./edge_forward.cjs'),App=require('../scripts/edge.js');
const {session}=require('../scripts/swing_engine.js');
const state='Mixed breadth',key='vcp',revision='b'.repeat(40);
const dates=[];
for(let t=Date.parse('2026-10-01');dates.length<150;t+=86400000){
  const d=new Date(t).toISOString().slice(0,10);if(session(d))dates.push(d);
}
const i=dates.indexOf(Edge.cutoff)+1;
const bars=dates.map(d=>[d,100,112,95,110,3000000]);
const index=Object.fromEntries(dates.map(d=>[d,[100,102]]));
const run=(book,j,opt={})=>{
  const d=dates[j],a=bars.slice(0,j+1);
  if(opt.corrupt)a[i]=[dates[i],100,113,95,110,3000000];
  const entries=Object.fromEntries(R.keys.map(k=>[k,k===key?[R.signal('DUMMY',a,j)]:[]]));
  return Edge.advance(book,{d,state:opt.state||state,entries},dates.slice(0,j+1),
    [{s:'DUMMY',bars:a}],opt.index||index,revision,new Date(opt.stamp||d+'T13:00Z'),true);
};
const start=run(null,i-1);
assert.equal(start.closes,0,'No backfill at historical cutoff');
assert.equal(run(start,i,{stamp:dates[i+1]+'T04:00Z'}).pending.length,0);
const first=run(start,i);
assert.equal(first.pending.length,1);
assert.deepEqual(first,run(first,i));
assert(!JSON.stringify(first).includes('DUMMY'));
assert.equal(run(first,i+1,{state:'Weak breadth'}).pending.length,2);
let live=first;
for(let j=i+1;j<i+20;j++)live=run(live,j);
assert.equal(live.closed.length,0);
assert.equal(live.pending.length,1);
assert.equal(live.pending[0].d,dates[i]);
const finish=run(live,i+20);
assert.equal(finish.closed.length,1);
assert.equal(finish.closed[0].net,9.6);
assert.equal(finish.closed[0].excess,7.6);
assert.equal(finish.pending[0].d,dates[i+20]);
assert.deepEqual(finish,run(finish,i+20));
assert.equal(run(live,i+20,{corrupt:true}).closed[0].net,null);
assert.equal(run(live,i+20,{index:{}}).closed[0].net,null);
const wrong=structuredClone(first);
wrong.pending[0].ids.vcp=[];
assert.throws(()=>Edge.verify(wrong));
const cell=()=>({n:100,days:30,mean:2,edge:1,matched:100,missing:2,spaced:{total:4,net:7,edge:4,invalid:0}});
const history={rule:R.ruleID(),end:Edge.cutoff,h:20,blocks:Array.from({length:5},()=>({stats:{[state]:{[key]:cell()}}}))};
const trial={edge:finish,end:finish.through,rule:history.rule};
assert.equal(App.prospective(history,trial,key,state).n,1);
assert.equal(App.prospective(history,trial,key,state).pass,false);
assert.equal(App.prospective(history,{...trial,rule:'changed'},key,state),null);
const assess=()=>App.assessment(history,key,state,trial,null);
assert(assess().highlight);
assert(!App.assessment(history,key,state,trial,{windows:{'100s':{results:{20:{conditions:{[state]:{[key]:{...cell(),edge:-1}}}}}}}}).highlight);
for(const b of history.blocks.slice(-3))b.stats[state][key].edge=-.1;
assert(!assess().highlight);
console.log('Forward basket cutoff, same-day retries, overlapping dates, fixed prices, missing index and history screens passed');
const fixed=require('../data/edge-history.json');
assert.equal(fixed.rule,R.ruleID());
assert.equal(fixed.fee,R.fee);
assert.equal(fixed.h,Edge.h);
assert.equal(fixed.end,Edge.cutoff);
assert.equal(fixed.blocks.length,5);
for(const [i,b] of fixed.blocks.entries()){
  assert(b.sessions===b.indexed&&b.sessions>=238&&b.minRanked>=500);
  assert(b.end.startsWith(String(2022+i))&&b.through<b.end);
  if(i)assert(b.from>fixed.blocks[i-1].end);
  for(const s of App.states)for(const k of R.keys){
    const x=b.stats[s][k];
    assert(x.matched<=x.n&&x.days<=x.n&&x.days<=b.sessions-20);
    assert(x.spaced.total<=Math.ceil(b.sessions/20));
  }
}
assert.deepEqual(App.states.map(s=>R.keys.filter(k=>App.compare(fixed,k,s).good)),[['ready','early','vcp','volume'],[],[]]);
const current={...trial,edge:{...finish,closed:Array.from({length:12},(_,i)=>({...finish.closed[0],net:i===11?-7:1,excess:.25}))}};
assert(App.prospective(fixed,current,key,state).pass);
current.edge.closed[11].excess=-30;
assert(!App.prospective(fixed,current,key,state).pass);
console.log('Five-year evidence and forward reporting agree with the frozen protocol');
