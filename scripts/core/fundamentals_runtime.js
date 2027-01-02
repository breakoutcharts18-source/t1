/* Breakout Charts T1 — Fundamentals Runtime, Quarterly/Annual/Story Hydrator & Lazy Feeds */
'use strict';

var qRecords = new Map();
var baselineQuarters = new Map();
var storyRecords = new Map();
var mcFull = { q: {}, h: {}, m: {}, p: {}, s: {}, i: [] };
var mcURL = 'https://mcapital.in/tools/financial-market-data-downloader';
var mcDate = '';
var mcapitalData = {};
var mcInputs = {};
var instPick = null;

window.__bcMc = { mc: mcFull, date: mcDate };

const qNum = v => typeof v === 'number' && Number.isFinite(v);
function qDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
}

const e = (tag, t, cls) => {
  const n = document.createElement(tag);
  if (t !== undefined) n.textContent = t;
  if (cls) n.className = cls;
  return n;
};

const qSeed = { schema: 'quarterly-v1', asOf: '2000-01-01', records: {} };
const storySeed = { schema: 'business-story-v1', asOf: '2000-01-01', records: {} };

function qNormalize(d) {
  if (!d || d.schema !== 'quarterly-v1' || !qDate(d.asOf) || d.asOf > new Date().toISOString().slice(0, 10) || !d.records || typeof d.records !== 'object') {
    throw Error('Invalid quarterly snapshot');
  }
  const out = new Map();
  for (const [sym, r] of Object.entries(d.records)) {
    if (!/^[A-Z0-9&_.-]{1,40}$/.test(sym) || !['Consolidated', 'Standalone'].includes(r?.basis) || !qDate(r.filed) || r.filed > d.asOf || !Array.isArray(r.rows)) continue;
    const rows = [], seen = new Set();
    let bad = false;
    for (const x of r.rows) {
      if (!qDate(x?.end) || x.end > r.filed || seen.has(x.end) || typeof x.source !== 'string' || !/^https:\/\//.test(x.source) ||
        !['revenue', 'pat', 'eps'].every(k => x[k] === null || qNum(x[k])) || !['revenue', 'pat', 'eps'].some(k => qNum(x[k]))) {
        bad = true; break;
      }
      seen.add(x.end);
      rows.push({ ...x });
    }
    if (!bad && rows.length) {
      rows.sort((a, b) => b.end.localeCompare(a.end));
      out.set(sym, { basis: r.basis, filed: r.filed, note: typeof r.note === 'string' ? r.note.slice(0, 500) : '', rows });
    }
  }
  return out;
}

function qIngest(d) {
  for (const [sym, r] of qNormalize(d)) {
    const old = qRecords.get(sym);
    if (!old || r.filed > old.filed || (r.filed === old.filed && r.rows.length > old.rows.length)) qRecords.set(sym, r);
  }
}
qIngest(qSeed);

function qShift(end, months) {
  const d = new Date(end + 'T00:00:00Z');
  const day = d.getUTCDate(), m = d.getUTCMonth(), y = d.getUTCFullYear();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m + months + 1, 0));
  if (day !== lastDay) t.setUTCDate(Math.min(day, t.getUTCDate()));
  return t.toISOString().slice(0, 10);
}
function qGrowth(a, b) { return qNum(a) && qNum(b) && b > 0 ? (a / b - 1) * 100 : null; }
function qMargin(r) { return qNum(r?.revenue) && r.revenue > 0 && qNum(r.pat) ? (r.pat / r.revenue) * 100 : null; }
function qDelta(a, b) { return qNum(a) && qNum(b) ? a - b : null; }
function qCompare(row, base, key) {
  if (key === 'margin') return qDelta(qMargin(row), qMargin(base));
  if (key === 'opMargin') return qDelta(row?.opMargin, base?.opMargin);
  if (key === 'eps' && (row?.epsComparable === false || base?.epsComparable === false)) return null;
  return qGrowth(row?.[key], base?.[key]);
}
function qStats(r) {
  if (!r?.rows.length) return null;
  const row = r.rows[0];
  const old = r.rows.find(x => x.end === qShift(row.end, -12));
  const prev = r.rows.find(x => x.end === qShift(row.end, -3));
  const prevOld = prev && r.rows.find(x => x.end === qShift(prev.end, -12));
  const sales = qCompare(row, old, 'revenue');
  const eps = qCompare(row, old, 'eps');
  const pat = qCompare(row, old, 'pat');
  const previousSales = qCompare(prev, prevOld, 'revenue');
  const stale = (Date.now() - Date.parse(row.end)) / 86400000 > 180;
  return {
    row, old, prev, sales, eps, pat, previousSales,
    salesQoQ: qCompare(row, prev, 'revenue'),
    epsQoQ: qCompare(row, prev, 'eps'),
    patQoQ: qCompare(row, prev, 'pat'),
    margin: qMargin(row),
    marginYoY: qCompare(row, old, 'margin'),
    marginQoQ: qCompare(row, prev, 'margin'),
    stale,
    accelerating: qNum(sales) && qNum(previousSales) && sales > previousSales && sales > 0,
  };
}
function qMatches(sym, kind) {
  if (kind === 'all') return true;
  if (mode !== 'actual') return false;
  const x = qStats(qRecords.get(sym));
  if (!x) return false;
  if (kind === 'covered') return true;
  if (x.stale) return false;
  return kind === 'growth' ? x.sales > 0 && x.eps > 0 : kind === 'acceleration' ? x.accelerating : false;
}

const annualRoot = 'https://raw.githubusercontent.com/PhdSatyam/Phddata/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/';
const annualRootLink = 'https://github.com/PhdSatyam/Phddata/blob/51a6909436220536e7aedf91bcf1d3624b80776c/data/f/';
const annualLicense = 'https://creativecommons.org/licenses/by/4.0/';
const annualCache = new Map();

function annualNormalize(d, sym) {
  if (!d || d.s !== sym || !Array.isArray(d.years) || !d.b ||
    !d.years.every(y => Number.isInteger(y) && y >= 1990 && y <= new Date().getFullYear()) ||
    new Set(d.years).size !== d.years.length) {
    throw Error('Unexpected annual data');
  }
  const vals = ['revenue', 'profit', 'eps', 'cfo', 'assets', 'equity'];
  const choices = [];
  for (const basis of ['consolidated', 'standalone']) {
    const b = d.b[basis];
    if (!b?.k || !Array.isArray(b.o)) continue;
    const rows = d.years.map((year, i) => ({
      year, flagged: b.o.includes(year),
      ...Object.fromEntries(vals.map(v => [v, Array.isArray(b.k[v]) && Number.isFinite(b.k[v][i]) ? b.k[v][i] : null])),
    })).filter(r => !r.flagged && ['revenue', 'profit', 'eps', 'cfo'].some(v => Number.isFinite(r[v]))).sort((a, b) => b.year - a.year);
    if (rows.length) choices.push({ sym, basis, kind: d.kind, rows, latest: rows[0].year });
  }
  choices.sort((a, b) => b.latest - a.latest || Number(b.basis === 'consolidated') - Number(a.basis === 'consolidated'));
  return choices[0] || null;
}

async function annualFetch(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(9000), credentials: 'omit', cache: 'default' });
  if (!r.ok) throw Error('HTTP ' + r.status);
  return await r.json();
}

function annualLoad(sym) {
  const em = window.__t1ExtraMeta?.(sym);
  if (em && Number.isFinite(Number(em.n)) && Number(em.n) < 250) return Promise.resolve(null);
  if (annualCache.has(sym)) return annualCache.get(sym);
  const p = (async () => {
    const read = async url => { try { return annualNormalize(await annualFetch(url), sym); } catch { return null; } };
    const records = (await Promise.all([annualRoot + encodeURIComponent(sym) + '.json'].map(read))).filter(Boolean);
    records.sort((a, b) => b.latest - a.latest || Number(b.basis === 'consolidated') - Number(a.basis === 'consolidated'));
    return records[0] || null;
  })();
  annualCache.set(sym, p);
  if (annualCache.size > 60) annualCache.delete(annualCache.keys().next().value);
  return p;
}

function annualGrowth(a, b) { return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? (a / b - 1) * 100 : null; }
function annualPercent(n) { return Number.isFinite(n) ? (n > 0 ? '+' : '') + fmt(n, 1) + '%' : '—'; }
function annualFigure(n) { return Number.isFinite(n) ? fmt(n, Math.abs(n) >= 100 ? 0 : 2) : '—'; }
function annualCredit(parent, sym) {
  const p = e('p', undefined, 'annualCredit');
  const a = e('a', 'Annual report dataset');
  a.href = annualRootLink + encodeURIComponent(sym) + '.json';
  a.target = '_blank'; a.rel = 'noopener noreferrer';
  const l = e('a', 'CC BY 4.0');
  l.href = annualLicense; l.target = '_blank'; l.rel = 'noopener noreferrer';
  p.append(a, document.createTextNode(' · '), l, document.createTextNode(' · Automatically extracted; verify original filings.'));
  parent.append(p);
}

function annualSummary(parent, record, profile = false) {
  const all = record.rows;
  const latest = all.find(r => !r.flagged && [r.revenue, r.profit, r.eps, r.cfo].some(Number.isFinite));
  if (!latest) return false;
  const prev = all.find(r => r.year === latest.year - 1 && !r.flagged);
  const rev = annualGrowth(latest.revenue, prev?.revenue);
  const pat = annualGrowth(latest.profit, prev?.profit);
  const eps = annualGrowth(latest.eps, prev?.eps);
  const margin = Number.isFinite(latest.revenue) && latest.revenue > 0 && Number.isFinite(latest.profit) ? (latest.profit / latest.revenue) * 100 : null;
  const card = e('section', undefined, 'annualCard');
  card.append(e('h3', profile ? 'Annual business momentum' : 'Annual performance'));
  const periodStr = 'FY' + (latest.year - 1) + '–' + String(latest.year).slice(-2);
  const basis = record.basis === 'consolidated' ? 'Consolidated' : 'Standalone';
  card.append(e('p', periodStr + ' · ' + basis + (latest.year < new Date().getFullYear() - 1 ? ' · Older data' : ''), 'annualMeta'));
  const tiles = e('div', undefined, 'annualTiles');
  for (const [name, value, isGrowth] of [['Revenue YoY', rev, true], ['Profit YoY', pat, true], ['EPS YoY', eps, true], ['Net margin', margin, false]]) {
    if (!Number.isFinite(value)) continue;
    const t = e('div');
    t.append(e('small', name), e('b', isGrowth ? annualPercent(value) : fmt(value, 1) + '%', isGrowth ? (value > 0 ? 'up' : value < 0 ? 'down' : '') : ''));
    tiles.append(t);
  }
  if (tiles.childNodes.length) card.append(tiles);
  if (!profile) {
    const rows = all.filter(r => !r.flagged && ['revenue', 'profit', 'eps', 'cfo'].some(v => Number.isFinite(r[v]))).slice(0, 5);
    const cols = [['Revenue', 'revenue'], ['Profit', 'profit'], ['EPS', 'eps'], ['CFO', 'cfo']].filter(([, v]) => rows.some(r => Number.isFinite(r[v])));
    const table = e('table', undefined, 'annualTable'), head = e('tr');
    head.append(e('th', 'FY end'));
    for (const [label] of cols) head.append(e('th', label));
    const thead = e('thead'); thead.append(head); table.append(thead);
    const body = e('tbody');
    for (const r of rows) {
      const tr = e('tr');
      tr.append(e('td', String(r.year)));
      for (const [, v] of cols) tr.append(e('td', annualFigure(r[v])));
      body.append(tr);
    }
    table.append(body);
    const tw = e('div', undefined, 'annualTableWrap');
    tw.append(table);
    card.append(tw, e('p', '₹ crore' + (cols.some(([, v]) => v === 'eps') ? ' except EPS (₹/share)' : '') + '. Annual figures. Missing/flagged years excluded.', 'annualMeta'));
  }
  const clauses = [];
  if (Number.isFinite(rev)) clauses.push('Revenue ' + (rev >= 0 ? 'grew ' : 'fell ') + fmt(Math.abs(rev), 1) + '% YoY');
  if (Number.isFinite(pat)) clauses.push('profit ' + (pat >= 0 ? 'grew ' : 'fell ') + fmt(Math.abs(pat), 1) + '% YoY');
  if (clauses.length) card.append(e('p', clauses.join('; ') + '.', 'annualStory'));
  if (profile) card.append(e('p', 'Historical performance only. Current business catalysts and management commitments are not verified.', 'annualMeta'));
  annualCredit(card, record.sym);
  parent.append(card);
  return true;
}

function qRender(parent, sym, r = qRecords.get(sym)) {
  if (!r) return false;
  const x = qStats(r);
  const card = e('section', undefined, 'qCard');
  card.append(e('h3', 'Quarterly performance'), e('p', x.row.end + ' · ' + r.basis + (x.stale ? ' · older results' : '') + (r.automatic ? ' · NSE filings' : r.mc ? ' · Baseline export' : ' · Source-linked snapshot'), 'qMeta'));
  const cls = v => (qNum(v) ? (v > 0 ? 'up' : v < 0 ? 'down' : '') : '');
  const percent = (v, k) => (!qNum(v) ? '—' : (k === 'margin' || k === 'opMargin') ? (v > 0 ? '+' : '') + fmt(v, 1) + ' pp' : annualPercent(v));
  const val = (row, k) => (k === 'opMargin' ? (qNum(row?.opMargin) ? fmt(row.opMargin, 1) + '%' : '—') : k === 'margin' ? (qNum(qMargin(row)) ? fmt(qMargin(row), 1) + '%' : '—') : (qNum(row?.[k]) ? fmt(row[k], k === 'eps' ? 2 : 1) : '—'));
  function makeTable(headers) {
    const w = e('div', undefined, 'annualTableWrap'), t = e('table', undefined, 'qTable qCompareTable'), h = e('thead'), tr = e('tr');
    headers.forEach(v => tr.append(e('th', v)));
    h.append(tr);
    const b = e('tbody');
    t.append(h, b);
    w.append(t);
    return { w, b };
  }
  const a = makeTable(['Metric', 'Latest', 'YoY', 'QoQ']);
  window.studio?.trendCard?.(card, r);
  for (const [label, k] of [['Revenue', 'revenue'], ['Net profit', 'pat'], ['EPS', 'eps'], ['Operating / financing profit', 'opProfit'], ['Operating / financing margin', 'opMargin'], ['Net margin', 'margin']]) {
    if (val(x.row, k) === '—') continue;
    const yoy = qCompare(x.row, x.old, k), qoq = qCompare(x.row, x.prev, k), tr = e('tr');
    tr.append(e('td', label), e('td', val(x.row, k)), e('td', percent(yoy, k), cls(yoy)), e('td', percent(qoq, k), cls(qoq)));
    a.b.append(tr);
  }
  card.append(a.w, e('p', '₹ crore except EPS (₹/share). Margins in percentage points. Growth needs exact matching periods and a positive base; EPS as reported. Some issuers report half-yearly.', 'qMeta'));
  const detail = e('details', undefined, 'nativeSource qHistory');
  detail.append(e('summary', 'Reported history · ' + Math.min(8, r.rows.length) + ' periods'));
  const controls = e('div', undefined, 'qHistoryControls'), pick = e('select');
  pick.setAttribute('aria-label', 'Quarterly metric');
  for (const [label, k] of [['Revenue', 'revenue'], ['Net profit', 'pat'], ['EPS', 'eps'], ['Operating / financing profit', 'opProfit'], ['Operating / financing margin', 'opMargin'], ['Net margin', 'margin']]) {
    const op = e('option', label);
    op.value = k;
    pick.append(op);
  }
  controls.append(pick);
  detail.append(controls);
  const history = e('div');
  detail.append(history);
  function paint() {
    const k = pick.value, h = makeTable(['Quarter', 'Value', 'YoY', 'QoQ']);
    for (const row of r.rows.slice(0, 8)) {
      const yy = qCompare(row, r.rows.find(z => z.end === qShift(row.end, -12)), k);
      const qq = qCompare(row, r.rows.find(z => z.end === qShift(row.end, -3)), k);
      const tr = e('tr');
      tr.append(e('td', row.end.slice(0, 7) + (row.derived ? '*' : '')), e('td', val(row, k)), e('td', percent(yy, k), cls(yy)), e('td', percent(qq, k), cls(qq)));
      h.b.append(tr);
    }
    history.replaceChildren(h.w);
  }
  pick.onchange = paint;
  paint();
  card.append(detail);
  if (r.rows.some(y => y.derived)) card.append(e('p', r.automatic ? '* Period derived by the data provider. Verify before comparison.' : '* Derived from half-year less September quarter; no EPS inferred.', 'qMeta'));
  if (r.note) card.append(e('p', r.note, 'qCaution'));
  const src = e('p', undefined, 'qSource');
  src.append(document.createTextNode((r.mc ? 'Export date ' : 'Latest filing date ') + r.filed + ' · '));
  for (const [i, url] of [...new Set(r.rows.map(y => y.source))].entries()) {
    const lk = e('a', 'Source ' + (i + 1));
    lk.href = url; lk.target = '_blank'; lk.rel = 'noopener noreferrer';
    if (i) src.append(document.createTextNode(' · '));
    src.append(lk);
  }
  const sources = e('details', undefined, 'nativeSource');
  sources.append(e('summary', 'Source & filing references'), src);
  card.append(sources);
  parent.append(card);
  return true;
}

function mcCredit(parent, extra = '') {
  const n = e('p', undefined, 'mcCredit'), a = e('a', 'Third-party baseline source');
  a.href = mcURL; a.target = '_blank'; a.rel = 'noopener noreferrer';
  n.append(a, document.createTextNode(' · Export ' + mcDate + ' · Research / education. ' + extra + ' Verify original filings.'));
  parent.append(n);
}
function mcVal(v, d = 2, suffix = '') { return qNum(v) ? fmt(v, d) + suffix : '—'; }
function mcTable(headers, rows) {
  const w = e('div', undefined, 'mcScroll'), t = e('table', undefined, 'mcTable'), h = e('thead'), tr = e('tr'), b = e('tbody');
  for (const x of headers) tr.append(e('th', x));
  h.append(tr);
  for (const r of rows) {
    const line = e('tr');
    for (const x of r) line.append(e('td', String(x ?? '—')));
    b.append(line);
  }
  t.append(h, b);
  w.append(t);
  return w;
}
function mcPanel(parent, title) {
  const n = e('section', undefined, 'mcPanel');
  n.append(e('h3', title));
  parent.append(n);
  return n;
}
function mcSummary(parent, sym) {
  const a = mcFull.m[sym];
  if (!a) return;
  const n = mcPanel(parent, 'Key metrics');
  n.append(e('p', a[0] + ' · Snapshot ' + mcDate, 'qMeta'));
  const g = e('div', undefined, 'mcMetricGrid');
  for (const [label, i, d, s] of [['Market cap (₹ cr)', 1, 0, ''], ['P/E', 2, 1, 'x'], ['P/B', 3, 2, 'x'], ['ROCE', 6, 1, '%'], ['ROE', 5, 1, '%'], ['Debt/equity', 7, 2, 'x'], ['Dividend yield', 4, 2, '%'], ['Promoter', 8, 2, '%']]) {
    if (!qNum(a[i])) continue;
    const b = e('div');
    b.append(e('small', label), e('b', mcVal(a[i], d, s)));
    g.append(b);
  }
  n.append(g);
  mcCredit(n, 'Latest provider metrics; not live prices.');
}
function mcOwnership(parent, sym) {
  const a = mcFull.h[sym];
  if (!a?.length) return;
  const n = mcPanel(parent, 'Shareholding');
  const cur = a[0], prev = Array.isArray(cur) && qDate(cur[0]) ? a.find(r => Array.isArray(r) && r[0] === qShift(cur[0], -3)) : null;
  n.append(e('p', cur[0] + ' · ' + (prev ? 'vs ' + prev[0] : 'No exact preceding quarter'), 'qMeta'));
  const delta = (v, b) => (qNum(v) && qNum(b) ? (v - b > 0 ? '+' : '') + fmt(v - b, 2) + ' pp' : '—');
  n.append(mcTable(['Holder', 'Latest', 'QoQ Δ'], [['Promoters', 1], ['FII', 2], ['DII', 3], ['Public', 4], ['Government', 5], ['Others', 6]].filter(([, i]) => qNum(cur[i]) || qNum(prev?.[i])).map(([k, i]) => [k, mcVal(cur[i], 2, '%'), delta(cur[i], prev?.[i])])));
  const d = e('details', undefined, 'mcDetails');
  d.append(e('summary', 'Ownership history · ' + a.length + ' periods'), mcTable(['Period', 'Prom. %', 'FII %', 'DII %', 'Public %', 'Holders'], a.map(r => [r[0], ...r.slice(1, 5).map(v => mcVal(v)), mcVal(r[7], 0)])));
  n.append(d);
  mcCredit(n, 'Ownership changes are percentage points, not proof of buying or selling.');
}
function mcValuation(parent, sym) {
  const a = mcFull.p[sym];
  if (!a?.length) return;
  const n = mcPanel(parent, 'P/E history');
  n.append(e('p', 'Partial market export · Last reading ' + a[0][0], 'qMeta'));
  n.append(mcTable(['Latest P/E', 'Usual P/E', 'TTM EPS'], [[mcVal(a[0][1], 1, 'x'), mcVal(a[0][3], 1, 'x'), mcVal(a[0][2], 2)]]));
  const d = e('details', undefined, 'mcDetails');
  d.append(e('summary', 'Historical readings · ' + a.length));
  d.addEventListener('toggle', () => {
    if (d.open && d.children.length === 1) d.append(mcTable(['Date', 'P/E', 'TTM EPS'], a.map(r => [r[0], mcVal(r[1], 1), mcVal(r[2], 2)])));
  });
  n.append(d);
  mcCredit(n, 'The provider capped this export at 50,000 rows; series may end early.');
}
function mcStatements(parent, sym) {
  const a = mcFull.s[sym];
  if (!a) return;
  const n = mcPanel(parent, 'Reported statements');
  const d = e('details', undefined, 'mcDetails');
  d.append(e('summary', 'View available statement lines'));
  const pick = e('select'), view = e('div');
  for (const k of Object.keys(a)) { const o = e('option', k); o.value = k; pick.append(o); }
  const paint = () => {
    const v = a[pick.value] || {};
    const periods = [...new Set(Object.values(v).flatMap(x => Object.keys(x)))].sort((x, y) => (y === 'TTM' ? Infinity : Date.parse(y)) - (x === 'TTM' ? Infinity : Date.parse(x)));
    view.replaceChildren(mcTable(['Line item', ...periods], Object.entries(v).map(([k, r]) => [k, ...periods.map(p => mcVal(r[p]))])));
  };
  pick.onchange = paint;
  d.append(pick, view);
  d.addEventListener('toggle', () => { if (d.open && !view.children.length) paint(); });
  n.append(d);
  mcCredit(n, 'Truncated export. Some statements or periods may be missing; units follow reported line item.');
}

const activityRoot = 'https://raw.githubusercontent.com/PhdSatyam/Phddata/51a6909436220536e7aedf91bcf1d3624b80776c/data/c/';
const activityRootLink = 'https://github.com/PhdSatyam/Phddata/blob/51a6909436220536e7aedf91bcf1d3624b80776c/data/c/';
const activityCache = new Map();

function activityNormalize(d, sym) {
  if (d?.symbol !== sym || !d.years || typeof d.years !== 'object') return null;
  const years = Object.keys(d.years).filter(y => /^\d{4}-\d{4}$/.test(y) && Number(y.slice(5)) <= new Date().getFullYear()).sort().reverse();
  for (const year of years) {
    const items = [], seen = new Set();
    for (const table of (Array.isArray(d.years[year]?.A) ? d.years[year].A : [])) {
      if (!Array.isArray(table?.r) || table.r.length < 2) continue;
      const h = table.r[0];
      if (!Array.isArray(h)) continue;
      const desc = h.findIndex(x => typeof x === 'string' && /^(description of business activity|description of main business activity|description of product\s*\/\s*service|product\s*\/\s*service)$/i.test(x.trim()));
      const share = h.findIndex(x => typeof x === 'string' && /%\s*(of\s*)?(total\s*)?turnover/i.test(x));
      if (desc < 0 || share < 0) continue;
      for (const row of table.r.slice(1)) {
        if (!Array.isArray(row)) continue;
        const txt = String(row[desc] ?? '').trim(), raw = String(row[share] ?? '').trim().replace(/%$/, '');
        if (txt.length < 4 || txt.length > 900 || !/[a-z]{3}/i.test(txt) || /^(total|not applicable|none|nil|n\/a)$/i.test(txt) || seen.has(txt)) continue;
        if (!/^\d{1,3}(\.\d+)?$/.test(raw) || Number(raw) < 0 || Number(raw) > 100) continue;
        seen.add(txt);
        items.push({ description: txt, share: raw });
      }
    }
    if (items.length && items.reduce((sum, x) => sum + Number(x.share), 0) <= 101) return { year, items: items.slice(0, 8) };
  }
  return null;
}

function activityLoad(sym) {
  if (!sym || /^DEMO-/i.test(sym)) return Promise.resolve(null);
  if (activityCache.has(sym)) return activityCache.get(sym);
  const p = (async () => {
    try {
      const r = await fetch(activityRoot + encodeURIComponent(sym) + '.json', { signal: AbortSignal.timeout(9000), credentials: 'omit' });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const txt = await r.text();
      if (txt.length > 8e6) throw Error('File too large');
      return activityNormalize(JSON.parse(txt), sym);
    } catch { return null; }
  })();
  activityCache.set(sym, p);
  if (activityCache.size > 60) activityCache.delete(activityCache.keys().next().value);
  p.then(r => { if (!r && activityCache.get(sym) === p) activityCache.delete(sym); });
  return p;
}

function normalizeStories(d) {
  const out = new Map();
  if (d?.schema !== 'business-story-v1' || !qDate(d.asOf) || d.asOf > new Date().toISOString().slice(0, 10) || !d.records || typeof d.records !== 'object') return out;
  const safeText = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  for (const [sym, r] of Object.entries(d.records)) {
    if (!/^[A-Z0-9&_.-]{1,40}$/.test(sym) || !qDate(r?.date) || r.date > d.asOf || !Array.isArray(r.sources)) continue;
    const sources = r.sources.slice(0, 10).filter(x => typeof x?.url === 'string' && /^https:\/\//i.test(x.url) && typeof x.label === 'string').map(x => ({ label: safeText(x.label, 160), url: x.url.slice(0, 2000) }));
    if (!sources.length) continue;
    const recItem = { date: r.date, kind: safeText(r.kind, 80), description: safeText(r.description, 1200), story: safeText(r.story, 1200), sources };
    for (const k of ['highlights', 'guidance', 'catalysts', 'risks']) {
      recItem[k] = Array.isArray(r[k]) ? r[k].slice(0, 12).map(x => ({ title: safeText(x?.title, 120), detail: safeText(x?.detail, 1200) })).filter(x => x.title && x.detail) : [];
    }
    if (recItem.story || recItem.description || recItem.highlights.length) out.set(sym, recItem);
  }
  return out;
}
function ingestStories(d) {
  for (const [sym, r] of normalizeStories(d)) {
    const old = storyRecords.get(sym);
    if (!old || r.date > old.date) storyRecords.set(sym, r);
  }
}
ingestStories(storySeed);

const mcapLabel = t => t.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
function mcapRows(sym) { return Object.prototype.hasOwnProperty.call(mcapitalData, sym) ? mcapitalData[sym] : []; }
function renderMcapital(root, sym) {
  const rows = mcapRows(sym);
  if (!rows.length) return false;
  const news = e('section', undefined, 'storyBlock');
  news.append(e('h3', 'Earlier developments · Baseline snapshot'));
  function item(x) {
    const n = e('div', undefined, 'storyItem');
    n.append(e('p', x[0] + ' · ' + x[1].map(mcapLabel).join(' / '), 'storyMeta'), e('p', x[2]));
    try {
      const u = new URL(x[3]);
      if (u.protocol === 'https:' && ['www.bseindia.com', 'nsearchives.nseindia.in', 'nsearchives.nseindia.com', 'www.nseindia.com', 'archives.nseindia.com', 'bseindia.com', 'nseindia.com'].includes(u.hostname)) {
        const a = e('a', 'Original filing ↗');
        a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = x[4];
        n.append(a);
      }
    } catch {}
    return n;
  }
  const other = rows.filter(x => !x[1].includes('earnings_call'));
  if (other.length) {
    const picker = e('select');
    picker.setAttribute('aria-label', 'Filter corporate announcements');
    const all = e('option', 'All event types');
    all.value = '';
    picker.append(all);
    for (const t of [...new Set(other.flatMap(x => x[1]))].sort()) {
      const o = e('option', mcapLabel(t)); o.value = t; picker.append(o);
    }
    news.append(picker);
    const list = e('div');
    news.append(list);
    let count = 6;
    function paint() {
      list.replaceChildren();
      const hits = other.filter(x => !picker.value || x[1].includes(picker.value));
      for (const x of hits.slice(0, count)) list.append(item(x));
      if (hits.length > count) {
        const more = e('button', 'Show more (' + (hits.length - count) + ')');
        more.type = 'button'; more.onclick = () => { count += 12; paint(); };
        list.append(more);
      }
    }
    picker.onchange = () => { count = 6; paint(); };
    paint();
  } else {
    news.append(e('p', 'No additional announcements in this export.', 'storyMeta'));
  }
  root.append(news);
  root.append(e('p', 'Baseline snapshot · 6 Oct–13 Dec 2026 · Check original filings. Research and education only.', 'storyMeta'));
  return true;
}

window.quarterlyEngine = { normalize: qNormalize, stats: qStats, shift: qShift, compare: qCompare, records: qRecords };
window.businessStoryEngine = { normalize: normalizeStories, records: storyRecords, activityNormalize, mcapRows };

/* ---------- Live NSE Fundamentals & Lazy Baseline Hydration ---------- */
let baselinePromise = null, liveFundamentalsPromise = null, liveEventsPromise = null, liveEventsPayload = null;
let eventsReady = false, eventsBaselineLoaded = false, legacyMetricsReady = false, liveFundamentalsLoaded = false;

async function getLiveFundamentals() {
  if (!liveFundamentalsPromise) {
    liveFundamentalsPromise = (async () => {
      try {
        const r = await fetch('./data/live-fundamentals.json', { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) });
        if (!r.ok) { liveFundamentalsPromise = null; return null; }
        return await r.json();
      } catch { liveFundamentalsPromise = null; return null; }
    })();
  }
  return liveFundamentalsPromise;
}

async function getLiveEvents() {
  if (eventsReady) return liveEventsPayload;
  if (!liveEventsPromise) {
    liveEventsPromise = (async () => {
      const [br, lr] = await Promise.all([
        eventsBaselineLoaded ? Promise.resolve(null) : fetch('./data/company-events-baseline.json', { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) }).catch(() => null),
        fetch('./data/live-events.json', { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) }).catch(() => null),
      ]);
      const base = { ...mcapitalData };
      if (br?.ok) {
        try {
          const parsed = await br.json();
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            Object.assign(base, parsed);
            eventsBaselineLoaded = true;
          }
        } catch {}
      }
      if (!lr?.ok) {
        mcapitalData = base;
        if (!eventsBaselineLoaded) throw Error('NSE event feed HTTP ' + (lr?.status || 'offline'));
        eventsReady = true;
        liveEventsPayload = liveEventsPayload || { schema: 'baseline', events: [] };
        return liveEventsPayload;
      }
      const payload = await lr.json(), map = {};
      for (const x of payload.events || []) {
        if (x?.symbol) (map[x.symbol] ??= []).push([x.date, x.tags || [], x.summary || x.title || '', x.url || '', x.source || x.title || '']);
      }
      mcapitalData = Object.keys(map).length ? { ...base, ...map } : base;
      eventsReady = true;
      liveEventsPayload = payload;
      return payload;
    })().finally(() => { liveEventsPromise = null; });
  }
  return liveEventsPromise;
}

async function loadLegacyMetrics() {
  if (legacyMetricsReady && liveFundamentalsLoaded) return mcFull;
  if (!baselinePromise) {
    baselinePromise = (async () => {
      const [br, d] = await Promise.all([
        fetch('./data/company-metrics-baseline.json', { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) }).catch(() => null),
        getLiveFundamentals(),
      ]);
      const parsedBaseline = br?.ok ? await br.json().catch(() => ({})) : {};
      const baseline = parsedBaseline && typeof parsedBaseline === 'object' && !Array.isArray(parsedBaseline) ? parsedBaseline : {};
      const baseMc = {
        q: baseline.q || {}, h: baseline.h || {}, m: baseline.m || {},
        p: baseline.p || {}, s: baseline.s || {}, i: Array.isArray(baseline.i) ? baseline.i : [],
      };
      for (const [sym, raw] of Object.entries(baseMc.q)) {
        const rows = raw.filter(a => a.slice(1).some(qNum)).map(a => ({ end: a[0], revenue: a[1], pat: a[2], eps: a[3], opProfit: a[4], opMargin: a[5], source: mcURL }));
        if (rows.length) {
          const rec = { mc: true, basis: 'Reporting basis not supplied', filed: baseline.asOf || mcDate, note: 'Standardised baseline results; banks and NBFCs may report financing profit and margin. Verify filing and EPS comparability.', rows };
          baselineQuarters.set(sym, rec);
          if (!qRecords.has(sym)) qRecords.set(sym, rec);
        }
      }
      const h = d?.h && typeof d.h === 'object' && !Array.isArray(d.h) ? d.h : {};
      const meta = d?.meta && typeof d.meta === 'object' && !Array.isArray(d.meta) ? d.meta : {};
      const q = d?.q && typeof d.q === 'object' && !Array.isArray(d.q) ? d.q : {};
      const m = { ...(baseMc.m || {}) }, qOut = {};
      const symbols = new Set([...Object.keys(meta), ...Object.keys(h), ...Object.keys(q)]);
      for (const sym of symbols) {
        const v = meta[sym] || {};
        const rows = (Array.isArray(q[sym]) ? q[sym] : [])
          .filter(x => Array.isArray(x) && x.length >= 6 && x[0])
          .slice()
          .sort((a, b) => String(b[0]).localeCompare(String(a[0])));
        if (rows.length) {
          qOut[sym] = rows;
          qRecords.set(sym, {
            mc: false, basis: v.basis || 'As filed', filed: v.filed || '',
            note: 'Automatically refreshed NSE XBRL filing. ' + (v.url || ''),
            rows: rows.map(x => ({ end: x[0], revenue: x[1], pat: x[2], eps: x[3], opProfit: x[4], opMargin: x[5], source: v.url || '' })),
          });
        }
        const price = window.BC?.snapshot?.()?.metricsMap?.get?.(sym)?.close;
        const shares = Number(v.shares), eps = Number(v.ttm_eps);
        const marketCap = Number.isFinite(price) && price > 0 && Number.isFinite(shares) && shares > 0 ? (price * shares) / 1e7 : null;
        const pe = Number.isFinite(price) && price > 0 && Number.isFinite(eps) && eps > 0 ? price / eps : null;
        const holding = (Array.isArray(h[sym]) ? h[sym] : []).filter(Array.isArray).slice().sort((a, b) => String(b[0]).localeCompare(String(a[0])))[0];
        const row = Array.isArray(m[sym]) ? [...m[sym]] : [v.name || sym, null, null, null, null, null, null, null, null, null];
        if (v.name) row[0] = v.name;
        if (Number.isFinite(marketCap)) row[1] = marketCap;
        if (Number.isFinite(pe)) row[2] = pe;
        if (holding && row[8] == null) row[8] = holding[1] ?? null;
        m[sym] = row;
      }
      const qMerged = { ...(baseMc.q || {}) };
      for (const [sym, liveRows] of Object.entries(qOut)) {
        const byPeriod = new Map((Array.isArray(qMerged[sym]) ? qMerged[sym] : []).filter(r => Array.isArray(r) && r[0]).map(r => [String(r[0]), r]));
        for (const row of liveRows) if (Array.isArray(row) && row[0]) byPeriod.set(String(row[0]), row);
        qMerged[sym] = [...byPeriod.values()].sort((a, b) => String(b[0]).localeCompare(String(a[0]))).slice(0, 20);
      }
      mcFull = { q: qMerged, h: { ...(baseMc.h || {}), ...h }, m, p: baseMc.p || {}, s: baseMc.s || {}, i: baseMc.i || [] };
      mcDate = baseline.asOf || '';
      const fundamentalsDate = d?.holdings_qe || d?.latest_filed || d?.results_qe || '';
      window.__bcMc = { mc: mcFull, date: mcDate, fundamentalsDate, baselineSource: baseline.source || 'Third-party fallback' };
      window.__bcFundamentalsDate = fundamentalsDate;
      const companies = Object.keys(mcFull.m).length;
      if (!companies && !Object.keys(qMerged).length && !Object.keys(h).length) throw Error('No validated company metrics are available');
      legacyMetricsReady = true;
      liveFundamentalsLoaded = !!d;
      window.__t1FundamentalsStatus = { ok: true, baselineOnly: !d, source: d?.source || baseline.source || 'Third-party baseline', asOf: mcDate, companies, holdings: Object.keys(h).length };
      document.dispatchEvent(new CustomEvent('t1:fundamentals-updated', { detail: window.__t1FundamentalsStatus }));
      if (mode === 'actual' && typeof scan === 'function') scan();
      return mcFull;
    })().finally(() => { baselinePromise = null; });
  }
  return baselinePromise;
}

window.__t1GetLiveFundamentals = getLiveFundamentals;
window.__t1GetLiveEvents = getLiveEvents;
window.__t1LoadCompanyMetricsBaseline = loadLegacyMetrics;

/* ---------- Right-Side Research Panel & Filters ---------- */
var tab = 'finance';
var lastKey = '';
var researchTimer = null;

function initFundamentalsPanel() {
  const mount = $('financeMount');
  if (!mount || $('providerV07')) return;
  const financeHost = e('div');
  financeHost.id = 'providerV07';
  const links = e('div', undefined, 'researchLinks');
  mount.append(financeHost, links);

  const tabButtons = [...document.querySelectorAll('[data-research]')];
  const paneIds = { finance: 'researchFinance', story: 'researchStory', plan: 'researchPlan' };
  function setResearchTab(next) {
    tab = next;
    for (const b of tabButtons) b.setAttribute('aria-selected', String(b.dataset.research === tab));
    for (const [k, id] of Object.entries(paneIds)) {
      if ($(id)) $(id).hidden = k !== tab;
    }
    refreshProvider();
  }
  for (const b of tabButtons) b.addEventListener('click', () => setResearchTab(b.dataset.research));

  // Fundamental sidebar filters (lazy-loads baseline only when opened/changed)
  const qCov = $('qCoverage');
  if (qCov && !$('mcFilterBox')) {
    const mcFilterBox = e('details', undefined, 'mcDetails');
    mcFilterBox.id = 'mcFilterBox';
    mcFilterBox.append(e('summary', 'Fundamental filters'));
    const mcControls = e('div', undefined, 'mcControls');
    mcInputs = {};
    for (const [k, label] of [['sales', 'Min sales YoY %'], ['eps', 'Min EPS YoY %'], ['roce', 'Min ROCE %'], ['pe', 'Max P/E'], ['cap', 'Max cap ₹ cr'], ['de', 'Max debt/equity']]) {
      const l = e('label', label), input = e('input');
      input.type = 'number'; input.step = 'any'; input.placeholder = 'Any';
      l.append(input); mcControls.append(l);
      mcInputs[k] = input;
      input.addEventListener('change', () => { limit = 100; filter(); });
    }
    const inst = e('label', 'Institutional change');
    instPick = e('select');
    instPick.id = 'mcInstPick';
    for (const [k, v] of [['', 'Any'], ['both', 'FII & DII up'], ['either', 'FII or DII up']]) {
      const o = e('option', v); o.value = k; instPick.append(o);
    }
    inst.append(instPick);
    mcControls.append(inst);
    instPick.onchange = () => { limit = 100; filter(); };
    const clear = e('button', 'Clear fundamentals');
    clear.type = 'button';
    clear.onclick = () => { for (const v of Object.values(mcInputs)) v.value = ''; instPick.value = ''; filter(); };
    mcControls.append(clear);
    mcFilterBox.append(mcControls, e('p', 'Filing data where covered. ROCE, debt and fallback values use the third-party baseline export.', 'reportSource'));
    qCov.before(mcFilterBox);

    mcFilterBox.addEventListener('toggle', () => {
      if (mcFilterBox.open) {
        loadLegacyMetrics().catch(error => {
          if ($('qCoverage')) $('qCoverage').textContent = 'Company fundamentals unavailable: ' + (error.message || 'source error');
        });
      }
    });

    const mcPass = sym => {
      const rpt = window.__t1FilingReports;
      const lastPrice = rpt?.price?.(sym);
      const holding = rpt?.owners?.get?.(sym);
      const a = mcFull.m[sym], q = qStats(qRecords.get(sym)), h = mcFull.h[sym], cur = h?.[0], prev = Array.isArray(cur) && qDate(cur[0]) ? h.find(x => Array.isArray(x) && x[0] === qShift(cur[0], -3)) : null;
      const vals = {
        sales: q && !q.stale ? q.sales : null,
        eps: q && !q.stale ? q.eps : null,
        roce: a?.[6],
        pe: lastPrice?.date ? lastPrice.pe : (a?.[2] > 0 ? a[2] : null),
        cap: lastPrice?.date ? lastPrice.cap : a?.[1],
        de: a?.[7],
      };
      for (const [k, el] of Object.entries(mcInputs)) {
        if (el.value === '') continue;
        const n = Number(el.value), v = vals[k];
        if (!qNum(v) || !qNum(n) || (['pe', 'cap', 'de'].includes(k) ? v > n : v < n)) return false;
      }
      if (instPick.value) {
        const f = holding ? holding.values.fii?.[1] > 0 : (qNum(cur?.[2]) && qNum(prev?.[2]) && cur[2] > prev[2]);
        const d = holding ? holding.values.dii?.[1] > 0 : (qNum(cur?.[3]) && qNum(prev?.[3]) && cur[3] > prev[3]);
        if (!(instPick.value === 'both' ? f && d : f || d)) return false;
      }
      return true;
    };

    window.T1Hooks?.onFilter?.add(() => {
      const kind = $('fundamentalFilter')?.value || 'all';
      if (kind !== 'all') filtered = filtered.filter(x => qMatches(x.symbol, kind));
      const activeMc = Object.values(mcInputs).some(x => x.value !== '') || instPick.value;
      if (activeMc) filtered = mode === 'actual' ? filtered.filter(x => mcPass(x.symbol)) : [];
      const coverage = mode === 'actual' ? metrics.filter(x => qRecords.has(x.symbol)).length : 0;
      const rptCov = window.__t1FilingReports?.coverage?.() || 0;
      if ($('qCoverage')) {
        $('qCoverage').textContent = 'Quarterly coverage: ' + coverage + ' / ' + metrics.length + ' symbols' +
          (mode === 'actual' ? ' · Ownership ' + metrics.filter(x => Object.hasOwn(mcFull.h, x.symbol)).length + ' · Key metrics ' + (metrics.filter(x => Object.hasOwn(mcFull.m, x.symbol)).length + rptCov) : '');
      }
    });

    $('fundamentalFilter')?.addEventListener('change', () => {
      if ($('fundamentalFilter').value !== 'all') {
        loadLegacyMetrics().catch(error => {
          if ($('qCoverage')) $('qCoverage').textContent = 'Quarterly fundamentals unavailable: ' + (error.message || 'source error');
        });
      }
      limit = 100;
      filter();
      if (filtered.length && !filtered.some(x => x.symbol === selected)) select(filtered[0].symbol);
    });
    $('clearPreset')?.addEventListener('click', () => {
      if ($('fundamentalFilter')) $('fundamentalFilter').value = 'all';
      for (const v of Object.values(mcInputs)) v.value = '';
      instPick.value = '';
      filter();
    });
  }
}

let storyEpoch = 0;
function renderBusinessStory(sym) {
  const epoch = ++storyEpoch, root = $('storyMount');
  if (!root) return;
  root.replaceChildren();
  if (mode !== 'actual' || !/^[A-Z0-9&_.-]{1,40}$/.test(sym || '')) {
    root.append(e('p', 'Select a real stock to view research.', 'muted'));
    return;
  }
  if (!eventsReady) {
    getLiveEvents().then(() => {
      if (tab === 'story' && selected === sym) renderBusinessStory(sym);
    }).catch(() => {});
  }
  const r = storyRecords.get(sym);
  const block = (title, txt) => { const n = e('section', undefined, 'storyBlock'); n.append(e('h3', title)); if (txt) n.append(e('p', txt)); root.append(n); return n; };
  const addSource = (parent, label, url) => { if (!/^https:\/\//i.test(url || '')) return; const a = e('a', label); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a); };

  if (typeof window.businessReadout === 'function' && window.callReview && window.researchBar) {
    const brief = e('div'), auto = e('div'), calls = e('div');
    root.append(brief, calls, auto);
    window.businessReadout(brief, sym);
    window.callReview.view(calls, sym);
    window.autoResearch?.panel?.(auto, sym, 'story');
    root.append(window.researchBar(sym + ' business', sym, true));
  }

  const overview = block('What it does');
  if (r?.description) {
    overview.append(e('p', r.description));
  } else {
    overview.append(e('p', 'Loading company profile…', 'storyMeta'));
    activityLoad(sym).then(record => {
      if (epoch !== storyEpoch || selected !== sym || mode !== 'actual' || tab !== 'story' || !overview.isConnected) return;
      overview.replaceChildren(e('h3', 'What it does'));
      if (record) {
        overview.append(e('p', record.year + ' · Reported activities', 'storyMeta'));
        for (const item of record.items) overview.append(e('p', item.description + (item.share ? ' · ' + item.share + '% of turnover' : '')));
        const credit = e('p', undefined, 'annualCredit');
        addSource(credit, 'BRSR dataset', activityRootLink + encodeURIComponent(sym) + '.json');
        credit.append(document.createTextNode(' · '));
        addSource(credit, 'CC BY 4.0', annualLicense);
        credit.append(document.createTextNode(' · Automatically extracted; verify original.'));
        overview.append(credit);
      } else if (typeof window.profileReport === 'function') {
        window.profileReport(overview, sym);
      } else {
        overview.append(e('p', 'Business profile unavailable.', 'storyMeta'));
      }
    });
  }
  const archive = typeof window.archiveBlock === 'function' ? window.archiveBlock('Earlier developments') : root;
  const hasMcapital = renderMcapital(archive, sym);
  if (hasMcapital && archive !== root) root.append(archive);
  if (!hasMcapital && !r) root.append(e('p', 'No matching NSE filing was found in the automatically refreshed dataset.', 'storyMeta'));
}

function refreshProvider() {
  const sym = selected;
  const active = mode === 'actual' && /^[A-Z0-9&_.-]{1,40}$/.test(sym || '');
  if ($('quarterSection')) $('quarterSection').hidden = !(rec().earnings || []).length;
  if ($('rightSub')) $('rightSub').hidden = mode === 'actual' && $('rightSub').textContent === 'Industry not classified';
  const k = (active ? sym : 'demo') + '|' + tab + '|' + (document.documentElement.dataset.theme || 'dark');
  if (k === lastKey) return;
  lastKey = k;
  clearTimeout(researchTimer);
  if ($('researchBody')) $('researchBody').scrollTop = 0;
  const host = $('providerV07');
  if (host) host.replaceChildren();
  if ($('storyMount')) $('storyMount').replaceChildren();
  if (tab === 'story') { renderBusinessStory(sym); return; }
  if (tab !== 'finance' || !host) return;
  if (!active) { host.append(e('p', 'Select a real NSE stock to view company data.', 'muted')); return; }
  host.append(e('p', 'Loading ' + sym + '…', 'muted'));
  researchTimer = setTimeout(async () => {
    if (mode !== 'actual' || selected !== sym || lastKey !== k) return;
    await loadLegacyMetrics().catch(() => {});
    if (mode !== 'actual' || selected !== sym || lastKey !== k) return;
    host.replaceChildren();
    if ($('researchBody')) $('researchBody').scrollTop = 0;
    if (typeof window.companyReports === 'function') {
      window.companyReports(host, sym);
    } else {
      const native = e('div');
      host.append(native);
      mcSummary(native, sym);
      qRender(native, sym);
      mcOwnership(native, sym);
      mcValuation(native, sym);
      mcStatements(native, sym);
    }
  }, 160);
}

// Stubs for research_hub/company_encyclopedia screenercli compatibility
function adaptCli(raw, expectedSymbol, today) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Expected screenercli all-command JSON');
  const symbol = String(raw.symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9&_.-]{1,40}$/.test(symbol) || ['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE'].includes(symbol) || symbol !== expectedSymbol) {
    throw Error('Export symbol does not match selected NSE stock');
  }
  const basis = raw.view === 'consolidated' ? 'Consolidated' : raw.view === 'standalone' ? 'Standalone' : null;
  if (!basis) throw Error('Actual consolidated/standalone reporting basis required');
  if (!raw.source_url || !/^https:\/\//i.test(raw.source_url)) throw Error('Source URL required');
  const url = new URL(raw.source_url);
  if (!['www.screener.in', 'screener.in'].includes(url.hostname) || url.username || url.password) {
    throw Error('Expected the documented Screener source URL');
  }
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== 'company' || parts[1]?.toUpperCase() !== symbol || (basis === 'Consolidated' ? (parts.length !== 3 || parts[2] !== 'consolidated') : parts.length !== 2)) {
    throw Error('Source URL does not confirm the selected symbol and reporting basis');
  }
  const asOf = String(raw.scraped_at || '').slice(0, 10);
  if (!qDate(asOf) || asOf > today) throw Error('Valid nonfuture export timestamp required');
  return { symbol, record: { name: symbol, industry: '', description: '', thesis: '', risks: '', asOf, profileSource: url.href, quarters: [], triggers: [], promises: [], origin: 'Authorised screenercli export' } };
}
function mergeRecord(old, fresh) { return old || fresh; }
window.breakoutsV07 = { adaptCli, mergeRecord };

document.addEventListener('breakouts-theme-change', () => { lastKey = ''; refreshProvider(); });
window.T1Hooks?.onStock?.add(() => refreshProvider());

let lastProviderCheck = Date.now();
function refreshResearch() {
  if (mode !== 'actual' || document.hidden || Date.now() - lastProviderCheck < 3600000) return;
  lastProviderCheck = Date.now();
  annualCache.clear();
  activityCache.clear();
  lastKey = '';
  refreshProvider();
}
setInterval(refreshResearch, 300000);
document.addEventListener('visibilitychange', refreshResearch);

initFundamentalsPanel();
refreshProvider();
