'use strict';
function validDate(s){const str=String(s||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(str))return false;const ms=Date.parse(str+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===str;}
function normalizeDetailed(master){
  if(master?.schema!=='t1-nse-security-master-v1'||!Array.isArray(master.securities)) throw new TypeError('Validated NSE MII security master required');
  if(!validDate(master.asOf)) throw new TypeError('Valid security-master asOf date required');
  const byIsin=new Map(), conflicts=new Map();
  for(const r of master.securities){
    const isin=String(r.isin||'').trim().toUpperCase(), symbol=String(r.symbol||'').trim().toUpperCase();
    const series=String(r.series||'').trim().toUpperCase(), type=Number(r.instrumentType), name=String(r.name||'').trim();
    if(!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)||!/^[A-Z0-9&_.-]{1,40}$/.test(symbol)) continue;
    if(type!==0||!['EQ','BE','BZ','SM','ST','SZ'].includes(series)||isin.startsWith('INF')||/RIGHTS\s+ENTITLEMENT|\bREIT\b|\bINVIT\b|REAL ESTATE INVESTMENT TRUST|INFRASTRUCTURE INVESTMENT TRUST|MUTUAL FUND/i.test(name)) continue;
    const row={isin,symbol,series,name},old=byIsin.get(isin);
    if(conflicts.has(isin)){conflicts.get(isin).symbols.add(symbol);continue;}
    if(old&&old.symbol!==symbol){byIsin.delete(isin);conflicts.set(isin,{isin,symbols:new Set([old.symbol,symbol]),reason:'multiple symbols for one ISIN in the same dated master'});continue;}
    if(!old||series==='EQ')byIsin.set(isin,row);
  }
  const securities=[...byIsin.values()].sort((a,b)=>a.isin.localeCompare(b.isin));
  const unresolved=[...conflicts.values()].map(x=>({isin:x.isin,symbols:[...x.symbols].sort(),reason:x.reason})).sort((a,b)=>a.isin.localeCompare(b.isin));
  return {securities,unresolved};
}
function normalize(master){return normalizeDetailed(master).securities;}
function stateAt(archive){
  const state=new Map((archive.base||[]).map(x=>[x.isin,{...x}]));
  for(const s of archive.sessions||[]){for(const isin of s.removed||[])state.delete(isin);for(const row of s.added||[])state.set(row.isin,{...row});for(const row of s.changed||[])if(state.has(row.isin))state.set(row.isin,{...state.get(row.isin),...row});}
  return state;
}
function append(current,date,previous,oldState,source,unresolved){
  if(!previous)return {schema:'t1-nse-isin-universe-history-v1',market:'NSE',identityKey:'ISIN',source:'NSE CM MII security master',universeScope:source?.displayName||'NSE CM MII security master as published',firstDate:date,latest:date,baseSource:source||null,baseUnresolved:unresolved||[],base:current,sessions:[],coverage:{sessions:1,latestSecurities:current.length,unresolvedIsins:(unresolved||[]).length}};
  const now=new Map(current.map(x=>[x.isin,x]));
  const added=current.filter(x=>!oldState.has(x.isin));
  const removed=[...oldState.keys()].filter(k=>!now.has(k)).sort();
  const changed=current.filter(x=>{const old=oldState.get(x.isin);return old&&(old.symbol!==x.symbol||old.series!==x.series||old.name!==x.name);}).map(x=>({...x,previousSymbol:oldState.get(x.isin).symbol}));
  const sessions=[...(previous.sessions||[]),{date,source:source||null,added,removed,changed,unresolved:unresolved||[],count:current.length}];
  return {...previous,latest:date,sessions,coverage:{sessions:1+sessions.length,latestSecurities:current.length,unresolvedIsins:(unresolved||[]).length}};
}
function build(master,previous){
  const normalized=normalizeDetailed(master),current=normalized.securities,unresolved=normalized.unresolved,date=master.asOf;
  if(previous&&previous.schema!=='t1-nse-isin-universe-history-v1')throw new Error('Unknown NSE ISIN history schema');
  if(previous?.latest&&date<previous.latest)return {archive:JSON.parse(JSON.stringify(previous)),preserved:true};
  if(previous?.latest===date){if(!(previous.sessions||[]).length)return {archive:{...previous,base:current,baseSource:master.source||null,baseUnresolved:unresolved,universeScope:master.source?.displayName||previous.universeScope,coverage:{sessions:1,latestSecurities:current.length,unresolvedIsins:unresolved.length}},preserved:false};if(previous.sessions.at(-1)?.date!==date)throw new Error('NSE ISIN history latest session mismatch');const prior={...previous,sessions:previous.sessions.slice(0,-1)};return {archive:append(current,date,prior,stateAt(prior),master.source,unresolved),preserved:false};}
  return {archive:append(current,date,previous,previous?stateAt(previous):new Map(),master.source,unresolved),preserved:false};
}
function snapshotAt(archive,date){
  if(archive?.schema!=='t1-nse-isin-universe-history-v1'||!validDate(date)||!validDate(archive.firstDate)||date<archive.firstDate||date>archive.latest)return null;
  const state=new Map((archive.base||[]).map(x=>[x.isin,{...x}]));
  if(date===archive.firstDate)return state;
  for(const s of archive.sessions||[]){if(s.date>date)break;for(const key of s.removed||[])state.delete(key);for(const row of s.added||[])state.set(row.isin,{...row});for(const row of s.changed||[])if(state.has(row.isin))state.set(row.isin,{...state.get(row.isin),...row});}
  return state;
}
function resolveAt(archive,isin,date){return snapshotAt(archive,date)?.get(String(isin||'').toUpperCase())||null;}
function resolveSymbolAt(archive,symbol,date){
  const wanted=String(symbol||'').trim().toUpperCase();
  if(!wanted)return null;
  const matches=[...(snapshotAt(archive,date)?.values()||[])].filter(x=>x.symbol===wanted);
  return matches.length===1?matches[0]:null;
}
function main(){const fs=require('node:fs');const p=require('node:path');const [masterPath,previousPath,outPath]=process.argv.slice(2);if(!masterPath||!previousPath||!outPath)throw new Error('Usage: node nse_isin_universe_history.cjs master.json previous.json output.json');const master=JSON.parse(fs.readFileSync(masterPath,'utf8'));const previous=fs.existsSync(previousPath)?JSON.parse(fs.readFileSync(previousPath,'utf8')):null;const result=build(master,previous);fs.mkdirSync(p.dirname(outPath),{recursive:true});const tmp=outPath+'.tmp';fs.writeFileSync(tmp,JSON.stringify(result.archive));fs.renameSync(tmp,outPath);console.log(JSON.stringify({preserved:result.preserved,firstDate:result.archive.firstDate,latest:result.archive.latest,coverage:result.archive.coverage}));}
module.exports={normalize,normalizeDetailed,stateAt,build,snapshotAt,resolveAt,resolveSymbolAt};
if(require.main===module)main();
