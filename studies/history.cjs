'use strict';
// Historical comparison fixed at the last close before the new forward test.
// No observations from the next annual window enter a prior year's results.
const fs=require('node:fs'),assert=require('node:assert/strict');
const P=require('../validation/performance.cjs'),R=require('../validation/entries.cjs');
const load=require('../validation/prices.cjs');
const H=20,years=[2022,2023,2024,2025,2026];
const states=P.states.slice(1);
function spaced(rows,key,state,index){
  let next=0,total=0,net=0,edge=0,invalid=0;
  const dates=rows.map(r=>r.d);
  for(let t=0;t+H<rows.length;t++){
    const picks=rows[t].lists[key];
    if(t<next||rows[t].state!==state||!picks.length)continue;
    // Choose the first eligible signal day, then embargo the next 19 closes
    // even if its outcome is subsequently missing.
    next=t+H;
    const results=picks.map(p=>R.measure(p,t,0,H,dates,index));
    if(results.some(r=>!r||typeof r!=='object'||r.excess==null)){invalid++;continue}
    total++;
    net+=results.reduce((a,r)=>a+r.net,0)/results.length;
    edge+=results.reduce((a,r)=>a+r.excess,0)/results.length;
  }
  return {total,invalid,net:+net.toFixed(6),edge:+edge.toFixed(6)};
}
function run(){
  const index=JSON.parse(fs.readFileSync('inputs/bench.json','utf8'));
  const history={schema:1,rule:R.ruleID(),end:'2026-12-18',fee:R.fee,h:H,blocks:[]};
  for(const year of years){
    const from=(year-1)+'-12-19',end=year+'-12-18';
    const {segments,files}=load('inputs',end,false,{},550);
    const dates=files.map(f=>f.d);
    const first=dates.findIndex(d=>d>=from);
    assert(first>=274&&dates.length-first>=238,'Incomplete year '+year);
    // select() keeps 365 calendar days. On a leap year or a weekend cutoff,
    // make the year boundaries explicit before running the default screener.
    const {signals,minRanked}=P.select(segments,dates,from);
    const rows=signals.filter(x=>x.d>=from);
    assert.deepEqual(rows.map(r=>r.d),dates.slice(first));
    assert(rows.every(x=>states.includes(x.state)));
    const block={from:rows[0].d,end:rows.at(-1).d,sessions:rows.length,through:rows.at(-1-H).d,
      indexed:rows.filter(x=>index[x.d]).length,minRanked,stats:{}};
    for(const state of states){
      const group=block.stats[state]={};
      for(const key of R.keys){
        const v=P.evaluate(rows,key,H,state,index);
        group[key]={...v,spaced:spaced(rows,key,state,index)};
      }
    }
    history.blocks.push(block);
    console.log('YEAR',JSON.stringify(block));
  }
  fs.writeFileSync('edge-history.json',JSON.stringify(history));
  console.log('COMPLETED',history.rule,history.blocks.reduce((n,b)=>n+b.sessions,0));
}
if(require.main===module)run();
module.exports={spaced};
