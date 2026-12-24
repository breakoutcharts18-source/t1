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
  'A valid cache extending the published prefix remains eligible');
const conflicting=item('2026-12-01','c'.repeat(64),'3'.repeat(40));
assert.equal(B.choose(report([conflicting],'2026-12-01'),remote),remote,
  'The last deployed ledger wins over a conflicting unpublished cache');
assert.equal(B.sourceBehind('2026-12-24','2026-12-23'),true);
assert.equal(B.sourceBehind('2026-12-23','2026-12-23'),false);
const shortfall=B.insufficientCoverageError(15,{from:'2026-12-24',to:'2026-12-23',reason:'legacy source transition'});
assert.equal(shortfall.code,'INSUFFICIENT_RANKING_COVERAGE');
assert.match(shortfall.message,/15 continuously validated symbols/);
assert.equal(shortfall.sourceTransition.to,'2026-12-23');
assert.equal(B.choose(null,remote),remote);
assert.equal(B.choose(localExtension,null),localExtension);
console.log('Forward ledger reconciliation and fail-closed coverage tests passed.');
