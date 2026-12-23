'use strict';
function norm(value) {
  return String(value || '').trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
}
function classifyCommonEquity(active, securityMaster) {
  if (securityMaster?.schema !== 't1-nse-security-master-v1' || !Array.isArray(securityMaster.securities)) {
    throw new TypeError('Validated NSE MII security master is required');
  }
  const bySymbol = new Map();
  for (const row of securityMaster.securities) {
    const symbol = norm(row.symbol);
    if (!symbol) continue;
    const old = bySymbol.get(symbol);
    if (!old || (row.series === 'EQ' && Number(row.instrumentType) === 0)) bySymbol.set(symbol, row);
  }
  const common = [], etfs = [], otherExcluded = [], unverified = [];
  for (const row of active || []) {
    const symbol = norm(row.symbol);
    const master = bySymbol.get(symbol);
    if (!master) {
      common.push(row);
      unverified.push(symbol);
      continue;
    }
    const series = String(master.series || '').toUpperCase();
    const instrumentType = Number(master.instrumentType);
    const isin = String(master.isin || '').toUpperCase();
    if (!['EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ'].includes(series) || instrumentType !== 0) {
      otherExcluded.push({ symbol, reason: 'not an EQ-series ordinary equity instrument', series, instrumentType, isin });
    } else if (isin.startsWith('INF')) {
      etfs.push({ symbol, isin, reason: 'NSE MII ISIN prefix INF (fund/ETF unit)' });
    } else if (series === 'BE' && /RIGHTS\\s+ENTITLEMENT/i.test(String(master.name || ''))) {
      otherExcluded.push({ symbol, reason: 'rights entitlement, not an ordinary share', series, instrumentType, isin });
    } else {
      common.push(row);
    }
  }
  return {
    common,
    etfs,
    otherExcluded,
    unverified,
    securityMasterAsOf: securityMaster.asOf,
    securityMasterSha256: securityMaster.source?.sha256 || null,
    securityMasterCount: securityMaster.count || securityMaster.securities.length,
  };
}
module.exports = { classifyCommonEquity };
