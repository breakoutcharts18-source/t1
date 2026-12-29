/* Native high-DPI OHLC renderer. Time and price anchors keep annotations aligned on zoom. */
var ChartDesk=(()=>{
  'use strict';
  const canvas=$('chart'),wrap=$('chartwrap'),tools=document.querySelector('.charttools');
  const prefs='breakouts-chart-v2:'+location.pathname, defaults={tf:'D',ma:'SMA',lens:[20,50,200],rs:false,volume:true,volColor:false,equivol:false,marks:false,events:true,shade:true,bb:false,kc:false,vwap:false,osc:'off',smc:{ob:false,fvg:false,swings:false,bos:false,choch:false,liq:false}};
  let cfg={...defaults,smc:{...defaults.smc}},trades=[],saved={},scratch=null,tool='pan',geom=null,frame=0,liveBars=[],lastId='',count=innerWidth<=760?58:126;
  let dragState,pinch,planning=null,eventStore=null,eventLoading=false;
  const touches=new Map(),cache=new WeakMap();
  try{
    const v=JSON.parse(localStorage.getItem(prefs)||'{}');
    if(['D','W','M'].includes(v.tf)&&Array.isArray(v.lens)&&v.lens.length===3){
      const smc={...defaults.smc,...(v.smc||{})};
      if(v.smc&&v.smc.bos===true&&v.smc.choch===undefined)smc.choch=true;
      cfg={...cfg,...v,events:v.events!==false,osc:['off','rsi','macd','adx','mfi'].includes(v.osc)?v.osc:'off',smc};
    }
    saved=JSON.parse(localStorage.getItem(prefs+'-lines')||'{}');
  }catch{}
  const btn=(id,label,tip)=>`<button id="${id}" title="${tip}" aria-label="${tip}">${label}</button>`;
  tools.innerHTML=`<div class="x-group" id="intervals">${['D','W','M'].map(t=>`<button data-tf="${t}" title="${{D:'Daily',W:'Weekly',M:'Monthly'}[t]}">1${t}</button>`).join('')}</div>
    <div class="x-group" id="ranges">${[[63,'3M'],[126,'6M'],[252,'1Y'],[99999,'All']].map(([r,name])=>`<button data-range="${r}">${name}</button>`).join('')}</div>
    <span class="x-sep"></span>
    ${btn('xStudies','Studies ⌄','Moving averages, Bollinger Bands, Keltner Squeeze, Rolling VWAP, and Oscillator sub-panel')}
    ${btn('xSMC','SMC ⌄','Optional structure & zone overlays (OB, FVG, Swings, BOS, CHoCH, Liquidity)')}
    ${btn('xPivot','Base','Show the 20-session price range and pivot')}
    ${btn('xRS','RS line','Compare against the reference series')}
    ${btn('xMarks','Fills','Show journal trades')}
    ${btn('xEvents','Events','Show earnings, order wins, deals & red-flag pins on candles')}
    <span class="spacer"></span>
    ${btn('xDraw','Draw ⌄','Drawing tools')}
    ${btn('xReset','Reset','Return to the latest bar')}
    ${btn('xFocus','⛶','Expand chart')}`;
  const foot=document.querySelector('.center .foot');
  foot.innerHTML=`<span id="xHint"></span><div class="x-group">${btn('xMinus','−','Zoom out')}${btn('xPlus','+','Zoom in')}</div><span id="xRange"></span>`;
  wrap.insertAdjacentHTML('beforeend','<div id="xAverages"></div><div id="xLegend"></div><div id="xBadge"></div>');
  const dialog=document.createElement('dialog');dialog.className='sw sw-dialog xDialog';document.body.append(dialog);
  const ink=()=>document.documentElement.dataset.theme==='dark';
  const prices=n=>finite(n)?fmt(n,2):'—';
  const short=n=>!finite(n)?'—':n>=1e7?fmt(n/1e7,2)+'Cr':n>=1e5?fmt(n/1e5,2)+'L':n>=1000?fmt(n/1000,1)+'k':fmt(n,0);
  const clamp=(v,a,b)=>Math.min(Math.max(v,a),b);
  const factor=()=>cfg.tf==='W'?5:cfg.tf==='M'?21:1;
  const id=()=>mode+':'+selected;
  function ensureEvents(){
    if(eventStore||eventLoading||mode!=='actual')return;
    eventLoading=true;
    const load=window.BCChartEvents?.promise || (async()=>{
      const [evR,dlR,ccR]=await Promise.allSettled([
        fetch('./data/live-events.json',{cache:'no-cache',credentials:'omit'}).then(r=>r.ok?r.json():null),
        fetch('./data/live-deals.json',{cache:'no-cache',credentials:'omit'}).then(r=>r.ok?r.json():null),
        fetch('./data/concall-index.json',{cache:'no-cache',credentials:'omit'}).then(r=>r.ok?r.json():null),
      ]);
      const bySym=new Map();
      const push=(s,item)=>{if(!s||!item?.date)return;const k=String(s).toUpperCase();if(!bySym.has(k))bySym.set(k,[]);bySym.get(k).push(item);};
      const evData=evR.status==='fulfilled'?evR.value:null;
      for(const ev of (evData?.events||[])){
        const tags=Array.isArray(ev?.tags)?ev.tags:[];
        const risk=window.BCRedFlags?.isRiskFiling?.(ev);
        const kind=risk?'R':tags.includes('earnings_call')||tags.includes('financial_results')?'E':tags.includes('order_win')||tags.includes('capacity_expansion')||tags.includes('acquisition')?'O':'';
        if(!kind)continue;
        push(ev.symbol,{date:String(ev.date||'').slice(0,10),kind,label:kind==='R'?'Risk filing':kind==='E'?'Earnings / Call':'Catalyst',text:String(ev.summary||ev.title||'').slice(0,95)});
      }
      const ccData=ccR.status==='fulfilled'?ccR.value:null;
      for(const [s,calls] of Object.entries(ccData?.companies||{})){
        for(const c of (Array.isArray(calls)?calls:[])){
          push(s,{date:String(c.date||'').slice(0,10),kind:'E',label:'Concall '+(c.period||''),text:c.note_url?'Published summary indexed':'Official transcript indexed'});
        }
      }
      const dlData=dlR.status==='fulfilled'?dlR.value:null;
      const cleanDeals=typeof window.BC?.dedupeDeals==='function'?window.BC.dedupeDeals(dlData?.rows||[]):(dlData?.rows||[]);
      for(const d of cleanDeals){
        const side=String(d.side||'').toLowerCase()==='buy'?'B':'S';
        push(d.symbol,{date:String(d.date||'').slice(0,10),kind:side,label:(d.dealType||'DEAL')+' '+(side==='B'?'Buy':'Sell')+(d.nettedFlip?' (net)':''),text:`${d.investor||'Client'} · ₹${Number(d.valueCr||0).toFixed(1)} cr`});
      }
      return bySym;
    })();
    window.BCChartEvents={promise:load};
    Promise.resolve(load).then(map=>{eventStore=map||new Map();draw();}).catch(()=>{eventStore=new Map();}).finally(()=>{eventLoading=false;});
  }
  function hint(s){
    $('xHint').textContent=s||(innerWidth<=760?'Pinch to zoom · Drag to pan':'Scroll to zoom  ·  Drag to pan  ·  Double-click to reset');
  }
  function persist(){
    try{localStorage.setItem(prefs,JSON.stringify(cfg));localStorage.setItem(prefs+'-lines',JSON.stringify(saved))}
    catch{hint('Could not store chart settings on this device.')}
  }
  function paintControls(){
    const anySmc=Object.values(cfg.smc||{}).some(Boolean);
    const extraStudies=!!(cfg.bb||cfg.kc||cfg.vwap||cfg.volColor||cfg.equivol||(cfg.osc&&cfg.osc!=='off'));
    for(const el of tools.querySelectorAll('button')){
      const on=el.dataset.tf?el.dataset.tf===cfg.tf:el.dataset.range?+el.dataset.range===period:
        ({xPivot:showPivot,xRS:cfg.rs,xMarks:cfg.marks,xEvents:cfg.events,xSMC:anySmc,xStudies:extraStudies,xDraw:tool!=='pan',xFocus:document.body.classList.contains('focusChart')})[el.id];
      if(on!==undefined){el.classList.toggle('active',on);el.setAttribute('aria-pressed',String(on))}
    }
    $('xFocus').textContent=document.body.classList.contains('focusChart')?'Exit ⛶':'⛶';
    $('xDraw').textContent=tool==='pan'?'Draw ⌄':'Cancel ×';
  }
  function smcMenu(){
    const opts=[
      ['ob','Order Blocks (Demand / Supply)','Last opposing candle before a confirmed BOS/CHoCH break.'],
      ['fvg','Fair Value Gaps (unfilled)','3-bar price imbalance where bar[i].low > bar[i−2].high (bull) or vice versa.'],
      ['swings','Swing Highs & Lows (H / L)','2-bar right-confirmed pivot points (no look-ahead).'],
      ['bos','Break of Structure (BOS)','Continuation close beyond prior confirmed swing high/low.'],
      ['choch','Change of Character (CHoCH)','Reversal close breaking the opposing swing of the prior structure.'],
      ['liq','Liquidity Levels & Sweeps','Equal-high/low clusters (±0.15%) and wick-sweep closes.'],
    ];
    dialogBox('Chart Intelligence Overlays',`<p>All overlays are <strong>off by default</strong> to keep charts clean. Toggle each layer independently using the active D/W/M OHLCV bars:</p>
      ${opts.map(([k,lbl,desc])=>`<label class="sw-choice" style="display:block;margin:8px 0"><input type="checkbox" id="xsmc-${k}" ${cfg.smc[k]?'checked':''}> <strong>${lbl}</strong><div class="muted" style="font-size:11px;margin-left:20px">${desc}</div></label>`).join('')}
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="sw-primary" id="xSmcApply">Apply overlays</button>
        <button type="button" id="xSmcClear">Hide all</button>
      </div>
      <p style="font-size:11px;color:var(--muted);margin-top:10px">Educational technical-analysis heuristics derived solely from OHLCV history — not confirmed institutional order flow or guaranteed predictions. Requires ≥35 bars.</p>`);
    $('xSmcApply').onclick=()=>{
      for(const [k] of opts) cfg.smc[k]=$('xsmc-'+k).checked;
      persist();dialog.close();paintControls();draw();
    };
    $('xSmcClear').onclick=()=>{
      for(const [k] of opts) cfg.smc[k]=false;
      persist();dialog.close();paintControls();draw();
    };
  }
  function dialogBox(title,main){
    dialog.innerHTML=`<div class="sw-head"><h2>${title}</h2><button id="xDone">Close ×</button></div><div class="sw-main">${main}</div>`;
    $('xDone').onclick=()=>dialog.close();dialog.showModal();
  }
  function studies(){
    dialogBox('Chart studies',`
    <div class="sw-fields">
      <label>Average type<select id="xType">${['SMA','EMA','Off'].map(t=>`<option ${t===cfg.ma?'selected':''}>${t}</option>`).join('')}</select></label>
      ${cfg.lens.map((n,i)=>`<label>Period ${i+1} · bars<input type="number" id="xLength${i}" min="2" max="500" value="${Number(n)}"></label>`).join('')}
      <label style="grid-column:1/-1">Lower oscillator sub-panel<select id="xOsc">${[['off','Off (Clean price + volume)'],['rsi','RSI (14) — Wilder Momentum'],['macd','MACD (12, 26, 9) — Trend & Histogram'],['adx','ADX (14) — Wilder Trend Strength (+DI / −DI)'],['mfi','MFI (14) — Volume-Weighted Flow']].map(([v,t])=>`<option value="${v}" ${v===cfg.osc?'selected':''}>${t}</option>`).join('')}</select></label>
    </div><p>Periods follow the selected daily, weekly or monthly timeframe. The base and pivot use completed daily sessions.</p>
    ${[['bb','Bollinger Bands (20, 2σ) — Volatility envelope'],['kc','Keltner Channel (20, 1.5×ATR) + Squeeze dots'],['vwap','Rolling 20-bar Typical-Price VWAP (EOD proxy)'],['volume','Volume with 50-bar average'],['volColor','Volume-shaded candles (dim low-vol, highlight ≥1.5× avg)'],['equivol','Equivolume width scaling (width ∝ bar volume)'],['shade','Highlight five-day compression on daily charts'],['mono','Monochrome candles']].map(([k,name])=>`<label class="sw-choice"><input type="checkbox" id="x-${k}" ${(k==='mono'?monochrome:cfg[k])?'checked':''}>${name}</label>`).join('')}
    <p id="xError" role="status"></p><button class="sw-primary" id="xApply">Apply studies</button>
    <h3>Relative strength benchmark</h3>
    <p>Using ${esc(Lab.label)}. The default basket equally weights matched daily returns in your loaded universe, excluding changes over 35%. It can have survivor bias. The RS line is the price ratio rebased to 100 at the first visible match.</p>
    <p>The benchmark refreshes with your prices. When available, the loaded Nifty 500 series replaces the basket.</p>
    <button id="xClearBench" ${Lab.hasCustom?'':'hidden'}>Switch from saved CSV to automatic</button>`);
    $('xApply').onclick=()=>{
      const lens=cfg.lens.map((_,i)=>+$('xLength'+i).value);
      if(lens.some(n=>!Number.isInteger(n)||n<2||n>500)){$('xError').textContent='Use periods from 2 to 500.';return}
      Object.assign(cfg,{lens,ma:$('xType').value,osc:$('xOsc').value,bb:$('x-bb').checked,kc:$('x-kc').checked,vwap:$('x-vwap').checked,shade:$('x-shade').checked,volume:$('x-volume').checked,volColor:$('x-volColor').checked,equivol:$('x-equivol').checked});
      monochrome=cfg.mono=$('x-mono').checked;persist();dialog.close();paintControls();draw();
    };
    $('xClearBench').onclick=()=>{Lab.setBenchmark(null);localStorage.removeItem('breakouts-index-500');scan();draw();dialog.close()};
  }
  function drawing(next){
    tool=next;scratch=null;
    hint(({level:'Select the price for your level.',line:'Select two points for the trendline.',box:'Select opposite corners of the range.'})[next]);
    paintControls();draw();
  }
  function drawings(){
    if(tool!=='pan'){drawing('pan');return}
    dialogBox('Drawing tools',`<div class="x-picks"><button data-tool="level">─　Horizontal level</button><button data-tool="line">╱　Trendline</button>
    <button data-tool="box">▭　Range box</button><button id="xUndo">↶　Undo last</button></div><p>Drawings stay with this symbol on this browser. Press Esc to cancel a drawing.</p>`);
    dialog.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>{dialog.close();drawing(b.dataset.tool)});
    $('xUndo').disabled=!saved[id()]?.length;
    $('xUndo').onclick=()=>{saved[id()]?.pop();persist();dialog.close();draw()};
  }
  function reset(){
    count=cfg.tf==='D'?(innerWidth<=760?58:126):cfg.tf==='W'?52:36;
    period=cfg.tf==='D'&&count===126?126:cfg.tf==='W'?252:99999;
    offset=0;hover=null;dragState=null;drawing('pan');
  }
  function zoom(scale,x){
    if(!geom||!liveBars.length)return;
    const p=geom,g=clamp(((x??p.r)-p.l)/(p.step*p.n),0,1);
    const next=clamp(Math.round(p.n*scale),Math.min(liveBars.length,12),liveBars.length);
    offset=clamp(offset+Math.round((p.n-next)*(1-g)),0,liveBars.length-next);
    count=next;period=0;paintControls();draw();
  }
  function focus(){
    document.body.classList.toggle('focusChart');paintControls();draw();
  }
  function range(k){period=k;count=k===99999?k:Math.ceil(k/factor());offset=0;hover=null;paintControls();draw()}
  tools.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>range(+b.dataset.range));
  tools.querySelectorAll('[data-tf]').forEach(b=>b.onclick=()=>{
    cfg.tf=b.dataset.tf;weekly=cfg.tf==='W';persist();reset();
  });
  $('xPivot').onclick=()=>{showPivot=!showPivot;paintControls();draw()};
  $('xRS').onclick=()=>{cfg.rs=!cfg.rs;persist();paintControls();draw()};
  $('xMarks').onclick=()=>{cfg.marks=!cfg.marks;persist();paintControls();draw()};
  $('xEvents').onclick=()=>{cfg.events=!cfg.events;if(cfg.events)ensureEvents();persist();paintControls();draw()};
  $('xSMC').onclick=smcMenu;
  $('xDraw').onclick=drawings;$('xStudies').onclick=studies;
  $('xFocus').onclick=focus;$('xReset').onclick=reset;
  $('xPlus').onclick=()=>zoom(.78);$('xMinus').onclick=()=>zoom(1.25);
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
    if(tool!=='pan')drawing('pan');else if(document.body.classList.contains('focusChart'))focus();
  });
  function coords(e){const rect=canvas.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top}}
  function snap(point){
    const g=geom;
    if(!g||!point)return null;
    let i;if(g.edges&&g.edges.length===g.n+1){i=g.start;for(let k=0;k<g.n;k++){if(point.x>=g.edges[k]&&point.x<g.edges[k+1]){i=g.start+k;break}if(point.x>=g.edges[k+1])i=g.start+k}}else i=Math.floor((point.x-g.l)/g.step)+g.start;i=clamp(i,0,liveBars.length-1);
    const tY=(point.y-g.top)/(g.bottom-g.top);
    const px=g.useLog&&g.hi>0&&g.lo>0?Math.exp(Math.log(g.hi)-tY*(Math.log(g.hi)-Math.log(g.lo))):g.hi-tY*(g.hi-g.lo);
    return {date:liveBars[i][0],price:px,i};
  }
  const distance=()=>{const [a,b]=[...touches.values()];return Math.hypot(a.x-b.x,a.y-b.y)};
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY>0?1.15:.86,coords(e).x)},{passive:false});
  canvas.addEventListener('pointerdown',e=>{
    if(!geom)return;
    const p=coords(e);touches.set(e.pointerId,p);canvas.setPointerCapture(e.pointerId);
    if(touches.size>=2){pinch=distance();dragState=null;return}
    if(tool!=='pan'){
      if(p.y<geom.top||p.y>geom.bottom)return;
      const point=snap(p);
      if(tool!=='level'&&!scratch){scratch=point;hint('Select the second point.');draw();return}
      (saved[id()]??=[]).push({tool,a:scratch||point,b:point});
      persist();drawing('pan');return;
    }
    hover=p;dragState={x:p.x,offset};draw();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!geom)return;
    const p=coords(e);
    if(touches.has(e.pointerId))touches.set(e.pointerId,p);
    if(touches.size>1){
      const d=distance();
      if(d>0&&pinch&&Math.abs(d-pinch)>3){zoom(pinch/d,p.x);pinch=d}
      return;
    }
    hover=p;
    if(dragState)offset=clamp(dragState.offset+Math.round((p.x-dragState.x)/geom.step),0,liveBars.length-geom.n);
    draw();
  });
  for(const type of ['pointercancel','pointerup','lostpointercapture'])canvas.addEventListener(type,e=>{touches.delete(e.pointerId);dragState=null;pinch=null});
  canvas.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch'){hover=null;draw()}});
  canvas.ondblclick=()=>{if(tool==='pan')reset()};
  const axisDate=d=>{const [year,m,day]=d.split('-');return day+' '+('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[+m-1])+' '+year.slice(-2)};
  function series(a){
    if(!cache.has(a))cache.set(a,{});
    const bucket=cache.get(a),name=cfg.tf;
    if(!bucket[name]){
      const b=Lab.fold(a,name);
      bucket[name]={b,volume:Lab.average(b,50,false,5),lines:new Map()};
    }
    const item=bucket[name],mk=cfg.ma+'-'+cfg.lens.join('-');
    if(item.mk!==mk){
      item.mk=mk;item.lines=cfg.ma==='Off'?[]:cfg.lens.map(n=>Lab.average(item.b,n,cfg.ma==='EMA'));
    }
    return item;
  }
  // Export directly from the selected series. The visible canvas, pointer geometry
  // and pan position belong to the interactive chart, even during a PNG export.
  function snapshot(width,height){
    const target=document.createElement('canvas');
    return render(target,width,height);
  }
  function render(target=canvas,w=wrap.clientWidth,h=wrap.clientHeight){
    const exporting=target!==canvas;
    if(!w||!h)return;
    if(!exporting&&lastId!==id()){lastId=id();offset=0;hover=scratch=dragState=null;tool='pan';paintControls();hint()}
    const dpr=exporting?2:Math.min(3,devicePixelRatio||1),W=Math.round(w*dpr),H=Math.round(h*dpr);
    if(target.width!==W||target.height!==H){target.width=W;target.height=H}
    const ctx=target.getContext('2d');
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const dark=ink(),narrow=w<580,printDark=exporting&&dark;
    const bg=printDark?'#101721':dark?'#0f131a':'#fafafa';
    const grid=printDark?'rgba(167,185,208,0.14)':dark?'rgba(148,163,184,0.09)':'#e4e4e7';
    const muted=printDark?'#a7b8ce':dark?'#8391a6':'#52525b';
    const up=monochrome?(dark?'#eef2f6':'#18181b'):printDark?'#34d79b':dark?'#38d388':'#059669';
    const down=monochrome?up:printDark?'#ff6d70':dark?'#ef6461':'#e11d48';
    const palette=dark?['#eef2f6',printDark?'#ffab56':'#f59042',muted]:['#18181b','#b45309','#71717a'];
    const note=printDark?'#b6c4d5':dark?'#a9b4c4':'#3f3f46';
    function rect(x,y,width,height,col,alpha=1){ctx.globalAlpha=alpha;ctx.fillStyle=col;ctx.fillRect(x,y,width,height);ctx.globalAlpha=1}
    function line(x,y,x2,y2,col,width=1,dash=[]){
      ctx.beginPath();ctx.strokeStyle=col;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([]);
    }
    function label(text,x,y,col=muted,align='left',size=exporting?13:11,bold=500){
      ctx.fillStyle=col;ctx.textBaseline='middle';ctx.textAlign=align;ctx.font=bold+' '+size+"px 'Inter',system-ui,sans-serif";ctx.fillText(text,x,y);
    }
    const a=data[selected];
    rect(0,0,w,h,bg);
    if(!a?.length){
      if(exporting)return null;
      geom=null;liveBars=[];label(selected?'Waiting for price history':'Choose a symbol from Radar',w/2,h/2,muted,'center',14);
      for(const el of ['xRange','xLegend','xAverages','legend','xBadge'])$(el).textContent='';return;
    }
    const item=series(a),bars=item.b;
    const n=Math.max(1,Math.min(bars.length,count));
    const scroll=clamp(lastId===id()?offset:0,0,bars.length-n);
    if(!exporting){liveBars=bars;offset=scroll}
    const end=bars.length-scroll,start=end-n,visible=bars.slice(start,end),lastBar=bars[end-1];
    const l=narrow?8:14,r=w-(exporting?87:narrow?65:81);
    const space=scroll?0:Math.min(exporting?46:narrow?22:75,(r-l)*.08),step=(r-l-space)/n;
    const intel=(typeof window!=='undefined'&&window.BCIntel)||null;
    const hasOsc=!!(intel&&cfg.osc&&cfg.osc!=='off');
    const oscH=hasOsc?clamp(h*.185,54,106):0;
    // The exporter places the legend above the canvas. Reclaim its in-chart inset.
    const top=exporting?12:narrow?66:64,baseY=h-(exporting?30:25);
    const volRatio=exporting?(hasOsc?.145:.215):(hasOsc?.125:.174);
    const vH=cfg.volume?clamp(h*volRatio,38,104):0,rsH=cfg.rs?clamp(h*.12,36,84):0;
    const bottom=baseY-vH-rsH-oscH-7;
    if(bottom<=top+20)return;
    // Lazy indicator cache on current timeframe bars
    let ind=null;
    if(intel&&(cfg.bb||cfg.kc||cfg.vwap||hasOsc)){
      item.indCache??={};
      const needB=cfg.bb||cfg.kc, needK=cfg.kc, needV=cfg.vwap;
      const cl=item.b.map(t=>t[4]);
      if(needB&&!item.indCache.bb)item.indCache.bb=intel.bollingerSeries(cl,20,2);
      if(needK&&!item.indCache.sqz)item.indCache.sqz=intel.squeezeSeries(item.b,20,2,1.5);
      if(needV&&!item.indCache.vwap)item.indCache.vwap=intel.rollingVwapSeries(item.b,20);
      if(cfg.osc==='rsi'&&!item.indCache.rsi)item.indCache.rsi=intel.rsiSeries(cl,14);
      if(cfg.osc==='macd'&&!item.indCache.macd)item.indCache.macd=intel.macdSeries(cl,12,26,9);
      if(cfg.osc==='adx'&&!item.indCache.adx)item.indCache.adx=intel.adxSeries(item.b,14);
      if(cfg.osc==='mfi'&&!item.indCache.mfi)item.indCache.mfi=intel.mfiSeries(item.b,14);
      ind=item.indCache;
    }
    let high=Math.max(...visible.map(t=>t[2])),low=Math.min(...visible.map(t=>t[3]));
    if(cfg.bb&&ind?.bb){
      for(let i=start;i<end;i++){if(finite(ind.bb.upper[i]))high=Math.max(high,ind.bb.upper[i]);if(finite(ind.bb.lower[i]))low=Math.min(low,ind.bb.lower[i])}
    }
    if(cfg.kc&&ind?.sqz?.kc){
      for(let i=start;i<end;i++){if(finite(ind.sqz.kc.upper[i]))high=Math.max(high,ind.sqz.kc.upper[i]);if(finite(ind.sqz.kc.lower[i]))low=Math.min(low,ind.sqz.kc.lower[i])}
    }
    const wantLog=Boolean(typeof window!=='undefined'&&window.__bcChartLogScale&&low>0&&high>0),padPct=exporting?.083:.095,lSpan=wantLog?(Math.log(high)-Math.log(low)||0.04)*padPct:0,pad=(high-low||high*.04)*padPct,hi=wantLog?Math.exp(Math.log(high)+lSpan):high+pad,lo=wantLog?Math.exp(Math.log(low)-lSpan):low-pad,useLog=wantLog&&lo>0&&hi>lo;
    const totalW=r-l-space;let edges=null;if(cfg.equivol&&n>0){const rawW=visible.map(row=>Math.max(0.25,Math.sqrt(Math.max(0,row[5]||0))));const medW=rawW.slice().sort((p,q)=>p-q)[Math.floor(rawW.length/2)]||1;const clamped=rawW.map(v=>clamp(v/medW,0.4,3.2));const sumW=clamped.reduce((s,v)=>s+v,0)||n;edges=[l];for(let k=0;k<n;k++)edges.push(edges[k]+(clamped[k]/sumW)*totalW);}const x=i=>{const k=i-start;return edges&&k>=0&&k<n?(edges[k]+edges[k+1])/2:l+(k+.5)*step};const barStep=i=>{const k=i-start;return edges&&k>=0&&k<n?(edges[k+1]-edges[k]):step};const y=useLog?p=>bottom-(Math.log(Math.max(p,1e-6))-Math.log(lo))/(Math.log(hi)-Math.log(lo))*(bottom-top):p=>bottom-(p-lo)/(hi-lo)*(bottom-top);
    if(!exporting)geom={l,r,hi,lo,top,bottom,n,step,start,edges,useLog};
    const ticks=Math.max(3,Math.floor((bottom-top)/(exporting?45:58)));
    const raw=(hi-lo)/ticks,mag=Math.pow(10,Math.floor(Math.log10(raw))),inc=([1,2,2.5,5,10].find(k=>k*mag>=raw)||10)*mag;
    if(useLog){const lg0=Math.log(lo),lg1=Math.log(hi),seen=new Set();for(let k=1;k<ticks;k++){const p=Math.exp(lg0+(lg1-lg0)*k/ticks),d=p>=100?0:p>=10?1:2,txt=fmt(p,d);if(seen.has(txt))continue;seen.add(txt);const yy=Math.round(y(p))+.5;line(l,yy,r,yy,grid);if(!exporting||Math.abs(yy-y(lastBar[4]))>18)label(txt,r+8,yy);}}
    else for(let p=Math.ceil(lo/inc)*inc;p<hi;p+=inc){
      const yy=Math.round(y(p))+.5;line(l,yy,r,yy,grid);
      if(!exporting||Math.abs(yy-y(lastBar[4]))>18)label(fmt(p,inc<1?2:inc%1?1:0),r+8,yy);
    }
    if(exporting){
      const withYear=visible[0][0].slice(0,4)!==lastBar[0].slice(0,4);
      const margin=withYear?43:29;
      const dateX=i=>clamp(x(i),margin,r-margin);
      let previous=-Infinity;
      for(let i=start;i<end;i++){
        const pos=dateX(i);
        if(i!==end-1&&(pos-previous<105||dateX(end-1)-pos<2*margin+10))continue;
        const stamp=axisDate(bars[i][0]);
        line(x(i),top,x(i),baseY,grid,.65);
        label(withYear?stamp:stamp.slice(0,6),pos,h-13,muted,'center',13);
        previous=pos;
      }
    }else{
      const each=Math.max(1,Math.ceil(83/step));
      for(let i=start;i<end;i++)if(i%each===0&&x(i)>38&&x(i)<r-26){
        line(x(i),top,x(i),baseY,grid,.65);label(axisDate(bars[i][0]),x(i),h-12,muted,'center',10.5);
      }
    }
    function plot(values,transform,colour,weight,dash=[]){
      ctx.beginPath();ctx.lineWidth=weight;ctx.strokeStyle=colour;ctx.setLineDash(dash);ctx.lineJoin='round';let pen=false;
      for(let i=start;i<end;i++){
        const v=values[i];if(!finite(v)){pen=false;continue}
        const yy=transform(v);if(pen)ctx.lineTo(x(i),yy);else ctx.moveTo(x(i),yy);pen=true;
      }
      ctx.stroke();ctx.setLineDash([]);
    }
    function clip(t,b){
      ctx.save();ctx.beginPath();ctx.rect(l,t,r-l,b-t);ctx.clip();
    }
    function badge(text,yy,col,textColor='#fff'){
      const pos=clamp(yy,top,baseY-9);
      const half=exporting?13:10;
      rect(r+1,pos-half,w-r-2,half*2,col);
      label(text,(r+w)/2,pos,textColor,'center',exporting?Math.min(14,120/text.length):text.length>9?9:10.5,exporting?700:650);
    }
    const idx=a.findLastIndex(t=>t[0]<=lastBar[0]),past=a.slice(Math.max(0,idx-20),idx);
    const pivot=past.length===20?Math.max(...past.map(t=>t[2])):null;
    const floor=past.length===20?Math.min(...past.map(t=>t[3])):null;
    const lookup=d=>{let i=bars.findIndex(t=>t[0]>=d);return i<0?bars.length:i};
    clip(top,bottom);
    if(showPivot&&pivot){
      const first=Math.max(l,x(lookup(past[0][0]))-step/2);
      rect(first,y(pivot),r-first,y(floor)-y(pivot),note,.048);
      line(first,y(floor),r,y(floor),muted,1,[3,4]);line(l,y(pivot),r,y(pivot),palette[1],exporting?1.35:1.15,[5,4]);
      if(cfg.tf==='D'&&typeof window!=='undefined'&&window.BCAplus?.analyzeBase&&bars.length>=30){
        item.baseCache??=window.BCAplus.analyzeBase(bars);
        const bcCol=item.baseCache?.isGenuineVcp?(dark?'#20c997':'#0d9488'):(dark?'#eab96b':'#b45309');
        for(const c of (item.baseCache?.contractions||[])){
          if(c.endIdx<start||c.startIdx>=end||!finite(c.high)||!finite(c.low))continue;
          const bx1=clamp(x(Math.max(start,c.startIdx))-step*.45,l,r),bx2=clamp(x(Math.min(end-1,c.endIdx))+step*.45,l,r);
          const by1=y(c.high),by2=y(c.low);
          if(bx2-bx1<6)continue;
          ctx.save();
          ctx.strokeStyle=bcCol;ctx.globalAlpha=.45;ctx.lineWidth=1;ctx.setLineDash([4,3]);
          ctx.strokeRect(bx1,by1,bx2-bx1,Math.max(2,by2-by1));
          ctx.restore();
          label(`C${c.index} -${c.depthPct}%`,bx1+3,Math.max(top+9,by1-5),bcCol,'left',exporting?10:9,620);
        }
      }
    }
    if(cfg.shade&&cfg.tf==='D'){
      for(let i=Math.max(4,start);i<end;i++){
        const a5=bars.slice(i-4,i+1),hh=Math.max(...a5.map(b=>b[2])),ll=Math.min(...a5.map(b=>b[3]));
        if(hh/ll<=1.04&&i>=5&&item.volume[i-5]>0&&a5.reduce((s,b)=>s+b[5],0)/5<=item.volume[i-5]*.65)
          rect(x(i)-step/2,y(hh)-4,step,y(ll)-y(hh)+8,note,.16);
      }
    }
    // Volatility bands & Rolling VWAP behind candles
    const vwapCol=dark?'#a78bfa':'#6d28d9';
    if(cfg.bb&&ind?.bb){
      const bbCol=dark?'#e4e4e7':'#0284c7';
      ctx.beginPath();let firstI=-1,lastI=-1;
      for(let i=start;i<end;i++){
        if(!finite(ind.bb.upper[i])||!finite(ind.bb.lower[i]))continue;
        if(firstI<0){firstI=i;ctx.moveTo(x(i),y(ind.bb.upper[i]))}else ctx.lineTo(x(i),y(ind.bb.upper[i]));
        lastI=i;
      }
      if(firstI>=0){
        for(let i=lastI;i>=firstI;i--){
          if(finite(ind.bb.lower[i]))ctx.lineTo(x(i),y(ind.bb.lower[i]));
        }
        ctx.closePath();ctx.fillStyle=bbCol;ctx.globalAlpha=dark?.065:.05;ctx.fill();ctx.globalAlpha=1;
      }
      plot(ind.bb.upper,y,bbCol,.95,[4,3]);
      plot(ind.bb.lower,y,bbCol,.95,[4,3]);
    }
    if(cfg.kc&&ind?.sqz?.kc){
      const kcCol=dark?'#f59e0b':'#b45309';
      plot(ind.sqz.kc.upper,y,kcCol,.9,[2,3]);
      plot(ind.sqz.kc.lower,y,kcCol,.9,[2,3]);
      for(let i=start;i<end;i++){
        if(!ind.sqz.on[i])continue;
        ctx.beginPath();ctx.arc(x(i),bottom-6,Math.max(1.8,Math.min(3,step*.22)),0,Math.PI*2);
        ctx.fillStyle=kcCol;ctx.fill();
      }
    }
    if(cfg.vwap&&ind?.vwap)plot(ind.vwap,y,vwapCol,1.55,[6,3]);
    item.lines.forEach((v,j)=>plot(v,y,palette[j],exporting?(j===0?2:1.75):(j===0?1.55:1.25)));
    const cw=clamp(step*(exporting?.69:.7),1,24);
    for(let i=start;i<end;i++){
      const b=bars[i],px=Math.round(x(i)*dpr)/dpr,green=b[4]>=b[1];
      const vavg=item.volume[i-1]||item.volume[i]||0,rvol=vavg>0?b[5]/vavg:1;
      let col=green?up:down,alpha=1;
      if(cfg.volColor&&!monochrome){if(rvol>=1.5)col=green?(dark?'#5eead4':'#047857'):(dark?'#fb7185':'#be123c');else if(rvol<0.75)alpha=0.45;}
      const bw=cfg.equivol?clamp(barStep(i)*.86,1.2,40):cw;
      ctx.globalAlpha=alpha;
      line(px,y(b[2]),px,y(b[3]),col,step>5?(exporting?1.6:1.25):1);
      const yt=Math.min(y(b[1]),y(b[4])),bh=Math.max(1,Math.abs(y(b[1])-y(b[4])));
      rect(px-bw/2,yt,bw,bh,col,alpha);
      if(monochrome&&green&&bh>2&&bw>2)rect(px-bw/2+1,yt+1,bw-2,bh-2,bg);
      ctx.globalAlpha=1;
    }
    if(showPivot&&pivot&&y(pivot)>top+13&&y(pivot)<bottom){
      const t='Pivot  '+prices(pivot);
      rect(l,y(pivot)-(exporting?23:17),Math.max(96,t.length*(exporting?8.5:7)),exporting?21:16,bg,.94);
      label(t,l+3,y(pivot)-(exporting?12:9),palette[1],'left',exporting?13:11,exporting?700:620);
    }
    const lastCol=lastBar[4]>=lastBar[1]?up:down;
    line(l,y(lastBar[4]),r,y(lastBar[4]),lastCol,exporting?1.1:.9,[2,4]);
    function shape(o){
      const xa=x(lookup(o.a.date)),xb=x(lookup(o.b.date)),ya=y(o.a.price),yb=y(o.b.price);
      if(o.tool==='level'){line(l,ya,r,ya,note,1.4,[7,3]);label(prices(o.a.price),r-6,ya-9,note,'right');return}
      if(o.tool==='box'){
        rect(xa,ya,xb-xa,yb-ya,note,.11);ctx.strokeStyle=note;ctx.lineWidth=1.3;ctx.strokeRect(xa,ya,xb-xa,yb-ya);
      }else line(xa,ya,xb,yb,note,1.7);
    }
    for(const o of saved[id()]||[])shape(o);
    if(!exporting&&scratch&&hover)shape({tool,a:scratch,b:snap(hover)});
    if(planning&&planning.id===id()&&scroll===0){
      for(const [name,v,col] of [['Entry',planning.entry,up],['Stop',planning.stop,down]]){
        if(!v||!finite(v))continue;
        line(l,y(v),r,y(v),col,1.25,[6,3]);label(name+' '+prices(v),r-10,y(v)-10,col,'right',11,650);
      }
    }
    const fills=new Map();
    if(cfg.marks&&mode==='actual')for(const f of trades){
      if(f.symbol!==selected||f.ts.slice(0,10)<a[0][0])continue;
      const k=lookup(f.ts.slice(0,10));if(k<start||k>=end)continue;
      const entry=fills.get(k)||{buy:0,sell:0};
      if(f.qty>0)entry.buy+=f.qty;else entry.sell-=f.qty;fills.set(k,entry);
    }
    for(const [i,f] of fills)for(const buy of [true,false])if(buy?f.buy:f.sell){
      const py=clamp(y(bars[i][buy?3:2])+(buy?13:-13),top+9,bottom-9);
      ctx.beginPath();ctx.arc(x(i),py,8,0,Math.PI*2);ctx.fillStyle=buy?up:down;ctx.fill();
      label(buy?'B':'S',x(i),py,'white','center',9,700);
    }
    const barEvents=new Map();
    if(cfg.events&&mode==='actual'){
      if(!eventStore){if(!exporting)ensureEvents()}
      else{
        const symEvs=eventStore.get(String(selected||'').toUpperCase())||[];
        for(const ev of symEvs){
          if(!ev.date||ev.date<bars[0][0])continue;
          const k=lookup(ev.date);if(k<start||k>=end)continue;
          if(!barEvents.has(k))barEvents.set(k,[]);
          barEvents.get(k).push(ev);
        }
        const pinCol={R:dark?'#ef6461':'#dc2626',E:dark?'#60a5fa':'#2563eb',O:dark?'#38d388':'#059669',B:dark?'#2dd4bf':'#0d9488',S:dark?'#f59042':'#c2410c'};
        const prio={R:0,E:1,O:2,B:3,S:4};
        for(const [i,list] of barEvents){
          const sorted=[...list].sort((p,q)=>(prio[p.kind]??9)-(prio[q.kind]??9));
          const topEv=sorted[0];
          const isLow=topEv.kind==='B'||topEv.kind==='O';
          const counted=exporting&&list.length>1;
          const py=clamp(y(bars[i][isLow?3:2])+(isLow?24:-24),
            top+(counted&&!isLow?22:10),bottom-(counted&&isLow?22:10));
          const radius=exporting?10:7;
          const col=pinCol[topEv.kind]||note;
          ctx.beginPath();
          if(topEv.kind==='R'){
            ctx.moveTo(x(i),py-radius);ctx.lineTo(x(i)+radius,py+radius-1);ctx.lineTo(x(i)-radius,py+radius-1);ctx.closePath();
          }else if(topEv.kind==='B'||topEv.kind==='S'){
            ctx.moveTo(x(i),py-radius);ctx.lineTo(x(i)+radius,py);ctx.lineTo(x(i),py+radius);ctx.lineTo(x(i)-radius,py);ctx.closePath();
          }else{
            ctx.arc(x(i),py,exporting?8.5:6.5,0,Math.PI*2);
          }
          ctx.fillStyle=col;ctx.fill();
          ctx.lineWidth=1;ctx.strokeStyle=bg;ctx.stroke();
          label(topEv.kind,x(i),py+(topEv.kind==='R'?2:0),printDark?bg:'#fff','center',exporting?10:8.2,700);
          if(counted){
            const countY=py+(isLow?16:-16);
            const countText='+'+(list.length-1),width=countText.length*7+2;
            rect(x(i)-width/2,countY-6,width,12,bg,.92);
            label(countText,x(i),countY,col,'center',10,700);
          }
          else if(list.length>1)label('+'+(list.length-1),x(i)+10,py-5,col,'left',7.5,700);
        }
      }
    }
    if(cfg.smc&&Object.values(cfg.smc).some(Boolean)&&typeof SmartMoney!=='undefined'&&bars.length>=35){
      const sm=SmartMoney.analyze(bars);
      if(!sm.error){
        const smOffset=bars.length-sm.bars.length;
        const smX=i=>x(i+smOffset);
        if(cfg.smc.ob){
          for(const z of (sm.allBlocks||[])){
            const bx=Math.max(l,smX(z.i)),col=z.side==='Demand'?(dark?'#eef2f6':'#0284c7'):(dark?'#f59042':'#b45309');
            rect(bx,y(z.high),r-bx,y(z.low)-y(z.high),col,dark?.12:.10);
            ctx.strokeStyle=col;ctx.lineWidth=1;ctx.setLineDash([3,3]);ctx.strokeRect(bx,y(z.high),r-bx,y(z.low)-y(z.high));ctx.setLineDash([]);
            label(z.side==='Demand'?'OB+':'OB−',bx+4,y(z.high)+9,col,'left',9.5,600);
          }
        }
        if(cfg.smc.fvg){
          for(const z of (sm.activeFvg||[])){
            const bx=Math.max(l,smX(z.i)),col=z.side==='Bullish'?(dark?'#38d388':'#0d9488'):(dark?'#ef6461':'#c83e4d');
            rect(bx,y(z.high),r-bx,y(z.low)-y(z.high),col,dark?.11:.09);
            label(z.side==='Bullish'?'FVG+':'FVG−',bx+4,y((z.high+z.low)/2),col,'left',9,600);
          }
        }
        if(cfg.smc.liq){
          for(const z of (sm.activeEq||[])){
            const bx=Math.max(l,smX(z.i)),col=dark?'#f59042':'#a16207';
            line(bx,y(z.price),r,y(z.price),col,1.1,[2,4]);
            label(z.type==='Equal highs'?'EQH':'EQL',r-6,y(z.price)-7,col,'right',9,600);
          }
          for(const z of (sm.sweeps||[])){
            const sx=smX(sm.bars.length-1),sy=y(z.price);
            label('◆',sx,sy,dark?'#f59042':'#a16207','center',9,700);
          }
        }
        if(cfg.smc.bos||cfg.smc.choch){
          for(const ev of (sm.allEvents||[])){
            if((ev.kind==='BOS'&&!cfg.smc.bos)||(ev.kind==='CHoCH'&&!cfg.smc.choch))continue;
            if(ev.toI+smOffset<start-2)continue;
            const col=ev.kind==='CHoCH'?(dark?'#f59042':'#a16207'):(ev.side==='Bullish'?up:down);
            const x1=Math.max(l,smX(ev.fromI)),x2=smX(ev.toI),ey=y(ev.price);
            line(x1,ey,x2,ey,col,ev.kind==='CHoCH'?1.4:1.2,[5,3]);
            label(ev.kind,(x1+x2)/2,ey+(ev.side==='Bullish'?-7:9),col,'center',9.5,650);
          }
        }
        if(cfg.smc.swings){
          for(const sw of (sm.swings||[])){
            const gi=sw.i+smOffset;if(gi<start||gi>=end)continue;
            const sy=y(sw.price)+(sw.type==='H'?-10:11);
            label(sw.type,x(gi),clamp(sy,top+8,bottom-8),sw.type==='H'?(dark?'#ef6461':'#c83e4d'):(dark?'#38d388':'#0d9488'),'center',9,650);
          }
        }
      }
    }
    ctx.restore();
    badge(prices(lastBar[4]),y(lastBar[4]),lastCol,dark?'#0f131a':'#fff');
    const pointed=!exporting&&hover&&hover.x>=l&&hover.x<=r&&hover.y>=top&&hover.y<baseY?snap(hover):null;
    const at=pointed?clamp(pointed.i,start,end-1):end-1,b=bars[at];
    const volumeBase=baseY-oscH-rsH;
    if(cfg.volume){
      const volTop=volumeBase-vH;
      const scale=Math.max(1,...visible.map(row=>row[5]),...item.volume.slice(start,end).map(x=>x||0));
      const vy=v=>volumeBase-(v/scale)*(vH-(exporting?23:18));
      line(l,volTop,r,volTop,grid);
      for(let i=start;i<end;i++){
        const bar=bars[i],green=bar[4]>=bar[1],bw=cfg.equivol?clamp(barStep(i)*.86,1.2,40):cw;
        const vavg=item.volume[i-1]||item.volume[i]||0,rvol=vavg>0?bar[5]/vavg:1;
        const vcol=cfg.volColor&&!monochrome&&rvol>=1.5?(green?(dark?'#5eead4':'#047857'):(dark?'#fb7185':'#be123c')):(green?up:down);
        rect(x(i)-bw/2,vy(bar[5]),bw,volumeBase-vy(bar[5]),vcol,cfg.volColor&&rvol<0.75?(exporting?.38:.30):(exporting?.74:.58));
      }
      plot(item.volume,vy,palette[0],exporting?1.35:1.2);
      const mult=item.volume[at-1]>0?fmt(b[5]/item.volume[at-1],2)+'×':'—';
      if(exporting){
        label('Volume   '+short(b[5])+'       MA 50   '+short(item.volume[at])+'       '+mult+' prior average',l+2,volTop+13,note,'left',12.5);
        label(short(scale),r+7,volTop+24,muted,'left',12);
      }else{
        label('Vol  '+short(b[5])+'    MA 50  '+short(item.volume[at])+'    vs prior avg  '+mult,l+2,volTop+10,muted,'left',10);
        label(short(scale),r+7,volTop+20,muted,'left',10);
      }
    }
    if(cfg.rs){
      const rsBase=baseY-oscH,t=rsBase-rsH;
      line(l,t,r,t,grid);
      const ratio=bars.map(row=>{const ref=Lab.reference.get(row[0]);return ref>0?row[4]/ref:null});
      const good=ratio.slice(start,end).filter(finite);
      if(good.length>=2){
        const max=Math.max(...good),min=Math.min(...good);
        const ry=v=>rsBase-4-(v-min)/(max-min||1)*(rsH-22);
        plot(ratio,ry,palette[2],1.6);
        const value=ratio[at]?fmt(100*ratio[at]/good[0],1):'—';
        label('RS  /  '+Lab.label+'    '+value,l+2,t+10,palette[2],'left',10.5,600);
      }else label(Lab.reference.size?'No matching benchmark for these dates':'RS line needs benchmark CSV (Studies → Benchmark)',l+2,t+12,muted,'left',10);
    }
    if(hasOsc&&ind){
      const oTop=baseY-oscH,oBot=baseY-3,oSpan=oBot-(oTop+16);
      line(l,oTop,r,oTop,grid);
      clip(oTop,oBot+1);
      if(cfg.osc==='rsi'&&ind.rsi){
        const oy=v=>oBot-(clamp(v,0,100)/100)*oSpan;
        line(l,oy(70),r,oy(70),down,.75,[3,3]);line(l,oy(50),r,oy(50),muted,.6,[2,4]);line(l,oy(30),r,oy(30),up,.75,[3,3]);
        plot(ind.rsi,oy,palette[0],1.45);
        ctx.restore();
        label('RSI (14)  '+prices(ind.rsi[at]),l+2,oTop+9,palette[0],'left',10,600);
        label('70',r+7,oy(70),muted,'left',9);label('30',r+7,oy(30),muted,'left',9);
      }else if(cfg.osc==='mfi'&&ind.mfi){
        const oy=v=>oBot-(clamp(v,0,100)/100)*oSpan;
        line(l,oy(80),r,oy(80),down,.75,[3,3]);line(l,oy(50),r,oy(50),muted,.6,[2,4]);line(l,oy(20),r,oy(20),up,.75,[3,3]);
        plot(ind.mfi,oy,vwapCol,1.45);
        ctx.restore();
        label('MFI (14)  '+prices(ind.mfi[at]),l+2,oTop+9,vwapCol,'left',10,600);
        label('80',r+7,oy(80),muted,'left',9);label('20',r+7,oy(20),muted,'left',9);
      }else if(cfg.osc==='macd'&&ind.macd){
        const vals=[...ind.macd.macd.slice(start,end),...ind.macd.signal.slice(start,end),...ind.macd.hist.slice(start,end)].filter(finite);
        const mx=Math.max(1e-6,...vals.map(Math.abs));
        const oy=v=>oTop+16+oSpan/2-(v/mx)*(oSpan/2);
        line(l,oy(0),r,oy(0),muted,.7,[2,3]);
        for(let i=start;i<end;i++){
          const hv=ind.macd.hist[i];if(!finite(hv))continue;
          rect(x(i)-cw/2,Math.min(oy(0),oy(hv)),cw,Math.max(1,Math.abs(oy(hv)-oy(0))),hv>=0?up:down,.55);
        }
        plot(ind.macd.macd,oy,palette[0],1.3);
        plot(ind.macd.signal,oy,palette[1],1.15);
        ctx.restore();
        label(`MACD (12,26,9)  ${prices(ind.macd.macd[at])}  ·  Sig ${prices(ind.macd.signal[at])}  ·  Hist ${finite(ind.macd.hist[at])?(ind.macd.hist[at]>=0?'+':'')+fmt(ind.macd.hist[at],2):'—'}`,l+2,oTop+9,palette[0],'left',10,600);
        label(fmt(mx,1),r+7,oTop+20,muted,'left',9);
      }else if(cfg.osc==='adx'&&ind.adx){
        const vals=[...ind.adx.adx.slice(start,end),...ind.adx.plusDi.slice(start,end),...ind.adx.minusDi.slice(start,end)].filter(finite);
        const mx=Math.max(45,...vals);
        const oy=v=>oBot-(clamp(v,0,mx)/mx)*oSpan;
        line(l,oy(25),r,oy(25),muted,.75,[3,3]);
        plot(ind.adx.plusDi,oy,up,1.05);
        plot(ind.adx.minusDi,oy,down,1.05);
        plot(ind.adx.adx,oy,palette[0],1.55);
        ctx.restore();
        label(`ADX (14)  ${prices(ind.adx.adx[at])}  ·  +DI ${prices(ind.adx.plusDi[at])}  ·  −DI ${prices(ind.adx.minusDi[at])}`,l+2,oTop+9,palette[0],'left',10,600);
        label('25',r+7,oy(25),muted,'left',9);
      }else ctx.restore();
    }
    if(pointed){
      line(x(at),top,x(at),baseY,muted,1,[3,4]);
      if(hover.y<=bottom){
        line(l,hover.y,r,hover.y,muted,1,[3,4]);
        badge(prices(pointed.price),hover.y,dark?'#526676':'#394b5b');
      }
      const pos=clamp(x(at),43,r-40);rect(pos-41,h-24,82,23,dark?'#47586b':'#314456');
      label(axisDate(b[0]),pos,h-12,'#fff','center',11);
    }
    const studies=item.lines.map((arr,j)=>({color:palette[j],label:cfg.ma+' '+cfg.lens[j],value:prices(arr[at])}));
    if(cfg.vwap&&ind?.vwap)studies.push({color:vwapCol,label:'VWAP20',value:prices(ind.vwap[at])});
    if(cfg.bb&&ind?.bb)studies.push({color:palette[0],label:'BB(20)',value:prices(ind.bb.upper[at])+'/'+prices(ind.bb.lower[at])});
    if(cfg.kc&&ind?.sqz)studies.push({color:palette[1],label:'SQZ',value:ind.sqz.on[at]?'ON':'OFF'});
    const range=axisDate(visible[0][0])+' — '+axisDate(lastBar[0])+'  ·  '+n+' bars';
    if(exporting){
      return {canvas:target,background:bg,range,studies,day:axisDate(b[0]),ohlc:b.slice(1,5).map(prices),up:b[4]>=b[1]};
    }
    $('legend').innerHTML=`<strong>${axisDate(b[0])}</strong>　${[1,2,3,4].map((k,i)=>`<span>${'OHLC'[i]} <b>${prices(b[k])}</b></span>`).join(' ')}`;
    $('xAverages').innerHTML=studies.map(s=>`<span style="color:${s.color}">${s.label} <b>${s.value}</b></span>`).join('');
    const mark=fills.get(at);
    const evList=barEvents.get(at);
    const evNote=evList?.length?`${evList[0].label}: ${evList[0].text}${evList.length>1?' (+'+(evList.length-1)+' more)':''}`:(barEvents.size?barEvents.size+' bars with events':'');
    const fillNote=cfg.marks?(mode==='demo'?'Fills · real data only':mark?'Bought '+mark.buy+' · sold '+mark.sell:fills.size?fills.size+' bars with fills':'No visible fills'):'';
    $('xBadge').textContent=[fillNote,cfg.events&&mode==='actual'?evNote:''].filter(Boolean).join(' · ');
    if(evList?.length)$('xBadge').title=evList.map(e=>`${e.date} · ${e.label}: ${e.text}`).join('\n');
    else $('xBadge').title='';
    $('xRange').textContent=range;
    canvas.setAttribute('aria-label',selected+' '+cfg.tf+' · '+b[0]+' · close '+prices(b[4]));
  }
  function draw(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;render()})}
  function position(date,end){
    cfg.tf='D';cfg.marks=true;period=0;
    const a=data[selected]||[],i=a.findIndex(b=>b[0]>=date),j=a.findLastIndex(b=>b[0]<=end);
    count=Math.max(65,j-i+31);offset=clamp(a.length-j-16,0,Math.max(0,a.length-count));paintControls();draw();
  }
  monochrome=!!cfg.mono;reset();new ResizeObserver(draw).observe(wrap);
  if(typeof document!=='undefined')document.addEventListener('breakouts-theme-change',()=>draw());
  else if(typeof window!=='undefined')window.addEventListener('breakouts-theme-change',()=>draw());
  return {draw,snapshot,position,setTrades(v){trades=v;draw()},plan(entry,stop){planning={id:id(),entry,stop};draw()}};
})();
if(typeof window!=='undefined'){window.proChart=ChartDesk;window.ChartDesk=ChartDesk;}
if(typeof document!=='undefined')document.dispatchEvent(new CustomEvent('bc-chart-ready'));
