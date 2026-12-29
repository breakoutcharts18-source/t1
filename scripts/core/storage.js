/* Breakout Charts T1 — Browser Storage, IndexedDB, Reference Master & Backup Helpers */
'use strict';

const $ = id => document.getElementById(id);
const sleep = () => new Promise(r => setTimeout(r, 0));

var referenceMaster = {};
var referenceDate = '';
var referenceStatus = 'Not loaded';
var referenceLoading = null;
try {
  const c = JSON.parse(localStorage.getItem('market-sector-reference-v1') || '{}');
  referenceMaster = c.rows || {};
  referenceDate = c.date || '';
} catch {}

var instrumentMaster = {};
var masterInfo = {};
try {
  const t = JSON.parse(localStorage.getItem('breakouts-master-v3') || '{}');
  instrumentMaster = t.rows || {};
  masterInfo = t.info || {};
} catch {}

var research = {};
try {
  research = JSON.parse(localStorage.getItem('breakouts-research-v1') || '{}');
} catch {
  research = {};
}

var db = null;
var storeError = '';
var storageReady = false;
var actual = {};
var metadata = { adjusted: null };

function notice(t) {
  const el = $('notice');
  if (!el) return;
  el.textContent = t;
  el.classList.toggle('show', !!t);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('breakouts-eod-v1', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('symbols', { keyPath: 'symbol' });
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function loadDB(includeRows = true) {
  if (includeRows && typeof readDailyDB === 'function') return readDailyDB(db);
  return new Promise((resolve, reject) => {
    const t = db.transaction(['symbols', 'meta']);
    const store = t.objectStore('symbols');
    const r = includeRows ? store.getAll() : null;
    const m = t.objectStore('meta').get('config');
    t.oncomplete = () => {
      if (r) actual = Object.fromEntries(r.result.map(x => [x.symbol, x.rows]));
      metadata = m.result || { adjusted: null };
      resolve();
    };
    t.onerror = () => reject(t.error || Error('Storage read failed'));
    t.onabort = () => reject(t.error || Error('Storage transaction aborted'));
  });
}

function writeDB(changes, meta, clear = false) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(Error('Browser storage unavailable'));
      return;
    }
    const t = db.transaction(['symbols', 'meta'], 'readwrite');
    const s = t.objectStore('symbols');
    if (clear) {
      s.clear();
      t.objectStore('meta').clear();
    }
    for (const [symbol, rows] of Object.entries(changes)) s.put({ symbol, rows });
    t.objectStore('meta').put(meta, 'config');
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || Error('Storage transaction aborted'));
  });
}

function persist() {
  try {
    localStorage.setItem('breakouts-research-v1', JSON.stringify(research));
    return true;
  } catch {
    notice('Research storage failed. Export research to keep a backup.');
    return false;
  }
}

function download(name, obj) {
  const u = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 500);
}

function parseReferenceMaster(csv) {
  const a = csvRows(csv.replace(/^\uFEFF/, ''));
  const h = (a.shift() || []).map(x => x.trim().toLowerCase());
  const ix = k => h.indexOf(k);
  const si = ix('ticker'), mi = ix('market'), ni = ix('name'), ii = ix('sector');
  if ([si, mi, ni, ii].some(i => i < 0)) throw Error('Unexpected metadata columns');
  const out = Object.create(null);
  const conflicts = new Set();
  for (const row of a) {
    if ((row[mi] || '').trim().toUpperCase() !== 'NSE') continue;
    const sym = (row[si] || '').trim().toUpperCase();
    const name = (row[ni] || '').trim().slice(0, 180);
    const sector = (row[ii] || '').trim().slice(0, 100);
    if (!/^[A-Z0-9&_.-]{1,40}$/.test(sym) || ['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE'].includes(sym) ||
      !name || !sector || /^(?:n\/a|none|null|unknown|—|-)$/i.test(sector) || conflicts.has(sym)) continue;
    const excluded = /\b(?:ETF|exchange.traded fund|mutual fund|REIT|InvIT|investment trust)\b/i.test(name) ||
      /^(?:ETF|Funds?|Miscellaneous funds)$/i.test(sector);
    const r = { name, sector, excluded };
    if (out[sym] && JSON.stringify(out[sym]) !== JSON.stringify(r)) {
      delete out[sym];
      conflicts.add(sym);
      continue;
    }
    out[sym] = r;
  }
  return out;
}

async function refreshSectorReference(force = false) {
  if (referenceLoading) return referenceLoading;
  if (!force && Object.keys(referenceMaster).length && Date.now() - Date.parse(referenceDate) < 7 * 864e5) {
    referenceStatus = 'Cached sector reference';
    return;
  }
  referenceLoading = (async () => {
    referenceStatus = 'Refreshing sector mapping…';
    try {
      const url = 'https://huggingface.co/datasets/kjhq/India-Stock-Symbols-and-Metadata/resolve/main/india.csv';
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 18000);
      let csv;
      try {
        const response = await fetch(url, { signal: ctl.signal, credentials: 'omit' });
        if (!response.ok) throw Error('HTTP ' + response.status);
        csv = await response.text();
      } finally {
        clearTimeout(t);
      }
      if (csv.length > 3e6) throw Error('Unexpected file size');
      const rows = parseReferenceMaster(csv);
      if (Object.keys(rows).length < 300) throw Error('Unexpectedly small reference dataset');
      referenceMaster = rows;
      referenceDate = new Date().toISOString();
      referenceStatus = 'Sector reference loaded';
      try {
        localStorage.setItem('market-sector-reference-v1', JSON.stringify({ rows, date: referenceDate }));
      } catch {
        referenceStatus += ' (session only)';
      }
      if (typeof mode !== 'undefined' && mode === 'actual' && typeof scan === 'function') scan();
    } catch {
      referenceStatus = Object.keys(referenceMaster).length
        ? 'Refresh failed; using cached mapping'
        : 'Secondary sector reference unavailable';
    } finally {
      referenceLoading = null;
    }
  })();
  return referenceLoading;
}
