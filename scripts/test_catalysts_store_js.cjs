'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cat = require('./catalysts_store.js');

// 1. Fiscal quarter (April–March)
assert.equal(cat.fiscalQuarter('2026-04-01'), 'Q1 FY27');
assert.equal(cat.fiscalQuarter('2026-09-30'), 'Q2 FY27');
assert.equal(cat.fiscalQuarter('2026-12-29'), 'Q3 FY27');
assert.equal(cat.fiscalQuarter('2027-03-31'), 'Q4 FY27');
assert.equal(cat.fiscalQuarter('invalid'), 'Unknown quarter');

// 2. URL allowlists block http / evil hosts / credentials
assert.ok(cat.safeUrl('https://nsearchives.nseindia.com/corporate/TCS.pdf'));
assert.ok(cat.safeUrl('https://www.bseindia.com/xml-data/corpfiling/AttachHis/abc.pdf'));
assert.equal(cat.safeUrl('http://nsearchives.nseindia.com/corporate/TCS.pdf'), '');
assert.equal(cat.safeUrl('https://evil.example/TCS.pdf'), '');
assert.equal(cat.safeUrl('https://user:pw@www.nseindia.com/TCS.pdf'), '');
assert.equal(cat.safeManualUrl('javascript:alert(1)'), '');
assert.ok(cat.safeManualUrl('https://company.example/press-release.pdf'));

// 3. Manual CSV parser (quoted commas, missing time remains null, rejects bad rows)
const csv = [
  'symbol,date,time_ist,exchange,category,headline,summary,url',
  'TCS,2026-11-05,16:40,NSE,order_win,"Large deal, Europe","Multi-year contract",https://nsearchives.nseindia.com/corporate/TCS_DEAL.pdf',
  'TCS,2026-11-06,,MANUAL,external_shock,"US visa fee change","Policy shock note",',
  'BAD!,2026-11-06,,NSE,results,Invalid symbol,,',
  'TCS,2026-99-99,,NSE,results,Invalid date,,',
].join('\n');
const parsed = cat.parseManualCsv(csv);
assert.equal(parsed.events.length, 2);
assert.equal(parsed.errors.length, 2);
assert.equal(parsed.events[0].headline, 'Large deal, Europe');
assert.equal(parsed.events[0].time_ist, '16:40:00');
assert.equal(parsed.events[0].fiscal_quarter, 'Q3 FY27');
assert.equal(parsed.events[1].time_ist, null);
assert.equal(parsed.events[1].group, 'external');
assert.equal(parsed.events[1].manual, true);

// 4. Merging and grouping by quarter newest first
const ci = [{ event_id: 'E1', symbol: 'TCS', date_ist: '2026-07-15', time_ist: '16:00:00', fiscal_quarter: 'Q1 FY27', headline: 'Q1' }];
const merged = cat.mergeCompanyEvents(ci, parsed.events, 'TCS');
assert.equal(merged.length, 3);
const grouped = cat.groupByQuarter(merged);
assert.deepEqual(grouped.map(x => x[0]), ['Q3 FY27', 'Q1 FY27']);
assert.equal(grouped[0][1].length, 2);

// 5. Wiring checks (build_app.mjs, upgrade_shell.js backup keys, research_hub.js tab)
const root = path.resolve(__dirname, '..');
assert.match(fs.readFileSync(path.join(root, 'scripts/build_app.mjs'), 'utf8'), /'scripts\/catalysts_store\.js'/);
const shell = fs.readFileSync(path.join(root, 'scripts/upgrade_shell.js'), 'utf8');
for (const k of [cat.MANUAL_KEY, cat.NOTES_KEY, cat.LAST_VISIT_KEY]) {
  assert.ok(shell.includes(`'${k}'`), `BACKUP_KEYS missing ${k}`);
}
const hub = fs.readFileSync(path.join(root, 'scripts/research_hub.js'), 'utf8');
assert.ok(hub.includes('data-ddsub="catalysts"'));
assert.ok(hub.includes('window.BCCatalysts?.renderCompanyTab'));
assert.ok(hub.includes('window.BCCatalysts?.bindCompanyTab'));

// 6. SVG reaction chart & #events / alerts / mobile calendar wiring
const svg = cat.renderReactionSvg([
  ['2026-10-14', 100, 100, 1000, 0],
  ['2026-10-15', 106.5, 100.8, 3500, 1],
  ['2026-10-16', 107.2, 101.0, 2100, 0],
], 'peer_basket');
assert.ok(svg.includes('<svg') && svg.includes('Peer basket') && svg.includes('Event (2026-10-15)'));
const desks = fs.readFileSync(path.join(root, 'scripts/intel_desks.js'), 'utf8');
assert.ok(desks.includes('ev-mobile-dots') && desks.includes('New Since Last Visit') && desks.includes('Unexplained Moves'));
const alerts = fs.readFileSync(path.join(root, 'scripts/alerts_briefing.js'), 'utf8');
assert.ok(alerts.includes('catalyst_reacted') && alerts.includes('unexplained_move') && alerts.includes('filing_overdue'));
const sebi = JSON.parse(fs.readFileSync(path.join(root, 'data/sebi-rules.json'), 'utf8'));
assert.equal(sebi.schema, 't1-sebi-rules-v1');
assert.ok(sebi.filing_rules.results_q1_q3.offset === 45 && sebi.filing_rules.results_q4_fy.offset === 60);
assert.equal(sebi.trading_holidays_2027.includes('2027-03-10'), true);
assert.equal(sebi.trading_holidays_2027.includes('2027-10-29'), true);
assert.equal(sebi.trading_holidays_2027.includes('2027-02-19'), false);

// 7. Audit regression checks: port block, deterministic CSV IDs, dedup, deep links & UI layout
assert.equal(cat.safeManualUrl('https://company.example:8443/press.pdf'), '');
const parsed2 = cat.parseManualCsv(csv);
assert.equal(parsed.events[0].event_id, parsed2.events[0].event_id);
const dupManual = [{ ...ci[0], event_id: 'MAN-DUP-1', manual: true, primary_url: null }];
const deduped = cat.mergeCompanyEvents(ci, dupManual, 'TCS');
assert.equal(deduped.length, 1);
assert.equal(typeof cat.retryLoad, 'function');
assert.equal(typeof cat.requestOpen, 'function');
assert.equal(typeof cat.peekPendingOpen, 'function');
cat.requestOpen('tcs', 'EV-123', 'timeline');
assert.equal(cat.peekPendingOpen('TCS'), true);
assert.equal(cat.peekPendingOpen('INFY'), false);

const storeSrc = fs.readFileSync(path.join(root, 'scripts/catalysts_store.js'), 'utf8');
assert.ok(storeSrc.includes('cat-sources-details'));
assert.ok(storeSrc.includes('cat-svg-legend'));
assert.ok(storeSrc.includes('Original XBRL / Filing ↗'));
assert.ok(hub.includes('peekPendingOpen') && hub.includes('syncCtxToCompany'));
const css = fs.readFileSync(path.join(root, 'scripts/upgrade.css'), 'utf8');
assert.ok(css.includes('#hubView:not([hidden])') && css.includes('#bcMobileSyncDock'));

console.log('test_catalysts_store_js.cjs passed');
