// Read only data. Never execute any file from the external market mirror.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const kit=require('../scripts/daily.js');
module.exports=function loadPrices(repo,through,live=false,digests={},depth=405){
assert(Number.isInteger(depth)&&depth>=405&&depth<=550);
for(const sub of ['bhav','meta'])assert(fs.lstatSync(path.join(repo,sub)).isDirectory());
assert(fs.lstatSync(path.join(repo,'meta/corpactions.csv')).isFile());
const rows=new Map(),episodes=[],splits=new Set(),sourceGaps=[];
for(const line of fs.readFileSync(path.join(repo,'meta/corpactions.csv'),'utf8').split(/\r?\n/).slice(1)){
  const [s,d]=line.split(',');if(s&&d)splits.add(s+'/'+d);
}
const indexPath=path.join(repo,'bhav','index.json');
const publishedDates=new Set((JSON.parse(fs.readFileSync(indexPath,'utf8')).dates||[]).map(x=>String(x).slice(0,10)));
const available=fs.readdirSync(path.join(repo,'bhav')).flatMap(name=>{
  const m=/^sec_bhavdata_full_(\d\d)(\d\d)(\d{4})\.csv$/.exec(name);
  return m?[{name,d:m[3]+'-'+m[2]+'-'+m[1]}]:[];
}).filter(x=>x.d<=through&&publishedDates.has(x.d)).sort((a,b)=>a.d.localeCompare(b.d));
// The production archive is a GitHub-published snapshot. Never fill holes
// by requesting NSE endpoints: a missing exchange session invalidates replay.
const availableDates=new Set(available.map(x=>x.d));
const startDate=available.at(-depth)?.d||available[0]?.d||through;
const missing=[...publishedDates].filter(d=>d>=startDate&&d<=through&&!availableDates.has(d)).sort();
assert.equal(missing.length,0,'Published GitHub EOD manifest lists files that are absent: '+missing.slice(0,12).join(', '));
const files=available.sort((a,b)=>a.d.localeCompare(b.d)).slice(-depth);
assert(files.length>=405);
let resets=0,seen=0,previous='';
const knownUnpublishedSessions={'2025-01-31|2025-02-03':'2025-02-01','2026-01-30|2026-02-02':'2026-02-01'};
const causes={},segments=[],strict=new Map();
function stop(x){if(x?.bars.length>=50)segments.push(x)}
function finish(x){if(x?.bars.length>=50)episodes.push(x)}
for(const {d,name} of files){
  const file=path.join(repo,'bhav',name);
  assert(fs.lstatSync(file).isFile(),'Unexpected file type');
  const raw=fs.readFileSync(file,'utf8');
  if(live&&digests[d]){
    assert.equal(require('node:crypto').createHash('sha256').update(raw).digest('hex'),digests[d],'GitHub mirror file checksum '+d);
  }
  const day=kit.parse(kit.csv(raw,d).rows,d);
  if(previous){
    let overlap=0,consistent=0;
    for(const [s,{prev}] of day){
      const last=rows.get(s)?.bars.at(-1);
      if(last?.[0]!==previous)continue;
      overlap++;consistent+=+(Math.abs(prev-last[4])<=Math.max(.011,last[4]*.00005));
    }
    const missingSpecial=knownUnpublishedSessions[previous+'|'+d];
    const unpublishedSpecialBridge=!!missingSpecial&&!publishedDates.has(missingSpecial);
    if(unpublishedSpecialBridge){
      sourceGaps.push({missingSession:missingSpecial,nextPublishedSession:d,reason:'Special session is absent from the GitHub mirror; all symbol histories are segmented at the next session.'});
      console.warn('SOURCE GAP: GitHub mirror omits special session '+missingSpecial+'; no direct fetch performed. Segmenting at '+d+'.');
      assert(overlap>=1000,'Insufficient symbol overlap after unpublished special session '+d);
    }else{
      if(consistent<overlap*.98)console.log('BRIDGE',previous,d,consistent,overlap);
      assert(overlap>=1000&&consistent>=overlap*.9,'Unreconciled session '+d);
    }
  }
  for(const [s,{row,prev}] of day){
    if(/ETF|BEES|REIT|INVIT|GILT|LIQUID|LOWVOL|^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX/i.test(s))continue;
    let x=rows.get(s);
    const last=x?.bars.at(-1)?.[4];
    // Stop at a split, bonus, suspect prior-close bridge or extreme gap.
    // Preserve older observations. Never join prices across the break.
    const reason=!x?'':splits.has(s+'/'+d)?'action':!(prev>0)?'missing':
      Math.abs(prev/last-1)>.01?(x.bars.at(-1)[0]===previous?'mismatch':'gap'):
      Math.abs(row[1]/last-1)>.35?'jump':'';
    let y=strict.get(s);
    if(y&&(reason||y.bars.at(-1)[0]!==previous||Math.abs(prev-last)>Math.max(.011,last*.00005))){
      stop(y);y=null;
    }
    if(!y){y={s,bars:[]};strict.set(s,y)}
    y.bars.push(row);
    if(reason){
      causes[reason]=(causes[reason]||0)+1;
      finish(x);x=null;resets++;
    }
    if(!x){x={s,bars:[]};rows.set(s,x)}
    x.bars.push(row);seen++;
  }
  previous=d;
}
for(const x of strict.values())stop(x);
for(const x of rows.values())finish(x);
console.log('RESETS',JSON.stringify(causes));
return {episodes,segments,seen,rows,files,resets,sourceGaps};
};
