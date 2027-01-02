/* Breakout Charts T1 — Pure Technical Indicators, CSV/ZIP Parsers, EOD Date Guards & Demo Series
 * Shared UMD module used identically by browser runtime, Node snapshot builders, and validation tests.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.T1Indicators = api;
    for (const [k, v] of Object.entries(api)) {
      if (k !== 'demo' && typeof root[k] === 'undefined') root[k] = v;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const formatters = new Map();
  const fmt = (v, d = 1) => {
    if (!Number.isFinite(v)) return '—';
    if (!formatters.has(d)) {
      formatters.set(d, new Intl.NumberFormat('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
    }
    return formatters.get(d).format(v);
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
  const last = a => a[a.length - 1];
  const finite = Number.isFinite;

  function aggregate(a) {
    const out = [];
    let k = '';
    for (const row of a) {
      const d = new Date(row[0] + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const week = d.toISOString().slice(0, 10);
      if (week !== k) {
        out.push([...row]);
        k = week;
      } else {
        const x = last(out);
        x[0] = row[0];
        x[2] = Math.max(x[2], row[2]);
        x[3] = Math.min(x[3], row[3]);
        x[4] = row[4];
        x[5] += row[5];
      }
    }
    return out;
  }

  function calc(symbol, a, ctx) {
    const activeMode = ctx?.mode ?? (typeof root.mode === 'string' ? root.mode : 'actual');
    const refMaster = ctx?.referenceMaster ?? (root.referenceMaster && typeof root.referenceMaster === 'object' ? root.referenceMaster : {});
    const instMaster = ctx?.instrumentMaster ?? (root.instrumentMaster && typeof root.instrumentMaster === 'object' ? root.instrumentMaster : {});
    const n = a.length;
    const c = last(a);
    const p = a[n - 2];
    const slice = k => a.slice(-k);
    const ret = k => (n > k ? c[4] / a[n - 1 - k][4] - 1 : NaN);
    const ma = k => (n >= k ? mean(slice(k).map(x => x[4])) : NaN);
    const hi = k => Math.max(...slice(k).map(x => x[2]));
    const rng = b => (b.length ? (Math.max(...b.map(x => x[2])) / Math.min(...b.map(x => x[3])) - 1) * 100 : NaN);
    const high = hi(252);
    const near = (c[4] / high - 1) * 100;
    const adr = n >= 20 ? mean(slice(20).map(x => (x[2] / x[3] - 1) * 100)) : NaN;
    const turn = n >= 20 ? mean(slice(20).map(x => x[4] * x[5])) / 1e7 : NaN;
    const s20 = ma(20), s50 = ma(50), s200 = ma(200);
    const old200 = n >= 220 ? mean(a.slice(-220, -20).map(x => x[4])) : NaN;
    const volDen = n >= 55 ? mean(a.slice(-55, -5).map(x => x[5])) : NaN;
    const vol = n >= 55 && finite(volDen) && volDen > 0 ? mean(slice(5).map(x => x[5])) / volDen : NaN;
    const rvolDen = n >= 21 ? mean(a.slice(-21, -1).map(x => x[5])) : NaN;
    const rvol = n >= 21 && finite(rvolDen) && rvolDen > 0 ? c[5] / rvolDen : NaN;
    const r1 = rng(a.slice(-30, -20));
    const r2 = rng(a.slice(-20, -10));
    const r3 = rng(slice(10));
    const trend = n >= 200 && c[4] > s50 && s50 > s200;
    const rising = finite(old200) && s200 > old200;
    const dry = finite(vol) && vol <= 0.65;
    const tight = n >= 10 && r3 <= 6;
    const contraction = n >= 30 && r1 > r2 && r2 > r3 && r3 <= 8;
    const nearFlag = n >= 252 && near >= -15;
    const vcp = contraction && dry && trend && nearFlag;
    const w = aggregate(a.slice(-42));
    const wi = new Date(c[0] + 'T00:00:00Z').getUTCDay() === 5 ? w.length - 1 : w.length - 2;
    const inside = wi >= 1 && w[wi][2] <= w[wi - 1][2] && w[wi][3] >= w[wi - 1][3];
    const pivot = n >= 21 ? Math.max(...a.slice(-21, -1).map(x => x[2])) : NaN;
    const priorPivot = n >= 22 ? Math.max(...a.slice(-22, -2).map(x => x[2])) : NaN;
    const gap = (c[4] / pivot - 1) * 100;
    const triggered = finite(gap) && gap >= 0 && gap <= 5 && p && p[4] < priorPivot;
    const extended = finite(gap) && gap > 5;
    const prev10 = a.slice(-11, -1);
    const priorTight = prev10.length === 10 && rng(prev10) <= 8;
    const ready = trend && nearFlag && (tight || contraction) && gap < 0 && gap >= -3;
    const forming = trend && nearFlag && (tight || contraction) && gap < -3 && gap >= -10;
    const low60 = n >= 60 ? Math.min(...a.slice(-60).map(x => x[3])) : NaN;
    const power = n >= 60 && c[4] / low60 >= 1.6 && tight && trend;
    const ref = Object.hasOwn(refMaster, symbol) ? refMaster[symbol] : {};
    const manual = Object.hasOwn(instMaster, symbol) ? instMaster[symbol] : {};
    const autoSec = typeof window !== 'undefined' ? (window.autoResearch?.sector?.(symbol) || '') : '';
    const info = { name: manual.name || ref.name || '', industry: manual.industry || autoSec || ref.sector || '', type: manual.type };
    const suspect = /(ETF|BEES|REIT|INVIT|GILT|LIQUID|LOWVOL|^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX)/i.test(symbol) || ref.excluded === true;
    const verified = activeMode === 'demo' || info.type === 'equity';
    const excluded = activeMode !== 'demo' && (info.type === 'exclude' || (!verified && suspect));
    const mapped = activeMode === 'demo' || verified || (!!info.industry && !excluded);
    const liquid = finite(turn) && turn >= 2 && c[4] >= 30;
    const quality = !excluded && liquid;
    return {
      symbol, n, date: c[0], close: c[4], change: p ? (c[4] / p[4] - 1) * 100 : NaN,
      near, high, adr, turn, s20, s50, s200, vol, rvol, r1, r2, r3, trend, rising, dry, tight,
      contraction, nearFlag, vcp, inside, pivot, gap, ready, forming, triggered: !!triggered,
      extended, power, priorTight, verified, mapped, excluded, quality,
      industry: info.industry || '', name: info.name || '',
      ret21: ret(21) * 100, ret63: ret(63) * 100,
      raw: n >= 253 ? 0.5 * ret(63) + 0.3 * ret(126) + 0.2 * ret(252) : NaN,
      rawPast: n >= 274 ? 0.5 * (a[n - 22][4] / a[n - 85][4] - 1) + 0.3 * (a[n - 22][4] / a[n - 148][4] - 1) + 0.2 * (a[n - 22][4] / a[n - 274][4] - 1) : NaN,
      rs: null, score: null,
    };
  }

  function rankRows(rows, field, target) {
    const r = rows.filter(x => finite(x[field])).sort((a, b) => a[field] - b[field]);
    for (let i = 0; i < r.length;) {
      let j = i + 1;
      while (j < r.length && r[j][field] === r[i][field]) j++;
      const p = r.length > 1 ? Math.round(1 + 98 * ((i + j - 1) / 2) / (r.length - 1)) : null;
      for (let k = i; k < j; k++) r[k][target] = p;
      i = j;
    }
    return r.length;
  }

  function stage(x) {
    return x.unverifiedBridge ? 'History check'
      : x.stale ? 'Stale'
      : x.failed ? 'Failed break'
      : x.extended ? 'Extended'
      : x.triggered ? 'Triggered'
      : x.gap >= 0 ? 'Above pivot'
      : x.ready ? 'Ready'
      : x.forming ? 'Forming'
      : 'Tracking';
  }

  function eodAgeDays(date, now = new Date()) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = k => today.find(x => x.type === k).value;
    const iso = get('year') + '-' + get('month') + '-' + get('day');
    return Math.round((Date.parse(iso) - Date.parse(date)) / 86400000);
  }

  function eodDateError(date, now = new Date()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      return 'Missing or invalid source date';
    }
    if (eodAgeDays(date, now) < 0) return 'Source date ' + date + ' is in the future';
    return '';
  }

  function eodFreshness(date, now = new Date()) {
    return eodDateError(date, now) || (eodAgeDays(date, now) > 4 ? 'Source ' + date + ' is ' + eodAgeDays(date, now) + ' calendar days old' : '');
  }

  function eodSyncDecision(date, oldDate, now = new Date()) {
    const invalid = eodDateError(date, now);
    if (invalid) return { error: invalid };
    if (oldDate && date < oldDate) return { error: 'Source data ' + date + ' is older than existing prices ' + oldDate + '; local prices preserved' };
    return { warning: eodFreshness(date, now) };
  }

  function csvRows(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"' && !field) quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        if (row.some(x => x.trim())) rows.push(row);
        row = []; field = '';
      } else field += c;
    }
    if (quoted) throw Error('Unclosed CSV quote');
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function normDate(s) {
    s = String(s || '').trim();
    let y, m, d;
    if (/^\d{4}-\d\d-\d\d/.test(s)) {
      [y, m, d] = s.slice(0, 10).split('-');
    } else if (/^\d{4}\/\d\d\/\d\d$/.test(s)) {
      [y, m, d] = s.split('/');
    } else if (/^\d{1,2}[-/][A-Za-z]{3}[-/]\d{4}$/.test(s)) {
      const a = s.split(/[-/]/);
      d = a[0];
      m = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(a[1].toUpperCase()) + 1;
      y = a[2];
    } else if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(s)) {
      [d, m, y] = s.split(/[-/]/);
    } else if (/^\d{8}$/.test(s)) {
      y = s.slice(0, 4); m = s.slice(4, 6); d = s.slice(6);
    } else return '';
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(iso + 'T00:00:00Z');
    return finite(+dt) && dt.toISOString().slice(0, 10) === iso ? iso : '';
  }

  function valid(s, date, v) {
    return typeof s === 'string' && /^[A-Z0-9&_.-]{1,40}$/.test(s) && !!date && v.length === 5 &&
      v.every(finite) && Math.min(...v.slice(0, 4)) > 0 && v[1] >= Math.max(v[0], v[3], v[2]) &&
      v[2] <= Math.min(v[0], v[3]) && v[4] >= 0;
  }

  function parseCSV(text, fallback) {
    const raw = csvRows(text.replace(/^\uFEFF/, ''));
    if (raw.length < 2) throw Error('CSV is empty');
    const headers = raw.shift().map(s => s.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
    const ix = (...a) => a.map(s => headers.indexOf(s)).find(i => i >= 0) ?? -1;
    const si = ix('symbol', 'tckrsymb', 'ticker', 'tradingsymbol');
    const di = ix('date', 'traddt', 'bizdt', 'timestamp', 'date1', 'tradingdate');
    const oi = ix('open', 'openprice', 'opnpric');
    const hi = ix('high', 'highprice', 'hghpric');
    const li = ix('low', 'lowprice', 'lwpric');
    const ci = ix('close', 'closeprice', 'clspric');
    const vi = ix('volume', 'tottrdqty', 'ttltradgvol', 'ttltrdqnty');
    const se = ix('series', 'sctysrs');
    if ([si, oi, hi, li, ci, vi].some(i => i < 0) || (di < 0 && !fallback)) {
      throw Error('Missing required symbol/date/OHLCV columns (or fallback date)');
    }
    const rows = [];
    let skipped = 0;
    for (const r of raw) {
      if (se >= 0 && r[se]?.trim().toUpperCase() !== 'EQ') { skipped++; continue; }
      const s = r[si]?.trim().toUpperCase();
      const date = normDate(di >= 0 ? r[di] : fallback);
      const values = [oi, hi, li, ci, vi].map(i => (r[i]?.trim() ? Number(r[i].replace(/,/g, '')) : NaN));
      if (valid(s, date, values)) rows.push([s, [date, ...values]]);
      else skipped++;
    }
    return { rows, skipped };
  }

  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let e = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw Error('Invalid ZIP');
    let p = dv.getUint32(e + 16, true);
    const n = dv.getUint16(e + 10, true);
    const out = [];
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw Error('Invalid ZIP directory');
      const method = dv.getUint16(p + 10, true);
      const size = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true);
      const ex = dv.getUint16(p + 30, true);
      const cl = dv.getUint16(p + 32, true);
      const loc = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.slice(p + 46, p + 46 + nl));
      p += 46 + nl + ex + cl;
      if (!/\.csv$/i.test(name)) continue;
      if (usize > 150e6) throw Error('ZIP member exceeds 150 MB');
      const start = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true);
      const part = bytes.slice(start, start + size);
      let txt;
      if (method === 0) txt = new TextDecoder().decode(part);
      else if (method === 8) txt = await new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      else throw Error('Unsupported ZIP compression');
      out.push(txt);
    }
    if (!out.length) throw Error('No CSV inside ZIP');
    return out;
  }

  function demoData() {
    let seed = 9321;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const days = [];
    const d = new Date('2025-08-25T00:00:00Z');
    while (days.length < 330) {
      if (d.getUTCDay() > 0 && d.getUTCDay() < 6) days.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    const out = {};
    ['DEMO-ALPHA', 'DEMO-BETA', 'DEMO-GAMMA', 'DEMO-DELTA', 'DEMO-EPSILON', 'DEMO-ZETA', 'DEMO-ETA', 'DEMO-THETA', 'DEMO-IOTA', 'DEMO-KAPPA', 'DEMO-LAMBDA', 'DEMO-MU'].forEach((s, j) => {
      let p = 120 + j * 38;
      const rows = [];
      days.forEach((date, i) => {
        const o = p;
        const amp = i > 300 && j < 5 ? 0.008 : i > 280 && j < 5 ? 0.018 : 0.034;
        const drift = j < 6 ? 0.0019 : j < 9 ? 0.0005 : -0.0013;
        p = Math.max(12, o * (1 + drift + (rand() - 0.5) * amp * 2));
        const h = Math.max(o, p) * (1 + rand() * amp * 0.55);
        const l = Math.min(o, p) * (1 - rand() * amp * 0.55);
        const v = Math.round((300000 + j * 85000) * (0.5 + rand() * 1.5) * (i > 310 && j < 5 ? 0.32 : 1) * (i === 260 ? 4 : 1));
        rows.push([date, o, h, l, p, v]);
      });
      out[s] = rows;
    });
    return out;
  }

  return {
    fmt, esc, mean, last, finite, aggregate, calc, rankRows, stage,
    eodAgeDays, eodDateError, eodFreshness, eodSyncDecision,
    csvRows, normDate, parseCSV, valid, unzip, demoData,
  };
});
