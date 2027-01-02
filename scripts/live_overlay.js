/* Breakout Charts T1 — Non-destructive Delayed Yahoo Finance Overlay
 *
 * Keeps all EOD datasets, charts, indicators, screeners, and backtests 100% untouched.
 * Pulls delayed `t1-live-quotes-v1` snapshots in the background from:
 *   1. GitHub `live-data` orphan branch (automatic, zero setup, covers ~1,857 NSE stocks)
 *   2. Optional Cloudflare Worker proxy (`workers/yahoo-proxy/worker.js`) for true 3–5 min delay
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BCLive = api;
  if (root.document) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', () => api.start());
    } else {
      setTimeout(() => api.start(), 0);
    }
  }
})(globalThis, function (root) {
  'use strict';

  const PREF_KEY = 'bc-live-yahoo-v1';
  const CACHE_KEY = 'bc-live-yahoo-snap-v1';
  const DEFAULT_SNAPSHOT_URL =
    'https://raw.githubusercontent.com/breakoutcharts18-source/t1/live-data/live-quotes.json';
  const DEFAULT_WORKER_URL = 'https://yahoo-proxy.breakoutcharts18.workers.dev';
  const INDEX_ORDER = ['^NSEI', '^NSEBANK', '^CRSLDX', '^INDIAVIX', '^BSESN'];
  const INDEX_SHORT = {
    '^NSEI': 'NIFTY 50',
    '^NSEBANK': 'BANK NIFTY',
    '^CRSLDX': 'NIFTY 500',
    '^INDIAVIX': 'INDIA VIX',
    '^BSESN': 'SENSEX',
  };
  const OPEN_POLL_MS = 3 * 60 * 1000;
  const CLOSED_POLL_MS = 15 * 60 * 1000;
  const WORKER_COOLDOWN_MS = 5 * 60 * 1000;

  let config = {
    enabled: true,
    workerEnabled: false,
    workerUrl: DEFAULT_WORKER_URL,
    snapshotUrl: DEFAULT_SNAPSHOT_URL,
  };
  let snapshot = null;
  let lastStatus = 'idle'; // idle | loading | ok | waiting | error | off
  let lastOutcome = 'idle'; // idle | off | outside_session | provider_failed | no_newer_rows | partial | published | waiting
  let lastAttemptAt = '';
  let lastError = '';
  let lastWorkerAttemptMs = 0;
  let workerDownUntilMs = 0;
  let lastSnapshotAttemptMs = 0;
  let pollTimer = null;
  let started = false;
  let moverTab = 'gainers';
  let searchQuery = '';

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function isNseCashOpen(nowMs = Date.now()) {
    if (root.T1Board) return root.T1Board.marketOpen(nowMs);
    const ist = new Date(nowMs + 5.5 * 3600 * 1000);
    const day = ist.getUTCDay();
    if (day === 0 || day === 6) return false;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  }

  function loadPrefs() {
    try {
      const raw = root.localStorage?.getItem(PREF_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          config = {
            enabled: parsed.enabled !== false,
            workerEnabled: parsed.workerEnabled === true,
            workerUrl: cleanWorkerUrl(parsed.workerUrl || DEFAULT_WORKER_URL),
            snapshotUrl: String(parsed.snapshotUrl || DEFAULT_SNAPSHOT_URL),
          };
        }
      }
      const cached = root.localStorage?.getItem(CACHE_KEY);
      if (cached) {
        const parsedSnap = JSON.parse(cached);
        if (isValidSnapshot(parsedSnap)) snapshot = parsedSnap;
      }
    } catch {}
  }

  function savePrefs() {
    try {
      root.localStorage?.setItem(PREF_KEY, JSON.stringify(config));
    } catch {}
  }

  function saveSnapshot(snap) {
    try {
      root.localStorage?.setItem(CACHE_KEY, JSON.stringify(snap));
    } catch {}
  }

  function cleanWorkerUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return DEFAULT_WORKER_URL;
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return DEFAULT_WORKER_URL;
      return u.origin + u.pathname.replace(/\/+$/, '');
    } catch {
      return DEFAULT_WORKER_URL;
    }
  }

  function isValidSnapshot(obj) {
    return !!(
      obj &&
      typeof obj === 'object' &&
      obj.schema === 't1-live-quotes-v1' &&
      obj.indices &&
      typeof obj.indices === 'object' &&
      obj.quotes &&
      typeof obj.quotes === 'object'
    );
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function decodeRecord(sym, rec, isIndex = false) {
    if (!Array.isArray(rec)) return null;
    const price = numOrNull(rec[0]);
    if (price === null || price <= 0) return null;
    const prev = numOrNull(rec[1]);
    const rawChg = numOrNull(rec[2]);
    const chgPct = rawChg !== null ? rawChg : prev && prev > 0 ? ((price / prev) - 1) * 100 : null;
    const tsSec = numOrNull(rec[6]);
    const tsDate = tsSec !== null && tsSec > 0 ? new Date(tsSec * 1000) : null;
    const ageMin = tsDate ? Math.round((Date.now() - tsDate.getTime()) / 60000) : null;
    return {
      symbol: sym,
      label: isIndex ? String(rec[7] || INDEX_SHORT[sym] || sym) : sym,
      price,
      prevClose: prev,
      changePct: chgPct,
      dayHigh: numOrNull(rec[3]),
      dayLow: numOrNull(rec[4]),
      volume: numOrNull(rec[5]),
      timestamp: tsDate,
      publishedAt: snapshot?.fetchedAt || '',
      receivedAt: snapshot?.receivedAt || '',
      delayed: true,
      delayMinutes: snapshot?.delayedMinutes || 'delayed',
      source: snapshot?.source || '',
      ageMin,
      isIndex,
    };
  }

  function getQuote(symbol) {
    if (!snapshot || !symbol) return null;
    const sym = String(symbol).trim().toUpperCase().replace(/\.(NS|BO)$/, '');
    if (sym.startsWith('^')) return decodeRecord(sym, snapshot.indices[sym], true);
    return decodeRecord(sym, snapshot.quotes[sym], false);
  }

  function getIndex(symbol) {
    if (!snapshot || !symbol) return null;
    const sym = String(symbol).trim().toUpperCase();
    return decodeRecord(sym, snapshot.indices[sym], true);
  }

  function getAllIndices() {
    if (!snapshot) return [];
    const seen = new Set();
    const out = [];
    for (const sym of INDEX_ORDER) {
      const q = decodeRecord(sym, snapshot.indices[sym], true);
      if (q) {
        out.push(q);
        seen.add(sym);
      }
    }
    for (const [sym, rec] of Object.entries(snapshot.indices)) {
      if (seen.has(sym)) continue;
      const q = decodeRecord(sym, rec, true);
      if (q) out.push(q);
    }
    return out;
  }

  function getMovers(kind = 'gainers', limit = 6, maxAbsPct = 22) {
    if (!snapshot) return [];
    const rows = [];
    for (const [sym, rec] of Object.entries(snapshot.quotes)) {
      const q = decodeRecord(sym, rec, false);
      if (q && q.changePct !== null && Number.isFinite(q.changePct) && Math.abs(q.changePct) <= maxAbsPct) {
        rows.push(q);
      }
    }
    rows.sort((a, b) => (kind === 'losers' ? a.changePct - b.changePct : b.changePct - a.changePct));
    return rows.slice(0, limit);
  }

  function getCorporateActionOutliers(maxAbsPct = 22) {
    if (!snapshot) return [];
    const out = [];
    for (const [sym, rec] of Object.entries(snapshot.quotes)) {
      const q = decodeRecord(sym, rec, false);
      if (q && q.changePct !== null && Number.isFinite(q.changePct) && Math.abs(q.changePct) > maxAbsPct) {
        out.push(q);
      }
    }
    return out;
  }

  function fmtNum(v, digits = 2) {
    const n = numOrNull(v);
    if (n === null) return '—';
    return n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fmtSignedPct(v) {
    const n = numOrNull(v);
    if (n === null) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function fmtIstTime(dateOrIso) {
    if (!dateOrIso) return '—';
    const d = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
    if (Number.isNaN(d.getTime())) return '—';
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d) + ' IST'
    );
  }

  function getLastObservationIso(snap = snapshot) {
    if (!snap || typeof snap !== 'object') return '';
    let maxTs = 0;
    for (const map of [snap.indices, snap.quotes]) {
      if (!map || typeof map !== 'object') continue;
      for (const rec of Object.values(map)) {
        const ts = Array.isArray(rec) ? (numOrNull(rec[6]) ?? 0) : 0;
        if (ts > maxTs) maxTs = ts;
      }
    }
    return maxTs > 0 ? new Date(maxTs * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') : '';
  }

  function mergeRecordsByTimestamp(prevMap, nextMap, nowMs = Date.now()) {
    const out = { ...(prevMap || {}) };
    const maxTsSec = Math.floor((nowMs + 120 * 1000) / 1000);
    for (const [sym, nextRec] of Object.entries(nextMap || {})) {
      if (!Array.isArray(nextRec)) continue;
      const prevRec = out[sym];
      const prevTs = Array.isArray(prevRec) ? (numOrNull(prevRec[6]) ?? 0) : 0;
      const nextTs = numOrNull(nextRec[6]) ?? 0;
      if (nextTs > maxTsSec) continue;
      if (!prevRec || nextTs >= prevTs) out[sym] = nextRec;
    }
    return out;
  }

  function mergePatch(patch, nowMs = Date.now()) {
    if (!isValidSnapshot(patch)) return false;
    const receivedAt = new Date(nowMs).toISOString();
    const maxFetchedMs = nowMs + 120 * 1000;
    const rawNextFetched = Date.parse(patch.fetchedAt || '') || 0;
    const safeNextFetched = rawNextFetched > maxFetchedMs ? 0 : rawNextFetched;
    if (!snapshot) {
      const indices = mergeRecordsByTimestamp({}, patch.indices, nowMs);
      const quotes = mergeRecordsByTimestamp({}, patch.quotes, nowMs);
      const lastObs = getLastObservationIso({ indices, quotes });
      snapshot = {
        ...patch,
        fetchedAt: safeNextFetched ? patch.fetchedAt : (lastObs || ''),
        receivedAt,
        lastAttemptAt: receivedAt,
        lastObservationAt: lastObs,
        outcome: patch.outcome || (lastObs ? 'published' : 'no_newer_rows'),
        indices,
        quotes,
      };
      lastOutcome = snapshot.outcome;
    } else {
      const prevObs = getLastObservationIso(snapshot);
      const prevFetched = Date.parse(snapshot.fetchedAt || '') || 0;
      const indices = mergeRecordsByTimestamp(snapshot.indices, patch.indices, nowMs);
      const quotes = mergeRecordsByTimestamp(snapshot.quotes, patch.quotes, nowMs);
      const nextObs = getLastObservationIso({ indices, quotes });
      const hasNewerObs = !!(nextObs && (!prevObs || Date.parse(nextObs) > Date.parse(prevObs)));
      const isNewerMeta = hasNewerObs && safeNextFetched >= prevFetched;
      const nextIsWorker = patch.source === 'cloudflare-yahoo-spark';
      const outcome = hasNewerObs ? (patch.outcome || ((patch.failedBatches || 0) > 0 ? 'partial' : 'published')) : 'no_newer_rows';
      snapshot = {
        ...snapshot,
        source: isNewerMeta || (nextIsWorker && snapshot.source !== 'cloudflare-yahoo-spark') ? (patch.source || snapshot.source) : snapshot.source,
        delayedMinutes: patch.delayedMinutes || snapshot.delayedMinutes || 'delayed',
        fetchedAt: isNewerMeta ? (patch.fetchedAt || snapshot.fetchedAt) : snapshot.fetchedAt,
        receivedAt: isNewerMeta ? receivedAt : (snapshot.receivedAt || receivedAt),
        lastAttemptAt: receivedAt,
        lastObservationAt: nextObs || prevObs,
        outcome,
        marketOpen: isNewerMeta && typeof patch.marketOpen === 'boolean' ? patch.marketOpen : snapshot.marketOpen,
        sessionDate: patch.sessionDate && (!snapshot.sessionDate || patch.sessionDate >= snapshot.sessionDate) ? patch.sessionDate : snapshot.sessionDate,
        indices,
        quotes,
        regimeContext: patch.regimeContext && typeof patch.regimeContext === 'object' ? patch.regimeContext : snapshot.regimeContext || null,
        failedBatches: isNewerMeta ? (patch.failedBatches ?? snapshot.failedBatches ?? 0) : (snapshot.failedBatches ?? 0),
      };
      snapshot.totalCount = Object.keys(snapshot.indices).length + Object.keys(snapshot.quotes).length;
      snapshot.updatedCount = isNewerMeta ? (patch.updatedCount ?? snapshot.updatedCount) : snapshot.updatedCount;
      lastOutcome = outcome;
    }
    if (snapshot.regimeContext) {
      try { root.BCRegime?.setSupportingBenchmark?.(snapshot.regimeContext); } catch {}
    }
    saveSnapshot(snapshot);
    return true;
  }

  function currentSymbol() {
    try {
      const txt = root.document?.getElementById('symbol')?.textContent?.trim() || '';
      return txt && txt !== '—' ? txt.toUpperCase() : '';
    } catch {
      return '';
    }
  }

  function getWatchlistPrioritySymbols(maxExtra = 34) {
    const set = new Set();
    const sel = currentSymbol();
    if (sel && !sel.startsWith('DEMO-')) set.add(sel);
    try {
      const wl = root.BC?.snapshot?.()?.watchlist;
      if (wl) {
        for (const sym of wl) {
          if (set.size >= maxExtra) break;
          if (sym && !String(sym).startsWith('DEMO-')) set.add(String(sym).toUpperCase());
        }
      }
    } catch {}
    return [...set].slice(0, maxExtra);
  }

  async function fetchJson(url, timeoutMs = 10000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        const err = new Error(`HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  let refreshPromise = null;
  async function refresh(force = false) {
    if (refreshPromise) return refreshPromise;
    if (!config.enabled) {
      lastStatus = 'off';
      lastOutcome = 'off';
      updateUi();
      return;
    }
    const now = Date.now();
    const staleMs = isNseCashOpen(now) ? 2 * 60 * 1000 : 12 * 60 * 1000;
    const needSnapshot = force || !snapshot || now - lastSnapshotAttemptMs >= staleMs;
    const canTryWorker =
      config.workerEnabled &&
      config.workerUrl &&
      now >= workerDownUntilMs &&
      (force || now - lastWorkerAttemptMs >= 2 * 60 * 1000);

    if (!needSnapshot && !canTryWorker) {
      updateUi();
      return;
    }

    if (needSnapshot) lastSnapshotAttemptMs = now;
    lastAttemptAt = new Date(now).toISOString();
    lastStatus = 'loading';
    lastError = '';
    updateUi();

    refreshPromise = (async () => {
    let gotAny = false;

    // 1. Optional Cloudflare Worker batch /spark (true 3–5 min delay for indices + open stock + watchlist)
    if (canTryWorker) {
      lastWorkerAttemptMs = now;
      try {
        const extra = getWatchlistPrioritySymbols(34).map(s => (s.startsWith('^') || s.includes('.') ? s : s + '.NS'));
        const syms = [...INDEX_ORDER, ...extra].slice(0, 40);
        const url = `${config.workerUrl}/spark?symbols=${encodeURIComponent(syms.join(','))}`;
        const patch = await fetchJson(url, 9000);
        if (mergePatch(patch)) {
          gotAny = true;
          workerDownUntilMs = 0;
        }
      } catch (err) {
        workerDownUntilMs = now + WORKER_COOLDOWN_MS;
        lastError = `Worker fallback (${err.message || err})`;
      }
    }

    // 2. Full ~1,857-symbol NSE snapshot from orphan `live-data` branch
    if (needSnapshot) {
      try {
        const sep = config.snapshotUrl.includes('?') ? '&' : '?';
        const url = force ? `${config.snapshotUrl}${sep}t=${now}` : config.snapshotUrl;
        const full = await fetchJson(url, 12000);
        if (mergePatch(full)) {
          gotAny = true;
          if (!lastError.startsWith('Worker')) lastError = '';
        }
      } catch (err) {
        if (err && err.status === 404 && !snapshot) {
          lastStatus = 'waiting';
          lastOutcome = 'waiting';
          lastError = 'Waiting for first live-data workflow run';
          updateUi();
          return;
        }
        if (!gotAny && !snapshot) {
          lastOutcome = 'provider_failed';
          lastError = err.message || String(err);
        } else if (!gotAny) {
          lastOutcome = 'provider_failed';
          lastError = `Refresh failed (${err.message || err}) — keeping prior dated observations`;
        }
      }
    }

    lastStatus = snapshot ? (lastError ? 'stale' : 'ok') : lastError ? 'error' : 'waiting';
    if (!gotAny && !snapshot && lastError) lastOutcome = 'provider_failed';
    emitAndUpdate();
    })().finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  function emitAndUpdate() {
    updateUi();
    try {
      root.dispatchEvent(new CustomEvent('bc-live-quotes', { detail: { snapshot, status: lastStatus } }));
    } catch {}
  }

  // Keep delayed quotes available in their own dialog. Once the local EOD
  // session covers the quote, show only confirmed closes on the main screens.
  let closingDay = '', closingRows = [];
  function settledDay(q = getIndex('^NSEI')) {
    if (isNseCashOpen()) return '';
    const snap = root.BC?.snapshot?.();
    if (!snap || snap.isDemo || !/^\d{4}-\d{2}-\d{2}$/.test(snap.latest)) return '';
    const ms = q?.timestamp?.getTime?.();
    const quoteDay = Number.isFinite(ms) ? new Date(ms + 19800000).toISOString().slice(0, 10) : '';
    return quoteDay > snap.latest ? '' : snap.latest;
  }

  function setClosingIndices(day, rows) {
    closingDay = day;
    closingRows = (Array.isArray(rows) ? rows : [])
      .filter(row => ['Nifty 50', 'Nifty Bank', 'Nifty 500'].includes(row?.name)
        && Number.isFinite(row.close) && row.close > 0 && Number.isFinite(row.previous) && row.previous > 0)
      .map(row => ({ label:row.name, price:row.close, changePct:100 * (row.close / row.previous - 1) }));
    updateHeaderPill();
    updateOverviewStrip();
  }

  function renderCloses(day) {
    const rows = day === closingDay ? closingRows : [];
    const items = rows.map(q => {
      const cls = q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : '';
      return `<span class="bc-live-idx-item"><span class="bc-live-idx-name">${esc(q.label.toUpperCase())}</span>
        <span class="bc-live-idx-px">${fmtNum(q.price)}</span>
        <span class="bc-live-idx-chg ${cls}">${fmtSignedPct(q.changePct)}</span></span>`;
    }).join('');
    return `<div class="bc-live-idx-strip" aria-label="NSE closing indices">
      <span class="bc-live-idx-tag">EOD · ${esc(day)}</span>
      <div class="bc-live-idx-scroll">${items}</div>
      <button type="button" class="bc-live-idx-tag" data-bc-live-open="1">Delayed quotes ↗</button>
    </div>`;
  }

  function renderIndicesHtml(nowMs = Date.now()) {
    if (!config.enabled) return '';
    const day = settledDay();
    if (day) return renderCloses(day);
    if (!snapshot) return '';
    const idx = getAllIndices();
    if (!idx.length) return '';
    const openNow = isNseCashOpen(nowMs);
    const hasFresh = idx.some(q => root.T1Board?.quoteStatus ? root.T1Board.quoteStatus(q, nowMs).valid : (q.timestamp && (nowMs - q.timestamp.getTime()) <= 6 * 60000));
    const obsIso = getLastObservationIso(snapshot) || snapshot.lastObservationAt || snapshot.fetchedAt;
    const srcLabel = snapshot.source === 'cloudflare-yahoo-spark' ? 'Edge proxy' : 'Delayed snapshot';
    if (!hasFresh) {
      const stateWord = openNow ? 'STALE' : 'CLOSED';
      return `<div class="bc-live-idx-strip bc-live-stale-warn" role="status" aria-label="Delayed market overlay status">
        <button type="button" class="bc-live-idx-tag" data-bc-live-open="1">${stateWord} · ${esc(srcLabel)}</button>
        <span class="bc-live-idx-meta">Last quote observation: ${esc(fmtIstTime(obsIso))}${lastAttemptAt ? ` · Last check ${esc(fmtIstTime(lastAttemptAt))}` : ''} · EOD unchanged</span>
      </div>`;
    }
    const stateLabel = openNow ? 'DELAYED' : 'CLOSED · DELAYED';
    const items = idx
      .map(q => {
        const cls = q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : '';
        const digits = q.symbol === '^INDIAVIX' ? 2 : 0;
        const st = root.T1Board?.quoteStatus ? root.T1Board.quoteStatus(q, nowMs) : { valid: true, label: 'Delayed' };
        return `<button type="button" class="bc-live-idx-item" data-bc-live-open="1" title="${esc(q.label)} · H ${fmtNum(q.dayHigh)} / L ${fmtNum(q.dayLow)} · ${esc(fmtIstTime(q.timestamp))} · ${esc(st.label)}">
          <span class="bc-live-idx-name">${esc(q.label)}</span>
          <span class="bc-live-idx-px">${fmtNum(q.price, digits)}</span>
          <span class="bc-live-idx-chg ${cls}">${fmtSignedPct(q.changePct)}</span>
        </button>`;
      })
      .join('');
    return `<div class="bc-live-idx-strip" aria-label="Delayed market indices">
      <button type="button" class="bc-live-idx-tag" data-bc-live-open="1"><span class="bc-live-dot ${openNow ? 'is-open' : ''}"></span>${stateLabel}</button>
      <div class="bc-live-idx-scroll">${items}</div>
      <span class="bc-live-idx-meta">${esc(fmtIstTime(obsIso))} · ${esc(srcLabel)}</span>
    </div>`;
  }

  function ensureHeaderAndDialog() {
    const doc = root.document;
    if (!doc) return;
    const modeEl = doc.getElementById('mode');
    if (modeEl && !doc.getElementById('bcLivePill')) {
      const pill = doc.createElement('button');
      pill.type = 'button';
      pill.id = 'bcLivePill';
      pill.className = 'bc-live-pill';
      pill.setAttribute('aria-haspopup', 'dialog');
      pill.title = 'Delayed live market overlay (EOD charts remain unchanged)';
      pill.innerHTML = '<span class="bc-live-dot" id="bcLiveDot"></span><span id="bcLivePillText">DELAYED</span>';
      pill.addEventListener('click', () => openDialog());
      modeEl.after(pill);
    }

    const chartHead = doc.querySelector('.charthead');
    if (chartHead && !doc.getElementById('bcLiveChartStrip')) {
      const strip = doc.createElement('div');
      strip.id = 'bcLiveChartStrip';
      strip.className = 'bc-live-chart-strip';
      strip.hidden = true;
      strip.setAttribute('role', 'status');
      strip.setAttribute('aria-live', 'polite');
      chartHead.after(strip);
    }

    if (!doc.getElementById('bcLiveDialog')) {
      const dlg = doc.createElement('dialog');
      dlg.id = 'bcLiveDialog';
      dlg.className = 'bc-live-dialog';
      dlg.setAttribute('aria-label', 'Delayed live markets overlay');
      dlg.innerHTML = '<div id="bcLiveDialogBody"></div>';
      dlg.addEventListener('click', e => {
        if (e.target === dlg) dlg.close();
      });
      dlg.addEventListener('cancel', e => {
        e.preventDefault();
        dlg.close();
      });
      dlg.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          dlg.close();
        }
      });
      doc.body.append(dlg);
    }
  }

  const quoteAge = q => root.T1Board?.quoteStatus(q).label || 'Delayed';
  function updateHeaderPill() {
    const doc = root.document;
    const pill = doc?.getElementById('bcLivePill');
    const txt = doc?.getElementById('bcLivePillText');
    const dot = doc?.getElementById('bcLiveDot');
    if (!pill || !txt || !dot) return;
    const openNow = isNseCashOpen();
    dot.classList.toggle('is-open', config.enabled && openNow && lastStatus === 'ok' && !!root.T1Board?.quoteStatus(getIndex('^NSEI')).valid);
    dot.classList.toggle('is-off', !config.enabled);
    pill.classList.toggle('is-off', !config.enabled);

    if (!config.enabled) {
      txt.textContent = 'LIVE OFF';
      return;
    }
    const nifty = getIndex('^NSEI');
    const day = settledDay(nifty);
    if (day) {
      const n = day === closingDay && closingRows.find(row => row.label === 'Nifty 50');
      txt.textContent = n ? `Nifty 50 · ${fmtSignedPct(n.changePct)}` : 'Delayed quotes';
      pill.title = n ? `Nifty 50 close · ${day} · ${fmtNum(n.price)}. Open delayed quotes.` : 'Open the separate delayed quotes';
      return;
    }
    if (nifty && nifty.changePct !== null) {
      const prefix = quoteAge(nifty);
      txt.textContent = `${prefix} · ${fmtSignedPct(nifty.changePct)}`;
      pill.title = `Delayed overlay: NIFTY 50 ${fmtNum(nifty.price, 0)} (${fmtSignedPct(nifty.changePct)}) · ${fmtIstTime(nifty.timestamp)}. EOD charts unchanged.`;
      return;
    }
    txt.textContent = lastStatus === 'loading' ? 'LOADING…' : lastStatus === 'waiting' ? 'DELAYED…' : 'DELAYED';
  }

  function updateChartStrip() {
    const doc = root.document;
    const strip = doc?.getElementById('bcLiveChartStrip');
    if (!strip) return;
    const sym = currentSymbol();
    if (!config.enabled || !snapshot || !sym) {
      strip.hidden = true;
      return;
    }
    const q = getQuote(sym);
    if (!q || settledDay(q)) {
      strip.hidden = true;
      return;
    }
    const cls = q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : '';
    const srcTag = quoteAge(q);
    strip.hidden = false;
    strip.innerHTML = `<span class="bc-live-dot ${root.T1Board?.quoteStatus(q).valid ? 'is-open' : ''}"></span>
      <strong>Delayed price</strong>
      <span class="bc-mono">₹${fmtNum(q.price)}</span>
      <span class="${cls} bc-mono">${fmtSignedPct(q.changePct)}</span>
      <span class="bc-muted">H ${fmtNum(q.dayHigh)} · L ${fmtNum(q.dayLow)}${q.volume ? ' · Vol ' + q.volume.toLocaleString('en-IN') : ''}</span>
      <span class="bc-muted bc-live-strip-right">${esc(fmtIstTime(q.timestamp))} · ${esc(srcTag)} · EOD chart unchanged</span>`;
  }

  function updateOverviewStrip() {
    const doc = root.document;
    const host = doc?.getElementById('tdLiveIndicesMount');
    if (!host) return;
    host.innerHTML = renderIndicesHtml();
    host.querySelectorAll('[data-bc-live-open]').forEach(btn => {
      btn.addEventListener('click', () => openDialog());
    });
  }

  function renderDialog() {
    const doc = root.document;
    const body = doc?.getElementById('bcLiveDialogBody');
    if (!body) return;
    const openNow = isNseCashOpen();
    const indices = getAllIndices();
    const movers = getMovers(moverTab, 6);
    const corpOutliers = getCorporateActionOutliers(22);
    const qFilter = searchQuery.trim().toUpperCase();
    const searchHits = [];
    if (qFilter && snapshot) {
      for (const [sym, rec] of Object.entries(snapshot.quotes)) {
        if (sym.includes(qFilter)) {
          const decoded = decodeRecord(sym, rec, false);
          if (decoded) searchHits.push(decoded);
          if (searchHits.length >= 8) break;
        }
      }
    }
    const obsIso = getLastObservationIso(snapshot) || snapshot?.lastObservationAt || snapshot?.fetchedAt || '';
    const attemptIso = lastAttemptAt || snapshot?.lastAttemptAt || '';
    const srcName = snapshot?.source === 'cloudflare-yahoo-spark' ? 'Edge proxy (3–5m)' : (snapshot?.source || 'GitHub live-data snapshot');
    const statusLine = !config.enabled
      ? 'Background polling paused (OFF).'
      : snapshot
      ? `${srcName} · outcome: ${snapshot.outcome || lastOutcome} · ${snapshot.totalCount || 0} symbols · Last observation ${fmtIstTime(obsIso)}${attemptIso ? ` · Last check ${fmtIstTime(attemptIso)}` : ''}${lastError ? ' · ' + lastError : ''}`
      : lastError || 'No snapshot loaded yet (unavailable). Waiting for the first delayed market snapshot.';

    body.innerHTML = `
      <div class="bc-live-dlg-head">
        <div>
          <h3>Delayed Live Markets <span class="bc-pill ${openNow ? 'pos' : 'info'}">${openNow ? 'NSE OPEN · DELAYED' : 'MARKET CLOSED'}</span></h3>
          <p class="bc-muted">${esc(statusLine)}</p>
        </div>
        <div class="bc-live-dlg-actions">
          <button type="button" class="bc-btn sm" id="bcLiveRefreshNow">${lastStatus === 'loading' ? 'Checking…' : '↻ Check latest'}</button>
          <button type="button" class="bc-btn sm" id="bcLiveCloseBtn">Close</button>
        </div>
      </div>

      <div class="bc-live-note">
        <strong>EOD stays intact:</strong> Charts, technical indicators, RS ranks, screeners, and backtests continue using validated NSE EOD data. Intraday quotes here are a separate read-only delayed overlay. <em>Schedule gap:</em> GitHub runs every 15 min while monitoring flags delayed quotes stale after 6 min; <strong>Check latest</strong> re-reads the published snapshot (or optional edge proxy if enabled) without bypassing exchange hours.
      </div>

      <div class="bc-live-idx-grid">
        ${indices.length
          ? indices
              .map(q => {
                const cls = q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : '';
                const digits = q.symbol === '^INDIAVIX' ? 2 : 0;
                return `<div class="bc-live-card">
                  <div class="bc-live-card-lbl">${esc(q.label)}</div>
                  <div class="bc-live-card-px bc-mono">${fmtNum(q.price, digits)}</div>
                  <div class="bc-live-card-chg bc-mono ${cls}">${fmtSignedPct(q.changePct)}</div>
                  <div class="bc-live-card-hl">H ${fmtNum(q.dayHigh, digits)} / L ${fmtNum(q.dayLow, digits)} · ${esc(quoteAge(q))}</div>
                </div>`;
              })
              .join('')
          : '<div class="bc-empty">Indices will appear once the first delayed snapshot loads.</div>'}
      </div>

      <div class="bc-live-section">
        <div class="bc-live-sec-head">
          <div class="bc-tabs" role="tablist">
            <button type="button" class="${moverTab === 'gainers' ? 'active' : ''}" data-live-tab="gainers">Top Gainers</button>
            <button type="button" class="${moverTab === 'losers' ? 'active' : ''}" data-live-tab="losers">Top Losers</button>
          </div>
          <input id="bcLiveSearch" type="search" placeholder="Quick quote lookup (e.g. RELIANCE)…" value="${esc(searchQuery)}" autocomplete="off" spellcheck="false">
        </div>
        ${(qFilter ? searchHits : movers).length
          ? `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Symbol</th><th class="num">Delayed ₹</th><th class="num">% Chg</th><th class="num">Day H / L</th><th class="num">Time</th></tr></thead>
              <tbody>${(qFilter ? searchHits : movers)
                .map(q => {
                  const cls = q.changePct > 0 ? 'bc-pos' : q.changePct < 0 ? 'bc-neg' : '';
                  return `<tr>
                    <td><button type="button" class="bc-link-sym" data-live-sym="${esc(q.symbol)}">${esc(q.symbol)}</button></td>
                    <td class="num bc-mono">${fmtNum(q.price)}</td>
                    <td class="num bc-mono ${cls}">${fmtSignedPct(q.changePct)}</td>
                    <td class="num bc-mono bc-muted">${fmtNum(q.dayHigh)} / ${fmtNum(q.dayLow)}</td>
                    <td class="num bc-muted">${esc(quoteAge(q))}</td>
                  </tr>`;
                })
                .join('')}</tbody>
            </table></div>`
          : `<div class="bc-empty">${qFilter ? 'No matching symbol in delayed snapshot.' : 'No equity quotes loaded yet.'}</div>`}
        ${!qFilter && corpOutliers.length ? `<p class="bc-muted" style="margin:0;font-size:10.5px">Excluded ${corpOutliers.length} probable unadjusted split/bonus move${corpOutliers.length === 1 ? '' : 's'} (&gt;22%): ${corpOutliers.slice(0, 4).map(x => `${esc(x.symbol)} ${esc(fmtSignedPct(x.changePct))}`).join(', ')} (still searchable above).</p>` : ''}
      </div>

      <details class="bc-live-settings" ${body.querySelector('.bc-live-settings')?.open || config.workerEnabled ? 'open' : ''}>
        <summary>Background feed settings</summary>
        <div class="bc-live-form">
          <label class="bc-live-chk"><input type="checkbox" id="bcLiveEnabledChk" ${config.enabled ? 'checked' : ''}> Enable background delayed polling (every 3 min during NSE hours)</label>
          <label class="bc-live-chk"><input type="checkbox" id="bcLiveWorkerChk" ${config.workerEnabled ? 'checked' : ''}> Use edge proxy for true 3–5 min delay (falls back to snapshot feed)</label>
          <div class="bc-live-url-row">
            <input type="url" id="bcLiveWorkerUrl" value="${esc(body.querySelector('#bcLiveWorkerUrl')?.value ?? config.workerUrl)}" placeholder="https://your-proxy-url">
            <button type="button" class="bc-btn sm" id="bcLiveSaveCfg">Save &amp; Refresh</button>
          </div>
          <p class="bc-muted">Configure your private proxy endpoint URL before enabling proxy mode.</p>
        </div>
      </details>
    `;

    body.querySelector('#bcLiveCloseBtn')?.addEventListener('click', () => doc.getElementById('bcLiveDialog')?.close());
    body.querySelector('#bcLiveRefreshNow')?.addEventListener('click', () => refresh(true));
    body.querySelectorAll('[data-live-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        moverTab = btn.dataset.liveTab;
        renderDialog();
      });
    });
    const searchEl = body.querySelector('#bcLiveSearch');
    if (searchEl) {
      searchEl.addEventListener('input', () => {
        const caret = searchEl.selectionStart ?? searchEl.value.length;
        searchQuery = searchEl.value;
        renderDialog();
        const next = doc.getElementById('bcLiveSearch');
        if (next) {
          next.focus();
          next.setSelectionRange(Math.min(caret, next.value.length), Math.min(caret, next.value.length));
        }
      });
    }
    body.querySelectorAll('[data-live-sym]').forEach(btn => {
      btn.addEventListener('click', () => {
        doc.getElementById('bcLiveDialog')?.close();
        root.BC?.openStock?.(btn.dataset.liveSym, { targetRoute: 'scan' });
      });
    });
    body.querySelector('#bcLiveSaveCfg')?.addEventListener('click', () => {
      config.enabled = !!body.querySelector('#bcLiveEnabledChk')?.checked;
      config.workerEnabled = !!body.querySelector('#bcLiveWorkerChk')?.checked;
      config.workerUrl = cleanWorkerUrl(body.querySelector('#bcLiveWorkerUrl')?.value || DEFAULT_WORKER_URL);
      workerDownUntilMs = 0;
      lastWorkerAttemptMs = 0;
      lastSnapshotAttemptMs = 0;
      savePrefs();
      schedulePoll();
      refresh(true);
    });
    body.querySelector('#bcLiveEnabledChk')?.addEventListener('change', e => {
      config.enabled = !!e.target.checked;
      savePrefs();
      schedulePoll();
      updateUi();
      if (config.enabled) refresh(true);
    });
  }

  function openDialog() {
    ensureHeaderAndDialog();
    renderDialog();
    const dlg = root.document?.getElementById('bcLiveDialog');
    if (dlg && !dlg.open) dlg.showModal();
  }

  function updateUi() {
    ensureHeaderAndDialog();
    updateHeaderPill();
    updateChartStrip();
    updateOverviewStrip();
    const dlg = root.document?.getElementById('bcLiveDialog');
    if (dlg?.open) renderDialog();
  }

  function schedulePoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (!config.enabled || !root.document) return;
    const ms = isNseCashOpen() ? OPEN_POLL_MS : CLOSED_POLL_MS;
    pollTimer = setInterval(() => {
      if (!root.document?.hidden) refresh(false);
      if (ms !== (isNseCashOpen() ? OPEN_POLL_MS : CLOSED_POLL_MS)) schedulePoll();
    }, ms);
    pollTimer?.unref?.();
  }

  function start() {
    if (started || !root.document) return;
    started = true;
    loadPrefs();
    ensureHeaderAndDialog();
    updateUi();

    const symEl = root.document.getElementById('symbol');
    if (symEl && typeof root.MutationObserver === 'function') {
      new root.MutationObserver(() => updateChartStrip()).observe(symEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    root.document.addEventListener('terminal:data-ready', () => updateChartStrip());
    root.addEventListener?.('prices-active', updateUi);
    root.document.addEventListener('visibilitychange', () => {
      if (!root.document.hidden && config.enabled) refresh(false);
    });
    schedulePoll();
    setInterval(() => {
      if (!root.document.hidden) { updateHeaderPill(); updateChartStrip(); }
    }, 30000);
    if (snapshot?.regimeContext) {
      try { root.BCRegime?.setSupportingBenchmark?.(snapshot.regimeContext); } catch {}
    }
    if (config.enabled) setTimeout(() => refresh(false), 1500);
  }

  function getRegimeContext(nowMs = Date.now()) {
    const ctx = snapshot?.regimeContext;
    if (!ctx || typeof ctx !== 'object') return null;
    const isFreshItem = item => {
      if (!item || typeof item !== 'object') return false;
      const asOf = String(item.asOf || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return false;
      const asOfMs = Date.parse(asOf + 'T15:30:00+05:30');
      if (!Number.isFinite(asOfMs) || asOfMs > nowMs + 120000) return false;
      return (nowMs - asOfMs) <= 4 * 86400000;
    };
    const fetchedMs = Date.parse(ctx.fetchedAt || '') || 0;
    const fetchedFresh = fetchedMs > 0 && fetchedMs <= nowMs + 120000 && (nowMs - fetchedMs) <= 36 * 3600000;
    const vixFresh = fetchedFresh && isFreshItem(ctx.indiaVix);
    const n500Fresh = fetchedFresh && isFreshItem(ctx.nifty500);
    return {
      ...ctx,
      indiaVix: vixFresh ? ctx.indiaVix : null,
      nifty500: ctx.nifty500 || null,
      vixFresh,
      n500Fresh,
      isStale: !vixFresh && !n500Fresh,
      lastObservationAt: getLastObservationIso(snapshot) || snapshot?.lastObservationAt || '',
    };
  }

  function getFeedStatus() {
    return {
      status: lastStatus,
      outcome: snapshot?.outcome || lastOutcome,
      enabled: config.enabled,
      lastAttemptAt: lastAttemptAt || snapshot?.lastAttemptAt || '',
      lastObservationAt: getLastObservationIso(snapshot) || snapshot?.lastObservationAt || '',
      fetchedAt: snapshot?.fetchedAt || '',
      source: snapshot?.source || '',
      error: lastError,
    };
  }

  return {
    start,
    refresh,
    openDialog,
    getQuote,
    getIndex,
    getAllIndices,
    getMovers,
    getCorporateActionOutliers,
    renderIndicesHtml,
    setClosingIndices,
    settledDay,
    isNseCashOpen,
    getSnapshot: () => snapshot,
    getRegimeContext,
    getFeedStatus,
    getConfig: () => ({ ...config }),
    setConfig: next => {
      if (next && typeof next === 'object') {
        config = { ...config, ...next, workerUrl: cleanWorkerUrl(next.workerUrl ?? config.workerUrl) };
        savePrefs();
        schedulePoll();
        updateUi();
      }
    },
    _decodeRecord: decodeRecord,
    _isValidSnapshot: isValidSnapshot,
    _mergeRecordsByTimestamp: mergeRecordsByTimestamp,
    _mergePatch: mergePatch,
    _fmtNum: fmtNum,
    _fmtSignedPct: fmtSignedPct,
  };
});
