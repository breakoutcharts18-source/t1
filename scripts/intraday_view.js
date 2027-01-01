(function () {
  'use strict';
  const BC=window.BC, E=window.T1Intraday, esc=BC.esc;
  const url='https://raw.githubusercontent.com/breakoutcharts18-source/t1/intraday-data/intraday.json';
  const names={bull:'R1 breakout',bear:'S1 breakdown',wave:'R1 waves'};
  const format=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const num=n=>Number.isFinite(n)?format.format(n):'—';
  const time=t=>Number.isInteger(t)?E.hhmm(t):'—';
  const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
  const status=(d,b,w)=>b?E.status(d,b.t,w,Date.now()):'Waiting';
  const ui={mode:'bull',scope:'session',query:'',watch:false,expanded:'',limit:50};
  let data=null, book=null, host, busy=false, error='', lastCheck=0, timer, list=[];
  const active=()=>host?.isConnected && !host.hidden && document.body.dataset.hub==='intraday';
  const get=async path=>{
    const res=await fetch(path,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(14000)});
    if(!res.ok) throw Error('Feed unavailable');
    return res.json();
  };
  function validLevels(r) {
    return r && ['h','l','c','r1','s1','h4','l4','weekH4','daySum','weekSum'].every(k=>Number.isFinite(r[k]))
      && r.l>0 && r.l<=r.c && r.c<=r.h;
  }
  function validate(d) {
    const now=Date.now();
    if(d?.schema!==E.SCHEMA || !/^\d{4}-\d\d-\d\d$/.test(d.date) || !Number.isFinite(E.midnight(d.date))
      || d.date>E.session(now) || !(d.previous<d.date) || !Number.isFinite(Date.parse(d.fetchedAt))
      || Date.parse(d.fetchedAt)>now+60000 || !d.rows || !d.levels || !Number.isInteger(d.universe)
      || !Object.keys(d.levels).length || Object.keys(d.levels).length>d.universe) throw Error('Bad report');
    for(const [s,r] of Object.entries(d.levels)) {
      if(!E.validSymbol(s) || !validLevels(r)) throw Error('Invalid reference');
    }
    for(const [s,v] of Object.entries(d.rows)) {
      if(!Object.hasOwn(d.levels,s) || !(Number.isFinite(v?.open)&&v.open>0)) throw Error('Invalid stock');
      for(const key of ['five','three','bull','bear','wave']) {
        const b=v[key], w=key==='wave'||key==='three'?3:5;
        if(!b) continue;
        if(!Number.isFinite(b.c)||b.c<=0||E.status(d.date,b.t,w,Date.parse(d.fetchedAt))==='Invalid')
          throw Error('Invalid candle');
        if(Object.hasOwn(names,key) && (!(b.t<=v[w===5?'five':'three']?.t) ||
            !E.checks(key,d.levels[s],v.open,b).every(([,ok])=>ok))) throw Error('Unconfirmed result');
      }
    }
    return d;
  }
  async function refresh() {
    if(busy || !active()) return;
    busy=true;
    const btn=host.querySelector('#idRefresh');
    if(btn){btn.disabled=true;btn.textContent='Checking…';}
    try {
      const next=validate(await get(url));
      if(data && Date.parse(next.fetchedAt)<Date.parse(data.fetchedAt)) throw Error('Old report');
      data=next; error='';
    } catch {
      error=data?'Refresh failed. Showing the last validated report.':'The intraday report is unavailable.';
    }
    if(!data) {
      try {
        const ref=await get('./eod/intraday-levels.json');
        if(ref?.schema==='t1-intraday-levels-v1' && ref.sessions) book=ref.sessions;
      } catch { /* Never interpret a missing reference table as an empty scan. */ }
    }
    busy=false; lastCheck=Date.now();
    if(active()) paint();
  }
  function rules(mode) {
    const open='2 × ((previous high + previous low + 2 × today’s open) / 4) − previous low';
    if(mode==='wave') return `<p>The previous 3m close must be at or below monthly R1 and the next close above it. R1 must exceed the previous high <b>or</b> previous close. A close qualifies from 09:30 to 10:45 or 12:45 to 14:45 IST, including the endpoints.</p>
      <p>Daily Camarilla R4 (H4) is a reference. Supertrend uses 13 × 2.7 and 15 × 3 on completed 3m candles. Only an uptrend line below the close appears as a possible trailing level.</p>`;
    return `<p>${mode==='bull'?'The previous daily close must be at or below monthly R1. The running close must exceed R1, daily H4 and weekly H4. The 5m close must reach or exceed daily H4 and the open level. H4 = prior close + 0.55 × (high − low), using each completed period.':
      'The previous daily close must be at or above monthly S1. The running close must be below S1 and both sum levels. The 5m close must be at or below daily L4 and the open level. L4 = previous close − 0.55 × (high − low). Each sum level uses prior close + 0.55 × (high + low) for that day or week.'}</p>
      <p>Open level = ${open}. The running daily close is sampled at each completed 5m close. Both RSI filters are off.</p>`;
  }
  function explain(r,v,b) {
    const mode=ui.mode, wave=mode==='wave', bear=mode==='bear';
    const levels=[
      ['Previous close',r.c],['Previous high',r.h],['Previous low',r.l],
      [bear?'Monthly S1':'Monthly R1',bear?r.s1:r.r1],[bear?'Daily L4':'Daily H4',bear?r.l4:r.h4],
      ...(wave?[['Prior 3m close',b?.prev]]:[['Open level',v?E.openLevel(r,v.open):null]]),
      ...(bear?[['Daily sum',r.daySum],['Weekly sum',r.weekSum]]:wave?[]:[['Weekly H4',r.weekH4]]),
      ['Session open',v?.open]
    ];
    const trend=x=>!x?'Warming up':x.up && x.value<b.c?'₹'+num(x.value):'No long level';
    return `<div class="id-trace">
      <div class="id-facts">${v?.source?'<div>Source<strong>'+esc(v.source)+'</strong></div>':''}${levels.map(([k,val])=>`<div>${k}<strong>${num(val)}</strong></div>`).join('')}</div>
      ${b?`<div class="id-tests">${E.checks(mode,r,v.open,b).map(([label,ok])=>`<span class="${ok?'id-up':'id-down'}">${ok?'✓':'×'} ${esc(label)}</span>`).join('')}</div>`:''}
      ${wave&&b?`<div class="id-st">Supertrend at ${time(b.t)} IST <b>13 × 2.7 &nbsp; ${trend(b.st13)}</b><b>15 × 3 &nbsp; ${trend(b.st15)}</b></div>`:''}
      </div>`;
  }
  function paint() {
    if(!active()) return;
    const old=host.querySelector('#idFind'), focus=old && document.activeElement===old, pos=old?.selectionStart;
    const open=host.querySelector('#idRules')?.open || false;
    const today=E.session(Date.now()), mode=ui.mode, width=mode==='wave'?3:5, frame=width===3?'three':'five';
    const backup=!data && book?.[today];
    const ref=data?.levels||backup?.rows||{}, rows=data?.rows||{};
    const counts=key=>Object.values(rows).filter(v=>v[key]).length;
    const measured=Object.values(rows).filter(v=>v[frame]);
    const newest=Math.max(0,...measured.map(v=>v[frame].t));
    const coverage=measured.filter(v=>v[frame].t===newest).length;
    const state=newest?status(data.date,{t:newest},width):busy?'Checking':backup?'Levels only':'Waiting';
    const providers=[...new Set(measured.map(v=>v.source).filter(Boolean))].join(' / ');
    const stats=data?`${coverage} of ${data.universe} stocks at the latest ${width}m close`:
      backup?'EOD reference only · Futures eligibility unverified':'Waiting for completed candles';
    const label=data?day(data.date):backup?day(today):'NSE cash';
    const pick=data?.previous||backup?.previous;
    const tags=['bull','bear','wave'].map(key=>{
      const n=Object.values(rows).some(v=>v[key==='wave'?'three':'five'])?counts(key):'—';
      const line=key==='bull'?'M3 17 9 11l4 4 8-9m-7 0h7v7':key==='bear'?'M3 7l6 6 4-4 8 9m-7 0h7v-7':'M2 13h5l3-9 4 16 3-7h5';
      return `<button type="button" data-id-mode="${key}" aria-pressed="${mode===key}">
        <span class="id-icon"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${line}"/></svg></span>
        <span><small>${key==='wave'?'3':'5'} MIN</small><strong>${names[key]}</strong></span><b>${n}</b></button>`;
    }).join('');
    host.innerHTML=`<div class="bc-page id-page">
      <div class="bc-page-head">
        <div><div class="bc-eyebrow">NSE cash · Stocks with listed futures</div><h1>Intraday</h1></div>
        <div class="id-buttons"><button class="bc-btn" type="button" id="idRefresh" ${busy?'disabled':''}>${busy?'Checking…':'↻ Refresh'}</button></div>
      </div>
      <div class="id-status" role="status"><strong data-state="${state}">${state}</strong>
        <span><b>${label}${newest?' · '+time(newest)+' IST':''}</b> &nbsp; ${stats}</span>
        <span class="id-source">${data?esc((providers?providers+' · ':'')+'price feed · NSE futures-eligible universe'):'T1 · Delayed scans'}</span></div>
      ${error?`<div class="id-note">${error} ${backup?'Use the reference levels below while the feed reconnects.':''}</div>`:''}
      ${data && data.date<today?'<div class="id-note">This is a previous session. No current session has been received.</div>':
        data && !measured.length?'<div class="id-note">No usable '+width+'m candles yet. Open All stocks to review reference levels.</div>':
        data && coverage<data.universe?'<div class="id-note">Partial coverage. '+(data.universe-coverage)+(data.universe-coverage===1?' stock lacks':' stocks lack')+' a valid reference or the latest candle.</div>':''}
      <div class="id-modes" role="group" aria-label="Stocks matched during the session">${tags}</div>
      <div class="id-context"><span>Counts show unique stocks matched during the session.</span>
        ${mode==='wave'?'<b>09:30–10:45 &nbsp; / &nbsp; 12:45–14:45 IST</b>':'<span>09:15–15:30 IST · Completed bars</span>'}</div>
      <section class="id-board" aria-label="Screen results">
        <div class="id-tools">
          <div class="id-scopes" role="group" aria-label="Result filter">
            ${[['session','Session'],['latest','Latest bar'],['all','All stocks']].map(([k,name])=>`<button type="button" data-id-scope="${k}" aria-pressed="${k===(backup?'all':ui.scope)}" ${!data?'disabled':''}>${name}</button>`).join('')}
          </div>
          <div class="id-filters"><input type="search" id="idFind" placeholder="Find symbol" aria-label="Find symbol" value="${esc(ui.query)}">
          <button class="bc-btn" type="button" id="idStars" aria-pressed="${ui.watch}">★ Watchlist</button></div>
        </div>
        <div id="idResults"></div>
      </section>
      <details id="idRules" ${open?'open':''}><summary>Rules &amp; data for ${names[mode]}</summary>
        ${rules(mode)}
        <p>Monthly pivots use the last completed calendar month. Both sides of a cross use the same level. The previous week runs Monday to Sunday.${pick?` Previous session for these levels was ${day(pick)}.`:''}</p>
        <p>Groww, NSE Charting or Yahoo Finance 1m candles are grouped from 09:15 IST. A missing minute invalidates that bar. T1 checks for new reports each minute while this tab is visible during market hours. Scheduled reports can arrive late. Session keeps the first and most recent match per symbol. Latest bar only includes matches at the newest reported close for this interval.</p>
        <p>${data?`${Object.keys(ref).length} of ${data.universe} stocks have complete EOD references. ${measured.length} have usable ${width}m data. `:''}This screen uses cash prices, with stock futures eligibility from the Upstox NSE instrument list. No orders are placed.</p>
      </details>
      <div class="id-foot">Delayed research data · Check candle times before using a result.</div>
    </div>`;
    results();
    const find=host.querySelector('#idFind');
    find.oninput=()=>{ui.query=find.value;ui.limit=50;results();};
    if(focus){find.focus({preventScroll:true});find.setSelectionRange(pos,pos);}
    host.querySelector('.id-page').onclick=event=>{
      const el=event.target.closest('button');
      if(!el) return;
      const a=el.dataset;
      if(el.id==='idRefresh') return refresh();
      if(el.id==='idStars') ui.watch=!ui.watch;
      else if(a.idMode) ui.mode=a.idMode;
      else if(a.idScope) ui.scope=a.idScope;
      else if(a.idDetails){
        ui.expanded=ui.expanded===a.idDetails?'':a.idDetails;results();
        host.querySelector(`[data-id-details="${a.idDetails}"]`)?.focus({preventScroll:true});return;
      } else if(a.idChart){
        BC.openStock(a.idChart,{list:list.map(x=>x.s),originRoute:'intraday',originTitle:'Intraday',label:'Intraday · '+names[ui.mode],targetRoute:'scan',forceChart:true});return;
      } else if(el.id==='idMore'){ui.limit+=50;results();return;}
      else return;
      ui.expanded='';ui.limit=50;paint();
    };

    function results() {
      const all=ui.scope==='all'||backup, watch=BC.getWatchlist(), query=ui.query.trim().toUpperCase();
      list=Object.entries(ref).filter(([s,r])=>E.validSymbol(s)&&validLevels(r)&&s.includes(query)&&(!ui.watch||watch.has(s)))
        .map(([s,r])=>({s,r,v:rows[s],b:all?rows[s]?.[frame]:rows[s]?.[mode]}))
        .filter(x=>all || (x.b && (ui.scope==='session'||x.b.t===newest)))
        .sort((x,y)=>(y.b?.t||0)-(x.b?.t||0)||x.s.localeCompare(y.s));
      const header=['Stock',all?'Bar close':'First / last',`${width}m close`,mode==='bear'?'Monthly S1':'Monthly R1',mode==='bear'?'Daily L4':'Daily H4',mode==='wave'?'Window':'Open level','Status'];
      let body=list.slice(0,ui.limit).map(({s,r,v,b})=>{
        const hit=v?.[mode], matched=!!(hit && hit.t===b?.t);
        const mark=!b?'No bar':matched?(b.t<newest?'Earlier':status(data.date,b,width)):(b.t<newest?'Older bar':'No match');
        const values=[!b?'—':all?time(b.t):`${time(b.first)} / ${time(b.t)}`,num(b?.c),
          num(mode==='bear'?r.s1:r.r1),num(mode==='bear'?r.l4:r.h4),
          mode==='wave'?(b&&E.wave(b.t)?'Wave '+E.wave(b.t):'—'):num(v?E.openLevel(r,v.open):null),mark];
        const expanded=ui.expanded===s;
        return `<div class="id-item"><button type="button" class="id-row" data-id-details="${esc(s)}" aria-expanded="${expanded}">
          <strong>${esc(s)} <small>${expanded?'−':'+'}</small></strong>
          ${values.map((value,i)=>`<span class="${i===5?'id-mark':''}"><small>${header[i+1]}</small>${value}</span>`).join('')}</button>
          ${expanded?`<div class="id-detail">${explain(r,v,b)}
          <button type="button" class="bc-btn sm" data-id-chart="${esc(s)}">Open daily chart →</button></div>`:''}</div>`;
      }).join('');
      const msg=busy&&!data?'Checking the intraday feed…':!data&&!backup?'No verified intraday report yet':
        !newest&&data&&!all?'Waiting for completed bars':query||ui.watch?'No stocks match this filter':
        ui.scope==='latest'?'No matches at this bar close':'No matches in the covered session';
      host.querySelector('#idResults').innerHTML=body?`
        <div class="id-row id-head">${header.map(h=>`<span>${h}</span>`).join('')}</div>
        ${body}<div class="id-bottom">${Math.min(ui.limit,list.length)} of ${list.length} stocks · Times in IST
          ${list.length>ui.limit?'<button type="button" id="idMore" class="bc-btn sm">Show more</button>':''}</div>`:
        `<div class="id-empty"><strong>${msg}</strong>
          ${data&&!all?'<button type="button" class="bc-btn" data-id-scope="all">Inspect all stocks</button>':!data&&!backup?'<span>Only completed minute candles can confirm a match. You can review the rules below.</span>':''}</div>`;
    }
  }
  function tick() {
    if(!active()){clearInterval(timer);timer=null;return;}
    if(document.hidden) return;
    const now=Date.now(), t=(now-E.midnight(E.session(now)))/E.MIN;
    if(now-lastCheck>=60000 && t>=E.OPEN && t<=E.CLOSE+30) refresh();
    else if(!busy && !host.querySelector(':focus')) paint();
  }
  function render(view) {
    host=view;
    if(!timer) timer=setInterval(tick,30000);
    if(!busy && Date.now()-lastCheck>=60000) refresh();
    paint();
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && active()) tick();});
  BC.register('intraday',{render});
})();
