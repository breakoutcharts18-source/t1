import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {generateKey,keys,seal,unseal} from '../ui/paper/lock.mjs';
import {advance,empty,mark} from './paper/books.mjs';
import {telegram,pair,deliver} from './paper/telegram.mjs';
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
  await deliver(state,{id:'111111'},assert.fail,time(a));
  assert.equal(state.telegram.bot,'654321');
});
test('Persist before Telegram, safe retry on rejection, suppress repeats and ambiguous sends',async()=>{
  for(const outcome of [null,{retry:60},{result:{chat:{id:123},message_id:11}}]) {
    let calls=0,snapshot;
    const state=step(base(),a);
    const bot=stub(privateMsg,body=>{
      assert.equal(snapshot.events[0].delivery,'unknown');
      assert.equal(snapshot.telegram.chat,body.chat_id);
      assert.match(body.text,/PAPER BUY · Swing · SWINGEQ/);
      calls++;
      return outcome;
    });
    await pair(state,bot,privateMsg.text,time(a));
    step(state,b,{open:[pos(b)]});
    const save=async s=>{snapshot=structuredClone(s);};
    await deliver(state,bot,save,time(b));
    await deliver(state,bot,save,time(b));
    assert.equal(calls,1);
    await deliver(state,bot,save,time(b)+61000);
    assert.equal(calls,outcome?.retry ? 2 : 1);
    assert.equal(state.events[0].delivery,outcome?.retry?'queued':outcome?'sent':'unknown');
  }
});
test('A failed pre-send commit prevents contact and network errors do not leak credentials',async()=>{
  const state=base();
  const bot=stub(privateMsg,assert.fail);
  await pair(state,bot,privateMsg.text,time(a));
  await assert.rejects(deliver(state,bot,async()=>{throw Error('save');},time(a)));
  const tg=telegram('123456:'+'x'.repeat(32),async()=>{throw Error('private');});
  assert.equal(await tg.post('sendMessage',{}),null);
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

import {checkGroup} from './paper/group.mjs';

function groupHarness() {
  const state=base(), now=time(b);
  state.telegram={chat:123,bot:'654321',status:'Paired',welcome:'sent'};
  const tg={state,now,updates:[],sent:[],written:[],me:{id:654321,is_bot:true,username:'MyT1Bot'}};
  tg.bot={id:'654321',post:async(method,body)=>{
    if (method==='getUpdates') return {result:tg.updates};
    if (method==='getMe') return {result:tg.me};
    assert.equal(method,'sendMessage');
    tg.sent.push(body);
    return tg.outcome===undefined ? {result:{chat:{id:body.chat_id},message_id:tg.sent.length}} : tg.outcome;
  }};
  tg.msg=(id=1,fields={})=>({update_id:id,message:{
    date:now/1000-30,from:{id:123,is_bot:false},text:'/t1link@MyT1Bot',
    chat:{type:'supergroup',id:-1001,title:'Example'},...fields}});
  tg.save=async s=>tg.written.push(structuredClone(s));
  tg.run=async()=>checkGroup(tg.state,tg.bot,tg.save,tg.now);
  return tg;
}
test('Group binding requires the paired account, matching bot, exact command and a fresh ordinary message',async()=>{
  for(const patch of [{from:{id:456}},{from:{id:123,is_bot:true}},{date:0},{date:time(c)/1000},
      {text:'/start sample'},{text:'/t1link@OtherT1Bot'},{text:'/t1link'},
      {chat:{type:'channel',id:-2}},{chat:{type:'private',id:123}},{sender_chat:{id:-1001}},
      {forward_origin:{}},{via_bot:{}},{is_topic_message:true}]) {
    const tg=groupHarness();
    tg.updates=[tg.msg(1,patch)];
    await tg.run();
    assert.equal(tg.sent.length,0);
    assert.ok(!tg.state.telegram.group);
    assert.equal(tg.state.telegram.chat,123);
  }
  const tg=groupHarness();
  tg.me.id=3333;
  tg.updates=[tg.msg()];
  await tg.run();
  assert.equal(tg.sent.length,0);
  assert.equal(tg.state.telegram.nextUpdate,undefined);
});
test('One group receives future signals only. Private and topic delivery stay separate',async()=>{
  const tg=groupHarness(), {state}=tg;
  state.events.push({delivery:'sent',symbol:'OLD',day:b});
  tg.updates=[tg.msg(1,{is_topic_message:true,message_thread_id:42})];
  await tg.run();
  assert.equal(tg.sent.length,1);
  assert.equal(tg.sent[0].chat_id,-1001);
  assert.equal(tg.sent[0].message_thread_id,42);
  assert.ok(tg.sent[0].protect_content);
  assert.match(tg.sent[0].text,/T1 connected/);
  assert.doesNotMatch(tg.sent[0].text,/OLD/);
  assert.ok(tg.written.some(x=>x.telegram.group?.welcome==='unknown'));
  await tg.run();
  assert.equal(tg.sent.length,1);
  const buy={day:c,symbol:'FUTURE',lab:'Swing',qty:76431,price:100,side:'BUY',stop:90,
    strategy:'private setup',delivery:'queued'};
  state.events.push(buy,{...buy,side:'SELL',price:80,net:-56232,reason:'Stop Hit'});
  await deliver(state,tg.bot,tg.save,time(c));
  assert.equal(tg.sent[1].chat_id,123);
  assert.match(tg.sent[1].text,/76431/);
  assert.match(tg.sent[1].text,/-56232/);
  tg.now=time(c);
  tg.updates=[];
  await tg.run();
  assert.equal(tg.sent[2].chat_id,-1001);
  assert.match(tg.sent[2].text,/BUY · Swing · FUTURE/);
  assert.match(tg.sent[2].text,/Initial stop ₹90/);
  assert.match(tg.sent[2].text,/Stop Hit/);
  assert.doesNotMatch(tg.sent[2].text,/76431|56232|OLD|private setup|Net|P&L/);
  assert.equal(buy.delivery,'sent');
  assert.equal(buy.groupDelivery,'sent');
  await tg.run();
  assert.equal(tg.sent.length,3);
});
test('Reject silent group changes and stale replays. Unlink stops sharing even with pending messages',async()=>{
  const tg=groupHarness(), t=tg.state.telegram;
  tg.updates=[tg.msg(),tg.msg(2,{chat:{type:'group',id:-222}})];
  await tg.run();
  assert.equal(t.group.chat,-1001);
  tg.updates=[tg.msg(3,{text:'/t1unlink@MyT1Bot',from:{id:777}})];
  await tg.run();
  assert.equal(t.group.chat,-1001);
  tg.state.events.push({side:'BUY',day:b,symbol:'HELD',price:50,groupDelivery:'queued'});
  tg.updates=[tg.msg(4,{text:'/t1unlink',chat:{type:'private',id:123}})];
  await tg.run();
  assert.ok(!t.group);
  tg.updates=[tg.msg(1)];
  await tg.run();
  assert.ok(!t.group);
  assert.equal(tg.sent.length,1);
  tg.updates=[tg.msg(5,{chat:{type:'group',id:-222}})];
  await tg.run();
  assert.equal(t.group.chat,-222);
  assert.doesNotMatch(tg.sent.at(-1).text,/HELD/);
  tg.updates=[{update_id:6,my_chat_member:{chat:{id:-222},new_chat_member:{user:{id:654321},status:'kicked'}}}];
  await tg.run();
  assert.ok(!t.group);
  assert.equal(t.chat,123);
});
test('Group failures cannot trigger private replays or leak earlier messages',async()=>{
  for (const response of [null,{retry:60,code:429},{retry:300,code:403}]) {
    const tg=groupHarness();
    tg.outcome=response;
    tg.updates=[tg.msg()];
    await tg.run();
    tg.updates=[];
    await tg.run();
    assert.equal(tg.sent.length,1);
    assert.equal(tg.state.telegram.welcome,'sent');
    assert.equal(tg.state.telegram.group.welcome,response?.code===429?'queued':response?'blocked':'unknown');
    tg.now+=61000;
    tg.outcome=undefined;
    await tg.run();
    assert.equal(tg.sent.length,response?.code===429?2:1);
  }
});
test('Do not broadcast with unavailable updates, unverified permissions or a failed pre-send save',async()=>{
  const tg=groupHarness();
  tg.updates=[tg.msg()];
  await tg.run();
  tg.state.events.push({day:b,symbol:'ABC',side:'SELL',reason:'unsafe private text',price:100});
  tg.updates=null;
  await tg.run();
  assert.equal(tg.sent.length,1);
  tg.updates=[];
  await assert.rejects(checkGroup(tg.state,tg.bot,async()=>{throw Error('cannot persist');},tg.now));
  assert.equal(tg.sent.length,1);
  await tg.run();
  assert.doesNotMatch(tg.sent[1].text,/unsafe private text/);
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

function screenHarness(){
  const tg=groupHarness(),t=tg.state.telegram;
  t.group={welcome:'sent',day:b,chat:-1001,topic:77,first:0};
  tg.state.events=[{strategy:'PRIVATE',qty:7819,net:12401}];
  tg.now=morning;
  tg.alerts=matches(example(),morning);
  tg.bot.post=async(method,body,photos=[])=>{
    tg.sent.push({method,body,photos});
    if (tg.replies?.length) return tg.replies.shift();
    const msg={chat:{id:body.chat_id},message_id:77};
    return {result:photos.length>1?photos.map(()=>msg):msg};
  };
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
test('A private chart album and a linked topic album use durable independent receipts and never change trades',async()=>{
  const tg=screenHarness(), before=structuredClone(tg.state);
  await tg.notify();
  await tg.notify();
  assert.equal(tg.sent.length,2);
  assert.deepEqual(tg.sent.map(x=>x.body.chat_id),[123,-1001]);
  assert.deepEqual(tg.sent.map(x=>x.body.message_thread_id),[undefined,77]);
  for (const {body,method,photos} of tg.sent) {
    assert.equal(method,'sendMediaGroup');
    assert.equal(photos.length,3);
    assert.ok(body.protect_content);
    assert.doesNotMatch(JSON.stringify(body),/PRIVATE|7819|12401|net|qty|strategy/);
  }
  assert.equal(tg.written[0].telegram.screens.seen['M&M|bull'],'unknown');
  assert.equal(tg.state.telegram.group.screens.seen['M&M|wave'],'sent');
  assert.equal(tg.state.telegram.screens.status,'Charts sent');
  assert.deepEqual({...tg.state,telegram:before.telegram},before);
  tg.now=time('2027-01-01','09:31');
  tg.alerts=matches(example('2027-01-01',d),tg.now);
  await tg.notify();
  assert.equal(tg.sent.length,4);
});
test('No replay for unknown delivery or stale candles. Only retry a definite rejection while still fresh',async()=>{
  const tg=screenHarness();
  tg.replies=[null,{code:429,retry:60}];
  await tg.notify();
  await tg.notify();
  assert.equal(tg.sent.length,2);
  assert.equal(tg.state.telegram.screens.status,'unknown');
  tg.now+=61000;
  await tg.notify();
  assert.equal(tg.sent.length,3);
  assert.equal(tg.sent[2].body.chat_id,-1001);
  const slow=screenHarness();
  slow.save=async()=>{slow.now+=300000;};
  await slow.notify();
  assert.deepEqual(slow.sent,[]);
  const failed=screenHarness();
  failed.save=async()=>{throw Error('no write');};
  await assert.rejects(failed.notify(),/no write/);
  assert.deepEqual(failed.sent,[]);
});
test('Only deliver to an authorised, current destination. Photo rejection falls back to text once',async()=>{
  for (const patch of [{bot:'999'},{groupCheck:'pending'},{chat:0},{status:'Not paired'}]) {
    const tg=screenHarness();
    Object.assign(tg.state.telegram,patch);
    await tg.notify();
    assert.equal(tg.sent.length,0);
  }
  for (const patch of [{blocked:true},{welcome:'unknown'},{screensEnabled:false},{screensSince:morning},{chat:45}]) {
    const tg=screenHarness();
    Object.assign(tg.state.telegram.group,patch);
    await tg.notify();
    assert.deepEqual(tg.sent.map(x=>x.body.chat_id),[123]);
  }
  const tg=screenHarness();
  tg.alerts=tg.alerts.slice(0,1);
  tg.replies=[{code:403,retry:300}];
  await tg.notify();
  await tg.notify();
  assert.deepEqual(tg.sent.map(x=>x.method),['sendPhoto','sendMessage','sendPhoto']);
  assert.match(tg.sent[1].body.text,/SCREEN ALERT/);
  assert.equal(tg.state.telegram.screens.status,'Text sent');
  const fallback=screenHarness();
  await fallback.notify(()=>{throw Error('renderer');});
  assert.deepEqual(fallback.sent.map(x=>x.method),['sendMessage','sendMessage']);
});
test('Only the paired owner can change intraday preferences and only in the selected chat or topic',async()=>{
  const tg=groupHarness(),t=tg.state.telegram;
  tg.updates=[tg.msg(1,{is_topic_message:true,message_thread_id:3})];
  await tg.run();
  assert.equal(t.group.screensEnabled,false);
  const optIn={text:'/t1screenson@MyT1Bot',is_topic_message:true,message_thread_id:3};
  tg.updates=[tg.msg(2,{...optIn,from:{id:456}}),tg.msg(3,{...optIn,message_thread_id:9}),
    tg.msg(4,{...optIn,forward_origin:{}})];
  await tg.run();
  assert.equal(t.group.screensEnabled,false);
  tg.updates=[tg.msg(5,optIn),tg.msg(6,{chat:{type:'private',id:t.chat},text:'/t1screensoff'})];
  await tg.run();
  assert.equal(t.group.screensEnabled,true);
  assert.equal(t.screensEnabled,false);
  tg.updates=[tg.msg(7,{...optIn,text:'/t1screensoff@MyT1Bot'})];
  await tg.run();
  assert.equal(t.group.screensEnabled,false);
  assert.equal(tg.sent.length,1);
});
test('Real PNGs form one multipart album per destination, with a single caption and no external chart URL',async()=>{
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
  const payload={chat_id:-1,message_thread_id:321,caption:caption(hits,morning),protect_content:true};
  await tg.post('sendPhoto',payload,photos.slice(0,1));
  await tg.post('sendMediaGroup',payload,photos);
  assert.equal(calls[0][1].get('photo').type,'image/png');
  assert.equal(calls[0][1].get('caption'),payload.caption);
  const form=calls[1][1], media=JSON.parse(form.get('media'));
  assert.equal(form.get('message_thread_id'),'321');
  assert.equal(form.get('protect_content'),'true');
  assert.equal(form.get('caption'),null);
  assert.equal(media[0].caption,payload.caption);
  assert.equal(media[1].caption,undefined);
  for (const [i,item] of media.entries()) {
    assert.equal(item.media,'attach://chart'+i);
    assert.equal(form.get('chart'+i).size,photos[i].length);
  }
});
