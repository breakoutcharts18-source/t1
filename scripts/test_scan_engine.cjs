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
assert.equal(withFund.canslim.fundamentalChecks.annualEpsGrowth,null,'Unavailable annual growth must remain null');
const listingMeta={listingDate:'2025-01-01',series:'EQ',isin:'INE144J01027'};
const withListing=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows,{filed:'2025-08-10',basis:'Consolidated'},listingMeta);
assert.equal(withListing.listing.available,true);
assert.equal(withListing.listing.ageDays,269);
assert.equal(withListing.ipo.eligible,false,'NSE listing date must not be misrepresented as original IPO date');
assert.equal(withListing.ipo.eligible,false,'NSE listing date is not treated as original IPO age');
const joined=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1),fundamentalsBySymbol:{TEST:quarterRows},fundamentalsMetaBySymbol:{TEST:{filed:'2026-11-10',basis:'Consolidated'}}});
assert.equal(joined.coverage.fundamentalCoverage,1);
assert.equal(joined.coverage.fundamentalYoYCoverage,1);
assert.equal(joined.rows[0].fundamentals.latestQuarter,'2025-06-30');
const futureFiled=S.evaluate('TEST',p,raw,stock,dates.at(-1),quarterRows,{filed:'2025-10-10'},listingMeta);
assert.equal(futureFiled.fundamentals.latestQuarter,null,'A filing after the scan date must not leak into historical scan rows');
const joinedWithListing=S.build({seriesBySymbol:{TEST:p},rawBySymbol:{TEST:raw},stocks:[stock],latest:dates.at(-1),fundamentalsBySymbol:{TEST:quarterRows},fundamentalsMetaBySymbol:{TEST:{filed:'2026-11-10',basis:'Consolidated'}},listingDateBySymbol:{TEST:listingMeta}});
assert.equal(joinedWithListing.coverage.listingDateCoverage,1);
assert.deepEqual(joinedWithListing.screeners.recentNseListings,['TEST']);
const compact=S.compactRows([withListing])[0];
assert.equal(compact.symbol,'TEST');
assert.equal(compact.minervini.pass,withListing.minervini.pass);
assert.equal(compact.setups.signals.join('|'),withListing.setups.signals.join('|'));
assert.equal(compact.listing.listingDate,'2025-01-01');
assert.equal(compact.fundamentals.revenueYoy,20);
assert.equal(Object.hasOwn(compact,'ipo'),false,'compact public rows must not duplicate listing data as an IPO date');
const stressRows=Array.from({length:1541},(_,i)=>({...withListing,symbol:'S'+String(i).padStart(4,'0')}));
const compactBytes=Buffer.byteLength(JSON.stringify(S.compactRows(stressRows)));
assert.ok(compactBytes<4_000_000,'1,541 compact scan rows must fit the production 4 MB JSON budget');

assert.match(joinedWithListing.methodology.ipo,/original IPO age/);const bad=raw.map(x=>x.slice());bad[269][0]='2026-01-01';assert.equal(S.evaluate('TEST',p,bad,stock,dates.at(-1)),null);const missingVol=raw.map(x=>x.slice());missingVol[269][5]=null;assert.equal(S.evaluate('TEST',p,missingVol,stock,dates.at(-1)),null,'null volume must not be coerced to zero');console.log('T1 India scan engine tests passed.');