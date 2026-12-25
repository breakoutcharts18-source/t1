'use strict';
function validDate(value){
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(String(value||'')))return false;
  const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;
}
function matches(history,field,value,date){
  if(history?.schema!=='t1-nse-isin-symbol-spans-v1'||!validDate(date)||date>history.asOfDate)return [];
  const wanted=String(value||'').trim().toUpperCase();
  if(!wanted)return [];
  return (history.spans||[]).filter(row=>String(row?.[field]||'').toUpperCase()===wanted&&
    validDate(row.firstTraded)&&validDate(row.lastTraded)&&row.firstTraded<=date&&date<=row.lastTraded);
}
function resolveSymbolAt(history,symbol,date){
  const rows=matches(history,'symbol',symbol,date);
  if(rows.length!==1)return null;
  const row=rows[0];
  return {isin:row.isin,symbol:row.symbol,currentSymbol:row.currentOrLastSymbol,
    firstTraded:row.firstTraded,lastTraded:row.lastTraded,eventType:row.eventType,
    eventDate:row.eventDate,successor:row.successor,asOfDate:date,
    identitySource:'pinned PIT ISIN symbol-span archive'};
}
function resolveIsinAt(history,isin,date){
  const rows=matches(history,'isin',isin,date);
  if(rows.length!==1)return null;
  const row=rows[0];
  return {isin:row.isin,symbol:row.symbol,currentSymbol:row.currentOrLastSymbol,
    firstTraded:row.firstTraded,lastTraded:row.lastTraded,eventType:row.eventType,
    eventDate:row.eventDate,successor:row.successor,asOfDate:date,
    identitySource:'pinned PIT ISIN symbol-span archive'};
}
module.exports={validDate,resolveSymbolAt,resolveIsinAt};
