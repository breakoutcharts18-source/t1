'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

function validateSecurityMasterFreshness(groups, breadth, scan, latest) {
  const master = groups?.assetUniverse;
  const ageDays = Math.round((Date.parse(latest + 'T00:00:00Z') -
    Date.parse(String(master?.securityMasterAsOf || '') + 'T00:00:00Z')) / 86400000);
  assert.ok(Number.isInteger(master?.securityMasterAgeDays) &&
    master.securityMasterAgeDays >= 0 && master.securityMasterAgeDays <= 7,
    'Security-master age must be a validated value between zero and seven days');
  assert.equal(master.securityMasterAgeDays, ageDays, 'Security-master age metadata does not reconcile');
  assert.equal(master.securityMasterStatus, ageDays === 0 ? 'current' : 'previous_session_fallback',
    'Security-master freshness status does not reconcile');
  assert.ok(ageDays >= 0 && ageDays <= 7, 'NSE security master must be current or a recent prior-session master');
  assert.equal(breadth?.source?.assetUniverse?.securityMasterAsOf, master.securityMasterAsOf,
    'Breadth must use the same dated security master as Groups');
  assert.equal(scan?.assetUniverse?.securityMasterAsOf, master.securityMasterAsOf,
    'Scanner must use the same dated security master as Groups');
  assert.equal(breadth?.source?.assetUniverse?.securityMasterAgeDays, ageDays,
    'Breadth security-master age mismatch');
  assert.equal(scan?.assetUniverse?.securityMasterAgeDays, ageDays,
    'Scanner security-master age mismatch');
  return { asOf: master.securityMasterAsOf, ageDays, status: master.securityMasterStatus };
}

function auditSnapshots({radar,groups,breadth,health,scan}) {
  const latest=radar?.latest;
  assert.ok(latest,'Radar latest session is required');
  assert.equal(groups?.latest,latest,'Groups and radar sessions must match');
  assert.equal(groups?.formulaRevision,'t1-groups-balanced-rs-r2','Unexpected Groups formula revision');
  assert.equal(groups?.coverage?.exactSessionHistoricalRs,true,'Historical RS must use exact exchange sessions');
  assert.equal(groups?.matrix?.asOfDate,latest,'Matrix date must match radar');
  assert.equal(groups?.matrix?.stockCount,groups?.matrix?.stocks?.length,'Matrix stock count mismatch');
  assert.equal(groups?.coverage?.matrixSymbols,groups?.matrix?.stockCount,'Groups Matrix coverage mismatch');
  assert.equal(groups?.coverage?.mappedSymbols,groups?.matrix?.mappedCount,'Groups mapped count mismatch');
  assert.ok(Number.isInteger(groups?.coverage?.companyMasterSymbols)&&groups.coverage.companyMasterSymbols>=2000,'Groups snapshot must include the validated company master');
  assert.ok(Number.isInteger(groups?.coverage?.companyMasterAdded)&&groups.coverage.companyMasterAdded>=0,'Company master merge count is missing');
  assert.ok(groups.coverage.companyMasterAdded<=groups.coverage.companyMasterSymbols,'Company master added count exceeds source universe');
  assert.ok(groups?.taxonomySources?.enrichment?.sha256,'Company master source hash must be preserved in Groups snapshot');
  const securityMasterFreshness = validateSecurityMasterFreshness(groups, breadth, scan, latest);
  assert.ok(groups?.assetUniverse?.securityMasterSha256,'NSE security master hash must be preserved');
  assert.equal(groups.assetUniverse.commonEquitySymbols,groups.matrix.stockCount,'Common-equity universe and Matrix count mismatch');
  assert.equal(groups.coverage.activeUniverse,groups.assetUniverse.commonEquitySymbols,'Groups active-universe count mismatch');
  assert.equal(groups.assetUniverse.excludedOtherInstrumentDetails?.length,groups.assetUniverse.excludedOtherInstruments,'Other-instrument exclusion list mismatch');
  assert.equal(groups.assetUniverse.radarActiveSymbols,groups.assetUniverse.commonEquitySymbols+groups.assetUniverse.excludedEtfSymbols+groups.assetUniverse.excludedOtherInstruments,'Asset-universe classification does not reconcile');
  assert.equal(groups.assetUniverse.excludedEtfDetails?.length,groups.assetUniverse.excludedEtfSymbols,'ETF exclusion list mismatch');
  const etfSymbols=new Set((groups.assetUniverse.excludedEtfDetails||[]).map(x=>x.symbol));
  assert.ok(!groups.matrix.stocks.some(x=>etfSymbols.has(x.symbol)),'ETF leaked into Groups Matrix');
  assert.ok(!scan.rows.some(x=>etfSymbols.has(x.symbol)),'ETF leaked into Scanner');
  assert.equal(breadth?.source?.assetUniverse?.securityMasterSha256,groups.assetUniverse.securityMasterSha256,'Breadth security-master hash mismatch');
  assert.equal(scan?.assetUniverse?.securityMasterSha256,groups.assetUniverse.securityMasterSha256,'Scanner security-master hash mismatch');
  assert.equal(scan?.assetUniverse?.commonEquitySymbols,groups.assetUniverse.commonEquitySymbols,'Scanner common-equity universe mismatch');
  assert.equal(breadth?.source?.assetUniverse?.excludedEtfSymbols,groups.assetUniverse.excludedEtfSymbols,'Breadth ETF exclusion count mismatch');
  assert.ok(groups?.historicalUniverse?.archiveLatestDate>=latest,'Universe archive must include at least the current EOD session and must not roll back newer verified sessions');
  assert.ok((groups?.historicalUniverse?.archivedSessionCount||0)>=1,'Point-in-time universe archive is empty');
  assert.equal(groups?.coverage?.archivedUniverseSessionsAvailable,groups?.historicalUniverse?.availableSessions,'Archived universe coverage diagnostics mismatch');
  assert.equal(breadth?.latest,latest,'Breadth and radar sessions must match');
  assert.ok(Array.isArray(breadth?.history)&&breadth.history.length>0,'Breadth history is empty');
  assert.equal(breadth.history.at(-1)?.date,latest,'Breadth history must end on radar session');
  assert.equal(breadth.source?.assetUniverse?.commonEquitySymbols,groups.assetUniverse.commonEquitySymbols,'Breadth common-equity universe mismatch');
  assert.ok(breadth.source?.historicalMembership?.sampledSessions>0,'Breadth historical membership diagnostics missing');
  assert.equal(health?.latest,latest,'Market Health and radar sessions must match');
  assert.equal(health?.revision,'t1-market-health-r1','Unexpected Market Health revision');
  assert.equal(scan?.latest,latest,'Scanner and radar sessions must match');
  assert.equal(scan?.schema,'t1-india-scan-v1','Unexpected Scanner schema');
  assert.equal(scan?.coverage?.symbolsEvaluated,scan?.rows?.length,'Scanner row coverage mismatch');

  const symbols=new Set(scan.rows.map(x=>x.symbol));
  assert.equal(symbols.size,scan.rows.length,'Scanner contains duplicate symbols');
  const equities = radar.equitySymbols && new Set(radar.equitySymbols);
  if (equities) assert.equal(equities.size, groups.assetUniverse.commonEquitySymbols, 'Radar common-equity count mismatch');
  const excluded = new Set((radar.metrics || []).filter(x => x.excluded).map(x => x.symbol));
  for(const row of scan.rows) {
    assert.ok(!excluded.has(row.symbol), 'Excluded Radar symbol in Scanner: ' + row.symbol);
    if (equities) assert.ok(equities.has(row.symbol), 'Scanner member missing from Radar equities: ' + row.symbol);
    assert.equal(row.date,latest,'Scanner row has stale date: '+row.symbol);
    assert.equal(row.dataQuality?.priceDate,latest,'Scanner adjusted-price date mismatch: '+row.symbol);
    assert.equal(row.dataQuality?.volumeDate,latest,'Scanner raw-volume date mismatch: '+row.symbol);
  }
  for(const [name,members] of Object.entries(scan.screeners||{})) {
    assert.ok(Array.isArray(members),'Scanner membership must be an array: '+name);
    assert.equal(new Set(members).size,members.length,'Duplicate scanner membership: '+name);
    for(const sym of members) assert.ok(symbols.has(sym),'Unknown scanner member '+sym+' in '+name);
  }

  const matrix=groups.matrix.stocks||[];
  const unclassified=matrix.filter(x=>x.group==='Unclassified Group').map(x=>x.symbol);
  const unknownSector=matrix.filter(x=>x.sector==='Unknown sector').map(x=>x.symbol);
  const unknownCap=matrix.filter(x=>x.capTier==='unknown').map(x=>x.symbol);
  const nullRs=matrix.filter(x=>!Number.isFinite(x.rs)).map(x=>x.symbol);
  const mapped=groups.matrix.mappedCount||0;
  const count=groups.matrix.stockCount||0;
  const mappedPct=count?Math.round(mapped/count*1000)/10:0;
  assert.ok(mapped<=count,'Mapped symbols exceed Matrix universe');
  assert.equal(groups.matrix.missing?.group,unclassified.length,'Unclassified group diagnostics mismatch');
  assert.equal(groups.matrix.missing?.sector,unknownSector.length,'Unknown sector diagnostics mismatch');
  assert.equal(groups.matrix.missing?.cap,unknownCap.length,'Unknown cap diagnostics mismatch');
  assert.equal(groups.matrix.missing?.rs,nullRs.length,'Missing RS diagnostics mismatch');
  assert.equal(groups.matrix.classificationGaps?.unclassifiedGroup?.length,unclassified.length,'Unclassified symbol list mismatch');
  assert.equal(groups.matrix.classificationGaps?.unknownSector?.length,unknownSector.length,'Unknown-sector symbol list mismatch');
  assert.equal(groups.matrix.classificationGaps?.unknownCapTier?.length,unknownCap.length,'Unknown-cap symbol list mismatch');

  const available=(health.components||[]).filter(x=>Number.isFinite(x.value));
  const weight=available.reduce((n,x)=>n+x.weight,0);
  assert.ok(Math.abs(weight-(health.coverage?.availableWeight||0))<0.011,'Market Health available-weight mismatch');
  const expected=weight>=0.60?Math.round(available.reduce((n,x)=>n+x.value*x.weight,0)/weight):null;
  assert.equal(health.healthScore,expected,'Market Health score does not reconcile to components');
  assert.equal(health.sources?.breadthLatest,latest,'Market Health breadth source date mismatch');
  assert.equal(health.sources?.groupsLatest,latest,'Market Health Groups source date mismatch');

  return {
    latest,
    scanner:{symbols:scan.rows.length,minervini:scan.screeners?.minervini?.length||0,canslimProxy:scan.screeners?.canslim?.length||0,volume:scan.screeners?.volume?.length||0,setups:scan.screeners?.setups?.length||0},
    assetUniverse:{radarActive:groups.assetUniverse.radarActiveSymbols,commonEquity:groups.assetUniverse.commonEquitySymbols,etfFundUnitsExcluded:groups.assetUniverse.excludedEtfSymbols,otherInstrumentsExcluded:groups.assetUniverse.excludedOtherInstruments,unverifiedSecurityMaster:groups.assetUniverse.unverifiedSecurityMasterSymbols?.length||0,securityMasterAsOf:groups.assetUniverse.securityMasterAsOf,securityMasterAgeDays:securityMasterFreshness.ageDays,securityMasterStatus:securityMasterFreshness.status},
    groups:{groups:groups.groups?.length||0,sectors:groups.sectors?.length||0,rrgGroups:groups.rrgGroups?.length||0,rrgSectors:groups.rrgSectors?.length||0,matrixSymbols:count,mappedSymbols:mapped,mappedPct,companyMasterSymbols:groups.coverage.companyMasterSymbols,companyMasterAdded:groups.coverage.companyMasterAdded,mergedTaxonomySymbols:groups.coverage.mergedTaxonomySymbols,archivedUniverseSessions:groups.coverage.archivedUniverseSessionsAvailable,historicalSampleSessions:groups.coverage.historicalSampleSessions,archivedUniverseCoveragePct:groups.coverage.archivedUniverseCoveragePct,unclassifiedGroup:unclassified.length,unknownSector:unknownSector.length,unknownCap:unknownCap.length,missingRs:nullRs.length,unclassifiedSymbols:(groups.matrix.classificationGaps?.unclassifiedGroup||[]).map(x=>({symbol:x.symbol,name:x.name,source:x.source,confidence:x.confidence})),unknownSectorSymbols:(groups.matrix.classificationGaps?.unknownSector||[]).map(x=>({symbol:x.symbol,name:x.name,source:x.source,confidence:x.confidence}))},
    breadth:{sessions:breadth.history.length,universe:breadth.coverage?.universeCount,liquid:breadth.coverage?.liquidCount},
    health:{score:health.healthScore,posture:health.exposurePosture,availableWeight:health.coverage?.availableWeight,components:health.components?.map(x=>({key:x.key,value:x.value,weight:x.weight}))},
  };
}
function validateQuarterlyCoverage(scan) {
  // Count actual dated joins, independently of the provider's success status.
  const count = scan.rows.filter(r => r.fundamentals?.latestQuarter).length;
  assert.equal(count, scan.coverage.fundamentalCoverage, 'Quarterly coverage does not match scan rows');
  assert.ok(scan.rows.length && count >= 0.9 * scan.rows.length,
    `Quarterly coverage ${count}/${scan.rows.length} below 90%. Check XBRL downloads before publishing.`);
}
module.exports={auditSnapshots, validateQuarterlyCoverage};
if(require.main===module){
  const dir=process.argv[2]||'_site/eod';
  const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json'),'utf8'));
  const scan = read('scan');
  const report=auditSnapshots({radar:read('radar'),groups:read('groups'),breadth:read('breadth'),health:read('market-health'),scan});
  // A failed build leaves the last successful Pages deployment intact.
  validateQuarterlyCoverage(scan);
  console.log('T1 suite snapshot integrity audit passed');
  console.log(JSON.stringify(report,null,2));
}
