// Isolated mocked Telegram pipeline validation (zero live network or channel sends).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advance,empty} from './paper/books.mjs';
import {observeTriggers,triggerSymbols} from './paper/triggers.mjs';
import {checkChannel,deliverySummary} from './paper/channel.mjs';
import brain from './lab_brain.js';

const d1 = '2026-12-28', d2 = '2026-12-29';
const ist = (day, hhmm = '19:00') => Date.parse(`${day}T${hhmm}:00+05:30`);
const ver = 'a'.repeat(24);

function makeLinkedState(startDay = d1) {
  const s = empty(ist(startDay, '08:00'));
  s.telegram = {
    chat: 101,
    bot: '999999',
    status: 'Paired',
    pairedAt: ist(startDay, '08:00'),
    channel: {
      type: 'channel',
      chat: -100555,
      handle: '@t1isolated',
      since: ist(startDay, '08:00'),
      first: 0,
      day: startDay,
      welcome: 'sent',
      title: 'Isolated Mock Channel',
    },
  };
  return s;
}

function makeBot(state, replies = []) {
  const sent = [];
  const queue = [...replies];
  const bot = {
    id: '999999',
    async post(method, body, photos = []) {
      if (method === 'getUpdates') return {result: []};
      if (method === 'getChat') return {result: {type: 'channel', id: -100555, title: 'Isolated Mock Channel', username: 't1isolated'}};
      if (method === 'getChatMember') {
        return body.user_id === 101
          ? {result: {user: {id: 101, is_bot: false}, status: 'creator'}}
          : {result: {user: {id: 999999, is_bot: true}, status: 'administrator', can_post_messages: true}};
      }
      sent.push({method, body, photos});
      if (queue.length) return queue.shift();
      const msg = {chat: {id: -100555, type: 'channel'}, message_id: sent.length};
      return {result: photos.length > 1 ? photos.map(() => msg) : msg};
    },
  };
  return {bot, sent};
}

function swingInput(day, open, fills = []) {
  const stamp = new Date(ist(day) - 1000).toISOString();
  const radar = {schema: 1, version: ver, latest: day, provenance: {latest_session: day}};
  const swing = {
    schema: 1, version: ver, simCombo: 'vcp|rr3_40', latest: day, lastDate: day,
    mktUpNow: true, mktUpKnown: true, generatedAt: stamp,
    simOpenCount: open.length, portFiltered: {openPositions: open, fills},
    signals: [], openTrades: [],
  };
  const picks = {
    schema: 2,
    market_regime: {label: 'Strong', pct_abv20: 62, pct_abv50: 70, pct_abv200: 60, chg_abv20_5d_pp: 2},
    data_status: 'FRESH', session_date: day, generated_at_utc: stamp,
    technical_alpha: {picks: []},
  };
  const ctx = {...brain.getContext(picks), loaded: true};
  return {radar, swing, picks, ctx, charts: new Map()};
}

test('Confirmed EOD BUY is NOT suppressed when intraday TRIGGER outcome is unknown or sent', () => {
  for (const trigStatus of ['unknown', 'sent']) {
    const state = makeLinkedState(d1);
    advance(state, swingInput(d1, []), ist(d1));
    state.events.push({
      id: `Swing|ACME|${d1}|TRIGGER`,
      lab: 'Swing', symbol: 'ACME', entryDate: d1, side: 'TRIGGER', day: d2,
      price: 101, stop: 94, channelDelivery: trigStatus,
    });
    advance(state, swingInput(d2, [{sym: 'ACME', d_in: d2, sh: 10, entry: 101, initialStop: 94, markPx: 103}]), ist(d2));
    const buy = state.events.find(e => e.side === 'BUY' && e.symbol === 'ACME');
    assert.ok(buy, `BUY event must be recorded even when TRIGGER is ${trigStatus}`);
    assert.equal(buy.channelDelivery, 'queued', `Confirmed BUY must remain queued with 1D chart when TRIGGER is ${trigStatus}`);
    assert.equal(buy.stop, 94);
    assert.equal(buy.chartVersion, ver);
  }
});

test('Alpha and Swing intraday triggers operate independently when one snapshot is stale', () => {
  const now = ist(d2, '10:15');
  const stalePicks = {session_date: '2026-12-24', data_status: 'STALE', technical_alpha: {picks: [{symbol: 'OLDALPHA', lifecycle: 'Pre-Breakout', close: 99, pivot: 100, stop_ref: 93}]}};
  const freshSwing = {lastDate: d1, signals: [{sym: 'FRESHSW', trigger: 100, close: 99, stop: 93}], forming: [{sym: 'BADSTOP', trigger: 100, close: 99, stop: 105}]};
  const quotes = {
    OLDALPHA: {price: 101, timestamp: new Date(now - 30000), source: 'Yahoo', delayed: true},
    FRESHSW: {price: 101, timestamp: new Date(now - 30000), source: 'Yahoo', delayed: true},
    BADSTOP: {price: 101, timestamp: new Date(now - 30000), source: 'Yahoo', delayed: true},
  };
  const state = makeLinkedState(d1);
  const emitted = observeTriggers(state, {picks: stalePicks, swing: freshSwing, quotes}, now);
  assert.deepEqual(emitted.map(e => e.symbol), ['FRESHSW', 'BADSTOP']);
  assert.equal(emitted.find(e => e.symbol === 'FRESHSW').stop, 93);
  assert.equal(emitted.find(e => e.symbol === 'BADSTOP').stop, null, 'Invalid stop >= pivot must not be published');
  // triggerSymbols puts signals ahead of forming
  const bigForming = Array.from({length: 305}, (_, i) => ({sym: `F${i}`, trigger: 100, close: 99, stop: 93}));
  const syms = triggerSymbols({session_date: d1, technical_alpha: {picks: []}}, {lastDate: d1, signals: [{sym: 'PRIORITY'}], forming: bigForming});
  assert.equal(syms[0], 'PRIORITY');
  assert.equal(syms.length, 300);
});

test('Permanent HTTP 400 text rejection marks rejected without stalling later queued alerts; 429 retries; timeout stays unknown', async () => {
  const state = makeLinkedState(d1);
  state.events.push(
    {id: 'Swing|BAD|2026-12-28|BUY', lab: 'Swing', symbol: 'BAD', day: d2, side: 'BUY', price: 100, stop: 93, chartVersion: ver, channelDelivery: 'queued'},
    {id: 'Swing|GOOD|2026-12-28|BUY', lab: 'Swing', symbol: 'GOOD', day: d2, side: 'BUY', price: 200, stop: 185, chartVersion: ver, channelDelivery: 'queued'},
  );
  // First batch (both events) gets 400 on sendMessage -> marked rejected, loop finishes cleanly.
  const {bot, sent} = makeBot(state, [{code: 400, retry: 300}]);
  await checkChannel(state, bot, async () => {}, ist(d2), {history: async () => null, render: () => []});
  assert.equal(sent.length, 1);
  assert.deepEqual(state.events.map(e => e.channelDelivery), ['rejected', 'rejected']);
  assert.deepEqual(deliverySummary(state), {sent: 0, queued: 0, unknown: 0, rejected: 2, historyOnly: 0});

  // New event queued afterwards sends immediately without waiting for retryAt from the rejected event!
  state.events.push({id: 'Swing|NEXT|2026-12-28|BUY', lab: 'Swing', symbol: 'NEXT', day: d2, side: 'BUY', price: 300, stop: 280, chartVersion: ver, channelDelivery: 'queued'});
  const {bot: bot2, sent: sent2} = makeBot(state, []);
  await checkChannel(state, bot2, async () => {}, ist(d2) + 1000, {history: async () => null, render: () => []});
  assert.equal(sent2.length, 1);
  assert.equal(state.events[2].channelDelivery, 'sent');
  assert.deepEqual(deliverySummary(state), {sent: 1, queued: 0, unknown: 0, rejected: 2, historyOnly: 0});

  // Restart recovery: unknown receipt never auto-resends; summary surfaces unknown count accurately.
  state.events.push({id: 'Swing|AMB|2026-12-28|BUY', lab: 'Swing', symbol: 'AMB', day: d2, side: 'BUY', price: 50, stop: 45, chartVersion: ver, channelDelivery: 'queued'});
  const {bot: bot3, sent: sent3} = makeBot(state, [null]);
  await checkChannel(state, bot3, async () => {}, ist(d2) + 2000, {history: async () => null, render: () => []});
  assert.equal(sent3.length, 1);
  assert.equal(state.events[3].channelDelivery, 'unknown');
  assert.equal(deliverySummary(state).unknown, 1);
  // Second run simulates process restart -> AMB stays unknown and is not re-sent.
  const {bot: bot4, sent: sent4} = makeBot(state, []);
  await checkChannel(state, bot4, async () => {}, ist(d2) + 90000, {history: async () => null, render: () => []});
  assert.equal(sent4.length, 0);
  assert.equal(deliverySummary(state).unknown, 1);
});

test('429 rate-limit retries cleanly after retry_after without losing daily chart', async () => {
  const state = makeLinkedState(d1);
  state.events.push({id: 'ALPHA|RL|2026-12-28|BUY', lab: 'ALPHA', symbol: 'RL', day: d2, side: 'BUY', price: 102, stop: 95, chartVersion: ver, channelDelivery: 'queued'});
  const rows = [[d1, 98, 101, 97, 100, 5000], [d2, 100, 104, 99, 102, 8000]];
  const {bot, sent} = makeBot(state, [{code: 429, retry: 60}]);
  await checkChannel(state, bot, async () => {}, ist(d2), {history: async () => rows, render: list => list.map(() => Buffer.from('png'))});
  assert.equal(sent.length, 1);
  assert.equal(state.events[0].channelDelivery, 'queued');
  // Too early: still paused
  await checkChannel(state, bot, async () => {}, ist(d2) + 30000, {history: async () => rows, render: list => list.map(() => Buffer.from('png'))});
  assert.equal(sent.length, 1);
  // After retry_after: succeeds with 1D chart
  await checkChannel(state, bot, async () => {}, ist(d2) + 61000, {history: async () => rows, render: list => list.map(() => Buffer.from('png'))});
  assert.equal(sent.length, 2);
  assert.equal(sent[1].method, 'sendPhoto');
  assert.equal(state.events[0].channelDelivery, 'sent');
  assert.equal(state.events[0].channelFormat, '1D chart');
});

test('verifyOnly operational check never triggers queued welcome or queued trading alerts', async () => {
  const state = makeLinkedState(d1);
  state.telegram.channel.welcome = 'queued';
  state.events.push({id: 'ALPHA|OP|2026-12-28|BUY', lab: 'ALPHA', symbol: 'OP', day: d2, side: 'BUY', price: 102, stop: 95, chartVersion: ver, channelDelivery: 'queued'});
  const {bot, sent} = makeBot(state, []);
  const ok = await checkChannel(state, bot, async () => {}, ist(d2), {verifyOnly: true});
  assert.equal(ok, true);
  assert.equal(sent.length, 0, 'verifyOnly must not invoke sendMessage/sendPhoto');
  assert.equal(state.telegram.channel.welcome, 'queued');
  assert.equal(state.events[0].channelDelivery, 'queued');
});

test('Weekend and holiday trigger checks emit zero alerts even with fresh-looking quotes', () => {
  const state = makeLinkedState('2027-01-01');
  const picks = {session_date: '2027-01-01', data_status: 'FRESH', high_confluence: [{symbol: 'TCS', pivot: 100, stop: 95}]};
  const swing = {lastDate: '2027-01-01', signals: [{sym: 'INFY', trigger: 100, stop: 95}]};
  const quotes = {TCS: [101, 100, 1, 102, 99, 10000, Math.floor(Date.parse('2027-01-02T05:00:00Z') / 1000)]};
  // Saturday 2027-01-02 and Republic Day 2027-01-26
  assert.deepEqual(observeTriggers(state, {picks, swing, quotes}, Date.parse('2027-01-02T05:00:00Z')), []);
  assert.deepEqual(observeTriggers(state, {picks, swing, quotes}, Date.parse('2027-01-26T05:00:00Z')), []);
});

