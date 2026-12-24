'use strict';
const assert = require('node:assert/strict');
const { compactScanPayload } = require('./compact_scan_snapshot.cjs');
const rows = Array.from({length: 1853}, (_, i) => ({
  symbol: 'S'+String(i).padStart(4,'0'), date: '2026-12-23', name: 'Synthetic company '+i,
  sector: 'Industrials', group: 'Capital Goods', close: 123.45, rs: 82.1,
  ret5: 1.2, ret21: 4.5, ret63: 9.8, fromHigh: -8, fromLow: 35, rvol50: 1.4,
  minervini: {pass: true, score: 83, checks: {history252:true, rs:true, maStack:true, rising200:true, aboveLow:true, nearHigh:true}},
  canslim: {technicalScore: 66.7, fundamentalScore: 50, fundamentalAvailable: 2, checks: {leader:true,newHigh:true,supplyDemand:false}, fundamentalChecks:{quarterlyEpsGrowth:true,quarterlySalesGrowth:false,annualEpsGrowth:null,institutionalSponsorship:null}, fundamentalMissing:[]},
  setups: {signals:['Near-pivot leader','Volume thrust'], qualityScore:75, vcpRanges:[8.1,6.3,4.2], nearPivot:true},
  listing: {available:true,listingDate:'2025-01-01',ageDays:356,series:'EQ',isin:'INE000A01000',status:'Verified NSE listing date; not necessarily original IPO or first-exchange listing date'},
  ipo: {eligible:false,listingDate:'2025-01-01',ageDays:356,status:'NSE listing age is available; original IPO age is not inferred'},
  fundamentals: {latestQuarter:'2026-09-30',comparisonQuarter:'2025-09-30',revenueYoy:18.2,patYoy:22.4,epsYoy:25.1,filed:'2026-11-15',basis:'Consolidated',sourceUrl:'https://www.nseindia.com/example',status:'Partial: quarterly EPS/sales YoY is joined where comparable; annual EPS growth and institutional sponsorship remain unavailable'},
  volumeBreakthrough: {lookback:'252-session history',recentDays:5,volumeMultiple:1.7},
  custom: {aboveSma20:true,aboveSma50:true,aboveSma200:true,near52wHigh:true,rs70:true,rs80:true,volume15:false},
  dataQuality: {bars:300,rawBars:300,priceDate:'2026-12-23',volumeDate:'2026-12-23',fundamentals:'long repeated text',listingDate:'long repeated text'}
}));
const payload = {schema:'t1-india-scan-v1',latest:'2026-12-23',coverage:{symbolsEvaluated:rows.length},screeners:{minervini:[],canslim:[],volume:[],setups:[]},rows};
const compact = compactScanPayload(payload);
const bytes = Buffer.byteLength(JSON.stringify(compact));
assert.equal(compact.rows.length, rows.length);
assert.equal(compact.rows[0].listing.ageDays, 356);
assert.equal(compact.rows[0].listing.series, 'EQ');
assert.equal(compact.rows[0].listing.isin, 'INE000A01000');
assert.equal(compact.rows[0].fundamentals.filed, '2026-11-15');
assert.equal(compact.rows[0].fundamentals.basis, 'Consolidated');
assert.equal(compact.rows[0].fundamentals.sourceUrl, 'https://www.nseindia.com/example');
assert.equal(compact.rows[0].setups.signals[0], 'Near-pivot leader');
assert.equal(compact.rows[0].minervini.pass, true);
assert.equal(compact.rows[0].fundamentals.epsYoy, 25.1);
assert.equal(compact.rows[0].ipo, undefined);
assert.equal(compact.rows[0].dataQuality, undefined);
assert.ok(bytes < 4_000_000, 'compact 1,853-symbol scan snapshot must remain under 4 MB');
assert.equal(rows[0].dataQuality.bars, 300, 'compaction must not mutate the full in-memory engine row');
console.log('Compact scanner publication tests passed:', bytes, 'bytes for', rows.length, 'symbols');
