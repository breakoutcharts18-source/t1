// Local only. No Telegram client, bot token, credentials, broker or order path.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createRequire} from 'node:module';
import {checkChannel} from '../../scripts/paper/channel.mjs';
import {notifyScreens,caption} from '../../scripts/paper/screens.mjs';
import E from '../../scripts/intraday_engine.js';
import F from '../../scripts/intraday_feed.cjs';
import './adapters.cjs';
const rules=createRequire(import.meta.url)('../../data/sebi-rules.json');
const file=fileURLToPath(import.meta.url);
const dir=path.resolve(path.dirname(file),'../../.t1-research');
const raw='https://raw.githubusercontent.com/breakoutcharts18-source/t1/';
const urls={levels:'https://breakoutcharts18-source.github.io/t1/eod/intraday-levels.json',
  quotes:raw+'live-data/live-quotes.json', intraday:raw+'intraday-data/intraday.json'};
const pos=x=>Number.isFinite(x)&&x>0;
const seconds=ms=>Math.round(ms)/1000;
const load=(name,def)=>fs.existsSync(path.join(dir,name))?JSON.parse(fs.readFileSync(path.join(dir,name),'utf8')):def;
function save(name,data) {
  const target=path.join(dir,name);
  fs.writeFileSync(target+'.part',JSON.stringify(data));
  fs.renameSync(target+'.part',target);
}
export function active(now) {
  const d=E.session(now),t=(now-E.midnight(d))/E.MIN;
  return !!rules['trading_holidays_'+d.slice(0,4)] && E.tradingDay(d,rules) && t>=E.OPEN && t<E.CLOSE;
}
function dist(arr) {
  const a=arr.filter(Number.isFinite).sort((x,y)=>x-y);
  const q=p=>a.length?a[Math.ceil(a.length*p)-1]:null;
  return {n:a.length,p50:q(.50),p95:q(.95),max:q(1)};
}
export function quote(sample,now,prior) {
  if (!Array.isArray(sample)) return 'missing';
  const [p,prev,,h,l,v,stamp]=sample;
  if (!pos(p)||!pos(prev)||Math.abs(p/prev-1)>.35||!Number.isSafeInteger(stamp)||stamp<=0||
      (h!=null&&(!pos(h)||h<p))||(l!=null&&(!pos(l)||l>p))||
      (v!=null&&(!Number.isFinite(v)||v<0))||stamp*1000>now) return 'invalid';
  if (prior && stamp<prior[6]) return 'regression';
  if (E.session(stamp*1000)!==E.session(now)||now-stamp*1000>90000||!active(stamp*1000)) return 'stale';
  return 'fresh';
}

function goodLevels(r) {
  return r && ['h','l','c','r1','s1','h4','l4','weekH4','daySum','weekSum'].every(k=>pos(r[k]))
    && r.h>=r.c && r.c>=r.l && r.s1<=r.r1;
}
export function aligned(book,date) {
  const x=book?.sessions?.[date];
  return book?.schema==='t1-intraday-levels-v1' && /^[a-f0-9]{24}$/.test(book.version) &&
    /^\d{4}-\d\d-\d\d$/.test(x?.previous) && Number.isFinite(E.midnight(x.previous)) &&
    E.tradingDay(x.previous,rules) && E.nextSession(x.previous,rules)===date && x.rows &&
    Object.values(x.rows).some(goodLevels);
}
export function complete(row,now) {
  const d=E.session(now),bar=row?.five,t=bar?.t;
  return active(now)&&pos(row?.open)&&pos(bar?.c)&&E.status(d,t,5,now)==='Delayed' &&
    row?.counts?.[0]===(t-E.OPEN)/5;
}
export function inspectHit(row,r,s,now,seen,observed=null) {
  if (!complete(row,now)||!goodLevels(r)||Math.abs(row.open/r.c-1)>.35) return;
  const date=E.session(now), t=row.five.t, closeAt=E.midnight(date)+t*E.MIN;
  if (now-closeAt>90000 || (observed!==null && (observed<closeAt||observed>now||now-observed>90000))) return;
  const hit=row.bull, mode='bull', key=[date,s,mode].join('|');
  if (!hit || hit.first!==t || hit.t!==t || hit.c!==row.five.c || seen.has(key) ||
      !E.checks(mode,r,row.open,hit).every(x=>x[1])) return;
  seen.add(key);
  const a={key,t,symbol:s,date,mode,name:'R1 breakout',width:5,clock:E.hhmm(t),closeAt,c:hit.c,level:r.r1,cam:r.h4};
  const start=performance.now();
  JSON.stringify({caption:caption([a],now)}); // dry-run formatting only
  const formatMs=performance.now()-start;
  const event={detection_s:seconds(now-closeAt),caption_ms:+formatMs.toFixed(4),
    dry_queue_s:seconds(now-closeAt+formatMs),telegram_delivery_s:null};
  Object.defineProperty(event,'alert',{value:a}); // never export payloads
  return event;
}

// Run production channel checks and text queue against an in-memory transport.
// No HTTP client, user settings or destination are passed to the Telegram code.
export async function dryDispatch(events,now) {
  if(!events.length) return;
  const started=performance.now(),clock=()=>now+Math.round(performance.now()-started);
  const state={events:[],telegram:{bot:'1',status:'Paired',chat:2,route:'channel-only',
    channel:{type:'channel',chat:-1,since:0,first:0,welcome:'sent',day:E.session(now)}}};
  let queued=false;
  const bot={id:'1',async post(method,payload) {
    if(method==='getUpdates') return {result:[]};
    if(method==='getChat') return {result:{type:'channel',id:-1}};
    if(method==='getChatMember') return {result:{user:{id:payload.user_id,is_bot:payload.user_id===1},
      status:'administrator',can_post_messages:true}};
    if(method!=='sendMessage'||payload.chat_id!==-1) throw Error('Unexpected dry-run route');
    queued=true;
    return {result:{message_id:1,chat:{type:'channel',id:-1}}};
  }};
  const noop=async()=>{},render=()=>[];
  await checkChannel(state,bot,noop,now,{screensOnly:true,render});
  await notifyScreens(state,bot,noop,events.map(e=>e.alert),clock,render);
  for(const event of events) {
    event.mock_dispatch_ms=+(performance.now()-started).toFixed(4);
    event.dry_queue_s=queued?seconds(clock()-event.alert.closeAt):null;
  }
}

const retry=new Map();
export async function get(name,url,stats,fetcher=fetch) {
  if ((retry.get(name)||0)>Date.now()) {
    stats.backoff=(stats.backoff||0)+1;
    return null;
  }
  try {
    const res=await fetcher(url,{signal:AbortSignal.timeout(7500),redirect:'error',cache:'no-store',credentials:'omit'});
    if (!res.ok) {
      if ([401,403,429].includes(res.status)) {
        const h=res.headers.get('retry-after');
        const ms=Number(h)*1000||Date.parse(h)-Date.now()||0;
        retry.set(name,Date.now()+Math.max(res.status===429?120000:86400000,ms));
      }
      throw Error('http_'+res.status);
    }
    if (Number(res.headers.get('content-length'))>12000000) throw Error('oversize');
    return await res.json();
  } catch (e) {
    const k=name+'_'+(/^http_\d+$/.test(e.message)?e.message:e.name);
    stats[k]=(stats[k]||0)+1;
    return null;
  }
}

export function snapshot(s,q,now,cache,stats,ages,reference) {
  const status=quote(q,now,cache[s]);
  stats[status]=(stats[status]||0)+1;
  if (Number.isSafeInteger(q?.[6]) && q[6]>0 && now>=q[6]*1000) ages.push(seconds(now-q[6]*1000));
  if (status!=='fresh') return false;
  if (cache[s]?.[6]===q[6]) stats.unchanged=(stats.unchanged||0)+1;
  cache[s]=q;
  if (reference && quote(reference,now)==='fresh' && Math.abs(reference[6]-q[6])<=5)
    return Math.abs(q[0]/reference[0]-1)*10000;
  return true;
}

const candidates=new WeakMap();
function cacheHits(seen) {
  if (!candidates.has(seen)) candidates.set(seen,new Set());
  return candidates.get(seen);
}
function firstDelay(observed,day,s,row,now,arr) {
  const t=row?.bull?.first;
  if (!Number.isInteger(t)||t<E.OPEN+5||t>E.CLOSE||(t-E.OPEN)%5||!row?.five||t>row.five.t) return;
  const key=day+'|'+s;
  const delta=now-E.midnight(day)-t*E.MIN;
  if (delta<0 || observed.has(key)) return;
  observed.add(key);
  arr.push(seconds(delta)); // includes startup backlog, with no 90s truncation
}
export function processRows(symbols,book,qdoc,idoc,now,cache,seen,reference={}) {
  const date=E.session(now), x=book.sessions[date], stats={},ages=[],diff=[],events=[],pubLag=[],postLag=[];
  const goodQ=qdoc?.schema==='t1-live-quotes-v1' && Date.parse(qdoc.fetchedAt)<=now;
  const pub=Date.parse(idoc?.fetchedAt);
  const goodI=idoc?.schema===E.SCHEMA && idoc.date===date && idoc.previous===x.previous &&
    idoc.version===book.version && pub<=now && now-pub<5*E.MIN;
  let rows=0,completeBars=0,missingBuckets=0;
  const firstSeen=[], observed=cacheHits(seen);
  const required=Math.floor(((now-E.midnight(date))/E.MIN-E.OPEN)/5);
  for(const s of symbols) {
    const q=goodQ?qdoc.quotes?.[s]:undefined;
    const delta=snapshot(s,q,now,cache,stats,ages,reference[s]);
    if (typeof delta==='number') diff.push(delta);
    const row=goodI?idoc.rows?.[s]:null;
    if (row) rows++;
    if(idoc?.date===date && idoc?.version===book.version && pub<=now)
      firstDelay(observed,date,s,idoc.rows?.[s],now,firstSeen);
    const have=row?.counts?.[0];
    missingBuckets+=Math.max(0,required-(Number.isInteger(have)&&have>=0&&have<=required?have:0));
    if (!complete(row,now)) continue;
    completeBars++;
    const closeAt=E.midnight(date)+row.five.t*E.MIN;
    if (pub<closeAt||!goodLevels(x.rows[s])) continue;
    pubLag.push(seconds(pub-closeAt));postLag.push(seconds(now-pub));
    // Published scans omit tick timestamps and chart frames. Count candidates only.
    // A fresh corroborating observation is mandatory for a dry caption.
    if (delta===false || qdoc.sessionDate!==date || q[6]*1000<closeAt || (typeof delta==='number'&&delta>50)) continue;
    const evt=inspectHit(row,x.rows[s],s,now,seen,q[6]*1000);
    if (evt) events.push(evt);
  }
  return {stats,first_observed_breakout_s:dist(firstSeen),quote_age_s:dist(ages),snapshot_rows:rows,complete_5m:completeBars,
    expected_buckets:required*symbols.length,missing_buckets:missingBuckets,
    close_to_snapshot_s:dist(pubLag),snapshot_to_local_s:dist(postLag),
    independent_quote_abs_bps:dist(diff),events};
}

async function directPoll(symbols,book,archive,seen,stats,idoc,ref,start) {
  const date=E.session(start),x=book.sessions[date];
  const events=[],ages=[],diff=[],deltas=[],lags=[],attempts={},gaps=[],firstSeen=[];
  let requested=0,rows=0,completeBars=0,fail=0;
  // Sequential and bounded. Never evade a denied or throttled request.
  for (let i=0;i<symbols.length;i+=20) {
    if (Date.now()-start>50000 || !active(Date.now()) || fail>=2 || retry.get('spark')>Date.now()) break;
    if (i) await sleep(500);
    const batch=symbols.slice(i,i+20);
    const url='https://query2.finance.yahoo.com/v7/finance/spark?range=1d&interval=1m&indicators=quote&symbols='+
      batch.map(s=>encodeURIComponent(s+'.NS')).join(',');
    const doc=await get('spark',url,stats);
    requested+=batch.length;
    if (!Array.isArray(doc?.spark?.result)) { fail++; continue; }
    fail=0;
    const now=Date.now();
    if (!active(now)) break;
    for(const s of batch) {
      const found=doc.spark.result.filter(e=>e?.symbol===s+'.NS');
      const result=found.length===1?found[0].response?.[0]:null;
      const m=result?.meta,r=x.rows[s];
      if (!m||m.symbol!==s+'.NS'||m.instrumentType!=='EQUITY'||m.currency!=='INR'||m.dataGranularity!=='1m') continue;
      rows++;
      const q=[m.regularMarketPrice,m.previousClose||m.chartPreviousClose,null,
               m.regularMarketDayHigh,m.regularMarketDayLow,m.regularMarketVolume,m.regularMarketTime];
      const delta=snapshot(s,q,now,archive,attempts,ages,ref[s]);
      if (typeof delta==='number') deltas.push(delta);
      if (!goodLevels(r)) continue;
      let row;
      try {row=F.parseChart({chart:{result:[result]}},s,date,x.previous,r,now);}
      catch {stats.malformed=(stats.malformed||0)+1;continue;}
      const expected=Math.floor(((now-E.midnight(date))/E.MIN-E.OPEN)/5);
      gaps.push(Math.max(0,expected-(row?.counts?.[0]||0)));
      firstDelay(cacheHits(seen),date,s,row,now,firstSeen);
      if(!complete(row,now)) continue;
      completeBars++;
      const check=idoc?.date===date && idoc.version===book.version ? idoc.rows?.[s]:null;
      let disagrees=typeof delta==='number' && delta>50;
      if (['NSE Charting','Groww delayed'].includes(check?.source) &&
          check.five?.t===row.five.t && pos(check.five.c)) {
        const bps=Math.abs(row.five.c/check.five.c-1)*10000;
        diff.push(bps);
        if (bps>50) disagrees=true;
      }
      if (delta===false || disagrees) continue;
      lags.push(seconds(now-q[6]*1000));
      const evt=inspectHit(row,r,s,now,seen,q[6]*1000);
      if(evt) events.push(evt);
    }
  }
  await dryDispatch(events,Date.now());
  return {requested,first_observed_breakout_s:dist(firstSeen),full_sweep:requested===symbols.length,received:rows,missing:symbols.length-rows,
    attempts,complete_5m:completeBars,missing_buckets_on_observed:gaps.reduce((a,b)=>a+b,0),
    quote_age_s:dist(ages),fresh_observation_age_s:dist(lags),same_candle_reference_abs_bps:dist(diff),
    independent_quote_abs_bps:dist(deltas),events};
}

export async function run(n,direct) {
  if (!Number.isInteger(n)||n<1||n>375) throw Error('Poll count outside bounds');
  if (!active(Date.now())) throw Error('Outside a verified regular NSE session. No network requests or signals.');
  fs.mkdirSync(dir,{recursive:true});
  const date=E.session(Date.now()),failures={};
  let book=await get('levels',urls.levels,failures);
  if (aligned(book,date)) save('levels.json',book);
  else book=load('levels.json',null);
  if (!aligned(book,date)) throw Error('No matching exchange session levels. Signals suppressed.');
  const levels=book.sessions[date].rows;
  const own=load('manifest.json',{bars:[]}).bars.filter(r=>!r.index && r.tf==='1d').map(r=>r.symbol);
  const symbols=[...new Set(own.length?own:Object.keys(levels))].filter(s=>E.validSymbol(s)&&!s.includes('..')).sort().slice(0,500);
  if (!symbols.length) throw Error('No universe');
  const cache=load('observations.json',{t1:{},spark:{}}), seen=new Set(),sparkSeen=new Set();
  const report={date,version:book.version,universe:symbols.length,basis:own.length?'local non-index daily':'T1 levels',
    level_coverage:symbols.filter(s=>goodLevels(levels[s])).length,interval_s:60,requested_polls:n,
    telegram_delivery_s:null,provider_transport_delay_s:null,
    note:'Provider observation age includes trading inactivity. Snapshot timing includes upstream scheduling, publishing and cache delays. No delivery/network Telegram test.',
    failures,polls:[]};
  let planned=Date.now(),last=null;
  for(let i=0;i<n;i++) {
    await sleep(Math.max(0,planned-Date.now()));
    const start=Date.now();
    if (!active(start)||E.session(start)!==date) break;
    const refs=load('inputs/reference.json',{});
    const ref=refs.independent===true && refs.date===date?refs.quotes||{}:{};
    const [q,intra]=await Promise.all([get('quotes',urls.quotes,failures),get('intraday',urls.intraday,failures)]);
    const now=Date.now();
    if (!active(now)) break;
    const row={at:new Date(start).toISOString(),schedule_slip_s:seconds(start-planned),
      poll_gap_s:last?seconds(start-last):null,download_s:seconds(now-start),
      t1:processRows(symbols,book,q,intra,now,cache.t1,seen,ref)};
    if (q && q.schema!=='t1-live-quotes-v1') failures.quote_schema=(failures.quote_schema||0)+1;
    if (intra && intra.schema!==E.SCHEMA) failures.scan_schema=(failures.scan_schema||0)+1;
    await dryDispatch(row.t1.events,Date.now());
    if (direct) row.yahoo=await directPoll(symbols,book,cache.spark,sparkSeen,failures,intra,ref,start);
    if (intra?.date===date && intra.version===book.version && intra.previous===book.sessions[date].previous &&
        Date.parse(intra.fetchedAt)<=now && now-Date.parse(intra.fetchedAt)<5*E.MIN) {
      cache.completed ||= {};
      for (const s of symbols) {
        const bar=intra.rows?.[s];
        if(complete(bar,now) && goodLevels(levels[s]) && Math.abs(bar.open/levels[s].c-1)<=.35) {
          const end=E.midnight(date)+bar.five.t*E.MIN;
          if(end<=Date.parse(intra.fetchedAt) && end>(cache.completed[s]?.end||0))
            cache.completed[s]={end,close:bar.five.c};
        }
      }
    }
    row.sweep_s=seconds(Date.now()-start);
    report.polls.push(row);
    const events=report.polls.flatMap(p=>[...p.t1.events,...(p.yahoo?.events||[])]);
    report.timing={sweep_s:dist(report.polls.map(p=>p.sweep_s)),poll_gap_s:dist(report.polls.map(p=>p.poll_gap_s)),
      detection_s:dist(events.map(e=>e.detection_s)),mock_queue_s:dist(events.map(e=>e.dry_queue_s)),
      measured_dry_runs:events.length,within_90s:events.filter(e=>Number.isFinite(e.dry_queue_s)&&e.dry_queue_s<=90).length};
    save('observations.json',cache);
    save('live.json',report);
    console.log(i+1,'of',n,'fresh',row.t1.stats.fresh||0,'of',symbols.length,'sweep s',row.sweep_s);
    last=start;
    planned+=60000;
    while(planned<Date.now()) planned+=60000; // skip overruns, never burst
  }
}
if(path.resolve(process.argv[1]||'')===file) run(Number(process.argv[2]),process.argv.includes('--authorized-yahoo'))
  .catch(err=>{console.error(err.message);process.exitCode=1;});
