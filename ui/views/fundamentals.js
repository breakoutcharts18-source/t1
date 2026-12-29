/* Breakout Charts T1 v2 — Fundamentals Tab (Phase 4: F1–F8)
 * Screener-style Indian equity fundamentals powered by real mcFull baseline + live NSE XBRL + concalls.
 * Zero invented figures; strict Consolidated/Standalone & Bank/NBFC ratio honesty.
 */
(() => {
  'use strict';
  const { esc, fmtNum, fmtInt, fmtINR, statusBadge, sourceStrip, renderLoading, renderEmpty } = window.T1UI;
  const State = window.T1State;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const SVG = window.T1SVG;

  let activeSub = 'overview'; // 'overview' | 'quarterly' | 'annual' | 'ownership' | 'peers' | 'docs' | 'notes'

  function shiftQuarter(end, months) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(end || ''))) return '';
    const d = new Date(end + 'T00:00:00Z');
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const isEnd = d.getUTCDate() === lastDay;
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));
    if (!isEnd) t.setUTCDate(Math.min(d.getUTCDate(), t.getUTCDate()));
    return t.toISOString().slice(0, 10);
  }

  function pctChange(cur, base) {
    if (!Number.isFinite(cur) || !Number.isFinite(base) || base <= 0) return null;
    return ((cur / base) - 1) * 100;
  }

  function fmtPctCell(v, suffix = '%') {
    if (!Number.isFinite(v)) return '<span class="txt-muted">—</span>';
    const cls = v > 0 ? 'txt-up' : v < 0 ? 'txt-down' : '';
    const arrow = v > 0 ? '▲ +' : v < 0 ? '▼ ' : '';
    return `<span class="tnum ${cls}">${arrow}${fmtNum(v, 1)}${esc(suffix)}</span>`;
  }

  function statementTable(secObj) {
    if (!secObj || typeof secObj !== 'object') return '';
    const rows = Object.entries(secObj);
    if (!rows.length) return '';
    const periodSet = new Set();
    for (const [, cols] of rows) {
      if (cols && typeof cols === 'object') Object.keys(cols).forEach(k => periodSet.add(k));
    }
    const periods = [...periodSet].sort((a,b)=>String(b).localeCompare(String(a)));
    if (!periods.length) return '';
    return `<div class="table-wrap"><table class="table">
      <thead><tr><th>Line Item</th>${periods.map(p => `<th class="num">${esc(p)}</th>`).join('')}</tr></thead>
      <tbody>
        ${rows.map(([label, cols]) => `<tr>
          <td><strong>${esc(label)}</strong></td>
          ${periods.map(p => {
            const v = cols?.[p];
            const n = v === null || v === undefined || v === '' ? NaN : Number(v);
            return `<td class="num">${Number.isFinite(n) ? fmtNum(n, n % 1 === 0 ? 0 : 2) : '—'}</td>`;
          }).join('')}
        </tr>`).join('')}
      </tbody>
    </table></div>`;
  }

  function extractSeries(secObj, rowName) {
    const map = secObj?.[rowName];
    if (!map || typeof map !== 'object') return { labels: [], values: [] };
    const entries = Object.entries(map);
    return {
      labels: entries.map(([k]) => k),
      values: entries.map(([, v]) => v === null || v === undefined || v === '' ? NaN : (Number.isFinite(Number(v)) ? Number(v) : NaN)),
    };
  }

  let renderSeq = 0;

  async function render(host, routeCtx) {
    const seq = ++renderSeq;
    const sym = routeCtx.symbol || State.getSymbol();
    if (!sym) {
      host.innerHTML = `
        <div class="page-head"><div>
          <h1 class="page-title">Fundamentals</h1>
          <p class="page-subtitle">Overview, ratios, quarterly YoY/QoQ, annual statements, trends, shareholding, peers, and filings.</p>
        </div></div>
        ${renderEmpty(
          'No stock selected',
          'Pick a company from global search (⌘K / Ctrl+K), Charts, Screener, or Groups. Your selection carries across Charts and Fundamentals.',
          `<button type="button" class="btn btn-primary btn-sm" id="fnPickBtn">Search symbol</button>
           <a class="btn btn-sm" href="#/screener">Open Screener</a>`
        )}
      `;
      host.querySelector('#fnPickBtn')?.addEventListener('click', () => window.T1Topbar.openSearch());
      return;
    }

    host.innerHTML = renderLoading(`Loading ${sym} fundamentals`, 'Reading ratios, quarterly results, annual statements, shareholding, peers, and documents.');
    const b = await Data.getCompanyBundle(sym);
    if (seq !== renderSeq || !host.isConnected) return;
    const starred = State.isStarred(sym);
    const research = State.getResearchForSymbol(sym);
    const commitments = State.getCommitments(sym);
    const brsrState = { data:null, status:'idle', year:'', section:'P6', query:'' };
    const paintCurrent = () => {
      if (seq !== renderSeq || !host.isConnected) return;
      paintSection(host.querySelector('#fnBody'), b, State.getResearchForSymbol(sym), commitments, brsrState);
    };
    const loadBRSR = async () => {
      if (brsrState.status !== 'idle') return;
      brsrState.status = 'loading';
      paintCurrent();
      const data = await Data.getCompanyBRSR(sym);
      if (seq !== renderSeq || !host.isConnected) return;
      brsrState.data = data;
      brsrState.status = data ? 'ready' : 'unavailable';
      if (activeSub === 'esg' && State.getSymbol() === sym) paintCurrent();
    };

    const SUBTABS = [
      ['overview', 'Overview & Trends'],
      ['quarterly', 'Quarterly'],
      ['annual', 'Annual (P&L / BS / CF)'],
      ['esg', 'ESG / BRSR'],
      ['ownership', 'Shareholding & P/E'],
      ['peers', `Peers (${b.peers.length})`],
      ['docs', `Docs & Concalls (${b.announcements.length + b.concalls.length})`],
      ['notes', 'Notes'],
    ];

    host.innerHTML = `
      <div class="symbol-bar">
        <div class="symbol-heading">
          <span class="symbol-code">${esc(sym)}</span>
          <span style="color:var(--muted);font-size:14px">${esc(b.name)}</span>
          ${b.sector ? `<span class="badge badge-neutral">${esc([b.sector, b.group].filter(Boolean).join(' · '))}</span>` : ''}
          ${b.isFinancial ? statusBadge('accent', 'Bank / Financial ratios', '●') : ''}
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm ${starred ? 'btn-active' : ''}" id="fnStarBtn" aria-pressed="${starred}">${starred ? '★ Saved' : '☆ Watch'}</button>
          <a class="btn btn-sm" href="${esc(Router.buildHash('charts', { symbol: sym }))}">Open Chart</a>
          <button type="button" class="btn btn-sm" id="fnSearchBtn">Change symbol</button>
        </div>
      </div>

      ${sourceStrip([
        { label: 'Reporting basis', value: b.basisLabel },
        { label: 'Baseline date', value: b.mcDate || 'Not available' },
        { label: 'Live XBRL source', value: b.liveFundOk ? b.liveFundSource : 'Not published locally' },
        { label: 'Quarterly mirror data licence', value: b.liveFundOk ? (b.liveFundTermsStatus === 'unverified' ? 'Unverified — review required' : b.liveFundTermsStatus) : 'Not available' },
        { label: 'Corporate-event source', value: b.liveEventsOk ? b.liveEventsSource : 'Not available' },
        { label: 'Event mirror terms', value: b.liveEventsOk ? (b.liveEventsTermsStatus === 'unverified' ? 'Unverified — review required' : b.liveEventsTermsStatus) : 'Not available' },
        { label: 'Published concall source', value: b.concallMeta?.upstream || (b.concallOk ? 'GitHub source unavailable' : 'Not available') },
        { label: 'Concall summary redistribution terms', value: b.concallMeta?.noteLicenseStatus === 'unverified' ? 'Unverified — link to source only' : (b.concallMeta?.noteLicenseStatus || 'Not available') },
        { label: 'Adjusted EOD eligibility', value: b.eodAdjustmentStatus ? (b.eodAdjustmentStatus.excluded ? 'Excluded — unresolved corporate action' : `${b.eodAdjustmentStatus.status} · eligible`) : 'Not available' },
        { label: 'Annual statements', value: b.statementMeta ? `${b.statementMeta.sourceLabel} · ${b.statementMeta.latestFY || 'period unavailable'}` : (b.statements ? 'Embedded baseline · source basis not verified' : 'Not available') },
      ])}

      <div class="subtabs" role="tablist" aria-label="Fundamentals sections">
        ${SUBTABS.map(([k, l]) => `<button type="button" class="subtab-btn ${activeSub === k ? 'active' : ''}" data-fsub="${k}" role="tab" aria-selected="${activeSub === k}">${esc(l)}</button>`).join('')}
      </div>

      <div id="fnBody"></div>
    `;

    paintCurrent();
    if (activeSub === 'esg') loadBRSR();

    host.querySelector('#fnStarBtn')?.addEventListener('click', () => {
      const next = State.toggleStar(sym);
      State.toast(next ? `${sym} added to watchlist.` : `${sym} removed from watchlist.`);
      render(host, routeCtx);
    });
    host.querySelector('#fnSearchBtn')?.addEventListener('click', () => window.T1Topbar.openSearch());
    host.querySelectorAll('[data-fsub]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSub = btn.dataset.fsub;
        host.querySelectorAll('[data-fsub]').forEach(x => {
          const act = x.dataset.fsub === activeSub;
          x.classList.toggle('active', act);
          x.setAttribute('aria-selected', String(act));
        });
        paintCurrent();
        if (activeSub === 'esg') loadBRSR();
      });
    });
  }

  function paintSection(body, b, research, commitments, brsrState = null) {
    if (!body) return;
    const r = b.ratios;

    // F1 + F4 + F8
    if (activeSub === 'overview') {
      const ratioCards = r ? [
        { label: 'Market Cap', val: Number.isFinite(r.mcapCr) ? `₹${fmtInt(r.mcapCr)} cr` : 'Not available', foot: r.capTier ? `${r.capTier.toUpperCase()} cap` : '' },
        { label: 'P/E Ratio', val: Number.isFinite(r.pe) ? `${fmtNum(r.pe, 1)}×` : 'Not available', foot: `As of ${b.mcDate}` },
        { label: 'P/B Ratio', val: Number.isFinite(r.pb) ? `${fmtNum(r.pb, 2)}×` : 'Not available', foot: `As of ${b.mcDate}` },
        { label: 'ROE', val: Number.isFinite(r.roe) ? `${fmtNum(r.roe, 1)}%` : 'Not available', foot: 'Return on equity' },
        ...(b.isFinancial
          ? [
              { label: 'GNPA / NNPA / NIM', val: 'Not available', foot: 'Missing from public feed' },
              { label: 'CASA / CAR', val: 'Not available', foot: 'Missing from public feed' },
            ]
          : [
              { label: 'ROCE', val: Number.isFinite(r.roce) ? `${fmtNum(r.roce, 1)}%` : 'Not available', foot: 'Return on capital employed' },
              { label: 'Debt / Equity', val: Number.isFinite(r.de) ? `${fmtNum(r.de, 2)}×` : 'Not available', foot: 'Balance sheet ratio' },
            ]),
        { label: 'Dividend Yield', val: Number.isFinite(r.divYield) ? `${fmtNum(r.divYield, 2)}%` : 'Not available', foot: `As of ${b.mcDate}` },
        { label: 'Promoter Holding', val: b.holdings[0] && Number.isFinite(b.holdings[0][1]) ? `${fmtNum(b.holdings[0][1], 2)}%` : (Number.isFinite(r.promoter) ? `${fmtNum(r.promoter, 2)}%` : 'Not available'), foot: b.holdings[0]?.[0] || `As of ${b.mcDate}` },
      ] : [];

      const numOrNaN = v => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? NaN : Number(v);
      const qAsc = [...b.quarters].reverse().slice(-8);
      const qLabels = qAsc.map(x => String(x[0]).slice(2, 7));
      const salesChart = qAsc.length >= 2 ? SVG.barChart({
        title: 'Quarterly Sales & Net Profit (₹ Cr)',
        labels: qLabels,
        series: [
          { label: 'Sales', values: qAsc.map(x => numOrNaN(x[1])), color: 'var(--accent)' },
          { label: 'Net Profit', values: qAsc.map(x => numOrNaN(x[2])), colorBySign: true },
        ],
        unit: ' cr',
      }) : '';
      const opmChart = qAsc.length >= 2 ? SVG.lineChart({
        title: 'Quarterly Operating Margin (OPM %)',
        labels: qLabels,
        series: [{ label: 'OPM %', values: qAsc.map(x => numOrNaN(x[5])), color: 'var(--caution)' }],
        unit: '%',
      }) : '';

      const annPnl = b.statements?.['Annual profit & loss'];
      const annBs = b.statements?.['Balance sheet'];
      const annRatios = b.statements?.['Ratios'];
      const debtCurrent = annBs ? extractSeries(annBs, 'Current borrowings') : { labels: [], values: [] };
      const debtLong = annBs ? extractSeries(annBs, 'Non-current borrowings') : { labels: [], values: [] };
      const debtSeries = debtCurrent.labels.length && debtCurrent.labels.join('|') === debtLong.labels.join('|')
        ? { labels: debtCurrent.labels, values: debtCurrent.values.map((v,i)=>Number.isFinite(v)&&Number.isFinite(debtLong.values[i])?v+debtLong.values[i]:NaN) }
        : (annBs ? extractSeries(annBs, 'Borrowings') : { labels: [], values: [] });
      const roceSeries = annRatios ? extractSeries(annRatios, 'ROCE %') : { labels: [], values: [] };
      const debtChart = !b.isFinancial && debtSeries.labels.length >= 2 ? SVG.lineChart({
        title: 'Annual Total Borrowings (current + non-current, ₹ Cr)',
        labels: debtSeries.labels,
        series: [{ label: 'Total borrowings', values: debtSeries.values, color: 'var(--down)' }],
        unit: ' cr',
      }) : '';
      const roceChart = !b.isFinancial && roceSeries.labels.length >= 2 ? SVG.lineChart({
        title: 'Annual ROCE (%)',
        labels: roceSeries.labels,
        series: [{ label: 'ROCE %', values: roceSeries.values, color: 'var(--up)' }],
        unit: '%',
      }) : '';

      body.innerHTML = `
        ${b.isFinancial ? `<div class="callout" style="margin-bottom:16px">
          <div class="row">${statusBadge('accent', 'Financial sector adaptation', '●')}<strong>Bank / NBFC ratio view active</strong></div>
          <p>Industrial ratios such as Debt/Equity, ROCE, Inventory Days, and Working Capital Days are omitted for financial companies. Bank-specific metrics (GNPA, NNPA, NIM, CASA, CAR) are not present in the current public feed and are shown as "Not available".</p>
        </div>` : ''}

        ${ratioCards.length ? `<div class="grid grid-4" style="margin-bottom:16px">${ratioCards.map(c => `
          <div class="kpi"><div class="kpi-label">${esc(c.label)}</div><div class="kpi-value tnum" style="font-size:20px">${esc(c.val)}</div><div class="kpi-foot">${esc(c.foot)}</div></div>
        `).join('')}</div>` : renderEmpty('Valuation ratios unavailable', `No baseline ratio row found for ${b.symbol} in mcFull.m.`)}

        ${(salesChart || opmChart || debtChart || roceChart) ? `
          <div class="grid grid-2">
            ${salesChart ? `<div class="card">${salesChart}</div>` : ''}
            ${opmChart ? `<div class="card">${opmChart}</div>` : ''}
            ${debtChart ? `<div class="card">${debtChart}</div>` : ''}
            ${roceChart ? `<div class="card">${roceChart}</div>` : ''}
          </div>
        ` : ''}

        ${!annPnl ? `<div class="callout" style="margin-top:16px">
          <p><strong>Annual trend series (ROE / ROCE / Debt):</strong> Not fully calculable for ${esc(b.symbol)}. Annual statements are sourced from PhdSatyam/Phddata where covered; ROE/ROCE still require validated average equity/capital-employed inputs. Debt is shown only when current and non-current borrowings are both reported. Verify material values against issuer filings in Docs &amp; Concalls.</p>
        </div>` : ''}
      `;
      return;
    }

    // F2 Quarterly with YoY & QoQ
    if (activeSub === 'quarterly') {
      if (!b.quarters.length) {
        body.innerHTML = renderEmpty('No quarterly results available', `No quarterly records found for ${b.symbol}.`);
        return;
      }
      const qByDate = new Map(b.quarters.map(q => [q[0], q]));
      body.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">Quarterly Results (₹ Cr except EPS)</h2>
            <span class="card-meta">${esc(b.basisLabel)}</span>
          </div>
          <div class="table-wrap"><table class="table">
            <thead><tr>
              <th>Period End</th>
              <th class="num">Sales</th><th class="num">YoY</th><th class="num">QoQ</th>
              <th class="num">Op. Profit</th><th class="num">OPM %</th>
              <th class="num">Net Profit</th><th class="num">PAT YoY</th>
              <th class="num">EPS (₹)</th>
            </tr></thead>
            <tbody>
              ${b.quarters.map(q => {
                const yoy = qByDate.get(shiftQuarter(q[0], -12));
                const qoq = qByDate.get(shiftQuarter(q[0], -3));
                return `<tr>
                  <td class="tnum"><strong>${esc(q[0])}</strong></td>
                  <td class="num">${Number.isFinite(q[1]) ? fmtNum(q[1], 1) : '—'}</td>
                  <td class="num">${fmtPctCell(pctChange(q[1], yoy?.[1]))}</td>
                  <td class="num">${fmtPctCell(pctChange(q[1], qoq?.[1]))}</td>
                  <td class="num">${Number.isFinite(q[4]) ? fmtNum(q[4], 1) : '—'}</td>
                  <td class="num">${Number.isFinite(q[5]) ? `${fmtNum(q[5], 1)}%` : '—'}</td>
                  <td class="num">${Number.isFinite(q[2]) ? fmtNum(q[2], 1) : '—'}</td>
                  <td class="num">${fmtPctCell(pctChange(q[2], yoy?.[2]))}</td>
                  <td class="num">${Number.isFinite(q[3]) ? fmtNum(q[3], 2) : '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table></div>
          <p class="card-meta" style="margin:12px 0 0">YoY and QoQ are calculated only against exact matching prior fiscal quarters with a positive base. Missing values are never replaced with zero.</p>
        </div>
      `;
      return;
    }

    // F3 Annual P&L, Balance Sheet, Cash Flow, Ratios
    if (activeSub === 'annual') {
      if (!b.statements) {
        body.innerHTML = renderEmpty(
          'Annual statements not available',
          `No annual statement record was validated for ${b.symbol} in PhdSatyam/Phddata or the embedded baseline. Coverage is provider-dependent; check official issuer filings under Docs & Concalls.`
        );
        return;
      }
      const sections = [
        ['Annual profit & loss', 'Annual Profit & Loss'],
        ['Balance sheet', 'Balance Sheet'],
        ['Cash flow', 'Cash Flow Statement'],
        ['Ratios', 'Historical Ratios'],
      ];
      const meta = b.statementMeta;
      const fetchedLabel = meta?.retrievedAt ? `Fetched ${new Date(meta.retrievedAt).toLocaleString()}` : '';
      const modifiedLabel = meta?.sourceLastModified ? `Source file modified ${meta.sourceLastModified}` : '';
      const revisionLabel = meta?.sourceRevision ? `Branch ${meta.sourceRevision}` : '';
      const coverageLabel = meta?.source === 'PhdSatyam/Phddata' ? `${esc(meta.yearCount)} valid fiscal years` : `${esc(meta?.yearCount ?? '—')} periods in baseline`;
      const flaggedLabel = meta?.flaggedYears !== null && meta?.flaggedYears !== undefined && Number.isFinite(Number(meta.flaggedYears)) ? `${esc(meta.flaggedYears)} flagged years excluded` : 'Flagged-year metadata unavailable';
      const sourceNote = meta ? `<p class="card-meta">Source: ${esc(meta.sourceLabel || meta.source)} · ${esc(meta.basis)} · ${coverageLabel} · ${flaggedLabel}. ${esc([revisionLabel, fetchedLabel, modifiedLabel].filter(Boolean).join(' · '))}. ${esc(meta.qualityNote || '')} ${meta.sourceUrl ? `<a href="${esc(meta.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open dataset ↗</a>` : ''} ${meta.licenseUrl ? `· <a href="${esc(meta.licenseUrl)}" target="_blank" rel="noopener noreferrer">Licence ↗</a>` : ''}</p>` : '';
      body.innerHTML = `${sourceNote}<div class="stack">${sections.map(([k, title]) => {
        const html = statementTable(b.statements[k]);
        return html ? `<div class="card"><div class="card-head"><h2 class="card-title">${esc(title)}</h2><span class="card-meta">${esc(meta?.latestFY || 'Available periods')} · ${esc(meta?.basis || 'Basis not tagged')}</span></div>${html}</div>` : '';
      }).join('')}</div>`;
      return;
    }

    // ESG / BRSR disclosures from the pinned CC BY 4.0 public dataset.
    if (activeSub === 'esg') {
      if (!brsrState || brsrState.status === 'idle' || brsrState.status === 'loading') {
        body.innerHTML = renderLoading(`Loading ${b.symbol} ESG disclosures`, 'Fetching the issuer BRSR tables from the pinned public GitHub dataset.');
        return;
      }
      const data = brsrState.data;
      if (!data) {
        body.innerHTML = renderEmpty('No validated BRSR record available',
          `The configured dataset has no usable BRSR record for ${b.symbol}, or the source is temporarily unavailable. This is not an ESG score and missing disclosures are not treated as zero.`);
        return;
      }
      const years = Object.keys(data.years).sort((a,b) => b.localeCompare(a));
      const year = years.includes(brsrState.year) ? brsrState.year : years[0];
      brsrState.year = year;
      const labels = {A:'General disclosures',B:'Management & leadership',P1:'Principle 1 · Ethics',P2:'Principle 2 · Sustainable products',P3:'Principle 3 · Employee wellbeing',P4:'Principle 4 · Stakeholder engagement',P5:'Principle 5 · Human rights',P6:'Principle 6 · Environment',P7:'Principle 7 · Public policy',P8:'Principle 8 · Inclusive growth',P9:'Principle 9 · Consumer responsibility'};
      const keys = Object.keys(labels);
      if (!keys.includes(brsrState.section)) brsrState.section = 'P6';
      const tables = data.years[year]?.[brsrState.section] || [];
      const query = String(brsrState.query || '').trim().toLowerCase();
      const filtered = tables.filter(table => !query || table.rows.some(row => row.join(' ').toLowerCase().includes(query)));
      const renderTable = table => `<details class="card" style="margin-bottom:10px">
        <summary style="cursor:pointer;font-weight:650;padding:4px 0">Disclosure ${esc(table.number)} · Report page ${esc(table.page)} · ${esc(table.level || 'Disclosure')}</summary>
        <div class="table-wrap" style="margin-top:10px"><table class="table"><tbody>
          ${table.rows.map((row,index) => `<tr>${row.slice(0,24).map(cell => index === 0 ? `<th>${esc(cell)}</th>` : `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>
        ${table.rows.some(row => row.length > 24) ? '<p class="card-meta">Only the first 24 columns are shown in this view.</p>' : ''}
      </details>`;
      body.innerHTML = `
        <div class="card">
          <div class="card-head"><h2 class="card-title">Business Responsibility & Sustainability Report</h2><span class="card-meta">${esc(data.name)}</span></div>
          <p class="card-meta">Provider: PhdSatyam/Phddata · CC BY 4.0 · pinned revision ${esc(data.meta.sourceRevision.slice(0,12))}. Tables are extracted from issuer-published BRSR reports; this view preserves the source wording and report page references and does not create an ESG rating.</p>
          <div class="row" style="gap:10px;flex-wrap:wrap;margin:10px 0">
            <label class="field" style="min-width:150px;margin:0"><span>Financial year</span><select class="select" id="brsrYear">${years.map(y => `<option value="${esc(y)}" ${y === year ? 'selected' : ''}>FY ${esc(y.replace('-', '–'))}</option>`).join('')}</select></label>
            <label class="field" style="min-width:220px;flex:1;margin:0"><span>Search disclosures</span><input class="input" id="brsrSearch" value="${esc(brsrState.query)}" placeholder="Search emissions, water, safety, governance…"></label>
          </div>
          <div class="subtabs" role="tablist" aria-label="BRSR disclosure principles">
            ${keys.map(key => `<button type="button" class="subtab-btn ${key === brsrState.section ? 'active' : ''}" data-brsr-section="${key}" role="tab" aria-selected="${key === brsrState.section}">${esc(key)}</button>`).join('')}
          </div>
          <p class="card-meta">${esc(labels[brsrState.section])} · ${filtered.length} of ${tables.length} tables · report page numbers are retained.</p>
        </div>
        <p class="card-meta">${esc(data.meta.qualityNote)} <a href="${esc(data.meta.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open source JSON ↗</a> · <a href="${esc(data.meta.licenseUrl)}" target="_blank" rel="noopener noreferrer">CC BY 4.0 licence ↗</a></p>
        ${filtered.length ? filtered.map(renderTable).join('') : renderEmpty('No matching disclosures', 'Try another principle, year, or search term.')}
      `;
      body.querySelector('#brsrYear')?.addEventListener('change', event => { brsrState.year = event.target.value; paintSection(body,b,research,commitments,brsrState); });
      body.querySelector('#brsrSearch')?.addEventListener('input', event => { brsrState.query = event.target.value; const pos = event.target.selectionStart; paintSection(body,b,research,commitments,brsrState); const input = body.querySelector('#brsrSearch'); input?.focus(); input?.setSelectionRange(pos,pos); });
      body.querySelectorAll('[data-brsr-section]').forEach(button => button.addEventListener('click', () => {
        brsrState.section = button.dataset.brsrSection;
        paintSection(body,b,research,commitments,brsrState);
      }));
      return;
    }

    // F5 Shareholding, Pledge & P/E History
    if (activeSub === 'ownership') {
      const h0 = b.holdings[0] || null;
      const barHtml = h0 ? `
        <div style="margin-bottom:16px">
          <div class="shp-bar" role="img" aria-label="Latest shareholding breakdown">
            ${Number.isFinite(h0[1]) ? `<div style="width:${h0[1]}%;background:var(--accent)" title="Promoter ${h0[1]}%"></div>` : ''}
            ${Number.isFinite(h0[2]) ? `<div style="width:${h0[2]}%;background:var(--up)" title="FII ${h0[2]}%"></div>` : ''}
            ${Number.isFinite(h0[3]) ? `<div style="width:${h0[3]}%;background:var(--caution)" title="DII ${h0[3]}%"></div>` : ''}
            ${Number.isFinite(h0[4]) ? `<div style="width:${h0[4]}%;background:var(--muted)" title="Public ${h0[4]}%"></div>` : ''}
          </div>
          <div class="row" style="margin-top:8px;font-size:12px">
            <span><span style="color:var(--accent)">■</span> Promoter: <strong class="tnum">${Number.isFinite(h0[1]) ? `${fmtNum(h0[1], 2)}%` : '—'}</strong></span>
            <span><span style="color:var(--up)">■</span> FII: <strong class="tnum">${Number.isFinite(h0[2]) ? `${fmtNum(h0[2], 2)}%` : '—'}</strong></span>
            <span><span style="color:var(--caution)">■</span> DII: <strong class="tnum">${Number.isFinite(h0[3]) ? `${fmtNum(h0[3], 2)}%` : '—'}</strong></span>
            <span><span style="color:var(--muted)">■</span> Public/Other: <strong class="tnum">${Number.isFinite(h0[4]) ? `${fmtNum(h0[4], 2)}%` : '—'}</strong></span>
          </div>
        </div>` : '';

      body.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">Shareholding Pattern</h2>
            <span class="card-meta">Promoter pledge: ${b.pledgeRow && Number.isFinite(b.pledgeRow[1]) ? `${fmtNum(b.pledgeRow[1], 2)}% (${esc(b.pledgeRow[0])})` : 'Not reported / Not available'}</span>
          </div>
          ${barHtml}
          ${b.holdings.length ? `
            <div class="table-wrap"><table class="table">
              <thead><tr><th>Quarter</th><th class="num">Promoter %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Public %</th><th class="num">Shareholders</th><th>Filing</th></tr></thead>
              <tbody>
                ${b.holdings.map(h => {
                  const link = Data.safeExternalUrl(h[10]);
                  return `<tr>
                    <td class="tnum">${esc(h[0])}</td>
                    <td class="num">${Number.isFinite(h[1]) ? fmtNum(h[1], 2) : '—'}</td>
                    <td class="num">${Number.isFinite(h[2]) ? fmtNum(h[2], 2) : '—'}</td>
                    <td class="num">${Number.isFinite(h[3]) ? fmtNum(h[3], 2) : '—'}</td>
                    <td class="num">${Number.isFinite(h[4]) ? fmtNum(h[4], 2) : '—'}</td>
                    <td class="num">${Number.isFinite(h[7]) ? fmtInt(h[7]) : '—'}</td>
                    <td>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">NSE ↗</a>` : '—'}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table></div>
          ` : renderEmpty('No shareholding history', `No shareholding rows loaded for ${b.symbol}.`)}
        </div>

        ${b.peHistory.length ? `
          <div class="card">
            <div class="card-head"><h2 class="card-title">P/E History (${b.peHistory.length} readings)</h2><span class="card-meta">MCapital partial export (mcFull.p)</span></div>
            <div class="table-wrap"><table class="table">
              <thead><tr><th>Date</th><th class="num">P/E</th><th class="num">TTM EPS (₹)</th><th class="num">Usual P/E</th></tr></thead>
              <tbody>
                ${b.peHistory.slice(0, 20).map(p => `<tr>
                  <td class="tnum">${esc(p[0])}</td>
                  <td class="num">${Number.isFinite(p[1]) ? `${fmtNum(p[1], 1)}×` : '—'}</td>
                  <td class="num">${Number.isFinite(p[2]) ? fmtNum(p[2], 2) : '—'}</td>
                  <td class="num">${Number.isFinite(p[3]) ? `${fmtNum(p[3], 1)}×` : '—'}</td>
                </tr>`).join('')}
              </tbody>
            </table></div>
          </div>
        ` : ''}
      `;
      return;
    }

    // F6 Peers
    if (activeSub === 'peers') {
      if (!b.peers.length) {
        body.innerHTML = renderEmpty('No peer comparison available', `No same-group peers with baseline ratios found for ${b.symbol}.`);
        return;
      }
      const peerSyms = [b.symbol, ...b.peers.map(p => p.symbol)];
      body.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">Peer Comparison · ${esc(b.group || b.sector)}</h2>
            <span class="card-meta">Sorted by Market Cap (₹ cr)</span>
          </div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Symbol</th><th>Company</th><th class="num">Mkt Cap (cr)</th><th class="num">P/E</th><th class="num">P/B</th><th class="num">ROE %</th>${b.isFinancial ? '' : '<th class="num">ROCE %</th><th class="num">D/E</th>'}<th class="num">Promoter %</th></tr></thead>
            <tbody>
              ${b.peers.map(p => `<tr>
                <td><a href="${esc(Router.buildHash('fundamentals', { symbol: p.symbol }))}"><strong>${esc(p.symbol)}</strong></a></td>
                <td class="txt-muted">${esc(p.name)}</td>
                <td class="num">${Number.isFinite(p.mcapCr) ? fmtInt(p.mcapCr) : '—'}</td>
                <td class="num">${Number.isFinite(p.pe) ? `${fmtNum(p.pe, 1)}×` : '—'}</td>
                <td class="num">${Number.isFinite(p.pb) ? `${fmtNum(p.pb, 2)}×` : '—'}</td>
                <td class="num">${Number.isFinite(p.roe) ? fmtNum(p.roe, 1) : '—'}</td>
                ${b.isFinancial ? '' : `<td class="num">${Number.isFinite(p.roce) ? fmtNum(p.roce, 1) : '—'}</td><td class="num">${Number.isFinite(p.de) ? fmtNum(p.de, 2) : '—'}</td>`}
                <td class="num">${Number.isFinite(p.promoter) ? fmtNum(p.promoter, 2) : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      `;
      body.querySelectorAll('a').forEach(a => a.addEventListener('click', () => State.setSymbol(a.textContent.trim(), { list: peerSyms, listLabel: b.group || 'Peers' })));
      return;
    }

    // F7 Docs, Concalls & AI Concall Analysis (I3–I6)
    if (activeSub === 'docs') {
      const nseUrl = `https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol=${encodeURIComponent(b.symbol)}`;
      const bseUrl = `https://www.bseindia.com/stock-share-price/${encodeURIComponent(b.symbol)}/`;
      body.innerHTML = `
        <div class="card">
          <div class="card-head"><h2 class="card-title">Official Exchange Portals</h2><span class="card-meta">Annual reports, presentations &amp; filings</span></div>
          <div class="row">
            <a class="btn btn-sm" href="${esc(nseUrl)}" target="_blank" rel="noopener noreferrer">NSE Announcements ↗</a>
            <a class="btn btn-sm" href="${esc(bseUrl)}" target="_blank" rel="noopener noreferrer">BSE Company Portal ↗</a>
          </div>
          <p class="card-meta" style="margin:8px 0 0">Dedicated systematic annual-report/PPT indexes are not in the public repo feed; use the verified exchange portals and dated announcements below.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">Open Annual Financials &amp; BRSR Dataset</h2><span class="card-meta">1,270 companies · FY2008–FY2026</span></div>
          <p class="card-meta" style="margin:0 0 10px">The connected PhdSatyam/Phddata source publishes annual profit &amp; loss, balance sheet and cash-flow extracts for 1,270 NSE companies, plus BRSR tables for 1,234 companies (FY2022–FY2026). T1 already reads per-company annual statements and BRSR from this pinned provider. Bulk CSV downloads are available from the provider's own site.</p>
          <div class="row">
            <a class="btn btn-sm" href="https://github.com/PhdSatyam/Phddata/tree/51a6909436220536e7aedf91bcf1d3624b80776c" target="_blank" rel="noopener noreferrer">Dataset &amp; methodology ↗</a>
            <a class="btn btn-sm" href="https://github.com/PhdSatyam/Phddata/tree/51a6909436220536e7aedf91bcf1d3624b80776c/downloads" target="_blank" rel="noopener noreferrer">Bulk CSV downloads ↗</a>
            <a class="btn btn-sm" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0 ↗</a>
            <a class="btn btn-sm" href="https://github.com/breakoutcharts18-source/t1/blob/main/docs/EXTERNAL_DATA_SOURCE_AUDIT.md" target="_blank" rel="noopener noreferrer">Source audit ↗</a>
          </div>
          <p class="card-meta" style="margin:8px 0 0;color:var(--caution)">Provider reports approximately 7% of company-year financial records flagged by plausibility checks. These are extracted, unaudited figures; verify important values against the issuer's original report. Underlying reports remain issuer property.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">Historical Corporate Disclosure Archive</h2><span class="card-meta">2011–2023 · external archive</span></div>
          <p class="card-meta" style="margin:0 0 10px">A separate GitHub-published research archive documents quarterly investor presentations and conference-call transcripts for NSE-listed companies from January 2011 to December 2023. Its README describes approximately 75 GB across 25 SQLite databases. The repository does not declare a reuse licence, so T1 does not download, mirror, parse or redistribute these files.</p>
          <div class="row">
            <a class="btn btn-sm" href="https://github.com/0vatsa/corporate_disclosures" target="_blank" rel="noopener noreferrer">Archive documentation ↗</a>
            <a class="btn btn-sm" href="https://drive.google.com/drive/folders/1OKb3jaq743xG2H53y9A6H5GP1y2rMDO0?usp=drive_link" target="_blank" rel="noopener noreferrer">Open original archive ↗</a>
          </div>
          <p class="card-meta" style="margin:8px 0 0">Coverage is historical and not a complete or current company filing feed. Documents remain subject to their original issuer and provider rights.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">Earnings Call Transcripts &amp; Published Summaries</h2></div>
          <p class="card-meta" style="margin:0 0 10px">T1 does not generate concall summaries or call an AI model. It links to summaries already published by external GitHub providers at a pinned source revision, alongside official BSE transcripts. Published summary text is loaded into the T1 reader from its pinned GitHub source when opened; it is not mirrored into T1's repository because the provider has not declared a redistribution licence.</p>
          ${b.concalls.length ? `<div class="stack">${b.concalls.slice(0, 6).map(c => {
            const pdf = Data.safeExternalUrl(c.pdf);
            const notePath = typeof c.note === 'string' && /^summaries\/[^/\\\x00-\x1f]{1,120}\/[^/\\\x00-\x1f]{1,210}\.md$/.test(c.note) && !c.note.includes('..') ? c.note : '';
            const noteRevision = b.concallMeta?.revision || '';
            const externalNote = notePath && b.concallMeta?.upstream === 'prasoonvj-del/concalls' && /^[a-f0-9]{40}$/.test(noteRevision)
              ? `https://github.com/prasoonvj-del/concalls/blob/${noteRevision}/${notePath.split('/').map(encodeURIComponent).join('/')}`
              : '';
            return `<div class="stat-mini">
              <div class="row-between"><strong>${esc(c.period)}</strong><span class="card-meta tnum">${esc(c.date)}</span></div>
              ${pdf ? `<a href="${esc(pdf)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">Official transcript PDF ↗</a>` : ''}
              ${externalNote ? `<button type="button" class="btn btn-sm fnReadConcall" data-note-url="${esc(c.note_raw_url || '')}" data-note-source="${esc(externalNote)}" style="margin:8px 8px 0 0">Read published summary in T1</button><a href="${esc(externalNote)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">Source file ↗</a><div class="fnConcallReader" hidden style="margin-top:10px"></div>` : ''}
              ${externalNote ? `<div class="row" style="margin-top:8px">${statusBadge('accent', 'Externally published summary', '●')}<span class="card-meta">${esc(c.note_model || 'Model not disclosed')} · source: ${esc(b.concallMeta?.upstream || 'GitHub')}</span></div>` : ''}
              ${Array.isArray(c.note_unverified) && c.note_unverified.length ? `<p class="card-meta" style="margin:6px 0 0;color:var(--caution)">Provider flagged ${c.note_unverified.length} unverified figure(s): ${esc(c.note_unverified.slice(0,5).join(', '))}</p>` : ''}
              ${Array.isArray(c.note_metrics_unchecked) && c.note_metrics_unchecked.length ? `<p class="card-meta" style="margin:4px 0 0;color:var(--caution)">Unchecked metrics: ${esc(c.note_metrics_unchecked.join(', '))}</p>` : ''}
              ${!externalNote ? `<p class="card-meta" style="margin:6px 0 0">No pre-published summary was found in the configured public GitHub source for this call.</p>` : ''}
            </div>`;
          }).join('')}</div>` : renderEmpty('Not available', b.concallOk ? `No transcript indexed for ${b.symbol}. Never summarized from memory.` : 'Concall index (./data/concall-index.json) is generated by GitHub Actions and not published locally.')}
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">Exchange Announcements (${b.announcements.length})</h2></div>
          ${b.announcements.length ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>Date</th><th>Tags</th><th>Summary</th><th>Link</th></tr></thead>
            <tbody>
              ${b.announcements.slice(0, 30).map(a => `<tr>
                <td class="tnum" style="white-space:nowrap">${esc(a.date)}</td>
                <td class="txt-muted">${esc((a.tags || []).join(', ') || '—')}</td>
                <td>${esc(a.summary || a.title)}</td>
                <td>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">PDF ↗</a>` : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>` : renderEmpty('No announcements found', `No exchange announcements embedded for ${b.symbol}.`)}
        </div>
      `;
      body.querySelectorAll('.fnReadConcall').forEach(button => button.addEventListener('click', async () => {
        const card = button.closest('.stat-mini');
        const reader = card?.querySelector('.fnConcallReader');
        const raw = button.dataset.noteUrl || '';
        if (!reader || !/^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[a-f0-9]{40}\/summaries\//.test(raw)) return;
        if (!reader.hidden) { reader.hidden = true; button.textContent = 'Read published summary in T1'; return; }
        reader.hidden = false;
        if (reader.dataset.loaded === '1') { button.textContent = 'Hide published summary'; return; }
        button.disabled = true; button.textContent = 'Loading published summary…';
        reader.textContent = 'Loading the provider-published Markdown file…';
        try {
          const response = await fetch(raw, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(12000) });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const text = await response.text();
          if (!text.trim() || text.length > 250000) throw new Error('Empty or oversized summary');
          const pre = document.createElement('pre');
          pre.className = 'fnConcallText';
          pre.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;font-size:12px;line-height:1.65;margin:0;padding:12px;background:var(--card-subtle,rgba(0,0,0,.16));border:1px solid var(--border);border-radius:10px;max-height:680px;overflow:auto';
          pre.textContent = text;
          reader.replaceChildren(pre);
          reader.dataset.loaded = '1';
          button.textContent = 'Hide published summary';
        } catch (error) {
          reader.textContent = 'Could not load the provider file (' + String(error.message || error) + '). Use the source-file link above.';
          button.textContent = 'Retry loading summary';
        } finally { button.disabled = false; }
      }));
      return;
    }

    // Notes (preserves breakouts-research-v1 & breakouts-commitments-v1)
    body.innerHTML = `
      <div class="card">
        <div class="card-head"><h2 class="card-title">Saved Company Research</h2><span class="card-meta"><code>${esc(research.key)}</code></span></div>
        <div class="field"><label for="fnTheme">Theme / Tag</label><input id="fnTheme" class="input" value="${esc(research.data?.theme || '')}"></div>
        <div class="field" style="margin-top:16px"><label for="fnStory">Thesis &amp; Business Notes</label><textarea id="fnStory" class="textarea">${esc(research.data?.story || '')}</textarea></div>
        <div class="field" style="margin-top:16px"><label for="fnGuidance">Management Guidance</label><textarea id="fnGuidance" class="textarea">${esc(research.data?.guidance || '')}</textarea></div>
        <div class="row" style="margin-top:16px"><button type="button" class="btn btn-primary btn-sm" id="fnSaveBtn">Save notes</button><span id="fnSavedMsg" class="card-meta"></span></div>
      </div>
      ${commitments.length ? `<div class="card"><div class="card-head"><h2 class="card-title">Tracked Guidance (${commitments.length})</h2></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Announced</th><th>Target End</th><th>Metric</th><th>Basis</th><th>Note</th></tr></thead>
        <tbody>${commitments.map(c => `<tr><td class="tnum">${esc(c.date)}</td><td class="tnum">${esc(c.end)}</td><td>${esc(c.metric)}</td><td>${esc(c.basis)}</td><td>${esc(c.note)}</td></tr>`).join('')}</tbody></table></div>
      </div>` : ''}
    `;
    body.querySelector('#fnSaveBtn')?.addEventListener('click', () => {
      const ok = State.saveResearchForSymbol(b.symbol, {
        theme: body.querySelector('#fnTheme')?.value || '',
        story: body.querySelector('#fnStory')?.value || '',
        guidance: body.querySelector('#fnGuidance')?.value || '',
      }, research.mode);
      const msg = body.querySelector('#fnSavedMsg');
      if (msg) msg.textContent = ok ? 'Saved locally.' : 'Save failed.';
    });
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.fundamentals = { render };
})();
