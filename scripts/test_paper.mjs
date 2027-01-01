import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {generateKey,keys,seal,unseal} from '../ui/paper/lock.mjs';
import {advance,empty,mark} from './paper/books.mjs';
import {dailyPanel} from './paper/charts.mjs';
import {paperHistories} from './paper/source.mjs';
import {observeTriggers} from './paper/triggers.mjs';
import {telegram,pair} from './paper/telegram.mjs';
import {connect,gitRunner,LedgerOpenError} from './paper/store.mjs';
import brain from './lab_brain.js';

const a='2026-12-28', b='2026-12-29', c='2026-12-30', d='2026-12-31';
const time = (day,t='19:00') => Date.parse(day+'T'+t+':00+05:30');
const base = () => empty(time(a));
const version = '1'.repeat(24);
const pos = (day,sym='SWINGEQ') => ({sym,d_in:day,sh:4,entry:100,initialStop:93,markPx:103});
const signal = {symbol:'TESTEQ',primary_setup:'VCP',close:101,pivot:100,stop_ref:93,lifecycle:'Breakout',
  risk_pct:7,deliv20_pct:59,aturn20_cr:54,rs_pct:95};
function input(day,{open=[],fills=[],signals=[],bar,regime='Strong'}={}) {
  const stamp = new Date(time(day)-1000).toISOString();
  const radar = {schema:1,version,latest:day,provenance:{latest_session:day}};
  const swing = {schema:1,version,simCombo:'vcp|rr3_40',latest:day,lastDate:day,mktUpNow:true,
    mktUpKnown:true,generatedAt:stamp,simOpenCount:open.length,portFiltered:{openPositions:open,fills},
    signals:[{sym:'NEVER'}],openTrades:[pos(day,'NEVER')]};
  const picks = {schema:2,market_regime:{label:regime,pct_abv20:62,pct_abv50:70,pct_abv200:60,chg_abv20_5d_pp:2},
    data_status:'FRESH',session_date:day,generated_at_utc:stamp,technical_alpha:{picks:signals}};
  const ctx = {...brain.getContext(picks),loaded:true};
  return {radar,swing,picks,ctx,charts:new Map(bar ? [['TESTEQ',[[day,...bar]]]] : [])};
}
const step = (state,day,options) => advance(state,input(day,options),time(day));

test('Swing baseline is silent, fills are unique, disappearance alone never sells',()=>{
  const state=step(base(),a,{open:[pos(a,'CARRY')]});
  assert.equal(state.events.length,0);
  assert.ok(state.swing.open[0].carry);
  step(state,b,{open:[pos(b)]});
  step(state,b,{open:[pos(b)]});
  assert.equal(state.swing.open.length,2);
  assert.deepEqual(state.events.map(x=>x.side),['BUY']);
  const sale = {...pos(b),d_out:c,exitPx:109,reason:'Target',netPnl:32,netPct:8};
  step(state,c,{fills:[{...sale,sh:5}]});
  assert.equal(state.events.length,1);
  step(state,d,{fills:[sale]});
  assert.deepEqual(state.events.map(x=>x.side),['BUY','SELL']);
  assert.equal(state.events[1].regime,'Uptrend');
  assert.equal(state.events[1].day,c);
  assert.deepEqual(state.events.map(e=>e.chartVersion),[version,version]);
  assert.equal(state.events[1].net,32);
});
test('Finished sessions only, consistent versions, no strategy switch or rollback',()=>{
  for(const now of [time(a),time(b,'15:00'),time(c,'16:00')]) {
    const state=advance(base(),input(b,{open:[pos(b)]}),now);
    assert.equal(state.swing.date,undefined);
  }
  const state = step(base(),a);
  const x = input(b,{open:[pos(b)]});
  x.swing.version='wrong';
  advance(state,x,time(b));
  x.swing.version=version;
  x.swing.simCombo='other';
  advance(state,x,time(b));
  assert.equal(state.swing.date,a);
  assert.equal(state.alpha.date,b);
  step(state,a);
  assert.equal(state.alpha.date,b);
  assert.equal(state.events.length,0);
});
test('ALPHA reserves, fills on a verified next open and exits with charges',()=>{
  const state=step(base(),a,{signals:[signal]});
  assert.equal(state.alpha.pending.length,1);
  assert.equal(state.events.length,0);
  step(state,b,{bar:[102,106,99,104,3000]});
  assert.ok(state.alpha.open[0].qty>0);
  assert.equal(state.events[0].price,102);
  step(state,c,{bar:[99,100,89,91,5000]});
  step(state,c,{bar:[99,100,89,91,5000]});
  assert.deepEqual(state.events.map(x=>x.side),['BUY','SELL']);
  assert.equal(state.events[1].reason,'Stop Hit');
  assert.deepEqual(state.events.map(e=>e.chartVersion),[version,version]);
  assert.ok(state.events[1].net < 0);
  assert.equal(state.events[1].regime,'Strong');
});
test('ALPHA blocks watchlist, weak market, missed open, bad bar, chase, stop and gap',()=>{
  for(const opts of [{signals:[signal],regime:'Weak'},{signals:[{...signal,lifecycle:'Pre-Breakout'}]}])
    assert.equal(step(base(),a,opts).alpha.pending.length,0);
  const late = advance(base(),input(a,{signals:[signal]}),time(b,'10:00'));
  assert.equal(late.alpha.pending.length,0);
  for(const bar of [null,[105,112,101,106,100],[91,98,89,95,100],[100,102,95,99,0],[100,88,98,99,1]]) {
    const state=step(base(),a,{signals:[signal]});
    step(state,b,{bar});
    assert.equal(state.events.length,0);
  }
  const state=step(base(),a,{signals:[signal]});
  step(state,c,{bar:[102,106,99,104,3000]});
  assert.equal(state.events.length,0);
});
test('Missing ALPHA candle cannot cause a sale or a replacement entry',()=>{
  const state=step(base(),a,{signals:[signal]});
  step(state,b,{bar:[102,106,99,104,3000]});
  const x=input(c,{signals:[{...signal,symbol:'ZZZ'}]});
  x.picks.recently_invalidated=[{symbol:'TESTEQ',close:4}];
  advance(state,x,time(c));
  assert.equal(state.events.length,1);
  assert.equal(state.alpha.pending.length,0);
  assert.ok(state.alpha.open[0].unverified);
});
test('Delayed observations must be fresh, and never change a position',()=>{
  const state=step(base(),a,{open:[pos(a)]});
  const now=time(b,'11:00');
  const feed=ms=>({schema:'t1-live-quotes-v1',sessionDate:b,quotes:{SWINGEQ:[80,0,0,0,0,0,ms/1000]}});
  for(const ms of [now+1000,now-7*60000,time(a)]) mark(state,feed(ms),now);
  assert.deepEqual(state.marks,{});
  mark(state,feed(now-30000),now);
  assert.equal(state.marks.SWINGEQ.price,80);
  assert.equal(state.swing.open.length,1);
  assert.equal(state.events.length,0);
});
test('Fresh next-session pivot crossings queue one observation-only alert per lab',()=>{
  const state=base(), now=time(b,'10:00');
  const picks={session_date:a,technical_alpha:{picks:[{symbol:'TESTEQ',primary_setup:'VCP',
    lifecycle:'Pre-Breakout',close:98,pivot:100,stop_ref:92}]}};
  const swing={lastDate:a,signals:[{sym:'SWINGEQ',trigger:100,close:99,stop:92}],
    forming:[{sym:'FORMEQ',trigger:100,close:98,stop:92}]};
  const quotes=Object.fromEntries(['TESTEQ','SWINGEQ','FORMEQ'].map(symbol=>[symbol,{
    price:101,timestamp:new Date(now-30000),source:'Yahoo',delayed:true
  }]));
  const emitted=observeTriggers(state,{picks,swing,quotes},now);
  assert.deepEqual(emitted.map(e=>`${e.lab}|${e.symbol}`),[
    'ALPHA|TESTEQ','Swing|SWINGEQ','Swing|FORMEQ'
  ]);
  assert.ok(emitted.every(e=>e.side==='TRIGGER' && e.channelDelivery==='history only'));
  assert.equal(observeTriggers(state,{picks,swing,quotes},now).length,0,'Repeat scan must not duplicate alerts');
  assert.equal(state.events.length,3,'Observation alerts do not create or alter simulated fills');
});
test('Live trigger observations reject stale quotes, chase extensions and wrong sessions',()=>{
  const now=time(b,'10:00');
  const picks={session_date:a,technical_alpha:{picks:[{symbol:'TESTEQ',lifecycle:'Pre-Breakout',
    close:98,pivot:100,stop_ref:92}]}};
  const swing={lastDate:a,signals:[],forming:[]};
  const state=base();
  assert.equal(observeTriggers(state,{picks,swing,quotes:{TESTEQ:{
    price:101,timestamp:new Date(now-7*60000),source:'Yahoo',delayed:true
  }}},now).length,0);
  assert.equal(observeTriggers(state,{picks,swing,quotes:{TESTEQ:{
    price:104,timestamp:new Date(now-30000),source:'Yahoo',delayed:true
  }}},now).length,0);
  assert.equal(observeTriggers(state,{picks,swing,quotes:{TESTEQ:{
    price:101,timestamp:new Date(now-30000),source:'Yahoo',delayed:true
  }}},time(c,'10:00')).length,0);
});
test('Private history needs the original key, fresh nonce and authentic data',async()=>{
  const secret=generateKey(), k=await keys(secret);
  assert.equal((await keys(secret)).command,k.command);
  assert.ok(!k.command.includes(secret));
  const x=await seal(base(),k.aes),y=await seal(base(),k.aes);
  assert.notDeepEqual(x,y);
  assert.deepEqual(await unseal(x,k.aes),base());
  await assert.rejects(unseal(x,(await keys(generateKey())).aes));
  await assert.rejects(keys('abc'));
  x[20]^=1;
  await assert.rejects(unseal(x,k.aes));
});
test('Real orphan git writes, restores, no-op, no plaintext and failed concurrent write',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'t1-paper-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=gitRunner(dir);
  git(['init','-q','--bare','origin.git']);
  git(['init','-q']);
  git(['remote','add','origin',join(dir,'origin.git')]);
  const key=(await keys(generateKey())).aes;
  const first=await connect(key,time(a),git);
  first.state.telegram.chat='sensitive-example';
  await first.save(first.state);
  const sha=()=>git(['ls-remote','origin','refs/heads/paper-data']).toString().split(/\s/)[0];
  const before=sha();
  assert.equal(git(['ls-tree','--name-only',before]).toString().trim(),'ledger.bin');
  assert.ok(!git(['show',before+':ledger.bin']).includes('sensitive-example'));
  const restored=await connect(key,time(b),git);
  assert.deepEqual(restored.state,first.state);
  await restored.save(restored.state);
  assert.equal(sha(),before);
  await assert.rejects(connect((await keys(generateKey())).aes,time(b),git),LedgerOpenError);
  first.state.status.alpha='newer';
  await first.save(first.state);
  restored.state.status.alpha='other';
  await assert.rejects(restored.save(restored.state));
  assert.equal((await connect(key,time(b),git)).state.status.alpha,'newer');
  await assert.rejects(connect(key,time(b),()=>{throw Object.assign(Error(),{status:128});}));
});
const privateMsg={chat:{type:'private',id:123},from:{id:123},date:time(a)/1000,text:'/start sample'};
const stub=(message,send) => ({id:'654321',post:async (method,body)=>method==='getUpdates'
  ? {result:[{message}]} : send(body)});
test('Pair only with fresh matching private command and never silently rebind',async()=>{
  const state=base();
  for(const m of [{text:'/start'},{chat:{type:'group',id:123}},{from:{id:21}},{date:0},{forward_origin:{}}]) {
    await pair(state,stub({...privateMsg,...m}),privateMsg.text,time(a));
    assert.ok(!state.telegram.chat);
  }
  await pair(state,stub(privateMsg),privateMsg.text,time(a));
  assert.equal(state.telegram.chat,123);
  await pair(state,{id:'111111'},privateMsg.text,time(a));
  assert.equal(state.telegram.status,'Bot ID changed · delivery paused');
  assert.equal(state.telegram.bot,'654321');
});
test('A transient chart failure retries without dropping or duplicating the order',()=>{
  const state=step(base(),a,{signals:[signal]});
  const missing=input(b);
  missing.charts.set('TESTEQ',null);
  advance(state,missing,time(b));
  assert.equal(state.alpha.pending.length,1);
  assert.match(state.status.alpha,/retry/);
  step(state,b,{bar:[101,104,99,104,2000]});
  step(state,b,{bar:[101,104,99,104,2000]});
  assert.equal(state.events.length,1);
  assert.equal(state.events[0].price,101);
});

test('First-run diagnostics distinguish key format from storage errors without logging inputs',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'t1-paper-check-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const token='123456:'+'x'.repeat(32);
  const secret=generateKey();
  const {command}=await keys(secret);
  function check(key) {
    const result=spawnSync(process.execPath,[fileURLToPath(new URL('./paper/run.mjs',import.meta.url))],
      {cwd,encoding:'utf8',env:{PATH:process.env.PATH,GIT_CEILING_DIRECTORIES:tmpdir(),
        T1_PAPER_KEY:key,T1_PAPER_BOT_TOKEN:token}});
    const logs=result.stdout+result.stderr;
    for(const value of [secret,command,token,cwd]) assert.ok(!logs.includes(value));
    assert.equal(result.status,1);
    return logs;
  }
  assert.match(check(command),/Invalid T1_PAPER_KEY format/);
  assert.match(check(token),/Invalid T1_PAPER_KEY format/);
  assert.match(check(' '+secret+'\r\n'),/Cannot read paper-data/);
});

import {checkChannel,activeChannel} from './paper/channel.mjs';

function channelHarness() {
  const state=base(),now=time(b),id=-1001234;
  state.telegram={chat:123,bot:'654321',status:'Paired',welcome:'sent',
    group:{chat:-456,topic:11,day:a,first:0,welcome:'sent'}};
  const tg={state,now,id,updates:[],sent:[],written:[],lookups:[],
    channel:{type:'channel',id,title:'Example channel',username:'DemoNews'},
    owner:{user:{id:123,is_bot:false},status:'creator'},
    admin:{user:{id:654321,is_bot:true},status:'administrator',can_post_messages:true}};
  tg.bot={id:'654321',post:async(method,body,photos=[])=>{
    if (method==='getUpdates') return {result:tg.updates};
    if (method==='getChat') {tg.lookups.push(body.chat_id);return {result:tg.channel};}
    if (method==='getChatMember') {
      assert.equal(body.chat_id,tg.id);
      assert.ok([123,654321].includes(body.user_id));
      return {result:body.user_id===123?tg.owner:tg.admin};
    }
    assert.ok(['sendMessage','sendMediaGroup','sendPhoto'].includes(method));
    assert.equal(body.chat_id,id);
    assert.equal(body.message_thread_id,undefined);
    assert.equal(body.protect_content,true);
    tg.sent.push({method,body,photos});
    if (tg.replies?.length) return tg.replies.shift();
    const msg={chat:{id,type:'channel'},message_id:tg.sent.length};
    return {result:photos.length>1?photos.map(()=>msg):msg};
  }};
  tg.msg=(i=1,fields={})=>({update_id:i,message:{
    date:Math.floor(tg.now/1000)-5,from:{id:123,is_bot:false},text:'/t1channel @DemoNews',
    chat:{type:'private',id:123},...fields}});
  tg.save=async s=>tg.written.push(structuredClone(s));
  tg.run=async(screensOnly=false,options={})=>checkChannel(state,tg.bot,tg.save,tg.now,{...options,screensOnly});
  tg.link=async()=>{tg.updates=[tg.msg()];await tg.run();tg.updates=[];};
  return tg;
}
test('Migration retires all outbound private and group queues without losing trades or pairing',async()=>{
  const tg=channelHarness(),t=tg.state.telegram;
  tg.state.events.push({symbol:'PRIVATE',net:-300,delivery:'queued',groupDelivery:'queued'});
  tg.updates=[tg.msg(1,{text:'/t1link@T1DemoBot',chat:{id:-456,type:'group'}})];
  await tg.run();
  assert.equal(t.chat,123);
  assert.equal(t.group,undefined);
  assert.equal(t.channel,undefined);
  assert.equal(tg.sent.length,0);
  assert.deepEqual(tg.state.events,[{symbol:'PRIVATE',net:-300,delivery:'stopped',groupDelivery:'stopped'}]);
  assert.match(t.channelCheck,/Waiting/);
  tg.updates=[tg.msg(2)];
  await tg.run();
  await tg.run();
  assert.equal(tg.sent.length,1);
  assert.match(tg.sent[0].body.text,/T1 connected/);
  assert.doesNotMatch(tg.sent[0].body.text,/PRIVATE|300/);
  assert.equal(tg.state.telegram.channel.first,1);
  assert.ok(tg.written.some(s=>s.telegram.channel?.welcome==='unknown'));
  assert.deepEqual(tg.lookups,['@demonews',tg.id]);
});
test('A channel requires a direct, current, exact command from the paired owner',async()=>{
  for (const patch of [{from:{id:999}},{from:{id:123,is_bot:true}},{date:0},{date:time(c)/1000},
    {text:'/t1link@T1DemoBot'},{text:'/t1channel -123'},{text:'/t1channel @DemoNews extra'},
    {chat:{type:'supergroup',id:-456}},{chat:{type:'channel',id:-789}},
    {chat:{type:'private',id:765}},{sender_chat:{}},{forward_origin:{}},{via_bot:{}},{edit_date:10}]) {
    const tg=channelHarness();
    tg.updates=[tg.msg(1,patch)];
    await tg.run();
    assert.ok(!tg.state.telegram.channel);
    assert.deepEqual(tg.sent,[]);
    assert.deepEqual(tg.lookups,[]);
  }
});
test('Check channel type, handle and both posting permissions before linking',async()=>{
  for (const mutate of [
    tg=>tg.channel.type='supergroup',tg=>tg.channel.type='group',tg=>tg.channel.type='private',
    tg=>tg.channel.id=123,tg=>tg.channel.username='AnotherChannel',tg=>tg.admin.can_post_messages=false,
    tg=>tg.admin.status='member',tg=>tg.admin.user.id=788,tg=>tg.owner.status='administrator',
    tg=>tg.owner.user.id=456,tg=>tg.owner.status='member',tg=>tg.admin=null,tg=>tg.channel=null
  ]) {
    const tg=channelHarness();mutate(tg);await tg.link();
    assert.ok(!tg.state.telegram.channel);
    assert.ok(tg.state.telegram.channelCheck);
    assert.deepEqual(tg.sent,[]);
  }
  const tg=channelHarness();
  Object.assign(tg.owner,{status:'administrator',can_post_messages:true});
  await tg.link();
  assert.equal(tg.sent.length,1);
});
test('Only future public trade fields reach one pinned channel. No duplicate cross-chat sends',async()=>{
  const tg=channelHarness(), {state}=tg;
  await tg.link();
  const buy={day:c,symbol:'FUTURE',lab:'Swing',qty:76431,price:100,side:'BUY',stop:90,
    strategy:'private setup',channelDelivery:'queued'};
  state.events.push(buy,{...buy,side:'SELL',price:80,net:-56232,reason:'Stop Hit'});
  tg.now=time(c);
  tg.updates=[tg.msg(2,{text:'/t1channel @OtherName'})];
  await tg.run(true);
  assert.equal(tg.sent.length,1);
  await tg.run();
  await tg.run();
  assert.equal(tg.sent.length,2);
  const text=tg.sent[1].body.text;
  assert.match(text,/PAPER BUY · Swing · FUTURE/);
  assert.match(text,/Initial stop ₹90/);
  assert.match(text,/Stop Hit/);
  assert.doesNotMatch(text,/76431|56232|private setup|Net|P&L/);
  assert.equal(buy.channelDelivery,'sent');
  assert.equal(state.telegram.channel.chat,tg.id);
  assert.ok(tg.written.some(s=>s.events[0]?.channelDelivery==='unknown'));
});
test('Recheck permissions, handle ownership and pending unlink before any paper delivery',async()=>{
  for (const mutate of [
    tg=>tg.owner.status='left',tg=>tg.admin.can_post_messages=false,tg=>tg.channel.id=-888,
    tg=>tg.channel.type='supergroup',tg=>tg.updates=null,tg=>tg.bot.id='111111',
    tg=>tg.updates=Array.from({length:100},(_,i)=>tg.msg(i+2,{text:'x'})),
    tg=>tg.updates=[tg.msg(2,{text:'/t1unlink'})]
  ]) {
    const tg=channelHarness();await tg.link();
    tg.state.events.push({side:'BUY',day:c,symbol:'HELD',price:50,channelDelivery:'queued'});
    mutate(tg);
    await tg.run();
    assert.equal(tg.sent.length,1);
    assert.ok(!activeChannel(tg.state,tg.bot));
  }
});
test('Durable receipt before Telegram. Retry only explicit failures. No private fallback on timeout',async()=>{
  for (const outcome of [null,{code:429,retry:60},{result:{chat:{type:'private',id:123},message_id:99}}]) {
    const tg=channelHarness();tg.replies=[outcome];await tg.link();
    await tg.run();
    assert.equal(tg.sent.length,1);
    tg.now+=61000;await tg.run();
    assert.equal(tg.sent.length,outcome?.retry?2:1);
    assert.equal(tg.state.telegram.channel.welcome,outcome?.retry?'sent':'unknown');
  }
  const tg=channelHarness();
  tg.save=async state=>{if (state.telegram.channel?.welcome==='unknown') throw Error('save');};
  await assert.rejects(tg.link(),/save/);
  assert.deepEqual(tg.sent,[]);
  const real=telegram('123456:'+'x'.repeat(32),async()=>{throw Error('private');});
  assert.equal(await real.post('sendMessage',{chat_id:-900}),null);
  let sent=false;
  const guard=telegram('123456:'+'x'.repeat(32),async()=>{sent=true;});
  await guard.post('sendPhoto',{chat_id:123});
  assert.equal(sent,false);
});
test('Unlink supersedes an earlier link request and never revives previous chats',async()=>{
  const tg=channelHarness();
  tg.updates=[tg.msg(1),tg.msg(2,{text:'/t1unlink'})];
  await tg.run();await tg.run();
  assert.deepEqual(tg.sent,[]);
  assert.ok(!tg.state.telegram.channel && !tg.state.telegram.group);
});

import {matches,notifyScreens,caption,renderCharts} from './paper/screens.mjs';
import feed from './intraday_feed.cjs';

const morning=time(d,'09:31');
function example(date=d,previous=c) {
  const now=time(date,'09:31');
  const ref={h:104,l:96,c:100,r1:110,s1:90,h4:104.4,l4:95.6,weekH4:106.6,daySum:210,weekSum:210};
  function row(close) {
    const candles=Array.from({length:16},(_,i)=>[
      time(date,'09:15')/1000+i*60,100,i===14?Math.max(101,close):101,i===14?Math.min(99,close):99,i===14?close:100,1
    ]);
    return feed.parseGroww({candles},date,previous,ref,now);
  }
  return feed.alertInput({schema:'t1-intraday-v1',date,previous,version,universe:2,
    levels:{'M&M':ref,ZED:ref},rows:{'M&M':row(111),ZED:row(89)}},now);
}

async function screenHarness(){
  const tg=channelHarness();
  await tg.link();
  tg.sent=[];
  tg.state.events=[{strategy:'PRIVATE',qty:7819,net:12401}];
  tg.now=morning;
  tg.alerts=matches(example(),morning);
  tg.notify=async(render=list=>list.map(()=>Buffer.from('image')))=>
    notifyScreens(tg.state,tg.bot,tg.save,tg.alerts,()=>tg.now,render);
  return tg;
}
test('Confirm the three real T1 screens from the same candles and expire each at its own boundary',()=>{
  const data=example(), hits=matches(data,morning);
  assert.deepEqual(hits.map(x=>x.mode),['bull','wave','bear']);
  assert.deepEqual(hits.map(x=>x.width),[5,3,5]);
  assert.equal(matches(data,time(d,'09:32')).length,3);
  assert.deepEqual(matches(data,time(d,'09:33')).map(x=>x.mode),['bull','bear']);
  const text=caption(hits,morning);
  for (const s of ['SCREEN ALERT','Delayed','M&M','ZED','09:30','IST','₹111.00','1m 0s old','R1 breakout','R1 waves','S1 breakdown'])
    assert.ok(text.includes(s));
  for (const badTime of ['09:29','09:35','15:30','19:20']) assert.deepEqual(matches(data,time(d,badTime)),[]);
  assert.deepEqual(matches(example('2026-12-25','2026-12-24'),time('2026-12-25','09:31')),[]);
  assert.deepEqual(matches(data,time('2027-01-01','09:31')),[]);
  for (const patch of [{schema:'old'},{version:null},{previous:a},{previous:'invalid'},{rows:null},
    {fetchedAt:new Date(morning+1).toISOString()},{fetchedAt:'invalid'}])
    assert.deepEqual(matches({...data,...patch},morning),[]);
  for (const mutate of [
    row=>row.bull.first=565,row=>row.bull.t=575,row=>row.five.c=112,
    row=>row.frames.bull.at(-1).h=99,row=>row.frames.bull.at(-1).c=110,row=>row.frames.bull.pop(),
    row=>row.frames.bull[0].t=569,(_,r)=>r.weekH4=113
  ]) {
    const report=example();
    mutate(report.rows['M&M'],report.levels['M&M']);
    assert.ok(!matches(report,morning).some(x=>x.mode==='bull'));
  }
  data.rows['M&M'].frames.wave.splice(-2,1);
  assert.ok(!matches(data,morning).some(x=>x.mode==='wave'));
});
test('Only one verified channel gets a fresh album. A repeat is silent and books stay intact',async()=>{
  const tg=await screenHarness(),before=structuredClone(tg.state);
  await tg.notify();await tg.notify();
  assert.equal(tg.sent.length,1);
  const {method,body,photos}=tg.sent[0];
  assert.equal(body.chat_id,tg.id);
  assert.equal(method,'sendMediaGroup');
  assert.equal(photos.length,3);
  assert.doesNotMatch(JSON.stringify(body),/PRIVATE|7819|12401|net|qty|strategy/);
  assert.ok(tg.written.some(s=>s.telegram.channel?.screens?.seen['M&M|bull']==='unknown'));
  assert.equal(tg.state.telegram.channel.screens.seen['M&M|wave'],'sent');
  assert.equal(tg.state.telegram.channel.screens.status,'Charts sent');
  assert.deepEqual({...tg.state,telegram:before.telegram},before);
  tg.now=time('2027-01-01','09:31');
  tg.alerts=matches(example('2027-01-01',d),tg.now);
  await tg.notify();
  assert.equal(tg.sent.length,2);
});
test('No replay for ambiguous uploads or expired candles. Retry explicit rejection only while fresh',async()=>{
  const tg=await screenHarness();
  tg.replies=[null];
  await tg.notify();await tg.notify();
  assert.equal(tg.sent.length,1);
  assert.equal(tg.state.telegram.channel.screens.status,'unknown');
  const retry=await screenHarness();
  retry.replies=[{code:429,retry:60}];
  await retry.notify();await retry.notify();
  assert.equal(retry.sent.length,1);
  retry.now+=61000;await retry.notify();
  assert.equal(retry.sent.length,2);
  const slow=await screenHarness();
  slow.save=async()=>{slow.now+=300000;};
  await slow.notify();
  assert.deepEqual(slow.sent,[]);
  const failed=await screenHarness();
  failed.save=async()=>{throw Error('no write');};
  await assert.rejects(failed.notify(),/no write/);
  assert.deepEqual(failed.sent,[]);
});
test('An old private or group route, a missing current check or revoked channel cannot get charts',async()=>{
  for (const mutate of [
    t=>delete t.channel,t=>t.channel.type='group',t=>t.channel.chat=123,t=>t.channel.chat=-444,
    t=>t.channel.welcome='unknown',t=>t.channel.screensEnabled=false,t=>t.channel.since=morning,
    t=>t.channelCheck='paused',t=>t.bot='999999',t=>t.status='Not paired'
  ]) {
    const tg=await screenHarness();mutate(tg.state.telegram);
    await tg.notify();
    assert.deepEqual(tg.sent,[]);
  }
  const tg=await screenHarness();
  await notifyScreens(structuredClone(tg.state),tg.bot,tg.save,tg.alerts,()=>morning);
  tg.updates=[tg.msg(2,{text:'/t1unlink'})];
  await tg.run(true);await tg.notify();
  assert.deepEqual(tg.sent,[]);
});
test('A definite media rejection or renderer failure can only fall back to the same channel',async()=>{
  const tg=await screenHarness();
  tg.alerts=tg.alerts.slice(0,1);
  tg.replies=[{code:403,retry:300}];
  await tg.notify();await tg.notify();
  assert.deepEqual(tg.sent.map(x=>x.method),['sendPhoto','sendMessage']);
  assert.match(tg.sent[1].body.text,/SCREEN ALERT/);
  assert.equal(tg.state.telegram.channel.screens.status,'Text sent');
  const fallback=await screenHarness();
  await fallback.notify(()=>{throw Error('renderer');});
  assert.deepEqual(fallback.sent.map(x=>x.method),['sendMessage']);
});
test('Only private owner commands control the channel and re-enabling never replays a past candle',async()=>{
  const tg=await screenHarness(),t=tg.state.telegram;
  tg.updates=[tg.msg(2,{text:'/t1screensoff',chat:{type:'group',id:-456}}),tg.msg(3,{text:'/t1screensoff',from:{id:789}})];
  await tg.run(true);assert.notEqual(t.channel.screensEnabled,false);
  tg.updates=[tg.msg(4,{text:'/t1screensoff'})];
  await tg.run(true);await tg.notify();assert.equal(t.channel.screensEnabled,false);
  tg.updates=[tg.msg(5,{text:'/t1screenson'})];
  await tg.run(true);await tg.notify();assert.equal(t.channel.screensEnabled,true);
  assert.deepEqual(tg.sent,[]);
});
test('Real PNGs form a multipart channel album, with a single caption and no external chart URL',async()=>{
  const hits=matches(example(),morning);
  const photos=renderCharts(hits);
  assert.equal(photos.length,3);
  for (const file of photos) {
    assert.equal(file.readUInt32BE(16),1200);
    assert.equal(file.readUInt32BE(20),800);
  }
  const big=Array.from({length:41},(_,i)=>({...hits[0],symbol:'BIG'+i}));
  const pages=renderCharts(big);
  assert.equal(pages.length,10);
  assert.equal(pages[0].readUInt32BE(20),3200);
  assert.ok(caption(big,morning).length<=1024);
  assert.match(caption(big,morning),/more matches/);
  const calls=[];
  const tg=telegram('123456:'+'x'.repeat(30),async(url,request)=>{
    calls.push([url.split('/').at(-1),request.body]);
    return Response.json({ok:true,result:{}});
  });
  const payload={chat_id:-1,caption:caption(hits,morning),protect_content:true};
  await tg.post('sendPhoto',payload,photos.slice(0,1));
  await tg.post('sendMediaGroup',payload,photos);
  assert.equal(calls[0][1].get('photo').type,'image/png');
  assert.equal(calls[0][1].get('caption'),payload.caption);
  const form=calls[1][1], media=JSON.parse(form.get('media'));
  assert.equal(form.get('message_thread_id'),null);
  assert.equal(form.get('protect_content'),'true');
  assert.equal(form.get('caption'),null);
  assert.equal(media[0].caption,payload.caption);
  assert.equal(media[1].caption,undefined);
  for (const [i,item] of media.entries()) {
    assert.equal(item.media,'attach://chart'+i);
    assert.equal(form.get('chart'+i).size,photos[i].length);
  }
});

const paperEvent=(lab='Swing',side='BUY',symbol='SWINGEQ')=>({lab,side,symbol,day:c,price:101,stop:90,
  chartVersion:version,channelDelivery:'queued',strategy:'Private setup',reason:'Private reason',net:-76431,qty:62857});
const dailyRows=[a,b,c,d].map((day,i)=>[day,101,108,96,102+i,4000]);

test('Daily candles and SMA stop at the confirmed trade date, including late exits',()=>{
  const e=paperEvent('Swing','SELL');
  const series=Array.from({length:80},(_,i)=>[
    new Date(Date.parse(c)-(78-i)*86400000).toISOString().slice(0,10),100+i,102+i,99+i,101+i,2000
  ]);
  const panel=dailyPanel(e,series);
  assert.equal(panel.bars.length,50);
  assert.equal(panel.bars[0].sma,120.5);
  assert.equal(panel.bars.at(-1).sma,169.5);
  assert.equal(panel.bars.at(-1).date,c);
  assert.equal(panel.fill,101);
  assert.equal(panel.stop,null);
  assert.doesNotMatch(JSON.stringify(panel),/Private|76431|62857|chartVersion|strategy|reason/);
  assert.equal(dailyPanel(paperEvent(),dailyRows).bars.at(-1).sma,null);
  for(const bad of [[],dailyRows.slice(0,2),[dailyRows[2],dailyRows[2]],dailyRows.slice().reverse(),
    [[c,99,97,95,100,10]],[[c,99,101,95,100,0]],[[c,99,101,95,100,null]]])
    assert.equal(dailyPanel(e,bad),null);
});

test('Reuses ALPHA bars and fetches a missing symbol once from the recorded release',async()=>{
  const requests=[],older='2'.repeat(24);
  const history=paperHistories({radar:{version,adjustment:{excluded_symbols:['HOLD']}},
    charts:new Map([['ALPHAEQ',dailyRows]])},async url=>{requests.push(url);return [];});
  assert.equal(await history('ALPHAEQ',version),dailyRows);
  for (const pair of [['HOLD',version],['../wrong',version],['SWINGEQ','bad'],['SWINGEQ',undefined]])
    assert.equal(await history(...pair),null);
  assert.equal(requests.length,0);
  await Promise.all([history('M&M',version),history('M&M',version),history('ALPHAEQ',older)]);
  assert.deepEqual(requests.map(x=>new URL(x).pathname),
    ['/t1/eod/'+version+'/charts/M%26M.json','/t1/eod/'+older+'/charts/ALPHAEQ.json']);
});

async function dailyHarness(...events) {
  const tg=channelHarness();
  await tg.link();
  tg.sent=[];
  tg.now=time(d);
  tg.state.events.push(...events);
  return tg;
}
test('Both labs send daily BUY and SELL PNGs only to the linked channel and only once',async()=>{
  const tg=await dailyHarness(paperEvent(),paperEvent('ALPHA','BUY','ALPHAEQ'));
  const options={history:async(sym,v)=>{assert.equal(v,version);return dailyRows;}};
  await tg.run(true,options);
  assert.equal(tg.sent.length,0);
  await tg.run(false,options);
  tg.state.events.push(paperEvent('Swing','SELL'),paperEvent('ALPHA','SELL','ALPHAEQ'));
  await tg.run(false,options);
  await tg.run(false,options);
  assert.equal(tg.sent.length,2);
  for (const [i,{body,method,photos}] of tg.sent.entries()) {
    assert.equal(method,'sendMediaGroup');
    assert.equal(photos.length,2);
    assert.equal(body.caption.split(i?'PAPER SELL':'PAPER BUY').length,3);
    assert.doesNotMatch(body.caption,/Private|76431|62857|unavailable/);
    for (const png of photos) {
      assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16),1200);
      assert.equal(png.readUInt32BE(20),940);
    }
  }
  assert.ok(tg.written.some(s=>s.events[2]?.channelDelivery==='unknown'));
  assert.ok(tg.state.events.every(e=>e.channelFormat==='1D chart' && e.channelDelivery==='sent'));
});

const dailyOptions={history:async()=>dailyRows,render:list=>list.map(()=>Buffer.from('photo'))};
test('Single photo with one missing chart, text on renderer failure or explicit media refusal',async()=>{
  const tg=await dailyHarness(paperEvent(),paperEvent('ALPHA','SELL','MISSING'));
  await tg.run(false,{...dailyOptions,history:async sym=>sym==='MISSING'?null:dailyRows});
  assert.equal(tg.sent[0].method,'sendPhoto');
  assert.equal(tg.sent[0].photos.length,1);
  assert.equal(tg.sent[0].body.caption.split('Daily chart unavailable').length,2);
  assert.deepEqual(tg.state.events.map(e=>e.channelFormat),['1D chart','Text']);
  for (const mode of ['refused','render','history']) {
    const t=await dailyHarness(paperEvent()),options={...dailyOptions};
    if (mode==='refused') t.replies=[{code:400,retry:300}];
    else options[mode]=()=>{throw Error('unavailable');};
    await t.run(false,options);
    await t.run(false,options);
    assert.deepEqual(t.sent.map(s=>s.method),mode==='refused'?['sendPhoto','sendMessage']:['sendMessage']);
    assert.match(t.sent.at(-1).body.text,/Daily chart unavailable/);
    assert.equal(t.state.events[0].channelFormat,'Text');
  }
});
test('Ambiguous daily uploads never trigger duplicate text or image sends',async()=>{
  for (const response of [null,{result:[{chat:{type:'channel',id:-1001234},message_id:1}]}]) {
    const tg=await dailyHarness(paperEvent(),paperEvent('ALPHA','SELL','ALPHAEQ'));
    tg.replies=[response];
    await tg.run(false,dailyOptions);
    await tg.run(false,dailyOptions);
    assert.equal(tg.sent.length,1);
    assert.ok(tg.state.events.every(e=>e.channelDelivery==='unknown'));
  }
});
test('Caption and album limits keep every daily trade together with its chart',async()=>{
  const events=Array.from({length:23},(_,i)=>paperEvent('Swing','BUY','X'.repeat(38)+i));
  const tg=await dailyHarness(...events);
  await tg.run(false,dailyOptions);
  assert.equal(tg.sent.reduce((n,s)=>n+s.photos.length,0),23);
  for (const {photos,body} of tg.sent) {
    assert.ok(photos.length<=10 && body.caption.length<=1024);
    assert.equal(body.caption.split('PAPER BUY').length-1,photos.length);
  }
  assert.ok(events.every(e=>e.channelDelivery==='sent'));
});
