'use strict';
const assert=require('node:assert/strict'),S=require('./screen.js'),{session}=require('./swing_engine.js');
const first={symbol:'EXAMPLE',close:100,rs:80,rsDelta:2,s50:94,s20:97,s200:90,turn:2,quality:true,
  gap:-2,pivot:102,rvol:1,verified:true,tight:true};
const other={...first,symbol:'SECOND',rs:96,rsDelta:-4,tight:false};
const cross={...other,symbol:'CROSS',rs:91,gap:0,pivot:100,triggered:true,rvol:1.5};
const retest={...first,symbol:'TEST',rs:85,pull:true,retest:true,three:true};
const rows=[other,first,cross,retest];
const b=S.rank(rows,{});
assert.deepEqual(b.counts,{all:3,base:2,cross:1,pull:1,leaders:4});
assert.deepEqual(b.list.map(x=>x.symbol),['CROSS','TEST','EXAMPLE']);
assert.equal(b.details.get('TEST').name,'First pullback');
assert.equal(S.rank(rows,{group:'base'}).details.get('TEST').name,'3 weeks tight');
assert.equal(S.rank(rows,{group:'leaders'}).list[0],other);
assert.equal(S.rank(rows,{sort:'gain'}).list[0],retest);
assert.equal(S.rank(rows,{group:'pull',rising:true}).list[0],retest);
assert.equal(S.rank(rows,{rs:95}).list.length,0);
assert.equal(S.rank(rows,{turn:5}).list.length,0);
assert.equal(S.rank([{...cross,rvol:Infinity}],{}).counts.cross,0);
assert.equal(S.rank([{...cross,rvol:1.499}],{}).counts.cross,0);
for(const change of [{stale:true},{unverifiedBridge:true},{excluded:true},{rs:null},{failed:true},
  {turn:1.99},{rs:79},{s50:100},{s50:NaN},{close:29},{quality:false},{gap:5.01},{pivot:NaN}]){
  const o=S.rank([{...first,...change}],{group:'leaders'});
  assert.ok(!o.list.length&&o.details.get('EXAMPLE').why.length);
}
assert.equal(S.rank([{...first,verified:false}],{verified:true}).list.length,0);
assert.equal(S.rank([{...first,s200:94}],{trend:'stack'}).list.length,0);
const qualityRow={...first,salesGrowth:14,profitGrowth:18,roe:17,de:.8,pe:22};
assert.equal(S.rank([qualityRow],{fundamentals:{salesGrowthMin:10,profitGrowthMin:10,roeMin:15,deMax:1,peMax:25}}).list.length,1);
assert.ok(S.rank([qualityRow],{fundamentals:{salesGrowthMin:20}}).details.get('EXAMPLE').why.some(x=>x.includes('Sales YoY growth below')));
assert.ok(S.rank([{...first}],{fundamentals:{roeMin:10}}).details.get('EXAMPLE').why.includes('ROE unavailable'));
assert.equal(S.rank([{...first,ready:true}],{group:'ready'}).list.length,1);
assert.equal(S.rank([{...first,vcp:true}],{group:'vcp'}).list.length,1);
assert.equal(S.rank([{...first,earningsGrowth:true}],{group:'earnings'}).list.length,1);
const qualityRow={...first,salesGrowth:14,profitGrowth:18,roe:17,de:.8,pe:22};
assert.equal(S.rank([qualityRow],{fundamentals:{salesGrowthMin:10,profitGrowthMin:10,roeMin:15,deMax:1,peMax:25}}).list.length,1);
assert.ok(S.rank([qualityRow],{fundamentals:{salesGrowthMin:20}}).details.get('EXAMPLE').why.some(x=>x.includes('Sales YoY growth below')));
assert.ok(S.rank([{...first}],{fundamentals:{roeMin:10}}).details.get('EXAMPLE').why.includes('ROE unavailable'));
assert.equal(S.rank([{...first,ready:true}],{group:'ready'}).list.length,1);
assert.equal(S.rank([{...first,vcp:true}],{group:'vcp'}).list.length,1);
assert.equal(S.rank([{...first,earningsGrowth:true}],{group:'earnings'}).list.length,1);
assert.equal(S.rank([{...first,s20:100}],{trend:'both'}).list.length,0);
assert.deepEqual(S.config({rs:0,group:'constructor',turn:'2'}),S.defaults);
const start='2026-12-17',dates=S.datesAfter(start,session);
{
  const names=[
    {...first,gap:-3},{...cross,gap:3},{...retest,gap:-3.1},
    {...first,symbol:'FAIL',failed:true},{...first,symbol:'BREAK'},
    {...first,symbol:'WEAK',rs:55,rsDelta:-10,s50:110},
    {...first,symbol:'OLD',failed:true,stale:true},
    {...first,symbol:'GAP',failed:true,unverifiedBridge:true},
    {...first,symbol:'WRONG',date:'2026-12-15'},
    {...first,symbol:'ILLIQUID',failed:true,turn:.02}
  ].map(x=>({date:start,...x}));
  const saved=S.rank(names,{}),before=S.freeze(saved,start);
  const {groups,reasons}=S.dailyGroups(saved,names,start,new Set(['BREAK']),new Set(['WEAK']));
  assert.deepEqual(groups.Ready.map(x=>x.symbol),['CROSS','EXAMPLE']);
  assert.deepEqual(groups.Developing.map(x=>x.symbol),['TEST']);
  assert.deepEqual(groups.Avoid.map(x=>x.symbol),['WEAK','BREAK','FAIL']);
  assert.match(reasons.get('WEAK'),/falling/);
  assert.deepEqual(S.freeze(saved,start),before);
  const limits=Array.from({length:25},(_,i)=>({...first,date:start,symbol:'L'+i,gap:i<4?-2:-4}));
  const lists=S.dailyGroups(S.rank(limits,{}),limits,start).groups;
  assert.equal(lists.Ready.length,4);assert.equal(lists.Developing.length,6);
  assert.equal(S.dailyGroups(S.rank(limits,{group:'cross'}),limits,start).groups.Ready.length,0);
}
assert.equal(dates[4],'2026-12-24');assert.equal(dates[5],'2026-12-28');
const clock=iso=>S.clock(start,session,new Date(iso+'+05:30'));
assert.equal(clock(start+'T15:29').canSave,false);
assert.equal(clock(start+'T15:30').canSave,true);
assert.equal(clock('2026-12-18T09:14').canSave,true);
assert.equal(clock('2026-12-18T09:15').canSave,false);
assert.equal(clock('2026-12-18T09:15').opening,true);
assert.equal(clock('2026-12-18T09:30').opening,false);
const snap=S.freeze(b,start,'Mixed breadth','Synthetic',start+'T18:00');
const prices=[start,...dates].map((d,i)=>[d,100,125,90,100+i,2000000]);
const p={CROSS:prices,TEST:prices,EXAMPLE:prices.filter((_,i)=>i!==3)};
const out=S.follow(snap,p,dates[9],session,{TEST:true});
assert.equal(out.summary[0].count,1);assert.equal(out.summary[0].positive,1);
assert.deepEqual(out.results[1].values,['check','check',null]);
assert.deepEqual(out.results[2].values,['check','check',null]);
assert.ok(Math.abs(out.summary[1].avg-10)<1e-8);
assert.equal(out.summary[2].avg,null);
assert.equal(S.follow(snap,p,dates[19],session).summary[2].count,2);
prices[0][4]=88;
assert.equal(S.follow(snap,p,dates[19],session).summary[0].count,0);
assert.equal(snap.picks[0].close,100);
const many=Array.from({length:22},(_,i)=>({...first,symbol:'SYM'+i}));
assert.equal(S.freeze(S.rank(many,{}),start).picks.length,10);
console.log('Swing groups, eligibility, cutoffs and exact-session forward returns passed.');
