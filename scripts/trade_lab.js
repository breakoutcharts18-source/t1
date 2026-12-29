/* Edge Lab. End-of-day research on loaded bars only. No network. Long only.
   Bars are [date, open, high, low, close, volume] ordered by date.
   Everything here is research, not advice: results use today's survivors and daily-bar fills. */
(function(root,factory){
  const lab=factory();
  if(typeof module==='object'&&module.exports)module.exports=lab;else root.TradeLab=lab;
})(typeof self!=='undefined'?self:this,()=>{
  'use strict';
  const FEE=.3;                       // round-trip drag, % of entry
  const clamp=(v,a,b)=>Math.min(Math.max(v,a),b);
  const isDate=d=>/^20\d\d-\d\d-\d\d$/.test(d);
  const dayNo=d=>Date.parse(d+'T00:00Z')/864e5;

  // ---------- per-series indicators (cached) ----------
  const memo=new WeakMap();
  function prep(a){
    if(memo.has(a))return memo.get(a);
    const n=a.length,mk=()=>new Float64Array(n).fill(NaN);
    const P={sma10:mk(),sma20:mk(),sma50:mk(),sma200:mk(),atr:mk(),va20:mk()};
    const roll=(out,len,get)=>{let s=0;for(let i=0;i<n;i++){s+=get(i);if(i>=len)s-=get(i-len);if(i>=len-1)out[i]=s/len}};
    roll(P.sma10,10,i=>a[i][4]);roll(P.sma20,20,i=>a[i][4]);roll(P.sma50,50,i=>a[i][4]);roll(P.sma200,200,i=>a[i][4]);
    const tr=i=>i?Math.max(a[i][2]-a[i][3],Math.abs(a[i][2]-a[i-1][4]),Math.abs(a[i][3]-a[i-1][4])):a[i][2]-a[i][3];
    roll(P.atr,14,tr);
    const v=mk();roll(v,20,i=>a[i][5]);
    for(let i=1;i<n;i++)P.va20[i]=v[i-1];        // average volume of the 20 sessions before i
    memo.set(a,P);return P;
  }
  function maxHigh(a,from,to){let m=-Infinity;for(let i=from;i<to;i++)if(a[i][2]>m)m=a[i][2];return m}
  function minLow(a,from,to){let m=Infinity;for(let i=from;i<to;i++)if(a[i][3]<m)m=a[i][3];return m}
  const usable=(a,i)=>a[i]&&a[i][5]>0&&a[i][4]>0&&a[i][2]>=a[i][3];

  // ---------- breakout events ----------
  // Same cross rule as the Swing breadth study: close at or above the prior 20-session high,
  // no more than 5% above it, with the previous close still below its own prior 20-session high.
  const FEATURES=['Volume vs 20d avg (log)','Extension above pivot %','Close location in day range','Day range ÷ ATR',
    'Gap %','10d range before break %','Above SMA 50 %','3M return %','Market above SMA 20 %'];
  function breadthByDate(universe){
    const m=new Map();
    for(const {a} of universe){
      const P=prep(a);
      for(let i=20;i<a.length;i++){
        if(!usable(a,i))continue;
        const r=m.get(a[i][0])||[0,0];r[1]++;if(a[i][4]>P.sma20[i])r[0]++;m.set(a[i][0],r);
      }
    }
    const out=new Map();for(const [d,[u,t]] of m)out.set(d,t>=30?100*u/t:null);
    return out;
  }
  function breakouts(universe,breadth=breadthByDate(universe)){
    const out=[];
    for(const {s,g,a} of universe){
      const P=prep(a),n=a.length;
      for(let i=64;i<n;i++){
        if(!usable(a,i)||!usable(a,i-1))continue;
        const pivot=maxHigh(a,i-20,i),before=maxHigh(a,i-21,i-1),c=a[i][4];
        if(!(c>=pivot&&c<=pivot*1.05&&a[i-1][4]<before))continue;
        const va=P.va20[i],atr=P.atr[i-1],range=a[i][2]-a[i][3];
        if(!(va>0&&atr>0&&P.sma50[i]>0))continue;
        const f=[
          Math.log(clamp(a[i][5]/va,.2,6)),
          clamp((c/pivot-1)*100,0,5),
          range>0?(c-a[i][3])/range:.5,
          clamp(range/atr,0,5),
          clamp((a[i][1]/a[i-1][4]-1)*100,-6,6),
          clamp((maxHigh(a,i-10,i)/minLow(a,i-10,i)-1)*100,0,25),
          clamp((c/P.sma50[i]-1)*100,-10,60),
          clamp((c/a[i-63][4]-1)*100,-50,150),
          breadth.get(a[i][0])??50
        ];
        let fail=null;
        if(i+5<n){fail=0;for(let k=1;k<=5;k++)if(a[i+k][4]<pivot){fail=1;break}}
        out.push({s,g,a,i,d:a[i][0],pivot,f,fail});
      }
    }
    return out.sort((x,y)=>x.d<y.d?-1:x.d>y.d?1:x.s<y.s?-1:1);
  }

  // ---------- false breakout model (logistic regression, time-split) ----------
  const sigmoid=z=>1/(1+Math.exp(-clamp(z,-30,30)));
  function fit(X,y,{iters=400,lr=.4,ridge=.02}={}){
    const n=X.length,k=X[0].length,mu=Array(k).fill(0),sd=Array(k).fill(0);
    for(const r of X)for(let j=0;j<k;j++)mu[j]+=r[j]/n;
    for(const r of X)for(let j=0;j<k;j++)sd[j]+=(r[j]-mu[j])**2/n;
    for(let j=0;j<k;j++)sd[j]=Math.sqrt(sd[j])||1;
    const Z=X.map(r=>r.map((v,j)=>(v-mu[j])/sd[j]));
    const base=y.reduce((s,v)=>s+v,0)/n,w=Array(k).fill(0);
    let b=Math.log(clamp(base,.01,.99)/(1-clamp(base,.01,.99)));
    for(let t=0;t<iters;t++){
      const gw=Array(k).fill(0);let gb=0;
      for(let r=0;r<n;r++){
        let z=b;for(let j=0;j<k;j++)z+=w[j]*Z[r][j];
        const e=sigmoid(z)-y[r];gb+=e;for(let j=0;j<k;j++)gw[j]+=e*Z[r][j];
      }
      b-=lr*gb/n;for(let j=0;j<k;j++)w[j]-=lr*(gw[j]/n+ridge*w[j]);
    }
    return {w,b,mu,sd,base};
  }
  function zscores(m,x){return x.map((v,j)=>(v-m.mu[j])/m.sd[j])}
  function predict(m,x){const z=zscores(m,x);let s=m.b;for(let j=0;j<z.length;j++)s+=m.w[j]*z[j];return sigmoid(s)}
  function auc(scores,labels){
    const idx=scores.map((s,i)=>i).sort((p,q)=>scores[p]-scores[q]);
    const rank=Array(scores.length);
    for(let i=0;i<idx.length;){
      let j=i;while(j+1<idx.length&&scores[idx[j+1]]===scores[idx[i]])j++;
      for(let k=i;k<=j;k++)rank[idx[k]]=(i+j)/2+1;i=j+1;
    }
    let pos=0,sum=0;
    for(let i=0;i<labels.length;i++)if(labels[i]){pos++;sum+=rank[i]}
    const neg=labels.length-pos;
    return pos&&neg?(sum-pos*(pos+1)/2)/(pos*neg):null;
  }
  const quantile=(arr,q)=>{const s=[...arr].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.floor(q*s.length))]};
  // Train on the earlier 70% of mature events, grade on the later 30%. A 7-day embargo separates them
  // because each label looks 5 sessions ahead. Reliability is a verdict about the test period only.
  function trainFalseBreakout(events,{share=.7}={}){
    const mature=events.filter(e=>e.fail!=null);
    if(mature.length<200)return {ok:false,reason:'Need at least 200 completed breakouts. Found '+mature.length+'.',n:mature.length};
    const cut=mature[Math.floor(mature.length*share)].d,limit=dayNo(cut)-7;
    const train=mature.filter(e=>dayNo(e.d)<limit),test=mature.filter(e=>e.d>=cut);
    if(train.length<150||test.length<50)return {ok:false,reason:'Too few events on one side of the date split.',n:mature.length};
    const model=fit(train.map(e=>e.f),train.map(e=>e.fail));
    const ps=test.map(e=>predict(model,e.f)),ys=test.map(e=>e.fail);
    const a=auc(ps,ys),rate=ys.reduce((s,v)=>s+v,0)/ys.length;
    const brier=ps.reduce((s,p,i)=>s+(p-ys[i])**2,0)/ps.length,baseBrier=rate*(1-rate);
    const trainP=train.map(e=>predict(model,e.f)),lo=quantile(trainP,1/3),hi=quantile(trainP,2/3);
    const bins=[['Lower risk',p=>p<lo],['Middle',p=>p>=lo&&p<hi],['Higher risk',p=>p>=hi]].map(([name,pick])=>{
      const rows=test.map((e,i)=>[ps[i],ys[i]]).filter(([p])=>pick(p));
      return {name,n:rows.length,predicted:rows.length?rows.reduce((s,r)=>s+r[0],0)/rows.length:null,
        actual:rows.length?rows.reduce((s,r)=>s+r[1],0)/rows.length:null};
    });
    const spread=bins[2].n&&bins[0].n?bins[2].actual-bins[0].actual:null;
    // Closing just above the pivot fails more easily by construction, so the model must beat
    // a one-feature baseline (smaller extension above the pivot = riskier) to count as informative.
    const extAuc=auc(test.map(e=>-e.f[1]),ys);
    const reliable=a!=null&&a>=.55&&a-(extAuc??.5)>=.02&&spread!=null&&spread>=.03&&test.length>=150;
    const full=fit(mature.map(e=>e.f),mature.map(e=>e.fail));
    // Bands for live scoring come from the final model on all completed breakouts, so each holds about a third of history.
    const fullP=mature.map(e=>predict(full,e.f)),flo=quantile(fullP,1/3),fhi=quantile(fullP,2/3);
    return {ok:true,reliable,model:full,thresholds:[flo,fhi],auc:a,extAuc,brier,baseBrier,rate,
      trainN:train.length,testN:test.length,trainBase:train.reduce((s,e)=>s+e.fail,0)/train.length,
      split:cut,bins,drivers:FEATURES.map((name,j)=>({name,weight:full.w[j]})).sort((x,y)=>Math.abs(y.weight)-Math.abs(x.weight))};
  }
  function riskFor(result,e){
    if(!result?.ok)return null;
    const p=predict(result.model,e.f),z=zscores(result.model,e.f);
    const why=FEATURES.map((name,j)=>({name,push:result.model.w[j]*z[j]})).filter(r=>r.push>0).sort((x,y)=>y.push-x.push).slice(0,2);
    const [lo,hi]=result.thresholds;
    return {s:e.s,d:e.d,p,band:p<lo?'Lower risk':p<hi?'Middle':'Higher risk',why:why.map(r=>r.name)};
  }

  // Mean with a 95% range that treats trades opened in the same week as one cluster, because stocks
  // break out together and a plain standard error would overstate how much independent evidence there is.
  const weekOf=d=>Math.floor(dayNo(d)/7);
  function cluster(values,dates){
    const n=values.length;if(!n)return {n:0,mean:null,se:null,lo:null,hi:null,clusters:0};
    const mean=values.reduce((t,v)=>t+v,0)/n,sums=new Map();
    values.forEach((v,i)=>{const k=weekOf(dates[i]);sums.set(k,(sums.get(k)||0)+v-mean)});
    let ss=0;for(const v of sums.values())ss+=v*v;
    const g=sums.size,se=Math.sqrt(ss*(g>1?g/(g-1):1))/n;
    return {n,mean,se,lo:mean-1.96*se,hi:mean+1.96*se,clusters:g};
  }

  // ---------- entry, stop and exit optimiser ----------
  const ENTRY={open:'Next open',confirm:'Break of signal-day high',retest:'Retest of pivot (≤5 sessions)'};
  const STOP={low:'Signal-day low',pivot:'2% under pivot',atr15:'1.5 × ATR(14)',atr2:'2 × ATR(14)',atr3:'3 × ATR(14)',pct7:'7% under entry'};
  const EXIT={sma10:'Close under SMA 10',sma20:'Close under SMA 20',trail3:'3 × ATR trailing stop',
    target2:'2R target',target3:'3R target',time10:'10 sessions',time20:'20 sessions'};
  const MAXHOLD=60;
  // Returns null when the rule would not have traded or the trade cannot finish inside loaded data.
  function simulate(e,entry,stop,exit){
    const a=e.a,i=e.i,n=a.length,sig=a[i],P=prep(a);
    let j,E;
    if(entry==='open'){
      j=i+1;if(j>=n)return null;E=a[j][1];if(!(E>0)||E>sig[4]*1.05)return null;
    }else if(entry==='confirm'){
      j=i+1;if(j>=n)return null;const trig=sig[2]*1.0005;
      if(a[j][2]<trig)return null;E=Math.max(a[j][1],trig);if(E>sig[4]*1.08)return null;
    }else{
      const lim=e.pivot*1.01;j=-1;
      for(let k=i+1;k<=Math.min(n-1,i+5);k++)if(a[k][3]<=lim){j=k;break}
      if(j<0)return null;E=Math.min(a[j][1],lim);
    }
    const atr=P.atr[i];
    let S=stop==='low'?sig[3]:stop==='pivot'?e.pivot*.98:stop==='pct7'?E*.93:E-({atr15:1.5,atr2:2,atr3:3}[stop])*atr;
    const baseRef=entry==='retest'&&a[j][1]>0&&a[j][1]<S?Math.max(e.pivot,a[j][1]):E;
    const risk=entry==='retest'?Math.max(E-S,baseRef*0.01):E-S,riskPct=100*risk/E;
    if(!(risk>0)||riskPct>15||riskPct<1)return null;
    const tgt=exit==='target2'?E+2*risk:exit==='target3'?E+3*risk:Infinity;
    const hold=exit==='time10'?10:exit==='time20'?20:MAXHOLD;
    let live=S,peak=E,X=NaN,k=j;
    for(;k<n&&k<j+MAXHOLD;k++){
      const b=a[k];
      if(k>j&&b[1]<=live){X=b[1];break}
      if(b[3]<=live){X=live;break}
      if(b[2]>=tgt){X=k>j&&b[1]>=tgt?b[1]:tgt;break}
      if(k-j+1>=hold){X=b[4];break}
      if(exit==='trail3'){peak=Math.max(peak,b[2]);live=Math.max(live,peak-3*P.atr[k])}
      const ma=exit==='sma10'?P.sma10[k]:exit==='sma20'?P.sma20[k]:NaN;
      if(ma>0&&b[4]<ma){if(k+1>=n)return null;X=a[k+1][1];k++;break}
    }
    if(Number.isNaN(X)){
      if(k>=j+MAXHOLD)X=a[k-1][4];else return null;       // hold cap reached, otherwise data ended first
      k--;
    }
    const feeR=FEE/100*E/risk;
    return {r:(X-E)/risk-feeR,ret:100*(X/E-1)-FEE,from:a[j][0],to:a[Math.min(k,n-1)][0],bars:k-j+1,riskPct};
  }
  const R_CAP=10;                       // one runaway trade on a tiny stop cannot carry an average
  function stats(list,eligible){
    const n=list.length;if(!n)return {n:0,traded:eligible?0:null};
    const r=list.map(t=>clamp(t.r,-R_CAP,R_CAP)),c=cluster(r,list.map(t=>t.from));
    const gain=r.filter(v=>v>0).reduce((t,v)=>t+v,0),loss=-r.filter(v=>v<0).reduce((t,v)=>t+v,0);
    let eq=0,top=0,dd=0;
    [...list].map((t,i)=>[t.to,r[i]]).sort((p,q)=>p[0]<q[0]?-1:p[0]>q[0]?1:0).forEach(([,v])=>{eq+=v;top=Math.max(top,eq);dd=Math.max(dd,top-eq)});
    const sorted=[...r].sort((p,q)=>p-q);
    return {n,exp:c.mean,lo95:c.lo,hi95:c.hi,weeks:c.clusters,median:sorted[Math.floor(n/2)],
      win:100*r.filter(v=>v>0).length/n,pf:loss?gain/loss:null,ret:list.reduce((t,x)=>t+x.ret,0)/n,dd,
      hold:list.reduce((t,x)=>t+x.bars,0)/n,traded:eligible?n/eligible:null};
  }
  function sample(events,cap){
    if(events.length<=cap)return events;
    const out=[],step=events.length/cap;for(let i=0;i<cap;i++)out.push(events[Math.floor(i*step)]);return out;
  }
  // Train on trades that finished before the cut, test on trades that started on or after it.
  function optimise(events,{cap=10000,share=.7,minTrain=60}={}){
    const all=sample(events.filter(e=>e.i+2<e.a.length),cap);
    if(all.length<150)return {ok:false,reason:'Need at least 150 breakout events. Found '+all.length+'.'};
    const cut=all[Math.floor(all.length*share)].d;
    const eligTrain=all.filter(e=>e.d<cut).length,eligTest=all.length-eligTrain,combos=[];
    for(const en of Object.keys(ENTRY))for(const st of Object.keys(STOP))for(const ex of Object.keys(EXIT)){
      const train=[],test=[];
      for(const e of all){
        const t=simulate(e,en,st,ex);if(!t)continue;
        if(t.to<cut)train.push(t);else if(t.from>=cut)test.push(t);
      }
      combos.push({entry:en,stop:st,exit:ex,train:stats(train,eligTrain),test:stats(test,eligTest)});
    }
    const ok=c=>c.train.n>=minTrain;
    const ranked=combos.filter(ok).sort((p,q)=>q.train.exp-p.train.exp);
    const best=ranked[0]||null;
    // held: later-period range excludes zero. weak: positive but within noise. failed: not positive.
    const verdict=!best?'none':best.test.n<40?'failed':
      best.test.lo95>0&&best.test.exp>=.5*best.train.exp?'held':best.test.exp>0?'weak':'failed';
    const held=verdict==='held';
    const marginal=(dim,names)=>Object.keys(names).map(k=>{
      const rows=combos.filter(c=>c[dim]===k&&ok(c));
      const m=f=>{const v=rows.map(c=>c[f].exp).filter(Number.isFinite);return v.length?v.reduce((s,x)=>s+x,0)/v.length:null;};
      return {key:k,name:names[k],combos:rows.length,train:m('train'),test:m('test')};
    });
    const baseline=combos.find(c=>c.entry==='open'&&c.stop==='low'&&c.exit==='sma20');
    // Consistency: the leading rule across four consecutive periods of all data, not only the one split.
    let folds=null;
    if(best){
      const all4=all.map(e=>simulate(e,best.entry,best.stop,best.exit)).filter(Boolean).sort((p,q)=>p.from<q.from?-1:p.from>q.from?1:0);
      const size=Math.ceil(all4.length/4);
      folds=[0,1,2,3].map(k=>all4.slice(k*size,(k+1)*size)).filter(l=>l.length).map(l=>({from:l[0].from,to:l.at(-1).from,...stats(l)}));
    }
    return {ok:true,cut,events:all.length,tested:combos.length,best,held,verdict,folds,top:ranked.slice(0,8),baseline,
      survivors:ranked.filter(c=>c.test.n>=40&&c.test.exp>0&&c.train.exp>0).length,qualified:ranked.length,
      marginals:{entry:marginal('entry',ENTRY),stop:marginal('stop',STOP),exit:marginal('exit',EXIT)}};
  }

  // ---------- sector strength × setup performance ----------
  const SETUPS={break:'Breakout (20d high cross)',near:'Pre-breakout (within 3% of pivot)',pull:'Pullback to SMA 20'};
  function setupEvents(universe){
    const out=[];
    for(const {s,g,a} of universe){
      const P=prep(a),n=a.length,cool={near:-99,pull:-99};
      for(let i=201;i<n-1;i++){
        if(!usable(a,i)||!usable(a,i-1))continue;
        const c=a[i][4],pivot=maxHigh(a,i-20,i),before=maxHigh(a,i-21,i-1);
        const up=P.sma50[i]>P.sma200[i]&&c>P.sma50[i];
        if(c>=pivot&&c<=pivot*1.05&&a[i-1][4]<before)out.push({setup:'break',s,g,a,i,d:a[i][0]});
        if(up&&c<pivot&&c>=pivot*.97&&maxHigh(a,i-9,i+1)/minLow(a,i-9,i+1)-1<=.06&&i-cool.near>=10){
          cool.near=i;out.push({setup:'near',s,g,a,i,d:a[i][0]});
        }
        if(up&&a[i][3]<=P.sma20[i]&&c>=P.sma20[i]&&a[i-1][4]>P.sma20[i-1]&&
           maxHigh(a,i-19,i+1)>=maxHigh(a,i-62,i+1)&&i-cool.pull>=10){
          cool.pull=i;out.push({setup:'pull',s,g,a,i,d:a[i][0]});
        }
      }
    }
    return out;
  }
  function groupStrength(universe){
    const byDate=new Map();
    for(const {g,a} of universe){
      if(!g)continue;
      for(let i=21;i<a.length;i++){
        if(!usable(a,i)||!(a[i-21][4]>0))continue;
        let m=byDate.get(a[i][0]);if(!m)byDate.set(a[i][0],m=new Map());
        let l=m.get(g);if(!l)m.set(g,l=[]);l.push(a[i][4]/a[i-21][4]-1);
      }
    }
    const cache=new Map();
    const median=l=>{if(!l.length)return NaN;const s=[...l].sort((x,y)=>x-y);const m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2};
    return (d,g)=>{
      if(!cache.has(d)){
        const m=byDate.get(d),rows=[];
        if(m)for(const [name,l] of m)if(l.length>=3)rows.push([name,median(l)]);
        rows.sort((p,q)=>q[1]-p[1]);
        const res=new Map();
        if(rows.length>=6)rows.forEach(([name],k)=>res.set(name,k<rows.length/3?'Strong':k>=rows.length*2/3?'Weak':'Middle'));
        cache.set(d,res);
      }
      return cache.get(d).get(g)||null;
    };
  }
  function sectorSetup(universe,{horizon=10}={}){
    const strength=groupStrength(universe),events=setupEvents(universe),trades=[];
    for(const e of events){
      const a=e.a,i=e.i;if(i+horizon>=a.length)continue;
      const E=a[i+1][1],X=a[i+horizon][4];
      if(!(E>0)||E>a[i][4]*1.06)continue;
      trades.push({...e,tier:strength(e.d,e.g),ret:100*(X/E-1)-FEE});
    }
    if(trades.length<100)return {ok:false,reason:'Need at least 100 completed setups with sector mapping. Found '+trades.length+'.'};
    const dates=trades.map(t=>t.d).sort(),recentFrom=dates[Math.floor(dates.length*2/3)];
    const cell=list=>{
      const n=list.length;if(!n)return {n:0};
      const recent=list.filter(t=>t.d>=recentFrom),sum=l=>l.reduce((t,x)=>t+x.ret,0);
      const gain=list.filter(t=>t.ret>0).reduce((t,x)=>t+x.ret,0),loss=-list.filter(t=>t.ret<0).reduce((t,x)=>t+x.ret,0);
      const c=cluster(list.map(t=>clamp(t.ret,-40,40)),list.map(t=>t.d));
      return {n,avg:c.mean,se:c.se,lo95:c.lo,hi95:c.hi,weeks:c.clusters,win:100*list.filter(t=>t.ret>0).length/n,
        pf:loss?gain/loss:null,recentN:recent.length,recentAvg:recent.length?sum(recent)/recent.length:null};
    };
    const tiers={};
    for(const tier of ['Strong','Middle','Weak'])tiers[tier]=Object.fromEntries(Object.keys(SETUPS).map(k=>[k,cell(trades.filter(t=>t.tier===tier&&t.setup===k))]));
    const names=[...new Set(trades.map(t=>t.g).filter(Boolean))];
    const groups=names.map(g=>{
      const mine=trades.filter(t=>t.g===g);
      const cells=Object.fromEntries(Object.keys(SETUPS).map(k=>[k,cell(mine.filter(t=>t.setup===k))]));
      const ranked=Object.entries(cells).filter(([,c])=>c.n>=15).sort((p,q)=>q[1].avg-p[1].avg);
      return {g,n:mine.length,cells,best:ranked[0]?.[0]||null};
    }).filter(r=>r.n>=20).sort((p,q)=>q.n-p.n);
    return {ok:true,horizon,total:trades.length,unmapped:trades.filter(t=>!t.tier).length,recentFrom,tiers,groups,
      all:Object.fromEntries(Object.keys(SETUPS).map(k=>[k,cell(trades.filter(t=>t.setup===k))]))};
  }

  return {FEE,FEATURES,ENTRY,STOP,EXIT,SETUPS,prep,breadthByDate,breakouts,fit,predict,auc,trainFalseBreakout,riskFor,
    cluster,simulate,stats,optimise,setupEvents,sectorSetup,groupStrength,isDate};
});
