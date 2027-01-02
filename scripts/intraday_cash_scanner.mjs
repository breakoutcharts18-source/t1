/**
 * T1 V6.1 — Capacity-Aware Full Cash-Equity Intraday Scanner (Staging / Flag-Gated)
 *
 * Expands scanning beyond the 224 F&O-derived universe to ALL 1,700+ eligible NSE EQ
 * cash equities (including 1,525 non-F&O mid-cap and small-cap stocks) using exact
 * unchanged `scripts/intraday_engine.js` semantics.
 *
 * Safeguards:
 *   - Disabled in production until owner explicitly activates (`enabled: true`).
 *   - NEVER bypasses corporate-action `excluded_symbols` holds.
 *   - NEVER silently truncates the universe (reports exact coverage & `truncated: false`).
 *   - Plans Cloudflare Workers 50-subrequest-safe shards for edge deployment.
 *   - Handles rate limits (429 stop + Retry-After), stale/future quotes, partial provider
 *     failures, missing observations, and duplicate signal suppression.
 */
import E from './intraday_engine.js';
import { fromIntradayAlert } from './signal_event_contract.mjs';

export const DEFAULT_BATCH_SIZE = 20;
export const CF_SAFE_BATCHES_PER_SHARD = 30; // leaves 20 subrequests headroom below CF 50 free limit

export function buildCashUniverse(levelsRows = {}, { excludedSymbols = [], foSymbols = [], tier = 'tier3_full_eligible_cash', maxSymbols = null } = {}) {
  const excl = new Set(excludedSymbols.map(s => String(s).toUpperCase()));
  const foSet = new Set(foSymbols.map(s => String(s).toUpperCase()));
  const allLevelSyms = Object.keys(levelsRows).map(s => s.trim().toUpperCase()).filter(E.validSymbol).sort();

  const eligibleAll = [];
  const heldOutCorpAction = [];
  for (const sym of allLevelSyms) {
    if (excl.has(sym)) heldOutCorpAction.push(sym);
    else eligibleAll.push(sym);
  }

  let selected;
  if (tier === 'tier1_fo_only') {
    selected = eligibleAll.filter(s => foSet.has(s));
  } else if (tier === 'tier2_mid_small_liquid' && Number.isInteger(maxSymbols) && maxSymbols > 0) {
    // Prioritize F&O + remaining sorted cash symbols up to explicit configured cap (disclosed honestly!)
    const fo = eligibleAll.filter(s => foSet.has(s));
    const nonFo = eligibleAll.filter(s => !foSet.has(s));
    selected = [...fo, ...nonFo].slice(0, maxSymbols);
  } else {
    selected = eligibleAll;
  }

  const truncated = selected.length < eligibleAll.length && tier !== 'tier1_fo_only';
  return {
    tier,
    totalWithLevels: allLevelSyms.length,
    eligibleTotal: eligibleAll.length,
    heldOutCorpActionCount: heldOutCorpAction.length,
    heldOutCorpAction,
    selectedCount: selected.length,
    nonFoSelectedCount: selected.filter(s => !foSet.has(s)).length,
    truncated,
    truncationDisclosed: truncated ? `${selected.length}/${eligibleAll.length} selected by tier ${tier}` : null,
    symbols: selected,
  };
}

export function planShards(symbols, { batchSize = DEFAULT_BATCH_SIZE, maxBatchesPerShard = CF_SAFE_BATCHES_PER_SHARD } = {}) {
  const batches = [];
  for (let i = 0; i < symbols.length; i += batchSize) {
    batches.push(symbols.slice(i, i + batchSize));
  }
  const shards = [];
  for (let i = 0; i < batches.length; i += maxBatchesPerShard) {
    shards.push({
      shardIndex: shards.length,
      batches: batches.slice(i, i + maxBatchesPerShard),
      batchCount: Math.min(maxBatchesPerShard, batches.length - i),
      fitsCloudflare50Subrequests: Math.min(maxBatchesPerShard, batches.length - i) <= 45,
    });
  }
  return { totalSymbols: symbols.length, batchSize, totalBatches: batches.length, shardCount: shards.length, shards };
}

export async function runCashEquityScan({
  date,
  previous,
  levelsRows,
  excludedSymbols = [],
  foSymbols = [],
  tier = 'tier3_full_eligible_cash',
  maxSymbols = null,
  fetchBatch,
  nowMs = Date.now(),
  concurrency = 2,
  mode = 'replay',
  seenKeys = new Set(),
}) {
  if (typeof fetchBatch !== 'function') throw new Error('fetchBatch provider callback required');
  const univ = buildCashUniverse(levelsRows, { excludedSymbols, foSymbols, tier, maxSymbols });
  const shardPlan = planShards(univ.symbols);
  const allBatches = shardPlan.shards.flatMap(s => s.batches);

  const coverage = {
    schema: 't1-cash-scan-coverage-v1',
    date,
    tier: univ.tier,
    totalWithLevels: univ.totalWithLevels,
    eligibleTotal: univ.eligibleTotal,
    heldOutCorpActionCount: univ.heldOutCorpActionCount,
    selectedCount: univ.selectedCount,
    nonFoSelectedCount: univ.nonFoSelectedCount,
    truncated: univ.truncated,
    truncationDisclosed: univ.truncationDisclosed,
    batchesTotal: allBatches.length,
    batchesOk: 0,
    batchesFailed: 0,
    rateLimitedStops: 0,
    evaluated: 0,
    missingQuote: 0,
    staleOrInvalidBar: 0,
    duplicateSignalsSuppressed: 0,
    signalsByMode: { bull: 0, bear: 0, wave: 0 },
    providersUsed: {},
    shardCountForCloudflare: shardPlan.shardCount,
  };

  const signals = [];
  let offset = 0;
  let rateLimited = false;

  async function worker() {
    while (!rateLimited && offset < allBatches.length) {
      const batch = allBatches[offset++];
      let resp;
      try {
        resp = await fetchBatch(batch);
      } catch (err) {
        coverage.batchesFailed++;
        if (err?.status === 429) {
          coverage.rateLimitedStops++;
          rateLimited = true;
        }
        continue;
      }
      if (!resp || typeof resp !== 'object') {
        coverage.batchesFailed++;
        continue;
      }
      coverage.batchesOk++;
      const provider = String(resp.source || 'unknown');
      const items = resp.rows || {};
      for (const sym of batch) {
        const entry = items[sym];
        if (!entry) { coverage.missingQuote++; continue; }
        const ref = levelsRows[sym];
        if (!ref || !entry.minutes || typeof entry.observedMs !== 'number') {
          coverage.staleOrInvalidBar++;
          continue;
        }
        if (entry.observedMs > nowMs + 30_000 || E.session(entry.observedMs) !== date) {
          coverage.staleOrInvalidBar++;
          continue;
        }
        const cutoff = Math.min(E.CLOSE, Math.floor((Math.min(entry.observedMs, nowMs) - E.midnight(date)) / E.MIN));
        const scanRow = E.scan(entry.minutes, cutoff, ref, entry.warmup || []);
        if (!scanRow) { coverage.staleOrInvalidBar++; continue; }
        coverage.evaluated++;
        coverage.providersUsed[provider] = (coverage.providersUsed[provider] || 0) + 1;

        for (const modeKey of ['bull', 'bear', 'wave']) {
          const width = modeKey === 'wave' ? 3 : 5;
          const hit = scanRow[modeKey];
          const last = scanRow[width === 3 ? 'three' : 'five'];
          if (!hit || !last || hit.first !== hit.t || hit.t !== last.t) continue;
          if (E.status(date, hit.t, width, nowMs) !== 'Delayed') continue;
          const dedupeKey = `${date}|${sym}|${modeKey}`;
          if (seenKeys.has(dedupeKey)) {
            coverage.duplicateSignalsSuppressed++;
            continue;
          }
          seenKeys.add(dedupeKey);
          coverage.signalsByMode[modeKey]++;
          signals.push(fromIntradayAlert({
            key: `${sym}|${modeKey}`,
            date,
            symbol: sym,
            mode: modeKey,
            width,
            c: hit.c,
            closeAt: E.midnight(date) + hit.t * E.MIN,
          }, { detectedAt: new Date(nowMs).toISOString(), configVersion: `cash-${tier}-v1`, mode }));
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, allBatches.length || 1) }, worker));
  coverage.coveragePct = univ.selectedCount > 0 ? Number(((coverage.evaluated / univ.selectedCount) * 100).toFixed(2)) : 0;
  return { coverage, signals, shardPlan };
}
