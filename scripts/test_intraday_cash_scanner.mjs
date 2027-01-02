import test from 'node:test';
import assert from 'node:assert/strict';
import E from './intraday_engine.js';
import { buildCashUniverse, planShards, runCashEquityScan } from './intraday_cash_scanner.mjs';

const DAY = '2027-01-04';
const PREV = '2027-01-01';

function makeRef(base = 100) {
  return { h: base + 5, l: base - 5, c: base, r1: base + 2, s1: base - 2, h4: base + 3, l4: base - 3, weekH4: base + 2.5, daySum: base + 10, weekSum: base + 15 };
}

function makeBullMinutes(base = 100) {
  const m = new Map();
  // 5m bucket [555..559] closing at t=560 above r1/h4/weekH4
  for (const t of [555, 556, 557, 558]) m.set(t, [base, base + 4, base - 0.5, base + 3]);
  m.set(559, [base + 3, base + 6, base + 2.5, base + 5]);
  return m;
}

test('V6.1 staging full 1,700-stock cash-equity scan (zero truncation, 3 CF shards, corp-action hold respected)', async () => {
  const levels = {};
  const fo = [];
  for (let i = 0; i < 1749; i++) {
    const sym = i < 224 ? `FO${String(i).padStart(3, '0')}` : `EQ${String(i).padStart(4, '0')}`;
    levels[sym] = makeRef(100);
    if (i < 224) fo.push(sym);
  }
  const excluded = fo.slice(0, 49); // 49 corp-action holds

  const univ = buildCashUniverse(levels, { excludedSymbols: excluded, foSymbols: fo, tier: 'tier3_full_eligible_cash' });
  assert.equal(univ.totalWithLevels, 1749);
  assert.equal(univ.heldOutCorpActionCount, 49);
  assert.equal(univ.eligibleTotal, 1700);
  assert.equal(univ.nonFoSelectedCount, 1525);
  assert.equal(univ.truncated, false);
  // Assert NO excluded corp-action symbol entered scan!
  for (const s of excluded) assert.equal(univ.symbols.includes(s), false);

  const plan = planShards(univ.symbols);
  assert.equal(plan.totalBatches, 85); // ceil(1700/20)
  assert.equal(plan.shardCount, 3);    // 30+30+25 batches -> all fit CF 50 subrequests!
  assert.ok(plan.shards.every(s => s.fitsCloudflare50Subrequests));

  const nowMs = E.midnight(DAY) + 562 * E.MIN; // 09:22 IST (5m bar 560 = Delayed)
  const seenKeys = new Set();
  const run1 = await runCashEquityScan({
    date: DAY,
    previous: PREV,
    levelsRows: levels,
    excludedSymbols: excluded,
    foSymbols: fo,
    nowMs,
    concurrency: 3,
    mode: 'replay',
    seenKeys,
    fetchBatch: async (batch) => {
      const rows = {};
      for (const sym of batch) {
        if (sym === 'EQ0500') continue; // simulate 1 missing quote
        if (sym === 'EQ0501') {
          rows[sym] = { observedMs: nowMs + 120_000, minutes: makeBullMinutes(100) }; // future timestamp!
          continue;
        }
        rows[sym] = { observedMs: nowMs - 10_000, minutes: makeBullMinutes(100) };
      }
      return { source: 'mock-spark', rows };
    },
  });

  assert.equal(run1.coverage.truncated, false);
  assert.equal(run1.coverage.batchesOk, 85);
  assert.equal(run1.coverage.batchesFailed, 0);
  assert.equal(run1.coverage.missingQuote, 1);
  assert.equal(run1.coverage.staleOrInvalidBar, 1);
  assert.equal(run1.coverage.evaluated, 1698);
  assert.equal(run1.coverage.signalsByMode.bull, 1698);
  assert.ok(run1.signals.every(s => s.deliveryStatus === 'suppressed_replay' && s.stopRef === null));

  // Re-run identical scan -> 100% deduplicated!
  const run2 = await runCashEquityScan({
    date: DAY,
    previous: PREV,
    levelsRows: levels,
    excludedSymbols: excluded,
    foSymbols: fo,
    nowMs,
    seenKeys,
    fetchBatch: async (batch) => ({
      source: 'mock-spark',
      rows: Object.fromEntries(batch.map(s => [s, { observedMs: nowMs - 10_000, minutes: makeBullMinutes(100) }])),
    }),
  });
  assert.deepEqual(run2.signals.map(s => s.symbol).sort(), ['EQ0500', 'EQ0501']);
  assert.equal(run2.coverage.duplicateSignalsSuppressed, 1698);
});

test('V6.1 stops cleanly on HTTP 429 rate limit without silently marking coverage complete', async () => {
  const levels = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`SYM${i}`, makeRef(100)]));
  let calls = 0;
  const res = await runCashEquityScan({
    date: DAY,
    previous: PREV,
    levelsRows: levels,
    concurrency: 1,
    nowMs: E.midnight(DAY) + 562 * E.MIN,
    fetchBatch: async () => { calls++; throw Object.assign(new Error('429'), { status: 429 }); },
  });
  assert.equal(calls, 1);
  assert.equal(res.coverage.rateLimitedStops, 1);
  assert.equal(res.coverage.evaluated, 0);
  assert.equal(res.coverage.coveragePct, 0);
});
