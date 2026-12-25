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
replace("let storageReady=false;", """let remoteSnapshot=null,remoteCharts=Object.create(null),remotePending=new Map();
function remoteMetrics(){
 const nums=['change','near','high','adr','turn','s20','s50','s200','vol','rvol','r1','r2','r3','pivot','gap','ret21','ret63','raw','rawPast'];
 return remoteSnapshot.metrics.map(base=>{
  const x={...base};for(const k of nums)if(x[k]===null||!finite(x[k]))x[k]=NaN;
  const sym=x.symbol,ref=Object.hasOwn(referenceMaster,sym)?referenceMaster[sym]:{},manual=Object.hasOwn(instrumentMaster,sym)?instrumentMaster[sym]:{};
  const suspect=/(ETF|BEES|REIT|INVIT|GILT|LIQUID|LOWVOL|^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX)/i.test(sym)||ref.excluded===true;
  x.name=manual.name||ref.name||'';x.industry=manual.industry||ref.sector||'';x.verified=manual.type==='equity';const unresolved=base.excluded===true||base.adjustmentStatus==='unresolved';x.excluded=unresolved||manual.type==='exclude'||(!x.verified&&suspect);x.mapped=x.verified||!!ref.sector&&!x.excluded;x.quality=!x.excluded&&finite(x.turn)&&x.turn>=2&&x.close>=30;
  return x;
 });
}
async function remoteChart(sym){
 const snap=remoteSnapshot;if(mode!=='actual'||!snap||!sym||remoteCharts[sym])return;
 const key=snap.version+':'+sym;if(remotePending.has(key))return;
 const expected=snap.metrics.find(x=>x.symbol===sym);if(!expected)return;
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
replace("function scan(){const latest=Object.values(data).reduce((d,a)=>a.length&&last(a)[0]>d?last(a)[0]:d,'');metrics=Object.entries(data).filter(([s,a])=>a.length).map(([s,a])=>calc(s,a));","function scan(){const remote=mode==='actual'&&remoteSnapshot;const latest=remote?remote.latest:Object.values(data).reduce((d,a)=>a.length&&last(a)[0]>d?last(a)[0]:d,'');metrics=remote?remoteMetrics():Object.entries(data).filter(([s,a])=>a.length).map(([s,a])=>calc(s,a));if(remote){$('mode').textContent='EOD · '+remote.source+' · '+remote.latest;notice('EOD session '+remote.latest+' loaded ('+remote.count+' symbols). Charts load individually when opened.');}")
replace("const flagged=mode==='actual'&&metadata.bridgeIssues||{};","const flagged=!remote&&mode==='actual'&&metadata.bridgeIssues||{};")
replace("if(!data[selected])select(filtered[0]?.symbol||'');else renderStock()","if(!(remote?metrics.some(x=>x.symbol===selected):data[selected]))select(filtered[0]?.symbol||'');else renderStock()")
replace("data=m==='demo'?demo:actual;","data=m==='demo'?demo:remoteSnapshot?remoteCharts:actual;")
replace("renderEarnings();risk();draw()}","renderEarnings();risk();draw();remoteChart(selected)}")
if "const ticker = current.actual ? yahooSymbol(current.symbol) : '';" in s:
    # Production EOD build uses GitHub-published data only; disable failing live Yahoo worker requests.
    replace("const ticker = current.actual ? yahooSymbol(current.symbol) : '';", "const ticker = '';")
p.write_text(s,encoding='utf8')
