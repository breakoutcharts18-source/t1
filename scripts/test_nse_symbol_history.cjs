'use strict';
const assert=require('node:assert/strict');
const R=require('./nse_symbol_history.cjs');
const history={schema:'t1-nse-isin-symbol-history-v1',asOfDate:'2026-12-20',securities:[
 {isin:'INE000A01011',listingDate:'2000-01-01',firstKnownChangeDate:'2010-01-01',events:[{effectiveDate:'2010-01-01',oldSymbol:'OLD',newSymbol:'MID'},{effectiveDate:'2015-01-01',oldSymbol:'MID',newSymbol:'NEW'}]},
 {isin:'INE000B01012',listingDate:'2000-01-01',firstKnownChangeDate:'2010-01-01',events:[{effectiveDate:'2010-01-01',oldSymbol:'OTHER',newSymbol:'OTHERNEW'}]}
]};
assert.equal(R.resolveIsinAt(history,'INE000A01011','2009-12-31'),null,'pre-first-known change dates remain unresolved');
assert.equal(R.resolveIsinAt(history,'INE000A01011','2010-01-01').symbol,'MID');
assert.equal(R.resolveIsinAt(history,'INE000A01011','2012-01-01').symbol,'MID');
assert.equal(R.resolveIsinAt(history,'INE000A01011','2015-01-01').symbol,'NEW');
assert.equal(R.resolveSymbolAt(history,'MID','2012-01-01').isin,'INE000A01011');
assert.equal(R.resolveSymbolAt(history,'OLD','2012-01-01'),null);
assert.equal(R.resolveIsinAt(history,'INE000A01011','2026-12-21'),null,'future dates beyond source as-of remain unresolved');
assert.equal(R.resolveIsinAt(history,'INE999Z01010','2015-01-01'),null);
const daily={schema:'t1-nse-isin-universe-history-v1',firstDate:'2026-12-23',latest:'2026-12-23',base:[{isin:'INE000A01011',symbol:'LATEST',series:'EQ'}],sessions:[]};
assert.equal(R.resolveIdentityAt(daily,history,'INE000A01011','2012-01-01').symbol,'MID');
assert.equal(R.resolveIdentityAt(daily,history,'INE000A01011','2026-12-23').symbol,'LATEST');
assert.equal(R.resolveIdentityAt(daily,history,'INE000B01012','2026-12-23'),null,'daily archive coverage takes precedence over stale history');
assert.equal(R.resolveIdentityAt(daily,history,'INE000A01011','2026-12-24'),null,'future daily dates remain unresolved');
assert.equal(R.resolveSymbolIdentityAt(daily,history,'MID','2012-01-01').isin,'INE000A01011');
assert.equal(R.resolveSymbolIdentityAt(daily,history,'LATEST','2026-12-23').isin,'INE000A01011');
console.log('NSE historical ISIN symbol resolver tests passed.');
