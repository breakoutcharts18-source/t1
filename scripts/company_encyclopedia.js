/* Company Intelligence Encyclopedia — chart-side dossier.
 * This layer adds a persistent, source-labelled company dossier beside the chart.
 * It deliberately reports coverage gaps rather than inventing company facts.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const tabs = document.querySelector('.researchTabs');
  const body = $('researchBody');
  if (!tabs || !body || $('researchEncyclopediaTab')) return;

  const tab = document.createElement('button');
  tab.type = 'button';
  tab.id = 'researchEncyclopediaTab';
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-selected', 'false');
  tab.textContent = 'Company dossier';
  tab.title = 'Company fundamentals, ownership and filing history';
  tabs.append(tab);

  const pane = document.createElement('section');
  pane.id = 'researchEncyclopedia';
  pane.setAttribute('role', 'tabpanel');
  pane.hidden = true;
  body.append(pane);

  const sections = [
    ['A','Company identity & history','Legal name, incorporation, listing history, registered office, group structure and corporate milestones.'],
    ['B','Business model','Products, services, revenue streams, pricing model, distribution and economics of the business.'],
    ['C','Customers & concentration','Key customers, customer concentration, supplier dependence, contract duration and renewal risk.'],
    ['D','Demand & industry','Industry size, demand drivers, cyclicality, value chain, regulation and structural growth.'],
    ['E','Economic moat & competition','Competitive position, market share, switching costs, brands, cost advantages and named peers.'],
    ['F','Financial statements','Annual and quarterly profit & loss, balance sheet and cash-flow statements; consolidated and standalone kept separate.'],
    ['G','Growth & guidance','Revenue, profit and EPS growth; capacity, order book, expansion, management guidance and delivery history.'],
    ['H','Health of balance sheet','Debt, net cash, liquidity, interest cover, receivables, inventory, working capital and contingent liabilities.'],
    ['I','Investment & capital expenditure','Capex history, projects, utilisation, commissioning, asset turns and return on incremental capital.'],
    ['J','Joint ventures & subsidiaries','Subsidiaries, associates, JVs, ownership, contribution, guarantees and material inter-company exposure.'],
    ['K','Key ratios & returns','ROE, ROCE, ROIC, ROA, gross/EBITDA/EBIT/net margins, leverage and efficiency ratios.'],
    ['L','Leadership & governance','Promoters, board, key management, remuneration, auditor changes, related-party transactions and governance concerns.'],
    ['M','Margins & operating leverage','Gross margin, EBITDA, EBIT and net margin history; mix effects, cost drivers and operating leverage.'],
    ['N','Non-recurring items & earnings quality','Exceptional items, other income, accruals, cash conversion, capitalised expenses and recurring versus reported earnings.'],
    ['O','Ownership & shareholding','Promoter, FII, DII, mutual fund and public holdings; quarter-on-quarter changes, pledges and filing provenance.'],
    ['P','Profitability & cash generation','PAT versus CFO, free cash flow, cash conversion, dividends, buybacks and funding of growth.'],
    ['Q','Quarterly performance','At least 12–20 quarters where sources support it, with comparable periods, filing dates and reported basis.'],
    ['R','Risks & red flags','Litigation, regulatory actions, auditor qualifications, pledges, dilution, customer/supplier concentration and execution risks.'],
    ['S','Segments & geography','Segment revenue/profit, geographic mix, segment assets, eliminations and changing business mix.'],
    ['T','Trading & valuation','P/E, P/B, EV/EBITDA, EV/Sales, dividend yield, FCF yield, historical ranges and peer comparisons.'],
    ['U','Use of capital','Acquisitions, divestments, dividends, buybacks, equity issuance, debt repayment and capital-allocation outcomes.'],
    ['V','Valuation scenarios','Bull/base/bear assumptions, growth and margin sensitivity, valuation methods and implied expectations.'],
    ['W','Working capital','Receivable days, inventory days, payable days, cash-conversion cycle and working-capital intensity.'],
    ['X','Exchange filings & documents','Annual reports, financial results, investor presentations, corporate announcements, concalls and transcripts.'],
    ['Y','Year-by-year timeline','Financial inflections, management changes, corporate actions, major projects and material disclosures.'],
    ['Z','Investment thesis & conclusion','Evidence-backed strengths, weaknesses, catalysts, valuation risks, unanswered questions and thesis-change triggers.']
  ];

  const css = document.createElement('style');
  css.textContent = `
    #researchEncyclopedia{font-size:12px;line-height:1.55;color:var(--ink)}
    #researchEncyclopedia .encIntro{padding:10px 11px;border:1px solid var(--line);border-radius:8px;background:var(--accent);margin-bottom:12px}
    #researchEncyclopedia .encIntro strong{display:block;font-size:13px;margin-bottom:3px}
    #researchEncyclopedia .encMeta{color:var(--muted);font-size:10px}
    #researchEncyclopedia .encSection{border:1px solid var(--line);border-radius:8px;margin:7px 0;background:#fff;overflow:hidden}
    #researchEncyclopedia .encSection summary{list-style:none;cursor:pointer;padding:10px;display:flex;align-items:center;gap:9px;font-weight:650}
    #researchEncyclopedia .encSection summary::-webkit-details-marker{display:none}
    #researchEncyclopedia .encLetter{width:23px;height:23px;display:grid;place-items:center;border-radius:5px;background:var(--accent);color:var(--green);font-weight:800;flex:none}
    #researchEncyclopedia .encBody{padding:0 11px 11px 42px;color:var(--muted)}
    #researchEncyclopedia .encBody p{margin:5px 0}
    #researchEncyclopedia .encStatus{font-size:10px;font-weight:700;letter-spacing:.3px;text-transform:uppercase}
    #researchEncyclopedia .encStatus.partial{color:#93651a}
    #researchEncyclopedia .encStatus.unavailable{color:var(--muted)}
    #researchEncyclopedia a{color:var(--green);text-decoration:none}
    #researchEncyclopedia a:hover{text-decoration:underline}
    #researchEncyclopedia .encLinks{display:flex;flex-wrap:wrap;gap:9px;margin:8px 0}
    #researchEncyclopedia .encTableWrap{overflow:auto;margin:8px 0}
    #researchEncyclopedia table{border-collapse:collapse;width:100%;font-size:10px;white-space:nowrap}
    #researchEncyclopedia th,#researchEncyclopedia td{padding:6px 7px;border-bottom:1px solid var(--line);text-align:right}
    #researchEncyclopedia th:first-child,#researchEncyclopedia td:first-child{text-align:left}
    #researchEncyclopedia .encSearch{width:100%;padding:8px;border:1px solid var(--line);border-radius:6px;margin:8px 0}
    .researchTabs{display:flex!important;gap:8px;flex-wrap:wrap;align-items:stretch}
    #researchEncyclopediaTab{white-space:nowrap;flex:1 1 auto;min-width:max-content}
    .researchTabs [data-research]{flex:1 1 0;min-width:0}
  `;
  css.textContent += `
    #researchEncyclopedia{font-size:12px;line-height:1.55;color:var(--fg,var(--ink))}
    #researchEncyclopedia .encIntro{padding:12px 14px;border:1px solid var(--edge,var(--line));border-radius:9px;background:var(--pane,#fff);margin-bottom:10px}
    #researchEncyclopedia .encIntro strong{font-size:14px;font-weight:700;letter-spacing:-.02em}
    #researchEncyclopedia .encMeta{color:var(--faint,var(--muted));font-size:10px;line-height:1.5}
    #researchEncyclopedia .encQuickNav{display:flex;gap:5px;flex-wrap:wrap;margin:8px 0 11px}
    #researchEncyclopedia .encQuickNav button{border:1px solid var(--edge,var(--line));border-radius:6px;background:transparent;color:var(--faint,var(--muted));font-size:10.5px;padding:5px 8px}
    #researchEncyclopedia .encQuickNav button:hover{background:var(--tint,var(--accent));color:var(--fg,var(--ink))}
    #researchEncyclopedia .encSearch{height:36px;background:var(--pane,#fff);color:var(--fg,var(--ink));border:1px solid var(--edge,var(--line));border-radius:7px;margin:0 0 8px}
    #researchEncyclopedia .encSections{border-top:1px solid var(--edge,var(--line))}
    #researchEncyclopedia .encSection{border:0;border-bottom:1px solid var(--edge,var(--line));border-radius:0;margin:0;background:transparent;overflow:visible}
    #researchEncyclopedia .encSection summary{padding:10px 3px;gap:9px;font-size:12px;font-weight:620}
    #researchEncyclopedia .encSection summary:hover{background:var(--tint,var(--accent))}
    #researchEncyclopedia .encLetter{width:20px;height:20px;border:1px solid var(--edge,var(--line));border-radius:5px;background:transparent;color:var(--faint,var(--muted));font-size:10px;font-weight:700}
    #researchEncyclopedia .encBody{padding:2px 4px 13px 32px;color:var(--fg,var(--ink))}
    #researchEncyclopedia .encStatus{font-size:9px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--faint,var(--muted))}
    #researchEncyclopedia .encStatus.partial{color:#a16b16}
    #researchEncyclopedia .encStatus.unavailable{color:var(--faint,var(--muted))}
    #researchEncyclopedia .encLinks{gap:6px 12px}
    #researchEncyclopedia .encLinks a{font-size:10.5px}
    #researchEncyclopedia .encTableWrap{border:1px solid var(--edge,var(--line));border-radius:7px}
    #researchEncyclopedia table{font-size:10.5px}
    #researchEncyclopedia th{color:var(--faint,var(--muted));font-weight:600}
    #researchEncyclopedia td{color:var(--fg,var(--ink))}
    #researchEncyclopedia .encManagement{margin-bottom:9px}
    #researchEncyclopedia .encReadBtn{font-size:10px;font-weight:600;padding:3px 7px;margin-left:6px;border:1px solid var(--edge,var(--line));border-radius:5px;background:var(--pad,var(--accent));color:var(--key,var(--green));cursor:pointer}
    #researchEncyclopedia .encReadBtn:hover{background:var(--tint,var(--accent))}
    #researchEncyclopedia .encReaderRow td{text-align:left;white-space:normal;padding:8px 6px}
    #researchEncyclopedia .encConcallText{white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;font-size:11px;line-height:1.58;margin:0;padding:10px;border:1px solid var(--edge,var(--line));border-radius:7px;background:var(--pad,var(--accent));color:var(--fg,var(--ink));max-height:420px;overflow:auto}
    @media(max-width:600px){
      #researchEncyclopedia .encIntro{padding:10px}
      #researchEncyclopedia .encSection summary{gap:7px;padding:10px 2px}
      #researchEncyclopedia .encBody{padding-left:8px}
      #researchEncyclopedia .encSection summary .encStatus{max-width:42%;text-align:right}
      #researchEncyclopedia .encQuickNav{gap:4px}
    }
  `;
  document.head.append(css);

  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const link = (url, label) => `<a href="${safe(url)}" target="_blank" rel="noopener noreferrer">${safe(label)} ↗</a>`;
  let activeSymbol = '';
  let loadId = 0;
  const cache = new Map();

  function setTab(open) {
    pane.hidden = !open;
    $('researchFinance').hidden = open;
    $('researchStory').hidden = open;
    for (const b of tabs.querySelectorAll('[role="tab"]')) b.setAttribute('aria-selected', String(open ? b === tab : b !== tab && b.getAttribute('aria-selected') === 'true'));
    tab.setAttribute('aria-selected', String(open));
    if (open) render();
  }
  tab.addEventListener('click', () => setTab(true));
  for (const b of tabs.querySelectorAll('[data-research]')) {
    b.addEventListener('click', () => {
      pane.hidden = true;
      tab.setAttribute('aria-selected', 'false');
    });
  }

  let companyMasterPromise = null;
  async function loadCompanyMaster(sym) {
    if (!companyMasterPromise) {
      companyMasterPromise = (async () => {
        try {
          const response = await fetch('./data/company-master.json', {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12000)});
          if (!response.ok) return null;
          const payload = await response.json();
          if (payload?.schema !== 't1-company-master-v1' || !Array.isArray(payload.companies)) return null;
          return payload;
        } catch { return null; }
      })();
    }
    const payload = await companyMasterPromise;
    if (!payload) return null;
    const matches = payload.companies.filter(row => row && (row.symbol === sym || row.source_symbol === sym));
    return matches.find(row => row.exchange === 'XNSE') || matches[0] || null;
  }

  function isDemoSymbol(sym) {
    return /^DEMO-/i.test(String(sym || ''));
  }

  function currentSymbol() {
    const raw = $('rightSymbol')?.textContent?.trim().toUpperCase() || '';
    return /^[A-Z0-9&_.-]{1,40}$/.test(raw) && raw !== '—' ? raw : '';
  }

  const dossierCache = new Map();
  let liveFundamentalsPromise = null;
  let liveEventsPromise = null;
  let liveConcallIndexPromise = null;
  async function loadConcallIndex(sym) {
    if (!liveConcallIndexPromise) {
      liveConcallIndexPromise = (async () => {
        try {
          const response = await fetch('./data/concall-index.json', {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(15000)});
          return response.ok ? await response.json() : null;
        } catch { return null; }
      })();
    }
    const payload = await liveConcallIndexPromise;
    const companies = payload?.companies && typeof payload.companies === 'object' ? payload.companies : {};
    return {meta:payload, calls:Array.isArray(companies[sym]) ? companies[sym] : []};
  }
  async function loadCompanyEvents(sym) {
    if (!liveEventsPromise) {
      liveEventsPromise = (async () => {
        try {
          if (typeof window.__t1GetLiveEvents === 'function') return await window.__t1GetLiveEvents();
          const response = await fetch('./data/live-events.json', {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12000)});
          return response.ok ? await response.json() : null;
        } catch { return null; }
      })();
    }
    const payload = await liveEventsPromise;
    const rows = Array.isArray(payload?.events) ? payload.events : [];
    return {meta:payload, events:rows.filter(e => e.symbol === sym && Array.isArray(e.tags) &&
      (e.tags.includes('earnings_call') || e.tags.includes('investor_presentation')))};
  }

  function safeSummaryUrl(u) {
    return typeof u === 'string' && /^https:\/\/github\.com\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\/[^#?]+$/.test(u) ? u : '';
  }
  function safeSummaryRawUrl(u) {
    return typeof u === 'string' && /^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[0-9a-f]{40}\/summaries\/[^#?]+$/.test(u) ? u : '';
  }
  function safeBsePdfUrl(u) {
    return typeof u === 'string' && /^https:\/\/www\.bseindia\.com\/xml-data\/corpfiling\/Attach(?:Live|His)\/[0-9a-f-]{36}\.pdf$/i.test(u) ? u : '';
  }
  function summaryLinksFor(c, rev) {
    const pinnedUrl = safeSummaryUrl(c?.note_url);
    const pinnedRaw = safeSummaryRawUrl(c?.note_raw_url);
    if (pinnedUrl || pinnedRaw) return { url: pinnedUrl, raw: pinnedRaw };
    const notePath = typeof c?.note === 'string' && /^summaries\/[^/\\\x00-\x1f]{1,120}\/[^/\\\x00-\x1f]{1,210}\.md$/.test(c.note) && !c.note.includes('..') ? c.note : '';
    const okRev = typeof rev === 'string' && /^[a-f0-9]{40}$/.test(rev);
    if (!notePath || !okRev) return { url: '', raw: '' };
    const encoded = notePath.split('/').map(encodeURIComponent).join('/');
    return {
      url: 'https://github.com/prasoonvj-del/concalls/blob/' + rev + '/' + encoded,
      raw: 'https://raw.githubusercontent.com/prasoonvj-del/concalls/' + rev + '/' + encoded
    };
  }

  function concallMarkup(sym, eventData, callData) {
    const rows = eventData?.events || [];
    const calls = callData?.calls || [];
    const rev = callData?.meta?.rev || '';
    const publishedCount = calls.filter(c => {
      const s = summaryLinksFor(c, rev);
      return Boolean(s.url || s.raw);
    }).length;
    const transcriptRows = calls.map(c => {
      const report = c.report && typeof c.report === 'object' ? c.report : null;
      const fallbackPdf = c.file ? 'https://www.bseindia.com/xml-data/corpfiling/Attach'+(c.bucket === 'Live' ? 'Live' : 'His')+'/'+encodeURIComponent(c.file) : '';
      const pdf = safeBsePdfUrl(report?.pdf) || safeBsePdfUrl(c.pdf) || fallbackPdf;
      const evidence = Array.isArray(report?.evidence) ? report.evidence : [];
      const goals = Array.isArray(report?.goals) ? report.goals : [];
      const guidance = Array.isArray(report?.guidance) ? report.guidance : [];
      const ai = report?.ai && report.ai.version === 1 && report.ai.source_sha256 === report.sha ? report.ai : null;
      const ext = summaryLinksFor(c, rev);
      const hasExt = Boolean(ext.url || ext.raw);
      const summary = evidence.slice(0,4).map(x => safe(x.topic || x.text || '')).filter(Boolean).join(' · ');
      const targets = goals.slice(0,3).map(x => safe([x.metric,x.span,x.low!=null?(x.high!=null?x.low+'–'+x.high:String(x.low)):null].filter(Boolean).join(' '))).filter(Boolean).join(' · ');
      const outlook = guidance.slice(0,3).map(x => safe(x.text || '')).filter(Boolean).join(' | ');
      const aiGroups = ai ? ['positives','risks','execution','guidance','qa','watchlist'].map(key => {
        const rows = Array.isArray(ai[key]) ? ai[key].slice(0,4) : [];
        return rows.length ? '<div class="encMeta"><strong>'+safe(key.replace('_',' '))+':</strong> '+rows.map(x=>safe(x.text)+' '+link(pdf+'#page='+x.page,'p. '+x.page)).join(' · ')+'</div>' : '';
      }).join('') : '';
      const aiBlock = ai ? '<div class="encAiBrief"><strong>AI transcript brief · '+safe(ai.model||'OpenAI')+'</strong><p>'+safe(ai.summary)+'</p>'+aiGroups+'<span class="encMeta">Generated '+safe(ai.generated_at||'')+' · cited transcript pages</span></div>' : '';
      const badge = hasExt
        ? '<span class="encStatus partial">Published AI summary</span>'
        : report
          ? '<span class="encStatus partial">Transcript indexed</span>'+(ai?'<div class="encStatus partial">AI brief available</div>':'')
          : '<span class="encStatus unavailable">Transcript link only</span>';
      const unverified = Array.isArray(c.note_unverified) && c.note_unverified.length
        ? '<div class="encMeta">Provider flagged '+c.note_unverified.length+' unverified figure(s): '+safe(c.note_unverified.slice(0,5).join(', '))+'</div>' : '';
      const unchecked = Array.isArray(c.note_metrics_unchecked) && c.note_metrics_unchecked.length
        ? '<div class="encMeta">Unchecked metrics: '+safe(c.note_metrics_unchecked.slice(0,5).join(', '))+'</div>' : '';
      const extActions = hasExt
        ? (ext.raw ? '<button type="button" class="encReadBtn" data-concall-raw="'+safe(ext.raw)+'">Read summary</button>' : '')+
          (ext.url ? ' '+link(ext.url,'Provider summary ↗') : '')+
          '<div class="encMeta">Externally published · '+safe(c.note_model||'Model not disclosed')+' · prasoonvj-del/concalls (licence unverified)</div>'+
          unverified+unchecked
        : '';
      return '<tr><td>'+safe(c.date||'—')+'</td><td>'+safe(c.period||'Earnings call')+'</td><td>'+badge+'</td><td>'+link(pdf, report?'Open source transcript PDF':'Open exchange PDF')+extActions+(summary?'<div class="encMeta">'+summary+'</div>':'')+(targets?'<div class="encMeta">Comparable numeric targets: '+targets+'</div>':'')+(outlook?'<div class="encMeta">Management outlook: '+outlook+'</div>':'')+aiBlock+'</td></tr>';
    }).join('');
    const links = [
      link('https://www.screener.in/company/'+encodeURIComponent(sym)+'/consolidated/','Screener company documents & concall area'),
      link('https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol='+encodeURIComponent(sym),'NSE company announcements'),
      link('https://www.bseindia.com/corporates/ann.html','BSE corporate announcements')
    ];
    const eventList = rows.length ? '<div class="encTableWrap"><table><thead><tr><th>Date</th><th>Document / notice</th><th>Type</th><th>Source</th></tr></thead><tbody>'+
      rows.slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))).map(e=>{
        const url = e.url && /^https:\/\//i.test(e.url) ? link(e.url,'Open filing / document') : '—';
        const kind = e.tags.includes('investor_presentation') ? 'Investor presentation' : 'Concall notice';
        return '<tr><td>'+safe(e.date||'—')+'</td><td>'+safe(e.title||e.summary||'Exchange disclosure')+'</td><td>'+kind+'</td><td>'+url+'</td></tr>';
      }).join('')+'</tbody></table></div>' : '<p class="encStatus unavailable">No recent matching exchange notices in the event feed.</p>';
    const transcripts = calls.length ? '<h4>Actual transcript archive · '+calls.length+' calls</h4><div class="encTableWrap"><table><thead><tr><th>Date</th><th>Period</th><th>Evidence</th><th>Source / extracted insights</th></tr></thead><tbody>'+transcriptRows+'</tbody></table></div>' : '<p class="encStatus unavailable">No transcript records were returned for this company by the public transcript index.</p>';
    const checked = eventData?.meta?.checked_at_utc || callData?.meta?.checked || 'timestamp unavailable';
    const legacyAiCount = calls.filter(c=>c.report?.ai?.version===1&&c.report.ai.source_sha256===c.report.sha).length;
    return '<div class="encIntro"><strong>Management commentary · Concalls · Investor presentations</strong><span class="encMeta">Exchange-event refresh '+safe(checked)+' · '+rows.length+' recent notices · '+calls.length+' historical call records · '+publishedCount+' published AI summaries'+(legacyAiCount?' · '+legacyAiCount+' AI briefs':'')+'</span></div>'+
      '<div class="encLinks">'+links.join('')+'</div>'+transcripts+'<h4>Recent exchange notices & presentations</h4>'+eventList+
      '<p class="encMeta">Transcript records link to the official BSE PDF. Published AI summaries are loaded on demand from prasoonvj-del/concalls at a pinned commit (licence unverified); verify figures against the original transcript. Exchange notices are not treated as transcripts.</p>';
  }
  async function loadDossier(sym) {
    if (dossierCache.has(sym)) return dossierCache.get(sym);
    if (!liveFundamentalsPromise) {
      liveFundamentalsPromise = (async () => {
        try {
          if (typeof window.__t1GetLiveFundamentals === 'function') return await window.__t1GetLiveFundamentals();
          const response = await fetch('./data/live-fundamentals.json', {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12000)});
          return response.ok ? await response.json() : null;
        } catch { return null; }
      })();
    }
    const promise = liveFundamentalsPromise.then(data => {
      if (!data) return null;
      const statement = data?.statements?.[sym] || null;
      const ownership = Array.isArray(data?.h?.[sym]) ? data.h[sym] : [];
      const compact = Array.isArray(data?.q?.[sym]) ? data.q[sym] : [];
      const quarterly = compact.map(r => Array.isArray(r) ? ({e:r[0],rev:r[1],pat:r[2],eps:r[3],op:r[4],opm:r[5]}) : null).filter(r=>r && r.e);
      if (!statement && !ownership.length && !quarterly.length) return null;
      const mergedStatement = statement ? {...statement} : null;
      if (mergedStatement) {
        const byPeriod = new Map();
        for (const r of [...(mergedStatement.quarterly_history||[]), ...quarterly]) if (r?.e) byPeriod.set(String(r.e),r);
        if (mergedStatement.period_end && mergedStatement.quarter) byPeriod.set(String(mergedStatement.period_end),{...mergedStatement.quarter,e:mergedStatement.period_end});
        mergedStatement.quarterly_history = [...byPeriod.values()].sort((a,b)=>String(b.e).localeCompare(String(a.e))).slice(0,20);
      }
      return {statement:mergedStatement, ownership, quarterly, checkedAt:data.checked_at_utc || '', sourceUpdated:data.updated || '', source:data.source || 'NSE XBRL filing feed'};
    });
    dossierCache.set(sym, promise);
    return promise;
  }

  async function annual(sym) {
    if (!sym || isDemoSymbol(sym)) return null;
    if (cache.has(sym)) return cache.get(sym);
    const urls = [`https://raw.githubusercontent.com/PhdSatyam/Phddata/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/${encodeURIComponent(sym)}.json`];
    const attempts = await Promise.all(urls.map(async url => {
      try {
        const response = await fetch(url, {cache:'no-cache', credentials:'omit', signal:AbortSignal.timeout(10000)});
        if (!response.ok) return null;
        const d = await response.json();
        if (d?.s !== sym || !Array.isArray(d.years) || !d.b || !d.years.length) return null;
        const choices = [];
        for (const basis of ['consolidated','standalone']) {
          const b = d.b[basis];
          if (!b?.k || !Array.isArray(b.o)) continue;
          const rows = d.years.map((year,i) => ({
            year, flagged:b.o.includes(year),
            revenue:Array.isArray(b.k.revenue) ? b.k.revenue[i] : null,
            profit:Array.isArray(b.k.profit) ? b.k.profit[i] : null,
            eps:Array.isArray(b.k.eps) ? b.k.eps[i] : null,
            cfo:Array.isArray(b.k.cfo) ? b.k.cfo[i] : null,
            assets:Array.isArray(b.k.assets) ? b.k.assets[i] : null,
            equity:Array.isArray(b.k.equity) ? b.k.equity[i] : null
          })).filter(x=>!x.flagged);
          if(rows.length) choices.push({basis,rows,kind:d.kind});
        }
        choices.sort((a,b)=>Math.max(...b.rows.map(r=>r.year))-Math.max(...a.rows.map(r=>r.year)) || Number(b.basis==='consolidated')-Number(a.basis==='consolidated'));
        return choices[0] ? {...choices[0], source:url, years:d.years.length} : null;
      } catch { return null; }
    }));
    const found = attempts.filter(Boolean).sort((a,b)=>Math.max(...b.rows.map(r=>r.year))-Math.max(...a.rows.map(r=>r.year)) || Number(b.source.startsWith('./'))-Number(a.source.startsWith('./')))[0] || null;
    cache.set(sym,found);
    return found;
  }

  function sectionMarkup([letter,title,description], sym, record, dossier, company) {
    let status = 'Not yet sourced';
    let extra = `<p>${safe(description)}</p><p class="encStatus unavailable">Coverage: not available in the currently connected company dataset.</p>`;

    if (letter === 'A' && company) {
      const fields = [
        ['Company name', company.company_name],
        ['Exchange', company.exchange],
        ['ISIN', company.isin],
        ['Sector', company.sector],
        ['Industry group', company.group],
        ['Sub-industry', company.sub_industry],
        ['Upstream symbol', company.symbol],
        ['Crosswalk match', company.match_type]
      ];
      extra = '<p>'+safe(description)+'</p><div class="encTableWrap"><table><tbody>'+
        fields.map(([label,value])=>'<tr><th>'+safe(label)+'</th><td>'+safe(value||'—')+'</td></tr>').join('')+
        '</tbody></table></div><p class="encMeta">Reference identity and classification only · '+safe(company.exchange)+' listing crosswalk · Source: xang1234/stock-screener data/india-deep.csv (Apache-2.0). ISIN and classification are cross-reference fields; verify against the latest NSE/BSE issuer master and filing.</p>';
      status = 'Company reference matched';
    } else if (letter === 'G' && record?.rows?.length) {
      const rows = record.rows.filter(r => !r.flagged && Number.isFinite(r.revenue) && r.revenue > 0).slice().sort((a,b)=>b.year-a.year).slice(0,8);
      const pct = v => Number.isFinite(v) ? (v>0?'+':'')+v.toFixed(1)+'%' : '—';
      const growth = rows.map((r,i) => { const prev=record.rows.find(x=>!x.flagged && x.year===r.year-1); return {year:r.year,revenue:r.revenue,revGrowth:prev&&Number.isFinite(prev.revenue)&&prev.revenue>0?(r.revenue/prev.revenue-1)*100:null,profit:r.profit,profitGrowth:prev&&Number.isFinite(prev.profit)&&prev.profit>0&&Number.isFinite(r.profit)?(r.profit/prev.profit-1)*100:null}; });
      extra = '<p>'+safe(description)+'</p><p class="encMeta">Annual history · '+safe(record.basis)+' · '+safe(record.kind||'Historical dataset')+'</p><div class="encTableWrap"><table><thead><tr><th>FY</th><th>Revenue</th><th>Revenue YoY</th><th>Profit</th><th>Profit YoY</th></tr></thead><tbody>'+growth.map(r=>'<tr><td>'+r.year+'</td><td>'+Number(r.revenue).toLocaleString('en-IN',{maximumFractionDigits:2})+'</td><td>'+pct(r.revGrowth)+'</td><td>'+(Number.isFinite(r.profit)?Number(r.profit).toLocaleString('en-IN',{maximumFractionDigits:2}):'—')+'</td><td>'+pct(r.profitGrowth)+'</td></tr>').join('')+'</tbody></table></div><p class="encMeta">₹ crore unless source schema specifies otherwise. Growth is calculated only against the immediately preceding fiscal year; missing or non-positive comparison bases are left blank.</p>';
      status = 'Annual growth history';
    } else if (letter === 'H' && record?.rows?.length) {
      const rows = record.rows.filter(r=>!r.flagged && Number.isFinite(r.assets) && Number.isFinite(r.equity)).slice().sort((a,b)=>b.year-a.year).slice(0,10);
      const num = v => Number.isFinite(v)?v.toLocaleString('en-IN',{maximumFractionDigits:2}):'—';
      extra = '<p>'+safe(description)+'</p>'+(rows.length?'<div class="encTableWrap"><table><thead><tr><th>FY</th><th>Total assets</th><th>Shareholders equity</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+r.year+'</td><td>'+num(r.assets)+'</td><td>'+num(r.equity)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="encStatus unavailable">No paired annual asset and equity values are available.</p>')+'<p class="encMeta">₹ crore · '+safe(record.basis)+' · Third-party historical reference. Debt, cash, current liabilities and interest cover are not inferred from total assets or equity.</p>';
      status = rows.length ? 'Partial balance-sheet history' : 'Partial data available';
    } else if (letter === 'K' && record?.rows?.length) {
      const ordered = record.rows.filter(r=>!r.flagged).slice().sort((a,b)=>a.year-b.year);
      const rows = ordered.map((r,i)=>{const prev=ordered[i-1];const avg=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&(a+b)>0?(a+b)/2:null;const avgEq=prev?avg(prev.equity,r.equity):null;const avgAssets=prev?avg(prev.assets,r.assets):null;return {year:r.year,roe:avgEq&&Number.isFinite(r.profit)?r.profit/avgEq*100:null,roa:avgAssets&&Number.isFinite(r.profit)?r.profit/avgAssets*100:null,margin:Number.isFinite(r.revenue)&&r.revenue>0&&Number.isFinite(r.profit)?r.profit/r.revenue*100:null};}).sort((a,b)=>b.year-a.year).slice(0,10);
      const pct = v=>Number.isFinite(v)?v.toFixed(1)+'%':'—';
      extra = '<p>'+safe(description)+'</p><div class="encTableWrap"><table><thead><tr><th>FY</th><th>ROE*</th><th>ROA*</th><th>Net profit margin</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+r.year+'</td><td>'+pct(r.roe)+'</td><td>'+pct(r.roa)+'</td><td>'+pct(r.margin)+'</td></tr>').join('')+'</tbody></table></div><p class="encMeta">*ROE and ROA use average opening/closing equity and assets and are shown only where consecutive-year balance-sheet data exists. Profit margin uses source-reported profit ÷ revenue. '+safe(record.basis)+' · Historical third-party reference; not exchange-verified.</p>';
      status = 'Calculated annual ratios';
    } else if (letter === 'F' && dossier?.statement) {
      const st = dossier.statement;
      const money = v => Number.isFinite(v) ? v.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
      const rows = [
        ['Latest quarter · '+(st.period_end||'—'),st.quarter],
        ['Year to date · '+(st.period_end||'—'),st.year_to_date],
        ['Latest full year',st.latest_full_year],
        ['Trailing 12 months',st.trailing_twelve_months]
      ].filter(x=>x[1] && Object.values(x[1]).some(Number.isFinite));
      const metrics = [['Revenue','rev'],['Operating profit','op'],['Other income','oi'],['Finance cost','fin'],['Depreciation','dep'],['Exceptional items','exc'],['PBT','pbt'],['Tax','tax'],['PAT','pat'],['EPS','eps']];
      extra = `<p>${safe(description)}</p><p class="encMeta">${safe(st.reporting_basis)} · Filed ${safe(st.filed_at||st.filed_date)} · Period ended ${safe(st.period_end)} · Source-reported values</p><div class="encTableWrap"><table><thead><tr><th>Period</th>${metrics.map(m=>`<th>${m[0]}</th>`).join('')}</tr></thead><tbody>${rows.map(([label,obj])=>`<tr><td>${safe(label)}</td>${metrics.map(m=>`<td>${money(obj[m[1]])}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="encMeta">₹ crore except EPS (₹/share). Blank values were not supplied; they are not treated as zero. This is the reported P&amp;L extract, not a substitute for the complete audited statements.</p><p>${link(st.xbrl_url,'Open original NSE XBRL filing')} · ${safe(st.source||'NSE XBRL')}</p>`;
      status = 'NSE XBRL data';
    } else if (letter === 'Q' && (dossier?.statement || dossier?.quarterly?.length)) {
      const st = dossier.statement || {}, all = (st.quarterly_history||dossier?.quarterly||[]).filter(x=>x.e).sort((a,b)=>String(b.e).localeCompare(String(a.e)));
      const money = v => Number.isFinite(v) ? v.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
      extra = `<p>${safe(description)}</p><p class="encMeta">${safe(st.reporting_basis)} · ${all.length} quarters in current source record</p><div class="encTableWrap"><table><thead><tr><th>Quarter ended</th><th>Revenue</th><th>Operating profit</th><th>PBT</th><th>PAT</th><th>EPS</th></tr></thead><tbody>${all.map(x=>`<tr><td>${safe(x.e)}</td><td>${money(x.rev)}</td><td>${money(x.op)}</td><td>${money(x.pbt)}</td><td>${money(x.pat)}</td><td>${money(x.eps)}</td></tr>`).join('')}</tbody></table></div><p class="encMeta">₹ crore except EPS (₹/share). Only the latest quarter has a direct filing URL in this feed.</p>${link(st.xbrl_url,'Open latest NSE XBRL filing')}`;
      status = 'Quarterly filing history';
    } else if (letter === 'O' && dossier?.ownership?.length) {
      // Normalize legacy CSV-in-first-cell rows and canonicalize reporting
      // periods before rendering. This dossier path must not bypass the
      // duplicate protection used by the Research Hub deep-dive.
      const normalizeOwnership = raw => {
        if (!Array.isArray(raw)) return null;
        let x = raw;
        if (typeof x[0] === 'string' && x[0].includes(',')) {
          const parts = x[0].split(',');
          if (parts.length >= 5) x = parts;
        }
        const rawDate = String(x[0] ?? '').replace(/[\uFEFF\u200B-\u200D\u2060]/g, '').trim();
        const m = rawDate.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
        const period = m ? m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0') : rawDate.replace(/\s+/g,' ');
        if (!period) return null;
        const number = v => v == null || String(v).trim()==='' || !Number.isFinite(Number(v)) ? null : Number(v);
        return [period,number(x[1]),number(x[2]),number(x[3]),number(x[4]),x[5]??null,x[6]??null,x[7]??null,String(x[8]||''),number(x[9]),String(x[10]||'')];
      };
      const byPeriod = new Map();
      for (const raw of dossier.ownership) {
        const row = normalizeOwnership(raw);
        if (!row) continue;
        const key = row[0].replace(/[\s\u200B-\u200D\u2060]/g,'').toLowerCase();
        const score = r => [r[1],r[2],r[3],r[4],r[8],r[9],r[10]].filter(v=>v!=null && v!=='').length;
        const prior = byPeriod.get(key);
        if (!prior || score(row)>score(prior)) byPeriod.set(key,row);
      }
      const rows = [...byPeriod.values()].sort((a,b)=>String(b[0]).localeCompare(String(a[0])));
      const pct = v => Number.isFinite(v) ? v.toFixed(2)+'%' : '—';
      extra = `<p>${safe(description)}</p><div class="encTableWrap"><table><thead><tr><th>As on</th><th>Promoter</th><th>FII</th><th>DII</th><th>Mutual funds</th><th>Other public*</th><th>Filed</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${safe(x[0])}</td><td>${pct(x[1])}</td><td>${pct(x[2])}</td><td>${pct(x[3])}</td><td>${pct(x[9])}</td><td>${pct(x[4])}</td><td>${safe(x[8]||'—')}</td></tr>`).join('')}</tbody></table></div><p class="encMeta">*Residual calculated only when promoter, FII and DII buckets are all reported. Mutual funds are a subset of DII and must not be added again. Figures are filing-period holdings, not live flows.</p>${rows[0]?.[10]?link(rows[0][10],'Open latest NSE shareholding XBRL'):link('https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern','NSE shareholding filings')}`;
      status = 'NSE shareholding history';
    } else if (letter === 'X' && dossier?.statement) {
      const st=dossier.statement;
      extra = `<p>${safe(description)}</p><div class="encLinks">${link(st.xbrl_url,'Latest NSE XBRL filing')}${link('https://www.nseindia.com/companies-listing/corporate-integrated-filing','NSE integrated financial filings')}${link('https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern','NSE shareholding filings')}</div><p class="encMeta">Filed ${safe(st.filed_at||st.filed_date)} · Period ${safe(st.period_end)} · ${safe(st.reporting_basis)} · Source refresh ${safe(dossier.sourceUpdated||'timestamp unavailable')}</p>`;
      status = 'Filing provenance';
    } else if (letter === 'P' && (dossier?.statement || record)) {
      const cashRows = (record?.rows || []).filter(r => !r.flagged && Number.isFinite(r.cfo))
        .slice().sort((a,b) => b.year-a.year).slice(0,10);
      const num = v => Number.isFinite(v) ? v.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
      const cashTable = cashRows.length
        ? '<div class="encTableWrap"><table><thead><tr><th>FY</th><th>Cash flow from operations</th></tr></thead><tbody>' + cashRows.map(r => '<tr><td>'+r.year+'</td><td>'+num(r.cfo)+'</td></tr>').join('') + '</tbody></table></div><p class="encMeta">₹ crore · Annual third-party historical reference · '+safe(record.basis)+' · Source: '+link(record.source.startsWith('./')?'https://github.com/breakoutcharts18-source/t1/tree/main/data/annual':'https://github.com/PhdSatyam/Phddata/blob/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/'+encodeURIComponent(sym)+'.json','annual dataset')+'</p>'
        : '<p class="encStatus unavailable">No validated annual CFO series is available in the connected historical dataset.</p>';
      const filingLink = dossier?.statement?.xbrl_url ? link(dossier.statement.xbrl_url,'Inspect original NSE XBRL filing') : link('https://www.nseindia.com/companies-listing/corporate-filings-financial-results','NSE financial results filings');
      extra = '<p>'+safe(description)+'</p>'+cashTable+'<p class="encMeta">Free cash flow is not calculated because a complete, consistently classified capex series is not available here. CFO is shown separately; no missing capex or cash-flow item is treated as zero.</p><p>'+filingLink+'</p>';
    } else if (letter === 'F' && record) {

      status = 'Partial data available';
      const rows = record.rows.filter(r=>!r.flagged && [r.revenue,r.profit,r.eps,r.cfo].some(Number.isFinite)).slice().sort((a,b)=>b.year-a.year).slice(0,10);
      const num = v => Number.isFinite(v) ? v.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
      extra = `<p>${safe(description)}</p><p class="encMeta">${safe(record.basis)} · Annual dataset · latest FY ${safe(rows[0]?.year ?? '—')} · ${rows.length} displayed years</p><div class="encTableWrap"><table><thead><tr><th>FY</th><th>Revenue</th><th>Profit</th><th>EPS</th><th>CFO</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.year}</td><td>${num(r.revenue)}</td><td>${num(r.profit)}</td><td>${num(r.eps)}</td><td>${num(r.cfo)}</td></tr>`).join('')}</tbody></table></div><p class="encMeta">₹ crore except EPS (₹/share). Flagged years excluded. Verify every figure against the original annual report.</p><p>${link(record.source.startsWith('./')?`https://github.com/breakoutcharts18-source/t1/tree/main/data/annual`:`https://github.com/PhdSatyam/Phddata/blob/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/${encodeURIComponent(sym)}.json`,'Open annual data source')} · ${link('https://www.nseindia.com/companies-listing/corporate-filings-financial-results','NSE financial results')}</p>`;
    } else if (letter === 'X') {
      status = 'Exchange links available';
      extra = `<p>${safe(description)}</p><div class="encLinks">${link('https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol='+encodeURIComponent(sym),'NSE announcements')}${link('https://www.nseindia.com/companies-listing/corporate-filings-financial-results','NSE financial results')}${link('https://www.bseindia.com/stock-share-price/'+encodeURIComponent(sym)+'/','BSE filings portal')}</div><p class="encMeta">Open the exchange source and confirm the exact company/security before relying on a document.</p>`;
    } else if (letter === 'T') {
      status = 'External valuation view';
      extra = `<p>${safe(description)}</p><div class="encLinks">${link('https://www.screener.in/company/'+encodeURIComponent(sym)+'/consolidated/','Screener consolidated view')}${link('https://www.tradingview.com/symbols/NSE-'+encodeURIComponent(sym)+'/financials-overview/','TradingView financials')}</div><p class="encMeta">Third-party valuation views are reference sources; verify reporting basis, price date and peer comparability.</p>`;
    } else if (letter === 'O') {
      status = 'Filing-led data required';
      extra = `<p>${safe(description)}</p><p class="encMeta">Ownership history must be sourced from dated exchange shareholding-pattern filings. The separate Smart Money feed is not an institutional tick-by-tick feed.</p>${link('https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern','NSE shareholding-pattern filings')}`;
    } else if (letter === 'Q') {
      status = 'Quarterly dataset not yet consolidated';
      extra = `<p>${safe(description)}</p><p class="encMeta">The current quarterly figures shown elsewhere in the terminal are not yet a verified 12–20 quarter universal company history. This section will not extrapolate missing quarters.</p>${link('https://www.nseindia.com/companies-listing/corporate-filings-financial-results','NSE quarterly results')}`;
    }
    const cls = status==='Not yet sourced'?'unavailable':'partial';
    return `<details class="encSection" data-letter="${letter}"><summary><span class="encLetter">${letter}</span><span>${safe(title)}</span><span style="margin-left:auto" class="encStatus ${cls}">${safe(status)}</span></summary><div class="encBody">${extra}</div></details>`;
  }

  async function render() {
    if (pane.hidden) return;
    const sym = currentSymbol();
    if (!sym || isDemoSymbol(sym)) {
      activeSymbol = sym;
      pane.dataset.rendered = '';
      pane.innerHTML = '<div class="encIntro"><strong>Company dossier</strong>Select a real NSE stock to view its filings, financial history and ownership.</div>';
      return;
    }
    if (sym === activeSymbol && pane.dataset.rendered === sym) return;
    activeSymbol = sym;
    const id = ++loadId;
    pane.dataset.rendered = '';
    pane.innerHTML = `<div class="encIntro"><strong>${safe(sym)} · Company dossier</strong><span class="encMeta">Loading available annual statements and assembling source-linked sections…</span></div>`;
    const [record, dossier, eventData, callData, company] = await Promise.all([annual(sym), loadDossier(sym), loadCompanyEvents(sym), loadConcallIndex(sym), loadCompanyMaster(sym)]);
    if (id !== loadId || currentSymbol() !== sym || pane.hidden) return;
    const name = $('rightSymbol')?.textContent?.trim() || sym;
    const links = `<div class="encLinks">${link('https://www.screener.in/company/'+encodeURIComponent(sym)+'/consolidated/','Company financial profile')}${link('https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol='+encodeURIComponent(sym),'NSE company announcements')}${link('https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern','NSE ownership filings')}${link('https://www.tradingview.com/symbols/NSE-'+encodeURIComponent(sym)+'/','Chart & market overview')}</div>`;
    pane.innerHTML = `<div class="encIntro"><strong>${safe(name)} (${safe(sym)}) · Company dossier</strong><span class="encMeta">A–Z company dossier · ${record ? 'Historical annual reference loaded' : 'No historical annual reference'} · ${dossier ? 'NSE filing data loaded' : 'NSE filing feed unavailable'} · Live exchange links · Missing fields explicitly marked</span>${links}</div><div class="encManagement">${concallMarkup(sym,eventData,callData)}</div><nav class="encQuickNav" aria-label="Jump to dossier section">
      <button type="button" data-jump="A">Overview</button><button type="button" data-jump="F">Financials</button><button type="button" data-jump="O">Ownership</button><button type="button" data-jump="Q">Quarterly</button><button type="button" data-jump="X">Filings</button><button type="button" data-jump="Z">Thesis</button>
    </nav><input class="encSearch" type="search" placeholder="Search financials, ownership, filings…" aria-label="Search company dossier"><div class="encSections">${sections.map(s=>sectionMarkup(s,sym,record,dossier,company)).join('')}</div><p class="encMeta">Data policy: reported facts only. Third-party datasets are enrichment, not exchange truth. No missing figures are inferred. Check the linked filing for the authoritative reported value.</p>`;
    pane.dataset.rendered = sym;
    const search = pane.querySelector('.encSearch');
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const node of pane.querySelectorAll('.encSection')) node.hidden = q && !(node.textContent.toLowerCase().includes(q));
    });
    pane.querySelectorAll('[data-jump]').forEach(button => button.addEventListener('click', () => {
      const target = pane.querySelector('.encSection[data-letter="'+button.dataset.jump+'"]');
      if (!target) return;
      target.hidden = false;
      target.open = true;
      target.scrollIntoView({behavior:'smooth',block:'start'});
    }));
  }

  function renderInlineMd(target, text) {
    const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) target.append(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('**')) {
        const b = document.createElement('strong');
        b.textContent = tok.slice(2, -2);
        target.append(b);
      } else if (tok.startsWith('`')) {
        const c = document.createElement('code');
        c.textContent = tok.slice(1, -1);
        target.append(c);
      } else {
        const em = document.createElement('em');
        em.textContent = tok.slice(1, -1);
        target.append(em);
      }
      last = re.lastIndex;
    }
    if (last < text.length) target.append(document.createTextNode(text.slice(last)));
  }

  function renderMarkdownBox(md) {
    const box = document.createElement('div');
    box.className = 'encConcallText bc-md-summary';
    let listEl = null;
    for (const rawLine of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
      const line = rawLine.trim();
      if (!line) { listEl = null; continue; }
      if (/^[-*_]{3,}$/.test(line)) { listEl = null; box.append(document.createElement('hr')); continue; }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        listEl = null;
        const el = document.createElement('h' + Math.min(5, h[1].length + 2));
        renderInlineMd(el, h[2]);
        box.append(el);
        continue;
      }
      const ul = line.match(/^[-*•]\s+(.*)$/);
      const ol = !ul && line.match(/^\d+\.\s+(.*)$/);
      if (ul || ol) {
        const tag = ul ? 'ul' : 'ol';
        if (!listEl || listEl.tagName.toLowerCase() !== tag) {
          listEl = document.createElement(tag);
          box.append(listEl);
        }
        const li = document.createElement('li');
        renderInlineMd(li, (ul || ol)[1]);
        listEl.append(li);
        continue;
      }
      listEl = null;
      const p = document.createElement('p');
      renderInlineMd(p, line);
      box.append(p);
    }
    return box;
  }

  pane.addEventListener('click', async ev => {
    const btn = ev.target.closest?.('.encReadBtn');
    if (!btn || !pane.contains(btn)) return;
    const raw = safeSummaryRawUrl(btn.dataset.concallRaw || '');
    const row = btn.closest('tr');
    if (!raw || !row) return;
    const existing = row.nextElementSibling?.classList?.contains('encReaderRow') ? row.nextElementSibling : null;
    if (existing && existing.dataset.failed !== '1') {
      existing.hidden = !existing.hidden;
      btn.textContent = existing.hidden ? 'Read summary' : 'Hide summary';
      return;
    }
    if (existing) existing.remove();
    const readerRow = document.createElement('tr');
    readerRow.className = 'encReaderRow';
    const td = document.createElement('td');
    td.colSpan = 4;
    const pre = document.createElement('div');
    pre.className = 'encConcallText bc-md-summary';
    pre.textContent = 'Loading published summary…';
    td.append(pre);
    readerRow.append(td);
    row.after(readerRow);
    btn.disabled = true;
    btn.textContent = 'Loading…';
    try {
      const res = await fetch(raw, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (!text.trim() || text.length > 250000) throw new Error('Invalid summary length');
      td.replaceChildren(renderMarkdownBox(text));
      btn.textContent = 'Hide summary';
    } catch {
      pre.textContent = 'Could not load the published summary right now. Use Provider summary ↗ or the official BSE PDF link above.';
      readerRow.dataset.failed = '1';
      btn.textContent = 'Retry summary';
    } finally {
      btn.disabled = false;
    }
  });
  const observer = new MutationObserver(() => {
    if (pane.hidden) return;
    if (currentSymbol() !== activeSymbol) render();
  });
  observer.observe($('rightSymbol'), {childList:true,subtree:true,characterData:true});
  const originalRenderStock = window.renderStock;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !pane.hidden) render(); });
  if (!pane.hidden) render();
})();