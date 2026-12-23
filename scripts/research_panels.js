// Runs inside the existing research controller. Render local facts independently of
// optional network responses and keep third-party sites outside the terminal.
function researchBar(title,sym,business=false){
  const bar=e('div',undefined,'reportRow'),link=e('a',business?'TradingView profile ↗':'TradingView ↗');
  link.href='https://www.tradingview.com/symbols/NSE-'+encodeURIComponent(sym)+'/'+(business?'':'financials-overview/');
  link.target='_blank';link.rel='noopener noreferrer';
  link.setAttribute('aria-label',sym+(business?' company profile':' financials')+' on TradingView, opens in a new tab');
  bar.append(e('b',title),link);
  return bar;
}
function noticeRow(parent,text,action){
  const line=e('div',undefined,'reportNotice');
  line.append(e('span',text));
  if(action){
    const b=e('button','Retry');b.type='button';b.onclick=action;line.append(b);
  }
  parent.append(line);
}
function reportCard(parent,render,title){
  const part=e('div');
  try{render(part)}
  catch{part.replaceChildren();noticeRow(part,title+' unavailable.')}
  if(part.childElementCount)parent.append(part);
}
function reportStamp(record,kind){
  if(!record)return '';
  if(kind==='annual')return Number.isInteger(record.latest)&&Array.isArray(record.rows)&&record.rows.length?String(record.latest):'';
  return /^\d{4}-\d{4}$/.test(record.year)&&Array.isArray(record.items)&&record.items.length?record.year:'';
}
// Each request is bound to its original symbol, tab and mount. A late response
// cannot replace the next company's figures or revive a dismissed tab.
function loadReport(host,sym,kind,render){
  const annual=kind==='annual',section=annual?'finance':'story',map=annual?annualCache:activityCache;
  const name=annual?'Annual statements':'Business profile';
  const key='report:1:'+kind+':'+sym;
  let attempt=0;
  async function refresh(force=false){
    const run=++attempt;
    const active=()=>run===attempt&&selected===sym&&mode==='actual'&&tab===section&&host.isConnected;
    if(!active())return;
    if(force)map.delete(sym);
    host.replaceChildren();
    const body=e('div'),line=e('div');
    line.setAttribute('role','status');
    host.append(body,line);
    const retry=()=>refresh(true);
    let loading=true;
    const pending=setTimeout(()=>{
      if(active()&&loading)noticeRow(line,'Checking '+name.toLowerCase()+'…');
    },400);
    let saved=null;
    function paint(record){
      try{
        const fragment=e('div');
        if(!render(fragment,record)||!fragment.childElementCount)return false;
        body.replaceChildren(fragment);return true;
      }catch{return false}
    }
    const cache=window.autoResearch?.reportCache;
    function showSaved(x){
      if(!active()||!loading||x?.symbol!==sym||!reportStamp(x?.record,kind)||!paint(x.record))return;
      saved=x;
      clearTimeout(pending);
      line.replaceChildren();
      noticeRow(line,'Saved copy · '+x.date+' · Checking for updates…');
    }
    if(cache)cache(key).then(showSaved).catch(()=>{});
    let fresh=null;
    try{fresh=await (annual?annualLoad(sym):activityLoad(sym))}catch{}
    if(!active()){clearTimeout(pending);return}
    if(!fresh&&!saved&&cache){
      try{showSaved(await Promise.race([cache(key),new Promise(ok=>setTimeout(ok,400))]))}catch{}
    }
    loading=false;clearTimeout(pending);
    if(!active())return;
    line.replaceChildren();
    if(reportStamp(fresh,kind)&&reportStamp(fresh,kind)>=reportStamp(saved?.record,kind)&&paint(fresh)){
      const date=new Date(Date.now()+19800000).toISOString().slice(0,10);
      if(cache)cache(key,{symbol:sym,date,record:fresh}).catch(()=>{});
      return;
    }
    if(saved)noticeRow(line,'Saved copy · '+saved.date+' · Refresh unavailable.',retry);
    else noticeRow(line,name+' unavailable for '+sym+'.',retry);
  }
  refresh();
}
function refLink(container,label,url){
  const a=e('a',label+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';
  container.append(a);
}
const deskLink='https://vs916491-maker.github.io/NSE-fundamentals-desk/';
function deskCredit(host,item,label){
  const p=e('p',undefined,'reportSource');
  p.append(document.createTextNode((item.saved?'Saved copy · ':'')+label+' · '));
  refLink(p,'Fundamentals Desk',deskLink);
  if(item.url){p.append(document.createTextNode(' · '));refLink(p,'NSE filing',item.url)}
  host.append(p);
}
function archiveBlock(title){
  const details=e('details',undefined,'legacyResearch');
  details.append(e('summary',title+' · MCapital · '+mcDate));
  return details;
}
function profileReport(overview,sym){
  const profile=e('div'),activities=e('div');
  overview.append(profile,activities);
  function paint(){
    if(!overview.isConnected||sym!==selected||mode!=='actual')return;
    const record=reports.profiles.get(sym);
    const company=qRecords.get(sym)?.name||mcFull.m[sym]?.[0]||referenceMaster[sym]?.name;
    const sector=record?.industry||instrumentMaster[sym]?.industry||window.autoResearch?.sector(sym)||referenceMaster[sym]?.sector;
    profile.replaceChildren(e('p',[company,sector].filter(Boolean).join(' · '),'storyMeta'));
    if(record){
      profile.append(e('p',record.description));
      deskCredit(profile,record,'Third-party overview · checked '+record.checked);
    }
    activities.hidden=!!record;
  }
  paint();
  reports.load(sym,'profiles').then(paint);
  loadReport(activities,sym,'profile',(parent,record)=>{
    parent.append(e('p',record.year+' · Reported activities','storyMeta'));
    for(const item of record.items)parent.append(e('p',item.description+(item.share?' · '+item.share+'% of turnover':'')));
    const credit=e('p',undefined,'annualCredit');
    refLink(credit,'BRSR dataset',activityRootLink+encodeURIComponent(sym)+'.json');
    credit.append(document.createTextNode(' · '));refLink(credit,'CC BY 4.0',annualLicense);
    credit.append(document.createTextNode(' · Automatically extracted. Verify the original filing.'));
    parent.append(credit);return true;
  });
}
function resultsReadout(parent,q){
  const x=qStats(q);
  const box=e('section',undefined,'filingBrief');
  box.append(e('b','Quarter ended '+x.row.end+' · '+q.basis));
  const direction=(v,label)=>label+(v===0?' was flat':v>0?' rose ':' fell ')+(v===0?'':fmt(Math.abs(v),1)+'%');
  const lines=[];
  if(qNum(x.sales)&&qNum(x.pat))lines.push(direction(x.sales,'Revenue')+' and '+direction(x.pat,'net profit')+' year over year.');
  else lines.push('Revenue ₹'+fmt(x.row.revenue,1)+' cr · Net profit ₹'+fmt(x.row.pat,1)+' cr.');
  if(qNum(x.margin)&&qNum(x.marginYoY))lines.push('Net margin '+fmt(x.margin,1)+'% ('+(x.marginYoY>0?'+':'')+fmt(x.marginYoY,1)+' pp YoY).');
  box.append(e('p',lines.join(' ')));
  deskCredit(box,q,'Calculated from results · filed '+q.filed);
  parent.append(box);
}
function businessReadout(host,sym){
  const update=()=>{
    if(!host.isConnected||mode!=='actual'||selected!==sym||tab!=='story')return;
    const q=qRecords.get(sym);host.replaceChildren();
    if(q?.automatic)resultsReadout(host,q);
  };
  update();reports.load(sym,'fund').then(update);
}
function ownershipBlock(parent,sym){
  function paint(){
    if(!parent.isConnected||mode!=='actual'||selected!==sym||tab!=='finance')return;
    const rec=reports.owners.get(sym);
    if(!rec)return;
    parent.replaceChildren();
    const card=mcPanel(parent,'Shareholding · '+rec.qe);
    const rows=[];
    for(const [key,label] of [['promoter','Promoter'],['fii','FII'],['dii','DII'],['mf','Mutual funds'],['public','Public']]){
      const v=rec.values[key];if(!v)continue;
      rows.push([label,fmt(v[0],2)+'%',qNum(v[1])?(v[1]>0?'+':'')+fmt(v[1],2)+' pp':'—']);
    }
    card.append(mcTable(['Holder','Reported','QoQ change'],rows));
    card.append(e('p','Categories overlap. Changes are in percentage points.','reportSource'));
    deskCredit(card,rec,'Filed '+rec.filed);
  }
  paint();reports.ownership().then(paint);
}
function companyReports(host,sym){
  const auto=e('div'),native=e('div',undefined,'companyReports');
  host.append(auto,native);
  window.autoResearch?.panel(auto,sym,'finance');
  native.append(researchBar(sym+' financials',sym));
  const figures=e('div'),holders=e('div'),pledge=e('div'),announcements=e('div'),annual=e('div',undefined,'annualReport');
  const archive=archiveBlock('Reference tables');
  native.append(figures,holders,pledge,announcements,annual,archive);
  const referenceQ=e('div'),ref=e('div');archive.append(referenceQ,ref);
  for(const [render,title] of [[mcSummary,'Key metrics'],[mcOwnership,'Shareholding'],[mcValuation,'Valuations'],[mcStatements,'Reported statements']])
    reportCard(ref,m=>render(m,sym),title);
  archive.hidden=!ref.childElementCount;
  function paint(checking){
    if(!host.isConnected||selected!==sym||tab!=='finance'||mode!=='actual')return;
    const q=qRecords.get(sym),open=figures.querySelector('details[open]')?.className;
    figures.replaceChildren();
    if(q?.automatic){
      resultsReadout(figures,q);
      const original=reports.exportQuarters.get(sym);
      if(original&&!referenceQ.childElementCount){
        reportCard(referenceQ,element=>qRender(element,sym,original),'Archived quarters');
        archive.hidden=false;
      }
      if(original?.rows[0]?.end===q.rows[0].end&&['revenue','pat'].some(key=>{
        const a=original.rows[0][key],b=q.rows[0][key];
        return qNum(a)&&qNum(b)&&Math.abs(a-b)>Math.max(1,Math.abs(b)*.10);
      }))figures.append(e('p','Revenue or profit differs from the dated export by over 10%. Check the reporting basis and linked filing.','qCaution'));
      const quote=reports.price(sym);
      const grid=e('div',undefined,'mcMetricGrid');
      for(const [label,val,digits,suffix] of [['Trailing EPS',q.eps,2,''],['Est. P/E',quote.pe,1,'×'],['Est. market cap (₹ cr)',quote.cap,0,'']]){
        if(!qNum(val))continue;
        const item=e('div');item.append(e('small',label),e('b',fmt(val,digits)+suffix));grid.append(item);
      }
      if(grid.childElementCount){
        figures.append(grid,e('p','Four quarters through '+q.rows[0].end+(quote.date?' · Close '+quote.date+' · Filing-based estimates, subject to share changes.':''),'reportSource'));
      }
    }else if(q?.mc){
      figures.append(e('p',(checking?'Checking filings · ':'No newer usable filing loaded · ')+'MCapital reference '+q.filed,'reportSource'));
    }
    if(q?.rows?.length)reportCard(figures,mount=>qRender(mount,sym),'Quarterly results');
    else if(!checking)noticeRow(figures,'No quarterly figures for '+sym+' in the current dataset.');
    if(open)for(const item of figures.querySelectorAll('details'))if(item.className===open)item.open=true;
    if(!checking&&(q?.saved||!q?.automatic)){
      const refresh=e('button','Check filings again','filingRetry');
      refresh.type='button';refresh.onclick=()=>{refresh.disabled=true;reports.load(sym,'fund',true).then(()=>paint(false))};
      figures.append(refresh);
    }
  }
  paint(true);reports.load(sym,'fund').then(()=>paint(false));
  ownershipBlock(holders,sym);
  function paintPledge(){
    if(!host.isConnected||selected!==sym||tab!=='finance'||mode!=='actual')return;
    pledge.replaceChildren();
    const mc=window.BC?.getMcapitalData?.()||{},row=mc.pledge?.[sym];
    if(Array.isArray(row)&&Number.isFinite(Number(row[1]))){
      const card=e('div',undefined,'mcPanel');
      card.append(e('h4','Promoter pledge · '+String(row[0]||'date unavailable')));
      card.append(e('p',fmt(Number(row[1]),2)+'% of promoter stake'+(Number.isFinite(Number(row[2]))?' · '+fmt(Number(row[2]),2)+'% of total share capital':'')));
      card.append(e('p','MCapital reference snapshot · '+String(mcDate||'as-of date unavailable')+' · Verify against the official exchange filing.','reportSource'));
      const link=e('a','NSE shareholding-pattern filings ↗');link.href='https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern';link.target='_blank';link.rel='noopener noreferrer';card.append(link);
      pledge.append(card);
    }else noticeRow(pledge,'Promoter pledge: Not available in the current reference snapshot.');
  }
  function paintAnnouncements(){
    if(!host.isConnected||selected!==sym||tab!=='finance'||mode!=='actual')return;
    announcements.replaceChildren();
    const mc=window.BC?.getMcapitalData?.()||{},live=window.BC?.getLiveEvents?.()?.events||[];
    const rows=[],seen=new Set();
    const push=(date,title,summary,url,source)=>{
      const href=typeof url==='string'&&/^https:\/\/(?:www\.)?(?:nseindia|nsearchives\.nseindia|bseindia)\.(?:com|in)\//i.test(url)?url:'';
      const key=href||[date,title,summary].join('|');
      if(!date||seen.has(key))return;seen.add(key);
      rows.push({date,title:String(title||summary||'Exchange filing'),summary:String(summary||''),url:href,source});
    };
    for(const item of live)if(item?.symbol===sym)push(item.date,item.title,item.summary,item.url,item.source||'Live exchange feed');
    const archived=mc[sym];
    if(Array.isArray(archived))for(const item of archived)if(Array.isArray(item))push(item[0],item[4],item[2],item[3],'MCapital archive');
    rows.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    announcements.append(e('h4','Recent announcements & exchange filings'));
    if(rows.length){
      for(const row of rows.slice(0,8)){
        const item=e('div',undefined,'reportRow');
        item.append(e('b',row.title),e('small',row.date+' · '+row.source));
        if(row.summary&&row.summary!==row.title)item.append(e('p',row.summary));
        if(row.url){const a=e('a','Open source filing ↗');a.href=row.url;a.target='_blank';a.rel='noopener noreferrer';item.append(a);}
        announcements.append(item);
      }
    }else noticeRow(announcements,'No announcements for '+sym+' in the currently loaded event snapshot.');
    const source=e('p',undefined,'reportSource');
    refLink(source,'NSE company announcements','https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol='+encodeURIComponent(sym));
    source.append(document.createTextNode(' · '));refLink(source,'BSE corporate announcements','https://www.bseindia.com/corporates/ann.html');
    announcements.append(source);
  }
  paintPledge();paintAnnouncements();
  window.addEventListener('bc-live-data',paintAnnouncements);
  loadReport(annual,sym,'annual',(element,record)=>annualSummary(element,record,false));
}
