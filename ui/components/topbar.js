/* Breakout Charts T1 v2 — Top Bar & Global Search (T4, T5, T6) */
(() => {
  'use strict';
  const { esc } = window.T1UI;
  const State = window.T1State;
  const Router = window.T1Router;
  const Data = window.T1Data;

  const TAB_META = [
    { id: 'market', label: 'Market' },
    { id: 'charts', label: 'Charts' },
    { id: 'fundamentals', label: 'Fundamentals' },
    { id: 'screener', label: 'Screener' },
    { id: 'groups', label: 'Groups' },
  ];

  const ICONS = {
    logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18V12"/><path d="M9 18V8"/><path d="M14 18v-5"/><path d="M19 18V5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.09a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  let searchItems = [];
  let searchIdx = 0;

  function render() {
    const host = document.getElementById('appTopbar');
    if (!host) return;
    const cur = Router.getCurrent();
    const dark = State.getTheme() === 'dark';

    host.innerHTML = `
      <div class="topbar-inner">
        <button type="button" class="brand" id="brandBtn" aria-label="Go to Market tab">
          <span class="brand-mark" aria-hidden="true">${ICONS.logo}</span>
          <span>Breakout Charts</span>
          <span class="brand-sub">T1</span>
        </button>

        <nav class="nav-tabs" aria-label="Primary navigation">
          ${TAB_META.map(t => {
            const active = cur.route === t.id;
            const sym = (t.id === 'charts' || t.id === 'fundamentals') ? State.getSymbol() : '';
            const href = Router.buildHash(t.id, { symbol: sym });
            return `<a class="nav-tab" href="${esc(href)}" data-tab="${t.id}" ${active ? 'aria-current="page"' : ''}>${esc(t.label)}</a>`;
          }).join('')}
        </nav>

        <div class="topbar-spacer"></div>

        <div class="topbar-actions">
          <button type="button" class="search-trigger" id="globalSearchBtn" aria-label="Open global search">
            ${ICONS.search}
            <span class="search-trigger-label">Search symbol or view…</span>
            <span class="kbd" aria-hidden="true">⌘K</span>
          </button>
          <button type="button" class="icon-btn" id="themeSwitchBtn" aria-label="${dark ? 'Switch to light theme' : 'Switch to dark theme'}" aria-pressed="${dark}" title="${dark ? 'Light theme' : 'Dark theme'}">
            ${dark ? ICONS.sun : ICONS.moon}
            <span class="icon-btn-label">${dark ? 'Light' : 'Dark'}</span>
          </button>
          <a class="icon-btn ${cur.route === 'settings' ? 'active' : ''}" href="#/settings/journal" id="settingsBtn" aria-label="Settings" ${cur.route === 'settings' ? 'aria-current="page"' : ''} title="Settings">
            ${ICONS.settings}
            <span class="icon-btn-label">Settings</span>
          </a>
        </div>
      </div>
    `;

    host.querySelector('#brandBtn')?.addEventListener('click', () => Router.navigate('market'));
    host.querySelector('#globalSearchBtn')?.addEventListener('click', openSearch);
    host.querySelector('#themeSwitchBtn')?.addEventListener('click', () => {
      State.toggleTheme();
      render();
    });
  }

  function buildSearchCatalog(query) {
    const q = String(query || '').trim().toUpperCase();
    const cur = Router.getCurrent();
    const targetRoute = cur.route === 'fundamentals' ? 'fundamentals' : 'charts';
    const items = [];

    // Routes & Settings
    const navEntries = [
      { group: 'Tabs', label: 'Market', meta: '#/market', run: () => Router.navigate('market') },
      { group: 'Tabs', label: 'Charts', meta: '#/charts', run: () => Router.navigate('charts') },
      { group: 'Tabs', label: 'Fundamentals', meta: '#/fundamentals', run: () => Router.navigate('fundamentals') },
      { group: 'Tabs', label: 'Screener', meta: '#/screener', run: () => Router.navigate('screener') },
      { group: 'Tabs', label: 'Groups', meta: '#/groups', run: () => Router.navigate('groups') },
      { group: 'Settings', label: 'Journal', meta: '#/settings/journal', run: () => Router.navigate('settings', { sub: 'journal' }) },
      { group: 'Settings', label: 'Edge Lab', meta: '#/settings/edgelab', run: () => Router.navigate('settings', { sub: 'edgelab' }) },
      { group: 'Settings', label: 'Tools (Position Sizer & Watchlist)', meta: '#/settings/tools', run: () => Router.navigate('settings', { sub: 'tools' }) },
      { group: 'Settings', label: 'Data health', meta: '#/settings/datahealth', run: () => Router.navigate('settings', { sub: 'datahealth' }) },
      { group: 'Settings', label: 'Backup & Restore', meta: '#/settings/backup', run: () => Router.navigate('settings', { sub: 'backup' }) },
    ];
    for (const e of navEntries) {
      if (!q || e.label.toUpperCase().includes(q) || e.meta.toUpperCase().includes(q) || e.group.toUpperCase().includes(q)) {
        items.push(e);
      }
    }

    // Watchlist symbols
    const wl = State.getWatchlistEntries();
    for (const w of wl) {
      if (!q || w.symbol.includes(q) || w.theme.toUpperCase().includes(q)) {
        items.push({
          group: 'Watchlist',
          label: w.symbol,
          meta: `★ Watchlist · ${targetRoute === 'fundamentals' ? 'Fundamentals' : 'Chart'}`,
          run: () => Router.navigate(targetRoute, { symbol: w.symbol, list: wl.map(x => x.symbol), listLabel: 'Watchlist' }),
        });
      }
    }

    // Real taxonomy symbols (when loaded)
    const tax = Data.getCached('taxonomy');
    const taxMap = tax?.ok ? (tax.data?.map || {}) : {};
    const taxSectors = tax?.ok ? (tax.data?.sectors || []) : [];
    const taxGroups = tax?.ok ? (tax.data?.groups || []) : [];
    if (tax?.ok && taxMap) {
      let matches = [];
      for (const [sym, info] of Object.entries(taxMap)) {
        const sector = Array.isArray(info) ? (taxSectors[info[0]] || '') : (info?.sector || '');
        const grp = Array.isArray(info) ? (taxGroups[info[1]] || '') : (info?.group || '');
        if (!q || sym.includes(q) || String(sector).toUpperCase().includes(q) || String(grp).toUpperCase().includes(q)) {
          matches.push({ sym, sector: String(sector || ''), grp: String(grp || '') });
        }
        if (!q && matches.length >= 10) break;
      }
      if (q) {
        matches.sort((a, b) => {
          const ap = a.sym.startsWith(q) ? 0 : 1;
          const bp = b.sym.startsWith(q) ? 0 : 1;
          return ap - bp || a.sym.localeCompare(b.sym);
        });
      }
      for (const m of matches.slice(0, q ? 25 : 8)) {
        items.push({
          group: 'Companies',
          label: m.sym,
          meta: [m.sector, m.grp].filter(Boolean).join(' · ') || 'NSE',
          run: () => Router.navigate(targetRoute, { symbol: m.sym }),
        });
      }
    } else if (q && /^[A-Z0-9&_.-]{1,20}$/.test(q)) {
      items.push({
        group: 'Symbol',
        label: q,
        meta: `Open ${q} in ${targetRoute}`,
        run: () => Router.navigate(targetRoute, { symbol: q }),
      });
    }

    return items;
  }

  function renderSearchResults(modal, query) {
    searchItems = buildSearchCatalog(query);
    if (searchIdx >= searchItems.length) searchIdx = 0;
    const listEl = modal.querySelector('#searchResults');
    if (!listEl) return;

    if (!searchItems.length) {
      listEl.innerHTML = `<div class="state-box" style="border:0;padding:16px">
        <div class="state-title">No matches for "${esc(query)}"</div>
        <p class="state-text">Try an NSE symbol (e.g. TCS, INFY, HDFCBANK), sector name, or settings section.</p>
      </div>`;
      return;
    }

    let html = '';
    let lastGroup = '';
    searchItems.forEach((item, i) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        html += `<div class="search-group-label">${esc(item.group)}</div>`;
      }
      html += `<button type="button" class="search-item ${i === searchIdx ? 'active' : ''}" data-sidx="${i}">
        <span>${esc(item.label)}</span>
        <span class="search-item-meta">${esc(item.meta)}</span>
      </button>`;
    });
    listEl.innerHTML = html;

    listEl.querySelectorAll('[data-sidx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.sidx);
        closeSearch();
        searchItems[idx]?.run();
      });
    });
  }

  async function openSearch() {
    const modal = document.getElementById('searchModal');
    if (!modal) return;
    modal.hidden = false;
    searchIdx = 0;
    modal.innerHTML = `
      <div class="modal-panel">
        <div class="modal-search-row">
          ${ICONS.search}
          <input id="globalSearchInput" class="modal-search-input" type="search" placeholder="Search symbol, sector, tab, or setting…" autocomplete="off" spellcheck="false" aria-label="Search symbol or view">
          <button type="button" class="btn btn-sm" id="globalSearchClose">Esc</button>
        </div>
        <div id="searchResults" class="modal-results" role="listbox" aria-label="Search results"></div>
      </div>
    `;

    const input = modal.querySelector('#globalSearchInput');
    renderSearchResults(modal, '');
    input?.focus();

    // Load taxonomy lazily in background so search gets all 2,950 real NSE companies
    if (!Data.getCached('taxonomy')) {
      Data.fetchFeed('taxonomy').then(() => {
        if (!modal.hidden) {
          const cur = modal.querySelector('#globalSearchInput');
          if (cur) renderSearchResults(modal, cur.value || '');
        }
      });
    }

    input?.addEventListener('input', () => {
      searchIdx = 0;
      renderSearchResults(modal, input.value);
    });
    input?.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (searchItems.length) searchIdx = (searchIdx + 1) % searchItems.length;
        renderSearchResults(modal, input.value);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (searchItems.length) searchIdx = (searchIdx - 1 + searchItems.length) % searchItems.length;
        renderSearchResults(modal, input.value);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = searchItems[searchIdx];
        if (picked) {
          closeSearch();
          picked.run();
        }
      }
    });
    modal.querySelector('#globalSearchClose')?.addEventListener('click', closeSearch);
    modal.onclick = e => {
      if (e.target === modal) closeSearch();
    };
  }

  function closeSearch() {
    const modal = document.getElementById('searchModal');
    if (modal) {
      modal.hidden = true;
      modal.innerHTML = '';
    }
  }

  window.T1Topbar = { render, openSearch, closeSearch };
})();
