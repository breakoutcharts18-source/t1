/**
 * T1 V5.7 — End-to-End 12-Stage Alert & Data Latency Instrumentation
 *
 * Strictly separates provider delay, scheduling delay, computation delay,
 * delivery delay, and publication delay. Reports p50/p90/p95/p99 + sample size
 * + missing observation counts. Never fabricates missing timestamps.
 */

export const LATENCY_STAGES = [
  'providerObservedAt',   // 1. Exchange/provider observation timestamp
  'providerAvailableAt',  // 2. Provider API publication availability
  'ingestedAt',           // 3. T1 data ingestion complete
  'schedulerTriggeredAt', // 4. Cron/Worker scheduler tick
  'workflowCreatedAt',    // 5. GitHub workflow run created_at
  'runnerStartedAt',      // 6. Actions runner started_at
  'screeningStartedAt',   // 7. Screener evaluation start
  'signalDetectedAt',     // 8. Signal condition confirmed
  'chartGeneratedAt',     // 9. Chart PNG render complete
  'telegramRequestedAt',  // 10. Telegram Bot API request sent
  'telegramAckedAt',      // 11. Telegram API message_id ack received
  'websitePublishedAt',   // 12. GitHub Pages / branch artifact published
];

const SEGMENT_DEFS = [
  { key: 'providerAvailabilityDelayMs', from: 'providerObservedAt', to: 'providerAvailableAt', group: 'provider' },
  { key: 'providerToIngestMs', from: 'providerObservedAt', to: 'ingestedAt', group: 'provider' },
  { key: 'schedulerToWorkflowMs', from: 'schedulerTriggeredAt', to: 'workflowCreatedAt', group: 'scheduling' },
  { key: 'workflowQueueMs', from: 'workflowCreatedAt', to: 'runnerStartedAt', group: 'scheduling' },
  { key: 'runnerToScreenStartMs', from: 'runnerStartedAt', to: 'screeningStartedAt', group: 'compute' },
  { key: 'screeningDurationMs', from: 'screeningStartedAt', to: 'signalDetectedAt', group: 'compute' },
  { key: 'chartRenderMs', from: 'signalDetectedAt', to: 'chartGeneratedAt', group: 'compute' },
  { key: 'telegramRequestLagMs', from: 'chartGeneratedAt', to: 'telegramRequestedAt', group: 'delivery' },
  { key: 'telegramApiRttMs', from: 'telegramRequestedAt', to: 'telegramAckedAt', group: 'delivery' },
  { key: 'endToEndAlertMs', from: 'providerObservedAt', to: 'telegramAckedAt', group: 'total' },
  { key: 'endToEndPublishMs', from: 'providerObservedAt', to: 'websitePublishedAt', group: 'publish' },
];

function toMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 0 ? v : null;
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return Number((sorted[lo] + (sorted[hi] - sorted[lo]) * frac).toFixed(1));
}

export function summarizeLatencySamples(samples = [], { mode = 'replay_or_off_session' } = {}) {
  const missingByStage = Object.fromEntries(LATENCY_STAGES.map(s => [s, 0]));
  const clockskewWarnings = [];
  const buckets = Object.fromEntries(SEGMENT_DEFS.map(d => [d.key, []]));

  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i] || {};
    const ts = {};
    for (const st of LATENCY_STAGES) {
      const v = toMs(raw[st]);
      ts[st] = v;
      if (v === null) missingByStage[st]++;
    }
    for (const seg of SEGMENT_DEFS) {
      const a = ts[seg.from];
      const b = ts[seg.to];
      if (a === null || b === null) continue;
      const delta = b - a;
      if (delta < 0) {
        clockskewWarnings.push({ sampleIndex: i, segment: seg.key, deltaMs: delta });
        continue;
      }
      buckets[seg.key].push(delta);
    }
  }

  const segments = {};
  for (const seg of SEGMENT_DEFS) {
    const arr = buckets[seg.key].slice().sort((a, b) => a - b);
    segments[seg.key] = {
      group: seg.group,
      sampleSize: arr.length,
      missingCount: samples.length - arr.length,
      minMs: arr.length ? arr[0] : null,
      p50Ms: percentile(arr, 0.5),
      p90Ms: percentile(arr, 0.9),
      p95Ms: arr.length >= 20 ? percentile(arr, 0.95) : null, // require n>=20 for honest p95
      p99Ms: arr.length >= 100 ? percentile(arr, 0.99) : null, // require n>=100 for honest p99
      maxMs: arr.length ? arr[arr.length - 1] : null,
    };
  }

  return {
    schema: 't1-latency-telemetry-v1',
    mode,
    totalSamples: samples.length,
    missingByStage,
    clockSkewCount: clockskewWarnings.length,
    clockSkewWarnings: clockskewWarnings.slice(0, 20),
    segments,
  };
}
