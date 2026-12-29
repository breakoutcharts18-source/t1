/* Breakout Charts T1 v2 — Hash URL Router
 * Each of the 5 primary tabs and 5 Settings views has its own URL.
 */
(() => {
  'use strict';

  const PRIMARY_TABS = ['market', 'charts', 'fundamentals', 'screener', 'groups'];
  const SETTINGS_SECTIONS = ['journal', 'edgelab', 'tools', 'datahealth', 'backup'];

  const handlers = new Set();
  let current = { route: 'market', sub: '', symbol: '' };

  function parseHash(rawHash = location.hash) {
    const cleaned = String(rawHash || '').replace(/^#\/?/, '').trim();
    const parts = cleaned.split('/').filter(Boolean);
    const first = (parts[0] || '').toLowerCase();
    const second = parts[1] || '';

    if (PRIMARY_TABS.includes(first)) {
      let symbol = '';
      if ((first === 'charts' || first === 'fundamentals') && second) {
        try { symbol = decodeURIComponent(second).toUpperCase().replace(/[^A-Z0-9&_.-]/g, ''); }
        catch { symbol = second.toUpperCase().replace(/[^A-Z0-9&_.-]/g, ''); }
      }
      return { route: first, sub: '', symbol };
    }
    if (first === 'settings') {
      const sub = SETTINGS_SECTIONS.includes(second.toLowerCase()) ? second.toLowerCase() : 'journal';
      return { route: 'settings', sub, symbol: '' };
    }
    return { route: 'market', sub: '', symbol: '' };
  }

  function buildHash(route, opts = {}) {
    if (route === 'settings') {
      const sub = SETTINGS_SECTIONS.includes(opts.sub) ? opts.sub : 'journal';
      return `#/settings/${sub}`;
    }
    const r = PRIMARY_TABS.includes(route) ? route : 'market';
    if ((r === 'charts' || r === 'fundamentals') && opts.symbol) {
      return `#/${r}/${encodeURIComponent(opts.symbol)}`;
    }
    return `#/${r}`;
  }

  function navigate(route, opts = {}) {
    const State = window.T1State;
    if (opts.symbol && State) {
      State.setSymbol(opts.symbol, { list: opts.list, listLabel: opts.listLabel });
    }
    const sym = (route === 'charts' || route === 'fundamentals')
      ? (opts.symbol || State?.getSymbol() || '')
      : '';
    const nextHash = buildHash(route, { sub: opts.sub, symbol: sym });
    if (location.hash === nextHash) {
      sync();
    } else {
      location.hash = nextHash;
    }
  }

  function sync() {
    const parsed = parseHash();
    const State = window.T1State;
    if ((parsed.route === 'charts' || parsed.route === 'fundamentals') && parsed.symbol && State) {
      if (State.getSymbol() !== parsed.symbol) State.setSymbol(parsed.symbol);
    }
    current = parsed;
    for (const fn of handlers) {
      try { fn({ ...current }); } catch (err) { console.error('[T1Router]', err); }
    }
  }

  function start() {
    window.addEventListener('hashchange', sync);
    if (!location.hash || location.hash === '#' || location.hash === '#/') {
      history.replaceState(null, '', '#/market');
    }
    sync();
  }

  window.T1Router = {
    PRIMARY_TABS,
    SETTINGS_SECTIONS,
    parseHash,
    buildHash,
    navigate,
    getCurrent() { return { ...current }; },
    subscribe(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    start,
  };
})();
