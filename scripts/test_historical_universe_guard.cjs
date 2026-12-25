'use strict';
const assert = require('node:assert/strict');
const G = require('./historical_universe_guard.cjs');

const isin = 'INE000A01011';
const spanOnlyIsin = 'INE000C01013';
const pit = {
  schema: 't1-pit-index-universe-v1', index: 'NIFTY_500',
  firstDate: '2025-12-31', latest: '2026-01-31',
  coverage: { months: 2 },
  snapshots: [
    { asOfDate: '2025-12-31', availableDate: '2026-01-05', members: [{ isin }, { isin: spanOnlyIsin }] },
    { asOfDate: '2026-01-31', availableDate: '2026-02-05', members: [{ isin: 'INE000B01012' }] },
  ],
};
const symbolHistory = {
  schema: 't1-nse-isin-symbol-history-v1', asOfDate: '2026-02-20',
  securities: [{
    isin, currentSymbol: 'NEW', listingDate: '2000-01-01', firstKnownChangeDate: '2010-01-01',
    events: [
      { effectiveDate: '2010-01-01', oldSymbol: 'OLD', newSymbol: 'MID' },
      { effectiveDate: '2015-01-01', oldSymbol: 'MID', newSymbol: 'NEW' },
    ],
  }],
};
const dailyArchive = {
  schema: 't1-nse-isin-universe-history-v1', firstDate: '2026-02-06', latest: '2026-02-06',
  base: [{ isin, symbol: 'NEW', series: 'EQ', name: 'Example Ltd' }], sessions: [],
};
const symbolSpans = {
  schema: 't1-nse-isin-symbol-spans-v1',
  asOfDate: '2026-02-20',
  coverage: { spans: 3, uniqueIsins: 3, firstDate: '2014-08-01', latestDate: '2026-02-20' },
  spans: [
    { isin, symbol: 'NEW', firstTraded: '2014-08-01', lastTraded: '2026-02-05', currentOrLastSymbol: 'NEW', eventType: 'listed' },
    { isin: 'INE000B01012', symbol: 'OLD', firstTraded: '2014-08-01', lastTraded: '2026-02-05', currentOrLastSymbol: 'OLD', eventType: 'listed' },
    { isin: spanOnlyIsin, symbol: 'SPANONLY', firstTraded: '2014-08-01', lastTraded: '2026-02-05', currentOrLastSymbol: 'SPANONLY', eventType: 'listed' },
  ],
};
const bar = ['2026-01-06', 100, 105, 99, 104, 10000];
const evidence = { corporateActionStatus: 'resolved', adjustmentStatus: 'verified' };

assert.equal(G.membershipAt(pit, isin, '2026-01-04').status, 'unavailable');
assert.equal(G.membershipAt(pit, isin, '2026-01-06').status, 'member');
assert.equal(G.membershipAt(pit, isin, '2026-04-15').status, 'stale');
assert.equal(G.membershipAt(pit, isin, '2026-01-06').snapshotAsOf, '2025-12-31');

let verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, symbolHistory, pitUniverse: pit, evidence });
assert.equal(verdict.eligible, true);
assert.equal(verdict.identity.isin, isin);
assert.equal(verdict.membership.status, 'member');

verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, dailyArchive, symbolHistory, pitUniverse: pit, evidence });
assert.equal(verdict.eligible, true, 'date before daily archive uses the dated symbol-history source');

verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, symbolSpans, pitUniverse: pit, evidence });
assert.equal(verdict.eligible, true, 'PIT ISIN span resolves symbols not present in the smaller event-chain archive');
assert.equal(verdict.identity.isin, isin);
assert.equal(verdict.identity.identitySource, 'pinned PIT ISIN symbol-span archive');
verdict = G.assess({ symbol: 'SPANONLY', date: '2026-01-06', bar, symbolSpans, pitUniverse: pit, evidence });
assert.equal(verdict.eligible, true, 'span-only identity must resolve without an event-chain record');
assert.equal(verdict.identity.isin, spanOnlyIsin);

verdict = G.assess({ symbol: 'OLD', date: '2026-02-06', bar: ['2026-02-06', 100, 105, 99, 104, 10000],
  dailyArchive, symbolHistory, pitUniverse: pit, evidence });
assert.equal(verdict.eligible, false, 'daily official archive takes precedence and must not fall back to an older alias');
assert.ok(verdict.reasons.includes('identity_unresolved'));

verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar: null, symbolHistory, pitUniverse: pit, evidence });
assert.ok(verdict.reasons.includes('price_missing_or_invalid'));
verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, symbolHistory, pitUniverse: pit,
  evidence: { corporateActionStatus: 'unresolved', adjustmentStatus: 'verified' } });
assert.ok(verdict.reasons.includes('corporate_action_unresolved'));
verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, symbolHistory, pitUniverse: pit,
  evidence: { corporateActionStatus: 'resolved', adjustmentStatus: 'unverified' } });
assert.ok(verdict.reasons.includes('adjustment_unverified'));
verdict = G.assess({ symbol: 'NEW', date: '2026-01-06', bar, symbolHistory, pitUniverse: pit,
  evidence, requireMembership: false });
assert.equal(verdict.eligible, true, 'holding-period evidence gate can omit membership re-checks');

const bars = { NEW: [bar] };
const audit = G.buildAudit({ dates: ['2026-01-06'], symbolsByDate: { '2026-01-06': ['NEW', 'UNKNOWN'] },
  barsBySymbol: bars, symbolHistory, symbolSpans, pitUniverse: pit,
  evidenceBySymbol: { NEW: evidence, UNKNOWN: evidence } });
assert.equal(audit.schema, 't1-historical-universe-audit-v1');
assert.equal(audit.coverage.candidates, 2);
assert.equal(audit.sources.symbolSpans.spans, 3);
assert.equal(audit.coverage.identityResolved, 1);
assert.equal(audit.coverage.membershipResolved, 1);
assert.equal(audit.coverage.priceResolved, 1);
assert.equal(audit.coverage.fullyEligible, 1);
assert.equal(audit.coverage.reasonCounts.identity_unresolved, 1);
assert.equal(G.selectAuditDates(pit, ['2026-01-06', '2026-02-06']).length, 2);
assert.equal(G.selectAuditDates(pit, ['2026-04-15'], { maxDates: 4 }).length, 0);
assert.throws(() => G.buildAudit({ dates: ['2026-02-30'], barsBySymbol: {} }), /valid/);
console.log('Historical universe consumer guard tests passed.');
