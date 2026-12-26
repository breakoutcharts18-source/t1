'use strict';
const assert=require('node:assert/strict');
const M=require('./market_health_engine.js');
const latest='2026-12-22';
const breadth={latest,revision:'t1-india-breadth-r1',history:[
  {date:'2026-12-19',breadthRegime:68,breadthRegimeStance:'Constructive'},
  {date:latest,breadthRegime:72,breadthRegimeStance:'Constructive'},
]};
const groups={latest,formulaRevision:'t1-groups-balanced-rs-r2',
  sectors:[{name:'A',avgRs:80},{name:'B',avgRs:60},{name:'C',avgRs:40}],
  rrgSectors:[{quadrant:'Leading'},{quadrant:'Improving'},{quadrant:'Lagging'}]};
const out=M.build({breadth,groups,latest});
assert.equal(out.schema,'t1-market-health-v1');
assert.equal(out.healthScore,67);
assert.equal(out.exposurePosture,'Constructive');
assert.equal(out.coverage.availableWeight,1);
assert.equal(out.components[1].value,66.7);
assert.equal(out.components[2].value,50);
assert.equal(out.unavailableInputs.length,3);
assert.equal(out.history.length,2);
assert.equal(out.history.at(-1).method,'breadth-only');
assert.equal(M.build({breadth:{...breadth,history:[{date:latest,breadthRegime:null}]},groups,latest}).healthScore,null);
assert.throws(()=>M.build({breadth,groups:{...groups,latest:'2026-12-21'},latest}),/exact EOD session/);
const withBench=M.build({breadth,groups,latest,benchmark:{symbol:'NIFTY 500',latest,summary:{last:23000,sma50:22500,sma200:21500,vsSma50Pct:2.22,vsSma200Pct:6.98,off52whPct:-3.1,distDays25:2}}});
assert.equal(withBench.confidence,'moderate');
assert.equal(withBench.benchmarkContext.vsSma200Pct,6.98);
assert.equal(withBench.benchmarkContext.distDays25,2);
assert.equal(withBench.unavailableInputs.length,1);
assert.equal(withBench.unavailableInputs[0].key,'indiaVix');
const withBenchNoVol=M.build({breadth,groups,latest,benchmark:{symbol:'NIFTY 500',latest,summary:{last:23000,sma50:22500,sma200:21500,vsSma50Pct:2.22,vsSma200Pct:6.98,off52whPct:-3.1,distDays25:null}}});
assert.equal(withBenchNoVol.benchmarkContext.distDays25,null);
assert.deepEqual(withBenchNoVol.unavailableInputs.map(x=>x.key),['distributionDays','indiaVix']);
console.log('T1 Market Health engine tests passed.');
