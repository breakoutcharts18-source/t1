  const fixedStudy=/* HISTORICAL BLOCKS */null;
  let evidenceMode=false,chosenBreadth='',chosenSetup='vcp';
  const E=SetupEvidence;
  function edgeInputs(){
    if(Date.now()-trial.at>900000)loadTrial();
    if(Date.now()-historyStudy.checked>900000)loadHistory();
  }
  function stateAtClose(){
    if(mode!=='actual'||!current()||model?.missing||!model?.radar||model.radar.end!==session)return '';
    const state=model.regimes.at(-1)?.state;
    return E.states.includes(state)?state:'';
  }
  function setupEvidence(key,state){
    return E.assessment(fixedStudy,key,state,trial.err?null:trial.value,historyStudy.error?null:historyStudy.data);
  }
  function liveChecks(){
    const state=stateAtClose();
    if(!state)return null;
    edgeInputs();
    const report=trial.value,replay=historyStudy.data;
    if(trial.err||historyStudy.error||!report?.edge||report.rule!==fixedStudy.rule||
       report.retained||report.end!==session||replay?.end!==session||replay.retained)return null;
    return Object.fromEntries(E.keys.map(k=>[k,setupEvidence(k,state)]));
  }
  function edgeStrip(selectedKey){
    const state=stateAtClose();
    if(!state)return '';
    const all=liveChecks();
    const keys=all?E.keys.filter(k=>all[k].highlight):[];
    const button='<button class="sw-link" data-edge-open="1">See evidence →</button>';
    if(!all)return '<div class="edgeLine"><span>'+(trial.reading||historyStudy.loading?'Checking setup history…':'Highlights paused until reports match the close.')+'</span>'+button+'</div>';
    if(selectedKey&&all[selectedKey]){
      const v=all[selectedKey];
      return `<div class="edgeLine"><span><b>${v.status}</b> · ${window.swingUI.marketLabel(state)} · 5Y average ${signed(v.five.mean,'%',2)} over 20 sessions · ${v.years}/5 years passed</span>${button}</div>`;
    }
    return `<div class="edgeLine"><span>20-session study · ${window.swingUI.marketLabel(state)}</span>
      ${keys.length?keys.map(k=>'<button class="sw-link" data-edge-list="'+k+'">'+radarLabels[k][0]+' ('+model.radar.panel[k].rows.length+')</button>').join(''):'<b>No setup clears the checks</b>'}
      ${button}</div>`;
  }
  function edgeSwitch(){
    return '<div class="sw-row edgeSwitch"><button data-edge-view="recent" aria-pressed="'+!evidenceMode+'">Recent performance</button><button data-edge-view="long" aria-pressed="'+evidenceMode+'">5-year evidence</button></div>';
  }
  function edgePanel(host){
    edgeInputs();
    const latest=trial.value,book=latest?.edge;
    const serverState=E.states.includes(latest?.breadth)?latest.breadth:'';
    const automatic=stateAtClose()||serverState;
    const state=chosenBreadth||automatic||'Mixed breadth';
    const label=chosenBreadth?'Selected condition':!automatic?'Example condition':(stateAtClose()?'Loaded market · '+esc(session):'Server close · '+esc(latest.end));
    const rows=E.keys.map(k=>[k,setupEvidence(k,state)]);
    const [key,v]=rows.find(([k])=>k===chosenSetup);
    const names=rows.filter(([,r])=>r.highlight).map(([k])=>radarLabels[k][0]);
    const f=v.forward,short=v.recent;
    const rowLink=k=>'<button class="sw-link" data-edge-key="'+k+'" aria-pressed="'+(key===k)+'">'+radarLabels[k][0]+'</button>';
    const forwardText=r=>!r?'Unavailable':r.n<12?r.n+'/12'+(r.active?' · open':''):r.n+' baskets';
    const net=x=>signed(x,'%',2),pp=x=>signed(x,' pp',2);
    const stat=v=>'<b>'+net(v.mean)+'</b><br><small>'+pp(v.edge)+'</small>';
    const mood=names.length?'Favourable history':'No setup clears the checks';
    $('tapeMode').textContent='Setup evidence · 20 sessions · 0.40% round-trip cost';
    host.innerHTML=edgeSwitch()+`<section class="edgeView">
      <div class="sw-row sw-between"><b>${label}</b><button class="sw-link" id="refreshEdge">Refresh</button></div>
      <div class="sw-row edgeStates">${E.states.map(s=>'<button data-edge-state="'+s+'" aria-pressed="'+(s===state)+'">'+window.swingUI.marketLabel(s)+'</button>').join('')}${chosenBreadth&&automatic?'<button class="sw-link" data-edge-state="auto">Use market</button>':''}</div>
      <div class="sw-call"><b>${mood}</b>${names.length?' · '+names.join(' · '):''}
        <p>${names.length?'Historical results only. Check the separate forward record below.':'The shortlist stays available in its original order.'}</p></div>
      <p>Average net return per signal from the next open to close 20. The smaller number is the difference from the Nifty 500 on matching dates. Select any setup for its yearly results.</p>
      ${table(['Setup','5 years','3 years','Years passed','Signal days','Forward'],rows.map(([k,r])=>[
          rowLink(k),stat(r.five),stat(r.three),r.years+'/5',fmt(r.five.days,0),forwardText(r.forward)]))}
      <div class="sw-row sw-between"><strong>${radarLabels[key][0]} · ${window.swingUI.marketLabel(state)}</strong><span>${v.status}</span></div>
      <p>${fmt(v.five.n,0)} completed signals · ${fmt(v.five.missing,0)} missing · ${fmt(v.five.matched,0)} matched to the index</p>
      ${table(['Year ending','Avg net','vs Nifty 500','Win rate','Signals','Max drawdown'],v.rows.map((s,i)=>[
        fixedStudy.blocks[i].end,net(s.mean),pp(s.edge),finite(s.win)?fmt(s.win,1)+'%':'—',s.n,finite(s.dd)?fmt(s.dd,2)+'%':'—']))}
      <p><b>Overlap check</b> · ${v.five.total} complete baskets spaced at least 20 sessions apart · ${net(v.five.spacedMean)} average · ${pp(v.five.spacedEdge)} vs index · ${v.five.invalid} incomplete</p>
      <p><b>Latest 100 sessions</b> · ${short?net(short.mean)+' average · '+pp(short.edge)+' vs index · '+short.days+' signal days'+(v.usable?'':' · limited coverage'):'Awaiting current report'}</p>
      <div class="edgeForward"><strong>Forward test · ${forwardText(f)}</strong>
        <p>${!f?'Waiting for a matching forward record.':(f.active?'Open basket from '+esc(f.active)+'. ':'')+(f.n?net(f.mean)+' average · '+pp(f.edge)+' vs index. ':'No completed forward baskets for this setup and condition. ')+f.missing+' incomplete.'}</p>
        ${f?'<small>After '+fixedStudy.end+' · '+book.closes+' closes recorded · '+book.skipped+' skipped · updated '+esc(latest.end)+(latest.retained?' · last saved report':'')+'</small>':''}</div>
      <details><summary>How the checks work</summary>
      <p>Five annual blocks, 20 Dec 2021 to 18 Dec 2026. Each ends in December and excludes its last 20 signal dates so trades never cross blocks. The last three blocks form the 3-year column. A year passes when both net return and excess over the index are positive.</p>
      <p>We require 3 of 5 passing years including at least 2 of the first 4. Both the 3-year and 5-year averages and excess returns must be positive. Minimum coverage is 90 signal days, 90% usable outcomes and 95% index matches. At least 12 non-overlapping baskets must also average positive net and excess returns. Recent weakness pauses highlights when there are at least 30 recent signal days with adequate coverage.</p>
      <p>For each setup and condition, the forward test saves a basket before the next open, then waits 20 sessions. The first 12 complete baskets and all completed baskets must both beat zero and the index, with at least 90% complete. This is an initial check. Different baskets can still share market risks.</p>
      <p>The latest historical year informed this test. Missing trades, overlapping signals, excluded corporate actions and multiple comparisons can bias results. These are simulations of default lists using NSE files via Chartiny, EkDost and NSE archives. No dividends, stops or extra slippage. Rankings and personal filters are unchanged.</p></details>
    </section>`;
  }
  app.addEventListener('click',ev=>{
    const b=ev.target.closest('button');
    if(!b)return;
    const d=b.dataset;
    if(d.edgeList){screenKey=d.edgeList;tab='daily';resultsMode=false}
    else if(d.edgeOpen){
      chosenBreadth='';chosenSetup=tab==='daily'&&E.keys.includes(screenKey)?screenKey:'vcp';
      tab='setups';evidenceMode=true;
    }else if(d.edgeView)evidenceMode=d.edgeView==='long';
    else if(d.edgeState)chosenBreadth=d.edgeState==='auto'?'':d.edgeState;
    else if(d.edgeKey)chosenSetup=d.edgeKey;
    else if(b.id==='refreshEdge'){loadTrial();loadHistory()}
    else return;
    if(!d.edgeKey)app.querySelector('.sw-main').scrollTop=0;
    render();
    if(d.edgeKey)app.querySelector('[data-edge-key][aria-pressed="true"]')?.focus({preventScroll:true});
  });
