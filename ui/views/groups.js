/* Breakout Charts T1 v2 — Groups Tab (Phase 5: G1)
 * Preserves legacy Industries, Taxonomy and RS/RRG data while the full Groups/RRG/Matrix workspace is integrated.
 */
(() => {
  'use strict';
  const { esc, fmtInt, fmtNum, statusBadge, sourceStrip, renderLoading, renderError, renderEmpty } = window.T1UI;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

  const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  let renderSeq = 0;

  let subTab = 'industries'; // 'industries' | 'taxonomy' | 'rs' | 'matrix' | 'indexHistory'
  let pitIndexId = '221';
  let pitDate = istToday();
  let pitSearch = '';
  let matrixSearch = '';
  let matrixSector = '';
  let matrixGroup = '';
  let matrixTier = 'all';
  let matrixLimit = 250;
  let indSearch = '';
  let indSort = 'marketCapCr';
  let indDir = -1;
  let taxSearch = '';
  let taxSector = '';

  async function render(host) {
    host.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Groups</h1>
          <p class="page-subtitle">Industry taxonomy, relative-strength rotation, and a searchable multi-horizon market-cap Matrix.</p>
        </div>
      </div>
      <div class="subtabs" role="tablist" aria-label="Group views">
        <button type="button" class="subtab-btn ${subTab === 'industries' ? 'active' : ''}" data-gsub="industries">Industries (mcFull.i)</button>
        <button type="button" class="subtab-btn ${subTab === 'taxonomy' ? 'active' : ''}" data-gsub="taxonomy">Taxonomy (2,950)</button>
        <button type="button" class="subtab-btn ${subTab === 'rs' ? 'active' : ''}" data-gsub="rs">RS &amp; RRG</button>
        <button type="button" class="subtab-btn ${subTab === 'matrix' ? 'active' : ''}" data-gsub="matrix">Matrix</button>
        <button type="button" class="subtab-btn ${subTab === 'indexHistory' ? 'active' : ''}" data-gsub="indexHistory">Index History</button>
      </div>
      <div id="grpBody">${renderLoading('Loading group view', 'Fetching industry and taxonomy datasets.')}</div>
    `;

    host.querySelectorAll('[data-gsub]').forEach(btn => btn.addEventListener('click', () => {
      subTab = btn.dataset.gsub;
      host.querySelectorAll('[data-gsub]').forEach(x => x.classList.toggle('active', x.dataset.gsub === subTab));
      paintBody(host);
    }));

    await paintBody(host);
  }

  async function paintIndexHistory(body, seq) {
    const feed = await Data.fetchFeed('indexMembershipHistory');
    if (seq !== renderSeq || !body.isConnected) return;
    if (!feed?.ok || feed.data?.schema !== 't1-index-membership-pit-v1') {
      body.innerHTML = renderError('Point-in-time index history unavailable', feed?.error || 'The CC0 historical membership archive has not been published yet.');
      return;
    }
    const data = feed.data;
    const indexes = Object.entries(data.coverage || {}).sort((a,b) => String(a[1].indexName).localeCompare(String(b[1].indexName)));
    if (!indexes.some(([id]) => id === pitIndexId)) pitIndexId = indexes.some(([id]) => id === '221') ? '221' : (indexes[0]?.[0] || '');
    const selected = data.coverage?.[pitIndexId] || {};
    const date = /^\d{4}-\d{2}-\d{2}$/.test(pitDate) ? pitDate : istToday();
    const query = pitSearch.trim().toUpperCase();
    const members = (data.records || []).filter(r => String(r.indexId) === pitIndexId && r.validFrom <= date && (!r.validTo || r.validTo > date) && (!query || r.symbol.includes(query)))
      .sort((a,b) => a.symbol.localeCompare(b.symbol));
    body.innerHTML = `
      ${sourceStrip([
        { label: 'Source', value: 'NSE historical index membership · CC0-1.0 data' },
        { label: 'Pinned revision', value: String(data.source?.commit || '').slice(0,12) },
        { label: 'Intervals', value: fmtInt(data.count) },
        { label: 'Overlap warnings', value: fmtInt(data.overlapWarnings || 0) },
      ])}
      <div class="card">
        <div class="grid grid-3" style="gap:12px;align-items:end">
          <div class="field"><label for="pitIndexSelect">NSE index</label><select id="pitIndexSelect" class="input">${indexes.map(([id,m]) => `<option value="${esc(id)}" ${id===pitIndexId?'selected':''}>${esc(m.indexName)}</option>`).join('')}</select></div>
          <div class="field"><label for="pitDate">Membership as of</label><input id="pitDate" class="input" type="date" value="${esc(date)}"></div>
          <div class="field"><label for="pitSearch">Find constituent</label><input id="pitSearch" class="input" type="search" value="${esc(pitSearch)}" placeholder="Search symbol"></div>
        </div>
        <div class="row" style="justify-content:space-between;margin:12px 0">
          <strong>${esc(selected.indexName || 'Index')} · ${fmtInt(members.length)} members</strong>
          <span class="muted">${esc(selected.firstEffectiveDate || '—')} to ${esc(selected.lastEffectiveDate || '—')} effective-date coverage</span>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Symbol</th><th>Valid from</th><th>Valid to</th><th>Evidence</th><th>Notes</th></tr></thead>
          <tbody>${members.slice(0,300).map(r => {
            const safeSrc = Data.safeExternalUrl ? Data.safeExternalUrl(r.sourceUrl) : (/^https:\/\//i.test(String(r.sourceUrl || '')) ? r.sourceUrl : '');
            return `<tr><td><strong>${esc(r.symbol)}</strong></td><td>${esc(r.validFrom)}</td><td>${esc(r.validTo || 'Current')}</td><td>${safeSrc ? `<a href="${esc(safeSrc)}" target="_blank" rel="noopener noreferrer">NSE release ↗</a>` : esc(r.sourceType || 'Snapshot')}</td><td>${esc(r.notes || '—')}</td></tr>`;
          }).join('') || '<tr><td colspan="5" class="muted">No constituents matched this date and search.</td></tr>'}</tbody>
        </table></div>
        ${members.length > 300 ? `<p class="muted">Showing first 300 of ${fmtInt(members.length)} matching members. Narrow the symbol search to see a specific constituent.</p>` : ''}
        <p class="muted" style="margin-top:12px">${esc(data.source?.dataCaveat || 'Historical intervals are reconstructed from source releases; review index-specific coverage before backtesting.')}</p>
        <p class="muted">This is index membership history, not a complete all-NSE-stock universe. It is kept separate from the live-market breadth universe.</p>
      </div>`;
    body.querySelector('#pitIndexSelect')?.addEventListener('change', e => { pitIndexId = e.target.value; paintIndexHistory(body, ++renderSeq); });
    body.querySelector('#pitDate')?.addEventListener('change', e => { pitDate = e.target.value; paintIndexHistory(body, ++renderSeq); });
    body.querySelector('#pitSearch')?.addEventListener('change', e => { pitSearch = e.target.value; paintIndexHistory(body, ++renderSeq); });
  }

  async function paintBody(host) {
    const seq = ++renderSeq;
    const body = host.querySelector('#grpBody');
    if (!body) return;
    body.innerHTML = renderLoading('Loading', `Loading ${subTab} view…`);

    if (subTab === 'indexHistory') {
      await paintIndexHistory(body, seq);
      return;
    }

    if (subTab === 'industries') {
      const base = await Data.loadEmbeddedBaseline();
      const rows = Array.isArray(base.mcFull?.i) ? base.mcFull.i : [];
      if (!rows.length) {
        body.innerHTML = renderError('Industries unavailable', base.error || 'No mcFull.i dataset found in index.html.');
        return;
      }
      const q = indSearch.trim().toLowerCase();
      const filtered = rows
        .filter(r => !q || String(r.name || '').toLowerCase().includes(q) || String(r.verdict || '').toLowerCase().includes(q))
        .sort((a, b) => {
          const av = a[indSort], bv = b[indSort];
          if (typeof av === 'string' || typeof bv === 'string') return String(av || '').localeCompare(String(bv || '')) * indDir;
          const aNum = hasNum(av) ? Number(av) : null;
          const bNum = hasNum(bv) ? Number(bv) : null;
          if (aNum === null && bNum === null) return 0;
          if (aNum === null) return 1;
          if (bNum === null) return -1;
          return (aNum - bNum) * indDir;
        });

      const verdictBadge = v => {
        const s = String(v || 'unknown').toLowerCase();
        if (/improv|strong|lead/i.test(s)) return statusBadge('up', v, '▲');
        if (/weak|lag|declin/i.test(s)) return statusBadge('down', v, '▼');
        return statusBadge('caution', v || 'Neutral', '•');
      };

      body.innerHTML = `
        ${sourceStrip([
          { label: 'Source', value: `mcFull.i (MCapital baseline ${base.mcDate})` },
          { label: 'Industries', value: fmtInt(rows.length) },
          { label: 'A4 note', value: 'Industries, taxonomy, RS/RRG and Matrix' },
        ])}
        <div class="card">
          <div class="field" style="max-width:340px;margin-bottom:16px">
            <label for="indQ">Filter industry or verdict</label>
            <input id="indQ" class="input" type="search" value="${esc(indSearch)}" placeholder="e.g. Bank, Pharma, improving…">
          </div>
          <div class="table-wrap"><table class="table">
            <thead><tr>
              <th data-is="name" style="cursor:pointer">Industry</th>
              <th data-is="verdict" style="cursor:pointer">Verdict</th>
              <th class="num" data-is="companies" style="cursor:pointer">Cos</th>
              <th class="num" data-is="marketCapCr" style="cursor:pointer">Mkt Cap (cr)</th>
              <th class="num" data-is="salesUpPct" style="cursor:pointer">Sales Up %</th>
              <th class="num" data-is="medianSalesGrowth" style="cursor:pointer">Med Sales Gr%</th>
              <th class="num" data-is="medianProfitGrowth" style="cursor:pointer">Med PAT Gr%</th>
              <th class="num" data-is="medianPe" style="cursor:pointer">Med P/E</th>
              <th class="num" data-is="median3m" style="cursor:pointer">Med 3M %</th>
            </tr></thead>
            <tbody>
              ${filtered.map(r => `<tr>
                <td><strong>${esc(r.name)}</strong></td>
                <td>${verdictBadge(r.verdict)}</td>
                <td class="num">${fmtInt(r.companies)}</td>
                <td class="num">${fmtInt(r.marketCapCr)}</td>
                <td class="num">${hasNum(r.salesUpPct) ? `${fmtNum(r.salesUpPct, 0)}%` : '—'}</td>
                <td class="num ${r.medianSalesGrowth > 0 ? 'txt-up' : r.medianSalesGrowth < 0 ? 'txt-down' : ''}">${hasNum(r.medianSalesGrowth) ? `${fmtNum(r.medianSalesGrowth, 1)}%` : '—'}</td>
                <td class="num ${r.medianProfitGrowth > 0 ? 'txt-up' : r.medianProfitGrowth < 0 ? 'txt-down' : ''}">${hasNum(r.medianProfitGrowth) ? `${fmtNum(r.medianProfitGrowth, 1)}%` : '—'}</td>
                <td class="num">${hasNum(r.medianPe) ? `${fmtNum(r.medianPe, 1)}×` : '—'}</td>
                <td class="num ${r.median3m > 0 ? 'txt-up' : r.median3m < 0 ? 'txt-down' : ''}">${hasNum(r.median3m) ? `${r.median3m > 0 ? '+' : ''}${fmtNum(r.median3m, 1)}%` : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      `;
      body.querySelector('#indQ')?.addEventListener('input', e => {
        indSearch = e.target.value;
        const pos = e.target.selectionStart;
        paintBody(host).then(() => { const i = host.querySelector('#indQ'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch {} } });
      });
      body.querySelectorAll('[data-is]').forEach(th => th.addEventListener('click', () => {
        if (indSort === th.dataset.is) indDir *= -1;
        else { indSort = th.dataset.is; indDir = indSort === 'name' || indSort === 'verdict' ? 1 : -1; }
        paintBody(host);
      }));
      return;
    }

    if (subTab === 'taxonomy') {
      const tax = await Data.fetchFeed('taxonomy');
      if (!tax.ok) {
        body.innerHTML = renderError('Taxonomy unavailable', tax.error || 'Could not load ./data/india-taxonomy.json.');
        return;
      }
      const sectors = tax.data.sectors || [];
      const groups = tax.data.groups || [];
      const subs = tax.data.subIndustries || [];
      const rows = Object.entries(tax.data.map || {}).map(([symbol, info]) => ({
        symbol,
        sector: Array.isArray(info) ? (sectors[info[0]] || '') : (info?.sector || ''),
        group: Array.isArray(info) ? (groups[info[1]] || '') : (info?.group || ''),
        sub: Array.isArray(info) ? (subs[info[2]] || '') : (info?.subIndustry || ''),
      }));
      const uniqueSectors = [...new Set(rows.map(r => r.sector).filter(Boolean))].sort();
      const q = taxSearch.trim().toUpperCase();
      const filtered = rows.filter(r => (!taxSector || r.sector === taxSector) && (!q || r.symbol.includes(q) || r.sector.toUpperCase().includes(q) || r.group.toUpperCase().includes(q))).sort((a, b) => a.symbol.localeCompare(b.symbol));
      const syms = filtered.slice(0, 200).map(r => r.symbol);

      body.innerHTML = `
        ${sourceStrip([
          { label: 'Source', value: 'data/india-taxonomy.json (Apache-2.0)' },
          { label: 'Sectors', value: fmtInt(uniqueSectors.length) },
          { label: 'Groups', value: fmtInt(groups.length) },
          { label: 'Mapped', value: fmtInt(rows.length) },
        ])}
        <div class="card">
          <div class="grid grid-2" style="margin-bottom:16px">
            <div class="field"><label for="txQ">Filter symbol, sector, or group</label><input id="txQ" class="input" type="search" value="${esc(taxSearch)}" placeholder="e.g. Banks, TCS…"></div>
            <div class="field"><label for="txSec">Sector</label><select id="txSec" class="select"><option value="">All sectors (${uniqueSectors.length})</option>${uniqueSectors.map(s => `<option value="${esc(s)}" ${taxSector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
          </div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Symbol</th><th>Sector</th><th>Group</th><th>Sub-Industry</th><th>Open</th></tr></thead>
            <tbody>${filtered.slice(0, 100).map(r => `<tr>
              <td><strong>${esc(r.symbol)}</strong></td><td>${esc(r.sector || '—')}</td><td class="txt-muted">${esc(r.group || '—')}</td><td class="txt-muted">${esc(r.sub || '—')}</td>
              <td><div class="row"><button type="button" class="btn btn-sm" data-tc="${esc(r.symbol)}">Chart</button><button type="button" class="btn btn-sm" data-tf="${esc(r.symbol)}">Fundamentals</button></div></td>
            </tr>`).join('')}</tbody>
          </table></div>
        </div>
      `;
      body.querySelector('#txQ')?.addEventListener('input', e => {
        taxSearch = e.target.value;
        const pos = e.target.selectionStart;
        paintBody(host).then(() => { const i = host.querySelector('#txQ'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch {} } });
      });
      body.querySelector('#txSec')?.addEventListener('change', e => { taxSector = e.target.value; paintBody(host); });
      body.querySelectorAll('[data-tc]').forEach(b => b.addEventListener('click', () => Router.navigate('charts', { symbol: b.dataset.tc, list: syms, listLabel: taxSector || 'Groups' })));
      body.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => Router.navigate('fundamentals', { symbol: b.dataset.tf, list: syms, listLabel: taxSector || 'Groups' })));
      return;
    }

    if (subTab === 'matrix') {
      const grp = await Data.fetchFeed('eodGroups');
      if (!grp.ok) {
        body.innerHTML = renderError('Matrix unavailable', grp.error || 'Could not load ./eod/groups.json.');
        return;
      }
      const matrix = grp.data?.matrix || {};
      const stocks = Array.isArray(matrix.stocks) ? matrix.stocks : [];
      if (!stocks.length) {
        body.innerHTML = renderEmpty('Matrix not published', 'The Groups snapshot contains no matrix stock rows yet.');
        return;
      }
      const tiers = [
        ['large_mega', 'Large / Mega'], ['mid', 'Mid'], ['small', 'Small'],
        ['micro', 'Micro'], ['nano', 'Nano'], ['unknown', 'Unknown cap'],
      ];
      const sectors = [...new Set(stocks.map(x => x.sector).filter(Boolean))].sort();
      const groups = [...new Set(stocks.filter(x => !matrixSector || x.sector === matrixSector).map(x => x.group).filter(Boolean))].sort();
      const q = matrixSearch.trim().toUpperCase();
      const filtered = stocks.filter(x =>
        (!matrixSector || x.sector === matrixSector) &&
        (!matrixGroup || x.group === matrixGroup) &&
        (matrixTier === 'all' || x.capTier === matrixTier) &&
        (!q || [x.symbol, x.name, x.sector, x.group, x.subIndustry].join(' ').toUpperCase().includes(q))
      ).sort((a,b) => String(a.sector).localeCompare(String(b.sector)) ||
        String(a.group).localeCompare(String(b.group)) ||
        (Number.isFinite(b.mcapCr) ? b.mcapCr : -1) - (Number.isFinite(a.mcapCr) ? a.mcapCr : -1) ||
        String(a.symbol).localeCompare(String(b.symbol)));
      const shown = filtered.slice(0, matrixLimit);
      const heat = (v, isRs = false) => {
        if (!hasNum(v)) return 'background:var(--card-subtle);color:var(--muted)';
        const n = Number(v);
        if (isRs) {
          if (n >= 80) return 'background:rgba(46,189,133,.38);color:var(--text)';
          if (n >= 70) return 'background:rgba(46,189,133,.19);color:var(--text)';
          if (n <= 20) return 'background:rgba(246,70,93,.34);color:var(--text)';
          if (n <= 30) return 'background:rgba(246,70,93,.18);color:var(--text)';
          return 'background:var(--card-subtle);color:var(--text)';
        }
        const alpha = Math.min(.38, .10 + Math.abs(n) / 20);
        return n > 0 ? `background:rgba(46,189,133,${alpha});color:var(--text)` :
          n < 0 ? `background:rgba(246,70,93,${alpha});color:var(--text)` :
          'background:var(--card-subtle);color:var(--text)';
      };
      const pctCell = (v, rs = false) => hasNum(v)
        ? `<td class="num" style="${heat(v, rs)}">${rs ? fmtNum(v, 0) : `${Number(v) > 0 ? '+' : ''}${fmtNum(v, 1)}%`}</td>`
        : '<td class="num txt-muted">—</td>';
      let lastGroup = '';
      const rowsHtml = shown.map(x => {
        const key = `${x.sector}||${x.group}`;
        const heading = key !== lastGroup
          ? (lastGroup = key, `<tr class="matrix-group-row"><td colspan="11"><strong>${esc(x.sector || 'Unknown sector')}</strong><span class="txt-muted"> / ${esc(x.group || 'Unclassified Group')}</span></td></tr>`)
          : '';
        return heading + `<tr>
          <td><strong>${esc(x.symbol)}</strong><div class="txt-muted">${esc(x.name || '')}</div></td>
          <td>${esc(x.capTier || 'unknown')}</td>
          <td class="num">${hasNum(x.mcapCr) ? fmtInt(x.mcapCr) : '—'}</td>
          <td class="num">${hasNum(x.close) ? fmtNum(x.close, 2) : '—'}</td>
          ${pctCell(x.r1)}${pctCell(x.r5)}${pctCell(x.r21)}${pctCell(x.r63)}${pctCell(x.r126)}${pctCell(x.rs, true)}
          <td><button type="button" class="btn btn-sm" data-mchart="${esc(x.symbol)}">Chart</button></td>
        </tr>`;
      }).join('');
      body.innerHTML = `
        ${sourceStrip([
          { label: 'Source', value: 'CI · ./eod/groups.json' },
          { label: 'As of', value: matrix.asOfDate || grp.data.latest || '—' },
          { label: 'Mapped', value: `${fmtInt(matrix.mappedCount)} / ${fmtInt(matrix.stockCount)}` },
          { label: 'Coverage', value: `${fmtNum(matrix.coveragePct, 1)}%` },
        ])}
        <div class="card">
          <div class="grid grid-2" style="margin-bottom:12px">
            <div class="field"><label for="mxQ">Search symbol, company, sector or group</label><input id="mxQ" class="input" type="search" value="${esc(matrixSearch)}" placeholder="e.g. HDFCBANK, Pharma…"></div>
            <div class="field"><label for="mxSector">Sector</label><select id="mxSector" class="select"><option value="">All sectors</option>${sectors.map(x => `<option value="${esc(x)}" ${matrixSector === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
            <div class="field"><label for="mxGroup">Group</label><select id="mxGroup" class="select"><option value="">All groups</option>${groups.map(x => `<option value="${esc(x)}" ${matrixGroup === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
            <div class="field"><label for="mxTier">Market-cap tier</label><select id="mxTier" class="select"><option value="all">All tiers</option>${tiers.map(([id,label]) => `<option value="${id}" ${matrixTier === id ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          </div>
          <div class="row-between" style="margin-bottom:10px"><strong>${fmtInt(filtered.length)} matching stocks</strong><span class="txt-muted">Showing ${fmtInt(shown.length)} · RS and returns are snapshot values</span></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Company / Symbol</th><th>Cap tier</th><th class="num">MCap ₹cr</th><th class="num">Close</th><th class="num">1D</th><th class="num">1W</th><th class="num">1M</th><th class="num">3M</th><th class="num">6M</th><th class="num">RS</th><th>Open</th></tr></thead>
            <tbody>${rowsHtml || '<tr><td colspan="11" class="txt-muted">No stocks match these filters.</td></tr>'}</tbody>
          </table></div>
          ${shown.length < filtered.length ? '<div class="row" style="justify-content:center;margin-top:12px"><button type="button" class="btn" id="mxMore">Load 250 more</button></div>' : ''}
          <p class="txt-muted" style="font-size:11px;margin:10px 0 0">Matrix classifications and cap tiers use the dated T1 taxonomy/company-master and market-cap snapshot. Missing values remain blank; the Matrix is not a recommendation.</p>
        </div>
      `;
      body.querySelector('#mxQ')?.addEventListener('input', e => {
        matrixSearch = e.target.value;
        const pos = e.target.selectionStart;
        matrixLimit = 250;
        paintBody(host).then(() => { const input = host.querySelector('#mxQ'); if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch {} } });
      });
      body.querySelector('#mxSector')?.addEventListener('change', e => { matrixSector = e.target.value; matrixGroup = ''; matrixLimit = 250; paintBody(host); });
      body.querySelector('#mxGroup')?.addEventListener('change', e => { matrixGroup = e.target.value; matrixLimit = 250; paintBody(host); });
      body.querySelector('#mxTier')?.addEventListener('change', e => { matrixTier = e.target.value; matrixLimit = 250; paintBody(host); });
      body.querySelector('#mxMore')?.addEventListener('click', () => { matrixLimit += 250; paintBody(host); });
      body.querySelectorAll('[data-mchart]').forEach(b => b.addEventListener('click', () => Router.navigate('charts', { symbol: b.dataset.mchart, list: filtered.slice(0, 500).map(x => x.symbol), listLabel: 'Groups Matrix' })));
      return;
    }

    // RS & RRG snapshot (CI ./eod/groups.json)
    const grp = await Data.fetchFeed('eodGroups');
    if (seq !== renderSeq || !body.isConnected) return;
    if (!grp.ok) {
      body.innerHTML = renderEmpty(
        'RS & RRG snapshot not published locally',
        './eod/groups.json is generated by the GitHub Actions Pages workflow (HTTP 404 locally). Use Industries or Taxonomy sub-tabs here, or open the legacy #groups workspace in v1 once synced.',
        `<a class="btn btn-sm" href="./index.html#groups">Open v1 #groups</a>`
      );
      return;
    }
    const sectors = Array.isArray(grp.data?.sectors) ? grp.data.sectors : [];
    const rrgMap = new Map((grp.data?.rrgSectors || []).map(x => [x.name || x.sector, x.quadrant]));
    body.innerHTML = `
      ${sourceStrip([
        { label: 'Source', value: 'CI · ./eod/groups.json' },
        { label: 'As of', value: grp.data.latest || '—' },
        { label: 'Sectors', value: fmtInt(sectors.length) },
      ])}
      <div class="card"><div class="table-wrap"><table class="table">
        <thead><tr><th>Sector</th><th class="num">Avg RS</th><th>RRG Quadrant</th><th class="num">Count</th></tr></thead>
        <tbody>${sectors.map(s => {
          const name = s.name || s.sector || '—';
          const q = rrgMap.get(name) || '—';
          const cnt = s.numStocks ?? s.count ?? (Array.isArray(s.members) ? s.members.length : NaN);
          return `<tr><td><strong>${esc(name)}</strong></td><td class="num">${hasNum(s.avgRs) ? fmtNum(s.avgRs, 1) : '—'}</td><td>${esc(q)}</td><td class="num">${fmtInt(cnt)}</td></tr>`;
        }).join('')}</tbody>
      </table></div></div>
    `;
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.groups = { render };
})();
