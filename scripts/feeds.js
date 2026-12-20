// Match the validated public feed schema. Ignore unknown instruments and non-exchange links.
function researchFeeds(){
  const specs={
    industry:['meta/industry.csv','symbol,industry',300],
    events:['events/events.csv','date,symbol,kind,text',1],
    pledge:['pledge/pledge.csv','symbol,date,promoter_pct,pledged_pct_of_promoter,pledged_pct_of_total',300],
    announcements:['announcements/ann.csv','date,symbol,subject,text,link',500]
  };
  const validDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const clean=v=>String(v||'').trim().replace(/\s+/g,' ').slice(0,320);
  function exchange(link){
    try{
      const url=new URL(link);
      if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
         /^(?:nsearchives\.|archives\.|www\.)?nseindia\.(com|in)$/.test(url.hostname))return url.href;
    }catch{}
    return '';
  }
  function parse(kind,rows,today,min=specs[kind][2]){
    const header=rows.shift();
    if(!header||header.join(',')!==specs[kind][1])throw Error('Invalid columns');
    let latest='',count=0;
    const bySymbol=new Map(),seen=new Set();
    for(const fields of rows){
      if(fields.length!==header.length)continue;
      const symbol=fields[header.indexOf('symbol')].trim();
      if(!/^[A-Z0-9&_.-]{1,40}$/.test(symbol)||['.','..','__PROTO__','CONSTRUCTOR','PROTOTYPE'].includes(symbol))continue;
      const date=kind==='industry'?'':fields[header.indexOf('date')].trim();
      if(kind!=='industry'&&(!validDate(date)||kind!=='events'&&date>today))continue;
      let row;
      if(kind==='industry'){
        if(!clean(fields[1]))continue;
        row={name:clean(fields[1]).slice(0,100)};
      }else if(kind==='pledge'){
        const pct=s=>s?.trim()!==''&&+s>=0&&+s<=100?+s:null;
        row={date,promoter:pct(fields[2]),pledged:pct(fields[3]),total:pct(fields[4])};
        if(row.pledged===null&&row.total===null)continue;
      }else if(kind==='events'){
        if(!['board','ex'].includes(fields[2])||!clean(fields[3]))continue;
        row={date,subject:fields[2]==='board'?'Board meeting':'Ex-date',text:clean(fields[3])};
      }else{
        if(!clean(fields[2])&&!clean(fields[3]))continue;
        row={date,subject:clean(fields[2])||'Filing',text:clean(fields[3]),link:exchange(fields[4])};
      }
      const key=symbol+'|'+JSON.stringify(row);
      if(seen.has(key))continue;
      seen.add(key);
      if(!bySymbol.has(symbol))bySymbol.set(symbol,[]);
      bySymbol.get(symbol).push(row);
      if(date>latest)latest=date;
      count++;
    }
    if(count<min)throw Error('Coverage too small');
    for(const a of bySymbol.values())if(kind!=='industry')a.sort((x,y)=>kind==='events'?x.date.localeCompare(y.date):y.date.localeCompare(x.date));
    return {bySymbol,latest,count};
  }
  function updateStamp(v){
    if(!/^\d{4}-\d\d-\d\d \d\d:\d\d IST$/.test(v)||!validDate(v.slice(0,10)))return '';
    const t=Date.parse(v.slice(0,16).replace(' ','T')+':00+05:30');
    return Number.isFinite(t)&&t<Date.now()+900000?v:'';
  }
  function accept(kind,old,next){
    if(!next?.count||!next.updated||!(next.bySymbol instanceof Map))return false;
    if(!old)return true;
    if(next.updated<old.updated)return false;
    if(kind!=='events'&&(next.latest<old.latest||next.count<old.count*.6))return false;
    return true;
  }
  // The NSE subject often says "Investor Meet/Con. Call Updates" even for
  // a routine investor meeting. Use the description and file name as well.
  function category(r){
    let file='';
    if(r.link)try{file=decodeURIComponent(new URL(r.link).pathname.split('/').pop())}catch{}
    const s=(r.subject+' '+r.text+' '+file).replace(/[_.-]+/g,' ').toLowerCase();
    const meeting=/analyst|investor.{0,18}meet|institutional meet|road\s*show/.test(s);
    const call=/earnings?\s*(conference\s*)?call|results?\s*call|conference\s*call|\bcon\s*call\b/.test(s);
    const planned=/will (?:also )?(?:be (?:made |uploaded|published|provided|available|shared)|upload|publish|provide|share)|shall be (?:uploaded|provided|shared|available)|will follow/.test(s);
    if(/transcri(?:pt|bt)/.test(s)&&(!planned||/transcript/i.test(file))&&!(/\b(?:agm|egm)\b|general meeting/.test(s)&&!call))return 'Transcript';
    if(/audio|video|recording|webcast replay/.test(s)&&(call||meeting||/earnings|financial results/.test(s))&&(!planned||/audio|recording/i.test(file)))return 'Recording';
    if(/presentation|investor deck|earnings deck/.test(s))return 'Presentation';
    if(call||meeting)return 'Call or meeting notice';
    if(/financial results?|quarterly results?|earnings release|results? press release|audited results?/.test(s))return 'Results';
    if(/award of order|orders? received|order win|receipt of order|work order|contract awarded|capacity (?:addition|expansion)|commercial production|capex|letter of (?:award|intent)/.test(s))return 'Orders & expansion';
    if(/credit rating|rating revision|rating action/.test(s))return 'Ratings';
    if(/acquisition|merger|amalgamation|scheme of arrangement|divestment/.test(s))return 'M&A';
    if(/resignation|litigation|fraud|default|penalt(?:y|ies)|regulatory action|auditor|dispute/.test(s))return 'Governance & legal';
    return 'Other';
  }
  const callTypes=['Transcript','Recording','Presentation','Call or meeting notice'];
  const key=r=>r.link?r.link.replace('nsearchives.nseindia.in/','nsearchives.nseindia.com/'):r.date+'|'+r.subject+'|'+r.text;
  // These daily files cover one IST date each. They supplement the rolling
  // mirror rather than replacing a larger batch with just one day's rows.
  function dailyFilings(doc,date,today){
    if(!validDate(date)||date>today||doc?.date!==date||!Array.isArray(doc.announcements)||
       doc.announcements.length>20000||!/^20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d)?\+05:30$/.test(doc.generated)||
       !Number.isFinite(Date.parse(doc.generated))||doc.generated.slice(0,10)<date||
       Date.parse(doc.generated)>Date.now()+900000)throw Error('Unverified filing date');
    const rows=[specs.announcements[1].split(',')];
    for(const r of doc.announcements){
      if(typeof r?.sym!=='string'||typeof r.time!=='string'||!r.time.startsWith(date+' ')||
        !/^\d\d:\d\d:\d\d$/.test(r.time.slice(11))||typeof r.subj!=='string'||typeof r.text!=='string')continue;
      rows.push([date,r.sym,r.subj,r.text,exchange(r.pdf)]);
    }
    const parsed=parse('announcements',rows,today,1);
    return {...parsed,updated:doc.generated};
  }
  function combined(posts,days,sym){
    const seen=new Set();
    const extra=days.flatMap(day=>(day.bySymbol.get(sym)||[]).map(r=>({...r,desk:true})));
    return [...posts,...extra].filter(r=>{
      const id=key(r);if(seen.has(id))return false;
      seen.add(id);return true;
    }).sort((a,b)=>b.date.localeCompare(a.date));
  }
  // Keep older documents that have rolled out of the mirror's 45-day window
  // on this device. Never assert continuous coverage between refreshes.
  function remember(previous,feed,today){
    const out=new Map(),since=new Date(Date.parse(today)-365*86400000).toISOString().slice(0,10);
    for(const sym of new Set([...previous.keys(),...feed.bySymbol.keys()])){
      const rows=new Map();
      for(const r of [...(feed.bySymbol.get(sym)||[]),...(previous.get(sym)||[])]){
        if(!r.link||r.date<since||r.date>today||rows.has(key(r)))continue;
        if(callTypes.slice(0,3).includes(category(r)))rows.set(key(r),r);
      }
      if(rows.size)out.set(sym,[...rows.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,24));
    }
    return out;
  }
  function calls(posts,archive,snapshot){
    const items=new Map();
    function add(r,origin){
      const type=category(r);
      if(!callTypes.includes(type)&&origin!=='Snapshot')return;
      const id=key(r);
      if(items.has(id)){
        if(r.note)items.get(id).note=r.note;
        return;
      }
      items.set(id,{...r,link:exchange(r.link)||snapshotLink(r,origin),origin,
        type:callTypes.includes(type)?type:'Call filing'});
    }
    function snapshotLink(r,origin){
      if(origin!=='Snapshot')return '';
      try{
        const u=new URL(r.link);
        if(u.origin==='https://www.bseindia.com'||u.origin==='https://bseindia.com'){
          if(!u.username&&!u.password)return u.href;
        }
      }catch{}
      return '';
    }
    for(const r of posts)add(r,r.desk?'NSE via Fundamentals Desk':'NSE');
    for(const r of archive)add(r,'Saved NSE filing');
    for(const [date,tags,note,link,title] of snapshot){
      if(tags.includes('earnings_call'))add({date,subject:'Earnings call',text:title,link,note},'Snapshot');
    }
    return groupFilings([...items.values()].sort((a,b)=>b.date.localeCompare(a.date)));
  }
  function groupFilings(records){
    // Group links for the same day without discarding corrections or the
    // alternative exchange attachment. Keep other same-day events distinct.
    const grouped=new Map();
    for(const r of records){
      const id=JSON.stringify([r.date,r.type,...(r.type==='Transcript'?[]:[r.subject,r.text])]);
      if(!grouped.has(id)){grouped.set(id,{...r,related:[]});continue}
      const prior=grouped.get(id);
      if(!prior.link&&r.link){grouped.set(id,{...r,related:prior.related});continue}
      if(prior.note===undefined&&r.note)prior.note=r.note;
      if(r.link&&key(prior)!==key(r)&&!prior.related.some(s=>key(s)===key(r)))prior.related.push(r);
    }
    return [...grouped.values()];
  }
  return {specs,parse,exchange,accept,updateStamp,validDate,category,calls,remember,callTypes,groupFilings,dailyFilings,combined};
}
if(typeof module!=='undefined')module.exports=researchFeeds();
