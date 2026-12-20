  let screenKey='ready',resultsMode=false,fetching=null;
  const radarLabels={
    ready:['Pre-breakout','RS 80+ within 3% below the pivot, above a stacked 50/200 SMA and within 15% of the yearly high. The ten-day range is ≤6% or three contracting ranges end at ≤8%.'],
    early:['Early leaders','RS 70+ with a gain of at least five ranks over 21 sessions. Price is within 10% below the pivot. Largest rank gains first.'],
    quiet:['Quiet accumulation','RS 70+ below the pivot. Price changed ≤3% in either direction over 15 sessions in an 8% range. OBV is at its window high with net rising-day volume ≥20% of turnover in shares. Volume alone cannot identify institutional buyers.'],
    vcp:['VCP','RS 80+ below the pivot. Three shrinking ten-session ranges ending at ≤8%, with five-day volume ≤65% of the previous 50. Above SMA 50 above SMA 200 and within 15% of the yearly high.'],
    pull:['First pullback','RS 80+. First test and recovery of SMA 20 or 50 after a 63-session high in the last 20 sessions and a rise ≥15% from the preceding 42-session low.'],
    volume:['Volume breaks','RS 80+. First close through the pivot with at least 1.5× the previous 20 sessions’ average volume.'],
    earnings:['Earnings','RS 70+ and faster positive year-over-year sales growth than last quarter, with positive profit growth. Only refreshed, comparable quarters filed by the price date qualify.'],
    sectors:['Sector leaders','One RS 80+ leader per industry. At least three members, positive 21-day median performance ahead of the universe and at least 50% above SMA 50. Strongest groups first.'],
    recent:['New listings','50–126 bars since a matching NSE listing date, within 10% of the listing high, below the pivot and a ten-day range ≤8%. Includes relistings. A short chart alone cannot establish an IPO.']
  };
  function refreshEarnings(){
    if(mode!=='actual'||fetching||!current())return;
    const work=window.filingDesk?.scan();
    if(!work)return;
    fetching=work;
    const done=()=>{fetching=null;if(app.open&&tab==='daily'&&screenKey==='earnings')render()};
    work.then(done,done);
  }
  setInterval(()=>{if(!document.hidden&&app.open&&tab==='daily'&&screenKey==='earnings'&&!resultsMode)render()},300000);
  function liveRows(r,k){
    if(k==='earnings'){
      if(mode==='demo')return [[], 'Earnings need actual prices and exchange filings.'];
      refreshEarnings();
      let covered=0;const rows=[],engine=window.quarterlyEngine;
      for(const item of r.now){
        const rec=engine?.records.get(item.s);
        if(!rec?.automatic||rec.saved||!rec.checked||rec.filed>session||rec.checked<session)continue;
        const v=engine.stats(rec);
        if(!v||v.stale||!finite(v.previousSales)||!finite(v.pat)||v.row.derived||v.prev?.derived||v.old?.derived||
          rec.rows.find(b=>b.end===engine.shift(v.row.end,-15))?.derived)continue;
        covered++;
        if(v.accelerating&&v.pat>0)rows.push({...item,sales:v.sales,prior:v.previousSales,profit:v.pat,filed:rec.filed});
      }
      return [rows.slice(0,10),(fetching?'Updating NSE filings… Partial list. ':'')+covered+' of '+r.now.length+' technical candidates have comparable, refreshed filings. Archived values are excluded.'];
    }
    if(k==='recent'){
      const dates=window.autoResearch?.listings;
      if(!dates||mode==='demo')return [[], 'NSE listing dates unavailable. Unverified short histories are excluded.'];
      return [r.fresh.filter(x=>dates[x.s]===x.start).slice(0,10),'Listing dates from the NSE equity list. No long-term RS requirement.'];
    }
    const leaders=new Map();
    for(const x of r.now)if(x.rs>=80&&x.group&&!leaders.has(x.group))leaders.set(x.group,x);
    return [model.rotation.filter(g=>g.n>=3&&g.month>0&&g.excess>0&&g.breadth>=50&&leaders.has(g.name))
      .slice(0,10).map(g=>({...leaders.get(g.name),sectorReturn:g.month})),model.mapped+' liquid names mapped to groups.'];
  }
  function signalsList(rows,k){
    if(!rows.length)return '<div class="sw-empty">No qualifying stocks in this list. The filters stay fixed.</div>';
    function evidence(x){
      switch(k){
        case 'early':return 'RS change '+signed(x.delta,' ranks',0);
        case 'quiet':return 'Net volume '+signed(x.flow);
        case 'vcp':return '5D volume '+fmt(x.dry,0)+'% of normal';
        case 'pull':return 'First SMA '+x.test+' test';
        case 'volume':return 'Volume '+fmt(x.rv,2)+'×';
        case 'sectors':return 'Group 21D '+signed(x.sectorReturn);
        case 'earnings':return 'Sales YoY '+signed(x.prior)+' → '+signed(x.sales)+' · PAT '+signed(x.profit)+' · Filed '+esc(x.filed);
        case 'recent':return 'Listed '+esc(x.start)+' · '+x.bars+' bars';
        default:return '10D range '+fmt(x.w,1)+'%';
      }
    }
    return '<div class="dailyList">'+rows.map(x=>`<button data-inspect="${esc(x.s)}" class="dailyPick">
      <span><strong>${esc(x.s)}</strong> ${x.rs==null?'':`<small>RS ${x.rs}</small>`}<small>${esc(x.group||'')}${x.verified?'':' · Type unverified'}</small></span>
      <span>${evidence(x)}</span><span><b>₹${fmt(x.c,2)}</b><small>Pivot ₹${fmt(x.pivot,2)} · ${signed(x.gap)}</small></span></button>`).join('')+'</div>';
  }
  function resultsView(r){
    const selected=r.panel[screenKey];
    const percent=x=>finite(x)?fmt(x,1)+'%':'—';
    const quality=v=>v.n===0?'No outcomes':v.n<30||v.days<20?'Small sample':'Overlapping observations';
    const failed=v=>v.crosses?percent(100*v.failed/v.crosses)+' · '+v.failed+'/'+v.crosses:'—';
    const factor=v=>finite(v.pf)?fmt(v.pf,2):v.up>0?'No losses':'—';
    const columns=(k,v)=>[k,v.n+' / '+v.days,percent(v.win),signed(v.mean,'%',2),factor(v),signed(v.total,'%',2),percent(v.dd),failed(v)];
    const detail=selected||r.panel.ready,a=detail.earlier,b=detail.later;
    return `<div class="sw-row sw-between"><h3>Later test · ${esc(r.split||'—')} to ${esc(r.end||'—')}</h3><em>After ${fmt(r.fee,2)}% assumed costs</em></div>
      ${table(['Setup','Signals / days','Win','Mean net','Profit factor','Portfolio','Max drawdown','Breaks failed'],
        Object.entries(r.panel).map(([k,v])=>columns(`<button data-radar="${k}" class="sw-link ${detail===v?'sw-active':''}">${radarLabels[k][0]}</button>`,v.later)))}
      ${!selected?'<p>Only price-based setups have point-in-time inputs. New listings, industry groups and current earnings are excluded. Showing pre-breakout details.</p>':''}
      <h3>${radarLabels[selected?screenKey:'ready'][0]} · ${quality(b)}</h3>
      ${table(['Period','Signals / days','Win','Mean net','Profit factor','Portfolio','Max drawdown','Breaks failed'],[columns('Earlier',a),columns('Later',b)])}
      <p>Earlier period begins ${esc(r.start||'—')}. Only complete ten-session outcomes within each period count. Missing windows · ${a.gaps} earlier, ${b.gaps} later.</p>
      ${b.n?`<div class="sw-call">Later entries opened ${signed(b.gap/b.n)} vs signal close on average. Exits captured ${b.peakN?percent(b.captured/b.peakN):'—'} of upside on ${b.peakN} trades with a high above entry.</div>
      ${table(['Signal-day breadth','Signals','Win','Mean net'],Object.entries(b.by).map(([label,v])=>[esc(label),v.n,percent(100*v.wins/v.n),signed(v.sum/v.n,'%',2)]))}`:'<p>Insufficient later observations for a breakdown.</p>'}
      <p><a href="https://github.com/breakoutcharts18-source/terminal/blob/main/validation/AUDIT.md" target="_blank" rel="noopener noreferrer">Independent NSE archive check · 17 Dec 2026 ↗</a></p>
      <details><summary>How the test works</summary>
      <p>Up to 126 sessions, split chronologically 2:1. Every day uses the same ranked, capped screen and that day’s breadth. Buy at the next open and exit at close ten. No stops. Deduct 0.30% round-trip charges and 0.05% slippage per side, measured on entry value. Actual costs vary.</p>
      <p>Mean net is expectancy per signal. Profit factor divides total net gains by absolute net losses. Each setup starts each period with ten equal cash balances. One invests per day, equally split across that list for ten sessions. Balances compound separately. Drawdown uses daily closing equity including open positions. Missing windows stay in cash. No replacement picks.</p>
      <p>A failed break means a close below the fixed pivot within five sessions of the first cross between signal day and day five. Exit capture divides positive gross gain by the largest intratrade gain, floored at zero. Breadth uses that day’s liquid universe.</p>
      <p>Repeated signals and holdings overlap. Missing names, corporate actions and limited history can skew results. The later period rolls forward on each update. These simulations do not measure your own account.</p></details>`;
  }
  function dailyView(){
    const r=model.radar;
    if(!r)return '<p>Waiting for a price study.</p>';
    const live=current()&&session===r.end;
    const item=r.panel[screenKey],labels=radarLabels[screenKey];
    const failures=model.breaks.filter(x=>x.failed===session).length;
    return `<div class="dailyHead"><div class="sw-row">
      <button data-proof="today" aria-pressed="${!resultsMode}" class="${resultsMode?'':'sw-active'}">Shortlists</button>
      <button data-proof="history" aria-pressed="${resultsMode}" class="${resultsMode?'sw-active':''}">Historical results</button></div>
      ${live?`<button class="sw-link" data-result="Failed" data-work="breaks">${failures} failed today →</button>`:''}</div>
      ${resultsMode?resultsView(r):!live?'<p class="sw-call">Daily lists paused. Sync the latest session. Historical results remain available.</p>':(()=>{
        const [rows,info]=item?[item.rows,'']:liveRows(r,screenKey);
        const evidence=liveChecks();
        return `<div class="dailyChoices">${Object.keys(radarLabels).map(k=>`<button data-radar="${k}" class="${k===screenKey?'sw-active':''}${evidence?.[k]?.highlight?' edgeGood':''}" aria-pressed="${k===screenKey}"><span>${radarLabels[k][0]}${evidence?.[k]?.highlight?'<small>Favourable history</small>':''}</span> <b>${r.panel[k]?.rows.length??'›'}</b></button>`).join('')}</div>
          <div class="sw-row sw-between"><h3>${labels[0]} · ${rows.length} of up to ${r.caps[screenKey]||10}</h3><em>${r.ranked} RS histories</em></div>
          ${item?edgeStrip(screenKey):''}
          <p>${labels[1]}</p>${info?`<p role="status">${esc(info)}</p>`:''}
          ${signalsList(rows,screenKey)}
          <details><summary>Selection rules</summary>
          <p>Close ≥ ₹30, above SMA 50, average 20-day turnover ≥ ₹2 crore. Exclude same-day failed breaks, closes more than 5% above the prior 20-day high and flagged histories. RS ranks the 63 / 126 / 252-session returns at weights of 50 / 30 / 20%. Rank changes use matched stocks 21 sessions apart. At least 30 histories are required, or two in demo.</p>
          <p>Lists rank by RS then proximity to pivot, except early leaders by rank gain, accumulation by volume imbalance, volume breaks by relative volume and sectors by group performance. Stocks can qualify for several lists. Tap a stock to open its chart.</p></details>`;
      })()}`;
  }
