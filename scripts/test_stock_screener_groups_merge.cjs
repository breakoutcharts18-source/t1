const assert = require('node:assert/strict');
const G = require('./groups_engine.js');
const fs = require('node:fs');

const base = {
  count: 1,
  sectors: ['Existing sector'],
  groups: ['Existing group'],
  subIndustries: ['Existing sub-industry'],
  map: {
    EXISTING: [0, 0, 0, 'Existing Co', 'INE000000001', 'XNSE'],
  },
};
const payload = {
  count: 3,
  source: { repository: 'xang1234/stock-screener', revision: 'test-rev' },
  companies: [
    { symbol: 'NEWCO.BO', exchange: 'XBOM', company_name: 'New Co BSE', isin: 'INE000000002', sector: 'Industrials', group: 'Engineering', sub_industry: 'Capital Goods' },
    { symbol: 'NEWCO.NS', exchange: 'XNSE', company_name: 'New Co NSE', isin: 'INE000000002', sector: 'Industrials', group: 'Engineering', sub_industry: 'Capital Goods' },
    { symbol: 'EXISTING.NS', exchange: 'XNSE', company_name: 'Changed Existing Name', isin: 'INE000000099', sector: 'Changed', group: 'Changed', sub_industry: 'Changed' },
  ],
};
const merged = G.mergeCompanyMaster(base, payload);
assert.equal(merged.map.EXISTING[3], 'Existing Co', 'existing T1 taxonomy must not be overwritten');
assert.equal(merged.map.NEWCO[3], 'New Co NSE', 'NSE listing must win over BSE duplicate');
assert.equal(merged.map.NEWCO[4], 'INE000000002');
assert.equal(merged.sectors.includes('Industrials'), true);
assert.equal(merged.groups.includes('Engineering'), true);
assert.equal(merged.subIndustries.includes('Capital Goods'), true);
assert.equal(merged.companyMaster.added, 1);
assert.equal(merged.count, 2);
const t1Taxonomy = JSON.parse(fs.readFileSync('data/india-taxonomy.json', 'utf8'));
assert.deepEqual(t1Taxonomy.map.RAJMET, [0, 9, 128, 'Rajnandini Metal', 'INE00KV01022', 'XNSE']);
assert.equal(t1Taxonomy.overrides.RAJMET.group, 'Copper & Specialty Metallurgy');
assert.match(t1Taxonomy.overrides.RAJMET.source, /NSE Integrated Filing/);
console.log('Stock Screener company master merge and T1 override tests passed.');
