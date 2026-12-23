/* A separate research tab. The normal radar filters and watchlist stay intact. */
(()=>{
  'use strict';
  const S=SwingScreen, tabs=$('watchTab').parentElement, radar=tabs.closest('.radarControls');
  const root='breakouts-swing-v1:'+location.pathname+':';
  const trends={'50':'Above SMA 50',both:'Above SMA 20 and 50',stack:'Close > SMA 50 > SMA 200',any:'Any trend'};
  const sorts={rs:'Highest RS',gain:'21-day RS gain',gap:'Closest to pivot',volume:'Highest relative volume'};
  const groupCopy={
    all:'A base, pullback or volume breakout. Each stock appears once.',
    ready:'Pre-breakout candidates from the existing daily setup flags; review the pivot and price structure.',
    vcp:'Candidates meeting the existing range-contraction study. A technical candidate is not a guaranteed VCP.',
    earnings:'Requires comparable, refreshed quarterly filings and positive sales and profit growth.',
    base:'Below the prior 20-day high, with tight closes or a contracting range.',
    pull:'First test of a moving average, SMA 20 reclaim or pivot retest.',
    cross:'Fresh pivot cross with at least 1.5× normal volume.',
    leaders:'High-RS leaders passing your rules, including those without a separate setup.'
  };
  const groupKeys=Object.keys(S.presets);
  tabs.classList.add('screenTabs');
  $('watchTab').insertAdjacentHTML('afterend','<button id="swingTab" aria-pressed="false" aria-controls="swingPanel">Swing</button>');
  $('search').insertAdjacentHTML('afterend',`<div id="swingPanel" class="sw" hidden>
    <div class="scHeading"><b id="scHeading"></b><button class="sw-link" id="scEdit">Edit rules</button></div>
    <div id="scGroups" class="sw-scan">${groupKeys.map(k=>`<button id="sc-${k}" data-screen="${k}" title="${groupCopy[k]}">${S.presets[k]}<span></span></button>`).join('')}</div>
    <div class="scActions"><button class="sw-primary" id="scSave">Save top 10</button><button id="scReview">Review</button><button id="scCustomSave">Save screen</button><select id="scCustomSelect" aria-label="Saved custom screens"><option value="">Saved screens…</option></select><button id="scCustomLoad">Load</button><button id="scResults">Results &amp; columns</button><button id="scExport">Export CSV</button></div>
    <div role="status" id="scStatus"></div>
  </div>`);
  $('xStats').insertAdjacentHTML('beforebegin','<div hidden id="swingWhy" class="sw"></div>');
  const dialog=document.createElement('dialog');
  dialog.id='screenDialog';dialog.className='sw sw-dialog';
  dialog.setAttribute('aria-labelledby','scTitle');
  document.body.append(dialog);
  function show(title,body,wide=false){
    dialog.classList.toggle('wide',wide);
    dialog.innerHTML=`<div class="sw-head"><h2 id="scTitle">${esc(title)}</h2><button id="scClose">Close ×</button></div><div class="sw-main">${body}</div>`;
    $('scClose').onclick=()=>dialog.close();
    if(!dialog.open)dialog.showModal();
  }
  let active=false,board,oldSearch='',rows,paused,storageWarning='',ruleMode,rules,book,automatic=[];
  const key=type=>root+mode+':'+type;
  function read(type){
    try{return JSON.parse(localStorage.getItem(key(type))||'null')}
    catch{storageWarning='Browser storage unavailable. Check site settings.';return null}
  }
  function write(type,val){
    try{localStorage.setItem(key(type),JSON.stringify(val));storageWarning='';return true}
    catch{storageWarning='Could not save in this browser.';return false}
  }
  function archive(type='archive'){
    const a=read(type);
    return Array.isArray(a)?a.filter(x=>x&&/^\d{4}-\d\d-\d\d$/.test(x.date)&&Array.isArray(x.picks)&&x.picks.every(p=>p&&typeof p.s==='string')):[];
  }
  function load(){
    ruleMode=mode;rules=S.config(read('rules'));book=archive();automatic=mode==='actual'?archive('auto'):[];
  }
  function describe(c){
    return `RS ≥ ${c.rs} · ₹${c.turn} cr+ · ${trends[c.trend]}${c.rising?' · RS rising':''}${c.verified?' · Verified only':''} · ${sorts[c.sort]}`;
  }
  function settings(c){
    const opts=(id,name,o,v)=>`<label>${name}<select id="${id}">${Object.entries(o).map(([k,t])=>`<option value="${k}" ${String(v)===k?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
    const choices=(values,unit='')=>Object.fromEntries(values.map(n=>[n,n+unit]));
    show('Swing rules',`<div class="sw-kicker">${mode==='demo'?'Synthetic demo':'End of day'} · ${S.presets[c.group]}</div>
      <div class="sw-fields">
        ${opts('scRS','Minimum RS rank',choices([70,80,85,90,95]),c.rs)}
        ${opts('scTurn','20-day avg. turnover (₹)',choices([2,5,10,25,50],' cr'),c.turn)}
        ${opts('scTrend','Trend',trends,c.trend)}
        ${opts('scSort','Rank by',sorts,c.sort)}
      </div>
      <h3>Fundamental filters · optional</h3>
      <div class="sw-fields">
        ${opts('scSalesGrowth','Minimum sales YoY %',{any:'Any',0:'0',5:'5',10:'10',20:'20'},c.fundamentals?.salesGrowthMin??'any')}
        ${opts('scProfitGrowth','Minimum PAT YoY %',{any:'Any',0:'0',5:'5',10:'10',20:'20'},c.fundamentals?.profitGrowthMin??'any')}
        ${opts('scROE','Minimum ROE %',{any:'Any',5:'5',10:'10',15:'15',20:'20'},c.fundamentals?.roeMin??'any')}
        ${opts('scDE','Maximum debt/equity ×',{any:'Any',0.5:'0.5',1:'1',2:'2'},c.fundamentals?.deMax??'any')}
        ${opts('scPE','Maximum P/E ×',{any:'Any',15:'15',20:'20',25:'25',30:'30',40:'40'},c.fundamentals?.peMax??'any')}
      </div>
      <div class="scChecks">
        <label><input type="checkbox" id="scRising" ${c.rising?'checked':''}> RS rose over 21 sessions</label>
        <label><input type="checkbox" id="scVerified" ${c.verified?'checked':''}> Verified equities only</label>
      </div>
      <div class="sw-call">${groupCopy[c.group]}<p>All groups require prices of ₹30 or more. Stale rows, flagged history, failed breakouts and closes over 5% past the pivot are excluded.</p></div>
      <details><summary>How the screen works</summary>
        <p>RS ranks the loaded universe from 1 to 99 using 3, 6 and 12 month performance weighted 50%, 30% and 20%. A low rank or insufficient history excludes a symbol. Turnover estimates daily closing price × volume.</p>
        <p>${groupCopy.base} This includes VCP, three tight weeks, power plays, dry and tight bases, and tight or shrinking ranges within 5% below the pivot.</p>
        <p>${groupCopy.pull} ${groupCopy.cross} The pivot is the highest high of the previous 20 sessions. Volume is compared with the previous 20-session average.</p>
        <p>Groups can overlap. All setups assigns one primary label per stock, prioritising breakouts, then pullbacks, then bases. All leaders also includes names with no setup. Verify instrument type and corporate actions before drawing conclusions.</p>
      </details>
      <div class="sw-row sw-between"><button id="scDefaults">Reset to defaults</button><button class="sw-primary" id="scApply">Apply rules</button></div>`);
    $('scDefaults').onclick=()=>settings({...S.defaults,group:c.group});
    $('scApply').onclick=()=>{
      dialog.close();
      change({group:c.group,rs:+$('scRS').value,turn:+$('scTurn').value,trend:$('scTrend').value,sort:$('scSort').value,
        rising:$('scRising').checked,verified:$('scVerified').checked,fundamentals:{salesGrowthMin:$('scSalesGrowth').value==='any'?null:+$('scSalesGrowth').value,profitGrowthMin:$('scProfitGrowth').value==='any'?null:+$('scProfitGrowth').value,roeMin:$('scROE').value==='any'?null:+$('scROE').value,deMax:$('scDE').value==='any'?null:+$('scDE').value,peMax:$('scPE').value==='any'?null:+$('scPE').value}});
    };
  }
  const columnDefs=[
    {key:'symbol',label:'Symbol',get:x=>x.symbol},
    {key:'name',label:'Company',get:x=>x.name},
    {key:'close',label:'Close ₹',get:x=>x.close},
    {key:'rs',label:'RS',get:x=>x.rs},
    {key:'rsDelta',label:'RS Δ 21D',get:x=>x.rsDelta},
    {key:'pivot',label:'Pivot ₹',get:x=>x.pivot},
    {key:'gap',label:'Pivot gap %',get:x=>x.gap},
    {key:'turn',label:'Turnover ₹ cr',get:x=>x.turn},
    {key:'rvol',label:'Relative volume',get:x=>x.rvol},
    {key:'s20',label:'SMA 20',get:x=>x.s20},
    {key:'s50',label:'SMA 50',get:x=>x.s50},
    {key:'s200',label:'SMA 200',get:x=>x.s200},
    {key:'salesGrowth',label:'Sales YoY %',get:x=>x.salesGrowth},
    {key:'profitGrowth',label:'PAT YoY %',get:x=>x.profitGrowth},
    {key:'roe',label:'ROE %',get:x=>x.roe},
    {key:'de',label:'Debt/equity',get:x=>x.de},
    {key:'pe',label:'P/E',get:x=>x.pe},
    {key:'fundamentalDate',label:'Fundamentals as of',get:x=>x.fundamentalDate}
  ];
  const defaultColumns=['symbol','close','rs','rsDelta','pivot','gap','salesGrowth','profitGrowth'];
  function selectedColumns(){
    const stored=read('columns');
    const valid=Array.isArray(stored)?columnDefs.map(x=>x.key).filter(k=>stored.includes(k)):defaultColumns.slice();
    return valid.length?valid:defaultColumns.slice();
  }
  function saveCustomScreens(){const list=read('screens');return Array.isArray(list)?list.filter(x=>x&&typeof x.name==='string'&&x.rules):[];}
  function refreshCustomScreens(){
    const select=$('scCustomSelect');if(!select)return;
    const prior=select.value;select.replaceChildren();
    const first=document.createElement('option');first.value='';first.textContent='Saved screens…';select.append(first);
    for(const item of saveCustomScreens()){
      const option=document.createElement('option');option.value=item.name;option.textContent=item.name;select.append(option);
    }
    if(saveCustomScreens().some(x=>x.name===prior))select.value=prior;
  }
  function saveCustomScreen(){
    show('Save custom screen','<label>Screen name<input id="scCustomName" maxlength="48" autocomplete="off"></label><p class="sw-call">Saves the current technical and optional fundamental rules in this browser. It does not save stock prices.</p><div class="sw-row sw-between"><button id="scCustomCancel">Cancel</button><button class="sw-primary" id="scCustomConfirm">Save screen</button></div>');
    $('scCustomCancel').onclick=()=>dialog.close();
    $('scCustomConfirm').onclick=()=>{
      const name=$('scCustomName').value.trim().replace(/\s+/g,' ');
      if(!name){$('scCustomName').focus();return;}
      const list=saveCustomScreens().filter(x=>x.name.toLowerCase()!==name.toLowerCase());
      list.unshift({name,rules:JSON.parse(JSON.stringify(rules)),updatedAt:new Date().toISOString()});
      if(!write('screens',list.slice(0,30)))return;
      refreshCustomScreens();$('scCustomSelect').value=name;dialog.close();status();
    };
    $('scCustomName').focus();
  }
  function exportCsv(){
    if(!filtered.length){$('scStatus').textContent='No rows to export. Adjust the screen filters.';return;}
    const cols=selectedColumns(),defs=columnDefs.filter(x=>cols.includes(x.key));
    const cell=value=>'"'+String(value==null?'Not available':value).replace(/"/g,'""')+'"';
    const lines=[defs.map(x=>cell(x.label)).join(',')];
    for(const row of filtered)lines.push(defs.map(col=>cell(col.get(row))).join(','));
    const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='t1-screen-'+(current().latest||'latest')+'.csv';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    $('scStatus').textContent='Exported '+filtered.length+' rows · '+defs.length+' columns.';
  }
  function resultsTable(){
    const cols=selectedColumns();
    const defs=columnDefs.filter(x=>cols.includes(x.key));
    const sorted=[...filtered];
    const fmtCell=v=>v==null||!Number.isFinite(v)&&typeof v==='number'?'Not available':typeof v==='number'?String(Number(v.toFixed(3))):String(v);
    const head=defs.map(x=>'<th>'+esc(x.label)+'</th>').join('');
    const body=sorted.map(row=>'<tr data-screen-open="'+esc(row.symbol)+'">'+defs.map(col=>'<td>'+esc(fmtCell(col.get(row)))+'</td>').join('')+'</tr>').join('');
    show('Screen results · '+sorted.length+' stocks',
      '<div class="sw-row sw-between"><span>Choose visible columns · sorting follows the current screen rule.</span><button id="scResultsExport">Export CSV</button></div>'+
      '<div class="sc-column-picks">'+columnDefs.map(col=>'<label><input type="checkbox" data-screen-column="'+col.key+'" '+(cols.includes(col.key)?'checked':'')+'> '+esc(col.label)+'</label>').join('')+'</div>'+
      '<div class="sw-scroll"><table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>',true);
    $('scResultsExport').onclick=exportCsv;
    dialog.querySelectorAll('[data-screen-column]').forEach(input=>input.addEventListener('change',()=>{
      const chosen=[...dialog.querySelectorAll('[data-screen-column]:checked')].map(x=>x.dataset.screenColumn);
      if(!chosen.length){input.checked=true;return;}
      write('columns',chosen);resultsTable();
    }));
    dialog.querySelectorAll('[data-screen-open]').forEach(row=>row.addEventListener('click',()=>{
      const sym=row.dataset.screenOpen;dialog.close();window.BC?.openStock(sym,{keepCtx:true,forceChart:true,targetRoute:'scan'});
    }));
  }
  function loadCustomScreen(){
    const name=$('scCustomSelect').value,item=saveCustomScreens().find(x=>x.name===name);
    if(!item){$('scStatus').textContent='Choose a saved screen to load.';return;}
    change(item.rules);
  }
  const query=()=>$('search').value.trim().toUpperCase();
  const current=()=>window.swingUI.session;
  const blocked=()=>mode==='actual'&&(!current().latest||!!current().stale||!!Swing.fresh(current().latest)||!metrics.some(x=>!x.stale));
  function saveState(){
    const {latest}=current(),clock=S.clock(latest,Swing.session);
    const saved=book.find(x=>x.date===latest);
    const message=paused?'Sync the latest completed session to resume screening.':
      saved?'Saved for '+latest+' · Review to track outcomes.':
      query()?'Clear search to save the full ranking.':
      !board.list.length?'No matches. Check All leaders or edit the rules.':
      mode==='demo'?'Synthetic demo · Saved separately in this browser.':
      !clock.canSave?(clock.opening?'Opening 15 minutes · EOD prices only. ':'')+'Save after the close and before the next 09:15 IST open.':
      'Save once per session in this browser before the next open.';
    const canSave=!!latest&&!paused&&!saved&&!query()&&board.list.length>0&&(mode==='demo'||clock.canSave);
    return {message,saved,canSave,clock};
  }
  function status(){
    const {message,saved,canSave}=saveState();
    $('scSave').disabled=!canSave;
    $('scSave').textContent=saved?'Saved ✓':board.list.length?'Save top '+Math.min(board.list.length,10):'Save top 10';
    $('scReview').textContent='Review'+(book.length+automatic.length?' ('+(book.length+automatic.length)+')':'');
    let note='';
    if(!paused&&query()){
      const d=board.details.get(query());
      if(d&&(!d.groups.length&&rules.group!=='leaders'||d.why.length||!filtered.some(x=>x.symbol===query()))){
        note=query()+' · '+(d.why.join(' · ')||'Outside this group. '+(d.tags.length?d.name:'Leader without a setup.'));
      }else if(!filtered.length)note='No matches. Enter a full symbol to check its rules.';
    }
    $('scStatus').textContent=storageWarning||note||(!paused&&automatic[0]?.date===current().latest&&!query()&&!saved?'Auto list saved · Review to track it. Save a separate list above.':message);
    $('scStatus').classList.toggle('sw-warning',!!(storageWarning||paused||note));
  }
  function stock(){
    window.marketStudies?.markPosition();
    const band=$('swingWhy'),d=active&&board?.details.get(selected);
    band.hidden=true;
    if(window.marketStudies?.browsing||!d||paused||d.why.length||!filtered.some(x=>x.symbol===selected))return;
    const x=filtered.find(r=>r.symbol===selected);
    const unverified=mode==='actual'&&!x.verified;
    band.innerHTML=`<b>${esc(d.name)}</b><span>RS ${x.rs}</span><span>Pivot ₹${fmt(x.pivot,2)} · ${x.gap>0?'+':''}${fmt(x.gap)}%</span>
      <button id="scWhy" class="sw-link">Why this stock?</button>`;
    band.hidden=false;
    $('scWhy').onclick=()=>show(selected+' · '+d.name,`<div class="sw-kicker">${esc(x.date)} · ${esc(current().view.state)}${mode==='demo'?' · Demo':''}</div>
      <div class="sw-call">${esc(d.tags.map(t=>t.text).join(' · ')||'Passes the leader rules. No matching setup today.')}</div>
      <p>${esc(describe(rules))}</p>
      <div class="sw-fields">${[['RS rank',x.rs],['Change in rank · 21D',fmt(x.rsDelta,0)],['Avg. turnover · 20D','₹'+fmt(x.turn,2)+' cr'],['Relative volume',finite(x.rvol)?fmt(x.rvol,2)+'×':'—'],['Close','₹'+fmt(x.close,2)],['Prior 20D high','₹'+fmt(x.pivot,2)],['SMA 50',fmt(x.s50,2)],['SMA 200',fmt(x.s200,2)]].map(([k,v])=>`<div>${k}<br><strong>${esc(v)}</strong></div>`).join('')}</div>
      ${d.groups.map(g=>`<p><strong>${S.presets[g]}</strong> · ${groupCopy[g]}</p>`).join('')}
      ${unverified?'<p class="sw-warning">Instrument type is unverified.</p>':''}<p>End-of-day research only. Review the chart, market breadth and the level that would invalidate the setup.</p>`);
  }
  function save(){
    storageWarning='';
    book=archive();
    const {latest,source,view}=current();
    if(blocked()!==paused||rows!==metrics){filter();return}
    const {canSave,clock}=saveState();
    if(canSave&&!storageWarning){
      const snap=S.freeze(board,latest,view.state,source,clock.stamp);
      const next=[snap,...book];
      if(write('archive',next))book=next;
    }
    status();
  }
  const pct=v=>finite(v)?`<span class="${v>0?'sw-up':v<0?'sw-down':''}">${v>0?'+':''}${fmt(v,2)}%</span>`:v==='check'?'Check':'Pending';
  function review(type){
    book=archive();
    automatic=mode==='actual'?archive('auto'):[];
    const auto=type==='auto'||(!type&&automatic.length);
    const lists=auto?automatic:book;
    const label=mode==='demo'?'Synthetic demo':'End of day';
    show('Shortlist review',`<div class="sw-row sw-between"><div class="sw-kicker">${label} · This browser</div>
      ${lists.length?`<select aria-label="Saved session" id="scDate">${lists.map((x,i)=>`<option value="${i}">${esc(x.date)} · ${S.presets[S.config(x.config).group]}</option>`).join('')}</select>`:''}</div>
      ${mode==='actual'?`<div class="sw-row"><button id="scAuto" class="${auto?'sw-active':''}">Automatic · ${automatic.length}</button><button id="scManual" class="${auto?'':'sw-active'}">Manual · ${book.length}</button></div>
      <p>Automatic lists use your saved rules at the first fresh scan after the close, before the next open. No retrospective entries. Keep using the same browser.</p>`:''}
      <div id="scOutcomes"></div>` ,true);
    if(mode==='actual'){
      $('scAuto').onclick=()=>review('auto');
      $('scManual').onclick=()=>review('manual');
    }
    if(!lists.length){
      $('scOutcomes').textContent=storageWarning||'No saved lists yet. Save up to ten ranked stocks after a session, then return after 5, 10 and 20 trading days to compare closes.';
      return;
    }
    const {latest,source}=current(), flags=mode==='actual'?metadata.bridgeIssues||{}:{};
    // Keep results separate from the trade journal. A provider change needs manual review.
    const evaluate=x=>S.follow(x,x.source===source?data:{},latest||'',Swing.session,flags);
    const calc=()=>{
      const x=lists[+$('scDate').value],c=S.config(x.config);
      const {results,summary}=evaluate(x);
      const sourceChange=x.source!==source;
      const dates=S.datesAfter(x.date,Swing.session);
      $('scOutcomes').innerHTML=`<strong>${esc(x.state)} · ${x.picks.length} of ${esc(x.total)} matches</strong>
        <p>${esc(describe(c))}<br>${esc(x.source)} · Saved ${esc(x.stamp)} IST · Prices through ${esc(latest||'—')}</p>
        ${sourceChange?'<p class="sw-warning">Source changed. Load the original price history to compare.</p>':''}
        <div class="sw-metrics scReturns">${summary.map(r=>`<div class="sw-metric"><small>+${r.n} sessions</small><strong>${pct(r.avg)}</strong>
          <small>${r.count?r.positive+' / '+r.count+' positive':dates[r.n-1]<=latest?'Check prices':esc(dates[r.n-1])}</small></div>`).join('')}</div>
        <div class="sw-scroll"><table><thead><tr><th>Stock</th><th>Setup</th><th>RS</th><th>Saved close</th><th>+5</th><th>+10</th><th>+20</th></tr></thead>
        <tbody>${results.map(r=>`<tr><td>${esc(r.s)}</td><td>${esc(r.setup)}</td><td>${esc(r.rs)}</td><td>₹${fmt(r.close,2)}</td>${r.values.map(v=>`<td>${pct(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <div id="scBySetup"></div>
        <p>Each result compares the saved close with a later close. Averages give each valid row equal weight. Actual fills, fees, stops and dividends are outside this study.</p>
        <p>“Check” means history changed, was flagged or is incomplete. It is excluded from averages. Years without a confirmed NSE calendar use estimated weekdays. Check corporate actions and small samples before drawing conclusions.</p>`;
      if(lists.length>1){
        const all=lists.map(evaluate),stats=new Map();
        for(const day of all)for(const row of day.results){
          if(!stats.has(row.setup))stats.set(row.setup,S.horizons.map(()=>[]));
          row.values.forEach((v,i)=>{if(finite(v))stats.get(row.setup)[i].push(v)});
        }
        $('scBySetup').innerHTML=`<details><summary>Compare setups across ${lists.length} saved sessions</summary>
          <p>Mean change and number of completed observations. Rules may vary. Repeated stocks and overlapping windows count each time.</p>
          <div class="sw-scroll"><table><thead><tr><th>Primary setup</th><th>+5</th><th>+10</th><th>+20</th></tr></thead>
          <tbody>${[...stats].map(([name,groups])=>`<tr><td>${esc(name)}</td>${groups.map(v=>`<td>${v.length?pct(mean(v))+' ('+v.length+')':'—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
      }
    };
    $('scDate').onchange=calc;calc();
  }
  function withFundamentals(source){
    const mc=window.BC?.getMcSnapshot?.()||{},engine=window.quarterlyEngine,latest=current()?.latest||'';
    return source.map(x=>{
      const m=mc.m?.[x.symbol]||null,rec=engine?.records?.get(x.symbol)||null;
      let growth=null;
      if(mode==='actual'&&rec?.automatic&&!rec.saved&&rec.checked&&rec.filed<=latest&&rec.checked>=latest){
        try{
          const v=engine.stats(rec);
          if(v&&!v.stale&&finite(v.sales)&&finite(v.previousSales)&&finite(v.pat)&&!v.row?.derived&&!v.prev?.derived&&!v.old?.derived)growth=v;
        }catch{}
      }
      return {...x,pe:finite(m?.[2])?m[2]:null,roe:finite(m?.[5])?m[5]:null,de:finite(m?.[7])?m[7]:null,fundamentalDate:mc.date||null,
        salesGrowth:growth?.sales??null,profitGrowth:growth?.pat??null,
        earningsGrowth:!!(growth&&growth.sales>0&&growth.pat>0)};
    });
  }
  const ordinary=filter;
  filter=function(){
    if(window.marketStudies?.applyList())return;
    if(!active)return ordinary();
    if(ruleMode!==mode){load();board=null}
    const stop=blocked();
    if(!board||rows!==metrics||paused!==stop){
      rows=metrics;paused=stop;
      board=S.rank(paused?[]:withFundamentals(metrics),rules);
      for(const g of groupKeys){
        const b=$('sc-'+g);
        b.classList.toggle('active',g===rules.group);
        b.setAttribute('aria-pressed',String(g===rules.group));
        b.querySelector('span').textContent=paused?'—':board.counts[g];
      }
      $('scHeading').textContent=`RS ≥ ${rules.rs} · ₹${rules.turn} cr+`;
      $('scHeading').title=describe(rules);
      $('scEdit').textContent='Edit rules';
    }
    $('allTab').classList.remove('active');$('watchTab').classList.remove('active');
    const q=query();
    filtered=board.list.filter(x=>!q||x.symbol.includes(q)||x.name?.toUpperCase().includes(q));
    renderList();
    if(!filtered.some(x=>x.symbol===selected)&&selected!==(filtered[0]?.symbol||''))select(filtered[0]?.symbol||'');
    stock();status();
  };
  function change(next){
    rules=S.config(next);write('rules',rules);board=null;limit=100;
    filter();
    if(filtered.length&&selected!==filtered[0].symbol)select(filtered[0].symbol);
    $('list').scrollTop=0;
  }
  function toggle(on){
    window.marketStudies?.leaveList();
    if(active===on)return;
    active=on;board=null;limit=100;
    radar.classList.toggle('swingOn',on);$('swingPanel').hidden=!on;
    $('swingTab').classList.toggle('active',on);
    $('swingTab').setAttribute('aria-pressed',String(on));
    if(on){
      oldSearch=$('search').value;$('search').value='';watchOnly=false;
      load();filter();
      if(filtered.length&&selected!==filtered[0].symbol)select(filtered[0].symbol);
    }else{
      $('search').value=oldSearch;
      $('swingWhy').hidden=true;
    }
    $('list').scrollTop=0;radar.scrollTop=0;
    requestAnimationFrame(draw);
  }
  $('swingTab').onclick=()=>toggle(true);
  for(const id of ['allTab','watchTab','clearPreset','leaderPreset','prePreset'])$(id).addEventListener('click',()=>toggle(false),true);
  $('scGroups').onclick=e=>{
    const group=e.target.closest('[data-screen]')?.dataset.screen;
    if(group)change({...rules,group});
  };
  $('scEdit').onclick=()=>settings(rules);
  $('scSave').onclick=save;
  $('scReview').onclick=()=>review();
  $('scCustomSave').onclick=saveCustomScreen;
  $('scCustomLoad').onclick=loadCustomScreen;
  $('scResults').onclick=resultsTable;
  $('scExport').onclick=exportCsv;
  refreshCustomScreens();
  function capture(){
    if(mode!=='actual'||blocked()||document.hidden)return;
    const {latest,source,view}=current(),clock=S.clock(latest,Swing.session);
    if(!clock.canSave||!metrics.some(x=>finite(x.rs)&&!x.stale))return;
    automatic=archive('auto');
    if(automatic.some(x=>x.date===latest)||storageWarning)return;
    const frozen=S.freeze(S.rank(withFundamentals(metrics),read('rules')),latest,view.state,source,clock.stamp);
    const next=[frozen,...automatic];
    if(!storageWarning&&write('auto',next))automatic=next;
  }
  window.swingPanel={stock,capture,
    shortlist(){
      const ranked=S.rank(withFundamentals(metrics),read('rules'));
      const prior=archive('auto').find(row=>row.date<current().latest);
      return {...ranked,prior:prior?.picks.map(p=>p.s)||[],description:S.presets[ranked.rules.group]+' · '+describe(ranked.rules)};
    },label:x=>!window.marketStudies?.browsing&&active&&board?.details.get(x.symbol)?.name};
  capture();
  function refresh(){
    capture();
    if(!active||document.hidden)return;
    book=archive();
    if(blocked()!==paused)filter();else status();
  }
  window.addEventListener('storage',e=>{if(e.key===key('archive'))refresh()});
  document.addEventListener('visibilitychange',refresh);setInterval(refresh,30000);
  function shortcut(){
    if(location.hash!=='#swing')return;
    window.studio.view('scan');toggle(true);
    document.querySelector('.mobiletabs [data-mobile="radar"]')?.click();
  }
  window.addEventListener('hashchange',shortcut);
  if(document.readyState==='complete')shortcut();else window.addEventListener('load',shortcut,{once:true});
})();
