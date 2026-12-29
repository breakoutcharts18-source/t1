// A non-modal tour of the actual workspace. Never switch data sets for a tour.
(()=>{
  'use strict';
  const menu=$('utilityMenu'),sync=$('syncEod'),info=$('syncInfo'),desk=document.querySelector('.workspace');
  $('healthOpen').onclick=()=>window.marketStudies?.open?window.marketStudies.open('feed'):(window.BC?.ensureChunk?.('chart')||Promise.resolve()).then(()=>window.marketStudies?.open?.('feed'));
  const storage=$('dataDialog'),tools=storage.querySelector('.toolbar');
  const terms=menu.querySelector('a'),rebuild=$('rebuildHistory');
  if(terms)tools.before(terms);
  const recovery=document.createElement('details');
  recovery.id='recovery';
  recovery.innerHTML='<summary>Recovery</summary><p>Rebuilding checks a fresh history before replacing the saved prices. Clearing prices keeps your watchlist and notes.</p>';
  if(rebuild)recovery.append(rebuild);
  else recovery.querySelector('p').textContent='Clearing local prices keeps your watchlist and notes.';
  if(Object.keys(instrumentMaster).length){
    const reset=document.createElement('button');
    reset.textContent='Use automatic classifications';
    reset.onclick=()=>{
      if(!confirm('Remove your previous local classifications, including exclusions? Automatic industry labels do not verify security eligibility.'))return;
      localStorage.removeItem('breakouts-master-v3');
      instrumentMaster={};masterInfo={};reset.remove();scan();
    };
    recovery.append(reset);
  }
  recovery.append($('clearActual'));tools.after(recovery);
  storage.addEventListener('close',()=>{recovery.open=false});
  const guide=document.createElement('section');
  guide.id='quickTour';guide.hidden=true;
  guide.setAttribute('role','region');guide.setAttribute('aria-label','Quick tour');
  guide.innerHTML=`
    <div class="guideRow">
      <div class="guideSteps" aria-hidden="true"><i></i><i></i><i></i></div>
      <span id="tourCount"></span><button id="tourSkip">Skip tour</button>
    </div>
    <div aria-live="polite" aria-atomic="true"><h2 id="tourTitle"></h2><p id="tourText"></p></div>
    <div id="tourStatus" role="status"></div>
    <div class="guideRow">
      <button id="tourBack">Back</button><button id="tourNext">Next →</button>
      <button id="tourSync">Start sync</button>
    </div>`;
  document.body.append(guide);
  const key='breakouts-quick-tour:'+location.pathname;
  const mobile=()=>matchMedia('(max-width:760px)').matches;
  const steps=[
    ['Find a stock','Search by symbol or open Swing for a shorter list. Tap the star on a chart to keep a stock in Watchlist.','.radarControls','radar'],
    ['Read the chart','Select a stock to see price and volume. Change the time range or try Replay to practise with future candles hidden.','.charthead','chart'],
    ['Research and plan','Open Financials for results or Business for call transcripts. Trade Plan uses your entry and stop to calculate position size.','.researchTabs','research']
  ];
  let index=0,original,highlight;
  function progress(){
    if(guide.hidden)return;
    const busy=sync.disabled,failed=info.dataset.kind==='error';
    $('tourSync').hidden=mode==='actual'&&!busy;
    $('tourSync').disabled=busy||!storageReady;
    $('tourSync').textContent=busy?'Syncing…':failed?'Retry sync':'Start sync';
    $('tourStatus').textContent=busy||failed?info.textContent:
      mode==='actual'?'':!storageReady?'Local storage unavailable. Allow site storage to sync.':
        'Sample prices · Sync once to enable automatic updates on this device.';
    $('tourStatus').hidden=!$('tourStatus').textContent;
    $('tourStatus').classList.toggle('guideError',failed||!storageReady);
  }
  function drawStep(){
    const [title,text,selector,panel]=steps[index];
    guide.dataset.step=index;
    $('tourCount').textContent='Quick tour · '+(index+1)+' of '+steps.length;
    $('tourTitle').textContent=title;$('tourText').textContent=text;
    $('tourBack').hidden=index===0;
    $('tourNext').textContent=index===steps.length-1?'Finish':'Next →';
    guide.querySelectorAll('i').forEach((el,n)=>el.classList.toggle('seen',n<=index));
    highlight?.classList.remove('tourHighlight');
    window.studio?.view?.(index===2?'research':'scan');
    if(mobile())document.querySelector('.mobiletabs [data-mobile="'+panel+'"]').click();
    highlight=document.querySelector(selector);highlight.classList.add('tourHighlight');
    if(mobile())highlight.scrollIntoView({block:'nearest'});
    progress();
  }
  function close(restore=true){
    if(guide.hidden)return;
    const focused=guide.contains(document.activeElement);
    guide.hidden=true;highlight?.classList.remove('tourHighlight');
    try{localStorage.setItem(key,'done')}catch{}
    if(restore&&original){
      window.studio?.view?.(original.view);
      if(mobile())document.querySelector('.mobiletabs [data-mobile="'+original.panel+'"]')?.click();
      if(original.focus&&!document.body.classList.contains('focusChart'))$('xFocus').click();
      if(mobile())window.scrollTo(0,original.y);
    }
    if(focused)(original?.manual?menu.querySelector('summary'):sync).focus({preventScroll:true});
  }
  function start(manual){
    if(document.querySelector('dialog[open]'))return;
    if(!window.studio&&window.BC?.ensureChunk)window.BC.ensureChunk('chart').catch(()=>{});
    if(guide.hidden)original={manual,view:document.body.dataset.view||'scan',panel:desk.dataset.mobile,
      y:scrollY,focus:document.body.classList.contains('focusChart')};
    index=0;guide.hidden=false;drawStep();
    if(manual)$('tourNext').focus({preventScroll:true});
  }
  $('tourOpen').onclick=()=>start(true);
  $('tourSkip').onclick=()=>close();
  $('tourBack').onclick=()=>{if(index>0){--index;drawStep();if(!index)$('tourNext').focus()}};
  $('tourNext').onclick=()=>{if(index+1===steps.length)close();else{++index;drawStep()}};
  $('tourSync').onclick=()=>sync.click();
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')){
      if(menu.open){menu.open=false;menu.querySelector('summary').focus()}
      else close();
    }
  });
  document.addEventListener('click',e=>{
    if(!guide.hidden&&e.isTrusted&&e.target.closest('#deskNav,.mobiletabs,.utilityItems,#journalBtn')&&
       !e.target.closest('#tourOpen'))close(false);
  },true);
  window.addEventListener('prices-active',()=>close());
  window.addEventListener('hashchange',()=>close(false));
  const observer=new MutationObserver(()=>{
    if(guide.hidden)return;
    if(mode==='actual'&&!sync.disabled&&info.dataset.kind==='ok')close();
    else progress();
  });
  observer.observe(sync,{attributes:true,attributeFilter:['disabled']});
  observer.observe(info,{childList:true,attributes:true,attributeFilter:['data-kind']});
  function welcome(){
    if(mode!=='demo'||location.hash||Object.keys(actual).length)return;
    try{if(localStorage.getItem(key)==='done')return}catch{}
    start(false);
  }
  if(storageReady||storeError)welcome();
  else window.addEventListener('prices-ready',welcome,{once:true});
})();
