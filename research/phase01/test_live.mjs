import {test} from 'node:test';
import assert from 'node:assert/strict';
import E from '../../scripts/intraday_engine.js';
import {dryDispatch,aligned,active,processRows,inspectHit,snapshot,get,quote} from './live.mjs';
const date='2026-12-31', previous='2026-12-30', version='a'.repeat(24);
const now=E.midnight(date)+560*E.MIN+25000;
const ref={h:104,l:96,c:100,r1:110,s1:90,h4:104.4,l4:95.6,weekH4:106.6,daySum:210,weekSum:210};
const book={schema:'t1-intraday-levels-v1',version,sessions:{[date]:{previous,rows:{ABC:ref}}}};
const row={open:100,five:{t:560,c:111},counts:[1,1],bull:{first:560,t:560,c:111}};
const fresh=[111,100,11,112,99,200,now/1000-1];
const pub={date,previous,version,schema:E.SCHEMA,fetchedAt:new Date(now-10000).toISOString(),rows:{ABC:row}};
const qdoc={sessionDate:date,schema:'t1-live-quotes-v1',fetchedAt:new Date(now-5000).toISOString(),quotes:{ABC:fresh}};
const testRun=(q=qdoc,idoc=pub,ref={})=>processRows(['ABC'],book,q,idoc,now,{},new Set(),ref);

test('NSE hours, stale levels and missing observations fail closed',()=>{
  assert.ok(active(now));assert.ok(!active(E.midnight(date)));
  assert.ok(!active(E.midnight('2027-01-26')+600*E.MIN));
  assert.ok(aligned(book,date));assert.ok(!aligned(book,'2027-01-01'));
  assert.equal(testRun(null).stats.missing,1);
  assert.equal(testRun(qdoc,{...pub,version:'bad'}).events.length,0);
  assert.equal(testRun(qdoc,null).missing_buckets,1);
});
test('No redating last valid observations or acting on future, invalid, stale, regressing data',()=>{
  const cache={ABC:fresh},stats={};
  for (const q of [null,[0,...fresh.slice(1)],[...fresh.slice(0,6),now/1000+10],
          [...fresh.slice(0,6),now/1000-120],[...fresh.slice(0,6),now/1000-6]]) {
    assert.equal(snapshot('ABC',q,now,cache,stats,[]),false);
    assert.equal(cache.ABC,fresh);
  }
  assert.equal(quote([...fresh.slice(0,6),now/1000-91],now),'stale');
});
test('First confirmed bull only, partial or stale bars suppressed and no Telegram delivery inferred',()=>{
  const seen=new Set();
  const a=inspectHit(row,ref,'ABC',now,seen,now-1000);
  assert.equal(a.detection_s,25);
  assert.equal(a.telegram_delivery_s,null);
  assert.equal(inspectHit(row,ref,'ABC',now,seen),undefined);
  assert.equal(inspectHit({...row,counts:[0]},ref,'ABC',now,new Set()),undefined);
  assert.equal(inspectHit(row,ref,'ABC',now+66000,new Set()),undefined);
  const batch=testRun();
  assert.equal(batch.close_to_snapshot_s.p50,15);assert.equal(batch.snapshot_to_local_s.p50,10);
  assert.equal(batch.events.length,1);
  assert.equal(testRun(qdoc,pub,{ABC:[105,...fresh.slice(1)]}).events.length,0);
});
test('429 triggers cooldown with no second request or retry burst', async()=>{
  let calls=0;
  const mock=async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':'120'}});};
  const stats={};
  for(let i=0;i<2;i++) assert.equal(await get('mock','https://example.invalid',stats,mock),null);
  assert.deepEqual(stats,{mock_http_429:1,backoff:1});assert.equal(calls,1);
});

test('Mock Telegram checks, format and local queue use no network or real destination',async()=>{
  const {events}=testRun();
  await dryDispatch(events,now);
  assert.ok(events[0].mock_dispatch_ms>=0 && events[0].dry_queue_s>=25);
  assert.equal(events[0].telegram_delivery_s,null);
  assert.ok(!JSON.stringify(events).includes('ABC'));
});

test('A late breakout is counted in latency evidence and suppressed in the queue',()=>{
  const a=processRows(['ABC'],book,qdoc,pub,now+110000,{},new Set());
  assert.equal(a.first_observed_breakout_s.p50,135);
  assert.equal(a.events.length,0);
});
