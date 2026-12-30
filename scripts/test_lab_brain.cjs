#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load real upstream engines into globalThis before lab_brain & entry_monitor
globalThis.BCLabCosts = require('./lab_costs.js');
globalThis.BCInstitutional = require('./institutional_engine.js');
globalThis.BCTradePlanner = require('./trade_planner_engine.js');
const LB = require('./lab_brain.js');
const EM = require('./entry_monitor.js');

const ROOT = path.resolve(__dirname, '..');

// 1. sectorMatches
assert.equal(LB.sectorMatches('Financial Services', 'Banks'), true);
assert.equal(LB.sectorMatches('Information Technology', 'IT - Software'), true);
assert.equal(LB.sectorMatches('Capital Goods', 'Aerospace & Defence'), true);
assert.equal(LB.sectorMatches('Metals & Mining', 'Information Technology'), false);

// 2. getDealsAgg (real BCInstitutional deduplication & intraday flip removal)
const dealRows = [
  { date: '2026-12-10', symbol: 'ALPHA', investor: 'Fund One', side: 'buy', quantity: 100000, price: 500, valueCr: 5, exchange: 'NSE', dealType: 'Block' },
  // Cross-exchange mirror duplicate (should be deduped)
  { date: '2026-12-10', symbol: 'ALPHA', investor: 'Fund One', side: 'buy', quantity: 100000, price: 500, valueCr: 5, exchange: 'BSE', dealType: 'Block' },
  // Intraday flip (equal buy & sell by same client on same day -> net 0)
  { date: '2026-12-11', symbol: 'ALPHA', investor: 'HFT Flip', side: 'buy', quantity: 200000, price: 500, valueCr: 10, exchange: 'NSE', dealType: 'Bulk' },
  { date: '2026-12-11', symbol: 'ALPHA', investor: 'HFT Flip', side: 'sell', quantity: 200000, price: 500, valueCr: 10, exchange: 'NSE', dealType: 'Bulk' },
  // Directional buy on second day (repeated buyer)
  { date: '2026-12-12', symbol: 'ALPHA', investor: 'Fund One', side: 'buy', quantity: 200000, price: 500, valueCr: 10, exchange: 'NSE', dealType: 'Block' },
  // Directional net sell on BETA
  { date: '2026-12-12', symbol: 'BETA', investor: 'Exit Fund', side: 'sell', quantity: 300000, price: 400, valueCr: 12, exchange: 'NSE', dealType: 'Bulk' },
  // Out-of-window stale deal (>30d)
  { date: '2026-09-01', symbol: 'BETA', investor: 'Old Buyer', side: 'buy', quantity: 500000, price: 400, valueCr: 20, exchange: 'NSE', dealType: 'Block' },
];
const dealsAgg = LB.getDealsAgg(dealRows, 30, '2026-12-18');
assert.equal(dealsAgg.mirroredRemoved, 1, 'cross-exchange mirror should be removed');
assert.equal(dealsAgg.bySymbol.get('ALPHA').netDirectionalCr, 15, 'flip should net to 0; mirrored dupe removed');
assert.equal(dealsAgg.bySymbol.get('ALPHA').sameDayFlipVolumeCr, 20, 'flip volume should be recorded');
assert.equal(dealsAgg.bySymbol.get('ALPHA').repeatedBuyers.length, 1, 'Fund One bought on 2 days');
assert.equal(dealsAgg.bySymbol.get('BETA').netDirectionalCr, -12, 'stale deal outside 30d window excluded');
assert.equal(dealsAgg.topBuys[0].symbol, 'ALPHA');
assert.equal(dealsAgg.topSells[0].symbol, 'BETA');

// 3. computeMarketWeather — Strong vs Weak vs High VIX + rrgGroups/rrgSectors + FPI + missing honesty
const mockAnalogues = {
  base_rate_by_regime: {
    Strong: { n: 1251, hit_20_60d: 42.0, hit_50_120d: 14.2, hit_100_252d: 5.1, med_ret_60d: 6.5, med_mae_60d: -7.2 },
    Weak: { n: 537, hit_20_60d: 26.0, hit_50_120d: 7.0, hit_100_252d: 2.0, med_ret_60d: -3.2, med_mae_60d: -14.5 },
  },
  by_setup_regime: {
    'DELIV_ACCUM|Strong': { n: 500, hit_20_60d: 55.0, hit_50_120d: 21.0, hit_100_252d: 8.5, med_ret_60d: 11.2, med_mae_60d: -6.5, fail_5d_pct: 18 },
    'TIGHT10|Strong': { n: 400, hit_20_60d: 48.0, hit_50_120d: 17.0, hit_100_252d: 6.0, med_ret_60d: 8.1, med_mae_60d: -4.2, fail_5d_pct: 22 },
    'INSIDE_BAR|Strong': { n: 350, hit_20_60d: 33.0, hit_50_120d: 10.0, hit_100_252d: 3.1, med_ret_60d: 2.1, med_mae_60d: -8.0, fail_5d_pct: 31 },
  },
};
const mockFpi = {
  latest_period: '2026-12-15',
  rollups: {
    fortnight: { rows: [{ sector: 'Capital Goods', net_cr: 2450, share_pct: 12.1 }] },
    '3m': { rows: [{ sector: 'Capital Goods', net_cr: 8100, share_pct: 11.8 }, { sector: 'Financial Services', net_cr: 4200, share_pct: 30.2 }] },
  },
};
const mockGroups = {
  rrgGroups: [{ name: 'Aerospace & Defence', sector: 'Capital Goods', quadrant: 'Leading', avgRs: 88.5 }],
  rrgSectors: [{ name: 'Financial Services', sector: 'Financial Services', quadrant: 'Lagging', avgRs: 39.0 }],
};
const mockTax = {
  sectors: ['Capital Goods', 'Information Technology'],
  map: {
    ALPHA: [0, 0, 0],
    BETA: [1, 0, 0],
  },
};
const strongPicks = {
  session_date: '2026-12-18',
  market_regime: { label: 'Strong', pct_abv20: 60, pct_abv50: 65, pct_abv200: 58, chg_abv20_5d_pp: 1.5, med_ret21_pct: 2.5, med_ret5_pct: 0.4 },
  sectors: { improving: [{ name: 'Capital Goods', medianSalesGrowth: 24.5 }] },
};
const wStrong = LB.computeMarketWeather({
  picks: strongPicks,
  analogues: mockAnalogues,
  fpiSectors: mockFpi,
  fiiDii: { rows: [] },
  groups: mockGroups,
  taxonomy: mockTax,
  dealsRows: dealRows,
  benchmark: { indiaVix: { last: 14.2, band: 'Low' } },
});
assert.equal(wStrong.stance, 'FULL OFFENSE');
assert.equal(wStrong.exposureCapPct, 100);
assert.equal(wStrong.maxSlots, 10);
assert.equal(wStrong.riskPerTradePct, 1.0);
assert.equal(wStrong.allowNewEntries, true);
assert.equal(wStrong.vix, 14.2);
assert.equal(wStrong.vixBand, 'Low');
assert.equal(wStrong.fiiNet5d, null, 'missing FII data must stay null');
assert.equal(wStrong.bestSetups[0].setup, 'DELIV_ACCUM');
assert.equal(wStrong.bestSetups[0].lift, 13.0);
assert.equal(wStrong.grpLeaders.length, 1, 'rrgGroups Leading should be picked, Lagging excluded');
assert.equal(wStrong.topThemes[0].name, 'Capital Goods', 'triple-checked theme should rank first');
assert.ok(wStrong.topThemes[0].signals.some(s => s.includes('RRG Leading')), 'RRG Leading signal should attach');
assert.ok(wStrong.topThemes[0].signals.some(s => s.includes('Deals')), 'sector block deal signal should attach');

const wWeak = LB.computeMarketWeather({
  picks: { ...strongPicks, market_regime: { label: 'Weak', pct_abv20: 18, pct_abv50: 20, pct_abv200: 25, chg_abv20_5d_pp: -6 } },
  analogues: mockAnalogues,
  benchmark: {},
});
assert.equal(wWeak.stance, 'DEFENSIVE · CASH');
assert.equal(wWeak.exposureCapPct, 0);
assert.equal(wWeak.allowNewEntries, false);
assert.equal(wWeak.vix, null, 'missing India VIX must stay null');

const wVix = LB.computeMarketWeather({
  picks: strongPicks,
  analogues: mockAnalogues,
  benchmark: { indiaVix: { last: 25.4, band: 'High' } },
});
assert.equal(wVix.stance, 'ELEVATED VIX · CAUTION');
assert.equal(wVix.exposureCapPct, 25);
assert.equal(wVix.maxSlots, 3);
assert.equal(wVix.riskPerTradePct, 0.35);

// 4. enrichStock (CLEAN vs TRAP RISK, events array & baseline map, bare board meeting ignored)
const eventsArr = [
  { symbol: 'RESCO', date: '2026-12-21', tags: ['results'], title: 'Board meeting', summary: 'Quarterly financial results' },
  { symbol: 'DIVCO', date: '2026-12-21', tags: ['dividend'], title: 'Board meeting', summary: 'Interim dividend consideration' },
];
const ctx = { weather: wStrong, dealsAgg, taxonomy: mockTax, events: eventsArr, picksMetaMap: new Map() };

const cleanEnr = LB.enrichStock('ALPHA', {
  deliv20: 56.2,
  delivDelta: 4.5,
  turnCr: 42,
  riskPct: 5.5,
  pivot: 500,
  stop: 472.5,
  close: 503,
}, ctx);
assert.equal(cleanEnr.trapLevel, 'CLEAN');
assert.equal(cleanEnr.resultsBlackout, false);
assert.equal(cleanEnr.dealNetCr, 15);
assert.ok(cleanEnr.fpiMatch && cleanEnr.grpMatch, 'ALPHA should match Capital Goods FPI + RRG');
assert.ok(cleanEnr.positives.length >= 4);

const resEnr = LB.enrichStock('RESCO', { pivot: 100, stop: 95, close: 100, turnCr: 20 }, ctx);
assert.equal(resEnr.resultsBlackout, true);
assert.equal(resEnr.resultsSoon.days, 3);
assert.equal(resEnr.trapLevel, 'TRAP RISK');

const divEnr = LB.enrichStock('DIVCO', { pivot: 100, stop: 95, close: 100, turnCr: 20 }, ctx);
assert.equal(divEnr.resultsBlackout, false, 'non-results board meeting should not trigger blackout');
assert.equal(divEnr.trapLevel, 'CLEAN');

// Baseline object map event shape
const baseMapEnr = LB.enrichStock('MAPCO', { pivot: 100, stop: 95, close: 100, turnCr: 20 }, {
  ...ctx,
  events: { MAPCO: [['2026-12-20', ['financial_results'], 'Q3 FY27 unaudited financial results', '', 'Board meeting']] },
});
assert.equal(baseMapEnr.resultsBlackout, true);
assert.equal(baseMapEnr.resultsSoon.days, 2);

const trapEnr = LB.enrichStock('BETA', {
  deliv20: 28,
  delivDelta: -5.2,
  turnCr: 2.1,
  riskPct: 12.5,
  pivot: 400,
  stop: 350,
  close: 425,
}, ctx);
assert.equal(trapEnr.trapLevel, 'TRAP RISK');
assert.ok(trapEnr.trapFlags.length >= 4);

// 5. evaluateAutoTradeDecision (sizing + statutory charges + all branches)
const decAuto = LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 472.5, close: 503 }, cleanEnr, wStrong, { capital: 1000000, slotsFree: 5 });
assert.equal(decAuto.decision, 'AUTO_ENTER');
assert.equal(decAuto.canonicalState, 'PENDING_NEXT_OPEN');
assert.equal(decAuto.label, 'PENDING NEXT OPEN');
assert.ok(decAuto.sizing && decAuto.sizing.qty > 0);
assert.ok(decAuto.sizing.estCharges > 0, 'estCharges should use real BCTradePlanner.estimateDeliveryCharges({ buyVal, sellVal })');
assert.ok(decAuto.sizing.positionVal <= 100000, 'slot cap at 100% / 10 slots = ₹1,00,000');

assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 100, stop: 95 }, resEnr, wStrong, { slotsFree: 5 }).decision, 'SKIP_BLOCKED');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 472.5 }, cleanEnr, wWeak, { slotsFree: 0 }).decision, 'SKIP_BLOCKED');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 400, stop: 350 }, trapEnr, wStrong, { slotsFree: 5 }).decision, 'SKIP_BLOCKED');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'READY', pivot: 500, stop: 472.5, alreadyOpen: true }, cleanEnr, wStrong, { slotsFree: 5 }).decision, 'ALREADY_OPEN');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 472.5 }, cleanEnr, wStrong, { slotsFree: 0 }).decision, 'WAIT_SLOT');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'READY', pivot: 500, stop: 472.5 }, cleanEnr, wStrong, { slotsFree: 5 }).decision, 'ARMED_TRIGGER');

assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 472.5 }, cleanEnr, wStrong, { slotsFree: 5, sectorOpenCount: 3, maxPerSector: 3 }).decision, 'WAIT_SECTOR');

// 5b. lookupAnalogue (aliases + unknown returns null)
const anTight = LB.lookupAnalogue('ALPHA-TIGHT10', 'Strong', mockAnalogues);
assert.ok(anTight && anTight.setup === 'TIGHT10' && anTight.lift === 6.0);
assert.equal(LB.lookupAnalogue('NON_EXISTENT_XYZ', 'Strong', mockAnalogues), null);

// 5c. synthesizeMarketBrief (flow quadrant, early warning, distributionWatch)
const wDeteriorating = LB.computeMarketWeather({
  picks: { ...strongPicks, market_regime: { label: 'Mixed', pct_abv20: 40, pct_abv50: 46, pct_abv200: 50, chg_abv20_5d_pp: -9.5 } },
  analogues: mockAnalogues,
  fiiDii: { rows: [{ date: '2026-12-18', fii_net_cr: -1500, dii_net_cr: 2200 }] },
  dealsRows: dealRows,
  benchmark: {},
});
const briefDet = LB.synthesizeMarketBrief(wDeteriorating);
assert.match(briefDet.regimeShift, /Early Warning.*-9\.5 pp/);
assert.match(briefDet.flowNarrative, /Domestic Absorption/);
assert.equal(briefDet.distributionWatch[0].symbol, 'BETA');

// 5d. buildStockThesis (high alignment + Devil's Advocate contradictions + playbook)
const cleanThesis = LB.buildStockThesis('ALPHA', { setup: 'ALPHA-TIGHT10', pivot: 500, stop: 472.5, close: 503, riskPct: 5.5 }, cleanEnr, decAuto, wStrong, mockAnalogues);
assert.equal(cleanThesis.verdictTone, 'pos');
assert.match(cleanThesis.playbook, /paper size \d+ sh/i);
assert.match(cleanThesis.whyNow, /TIGHT10/);
const trapThesis = LB.buildStockThesis('BETA', { setup: 'DELIV_ACCUM', pivot: 400, stop: 350, close: 425, riskPct: 12.5 }, trapEnr, { decision: 'AUTO_ENTER', blockReasons: [], sizing: null }, wStrong, mockAnalogues);
assert.ok(trapThesis.devilsAdvocate.some(x => x.includes('Smart-money conflict')), 'should flag chart vs net deal selling');
assert.ok(trapThesis.devilsAdvocate.some(x => x.includes('Chase risk')), 'should flag extended entry');

// 5e. computeCrossLabBrief
const clBrief = LB.computeCrossLabBrief({
  combined: [
    { symbol: 'ALPHA', alpha: { entered: true }, swing: { entered: true }, bothEntered: true, bothPresent: true },
    { symbol: 'BETA', alpha: { entered: true }, swing: null, bothEntered: false, bothPresent: false },
  ],
}, { ...ctx, weather: wStrong });
assert.deepEqual(clBrief.dualEntered, ['ALPHA']);
assert.ok(clBrief.divergenceAlerts.some(x => x.includes('BETA') && x.includes('selling')));
assert.equal(clBrief.sectorCounts['Capital Goods'], 1);

// 6. syncAlphaPaperLedger gating integration (clean enters with sizing; blocked logged in skipped; unloaded defers)
const prevPaper = { open: [], closed: [], skipped: [] };
const alphaItems = [
  { symbol: 'ALPHA', setup: 'TIGHT10', entered: true, status: 'ENTERED_EOD', close: 503, pivot: 500, stop: 472.5, riskPct: 5.5, lanes: ['High Confluence'] },
  { symbol: 'RESCO', setup: 'TIGHT10', entered: true, status: 'ENTERED_EOD', close: 100, pivot: 100, stop: 95, riskPct: 5.0, lanes: ['Technical Alpha'] },
];
const deferred = EM.syncAlphaPaperLedger(strongPicks, alphaItems, prevPaper, () => null, () => null, { brainCtx: { ...ctx, loaded: false } });
assert.equal(deferred.ledger.open.length, 0, 'unloaded brain context defers live/EOD auto-entries');
assert.equal(deferred.ledger.pending.length, 0);
const gated = EM.syncAlphaPaperLedger(strongPicks, alphaItems, prevPaper, () => null, () => null, { brainCtx: { ...ctx, loaded: true } });
assert.equal(gated.ledger.open.length, 0, 'close-confirmed signal must NOT book directly as filled open at signal close');
assert.equal(gated.ledger.pending.length, 1);
assert.equal(gated.ledger.pending[0].symbol, 'ALPHA');
assert.equal(gated.ledger.pending[0].state, 'PENDING_NEXT_OPEN');
assert.ok(gated.ledger.pending[0].qty > 0);
assert.ok(gated.ledger.pending[0].estCharges > 0);
assert.equal(gated.ledger.pending[0].sector, 'Capital Goods');
assert.equal(gated.ledger.skipped.length, 1);
assert.equal(gated.ledger.skipped[0].symbol, 'RESCO');
assert.match(gated.ledger.skipped[0].reason, /Results blackout/);

// 7. HTML rendering smoke checks (no undefined/NaN, distinct panels)
const weatherHtml = LB.renderMarketWeatherHTML(wStrong, { id: 'alphaWeather' });
const briefHtml = LB.renderAnalystBriefHTML(briefDet, clBrief, { id: 'alphaAnalystBrief' });
const thesisHtml = LB.renderThesisBlockHTML(cleanThesis);
const tacHtml = LB.renderTacticalGateHTML(wStrong, { id: 'swingTacGate', mktUpNow: true });
const badgesHtml = LB.renderBrainBadgesHTML(cleanEnr, decAuto);
for (const html of [weatherHtml, briefHtml, thesisHtml, tacHtml, badgesHtml]) {
  assert.ok(html && html.length > 40);
  assert.ok(!html.includes('NaN') && !html.includes('undefined'), 'HTML must not contain NaN or undefined');
}
assert.ok(weatherHtml.includes('id="alphaWeather"') && weatherHtml.includes('Triple-Check Theme Rotation') && weatherHtml.includes('data-lb-stock="ALPHA"') && weatherHtml.includes('is-sell'));
assert.ok(briefHtml.includes('id="alphaAnalystBrief"') && briefHtml.includes('Domestic Absorption') && briefHtml.includes('Active Conflict Alerts'));
assert.ok(thesisHtml.includes('Playbook:') && thesisHtml.includes('TIGHT10'));
assert.ok(tacHtml.includes('id="swingTacGate"') && tacHtml.includes('TACTICAL REGIME GATE') && tacHtml.includes('lb-tac-read') && !tacHtml.includes('Triple-Check Theme Rotation'));
assert.ok(badgesHtml.includes('PENDING NEXT OPEN') && badgesHtml.includes('CLEAN') && badgesHtml.includes('Deals +₹15 cr'));

// 7b. Visible third-party site name hygiene across EOD trading surfaces
const cleanFiles = [
  'scripts/entry_monitor.js',
  'scripts/portfolio_desk.js',
  'scripts/eod_client.js',
  'scripts/intel_desks.js',
  'scripts/today_desk.js',
  'scripts/research_hub.js',
  'scripts/alpha_view.js',
  'scripts/swing_lab_view.js',
  'scripts/lab_brain.js',
];
for (const rel of cleanFiles) {
  const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(!txt.includes('Delayed Yahoo quote'), `${rel} must not leak Yahoo quote tooltip`);
  assert.ok(!txt.includes('delayed Yahoo quotes'), `${rel} must not leak Yahoo quote note`);
  assert.ok(!txt.includes('TWO MATCHING GITHUB MIRRORS'), `${rel} must not leak GitHub mirror label`);
  assert.ok(!txt.includes('GITHUB-PUBLISHED EOD MIRROR'), `${rel} must not leak GitHub mirror label`);
  assert.ok(!txt.includes('GitHub Actions workflow generates'), `${rel} must not leak workflow label`);
  assert.ok(!txt.includes('GitHub Actions concall index'), `${rel} must not leak workflow label`);
}

// 7c. Verify new hard blocks: >+3% chase, <=-5 cr bulk selling, rejected lanes, wide risk, cautious regime CLEAN requirement, exposure heat cap
const chaseEnr = LB.enrichStock('CHASE', { pivot: 100, stop: 95, close: 104, turnCr: 25 }, ctx);
assert.equal(chaseEnr.trapLevel, 'TRAP RISK');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 100, stop: 95 }, chaseEnr, wStrong, { slotsFree: 5 }).decision, 'SKIP_BLOCKED');

const sellEnr = LB.enrichStock('BETA', { pivot: 400, stop: 380, close: 402, turnCr: 25 }, ctx);
assert.equal(sellEnr.trapLevel, 'TRAP RISK', 'Net bulk/block selling <= -5 cr must hard-block');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 400, stop: 380 }, sellEnr, wStrong, { slotsFree: 5 }).decision, 'SKIP_BLOCKED');

const rejEnr = LB.enrichStock('ALPHA', { setup: 'PULLBACK20', pivot: 500, stop: 472.5, close: 502, turnCr: 25 }, ctx);
assert.equal(rejEnr.trapLevel, 'TRAP RISK', 'Rejected lane PULLBACK20 must hard-block');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 472.5 }, rejEnr, wStrong, { slotsFree: 5 }).decision, 'SKIP_BLOCKED');

const cautionEnr = LB.enrichStock('ALPHA', { deliv20: 50, delivDelta: -4.0, turnCr: 25, riskPct: 5, pivot: 500, stop: 475, close: 502 }, ctx);
assert.equal(cautionEnr.trapLevel, 'CAUTION');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 475 }, cautionEnr, wVix, { slotsFree: 2 }).decision, 'SKIP_BLOCKED', 'VIX caution regime must require CLEAN setup');
assert.equal(LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', pivot: 500, stop: 475 }, cleanEnr, wStrong, { capital: 1000000, slotsFree: 5, openExposureRs: 990000 }).decision, 'WAIT_SLOT', 'Must respect 100% exposureCapPct heat cap');

// 8. Real repo data smoke check (verify bestSetups excludes empirically REJECTED lanes like EARLY_LEADER)
const realPicks = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/daily_picks.json'), 'utf8'));
const realAnalogues = JSON.parse(fs.readFileSync(path.join(ROOT, 'alpha/reports/analogues_index.json'), 'utf8'));
const realTax = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/india-taxonomy.json'), 'utf8'));
const wReal = LB.computeMarketWeather({ picks: realPicks, analogues: realAnalogues, taxonomy: realTax });
assert.ok(wReal.stance && wReal.regimeLabel);
assert.ok(wReal.baseRegime && wReal.baseRegime.n > 0);
assert.ok(wReal.bestSetups.length > 0);
assert.ok(!wReal.bestSetups.some(s => ['EARLY_LEADER', 'PULLBACK20', 'INSIDE_BAR', 'FAILED_BD_REVERSAL'].includes(s.setup)), `bestSetups must exclude rejected lanes; got ${wReal.bestSetups.map(s => s.setup).join(',')}`);
assert.equal(wReal.bestSetups[0].setup, 'DELIV_ACCUM', 'In Strong regime, DELIV_ACCUM must rank #1 among validated setups');
assert.ok(LB.synthesizeMarketBrief(wReal).headline.length > 20);
// 9. r5 canonical effective regime, legacy excess (7 > 3), buildDecisionRecord, originalPivot preservation
const repro = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/repro_0eb7291_2026-12-29.json'), 'utf8'));
const wRepro = LB.computeMarketWeather({ picks: repro.daily_picks, analogues: realAnalogues, taxonomy: realTax });
const effRepro = LB.resolveEffectiveRegime(wRepro, { capital: 1000000, openCount: 0 });
assert.equal(effRepro.exposureCapPct, 25, '2026-12-29 Deteriorating market must resolve to 25% cap, never 50%');
assert.equal(effRepro.maxSlots, 3);
assert.equal(effRepro.riskPerTradePct, 0.35);
assert.equal(effRepro.maxExposureRs, 250000);
assert.equal(effRepro.maxRiskPerTradeRs, 3500);
assert.ok(effRepro.overrideReasons.length >= 1);

const effExcess = LB.resolveEffectiveRegime(wRepro, { capital: 1000000, openCount: 7 });
assert.equal(effExcess.legacyExcess, true, '7 open positions > 3 slot limit must trigger legacyExcess');
assert.equal(effExcess.effectiveSlotsFree, 0);
assert.equal(effExcess.allowNewEntries, false);
const decExcess = LB.evaluateAutoTradeDecision({ status: 'ENTERED_EOD', originalPivot: 100, execPx: 102, stop: 95 }, cleanEnr, wRepro, { capital: 1000000, openCount: 7 });
assert.equal(decExcess.canonicalState, 'BLOCKED');
assert.equal(decExcess.reasonCode, 'LEGACY_EXCESS_SLOTS');
assert.equal(decExcess.originalPivot, 100, 'originalPivot must stay separate from execPx');
assert.equal(decExcess.latestAcceptableEntry, 103);

const rec1 = LB.buildDecisionRecord({ lab: 'ALPHA', symbol: 'DIVISLAB', signalDate: '2026-12-29', strategy: '52WH_BREAKOUT', state: 'PENDING_NEXT_OPEN', originalPivot: 13040, initialStop: 12060.23 });
assert.equal(rec1.id, 'ALPHA|paper|52WH_BREAKOUT|20d_sma20_be15r|na|2026-12-29|DIVISLAB');
assert.equal(rec1.transitions.length, 1);
const rec2 = LB.buildDecisionRecord({ ...rec1, state: 'BLOCKED', reasonCode: 'CAUTION_REGIME_STRICT', reason: 'Caution regime' });
assert.equal(rec2.transitions.length, 2);
assert.equal(rec2.transitions[1].from, 'PENDING_NEXT_OPEN');
assert.equal(rec2.transitions[1].to, 'BLOCKED');

console.log(`test_lab_brain.cjs: OK (${wReal.regimeLabel} -> ${wReal.stance}, ${wReal.exposureCapPct}% cap, base n=${wReal.baseRegime.n}, top setup=${wReal.bestSetups[0].setup})`);
