/* Breakout Charts T1 — 12-Broker Read-Only Setup Guides & Local Companion (#brokers)
 * Metadata ported from heysanjeevv/market-lab lab/brokers.py (MIT License).
 * SECURITY: Static GitHub Pages never collects, stores, or transmits broker API keys or passwords.
 * Users wishing to connect a live broker WebSocket/REST feed run local-companion/market-lab locally.
 */
(() => {
  'use strict';
  const BC = window.BC;
  const ML = window.MLData;
  let selectedId = 'angel';

  // Safe renderer for Market Lab step descriptions (allows only plain <b>, <code>, and https <a> tags)
  function safeStepHTML(raw) {
    const tokens = [];
    const placeholder = String(raw ?? '').replace(
      /<(b|\/b|code(?:\s+class="copy")?|\/code|a\s+href="(https:\/\/[^"]+)"(?:\s+target="_blank")?(?:\s+rel="[^"]*")?|\/a)>/gi,
      (full, tag, href) => {
        const idx = tokens.length;
        if (/^a\s+/i.test(tag) && href) {
          tokens.push(`<a href="${BC.esc(href)}" target="_blank" rel="noopener noreferrer" style="color:var(--ss-primary,#7b93ff)">`);
        } else if (/^code/i.test(tag)) tokens.push('<code>');
        else if (/^\/code/i.test(tag)) tokens.push('</code>');
        else if (/^b/i.test(tag)) tokens.push('<b>');
        else if (/^\/b/i.test(tag)) tokens.push('</b>');
        else if (/^\/a/i.test(tag)) tokens.push('</a>');
        else tokens.push(BC.esc(full));
        return `\u0000${idx}\u0000`;
      }
    );
    return BC.esc(placeholder).replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[+i] || '');
  }

  function render(host) {
    const brokers = ML?.brokers || [];
    const active = brokers.find(b => b.id === selectedId) || brokers[0];

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Live Data Options · Local Companion</div>
          <h1>12 Indian Broker Live Feed Guides</h1>
          <p class="bc-sub">Read-only market-data integration guides from Market Lab (Angel One, Zerodha, Upstox, Dhan, Groww, FYERS, Kotak Neo, 5paisa, mStock, Shoonya, Flattrade &amp; Paytm Money). No order-placement code.</p>
        </div>
      </div>

      <div class="bc-note info" style="margin-bottom:14px">
        <strong>Security &amp; static site policy:</strong> Breakout Charts T1 on GitHub Pages <strong>never</strong> asks for, stores, or transmits broker API keys, MPINs, passwords, or TOTP secrets. To stream live ticks from any broker below, run the bundled MIT-licensed local server on your own machine:
        <code>cd local-companion/market-lab && bash install.sh && bash run.sh</code> (Windows: <code>install.bat</code> then <code>run.bat</code>) → opens <code>http://localhost:8810</code>. Keys stay locally in <code>data/settings.json</code> (gitignored).
      </div>

      <section class="bc-panel">
        <div class="bc-panel-head"><h2>Broker Comparison Matrix (${brokers.length})</h2><span class="bc-panel-meta">Costs checked Dec 2026 — verify on broker site before paying</span></div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr><th>Broker</th><th>API Cost</th><th>Price Speed</th><th>Login</th><th>Real-Account Tested</th><th>Docs</th></tr></thead>
            <tbody>${brokers.map(b => `<tr class="ss-click-row ${active?.id === b.id ? 'is-selected' : ''}" data-broker="${BC.esc(b.id)}">
              <td><span class="br-dot" style="background:${BC.esc(b.color || '#64748b')}"></span><strong>${BC.esc(b.name)}</strong></td>
              <td>${b.free === true ? '<span class="bc-pill pos">Free</span>' : BC.esc(b.cost || 'Check plan')}</td>
              <td>${BC.esc(b.speed || '—')}</td>
              <td>${b.daily ? '<span class="bc-pill warn">Daily OAuth</span>' : '<span class="bc-pill pos">Automatic</span>'}</td>
              <td>${b.tested ? '<span class="bc-pill pos">Yes</span>' : '<span class="muted">Docs-verified</span>'}</td>
              <td style="white-space:nowrap">${b.docs ? `<a href="${BC.esc(b.docs)}" target="_blank" rel="noopener noreferrer" class="bc-link-sym" style="text-decoration:none;white-space:nowrap">Docs ↗</a>` : '—'}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </section>

      ${active ? `<section class="bc-panel">
        <div class="bc-panel-head">
          <div>
            <h2><span class="br-dot" style="background:${BC.esc(active.color || '#64748b')}"></span> ${BC.esc(active.name)} — Step-by-Step Guide</h2>
            <span class="bc-panel-meta">${BC.esc(active.cost)} · ${BC.esc(active.speed)} · ${active.daily ? 'Once-a-day browser login' : 'Automatic daily login'}</span>
          </div>
          <div class="bc-controls">
            ${active.site ? `<a href="${BC.esc(active.site)}" target="_blank" rel="noopener noreferrer" class="bc-btn sm" style="text-decoration:none">Broker Portal ↗</a>` : ''}
            ${active.docs ? `<a href="${BC.esc(active.docs)}" target="_blank" rel="noopener noreferrer" class="bc-btn sm" style="text-decoration:none">API Docs ↗</a>` : ''}
          </div>
        </div>

        <div class="bc-grid-2">
          <div>
            <div class="td-subhead">Keep Ready</div>
            <ul class="br-list">${(active.ready || []).map(r => `<li>${BC.esc(r)}</li>`).join('') || '<li>Your broker developer login</li>'}</ul>
            ${active.redirect ? `<div class="br-redirect">
              <div class="bc-panel-meta">Redirect URL (for local runner port 8810)</div>
              <div class="bc-controls" style="margin-top:4px"><code id="brRedirVal">${BC.esc(active.redirect)}</code><button type="button" class="bc-btn sm" id="brCopyRedir">Copy</button></div>
            </div>` : ''}
            <div class="td-subhead" style="margin-top:14px">Numbered Setup Steps</div>
            <ol class="br-steps">${(active.steps || []).map(([title, txt]) => `<li><strong>${BC.esc(title)}</strong><p>${safeStepHTML(txt)}</p></li>`).join('')}</ol>
          </div>
          <div>
            <div class="td-subhead">Fields Entered in Local Runner</div>
            <table class="bc-table compact">
              <thead><tr><th>Field</th><th>Where it comes from</th><th>Type</th></tr></thead>
              <tbody>${(active.fields || []).map(f => `<tr><td><strong>${BC.esc(f.label)}</strong></td><td class="muted">${BC.esc(f.hint)}</td><td>${f.secret ? '<span class="bc-pill warn">Secret (local)</span>' : '<span class="bc-pill">ID</span>'}</td></tr>`).join('')}</tbody>
            </table>
          </div>
        </div>
      </section>` : ''}
    </div>`;

    host.querySelectorAll('[data-broker]').forEach(el => el.onclick = e => {
      if (e.target.closest('a')) return;
      selectedId = el.dataset.broker;
      render(host);
    });
    host.querySelector('#brCopyRedir')?.addEventListener('click', () => {
      const val = active?.redirect || '';
      navigator.clipboard?.writeText(val).then(() => BC.toast('Redirect URL copied')).catch(() => BC.toast(val));
    });
  }

  BC.register('brokers', { render, title: '12 Broker Guides' });
})();
