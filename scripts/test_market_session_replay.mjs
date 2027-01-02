/**
 * T1 V5.5 — Deterministic Market-Session Replay Test Suite
 *
 * Exercises REAL production modules (`intraday_engine.js`, `intraday_feed.cjs`,
 * `scripts/paper/{screens,triggers,books,channel}.mjs`, `workers/t1-cron-dispatch/worker.js`,
 * `scripts/generate_ops_dashboard.mjs`) with deterministic clocks & mocked transports.
 *
 * ZERO real Telegram messages, ZERO live network dependencies, ZERO broker orders.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import E from './intraday_engine.js';
import feed from './intraday_feed.cjs';
import { matches, notifyScreens, caption } from './paper/screens.mjs';
import { observeTriggers } from './paper/triggers.mjs';
import { empty, advance } from './paper/books.mjs';
import { checkChannel, deliverySummary } from './paper/channel.mjs';
import { runTick } from '../workers/t1-cron-dispatch/worker.js';
import { buildDashboard } from './generate_ops_dashboard.mjs';

const DAY = '2027-01-04'; // Monday regular NSE session
const PREV = '2027-01-01'; // Friday
const VERSION = 'a'.repeat(24);
const BOT_ID = '999000111';
const OWNER_ID = 420001;
const CHAN_ID = -1001234567890;

const fakePng = () => Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

function makeRef(base = 1000) {
  return { h: base + 10, l: base - 10, c: base, r1: base + 5, s1: base - 5, h4: base + 8, l4: base - 8, weekH4: base + 6, daySum: base + 20, weekSum: base + 30 };
}

function makeBullHit(sym, t, base = 1000) {
  const r = makeRef(base);
  const c = base + 12; // > r1, >= h4, > weekH4
  const open = base;
  const bar = { t, o: base + 1, h: c + 1, l: base, c };
  const bars = [bar];
  return { sym, r, row: { open, five: { t, c }, three: null, bull: { first: t, t, c }, bear: null, wave: null, frames: { bull: bars } } };
}

function makeLinkedState(nowMs) {
  const s = empty(nowMs);
  s.telegram = {
    bot: BOT_ID,
    status: 'Paired',
    chat: OWNER_ID,
    pairedAt: nowMs - 3600_000,
    route: 'channel-only',
    channel: {
      type: 'channel',
      chat: CHAN_ID,
      handle: '@t1_mock_channel',
      since: nowMs - 3600_000,
      first: 0,
      day: DAY,
      welcome: 'sent',
      screensEnabled: true,
    },
  };
  return s;
}

function makeMockBot(handler) {
  const calls = [];
  return {
    id: BOT_ID,
    calls,
    async post(method, payload, photos) {
      calls.push({ method, payload, photosCount: photos?.length || 0 });
      if (method === 'getUpdates') return { result: [] };
      if (method === 'getChat') return { result: { id: CHAN_ID, type: 'channel', title: 'T1 Mock', username: 't1_mock_channel' } };
      if (method === 'getChatMember') {
        const uid = payload.user_id;
        return { result: { user: { id: uid, is_bot: uid === Number(BOT_ID) }, status: uid === OWNER_ID ? 'creator' : 'administrator', can_post_messages: true } };
      }
      return handler ? handler(method, payload, photos, calls.length) : { result: { chat: { id: CHAN_ID, type: 'channel' }, message_id: calls.length + 100 } };
    },
  };
}

test('Replay 1 — Breakout burst: 12 simultaneous matches batch <=10 photos, caption <=1024, zero dupes', async () => {
  // 09:22 IST = t=560 (5m bar closed at 09:20, 2m old => status 'Delayed')
  const t = 560;
  const nowMs = E.midnight(DAY) + 562 * E.MIN;
  const syms = Array.from({ length: 12 }, (_, i) => `BURST${String(i + 1).padStart(2, '0')}`);
  const rows = {}, levels = {};
  for (const sym of syms) {
    const h = makeBullHit(sym, t, 1000);
    rows[sym] = h.row;
    levels[sym] = h.r;
  }
  const scanPayload = { schema: E.SCHEMA, date: DAY, previous: PREV, version: VERSION, universe: 200, fetchedAt: new Date(nowMs - 30_000).toISOString(), rows, levels };
  const alerts = matches(scanPayload, nowMs);
  assert.equal(alerts.length, 12);
  const cap = caption(alerts, nowMs, 1024);
  assert.ok(cap.length <= 1024, `caption exceeded 1024: ${cap.length}`);
  assert.ok(cap.includes('more matches'));

  const state = makeLinkedState(nowMs);
  const bot = makeMockBot((method, _payload, photos) => {
    if (method === 'sendMediaGroup') {
      assert.ok(photos.length <= 10);
      return { result: photos.map((_, i) => ({ chat: { id: CHAN_ID, type: 'channel' }, message_id: 500 + i })) };
    }
    return { result: { chat: { id: CHAN_ID, type: 'channel' }, message_id: 599 } };
  });
  const saves = [];
  const save = async (st) => saves.push(structuredClone(st.telegram.channel.screens));
  assert.equal(await checkChannel(state, bot, save, nowMs, { screensOnly: true }), true);
  // Render 10 photos (cap album size) using deterministic stub renderer
  await notifyScreens(state, bot, save, alerts, () => nowMs, (list) => list.slice(0, 10).map(() => fakePng()));
  const mediaCalls = bot.calls.filter(c => c.method === 'sendMediaGroup');
  assert.equal(mediaCalls.length, 1);
  assert.equal(state.telegram.channel.screens.status, 'Charts sent');
  assert.equal(Object.keys(state.telegram.channel.screens.seen).length, 12);

  // Re-run identical burst => zero duplicate posts!
  const beforeCalls = bot.calls.length;
  await notifyScreens(state, bot, save, alerts, () => nowMs, () => [fakePng()]);
  assert.equal(bot.calls.length, beforeCalls);
});

test('Replay 2 — Stale, prior-session, and future-dated quotes rejected cleanly', () => {
  const nowMs = E.midnight(DAY) + 630 * E.MIN; // Mon 10:30 IST
  const state = makeLinkedState(nowMs);
  const picks = {
    schema: 2,
    session_date: PREV,
    data_status: 'FRESH',
    high_confluence: { picks: [{ symbol: 'STALE1', pivot: 100, stop_ref: 95 }, { symbol: 'PRIOR1', pivot: 100, stop_ref: 95 }, { symbol: 'FUTURE1', pivot: 100, stop_ref: 95 }, { symbol: 'FRESH1', pivot: 100, stop_ref: 95 }] },
  };
  const quotes = {
    STALE1: { price: 101, timestamp: new Date(nowMs - 4 * 3600_000), source: 'Yahoo', delayed: true }, // 4h stale
    PRIOR1: { price: 101, timestamp: new Date(E.midnight(PREV) + 900 * E.MIN), source: 'Yahoo', delayed: true }, // Friday bar
    FUTURE1: { price: 101, timestamp: new Date(nowMs + 10 * 60_000), source: 'Yahoo', delayed: true }, // +10m future
    FRESH1: { price: 101, timestamp: new Date(nowMs - 60_000), source: 'Yahoo', delayed: true }, // 1m old valid
  };
  const emitted = observeTriggers(state, { picks, swing: null, quotes }, nowMs);
  assert.deepEqual(emitted.map(e => e.symbol), ['FRESH1']);

  // Also verify intraday screen alert rejects expired 3m/5m bar (elapsed - t >= width)
  const lateNow = E.midnight(DAY) + 566 * E.MIN; // 6m after t=560 (5m width expired!)
  const h = makeBullHit('EXP1', 560, 1000);
  const expired = matches({ schema: E.SCHEMA, date: DAY, previous: PREV, version: VERSION, universe: 100, fetchedAt: new Date(lateNow).toISOString(), rows: { EXP1: h.row }, levels: { EXP1: h.r } }, lateNow);
  assert.equal(expired.length, 0);
});

test('Replay 3 — Missing 1-minute gap does NOT synthesize bars; combine preserves fresher fallback', () => {
  // Missing minute 557 invalidates 5m bucket [555..559]
  const mins = new Map();
  for (const m of [555, 556, 558, 559]) mins.set(m, [100, 102, 99, 101]);
  assert.deepEqual(E.aggregate(mins, 5, 560), []);

  // Fill minute 557 => valid single 5m bar closing at 560
  mins.set(557, [100, 103, 99.5, 100.5]);
  const agg = E.aggregate(mins, 5, 560);
  assert.equal(agg.length, 1);
  assert.equal(agg[0].t, 560);
  assert.equal(agg[0].h, 103);

  // combine(): fresher Groww bar (t=570) must NOT be overwritten by staler Yahoo bar (t=560)
  const next = { schema: E.SCHEMA, date: DAY, version: VERSION, levels: { RELIANCE: {} }, rows: { RELIANCE: { source: 'Yahoo Finance', five: { t: 560, c: 1200 }, three: null } } };
  const old = { schema: E.SCHEMA, date: DAY, version: VERSION, levels: { RELIANCE: {} }, rows: { RELIANCE: { source: 'Groww delayed', five: { t: 570, c: 1205 }, three: null } } };
  const merged = feed.combine(next, old);
  assert.equal(merged.rows.RELIANCE.source, 'Groww delayed');
  assert.equal(merged.rows.RELIANCE.five.t, 570);
});

test('Replay 4 — Provider outage triggers 429 stop + seamless failover to Groww/NSE', async () => {
  const data = { rows: {} };
  const calls = [];
  await feed.fillMissing(['AAA', 'BBB'], data, [
    { name: 'Yahoo Finance', read: async (s) => { calls.push(`yahoo:${s}`); throw Object.assign(new Error('429'), { status: 429 }); } },
    { name: 'Groww delayed', read: async (s) => { calls.push(`groww:${s}`); return s === 'AAA' ? { five: { t: 560, c: 100 } } : null; } },
    { name: 'NSE Charting', read: async (s) => { calls.push(`nse:${s}`); return { five: { t: 560, c: 101 } }; } },
  ], { pause: async () => {}, concurrency: 1, warn: () => {} });
  // Yahoo stopped after first 429 instead of hammering BBB
  assert.deepEqual(calls.filter(c => c.startsWith('yahoo:')), ['yahoo:AAA']);
  assert.equal(data.rows.AAA.source, 'Groww delayed');
  assert.equal(data.rows.BBB.source, 'NSE Charting');
});

test('Replay 5 — Failed workflow / expired PAT / emergency halt handled safely by t1-cron-dispatch', async () => {
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const store = new Map();
  globalThis.caches = { default: { async match(r) { return store.get(r.url)?.clone(); }, async put(r, v) { store.set(r.url, v.clone()); } } };
  let hooks = 0;
  try {
    const t = Date.parse('2027-01-04T04:00:00Z'); // Mon 09:30 IST
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://hooks.example.com/')) { hooks++; return new Response('ok', { status: 200 }); }
      return new Response('', { status: 403 }); // expired/revoked PAT
    };
    const r1 = await runTick(t, { GH_DISPATCH_TOKEN: 'revoked', INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/ops' });
    assert.ok(r1.results.every(x => x.reason === 'CHECK_RUNS_FAILED'));
    const hooksAfter1 = hooks;
    assert.ok(hooksAfter1 >= 1);
    // Repeat within 6h cooldown => webhook deduped!
    await runTick(t + 300_000, { GH_DISPATCH_TOKEN: 'revoked', INCIDENT_WEBHOOK_URL: 'https://hooks.example.com/ops' });
    assert.equal(hooks, hooksAfter1);
    // Emergency halt stops immediately
    const halt = await runTick(t, { DISPATCH_ENABLED: 'false', GH_DISPATCH_TOKEN: 'revoked' });
    assert.equal(halt.reason, 'EMERGENCY_DISABLED');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
});

test('Replay 6 — Telegram failures: 403 fallback, timeout=unknown (no spam), 429 backoff, BUY not suppressed', async () => {
  const nowMs = E.midnight(DAY) + 562 * E.MIN;
  const h = makeBullHit('TG1', 560, 1000);
  const alerts = matches({ schema: E.SCHEMA, date: DAY, previous: PREV, version: VERSION, universe: 100, fetchedAt: new Date(nowMs - 10_000).toISOString(), rows: { TG1: h.row }, levels: { TG1: h.r } }, nowMs);

  // 6a: sendPhoto 403 => falls back safely to sendMessage text
  const s1 = makeLinkedState(nowMs);
  const b1 = makeMockBot((method) => method === 'sendPhoto' ? { code: 403 } : { result: { chat: { id: CHAN_ID, type: 'channel' }, message_id: 701 } });
  await checkChannel(s1, b1, async () => {}, nowMs, { screensOnly: true });
  await notifyScreens(s1, b1, async () => {}, alerts, () => nowMs, () => [fakePng()]);
  assert.equal(s1.telegram.channel.screens.status, 'Text sent');
  assert.equal(b1.calls.filter(c => c.method === 'sendMessage').length, 1);

  // 6b: sendPhoto timeout (null response) => marked 'unknown', NO text fallback spam!
  const s2 = makeLinkedState(nowMs);
  const b2 = makeMockBot((method) => method === 'sendPhoto' ? null : { result: { chat: { id: CHAN_ID, type: 'channel' }, message_id: 702 } });
  await checkChannel(s2, b2, async () => {}, nowMs, { screensOnly: true });
  await notifyScreens(s2, b2, async () => {}, alerts, () => nowMs, () => [fakePng()]);
  assert.equal(s2.telegram.channel.screens.status, 'unknown');
  assert.equal(b2.calls.filter(c => c.method === 'sendMessage').length, 0);

  // 6c: Confirmed EOD BUY must NOT be suppressed by prior 'unknown' TRIGGER event on same symbol
  const s3 = makeLinkedState(nowMs);
  s3.since = new Date(E.midnight(PREV)).toISOString();
  s3.events.push({ id: `Swing|SYMBUY|${DAY}|TRIGGER`, lab: 'Swing', symbol: 'SYMBUY', entryDate: DAY, side: 'TRIGGER', day: DAY, price: 100, channelDelivery: 'unknown' });
  s3.swing = { date: PREV, combo: 'vcp|rr3_40', open: [], note: 'Filtered simulation', trend: 'Uptrend' };
  const closeNow = E.midnight(DAY) + 960 * E.MIN; // 16:00 IST after close
  const radar = { schema: 1, version: VERSION, latest: DAY, provenance: { latest_session: DAY }, adjustment: { excluded_symbols: [] } };
  const swing = {
    schema: 1, version: VERSION, lastDate: DAY, latest: DAY, generatedAt: new Date(closeNow - 60_000).toISOString(),
    simCombo: 'vcp|rr3_40', simOpenCount: 1, mktUpKnown: true, mktUpNow: true,
    forming: [], signals: [], openTrades: [],
    portFiltered: { openPositions: [{ sym: 'SYMBUY', d_in: DAY, entry: 100, sh: 10, initialStop: 92, markPx: 101 }], fills: [] },
  };
  advance(s3, { radar, swing, picks: null, charts: new Map(), ctx: null, quotes: null }, closeNow);
  const buyEv = s3.events.find(e => e.id === `Swing|SYMBUY|${DAY}|BUY`);
  assert.ok(buyEv, 'Confirmed BUY was suppressed!');
  assert.equal(buyEv.channelDelivery, 'queued');
  assert.equal(deliverySummary(s3).unknown, 1);
  assert.equal(deliverySummary(s3).queued, 1);

  // 6d: 429 retry_after backs off cleanly without dropping the queued BUY
  const b4 = makeMockBot((method) => method === 'sendMessage' ? { code: 429, retry: 30 } : null);
  await checkChannel(s3, b4, async () => {}, closeNow, { history: async () => null });
  assert.equal(buyEv.channelDelivery, 'queued');
  assert.equal(s3.telegram.channel.retryAt, closeNow + 30_000);
});

test('Replay 7 — Ops dashboard 5-way taxonomy distinguishes market closure, stale, scheduler, screening, and Telegram failure', () => {
  // Saturday market closed with fresh prior EOD -> MARKET_CLOSED, NOT STALE_DATA critical!
  const sat = buildDashboard({
    nowMs: Date.parse('2027-01-02T10:00:00Z'),
    health: { overall: 'degraded', checks: [{ key: 'radar', status: 'ok', http: 200, latest: '2027-01-01', ageHours: 1 }, { key: 'intraday', status: 'degraded', http: 200, date: '2026-12-31', ageHours: 42 }] },
    runsData: { workflows: [{ workflow: 'intraday.yml', expectedPerDay: '76/trading day', actualLast24h: 17, status: 'ok', lastConclusion: 'success', lastAt: '2027-01-02 10:00Z' }] },
    coverage: { radarCount: 1863, radarEligibleCount: 1706, unresolvedCorpActionEvents: 593, intradayUniverse: 224, intradayLevels: 175, intradayRows: 175 },
    receipts: { telegramOpTest: { messageId: 5858 }, intradayTriggerLive: { deliveryCounts: { sent: 3, queued: 0, unknown: 0, rejected: 0 } } },
    prevState: { incidents: {} },
  });
  assert.equal(sat.summary.taxonomy.MARKET_CLOSED.state, 'MARKET_CLOSED');
  assert.equal(sat.summary.taxonomy.STALE_DATA.state, 'OK');
  assert.equal(sat.summary.taxonomy.SCHEDULER_FAILURE.state, 'OK');
  assert.equal(sat.summary.taxonomy.INCOMPLETE_SCREENING.state, 'PARTIAL_CORP_ACTION');
  assert.equal(sat.summary.taxonomy.ALERT_DELIVERY_FAILURE.state, 'OK');

  // Monday 11:30 IST with stale quotes, 0 runs, incomplete rows, and unknown Telegram delivery -> all 4 alarm categories fire!
  const mon = buildDashboard({
    nowMs: Date.parse('2027-01-04T06:00:00Z'), // Mon 11:30 IST (market OPEN)
    health: { overall: 'degraded', checks: [{ key: 'live_quotes', status: 'degraded', http: 200, sessionDate: '2026-12-28', ageHours: 168 }] },
    runsData: { workflows: [{ workflow: 'live-quotes.yml', expectedPerDay: '27/trading day', actualLast24h: 0, status: 'ok', lastConclusion: 'success', lastAt: '2027-01-01 10:00Z' }] },
    coverage: { radarCount: 1863, radarEligibleCount: 1706, unresolvedCorpActionEvents: 593, intradayUniverse: 224, intradayLevels: 175, intradayRows: 120 },
    receipts: { telegramOpTest: { messageId: 5858 }, intradayTriggerLive: { deliveryCounts: { sent: 1, queued: 0, unknown: 2, rejected: 1 } } },
    prevState: { incidents: {} },
  });
  assert.equal(mon.summary.taxonomy.MARKET_CLOSED.state, 'OPEN');
  assert.equal(mon.summary.taxonomy.STALE_DATA.state, 'STALE_DATA');
  assert.equal(mon.summary.taxonomy.SCHEDULER_FAILURE.state, 'SCHEDULER_FAILURE');
  assert.equal(mon.summary.taxonomy.INCOMPLETE_SCREENING.state, 'INCOMPLETE_SCREENING');
  assert.equal(mon.summary.taxonomy.ALERT_DELIVERY_FAILURE.state, 'ALERT_DELIVERY_FAILURE');
  assert.equal(mon.summary.overallStatus, 'CRITICAL');
});
