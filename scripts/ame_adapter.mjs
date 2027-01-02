/**
 * T1 Engineering V5 — AME-03 Integration Adapter (Disabled by Default)
 *
 * Strictly validates future AME-03 research outputs against T1-AME-INTEGRATION-CONTRACT.json.
 * Production guardrails:
 *   - Disabled unless explicit `enabled: true` (default `AME_ENABLED=false`).
 *   - Refuses `isFixture: true`, `EXPERIMENTAL_UNCERTIFICATED`, `REJECTED`, or `RETIRED`
 *     signals when `mode === 'production'`.
 *   - Refuses reopening or tuning against the consumed 2024-2026 holdout.
 *   - Zero strategy rules or thresholds implemented here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.resolve(__dirname, '..', 'T1-AME-INTEGRATION-CONTRACT.json');

const CONTRACT = JSON.parse(fs.readFileSync(CONTRACT_PATH, 'utf8'));
const FRESHNESS_SET = new Set(CONTRACT.enums.DataFreshness);
const CERT_SET = new Set(CONTRACT.enums.CertificationStatus);
const CONF_SET = new Set(CONTRACT.enums.ResearchConfidence);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getContractMeta() {
  return {
    contractName: CONTRACT.contractName,
    contractVersion: CONTRACT.contractVersion,
    schemaCount: Object.keys(CONTRACT.schemas).length,
    schemas: Object.keys(CONTRACT.schemas),
  };
}

export function validateEnvelope(schemaName, payload) {
  const schema = CONTRACT.schemas[schemaName];
  if (!schema) return { ok: false, errors: [`Unknown AME schema: ${schemaName}`] };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Payload must be a JSON object'] };
  }
  const errors = [];
  for (const field of schema.required || []) {
    if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
      errors.push(`Missing required field: ${field}`);
    }
  }
  if ('dataFreshness' in payload && !FRESHNESS_SET.has(payload.dataFreshness)) {
    errors.push(`Invalid dataFreshness: ${payload.dataFreshness}`);
  }
  if ('freshness' in payload && !FRESHNESS_SET.has(payload.freshness)) {
    errors.push(`Invalid freshness: ${payload.freshness}`);
  }
  if ('certificationStatus' in payload && !CERT_SET.has(payload.certificationStatus)) {
    errors.push(`Invalid certificationStatus: ${payload.certificationStatus}`);
  }
  if ('researchConfidence' in payload && !CONF_SET.has(payload.researchConfidence)) {
    errors.push(`Invalid researchConfidence: ${payload.researchConfidence}`);
  }
  if ('sessionDate' in payload && !DATE_RE.test(String(payload.sessionDate))) {
    errors.push(`Invalid sessionDate: ${payload.sessionDate}`);
  }
  if (payload.holdoutStatus === 'REOPENED') {
    errors.push('Consumed 2024-2026 holdout may never be reopened');
  }
  if (schemaName === 'paperExecutionEvent' && payload.publicSafe !== true) {
    errors.push('paperExecutionEvent must set publicSafe=true before T1/Telegram ingestion');
  }
  if (schemaName === 'emaStopUpdate' && payload.monotonicRaiseOnly === true && payload.newStop < payload.previousStop) {
    errors.push('emaStopUpdate violated monotonicRaiseOnly constraint');
  }
  return { ok: errors.length === 0, errors };
}

export function adaptCandidateForT1(candidate, opts = {}) {
  const enabled = opts.enabled === true || process.env.AME_ENABLED === 'true';
  const mode = opts.mode || 'production';
  if (!enabled) {
    return { accepted: false, reason: 'AME_DISABLED', record: null };
  }
  const check = validateEnvelope('candidateSignal', candidate);
  if (!check.ok) {
    return { accepted: false, reason: 'SCHEMA_INVALID', errors: check.errors, record: null };
  }
  if (mode === 'production') {
    if (candidate.isFixture === true) {
      return { accepted: false, reason: 'FIXTURE_BLOCKED_IN_PRODUCTION', record: null };
    }
    if (candidate.certificationStatus !== 'INDEPENDENTLY_VALIDATED') {
      return { accepted: false, reason: `UNCERTIFIED_STATUS:${candidate.certificationStatus}`, record: null };
    }
    if (candidate.dataFreshness === 'stale' || candidate.dataFreshness === 'unavailable') {
      return { accepted: false, reason: `FRESHNESS_BLOCKED:${candidate.dataFreshness}`, record: null };
    }
  }
  return {
    accepted: true,
    reason: 'OK',
    record: {
      source: 'AME-03',
      contractVersion: CONTRACT.contractVersion,
      symbol: candidate.symbol,
      sessionDate: candidate.sessionDate,
      setup: candidate.strategyId,
      stage: candidate.lifecycle,
      pivot: candidate.pivotPrice,
      stop: candidate.structuralStop,
      target: candidate.targetPrice ?? null,
      freshness: candidate.dataFreshness,
      certificationStatus: candidate.certificationStatus,
      isExperimental: candidate.certificationStatus !== 'INDEPENDENTLY_VALIDATED',
      isFixture: candidate.isFixture === true,
    },
  };
}

function gateCommon(schemaName, payload, opts = {}) {
  const enabled = opts.enabled === true || process.env.AME_ENABLED === 'true';
  const mode = opts.mode || 'production';
  if (!enabled) return { ok: false, reason: 'AME_DISABLED' };
  const check = validateEnvelope(schemaName, payload);
  if (!check.ok) return { ok: false, reason: 'SCHEMA_INVALID', errors: check.errors };
  if (mode === 'production') {
    if (payload.isFixture === true) return { ok: false, reason: 'FIXTURE_BLOCKED_IN_PRODUCTION' };
    if ('certificationStatus' in payload && payload.certificationStatus !== 'INDEPENDENTLY_VALIDATED') {
      return { ok: false, reason: `UNCERTIFIED_STATUS:${payload.certificationStatus}` };
    }
    if (payload.dataFreshness === 'stale' || payload.dataFreshness === 'unavailable') {
      return { ok: false, reason: `FRESHNESS_BLOCKED:${payload.dataFreshness}` };
    }
  }
  return { ok: true };
}

export function adaptRankingForT1(ranking, opts = {}) {
  const g = gateCommon('compositeRanking', ranking, opts);
  if (!g.ok) return { accepted: false, reason: g.reason, errors: g.errors, record: null };
  return {
    accepted: true,
    reason: 'OK',
    record: {
      source: 'AME-03',
      symbol: ranking.symbol,
      asOfSession: ranking.asOfSession,
      rank: ranking.rank,
      compositeScore: ranking.compositeScore,
      certificationStatus: ranking.certificationStatus,
      isFixture: ranking.isFixture === true,
    },
  };
}

export function adaptRiskStateForT1(risk, opts = {}) {
  const g = gateCommon('portfolioRiskState', risk, opts);
  if (!g.ok) return { accepted: false, reason: g.reason, errors: g.errors, record: null };
  return {
    accepted: true,
    reason: 'OK',
    record: {
      source: 'AME-03',
      asOfSession: risk.asOfSession,
      regimeLabel: risk.regimeLabel,
      exposureMode: risk.exposureMode,
      slotsFree: Math.max(0, Number(risk.maxSlots || 0) - Number(risk.openSlotCount || 0)),
      newEntriesAllowed: Boolean(risk.newEntriesAllowed),
      dataFreshness: risk.dataFreshness,
      isFixture: risk.isFixture === true,
    },
  };
}

export function adaptPaperEventForT1(ev, opts = {}) {
  const g = gateCommon('paperExecutionEvent', ev, opts);
  if (!g.ok) return { accepted: false, reason: g.reason, errors: g.errors, record: null };
  // Enforce public-safe projection: never pass qty, capital, balance, or private P&L.
  return {
    accepted: true,
    reason: 'OK',
    record: {
      source: 'AME-03',
      eventId: ev.eventId,
      symbol: ev.symbol,
      side: ev.side,
      sessionDate: ev.sessionDate,
      executionPrice: ev.executionPrice,
      stopAtEntry: ev.stopAtEntry ?? null,
      targetAtEntry: ev.targetAtEntry ?? null,
      publicSafe: true,
      certificationStatus: ev.certificationStatus,
      isFixture: ev.isFixture === true,
    },
  };
}

export function adaptStopUpdateForT1(upd, opts = {}) {
  const g = gateCommon('emaStopUpdate', upd, opts);
  if (!g.ok) return { accepted: false, reason: g.reason, errors: g.errors, record: null };
  return {
    accepted: true,
    reason: 'OK',
    record: {
      source: 'AME-03',
      eventId: upd.eventId,
      symbol: upd.symbol,
      sessionDate: upd.sessionDate,
      previousStop: upd.previousStop,
      newStop: upd.newStop,
      monotonicRaiseOnly: upd.monotonicRaiseOnly === true,
      isFixture: upd.isFixture === true,
    },
  };
}
