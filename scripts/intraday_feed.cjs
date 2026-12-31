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
  const open=today.get(E.OPEN)?.[0];
  // Catch wrong symbols, splits, and incompatible scales before comparing to EOD.
  if (!open || !r?.c || Math.abs(open/r.c-1)>.35) return null;
  const priorLast=prior.get(E.CLOSE-1)?.[3];
  if (priorLast && Math.abs(priorLast/r.c-1)>.05) return null;
  return E.scan(today,cutoff,r,E.aggregate(prior,3,E.CLOSE));
}

async function get(url, zipped=false) {
  const res = await fetch(url, {signal:AbortSignal.timeout(12000),
    headers:{'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      Accept: zipped?'*/*':'application/json'}});
  if (!res.ok) {
    await res.body?.cancel();
    throw Object.assign(new Error(new URL(url).hostname+' returned HTTP '+res.status), {status:res.status});
  }
  if (!zipped) return res.json();
  const bytes = Buffer.from(await res.arrayBuffer());
  return JSON.parse((bytes[0]===31 && bytes[1]===139 ? gunzipSync(bytes) : bytes).toString('utf8'));
}

// Resolve the NSE cash token from the same dated stock record as membership.
async function nseChart(stock, start, now) {
  const params=new URLSearchParams({token:stock.exchange_token, symbol:stock.trading_symbol+'-EQ',
    symbolType:'Equity',chartType:'I',timeInterval:'1',
    fromDate:String(Math.floor(start/1000)),toDate:String(Math.floor(now/1000))});
  const res=await get('https://charting.nseindia.com/v1/charts/symbolHistoricalData?'+params);
  if (!Array.isArray(res?.data) || !res.data.length) throw Error('No NSE candles');
  return res.data;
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
  catch (err) {
    if (err.status && err.status<500) throw err;
    return get('https://query2.finance.yahoo.com'+path);
  }
}

// Never mix two sessions or revisions, or stamp an older ticker with a newer time.
function combine(next, old) {
  if (old?.schema!==E.SCHEMA) return next;
  if (old.date>next.date) throw Error('Refusing to roll the session back');
  if (old.date!==next.date || old.version!==next.version) return next;
  for (const sym of Object.keys(next.levels)) {
    const a=next.rows[sym], b=old.rows?.[sym];
    if (b && (!a || (a.three?.t||0)<(b.three?.t||0) || (a.five?.t||0)<(b.five?.t||0))) next.rows[sym]=b;
  }
  return next;
}

async function main() {
  const now=Date.now(), date=E.session(now);
  const minute=(now-E.midnight(date))/E.MIN;
  if (!E.tradingDay(date,rules) || minute<E.OPEN ||
      (process.env.GITHUB_EVENT_NAME==='schedule' && minute>E.CLOSE+30)) {
    console.log('Outside the regular session and close collection window.');
    return;
  }
  const [master,book]=await Promise.all([get(MASTER,true),get(BASE+'intraday-levels.json')]);
  const symbols=universe(master,date);
  if (symbols.length<50 || symbols.length>500) throw Error('Unexpected stock futures universe size '+symbols.length);
  const basis=book.sessions?.[date];
  if (book.schema!=='t1-intraday-levels-v1' || !basis || E.nextSession(basis.previous,rules)!==date)
    throw Error('No prior-session EOD reference for '+date);
  const {rows:all, ...periods}=basis;
  const eligible=symbols.filter(s=>Object.hasOwn(all,s));
  const levels=Object.fromEntries(eligible.map(s=>[s,all[s]]));
  const data={schema:E.SCHEMA, date, version:book.version, ...periods, universe:symbols.length,
    levels, rows:{}, source:'Yahoo Finance', membership:'Upstox NSE'};
  console.log(date, symbols.length,'stocks with futures,',eligible.length,'with complete reference periods.');
  const [out,prev] = process.argv.slice(2);
  const old=prev && fs.existsSync(prev) ? JSON.parse(fs.readFileSync(prev,'utf8')) : null;
  let cursor=0, failures=0, stopped=false;
  // Keep the request rate bounded and stop the sweep on provider throttling.
  async function worker() {
    while (!stopped && cursor<eligible.length) {
      const sym=eligible[cursor++];
      try {
        const json=await chart(sym);
        const row=parseChart(json,sym,date,basis.previous,levels[sym],Date.now());
        if (row) data.rows[sym]=row;
        failures=0;
      } catch (e) {
        if (++failures<=3) console.warn(sym,e.message);
        if ([401,403,429].includes(e.status) || failures>=8) stopped=true;
      }
      await wait(500);
    }
  }
  if (minute>=E.OPEN+3) await Promise.all([worker(),worker(),worker()]);
  const updated=Object.keys(data.rows).length;
  if (!updated && minute>=E.OPEN+3 && old?.date===date && Object.keys(old.rows||{}).length)
    throw Error('No usable candles. Preserving previous snapshot.');
  const merged=combine(data,old);
  merged.rows=Object.fromEntries(eligible.filter(s=>merged.rows[s]).map(s=>[s,merged.rows[s]]));
  console.log(updated,'symbols received,',Object.keys(merged.rows).length,'covered after merging.');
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
  try {
    const bars=await nseChart(stock,E.midnight(date)-4*86400000,now);
    console.log('NSE chart',bars.length,'candles',Object.keys(bars[0]).join(','),
      'last time',new Date(bars.at(-1).time).toISOString());
  } catch (err) { console.warn('NSE data unavailable:',err.message); }
  const samples=await spark(['RELIANCE','TCS']);
  if (!samples.length) throw Error('Missing minutes in batch response');
  const item=samples[0];
  console.log('Batch fields',Object.keys(item.indicators.quote[0]).join(','),
    'open',Number.isFinite(item.meta.regularMarketOpen),'symbol',item.meta.symbol,
    item.meta.dataGranularity,item.meta.instrumentType,item.meta.currency,'minute bars',item.timestamp.length);
  const {chart:{result}}=await chart('RELIANCE');
  const meta=result[0].meta, q=result[0].indicators.quote[0];
  console.log(meta.symbol,meta.dataGranularity,meta.instrumentType,meta.currency,
    'bars',result[0].timestamp.length,'last session',E.session(meta.regularMarketTime*1000));
  if (!['open','high','low','close'].every(k=>q[k]?.some(Number.isFinite))) throw Error('Missing OHLC');
}

if (require.main===module) (process.argv[2]==='--probe'?probe():main()).catch(err=>{
  console.error(err); process.exitCode=1;
});
module.exports={universe,parseChart,combine};
