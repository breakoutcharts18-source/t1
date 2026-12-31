'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const A=require('./adapters.cjs');
const SW=require('../../scripts/swing_lab_engine.js');
const T=require('../../scripts/three_bo.cjs');
const E=require('../../scripts/intraday_engine.js');
const days=[];
for (let t=Date.UTC(2021,0,4); days.length<360;t+=86400000) {
  const d=new Date(t);
  if (d.getUTCDay()%6) days.push(d.toISOString().slice(0,10));
}
function rally(price=108,v=95) {
  return days.map((d,i)=>i<356?[d,100,101,99,100,100]:
    i===356?[d,101,price+1,100,price,400]:[d,price,price+1,price-1,price,v]);
}
test('3BO public result vs pinned prefix adapter, including 5%, half-volume and RS boundaries',()=>{
  for (const bars of [rally(),rally(105),rally(105.01),rally(108,200),rally(108,199)]) {
    const series={TEST:bars,OTHER:rally(102)};
    const raw=T.build({series,active:[{symbol:'TEST'},{symbol:'OTHER'}],latest:days.at(-1),version:'fixture'});
    const events=A.three(series).filter(x=>x.d===days.at(-1));
    assert.deepEqual(events.map(r=>[r.sym,r.age,r.rs,r.pro]),raw.rows.map(r=>[r.symbol,r.age,r.rs,r.pro]));
  }
  assert.equal(A.three({TEST:rally()}).at(-1).age,3);
});
test('All Swing predicates and next-open results on identical input. Appending future bars leaves signals unchanged',()=>{
  const bars=days.map((d,i)=>{
    const c=120+.13*i+3*Math.sin(i/10);
    return [d,c-.5,c+.7,c-.8,c,100000+i*10];
  });
  bars[310]=[days[310],160,168,159,167,220000];
  const proxy=SW.buildMarketProxy({TEST:bars});
  const a=A.daily('TEST',bars,proxy), f=SW.computeFeatures(bars,proxy);
  assert.equal(SW.STRATS.length,23);
  assert.ok(a.trades.length>0);
  for(const s of SW.STRATS) {
    const raw=SW.runSymbolStrategy('TEST',f,s,'rr3_40',180);
    assert.deepEqual(a.trades.filter(x=>x.id===s.key).map(x=>[x.d,x.entryDay,x.px,x.reason]),
      raw.map(x=>[x.d_sig,x.d_in,x.exitPx,x.reason]));
  }
  const pre=bars.slice(0,318);
  assert.deepEqual(A.daily('TEST',pre,SW.buildMarketProxy({TEST:pre})).events,
    a.events.filter(x=>x[1]<=pre.at(-1)[0]));
});
test('VCP exact thresholds, no substitute. Collision stop first, gap fills at open',()=>{
  const f={hh252:[101],hh10:[100],ll10s:[97],atr:[1],clv:[.55],c:[101],sma200Rising:[1],
    uptrend:[1],v:[131],vavg:[100]};
  const s=SW.STRATS.find(s=>s.key==='vcp');
  assert.deepEqual(s.fn(f,0),{ok:true,stop:96.7,pivot:100});
  for(const [k,v] of [['ll10s',96.5],['clv',.549],['v',130],['sma200Rising',0],['c',105.01]])
    assert.ok(!s.fn({...f,[k]:[v]},0).ok);
  const tape={n:2,o:[100,87],l:[94,86],h:[116,97],c:[97,91]};
  const collision=SW.followExit(tape,0,95,'rr3_40');
  assert.equal(collision.px,95); assert.equal(collision.collision,true);
  tape.l[0]=96; tape.h[0]=104;
  assert.equal(SW.followExit(tape,0,95,'rr3_40').px,87);
});
test('Completed 5m decisions agree with original minute aggregation. Missing opening bars suppress hits',()=>{
  const day=days.at(-1), bars=days.slice(0,-1).map(d=>[d,100,110,90,100,200]);
  const r=E.reference(bars,E.periods(day,days));
  for(const c of [111,112,88,110]) {
    const minutes=new Map(Array.from({length:5},(_,i)=>[555+i,[100,113,87,c]]));
    const scan=E.scan(minutes,560,r);
    const result=A.five(day,days,bars,[[555,100,113,87,c,200]]);
    for (const mode of ['bull','bear']) assert.equal(result.hits[mode]?.t,scan[mode]?.first);
    assert.ok(!('wave' in result.hits));
  }
  assert.deepEqual(A.five(day,days,bars,[[560,100,113,87,112,200]]).hits,{});
});
test('ALPHA paper adapter replays archived observations, queues before filling, rejects mismatched versions',async()=>{
  const packs=['2023-03-01','2023-03-02'].map((d,i)=>{
    const version='a'.repeat(24), observedAt=d+'T19:00:00+05:30';
    return {observedAt,version,radar:{version,latest:d},charts:i?{TESTEQ:[[d,102,104,99,102,400000]]}:{},
      picks:{schema:2,session_date:d,generated_at_utc:observedAt,model_version:'ALPHA-PICKER-v2.4',
        data_status:'FRESH',market_regime:{label:'Strong'},technical_alpha:{picks:i?[]:[{
          symbol:'TESTEQ',primary_setup:'VCP',close:101,pivot:100,stop_ref:93,lifecycle:'Breakout',
          risk_pct:7,deliv20_pct:59,aturn20_cr:54,rs_pct:95}]}},
      ctx:{loaded:true,weather:{asOf:d,regimeLabel:'Strong',allowNewEntries:true,
        exposureCapPct:100,maxSlots:10,riskPerTradePct:.75}}};
  });
  const book=await A.alpha(packs);
  assert.equal(book.diagnostics[0].pending,1);
  assert.equal(book.events[0].day,packs[1].radar.latest);
  assert.equal(book.events[0].price,102);
  await assert.rejects(A.alpha([{...packs[0],version:'b'.repeat(24)}]));
});
