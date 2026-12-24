// Recomputes an aggregate research report offline from the public market
// checkout. The only persisted picks are one-way commitments, never OHLCV.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const R=require('./entries.cjs'),Swing=require('../scripts/swing_engine.js');
const {studyTape}=require('../scripts/insights.js'),dailyRadar=require('../scripts/daily_radar.js');
const loadPrices=require('./prices.cjs');
const Edge=require('./edge_forward.cjs');
const published='https://breakoutcharts18-source.github.io/t1/data/forward.json';
const adjustedRepo=process.env.T1_ADJUSTED_REPO||'_sources/nifty500-benchmark';
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
function source(kind,input,seconds,extra=[]){
  return JSON.parse(execFileSync('python3',['validation/sources.py',kind,...extra],{encoding:'utf8',timeout:seconds*1000,
    input:JSON.stringify(input),maxBuffer:12000000}));
}
function write(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file+'.tmp',JSON.stringify(data));
  fs.renameSync(file+'.tmp',file);
}
function sourceBehind(previousEnd,availableEnd){return !!previousEnd&&availableEnd<previousEnd;}
function insufficientCoverageError(ranked,sourceTransition){
  const error=new Error('Strict historical replay has only '+ranked+
    ' continuously validated symbols; at least 300 are required. No new study is published.');
  error.code='INSUFFICIENT_RANKING_COVERAGE';
  error.sourceTransition=sourceTransition||null;
  return error;
}
function validate(report){
  assert(report?.schema===1&&report.rule===R.ruleID(),'Changed rule version. Preserve prior trial.');
  assert(/^20\d\d-\d\d-\d\d$/.test(report.end)&&report.history&&report.forward);
  R.verify(report.ledger);
  if(report.edge){
    Edge.verify(report.edge);
    assert(report.edge.through===report.end);
  }
  return report;
}
function choose(local,remote){
  if(local)validate(local);
  if(remote)validate(remote);
  if(!remote||!local)return local||remote;
  const a=local.ledger,b=remote.ledger;
  for(let j=0;j<Math.min(a.length,b.length);j++){
    if(a[j].seal!==b[j].seal){
      console.warn('Cached trial diverges from the last published ledger at',a[j].d,
        '- keeping the published ledger and discarding the conflicting cache.');
      return remote;
    }
  }
  if(a.length!==b.length)return a.length>b.length?local:remote;
  if(local.end===remote.end){
    const left=local.edge?.last||'',right=remote.edge?.last||'';
    if(left!==right)return left>right?local:remote;
  }
  return local.end>=remote.end?local:remote;
}
async function prior(cache){
  const local=fs.existsSync(cache)?json(cache):null;
  let remote=null;
  try{
    const res=await fetch(published,{redirect:'error',signal:AbortSignal.timeout(12000),cache:'no-store'});
    if(res.ok){
      const text=await res.text();assert(text.length<3000000);remote=JSON.parse(text);
    }else if(res.status!==404)throw Error('Status '+res.status);
  }catch(e){
    console.log('Prior public record unavailable',e.message);
    if(!local)throw Error('Cannot verify existing ledger');
  }
  return choose(local,remote);
}
function exchangeCalendar(repo,prior,now){
  const fresh=source('calendar',repo,22);
  const dates=Object.values(fresh).flat().sort();
  assert(dates.length>=405,'Published GitHub calendar has fewer than 405 dated sessions');
  const special=dates.filter(d=>{
    const day=new Date(d+'T00:00:00Z').getUTCDay();
    return day===0||day===6;
  });
  const calendar={years:fresh,special};
  Swing.setCalendar(calendar);
  console.log('GitHub-published exchange calendar',dates.length,'sessions',dates[0],dates.at(-1),'special weekend sessions',special.length);
  return calendar;
}
function report(repo,old,health,now,revision){
  const calendar=exchangeCalendar(adjustedRepo,old,now);
  const expected=Swing.expected(now);
  const {segments,files,sourceGaps,source:priceSource}=loadPrices(repo,expected,true,health.eq_digests||{},550,adjustedRepo);
  const end=files.at(-1).d;
  const sourceTransition=old&&!old.sourceType&&old.end>end&&Date.parse(old.end)-Date.parse(end)<=4*86400000
    ?{from:old.end,to:end,reason:'Migrated from a legacy report with unverified source provenance to the adjusted GitHub-published price dataset; the completed forward summary is retained as legacy context.'}
    :null;
  if(sourceBehind(old?.end,end)){
    const reason='GitHub-published EOD archive ends at '+end+
      ', before the last verified study '+old.end+'; retaining the published report without rolling it back.';
    console.warn(reason);
    return {...old,retained:true,retainedReason:reason,sourceTransition:sourceTransition||old.sourceTransition||null};
  }
  assert(files.length>=405,'Published GitHub EOD archive must provide at least 405 sessions');
  const study=studyTape(segments,end,false),picks=[];
  const view=dailyRadar(segments,end,study.regimes,false,(...args)=>picks.push(R.capture(...args)));
  const days=picks.map(p=>p.d),today=picks.at(-1);
  console.log('Daily radar ranking coverage',view.ranked,'of 500 target');
  assert.equal(today.d,end,'Latest signal date does not match the published EOD session');
  if(view.ranked<300)throw insufficientCoverageError(view.ranked,sourceTransition);
  assert(days.length===126&&days.every((d,i)=>d===files.at(i-126).d),'Unaligned signal calendar');
  const current=old?.ledger||[];
  const ledger=end===expected?R.extend(current,today,revision,new Date()):current;
  console.log('Study through',end,'expected',expected,'ranked',view.ranked,'prospective closes',ledger.length);
  const base={schema:1,rule:R.ruleID(),breadth:today.state,calendar,end,ledger,checked:now.toISOString(),expected,
    verified:!!priceSource.commit&&priceSource.latest===end,revision,ranked:view.ranked,rankingTarget:500,rankingCoveragePct:Math.round(100*view.ranked/500),from:days[0],fee:R.fee,sourceGaps,sourceType:'github_published_adjusted_prices',sourceProvider:priceSource.repository,sourceCommit:priceSource.commit,sourceLicense:priceSource.license,sourceLicenseUrl:priceSource.licenseUrl,rawPriceSeriesPublished:priceSource.rawPriceSeriesPublished,sourceTransition};
  if(old?.end===end&&(old.edge?.last===end||end===Edge.cutoff)&&ledger.length===current.length&&old.bench===days.length&&!old.retained){
    const edge=old.edge||Edge.empty();
    console.log('Prospective baskets',edge.closes,'closes',edge.pending.length,'active dates',edge.closed.length,'settled');
    return {...old,...base,edge,revision:old.revision,verified:old.verified};
  }
  let index={};
  try{index=source('index',days,140,[path.join(adjustedRepo,'data','INDICES','NIFTY_500.parquet')])}catch(e){console.log('Index unavailable',e.message.slice(0,70))}
  console.log('Nifty 500 exact dates',Object.keys(index).length,'of',days.length);
  if(end>=Edge.cutoff){
    base.edge=Edge.advance(old?.edge,today,days,segments,index,revision,new Date(),end===expected);
    console.log('Prospective baskets',base.edge.closes,'closes',base.edge.pending.length,'active dates',base.edge.closed.length,'settled');
  }
  const history=R.summarize(picks,days,index,true);
  for(const m of R.modes){
    const v=history['vcp|10|'+m+'|All'];
    if(v)console.log('VCP 10D',m,JSON.stringify(v));
  }
  const complete=old?.complete||false;
  if(!complete&&ledger.length&&!days.includes(ledger[0].d))throw Error('Trial passed replay horizon. Keep previous report.');
  const forward=complete?old.forward:R.summarize(R.resolve(ledger,segments),days,index);
  const settled=ledger.length===60&&days.indexOf(ledger.at(-1).d)>=0&&days.indexOf(ledger.at(-1).d)+50<days.length;
  const first=ledger.length?days.indexOf(ledger[0].d):-1;
  const missed=complete?old.missed:first<0?0:(ledger.length===60?days.indexOf(ledger.at(-1).d):days.length-1)-first+1-ledger.length;
  return {...base,history,forward,bench:Object.keys(index).length,complete:complete||settled,missed,
    through:complete?old.through:end,counts:Object.fromEntries(R.keys.map(k=>[k,ledger.reduce((n,v)=>n+v.ids[k].length,0)]))};
}
async function build(){
  const [repo,dest,cache,healthFile]=process.argv.slice(2);
  const dry=dest==='-';
  const old=dry?null:await prior(cache);
  // If the runner is interrupted during a request, the previously published
  // state is still available for deployment with its original as-of date.
  if(old)write(dest,{...old,retained:true});
  const health=healthFile&&fs.existsSync(healthFile)?json(healthFile):{};
  const revision=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert(/^[a-f0-9]{40}$/.test(revision));
  let next;
  try{
    next=validate(report(repo,old,health,new Date(),revision));
  }catch(error){
    if(error.code==='INSUFFICIENT_RANKING_COVERAGE'){
      const reason=error.message+' The last verified report is retained; no weak replay is published.';
      if(old){
        const retained={...old,retained:true,retainedReason:reason,
          sourceTransition:error.sourceTransition||old.sourceTransition||null};
        if(!dry){write(cache,retained);write(dest,retained);}
        console.warn('::warning::'+reason);
        return;
      }
      if(dry){
        console.warn('::warning::'+error.message+' Dry-run skipped; no new study was generated.');
        return;
      }
    }
    throw error;
  }
  console.log('Aggregate report',JSON.stringify(next).length,'bytes, trial closed',next.complete);
  if(!dry){write(cache,next);write(dest,next)}
}
if(require.main===module)build().catch(e=>{console.error(e);process.exitCode=1});
module.exports={choose,validate,published,sourceBehind,insufficientCoverageError};
