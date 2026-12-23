(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BCScan=api;})(typeof globalThis!=='undefined'?globalThis:window,function(){
'use strict';
const finite=Number.isFinite,REVISION='t1-india-scan-r1';
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const sma=(a,n,end=a.length-1)=>end+1<n?null:mean(a.slice(end-n+1,end+1));
const pct=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;
const max=a=>a.length?Math.max(...a):null,min=a=>a.length?Math.min(...a):null;
function valid(b){return Array.isArray(b)&&b.length>=2&&b.every((r,i)=>Array.isArray(r)&&r.length>=6&&typeof r[0]==='string'&&(i===0||r[0]>b[i-1][0])&&[1,2,3,4,5].every(k=>typeof r[k]==='number'&&finite(r[k]))&&Number(r[4])>0&&Number(r[5])>=0);}
function fundamentalsFor(symbol,bySymbol,metaBySymbol){const rows=Array.isArray(bySymbol?.[symbol])?bySymbol[symbol].filter(r=>Array.isArray(r)&&r.length>=6&&typeof r[0]==='string').slice().sort((a,b)=>String(b[0]).localeCompare(String(a[0]))):[];if(!rows.length)return null;const cur=rows[0],yearAgo=String(Number(cur[0].slice(0,4))-1)+cur[0].slice(4),prior=rows.find(r=>r[0]===yearAgo);const growth=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;const meta=metaBySymbol?.[symbol]||{};return {period:cur[0],filed:meta.filed||null,basis:meta.basis||null,filingUrl:meta.url||null,revenue:finite(cur[1])?cur[1]:null,pat:finite(cur[2])?cur[2]:null,eps:finite(cur[3])?cur[3]:null,operatingProfit:finite(cur[4])?cur[4]:null,operatingMargin:finite(cur[5])?cur[5]:null,revenueGrowthYoY:prior?growth(cur[1],prior[1]):null,patGrowthYoY:prior?growth(cur[2],prior[2]):null,epsGrowthYoY:prior?growth(cur[3],prior[3]):null,priorPeriod:prior?.[0]||null};}
function evaluate(symbol,bars,raw,stock,latest,fundamentals){
 if(!valid(bars)||!valid(raw)||bars.length<50||bars.at(-1)[0]!==latest||raw.at(-1)[0]!==latest)return null;
 const c=bars.map(x=>Number(x[4])),h=bars.map(x=>Number(x[2])),l=bars.map(x=>Number(x[3])),v=raw.map(x=>Number(x[5])),n=c.length,close=c[n-1];
 const s20=sma(c,20),s50=sma(c,50),s150=sma(c,150),s200=sma(c,200),s200prev=sma(c,200,n-21);
 const hi=n>=252?max(h.slice(-252)):null,lo=n>=252?min(l.slice(-252)):null,fromLow=pct(close,lo),fromHigh=pct(close,hi);
 const avgVol=sma(v,50),rvol=avgVol>0?v[n-1]/avgVol:null,adr=mean(bars.slice(-20).map(x=>(Number(x[2])-Number(x[3]))/Number(x[4])*100));
 const ret5=pct(close,c[n-6]),ret21=pct(close,c[n-22]),ret63=pct(close,c[n-64]);
 const ups=[],downs=[];for(let i=Math.max(1,n-50);i<n;i++){if(c[i]>c[i-1])ups.push(v[i]);else if(c[i]<c[i-1])downs.push(v[i]);}
 const upDown=mean(ups)!==null&&mean(downs)>0?mean(ups)/mean(downs):null;
 const recentHigh=max(h.slice(-20,-1)),priorVolHigh=n>=252?max(v.slice(-252,-5)):null,volumeBreak=n>=252&&v.slice(-5).some(x=>finite(priorVolHigh)&&x>priorVolHigh);
 const aboveStack=[close,s50,s150,s200].every(finite)&&close>s50&&s50>s150&&s150>s200,trend200=finite(s200)&&finite(s200prev)&&s200>s200prev;
 const checks={history252:n>=252,rs:finite(stock?.rs)&&stock.rs>=70,maStack:aboveStack,rising200:trend200,aboveLow:finite(fromLow)&&fromLow>=30,nearHigh:finite(fromHigh)&&fromHigh>=-25};
 const ranges=[0,1,2].map(k=>{const end=n-k*10,start=Math.max(0,end-10),hh=max(h.slice(start,end)),ll=min(l.slice(start,end));return hh>0?(hh-ll)/hh*100:null;}).reverse();
 const vcp=ranges.length===3&&ranges.every(finite)&&ranges[2]<=8&&ranges[1]<=ranges[0]*.9&&ranges[2]<=ranges[1]*.9&&finite(stock?.rs)&&stock.rs>=70;
 const tight=finite(adr)&&adr<=4&&finite(ret5)&&Math.abs(ret5)<=3&&finite(fromHigh)&&fromHigh>=-15;
 const nearPivot=finite(recentHigh)&&pct(close,recentHigh)>=-5&&pct(close,recentHigh)<=1.5;
 const setups=[];if(vcp)setups.push('VCP (range-contraction proxy)');if(tight)setups.push('Three Weeks Tight proxy');if(nearPivot&&finite(stock?.rs)&&stock.rs>=80)setups.push('Near-pivot leader');if(finite(rvol)&&rvol>=1.5&&finite(ret5)&&ret5>0)setups.push('Volume thrust');
 const f=fundamentals||null;const epsGrowth=f?.epsGrowthYoY??null,salesGrowth=f?.revenueGrowthYoY??null;
 const canslimChecks={leader:finite(stock?.rs)&&stock.rs>=80,newHigh:finite(fromHigh)&&fromHigh>=-15,quarterlyEpsGrowth:finite(epsGrowth)&&epsGrowth>=25,quarterlySalesGrowth:finite(salesGrowth)&&salesGrowth>=25,supplyDemand:finite(upDown)&&upDown>=1.3};const fundamentalsStatus=f?'NSE XBRL quarterly filing joined; annual EPS growth and institutional sponsorship remain unavailable':'unavailable: no validated NSE XBRL quarterly filing joined';
 return {symbol,date:latest,name:stock?.name||'',sector:stock?.sector||'',group:stock?.group||'',close,fundamentals:f?{...f,source:'NSE XBRL',status:'filed'}:{status:'unavailable'},rs:finite(stock?.rs)?stock.rs:null,ret5,ret21,ret63,s20,s50,s150,s200,fromHigh,fromLow,adr20:adr,rvol50:rvol,upDownVolumeRatio:upDown,
 minervini:{pass:Object.values(checks).every(Boolean),score:Math.round(Object.values(checks).filter(Boolean).length/6*100),checks,available:6},
 canslim:{technicalScore:Math.round(Object.values(canslimChecks).filter(Boolean).length/Object.keys(canslimChecks).length*100),checks:canslimChecks,available:Object.keys(canslimChecks).length,missing:[...(finite(epsGrowth)?[]:['current quarterly EPS growth']),...(finite(salesGrowth)?[]:['current quarterly sales growth']),'annual EPS growth','institutional sponsorship'],status:fundamentalsStatus},
 ipo:{eligible:false,status:'unavailable: verified NSE listing-date history is not present in the scan input'},
 setups:{signals:setups,vcpRanges:ranges,nearPivot,qualityScore:Math.round((vcp?40:0)+(tight?25:0)+(nearPivot?20:0)+(finite(stock?.rs)&&stock.rs>=80?15:0))},
 volumeBreakthrough:volumeBreak?{lookback:'252-session history',recentDays:5,volumeMultiple:finite(avgVol)&&avgVol>0?v[n-1]/avgVol:null}:null,
 custom:{aboveSma20:finite(s20)&&close>s20,aboveSma50:finite(s50)&&close>s50,aboveSma200:finite(s200)&&close>s200,near52wHigh:finite(fromHigh)&&fromHigh>=-15,rs70:finite(stock?.rs)&&stock.rs>=70,rs80:finite(stock?.rs)&&stock.rs>=80,volume15:finite(rvol)&&rvol>=1.5},
 dataQuality:{bars:n,rawBars:raw.length,priceDate:bars.at(-1)[0],volumeDate:raw.at(-1)[0],fundamentals:f?'NSE XBRL quarterly':'not joined',listingDate:'not joined'}};
}
function build({seriesBySymbol,rawBySymbol,stocks,latest,fundamentalsBySymbol={},fundamentalsMetaBySymbol={}}){
 if(!seriesBySymbol||!rawBySymbol||!Array.isArray(stocks)||!latest)throw new TypeError('T1 price histories, raw volume histories, stocks and latest date are required');
 const bySymbol=new Map(stocks.map(s=>[s.symbol,s])),rows=[];
 for(const symbol of Object.keys(seriesBySymbol).sort()){const f=fundamentalsFor(symbol,fundamentalsBySymbol,fundamentalsMetaBySymbol);const row=evaluate(symbol,seriesBySymbol[symbol],rawBySymbol[symbol],bySymbol.get(symbol),latest,f);if(row)rows.push(row);}
 return {schema:'t1-india-scan-v1',revision:REVISION,latest,generatedAt:new Date().toISOString(),source:{price:'T1 NSE-backed adjusted EOD',volume:'T1 raw NSE-backed OHLCV',fundamentals:'NSE XBRL quarterly filings where matched; annual EPS and sponsorship not joined',listingDates:'not joined'},coverage:{symbolsEvaluated:rows.length,priceHistories:Object.keys(seriesBySymbol).length,rawVolumeHistories:Object.keys(rawBySymbol).length,fundamentalCoverage:rows.filter(x=>x.fundamentals?.status==='filed').length,fundamentalYoYCoverage:rows.filter(x=>finite(x.fundamentals?.epsGrowthYoY)||finite(x.fundamentals?.revenueGrowthYoY)).length,listingDateCoverage:0},methodology:{minervini:'RS≥70; close>SMA50>SMA150>SMA200; SMA200 rising versus 20 sessions earlier; ≥30% above 252-session low; within 25% of 252-session high.',canslim:'Quarterly EPS and revenue growth from matched NSE XBRL filings, plus technical L/N/S proxies. Annual EPS growth and institutional sponsorship remain unavailable.',ipo:'Disabled until verified dated NSE listing/relisting archive is available.',volume:'252-session volume high in latest five sessions; not a 5-year or since-IPO claim.',setups:'Range-contraction/tightness/near-pivot proxies, not full pattern detectors.',custom:'Technical-only flags; unknown values are not coerced to zero.'},screeners:{minervini:rows.filter(x=>x.minervini.pass).sort((a,b)=>b.rs-a.rs).map(x=>x.symbol),canslim:rows.filter(x=>x.canslim.technicalScore>=66.66).sort((a,b)=>b.canslim.technicalScore-a.canslim.technicalScore).map(x=>x.symbol),volume:rows.filter(x=>x.volumeBreakthrough).sort((a,b)=>(b.volumeBreakthrough.volumeMultiple||0)-(a.volumeBreakthrough.volumeMultiple||0)).map(x=>x.symbol),setups:rows.filter(x=>x.setups.signals.length).sort((a,b)=>b.setups.qualityScore-a.setups.qualityScore).map(x=>x.symbol)},rows};
}
return {REVISION,valid,evaluate,build};
});