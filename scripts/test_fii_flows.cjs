const assert=require('node:assert/strict');
const {ownership,mergeDeals,deals,bounds,shift}=require('./fii_flows.js');
assert.equal(shift('2026-09-30',1),'2026-06-30');
assert.deepEqual(bounds('2026-02-20'),['2026-02-16','2026-02-28']);
const h={A:[['2026-09-30',0,12,4],['2026-06-30',0,10,3],['2026-03-31',0,9,2]],B:[['2026-09-30',0,12,4],['2026-03-31',0,9,2]],C:[['2026-09-30',0,null,4],['2026-06-30',0,0,2]]};
assert.deepEqual(ownership(h,{},'2026-09-30',1).map(x=>[x.symbol,x.change,x.dii,x.streak]),[['A',2,1,2]]);
const five={A:[
 ['2026-09-30',0,15,7],['2026-06-30',0,14,6],['2026-03-31',0,13,5],
 ['2025-12-31',0,12,4],['2025-09-30',0,11,3]
]};
assert.equal(ownership(five,{},'2026-09-30',1)[0].streak,4);
assert.equal(ownership(five,{},'2026-09-30',4)[0].change,4);
const row={date:'2026-12-11',symbol:'A',investor:'X',classification:'Foreign institution',side:'buy',valueCr:3,exchange:'NSE'};
const rows=mergeDeals([row,row,{...row,investor:'Y',side:'sell',valueCr:1},{...row,classification:'unknown'},{...row,date:'2026-12-32'}]);
assert.equal(rows.length,2);assert.equal(deals(rows,'2026-12-01','2026-12-15')[0].net,2);assert.equal(deals(rows,'2026-12-16','2026-12-31').length,0);console.log('FII flows tests passed');
const unclassified={date:'2026-12-21',symbol:'ABC',investor:'Disclosed Client',classification:'Unclassified disclosed client',side:'buy',valueCr:1.25,exchange:'NSE',dealType:'BULK'};
const accepted=mergeDeals(unclassified);
assert.equal(accepted.length,1);assert.equal(accepted[0].classification,'Unclassified disclosed client');assert.equal(accepted[0].dealType,'BULK');

// Same investor/date/side can legitimately have separate BULK and BLOCK disclosures.
const bulk={date:'2026-12-21',symbol:'ABC',investor:'Fund A',side:'buy',quantity:100,price:10,valueCr:0.001,exchange:'NSE',dealType:'BULK'};
const block={...bulk,dealType:'BLOCK',quantity:200,valueCr:0.002};
assert.equal(mergeDeals(bulk,block,{...bulk}).length,2,'only exact duplicate disclosures should collapse');

const fs=require('node:fs');
const ui=fs.readFileSync('scripts/fii_flows.js','utf8');
const workflow=fs.readFileSync('.github/workflows/nse-pages.yml','utf8');
assert.ok(ui.includes("fetch('./data/fii-ownership.json'"),'Ownership archive must be a separate JSON resource');
assert.ok(ui.includes('async function loadOwnershipSnapshot()'),'Ownership loader must cache the fetched archive');
assert.ok(ui.includes('loadOwnershipSnapshot().catch(()=>null)'),'Ownership archive must load from the FII refresh path');
assert.ok(!ui.includes("document.getElementById('fiiOwnershipData')"),'No inline FII ownership blob may be parsed');
assert.ok(ui.includes("open.onclick=()=>{")&&ui.includes("d.showModal();loadDailyFlows();refresh();"),
  'Ownership archive loading must be triggered by opening the FII dialog');
assert.ok(workflow.includes('data/fii-ownership.json'),'Build must publish the external ownership JSON');
assert.ok(!workflow.includes('id="fiiOwnershipData"'),'Build must not inject ownership data into HTML');
console.log('FII ownership lazy-load checks passed');
