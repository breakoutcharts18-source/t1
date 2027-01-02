import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { getContractMeta, validateEnvelope, adaptCandidateForT1 } from './ame_adapter.mjs';

const contract = JSON.parse(fs.readFileSync('T1-AME-INTEGRATION-CONTRACT.json', 'utf8'));

test('AME-03 contract fixtures all pass schema validation', () => {
  const meta = getContractMeta();
  assert.equal(meta.contractVersion, '1.0.0');
  assert.equal(meta.schemaCount, 12);
  for (const [k, v] of Object.entries(contract.stagingFixtures)) {
    if (k === 'warning') continue;
    const res = validateEnvelope(k, v);
    assert.equal(res.ok, true, `Fixture ${k} failed: ${res.errors?.join('; ')}`);
  }
});

test('AME-03 adapter is disabled by default and blocks uncertified/fixture/stale signals in production', () => {
  const fix = contract.stagingFixtures.candidateSignal;
  assert.equal(adaptCandidateForT1(fix).reason, 'AME_DISABLED');
  assert.equal(adaptCandidateForT1(fix, { enabled: true, mode: 'production' }).reason, 'FIXTURE_BLOCKED_IN_PRODUCTION');

  const uncert = { ...fix, isFixture: false, certificationStatus: 'EXPERIMENTAL_UNCERTIFICATED' };
  assert.equal(adaptCandidateForT1(uncert, { enabled: true, mode: 'production' }).reason, 'UNCERTIFIED_STATUS:EXPERIMENTAL_UNCERTIFICATED');

  const stale = { ...fix, isFixture: false, certificationStatus: 'INDEPENDENTLY_VALIDATED', dataFreshness: 'stale' };
  assert.equal(adaptCandidateForT1(stale, { enabled: true, mode: 'production' }).reason, 'FRESHNESS_BLOCKED:stale');

  const valid = { ...fix, isFixture: false, certificationStatus: 'INDEPENDENTLY_VALIDATED', dataFreshness: 'eod' };
  const ok = adaptCandidateForT1(valid, { enabled: true, mode: 'production' });
  assert.equal(ok.accepted, true);
  assert.equal(ok.record.isExperimental, false);

  // Staging accepts fixture explicitly tagged as experimental + fixture
  const stg = adaptCandidateForT1(fix, { enabled: true, mode: 'staging' });
  assert.equal(stg.accepted, true);
  assert.equal(stg.record.isFixture, true);
  assert.equal(stg.record.isExperimental, true);
});

test('AME-03 guardrails block reopened holdout, non-publicSafe executions, and non-monotonic EMA stops', () => {
  assert.equal(validateEnvelope('researchConfidenceAssessment', {
    ...contract.stagingFixtures.researchConfidenceAssessment, holdoutStatus: 'REOPENED',
  }).ok, false);
  assert.equal(validateEnvelope('paperExecutionEvent', {
    ...contract.stagingFixtures.paperExecutionEvent, publicSafe: false,
  }).ok, false);
  assert.equal(validateEnvelope('emaStopUpdate', {
    ...contract.stagingFixtures.emaStopUpdate, previousStop: 1050, newStop: 1030, monotonicRaiseOnly: true,
  }).ok, false);
});
