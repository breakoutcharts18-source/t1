/* Shares the terminal's active selection and existing universe. No external requests. */
(()=>{
  'use strict';
  const sets=Swing.setups, kinds=Object.keys(sets);
  const money=(n,d=2)=>finite(n)?'₹'+fmt(n,d):'—';
  const pct=(n,d=1)=>finite(n)?fmt(n,d)+'%':'—';
  const color=n=>n>0?'sw-up':n<0?'sw-down':'';
  const change=n=>finite(n)?`<em class="${color(n)}">${n>0?'+':''}${fmt(n)} pp</em>`:'';
  const bar=n=>`<span class="sw-bar"><i style="width:${n||0}%"></i></span>${pct(n,0)}`;
  const cards=rows=>`<div class="sw-metrics">${rows.map(([a,b,c])=>`<div class="sw-metric"><small>${a}</small><strong class="${color(c)}">${b}</strong></div>`).join('')}</div>`;
  const table=(titles,rows)=>`<div class="sw-scroll"><table><thead><tr>${titles.map(s=>`<th>${s}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(s=>`<td>${s}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
  const opts=(choices,value)=>Object.entries(choices).map(([k,v])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(v)}</option>`).join('');
  const num=(id,label,v='')=>`<label>${label}<input type="number" inputmode="decimal" min="0" step="any" id="${id}" value="${esc(v)}"></label>`;
  const value=id=>$(id).valueAsNumber;
  const optional=id=>$(id).validity.badInput?NaN:$(id).value===''?0:value(id);
  const nowIST=()=>new Date(Date.now()+19800000).toISOString().slice(0,19);
  const dialog=document.createElement('dialog');
  dialog.className='sw sw-dialog';
  dialog.setAttribute('aria-labelledby','swTitle');
  document.body.append(dialog);
  function show(title,body){
    dialog.innerHTML=`<div class="sw-head"><h2 id="swTitle">${title}</h2><button id="swClose">Close ×</button></div><div class="sw-main">${body}</div>`;
    $('swClose').onclick=()=>dialog.close();
    if(!dialog.open)dialog.showModal();
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren()});
  let view,latest,source,stale;
  $('prePreset').hidden=true;
  $('search').insertAdjacentHTML('afterend','<div class="sw sw-scan" id="swScans"></div><div id="swHelp"></div>');
  const mobile=tab=>document.querySelector('.mobiletabs [data-mobile="'+tab+'"]')?.click();
  function explain(){
    const k=$('setup').value;
    for(const b of $('swScans').children){
      b.classList.toggle('active',b.dataset.kind===k);
      b.setAttribute('aria-pressed',String(b.dataset.kind===k));
    }
    $('swHelp').textContent=stale?'Current setups paused. Check the session date.':Swing.definitions[k]||'Counts use the momentum universe. Select a setup to reset filters.';
  }
  $('swScans').onclick=e=>{
    const k=e.target.closest('button')?.dataset.kind;
    if(!k)return;
    $('clearPreset').click();
    preset(k,k==='ready'?'80':'0',2);
    if(!filtered.length)select('');
    explain();
  };
  for(const id of ['clearPreset','leaderPreset','prePreset','setup']){
    $(id).addEventListener(id==='setup'?'change':'click',explain);
  }
  // Display names only. Saved journals and setup studies use the original breadth keys.
  const conditions={
    'Broad strength':{tone:'strong',title:'Strong Market'},
    'Mixed breadth':{tone:'mixed',title:'Mixed Market'},
    'Weak breadth':{tone:'weak',title:'Weak Market'}
  };
  const marketLabel=state=>conditions[state]?.title||state;
  function condition(){
    if(mode==='demo')return {title:'Sample only',note:'These are example prices. Sync to see the market condition for the latest close.'};
    if(!latest)return {title:'No prices',note:'Sync to load end-of-day prices.'};
    if(stale)return {title:'Stale data',note:eodFreshness(latest)+' · Sync to check for a newer close. Figures below are historical.'};
    const pr=typeof window!=='undefined'&&window.BCRegime?.getPrimary&&window.BC?.snapshot?window.BCRegime.getPrimary(window.BC.snapshot()):null;
    if(pr&&pr.label&&pr.label!=='Unknown'){
      const tone=pr.tone==='pos'?'strong':pr.tone==='neg'?'weak':'mixed';
      return {tone,title:pr.displayTitle||pr.label,primary:pr};
    }
    return conditions[view.state]||{title:'Limited sample',note:'Too few stocks or sessions to classify the market. The available figures are shown below.'};
  }
  function market(){
    latest=metrics.reduce((d,x)=>x.date>d?x.date:d,'');
    const rawSource=mode==='demo'?'Synthetic':(typeof remoteSnapshot!=='undefined'&&remoteSnapshot?.source)||metadata.latestProvider||metadata.source||'Local import';
    source=/sandeep|ekdost|tejhq|fundamentals.?desk/i.test(rawSource)?'NSE EOD':rawSource;
    stale=mode==='actual'&&!!eodFreshness(latest);
    view=Swing.breadth(metrics,latest);
    const {today:t,stats,held,cross}=view;
    const {tone='neutral',title}=condition();
    const tiles=[
      [esc(source)+' · EOD',esc(latest)||'—'],
      ['Above SMA 20',pct(t.p20)+' '+change(view.delta)],
      ['Above SMA 50',pct(t.p50)+' '+change(view.delta50)],
      ['1M highs / lows',stats[21]?stats[21].hi+' / '+stats[21].lo:'—'],
      ['Held all 5 days',cross?pct(100*held/cross,0)+' <em>'+held+' / '+cross+'</em>':'—']
    ];
    $('summary').classList.add('sw-band');
    $('summary').innerHTML=`<button id="marketCondition" data-condition="${tone}" aria-haspopup="dialog"
      aria-label="Market status, ${title}. Open market breadth details">
      <small>Market status ↗</small><b>${title}</b></button>`+
      tiles.map(([a,b])=>`<button aria-haspopup="dialog"><small>${a}</small><b>${b}</b></button>`).join('');
    $('summary').onclick=()=>{
      if(mode==='actual'&&stale!==!!eodFreshness(latest))market();
      breadthDialog();
    };
    if(dialog.open&&$('conditionReport'))breadthDialog();
    const eligible=metrics.filter(x=>x.quality&&!x.stale);
    $('swScans').innerHTML=kinds.map(k=>{
      const count=eligible.filter(x=>x[k]&&(k!=='ready'||x.rs>=80)).length;
      return `<button data-kind="${k}" title="${esc(Swing.definitions[k])}">${sets[k]} <span>${stale?'—':count}</span></button>`;
    }).join('');
    explain();
  }
  if(typeof window!=='undefined'){
    window.addEventListener('bc-regime-ready',()=>{if(typeof metrics!=='undefined'&&metrics.length)market()});
  }
  function conditionReport(){
    const {tone='neutral',title,note,primary}=condition();
    const {today,delta,delta50,stats,eligible}=view;
    const extremes=stats[21];
    const trend=delta>0?'rose':delta<0?'fell':'was unchanged';
    const balance=extremes?.hi>extremes?.lo?'More stocks made new monthly highs than lows.':
      extremes?.hi<extremes?.lo?'More stocks made new monthly lows than highs.':'Monthly highs and lows were equal.';
    const reason=tone==='mixed'?' The readings fall short of a full match for either direction.':'';
    const loadedLabel=marketLabel(view.state);
    const primNote=primary?`<p class="sw-note" style="margin-top:6px"><b>Primary regime (${esc(primary.universe)}):</b> ${esc(primary.adaptiveState||primary.label)} · Cap ${primary.exposureCapPct??'—'}% (${esc(primary.source)}). Supporting loaded-tape breadth (${eligible} stocks): <b>${esc(loadedLabel)}</b>${primary.supporting?.marketHealth?.healthScore!=null?` · Market Health Score: <b>${primary.supporting.marketHealth.healthScore}/100</b> (${esc(primary.supporting.marketHealth.exposurePosture)})`:''}. Broader tape includes smaller/less-liquid stocks and can read weaker than Liquid-500.</p>`:'';
    return `<section id="conditionReport" data-condition="${tone}">
      <div class="sw-row sw-between"><strong>${title}</strong>
        ${!note&&window.marketStudies?.openConditionEvidence?'<button id="conditionEvidence" class="sw-link">Compare setups →</button>':''}</div>
      <p>${note?esc(note):`The share of stocks above their 20-day average ${trend} over five sessions. ${balance}${reason}`}</p>
      ${primNote}
      ${note?'':`<div class="conditionReadings">
        <div>Above SMA 20<b>${pct(today.p20)} ${change(delta)}</b></div>
        <div>Above SMA 50<b>${pct(today.p50)} ${change(delta50)}</b></div>
        <div>1M highs / lows<b>${extremes ? `${extremes.hi} / ${extremes.lo}` : '—'}</b></div>
      </div>`}
      <details><summary>How the market is classified</summary>
        <p><b>Primary Regime (Overview, Chart &amp; Radar)</b> · Liquid-500 proxy causal breadth (≥₹2 cr turnover, ≥₹30 price, top 500) matching the pre-2024 historical research universe.</p>
        <p><b>Loaded-Tape Supporting Read</b> · Strong ≥55% above 20D &amp; ≥50% above 50D; Weak &lt;40% and &lt;45% respectively with falling 20D share and more 1M lows than highs; Mixed otherwise.</p>
      </details>
    </section>`;
  }
  function breadthDialog(){
    const {history,stats,groups,eligible,held,cross,state}=view;
    const scroll=dialog.querySelector('.sw-main')?.scrollTop||0;
    const expanded=$('conditionReport')?.querySelector('details').open;
    show('Market breadth',`
      <div class="sw-row sw-between"><span class="sw-kicker">${esc(source)} · ${esc(latest)||'No prices'}</span><em>${eligible} eligible / ${metrics.length} loaded · ${rankUniverse} RS ranked</em></div>
      ${conditionReport()}
      <div class="sw-split"><div><h3>Participation by session</h3>
      ${history.length?table(['Session','Above SMA 20','Above SMA 50','50D sample'],history.map(t=>[t.d,bar(t.p20),bar(t.p50),t.n])):'<p>No current session to compare.</p>'}
      </div><div><h3>Fresh highs and lows</h3>
      ${table(['Window','High','Low','Eligible'],[21,63,126,252].map((n,i)=>[[1,3,6,12][i]+'M · '+n+'d',stats[n]?.hi??'—',stats[n]?.lo??'—',stats[n]?.n??0]))}
      <h3>Breakout follow-through</h3><div class="sw-call"><b>${cross?pct(100*held/cross):'—'}</b> · ${held} of ${cross} held
      <p>Closes crossing the previous 20-day high by 0–5% that stayed at or above that level on all five subsequent daily closes. Last 20 mature signal bars per eligible stock. The Breakouts tab also tracks larger crosses and flags missing sessions.</p></div></div></div>
      <h3>Industry leadership</h3>
      ${groups.length?table(['Industry ↗','3M high share','Highs','RS ≥ 90','Sample'],groups.map((g,i)=>[`<button class="sw-link" data-group="${i}">${esc(g.name)}</button>`,bar(g.h/g.n*100),g.h,g.leaders,g.n])):'<p>Groups need industry mapping and at least three eligible stocks with 64 sessions.</p>'}
      <details><summary>How to read breadth</summary>
      <p>The universe uses the current momentum filter (price ≥ ₹30 and 20-day average turnover ≥ ₹2 cr). Stale and flagged names are excluded. Verify instrument type. This history uses today’s survivors, so it can differ from historical index breadth. Fresh extremes compare high or low to the prior full window.</p>
      <p>These are research filters. Test their impact in your journal. Session check uses the 2026 NSE calendar and a weekday estimate in other years. Regular close at 15:30 IST.</p></details>`);
    if(expanded)$('conditionReport').querySelector('details').open=true;
    dialog.querySelector('.sw-main').scrollTop=scroll;
    if($('conditionEvidence'))$('conditionEvidence').onclick=()=>{
      dialog.close();window.marketStudies.openConditionEvidence(state);
    };
    dialog.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>{
      dialog.close();$('clearPreset').click();$('industryFilter').value=groups[+b.dataset.group].name;
      $('sort').value='rs';filter();select(filtered[0]?.symbol||'');mobile('radar');
    });
  }

  // Personal notes and trade fills are scoped to this Pages project and browser.
  const scope='breakouts-swing-v1:'+location.pathname.replace(/index\.html$/,'');
  function read(key,fallback){
    const raw=localStorage.getItem(scope+key);
    return raw===null?fallback:JSON.parse(raw);
  }
  const save=(key,v)=>localStorage.setItem(scope+key,JSON.stringify(v));
  const planList=()=>read('plans-'+mode,[]);
  const labels={'':'Untagged',...sets,...Lab.extra,bo3:'3BO Pro',strong:'Strong start',other:'Other'};
  const regimes=['','Broad strength','Mixed breadth','Weak breadth','Limited sample','Stale data'];
  const regimeOptions=Object.fromEntries(regimes.map(s=>[s,s||'Unknown']));
  const drafts=new Map();
  let displayed='';
  function stock(){
    const x=metrics.find(z=>z.symbol===selected),host=$('researchPlan');
    if(!x){displayed='';host.innerHTML='<p>Choose a stock from Radar to build a plan.</p>';return}
    const id=key(),signature=[id,x.date,x.close,x.stale,view.state].join('|');
    if(displayed===signature)return;
    displayed=signature;
    let plans=[],err='';
    try{plans=planList()}catch{err='Local plans unavailable. Check browser storage.'}
    const bookId=window.BC?.getModule('portfolio')?.getActivePortfolio()?.id;
    const prior=plans.findLast(p=>p.symbol===x.symbol&&(!p.bookId||p.bookId===bookId)),same=prior?.date===x.date?prior:null;
    const settings=plans.at(-1);
    const matched=[...kinds,...Object.keys(Lab.extra)].filter(k=>x[k]);
    const initial={
      kind:matched.includes($('setup').value)?$('setup').value:matched[0]||'',
      capital:settings?.capital??'',risk:settings?.risk??.25,cap:settings?.cap??20,
      entry:rec().entry||'',stop:rec().stop||'',limit:'',held:'',avg:'',note:'',...same,
      ...drafts.get(id+'|'+x.date)
    };
    const regime=mode==='demo'?'Demo':x.stale?'Stale data':view.state;
    const field=(key,label)=>num('sp-'+key,label,initial[key]);
    const warning=x.stale||x.excluded;
    host.innerHTML=`
      <span class="sw-kicker">${esc(regime)} · ${esc(x.date)}</span>
      <p>${warning?'History only. Check price freshness, continuity and instrument type.':matched.length?'Matched '+matched.map(k=>labels[k]).join(' · '):'No early setup matched. Review the chart before tagging.'}</p>
      <div id="spForm">
      <label>Setup<select id="sp-kind">${opts(labels,initial.kind)}</select></label>
      <p id="spWhy"></p>
      <div class="sw-fields">${field('capital','Trading capital ₹')}${field('risk','Risk budget %')}${field('entry','Planned entry ₹')}${field('stop','Stop ₹')}${field('cap','Position cap %')}${field('limit','Max price ₹ · optional')}</div>
      <div class="sw-row"><em>Reference only</em>
      ${finite(x.pivot)?`<button id="usePivot">Pivot ${money(x.pivot)}</button>`:''}
      ${x.swing?.low?`<button id="useLow">Day low ${money(x.swing.low)}</button>`:''}</div>
      <details ${+initial.held?'open':''}><summary>Existing position / scale in</summary>
      <div class="sw-fields">${field('held','Shares held')}${field('avg','Average cost ₹')}</div>
      <p>Existing risk and capital count toward both limits. A protected gain adds no extra risk budget.</p></details>
      <div id="spSize" aria-live="polite"></div>
      <p>Percentages are editable examples. Long only. Gaps, slippage and costs can increase losses.</p>
      <label>Thesis and invalidation<textarea id="sp-note" rows="2" maxlength="1600" placeholder="What would make me pass?">${esc(initial.note)}</textarea></label>
      <div class="sw-row"><button class="sw-primary" id="savePlan">Save plan</button><button id="skipPlan">Log pass</button><button id="seePlans">History</button></div>
      <p id="spStatus" role="status">${esc(err|| (prior?'Last saved '+prior.saved.replace('T',' ')+' IST':'Saved on this browser only.'))}</p>
      </div>
      <details id="spOpen"><summary>Strong start · manual check</summary>
      <p>Enter next-session prices manually. Use the prior session’s completed candle. This page has no live feed.</p>
      <div class="sw-fields">${num('ss-open','Open ₹')}${num('ss-low','Low so far ₹')}${num('ss-high','High so far ₹')}${num('ss-last','Last price ₹')}</div>
      <p>Prior close ${money(x.close)} · Prior high ${money(x.swing?.high)}</p><div id="ssResult" aria-live="polite"></div></details>
      <details id="spReplay"><summary>Historical replay · ${esc(x.symbol)}</summary>
      <p>One symbol, one position at a time. Enter at the next open if above the signal low and within your distance limit. Stop at that low or worse on a gap. Otherwise exit at next open after a close below SMA 20.</p>
      <label>Price setup<select id="rpKind">${opts(sets,initial.kind)}</select></label>
      <div class="sw-fields">${num('rpCost','Round-trip drag %',.3)}${num('rpGap','Max above low %',2)}</div>
      <button id="rpRun">Run replay</button><div id="rpResult"></div>
      <p>R = initial entry minus stop. Drag is a percentage of entry. No RS, breadth or earnings filters in replay. Daily bars assume fills, even on illiquid days. Verify adjustments and gaps. Historical results cannot predict returns.</p></details>`;
    const input=()=>Object.fromEntries(['capital','risk','entry','stop','cap','limit','held','avg','kind','note'].map(k=>[k,$('sp-'+k).value]));
    const sizing=()=>Swing.size(Object.fromEntries(['capital','risk','entry','stop','cap','limit','held','avg'].map(k=>[k,optional('sp-'+k)])));
    function reprice(){
      const v=input(),r=sizing();
      $('spWhy').textContent=Swing.definitions[v.kind]||Lab.rules[v.kind]||'Choose your own setup label for the journal.';
      if(document.body.dataset.view==='plan')window.proChart?.plan(+v.entry,+v.stop);
      $('savePlan').disabled=!!r.error||!r.qty||warning;
      $('spSize').innerHTML=r.error?`<div class="sw-call">${!v.capital||!v.entry||!v.stop?'Enter capital, entry and stop to size this position.':esc(r.error)}</div>`:`
        <div class="sw-call"><b>${fmt(r.qty,0)} ${+v.held?'additional ':''}shares</b> · ${r.over?'Above max price':!r.qty?'Budget or cap exhausted':r.byRisk<=r.byCapital?'Risk limited':'Capital limited'}
        <p>Planned loss ${money(r.loss)} / ${money(r.budget)} budget · ${money(r.distance)} per new share</p></div>
        ${cards([['Position cost',money(r.cost)],['Capital used',pct(r.exposure,2)],['Total shares',fmt(r.total,0)],['Blended price',money(r.blended)]])}`;
      return r;
    }
    function edit(){
      drafts.set(id+'|'+x.date,input());$('spStatus').textContent='Unsaved changes';reprice();
    }
    $('spForm').oninput=edit;
    for(const [button,target,price] of [['usePivot','entry',x.pivot],['useLow','stop',x.swing?.low]]){
      if($(button))$(button).onclick=()=>{$('sp-'+target).value=price.toFixed(2);edit()};
    }
    function record(pass){
      const r=reprice();
      if(!pass&&($('savePlan').disabled||mode==='actual'&&eodFreshness(x.date)))return;
      const saved=nowIST();
      try{
        const bookId=window.BC?.getModule('portfolio')?.getActivePortfolio()?.id;
        const p={...input(),symbol:x.symbol,date:x.date,regime,saved,pass,qty:pass?0:r.qty,loss:pass?0:r.loss,bookId};
        save('plans-'+mode,[...planList(),p]);
        window.dispatchEvent(new Event('t1-plan-change'));
        $('spStatus').textContent=(pass?'Pass':'Plan')+' saved locally · '+saved.slice(11)+' IST';
      }catch{$('spStatus').textContent='Save failed. Check browser storage.'}
    }
    $('savePlan').onclick=()=>record(false);
    $('skipPlan').onclick=()=>record(true);
    $('seePlans').onclick=journal;
    $('spOpen').oninput=()=>{
      const result=Swing.opening(Object.fromEntries(['open','low','high','last'].map(k=>[k,value('ss-'+k)])),x.close,x.swing?.high);
      $('ssResult').innerHTML=warning?'Check prior EOD data first.':result.error?'Enter valid prices for all four fields.':
        result.checks.map((yes,i)=>`<div class="${yes?'sw-up':'sw-down'}">${yes?'✓':'×'} ${['Open above prior close','Low held prior close','Last above prior high'][i]}</div>`).join('');
    };
    $('rpRun').onclick=()=>{
      const a=data[x.symbol],fee=value('rpCost'),gap=value('rpGap'),kind=$('rpKind').value;
      if(!a?.length||a.length<22||x.unverifiedBridge){$('rpResult').textContent='Load at least 22 sessions with verified continuity.';return}
      if(!(fee>=0&&fee<=100&&gap>0&&gap<=100)){$('rpResult').textContent='Check drag and distance percentages.';return}
      const r=Swing.replay(a,kind,rows=>calc(x.symbol,rows),fee,gap);
      $('rpResult').innerHTML=`<p>${esc(source)} · ${esc(a[0][0])} – ${esc(a.at(-1)[0])}<br>${r.signals} signals · ${r.passes} skipped · ${r.open} open</p>
        ${cards([['Closed',r.n],['Win rate',pct(r.rate)],['Average R',fmt(r.avg,2),r.avg],['Max drawdown',fmt(r.dd,2)+' R']])}
        ${r.n?table(['Signal','Entry date','Entry','Stop','Exit date','Exit','Reason','R'],r.logs.map(t=>[t.signal,t.entry,fmt(t.price,2),fmt(t.stop,2),t.date,fmt(t.exit,2),t.reason,fmt(t.r,2)])):'<p>No completed trades under these assumptions.</p>'}`;
    };
    $('spReplay').oninput=()=>{$('rpResult').replaceChildren()};
    reprice();
  }
  $('star').insertAdjacentHTML('beforebegin','<button id="swGoPlan">Plan</button>');
  $('swGoPlan').onclick=()=>{mobile('research');$('planTab').click();$('planTab').focus()};


  // Merge and commit inside one transaction, including across multiple open tabs.
  function bookTransaction(edit){
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open(scope+'journal',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('book');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result,t=db.transaction('book',edit?'readwrite':'readonly');
        const s=t.objectStore('book'),get=s.get('local');
        let result,error;
        get.onsuccess=()=>{
          try{
            result=get.result||{fills:[],tags:{}};
            if(edit){edit(result);s.put(result,'local')}
          }catch(e){error=e;t.abort()}
        };
        t.oncomplete=()=>{db.close();resolve(result)};
        t.onabort=()=>{db.close();reject(error||t.error||Error('Storage error'))};
      };
    });
  }
  function download(name,rows){
    const quote=v=>{
      let s=String(v??'');
      if(typeof v==='string'&&/^\s*[=+\-@]/.test(s))s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  function journal(){
    const fromHistory=this===$('seePlans');
    const demoMode=mode==='demo';
    show('Trading journal',`
      <div class="sw-row sw-between"><span class="sw-kicker">Private · This browser</span>
      <div><button id="jTrades" class="sw-active">Closed trades</button> <button id="jExecution">Entry &amp; exit review</button> <button id="jPlans">${demoMode?'Demo plans':'Saved plans'}</button></div></div>
      <div id="jBody">
      <div class="sw-row sw-between"><label>Import broker equity tradebook CSV<input type="file" id="jFile" accept=".csv,text/csv"></label>
      <label>Profit basis<select id="jBasis"><option value="net">Estimated net</option><option value="gross">Gross realised</option></select></label>
      <label>Trade type<select id="jType"><option value="all">All closed</option><option value="swing">Overnight</option><option value="intraday">Same day</option></select></label>
      <button id="jExport">Export CSV</button></div>
      <p id="jMessage" role="status">Loading saved fills…</p><div id="jReport"></div>
      <details><summary>How the journal counts trades and costs</summary>
      <p>Use a complete tradebook starting flat. Imports merge by date, exchange, ISIN and trade ID. Repeated fills are ignored. A trade starts when inventory rises from zero and ends when it returns to zero, including scale-ins and partial sales. Open cycles and instruments with unmatched sells are omitted. NSE and BSE cash shares only, with an INE ISIN and series exclusions. Check instrument types and corporate actions manually.</p>
      <p>Estimated costs use a standard individual account, delivery and intraday rates, approximate STT, brokerage, exchange and SEBI fees, GST, stamp duty and DP debits. Same-day quantities use a proportional split. Rates, tax rounding, mixed orders and delivery debits can differ from your contract notes. No income tax or financing cost. Verify exact charges against your broker schedule.</p>
      <p>Win rate includes flat trades in the denominator. Profit factor divides positive P&amp;L by absolute negative P&amp;L. A dash means no denominator. Drawdown uses cumulative closed P&amp;L in exit order, starting at zero. No mark-to-market losses are included.</p>
      <p>All journal data stays in browser storage on this site’s origin. Use a trusted device. Clearing site data removes it. Keep your original CSV and export your annotations.</p></details>
      <div class="sw-footer"><button id="jClear">Clear fills and tags</button></div></div>
      <div id="jHistory" hidden></div>`);
    $('jExecution').onclick=()=>{dialog.close();window.marketStudies.open('execution')};
    const mount=$('jBody'),current=()=>mount.isConnected&&dialog.open;
    let book,group='Setup',active=null,rows=[],plans=[];
    function message(msg,error=false){
      if(!current())return;
      $('jMessage').textContent=msg;$('jMessage').classList.toggle('sw-warning',error);
    }
    try{plans=planList()}catch{message('Could not read saved plans.',true)}
    function history(visible){
      mount.hidden=visible;$('jHistory').hidden=!visible;
      $('jPlans').classList.toggle('sw-active',visible);$('jTrades').classList.toggle('sw-active',!visible);
      if(!visible)return;
      const list=plans.slice().reverse();
      $('jHistory').innerHTML=`<div class="sw-row sw-between"><p>${demoMode?'Synthetic plans are separate from real trades.':'Plans and passes saved before a trade can help you review your decisions.'}</p>
        <button id="exportPlans">Export plans</button></div>
        ${list.length?table(['Saved · IST','Symbol','Decision','Setup','Breadth','Entry','Stop','Shares','Risk','Thesis'],list.map(p=>[p.saved.replace('T',' '),esc(p.symbol),p.pass?'Pass':'Plan',esc(p.setup||labels[p.kind]),esc(p.regime),p.entry?money(+p.entry):'—',p.stop?money(+p.stop):'—',p.qty,money(p.loss),esc(p.note)])):'<div class="sw-empty">Save your first plan under Research → Trade Plan.</div>'}
        <button id="clearPlans">Clear ${demoMode?'demo':'saved'} plans</button>`;
      $('exportPlans').onclick=()=>{
        const keys=['saved','date','symbol','regime','kind','pass','entry','stop','limit','held','avg','risk','cap','capital','qty','loss','note','until','bookId','setup'];
        download(demoMode?'demo-plans.csv':'plans.csv',[keys,...list.map(p=>keys.map(k=>p[k]))]);
      };
      $('clearPlans').onclick=()=>{
        if(!confirm('Permanently clear this mode’s saved plans and passes on this device?'))return;
        try{save('plans-'+(demoMode?'demo':'actual'),[]);plans=[];drafts.clear();displayed='';stock();history(true);window.dispatchEvent(new Event('t1-plan-change'))}
        catch{$('jHistory').textContent='Could not clear plans. Check browser storage.'}
      };
    }
    $('jTrades').onclick=()=>history(false);$('jPlans').onclick=()=>history(true);
    function tag(t){return book.tags[t.key]||{}}
    function entryTime(t){
      const m=+t.start.slice(11,13)*60+ +t.start.slice(14,16);
      return m<555?'Before 09:15':m<570?'09:15–09:29':m<615?'09:30–10:14':m<720?'10:15–11:59':m<840?'12:00–13:59':'14:00 onwards';
    }
    const buckets={
      'Setup':t=>labels[tag(t).kind||''],
      'Market breadth':t=>tag(t).regime||'Unknown',
      'Entry time':entryTime,
      'Repeat entries':t=>t.attempt===1?'First cycle':t.attempt===2?'Second cycle':'Third or later',
      'Exits':t=>t.partial?'Multiple sell orders':'One sell order',
      'Holding time':t=>t.intraday?'Same day':'Overnight',
      'Month':t=>t.exit.slice(0,7),
      'Stock':t=>t.symbol
    };
    function report(){
      if(!current()||!book)return;
      window.proChart?.setTrades(book.fills);
      const {closed,open,unknown}=Tradebook.cycles(book.fills);
      const basis=$('jBasis').value,type=$('jType').value;
      rows=closed.filter(t=>type==='all'||(type==='intraday')===t.intraday);
      const stats=arr=>Swing.summary(arr.map(t=>t[basis])),s=stats(rows);
      const groups=new Map();
      for(const t of rows){
        const label=buckets[group](t);
        if(!groups.has(label))groups.set(label,[]);
        groups.get(label).push(t);
      }
      const totalFees=rows.reduce((n,t)=>n+t.fees,0);
      const gross=rows.reduce((n,t)=>n+t.gross,0);
      const moneyCell=n=>`<span class="${color(n)}">${money(n)}</span>`;
      const groupsTable=Array.from(groups,([name,arr])=>[name,stats(arr)]).sort(([a],[b])=>a.localeCompare(b));
      $('jExport').disabled=!rows.length;
      $('jReport').innerHTML=`
        <p>${book.fills.length} fills saved · ${closed.length} closed · ${open.length} open · ${unknown.length} incomplete</p>
        ${open.length||unknown.length?`<details><summary class="sw-warning">Review excluded positions</summary>
          <p>Open quantities · ${open.map(t=>esc(t.symbol)+' × '+t.qty).join(', ')||'None'}</p>
          <p>Unmatched sells · ${unknown.map(esc).join(', ')||'None'}. Include earlier fills to reconcile.</p></details>`:''}
        ${!rows.length?`<div class="sw-empty"><h2>${book.fills.length?'No closed trades in this view':'Start with your tradebook'}</h2>
          <p>${book.fills.length?'Check the trade type, open positions and import dates.':'Select the exported equity tradebook CSV from your broker. Include buys and sells from the beginning of each position. Reimporting the same fills is safe.'}</p></div>`:`
        ${cards([[basis==='net'?'Est. net P&L':'Gross P&L',money(s.pnl),s.pnl],['Win rate · '+s.n+' closed',pct(s.rate)],['Profit factor',fmt(s.pf,2)],['Mean per trade',money(s.avg),s.avg],['Average win',money(s.avgWin)],['Average loss',money(s.avgLoss)],['Max drawdown',money(s.dd)],['Est. charges',money(totalFees)]])}
        <p>${s.wins} wins · ${s.losses} losses · ${s.flat} flat &nbsp; / &nbsp; Gross ${money(gross)} · Estimated net ${money(gross-totalFees)}</p>
        <h3>Cumulative realised P&amp;L · ${basis==='net'?'estimated net':'gross'}</h3>
        ${Lab.curve(rows.map(t=>t[basis]))}
        <p>${rows[0].exit.slice(0,10)} → ${rows.at(-1).exit.slice(0,10)} · Payoff ratio ${s.avgLoss&&s.avgWin?fmt(s.avgWin/-s.avgLoss,2):'—'} · ${s.n} completed cycles</p>
        <div class="sw-row sw-between"><h3>Performance breakdown</h3><select id="jGroup" aria-label="Compare trades by">${opts(Object.fromEntries(Object.keys(buckets).map(k=>[k,k])),group)}</select></div>
        ${table([group,'Trades','Win rate','P&L','Mean','Profit factor','Drawdown'],groupsTable.map(([name,b])=>[esc(name),b.n,pct(b.rate),moneyCell(b.pnl),moneyCell(b.avg),fmt(b.pf,2),money(b.dd)]))}
        <p>Small groups can be misleading. Entry time uses the first fill in IST. Repeat entries count completed cycles per ISIN across your import.</p>
        <h3>Closed trades · select a symbol to review fills or add tags</h3>
        <div id="jDetail"></div>
        ${table(['Symbol','Entry · IST','Exit','Setup','Breadth','Attempt','P&L'],rows.map((t,i)=>[
          `<button class="sw-link" data-trade="${i}">${esc(t.symbol)} ↗</button>`,t.start.slice(0,16).replace('T',' '),t.exit.slice(0,10),esc(labels[tag(t).kind||'']),esc(tag(t).regime||'Unknown'),t.attempt,moneyCell(t[basis])]).reverse())}`}`;
      if(!rows.length)return;
      $('jGroup').onchange=()=>{group=$('jGroup').value;report()};
      const details=t=>{
        active=t.key;
        const prior=demoMode?null:plans.findLast(p=>p.symbol===t.symbol&&p.saved<t.start);
        const v=tag(t);
        $('jDetail').innerHTML=`<div class="sw-call"><div class="sw-row sw-between"><b>${esc(t.symbol)} · ${t.qty} shares</b><button id="jHide">Hide</button></div>
          <p>Average buy ${money(t.avg)} · Average sell ${money(t.sold)} · Est. charges ${money(t.fees)}</p>
          ${prior?`<p>Previous ${prior.pass?'pass':'plan'} · ${prior.saved.replace('T',' ')} · ${esc(labels[prior.kind])} · ${esc(prior.regime)}. Confirm the match before saving.</p>`:''}
          <div class="sw-fields"><label>Setup<select id="jSetup">${opts(labels,v.kind??prior?.kind)}</select></label>
          <label>Breadth at entry<select id="jMarket">${opts(regimeOptions,v.regime??prior?.regime)}</select></label></div>
          <label>Review notes<textarea id="jNotes" maxlength="1600">${esc(v.note)}</textarea></label>
          <div class="sw-row"><button class="sw-primary" id="jSave">Save tags</button><em id="jStatus" role="status"></em></div>
          ${table(['Execution · IST','Exchange','Shares','Price'],t.fills.map(f=>[f.ts.replace('T',' '),f.exchange,f.qty,money(f.price)]))}</div>`;
        const a=mode==='actual'&&data[t.symbol];
        if(a?.length&&a[0][0]<=t.start.slice(0,10)&&a.at(-1)[0]>=t.exit.slice(0,10)){
          $('jHide').insertAdjacentHTML('beforebegin','<button id="jChart">Review on chart</button>');
          $('jChart').onclick=()=>{
            dialog.close();window.studio?.view?.('scan');select(t.symbol);
            window.proChart.position(t.start.slice(0,10),t.exit.slice(0,10));
          };
        }
        $('jHide').onclick=()=>{active=null;$('jDetail').replaceChildren()};
        $('jSave').onclick=async()=>{
          const tag={kind:$('jSetup').value,regime:$('jMarket').value,note:$('jNotes').value};
          try{
            book=await bookTransaction(b=>{
              if(!b.fills.some(f=>f.key===t.key))throw Error('Trade removed. Reopen the journal.');
              b.tags[t.key]=tag;
            });
            report();if(current()&&$('jStatus'))$('jStatus').textContent='Saved locally';
          }catch(e){if(current()&&$('jStatus'))$('jStatus').textContent=e.message}
        };
      };
      mount.querySelectorAll('[data-trade]').forEach(b=>b.onclick=()=>{
        details(rows[+b.dataset.trade]);$('jDetail').scrollIntoView({block:'nearest'});
      });
      const chosen=rows.find(t=>t.key===active);
      if(chosen)details(chosen);
    }
    $('jType').onchange=$('jBasis').onchange=report;
    $('jFile').onchange=async ev=>{
      const input=ev.target,file=input.files[0];if(!file)return;
      input.disabled=true;
      try{
        const {fills,excluded}=Tradebook.parse(csvRows((await file.text()).replace(/^\uFEFF/,'')));
        let added;
        book=await bookTransaction(b=>{
          const start=b.fills.length;b.fills=Tradebook.merge(b.fills,fills);added=b.fills.length-start;
        });
        active=null;message(added+' new fills · '+(fills.length-added)+' duplicates · '+excluded+' outside scope');report();
      }catch(e){message('Import failed. '+e.message,true)}
      finally{input.value='';input.disabled=false}
    };
    $('jExport').onclick=()=>download('closed-trades.csv',[
      ['Symbol','Entry IST','Exit IST','Quantity','Avg buy','Avg sell','Gross','Est charges','Est net','Cycle','Multiple sell orders','Setup','Breadth','Notes'],
      ...rows.map(t=>[t.symbol,t.start,t.exit,t.qty,t.avg,t.sold,t.gross,t.fees,t.net,t.attempt,t.partial,labels[tag(t).kind||''],tag(t).regime,tag(t).note])
    ]);
    $('jClear').onclick=async()=>{
      if(!confirm('Permanently clear imported fills and trade tags in this browser? Your watchlists, prices and saved plans will stay.'))return;
      try{
        book=await bookTransaction(b=>{b.fills=[];b.tags={}});active=null;report();message('Local fills and tags cleared.');
      }catch(e){message(e.message,true)}
    };
    bookTransaction().then(v=>{book=v;message('Journal imports are independent of chart mode. Use a trusted device.');report()}).catch(e=>message('Unable to load journal. '+e.message,true));
    if(fromHistory)history(true);
  }
  $('journalBtn').onclick=journal;
  window.swingUI={market,stock,readFills:async()=> (await bookTransaction()).fills,marketLabel,
    get session(){return{view,latest,stale,source}},
    readPlans:planList,
    appendPlan(plan){
      if(mode!=='actual')throw Error('Sync NSE prices first.');
      save('plans-actual',[...planList(),{...plan,saved:nowIST()}]);
      displayed='';
      if(selected===plan.symbol)drafts.delete(key()+'|'+plan.date);
      window.dispatchEvent(new Event('t1-plan-change'));
    }
  };
  market();stock();
  let expected=Swing.expected();
  function checkDay(){
    if(expected!==Swing.expected()){
      expected=Swing.expected();
      if(mode==='actual')scan();
    }
  }
  setInterval(checkDay,60000);window.addEventListener('focus',checkDay);
})();
