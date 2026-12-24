'use strict';
const assert=require('node:assert/strict');
const R=require('./entries.cjs');
const B=require('./build.cjs');

function item(day,id,revision){
  const entries=Object.fromEntries(R.keys.map(key=>[key,[]]));
  entries.ready=[{id}];
  return R.freeze({d:day,state:'Broad strength',entries},day+'T12:00',revision);
}
function report(ledger,end){
  return {schema:1,rule:R.ruleID(),end,ledger,history:{},forward:{}};
}

const first=item('2026-12-01','a'.repeat(64),'1'.repeat(40));
const next=item('2026-12-02','b'.repeat(64),'2'.repeat(40));
const remote=report([first],'2026-12-01');
const localExtension=report([first,next],'2026-12-02');
assert.equal(B.choose(localExtension,remote),localExtension,
  'A valid cache that extends the published prefix should be retained');

const conflicting=item('2026-12-01','c'.repeat(64),'3'.repeat(40));
const localConflict=report([conflicting],'2026-12-01');
assert.equal(B.choose(localConflict,remote),remote,
  'A conflicting unpublished cache must never replace the deployed canonical ledger');

assert.equal(B.sourceBehind('2026-12-24','2026-12-23'),true);
assert.equal(B.sourceBehind('2026-12-23','2026-12-23'),false);
const shortfall=B.insufficientCoverageError(15);
assert.equal(shortfall.code,'INSUFFICIENT_RANKING_COVERAGE');
assert.match(shortfall.message,/15 continuously validated symbols/);
assert.match(shortfall.message,/at least 500 are required/);
assert.equal(B.choose(null,remote),remote);
assert.equal(B.choose(localExtension,null),localExtension);
console.log('Forward ledger reconciliation passed: preserve valid extensions; prefer published canonical record on divergence; retain on source lag.');
