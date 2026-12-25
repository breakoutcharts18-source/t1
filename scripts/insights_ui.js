(()=>{
  'use strict';
  const D=TradeStudy, app=document.createElement('dialog');
  app.id='tape';app.className='sw sw-dialog';app.setAttribute('aria-labelledby','tapeTitle');
  document.body.append(app);
  $('xDraw').insertAdjacentHTML('beforebegin','<button id="timeTravel" title="Replay daily candles without future prices">Replay</button>');
  const titles={overview:'Overview',daily:'Setups',entries:'Entries',rotation:'Rotation',breaks:'Breakouts',setups:'Performance',execution:'Execution',feed:'Data health'};
  const head=(label)=>`<div class="sw-head"><h2 id="tapeTitle">${esc(label)}</h2><button id="tapeClose">Close ×</button></div>`;
  const table=(cols,body)=>`<div class="sw-scroll"><table><thead><tr>${cols.map(t=>`<th>${t}</th>`).join('')}</tr></thead>
    <tbody>${body.map(row=>'<tr>'+row.map(v=>`<td>${v}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
  const card=arr=>`<div class="sw-metrics">${arr.map(([a,b])=>`<div class="sw-metric"><small>${a}</small><strong>${b}</strong></div>`).join('')}</div>`;
  const signed=(v,suffix='%',p=1)=>!finite(v)?'—':`<span class="${v>0?'sw-up':v<0?'sw-down':''}">${v>0?'+':''}${fmt(v,p)}${suffix}</span>`;
  const average=v=>mean(v.filter(finite));
  const badge=(s,t='')=>`<button class="sw-link" data-inspect="${esc(s)}">${esc(s)}${esc(t)}</button>`;
  let status='',model=null,worker=null,scheduled,tab='rotation',timer=null,session='',running=0,split='Failed';
  const sessionData=()=>window.swingUI.session;
  const current=()=>mode==='demo'||(session&& !Swing.fresh(session)&&!sessionData().stale);
  function stop(){clearInterval(timer);timer=null}
  app.addEventListener('close',stop);
  app.addEventListener('click',e=>{
    const t=e.target.closest('button');if(!t)return;
    if(t.id==='tapeClose'){stop();app.close();return}
    if(t.id==='backtest'){app.close();window.studio.backtest();return}
    if(t.id==='briefSync'){app.close();$('syncEod').click();return}
    if(t.id==='briefRules'||t.id==='briefWatch'){
      app.close();window.studio.view('scan');
      $('clearPreset').click();$(t.id==='briefWatch'?'watchTab':'swingTab').click();
      document.querySelector('.mobiletabs [data-mobile="radar"]').click();
      if(t.id==='briefRules')$('scEdit').click();
      return;
    }
    if(t.id==='industryTable'){app.close();$('sectorBtn').click();return}
    if(t.dataset.inspect){inspectStock(t);return}
    if(t.dataset.briefGroup){
      briefGroup=t.dataset.briefGroup;render();
      $('briefGroups').querySelector('[aria-pressed=true]').focus({preventScroll:true});return
    }
    if(t.dataset.work){
      tab=t.dataset.work;if(tab==='daily')resultsMode=false;
      if(t.dataset.result)split=t.dataset.result;
      app.querySelector('.sw-main').scrollTop=0;render();return
    }
    if(t.dataset.radar){screenKey=t.dataset.radar;render()}
    if(t.dataset.proof){resultsMode=t.dataset.proof==='history';render()}
    if(t.dataset.result){split=t.dataset.result;render()}
  });
  const show=()=>{if(!app.open)app.showModal()};
  /* DAILY VIEW */
  function rotation(){
    const a=model.rotation;
    if(!a.length)return `<p class="sw-call">Waiting for sector coverage. ${esc(typeof referenceStatus==='string'?referenceStatus:'')} · ${model.mapped} / ${model.eligible} stocks mapped. Each group needs at least three aligned price histories.</p>`;
    const rising=a.filter(g=>g.move>0).sort((a,b)=>b.move-a.move);
    const featured=rising.find(g=>g.rising)||a.find(g=>g.rising);
    const hero=featured?`<div class="sw-call"><div class="sw-kicker">Emerging leader · ${esc(featured.name)}</div>
      <b>${badge(featured.rising.s)}</b> · RS ${featured.rising.rs} (${signed(featured.rising.delta,' ranks',0)}) · 5 sessions ${signed(featured.rising.week)}</div>`:'';
    return `<div class="sw-row sw-between"><b>Industry momentum</b><button id="industryTable">Industry table</button><em>${model.mapped} of ${model.eligible} liquid stocks mapped · ${a.length} groups</em></div>
      ${hero}
      ${table(['Group','Rank change','5D','21D','vs universe','Above 50D','Leaders · RS','Rising · Δ RS'],a.map(g=>[
        `<b>${g.rank}　${esc(g.name)}</b> <em>${g.n}</em>`,signed(g.move,'',0),signed(g.week),signed(g.month),signed(g.excess,' pp'),
        `<div class="tpBar"><i style="width:${Math.round(g.breadth)}%"></i></div> ${fmt(g.breadth,0)}%`,
        g.leaders.slice(0,2).map(r=>badge(r.s,' '+r.rs)).join('　')||'—',g.rising?badge(g.rising.s,' +'+g.rising.delta):'—'
      ]))}
      <p>Groups rank by median 21-session change. Rank change compares the same members five sessions earlier. Excess is measured against the loaded universe median (${signed(model.med)}). Leaders rank at least 80 in RS and close above SMA 50. Rising names also gained RS over 21 sessions and rose over five.</p>
      <p>${mode==='demo'?'Synthetic groups illustrate the layout.':'Sector labels use the automatic reference and any local classifications. Groups under three names are omitted.'}</p>`;
  }
  function breaks(){
    const a=model.breaks,all=['Failed','Watching','Held','Check'],list=a.filter(x=>x.state===split);
    const n=k=>a.filter(x=>x.state===k).length;
    const complete=n('Failed')+n('Held');
    const mature=a.filter(x=>['Held','Failed'].includes(x.state)&&x.date<=model.regimes.at(-6)?.d);
    const failed=mature.filter(x=>x.state==='Failed').length;
    return `<div class="sw-row sw-between"><b>20-day pivot crosses · last 26 sessions</b><em>${complete} resolved</em></div>
      <div class="sw-call">${mature.length?`<b>${fmt(100*failed/mature.length,1)}%</b> failed · ${failed} / ${mature.length} crosses with a full five-session window`:'Waiting for complete five-session windows.'}</div>
      <div class="sw-row">${all.map(k=>`<button data-result="${k}" class="${split===k?'sw-active':''}">${k} · ${n(k)}</button>`).join('')}</div>
      ${list.length?table(['Stock','Cross','Pivot ₹','Volume','Sessions','Failure date','Last test ₹','vs pivot'],list.map(r=>[
        badge(r.s),esc(r.date),fmt(r.pivot,2),r.relative>0?fmt(r.relative,2)+'×':'—',r.age,esc(r.failed||'—'),fmt(r.last,2),signed(100*(r.last/r.pivot-1))
      ])):'<div class="sw-empty">No events in this group.</div>'}
      <p>Each fresh close at or above the prior 20-session high starts its own test. The first close below that fixed pivot within five sessions counts as a failure. Missing sessions are marked Check. The rate excludes incomplete windows and missing data.</p>`;
  }
  function setups(){
    const states=['Broad strength','Mixed breadth','Weak breadth','Limited sample'];
    const cols=states.filter(k=>model.regimes.some(d=>d.state===k));
    function cell(v){
      return v?`<strong>${signed(v.gain/v.n,'% ',2)}</strong><br><em>${fmt(100*v.positive/v.n,0)}% up · n=${v.n}${v.n<30?' *':''}</em>`:'—';
    }
    return `<div class="sw-row sw-between"><b>Ten-session outcomes by signal-day breadth</b><em>Last 126 sessions · gross</em></div>
      ${table(['Pattern',...cols,'All conditions','Entry gap'],model.matrix.map(row=>{
        const sum=Object.values(row.states).reduce((a,b)=>({n:a.n+b.n,gain:a.gain+b.gain,positive:a.positive+b.positive,gap:a.gap+b.gap}),{n:0,gain:0,positive:0,gap:0});
        return [row.name,...cols.map(k=>cell(row.states[k])),cell(sum.n?sum:null),sum.n?signed(sum.gap/sum.n):'—'];
      }))}
      <p>Mean return from the next open to the tenth close, share positive and observation count. Entry gap compares next open with signal close. * Fewer than 30 observations. ${model.gaps} incomplete histories excluded.</p>
      <details><summary>Study rules and limitations</summary>
        <p>On the signal day, require price ≥ ₹30, turnover ≥ ₹2 cr, close above SMA 50 and at most 5% beyond the prior 20-day high. Exclude same-day failed breaks. Each symbol and pattern waits ten sessions before another observation. Patterns may overlap. This broad study does not impose the Swing tab’s RS or custom filters.</p>
        <p>Tight base uses a 10-day range ≤ 6% and a close within 5% below the pivot. VCP requires three contracting ranges, quiet volume and a rising price structure. A reclaim crosses back above SMA 20. Retests hold a recent pivot. Volume breakouts require 1.5× volume.</p>
        <p>Breadth is reconstructed from that day’s liquid members with 50 bars, using the shares above SMA 20 and SMA 50, the five-session change in the first share and one-month highs vs lows. Broad requires ≥55% / ≥50%, a non-negative change and more highs. Weak requires &lt;40% / &lt;45%, a decline and more lows. Under 30 members is limited. Demo uses three.</p>
        <p>Current coverage and missing or delisted names can bias historical results. No charges, stops or slippage here. Use Backtest for simulated trades after assumed costs.</p></details>`;
  }
  function tradeRows(logs,series){
    return logs.map(x=>{
      const r=D.execution(series[x.symbol],x.entry,x.date,x.price,x.exit);
      const entry=series[x.symbol]?.findIndex(b=>b[0]===x.entry);
      const ref=entry>0?series[x.symbol][entry-1][4]:null;
      return r?{...x,...r,gap:ref?100*(x.price/ref-1):null}:null;
    }).filter(Boolean);
  }
  function grouped(rows,bucket){
    const bins=new Map();
    for(const r of rows){
      const k=bucket(r);
      if(!bins.has(k))bins.set(k,[]);
      bins.get(k).push(r);
    }
    return [...bins].sort(([a],[b])=>a.localeCompare(b)).map(([k,vals])=>{
      const m=f=>average(vals.map(x=>x[f]));
      const n=vals.filter(x=>finite(x.capture)).length;
      return [esc(k),vals.length,signed(m('gap')),signed(m('change')),n?fmt(m('capture'),0)+'% · '+n:'—',signed(m('giveback')),signed(m('after'))];
    });
  }
  function executionBlock(rows,label,bucket){
    if(!rows.length)return '';
    return `<h3>${esc(label)}</h3>${table(['Entry group','N','Entry vs prev.','Gross move','Captured · n','Giveback','After +5'],grouped(rows,bucket))}
      <p>Capture compares the realised price gain with the best available gain on profitable trades. It uses only complete sessions between buy and sell, plus the sale. Giveback is the difference from that peak as a percentage of entry. The last column measures the next five available bars after exit. Missing values are omitted.</p>`;
  }
  const gapGroup=x=>!finite(x.gap)?'Unknown':x.gap<0?'Below prior close':x.gap<2?'Up 0–2%':'Up ≥2%';
  function simulated(logs,series){
    const rows=tradeRows(logs,series);
    const regimes=new Map(model?.regimes.map(d=>[d.d,d.state])||[]);
    const bins=new Map();
    for(const r of logs){
      const k=regimes.get(r.signal)||'Outside coverage';
      if(!bins.has(k))bins.set(k,[]);
      bins.get(k).push(r.r);
    }
    return `<details id="executionStudy" open><summary>Entry, exit and market conditions</summary>
      ${executionBlock(rows,'Simulated entries · daily prices',gapGroup)}
      ${table(['Breadth on signal','Trades','Positive','Mean after cost'],[...bins].map(([k,v])=>[k,v.length,fmt(100*v.filter(x=>x>0).length/v.length,1)+'%',signed(mean(v),' R',2)]))}
      <p>Breadth covers the latest 146 sessions when available. Older signals stay unclassified.</p></details>`;
  }
  async function execution(){
    const host=$('tapeContent');
    host.innerHTML='<p>Reading local trade history…</p>';
    const demo=mode==='demo';
    let fills=[];
    try{if(!demo)fills=await window.swingUI.readFills()}catch{}
    if(!host.isConnected)return;
    const closed=Tradebook.cycles(fills).closed;
    const tx=closed.filter(x=>!metadata.bridgeIssues?.[x.symbol]&&x.fills.every(f=>f.symbol===x.symbol)).map(x=>({
      symbol:x.symbol,entry:x.start.slice(0,10),date:x.exit.slice(0,10),price:x.avg,exit:x.sold,time:x.start.slice(11,16),partial:x.partial
    }));
    const rows=tradeRows(tx,data);
    const byClock=x=>x.time<'09:15'?'Before open':x.time<'09:30'?'09:15–09:29':x.time<'10:15'?'09:30–10:14':x.time<'12:00'?'10:15–11:59':x.time<'14:00'?'12:00–13:59':'14:00 onwards';
    host.innerHTML=`<div class="sw-call"><b>${rows.length} matched closed trades</b><p>${demo?'Demo shows simulated analysis only.':closed.length?'Excludes missing history, flagged prices and symbol changes. Times use the first buy. Prices are weighted averages. Partial exits can distort capture.':'No closed executions available in this browser. Daily candles cannot establish your fills.'}</p></div>
      ${executionBlock(rows,'Local journal · entry time in IST',byClock)}
      ${rows.length?table(['Symbol','First buy','Sessions','Gross move','Worst move','Captured','After +5'],rows.slice(-80).reverse().map(x=>[badge(x.symbol),esc(x.entry+' '+x.time),x.days,signed(x.change),signed(x.adverse),finite(x.capture)?fmt(x.capture,0)+'%':'—',signed(x.after)])):''}
      <div class="sw-row sw-between"><b>Automatic simulation · ${esc(selected||'Select a stock')}</b><button id="openTest">Backtest</button></div>
      <div id="tpQuick"></div><p>Simulation uses three tight weeks, the signal low as stop, a 3% entry distance limit, exit after a close below SMA 20 and 0.30% assumed round-trip cost. The two entry rules may produce different trades.</p>`;
    $('openTest').onclick=()=>{app.close();window.studio.backtest()};
    const a=data[selected],x=metrics.find(x=>x.symbol===selected);
    if(!a?.length||x?.unverifiedBridge||x?.excluded){$('tpQuick').textContent='Select a stock with valid history.';return}
    const options={exit:'ma20',limit:3,fee:.3};
    const variants=['open','high'].map(trigger=>Lab.run(selected,a,'three',calc,{...options,trigger}));
    $('tpQuick').innerHTML=table(['Entry','Closed','Win rate','Avg after cost','Captured · n','After +5'],variants.map((v,i)=>{
      const stat=Swing.summary(v.logs.map(x=>x.r)),closed=tradeRows(v.logs,data),gain=closed.map(x=>x.capture).filter(finite);
      return [i?'Break signal high':'Next open',stat.n,stat.n?fmt(stat.rate,1)+'%':'—',signed(stat.avg,' R',2),gain.length?fmt(mean(gain),0)+'% · '+gain.length:'—',signed(average(closed.map(x=>x.after)))];
    }))+'<p>Capture measures the share of the best price gain retained at exit on winners with complete intervening sessions. After +5 measures the price change over the next five available bars.</p>';
  }
  function render(){
    if(!app.open||!$('tapeContent'))return;
    const host=$('tapeContent');
    for(const b of app.querySelectorAll('[data-work]')){
      b.classList.toggle('sw-active',b.dataset.work===tab);
      b.setAttribute('aria-pressed',String(b.dataset.work===tab));
    }
    $('tapeMode').textContent=(mode==='demo'?'Synthetic demo':current()?'End of day':'Historical only · sync needed')+' · '+(session||'No prices')+' · '+(window.swingUI.marketLabel(model?.regimes.at(-1)?.state)||status);
    if(tab==='entries'){entryView(host);return}
    if(tab==='setups'){if(evidenceMode)edgePanel(host);else{historyView(host);host.insertAdjacentHTML('afterbegin',edgeSwitch())}return}
    if(tab==='execution'){execution();return}
    if(tab==='feed'){window.autoResearch?.health(host);return}
    if(tab==='overview'&&(!session||!current())){host.innerHTML=overview();return}
    if(!model){host.textContent=status;return}
    const warning=model.missing?`<p class="sw-call" role="status">Missing exchange session · ${esc(model.missing)}. These studies use only later bars. Long-term ranks need 253 observations.</p>`:'';
    if(tab==='overview'){host.innerHTML=warning+overview();calendar()}
    else host.innerHTML=warning+(tab==='daily'?dailyView():tab==='rotation'?rotation():breaks());
    highlightReview();
  }
  function open(which='overview'){
    stop();tab=which;app.classList.remove('travel');
    app.innerHTML=head(which==='execution'?'Journal · Entry and exit review':which==='feed'?'Data health':'Markets')+`<div class="sw-main"><div class="sw-kicker" id="tapeMode"></div>
      <div class="sw-row tapeNav">${Object.entries(titles).filter(([k])=>['feed','execution'].includes(which)?k===which:!['feed','execution'].includes(k)).map(([k,v])=>`<button id="tp-${k}" data-work="${k}">${v}</button>`).join('')}${['feed','execution'].includes(which)?'':'<button id="backtest">Backtest ↗</button>'}</div><div id="tapeContent"></div></div>`;
    show();render();
  }
  function market(){
    const epoch=++running;
    session=sessionData().latest||'';model=null;
    status='Analysing recent sessions…';render();
    worker?.terminate();worker=null;
    clearTimeout(scheduled);
    scheduled=setTimeout(()=>{
      const universe=D.prepare(metrics,data,mode==='demo'),demo=mode==='demo';
      const missing=demo?'':D.calendarGap(universe,session,Swing.session,Swing.covered);
      if(missing)for(const item of universe){
        item.bars=item.bars.filter(b=>b[0]>missing);
        if(item.bars.length<253)item.rs=null;
        if(item.bars.length<274)item.delta=null;
      }
      if(!demo)for(const item of universe)item.group=instrumentMaster[item.s]?.industry||window.autoResearch?.sector(item.s)||item.group;
      if(!universe.length){status='No eligible histories with 50 sessions.';render();return}
      function finish(value){
        if(epoch!==running)return;
        worker?.terminate();worker=null;model=value;model.missing=missing;status='';
        const n=value.breaks.filter(r=>r.failed===session).length;
        $('insights').title=(current()?n+' newly failed breaks':'Historical prices only')+' · Rotation, setups and execution';
        $('insights').classList.toggle('tpAlert',!!n&&!!current()&&!demo);
        render();
      }
      function fallback(){
        if(epoch!==running)return;
        try{finish(studyTape(universe,session,demo))}
        catch{status='Price study unavailable. Check the loaded histories.';render()}
      }
      if(demo||typeof Worker==='undefined'){fallback();return}
      let url;
      try{
        url=URL.createObjectURL(new Blob([dailyRadar.toString(),'\n',studyTape.toString(),'\nonmessage=e=>postMessage(studyTape(...e.data))'],{type:'text/javascript'}));
        worker=new Worker(url);worker.onmessage=e=>finish(e.data);worker.onerror=fallback;
        worker.postMessage([universe,session,demo]);
      }catch{fallback()}finally{if(url)URL.revokeObjectURL(url)}
    },mode==='demo'?0:450);
  }
  // The replay occupies an opaque modal. Its scene receives only the already revealed prefix.
  function replay(){
    stop();
    const sym=selected,rows=data[sym];
    app.classList.add('travel');
    app.innerHTML=head((sym?sym+' · ':'')+'Daily replay')+'<div id="tpReplay" class="sw-main"></div>';
    show();
    const host=$('tpReplay');
    if(!rows||rows.length<22||metrics.find(x=>x.symbol===sym)?.unverifiedBridge){
      host.textContent='Choose a stock with at least 22 sessions of continuous history.';return;
    }
    let i=Math.max(20,rows.length-61);
    host.innerHTML=`<div class="sw-row sw-between"><label>Through <input type="date" id="tpDate" min="${esc(rows[20][0])}" max="${esc(rows.at(-1)[0])}"></label>
      <div class="sw-row"><button id="tpRandom">Random start</button><button id="tpBack">−1</button><button id="tpPlay">Play</button><button id="tpNext" class="sw-primary">Next bar →</button></div></div>
      <div id="tpRead" aria-live="polite"></div><div id="tpChart"></div><div id="tpNote"></div>
      <p>Daily candles only. Choose a starting date or step with ← and →. The chart scale, volume and moving averages use revealed prices only. No later prices, research or journal overlays are shown.</p>`;
    function pause(){stop();$('tpPlay').textContent='Play'}
    function move(next){
      i=Math.max(20,Math.min(rows.length-1,next));
      if(i===rows.length-1)pause();
      const v=D.replay(rows.slice(0,i+1),i,innerWidth<640?42:103);
      $('tpDate').value=v.date;$('tpBack').disabled=i<=20;$('tpPlay').disabled=$('tpNext').disabled=i>=rows.length-1;
      const r=v.shown.at(-1).bar;
      $('tpRead').innerHTML=`<b>${esc(v.date)}</b>　O ${fmt(r[1],2)}　H ${fmt(r[2],2)}　L ${fmt(r[3],2)}　C ${fmt(r[4],2)}　V ${fmt(r[5],0)}`;
      $('tpChart').innerHTML=scene(v);
      $('tpNote').innerHTML=`<span class="tpFast">SMA 20 ${fmt(v.shown.at(-1).fast,2)}</span>　<span class="tpSlow">SMA 50 ${fmt(v.shown.at(-1).slow,2)}</span>　Prior pivot ₹${fmt(v.pivot,2)} · ${signed(100*(r[4]/v.pivot-1))}　${i===rows.length-1?'End of series':'Future hidden'}`;
    }
    $('tpDate').onchange=()=>{pause();move(rows.findLastIndex(x=>x[0]<=$('tpDate').value))};
    $('tpRandom').onclick=()=>{pause();move(20+Math.floor(Math.random()*Math.max(1,rows.length-41)))};
    $('tpBack').onclick=()=>{pause();move(i-1)};
    $('tpNext').onclick=()=>{pause();move(i+1)};
    $('tpPlay').onclick=()=>{if(timer){pause();return}$('tpPlay').textContent='Pause';timer=setInterval(()=>move(i+1),900)};
    host.onkeydown=e=>{
      if(e.target.tagName==='INPUT'||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();pause();move(i+(e.key==='ArrowRight'?1:-1));
    };
    app.onkeydown=e=>{if($('tpReplay')&&e.target===$('tapeClose'))host.onkeydown(e)};
    move(i);
  }
  function scene({shown:a,pivot,date}){
    const width=innerWidth<640?475:990,w=width-79,step=w/a.length,x=i=>8+(i+.5)*step;
    const nums=a.flatMap(z=>[z.bar[2],z.bar[3],z.fast,z.slow]).concat([pivot]).filter(finite);
    const lo=Math.min(...nums),hi=Math.max(...nums),y=p=>20+(hi-p)*272/(hi-lo||1);
    const maxV=Math.max(1,...a.map(z=>z.bar[5])),bw=Math.max(1,step*.63);
    let svg=`<svg role="img" aria-label="Daily candles through ${esc(date)}" viewBox="0 0 ${width} 395">`;
    for(let i=0;i<=4;i++){
      const v=lo+(hi-lo)*i/4;
      svg+=`<path d="M8 ${y(v)}h${w}" stroke="var(--edge)"/><text x="${w+13}" y="${y(v)+4}">${fmt(v,1)}</text>`;
    }
    svg+=`<path d="M8 ${y(pivot)}h${w}" stroke="#c89139" stroke-dasharray="5 4"/>`;
    a.forEach(({bar:b},i)=>{
      const col=b[4]>=b[1]?'#1bb085':'#e0646a',h=b[5]/maxV*58;
      svg+=`<g fill="${col}"><title>${esc(b[0])} · ${fmt(b[4],2)}</title><path d="M${x(i)} ${y(b[2])}V${y(b[3])}" stroke="${col}"/>
        <rect x="${x(i)-bw/2}" y="${y(Math.max(b[1],b[4]))}" width="${bw}" height="${Math.max(1,Math.abs(y(b[4])-y(b[1])))}"/>
        <rect x="${x(i)-bw/2}" y="${365-h}" width="${bw}" height="${h}" opacity=".6"/></g>`;
    });
    for(const key of ['fast','slow']){
      const pts=a.map((v,i)=>finite(v[key])?x(i)+','+y(v[key]):'').filter(Boolean);
      if(pts.length)svg+=`<polyline points="${pts.join(' ')}" stroke="${key==='fast'?'#338de0':'#a27ce6'}" stroke-width="1.6" fill="none"/>`;
    }
    for(const part of [0,.33,.66,1]){
      const i=Math.round((a.length-1)*part);
      svg+=`<text x="${x(i)}" y="387" text-anchor="${part===0?'start':part===1?'end':'middle'}">${esc(a[i].bar[0])}</text>`;
    }
    return svg+'</svg>';
  }
  $('insights').onclick=returnToList;
  $('swingPanel').insertAdjacentHTML('afterbegin','<button class="sw-link" id="dailyOpen">Daily radar &amp; results ↗</button>');
  $('dailyOpen').onclick=()=>open('daily');
  $('timeTravel').onclick=replay;
  function openConditionEvidence(state){
    if(!E.states.includes(state))return;
    chosenBreadth=state;evidenceMode=true;open('setups');
  }
  window.marketStudies={market,open,openConditionEvidence,render,simulated,calendar,applyList,markPosition,leaveList,get browsing(){return !!review}};
  market();
  // An open dashboard must pause at the next close even when every price
  // provider is delayed. Refresh also runs after waking a sleeping tab.
  let lastExpected=Swing.expected();
  function checkClose(){
    if(document.hidden||mode!=='actual')return;
    const expected=Swing.expected();
    if(expected===lastExpected)return;
    lastExpected=expected;
    if(session!==expected){
      if(review&&['daily','overview'].includes(review.tab))leaveList();
      if(tab==='daily'||tab==='overview')render();
    }
  }
  document.addEventListener('visibilitychange',checkClose);
  setInterval(checkClose,30000);
  function route(){
    if(['#insights','#markets'].includes(location.hash))open();
    if(location.hash==='#radar'&&!window.BCHub)open('daily');
    if(location.hash==='#entries')open('entries');
    if(['#performance','#evidence'].includes(location.hash)){evidenceMode=location.hash==='#evidence';chosenBreadth='';open('setups')}
  }
  window.addEventListener('hashchange',route);window.addEventListener('load',route,{once:true});
})();
