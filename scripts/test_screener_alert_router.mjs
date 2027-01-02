import test from 'node:test';
import assert from 'node:assert/strict';
import E from './intraday_engine.js';
import {
  normalizeThreeBoSignals,
  normalizeThreePattiSignals,
  formatPublicAlertText,
  routeScreenerAlerts,
} from './screener_alert_router.mjs';

const DAY = '2027-01-04'; // Monday
const CHAN = -1001234567890;
const fakePng = () => Buffer.from('89504e470d0a1a0a', 'hex');

test('V6.2 normalizes 3BO, 3BO Pro, and Three Patti Pro with zero fabricated stops or private fields', () => {
  const b3 = normalizeThreeBoSignals([{ sym: 'MIDCAP1', close: 450, stage: 'BREAKOUT' }], { sessionDate: DAY, mode: 'live' });
  assert.equal(b3[0].screenerId, '3BO');
  assert.equal(b3[0].stopRef, null); // never fabricated!
  assert.equal(b3[0].entryRef, 450);

  const b3p = normalizeThreeBoSignals([{ sym: 'SMALL1', entry: 200, stop: 185, stage: 'BREAKOUT' }], { sessionDate: DAY, isPro: true, mode: 'live' });
  assert.equal(b3p[0].screenerId, '3BO_PRO');
  assert.equal(b3p[0].stopRef, 185);
  const b3Auto = normalizeThreeBoSignals([{ symbol: 'AUTO1', close: 310, pivot: 300, pro: true }], { sessionDate: DAY, mode: 'live' });
  assert.equal(b3Auto[0].screenerId, '3BO_PRO');
  assert.equal(b3Auto[0].stopRef, null);

  const tp = normalizeThreePattiSignals([{ symbol: 'LEADER1', pivot: 880, stop_ref: 900 }], { sessionDate: DAY, mode: 'live' });
  assert.equal(tp[0].stopRef, null); // invalid stop >= entry dropped cleanly!

  const txt = formatPublicAlertText(b3p[0]);
  assert.ok(txt.includes('3BO PRO') && txt.includes('SMALL1') && txt.includes('Stop Ref: ₹185.00'));
  assert.ok(!/qty|capital|balance|p&l/i.test(txt));
  assert.ok(!formatPublicAlertText(b3[0]).includes('Stop Ref:'));
});

test('V6.2 router defaults OFF, suppresses replay/stale, deduplicates, handles 403 fallback, timeout=unknown, and 429 retry', async () => {
  const nowMs = E.midnight(DAY) + 600 * E.MIN;
  const liveEv = normalizeThreeBoSignals([{ sym: 'MIDCAP2', close: 500, stop: 470 }], { sessionDate: DAY, isPro: true, mode: 'live' });
  const replayEv = normalizeThreeBoSignals([{ sym: 'OLD1', close: 300 }], { sessionDate: '2026-12-28', mode: 'replay' });

  // Default disabled gate sends zero messages!
  let sentCalls = 0;
  const mockBot = { async post() { sentCalls++; return { result: { message_id: 100 } }; } };
  const rOff = await routeScreenerAlerts([...liveEv, ...replayEv], { nowMs, chatId: CHAN, bot: mockBot, receiptStore: {} });
  assert.equal(sentCalls, 0);
  assert.equal(rOff.emitted, 0);
  assert.equal(rOff.suppressed, 2);

  // Enabled mocked delivery: chart succeeds, receipt saved, second pass deduped!
  const store = {};
  const botOk = { async post(m) { sentCalls++; return { result: { message_id: m === 'sendPhoto' ? 201 : 202 } }; } };
  const r1 = await routeScreenerAlerts(liveEv, { enabled: true, nowMs, chatId: CHAN, bot: botOk, receiptStore: store, renderChart: async () => fakePng() });
  assert.equal(r1.emitted, 1);
  assert.equal(store[liveEv[0].signalId].format, 'chart');
  const r2 = await routeScreenerAlerts(liveEv, { enabled: true, nowMs, chatId: CHAN, bot: botOk, receiptStore: store });
  assert.equal(r2.deduped, 1);
  assert.equal(sentCalls, 1);

  // 403 on sendPhoto -> text fallback
  const s3 = {};
  const ev3 = normalizeThreePattiSignals([{ symbol: 'TP1', pivot: 700, stop_ref: 660 }], { sessionDate: DAY, mode: 'live' });
  const bot403 = { async post(m) { return m === 'sendPhoto' ? { code: 403 } : { result: { message_id: 301 } }; } };
  const r3 = await routeScreenerAlerts(ev3, { enabled: true, nowMs, chatId: CHAN, bot: bot403, receiptStore: s3, renderChart: async () => fakePng() });
  assert.equal(r3.emitted, 1);
  assert.equal(s3[ev3[0].signalId].format, 'text');

  // Timeout (null) -> 'unknown', NOT retried blindly!
  const s4 = {};
  const ev4 = normalizeThreeBoSignals([{ sym: 'UNK1', close: 100 }], { sessionDate: DAY, mode: 'live' });
  let unkCalls = 0;
  const botNull = { async post() { unkCalls++; return null; } };
  const r4 = await routeScreenerAlerts(ev4, { enabled: true, nowMs, chatId: CHAN, bot: botNull, receiptStore: s4 });
  assert.equal(r4.unknown, 1);
  assert.equal(s4[ev4[0].signalId].status, 'unknown');
  await routeScreenerAlerts(ev4, { enabled: true, nowMs, chatId: CHAN, bot: botNull, receiptStore: s4 });
  assert.equal(unkCalls, 1); // never double-posted!

  // 429 retry_after -> queued + backoff returned
  const s5 = {};
  const ev5 = normalizeThreeBoSignals([{ sym: 'RL1', close: 120 }], { sessionDate: DAY, mode: 'live' });
  const bot429 = { async post() { return { code: 429, retry: 45 }; } };
  const r5 = await routeScreenerAlerts(ev5, { enabled: true, nowMs, chatId: CHAN, bot: bot429, receiptStore: s5 });
  assert.equal(r5.retryAfterMs, 45_000);
  assert.equal(s5[ev5[0].signalId].status, 'queued');
});
