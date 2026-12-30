(function(root,factory){const ap=typeof module==='object'&&module.exports?require('./aplus_screener.js'):root.BCAplus;const api=factory(ap);if(typeof module==='object'&&module.exports)module.exports=api;else root.BCScan=api;})(typeof globalThis!=='undefined'?globalThis:window,function(AP){
'use strict';
const finite=Number.isFinite,REVISION='t1-india-scan-r7';
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const sma=(a,n,end=a.length-1)=>end+1<n?null:mean(a.slice(end-n+1,end+1));
const pct=(a,b)=>finite(a)&&finite(b)&&b>0?(a/b-1)*100:null;
const max=a=>a.length?Math.max(...a):null,min=a=>a.length?Math.min(...a):null;
const r2=v=>finite(v)?Math.round(v*100)/100:null;
function valid(b){return Array.isArray(b)&&b.length>=2&&b.every((r,i)=>{if(!Array.isArray(r)||r.length<6||typeof r[0]!=='string'||(i>0&&r[0]<=b[i-1][0]))return false;const o=r[1],h=r[2],l=r[3],c=r[4],v=r[5];return [o,h,l,c,v].every(x=>typeof x==='number'&&finite(x))&&o>0&&h>0&&l>0&&c>0&&v>=0&&h>=Math.max(o,c)-1e-9&&l<=Math.min(o,c)+1e-9;});}
function evaluate(symbol,bars,raw,stock,latest,quarterRows=[],fundMeta={},listingMeta={},ownershipRows=[],annualEpsMeta={}){
 if(!valid(bars)||!valid(raw)||bars.length<50||bars.length!==raw.length||bars.at(-1)[0]!==latest||raw.at(-1)[0]!==latest||bars.some((b,i)=>b[0]!==raw[i][0]))return null;
 const c=bars.map(x=>Number(x[4])),h=bars.map(x=>Number(x[2])),l=bars.map(x=>Number(x[3])),v=raw.map(x=>Number(x[5])),n=c.length,close=c[n-1];
 const s20=sma(c,20),s50=sma(c,50),s50prev=sma(c,50,n-21),s150=sma(c,150),s200=sma(c,200),s200prev=sma(c,200,n-21);
 const hi=n>=252?max(h.slice(-252)):null,lo=n>=252?min(l.slice(-252)):null,fromLow=pct(close,lo),fromHigh=pct(close,hi);
 const avgVol=sma(v,50),rvol=avgVol>0?v[n-1]/avgVol:null,adr=mean(bars.slice(-20).map(x=>(Number(x[2])-Number(x[3]))/Number(x[4])*100));
 const ret5=pct(close,c[n-6]),ret10=pct(close,c[n-11]),ret21=pct(close,c[n-22]),ret63=pct(close,c[n-64]);
 const ups=[],downs=[];for(let i=Math.max(1,n-50);i<n;i++){if(c[i]>c[i-1])ups.push(v[i]);else if(c[i]<c[i-1])downs.push(v[i]);}
 const upDown=mean(ups)!==null&&mean(downs)>0?mean(ups)/mean(downs):null;
 const recentHigh=max(h.slice(-20,-1)),priorVolHigh=n>=252?max(v.slice(-252,-5)):null,volumeBreak=n>=252&&v.slice(-5).some(x=>finite(priorVolHigh)&&x>priorVolHigh),peakVol5=max(v.slice(-5));
 const aboveStack=[close,s50,s150,s200].every(finite)&&close>s50&&s50>s150&&s150>s200,trend200=finite(s200)&&finite(s200prev)&&s200>s200prev;
 const checks={history252:n>=252,rs:finite(stock?.rs)&&stock.rs>=70,maStack:aboveStack,rising200:trend200,aboveLow:finite(fromLow)&&fromLow>=30,nearHigh:finite(fromHigh)&&fromHigh>=-25};
 const ranges=[0,1,2].map(k=>{const end=n-k*10,start=Math.max(0,end-10),hh=max(h.slice(start,end)),ll=min(l.slice(start,end));return hh>0&&ll>0?(hh-ll)/hh*100:null;}).reverse();
 const vcpTrendOk=finite(s50)&&close>s50&&(!finite(s200)||s50>=s200)&&(!finite(fromHigh)||fromHigh>=-30);
 const vcp=n>=30&&vcpTrendOk&&ranges.length===3&&ranges.every(finite)&&ranges[2]<=8&&ranges[1]<=ranges[0]*.9&&ranges[2]<=ranges[1]*.9&&finite(stock?.rs)&&stock.rs>=70;
 const tight=finite(adr)&&adr<=4&&finite(ret5)&&Math.abs(ret5)<=3&&finite(fromHigh)&&fromHigh>=-15;
 const nearPivot=finite(recentHigh)&&pct(close,recentHigh)>=-5&&pct(close,recentHigh)<=1.5;
 const setups=[];if(vcp)setups.push('VCP (range-contraction proxy)');if(tight)setups.push('Three Weeks Tight proxy');if(nearPivot&&finite(stock?.rs)&&stock.rs>=80)setups.push('Near-pivot leader');if(finite(rvol)&&rvol>=1.5&&finite(ret5)&&ret5>0)setups.push('Volume thrust');
 const validIso=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(Date.parse(d)).toISOString().slice(0,10)===d;
 const validQuarter=d=>validIso(d)&&[[3,31],[6,30],[9,30],[12,31]].some(([m,day])=>Number(d.slice(5,7))===m&&Number(d.slice(8,10))===day);
 const filed=validIso(fundMeta?.filed)?fundMeta.filed:null;
 // Never use a filing that was published after the scan's as-of date.
 // Deduplicate by quarter end so duplicate rows cannot skew TTM or YoY joins.
 const qMap=new Map();
 if(filed&&filed<=latest&&Array.isArray(quarterRows)){
  for(const r of quarterRows){
   if(!Array.isArray(r)||!validQuarter(r[0])||r[0]>filed)continue;
   const prev=qMap.get(r[0]);
   const scoreRow=x=>[x[1],x[2],x[3],x[4],x[5]].filter(finite).length;
   if(!prev||scoreRow(r)>scoreRow(prev))qMap.set(r[0],r);
  }
 }
 const qRows=[...qMap.values()].sort((a,b)=>b[0].localeCompare(a[0]));
 // Allow one filing cycle after quarter end. Older results belong in Research.
 const quarterNumber=d=>Number(d.slice(0,4))*4+Math.ceil(Number(d.slice(5,7))/3);
 const lastCompleted=quarterNumber(latest)-(validQuarter(latest)?0:1);
 if(qRows.length && quarterNumber(qRows[0][0])<lastCompleted-1) qRows.length=0;
 const latestQuarter=qRows[0]||null;
 let priorQuarter=null;
 if(latestQuarter){const priorDate=String(Number(latestQuarter[0].slice(0,4))-1)+latestQuarter[0].slice(4);priorQuarter=qRows.find(r=>r[0]===priorDate)||null;}
 const yoy=(current,prior)=>finite(current)&&finite(prior)&&prior>0?Math.round((current/prior-1)*1000)/10:null;
 const quarterEnds=(date,count)=>{const out=[];let y=Number(date.slice(0,4)),m=Number(date.slice(5,7));for(let i=0;i<count;i++){out.push(y+'-'+String(m).padStart(2,'0')+'-'+String(m===3?31:m===6||m===9?30:31));m-=3;if(m<=0){m+=12;y--;}}return out;};
 const qByDate=new Map(qRows.filter(r=>typeof r[0]==='string').map(r=>[r[0],r]));
 const ttmDates=latestQuarter?quarterEnds(latestQuarter[0],8):[];
 const ttmRows=ttmDates.map(d=>qByDate.get(d)||null);
 const ttmReady=ttmRows.length===8&&ttmRows.every(r=>r&&finite(r[3]));
 const ttmEps=ttmReady?ttmRows.slice(0,4).reduce((n,r)=>n+r[3],0):null;
 const priorTtmEps=ttmReady?ttmRows.slice(4,8).reduce((n,r)=>n+r[3],0):null;
 const ttmEpsGrowth=finite(ttmEps)&&finite(priorTtmEps)&&priorTtmEps>0?yoy(ttmEps,priorTtmEps):null;
 const ownByDate=new Map((Array.isArray(ownershipRows)?ownershipRows:[]).filter(r=>Array.isArray(r)&&validQuarter(r[0])&&r[0]<=latest&&validIso(r[8])&&r[0]<=r[8]&&r[8]<=latest&&finite(r[2])&&finite(r[3])).map(r=>[r[0],r]));
 const latestOwnershipDate=[...ownByDate.keys()].sort().at(-1)||null;
 const ownDates=latestOwnershipDate?quarterEnds(latestOwnershipDate,2):[];
 const ownLatest=ownDates.length?ownByDate.get(ownDates[0]):null;
 const ownPrior=ownDates.length>1?ownByDate.get(ownDates[1]):null;
 const institutionPct=ownLatest?ownLatest[2]+ownLatest[3]:null;
 const priorInstitutionPct=ownPrior?ownPrior[2]+ownPrior[3]:null;
 const institutionChange=finite(institutionPct)&&finite(priorInstitutionPct)?Math.round((institutionPct-priorInstitutionPct)*100)/100:null;
 const asOfFinancialYear=Number(latest.slice(0,4))-(Number(latest.slice(5,7))<4?1:0);
 const annualYear=Number(annualEpsMeta?.year);
 const annualPriorYear=Number(annualEpsMeta?.priorYear);
 const annualEpsAvailable=Number.isInteger(annualYear)&&Number.isInteger(annualPriorYear)&&annualYear<=asOfFinancialYear&&annualYear>=asOfFinancialYear-1&&annualPriorYear===annualYear-1&&finite(annualEpsMeta?.eps)&&finite(annualEpsMeta?.priorEps)&&finite(annualEpsMeta?.growthPct)&&annualEpsMeta.priorEps>0;
 const fundamentals={
  annualEps:annualEpsAvailable?Math.round(annualEpsMeta.eps*100)/100:null,
  priorAnnualEps:annualEpsAvailable?Math.round(annualEpsMeta.priorEps*100)/100:null,
  annualEpsGrowth:annualEpsAvailable?annualEpsMeta.growthPct:null,
  annualEpsYear:annualEpsAvailable?annualYear:null,
  annualEpsPriorYear:annualEpsAvailable?annualPriorYear:null,
  annualEpsBasis:annualEpsAvailable?String(annualEpsMeta.basis||'unknown'):null,
  annualEpsSourceUrl:annualEpsAvailable?String(annualEpsMeta.sourceUrl||''):null,
  latestQuarter:latestQuarter?.[0]||null,
  comparisonQuarter:priorQuarter?.[0]||null,
  revenueYoy:priorQuarter?yoy(latestQuarter?.[1],priorQuarter[1]):null,
  patYoy:priorQuarter?yoy(latestQuarter?.[2],priorQuarter[2]):null,
  epsYoy:priorQuarter?yoy(latestQuarter?.[3],priorQuarter[3]):null,
  ttmEps:finite(ttmEps)?Math.round(ttmEps*100)/100:null,
  priorTtmEps:finite(priorTtmEps)?Math.round(priorTtmEps*100)/100:null,
  ttmEpsGrowth,
  ttmEpsPeriods:ttmReady?ttmDates:null,
  filed:latestQuarter?filed:null,
  basis:latestQuarter&&typeof fundMeta?.basis==='string'&&fundMeta.basis?fundMeta.basis:null,
 };
 const ownership={latestQuarter:ownLatest?.[0]||null,priorQuarter:ownPrior?.[0]||null,
  fiiDiiPct:finite(institutionPct)?Math.round(institutionPct*100)/100:null,
  priorFiiDiiPct:finite(priorInstitutionPct)?Math.round(priorInstitutionPct*100)/100:null,
  fiiDiiChangePp:institutionChange};
 const canslimChecks={leader:finite(stock?.rs)&&stock.rs>=80,newHigh:finite(fromHigh)&&fromHigh>=-15,supplyDemand:finite(upDown)&&upDown>=1.3};
 const fundamentalChecks={
  quarterlyEpsGrowth:finite(fundamentals.epsYoy)?fundamentals.epsYoy>=25:null,
  quarterlySalesGrowth:finite(fundamentals.revenueYoy)?fundamentals.revenueYoy>=25:null,
  annualEpsGrowth:finite(fundamentals.annualEpsGrowth)?fundamentals.annualEpsGrowth>=25:null,
  ttmEpsGrowth:finite(fundamentals.ttmEpsGrowth)?fundamentals.ttmEpsGrowth>=25:null,
  institutionalSponsorship:finite(ownership.fiiDiiChangePp)?ownership.fiiDiiChangePp>0:null,
 };
 const fundamentalAvailable=Object.values(fundamentalChecks).filter(v=>v!==null).length;
 // Score confirmed passes out of all five checks. Missing values remain
 // unknown and sponsorship alone cannot generate a growth score.
 const hasQuarterlyComparison=finite(fundamentals.epsYoy)||finite(fundamentals.revenueYoy);
 const fundamentalScore=hasQuarterlyComparison
  ? Math.round(Object.values(fundamentalChecks).filter(v=>v===true).length/Object.keys(fundamentalChecks).length*100)
  : null;
 const fundamentalsStatus=latestQuarter?'partial quarterly XBRL joined':'quarterly XBRL unavailable';
 const listingDate=typeof listingMeta==='string'?listingMeta:listingMeta?.listingDate;
 const validListing=typeof listingDate==='string'&&listingDate.length===10&&listingDate[4]==='-'&&listingDate[7]==='-'&&Number.isFinite(Date.parse(listingDate))&&new Date(Date.parse(listingDate)).toISOString().slice(0,10)===listingDate&&listingDate<=latest;
 const listingAgeDays=validListing?Math.floor((Date.parse(latest+'T00:00:00Z')-Date.parse(listingDate+'T00:00:00Z'))/86400000):null;
 const listing={available:validListing,listingDate:validListing?listingDate:null,ageDays:listingAgeDays,
  series:typeof listingMeta?.series==='string'&&listingMeta.series?listingMeta.series:null,
  isin:typeof listingMeta?.isin==='string'&&listingMeta.isin?listingMeta.isin:null};
 // Precompute full-history A+ base & volume evidence using adjusted bars for price
 // and raw bars for volume so browsers never depend on on-demand chart downloads.
 let aplus=null;
 if(AP?.analyzeBase&&AP?.analyzeVolume){
  const bRes=AP.analyzeBase(bars,{threeWeeksTight:!!stock?.swing?.three,listingAgeDays,isFirstPullback:!!stock?.swing?.pull});
  const vRes=AP.analyzeVolume(bars,raw,stock?.deliveryInfo||null);
  const offAthPct=n>=252&&max(h)>0?Math.round(((close/max(h))-1)*1000)/10:null;
  aplus={
   v:AP.REVISION,barsCount:n,s20:r2(s20),s50:r2(s50),s150:r2(s150),s200:r2(s200),
   rising50:finite(s50)&&finite(s50prev)?s50>s50prev:null,ret10:r2(ret10),offAthPct,upBar:n>=2?c[n-1]>c[n-2]:null,
   base:{pattern:bRes.pattern,confidence:bRes.confidence,baseDuration:bRes.baseDuration,baseDepthPct:bRes.baseDepthPct,contractionCount:bRes.contractionCount,isGenuineVcp:!!bRes.isGenuineVcp,atrContractionRatio:bRes.atrContractionRatio,rangeCompressionRatio:bRes.rangeCompressionRatio,volumeContractionRatio:bRes.volumeContractionRatio,pivot:bRes.pivot,distanceToPivotPct:bRes.distanceToPivotPct,failedAttemptsCount:bRes.failedAttemptsCount,overheadSupplyPct:bRes.overheadSupplyPct,structuralLow:bRes.structuralLow,trendPosition:bRes.trendPosition,score15:bRes.score15},
   volume:{classification:vRes.classification,rvol10:vRes.rvol10,rvol20:vRes.rvol20,rvol50:vRes.rvol50,udvr20:vRes.udvr20,udvr50:vRes.udvr50,accumDays20:vRes.accumDays20,distDays20:vRes.distDays20,volDryUpRatio:vRes.volDryUpRatio,pocketPivot:!!vRes.pocketPivot,obvSlope20:vRes.obvSlope20,obvNearHigh63:!!vRes.obvNearHigh63,obvNewHighBeforePrice:!!vRes.obvNewHighBeforePrice,mfi14:vRes.mfi14,deliveryPct:vRes.deliveryPct,deliveryAvg20:vRes.deliveryAvg20,deliveryRatio:vRes.deliveryRatio,evidence:Array.isArray(vRes.evidence)?vRes.evidence.slice(0,3):[],score15:vRes.score15},
  };
 }
 return {symbol,date:latest,name:stock?.name||'',sector:stock?.sector||'',group:stock?.group||'',close,rs:finite(stock?.rs)?stock.rs:null,ret5,ret21,ret63,s20,s50,s150,s200,fromHigh,fromLow,adr20:adr,rvol50:rvol,upDownVolumeRatio:upDown,
 minervini:{pass:Object.values(checks).every(Boolean),score:Math.round(Object.values(checks).filter(Boolean).length/6*100),checks,available:6},
 canslim:{technicalScore:Object.values(canslimChecks).filter(Boolean).length/3*100,checks:canslimChecks,available:3,fundamentalChecks,fundamentalAvailable,fundamentalMissingCount:Object.values(fundamentalChecks).filter(v=>v===null).length,fundamentalScore,status:fundamentalsStatus},
 fundamentals,
 ownership,
 listing,
 ipo:{eligible:false},
 aplus,
 setups:{signals:setups,vcpRanges:ranges,nearPivot,qualityScore:Math.round((vcp?40:0)+(tight?25:0)+(nearPivot?20:0)+(finite(stock?.rs)&&stock.rs>=80?15:0))},
 volumeBreakthrough:volumeBreak?{lookback:'252-session history',recentDays:5,volumeMultiple:finite(avgVol)&&avgVol>0?v[n-1]/avgVol:null,peakVolumeMultiple:finite(avgVol)&&avgVol>0&&finite(peakVol5)?peakVol5/avgVol:null}:null,
 custom:{aboveSma20:finite(s20)&&close>s20,aboveSma50:finite(s50)&&close>s50,aboveSma200:finite(s200)&&close>s200,near52wHigh:finite(fromHigh)&&fromHigh>=-15,rs70:finite(stock?.rs)&&stock.rs>=70,rs80:finite(stock?.rs)&&stock.rs>=80,volume15:finite(rvol)&&rvol>=1.5},
 dataQuality:{bars:n,rawBars:raw.length,priceDate:bars.at(-1)[0],volumeDate:raw.at(-1)[0],fundamentals:latestQuarter?'quarterly_xbrl_joined':'unavailable',listingDate:listing.available?'nse_listing_date_joined':'unavailable'}};
}
function compactRow(r){
 return {
  symbol:r.symbol,date:r.date,name:r.name,sector:r.sector,group:r.group,
  close:r.close,rs:r.rs,ret5:r.ret5,ret21:r.ret21,ret63:r.ret63,
  fromHigh:r.fromHigh,fromLow:r.fromLow,adr20:r.adr20,rvol50:r.rvol50,upDownVolumeRatio:r.upDownVolumeRatio,
  minervini:{pass:r.minervini.pass,score:r.minervini.score,checks:r.minervini.checks},
  canslim:{technicalScore:r.canslim.technicalScore,fundamentalChecks:r.canslim.fundamentalChecks,
   fundamentalAvailable:r.canslim.fundamentalAvailable,fundamentalMissingCount:r.canslim.fundamentalMissingCount,
   fundamentalScore:r.canslim.fundamentalScore},
  fundamentals:{latestQuarter:r.fundamentals.latestQuarter,comparisonQuarter:r.fundamentals.comparisonQuarter,
   revenueYoy:r.fundamentals.revenueYoy,patYoy:r.fundamentals.patYoy,epsYoy:r.fundamentals.epsYoy,
   annualEps:r.fundamentals.annualEps,priorAnnualEps:r.fundamentals.priorAnnualEps,annualEpsGrowth:r.fundamentals.annualEpsGrowth,annualEpsYear:r.fundamentals.annualEpsYear,annualEpsPriorYear:r.fundamentals.annualEpsPriorYear,annualEpsBasis:r.fundamentals.annualEpsBasis,annualEpsSourceUrl:r.fundamentals.annualEpsSourceUrl,
   ttmEps:r.fundamentals.ttmEps,priorTtmEps:r.fundamentals.priorTtmEps,ttmEpsGrowth:r.fundamentals.ttmEpsGrowth,ttmEpsPeriods:r.fundamentals.ttmEpsPeriods,
   filed:r.fundamentals.filed,basis:r.fundamentals.basis},
  ownership:{latestQuarter:r.ownership.latestQuarter,priorQuarter:r.ownership.priorQuarter,
   fiiDiiPct:r.ownership.fiiDiiPct,priorFiiDiiPct:r.ownership.priorFiiDiiPct,fiiDiiChangePp:r.ownership.fiiDiiChangePp},
  listing:{available:r.listing.available,listingDate:r.listing.listingDate,ageDays:r.listing.ageDays,
   series:r.listing.series,isin:r.listing.isin},
  aplus:AP?.packPrecomputed?AP.packPrecomputed(r.aplus):(r.aplus||null),
  setups:{signals:r.setups.signals,qualityScore:r.setups.qualityScore},
  volumeBreakthrough:r.volumeBreakthrough,custom:r.custom,
  dataQuality:{priceDate:r.dataQuality.priceDate,volumeDate:r.dataQuality.volumeDate}
 };
}
function build({seriesBySymbol,rawBySymbol,stocks,latest,fundamentalsBySymbol={},fundamentalsMetaBySymbol={},listingDateBySymbol={},ownershipBySymbol={},annualEpsBySymbol={}}){
 if(!seriesBySymbol||!rawBySymbol||!Array.isArray(stocks)||!latest)throw new TypeError('T1 price histories, raw volume histories, stocks and latest date are required');
 const bySymbol=new Map(stocks.map(s=>[s.symbol,s])),rows=[];
 for(const symbol of Object.keys(seriesBySymbol).sort()){const row=evaluate(symbol,seriesBySymbol[symbol],rawBySymbol[symbol],bySymbol.get(symbol),latest,fundamentalsBySymbol?.[symbol]||[],fundamentalsMetaBySymbol?.[symbol]||{},listingDateBySymbol?.[symbol]||{},ownershipBySymbol?.[symbol]||[],annualEpsBySymbol?.[symbol]||{});if(row)rows.push(row);}
 const fundamentalCoverage=rows.filter(r=>r.fundamentals.latestQuarter).length;
 const fundamentalYoYCoverage=rows.filter(r=>finite(r.fundamentals.epsYoy)||finite(r.fundamentals.revenueYoy)).length;
 const listingDateCoverage=rows.filter(r=>r.listing.available).length;
 const annualEpsGrowthCoverage=rows.filter(r=>finite(r.fundamentals.annualEpsGrowth)).length;
 const ttmEpsGrowthCoverage=rows.filter(r=>finite(r.fundamentals.ttmEpsGrowth)).length;
 const institutionalSponsorshipCoverage=rows.filter(r=>finite(r.ownership.fiiDiiChangePp)).length;
 return {schema:'t1-india-scan-v1',revision:REVISION,latest,generatedAt:new Date().toISOString(),source:{price:'T1 NSE-backed adjusted EOD',volume:'T1 raw NSE-backed OHLCV',fundamentals:fundamentalCoverage?'NSE XBRL quarterly results (upstream redistribution terms unverified)':'not joined',listingDates:listingDateCoverage?'NSE India EQUITY_L.csv (NSE listing date; not original IPO date)':'not joined'},coverage:{symbolsEvaluated:rows.length,priceHistories:Object.keys(seriesBySymbol).length,rawVolumeHistories:Object.keys(rawBySymbol).length,fundamentalCoverage,fundamentalYoYCoverage,annualEpsGrowthCoverage,ttmEpsGrowthCoverage,institutionalSponsorshipCoverage,listingDateCoverage},methodology:{minervini:'RS≥70; close>SMA50>SMA150>SMA200; SMA200 rising versus 21 sessions earlier; ≥30% above 252-session low; within 25% of 252-session high.',canslim:'Technical L/N/S proxy. Fundamental score awards 20 points per confirmed check and requires comparable EPS or sales for one of the last two completed quarters. Only the last two completed fiscal years qualify as the end of an annual pair. Annual EPS growth is sourced from CC BY 4.0 annual-report extracts with provider-flagged years excluded; TTM EPS is a separate four-quarter XBRL proxy; institutional sponsorship is proxied by reported FII+DII ownership change between two filed quarters.',ipo:'Official NSE DATE OF LISTING is shown as NSE listing age only; it is not treated as original IPO age or first-exchange listing date.',volume:'252-session volume high in latest five sessions; not a 5-year or since-IPO claim.',setups:'Range-contraction/tightness/near-pivot proxies (VCP requires uptrend above SMA50 and within 30% of 52W high), not full pattern detectors.',custom:'Technical-only flags; unknown values are not coerced to zero.'},screeners:{recentNseListings:rows.filter(x=>x.listing.available&&x.listing.ageDays<=365).sort((a,b)=>a.listing.ageDays-b.listing.ageDays).map(x=>x.symbol),minervini:rows.filter(x=>x.minervini.pass).sort((a,b)=>b.rs-a.rs||a.symbol.localeCompare(b.symbol)).map(x=>x.symbol),canslim:rows.filter(x=>x.canslim.technicalScore>=66.66).sort((a,b)=>b.canslim.technicalScore-a.canslim.technicalScore||(b.rs||0)-(a.rs||0)||a.symbol.localeCompare(b.symbol)).map(x=>x.symbol),volume:rows.filter(x=>x.volumeBreakthrough).sort((a,b)=>(b.volumeBreakthrough.peakVolumeMultiple||b.volumeBreakthrough.volumeMultiple||0)-(a.volumeBreakthrough.peakVolumeMultiple||a.volumeBreakthrough.volumeMultiple||0)||a.symbol.localeCompare(b.symbol)).map(x=>x.symbol),setups:rows.filter(x=>x.setups.signals.length).sort((a,b)=>b.setups.qualityScore-a.setups.qualityScore||(b.rs||0)-(a.rs||0)||a.symbol.localeCompare(b.symbol)).map(x=>x.symbol)},rows};
}
return {REVISION,valid,evaluate,compactRow,build};
});