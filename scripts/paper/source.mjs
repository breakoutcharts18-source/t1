import brain from '../lab_brain.js';
import clock from '../intraday_engine.js';
import {freshClose} from './books.mjs';
import {createRequire} from 'node:module';

const site = 'https://breakoutcharts18-source.github.io/t1/';
const live = 'https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json';
const rules = createRequire(import.meta.url)('../../data/sebi-rules.json');
const get = url => fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(18000)});
async function json(url, retries=1) {
  for (let attempt=0; attempt<=retries; attempt++) {
    try {
      const r = await get(url);
      if (r.ok) return await r.json();
      if (![429,500,502,503,504].includes(r.status)) return null;
    } catch { /* Retry transient network hiccups once; never turn failures into empty books. */ }
    if (attempt<retries) await new Promise(resolve=>setTimeout(resolve,400*(attempt+1)));
  }
  return null;
}

// Reuse the ALPHA input when possible and fetch missing Swing or retry bars
// only for a queued event's own version. Never fall through to latest prices.
export function paperHistories(input,read=json) {
  const cache=new Map();
  return async (symbol,version)=>{
    if (!clock.validSymbol(symbol) || symbol.includes('..') ||
        typeof version!=='string' || !/^[0-9a-f]{24}$/.test(version)) return null;
    if (input?.radar?.version===version) {
      if (input.radar.adjustment?.excluded_symbols?.includes(symbol)) return null;
      const rows=input.charts?.get(symbol);
      if (Array.isArray(rows)) return rows;
    }
    const url=site+'eod/'+version+'/charts/'+encodeURIComponent(symbol)+'.json';
    if (!cache.has(url)) cache.set(url,read(url));
    return cache.get(url);
  };
}

export async function sources(state,now,{probe=false}={}) {
  const [radar,quotes] = await Promise.all([json(site+'eod/radar.json'),json(live)]);
  const out = {radar,quotes,charts:new Map()};
  const fresh = freshClose(radar?.latest,now);
  if ((!fresh && !probe) || !/^[0-9a-f]{24}$/.test(radar?.version)) return out;
  const needAlpha = !state.alpha.date || state.alpha.date < radar.latest;
  const [swing,picks] = await Promise.all([json(site+'eod/swinglab.json'),
    needAlpha ? json(site+'data/daily_picks.json') : null]);
  Object.assign(out,{swing,picks});
  if (!fresh || picks?.schema !== 2 || picks.session_date !== radar.latest || picks.data_status !== 'FRESH') return out;
  const symbols = new Set([...state.alpha.open,...state.alpha.pending].map(p=>p.symbol));
  const loadBrain = brain.ensureLoaded(true, async path => {
    const url = new URL(path,site);
    if (!url.href.startsWith(site)) throw Error('untrusted source');
    if (path === './data/daily_picks.json') return Response.json(picks);
    return get(url);
  });
  await Promise.all([loadBrain, ...Array.from(symbols,async s => {
    if (!clock.validSymbol(s)) return;
    const rows = await json(site+'eod/'+radar.version+'/charts/'+encodeURIComponent(s)+'.json');
    out.charts.set(s,rows);
  })]);
  out.ctx = brain.getContext(picks);
  return out;
}

const SPARK_HOSTS = [
  'https://query2.finance.yahoo.com/v7/finance/spark',
  'https://query1.finance.yahoo.com/v7/finance/spark',
];

async function fetchSparkBatch(part) {
  const query = part.map(s=>encodeURIComponent(s+'.NS')).join(',');
  for (let i=0; i<SPARK_HOSTS.length; i++) {
    try {
      const response=await get(`${SPARK_HOSTS[i]}?symbols=${query}&range=1d&interval=1m&indicators=quote`);
      if (response.ok) return await response.json();
      if (![429,500,502,503,504].includes(response.status)) return null;
    } catch { /* Fail over to secondary Yahoo host. */ }
    if (i+1<SPARK_HOSTS.length) await new Promise(resolve=>setTimeout(resolve,300));
  }
  return null;
}

export async function triggerSources(now) {
  const [radar,picks,swing]=await Promise.all([
    json(site+'eod/radar.json'),json(site+'data/daily_picks.json'),json(site+'eod/swinglab.json')
  ]);
  const session=clock.session(now);
  const alphaReady=!!(radar?.latest && picks?.data_status!=='STALE' && picks?.session_date===radar.latest &&
    clock.nextSession(radar.latest,rules)===session);
  const swingReady=!!(radar?.latest && swing?.lastDate===radar.latest &&
    clock.nextSession(radar.latest,rules)===session);
  if (!alphaReady && !swingReady) return {picks:null,swing:null,quotes:{}};
  const {triggerSymbols}=await import('./triggers.mjs');
  const activePicks=alphaReady?picks:null, activeSwing=swingReady?swing:null;
  const symbols=triggerSymbols(activePicks,activeSwing);
  const quotes={};
  const batches=Array.from({length:Math.ceil(symbols.length/20)},(_,i)=>symbols.slice(i*20,(i+1)*20));
  let offset=0, okBatches=0, failedBatches=0;
  await Promise.all(Array.from({length:Math.min(3,batches.length)},async()=>{
    while (offset<batches.length) {
      const part=batches[offset++];
      const payload=await fetchSparkBatch(part);
      if (!payload) { failedBatches++; continue; }
      okBatches++;
      for (const result of payload?.spark?.result||[]) {
        const quote=result?.response?.[0], meta=quote?.meta;
        const symbol=String(meta?.symbol||'').replace(/\.NS$/,'');
        if (!part.includes(symbol) || !Number.isFinite(meta?.regularMarketPrice) ||
            !Number.isFinite(meta?.regularMarketTime)) continue;
        quotes[symbol]={price:meta.regularMarketPrice,timestamp:new Date(meta.regularMarketTime*1000),
          source:'Yahoo',delayed:true};
      }
    }
  }));
  if (batches.length) {
    console.log(`Trigger quote batches: ok=${okBatches}/${batches.length} failed=${failedBatches} quotes=${Object.keys(quotes).length}/${symbols.length}`);
  }
  return {picks,swing,quotes};
}
