'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const R=require('./entries.cjs'),P=require('./performance.cjs'),Swing=require('../scripts/swing_engine.js');
const loadPrices=require('./prices.cjs');
const published='https://breakoutcharts18-source.github.io/t1/data/performance.json';
const json=path=>JSON.parse(fs.readFileSync(path,'utf8'));
const rule=require('node:crypto').createHash('sha256').update(R.ruleID()+[
  'validation/performance.cjs','validation/prices.cjs','validation/sources.py','scripts/screen.js','scripts/insights.js',
  'scripts/lab.js','scripts/swing_engine.js'].map(p=>fs.readFileSync(p,'utf8')).join('\n')).digest('hex');
function validate(data){
  assert(data.schema===1&&data.fee===R.fee&&/^20\d\d-\d\d-\d\d$/.test(data.end));
  assert(data.minRanked>=300&&data.inputs>=405&&data.windows['100s'].sessions===100);
  for(const name of ['365d','100d','100s']){
    const w=data.windows[name];
    assert(w.sessions>40&&w.from<data.end);
    for(const h of R.horizons){
      const r=w.results[h];
      assert(r.through>=w.from&&r.through<data.end);
      for(const state of P.states)for(const key of P.labels){
        const v=r.conditions[state][key];
        for(const k of ['n','days','pending','matched','missing'])assert(Number.isSafeInteger(v[k])&&v[k]>=0);
        assert(v.days<=v.n&&v.days<=w.sessions-h&&v.matched<=v.n);
        for(const k of ['win','mean','dd'])assert(v.n?Number.isFinite(v[k]):v[k]===null);
        for(const k of ['benchmark','edge'])assert(v.matched?Number.isFinite(v[k]):v[k]===null);
        assert(v.loss===null||Number.isFinite(v.loss)&&v.loss<=0);
      }
    }
  }
  return data;
}
function sourceBehind(requestedEnd,availableEnd){return !availableEnd||availableEnd<requestedEnd;}
function universeDisclosure(){
  return {
    mode:'legacy-provider-price-history',
    pointInTimeMembership:false,
    survivorshipSafe:false,
    warning:'This aggregate uses the provider price-history universe and is not filtered by a complete dated ISIN + PIT membership + terminal-price/corporate-action evidence chain.'
  };
}
function withUniverseDisclosure(data){
  return {...data,universeBasis:{...universeDisclosure(),...(data.universeBasis||{}),pointInTimeMembership:false,survivorshipSafe:false}};
}
function save(dest,r){
  const text=JSON.stringify(validate(withUniverseDisclosure(r)));
  assert(text.length<400000);
  fs.writeFileSync(dest+'.tmp',text);
  fs.renameSync(dest+'.tmp',dest);
}
async function recover(dest){
  try{
    const res=await fetch(published,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!res.ok)return null;
    const text=await res.text();
    assert(text.length<400000);
    const old=validate(JSON.parse(text));
    save(dest,{...old,retained:true});
    return old;
  }catch(e){console.log('No previous annual report available',e.message);return null}
}
async function build(){
  const [repo,dest,trialFile,healthFile]=process.argv.slice(2);
  const old=await recover(dest);
  const trial=require('./build.cjs').validate(json(trialFile));
  const end=trial.end;
  if(sourceBehind(old?.end,end)){
    const reason='Forward study ends at '+end+', before the last verified performance report '+old.end+
      '; retaining the published performance report without rolling it back.';
    save(dest,{...old,retained:true,retainedReason:reason,
      sourceTransition:trial.sourceTransition||old.sourceTransition||null});
    console.warn('::warning::'+reason);
    return;
  }
  const benchmarkRevision=execFileSync('git',['-C','_sources/nifty500-benchmark','rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert(/^[a-f0-9]{40}$/.test(benchmarkRevision));
  if(old?.rule===rule&&end===old.end&&old.bench===old.windows['365d'].sessions&&old.revision===trial.revision&&old.benchmarkSource?.commit===benchmarkRevision){
    save(dest,{...old,retained:!!trial.retained,retainedReason:trial.retained?trial.retainedReason:old.retainedReason,sourceTransition:trial.sourceTransition||old.sourceTransition||null});
    console.log('Historical study already current',end);return;
  }
  Swing.setCalendar(trial.calendar);
  const health=fs.existsSync(healthFile)?json(healthFile):{};
  const {segments,files,sourceGaps}=loadPrices(repo,end,true,health.eq_digests||{},550);
  const dates=files.map(f=>f.d);
  if(sourceBehind(end,dates.at(-1))){
    const reason='GitHub-published EOD archive ends at '+(dates.at(-1)||'no dated session')+
      ', before the forward study '+end+'; retaining the last verified performance report.';
    if(old){
      save(dest,{...old,retained:true,retainedReason:reason,
        sourceTransition:trial.sourceTransition||old.sourceTransition||null});
      console.warn('::warning::'+reason);
      return;
    }
    throw new Error(reason);
  }
  assert.equal(dates.at(-1),end);
  let selected;
  try{
    selected=P.select(segments,dates);
  }catch(error){
    if(old&&/Insufficient ranking coverage/.test(error.message)){
      const reason='Historical replay skipped: '+error.message+
        '; the strict price archive does not provide enough continuous symbols, so the last verified performance report is retained.';
      save(dest,{...old,retained:true,retainedReason:reason,
        sourceTransition:trial.sourceTransition||old.sourceTransition||null});
      console.warn('::warning::'+reason);
      return;
    }
    throw error;
  }
  const {signals,minRanked,deltaDays}=selected;
  const days=signals.map(x=>x.d);
  console.log('Historical study',dates.length,'input sessions',dates[0],end,'signals',days.length,days[0],
              'minimum ranked',minRanked,'RS change available',deltaDays);
  let index={};
  try{
    index=JSON.parse(execFileSync('python3',['validation/sources.py','index','_sources/nifty500-benchmark/data/INDICES/NIFTY_500.parquet'],{
      encoding:'utf8',input:JSON.stringify(days),timeout:30000,maxBuffer:1000000}));
  }catch(e){console.log('Nifty 500 unavailable',e.message.slice(0,120))}
  const bench=Object.keys(index).length;
  const benchmarkLatest=Object.keys(index).sort().at(-1)||null;
  console.log('Historical Nifty 500 dates',bench,'of',days.length,'latest',benchmarkLatest);
  assert(bench>=days.length-5,'Pinned GitHub Nifty 500 benchmark coverage is below the five-session tolerance');
  assert(benchmarkLatest && (Date.parse(end)-Date.parse(benchmarkLatest))/86400000<=4,
    'Pinned GitHub Nifty 500 benchmark is more than four calendar days behind the study');
  if(old?.end===end&&old.rule===rule&&old.bench>bench){
    console.log('Keeping the more complete benchmark for this date');return;
  }
  const revision=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert(/^[a-f0-9]{40}$/.test(revision));
  const windows=P.aggregate(signals,index);
  const benchmarkSource={
    provider:'aswinv90/indian-market-historical-data',
    commit:benchmarkRevision,
    file:'data/INDICES/NIFTY_500.parquet',symbol:'^CRSLDX',
    license:'Non-Commercial Research and Personal Use License',
    copyright:'Copyright (c) 2026 Aswin V',
    latest:benchmarkLatest,
    rawSeriesPublished:false,
    note:'Benchmark pairs are consumed in CI from a commit-pinned GitHub snapshot; only matched aggregate returns are published. Underlying dataset is provided for non-commercial personal research use; not exchange-certified.',
  };
  save(dest,{schema:1,rule,revision,end,fee:R.fee,minRanked,deltaDays,bench,inputs:dates.length,
    first:dates[0],retained:!!trial.retained,sourceGaps,sourceTransition:trial.sourceTransition||null,sourceType:'github_published_eod',rankingTarget:500,rankingCoveragePct:Math.round(100*replay.minRanked/500),benchmarkSource,windows});
  for(const [window,w] of Object.entries(windows)){
    console.log('Published aggregate',window,w.from,end,w.sessions,'sessions');
    for(const h of R.horizons){
      for(const [key,v] of Object.entries(w.results[h].conditions.All)){
        console.log('Replay',window,h,key,JSON.stringify(v));
      }
    }
  }
}
if(require.main===module)build().catch(e=>{console.error(e);process.exitCode=1});
module.exports={validate,universeDisclosure,withUniverseDisclosure,published,sourceBehind};
