'use strict';
// Independent from the earlier 60-date entries trial. No retrospective seeding.
// One open 20-session basket per setup and breadth state, held to expiry.
const assert=require('node:assert/strict');
const R=require('./entries.cjs');
const cutoff='2026-12-18',h=20;
const states=['Broad strength','Mixed breadth','Weak breadth'];
const round=n=>+n.toFixed(6);
function empty(){
  return {v:1,rule:R.ruleID(),cutoff,h,through:cutoff,last:cutoff,closes:0,skipped:0,pending:[],closed:[]};
}
function verify(book){
  assert(book.v===1&&book.rule===R.ruleID()&&book.cutoff===cutoff&&book.h===h);
  assert(book.through>=book.last&&book.last>=cutoff);
  assert(Number.isSafeInteger(book.closes)&&book.closes>=0&&Number.isSafeInteger(book.skipped)&&book.skipped>=0);
  const open=new Set(),previous={};
  for(const r of book.closed){
    assert(states.includes(r.state)&&R.keys.includes(r.key)&&r.d>cutoff&&r.d<=book.last);
    assert(r.exit>r.d&&r.exit<=book.through&&/^[a-f0-9]{64}$/.test(r.seal));
    assert(Number.isInteger(r.n)&&r.n>0&&r.n<=15);
    const k=r.key+'|'+r.state;
    assert(!previous[k]||previous[k]<=r.d,'Overlapping closed baskets');previous[k]=r.exit;
    assert((r.net===null&&r.excess===null)||[r.net,r.excess].every(Number.isFinite));
  }
  for(const row of R.verify(book.pending)){
    assert(row.d>cutoff&&row.d<=book.last&&states.includes(row.state));
    for(const k of R.keys)if(row.ids[k].length){
      const id=k+'|'+row.state;
      assert(!open.has(id)&&(!previous[id]||previous[id]<=row.d),'Overlapping active baskets');
      open.add(id);
    }
  }
  return book;
}
function advance(old,today,days,segments,index,revision,now,eligible){
  const book=structuredClone(verify(old||empty()));
  assert(today.d===days.at(-1)&&book.through<=today.d);
  book.through=today.d;
  const due=book.pending.filter(r=>{
    const t=days.indexOf(r.d);
    if(t<0)throw Error('Forward evidence left the replay calendar');
    return t+h<days.length;
  });
  const resolved=R.resolve(due,segments);
  for(const [j,row] of resolved.entries()){
    const t=days.indexOf(row.d);
    for(const key of R.keys){
      const list=row.entries[key];
      if(!list.length)continue;
      const results=list.map(p=>p&&R.measure(p,t,0,h,days,index));
      const valid=results.every(x=>Number.isFinite(x?.net)&&Number.isFinite(x?.excess));
      const mean=k=>valid?round(results.reduce((s,x)=>s+x[k],0)/list.length):null;
      book.closed.push({d:row.d,exit:days[t+h],state:row.state,key,seal:due[j].seal,
        n:list.length,net:mean('net'),excess:mean('excess')});
    }
  }
  book.pending=book.pending.filter(row=>!due.includes(row));
  if(!eligible||today.d<=book.last||!states.includes(today.state))return verify(book);
  const entries={};
  for(const key of R.keys){
    const occupied=book.pending.some(r=>r.state===today.state&&r.ids[key].length);
    entries[key]=occupied?[]:today.entries[key];
  }
  const [saved]=R.extend([],{...today,entries},revision,now);
  if(saved){
    if(R.keys.some(k=>saved.ids[k].length))book.pending.push(saved);
    book.skipped+=days.filter(d=>d>book.last&&d<today.d).length;
    book.last=today.d;book.closes++;
  }
  return verify(book);
}
module.exports={advance,verify,empty,cutoff,h};
