'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const P=require('./performance.cjs'),builder=require('./build_performance.cjs');
const Swing=require('../scripts/swing_engine.js'),Lab=require('../scripts/lab.js');
assert.equal(builder.published,'https://breakoutcharts18-source.github.io/t1/data/performance.json');
assert.equal(builder.sourceBehind('2026-12-24','2026-12-23'),true);
assert.equal(builder.sourceBehind('2026-12-23','2026-12-23'),false);
const disclosure=builder.universeDisclosure();
assert.equal(disclosure.pointInTimeMembership,false);
assert.equal(disclosure.survivorshipSafe,false);
assert.equal(builder.withUniverseDisclosure({schema:1}).universeBasis.warning.includes('complete dated ISIN'),true);

const dates=[];
for(let t=Date.parse('2024-11-15');dates.length<510;t+=86400000){
  const d=new Date(t);
  if(d.getUTCDay()%6)dates.push(d.toISOString().slice(0,10));
}
assert.equal(P.datesBack('2026-12-18',365),'2025-12-19');
const a=dates.slice(0,8).map(d=>[d,100,130,70,100,1e6]);
a[0][4]=75;a[1][4]=90;a[5][4]=110;
const rows=a.map(([d],i)=>({d,state:'Mixed breadth',lists:{Ready:i===0||i===3?[{a,i}]:[]}}));
const index={[dates[1]]:[200,150],[dates[5]]:[100,210]};
const measure=()=>P.evaluate(rows,'Ready',5,'All',index);
assert.deepEqual(measure(),{n:1,days:1,pending:1,missing:0,matched:1,win:100,mean:9.6,loss:null,
  benchmark:5,edge:4.6,dd:2.04});
assert.equal(P.evaluate(rows,'Ready',5,'Weak breadth',index).mean,null);
assert.equal(P.evaluate(rows,'Ready',5,'All',{}).edge,null);
a[5][4]=85;
assert.equal(measure().loss,-15.4);
a[3][5]=0;
assert.equal(measure().missing,1);assert.equal(measure().n,0);
a[3][5]=1e6;a[3][0]=dates[4];
assert.equal(measure().missing,1);
const page=fs.readFileSync(process.argv[2],'utf8');
const source=page.slice(page.indexOf('function calc(symbol,a)'),page.indexOf('function scan()'));
const live=vm.runInNewContext(source+';({calc,rankRows})',{Lab,referenceMaster:{},instrumentMaster:{},
  window:{},mode:'actual',finite:Number.isFinite,last:a=>a.at(-1),mean:a=>a.reduce((s,x)=>s+x,0)/a.length});
const tied=[1,1,2,3,4,4,4].map(raw=>({raw}));
live.rankRows(tied,'raw','expected');P.percentile(tied,'raw','actual');
assert(tied.every(t=>t.expected===t.actual));
const segments=Array.from({length:505},(_,k)=>({s:'T'+k,bars:dates.map((d,i)=>{
  const c=90+k*.01+i*(k%81)*.001+Math.sin(i*.35+k)*2;
  return [d,c-.1,c+.6,c-.8,c,i%15<5?520000:1200000];
})}));
for(let k=0;k<90;k++){
  const b=segments[k].bars.slice(0,275+2*k),x=live.calc('SIM',b);
  const expected={...x,...Swing.setupsAt(b),...Lab.signals(b)};
  for(const [key,value] of Object.entries(P.fields(b)))assert.equal(value,expected[key],key);
  assert.equal(P.raw(b,b.length-1),x.raw);
}
const {signals,minRanked,deltaDays}=P.select(segments,dates);
assert.equal(signals.length,258);
assert.equal(signals.at(-1).d,dates.at(-1));
assert(signals.some(s=>s.lists.Ready.length>0));
const prefix=segments.map(x=>({...x,bars:x.bars.slice(0,-12)}));
const frozen=P.select(prefix,dates.slice(0,-12)).signals;
function snapshot(day){return Object.fromEntries(Object.entries(day.lists).map(([k,ps])=>[k,ps.map(p=>p.a[p.i][4])]))}
for(const [i,r] of frozen.entries())assert.deepEqual(snapshot(r),snapshot(signals[i]),'Future bars changed '+r.d);
const windows=P.aggregate(signals,{});
assert.equal(windows['100s'].from,dates.at(-100));
assert.equal(windows['100d'].from,dates.find(d=>d>=P.datesBack(dates.at(-1),100)));
assert.equal(windows['365d'].results[40].through,dates.at(-41));
assert.equal(windows['100s'].results[5].through,dates.at(-6));
assert(!JSON.stringify(windows).includes('T500'));
const doc={schema:1,end:dates.at(-1),fee:.4,inputs:dates.length,minRanked,deltaDays,windows};
builder.validate(doc);
doc.windows['365d'].results[10].conditions.All.Ready.matched=1e8;
assert.throws(()=>builder.validate(doc));
console.log('Historical replay passed · terminal parity, hidden future, exact exits, missing cases, costs, benchmark and drawdown');
