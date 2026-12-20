/* End-of-day research. OHLCV rows are ordered by trading date. No network access. */
const Swing = (() => {
  'use strict';
  const setups = {
    seed:'Seed stage', pull:'First pullback', vcp:'VCP', three:'3 weeks tight',
    power:'Power play', ready:'Pre-breakout'
  };
  const definitions = {
    seed:'A 63-session high in the prior 20 sessions, positive 3-month return, a pullback under 30%, tighter 5-session range and a close back above SMA20.',
    pull:'First test of SMA20 or SMA50 from above after a recent 63-session high. At least 15% prior rise from the preceding 42-session low. Closes back at or above that average.',
    vcp:'Three shrinking 10-session ranges, last range ≤8%, 5-day volume ≤65% of the prior 50-day mean, price above SMA50 above SMA200, within 15% of the yearly high.',
    three:'Three completed weekly closes within 2% of each other. Each week needs at least three observed sessions. Weeks ending before Friday are confirmed the following week.',
    power:'At least 60% above the 60-session low, 10-day range ≤6%, price above SMA50 above SMA200.',
    ready:'Within 3% below the prior 20-session high, uptrend and near the yearly high, with a tight base or shrinking ranges. Excludes a failed breakout today. The preset requires RS ≥ 80.'
  };
  const average=(a,n,end=a.length)=> {
    if(end<n)return NaN;
    let v=0;for(let i=end-n;i<end;i++)v+=a[i][4];
    return v/n;
  };
  function extreme(a,from,to,k){
    let v=k===2?-Infinity:Infinity;
    for(let i=from;i<to;i++)v=k===2?Math.max(v,a[i][k]):Math.min(v,a[i][k]);
    return v;
  }
  function threeWeeks(a){
    const weeks=[];
    for(const row of a.slice(-24)){
      const d=new Date(row[0]+'T00:00Z'),wd=d.getUTCDay();
      d.setUTCDate(d.getUTCDate()-(wd+6)%7);
      const key=d.getTime();
      if(weeks.at(-1)?.key!==key)weeks.push({key,n:0});
      Object.assign(weeks.at(-1),{wd,close:row[4]});weeks.at(-1).n++;
    }
    if(weeks.at(-1)?.wd!==5)weeks.pop();
    const w=weeks.slice(-3);
    if(w.length!==3||w.some((v,i)=>v.n<3||(i&&v.key-w[i-1].key!==604800000)))return null;
    const c=w.map(v=>v.close);
    return (Math.max(...c)/Math.min(...c)-1)*100;
  }
  function setupsAt(a){
    const n=a.length, c=a[n-1][4], s20=average(a,20), spread=threeWeeks(a);
    const out={seed:false,pull:false,three:spread!=null&&spread<=2+1e-9,spread,low:a[n-1][3],high:a[n-1][2]};
    if(n<83)return out;
    let peak=n-2;
    for(let i=peak-1;i>=n-21;i--)if(a[i][2]>a[peak][2])peak=i;
    const top=a[peak][2];
    if(top<extreme(a,peak-62,peak,2))return out;
    const low=extreme(a,peak+1,n,3),rise=top/extreme(a,peak-42,peak,3)-1;
    out.depth=100*(1-low/top);
    const width=end=>extreme(a,end-5,end,2)/extreme(a,end-5,end,3);
    out.seed=c>a[n-64][4]&&low<top&&low>top*.7&&width(n)<width(n-5)
      &&a[n-2][4]<=average(a,20,n-1)&&c>s20;
    if(rise>=.15)for(const period of [20,50]){
      const ma=average(a,period);
      if(a[n-1][3]>ma||c<ma||a[peak][4]<=average(a,period,peak+1))continue;
      let first=true;
      for(let i=peak+1;i<n-1;i++)if(a[i][3]<=average(a,period,i+1)){first=false;break}
      if(first){out.pull=true;out.test=period;break}
    }
    return out;
  }
  // The history is a matched view of today's eligible symbols, never a historical index.
  function enrich(a){
    const n=a.length, out=setupsAt(a);
    out.hist=[];
    // 35 sessions: 30 classified days plus the 5-session lookback the condition rule needs.
    for(let i=n-1;i>=Math.max(0,n-35);i--){
      const c=a[i][4], val=k=>i+1<k?null:+(c>average(a,k,i+1));
      const hi=i>=21?+(a[i][2]>extreme(a,i-21,i,2)):null,lo=i>=21?+(a[i][3]<extreme(a,i-21,i,3)):null;
      out.hist.push([a[i][0],val(20),val(50),hi,lo]);
    }
    for(const k of [21,63,126,252])if(n>k){
      out['h'+k]=+(a[n-1][2]>extreme(a,n-1-k,n-1,2));
      out['l'+k]=+(a[n-1][3]<extreme(a,n-1-k,n-1,3));
    }
    out.cross=out.held=0;
    // Last 20 dates for which a full five subsequent closes are available.
    for(let i=Math.max(21,n-25);i<n-5;i++){
      const pivot=extreme(a,i-20,i,2);
      if(a[i][4]>=pivot&&a[i][4]<=pivot*1.05&&a[i-1][4]<extreme(a,i-21,i-1,2)){
        out.cross++;if(a.slice(i+1,i+6).every(b=>b[4]>=pivot))out.held++;
      }
    }
    return out;
  }
  const memo=new WeakMap();
  function attach(rows,series,remote){
    for(const x of rows){
      const a=series[x.symbol];
      if(!remote&&a?.length){
        if(!memo.has(a))memo.set(a,enrich(a));
        x.swing=memo.get(a);
      }
      for(const k of ['seed','pull','three'])x[k]=!x.stale&&!!x.swing?.[k];
    }
  }
  const percent=(n,total)=>total?n*100/total:null;
  function breadth(rows,latest){
    const eligible=rows.filter(x=>x.quality&&!x.stale&&x.date===latest&&x.swing);
    const days=new Map(),stats={},industries=new Map();
    let held=0,cross=0;
    for(const x of eligible){
      const e=x.swing;
      held+=e.held;cross+=e.cross;
      for(const [d,p,q,u,l] of e.hist){
        if(!days.has(d))days.set(d,{d,m:0,n:0,a:0,b:0,k:0,hi:0,lo:0});
        const r=days.get(d);
        if(p!=null){r.m++;r.a+=p}
        if(q!=null){r.n++;r.b+=q}
        if(u!=null){r.k++;r.hi+=u;r.lo+=l}
      }
      for(const k of [21,63,126,252])if(e['h'+k]!=null){
        const r=stats[k]??={hi:0,lo:0,n:0};
        r.hi+=e['h'+k];r.lo+=e['l'+k];r.n++;
      }
      if(x.industry&&e.h63!=null){
        if(!industries.has(x.industry))industries.set(x.industry,{name:x.industry,n:0,h:0,leaders:0});
        const g=industries.get(x.industry);g.n++;g.h+=e.h63;g.leaders+=+(x.rs>=90);
      }
    }
    const all=[...days.values()].sort((a,b)=>b.d.localeCompare(a.d));
    for(const d of all){d.p20=percent(d.a,d.m);d.p50=percent(d.b,d.n)}
    // Same rule as today's card, applied per session against the session five earlier.
    const classify=(d,p)=>{
      if(!p||d.n<30||d.k<30||d.p20==null||p.p20==null)return 'Limited sample';
      const delta=d.p20-p.p20;
      return d.p20>=55&&d.p50>=50&&delta>=0&&d.hi>d.lo?'Broad strength':
        d.p20<40&&d.p50<45&&delta<0&&d.hi<d.lo?'Weak breadth':'Mixed breadth';
    };
    const conditions=all.slice(0,30).map((d,i)=>({d:d.d,p20:d.p20,p50:d.p50,hi:d.hi,lo:d.lo,n:d.n,state:classify(d,all[i+5])}));
    const history=all.slice(0,10);
    const today=history[0]||{},prev=history[5];
    const change=(a,b)=>a==null||b==null?null:a-b;
    const delta=change(today.p20,prev?.p20);
    let state='Limited sample';
    if(today.n>=30&&stats[21]?.n>=30&&delta!=null){
      state=today.p20>=55&&today.p50>=50&&delta>=0&&stats[21].hi>stats[21].lo?'Broad strength':
        today.p20<40&&today.p50<45&&delta<0&&stats[21].hi<stats[21].lo?'Weak breadth':'Mixed breadth';
    }
    return {state,eligible:eligible.length,history,conditions,today,delta,delta50:change(today.p50,prev?.p50),stats,held,cross,
      groups:[...industries.values()].filter(g=>g.n>=3).sort((a,b)=>b.h/b.n-a.h/a.n||b.leaders-a.leaders||b.n-a.n)};
  }
  // NSE CMTR71775, special sessions 72349 and 76941. Other years use a labelled weekday estimate.
  const holidays=new Set('01-15 01-26 03-03 03-26 03-31 04-03 04-14 05-01 05-28 06-26 09-14 10-02 10-20 11-10 11-24 12-25'.split(' ').map(s=>'2026-'+s));
  const special=new Set(['2026-02-01','2026-11-08']),years=new Set(['2026']);
  function setCalendar(doc){
    for(const [year,closed] of Object.entries(doc?.years||{})){
      if(!/^20[2-9]\d$/.test(year)||!Array.isArray(closed)||closed.length<8||closed.length>30||
        closed.some(d=>typeof d!=='string'||!d.startsWith(year+'-')||!/^20\d\d-\d\d-\d\d$/.test(d)))continue;
      if(year!=='2026')for(const day of [...holidays])if(day.startsWith(year))holidays.delete(day);
      for(const day of closed)holidays.add(day);
      years.add(year);
    }
    for(const d of doc?.special||[])if(typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d))special.add(d);
  }
  if(typeof window!=='undefined'&&window.exchangeSessions)setCalendar(window.exchangeSessions);
  const covered=d=>years.has(String(d).slice(0,4));
  function session(d){
    if(special.has(d))return true;
    return !holidays.has(d)&&![0,6].includes(new Date(d+'T00:00Z').getUTCDay());
  }
  function expected(now=new Date()){
    const t=new Date(now.getTime()+19800000);
    if(t.getUTCHours()*60+t.getUTCMinutes()<930)t.setUTCDate(t.getUTCDate()-1);
    while(!session(t.toISOString().slice(0,10)))t.setUTCDate(t.getUTCDate()-1);
    return t.toISOString().slice(0,10);
  }
  function fresh(d,now=new Date()){
    const want=expected(now);
    if(d===want)return '';
    return 'Expected '+want+' IST · loaded '+(d||'no session')+(covered(want)?'':' (weekday estimate)');
  }
  function size({capital,risk,cap,entry,stop,limit=0,held=0,avg=0}){
    if(![capital,risk,cap,entry,stop].every(v=>Number.isFinite(v)&&v>0)||cap>100||risk>100||stop>=entry)
      return {error:'Enter positive values with stop below entry and percentages up to 100.'};
    if(!Number.isFinite(avg)||avg<0||!Number.isSafeInteger(held)||held<0||(held>0&&!(avg>0&&Number.isFinite(avg))))return {error:'Enter whole existing shares and their average cost.'};
    if(!Number.isFinite(limit)||limit<0)return {error:'Check your maximum price.'};
    const budget=capital*risk/100,allow=capital*cap/100;
    const used=held*Math.max(0,avg-stop),distance=entry-stop;
    const byRisk=Math.floor((budget-used)/distance+1e-9);
    const byCapital=Math.floor((allow-held*avg)/entry+1e-9);
    const over=limit>0&&entry>limit;
    const qty=over?0:Math.max(0,Math.min(byRisk,byCapital));
    const cost=qty*entry+held*avg;
    if(!Number.isSafeInteger(qty+held)||![cost,used,allow,budget].every(Number.isFinite))return {error:'Check the amounts and share precision.'};
    return {qty,budget,used,over,byRisk,byCapital,allow,cost,distance,exposure:cost*100/capital,
      total:held+qty,blended:cost/(held+qty)||0,loss:used+qty*distance};
  }
  function opening({open,low,high,last},prevClose,prevHigh){
    if(![open,low,high,last,prevClose,prevHigh].every(n=>Number.isFinite(n)&&n>0)||low>Math.min(open,last)||high<Math.max(open,last))
      return {error:'Check the opening prices and daily reference.'};
    const checks=[open>prevClose,low>=prevClose,last>prevHigh];
    return {checks,pass:checks.every(Boolean)};
  }
  function summary(list){
    let wins=0,losses=0,up=0,down=0,pnl=0,top=0,dd=0;
    for(const v of list){
      if(v>0){wins++;up+=v}else if(v<0){losses++;down-=v}
      pnl+=v;top=Math.max(top,pnl);dd=Math.max(dd,top-pnl);
    }
    return {n:list.length,pnl,wins,losses,flat:list.length-wins-losses,rate:percent(wins,list.length),pf:down?up/down:null,
      avgWin:wins?up/wins:null,avgLoss:losses?-down/losses:null,avg:list.length?pnl/list.length:null,dd};
  }
  // Baseline and candidate setups are evaluated on a prefix ending at the signal close.
  function replay(a,kind,calcAt,fee=.3,maxGap=2){
    const logs=[];let signals=0,passes=0,open=0;
    for(let i=20;i<a.length-1;i++){
      const prefix=a.slice(0,i+1);
      const yes=['seed','pull','three'].includes(kind)?setupsAt(prefix)[kind]:calcAt(prefix)[kind];
      if(!yes)continue;
      signals++;
      const stop=a[i][3], price=a[i+1][1];
      if(price<=stop||price>stop*(1+maxGap/100)){passes++;continue}
      let exit=null,reason='',day;
      for(day=i+1;day<a.length;day++){
        if(day>i+1&&a[day-1][4]<average(a,20,day)){
          exit=a[day][1];reason='SMA20';break;
        }
        if(a[day][3]<=stop){exit=Math.min(a[day][1],stop);reason=exit<stop?'Gap':'Stop';break}
      }
      if(exit===null){open++;break}
      const r=(exit-price-price*fee/100)/(price-stop);
      logs.push({signal:a[i][0],entry:a[i+1][0],date:a[day][0],price,stop,exit,reason,r});
      i=day-1;
    }
    return {logs,signals,passes,open,...summary(logs.map(t=>t.r))};
  }
  return {setups,definitions,enrich,setupsAt,attach,breadth,expected,session,fresh,covered,setCalendar,size,opening,summary,replay};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Swing;
