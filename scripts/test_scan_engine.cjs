const assert=require('node:assert/strict');const S=require('./scan_engine.js');const dates=Array.from({length:270},(_,i)=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10));function bars(){return dates.map((d,i)=>{const c=100+i*.25;return [d,c,c*1.01,c*.99,c,30000+i*10];});}const p=bars(),raw=bars(),stock={symbol:'TEST',rs:92,name:'Test Co',sector:'Industrials'};const row=S.evaluate('TEST',p,raw,stock,dates.at(-1));assert.ok(row);assert.equal(row.minervini.checks.rs,true);assert.equal(row.dataQuality.priceDate,dates.at(-1));assert.equal(row.ipo.eligible,false);assert.equal(row.listing.available,false);assert.match(row.canslim.status,/quarterly XBRL/);assert.equal(S.evaluate('TEST',p,raw,stock,'1900-01-01'),null);const result=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1)});assert.equal(result.schema,'t1-india-scan-v1');assert.equal(result.coverage.symbolsEvaluated,1);assert.equal(result.rows.length,1);assert.equal(result.screeners.minervini.length,1);assert.equal(result.screeners.minervini[0],'TEST');
const quarterRows=[
 ['2025-06-30',120,20,2,10,8],
 ['2024-06-30',100,10,1.5,9,9],
];
const withFund=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows,{filed:'2025-08-10',basis:'Consolidated',url:'https://www.nseindia.com/xbrl/test.xml'});
assert.equal(withFund.fundamentals.revenueYoy,20);
assert.equal(withFund.fundamentals.patYoy,100);
assert.equal(withFund.fundamentals.epsYoy,33.3);
assert.equal(withFund.canslim.fundamentalChecks.quarterlyEpsGrowth,true);
assert.equal(withFund.canslim.fundamentalChecks.ttmEpsGrowth,null,'Unavailable annual growth must remain null');
const eightQuarters=[
 ['2025-06-30',120,20,2,10,8],['2025-03-31',118,18,1.8,9,8],
 ['2024-12-31',115,17,1.7,9,8],['2024-09-30',112,16,1.6,9,8],
 ['2024-06-30',100,10,1,9,9],['2024-03-31',98,9,.9,9,9],
 ['2023-12-31',95,8,.8,9,9],['2023-09-30',90,7,.7,9,9],
];
const ownershipRows=[
 ['2025-06-30',50,12,5,33,null,null,null,'2025-08-10',null,'https://www.nseindia.com/xbrl/ownership.xml'],
 ['2025-03-31',50,10,5,35,null,null,null,'2025-05-10',null,'https://www.nseindia.com/xbrl/ownership-q1.xml'],
 ['2024-12-31',50,9,5,36,null,null,null,'2025-02-10',null,'https://www.nseindia.com/xbrl/ownership-q4.xml'],
];
const ownershipOnly=S.evaluate('TEST',p,raw,stock,dates.at(-1),[],{}, {},ownershipRows);
assert.equal(ownershipOnly.canslim.fundamentalAvailable,1);
assert.equal(ownershipOnly.canslim.fundamentalScore,null,'Sponsorship alone is not growth evidence');
assert.equal(withFund.canslim.fundamentalScore,20,'One confirmed pass earns 20 of 100');
assert.equal(S.compactRow(withFund).canslim.fundamentalMissingCount,3);
const staleQuarter=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows.slice(1),{filed:'2024-08-10'});
assert.equal(staleQuarter.fundamentals.latestQuarter,null);
const withDeepFund=S.evaluate('TEST',p,raw,stock,dates.at(-1),eightQuarters,{filed:'2025-08-10',basis:'Consolidated'}, {},ownershipRows);
assert.equal(withDeepFund.fundamentals.ttmEps,7.1);
assert.equal(withDeepFund.fundamentals.priorTtmEps,3.4);
assert.ok(withDeepFund.fundamentals.ttmEpsGrowth>100);
assert.equal(withDeepFund.canslim.fundamentalChecks.ttmEpsGrowth,true,'Eight filed quarters enable a four-quarter TTM EPS growth proxy');
assert.equal(withDeepFund.ownership.fiiDiiChangePp,2);
assert.equal(withDeepFund.canslim.fundamentalChecks.institutionalSponsorship,true);
const annualEpsRecord={year:2025,priorYear:2024,eps:14,priorEps:10,growthPct:40,basis:'consolidated',sourceUrl:'https://github.com/PhdSatyam/Phddata/blob/pinned/data/f/TEST.json'};
const withAnnualEps=S.evaluate('TEST',p,raw,stock,dates.at(-1),eightQuarters,{filed:'2025-08-10'}, {},ownershipRows,annualEpsRecord);
assert.equal(withAnnualEps.fundamentals.annualEpsGrowth,40);
assert.equal(withAnnualEps.fundamentals.annualEpsYear,2025);
assert.ok(withAnnualEps.fundamentals.annualEpsSourceUrl.includes('PhdSatyam/Phddata'));
assert.equal(withAnnualEps.canslim.fundamentalChecks.annualEpsGrowth,true);
assert.equal(withAnnualEps.canslim.fundamentalScore,80,'Only four of five tests passed');
const oldAnnual=S.evaluate('TEST',p,raw,stock,dates.at(-1),eightQuarters,{filed:'2025-08-10'}, {},ownershipRows,{...annualEpsRecord,year:2017,priorYear:2016});
assert.equal(oldAnnual.fundamentals.annualEpsGrowth,null);
assert.equal(oldAnnual.canslim.fundamentalChecks.annualEpsGrowth,null);
const futureAnnualEps=S.evaluate('TEST',p,raw,stock,dates.at(-1),eightQuarters,{filed:'2025-08-10'}, {},ownershipRows,{...annualEpsRecord,year:2026,priorYear:2025});
assert.equal(futureAnnualEps.fundamentals.annualEpsGrowth,null,'Annual EPS periods after the scan financial year must be excluded');

const futureOwnership=ownershipRows.map(r=>r.slice());futureOwnership[0][8]='2025-10-10';
const futureOwnershipRow=S.evaluate('TEST',p,raw,stock,dates.at(-1),eightQuarters,{filed:'2025-08-10'}, {},futureOwnership);
assert.equal(futureOwnershipRow.ownership.latestQuarter,'2025-03-31','Ownership filings after the scan date must be excluded');
const deepJoined=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1),fundamentalsBySymbol:{TEST:eightQuarters},fundamentalsMetaBySymbol:{TEST:{filed:'2025-08-10'}},ownershipBySymbol:{TEST:ownershipRows},annualEpsBySymbol:{TEST:annualEpsRecord}});
assert.equal(deepJoined.coverage.annualEpsGrowthCoverage,1);
assert.equal(deepJoined.coverage.ttmEpsGrowthCoverage,1);
assert.equal(deepJoined.coverage.institutionalSponsorshipCoverage,1);
const deepCompact=S.compactRow(deepJoined.rows[0]);
assert.equal(deepCompact.fundamentals.annualEpsGrowth,40);
assert.equal(deepCompact.fundamentals.ttmEpsGrowth,withDeepFund.fundamentals.ttmEpsGrowth);
assert.equal(deepCompact.ownership.fiiDiiChangePp,2);

const listingMeta={listingDate:'2025-01-01',series:'EQ',isin:'INE144J01027'};
const withListing=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows,{filed:'2025-08-10',basis:'Consolidated'},listingMeta);
assert.equal(withListing.listing.available,true);
assert.equal(withListing.listing.ageDays,269);
assert.equal(withListing.ipo.eligible,false,'NSE listing date is not treated as original IPO age');
const joined=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1),fundamentalsBySymbol:{TEST:quarterRows},fundamentalsMetaBySymbol:{TEST:{filed:'2025-08-10',basis:'Consolidated'}}});
assert.equal(joined.coverage.fundamentalCoverage,1);
assert.equal(joined.coverage.fundamentalYoYCoverage,1);
assert.equal(joined.rows[0].fundamentals.latestQuarter,'2025-06-30');
const futureFiled=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows,{filed:'2025-10-10'},listingMeta);
assert.equal(futureFiled.fundamentals.latestQuarter,null,'A filing after the scan date must not leak into historical scan rows');
const joinedWithListing=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1),fundamentalsBySymbol:{TEST:quarterRows},fundamentalsMetaBySymbol:{TEST:{filed:'2025-08-10',basis:'Consolidated'}},listingDateBySymbol:{TEST:listingMeta}});
assert.equal(joinedWithListing.coverage.listingDateCoverage,1);
const compact=S.compactRow(joinedWithListing.rows[0]);
assert.equal(compact.listing.listingDate,'2025-01-01');
assert.equal(compact.fundamentals.revenueYoy,20);
assert.equal(compact.minervini.pass,true);
assert.equal(compact.dataQuality.priceDate,dates.at(-1));
assert.equal(compact.fundamentals.sourceUrl,undefined,'Large per-row source URLs are not duplicated in the compact snapshot');
const compactFixture=Array.from({length:1853},(_,i)=>({...compact,symbol:'T'+String(i).padStart(5,'0')}));
assert.ok(Buffer.byteLength(JSON.stringify(compactFixture))<4_000_000,'1,853 compact scanner rows must fit the published 4 MB budget');
assert.deepEqual(joinedWithListing.screeners.recentNseListings,['TEST']);
assert.match(joinedWithListing.methodology.ipo,/original IPO age/);const bad=raw.map(x=>x.slice());bad[269][0]='2026-01-01';assert.equal(S.evaluate('TEST',p,bad,stock,dates.at(-1)),null);const missingVol=raw.map(x=>x.slice());missingVol[269][5]=null;assert.equal(S.evaluate('TEST',p,missingVol,stock,dates.at(-1)),null,'null volume must not be coerced to zero');
// Regression checks: OHLC integrity, VCP downtrend exclusion, duplicate quarter dedupe, peak 5D volume, metadata
const badHigh=p.map(x=>x.slice());badHigh[100][2]=badHigh[100][4]*0.5;assert.equal(S.evaluate('TEST',badHigh,raw,stock,dates.at(-1)),null,'high < close bar must be rejected');
const zeroLow=p.map(x=>x.slice());zeroLow[100][3]=0;assert.equal(S.evaluate('TEST',zeroLow,raw,stock,dates.at(-1)),null,'zero low bar must be rejected');
const downBars=dates.map((d,i)=>{const c=Math.max(10,300-i*0.9);const k=i>=260?0.005:i>=250?0.03:i>=240?0.08:0.02;return [d,c,c*(1+k),c*(1-k),c,30000];});
const downEval=S.evaluate('DOWN',downBars,downBars,{symbol:'DOWN',rs:82},dates.at(-1));
assert.ok(downEval&&!downEval.setups.signals.includes('VCP (range-contraction proxy)'),'downtrend stock must not trigger VCP proxy');
const dupQ=[['2025-06-30',null,null,null,null,null],['2025-06-30',120,20,2,10,8],['2024-06-30',100,10,1.5,9,9]];
const dupEval=S.evaluate('TEST',p,raw,stock,dates.at(-1),dupQ,{filed:'2025-08-10',basis:'Consolidated'},listingMeta);
assert.equal(dupEval.fundamentals.revenueYoy,20,'richer duplicate quarter row must win');
assert.equal(dupEval.fundamentals.basis,'Consolidated');
assert.equal(S.compactRow(dupEval).listing.series,'EQ');
assert.equal(S.compactRow(dupEval).fundamentals.filed,'2025-08-10');
const spikeVol=raw.map(x=>x.slice());spikeVol[266][5]=999999;
const spikeEval=S.evaluate('TEST',p,spikeVol,stock,dates.at(-1));
assert.ok(spikeEval.volumeBreakthrough&&spikeEval.volumeBreakthrough.peakVolumeMultiple>spikeEval.volumeBreakthrough.volumeMultiple*5,'peakVolumeMultiple must capture 5D spike');
// Verify precomputed A+ base/volume tuple roundtrip and distinct raw volume usage
const AP=require('./aplus_screener.js');
const packedAplus=S.compactRow(joinedWithListing.rows[0]).aplus;
assert.ok(Array.isArray(packedAplus)&&packedAplus[0]===2,'compactRow must carry packed v2 aplus tuple');
const unpackedAplus=AP.unpackPrecomputed(packedAplus);
assert.ok(unpackedAplus&&unpackedAplus.base&&unpackedAplus.volume,'unpacked aplus must contain base and volume');
const rawBoost=raw.map((r,i)=>i===raw.length-1?[r[0],r[1],r[2],r[3],r[4],r[5]*10]:r.slice());
const rawBoostEval=S.evaluate('TEST',p,rawBoost,stock,dates.at(-1));
assert.ok(rawBoostEval.aplus.volume.rvol20>joinedWithListing.rows[0].aplus.volume.rvol20*5,'precomputed A+ volume must reflect raw volume, not adjusted bars');
console.log('T1 India scan engine tests passed.');