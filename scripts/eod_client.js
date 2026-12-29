/* Same-origin server EOD sync. Legacy browser history and research are never overwritten. */
(function(){
const wrap=document.createElement('div');wrap.id='syncControl';wrap.style.cssText='display:inline-flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:118px;max-width:230px;vertical-align:middle';
const button=document.createElement('button');button.id='syncEod';button.textContent='↻ Sync';button.className='primary';button.style.cssText='width:100%';wrap.append(button);($('importBtn')||$('syncAnchor')).before(wrap);
const level=document.createElement('details');level.id='syncLevel';level.style.cssText='font-size:10px;color:var(--muted);';
level.innerHTML='<summary id="syncLevelSummary" style="cursor:pointer;list-style:disclosure-closed;padding:2px 1px">Sync level · waiting</summary><div style="padding:3px 2px 5px"><progress id="syncLevelProgress" max="3" value="0" style="width:100%;height:5px"></progress><div id="syncLevelText" style="line-height:1.4">Market snapshot → validation → activation</div><div style="margin-top:3px">Scope: EOD radar. Fundamentals, events, deals and FII/DII refresh on their own schedules.</div><div style="margin-top:3px">Stock chart history: loaded on demand when a chart is opened.</div></div>';
wrap.append(level);
const info=document.createElement('span');info.id='syncInfo';info.setAttribute('role','status');info.setAttribute('aria-live','polite');info.style.cssText='font-size:10px;white-space:normal;max-width:230px';wrap.append(info);
const cacheKey='breakouts-server-radar-v1',attemptKey='breakouts-server-radar-next-auto-v1';let busy=false,manualSync=false,nextAutoAt=0;try{nextAutoAt=Number(localStorage.getItem(attemptKey))||0}catch{}
const status=(s,kind='')=>{info.textContent=s;info.title=s;button.title=s||'Sync end-of-day market data';info.dataset.kind=kind;};
const setSyncLevel=(step,label,detail,kind='')=>{const summary=$('syncLevelSummary'),bar=$('syncLevelProgress'),text=$('syncLevelText');if(summary)summary.textContent='Sync level · '+label;if(bar)bar.value=step;if(text)text.textContent=detail||'';level.dataset.kind=kind;if(busy&&step>0&&manualSync)level.open=true;window.dispatchEvent(new CustomEvent('bc-sync-level',{detail:{step,label,detail,kind}}));};
function validate(j){
 if(!j||j.schema!==1||!/^[a-f0-9]{24}$/.test(j.version)||typeof j.source!=='string'||!j.source.trim()||j.source.length>120||typeof j.adjusted!=='boolean'||eodDateError(j.latest)||typeof j.generatedAt!=='string'||!Number.isFinite(Date.parse(j.generatedAt))||Date.parse(j.generatedAt)>Date.now()+5*60*1000||!j.provenance||typeof j.provenance.official_refresh!=='boolean'||typeof j.provenance.history_source!=='string'||!Number.isInteger(j.provenance.history_sessions)||!Number.isInteger(j.provenance.symbols_with_274_sessions)||!Array.isArray(j.metrics)||j.count!==j.metrics.length||!j.count||j.count>15000)throw Error('Invalid radar manifest');
 const p=j.provenance,allowedSources=p.official_refresh?['NSE official archive']:['GitHub-published EOD mirror','Public NSE-report mirror fallback'];if((p.latest_session&&p.latest_session!==j.latest)||(p.latest_source&&!allowedSources.includes(p.latest_source))||!Number.isInteger(p.history_sessions)||p.history_sessions<1||!Number.isInteger(p.symbols_with_274_sessions)||p.symbols_with_274_sessions<1)throw Error('Invalid source provenance');
 const seen=new Set();let latest='';
 for(const x of j.metrics){const optText=v=>x.excluded===true?(v===undefined||typeof v==='string'):typeof v==='string';if(!x||typeof x.symbol!=='string'||!/^[A-Z0-9&_.-]{1,40}$/.test(x.symbol)||['__PROTO__','CONSTRUCTOR','PROTOTYPE','.','..'].includes(x.symbol)||seen.has(x.symbol)||eodDateError(x.date)||x.date>j.latest||!Number.isFinite(x.close)||x.close<=0||!Number.isInteger(x.n)||x.n<1||x.n>3000||!optText(x.name)||!optText(x.industry))throw Error('Invalid radar row');seen.add(x.symbol);if(x.date>latest)latest=x.date;}
 if(latest!==j.latest)throw Error('Radar date mismatch');return j;
}
const stored=()=>{try{return validate(JSON.parse(localStorage.getItem(cacheKey)||'null'))}catch{return null}};
window.__t1HasCachedServerEod=()=>!!stored();
function sourceLabel(j){
 if(j.provenance.official_refresh)return 'LATEST SESSION: NSE OFFICIAL ARCHIVE';
 const proof=j.provenance.archive_parity;
 if(proof?.session===j.latest&&proof.sources?.length===2)return 'LATEST SESSION: NSE BHAVCOPY · TWO MATCHING GITHUB MIRRORS';
 return 'LATEST SESSION: GITHUB-PUBLISHED EOD MIRROR';
}
function sourceDetail(j){const published=new Date(j.generatedAt).toLocaleString();const rawHist=String(j.provenance.history_source||'');const cleanHist=/sandeep|ekdost|tejhq/i.test(rawHist)?'NSE EOD archive':rawHist;return sourceLabel(j)+' · Published: '+published+' · Session: '+j.latest+' · '+j.count+' symbols · History: '+cleanHist+' ('+j.provenance.history_sessions+' sessions)'+(j.adjusted?' · provider-declared adjusted':' · unadjusted prices');}
// At 16:00 IST the expected session rolls over, often before the archive is published.
// 05:30 IST on that expected date is before the cutoff, so the same exchange
// calendar gives the preceding session even across holidays and special weekends.
function pendingClose(latest,expected){
 return latest<expected && latest===Swing.expected(new Date(expected+'T00:00:00Z'));
}
function nextCheck(minutes){
 nextAutoAt=Date.now()+minutes*60*1000;
 try{localStorage.setItem(attemptKey,String(nextAutoAt))}catch{}
}
let activeExpected='';
function activate(j){
 const expected=Swing.expected(),pending=pendingClose(j.latest,expected);
 const changed=remoteSnapshot?.version!==j.version||activeExpected!==expected;
 if(remoteSnapshot?.version!==j.version)remoteCharts=Object.create(null);
 remoteSnapshot=j;
 activeExpected=expected;
 if(mode==='actual'){
  data=remoteCharts;
  scan(); // eodFreshness still marks every historical row stale and disables current setups.
  if(changed)window.dispatchEvent(new Event('prices-active'));
 }else setMode('actual');
 const detail=sourceDetail(j);
 if(pending){
  const message='Waiting for the '+expected+' close. Showing '+j.latest+' for history only. Current signals are paused. T1 will retry automatically.';
  status(message,'warning');
  info.title=message+' '+detail;
  setSyncLevel(3,'Awaiting '+expected,message,'warning');
  notice(message);
 }else{
  status(detail,eodFreshness(j.latest)?'error':j.provenance.official_refresh?'ok':'warning');
  button.title='Refresh NSE EOD snapshot ('+j.latest+' · '+j.count+' symbols)';
 }
 return pending;
}
function localLatest(){return Object.values(actual).reduce((d,a)=>a.length&&last(a)[0]>d?last(a)[0]:d,'');}
async function sync(manual=false){
 if(busy)return;busy=true;manualSync=manual;nextCheck(30);button.disabled=true;button.textContent='↻ Syncing…';setSyncLevel(1,'1 / 3 · Fetching','Requesting the latest published EOD radar and market universe.','busy');status('Checking server EOD…','busy');
 try{
  const response=await fetch('./eod/radar.json',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Server radar HTTP '+response.status);
  const raw=await response.text();if(raw.length>8_000_000)throw Error('Radar too large');
  setSyncLevel(2,'2 / 3 · Validating','Checking source date, provenance, unique symbols, prices and universe coverage.','busy');
  const j=validate(JSON.parse(raw)),old=remoteSnapshot||stored(),previous=[old?.latest||'',localLatest()].filter(Boolean).sort().at(-1)||'';
  if(previous&&j.latest<previous)throw Error('Older dataset refused');
  const now=new Date(),freshness=eodFreshness(j.latest,now);
  if(freshness&&!pendingClose(j.latest,Swing.expected(now)))throw Error(freshness);
  if(old&&j.count<old.count*.8)throw Error('Unexpected universe coverage drop');
  if(!old&&Object.keys(actual).length&&manual&&!confirm('Switch to server EOD? Local prices and research are retained separately.')){status('Server EOD switch cancelled; local prices and research retained.','warning');setSyncLevel(0,'Cancelled','Server EOD was not activated. Existing local prices and research are retained.','warning');return;}
  if(!old&&Object.keys(actual).length&&!manual){status('Local import retained; automatic server switch skipped.','warning');setSyncLevel(0,'Not switched','Local imported history remains active. Use Sync to explicitly switch to the server EOD dataset.','warning');return;}
  setSyncLevel(3,'3 / 3 · Activating','Publishing validated market metrics to this session and refreshing the local radar cache.','busy');
  let cacheWarn='';
  if(old?.version!==j.version||JSON.stringify(old?.equitySymbols)!==JSON.stringify(j.equitySymbols)){try{localStorage.setItem(cacheKey,raw)}catch{cacheWarn='Radar loaded; offline radar cache unavailable. Local history retained.';}}
  const isPending=activate(j);
  if(cacheWarn)notice(cacheWarn);
  if(isPending){nextCheck(5);return;}
  nextCheck(30);setSyncLevel(3,'Complete · '+j.count.toLocaleString()+' stocks','EOD snapshot '+j.latest+' is active. Chart histories load individually when opened.','ok');
 }catch(e){nextCheck(5);const cached=remoteSnapshot||stored();status(cached?sourceDetail(cached)+' · refresh failed':localLatest()?'Saved '+localLatest()+' · server unavailable':'Server EOD unavailable','error');info.title=e.message;setSyncLevel(0,'Stopped · '+e.message,'No new snapshot was activated. Previously validated data is retained.','error');if(manual)notice('Server EOD refresh failed: '+e.message+'. Existing prices and watchlist retained.');}
 finally{busy=false;manualSync=false;level.open=false;button.disabled=false;button.textContent='↻ Sync';}
}
button.onclick=()=>sync(true);$('scanBtn').hidden=true;
const dataDialogHandler=$('dataBtn').onclick;$('dataBtn').onclick=()=>{dataDialogHandler();if(mode==='actual'&&remoteSnapshot)$('dataDetails').textContent=sourceDetail(remoteSnapshot)+' · Provenance: '+(remoteSnapshot.provenance.official_refresh?'Official NSE archive URL: '+(remoteSnapshot.provenance.official_url||'not recorded'):'No successful official NSE archive download for this refresh.')+' · '+remoteSnapshot.provenance.symbols_with_274_sessions+' symbols have at least 274 sessions · Server radar; charts downloaded individually. Existing local price history remains separate.';};
const backupHandler=$('backupData').onclick;$('backupData').onclick=async()=>{if(remoteSnapshot&&!confirm('Export the separate locally imported history, not the server dataset?'))return;if(!Object.keys(actual).length&&db)await loadDB();backupHandler();};
const clearHandler=$('clearActual').onclick;$('clearActual').onclick=()=>{if(remoteSnapshot){notice('Local history is protected while using server prices.');return;}clearHandler();};
const auto=()=>{
 if(!storageReady||document.hidden||busy||document.querySelector('dialog[open]'))return;
 // Re-evaluate an open tab at the session boundary, even before the next download.
 if(mode==='actual'&&remoteSnapshot&&activeExpected!==Swing.expected()){
  activate(remoteSnapshot);
  nextAutoAt=0;
 }
 if(Date.now()>=nextAutoAt)sync(false);
};
let attempts=0;
const start=()=>{
 if(!storageReady&&attempts++<30){setTimeout(start,500);return;}
 const j=stored();
 if(j&&(!localLatest()||j.latest>=localLatest())){
  const pending=activate(j);
  if(pending&&nextAutoAt>Date.now()+5*60*1000)nextCheck(5);
  if(!eodFreshness(j.latest)&&!nextAutoAt)nextCheck(30);
 }else if(localLatest()){
  status((metadata.source||'Local import')+' · '+localLatest());
  if(!nextAutoAt)nextCheck(30);
 }
 auto();
};
setTimeout(start,0);
window.addEventListener('focus',auto);document.addEventListener('visibilitychange',auto);
// Poll only the deadline. Downloads remain throttled across reloads.
setInterval(auto,60*1000);
})();
