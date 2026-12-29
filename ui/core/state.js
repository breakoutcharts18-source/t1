/* Breakout Charts T1 v2 — Centralized State & Legacy Persistence Adapter
 * Preserves every existing localStorage, sessionStorage, and IndexedDB key.
 */
(() => {
  'use strict';

  const THEME_KEY = 'breakouts-theme';
  const CTX_KEY = 'bc-stock-ctx-v1';
  const RESEARCH_KEY = 'breakouts-research-v1';
  const PORTFOLIO_KEY = 'breakouts-portfolio-v1';
  const PORTFOLIOS_MULTI_KEY = 'breakouts-portfolios-v2';
  const COMMITMENTS_KEY = 'breakouts-commitments-v1';
  const CUSTOM_SCREENS_KEY = 'breakouts-custom-screens-v1';
  const GENESIS_SCREENS_KEY = 'bc-genesis-screens-v1';

  const KNOWN_BACKUP_PREFIXES = ['breakouts-', 'bc-', 'market-sector-reference-v1'];

  const listeners = new Set();

  function safeReadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function safeWriteJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function loadInitialCtx() {
    try {
      const raw = sessionStorage.getItem(CTX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            symbol: String(parsed.symbol || '').trim().toUpperCase(),
            list: Array.isArray(parsed.list) ? parsed.list.filter(Boolean) : [],
            label: String(parsed.label || ''),
          };
        }
      }
    } catch {}
    return { symbol: '', list: [], label: '' };
  }

  const initialCtx = loadInitialCtx();
  let _state = {
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    symbol: initialCtx.symbol,
    list: initialCtx.list,
    listLabel: initialCtx.label,
  };

  function emit(eventName = 'change', detail = {}) {
    for (const fn of listeners) {
      try { fn({ ..._state, list: [..._state.list] }, eventName, detail); } catch {}
    }
  }

  function saveCtx() {
    try {
      const idx = _state.symbol ? _state.list.indexOf(_state.symbol) : -1;
      sessionStorage.setItem(CTX_KEY, JSON.stringify({
        symbol: _state.symbol,
        list: _state.list.slice(0, 500),
        index: idx,
        label: _state.listLabel,
        updatedAt: Date.now(),
      }));
    } catch {}
  }

  let toastTimer = null;
  function toast(msg, ms = 2800) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function getTheme() {
    return _state.theme;
  }

  function setTheme(next) {
    const theme = next === 'light' ? 'light' : 'dark';
    _state.theme = theme;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
    document.dispatchEvent(new Event('breakouts-theme-change'));
    emit('theme', { theme });
  }

  function toggleTheme() {
    setTheme(_state.theme === 'dark' ? 'light' : 'dark');
  }

  function getSymbol() {
    return _state.symbol;
  }

  function setSymbol(rawSym, opts = {}) {
    const sym = String(rawSym || '').trim().toUpperCase().replace(/[^A-Z0-9&_.-]/g, '');
    _state.symbol = sym;
    if (Array.isArray(opts.list)) {
      _state.list = [...new Set(opts.list.map(x => String(x || '').trim().toUpperCase()).filter(Boolean))].slice(0, 500);
    }
    if (opts.listLabel !== undefined) {
      _state.listLabel = String(opts.listLabel || '');
    }
    saveCtx();
    emit('symbol', { symbol: sym });
    return sym;
  }

  function getListContext() {
    const idx = _state.symbol ? _state.list.indexOf(_state.symbol) : -1;
    return { list: [..._state.list], index: idx, label: _state.listLabel };
  }

  function stepSymbol(delta) {
    if (!_state.list.length) return '';
    let idx = _state.symbol ? _state.list.indexOf(_state.symbol) : -1;
    if (idx < 0) idx = delta >= 0 ? 0 : _state.list.length - 1;
    else idx = (idx + delta + _state.list.length) % _state.list.length;
    return setSymbol(_state.list[idx]);
  }

  // ---------- Research notes & Watchlist (breakouts-research-v1) ----------
  function getResearchStore() {
    const raw = safeReadJSON(RESEARCH_KEY, {});
    return raw && typeof raw === 'object' ? raw : {};
  }

  function researchKey(sym, mode = 'actual') {
    return `${mode}:${String(sym || '').trim().toUpperCase()}`;
  }

  function getResearchForSymbol(sym) {
    const s = String(sym || '').trim().toUpperCase();
    if (!s) return { key: '', mode: 'actual', data: {} };
    const store = getResearchStore();
    if (Object.hasOwn(store, researchKey(s, 'actual'))) {
      return { key: researchKey(s, 'actual'), mode: 'actual', data: store[researchKey(s, 'actual')] || {} };
    }
    if (Object.hasOwn(store, researchKey(s, 'demo'))) {
      return { key: researchKey(s, 'demo'), mode: 'demo', data: store[researchKey(s, 'demo')] || {} };
    }
    return { key: researchKey(s, 'actual'), mode: 'actual', data: {} };
  }

  function saveResearchForSymbol(sym, patch, mode = 'actual') {
    const s = String(sym || '').trim().toUpperCase();
    if (!s) return false;
    const store = getResearchStore();
    const k = researchKey(s, mode);
    store[k] = { ...(store[k] || {}), ...patch };
    const ok = safeWriteJSON(RESEARCH_KEY, store);
    if (ok) emit('research', { symbol: s });
    return ok;
  }

  function getWatchlistEntries() {
    const store = getResearchStore();
    const out = [];
    for (const [k, v] of Object.entries(store)) {
      if (v && v.star) {
        const sep = k.indexOf(':');
        const mode = sep > 0 ? k.slice(0, sep) : 'actual';
        const symbol = sep > 0 ? k.slice(sep + 1) : k;
        out.push({ key: k, mode, symbol, note: v.notes || '', theme: v.theme || '' });
      }
    }
    return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  function isStarred(sym) {
    const s = String(sym || '').trim().toUpperCase();
    if (!s) return false;
    const store = getResearchStore();
    return Boolean(store[researchKey(s, 'actual')]?.star || store[researchKey(s, 'demo')]?.star);
  }

  function toggleStar(sym) {
    const s = String(sym || '').trim().toUpperCase();
    if (!s) return false;
    const rec = getResearchForSymbol(s);
    const next = !isStarred(s);
    if (!next) {
      const store = getResearchStore();
      let changed = false;
      for (const mode of ['actual', 'demo']) {
        const k = researchKey(s, mode);
        if (Object.hasOwn(store, k) && store[k]?.star) {
          store[k] = { ...store[k], star: false };
          changed = true;
        }
      }
      if (changed) {
        const ok = safeWriteJSON(RESEARCH_KEY, store);
        if (ok) {
          emit('research', { symbol: s });
          emit('watchlist', { symbol: s, star: false });
        }
      }
      return false;
    }
    const ok = saveResearchForSymbol(s, { star: true }, rec.mode);
    if (ok) emit('watchlist', { symbol: s, star: true });
    return ok ? true : false;
  }

  // ---------- Portfolios / Trade Journal (breakouts-portfolios-v2 + v1) ----------
  function loadPortfolios() {
    const multi = safeReadJSON(PORTFOLIOS_MULTI_KEY, null);
    if (multi && typeof multi === 'object' && Array.isArray(multi.list) && multi.list.length) {
      return multi;
    }
    const leg = safeReadJSON(PORTFOLIO_KEY, null);
    const base = leg && typeof leg === 'object'
      ? {
          capital: Number(leg.capital) > 0 ? Number(leg.capital) : 500000,
          positions: Array.isArray(leg.positions) ? leg.positions : [],
          closed: Array.isArray(leg.closed) ? leg.closed : [],
        }
      : { capital: 500000, positions: [], closed: [] };
    return { activeId: 'default', list: [{ id: 'default', name: 'Primary Portfolio', ...base }] };
  }

  function savePortfolios(multi) {
    const okMulti = safeWriteJSON(PORTFOLIOS_MULTI_KEY, multi);
    const active = multi.list.find(p => p.id === multi.activeId) || multi.list[0];
    if (active) {
      safeWriteJSON(PORTFOLIO_KEY, {
        capital: Number(active.capital) || 500000,
        positions: Array.isArray(active.positions) ? active.positions : [],
        closed: Array.isArray(active.closed) ? active.closed : [],
      });
    }
    if (okMulti) emit('portfolio', {});
    return okMulti;
  }

  function getActivePortfolio() {
    const multi = loadPortfolios();
    return multi.list.find(p => p.id === multi.activeId) || multi.list[0];
  }

  function updateActivePortfolio(updater) {
    const multi = loadPortfolios();
    const idx = multi.list.findIndex(p => p.id === multi.activeId);
    const targetIdx = idx >= 0 ? idx : 0;
    const updated = updater({ ...multi.list[targetIdx], positions: [...(multi.list[targetIdx].positions || [])], closed: [...(multi.list[targetIdx].closed || [])] });
    multi.list[targetIdx] = updated;
    multi.activeId = updated.id;
    return savePortfolios(multi);
  }

  // ---------- Saved screens & commitments ----------
  function getCommitments(sym) {
    const all = safeReadJSON(COMMITMENTS_KEY, {});
    if (!sym) return all && typeof all === 'object' ? all : {};
    const list = all?.[String(sym).toUpperCase()];
    return Array.isArray(list) ? list : [];
  }

  function getCustomScreens() {
    const custom = safeReadJSON(CUSTOM_SCREENS_KEY, []);
    const genesis = safeReadJSON(GENESIS_SCREENS_KEY, []);
    return {
      custom: Array.isArray(custom) ? custom : [],
      genesis: Array.isArray(genesis) ? genesis : [],
    };
  }

  // ---------- Backup & Local Storage Inventory ----------
  function listTerminalStorageKeys() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (KNOWN_BACKUP_PREFIXES.some(p => key === p || key.startsWith(p))) {
          const raw = localStorage.getItem(key) || '';
          let records = null;
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) records = parsed.length;
            else if (parsed && typeof parsed === 'object') records = Object.keys(parsed).length;
          } catch {}
          out.push({ key, bytes: raw.length, records });
        }
      }
    } catch {}
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  function exportAllSettingsAndData() {
    const data = {};
    for (const item of listTerminalStorageKeys()) {
      data[item.key] = localStorage.getItem(item.key);
    }
    return {
      format: 't1-v2-local-backup',
      exportedAt: new Date().toISOString(),
      origin: location.pathname,
      keyCount: Object.keys(data).length,
      localStorage: data,
    };
  }

  function restoreLocalBackup(obj) {
    if (!obj || typeof obj !== 'object') throw new Error('Invalid JSON backup file.');
    if (obj.format === 't1-v2-local-backup' && obj.localStorage && typeof obj.localStorage === 'object') {
      let restored = 0;
      for (const [key, raw] of Object.entries(obj.localStorage)) {
        if (!KNOWN_BACKUP_PREFIXES.some(p => key === p || key.startsWith(p))) continue;
        if (typeof raw === 'string') {
          localStorage.setItem(key, raw);
          restored++;
        }
      }
      const theme = localStorage.getItem(THEME_KEY);
      if (theme === 'light' || theme === 'dark') setTheme(theme);
      emit('restore', { restored });
      return { kind: 'full', count: restored };
    }
    // Support legacy research export (raw map of mode:SYMBOL -> object)
    if (!obj.format && !Array.isArray(obj) && Object.keys(obj).every(k => typeof obj[k] === 'object' && obj[k] !== null && !Array.isArray(obj[k]))) {
      const merged = { ...getResearchStore(), ...obj };
      if (!safeWriteJSON(RESEARCH_KEY, merged)) throw new Error('Failed to persist restored research entries (storage unavailable or full).');
      emit('restore', { count: Object.keys(obj).length });
      return { kind: 'research', count: Object.keys(obj).length };
    }
    throw new Error('Unrecognized backup format. Expected t1-v2-local-backup or breakouts-research.json.');
  }

  window.T1State = {
    KEYS: {
      THEME_KEY, CTX_KEY, RESEARCH_KEY, PORTFOLIO_KEY, PORTFOLIOS_MULTI_KEY,
      COMMITMENTS_KEY, CUSTOM_SCREENS_KEY, GENESIS_SCREENS_KEY,
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    toast,
    safeReadJSON, safeWriteJSON,
    getTheme, setTheme, toggleTheme,
    getSymbol, setSymbol, getListContext, stepSymbol,
    getResearchStore, getResearchForSymbol, saveResearchForSymbol,
    getWatchlistEntries, isStarred, toggleStar,
    loadPortfolios, savePortfolios, getActivePortfolio, updateActivePortfolio,
    getCommitments, getCustomScreens,
    listTerminalStorageKeys, exportAllSettingsAndData, restoreLocalBackup,
  };
})();
