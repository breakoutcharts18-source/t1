// Read only data. Never execute any file from the external market mirror.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const kit=require('../scripts/daily.js');
module.exports=function loadPrices(repo,through,live=false,digests={},depth=405){
assert(Number.isInteger(depth)&&depth>=405&&depth<=550);
for(const sub of ['bhav','meta'])assert(fs.lstatSync(path.join(repo,sub)).isDirectory());
assert(fs.lstatSync(path.join(repo,'meta/corpactions.csv')).isFile());
const rows=new Map(),episodes=[],splits=new Set();
for(const line of fs.readFileSync(path.join(repo,'meta/corpactions.csv'),'utf8').split(/\r?\n/).slice(1)){
  const [s,d]=line.split(',');if(s&&d)splits.add(s+'/'+d);
}
const available=fs.readdirSync(path.join(repo,'bhav')).flatMap(name=>{
  const m=/^sec_bhavdata_full_(\d\d)(\d\d)(\d{4})\.csv$/.exec(name);
  return m?[{name,d:m[3]+'-'+m[2]+'-'+m[1]}]:[];
}).filter(x=>x.d<=through).sort((a,b)=>a.d.localeCompare(b.d));
// The annual replay also spans the Saturday budget session (NSE/CMTR/65729).
// Check both prior-close links on any report added from the archives.
const {session}=require('../scripts/swing_engine.js');
let supplied=0;
const {execFileSync}=require('node:child_process');
const missing=[];
if(depth>405&&available[0]?.d<'2025-02-01'&&through>='2025-02-01'&&
    !available.some(x=>x.d==='2025-02-01'))missing.push('2025-02-01');
for(let time=Math.max(Date.parse('2026-01-01'),Date.parse(available.at(-depth)?.d||'2026-01-01'));time<=Date.parse(through);time+=86400000){
  const d=new Date(time).toISOString().slice(0,10);
  if(!session(d)||available.some(f=>f.d===d))continue;
  if(++supplied>6)throw Error('Too many missing exchange dates');
  missing.push(d);
}
// A rank change needs 21 sessions before the 252-session return.
// Extend only the leading edge, backwards. Stop at the first unavailable
// file so an optional warm-up cannot introduce a hole in the series.
const extra=[];
if(depth>405&&available[0]?.d==='2024-11-29'){
  const cutoff=new Date(Date.parse(through)-364*86400000).toISOString().slice(0,10);
  const need=274-available.filter(f=>f.d<cutoff).length-missing.filter(d=>d<cutoff).length;
  for(const day of [28,27,26,25,22,21,19,18,14,13,12,11]){
    if(extra.length>=need)break;
    extra.push('2024-11-'+day);
  }
}
for(const d of missing.concat(extra)){
  const name=kit.file(d);
  let raw;
  for(const host of ['nsearchives.nseindia.com','archives.nseindia.com','nsearchives.nseindia.in']){
    try{
      const url='https://'+host+'/products/content/'+name;
      const text=execFileSync('curl',['--http1.1','--fail','--silent','--show-error','--proto','=https',
        '--max-time',extra.includes(d)?'5':'15','--max-filesize','3000000','--header','Accept: text/csv',url],
        {encoding:'utf8',maxBuffer:3000000});
      kit.parse(kit.csv(text,d).rows,d);
      raw=text;
      console.log('Validated source',host);
      break;
    }catch(e){console.log('Archive unavailable',host,e.status||'invalid response')}
  }
  if(!raw&&extra.includes(d)){console.log('Warm-up ends before',d);break}
  if(!raw&&live&&d===through){console.log('Session pending',d);continue}
  assert(raw,'No dated NSE input for '+d);
  const {rows:parsed,canonical}=kit.csv(raw,d);
  const fingerprint=require('node:crypto').createHash('sha256').update(canonical).digest('hex');
  if(d==='2026-02-01')assert.equal(fingerprint,'882dbd95861cea6086e2fbc39a5b2104917f7a698fb400e65d360b379879238e');
  console.log('NSE addition',d,kit.parse(parsed,d).size,fingerprint);
  available.push({d,name,raw});
}
const files=available.sort((a,b)=>a.d.localeCompare(b.d)).slice(-depth);
assert(files.length>=405);
let resets=0,seen=0,previous='';
const causes={},segments=[],strict=new Map();
function stop(x){if(x?.bars.length>=50)segments.push(x)}
function finish(x){if(x?.bars.length>=50)episodes.push(x)}
for(const {d,name,raw} of files){
  if(!raw)assert(fs.lstatSync(path.join(repo,'bhav',name)).isFile(),'Unexpected file type');
  const day=kit.parse(kit.csv(raw||fs.readFileSync(path.join(repo,'bhav',name),'utf8'),d).rows,d);
  if(live&&digests[d]){
    const {canonical}=kit.csv(raw||fs.readFileSync(path.join(repo,'bhav',name),'utf8'),d);
    assert.equal(require('node:crypto').createHash('sha256').update(canonical).digest('hex'),digests[d],'Exchange checksum '+d);
  }
  if(previous){
    let overlap=0,consistent=0;
    for(const [s,{prev}] of day){
      const last=rows.get(s)?.bars.at(-1);
      if(last?.[0]!==previous)continue;
      overlap++;consistent+=+(Math.abs(prev-last[4])<=Math.max(.011,last[4]*.00005));
    }
    if(raw||previous==='2026-02-01'||consistent<overlap*.98)console.log('BRIDGE',previous,d,consistent,overlap);
    assert(overlap>=1000&&consistent>=overlap*.9,'Unreconciled session '+d);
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
return {episodes,segments,seen,rows,files,resets};
};
