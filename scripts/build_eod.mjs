// Build a versioned static EOD snapshot from an explicitly authorised canonical input.
// Reuse the terminal's actual indicator engine, not a second approximation.
import fs from 'node:fs';
import Swing from './swing_engine.js';
import Lab from './lab.js';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import AdjustmentGuard from './eod_adjustment_guard.cjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const [htmlPath,inputPath,outPath]=process.argv.slice(2);
function writeFileAtomic(target, content){const temporary=target+'.tmp';fs.writeFileSync(temporary,content);fs.renameSync(temporary,target);}
if(!htmlPath||!inputPath||!outPath) throw Error('Usage: node scripts/build_eod.mjs index.html input.json output/eod');
const {calc:coreCalc}=require('./core/indicators.js');
const intraday=require('./intraday_engine.js');
const calendar=require('../data/sebi-rules.json');
const calYears=Object.fromEntries(Object.entries(calendar).filter(([k,v])=>k.startsWith('trading_holidays_')&&Array.isArray(v)).map(([k,v])=>[k.slice(-4),v]));
const calSpecial=(calendar.special_trading_sessions||[]).filter(x=>x&&x.date&&x.is_regular_session===true).map(x=>x.date);
Swing.setCalendar({years:calYears,special:calSpecial});
const compute=(symbol,rows)=>coreCalc(symbol,rows,{mode:'actual',referenceMaster:{},instrumentMaster:{}});
const input=JSON.parse(fs.readFileSync(inputPath,'utf8'));
assert(input.format==='breakouts-eod-v1'&&typeof input.adjusted==='boolean','Canonical format/adjustment required');
let adjustmentGuard = null;
if(process.env.EOD_REQUIRE_ADJUSTED==='1'){
 adjustmentGuard = AdjustmentGuard.buildAdjustmentGuard(input);
 assert(input.raw_data&&typeof input.raw_data==='object'&&!Array.isArray(input.raw_data),'Raw OHLCV archive must be preserved alongside adjusted bars');
 for(const [symbol,rows] of Object.entries(input.data)){
  const raw=input.raw_data[symbol];
  assert(Array.isArray(raw)&&raw.length===rows.length,'Raw/adjusted history length mismatch: '+symbol);
  for(let i=0;i<rows.length;i++){
   assert(Array.isArray(raw[i])&&raw[i].length===6&&raw[i][0]===rows[i][0],'Raw/adjusted session mismatch: '+symbol);
   assert([1,2,3,4].every(k=>Number.isFinite(raw[i][k])&&raw[i][k]>0)&&Number.isFinite(raw[i][5])&&raw[i][5]>=0,'Invalid raw OHLCV: '+symbol);
  }
  assert(raw.at(-1).every((v,i)=>i===0?v===rows.at(-1)[i]:Math.abs(v-rows.at(-1)[i])<1e-8),'Latest raw and adjusted bar must be identical: '+symbol);
  if(input.adjusted===false)assert(JSON.stringify(raw)===JSON.stringify(rows),'Unadjusted output must exactly match raw bars: '+symbol);
 }
}
const unresolvedSymbols = new Set(adjustmentGuard?.unresolvedSymbols || []);
assert(typeof input.source==='string'&&input.source.trim()&&input.source.length<=120,'Explicit provider required');
assert(input.data&&typeof input.data==='object'&&!Array.isArray(input.data),'Missing histories');
const now=new Date(Date.now()+19800000).toISOString().slice(0,10);
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&d<=now;
const histories=Object.create(null),metrics=[];
let latest='';
for(const [s,rows] of Object.entries(input.data).sort(([a],[b])=>a.localeCompare(b))){
  assert(/^[A-Z0-9&_.-]{1,40}$/.test(s)&&!['__PROTO__','CONSTRUCTOR','PROTOTYPE','.','..'].includes(s),'Invalid symbol');
  assert(Array.isArray(rows)&&rows.length>0&&rows.length<=3000,'Invalid history length: '+s);
  let prev='';
  for(const row of rows){
    assert(Array.isArray(row)&&row.length===6&&validDate(row[0])&&row[0]>prev,'Invalid or duplicate date: '+s);
    const [d,o,h,l,c,v]=row;
    assert([o,h,l,c,v].every(Number.isFinite)&&Math.min(o,h,l,c)>0&&l<=Math.min(o,c)&&h>=Math.max(o,c)&&l<=h&&v>=0,'Invalid OHLCV: '+s);
    prev=d;
  }
  histories[s]=rows;
  latest=prev>latest?prev:latest;
  const excluded=unresolvedSymbols.has(s);
  const computed=excluded?{symbol:s,date:prev,close:rows.at(-1)[4],n:rows.length,name:'',industry:''}:compute(s,rows);
  metrics.push({...computed,excluded,adjustmentStatus:excluded?'unresolved':'resolved',
    exclusionReason:excluded?'Unresolved corporate action; no derived indicators computed':null,
    swing:excluded?null:Swing.enrich(rows),study:excluded?null:Lab.signals(rows)});
}
const minimum=Number(process.env.EOD_MIN_SYMBOLS||'1000');
assert(Number.isInteger(minimum)&&minimum>=1,'Invalid EOD_MIN_SYMBOLS');
const eligibleMetrics=metrics.filter(x=>!x.excluded);
assert(eligibleMetrics.length>=minimum,'Corporate-action-eligible universe below configured coverage floor');
assert(latest&&((Date.parse(now)-Date.parse(latest))/86400000)<=4,'Latest trading date is stale or absent');
const current=eligibleMetrics.filter(x=>x.date===latest);
assert(current.length>=minimum&&current.length>=eligibleMetrics.length*.8,'Insufficient latest-session eligible coverage');
assert(current.filter(x=>x.n>=274).length>=current.length*.7,'Insufficient eligible history for RS and 21-day RS change');
const excludedSymbols=[...unresolvedSymbols].filter(s=>Object.hasOwn(histories,s)).sort();
const version=crypto.createHash('sha256').update(JSON.stringify([input.source,input.adjusted,input.adjustment_status,adjustmentGuard?.applied,adjustmentGuard?.unresolvedCount,adjustmentGuard?.unresolvedSymbols,excludedSymbols,histories])).digest('hex').slice(0,24);
const target=path.join(outPath,version);
fs.mkdirSync(path.join(target,'charts'),{recursive:true});
for(const [s,rows] of Object.entries(histories))writeFileAtomic(path.join(target,'charts',s+'.json'),JSON.stringify(rows));
// Browser applies user-specific classification and cross-sectional ranks to these precomputed indicators.
const provenance=input.provenance&&typeof input.provenance==='object'?input.provenance:{};
assert(provenance.latest_session===latest&&typeof provenance.official_refresh==='boolean','Missing or inconsistent latest-session provenance');
assert(typeof provenance.history_source==='string'&&provenance.history_source.length>0&&provenance.history_source.length<=180,'Invalid historical source provenance');
assert(Number.isInteger(provenance.history_sessions)&&provenance.history_sessions>0,'Invalid historical session count');
assert(Number.isInteger(provenance.symbols_with_274_sessions)&&provenance.symbols_with_274_sessions>=minimum,'Invalid source coverage count');
if(provenance.official_refresh)assert(typeof provenance.official_url==='string'&&provenance.official_url.startsWith('https://'), 'Official refresh URL missing');
const snapshot={schema:1,version,source:input.source,provenance:{
 latest_session:latest,
 latest_source:provenance.official_refresh?'NSE official archive':'GitHub-published EOD mirror',
 official_refresh:provenance.official_refresh,
 official_url:provenance.official_refresh?provenance.official_url:null,
 archive_parity:provenance.archive_parity||null,
 history_source:provenance.history_source,
 history_source_commit:provenance.history_source_commit||null,
 history_source_terms_status:provenance.history_source_terms_status||'unknown',
 history_source_terms_note:provenance.history_source_terms_note||null,
 history_sessions:provenance.history_sessions,
 symbols_with_274_sessions:provenance.symbols_with_274_sessions
},adjusted:input.adjusted,adjustment_complete:adjustmentGuard?.complete??null,adjustment:adjustmentGuard?{
 status:adjustmentGuard.status,complete:adjustmentGuard.complete,events_received:adjustmentGuard.received,
 events_unique:adjustmentGuard.unique,events_applied:adjustmentGuard.applied,
 unresolved_events:adjustmentGuard.unresolvedCount,unresolved_symbols:adjustmentGuard.unresolvedSymbols,
 source:adjustmentGuard.source,source_commit:adjustmentGuard.sourceCommit,
 source_coverage_complete:adjustmentGuard.sourceCoverage.complete,
 source_coverage_scope:adjustmentGuard.sourceCoverage.scope,
 source_coverage_excluded_types:adjustmentGuard.sourceCoverage.excluded_types,
 source_coverage_note:adjustmentGuard.sourceCoverage.note,
 excluded_symbols:excludedSymbols
}:null,coverage:{totalSymbols:metrics.length,eligibleSymbols:eligibleMetrics.length,excludedCorporateActionSymbols:excludedSymbols.length},
 latest,generatedAt:new Date().toISOString(),count:metrics.length,eligibleCount:eligibleMetrics.length,metrics};
const bytes=JSON.stringify(snapshot);
assert(Buffer.byteLength(bytes)<=8_000_000,'Radar snapshot exceeds size budget');
writeFileAtomic(path.join(outPath,'radar.json'),bytes);
// A small, date-keyed level table lets the separate intraday job use exactly
// the same corporate-action exclusions and price basis as the terminal.
const levels=intraday.buildLevels(histories,eligibleMetrics.map(m=>m.symbol),latest,version,calendar);
writeFileAtomic(path.join(outPath,'intraday-levels.json'),JSON.stringify(levels));
const adjustmentStatus={schema:1,version,latest,adjusted:input.adjusted,status:adjustmentGuard?.status||'not_checked',
  complete:adjustmentGuard?.complete??false,eventsReceived:adjustmentGuard?.received??null,
  eventsUnique:adjustmentGuard?.unique??null,eventsApplied:adjustmentGuard?.applied??null,
  unresolvedEventCount:adjustmentGuard?.unresolvedCount??null,unresolvedSymbols:adjustmentGuard?.unresolvedSymbols||[],
  source:adjustmentGuard?.source||null,sourceCommit:adjustmentGuard?.sourceCommit||null,
  sourceCoverageComplete:adjustmentGuard?.sourceCoverage?.complete===true,
  sourceCoverageScope:adjustmentGuard?.sourceCoverage?.scope||[],
  sourceCoverageExcludedTypes:adjustmentGuard?.sourceCoverage?.excluded_types||[],
  sourceCoverageNote:adjustmentGuard?.sourceCoverage?.note||null,
  excludedSymbols,generatedAt:new Date().toISOString()};
writeFileAtomic(path.join(outPath,'adjustment-status.json'),JSON.stringify(adjustmentStatus));
console.log('Built validated radar: '+eligibleMetrics.length+' eligible / '+metrics.length+' total symbols, '+latest+'; '+Buffer.byteLength(bytes)+' bytes');
