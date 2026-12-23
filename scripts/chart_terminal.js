/* Chart workspace integration: metadata, compact stats, research tabs and saved trade plans. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const workspace=document.querySelector('.workspace');
  const right=document.querySelector('.panel.right');
  const header=document.querySelector('.charthead');
  const researchHeader=right?.querySelector('.researchHeader');
  const researchBody=$('researchBody');
  if(!workspace||!right||!header||!researchHeader||!researchBody)return;
  const symbol=()=>String($('symbol')?.textContent||'').trim();
  const metricRow=()=>{
    try{
      if(typeof metrics!=='undefined'&&Array.isArray(metrics))return metrics.find(x=>x.symbol===symbol())||null;
    }catch{}
    return null;
  };
  const metricValues=()=>{
    const out=new Map();
    $('metrics')?.querySelectorAll('.metric').forEach(node=>{
      const label=node.querySelector('small')?.textContent?.trim();
      const value=node.querySelector('b')?.textContent?.trim();
      if(label)out.set(label,value||'Not available');
    });
    return out;
  };
  function ensureHeader(){
    if(!$('t1ChartMeta')){
      const meta=document.createElement('div');meta.id='t1ChartMeta';meta.className='t1-chart-meta';
      const sector=document.createElement('span');sector.id='t1ChartSector';sector.className='t1-chart-sector';
      sector.textContent='Sector / industry not available';meta.append(sector);
      header.insertAdjacentElement('afterend',meta);
    }
    if(!$('t1RightOpen')){
      const b=document.createElement('button');
      b.type='button';b.id='t1RightOpen';b.className='t1-research-open';b.textContent='Research';
      b.setAttribute('aria-label','Open stock research panel');header.append(b);
    }
  }
  function ensureStats(){
    const metricsEl=$('metrics');
    const section=metricsEl?.closest('.section');
    if(!metricsEl||!section)return;
    const title=section.querySelector('h3');
    if(title)title.textContent='Chart stats';
    if(!$('t1ChartStats')){
      const stats=document.createElement('div');
      stats.id='t1ChartStats';stats.className='t1-chart-stats';
      section.insertBefore(stats,metricsEl);
    }
    if(!metricsEl.closest('details')){
      const details=document.createElement('details');
      details.className='t1-more-metrics';
      const summary=document.createElement('summary');
      summary.textContent='More technical metrics';
      details.append(summary);
      metricsEl.parentNode.insertBefore(details,metricsEl);
      details.append(metricsEl);
    }
  }
  function updateChartMeta(){
    const row=metricRow();
    const sector=$('t1ChartSector');
    if(sector){
      let source=row?.industry||row?.sector||'';
      if(!source){try{source=window.autoResearch?.sector?.(symbol())||''}catch{}}
      sector.textContent=source||'Not available';
      sector.title='Company sector / industry from the existing instrument reference';
    }
    const stats=$('t1ChartStats');
    if(stats){
      const values=metricValues();
      let structure='Not available';
      try{if(row&&typeof stage==='function')structure=stage(row)}catch{}
      if(structure==='Not available')structure=$('chips')?.querySelector('.stageChip')?.textContent?.trim()||structure;
      const items=[
        ['Structure',structure],
        ['RS',values.get('RS percentile')||'Not available'],
        ['RS change (21D)',values.get('RS change (21D)')||'Not available'],
        ['5D range',(()=>{try{const bars=window.T1ChartDesk?.getDailyBars?.()||[];const last=bars.slice(-5);if(last.length<5)return 'Not available';const lows=last.map(b=>Number(b[3])).filter(Number.isFinite),highs=last.map(b=>Number(b[2])).filter(Number.isFinite);if(lows.length!==5||highs.length!==5)return 'Not available';const lo=Math.min(...lows),hi=Math.max(...highs);return lo.toFixed(2)+' – '+hi.toFixed(2)}catch{return 'Not available'}})()],
        ['5D / prior 50D volume',values.get('Volume 5D/prior 50D')||'Not available'],
        ['Pivot gap',values.get('Pivot gap')||'Not available'],
        ['ADR20',values.get('ADR 20D')||'Not available']
      ];
      stats.replaceChildren();
      for(const [label,value] of items){
        const card=document.createElement('div');card.className='t1-chart-stat';
        const small=document.createElement('small');small.textContent=label;
        const strong=document.createElement('strong');strong.textContent=value||'Not available';
        card.append(small,strong);stats.append(card);
      }
    }
  }
  function ensureResearchTabs(){
    const tabs=right.querySelector('.researchTabs');
    const notes=$('researchNotes');
    const setup=$('researchSetup');
    if(!tabs||!notes)return;
    const finance=tabs.querySelector('[data-research="finance"]');
    const story=tabs.querySelector('[data-research="story"]');
    const add=(key,label,paneId)=>{
      if(!tabs.querySelector('[data-research="'+key+'"]')){
        const b=document.createElement('button');
        b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-selected','false');
        b.setAttribute('aria-controls',paneId);b.dataset.research=key;b.textContent=label;tabs.append(b);
      }
    };
    const legacyPlanTab=tabs.querySelector('[data-research="plan"]');
    if(legacyPlanTab&&!legacyPlanTab.dataset.t1Moved){
      const slot=document.createElement('div');slot.className='t1-swing-plan-slot';
      legacyPlanTab.textContent='Open existing Swing Plan';
      legacyPlanTab.setAttribute('aria-label','Open existing Swing Plan workspace');
      legacyPlanTab.classList.add('t1-swing-plan-open');
      legacyPlanTab.dataset.t1Moved='1';
      slot.append(legacyPlanTab);notes.append(slot);
      legacyPlanTab.addEventListener('click',()=>{notes.hidden=true;$('researchConcall').hidden=true;});
    }
    add('trade','Trade Plan','researchNotes');
    add('concall','AI Concall','researchConcall');
    if(!$('researchConcall')){
      const pane=document.createElement('section');
      pane.id='researchConcall';pane.setAttribute('role','tabpanel');pane.hidden=true;
      pane.innerHTML='<div id="t1ConcallMount"><p class="muted">Select AI Concall to check source transcript coverage.</p></div>';
      researchBody.append(pane);
    }
    notes.hidden=true;notes.style.removeProperty('display');
    if(setup&&!setup.dataset.t1Moved){
      const details=document.createElement('details');
      details.className='researchDetails t1-plan-setup';
      const summary=document.createElement('summary');summary.textContent='Setup evidence';
      details.append(summary);
      setup.hidden=false;setup.style.removeProperty('display');setup.removeAttribute('role');setup.dataset.t1Moved='1';
      details.append(setup);notes.append(details);
    }
    if(!$('t1PlanFields')){
      const fields=document.createElement('div');
      fields.id='t1PlanFields';fields.className='t1-plan-fields';
      fields.innerHTML='<div class="notegrid"><label>Target<input id="t1Target" type="number" min="0" step=".01" placeholder="Target price"></label><label>Risk amount<input id="t1RiskAmount" type="number" min="0" step=".01" placeholder="₹ risk budget"></label></div><div class="t1-plan-quantity"><div><small>Position quantity</small><strong id="t1Quantity">Not available</strong></div><p id="t1QuantityBasis">Enter a valid entry, stop and risk budget. Whole-share sizing = floor(risk budget ÷ absolute entry/stop difference); fees and slippage are excluded.</p></div><button type="button" id="t1SavePlan" class="primary">Save trade plan</button><span id="t1PlanSaved" class="muted" role="status"></span>';
      const save=$('saveNote');
      if(save)notes.insertBefore(fields,save);else notes.append(fields);
    }
    if(!$('t1ResearchControls')){
      const controls=document.createElement('div');controls.id='t1ResearchControls';controls.className='t1-research-controls';
      const label=document.createElement('span');label.textContent='Stock research';
      const close=document.createElement('button');close.type='button';close.id='t1RightClose';close.textContent='Close panel';
      controls.append(label,close);researchHeader.insertBefore(controls,researchHeader.firstChild);
    }
    const paneMap={finance:$('researchFinance'),story:$('researchStory'),trade:notes,concall:$('researchConcall')};
    let activeTab='finance';
    function setTab(key){
      if(key==='trade')tabs.querySelector('[data-research="finance"]')?.click();
      activeTab=key;
      for(const [name,pane] of Object.entries(paneMap))if(pane)pane.hidden=name!==key;
      tabs.querySelectorAll('[data-research]').forEach(b=>{
        const active=b.dataset.research===key;
        b.setAttribute('aria-selected',String(active));
      });
      if(key==='trade')loadPlan();
      if(key==='concall')renderConcall();
    }
    function renderConcall(){
      const mount=$('t1ConcallMount'),sym=symbol();
      if(!mount)return;
      mount.replaceChildren();
      const snap=window.BC?.snapshot?.();
      if(snap?.mode==='demo'||$('rightSub')?.textContent==='Synthetic research example'){
        const p=document.createElement('p');p.className='muted';p.textContent='Not available in demo mode. Switch to verified EOD data; transcript coverage is issuer- and quarter-specific.';mount.append(p);return;
      }
      if(!sym){const p=document.createElement('p');p.className='muted';p.textContent='Not available: no stock is selected.';mount.append(p);return;}
      if(typeof window.renderConcallPanel!=='function'){
        const p=document.createElement('p');p.className='muted';p.textContent='Not available: the source-linked concall panel did not load.';mount.append(p);return;
      }
      const storyButton=tabs.querySelector('[data-research="story"]');
      if(storyButton)storyButton.click(); // callReview requires its existing Business/story context.
      for(const [name,pane] of Object.entries(paneMap))if(pane)pane.hidden=name!=='concall';
      tabs.querySelectorAll('[data-research]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.research==='concall')));
      activeTab='concall';
      window.renderConcallPanel(mount,sym,false);
    }
    tabs.addEventListener('click',event=>{
      const b=event.target.closest('[data-research]');
      if(!b)return;
      const key=b.dataset.research;
      if(key==='concall'){renderConcall();return;}
      if(!['finance','story','trade'].includes(key))return;
      setTab(key);
    });
    function updateQuantity(){
      const entry=Number($('entry')?.value),stop=Number($('stop')?.value),risk=Number($('t1RiskAmount')?.value);
      const out=$('t1Quantity'),basis=$('t1QuantityBasis');
      if(!out)return;
      if(!Number.isFinite(entry)||entry<=0||!Number.isFinite(stop)||stop<=0||entry===stop||!Number.isFinite(risk)||risk<=0){
        out.textContent='Not available';
        if(basis)basis.textContent='Enter positive entry and stop prices (not equal) and a positive ₹ risk budget. Whole-share sizing excludes fees and slippage.';
        return;
      }
      const perShare=Math.abs(entry-stop),quantity=Math.floor(risk/perShare);
      out.textContent=quantity.toLocaleString('en-IN')+' shares';
      if(basis)basis.textContent='₹'+perShare.toFixed(2)+' risk/share × '+quantity.toLocaleString('en-IN')+' shares = ₹'+(perShare*quantity).toFixed(2)+' planned risk; floor sizing, before fees/slippage.';
    }
    ['entry','stop','t1RiskAmount'].forEach(id=>$(id)?.addEventListener('input',updateQuantity));
    updateQuantity();
    $('t1SavePlan')?.addEventListener('click',()=>{
      const sym=symbol(),msg=$('t1PlanSaved');
      if(!sym){if(msg)msg.textContent='Select a stock before saving.';return;}
      const payload={
        symbol:sym,entry:$('entry')?.value||'',stop:$('stop')?.value||'',
        target:$('t1Target')?.value||'',riskAmount:$('t1RiskAmount')?.value||'',
        notes:$('notes')?.value||'',updatedAt:new Date().toISOString()
      };
      try{
        localStorage.setItem('t1-trade-plan-v1:'+encodeURIComponent(sym),JSON.stringify(payload));
        $('saveNote')?.click();
        if(msg)msg.textContent='Trade plan saved locally · '+new Date(payload.updatedAt).toLocaleString();
      }catch{if(msg)msg.textContent='Could not save this plan in browser storage.';}
    });
    function loadPlan(){
      const sym=symbol();if(!sym)return;
      try{
        const p=JSON.parse(localStorage.getItem('t1-trade-plan-v1:'+encodeURIComponent(sym))||'null');
        $('t1Target').value=p?.target||'';
        $('t1RiskAmount').value=p?.riskAmount||'';
        updateQuantity();
        $('t1PlanSaved').textContent=p?.updatedAt?'Saved locally · '+new Date(p.updatedAt).toLocaleString():'';
      }catch{$('t1PlanSaved').textContent='Saved plan could not be read.';}
    }
    right.dataset.t1TabsReady='1';
    right._t1SetTab=setTab;
    right._t1RenderConcall=renderConcall;
    right._t1LoadPlan=loadPlan;
    if(finance&&story){finance.setAttribute('aria-selected','true');}
  }
  function ensureRightControls(){
    let handle=$('t1RightResize');
    if(!handle){
      handle=document.createElement('div');handle.id='t1RightResize';handle.setAttribute('role','separator');
      handle.setAttribute('aria-orientation','vertical');handle.setAttribute('aria-label','Resize research panel');
      right.insertBefore(handle,right.firstChild);
    }
    let width=300;
    try{const saved=Number(localStorage.getItem('t1-right-width-v1'));if(Number.isFinite(saved)&&saved>=280&&saved<=560)width=saved;}catch{}
    workspace.style.setProperty('--t1-right-width',width+'px');
    const initiallyHidden=workspace.classList.contains('bc-hide-right')||workspace.classList.contains('t1-right-collapsed');
    workspace.classList.toggle('t1-right-collapsed',initiallyHidden);
    workspace.classList.toggle('bc-hide-right',initiallyHidden);
    let dragging=false,startX=0,startWidth=width;
    handle.addEventListener('pointerdown',e=>{
      if(innerWidth<=760)return;
      dragging=true;startX=e.clientX;startWidth=right.getBoundingClientRect().width;
      try{handle.setPointerCapture?.(e.pointerId)}catch{}document.body.style.userSelect='none';e.preventDefault();
    });
    handle.addEventListener('pointermove',e=>{
      if(!dragging)return;
      const max=Math.max(320,Math.min(560,innerWidth-480));
      const next=Math.max(280,Math.min(max,startWidth+(startX-e.clientX)));
      workspace.style.setProperty('--t1-right-width',next+'px');
    });
    const end=()=>{
      if(!dragging)return;dragging=false;document.body.style.userSelect='';
      const value=Math.round(right.getBoundingClientRect().width);
      try{localStorage.setItem('t1-right-width-v1',String(value));}catch{}
    };
    handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
    function close(){
      if(innerWidth<=760){workspace.dataset.mobile='chart';return;}
      workspace.removeAttribute('data-mobile');workspace.classList.add('t1-right-collapsed','bc-hide-right');
      try{localStorage.setItem('bc-chart-right-hidden','1')}catch{}
    }
    function open(){
      workspace.classList.remove('t1-right-collapsed','bc-hide-right');
      try{localStorage.setItem('bc-chart-right-hidden','0')}catch{}
      if(innerWidth<=760){workspace.dataset.mobile='research';return;}
      workspace.removeAttribute('data-mobile');
    }
    $('t1RightClose')?.addEventListener('click',close);
    $('t1RightOpen')?.addEventListener('click',open);
    // Delegated fallback keeps the panel controls reliable if a research-tab render replaces their nodes.
    document.addEventListener('click',event=>{
      if(event.target.closest?.('#t1RightClose')) close();
      else if(event.target.closest?.('#t1RightOpen')) open();
    },true);
    window.addEventListener('resize',()=>{if(innerWidth>760)workspace.removeAttribute('data-mobile');else if(!workspace.dataset.mobile)workspace.dataset.mobile='chart';});
    if(innerWidth>760)workspace.removeAttribute('data-mobile');
    new MutationObserver(()=>{
      if(innerWidth>760&&workspace.dataset.mobile==='chart')workspace.removeAttribute('data-mobile');
      const hidden=workspace.classList.contains('bc-hide-right');
      if(workspace.classList.contains('t1-right-collapsed')!==hidden)workspace.classList.toggle('t1-right-collapsed',hidden);
    }).observe(workspace,{attributes:true,attributeFilter:['data-mobile','class']});
  }
  document.addEventListener('click',event=>{
    const mobileButton=event.target.closest?.('.mobiletabs [data-mobile]');
    if(mobileButton&&innerWidth>760){
      event.preventDefault();event.stopImmediatePropagation();workspace.removeAttribute('data-mobile');
    }
  },true);
    ensureHeader();ensureStats();ensureResearchTabs();ensureRightControls();
  updateChartMeta();
  let lastPlanSymbol=symbol();
  right._t1LoadPlan?.();
  let scheduled=false;
  const refresh=()=>{
    if(scheduled)return;scheduled=true;
    requestAnimationFrame(()=>{
      scheduled=false;updateChartMeta();
      const currentSymbol=symbol();
      if(currentSymbol!==lastPlanSymbol){lastPlanSymbol=currentSymbol;if(right._t1LoadPlan)right._t1LoadPlan();if(right._t1RenderConcall&&right.querySelector('[data-research="concall"][aria-selected="true"]'))right._t1RenderConcall();}
    });
  };
  for(const id of ['symbol','rightSub','chips','metrics']){
    const node=$(id);if(node)new MutationObserver(refresh).observe(node,{childList:true,subtree:true,characterData:true});
  }
  document.addEventListener('bc-ctx-change',refresh);
  document.addEventListener('prices-active',refresh);
  document.addEventListener('prices-ready',refresh);
  if(workspace.dataset.mobile!=='research'&&innerWidth<=760)workspace.dataset.mobile='chart';
})();
