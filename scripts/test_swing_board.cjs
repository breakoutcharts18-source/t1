'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const B = require('./swing_board.js');
const { runTool } = require('../local-companion/swing-mcp.cjs');
const { accept, serveQuotes, consume } = require('../local-companion/swing-monitor.cjs');
const now = Date.parse('2026-12-28T05:00:00Z'); // Monday after Christmas
const date = '2026-12-24';
const symbol = 'TEST';
const plan = { symbol, entry: 100, stop: 95, qty: 20, limit: 102, setup: 'VCP',
  saved: '2026-12-24T18:00:00', bookId: 'default', until: '2026-12-30' };
function input() {
  const x = { symbol, date, close: 99, rs: 91, quality: true, vcp: true, pivot: 100, swing: { low: 97 } };
  const y = { ...x, symbol: 'RALLY', vcp: false, pivot: 95 };
  const metrics = [x, y];
  return {
    now, snap: { latest: date, isDemo: false, metrics, watchlist: new Set([symbol]),
      metricsMap: new Map(metrics.map(v => [v.symbol,v])) },
    book: { id: 'default', capital: 50000, positions: [] },
    plans: [plan], bo: new Map([[y.symbol, { pro: true, high: 99, pauseHigh: 101, pauseLow: 96 }]]),
    groups: { latest: date, sectors: [{ name: 'Finance', rank: 4, rank_change_1w: 2, memberSyms: [symbol] }] },
    picks: { session_date: date, data_status: 'FRESH', market_regime: { label: 'Strong' } },
    events: { checked_at_utc: new Date(now - 60000).toISOString(), events: [] }
  };
}

test('Closed sessions, exclusions, no samples, no lookahead and stale joins', () => {
  const i = input(), r = B.makeReport(i);
  assert.equal(r.current, true);
  assert.equal(r.rows[0].stage, 'Ready');
  assert.equal(r.rows[1].pivot, 101);
  assert.equal(r.rows[1].stop, 96);
  assert.deepEqual(r.shortlist, ['RALLY']);
  assert.equal(r.rows[0].sector.move, 2);
  i.groups.latest = '2026-12-23';
  i.picks.session_date = '2026-12-23';
  assert.equal(B.makeReport(i).regime, null);
  assert.equal(B.makeReport(i).rows[0].sector, null);
  i.snap.metrics[0].excluded = true;
  assert.equal(B.makeReport(i).rows[0].stage, 'Check data');
  assert.equal(B.makeReport(i).rows[0].alerts, false);
  i.snap.isDemo = true;
  assert.equal(B.makeReport(i).current, false);
  assert.deepEqual(B.makeReport(i).shortlist, []);
  i.snap.isDemo = false;
  i.now = Date.parse('2026-12-28T10:30Z');
  assert.equal(B.makeReport(i).current, false);
});

test('Plan levels stay fixed across scans, failed close, extension, expiration, pass and book isolation', () => {
  const i = input(), x = i.snap.metrics[0];
  x.pivot = 120; x.close = 101; x.rvol = 1.8;
  const initial = B.makeReport(i);
  assert.equal(initial.rows[0].stage, 'Triggered');
  assert.equal(initial.rows[0].pivot, 100);
  i.previous = B.checkpoint(initial);
  i.previous.session = '2026-12-23';
  x.close = 99;
  assert.equal(B.makeReport(i).rows[0].stage, 'Failed');
  assert.equal(B.makeReport(i).changes[0].from, 'Triggered');
  x.close = 103;
  assert.equal(B.makeReport(i).rows[0].stage, 'Extended');
  i.plans = [{...plan, until: '2026-12-27'}];
  assert.equal(B.makeReport(i).rows[0].stage, 'Expired');
  i.plans = [plan, { ...plan, pass: true }];
  assert.equal(B.makeReport(i).rows[0].stage, 'Passed');
  i.book.id = 'other';
  assert.equal(B.makeReport(i).rows[0].planned, false);
  i.picks.market_regime.label = 'Weak';
  assert.deepEqual(B.makeReport(i).shortlist, []);
});

test('Open heat includes a profitable trailing stop, unavailable or breached stops keep risk unknown', () => {
  const i = input();
  const p = { symbol, entry: 80, stop: 90, qty: 100 };
  i.book.positions.push(p);
  const risk = () => B.portfolio(i.book, i.snap, now);
  assert.equal(risk().known, 900);
  const size = B.budgetSize(risk(), 100, 95, 0.5, B.defaults);
  assert(size > 0 && size < 50);
  assert(B.preview(risk(), 100, 95, size, B.defaults).loss <= 250);
  assert.equal(risk().pct, 1.8);
  assert.equal(B.preview(risk(), 100, 95, 350, B.defaults).verdict, 'Over heat limit');
  assert.equal(B.preview(risk(), 100, 95, 440, B.defaults).verdict, 'Over capital');
  assert.equal(B.preview(risk(), 100, 100, 1, B.defaults), null);
  p.stop = 99;
  assert.equal(risk().breached, 1);
  p.stop = 0;
  assert.equal(risk().pct, null);
  assert.equal(B.budgetSize(risk(), 100, 95, 1, B.defaults), 0);
  assert.equal(B.preview(risk(), 100, 95, 1, B.defaults).verdict, 'Unknown risk');
  p.stop = 90; i.snap.metrics[0].stale = true;
  assert.equal(risk().pct, null);
  assert.equal(B.budgetSize(risk(), 100, 95, 1, B.defaults), 0);
  assert.equal(risk().positions[0].mark, null);
});

test('Neither stale, future, undated nor out-of-hours quotes generate alerts', () => {
  const r = B.makeReport(input()), row = r.rows[0], ticks = {};
  for (const timestamp of [0, null, now + 1, now - 360001, NaN]) {
    assert.equal(B.observe(r, row, { price: 100, timestamp }, ticks, now), null);
  }
  assert.equal(B.quoteStatus({ price: 100, timestamp: now - 90001, source: 'broker' }, now).valid, false);
  assert.equal(B.marketOpen(Date.parse('2026-12-25T05:00:00Z')), false);
  assert.equal(B.marketOpen(Date.parse('2026-12-28T10:01:00Z')), false);
  assert.equal(B.observe(r, {...row, until:'2026-12-27'}, { price:100, timestamp:now }, ticks, now), null);
  assert.deepEqual(ticks, {});
  const tick = (price, minute) => {
    const timestamp = now + minute * 60000;
    return B.observe(r, row, {price,timestamp}, ticks, timestamp)?.event;
  };
  assert.equal(tick(99, 0), 'Approaching entry');
  assert.equal(tick(101, 1), 'Crossed entry');
  assert.equal(tick(101, 1), undefined);
  assert.equal(tick(90, 0), undefined);
  assert.equal(tick(101, 16), 'Observed above entry');
  assert.equal(tick(101, 21), undefined);
  assert.equal(tick(101, 26), undefined);
  assert.match(tick(101, 31), /15m/);
  assert.equal(tick(99, 32), 'Back below entry');
  assert.equal(tick(101, 33), 'Reclaimed entry');
  assert.equal(tick(104, 34), 'Above maximum entry');
  assert.equal(tick(93, 35), 'Plan invalidated');
  assert.equal(tick(101, 36), undefined);
  assert.equal(row.close, 99);
});

test('Broker cycles use a prior plan and estimated net results, never double count a plan', () => {
  const t = { start: '2026-12-28T11:00:00', symbol, qty:20, avg:103, net:110, fills:[{ symbol }] };
  const result = B.reconcile({closed:[t,t,{...t, symbol:'XYZ'}],open:[],unknown:[]}, [plan]);
  assert.equal(result.matched, 1);
  assert.equal(result.unmatched, 2);
  assert.equal(result.chased, 1);
  assert.equal(result.groups[0].avgR, 1.1);
  for (const bad of [{...plan, saved:'2026-12-28T11:01:00'}, {...plan, pass:true}, {...plan,qty:1}]) {
    assert.equal(B.reconcile({closed:[t],open:[],unknown:[]}, [bad]).matched, 0);
  }
});

test('Read-only MCP screen handles event uncertainty, risk limits, stale exports and unknown tools', async () => {
  const i = input();
  const a = { setups: ['VCP','3BO Pro'], watchOnly: true, minRS: 85, maxGap: 3, excludeResults7d: true, risingSector:true, fitsRisk:true };
  const scan = async () => (await runTool('scan_setups', a, B.makeReport(i), now)).data;
  assert.equal((await scan()).matches, 1);
  i.book.positions.push({symbol:'BAD',entry:10,qty:100});
  assert.equal((await scan()).matches, 0);
  i.book.positions = [];
  i.events.events = [{ symbol, date: '2026-12-31', title:'Board meeting', summary:'Financial results' }];
  assert.equal((await scan()).matches, 0);
  i.events = null;
  await assert.rejects(scan, /event feed/);
  const report = B.makeReport(i);
  await assert.rejects(runTool('scan_setups', {}, report, now + 86400000), /Stale/);
  await assert.rejects(runTool('place_order', {}, report, now), /Unknown tool/);
  await assert.rejects(runTool('get_stock', {symbol:'../../secrets'}, report, now), /invalid arguments/);
  await assert.rejects(runTool('portfolio_risk', {entry:100,stop:101,qty:1}, report, now), /stop below entry/);
  await assert.rejects(runTool('live_quote', {symbol}, report, now), /Unknown tool/);
});

test('Market Lab SSE uses dated ticks only and the bridge is limited to one origin and route', async () => {
  const r = B.makeReport(input()), ticks = {}, quotes = {}, hits = [];
  const rows = new Map([[symbol, r.rows[0]]]);
  const data = { [symbol]:[100,90,120,90,95,20000,now/1000], OTHER:[200,0,0,0,0,0,now/1000] };
  const original = global.fetch;
  try {
    global.fetch = async url => {
      if (url.endsWith('status')) return Response.json({mode:'test',has_keys:true,state:'live'});
      assert.equal(url,'http://127.0.0.1:8810/api/rt/stream');
      return new Response(': ping\n\ndata: ' + JSON.stringify(data) + '\n\n', {headers:{'content-type':'text/event-stream'}});
    };
    await consume(batch => accept(r, rows, batch, quotes, ticks, now, hit => hits.push(hit)));
  } finally { global.fetch = original; }
  assert.deepEqual(Object.keys(quotes),[symbol]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].source,'broker');
  const server = serveQuotes(() => quotes);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const get = (origin, path='/quotes', host='127.0.0.1:8844') => new Promise((resolve,reject) => {
      http.get({ hostname:'127.0.0.1', port:server.address().port, path, headers:{origin,host} }, res => {
        let data=''; res.on('data', chunk => data+=chunk);
        res.on('end', () => resolve({status:res.statusCode,data,headers:res.headers}));
      }).on('error',reject);
    });
    const origin='https://breakoutcharts18-source.github.io';
    assert.equal((await get('https://example.org')).status,403);
    assert.equal((await get(origin,'/settings')).status,404);
    assert.equal((await get(origin,'/quotes','example.org')).status,403);
    const ok = await get(origin);
    assert.equal(ok.status,200);
    assert.equal(ok.headers['access-control-allow-origin'],origin);
    assert.deepEqual(JSON.parse(ok.data).quotes,quotes);
  } finally { server.close(); }
});
