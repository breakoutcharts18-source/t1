const assert=require('node:assert/strict');
const B=require('./breadth_engine.js');
const dates=Array.from({length:270},(_,i)=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10));
function makeBars({spike=false}={}) {
  return dates.map((d,i)=>{
    const close=spike&&i===269?105:i===0?100:100;
    return [d,close,close+1,close-1,close,20000];
  });
}
const adj=makeBars({spike:true}),raw=makeBars({spike:true});
const row=B.evaluate('TEST',adj,raw,269);
assert.equal(row.liquid,true,'turnover, volume and raw-price floors should pass');
assert.equal(row.up4,true,'+4% mover should be counted');
assert.equal(row.monthlyEligible,true,'monthly reference price floor should pass');
const lowRef=raw.map(r=>r.slice()); lowRef[249]=[lowRef[249][0],10,11,9,10,20000];
assert.equal(B.evaluate('TEST',adj,lowRef,269).monthlyEligible,false,'monthly signals require the raw close exactly 20 sessions earlier to meet the price floor');
assert.equal(B.evaluate('TEST',adj,raw,65).aboveSma40,false,'strictly above SMA40 only');
const output=B.calculate({
  adjustedBySymbol:{TEST:adj},rawBySymbol:{TEST:raw},
  dates:dates.slice(-10),
  universeByDate:Object.fromEntries(dates.slice(-10).map(d=>[d,['TEST']]))
});
assert.equal(output.latest,dates.at(-1));
assert.equal(output.history.length,10);
assert.equal(output.history.at(-1).up4,1);
assert.equal(output.history.at(-1).ratio5,null,'ratio is undefined when there are no down-4% movers');
assert.equal(output.policy.minAdtv20,100000);
assert.equal(output.policy.fxInput,false);
assert.equal(output.revision,'t1-india-stockbee-r1');
assert.ok(Number.isFinite(output.history.at(-1).breadthRegime));
assert.ok(output.history.at(-1).breadthRegime>=0&&output.history.at(-1).breadthRegime<=100);
assert.equal(output.history.at(-1).breadthRegimeComponents.length,5);
assert.throws(()=>B.calculate({adjustedBySymbol:{},rawBySymbol:{},dates:[dates[1],dates[0]]}),/ascending/);
const bad=raw.map(r=>r.slice());bad[269][0]='2026-01-01';
assert.equal(B.evaluate('TEST',adj,bad,269),null,'unaligned raw/adjusted sessions must be excluded');
const missingVolume=raw.map(r=>r.slice());missingVolume[269][5]=null;assert.equal(B.evaluate('TEST',adj,missingVolume,269),null,'null volume must not be coerced to zero');
console.log('India breadth engine tests passed.');
