'use strict';
const assert=require('node:assert/strict');
const S=require('./nse_symbol_spans.cjs');
const history={schema:'t1-nse-isin-symbol-spans-v1',asOfDate:'2026-12-02',spans:[
 {isin:'INE000A01011',symbol:'OLD',firstTraded:'2020-01-01',lastTraded:'2021-01-01',currentOrLastSymbol:'NEW',eventType:'symbol change'},
 {isin:'INE000A01011',symbol:'NEW',firstTraded:'2021-01-04',lastTraded:'2026-11-27',currentOrLastSymbol:'NEW',eventType:'listed'},
 {isin:'INE000B01012',symbol:'BETA',firstTraded:'2020-01-01',lastTraded:'2026-11-27',currentOrLastSymbol:'BETA',eventType:'listed'}
]};
assert.equal(S.resolveSymbolAt(history,'OLD','2020-12-31').isin,'INE000A01011');
assert.equal(S.resolveSymbolAt(history,'OLD','2021-01-04'),null);
assert.equal(S.resolveSymbolAt(history,'NEW','2021-01-04').isin,'INE000A01011');
assert.equal(S.resolveIsinAt(history,'INE000A01011','2021-01-03'),null,'non-trading gap is not bridged');
assert.equal(S.resolveIsinAt(history,'INE000A01011','2021-01-04').symbol,'NEW');
assert.equal(S.resolveSymbolAt(history,'BETA','2026-12-03'),null,'dates after pinned source as-of fail closed');
assert.equal(S.resolveSymbolAt(history,'MISSING','2020-05-01'),null);
const ambiguous={...history,spans:[...history.spans,{...history.spans[0],isin:'INE000C01013'}]};
assert.equal(S.resolveSymbolAt(ambiguous,'OLD','2020-06-01'),null,'ambiguous alias fails closed');
console.log('PIT ISIN symbol-span resolver tests passed.');
