// Local research cache. Network requests for the batch feeds contain no portfolio or watchlist data.
(()=>{
  'use strict';
  const kit=researchFeeds(),feeds={},issues={},labels={industry:'Industry labels',announcements:'Announcements',events:'Board meetings and ex-dates',pledge:'Promoter pledges'};
  const root='https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/';
  const desk='https://raw.githubusercontent.com/vs916491-maker/NSE-fundamentals-desk/main/site/data/';
  let supplements=[],deskIssue='',nextCheck=0;
  const files=Object.keys(kit.specs);
  const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
  let checkTime=0,busy=false,manifest,cache,localOnly=false,documents=new Map(),loadedArchive=false;
  const cached=async(kind,value)=>{
    try{
      cache??=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('terminal-research-v1:'+location.pathname,1);
        req.onupgradeneeded=()=>req.result.createObjectStore('datasets');req.onsuccess=()=>resolve(req.result);req.onerror=reject;
      });
      return await new Promise((resolve,reject)=>{
        const tx=cache.transaction('datasets',value?'readwrite':'readonly'),store=tx.objectStore('datasets');
        const req=value?store.put(value,kind):store.get(kind);
        tx.oncomplete=()=>resolve(req.result);tx.onabort=reject;
      });
    }catch{localOnly=true}
  };
  const row=(kind,symbol)=>feeds[kind]?.bySymbol.get(symbol)||[];
  const fetchWithRetry=async(url,timeoutMs=15000,retries=1)=>{
    for(let i=0;;i++){
      try{
        const r=await fetch(url,{cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(timeoutMs)});
        if(!r.ok&&(r.status===429||r.status>=500)&&i<retries){
          await new Promise(res=>setTimeout(res,700*(i+1)));
          continue;
        }
        return r;
      }catch(e){
        if(i>=retries)throw e;
        await new Promise(res=>setTimeout(res,700*(i+1)));
      }
    }
  };
  const json=async url=>{
    const r=await fetchWithRetry(url,15000,1);
    if(!r.ok)throw Error('HTTP '+r.status);
    return r.json();
  };
  async function catchUpFilings(){
    const main=feeds.announcements,old=supplements;
    const stamp=main?.updated?.slice(0,16).replace(' ','T')+'+05:30';
    const expected=Swing.expected(),day=today();
    // Fetch whole exchange days. No ticker, saved rule or account goes out.
    const index=await json(desk+'index.json');
    if(!Array.isArray(index?.dates)||!Number.isFinite(Date.parse(index.updated)))throw Error('No daily index');
    const behind=!main||main.retained||issues.announcements||main.latest<expected||Date.parse(index.updated)>Date.parse(stamp);
    const floor=new Date(Date.parse(day)-7*86400000).toISOString().slice(0,10);
    const days=[...new Set(index.dates.filter(d=>typeof d==='string'&&kit.validDate(d)&&d>=floor&&d<=day&&
      (!main||main.retained||d>=main.latest)))].sort().reverse().slice(0,4);
    const kept=new Map(old.filter(d=>d.latest>=floor&&d.latest<=day).map(d=>[d.latest,d]));
    deskIssue='';
    if(behind){
      const results=await Promise.allSettled(days.map(async date=>{
        const prior=kept.get(date);
        if(prior&&prior.index===index.updated)return;
        const file=await json(desk+'days/'+date+'.json');
        if(!file?.announcements?.length&&file?.date===date&&Array.isArray(file.announcements))return;
        const next=kit.dailyFilings(file,date,day);
        if(prior&&(next.updated<prior.updated||next.count<prior.count))throw Error('Incomplete replacement');
        kept.set(date,{...next,index:index.updated});
      }));
      if(!days.length||results.some(r=>r.status==='rejected'))deskIssue='Some filing dates unavailable';
    }
    supplements=[...kept.values()].sort((a,b)=>b.latest.localeCompare(a.latest)).slice(0,8);
    await cached('filings-days-v1',supplements);
    if(supplements.length){
      const items=new Map();
      for(const batch of supplements)for(const [s,rows] of batch.bySymbol)
        items.set(s,[...(items.get(s)||[]),...rows]);
      documents=kit.remember(documents,{bySymbol:items},day);
      await cached('call-documents-v1',documents);
    }
  }
  function stale(d){return !d||Date.parse(today())-Date.parse(d.slice(0,10))>3*86400000}
  function apply(kind,f){
    feeds[kind]=f;
    if(kind==='industry'&&mode==='actual'&&metrics.length){
      // Refresh the screener as well as Rotation when the symbol map changes.
      if(metrics.some(x=>!instrumentMaster[x.symbol]?.industry &&
          (row('industry',x.symbol)[0]?.name||referenceMaster[x.symbol]?.sector||'')!==x.industry))scan();
      else window.marketStudies?.market();
    }
  }
  async function loadBatch(kind,version,proof,updated){
    const url=root+version+'/'+kit.specs[kind][0];
    const r=await fetchWithRetry(url,42000,1);
    if(!r.ok)throw Error('HTTP '+r.status);
    const buffer=await r.arrayBuffer();
    if(buffer.byteLength>24000000)throw Error('File too large');
    if(proof){
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!==proof)throw Error('Checksum mismatch');
    }
    const parse=raw=>kit.parse(kind,csvRows(new TextDecoder().decode(raw)),today());
    let parsed;
    if(buffer.byteLength>500000&&typeof Worker!=='undefined'){
      const script=`${researchFeeds.toString()}\n${csvRows.toString()}\nonmessage=e=>{try{const [kind,raw,day]=e.data;postMessage(researchFeeds().parse(kind,csvRows(new TextDecoder().decode(raw)),day))}catch(err){postMessage({error:err.message})}}`;
      const uri=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
      let w;
      try{
        w=new Worker(uri);
        parsed=await new Promise((resolve,reject)=>{
          w.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data);w.onerror=()=>reject(Error('Reader unavailable'));
          w.postMessage([kind,buffer,today()],[buffer]);
        });
      }finally{w?.terminate();URL.revokeObjectURL(uri)}
    }else parsed=parse(buffer);
    return {...parsed,updated,verified:!!proof};
  }
  function paint(){
    if(mode==='actual')for(const node of document.querySelectorAll('[data-live-research]')){
      if(node.dataset.liveResearch===selected)panel(node,selected,node.dataset.scope);
    }
    if($('tp-overview')?.getAttribute('aria-pressed')==='true')window.marketStudies?.calendar();
    if($('tp-feed')?.getAttribute('aria-pressed')==='true')window.marketStudies?.render();
  }
  async function refresh(){
    if(busy||document.hidden||mode!=='actual'||Date.now()<nextCheck)return;
    busy=true;checkTime=Date.now();
    try{
      if(!loadedArchive){
        const previous=await cached('call-documents-v1');
        if(previous instanceof Map)documents=previous;
        const old=await cached('filings-days-v1');
        if(Array.isArray(old))supplements=old.filter(d=>d?.bySymbol instanceof Map&&d.latest<=today());
        loadedArchive=true;
      }
      for(const k of files)if(!feeds[k]){
        const old=await cached(k);
        if(old?.bySymbol instanceof Map&&old.count){
          apply(k,old);
          if(k==='announcements'&&!documents.size){
            documents=kit.remember(documents,old,today());
            await cached('call-documents-v1',documents);
          }
        }
      }
      paint();
      window.refreshCallIndex?.().then(paint).catch(()=>{});
      const [status,info]=await Promise.all([json(root+'main/status.json').catch(()=>null),json('./research-health.json').catch(()=>null)]);
      if(info?.schema===2){
        manifest=info;
        if($('tp-daily')?.getAttribute('aria-pressed')==='true')window.marketStudies?.render();
      }
      await Promise.all(files.map(async kind=>{
        const meta=manifest?.feeds?.[kind];
        const fresh=kit.updateStamp(status?.updated),pinned=kit.updateStamp(manifest?.updated);
        const candidates=[];
        if(pinned&&meta?.ok&&/^[a-f0-9]{40}$/.test(manifest.revision)&&/^[a-f0-9]{64}$/.test(meta.sha256))
          candidates.push([manifest.revision,meta.sha256,pinned,false,false]);
        const part=status?.parts?.[kind];
        if(fresh&&(part==='ok'||(kind==='pledge'&&part==='kept old list')))
          candidates.push(['main','',fresh,false,part==='kept old list']);
        candidates.sort((a,b)=>b[2].localeCompare(a[2]));
        // A checksum proves which file was read, not when the exchange updated it.
        // Only fill an empty device from a retained file, after fresh sources fail.
        if(!feeds[kind]&&pinned&&meta?.ok===false&&/^[a-f0-9]{40}$/.test(manifest.revision)&&/^[a-f0-9]{64}$/.test(meta.sha256))
          candidates.push([manifest.revision,meta.sha256,pinned,true,false]);
        issues[kind]='Feed unavailable';
        for(const [revision,proof,stamp,retained=false,keptOld=false] of candidates){
          if(!feeds[kind]?.retained&&feeds[kind]?.updated===stamp&&(!proof||feeds[kind].verified)){
            if(keptOld!==Boolean(feeds[kind].keptOld))feeds[kind].keptOld=keptOld;
            delete issues[kind];break;
          }
          try{
            const next=await loadBatch(kind,revision,proof,stamp);
            next.retained=retained;
            next.keptOld=keptOld;
            if(!kit.accept(kind,feeds[kind],next))throw Error('Incomplete or older feed');
            apply(kind,next);await cached(kind,next);
            if(kind==='announcements'){
              documents=kit.remember(documents,next,today());
              await cached('call-documents-v1',documents);
            }
            delete issues[kind];break;
          }catch(e){issues[kind]=e.message}
        }
        paint();
      }));
      try{await catchUpFilings()}catch{deskIssue='Daily filing check unavailable'}
    }finally{
      busy=false;
      const delayed=files.some(k=>!feeds[k]||feeds[k].retained||issues[k]||stale(feeds[k].updated));
      nextCheck=Date.now()+(delayed||deskIssue?10:30)*60000;
      paint();
    }
  }
  const showDate=k=>feeds[k]?.retained?'Archived file':feeds[k]?.updated||'Unavailable';
  const notice=k=>feeds[k]?.retained?' · Refresh unavailable':issues[k]?' · Saved data, refresh unavailable':feeds[k]?.keptOld?' · Quarterly list retained':stale(feeds[k]?.updated)?' · Older source':'';
  function panel(node,sym,scope='finance'){
    const same=node.dataset.liveResearch===sym&&node.dataset.scope===scope;
    const open=same?[...node.querySelectorAll('details[open]')].map(d=>d.dataset.section):[];
    const previous=same&&node.querySelector('[data-type]')?.value;
    node.dataset.liveResearch=sym;node.dataset.scope=scope;node.className='liveResearch sw';
    const events=row('events',sym).filter(x=>x.date>=today()),posts=kit.combined(row('announcements',sym),supplements,sym),pledge=row('pledge',sym)[0];
    const business=scope==='story';
    const calls=kit.calls(posts,documents.get(sym)||[],window.businessStoryEngine?.mcapRows(sym)||[]);
    const filing=(r,label='NSE')=>r.link?`<a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:'';
    const alternates=r=>r.related?.length?`<details data-section="extra-${esc(r.date)}-${esc(r.type)}"><summary>Other filings that day (${r.related.length})</summary>${r.related.map(item=>`<p>${esc(item.text||item.subject)} ${filing(item,item.origin==='Snapshot'?'Archive':'NSE')}</p>`).join('')}</details>`:'';
    const details=(r,full)=>`<div class="feedLine"><time>${esc(r.date)}</time> <b>${esc(kit.callTypes.includes(r.type)?r.type:r.subject)}</b> ${filing(r)}${full&&r.text?`<p>${esc(r.text)}</p>`:''}${alternates(r)}</div>`;
    const rows=kit.groupFilings(posts.map(r=>({...r,type:kit.category(r)})));
    const list=business?rows.filter(r=>!kit.callTypes.includes(r.type)):rows.filter(r=>r.type==='Results'||kit.callTypes.includes(r.type));
    const transcript=calls.find(r=>r.type==='Transcript'&&r.link);
    const other=calls.filter(r=>r!==transcript);
    const doc=r=>`<div class="feedLine callDoc"><div class="callHead"><b>${esc(r.type)}</b>${filing(r,'Open filing')}</div>
      <small>Filed ${esc(r.date)} · ${esc(r.origin==='Snapshot'?'Archived snapshot':r.origin)}</small>
      <p>${esc(r.text||r.subject)}</p>${alternates(r)}${r.note?`<details data-section="note-${esc(r.date)}"><summary>Archived note · Dec 2026</summary><p class="snapshotNote">${esc(r.note)}</p></details>`:''}</div>`;
    const library=`<section class="callLibrary"><h4>Concalls & presentations</h4>
      ${transcript?doc(transcript):'<p>No linked transcript in the available filings.</p>'}
      ${other.slice(0,transcript?1:2).map(doc).join('')}
      ${other.length>(transcript?1:2)?`<details data-section="calls"><summary>More call filings (${other.length-(transcript?1:2)})</summary>${other.slice(transcript?1:2).map(doc).join('')}</details>`:''}
      <small>Filing dates can differ from call dates. Check the original for guidance.</small></section>`;
    const groups=[...new Set(list.map(r=>r.type))].sort();
    const state=busy?'Checking feeds…':!feeds.announcements?'Announcements unavailable':showDate('announcements')+notice('announcements');
    const val=n=>finite(n)?fmt(n,2)+'%':'—';
    node.innerHTML=`<div class="sw-row sw-between"><b class="sw-kicker">Automatic research</b><button class="sw-link" data-health>Data health</button></div>
      <small>Exchange announcements · ${esc(state)}</small>
      ${posts.some(r=>r.desk)?'<small>Additional NSE filings · '+esc(posts.find(r=>r.desk).date)+'</small>':''}
      ${business?library:`<button type="button" class="sw-link showCalls" data-calls>Concalls & presentations →</button>`}
      ${events.length?`<h4>Upcoming · ${esc(showDate('events')+notice('events'))}</h4>${events.slice(0,3).map(r=>details(r,true)).join('')}`:''}
      ${pledge&&scope==='finance'?`<p>Promoter holding ${val(pledge.promoter)} · Pledged share of promoter stake ${val(pledge.pledged)}<br><small>Reported ${esc(pledge.date)}${esc(notice('pledge'))}</small></p>`:''}
      <h4>${business?'Other recent announcements':'Results and investor updates'}</h4>
      ${business&&groups.length>1?`<select data-type aria-label="Filter recent announcements"><option value="">All categories (${list.length})</option>${groups.map(g=>`<option value="${esc(g)}">${esc(g)} (${list.filter(r=>r.type===g).length})</option>`).join('')}</select>`:''}
      <div data-list></div>
      <p><a href="https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol=${encodeURIComponent(sym)}" target="_blank" rel="noopener noreferrer">Exchange filings ↗</a></p>`;
    node.querySelector('[data-health]').onclick=()=>window.marketStudies.open('feed');
    const jump=node.querySelector('[data-calls]');
    if(jump)jump.onclick=()=>document.querySelector('[data-research="story"]').click();
    const select=node.querySelector('[data-type]');
    function show(){
      const filtered=select?.value?list.filter(r=>r.type===select.value):list;
      node.querySelector('[data-list]').innerHTML=filtered.length?
        filtered.slice(0,2).map(r=>details(r,business)).join('')+
        (filtered.length>2?`<details data-section="updates"><summary>More updates (${filtered.length-2})</summary>${filtered.slice(2).map(r=>details(r,true)).join('')}</details>`:''):
        `<p>${feeds.announcements?'No other matching item in this feed.':busy?'Checking announcements…':'No announcement feed available.'}</p>`;
    }
    if(select){if(groups.includes(previous))select.value=previous;select.onchange=show}
    show();
    for(const d of node.querySelectorAll('details'))if(open.includes(d.dataset.section))d.open=true;
  }
  function health(host){
    const {source,latest}=window.swingUI.session;
    const [results,holders,profiles,errors]=window.filingDesk?.diagnostics()||[0,0,0,0];
    const state=mode==='demo'?'Sample prices · enable Sync once for personal EOD prices':Swing.fresh(latest)||'Last completed session loaded';
    const sync=window.priceSyncState?.();
    const verification=metadata.checked==='sample'?'Three closes matched':metadata.checked?'NSE archive or fingerprint verified':'No independent check recorded';
    const stateLabel=sync?.busy?'Updating…':sync?.custom?'Local price history':sync&&!sync.enabled?'Enable with Sync':'Automatic checks while open';
    const stamp=n=>new Date(n).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',hour12:false})+' IST';
    const line=(label,info,when)=>`<div class="dataRow"><b>${esc(label)}</b><span>${esc(info)}</span><small>${esc(when)}</small></div>`;
    host.innerHTML=`<div class="sw-call"><b>${esc(state)}</b><p>${esc(source)} · ${esc(latest||'No date')} · ${metrics.length} histories · ${metrics.filter(x=>x.unverifiedBridge).length} flagged</p></div>
      ${line('Price refresh',stateLabel,'Expected close '+Swing.expected()+(sync?.lastAttempt?' · Last attempt '+stamp(sync.lastAttempt):''))}
      ${mode==='actual'&&sync?line('Last saved prices',metadata.updated?stamp(metadata.updated):'Time unavailable',verification):''}
      ${$('syncInfo').textContent?line('Sync status',$('syncInfo').textContent,$('syncInfo').dataset.kind==='error'?'Check connection and retry Sync.':''):''}
      <div class="sw-row sw-between"><h3>Automatic research</h3><em>${busy?'Refreshing…':checkTime?'Checked '+new Date(checkTime).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'Starts in actual mode'}</em></div>
      ${files.map(k=>{
        const a=feeds[k],info=a?`${a.count.toLocaleString('en-IN')} rows · ${a.verified?'Checksum matched':'Schema checked'}${notice(k)}`:mode==='demo'?'Demo':busy?'Checking…':'Unavailable';
        const dates=a?(a.retained?'Archive checked in source run ':'Source run ')+a.updated+(a.latest?' · '+(k==='events'?'Furthest event ':'Newest item ')+a.latest:''):'';
        return line(labels[k],info,(issues[k]?issues[k]+(a?' · Retained cache · ':''):'')+dates);
      }).join('')}
      ${line('Daily filing backup',supplements.length?'Exchange filings · '+supplements.map(d=>d.latest).join(', '):'Supplement when the rolling feed is behind',deskIssue||'Duplicate filing links are combined. Coverage can have gaps.')}
      ${line('Concalls and presentations','NSE filing links · 45-day source window','Business separates transcripts from notices. Up to 24 linked documents per company from the past year are retained on this device when seen. Coverage can have gaps.')}
      ${line('Concall review',window.concallStatus?.()||'Coverage pending','Scheduled PDF checks · selected management excerpts where available. Comparisons require an explicit target and comparable filings.')}
      ${line('Company filings',results+' quarterly · '+holders+' ownership · '+profiles+' profiles loaded','Public exchange filings feed. Checked on demand by symbol group and hourly while open. Figures are extracted automatically. Verify the linked filing.'+(errors?' '+errors+' file checks failed. Saved or archived data may appear.':''))}
      ${line('Quarterly analysis','Calculated from filings','Reported figures and exact matching periods only. Estimates use the loaded close. Company descriptions are summarized references.')}
      ${line('Annual statements and activities','Annual dataset · where covered','Fetched by symbol. The fiscal year is shown on each record.')}
      ${line('Baseline tables and notes','Dated reference only','Original export dates apply. Excluded from the automatic price studies.')}
      <p>Research checks every 30 minutes while the terminal is visible with real prices. Delayed feeds retry after 10 minutes. ${localOnly?'Storage is unavailable. Data may last only for this session.':''}</p>
      <p>Confirm announcements, dates, sectors and pledges against official exchange filings. The scheduled build checks file integrity and never receives browser records.</p>`;
    const diagnostics=document.createElement('button');
    diagnostics.textContent='NSE feed diagnostics';
    diagnostics.onclick=()=>$('nseDiag-open').click();
    host.append(diagnostics);
  }
  function calendar(symbols){
    const day=today(),events=feeds.events;
    if(mode!=='actual'||!events)return {rows:[],status:mode==='demo'?'Available after sync':busy?'Checking exchange calendar…':'Calendar unavailable'};
    const rows=[];
    for(const s of new Set(symbols))for(const item of row('events',s)){
      if(item.date>=day)rows.push({...item,s});
    }
    rows.sort((a,b)=>a.date.localeCompare(b.date)||a.s.localeCompare(b.s));
    return {rows,status:'Exchange calendar · '+showDate('events')+notice('events')};
  }
  window.autoResearch={panel,health,refresh,calendar,get listings(){
    if(!manifest?.checked||stale(manifest.checked)||!manifest.listings)return null;
    return manifest.listings;
  },sector:s=>row('industry',s)[0]?.name,
    reportCache:(key,value)=>key.startsWith('report:1:')?cached(key,value):Promise.resolve()};
  addEventListener('online',()=>{nextCheck=0;refresh()});
  addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);setInterval(refresh,60000);
  setTimeout(refresh,500);
})();
