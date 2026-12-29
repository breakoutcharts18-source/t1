/* Personal browser EOD sync (TejHQ Parquet + EkDost daily catch-up).
 * Built only in personal/local test mode; never shipped in public GitHub Pages EOD builds.
 */
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const hostEl = $('importBtn') || $('syncAnchor');
  if (!hostEl) return;

  const button = document.createElement('button');
  button.id = 'syncEod';
  button.textContent = '↻ Sync';
  button.className = 'primary';
  button.title = 'Refresh market prices and rescan';
  hostEl.before(button);

  const syncInfo = document.createElement('span');
  syncInfo.id = 'syncInfo';
  syncInfo.setAttribute('role', 'status');
  syncInfo.setAttribute('aria-live', 'polite');
  syncInfo.textContent = '';
  button.after(syncInfo);

  const consentKey = 'eod-personal-consent-v2';
  let busy = false;
  let lastAttempt = 0;
  const hasConsent = () => { try { return localStorage.getItem(consentKey) === 'yes'; } catch { return false; } };
  const todayIST = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const localLatest = () => Object.values(actual).reduce((d, a) => (a.length && last(a)[0] > d ? last(a)[0] : d), '');
  const compactAnchors = source => Object.fromEntries(Object.entries(source).filter(([, a]) => a.length).map(([s, a]) => [s, [a[a.length - 1]]]));

  function mergeDelta(source, delta) {
    const changed = Object.create(null);
    for (const [sym, rows] of Object.entries(delta || {})) {
      const prev = Object.hasOwn(source, sym) ? source[sym] : [];
      if (!rows.length) continue;
      if (prev.length && rows[0][0] <= prev[prev.length - 1][0]) throw Error('Overlapping incremental rows: ' + sym);
      changed[sym] = prev.concat(rows);
    }
    return changed;
  }

  const status = (text, kind = '') => {
    syncInfo.textContent = text;
    syncInfo.title = text;
    syncInfo.dataset.kind = kind;
    button.title = text || 'Refresh market prices and rescan';
  };

  function workerMain() {
    function dateString(v) {
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (typeof v === 'number' || typeof v === 'bigint') {
        const n = Number(v);
        return new Date(Math.abs(n) < 1000000 ? n * 86400000 : n).toISOString().slice(0, 10);
      }
      return String(v).slice(0, 10);
    }
    function convert(r) {
      if (r.series !== 'EQ') return null;
      const symbol = String(r.symbol || '').toUpperCase();
      const date = dateString(r.date);
      const factor = Number(r.adj_factor_cumulative);
      const v = Number(r.volume);
      const o = Number(r.open) * factor;
      const h = Number(r.high) * factor;
      const l = Number(r.low) * factor;
      const c = Number(r.adj_close);
      if (!/^[A-Z0-9&_.-]{1,40}$/.test(symbol) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) ||
        ![o, h, l, c, v, factor].every(Number.isFinite) || Math.min(o, h, l, c, factor) <= 0 ||
        r.volume == null || v < 0 || h + 1e-7 < Math.max(o, l, c) || l - 1e-7 > Math.min(o, c) ||
        Math.abs(c - Number(r.close) * factor) > Math.max(0.01, c * 0.0001)) return null;
      return [symbol, [date, o, Math.max(h, o, c), Math.min(l, o, c), c, v]];
    }
    function archiveFreshEnough(date, out) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return false;
      const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const age = (Date.parse(today) - Date.parse(date)) / 86400000;
      return age >= 0 && age <= 4 && Object.values(out).every(rows => !rows.length || rows[rows.length - 1][0] <= date);
    }
    function useFreshArchive(date, out, count, active, error) {
      if (!archiveFreshEnough(date, out)) throw Error('Daily refresh failed and archive is not current: ' + error.message);
      self.postMessage({ status: 'Daily refresh unavailable; using validated archive through ' + date });
      return { latest: date, count, active, sessions: 0, missing: [], archiveOnly: true };
    }
    self.onmessage = async e => {
      try {
        const { incremental, options } = e.data;
        if (incremental) {
          const { out, base, issues, revision } = incremental;
          const next = await fetchDaily(out, base, issues, options);
          self.postMessage({ ...next, revision });
          return;
        }
        const { parquetReadObjects } = await import('https://cdn.jsdelivr.net/npm/hyparquet@1.31.5/+esm');
        const { compressors } = await import('https://cdn.jsdelivr.net/npm/hyparquet-compressors@1.1.2/+esm');
        const out = Object.create(null);
        const anchors = Object.create(null);
        let latest = '', count = 0, skipped = 0;
        const root = 'https://huggingface.co/datasets/tejhq/indian-markets';
        const nonce = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        let revision = 'main';
        self.postMessage({ status: 'Checking latest source revision…' });
        try {
          const r = await fetch('https://huggingface.co/api/datasets/tejhq/indian-markets/revision/main?fresh=' + nonce, {
            cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000),
          });
          if (!r.ok) throw Error('HTTP ' + r.status);
          const info = await r.json();
          if (!/^[a-f0-9]{40}$/i.test(info.sha || '')) throw Error('Invalid revision');
          revision = info.sha;
        } catch {
          self.postMessage({ status: 'Revision lookup unavailable; trying a fresh branch download with date validation…' });
        }
        for (const year of e.data.years) {
          self.postMessage({ status: 'Downloading and decoding ' + year + '…' });
          const uri = root + '/resolve/' + revision + '/prices_adjusted/nse_' + year + '.parquet?download=true';
          const cache = revision === 'main' ? null : await caches.open('breakouts-eq-checkpoints-v2').catch(() => null);
          let res = cache ? await cache.match(uri) : null;
          if (!res) {
            res = await fetch(uri, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(180000) });
            if (!res.ok) throw Error('Source HTTP ' + res.status + ' for ' + year);
            if (cache) try { await cache.put(uri, res.clone()); } catch {}
          }
          const bytes = await res.arrayBuffer();
          const rows = await parquetReadObjects({
            file: bytes, compressors,
            columns: ['date', 'symbol', 'series', 'open', 'high', 'low', 'close', 'volume', 'adj_factor_cumulative', 'adj_close'],
          });
          let accepted = 0;
          for (const r of rows) {
            if (r.series !== 'EQ') continue;
            const item = convert(r);
            if (!item) { skipped++; continue; }
            const [s, row] = item;
            if (['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE'].includes(s)) continue;
            if (!anchors[s] || row[0] > anchors[s].date) anchors[s] = { date: row[0], factor: Number(r.adj_factor_cumulative) };
            (out[s] || (out[s] = [])).push(row);
            if (row[0] > latest) latest = row[0];
            count++; accepted++;
          }
          if (accepted < 1000) throw Error('Unexpectedly few valid rows for ' + year + '; check provider schema.');
          self.postMessage({ status: 'Decoded ' + year + ' · ' + count.toLocaleString() + ' valid rows' });
        }
        let active = 0;
        for (const [s, a] of Object.entries(out)) {
          a.sort((x, y) => x[0].localeCompare(y[0]));
          const dedup = a.filter((r, i) => {
            if (!i || r[0] !== a[i - 1][0]) return true;
            if (r.some((v, j) => v !== a[i - 1][j])) throw Error('Conflicting historical price for ' + s + ' on ' + r[0]);
            return false;
          });
          if (dedup[dedup.length - 1][0] !== latest) delete out[s];
          else {
            const f = anchors[s].factor;
            out[s] = dedup.map(r => [r[0], r[1] / f, r[2] / f, r[3] / f, r[4] / f, r[5]]);
            active++;
          }
        }
        if (active < 1000 || count < 10000) throw Error('Incomplete historical archive');
        const next = await fetchDaily(out, latest, Object.create(null), options);
        self.postMessage({ ...next, out, snapshots: [], revision });
      } catch (err) {
        self.postMessage({ error: err.message || String(err) });
      }
    };
  }

  function readSavedMeta() {
    return new Promise((resolve, reject) => {
      const t = db.transaction('meta', 'readonly');
      const r = t.objectStore('meta').get('config');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error || Error('Storage read failed'));
      t.onerror = () => reject(t.error || Error('Storage read failed'));
      t.onabort = () => reject(t.error || Error('Storage transaction aborted'));
    });
  }

  async function sync(manual = false, rebuild = false) {
    if (busy) return;
    if (!db || !storageReady) {
      if (manual) status('Storage loading or unavailable; retry after saved prices load', 'error');
      return;
    }
    if (!hasConsent()) {
      if (!manual) return;
      if (!confirm('Enable automatic refresh for personal research? Uses TejHQ history, NSE reports and EkDost. Checks for new sessions while the site is open.')) return;
      try { localStorage.setItem(consentKey, 'yes'); } catch { status('Browser cannot save consent', 'error'); return; }
    }
    busy = true;
    lastAttempt = Date.now();
    button.disabled = true;
    button.textContent = '↻ Syncing…';
    status('Checking EOD source…', 'busy');
    try {
      await updatePersonal({ base: localLatest(), workerMain, status, manual, rebuild });
    } catch (e) {
      const cached = localLatest();
      status(cached ? 'Using saved ' + cached + ' · Sync failed' : 'Sync failed · No saved prices', 'error');
      syncInfo.title = 'Sync failed: ' + e.message;
      notice('EOD refresh failed: ' + e.message + (cached ? '. Saved prices through ' + cached + ' retained.' : ''));
    } finally {
      busy = false;
      button.disabled = false;
      button.textContent = '↻ Sync';
    }
  }

  window.personalSync = { workerMain, sync, mergeDelta };
