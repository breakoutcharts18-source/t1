/* Shared between the separately loaded Companies and Radar views. */
(() => {
  'use strict';
  const { BC, SwingEvidence: E } = window;
  const { esc, finite } = BC;
  const signed = (v, unit = '%') => BC.fmtSigned(v, 1, unit);
  const date = d => E.validDay(d) ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
  const period = d => date(d).replace(/^\d+ /, '');
  const growthRule = 'Latest sales growth ≥ 10%, EPS ≥ 15% and profit after tax (PAT) up. All three must have grown in the preceding quarter too. Each comparison is year over year.';
  const calendarText = r => r.resultsDate ? 'Results event · ' + date(r.resultsDate)
    : r.eventsFresh ? 'No results flagged in 7 days' : 'Results calendar unverified';
  const filingUrl = url => typeof url === 'string' && /^https:\/\/(?:nsearchives\.|www\.)?nseindia\.(?:com|in)\//i.test(url) ? url : '';
  const annualUrl = url => typeof url === 'string' &&
    /^https:\/\/github\.com\/PhdSatyam\/Phddata\/blob\/[0-9a-f]{40}\/data\/f\//i.test(url) ? url : '';

  function growthCard(e) {
    const link = filingUrl(e.url)
      ? `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">NSE filing ↗</a>` : 'NSE XBRL';
    const rows = [
      ['Sales', 'sales', e.salesDelta], ['EPS', 'eps', e.epsDelta], ['PAT', 'pat', e.patDelta],
    ];
    return `<section class="se-growth" aria-label="Quarterly earnings trend">
      <div class="se-line"><b>Earnings trend</b><span class="bc-pill ${e.supported ? 'pos' : 'warn'}" title="${esc(growthRule)}">${esc(e.label)}</span></div>
      ${e.latest ? `<div class="se-growth-grid">
        <small>YoY</small><small>${period(e.previous.end)}</small><small>${period(e.latest.end)}</small><small>Change</small>
        ${rows.map(([label, key, change]) => `<span>${label}</span><span>${signed(e.previous[key])}</span>
          <b>${signed(e.latest[key])}</b><span class="${BC.clsSign(change)}">${signed(change, ' pp')}</span>`).join('')}
      </div>
      <div class="se-line se-quiet"><span>Operating margin vs last year</span><b class="${BC.clsSign(e.latest.margin)}">${signed(e.latest.margin, ' pp')}</b></div>
      <div class="se-line se-quiet"><span>${esc(e.basis)} · Filed ${date(e.filed)}</span>${link}</div>` : ''}
      ${e.reason ? `<div class="se-quiet">${esc(e.reason)}</div>` : ''}
    </section>`;
  }

  function company(mc, symbol) {
    if (!mc?.xbrlQ) return '';
    const e = E.earnings(mc, symbol, E.istDay());
    const calendar = E.eventWindow(BC.getLiveEvents());
    const event = calendar.results.get(symbol);
    return `<div class="se-company">${growthCard(e)}
      <div class="se-context"><b>What changed</b>
        <p>${e.accelerating ? 'Sales and EPS growth both picked up.' : e.supported
          ? 'Growth continued across both quarters. Sales and EPS did not both accelerate.' : esc(e.reason)}
          ${finite(e.latest?.margin) ? ' Operating margin ' + (e.latest.margin < 0 ? 'fell' : e.latest.margin > 0 ? 'rose' : 'was flat') + ' year over year.' : ''}</p>
        <p>${growthRule} Changes are in percentage points (pp). A missing or nonpositive base leaves growth blank.</p>
        <strong class="${event || !calendar.fresh ? 'bc-warn-txt' : ''}">${calendarText({ resultsDate: event, eventsFresh: calendar.fresh })} · Verify exchange notices</strong>
      </div></div>`;
  }

  window.SwingGrowth = { company, growthCard, growthRule, date, period, calendarText, filingUrl, annualUrl };
})();
