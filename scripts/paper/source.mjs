import brain from '../lab_brain.js';
import clock from '../intraday_engine.js';
import {freshClose} from './books.mjs';

const site = 'https://breakoutcharts18-source.github.io/t1/';
const live = 'https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json';
const get = url => fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(18000)});
async function json(url) {
  try {
    const r = await get(url);
    if (r.ok) return await r.json();
  } catch { /* A missing source never becomes an empty position list. */ }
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
