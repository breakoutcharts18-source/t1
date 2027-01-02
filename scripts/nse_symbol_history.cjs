'use strict';
function validDate(s){const str=String(s||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(str))return false;const ms=Date.parse(str+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===str;}
function securityAt(history,isin,date){
  if(history?.schema!=='t1-nse-isin-symbol-history-v1'||!validDate(date)||date>history.asOfDate)return null;
  const item=(history.securities||[]).find(x=>x.isin===String(isin||'').toUpperCase());
  if(!item||date<item.firstKnownChangeDate||date<item.listingDate)return null;
  let symbol=null;
  for(const e of item.events||[]){if(e.effectiveDate>date)break;symbol=e.newSymbol;}
  if(!symbol)return null;
  return {...item,events:undefined,symbol,asOfDate:date,identitySource:'pinned NSE symbol-change history'};
}
function resolveIsinAt(history,isin,date){return securityAt(history,isin,date);}
function resolveSymbolAt(history,symbol,date){
  const wanted=String(symbol||'').trim().toUpperCase();
  if(!wanted)return null;
  const matches=[];
  for(const item of history?.securities||[]){const resolved=securityAt(history,item.isin,date);if(resolved?.symbol===wanted)matches.push(resolved);}
  return matches.length===1?matches[0]:null;
}

function resolveIdentityAt(dailyArchive,history,isin,date){
  const daily=require('./nse_isin_universe_history.cjs');
  if(dailyArchive?.schema==='t1-nse-isin-universe-history-v1'&&date>=dailyArchive.firstDate&&date<=dailyArchive.latest){
    const row=daily.resolveAt(dailyArchive,isin,date);
    return row?{...row,asOfDate:date,identitySource:'daily NSE MII archive'}:null;
  }
  if(dailyArchive?.schema==='t1-nse-isin-universe-history-v1'&&date>dailyArchive.latest)return null;
  return resolveIsinAt(history,isin,date);
}
function resolveSymbolIdentityAt(dailyArchive,history,symbol,date){
  const daily=require('./nse_isin_universe_history.cjs');
  if(dailyArchive?.schema==='t1-nse-isin-universe-history-v1'&&date>=dailyArchive.firstDate&&date<=dailyArchive.latest){
    const rows=[...(daily.snapshotAt(dailyArchive,date)?.values()||[])].filter(x=>x.symbol===String(symbol||'').trim().toUpperCase());
    return rows.length===1?{...rows[0],asOfDate:date,identitySource:'daily NSE MII archive'}:null;
  }
  if(dailyArchive?.schema==='t1-nse-isin-universe-history-v1'&&date>dailyArchive.latest)return null;
  return resolveSymbolAt(history,symbol,date);
}

module.exports={resolveIsinAt,resolveSymbolAt,resolveIdentityAt,resolveSymbolIdentityAt};
