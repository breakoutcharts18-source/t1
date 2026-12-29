'use strict';

const Symbols = require('./nse_symbol_history.cjs');
const Daily = require('./nse_isin_universe_history.cjs');
const SpanSymbols = require('./nse_symbol_spans.cjs');

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function dayNumber(value) { return Date.parse(value + 'T00:00:00Z') / 86400000; }
function ageDays(from, to) { return dayNumber(to) - dayNumber(from); }

function membershipAt(pit, isin, date, maxAgeDays = 62) {
  if (pit?.schema !== 't1-pit-index-universe-v1' || pit.index !== 'NIFTY_500' ||
      !Array.isArray(pit.snapshots) || !validDate(date) ||
      !/^[A-Z]{2}[A-Z0-9]{10}$/.test(String(isin || '').toUpperCase())) {
    return { status: 'unavailable', reason: 'PIT Nifty 500 membership source or key is invalid' };
  }
  const available = pit.snapshots.filter(s => validDate(s?.asOfDate) &&
    validDate(s?.availableDate) && s.asOfDate <= date && s.availableDate <= date)
    .sort((a, b) => b.availableDate.localeCompare(a.availableDate) || b.asOfDate.localeCompare(a.asOfDate));
  const snapshot = available[0];
  if (!snapshot) return { status: 'unavailable', reason: 'No membership snapshot was available by the requested date' };
  const age = ageDays(snapshot.availableDate, date);
  if (age < 0 || age > maxAgeDays) {
    return { status: 'stale', reason: 'Latest available PIT membership snapshot is outside the permitted age',
      snapshotAsOf: snapshot.asOfDate, availableDate: snapshot.availableDate, ageDays: age };
  }
  const member = (snapshot.members || []).some(row => String(row?.isin || '').toUpperCase() === String(isin).toUpperCase());
  return { status: member ? 'member' : 'not_member', snapshotAsOf: snapshot.asOfDate,
    availableDate: snapshot.availableDate, ageDays: age };
}

function validPriceBar(bar, date) {
  return Array.isArray(bar) && bar[0] === date &&
    [1, 2, 3, 4].every(k => Number.isFinite(bar[k]) && bar[k] > 0) &&
    Number.isFinite(bar[5]) && bar[5] >= 0 &&
    bar[3] <= Math.min(bar[1], bar[4]) && bar[2] >= Math.max(bar[1], bar[4]);
}

function resolveIdentityAt({ symbol, date, dailyArchive, symbolHistory, symbolSpans }) {
  if (dailyArchive?.schema === 't1-nse-isin-universe-history-v1' &&
      date >= dailyArchive.firstDate && date <= dailyArchive.latest) {
    return Symbols.resolveSymbolIdentityAt(dailyArchive, symbolHistory, symbol, date);
  }
  if (dailyArchive?.schema === 't1-nse-isin-universe-history-v1' && date > dailyArchive.latest) return null;
  return SpanSymbols.resolveSymbolAt(symbolSpans, symbol, date) ||
    Symbols.resolveSymbolIdentityAt(dailyArchive, symbolHistory, symbol, date);
}

function assess({ symbol, date, bar, dailyArchive, symbolHistory, symbolSpans, pitUniverse,
  evidence = {}, maxMembershipAgeDays = 62, requireMembership = true }) {
  const reasons = [];
  if (!validDate(date)) return { eligible: false, reasons: ['invalid_date'], identity: null, membership: null };
  const identity = resolveIdentityAt({ symbol, date, dailyArchive, symbolHistory, symbolSpans });
  if (!identity?.isin) reasons.push('identity_unresolved');
  let membership = null;
  if (requireMembership) {
    membership = identity?.isin ? membershipAt(pitUniverse, identity.isin, date, maxMembershipAgeDays) :
      { status: 'unavailable', reason: 'ISIN identity is unresolved' };
    if (membership.status === 'stale' || membership.status === 'unavailable') reasons.push('membership_unavailable');
    else if (membership.status !== 'member') reasons.push('not_nifty500_member');
  }
  if (!validPriceBar(bar, date)) reasons.push('price_missing_or_invalid');
  if (evidence.corporateActionStatus !== 'resolved') reasons.push('corporate_action_unresolved');
  if (evidence.adjustmentStatus !== 'verified') reasons.push('adjustment_unverified');
  return { eligible: reasons.length === 0, reasons, identity: identity || null, membership };
}

function selectAuditDates(pitUniverse, sessions, { maxDates = 12, maxMembershipAgeDays = 62 } = {}) {
  if (pitUniverse?.schema !== 't1-pit-index-universe-v1' || !Array.isArray(pitUniverse.snapshots)) return [];
  const ordered = [...new Set((sessions || []).filter(validDate))].sort();
  const candidates = [];
  for (const snapshot of pitUniverse.snapshots) {
    if (!validDate(snapshot?.availableDate)) continue;
    const session = ordered.find(d => d >= snapshot.availableDate && ageDays(snapshot.availableDate, d) <= 5);
    if (!session || ageDays(snapshot.availableDate, session) > maxMembershipAgeDays) continue;
    candidates.push({ date: session, snapshotAsOf: snapshot.asOfDate, availableDate: snapshot.availableDate });
  }
  const unique = new Map();
  for (const row of candidates) unique.set(row.date, row);
  return [...unique.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-maxDates);
}

function buildAudit({ dates, symbolsByDate, barsBySymbol, dailyArchive, symbolHistory, symbolSpans, pitUniverse,
  evidenceBySymbol = {}, maxMembershipAgeDays = 62 }) {
  if (!Array.isArray(dates) || !barsBySymbol || typeof barsBySymbol !== 'object') {
    throw new TypeError('Dated sessions and price histories are required');
  }
  const ordered = [...new Set(dates)].sort();
  if (ordered.length !== dates.length || ordered.some(d => !validDate(d))) {
    throw new Error('Audit dates must be valid, unique and ascending');
  }
  const barMaps = new Map();
  for (const [symbol, bars] of Object.entries(barsBySymbol)) {
    barMaps.set(symbol, new Map((Array.isArray(bars) ? bars : []).map(bar => [bar?.[0], bar])));
  }
  const sessions = [];
  const totalReasons = {};
  let candidates = 0, eligible = 0, identityResolved = 0, membershipResolved = 0, priceResolved = 0;
  for (const date of ordered) {
    const symbols = [...new Set(symbolsByDate?.[date] || [])].sort();
    const reasonCounts = {};
    let sessionEligible = 0, sessionIdentity = 0, sessionMembership = 0, sessionPrice = 0;
    for (const symbol of symbols) {
      candidates++;
      const verdict = assess({
        symbol, date, bar: barMaps.get(symbol)?.get(date), dailyArchive, symbolHistory, symbolSpans, pitUniverse,
        evidence: evidenceBySymbol[symbol] || {}, maxMembershipAgeDays,
      });
      if (verdict.identity) { identityResolved++; sessionIdentity++; }
      if (verdict.membership?.status === 'member') { membershipResolved++; sessionMembership++; }
      if (validPriceBar(barMaps.get(symbol)?.get(date), date)) { priceResolved++; sessionPrice++; }
      if (verdict.eligible) { eligible++; sessionEligible++; }
      for (const reason of verdict.reasons) {
        reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
        totalReasons[reason] = (totalReasons[reason] || 0) + 1;
      }
    }
    sessions.push({ date, candidates: symbols.length, identityResolved: sessionIdentity,
      membershipResolved: sessionMembership, priceResolved: sessionPrice, eligible: sessionEligible,
      rejected: symbols.length - sessionEligible, reasonCounts });
  }
  return {
    schema: 't1-historical-universe-audit-v1',
    generatedAt: new Date().toISOString(),
    scope: 'Nifty 500 point-in-time eligibility sample; not the all-NSE universe',
    policy: {
      identity: 'ISIN resolved at the requested date; daily official NSE MII archive takes precedence, then pinned observed ISIN ticker spans, then validated event-chain history.',
      membership: 'Latest Nifty 500 snapshot whose pit_available_date is not later than the requested date; maximum age 62 days.',
      price: 'Exact-date OHLCV bar required; no forward-fill or nearest-date substitution.',
      corporateActions: 'Explicit resolved evidence required.',
      adjustment: 'Explicit verified adjustment evidence required.',
      failureMode: 'Fail closed. Missing or stale evidence excludes the candidate.',
    },
    sources: {
      dailyNseArchive: dailyArchive ? { firstDate: dailyArchive.firstDate, latest: dailyArchive.latest,
        schema: dailyArchive.schema } : null,
      symbolHistory: symbolHistory ? { asOfDate: symbolHistory.asOfDate,
        securities: symbolHistory.coverage?.securities ?? null, schema: symbolHistory.schema } : null,
      symbolSpans: symbolSpans ? { asOfDate: symbolSpans.asOfDate,
        spans: symbolSpans.coverage?.spans ?? null, uniqueIsins: symbolSpans.coverage?.uniqueIsins ?? null,
        firstDate: symbolSpans.coverage?.firstDate ?? null, latestDate: symbolSpans.coverage?.latestDate ?? null,
        schema: symbolSpans.schema, revision: symbolSpans.source?.revision ?? null,
        repository: symbolSpans.source?.repository ?? null, license: symbolSpans.source?.license ?? null } : null,
      pitNifty500: pitUniverse ? { firstDate: pitUniverse.firstDate, latest: pitUniverse.latest,
        months: pitUniverse.coverage?.months ?? null, schema: pitUniverse.schema } : null,
    },
    coverage: {
      sessions: sessions.length, candidates, identityResolved, membershipResolved, priceResolved,
      fullyEligible: eligible, rejected: candidates - eligible,
      eligiblePct: candidates ? Math.round(eligible / candidates * 10000) / 100 : null,
      reasonCounts: totalReasons,
    },
    sessions,
    consumerStatus: {
      scanner: 'current-session scan only; no historical survivorship claim',
      groupsRrgMatrix: 'legacy historical fallback remains explicitly non-PIT',
      breadth: 'legacy historical fallback remains explicitly non-PIT',
      performance: 'legacy aggregate remains non-survivorship-safe; strict gate is available for opt-in consumers',
    },
    limitations: [
      'The Nifty 500 feed is monthly and reconstructed by a third party; it is not an exchange-certified daily all-equity archive.',
      'PIT symbol spans cover only observed securities in the source tracked index universes from 2014-08-01; unkeyed aliases and all other identities remain unresolved.',
      'The official daily NSE MII archive starts at its first retained snapshot and cannot reconstruct earlier dates.',
      'This audit does not infer delisting outcomes, missing terminal prices, or corporate-action adjustment factors.',
    ],
  };
}

module.exports = { validDate, membershipAt, validPriceBar, assess, selectAuditDates, buildAudit };
