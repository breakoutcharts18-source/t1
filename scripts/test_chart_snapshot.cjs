'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const snap = require('./chart_snapshot.js');

// 1. Filename sanitization
assert.equal(snap.safeFilename('NGLFINE', '2026-12-24', '1D'), 'nglfine-2026-12-24-1d.png');
assert.equal(snap.safeFilename('M&M / bad', 'not-a-date', '1W'), 'm-m-bad-eod-1w.png');
assert.equal(snap.safeFilename('', '', ''), 'chart-eod-1d.png');

// 2. Truncation
assert.equal(snap.truncateText('Hello world', 20), 'Hello world');
assert.equal(snap.truncateText('A very long company description string', 12).endsWith('…'), true);
assert.equal(snap.truncateText('A   b\n  c', 20), 'A b c');

// 3. Theme palette resolution (dark & light fallbacks + CSS override)
const dark = snap.resolveThemePalette(() => '', true);
const light = snap.resolveThemePalette(() => '', false);
assert.equal(dark.bg, '#0f131a');
assert.equal(light.bg, '#f6f6f7');
const custom = snap.resolveThemePalette(name => (name === '--bc-pos' ? '#123456' : ''), true);
assert.equal(custom.pos, '#123456');

// 4. Semantic % tone
assert.equal(snap.changeTone('+4.50%', dark).fg, dark.pos);
assert.equal(snap.changeTone('−2.10%', dark).fg, dark.neg);
assert.equal(snap.changeTone('-0.35%', dark).fg, dark.neg);
assert.equal(snap.changeTone('—', dark).fg, dark.ink2);

// 5. Layout heights across modes
const fullL = snap.computeCardLayout({ mode: 'full', hasStats: true, hasResearch: true, includeBottom: true, hasDesc: true, chipRows: 2, holdingRows: 5 });
const midL = snap.computeCardLayout({ mode: 'full', hasStats: true, hasResearch: true, includeBottom: false });
const chartL = snap.computeCardLayout({ mode: 'chart', hasStats: true, hasResearch: true, includeBottom: true });
assert.ok(fullL.height > midL.height && midL.height > chartL.height, 'full > mid > chart heights required');
assert.ok(fullL.researchBottomY > fullL.researchTopY + fullL.topRowH - 1, 'bottom row must never overlap top row');
assert.ok(fullL.footerY > fullL.researchBottomY + fullL.bottomRowH - 1, 'footer must sit below bottom row');
assert.equal(chartL.researchTopY, 0);
assert.equal(chartL.researchBottomY, 0);
const tallDigestL = snap.computeCardLayout({ mode: 'full', hasStats: true, hasResearch: true, includeBottom: true, chipRows: 1, holdingRows: 4, digestH: 310 });
assert.equal(tallDigestL.bottomRowH, 310, 'bottomRowH must expand to fit tall concall digest');
assert.ok(tallDigestL.footerY >= tallDigestL.researchBottomY + tallDigestL.bottomRowH, 'footer must stay below expanded digest card');

// 6. Asset registration & execution order (must load after research_deck.js)
const upgradePy = fs.readFileSync(path.join(__dirname, 'apply_upgrade.py'), 'utf8');
assert.equal(upgradePy.split("'chart_snapshot.js'").length, 2, 'chart_snapshot.js must appear once in ASSETS_JS');
assert.ok(
  upgradePy.indexOf("'research_deck.js'") < upgradePy.indexOf("'chart_snapshot.js'"),
  'chart_snapshot.js must load after research_deck.js',
);

console.log('Chart snapshot tests passed.');
