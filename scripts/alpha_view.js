/* Suite 8: Integrated Project ALPHA Research Lab View (#alpha) inside unified T1 site */
(() => {
  'use strict';
  const BC = window.BC;
  let cachedReport = null;
  let loadError = '';
  let loading = false;

  async function ensureReport(host) {
    if (cachedReport || loading) return;
    loading = true;
    try {
      const r = await fetch('./alpha/reports/discovery_summary.json', { cache: 'no-store' });
      if (!r.ok) throw Error('HTTP ' + r.status);
      cachedReport = await r.json();
      loadError = '';
    } catch (e) {
      loadError = e.message || 'Unavailable';
    } finally {
      loading = false;
      if (window.BCHub?.current() === 'alpha') render(host);
    }
  }

  function render(host) {
    if (!cachedReport && !loadError) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA · 2013–2023 Empirical Lab</div><h1>Quantitative Research Lab</h1></div></div>
        <div class="bc-empty">Loading verified aggregate report…</div>
      </div>`;
      ensureReport(host);
      return;
    }

    const headerActions = `
      <div class="bc-head-actions">
        <button class="bc-btn" id="bcOpenEdgeLab">Open Edge Lab (Loaded Prices)</button>
        <a class="bc-btn primary" href="./alpha-lab.html" style="text-decoration:none">Full Report Page ↗</a>
      </div>`;

    if (loadError || !cachedReport) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head"><div><div class="bc-eyebrow">Project ALPHA</div><h1>Quantitative Research Lab</h1></div>${headerActions}</div>
        <div class="bc-note warn">Aggregate report (<code>./alpha/reports/discovery_summary.json</code>) could not be loaded (${BC.esc(loadError)}). You can still open the browser Edge Lab on loaded prices.</div>
      </div>`;
      host.querySelector('#bcOpenEdgeLab')?.addEventListener('click', () => document.getElementById('labBtn')?.click());
      return;
    }

    const d = cachedReport;
    const rb = d.random_baseline_val_30_runs || {};
    const fb = d.false_breakout_model || {};
    const pillCls = s => s === 'PROMISING' ? 'pos' : s === 'REJECTED' ? 'neg' : s === 'WEAK_OR_NOISE' ? 'warn' : '';

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Project ALPHA · Holdout 2024+ Sealed · Rev ${BC.esc(String(d.source_revision || '').slice(0, 10))}</div>
          <h1>Quantitative Research Lab</h1>
          <p class="bc-sub">Aggregate-only evidence from the 2013–2023 NSE liquid-500 cash-equity archive (official delivery-% included, statutory Indian delivery costs, circuit locks, BH-FDR, and Deflated Sharpe Ratio). Zero raw prices or personal records published.</p>
        </div>
        ${headerActions}
      </div>

      <div class="bc-note info"><strong>HOLDOUT SEALED:</strong> ${BC.esc(d.holdout_status)}. Run the browser <strong>Edge Lab</strong> button above to test false-breakout models, entry/stop/exit grids, and sector × setup matrices on your locally loaded prices.</div>

      <div class="bc-kpis">
        <div class="bc-kpi"><small>Strategies Tested</small><strong>${d.strategy_battery.length}</strong><span>BH-FDR &amp; DSR penalized</span></div>
        <div class="bc-kpi"><small>Random Baseline (2020–23)</small><strong>${BC.fmt(rb.median_cagr_pct, 1)}%</strong><span>p95 ${BC.fmt(rb.p95_cagr_pct, 1)}% · Sh ${BC.fmt(rb.median_sharpe, 2)}</span></div>
        <div class="bc-kpi"><small>Winner Obs. (2013–23)</small><strong>${d.winner_reverse_engineering.observations.toLocaleString('en-IN')}</strong><span>${d.winner_reverse_engineering.winners_60d_30pct.toLocaleString('en-IN')} hit +30% in 60d</span></div>
        <div class="bc-kpi"><small>False-Breakout AUC</small><strong>${fb.ok ? BC.fmt(fb.test_auc, 3) : '—'}</strong><span>vs ext ${fb.ok ? BC.fmt(fb.ext_only_baseline_auc, 3) : '—'} · ${fb.beats_baseline ? 'BEATS' : 'UNCALIBRATED'}</span></div>
        <div class="bc-kpi"><small>Delivery-% Data</small><strong class="bc-pos">${d.delivery_data_included ? 'ACTIVE' : 'OFF'}</strong><span>17 yrs official NSE delivery</span></div>
      </div>

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Causal Market-Breadth Regime Gating (100% Strong / 50% Mixed / 0% Weak)</h2><span class="bc-panel-meta">Improves Sharpe in both 2013–19 &amp; 2020–23</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Strategy</th><th class="num">2013–19 Ungated</th><th class="num">2013–19 Gated</th><th class="num">2020–23 Ungated</th><th class="num">2020–23 Gated</th><th class="num">Val Util%</th></tr></thead>
          <tbody>${(d.regime_gating_val || []).map(r => `<tr>
            <td><strong>${BC.esc(r.strategy)}</strong></td>
            <td class="num">${r.ungated_disc ? `${BC.fmt(r.ungated_disc.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.ungated_disc.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.ungated_disc.sharpe, 2)})` : '—'}</td>
            <td class="num">${r.regime_gated_disc ? `<span class="bc-pos">${BC.fmt(r.regime_gated_disc.cagr_pct, 1)}%</span> / <span class="bc-neg">${BC.fmt(r.regime_gated_disc.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.regime_gated_disc.sharpe, 2)})` : '—'}</td>
            <td class="num">${BC.fmt(r.ungated_val.cagr_pct, 1)}% / <span class="bc-neg">${BC.fmt(r.ungated_val.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.ungated_val.sharpe, 2)})</td>
            <td class="num"><span class="bc-pos">${BC.fmt(r.regime_gated_val.cagr_pct, 1)}%</span> / <span class="bc-neg">${BC.fmt(r.regime_gated_val.max_dd_pct, 1)}%</span> (Sh ${BC.fmt(r.regime_gated_val.sharpe, 2)})</td>
            <td class="num">${BC.fmt(r.regime_gated_val.avg_utilization_pct, 1)}%</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Head-to-Head Cash-Ledger Strategy Battery</h2><span class="bc-panel-meta">1× normal &amp; 2× stress Indian delivery costs</span></div>
        <div class="bc-table-wrap"><table class="bc-table">
          <thead><tr><th>Strategy</th><th>Status</th><th class="num">Disc CAGR</th><th class="num">Disc DD</th><th class="num">Disc Sh</th><th class="num">Val 1×</th><th class="num">Val DD</th><th class="num">Val Sh</th><th class="num">Val 2×</th><th class="num">Win%</th><th class="num">Top5%</th><th class="num">BH q</th><th class="num">DSR</th></tr></thead>
          <tbody>${d.strategy_battery.map(s => `<tr>
            <td><strong>${BC.esc(s.id)}</strong></td>
            <td><span class="bc-pill ${pillCls(s.status)}">${BC.esc(s.status)}</span></td>
            <td class="num ${BC.clsSign(s.discovery_2013_2019.cagr_pct)}">${BC.fmt(s.discovery_2013_2019.cagr_pct, 1)}%</td>
            <td class="num bc-neg">${BC.fmt(s.discovery_2013_2019.max_dd_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.discovery_2013_2019.sharpe, 2)}</td>
            <td class="num ${BC.clsSign(s.validation_2020_2023_1x.cagr_pct)}">${BC.fmt(s.validation_2020_2023_1x.cagr_pct, 1)}%</td>
            <td class="num bc-neg">${BC.fmt(s.validation_2020_2023_1x.max_dd_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.sharpe, 2)}</td>
            <td class="num ${BC.clsSign(s.validation_2020_2023_2x.cagr_pct)}">${BC.fmt(s.validation_2020_2023_2x.cagr_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.win_rate_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.validation_2020_2023_1x.top5_gross_win_share_pct, 1)}%</td>
            <td class="num">${BC.fmt(s.val_bh_q, 3)}</td>
            <td class="num">${BC.fmt(s.val_dsr, 2)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>

      <div class="bc-grid-2">
        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Winner Reverse-Engineering (+30% / 60d vs &lt;15%)</h2><span class="bc-panel-meta">Sorted by discovery Cohen's d</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Feature</th><th class="num">Win μ</th><th class="num">Non μ</th><th class="num">Disc d</th><th class="num">Val d</th><th>Same?</th><th class="num">BH q</th></tr></thead>
            <tbody>${d.winner_reverse_engineering.pre_move_features.map(w => `<tr>
              <td><strong>${BC.esc(w.feature)}</strong></td>
              <td class="num">${BC.fmt(w.disc_winner_mean, 3)}</td>
              <td class="num">${BC.fmt(w.disc_loser_mean, 3)}</td>
              <td class="num ${BC.clsSign(w.disc_cohens_d)}">${BC.fmt(w.disc_cohens_d, 3)}</td>
              <td class="num ${BC.clsSign(w.val_cohens_d)}">${BC.fmt(w.val_cohens_d, 3)}</td>
              <td>${w.same_sign ? '<span class="bc-pos">YES</span>' : '<span class="bc-neg">NO</span>'}</td>
              <td class="num">${BC.fmt(w.bh_q_disc, 4)}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>

        <section class="bc-panel">
          <div class="bc-panel-head"><h2>Exit &amp; Stop Ablation (2020–23)</h2><span class="bc-panel-meta">Fixed 2R cap vs trend exits</span></div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr><th>Strategy</th><th>Variant</th><th class="num">CAGR</th><th class="num">DD</th><th class="num">Sh</th><th class="num">Calmar</th><th class="num">Top5%</th></tr></thead>
            <tbody>${(d.exit_stop_ablation_val || []).map(a => `<tr>
              <td><strong>${BC.esc(a.strategy)}</strong></td>
              <td class="muted">${BC.esc(a.variant)}</td>
              <td class="num ${BC.clsSign(a.cagr_pct)}">${BC.fmt(a.cagr_pct, 1)}%</td>
              <td class="num bc-neg">${BC.fmt(a.max_dd_pct, 1)}%</td>
              <td class="num">${BC.fmt(a.sharpe, 2)}</td>
              <td class="num">${BC.fmt(a.calmar, 2)}</td>
              <td class="num">${BC.fmt(a.top5_share_pct, 1)}%</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>
    </div>`;

    host.querySelector('#bcOpenEdgeLab')?.addEventListener('click', () => document.getElementById('labBtn')?.click());
  }

  BC.register('alpha', { render, title: 'ALPHA Lab' });
})();
