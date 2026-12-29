// Inside the stock research controller. Each tab owns its request lifecycle.
const callReview=(()=>{
  const kit=callInsights(),notes=new Map();
  const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
  let indexTask,expires=0,health='Open a company in Business to check coverage.';
  async function request(url,max){
    const res=await fetch(url,{cache:'no-cache',referrerPolicy:'no-referrer',credentials:'omit',signal:AbortSignal.timeout(12000)});
    if(!res.ok)throw Error('No file');
    const body=await res.text();
    if(body.length>max)throw Error('Invalid file');
    return body;
  }
  function catalog(reload){
    if(!reload&&indexTask&&Date.now()<expires)return indexTask;
    expires=Date.now()+1800000;
    indexTask=(async()=>{
      const cache=window.autoResearch?.reportCache,key='report:1:concall-catalog';
      const good=d=>(d?.schema===1||d?.schema===2)&&/^[0-9a-f]{40}$/.test(d.rev)&&d.companies&&typeof d.companies==='object'&&
        typeof d.checked==='string'&&Number.isFinite(Date.parse(d.checked));
      let data;
      try{
        data=JSON.parse(await request('./data/concall-index.json',12500000));
        if(!good(data))throw Error('Bad index');
        if(cache)cache(key,data).catch(()=>{});
      }catch{
        data=cache?await cache(key).catch(()=>null):null;
        if(!good(data)){expires=0;health='No call directory available.';return null}
        data.retained=true;
      }
      const values=Object.values(data.companies).filter(Array.isArray);
      const publishedCount=Number.isFinite(data.summary_count)?data.summary_count:
        values.reduce((sum,a)=>sum+a.filter(r=>r?.note_url||r?.note).length,0);
      if(data.schema===2||data.summary_mode==='external_published_only'){
        health=values.length+' companies · '+publishedCount+' published external summaries · '+
          (data.retained?'saved ':'checked ')+data.checked.slice(0,10)+
          (data.ai_status?.status==='not_used'?' · external published summaries only':'');
      }else{
        health=values.length+' companies · '+values.filter(a=>a.some(r=>r?.report?.evidence?.length)).length+
          ' with direct excerpts · '+values.filter(a=>a.some(r=>r?.report?.ai?.version===1||r?.report?.ai?.version===2)).length+' with AI briefs · '+
          values.filter(a=>a.some(r=>r?.note)).length+' with third-party notes · '+
          (data.retained?'saved ':'checked ')+data.checked.slice(0,10)+
          (data.ai_status?.status==='not_configured'?' · AI key not configured':'');
      }
      return data;
    })();
    return indexTask;
  }
  async function secondary(path,item){
    if(!path)return null;
    if(notes.has(path))return notes.get(path);
    try{
      const md=await request('https://raw.githubusercontent.com/prasoonvj-del/concalls/'+path,200000);
      const rows=md.length<=75000?kit.secondary(md,item):[];
      const payload={text:md.trim(),rows};
      if(payload.text)notes.set(path,payload);
      if(notes.size>50)notes.delete(notes.keys().next().value);
      return payload.text?payload:null;
    }catch{return null}
  }
  function goalRows(slot,items,sym,record){
    slot.replaceChildren();
    const seen=new Set();
    for(const item of items){
      const goals=kit.primary(item,sym)?.goals||[];
      for(const g of goals){
        const v=kit.check(g,item,record,today());
        const id=[g.metric,g.end,g.basis,g.span,g.low,g.high].join('|');
        if(!v||seen.has(id))continue;
        seen.add(id);
        const row=e('div',undefined,'promiseRow');
        const unit=g.metric==='revenue'?' cr':'%',prefix=g.metric==='revenue'?'₹':'';
        const target=prefix+g.low+(g.high==null?'':'–'+g.high)+unit;
        row.append(e('strong',kit.metrics[g.metric]+' · '+target+' · '+v.state));
        row.append(e('small',g.basis+' · '+(g.span==='year'?'Year':'Quarter')+' ending '+g.end));
        refLink(row,item.period+' · '+g.speaker+' · p. '+g.page,kit.original(item,sym)+'#page='+g.page);
        if(Number.isFinite(v.value)){
          row.append(e('p','Reported '+prefix+fmt(v.value,2)+unit+' · filed '+v.filed));
          refLink(row,'Result filing',v.source);
        }
        slot.append(row);
      }
    }
    if(!seen.size)slot.append(e('p','No comparable target identified. Only explicit, dated revenue or net margin targets with a matching reporting basis can be checked.'));
  }
  function view(host,sym,refresh=false){
    const active=()=>host.isConnected&&selected===sym&&mode==='actual'&&tab==='story';
    const section=e('section',undefined,'callsReview');
    host.replaceChildren(section);
    const heading=e('div',undefined,'callHeading');
    heading.append(e('h3','Concall review'));section.append(heading);
    const status=e('p','Checking transcript coverage…','reportSource');status.setAttribute('role','status');section.append(status);
    const current=()=>active()&&section.isConnected;
    const businessData=reports.load(sym,'fund');
    catalog(refresh).then(data=>{
      if(!current())return;
      if(!data){
        status.remove();noticeRow(section,'Call analysis unavailable. Filing links are below.',()=>view(host,sym,true));return;
      }
      const items=Array.isArray(data.companies[sym])?data.companies[sym].filter(r=>kit.entry(r,today())).slice(0,6):[];
      if(!items.length){
        status.textContent='No indexed call for '+sym+' as of '+data.checked.slice(0,10)+'. See available filings below.';return;
      }
      const picker=e('select');picker.setAttribute('aria-label','Choose earnings call');
      for(const [idx,r] of items.entries()){
        const o=e('option',r.period);o.value=String(idx);picker.append(o);
      }
      heading.append(picker);
      const body=e('div'),score=e('details',undefined,'callChecks'),targets=e('div');
      score.append(e('summary','Targets vs reported results'),targets);
      section.append(body,score);
      const evaluate=()=>{if(current())goalRows(targets,items,sym,qRecords.get(sym))};
      evaluate();businessData.then(evaluate);
      let turn=0;
      async function draw(){
        const token=++turn;
        const item=items[Number(picker.value)||0],primary=kit.primary(item,sym),path=kit.notePath(item,data.rev);
        status.textContent=(data.retained?'Saved index · ':'')+'Filed '+item.date+' · ';
        refLink(status,'Transcript',kit.original(item,sym));
        body.replaceChildren();
        function paint(rows,fromPDF){
          const container=e('div',undefined,fromPDF?'directCall':'externalCall');
          const caption=e('p',fromPDF?'Management excerpts · automated selection':'Third-party AI notes · Market Desk · verify against the transcript','reportSource');
          if(!fromPDF){
            if(typeof item.note_model==='string'&&item.note_model)caption.append(document.createTextNode(' · '+item.note_model));
            caption.append(document.createTextNode(' · '));
            caption.append(document.createTextNode('Published call summary'));
          }
          container.append(caption);
          if(!fromPDF){
            if(Array.isArray(item.note_unverified)&&item.note_unverified.length){
              container.append(e('p','Provider flagged '+item.note_unverified.length+' unverified figure(s): '+item.note_unverified.slice(0,5).join(', '),'reportSource'));
            }
            if(Array.isArray(item.note_metrics_unchecked)&&item.note_metrics_unchecked.length){
              container.append(e('p','Unchecked metrics: '+item.note_metrics_unchecked.slice(0,5).join(', '),'reportSource'));
            }
          }
          for(const x of rows){
            const line=e('div',undefined,'callFact');
            line.append(e('b',kit.topics[x.topic]),e('p',x.text));
            if(fromPDF)refLink(line,x.speaker+' · PDF p. '+x.page,kit.original(item,sym)+'#page='+x.page);
            container.append(line);
          }
          return container;
        }
        if(primary)body.append(paint(primary.evidence,true));
        const ai=item.report?.ai;
        if(ai&&(ai.version===1||ai.version===2)&&ai.source_sha256===item.report.sha){
          const brief=e('details',undefined,'callAi');
          brief.append(e('summary','AI research brief · '+(ai.model||'OpenAI')+' · source-verified transcript'));
          brief.append(e('p',ai.summary,'reportSource'));
          const groups=ai.version===2?[
            ['Management commentary','commentary'],['Financial highlights','financials'],['Capex & execution','execution'],
            ['Guidance & outlook','guidance'],['Positives','positives'],['Risks','risks'],['Analyst Q&A','qa'],['What to monitor','watchlist']
          ]:[
            ['Positives','positives'],['Risks','risks'],['Capex & execution','execution'],
            ['Management guidance','guidance'],['Analyst Q&A','qa'],['What to monitor','watchlist']
          ];
          for(const [label,key] of groups){
            const entries=Array.isArray(ai[key])?ai[key]:[];
            if(!entries.length)continue;
            const block=e('div',undefined,'callAiGroup');
            block.append(e('h4',label));
            for(const item of entries){
              const line=e('div',undefined,'callFact');
              line.append(e('p',item.text));
              if(Number.isInteger(item.page)&&item.page>0)
                refLink(line,(item.speaker||'Transcript')+' · PDF p. '+item.page,kit.original(items[Number(picker.value)||0],sym)+'#page='+item.page);
              block.append(line);
            }
            brief.append(block);
          }
          const stamp=e('p','Generated '+(ai.generated_at||'')+' · verify cited passages in the original transcript.','reportSource');
          brief.append(stamp);
          body.append(brief);
        }
        const wait=e('p','Checking the research note…','reportSource');
        if(!primary)body.append(wait);
        const noteData=await secondary(path,item);
        if(token!==turn||!current())return;
        wait.remove();
        const rows=noteData?.rows||[];
        if(rows.length){
          if(primary){
            const more=e('details');
            more.append(e('summary','Third-party interpretation & follow-up'),paint(rows,false));body.append(more);
          }else body.append(paint(rows,false));
        }
        if(noteData?.text){
          const full=e('details',undefined,'callFullWrap');
          if(!primary)full.open=true;
          full.append(e('summary','Read full published summary'+(item.note_model?' · '+item.note_model:'')));
          const meta=e('p','Published summary · verify figures against the official transcript.','reportSource');
          // external repo link removed from UI; notice kept in NOTICE.md
          const pre=e('pre',noteData.text,'callFullNote');
          full.append(meta,pre);
          body.append(full);
        }else if(!primary){
          if(path)noticeRow(body,'The research note did not load. The transcript is linked above.',draw);
          else body.append(e('p','Official filing linked above. No published AI summary is indexed for this call yet.'));
        }
      }
      picker.onchange=draw;draw();
    });
  }
  return {view,health:()=>health,refresh:()=>catalog(false)};
})();
window.callReview=callReview;
window.concallStatus=callReview.health;
window.refreshCallIndex=callReview.refresh;
