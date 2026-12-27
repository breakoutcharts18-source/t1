"""Apply the server EOD client at build time; fail if upstream anchors change."""
import pathlib
import sys

p = pathlib.Path(sys.argv[1])
s = p.read_text(encoding='utf8')
client = pathlib.Path(__file__).with_name('eod_client.js').read_text(encoding='utf8')

def replace(old, new):
    global s
    if s.count(old) != 1:
        raise ValueError('EOD patch anchor changed: '+old[:100])
    s = s.replace(old,new,1)

start = s.index('/* One-button EOD sync v3')
end = s.index('// Company research records, independent of price database.',start)
s = s[:start] + client + '\n' + s[end:]
replace("function loadDB(){return new Promise((resolve,reject)=>{const t=db.transaction(['symbols','meta']),r=t.objectStore('symbols').getAll(),m=t.objectStore('meta').get('config');t.oncomplete=()=>{actual=Object.fromEntries(r.result.map(x=>[x.symbol,x.rows]));metadata=m.result||{adjusted:null};resolve()};t.onerror=()=>reject(t.error)})}",
        "function loadDB(includeRows=true){return new Promise((resolve,reject)=>{const t=db.transaction(['symbols','meta']),store=t.objectStore('symbols'),r=includeRows?store.getAll():null,m=t.objectStore('meta').get('config');t.oncomplete=()=>{if(r)actual=Object.fromEntries(r.result.map(x=>[x.symbol,x.rows]));metadata=m.result||{adjusted:null};resolve()};t.onerror=()=>reject(t.error)})}");
replace("if(Object.keys(actual).length)setMode('actual')", "if(Object.keys(actual).length&&!window.__t1HasCachedServerEod?.())setMode('actual')")
replace("await loadDB();storageReady=true;if(Object.keys(actual).length&&!window.__t1HasCachedServerEod?.())setMode('actual')",
        "const hasCachedServerEod=!!window.__t1HasCachedServerEod?.();await loadDB(!hasCachedServerEod);storageReady=true;if(Object.keys(actual).length&&!hasCachedServerEod)setMode('actual')");
replace("let storageReady=false;", """let remoteSnapshot=null,remoteCharts=Object.create(null),remotePending=new Map(),extraIndex=null,extraChartsMeta=Object.create(null);
window.__t1SetExtraIndex=idx=>{if(idx&&idx.schema===1&&idx.symbols&&typeof idx.symbols==='object'){extraIndex=idx;if(mode==='actual'&&($('search')?.value.trim()||watchOnly))renderList();}};
window.__t1ExtraMeta=sym=>{const k=String(sym||'').toUpperCase();return extraChartsMeta[k]||extraIndex?.symbols?.[k]||null;};
window.__t1OpenExtraChart=(sym,meta)=>{const k=String(sym||'').toUpperCase();const m=meta||extraIndex?.symbols?.[k];if(!k||!m)return false;extraChartsMeta[k]=m;selected=k;offset=0;hover=null;renderStock();draw();remoteChart(k);return true;};
function remoteMetrics(){
 const equities=Array.isArray(remoteSnapshot.equitySymbols)?new Set(remoteSnapshot.equitySymbols):null;
 const nums=['change','near','high','adr','turn','s20','s50','s200','vol','rvol','r1','r2','r3','pivot','gap','ret21','ret63','raw','rawPast'];
 return remoteSnapshot.metrics.map(base=>{
  const x={...base};for(const k of nums)if(x[k]===null||!finite(x[k]))x[k]=NaN;
  const sym=x.symbol,ref=Object.hasOwn(referenceMaster,sym)?referenceMaster[sym]:{},manual=Object.hasOwn(instrumentMaster,sym)?instrumentMaster[sym]:{};
  const suspect=/(ETF|BEES|REIT|INVIT|GILT|LIQUID|LOWVOL|^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX)/i.test(sym)||ref.excluded===true;
  x.name=manual.name||ref.name||'';x.industry=manual.industry||ref.sector||'';x.verified=manual.type==='equity';const unresolved=base.excluded===true||base.adjustmentStatus==='unresolved';x.excluded=unresolved||manual.type==='exclude'||(equities?!equities.has(sym):!x.verified&&suspect);x.mapped=x.verified||!!ref.sector&&!x.excluded;x.quality=!x.excluded&&finite(x.turn)&&x.turn>=2&&x.close>=30;
  return x;
 });
}
async function loadExtraChart(sym,extra){
 const key='extra:'+(extraIndex?.latest||'0')+':'+sym;if(remotePending.has(key))return;
 const task=(async()=>{
  const url=new URL('./eod/extra-charts/'+encodeURIComponent(sym)+'.json',location.href);
  let cached=null;try{if('caches' in window)cached=await caches.open('breakouts-extra-charts-'+(extraIndex?.latest||'v1'));}catch{}
  let response=cached?await cached.match(url):null;
  if(!response)response=await fetch(url,{signal:AbortSignal.timeout(12000),credentials:'same-origin'});
  if(!response.ok)throw Error('New-listing chart HTTP '+response.status);
  const rows=await response.clone().json();if(!Array.isArray(rows)||!rows.length||rows.at(-1)?.[0]!==extra.last)throw Error('Invalid extra chart history');
  let prev='';for(const row of rows){if(!Array.isArray(row)||row.length!==6||eodDateError(row[0])||row[0]<=prev||!valid(sym,row[0],row.slice(1)))throw Error('Invalid extra OHLCV');prev=row[0];}
  if(cached)try{await cached.put(url,response.clone());}catch{}
  if(mode==='actual'){remoteCharts[sym]=rows;if(selected===sym){draw();window.swingUI?.stock?.();document.dispatchEvent(new Event('terminal:data-ready'));}}
 })();
 remotePending.set(key,task);
 try{await task}catch(e){if(selected===sym&&mode==='actual')notice('Chart unavailable: '+e.message+'. Select the stock again to retry.');}finally{remotePending.delete(key);}
}
async function remoteChart(sym){
 const snap=remoteSnapshot;if(mode!=='actual'||!snap||!sym||remoteCharts[sym])return;
 const expected=snap.metrics.find(x=>x.symbol===sym);
 if(!expected){const extra=window.__t1ExtraMeta(sym);if(extra){extraChartsMeta[sym]=extra;await loadExtraChart(sym,extra);}return;}
 const key=snap.version+':'+sym;if(remotePending.has(key))return;
 const task=(async()=>{
  const url=new URL('./eod/'+snap.version+'/charts/'+encodeURIComponent(sym)+'.json',location.href);
  let cached=null;try{if('caches' in window)cached=await caches.open('breakouts-charts-'+snap.version);}catch{}
  let response=cached?await cached.match(url):null;
  if(!response)response=await fetch(url,{signal:AbortSignal.timeout(12000),credentials:'same-origin'});
  if(!response.ok)throw Error('Chart HTTP '+response.status);
  const rows=await response.clone().json();if(!Array.isArray(rows)||rows.length!==expected.n||rows.at(-1)?.[0]!==expected.date||rows.at(-1)?.[4]!==expected.close)throw Error('Chart does not match radar');
  let prev='';for(const row of rows){if(!Array.isArray(row)||row.length!==6||eodDateError(row[0])||row[0]<=prev||!valid(sym,row[0],row.slice(1)))throw Error('Invalid chart history');prev=row[0];}
  if(cached)try{await cached.put(url,response.clone());}catch{}
  if(remoteSnapshot?.version===snap.version&&mode==='actual'){remoteCharts[sym]=rows;if(selected===sym)draw();if(selected===sym)document.dispatchEvent(new Event('terminal:data-ready'));}
 })();
 remotePending.set(key,task);
 try{await task}catch(e){if(remoteSnapshot?.version===snap.version&&selected===sym&&mode==='actual')notice('Chart unavailable: '+e.message+'. Radar retained. Select the stock again to retry.');}finally{remotePending.delete(key);}
}
let storageReady=false;""")
replace("function scan(){const latest=Object.values(data).reduce((d,a)=>a.length&&last(a)[0]>d?last(a)[0]:d,'');metrics=Object.entries(data).filter(([s,a])=>a.length).map(([s,a])=>calc(s,a));","function scan(){const remote=mode==='actual'&&remoteSnapshot;const latest=remote?remote.latest:Object.values(data).reduce((d,a)=>a.length&&last(a)[0]>d?last(a)[0]:d,'');metrics=remote?remoteMetrics():Object.entries(data).filter(([s,a])=>a.length).map(([s,a])=>calc(s,a));if(remote){$('mode').textContent='EOD · NSE · '+remote.latest;notice('');}")
replace("const flagged=mode==='actual'&&metadata.bridgeIssues||{};","const flagged=!remote&&mode==='actual'&&metadata.bridgeIssues||{};")
replace("if(!data[selected])select(filtered[0]?.symbol||'');else renderStock()","if(!(remote?(metrics.some(x=>x.symbol===selected)||extraChartsMeta[selected]):data[selected]))select(filtered[0]?.symbol||'');else renderStock()")
replace("data=m==='demo'?demo:actual;","data=m==='demo'?demo:remoteSnapshot?remoteCharts:actual;")
replace("function filter(){const q=$('search').value.trim().toUpperCase()", "function filter(){const q=(window.BC?.normalizeSearch?.($('search').value)??$('search').value.trim()).toUpperCase()")
replace("function renderList(){ $('count').textContent=`${filtered.length} matches · ${Math.min(limit,filtered.length)} shown`; $('list').innerHTML=filtered.slice(0,limit).map(x=>`<div class=\"stock ${x.symbol===selected?'selected':''}\" data-symbol=\"${esc(x.symbol)}\" tabindex=\"0\" role=\"button\"><b>${esc(x.symbol)} ${research[mode+':'+x.symbol]?.star?'★':''}</b><b class=\"num\">${fmt(x.close,2)}</b><small>RS ${x.rs??'—'} · ${stage(x)+(x.vcp?' · VCP':x.tight?' · Tight':'')}</small><small class=\"num ${x.change>=0?'up':'down'}\">${fmt(x.change,2)}%</small></div>`).join('')||'<div class=\"empty\">No matching stocks</div>';$('more').hidden=limit>=filtered.length}",
        """function renderList(){
 const q=(window.BC?.normalizeSearch?.($('search').value)??$('search').value.trim()).toUpperCase();
 let extraHits=[];
 if(mode==='actual'&&extraIndex?.symbols&&(q.length>=1||watchOnly)){
  const seen=new Set(filtered.map(x=>x.symbol)),mcM=window.BC?.getMcSnapshot?.()?.m||{};
  for(const [sym,em] of Object.entries(extraIndex.symbols)){
   if(seen.has(sym)||!em)continue;
   if(watchOnly&&!research[mode+':'+sym]?.star)continue;
   if(q){const nm=String(em.name||mcM[sym]?.[0]||(Object.hasOwn(referenceMaster,sym)?referenceMaster[sym].name:'')||'').toUpperCase();if(!sym.includes(q)&&!nm.includes(q))continue;}
   extraHits.push([sym,em]);
  }
  extraHits.sort((a,b)=>(a[1].series==='EQ'?0:1)-(b[1].series==='EQ'?0:1)||String(b[1].first||'').localeCompare(String(a[1].first||''))||a[0].localeCompare(b[0]));
  extraHits=extraHits.slice(0,60);
 }
 $('count').textContent=`${filtered.length} matches · ${Math.min(limit,filtered.length)} shown${extraHits.length?' · +'+extraHits.length+' charts':''}`;
 const mainHtml=filtered.slice(0,limit).map(x=>`<div class="stock ${x.symbol===selected?'selected':''}" data-symbol="${esc(x.symbol)}" tabindex="0" role="button"><b>${esc(x.symbol)} ${research[mode+':'+x.symbol]?.star?'★':''}</b><b class="num">${fmt(x.close,2)}</b><small>RS ${x.rs??'—'} · ${stage(x)+(x.vcp?' · VCP':x.tight?' · Tight':'')}</small><small class="num ${x.change>=0?'up':'down'}">${fmt(x.change,2)}%</small></div>`).join('');
 const extraHtml=extraHits.map(([sym,em])=>`<div class="stock ${sym===selected?'selected':''}" data-symbol="${esc(sym)}" tabindex="0" role="button"><b>${esc(sym)} ${research[mode+':'+sym]?.star?'★':''}</b><b class="num">${fmt(em.close,2)}</b><small>${esc(em.newListing?'New':em.series)} · ${em.n}D${em.last!==extraIndex.latest?' · '+esc(em.last):''}</small><small class="num ${finite(em.chg)&&em.chg>=0?'up':'down'}">${finite(em.chg)?fmt(em.chg,2)+'%':'—'}</small></div>`).join('');
 $('list').innerHTML=(mainHtml+extraHtml)||'<div class="empty">No matching stocks</div>';
 $('more').hidden=limit>=filtered.length;
}""")
replace("function renderStock(){const x=metrics.find(z=>z.symbol===selected),r=rec();", """function renderStock(){const x=metrics.find(z=>z.symbol===selected),em=!x?window.__t1ExtraMeta?.(selected):null,r=rec();
if(em&&!x){extraChartsMeta[selected]=em;const nm=em.name||window.BC?.getMcSnapshot?.()?.m?.[selected]?.[0]||(Object.hasOwn(referenceMaster,selected)?referenceMaster[selected].name:'')||(em.newListing?'New NSE listing':em.series+' series listing');
 $('symbol').textContent=selected;$('rightSymbol').textContent=selected;
 $('date').textContent=`${em.last} · ${em.n} session${em.n===1?'':'s'} · ${em.newListing?'NEW LISTING':em.series+' SERIES'}${em.adjusted?'':' · UNADJUSTED'}`;
 $('price').textContent='₹'+fmt(em.close,2);
 $('change').textContent=finite(em.chg)?fmt(em.chg,2)+'%':'—';
 $('change').className=finite(em.chg)&&em.chg>=0?'up':'down';
 $('star').textContent=r.star?'★':'☆';
 $('rightSub').textContent=nm;
 $('chips').innerHTML=`<span class="chip stageChip">${em.newListing?'New listing':'Chart'} · ${em.n}D</span><span class="instrumentNote">${esc(em.series)} · ${em.adjusted?'Split/bonus adj.':'Raw OHLCV'}</span>`;
 $('checks').innerHTML=`<div class="check"><span class="dot"></span>Chart history active (${em.first} → ${em.last}, ${em.n} session${em.n===1?'':'s'}). RS and setup scans require 274 qualifying EQ sessions and a current, validated close.</div>`;
 $('scoreExplain').textContent=em.excluded?'Unresolved corporate action. Screening disabled.':`Chart only · ${em.eqSessions??'—'} EQ sessions · Last traded ${em.last}`;
 $('metrics').innerHTML=[['Close','₹'+fmt(em.close,2)],['Day change',finite(em.chg)?fmt(em.chg,2)+'%':'—'],['Sessions',String(em.n)],['Series',em.series],['First bar',em.first],['Latest bar',em.last]].map(([k,v])=>`<div class="metric"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
 renderEarnings(); draw(); remoteChart(selected); window.swingUI?.stock?.(); window.studio?.stock?.(); return;}""")
replace("renderEarnings();risk();draw()}","renderEarnings();risk();draw();remoteChart(selected)}")
if "const ticker = current.actual ? yahooSymbol(current.symbol) : '';" in s:
    # Production EOD build uses GitHub-published data only; disable failing live Yahoo worker requests.
    replace("const ticker = current.actual ? yahooSymbol(current.symbol) : '';", "const ticker = '';")
p.write_text(s,encoding='utf8')
