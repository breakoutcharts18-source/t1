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
  tab.textContent = 'A–Z Encyclopedia';
  tab.title = 'Complete company fundamentals dossier';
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

  function currentSymbol() {
    const raw = $('rightSymbol')?.textContent?.trim().toUpperCase() || '';
    return /^[A-Z0-9&_.-]{1,40}$/.test(raw) && raw !== '—' ? raw : '';
  }
  async function annual(sym) {
    if (cache.has(sym)) return cache.get(sym);
    const urls = [`./data/annual/${encodeURIComponent(sym)}.json`, `https://raw.githubusercontent.com/PhdSatyam/Phddata/main/data/f/${encodeURIComponent(sym)}.json`];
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
        choices.sort((a,b)=>b.rows[0].year-a.rows[0].year || Number(b.basis==='consolidated')-Number(a.basis==='consolidated'));
        return choices[0] ? {...choices[0], source:url, years:d.years.length} : null;
      } catch { return null; }
    }));
    const found = attempts.filter(Boolean).sort((a,b)=>b.rows[0].year-a.rows[0].year || Number(b.source.startsWith('./'))-Number(a.source.startsWith('./')))[0] || null;
    cache.set(sym,found);
    return found;
  }

  function sectionMarkup([letter,title,description], sym, record) {
    let status = 'Not yet sourced';
    let extra = `<p>${safe(description)}</p><p class="encStatus unavailable">Coverage: not available in the currently connected company dataset.</p>`;
    if (letter === 'F' && record) {
      status = 'Partial data available';
      const rows = record.rows.filter(r=>!r.flagged && [r.revenue,r.profit,r.eps,r.cfo].some(Number.isFinite)).slice().sort((a,b)=>b.year-a.year).slice(0,10);
      const num = v => Number.isFinite(v) ? v.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
      extra = `<p>${safe(description)}</p><p class="encMeta">${safe(record.basis)} · Annual dataset · latest FY ${safe(rows[0]?.year ?? '—')} · ${rows.length} displayed years</p><div class="encTableWrap"><table><thead><tr><th>FY</th><th>Revenue</th><th>Profit</th><th>EPS</th><th>CFO</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.year}</td><td>${num(r.revenue)}</td><td>${num(r.profit)}</td><td>${num(r.eps)}</td><td>${num(r.cfo)}</td></tr>`).join('')}</tbody></table></div><p class="encMeta">₹ crore except EPS (₹/share). Flagged years excluded. Verify every figure against the original annual report.</p><p>${link(record.source.startsWith('./')?`https://github.com/breakoutcharts18-source/t1/tree/main/data/annual`:`https://github.com/PhdSatyam/Phddata/blob/main/data/f/${encodeURIComponent(sym)}.json`,'Open annual data source')} · ${link('https://www.nseindia.com/companies-listing/corporate-filings-financial-results','NSE financial results')}</p>`;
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
    const sym = currentSymbol();
    if (!sym) {
      pane.innerHTML = '<div class="encIntro"><strong>Company Fundamentals Encyclopedia</strong>Select a live NSE stock in the left-hand list to open its company dossier beside the chart.</div>';
      return;
    }
    if (sym === activeSymbol && pane.dataset.rendered === sym) return;
    activeSymbol = sym;
    const id = ++loadId;
    pane.dataset.rendered = '';
    pane.innerHTML = `<div class="encIntro"><strong>${safe(sym)} · Company Fundamentals Encyclopedia</strong><span class="encMeta">Loading available annual statements and assembling source-linked sections…</span></div>`;
    const record = await annual(sym);
    if (id !== loadId || currentSymbol() !== sym || pane.hidden) return;
    const name = $('rightSymbol')?.textContent?.trim() || sym;
    const links = `<div class="encLinks">${link('https://www.screener.in/company/'+encodeURIComponent(sym)+'/consolidated/','Company financial profile')}${link('https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol='+encodeURIComponent(sym),'NSE company announcements')}${link('https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern','NSE ownership filings')}${link('https://www.tradingview.com/symbols/NSE-'+encodeURIComponent(sym)+'/','Chart & market overview')}</div>`;
    pane.innerHTML = `<div class="encIntro"><strong>${safe(name)} (${safe(sym)}) · A–Z Fundamentals</strong><span class="encMeta">A–Z company dossier · ${record ? 'Annual statements loaded' : 'Annual statement file unavailable'} · Live exchange links · Missing fields explicitly marked</span>${links}</div><input class="encSearch" type="search" placeholder="Find a section (e.g. cash flow, promoter, valuation)…" aria-label="Filter encyclopedia sections"><div class="encSections">${sections.map(s=>sectionMarkup(s,sym,record)).join('')}</div><p class="encMeta">Data policy: reported facts only. Third-party datasets are enrichment, not exchange truth. No missing figures are inferred. Check the linked filing for the authoritative reported value.</p>`;
    pane.dataset.rendered = sym;
    const search = pane.querySelector('.encSearch');
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const node of pane.querySelectorAll('.encSection')) node.hidden = q && !(node.textContent.toLowerCase().includes(q));
    });
  }

  const observer = new MutationObserver(() => {
    if (pane.hidden) return;
    if (currentSymbol() !== activeSymbol) render();
  });
  observer.observe($('rightSymbol'), {childList:true,subtree:true,characterData:true});
  const originalRenderStock = window.renderStock;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !pane.hidden) render(); });
  render();
})();