// Read only. Rebuild locally from a pinned NSE mirror. No individual prices or
// securities go to the Pages site. The checkout is data only, never executed.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const kit=require('../scripts/daily.js'),radar=require('../scripts/daily_radar.js');
const {studyTape}=require('../scripts/insights.js');
const repo=process.argv[2];
const {episodes,segments,seen,rows,files,resets}=require('./prices.cjs')(repo,'2026-12-17');
const end=files.at(-1).d,study=studyTape(episodes,end,false);
const view=radar(episodes,end,study.regimes,false);
assert(view.ranked>100);
console.log('UNIVERSE',JSON.stringify({from:files[0].d,through:end,rows:seen,symbols:rows.size,resets,ranked:view.ranked,start:view.start,split:view.split,fee:view.fee}));
for(const [name,item] of Object.entries(view.panel)){
  for(const phase of ['earlier','later']){
    const {n,days,win,mean,pf,total,dd,failed,crosses,gaps}=item[phase];
    console.log('OUTCOME',name,phase,JSON.stringify({n,days,win,mean,pf,total,dd,failed,crosses,gaps},
      (k,v)=>typeof v==='number'?+v.toFixed(3):v));
  }
}

const clean=radar(segments,end,studyTape(segments,end,false).regimes,false);
console.log('STRICT ranks',clean.ranked);
for(const [name,v] of Object.entries(clean.panel)){
  const {n,days,win,mean,pf,total,dd,gaps}=v.later;
  console.log('STRICT',name,JSON.stringify({n,days,win,mean,pf,total,dd,gaps},
    (k,v)=>typeof v==='number'?+v.toFixed(3):v));
}
