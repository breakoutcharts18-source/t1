"""Chrome smoke test with simulated prices, network responses and bundled reference rows."""
import http.server
import pathlib
import queue
import shutil
import subprocess
import sys
import tempfile
import threading

chrome = shutil.which('google-chrome') or shutil.which('google-chrome-stable')
if not chrome:
    if __import__('os').environ.get('GITHUB_ACTIONS') == 'true':
        raise RuntimeError("Expected Google Chrome on ubuntu-latest")
    print('Chrome not installed, skipping optional local browser check')
    sys.exit(0)

# The harness is injected into a temporary test page only, never the published build.
smoke = r"""
<script>
(async () => {
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const until=async (f,msg)=>{
   for(let i=0;i<150;i++){
     if(f())return;
     await new Promise(resolve=>setTimeout(resolve,40));
   }
   throw Error(msg);
 };
 const samples=new Set(),interactions=new Set();
 function audit(){
   const keys=new Set();
   for(const el of document.querySelectorAll('button,select,input,textarea,summary,a[href]')){
     if(!el.getClientRects().length)continue;
     if(el.id){check(!keys.has(el.id),'Repeated visible id '+el.id);keys.add(el.id)}
     if(el.matches('button'))check(el.textContent.trim()||el.ariaLabel||el.title||el.querySelector('svg,img'),'Unnamed button '+el.id);
     samples.add(el.id||el.tagName+':'+Object.keys(el.dataset).join(',')+':'+el.className);
   }
 }
 document.addEventListener('click',e=>{const b=e.target.closest('button,summary');if(b)interactions.add(b.id||b.textContent.trim())},true);
 const click=id=>{audit();document.getElementById(id).click()};
 const fill=(id,v)=>{
    const el=document.getElementById(id);
    el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
 };
 const includes=(id,part)=>document.getElementById(id)?.textContent.includes(part);
 const testFetch=window.fetch.bind(window);
 const send=body=>testFetch('/test-result',{method:'POST',body});
 // Execute the actual module worker under Chrome, replacing only its transport.
 // One bad previous-close file must block the commit and be evicted on retry.
 function fixtureWorker(){
   let bad=BAD_PRIOR;
   self.fetch=async url=>{
     if(!url.includes('githubusercontent'))return new Response('',{status:403});
     const [,d,m,y]=url.match(/full_(\d{2})(\d{2})(\d{4})/);
     const stamp=[d,'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[+m-1],y].join('-');
     const header='SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,TTL_TRD_QNTY';
     const entries=Array.from({length:1050},(_,i)=>['SIM'+i,'EQ',stamp,bad?55:100,100,110,92,100,100,100,1500000].join(','));
     bad=false;return new Response([header,...entries].join('\n'));
   };
   /* ACTUAL_WORKER */
   workerMain();
 }
 async function checkRecovery(){
   const target=Swing.expected();
   const start=new Date(Date.parse(target)-14*86400000).toISOString().slice(0,10);
   const base=dailyKit().days(start,target,Swing.session).at(-3);
   const seed=Object.fromEntries(Array.from({length:1050},(_,i)=>['SIM'+i,[[base,100,110,92,100,1500000]]]));
   await writeDB(seed,{source:'TejHQ',adjusted:true,latest:base},true);
   await loadDB();
   const run=(bad)=>updatePersonal({base,workerMain:{toString:()=>fixtureWorker.toString().replace('BAD_PRIOR',String(bad))},manual:true,status:()=>{}});
   let failed='';
   try{await run(true)}catch(e){failed=e.message}
   check(failed.includes('Insufficient matching prior closes'),'Wrong failure mode '+failed);
   await loadDB();
   check(metadata.latest===base&&actual.SIM0.length===1,'Bad download changed history');
   await run(false);
   check(metadata.days.length===2&&actual.SIM0.length===3&&metadata.latestProvider==='EkDost mirror','Delta sync or retry failed');
   check(window.swingUI.session.source==='EkDost mirror','Wrong price provider shown');
   await updatePersonal({base:target,workerMain:null,status:()=>{}});
   location.hash='prices';location.reload();
 }
 try{
   await until(()=>typeof storageReady!=='undefined'&&storageReady,'Price storage unavailable');
   await until(()=>$('fiiOpen')&&$('quickTour'),'Menu or tour failed to load');
   if(location.hash==='#prices'){
     check($('quickTour').hidden,'Tour covered saved prices');
     check(mode==='actual'&&metadata.latest===Swing.expected()&&actual.SIM0.length===3&&actual.SIM1049.length===3,'Price blocks lost after reload');
     await send('PASS '+innerWidth);return;
   }
   check(mode==='demo'&&selected.startsWith('DEMO-'),'Missing demo');
   check(document.querySelectorAll('#swScans button').length===6,'Missing presets');
   if(!location.hash){
     const guide=$('quickTour'),before=selected;
     check(!guide.hidden&&includes('tourCount','1 of 3'),'No first visit tour');
     check($('utilityMenu').querySelectorAll('.utilityItems button').length===4,'Unexpected tools');
     check(!['importBtn','demoBtn','masterBtn','intelBtn','importDialog'].some(id=>$(id)),'Manual data controls returned');
     check(!localStorage.getItem('eod-personal-consent-v2'),'Tour enabled prices without consent');
     click('tourNext');check(includes('tourCount','2 of 3')&&document.querySelector('.charthead.tourHighlight'),'Chart tour');
     click('tourNext');check(includes('tourCount','3 of 3')&&document.querySelector('.researchTabs.tourHighlight'),'Research tour');
     check(guide.getBoundingClientRect().right<=innerWidth+1&&guide.scrollWidth<=guide.clientWidth+1,'Tour overflow');
     click('tourBack');click('tourSkip');
     check(guide.hidden&&selected===before&&mode==='demo'&&!document.querySelector('.tourHighlight'),'Tour changed stock');
     click('hubMoreBtn');
     await until(()=>$('bcMoreDialog')?.open,'Settings dialog unavailable');
     check(includes('bcMoreDialog','Edge Lab')&&includes('bcMoreDialog','Journal')&&includes('bcMoreDialog','Data Health'),'Settings lost a workspace');
     check($('bcMoreDialog').contains($('utilityMenu')),'Data tools were not moved into Settings');
     click('bcMoreClose');
     const savedCtx=BC.ctx.get();
     BC.ctx.set({symbol:selected,list:[selected],originRoute:'radar',originTitle:'Smoke test'});
     document.querySelector('[data-hub="hub"]').click();
     await until(()=>$('bcCtxBar')?.textContent.includes(selected),'Selected stock context missing on Fundamentals');
     check(location.hash==='#hub','Fundamentals URL not retained');
     document.querySelector('[data-hub="scan"]').click();
     await until(()=>$('bcCtxBar')?.textContent.includes(selected),'Selected stock context missing on Charts');
     check(location.hash==='#scan','Charts URL not retained');
     BC.ctx.set(savedCtx);
     click('tourOpen');check(!guide.hidden,'Tour replay unavailable');
     $('syncEod').disabled=true;$('syncInfo').textContent='Checking fixture…';
     await until(()=>$('tourSync').disabled&&includes('tourStatus','Checking fixture'),'Missing progress');
     click('tourSkip');$('syncEod').disabled=false;$('syncInfo').textContent='';
     check(guide.hidden,'Skip while syncing failed');
     click('healthOpen');check(includes('tapeContent','Industry labels'),'Health link');click('tapeClose');
     click('dataBtn');check($('recovery').contains($('rebuildHistory'))&&!$('recovery').open,'Unprotected rebuild');click('closeData');
   }
   if(location.hash==='#reload'){
     check($('quickTour').hidden,'Skip preference lost');
     const savedScreens=JSON.parse(localStorage.getItem('breakouts-swing-v1:'+location.pathname+':demo:screens')||'[]');
     check(savedScreens.some(x=>x.name==='Persistence screen'),'Saved custom screen lost after reload');
     window.BCHub.open('portfolio');
     await until(()=>document.body.textContent.includes('PERSIST-TEST'),'Legacy saved portfolio position was not restored after reload');
     const legacyPortfolio=BC.readStore('breakouts-portfolio-v1',null);
     check(legacyPortfolio?.capital===123456&&legacyPortfolio?.positions?.[0]?.symbol==='PERSIST-TEST','Legacy portfolio fields changed during rebuild');
     click('swGoPlan');
     check($('sp-capital').value==='100000'&&$('star').textContent==='★','Plans or watchlist lost');
     check(document.documentElement.dataset.theme==='light','Theme lost');
     click('journalBtn');
     await until(()=>includes('jReport','3 weeks tight'),'Lost trade tags');
     click('swClose');
     for(const b of [...$('swScans').children]){
       b.click();check($('setup').value===b.dataset.kind,'Preset mismatch');
     }
     click('clearPreset');
     const originalFetch=window.fetch.bind(window);
     const mockReports=uri=>{
       if(uri.endsWith('concall-index.json')){
         const file='11111111-1111-1111-1111-111111111111.pdf',date='2026-08-10';
         const meta={date,period:'Q1 FY27',file,code:'532488',bucket:'His'};
         const who={speaker:'Test executive',page:3};
         const report={date,file,pdf:'https://www.bseindia.com/xml-data/corpfiling/AttachHis/'+file,
           evidence:[{...who,topic:'capacity',text:'Simulated factory commissioning comment.'}],
           goals:[{...who,metric:'growth',span:'quarter',basis:'Consolidated',end:'2026-09-30',low:18,high:22}]};
         return Response.json({schema:1,rev:'a'.repeat(40),checked:'2026-12-17T08:00:00+05:30',companies:{
           DIVISLAB:[{...meta,report},{...meta,period:'Q4 FY26',date:'2026-05-22',note:'summaries/Medicine/Example - Q4 FY26.md'}]}});
       }
       if(uri.includes('/prasoonvj-del/concalls/'))return new Response('# Example Q4 FY26\n*Filed on BSE 2026-05-22*\n### Risks & concerns flagged\n- Synthetic feed risk item about logistics');
       if(!uri.includes('NSE-fundamentals-desk/'))return null;
       const x='https://nsearchives.nseindia.com/corporate/ixbrl/INTEGRATED_FILING_TEST.html';
       const day=Swing.expected();
       if(uri.endsWith('/index.json'))return Response.json({holdings_qe:['2026-09-30','2026-06-30'],updated:day+'T15:31+05:30',dates:[day]});
       if(uri.endsWith('/days/'+day+'.json'))return Response.json({date:day,generated:day+'T15:30+05:30',
         announcements:[{time:day+' 15:00:01',sym:'ROSSARI',subj:'New filing',text:'Backup filing sample',pdf:'https://nsearchives.nseindia.in/corporate/extra.pdf'}]});
       if(uri.endsWith('/holdings/2026-06-30.json'))return Response.json({qe:'2026-06-30',rows:{
         DIVISLAB:{sym:'DIVISLAB',qe:'2026-06-30',filed:'09-JUL-2026',xbrl:x,fii:10,dii:32,promoter:40,public:60}}});
       if(uri.endsWith('/holdings/2026-09-30.json'))return Response.json({qe:'2026-09-30',rows:{
         SAMPLE:{sym:'SAMPLE',qe:'2026-09-30',filed:'09-OCT-2026',xbrl:x,fii:10,fii_chg:1.15,dii:15,dii_chg:2.46},
         DIVISLAB:{sym:'DIVISLAB',qe:'2026-09-30',filed:'09-OCT-2026',xbrl:x,fii:12.37,dii:31,promoter:40,public:60}}});
       if(uri.endsWith('/fund/D.json'))return Response.json({DIVISLAB:{
         n:'Synthetic fixture',qe:'2026-09-30',nat:'Consolidated',filed:'07-Nov-2026 12:00:01',x,
         q:{s:'2026-07-01',e:'2026-09-30',rev:120,pat:20,eps:13.57},
         py:{s:'2025-07-01',e:'2025-09-30',rev:100,pat:10,eps:9.35}
       }});
       if(uri.endsWith('/profiles/D.json'))return Response.json({DIVISLAB:{
         ind:'Testing',d:'Fixture business profile used when the annual tables are empty.'}});
       return new Response('',{status:503});
     };
     window.fetch=async (url,opts)=>{
       const uri=String(url);
       if(uri.includes('NSE-fundamentals-desk/')||uri.endsWith('concall-index.json')||uri.includes('/prasoonvj-del/concalls/'))return mockReports(uri);
       if(uri.endsWith('research-health.json')){
         const csv='date,symbol,kind,text\n2027-12-31,TEST,ex,Dividend';
         const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(csv));
         const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
         return Response.json({schema:2,revision:'b'.repeat(40),updated:'2025-12-01 10:00 IST',feeds:{events:{ok:false,sha256}}});
       }
       if(uri.includes('ekdost-nse-data/')){
         if(uri.endsWith('/status.json'))return Response.json({updated:'2025-12-01 10:00 IST',parts:{industry:'ok',events:'blocked',pledge:'ok',announcements:'ok'}});
         if(uri.endsWith('/events.csv'))return new Response('date,symbol,kind,text\n2027-12-31,TEST,ex,Dividend');
         const k=uri.endsWith('/ann.csv')?'announcements':uri.endsWith('/pledge.csv')?'pledge':'industry';
         const csv=[researchFeeds().specs[k][1]];
         if(k==='announcements')csv.push(
           '2026-11-13,DIVISLAB,Analyst updates,Transcript of conference call,https://nsearchives.nseindia.com/first.pdf',
           '2026-11-13,DIVISLAB,Analyst updates,Transcript,https://nsearchives.nseindia.com/second.pdf',
           '2025-11-24,ROSSARI,Analysts/Institutional Investor Meet/Con. Call Updates,Sample meeting notice,https://nsearchives.nseindia.com/event.pdf',
           '2025-11-23,ROSSARI,Investor presentation,Sample deck,https://nsearchives.nseindia.com/deck.pdf',
           '2025-11-22,ROSSARI,Order win,Sample order,https://nsearchives.nseindia.com/order.pdf',
           '2025-11-21,ROSSARI,Credit rating,Sample rating,https://nsearchives.nseindia.com/rating.pdf');
         for(let i=0;i<2100;i++){
           const ticker=i?'EXAMPLE'+i:'TEST';
           csv.push(k==='announcements'?'2025-11-24,'+ticker+',Earnings call,'+'x'.repeat(250)+',https://nsearchives.nseindia.com/example.pdf':k==='pledge'?ticker+',2025-09-30,45,0,0':ticker+',Test industry');
         }
         return new Response(csv.join('\n'));
       }
       return originalFetch(url,opts);
     };
     click('tourOpen');check(!$('quickTour').hidden,'Tour unavailable before first sync');
     actual={TEST:demo[selected].map(row=>[...row])};
     actual.TEST.at(-1)[0]='2020-01-01';
     setMode('actual');
     await until(()=>window.autoResearch.sector('TEST')==='Test industry','Auto sector missing');
     check($('quickTour').hidden&&metrics[0].industry==='Test industry','Tour or sector mapping failed after prices');
     click('fiiOpen');
     await until(()=>includes('fiiDialog','DIVISLAB'),'Automatic ownership missing');
     check(includes('fiiDialog','+2.37')&&includes('fiiDialog','-1.00')&&!$('fiiDialog').querySelector('[type=file]'),'Quarter comparison');
     check(includes('fiiDialog','+1.15')&&includes('fiiDialog','+2.46'),'Missing provider change without prior filing');
     $('fiiDialog').close();
     click('tourOpen');check(mode==='actual'&&$('tourSync').hidden,'Tour switched to sample prices');
     click('tourSkip');
     click('insights');check($('listsPaused')&&!$('marketOverview'),'Stale markets should pause');click('tapeClose');
     const targetPanel=document.createElement('div');
     await until(()=>{window.autoResearch.panel(targetPanel,'TEST','finance');return targetPanel.textContent.includes('Call or meeting notice')&&targetPanel.textContent.includes('45.00%')},'Automatic research worker failed');
     check(window.autoResearch.calendar(['TEST']).status.includes('Archived file'),'Retained events shown as fresh');
     check(includes('summary','Stale data')&&metrics.every(x=>x.stale&&!x.three&&!x.vcp),'Stale signal leaked');
     click('marketCondition');
     check($('marketCondition').dataset.condition==='neutral'&&includes('conditionReport','Stale data')&&!$('conditionEvidence'),'Stale condition leaked');
     click('swClose');
     click('swingTab');
     check(!filtered.length&&$('scSave').disabled&&includes('scStatus','Sync'),'Stale Swing results');
     click('scReview');
     check(includes('scOutcomes','No saved lists'),'Demo archive leaked into actual mode');
     click('scClose');click('allTab');
     // Simulated prices, the bundled ROSSARI reference data and controlled network failures.
     let available=false,release;
     window.fetch=async (url,opts)=>{
       const uri=String(url);
       if(uri.includes('NSE-fundamentals-desk/')||uri.endsWith('concall-index.json')||uri.includes('/prasoonvj-del/concalls/'))return mockReports(uri);
       if(uri.endsWith('/annual/ROSSARI.json')&&available)
         return Response.json({s:'ROSSARI',years:[2024,2025],b:{standalone:{o:[],k:{revenue:[120,150],profit:[5,7]}}}});
       if(uri.endsWith('/annual/SLOW.json'))return new Promise(resolve=>{release=resolve});
       if(uri.endsWith('/data/c/ROSSARI.json')&&available)
         return Response.json({symbol:'ROSSARI',years:{'2024-2025':{A:[{r:[['Product/Service','% of total Turnover'],['Sample activity','70']]}]}}});
       return new Response('',{status:503});
     };
     for(const s of ['ROSSARI','SLOW','NOFEED','DIVISLAB'])actual[s]=actual.TEST.map(row=>[...row]);
     setMode('actual');
     const researchTab=key=>document.querySelector('[data-research="'+key+'"]').click();
     window.studio.view('research');researchTab('finance');select('ROSSARI');
     const hasFrame=()=>document.querySelector('#researchBody iframe,#researchBody .tradingview-widget-container');
     await until(()=>includes('providerV07','Annual statements unavailable'),'Missing financial fallback');
     check(includes('providerV07','Quarterly performance')&&includes('providerV07','Rossari Biotech')&&!hasFrame(),'ROSSARI financials hidden');
     check($('providerV07').querySelector('.reportRow a').href.endsWith('/NSE-ROSSARI/financials-overview/'),'TradingView financial link');
     check($('providerV07').querySelector('.qCard').getBoundingClientRect().height>40,'Quarterly card collapsed');
     check($('researchBody').scrollWidth<=$('researchBody').clientWidth+2,'Financials horizontal overflow');
     available=true;
     $('providerV07').querySelector('.reportNotice button').click();
     await until(()=>includes('providerV07','Annual performance'),'Annual retry failed');
     available=false;
     $('providerV07').querySelector('[data-calls]').click();
     await until(()=>includes('storyMount','Business profile unavailable'),'Missing profile fallback');
     check(!hasFrame()&&$('storyMount').querySelector('.reportRow a').href.endsWith('/NSE-ROSSARI/'),'Profile fallback frame or bad link');
     const call=$('storyMount').querySelector('.callDoc');
     check(call.textContent.includes('Transcript')&&call.textContent.includes('2026-10-22')&&call.querySelector('a').href.includes('/corporate/ROSSARI_22102026'),'Wrong ROSSARI transcript');
     check(call.querySelector('.snapshotNote')&&includes('storyMount','Sample meeting notice')&&includes('storyMount','Sample deck'),'Snapshot or exchange notice missing');
     await until(()=>includes('storyMount','Backup filing sample')&&includes('storyMount','Additional NSE filings'),'Daily filing supplement missing');
     const picker=$('storyMount').querySelector('[data-type]');
     picker.value='Ratings';picker.dispatchEvent(new Event('change'));
     check(includes('storyMount','Sample rating')&&!includes('storyMount','Sample order'),'Research filters failed');
     check($('researchBody').scrollWidth<=$('researchBody').clientWidth+2,'Business horizontal overflow');
     available=true;
     $('storyMount').querySelector('.reportNotice button').click();
     await until(()=>includes('storyMount','Sample activity'),'Business retry failed');
     available=false;
     researchTab('finance');select('SLOW');
     await until(()=>!!release,'Delayed company request not started');
     select('NOFEED');
     release(Response.json({s:'SLOW',years:[2025],b:{standalone:{o:[],k:{revenue:[100]}}}}));
     await until(()=>includes('providerV07','Annual statements unavailable for NOFEED'),'Missing unavailable state');
     check(!hasFrame()&&!includes('providerV07','Annual performance')&&includes('providerV07','No quarterly figures'),'Previous company leaked into empty view');
     $('providerV07').querySelector('[data-calls]').click();
     check(includes('storyMount','No linked transcript')&&!$('storyMount').querySelector('.callDoc'),'Call filing leaked between companies');
     researchTab('story');select('ROSSARI');
     await until(()=>includes('storyMount','Sample activity'),'Cached business data lost');
     select('DIVISLAB');researchTab('finance');
     await until(()=>includes('providerV07','13.57')&&includes('providerV07','12.37%')&&includes('providerV07','Revenue rose 20.0%'),'Filing data missing');
     const top=$('providerV07').querySelector('.qCard');
     check(top.textContent.includes('13.57')&&top.textContent.includes('Consolidated')&&!top.textContent.includes('MCapital'),'Wrong quarter source');
     check($('providerV07').querySelector('.legacyResearch .qCard')&&!$('providerV07').querySelector('.legacyResearch').open,'Missing reference archive');
     check($('researchBody').scrollWidth<=$('researchBody').clientWidth+2,'Updated quarter overflow');
     researchTab('story');
     await until(()=>includes('storyMount','Fixture business profile'),'Secondary profile missing');
     check(![...$('storyMount').querySelectorAll('.reportNotice')].some(n=>n.offsetHeight),'Failed primary profile visible');
     check($('storyMount').querySelectorAll('.callDoc').length===1&&$('storyMount').querySelectorAll('.callDoc a').length>=2,'Duplicate DIVISLAB transcripts');
     check(includes('storyMount','Revenue rose 20.0%')&&$('researchBody').scrollWidth<=$('researchBody').clientWidth+2,'Business filing brief missing or overflowing');
     await until(()=>includes('storyMount','Simulated factory')&&includes('storyMount','Reported 20.00%'),'Direct excerpt or target failed');
     const review=$('storyMount').querySelector('.callsReview');
     check(review.querySelector('.callFact a').href.endsWith('#page=3')&&review.querySelector('.promiseRow').textContent.includes('Met'),'Broken call evidence');
     const pickCall=review.querySelector('select');
     pickCall.value='1';pickCall.dispatchEvent(new Event('change'));
     await until(()=>review.textContent.includes('Synthetic feed risk item'),'Missing secondary review');
     check(!review.textContent.includes('Simulated factory')&&review.textContent.includes('Third-party AI')&&$('researchBody').scrollWidth<=$('researchBody').clientWidth+2,'Mixed calls or overflow');
     select('NOFEED');
     check(!includes('storyMount','Synthetic feed risk item'),'Old call leaked');
     check(!includes('storyMount','Fixture business profile')&&!includes('storyMount','Revenue rose'),'Previous issuer leaked');
     window.studio.view('scan');select('TEST');
     const input=JSON.stringify(['TEST',actual.TEST.slice(-22)]);
     const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
     const id=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
     const session=actual.TEST.at(-1)[0],fix={schema:1,fee:.4,from:session,end:session,through:session,
       history:{},forward:{},ledger:[{d:session,stamp:session+'T19:00',state:'Mixed breadth',ids:{vcp:[id,'f'.repeat(64)]}}]};
     window.fetch=async url=>String(url).endsWith('/forward.json')?Response.json(fix):new Response('',{status:503});
     window.marketStudies.open('entries');
     await until(()=>!!document.querySelector('[data-scope-entry="forward"]'),'No recorded dates');
     document.querySelector('[data-scope-entry="forward"]').click();
     document.querySelector('#enIndividuals summary').click();
     await until(()=>includes('enMatch','1 of 2 matched'),'Frozen stock lookup failed');
     check(includes('enMatch','TEST')&&includes('enMatch','History unmatched'),'Selection silently changed');
     check($('tapeContent').scrollWidth<=$('tapeContent').clientWidth+2,'Forward record overflow');
     click('tapeClose');
     window.fetch=originalFetch;
     if(innerWidth>1000){
       check($('t1RightResize')&&$('t1RightClose')&&$('t1RightOpen'),'Desktop research controls missing');
       const ws=document.querySelector('.workspace');
       if(ws.classList.contains('t1-right-collapsed')||ws.classList.contains('bc-hide-right'))click('t1RightOpen');
       const rightPanel=document.querySelector('.panel.right'),resizeHandle=$('t1RightResize');
       const beforeWidth=rightPanel.getBoundingClientRect().width,beforeCols=getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns,handleX=resizeHandle.getBoundingClientRect().left+4;
       resizeHandle.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1,clientX:handleX}));
       resizeHandle.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,clientX:handleX-36}));
       resizeHandle.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,clientX:handleX-36}));
       const afterWidth=rightPanel.getBoundingClientRect().width,afterCols=getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns;
       check(afterWidth>beforeWidth+10&&afterCols!==beforeCols,'Research panel did not resize: '+beforeWidth+'→'+afterWidth+'; '+beforeCols+'→'+afterCols+'; var='+document.querySelector('.workspace').style.getPropertyValue('--t1-right-width')+'; display='+getComputedStyle(rightPanel).display+'; hidden='+rightPanel.hidden+'; wsClass='+document.querySelector('.workspace').className+'; mobile='+document.querySelector('.workspace').dataset.mobile);
       click('t1RightClose');await until(()=>document.querySelector('.workspace').classList.contains('t1-right-collapsed')||document.querySelector('.workspace').classList.contains('bc-hide-right'),'Desktop research panel did not close; class='+document.querySelector('.workspace').className+' width='+innerWidth+' display='+getComputedStyle(rightPanel).display);
       click('t1RightOpen');check(!document.querySelector('.workspace').classList.contains('t1-right-collapsed'),'Desktop research panel did not reopen');
       await checkRecovery();return;
     }
     // Chart workspace metadata, replay and research sidecar.
   check($('t1ChartSector')&&$('t1ChartStats'),'Chart header or stats row missing');
   check(includes('t1ChartStats','Structure')&&includes('t1ChartStats','RS change (21D)')&&
     includes('t1ChartStats','5D range')&&includes('t1ChartStats','ADR20'),'Chart stats incomplete');
   check($('t1RightResize')&&$('t1RightClose')&&$('t1RightOpen'),'Research panel controls missing');
   click('t1RightOpen');
   await until(()=>document.querySelector('.workspace').dataset.mobile==='research','Research bottom sheet did not open');
   check(getComputedStyle(document.querySelector('.panel.right')).position==='fixed','Research panel is not a mobile bottom sheet');
   document.querySelector('[data-research="trade"]').click();
   await until(()=>$('researchNotes')&&!$('researchNotes').hidden,'Trade Plan tab did not open');
   check($('t1Target')&&$('t1RiskAmount')&&$('t1Quantity')?.textContent==='Not available','Trade Plan fields or explicit quantity state missing');
   $('entry').value='100';$('entry').dispatchEvent(new Event('input',{bubbles:true}));
   $('stop').value='95';$('stop').dispatchEvent(new Event('input',{bubbles:true}));
   $('notes').value='Test plan note';$('t1Target').value='125';
   $('t1RiskAmount').value='1000';$('t1RiskAmount').dispatchEvent(new Event('input',{bubbles:true}));
   check($('t1Quantity').textContent==='200 shares'&&includes('t1QuantityBasis','₹5.00 risk/share'),'Risk-based whole-share sizing failed');
   $('stop').value='100';$('stop').dispatchEvent(new Event('input',{bubbles:true}));
   check($('t1Quantity').textContent==='Not available','Equal entry/stop must not produce a position size');
   $('stop').value='95';$('stop').dispatchEvent(new Event('input',{bubbles:true}));
   $('t1RiskAmount').value='50';$('t1RiskAmount').dispatchEvent(new Event('input',{bubbles:true}));
   check($('t1Quantity').textContent==='10 shares','Risk-budget change did not update whole-share quantity');
   $('t1RiskAmount').value='1000';$('t1RiskAmount').dispatchEvent(new Event('input',{bubbles:true}));
   click('t1SavePlan');
   const planKey='t1-trade-plan-v1:'+encodeURIComponent($('symbol').textContent.trim());
   const savedPlan=JSON.parse(localStorage.getItem(planKey)||'null');
   check(savedPlan?.entry==='100'&&savedPlan?.stop==='95'&&savedPlan?.target==='125'&&savedPlan?.riskAmount==='1000'&&savedPlan?.notes==='Test plan note','Trade Plan fields were not saved per symbol');
   document.querySelector('[data-research="concall"]').click();
   await until(()=>!$('researchConcall').hidden,'AI Concall tab did not open');
   await until(()=>includes('researchConcall','Not available')||includes('researchConcall','Transcript'),'Concall panel did not resolve to an explicit availability state');
   if(window.BC?.snapshot?.()?.mode==='demo'||includes('rightSub','Synthetic research example'))check(includes('researchConcall','Not available')&&!includes('researchConcall','AI research brief'),'Demo concall panel must show unavailable and must not show an AI brief; rendered: '+$('researchConcall').innerText.slice(0,500));
   click('t1RightClose');
   await until(()=>document.querySelector('.workspace').dataset.mobile==='chart','Research bottom sheet did not close');
   click('xReplay');
   await until(()=>$('xReplayRange')&&document.querySelector('dialog[open]'),'Chart replay dialog did not open');
   const replayRange=$('xReplayRange');
   replayRange.value=String(Math.max(0,Number(replayRange.max)-2));
   replayRange.dispatchEvent(new Event('input',{bubbles:true}));
   const replayBefore=$('xReplayDate').textContent;
   click('xReplayNext');
   await until(()=>$('xReplayDate').textContent!==replayBefore,'Replay did not advance one bar');
   click('xReplayExit');
   check(!document.querySelector('dialog[open]'),'Replay dialog did not close');
   await send('PASS '+innerWidth);
     return;
   }
   check(document.documentElement.scrollWidth<=innerWidth+2,'Page overflow '+document.documentElement.scrollWidth+' at '+innerWidth);
   await until(()=>$('chart').getAttribute('aria-label')?.includes(' D '),'Daily candles not rendered');
   const tool=sel=>document.querySelector(sel).click();
   check($('chart').clientHeight>=300,'Chart collapsed');
   check($('xStats').children.length===6,'No snapshot');
   const failed=metrics.find(x=>x.failed);
   check(failed&&!failed.ready&&stage(failed)==='Failed break'&&includes('list','Failed break'),'Contradictory risk label');
   const initialSymbol=selected;
   check([...document.querySelectorAll('#deskNav button')].map(b=>b.textContent).join('|')==='Markets|Screener|Research|Journal','Navigation order changed');
   click('insights');
   await until(()=>$('marketOverview'),'No markets dashboard');
   check(includes('marketOverview','Your shortlist')&&includes('marketOverview','DEMO-BETA'),'Swing list and dashboard disagree');
   check(includes('marketOverview','Invalidation')&&includes('marketOverview','Confirmation'),'Missing setup checks');
   check($('briefGroups').children.length===3,'Missing review groups');
   tool('[data-brief-group="Ready"]');
   check(!$('briefGroups').parentNode.querySelector('.briefStock'),'No forced matches');
   tool('[data-brief-group="Avoid"]');
   check(includes('marketOverview','Risk review')&&!includes('marketOverview','Invalidation'),'Failure mixed with entries');
   tool('[data-brief-group="Developing"]');
   check($('tapeContent').scrollWidth<=$('tapeContent').clientWidth+2,'Market overview overflow');
   tool('.briefStock');
   check(!$('tape').open&&selected==='DEMO-BETA','Stock did not open in chart');
   check(filtered.length===1&&$('next').disabled&&$('prev').disabled&&includes('marketReturn','Developing'),'Overview groups leaked into shortlist');
   click('next');check(selected==='DEMO-BETA','Single stock escaped into the universe');
   click('marketReturn');check(document.querySelector('.briefStock[aria-current=true]'),'Shortlist position lost');
   const leaders=[...document.querySelectorAll('[data-market-list="Industry leaders"] [data-inspect]')];
   check(leaders.length>=2,'Missing demo leaders');
   leaders[0].click();click('next');
   check(selected===leaders[1].dataset.inspect&&filtered.length===leaders.length,'Industry leader order changed');
   click('marketExit');check($('marketTrail').hidden&&filtered.length>2,'Could not exit overview');
   select(initialSymbol);
   // Isolate chart navigation from signal scoring. Feed eight out-of-order
   // demo rows through the real VCP renderer, with a conflicting search.
   const rankOrder=['MU','GAMMA','BETA','IOTA','ETA','DELTA','ZETA','ALPHA'].map(s=>'DEMO-'+s);
   const study=studyTape;
   studyTape=(...args)=>{
     const result=study(...args);
     result.radar.panel.vcp.rows=rankOrder.map(s=>({s,c:100,pivot:104,rs:92,gap:-4,dry:50}));
     return result;
   };
   fill('search',initialSymbol);
   window.marketStudies.market();
   click('insights');click('tp-daily');
   await until(()=>includes('tapeContent','Selection rules'),'No daily study');
   studyTape=study;
   tool('[data-radar="vcp"]');
   const rows=[...document.querySelectorAll('.dailyPick')];
   check(rows.length===8,'Missing VCP fixture');
   rows[2].scrollIntoView({block:'center'});
   const marketScroll=$('tape').querySelector('.sw-main').scrollTop;
   rows[2].click();
   const position=i=>check(selected===rankOrder[i]&&includes('marketPosition',(i+1)+' / 8')&&
     $('list').querySelector('.selected')?.dataset.symbol===selected,'Wrong VCP position '+i+' on '+innerWidth);
   position(2);
   check(includes('marketReturn','VCP')&&filtered.map(x=>x.symbol).join()===rankOrder.join(),'Wrong VCP order');
   check($('marketTrail').scrollWidth<=$('marketTrail').clientWidth+2&&$('next').getBoundingClientRect().width>0,'Hidden chart navigation');
   const arrow=key=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
   arrow('ArrowRight');position(3);
   $('prev').focus();click('prev');position(2);arrow('ArrowLeft');position(1);
   click('star');click('star');click('next');position(2);
   click('insights');
   check($('tape').open&&document.querySelector('.dailyPick[aria-current=true]')?.dataset.inspect===selected&&
     Math.abs($('tape').querySelector('.sw-main').scrollTop-marketScroll)<3,'Markets did not resume the VCP row');
   arrow('ArrowRight');position(2);
   document.querySelectorAll('.dailyPick')[7].click();
   click('next');position(0);click('prev');position(7);
   click('marketReturn');check(includes('tapeContent','VCP · 8'),'Wrong Markets return target');click('tapeClose');
   click('marketExit');
   check($('marketTrail').hidden&&$('search').value===initialSymbol&&filtered.length===1&&selected===initialSymbol,'Screener search not restored');
   fill('search','');click('insights');click('tp-daily');tool('.dailyPick');click('watchTab');
   check($('marketTrail').hidden&&watchOnly&&!filtered.length,'Watchlist retained the Markets queue');
   click('allTab');select(initialSymbol);click('insights');click('tp-daily');
   const noOverflow=()=>check($('tapeContent').scrollWidth<=$('tapeContent').clientWidth+2,'Radar overflow '+innerWidth);
   check(document.querySelectorAll('.dailyChoices button').length===9,'Missing daily choices');
   for(const k of ['early','quiet','pull','volume','sectors','recent','earnings','vcp','ready']){
     tool('[data-radar="'+k+'"]');noOverflow();
   }
   tool('[data-proof="history"]');
   check(includes('tapeContent','Profit factor')&&includes('tapeContent','Max drawdown'),'Missing net outcomes');
   tool('[data-radar="pull"]');noOverflow();
   check(includes('tapeContent','Earlier period'),'Missing split verification');
   tool('[data-proof="today"]');
   const preEntryFetch=window.fetch;
   const metricsFixture={n:2,days:1,wins:1,sum:2,up:5,down:-4,excess:1,gains:4,losses:2,matched:2,invalid:1,skipped:0,pending:0,check:0};
   const example={schema:1,fee:.4,ledger:[],end:'2026-12-17',from:'2026-06-18',through:'2026-12-17',ranked:1000,bench:126,
     history:{'vcp|10|open|All':metricsFixture},forward:{}};
   window.fetch=(url,options)=>String(url).endsWith('forward.json')?Promise.resolve(Response.json(example)):preEntryFetch(url,options);
   click('tp-entries');
   await until(()=>includes('tapeContent','Mean net return per fill'),'Entries did not render');
   check(includes('tapeContent','+1.00%')&&includes('tapeContent','+0.50 pp'),'Net or relative return');
   check(document.querySelectorAll('.enRow').length===4,'Missing entry methods');
   noOverflow();tool('[data-hold="40"]');fill('entrySetup','pull');fill('entryBreadth','Weak breadth');
   check(includes('tapeContent','No matching signals'),'Empty sample mislabeled');
   tool('[data-scope-entry="forward"]');noOverflow();
   check(includes('tapeContent','No forward sessions yet')&&!includes('tapeContent','+1.00%'),'Historical leak');
   window.fetch=preEntryFetch;
   click('tp-rotation');
   await until(()=>includes('tapeContent','Industry momentum'),'No group study');
   click('tp-breaks');check(includes('tapeContent','Failure date'),'Breakout tracking');
   const block=(mean)=>Object.fromEntries(['Ready','Developing','Avoid','ready','early','quiet','vcp','pull','volume'].map(key=>
     [key,{n:8,days:4,pending:3,missing:1,matched:8,mean,win:50,dd:2,loss:-1.5,benchmark:null,edge:null}]));
   const annual={schema:1,fee:.4,end:'2026-12-18',minRanked:800,inputs:510,bench:0,deltaDays:230,windows:{}};
   for(const [name,sessions] of [['365d',247],['100d',69],['100s',100]]){
     const w=annual.windows[name]={sessions,from:'2026-01-01',results:{}};
     for(const h of [5,10,20,40]){
       const conditions=Object.fromEntries(['All','Broad strength','Weak breadth','Mixed breadth'].map(k=>
         [k,block(k==='Weak breadth'?-3.12:h===40?4.21:1.24)]));
       w.results[h]={through:'2026-11-01',conditions};
     }
   }
   window.fetch=(url,options)=>String(url).endsWith('performance.json')?Promise.resolve(Response.json(annual)):preEntryFetch(url,options);
   click('tp-setups');check(includes('tapeContent','Volume breakout'),'Setup history missing');
   await until(()=>includes('tapeContent','+1.24%'),'Historical performance missing');
   noOverflow();fill('histWindow','100d');check(includes('tapeContent','69 trading sessions'),'Calendar days');
   fill('histWindow','100s');tool('[data-hist-hold="40"]');noOverflow();
   check(includes('tapeContent','100 trading sessions')&&includes('tapeContent','+4.21%'),'Trading sessions or hold');
   fill('histBreadth','Weak breadth');check(includes('tapeContent','-3.12%'),'Signal-day filter');
   tool('[data-edge-view="long"]');noOverflow();
   tool('[data-edge-state="Broad strength"]');tool('[data-edge-key="vcp"]');noOverflow();
   check(includes('tapeContent','Favourable history')&&includes('tapeContent','+2.17%'),'Broad VCP study');
   tool('[data-edge-state="Mixed breadth"]');tool('[data-edge-key="pull"]');noOverflow();
   check(includes('tapeContent','No setup clears')&&includes('tapeContent','2/5'),'Mixed evidence or year count');
   tool('[data-edge-state="Weak breadth"]');noOverflow();
   check(includes('tapeContent','No setup clears')&&includes('tapeContent','Forward test'),'Weak breadth check');
   tool('[data-edge-view="recent"]');check(includes('tapeContent','-3.12%'),'Recent state lost');
   window.fetch=preEntryFetch;
   click('tapeClose');click('journalBtn');click('jExecution');await until(()=>includes('tapeContent','Next open'),'Execution study missing');
   click('tapeClose');click('healthOpen');check(includes('tapeContent','Industry labels'),'Data health missing');
   click('tapeClose');click('timeTravel');
   const startDate=$('tpDate').value,finalDate=data[selected].at(-1)[0];
   check(startDate<finalDate&&includes('tpNote','Future hidden')&&!includes('tpChart',finalDate),'Replay leak');
   click('tpNext');check($('tpDate').value>startDate,'Replay step');
   click('tpBack');check($('tpDate').value===startDate,'Replay rewind');
   click('tapeClose');
   click('swingTab');
   check(!$('swingPanel').hidden&&!$('swScans').getClientRects().length,'Swing panel layout');
   check(filtered.length===1&&selected==='DEMO-BETA'&&!$('swingWhy').hidden,'Unexpected shortlist');
   click('scWhy');check(includes('screenDialog','Prior 20D high'),'Missing screen evidence');click('scClose');
   fill('search',failed.symbol);check(!filtered.length&&includes('scStatus','Failed breakout'),'Missing exclusion');
   fill('search','');click('scEdit');fill('scRS','70');click('scApply');click('sc-leaders');
   check(filtered.length===2&&includes('scHeading','70'),'Rules did not apply');
   click('scSave');check($('scSave').disabled,'Repeated save possible');
   click('scCustomSave');fill('scCustomName','Persistence screen');click('scCustomConfirm');
   check([...$('scCustomSelect').options].some(x=>x.value==='Persistence screen'),'Custom screen was not saved');
   click('sc-base');click('scReview');
   check(includes('scOutcomes','DEMO-DELTA')&&includes('scOutcomes','Pending'),'Saved ranking changed');
   click('scClose');click('allTab');select(initialSymbol);
   check($('swingPanel').hidden&&filtered.length>2,'Radar not restored');
   for(const tf of ['W','M','D']){
     tool('[data-tf="'+tf+'"]');
     await until(()=>$('chart').getAttribute('aria-label').includes(' '+tf+' '),'Timeframe did not render '+tf);
   }
   click('xStudies');fill('xType','EMA');fill('xLength0',10);click('xApply');
   await until(()=>includes('xAverages','EMA 10'),'Average settings');
   for(const b of document.querySelectorAll('button[data-range]'))b.click();
   for(const id of ['xPivot','xMarks']){click(id);click(id)}
   click('xRS');click('xPlus');click('xMinus');click('xReset');
   click('xFocus');check(document.body.classList.contains('focusChart'),'Focus mode');click('xFocus');
   click('xDraw');tool('[data-tool="level"]');check(includes('xDraw','Cancel'),'Drawing state');click('xDraw');
   click('xMoreSignals');check($('xExtra').children.length===5,'Advanced filters');
   click('xMoreSignals');
   click('insights');click('backtest');fill('labSetup','three');fill('labRange','list');click('labRun');
   await until(()=>includes('labMsg','symbols tested'),'Backtest failed');
   check($('labResults').querySelector('.eqLine'),'Missing trade curve');
   check(includes('executionStudy','Breadth on signal'),'Missing execution breakdown');
   click('closeLab');
   check(document.documentElement.scrollWidth<=innerWidth+2,'Chart overflow');
   document.querySelector('#summary button').click();
   check(includes('swTitle','Market breadth'),'Breadth did not open');
   check(includes('conditionReport','Sample only')&&!$('conditionEvidence'),'Sample classified as live');
   {
     const saved=metrics,priorMode=mode,date=Swing.expected(),colors=new Set();
     const sample=(p20,p50,prior,hi,lo)=>Array.from({length:100},(_,i)=>({
       date,quality:true,swing:{held:0,cross:0,h21:+(i<hi),l21:+(i>=100-lo),
         hist:Array.from({length:6},(_,j)=>[new Date(Date.parse(date)-j*86400000).toISOString().slice(0,10),
           +(i<(j===5?prior:p20)),+(i<p50)])}
     }));
     mode='actual';metrics=[];swingUI.market();
     check(includes('conditionReport','No prices')&&!$('conditionEvidence'),'Empty refresh left a live condition');
     metrics=sample(80,70,60,10,2).slice(0,29);swingUI.market();
     check(includes('conditionReport','Limited sample')&&!$('conditionEvidence'),'Small sample classified');
     click('swClose');
     for(const [tone,title,key,values] of [
       ['strong','Strong Market','Broad strength',[55,50,55,11,10]],
       ['mixed','Mixed Market','Mixed breadth',[42,49,47,10,15]],
       ['weak','Weak Market','Weak breadth',[39,44,40,10,11]]]){
       metrics=sample(...values);swingUI.market();
       const card=$('marketCondition'),label=card.querySelector('b');
       check(card.dataset.condition===tone&&label.textContent===title&&label.scrollWidth<=label.clientWidth+1,'Market card '+tone+' at '+innerWidth);
       colors.add(getComputedStyle(card).color);
       click('marketCondition');
       const panel=$('conditionReport');
       check(panel.dataset.condition===tone&&panel.querySelector('strong').textContent===title&&panel.scrollWidth<=panel.clientWidth+1,'Condition report '+tone);
       check(panel.querySelector('.conditionReadings').textContent.includes(values[3]+' / '+values[4]),'Wrong monthly extremes');
       click('conditionEvidence');
       check($('tape').open&&document.querySelector('[data-edge-state][aria-pressed=true]')?.dataset.edgeState===key,'Setup evidence mismatch '+tone);
       noOverflow();click('tapeClose');
     }
     check(colors.size===3,'Condition colours indistinguishable');
     metrics=saved;mode=priorMode;swingUI.market();
   }
   click('swGoPlan');
   check($('researchPlan').getBoundingClientRect().width>0,'Hidden planner');
   for(const [key,v] of Object.entries({capital:100000,risk:0.5,cap:20,entry:100,stop:98}))fill('sp-'+key,v);
   check(includes('spSize','200 shares'),'Position size');
   fill('sp-limit',99);check($('savePlan').disabled,'Price ceiling ignored');
   fill('sp-limit',101);click('savePlan');
   check(includes('spStatus','saved locally'),'Plan save');
   click('seePlans');
   check(!$('jHistory').hidden&&includes('jHistory',selected),'Plan history');
   click('swClose');$('spReplay').open=true;fill('rpKind','three');click('rpRun');
   check(includes('rpResult','signals'),'Replay failed');
   click('journalBtn');
   await until(()=>includes('jReport','Start with your tradebook'),'Journal did not open');
   const sample=['symbol,isin,trade_date,exchange,segment,trade_type,quantity,price,trade_id,order_id,order_execution_time',
     'TEST,INE000000001,2026-11-02,NSE,EQ,buy,10,100,1,1,2026-11-02T09:17:00',
     'TEST,INE000000001,2026-11-03,NSE,EQ,sell,5,110,2,2,2026-11-03T09:18:00',
     'TEST,INE000000001,2026-11-04,NSE,EQ,sell,5,114,3,3,2026-11-04T09:18:00'].join('\n');
   const upload=async (file)=>{
     const list=new DataTransfer();list.items.add(new File([file],'synthetic.csv'));
     $('jFile').files=list.files;
     await $('jFile').onchange({target:$('jFile')});
   };
   await upload(sample);await upload(sample);
   check(includes('jMessage','3 duplicates'),'Duplicate detection');
   await upload(sample.replace(',110,',',120,'));
   check(includes('jMessage','Conflicting'),'Conflict handling');
   fill('jBasis','gross');check(includes('jReport','₹120.00'),'Realised P&L');
   check($('jReport').querySelector('.eqLine'),'Missing realised P&L curve');
   document.querySelector('[data-trade]').click();
   fill('jSetup','three');click('jSave');
   await until(()=>includes('jStatus','Saved'),'Tags not saved');
   click('swClose');click('star');click('themeToggle');
   await send('AUDIT '+innerWidth+' controls/groups '+samples.size+' button interactions (unique) '+interactions.size);
   localStorage.setItem('breakouts-portfolio-v1',JSON.stringify({capital:123456,positions:[{symbol:'PERSIST-TEST',date:'2026-12-22',entry:100,qty:3,stop:90,target:120,tag:'Persistence smoke'}],closed:[]}));
   location.hash='reload';location.reload();
 }catch(e){await send('FAIL '+innerWidth+' '+e.message+' '+String(e.stack).slice(0,480))}
})();
</script>
"""

out = queue.Queue()
site = pathlib.Path(sys.argv[1]).read_text(encoding='utf8')
worker = site[site.index('function workerMain(){'):site.index('async function sync(manual=false,rebuild=false)')]
smoke = smoke.replace('/* ACTUAL_WORKER */',worker)
site = site.replace("indexedDB.open('breakouts-eod-v1',1)", "indexedDB.open('fixture-'+location.pathname,1)")
module = pathlib.Path(__file__).with_name('fii_flows.js').read_text(encoding='utf8')
site = site.replace('</body></html>', '<script>'+module+'</script>'+smoke+'</body></html>').encode()

class Page(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/':
            body = b'<iframe width="1440" height="900" src="/desktop/"></iframe><iframe width="1024" height="900" src="/tablet/"></iframe><iframe width="390" height="844" src="/mobile/"></iframe>'
            content_type = "text/html;charset=utf-8"
        elif self.path in ('/desktop/','/tablet/','/mobile/'):
            body = site
            content_type = "text/html;charset=utf-8"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header('Content-Security-Policy',"default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != '/test-result':
            self.send_error(404)
            return
        msg = self.rfile.read(min(1024,int(self.headers['Content-Length']))).decode()
        self.send_response(204)
        self.end_headers()
        out.put(msg)

with tempfile.TemporaryDirectory() as profile, http.server.ThreadingHTTPServer(('127.0.0.1',0),Page) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    proc=subprocess.Popen([chrome,'--headless','--disable-dev-shm-usage','--no-first-run','--disable-background-networking',
                           '--user-data-dir='+profile,'--window-size=1600,1900','http://127.0.0.1:%d/'%server.server_port])
    try:
        results=set()
        while len(results)<3:
            result=out.get(timeout=35)
            print(result,flush=True)
            if result.startswith('AUDIT '):continue
            assert result.startswith('PASS '),result
            results.add(result)
        assert results=={'PASS 1440','PASS 1024','PASS 390'}
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        server.shutdown()
