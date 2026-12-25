'use strict';
const assert=require('node:assert/strict');
const {classifyCommonEquity}=require('./security_universe.cjs');
const active=['SELECTIPO','RAJMET','SBIN','T2TSTOCK','RIGHTSENT','BSEONLY','ABSLBANETF','MOCAPITAL','GROWWDEFNC','GROWW','SKYGOLD'].map(symbol=>({symbol,close:100}));
const securityMaster={
  schema:'t1-nse-security-master-v1',asOf:'2026-12-22',count:5,
  source:{sha256:'test-hash'},
  securities:[
    {symbol:'SELECTIPO',series:'EQ',instrumentType:0,isin:'INF769K01ON4'},
    {symbol:'RAJMET',series:'EQ',instrumentType:0,isin:'INE00KV01022'},
    {symbol:'SBIN',series:'EQ',instrumentType:0,isin:'INE062A01020'},
    {symbol:'T2TSTOCK',series:'BE',instrumentType:0,name:'Example Ltd',isin:'INE111A01011'},
    {symbol:'RIGHTSENT',series:'BE',instrumentType:0,name:'Example Rights Entitlement',isin:'INE111A01011'},
  ]
};
const out=classifyCommonEquity(active,securityMaster);
assert.deepEqual(out.common.map(x=>x.symbol),['RAJMET','SBIN','T2TSTOCK','BSEONLY','GROWW','SKYGOLD']);
assert.deepEqual(out.etfs.map(x=>x.symbol),['SELECTIPO','ABSLBANETF','MOCAPITAL','GROWWDEFNC']);
assert.equal(out.heuristicEtfCount,3);
assert.deepEqual(out.unverified,['BSEONLY','GROWW','SKYGOLD']);
assert.ok(out.otherExcluded.some(x=>x.symbol==='RIGHTSENT'&&/rights entitlement/i.test(x.reason)));
assert.equal(out.securityMasterAsOf,'2026-12-22');
assert.throws(()=>classifyCommonEquity(active,{}),/security master/);
console.log('T1 NSE security-universe classification tests passed.');
