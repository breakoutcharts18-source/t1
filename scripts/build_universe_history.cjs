'use strict';
const fs=require('node:fs');
const path=require('node:path');

function sortedSymbols(metrics){
  const values=(metrics||[]).filter(x=>x&&!x.excluded&&Number.isFinite(x.close)&&x.close>0)
    .map(x=>String(x.symbol||'').trim().toUpperCase().replace(/\.(NS|BO)$/i,''))
    .filter(x=>/^[A-Z0-9&_.-]{1,40}$/.test(x));
  return [...new Set(values)].sort();
}
function reconstruct(index){
  const current=new Set(index.baseSymbols||[]);
  for(const row of index.sessions||[]){
    for(const s of row.removed||[])current.delete(s);
    for(const s of row.added||[])current.add(s);
  }
  return current;
}
function delta(before,after){
  return {
    added:[...after].filter(s=>!before.has(s)).sort(),
    removed:[...before].filter(s=>!after.has(s)).sort(),
  };
}
function updateHistory(radar,index){
  if(!radar?.latest||!Array.isArray(radar.metrics))throw new TypeError('Dated radar metrics are required');
  const symbols=sortedSymbols(radar.metrics);
  if(!symbols.length)throw new Error('Refusing to archive an empty EOD universe');
  const date=String(radar.latest);
  if(index&&index.schema!=='t1-india-universe-history-v1')throw new Error('Unknown universe history schema');
  if(!index){
    return {schema:'t1-india-universe-history-v1',market:'IN',source:'T1 NSE-backed EOD radar metrics',firstDate:date,latest:date,baseSymbols:symbols,sessions:[],coverage:{sessions:1,latestSymbols:symbols.length}};
  }
  const next=JSON.parse(JSON.stringify(index));
  const latestDate=next.latest||next.firstDate;
  if(date<latestDate)throw new Error('Refusing to append an older universe session');
  let prior=reconstruct(next);
  if(date===latestDate){
    if(next.sessions?.length){
      const popped=next.sessions.pop();
      if(popped?.date!==latestDate)throw new Error('Universe history latest session mismatch');
      prior=reconstruct(next);
    }else if(date!==next.firstDate){
      throw new Error('Universe history base date mismatch');
    }else{
      next.baseSymbols=symbols;
      next.coverage={sessions:1,latestSymbols:symbols.length};
      return next;
    }
  }
  const current=new Set(symbols);
  const change=delta(prior,current);
  next.sessions=next.sessions||[];
  next.sessions.push({date,added:change.added,removed:change.removed,count:current.size});
  next.latest=date;
  next.coverage={sessions:1+next.sessions.length,latestSymbols:current.size};
  return next;
}
function chooseHistory(radar,index){
  if(!radar?.latest||!Array.isArray(radar.metrics))throw new TypeError('Dated radar metrics are required');
  if(index&&index.schema!=='t1-india-universe-history-v1')throw new Error('Unknown universe history schema');
  const latest=index?.latest||index?.firstDate||'';
  if(latest&&String(radar.latest)<String(latest))return {index:JSON.parse(JSON.stringify(index)),preserved:true};
  return {index:updateHistory(radar,index),preserved:false};
}
function toUniverseMap(index){
  if(!index||index.schema!=='t1-india-universe-history-v1')return new Map();
  const current=new Set(index.baseSymbols||[]);
  const out=new Map();
  if(index.firstDate)out.set(index.firstDate,new Set(current));
  for(const row of index.sessions||[]){
    for(const s of row.removed||[])current.delete(s);
    for(const s of row.added||[])current.add(s);
    out.set(row.date,new Set(current));
  }
  return out;
}
function main(){
  const [radarPath,indexPath,outDir]=process.argv.slice(2);
  if(!radarPath||!indexPath||!outDir)throw new Error('Usage: node build_universe_history.cjs radar.json previous-index.json output-dir');
  const radar=JSON.parse(fs.readFileSync(radarPath,'utf8'));
  const previous=fs.existsSync(indexPath)?JSON.parse(fs.readFileSync(indexPath,'utf8')):null;
  // An exchange/archive refresh can legitimately lag the last published session.
  // Preserve the newer immutable archive rather than rolling it back or failing the whole Pages build.
  const selected=chooseHistory(radar,previous);
  const staleRadar=selected.preserved;
  const index=selected.index;
  fs.mkdirSync(outDir,{recursive:true});
  const dest=path.join(outDir,'index.json');
  const tmp=dest+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(index));
  fs.renameSync(tmp,dest);
  if(path.resolve(indexPath)!==path.resolve(dest))fs.rmSync(indexPath,{force:true});
  console.log(staleRadar?'Preserved newer T1 point-in-time EOD universe; stale radar was not appended:':'Archived T1 point-in-time EOD universe:',JSON.stringify({radarDate:radar.latest,firstDate:index.firstDate,latest:index.latest,sessions:index.coverage.sessions,latestSymbols:index.coverage.latestSymbols,added:staleRadar?0:(index.sessions.at(-1)?.added.length||0),removed:staleRadar?0:(index.sessions.at(-1)?.removed.length||0)}));
}
module.exports={sortedSymbols,reconstruct,delta,updateHistory,chooseHistory,toUniverseMap};
if(require.main===module)main();
