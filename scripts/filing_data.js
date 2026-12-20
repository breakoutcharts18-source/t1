// Validate the public Fundamentals Desk JSON in this browser. Never pool
// different reporting bases or splice export values into a filing series.
function filingData(){
  const isNum=n=>Number.isFinite(n)&&Math.abs(n)<1e14;
  const money=n=>isNum(n)?n:null;
  const ticker=s=>/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s);
  const shard=s=>/^[A-Z]/.test(s)?s[0]:'0';
  const end=d=>/^20\d\d-(?:03-31|06-30|09-30|12-31)$/.test(d);
  const shift=(d,n)=>new Date(Date.UTC(+d.slice(0,4),+d.slice(5,7)+n,0)).toISOString().slice(0,10);
  const parsedDate=(d,qe,today)=>{
    const m=/^(\d\d)-([a-z]{3})-(20\d\d)(?: \d\d:\d\d:\d\d)?$/i.exec(d);
    if(!m)return '';
    const month='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(m[2].toUpperCase())+1;
    const file=m[3]+'-'+('0'+month).slice(-2)+'-'+m[1];
    return month&&file>=qe&&file<=today&&Number.isFinite(Date.parse(file))&&new Date(file).toISOString().slice(0,10)===file?file:'';
  };
  function source(url){
    if(typeof url!=='string'||url.length>750)return '';
    try{
      const u=new URL(url);
      if(!u.username&&!u.password&&!u.port&&u.protocol==='https:'&&/^(?:nsearchives|archives)\.nseindia\.(com|in)$/.test(u.hostname)&&
        /^\/corporate\/(?:i?xbrl)\/[A-Z0-9_().-]+\.(?:xml|html?)$/i.test(u.pathname)&&!u.search&&!u.hash)return u.href;
    }catch{}
    return '';
  }
  function quarter(r,today){
    if(!r||!end(r.qe)||r.q?.e!==r.qe||!['Consolidated','Standalone'].includes(r.nat))return null;
    const filed=parsedDate(r.filed,r.qe,today),url=source(r.x);
    if(!filed||!url||!isNum(r.q.rev)||!isNum(r.q.pat)||r.q.rev<0)return null;
    const start=d=>shift(d,-2).slice(0,7)+'-01';
    if(r.q.s!==start(r.qe))return null;
    const byDate=new Map();
    function add(v,period){
      if(!v||!end(period)||period>r.qe||period<shift(r.qe,-21)||v.e!==period||
          (v.s&&v.s!==start(period))||!isNum(v.rev)||v.rev<0||!isNum(v.pat))return;
      const op=r.finco?null:money(v.op);
      byDate.set(period,{end:period,revenue:v.rev,pat:v.pat,eps:money(v.eps),opProfit:op,
        opMargin:op!==null&&v.rev>0?100*op/v.rev:null,derived:!!v.calc,source:url});
    }
    for(const v of Array.isArray(r.qs)?r.qs.slice(-8):[])add(v,v?.e);
    add(r.py,shift(r.qe,-12));add(r.pq,shift(r.qe,-3));add(r.q,r.qe);
    const rows=[...byDate.values()].sort((a,b)=>b.end.localeCompare(a.end));
    if(!rows.length||rows[0].end!==r.qe)return null;
    const four=[0,-3,-6,-9].map(n=>byDate.get(shift(r.qe,n)));
    let eps=null;
    if(four.every(v=>isNum(v?.eps))){
      const sum=four.reduce((t,x)=>t+x.eps,0);
      if(isNum(r.ttm?.eps)&&Math.abs(sum-r.ttm.eps)<Math.max(.06,Math.abs(sum)*.005))eps=r.ttm.eps;
    }
    // Check share count against the current filing before using it to
    // estimate market value. Small/rounded earnings can be inconclusive.
    const consistent=Number.isSafeInteger(r.sh)&&r.sh>0&&isNum(r.q.eps)&&Math.abs(r.q.eps)>.1&&
      Math.abs(r.q.eps*r.sh/1e7-r.q.pat)<Math.max(.6,Math.abs(r.q.pat)*.04);
    const annual=[];
    if(end(r.fy?.e)&&r.fy.e.endsWith('-03-31')&&r.fy.s===(+r.fy.e.slice(0,4)-1)+'-04-01'&&
       r.fy.e<=r.qe&&isNum(r.fy.rev)&&isNum(r.fy.pat))
      annual.push({end:r.fy.e,revenue:r.fy.rev,pat:r.fy.pat});
    // Use four actual quarters only when no reported fiscal-year total exists.
    for(const row of rows){
      if(!row.end.endsWith('-03-31')||annual.some(x=>x.end===row.end))continue;
      const year=[0,-3,-6,-9].map(n=>byDate.get(shift(row.end,n)));
      if(year.every(x=>x&&!x.derived))annual.push({end:row.end,revenue:year.reduce((a,x)=>a+x.revenue,0),pat:year.reduce((a,x)=>a+x.pat,0)});
    }
    return {automatic:true,basis:r.nat,filed,rows,annual,eps,shares:consistent?r.sh:null,
      name:typeof r.n==='string'?r.n.slice(0,140):'',url};
  }
  function ownership(sym,r,qe,today){
    if(!end(qe)||!r||r.sym!==sym||r.qe!==qe)return null;
    const url=source(r.xbrl),filed=parsedDate(r.filed,qe,today);
    if(!url||!filed)return null;
    const values={};
    for(const k of ['promoter','fii','dii','mf','public']){
      if(r[k]==null)continue;
      if(!isNum(r[k])||r[k]<0||r[k]>100)return null;
      const chg=money(r[k+'_chg']);
      values[k]=[r[k],chg!==null&&r[k]-chg>=-.02&&r[k]-chg<=100.02?chg:null];
    }
    if(!Object.keys(values).length||r.promoter+r.public>100.06||r.fii+r.dii>100.06)return null;
    return {qe,filed,url,values};
  }
  function profile(x){
    if(typeof x?.d!=='string'||x.d.trim().length<25||x.d.length>1200||/[<>]/.test(x.d))return null;
    return {description:x.d.trim(),industry:typeof x.ind==='string'?x.ind.slice(0,100):''};
  }
  function quote(r,m){
    if(!r?.automatic||!m?.date||m.stale||m.unverifiedBridge||!(m.close>0)||!isNum(m.close)||
       m.date<r.filed||Date.parse(m.date)-Date.parse(r.rows[0].end)>180*86400000)return {};
    return {date:m.date,pe:r.eps>0?m.close/r.eps:null,cap:r.shares?m.close*r.shares/1e7:null};
  }
  function prefer(old,next){
    if(!next)return false;
    const a=old?.rows?.[0]?.end,b=next.rows[0].end;
    if(!a||b!==a)return !a||b>a;
    if(old.mc)return true;
    if(old.basis==='Consolidated'&&next.basis==='Standalone')return false;
    return next.filed>=old.filed;
  }
  return {quarter,ownership,profile,prefer,quote,ticker,shard,end};
}
if(typeof module!=='undefined')module.exports=filingData();
