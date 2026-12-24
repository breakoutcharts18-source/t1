'use strict';
function validDate(s){return /^\d{4}-\d{2}-\d{2}$/.test(String(s||''));}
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
module.exports={resolveIsinAt,resolveSymbolAt};
