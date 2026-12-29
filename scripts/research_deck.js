/* Synced Research Deck — chart-side 4-card fundamental research workspace for T1.
 * Adapts the linked About / Results at a Glance / Shareholding / Latest Call workflow
 * to T1's calm dark/light design tokens, strict provenance, and lazy-loaded feeds.
 * No fabricated metrics, no zero-coerced nulls, no startup network bloat.
 */
(function () {
  'use strict';

  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const V2_SECTIONS = [
    ['growth_drivers', 'Growth drivers'],
    ['guidance', 'Guidance'],
    ['margins', 'Margins'],
    ['capex', 'Capex / capacity'],
    ['changes_from_last_quarter', 'Changes vs last Q'],
    ['promises_vs_delivery', 'Delivery check'],
    ['risks', 'Risks'],
    ['qa', 'Analyst Q&A'],
  ];
  const V1_SECTIONS = [
    ['positives', 'Highlights'],
    ['guidance', 'Guidance'],
    ['execution', 'Execution'],
    ['risks', 'Risks'],
  ];

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const num = v => {
    if (v === null || v === undefined || typeof v === 'boolean') return NaN;
    const s = typeof v === 'string' ? v.trim() : v;
    if (s === '') return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  const fmt = (v, d = 1) => Number.isFinite(v)
    ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
    : '—';
  const fmtCr = v => {
    if (!Number.isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1000) return '₹' + Math.round(v).toLocaleString('en-IN') + ' Cr';
    return '₹' + fmt(v, abs >= 100 ? 0 : 1) + ' Cr';
  };
  const fmtEps = v => (Number.isFinite(v) ? '₹' + fmt(v, Math.abs(v) >= 100 ? 1 : 2) : '—');
  const fmtSigned = (v, d = 1, suf = '') => (Number.isFinite(v) ? (v > 0 ? '+' : '') + fmt(v, d) + suf : '—');

  function safeHttpsUrl(u) {
    if (typeof u !== 'string') return '';
    try {
      const parsed = new URL(u.trim());
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
    } catch {
      return '';
    }
  }
  function safeBsePdfUrl(u) {
    return typeof u === 'string' && /^https:\/\/(?:www\.)?(?:bseindia|nseindia|nsearchives\.nseindia)\.(?:com|in)\/[^\s"'<>]+$/i.test(u.trim())
      ? u.trim()
      : '';
  }
  function safeSummaryUrl(u) {
    return typeof u === 'string' && /^https:\/\/github\.com\/prasoonvj-del\/concalls\/blob\/[0-9a-f]{40}\/summaries\/[^#?\s]+$/.test(u.trim())
      ? u.trim()
      : '';
  }
  function safeSummaryRawUrl(u) {
    return typeof u === 'string' && /^https:\/\/raw\.githubusercontent\.com\/prasoonvj-del\/concalls\/[0-9a-f]{40}\/summaries\/[^#?\s]+$/.test(u.trim())
      ? u.trim()
      : '';
  }
  function summaryLinksFor(call, rev) {
    const pinnedUrl = safeSummaryUrl(call?.note_url);
    const pinnedRaw = safeSummaryRawUrl(call?.note_raw_url);
    if (pinnedUrl || pinnedRaw) return { url: pinnedUrl, raw: pinnedRaw };
    const notePath = typeof call?.note === 'string' &&
      /^summaries\/[^/\\\x00-\x1f]{1,120}\/[^/\\\x00-\x1f]{1,210}\.md$/.test(call.note) &&
      !call.note.includes('..')
      ? call.note
      : '';
    const okRev = typeof rev === 'string' && /^[a-f0-9]{40}$/.test(rev);
    if (!notePath || !okRev) return { url: '', raw: '' };
    const encoded = notePath.split('/').map(encodeURIComponent).join('/');
    return {
      url: 'https://github.com/prasoonvj-del/concalls/blob/' + rev + '/' + encoded,
      raw: 'https://raw.githubusercontent.com/prasoonvj-del/concalls/' + rev + '/' + encoded,
    };
  }

  function periodKey(raw) {
    const s = String(raw ?? '').replace(/[\uFEFF\u200B-\u200D\u2060]/g, '').trim();
    const iso = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
    if (iso) {
      const m = iso[2].padStart(2, '0');
      const d = iso[3] ? iso[3].padStart(2, '0') : '';
      return d ? `${iso[1]}-${m}-${d}` : `${iso[1]}-${m}`;
    }
    const mon = s.match(/^([A-Za-z]{3,9})\s*[-' ]?\s*(\d{2,4})$/);
    if (mon) {
      const idx = MONTHS_SHORT.findIndex(x => mon[1].toLowerCase().startsWith(x.toLowerCase()));
      if (idx >= 0) {
        const yr = mon[2].length === 2 ? '20' + mon[2] : mon[2];
        return `${yr}-${String(idx + 1).padStart(2, '0')}`;
      }
    }
    return s;
  }

  function formatPeriodShort(raw) {
    const pk = periodKey(raw);
    const m = pk.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
    if (!m) return String(raw ?? '—');
    const mi = Number(m[2]) - 1;
    if (mi < 0 || mi > 11) return pk;
    return `${MONTHS_SHORT[mi]} ${m[1].slice(2)}`;
  }

  function formatPeriodLong(raw) {
    const pk = periodKey(raw);
    const m = pk.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
    if (!m) return String(raw ?? '—');
    const mi = Number(m[2]) - 1;
    if (mi < 0 || mi > 11) return pk;
    return `${MONTHS_SHORT[mi]} ${m[1]}`;
  }

  function comparePeriod(a, b) {
    return periodKey(a).localeCompare(periodKey(b), undefined, { numeric: true });
  }

  function yoyPct(cur, prev) {
    return Number.isFinite(cur) && Number.isFinite(prev) && prev > 0
      ? ((cur / prev - 1) * 100)
      : NaN;
  }

  function findPriorYearRow(rows, period) {
    const pk = periodKey(period);
    if (!/^\d{4}-\d{2}/.test(pk)) return null;
    const target = `${Number(pk.slice(0, 4)) - 1}${pk.slice(4, 7)}`;
    return rows.find(r => periodKey(r.e).slice(0, 7) === target) || null;
  }

  function normalizeQuarterlyRow(r) {
    if (!r) return null;
    if (Array.isArray(r)) {
      if (r[0] == null || String(r[0]).trim() === '') return null;
      return {
        e: periodKey(r[0]),
        rawPeriod: String(r[0]).trim(),
        rev: Number.isFinite(num(r[1])) ? num(r[1]) : null,
        pat: Number.isFinite(num(r[2])) ? num(r[2]) : null,
        eps: Number.isFinite(num(r[3])) ? num(r[3]) : null,
        op: Number.isFinite(num(r[4])) ? num(r[4]) : null,
        opm: Number.isFinite(num(r[5])) ? num(r[5]) : null,
      };
    }
    if (typeof r === 'object' && r.e) {
      return {
        e: periodKey(r.e),
        rawPeriod: String(r.e).trim(),
        rev: Number.isFinite(num(r.rev)) ? num(r.rev) : null,
        pat: Number.isFinite(num(r.pat)) ? num(r.pat) : null,
        eps: Number.isFinite(num(r.eps)) ? num(r.eps) : null,
        op: Number.isFinite(num(r.op)) ? num(r.op) : null,
        opm: Number.isFinite(num(r.opm)) ? num(r.opm) : null,
      };
    }
    return null;
  }

  function dedupeQuarters(stmt, liveRows, mcRows) {
    const byYm = new Map();
    const score = x => ['rev', 'op', 'pat', 'eps', 'opm'].filter(k => Number.isFinite(x[k])).length;
    const add = (row, priority) => {
      const n = normalizeQuarterlyRow(row);
      if (!n || !n.e) return;
      const key = n.e.slice(0, 7);
      const cur = byYm.get(key);
      if (!cur || priority > cur.priority || (priority === cur.priority && score(n) >= score(cur.row))) {
        byYm.set(key, { row: n, priority });
      }
    };
    if (Array.isArray(mcRows)) mcRows.forEach(r => add(r, 1));
    if (Array.isArray(stmt?.quarterly_history)) stmt.quarterly_history.forEach(r => add(r, 2));
    if (Array.isArray(liveRows)) liveRows.forEach(r => add(r, 2));
    if (stmt?.period_end && stmt?.quarter) add({ ...stmt.quarter, e: stmt.period_end }, 3);
    return [...byYm.values()]
      .map(v => v.row)
      .sort((a, b) => comparePeriod(a.e, b.e));
  }

  function computeQuarterlyMetrics(qRows, maxBars = 12) {
    const ordered = Array.isArray(qRows)
      ? qRows.filter(r => r && r.e).slice().sort((a, b) => comparePeriod(a.e, b.e))
      : [];
    const windowRows = ordered.slice(-Math.max(1, maxBars));
    const defs = [
      { key: 'rev', label: 'Revenue', unit: 'cr' },
      { key: 'op', label: 'Operating profit', unit: 'cr' },
      { key: 'pat', label: 'Net profit', unit: 'cr' },
      { key: 'eps', label: 'EPS', unit: 'eps' },
    ];
    return defs.map(def => {
      const points = windowRows.map(r => ({
        period: r.e,
        short: formatPeriodShort(r.e),
        value: Number.isFinite(r[def.key]) ? r[def.key] : null,
      }));
      const latestRow = [...ordered].reverse().find(r => Number.isFinite(r[def.key])) || null;
      const priorRow = latestRow ? findPriorYearRow(ordered, latestRow.e) : null;
      const latestVal = latestRow ? latestRow[def.key] : NaN;
      const priorVal = priorRow && Number.isFinite(priorRow[def.key]) ? priorRow[def.key] : NaN;
      return {
        key: def.key,
        label: def.label,
        unit: def.unit,
        period: latestRow ? latestRow.e : '',
        periodLabel: latestRow ? formatPeriodLong(latestRow.e) : '',
        latest: latestVal,
        yoy: yoyPct(latestVal, priorVal),
        points,
        hasAny: points.some(p => Number.isFinite(p.value)),
      };
    });
  }

  function normalizeHoldingRow(raw) {
    if (!Array.isArray(raw)) return null;
    let r = raw;
    if (typeof r[0] === 'string' && r[0].includes(',')) {
      const parts = r[0].split(',');
      r = parts.length >= 5 ? parts : [...parts, ...r.slice(1)];
    }
    if (!r.length || r[0] == null || String(r[0]).trim() === '') return null;
    const pk = periodKey(r[0]);
    if (!pk) return null;
    const pctOrNull = v => {
      const n = num(v);
      return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
    };
    return [
      pk,
      pctOrNull(r[1]), // promoter
      pctOrNull(r[2]), // fii
      pctOrNull(r[3]), // dii
      pctOrNull(r[4]), // public / non-institutional
      r[5] ?? null,
      r[6] ?? null,
      (r.length >= 11 && typeof r[10] === 'string' && /^https:\/\/www\.bseindia\.com\/xml-data\/corpfiling\/AttachHis\/SHP_/i.test(r[10])) ? pctOrNull(r[7]) : null, // pledge (validated BSE SHP archive only; never read legacy shareholder_count)
      typeof r[8] === 'string' ? r[8].trim() : '',
      pctOrNull(r[9]), // mutual funds
      typeof r[10] === 'string' ? r[10].trim() : '',
    ];
  }

  function dedupeHoldings(rawRows) {
    const byYm = new Map();
    const score = x => [x[1], x[2], x[3], x[4], x[7], x[8], x[9], x[10]].filter(v => v !== null && v !== '').length;
    for (const raw of (Array.isArray(rawRows) ? rawRows : [])) {
      const row = normalizeHoldingRow(raw);
      if (!row) continue;
      const key = row[0].slice(0, 7);
      const cur = byYm.get(key);
      if (!cur || score(row) > score(cur)) byYm.set(key, row);
    }
    return [...byYm.values()].sort((a, b) => comparePeriod(b[0], a[0]));
  }

  function isAdjQuarter(a, b) {
    const ta = Date.parse(String(a || '') + 'T00:00:00Z'), tb = Date.parse(String(b || '') + 'T00:00:00Z');
    if (!Number.isFinite(ta) || !Number.isFinite(tb)) return false;
    const d = Math.abs(ta - tb) / 86400000;
    return d >= 60 && d <= 130;
  }
  function computeStreak(hRows, idx, dir) {
    // hRows is sorted newest-first. Consecutive quarters moving strictly in dir (+1 up, -1 down).
    let steps = 0;
    let endIdx = 0;
    for (let i = 0; i < hRows.length - 1; i++) {
      if (!isAdjQuarter(hRows[i]?.[0], hRows[i + 1]?.[0])) break;
      const cur = hRows[i]?.[idx];
      const prev = hRows[i + 1]?.[idx];
      if (!Number.isFinite(cur) || !Number.isFinite(prev)) break;
      const diff = cur - prev;
      if (dir > 0 ? diff > 0.049 : diff < -0.049) {
        steps++;
        endIdx = i + 1;
      } else {
        break;
      }
    }
    if (steps === 0) return null;
    return {
      steps,
      from: hRows[endIdx][idx],
      to: hRows[0][idx],
      delta: hRows[0][idx] - hRows[endIdx][idx],
    };
  }

  function computeOwnershipSignals(hRows, pledgeRow) {
    const chips = [];
    const rows = Array.isArray(hRows) ? hRows : [];
    const latest = rows[0] || null;
    const prev = rows[1] || null;

    const specs = [
      { idx: 2, name: 'FIIs', goodUp: true },
      { idx: 3, name: 'DIIs', goodUp: true },
      { idx: 1, name: 'Promoters', goodUp: true },
      { idx: 9, name: 'Mutual funds', goodUp: true },
    ];
    for (const s of specs) {
      if (!latest || !Number.isFinite(latest[s.idx])) continue;
      const up = computeStreak(rows, s.idx, +1);
      const dn = computeStreak(rows, s.idx, -1);
      if (up && up.steps >= 2) {
        chips.push({
          tone: 'pos',
          text: `${s.name} up ${up.steps}Q running · ${fmt(up.from, 1)}% → ${fmt(up.to, 1)}%`,
        });
      } else if (dn && dn.steps >= 2) {
        chips.push({
          tone: s.idx === 1 ? 'warn' : 'neg',
          text: `${s.name} down ${dn.steps}Q running · ${fmt(dn.from, 1)}% → ${fmt(dn.to, 1)}%`,
        });
      } else if (prev && isAdjQuarter(latest[0], prev[0]) && Number.isFinite(prev[s.idx])) {
        const qoq = latest[s.idx] - prev[s.idx];
        if (Math.abs(qoq) >= 0.5) {
          chips.push({
            tone: qoq > 0 ? 'pos' : 'neg',
            text: `${s.name} ${qoq > 0 ? '+' : ''}${fmt(qoq, 2)} pp QoQ`,
          });
        }
      }
    }

    // Promoter pledge: never coerced to 0% when missing.
    const livePledge = Array.isArray(pledgeRow) ? num(pledgeRow[1]) : NaN;
    const archivePledge = latest && Number.isFinite(latest[7]) ? latest[7] : NaN;
    const pledgePct = Number.isFinite(livePledge) ? livePledge : archivePledge;
    const pledgeDate = Number.isFinite(livePledge) && pledgeRow[0] ? String(pledgeRow[0]).slice(0, 10) : (latest ? formatPeriodShort(latest[0]) : '');
    if (Number.isFinite(pledgePct) && pledgePct > 0) {
      chips.push({
        tone: pledgePct >= 25 ? 'neg' : pledgePct >= 5 ? 'warn' : 'neutral',
        text: `Pledged: ${fmt(pledgePct, 2)}% of promoter shares${pledgeDate ? ' (' + pledgeDate + ')' : ''}`,
      });
    } else if (Number.isFinite(pledgePct) && pledgePct === 0) {
      chips.push({
        tone: 'pos',
        text: 'Promoter pledge: 0.00% reported',
      });
    }

    return chips.slice(0, 5);
  }

  function extractConcallDigest(calls, rev = '') {
    const list = Array.isArray(calls)
      ? calls.filter(c => c && typeof c === 'object').slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      : [];
    if (!list.length) return null;

    const classify = c => {
      const rep = c.report && typeof c.report === 'object' ? c.report : null;
      const ai = rep?.ai && typeof rep.ai === 'object' && (!rep.sha || rep.ai.source_sha256 === rep.sha) ? rep.ai : null;
      const ext = summaryLinksFor(c, rev);
      if (ai && ai.version === 2) return 4;
      if (ai && ai.version === 1) return 3;
      if (ext.raw || ext.url) return 2;
      if (rep && ((rep.evidence?.length || 0) || (rep.guidance?.length || 0) || (rep.goals?.length || 0))) return 1;
      return 0;
    };

    let chosen = list[0];
    let bestScore = classify(chosen);
    for (const c of list.slice(1, 5)) {
      const sc = classify(c);
      if (sc > bestScore) { chosen = c; bestScore = sc; }
    }

    const rep = chosen.report && typeof chosen.report === 'object' ? chosen.report : null;
    const fallbackPdf = chosen.file
      ? `https://www.bseindia.com/xml-data/corpfiling/Attach${chosen.bucket === 'Live' ? 'Live' : 'His'}/${encodeURIComponent(chosen.file)}`
      : '';
    const pdf = safeBsePdfUrl(rep?.pdf) || safeBsePdfUrl(chosen.pdf) || fallbackPdf;
    const ext = summaryLinksFor(chosen, rev);
    const ai = rep?.ai && typeof rep.ai === 'object' && (!rep.sha || rep.ai.source_sha256 === rep.sha) ? rep.ai : null;

    const sections = [];
    let summary = '';
    let tone = '';
    let originLabel = 'Transcript PDF indexed';
    let unverifiedCount = 0;

    if (ai && ai.version === 2) {
      summary = typeof ai.summary === 'string' ? ai.summary.trim() : '';
      tone = typeof ai.tone === 'string' ? ai.tone.trim() : '';
      originLabel = `AI-generated${ai.generated_at ? ' · ' + String(ai.generated_at).slice(0, 10) : ''}`;
      for (const [k, label] of V2_SECTIONS) {
        const items = Array.isArray(ai[k]) ? ai[k].slice(0, 2) : [];
        if (!items.length) continue;
        unverifiedCount += items.filter(it => it?.figures_verified === false).length;
        sections.push({
          label,
          items: items.map(it => ({
            text: String(it?.text || '').trim(),
            page: Number.isInteger(it?.page) && it.page > 0 ? it.page : null,
            unverified: it?.figures_verified === false,
          })).filter(it => it.text),
        });
      }
    } else if (ai && ai.version === 1) {
      summary = typeof ai.summary === 'string' ? ai.summary.trim() : '';
      originLabel = `AI brief${ai.generated_at ? ' · ' + String(ai.generated_at).slice(0, 10) : ''}`;
      for (const [k, label] of V1_SECTIONS) {
        const items = Array.isArray(ai[k]) ? ai[k].slice(0, 2) : [];
        if (!items.length) continue;
        sections.push({
          label,
          items: items.map(it => ({
            text: String(it?.text || '').trim(),
            page: Number.isInteger(it?.page) && it.page > 0 ? it.page : null,
            unverified: false,
          })).filter(it => it.text),
        });
      }
    } else if (rep && ((rep.evidence?.length || 0) || (rep.guidance?.length || 0) || (rep.goals?.length || 0))) {
      originLabel = 'Extracted filing snippets';
      const ev = (Array.isArray(rep.evidence) ? rep.evidence : []).slice(0, 2)
        .map(x => ({ text: String(x.topic || x.text || '').trim(), page: Number.isInteger(x.page) ? x.page : null, unverified: false }))
        .filter(x => x.text);
      const gd = (Array.isArray(rep.guidance) ? rep.guidance : []).slice(0, 2)
        .map(x => ({ text: String(x.text || '').trim(), page: Number.isInteger(x.page) ? x.page : null, unverified: false }))
        .filter(x => x.text);
      const gl = (Array.isArray(rep.goals) ? rep.goals : []).slice(0, 2)
        .map(x => ({
          text: [x.metric, x.span, x.low != null ? (x.high != null ? `${x.low}–${x.high}` : String(x.low)) : null].filter(Boolean).join(' '),
          page: Number.isInteger(x.page) ? x.page : null,
          unverified: false,
        }))
        .filter(x => x.text);
      if (ev.length) sections.push({ label: 'Highlights', items: ev });
      if (gd.length) sections.push({ label: 'Guidance', items: gd });
      if (gl.length) sections.push({ label: 'Targets', items: gl });
    } else if (ext.raw || ext.url) {
      originLabel = 'External published summary';
      if (Array.isArray(chosen.note_unverified)) unverifiedCount = chosen.note_unverified.length;
    }

    return {
      period: String(chosen.period || 'Earnings call').trim(),
      date: String(chosen.date || '').trim(),
      tone,
      originLabel,
      summary,
      sections: sections.slice(0, 4),
      pdf,
      extUrl: ext.url,
      extRaw: ext.raw,
      model: typeof chosen.note_model === 'string' ? chosen.note_model.trim() : '',
      unverifiedCount,
      totalCalls: list.length,
    };
  }

  function renderSparkBarsSvg(points, label, unit = 'cr') {
    const arr = Array.isArray(points) ? points : [];
    const valid = arr.map(p => p?.value).filter(v => Number.isFinite(v));
    if (!valid.length) return '';
    const W = 220, H = 70, padL = 2, padR = 2, padT = 8, padB = 16;
    const maxV = Math.max(0, ...valid);
    const minV = Math.min(0, ...valid);
    const span = (maxV - minV) || Math.max(1, Math.abs(maxV));
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const zeroY = padT + (maxV / span) * plotH;
    const n = arr.length;
    const slot = plotW / Math.max(1, n);
    const barW = Math.max(4, Math.min(14, slot * 0.68));
    let lastValidIdx = -1;
    for (let i = n - 1; i >= 0; i--) if (Number.isFinite(arr[i]?.value)) { lastValidIdx = i; break; }

    const bars = [];
    for (let i = 0; i < n; i++) {
      const p = arr[i];
      if (!p || !Number.isFinite(p.value)) continue;
      const v = p.value;
      const yVal = padT + ((maxV - v) / span) * plotH;
      const top = Math.min(yVal, zeroY);
      const bh = Math.max(2, Math.abs(zeroY - yVal));
      const x = padL + i * slot + (slot - barW) / 2;
      const isLast = i === lastValidIdx;
      const fill = v < 0 ? 'var(--bc-neg)' : 'var(--bc-pos)';
      const op = isLast ? '1' : '0.68';
      const valText = unit === 'eps' ? fmtEps(v) : fmtCr(v);
      bars.push(
        `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}" fill-opacity="${op}">` +
        `<title>${esc(p.short || p.period)}: ${esc(valText)}</title></rect>`
      );
    }
    const baseLine = `<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="var(--bc-line-strong)" stroke-width="1"/>`;
    const firstLbl = arr[0]?.short || '';
    const lastLbl = arr[arr.length - 1]?.short || '';
    const midIdx = arr.length >= 5 ? Math.floor((arr.length - 1) / 2) : -1;
    const midLbl = midIdx >= 0 ? (arr[midIdx]?.short || '') : '';
    const lbls =
      `<text x="${padL}" y="${H - 3}" fill="var(--bc-muted)" font-size="9" font-family="var(--bc-font)">${esc(firstLbl)}</text>` +
      (midLbl ? `<text x="${(W / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" fill="var(--bc-muted)" font-size="9" font-family="var(--bc-font)">${esc(midLbl)}</text>` : '') +
      `<text x="${W - padR}" y="${H - 3}" text-anchor="end" fill="var(--bc-muted)" font-size="9" font-family="var(--bc-font)">${esc(lastLbl)}</text>`;
    return `<svg class="rd-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} quarterly trend">${baseLine}${bars.join('')}${lbls}</svg>`;
  }

  function stripMdInline(s) {
    return String(s || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~]+/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseConcallMarkdown(raw) {
    let text = String(raw || '').replace(/^\uFEFF/, '');
    if (/^---\s*\r?\n/.test(text)) {
      const end = text.search(/\r?\n---\s*(?:\r?\n|$)/);
      if (end > 0) text = text.slice(end).replace(/^\r?\n---\s*\r?\n?/, '');
    }
    const lines = text.split(/\r?\n/);
    let heading = '';
    const blocks = [];
    let current = { label: '', prose: [], bullets: [] };
    const flush = () => {
      if (current.prose.length || current.bullets.length) blocks.push(current);
      current = { label: '', prose: [], bullets: [] };
    };
    const skipHeadRe = /^(references?|sources?|disclaimer|table of contents|contents|metadata|appendix|links?)$/i;
    const isMetaLine = s => /^(?:date|company|symbol|ticker|period|quarter|fiscal|model|source|filing|generated|pdf|disclaimer|note|link)\s*:/i.test(s);

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^[-=*_]{3,}$/.test(trimmed) || /^\|[\s:|-]+\|$/.test(trimmed)) continue;
      const hm = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (hm) {
        const cleanH = stripMdInline(hm[1]).replace(/[:—–-]+\s*$/, '').trim();
        if (!cleanH || skipHeadRe.test(cleanH)) {
          flush();
          heading = '__SKIP__';
          continue;
        }
        flush();
        heading = cleanH;
        current.label = cleanH;
        continue;
      }
      if (heading === '__SKIP__') continue;
      if (/^\|.*\|$/.test(trimmed)) {
        const cells = trimmed.slice(1, -1).split('|').map(stripMdInline).filter(Boolean);
        if (cells.length >= 2 && !/^(?:metric|parameter|item|quarter|topic|indicator|segment)s?$/i.test(cells[0])) {
          current.bullets.push(cells.slice(0, 3).join(': '));
        }
        continue;
      }
      const bm = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
      if (bm) {
        const item = stripMdInline(bm[1]);
        if (item.length >= 12) current.bullets.push(item);
        continue;
      }
      const cleaned = stripMdInline(trimmed);
      if (cleaned.length < 18 || isMetaLine(cleaned)) continue;
      current.prose.push(cleaned);
    }
    flush();

    const summaryRe = /^(executive\s+summary|summary|overview|tl;?dr|key\s+takeaways?|highlights?|snapshot|quarter\s+in\s+brief|verdict|headline)/i;
    let summary = '';
    const sections = [];
    for (const b of blocks) {
      const lbl = b.label.replace(/^\d+[.)]\s*/, '').trim();
      const shortLbl = lbl.length > 40 ? lbl.slice(0, 38).trimEnd() + '…' : lbl;
      if (!summary && (!lbl || summaryRe.test(lbl))) {
        const cand = b.prose[0] || b.bullets[0] || '';
        if (cand) {
          summary = cand.length > 460 ? cand.slice(0, 457).trimEnd() + '…' : cand;
          const restBullets = (!b.prose[0] ? b.bullets.slice(1) : b.bullets).slice(0, 2);
          if (restBullets.length) {
            sections.push({
              label: shortLbl || 'Key points',
              items: restBullets.map(t => ({ text: t.length > 320 ? t.slice(0, 317).trimEnd() + '…' : t, page: null, unverified: false })),
            });
          }
          continue;
        }
      }
      const picks = (b.bullets.length ? b.bullets : b.prose).slice(0, 2);
      if (picks.length) {
        sections.push({
          label: shortLbl || 'Key points',
          items: picks.map(t => ({ text: t.length > 320 ? t.slice(0, 317).trimEnd() + '…' : t, page: null, unverified: false })),
        });
      }
    }
    if (!summary && sections.length && sections[0].items.length) {
      summary = sections[0].items[0].text;
      sections[0].items.shift();
      if (!sections[0].items.length) sections.shift();
    }
    return { summary, sections: sections.slice(0, 4) };
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') {
      module.exports = {
        esc,
        periodKey,
        formatPeriodShort,
        yoyPct,
        dedupeQuarters,
        computeQuarterlyMetrics,
        normalizeHoldingRow,
        dedupeHoldings,
        computeOwnershipSignals,
        extractConcallDigest,
        parseConcallMarkdown,
        renderSparkBarsSvg,
        safeBsePdfUrl,
        safeSummaryUrl,
        safeSummaryRawUrl,
      };
    }
    return;
  }

  if (document.getElementById('bcResearchDeck')) return;

  const PREF_OPEN = 'bc-research-deck-open';
  const $ = id => document.getElementById(id);
  const readPref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
  const savePref = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  const style = document.createElement('style');
  style.id = 'bcResearchDeckCss';
  style.textContent = `
    #bcResearchDeck{flex:none;color:var(--bc-ink,var(--ink));font-family:var(--bc-font,inherit);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
    #bcResearchDeck .rd-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    #bcResearchDeck .rd-title-wrap{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
    #bcResearchDeck .rd-dot{width:8px;height:8px;border-radius:99px;background:var(--bc-pos,#38d388);flex:none}
    #bcResearchDeck .rd-head h3{margin:0;font-size:13px;font-weight:650;letter-spacing:-.01em;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
    #bcResearchDeck .rd-sub{font-size:11px;font-weight:500;text-transform:none;letter-spacing:0;color:var(--bc-muted,var(--muted))}
    #bcResearchDeck .rd-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    #bcResearchDeck .rd-btn{border:1px solid var(--bc-line-strong,var(--line));background:var(--bc-surface,transparent);color:var(--bc-ink,var(--ink));border-radius:7px;padding:4px 9px;font-size:11px;font-weight:550;cursor:pointer;line-height:1.4;transition:background var(--bc-ease,140ms),border-color var(--bc-ease,140ms)}
    #bcResearchDeck .rd-btn:hover{background:var(--bc-hover,var(--accent))}
    #bcResearchDeck .rd-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}
    #bcResearchDeck .rd-card{border:1px solid var(--bc-line,var(--line));border-radius:var(--bc-radius,10px);background:var(--bc-surface,transparent);padding:12px;min-width:0;display:flex;flex-direction:column;gap:8px}
    #bcResearchDeck .rd-card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #bcResearchDeck .rd-card-title{font-size:12px;font-weight:650;color:var(--bc-ink,var(--ink));margin:0}
    #bcResearchDeck .rd-card-meta{font-size:10.5px;color:var(--bc-muted,var(--muted))}
    #bcResearchDeck .rd-crumb{font-size:10.5px;color:var(--bc-ink-2,var(--muted));margin-top:-4px}
    #bcResearchDeck .rd-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
    #bcResearchDeck .rd-kpi{border:1px solid var(--bc-line,var(--line));border-radius:7px;background:var(--bc-surface-2,transparent);padding:6px 8px;min-width:0}
    #bcResearchDeck .rd-kpi small{display:block;font-size:9.5px;color:var(--bc-muted,var(--muted));text-transform:uppercase;letter-spacing:.04em}
    #bcResearchDeck .rd-kpi strong{display:block;font-size:12.5px;font-weight:650;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #bcResearchDeck .rd-prose{font-size:12px;line-height:1.5;color:var(--bc-ink-2,var(--ink));margin:0}
    #bcResearchDeck .rd-list{margin:0;padding-left:16px;font-size:11.5px;line-height:1.45;color:var(--bc-ink-2,var(--ink));display:flex;flex-direction:column;gap:3px}
    #bcResearchDeck .rd-mini-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
    #bcResearchDeck .rd-mini{border:1px solid var(--bc-line,var(--line));border-radius:8px;background:var(--bc-surface-2,transparent);padding:8px;min-width:0}
    #bcResearchDeck .rd-mini-top{display:flex;align-items:baseline;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px}
    #bcResearchDeck .rd-mini-name{font-size:10.5px;font-weight:600;color:var(--bc-ink-2,var(--muted))}
    #bcResearchDeck .rd-mini-q{font-size:9.5px;color:var(--bc-muted,var(--muted))}
    #bcResearchDeck .rd-mini-val{font-size:13px;font-weight:680;color:var(--bc-ink,var(--ink));display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
    #bcResearchDeck .rd-delta{font-size:10.5px;font-weight:600}
    #bcResearchDeck .rd-pos{color:var(--bc-pos,#38d388)}
    #bcResearchDeck .rd-neg{color:var(--bc-neg,#ef6461)}
    #bcResearchDeck .rd-warn{color:var(--bc-warn,#f59042)}
    #bcResearchDeck .rd-svg{width:100%;height:70px;display:block;margin-top:4px}
    #bcResearchDeck .rd-chips{display:flex;flex-wrap:wrap;gap:5px}
    #bcResearchDeck .rd-chip{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:550;border-radius:99px;padding:3px 8px;border:1px solid var(--bc-line-strong,var(--line));background:var(--bc-surface-2,transparent);color:var(--bc-ink-2,var(--ink))}
    #bcResearchDeck .rd-chip.pos{border-color:transparent;background:var(--bc-pos-bg,rgba(56,211,136,.14));color:var(--bc-pos,#38d388)}
    #bcResearchDeck .rd-chip.neg{border-color:transparent;background:var(--bc-neg-bg,rgba(239,100,97,.14));color:var(--bc-neg,#ef6461)}
    #bcResearchDeck .rd-chip.warn{border-color:transparent;background:var(--bc-warn-bg,rgba(245,144,66,.14));color:var(--bc-warn,#f59042)}
    #bcResearchDeck .rd-tbl-wrap{overflow-x:auto;border:1px solid var(--bc-line,var(--line));border-radius:8px}
    #bcResearchDeck table{width:100%;border-collapse:collapse;font-size:11px;white-space:nowrap}
    #bcResearchDeck th,#bcResearchDeck td{padding:6px 8px;border-bottom:1px solid var(--bc-line,var(--line));text-align:right}
    #bcResearchDeck tr:last-child td{border-bottom:0}
    #bcResearchDeck th:first-child,#bcResearchDeck td:first-child{text-align:left;font-weight:550;color:var(--bc-ink-2,var(--muted))}
    #bcResearchDeck th{font-size:10px;font-weight:600;color:var(--bc-muted,var(--muted));background:var(--bc-surface-2,transparent)}
    #bcResearchDeck .rd-call-rows{display:flex;flex-direction:column;gap:6px}
    #bcResearchDeck .rd-call-row{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;font-size:11.5px;line-height:1.45;padding-top:6px;border-top:1px solid var(--bc-line,var(--line))}
    #bcResearchDeck .rd-call-key{font-size:10.5px;font-weight:600;color:var(--bc-muted,var(--muted))}
    #bcResearchDeck .rd-call-text{color:var(--bc-ink-2,var(--ink))}
    #bcResearchDeck .rd-call-text a,#bcResearchDeck .rd-link{color:var(--bc-ink,var(--ink));text-decoration:underline;text-decoration-color:var(--bc-line-strong,var(--line));text-underline-offset:2px}
    #bcResearchDeck .rd-call-text a:hover,#bcResearchDeck .rd-link:hover{text-decoration-color:var(--bc-ink,var(--ink))}
    #bcResearchDeck .rd-links{display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:11px;margin-top:auto;padding-top:4px}
    #bcResearchDeck .rd-pre{margin:0;padding:10px;border:1px solid var(--bc-line,var(--line));border-radius:8px;background:var(--bc-surface-2,transparent);font-family:inherit;font-size:11px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;color:var(--bc-ink-2,var(--ink))}
    #bcResearchDeck .rd-empty{padding:10px;border:1px dashed var(--bc-line-strong,var(--line));border-radius:8px;color:var(--bc-muted,var(--muted));font-size:11.5px;line-height:1.45}
    #bcResearchDeck .rd-foot{font-size:10px;color:var(--bc-muted,var(--muted));margin-top:8px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #bcResearchDeck[data-collapsed="1"] .rd-body{display:none}
    @media(max-width:960px){#bcResearchDeck .rd-grid{grid-template-columns:1fr}}
    @media(max-width:560px){
      #bcResearchDeck .rd-mini-grid{grid-template-columns:1fr}
      #bcResearchDeck .rd-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
      #bcResearchDeck .rd-call-row{grid-template-columns:1fr;gap:2px}
    }
  `;
  document.head.appendChild(style);

  const host = document.createElement('section');
  host.id = 'bcResearchDeck';
  host.className = 'section';
  const anchor = document.querySelector('.center #quarterSection') || document.querySelector('.center .section');
  if (!anchor) return;
  anchor.after(host);

  let isOpen = readPref(PREF_OPEN, '1') !== '0';
  let feedsRequested = false;
  let feedsLoaded = false;
  let feedsState = 'idle'; // 'idle' | 'loading' | 'ready'
  let liveFund = null;
  let concallIdx = null;
  let companyMaster = null;
  let currentSym = '';
  let lastRenderedSym = '';
  let renderEpoch = 0;
  const summaryTextCache = new Map();
  const summaryInflight = new Map();
  const summaryFailed = new Set();
  const previewExpanded = new Set();

  function ensureConcallSummary(rawUrl, force = false) {
    const url = safeSummaryRawUrl(rawUrl || '');
    if (!url || summaryTextCache.has(url)) return Promise.resolve(summaryTextCache.get(url) || '');
    if (summaryInflight.has(url)) return summaryInflight.get(url);
    if (summaryFailed.has(url) && !force) return Promise.resolve('');
    summaryFailed.delete(url);
    const p = fetch(url, { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) })
      .then(r => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(txt => {
        summaryTextCache.set(url, txt);
        renderDeck(currentSym || getSelectedSymbol());
        window.dispatchEvent(new CustomEvent('bc-research-deck-ready'));
        return txt;
      })
      .catch(() => {
        summaryFailed.add(url);
        renderDeck(currentSym || getSelectedSymbol());
        window.dispatchEvent(new CustomEvent('bc-research-deck-ready'));
        return '';
      })
      .finally(() => {
        summaryInflight.delete(url);
      });
    summaryInflight.set(url, p);
    return p;
  }

  function hydrateDigest(digest) {
    if (!digest || !digest.extRaw || digest.summary || digest.sections.length) return digest;
    const rawText = summaryTextCache.get(digest.extRaw);
    if (rawText) {
      const parsed = parseConcallMarkdown(rawText);
      return {
        ...digest,
        summary: parsed.summary,
        sections: parsed.sections,
        summaryLoaded: true,
        summaryLoading: false,
        summaryFailed: false,
      };
    }
    return {
      ...digest,
      summaryLoaded: false,
      summaryLoading: summaryInflight.has(digest.extRaw),
      summaryFailed: summaryFailed.has(digest.extRaw),
    };
  }

  host.dataset.collapsed = isOpen ? '0' : '1';
  host.innerHTML = `
    <div class="rd-head">
      <div class="rd-title-wrap">
        <span class="rd-dot" aria-hidden="true"></span>
        <h3>Research Deck <span class="rd-sub" id="rdFollow">follows chart</span></h3>
      </div>
      <div class="rd-actions">
        <button type="button" class="rd-btn" id="rdLoadBtn" hidden>Load feeds</button>
        <button type="button" class="rd-btn" id="rdToggleBtn" aria-expanded="${isOpen}">${isOpen ? 'Collapse' : 'Expand'}</button>
      </div>
    </div>
    <div class="rd-body" id="rdBody"><div class="rd-empty" style="margin-top:10px">Select a stock to view company snapshot, quarterly bars, shareholding signals, and latest call digest.</div></div>
  `;

  function getSelectedSymbol() {
    const raw = $('rightSymbol')?.textContent?.trim().toUpperCase() || '';
    if (/^[A-Z0-9&_.-]{1,40}$/.test(raw) && raw !== '—' && raw !== '-') return raw;
    return '';
  }

  function loadFeedsOnce() {
    if (feedsRequested) return;
    feedsRequested = true;
    feedsState = 'loading';
    updateLoadBtn();

    const safeJson = url => fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000) })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);

    const fundP = typeof window.__t1GetLiveFundamentals === 'function'
      ? Promise.resolve(window.__t1GetLiveFundamentals()).catch(() => null)
      : safeJson('./data/live-fundamentals.json');
    const baseP = typeof window.__t1EnsureBaselineMetrics === 'function'
      ? Promise.resolve(window.__t1EnsureBaselineMetrics()).catch(() => null)
      : Promise.resolve(null);
    const callP = safeJson('./data/concall-index.json');
    const masterP = safeJson('./data/company-master.json');

    Promise.allSettled([fundP, baseP, callP, masterP]).then(([fR, , cR, mR]) => {
      if (fR.status === 'fulfilled' && fR.value && typeof fR.value === 'object') liveFund = fR.value;
      if (cR.status === 'fulfilled' && cR.value && typeof cR.value === 'object') concallIdx = cR.value;
      if (mR.status === 'fulfilled' && mR.value && mR.value.schema === 't1-company-master-v1' && Array.isArray(mR.value.companies)) {
        const bySym = new Map();
        for (const row of mR.value.companies) {
          if (!row) continue;
          const keys = [row.symbol, row.source_symbol].filter(Boolean);
          for (const k of keys) {
            const key = String(k).toUpperCase();
            if (!bySym.has(key) || row.exchange === 'XNSE') bySym.set(key, row);
          }
        }
        companyMaster = bySym;
      }
      const anyOk = !!((fR.status === 'fulfilled' && fR.value) || (cR.status === 'fulfilled' && cR.value) || (mR.status === 'fulfilled' && mR.value));
      if (anyOk) {
        feedsLoaded = true;
        feedsState = 'ready';
      } else {
        feedsRequested = false;
        feedsLoaded = false;
        feedsState = 'idle';
      }
      updateLoadBtn();
      renderDeck(currentSym || getSelectedSymbol());
      if (anyOk) window.dispatchEvent(new CustomEvent('bc-research-deck-ready'));
    });
  }

  function updateLoadBtn() {
    const btn = $('rdLoadBtn');
    if (!btn) return;
    if (feedsLoaded) {
      btn.hidden = true;
    } else if (feedsState === 'loading') {
      btn.hidden = false;
      btn.disabled = true;
      btn.textContent = 'Loading…';
    } else {
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Load feeds';
    }
  }

  function getSavedResearch(sym) {
    try {
      const store = JSON.parse(localStorage.getItem('breakouts-research-v1') || '{}');
      if (!store || typeof store !== 'object') return null;
      const curMode = typeof mode !== 'undefined' ? mode : 'actual';
      return store[curMode + ':' + sym] || store[sym] || null;
    } catch {
      return null;
    }
  }

  function renderAboutCard(sym, mc, mcDate, storyRec, savedRes, masterRow, taxInfo) {
    const mRow = mc?.m?.[sym] || null;
    const companyName = mRow?.[0] || masterRow?.company_name || sym;
    const crumbs = [
      taxInfo?.sector && taxInfo.sector !== 'Unknown sector' ? taxInfo.sector : (masterRow?.sector || ''),
      taxInfo?.group && taxInfo.group !== 'Unclassified Group' ? taxInfo.group : (masterRow?.group || ''),
      masterRow?.sub_industry || '',
    ].filter((v, i, a) => v && a.indexOf(v) === i);

    const kpis = [
      ['Mcap', Number.isFinite(num(mRow?.[1])) ? fmtCr(num(mRow[1])) : '—'],
      ['P/E', Number.isFinite(num(mRow?.[2])) ? fmt(num(mRow[2]), 1) + '×' : '—'],
      ['P/B', Number.isFinite(num(mRow?.[3])) ? fmt(num(mRow[3]), 1) + '×' : '—'],
      ['ROE', Number.isFinite(num(mRow?.[5])) ? fmt(num(mRow[5]), 1) + '%' : '—'],
      ['ROCE', Number.isFinite(num(mRow?.[6])) ? fmt(num(mRow[6]), 1) + '%' : '—'],
      ['D/E', Number.isFinite(num(mRow?.[7])) ? fmt(num(mRow[7]), 2) : '—'],
    ];

    const desc = storyRec?.description || storyRec?.story || savedRes?.story || savedRes?.thesis || savedRes?.notes || '';
    const highlights = Array.isArray(storyRec?.highlights)
      ? storyRec.highlights.slice(0, 3).map(h => typeof h === 'string' ? h : (h?.title ? `${h.title}${h.detail ? ': ' + h.detail : ''}` : '')).filter(Boolean)
      : [];
    const srcLink = storyRec?.sources?.[0]?.url ? safeHttpsUrl(storyRec.sources[0].url) : '';
    const basisNote = mRow ? (mcDate ? `Ratios as of ${mcDate}` : 'Baseline ratios loaded') : (feedsState === 'loading' ? 'Loading ratios…' : 'Ratios unavailable');

    return `
      <article class="rd-card" aria-label="Company snapshot">
        <div class="rd-card-head">
          <h4 class="rd-card-title">${esc(companyName)}</h4>
          <span class="rd-card-meta">${esc(basisNote)}</span>
        </div>
        ${crumbs.length ? `<div class="rd-crumb">${esc(crumbs.join(' › '))}</div>` : ''}
        <div class="rd-kpis">
          ${kpis.map(([k, v]) => `<div class="rd-kpi"><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('')}
        </div>
        ${desc ? `<p class="rd-prose">${esc(desc.length > 360 ? desc.slice(0, 357) + '…' : desc)}</p>` : `<div class="rd-empty">${feedsState === 'loading' ? 'Loading business summary…' : 'No business summary indexed yet. Add your thesis in Notes or open the Company dossier.'}</div>`}
        ${highlights.length ? `<ul class="rd-list">${highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
        <div class="rd-links">
          <button type="button" class="rd-btn" data-rd-dossier="1">Open full dossier →</button>
          ${srcLink ? `<a class="rd-link" href="${esc(srcLink)}" target="_blank" rel="noopener noreferrer">${esc(storyRec.sources[0].label || 'Source')} ↗</a>` : ''}
        </div>
      </article>
    `;
  }

  function renderResultsCard(qMetrics, stmt) {
    const anyData = qMetrics.some(m => m.hasAny);
    const basis = stmt?.reporting_basis ? String(stmt.reporting_basis) : (liveFund ? 'XBRL / Baseline' : (feedsState === 'loading' ? 'Loading…' : 'Not loaded'));
    const xbrlUrl = safeBsePdfUrl(stmt?.xbrl_url);
    return `
      <article class="rd-card" aria-label="Results at a glance">
        <div class="rd-card-head">
          <h4 class="rd-card-title">Results at a glance <span class="rd-card-meta">· Quarterly</span></h4>
          <span class="rd-card-meta">${esc(basis)}</span>
        </div>
        ${anyData ? `
          <div class="rd-mini-grid">
            ${qMetrics.map(m => {
              const valStr = m.unit === 'eps' ? fmtEps(m.latest) : fmtCr(m.latest);
              const yoyCls = Number.isFinite(m.yoy) ? (m.yoy > 0 ? 'rd-pos' : m.yoy < 0 ? 'rd-neg' : '') : '';
              const yoyStr = Number.isFinite(m.yoy) ? `${fmtSigned(m.yoy, 1, '%')} YoY` : 'YoY —';
              return `
                <div class="rd-mini">
                  <div class="rd-mini-top">
                    <span class="rd-mini-name">${esc(m.label)}</span>
                    <span class="rd-mini-q">${esc(m.periodLabel || '—')}</span>
                  </div>
                  <div class="rd-mini-val">
                    <span>${esc(valStr)}</span>
                    <span class="rd-delta ${yoyCls}">${esc(yoyStr)}</span>
                  </div>
                  ${m.hasAny ? renderSparkBarsSvg(m.points, m.label, m.unit) : `<div class="rd-card-meta" style="margin-top:8px">No quarters reported</div>`}
                </div>
              `;
            }).join('')}
          </div>
        ` : `<div class="rd-empty">${feedsState === 'loading' ? 'Loading quarterly results…' : 'Quarterly results not available in loaded feeds for this symbol.'}</div>`}
        ${xbrlUrl ? `<div class="rd-links"><a class="rd-link" href="${esc(xbrlUrl)}" target="_blank" rel="noopener noreferrer">Latest NSE XBRL filing ↗</a></div>` : ''}
      </article>
    `;
  }

  function renderOwnershipCard(hRows, pledgeRow) {
    const shown = hRows.slice(0, 4).reverse(); // oldest → newest columns left → right
    const chips = computeOwnershipSignals(hRows, pledgeRow);
    const hasMf = shown.some(r => Number.isFinite(r[9]));
    const rows = [
      ['Promoters', 1],
      ['FIIs', 2],
      ['DIIs', 3],
      ...(hasMf ? [['Mutual funds', 9]] : []),
      ['Public / other', 4],
    ];
    return `
      <article class="rd-card" aria-label="Shareholding summary">
        <div class="rd-card-head">
          <h4 class="rd-card-title">Shareholding summary <span class="rd-card-meta">· Quarterly</span></h4>
          <span class="rd-card-meta">${hRows.length ? `${hRows.length} Q indexed` : (feedsState === 'loading' ? 'Loading…' : 'No data')}</span>
        </div>
        ${chips.length ? `<div class="rd-chips">${chips.map(c => `<span class="rd-chip ${esc(c.tone)}">${esc(c.text)}</span>`).join('')}</div>` : ''}
        ${shown.length ? `
          <div class="rd-tbl-wrap">
            <table>
              <thead><tr><th>Category</th>${shown.map(r => `<th>${esc(formatPeriodShort(r[0]))}</th>`).join('')}</tr></thead>
              <tbody>
                ${rows.map(([label, idx]) => `<tr><td>${esc(label)}</td>${shown.map(r => `<td>${Number.isFinite(r[idx]) ? fmt(r[idx], 2) + '%' : '—'}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="rd-card-meta">Category totals from NSE/BSE shareholding filings. Pledge shown only when explicitly reported.</div>
        ` : `<div class="rd-empty">${feedsState === 'loading' ? 'Loading shareholding history…' : 'No quarterly shareholding filings loaded for this symbol.'}</div>`}
      </article>
    `;
  }

  function renderCallCard(sym, digest) {
    if (!digest) {
      return `
        <article class="rd-card" aria-label="Latest earnings call digest">
          <div class="rd-card-head">
            <h4 class="rd-card-title">Latest call digest</h4>
            <span class="rd-card-meta">${feedsState === 'loading' ? 'Loading…' : 'Not available'}</span>
          </div>
          <div class="rd-empty">${feedsState === 'loading'
            ? 'Checking indexed earnings-call transcripts…'
            : `Not available — no verified earnings-call transcript indexed for ${esc(sym)}. Summaries are never generated from memory.`}</div>
          <div class="rd-links">
            <a class="rd-link" href="https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol=${encodeURIComponent(sym)}" target="_blank" rel="noopener noreferrer">NSE filings ↗</a>
            <button type="button" class="rd-btn" data-rd-dossier="1">Open dossier →</button>
          </div>
        </article>
      `;
    }

    const toneCls = /optimistic|constructive/i.test(digest.tone) ? 'pos'
      : /cautious|defensive/i.test(digest.tone) ? 'warn'
        : '';
    const rawText = digest.extRaw ? (summaryTextCache.get(digest.extRaw) || '') : '';
    const isExpanded = Boolean(digest.extRaw && previewExpanded.has(digest.extRaw));
    const emptyMsg = digest.summaryLoading
      ? 'Loading external published summary…'
      : digest.summaryFailed
        ? 'Could not load external summary right now. Retry below or open the official transcript PDF.'
        : digest.summaryLoaded
          ? 'External published summary loaded. Click “Full note” below to read the full text.'
          : digest.extRaw
            ? 'External published summary indexed. Loading preview or open the official transcript PDF.'
            : 'Official transcript PDF indexed. No structured summary attached yet.';
    const actionBtn = digest.extRaw
      ? (rawText
          ? `<button type="button" class="rd-btn" data-rd-preview="${esc(digest.extRaw)}">${isExpanded ? 'Hide full note' : 'Full note'}</button>`
          : digest.summaryFailed
            ? `<button type="button" class="rd-btn" data-rd-retry="${esc(digest.extRaw)}">Retry summary</button>`
            : digest.summaryLoading
              ? `<button type="button" class="rd-btn" disabled>Loading note…</button>`
              : `<button type="button" class="rd-btn" data-rd-retry="${esc(digest.extRaw)}">Load summary</button>`)
      : '';

    return `
      <article class="rd-card" aria-label="Latest earnings call digest">
        <div class="rd-card-head">
          <h4 class="rd-card-title">Latest call digest <span class="rd-card-meta">· ${esc(digest.period)}</span></h4>
          <span class="rd-card-meta">${esc(digest.date || '')}${digest.tone ? ` · <span class="rd-chip ${toneCls}" style="padding:1px 7px">${esc(digest.tone)}</span>` : ''}</span>
        </div>
        <div class="rd-chips">
          <span class="rd-chip">${esc(digest.originLabel)}</span>
          ${digest.model ? `<span class="rd-chip">${esc(digest.model)}</span>` : ''}
          ${digest.unverifiedCount ? `<span class="rd-chip warn">${digest.unverifiedCount} unverified fig.</span>` : ''}
        </div>
        ${digest.summary ? `<p class="rd-prose">${esc(digest.summary)}</p>` : ''}
        ${digest.sections.length ? `
          <div class="rd-call-rows">
            ${digest.sections.map(sec => `
              <div class="rd-call-row">
                <div class="rd-call-key">${esc(sec.label)}</div>
                <div class="rd-call-text">${sec.items.map(it => {
                  const cite = it.page && digest.pdf ? ` <a href="${esc(digest.pdf + '#page=' + it.page)}" target="_blank" rel="noopener noreferrer">p.${it.page}</a>` : '';
                  const flag = it.unverified ? ' <span class="rd-warn">[check figure]</span>' : '';
                  return `${esc(it.text)}${cite}${flag}`;
                }).join(' · ')}</div>
              </div>
            `).join('')}
          </div>
        ` : (!digest.summary ? `<div class="rd-empty">${esc(emptyMsg)}</div>` : '')}
        ${isExpanded && rawText ? `<pre class="rd-pre">${esc('External published summary · verify figures against original transcript PDF.\n\n' + rawText.slice(0, 6000))}</pre>` : ''}
        <div class="rd-links">
          ${digest.pdf ? `<a class="rd-link" href="${esc(digest.pdf)}" target="_blank" rel="noopener noreferrer">Transcript PDF ↗</a>` : ''}
          ${actionBtn}
          ${digest.extUrl ? `<a class="rd-link" href="${esc(digest.extUrl)}" target="_blank" rel="noopener noreferrer">Source note ↗</a>` : ''}
          <button type="button" class="rd-btn" data-rd-dossier="1">${digest.totalCalls > 1 ? `All ${digest.totalCalls} calls →` : 'Open dossier →'}</button>
        </div>
      </article>
    `;
  }

  function renderDeck(sym) {
    const body = $('rdBody');
    const follow = $('rdFollow');
    if (!body) return;
    currentSym = sym;
    if (follow) follow.textContent = sym ? `follows chart · ${sym}` : 'follows chart';
    updateLoadBtn();

    if (!isOpen) return;
    if (!sym || /^DEMO-/i.test(sym)) {
      body.innerHTML = `<div class="rd-empty" style="margin-top:10px">${sym ? 'Sample symbol selected. Switch to a real NSE symbol to load fundamentals, shareholding, and calls.' : 'Select a stock from the watchlist or search to populate the Research Deck.'}</div>`;
      return;
    }

    const mc = window.__bcMc?.mc || null;
    const mcDate = window.__bcMc?.date || '';
    const stmt = liveFund?.statements?.[sym] || null;
    const qRows = dedupeQuarters(stmt, liveFund?.q?.[sym], mc?.q?.[sym]);
    const qMetrics = computeQuarterlyMetrics(qRows, 12);
    const hRows = dedupeHoldings([...(Array.isArray(liveFund?.h?.[sym]) ? liveFund.h[sym] : []), ...(Array.isArray(mc?.h?.[sym]) ? mc.h[sym] : [])]);
    const pledgeRow = mc?.pledge?.[sym] || liveFund?.pledge?.[sym] || null;
    const storyRec = window.businessStoryEngine?.records?.get?.(sym) || null;
    const savedRes = getSavedResearch(sym);
    const masterRow = companyMaster?.get(sym) || null;
    const taxInfo = window.BCGroups?.resolveTaxonomy?.(sym, null, mc?.m?.[sym]) || null;
    const calls = concallIdx?.companies?.[sym] || [];
    const rawDigest = extractConcallDigest(calls, concallIdx?.rev || '');
    if (rawDigest?.extRaw && !rawDigest.summary && !rawDigest.sections.length && !summaryTextCache.has(rawDigest.extRaw) && !summaryInflight.has(rawDigest.extRaw) && !summaryFailed.has(rawDigest.extRaw)) {
      ensureConcallSummary(rawDigest.extRaw);
    }
    const digest = hydrateDigest(rawDigest);

    body.innerHTML = `
      <div class="rd-grid">
        ${renderAboutCard(sym, mc, mcDate, storyRec, savedRes, masterRow, taxInfo)}
        ${renderResultsCard(qMetrics, stmt)}
        ${renderOwnershipCard(hRows, pledgeRow)}
        ${renderCallCard(sym, digest)}
      </div>
      <div class="rd-foot">
        <span>Synced with selected chart symbol · missing inputs shown as — or Not available</span>
        <span>${feedsLoaded ? 'External feeds loaded (lazy)' : feedsState === 'loading' ? 'Loading external feeds…' : 'Scroll here or click Load feeds for live XBRL & concalls'}</span>
      </div>
    `;
    lastRenderedSym = sym;

    body.querySelectorAll('[data-rd-dossier]').forEach(btn => {
      btn.addEventListener('click', () => {
        (window.BC?.ensureRoute?.('hub') || Promise.resolve()).then(() => {
          const hub = window.BC?.getModule?.('hub');
          if (hub?.openCompany) hub.openCompany(sym);
          else window.BCHub?.open?.('hub');
        });
      });
    });

    body.querySelectorAll('[data-rd-preview]').forEach(btn => {
      btn.addEventListener('click', () => {
        const url = safeSummaryRawUrl(btn.dataset.rdPreview || '');
        if (!url) return;
        if (previewExpanded.has(url)) {
          previewExpanded.delete(url);
          renderDeck(currentSym);
          return;
        }
        previewExpanded.add(url);
        if (!summaryTextCache.has(url)) ensureConcallSummary(url, true);
        renderDeck(currentSym);
      });
    });

    body.querySelectorAll('[data-rd-retry]').forEach(btn => {
      btn.addEventListener('click', () => {
        const url = safeSummaryRawUrl(btn.dataset.rdRetry || '');
        if (!url) return;
        ensureConcallSummary(url, true);
        renderDeck(currentSym);
      });
    });
  }

  $('rdToggleBtn')?.addEventListener('click', () => {
    isOpen = !isOpen;
    savePref(PREF_OPEN, isOpen ? '1' : '0');
    host.dataset.collapsed = isOpen ? '0' : '1';
    const btn = $('rdToggleBtn');
    if (btn) {
      btn.textContent = isOpen ? 'Collapse' : 'Expand';
      btn.setAttribute('aria-expanded', String(isOpen));
    }
    if (isOpen) {
      loadFeedsOnce();
      renderDeck(currentSym || getSelectedSymbol());
    }
  });

  $('rdLoadBtn')?.addEventListener('click', () => loadFeedsOnce());

  // Lazy-load external feeds only when the expanded Research Deck actually scrolls near view.
  if (isOpen && typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        io.disconnect();
        if (isOpen) loadFeedsOnce();
      }
    }, { rootMargin: '180px 0px' });
    io.observe(host);
  }

  function syncSymbol() {
    const sym = getSelectedSymbol();
    if (sym === lastRenderedSym && sym === currentSym) return;
    renderEpoch++;
    renderDeck(sym);
  }

  const symEl = $('rightSymbol');
  if (symEl && typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncSymbol).observe(symEl, { childList: true, characterData: true, subtree: true });
  }
  function getSnapshotData(symOverride) {
    const sym = String(symOverride || currentSym || getSelectedSymbol() || '').trim().toUpperCase();
    if (!sym || /^DEMO-/i.test(sym)) return null;
    const mc = window.__bcMc?.mc || null;
    const mcDate = window.__bcMc?.date || '';
    const mRow = mc?.m?.[sym] || null;
    const masterRow = companyMaster?.get(sym) || null;
    const taxInfo = window.BCGroups?.resolveTaxonomy?.(sym, null, mRow) || null;
    const stmt = liveFund?.statements?.[sym] || null;
    const qRows = dedupeQuarters(stmt, liveFund?.q?.[sym], mc?.q?.[sym]);
    const qMetrics = computeQuarterlyMetrics(qRows, 12);
    const hRows = dedupeHoldings([...(Array.isArray(liveFund?.h?.[sym]) ? liveFund.h[sym] : []), ...(Array.isArray(mc?.h?.[sym]) ? mc.h[sym] : [])]);
    const pledgeRow = mc?.pledge?.[sym] || liveFund?.pledge?.[sym] || null;
    const chips = computeOwnershipSignals(hRows, pledgeRow);
    const storyRec = window.businessStoryEngine?.records?.get?.(sym) || null;
    const savedRes = getSavedResearch(sym);
    const calls = concallIdx?.companies?.[sym] || [];
    const digest = hydrateDigest(extractConcallDigest(calls, concallIdx?.rev || ''));
    const crumbs = [
      taxInfo?.sector && taxInfo.sector !== 'Unknown sector' ? taxInfo.sector : (masterRow?.sector || ''),
      taxInfo?.group && taxInfo.group !== 'Unclassified Group' ? taxInfo.group : (masterRow?.group || ''),
      masterRow?.sub_industry || '',
    ].filter((v, i, a) => v && a.indexOf(v) === i);
    const kpis = [
      ['MCAP', Number.isFinite(num(mRow?.[1])) ? fmtCr(num(mRow[1])) : '—'],
      ['P/E', Number.isFinite(num(mRow?.[2])) ? fmt(num(mRow[2]), 1) + '×' : '—'],
      ['P/B', Number.isFinite(num(mRow?.[3])) ? fmt(num(mRow[3]), 1) + '×' : '—'],
      ['ROE', Number.isFinite(num(mRow?.[5])) ? fmt(num(mRow[5]), 1) + '%' : '—'],
      ['ROCE', Number.isFinite(num(mRow?.[6])) ? fmt(num(mRow[6]), 1) + '%' : '—'],
      ['D/E', Number.isFinite(num(mRow?.[7])) ? fmt(num(mRow[7]), 2) : '—'],
    ];
    const desc = storyRec?.description || storyRec?.story || savedRes?.story || savedRes?.thesis || savedRes?.notes || '';
    return {
      symbol: sym,
      companyName: mRow?.[0] || masterRow?.company_name || sym,
      crumbs,
      mcDate: mRow ? (mcDate ? `Ratios as of ${mcDate}` : 'Baseline ratios') : (feedsState === 'loading' ? 'Loading ratios…' : 'Ratios unavailable'),
      hasRatios: Boolean(mRow),
      kpis,
      desc: String(desc || '').trim(),
      stmtBasis: stmt?.reporting_basis ? String(stmt.reporting_basis) : (liveFund ? 'XBRL / Baseline' : ''),
      qMetrics,
      hRows: hRows.slice(0, 4).reverse(),
      totalHoldings: hRows.length,
      chips,
      digest,
      feedsLoaded,
      feedsState,
    };
  }

  window.BCResearchDeck = {
    getSnapshotData,
    ensureFeeds: loadFeedsOnce,
    ensureConcallSummary,
    isLoaded: () => feedsLoaded,
    formatPeriodShort,
    fmtCr,
    fmtEps,
    fmtSigned,
    fmt,
  };

  window.addEventListener('bc-baseline-loaded', () => renderDeck(currentSym || getSelectedSymbol()));
  window.addEventListener('load', () => setTimeout(syncSymbol, 120));
  syncSymbol();
})();
