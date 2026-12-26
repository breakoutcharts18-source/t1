/* Smart Money Structure — daily OHLCV research layer for Breakout Charts Terminal.
 * Uses the Terminal's existing local price history only. No synthetic intraday feed.
 * Concepts are rule-based heuristics, not evidence of institutional orders.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('en-IN', {minimumFractionDigits:d, maximumFractionDigits:d}) : '—';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = {analyze, completed};
    return;
  }
  if ($('smcPanel')) return;
  const style = document.createElement('style');
  style.textContent = `
  #smcPanel{flex:none;overflow-wrap:anywhere;color:var(--ink)}
  #smcPanel .smcGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:8px;margin:10px 0}
  #smcPanel .smcStat,#smcPanel .smcCard{border:1px solid var(--line);border-radius:8px;padding:9px;background:var(--panel,transparent);min-width:0}
  #smcPanel .smcLabel{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
  #smcPanel .smcValue{font-size:14px;font-weight:650;margin-top:4px;overflow-wrap:anywhere}
  #smcPanel .smcList{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  #smcPanel .smcCard b{font-size:12px}#smcPanel .smcCard p{font-size:11px;color:var(--muted);margin:5px 0 0;line-height:1.45}
  #smcPanel .smcTag{display:inline-block;border-radius:4px;padding:2px 6px;font-size:10px;font-weight:650;background:var(--bg);margin-right:5px}
  #smcPanel .smcBull{color:var(--green)}#smcPanel .smcBear{color:var(--red)}#smcPanel .smcWarn{color:var(--amber,#b87922)}
  #smcPanel .smcEmpty{padding:12px;border:1px dashed var(--line);border-radius:8px;color:var(--muted);font-size:12px}
  #smcPanel .smcHead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  #smcPanel .smcHead button{font-size:11px}
  @media(max-width:760px){#smcPanel .smcGrid{grid-template-columns:repeat(2,minmax(0,1fr))}#smcPanel .smcList{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);
  const host = document.createElement('section');
  host.id = 'smcPanel'; host.className = 'section';
  host.innerHTML = `<div class="smcHead"><h3>Smart Money Structure <span class="muted" style="font-weight:400">/ daily</span></h3><button type="button" id="smcRefresh">↻ Recalculate</button></div><div id="smcFresh" class="muted" style="font-size:11px;margin:5px 0 8px">Waiting for selected symbol…</div><div id="smcBody"><div class="smcEmpty">Select a stock with imported price history to calculate structure.</div></div><p class="muted" style="font-size:10px;margin-top:10px">Rule-based price-action heuristics using daily EOD OHLCV. BOS/CHoCH, order blocks, fair-value gaps and liquidity sweeps are educational labels, not verified institutional activity. BOS means break of structure. CHoCH means change of character. FVG means fair-value gap. Daily observations only.</p>`;
  const chartSection = document.querySelector('.center #quarterSection') || document.querySelector('.center .section');
  if (!chartSection) return;
  chartSection.after(host);

  function analyze(rows) {
    const bars = Array.isArray(rows) ? rows.slice(-260) : [];
    if (bars.length < 35) return {error:'At least 35 completed daily bars are required.'};
    for (const [i,r] of bars.entries()) {
      if (!Array.isArray(r) || r.length < 5 || typeof r[0] !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) || !Number.isFinite(Date.parse(r[0])) ||
          new Date(r[0]).toISOString().slice(0,10)!==r[0] || (i && r[0]<=bars[i-1][0]) ||
          !r.slice(1,5).every(v=>Number.isFinite(v)&&v>0) ||
          r[2]<Math.max(r[1],r[4]) || r[3]>Math.min(r[1],r[4]))
        return {error:'Analysis paused. Check prices, duplicate dates and daily bar order.'};
    }
    const swings = [];
    // A pivot is confirmed only after two bars have printed on its right.
    for (let i=2;i<bars.length-2;i++) {
      const h=bars[i][2], l=bars[i][3];
      if (h>bars[i-1][2] && h>bars[i-2][2] && h>=bars[i+1][2] && h>=bars[i+2][2]) swings.push({i,type:'H',price:h,date:bars[i][0],confirmed:bars[i+2][0]});
      if (l<bars[i-1][3] && l<bars[i-2][3] && l<=bars[i+1][3] && l<=bars[i+2][3]) swings.push({i,type:'L',price:l,date:bars[i][0],confirmed:bars[i+2][0]});
    }
    const highs=swings.filter(x=>x.type==='H'), lows=swings.filter(x=>x.type==='L');
    const last=bars[bars.length-1], prev=bars[bars.length-2];
    const recentHigh=highs.filter(x=>x.i<bars.length-1).slice(-1)[0];
    const recentLow=lows.filter(x=>x.i<bars.length-1).slice(-1)[0];
    let bias='Neutral', event='No confirmed structure break';
    if (recentHigh && recentLow) {
      const priorHigh=highs.filter(x=>x.i<recentHigh.i).slice(-1)[0];
      const priorLow=lows.filter(x=>x.i<recentLow.i).slice(-1)[0];
      if (priorHigh && priorLow) {
        if (recentHigh.price>priorHigh.price && recentLow.price>priorLow.price) bias='Bullish structure';
        if (recentHigh.price<priorHigh.price && recentLow.price<priorLow.price) bias='Bearish structure';
      }
    }
    const brokenHigh=recentHigh && last[4]>recentHigh.price && prev[4]<=recentHigh.price;
    const brokenLow=recentLow && last[4]<recentLow.price && prev[4]>=recentLow.price;
    if (brokenHigh) event=(bias==='Bearish structure'?'Bullish CHoCH':'Bullish BOS')+' · '+fmt(recentHigh.price);
    if (brokenLow) event=(bias==='Bullish structure'?'Bearish CHoCH':'Bearish BOS')+' · '+fmt(recentLow.price);

    const fvg=[];
    for(let i=Math.max(2,bars.length-45);i<bars.length;i++){
      const a=bars[i-2],c=bars[i];
      if(c[3]>a[2]) fvg.push({side:'Bullish',low:a[2],high:c[3],date:bars[i][0],i});
      if(c[2]<a[3]) fvg.push({side:'Bearish',low:c[2],high:a[3],date:bars[i][0],i});
    }
    const openBlocks=[];
    const breakIndex=brokenHigh?recentHigh?.i:brokenLow?recentLow?.i:null;
    if (Number.isInteger(breakIndex)) {
      const bullish=!!brokenHigh;
      for(let i=breakIndex+1;i<bars.length-1;i++){
        const b=bars[i], opposing=bullish?b[4]<b[1]:b[4]>b[1];
        if(opposing){openBlocks.push({side:bullish?'Demand':'Supply',low:b[3],high:b[2],date:b[0]});break;}
      }
    }
    const eq=[];
    for(const type of ['H','L']){
      const points=swings.filter(x=>x.type===type && x.i>=bars.length-70);
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],tol=Math.max(a.price*.0015,.01);
        if(Math.abs(a.price-b.price)<=tol) eq.push({type:type==='H'?'Equal highs':'Equal lows',price:(a.price+b.price)/2,date:b.date,i:b.i,edge:type==='H'?Math.max(a.price,b.price):Math.min(a.price,b.price)});
      }
    }
    eq.sort((a,b)=>a.i-b.i);
    const sweeps=[];
    for(const level of eq.slice(-8)){
      if(level.i+2>=bars.length-1) continue;
      if(level.type==='Equal highs' && last[2]>level.edge && last[4]<level.price) sweeps.push({...level,side:'Buy-side liquidity sweep'});
      if(level.type==='Equal lows' && last[3]<level.edge && last[4]>level.price) sweeps.push({...level,side:'Sell-side liquidity sweep'});
    }
    const allEvents=[];
    let runBias='Neutral', lastSwingH=null, lastSwingL=null, prevSwingH=null, prevSwingL=null, swPtr=0;
    for(let i=1;i<bars.length;i++){
      while(swPtr<swings.length && swings[swPtr].i+2<=i){
        const sw=swings[swPtr++];
        if(sw.type==='H'){prevSwingH=lastSwingH;lastSwingH=sw;}
        else{prevSwingL=lastSwingL;lastSwingL=sw;}
        if(lastSwingH&&prevSwingH&&lastSwingL&&prevSwingL){
          if(lastSwingH.price>prevSwingH.price&&lastSwingL.price>prevSwingL.price)runBias='Bullish structure';
          else if(lastSwingH.price<prevSwingH.price&&lastSwingL.price<prevSwingL.price)runBias='Bearish structure';
        }
      }
      if(lastSwingH && bars[i][4]>lastSwingH.price && bars[i-1][4]<=lastSwingH.price){
        allEvents.push({side:'Bullish',kind:runBias==='Bearish structure'?'CHoCH':'BOS',price:lastSwingH.price,fromI:lastSwingH.i,toI:i,date:bars[i][0]});
      }
      if(lastSwingL && bars[i][4]<lastSwingL.price && bars[i-1][4]>=lastSwingL.price){
        allEvents.push({side:'Bearish',kind:runBias==='Bullish structure'?'CHoCH':'BOS',price:lastSwingL.price,fromI:lastSwingL.i,toI:i,date:bars[i][0]});
      }
    }
    const allBlocks=[];
    for(const ev of allEvents.slice(-6)){
      const bull=ev.side==='Bullish';
      for(let k=ev.toI-1;k>=Math.max(0,ev.fromI);k--){
        const b=bars[k], opp=bull?b[4]<b[1]:b[4]>b[1];
        if(opp){allBlocks.push({side:bull?'Demand':'Supply',low:b[3],high:b[2],date:b[0],i:k});break;}
      }
    }
    const activeFvg=fvg.filter(z=>bars.slice(z.i+1).every(bar=>z.side==='Bullish'?bar[3]>z.low:bar[2]<z.high)).slice(-4).reverse();
    const activeEq=eq.slice(-4).reverse();
    const avgRange=bars.slice(-20).reduce((s,b)=>s+(b[2]-b[3]),0)/Math.min(20,bars.length);
    return {bars,last,bias,event,recentHigh,recentLow,swings,allEvents:allEvents.slice(-10),allBlocks:allBlocks.slice(-4),activeFvg,openBlocks,activeEq,sweeps,avgRange};
  }
  if (typeof window !== 'undefined') window.SmartMoney = {analyze, completed};
  // Match T1's conservative 16:00 IST cutoff for daily imports.
  function completed(rows, now=Date.now()){
    const ist=new Date(now+19800000);
    const today=ist.toISOString().slice(0,10);
    const tail=rows.at(-1)?.[0];
    if(tail>today)return {error:'Future-dated bar. Check the source date.'};
    const pending=tail===today&&ist.getUTCHours()<16;
    return {rows:pending?rows.slice(0,-1):rows,pending};
  }
  function render(){
    const body=$('smcBody'),fresh=$('smcFresh'); if(!body||typeof selected==='undefined')return;
    const symbol=String(selected||'');
    const series=typeof data!=='undefined' ? data[symbol] : null;
    if(!symbol||!series||!series.length){fresh.textContent='No selected price series';body.innerHTML='<div class="smcEmpty">Select a stock with local daily OHLCV history. Demo mode uses synthetic sample data and is labelled accordingly.</div>';return;}
    const real=typeof mode!=='undefined'&&mode==='actual';
    const meta=real&&typeof metadata!=='undefined'?metadata||{}:{};
    const metric=real&&typeof metrics!=='undefined'?metrics.find(x=>x.symbol===symbol):null;
    const source=real?(meta.source||'Local import')+(meta.yahooThrough?' + delayed updates':'')+' · EOD':'Synthetic demo';
    const ready=real?completed(series):{rows:series};
    const date=ready.rows?.at(-1)?.[0];
    const stale=real&&date&&typeof eodFreshness==='function'?eodFreshness(date):'';
    const flagged=metric?.unverifiedBridge||Object.hasOwn(meta.bridgeIssues||{},symbol);
    const a=flagged?{error:'History check required. Structure analysis paused.'}:ready.error?ready:analyze(ready.rows);
    const lag=real&&a.bars?.some((bar,i)=>i&&Date.parse(bar[0])-Date.parse(a.bars[i-1][0])>7*86400000);
    fresh.textContent=[symbol,source,date,a.bars&&a.bars.length+' bars',ready.pending&&'Provisional bar excluded until 16:00 IST',
      (stale||metric?.stale)&&'Historical only · '+(stale||'Older or flagged history'),lag&&'Gap over 7 days · verify continuity'].filter(Boolean).join(' · ');
    if(a.error){body.innerHTML='<div class="smcEmpty">'+esc(a.error)+'</div>';return;}
    const cards=[];
    cards.push(`<div class="smcCard"><span class="smcTag">STRUCTURE</span><b class="${a.bias.startsWith('Bull')?'smcBull':a.bias.startsWith('Bear')?'smcBear':''}">${esc(a.bias)}</b><p>${esc(a.event)}</p></div>`);
    cards.push(`<div class="smcCard"><span class="smcTag">LAST CLOSE</span><b>₹${fmt(a.last[4])}</b><p>Average 20-bar range: ₹${fmt(a.avgRange)}</p></div>`);
    if(a.recentHigh)cards.push(`<div class="smcCard"><span class="smcTag">SWING HIGH</span><b>₹${fmt(a.recentHigh.price)}</b><p>Pivot ${esc(a.recentHigh.date)} · confirmed ${esc(a.recentHigh.confirmed)}</p></div>`);
    if(a.recentLow)cards.push(`<div class="smcCard"><span class="smcTag">SWING LOW</span><b>₹${fmt(a.recentLow.price)}</b><p>Pivot ${esc(a.recentLow.date)} · confirmed ${esc(a.recentLow.confirmed)}</p></div>`);
    const items=[];
    for(const z of a.activeFvg)items.push(`<div class="smcCard"><b>${z.side==='Bullish'?'<span class="smcBull">Bullish FVG</span>':'<span class="smcBear">Bearish FVG</span>'}</b><p>₹${fmt(z.low)} – ₹${fmt(z.high)} · formed ${esc(z.date)}</p></div>`);
    for(const z of a.openBlocks)items.push(`<div class="smcCard"><b>${z.side==='Demand'?'<span class="smcBull">Demand block</span>':'<span class="smcBear">Supply block</span>'}</b><p>₹${fmt(z.low)} – ₹${fmt(z.high)} · ${esc(z.date)} · first opposing candle after the broken pivot.</p></div>`);
    for(const z of a.sweeps)items.push(`<div class="smcCard"><b class="smcWarn">${esc(z.side)}</b><p>Level ₹${fmt(z.price)} · ${esc(z.date)}</p></div>`);
    for(const z of a.activeEq)items.push(`<div class="smcCard"><b>${esc(z.type)}</b><p>Approx. ₹${fmt(z.price)} · latest pivot ${esc(z.date)}</p></div>`);
    body.innerHTML=`<div class="smcGrid">${cards.join('')}</div><h4 style="font-size:12px;margin:12px 0 7px">Detected zones & liquidity</h4>${items.length?`<div class="smcList">${items.join('')}</div>`:'<div class="smcEmpty">No recent FVG, order block, equal-level cluster or liquidity sweep met the current rules. Absence of a label is not a market signal.</div>'}`;
  }
  $('smcRefresh')?.addEventListener('click',render);
  const symbolNode=$('symbol'),dateNode=$('date'),modeNode=$('mode');
  const observer=new MutationObserver(render);
  [symbolNode,dateNode,modeNode].filter(Boolean).forEach(n=>observer.observe(n,{childList:true,characterData:true,subtree:true}));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)render()});
  // Main application initialises its data after this script in some deployments.
  document.addEventListener('terminal:data-ready',render);
  setTimeout(render,0);
})();
