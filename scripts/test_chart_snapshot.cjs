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

// 6. Bundler registration & execution order (must load after research_deck.js)
const bundler = fs.readFileSync(path.join(__dirname, 'build_app.mjs'), 'utf8');
assert.equal(bundler.split("'scripts/chart_snapshot.js'").length, 2, 'chart_snapshot.js must appear once in build_app.mjs');
assert.ok(
  bundler.indexOf("'scripts/research_deck.js'") < bundler.indexOf("'scripts/chart_snapshot.js'"),
  'chart_snapshot.js must load after research_deck.js',
);

// 7. Size is independent of device pixel ratio and the live chart aspect ratio.
const approved = snap.computeCardLayout({ holdingRows: 5, chipRows: 1 });
assert.deepEqual([approved.width * 2, approved.height * 2], [2400, 2478]);
assert.deepEqual([chartL.width * 2, chartL.height * 2], [2400, 1588]);
assert.equal(approved.chartH, 446);
assert.equal(chartL.chartH, 567);
assert.equal(approved.innerW - 12, 1140);
assert.equal(approved.holdingY + approved.holdingH, approved.researchTopY + approved.topRowH);
assert.equal(approved.topRowH, 364);
assert.equal(midL.holdingH, 0);
assert.equal(snap.computeCardLayout({hasResearch:false}).height, chartL.height);
for (const hasStats of [true, false]) {
  for (const hasDesc of [true, false]) {
    for (const chipRows of [0, 1, 2]) {
      const card = snap.computeCardLayout({hasStats, hasDesc, chipRows, holdingRows:5});
      assert.ok(card.researchTopY >= card.statsY + card.statsH);
      assert.ok(card.holdingH >= 73 + chipRows * 24 + 5 * 22.5);
      assert.equal(card.researchBottomY, card.holdingY + card.holdingH + card.gap);
      assert.equal(card.footerY + card.footerH, card.height);
    }
  }
}

// 8. No false zeroes for missing data, including a missing latest quarter.
const scale = snap.barScale([{value:-20},{value:10},{value:null}], 10, 100);
assert.equal(scale.zero, 40);
assert.equal(scale.at(-20), 100);
assert.equal(scale.at(10), 10);
assert.equal(scale.last, 1);
assert.equal(snap.barScale([{value:null}], 0, 67), null);
assert.equal(snap.barScale([{value:0}], 0, 67).zero, 67);
assert.equal(snap.barScale([{value:-2}], 0, 67).zero, 0);
assert.equal(snap.barScale([{value:2}], 0, 67).zero, 67);

// 9. Measured labels, including an unbroken long word, stay inside the card.
const measure = { measureText: s => ({width:Array.from(s).length}) };
assert.equal(snap.fitText(measure, 'Quarterly results', 10), 'Quarterly…');
assert.deepEqual(snap.wrapLines(measure, 'one two three', 7, 2), ['one two', 'three']);
assert.deepEqual(snap.wrapLines(measure, 'verylongname other details', 6, 2), ['veryl…', 'other…']);
assert.deepEqual(snap.wrapLines(measure, null, 40, 3), []);

console.log('Chart snapshot tests passed.');
