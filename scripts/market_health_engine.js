/* T1 India Market Health & Exposure — transparent breadth/rotation regime model.
 * No synthetic index trend, VIX or distribution-day inputs are inferred.
 */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.T1MarketHealth=api;
})(typeof globalThis!=='undefined'?globalThis:window,function(){
  'use strict';
  const REVISION='t1-market-health-r1';
  const finite=Number.isFinite;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  function scoreComponent(key,label,value,weight,sourceDate,source){
    return {key,label,value:finite(value)?Math.round(clamp(value,0,100)*10)/10:null,weight,sourceDate:sourceDate||null,source,status:finite(value)?'available':'unavailable'};
  }
  function posture(score){
    if(!finite(score))return {label:'Insufficient data',bias:'Unavailable'};
    if(score>=75)return {label:'Risk-on',bias:'Higher'};
    if(score>=60)return {label:'Constructive',bias:'Moderate-high'};
    if(score>=45)return {label:'Cautious',bias:'Moderate-low'};
    return {label:'Defensive',bias:'Lower'};
  }
  function build({breadth,groups,latest,benchmark=null}){
    if(!breadth||!Array.isArray(breadth.history)||!groups||!Array.isArray(groups.sectors)||!latest)throw new TypeError('Dated breadth and Groups snapshots are required');
    if(breadth.latest!==latest||groups.latest!==latest)throw new Error('Market Health inputs must share the exact EOD session');
    const b=breadth.history.find(x=>x.date===latest)||null;
    const sectorRows=groups.sectors.filter(x=>x&&finite(x.avgRs));
    const rrgRows=(groups.rrgSectors||[]).filter(x=>x&&['Leading','Improving','Weakening','Lagging'].includes(x.quadrant));
    const sectorStrength=sectorRows.length?100*sectorRows.filter(x=>x.avgRs>=60).length/sectorRows.length:null;
    const rotation=rrgRows.length?100*(rrgRows.filter(x=>x.quadrant==='Leading').length+0.5*rrgRows.filter(x=>x.quadrant==='Improving').length)/rrgRows.length:null;
    const components=[
      scoreComponent('breadth','Market breadth regime',b&&finite(b.breadthRegime)?b.breadthRegime:null,0.60,latest,'T1 StockBee breadth composite'),
      scoreComponent('sectorStrength','Sectors with RS rating ≥60',sectorStrength,0.20,latest,'T1 Groups balanced RS'),
      scoreComponent('sectorRotation','Sector RRG rotation',rotation,0.20,latest,'T1 weekly sector RRG'),
    ];
    const available=components.filter(x=>finite(x.value));
    const availableWeight=available.reduce((n,x)=>n+x.weight,0);
    const score=availableWeight>=0.60?available.reduce((n,x)=>n+x.value*x.weight,0)/availableWeight:null;
    const rounded=finite(score)?Math.round(clamp(score,0,100)):null;
    const p=posture(rounded);
    const history=breadth.history.slice(-90).map(x=>({
      date:x.date,
      score:finite(x.breadthRegime)?Math.round(x.breadthRegime):null,
      stance:x.breadthRegimeStance||'Insufficient data',
      method:'breadth-only',
    }));
    const bs=benchmark?.summary||null;
    const hasBenchTrend=!!(bs&&finite(bs.vsSma50Pct)&&finite(bs.vsSma200Pct));
    const benchmarkStale=!!(hasBenchTrend&&benchmark?.latest&&latest&&benchmark.latest!==latest);
    const hasDist=!!(bs&&finite(bs.distDays25));
    const unavailableInputs=[];
    if(!hasBenchTrend)unavailableInputs.push({key:'benchmarkTrend',label:'NIFTY 50 / NIFTY 500 50-DMA and 200-DMA trend',reason:'Index OHLCV is not present in the canonical EOD input.'});
    else if(benchmarkStale)unavailableInputs.push({key:'benchmarkFreshness',label:'Current-session benchmark close',reason:`Benchmark archive ends ${benchmark.latest}, lagging EOD session ${latest}.`});
    if(!hasDist)unavailableInputs.push({key:'distributionDays',label:'Distribution-day count',reason:'Dated index price and volume sequence is not joined.'});
    unavailableInputs.push({key:'indiaVix',label:'India VIX',reason:'No validated VIX series is joined to this snapshot.'});
    return {
      schema:'t1-market-health-v1',
      revision:REVISION,
      latest,
      version:groups.version||breadth.source?.eodVersion||latest,
      generatedAt:new Date().toISOString(),
      market:'IN',
      currency:'INR',
      healthScore:rounded,
      exposurePosture:p.label,
      exposureBias:p.bias,
      confidence:hasBenchTrend&&!benchmarkStale?'moderate':'limited',
      confidenceReason:hasBenchTrend&&!benchmarkStale
        ?'Nifty 500 trend context is joined from the verified benchmark archive; India VIX remains a separate delayed overlay. This is a regime indicator, not a target portfolio allocation.'
        :benchmarkStale
          ?`Nifty 500 benchmark archive (${benchmark.latest}) lags EOD session (${latest}); benchmark context is shown as stale reference only. This is a breadth-and-rotation regime indicator, not a target portfolio allocation.`
          :'Benchmark-index trend, distribution-day history and India VIX are not joined to this EOD snapshot. This is a breadth-and-rotation regime indicator, not a target portfolio allocation.',
      benchmarkContext:hasBenchTrend?{symbol:benchmark.symbol||'NIFTY 500',latest:benchmark.latest||null,stale:benchmarkStale,last:bs.last,sma50:bs.sma50,sma200:bs.sma200,vsSma50Pct:bs.vsSma50Pct,vsSma200Pct:bs.vsSma200Pct,off52whPct:bs.off52whPct,distDays25:hasDist?bs.distDays25:null}:null,
      components:components.map(x=>({...x,contribution:finite(x.value)&&availableWeight>=0.60?Math.round(x.value*x.weight/availableWeight*10)/10:null})),
      coverage:{
        availableWeight:Math.round(availableWeight*100)/100,
        sectorCount:sectorRows.length,
        rrgSectorCount:rrgRows.length,
        breadthHistorySessions:breadth.history.length,
        historyMode:'breadth-only',
      },
      unavailableInputs,
      methodology:{
        weights:{breadth:0.60,sectorStrength:0.20,sectorRotation:0.20},
        minimumAvailableWeight:0.60,
        sectorStrength:'Share of sectors with average balanced RS rating ≥60.',
        sectorRotation:'Leading sectors count 1.0; Improving sectors count 0.5; Weakening/Lagging count 0.',
        postureBands:[{min:75,label:'Risk-on'},{min:60,label:'Constructive'},{min:45,label:'Cautious'},{min:0,label:'Defensive'}],
        exposureBias:'Qualitative regime label only; no target allocation or position size is generated.',
      },
      history,
      sources:{
        breadthRevision:breadth.revision,
        groupsFormulaRevision:groups.formulaRevision||null,
        breadthLatest:breadth.latest,
        groupsLatest:groups.latest,
        benchmarkLatest:benchmark?.latest||null,
      },
    };
  }
  return {REVISION,build,posture};
});
