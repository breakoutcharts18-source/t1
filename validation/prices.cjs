// Build historical price segments from the published adjusted-price GitHub dataset.
// Raw Parquet stays in the CI checkout; only derived rankings and aggregates are published.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
function sourceBehind(meta,through){
  if(!meta?.latest||meta.latest>through)throw new Error('Adjusted GitHub source is ahead of or missing the requested EOD session');
  return meta.latest<through;
}

module.exports=function loadPrices(marketRepo,through,live=false,digests={},depth=550,adjustedRepo=process.env.T1_ADJUSTED_REPO||'_sources/nifty500-benchmark'){
  assert(Number.isInteger(depth)&&depth>=405&&depth<=550);
  assert(fs.statSync(path.join(adjustedRepo,'data','NSE')).isDirectory(),'Adjusted GitHub NSE directory missing');
  assert(fs.statSync(path.join(adjustedRepo,'data','INDICES','NIFTY_500.parquet')).isFile(),'Adjusted GitHub Nifty 500 calendar missing');
  const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'t1-adjusted-'));
  const tmp=path.join(tmpDir,'adjusted.csv');
  const metaPath=tmp+'.json';
  try{
    execFileSync('python3',['scripts/export_adjusted_eod.py','--repo',adjustedRepo,'--market-repo',marketRepo,
      '--through',through,'--depth',String(depth),'--output',tmp,'--meta',metaPath],
      {encoding:'utf8',timeout:540000,maxBuffer:4000000,stdio:['ignore','pipe','inherit']});
    const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
    assert.equal(meta.schema,'t1-adjusted-github-eod-v1');
    const lagging=sourceBehind(meta,through);
    if(lagging)console.warn('Adjusted GitHub source is behind requested EOD session:',meta.latest,'<',through,'; using only published dates and recording the gap.');
    assert(meta.sessions>=405&&meta.sessions<=550,'Insufficient adjusted price calendar');
    assert(meta.symbols>=300,'Insufficient adjusted stock coverage: '+meta.symbols);
    assert(meta.rows>=100000,'Insufficient adjusted price observations: '+meta.rows);
    assert(meta.commit&&meta.license&&meta.rawPriceSeriesPublished===false,'Adjusted price source provenance missing');
    const dates=meta.dates;
    const dateIndex=new Map(dates.map((d,i)=>[d,i]));
    const grouped=new Map();
    const lines=fs.readFileSync(tmp,'utf8').split(/\r?\n/);
    for(let i=1;i<lines.length;i++){
      const line=lines[i];if(!line)continue;
      const f=line.split(',');
      if(f.length!==8)throw new Error('Malformed adjusted-price row '+i);
      const symbol=f[0],d=f[1];
      if(!dateIndex.has(d))continue;
      const row=[d,Number(f[2]),Number(f[3]),Number(f[4]),Number(f[5]),Number(f[6]),f[7]===''?0:Number(f[7])];
      if(!row.slice(1,6).every(Number.isFinite)||row[4]<=0)continue;
      if(!grouped.has(symbol))grouped.set(symbol,[]);
      grouped.get(symbol).push(row);
    }
    const rows=new Map(),episodes=[],segments=[],causes={};
    let resets=0,seen=0;
    const stop=y=>{if(y&&y.bars.length>=50)segments.push(y)};
    const finish=x=>{if(x&&x.bars.length>=50)episodes.push(x)};
    for(const [symbol,bars] of grouped){
      let x=null,y=null;
      for(const row of bars){
        const d=row[0],idx=dateIndex.get(d),expectedPrev=idx>0?dates[idx-1]:null;
        const last=x?.bars.at(-1)?.[4];
        const prev=row[6];
        const reason=!x?'':!(prev>0)?'missing':
          Math.abs(prev/last-1)>.01?(x.bars.at(-1)[0]===expectedPrev?'mismatch':'gap'):
          Math.abs(row[1]/last-1)>.35?'jump':'';
        if(y&&(reason||y.bars.at(-1)[0]!==expectedPrev||
          Math.abs(prev-y.bars.at(-1)[4])>Math.max(.011,y.bars.at(-1)[4]*.00005))){
          stop(y);y=null;
        }
        if(!y)y={s:symbol,bars:[]};
        y.bars.push(row);
        if(reason){
          causes[reason]=(causes[reason]||0)+1;
          finish(x);x=null;resets++;
        }
        if(!x)x={s:symbol,bars:[]};
        x.bars.push(row);seen++;
      }
      finish(x);stop(y);
      if(x)rows.set(symbol,x);
    }
    const files=dates.map(d=>({d}));
    console.log('ADJUSTED PRICE SOURCE',JSON.stringify({latest:meta.latest,sessions:meta.sessions,symbols:meta.symbols,rows:meta.rows,commit:meta.commit,priceDataUpdated:meta.priceDataUpdated,license:meta.license}));
    console.log('ADJUSTED PRICE RESETS',JSON.stringify(causes));
    return {episodes,segments,seen,rows,files,resets,sourceGaps:meta.sourceGaps||[],source:meta};
  }finally{
    try{fs.rmSync(tmpDir,{recursive:true,force:true})}catch{}
  }
};
module.exports.sourceBehind=sourceBehind;
