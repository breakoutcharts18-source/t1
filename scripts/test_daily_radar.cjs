'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {studyTape,TradeStudy}=require('./insights.js'),radar=require('./daily_radar.js');
const isSession=require('./swing_engine.js').session;
const calendar=['2026-01-30','2026-02-01','2026-02-02'].map(d=>[d]);
assert.equal(TradeStudy.calendarGap([{bars:calendar}],'2026-02-02',isSession),'');
assert.equal(TradeStudy.calendarGap([{bars:calendar.filter((_,i)=>i!==1)}],'2026-02-02',isSession),'2026-02-01');
assert.equal(TradeStudy.calendarGap([{bars:[['2026-01-23'],['2026-01-27']]}],'2026-01-27',isSession),'');
const days=Array.from({length:405},(_,i)=>new Date(Date.UTC(2024,1,i+1)).toISOString().slice(0,10));
const rows=Array.from({length:81},(_,s)=>({s:'T'+s,bars:days.map((d,i)=>{
  const c=99+(.02+s/2000)*i;
  return [d,c,c+1,c-1,c,1e6];
})}));
const run=(universe,end=days.at(-1))=>radar(universe,end,studyTape(universe,end).regimes,false);
const current=run(rows);
assert.equal(current.panel.ready.rows.length,10);
assert.equal(current.panel.ready.rows[0].s,'T80');
assert.equal(current.panel.ready.rows[0].rs,99);
assert.equal(current.panel.ready.earlier.n,740);
assert.equal(current.panel.ready.later.n,320);
assert.equal(current.panel.ready.later.days,32);
assert.equal(current.panel.quiet.later.n,320);
assert.equal(current.panel.quiet.later.pf,null);
assert.equal(current.panel.vcp.later.n,0);
assert.equal(current.panel.vcp.later.win,null);
assert(current.panel.ready.later.dd>0);
assert.equal(run(rows.slice(0,29)).panel.ready.rows.length,0);
const gap=structuredClone(rows);
gap.at(-1).bars.at(-5)[5]=0;
assert.equal(run(gap).panel.ready.later.gaps,5);
const y=structuredClone(rows);
for(const x of y){
  x.rs=1;x.delta=-60;
  for(const b of x.bars.slice(-42)){b[1]*=.7;b[3]*=.65;b[4]*=.7}
}
const mod=run(y);
assert.deepEqual(mod.panel.ready.earlier,current.panel.ready.earlier);
assert.deepEqual(run(y,days.at(-43)).panel,run(rows,days.at(-43)).panel);
assert.deepEqual(TradeStudy.prepare([{symbol:'T',excluded:true},{symbol:'Q',unverifiedBridge:true}],{T:rows[0].bars,Q:rows[1].bars}),[]);
const down=structuredClone(rows);
for(const x of down)for(const b of x.bars){b[1]*=1.006}
const neg=run(down).panel.ready.later;
assert.equal(neg.pf,0);assert(neg.mean<0&&neg.total<0&&neg.dd>=-neg.total-1e-7);
// Same next open and tenth close across the screen, so net expectancy is exactly the drag.
const flat=structuredClone(rows);
for(const x of flat)for(let i=0;i<x.bars.length-9;i++)x.bars[i][1]=x.bars[i+9][4];
const result=run(flat).panel.ready.later;
assert(Math.abs(result.mean+.4)<1e-8);
assert(Math.abs(result.total-100*((8*Math.pow(.996,3)+2*Math.pow(.996,4))/10-1))<1e-8);
const ipo={s:'NEW',bars:rows[0].bars.slice(-75)};
assert.equal(run([...rows,ipo]).fresh[0].start,days.at(-75));
assert.equal(run([],days.at(-1)).ranked,0);
const mock=structuredClone(rows);
const v=mock.at(-1).bars;
for(let i=0;i<30;i++){
  const b=v.at(-1-i);
  b[2]=b[4]+1+Math.floor(i/10);b[3]=b[4]-1-Math.floor(i/10);
  if(i<5)b[5]=500000;
}
assert.equal(run(mock).panel.vcp.rows[0].s,'T80');
const spike=structuredClone(rows);
spike.at(-1).bars.at(-1).splice(1,5,124,126,123,125,2e6);
assert.equal(run(spike).panel.volume.rows[0].s,'T80');
const pull=structuredClone(rows);
pull.at(-1).bars.at(-2).splice(1,4,123,149,122,146);
pull.at(-1).bars.at(-1).splice(1,4,122,126,117,125);
assert.equal(run(pull).panel.pull.rows[0].s,'T80');
const worker=vm.runInNewContext(radar.toString()+'\n'+studyTape.toString()+'\nstudyTape');
const ui=worker(rows,days.at(-1),false);
assert.equal(JSON.stringify(ui.radar),JSON.stringify(current));
assert(!JSON.stringify(current.panel).includes('"bars"'));
console.log('Daily radar caps, gaps, next-open returns, capital, held-out isolation, worker and missing-data cases passed.');
