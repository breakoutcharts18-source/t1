// The elected tab writes the validated snapshot. Other tabs only re-read their
// own IndexedDB after a commit. Never send symbols, fills or prices across tabs.
let channel,checking=false,needsRead=false,scheduledTarget='';
const blocked=()=>document.hidden||document.querySelector('dialog[open]:not(#tape)')||$('tape')?.classList.contains('travel');
const allowed=()=>storageReady&&db&&hasConsent()&&(!Object.keys(actual).length||metadata.source==='TejHQ');
async function reconcile(){
  const saved=await readSavedMeta();
  if(!saved||saved.source!=='TejHQ'||(saved.updated===metadata.updated&&saved.latest===metadata.latest))return;
  await loadDB();
  if(mode==='actual'){data=actual;scan()}else setMode('actual');
  if(localLatest()===Swing.expected()){
    status('Current · '+localLatest(),'ok');
    notice('Prices updated in another tab · '+localLatest()+' · '+(metadata.latestProvider||metadata.source));
  }
}
async function runSync(manual,rebuild=false,readOnly=false){
  if(busy||checking)return;
  checking=true;
  async function work(){
    if(db&&storageReady){await reconcile();needsRead=false}
    if(readOnly||!manual&&(!allowed()||blocked()||localLatest()===Swing.expected()))return;
    const before=metadata.updated;
    scheduledTarget=Swing.expected();
    await sync(manual,rebuild);
    if(metadata.updated&&metadata.updated!==before)channel?.postMessage('saved');
  }
  try{
    if(navigator.locks?.request)await navigator.locks.request('breakouts-eod-sync',{ifAvailable:true},async lock=>{
      if(lock)return work();
      needsRead=true;
      if(manual)status('Sync in another tab · waiting for prices');
    });
    else await work();
  }catch(e){
    status('Sync unavailable','error');notice('Sync unavailable · '+e.message+'. Saved prices retained.');
  }finally{checking=false}
}
function autoCheck(){
  if(busy||checking||blocked()||!allowed())return;
  const target=Swing.expected();
  const due=localLatest()!==target&&(scheduledTarget!==target||Date.now()-lastAttempt>=900000);
  if(due||needsRead)runSync(false,false,!due);
}
try{
  channel=new BroadcastChannel('prices:'+location.pathname);
  channel.onmessage=event=>{if(event.data==='saved'){needsRead=true;autoCheck()}};
}catch{}
button.onclick=()=>runSync(true);
const rebuild=document.createElement('button');
rebuild.textContent='Rebuild history';rebuild.id='rebuildHistory';
rebuild.onclick=()=>{if(!busy&&confirm('Re-download and verify historical prices? Your existing prices stay until the replacement passes checks.'))runSync(true,true)};
$('utilityMenu').querySelector('.utilityItems').append(rebuild);
$('scanBtn').hidden=true;
window.priceSyncState=()=>({enabled:hasConsent(),busy,lastAttempt,custom:!!Object.keys(actual).length&&metadata.source!=='TejHQ'});
setTimeout(autoCheck,4000);
for(const event of ['focus','pageshow'])window.addEventListener(event,autoCheck);
window.addEventListener('online',()=>{scheduledTarget='';autoCheck()});
document.addEventListener('visibilitychange',autoCheck);
document.addEventListener('close',autoCheck,true);
setInterval(autoCheck,60000);
