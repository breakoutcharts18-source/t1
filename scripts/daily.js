// Pure adapter shared by the personal worker, local store and tests.
function dailyKit(){
  const file=day=>'sec_bhavdata_full_'+day.split('-').reverse().join('')+'.csv';
  const months='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
  const number=v=>v==null||String(v).trim()===''?NaN:Number(v);
  function csv(text,day){
    const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
    const fields=s=>s.split(',').map(c=>c.trim().replace(/^"|"$/g,''));
    const header=fields(lines.shift());
    const spec=['SYMBOL','SERIES','DATE1','PREV_CLOSE','OPEN_PRICE','HIGH_PRICE','LOW_PRICE','LAST_PRICE','CLOSE_PRICE','AVG_PRICE','TTL_TRD_QNTY'];
    if(!spec.every((s,i)=>header[i]===s))throw Error('Unexpected NSE columns');
    const rows=[],proof=[];
    for(const line of lines){
      const r=fields(line);if(r[1]!=='EQ')continue;
      const [dd,mm,yyyy]=r[2].split('-');
      if([yyyy,String(months.indexOf(mm?.toUpperCase())+1).padStart(2,'0'),dd.padStart(2,'0')].join('-')!==day)throw Error('Bhavcopy date mismatch');
      proof.push([0,3,4,5,6,8,10].map(i=>r[i]).join('|'));
      rows.push({symbol:r[0],series:'EQ',prev_close:r[3],open:r[4],high:r[5],low:r[6],close:r[8],volume:r[10]});
    }
    return {rows,canonical:proof.sort().join('\n')};
  }
  async function digest(text){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
  }
  function parse(payload,date,min=1000){
    const stamp=payload?.trading_date??payload?.data?.trading_date??payload?.date??payload?.data?.date??payload?.meta?.date;
    if(stamp&&String(stamp).slice(0,10)!==date)throw Error('Snapshot date mismatch');
    const raw=Array.isArray(payload)?payload:payload?.data?.rows??payload?.rows??payload?.data;
    if(!Array.isArray(raw))throw Error('Invalid daily response');
    const batch=new Map();
    for(const r of raw){
      if(String(r?.series).toUpperCase()!=='EQ')continue;
      const symbol=String(r.symbol||'').trim().toUpperCase();
      if(!/^[A-Z0-9&_.-]{1,40}$/.test(symbol)||['__PROTO__','CONSTRUCTOR','PROTOTYPE','.','..'].includes(symbol))continue;
      if((r.date||r.trading_date)&&String(r.date||r.trading_date).slice(0,10)!==date)throw Error('Invalid daily date');
      const [o,h,l,c,v,p]=[r.open,r.high,r.low,r.close,r.volume,r.prev_close??r.previous_close??r.prevClose??r.previousClose??r.prev_closing_price].map(number);
      if(![o,h,l,c,v].every(Number.isFinite)||Math.min(o,l,c,h)<=0||h<Math.max(o,c,l)||l>Math.min(o,c)||v<0)continue;
      if(batch.has(symbol))throw Error('Duplicate NSE symbol on '+date);
      batch.set(symbol,{row:[date,o,h,l,c,v],prev:p});
    }
    if(batch.size<min)throw Error('Incomplete coverage on '+date+' ('+batch.size+' eligible rows)');
    return batch;
  }
  function days(base,target,session){
    if(!Number.isFinite(Date.parse(base))||!Number.isFinite(Date.parse(target))||base>target)throw Error('Invalid session interval');
    const list=[];
    for(let t=Date.parse(base)+86400000;t<=Date.parse(target);t+=86400000){
      const d=new Date(t).toISOString().slice(0,10);
      if(session(d))list.push(d);
    }
    return list;
  }
  const near=(a,b)=>Number.isFinite(b)&&b>0&&Math.abs(a-b)<=Math.max(.011,Math.abs(a)*.00005);
  function align(out,base,anchor,issues){
    // Only append to legacy adjusted symbols whose last bar is already on the cash basis.
    let matched=0,n=0;
    for(const [symbol,a] of Object.entries(out)){
      const old=a.at(-1);if(old?.[0]!==base)continue;
      n++;
      const raw=anchor.get(symbol)?.row;
      if(raw&&[1,2,3,4].every(j=>near(old[j],raw[j])))matched++;
      else issues[symbol]='Archive anchor does not match the raw session '+base;
    }
    if(!matched||matched<n*.8)throw Error('Legacy history does not match cash prices. Use Tools → Backup & storage → Recovery → Rebuild history.');
  }
  function append(out,base,batch,issues){
    const previous=Object.keys(out).filter(s=>out[s].at(-1)?.[0]===base);
    let confirmed=0;
    const changes=Object.create(null),flags=Object.create(null);
    for(const [sym,{row,prev}] of batch){
      const last=out[sym]?.at(-1);
      if(last){
        if(last[0]!==base||!near(last[4],prev)||issues[sym]){
          if(!issues[sym])flags[sym]='Gap or previous close mismatch on '+row[0];
          continue;
        }
        confirmed++;
      }
      if(!issues[sym])changes[sym]=row;
    }
    const n=previous.filter(k=>!issues[k]).length;
    if(n===0||confirmed<Math.ceil(n*.8))throw Error('Insufficient matching prior closes. Saved session preserved.');
    for(const [s,r] of Object.entries(changes))(out[s]??=[]).push(r);
    Object.assign(issues,flags);
    return changes;
  }
  function restore(items,meta,blocks){
    const out=Object.fromEntries(items.map(x=>[x.symbol,x.rows]));
    let previous=meta.baseDate;
    for(const d of meta.days||[]){
      const block=blocks.get('session:'+d);
      if(!block||d<=previous||block.date!==d)throw Error('Local session missing or out of order · '+d);
      for(const [s,row] of Object.entries(block.changes)){
        if(row[0]!==d||out[s]?.at(-1)?.[0]>=d)throw Error('Conflicting local session · '+d);
        (out[s]??=[]).push(row);
      }
      previous=d;
    }
    if(meta.days?.length&&previous!==meta.latest)throw Error('Saved dates disagree');
    return out;
  }
  return {file,csv,digest,parse,days,append,align,restore};
}
if(typeof module!=='undefined')module.exports=dailyKit();

async function fetchDaily(out,base,issues,settings){
  const kit=dailyKit(),{legacy,calendar,proof}=settings;
  let target=settings.target;
  const pending=calendar.filter(d=>d>base&&d<=target);
  if(base>target||base<settings.floor||base!==target&&pending.at(-1)!==target)throw Error('Invalid history range. Use Rebuild history if the gap exceeds one year.');
  const snapshots=[],start=Date.now();
  // A matching NSE digest lets the small mirror file take the fast path.
  // With no fingerprint try the exchange first. TejHQ is the last daily
  // fallback, independent of the history archive used for first sync.
  let cache=null,provider='',certified=false,preferred=proof[target]?'mirror':'archive',lastRequest=0;
  try{cache=await caches.open('breakouts-eq-checkpoints-v2')}catch{}
  const sleep=t=>new Promise(resolve=>setTimeout(resolve,t));
  const sources={
    tej:['TejHQ','https://api.tejhq.dev/v1/snapshot/nse?date='],
    nse:['NSE archive','https://nsearchives.nseindia.com/products/content/'],
    archive:['NSE alternate archive','https://archives.nseindia.com/products/content/'],
    mirror:['EkDost mirror','https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/main/bhav/']
  };
  const muted=new Set();
  const keyFor=date=>new URL('daily-cache/'+date,settings.page).href;
  async function drop(date){if(cache)try{await cache.delete(keyFor(date))}catch{}}
  async function read(date){
    const errors=[];
    const key=keyFor(date);
    let cached;
    if(cache)try{cached=await (await cache.match(key))?.json()}catch{}
    const choices=[...new Set([cached?.src,preferred,'archive','nse','mirror','tej'].filter(s=>s&&!(proof[date]&&s==='tej')))];
    for(const src of choices){
      if(!Object.hasOwn(sources,src)||muted.has(src)&&cached?.src!==src)continue;
      const [name,path]=sources[src];
      try{
        let text=cached?.src===src?cached.text:null;
        if(!text){
          if(src==='tej'){
            const wait=2500-(Date.now()-lastRequest);if(wait>0)await sleep(wait);
            lastRequest=Date.now();
          }
          let res;
          try{
            res=await fetch(path+(src==='tej'?date:kit.file(date)),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
          }catch(e){muted.add(src);throw Error('network unavailable')}
          if([401,403,429].includes(res.status))muted.add(src);
          if(!res.ok)throw Error('HTTP '+res.status);
          text=await res.text();
        }
        if(text.length>8000000)throw Error('response too large');
        let batch,verified=false;
        if(src==='tej'){
          const data=JSON.parse(text),rows=data?.data?.rows??data?.rows??data?.data??data;
          if(proof[date]&&errors.some(msg=>msg.includes('fingerprint mismatch')))throw Error('Unresolved NSE fingerprint mismatch');
          if(!(data?.trading_date||data?.data?.trading_date||data?.date||data?.data?.date||data?.meta?.date)
              &&(!Array.isArray(rows)||rows.some(r=>r?.series==='EQ'&&!r.date&&!r.trading_date)))throw Error('Undated daily response');
          batch=kit.parse(data,date);
        }
        else{
          const {rows,canonical}=kit.csv(text,date);
          if(proof[date]&&await kit.digest(canonical)!==proof[date])throw Error('NSE fingerprint mismatch');
          verified=!!proof[date]||src==='nse'||src==='archive';
          batch=kit.parse(rows,date);
        }
        if(date!==base&&[...batch.values()].filter(v=>Number.isFinite(v.prev)&&v.prev>0).length<batch.size*.8)
          throw Error('Incomplete prior closes');
        const sample=settings.sample;
        if(sample?.session===date&&sample.symbols?.length===3&&sample.digest){
          const values=sample.symbols.map(s=>s+'='+Math.round(100*batch.get(s)?.row[4])).join('|');
          if(await kit.digest(values)!==sample.digest)throw Error('NSE sample mismatch');
          if(!verified)verified='sample';
        }
        preferred=src;provider=name;certified=verified;
        if(cache&&cached?.src!==src)try{await cache.put(key,new Response(JSON.stringify({src,text})))}catch{}
        return batch;
      }catch(e){
        errors.push(name+' '+e.message);
        if(cached?.src===src&&cache)try{await cache.delete(key)}catch{}
      }
    }
    throw Error('No validated session for '+date+' · '+errors.join(' / '));
  }
  // Check the newest session first. Never spend minutes filling gaps to a stale target.
  let latest=null;
  if(pending.length){
    try{latest=await read(target)}
    catch(error){
      // A just-closed session can be unpublished. Only the preceding scheduled
      // session may serve as a fallback. Never advance past a missing date.
      if(!settings.allowPrevious||pending.length<2)throw error;
      pending.pop();target=pending.at(-1);
      self.postMessage({status:'Latest file unavailable · checking '+target});
      latest=await read(target);
    }
  }
  const lastSource=provider,checked=certified;
  if(legacy&&pending.length){
    self.postMessage({status:'Verifying saved '+base+'…'});
    const anchor=await read(base);
    try{kit.align(out,base,anchor,issues)}catch(e){await drop(base);throw e}
  }
  let previous=base;
  for(const [i,date] of pending.entries()){
    self.postMessage({status:'Updating '+date+' · '+(i+1)+' / '+pending.length});
    const batch=date===target?latest:await read(date);
    let changes;
    try{changes=kit.append(out,previous,batch,issues)}catch(e){
      // The failed link may involve either file. Refetch both on the next retry.
      await drop(date);await drop(previous);throw e;
    }
    snapshots.push({date,changes});previous=date;
  }
  if(previous!==target)throw Error('Incomplete session sequence');
  const active=Object.values(out).filter(a=>a.at(-1)?.[0]===target).length;
  return {latest:target,active,snapshots,bridgeIssues:issues,latestProvider:lastSource||'TejHQ',checked,elapsed:Date.now()-start};
}

function readDailyDB(database){
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(['symbols','meta']),s=tx.objectStore('symbols').getAll(),meta=tx.objectStore('meta');
    const keys=meta.getAllKeys(),vals=meta.getAll();
    tx.oncomplete=()=>{
      try{
        const blocks=new Map(keys.result.map((k,i)=>[k,vals.result[i]]));
        const meta=blocks.get('config')||{adjusted:null};
        const histories=dailyKit().restore(s.result,meta,blocks);
        actual=histories;metadata=meta;resolve();
      }catch(e){reject(e)}
    };
    tx.onabort=()=>reject(tx.error);
  });
}

function writeDaily(database,config,blocks){
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('meta','readwrite'),store=tx.objectStore('meta');
    const check=store.get('config');
    check.onsuccess=()=>{
      if((check.result?.updated||'')!==(metadata.updated||'')){tx.abort();return}
      for(const block of blocks)store.put(block,'session:'+block.date);
      store.put(config,'config');
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||Error('Another tab changed saved history. Please refresh.'));
  });
}

async function updatePersonal({base,workerMain,status,manual,rebuild=false}){
  const target=Swing.expected(),kit=dailyKit();
  const floor=new Date(Date.parse(target)-366*86400000).toISOString().slice(0,10);
  const reuse=!!base&&base>=floor&&metadata.source==='TejHQ'&&!rebuild;
  if(base>target)throw Error('Saved session is later than the last close. Check the date.');
  if(reuse&&base===target){
    if(mode!=='actual'&&manual)setMode('actual');
    status('Current · '+base,'ok');
    if(mode==='actual')notice('Already current · '+base+' · No downloads needed.');
    return;
  }
  if(base&&base<floor&&!rebuild)status('Refreshing older history · keeping saved data until verified','busy');
  const first=new Date(target);first.setUTCDate(1);first.setUTCMonth(first.getUTCMonth()-1);first.setUTCDate(0);
  const year=first.getUTCFullYear(),years=[year-1,year];
  const jobs=kit.days(reuse?base:floor,target,Swing.session);
  if(!jobs.includes(target))throw Error('Unrecognised session. Check the exchange calendar.');
  const incremental=reuse?{
    base,out:Object.fromEntries(Object.entries(actual).filter(([,a])=>a.length).map(([s,a])=>[s,[a.at(-1)]])),
    issues:metadata.bridgeIssues||{},revision:metadata.revision
  }:null;
  let proof={},sample=null;
  try{
    const res=await fetch('./nse-health.json',{cache:'no-cache',signal:AbortSignal.timeout(3500)});
    if(res.ok){const report=await res.json();proof=report.eq_digests||{};sample=report.sample_check}
  }catch{}
  const options={page:location.href,target,floor,calendar:jobs,legacy:reuse&&!metadata.bridgeVersion,proof,sample,allowPrevious:true};
  const url=URL.createObjectURL(new Blob([dailyKit.toString(),'\n',fetchDaily.toString(),'\n(',workerMain.toString(),')()'],{type:'text/javascript'}));
  let worker,timer;
  try{
    worker=new Worker(url,{type:'module'});
    const result=await new Promise((resolve,reject)=>{
      function arm(){clearTimeout(timer);timer=setTimeout(()=>reject(Error('No progress. Retrying resumes saved sessions.')),reuse?75000:200000)}
      arm();
      worker.onmessage=({data})=>{
        if(data.status){arm();status(data.status,'busy')}
        else if(data.error)reject(Error(data.error));
        else resolve(data);
      };
      worker.onerror=e=>reject(Error(e.message||'Worker unavailable'));
      worker.postMessage({incremental,years,options});
    });
    const loaded=result.latest,pendingClose=loaded!==target;
    if(Swing.fresh(target)||pendingClose&&(loaded!==jobs.at(-2)||loaded<=base))
      throw Error('The expected session changed. Retry Sync.');
    const active=Object.values(actual).filter(a=>a.at(-1)?.[0]===base).length;
    if(result.active<1000||metadata.source==='TejHQ'&&result.active<active*.8)throw Error('Coverage dropped. Saved history kept.');
    const blocks=result.snapshots,days=reuse?[...(metadata.days||[]),...blocks.map(b=>b.date)]:[];
    const config={
      source:'TejHQ',latestProvider:result.latestProvider,adjusted:false,bridgeVersion:2,bridgeIssues:result.bridgeIssues,
      baseDate:reuse?(metadata.baseDate||base):loaded,days,latest:loaded,historyYears:2,revision:result.revision,
      updated:new Date().toISOString(),checked:result.checked,rawVolume:true
    };
    status('Saving '+(reuse?blocks.length+' sessions':'history')+'…','busy');
    if(reuse){
      if(!blocks.length||blocks.at(-1).date!==loaded)throw Error('No matching daily close');
      const changed=Object.create(null);
      for(const b of blocks)for(const [sym,row] of Object.entries(b.changes)){
        const a=changed[sym]??=(actual[sym]||[]).slice();
        if(row[0]!==b.date||a.at(-1)?.[0]>=row[0])throw Error('Session overlap');
        a.push(row);
      }
      await writeDaily(db,config,blocks);Object.assign(actual,changed);
    }else{
      await writeDB(result.out,config,true);actual=result.out;
    }
    metadata=config;
    if(mode==='actual'){data=actual;scan()}else if(manual||!base)setMode('actual');
    status(loaded+' · '+result.active.toLocaleString('en-IN')+' stocks'+(pendingClose?' · latest pending':''),pendingClose?'error':'ok');
    const n=Object.keys(config.bridgeIssues).length,verified=result.checked==='sample'?' · 3 closes matched NSE':result.checked?' · NSE file verified':' · independent check unavailable';
    if(mode==='actual')notice(pendingClose?'Historical only · '+loaded+' loaded. Waiting for '+target+' · Automatic retry enabled.':loaded+' · '+result.latestProvider+verified+' · '+(reuse?blocks.length+' sessions added':'History loaded')+' · '+n+' histories flagged. Verify corporate actions.');
    if('caches' in window)await caches.delete('breakouts-eq-checkpoints-v2').catch(()=>{});
  }finally{
    clearTimeout(timer);worker?.terminate();URL.revokeObjectURL(url);
  }
}
