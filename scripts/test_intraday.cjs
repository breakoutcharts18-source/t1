'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const E = require('./intraday_engine.js');
const F = require('./intraday_feed.cjs');
const rules = require('../data/sebi-rules.json');
const date='2026-12-31', prev='2026-12-30', start=E.midnight(date);
const r=E.reference([
  ['2026-11-30',100,110,90,100],['2026-12-24',100,106,94,100],[prev,100,104,96,100]
],{day:prev,week:['2026-12-24'],month:['2026-11-30']});
const tape=(n=30,price=100)=>new Map(Array.from({length:n},(_,i)=>[555+i,[price,price,price,price]]));
const ok=(mode,bar,ref=r,o=100)=>E.checks(mode,ref,o,bar).every(([,v])=>v);
test('Monthly R1/S1, daily Camarilla, weekly hurdle and both literal bearish sums',()=>{
  assert.deepEqual(r,{h:104,l:96,c:100,r1:110,s1:90,h4:104.4,l4:95.6,weekH4:106.6,daySum:210,weekSum:210});
  assert.equal(E.openLevel(r,105),109);
  assert.ok(ok('bull',{c:111}));
  assert.ok(ok('bear',{c:89}));
  assert.ok(!ok('bull',{c:110}));
  assert.ok(!ok('bear',{c:90}));
  assert.ok(!ok('bull',{c:111},{...r,c:110.01}));
  assert.ok(!ok('bear',{c:89},{...r,c:89.99}));
  assert.ok(!ok('bull',{c:111},{...r,weekH4:111}));
  assert.ok(!ok('bull',{c:111},{...r,h4:111}));
  assert.ok(!ok('bear',{c:89},{...r,weekSum:89}));
  assert.ok(ok('bear',{c:89},{...r,l4:89}));
  assert.ok(ok('bull',{c:111},r,107));
  assert.ok(!ok('bull',{c:111},r,108));
});
test('Prior calendar periods cross years and respect exchange holidays and missing bars',()=>{
  const dates=['2026-11-30','2026-12-01','2026-12-21','2026-12-24',prev,date];
  const p=E.periods('2027-01-01',dates);
  assert.equal(p.day,date);assert.deepEqual(p.month,dates.slice(1));assert.deepEqual(p.week,dates.slice(2,4));
  assert.equal(E.nextSession('2026-12-24',rules),'2026-12-28');
  const rows=dates.map(d=>[d,100,110,90,100,300]);
  const b=E.buildLevels({A:rows,B:rows,C:rows.slice(1)},['A','B'],date,'v',rules);
  assert.equal(b.sessions['2027-01-01'].rows.A.s1,90);
  assert.ok(!b.sessions['2027-01-01'].rows.C);
  assert.equal(E.reference(rows.filter(x=>x[0]!=='2026-12-21'),p),null);
  assert.equal(E.reference([...rows,['2027-01-01',105,9900,50,100]],p).r1,110);
});
test('09:15 IST anchor, strict bucket completeness, no future, synthetic, or bridged crosses',()=>{
  const m=tape(17);m.set(569,[100,112,97,111]);
  assert.equal(E.aggregate(m,3,569).length,4);
  assert.deepEqual(E.aggregate(m,5,570).at(-1),{t:570,o:100,h:112,l:97,c:111});
  assert.equal(E.scan(m,569,r).bull,null);
  assert.equal(E.scan(m,570,r).bull.first,570);
  assert.equal(E.scan(m,570,r).wave.first,570);
  m.delete(565);
  assert.equal(E.scan(m,572,r).bull,null);assert.equal(E.scan(m,572,r).wave,null);
  m.delete(555);assert.equal(E.scan(m,572,r),null);
  assert.equal(E.aggregate(tape(400),3,970).length,125);
  assert.equal(E.aggregate(tape(400),5,970).length,75);
});
test('Only close-to-close R1 crosses within the two inclusive windows qualify',()=>{
  for(const t of [570,645,765,885])assert.ok(ok('wave',{t,prev:110,c:111}));
  for(const t of [567,648,762,888])assert.ok(!ok('wave',{t,prev:110,c:111}));
  assert.ok(!ok('wave',{t:570,prev:111,c:112}));
  assert.ok(!ok('wave',{t:570,prev:null,c:112}));
  assert.ok(ok('wave',{t:570,prev:109,c:111},{...r,h:112})); // OR
  assert.ok(!ok('wave',{t:570,prev:109,c:111},{...r,h:112,c:110}));
});
test('Separate first/last matches survive a later reversal, with both Supertrend settings',()=>{
  const m=tape(60);
  for (let i=565;i<575;i++)m.set(i,[112,112,112,112]);
  m.set(584,[88,88,88,88]);m.set(614,[112,112,112,112]);
  const s=E.scan(m,615,r);
  assert.equal(s.bull.first,570); assert.equal(s.bull.t,615);
  assert.equal(s.bear.t,585);assert.equal(s.five.c,112);
  assert.equal(s.wave.t,615);assert.ok(s.wave.st13 && s.wave.st15);
  const a=Array.from({length:16},(_,i)=>({t:558+i*3,h:101,l:99,c:100}));
  assert.equal(E.supertrend(a,13,2.7)[11],null);
  assert.equal(E.supertrend(a,13,2.7)[12].value,105.4);
  assert.equal(E.supertrend(a,15,3)[14].value,106);
  assert.equal(E.scan(tape(),570,r).three.st13,null);
  assert.ok(E.scan(tape(),570,r,E.aggregate(tape(375),3,930)).three.st15);
});
test('Future, lagged and historical candles are distinct from latest delayed bars',()=>{
  const at=t=>start+t*60000;
  assert.equal(E.status(date,570,5,at(569)),'Invalid');
  assert.equal(E.status(date,570,5,at(574)),'Delayed');
  assert.equal(E.status(date,570,5,at(575)),'Stale');
  assert.equal(E.status(date,930,5,at(930)),'Historical');
  assert.equal(E.status(date,570,3,at(1800)),'Historical');
});
test('Match only non-expired NSE stock futures to their EQ underlying by key',()=>{
  const eq={segment:'NSE_EQ',instrument_type:'EQ',instrument_key:'NSE_EQ|X',trading_symbol:'M&M'};
  const f={segment:'NSE_FO',instrument_type:'FUT',underlying_type:'EQUITY',expiry:start+86400000,underlying_key:eq.instrument_key};
  assert.deepEqual(F.universe([eq,f,f],date),['M&M']);
  for (const v of [{expiry:start-1},{instrument_type:'CE'},{underlying_type:'INDEX'},{underlying_key:'NSE_EQ|Y'}])
    assert.deepEqual(F.universe([eq,{...f,...v}],date),[]);
});
test('Provider timestamp caps the feed. Wrong symbols, units, late data and duplicate minutes fail closed',()=>{
  const q={open:[],high:[],low:[],close:[]};
  const meta={symbol:'ABC.NS',regularMarketTime:start/1000+570*60,dataGranularity:'1m',currency:'INR',instrumentType:'EQUITY'};
  const result={meta,indicators:{quote:[q]},timestamp:[]};
  for (const [t,ohlc] of tape(20)) {
    result.timestamp.push(start/1000+t*60);Object.values(q).forEach((a,i)=>a.push(ohlc[i]));
  }
  const read=(patch={})=>F.parseChart({chart:{result:[{...result,meta:{...meta,...patch}}]}},'ABC',date,prev,r,start+580*60000);
  assert.equal(read().five.t,570);
  for (const v of [{symbol:'X.NS'},{dataGranularity:'5m'},{regularMarketTime:start/1000-600},{regularMarketTime:start/1000+590*60}])
    assert.equal(read(v),null);
  q.close[9]=null; assert.deepEqual(read().counts,[2,4]);
  result.timestamp[7]=result.timestamp[6];assert.equal(read(),null);
});
test('Partial updates retain original per-symbol times only in the same session and version',()=>{
  const base={schema:E.SCHEMA,version:'a',date,levels:{X:r}};
  const old={...base,rows:{X:{five:{t:575}},Y:{five:{t:555}}}};
  assert.deepEqual(F.combine({...base,rows:{X:{five:{t:570}}}},old).rows,{X:old.rows.X});
  assert.deepEqual(F.combine({...base,version:'b',rows:{}},old).rows,{});
  assert.deepEqual(F.combine({...base,date:'2027-01-01',rows:{}},old).rows,{});
});
test('A source change prefers Yahoo on equal timestamps without overwriting fresher fallback bars',()=>{
  const base={schema:E.SCHEMA,version:'a',date,levels:{X:r}};
  const growwFresh={five:{t:600},source:'Groww delayed'};
  const growwSame={five:{t:570},source:'Groww delayed'};
  const yahoo={five:{t:570},source:'Yahoo Finance'};
  assert.equal(F.combine({...base,rows:{X:yahoo}},{...base,rows:{X:growwSame}}).rows.X,yahoo);
  assert.equal(F.combine({...base,rows:{X:growwSame}},{...base,rows:{X:yahoo}}).rows.X,yahoo);
  assert.equal(F.combine({...base,rows:{X:yahoo}},{...base,rows:{X:growwFresh}}).rows.X,growwFresh);
  assert.equal(F.combine({...base,rows:{X:growwFresh}},{...base,rows:{X:yahoo}}).rows.X,growwFresh);
});
test('NSE minute timestamps are IST wall times and require a later minute before triggering',()=>{
  const wall=t=>start+(330+t)*60000+59000;
  const bars=Array.from({length:16},(_,i)=>({time:wall(555+i),open:100,high:112,low:99,close:i===14?111:100}));
  const read=(a,until)=>F.parseNse(a,date,prev,r,start+until*60000);
  assert.equal(read(bars,570).wave,null);
  assert.equal(read(bars,571).wave.t,570);
  assert.equal(read(bars,571).five.t,570);
  assert.equal(read(bars.slice(1),571),null);
  assert.equal(read([...bars,bars[0]],571),null);
});
test('Delayed cash chart requires real OHLC, contiguous minutes and same-day confirmation',()=>{
  const candles=Array.from({length:16},(_,i)=>[start/1000+(555+i)*60,100,112,99,i===14?111:100,200]);
  const read=bars=>F.parseGroww({candles:bars},date,prev,r,start+600*60000);
  assert.equal(read(candles).wave.t,570);
  assert.equal(read(candles.slice(0,15)).wave,null);
  assert.equal(read(candles.map(row=>row.slice(0,2))),null);
  assert.equal(read(candles.filter((_,i)=>i!==12)).wave,null);
  assert.equal(read(candles.map(([t,...rest])=>[t-86400,...rest])),null);
});

test('Yahoo Finance is tried before Groww and NSE, which only fill missing symbols',async()=>{
  const calls=[],data={rows:{}};
  await F.fillMissing(['YAHOO','FALLBACK'],data,[
    {name:'Yahoo Finance',read:async sym=>{
      calls.push('Yahoo Finance '+sym);
      return sym==='YAHOO'?{five:{t:570}}:null;
    }},
    {name:'Groww delayed',read:async sym=>{
      calls.push('Groww delayed '+sym);
      return {five:{t:570}};
    }},
    {name:'NSE Charting',read:async sym=>{
      calls.push('NSE Charting '+sym);
      return {five:{t:570}};
    }},
  ],{pause:async()=>{},concurrency:1,warn:()=>{}});
  assert.deepEqual(calls,[
    'Yahoo Finance YAHOO','Yahoo Finance FALLBACK','Groww delayed FALLBACK'
  ]);
  assert.equal(data.rows.YAHOO.source,'Yahoo Finance');
  assert.equal(data.rows.FALLBACK.source,'Groww delayed');
});

test('Runner-only charts use the actual qualifying buckets without leaking OHLC or reviving old rows',()=>{
  const candles=Array.from({length:16},(_,i)=>[start/1000+(555+i)*60,100,112,99,i===14?111:100,1]);
  const now=start+571*E.MIN;
  const row=F.parseGroww({candles},date,prev,r,now);
  const report={schema:E.SCHEMA,date,previous:prev,levels:{ABC:r},rows:{ABC:row},version:'a'.repeat(24),universe:1};
  const publicBefore=JSON.stringify(report);
  const temp=F.alertInput(report,now);
  assert.equal(temp.rows.ABC.frames.bull.length,3);
  assert.equal(temp.rows.ABC.frames.wave.length,5);
  assert.deepEqual(temp.rows.ABC.frames.bull.at(-1),{t:570,o:100,h:112,l:99,c:111});
  assert.equal(JSON.stringify(report),publicBefore);
  assert.doesNotMatch(publicBefore,/frames|"o":/);
  assert.equal(F.alertInput(JSON.parse(publicBefore),now),undefined);
  assert.equal(F.alertInput(report,start+575*E.MIN),undefined);
  assert.equal(F.alertInput(report,start+E.CLOSE*E.MIN),undefined);
});

test("Scheduled catch-up remains inside the same trading day",()=>{ assert.equal(F.collectionWindow(start+(E.OPEN-1)*E.MIN,rules),false); assert.equal(F.collectionWindow(start+E.OPEN*E.MIN,rules),true); assert.equal(F.collectionWindow(start+(E.CLOSE+128)*E.MIN,rules),true); assert.equal(F.collectionWindow(E.midnight("2027-01-02")+(E.OPEN+10)*E.MIN,rules),false); });
test("Empty catch-up fails closed without erasing prior data",()=>{
  assert.equal(F.noDataError(0,E.CLOSE,null,date),true);
  assert.equal(F.noDataError(0,E.OPEN+4,null,date),false);
  assert.equal(F.noDataError(0,E.OPEN+4,{date,rows:{ABC:{}}},date),true);
  assert.equal(F.noDataError(0,E.OPEN+4,{date:prev,rows:{ABC:{}}},date),false);
  assert.equal(F.noDataError(1,E.CLOSE,null,date),false);
});
