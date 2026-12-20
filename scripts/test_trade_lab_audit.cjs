'use strict';
// Audit tests: nothing computed for a date may change when later data is removed (no look-ahead),
// and statistical outputs must be internally consistent.
const assert=require('node:assert/strict');
const L=require('./trade_lab.js');
let seed=2024;const rnd=()=>(seed=(seed*1664525+1013904223)%4294967296)/4294967296;
const ds=[];for(let d=new Date('2022-01-03T00:00Z');ds.length<640;d.setUTCDate(d.getUTCDate()+1))if(![0,6].includes(d.getUTCDay()))ds.push(d.toISOString().slice(0,10));
const uni=Array.from({length:90},(_,k)=>{let c=100;const a=ds.map((d,i)=>{
  const o=c*(1+(rnd()-.5)*.01);c=Math.max(5,o*(1+(rnd()-.47)*.03));
  return [d,o,Math.max(o,c)*(1+rnd()*.012),Math.min(o,c)*(1-rnd()*.012),c,Math.round(4e5*(.4+rnd()*1.6))]});
  return {s:'U'+k,g:'G'+k%9,a}});
const upto=(u,D)=>u.map(x=>({...x,a:x.a.filter(b=>b[0]<=D)}));

// 1. Breakout features, pivot and breadth on date D never use bars after D.
const full=L.breakouts(uni);
assert(full.length>300);
let checked=0;
for(const D of [ds[300],ds[420],ds[520],ds[600]]){
  const part=L.breakouts(upto(uni,D)).filter(e=>e.d===D),ref=full.filter(e=>e.d===D);
  assert.equal(part.length,ref.length,'same events on '+D);
  for(const e of part){
    const r=ref.find(x=>x.s===e.s);assert(r,'event exists in full run');
    assert.deepEqual(e.f,r.f,'features differ for '+e.s+' '+D);assert.equal(e.pivot,r.pivot);
    assert.equal(e.fail,null,'newest events cannot be labelled yet');checked++;
  }
}
assert(checked>0,'invariance check needs events on the chosen dates; got '+checked);

// 2. A trade's result never depends on bars after its exit (plus the next open for SMA exits).
let sims=0;
for(const e of full.filter((_,k)=>k%9===0).slice(0,400)){
  for(const [en,st,ex] of [['open','low','sma20'],['confirm','atr2','trail3'],['retest','pivot','target2'],['open','pct7','time10']]){
    const t=L.simulate(e,en,st,ex);if(!t)continue;
    const stop=e.a.findIndex(b=>b[0]===t.to);
    const cut={...e,a:e.a.slice(0,stop+2)};
    const t2=L.simulate(cut,en,st,ex);
    assert(t2,'truncated data still trades');assert.equal(t2.to,t.to);assert(Math.abs(t2.r-t.r)<1e-9,en+st+ex+' changed when future bars were removed');sims++;
  }
}
assert(sims>200,'simulated '+sims);

// 3. Sector strength on date D uses only data up to D.
const sFull=L.groupStrength(uni);
for(const D of [ds[300],ds[450],ds[600]]){
  const sPart=L.groupStrength(upto(uni,D));
  for(let g=0;g<9;g++)assert.equal(sPart(D,'G'+g),sFull(D,'G'+g),'tier changed for G'+g+' on '+D);
}

// 4. Risk bands are defined on the model that scores them: each band holds about a third of history.
const model=L.trainFalseBreakout(full);assert(model.ok);
const mature=full.filter(e=>e.fail!=null);
const counts={};for(const e of mature){const b=L.riskFor(model,e).band;counts[b]=(counts[b]||0)+1}
for(const [k,v] of Object.entries(counts))assert(Math.abs(v/mature.length-1/3)<.04,'band '+k+' holds '+(100*v/mature.length).toFixed(1)+'%');

// 5. Outliers cannot dominate: no single trade contributes more than the R cap.
const o=L.optimise(full,{cap:4000});
for(const c of o.top)assert(c.train.exp<=10&&c.test.exp<=10);
assert(o.top.every(c=>c.train.traded>0&&c.train.traded<=1),'coverage reported');
assert.equal(typeof o.verdict,'string');assert(['held','weak','failed','none'].includes(o.verdict));
// 6. Cluster-robust interval exists and brackets the mean.
const b=o.top[0];assert(b.train.lo95<b.train.exp&&b.train.exp<b.train.hi95);
console.log('Edge Lab audit: no look-ahead in breakouts, trades or sector tiers; bands, caps and intervals consistent.');

// 7. Power: planted effects must be found, otherwise the null tests prove nothing.
{
  const mkDates=n=>{const o=[];for(let d=new Date('2021-01-04T00:00Z');o.length<n;d.setUTCDate(d.getUTCDate()+1))if(![0,6].includes(d.getUTCDay()))o.push(d.toISOString().slice(0,10));return o};
  const days=mkDates(760);
  // Edge A: after a high-volume up day, the next five sessions drift +0.9%/day.
  // Edge B: stocks in industry G0 carry a steady +0.25%/day extra drift (a persistent leading sector).
  const planted=Array.from({length:140},(_,k)=>{
    let c=100,boost=0;const g='G'+(k%8);
    const a=days.map((d,i)=>{
      const o=c*(1+(rnd()-.5)*.008);
      let drift=(rnd()-.5)*.03+(g==='G0'?.0025:0);
      if(boost>0){drift+=.009;boost--}
      c=Math.max(5,o*(1+drift));
      const big=rnd()<.04,v=Math.round(4e5*(.5+rnd())*(big?3.2:1));
      if(big&&c>o*1.015)boost=5;
      return [d,o,Math.max(o,c)*(1+rnd()*.008),Math.min(o,c)*(1-rnd()*.008),c,v];
    });
    return {s:'P'+k,g,a};
  });
  const ev=L.breakouts(planted),opt=L.optimise(ev);
  assert(opt.ok&&opt.best,'optimiser ran');
  assert.equal(opt.verdict,'held','a planted +0.9%/day post-surge drift must be found and held out of sample, got '+opt.verdict+' test '+opt.best.test.exp?.toFixed(2));
  assert(opt.folds.filter(f=>f.exp>0).length>=3,'planted edge should be positive in most periods');
  const sec=L.sectorSetup(planted);assert(sec.ok);
  const gap=sec.tiers.Strong.break.avg-sec.tiers.Weak.break.avg;
  assert(gap>0,'strong sector should beat weak for breakouts when one sector leads: '+gap.toFixed(2));
  const g0=sec.groups.find(r=>r.g==='G0');assert(g0&&g0.cells.break.avg>sec.all.break.avg,'leading industry stands out');
}
console.log('Edge Lab power: planted post-surge edge and planted leading sector are both detected.');
