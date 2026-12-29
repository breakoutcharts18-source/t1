/* Breakout Charts T1 v2 — Real Data & IndexedDB Adapter
 * Fetches existing repo/CI JSON feeds honestly with status, source, and as-of metadata.
 * Never fabricates or substitutes sample data as real.
 */
(() => {
  'use strict';

  const FEED_CACHE_TTL_MS = 5 * 60 * 1000;
  const ANNUAL_CACHE_TTL_MS = 60 * 60 * 1000;
  const BRSR_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const BRSR_SOURCE_COMMIT = '51a6909436220536e7aedf91bcf1d3624b80776c';

  const FEEDS = [
    { id: 'companyMaster', label: 'Company master', url: './data/company-master.json', source: 'CI · xang1234/stock-screener (Apache-2.0 code; data rights not independently verified)', group: 'Core' },
    { id: 'dataQuality', label: 'Production Data Quality Audit', url: './data/data-quality.json', source: 'CI · scripts/production_data_audit.py', group: 'Core' },
    { id: 'listingDates', label: 'NSE Listing Dates', url: './data/listing-dates.json', source: 'CI · NSE EQUITY_L.csv (terms not assessed)', group: 'Core' },
    { id: 'indexMembershipHistory', label: 'PIT NSE Index Membership (41 indices)', url: './data/index-membership-history.json', source: 'CI · aditya-jha/nse-historical-membership (CC0-1.0 data; interval history with index-specific coverage gaps)', group: 'Core' },
    { id: 'pitNifty500', label: 'PIT Nifty 500 Universe', url: './data/pit-nifty500-history.json', source: 'CI · prathmeshgupta/nifty-pit-universe (MIT declared; reconstructed monthly)', group: 'Core' },
    { id: 'nseSymbolHistory', label: 'NSE ISIN Symbol History', url: './data/nse-symbol-history.json', source: 'CI · prathmeshgupta/nse-security-master (MIT; 400 validated chains)', group: 'Core' },
    { id: 'nseIsinUniverseHistory', label: 'Daily NSE ISIN Universe', url: './data/nse-isin-universe-history.json', source: 'CI · NSE CM MII daily security master', group: 'Core' },
    { id: 'annualEpsHistory', label: 'Annual EPS History', url: './data/annual-eps-history.json', source: 'CI · PhdSatyam/Phddata (CC BY 4.0 annual-report extracts; flagged years excluded; not audited)', group: 'Live CI' },
    { id: 'taxonomy', label: 'India Taxonomy', url: './data/india-taxonomy.json', source: 'Repo · xang1234/stock-screener (Apache-2.0 code; data rights not independently verified)', group: 'Core' },
    { id: 'dailyPicks', label: 'Daily Picks', url: './data/daily_picks.json', source: 'CI · alpha/daily_picker.py (EkDost EOD; data rights unverified)', group: 'Core' },
    { id: 'fiiDeals', label: 'FII Deals Seed', url: './data/fii-deals.json', source: 'Repo partial seed · mcapital.in/deals (terms not assessed)', group: 'Flows' },
    { id: 'edgeHistory', label: '5Y Edge History', url: './data/edge-history.json', source: 'CI · studies/history.cjs (derived EOD data; rights not assessed)', group: 'Quant' },
    { id: 'alphaHealth', label: 'ALPHA Data Health', url: './alpha/reports/data_health.json', source: 'Local sealed archive audit', group: 'Quant' },
    { id: 'alphaSummary', label: 'ALPHA Summary', url: './alpha/reports/discovery_summary.json', source: 'ALPHA discovery report (2024+ sealed)', group: 'Quant' },
    { id: 'eodRadar', label: 'Server EOD Radar', url: './eod/radar.json', source: 'CI · scripts/build_eod.mjs (derived EOD data; rights not assessed)', group: 'Live CI' },
    { id: 'eodAdjustmentStatus', label: 'Corporate-action adjustment status', url: './eod/adjustment-status.json', source: 'CI · GitHub-published corporate-action catalogue (split/bonus/consolidation scope; terms not assessed)', group: 'Live CI' },
    { id: 'eodBreadth', label: 'Server Breadth (±4%)', url: './eod/breadth.json', source: 'CI · scripts/breadth_engine.js (derived EOD data; rights not assessed)', group: 'Live CI' },
    { id: 'eodHealth', label: 'Market Health', url: './eod/market-health.json', source: 'CI · scripts/market_health_engine.js (derived EOD data; rights not assessed)', group: 'Live CI' },
    { id: 'eodGroups', label: 'Groups Snapshot', url: './eod/groups.json', source: 'CI · scripts/build_suite_snapshots.mjs (derived EOD data; rights not assessed)', group: 'Live CI' },
    { id: 'eodScan', label: 'Scan Snapshot', url: './eod/scan.json', source: 'CI · scripts/scan_engine.js (derived EOD data; rights not assessed)', group: 'Live CI' },
    { id: 'liveEvents', label: 'Live Events & Filings', url: './data/live-events.json', source: 'CI · EkDost + NSE Fundamentals Desk (data licence unverified)', group: 'Live CI' },
    { id: 'liveFundamentals', label: 'Live NSE XBRL Fundamentals', url: './data/live-fundamentals.json', source: 'CI · NSE XBRL via NSE Fundamentals Desk + EkDost pledge (data licence unverified)', group: 'Live CI' },
    { id: 'concalls', label: 'Published GitHub Concall Summaries', url: './data/concall-index.json', source: 'CI · prasoonvj-del/concalls published summaries; no local AI generation; redistribution terms unverified', group: 'Live CI' },
    { id: 'nseHealth', label: 'NSE Feed Diagnostic', url: './nse-health.json', source: 'CI · scripts/nse_health.py', group: 'Live CI' },
  ];

  const cache = new Map();
  const inflight = new Map();
  const annualCache = new Map();
  const annualInflight = new Map();
  const brsrCache = new Map();
  const brsrInflight = new Map();

  const ANNUAL_FIELDS = {
    'Annual profit & loss': [
      ['Revenue from operations', ['revenue_from_operations','revenue']],
      ['Gross sales', ['gross_sales']], ['Excise duty', ['excise_duty']],
      ['Other income', ['other_income']], ['Total income', ['total_income']],
      ['Cost of materials', ['cost_of_materials']],
      ['Purchases of stock-in-trade', ['purchases_stock_in_trade']],
      ['Changes in inventories', ['changes_in_inventories']],
      ['Employee benefit expense', ['employee_benefit_expense']],
      ['Other expenses', ['other_expenses']], ['Total expenses', ['total_expenses']],
      ['Depreciation & amortisation', ['depreciation_amortisation']],
      ['Finance costs', ['finance_costs']],
      ['Profit before exceptional items & tax', ['profit_before_exceptional_and_tax']],
      ['Exceptional items', ['exceptional_items']], ['Profit before tax', ['profit_before_tax','pbt']],
      ['Current tax', ['current_tax']], ['Deferred tax', ['deferred_tax']],
      ['Profit for the year', ['profit_for_year','profit']],
      ['PAT attributable to owners', ['pat_attributable_owners']],
      ['PAT attributable to non-controlling interest', ['pat_attributable_nci']],
      ['Basic EPS', ['eps_basic','eps']], ['Diluted EPS', ['eps_diluted']],
    ],
    'Balance sheet': [
      ['Property, plant & equipment', ['property_plant_equipment']],
      ['Capital work-in-progress', ['capital_wip']], ['Other intangibles', ['other_intangibles']],
      ['Goodwill', ['goodwill']], ['Non-current investments', ['non_current_investments']],
      ['Current investments', ['current_investments']], ['Inventories', ['inventories']],
      ['Trade receivables', ['trade_receivables']], ['Cash & cash equivalents', ['cash_and_equivalents']],
      ['Total current assets', ['total_current_assets']], ['Total non-current assets', ['total_non_current_assets']],
      ['Total assets', ['total_assets','assets']], ['Equity share capital', ['equity_share_capital']],
      ['Other equity', ['other_equity']], ['Total equity', ['total_equity','equity']],
      ['Non-controlling interest', ['non_controlling_interest']],
      ['Non-current borrowings', ['non_current_borrowings']], ['Current borrowings', ['current_borrowings']],
      ['Trade payables', ['trade_payables']], ['Total current liabilities', ['total_current_liabilities']],
      ['Total non-current liabilities', ['total_non_current_liabilities']],
      ['Deferred tax liabilities', ['deferred_tax_liabilities']],
      ['Total equity & liabilities', ['total_equity_and_liabilities']],
    ],
    'Cash flow': [
      ['Cash generated from operations', ['cash_generated_from_operations']],
      ['Cash flow from operations', ['cfo']], ['Cash flow from investing', ['cfi']],
      ['Cash flow from financing', ['cff']], ['Net change in cash', ['net_change_in_cash']],
      ['Capital expenditure', ['capex']], ['Dividends paid', ['dividends_paid']],
      ['Interest paid', ['interest_paid']], ['Income tax paid', ['income_tax_paid']],
      ['Proceeds from borrowings', ['proceeds_borrowings']],
      ['Repayment of borrowings', ['repayment_borrowings']],
    ],
  };

  function statementPeriodMeta(statements) {
    const periods = new Set();
    for (const [secKey, section] of Object.entries(statements || {})) {
      if (/quarterly/i.test(secKey) || !section || typeof section !== 'object') continue;
      for (const columns of Object.values(section)) {
        if (!columns || typeof columns !== 'object' || Array.isArray(columns)) continue;
        for (const period of Object.keys(columns)) periods.add(String(period));
      }
    }
    let latestYear = 0;
    for (const period of periods) {
      const fullYears = (period.match(/(?:19|20)\d{2}/g) || []).map(Number);
      const fullRange = period.match(/(?:FY)?((?:19|20)\d{2})[-/](\d{2})(?!\d)/i);
      const short = period.match(/(?:FY)?(\d{2})[-/](\d{2})(?!\d)/i);
      let endYear = 0;
      if (fullRange) {
        const y1 = Number(fullRange[1]), y2 = Number(fullRange[2]);
        const century = Math.floor(y1 / 100) * 100;
        endYear = y2 < (y1 % 100) ? century + 100 + y2 : century + y2;
      } else if (short && !fullYears.length) {
        const y1 = Number(short[1]), y2 = Number(short[2]);
        if (y1 === 99 && y2 === 0) endYear = 2000;
        else endYear = y2 >= 50 ? 1900 + y2 : 2000 + y2;
      }
      latestYear = Math.max(latestYear, ...fullYears, endYear);
    }
    return {
      periods: [...periods],
      latestYear,
      latestFY: latestYear ? `FY${String(latestYear-1).slice(-2)}-${String(latestYear).slice(-2)}` : 'Not available',
    };
  }

  function normalizePhdAnnual(payload, symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym || payload?.s !== sym || !Array.isArray(payload.years) ||
        !payload.years.length || payload.years.length > 30 ||
        !payload.years.every(y => Number.isInteger(y) && y >= 1900 && y <= 2100) ||
        new Set(payload.years).size !== payload.years.length || !payload.b) return null;
    const years = payload.years.slice();
    const candidates = [];
    for (const basis of ['consolidated','standalone']) {
      const section = payload.b[basis];
      if (!section || typeof section !== 'object') continue;
      const flagged = new Set(Array.isArray(section.o) ? section.o.filter(Number.isInteger) : []);
      const statements = {};
      let latestYear = 0;
      const validYears = new Set();
      for (const [group, fields] of Object.entries(ANNUAL_FIELDS)) {
        const rows = {};
        for (const [label, keys] of fields) {
          let values = null;
          for (const key of keys) {
            const candidate = section.x?.[key] ?? section.k?.[key];
            if (Array.isArray(candidate) && candidate.length === years.length) {
              values = candidate;
              break;
            }
          }
          if (!values) continue;
          const columns = {};
          for (let i=0;i<years.length;i++) {
            const year = years[i];
            if (flagged.has(year)) continue;
            const value = values[i];
            columns[`FY${String(year-1).slice(-2)}-${String(year).slice(-2)}`] =
              typeof value === 'number' && Number.isFinite(value) ? value : null;
            if (typeof value === 'number' && Number.isFinite(value)) { latestYear = Math.max(latestYear,year); validYears.add(year); }
          }
          if (Object.values(columns).some(Number.isFinite)) rows[label] = columns;
        }
        if (Object.keys(rows).length) statements[group] = rows;
      }
      if (latestYear && Object.keys(statements).length) {
        const availableYearCount = validYears.size;
        candidates.push({basis,statements,latestYear,availableYearCount,flaggedYears:flagged.size});
      }
    }
    candidates.sort((a,b)=>b.latestYear-a.latestYear || Number(b.basis==='consolidated')-Number(a.basis==='consolidated'));
    const chosen = candidates[0];
    if (!chosen) return null;
    return {
      statements: chosen.statements,
      meta: {
        source: 'PhdSatyam/Phddata',
        sourceLabel: 'PhdSatyam/Phddata · CC BY 4.0',
        sourceUrl: `https://github.com/PhdSatyam/Phddata/blob/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/${encodeURIComponent(sym)}.json`,
        license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        basis: chosen.basis,
        latestFY: `FY${String(chosen.latestYear-1).slice(-2)}-${String(chosen.latestYear).slice(-2)}`,
        yearCount: chosen.availableYearCount,
        flaggedYears: chosen.flaggedYears,
        qualityNote: 'Provider reports 1,270 companies, so coverage is partial; missing symbols use the labelled embedded baseline or remain unavailable. About 7% of company-years are flagged; older bank statements and unit scaling need extra care. Underlying issuer reports remain company property; verify material values against filings.',
      },
    };
  }

  function normalizePhdBRSR(payload, symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym || payload?.symbol !== sym || typeof payload.name !== 'string' ||
        !payload.name.trim() || !payload.years || typeof payload.years !== 'object' ||
        Array.isArray(payload.years)) return null;
    const yearKeys = Object.keys(payload.years);
    if (!yearKeys.length || yearKeys.length > 20) return null;
    const years = {};
    for (const year of yearKeys) {
      if (!/^20\d{2}-20\d{2}$/.test(year) ||
          Number(year.slice(5)) !== Number(year.slice(0, 4)) + 1) continue;
      const source = payload.years[year];
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      const sections = {};
      for (const key of ['A','B',...Array.from({length:9},(_,i)=>'P'+(i+1))]) {
        const tables = source[key];
        if (!Array.isArray(tables)) continue;
        const valid = [];
        for (const table of tables.slice(0,160)) {
          if (!table || !Number.isInteger(table.n) || table.n < 1 ||
              !/^\d{1,4}$/.test(String(table.p || '')) ||
              !Array.isArray(table.r) || !table.r.length || table.r.length > 300) continue;
          const rows = [];
          let invalid = false;
          for (const row of table.r) {
            if (!Array.isArray(row) || !row.length || row.length > 40) { invalid = true; break; }
            const cells = [];
            for (const cell of row) {
              if (cell === null || cell === undefined) cells.push('');
              else if (typeof cell === 'string' && cell.length <= 8000) cells.push(cell);
              else if (typeof cell === 'number' && Number.isFinite(cell)) cells.push(String(cell));
              else { invalid = true; break; }
            }
            if (invalid) break;
            rows.push(cells);
          }
          if (invalid) continue;
          valid.push({ number:table.n, page:String(table.p), level:['Essential','Leadership'].includes(table.i) ? table.i : '',
            rows });
        }
        if (valid.length) sections[key] = valid;
      }
      if (Object.keys(sections).length) years[year] = sections;
    }
    if (!Object.keys(years).length) return null;
    return { symbol:sym, name:payload.name.trim().slice(0,200), years,
      meta: {
        source:'PhdSatyam/Phddata', license:'CC BY 4.0',
        licenseUrl:'https://creativecommons.org/licenses/by/4.0/',
        sourceRevision:BRSR_SOURCE_COMMIT,
        sourceUrl:'https://github.com/PhdSatyam/Phddata/blob/'+BRSR_SOURCE_COMMIT+'/data/c/'+encodeURIComponent(sym)+'.json',
        rawUrl:'https://raw.githubusercontent.com/PhdSatyam/Phddata/'+BRSR_SOURCE_COMMIT+'/data/c/'+encodeURIComponent(sym)+'.json',
        qualityNote:'Provider-published BRSR tables are extracted from issuer reports. Values and units may contain extraction errors; reporting boundary can be standalone or consolidated and must be checked in the report. Missing cells are not zero. Underlying issuer reports remain company property.'
      }};
  }

  async function getCompanyBRSR(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym || !/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(sym)) return null;
    const cached = brsrCache.get(sym);
    if (cached && Date.now() - cached.at < BRSR_CACHE_TTL_MS) return cached.value;
    if (brsrInflight.has(sym)) return brsrInflight.get(sym);
    const pending = (async () => {
      try {
        const url = 'https://raw.githubusercontent.com/PhdSatyam/Phddata/'+BRSR_SOURCE_COMMIT+'/data/c/'+encodeURIComponent(sym)+'.json';
        const response = await fetch(url,{cache:'force-cache',credentials:'omit',signal:AbortSignal.timeout(12000)});
        if (!response.ok) return null;
        const normalized = normalizePhdBRSR(await response.json(),sym);
        if (normalized) {
          normalized.meta.retrievedAt = new Date().toISOString();
          normalized.meta.sourceLastModified = response.headers.get('last-modified') || null;
          brsrCache.set(sym,{at:Date.now(),value:normalized});
        }
        return normalized;
      } catch { return null; }
      finally { brsrInflight.delete(sym); }
    })();
    brsrInflight.set(sym,pending);
    return pending;
  }

  function selectAnnualStatementSource(annualHistory, baselineStatements) {
    const baselinePeriodMeta = statementPeriodMeta(baselineStatements);
    const baselineMeta = baselineStatements ? {
      source:'MCapital embedded baseline',
      sourceLabel:'MCapital embedded baseline',
      basis:'Not explicitly tagged',
      latestFY:baselinePeriodMeta.latestFY,
      yearCount:baselinePeriodMeta.periods.length,
      flaggedYears:null,
      license:'Provider terms not independently verified',
      qualityNote:'Embedded baseline source terms and reporting basis are not independently verified.',
    } : null;
    const annualYear = annualHistory?.meta?.latestFY
      ? (Number((annualHistory.meta.latestFY.match(/\d{2}$/)||[])[0]) + 2000) : 0;
    const useOnline = !!annualHistory && (!baselineStatements || annualYear >= baselinePeriodMeta.latestYear);
    return {
      statements: useOnline ? annualHistory.statements : (baselineStatements || annualHistory?.statements || null),
      meta: useOnline ? annualHistory.meta : (baselineMeta || annualHistory?.meta || null),
      usingOnline: useOnline,
    };
  }

  async function loadPhdAnnual(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return null;
    const cached = annualCache.get(sym);
    const retrievedAt = Date.parse(cached?.meta?.retrievedAt || '');
    if (cached && Number.isFinite(retrievedAt) && Date.now() - retrievedAt < ANNUAL_CACHE_TTL_MS) return cached;
    if (cached) annualCache.delete(sym);
    if (annualInflight.has(sym)) return annualInflight.get(sym);
    const pending = (async () => {
      try {
        const url = `https://raw.githubusercontent.com/PhdSatyam/Phddata/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/${encodeURIComponent(sym)}.json`;
        const response = await fetch(url, {cache:'no-cache',credentials:'omit',signal:AbortSignal.timeout(12000)});
        if (!response.ok) return null;
        const normalized = normalizePhdAnnual(await response.json(),sym);
        if (normalized) {
          normalized.meta.sourceRevision = '51a6909436220536e7aedf91bcf1d3624b80776c';
          normalized.meta.retrievedAt = new Date().toISOString();
          normalized.meta.sourceETag = response.headers.get('etag') || null;
          normalized.meta.sourceLastModified = response.headers.get('last-modified') || null;
        }
        return normalized;
      } catch { return null; }
      finally { annualInflight.delete(sym); }
    })();
    annualInflight.set(sym,pending);
    const result = await pending;
    if (result) annualCache.set(sym,result);
    return result;
  }

  function extractAsOf(id, data) {
    if (!data || typeof data !== 'object') return '';
    return String(
      data.latest ||
      data.session_date ||
      data.end ||
      data.checked ||
      data.checked_at_utc ||
      data.as_of_date ||
      data.asOf ||
      data.coverage?.last_verified_session ||
      data.coverage?.asOf ||
      data.updated_at ||
      data.updated ||
      data.generated_at_utc ||
      data.generatedAt ||
      data.date ||
      ''
    ).slice(0, 19).replace('T', ' ');
  }

  function extractCount(id, data) {
    if (!data || typeof data !== 'object') return '';
    if (id === 'dataQuality') return `${data.healthy ?? 0} healthy / ${data.partial ?? 0} partial / ${data.unavailable ?? 0} unavailable`;
    if (id === 'listingDates') return `${data.count ?? Object.keys(data.dates || data.symbols || {}).length} securities`;
    if (id === 'indexMembershipHistory') return `${data.indexCount ?? '—'} indices / ${data.count ?? '—'} intervals`;
    if (id === 'pitNifty500') return `${data.coverage?.months ?? (Array.isArray(data.snapshots) ? data.snapshots.length : '—')} monthly snapshots`;
    if (id === 'nseSymbolHistory') return `${data.coverage?.securities ?? '—'} ISINs / ${data.coverage?.events ?? '—'} renames`;
    if (id === 'nseIsinUniverseHistory') return `${Array.isArray(data.dates) ? data.dates.length : Object.keys(data.snapshots || data.dates || {}).length} sessions`;
    if (id === 'annualEpsHistory') return `${data.count ?? '—'} symbols`;
    if (id === 'taxonomy') return `${Object.keys(data.map || {}).length} symbols`;
    if (id === 'dailyPicks') return `${data.eq_symbols_latest ?? '—'} symbols`;
    if (id === 'fiiDeals') return `${(data.rows || []).length} rows (partial seed)`;
    if (id === 'edgeHistory') return `${Array.isArray(data.blocks) ? data.blocks.length : (data.blocks ? Object.keys(data.blocks).length : 0)} blocks`;
    if (id === 'alphaHealth') return `${data.coverage?.last_session_eq_symbols ?? '—'} EQ symbols`;
    if (id === 'eodRadar') return `${(data.rows || data.symbols || []).length || Object.keys(data.data || {}).length || '—'} symbols`;
    if (id === 'eodAdjustmentStatus') return `${Array.isArray(data.excludedSymbols) ? data.excludedSymbols.length : '—'} symbols excluded / ${data.unresolvedEventCount ?? '—'} unresolved events · source coverage ${data.sourceCoverageComplete === true ? 'complete' : 'partial'}`;
    if (id === 'eodBreadth') return `${(data.history || []).length} sessions`;
    if (id === 'eodGroups') return `${(data.sectors || []).length} sectors`;
    if (id === 'liveFundamentals') return `${Object.keys(data.q || {}).length} quarterly`;
    if (id === 'concalls') return `${Object.keys(data.companies || {}).length} companies`;
    return '';
  }

  async function fetchFeed(id, opts = {}) {
    const spec = FEEDS.find(f => f.id === id);
    if (!spec) throw new Error(`Unknown feed: ${id}`);
    const cached = cache.get(id);
    if (!opts.force && cached?.ok && Date.now() - cached.loadedAt < FEED_CACHE_TTL_MS) return cached;
    if (cached) cache.delete(id);
    if (!opts.force && inflight.has(id)) return inflight.get(id);

    const p = (async () => {
      const started = performance.now();
      try {
        const res = await fetch(spec.url, { cache: opts.force ? 'no-store' : 'default', signal: AbortSignal.timeout(15000) });
        const ms = Math.round(performance.now() - started);
        if (!res.ok) {
          const entry = {
            ...spec,
            ok: false,
            status: res.status,
            ms,
            error: res.status === 404 ? 'Not published in this environment (HTTP 404)' : `HTTP ${res.status}`,
            data: null,
            asOf: '',
            count: '',
          };
          return entry;
        }
        const data = await res.json();
        const entry = {
          ...spec,
          ok: true,
          status: res.status,
          ms,
          error: '',
          data,
          loadedAt: Date.now(),
          asOf: extractAsOf(id, data),
          count: extractCount(id, data),
        };
        cache.set(id, entry);
        return entry;
      } catch (err) {
        const ms = Math.round(performance.now() - started);
        const entry = {
          ...spec,
          ok: false,
          status: 0,
          ms,
          error: err?.message || 'Network or JSON parse error',
          data: null,
          asOf: '',
          count: '',
        };
        return entry;
      } finally {
        if (inflight.get(id) === p) inflight.delete(id);
      }
    })();
    inflight.set(id, p);
    return p;
  }

  function getCached(id) {
    return cache.get(id) || null;
  }

  // ---------- IndexedDB (breakouts-eod-v1) — read/write compatible with legacy terminal ----------
  const IDB_NAME = 'breakouts-eod-v1';

  function openEodDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable in this browser.'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('symbols')) db.createObjectStore('symbols', { keyPath: 'symbol' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
    });
  }

  async function readEodSummary() {
    try {
      const db = await openEodDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(['symbols', 'meta'], 'readonly');
        const symStore = tx.objectStore('symbols');
        const metaStore = tx.objectStore('meta');
        const countReq = symStore.count();
        const metaReq = metaStore.get('info');
        let count = 0;
        let meta = null;
        countReq.onsuccess = () => { count = countReq.result || 0; };
        metaReq.onsuccess = () => { meta = metaReq.result || null; };
        const fail = () => {
          db.close();
          resolve({ available: false, count: 0, meta: {}, error: 'IndexedDB read error' });
        };
        tx.oncomplete = () => {
          db.close();
          resolve({ available: true, count, meta: meta || {} });
        };
        tx.onerror = fail;
        tx.onabort = fail;
      });
    } catch (err) {
      return { available: false, count: 0, meta: {}, error: err?.message || 'IndexedDB unavailable' };
    }
  }

  let serverEodRadarCache = null;
  let serverEodRadarAt = 0;
  let serverEodRadarPromise = null;

  function validateServerEodChart(rows, metric) {
    const isNum = v => typeof v === 'number' && Number.isFinite(v);
    if (!Array.isArray(rows) || !metric || !Number.isInteger(metric.n) ||
        metric.n < 1 || metric.n > 3000 || !/^\d{4}-\d{2}-\d{2}$/.test(String(metric.date || '')) ||
        !isNum(metric.close) || metric.close <= 0 ||
        rows.length !== metric.n || rows.at(-1)?.[0] !== metric.date ||
        rows.at(-1)?.[4] !== metric.close) return false;
    let previousDate = '';
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 6 || !/^\d{4}-\d{2}-\d{2}$/.test(String(row[0] || '')) ||
          row[0] <= previousDate || !row.slice(1).every(isNum)) return false;
      const [date, open, high, low, close, volume] = row;
      if (open <= 0 || high < Math.max(open, close, low) ||
          low > Math.min(open, close) || close <= 0 || volume < 0) return false;
      previousDate = date;
    }
    return true;
  }

  async function getServerEodRadar() {
    if (serverEodRadarCache && Date.now() - serverEodRadarAt < 30000) return serverEodRadarCache;
    if (serverEodRadarPromise) return serverEodRadarPromise;
    serverEodRadarPromise = (async () => {
      const response = await fetch('./eod/radar.json', {
        cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('Server EOD radar HTTP ' + response.status);
      const radar = await response.json();
      if (!radar || radar.schema !== 1 || !/^[a-f0-9]{24}$/.test(radar.version || '') ||
          !/^\d{4}-\d{2}-\d{2}$/.test(radar.latest || '') ||
          !Array.isArray(radar.metrics) || !radar.metrics.length || radar.count !== radar.metrics.length) {
        throw new Error('Invalid server EOD radar manifest');
      }
      serverEodRadarCache = radar;
      serverEodRadarAt = Date.now();
      return radar;
    })().finally(() => { serverEodRadarPromise = null; });
    return serverEodRadarPromise;
  }

  async function writeServerEodSymbol(symbol, rows, radar) {
    let db = null;
    try {
      db = await openEodDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['symbols', 'meta'], 'readwrite');
        tx.objectStore('symbols').put({ symbol, rows, version: radar.version, adjusted: radar.adjusted ?? null });
        tx.objectStore('meta').put({
          adjusted: radar.adjusted ?? null,
          source: 'CI-published NSE EOD chart · ' + radar.latest,
          updated: new Date().toISOString(),
          latest: radar.latest,
          version: radar.version,
        }, 'info');
        const fail = () => reject(tx.error || new Error('Failed to cache server EOD symbol'));
        tx.oncomplete = () => resolve();
        tx.onerror = fail;
        tx.onabort = fail;
      });
    } catch {
      // Rendering the validated server bars still succeeds when local storage is unavailable.
    } finally {
      try { db?.close(); } catch {}
    }
  }

  async function fetchServerEodSymbol(symbol, localRow) {
    const radar = await getServerEodRadar();
    const metric = radar.metrics.find(x => x?.symbol === symbol);
    if (!metric || metric.date > radar.latest) return null;
    const localRows = Array.isArray(localRow?.rows) ? localRow.rows : Array.isArray(localRow?.bars) ? localRow.bars : [];
    const localLatest = localRows.length ? String(localRows.at(-1)?.[0] || '') : '';
    if (localLatest && localLatest >= metric.date && localRow?.version === radar.version) return null;
    const url = './eod/' + radar.version + '/charts/' + encodeURIComponent(symbol) + '.json';
    const response = await fetch(url, {
      cache: 'no-cache', credentials: 'same-origin', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Server EOD chart HTTP ' + response.status);
    const rows = await response.json();
    if (!validateServerEodChart(rows, metric)) throw new Error('Server EOD chart failed validation for ' + symbol);
    await writeServerEodSymbol(symbol, rows, radar);
    return { symbol, rows, source: 'CI-published NSE EOD', latest: metric.date, version: radar.version };
  }

  async function readEodSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return null;
    let local = null;
    try {
      const db = await openEodDB();
      local = await new Promise((resolve) => {
        const tx = db.transaction('symbols', 'readonly');
        const req = tx.objectStore('symbols').get(sym);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
        const fail = () => { db.close(); resolve(null); };
        tx.oncomplete = () => db.close();
        tx.onerror = fail;
        tx.onabort = fail;
      });
    } catch {
      local = null;
    }
    try {
      const server = await fetchServerEodSymbol(sym, local);
      if (server) return server;
    } catch {
      // Keep the last locally validated bars available when the server is offline.
    }
    return local;
  }

  async function readAllEodData(maxSymbols = 0) {
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readonly');
      const data = {};
      let meta = null;
      let n = 0;
      const metaReq = tx.objectStore('meta').get('info');
      metaReq.onsuccess = () => { meta = metaReq.result || {}; };
      const cursorReq = tx.objectStore('symbols').openCursor();
      cursorReq.onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (!maxSymbols || n < maxSymbols) {
          const val = c.value;
          const rows = Array.isArray(val?.rows) ? val.rows : Array.isArray(val?.bars) ? val.bars : [];
          if (rows.length) {
            data[val.symbol] = rows;
            n++;
          }
          c.continue();
        }
      };
      const fail = () => { db.close(); reject(tx.error || new Error('Failed reading EOD database.')); };
      tx.oncomplete = () => { db.close(); resolve({ data, meta: meta || {}, count: n }); };
      tx.onerror = fail;
      tx.onabort = fail;
    });
  }

  async function writeEodBackup(payload) {
    if (!payload || payload.format !== 'breakouts-eod-v1' || !payload.data || typeof payload.data !== 'object') {
      throw new Error('Invalid EOD backup format. Expected { format: "breakouts-eod-v1", adjusted, data }.');
    }
    const entries = Object.entries(payload.data);
    if (!entries.length) throw new Error('EOD backup contains no symbols.');
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readwrite');
      const symStore = tx.objectStore('symbols');
      let count = 0;
      for (const [symbol, rows] of entries) {
        if (!/^[A-Z0-9&_.-]{1,40}$/.test(symbol) || !Array.isArray(rows) || !rows.length) continue;
        const clean = rows
          .filter(r => Array.isArray(r) && r.length >= 6 && /^\d{4}-\d{2}-\d{2}$/.test(r[0]))
          .sort((a, b) => a[0].localeCompare(b[0]));
        if (!clean.length) continue;
        symStore.put({ symbol, rows: clean });
        count++;
      }
      tx.objectStore('meta').put({
        adjusted: payload.adjusted ?? null,
        source: String(payload.source || 'Imported breakouts-eod-v1 backup'),
        updated: new Date().toISOString(),
      }, 'info');
      const fail = () => { db.close(); reject(tx.error || new Error('Failed writing EOD database.')); };
      tx.oncomplete = () => { db.close(); resolve(count); };
      tx.onerror = fail;
      tx.onabort = fail;
    });
  }

  async function clearEodDB() {
    const db = await openEodDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['symbols', 'meta'], 'readwrite');
      tx.objectStore('symbols').clear();
      tx.objectStore('meta').clear();
      const fail = () => { db.close(); reject(tx.error || new Error('Failed clearing EOD database.')); };
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = fail;
      tx.onabort = fail;
    });
  }

  // ---------- Lazy loader for embedded mcFull & mcapitalData in ./index.html ----------
  let embeddedPromise = null;
  let embeddedCache = null;

  function safeExternalUrl(raw) {
    try {
      const u = new URL(String(raw || ''));
      if (u.protocol !== 'https:') return '';
      const host = u.hostname.toLowerCase();
      const allowed = [
        'nseindia.com', 'www.nseindia.com', 'nsearchives.nseindia.com',
        'bseindia.com', 'www.bseindia.com',
        'www.screener.in', 'screener.in',
        'www.divislabs.com', 'www.rossari.com',
      ];
      if (allowed.includes(host) || host.endsWith('.nseindia.com') || host.endsWith('.bseindia.com')) {
        return u.href;
      }
      return '';
    } catch {
      return '';
    }
  }

  async function loadEmbeddedBaseline() {
    if (embeddedCache?.ok) return embeddedCache;
    if (embeddedPromise) return embeddedPromise;
    embeddedPromise = (async () => {
      try {
        // Fast path: reuse CI-published data/company-metrics-baseline.json (no 8 MB HTML download,
        // and respects apply_live_fundamentals.py stripping raw mcapitalData from published pages).
        const baseRes = await fetch('./data/company-metrics-baseline.json', { cache: 'no-cache', signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (baseRes && baseRes.ok) {
          const baseJson = await baseRes.json();
          if (baseJson && typeof baseJson === 'object' && baseJson.m && typeof baseJson.m === 'object') {
            const mcFull = {
              m: baseJson.m || {},
              q: baseJson.q || {},
              h: baseJson.h || {},
              p: baseJson.p || {},
              s: baseJson.s || {},
              i: Array.isArray(baseJson.i) ? baseJson.i : [],
            };
            const mcDate = String(baseJson.asOf || '2026-12-13');
            embeddedCache = { ok: true, mcDate, mcFull, announcements: {}, error: '' };
            return embeddedCache;
          }
        }

        // Local/legacy fallback: parse embedded JSON from index.html (or legacy v1.html).
        let html = '';
        for (const candidate of ['./index.html', './v1.html']) {
          const res = await fetch(candidate, { cache: 'force-cache', signal: AbortSignal.timeout(20000) }).catch(() => null);
          if (!res || !res.ok) continue;
          const text = await res.text();
          if (text.includes('const mcFull=')) {
            html = text;
            break;
          }
        }
        if (!html) throw new Error('Baseline dataset unavailable (company-metrics-baseline.json / index.html)');
        let mcFull = { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] };
        let announcements = {};
        let mcDate = '2026-12-13';

        const dtMatch = html.match(/mcDate='(\d{4}-\d{2}-\d{2})'/);
        if (dtMatch) mcDate = dtMatch[1];

        const mcIdx = html.indexOf('const mcFull=');
        if (mcIdx >= 0) {
          const jsonStart = mcIdx + 'const mcFull='.length;
          const jsonEnd = html.indexOf('};', jsonStart);
          if (jsonEnd > jsonStart) {
            mcFull = JSON.parse(html.slice(jsonStart, jsonEnd + 1));
          }
        }

        const capTag = '<script type="application/json" id="mcapitalData">';
        const capIdx = html.indexOf(capTag);
        if (capIdx >= 0) {
          const start = capIdx + capTag.length;
          const end = html.indexOf('</script>', start);
          if (end > start) {
            announcements = JSON.parse(html.slice(start, end));
          }
        }

        embeddedCache = { ok: true, mcDate, mcFull, announcements, error: '' };
        return embeddedCache;
      } catch (err) {
        return {
          ok: false,
          mcDate: '',
          mcFull: { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] },
          announcements: {},
          error: err?.message || 'Could not load baseline data',
        };
      } finally {
        embeddedPromise = null;
      }
    })();
    return embeddedPromise;
  }

  function isFinancialCompany(sector, group, sub) {
    const s = `${sector || ''} ${group || ''} ${sub || ''}`.toLowerCase();
    return /\b(bank|banks|banking|nbfc|housing finance|microfinance|insurance|life insurance|general insurance|financial service|wealth|asset management|broking|stockbroking|lending)\b/.test(s);
  }

  async function getCompanyBundle(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const [taxFeed, base, liveFund, liveEv, concallFeed, annualHistory, adjustmentFeed] = await Promise.all([
      fetchFeed('taxonomy'),
      loadEmbeddedBaseline(),
      fetchFeed('liveFundamentals'),
      fetchFeed('liveEvents'),
      fetchFeed('concalls'),
      loadPhdAnnual(sym),
      fetchFeed('eodAdjustmentStatus'),
    ]);

    let sector = '', group = '', subIndustry = '';
    if (taxFeed.ok && taxFeed.data?.map?.[sym]) {
      const info = taxFeed.data.map[sym];
      if (Array.isArray(info)) {
        sector = taxFeed.data.sectors?.[info[0]] || '';
        group = taxFeed.data.groups?.[info[1]] || '';
        subIndustry = taxFeed.data.subIndustries?.[info[2]] || '';
      } else {
        sector = info.sector || '';
        group = info.group || '';
        subIndustry = info.subIndustry || '';
      }
    }

    const mc = base.mcFull || { m: {}, q: {}, h: {}, p: {}, s: {}, i: [] };
    const mRow = mc.m?.[sym] || null;
    const baseQ = Array.isArray(mc.q?.[sym]) ? mc.q[sym] : [];
    const liveQ = liveFund.ok && Array.isArray(liveFund.data?.q?.[sym]) ? liveFund.data.q[sym] : [];
    const qMap = new Map();
    for (const r of baseQ) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
    for (const r of liveQ) if (Array.isArray(r) && r[0]) qMap.set(r[0], r);
    const quarters = [...qMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

    const baseH = Array.isArray(mc.h?.[sym]) ? mc.h[sym] : [];
    const liveH = liveFund.ok && Array.isArray(liveFund.data?.h?.[sym]) ? liveFund.data.h[sym] : [];
    const hMap = new Map();
    for (const r of baseH) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
    for (const r of liveH) if (Array.isArray(r) && r[0]) hMap.set(r[0], r);
    const holdings = [...hMap.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

    const pledgeRow = liveFund.ok ? (liveFund.data?.pledge?.[sym] || null) : null;
    const peHistory = Array.isArray(mc.p?.[sym]) ? mc.p[sym] : [];
    const baselineStatements = mc.s?.[sym] || null;
    const annualSelection = selectAnnualStatementSource(annualHistory, baselineStatements);
    const statements = annualSelection.statements;
    const statementMeta = annualSelection.meta;
    const xMeta = liveFund.ok ? (liveFund.data?.meta?.[sym] || null) : null;

    // Merge announcements (live-events.json + embedded mcapitalData)
    const anns = [];
    const seenUrl = new Set();
    const liveRows = liveEv.ok ? (Array.isArray(liveEv.data?.events) ? liveEv.data.events : Array.isArray(liveEv.data?.rows) ? liveEv.data.rows : []) : [];
    for (const ev of liveRows) {
      if ((ev?.symbol || '').toUpperCase() !== sym) continue;
      const url = safeExternalUrl(ev.url || ev.pdf || ev.link);
      const key = `${ev.date}|${url || ev.headline || ev.title}`;
      if (seenUrl.has(key)) continue;
      seenUrl.add(key);
      anns.push({
        date: ev.date || '',
        tags: Array.isArray(ev.tags) ? ev.tags : [],
        summary: ev.summary || ev.headline || ev.title || '',
        title: ev.title || ev.headline || '',
        url,
        source: 'Live exchange feed',
      });
    }
    const baseAnns = Array.isArray(base.announcements?.[sym]) ? base.announcements[sym] : [];
    for (const a of baseAnns) {
      if (!Array.isArray(a)) continue;
      const url = safeExternalUrl(a[3]);
      const key = `${a[0]}|${url || a[4]}`;
      if (seenUrl.has(key)) continue;
      seenUrl.add(key);
      anns.push({
        date: a[0] || '',
        tags: Array.isArray(a[1]) ? a[1] : [],
        summary: a[2] || '',
        title: a[4] || '',
        url,
        source: `MCapital snapshot (${base.mcDate})`,
      });
    }
    anns.sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const concalls = concallFeed.ok && Array.isArray(concallFeed.data?.companies?.[sym])
      ? concallFeed.data.companies[sym]
      : [];

    const adjustmentData = adjustmentFeed.ok && adjustmentFeed.data && typeof adjustmentFeed.data === 'object'
      ? adjustmentFeed.data : null;
    const unresolvedAdjustmentSymbols = Array.isArray(adjustmentData?.excludedSymbols)
      ? adjustmentData.excludedSymbols.map(x => String(x).toUpperCase()) : [];
    const eodAdjustmentStatus = adjustmentData ? {
      latest: adjustmentData.latest || null,
      status: adjustmentData.status || 'unknown',
      complete: adjustmentData.complete === true,
      excluded: unresolvedAdjustmentSymbols.includes(sym),
      unresolvedEventCount: Number.isInteger(adjustmentData.unresolvedEventCount) ? adjustmentData.unresolvedEventCount : null,
      source: adjustmentData.source || null,
      sourceCommit: adjustmentData.sourceCommit || null,
      sourceCoverageComplete: adjustmentData.sourceCoverageComplete === true,
      sourceCoverageScope: Array.isArray(adjustmentData.sourceCoverageScope) ? adjustmentData.sourceCoverageScope : [],
      sourceCoverageExcludedTypes: Array.isArray(adjustmentData.sourceCoverageExcludedTypes) ? adjustmentData.sourceCoverageExcludedTypes : [],
      sourceCoverageNote: String(adjustmentData.sourceCoverageNote || ''),
    } : null;

    // Peers in same group (or sector fallback)
    const peers = [];
    if (taxFeed.ok && (group || sector) && mc.m) {
      const taxMap = taxFeed.data.map || {};
      const secs = taxFeed.data.sectors || [];
      const grps = taxFeed.data.groups || [];
      for (const [s, info] of Object.entries(taxMap)) {
        if (s === sym) continue;
        const pSec = Array.isArray(info) ? (secs[info[0]] || '') : (info?.sector || '');
        const pGrp = Array.isArray(info) ? (grps[info[1]] || '') : (info?.group || '');
        if ((group && pGrp === group) || (!group && sector && pSec === sector)) {
          const pm = mc.m[s];
          if (pm) {
            peers.push({
              symbol: s,
              name: pm[0] || s,
              mcapCr: pm[1],
              pe: pm[2],
              pb: pm[3],
              divYield: pm[4],
              roe: pm[5],
              roce: pm[6],
              de: pm[7],
              promoter: pm[8],
            });
          }
        }
      }
      peers.sort((a, b) => (Number(b.mcapCr) || 0) - (Number(a.mcapCr) || 0));
    }

    const basisLabel = xMeta?.basis
      ? `${xMeta.basis} (NSE XBRL quarterly data)`
      : statementMeta?.source === 'PhdSatyam/Phddata' && statementMeta?.basis
        ? `Annual ${statementMeta.basis} (PhdSatyam/Phddata)`
        : baselineStatements
          ? 'Basis not explicitly tagged in MCapital baseline (verify against filing)'
          : liveQ.length
            ? 'NSE XBRL'
            : `MCapital baseline (${base.mcDate || 'undated'}) — verify consolidated vs standalone`;

    return {
      symbol: sym,
      name: mRow?.[0] || xMeta?.name || sym,
      sector,
      group,
      subIndustry,
      isFinancial: isFinancialCompany(sector, group, subIndustry),
      mcDate: base.mcDate,
      baselineOk: base.ok,
      baselineError: base.error,
      liveFundOk: liveFund.ok,
      liveFundSource: liveFund.ok ? String(liveFund.data?.source || liveFund.source || 'Source not declared') : 'Not available',
      liveFundTermsStatus: liveFund.ok ? String(liveFund.data?.source_terms_status || 'unverified') : 'Not available',
      liveEventsOk: liveEv.ok,
      liveEventsSource: liveEv.ok ? (Array.isArray(liveEv.data?.sources) ? liveEv.data.sources.join(' + ') : 'External event mirrors') : 'Not available',
      liveEventsTermsStatus: liveEv.ok ? String(liveEv.data?.source_terms_status || 'unverified') : 'Not available',
      concallOk: concallFeed.ok,
      concallStatus: concallFeed.ok ? concallFeed.data?.ai_status || null : null,
      concallMeta: concallFeed.ok ? { upstream: String(concallFeed.data?.upstream || ''), revision: String(concallFeed.data?.rev || ''), noteLicenseStatus: String(concallFeed.data?.note_license_status || 'unverified') } : null,
      eodAdjustmentStatus,
      basisLabel,
      xMeta,
      ratios: mRow ? {
        mcapCr: mRow[1],
        pe: mRow[2],
        pb: mRow[3],
        divYield: mRow[4],
        roe: mRow[5],
        roce: mRow[6],
        de: mRow[7],
        promoter: mRow[8],
        capTier: mRow[9] || '',
      } : null,
      quarters,
      holdings,
      pledgeRow,
      peHistory,
      statements,
      statementMeta,
      announcements: anns,
      concalls,
      peers: peers.slice(0, 15),
    };
  }

  window.T1Data = {
    FEEDS,
    fetchFeed,
    getCached,
    readEodSummary,
    readEodSymbol,
    readAllEodData,
    writeEodBackup,
    clearEodDB,
    safeExternalUrl,
    loadEmbeddedBaseline,
    isFinancialCompany,
    normalizePhdAnnual,
    normalizePhdBRSR,
    getCompanyBRSR,
    statementPeriodMeta,
    selectAnnualStatementSource,
    getCompanyBundle,
  };
})();
