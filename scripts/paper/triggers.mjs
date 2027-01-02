import monitor from '../entry_monitor.js';
import clock from '../intraday_engine.js';
import {createRequire} from 'node:module';

const rules=createRequire(import.meta.url)('../../data/sebi-rules.json');
const holidays=new Set(Object.entries(rules).filter(([k])=>k.startsWith('trading_holidays_')).flatMap(([,v])=>v));
const next=d=>clock.nextSession(d,rules);
const validDate=d=>typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const labels=x=>String(x||'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,80);

function candidates(picks,swing) {
  const alpha=new Map();
  for (const lane of ['high_confluence','technical_alpha','emerging_before_breakout']) {
    const rows=picks?.[lane]?.picks || picks?.[lane];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const symbol=String(row?.symbol||'').trim().toUpperCase();
      if (clock.validSymbol(symbol) && !alpha.has(symbol)) alpha.set(symbol,row);
    }
  }
  const swingRows=new Map();
  for (const row of [...(swing?.signals||[]),...(swing?.forming||[])]) {
    const symbol=String(row?.sym||row?.symbol||'').trim().toUpperCase();
    if (clock.validSymbol(symbol) && !swingRows.has(symbol)) swingRows.set(symbol,row);
  }
  return [
    ...[...alpha].map(([symbol,row])=>({lab:'ALPHA',symbol,row,signalDate:picks.session_date})),
    ...[...swingRows].map(([symbol,row])=>({lab:'Swing',symbol,row,signalDate:swing.lastDate})),
  ];
}

export function observeTriggers(state,{picks,swing,quotes},now) {
  const session=clock.session(now);
  if (!clock.tradingDay(session,rules)) return [];
  const alphaReady=!!(picks && picks.data_status!=='STALE' && validDate(picks.session_date) && next(picks.session_date)===session);
  const swingReady=!!(swing && validDate(swing.lastDate) && next(swing.lastDate)===session);
  if (!alphaReady && !swingReady) return [];

  const emitted=[];
  for (const item of candidates(alphaReady?picks:null,swingReady?swing:null)) {
    const signalDate=item.signalDate, row=item.row;
    const pivot=Number(row?.pivot ?? row?.trigger ?? row?.entry);
    const stop=Number(row?.stop_ref ?? row?.stop);
    if (!validDate(signalDate) || !Number.isFinite(pivot) || pivot<=0) continue;
    const cleanStop=Number.isFinite(stop) && stop>0 && stop<pivot ? stop : null;
    const quote=monitor.normalizeQuote(quotes?.[item.symbol]);
    if (!monitor.validateQuoteForTrigger(quote,signalDate,{nowMs:now,holidays}).eligible ||
        quote.price<pivot) continue;
    const classified=item.lab==='ALPHA'
      ? monitor.classifyAlphaPick(row,signalDate,quote,{nowMs:now,holidays})
      : monitor.classifySwingItem(row,'forming',signalDate,quote,{nowMs:now,holidays});
    const maxChase=classified.maxChasePx;
    if (!Number.isFinite(maxChase) || quote.price>maxChase) continue;
    const id=[item.lab,item.symbol,signalDate,'TRIGGER'].join('|');
    if (state.events.some(event=>event.id===id)) continue;
    const event={id,lab:item.lab,symbol:item.symbol,entryDate:signalDate,side:'TRIGGER',
      day:session,price:quote.price,stop:cleanStop,
      strategy:labels(row?.primary_setup||row?.stratName||row?.setup||'Entry setup'),
      channelDelivery:state.telegram.channel && session>=state.telegram.channel.day?'queued':'history only'};
    state.events.push(event);
    emitted.push(event);
  }
  return emitted;
}

export function triggerSymbols(picks,swing) {
  const signalSyms=[];
  for (const row of swing?.signals||[]) {
    const s=String(row?.sym||row?.symbol||'').trim().toUpperCase();
    if (clock.validSymbol(s)) signalSyms.push(s);
  }
  return [...new Set([...signalSyms,...candidates(picks,swing).map(x=>x.symbol)])].slice(0,300);
}
