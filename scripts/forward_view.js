  // This report is independent of the chart, current symbol and any imported fills.
  const methods={open:'Next open',break:'Confirmed break',volume:'Break + volume',test:'First retest'};
  const trial={key:'vcp',period:10,scope:'history',regime:'All',value:null,reading:false,err:false,at:0};
  function loadTrial(){
    if(trial.reading)return;
    trial.reading=true;trial.err=false;trial.at=Date.now();
    fetch('./data/forward.json',{cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000)})
      .then(async response=>{
        if(!response.ok)throw Error('Unavailable');
        const r=await response.json();
        if(r.schema!==1||!/^20\d\d-\d\d-\d\d$/.test(r.end)||!Array.isArray(r.ledger)||
           r.ledger.length>60||!r.history||!r.forward||r.fee!==.4)throw Error('Invalid study');
        trial.value=r;
      }).catch(()=>trial.err=true).finally(()=>{trial.reading=false;if(tab==='entries'||tab==='setups'&&evidenceMode||['daily','overview'].includes(tab)&&mode==='actual')render()});
  }
  app.addEventListener('change',ev=>{
    const id=ev.target.id;
    if(id==='entrySetup')trial.key=ev.target.value;
    else if(id==='entryBreadth')trial.regime=ev.target.value;
    else return;
    render();
    $(id)?.focus({preventScroll:true});
  });
  app.addEventListener('click',ev=>{
    const b=ev.target.closest('button');if(!b)return;
    if(b.dataset.scopeEntry)trial.scope=b.dataset.scopeEntry;
    else if(b.dataset.hold)trial.period=+b.dataset.hold;
    else if(b.id==='entryRefresh')loadTrial();
    else return;
    render();
  });
  function entryView(host){
    if(Date.now()-trial.at>15*60*1000)loadTrial();
    const r=trial.value;
    const reload='<button class="sw-link" id="entryRefresh" '+(trial.reading?'disabled':'')+'>'+(trial.reading?'Checking…':'Refresh')+'</button>';
    $('tapeMode').textContent='Entry comparison · Server study'+(r?' · '+r.end:'');
    if(!r){
      host.innerHTML='<div class="sw-call" role="status">'+(trial.reading?'Checking the latest exchange study…':'No verified report available. Your local chart and saved lists are unchanged.')+' '+reload+'</div>';
      return;
    }
    const {scope,regime,key,period}=trial,real=scope==='forward',count=r.ledger.length;
    const options=(values,active)=>Object.entries(values).map(([k,v])=>`<option value="${esc(k)}" ${active===k?'selected':''}>${esc(v)}</option>`).join('');
    const control=(attr,k,label,on)=>`<button ${attr}="${k}" class="${on?'sw-active':''}" aria-pressed="${on}">${label}</button>`;
    const select=Object.fromEntries(['vcp','ready','pull','early','volume','quiet'].map(k=>[k,radarLabels[k][0]]));
    const states=Object.fromEntries(['All','Broad strength','Mixed breadth','Weak breadth','Limited sample'].map(k=>[k,k==='All'?'All conditions':k]));
    const rows=Object.entries(methods).map(([k,label])=>{
      const v=r[scope][[key,period,k,regime].join('|')];
      if(!v)return {label,n:0,days:0,pending:0,skipped:0,check:0};
      return {...v,label,mean:v.n?v.sum/v.n:null,edge:v.matched?v.excess/v.matched:null};
    });
    const available=rows[0].n+rows[0].pending+rows[0].skipped+rows[0].check;
    const warning=trial.err||r.retained||r.end!==Swing.expected();
    const span=real?count?`Captured from ${esc(r.ledger[0].d)} · measured through ${esc(r.through)}`:'Waiting for the first eligible close':
      `Signal history from ${esc(r.from)} · measured through ${esc(r.end)}`;
    const width=Math.max(1,...rows.map(x=>Math.abs(x.mean||0)));
    const charts=rows.map(v=>{
      const w=Math.min(50,Math.abs(v.mean||0)*50/width);
      return `<div class="enRow"><b>${v.label}</b><span class="enStrip" aria-hidden="true"><i style="width:${w.toFixed(2)}%;${v.mean<0?'right:50%;background:var(--red,#cf5a61)':'left:50%'}"></i></span>
        <strong>${signed(v.mean,'%',2)}</strong>
        <small>${v.n} fills · ${v.days} signal days${v.n?' · '+fmt(100*v.wins/v.n,1)+'% won':''}${v.n&&(v.n<30||v.days<20)?' · Small sample':''}</small>
        <small>vs Nifty 500　${signed(v.edge,' pp',2)}</small></div>`;
    }).join('');
    const queue=r.ledger.slice(-5).reverse().map(x=>[esc(x.d),esc(x.stamp.slice(11))+' IST',esc(x.state),x.ids[key]?.length||0]);
    host.innerHTML=`<div class="sw-row sw-between"><div class="sw-row">
      ${control('data-scope-entry','history','Historical',!real)}
      ${control('data-scope-entry','forward','Forward · '+count+'/60',real)}</div>${reload}</div>
      ${warning?`<div class="sw-call" role="status">Saved study through ${esc(r.end)}. ${trial.err?'Refresh unavailable.':r.retained?'Last refresh did not validate.':'Latest expected close '+esc(Swing.expected())+'.'}</div>`:''}
      <div class="enFields"><label>Setup<select id="entrySetup">${options(select,key)}</select></label>
      <label>Signal-day breadth<select id="entryBreadth">${options(states,regime)}</select></label>
      <div><small>Sessions held</small><div class="sw-row">${[5,10,20,40].map(n=>control('data-hold',n,n+'D',period===n)).join('')}</div></div></div>
      <p>${span} · ${real?'Forward test':'Reconstructed results'} · ${fmt(r.fee,2)}% round trip</p>
      ${real?`<div class="sw-call"><b>${count} of 60 sessions saved</b> · ${r.counts?.[key]||0} ${select[key]} signals across all conditions
        <p>${r.complete?'Trial complete.':count===60?'Waiting for the last exits.':'New lists lock after the close and before the next regular open.'} ${r.missed?esc(String(r.missed))+' missed sessions since the first capture.':''} Late lists are never backfilled.</p></div>`:''}
      ${available?`<div class="sw-row sw-between"><h3>Mean net return per fill</h3><em>${available} candidates · ${period} sessions</em></div>
        <div class="enChart">${charts}</div>
        ${table(['Entry','No trigger','Pending','Check','Profit factor','Avg upside','Avg downside','Touched low','Index pairs'],rows.map(v=>[v.label,v.skipped,v.pending,v.check,
          v.losses?fmt(v.gains/v.losses,2):v.gains?'No losses':'—',
          signed(v.n?v.up/v.n:null),signed(v.n?v.down/v.n:null),v.n?fmt(100*v.invalid/v.n,1)+'%':'—',v.matched||0]))}
        <p>Methods can take different trades. High averages on few fills can be misleading. Repeated signals overlap. Pending outcomes and missing data stay outside averages.</p>`:
        `<div class="sw-empty">${real&&!count?'No forward sessions yet. Historical signals are kept separate.':'No matching signals for these filters.'}</div>`}
      ${real&&queue.length?`<h3>Recent captures · ${select[key]}</h3>${table(['Signal date','Locked','Breadth','Signals'],queue)}`:''}
      <div id="enIndividuals"></div>
      <details><summary>How entries and risks are measured</summary>
      <p>Next open buys after the signal. Confirmed break waits for a fresh close at or above the original 20-day pivot, from signal day through day five. Break + volume requires that same crossing to have ≥1.5× the previous 20 sessions’ average volume. First retest waits up to five more sessions for a low within 1.5% above the pivot or lower, with every close holding the pivot.</p>
      <p>Each trigger enters at the following open. The exit is the selected session’s close, including entry day. Charges are 0.30% plus 0.05% slippage each way. No stops are assumed. Upside and downside measure the best high and worst low from entry. Touched low counts trades that reached the original signal candle’s low. A touch is a diagnostic, not an exit.</p>
      <p>Index comparison subtracts the Nifty 500 price return over identical opens and closes from each matched net return. Only exact pairs count. Profit factor divides summed gains by absolute losses. Historical comparisons reserve ten sessions for triggers plus the chosen holding period across all methods. Forward results update as each trade matures.</p>
      <p>Server study using NSE cash archives via EkDost and NSE index reports · ${r.ranked} ranked at last close · ${r.bench}/126 index sessions. Price gaps, splits or revised signal histories can produce Check. This universe may differ from your device. Personal orders and holdings are excluded.</p></details>`;
    if(real)individual(r.ledger);
  }
