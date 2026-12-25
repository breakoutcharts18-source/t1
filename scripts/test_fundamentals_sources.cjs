const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
require('../ui/core/data_adapter.js');

const normalize = global.window.T1Data.normalizePhdAnnual;
const statementPeriodMeta = global.window.T1Data.statementPeriodMeta;
const selectAnnualStatementSource = global.window.T1Data.selectAnnualStatementSource;
assert.equal(typeof normalize, 'function', 'annual normalizer must be exported for offline tests');
assert.equal(typeof statementPeriodMeta, 'function');
assert.equal(typeof selectAnnualStatementSource, 'function');
const baseline = { 'Annual profit & loss': { 'Revenue from operations': { 'FY2024-25': 10, 'FY2025-26': 20 } } };
assert.equal(statementPeriodMeta(baseline).latestYear, 2026);
const onlineHistory = { statements: { 'Annual profit & loss': { 'Revenue from operations': { 'FY25-26': 30 } } },
  meta: { source: 'PhdSatyam/Phddata', sourceLabel: 'PhdSatyam/Phddata · CC BY 4.0', basis: 'consolidated', latestFY: 'FY25-26' } };
assert.equal(selectAnnualStatementSource(onlineHistory, baseline).usingOnline, true, 'licensed online source wins on equal freshness');
const olderOnline = { ...onlineHistory, meta: { ...onlineHistory.meta, latestFY: 'FY24-25' } };
assert.equal(selectAnnualStatementSource(olderOnline, baseline).usingOnline, false, 'newer baseline must not be replaced by older online data');
assert.equal(selectAnnualStatementSource(null, baseline).statements, baseline, 'embedded data remains fallback');
assert.equal(selectAnnualStatementSource(null, baseline).meta.flaggedYears, null, 'baseline must not claim provider flag checks');

const sample = {
  s: 'TESTCO',
  kind: 'core',
  years: [2024, 2025, 2026],
  b: {
    consolidated: {
      k: {
        revenue: [100, 110, 120],
        profit: [10, 11, 12],
        assets: [1000, 1100, 1200],
        equity: [500, 550, 600],
        cfo: [null, 20, 25],
        eps: [1, 1.1, 1.2],
      },
      x: {
        revenue_from_operations: [100, 110, 120],
        other_income: [1, null, 2],
        total_assets: [1000, 1100, 1200],
        total_current_liabilities: [100, 110, 120],
        cfo: [null, 20, 25],
        current_borrowings: [5, 6, 7],
        non_current_borrowings: [15, 16, 17],
        capex: [null, -12, -15],
      },
      o: [2025],
    },
    standalone: {
      k: { revenue: [80, 90, null], profit: [8, 9, null] },
      x: { revenue_from_operations: [80, 90, null] },
      o: [],
    },
  },
};

const result = normalize(sample, 'TESTCO');
assert.ok(result, 'valid source data should normalize');
assert.equal(result.meta.basis, 'consolidated', 'newest available basis wins; ties prefer consolidated');
assert.equal(result.meta.latestFY, 'FY25-26');
assert.equal(result.meta.license, 'CC BY 4.0');
assert.equal(result.meta.flaggedYears, 1);
assert.equal(result.statements['Annual profit & loss']['Revenue from operations']['FY23-24'], 100);
assert.equal(result.statements['Annual profit & loss']['Revenue from operations']['FY24-25'], undefined, 'flagged year must be excluded');
assert.equal(result.statements['Annual profit & loss']['Revenue from operations']['FY25-26'], 120);
assert.equal(result.statements['Cash flow']['Cash flow from operations']['FY23-24'], null, 'null must remain missing, not zero');
assert.equal(result.statements['Balance sheet']['Current borrowings']['FY25-26'], 7);
assert.equal(normalize(sample, 'WRONG'), null, 'symbol mismatch must be rejected');

const malformed = structuredClone(sample);
malformed.b.consolidated.x.revenue_from_operations = [100, 120];
malformed.b.consolidated.k.revenue = [100, 120];
malformed.b.consolidated.k.profit = [10, 12];
malformed.b.consolidated.k.assets = [1000, 1200];
malformed.b.consolidated.k.equity = [500, 600];
malformed.b.consolidated.k.cfo = [20, 25];
malformed.b.consolidated.k.eps = [1, 1.2];
malformed.b.consolidated.x = {};
malformed.b.standalone = { k: {}, x: {}, o: [] };
assert.equal(normalize(malformed, 'TESTCO'), null, 'misaligned source arrays must not be joined by index');

const brsr = global.window.T1Data.normalizePhdBRSR;
assert.equal(typeof brsr, 'function', 'BRSR normalizer must be exported');
assert.equal(typeof global.window.T1Data.getCompanyBRSR, 'function', 'BRSR loader must be exported');
const brsrSample = {
  symbol: 'TESTCO', name: 'Test Company Limited',
  years: {
    '2024-2025': {
      A: [{ n: 1, p: '4', i: '', r: [['Disclosure', 'Value'], ['Reporting boundary', 'Standalone']] }],
      P6: [{ n: 64, p: '27', i: 'Essential', r: [['Parameter', 'Unit', 'FY24-25'], ['Scope 1 emissions', 'tCO2e', '1,250']] }]
    }
  }
};
const normalizedBRSR = brsr(brsrSample, 'TESTCO');
assert.ok(normalizedBRSR, 'valid BRSR tables should normalize');
assert.equal(normalizedBRSR.years['2024-2025'].P6[0].page, '27');
assert.equal(normalizedBRSR.years['2024-2025'].P6[0].level, 'Essential');
assert.equal(normalizedBRSR.years['2024-2025'].P6[0].rows[1][2], '1,250');
assert.equal(normalizedBRSR.meta.license, 'CC BY 4.0');
assert.ok(normalizedBRSR.meta.sourceUrl.includes('51a6909436220536e7aedf91bcf1d3624b80776c'));
assert.equal(brsr({ ...brsrSample, symbol: 'OTHER' }, 'TESTCO'), null, 'symbol mismatch must be rejected');
const malformedBRSR = structuredClone(brsrSample);
malformedBRSR.years['2024-2025'].P6[0].r[1][2] = { injected: true };
assert.equal(brsr(malformedBRSR, 'TESTCO').years['2024-2025'].P6, undefined, 'non-primitive cells must be rejected');
const badYearBRSR = structuredClone(brsrSample);
badYearBRSR.years['2024-2026'] = badYearBRSR.years['2024-2025'];
delete badYearBRSR.years['2024-2025'];
assert.equal(brsr(badYearBRSR, 'TESTCO'), null, 'non-consecutive financial year labels must be rejected');

const ui = fs.readFileSync(path.join(__dirname, '../ui/views/fundamentals.js'), 'utf8');
const market = fs.readFileSync(path.join(__dirname, '../ui/views/market.js'), 'utf8');
assert.ok(!market.includes('MR20'), 'MR20 must be absent from the Market UI');
assert.ok(!market.includes('rangeBarHtml'), 'MR20 range bar must be removed');
const groups = fs.readFileSync(path.join(__dirname, '../ui/views/groups.js'), 'utf8');
const screener = fs.readFileSync(path.join(__dirname, '../ui/views/screener.js'), 'utf8');
const charts = fs.readFileSync(path.join(__dirname, '../ui/views/charts.js'), 'utf8');
const adapter = fs.readFileSync(path.join(__dirname, '../ui/core/data_adapter.js'), 'utf8');
const concalls = fs.readFileSync(path.join(__dirname, 'concalls.py'), 'utf8');
const hydrator = fs.readFileSync(path.join(__dirname, 'apply_live_fundamentals.py'), 'utf8');
const dossier = fs.readFileSync(path.join(__dirname, 'company_encyclopedia.js'), 'utf8');
const hydrationStart = hydrator.indexOf('hydrate = r"""');
const hydrationEnd = hydrator.indexOf('\\n"""', hydrationStart);
assert.ok(hydrationStart >= 0 && hydrationEnd > hydrationStart, 'production lazy hydration block must be extractable');
const hydrationBlock = hydrator.slice(hydrationStart, hydrationEnd);
const scriptStart = hydrationBlock.indexOf('>') + 1;
const scriptEnd = hydrationBlock.lastIndexOf('</script>');
assert.ok(scriptStart > 0 && scriptEnd > scriptStart, 'lazy hydration script tags must be balanced');
const hydrationJs = hydrationBlock.slice(scriptStart, scriptEnd);
assert.doesNotThrow(() => new vm.Script(hydrationJs), 'production lazy hydration JavaScript must parse');

assert.ok(hydrator.includes("mcFilterBox.addEventListener('toggle'"), 'Legacy company metrics must load only when the fundamentals filter is opened');
assert.ok(hydrator.includes("$('fundamentalFilter').addEventListener('change'"), 'Quarterly data must load only when the quarterly filter is used');
assert.ok(hydrator.includes('window.__t1GetLiveFundamentals=getLiveFundamentals'), 'Company dossier and filters must share one lazy fundamentals request');
assert.ok(hydrator.includes('window.__t1GetLiveEvents=getLiveEvents'), 'Company dossier and business story must share one lazy events request');
assert.ok(hydrator.includes('Promise.allSettled([loadBusinessStory(),getLiveEvents()])'), 'Business story and events must load only when the Business tab is opened');
assert.ok(hydrator.includes('industryBtn.onclick=async event'), 'Industry aggregates must load on demand');
assert.ok(!hydrator.includes('const [fr,er,br]=await Promise.all'), 'No three-feed startup hydration may remain');
assert.ok(dossier.includes('window.__t1GetLiveFundamentals'), 'Company dossier must reuse the shared fundamentals loader');
assert.ok(dossier.includes('window.__t1GetLiveEvents'), 'Company dossier must reuse the shared events loader');

assert.ok(adapter.includes('sourceLastModified'), 'online annual source freshness metadata must be retained');
assert.ok(adapter.includes('Phddata/51a6909436220536e7aedf91bcf1d3624b80776c'), 'fundamentals must use the pinned CC BY GitHub revision');
assert.ok(!adapter.includes('Phddata/main'), 'fundamentals must not float on an unpinned upstream branch');
assert.ok(adapter.includes('sourceCoverageComplete'), 'symbol bundle must expose corporate-action source coverage');
assert.ok(charts.includes('Corporate-action source coverage is partial'), 'chart must disclose incomplete corporate-action coverage');
assert.ok(adapter.includes('FEED_CACHE_TTL_MS = 5 * 60 * 1000'), 'data feeds must refresh within five minutes');
assert.ok(adapter.includes('ANNUAL_CACHE_TTL_MS = 60 * 60 * 1000'), 'annual GitHub fundamentals must refresh within an hour');
const failedFeedBranch = adapter.slice(adapter.indexOf('if (!res.ok)'), adapter.indexOf('const data = await res.json()'));
assert.ok(!failedFeedBranch.includes('cache.set(id, entry)'), 'failed feeds must remain retryable');
assert.ok(ui.includes('Corporate-event source'), 'corporate event source must be visible');
assert.ok(ui.includes('Event mirror terms'), 'corporate event data rights status must be visible');
assert.ok(!market.includes('Number.isFinite(Number(row.sales_yoy_pct))'), 'missing Market sales growth must not become zero');
assert.ok(!groups.includes('Number.isFinite(Number(r.medianPe))'), 'missing group P/E must not become zero');
assert.ok(!groups.includes('Number(av) || -Infinity'), 'zero-valued Groups metrics must remain sortable');
assert.ok(!screener.includes('Number.isFinite(Number(r.rs_pct))'), 'missing Screener RS must not become zero');
assert.ok(screener.includes("String(v).trim() === '' || !Number.isFinite(Number(v))"), 'blank or invalid Screener filters must remain unset');
assert.ok(ui.includes('Read published summary in T1'), 'pre-published external concall summary must be readable in T1');
assert.ok(ui.includes('T1 does not generate concall summaries or call an AI model'), 'the UI must explicitly state that T1 only links to provider-published summaries');
assert.ok(ui.includes('Externally published summary'), 'external concall source must be labelled');
assert.ok(ui.includes('Published concall source'), 'concall upstream provenance must be visible');
assert.ok(ui.includes('Concall summary redistribution terms'), 'concall redistribution status must be visible');
assert.ok(!ui.includes('OPENAI_API_KEY secret'), 'Fundamentals must not claim to generate concall AI notes locally');
assert.ok(charts.includes('External GitHub summary (licence unverified)'), 'chart panel must expose the same external note label');
assert.ok(adapter.includes('concallMeta:'), 'pinned external note metadata must reach the UI');
assert.ok(adapter.includes("id: 'companyMaster'"), 'company master provenance must appear in Data Health');
assert.ok(adapter.includes("id: 'eodAdjustmentStatus'"), 'corporate-action adjustment status feed must be loaded');
assert.ok(adapter.includes("id === 'eodAdjustmentStatus'"), 'Data Health must show unresolved corporate-action counts');
assert.ok(ui.includes('Adjusted EOD eligibility'), 'Fundamentals must show per-symbol adjustment eligibility');
assert.ok(charts.includes('const savedRisk = r.riskAmount !== null'), 'saved zero risk must not be overwritten by the default');
assert.ok(charts.includes('Corporate action unresolved for'), 'Charts must warn for symbols with unresolved corporate actions');
assert.ok(concalls.includes('note_license_status') && concalls.includes("'unverified'"), 'external note rights status must be explicit');
assert.ok(ui.includes("v === null || v === undefined || v === ''"), 'statement renderer must preserve nulls');
assert.ok(ui.includes('meta.sourceUrl'), 'annual source URL must be displayed');
assert.ok(ui.includes('ESG / BRSR'), 'Fundamentals must expose the ESG/BRSR tab');
assert.ok(ui.includes('report page numbers are retained'), 'BRSR disclosures must preserve report page references');
assert.ok(ui.includes('does not create an ESG rating'), 'BRSR view must not fabricate an ESG score');
assert.ok(adapter.includes('BRSR_SOURCE_COMMIT'), 'BRSR source revision must be pinned');
assert.ok(adapter.includes('BRSR_CACHE_TTL_MS'), 'BRSR data must use a bounded cache');
assert.ok(ui.includes('qAsc.map(x => numOrNaN(x[1]))'), 'missing quarterly sales must not be charted as zero');
assert.ok(!ui.includes('qAsc.map(x => Number(x[1]))'), 'quarterly chart must not coerce null to zero');
assert.ok(ui.includes('Total Borrowings (current + non-current'), 'derived debt chart must be labelled');

console.log('Fundamentals source adapter: schema, basis, flags, nulls, attribution and malformed arrays passed.');
