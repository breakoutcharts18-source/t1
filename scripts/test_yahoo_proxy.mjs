// Isolated Cloudflare Worker harness testing workers/yahoo-proxy/worker.js (zero live network).
import {test} from 'node:test';
import assert from 'node:assert/strict';

function installMockCaches() {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = store.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        store.set(req.url, res.clone());
      },
    },
  };
  return store;
}

const RealDate = Date;
function withClock(iso, fn) {
  const fixed = RealDate.parse(iso);
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fixed);
      else super(...args);
    }
    static now() { return fixed; }
  }
  globalThis.Date = MockDate;
  return Promise.resolve().then(fn).finally(() => { globalThis.Date = RealDate; });
}

const worker = (await import('../workers/yahoo-proxy/worker.js')).default;
const ctx = () => {
  const tasks = [];
  return { waitUntil(p) { tasks.push(p); }, flush: () => Promise.all(tasks) };
};

test('CORS, method guards, /health, and nosniff header', async () => {
  installMockCaches();
  const c = ctx();
  // Forbidden origin
  const badOrigin = await worker.fetch(new Request('https://proxy.example/health', {headers: {Origin: 'https://evil.example'}}), {}, c);
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers.get('X-Content-Type-Options'), 'nosniff');
  // OPTIONS preflight
  const opt = await worker.fetch(new Request('https://proxy.example/health', {method: 'OPTIONS', headers: {Origin: 'https://breakoutcharts18-source.github.io'}}), {}, c);
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('Access-Control-Allow-Origin'), 'https://breakoutcharts18-source.github.io');
  // POST rejected
  const post = await worker.fetch(new Request('https://proxy.example/health', {method: 'POST'}), {}, c);
  assert.equal(post.status, 405);
  // /health during 2026-02-01 Budget Sunday special regular session (10:00 IST = 04:30Z)
  await withClock('2026-02-01T04:30:00Z', async () => {
    const r = await worker.fetch(new Request('https://proxy.example/health'), {}, c);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.marketOpen, true);
  });
  // /health closed on 2027-01-26 & 2027-10-29 holidays
  for (const iso of ['2027-01-26T05:00:00Z', '2027-10-29T05:00:00Z', '2027-01-02T05:00:00Z']) {
    await withClock(iso, async () => {
      const j = await (await worker.fetch(new Request('https://proxy.example/health'), {}, c)).json();
      assert.equal(j.marketOpen, false, `Expected closed on ${iso}`);
    });
  }
});

test('Canonical / cache key blocks cache-busting DoS; non-Indian indices rejected', async () => {
  installMockCaches();
  let calls = 0;
  globalThis.fetch = async url => {
    calls++;
    assert.match(String(url), /RELIANCE\.NS/);
    return Response.json({chart: {result: [{meta: {regularMarketPrice: 1234.5, previousClose: 1230}}]}});
  };
  const c1 = ctx(), c2 = ctx();
  const r1 = await worker.fetch(new Request('https://proxy.example/?symbol=RELIANCE.NS&cb=1'), {}, c1);
  await c1.flush();
  const r2 = await worker.fetch(new Request('https://proxy.example/?symbol=RELIANCE.NS&cb=999'), {}, c2);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('X-Cache'), 'HIT');
  assert.equal(calls, 1, 'Random query params must hit the canonical cache key');
  // Non-Indian index rejected
  const badIdx = await worker.fetch(new Request('https://proxy.example/?symbol=^GSPC'), {}, c1);
  assert.equal(badIdx.status, 400);
  const badSpark = await worker.fetch(new Request('https://proxy.example/spark?symbols=^GSPC,^DJI'), {}, c1);
  assert.equal(badSpark.status, 400);
});

test('/spark handles query2->query1 429 failover, prefers previousClose, sets honest delayCaveat, and negative-caches 502', async () => {
  installMockCaches();
  const seenHosts = [];
  globalThis.fetch = async url => {
    const u = new URL(url);
    seenHosts.push(u.hostname);
    if (u.hostname === 'query2.finance.yahoo.com') return new Response('rate limited', {status: 429});
    return Response.json({
      spark: {
        result: [
          {symbol: '^NSEI', response: [{meta: {regularMarketPrice: 24500, previousClose: 24400, chartPreviousClose: 20000, regularMarketTime: 1798798000}}]},
          {symbol: 'RELIANCE.NS', response: [{meta: {regularMarketPrice: 1300, chartPreviousClose: 0, regularMarketTime: 1798798000}}]},
        ],
      },
    });
  };
  const c = ctx();
  const r = await worker.fetch(new Request('https://proxy.example/spark?symbols=RELIANCE.NS,^NSEI'), {}, c);
  await c.flush();
  assert.equal(r.status, 200);
  assert.deepEqual(seenHosts, ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']);
  const j = await r.json();
  assert.equal(j.schema, 't1-live-quotes-v1');
  assert.equal(j.delayedMinutes, 'delayed');
  assert.ok(j.delayCaveat);
  assert.equal(j.indices['^NSEI'][1], 24400, 'Must prefer previousClose over chartPreviousClose');
  assert.equal(j.quotes.RELIANCE[1], null, 'Zero chartPreviousClose must become null');

  // Outage negative caching on distinct symbol
  let errCalls = 0;
  globalThis.fetch = async () => { errCalls++; throw new Error('sensitive internal host detail'); };
  const c2 = ctx();
  const e1 = await worker.fetch(new Request('https://proxy.example/?symbol=OUTAGE.NS'), {}, c2);
  await c2.flush();
  const e2 = await worker.fetch(new Request('https://proxy.example/?symbol=OUTAGE.NS'), {}, c2);
  assert.equal(e1.status, 502);
  const bodyText = await e1.text();
  assert.doesNotMatch(bodyText, /sensitive internal/);
  assert.equal(e2.headers.get('X-Cache'), 'HIT');
  assert.equal(errCalls, 2, 'Should try query2+query1 once, then serve negative cache hit');
});

test('scheduled() is a no-op without GH_DISPATCH_TOKEN, deduplicates retries, retries 503 once, and respects IST windows', async () => {
  installMockCaches();
  const calls = [];
  let failOnce = true;
  globalThis.fetch = async (url, init) => {
    calls.push({url: String(url), method: init?.method, auth: !!init?.headers?.Authorization});
    if (failOnce && String(url).includes('live-quotes.yml')) {
      failOnce = false;
      return new Response('temporary', {status: 503});
    }
    return new Response(null, {status: 204});
  };
  // No token -> no calls
  await worker.scheduled({scheduledTime: RealDate.parse('2027-01-04T04:00:00Z')}, {}, ctx());
  assert.equal(calls.length, 0);
  // Holiday -> no calls
  await worker.scheduled({scheduledTime: RealDate.parse('2027-01-26T04:00:00Z')}, {GH_DISPATCH_TOKEN: 'mock-pat'}, ctx());
  assert.equal(calls.length, 0);
  // Monday 09:30 IST (04:00Z, 570 min -> divisible by 15 and 10) -> live-quotes (retried once after 503) + intraday
  const c1 = ctx();
  await worker.scheduled({scheduledTime: RealDate.parse('2027-01-04T04:00:00Z')}, {GH_DISPATCH_TOKEN: 'mock-pat'}, c1);
  await c1.flush();
  assert.equal(calls.length, 3, 'Expected 2 calls for live-quotes (503 retry) + 1 for intraday');
  assert.ok(calls.every(x => x.method === 'POST' && x.auth));
  // Duplicate cron tick in same 5-minute window -> suppressed completely
  const c2 = ctx();
  await worker.scheduled({scheduledTime: RealDate.parse('2027-01-04T04:00:00Z')}, {GH_DISPATCH_TOKEN: 'mock-pat'}, c2);
  await c2.flush();
  assert.equal(calls.length, 3, 'Duplicate cron fire inside same 5-min slot must be suppressed');
  // Post-close 17:00 IST (11:30Z -> 1020 min, divisible by 30) -> dispatches eod-auto-sync.yml
  calls.length = 0;
  const c3 = ctx();
  await worker.scheduled({scheduledTime: RealDate.parse('2027-01-04T11:30:00Z')}, {GH_DISPATCH_TOKEN: 'mock-pat'}, c3);
  await c3.flush();
  assert.deepEqual(calls.map(x => x.url.split('/').at(-2)), ['eod-auto-sync.yml']);
});

test('/spark drops future-dated quotes and reports latencyMs and droppedFutureCount', async () => {
  installMockCaches();
  const futureSec = Math.floor(RealDate.now() / 1000) + 3600;
  const nowSec = Math.floor(RealDate.now() / 1000) - 900;
  globalThis.fetch = async () => Response.json({
    spark: {
      result: [
        {symbol: 'GOOD.NS', response: [{meta: {regularMarketPrice: 500, previousClose: 495, regularMarketTime: nowSec}}]},
        {symbol: 'FUTURE.NS', response: [{meta: {regularMarketPrice: 999, previousClose: 990, regularMarketTime: futureSec}}]},
      ],
    },
  });
  const c = ctx();
  const r = await worker.fetch(new Request('https://proxy.example/spark?symbols=GOOD.NS,FUTURE.NS'), {}, c);
  await c.flush();
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(typeof j.latencyMs, 'number');
  assert.equal(j.droppedFutureCount, 1);
  assert.ok(j.quotes.GOOD);
  assert.equal(j.quotes.FUTURE, undefined);
});

test('Backward-compatible /?symbols=RELIANCE,TCS&from=<unix> matches Worker 6432b567 daily OHLCV contract', async () => {
  installMockCaches();
  globalThis.fetch = async url => {
    const sym = String(url).includes('TCS') ? 'TCS' : 'RELIANCE';
    return Response.json({
      chart: {
        result: [{
          timestamp: [1798775100],
          indicators: { quote: [{ open: [sym === 'TCS' ? 4000 : 1230], high: [sym === 'TCS' ? 4050 : 1240], low: [sym === 'TCS' ? 3990 : 1225], close: [sym === 'TCS' ? 4040 : 1235], volume: [100000] }] },
        }],
      },
    });
  };
  const c = ctx();
  const r = await worker.fetch(new Request('https://proxy.example/?symbols=RELIANCE,TCS&from=1798416000'), {}, c);
  await c.flush();
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.results.length, 2);
  assert.equal(j.results[0].s, 'RELIANCE');
  assert.equal(j.results[0].rows[0].length, 6);
  assert.match(j.results[0].rows[0][0], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(j.results[1].s, 'TCS');
});

