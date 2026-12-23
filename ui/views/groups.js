/* Breakout Charts T1 v2 — Groups Tab (Phase 5: G1)
 * Preserves legacy Industries, Taxonomy and RS/RRG data while the full Groups/RRG/Matrix workspace is integrated.
 */
(() => {
  'use strict';
  const { esc, fmtInt, fmtNum, statusBadge, sourceStrip, renderLoading, renderError, renderEmpty } = window.T1UI;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

  let subTab = 'industries'; // 'industries' | 'taxonomy' | 'rs' | 'matrix'
  let matrixSearch = '';
  let matrixSector = '';
  let matrixGroup = '';
  let matrixTier = '';
  let matrixSort = 'rs';
  let matrixDir = -1;
  let matrixLimit = 100;
  let rsScope = 'sectors';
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
          <p class="page-subtitle">Industry fundamentals, NSE sector/group taxonomy, and relative-strength rotation.</p>
        </div>
      </div>
      <div class="subtabs" role="tablist" aria-label="Group views">
        <button type="button" class="subtab-btn ${subTab === 'industries' ? 'active' : ''}" data-gsub="industries">Industries (mcFull.i)</button>
        <button type="button" class="subtab-btn ${subTab === 'taxonomy' ? 'active' : ''}" data-gsub="taxonomy">Taxonomy (2,950)</button>
        <button type="button" class="subtab-btn ${subTab === 'rs' ? 'active' : ''}" data-gsub="rs">RS &amp; RRG</button>
        <button type="button" class="subtab-btn ${subTab === 'matrix' ? 'active' : ''}" data-gsub="matrix">Matrix</button>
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

  async function paintBody(host) {
    const body = host.querySelector('#grpBody');
    if (!body) return;
    body.innerHTML = renderLoading('Loading', `Loading ${subTab} view…`);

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
          { label: 'A4 note', value: 'All 3 legacy group views preserved as sub-tabs' },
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
      const feed = await Data.fetchFeed('eodGroups');
      if (!feed.ok || !Array.isArray(feed.data?.matrix?.stocks)) {
        body.innerHTML = renderError('Matrix unavailable', feed.error || 'The published Groups snapshot has no Matrix rows.');
        return;
      }
      const matrix = feed.data.matrix;
      const rows = matrix.stocks;
      const sectors = [...new Set(rows.map(r => r.sector).filter(Boolean))].sort();
      const groups = [...new Set(rows.map(r => r.group).filter(Boolean))].sort();
      const tiers = [...new Set(rows.map(r => r.capTier).filter(Boolean))].sort();
      const q = matrixSearch.trim().toUpperCase();
      const filtered = rows.filter(r =>
        (!matrixSector || r.sector === matrixSector) &&
        (!matrixGroup || r.group === matrixGroup) &&
        (!matrixTier || r.capTier === matrixTier) &&
        (!q || String(r.symbol || '').toUpperCase().includes(q) || String(r.name || '').toUpperCase().includes(q) || String(r.sector || '').toUpperCase().includes(q) || String(r.group || '').toUpperCase().includes(q))
      ).slice().sort((a,b) => {
        const av=a[matrixSort], bv=b[matrixSort];
        const an=hasNum(av)?Number(av):null, bn=hasNum(bv)?Number(bv):null;
        if(an===null&&bn===null)return String(av||'').localeCompare(String(bv||''))*matrixDir;
        if(an===null)return 1;if(bn===null)return -1;
        return (an-bn)*matrixDir;
      });
      const pct = v => hasNum(v) ? (Number(v)>0?'+':'')+fmtNum(v,1)+'%' : '—';
      body.innerHTML = `
        ${sourceStrip([
          {label:'Snapshot',value:feed.data.latest||'—'},
          {label:'Universe',value:fmtInt(matrix.stockCount)},
          {label:'Mapped',value:fmtInt(matrix.mappedCount)+' · '+fmtNum(matrix.coveragePct||0,1)+'%'},
          {label:'Showing',value:fmtInt(Math.min(matrixLimit,filtered.length))+' / '+fmtInt(filtered.length)}
        ])}
        <div class="card">
          <div class="grid grid-2" style="margin-bottom:14px">
            <div class="field"><label for="mxQ">Search symbol, company, sector or group</label><input id="mxQ" class="input" type="search" value="${esc(matrixSearch)}" placeholder="e.g. HDFCBANK, Pharma, Capital Goods"></div>
            <div class="field"><label for="mxSector">Sector</label><select id="mxSector" class="select"><option value="">All sectors</option>${sectors.map(x=>`<option value="${esc(x)}" ${matrixSector===x?'selected':''}>${esc(x)}</option>`).join('')}</select></div>
            <div class="field"><label for="mxGroup">Industry group</label><select id="mxGroup" class="select"><option value="">All groups</option>${groups.map(x=>`<option value="${esc(x)}" ${matrixGroup===x?'selected':''}>${esc(x)}</option>`).join('')}</select></div>
            <div class="field"><label for="mxTier">Market-cap tier</label><select id="mxTier" class="select"><option value="">All tiers</option>${tiers.map(x=>`<option value="${esc(x)}" ${matrixTier===x?'selected':''}>${esc(x)}</option>`).join('')}</select></div>
          </div>
          <div class="table-wrap"><table class="table">
            <thead><tr>
              <th data-mx-sort="symbol">Symbol</th><th>Company</th><th data-mx-sort="sector">Sector / Group</th>
              <th class="num" data-mx-sort="mcapCr">Mkt Cap (cr)</th><th data-mx-sort="capTier">Tier</th>
              <th class="num" data-mx-sort="close">Close</th><th class="num" data-mx-sort="rs">RS</th>
              <th class="num" data-mx-sort="r1">1D %</th><th class="num" data-mx-sort="r21">1M %</th>
              <th class="num" data-mx-sort="r63">3M %</th><th>Open</th>
            </tr></thead>
            <tbody>${filtered.slice(0,matrixLimit).map(r=>`<tr>
              <td><strong>${esc(r.symbol)}</strong></td><td>${esc(r.name||'—')}</td>
              <td><span>${esc(r.sector||'—')}</span><div class="txt-muted">${esc(r.group||'—')}</div></td>
              <td class="num">${hasNum(r.mcapCr)?fmtInt(r.mcapCr):'—'}</td><td>${esc(r.capTier||'—')}</td>
              <td class="num">${hasNum(r.close)?fmtNum(r.close,2):'—'}</td><td class="num">${hasNum(r.rs)?fmtNum(r.rs,1):'—'}</td>
              <td class="num">${pct(r.r1)}</td><td class="num">${pct(r.r21)}</td><td class="num">${pct(r.r63)}</td>
              <td><div class="row"><button type="button" class="btn btn-sm" data-mx-chart="${esc(r.symbol)}">Chart</button><button type="button" class="btn btn-sm" data-mx-fund="${esc(r.symbol)}">Fundamentals</button></div></td>
            </tr>`).join('')}</tbody>
          </table></div>
          ${filtered.length>matrixLimit?`<div style="display:flex;justify-content:center;padding:14px"><button type="button" class="btn" id="mxMore">Show next 100</button></div>`:''}
          <p class="txt-muted" style="margin-top:10px">Matrix values are snapshot-derived. Missing values remain blank; cap tiers and taxonomy source/confidence are preserved in the underlying dataset.</p>
        </div>
      `;
      body.querySelector('#mxQ')?.addEventListener('input',e=>{matrixSearch=e.target.value;matrixLimit=100;paintBody(host);});
      body.querySelector('#mxSector')?.addEventListener('change',e=>{matrixSector=e.target.value;matrixLimit=100;paintBody(host);});
      body.querySelector('#mxGroup')?.addEventListener('change',e=>{matrixGroup=e.target.value;matrixLimit=100;paintBody(host);});
      body.querySelector('#mxTier')?.addEventListener('change',e=>{matrixTier=e.target.value;matrixLimit=100;paintBody(host);});
      body.querySelector('#mxMore')?.addEventListener('click',()=>{matrixLimit+=100;paintBody(host);});
      body.querySelectorAll('[data-mx-sort]').forEach(th=>th.addEventListener('click',()=>{if(matrixSort===th.dataset.mxSort)matrixDir*=-1;else{matrixSort=th.dataset.mxSort;matrixDir=matrixSort==='symbol'||matrixSort==='sector'||matrixSort==='capTier'?1:-1;}paintBody(host);}));
      const symbols=filtered.map(r=>r.symbol);
      body.querySelectorAll('[data-mx-chart]').forEach(b=>b.addEventListener('click',()=>Router.navigate('charts',{symbol:b.dataset.mxChart,list:symbols,listLabel:'Groups Matrix'})));
      body.querySelectorAll('[data-mx-fund]').forEach(b=>b.addEventListener('click',()=>Router.navigate('fundamentals',{symbol:b.dataset.mxFund,list:symbols,listLabel:'Groups Matrix'})));
      return;
    }

    // Groups and sector relative strength / RRG snapshot (CI ./eod/groups.json)
    const grp = await Data.fetchFeed('eodGroups');
    if (!grp.ok) {
      body.innerHTML = renderEmpty(
        'Groups & RRG snapshot not published locally',
        './eod/groups.json is generated by the GitHub Actions Pages workflow.',
        `<a class="btn btn-sm" href="./index.html#groups">Open v1 #groups</a>`
      );
      return;
    }
    const rows = rsScope === 'groups'
      ? (Array.isArray(grp.data?.rrgGroups) ? grp.data.rrgGroups : [])
      : (Array.isArray(grp.data?.rrgSectors) ? grp.data.rrgSectors : []);
    const buckets = rsScope === 'groups'
      ? (Array.isArray(grp.data?.groups) ? grp.data.groups : [])
      : (Array.isArray(grp.data?.sectors) ? grp.data.sectors : []);
    const rankByName = new Map(buckets.map(x => [x.name || x.sector, x]));
    body.innerHTML = `
      ${sourceStrip([
        { label: 'Source', value: 'CI · ./eod/groups.json' },
        { label: 'As of', value: grp.data.latest || '—' },
        { label: 'Groups / sectors', value: fmtInt(buckets.length) },
        { label: 'RRG series', value: fmtInt(rows.length) },
      ])}
      <div class="subtabs" role="tablist" aria-label="RRG scope">
        <button type="button" class="subtab-btn ${rsScope==='sectors'?'active':''}" data-rs-scope="sectors">Sectors</button>
        <button type="button" class="subtab-btn ${rsScope==='groups'?'active':''}" data-rs-scope="groups">Industry groups</button>
      </div>
      <div class="card">
        <div class="card-head"><h2 class="card-title">${rsScope==='groups'?'Industry group':'Sector'} rotation</h2><span class="card-meta">RRG coordinates: RS-Ratio (X) and RS-Momentum (Y)</span></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Name</th><th class="num">Rank</th><th class="num">Avg RS</th><th>RRG quadrant</th><th class="num">RS-Ratio X</th><th class="num">RS-Momentum Y</th><th class="num">Members</th></tr></thead>
          <tbody>${rows.map(r => {
            const name=r.name||r.sector||'—', bucket=rankByName.get(name)||{};
            const quadrant=String(r.quadrant||'Insufficient history');
            const tone=/Leading/i.test(quadrant)?'up':/Lagging/i.test(quadrant)?'down':'caution';
            return `<tr><td><strong>${esc(name)}</strong></td><td class="num">${hasNum(bucket.rank)?fmtInt(bucket.rank):'—'}</td><td class="num">${hasNum(r.avgRs)?fmtNum(r.avgRs,1):'—'}</td><td>${statusBadge(tone,quadrant,'•')}</td><td class="num">${hasNum(r.current?.x)?fmtNum(r.current.x,2):'—'}</td><td class="num">${hasNum(r.current?.y)?fmtNum(r.current.y,2):'—'}</td><td class="num">${fmtInt(r.numStocks||bucket.numStocks||0)}</td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>
    `;
    body.querySelectorAll('[data-rs-scope]').forEach(btn=>btn.addEventListener('click',()=>{rsScope=btn.dataset.rsScope;paintBody(host);}));

  }

  window.T1Views = window.T1Views || {};
  window.T1Views.groups = { render };
})();
