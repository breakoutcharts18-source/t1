#!/usr/bin/env node
// Release gate: verify built public _site/ contains zero private source files, secrets,
// or unexpanded placeholders, and emit an IP-exposure burn-down inventory for Phase 2.
import fs from 'node:fs';
import path from 'node:path';

const siteDir = path.resolve(process.argv[2] || '_site');
const outJson = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : '';

if (!fs.existsSync(siteDir)) {
  console.error(`ERROR: site directory not found: ${siteDir}`);
  process.exit(1);
}

const FORBIDDEN_PATHS = [
  /^studies\//i,
  /^validation\//i,
  /^local-companion\//i,
  /^workers\//i,
  /^research\//i,
  /^\.git\//i,
  /^_review\//i,
  /^_sources\//i,
  /^alpha\/(?!reports\/)/i,
  /(^|\/)\.env(\.|$)/i,
  /\.(py|pyc|pem|key|parquet|duckdb|sqlite|db)$/i,
  /(^|\/)(settings|secrets)\.json$/i,
  /(^|\/)t1-private.*\.json$/i,
  /(^|\/)(eod-raw-input|eod-input|nse-security-master)\.json$/i,
];

const SECRET_PATTERNS = [
  {name: 'github_pat', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/},
  {name: 'aws_key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/},
  {name: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/},
  {name: 'private_key_pem', re: /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/},
  {name: 'telegram_bot_token', re: /\b\d{8,12}:AA[A-Za-z0-9_-]{30,}\b/},
];

// Proprietary modules currently bundled in browser JS (tracked for Phase 2 private-backend migration).
const PROPRIETARY_BUNDLED_MODULES = [
  'aplus_screener.js',
  'intelligence_engine.js',
  'core/indicators.js',
  'regime_engine.js',
  'market_health_engine.js',
  'red_flags.js',
  'false_breakout_engine.js',
  'lab_costs.js',
  'entry_monitor.js',
  'intraday_engine.js',
  'genesis_2x.js',
  'swing_lab_engine.js',
  'forward_matches.js',
];

function walk(dir, base = dir, acc = []) {
  for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, base, acc);
    else acc.push({rel: path.relative(base, full).replace(/\\/g, '/'), full, size: fs.statSync(full).size});
  }
  return acc;
}

const files = walk(siteDir);
const forbiddenHits = [];
const secretHits = [];
const placeholderHits = [];
const exposedModules = [];
let assetBytes = 0;
let dataBytes = 0;

for (const f of files) {
  if (f.rel.startsWith('assets/')) assetBytes += f.size;
  if (f.rel.startsWith('data/') || f.rel.startsWith('eod/')) dataBytes += f.size;
  if (FORBIDDEN_PATHS.some(re => re.test(f.rel))) forbiddenHits.push(f.rel);
  const scanText = /\.(html|js|mjs|cjs|css|json|webmanifest|txt)$/i.test(f.rel) && f.size <= 5_000_000;
  if (!scanText) continue;
  const text = fs.readFileSync(f.full, 'utf8');
  for (const sp of SECRET_PATTERNS) {
    if (sp.re.test(text)) secretHits.push({file: f.rel, pattern: sp.name});
  }
  if (f.rel === 'sw.js' && /__BC_(CACHE_VERSION|PRECACHE_LIST)__/.test(text)) {
    placeholderHits.push(f.rel);
  }
  if (f.rel.startsWith('assets/') && f.rel.endsWith('.js')) {
    for (const mod of PROPRIETARY_BUNDLED_MODULES) {
      if (text.includes(`=== scripts/${mod} ===`) || text.includes(`=== ${mod} ===`)) {
        exposedModules.push({module: mod, bundle: f.rel});
      }
    }
  }
}

const report = {
  schema: 't1-public-bundle-audit-v1',
  checkedAt: new Date().toISOString(),
  siteDir,
  fileCount: files.length,
  assetBytes,
  dataBytes,
  forbiddenHits,
  secretHits,
  placeholderHits,
  phase2ProprietaryModulesInClientJs: exposedModules,
  gatePassed: forbiddenHits.length === 0 && secretHits.length === 0 && placeholderHits.length === 0,
};

if (outJson) {
  fs.mkdirSync(path.dirname(path.resolve(outJson)), {recursive: true});
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
}

console.log(`Public bundle gate: ${report.gatePassed ? 'PASS' : 'FAIL'} (files=${report.fileCount}, assets=${(assetBytes/1e6).toFixed(2)}MB, forbidden=${forbiddenHits.length}, secrets=${secretHits.length}, placeholders=${placeholderHits.length}, phase2_client_modules=${exposedModules.length})`);
if (!report.gatePassed) {
  console.error(JSON.stringify({forbiddenHits, secretHits, placeholderHits}, null, 2));
  process.exit(1);
}
