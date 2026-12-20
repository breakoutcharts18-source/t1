'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const Swing=require('./swing_engine.js'),T=require('./tradebook.js');
const html=fs.readFileSync('index.html','utf8');
const csvRows=vm.runInNewContext(html.split('\n').find(l=>l.startsWith('function csvRows('))+';csvRows');
const day=iso=>Swing.expected(new Date(iso));
assert.equal(day('2026-12-17T09:59Z'),'2026-12-16');
assert.equal(day('2026-12-17T10:00Z'),'2026-12-17');
assert.equal(day('2026-12-27T10:00Z'),'2026-12-24');
assert.equal(day('2026-11-08T10:15Z'),'2026-11-08');
assert.equal(day('2026-02-01T10:30Z'),'2026-02-01');
assert.equal(day('2026-01-15T10:30Z'),'2026-01-14');

const base={capital:100000,risk:.5,cap:20,entry:100,stop:98};
assert.equal(Swing.size(base).qty,200);
assert.equal(Swing.size({...base,limit:99}).qty,0);
assert.equal(Swing.size({...base,entry:101}).qty,166);
assert.equal(Swing.size({...base,held:100,avg:101}).qty,99);
assert.equal(Swing.size({...base,held:100,avg:101}).loss,498);
assert.equal(Swing.size({...base,held:200,avg:110}).qty,0);
assert(Swing.size({...base,entry:97}).error);
assert(Swing.size({...base,held:.5,avg:98}).error);
assert(Swing.opening({open:101,low:100,high:108,last:105},100,104).pass);
assert(!Swing.opening({open:101,low:99,high:108,last:105},100,104).pass);
assert(Swing.opening({open:105,low:110,high:108,last:105},100,104).error);
const bars=[];
for(let d=new Date('2024-01-01T00:00Z');bars.length<300;d.setUTCDate(d.getUTCDate()+1)){
  if(d.getUTCDay()===0||d.getUTCDay()===6)continue;
  bars.push([d.toISOString().slice(0,10),100,101,99,100,500000]);
}
assert(Swing.setupsAt(bars).three);
const wide=structuredClone(bars);wide.at(-6)[4]=104;
assert(!Swing.setupsAt(wide).three);
const reclaim=structuredClone(bars);
reclaim.at(-8).splice(1,4,100,125,99,120);
reclaim.at(-1).splice(1,4,100,104,99,103);
assert(Swing.setupsAt(reclaim).seed);
const pull=structuredClone(bars);
pull.at(-2).splice(1,4,100,125,99,120);
pull.at(-1).splice(1,4,115,116,100,111);
assert(Swing.setupsAt(pull).pull);
const a=structuredClone(bars);a.at(-6).splice(1,4,100,103,99,102);
a.at(-1).splice(1,4,100,106,99,104);
// One intervening close below the breakout voids a later recovery.
assert.equal(Swing.enrich(a).held,0);
for(let i=a.length-5;i<a.length-1;i++)a[i].splice(1,4,101,102,99,101);
const s=Swing.enrich(a);
assert.equal(s.cross,1);assert.equal(s.held,1);
const latest=a.at(-1)[0];
const rows=Array.from({length:31},(_,i)=>({quality:true,symbol:'TEST',industry:'Test group',date:latest,stale:i===0,rs:95}));
Swing.attach(rows,{TEST:a},false);
const market=Swing.breadth(rows,latest);
assert.equal(market.eligible,30);assert.equal(market.today.p20,100);
assert.equal(market.stats[252].hi,30);assert.equal(market.groups[0].leaders,30);
assert.equal(market.state,'Broad strength');
assert.equal(Swing.breadth(rows.slice(1,3),latest).state,'Limited sample');
// 30-session condition history: newest session must agree with the card, older flat sessions are Mixed.
assert.equal(market.conditions.length,30);
assert.equal(market.conditions[0].d,latest);
assert.equal(market.conditions[0].state,market.state);
assert.equal(market.conditions[10].state,'Mixed breadth');
assert(market.conditions.every((c,i,l)=>!i||l[i-1].d>c.d));
assert.equal(Swing.breadth(rows.slice(1,3),latest).conditions.every(c=>c.state==='Limited sample'),true);
const falling=structuredClone(bars);
falling.at(-6).splice(1,4,101,106,100,105);
falling.at(-1).splice(1,4,100,101,90,91);
Swing.attach(rows,{TEST:falling},false);
const crash=Swing.breadth(rows,latest);
assert.equal(crash.state,'Weak breadth');assert.equal(crash.conditions[0].state,'Weak breadth');
const rp=structuredClone(bars.slice(0,25));rp[21][3]=99.5;rp[22].splice(1,4,95,96,93,95);
const simulation=Swing.replay(rp,'ready',prefix=>({ready:prefix.length===21}),0,2);
assert.equal(simulation.logs[0].reason,'Gap');assert.equal(simulation.logs[0].r,-5);
assert.equal(simulation.logs[0].signal,rp[20][0]);assert.equal(simulation.logs[0].entry,rp[21][0]);
assert.equal(Swing.replay(rp,'ready',()=>({ready:true}),0,.5).n,0);

const columns='symbol,isin,trade_date,exchange,segment,trade_type,quantity,price,trade_id,order_id,order_execution_time';
function trade(id,day,q,p,order=id){
  const date='2026-11-0'+day;
  return ['TEST','INE000000001',date,'NSE','EQ',q>0?'buy':'sell',Math.abs(q),p,id,order,date+'T09:20:0'+id].join(',');
}
const file=[columns,trade(1,2,10,100),trade(2,3,-5,110),trade(3,4,-5,114),
  trade(4,5,10,100),trade(5,5,-10,98),trade(6,6,10,110)].join('\n');
const {fills}=T.parse(csvRows(file));
const result=T.cycles(T.merge(fills,fills));
assert.equal(result.closed.length,2);
assert.equal(result.open[0].qty,10);
assert.equal(result.closed[0].gross,120);assert.equal(result.closed[0].partial,true);
assert(result.closed[0].net<120);assert.equal(result.closed[1].attempt,2);
assert(result.closed[1].intraday);assert.equal(result.closed[1].gross,-20);
assert.equal(T.cycles(fills.slice(1)).unknown.length,1);
assert.throws(()=>T.merge(fills,[{...fills[0],price:80}]),/Conflicting/);
assert.throws(()=>T.parse(csvRows(file.replace('09:20:01','29:20:01'))),/Invalid/);
assert.throws(()=>T.parse(csvRows(file.replaceAll('INE','INF'))),/No eligible/);
const pnl=Swing.summary([120,-20,0,-50,100]);
assert.equal(pnl.dd,70);assert.equal(pnl.pf,220/70);assert.equal(pnl.wins,2);
assert.equal(pnl.flat,1);assert.equal(pnl.rate,40);assert.equal(pnl.avg,30);
assert.equal(Swing.summary([]).pf,null);
console.log('Session checks, breadth, setups, sizing, replay and equity journal passed.');
