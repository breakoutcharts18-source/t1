  // This pane stays usable even before the local chart has finished syncing.
  const historyStudy={window:'365d',hold:10,state:'All',data:null,loading:false,error:false,checked:0};
  const periods={'365d':'365 days','100d':'100 days','100s':'100 sessions'};
  const climates=['All','Broad strength','Mixed breadth','Weak breadth'];
  const lists=['Ready','Developing','Avoid'],scans=['ready','early','quiet','vcp','pull','volume'];
  async function loadHistory(){
    const s=historyStudy;
    if(s.loading)return;
    s.loading=true;s.error=false;s.checked=Date.now();
    try{
      const res=await fetch('./data/performance.json',{cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000)});
      if(!res.ok)throw Error('Missing replay');
      const r=await res.json(),date=d=>/^20\d\d-\d\d-\d\d$/.test(d);
      if(r.schema!==1||!date(r.end)||r.fee!==.4||!Number.isInteger(r.minRanked)||!Number.isInteger(r.inputs)||
        !Number.isInteger(r.deltaDays)||!Number.isInteger(r.bench))throw Error('Bad replay');
      for(const name in periods){
        const w=r.windows[name];
        if(!date(w.from)||!Number.isInteger(w.sessions))throw Error('Bad dates');
        for(const h of [5,10,20,40]){
          const b=w.results[h];
          if(!date(b.through))throw Error('Missing exit window');
          for(const state of climates)for(const key of lists.concat(scans)){
            const v=b.conditions[state][key];
            if(!['n','days','pending','missing','matched'].every(k=>Number.isInteger(v[k])&&v[k]>=0)||
              !['mean','win','dd','loss','benchmark','edge'].every(k=>finite(v[k])||v[k]===null))throw Error('Bad statistics');
          }
        }
      }
      s.data=r;
    }catch{s.error=true}
    finally{s.loading=false;if(tab==='setups'||['daily','overview'].includes(tab)&&mode==='actual')render()}
  }
  app.addEventListener('change',e=>{
    const k=e.target.id==='histWindow'?'window':e.target.id==='histBreadth'?'state':'';
    if(!k)return;
    historyStudy[k]=e.target.value;render();$(e.target.id)?.focus({preventScroll:true});
  });
  app.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(b?.dataset.histHold){
      historyStudy.hold=+b.dataset.histHold;render();
      app.querySelector('[data-hist-hold][aria-pressed="true"]')?.focus({preventScroll:true});
    }else if(b?.id==='histRetry'){loadHistory();render()}
  });
  function historyView(host){
    const s=historyStudy;
    if(Date.now()-s.checked>900000)loadHistory();
    const r=s.data;
    $('tapeMode').textContent='Historical replay · NSE cash market'+(r?' · '+r.end:'');
    const local=model?'<details><summary>Local patterns · 126 sessions before costs</summary>'+setups()+'</details>':'';
    const retry='<button id="histRetry" class="sw-link" '+(s.loading?'disabled':'')+'>'+(s.loading?'Checking…':'Refresh')+'</button>';
    if(!r){
      host.innerHTML='<div class="sw-call" role="status">'+(s.loading?'Loading historical results…':'Historical report unavailable. Try again after the next update.')+' '+retry+'</div>'+local;
      return;
    }
    const w=r.windows[s.window],bucket=w.results[s.hold],values=bucket.conditions[s.state];
    const select=(id,options,value)=>'<select id="'+id+'">'+Object.entries(options).map(([k,v])=>
      '<option value="'+k+'" '+(k===value?'selected':'')+'>'+v+'</option>').join('')+'</select>';
    function summary(keys,name){
      return table([name,'Avg net','Win rate','vs Nifty 500','Signals','Avg loss','Max drawdown'],keys.map(k=>{
        const v=values[k];
        const title=radarLabels[k]?.[0]||k;
        return [title+(v.n&&v.days<30?' *':''),signed(v.mean,'%',2),finite(v.win)?fmt(v.win,1)+'%':'—',
          signed(v.edge,' pp',2),fmt(v.n,0),signed(v.loss,'%',2),finite(v.dd)?fmt(v.dd,2)+'%':'—'];
      }));
    }
    const stale=r.retained||s.error||r.end<Swing.expected();
    const all=lists.concat(scans);
    const coverage=table(['List','Signal days','Waiting','Missing','Matched','Nifty 500'],all.map(k=>{
      const v=values[k];
      return [radarLabels[k]?.[0]||k,v.days,v.pending,v.missing,v.matched+' / '+v.n,signed(v.benchmark,'%',2)];
    }));
    host.innerHTML=`<section class="histReport">
      <div class="sw-row sw-between"><strong>How did the signals perform?</strong>${retry}</div>
      ${stale?'<p class="sw-call" role="status">Showing the last available study through '+esc(r.end)+'.</p>':''}
      <div class="histFilters"><label>Lookback${select('histWindow',periods,s.window)}</label>
        <label>Signal-day breadth${select('histBreadth',Object.fromEntries(climates.map(c=>[c,c==='All'?'All conditions':c])),s.state)}</label>
        <div><small>Sessions held</small><div class="sw-row">${[5,10,20,40].map(h=>'<button data-hist-hold="'+h+'" aria-pressed="'+(s.hold===h)+'" class="'+(s.hold===h?'sw-active':'')+'">'+h+'D</button>').join('')}</div></div>
      </div>
      <p>${w.from} to ${r.end} · ${w.sessions} trading sessions · Signals through <b>${bucket.through}</b> have reached the ${s.hold}th close.</p>
      <div class="histSummary">${summary(lists,'Overview')}</div>
      <p>Each signal buys at the next open and sells at close ${s.hold}. Returns include 0.40% round-trip costs. Avoid shows what buying a flagged stock would have returned.</p>
      <div class="histSummary">${summary(scans,'Setup')}</div>
      <p>* Fewer than 30 completed signal days. Repeated signals can overlap. A dash means the measure is unavailable.</p>
      <details><summary>Coverage, pending signals and Nifty 500</summary>${coverage}
        <p>Waiting counts signals without ${s.hold} later sessions. Missing counts broken price histories or zero volume. Both are excluded. Nifty 500 uses the same entry opens and exit closes. The difference in percentage points uses only matched signals.</p>
        <p>Across the full year, ${r.inputs} daily files supplied ${r.windows['365d'].sessions} signal dates after warm-up. At least ${fmt(r.minRanked,0)} stocks were ranked per day. The 21-session rank change needed by Early leaders was available on ${r.deltaDays} days. Nifty 500 covered ${r.bench} dates.</p></details>
      <details><summary>Rules and limitations</summary>
        <p>Overview uses the default Swing rules and the previous session’s top ten for tracking. Personal filters and watchlists stay on your device. The six setup lists use their own ranking rules.</p>
        <p>Average net and win rate weight completed signals equally. Average loss includes losing signals only. Drawdown measures the largest peak-to-trough decline at daily closes. Each list starts with ${s.hold} equal cash balances, rotating one each day and splitting it equally across picks. Missing allocations stay in cash.</p>
        <p>NSE equity reports via EkDost and exchange archives. Unadjusted prices, no dividends, stops or extra slippage. History restarts after gaps or corporate action breaks. Excluding interrupted trades can bias results. Simulated returns can differ from actual fills.</p>
      </details></section>${local}`;
  }
