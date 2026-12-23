// A research screen. Inputs are close-of-session statistics, never fills or positions.
const SwingScreen=(()=>{
  'use strict';
  const presets={all:'All setups',ready:'Breakout ready',vcp:'VCP candidate',base:'Tight bases',pull:'Pullbacks',cross:'Breakouts',earnings:'Earnings growth',leaders:'High RS'};
  const defaults={rs:80,turn:2,trend:'50',sort:'rs',rising:false,verified:false,group:'all',fundamentals:{salesGrowthMin:null,profitGrowthMin:null,roeMin:null,deMax:null,peMax:null}};
  const finite=Number.isFinite;
  function config(input){
    const r=input||{};
    return {
      rs:[70,80,85,90,95].includes(r.rs)?r.rs:defaults.rs,
      turn:[2,5,10,25,50].includes(r.turn)?r.turn:defaults.turn,
      trend:['50','both','stack','any'].includes(r.trend)?r.trend:defaults.trend,
      sort:['rs','gain','gap','volume'].includes(r.sort)?r.sort:defaults.sort,
      rising:r.rising===true,verified:r.verified===true,
      group:Object.hasOwn(presets,r.group)?r.group:'all',
      fundamentals:{
        salesGrowthMin:[null,0,5,10,20].includes(r.fundamentals?.salesGrowthMin)?r.fundamentals.salesGrowthMin:null,
        profitGrowthMin:[null,0,5,10,20].includes(r.fundamentals?.profitGrowthMin)?r.fundamentals.profitGrowthMin:null,
        roeMin:[null,5,10,15,20].includes(r.fundamentals?.roeMin)?r.fundamentals.roeMin:null,
        deMax:[null,0.5,1,2].includes(r.fundamentals?.deMax)?r.fundamentals.deMax:null,
        peMax:[null,15,20,25,30,40].includes(r.fundamentals?.peMax)?r.fundamentals.peMax:null
      }
    };
  }
  function check(x,c){
    const why=[],tags=[],groups=[];
    if(x.stale||x.unverifiedBridge)return {why:[x.unverifiedBridge?'History requires review':'Stale session'],tags,groups};
    if(x.excluded)return {why:['Excluded instrument'],tags,groups};
    if(c.verified&&!x.verified)why.push('Equity type unverified');
    if(!finite(x.rs))why.push('No RS rank');
    else if(x.rs<c.rs)why.push(`RS ${x.rs} below ${c.rs}`);
    if(!finite(x.close)||x.close<30)why.push('Price below ₹30 or missing');
    if(!finite(x.turn)||x.turn<c.turn)why.push(`Average turnover under ₹${c.turn} cr or missing`);
    if(!x.quality&&!why.length)why.push('Outside the liquid universe');
    if(x.failed)why.push('Failed breakout');
    if(!finite(x.gap)||!finite(x.pivot)||x.pivot<=0)why.push('No 20-day pivot');
    else if(x.extended||x.gap>5+1e-8)why.push('Over 5% past pivot');
    if(c.rising&&!(finite(x.rsDelta)&&x.rsDelta>0))why.push('RS has no confirmed 21-day gain');
    const f=c.fundamentals||{};
    for(const [key,label,value] of [['salesGrowthMin','Sales YoY growth',x.salesGrowth],['profitGrowthMin','Profit YoY growth',x.profitGrowth],['roeMin','ROE',x.roe]]){
      if(f[key]!==null&&f[key]!==undefined){
        if(!finite(value))why.push(label+' unavailable');
        else if(value<f[key])why.push(label+' below '+f[key]+'%');
      }
    }
    if(f.deMax!==null&&f.deMax!==undefined){
      if(!finite(x.de))why.push('Debt/equity unavailable');
      else if(x.de>f.deMax)why.push('Debt/equity above '+f.deMax+'×');
    }
    if(f.peMax!==null&&f.peMax!==undefined){
      if(!finite(x.pe))why.push('P/E unavailable');
      else if(x.pe>f.peMax)why.push('P/E above '+f.peMax+'×');
    }
    if(c.trend!=='any'){
      if(!finite(x.s50)||x.close<=x.s50)why.push('Close is not above SMA 50');
      if(c.trend==='both'&&(!finite(x.s20)||x.close<=x.s20))why.push('Close is not above SMA 20');
      if(c.trend==='stack'&&(!finite(x.s200)||!(x.s50>x.s200)))why.push('SMA 50 is not above SMA 200');
    }
    const tag=(group,text)=>{if(!groups.includes(group))groups.push(group);tags.push({group,text})};
    if(!why.length){
      if(x.ready)tag('ready','Breakout ready');
      if(x.vcp)tag('vcp','VCP candidate');
      if(x.earningsGrowth)tag('earnings','Earnings growth');
      if(x.triggered&&finite(x.rvol)&&x.rvol>=1.5)tag('cross','Volume breakout');
      if(x.pull)tag('pull','First pullback');
      if(x.seed)tag('pull','20D reclaim');
      if(x.retest)tag('pull','Pivot retest');
      if(x.gap<0){
        if(x.three)tag('base','3 weeks tight');
        if(x.vcp)tag('base','VCP');
        if(x.power)tag('base','Power play');
        if(x.coil)tag('base','Dry & tight');
        if(x.ready)tag('base','Pre-breakout');
        if((x.tight||x.contraction)&&x.gap>=-5)tag('base',x.contraction?'Contracting':'Tight near pivot');
      }
    }
    return {why,tags,groups};
  }
  function rank(rows,rules){
    const c=config(rules);
    const leaders=[],details=new Map(),counts={all:0,ready:0,vcp:0,base:0,pull:0,cross:0,earnings:0,leaders:0};
    for(const x of rows){
      const item=check(x,c);
      details.set(x.symbol,item);
      if(item.why.length)continue;
      leaders.push(x);counts.leaders++;
      if(item.groups.length)counts.all++;
      for(const group of item.groups)counts[group]++;
    }
    const list=leaders.filter(x=>{
      const item=details.get(x.symbol);
      const matching=item.tags.find(t=>t.group===c.group);
      item.name=(matching||item.tags[0])?.text||'Leader only';
      return c.group==='leaders'||(c.group==='all'?item.groups.length>0:!!matching);
    });
    const score=x=>c.sort==='gain'?x.rsDelta:c.sort==='volume'?x.rvol:c.sort==='gap'?-Math.abs(x.gap):x.rs;
    const num=v=>finite(v)?v:-Infinity;
    list.sort((a,b)=>num(score(b))-num(score(a))||b.rs-a.rs||
      num(b.rsDelta)-num(a.rsDelta)||Math.abs(a.gap)-Math.abs(b.gap)||a.symbol.localeCompare(b.symbol));
    return {list,counts,details,rules:c};
  }
  // A current review overlay only. Keep rank(), historical studies and
  // already recorded picks independent of today's failures and watchlist.
  function dailyGroups(board,rows,date,failures=new Set(),tracked=new Set()){
    const groups={Ready:[],Developing:[],Avoid:[]},reasons=new Map(),c=board.rules;
    const eligible=x=>x.date===date&&!x.stale&&!x.unverifiedBridge&&!x.excluded&&x.quality&&
      (!c.verified||x.verified)&&finite(x.pivot)&&x.pivot>0&&finite(x.gap)&&finite(x.close)&&x.close>=30&&
      finite(x.turn)&&x.turn>=c.turn&&finite(x.rs);
    const risk=x=>x.failed||failures.has(x.symbol)?'Failed breakout at this close':
      finite(x.s50)&&x.close<x.s50&&finite(x.rsDelta)&&x.rsDelta<0?'Below SMA 50 with falling 21-day RS':'';
    function add(group,x,why){
      if(reasons.has(x.symbol))return;
      groups[group].push(x);reasons.set(x.symbol,why);
    }
    for(const x of board.list){
      if(!eligible(x)||risk(x))continue;
      const setup=board.details.get(x.symbol).groups.length>0;
      const trend=finite(x.s20)&&finite(x.s50)&&x.close>x.s20&&x.close>x.s50;
      const closeBy=Math.abs(x.gap)<=3+1e-8;
      const confirmed=x.gap<0||x.retest||x.triggered&&finite(x.rvol)&&x.rvol>=1.5;
      if(setup&&trend&&closeBy&&confirmed){
        add('Ready',x,x.gap<0?'Within 3% below the pivot and above SMA 20 and 50':
          x.retest?'Pivot retest held within 3% of the pivot':'Breakout within 3% of the pivot on at least 1.5× volume');
      }else add('Developing',x,!setup?'Leader still forming a setup':!trend?'Waiting for a close above SMA 20 and 50':
        !closeBy?'Outside the 3% pivot zone':'Waiting for volume confirmation or a retest');
    }
    // Failed patterns have already left the normal screener. Include them
    // separately, together with deteriorating names on the user's lists.
    const matches=new Set(board.list.map(x=>x.symbol));
    const warnings=rows.filter(x=>eligible(x)&&risk(x)&&(tracked.has(x.symbol)||matches.has(x.symbol)||
      ((x.failed||failures.has(x.symbol))&&x.rs>=c.rs)));
    warnings.sort((a,b)=>Number(tracked.has(b.symbol))-Number(tracked.has(a.symbol))||b.rs-a.rs||a.symbol.localeCompare(b.symbol));
    for(const x of warnings)add('Avoid',x,risk(x));
    groups.Ready=groups.Ready.slice(0,10);
    groups.Developing=groups.Developing.slice(0,10-groups.Ready.length);
    groups.Avoid=groups.Avoid.slice(0,10);
    return {groups,reasons};
  }
  const horizons=[5,10,20];
  function freeze(board,date,state,source,stamp){
    return {date,state,source,stamp,config:{...board.rules},total:board.list.length,
      picks:board.list.slice(0,10).map(x=>({s:x.symbol,close:x.close,rs:x.rs,
        setup:board.details.get(x.symbol).name,pivot:x.pivot}))};
  }
  // Compare saved closes with exact exchange sessions, never slide a missing day.
  function datesAfter(date,session){
    const result=[];
    let day=Date.parse(date+'T00:00Z');
    if(!finite(day))return [];
    for(let k=0;k<60&&result.length<20;k++){
      day+=86400000;
      const d=new Date(day).toISOString().slice(0,10);
      if(session(d))result.push(d);
    }
    return result;
  }
  function follow(snapshot,prices,latest,session,flags={}){
    const dates=datesAfter(snapshot.date,session);
    const results=snapshot.picks.map(p=>{
      const a=Object.hasOwn(prices,p.s)?prices[p.s]:null;
      const at=Array.isArray(a)?a.findIndex(r=>r[0]===snapshot.date):-1;
      const changed=at<0||Object.hasOwn(flags,p.s)||!(p.close>0)||
        !finite(a[at][4])||Math.abs(a[at][4]-p.close)>.005;
      const values=horizons.map(n=>{
        if(!dates[n-1]||dates[n-1]>latest)return null;
        if(changed)return 'check';
        for(let j=1;j<=n;j++){
          const r=a[at+j];
          if(!r||r[0]!==dates[j-1]||!finite(r[4])||r[4]<=0)return 'check';
        }
        return (a[at+n][4]/p.close-1)*100;
      });
      return {...p,values};
    });
    const summary=horizons.map((n,i)=>{
      const vals=results.map(r=>r.values[i]).filter(finite);
      return {n,count:vals.length,positive:vals.filter(v=>v>0).length,
        avg:vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null};
    });
    return {results,summary};
  }
  function clock(date,session,now=new Date()){
    const ist=new Date(now.getTime()+19800000).toISOString();
    const today=ist.slice(0,10),hm=ist.slice(11,16);
    const opening=session(today)&&hm>='09:15'&&hm<'09:30';
    const next=datesAfter(date,session)[0];
    const canSave=!!next&&ist>=date+'T15:30'&&ist<next+'T09:15';
    return {opening,canSave,stamp:ist.slice(0,16)};
  }
  return {presets,defaults,config,rank,check,dailyGroups,freeze,datesAfter,follow,clock,horizons};
})();
if(typeof module!=='undefined')module.exports=SwingScreen;
