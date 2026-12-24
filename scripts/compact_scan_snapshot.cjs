'use strict';

// Public scan.json is a compact UI feed. Full calculations remain in SCAN.build()
// for validation and the summary screeners remain at payload level.
function compactScanRow(row) {
  if (!row || typeof row.symbol !== 'string') throw new TypeError('Scanner row requires a symbol');
  return {
    symbol: row.symbol,
    date: row.date,
    name: row.name || '',
    sector: row.sector || '',
    group: row.group || '',
    close: row.close,
    rs: row.rs,
    ret5: row.ret5,
    ret21: row.ret21,
    ret63: row.ret63,
    fromHigh: row.fromHigh,
    fromLow: row.fromLow,
    rvol50: row.rvol50,
    minervini: {
      pass: !!row.minervini?.pass,
      score: Number.isFinite(row.minervini?.score) ? row.minervini.score : null
    },
    canslim: {
      technicalScore: Number.isFinite(row.canslim?.technicalScore) ? row.canslim.technicalScore : null,
      fundamentalScore: Number.isFinite(row.canslim?.fundamentalScore) ? row.canslim.fundamentalScore : null,
      fundamentalAvailable: Number.isFinite(row.canslim?.fundamentalAvailable) ? row.canslim.fundamentalAvailable : 0
    },
    setups: {
      signals: Array.isArray(row.setups?.signals) ? row.setups.signals : [],
      qualityScore: Number.isFinite(row.setups?.qualityScore) ? row.setups.qualityScore : null
    },
    listing: {
      available: !!row.listing?.available,
      listingDate: row.listing?.listingDate || null,
      ageDays: Number.isFinite(row.listing?.ageDays) ? row.listing.ageDays : null,
      series: row.listing?.series || null,
      isin: row.listing?.isin || null
    },
    fundamentals: {
      latestQuarter: row.fundamentals?.latestQuarter || null,
      filed: row.fundamentals?.filed || null,
      basis: row.fundamentals?.basis || null,
      sourceUrl: row.fundamentals?.sourceUrl || null,
      revenueYoy: Number.isFinite(row.fundamentals?.revenueYoy) ? row.fundamentals.revenueYoy : null,
      patYoy: Number.isFinite(row.fundamentals?.patYoy) ? row.fundamentals.patYoy : null,
      epsYoy: Number.isFinite(row.fundamentals?.epsYoy) ? row.fundamentals.epsYoy : null
    }
  };
}

function compactScanPayload(payload) {
  if (!payload || !Array.isArray(payload.rows)) throw new TypeError('Scan payload requires rows');
  return { ...payload, rows: payload.rows.map(compactScanRow) };
}

module.exports = { compactScanRow, compactScanPayload };
