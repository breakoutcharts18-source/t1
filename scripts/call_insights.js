// Pure validation, topic selection and period-safe objective checks.
function callInsights(){
  const metrics={growth:'Revenue growth YoY',revenue:'Revenue',netMargin:'Net profit margin'};
  const topics={guidance:'Management outlook',revenue:'Revenue outlook',margins:'Margin expectations',capacity:'Expansion & capex',risks:'Risks',follow:'Previous commitments'};
  const defined=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const valid=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  function validGoal(g,day){
    return !!g&&defined(metrics,g.metric)&&valid(day)&&valid(g.end)&&g.end>day&&
      /-(03-31|06-30|09-30|12-31)$/.test(g.end)&&['Consolidated','Standalone'].includes(g.basis)&&
      (g.span==='quarter'||g.span==='year'&&g.end.endsWith('03-31'))&&
      Number.isFinite(g.low)&&g.low>0&&(g.high==null||Number.isFinite(g.high)&&g.high>=g.low);
  }
  function check(g,item,record,today){
    if(!validGoal(g,item.date))return null;
    if(today<g.end)return {state:'Pending'};
    if(!record?.automatic||!valid(record.filed)||record.filed<=g.end||record.filed>today)return {state:'Awaiting results'};
    if(record.basis!==g.basis)return {state:'Different reporting basis'};
    const series=g.span==='quarter'?record.rows:record.annual||[];
    const find=end=>series.find(r=>r.end===end&&!r.derived);
    const actual=find(g.end),base=find((+g.end.slice(0,4)-1)+g.end.slice(4));
    if(!Number.isFinite(actual?.revenue))return {state:'No matching period'};
    let value=actual.revenue;
    if(g.metric==='growth'){
      if(!Number.isFinite(base?.revenue)||base.revenue<=0)return {state:'No comparable base'};
      value=(actual.revenue/base.revenue-1)*100;
    }else if(g.metric==='netMargin'){
      if(actual.revenue<=0||!Number.isFinite(actual.pat))return {state:'No matching profit'};
      value=100*actual.pat/actual.revenue;
    }
    const state=value+1e-8<g.low?'Below target':g.high!=null&&value>g.high+1e-8?'Above range':'Met';
    return {state,value,source:record.url,filed:record.filed};
  }
  function entry(r,today){
    if(!r||!valid(r.date)||r.date>today||!/^Q[1-4] FY\d\d$/.test(r.period)||!/^[0-9a-f-]{36}\.pdf$/i.test(r.file)||
       !['Live','His'].includes(r.bucket)||!/^\d{6}$/.test(r.code))return false;
    return true;
  }
  function notePath(item,revision){
    if(!/^[a-f0-9]{40}$/.test(revision)||typeof item.note!=='string'||item.note.includes('..')||
       !/^summaries\/[^/\\\x00-\x1f]+\/[^/\\\x00-\x1f]+\.md$/.test(item.note)||!item.note.endsWith(' - '+item.period+'.md'))return '';
    return revision+'/'+item.note.split('/').map(encodeURIComponent).join('/');
  }
  function original(item,sym){
    const bse='https://www.bseindia.com/xml-data/corpfiling/Attach'+item.bucket+'/'+item.file;
    const link=item.report?.pdf;
    if(!link||link===bse)return bse;
    try{
      const url=new URL(link),company={DIVISLAB:'https://www.divislabs.com',ROSSARI:'https://www.rossari.com'}[sym];
      if(company===url.origin&&!url.username&&!url.password&&url.pathname.startsWith('/wp-content/uploads/')&&/\.pdf$/i.test(url.pathname)&&!url.search&&!url.hash)return url.href;
    }catch{}
    return bse;
  }
  function primary(item,sym){
    const r=item.report;
    if(!r||r.date!==item.date||r.file!==item.file||r.pdf!==original(item,sym)||!Array.isArray(r.evidence))return null;
    const attributed=x=>Number.isInteger(x?.page)&&x.page>0&&x.page<=90&&typeof x.speaker==='string'&&x.speaker.length<=60;
    const evidence=r.evidence.filter(x=>attributed(x)&&defined(topics,x.topic)&&typeof x.text==='string'&&x.text.length<=420&&!x.text.includes('?'));
    return evidence.length?{evidence:evidence.slice(0,5),goals:(Array.isArray(r.goals)?r.goals:[]).filter(g=>attributed(g)&&validGoal(g,item.date)).slice(0,5)}:null;
  }
  function secondary(md,item){
    // Never insert remote Markdown as HTML. Do not score anything in a model summary.
    if(typeof md!=='string'||md.length>75000||!md.slice(0,350).includes(item.period)||
       !md.slice(0,350).includes(item.date))return [];
    const results={},clean=s=>s.replace(/[*_\x00-\x1f]/g,'').trim();
    let section='';
    for(let line of md.split(/\r?\n/)){
      if(/^#/.test(line)){section=line.toLowerCase();continue}
      if(!/^[-*]\s/.test(line))continue;
      line=clean(line.slice(2));
      if(line.length<12||line.length>480||/https?:|<|>|\?|no (?:specific |explicit )?(?:guidance|comment)|not (?:available|disclosed|mentioned)|^none\b/i.test(line))continue;
      let k=null;
      if(/what changed/.test(section)&&/^(?:last quarter.s promises|previous commitments)/i.test(line))k='follow';
      else if(/risks?/.test(section))k='risks';
      else if(/capex|capacity|expansion/.test(section))k='capacity';
      else if(/guidance|outlook|margins|highlights/.test(section)){
        if(/capex|capacity|new plant|expansion|greenfield/i.test(line))k='capacity';
        else if(/margin|profitability|ebitda/i.test(line)&&/(?:guid|target|expect|outlook|aim|maintain|future|forecast|next|project)/i.test(line))k='margins';
        else if(/revenues?|sales|top.line/i.test(line)&&/guidance|outlook/.test(section))k='revenue';
        else if(/guidance|outlook/.test(section))k='guidance';
      }
      if(k&&!results[k])results[k]={topic:k,text:line};
    }
    return Object.keys(topics).map(k=>results[k]).filter(Boolean);
  }
  return {check,entry,notePath,original,primary,secondary,metrics,topics};
}
if(typeof module!=='undefined')module.exports=callInsights();
