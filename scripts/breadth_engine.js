/* T1 India StockBee-style breadth engine.
 * Pure deterministic calculations over the validated T1 EOD history contract.
 * Price arrays: [session, open, high, low, close, volume].
 * Adjusted history is used for return/trend signals; raw history is used only
 * for local-currency price and turnover eligibility. No third-party prices.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.T1Breadth = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const finite = Number.isFinite;
  const POLICY = Object.freeze({
    market: 'IN', currency: 'INR',
    minAdtv20: 100000,
    minDailyShares: 15000,
    minRawPrice: 15,
  });
  const REVISION = 't1-india-stockbee-r1';

  function validBars(bars) {
    return Array.isArray(bars) && bars.every((r, i) =>
      Array.isArray(r) && r.length >= 6 && typeof r[0] === 'string' &&
      (i === 0 || r[0] > bars[i - 1][0]) &&
      [1, 2, 3, 4, 5].every(k => typeof r[k] === 'number' && finite(r[k])) &&
      Number(r[1]) > 0 && Number(r[2]) > 0 && Number(r[3]) > 0 &&
      Number(r[4]) > 0 && Number(r[5]) >= 0 &&
      Number(r[3]) <= Math.min(Number(r[1]), Number(r[4])) &&
      Number(r[2]) >= Math.max(Number(r[1]), Number(r[4])));
  }
  function mean(a) { const v=a.filter(finite); return v.length?v.reduce((s,x)=>s+x,0)/v.length:null; }
  function sma(a,n,end=a.length-1) {
    if(end-n+1<0)return null;
    const x=a.slice(end-n+1,end+1);
    return x.length===n&&x.every(finite)?mean(x):null;
  }
  function ratio(a,b) { return finite(a)&&finite(b)&&b>0?(a/b-1)*100:null; }
  function max(a) { const v=a.filter(finite); return v.length?Math.max(...v):null; }
  function min(a) { const v=a.filter(finite); return v.length?Math.min(...v):null; }
  function atr(bars,end,period=14) {
    if(end<period)return null;
    const tr=[];
    for(let i=end-period+1;i<=end;i++){
      const h=Number(bars[i][2]),l=Number(bars[i][3]),pc=Number(bars[i-1][4]);
      if(![h,l,pc].every(finite))return null;
      tr.push(Math.max(h-l,Math.abs(h-pc),Math.abs(l-pc)));
    }
    return mean(tr);
  }
  function evaluatePrepared(symbol, adjusted, raw, end, c) {
    if(end<65||end>=adjusted.length||end>=raw.length)return null;
    // The EOD contract requires aligned raw and adjusted dates. Never slide dates.
    if(adjusted[end][0]!==raw[end][0])return null;
    const rc=Number(raw[end][4]), volume=Number(raw[end][5]);
    const adtv=mean(raw.slice(Math.max(0,end-19),end+1).map(r=>Number(r[4])*Number(r[5])));
    const liquid=finite(adtv)&&adtv>=POLICY.minAdtv20&&volume>=POLICY.minDailyShares&&rc>=POLICY.minRawPrice;
    const rawRef20=end>=20?Number(raw[end-20][4]):null;
    const monthlyEligible=liquid&&finite(rawRef20)&&rawRef20>=POLICY.minRawPrice;
    const prev=Number(adjusted[end-1][4]);
    const daily=ratio(c[end],prev);
    const ret20=ratio(c[end],c[end-20]);
    const ret34=ratio(c[end],min(adjusted.slice(end-33,end+1).map(r=>Number(r[3]))));
    const down34=ratio(c[end],max(adjusted.slice(end-33,end+1).map(r=>Number(r[2]))));
    const ret65=ratio(c[end],min(adjusted.slice(end-64,end+1).map(r=>Number(r[3]))));
    const down65=ratio(c[end],max(adjusted.slice(end-64,end+1).map(r=>Number(r[2]))));
    const sma40=sma(c,40,end), sma50=sma(c,50,end);
    const a=atr(adjusted,end,14);
    const high252=max(adjusted.slice(Math.max(0,end-251),end+1).map(r=>Number(r[2])));
    const low252=min(adjusted.slice(Math.max(0,end-251),end+1).map(r=>Number(r[3])));
    return {
      symbol, date:adjusted[end][0], close:c[end], rawClose:rc, volume, adtv20:adtv,
      liquid, monthlyEligible, dailyPct:daily,
      up4:liquid&&daily!==null&&daily>=4,
      down4:liquid&&daily!==null&&daily<=-4,
      up25Month:monthlyEligible&&ret20!==null&&ret20>=25,
      down25Month:monthlyEligible&&ret20!==null&&ret20<=-25,
      up50Month:monthlyEligible&&ret20!==null&&ret20>=50,
      down50Month:monthlyEligible&&ret20!==null&&ret20<=-50,
      up13_34:liquid&&ret34!==null&&ret34>=13,
      down13_34:liquid&&down34!==null&&down34<=-13,
      up25Quarter:liquid&&ret65!==null&&ret65>=25,
      down25Quarter:liquid&&down65!==null&&down65<=-25,
      aboveSma40:sma40!==null&&c[end]>sma40,
      aboveSma50:sma50!==null&&c[end]>sma50,
      has252:end>=251,
      newHigh52:high252!==null&&end>=251&&c[end]>=high252*(1-1e-10),
      newLow52:low252!==null&&end>=251&&c[end]<=low252*(1+1e-10),
      atrExtension10x:sma50!==null&&a!==null&&a>0&&c[end]>=sma50+10*a,
      sma40,sma50,atr14:a,
    };
  }
  function evaluate(symbol, adjusted, raw, end) {
    if(!validBars(adjusted)||!validBars(raw))return null;
    return evaluatePrepared(symbol,adjusted,raw,end,adjusted.map(r=>Number(r[4])));
  }
  function calculate({adjustedBySymbol,rawBySymbol,dates,universeByDate,seedCounts=[]}) {
    if(!adjustedBySymbol||!rawBySymbol||!Array.isArray(dates))throw new TypeError('Adjusted/raw histories and ordered dates are required');
    const ordered=[...new Set(dates)].sort();
    if(ordered.length!==dates.length||ordered.some((d,i)=>d!==dates[i]))throw new Error('Dates must be unique and ascending');
    const seed=new Map(seedCounts.map(x=>[x.date,x]));
    const prepared=new Map();
    for(const [symbol,adj] of Object.entries(adjustedBySymbol)){
      const raw=rawBySymbol[symbol];
      if(!validBars(adj)||!validBars(raw))continue;
      const positions=new Map(adj.map((r,i)=>[r[0],i]));
      prepared.set(symbol,{adj,raw,close:adj.map(r=>Number(r[4])),positions});
    }
    const daily=[];
    for(const date of ordered){
      const members=Array.isArray(universeByDate?.[date])?universeByDate[date]:Object.keys(adjustedBySymbol);
      const rows=[];
      for(const symbol of [...new Set(members)].sort()){
        const item=prepared.get(symbol);
        if(!item)continue;
        const {adj,raw,close,positions}=item;
        // Exact session lookup prevents a missing exchange day from shifting windows.
        const end=positions.get(date);
        if(end===undefined||raw[end]?.[0]!==date)continue;
        const row=evaluatePrepared(symbol,adj,raw,end,close);
        if(row)rows.push(row);
      }
      const count=(key)=>rows.filter(x=>x[key]).length;
      const liquid=rows.filter(x=>x.liquid);
      const sum=(key)=>liquid.reduce((n,x)=>n+(x[key]?1:0),0);
      const previous=seed.get(date);
      daily.push({
        date, universeCount:rows.length, liquidCount:liquid.length,
        advancing:rows.filter(x=>x.dailyPct>0).length,
        declining:rows.filter(x=>x.dailyPct<0).length,
        unchanged:rows.filter(x=>x.dailyPct===0).length,
        up4:sum('up4'),down4:sum('down4'),
        ratio5:null,ratio10:null,
        monthlyEligibleCount:rows.filter(x=>x.monthlyEligible).length,
        up25Month:rows.filter(x=>x.up25Month).length,down25Month:rows.filter(x=>x.down25Month).length,
        up50Month:rows.filter(x=>x.up50Month).length,down50Month:rows.filter(x=>x.down50Month).length,
        up13_34:sum('up13_34'),down13_34:sum('down13_34'),
        up25Quarter:sum('up25Quarter'),down25Quarter:sum('down25Quarter'),
        aboveSma40:count('aboveSma40'),sma40Eligible:rows.filter(x=>x.sma40!==null).length,
        aboveSma50:count('aboveSma50'),sma50Eligible:rows.filter(x=>x.sma50!==null).length,
        t2108:rows.filter(x=>x.sma40!==null).length?100*count('aboveSma40')/rows.filter(x=>x.sma40!==null).length:null,
        pctAboveSma50:rows.filter(x=>x.sma50!==null).length?100*count('aboveSma50')/rows.filter(x=>x.sma50!==null).length:null,
        newHigh52:count('newHigh52'),newLow52:count('newLow52'),
        highLowEligible:rows.filter(x=>x.has252).length,
        atrExtension10x:count('atrExtension10x'),
        atrEligible:rows.filter(x=>x.atr14!==null&&x.sma50!==null).length,
        ratio5Source:'trailing-5-including-today',
        ratio10Source:'trailing-10-including-today',
        sourceDate:date, calculationRevision:REVISION,
        seedCountsUsed:!!previous,
      });
    }
    for(let i=0;i<daily.length;i++){
      for(const [window,key] of [[5,'ratio5'],[10,'ratio10']]){
        const slice=daily.slice(Math.max(0,i-window+1),i+1);
        const up=slice.reduce((n,x)=>n+x.up4,0),down=slice.reduce((n,x)=>n+x.down4,0);
        daily[i][key]=down>0?up/down:(up>0?null:null);
      }
    }
    for(let i=0;i<daily.length;i++){
      const d=daily[i];
      const adDen=d.advancing+d.declining;
      const adScore=adDen>0?100*d.advancing/adDen:null;
      const hlDen=d.newHigh52+d.newLow52;
      const highLowScore=d.highLowEligible>0?(hlDen>0?100*d.newHigh52/hlDen:50):null;
      const ratioScore=(window)=>{
        const slice=daily.slice(Math.max(0,i-window+1),i+1);
        const up=slice.reduce((n,x)=>n+x.up4,0),down=slice.reduce((n,x)=>n+x.down4,0);
        return up+down>0?100*up/(up+down):null;
      };
      const components=[
        {key:'advanceDecline',label:'Advance / decline',value:adScore,weight:0.25},
        {key:'t2108',label:'Above SMA 40',value:d.t2108,weight:0.25},
        {key:'highLow',label:'52-week highs / lows',value:highLowScore,weight:0.20},
        {key:'movers5d',label:'5-session ±4% participation',value:ratioScore(5),weight:0.15},
        {key:'movers10d',label:'10-session ±4% participation',value:ratioScore(10),weight:0.15},
      ];
      const available=components.filter(x=>finite(x.value));
      const weight=available.reduce((n,x)=>n+x.weight,0);
      const score=weight>0?available.reduce((n,x)=>n+x.value*x.weight,0)/weight:null;
      d.breadthRegime=score===null?null:Math.round(score);
      d.breadthRegimeStance=score===null?'Insufficient data':score>=80?'Strong breadth':score>=65?'Constructive':score>=50?'Mixed':score>=35?'Weakening':'Defensive';
      d.breadthRegimeComponents=components.map(x=>({...x,contribution:finite(x.value)&&weight>0?x.value*x.weight/weight:null}));
    }
    const latest=daily.at(-1)||null;
    const histories=daily.slice(-252);
    return {
      schema:'t1-india-breadth-v1',revision:REVISION,market:'IN',currency:'INR',
      generatedAt:new Date().toISOString(),latest:latest?.date||null,
      policy:{...POLICY,method:'fixed-local-currency-thresholds',fxInput:false},
      universe:{mode:'current-nse-eq-universe-replayed',pointInTimeMembership:false,commonStockOnly:false,warning:'Historical rows reuse the current T1 NSE EQ-series universe. Delisted/removed constituents are not reconstructed and ETFs/non-common instruments are not yet separately excluded; use history for exploratory context, not unbiased historical breadth backtests.'},
      formulaNotes:{
        movers:'Liquid NSE EQ-series symbols closing at least +4% / -4% versus prior session.',
        ratios:'Sum of up-4% movers divided by down-4% movers; trailing windows include today.',
        monthly:'Adjusted close versus adjusted close 20 sessions earlier; ±25% and ±50%. Requires raw close ≥ ₹15 exactly 20 sessions earlier.',
        trend34:'Adjusted close versus 34-session low/high; ±13%, among liquid eligible symbols.',
        quarter:'Adjusted close versus 65-session low; +25%.',
        t2108:'Percentage of available universe with adjusted close above SMA40.',
        breadthRegime:'T1-only breadth composite: advance/decline 25%, T2108 25%, 52-week high/low balance 20%, 5-session mover participation 15%, 10-session mover participation 15%. Not a full Market Health/Exposure model; it excludes index trend, VIX and distribution-day inputs.',
        atrExtension:'Adjusted close at least 10 ATR14 above SMA50.',
        highLow:'New 252-session adjusted highs/lows; only symbols with 252 sessions enter the denominator.',
      },
      coverage:{sessions:histories.length,universeCount:latest?.universeCount||0,liquidCount:latest?.liquidCount||0},
      history:histories,
    };
  }
  return {REVISION,POLICY,validBars,evaluate,calculate};
});
