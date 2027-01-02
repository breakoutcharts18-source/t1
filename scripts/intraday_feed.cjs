/* Independent delayed snapshot. No broker account, quote snapshots, EOD fallbacks
 * for missing minutes or synthetic data. Only derived screen results are published. */
'use strict';
const fs = require('node:fs');
const {gunzipSync} = require('node:zlib');
const {setTimeout:wait} = require('node:timers/promises');
const E = require('./intraday_engine.js');
const rules = require('../data/sebi-rules.json');
const BASE = 'https://breakoutcharts18-source.github.io/t1/eod/';
const MASTER = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';

function universe(master, date) {
  const stocks = new Map(), contracts = new Set();
  for (const a of master) {
    if (a.segment==='NSE_EQ' && a.instrument_type==='EQ' && E.validSymbol(a.trading_symbol)
        && a.instrument_key?.startsWith('NSE_EQ|')) stocks.set(a.instrument_key,a.trading_symbol);
    if (a.segment==='NSE_FO' && a.instrument_type==='FUT' && a.underlying_type==='EQUITY'
        && a.expiry >= E.midnight(date) && a.expiry < E.midnight(date)+120*86400000)
      contracts.add(a.underlying_key);
  }
  return [...new Set([...contracts].map(key=>stocks.get(key)).filter(Boolean))].sort();
}

function parseChart(json, sym, date, previous, r, now) {
  const result = json?.chart?.result?.[0];
  const meta = result?.meta, q = result?.indicators?.quote?.[0];
  if (!q || meta?.symbol !== sym+'.NS' || meta.dataGranularity!=='1m' || meta.currency!=='INR'
      || meta.instrumentType!=='EQUITY' || !Number.isFinite(meta.regularMarketTime)) return null;
  const observed = meta.regularMarketTime*1000;
  if (observed>now+30000 || E.session(observed)!==date) return null;
  const cutoff = Math.min(E.CLOSE,Math.floor((Math.min(observed,now)-E.midnight(date))/E.MIN));
  const today = new Map(), prior = new Map();
  const seen=new Set();
  for (const [i,ts] of (result.timestamp||[]).entries()) {
    if (!Number.isInteger(ts) || ts%60 || ts*1000>now) continue;
    const day = E.session(ts*1000);
    if (day!==date && day!==previous) continue;
    const t = (ts*1000-E.midnight(day))/E.MIN;
    if (t<E.OPEN || t>=E.CLOSE || (day===date && t>=cutoff)) continue;
    // Yahoo can include an unaligned trailing quote. Never floor it into a minute.
    const ohlc = ['open','high','low','close'].map(k=>q[k]?.[i]);
    if (!E.validBar(ohlc)) continue;
    if (seen.has(ts)) return null;
    seen.add(ts);
    (day===date?today:prior).set(t,ohlc.map(n=>Math.round(n*100)/100));
  }
  return evaluate(today,prior,cutoff,r);
}

// Keep chart bars with the exact provider observation, outside the public JSON.
// A carried-forward row loaded from an earlier run cannot acquire a new chart.
const charts = new WeakMap();
function evaluate(today,prior,cutoff,r) {
  const open=today.get(E.OPEN)?.[0];
  // Catch wrong symbols, splits, and incompatible scales before comparing to EOD.
  if (!open || !r?.c || Math.abs(open/r.c-1)>.35) return null;
  const priorLast=prior.get(E.CLOSE-1)?.[3];
  if (priorLast && Math.abs(priorLast/r.c-1)>.05) return null;
  const row=E.scan(today,cutoff,r,E.aggregate(prior,3,E.CLOSE));
  if (row) {
    const frames={};
    for (const mode of ['bull','bear','wave']) {
      const width=mode==='wave'?3:5, hit=row[mode];
      if (hit && hit.first===hit.t && hit.t===row[width===3?'three':'five']?.t) {
        frames[mode]=E.aggregate(today,width,hit.t).filter(b=>b.t>hit.t-24*width);
      }
    }
    if (Object.keys(frames).length) charts.set(row,frames);
  }
  return row;
}

// Runner-local input for the alert step. Never publish the chart data, include
// old rows, or join prices from different providers, symbols or scan versions.
function alertInput(report,now) {
  const {schema,date,previous,version,universe}=report;
  const rows={}, levels={};
  for (const [sym,row] of Object.entries(report.rows)) {
    const frames=charts.get(row);
    if (!frames || !Object.keys(frames).some(k=>
      E.status(date,row[k].t,k==='wave'?3:5,now)==='Delayed')) continue;
    rows[sym]={...row,frames};
    levels[sym]=report.levels[sym];
  }
  if (Object.keys(rows).length)
    return {schema,date,previous,version,universe,rows,levels,fetchedAt:new Date(now).toISOString()};
}

async function get(url, zipped=false) {
  const res = await fetch(url, {signal:AbortSignal.timeout(12000),
    headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: zipped?'*/*':'application/json'}});
  if (!res.ok) {
    await res.body?.cancel();
    throw Object.assign(new Error(new URL(url).hostname+' returned HTTP '+res.status), {status:res.status});
  }
  if (!zipped) return res.json();
  const bytes = Buffer.from(await res.arrayBuffer());
  return JSON.parse((bytes[0]===31 && bytes[1]===139 ? gunzipSync(bytes) : bytes).toString('utf8'));
}

// NSE chart data encodes IST wall time as UTC milliseconds, and identifies
// the minute by its last trade inside that minute. A later bar confirms it.
const OFFSET=330*E.MIN;
function parseNse(bars,date,previous,r,now) {
  const today=new Map(), prior=new Map();
  let latest=-1;
  for (const b of bars) {
    if (!Number.isSafeInteger(b.time)) continue;
    const stamp=b.time-OFFSET, day=E.session(stamp);
    if (stamp>now || (day!==date && day!==previous)) continue;
    const t=Math.floor((stamp-E.midnight(day))/E.MIN);
    if (t<E.OPEN || t>=E.CLOSE) continue;
    const row=[b.open,b.high,b.low,b.close];
    if (!E.validBar(row)) continue;
    const m=day===date?today:prior;
    if (m.has(t)) return null;
    m.set(t,row);
    if (day===date) latest=Math.max(latest,t);
  }
  if (latest===E.CLOSE-1 && now>=E.midnight(date)+(E.CLOSE+1)*E.MIN) latest++;
  return evaluate(today,prior,latest,r);
}
async function nseChart(stock, start, now) {
  if (!/^\d+$/.test(stock.exchange_token)) throw Error('Missing cash exchange code');
  const params=new URLSearchParams({token:stock.exchange_token, symbol:stock.trading_symbol+'-EQ',
    symbolType:'Equity',chartType:'I',timeInterval:'1',
    fromDate:String(Math.floor((start+OFFSET)/1000)),toDate:String(Math.floor((now+OFFSET)/1000))});
  const res=await get('https://charting.nseindia.com/v1/charts/symbolHistoricalData?'+params);
  if (res?.status!==true || !Array.isArray(res?.data) || !res.data.length)
    throw Error('Missing OHLC array (status '+String(res?.status)+', fields '+Object.keys(res||{}).join(',')+')');
  return res.data;
}

// The delayed NSE cash chart uses epoch-second minute opens. Require a
// later observation before treating a bar as complete, even on a late feed.
async function growwChart(sym) {
  const base='https://groww.in/v1/api/charting_service/v2/chart/delayed/exchange/NSE/segment/CASH/';
  return get(base+encodeURIComponent(sym)+'/daily?intervalInMinutes=1');
}
function parseGroww(json,date,previous,r,now) {
  if (!Array.isArray(json?.candles)) return null;
  const today=new Map(), prior=new Map();
  let latest=-1;
  for (const b of json.candles) {
    if (!Array.isArray(b) || b.length<5 || !Number.isInteger(b[0]) || b[0]%60) continue;
    const stamp=b[0]*1000, day=E.session(stamp);
    if (stamp>now || (day!==date && day!==previous)) continue;
    const t=(stamp-E.midnight(day))/E.MIN;
    if (t<E.OPEN || t>=E.CLOSE || !E.validBar(b.slice(1))) continue;
    const m=day===date?today:prior;
    if (m.has(t)) return null;
    m.set(t,b.slice(1,5));
    if (day===date) latest=Math.max(latest,t);
  }
  if (latest===E.CLOSE-1 && now>=E.midnight(date)+(E.CLOSE+20)*E.MIN) latest++;
  return evaluate(today,prior,latest,r);
}

// Same batch endpoint as T1's quote overlay. Read the minute arrays, never
// promote regularMarketPrice or the last partial quote to a candle.
async function spark(symbols) {
  const query=symbols.map(s=>encodeURIComponent(s+'.NS')).join(',');
  const batch=await get('https://query2.finance.yahoo.com/v7/finance/spark?symbols='+query+'&range=1d&interval=1m&indicators=quote');
  return (batch?.spark?.result||[]).map(a=>a.response?.[0]).filter(Boolean);
}

async function chart(symbol) {
  const path='/v8/finance/chart/'+encodeURIComponent(symbol+'.NS')+'?interval=1m&range=5d&includePrePost=false';
  try { return await get('https://query1.finance.yahoo.com'+path); }
  catch { return get('https://query2.finance.yahoo.com'+path); }
}

// Never mix two sessions or revisions, overwrite fresher fallback data with stale
// higher-priority data, or regress one timeframe to recover the other.
function latestBar(row) {
  return Math.max(Number(row?.five?.t) || 0, Number(row?.three?.t) || 0);
}
function combine(next, old) {
  if (old?.schema!==E.SCHEMA) return next;
  if (old.date>next.date) throw Error('Refusing to roll the session back');
  if (old.date!==next.date || old.version!==next.version) return next;
  const priority={'Yahoo Finance':3,'Groww delayed':2,'NSE Charting':1};
  for (const sym of Object.keys(next.levels)) {
    const a=next.rows[sym], b=old.rows?.[sym];
    if (!b) continue;
    if (!a) { next.rows[sym]=b; continue; }
    const ta=latestBar(a), tb=latestBar(b);
    if (tb>ta) {
      next.rows[sym]=b;
    } else if (tb===ta) {
      if ((priority[b.source]||0)>(priority[a.source]||0)) {
        next.rows[sym]=b;
      } else if (b.source===a.source) {
        const merged={...a};
        if ((Number(b.three?.t)||0)>(Number(a.three?.t)||0)) {
          merged.three=b.three;
          merged.wave=b.wave;
          if (Array.isArray(a.counts)&&Array.isArray(b.counts)) merged.counts=[a.counts[0],b.counts[1]];
        }
        if ((Number(b.five?.t)||0)>(Number(a.five?.t)||0)) {
          merged.five=b.five;
          merged.bull=b.bull;
          merged.bear=b.bear;
          if (Array.isArray(a.counts)&&Array.isArray(b.counts)) merged.counts=[b.counts[0],merged.counts[1]];
        }
        next.rows[sym]=merged;
      }
    }
  }
  return next;
}

// Permit a same-day delayed run to recover a historical snapshot; alerts remain freshness-gated.
function collectionWindow(now,rules) {
  const date=E.session(now);
  return E.tradingDay(date,rules) && (now-E.midnight(date))/E.MIN>=E.OPEN;
}

function noDataError(updated,minute,old,date) {
  return !updated && (minute>=E.CLOSE || (minute>=E.OPEN+3 && old?.date===date && Object.keys(old.rows||{}).length>0));
}

async function fillMissing(eligible,data,providers,{pause=wait,concurrency=2,warn=console.warn}={}) {
  for (const {name,read} of providers) {
    const missing=eligible.filter(s=>!data.rows[s]);
    let offset=0, failures=0, stopped=false;
    async function worker() {
      while (!stopped && offset<missing.length) {
        const sym=missing[offset++];
        try {
          const row=await read(sym);
          if (!row) throw Error('Incomplete minute series');
          data.rows[sym]=Object.assign(row,{source:name});
          failures=0;
        } catch (e) {
          if (++failures<=2) warn(name,sym,e.message);
          if ([401,403,429].includes(e.status) || failures>=6) stopped=true;
        }
        await pause(550);
      }
    }
    await Promise.all(Array.from({length:Math.min(concurrency,missing.length)},worker));
    console.log(name,'provided',Object.values(data.rows).filter(row=>row.source===name).length,
      'usable symbols; remaining',eligible.filter(s=>!data.rows[s]).length);
  }
}

async function main() {
  const now=Date.now(), date=E.session(now);
  const minute=(now-E.midnight(date))/E.MIN;
  if (!collectionWindow(now,rules)) {
    console.log('Outside the trading day or before market open.');
    return;
  }
  const [master,book]=await Promise.all([get(MASTER,true),get(BASE+'intraday-levels.json')]);
  const symbols=universe(master,date);
  const equities=new Map(master.filter(x=>x.segment==='NSE_EQ'&&x.instrument_type==='EQ').map(x=>[x.trading_symbol,x]));
  if (symbols.length<50 || symbols.length>500) throw Error('Unexpected stock futures universe size '+symbols.length);
  const basis=book.sessions?.[date];
  if (book.schema!=='t1-intraday-levels-v1' || !basis || E.nextSession(basis.previous,rules)!==date)
    throw Error('No prior-session EOD reference for '+date);
  const {rows:all, ...periods}=basis;
  const eligible=symbols.filter(s=>Object.hasOwn(all,s));
  const levels=Object.fromEntries(eligible.map(s=>[s,all[s]]));
  const data={schema:E.SCHEMA, date, version:book.version, ...periods, universe:symbols.length,
    levels, rows:{}, membership:'Upstox NSE'};
  console.log(date, symbols.length,'stocks with futures,',eligible.length,'with complete reference periods.');
  const [out,prev,alerts] = process.argv.slice(2);
  const old=prev && fs.existsSync(prev) ? JSON.parse(fs.readFileSync(prev,'utf8')) : null;
  // Complete OHLC batches take priority over individual requests. If a provider
  // only returns closes, do not invent an opening print or a Supertrend range.
  async function batches() {
    let consecutiveErrors=0;
    for (let i=0;i<eligible.length;i+=20) {
      const subset=eligible.slice(i,i+20);
      try {
        const items=await spark(subset);
        if (!items.some(x=>x?.indicators?.quote?.[0]?.open?.length)) {
          console.warn('Yahoo Finance batch returned no usable 1m OHLC; trying per-symbol Yahoo charts.');
          break;
        }
        consecutiveErrors=0;
        let received=0;
        for (const a of items) {
          const sym=a.meta?.symbol?.replace(/\.NS$/,'');
          if (!subset.includes(sym)) continue;
          const row=parseChart({chart:{result:[a]}},sym,date,basis.previous,levels[sym],Date.now());
          if (row) {data.rows[sym]=Object.assign(row,{source:'Yahoo Finance'});received++;}
        }
        console.log('Yahoo Finance batch',i/20+1,'provided',received,'usable symbols.');
      } catch (err) {
        consecutiveErrors++;
        console.warn('Batch feed unavailable:',err.message);
        if (consecutiveErrors>=2) break;
      }
      await wait(500);
    }
  }

  if (minute>=E.OPEN+3) {
    await batches();
    const start=E.midnight(basis.previous)+E.OPEN*E.MIN;
    const providers=[
      {name:'Yahoo Finance',read:async sym=>parseChart(
        await chart(sym),sym,date,basis.previous,levels[sym],Date.now())},
      {name:'Groww delayed',read:async sym=>parseGroww(
        await growwChart(sym),date,basis.previous,levels[sym],Date.now())},
      {name:'NSE Charting',read:async sym=>parseNse(
        await nseChart(equities.get(sym),start,Date.now()),date,basis.previous,levels[sym],Date.now())},
    ];
    await fillMissing(eligible,data,providers);
  }
  const updated=Object.keys(data.rows).length;
  if (noDataError(updated,minute,old,date))
    throw Error('No usable candles. Preserving previous snapshot.');
  if (!updated && minute>=E.OPEN+3)
    console.warn('::warning::No usable candles yet. Only the dated futures watch universe is available.');
  const merged=combine(data,old);
  merged.rows=Object.fromEntries(eligible.filter(s=>merged.rows[s]).map(s=>[s,merged.rows[s]]));
  console.log(updated,'symbols received,',Object.keys(merged.rows).length,'covered after merging.');
  const input=alerts && alertInput(merged,Date.now());
  if (input) fs.writeFileSync(alerts,JSON.stringify(input),{mode:0o600});
  if (old && JSON.stringify({...old,fetchedAt:null})===JSON.stringify({...merged,fetchedAt:null})) return;
  merged.fetchedAt=new Date().toISOString();
  fs.writeFileSync(out, JSON.stringify(merged));
}

// Read-only upstream contract check. Runs on changes to the feed, without
// publishing a dataset, entering a broker session or exercising the full universe.
async function probe() {
  const now=Date.now(), date=E.session(now);
  const master=await get(MASTER,true);
  const names=universe(master,date);
  if (!names.includes('RELIANCE')) throw Error('Check the NSE stock futures master');
  console.log(names.length,'NSE stock futures underlyings in the provider master.');
  const stock=master.find(a=>a.segment==='NSE_EQ'&&a.trading_symbol==='RELIANCE');
  const {chart:{result}}=await chart('RELIANCE');
  const yahoo=result?.[0], meta=yahoo?.meta, q=yahoo?.indicators?.quote?.[0];
  if (meta?.symbol!=='RELIANCE.NS' || meta.dataGranularity!=='1m' || meta.currency!=='INR' ||
      !q || !['open','high','low','close'].every(k=>q[k]?.some(Number.isFinite)))
    throw Error('Yahoo Finance per-symbol chart is missing valid 1m OHLC');
  console.log('Yahoo Finance chart',meta.symbol,meta.dataGranularity,meta.currency,
    'bars',yahoo.timestamp?.length||0,'last session',E.session(meta.regularMarketTime*1000));
  try {
    const feed=await growwChart('RELIANCE'), bars=feed.candles||[];
    console.log('Groww delayed',bars.length,'candles',bars[0]?.length,'columns',
      'first',bars[0]?.[0],'last',bars.at(-1)?.[0], 'fields',Object.keys(feed).join(','));
  } catch (err) { console.warn('Groww data unavailable:',err.message); }
  try {
    const lookup=await get('https://charting.nseindia.com/v1/exchanges/symbolsDynamic?symbol=RELIANCE&segment=EQ');
    const cash=lookup?.data?.find(a=>a.symbol==='RELIANCE-EQ'||a.symbol==='RELIANCE');
    console.log('NSE reference check',cash?.symbol,cash?.type,stock.exchange_token,cash?.scripcode);
    const bars=await nseChart(stock,E.midnight(date)+E.OPEN*E.MIN,now);
    console.log('NSE chart',bars.length,'candles',Object.keys(bars[0]).join(','),
      'last time',new Date(bars.at(-1).time).toISOString());
  } catch (err) { console.warn('NSE data unavailable:',err.message); }
  const samples=await spark(['RELIANCE','TCS']);
  const batchBars=samples.filter(item=>item?.indicators?.quote?.[0]?.open?.some(Number.isFinite));
  console.log('Yahoo Finance batch returned',samples.length,'symbols and',batchBars.length,'with 1m opens.');
  if (samples.length) {
    const item=samples[0];
    console.log('Batch fields',Object.keys(item.indicators.quote[0]).join(','),
      'open',Number.isFinite(item.meta.regularMarketOpen),'symbol',item.meta.symbol,
      item.meta.dataGranularity,item.meta.instrumentType,item.meta.currency,'minute bars',item.timestamp.length);
  }
}

if (require.main===module) (process.argv[2]==='--probe'?probe():main()).catch(err=>{
  console.error(err); process.exitCode=1;
});
module.exports={noDataError,collectionWindow,universe,parseChart,parseNse,parseGroww,combine,alertInput,fillMissing};
