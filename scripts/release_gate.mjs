#!/usr/bin/env node
// Single-command staging release gate orchestrator for T1.
// Runs builds, bundle security/IP gate, unit/integration/Telegram/Worker tests, and emits JSON evidence.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outJson = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : '';
const py = fs.existsSync('/tmp/t1-venv/bin/python') ? '/tmp/t1-venv/bin/python' : 'python3';
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 't1-gate-'));
const results = [];

function step(name, cmd, args) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 8 * 1024 * 1024});
  const ok = r.status === 0;
  const tail = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-4).join(' | ');
  results.push({name, ok, exit: r.status, ms: Date.now() - t0, summary: tail.slice(0, 260)});
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name} (${Date.now() - t0}ms)${ok ? '' : ' :: ' + tail.slice(0, 200)}`);
  return ok;
}

try {
  step('build_eod', 'node', ['scripts/build_app.mjs', stage, '--mode', 'eod']);
  step('check_public_bundle', 'node', ['scripts/check_public_bundle.mjs', stage]);
  step('test_yahoo_proxy', 'node', ['--test', 'scripts/test_yahoo_proxy.mjs']);
  step('test_telegram_validation', 'node', ['--test', 'scripts/test_telegram_validation.mjs']);
  step('test_paper', 'node', ['--test', 'scripts/test_paper.mjs']);
  step('test_intraday', 'node', ['--test', 'scripts/test_intraday.cjs']);
  step('test_production_reliability_js', 'node', ['scripts/test_production_reliability.cjs']);
  step('test_upgrade_sw_polish', 'node', ['-e', "for(const f of ['./scripts/test_upgrade.cjs','./scripts/test_sw_cache.cjs','./scripts/test_terminal_polish.cjs']) require(f);"]);
  step('test_production_reliability_py', py, ['-m', 'unittest', 'scripts/test_production_reliability.py', '-v']);
  step('test_fetch_live_yahoo', py, ['scripts/test_fetch_live_yahoo.py']);
  step('test_nse_health', py, ['scripts/test_nse_health.py']);
  step('test_production_data_audit', py, ['scripts/test_production_data_audit.py']);
  step('test_radar_sources', py, ['scripts/test_radar_sources.py']);
  step('paper_probe_readonly', 'node', ['scripts/paper/run.mjs', '--probe']);

  const passed = results.filter(x => x.ok).length;
  const failed = results.length - passed;
  const report = {
    schema: 't1-release-gate-v1',
    checkedAt: new Date().toISOString(),
    python: py,
    passed,
    failed,
    gatePassed: failed === 0,
    steps: results,
  };
  if (outJson) {
    fs.mkdirSync(path.dirname(path.resolve(outJson)), {recursive: true});
    fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  }
  console.log(`\nRELEASE GATE: ${report.gatePassed ? 'PASS' : 'FAIL'} (${passed}/${results.length} steps passed)`);
  if (failed > 0) process.exitCode = 1;
} finally {
  fs.rmSync(stage, {recursive: true, force: true});
}
