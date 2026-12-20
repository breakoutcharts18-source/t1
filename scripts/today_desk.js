/* Suite 0: Default Landing Daily Stock Selection Dashboard (#today) */
(() => {
  'use strict';
  const BC = window.BC;
  let picksData = null;
  let healthData = null;
  let loadErr = '';
  let loading = false;

  async function loadAll(host) {
    if (loading) return;
    loading = true;
    try {
      const [pRes, hRes] = await Promise.allSettled([
        fetch('./data/daily_picks.json', { cache: 'no-store' }),
        fetch('./alpha/reports/data_health.json', { cache: 'no-store' }),
      ]);
      if (pRes.status === 'fulfilled' && pRes.value.ok) {
        picksData = await pRes.value.json();
        loadErr = '';
      } else {
        loadErr = pRes.status === 'fulfilled' ? ('HTTP ' + pRes.value.status) : (pRes.reason?.message || 'Unavailable');
      }
      if (hRes.status === 'fulfilled' && hRes.value.ok) {
        healthData = await hRes.value.json();
      }
    } finally {
      loading = false;
      if (window.BCHub?.current() === 'today') render(host);
    }
  }

  function renderAnalogueLine(ev, base20) {
    if (!ev || !ev.n) return '<div class="td-meta">Historical analogue: insufficient sample (&lt;25 clean pre-2024 obs).</div>';
    return `<div class="td-dna">
      <strong>Pre-2024 DNA</strong> (<code>${BC.esc(ev.bucket)}</code>, n=${ev.n}, ${BC.esc(ev.match_level)}):
      +20% / 60d <strong>${BC.fmt(ev.hit_20_60d, 1)}%</strong>${base20 != null ? ` (base ${BC.fmt(base20, 1)}%)` : ''}
      · +50% / 120d <strong>${BC.fmt(ev.hit_50_120d, 1)}%</strong>
      · Med 60d <strong class="${BC.clsSign(ev.med_ret_60d)}">${BC.fmtSigned(ev.med_ret_60d, 1, '%')}</strong>
      · Med MAE <strong class="bc-neg">${BC.fmt(ev.med_mae_60d, 1)}%</strong>
      ${ev.fail_5d_pct != null ? `· 5D fail <strong>${BC.fmt(ev.fail_5d_pct, 1)}%</strong>` : ''}
    </div>`;
  }

  function renderTechCard(p, badgeLabel) {
    const setupText = (p.primary_setup || '').replace(/_/g, ' ');
    return `<article class="td-card">
      <div class="td-card-head">
        <div>
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="bc-pill pos" style="margin-left:6px">${BC.esc(p.lifecycle || badgeLabel)}</span>
          <span class="bc-pill info" style="margin-left:4px">${BC.esc(setupText)}</span>
        </div>
        <div class="td-price">
          <strong>₹${BC.fmt(p.close, 2)}</strong>
          <span class="${BC.clsSign(p.chg1d)}">${BC.fmtSigned(p.chg1d, 2, '%')}</span>
        </div>
      </div>
      <div class="td-stats">
        <span>RS <strong>${BC.fmt(p.rs_pct, 0)}</strong></span>
        <span>10D Rng <strong>${BC.fmt(p.rng10_pct, 1)}%</strong></span>
        <span>Turn20 <strong>₹${BC.fmt(p.aturn20_cr, 1)} cr</strong></span>
        ${p.deliv20_pct != null ? `<span>Deliv20 <strong>${BC.fmt(p.deliv20_pct, 1)}%</strong> (${BC.fmtSigned(p.deliv_delta_pp, 1, ' pp')})</span>` : ''}
        <span>Pivot <strong>₹${BC.fmt(p.pivot, 2)}</strong></span>
        <span>Stop ref <strong>₹${BC.fmt(p.stop_ref, 2)}</strong> (-${BC.fmt(p.risk_pct, 1)}%)</span>
      </div>
      <p class="td-text"><strong>Why:</strong> ${BC.esc(p.why)} <strong>Why now:</strong> ${BC.esc(p.why_now)}</p>
      <p class="td-meta"><strong>What changed:</strong> ${BC.esc(p.what_changed)}</p>
      ${renderAnalogueLine(p.historical_evidence, p.base_rate_60d_20pct)}
      <p class="td-risk"><strong>Risks:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
      <p class="td-meta"><strong>Invalidation:</strong> ${BC.esc(p.invalidation)}</p>
    </article>`;
  }

  function renderFundCard(p) {
    const cats = (p.catalysts || []).map(c => {
      const label = `${c.date}: ${c.summary}`;
      return c.url
        ? `<a href="${BC.esc(c.url)}" target="_blank" rel="noopener noreferrer" class="td-link">${BC.esc(label)} ↗</a>`
        : `<span>${BC.esc(label)}</span>`;
    }).join('');
    return `<article class="td-card">
      <div class="td-card-head">
        <div>
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="muted" style="font-size:12px;margin-left:6px">${BC.esc(p.name || '')}</span>
          ${p.turnaround ? '<span class="bc-pill warn" style="margin-left:6px">Turnaround</span>' : ''}
        </div>
        <div class="td-price">
          <strong>${p.close != null ? '₹' + BC.fmt(p.close, 2) : '₹' + BC.fmt(p.mcap_cr, 0) + ' cr'}</strong>
          <span>${p.close != null ? 'MCap ₹' + BC.fmt(p.mcap_cr, 0) + ' cr' : BC.esc(p.cap_tier || '')}</span>
        </div>
      </div>
      <div class="td-stats">
        <span>Qtr <strong>${BC.esc(p.quarter_end)}</strong></span>
        <span>Sales YoY <strong class="${BC.clsSign(p.sales_yoy_pct)}">${BC.fmtSigned(p.sales_yoy_pct, 1, '%')}</strong></span>
        <span>PAT YoY <strong class="${BC.clsSign(p.pat_yoy_pct)}">${p.turnaround ? 'Swing +' : BC.fmtSigned(p.pat_yoy_pct, 1, '%')}</strong></span>
        ${p.roce_pct != null ? `<span>ROCE <strong>${BC.fmt(p.roce_pct, 1)}%</strong></span>` : ''}
        ${p.roe_pct != null ? `<span>ROE <strong>${BC.fmt(p.roe_pct, 1)}%</strong></span>` : ''}
        ${p.pe != null ? `<span>P/E <strong>${BC.fmt(p.pe, 1)}×</strong></span>` : ''}
        ${p.de != null ? `<span>D/E <strong>${BC.fmt(p.de, 2)}×</strong></span>` : ''}
        ${p.inst_qoq_pp != null ? `<span>FII+DII Δ <strong>${BC.fmtSigned(p.inst_qoq_pp, 2, ' pp')}</strong></span>` : ''}
      </div>
      <p class="td-text"><strong>Why:</strong> ${BC.esc(p.why)} <strong>What changed:</strong> ${BC.esc(p.what_changed)}</p>
      ${cats ? `<div class="td-cats"><strong>Catalysts (filings):</strong> ${cats}</div>` : ''}
      <p class="td-risk"><strong>Risks:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
      <p class="td-meta"><strong>Invalidation:</strong> ${BC.esc(p.invalidation)} · <em>Snapshot: ${BC.esc(p.mc_date || '')}</em></p>
    </article>`;
  }

  function renderConfCard(p) {
    return `<article class="td-card td-conf">
      <div class="td-card-head">
        <div>
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="bc-pill pos" style="margin-left:6px">Confluence</span>
          <span class="bc-pill info" style="margin-left:4px">${BC.esc((p.primary_setup || '').replace(/_/g, ' '))}</span>
        </div>
        <div class="td-price">
          <strong>₹${BC.fmt(p.close, 2)}</strong>
          <span class="${BC.clsSign(p.chg1d)}">${BC.fmtSigned(p.chg1d, 2, '%')}</span>
        </div>
      </div>
      <div class="td-stats">
        <span>RS <strong>${BC.fmt(p.rs_pct, 0)}</strong></span>
        <span>Sales YoY <strong class="bc-pos">${BC.fmtSigned(p.sales_yoy_pct, 1, '%')}</strong></span>
        <span>PAT YoY <strong class="bc-pos">${p.pat_yoy_pct != null ? BC.fmtSigned(p.pat_yoy_pct, 1, '%') : 'Turnaround'}</strong></span>
        <span>Stop ref <strong>₹${BC.fmt(p.stop_ref, 2)}</strong> (-${BC.fmt(p.risk_pct, 1)}%)</span>
      </div>
      <p class="td-text"><strong>Why:</strong> ${BC.esc(p.why)} <strong>Why now:</strong> ${BC.esc(p.why_now)}</p>
      ${renderAnalogueLine(p.historical_evidence, null)}
      <p class="td-risk"><strong>Risks:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
      <p class="td-meta"><strong>Invalidation:</strong> ${BC.esc(p.invalidation)}</p>
    </article>`;
  }

  function render(host) {
    if (!picksData && !loadErr) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA · Daily Decision System</div><h1>Today's Stock Selection Dashboard</h1></div></div>
        <div class="bc-empty">Loading automated EOD stock selections and data health…</div>
      </div>`;
      loadAll(host);
      return;
    }

    const actions = `<div class="bc-head-actions">
      <button type="button" class="bc-btn" id="tdRefreshBtn">Refresh Snapshot</button>
      <button type="button" class="bc-btn" id="tdOpenScreener">Open Chart Screener</button>
      <button type="button" class="bc-btn primary" id="tdOpenAlpha">ALPHA Lab</button>
    </div>`;

    if (!picksData) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA</div><h1>Today's Stock Selection Dashboard</h1></div>${actions}</div>
        <div class="bc-note warn"><strong>Automated daily picks unavailable (${BC.esc(loadErr)}).</strong> Zero synthetic placeholder picks are shown. The scheduled GitHub Actions workflow generates <code>data/daily_picks.json</code> after market hours. You can still browse the Screener terminal, ALPHA Lab, and Research Hub.</div>
      </div>`;
      bindNav(host);
      return;
    }

    const d = picksData;
    const reg = d.market_regime || {};
    const regCls = reg.label === 'Strong' || reg.label === 'EarlyRecovery' ? 'pos' : reg.label === 'Weak' ? 'neg' : 'warn';
    const tech = d.technical_alpha || { picks: [] };
    const fund = d.fundamental_alpha || { picks: [] };
    const conf = d.high_confluence || { picks: [] };
    const emerging = d.emerging_before_breakout || [];
    const failed = d.recently_invalidated || [];
    const sec = d.sectors || { improving: [], weakening: [] };
    const hist = d.selection_history || { horizons: {}, recent: [] };
    const dh = d.data_health || {};
    const isStale = d.data_status !== 'FRESH';

    const histRows = Object.entries(hist.horizons || {}).map(([hk, v]) => `<tr>
      <td><strong>${BC.esc(hk)}</strong></td>
      <td class="num">${v.n}</td>
      <td class="num ${BC.clsSign(v.median_ret_pct)}">${BC.fmtSigned(v.median_ret_pct, 2, '%')}</td>
      <td class="num">${BC.fmt(v.hit_pos_pct, 1)}%</td>
    </tr>`).join('');

    host.innerHTML = `<div class="bc-page td-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Project ALPHA · Automated EOD Selection · ${BC.esc(d.session_date || 'No live session')} · ${BC.esc(d.model_version || '')}</div>
          <h1>Today's Stock Selection Dashboard</h1>
          <p class="bc-sub">Evidence-driven Indian NSE cash-equity shortlists generated automatically server-side after market hours. Click any symbol to inspect its full chart, Smart Money Structure, filings, and trade plan.</p>
        </div>
        ${actions}
      </div>

      ${isStale ? `<div class="bc-note warn"><strong>DATA STATUS — ${BC.esc(d.data_status)}:</strong> ${BC.esc(d.stale_warning || 'Latest session is stale or unavailable.')}</div>` : ''}

      <!-- 1. Current Market Environment -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>1. Current Market Environment</h2>
          <span class="bc-pill ${regCls}">${BC.esc(reg.label || 'Unknown')}</span>
        </div>
        <div class="bc-kpis">
          <div class="bc-kpi"><small>Above 20 DMA</small><strong>${BC.fmt(reg.pct_abv20, 1)}%</strong><span>5D thrust ${BC.fmtSigned(reg.chg_abv20_5d_pp, 1, ' pp')}</span></div>
          <div class="bc-kpi"><small>Above 50 DMA</small><strong>${BC.fmt(reg.pct_abv50, 1)}%</strong><span>Swing trend health</span></div>
          <div class="bc-kpi"><small>Above 200 DMA</small><strong>${BC.fmt(reg.pct_abv200, 1)}%</strong><span>Primary regime</span></div>
          <div class="bc-kpi"><small>Near 52W High / ≥30% Off</small><strong>${BC.fmt(reg.pct_near_52wh, 1)}% / ${BC.fmt(reg.pct_dd30, 1)}%</strong><span>Liquid-500 breadth</span></div>
          <div class="bc-kpi"><small>Median 21D / 5D</small><strong class="${BC.clsSign(reg.med_ret21_pct)}">${BC.fmtSigned(reg.med_ret21_pct, 1, '%')}</strong><span>5D ${BC.fmtSigned(reg.med_ret5_pct, 1, '%')}</span></div>
        </div>
        <p class="td-meta" style="margin-top:10px"><strong>Exposure guidance:</strong> ${BC.esc(reg.guidance || '—')}</p>
      </section>

      <!-- 2. Today's Best Technical Opportunities -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>2. Today's Best Technical Opportunities (0–5)</h2>
          <span class="bc-pill ${tech.picks.length ? 'pos' : 'warn'}">${BC.esc(tech.status || 'EMPTY')}</span>
        </div>
        <p class="td-meta" style="margin-bottom:10px">${BC.esc(tech.message || '')}</p>
        ${tech.picks.length
          ? `<div class="td-grid">${tech.picks.map(p => renderTechCard(p, 'Technical')).join('')}</div>`
          : `<div class="bc-empty"><strong>NO HIGH-CONVICTION OPPORTUNITIES TODAY.</strong> ${BC.esc(tech.message || 'Capital preservation takes priority over forced trades.')}</div>`}
      </section>

      <!-- 3. Today's Best Fundamental Opportunities -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>3. Today's Best Fundamental Opportunities (0–5)</h2>
          <span class="bc-panel-meta">Snapshot ${BC.esc(fund.mc_date || '—')} · ${fund.eligible_count || 0} qualified</span>
        </div>
        <p class="td-meta" style="margin-bottom:10px">${BC.esc(fund.note || 'Contemporary business transformations — strictly excluded from pre-2024 historical backtests.')}</p>
        ${fund.picks.length
          ? `<div class="td-grid">${fund.picks.map(renderFundCard).join('')}</div>`
          : `<div class="bc-empty">No qualifying fundamental transformations found in current snapshot.</div>`}
      </section>

      <!-- 4. High-Confluence Opportunities -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>4. High-Confluence Opportunities (Technical + Fundamental)</h2>
          <span class="bc-pill ${conf.picks.length ? 'pos' : 'info'}">${conf.picks.length} pick(s)</span>
        </div>
        <p class="td-meta" style="margin-bottom:10px">${BC.esc(conf.message || '')}</p>
        ${conf.picks.length
          ? `<div class="td-grid">${conf.picks.map(renderConfCard).join('')}</div>`
          : `<div class="bc-empty">Zero stocks cleared both Technical and Fundamental Alpha gates simultaneously on this session.</div>`}
      </section>

      <!-- 5 & 6: Emerging Before Breakout + Recently Invalidated -->
      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>5. Emerging Before Breakout</h2><span class="bc-panel-meta">${emerging.length} forming</span></div>
          ${emerging.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th>Stage</th><th class="num">Close ₹</th><th class="num">RS</th><th class="num">10D Rng</th><th class="num">Off 52W</th></tr></thead>
            <tbody>${emerging.map(p => `<tr>
              <td><button type="button" class="bc-link-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
              <td><span class="bc-pill info">${BC.esc(p.lifecycle)}</span></td>
              <td class="num">${BC.fmt(p.close, 2)}</td>
              <td class="num"><strong>${BC.fmt(p.rs_pct, 0)}</strong></td>
              <td class="num">${BC.fmt(p.rng10_pct, 1)}%</td>
              <td class="num">${BC.fmtSigned(p.off_hi252_pct, 1, '%')}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : `<div class="bc-empty">No emerging pre-breakout bases flagged today.</div>`}
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>6. Recently Removed / Failed Breakouts</h2><span class="bc-panel-meta">Strictly excluded from picks</span></div>
          ${failed.length ? `<div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Symbol</th><th class="num">Close ₹</th><th class="num">Pivot ₹</th><th class="num">Off Piv</th><th class="num">RS</th></tr></thead>
            <tbody>${failed.map(p => `<tr>
              <td><button type="button" class="bc-link-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
              <td class="num">${BC.fmt(p.close, 2)}</td>
              <td class="num">${BC.fmt(p.pivot, 2)}</td>
              <td class="num bc-neg">${BC.fmtSigned(p.off_pivot_pct, 1, '%')}</td>
              <td class="num">${BC.fmt(p.rs_pct, 0)}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : `<div class="bc-empty">Zero recent failed breakouts detected on latest session.</div>`}
        </section>
      </div>

      <!-- 7. Leading & Improving Sectors -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>7. Leading &amp; Improving Sectors</h2>
          <button type="button" class="bc-btn sm" id="tdOpenSectors">Price Rotation RRG →</button>
        </div>
        <p class="td-meta" style="margin-bottom:8px">${BC.esc(sec.note || '')}</p>
        <div class="bc-grid-2">
          <div>
            <div class="td-subhead bc-pos">Improving Industries</div>
            ${(sec.improving || []).length ? `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Industry</th><th class="num">Cos</th><th class="num">Med Sales</th><th class="num">Med PAT</th><th class="num">Med P/E</th></tr></thead>
              <tbody>${sec.improving.map(s => `<tr>
                <td><strong>${BC.esc(s.name)}</strong></td>
                <td class="num">${s.companies}</td>
                <td class="num bc-pos">${BC.fmtSigned(s.medianSalesGrowth, 1, '%')}</td>
                <td class="num ${BC.clsSign(s.medianProfitGrowth)}">${BC.fmtSigned(s.medianProfitGrowth, 1, '%')}</td>
                <td class="num">${BC.fmt(s.medianPe, 1)}×</td>
              </tr>`).join('')}</tbody>
            </table></div>` : '<div class="bc-empty">None available.</div>'}
          </div>
          <div>
            <div class="td-subhead bc-neg">Weakening Industries</div>
            ${(sec.weakening || []).length ? `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Industry</th><th class="num">Cos</th><th class="num">Med Sales</th><th class="num">Med PAT</th><th class="num">Med P/E</th></tr></thead>
              <tbody>${sec.weakening.map(s => `<tr>
                <td><strong>${BC.esc(s.name)}</strong></td>
                <td class="num">${s.companies}</td>
                <td class="num bc-neg">${BC.fmtSigned(s.medianSalesGrowth, 1, '%')}</td>
                <td class="num ${BC.clsSign(s.medianProfitGrowth)}">${BC.fmtSigned(s.medianProfitGrowth, 1, '%')}</td>
                <td class="num">${BC.fmt(s.medianPe, 1)}×</td>
              </tr>`).join('')}</tbody>
            </table></div>` : '<div class="bc-empty">None flagged.</div>'}
          </div>
        </div>
      </section>

      <!-- 8. Historical Performance of Previous Selections -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>8. Historical Performance of Previous Selections (Immutable Ledger)</h2>
          <span class="bc-panel-meta">${hist.total_recorded || 0} recorded · ${hist.dates_tracked || 0} session(s)</span>
        </div>
        <p class="td-meta" style="margin-bottom:8px">${BC.esc(hist.policy || '')}</p>
        ${histRows ? `<div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Horizon</th><th class="num">Resolved N</th><th class="num">Median Return</th><th class="num">Hit &gt;0%</th></tr></thead>
          <tbody>${histRows}</tbody>
        </table></div>` : `<div class="bc-empty">Forward ledger initialized (${hist.total_recorded || 0} recorded). Horizon outcomes populate automatically once 5–252 subsequent trading sessions complete.</div>`}
      </section>

      <!-- 9. Data Freshness & System Health -->
      <section class="bc-panel">
        <div class="bc-panel-head">
          <h2>9. Data Freshness &amp; System Health</h2>
          <span class="bc-pill ${dh.ok && !isStale && (!healthData || healthData.all_gates_passed) ? 'pos' : 'warn'}">${dh.ok && !isStale ? 'VERIFIED' : BC.esc(d.data_status)}</span>
        </div>
        <div class="bc-kpis">
          <div class="bc-kpi"><small>Daily EOD Source</small><strong style="font-size:15px">${BC.esc(dh.latest_session || '—')}</strong><span>${dh.eq_symbols || 0} EQ symbols · age ${dh.age_days ?? '—'}d · ${dh.delivery_available ? 'Delivery-% ON' : 'Delivery-% OFF'}</span></div>
          <div class="bc-kpi"><small>Fundamentals Snapshot</small><strong style="font-size:15px">${BC.esc(dh.mc_date || '—')}</strong><span>MCapital export (contemporary only)</span></div>
          <div class="bc-kpi"><small>Pre-2024 Analogue Index</small><strong style="font-size:15px">${dh.analogues_loaded ? (dh.analogues_obs || 0).toLocaleString('en-IN') : 'OFF'}</strong><span>Holdout ${BC.esc(dh.analogues_holdout_sealed || '2024-01-01')} sealed</span></div>
          <div class="bc-kpi"><small>Research Archive Gates</small><strong class="${healthData?.all_gates_passed ? 'bc-pos' : ''}" style="font-size:15px">${healthData ? (healthData.all_gates_passed ? 'ALL PASSED' : 'ATTENTION') : 'PENDING'}</strong><span>${healthData ? `Last ${BC.esc(healthData.coverage?.last_verified_session)} · Deliv ${BC.fmt(healthData.delivery?.eq_join_coverage_pct, 1)}%` : 'See ALPHA Lab'}</span></div>
        </div>
        <p class="td-meta" style="margin-top:8px">Provider: ${BC.esc(dh.provider || '—')} · Skipped bad rows: ${dh.bad_rows_skipped || 0} · Corp-action resets: ${dh.action_resets || 0}. Zero raw private datasets published. No automated brokerage execution.</p>
      </section>
    </div>`;

    bindNav(host);
  }

  function bindNav(host) {
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { if (b.dataset.open) BC.openStock(b.dataset.open); });
    host.querySelector('#tdRefreshBtn')?.addEventListener('click', () => { picksData = null; healthData = null; loadErr = ''; loadAll(host); });
    host.querySelector('#tdOpenScreener')?.addEventListener('click', () => window.BCHub?.close(true));
    host.querySelector('#tdOpenAlpha')?.addEventListener('click', () => window.BCHub?.open('alpha'));
    host.querySelector('#tdOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
  }

  BC.register('today', { render, title: 'Today' });
})();
