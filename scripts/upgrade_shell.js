/* Suite 7: Unified Navigation Ribbon, Mobile Bottom Bar, Hash Router & Command Palette */
(() => {
  'use strict';
  const BC = window.BC;
  const ROUTES = ['today', 'radar', 'briefing', 'sectors', 'compare', 'portfolio', 'flows', 'hub', 'alerts', 'alpha'];

  const ICONS = {
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    radar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12l6-6"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>',
    briefing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/></svg>',
    sectors: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="10" rx="1"/><rect x="13" y="3" width="8" height="6" rx="1"/><rect x="13" y="11" width="8" height="10" rx="1"/><rect x="3" y="15" width="8" height="6" rx="1"/></svg>',
    compare: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18l5-6 4 3 7-9"/><path d="M4 12l5 4 5-5 6 2"/></svg>',
    portfolio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2"/><path d="M3 13h18"/></svg>',
    flows: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17V7M7 7l-3 3M7 7l3 3M17 7v10M17 17l-3-3M17 17l3-3"/></svg>',
    hub: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 016.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/></svg>',
    alerts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>',
    alpha: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6l-5 9a2 2 0 001.7 3h10.6A2 2 0 0019 18l-5-9V3"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>',
  };

  let activeRoute = '';
  let cmdIndex = 0;
  let cmdItems = [];

  function init() {
    if (document.getElementById('hubBar')) return;
    const header = document.querySelector('header');
    if (!header) return;

    const bar = document.createElement('nav');
    bar.id = 'hubBar';
    bar.setAttribute('aria-label', 'Analytics modules');
    bar.innerHTML = `
      <button type="button" class="hub-btn" data-hub="today" aria-label="Today stock selections">${ICONS.today}<span>Today</span></button>
      <button type="button" class="hub-btn active" data-hub="scan" aria-label="Screener terminal">${ICONS.scan}<span>Screener</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="radar" aria-label="Smart Money Radar">${ICONS.radar}<span>Radar</span></button>
      <button type="button" class="hub-btn" data-hub="sectors" aria-label="Sector rotation">${ICONS.sectors}<span>Sectors</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="briefing" aria-label="Daily briefing">${ICONS.briefing}<span>Briefing</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="compare" aria-label="Compare stocks">${ICONS.compare}<span>Compare</span></button>
      <button type="button" class="hub-btn" data-hub="portfolio" aria-label="Portfolio tracker">${ICONS.portfolio}<span>Portfolio</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="flows" aria-label="FII and DII flows">${ICONS.flows}<span>FII / DII</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="hub" aria-label="Research hub">${ICONS.hub}<span>Research Hub</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="alerts" aria-label="Custom screens and alerts">${ICONS.alerts}<span>Screens</span><span class="hub-badge" id="bcAlertBadge" hidden>0</span></button>
      <button type="button" class="hub-btn hub-desktop-only" data-hub="alpha" aria-label="Project ALPHA lab">${ICONS.alpha}<span>ALPHA Lab</span></button>
      <button type="button" class="hub-btn" id="hubMoreBtn" aria-label="More modules">${ICONS.more}<span>More</span></button>
      <div class="hub-spacer"></div>
      <button type="button" class="hub-cmd" id="bcCmdOpen" aria-label="Quick jump search">${ICONS.search}<span>Jump…</span><span class="hub-kbd">⌘K</span></button>
      <button type="button" class="hub-btn hub-install" id="bcInstallBtn" hidden aria-label="Install app">Install App</button>
    `;
    header.after(bar);

    const view = document.createElement('section');
    view.id = 'hubView';
    view.hidden = true;
    view.setAttribute('aria-label', 'Analytics workspace');
    document.body.append(view);

    // Command palette dialog
    const cmd = document.createElement('dialog');
    cmd.id = 'bcCmdDialog';
    cmd.setAttribute('aria-label', 'Quick command palette');
    cmd.innerHTML = `
      <input id="bcCmdInput" type="search" placeholder="Search symbol, view, screen, or action…" autocomplete="off" spellcheck="false">
      <div id="bcCmdList" role="listbox"></div>
      <div class="bc-cmd-foot"><span>↑↓ Navigate · Enter Open · Esc Close</span><span>Breakout Charts · T1</span></div>
    `;
    document.body.append(cmd);

    // Mobile more drawer
    const more = document.createElement('dialog');
    more.id = 'bcMoreDialog';
    more.setAttribute('aria-label', 'More modules');
    more.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="font-size:15px">More Modules</strong>
        <button type="button" class="bc-btn sm" id="bcMoreClose">Close</button>
      </div>
      <div class="bc-more-grid">
        <button type="button" data-mhub="radar">${ICONS.radar}<span>Radar</span></button>
        <button type="button" data-mhub="briefing">${ICONS.briefing}<span>Briefing</span></button>
        <button type="button" data-mhub="compare">${ICONS.compare}<span>Compare</span></button>
        <button type="button" data-mhub="flows">${ICONS.flows}<span>FII / DII</span></button>
        <button type="button" data-mhub="hub">${ICONS.hub}<span>Research Hub</span></button>
        <button type="button" data-mhub="alerts">${ICONS.alerts}<span>Screens &amp; Alerts</span></button>
        <button type="button" data-mhub="alpha">${ICONS.alpha}<span>ALPHA Lab</span></button>
        <button type="button" id="bcMoreCmd">${ICONS.search}<span>Quick Jump</span></button>
        <button type="button" id="bcMoreTheme">◐ <span>Switch Theme</span></button>
        <button type="button" id="bcMoreInstall" hidden>↓ <span>Install App</span></button>
      </div>
    `;
    document.body.append(more);

    function syncHubTop() {
      const mobile = matchMedia('(max-width:760px)').matches;
      const anchor = mobile ? header : bar;
      const top = Math.max(0, Math.round(anchor.getBoundingClientRect().bottom));
      view.style.top = top + 'px';
    }

    function updateActiveButtons() {
      const cur = activeRoute || 'scan';
      bar.querySelectorAll('[data-hub]').forEach(b => b.classList.toggle('active', b.dataset.hub === cur));
      more.querySelectorAll('[data-mhub]').forEach(b => b.classList.toggle('active', b.dataset.mhub === cur));
      const moreActive = ['radar', 'briefing', 'compare', 'flows', 'hub', 'alerts', 'alpha'].includes(cur);
      bar.querySelector('#hubMoreBtn')?.classList.toggle('active', moreActive);
    }

    function open(route, pushHash = true) {
      if (!route || route === 'scan') { close(pushHash); return; }
      const mod = BC.getModule(route);
      if (!mod) return;
      activeRoute = route;
      syncHubTop();
      view.hidden = false;
      view.scrollTop = 0;
      document.body.style.overflow = 'hidden';
      mod.render(view);
      updateActiveButtons();
      if (pushHash && location.hash !== '#' + route) {
        try { history.replaceState(null, '', '#' + route); } catch { location.hash = route; }
      }
      updateBadge();
    }

    function close(clearHash = true) {
      if (!activeRoute && view.hidden) return;
      activeRoute = '';
      view.hidden = true;
      document.body.style.overflow = '';
      updateActiveButtons();
      if (clearHash && ROUTES.includes(location.hash.slice(1))) {
        try { history.replaceState(null, '', location.pathname + location.search); } catch {}
      }
      if (typeof draw === 'function') draw();
    }

    function updateBadge() {
      const badge = document.getElementById('bcAlertBadge');
      if (!badge) return;
      const count = BC.getModule('alerts')?.evaluateAllAlerts?.().triggeredCount || 0;
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }

    /* ---------- Command Palette ---------- */
    function buildCmdEntries(q) {
      const query = q.trim().toLowerCase();
      const snap = BC.snapshot();
      const entries = [
        { group: 'Views', label: 'Today — Daily Stock Selections', meta: '#today', run: () => open('today') },
        { group: 'Views', label: 'Smart Money Radar (Price-Vol + SMC)', meta: '#radar', run: () => open('radar') },
        { group: 'Views', label: 'Screener & Chart', meta: 'Terminal', run: () => close() },
        { group: 'Views', label: 'Daily Market Briefing', meta: '#briefing', run: () => open('briefing') },
        { group: 'Views', label: 'Sector Rotation & Heatmap', meta: '#sectors', run: () => open('sectors') },
        { group: 'Views', label: 'Multi-Stock Comparison', meta: '#compare', run: () => open('compare') },
        { group: 'Views', label: 'Portfolio & Position Sizer', meta: '#portfolio', run: () => open('portfolio') },
        { group: 'Views', label: 'FII / DII Flows & Ownership', meta: '#flows', run: () => open('flows') },
        { group: 'Views', label: 'Research & Filings Hub', meta: '#hub', run: () => open('hub') },
        { group: 'Views', label: 'Custom Screener & Alerts', meta: '#alerts', run: () => open('alerts') },
        { group: 'Views', label: 'Project ALPHA Research Lab', meta: '#alpha', run: () => open('alpha') },
        { group: 'Actions', label: 'Open Edge Lab (Loaded Prices)', meta: 'Lab', run: () => { close(); document.getElementById('labBtn')?.click(); } },
        { group: 'Actions', label: 'Toggle Light / Dark Theme', meta: 'Theme', run: () => document.getElementById('themeToggle')?.click() },
        { group: 'Actions', label: 'Open Trade Journal', meta: 'Journal', run: () => { close(); document.getElementById('journalBtn')?.click(); } },
        { group: 'Actions', label: 'Open Markets Overview', meta: 'Markets', run: () => { close(); document.getElementById('insights')?.click(); } },
        { group: 'Actions', label: 'Sync EOD Prices', meta: 'Data', run: () => { close(); document.getElementById('syncEod')?.click(); } },
      ];
      const matches = [];
      for (const e of entries) {
        if (!query || (e.label + ' ' + e.group + ' ' + e.meta).toLowerCase().includes(query)) matches.push(e);
      }
      const stockLimit = query ? 18 : 8;
      let sc = 0;
      for (const x of snap.active) {
        if (query && !(x.symbol + ' ' + (x.name || '') + ' ' + (x.industry || '')).toLowerCase().includes(query)) continue;
        matches.push({
          group: 'Stock',
          label: x.symbol + (x.name ? ' — ' + x.name.slice(0, 30) : ''),
          meta: '₹' + BC.fmt(x.close, 1) + ' · RS ' + (x.rs ?? '—'),
          run: () => BC.openStock(x.symbol),
        });
        if (++sc >= stockLimit) break;
      }
      return matches;
    }

    function renderCmd() {
      const inp = cmd.querySelector('#bcCmdInput');
      const list = cmd.querySelector('#bcCmdList');
      cmdItems = buildCmdEntries(inp.value);
      cmdIndex = Math.min(cmdIndex, Math.max(0, cmdItems.length - 1));
      if (!cmdItems.length) {
        list.innerHTML = '<div style="padding:18px;text-align:center;color:var(--bc-muted);font-size:13px">No matching modules or symbols.</div>';
        return;
      }
      list.innerHTML = cmdItems.map((it, i) => `<button type="button" class="bc-cmd-item ${i === cmdIndex ? 'selected' : ''}" data-ci="${i}">
        <span>${BC.esc(it.label)}</span><small>${BC.esc(it.group)} · ${BC.esc(it.meta)}</small>
      </button>`).join('');
      list.querySelectorAll('[data-ci]').forEach(b => b.onclick = () => {
        const it = cmdItems[+b.dataset.ci];
        cmd.close();
        it?.run();
      });
    }

    function openCmd() {
      if (cmd.open) return;
      cmdIndex = 0;
      cmd.querySelector('#bcCmdInput').value = '';
      renderCmd();
      cmd.showModal();
      cmd.querySelector('#bcCmdInput').focus();
    }

    /* ---------- Wire Events ---------- */
    bar.querySelectorAll('[data-hub]').forEach(b => b.onclick = () => open(b.dataset.hub));
    bar.querySelector('#hubMoreBtn').onclick = () => { if (!more.open) more.showModal(); };
    bar.querySelector('#bcCmdOpen').onclick = openCmd;
    more.querySelector('#bcMoreClose').onclick = () => more.close();
    more.querySelectorAll('[data-mhub]').forEach(b => b.onclick = () => { more.close(); open(b.dataset.mhub); });
    more.querySelector('#bcMoreCmd').onclick = () => { more.close(); openCmd(); };
    more.querySelector('#bcMoreTheme').onclick = () => { more.close(); document.getElementById('themeToggle')?.click(); };
    more.onclick = e => { if (e.target === more) more.close(); };

    cmd.querySelector('#bcCmdInput').oninput = () => { cmdIndex = 0; renderCmd(); };
    cmd.querySelector('#bcCmdInput').onkeydown = e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdIndex = (cmdIndex + 1) % Math.max(1, cmdItems.length); renderCmd(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIndex = (cmdIndex - 1 + Math.max(1, cmdItems.length)) % Math.max(1, cmdItems.length); renderCmd(); }
      else if (e.key === 'Enter' && cmdItems[cmdIndex]) { e.preventDefault(); const fn = cmdItems[cmdIndex].run; cmd.close(); fn(); }
    };
    cmd.onclick = e => { if (e.target === cmd) cmd.close(); };

    // Close hub view if user clicks primary terminal nav buttons
    document.querySelectorAll('#deskNav button').forEach(b => b.addEventListener('click', () => close(true)));

    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmd();
      } else if (e.key === 'Escape' && activeRoute && !document.querySelector('dialog[open]')) {
        close(true);
      }
    });

    window.addEventListener('resize', () => { if (!view.hidden) syncHubTop(); });
    window.addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if (ROUTES.includes(h)) open(h, false);
      else if (h === 'scan' || h === '') close(false);
    });
    const rerenderActive = () => {
      updateBadge();
      if (activeRoute && !view.hidden) BC.getModule(activeRoute)?.render(view);
    };
    document.addEventListener('breakouts-theme-change', rerenderActive);
    window.addEventListener('prices-ready', rerenderActive);
    window.addEventListener('prices-active', rerenderActive);

    window.BCHub = { open, close, openCmd, updateBadge, current: () => activeRoute };
    updateBadge();

    // Respect initial deep link if present (and never fight #reload/#prices test hashes).
    // When no hash is set and automated daily_picks.json exists, land directly on Today.
    const initHash = location.hash.slice(1);
    if (ROUTES.includes(initHash)) {
      setTimeout(() => open(initHash, false), 60);
    } else if (!initHash) {
      fetch('./data/daily_picks.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (d && d.schema === 2 && !activeRoute && !location.hash) open('today', false);
        })
        .catch(() => {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
