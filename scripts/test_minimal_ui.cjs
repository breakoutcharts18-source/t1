'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const dossier=fs.readFileSync('scripts/company_encyclopedia.js','utf8');
const studio=fs.readFileSync('scripts/studio.css','utf8');
assert(dossier.includes("tab.textContent = 'Company dossier'"));
assert(dossier.includes('data-jump="F"'));
assert(dossier.includes('data-jump="O"'));
assert(dossier.includes('data-jump="Q"'));
assert(dossier.includes('target.open = true'));
assert(dossier.includes('Search financials, ownership, filings'));
const upgrade=fs.readFileSync('scripts/upgrade.css','utf8');
assert(upgrade.includes('.smr-summary-strip'));
assert(upgrade.includes('.smr-presets .bc-btn.sm.active'));
assert(upgrade.includes('.smr-detail'));
assert(upgrade.includes('@media(max-width:760px)'));

console.log('Minimal company dossier navigation and responsive scanner styling verified.');
