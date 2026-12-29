(()=>{
  'use strict';
  const query=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
  const small=()=>matchMedia('(max-width:760px)').matches;
  const host=query('.workspace');
  document.title='Breakout Charts · Swing workspace';
  document.body.classList.add('desk');
  const header=query('header');
  if(!document.getElementById('deskNav')&&header&&!document.getElementById('bcAppShell')){
    header.insertAdjacentHTML('afterbegin',`<div class="x-brand"><svg viewBox="0 0 32 32" width="29" height="29" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#14765e"/><path d="M7 23V14M13 26V10M19 20V13M25 16V5" stroke="#b0f8d6" stroke-width="1.5"/><path d="M7 21V16M13 22V12M19 18V15M25 13V7" stroke="white" stroke-width="3.6"/></svg><span>Breakout <b>Charts</b></span></div><nav id="deskNav" aria-label="Workspace"><button id="insights" aria-haspopup="dialog">Markets</button><button id="scanHome" data-view="scan">Screener</button><button data-view="research">Research</button></nav>`);
  }
  const journalBtn=$('journalBtn'),deskNav=$('deskNav');
  if(deskNav&&journalBtn&&!document.getElementById('bcAppShell'))deskNav.append(journalBtn);
  $('mode').title='Data mode · open Market breadth for coverage';
  const radar=query('.radarControls'),tune=document.createElement('details');
  tune.id='xFilters';tune.innerHTML='<summary>Filters &amp; sorting</summary>';
  const countNode=$('count');
  const extraButton=document.createElement('button');extraButton.id='xMoreSignals';extraButton.textContent='More setups';
  $('leaderPreset').after(extraButton);
  const actions=$('leaderPreset').parentNode;
  for(const child of [...radar.children]){
    if(child===actions||child===countNode||['search','swScans','swHelp'].includes(child.id)||child.contains($('allTab'))||child.tagName==='H3')continue;
    tune.append(child);
  }
  countNode.before(tune);
  const more=document.createElement('div');more.id='xExtra';more.className='sw sw-scan';more.hidden=true;
  $('swScans').after(more);
  for(const [k,name] of Object.entries(Lab.extra))$('setup').add(new Option(name,k));
  extraButton.onclick=()=>{more.hidden=!more.hidden;extraButton.textContent=more.hidden?'More setups':'Fewer setups'};
  more.onclick=e=>{
    const k=e.target.closest('[data-extra]')?.dataset.extra;if(!k)return;
    $('clearPreset').click();preset(k,'0',2);if(!filtered.length)select('');
    filters();
  };
  function filters(){
    const k=$('setup').value;
    if(Lab.rules[k])$('swHelp').textContent=Lab.rules[k];
    if(viewStale())$('swHelp').textContent='Historical data only. Current setups paused.';
    for(const b of more.children)b.classList.toggle('active',k===b.dataset.extra);
    const active=+$('rs').value>0||+$('liq').value>2||$('industryFilter').value||$('universe').value!=='quality'||$('fundamentalFilter').value!=='all';
    tune.firstElementChild.textContent=active?'Filters & sorting · active':'Filters & sorting';
  }
  radar.addEventListener('change',filters);radar.addEventListener('click',e=>{if(e.target.closest('button'))filters()});
  const viewStale=()=>mode==='actual'&&(!metrics.length||metrics.every(x=>x.stale));
  function market(){
    const eligible=metrics.filter(x=>x.quality&&!x.stale);
    more.innerHTML=Object.entries(Lab.extra).map(([k,name])=>`<button data-extra="${k}" title="${esc(Lab.rules[k])}">${name}<span>${viewStale()?'—':eligible.filter(x=>x[k]).length}</span></button>`).join('');
    $('summary').classList.toggle('old',viewStale());filters();
  }
  function view(which){
    const plan=which==='plan',research=which==='research';
    if(document.body.classList.contains('focusChart'))$('xFocus').click();
    document.body.dataset.view=which;
    all('#deskNav [data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===(plan?'research':which)));
    if(small())query('.mobiletabs [data-mobile="'+(which==='scan'?'chart':'research')+'"]').click();
    if(plan)$('planTab').click();
    else if(research&&!$('researchPlan').hidden)query('[data-research="finance"]').click();
    if(which==='scan')window.proChart?.plan(null,null);
    if(plan)window.proChart?.plan(+$('sp-entry')?.value, +$('sp-stop')?.value);
    draw();
  }
  all('#deskNav [data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view));
  all('[data-research]').forEach(b=>b.addEventListener('click',()=>{
    const which=b.dataset.research==='plan'?'plan':'research';
    document.body.dataset.view=which;
    all('#deskNav [data-view]').forEach(el=>el.classList.toggle('active',el.dataset.view===(which==='plan'?'research':which)));
    if(which==='plan')window.proChart?.plan(+$('sp-entry')?.value,+$('sp-stop')?.value);
    else window.proChart?.plan(null,null);
  }));
  $('swGoPlan').onclick=()=>view('plan');
  const snap=$('metrics').closest('.section'),section=document.createElement('details');
  section.id='xSnapshot';section.innerHTML='<summary>Technical snapshot</summary>';snap.before(section);
  snap.querySelector('h3').remove();section.append(snap);
  const strip=document.createElement('div');strip.id='xStats';section.before(strip);
  function stock(){
    const x=metrics.find(row=>row.symbol===selected);
    if(!x){
      if($('xStudyRead'))$('xStudyRead').remove();
      strip.classList.remove('riskFlag','historical');
      const em=window.__t1ExtraMeta?.(selected);
      if(em){
        const stats=[['Structure','New listing'],['RS · 21D Δ','— (needs 274D)'],['Sessions',String(em.n)],['Series',esc(em.series||'EQ')],['First bar',esc(em.first||'—')],['Basis',em.adjusted?'Split/bonus adj.':'Raw OHLCV']];
        strip.innerHTML=stats.map(([k,value])=>`<div><small>${k}</small><b>${value}</b></div>`).join('');
      }else{
        strip.replaceChildren();
      }
      return;
    }
    const v=x.study||{},r=x.rsDelta,red=x.stale;
    const p=n=>finite(n)?fmt(n,1)+'%':'—';
    const status=red?'Historical':x.failed?stage(x):x.lead?'RS leads':x.retest?'Retest':x.coil?'Dry & tight':x.rush?'Strong close':stage(x);
    strip.classList.toggle('riskFlag',!!x.failed);
    strip.classList.toggle('historical',!!red);
    const stats=[['Structure',esc(status)],['RS · 21D Δ',x.rs==null?'—':x.rs+(r!=null?'  /  '+(r>0?'+':'')+r:'')],['5D range',p(v.squeeze)],['5D / prior vol',finite(v.dryRatio)?fmt(v.dryRatio,2)+'×':'—'],['Pivot gap',p(x.gap)],['ADR 20',p(x.adr)]];
    strip.innerHTML=stats.map(([k,value])=>`<div><small>${k}</small><b>${value}</b></div>`).join('');
    if($('xStudyRead'))$('xStudyRead').remove();
    const info=document.createElement('div');info.id='xStudyRead';info.className='sw';
    const picks=Object.keys(Lab.extra).filter(k=>x[k]);
    info.innerHTML=`<h3>Setup evidence</h3>
      <p>${red?'Signals paused until this symbol’s history is current.':picks.length?picks.map(k=>'<b>'+Lab.extra[k]+'</b> · '+esc(Lab.rules[k])).join('<br>'):'No advanced match on this candle.'}</p>
      <p>${v.level?'Recent pivot ₹'+fmt(v.level,2)+' · '+v.since+' sessions ago. ':''}RS reference · ${esc(Lab.label)}. The RS line compares price ratios. The RS score ranks weighted returns.</p>`;
    snap.append(info);
    if(document.body.dataset.view==='plan')window.proChart?.plan(+$('sp-entry')?.value,+$('sp-stop')?.value);
  }
  function trendCard(card,record){
    const history=record.rows.slice(0,8).reverse();
    if(history.length<2)return;
    const block=document.createElement('div');block.className='xTrends';
    const chart=(field,title)=>{
      const vals=history.map(r=>r[field]);
      if(vals.filter(finite).length<2)return '';
      const hi=Math.max(0,...vals.filter(finite)),lo=Math.min(0,...vals.filter(finite)),y=v=>2+(hi-v)*39/(hi-lo||1);
      return `<div><b>${title}</b><svg viewBox="0 0 130 44" aria-label="${title} by reported period">
        ${vals.map((v,i)=>finite(v)?`<rect x="${i*16+2}" width="11" y="${y(Math.max(0,v))}" height="${Math.max(1,Math.abs(y(v)-y(0)))}" fill="${v<0?'var(--coral)':'var(--green)'}" opacity="${i===vals.length-1?1:.62}"><title>${esc(history[i].end)} · ₹${fmt(v,2)} cr</title></rect>`:'').join('')}</svg></div>`;
    };
    const body=chart('revenue','Sales')+chart('pat','Net profit');
    if(!body)return;
    block.innerHTML=body+`<small>₹ cr · ${esc(history[0].end)} → ${esc(history.at(-1).end)} · reported periods</small>`;
    card.append(block);
  }
  function spark(a){
    if(!a||a.length<10)return '';
    const v=a.slice(-26).map(r=>r[4]),lo=Math.min(...v),hi=Math.max(...v);
    const path=v.map((n,i)=>(i?'L':'M')+(i*62/(v.length-1)).toFixed(1)+' '+(21-(n-lo)/(hi-lo||1)*18).toFixed(1)).join('');
    return `<svg aria-hidden="true" viewBox="0 0 64 24" class="xSpark ${v.at(-1)>=v[0]?'sw-up':'sw-down'}"><path d="${path}" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>`;
  }
  window.studio={stock,market,trendCard,spark,view};
  // Keep a single navigation bar at all widths. On phones the two local
  // controls only switch the screener between its list and chart.
  const localTabs=query('.mobiletabs');
  localTabs.querySelector('[data-mobile=radar]').textContent='Stock list';
  localTabs.querySelector('[data-mobile=research]').hidden=true;
  $('scanHome').onclick=()=>{
    view('scan');
    if(small())localTabs.querySelector('[data-mobile=radar]').click();
  };
  $('swGoPlan').textContent='Trade plan';
  $('swGoPlan').setAttribute('aria-label','Trade plan for selected stock');
  function fit(){
    if(!small()&&document.body.dataset.view==='scan')host.dataset.mobile='chart';
    draw();
  }
  addEventListener('resize',fit);
  // Study one setup at a time. Independent positions are summarised in exit order.
  const lab=document.createElement('dialog');lab.className='sw sw-dialog';lab.id='lab';document.body.append(lab);
  const options=obj=>Object.entries(obj).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('');
  const checks={...Swing.setups,coil:Lab.extra.coil,retest:Lab.extra.retest,rush:Lab.extra.rush,triggered:'Pivot crossed'};
  const csvEscape=v=>'"'+String(v).replaceAll('"','""')+'"';
  let epoch=0;
  lab.addEventListener('close',()=>{epoch++});
  function backtest(){
    lab.innerHTML=`<div class="sw-head"><h2>Strategy backtest</h2><button id="closeLab">Close ×</button></div>
      <div class="sw-main">
      <div class="sw-row sw-between"><b class="sw-kicker">${mode==='demo'?'Synthetic prices':viewStale()?'Stale prices · research only':'Saved EOD prices'}</b><em>Daily bars · Independent long trades</em></div>
      <div class="labGrid">
        <label>Universe<select id="labRange"><option value="one">${esc(selected)||'Selected chart'}</option><option value="watch">Watchlist</option><option value="list">Radar results</option></select></label>
        <label>Setup<select id="labSetup">${options(checks)}</select></label>
        <label>Entry<select id="labTrigger"><option value="open">Next open</option><option value="high">Signal high next day</option></select></label>
        <label>Exit<select id="labExit"><option value="ma20">Close below SMA 20</option><option value="ma10">Close below SMA 10</option><option value="two">2R target</option></select></label>
        <label>Signal from<input type="date" id="labFrom"></label>
        <label>Through<input type="date" id="labTo"></label>
        <label>Max above stop %<input id="labLimit" type="number" min="0.01" max="100" step=".1" value="3"></label>
        <label>Round-trip cost %<input id="labFee" type="number" min="0" max="100" step=".01" value=".30"></label>
      </div>
      <p id="labDesc"></p>
      <div class="sw-row"><button class="sw-primary" id="labRun">Run backtest</button><button id="labStop" hidden>Cancel</button><button id="labExport" hidden>Export CSV</button><span role="status" id="labMsg"></span></div>
      <div id="labResults"></div>
      <details><summary>Execution and limitations</summary>
      <p>Signals use completed candles only. For each symbol, at most one position is open. The next session must open above the signal low, which becomes the stop. A high trigger must also trade at or above the signal high. Fills use the higher of the opening price and trigger. Skip entries beyond the distance limit.</p>
      <p>Gaps through a stop fill at the open. If a stop and target could both have traded, the stop wins. A moving-average exit fills at the next open. Cost is a percentage of entry, charged once. R is P&amp;L divided by initial per-share risk. Results exclude positions still open at the end.</p>
      <p>Today's selection and available history can create survivor and selection bias. No historical RS, earnings or breadth filters. Liquidity, circuit limits, corporate actions and open risk may change outcomes. Combined results are equal-risk individual trades with no capital constraints. The curve shows closed R, not a simulated account balance.</p></details></div>`;
    lab.showModal();
    $('closeLab').onclick=()=>lab.close();
    if(checks[$('setup').value])$('labSetup').value=$('setup').value;
    const results=$('labResults'),msg=$('labMsg'),run=$('labRun'),cancel=$('labStop'),download=$('labExport');
    function busy(b){run.disabled=b;cancel.hidden=!b}
    function reset(){
      epoch++;busy(false);msg.textContent='';results.replaceChildren();download.hidden=true;
      const k=$('labSetup').value;
      $('labDesc').textContent=(Swing.definitions[k]||Lab.rules[k]||'First close crossing the 20-day high by 0–5%.').replace(' The preset requires RS ≥ 80.','')+' Initial stop at the signal low.';
    }
    query('#lab .labGrid').oninput=reset;cancel.onclick=reset;reset();
    run.onclick=async()=>{
      reset();const id=epoch;
      const config={from:$('labFrom').value,to:$('labTo').value,trigger:$('labTrigger').value,exit:$('labExit').value,fee:$('labFee').valueAsNumber,limit:$('labLimit').valueAsNumber};
      const setup=$('labSetup').value,scope=$('labRange').value;
      const set=scope==='one'?metrics.filter(x=>x.symbol===selected):scope==='watch'?metrics.filter(x=>research[mode+':'+x.symbol]?.star):filtered.slice();
      const candidates=set.filter(x=>!x.unverifiedBridge&&!x.excluded&&data[x.symbol]?.length>21).map(x=>[x.symbol,data[x.symbol]]);
      if(config.from&&config.to&&config.from>config.to||!(config.fee>=0&&config.fee<=100&&config.limit>0&&config.limit<=100)){msg.textContent='Check your dates, cost and distance limit.';return}
      if(!candidates.length){msg.textContent='No eligible price histories. Load a chart or choose another universe.';return}
      busy(true);
      const logs=[];let open=0,passed=0,total=0,last=performance.now();
      try{
        for(const [i,[symbol,rows]] of candidates.entries()){
          if(id!==epoch)return;
          if(i===0||performance.now()-last>28){
            msg.textContent='Testing '+(i+1)+' / '+candidates.length+' · '+symbol;
            await new Promise(r=>setTimeout(r,0));last=performance.now();if(id!==epoch)return;
          }
          const r=Lab.run(symbol,rows,setup,calc,config);
          logs.push(...r.logs);passed+=r.skipped;open+=r.open;total+=r.signalsCount;
        }
        logs.sort((a,b)=>a.date.localeCompare(b.date)||a.symbol.localeCompare(b.symbol));
        const values=logs.map(l=>l.r),stats=Swing.summary(values);
        msg.textContent=candidates.length+' / '+set.length+' symbols tested · '+total+' signals · '+passed+' skipped · '+open+' open';
        if(!logs.length){results.innerHTML='<div class="sw-empty">No closed trades for these rules and dates.</div>';return}
        const card=(a,b)=>`<div class="sw-metric"><small>${a}</small><strong>${b}</strong></div>`;
        results.innerHTML=`<div class="sw-metrics">${card('Closed trades',stats.n)}${card('Win rate',fmt(stats.rate)+'%')}${card('Average / trade',fmt(stats.avg,2)+' R')}${card('Profit factor',fmt(stats.pf,2))}</div>
         <div class="sw-row sw-between"><b>Cumulative ${fmt(stats.pnl,2)} R</b><em>Closed drawdown ${fmt(stats.dd,2)} R</em></div>
         ${Lab.curve(values)}<p>${stats.n<30?'Small sample. ':''}Independent trades in closing order. Figures include assumed costs. Check for selection bias.</p>
         <div class="sw-scroll"><table><thead><tr>${['Symbol','Signal','Entry day','Entry','Stop','Exit day','Exit','Reason','R'].map(h=>'<th>'+h+'</th>').join('')}</tr></thead>
         <tbody>${logs.slice(-200).reverse().map(t=>`<tr><td>${esc(t.symbol)}</td><td>${t.signal}</td><td>${t.entry}</td><td>${fmt(t.price,2)}</td><td>${fmt(t.stop,2)}</td><td>${t.date}</td><td>${fmt(t.exit,2)}</td><td>${t.reason}</td><td class="${t.r>=0?'sw-up':'sw-down'}">${fmt(t.r,2)}</td></tr>`).join('')}</tbody></table></div>
         <p>${logs.length>200?'Most recent 200 closed trades shown. Export includes every completed trade.':''}</p>`;
        results.insertAdjacentHTML('beforeend',window.marketStudies?.simulated(logs,data)||'');
        download.hidden=false;download.onclick=()=>{
          const fields=['symbol','signal','entry','price','stop','date','exit','reason','r'];
          const csv=[fields.join(','),...logs.map(t=>fields.map(k=>csvEscape(k==='symbol'&&/^[=+@-]/.test(t[k])?"'"+t[k]:t[k])).join(','))].join('\r\n');
          const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='backtest-'+setup+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
        };
      }catch(e){msg.textContent='Unable to calculate · '+e.message}
      finally{if(epoch===id)busy(false)}
    };
  }
  window.studio.backtest=backtest;
  window.studio.stock=stock;
  try{const data=JSON.parse(localStorage.getItem('breakouts-index-500')||'null');Lab.setBenchmark(data)}catch{}
  fetch('./eod/nifty500.json',{cache:'no-cache',credentials:'omit'})
    .then(r=>r.ok?r.json():null)
    .then(j=>{if(j&&j.schema==='t1-benchmark-v1'&&Array.isArray(j.bars)&&Lab.setAutoBenchmark?.(j.bars,'Nifty 500')){if(!Lab.hasCustom){if(typeof scan==='function')scan();draw();}}})
    .catch(()=>{});
  window.swingUI.readFills().then(v=>window.proChart.setTrades(v)).catch(()=>{});
  view('scan');renderList();market();stock();draw();
})();
