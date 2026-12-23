'use strict';
const assert=require('node:assert/strict');
const {classifyCommonEquity}=require('./security_universe.cjs');
const active=['SELECTIPO','RAJMET','SBIN','BSEONLY'].map(symbol=>({symbol,close:100}));
const securityMaster={
  schema:'t1-nse-security-master-v1',asOf:'2026-12-22',count:3,
  source:{sha256:'test-hash'},
  securities:[
    {symbol:'SELECTIPO',series:'EQ',instrumentType:0,isin:'INF769K01ON4'},
    {symbol:'RAJMET',series:'EQ',instrumentType:0,isin:'INE00KV01022'},
    {symbol:'SBIN',series:'EQ',instrumentType:0,isin:'INE062A01020'},
  ]
};
const out=classifyCommonEquity(active,securityMaster);
assert.deepEqual(out.common.map(x=>x.symbol),['RAJMET','SBIN','BSEONLY']);
assert.deepEqual(out.etfs.map(x=>x.symbol),['SELECTIPO']);
assert.deepEqual(out.unverified,['BSEONLY']);
assert.equal(out.securityMasterAsOf,'2026-12-22');
assert.throws(()=>classifyCommonEquity(active,{}),/security master/);
console.log('T1 NSE security-universe classification tests passed.');
