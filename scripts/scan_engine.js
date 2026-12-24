(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BCScan=api;})(typeof globalThis!=='undefined'?globalThis:window,function(){
'use strict';
const finite=Number.isFinite,REVISION='t1-india-scan-r5';
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const sma=(a,n,end=a.length-1)=>end+1<n?null:mean(a.slice(end-n+1,end+1));
const pct=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;
const max=a=>a.length?Math.max(...a):null,min=a=>a.length?Math.min(...a):null;
function valid(b){return Array.isArray(b)&&b.length>=2&&b.every((r,i)=>Array.isArray(r)&&r.length>=6&&typeof r[0]==='string'&&(i===0||r[0]>b[i-1][0])&&[1,2,3,4,5].every(k=>typeof r[k]==='number'&&finite(r[k]))&&Number(r[4])>0&&Number(r[5])>=0);}
function evaluate(symbol,bars,raw,stock,latest,quarterRows=[],fundMeta={},listingMeta={}){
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
 const filed=typeof fundMeta?.filed==='string'&&fundMeta.filed.length===10&&Number.isFinite(Date.parse(fundMeta.filed))&&new Date(Date.parse(fundMeta.filed)).toISOString().slice(0,10)===fundMeta.filed?fundMeta.filed:null;
 // Never use a filing that was published after the scan's as-of date.
 const qRows=filed&&filed<=latest&&Array.isArray(quarterRows)?quarterRows.filter(r=>Array.isArray(r)&&typeof r[0]==='string'&&r[0].length===10&&r[0]<=latest):[];
 const latestQuarter=qRows[0]||null;
 let priorQuarter=null;
 if(latestQuarter){const priorDate=String(Number(latestQuarter[0].slice(0,4))-1)+latestQuarter[0].slice(4);priorQuarter=qRows.find(r=>r[0]===priorDate)||null;}
 const yoy=(current,prior)=>finite(current)&&finite(prior)&&prior>0?Math.round((current/prior-1)*1000)/10:null;
 const fundamentals={
  latestQuarter:latestQuarter?.[0]||null,
  comparisonQuarter:priorQuarter?.[0]||null,
  revenueYoy:priorQuarter?yoy(latestQuarter?.[1],priorQuarter[1]):null,
  patYoy:priorQuarter?yoy(latestQuarter?.[2],priorQuarter[2]):null,
  epsYoy:priorQuarter?yoy(latestQuarter?.[3],priorQuarter[3]):null,
 };
 const canslimChecks={leader:finite(stock?.rs)&&stock.rs>=80,newHigh:finite(fromHigh)&&fromHigh>=-15,supplyDemand:finite(upDown)&&upDown>=1.3};
 const fundamentalChecks={
  quarterlyEpsGrowth:finite(fundamentals.epsYoy)?fundamentals.epsYoy>=25:null,
  quarterlySalesGrowth:finite(fundamentals.revenueYoy)?fundamentals.revenueYoy>=25:null,
  annualEpsGrowth:null,
  institutionalSponsorship:null,
 };
 const fundamentalAvailable=Object.values(fundamentalChecks).filter(v=>v!==null).length;
 const fundamentalsStatus=latestQuarter?'partial quarterly XBRL joined':'quarterly XBRL unavailable';
 const listingDate=typeof listingMeta==='string'?listingMeta:listingMeta?.listingDate;
 const validListing=typeof listingDate==='string'&&listingDate.length===10&&listingDate[4]==='-'&&listingDate[7]==='-'&&Number.isFinite(Date.parse(listingDate))&&new Date(Date.parse(listingDate)).toISOString().slice(0,10)===listingDate&&listingDate<=latest;
 const listingAgeDays=validListing?Math.floor((Date.parse(latest+'T00:00:00Z')-Date.parse(listingDate+'T00:00:00Z'))/86400000):null;
 const listing={available:validListing,listingDate:validListing?listingDate:null,ageDays:listingAgeDays};
 return {symbol,date:latest,name:stock?.name||'',sector:stock?.sector||'',group:stock?.group||'',close,rs:finite(stock?.rs)?stock.rs:null,ret5,ret21,ret63,s20,s50,s150,s200,fromHigh,fromLow,adr20:adr,rvol50:rvol,upDownVolumeRatio:upDown,
 minervini:{pass:Object.values(checks).every(Boolean),score:Math.round(Object.values(checks).filter(Boolean).length/6*100),checks,available:6},
 canslim:{technicalScore:Object.values(canslimChecks).filter(Boolean).length/3*100,checks:canslimChecks,available:3,fundamentalChecks,fundamentalAvailable,fundamentalMissingCount:Object.values(fundamentalChecks).filter(v=>v===null).length,fundamentalScore:fundamentalAvailable?Math.round(Object.values(fundamentalChecks).filter(v=>v===true).length/fundamentalAvailable*100):null,status:fundamentalsStatus},
 fundamentals,
 listing,
 ipo:{eligible:false},
 setups:{signals:setups,vcpRanges:ranges,nearPivot,qualityScore:Math.round((vcp?40:0)+(tight?25:0)+(nearPivot?20:0)+(finite(stock?.rs)&&stock.rs>=80?15:0))},
 volumeBreakthrough:volumeBreak?{lookback:'252-session history',recentDays:5,volumeMultiple:finite(avgVol)&&avgVol>0?v[n-1]/avgVol:null}:null,
 custom:{aboveSma20:finite(s20)&&close>s20,aboveSma50:finite(s50)&&close>s50,aboveSma200:finite(s200)&&close>s200,near52wHigh:finite(fromHigh)&&fromHigh>=-15,rs70:finite(stock?.rs)&&stock.rs>=70,rs80:finite(stock?.rs)&&stock.rs>=80,volume15:finite(rvol)&&rvol>=1.5},
 dataQuality:{bars:n,rawBars:raw.length,priceDate:bars.at(-1)[0],volumeDate:raw.at(-1)[0],fundamentals:latestQuarter?'quarterly_xbrl_joined':'unavailable',listingDate:listing.available?'nse_listing_date_joined':'unavailable'}};
}
function compactRows(rows){
 return (Array.isArray(rows)?rows:[]).map(r=>({
  symbol:r.symbol,date:r.date,name:r.name,sector:r.sector,group:r.group,close:r.close,rs:r.rs,
  ret5:r.ret5,ret21:r.ret21,ret63:r.ret63,fromHigh:r.fromHigh,fromLow:r.fromLow,
  minervini:{pass:r.minervini?.pass===true,score:r.minervini?.score??null,checks:r.minervini?.checks||{}},
  canslim:{technicalScore:r.canslim?.technicalScore??null,checks:r.canslim?.checks||{},
   fundamentalChecks:r.canslim?.fundamentalChecks||{},fundamentalAvailable:r.canslim?.fundamentalAvailable??0,
   fundamentalScore:r.canslim?.fundamentalScore??null,status:r.canslim?.status||'unavailable'},
  fundamentals:{latestQuarter:r.fundamentals?.latestQuarter||null,comparisonQuarter:r.fundamentals?.comparisonQuarter||null,
   revenueYoy:r.fundamentals?.revenueYoy??null,patYoy:r.fundamentals?.patYoy??null,epsYoy:r.fundamentals?.epsYoy??null,
   filed:r.fundamentals?.filed||null,basis:r.fundamentals?.basis||null,status:r.fundamentals?.status||'unavailable'},
  listing:{available:r.listing?.available===true,listingDate:r.listing?.listingDate||null,
   ageDays:r.listing?.ageDays??null,series:r.listing?.series||null,isin:r.listing?.isin||null},
  setups:{signals:Array.isArray(r.setups?.signals)?r.setups.signals:[],qualityScore:r.setups?.qualityScore??0,nearPivot:r.setups?.nearPivot===true},
  volumeBreakthrough:r.volumeBreakthrough||null,
  custom:r.custom||{}
 }));
}
function build({seriesBySymbol,rawBySymbol,stocks,latest,fundamentalsBySymbol={},fundamentalsMetaBySymbol={},listingDateBySymbol={}}){
 if(!seriesBySymbol||!rawBySymbol||!Array.isArray(stocks)||!latest)throw new TypeError('T1 price histories, raw volume histories, stocks and latest date are required');
 const bySymbol=new Map(stocks.map(s=>[s.symbol,s])),rows=[];
 for(const symbol of Object.keys(seriesBySymbol).sort()){const row=evaluate(symbol,seriesBySymbol[symbol],rawBySymbol[symbol],bySymbol.get(symbol),latest,fundamentalsBySymbol?.[symbol]||[],fundamentalsMetaBySymbol?.[symbol]||{},listingDateBySymbol?.[symbol]||{});if(row)rows.push(row);}
 const fundamentalCoverage=rows.filter(r=>r.fundamentals.latestQuarter).length;
 const fundamentalYoYCoverage=rows.filter(r=>finite(r.fundamentals.epsYoy)||finite(r.fundamentals.revenueYoy)).length;
 const listingDateCoverage=rows.filter(r=>r.listing.available).length;
 return {schema:'t1-india-scan-v1',revision:REVISION,latest,generatedAt:new Date().toISOString(),source:{price:'T1 NSE-backed adjusted EOD',volume:'T1 raw NSE-backed OHLCV',fundamentals:fundamentalCoverage?'NSE XBRL quarterly results (upstream redistribution terms unverified)':'not joined',listingDates:listingDateCoverage?'NSE India EQUITY_L.csv (NSE listing date; not original IPO date)':'not joined'},coverage:{symbolsEvaluated:rows.length,priceHistories:Object.keys(seriesBySymbol).length,rawVolumeHistories:Object.keys(rawBySymbol).length,fundamentalCoverage,fundamentalYoYCoverage,listingDateCoverage},methodology:{minervini:'RS≥70; close>SMA50>SMA150>SMA200; SMA200 rising versus 20 sessions earlier; ≥30% above 252-session low; within 25% of 252-session high.',canslim:'Technical L/N/S proxy plus partial quarterly XBRL EPS/sales growth; annual EPS growth and institutional sponsorship remain unavailable.',ipo:'Official NSE DATE OF LISTING is shown as NSE listing age only; it is not treated as original IPO age or first-exchange listing date.',volume:'252-session volume high in latest five sessions; not a 5-year or since-IPO claim.',setups:'Range-contraction/tightness/near-pivot proxies, not full pattern detectors.',custom:'Technical-only flags; unknown values are not coerced to zero.'},screeners:{recentNseListings:rows.filter(x=>x.listing.available&&x.listing.ageDays<=365).sort((a,b)=>a.listing.ageDays-b.listing.ageDays).map(x=>x.symbol),minervini:rows.filter(x=>x.minervini.pass).sort((a,b)=>b.rs-a.rs).map(x=>x.symbol),canslim:rows.filter(x=>x.canslim.technicalScore>=66.66).sort((a,b)=>b.canslim.technicalScore-a.canslim.technicalScore).map(x=>x.symbol),volume:rows.filter(x=>x.volumeBreakthrough).sort((a,b)=>(b.volumeBreakthrough.volumeMultiple||0)-(a.volumeBreakthrough.volumeMultiple||0)).map(x=>x.symbol),setups:rows.filter(x=>x.setups.signals.length).sort((a,b)=>b.setups.qualityScore-a.setups.qualityScore).map(x=>x.symbol)},rows};
}
return {REVISION,valid,evaluate,compactRows,build};
});