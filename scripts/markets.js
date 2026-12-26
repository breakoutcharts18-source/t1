// Use the order that was on screen when the chart opened. A screener preset
// would rerank these symbols and may not implement the same setup rules.
let review=null;
const controls=$('search').closest('.radarControls');
document.querySelector('.charthead').insertAdjacentHTML('beforebegin',
  '<div id="marketTrail" hidden><button id="marketReturn"></button><span id="marketPosition" aria-live="polite"></span><button id="marketExit">Exit list ×</button></div>');
function releaseList(){
  if(!review)return;
  limit=review.limit;
  review=null;
  controls.classList.remove('fromMarkets');
  $('marketTrail').hidden=true;
  for(const id of ['prev','next']){
    $(id).disabled=false;
    $(id).title=id==='prev'?'Previous stock':'Next stock';
  }
}
function leaveList(){
  if(!review)return;
  const {previous,scroll}=review;
  releaseList();
  filter();
  if(!filtered.some(x=>x.symbol===selected))select(filtered.find(x=>x.symbol===previous)?.symbol||filtered[0]?.symbol||'');
  else window.swingPanel.stock();
  $('list').scrollTop=scroll;
}
function applyList(){
  if(!review)return false;
  if(mode!==review.mode||session!==review.session){
    releaseList();return false;
  }
  const bySymbol=new Map(metrics.map(x=>[x.symbol,x]));
  const rows=review.symbols.map(s=>bySymbol.get(s)).filter(Boolean);
  if(!rows.length||!bySymbol.has(review.current)){releaseList();return false}
  filtered=rows;limit=rows.length;
  renderList();
  $('count').textContent=review.label+' · '+rows.length+(rows.length===1?' stock':' stocks');
  return true;
}
function markPosition(){
  if(!review)return;
  const i=filtered.findIndex(x=>x.symbol===selected),n=filtered.length;
  if(i<0){
    // A separate tool (for example the journal) opened an unrelated chart.
    releaseList();filter();return;
  }
  review.current=selected;
  $('marketPosition').textContent=(i+1)+' / '+n;
  for(const [id,step] of [['prev',-1],['next',1]]){
    $(id).disabled=n===1;
    $(id).title=n===1?'Only stock in this list':(step<0?'Previous':'Next')+' · '+filtered[(i+step+n)%n].symbol;
  }
  const list=$('list'),row=list.querySelector('.stock.selected');
  if(row&&list.clientHeight&&list.scrollHeight>list.clientHeight){
    const box=list.getBoundingClientRect(),item=row.getBoundingClientRect();
    list.scrollTop+=Math.min(0,item.top-box.top)+Math.max(0,item.bottom-box.bottom);
  }
}
function inspectStock(button){
  const sym=button.dataset.inspect;
  if(!metrics.some(x=>x.symbol===sym))return;
  if(tab==='execution'){app.close();leaveList();select(sym);window.studio.view('scan');return}
  const group=button.closest('[data-market-list]')||$('tapeContent');
  const label=group.dataset.marketList||(tab==='daily'?radarLabels[screenKey][0]:
    tab==='breaks'?'Breakouts · '+split:titles[tab]);
  const symbols=[...new Set([...group.querySelectorAll('[data-inspect]')].map(b=>b.dataset.inspect))];
  review={mode,session,tab,screenKey,split,symbols,label,current:sym,group:group.dataset.marketList,
    top:app.querySelector('.sw-main').scrollTop,previous:review?.previous??selected,
    limit:review?.limit??limit,scroll:review?.scroll??$('list').scrollTop};
  app.close();
  controls.classList.add('fromMarkets');
  $('marketReturn').textContent='‹ '+label;
  $('marketReturn').title='Back to Markets · '+label;
  $('marketTrail').hidden=false;
  filter();select(sym);window.studio.view('scan');
  document.querySelector('.center').scrollTop=0;
  $('marketReturn').focus({preventScroll:true});
}
function returnToList(){
  if(!review){open('overview');return}
  if(review.tab==='daily'){screenKey=review.screenKey;resultsMode=false}
  if(review.tab==='breaks')split=review.split;
  if(review.tab==='overview'&&['Ready','Developing','Avoid'].includes(review.group))briefGroup=review.group;
  open(review.tab);
  app.querySelector('.sw-main').scrollTop=review.top;
  const row=app.querySelector('[data-inspect][aria-current="true"]');
  if(row){
    const details=row.closest('details');
    if(details)details.open=true;
    row.focus({preventScroll:true});row.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}
function highlightReview(){
  if(!review||tab!==review.tab||tab==='daily'&&(resultsMode||screenKey!==review.screenKey)||
    tab==='breaks'&&split!==review.split)return;
  const row=[...app.querySelectorAll('[data-inspect]')].find(b=>b.dataset.inspect===review.current&&
    b.closest('[data-market-list]')?.dataset.marketList===review.group);
  if(row)row.setAttribute('aria-current','true');
}
$('marketReturn').onclick=returnToList;
$('marketExit').onclick=leaveList;
$('scanHome').addEventListener('click',leaveList);

// Overview uses the same saved rules and ranking as Swing. Never use the
// current shortlist as input to an earlier study or a frozen forward list.
function calendar(){
  const host=$('briefCalendar');
  if(!host||!app.open||tab!=='overview'||!current())return;
  const {rows,status}=window.autoResearch.calendar(briefSymbols);
  const item=r=>`<div class="briefEvent"><time>${esc(r.date)}</time> ${badge(r.s)}
    <span>${esc(/result/i.test(r.text)&&r.subject==='Board meeting'?'Results meeting':r.subject)} · ${esc(r.text)}</span></div>`;
  host.innerHTML=`<div class="briefHeading"><h3>Upcoming events</h3><small>${esc(status)}</small></div>
    ${rows.length?rows.slice(0,4).map(item).join('')+(rows.length>4?'<details><summary>All remaining events ('+(rows.length-4)+')</summary>'+rows.slice(4).map(item).join('')+'</details>':''):'<p>No upcoming events reported for the shortlist and watchlist.</p>'}`;
}
let briefSymbols=[],briefGroup='',briefSession='';
function overview(){
  const {view,source}=sessionData(),demo=mode==='demo';
  if(!current()||!session)return `<div class="sw-call" id="listsPaused"><b>Waiting for the latest close</b>
    <p>Expected ${esc(Swing.expected())} · Loaded ${esc(session||'no session')}. Current shortlists are paused. Historical studies remain available.</p>
    <button data-work="feed">Data health</button> <button id="briefSync">Sync prices</button></div>`;
  const board=window.swingPanel.shortlist();
  const prior=model.regimes.at(-2)?.d,failures=new Set(model.breaks.filter(r=>r.failed===session).map(r=>r.s));
  const watch=metrics.filter(x=>research[mode+':'+x.symbol]?.star);
  const watched=watch.filter(x=>!x.stale&&!x.unverifiedBridge&&x.date===session&&prior&&data[x.symbol]?.at(-2)?.[0]===prior&&finite(x.change))
    .sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)||a.symbol.localeCompare(b.symbol));
  const tracked=new Set([...board.prior,...watch.map(x=>x.symbol)]);
  const {groups,reasons}=SwingScreen.dailyGroups(board,metrics,session,failures,tracked);
  if(briefSession!==mode+session){briefGroup='';briefSession=mode+session}
  const category=briefGroup||Object.keys(groups).find(k=>groups[k].length)||'Ready';
  const picks=groups[category],warning=category==='Avoid';
  if(!demo&&!navigator.connection?.saveData)
    window.filingDesk?.warm([...groups.Ready,...groups.Developing].map(x=>x.symbol)).catch(()=>{});
  const captions={
    Ready:'Setups within 3% of the pivot, above SMA 20 and 50. Check the chart before acting.',
    Developing:'Matches your rules but still needs confirmation. See the reason below each stock.',
    Avoid:'Failed breakouts meeting your liquidity and RS minimums, plus weakness in matched, watched or previously shortlisted stocks.'
  };
  briefSymbols=[...watch,...groups.Ready,...groups.Developing].map(x=>x.symbol);
  const price=v=>finite(v)?'₹'+fmt(v,2):'—';
  const pct=v=>finite(v)?fmt(v,1)+'%':'—';
  const dateLabel=demo?'Sample data':esc(source);
  const t=view.today,highs=view.stats[21];
  const barView=view.history.slice().reverse().map(row=>`<i title="${esc(row.d)} · ${pct(row.p20)}" style="height:${Math.max(2,row.p20||0)}%"></i>`).join('');
  const detail=x=>{
    const d=board.details.get(x.symbol),bars=data[x.symbol]||[],cross=x.close>=x.pivot;
    const low=bars.length>=10?Math.min(...bars.slice(-10).map(b=>b[3])):null;
    const evidence=d.tags.map(t=>t.text).join(' · ')||'Leader passing the saved rules';
    const reason=reasons.get(x.symbol);
    return `<article class="briefPick">
      <div class="briefLine"><button data-inspect="${esc(x.symbol)}" class="briefStock">${esc(x.symbol)} ↗</button>
      <span class="briefTag">${warning?(x.failed||failures.has(x.symbol)?'Failed breakout':'Weakening'):esc(d.name)}</span><span>RS ${x.rs}</span><b>${price(x.close)}</b></div>
      <small>${esc(reason)}</small>
      <div class="briefLine briefNumbers"><span>Pivot ${price(x.pivot)} · ${signed(x.gap)}</span>
        ${warning?'<span class="sw-down">Risk review</span>':`<details><summary>Why this stock?</summary><div><b>${esc(evidence)}</b>
        <p>RS rank ${x.rs} · Volume ${finite(x.rvol)?fmt(x.rvol,2)+'×':'—'} · Average turnover ₹${fmt(x.turn,1)} cr.</p>
        <p><b>Confirmation</b> · ${cross?'Next close holds at or above':'Close above'} ${price(x.pivot)}${cross?'.':' with volume at least 1.5× the prior 20-day average.'}</p>
        <p><b>Invalidation</b> · ${cross?'A close back below the pivot.':finite(low)?'A close below the 10-session low of '+price(low)+'.':'Check the base low on the chart.'}</p></div></details>`}</div>
    </article>`;
  };
  const move=x=>`<div class="briefLine">${badge(x.symbol)} <span>${failures.has(x.symbol)?'Failed breakout':x.gap>=0?'Above pivot':'Below pivot'}</span> <b>${signed(x.change)}</b></div>`;
  const group=g=>`<div class="briefGroup"><div class="briefLine"><b>${esc(g.name)}</b>${signed(g.month)}</div>
     <div class="briefLine"><span>${g.move>0?'↑ '+g.move+' ranks':g.move<0?'↓ '+(-g.move)+' ranks':'Rank '+g.rank}</span>
     ${g.leaders[0]?badge(g.leaders[0].s):'<small>No RS 80+ leader</small>'}</div></div>`;
  const gaps=watch.length-watched.length;
  const momentum=model.rotation.slice(0,3);
  return `<div id="marketOverview">
    <div class="briefHero">
      <div><small>${dateLabel} · ${esc(session)}</small><h2>${demo?'Sample market':esc(window.swingUI.marketLabel(view.state))}</h2>
      <small>${view.eligible.toLocaleString('en-IN')}-stock swing universe · Overview shows Liquid-500 regime</small></div>
      <div><small>Above 20-day average</small><strong>${pct(t.p20)}</strong><div class="briefBars" aria-label="Breadth over recent sessions">${barView}</div></div>
      <div><small>Above 50-day average</small><strong>${pct(t.p50)}</strong><small>5 days · ${signed(view.delta50,' pp')}</small></div>
      <div><small>Monthly highs / lows</small><strong>${highs?highs.hi+' / '+highs.lo:'—'}</strong><button class="sw-link" data-result="Failed" data-work="breaks">${failures.size} failed breaks ↗</button></div>
    </div>
    ${edgeStrip()}
    <div class="briefColumns"><div class="briefPanel" data-market-list="${category}">
      <div class="briefHeading"><h3>Your shortlist</h3><button id="briefRules" class="sw-link">Swing rules ↗</button></div>
      <p>${esc(board.description)}</p>
      <div id="briefGroups" role="group" aria-label="Review group">${Object.entries(groups).map(([k,v])=>
        `<button data-brief-group="${k}" aria-pressed="${category===k}">${k} <b>${v.length}</b></button>`).join('')}</div>
      <p>${captions[category]}</p>
      ${picks.map(detail).join('')||'<p>No stocks in this group for this close.</p>'}
      <details><summary>How the groups work</summary><p>Up to 10 setups in your saved order, Ready first. A close at or above the pivot also requires a retest or breakout with at least 1.5× volume. Avoid takes priority and shows up to 10 separate risk flags. Weakening means a close below SMA 50 with a negative 21-session RS change. The groups use price rules, not estimated win rates.</p></details>
      <button class="sw-link" data-work="daily">Explore all setup lists →</button>
    </div><div class="briefRail">
      <div class="briefPanel" data-market-list="Industry leaders"><div class="briefHeading"><h3>Industry leaders</h3><button class="sw-link" data-work="rotation">Rotation ↗</button></div>
      <p>Median 21-session move · rank change over 5 sessions</p>
      ${momentum.map(group).join('') || (() => {
        const srv = (window.BCGroupsServer?.sectors || []).filter(s => s && s.name && s.name !== 'Unknown sector' && Number.isFinite(Number(s.r21))).slice().sort((a, b) => Number(b.r21) - Number(a.r21)).slice(0, 3);
        if (srv.length) return srv.map(s => `<div class="briefGroup"><div class="briefLine"><b>${esc(s.name)}</b>${signed(Number(s.r21))}</div><div class="briefLine"><span>${s.quadrant ? esc(s.quadrant) : '1M median'}</span><small>${Array.isArray(s.members) ? s.members.length : (s.count ?? '')} stocks</small></div></div>`).join('');
        return '<p>Sector rotation is available in Groups / RRG (lazy chart mode).</p>';
      })()}</div>
      <div class="briefPanel" data-market-list="Watchlist changes"><div class="briefHeading"><h3>Watchlist changes</h3><button id="briefWatch" class="sw-link">View all ↗</button></div>
      ${watched.length?'<p>Since '+esc(prior)+'</p>'+watched.slice(0,5).map(move).join(''):watch.length?'':'<p>Star a stock on its chart to see changes here.</p>'}
      ${gaps?'<p>'+gaps+' without comparable closes.</p>':''}</div>
      <div class="briefPanel" id="briefCalendar" data-market-list="Upcoming events"></div>
    </div></div></div>`;
}
