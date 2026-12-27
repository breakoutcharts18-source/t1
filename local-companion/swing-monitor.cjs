#!/usr/bin/env node
/* Private observer for Market Lab's existing SSE stream. Never reads broker settings. */
'use strict';
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { readReport, freshness } = require('./swing-mcp.cjs');
const board = require('../scripts/swing_board.js');
const broker = 'http://127.0.0.1:8810/api/rt/';
const host = '127.0.0.1';
const port = 8844;
const site = 'https://breakoutcharts18-source.github.io';

// Outbound notifications are disabled unless the operator explicitly selects --telegram.
async function deliver(hit, telegram) {
  const text = `T1 · ${hit.symbol} · ${hit.event} · ₹${hit.price} · ${hit.time} IST`;
  console.log(text);
  if (!telegram) return;
  try {
    const r = await fetch('https://api.telegram.org/bot' + process.env.T1_BOT_TOKEN + '/sendMessage', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.T1_CHAT_ID, text })
    });
    if (!r.ok || !(await r.json()).ok) throw Error();
  } catch { console.error('Telegram delivery failed. Check your private bot configuration.'); }
}

function accept(snapshot, rows, batch, quotes, ticks, now, onAlert) {
  if (!snapshot || !freshness(snapshot, now).current || !board.marketOpen(now)) return;
  for (const [symbol, record] of Object.entries(batch)) {
    const r = rows.get(symbol);
    if (!r || !Array.isArray(record) || !Number.isFinite(record[6])) continue;
    const q = { price: record[0], timestamp: record[6] * 1000, source: 'broker' };
    if (!board.quoteStatus(q, now).valid || quotes[symbol]?.timestamp >= q.timestamp) continue;
    quotes[symbol] = q;
    const hit = board.observe(snapshot, r, q, ticks, now);
    if (hit) onAlert(hit);
  }
}

function serveQuotes(getQuotes) {
  return http.createServer((req, res) => {
    const origin = req.headers.origin;
    const deny = code => { res.writeHead(code); res.end(); };
    if (req.headers.host !== host + ':' + port || (origin && origin !== site) ||
        (!origin && req.headers['sec-fetch-site'] === 'cross-site')) return deny(403);
    if (req.url !== '/quotes') return deny(404);
    if (!['GET','OPTIONS'].includes(req.method)) return deny(405);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (origin === site) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') return deny(204);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ schema: 't1-broker-v1', quotes: getQuotes() }));
  });
}

async function consume(onBatch) {
  const controller = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 25000);
  };
  arm();
  const request = path => fetch(broker + path, { signal: controller.signal, redirect: 'error' });
  try {
    const status = await (await request('status')).json();
    if (status.mode === 'free' || !status.has_keys || status.state !== 'live') throw Error('Waiting for broker');
    const response = await request('stream');
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw Error('Stream unavailable');
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      arm();
      buffer += chunk;
      if (buffer.length > 4000000) throw Error('Unexpected response');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) if (line.startsWith('data:')) onBatch(JSON.parse(line.slice(5)));
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function monitor(file, bridge, telegram) {
  if (!file || (telegram && (!process.env.T1_CHAT_ID || !process.env.T1_BOT_TOKEN))) {
    console.error('Usage: node swing-monitor.cjs <snapshot> [--bridge] [--telegram]. Telegram needs T1_CHAT_ID and T1_BOT_TOKEN.');
    process.exitCode = 1; return;
  }
  let snapshot, rows = new Map(), ticks = {}, quotes = Object.create(null), status = '';
  const message = text => { if (text !== status) console.error(status = text); };
  function reload() {
    try {
      const next = readReport(file);
      if (!freshness(next, Date.now()).current) throw Error();
      if (next.asOf === snapshot?.asOf && snapshot.day === board.day(Date.now())) return;
      const day = board.day(Date.now());
      rows = new Map(next.rows.filter(r => r.held || (r.alerts && r.until >= day)).map(r => [r.symbol, r]));
      if (snapshot?.day !== day) ticks = {};
      quotes = Object.create(null);
      snapshot = { ...next, day };
      message(`Watching ${rows.size} symbols from ${next.session}. Waiting for dated broker observations.`);
    } catch {
      snapshot = null;
      rows.clear();
      quotes = Object.create(null);
      message('Paused. Replace the missing, stale or invalid snapshot with a current T1 export.');
    }
  }
  reload();
  setInterval(reload, 15000);
  if (bridge) {
    const server = serveQuotes(() => Object.fromEntries(Object.entries(quotes).filter(([, q]) => board.quoteStatus(q).valid)));
    server.on('error', () => { console.error('Cannot start local bridge. Check port 8844.'); process.exit(1); });
    server.listen(port, host, () => console.error('Quote-only bridge on 127.0.0.1:8844 for T1 Pages and local clients.'));
  }
  for (;;) {
    if (!snapshot || !rows.size || !board.marketOpen(Date.now())) { await sleep(5000); continue; }
    try {
      await consume(batch => {
        accept(snapshot, rows, batch, quotes, ticks, Date.now(), hit => deliver(hit, telegram));
        if (Object.keys(quotes).length) message('Receiving broker observations. No orders are sent.');
      });
    } catch { /* Do not log upstream messages or credentials. */ }
    quotes = Object.create(null);
    message('Broker stream unavailable. Check Market Lab and broker login. Retrying in 10 seconds.');
    await sleep(10000);
  }
}
if (require.main === module) monitor(process.argv[2], process.argv.includes('--bridge'), process.argv.includes('--telegram'));
module.exports = { accept, serveQuotes, consume };
