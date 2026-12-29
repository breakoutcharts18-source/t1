'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rd = require('./research_deck.js');

// 1. Period normalization & formatting
assert.equal(rd.periodKey('2026-9-30'), '2026-09-30');
assert.equal(rd.periodKey('Sep 2026'), '2026-09');
assert.equal(rd.formatPeriodShort('2026-09-30'), 'Sep 26');
assert.equal(rd.formatPeriodShort('2025-03-31'), 'Mar 25');

// 2. YoY calculation with positive-base guard
assert.ok(Math.abs(rd.yoyPct(143, 100) - 43) < 1e-9);
assert.ok(Number.isNaN(rd.yoyPct(100, 0)), 'zero base must yield NaN');
assert.ok(Number.isNaN(rd.yoyPct(100, -50)), 'negative base must yield NaN');
assert.ok(Number.isNaN(rd.yoyPct(null, 100)), 'null current must yield NaN');

// 3. Quarterly merge, deduplication & metrics
const mergedQ = rd.dedupeQuarters(
  {
    period_end: '2026-09-30',
    quarter: { rev: 529, op: 142, pat: 79.2, eps: 4.05, opm: 26.8 },
    quarterly_history: [
      { e: '2025-09-30', rev: 370, op: 108, pat: 44.1, eps: 2.25 },
      { e: '2026-06-30', rev: 480, op: 128, pat: 61.0, eps: 3.10 },
      { e: '2026-03-31', rev: null, op: 112, pat: -12.5, eps: -0.6 },
    ],
  },
  [['2025-09-30', 370, 44.1, 2.25, 108, 29.2]],
  [['2026-09-30', 500, 70, 3.5, 130, 26.0]],
);
assert.equal(mergedQ.length, 4);
assert.equal(mergedQ[3].rev, 529, 'latest statement quarter must override lower-priority baseline');
const qMetrics = rd.computeQuarterlyMetrics(mergedQ, 12);
assert.equal(qMetrics.length, 4);
const revM = qMetrics.find(m => m.key === 'rev');
assert.equal(revM.latest, 529);
assert.ok(Math.abs(revM.yoy - ((529 / 370 - 1) * 100)) < 1e-6);
const epsM = qMetrics.find(m => m.key === 'eps');
assert.equal(epsM.latest, 4.05);
assert.ok(Math.abs(epsM.yoy - 80) < 1e-6);

// 4. SVG spark bars: omits null points, handles negative values, escapes labels, no NaN
const svg = rd.renderSparkBarsSvg(revM.points, 'Revenue <test>', 'cr');
assert.equal((svg.match(/<rect /g) || []).length, 3, 'null revenue quarter must be omitted instead of drawn as zero');
assert.ok(svg.includes('aria-label="Revenue &lt;test&gt; quarterly trend"'));
assert.ok(!/NaN/.test(svg), 'SVG coordinates must never contain NaN');
const patSvg = rd.renderSparkBarsSvg(qMetrics.find(m => m.key === 'pat').points, 'PAT', 'cr');
assert.ok(patSvg.includes('var(--bc-neg)'), 'negative PAT bar must use negative semantic color');
assert.equal(rd.renderSparkBarsSvg([{ short: 'Q1', value: null }], 'Empty', 'cr'), '');

// 5. Ownership normalization, deduplication & deterministic signal chips
const hDeduped = rd.dedupeHoldings([
  ['2026-09-30,40.13,12.11,8.26,39.50'], // legacy CSV-in-first-cell shape
  ['2026-09-30', 40.13, 12.11, 8.26, 39.50, null, null, null, '2026-10-18', 6.40, ''],
  ['2026-06-30', 40.13, 11.38, 8.05, 40.44, null, null, null, '2026-07-19', 6.10, ''],
  ['2026-03-31', 40.13, 11.00, 7.90, 40.97, null, null, null, '2026-04-17', 5.95, ''],
]);
assert.equal(hDeduped.length, 3);
assert.equal(hDeduped[0][9], 6.4, 'richer row with mutual_funds must win duplicate period');

const chipsWithPledge = rd.computeOwnershipSignals(hDeduped, ['2026-12-18', 4.9, 1.9]);
assert.ok(chipsWithPledge.some(c => /FIIs up 2Q running/.test(c.text) && c.tone === 'pos'));
assert.ok(chipsWithPledge.some(c => /DIIs up 2Q running/.test(c.text) && c.tone === 'pos'));
assert.ok(chipsWithPledge.some(c => /Pledged: 4\.90% of promoter shares/.test(c.text)));

const chipsNoPledge = rd.computeOwnershipSignals(hDeduped, null);
assert.ok(!chipsNoPledge.some(c => /pledge/i.test(c.text)), 'missing pledge must never be coerced to 0%');

// 6. Concall digest & URL allowlist
assert.equal(rd.extractConcallDigest([]), null);
const rev40 = 'a'.repeat(40);
assert.equal(rd.safeSummaryRawUrl(`https://raw.githubusercontent.com/prasoonvj-del/concalls/${rev40}/summaries/foo/bar.md`), `https://raw.githubusercontent.com/prasoonvj-del/concalls/${rev40}/summaries/foo/bar.md`);
assert.equal(rd.safeSummaryRawUrl('https://raw.githubusercontent.com/prasoonvj-del/concalls/main/summaries/foo/bar.md'), '', 'branch ref must be rejected');
assert.equal(rd.safeSummaryUrl('https://evil.example/summaries/foo.md'), '');

const v2Digest = rd.extractConcallDigest([
  {
    date: '2026-11-05',
    period: 'Q2 FY27',
    pdf: 'https://www.bseindia.com/xml-data/corpfiling/AttachLive/01234567-89ab-cdef-0123-456789abcdef.pdf',
    report: {
      sha: 'deadbeef',
      ai: {
        version: 2,
        source_sha256: 'deadbeef',
        generated_at: '2026-11-06T00:00:00Z',
        tone: 'constructive',
        summary: 'Revenue rose 35% YoY with steady EBITDA margin.',
        growth_drivers: [{ text: 'CDMO and peptides drove expansion.', page: 4, figures_verified: true }],
        guidance: [{ text: 'Margin expected near 28%.', page: 7, figures_verified: false }],
      },
    },
  },
], rev40);
assert.equal(v2Digest.period, 'Q2 FY27');
assert.equal(v2Digest.tone, 'constructive');
assert.equal(v2Digest.unverifiedCount, 1);
assert.equal(v2Digest.sections.length, 2);
assert.equal(v2Digest.sections[0].items[0].page, 4);

const mismatchedSha = rd.extractConcallDigest([
  {
    date: '2026-11-05',
    period: 'Q2 FY27',
    pdf: 'https://www.bseindia.com/xml-data/corpfiling/AttachLive/01234567-89ab-cdef-0123-456789abcdef.pdf',
    report: { sha: 'newsha', ai: { version: 2, source_sha256: 'oldsha', summary: 'Should be ignored' } },
  },
]);
assert.equal(mismatchedSha.summary, '', 'AI digest with mismatched source SHA must be ignored');

// 6b. Markdown summary parser (external published concall summaries)
const parsedMd = rd.parseConcallMarkdown(`---
symbol: LAURUSLABS
quarter: Q2 FY27
---
# Laurus Labs Q2 FY27 Concall
Date: 2026-11-03

## Executive Summary
Revenue rose **33.5% YoY** with [strong CDMO execution](https://example.com) and <b>improved margins</b>.
- CDMO share expanded materially on commercial ramp-up.
- Management reiterated steady second-half delivery.

## Growth Drivers
- New peptide capacity commissioned on schedule.
- ARV volumes stayed stable across tender markets.

## Financial Metrics
| Metric | Value | Note |
| --- | --- | --- |
| EBITDA Margin | 26.8% | Up YoY |
| Net Debt | Rs 2,140 Cr | Lower QoQ |

## Guidance
- FY27 capex guided near Rs 900 Cr.

## Risks
- Customer launch phasing may shift quarterly revenue.

## Extra Section
- Should be capped at 4 sections total.

## Disclaimer
Do not include disclaimer text.

## Sources
- https://example.com/should-not-appear
`);
assert.equal(parsedMd.summary, 'Revenue rose 33.5% YoY with strong CDMO execution and improved margins.');
assert.equal(parsedMd.sections.length, 4, 'sections must be capped at 4');
assert.ok(!parsedMd.summary.includes('**') && !parsedMd.summary.includes('<b>') && !parsedMd.summary.includes('https://'), 'inline markdown and HTML must be stripped');
assert.equal(parsedMd.sections[0].label, 'Executive Summary');
assert.ok(parsedMd.sections.some(s => s.label === 'Growth Drivers' && /peptide capacity/.test(s.items[0].text)));
assert.ok(parsedMd.sections.some(s => s.label === 'Financial Metrics' && /EBITDA Margin: 26\.8%: Up YoY/.test(s.items[0].text)));
assert.ok(!parsedMd.sections.some(s => /disclaimer|sources/i.test(s.label)), 'disclaimer/sources sections must be skipped');

const flatParsed = rd.parseConcallMarkdown('- First meaningful bullet point for fallback.\n- Second meaningful bullet point for details.');
assert.equal(flatParsed.summary, 'First meaningful bullet point for fallback.');
assert.equal(flatParsed.sections.length, 1);
assert.equal(flatParsed.sections[0].label, 'Key points');

assert.deepEqual(rd.parseConcallMarkdown(''), { summary: '', sections: [] });
assert.deepEqual(rd.parseConcallMarkdown('---\na: 1\n---\n'), { summary: '', sections: [] });

// 7. Bundler registration & execution order check
const bundler = fs.readFileSync(path.join(__dirname, 'build_app.mjs'), 'utf8');
assert.equal(bundler.split("'scripts/research_deck.js'").length, 2, 'research_deck.js must appear once in build_app.mjs');
assert.ok(
  bundler.indexOf("'scripts/smart_money.js'") < bundler.indexOf("'scripts/research_deck.js'"),
  'research_deck.js must run after smart_money.js so it inserts above Smart Money Structure',
);

console.log('Research Deck tests passed.');
