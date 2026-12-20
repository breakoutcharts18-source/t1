// Runs in the price worker. Only dated bars enter the historical selection.
// Today's industry, IPO references and accounts are joined after the study.
function dailyRadar(universe,asOf,regimes,demo,observe){
  'use strict';
  const calendar=regimes.filter(r=>r.d<=asOf),dates=calendar.slice(-126);
  const caps={ready:10,early:15,quiet:10,vcp:10,pull:10,volume:10};
  const names=Object.keys(caps),N=dates.length,cut=Math.floor(2*N/3),fee=.40;
  const history=[],now=[],fresh=[];
  const series=universe.map(x=>{
    const a=x.bars,cl=[0],vol=[0],tv=[0];
    for(const b of a){
      if(b[0]>asOf)break;
      cl.push(cl.at(-1)+b[4]);vol.push(vol.at(-1)+b[5]);tv.push(tv.at(-1)+b[4]*b[5]);
    }
    let i=0;
    while(i<cl.length-1&&a[i][0]<dates[0]?.d)i++;
    return {s:x.s,a,cl,vol,tv,i,group:x.group,verified:!!x.verified};
  });
  const avg=(p,i,n)=>(p[i+1]-p[i+1-n])/n;
  function extreme(a,i,n,k){
    let m=a[i][k];
    for(let j=i-n+1;j<i;j++)if(k===2?a[j][k]>m:a[j][k]<m)m=a[j][k];
    return m;
  }
  const hi=(a,i,n)=>extreme(a,i,n,2),lo=(a,i,n)=>extreme(a,i,n,3);
  const cross=(a,i)=>a[i][4]>=hi(a,i-1,20)&&a[i-1][4]<hi(a,i-2,20);
  function failure(a,i){
    for(let j=i-1;j>=i-5;j--){
      if(!cross(a,j))continue;
      const pivot=hi(a,j-1,20);
      if(a[i][4]>=pivot)return false;
      for(let k=j+1;k<i;k++)if(a[k][4]<pivot)return false;
      return true;
    }
    return false;
  }
  function firstTest(a,i,cl){
    let p=i-1;
    for(let j=i-2;j>=i-20;j--)if(a[j][2]>a[p][2])p=j;
    const top=a[p][2];
    if(top<hi(a,p-1,62)||top/lo(a,p-1,42)<1.15)return 0;
    for(const n of [20,50]){
      const ma=avg(cl,i,n);
      if(a[i][3]>ma||a[i][4]<ma||a[p][4]<=avg(cl,p,n))continue;
      let j=p+1;
      while(j<i&&a[j][3]>avg(cl,j,n))j++;
      if(j===i)return n;
    }
    return 0;
  }
  function raw(a,i){
    const c=a[i][4];
    return .5*(c/a[i-63][4]-1)+.3*(c/a[i-126][4]-1)+.2*(c/a[i-252][4]-1);
  }
  function rank(rows,key,target){
    if(rows.length<(demo?2:30))return;
    rows.sort((a,b)=>a[key]-b[key]);
    for(let i=0;i<rows.length;){
      let j=i+1;
      while(j<rows.length&&rows[j][key]===rows[i][key])j++;
      const score=Math.round(1+98*(i+j-1)/2/(rows.length-1));
      for(let k=i;k<j;k++)rows[k][target]=score;
      i=j;
    }
  }
  const order=(a,b)=>b.rs-a.rs||Math.abs(a.gap)-Math.abs(b.gap)||a.s.localeCompare(b.s);
  const publicRow=({ref,i,...row})=>row;
  let ranked=0;
  for(const [di,{d}] of dates.entries()){
    const live=di===N-1&&d===asOf,prior=calendar[calendar.length-N+di-21]?.d;
    const pool=[],matched=[],young=[],picks=Object.fromEntries(names.map(k=>[k,[]]));
    for(const ref of series){
      const a=ref.a;
      while(ref.i<a.length&&a[ref.i][0]<d)ref.i++;
      const i=ref.i;
      if(a[i]?.[0]!==d||i<49||!a[i][5])continue;
      const r={s:ref.s,ref,i,rs:null,delta:null};
      if(i<252){if(live&&i<126)young.push(r);continue}
      r.raw=raw(a,i);pool.push(r);
      if(i>=273&&prior&&a[i-21][0]===prior){
        r.past=raw(a,i-21);matched.push(r);
      }
    }
    rank(pool,'raw','rs');rank(matched,'past','old');rank(matched,'raw','today');
    if(live)ranked=pool.length;
    for(const row of pool.concat(young)){
      const {ref,i,rs}=row,{a,cl,vol,tv}=ref;
      const c=a[i][4],turn=avg(tv,i,20)/1e7;
      if(c<30||turn<2||c<=avg(cl,i,50))continue;
      if(prior&&a[i-21][0]!==prior)continue;
      const pivot=hi(a,i-1,20),gap=100*(c/pivot-1);
      if(gap>5||failure(a,i))continue;
      const width=k=>100*(hi(a,i-k,10)/lo(a,i-k,10)-1),w=width(0);
      const base={s:row.s,rs,delta:row.old!=null?row.today-row.old:null,c,pivot,gap,turn,w,
        verified:ref.verified,group:ref.group,rv:avg(vol,i-1,20)>0?a[i][5]/avg(vol,i-1,20):null};
      if(i<126){
        const top=hi(a,i,i+1);
        if(gap<0&&w<=8&&c>=.90*top)fresh.push({...base,start:a[0][0],bars:i+1,top});
        continue;
      }
      if(live&&rs>=70)now.push(base);
      if(rs<70)continue;
      const y={...base,ref,i};
      if(gap<0){
        if(y.delta>=5&&gap>=-10)picks.early.push(y);
        if(Math.abs(c/a[i-15][4]-1)<=.03&&hi(a,i,15)/lo(a,i,15)<=1.08){
          let flow=0,sum=0,peak=0;
          for(let j=i-14;j<=i;j++){
            flow+=Math.sign(a[j][4]-a[j-1][4])*a[j][5];sum+=a[j][5];peak=Math.max(flow,peak);
          }
          if(sum>0&&flow>=.2*sum&&flow===peak){y.flow=100*flow/sum;picks.quiet.push(y)}
        }
      }
      if(rs<80)continue;
      if(gap>=0&&cross(a,i)&&y.rv>=1.5)picks.volume.push(y);
      y.test=firstTest(a,i,cl);
      if(y.test)picks.pull.push(y);
      if(gap>=0||w>8||avg(cl,i,50)<=avg(cl,i,200)||c<.85*hi(a,i,252))continue;
      const middle=width(10),contract=width(20)>middle&&middle>w;
      if(gap>=-3&&(w<=6||contract))picks.ready.push(y);
      const normal=avg(vol,i-5,50);
      if(contract&&normal>0&&avg(vol,i,5)<=.65*normal){y.dry=100*avg(vol,i,5)/normal;picks.vcp.push(y)}
    }
    for(const k of names){
      const score=k==='early'?'delta':k==='quiet'?'flow':k==='volume'?'rv':'rs';
      picks[k]=picks[k].sort((a,b)=>b[score]-a[score]||order(a,b)).slice(0,caps[k]);
    }
    // Observer is runner-only. Selection and caps are identical on both paths.
    if(observe)observe(d,dates[di].state,picks);
    history.push(picks);
  }
  function evaluate(k,start,end){
    // Ten equal, independent sleeves. A sleeve can re-enter on the next
    // open after its tenth close. Missing outcomes are counted and kept in cash.
    const sleeves=Array(10).fill(.1),track=Array(end-start).fill(0);
    const by={},stats={n:0,days:0,gaps:0,wins:0,up:0,down:0,gap:0,captured:0,peakN:0,failed:0,crosses:0,by};
    for(let t=start;t+10<end;t++){
      const picks=history[t][k];
      if(!picks.length)continue;
      const slot=(t-start)%10,allocation=sleeves[slot]/picks.length;
      let counted=false;
      for(const {ref,i,c} of picks){
        const a=ref.a;
        let valid=true;
        for(let j=1;j<=10;j++)if(a[i+j]?.[0]!==dates[t+j].d||!(a[i+j][5]>0)){valid=false;break}
        if(!valid){stats.gaps++;continue}
        const entry=a[i+1][1],exit=a[i+10][4],ret=100*(exit/entry-1)-fee;
        for(let j=1;j<=10;j++){
          const prev=j===1?entry:a[i+j-1][4];
          track[t-start+j]+=allocation*((a[i+j][4]-prev)/entry-(j===1||j===10?fee/200:0));
        }
        sleeves[slot]+=allocation*ret/100;
        const state=dates[t].state,b=by[state]??={n:0,sum:0,wins:0};
        b.n++;b.sum+=ret;b.wins+=+(ret>0);
        stats.n++;counted=true;stats.wins+=+(ret>0);
        stats.up+=Math.max(ret,0);stats.down+=Math.max(-ret,0);
        stats.gap+=100*(entry/c-1);
        const peak=hi(a,i+10,10);
        if(peak>entry){stats.peakN++;stats.captured+=100*Math.max(0,exit-entry)/(peak-entry)}
        // First fresh cross on the signal bar or in the following five bars.
        for(let j=i;j<=i+5;j++)if(cross(a,j)){
          stats.crosses++;const pivot=hi(a,j-1,20);
          for(let q=j+1;q<=j+5;q++)if(a[q][4]<pivot){stats.failed++;break}
          break;
        }
      }
      if(counted)stats.days++;
    }
    let peak=1,equity=1,dd=0;
    for(const change of track){equity+=change;peak=Math.max(peak,equity);dd=Math.max(dd,100*(1-equity/peak))}
    const {n,up,down}=stats;
    return {...stats,win:n?100*stats.wins/n:null,mean:n?(up-down)/n:null,pf:down?up/down:null,
      dd:n?dd:null,total:n?100*(equity-1):null};
  }
  const panel={};
  for(const k of names)panel[k]={rows:dates.at(-1)?.d===asOf?history.at(-1)[k].map(publicRow):[],
    earlier:evaluate(k,0,cut),later:evaluate(k,cut,N)};
  return {panel,ranked,caps,fee,now:now.sort(order),fresh:fresh.sort((a,b)=>b.gap-a.gap),
    start:dates[0]?.d,split:dates[cut]?.d,end:dates.at(-1)?.d};
}
if(typeof module!=='undefined')module.exports=dailyRadar;
