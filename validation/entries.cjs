'use strict';
// Identity commitments keep the original selections immutable without storing
// a public price table. A data revision can flag a pick but cannot replace it.
const crypto=require('node:crypto');
const keys=['ready','early','quiet','vcp','pull','volume'];
const modes=['open','break','volume','test'];
const horizons=[5,10,20,40],fee=.4;
const iso=d=>/^20\d\d-\d\d-\d\d$/.test(d);
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const {session}=require('../scripts/swing_engine.js');
const clock=require('../scripts/screen.js').clock;
const ruleID=()=>digest([require('../scripts/daily_radar.js').toString(),keys,modes,horizons,fee,triggers.toString(),measure.toString()]);
function signal(s,a,i){
  const pivot=Math.max(...a.slice(i-20,i).map(b=>b[2]));
  // Include the entire trigger lookback, the signal low and the fixed pivot.
  const id=digest([s,a.slice(i-21,i+1)]);
  return {s,a,i,pivot,id};
}
function capture(d,state,picks){
  const entries={};
  for(const k of keys){
    entries[k]=picks[k].map(({ref,i})=>signal(ref.s,ref.a,i));
  }
  return {d,state,entries};
}
function freeze(row,stamp,revision){
  const ids=Object.fromEntries(keys.map(k=>[k,row.entries[k].map(p=>p.id)]));
  const item={d:row.d,state:row.state,stamp,revision,ids};
  return {...item,seal:digest(item)};
}
function verify(items){
  if(!Array.isArray(items)||items.length>60)throw Error('Invalid forward record');
  let last='';
  for(const item of items){
    const {d,state,stamp,revision,ids,seal}=item;
    if(!iso(d)||d<=last||!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(stamp)||!/^([a-f0-9]{40})$/.test(revision)||
       !['Broad strength','Mixed breadth','Weak breadth','Limited sample'].includes(state)||
       keys.some(k=>!Array.isArray(ids[k])||ids[k].length>15||ids[k].some(h=>!/^[a-f0-9]{64}$/.test(h)))||
       digest({d,state,stamp,revision,ids})!==seal)throw Error('Damaged forward identity');
    last=d;
  }
  return items;
}
function extend(old,today,revision,now){
  verify(old);
  if(old.length>=60||old.at(-1)?.d>=today.d)return old;
  const gate=clock(today.d,session,now);
  // An unconfirmed intervening date must never extend the capture window.
  if(!gate.canSave||!session(today.d))return old;
  return [...old,freeze(today,gate.stamp,revision)];
}
function resolve(items,series){
  const want=new Map();
  for(const x of verify(items))want.set(x.d,new Set(Object.values(x.ids).flat()));
  const matched=new Map();
  // Only the original anchor may resolve a saved slot. No rank recomputation.
  for(const {s,bars:a} of series)for(let i=Math.max(21,a.length-125);i<a.length;i++){
    const ids=want.get(a[i][0]);
    if(!ids?.size)continue;
    const v=signal(s,a,i);
    if(ids.has(v.id))matched.set(v.id,v);
  }
  return items.map(({d,state,ids})=>({d,state,entries:Object.fromEntries(keys.map(k=>[k,ids[k].map(id=>matched.get(id)||null)]))}));
}
// A close or the day's final volume can only trigger the following open.
function triggers(p,days,t){
  const {a,i,pivot}=p;
  const result={open:0,break:'pending',volume:'pending',test:'pending'};
  function valid(j){return a[i+j]?.[0]===days[t+j]&&a[i+j]?.[5]>0}
  let cross=-1;
  for(let j=0;j<=5;j++){
    if(t+j>=days.length)return result;
    if(!valid(j))return {...result,break:'check',volume:'check',test:'check'};
    const prior=j?a[i+j-1][4]<pivot:a[i-1][4]<Math.max(...a.slice(i-21,i-1).map(b=>b[2]));
    if(a[i+j][4]>=pivot&&prior){cross=j;break}
  }
  if(cross<0)return {...result,break:'skip',volume:'skip',test:'skip'};
  result.break=cross;
  const at=i+cross,volume=a.slice(at-20,at).reduce((sum,b)=>sum+b[5],0)/20;
  result.volume=volume>0&&a[at][5]>=1.5*volume?cross:'skip';
  for(let j=cross+1;j<=cross+5;j++){
    if(t+j>=days.length)return result;
    if(!valid(j)){result.test='check';return result}
    if(a[i+j][4]<pivot)break;
    if(a[i+j][3]<=pivot*1.015){result.test=j;return result}
  }
  result.test='skip';
  return result;
}
function measure(p,t,delay,h,days,benchmark){
  if(typeof delay!=='number')return delay;
  const {a,i}=p;
  const end=t+delay+h;
  if(end>=days.length)return 'pending';
  const first=i+delay+1,entry=a[first]?.[1];
  if(!(entry>0))return 'check';
  let high=entry,low=entry;
  for(let j=0;j<h;j++){
    const r=a[first+j];
    if(r?.[0]!==days[t+delay+1+j]||!(r[5]>0))return 'check';
    high=Math.max(high,r[2]);low=Math.min(low,r[3]);
  }
  const entryDay=days[t+delay+1],b0=benchmark[entryDay]?.[0],b1=benchmark[days[end]]?.[1];
  const net=100*(a[first+h-1][4]/entry-1)-fee;
  return {net,up:100*(high/entry-1),down:100*(low/entry-1),
    excess:b0>0&&b1>0?net-100*(b1/b0-1):null,
    invalid:low<=a[i][3],gap:100*(entry/a[first-1][4]-1)};
}
function bucket(){
  return {n:0,wins:0,sum:0,gains:0,losses:0,up:0,down:0,skipped:0,pending:0,check:0,
    matched:0,excess:0,invalid:0,gap:0,days:new Set()};
}
function add(b,d,r){
  if(typeof r==='string'){b[r==='skip'?'skipped':r]++;return}
  b.n++;b.days.add(d);b.sum+=r.net;b.wins+=+(r.net>0);
  b.gains+=Math.max(0,r.net);b.losses+=Math.max(0,-r.net);
  b.up+=r.up;b.down+=r.down;b.invalid+=+r.invalid;b.gap+=r.gap;
  if(r.excess!=null){b.matched++;b.excess+=r.excess}
}
function summarize(rows,days,benchmark,historical=false){
  const out={};
  for(const row of rows){
    const t=days.indexOf(row.d);
    for(const k of keys)for(const p of row.entries[k]){
      const delay=p&&t>=0?triggers(p,days,t):null;
      for(const h of horizons){
        // Use identical signal dates even for the slowest possible retest.
        if(historical&&t+10+h>=days.length)continue;
        for(const m of modes){
          const result=delay?measure(p,t,delay[m],h,days,benchmark):'check';
          for(const state of ['All',row.state]){
            const key=[k,h,m,state].join('|');
            add(out[key]??=bucket(),row.d,result);
          }
        }
      }
    }
  }
  for(const b of Object.values(out)){
    b.days=b.days.size;
    for(const k of ['sum','up','down','gap','gains','losses','excess'])b[k]=+b[k].toFixed(5);
  }
  return out;
}
module.exports={keys,modes,horizons,fee,ruleID,signal,capture,freeze,verify,extend,resolve,triggers,measure,summarize};
