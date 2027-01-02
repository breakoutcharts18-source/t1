(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root.document && !root.__BC_DISABLE_YAHOO_QUOTES) api.start(root);
})(globalThis, function () {
  'use strict';

  const WORKER_URL = 'https://yahoo-proxy.breakoutcharts18.workers.dev/';
  const REFRESH_MS = 60_000;

  function yahooSymbol(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9&_.-]{1,40}$/.test(clean) || clean.startsWith('DEMO-')) return '';
    return /\.(NS|BO)$/.test(clean) || clean.startsWith('^') ? clean : clean + '.NS';
  }

  function valueOf(value) {
    if (value && typeof value === 'object' && 'raw' in value) value = value.raw;
    if (value === null || value === undefined || value === '') return NaN;
    return Number(value);
  }

  function timestampOf(value) {
    if (value && typeof value === 'object' && 'raw' in value) value = value.raw;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const date = new Date(value < 1e12 ? value * 1000 : value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    if (typeof value === 'string') {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
  }

  function parseQuote(payload, requestedSymbol) {
    const quote =
      payload?.chart?.result?.[0] ||
      payload?.quoteResponse?.result?.[0] ||
      payload?.result?.[0] ||
      payload?.data?.quote ||
      payload?.data?.result?.[0] ||
      payload?.quote ||
      payload?.data ||
      payload;
    if (!quote || typeof quote !== 'object' || payload?.chart?.error) {
      throw Error(payload?.chart?.error?.description || 'Worker returned no quote');
    }

    const meta = quote.meta || quote;
    const symbol = String(quote.symbol || meta.symbol || requestedSymbol).toUpperCase();
    if (symbol !== requestedSymbol && symbol !== requestedSymbol.replace(/\.(NS|BO)$/, '')) {
      throw Error('Worker returned a different symbol: ' + symbol);
    }

    const price = valueOf(meta.regularMarketPrice ?? meta.price ?? meta.lastPrice ?? quote.price);
    const previousClose = valueOf(
      meta.previousClose ??
        meta.regularMarketPreviousClose ??
        meta.chartPreviousClose ??
        quote.previousClose,
    );
    if (!Number.isFinite(price) || price <= 0) throw Error('Worker response has no valid market price');

    const timestamp = timestampOf(
      meta.regularMarketTime ??
        meta.timestamp ??
        meta.time ??
        quote.regularMarketTime ??
        quote.timestamp,
    );
    return {
      symbol,
      price,
      changePct:
        Number.isFinite(previousClose) && previousClose > 0
          ? ((price / previousClose) - 1) * 100
          : null,
      currency: String(meta.currency || quote.currency || 'INR').toUpperCase(),
      timestamp,
    };
  }

  function formatPrice(quote) {
    const formatted = quote.price.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return quote.currency === 'INR' ? '₹' + formatted : quote.currency + ' ' + formatted;
  }

  function formatTime(date) {
    if (!date) return 'time unavailable';
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date) + ' IST'
    );
  }

  function start(win) {
    const symbolNode = win.document.getElementById('symbol');
    const modeNode = win.document.getElementById('mode');
    const changeNode = win.document.getElementById('change');
    if (!symbolNode || !changeNode) return;

    const status = win.document.createElement('span');
    status.id = 'yahooQuote';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'font-size:10px;white-space:nowrap;color:var(--muted)';
    changeNode.after(status);

    let activeKey = '';
    let requestId = 0;
    let controller = null;

    function context() {
      const actual = typeof mode !== 'undefined' && mode === 'actual';
      const symbol = typeof selected !== 'undefined' ? String(selected || '') : '';
      return { actual, symbol, key: actual ? symbol : '' };
    }

    async function refresh(force = false) {
      const current = context();
      if (current.key === activeKey && !force) return;
      activeKey = current.key;
      const id = ++requestId;
      if (controller) controller.abort();
      controller = null;

      const ticker = current.actual ? yahooSymbol(current.symbol) : '';
      if (!ticker) {
        status.textContent = '';
        status.title = '';
        status.hidden = true;
        return;
      }

      status.hidden = false;
      status.className = '';
      status.textContent = 'Yahoo quote · checking…';
      status.title = 'Quote from Yahoo Finance via the personal Cloudflare Worker; may be delayed.';
      const nextController = new win.AbortController();
      controller = nextController;

      try {
        const url = new URL(WORKER_URL);
        url.searchParams.set('symbol', ticker);
        const response = await win.fetch(url, {
          cache: 'no-store',
          credentials: 'omit',
          signal: nextController.signal,
        });
        if (!response.ok) throw Error('Worker HTTP ' + response.status);
        const quote = parseQuote(await response.json(), ticker);
        if (id !== requestId || context().key !== current.key) return;

        const change =
          quote.changePct === null
            ? ''
            : ' · ' + (quote.changePct > 0 ? '+' : '') + quote.changePct.toFixed(2) + '%';
        status.textContent =
          'Yahoo ' + formatPrice(quote) + change + ' · ' + formatTime(quote.timestamp) + ' · may be delayed';
        status.className = quote.changePct > 0 ? 'up' : quote.changePct < 0 ? 'down' : '';
        status.title =
          'Yahoo Finance quote for ' +
          ticker +
          (quote.timestamp ? ' as of ' + quote.timestamp.toISOString() : '') +
          '. May be delayed; chart and technical indicators remain based on EOD data.';
      } catch (error) {
        if (error.name === 'AbortError' || id !== requestId || context().key !== current.key) return;
        status.textContent = 'Yahoo quote unavailable · retrying';
        status.className = '';
        status.title = 'Quote request failed: ' + error.message;
      }
    }

    const observer = new win.MutationObserver(() => refresh());
    observer.observe(symbolNode, { childList: true, characterData: true, subtree: true });
    if (modeNode) observer.observe(modeNode, { childList: true, characterData: true, subtree: true });
    win.document.addEventListener('visibilitychange', () => {
      if (!win.document.hidden) refresh(true);
    });
    win.setInterval(() => {
      if (!win.document.hidden) refresh(true);
    }, REFRESH_MS);
    refresh();
  }

  return { formatPrice, parseQuote, start, yahooSymbol };
});
