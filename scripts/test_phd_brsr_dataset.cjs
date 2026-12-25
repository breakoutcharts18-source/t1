const assert = require('node:assert/strict');
const fs = require('node:fs');

const file = process.argv[2];
if (!file) throw new Error('Expected path to a checked-out BRSR source file');
global.window = {};
require('../ui/core/data_adapter.js');
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const normalized = global.window.T1Data.normalizePhdBRSR(payload, '3MINDIA');
assert.ok(normalized, 'actual provider BRSR file must pass the production normalizer');
assert.equal(normalized.symbol, '3MINDIA');
assert.equal(normalized.meta.license, 'CC BY 4.0');
assert.equal(normalized.meta.sourceRevision, '51a6909436220536e7aedf91bcf1d3624b80776c');
assert.ok(Object.keys(normalized.years).length >= 1, 'at least one financial year must be present');
assert.ok(Object.values(normalized.years).some(sections => Object.values(sections).some(tables => tables.length > 0)),
  'at least one disclosure table must be present');
assert.ok(normalized.meta.sourceUrl.endsWith('/data/c/3MINDIA.json'));
console.log('Validated actual pinned BRSR source:', normalized.symbol, Object.keys(normalized.years), 'years');
