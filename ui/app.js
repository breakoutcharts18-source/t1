/* Breakout Charts T1 v2 — Application Bootstrap */
(() => {
  'use strict';

  const Views = {
    market: () => window.T1Views.market,
    charts: () => window.T1Views.charts,
    fundamentals: () => window.T1Views.fundamentals,
    screener: () => window.T1Views.screener,
    groups: () => window.T1Views.groups,
    settings: () => window.T1Views.settings,
  };

  function renderFooter() {
    const el = document.getElementById('appFooter');
    if (!el) return;
    el.innerHTML = `
      <span>Breakout Charts T1 · Indian equity research terminal</span>
      <span>Data sources &amp; freshness shown per section · Legacy terminal: <a href="./index.html">Open v1</a></span>
    `;
  }

  let activeView = null;

  function renderRoute(ctx) {
    window.T1Topbar.render();
    const main = document.getElementById('appMain');
    if (!main) return;
    if (activeView && typeof activeView.cleanup === 'function') {
      try { activeView.cleanup(); } catch {}
    }
    const view = Views[ctx.route]?.();
    activeView = view || null;
    if (!view || typeof view.render !== 'function') {
      main.innerHTML = window.T1UI.renderError('View unavailable', `No view registered for "${ctx.route}".`);
      return;
    }
    try {
      view.render(main, ctx);
    } catch (err) {
      console.error('[T1App]', err);
      main.innerHTML = window.T1UI.renderError('Failed to render view', err?.message || String(err));
    }
  }

  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      window.T1Topbar.openSearch();
    } else if (e.key === 'Escape') {
      window.T1Topbar.closeSearch();
    }
  });

  window.T1Router.subscribe(renderRoute);
  window.T1State.subscribe((_state, evt) => {
    if (evt === 'theme') window.T1Topbar.render();
  });

  renderFooter();
  window.T1Router.start();
})();
