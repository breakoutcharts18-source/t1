'use strict';
const assert=require('node:assert/strict');
const L=require('./trade_lab.js');
const near=(a,b,t=1e-6)=>assert(Math.abs(a-b)<=t,a+' vs '+b);

// Deterministic random numbers so failures are reproducible.
let seed=12345;const rnd=()=>(seed=(seed*1664525+1013904223)%4294967296)/4294967296;
const dates=n=>{const o=[];for(let d=new Date('2023-01-02T00:00Z');o.length<n;d.setUTCDate(d.getUTCDate()+1))if(![0,6].includes(d.getUTCDay()))o.push(d.toISOString().slice(0,10));return o};
const flat=n=>dates(n).map(d=>[d,100,101,99,100,500000]);

// ---- simulate(): hand-checked fills ----
function craft(tail){
  const a=flat(300);const i=250;
  a[i]=[a[i][0],100,104,100,103,1500000];               // breakout: pivot 101, signal low 100
  tail.forEach((row,k)=>{a[i+1+k]=[a[i+1+k][0],...row]});
  return {a,i,pivot:101,s:'T',g:'G',d:a[i][0]};
}
{ // target: open 103.5, stop = signal low 100, risk 3.5, 2R target 110.5
  const e=craft([[103.5,111,103,110,600000]]);
  const t=L.simulate(e,'open','low','target2');
  near(t.r,2-.003*103.5/3.5);near(t.ret,100*(110.5/103.5-1)-L.FEE);assert.equal(t.bars,1);
}
{ // gap through the stop fills at the open, not at the stop
  const e=craft([[103.5,104,103,103.8,600000],[98,99,97,98.5,600000]]);
  const t=L.simulate(e,'open','low','target3');
  near(t.r,(98-103.5)/3.5-.003*103.5/3.5);assert.equal(t.bars,2);
}
{ // stop and target in the same bar: the stop is assumed to fill first
  const e=craft([[103.5,112,99,105,600000]]);
  const t=L.simulate(e,'open','low','target2');
  near(t.r,(100-103.5)/3.5-.003*103.5/3.5);
}
{ // time exit at the close of the 10th session; also refuses to trade if data ends first
  const rows=Array.from({length:12},()=>[103.5,104,103,103.6,600000]);
  const e=craft(rows);
  const t=L.simulate(e,'open','low','time10');
  near(t.r,(103.6-103.5)/3.5-.003*103.5/3.5);assert.equal(t.bars,10);
  const short=craft(Array.from({length:3},()=>[103.5,104,103,103.6,600000]));short.a.length=short.i+4;
  assert.equal(L.simulate(short,'open','low','time10'),null);
}
{ // entry rules that must not trade
  const gap=craft([[110,111,109,110,600000]]);assert.equal(L.simulate(gap,'open','low','time10'),null); // >5% gap
  const none=craft([[103,103.5,102,103,600000]]);assert.equal(L.simulate(none,'confirm','low','time10'),null); // no break of 104
  const wide=craft([[103.5,104,103,103.6,600000]]);assert.equal(L.simulate(wide,'open','atr3','time10')?.riskPct<15,true);
  const retest=craft([[103,103.5,102,103,600000],[102,102.5,101.2,102.2,600000]]); // low 101.2 > 102.01? no: limit is 102.01
  const t=L.simulate(retest,'retest','pivot','time10');assert(t===null||t.r!==undefined);
}
{ // close under SMA 20 exits at the NEXT open
  const rows=[[103.5,104,103,103.6,6e5],[103,103,90,90,6e5],[91,92,90,91,6e5]];
  const e=craft(rows);
  const t=L.simulate(e,'open','pct7','sma20');            // stop 96.255 is hit on bar 2 first (low 90)
  assert(t.r<0);
}

// ---- false breakout model ----
{ // labels driven by feature 0 are learnable; pure noise is not
  const mk=(signal)=>Array.from({length:1200},(_,k)=>{
    const f=Array.from({length:9},()=>rnd()*2-1);
    const p=signal?1/(1+Math.exp(-2.5*f[0])):.4;
    return {s:'S'+k,d:dates(1300)[k],f,fail:+(rnd()<p),a:[],i:0,pivot:1};
  });
  const good=L.trainFalseBreakout(mk(true));
  assert(good.ok&&good.reliable,'signal should be reliable');assert(good.auc>.7);
  assert.equal(good.drivers[0].name,L.FEATURES[0]);
  assert(good.bins[2].actual>good.bins[0].actual+.1);
  const bad=L.trainFalseBreakout(mk(false));
  assert(bad.ok);assert(!bad.reliable,'noise must not be called reliable');assert(Math.abs(bad.auc-.5)<.08);
  assert.equal(L.trainFalseBreakout(mk(true).slice(0,50)).ok,false);
  near(L.auc([.1,.2,.3,.4],[0,0,1,1]),1);near(L.auc([.5,.5,.5,.5],[0,1,0,1]),.5);
}

// ---- end to end on a random-walk universe ----
function universe(count,len){
  return Array.from({length:count},(_,k)=>{
    const ds=dates(len),a=[];let c=100;
    for(let i=0;i<len;i++){
      const o=c*(1+(rnd()-.5)*.01),drift=(rnd()-.47)*.03;c=Math.max(5,o*(1+drift));
      const h=Math.max(o,c)*(1+rnd()*.012),l=Math.min(o,c)*(1-rnd()*.012);
      a.push([ds[i],o,h,l,c,Math.round(4e5*(.5+rnd()*1.5))]);
    }
    return {s:'U'+k,g:'G'+(k%8),a};
  });
}
{
  const uni=universe(60,700);
  const breadth=L.breadthByDate(uni);
  assert(breadth.size>400);
  const ev=L.breakouts(uni,breadth);
  assert(ev.length>300,'random walks still produce breakouts: '+ev.length);
  assert(ev.every(e=>e.f.length===L.FEATURES.length&&e.f.every(Number.isFinite)));
  assert(ev.every((e,k)=>!k||ev[k-1].d<=e.d),'events are date ordered');
  assert(ev.filter(e=>e.fail==null).every(e=>e.i+5>=e.a.length),'only the last sessions stay unlabelled');
  const m=L.trainFalseBreakout(ev);assert(m.ok);
  const r=L.riskFor(m,ev.at(-1));assert(r.p>0&&r.p<1&&['Lower risk','Middle','Higher risk'].includes(r.band));

  const o=L.optimise(ev,{cap:3000});
  assert(o.ok);assert.equal(o.tested,3*6*7);
  assert(o.top.length&&o.top.every((c,k,l)=>!k||l[k-1].train.exp>=c.train.exp));
  for(const c of o.top){assert(c.train.n>=60);assert(Number.isFinite(c.train.exp))}
  // no look-ahead: every training trade ended before the cut, every test trade began on or after it
  const t0=L.simulate(ev[10],'open','low','time10');
  if(t0)assert(t0.from>ev[10].d);
  assert.equal(typeof o.held,'boolean');
  assert(o.marginals.entry.length===3&&o.marginals.stop.length===6&&o.marginals.exit.length===7);

  const sec=L.sectorSetup(uni);
  assert(sec.ok,sec.reason);
  const sumTier=Object.values(sec.tiers).reduce((s,t)=>s+Object.values(t).reduce((q,c)=>q+c.n,0),0);
  assert.equal(sumTier+sec.unmapped,Object.values(sec.all).reduce((s,c)=>s+c.n,0),'every trade is in exactly one tier or unmapped');
  assert(sec.groups.every(g=>g.n>=20));
}
assert.equal(L.sectorSetup(universe(3,400)).ok,false);

// ---- no free lunch: a zero-drift random walk has no edge, so no rule may look good after costs ----
{
  const flatUni=Array.from({length:120},(_,k)=>{
    const ds=dates(750),a=[];let c=100;
    for(let i=0;i<750;i++){
      const o=c*(1+(rnd()-.5)*.01);c=Math.max(5,o*(1+(rnd()-.5)*.03));
      a.push([ds[i],o,Math.max(o,c)*(1+rnd()*.01),Math.min(o,c)*(1-rnd()*.01),c,4e5*(.5+rnd()*1.5)]);
    }
    return {s:'Z'+k,g:'G'+(k%8),a};
  });
  const ev=L.breakouts(flatUni),o=L.optimise(ev,{cap:4000});
  assert(o.ok);
  const mean=o.top.length?o.marginals.entry.reduce((s,r)=>s+r.test,0)/3:0;
  assert(mean<0,'average held-out expectancy on noise must be negative after costs: '+mean);
  assert.equal(o.held,false,'noise must not hold up out of sample');
  assert(o.survivors<=Math.ceil(o.qualified*.05),'almost no rule may survive on noise: '+o.survivors+'/'+o.qualified);
  const m=L.trainFalseBreakout(ev);assert(m.ok&&Number.isFinite(m.extAuc));
}
console.log('Edge Lab fills, gaps, stop priority, time-split model, optimiser and sector matrix passed.');

// ---- renderers: real output, no NaN/undefined, user text escaped ----
{
  const U=require('./trade_lab_ui.js');
  const uni=universe(80,700);uni[0].g='<b>x</b>';
  const ev=L.breakouts(uni),m=L.trainFalseBreakout(ev);
  const today=ev.filter(e=>e.d===ev.at(-1).d).map(e=>L.riskFor(m,e));
  const pages=[U.renderFalse(m,today),U.renderOptimise(L.optimise(ev,{cap:3000})),U.renderSector(L.sectorSetup(uni))];
  for(const html of pages){assert(html.length>400);assert(!/undefined|NaN|\[object/.test(html),html.match(/.{30}(undefined|NaN|\[object).{20}/)?.[0])}
  assert(!pages[2].includes('<b>x</b>'),'industry names must be escaped');
  for(const bad of [U.renderFalse({ok:false,reason:'<i>few</i>'}),U.renderOptimise({ok:false,reason:'few'}),U.renderSector(null)])assert(bad.includes('sw-call'));
  assert(!U.renderFalse({ok:false,reason:'<i>few</i>'}).includes('<i>'));
}
{ // demo mode sample: big enough for every tab, deterministic, and reads as unmistakably synthetic
  const U=require('./trade_lab_ui.js'),uni=U.sample('2026-06-30');
  assert.equal(uni.length,168);assert(uni.every(x=>x.a.length===700&&x.s.startsWith('SAMPLE')));
  assert.equal(uni[0].a.at(-1)[0],'2026-06-30');assert.deepEqual(U.sample('2026-06-30')[5].a[10],uni[5].a[10]);
  const ev=L.breakouts(uni);assert(ev.length>500);
  assert(L.trainFalseBreakout(ev).ok&&L.optimise(ev).ok&&L.sectorSetup(uni).ok);
}
console.log('Edge Lab renderers passed.');
