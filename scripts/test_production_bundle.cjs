'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const htmlPath = process.argv[2] || '_site/index.html';
const assetDir = process.argv[3] || '_site/scripts';
const html = fs.readFileSync(htmlPath, 'utf8');
const htmlBytes = Buffer.byteLength(html);
assert(htmlBytes < 2_500_000, 'Production HTML exceeds 2.5 MB: ' + htmlBytes);
assert(!html.includes('const mcFull={'), 'Large third-party metrics object must not be embedded in HTML');
assert(html.includes('let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};'), 'A small empty metrics placeholder should replace the embedded snapshot');
assert(!html.includes('eod-personal-consent-v2'), 'Legacy personal-sync implementation must not ship');
assert(html.includes('breakouts-server-radar-v1'), 'Production HTML must include the server EOD sync client');
assert(html.includes('id="mcapitalData">{}</script>'), 'The old multi-megabyte event blob must be replaced by an empty lazy container');
assert(!html.includes('id="fiiOwnershipData"'), 'Quarterly ownership history must not be duplicated inline; the FII panel loads it on demand');
assert(!html.includes('src="./scripts/company_encyclopedia.js"'), 'Company encyclopedia must be lazy-loaded once by the application shell');

const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
let inlineBytes = 0;
for (const [, attrs, body] of scripts) {
  inlineBytes += Buffer.byteLength(body);
  if (attrs.includes('data-bc-mod=')) {
    assert(attrs.includes('defer'), 'Upgrade modules must be deferred');
    const src = (attrs.match(/src=["']([^"']+)["']/) || [])[1];
    assert(src, 'Upgrade module must be an external cacheable asset');
    const rel = src.startsWith('./') ? src.slice(2) : src;
    assert(fs.existsSync(path.join(path.dirname(htmlPath), rel)), 'Missing production module: ' + rel);
  }
}
assert(inlineBytes < 1_500_000, 'Inline JavaScript/JSON exceeds 1.5 MB: ' + inlineBytes);

const upgrade = fs.readFileSync(path.join(assetDir, 'upgrade_core.js'), 'utf8');
assert(upgrade.includes('function getFiiOwnershipSnapshot()'), 'Production fundamentals cache fix is missing');
const css = html.match(/<style id="bcUpgradeCss">([\s\S]*?)<\/style>/);
assert(css && Buffer.byteLength(css[1]) < 140_000, 'Upgrade CSS must remain within the inline style budget');

console.log('Production bundle budget passed:', {
  htmlKiB: Math.round(htmlBytes / 1024),
  inlineKiB: Math.round(inlineBytes / 1024),
  upgradeModules: scripts.filter(([, attrs]) => attrs.includes('data-bc-mod=')).length,
});
