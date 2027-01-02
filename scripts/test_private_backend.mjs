import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { createProjectionServer } from './private_backend_server.mjs';

function makeTempProjections() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1-pb-test-'));
  fs.writeFileSync(path.join(dir, 'public-radar.json'), JSON.stringify({
    schema: 't1-public-radar-v1', version: '0123456789abcdef01234567', latest: '2027-01-01',
    count: 1, metrics: [{ symbol: 'RELIANCE', date: '2027-01-01', close: 1230, n: 274, name: 'Reliance', industry: 'Energy', setupTags: ['HELD'] }],
  }));
  fs.writeFileSync(path.join(dir, 'public-market-health.json'), JSON.stringify({
    schema: 't1-public-market-health-v1', latest: '2027-01-01', healthScore: 42, exposurePosture: 'SELECTIVE',
  }));
  return dir;
}

test('private projection server enforces CORS, timing-safe auth, ETag 304, and nosniff', async () => {
  const dir = makeTempProjections();
  const { server } = createProjectionServer({ projectionDir: dir, authToken: 'unit-test-secret-token' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    // Health
    const h = await fetch(`${base}/health`);
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
    const hj = await h.json();
    assert.equal(hj.loadedCount, 2);

    // Disallowed origin rejected
    const bad = await fetch(`${base}/api/v1/radar`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(bad.status, 403);

    // Allowed origin + ETag 304
    const r1 = await fetch(`${base}/api/v1/radar`, { headers: { Origin: 'https://breakoutcharts18-source.github.io' } });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('access-control-allow-origin'), 'https://breakoutcharts18-source.github.io');
    const etag = r1.headers.get('etag');
    assert.ok(etag);
    const body1 = await r1.json();
    assert.equal(body1.metrics[0].symbol, 'RELIANCE');

    const r2 = await fetch(`${base}/api/v1/radar`, { headers: { 'If-None-Match': etag } });
    assert.equal(r2.status, 304);

    // Unauthorized reload rejected
    const unauth = await fetch(`${base}/internal/reload`, { method: 'POST' });
    assert.equal(unauth.status, 401);
    const wrong = await fetch(`${base}/internal/reload`, { method: 'POST', headers: { Authorization: 'Bearer wrong' } });
    assert.equal(wrong.status, 401);

    // Authorized reload succeeds
    const authOk = await fetch(`${base}/internal/reload`, { method: 'POST', headers: { Authorization: 'Bearer unit-test-secret-token' } });
    assert.equal(authOk.status, 200);
    assert.equal((await authOk.json()).ok, true);

    // Atomic reload failure recovery: corrupt JSON must preserve prior valid cache
    fs.writeFileSync(path.join(dir, 'public-radar.json'), '{CORRUPT_JSON');
    const badReload = await fetch(`${base}/internal/reload`, { method: 'POST', headers: { Authorization: 'Bearer unit-test-secret-token' } });
    assert.equal(badReload.status, 500);
    const stillGood = await fetch(`${base}/api/v1/radar`);
    assert.equal(stillGood.status, 200);
    assert.equal((await stillGood.json()).metrics[0].symbol, 'RELIANCE');

    // Restricted-key leak must fail reload and preserve prior valid cache
    fs.writeFileSync(path.join(dir, 'public-radar.json'), JSON.stringify({ latest: '2027-01-01', weights: { x: 1 } }));
    const leakReload = await fetch(`${base}/internal/reload`, { method: 'POST', headers: { Authorization: 'Bearer unit-test-secret-token' } });
    assert.equal(leakReload.status, 500);
    const stillGood2 = await fetch(`${base}/api/v1/radar`);
    assert.equal(stillGood2.status, 200);
    assert.equal((await stillGood2.json()).metrics[0].symbol, 'RELIANCE');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('private projection server enforces per-IP rate limiting with 429 Retry-After', async () => {
  const dir = makeTempProjections();
  const { server } = createProjectionServer({ projectionDir: dir, authToken: 't', rateLimitPerMin: 3 });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const limited = await fetch(`${base}/health`);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('public_projection_adapter handles 304, rejects leaked restricted keys, and falls back to stale cache', async () => {
  const store = new Map();
  const ctx = {
    window: {
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
      },
    },
    AbortSignal,
    Date,
    Map,
    Set,
    JSON,
    console,
  };
  const src = fs.readFileSync('scripts/core/public_projection_adapter.js', 'utf8');
  vm.runInNewContext(src, ctx);
  const A = ctx.window.T1PublicProjection;

  const okRes = await A.fetchProjection('radar', 'https://api.test/v1/radar', {
    fetch: async () => ({ ok: true, status: 200, headers: new Headers({ ETag: '"abc123"' }), json: async () => ({ latest: '2027-01-01', metrics: [] }) }),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.freshness, 'eod');

  // 304 reuses cached payload
  const nmRes = await A.fetchProjection('radar', 'https://api.test/v1/radar', {
    fetch: async (_url, init) => {
      assert.equal(init.headers['If-None-Match'], '"abc123"');
      return { ok: false, status: 304, headers: new Headers() };
    },
  });
  assert.equal(nmRes.ok, true);
  assert.equal(nmRes.notModified, true);

  // Leaked restricted key rejected and falls back to last valid snapshot as stale
  const leakRes = await A.fetchProjection('radar', 'https://api.test/v1/radar', {
    fetch: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ latest: '2027-01-01', weights: { a: 0.6 } }) }),
  });
  assert.equal(leakRes.ok, false);
  assert.equal(leakRes.fromCache, true);
  assert.equal(leakRes.freshness, 'stale');
  assert.match(leakRes.error, /restricted metadata key/);
});
