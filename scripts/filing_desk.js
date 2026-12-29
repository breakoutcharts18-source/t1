// The public feed is split by initial. Fetch the selected group on demand.
// A whole-market fundamentals filter warms the remaining groups in pairs.
const reports=(()=>{
  const kit=filingData(),base='https://raw.githubusercontent.com/vs916491-maker/NSE-fundamentals-desk/main/site/data/';
  const quarters=new Map();
  const memo=new Map(),owners=new Map(),profiles=new Map(),updates=new Map();
  const now=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
  const exportQuarters=typeof baselineQuarters!=='undefined'?baselineQuarters:new Map([...qRecords].filter(([,q])=>q.mc));
  let scanning=null,lastScan=0,loaded=0,scheduled=0,marketRows,marketBySymbol=new Map();
  const selectedFilters=()=>$('fundamentalFilter').value!=='all'||instPick.value||Object.values(mcInputs).some(el=>el.value!=='');
  function revised(){
    if(!selectedFilters()||scanning||mode!=='actual')return;
    clearTimeout(scheduled);scheduled=setTimeout(()=>{if(mode==='actual'&&selectedFilters())filter()},100);
  }
  function validate(path,json){
    if(!json||typeof json!=='object'||Array.isArray(json))throw Error('Bad response');
    const [type,id]=path.split('/'),day=now(),valid=new Map();
    if(type==='index'){
      const dates=json.holdings_qe;
      if(!Array.isArray(dates)||!dates.some(kit.end))throw Error('No ownership periods');
      return [...new Set(dates.filter(d=>kit.end(d)&&d<=day))].sort().reverse().slice(0,5);
    }
    const own=type==='holdings';
    if(own&&json.qe!==id)throw Error('Wrong holding period');
    for(const [s,raw] of Object.entries(own?json.rows||{}:json)){
      if(!kit.ticker(s)||(!own&&kit.shard(s)!==id))continue;
      const value=own?kit.ownership(s,raw,id,day):type==='fund'?kit.quarter(raw,day):kit.profile(raw);
      if(value)valid.set(s,value);
    }
    if(!valid.size)throw Error('No eligible records');
    return valid;
  }
  function install(path,rows,stamp,saved,dates={}){
    const key=path.split('/')[0];
    for(const [s,v] of rows){
      const checked=typeof dates[s]==='string'&&/^20\d\d-\d\d-\d\d$/.test(dates[s])?dates[s]:stamp;
      const value={...v,checked,saved};
      if(key==='fund'){
        const prev=qRecords.get(s);
        if(kit.prefer(prev,value)&&(!saved||!prev?.automatic||prev.checked<=stamp))qRecords.set(s,value);
      }else if(key==='profiles')profiles.set(s,value);
      else{
        if(!quarters.has(v.qe))quarters.set(v.qe,new Map());
        const bucket=quarters.get(v.qe),old=bucket.get(s);
        if(!old||value.filed>=old.filed)bucket.set(s,value);
        const prior=owners.get(s);
        if((!prior||v.qe>prior.qe||v.qe===prior.qe&&v.filed>=prior.filed)&&v.qe>=(mcFull.h[s]?.[0]?.[0]||''))owners.set(s,value);
      }
    }
    if(key!=='profiles')revised();
  }
  function read(path,force=false){
    const old=memo.get(path);
    if(old&&(old.pending||(!force&&Date.now()<old.next)))return old.work;
    const entry={pending:true};
    entry.work=(async()=>{
      const cache=window.autoResearch?.reportCache,key='report:1:desk:'+path;
      const prior=cache?await cache(key).catch(()=>null):null;
      let previous;
      try{
        if(prior?.path===path&&prior.day<=now()){
          previous=validate(path,prior.json);
          if(path!=='index')install(path,previous,prior.day,true,prior.dates);
        }
      }catch{}
      try{
        let res;
        for(let i=0;;i++){
          try{
            res=await fetch(base+path+'.json',{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-cache',signal:AbortSignal.timeout(15000)});
            if(!res.ok&&(res.status===429||res.status>=500)&&i<1){await new Promise(r=>setTimeout(r,700));continue}
            break;
          }catch(e){if(i>=1)throw e;await new Promise(r=>setTimeout(r,700))}
        }
        if(!res.ok)throw Error('HTTP '+res.status);
        const text=await res.text();
        if(text.length>5000000)throw Error('Large file');
        const json=JSON.parse(text),rows=validate(path,json),day=now(),dates={};
        if(path!=='index'){
          if(previous&&rows.size<previous.size*.65)throw Error('Incomplete file');
          // A sparse refresh cannot evict an existing record or replace it
          // with an older period on the next page load.
          if(previous){
            const to=path.startsWith('holdings/')?json.rows:json;
            const from=path.startsWith('holdings/')?prior.json.rows:prior.json;
            for(const [s,prev] of previous){
              const cur=rows.get(s);
              if(!cur||prev.rows&&!kit.prefer(prev,cur)||prev.qe&&prev.filed>cur.filed){
                dates[s]=prior.dates?.[s]||prior.day;
                rows.delete(s);to[s]=from[s];
              }
            }
          }
          install(path,rows,day,false);
        }
        if(cache)cache(key,{day,path,json,dates}).catch(()=>{});
        updates.set(path,day);entry.next=Date.now()+3600000;
        return path==='index'?rows:true;
      }catch{
        updates.set(path,'');entry.next=Date.now()+180000;
        if(path.startsWith('fund/'))for(const [sym,r] of qRecords){
          if(r.automatic&&kit.shard(sym)===path.split('/')[1])r.saved=true;
        }
        return path==='index'?previous||[]:false;
      }
    })().finally(()=>{entry.pending=false});
    memo.set(path,entry);
    return entry.work;
  }
  async function ownership(force=false){
    const dates=await read('index',force);
    if(!dates.length)return;
    const latest=dates[0];
    await read('holdings/'+latest,force);
    // During reporting season, the newest quarter covers only early filers.
    if(dates[1]&&Array.from(owners.values()).filter(r=>r.qe===latest).length<3000)
      await read('holdings/'+dates[1],force);
  }
  // Compare the filings themselves. Never infer last quarter from a rounded
  // delta, or join the current filings to an unrelated historical export.
  async function comparison(){
    const dates=await read('index');
    if(!dates.length)return null;
    const keys=dates.map(q=>'holdings/'+q);
    await Promise.all(keys.map(k=>read(k)));
    const h=Object.create(null);
    let saved=!updates.get('index')||keys.some(k=>!updates.get(k)),checked=now();
    for(const qe of dates){
      const bucket=quarters.get(qe);
      if(!bucket)continue;
      for(const [sym,v] of bucket){
        if(!v.values.fii)continue;
        (h[sym]??=[]).push([qe,null,v.values.fii[0],v.values.dii?.[0]??null,v.url,v.values.fii[1],v.values.dii?.[1]??null]);
        saved||=v.saved;
        if(v.checked<checked)checked=v.checked;
      }
    }
    const quarterCounts=dates.map(qe=>({qe,count:quarters.get(qe)?.size||0}));
    return {h,dates,saved,checked,quarterCounts};
  }
  function load(s,kind,force=false){
    return read(kind+'/'+kit.shard(s),force);
  }
  function price(s){
    if(marketRows!==metrics){
      marketRows=metrics;marketBySymbol=new Map(metrics.map(m=>[m.symbol,m]));
    }
    return kit.quote(qRecords.get(s),marketBySymbol.get(s));
  }
  function runScan(earnings=false){
    if(scanning)return scanning;
    if(mode!=='actual'||!earnings&&!selectedFilters()||Date.now()-lastScan<3600000)return;
    const keys=[...new Set(metrics.map(m=>kit.shard(m.symbol)))];
    if(!keys.length)return;
    const worker=async()=>{while(keys.length&&mode==='actual')await read('fund/'+keys.shift())};
    scanning=Promise.all([worker(),worker(),ownership()]).finally(()=>{
      scanning=null;lastScan=Date.now();
      loaded=metrics.filter(m=>qRecords.get(m.symbol)?.automatic).length;
      if(mode==='actual'&&selectedFilters())filter();
    });
    return scanning;
  }
  function coverage(){
    runScan();
    return scanning?' · Updating filings…':lastScan?' · '+loaded+' filing records · other rows use dated references':'';
  }
  function diagnostics(){
    return [Array.from(qRecords.values()).filter(q=>q.automatic).length,owners.size,profiles.size,
      [...updates.values()].filter(d=>!d).length];
  }
  return {load,ownership,comparison,price,coverage,diagnostics,owners,profiles,exportQuarters,runScan};
})();
window.__t1FilingReports=reports;
window.filingDesk={comparison:reports.comparison,diagnostics:reports.diagnostics,scan:()=>reports.runScan(true),
  // Read only the public initial-letter groups already used by the company
  // view. Share its one-hour cache and limit concurrent background requests.
  async warm(symbols){
    const queue=[...new Set(symbols.map(s=>filingData().shard(s)))];
    const worker=async()=>{
      while(queue.length&&mode==='actual'&&!document.hidden)await reports.load(queue.shift(),'fund');
    };
    await Promise.all([worker(),worker()]);
  }
};
