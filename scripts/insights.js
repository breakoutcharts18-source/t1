// EOD studies. Keep the batch function self-contained so it also runs in a Web Worker.
function studyTape(universe,asOf,demo,span){
  'use strict';
  span=span||146;
  const mean=arr=>arr.length?arr.reduce((s,v)=>s+v,0)/arr.length:null;
  const median=arr=>{
    const a=arr.slice().sort((x,y)=>x-y),i=a.length>>1;
    return a.length?(a.length%2?a[i]:(a[i-1]+a[i])/2):null;
  };
  // Cut at the requested date before choosing any rolling windows.
  universe=universe.map(x=>x.bars.at(-1)?.[0]>asOf?
    {...x,bars:x.bars.filter(b=>b[0]<=asOf),rs:null,delta:null}:x);
  const days=[...new Set(universe.flatMap(x=>x.bars.slice(-span).map(r=>r[0])).filter(d=>d<=asOf))].sort().slice(-span);
  const index=new Map(days.map((d,i)=>[d,i])),N=days.length;
  const stats=days.map(d=>({d,n:0,above:0,above50:0,hi:0,lo:0,state:'Limited sample'}));
  const prospects=[],breaks=[],eligible=[],setups=['Tight base','VCP','20D reclaim','Pivot retest','Volume breakout'];
  let gaps=0;
  for(const x of universe){
    const a=x.bars,latest=a.length-1;
    const c=[0],v=[0],t=[0];
    for(const r of a){c.push(c.at(-1)+r[4]);v.push(v.at(-1)+r[5]);t.push(t.at(-1)+r[4]*r[5])}
    const avg=(p,i,n)=>(p[i+1]-p[i+1-n])/n;
    function high(i,n){let best=-Infinity;for(let j=i-n+1;j<=i;j++)best=Math.max(best,a[j][2]);return best}
    function low(i,n){let best=Infinity;for(let j=i-n+1;j<=i;j++)best=Math.min(best,a[j][3]);return best}
    const range=(i,n)=>high(i,n)/low(i,n)-1;
    const cooldown={};
    for(let i=Math.max(49,a.length-span-5);i<=latest;i++){
      const bar=a[i],di=index.get(bar[0]);
      if(di===undefined)continue;
      const price=bar[4],d=stats[di],s20=avg(c,i,20),s50=avg(c,i,50);
      const liquid=price>=30&&avg(t,i,20)>=2e7;
      if(!liquid)continue;
      d.n++;d.above+=+(price>s20);d.above50+=+(price>s50);
      d.hi+=+(bar[2]>high(i-1,21));d.lo+=+(bar[3]<low(i-1,21));
      const pivot=high(i-1,20),prev=a[i-1][4],cross=price>=pivot&&prev<high(i-2,20);
      const vol=avg(v,i-1,20),relative=vol>0?bar[5]/vol:0;
      if(i===latest&&di===N-1&&di>=26&&a[i-26][0]===days[di-26]){
        const ret=(left,right)=>100*(a[i-left][4]/a[i-right][4]-1);
        eligible.push({s:x.s,group:x.group,rs:x.rs,delta:x.delta,week:ret(0,5),month:ret(0,21),
          prior:ret(5,26),above:price>s50});
      }
      if(di<N-126)continue;
      if(cross&&di>=N-26){
        let age=0,state='Watching',failed='',last=price;
        for(let k=1;k<=5;k++){
          if(di+k>=N)break;
          if(a[i+k]?.[0]!==days[di+k]){if(!failed)state='Check';break}
          age=k;last=a[i+k][4];
          if(last<pivot&&!failed){state='Failed';failed=a[i+k][0]}
          if(failed)continue;
          if(k===5)state='Held';
        }
        breaks.push({s:x.s,date:bar[0],pivot,age,state,failed,price,last,relative});
      }
      if(price<=s50||price>pivot*1.05)continue;
      let failed=false,retest=false;
      for(let j=i-1;j>=i-5;j--){
        const p=high(j-1,20);
        if(a[j][4]<p||a[j-1][4]>=high(j-2,20))continue;
        let held=true;
        for(let k=j+1;k<i;k++)if(a[k][4]<p)held=false;
        failed=held&&price<p;retest=held&&!failed&&Math.abs(bar[3]/p-1)<=.015;
        break;
      }
      if(failed)continue;
      const matches=[];
      if(cross&&relative>=1.5)matches.push(4);
      if(retest)matches.push(3);
      if(prev<=avg(c,i-1,20)&&price>s20)matches.push(2);
      if(price<pivot){
        const width=range(i,10);
        if(price>=pivot*.95&&width<=.06)matches.push(0);
        if(i>=251&&s50>avg(c,i,200)&&price>=.85*high(i,252)&&width<=.08&&
           avg(v,i-5,50)>0&&avg(v,i,5)<=.65*avg(v,i-5,50)){
          const middle=range(i-10,10);
          if(range(i-20,10)>middle&&middle>width)matches.push(1);
        }
      }
      for(const id of matches){
        if(di<(cooldown[id]??0))continue;
        cooldown[id]=di+10;
        if(di+10>=N)continue;
        if(a[i+10]?.[0]!==days[di+10]||a.slice(i+1,i+11).some((r,k)=>r[0]!==days[di+1+k]||!(r[5]>0))){gaps++;continue}
        const entry=a[i+1][1],exit=a[i+10][4];
        prospects.push({di,id,ret:100*(exit/entry-1),gap:100*(entry/price-1)});
      }
    }
  }
  for(const [i,d] of stats.entries()){
    const floor=demo?3:30,p=stats[i-5];
    if(d.n<floor||!p||p.n<floor)continue;
    const a=100*d.above/d.n,b=100*d.above50/d.n,delta=a-100*p.above/p.n;
    d.state=a>=55&&b>=50&&delta>=0&&d.hi>d.lo?'Broad strength':
      a<40&&b<45&&delta<0&&d.hi<d.lo?'Weak breadth':'Mixed breadth';
  }
  const matrix=setups.map(name=>({name,states:{}}));
  for(const e of prospects){
    const state=stats[e.di].state,bucket=matrix[e.id].states[state]??={n:0,gain:0,positive:0,gap:0};
    bucket.n++;bucket.gain+=e.ret;bucket.positive+=+(e.ret>0);bucket.gap+=e.gap;
  }
  const groups=new Map();
  for(const row of eligible){
    if(!row.group)continue;
    if(!groups.has(row.group))groups.set(row.group,[]);
    groups.get(row.group).push(row);
  }
  const med=median(eligible.map(x=>x.month));
  const rotation=[];
  for(const [name,rows] of groups){
    if(rows.length<(demo?2:3))continue;
    const mid=k=>median(rows.map(x=>x[k]));
    const leads=rows.filter(x=>Number.isFinite(x.rs)&&x.rs>=80&&x.above)
      .sort((a,b)=>b.rs-a.rs||b.week-a.week);
    rotation.push({name,n:rows.length,week:mid('week'),month:mid('month'),prior:mid('prior'),
      breadth:100*mean(rows.map(r=>+r.above)),excess:mid('month')-med,leaders:leads.slice(0,4),
      rising:leads.filter(r=>r.delta>0&&r.week>0).sort((a,b)=>b.delta-a.delta)[0]||null});
  }
  rotation.sort((a,b)=>b.prior-a.prior||a.name.localeCompare(b.name)).forEach((g,i)=>g.priorRank=i+1);
  rotation.sort((a,b)=>b.month-a.month||a.name.localeCompare(b.name)).forEach((g,i)=>{g.rank=i+1;g.move=g.priorRank-g.rank});
  breaks.sort((a,b)=>(b.failed||b.date).localeCompare(a.failed||a.date)||a.s.localeCompare(b.s));
  const radar=typeof dailyRadar==='function'?dailyRadar(universe,asOf,stats,demo):null;
  return {radar,rotation,breaks,matrix,regimes:stats,med,gaps,eligible:eligible.length,mapped:eligible.filter(x=>x.group).length};
}

const TradeStudy=(()=>{
  'use strict';
  function prepare(rows,series,demo){
    return rows.filter(x=>!x.excluded&&!x.unverifiedBridge&&series[x.symbol]?.length>=50).map((x,i)=>({
      s:x.symbol,verified:!!x.verified,group:demo?['Demo · A','Demo · B','Demo · C'][i%3]:x.industry||'',rs:x.rs,delta:x.rsDelta,
      bars:series[x.symbol].slice(-405)
    }));
  }
  // Check a whole-market gap only within the verified calendar. Never
  // infer a holiday from the disappearance of all of a provider's candles.
  function calendarGap(universe,asOf,isSession,covered=d=>d.startsWith('2026-')||d.startsWith('2027-')){
    const available=new Set();
    for(const {bars} of universe)for(const b of bars)if(b[0]<=asOf)available.add(b[0]);
    const floor=[...available].sort().slice(-405)[0];
    if(!floor)return '';
    for(let t=Date.parse(asOf);t>=Date.parse(floor);t-=86400000){
      const d=new Date(t).toISOString().slice(0,10);
      if(covered(d)&&!available.has(d)&&isSession(d))return d;
    }
    return '';
  }
  // Intraday ordering is unknowable. Measure only complete sessions strictly inside a trade.
  function execution(rows,entry,date,buy,sell){
    const a=rows?.findIndex(x=>x[0]===entry)??-1,b=rows?.findIndex(x=>x[0]===date)??-1;
    if(a<0||b<a||!(buy>0&&sell>0))return null;
    const inside=rows.slice(a+1,b);
    const peak=inside.length?Math.max(sell,...inside.map(r=>r[2])):null;
    const trough=inside.length?Math.min(sell,...inside.map(r=>r[3])):null;
    return {days:b-a,openGap:100*(buy/rows[a][1]-1),change:100*(sell/buy-1),
      capture:peak>buy&&sell>=buy?100*(sell-buy)/(peak-buy):null,
      adverse:trough===null?null:Math.min(0,100*(trough/buy-1)),
      giveback:peak===null?null:100*(peak-sell)/buy,
      after:b+5<rows.length?100*(rows[b+5][4]/sell-1):null};
  }
  function replay(rows,i,n){
    const end=Math.max(0,Math.min(rows.length-1,i)),start=Math.max(0,end-n+1),shown=[];
    for(let k=start;k<=end;k++){
      const ma=p=>k+1<p?null:rows.slice(k-p+1,k+1).reduce((sum,r)=>sum+r[4],0)/p;
      shown.push({bar:rows[k],fast:ma(20),slow:ma(50)});
    }
    const pivot=end<20?null:Math.max(...rows.slice(end-20,end).map(r=>r[2]));
    return {shown,pivot,date:rows[end]?.[0]};
  }
  return {prepare,calendarGap,execution,replay};
})();
if(typeof module!=='undefined')module.exports={studyTape,TradeStudy};
