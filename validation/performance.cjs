'use strict';
// Only the first pass can choose names. The second pass measures all groups
// against the same next open, exit calendar and transaction-cost assumption.
const assert=require('node:assert/strict');
const Screen=require('../scripts/screen.js'),Swing=require('../scripts/swing_engine.js');
const Lab=require('../scripts/lab.js'),radar=require('../scripts/daily_radar.js');
const {studyTape}=require('../scripts/insights.js');
const {fee,horizons,keys}=require('./entries.cjs');
const labels=['Ready','Developing','Avoid',...keys];
const states=['All','Broad strength','Mixed breadth','Weak breadth'];
const iso=t=>new Date(t).toISOString().slice(0,10);
const datesBack=(end,n)=>iso(Date.parse(end)-(n-1)*86400000);
const round=x=>Number.isFinite(x)?+x.toFixed(4):null;
const avg=(a,n,k,end=a.length)=>{
  let v=0;
  for(let j=end-n;j<end;j++)v+=a[j][k];
  return v/n;
};
function high(a,end,n){
  let h=0;
  for(let j=end-n;j<end;j++)h=Math.max(h,a[j][2]);
  return h;
}
function low(a,end,n){
  let l=Infinity;
  for(let j=end-n;j<end;j++)l=Math.min(l,a[j][3]);
  return l;
}
function turn(a,end){
  let value=0;
  for(let j=end-20;j<end;j++)value+=a[j][4]*a[j][5];
  return value/20/1e7;
}
function raw(a,i){
  const ret=n=>a[i][4]/a[i-n][4]-1;
  return .5*ret(63)+.3*ret(126)+.2*ret(252);
}
function percentile(rows,key,target){
  if(!rows.length)return;
  if(rows.length===1){rows[0][target]=50;return;}
  rows.sort((x,y)=>x[key]-y[key]);
  for(let i=0;i<rows.length;){
    let j=i+1;
    while(j<rows.length&&rows[j][key]===rows[i][key])j++;
    const rank=Math.round(1+98*((i+j-1)/2)/(rows.length-1));
    for(let k=i;k<j;k++)rows[k][target]=rank;
    i=j;
  }
}
// Price-only fields from the terminal's calc(). Parity checked against the
// assembled page. Supply a prefix to every helper that reads the latest bar.
function fields(a){
  const n=a.length,close=a[n-1][4],s20=avg(a,20,4),s50=avg(a,50,4),s200=avg(a,200,4);
  const width=k=>100*(high(a,n-k,10)/low(a,n-k,10)-1);
  const r1=width(20),r2=width(10),r3=width(0);
  const tight=r3<=6,contraction=r1>r2&&r2>r3&&r3<=8;
  const trend=close>s50&&s50>s200,near=100*(close/high(a,n,252)-1)>=-15;
  const pivot=high(a,n-1,20),gap=100*(close/pivot-1);
  const triggered=gap>=0&&gap<=5&&a[n-2][4]<high(a,n-2,20);
  const rvol=a[n-1][5]/avg(a,20,5,n-1),dry=avg(a,5,5)/avg(a,50,5,n-5)<=.65;
  const {coil,retest,failed}=Lab.signals(a),{seed,pull,three}=Swing.setupsAt(a);
  const ready=trend&&near&&(tight||contraction)&&gap<0&&gap>=-3&&!failed;
  const vcp=contraction&&dry&&trend&&near,power=close/low(a,n,60)>=1.6&&tight&&trend;
  return {close,s20,s50,s200,pivot,gap,triggered,rvol,tight,contraction,coil,retest,failed,
    seed,pull,three,ready,vcp,power,extended:gap>5};
}
function failedToday(a){
  // Include the first failure of ANY liquid breakout within five sessions,
  // even if a more recent pivot has also been crossed.
  const n=a.length;
  for(let j=n-2;j>=n-6;j--){
    const pivot=high(a,j,20);
    if(a[n-1][4]>=pivot||a[j][4]<pivot||a[j-1][4]>=high(a,j-1,20)||
      a[j][4]<30||turn(a,j+1)<2)continue;
    if(a.slice(j+1,n-1).every(b=>b[4]>=pivot))return true;
  }
  return false;
}
function overview(pool,date,prior){
  percentile(pool,'raw','rs');
  const matched=pool.filter(r=>r.i>=273);
  percentile(matched,'past','old');percentile(matched,'raw','now');
  const rows=[],failures=new Set();
  for(const {symbol,a,i,rs,now,old} of pool){
    if(!(rs>=Screen.defaults.rs||prior.has(symbol))||a[i][4]<30)continue;
    const turnover=turn(a,i+1);
    if(turnover<Screen.defaults.turn)continue;
    const history=a.slice(0,i+1);
    if(failedToday(history))failures.add(symbol);
    rows.push({symbol,date,rs,rsDelta:now!=null?now-old:null,quality:true,turn:turnover,
      ...fields(history),ref:{a,i}});
  }
  const board=Screen.rank(rows,Screen.defaults);
  const {groups}=Screen.dailyGroups(board,rows,date,failures,prior);
  return {groups:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.map(r=>r.ref)])),
    prior:new Set(board.list.slice(0,10).map(r=>r.symbol)),matched:matched.length};
}
function select(segments,dates,from){
  const end=dates.at(-1),start=Math.max(252,dates.findIndex(d=>d>=(from||datesBack(end,365))));
  assert(start>0&&dates.length-start>=100,'Insufficient signal dates');
  const regimes=studyTape(segments,end,false,dates.length-start+22).regimes;
  assert.deepEqual(regimes.map(r=>r.d),dates.slice(start-22));
  const days=dates.slice(start),signals=days.map((d,i)=>({d,state:regimes[i+22].state}));
  const pools=Array.from({length:days.length+1},()=>[]);
  const pos=new Map(dates.map((d,i)=>[d,i]));
  for(const {s:symbol,bars:a} of segments){
    for(let i=252;i<a.length;i++){
      const j=pos.get(a[i][0])-start+1;
      if(j>=0&&a[i][5]>0)pools[j].push({symbol,a,i,raw:raw(a,i),past:i>=273?raw(a,i-21):null});
    }
  }
  let prior=new Set(),minRanked=Infinity,deltaDays=0;
  for(const [j,pool] of pools.entries()){
    const date=dates[start+j-1],v=overview(pool,date,prior);
    prior=v.prior;
    if(!j)continue;
    assert(pool.length>=300,'Insufficient ranking coverage '+date+': '+pool.length+' of 500 target');
    minRanked=Math.min(minRanked,pool.length);
    if(v.matched>=30)deltaDays++;
    signals[j-1].lists=v.groups;
  }
  // Keep the six existing setup definitions and their committed rule hash.
  // Run consecutive windows, discarding any overlap at the leading edge.
  for(let right=days.length;right>0;right-=126){
    const last=days[right-1],left=Math.max(0,right-126);
    radar(segments,last,regimes,false,(d,state,picks)=>{
      const j=pos.get(d)-start;
      if(j<left||j>=right)return;
      assert.equal(signals[j].state,state);
      for(const key of keys)signals[j].lists[key]=picks[key].map(({ref,i})=>({a:ref.a,i}));
    });
  }
  assert(signals.every(x=>labels.every(k=>Array.isArray(x.lists[k]))));
  return {signals,minRanked,deltaDays};
}
function evaluate(rows,key,h,state,index){
  const sleeves=Array(h).fill(1/h),moves=Array(rows.length).fill(0);
  let sum=0,n=0,wins=0,loss=0,losses=0,matched=0,base=0,edge=0,days=0,pending=0,missing=0;
  for(const [t,row] of rows.entries()){
    if(state!=='All'&&row.state!==state)continue;
    const picks=row.lists[key];
    if(!picks.length)continue;
    if(t+h>=rows.length){pending+=picks.length;continue}
    const slot=t%h,stake=sleeves[slot]/picks.length,before=n;
    const start=index[rows[t+1].d]?.[0],end=index[rows[t+h].d]?.[1];
    for(const {a,i} of picks){
      let ok=a[i]?.[0]===row.d;
      for(let j=1;j<=h&&ok;j++){
        const b=a[i+j];
        ok=b?.[0]===rows[t+j].d&&b[5]>0&&b[4]>0&&b[1]>0;
      }
      if(!ok){missing++;continue}
      const entry=a[i+1][1],net=100*(a[i+h][4]/entry-1)-fee;
      n++;sum+=net;
      if(net>0)wins++;
      if(net<0){loss+=net;losses++}
      if(start>0&&end>0){
        const ret=100*(end/start-1);
        matched++;base+=ret;edge+=net-ret;
      }
      for(let j=1;j<=h;j++){
        const prev=j===1?entry:a[i+j-1][4];
        moves[t+j]+=stake*((a[i+j][4]-prev)/entry-((j===1)+(j===h))*fee/200);
      }
      sleeves[slot]+=stake*net/100;
    }
    if(n>before)days++;
  }
  let equity=1,peak=1,dd=0;
  for(const change of moves){
    equity+=change;peak=Math.max(peak,equity);dd=Math.max(dd,100*(1-equity/peak));
  }
  return {n,days,pending,missing,matched,win:round(100*wins/n),mean:round(sum/n),
    loss:round(loss/losses),benchmark:round(base/matched),edge:round(edge/matched),dd:n?round(dd):null};
}
function aggregate(signals,index){
  const end=signals.at(-1).d,windows={};
  for(const name of ['365d','100d','100s']){
    const start=name==='100s'?Math.max(0,signals.length-100):signals.findIndex(r=>r.d>=datesBack(end,parseInt(name,10)));
    assert(start>=0,'No signals available for window '+name);
    const rows=signals.slice(start),results={};
    for(const h of horizons){
      const conditions={};
      for(const state of states){
        const block={};
        for(const key of labels)block[key]=evaluate(rows,key,h,state,index);
        conditions[state]=block;
      }
      results[h]={through:rows.at(-h-1)?.d||null,conditions};
    }
    windows[name]={from:rows[0].d,sessions:rows.length,results};
  }
  return windows;
}
module.exports={fields,raw,percentile,overview,select,evaluate,aggregate,datesBack,labels,states};
