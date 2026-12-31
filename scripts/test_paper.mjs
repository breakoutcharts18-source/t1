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
