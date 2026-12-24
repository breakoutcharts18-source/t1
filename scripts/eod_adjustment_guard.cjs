'use strict';

const SYMBOL_RE = /^[A-Z0-9&_.-]{1,40}$/;

function buildAdjustmentGuard(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Canonical EOD input is required');
  const provenance = input.adjustment_provenance;
  if (!provenance || provenance.source !== 'EkDost NSE GitHub mirror' ||
      !/^[0-9a-f]{40}$/.test(String(provenance.source_commit || '')) ||
      !provenance.source_coverage || provenance.source_coverage.complete !== false ||
      !Array.isArray(provenance.source_coverage.scope) ||
      !Array.isArray(provenance.source_coverage.excluded_types) ||
      !Array.isArray(provenance.unresolved_events)) {
    throw new Error('Pinned published GitHub corporate-action provenance and explicit coverage limits are required');
  }
  const received = provenance.events_received;
  const unique = provenance.events_unique;
  const applied = provenance.events_applied;
  const unresolved = provenance.unresolved_events;
  if (!Number.isInteger(received) || received < 0 ||
      !Number.isInteger(unique) || unique < 0 || unique > received ||
      !Number.isInteger(applied) || applied < 0 || applied > unique ||
      provenance.events_unresolved !== unresolved.length) {
    throw new Error('Corporate-action event counters are inconsistent');
  }
  const complete = unresolved.length === 0;
  if (input.adjustment_complete !== complete) {
    throw new Error('Corporate-action completeness flag does not match unresolved events');
  }

  const status = input.adjustment_status;
  const consistent =
    (status === 'complete' && input.adjusted === true && applied > 0 && complete) ||
    (status === 'partial' && input.adjusted === true && applied > 0 && !complete) ||
    (status === 'raw_unadjusted' && input.adjusted === false && applied === 0 && !complete) ||
    (status === 'no_applicable_actions' && input.adjusted === false && applied === 0 && complete);
  if (!consistent) throw new Error('Corporate-action status does not match applied/unresolved event counts');

  const excluded = new Set();
  for (const event of unresolved) {
    const symbol = typeof event?.symbol === 'string' ? event.symbol.trim().toUpperCase() : '';
    if (!symbol || !SYMBOL_RE.test(symbol)) {
      throw new Error('Unresolved corporate action has no valid symbol; refusing untraceable adjusted analytics');
    }
    excluded.add(symbol);
  }
  return {
    status,
    complete,
    received,
    unique,
    applied,
    unresolvedCount: unresolved.length,
    unresolvedSymbols: [...excluded].sort(),
    source: provenance.source,
    sourceCommit: provenance.source_commit,
    sourceCoverage: provenance.source_coverage,
  };
}

module.exports = { buildAdjustmentGuard };
