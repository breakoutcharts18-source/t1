/* Events & Catalysts (Phases 2–5): static sharded store, Quarter completeness pipeline,
 * Fiscal-quarter timeline, Company month calendar (mobile tap-a-day agenda), Event detail
 * panel with SVG reaction chart, browser-local manual CSV/PDF IndexedDB adapter, notes,
 * and shared index/unexplained loaders for #events, #briefing, and #alerts.
 *
 * Boundaries: No buy/sell/target recommendations. Uses "followed" / "coincided with",
 * never "caused". Never shows "beat" or "miss" without licensed consensus.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BCCatalysts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const MANUAL_KEY = 'bc-catalysts-manual-v1';
  const NOTES_KEY = 'bc-catalysts-notes-v1';
  const LAST_VISIT_KEY = 'bc-catalysts-last-visit-v1';
  const PDF_DB_NAME = 'bc-catalysts-blobs-v1';
  const PDF_STORE = 'pdfs';
  const MAX_PDF_BYTES = 10 * 1024 * 1024;
  const STALE_HOURS = 48;

  const GROUP_OPTIONS = [
    ['all', 'All groups'],
    ['results', 'Results'],
    ['investor_comm', 'Investor communication'],
    ['business', 'Business'],
    ['capital', 'Capital'],
    ['ownership', 'Ownership'],
    ['risk', 'Risk'],
    ['external', 'External'],
    ['other', 'Other'],
  ];

  const STATUS_META = {
    confirmed: { label: 'Confirmed', cls: 'cat-st-confirmed' },
    estimated: { label: '~Estimated', cls: 'cat-st-estimated' },
    rescheduled: { label: 'Rescheduled', cls: 'cat-st-rescheduled' },
    cancelled: { label: 'Cancelled', cls: 'cat-st-cancelled' },
    overdue: { label: 'Overdue', cls: 'cat-st-overdue' },
  };

  const LABEL_CLS = {
    Reacted: 'pos',
    'Unexplained move': 'neg',
    'Important but no reaction': 'warn',
    Upcoming: 'info',
    Routine: '',
  };

  let companiesCache = null;
  let companiesBySym = new Map();
  let companiesState = 'idle';
  let sourceStatusCache = null;
  let sourceStatusState = 'idle';
  let indexCache = null;
  let indexState = 'idle';
  let unexplainedCache = null;
  let unexplainedState = 'idle';
  const shardCache = new Map();
  const shardStates = new Map();
  const shardInflight = new Map();

  const uiState = {
    symbol: '',
    view: 'quarter', // quarter | timeline | calendar
    calMonth: '',
    calDay: '',
    group: 'all',
    quarter: 'all',
    catalystsOnly: false,
    search: '',
    selectedEventId: '',
    openNoteId: '',
    uploadMsg: '',
  };

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, ch =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function fmtNum(v, digits = 2, suffix = '') {
    return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v).toFixed(digits) + suffix : '—';
  }

  function fmtSigned(v, digits = 2, suffix = '') {
    if (!Number.isFinite(Number(v)) || v === null || v === '') return '—';
    const n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(digits) + suffix;
  }

  function safeUrl(u) {
    if (typeof u !== 'string') return '';
    const s = u.trim();
    if (!s || s.length > 750) return '';
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return '';
      if (/^(?:nsearchives\.|archives\.|www\.)?(?:nseindia|bseindia)\.(?:com|in)$/i.test(parsed.hostname)) return parsed.href;
      if (/^github\.com$/i.test(parsed.hostname) && /^\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\//.test(parsed.pathname)) return parsed.href;
    } catch {}
    return '';
  }

  function safeManualUrl(u) {
    if (typeof u !== 'string') return '';
    const s = u.trim();
    if (!s || s.length > 750) return '';
    try {
      const parsed = new URL(s);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
    } catch {}
    return '';
  }

  function validDate(s) {
    const d = String(s || '').trim().slice(0, 10);
    if (!/^20\d\d-\d\d-\d\d$/.test(d)) return '';
    const ms = Date.parse(d + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d ? d : '';
  }

  function validTime(s) {
    const t = String(s || '').trim();
    if (!t) return null;
    const m = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(t);
    if (!m) return null;
    return `${String(m[1]).padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
  }

  function fiscalQuarter(dateIso) {
    const d = validDate(dateIso);
    if (!d) return 'Unknown quarter';
    const yr = Number(d.slice(0, 4));
    const mo = Number(d.slice(5, 7));
    if (mo >= 4 && mo <= 6) return `Q1 FY${String((yr + 1) % 100).padStart(2, '0')}`;
    if (mo >= 7 && mo <= 9) return `Q2 FY${String((yr + 1) % 100).padStart(2, '0')}`;
    if (mo >= 10 && mo <= 12) return `Q3 FY${String((yr + 1) % 100).padStart(2, '0')}`;
    return `Q4 FY${String(yr % 100).padStart(2, '0')}`;
  }

  function quarterRank(q) {
    const m = /^Q([1-4]) FY(\d\d)$/.exec(String(q || ''));
    return m ? (2000 + Number(m[2])) * 4 + Number(m[1]) : 0;
  }

  function shardFor(symbol) {
    const s = String(symbol || '').trim().toUpperCase();
    return s && s[0] >= 'A' && s[0] <= 'Z' ? s[0] : '0';
  }

  function readLS(key, fallback) {
    try {
      const raw = root?.localStorage?.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }

  function writeLS(key, val) {
    try { root?.localStorage?.setItem(key, JSON.stringify(val)); } catch {}
  }

  function getManualEvents() {
    const list = readLS(MANUAL_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveManualEvents(list) {
    writeLS(MANUAL_KEY, Array.isArray(list) ? list.slice(-500) : []);
  }

  function getNotesMap() {
    const obj = readLS(NOTES_KEY, {});
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  }

  function saveNote(eventId, text) {
    if (!eventId) return;
    const notes = getNotesMap();
    const cleaned = String(text || '').trim().slice(0, 2000);
    if (!cleaned) delete notes[eventId];
    else notes[eventId] = { text: cleaned, updated_at: new Date().toISOString() };
    writeLS(NOTES_KEY, notes);
  }

  function markVisitedNow() {
    writeLS(LAST_VISIT_KEY, new Date().toISOString());
  }

  function getLastVisit() {
    const v = readLS(LAST_VISIT_KEY, null);
    return typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;
  }

  /* ---- IndexedDB strictly for browser-local manual PDF blobs ---- */
  function openPdfDb() {
    return new Promise((resolve, reject) => {
      if (!root?.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      const req = root.indexedDB.open(PDF_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(PDF_STORE)) {
          req.result.createObjectStore(PDF_STORE, { keyPath: 'event_id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }

  async function saveLocalPdf(eventId, file) {
    if (!file || file.size > MAX_PDF_BYTES) throw new Error('PDF must be under 10 MB');
    const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...header) !== '%PDF-') throw new Error('File is not a valid PDF');
    const db = await openPdfDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, 'readwrite');
      tx.objectStore(PDF_STORE).put({ event_id: eventId, name: file.name, size: file.size, blob: file, saved_at: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function openLocalPdf(eventId) {
    const db = await openPdfDb();
    const rec = await new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, 'readonly');
      const req = tx.objectStore(PDF_STORE).get(eventId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!rec?.blob) return false;
    const url = URL.createObjectURL(rec.blob);
    root.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  /* ---- RFC-4180 minimal CSV parser ---- */
  function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    const s = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
  }

  function parseManualCsv(csvText, fallbackSymbol = '') {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) return { events: [], errors: ['CSV needs a header row and at least one data row.'] };
    const headers = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
    const idx = (...names) => names.map(n => headers.indexOf(n)).find(i => i >= 0) ?? -1;
    const iSym = idx('symbol', 'nse_symbol', 'ticker');
    const iDate = idx('date', 'date_ist', 'filing_date');
    const iTime = idx('time', 'time_ist');
    const iEx = idx('exchange');
    const iCat = idx('category', 'type', 'event_type');
    const iHead = idx('headline', 'title', 'subject');
    const iSum = idx('summary', 'text', 'notes', 'description');
    const iUrl = idx('url', 'link', 'pdf');
    const iStatus = idx('status');

    if (iDate < 0 || (iHead < 0 && iSum < 0)) {
      return { events: [], errors: ['CSV requires at least `date` and `headline` (or `summary`) columns.'] };
    }
    const events = [];
    const errors = [];
    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r];
      const sym = String((iSym >= 0 ? cols[iSym] : fallbackSymbol) || '').trim().toUpperCase();
      const dateIst = validDate(cols[iDate]);
      const headline = String((iHead >= 0 ? cols[iHead] : '') || (iSum >= 0 ? cols[iSum] : '')).trim().slice(0, 200);
      if (!/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(sym)) { errors.push(`Row ${r + 1}: invalid symbol`); continue; }
      if (!dateIst) { errors.push(`Row ${r + 1}: invalid date (use YYYY-MM-DD)`); continue; }
      if (!headline) { errors.push(`Row ${r + 1}: missing headline`); continue; }
      const timeIst = iTime >= 0 ? validTime(cols[iTime]) : null;
      const exRaw = iEx >= 0 ? String(cols[iEx] || '').trim().toUpperCase() : 'MANUAL';
      const ex = ['NSE', 'BSE', 'MANUAL'].includes(exRaw) ? exRaw : 'MANUAL';
      const rawCat = iCat >= 0 ? String(cols[iCat] || '').trim().toLowerCase().replace(/\s+/g, '_') : 'announcement';
      const stRaw = iStatus >= 0 ? String(cols[iStatus] || '').trim().toLowerCase() : 'confirmed';
      const status = STATUS_META[stRaw] ? stRaw : 'confirmed';
      const summary = String((iSum >= 0 ? cols[iSum] : '') || headline).trim().slice(0, 360);
      const url = iUrl >= 0 ? safeManualUrl(cols[iUrl]) : '';
      const group = rawCat === 'external_shock' ? 'external'
        : /result|board/.test(rawCat) ? 'results'
        : /concall|transcript|presentation/.test(rawCat) ? 'investor_comm'
        : /order|capex|commission|acquisit|demerg|approval/.test(rawCat) ? 'business'
        : /dividend|bonus|split|buyback|qip|preferential|rights/.test(rawCat) ? 'capital'
        : /insider|pledge|takeover|shareholding|deal/.test(rawCat) ? 'ownership'
        : /auditor|kmp|rating|litigation|penalty|fraud|default|regulator|surveillance/.test(rawCat) ? 'risk'
        : 'other';

      events.push({
        event_id: `MAN-${sym}-${dateIst}-${r}-${headline.slice(0, 12).replace(/[^A-Z0-9]/gi, '')}`,
        symbol: sym,
        type: rawCat || 'announcement',
        type_label: (rawCat || 'manual_upload').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        group,
        group_label: GROUP_OPTIONS.find(([k]) => k === group)?.[1] || 'Other',
        status,
        date_ist: dateIst,
        time_ist: timeIst,
        event_time_ist: timeIst ? `${dateIst}T${timeIst}+05:30` : null,
        fiscal_quarter: fiscalQuarter(dateIst),
        headline,
        summary,
        primary_url: url || null,
        exchanges: [ex],
        filing_ids: [],
        revision_count: 0,
        is_catalyst: group !== 'other' && rawCat !== 'concall_schedule',
        superseded_by: null,
        sources: ['manual_upload'],
        manual: true,
        has_local_pdf: false,
      });
    }
    return { events, errors };
  }

  function mergeCompanyEvents(ciEvents, manualEvents, symbol) {
    const sym = String(symbol || '').toUpperCase();
    const mineManual = (Array.isArray(manualEvents) ? manualEvents : []).filter(e => e && String(e.symbol || '').toUpperCase() === sym);
    const out = [...(Array.isArray(ciEvents) ? ciEvents : []), ...mineManual];
    out.sort((a, b) =>
      String(b.date_ist || '').localeCompare(String(a.date_ist || '')) ||
      String(b.time_ist || '').localeCompare(String(a.time_ist || '')) ||
      String(b.event_id || '').localeCompare(String(a.event_id || ''))
    );
    return out;
  }

  function groupByQuarter(events) {
    const map = new Map();
    for (const ev of (Array.isArray(events) ? events : [])) {
      const q = ev.fiscal_quarter || fiscalQuarter(ev.date_ist);
      if (!map.has(q)) map.set(q, []);
      map.get(q).push(ev);
    }
    return [...map.entries()].sort((a, b) => quarterRank(b[0]) - quarterRank(a[0]));
  }

  /* ---- Static JSON loaders (shared with #events, #briefing, #alerts) ---- */
  function ensureBase(onReady) {
    if (typeof fetch !== 'function') return;
    if (companiesState === 'idle') {
      companiesState = 'loading';
      fetch('./data/catalysts/companies.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(doc => {
          if (doc?.schema === 't1-catalyst-companies-v1' && Array.isArray(doc.companies)) {
            companiesCache = doc;
            companiesBySym = new Map();
            for (const c of doc.companies) {
              if (c?.nse_symbol) companiesBySym.set(String(c.nse_symbol).toUpperCase(), c);
            }
            companiesState = 'ok';
          } else companiesState = 'error';
          onReady?.();
        })
        .catch(() => { companiesState = 'error'; onReady?.(); });
    }
    if (sourceStatusState === 'idle') {
      sourceStatusState = 'loading';
      fetch('./data/catalysts/source-status.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(doc => {
          if (doc?.schema === 't1-catalyst-sources-v1') {
            sourceStatusCache = doc;
            sourceStatusState = 'ok';
          } else sourceStatusState = 'error';
          onReady?.();
        })
        .catch(() => { sourceStatusState = 'error'; onReady?.(); });
    }
  }

  function ensureIndex(onReady) {
    if (typeof fetch !== 'function' || indexState === 'loading' || indexState === 'ok') return;
    if (indexState === 'error') return;
    indexState = 'loading';
    fetch('./data/catalysts/events-index.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(doc => {
        if (doc?.schema === 't1-catalyst-index-v1' && Array.isArray(doc.events)) {
          indexCache = doc;
          indexState = 'ok';
        } else indexState = 'error';
        onReady?.();
      })
      .catch(() => { indexState = 'error'; onReady?.(); });
  }

  function ensureUnexplained(onReady) {
    if (typeof fetch !== 'function' || unexplainedState === 'loading' || unexplainedState === 'ok') return;
    if (unexplainedState === 'error') return;
    unexplainedState = 'loading';
    fetch('./data/catalysts/unexplained-moves.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(doc => {
        if (doc?.schema === 't1-catalyst-unexplained-v1' && Array.isArray(doc.moves)) {
          unexplainedCache = doc;
          unexplainedState = 'ok';
        } else unexplainedState = 'error';
        onReady?.();
      })
      .catch(() => { unexplainedState = 'error'; onReady?.(); });
  }

  function ensureShard(symbol, onReady) {
    if (typeof fetch !== 'function') return;
    const key = shardFor(symbol);
    if (shardCache.has(key) || shardInflight.has(key)) return;
    shardStates.set(key, 'loading');
    const p = fetch(`./data/catalysts/shards/${key}.json`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(doc => {
        if (doc?.schema === 't1-catalyst-shard-v1' && doc.companies && typeof doc.companies === 'object') {
          shardCache.set(key, doc);
          shardStates.set(key, 'ok');
        } else shardStates.set(key, 'error');
      })
      .catch(() => { shardStates.set(key, 'error'); })
      .finally(() => { shardInflight.delete(key); onReady?.(); });
    shardInflight.set(key, p);
  }

  function isStaleIso(iso) {
    const ms = Date.parse(String(iso || ''));
    return !Number.isFinite(ms) || (Date.now() - ms) > STALE_HOURS * 3600 * 1000;
  }

  function fmtIst(ev) {
    if (ev.time_ist) return `${ev.date_ist} · ${ev.time_ist.slice(0, 5)} IST`;
    return `${ev.date_ist} · Time not provided`;
  }

  function renderSourceStrip() {
    if (sourceStatusState === 'loading') {
      return '<div class="cat-sources"><span class="cat-muted">Checking source freshness…</span></div>';
    }
    if (sourceStatusState !== 'ok' || !sourceStatusCache) {
      return '<div class="cat-sources cat-warn"><span>Catalyst store builds automatically on the next GitHub Actions deploy — showing fallback feeds where available.</span></div>';
    }
    const items = (sourceStatusCache.sources || []).map(s => {
      const stale = s.status === 'ok' && isStaleIso(s.checked_at_utc);
      const cls = s.status === 'ok' && !stale ? 'ok' : s.status === 'unavailable' ? 'unavail' : 'warn';
      const ts = s.checked_at_utc ? s.checked_at_utc.slice(0, 16).replace('T', ' ') + ' UTC' : '—';
      const lbl = s.status === 'unavailable' ? 'Unavailable' : stale ? 'Stale' : s.status;
      return `<span class="cat-src-pill ${cls}" title="${esc(s.notes || '')}"><strong>${esc(s.source_name || s.adapter)}</strong> · ${esc(lbl)}${s.status !== 'unavailable' ? ` (${esc(ts)})` : ''}</span>`;
    }).join('');
    return `<div class="cat-sources">${items}</div>`;
  }

  /* ---- Interactive SVG Event-Window Reaction Chart ---- */
  function renderReactionSvg(windowPts, benchmarkKind) {
    if (!Array.isArray(windowPts) || windowPts.length < 3) {
      return '<div class="cat-muted" style="padding:8px 0">Event-window chart unavailable (insufficient EOD bars).</div>';
    }
    const W = 680, H = 190, pl = 44, pr = 14, pt = 18, pb = 38;
    const iw = W - pl - pr, ih = H - pt - pb - 24, volTop = pt + ih + 6, volH = 20;
    const vals = windowPts.flatMap(p => [p[1], p[2]]).filter(Number.isFinite);
    if (!vals.length) return '';
    const minV = Math.min(...vals, 98), maxV = Math.max(...vals, 102);
    const span = maxV - minV || 1;
    const maxVol = Math.max(1, ...windowPts.map(p => Number(p[3]) || 0));
    const xAt = i => pl + (windowPts.length === 1 ? iw / 2 : (i / (windowPts.length - 1)) * iw);
    const yAt = v => pt + ih - ((v - minV) / span) * ih;

    const sPath = windowPts.map((p, i) => Number.isFinite(p[1]) ? `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p[1]).toFixed(1)}` : '').filter(Boolean).join(' ');
    const bPath = windowPts.map((p, i) => Number.isFinite(p[2]) ? `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p[2]).toFixed(1)}` : '').filter(Boolean).join(' ');
    const evIdx = windowPts.findIndex(p => p[4] === 1);
    const evX = evIdx >= 0 ? xAt(evIdx) : null;
    const bw = Math.max(2, Math.min(12, iw / windowPts.length * 0.65));
    const bars = windowPts.map((p, i) => {
      const vh = Math.max(1, ((Number(p[3]) || 0) / maxVol) * volH);
      return `<rect x="${(xAt(i) - bw / 2).toFixed(1)}" y="${(volTop + volH - vh).toFixed(1)}" width="${bw.toFixed(1)}" height="${vh.toFixed(1)}" fill="${p[4] === 1 ? 'var(--bc-accent)' : 'var(--bc-line-strong)'}" opacity="${p[4] === 1 ? '0.95' : '0.65'}"><title>${esc(p[0])}: Stock ${fmtNum(p[1], 1)} · Vol ${Math.round(p[3] || 0).toLocaleString('en-IN')}</title></rect>`;
    }).join('');
    const bLbl = benchmarkKind === 'peer_basket' ? 'Peer basket' : benchmarkKind === 'nifty500' ? 'Nifty 500' : 'Benchmark';
    return `<svg viewBox="0 0 ${W} ${H}" class="cat-svg-chart" role="img" aria-label="Event window price reaction chart">
      <line x1="${pl}" y1="${yAt(100).toFixed(1)}" x2="${W - pr}" y2="${yAt(100).toFixed(1)}" stroke="var(--bc-line-strong)" stroke-dasharray="3,3"/>
      ${evX !== null ? `<line x1="${evX.toFixed(1)}" y1="${pt}" x2="${evX.toFixed(1)}" y2="${volTop + volH}" stroke="var(--bc-accent)" stroke-width="1.4" stroke-dasharray="3,2"/>` : ''}
      ${bPath ? `<path d="${bPath}" fill="none" stroke="var(--bc-muted)" stroke-width="1.4" stroke-dasharray="4,2"/>` : ''}
      ${sPath ? `<path d="${sPath}" fill="none" stroke="var(--bc-accent)" stroke-width="2.1"/>` : ''}
      ${bars}
      <text x="${pl - 6}" y="${pt + 5}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${maxV.toFixed(1)}</text>
      <text x="${pl - 6}" y="${(yAt(100) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">100</text>
      <text x="${pl - 6}" y="${pt + ih}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${minV.toFixed(1)}</text>
      <text x="${pl}" y="${H - 5}" font-size="9.5" fill="var(--bc-muted)">${esc(windowPts[0][0])}</text>
      ${evIdx >= 0 ? `<text x="${evX.toFixed(1)}" y="11" text-anchor="middle" font-size="9.5" fill="var(--bc-accent)" font-weight="600">Event (${esc(windowPts[evIdx][0])})</text>` : ''}
      <text x="${W - pr}" y="${H - 5}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">${esc(windowPts[windowPts.length - 1][0])}</text>
      <text x="${W - pr}" y="11" text-anchor="end" font-size="9.5" fill="var(--bc-accent)">— Stock  <tspan fill="var(--bc-muted)">- - ${esc(bLbl)} (indexed 100)</tspan></text>
    </svg>`;
  }

  function renderHeader(nextEvent, latestResult) {
    const nextHtml = nextEvent
      ? `<div class="cat-hdr-card">
          <small>Next Event ${nextEvent.status === 'estimated' ? '(~Estimated)' : nextEvent.status === 'overdue' ? '(Overdue)' : '(Confirmed)'}</small>
          <strong>${esc(nextEvent.type_label || nextEvent.headline || 'Event')}</strong>
          <span class="${nextEvent.status === 'overdue' ? 'bc-neg' : 'cat-muted'}">${esc(nextEvent.date_ist)} · ${
            nextEvent.days_remaining === 0 ? 'Today'
              : nextEvent.days_remaining > 0 ? `in ${nextEvent.days_remaining} day${nextEvent.days_remaining === 1 ? '' : 's'}`
              : `${Math.abs(nextEvent.days_remaining)} day${Math.abs(nextEvent.days_remaining) === 1 ? '' : 's'} past due`
          }</span>
        </div>`
      : `<div class="cat-hdr-card"><small>Next Event</small><strong>None scheduled</strong><span class="cat-muted">No confirmed or estimated date in window</span></div>`;

    const resHtml = latestResult
      ? `<div class="cat-hdr-card">
          <small>Latest Result Snapshot (${esc(latestResult.period_end)} · ${esc(latestResult.basis)})</small>
          <strong>Sales ${fmtSigned(latestResult.sales_yoy, 1, '% YoY')} · PAT ${fmtSigned(latestResult.pat_yoy, 1, '% YoY')}</strong>
          <span class="cat-muted">QoQ: Sales ${fmtSigned(latestResult.sales_qoq, 1, '%')} · PAT ${fmtSigned(latestResult.pat_qoq, 1, '%')} · OPM ${fmtNum(latestResult.opm, 1, '%')} (${fmtSigned(latestResult.opm_yoy_pp, 1, ' pp YoY')}) · No consensus</span>
          ${latestResult.one_off_flag ? `<span class="bc-pill warn" style="margin-top:3px;align-self:flex-start">One-off / OI flag: ${esc(latestResult.one_off_note)}</span>` : ''}
        </div>`
      : `<div class="cat-hdr-card"><small>Latest Result Snapshot</small><strong>Unavailable</strong><span class="cat-muted">No XBRL snapshot loaded for this symbol</span></div>`;

    return `<div class="cat-hdr-grid">${nextHtml}${resHtml}</div>`;
  }

  function renderQuarterPipeline(checklists, hasConcallHistory) {
    if (!Array.isArray(checklists) || !checklists.length) {
      return '<div class="bc-empty">Quarter checklist builds once filings load for this company.</div>';
    }
    const stepChip = (label, step) => {
      const st = step?.state || 'missing';
      const cls = st === 'present' ? 'ok' : st === 'overdue' ? 'overdue' : st === 'not_applicable' ? 'na' : st === 'pending' ? 'pending' : 'missing';
      const tag = st === 'present' ? (step.date_ist || 'Done')
        : st === 'overdue' ? `Overdue (${step.due_date || ''})`
        : st === 'not_applicable' ? (step.reason || 'N/A')
        : st === 'pending' ? 'Pending'
        : 'Missing';
      const attr = step?.event_id ? ` data-cat-open="${esc(step.event_id)}" role="button" tabindex="0"` : '';
      return `<div class="cat-pipe-step ${cls}"${attr} title="${esc(tag)}">
        <span class="cat-pipe-lbl">${esc(label)}</span>
        <span class="cat-pipe-val">${esc(st === 'present' && step.label ? `${step.label}${Number.isFinite(step.ar_1d) ? ' ' + fmtSigned(step.ar_1d, 1, '%') : ''}` : tag)}</span>
      </div>`;
    };

    return `<div class="cat-pipe-list">${checklists.map(q => `
      <div class="cat-pipe-card">
        <div class="cat-q-head"><h3>${esc(q.fiscal_quarter)}</h3><span>QE ${esc(q.quarter_end)}${q.results_due_date ? ` · Due ${esc(q.results_due_date)}` : ''}${!hasConcallHistory ? ' · No concall history' : ''}</span></div>
        <div class="cat-pipeline">
          ${stepChip('1. Board notice', q.board_notice)}
          ${stepChip('2. Results', q.results)}
          ${stepChip('3. Deck', q.presentation)}
          ${stepChip('4. Audio', q.concall_audio)}
          ${stepChip('5. Transcript', q.transcript)}
          ${stepChip('6. Reaction', q.price_reaction)}
        </div>
      </div>`).join('')}</div>`;
  }

  function renderEventDetail(ev, notesMap) {
    if (!ev) return '';
    const st = STATUS_META[ev.status] || STATUS_META.confirmed;
    const asmt = ev.assessment || null;
    const url = ev.manual ? safeManualUrl(ev.primary_url) : safeUrl(ev.primary_url);
    const extSum = safeUrl(ev.external_summary_url);
    const note = notesMap[ev.event_id];
    const metrics = Array.isArray(ev.result_metrics) ? ev.result_metrics : [];

    return `<section class="cat-detail-panel" aria-label="Selected event details">
      <div class="cat-detail-head">
        <div>
          <div class="cat-card-top">
            <span class="cat-status ${st.cls}">${esc(st.label)}</span>
            <span class="bc-pill info">${esc(ev.type_label || ev.type)}</span>
            ${asmt?.label ? `<span class="bc-pill ${LABEL_CLS[asmt.label] || ''}">${esc(asmt.label)}</span>` : ''}
            ${asmt?.multi_cause_possible ? '<span class="bc-pill warn">Multiple causes possible</span>' : ''}
            ${asmt?.circuit_stretched ? '<span class="bc-pill warn">Circuit-limit stretched</span>' : ''}
          </div>
          <h3 style="margin:6px 0 2px">${esc(ev.headline)}</h3>
          <div class="cat-muted">Event IST: ${esc(fmtIst(ev))} · Received: ${esc(ev.received_at_ist || 'Not provided')} · Ingested: ${esc((ev.ingested_at_utc || '—').slice(0, 19))}</div>
        </div>
        <button type="button" class="bc-btn sm" id="catDetailClose">Close ×</button>
      </div>
      ${ev.summary ? `<p class="cat-summary">${esc(ev.summary)}</p>` : ''}
      <div class="cat-card-actions">
        ${url ? `<a class="bc-btn sm primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Original PDF ↗</a>` : ''}
        ${extSum ? `<a class="bc-btn sm" href="${esc(extSum)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">External summary (unverified) ↗</a>` : ''}
        ${ev.has_local_pdf ? `<button type="button" class="bc-btn sm" data-cat-pdf="${esc(ev.event_id)}">Open local PDF</button>` : ''}
      </div>

      ${metrics.length ? `<div class="bc-table-wrap" style="margin-top:8px"><table class="bc-table">
        <thead><tr><th>Metric (${esc(metrics[0].basis)})</th><th class="num">Reported</th><th class="num">QoQ</th><th class="num">YoY</th><th class="num">Consensus</th><th>Source</th></tr></thead>
        <tbody>${metrics.map(m => `<tr>
          <td>${esc(m.label)}</td>
          <td class="num"><strong>${fmtNum(m.value, 2)}</strong> ${esc(m.unit)}</td>
          <td class="num">${fmtSigned(m.qoq_change, 1, ' ' + (m.change_unit || '%'))}</td>
          <td class="num">${fmtSigned(m.yoy_change, 1, ' ' + (m.change_unit || '%'))}</td>
          <td class="num cat-muted">Unavailable</td>
          <td>${safeUrl(m.source_url) ? `<a href="${esc(safeUrl(m.source_url))}" target="_blank" rel="noopener noreferrer">${esc(m.source_page || 'XBRL')} ↗</a>` : '—'}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      ${ev.one_off_flag ? `<div class="bc-note warn" style="margin-top:6px"><strong>One-off / Other Income check:</strong> ${esc(ev.one_off_note)}</div>` : ''}` : ''}

      ${asmt ? `<div class="cat-rx-box">
        <div class="cat-rx-kpis">
          <div><small>Reaction session</small><strong>${esc(asmt.reaction_session || '—')}</strong></div>
          <div><small>AR 1D</small><strong>${fmtSigned(asmt.ar_1d, 2, '%')}</strong></div>
          <div><small>AR 3D / 5D / 20D</small><strong>${fmtSigned(asmt.ar_3d, 1, '%')} / ${fmtSigned(asmt.ar_5d, 1, '%')} / ${fmtSigned(asmt.ar_20d, 1, '%')}</strong></div>
          <div><small>Vol vs 20D med</small><strong>${Number.isFinite(asmt.vol_ratio_20d) ? asmt.vol_ratio_20d.toFixed(2) + '×' : '—'}</strong></div>
          <div><small>1D Z-score</small><strong>${fmtSigned(asmt.z_score_1d, 2)}</strong></div>
          <div><small>Delivery %</small><strong>${Number.isFinite(asmt.delivery_pct) ? asmt.delivery_pct.toFixed(1) + '%' : '—'}</strong></div>
        </div>
        <p class="cat-muted" style="margin:6px 0 0"><strong>${esc(asmt.label)}</strong> (${esc(asmt.rule_version || 'cat-v1')} · ${esc(asmt.benchmark_kind === 'peer_basket' ? 'computed peer basket' : asmt.benchmark_kind === 'nifty500' ? 'Nifty 500 fallback' : 'benchmark unavailable')}): ${esc(asmt.explanation || '')}</p>
        ${renderReactionSvg(asmt.window, asmt.benchmark_kind)}
      </div>` : ''}

      <div class="cat-note-editor" style="margin-top:8px">
        <label class="cat-label"><strong>My Note</strong> (stored in this browser only)</label>
        <textarea class="bc-input" rows="2" data-cat-ntext="${esc(ev.event_id)}" placeholder="Observations, guidance to track, follow-up checks…">${esc(note?.text || '')}</textarea>
        <div class="bc-controls"><button type="button" class="bc-btn sm primary" data-cat-nsave="${esc(ev.event_id)}">Save note</button></div>
      </div>
    </section>`;
  }

  function renderCompanyCalendar(events) {
    const months = [...new Set(events.map(e => String(e.date_ist || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)))].sort().reverse();
    const ym = uiState.calMonth && months.includes(uiState.calMonth) ? uiState.calMonth : (months[0] || new Date().toISOString().slice(0, 7));
    uiState.calMonth = ym;
    const [yr, mo] = ym.split('-').map(Number);
    const firstDow = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay();
    const days = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const byDay = new Map();
    for (const e of events) {
      if (String(e.date_ist || '').startsWith(ym)) {
        const d = Number(e.date_ist.slice(8, 10));
        if (!byDay.has(d)) byDay.set(d, []);
        byDay.get(d).push(e);
      }
    }
    const selDay = uiState.calDay && uiState.calDay.startsWith(ym) ? Number(uiState.calDay.slice(8, 10)) : null;
    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push('<div class="ev-cell ev-empty"></div>');
    for (let d = 1; d <= days; d++) {
      const list = byDay.get(d) || [];
      const iso = `${ym}-${String(d).padStart(2, '0')}`;
      cells.push(`<div class="ev-cell ${list.length ? 'has-ev' : ''} ${selDay === d ? 'ev-day-selected' : ''}" data-cat-day="${esc(iso)}">
        <div class="ev-day">${d}${list.length ? `<span>${list.length}</span>` : ''}</div>
        ${list.length ? `<div class="ev-mobile-dots">${list.slice(0, 4).map(x => `<span class="ev-dot ${x.status === 'estimated' ? 'est' : x.status === 'overdue' ? 'ovd' : ''}"></span>`).join('')}</div>` : ''}
        ${list.slice(0, 2).map(x => `<button type="button" class="ev-chip ${x.status === 'estimated' ? 'cat-st-estimated' : ''}" data-cat-open="${esc(x.event_id)}">${esc(x.type_label || x.type)}</button>`).join('')}
        ${list.length > 2 ? `<div class="ev-more">+${list.length - 2} more</div>` : ''}
      </div>`);
    }
    const dayItems = selDay ? (byDay.get(selDay) || []) : [];
    return `<div class="cat-cal-wrap">
      <div class="bc-controls" style="justify-content:space-between;margin-bottom:8px">
        <strong>${esc(ym)}</strong>
        <select class="bc-select" id="catCalMonth">${(months.length ? months : [ym]).map(m => `<option value="${m}"${m === ym ? ' selected' : ''}>${m}</option>`).join('')}</select>
      </div>
      <div class="ev-dow"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>
      <div class="ev-grid">${cells.join('')}</div>
      ${selDay ? `<div class="ev-agenda"><h4>${esc(uiState.calDay)} (${dayItems.length})</h4>${dayItems.length ? dayItems.map(x => `<button type="button" class="ev-agenda-row" data-cat-open="${esc(x.event_id)}"><span class="cat-status ${(STATUS_META[x.status] || STATUS_META.confirmed).cls}">${esc(x.status)}</span> <strong>${esc(x.headline)}</strong></button>`).join('') : '<span class="cat-muted">No events on this day.</span>'}</div>` : '<p class="cat-muted" style="margin:6px 0 0">Tap any date to inspect events on mobile.</p>'}
    </div>`;
  }

  function renderCompanyTab(ctx, rerender) {
    const sym = String(ctx?.sym || '').toUpperCase();
    if (uiState.symbol !== sym) {
      Object.assign(uiState, { symbol: sym, group: 'all', quarter: 'all', catalystsOnly: false, search: '', selectedEventId: '', openNoteId: '', uploadMsg: '', calMonth: '', calDay: '' });
    }
    ensureBase(rerender);
    ensureShard(sym, rerender);

    const shKey = shardFor(sym);
    const shState = shardStates.get(shKey) || 'idle';
    const companyEntry = shardCache.get(shKey)?.companies?.[sym] || null;
    const masterCo = companiesBySym.get(sym) || null;

    let ciEvents = companyEntry?.events || [];
    let usingFallback = false;
    if (!companyEntry && shState === 'error') {
      usingFallback = true;
      ciEvents = (Array.isArray(ctx?.filings) ? ctx.filings : []).map((f, i) => ({
        event_id: `FB-${sym}-${f.date || ''}-${i}`,
        symbol: sym,
        type: (f.tags && f.tags[0]) || 'announcement',
        type_label: String((f.tags && f.tags[0]) || 'announcement').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        group: f.tags?.includes('order_win') || f.tags?.includes('capacity_expansion') ? 'business'
          : f.tags?.includes('earnings_call') || f.tags?.includes('investor_presentation') ? 'investor_comm'
          : f.tags?.includes('financial_results') || f.tags?.includes('board_meeting') ? 'results'
          : f.tags?.includes('dividend') || f.tags?.includes('bonus_split') || f.tags?.includes('buyback_rights') ? 'capital'
          : 'other',
        status: 'confirmed',
        date_ist: f.date || '',
        time_ist: null,
        fiscal_quarter: fiscalQuarter(f.date),
        headline: f.title || f.summary || 'Exchange filing',
        summary: f.summary || f.title || '',
        primary_url: safeUrl(f.url) || null,
        exchanges: ['NSE'],
        filing_ids: [],
        revision_count: 0,
        is_catalyst: !(f.tags || []).every(t => t === 'announcement'),
        sources: [f.source || 'live-events.json (fallback)'],
      }));
    }

    const merged = mergeCompanyEvents(ciEvents, getManualEvents(), sym);
    const quarters = [...new Set(merged.map(e => e.fiscal_quarter || fiscalQuarter(e.date_ist)))].sort((a, b) => quarterRank(b) - quarterRank(a));
    const qLower = uiState.search.trim().toLowerCase();
    const filtered = merged.filter(ev => {
      if (uiState.group !== 'all' && ev.group !== uiState.group) return false;
      if (uiState.quarter !== 'all' && (ev.fiscal_quarter || fiscalQuarter(ev.date_ist)) !== uiState.quarter) return false;
      if (uiState.catalystsOnly && !ev.is_catalyst) return false;
      if (qLower && !`${ev.headline} ${ev.summary} ${ev.type_label} ${ev.fiscal_quarter} ${ev.assessment?.label || ''}`.toLowerCase().includes(qLower)) return false;
      return true;
    });

    const notesMap = getNotesMap();
    const selectedEv = uiState.selectedEventId ? merged.find(e => e.event_id === uiState.selectedEventId) : null;
    const isinHistLen = masterCo?.isin_history?.length || 0;
    const symHistLen = masterCo?.symbol_history?.length || 0;

    const identityHtml = `<div class="cat-id-strip">
      <span><strong>ID:</strong> ${esc(masterCo?.company_id || companyEntry?.company_id || 'Pending master')}</span>
      <span><strong>NSE:</strong> ${esc(sym)}</span>
      <span><strong>BSE:</strong> ${esc(masterCo?.bse_code || companyEntry?.bse_code || 'Unavailable')}</span>
      <span><strong>ISIN:</strong> ${esc(masterCo?.isin_current || ctx?.isin || 'Unavailable')}${isinHistLen > 1 ? ` (${isinHistLen} hist)` : ''}</span>
      ${symHistLen > 1 ? `<span><strong>Former:</strong> ${esc(masterCo.symbol_history.slice(0, -1).map(s => s.symbol).join(', '))}</span>` : ''}
      <span><strong>Board:</strong> ${esc(masterCo?.board_type || companyEntry?.board_type || 'unknown')}</span>
      <span><strong>Benchmark:</strong> Computed peer basket / Nifty 500 fallback</span>
    </div>`;

    const viewBody = shState === 'loading' && !merged.length
      ? '<div class="bc-empty">Loading Events &amp; Catalysts shard…</div>'
      : uiState.view === 'quarter'
        ? renderQuarterPipeline(companyEntry?.quarter_checklist || [], !!companyEntry?.has_concall_history)
        : uiState.view === 'calendar'
          ? renderCompanyCalendar(filtered)
          : !filtered.length
            ? `<div class="bc-empty">No events matched for ${esc(sym)}.${usingFallback ? ' Full shard builds on the next GitHub Actions run.' : ''}</div>`
            : groupByQuarter(filtered).map(([q, items]) => `
              <div class="cat-quarter-block">
                <div class="cat-q-head"><h3>${esc(q)}</h3><span>${items.length} event${items.length === 1 ? '' : 's'}</span></div>
                <div class="cat-timeline">
                  ${items.map(ev => {
                    const st = STATUS_META[ev.status] || STATUS_META.confirmed;
                    const asmt = ev.assessment || null;
                    const url = ev.manual ? safeManualUrl(ev.primary_url) : safeUrl(ev.primary_url);
                    const note = notesMap[ev.event_id];
                    return `<article class="cat-card ${st.cls}">
                      <div class="cat-card-top">
                        <span class="cat-status ${st.cls}">${esc(st.label)}</span>
                        <span class="bc-pill ${ev.group === 'risk' ? 'neg' : ev.group === 'business' || ev.group === 'capital' ? 'pos' : ev.group === 'investor_comm' ? 'info' : ''}">${esc(ev.type_label || ev.type)}</span>
                        ${asmt?.label ? `<span class="bc-pill ${LABEL_CLS[asmt.label] || ''}">${esc(asmt.label)}</span>` : ''}
                        ${ev.exchanges?.length ? `<span class="cat-ex-pill">${esc(ev.exchanges.join(' + '))}</span>` : ''}
                        ${ev.revision_count > 0 ? `<span class="bc-pill warn">Revised (${ev.revision_count})</span>` : ''}
                        ${ev.manual ? '<span class="bc-pill info">Manual</span>' : ''}
                        <span class="cat-ts">${esc(fmtIst(ev))}</span>
                      </div>
                      <div class="cat-headline">${esc(ev.headline)}</div>
                      ${ev.superseded_by ? `<div class="cat-superseded">Superseded by rescheduled event</div>` : ''}
                      <div class="cat-card-actions">
                        <button type="button" class="bc-btn sm primary" data-cat-open="${esc(ev.event_id)}">Inspect${Number.isFinite(asmt?.ar_1d) ? ` (${fmtSigned(asmt.ar_1d, 1, '% AR')})` : ''}</button>
                        ${url ? `<a class="bc-btn sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">PDF ↗</a>` : ''}
                        ${note ? '<span class="bc-pill">Has note</span>' : ''}
                      </div>
                    </article>`;
                  }).join('')}
                </div>
              </div>`).join('');

    const uploadHtml = `<details class="cat-upload-box"${uiState.uploadMsg ? ' open' : ''}>
      <summary>+ Manual CSV / PDF upload or External Shock tag (browser-local only)</summary>
      <div class="cat-upload-grid">
        <div>
          <label class="cat-label">Import CSV <code>symbol,date,time_ist,exchange,category,headline,summary,url</code></label>
          <input type="file" id="catCsvFile" accept=".csv,text/csv" class="bc-input">
        </div>
        <div class="cat-shock-form">
          <label class="cat-label">Add manual event / external shock for ${esc(sym)}</label>
          <div class="cat-shock-row">
            <input type="date" id="catManDate" class="bc-input" value="${esc(new Date().toISOString().slice(0, 10))}">
            <select id="catManCat" class="bc-select">
              <option value="external_shock">External / macro shock</option>
              <option value="order_win">Order win</option>
              <option value="capex">Capex / expansion</option>
              <option value="results">Financial results</option>
              <option value="rating_change">Credit rating change</option>
              <option value="announcement">Other announcement</option>
            </select>
            <input type="text" id="catManHead" class="bc-input" placeholder="Short headline…">
            <input type="file" id="catManPdf" accept=".pdf,application/pdf">
            <button type="button" class="bc-btn sm primary" id="catManAdd">Save locally</button>
          </div>
        </div>
      </div>
      ${uiState.uploadMsg ? `<p class="cat-upload-msg">${esc(uiState.uploadMsg)}</p>` : ''}
    </details>`;

    return `<div class="cat-wrap">
      ${identityHtml}
      ${renderHeader(companyEntry?.next_event, companyEntry?.latest_result)}
      ${renderSourceStrip()}
      <div class="bc-controls" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div class="bc-tabs" role="tablist">
          <button type="button" class="${uiState.view === 'quarter' ? 'active' : ''}" data-cat-view="quarter">Quarter View</button>
          <button type="button" class="${uiState.view === 'timeline' ? 'active' : ''}" data-cat-view="timeline">Timeline (${filtered.length})</button>
          <button type="button" class="${uiState.view === 'calendar' ? 'active' : ''}" data-cat-view="calendar">Calendar</button>
        </div>
        <div class="bc-controls cat-filters">
          <input type="search" class="bc-input" id="catSearch" value="${esc(uiState.search)}" placeholder="Search…" style="width:160px;height:30px">
          <select class="bc-select" id="catGroup" style="height:30px">${GROUP_OPTIONS.map(([k, l]) => `<option value="${k}"${uiState.group === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <select class="bc-select" id="catQuarter" style="height:30px"><option value="all">All Qs</option>${quarters.map(q => `<option value="${esc(q)}"${uiState.quarter === q ? ' selected' : ''}>${esc(q)}</option>`).join('')}</select>
          <button type="button" class="bc-btn sm ${uiState.catalystsOnly ? 'active' : ''}" id="catOnlyBtn">Catalysts only</button>
        </div>
      </div>
      ${selectedEv ? renderEventDetail(selectedEv, notesMap) : ''}
      ${viewBody}
      ${uploadHtml}
    </div>`;
  }

  function bindCompanyTab(host, sym, rerender) {
    host.querySelectorAll('[data-cat-view]').forEach(b => b.onclick = () => { uiState.view = b.dataset.catView; rerender(); });
    host.querySelectorAll('[data-cat-open]').forEach(b => b.onclick = () => { uiState.selectedEventId = b.dataset.catOpen; rerender(); });
    host.querySelectorAll('[data-cat-day]').forEach(c => c.onclick = e => {
      if (e.target.closest('button')) return;
      uiState.calDay = c.dataset.catDay;
      rerender();
    });
    host.querySelector('#catCalMonth')?.addEventListener('change', e => { uiState.calMonth = e.target.value; uiState.calDay = ''; rerender(); });
    host.querySelector('#catDetailClose')?.addEventListener('click', () => { uiState.selectedEventId = ''; rerender(); });

    const sr = host.querySelector('#catSearch');
    if (sr) sr.oninput = () => {
      uiState.search = sr.value;
      clearTimeout(sr._t);
      sr._t = setTimeout(() => { rerender(); const n = host.querySelector('#catSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160);
    };
    host.querySelector('#catGroup')?.addEventListener('change', e => { uiState.group = e.target.value; rerender(); });
    host.querySelector('#catQuarter')?.addEventListener('change', e => { uiState.quarter = e.target.value; rerender(); });
    host.querySelector('#catOnlyBtn')?.addEventListener('click', () => { uiState.catalystsOnly = !uiState.catalystsOnly; rerender(); });

    host.querySelectorAll('[data-cat-nsave]').forEach(b => b.onclick = () => {
      const id = b.dataset.catNsave;
      const ta = host.querySelector(`[data-cat-ntext="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id}"]`);
      saveNote(id, ta ? ta.value : '');
      root.BC?.toast?.('Note saved locally');
      rerender();
    });
    host.querySelectorAll('[data-cat-pdf]').forEach(b => b.onclick = () => {
      openLocalPdf(b.dataset.catPdf).then(ok => {
        if (!ok) root.BC?.toast?.('Local PDF not found in this browser', 'warn');
      }).catch(() => root.BC?.toast?.('Unable to open local PDF', 'warn'));
    });

    const csvInput = host.querySelector('#catCsvFile');
    if (csvInput) csvInput.onchange = async () => {
      const f = csvInput.files?.[0];
      if (!f) return;
      if (f.size > 2 * 1024 * 1024) { uiState.uploadMsg = 'CSV must be under 2 MB.'; rerender(); return; }
      const parsed = parseManualCsv(await f.text(), sym);
      if (parsed.events.length) saveManualEvents([...getManualEvents(), ...parsed.events]);
      uiState.uploadMsg = `Imported ${parsed.events.length} manual event(s)${parsed.errors.length ? ` (${parsed.errors.length} skipped: ${parsed.errors[0]})` : ''}.`;
      rerender();
    };

    const addBtn = host.querySelector('#catManAdd');
    if (addBtn) addBtn.onclick = async () => {
      const dateVal = validDate(host.querySelector('#catManDate')?.value);
      const catVal = String(host.querySelector('#catManCat')?.value || 'external_shock');
      const headVal = String(host.querySelector('#catManHead')?.value || '').trim().slice(0, 200);
      const pdfFile = host.querySelector('#catManPdf')?.files?.[0] || null;
      if (!dateVal || !headVal) { uiState.uploadMsg = 'Enter a valid date and headline.'; rerender(); return; }
      const evId = `MAN-${sym}-${dateVal}-${Date.now().toString(36).toUpperCase()}`;
      let hasPdf = false;
      if (pdfFile) {
        try { await saveLocalPdf(evId, pdfFile); hasPdf = true; }
        catch (err) { uiState.uploadMsg = `PDF skipped: ${err.message}`; rerender(); return; }
      }
      const group = catVal === 'external_shock' ? 'external' : catVal === 'results' ? 'results' : catVal === 'rating_change' ? 'risk' : 'business';
      saveManualEvents([...getManualEvents(), {
        event_id: evId, symbol: sym, type: catVal,
        type_label: catVal.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        group, group_label: GROUP_OPTIONS.find(([k]) => k === group)?.[1] || 'Other',
        status: 'confirmed', date_ist: dateVal, time_ist: null, event_time_ist: null,
        fiscal_quarter: fiscalQuarter(dateVal), headline: headVal, summary: headVal,
        primary_url: null, exchanges: ['MANUAL'], filing_ids: [], revision_count: 0,
        is_catalyst: true, superseded_by: null, sources: ['manual_upload'], manual: true, has_local_pdf: hasPdf,
      }]);
      uiState.uploadMsg = `Saved manual event locally${hasPdf ? ' with attached PDF' : ''}.`;
      rerender();
    };
  }

  return {
    MANUAL_KEY,
    NOTES_KEY,
    LAST_VISIT_KEY,
    STATUS_META,
    fiscalQuarter,
    parseCsvRows,
    parseManualCsv,
    safeUrl,
    safeManualUrl,
    groupByQuarter,
    mergeCompanyEvents,
    markVisitedNow,
    getLastVisit,
    getManualEvents,
    getNotesMap,
    saveNote,
    ensureBase,
    ensureIndex,
    ensureUnexplained,
    getIndexData: () => indexCache,
    getIndexState: () => indexState,
    getUnexplainedData: () => unexplainedCache,
    getSourceStatus: () => sourceStatusCache,
    renderSourceStrip,
    renderReactionSvg,
    renderCompanyTab,
    bindCompanyTab,
  };
});
