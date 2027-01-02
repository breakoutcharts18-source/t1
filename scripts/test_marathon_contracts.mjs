import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { summarizeLatencySamples, LATENCY_STAGES } from './latency_tracker.mjs';
import {
  SIGNAL_SCHEMA,
  createSignalEvent,
  validateSignalEvent,
  fromIntradayAlert,
  fromPaperEvent,
  SCREENER_ALERT_CAPABILITY_MATRIX,
} from './signal_event_contract.mjs';

test('V5.7 latency tracker computes p50/p90/p95 honestly and flags clock skew', () => {
  const base = Date.parse('2027-01-04T04:00:00Z');
  const samples = Array.from({ length: 25 }, (_, i) => ({
    providerObservedAt: base,
    providerAvailableAt: base + 15000 + i * 500,
    ingestedAt: base + 40000 + i * 500,
    schedulerTriggeredAt: base + 100000,
    workflowCreatedAt: base + 101000,
    runnerStartedAt: base + 105000 + i * 200,
    screeningStartedAt: base + 112000 + i * 200,
    signalDetectedAt: base + 116000 + i * 200,
    chartGeneratedAt: base + 118000 + i * 200,
    telegramRequestedAt: base + 118200 + i * 200,
    telegramAckedAt: base + 118900 + i * 200,
    websitePublishedAt: null, // deliberately missing!
  }));
  // Inject 1 negative clock-skew outlier
  samples.push({ providerObservedAt: base + 50000, ingestedAt: base + 10000 });

  const s = summarizeLatencySamples(samples, { mode: 'replay' });
  assert.equal(s.schema, 't1-latency-telemetry-v1');
  assert.equal(s.totalSamples, 26);
  assert.equal(s.missingByStage.websitePublishedAt, 26);
  assert.equal(s.clockSkewCount, 1);
  assert.equal(s.segments.endToEndAlertMs.sampleSize, 25);
  assert.ok(s.segments.endToEndAlertMs.p50Ms > 100000);
  assert.ok(s.segments.endToEndAlertMs.p95Ms !== null); // n=25 >= 20
  assert.equal(s.segments.endToEndAlertMs.p99Ms, null); // n=25 < 100 => honestly null!
  assert.equal(LATENCY_STAGES.length, 12);
});

test('V5.7.1 adaptive cash universe config stays disabled by default pending approval', () => {
  const cfg = JSON.parse(fs.readFileSync('configs/intraday_cash_universe.json', 'utf8'));
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.preserveExistingFoUniverse, true);
  assert.equal(cfg.excludeCorporateActionHolds, true);
  assert.equal(cfg.verifiedBaseline2027_01_04.nonFoCashEqWithValidLevels, 1525);
  assert.equal(cfg.adaptiveTiers.find(t => t.tier === 'tier3_full_eligible_cash').fitsCloudflare50Subrequests, false);
});

test('V5.8 unified signal contract validates all 9 screeners, suppresses replay/stale, and never fabricates stops', () => {
  assert.equal(SCREENER_ALERT_CAPABILITY_MATRIX.length, 9);

  // Intraday alert -> no fabricated stopRef
  const intra = fromIntradayAlert({ key: 'RELIANCE|bull', symbol: 'RELIANCE', mode: 'bull', width: 5, c: 1235, closeAt: Date.parse('2027-01-04T04:00:00Z') }, { isin: 'INE002A01018', mode: 'live' });
  assert.equal(intra.schema, SIGNAL_SCHEMA);
  assert.equal(intra.stopRef, null);
  assert.equal(intra.dataFreshness, 'delayed');
  assert.equal(validateSignalEvent(intra).ok, true);

  // Replay event asking to be queued -> automatically suppressed!
  const replay = createSignalEvent({ symbol: 'TCS', screenerId: 'ALPHA_LAB', signalType: 'BUY', mode: 'replay', deliveryStatus: 'queued', dataFreshness: 'eod', entryRef: 2500 });
  assert.equal(replay.deliveryStatus, 'suppressed_replay');
  assert.equal(validateSignalEvent(replay).ok, true);

  // Stale event asking to be queued -> automatically suppressed!
  const stale = createSignalEvent({ symbol: 'INFY', screenerId: 'SWING_LAB', signalType: 'TRIGGER', mode: 'live', deliveryStatus: 'queued', dataFreshness: 'stale', entryRef: 1100 });
  assert.equal(stale.deliveryStatus, 'suppressed_stale');
  assert.equal(validateSignalEvent(stale).ok, true);

  // Paper confirmed BUY carries stopRef & 1D chart ref
  const buy = fromPaperEvent({ lab: 'Swing', symbol: 'SBIN', side: 'BUY', day: '2027-01-04', price: 820, stop: 790, chartVersion: 'a'.repeat(24), channelDelivery: 'queued' });
  assert.equal(buy.stopRef, 790);
  assert.equal(buy.chartTimeframe, '1D');
  assert.equal(validateSignalEvent(buy).ok, true);

  // Validator rejects private fields, verified_realtime without timestamp, and forged queued replay!
  assert.equal(validateSignalEvent({ ...buy, qty: 10 }).ok, false);
  assert.equal(validateSignalEvent({ ...buy, pnl: 500 }).ok, false);
  assert.equal(validateSignalEvent({ ...buy, mode: 'replay', deliveryStatus: 'queued' }).ok, false);
  assert.equal(validateSignalEvent({ ...buy, dataFreshness: 'verified_realtime', exchangeObservedAt: null }).ok, false);
});
