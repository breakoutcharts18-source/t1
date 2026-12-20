// Frozen historical evidence for existing radar lists. Never alters selection.
const SetupEvidence=(()=>{
  'use strict';
  const states=['Broad strength','Mixed breadth','Weak breadth'];
  const keys=['ready','early','quiet','vcp','pull','volume'];
  const sum=(rows,key)=>rows.reduce((s,r)=>s+r[key],0);
  function pool(rows){
    const n=sum(rows,'n'),days=sum(rows,'days'),missing=sum(rows,'missing'),matched=sum(rows,'matched');
    const weighted=(field,count)=>sum(rows,count)?rows.reduce((s,r)=>s+r[count]*(r[field]??0),0)/sum(rows,count):null;
    const baskets=rows.map(r=>r.spaced),total=sum(baskets,'total');
    return {n,days,missing,matched,mean:weighted('mean','n'),edge:weighted('edge','matched'),
      total,invalid:sum(baskets,'invalid'),spacedMean:total?sum(baskets,'net')/total:null,
      spacedEdge:total?sum(baskets,'edge')/total:null};
  }
  const positive=r=>r.mean>0&&r.edge>0;
  function compare(history,key,state){
    const rows=history.blocks.map(b=>b.stats[state][key]);
    const five=pool(rows),three=pool(rows.slice(-3));
    const years=rows.filter(positive).length,earlier=rows.slice(0,4).filter(positive).length;
    const covered=five.days>=90&&five.n>=.9*(five.n+five.missing)&&five.matched>=.95*five.n&&five.total>=12;
    const good=covered&&years>=3&&earlier>=2&&positive(three)&&positive(five)&&
      five.spacedMean>0&&five.spacedEdge>0;
    return {five,three,years,covered,good,rows};
  }
  function prospective(history,trial,key,state){
    const b=trial?.edge;
    if(!b||trial.rule!==history.rule||b.rule!==history.rule||b.h!==history.h||b.cutoff!==history.end||
       !Array.isArray(b.closed)||!Array.isArray(b.pending)||b.through!==trial.end)return null;
    const closed=b.closed.filter(r=>r.state===state&&r.key===key&&r.d>history.end&&r.exit<=b.through);
    const valid=closed.filter(r=>Number.isFinite(r.net)&&Number.isFinite(r.excess));
    const pending=b.pending.find(r=>r.state===state&&r.ids?.[key]?.length&&r.d>history.end);
    const n=valid.length,missing=closed.length-n;
    const mean=n?sum(valid,'net')/n:null,edge=n?sum(valid,'excess')/n:null;
    const first=valid.slice(0,12);
    const pass=n>=12&&sum(first,'net')>0&&sum(first,'excess')>0&&mean>0&&edge>0&&n>=.9*closed.length;
    return {n,missing,mean,edge,pass,active:pending?.d||null};
  }
  function assessment(history,key,state,trial,replay){
    const past=compare(history,key,state),forward=prospective(history,trial,key,state);
    const recent=replay?.windows?.['100s']?.results?.[20]?.conditions?.[state]?.[key];
    const usable=!replay?.retained&&recent?.days>=30&&recent.matched>=.95*recent.n&&
      recent.n>=.90*(recent.n+recent.missing);
    const weaker=usable&&!positive(recent);
    const status=!past.covered?'Limited history':!past.good?'Mixed history':
      forward?.n>=12&&!forward.pass?'Forward conflict':weaker?'Recent weakness':
      forward?.pass?'Forward support':'Favourable history';
    return {...past,forward,recent,usable,status,highlight:status==='Favourable history'||status==='Forward support'};
  }
  return {keys,states,pool,compare,prospective,assessment};
})();
if(typeof module!=='undefined')module.exports=SetupEvidence;
