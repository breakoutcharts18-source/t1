/* Deterministic daily studies. Price arrays are never changed by research. */
const Lab=(()=>{
  'use strict';
  const extra={
    coil:'Dry & tight',retest:'Pivot retest',failed:'Failed breakout',rush:'Strong close',lead:'RS leads'
  };
  const rules={
    coil:'Close above SMA 20, SMA 20 above SMA 50, five-session range ≤ 4% and mean volume ≤ 65% of the preceding 50 sessions.',
    retest:'A 20-day pivot crossed in the prior five sessions, all later closes at or above the pivot, low within 1.5% of it and close at or above it.',
    failed:'A 20-day pivot crossed in the prior five sessions, followed by the first close below it today. Review for risk.',
    rush:'Opening above yesterday’s close, holding it all day and closing above the previous high in the top quarter of the range on ≥ 1.5× prior 20-day volume. EOD proxy only.',
    lead:'The stock / benchmark close ratio clears its prior 63-session high while price remains below its own 63-session high. Requires an aligned benchmark.'
  };
  function fold(rows,tf){
    if(tf==='D')return rows;
    const result=[];let key;
    for(const r of rows){
      let bucket=r[0].slice(0,7);
      if(tf==='W'){
        const t=new Date(r[0]+'T00:00Z');
        t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);
        bucket=t.getTime();
      }
      if(bucket!==key){result.push([...r]);key=bucket}
      else{
        const v=result.at(-1);v[0]=r[0];v[2]=Math.max(v[2],r[2]);v[3]=Math.min(v[3],r[3]);v[4]=r[4];v[5]+=r[5];
      }
    }
    return result;
  }
  function average(rows,n,ema=false,col=4){
    let sum=0,prev=0;
    return rows.map((r,i)=>{
      sum+=r[col]-(i>=n?rows[i-n][col]:0);
      if(i<n-1)return null;
      prev=ema&&i>=n?prev+(r[col]-prev)*2/(n+1):sum/n;
      return prev;
    });
  }
  // Each step contains only observations ending on or before its bar.
  function signals(rows,bench){
    const n=rows.length,r=rows[n-1],p=rows[n-2];
    const info={coil:false,retest:false,failed:false,rush:false,lead:false};
    if(n<21)return info;
    const max=(a,b)=>Math.max(...rows.slice(a,b).map(x=>x[2]));
    const mean=(a,b,k)=>rows.slice(a,b).reduce((s,x)=>s+x[k],0)/(b-a);
    const top=max(n-21,n-1),bottom=Math.min(...rows.slice(-21,-1).map(x=>x[3]));
    const volume=mean(n-21,n-1,5);
    const width=r[2]-r[3];
    info.top=top;info.bottom=bottom;
    info.dryRatio=n>=55&&mean(n-55,n-5,5)>0?mean(n-5,n,5)/mean(n-55,n-5,5):null;
    info.squeeze=100*(max(n-5,n)/Math.min(...rows.slice(-5).map(x=>x[3]))-1);
    info.coil=n>=55&&info.squeeze<=4&&info.dryRatio!==null&&info.dryRatio<=.65&&r[4]>mean(n-20,n,4)&&mean(n-20,n,4)>mean(n-50,n,4);
    info.rush=volume>0&&r[1]>p[4]&&r[3]>=p[4]&&r[4]>p[2]&&width>0&&r[4]>=r[2]-.25*width&&r[5]>=1.5*volume;
    for(let i=n-2;i>=Math.max(n-6,21);i--){
      const pivot=max(i-20,i);
      if(rows[i][4]<pivot||rows[i-1][4]>=max(i-21,i-1))continue;
      if(rows.slice(i+1,n-1).every(v=>v[4]>=pivot)){
        info.level=pivot;info.since=n-i-1;
        info.failed=r[4]<pivot;
        info.retest=!info.failed&&Math.abs(r[3]/pivot-1)<=.015;
      }
      break;
    }
    if(bench&&n>=64){
      const ratios=rows.slice(-64).map(x=>x[4]/bench.get(x[0]));
      info.lead=ratios.every(Number.isFinite)&&ratios.at(-1)>Math.max(...ratios.slice(0,-1))&&r[4]<max(n-64,n-1);
    }
    return info;
  }
  // Equal-weight change series for visual comparison with the loaded sample.
  // Rebuilt on session change. This is never substituted for a named index.
  function composite(universe){
    const days=new Map();
    for(const a of universe){
      for(let i=Math.max(1,a.length-520);i<a.length;i++){
        const day=a[i][0],d=days.get(day)||[0,0],v=a[i][4]/a[i-1][4]-1;
        if(!Number.isFinite(v)||Math.abs(v)>.35)continue;
        d[0]+=v;d[1]++;days.set(day,d);
      }
    }
    const min=Math.max(3,Math.ceil(universe.length*.45)),map=new Map();
    let v=100;
    for(const day of [...days.keys()].sort()){
      const [sum,n]=days.get(day);
      if(n<min)continue;
      v*=1+sum/n;map.set(day,v);
    }
    return map;
  }
  let reference=new Map(),label='',custom,autoRef=null,autoLabel='';
  function setBenchmark(pairs){
    if(!pairs){custom=null;return}
    if(pairs.length<2||pairs.some(([d,v])=>!d||!Number.isFinite(v)||v<=0)||new Set(pairs.map(p=>p[0])).size!==pairs.length)throw Error('Supply distinct dates and positive closing levels.');
    custom=new Map(pairs);
  }
  function setAutoBenchmark(pairs,lbl='Nifty 500'){
    if(!Array.isArray(pairs)||pairs.length<2){autoRef=null;autoLabel='';return false;}
    const m=new Map();
    for(const p of pairs){
      if(!Array.isArray(p)||!p[0]||!Number.isFinite(Number(p[1]))||Number(p[1])<=0)continue;
      m.set(String(p[0]).slice(0,10),Number(p[1]));
    }
    if(m.size<2){autoRef=null;autoLabel='';return false;}
    autoRef=m;autoLabel=lbl||'Nifty 500';
    return true;
  }
  function decorate(rows,series,isDemo,remote){
    const benchmark=series.NIFTY500??series['NIFTY 500'];
    const pool=rows.filter(x=>!x.excluded&&!x.unverifiedBridge&&x.n>=64&&series[x.symbol]);
    const session=pool.reduce((day,x)=>x.date>day?x.date:day,'');
    if(!isDemo&&custom&&custom.has(session)){label='Nifty 500 · saved CSV';reference=custom}
    else if(!isDemo&&benchmark?.length){label='Nifty 500';reference=new Map(benchmark.map(r=>[r[0],r[4]]))}
    else if(!isDemo&&autoRef&&autoRef.size>=2){label=autoLabel||'Nifty 500';reference=autoRef}
    else{
      label=isDemo?'Demo basket':'Loaded basket';
      reference=remote?new Map():composite(pool.map(x=>series[x.symbol]));
    }
    for(const x of rows){
      const a=series[x.symbol];
      const s=remote?x.study||{}:a?signals(a,reference):{};
      x.study=s;
      for(const key in extra)x[key]=!!s[key]&&!x.stale&&!x.excluded;
      if(x.failed)x.ready=false;
    }
  }
  function run(symbol,prices,setup,baseCalc,config){
    const {trigger,exit,fee,limit,from,to}=config;
    const rows=prices.filter(r=>!to||r[0]<=to);
    const logs=[];let skipped=0,open=0,signalsCount=0;
    const ma=average(rows,exit==='ma10'?10:20);
    for(let i=20;i<rows.length-1;i++){
      const bar=rows[i];
      if(from&&bar[0]<from)continue;
      const prefix=rows.slice(0,i+1);
      let yes;
      if(extra[setup])yes=signals(prefix,null)[setup];
      else if(['seed','pull','three'].includes(setup))yes=Swing.setupsAt(prefix)[setup];
      else yes=baseCalc(symbol,prefix)[setup];
      if(!yes)continue;
      signalsCount++;
      const next=rows[i+1],stop=bar[3];
      const price=trigger==='high'?Math.max(next[1],bar[2]):next[1];
      if(next[1]<=stop||price<=stop||price>stop*(1+limit/100)||next[2]<price){skipped++;continue}
      const unit=price-stop,take=price+2*unit;
      let end=null,reason='',j;
      for(j=i+1;j<rows.length;j++){
        const r=rows[j];
        if(j>i+1&&exit!=='two'&&rows[j-1][4]<ma[j-1]){end=r[1];reason='MA exit';break}
        if(exit==='two'&&r[1]>=take){end=r[1];reason='Gap up';break}
        if(r[3]<=stop){end=Math.min(stop,r[1]);reason=end<stop?'Gap down':'Stop';break}
        if(exit==='two'&&r[2]>=take){end=take;reason='2R';break}
      }
      if(end===null){open++;break}
      logs.push({symbol,signal:bar[0],entry:next[0],price,stop,date:rows[j][0],exit:end,reason,
        r:(end-price-price*fee/100)/unit});
      i=j-1;
    }
    return {logs,skipped,open,signalsCount};
  }
  function curve(values,w=700,h=104){
    let sum=0,hi=0,lo=0;
    const pts=[0];
    for(const v of values){sum+=v;hi=Math.max(hi,sum);lo=Math.min(lo,sum);pts.push(sum)}
    const y=v=>6+(hi-v)/(hi-lo||1)*(h-12);
    const path=pts.map((v,i)=>(i?'L':'M')+(i*w/(pts.length-1||1)).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
    return `<svg class="eqLine${sum<0?' loss':''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Cumulative results in closing order">
      <path stroke="currentColor" opacity=".3" stroke-dasharray="4 4" d="M0 ${y(0)} H${w}"/>
      <path d="${path} L${w} ${y(0)} L0 ${y(0)} Z" fill="currentColor" opacity=".08"/>
      <path d="${path}" stroke="currentColor" fill="none" vector-effect="non-scaling-stroke" stroke-width="2"/></svg>`;
  }
  return {fold,average,signals,extra,rules,run,curve,composite,setBenchmark,setAutoBenchmark,decorate,get hasCustom(){return !!custom},get reference(){return reference},get label(){return label}};
})();
if(typeof window!=='undefined')window.Lab=Lab;
if(typeof module!=='undefined')module.exports=Lab;
