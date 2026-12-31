/* Institutional Application Shell: Collapsible Left Rail, Compact Global Header, Command Palette & Panel Toggles */
(() => {
  'use strict';
  const BC = window.BC;
  const ROUTES = ['today', 'radar', 'intraday', 'genesis', 'briefing', 'sectors', 'groups', 'swinglab', 'smartmoney', 'brokers', 'watchlist', 'compare', 'portfolio', 'flows', 'hub', 'alerts', 'alpha', 'events', 'datahealth', 'assistant'];

  const ICONS = {
    intraday: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h5l3-8 4 16 3-8h5"/></svg>',
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    radar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12l6.2-6.2"/></svg>',
    genesis: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6z"/></svg>',
    sectors: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="10" rx="1.2"/><rect x="13" y="3" width="8" height="6" rx="1.2"/><rect x="13" y="11" width="8" height="10" rx="1.2"/><rect x="3" y="15" width="8" height="6" rx="1.2"/></svg>',
    groups: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="8" r="3"/><circle cx="17" cy="8" r="3"/><circle cx="12" cy="16.5" r="3"/><path d="M9.6 9.6l1.4 4.2M14.4 9.6l-1.4 4.2M10 8h4"/></svg>',
    swinglab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16l4-5 4 3 5-7 5 4"/><path d="M3 20h18"/><circle cx="16" cy="7" r="1.5"/></svg>',
    smartmoney: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h3M9 6h3M14 10h3M19 4h1M4 18h6M13 15h7"/></svg>',
    brokers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5a7 7 0 0114 0"/><path d="M12 12.5l4-3"/><circle cx="12" cy="12.5" r="1.2"/><path d="M4 19h16"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l5-6 4 4 6-8 3 3"/><path d="M3 21h18"/></svg>',
    hub: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 016.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/></svg>',
    edgelab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5M4 19h16"/><path d="M7 15l4-5 4 3 5-6"/></svg>',
    briefing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="1.8"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    compare: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18l5-6 4 3 7-9"/><path d="M4 12l5 4 5-5 6 2"/></svg>',
    portfolio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="1.8"/><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2"/><path d="M3 13h18"/></svg>',
    flows: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17V7M7 7l-3 3M7 7l3 3M17 7v10M17 17l-3-3M17 17l3-3"/></svg>',
    alerts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>',
    alpha: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6l-5 9a2 2 0 001.7 3h10.6A2 2 0 0019 18l-5-9V3"/></svg>',
    events: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    datahealth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>',
    assistant: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>',
    journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.8-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/></svg>',
    panelL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    panelR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  };

  let activeRoute = '';
  let cmdIndex = 0;
  let cmdItems = [];

  function readPref(k, fallback) {
    try { const v = localStorage.getItem(k); return v === null ? fallback : v; } catch { return fallback; }
  }
  function savePref(k, v) {
    try { localStorage.setItem(k, v); } catch {}
  }

  function init() {
    if (document.getElementById('hubBar')) return;
    const header = document.querySelector('header');
    if (!header) return;

    // Load the chart-side A–Z company dossier after the terminal DOM is ready.
    if (!document.getElementById('companyEncyclopediaLoader')) {
      const dossier = document.createElement('script');
      dossier.id = 'companyEncyclopediaLoader';
      dossier.src = './scripts/company_encyclopedia.js?v=' + encodeURIComponent(window.__bcBuildVersion || 'dev');
      dossier.async = true;
      dossier.onerror = () => console.warn('Company encyclopedia could not be loaded.');
      document.head.append(dossier);
    }

    // 1. Add inline workspace breadcrumb, centered search trigger & Watchlist shortcut without touching #deskNav invariants
    const brandEl = header.querySelector('.x-brand');
    if (brandEl && !document.getElementById('bcBreadcrumb')) {
      const bc = document.createElement('span');
      bc.id = 'bcBreadcrumb';
      bc.className = 'bc-hdr-crumb';
      bc.setAttribute('aria-live', 'polite');
      brandEl.after(bc);
    }
    const modeEl = document.getElementById('mode');
    if (modeEl && !document.getElementById('bcHdrSearch')) {
      const searchBtn = document.createElement('button');
      searchBtn.type = 'button';
      searchBtn.id = 'bcHdrSearch';
      searchBtn.className = 'bc-hdr-search';
      searchBtn.setAttribute('aria-label', 'Search symbol, sector, or command');
      searchBtn.innerHTML = `${ICONS.search}<span>Search symbol, sector, or view…</span><kbd>⌘K</kbd>`;
      modeEl.before(searchBtn);
      searchBtn.addEventListener('click', () => openCmd());
    }
    const themeBtn = document.getElementById('themeToggle');
    if (themeBtn && !themeBtn.dataset.wired) {
      themeBtn.dataset.wired = '1';
      const applyThemeMode = next => {
        const mode = next === 'light' ? 'light' : 'dark';
        document.documentElement.dataset.theme = mode;
        document.documentElement.classList.toggle('light', mode === 'light');
        const glyph = mode === 'dark'
          ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
          : '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>';
        themeBtn.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7">${glyph}</svg>`;
        themeBtn.title = mode === 'dark' ? 'Switch to light theme (Warm Chalk)' : 'Switch to dark theme (Carbon)';
        themeBtn.setAttribute('aria-label', themeBtn.title);
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', mode === 'dark' ? '#101315' : '#f6f5f1');
        try { localStorage.setItem('breakouts-theme-v1', mode); } catch {}
        document.dispatchEvent(new CustomEvent('breakouts-theme-change', { detail: { theme: mode }, bubbles: true }));
      };
      applyThemeMode(document.documentElement.dataset.theme || 'dark');
      themeBtn.addEventListener('click', () => applyThemeMode(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
    }
    if (themeBtn && !document.getElementById('bcWatchQuick')) {
      const wBtn = document.createElement('button');
      wBtn.type = 'button';
      wBtn.id = 'bcWatchQuick';
      wBtn.className = 'bc-hdr-icon';
      wBtn.title = 'Open Watchlist';
      wBtn.setAttribute('aria-label', 'Open Watchlist');
      wBtn.innerHTML = ICONS.star;
      wBtn.onclick = () => {
        open('watchlist');
      };
      themeBtn.before(wBtn);
    }

    // 2. Build grouped collapsible left sidebar (#hubBar: all 22 workspaces/tools on desktop, 5-slot bar + All drawer on mobile)
    const bar = document.createElement('nav');
    bar.id = 'hubBar';
    bar.setAttribute('aria-label', 'Primary navigation');
    bar.innerHTML = `
      <div class="hub-group">
        <div class="hub-group-label hub-desktop-only">Market</div>
        <button type="button" class="hub-btn" data-hub="today" title="Market overview &amp; directory" aria-label="Market overview">${ICONS.today}<span>Overview</span></button>
        <button type="button" class="hub-btn" data-hub="sectors" title="Markets and sector rotation" aria-label="Markets and sector rotation">${ICONS.sectors}<span>Markets</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="groups" title="Groups, RRG and Matrix" aria-label="Groups, RRG and Matrix">${ICONS.groups}<span>Groups</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="smartmoney" title="Smart Money Tape — displacement &amp; EOD replay" aria-label="Smart Money Tape">${ICONS.smartmoney}<span>Smart Tape</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="flows" title="FII / DII flows &amp; bulk/block deals" aria-label="FII and DII flows">${ICONS.flows}<span>FII / DII</span></button>
      </div>
      <div class="hub-group">
        <div class="hub-group-label hub-desktop-only">Discovery</div>
        <button type="button" class="hub-btn" data-hub="radar" title="Radar scanner, SMC, 3BO, New Listings &amp; Swing Shortlist" aria-label="Stock discovery scanner">${ICONS.radar}<span>Radar</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="intraday" title="Intraday pivot scans" aria-label="Intraday">${ICONS.intraday}<span>Intraday</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="genesis" title="5-Pillar Equity Research Scanner" aria-label="5-Pillar Equity Research Scanner">${ICONS.genesis}<span>5-Pillar Scan</span></button>
        <button type="button" class="hub-btn" data-hub="alerts" title="Alerts and custom screens" aria-label="Alerts and custom screens">${ICONS.alerts}<span>Alerts</span><span class="hub-badge" id="bcAlertBadge" hidden>0</span></button>
        <button type="button" class="hub-btn hub-desktop-only" data-hub="briefing" title="Daily Market Briefing &amp; Red-Flag Pulse" aria-label="Daily Market Briefing">${ICONS.briefing}<span>Briefing</span></button>
      </div>
      <div class="hub-group hub-desktop-only">
        <div class="hub-group-label">Research</div>
        <button type="button" class="hub-btn" data-hub="watchlist" title="Watchlist — starred stocks, notes &amp; walkthrough" aria-label="Watchlist">${ICONS.star}<span>Watchlist</span><span class="hub-badge" id="bcWatchBadge" hidden>0</span></button>
        <button type="button" class="hub-btn" data-hub="scan" title="Chart terminal &amp; watchlist" aria-label="Chart terminal">${ICONS.scan}<span>Chart</span></button>
        <button type="button" class="hub-btn" data-hub="hub" title="Company research, XBRL filings &amp; concalls" aria-label="Company research and fundamentals">${ICONS.hub}<span>Companies</span></button>
        <button type="button" class="hub-btn" data-hub="compare" title="Multi-stock comparison (up to 5)" aria-label="Compare stocks">${ICONS.compare}<span>Compare</span></button>
        <button type="button" class="hub-btn" data-hub="events" title="Corporate events &amp; earnings calendar" aria-label="Events calendar">${ICONS.events}<span>Events</span></button>
      </div>
      <div class="hub-group hub-desktop-only">
        <div class="hub-group-label">Quant &amp; Risk</div>
        <button type="button" class="hub-btn" data-hub="swinglab" title="Swing Lab — 23 strategies, VCP radar &amp; sim" aria-label="Swing Lab">${ICONS.swinglab}<span>Swing Lab</span></button>
        <button type="button" class="hub-btn" data-hub="alpha" title="Project ALPHA multibagger research lab" aria-label="ALPHA Lab">${ICONS.alpha}<span>ALPHA Lab</span></button>
        <button type="button" class="hub-btn" data-action="edgelab" title="Edge Lab — strategy backtester" aria-label="Edge Lab">${ICONS.edgelab}<span>Edge Lab</span></button>
        <button type="button" class="hub-btn" data-hub="portfolio" title="Portfolio holdings &amp; Risk X-Ray" aria-label="Portfolio">${ICONS.portfolio}<span>Portfolio</span></button>
        <button type="button" class="hub-btn" data-action="journal" title="Trade Journal &amp; execution study" aria-label="Trade Journal">${ICONS.journal}<span>Journal</span></button>
      </div>
      <div class="hub-group hub-desktop-only">
        <div class="hub-group-label">System</div>
        <button type="button" class="hub-btn" data-hub="brokers" title="12 broker live feed guides &amp; local runner" aria-label="Broker Guides">${ICONS.brokers}<span>Brokers</span></button>
        <button type="button" class="hub-btn" data-hub="assistant" title="Local grounded research assistant" aria-label="Research Assistant">${ICONS.assistant}<span>Assistant</span></button>
        <button type="button" class="hub-btn" data-hub="datahealth" title="Data integrity &amp; provenance centre" aria-label="Data Health">${ICONS.datahealth}<span>Data Health</span></button>
      </div>
      <button type="button" class="hub-btn" id="hubMoreBtn" aria-label="All workspaces and tools">${ICONS.more}<span>All Tools</span></button>
      <div class="hub-spacer hub-desktop-only"></div>
      <div class="hub-foot hub-desktop-only">
        <button type="button" class="hub-btn hub-install" id="bcInstallBtn" hidden aria-label="Install app"><span>Install App</span></button>
        <button type="button" class="hub-btn hub-all-tools" id="bcAllToolsBtn" title="Open full directory of all T1 workspaces &amp; utilities" aria-label="All Tools directory">${ICONS.more}<span>All Tools</span></button>
        <button type="button" class="hub-btn hub-cmd" id="bcCmdOpen" title="Command palette (⌘K)" aria-label="Quick jump search">${ICONS.search}<span>Search</span><span class="hub-kbd">⌘K</span></button>
        <button type="button" class="hub-btn hub-rail-btn" id="bcRailToggle" title="Collapse sidebar" aria-label="Toggle sidebar width">${ICONS.collapse}<span>Collapse</span></button>
      </div>
    `;
    header.after(bar);

    // Keep the EOD action visible on narrow screens and expose honest sync progress.
    const syncButton = document.getElementById('syncEod');
    const syncInfo = document.getElementById('syncInfo');
    const syncLevel = document.getElementById('syncLevel');
    const syncLevelSummary = document.getElementById('syncLevelSummary');
    const syncLevelProgress = document.getElementById('syncLevelProgress');
    const syncLevelText = document.getElementById('syncLevelText');
    if (syncButton && syncInfo && !document.getElementById('bcSyncControl')) {
      const syncControl = document.createElement('div');
      syncControl.id = 'bcSyncControl';
      syncControl.setAttribute('aria-label', 'End-of-day data sync');
      syncButton.parentNode.insertBefore(syncControl, syncButton);
      syncControl.append(syncButton, syncInfo);
      if (syncLevel) syncControl.append(syncLevel);

      const mobileDock = document.createElement('div');
      mobileDock.id = 'bcMobileSyncDock';
      mobileDock.innerHTML = '<button type="button" id="bcMobileSync" aria-label="Sync end-of-day market data">↻ <span>Sync</span></button><span id="bcMobileSyncStatus" role="status" aria-live="polite"></span><details id="bcMobileSyncLevel"><summary id="bcMobileSyncSummary">Sync level · waiting</summary><progress id="bcMobileSyncProgress" max="3" value="0"></progress><span id="bcMobileSyncText">Market snapshot → validation → activation</span></details>';
      document.body.append(mobileDock);
      const mobileButton = mobileDock.querySelector('#bcMobileSync');
      const mobileStatus = mobileDock.querySelector('#bcMobileSyncStatus');
      const mobileLevel = mobileDock.querySelector('#bcMobileSyncLevel');
      const mobileSummary = mobileDock.querySelector('#bcMobileSyncSummary');
      const mobileProgress = mobileDock.querySelector('#bcMobileSyncProgress');
      const mobileText = mobileDock.querySelector('#bcMobileSyncText');
      mobileButton.addEventListener('click', () => syncButton.click());
      let lastDesktopOpen = !!syncLevel?.open;
      const syncMirror = () => {
        mobileButton.disabled = syncButton.disabled;
        mobileButton.querySelector('span').textContent = syncButton.textContent.replace(/^↻\s*/, '').trim() || 'Sync';
        const rawTitle = syncButton.title || 'Sync end-of-day market data';
        mobileButton.setAttribute('aria-label', /sandeep|ekdost|tejhq/i.test(rawTitle) ? 'Sync end-of-day market data' : rawTitle);
        mobileStatus.textContent = syncInfo.textContent || '';
        mobileStatus.dataset.kind = syncInfo.dataset.kind || '';
        if (syncLevelSummary) mobileSummary.textContent = syncLevelSummary.textContent;
        if (syncLevelProgress) mobileProgress.value = syncLevelProgress.value;
        if (syncLevelText) mobileText.textContent = syncLevelText.textContent;
        const desktopOpen = !!syncLevel?.open;
        if (desktopOpen !== lastDesktopOpen) {
          mobileLevel.open = desktopOpen;
          lastDesktopOpen = desktopOpen;
        }
        mobileLevel.dataset.kind = syncLevel?.dataset.kind || '';
      };
      new MutationObserver(syncMirror).observe(syncButton, { attributes: true, childList: true, subtree: true, characterData: true });
      new MutationObserver(syncMirror).observe(syncInfo, { attributes: true, childList: true, subtree: true, characterData: true });
      if (syncLevelSummary) new MutationObserver(syncMirror).observe(syncLevelSummary, { childList: true, subtree: true, characterData: true });
      if (syncLevelText) new MutationObserver(syncMirror).observe(syncLevelText, { childList: true, subtree: true, characterData: true });
      if (syncLevel) new MutationObserver(syncMirror).observe(syncLevel, { attributes: true, attributeFilter: ['open', 'data-kind'] });
      window.addEventListener('bc-sync-level', syncMirror);
      syncMirror();
    }

    // 2b. Persistent Stock Research Context Strip (#bcCtxBar)
    const ctxBar = document.createElement('div');
    ctxBar.id = 'bcCtxBar';
    ctxBar.hidden = true;
    ctxBar.setAttribute('aria-label', 'Active stock research context');
    bar.after(ctxBar);

    // 3. Apply persisted / responsive sidebar rail state
    function applyRailState() {
      const mobile = matchMedia('(max-width:760px)').matches;
      if (mobile) {
        document.body.dataset.sidebar = 'mobile';
        return;
      }
      const pref = readPref('bc-sidebar-collapsed', '');
      const collapsed = pref === '1' || (pref === '' && innerWidth < 1200);
      document.body.dataset.sidebar = collapsed ? 'collapsed' : 'open';
      const toggle = bar.querySelector('#bcRailToggle');
      if (toggle) {
        toggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
        toggle.querySelector('span').textContent = collapsed ? 'Expand' : 'Collapse';
      }
    }
    applyRailState();

    // 4. Add collapsible Left/Right panel toggles inside Chart toolbar
    const tools = document.querySelector('.charttools');
    const ws = document.querySelector('.desk .workspace');
    function syncPanelButtons() {
      const l = document.getElementById('bcToggleLeft');
      const r = document.getElementById('bcToggleRight');
      if (l) {
        const hidden = ws?.classList.contains('bc-hide-left');
        l.classList.toggle('active', !hidden);
        l.setAttribute('aria-pressed', String(!hidden));
        l.title = hidden ? 'Show navigator & watchlist' : 'Hide navigator & watchlist';
      }
      if (r) {
        const hidden = ws?.classList.contains('bc-hide-right');
        r.classList.toggle('active', !hidden);
        r.setAttribute('aria-pressed', String(!hidden));
        r.title = hidden ? 'Show research panel' : 'Hide research panel';
      }
    }
    if (tools && ws && !document.getElementById('bcToggleLeft')) {
      if (readPref('bc-chart-left-hidden', '0') === '1') ws.classList.add('bc-hide-left');
      if (readPref('bc-chart-right-hidden', '0') === '1') ws.classList.add('bc-hide-right');
      const lBtn = document.createElement('button');
      lBtn.type = 'button';
      lBtn.id = 'bcToggleLeft';
      lBtn.className = 'bc-panel-toggle';
      lBtn.setAttribute('aria-label', 'Toggle watchlist sidebar');
      lBtn.innerHTML = ICONS.panelL;
      lBtn.onclick = () => {
        ws.classList.toggle('bc-hide-left');
        savePref('bc-chart-left-hidden', ws.classList.contains('bc-hide-left') ? '1' : '0');
        syncPanelButtons();
        if (typeof draw === 'function') setTimeout(() => draw(), 40);
      };
      const rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.id = 'bcToggleRight';
      rBtn.className = 'bc-panel-toggle';
      rBtn.setAttribute('aria-label', 'Toggle research sidebar');
      rBtn.innerHTML = ICONS.panelR;
      rBtn.onclick = () => {
        ws.classList.toggle('bc-hide-right');
        savePref('bc-chart-right-hidden', ws.classList.contains('bc-hide-right') ? '1' : '0');
        syncPanelButtons();
        if (typeof draw === 'function') setTimeout(() => draw(), 40);
      };
      tools.prepend(lBtn);
      const focusBtn = document.getElementById('xFocus');
      if (focusBtn) focusBtn.before(rBtn);
      else tools.append(rBtn);
      syncPanelButtons();
    }

    // 5. Full-workspace Hub View Pane (in-flow inside #bcStageWrap when unified grid shell is present)
    const stageWrap = document.getElementById('bcStageWrap');
    let view = document.getElementById('hubView');
    if (!view) {
      view = document.createElement('section');
      view.id = 'hubView';
      view.hidden = true;
      view.setAttribute('aria-label', 'Analytics workspace');
      if (stageWrap) stageWrap.prepend(view);
      else document.body.append(view);
    } else {
      view.hidden = true;
      if (!view.getAttribute('aria-label')) view.setAttribute('aria-label', 'Analytics workspace');
    }

    // 6. Command Palette Dialog
    const cmd = document.createElement('dialog');
    cmd.id = 'bcCmdDialog';
    cmd.setAttribute('aria-label', 'Quick command palette');
    cmd.innerHTML = `
      <input id="bcCmdInput" type="search" placeholder="Search NSE stock, sector, watchlist, or workspace…" autocomplete="off" spellcheck="false">
      <div id="bcCmdList" role="listbox"></div>
      <div class="bc-cmd-foot"><span>↑↓ Navigate · Enter Open · [ ] Prev/Next stock · Esc Close</span><span>Breakout Charts · T1</span></div>
    `;
    document.body.append(cmd);

    // 7. All Workspaces & Tools Directory Dialog (bottom sheet on mobile, centered 3-col modal on desktop)
    const more = document.createElement('dialog');
    more.id = 'bcMoreDialog';
    more.setAttribute('aria-label', 'All workspaces and tools');
    more.innerHTML = `
      <div class="bc-more-head">
        <div><strong>All T1 Workspaces &amp; Tools</strong><p>Every feature arranged by workflow — click any tile to open.</p></div>
        <button type="button" class="bc-btn sm" id="bcMoreClose">Close</button>
      </div>
      <div class="bc-more-section">
        <div class="bc-more-heading">Market intelligence</div>
        <div class="bc-more-grid">
          <button type="button" data-mhub="today">${ICONS.today}<span><b>Overview</b><small>Regime, picks &amp; swing desk</small></span></button>
          <button type="button" data-mhub="sectors">${ICONS.sectors}<span><b>Markets</b><small>Sector rotation &amp; heatmap</small></span></button>
          <button type="button" data-mhub="groups">${ICONS.groups}<span><b>Groups &amp; RRG</b><small>IBD rankings, matrix &amp; map</small></span></button>
          <button type="button" data-mhub="smartmoney">${ICONS.smartmoney}<span><b>Smart Tape</b><small>Displacement &amp; EOD replay</small></span></button>
          <button type="button" data-mhub="flows">${ICONS.flows}<span><b>FII / DII Flows</b><small>Institutional &amp; bulk deals</small></span></button>
          <button type="button" id="bcMoreTape">${ICONS.sectors}<span><b>Markets Tape</b><small>Quick breadth &amp; pulse dialog</small></span></button>
        </div>
      </div>
      <div class="bc-more-section">
        <div class="bc-more-heading">Discovery &amp; scanners</div>
        <div class="bc-more-grid">
          <button type="button" data-mhub="radar">${ICONS.radar}<span><b>Smart Radar</b><small>SMC, 12-factor &amp; new listings</small></span></button>
          <button type="button" data-mhub="intraday">${ICONS.intraday}<span><b>Intraday</b><small>5m pivot scans &amp; 3m R1 waves</small></span></button>
          <button type="button" id="bcMoreSwingShortlist">${ICONS.swinglab}<span><b>Swing Shortlist</b><small>Dated earnings &amp; breakouts</small></span></button>
          <button type="button" id="bcMore3BO">${ICONS.radar}<span><b>3BO Scan</b><small>3-breakout daily report</small></span></button>
          <button type="button" data-mhub="genesis">${ICONS.genesis}<span><b>5-Pillar Scan</b><small>Fundamental + technical screen</small></span></button>
          <button type="button" data-mhub="alerts">${ICONS.alerts}<span><b>Alerts &amp; Screens</b><small>Custom rules &amp; triggers</small></span></button>
          <button type="button" data-mhub="briefing">${ICONS.briefing}<span><b>Daily Briefing</b><small>Morning digest &amp; risk pulse</small></span></button>
        </div>
      </div>
      <div class="bc-more-section">
        <div class="bc-more-heading">Company research</div>
        <div class="bc-more-grid">
          <button type="button" data-mhub="watchlist">${ICONS.star}<span><b>Watchlist</b><small>Starred stocks, notes &amp; walkthrough</small></span></button>
          <button type="button" data-mhub="scan">${ICONS.scan}<span><b>Chart Terminal</b><small>Watchlist, pivots &amp; drawings</small></span></button>
          <button type="button" data-mhub="hub">${ICONS.hub}<span><b>Company Dossier</b><small>XBRL financials &amp; concalls</small></span></button>
          <button type="button" data-mhub="compare">${ICONS.compare}<span><b>Compare</b><small>Up to 5 stocks side-by-side</small></span></button>
          <button type="button" data-mhub="events">${ICONS.events}<span><b>Events Calendar</b><small>Results, board &amp; corp actions</small></span></button>
        </div>
      </div>
      <div class="bc-more-section">
        <div class="bc-more-heading">Quant, portfolio &amp; execution</div>
        <div class="bc-more-grid">
          <button type="button" data-mhub="swinglab">${ICONS.swinglab}<span><b>Swing Lab</b><small>23 strategies &amp; VCP sim</small></span></button>
          <button type="button" data-mhub="alpha">${ICONS.alpha}<span><b>ALPHA Lab</b><small>Multibagger evidence &amp; checks</small></span></button>
          <button type="button" id="bcMoreEdgeLab">${ICONS.edgelab}<span><b>Edge Lab</b><small>Strategy backtester</small></span></button>
          <button type="button" data-mhub="portfolio">${ICONS.portfolio}<span><b>Portfolio</b><small>Holdings &amp; Risk X-Ray</small></span></button>
          <button type="button" id="bcMorePaper">${ICONS.journal}<span><b>Private paper trades</b><small>Swing, ALPHA &amp; Telegram</small></span></button>
          <button type="button" id="bcMoreJournal">${ICONS.journal}<span><b>Trade Journal</b><small>Plans &amp; execution study</small></span></button>
        </div>
      </div>
      <div class="bc-more-section">
        <div class="bc-more-heading">System, diagnostics &amp; data</div>
        <div class="bc-more-grid">
          <button type="button" data-mhub="brokers">${ICONS.brokers}<span><b>Broker Guides</b><small>12 live-feed runners</small></span></button>
          <button type="button" data-mhub="assistant">${ICONS.assistant}<span><b>Assistant</b><small>Local grounded research Q&amp;A</small></span></button>
          <button type="button" data-mhub="datahealth">${ICONS.datahealth}<span><b>Data Health</b><small>Freshness &amp; integrity gates</small></span></button>
          <button type="button" id="bcMoreData">${ICONS.portfolio}<span><b>Data &amp; Backups</b><small>Local EOD cache &amp; reset</small></span></button>
          <button type="button" id="bcMoreDiag">${ICONS.datahealth}<span><b>NSE Diagnostics</b><small>Published feed report</small></span></button>
          <button type="button" id="bcMoreTour">${ICONS.today}<span><b>Guided Tour</b><small>3-step terminal walkthrough</small></span></button>
        </div>
      </div>
      <div class="bc-more-actions">
        <button type="button" id="bcMoreCmd">${ICONS.search}<span>Quick Jump (⌘K)</span></button>
        <button type="button" id="bcMoreTheme">◐ <span>Switch Theme</span></button>
        <button type="button" id="bcMoreExport">↓ <span>Export Backup</span></button>
        <button type="button" id="bcMoreImport">↑ <span>Import Backup</span></button>
        <button type="button" id="bcMoreInstall" hidden>↓ <span>Install App</span></button>
      </div>
    `;
    document.body.append(more);

    function renderCtxBar() {
      const c = BC.ctx?.get?.();
      const show = !!(c && c.symbol && (activeRoute === 'hub' || activeRoute === '' || activeRoute === 'scan' || activeRoute === 'compare') && (c.list?.length > 1 || c.originRoute));
      ctxBar.hidden = !show;
      document.body.dataset.ctx = show ? 'on' : 'off';
      if (!show) { syncHubTop(); return; }
      const snap = BC.snapshot();
      const mc = BC.getMcSnapshot();
      const watched = snap.watchlist.has(c.symbol);
      const posTxt = c.list.length > 1 && c.index >= 0 ? `${c.index + 1} / ${c.list.length}` : '';
      const nm = mc.m?.[c.symbol]?.[0] || snap.metricsMap.get(c.symbol)?.name || '';
      const hasList = c.list.length > 1;
      const inTape = snap.metricsMap.has(c.symbol);
      const hasChart = inTape || !!BC.getExtraChartMeta?.(c.symbol);
      const originLabel = c.originTitle || (c.originRoute === 'sectors' ? 'Markets' : c.originRoute === 'genesis' ? '5-Pillar Scan' : c.originRoute === 'radar' ? 'Radar' : c.originRoute || '');
      const showBack = !!(c.originRoute && c.originRoute !== (activeRoute || 'scan') && ROUTES.includes(c.originRoute));
      ctxBar.innerHTML = `
        <div class="ctx-left">
          ${showBack ? `<button type="button" class="ctx-btn" id="ctxBack">← ${BC.esc(originLabel)}</button>` : ''}
          ${c.label ? `<span class="ctx-label" title="${BC.esc(c.label)}">${BC.esc(c.label)}</span>` : ''}
        </div>
        <div class="ctx-mid">
          ${hasList ? `<button type="button" class="ctx-btn ctx-step" id="ctxPrev" title="Previous stock ([)" aria-label="Previous stock">‹ Prev</button>` : ''}
          <strong class="ctx-sym">${BC.esc(c.symbol)}</strong>
          ${hasList ? `<span class="ctx-position" aria-live="polite">${posTxt}</span>` : ''}
          ${nm ? `<span class="ctx-name" title="${BC.esc(nm)}">${BC.esc(nm)}</span>` : ''}
          ${hasList ? `<button type="button" class="ctx-btn ctx-step" id="ctxNext" title="Next stock (])" aria-label="Next stock">Next ›</button>` : ''}
        </div>
        <div class="ctx-right">
          <button type="button" class="ctx-btn ${(!activeRoute || activeRoute === 'scan') ? 'active' : ''}" id="ctxChart" ${hasChart ? '' : 'title="No NSE chart history — opens Research"'}>Chart</button>
          <button type="button" class="ctx-btn ${activeRoute === 'hub' ? 'active' : ''}" id="ctxHub">Research</button>
          <button type="button" class="ctx-btn" id="ctxCmp">+ Compare</button>
          <button type="button" class="ctx-btn ${watched ? 'is-star' : ''}" id="ctxStar" title="Toggle Watchlist">${watched ? '★' : '☆'}</button>
          <button type="button" class="ctx-btn ctx-close" id="ctxDismiss" title="Dismiss stock context" aria-label="Dismiss stock context">×</button>
        </div>
      `;
      ctxBar.querySelector('#ctxBack')?.addEventListener('click', () => open(c.originRoute));
      ctxBar.querySelector('#ctxPrev')?.addEventListener('click', () => BC.ctx.step(-1, activeRoute === 'hub' ? 'hub' : 'scan'));
      ctxBar.querySelector('#ctxNext')?.addEventListener('click', () => BC.ctx.step(1, activeRoute === 'hub' ? 'hub' : 'scan'));
      ctxBar.querySelector('#ctxChart')?.addEventListener('click', () => BC.openStock(c.symbol, { keepCtx: true, forceChart: true, targetRoute: 'scan' }));
      ctxBar.querySelector('#ctxHub')?.addEventListener('click', () => BC.openStock(c.symbol, { keepCtx: true, targetRoute: 'hub' }));
      ctxBar.querySelector('#ctxCmp')?.addEventListener('click', () => {
        const sym = c.symbol;
        (BC.ensureRoute?.('compare') || Promise.resolve()).then(() => {
          BC.getModule('compare')?.addSymbol?.(sym);
          BC.toast(sym + ' added to Compare');
        });
      });
      ctxBar.querySelector('#ctxStar')?.addEventListener('click', () => {
        const next = !BC.snapshot().watchlist.has(c.symbol);
        BC.addToWatchlist(c.symbol, next);
        BC.toast(next ? c.symbol + ' starred' : c.symbol + ' unstarred');
        renderCtxBar();
      });
      ctxBar.querySelector('#ctxDismiss')?.addEventListener('click', () => BC.ctx.clear());
      syncHubTop();
    }

    const CRUMBS = {
      today: ['Market', 'Overview'],
      sectors: ['Market', 'Sectors & Rotation'],
      groups: ['Market', 'Groups, RRG & Matrix'],
      smartmoney: ['Market', 'Smart Money Tape'],
      flows: ['Market', 'FII / DII Flows'],
      intraday: ['Discovery', 'Intraday'],
      radar: ['Discovery', 'Smart Money Radar'],
      genesis: ['Discovery', '5-Pillar Scanner'],
      alerts: ['Discovery', 'Alerts & Screens'],
      watchlist: ['Research', 'Watchlist'],
      scan: ['Research', 'Chart Terminal'],
      hub: ['Research', 'Company Dossier'],
      compare: ['Research', 'Compare'],
      events: ['Research', 'Events Calendar'],
      swinglab: ['Quant', 'Swing Lab (23 Strategies)'],
      portfolio: ['Quant', 'Portfolio'],
      briefing: ['Quant', 'Daily Briefing'],
      alpha: ['Quant', 'ALPHA Lab'],
      brokers: ['System', '12 Broker Guides'],
      assistant: ['System', 'Assistant'],
      datahealth: ['System', 'Data Integrity'],
    };

    function syncHubTop() {
      if (document.getElementById('bcAppShell')) {
        ctxBar.style.top = '';
        view.style.top = '';
        return;
      }
      const mobile = matchMedia('(max-width:760px)').matches;
      const top = Math.max(0, Math.round(header.getBoundingClientRect().bottom));
      const ctxH = !ctxBar.hidden ? Math.max(36, Math.round(ctxBar.getBoundingClientRect().height || 36)) : 0;
      ctxBar.style.top = (mobile ? top : 52) + 'px';
      view.style.top = ((mobile ? top : 52) + ctxH) + 'px';
    }

    function updateActiveButtons() {
      const cur = activeRoute || 'scan';
      bar.querySelectorAll('[data-hub]').forEach(b => b.classList.toggle('active', b.dataset.hub === cur));
      more.querySelectorAll('[data-mhub]').forEach(b => b.classList.toggle('active', b.dataset.mhub === cur));
      const moreActive = ['intraday', 'groups', 'swinglab', 'smartmoney', 'brokers', 'genesis', 'briefing', 'watchlist', 'compare', 'portfolio', 'flows', 'hub', 'alerts', 'alpha', 'events', 'datahealth', 'assistant'].includes(cur);
      bar.querySelector('#hubMoreBtn')?.classList.toggle('active', moreActive);
      document.body.dataset.hub = cur;
      const crumb = document.getElementById('bcBreadcrumb');
      if (crumb) {
        const pair = CRUMBS[cur] || ['', cur];
        crumb.innerHTML = pair[0] ? `<span class="bc-crumb-sep">/</span><span class="bc-crumb-grp">${BC.esc(pair[0])}</span><span class="bc-crumb-sep">/</span><span class="bc-crumb-cur">${BC.esc(pair[1])}</span>` : '';
      }
    }

    function closeOpenDialogs() {
      document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch {} });
    }
    const ROUTE_CHUNKS = {
      today: 'core',
      watchlist: 'core',
      portfolio: 'core',
      scan: 'chart',
      intraday: 'intraday',
      radar: 'discovery',
      alerts: 'discovery',
      briefing: 'discovery',
      genesis: 'discovery',
      compare: 'discovery',
      sectors: 'markets',
      groups: 'markets',
      smartmoney: 'markets',
      flows: 'markets',
      events: 'markets',
      hub: 'research',
      assistant: 'research',
      datahealth: 'research',
      swinglab: 'quant',
      alpha: 'quant',
      brokers: 'quant',
    };
    const loadedChunks = new Set(['core']);
    const chunkPromises = new Map();
    let _openEpoch = 0;

    function isV3Shell() {
      return !!document.getElementById('bcAppShell');
    }

    function renderChunkSkeleton(target, label) {
      if (!target) return;
      target.innerHTML = `<div class="bc-chunk-skeleton" aria-busy="true" aria-label="Loading ${BC.esc(label || 'module')}">
        <div class="bc-chunk-skeleton__bar" style="width:220px;height:20px"></div>
        <div class="bc-chunk-skeleton__bar" style="width:360px"></div>
        <div class="bc-chunk-skeleton__grid">
          <div class="bc-chunk-skeleton__card"></div>
          <div class="bc-chunk-skeleton__card"></div>
          <div class="bc-chunk-skeleton__card"></div>
        </div>
      </div>`;
    }

    function ensureChunk(chunkName) {
      if (!chunkName || chunkName === 'core' || loadedChunks.has(chunkName)) return Promise.resolve(true);
      if (chunkPromises.has(chunkName)) return chunkPromises.get(chunkName);
      const manifest = typeof window !== 'undefined' ? window.__BC_CHUNKS : null;
      const src = manifest && manifest[chunkName];
      if (!src) {
        loadedChunks.add(chunkName);
        return Promise.resolve(true);
      }
      const existing = [...document.scripts].find(s => (s.getAttribute('src') || '') === src);
      if (existing) {
        loadedChunks.add(chunkName);
        return Promise.resolve(true);
      }
      const p = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.async = false;
        s.onload = () => { loadedChunks.add(chunkName); resolve(true); };
        s.onerror = () => { chunkPromises.delete(chunkName); reject(new Error('Could not load bundle chunk: ' + src)); };
        document.head.appendChild(s);
      });
      chunkPromises.set(chunkName, p);
      return p;
    }

    async function openSwingShortlist() {
      const epoch = _openEpoch;
      try {
        await ensureRoute('radar');
        if (epoch === _openEpoch) BC.getModule('radar').openSwing();
      } catch {
        BC.toast('Unable to load Radar. Check your connection and retry.', 'warn');
      }
    }

    async function open3BO() {
      const epoch = _openEpoch;
      try {
        await ensureRoute('radar');
        if (epoch === _openEpoch) BC.getModule('radar').open3BO();
      } catch {
        BC.toast('Unable to load 3BO scan. Check your connection and retry.', 'warn');
      }
    }

    function openAllTools() {
      if (!more.open) more.showModal();
    }

    function ensureRoute(route) {
      return ensureChunk(ROUTE_CHUNKS[route] || 'core');
    }

    if (typeof BC?.setChunkLoaders === 'function') {
      BC.setChunkLoaders(ensureChunk, ensureRoute);
    }
    if (typeof window !== 'undefined') {
      window.__t1EnsureChart = () => ensureChunk('chart').then(() => {
        if (window.proChart?.draw) window.proChart.draw();
      });
    }

    let _prefetchScheduled = false;
    function scheduleChunkPrefetch() {
      if (_prefetchScheduled || typeof window === 'undefined' || !window.__BC_CHUNKS) return;
      _prefetchScheduled = true;
      const conn = navigator?.connection;
      if (conn?.saveData || /(^|-)2g$/.test(String(conn?.effectiveType || ''))) return;
      const queue = ['chart', 'discovery', 'markets', 'research', 'quant'];
      const step = () => {
        const next = queue.find(name => !loadedChunks.has(name) && window.__BC_CHUNKS?.[name]);
        if (!next) return;
        ensureChunk(next).catch(() => {}).finally(() => {
          setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(step, { timeout: 2500 }) : step()), 180);
        });
      };
      const trigger = () => ('requestIdleCallback' in window ? requestIdleCallback(step, { timeout: 3000 }) : setTimeout(step, 900));
      setTimeout(trigger, 900);
    }

    function open(route, pushHash = true) {
      const epoch = ++_openEpoch;
      closeOpenDialogs();
      if (!route || route === 'scan') {
        close(pushHash);
        // An explicit Chart link should select the chart even if Stock list was last used.
        if (route === 'scan' && matchMedia('(max-width:760px)').matches) {
          document.querySelector('.mobiletabs [data-mobile="chart"]')?.click();
        }
        return;
      }
      const scanView = document.getElementById('scanView');
      if (scanView) scanView.hidden = true;
      activeRoute = route;
      renderCtxBar();
      syncHubTop();
      view.hidden = false;
      view.scrollTop = 0;
      if (!isV3Shell()) document.body.style.overflow = 'hidden';
      else {
        view.style.top = '';
        document.body.style.overflow = '';
        if (window.scrollY > 0) window.scrollTo(0, 0);
      }
      updateActiveButtons();
      if (pushHash && location.hash !== '#' + route) {
        try { history.pushState({ bcRoute: route }, '', '#' + route); } catch { location.hash = route; }
      }

      let mod = BC.getModule(route);
      if (!mod) {
        const label = CRUMBS[route]?.[1] || route;
        renderChunkSkeleton(view, label);
        const recovery = (window.__BC_CHUNKS?.[ROUTE_CHUNKS[route]] ? ensureRoute(route) : (route === 'hub' ? new Promise((resolve, reject) => {
          const retry = document.createElement('script');
          retry.src = './scripts/research_hub.js?recovery=' + Date.now();
          retry.onload = () => resolve(true);
          retry.onerror = () => reject(new Error('Could not load scripts/research_hub.js'));
          document.head.append(retry);
        }) : Promise.resolve(true)));
        recovery.then(() => {
          if (epoch !== _openEpoch || activeRoute !== route) return;
          const recovered = BC.getModule(route);
          if (recovered) {
            try { recovered.render(view); updateActiveButtons(); updateBadge(); }
            catch (err) { showRouteError(route, err); }
          } else {
            showRouteError(route, new Error('Workspace module is not registered: ' + route));
          }
        }).catch(err => {
          if (epoch !== _openEpoch || activeRoute !== route) return;
          showRouteError(route, err);
        });
        updateBadge();
        return;
      }

      try { mod.render(view); }
      catch (err) { showRouteError(route, err); }
      updateActiveButtons();
      updateBadge();
      scheduleChunkPrefetch();
    }

    function showRouteError(route, err) {
      console.error('[T1 workspace]', route, err);
      const label = CRUMBS[route]?.[1] || route || 'Workspace';
      view.hidden = false;
      view.innerHTML = `<div class="bc-panel" style="margin:24px;padding:24px"><div style="font-size:11px;letter-spacing:1px;color:var(--bc-muted);text-transform:uppercase">Workspace diagnostic</div><h2 style="margin:8px 0">${BC.esc(label)} could not render</h2><p style="color:var(--bc-muted);line-height:1.6">The navigation click reached the application, but this workspace module failed to initialize. The error has been logged in the browser console.</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere;color:#b45353;font-size:12px"></pre><button type="button" class="bc-btn" id="bcRouteRetry">Retry ${BC.esc(label)}</button></div>`;
      const pre = view.querySelector('pre');
      if (pre) pre.textContent = String(err?.stack || err?.message || err || 'Unknown error');
      view.querySelector('#bcRouteRetry')?.addEventListener('click', () => open(route, false));
      updateActiveButtons();
    }

    function close(clearHash = true) {
      userNavigated = true;
      closeOpenDialogs();
      const scanView = document.getElementById('scanView');
      if (scanView) scanView.hidden = false;
      if (!activeRoute && view.hidden) { renderCtxBar(); return; }
      activeRoute = '';
      view.hidden = true;
      document.body.style.overflow = '';
      updateActiveButtons();
      renderCtxBar();
      if (clearHash && ROUTES.includes(resolveHash(location.hash.slice(1)))) {
        try { history.pushState({ bcRoute: 'scan' }, '', location.pathname + location.search); } catch {}
      }
      ensureChunk('chart').then(() => {
        if (typeof renderStock === 'function' && (!scanView || !scanView.hidden)) {
          try { renderStock(); } catch {}
        }
        if (typeof draw === 'function') setTimeout(() => draw(), 20);
        scheduleChunkPrefetch();
      }).catch(() => {
        if (typeof draw === 'function') setTimeout(() => draw(), 20);
      });
    }

    function updateBadge() {
      const badge = document.getElementById('bcAlertBadge');
      if (badge) {
        const count = BC.getModule('alerts')?.evaluateAllAlerts?.().triggeredCount || 0;
        badge.textContent = String(count);
        badge.hidden = count === 0;
      }
      const wBadge = document.getElementById('bcWatchBadge');
      if (wBadge) {
        const wCount = BC.getWatchlist ? BC.getWatchlist().size : 0;
        wBadge.textContent = String(wCount);
        wBadge.hidden = wCount === 0;
      }
    }

    /* ---------- Universal Command Palette (Workspaces · Sectors · Live Tape · All 3,309 NSE Cos) ---------- */
    function buildCmdEntries(q) {
      const query = BC.normalizeSearch(q).toLowerCase();
      const snap = BC.snapshot();
      const mc = BC.getMcSnapshot();
      const entries = [
        { group: 'Market', label: 'Overview — Market Regime & Selections', meta: '#today', run: () => open('today') },
        { group: 'Market', label: 'Markets — Sector Rotation & Heatmap', meta: '#sectors', run: () => open('sectors') },
        { group: 'Market', label: 'Groups — IBD Rankings, RRG, Matrix & Sector Map', meta: '#groups', run: () => open('groups') },
        { group: 'Market', label: 'Smart Money Tape — Displacement & EOD Replay', meta: '#smartmoney', run: () => open('smartmoney') },
        { group: 'Market', label: 'FII / DII Flows & Accumulation/Dist.', meta: '#flows', run: () => open('flows') },
        { group: 'Discovery', label: '5-Pillar Equity Research Scanner (All NSE)', meta: '#genesis', run: () => open('genesis') },
        { group: 'Discovery', label: 'Radar — Discovery, SMC & 12-Factor Scores', meta: '#radar', run: () => open('radar') },
        { group: 'Discovery', label: 'Intraday · 5m R1 / S1, Camarilla & 3m R1 waves', meta: '#intraday', run: () => open('intraday') },
        { group: 'Discovery', label: 'Swing shortlist · Earnings and breakouts', meta: '#radar', run: openSwingShortlist },
        { group: 'Discovery', label: 'Alerts Engine & Custom Screens', meta: '#alerts', run: () => open('alerts') },
        { group: 'Research', label: 'Watchlist — Saved Stocks, Notes & Walkthrough', meta: '#watchlist', run: () => open('watchlist') },
        { group: 'Research', label: 'Chart — Price Terminal & Watchlist', meta: 'Terminal', run: () => close() },
        { group: 'Research', label: 'Research — Company Dossier & XBRL Filings', meta: '#hub', run: () => open('hub') },
        { group: 'Research', label: 'Multi-Stock Comparison (up to 5)', meta: '#compare', run: () => open('compare') },
        { group: 'Research', label: 'Corporate Events & Earnings Calendar', meta: '#events', run: () => open('events') },
        { group: 'Quant', label: 'Swing Lab — 23 Strategies, VCP Radar & Portfolio Sim', meta: '#swinglab', run: () => open('swinglab') },
        { group: 'Quant', label: 'Edge Lab — Strategy Backtester', meta: 'Quant', run: () => { close(); (BC.ensureChunk?.('quant') || Promise.resolve()).then(() => document.getElementById('labBtn')?.click()); } },
        { group: 'Quant', label: 'Portfolio Intelligence & Risk Desk', meta: '#portfolio', run: () => open('portfolio') },
        { group: 'Quant', label: 'Daily Market Briefing', meta: '#briefing', run: () => open('briefing') },
        { group: 'Quant', label: 'Project ALPHA Research Lab', meta: '#alpha', run: () => open('alpha') },
        { group: 'System', label: '12 Broker Live Feed Guides & Local Runner', meta: '#brokers', run: () => open('brokers') },
        { group: 'System', label: 'Research Assistant (Local Grounded)', meta: '#assistant', run: () => open('assistant') },
        { group: 'System', label: 'Data Integrity & System Health Centre', meta: '#datahealth', run: () => open('datahealth') },
        { group: 'Action', label: 'Toggle Light / Dark Theme', meta: 'Theme', run: () => document.getElementById('themeToggle')?.click() },
        { group: 'Quant', label: 'Private paper trades & Telegram', meta: 'Swing + ALPHA', run: () => { close(); window.open('./paper/', '_blank', 'noopener,noreferrer'); } },
        { group: 'Action', label: 'Open Trade Journal', meta: 'Journal', run: () => { close(); document.getElementById('journalBtn')?.click(); } },
        { group: 'Action', label: 'Open Legacy Data Health Dialog', meta: 'Tools', run: () => { close(); (BC.ensureChunk?.('chart') || Promise.resolve()).then(() => document.getElementById('healthOpen')?.click()); } },
        { group: 'Action', label: 'Open Markets Tape', meta: 'Markets', run: () => { close(); (BC.ensureChunk?.('chart') || Promise.resolve()).then(() => document.getElementById('insights')?.click()); } },
        { group: 'Action', label: 'Sync EOD Prices', meta: 'Data', run: () => { close(); document.getElementById('syncEod')?.click(); } },
        { group: 'Action', label: 'Export Workspace Backup (JSON)', meta: 'Backup', run: () => exportWorkspaceBackup() },
        { group: 'Action', label: 'Import Workspace Backup (JSON)', meta: 'Restore', run: () => importWorkspaceBackup() },
      ];
      const matches = [];
      for (const e of entries) {
        if (!query || (e.label + ' ' + e.group + ' ' + e.meta).toLowerCase().includes(query)) matches.push(e);
      }

      // Matching Watchlist
      if (snap.watchlist.size) {
        let wc = 0;
        for (const sym of snap.watchlist) {
          const nm = mc.m?.[sym]?.[0] || snap.metricsMap.get(sym)?.name || '';
          if (query && !(sym + ' ' + nm + ' watchlist').toLowerCase().includes(query)) continue;
          matches.push({
            group: 'Watchlist',
            label: `★ ${sym}${nm ? ' — ' + nm.slice(0, 28) : ''}`,
            meta: 'Open',
            run: () => BC.openStock(sym, { list: [...snap.watchlist], label: 'Watchlist', originRoute: activeRoute || 'scan', originTitle: 'Watchlist' }),
          });
          if (++wc >= 5) break;
        }
      }

      // Matching Sectors (from live tape sectors)
      if (query && Array.isArray(snap.sectors)) {
        let secC = 0;
        for (const s of snap.sectors) {
          if (!s.name.toLowerCase().includes(query)) continue;
          matches.push({
            group: 'Sector',
            label: `${s.name} (${s.n} stocks)`,
            meta: s.quadrant || 'Rotation',
            run: () => {
              (BC.ensureRoute?.('sectors') || Promise.resolve()).then(() => { BC.getModule('sectors')?.selectSector?.(s.name); });
              open('sectors');
            },
          });
          if (++secC >= 5) break;
        }
      }

      // Stocks: live tape first, then full MCapital/NSE 3,309 universe (never fabricated!)
      const addedSyms = new Set();
      const stockLimit = query ? 12 : 6;
      let sc = 0;
      for (const x of snap.active) {
        if (query && !(x.symbol + ' ' + (x.name || '') + ' ' + (x.industry || '')).toLowerCase().includes(query)) continue;
        addedSyms.add(x.symbol);
        matches.push({
          group: 'Stock',
          label: x.symbol + (x.name ? ' — ' + x.name.slice(0, 30) : ''),
          meta: '₹' + BC.fmt(x.close, 1) + ' · RS ' + (x.rs ?? '—'),
          run: () => BC.openStock(x.symbol),
        });
        if (++sc >= stockLimit) break;
      }
      if (query && sc < stockLimit) {
        const exSyms = BC.getExtraIndex?.()?.symbols;
        if (exSyms && typeof exSyms === 'object') {
          const exHits = [];
          for (const [sym, m] of Object.entries(exSyms)) {
            if (addedSyms.has(sym) || !m) continue;
            const nm = m.name || mc?.m?.[sym]?.[0] || '';
            if (!(sym + ' ' + nm).toLowerCase().includes(query)) continue;
            exHits.push([sym, m, nm]);
          }
          exHits.sort((a, b) => (a[1].series === 'EQ' ? 0 : 1) - (b[1].series === 'EQ' ? 0 : 1) || String(b[1].first || '').localeCompare(String(a[1].first || '')) || a[0].localeCompare(b[0]));
          for (const [sym, m, nm] of exHits) {
            addedSyms.add(sym);
            matches.push({
              group: m.newListing ? 'New Listing' : `${m.series} Chart`,
              label: sym + (nm ? ' — ' + nm.slice(0, 30) : ''),
              meta: `₹${BC.fmt(m.close, 2)} · ${m.last} · ${m.n}D`,
              run: () => BC.openStock(sym, { targetRoute: 'scan', forceChart: true }),
            });
            if (++sc >= stockLimit) break;
          }
        }
      }
      if (query && sc < stockLimit && mc?.m) {
        for (const [sym, row] of Object.entries(mc.m)) {
          if (addedSyms.has(sym)) continue;
          const nm = row?.[0] || '';
          if (!(sym + ' ' + nm).toLowerCase().includes(query)) continue;
          matches.push({
            group: 'NSE Research',
            label: sym + (nm ? ' — ' + nm.slice(0, 30) : ''),
            meta: 'P/E ' + (BC.finite(row?.[2]) ? BC.fmt(row[2], 1) + '×' : '—') + ' · Hub',
            run: () => BC.openStock(sym, { targetRoute: 'hub' }),
          });
          if (++sc >= stockLimit) break;
        }
      }

      // Cross-dataset search over prebuilt search-index.json (filings, concalls, bulk/block deals)
      const idx = window.__t1SearchIndexCache;
      if (query && query.length >= 2 && idx?.schema === 't1-search-index-v1' && Array.isArray(idx.items)) {
        const CMD_SYNONYMS = {
          capex: ['capex', 'capacity', 'expansion', 'plant', 'greenfield', 'brownfield', 'commissioning'],
          buyback: ['buyback', 'repurchase'],
          debt: ['debt', 'borrowing', 'deleveraging', 'ncd', 'loan'],
          pledge: ['pledge', 'encumbrance', 'encumbered'],
          auditor: ['auditor', 'resignation', 'qualified'],
          order: ['order', 'contract', 'award', 'bagging'],
        };
        const terms = query.split(/\s+/).filter(Boolean);
        let ic = 0;
        for (const it of idx.items) {
          if (!it || !it.s || it.k === 'company') continue;
          const hay = it.k === 'filing'
            ? `${it.s} ${it.x || ''} ${it.ti || ''} ${(it.t || []).join(' ')}`
            : it.k === 'concall'
              ? `${it.s} ${it.c || ''} ${it.p || ''} concall summary`
              : `${it.s} ${it.cl || ''} ${it.side || ''} ${it.dt || ''} deal`;
          const low = hay.toLowerCase();
          if (!terms.every(t => {
            const alts = CMD_SYNONYMS[t];
            return alts ? alts.some(a => low.includes(a)) : low.includes(t);
          })) continue;
          if (it.k === 'filing') {
            const label = `${it.s} · ${(it.x || it.ti || 'Exchange filing').slice(0, 62)}`;
            matches.push({ group: 'Filing', kind: 'filing', label, meta: it.d || '', run: () => BC.openStock(it.s, { targetRoute: 'hub' }) });
          } else if (it.k === 'concall') {
            matches.push({ group: 'Concall', kind: 'concall', label: `${it.s} · ${it.p || 'Earnings Call'}${it.c ? ' — ' + it.c.slice(0, 30) : ''}`, meta: it.d || '', run: () => BC.openStock(it.s, { targetRoute: 'hub' }) });
          } else if (it.k === 'deal') {
            matches.push({ group: 'Deal', kind: 'deal', label: `${it.s} · ${String(it.side || '').toUpperCase()} ₹${BC.fmt(it.val, 1)} cr — ${(it.cl || 'Investor').slice(0, 32)}`, meta: it.d || '', run: () => BC.openStock(it.s, { targetRoute: 'hub' }) });
          }
          if (++ic >= 12) break;
        }
      }
      return matches;
    }

    function renderCmd() {
      const inp = cmd.querySelector('#bcCmdInput');
      const list = cmd.querySelector('#bcCmdList');
      cmdItems = buildCmdEntries(inp.value);
      cmdIndex = Math.min(cmdIndex, Math.max(0, cmdItems.length - 1));
      if (!cmdItems.length) {
        list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--bc-muted);font-size:12.5px">No matching workspaces, sectors, filings, or symbols.</div>';
        return;
      }
      const idxTotal = window.__t1SearchIndexCache?.total;
      const hint = !inp.value.trim() && idxTotal
        ? `<div class="bc-cmd-hint">Indexed across ${idxTotal.toLocaleString('en-IN')} filings, concalls, deals &amp; companies — type 2+ characters to search all.</div>`
        : '';
      list.innerHTML = hint + cmdItems.map((it, i) => `<button type="button" class="bc-cmd-item ${i === cmdIndex ? 'selected' : ''}" data-ci="${i}" ${it.kind ? `data-k="${it.kind}"` : ''}>
        <span>${it.kind ? `<i class="bc-gsearch-badge bc-k-${it.kind}">${BC.esc(it.group)}</i> ` : ''}${BC.esc(it.label)}</span><small>${BC.esc(it.group)} · ${BC.esc(it.meta)}</small>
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
      if (typeof window.__t1GetSearchIndex === 'function' && !window.__t1SearchIndexCache) {
        window.__t1GetSearchIndex().then(() => { if (cmd.open) renderCmd(); }).catch(() => {});
      }
      if (!BC.getExtraIndex?.() && typeof BC.loadExtraCharts === 'function') {
        BC.loadExtraCharts().then(() => { if (cmd.open) renderCmd(); }).catch(() => {});
      }
    }

    /* ---------- Wire Events ---------- */
    // Capture workspace navigation before child handlers; this makes Companies routing deterministic.
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-hub]');
      if (!b || !bar.contains(b)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      open(b.dataset.hub);
    }, true);
    bar.querySelector('[data-action="edgelab"]')?.addEventListener('click', () => { close(true); (BC.ensureChunk?.('quant') || Promise.resolve()).then(() => document.getElementById('labBtn')?.click()); });
    bar.querySelector('[data-action="journal"]')?.addEventListener('click', () => { close(true); document.getElementById('journalBtn')?.click(); });
    bar.querySelector('#hubMoreBtn').onclick = openAllTools;
    bar.querySelector('#bcAllToolsBtn')?.addEventListener('click', openAllTools);
    bar.querySelector('#bcCmdOpen')?.addEventListener('click', openCmd);
    bar.querySelector('#bcRailToggle')?.addEventListener('click', () => {
      const next = document.body.dataset.sidebar === 'collapsed' ? '0' : '1';
      savePref('bc-sidebar-collapsed', next);
      applyRailState();
      if (typeof draw === 'function') setTimeout(() => draw(), 160);
    });

    more.querySelector('#bcMoreClose').onclick = () => more.close();
    more.querySelectorAll('[data-mhub]').forEach(b => b.onclick = () => { more.close(); open(b.dataset.mhub); });
    more.querySelector('#bcMoreTape')?.addEventListener('click', () => { more.close(); close(true); (BC.ensureChunk?.('chart') || Promise.resolve()).then(() => document.getElementById('insights')?.click()); });
    more.querySelector('#bcMoreSwingShortlist')?.addEventListener('click', () => { more.close(); openSwingShortlist(); });
    more.querySelector('#bcMore3BO')?.addEventListener('click', () => { more.close(); open3BO(); });
    more.querySelector('#bcMoreEdgeLab')?.addEventListener('click', () => { more.close(); close(true); (BC.ensureChunk?.('quant') || Promise.resolve()).then(() => document.getElementById('labBtn')?.click()); });
    more.querySelector('#bcMorePaper')?.addEventListener('click', () => { more.close(); window.open('./paper/', '_blank', 'noopener,noreferrer'); });
    more.querySelector('#bcMoreJournal')?.addEventListener('click', () => { more.close(); close(true); document.getElementById('journalBtn')?.click(); });
    more.querySelector('#bcMoreData')?.addEventListener('click', () => { more.close(); document.getElementById('dataBtn')?.click(); });
    more.querySelector('#bcMoreDiag')?.addEventListener('click', () => { more.close(); document.getElementById('nseDiag-open')?.click(); });
    more.querySelector('#bcMoreTour')?.addEventListener('click', () => { more.close(); close(true); document.getElementById('tourOpen')?.click(); });
    more.querySelector('#bcMoreExport')?.addEventListener('click', () => { more.close(); exportWorkspaceBackup(); });
    more.querySelector('#bcMoreImport')?.addEventListener('click', () => { more.close(); importWorkspaceBackup(); });
    more.querySelector('#bcMoreCmd').onclick = () => { more.close(); openCmd(); };
    more.querySelector('#bcMoreTheme').onclick = () => { more.close(); document.getElementById('themeToggle')?.click(); };
    more.onclick = e => { if (e.target === more) more.close(); };

    cmd.querySelector('#bcCmdInput').oninput = () => { cmdIndex = 0; renderCmd(); };
    cmd.querySelector('#bcCmdInput').onkeydown = e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdIndex = (cmdIndex + 1) % Math.max(1, cmdItems.length); renderCmd(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIndex = (cmdIndex - 1 + Math.max(1, cmdItems.length)) % Math.max(1, cmdItems.length); renderCmd(); }
      else if (e.key === 'Enter' && cmdItems[cmdIndex]) { e.preventDefault(); const fn = cmdItems[cmdIndex].run; cmd.close(); fn(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cmd.close(); }
    };
    cmd.onclick = e => { if (e.target === cmd) cmd.close(); };

    document.querySelectorAll('#deskNav button').forEach(b => b.addEventListener('click', () => close(true), { capture: true }));

    const isEditable = el => !!(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
    // Bug B Fix: unify Chart #prev/#next and ArrowLeft/ArrowRight with originating BC.ctx list
    // so navigating from a filtered Radar/Discover list never diverges from #bcCtxBar.
    const stepCtxFromChart = (e, delta) => {
      const c = BC.ctx?.get?.();
      if (!c?.list || c.list.length <= 1) return false;
      if (activeRoute && activeRoute !== 'scan') return false;
      e.preventDefault();
      e.stopImmediatePropagation();
      BC.ctx.step(delta, 'scan');
      return true;
    };
    document.addEventListener('click', e => {
      const btn = e.target.closest?.('#prev, #next');
      if (!btn) return;
      stepCtxFromChart(e, btn.id === 'next' ? 1 : -1);
    }, true);
    document.addEventListener('click', e => {
      const row = e.target.closest?.('#list [data-symbol]');
      if (!row || !row.dataset.symbol) return;
      const sym = String(row.dataset.symbol).trim().toUpperCase();
      const c = BC.ctx?.get?.();
      if (c && c.list?.includes(sym)) BC.ctx.set({ symbol: sym });
      else if (c?.symbol) BC.ctx.set({ symbol: sym, list: [...document.querySelectorAll('#list [data-symbol]')].map(el => el.dataset.symbol).slice(0, 200), label: 'Chart list', originRoute: 'scan', originTitle: 'Chart' });
    }, false);

    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmd();
        return;
      }
      if (e.key === 'Escape' && activeRoute && !document.querySelector('dialog[open]')) {
        close(true);
        return;
      }
      if (isEditable(e.target) || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey) return;
      const c = BC.ctx?.get?.();
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.altKey && !e.shiftKey && (!activeRoute || activeRoute === 'scan') && c?.list?.length > 1) {
        stepCtxFromChart(e, e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (e.key === '[' && c?.list?.length > 1) {
        e.preventDefault();
        BC.ctx.step(-1, activeRoute === 'hub' ? 'hub' : 'scan');
      } else if (e.key === ']' && c?.list?.length > 1) {
        e.preventDefault();
        BC.ctx.step(1, activeRoute === 'hub' ? 'hub' : 'scan');
      } else if (e.altKey && e.key.toLowerCase() === 'r' && c?.symbol) {
        e.preventDefault();
        BC.openStock(c.symbol, { keepCtx: true, targetRoute: 'hub' });
      } else if (e.altKey && e.key.toLowerCase() === 'c' && c?.symbol) {
        e.preventDefault();
        BC.openStock(c.symbol, { keepCtx: true, forceChart: true, targetRoute: 'scan' });
      }
    }, true);

    window.addEventListener('resize', () => {
      applyRailState();
      syncHubTop();
    });
    const ROUTE_ALIASES = { sector: 'sectors', research: 'hub' };
    const resolveHash = raw => ROUTE_ALIASES[raw] || raw;
    const syncRouteFromLocation = () => {
      const h = resolveHash(location.hash.slice(1));
      if (ROUTES.includes(h)) open(h, false);
      else if (h === 'scan' || h === '') close(false);
    };
    window.addEventListener('hashchange', syncRouteFromLocation);
    window.addEventListener('popstate', syncRouteFromLocation);
    window.addEventListener('bc-ctx-change', renderCtxBar);

    const rerenderActive = () => {
      updateBadge();
      renderCtxBar();
      if (activeRoute && !view.hidden) {
        try { BC.getModule(activeRoute)?.render(view); }
        catch (err) { showRouteError(activeRoute, err); }
      }
    };
    const closeToolsMenu = () => {
      const um = document.getElementById('utilityMenu');
      if (um) um.open = false;
    };
    document.addEventListener('click', ev => {
      const um = document.getElementById('utilityMenu');
      if (um?.open && um.contains(ev.target) && ev.target.closest?.('.utilityItems button, .utilityItems a')) {
        setTimeout(() => { um.open = false; }, 0);
      }
    }, true);
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeToolsMenu(); });
    document.addEventListener('t1:fundamentals-updated', rerenderActive);
    document.addEventListener('breakouts-theme-change', rerenderActive);
    window.addEventListener('prices-ready', rerenderActive);
    window.addEventListener('prices-active', rerenderActive);
    window.addEventListener('bc-live-data', rerenderActive);
    window.addEventListener('bc-taxonomy-ready', rerenderActive);
    window.addEventListener('bc-groups-ready', rerenderActive);
    window.addEventListener('bc-regime-ready', rerenderActive);
    window.addEventListener('bc-extra-ready', rerenderActive);
    window.BCGroups?.ensureTaxonomy?.();
    window.BCRegime?.ensureLoaded?.();

    let baselinePromise = null;
    const ensureBaselineMetrics = () => {
      if (Object.keys(window.__bcMc?.mc?.m || {}).length) return Promise.resolve(window.__bcMc.mc);
      if (baselinePromise) return baselinePromise;
      baselinePromise = (async () => {
        if (typeof window.__t1LoadCompanyMetricsBaseline === 'function') {
          try {
            await window.__t1LoadCompanyMetricsBaseline();
            if (Object.keys(window.__bcMc?.mc?.m || {}).length) return window.__bcMc.mc;
          } catch (err) {
            console.warn('[T1 baseline]', err);
          }
        }
        const res = await fetch('./data/company-metrics-baseline.json', { cache: 'no-store', credentials: 'omit' });
        if (!res.ok) throw new Error('Baseline HTTP ' + res.status);
        const payload = await res.json();
        if (!payload || typeof payload.m !== 'object' || !Object.keys(payload.m).length) {
          throw new Error('Baseline missing company metrics');
        }
        const prev = window.__bcMc?.mc || {};
        const merged = {
          q: { ...(payload.q || {}), ...(prev.q || {}) },
          h: { ...(payload.h || {}), ...(prev.h || {}) },
          m: { ...(payload.m || {}), ...(prev.m || {}) },
          p: payload.p || prev.p || {},
          s: payload.s || prev.s || {},
          i: Array.isArray(payload.i) && payload.i.length ? payload.i : (prev.i || []),
        };
        window.__bcMc = {
          ...(window.__bcMc || {}),
          mc: merged,
          date: payload.asOf || window.__bcMc?.date || '',
          baselineSource: payload.source || 'Third-party fallback',
        };
        document.dispatchEvent(new CustomEvent('t1:fundamentals-updated', {
          detail: { ok: true, baselineOnly: true, asOf: window.__bcMc.date, companies: Object.keys(merged.m).length },
        }));
        return merged;
      })().catch(err => {
        console.warn('[T1 baseline fallback]', err);
        return null;
      }).finally(() => {
        baselinePromise = null;
      });
      return baselinePromise;
    };
    window.__t1EnsureBaselineMetrics = ensureBaselineMetrics;

    let searchIdxPromise = null;
    window.__t1GetSearchIndex = () => {
      if (window.__t1SearchIndexCache?.schema === 't1-search-index-v1') return Promise.resolve(window.__t1SearchIndexCache);
      if (searchIdxPromise) return searchIdxPromise;
      searchIdxPromise = fetch('./data/search-index.json', { cache: 'no-store' })
        .then(r => {
          if (!r.ok) return r.status === 404 ? { _missing: true } : null;
          return r.json();
        })
        .then(data => {
          if (data?.schema === 't1-search-index-v1' && Array.isArray(data.items)) {
            window.__t1SearchIndexCache = data;
            return data;
          }
          return data;
        })
        .catch(() => null)
        .finally(() => { searchIdxPromise = null; });
      return searchIdxPromise;
    };

    const BACKUP_KEYS = [
      'breakouts-watchlist-v1',
      'breakouts-research-v1',
      'breakouts-portfolios-v2',
      'breakouts-portfolio-v1',
      'breakouts-custom-screens-v1',
      'breakouts-alerts-v1',
      'breakouts-alert-history-v1',
      'breakouts-swing-trials-v1',
      'breakouts-theme-v1',
      'bcl-log-scale-v1',
      't1-swing-board-v1',
      't1-today-wf-v1',
      'bc-catalysts-manual-v1',
      'bc-catalysts-notes-v1',
      'bc-catalysts-last-visit-v1',
      'breakouts-swing-v1:' + location.pathname.replace(/index\.html$/, '') + 'plans-actual',
    ];
    function exportWorkspaceBackup() {
      const store = {};
      for (const k of BACKUP_KEYS) {
        try {
          const raw = localStorage.getItem(k);
          if (raw !== null) store[k] = JSON.parse(raw);
        } catch {
          try { const raw = localStorage.getItem(k); if (raw !== null) store[k] = raw; } catch {}
        }
      }
      const payload = {
        schema: 't1-workspace-backup-v1',
        exportedAt: new Date().toISOString(),
        excluded: ['IndexedDB EOD price cache', 'IndexedDB broker fills & tags (export via Journal CSV)'],
        keys: store,
      };
      BC.downloadFile(`t1-workspace-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json');
      try { localStorage.setItem('t1-last-backup-v1', payload.exportedAt); } catch {}
      BC.toast(`Workspace backup exported (${Object.keys(store).length} sections; IndexedDB excluded)`);
    }
    function safeRestoreLocal(parsed) {
      if (window.__t1TodayTools?.restoreBackupPayload) {
        return window.__t1TodayTools.restoreBackupPayload(parsed, localStorage);
      }
      if (!parsed || parsed.schema !== 't1-workspace-backup-v1' || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
        throw new Error('Invalid workspace backup schema');
      }
      const allow = new Set(BACKUP_KEYS);
      const entries = Object.entries(parsed.keys).filter(([k, v]) => allow.has(k) && v !== undefined);
      if (!entries.length) throw new Error('Backup contains no recognized workspace sections');
      const snapPrev = entries.map(([k]) => [k, localStorage.getItem(k)]);
      const modified = [];
      try {
        for (const [k, v] of entries) {
          const next = typeof v === 'string' ? v : JSON.stringify(v);
          localStorage.setItem(k, next);
          if (localStorage.getItem(k) !== next) throw new Error(`Write verification failed for ${k}`);
          modified.push(k);
        }
        return modified.length;
      } catch (err) {
        for (let i = modified.length - 1; i >= 0; i--) {
          const k = modified[i];
          const oldVal = snapPrev.find(([sk]) => sk === k)?.[1];
          try {
            if (oldVal === null || oldVal === undefined) localStorage.removeItem(k);
            else localStorage.setItem(k, oldVal);
          } catch {}
        }
        const differing = snapPrev.filter(([k, oldVal]) => localStorage.getItem(k) !== oldVal).map(([k]) => k);
        if (differing.length) {
          throw new Error(`PARTIAL RECOVERY WARNING (${err.message || 'write failed'}) — could not restore: ${differing.join(', ')}. Export current state before reloading.`);
        }
        throw new Error(`Restore rolled back (${err.message || 'write failed'}) — all ${snapPrev.length} checked key(s) verified equal to original.`);
      }
    }
    function importWorkspaceBackup() {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f || f.size > 5 * 1024 * 1024) { BC.toast('Select a JSON backup under 5 MB', 'warn'); return; }
        try {
          const parsed = JSON.parse(await f.text());
          const restored = safeRestoreLocal(parsed);
          BC.toast(`Restored ${restored} workspace section(s) — reload to apply all views`);
          updateBadge();
          rerenderActive();
        } catch (err) {
          BC.toast('Backup restore failed: ' + (err.message || 'invalid file'), 'warn');
        }
      };
      input.click();
    }
    window.__t1ExportWorkspaceBackup = exportWorkspaceBackup;
    window.__t1ImportWorkspaceBackup = importWorkspaceBackup;

    let userNavigated = false;
    const rawOpen = open;
    const wrappedOpen = (route, pushHash = true) => {
      userNavigated = true;
      closeToolsMenu();
      if ((route === 'hub' || route === 'genesis' || route === 'radar') && !Object.keys(window.__bcMc?.mc?.m || {}).length) {
        ensureBaselineMetrics();
      }
      if (route === 'hub' && !BC.getModule('hub')) {
        ensureRoute('hub').catch(() => {});
      }
      return rawOpen(route, pushHash);
    };
    window.BCHub = { open: wrappedOpen, openSwingShortlist, open3BO, openAllTools, close, openCmd, updateBadge, ensureChunk, ensureRoute, routes: () => [...ROUTES], current: () => activeRoute };
    updateBadge();
    renderCtxBar();
    updateActiveButtons();

    // Respect deep link or land on Overview (#today) when daily_picks.json is available.
    const initHash = resolveHash(location.hash.slice(1));
    if (ROUTES.includes(initHash)) {
      setTimeout(() => wrappedOpen(initHash, false), 20);
    } else if (initHash === 'scan') {
      ensureChunk('chart').then(() => { if (typeof draw === 'function') draw(); });
    } else if (!initHash) {
      fetch('./data/daily_picks.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (d && d.schema === 2 && !userNavigated && !activeRoute && !location.hash) wrappedOpen('today', false);
          else { ensureChunk('chart').then(() => { if (typeof draw === 'function') draw(); }); scheduleChunkPrefetch(); }
        })
        .catch(() => { ensureChunk('chart').then(() => { if (typeof draw === 'function') draw(); }); scheduleChunkPrefetch(); });
    } else {
      ensureChunk('chart');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
