/* Institutional Overview Workspace (#today): Market Tape, Shortlists, Watchlist, Sectors & Health */
(() => {
  'use strict';
  const BC = window.BC;
  let picksData = null;
  let healthData = null;
  let loadErr = '';
  let loading = false;
  const WF_KEY = 't1-today-wf-v1';
  const savedWf = (() => { try { const v = localStorage.getItem(WF_KEY); return ['morning', 'market', 'evening'].includes(v) ? v : 'evening'; } catch { return 'evening'; } })();
  const ui = { workflow: savedWf, shortlistTab: 'tech', bulkSubTab: 'net', queueTab: 'emerging', sectorTab: 'improving' };

  const STOP_TICKERS = new Set([
    'SYMBOL', 'SYMBOLS', 'INSTRUMENT', 'TICKER', 'TICKERS', 'TRADING', 'TRADINGSYMBOL',
    'QTY', 'QUANTITY', 'TOTAL', 'NIL', 'NA', 'EQ', 'BE', 'BZ', 'NSE', 'BSE', 'ISIN',
    'HOLDINGS', 'PORTFOLIO', 'NAME', 'STOCK', 'DATE', 'PRICE', 'LTP', 'VALUE', 'PNL',
    'AVG', 'COST', 'SERIES', 'BUY', 'SELL', 'CODE', 'SCRIP', 'CHANGE', 'PCT', 'CUR', 'NET',
    'CLOSE', 'OPEN', 'HIGH', 'LOW', 'VOLUME', 'MARKET', 'CAP', 'STATUS', 'TYPE', 'NOTES',
  ]);
  const CURRENT_PLAN_PATH = (typeof location !== 'undefined' && location?.pathname ? location.pathname : '/t1/').replace(/index\.html$/, '');
  const BACKUP_SCHEMA = 't1-workspace-backup-v1';
  const BACKUP_KEYS = Object.freeze([
    'breakouts-watchlist-v1',
    'breakouts-research-v1',
    'breakouts-portfolios-v2',
    'breakouts-portfolio-v1',
    'breakouts-custom-screens-v1',
    'breakouts-alerts-v1',
    'breakouts-alert-history-v1',
    'breakouts-swing-trials-v1',
    'breakouts-theme-v1',
    'bcl-log-scale-v1',
    't1-swing-board-v1',
    't1-today-wf-v1',
    'bc-catalysts-manual-v1',
    'bc-catalysts-notes-v1',
    'bc-catalysts-last-visit-v1',
    `breakouts-swing-v1:${CURRENT_PLAN_PATH}plans-actual`,
  ]);
  const BACKUP_KEY_SET = new Set(BACKUP_KEYS);
  const BACKUP_EXCLUDED = Object.freeze([
    'IndexedDB EOD chart price cache (auto-refreshed from NSE/GitHub)',
    'IndexedDB tradebook broker fills & tags (export via Journal CSV)',
    'Delayed quote cache & market snapshot caches',
  ]);
  function isBackupKey(k) {
    const key = String(k || '');
    return BACKUP_KEY_SET.has(key);
  }
  function isCrossProjectPlanKey(k) {
    const key = String(k || '');
    return key.startsWith('breakouts-swing-v1:') && key.endsWith('plans-actual') && !BACKUP_KEY_SET.has(key);
  }
  function splitCsvLine(line) {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if ((ch === ',' || ch === '\t') && !inQ) {
        out.push(cur.trim()); cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }
  function normalizeTickerToken(raw) {
    let s = String(raw || '').trim().toUpperCase();
    s = s.replace(/^["']+|["']+$/g, '').replace(/^(?:NSE|BSE):/, '').replace(/\.(?:NS|BO)$/, '').replace(/-(?:EQ|BE|BZ|BL|IL)$/, '').trim();
    if (!s || s.length > 25 || !/^[A-Z0-9&_.-]+$/.test(s) || !/[A-Z]/.test(s)) return '';
    if (STOP_TICKERS.has(s) || /-RE\d*$/.test(s)) return '';
    return s;
  }
  function parseWatchlistInput(text, limit = 250) {
    const raw = String(text || '').replace(/^\uFEFF/, '');
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) return [];
    const seen = new Set(), out = [];
    const pushSym = cand => {
      const sym = normalizeTickerToken(cand);
      if (!sym || seen.has(sym) || out.length >= limit) return;
      seen.add(sym); out.push(sym);
    };
    const first = lines[0];
    if (lines.length >= 2 && /[,\t]/.test(first)) {
      const headers = splitCsvLine(first).map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
      const prio = ['trading symbol', 'tradingsymbol', 'symbol', 'nse code', 'instrument', 'ticker', 'scrip', 'stock symbol', 'stock name'];
      let colIdx = -1;
      for (const target of prio) {
        colIdx = headers.findIndex(h => h === target || h.startsWith(target + ' ') || (target !== 'stock name' && h.includes(target)));
        if (colIdx >= 0) break;
      }
      if (colIdx >= 0) {
        for (let i = 1; i < lines.length; i++) {
          const cols = splitCsvLine(lines[i]);
          const cell = cols[colIdx] || '';
          if (!cell || /\s{2,}/.test(cell)) continue;
          if (headers[colIdx] === 'stock name' && /\s/.test(cell)) continue;
          pushSym(cell);
        }
        if (out.length) return out;
      }
    }
    for (const token of raw.split(/[\s,;|\t]+/)) pushSym(token);
    return out;
  }
  window.__t1TodayTools = { parseWatchlistInput, isBackupKey };

  function ensureTdDialog() {
    let d = document.getElementById('tdToolsDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'tdToolsDialog';
      d.className = 'sd-dialog';
      d.style.width = 'min(560px, 94vw)';
      d.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px"><h3 id="tdToolsTitle" style="margin:0;font-size:15px"></h3><button type="button" class="bc-btn sm" id="tdToolsClose">Close ×</button></div><div id="tdToolsBody"></div>`;
      document.body.appendChild(d);
      d.querySelector('#tdToolsClose').onclick = () => d.close();
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }
    return d;
  }

  function openImportDialog(host) {
    const d = ensureTdDialog();
    d.querySelector('#tdToolsTitle').textContent = 'Import Broker Holdings / Watchlist CSV';
    d.querySelector('#tdToolsBody').innerHTML = `
      <p class="td-meta" style="margin-top:0">Upload a Zerodha Kite, Groww, or Upstox CSV, or paste NSE tickers (e.g. <code>TCS, INFY.NS, HDFCBANK-EQ</code>).</p>
      <input type="file" id="tdImpFile" accept=".csv,.txt,text/csv,text/plain" style="margin-bottom:8px;font-size:12px">
      <textarea id="tdImpText" class="bc-input" rows="5" style="width:100%;height:auto;padding:8px" placeholder="Paste tickers or CSV rows here…"></textarea>
      <div id="tdImpPrev" class="td-meta" style="margin-top:8px">No symbols parsed yet.</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button type="button" class="bc-btn primary" id="tdImpApply" disabled>Star All (0)</button>
      </div>
      <div id="tdImpStatus" class="td-meta" style="margin-top:6px"></div>`;
    let parsed = [];
    const refresh = () => {
      parsed = parseWatchlistInput(d.querySelector('#tdImpText').value);
      const btn = d.querySelector('#tdImpApply');
      btn.textContent = `Star All (${parsed.length})`;
      btn.disabled = !parsed.length;
      d.querySelector('#tdImpPrev').innerHTML = parsed.length
        ? `<strong>${parsed.length}</strong> ticker(s): ${parsed.slice(0, 40).map(s => `<span class="bc-pill" style="margin:2px">${BC.esc(s)}</span>`).join('')}${parsed.length > 40 ? ` +${parsed.length - 40} more` : ''}`
        : 'No valid NSE tickers detected.';
    };
    d.querySelector('#tdImpText').addEventListener('input', refresh);
    d.querySelector('#tdImpFile').addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f || f.size > 2 * 1024 * 1024) return;
      d.querySelector('#tdImpText').value = await f.text();
      refresh();
    });
    d.querySelector('#tdImpApply').addEventListener('click', () => {
      let ok = 0;
      for (const s of parsed) if (BC.addToWatchlist?.(s, true)) ok++;
      d.querySelector('#tdImpStatus').textContent = `Starred ${ok} ticker(s) into your active Watchlist.`;
      BC.toast?.(`Imported ${ok} symbol(s)`);
      if (host && window.BCHub?.current?.() === 'today') render(host);
    });
    if (!d.open) d.showModal();
  }

  function inspectBackupPayload(parsed, storage = localStorage) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid backup JSON (expected object payload)');
    }
    if (parsed.schema !== BACKUP_SCHEMA) {
      throw new Error(`Unsupported backup schema (${String(parsed.schema || 'missing')}); expected ${BACKUP_SCHEMA}`);
    }
    if (!parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
      throw new Error('Invalid backup JSON (missing keys object)');
    }
    const entries = [];
    const skippedKeys = [];
    const rejectedKeys = [];
    let newCount = 0;
    let replacedCount = 0;
    let unchangedCount = 0;
    for (const [k, v] of Object.entries(parsed.keys)) {
      if (v === undefined) { skippedKeys.push(k); continue; }
      if (isCrossProjectPlanKey(k)) { rejectedKeys.push(k); continue; }
      if (!isBackupKey(k)) { skippedKeys.push(k); continue; }
      const rawNext = typeof v === 'string' ? v : JSON.stringify(v);
      const rawPrev = storage.getItem(k);
      if (rawPrev === null || rawPrev === undefined) newCount++;
      else if (rawPrev === rawNext) unchangedCount++;
      else replacedCount++;
      entries.push([k, rawNext, rawPrev ?? null]);
    }
    return {
      entries,
      preview: { newCount, replacedCount, unchangedCount, skippedKeys, rejectedKeys },
    };
  }

  function restoreBackupPayload(parsed, storage = localStorage) {
    const { entries, preview } = inspectBackupPayload(parsed, storage);
    if (!entries.length) {
      const msg = preview.rejectedKeys.length
        ? `Backup rejected (${preview.rejectedKeys.join(', ')}) — cross-project path or unrecognized keys only`
        : 'Backup contains no recognized workspace sections';
      throw new Error(msg);
    }
    const snapshotPrev = entries.map(([k, , prev]) => [k, prev]);
    const modified = [];
    try {
      for (const [k, rawNext, rawPrev] of entries) {
        if (rawPrev === rawNext) continue;
        storage.setItem(k, rawNext);
        modified.push(k);
        if (storage.getItem(k) !== rawNext) {
          throw new Error(`readback mismatch on ${k}`);
        }
      }
      return modified.length;
    } catch (err) {
      const reason = err?.message || 'storage write failed';
      // Reverse-order compensating writes (localStorage is NOT transactional).
      const rollbackErrors = [];
      for (let i = modified.length - 1; i >= 0; i--) {
        const k = modified[i];
        const prev = snapshotPrev.find(([sk]) => sk === k)?.[1];
        try {
          if (prev === null || prev === undefined) storage.removeItem?.(k);
          else storage.setItem(k, prev);
        } catch (rbErr) {
          rollbackErrors.push(`${k}: ${rbErr?.message || 'rollback write failed'}`);
        }
      }
      // Strictly verify EVERY touched key against its original bytes/absence before claiming intact.
      const differingKeys = [];
      for (const [k, prev] of snapshotPrev) {
        let cur = null;
        try { cur = storage.getItem(k) ?? null; } catch { differingKeys.push(k); continue; }
        if (cur !== prev) differingKeys.push(k);
      }
      if (differingKeys.length > 0) {
        const partialErr = new Error(
          `PARTIAL RECOVERY WARNING (${reason}) — rollback could NOT restore: ${differingKeys.join(', ')}. Export current state before reloading.`
        );
        partialErr.recovery = { status: 'partial_recovery', verified: false, modifiedKeys: modified, differingKeys, rollbackErrors, preview };
        throw partialErr;
      }
      const rbErr = new Error(`Restore rolled back (${reason}) — all ${snapshotPrev.length} checked key(s) verified equal to original.`);
      rbErr.recovery = { status: 'rolled_back', verified: true, modifiedKeys: modified, differingKeys: [], rollbackErrors, preview };
      throw rbErr;
    }
  }
  window.__t1TodayTools.restoreBackupPayload = restoreBackupPayload;
  window.__t1TodayTools.inspectBackupPayload = inspectBackupPayload;
  window.__t1TodayTools.BACKUP_INVENTORY = { schema: BACKUP_SCHEMA, included: [...BACKUP_KEYS], excluded: [...BACKUP_EXCLUDED] };

  function openBackupDialog(host) {
    let count = 0;
    let lastBackup = '';
    try {
      for (let i = 0; i < localStorage.length; i++) if (isBackupKey(localStorage.key(i))) count++;
      lastBackup = localStorage.getItem('t1-last-backup-v1') || '';
    } catch {}
    const d = ensureTdDialog();
    d.querySelector('#tdToolsTitle').textContent = 'Local Workspace Backup & Restore';
    d.querySelector('#tdToolsBody').innerHTML = `
      <p class="td-meta" style="margin-top:0">Offline JSON backup covering <strong>${count}</strong> local browser section(s) on this app path. Schema: <code>${BACKUP_SCHEMA}</code>${lastBackup ? ` · Last export: <strong>${BC.esc(lastBackup.slice(0, 16).replace('T', ' '))} UTC</strong>` : ''}.</p>
      <p class="td-meta" style="margin-top:-4px"><strong>Not included:</strong> ${BC.esc(BACKUP_EXCLUDED.join(' · '))}.</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px">
        <button type="button" class="bc-btn primary" id="tdBkDownBtn">Download JSON Backup</button>
        <label class="bc-btn" style="cursor:pointer">Restore JSON<input type="file" id="tdBkFile" accept=".json,application/json" hidden></label>
      </div>
      <div id="tdBkStatus" class="td-meta" style="margin-top:10px"></div>`;
    d.querySelector('#tdBkDownBtn').addEventListener('click', () => {
      const keys = {};
      try {
        for (const k of BACKUP_KEYS) {
          const raw = localStorage.getItem(k);
          if (raw === null) continue;
          try { keys[k] = JSON.parse(raw); } catch { keys[k] = raw; }
        }
      } catch {}
      const exportedAt = new Date().toISOString();
      const payload = { schema: BACKUP_SCHEMA, exportedAt, excluded: [...BACKUP_EXCLUDED], keys };
      const fname = `t1-workspace-backup-${exportedAt.slice(0, 10)}.json`;
      if (typeof BC.downloadFile === 'function') {
        BC.downloadFile(fname, JSON.stringify(payload, null, 2), 'application/json');
      } else {
        const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      try { localStorage.setItem('t1-last-backup-v1', exportedAt); } catch {}
      d.querySelector('#tdBkStatus').textContent = `Downloaded ${Object.keys(keys).length} local section(s). IndexedDB caches excluded.`;
    });
    d.querySelector('#tdBkFile').addEventListener('change', async e => {
      const st = d.querySelector('#tdBkStatus');
      const f = e.target.files?.[0];
      if (!f || f.size > 5 * 1024 * 1024) { st.textContent = 'Select a JSON file under 5 MB.'; return; }
      try {
        const parsed = JSON.parse(await f.text());
        const { preview } = inspectBackupPayload(parsed, localStorage);
        const restored = restoreBackupPayload(parsed, localStorage);
        st.textContent = `Restored ${restored} changed section(s) (new: ${preview.newCount}, replaced: ${preview.replacedCount}, unchanged: ${preview.unchangedCount}${preview.rejectedKeys.length ? `, rejected: ${preview.rejectedKeys.length}` : ''}). Reload page to apply all views.`;
        window.BCHub?.updateBadge?.();
        if (host && window.BCHub?.current?.() === 'today') render(host);
      } catch (err) {
        st.textContent = `Restore failed: ${err.message || 'invalid JSON'}`;
      }
    });
    if (!d.open) d.showModal();
  }

  let lastMh = null;
  let indexArchive = null;
  async function loadAll(host) {
    if (loading) return;
    loading = true;
    try {
      const reqs = [
        fetch('./data/daily_picks.json', { cache: 'no-store' }),
        fetch('./alpha/reports/data_health.json', { cache: 'no-store' }),
        fetch('./eod/market-health.json', { cache: 'no-store' }),
        fetch('./eod/nifty500.json', { cache: 'no-cache', signal: AbortSignal.timeout?.(6500) }),
        BC.loadScanSnapshot ? BC.loadScanSnapshot() : Promise.resolve(null),
      ];
      const needGroups = !window.BCGroupsServer;
      if (needGroups) reqs.push(fetch('./eod/groups.json', { cache: 'no-store' }));
      const [pRes, hRes, mhRes, indexRes, , gRes] = await Promise.allSettled(reqs);
      indexArchive = indexRes.status === 'fulfilled' && indexRes.value.ok
        ? await indexRes.value.json().catch(() => null) : null;
      if (pRes.status === 'fulfilled' && pRes.value.ok) {
        try {
          picksData = await pRes.value.json();
          window.BCRegime?.setPrimaryFromPicks?.(picksData);
          loadErr = '';
        } catch { loadErr = 'Invalid daily_picks JSON'; }
      } else {
        loadErr = pRes.status === 'fulfilled' ? ('HTTP ' + pRes.value.status) : (pRes.reason?.message || 'Unavailable');
      }
      if (hRes.status === 'fulfilled' && hRes.value.ok) {
        try { healthData = await hRes.value.json(); } catch {}
      }
      if (mhRes.status === 'fulfilled' && mhRes.value.ok) {
        try {
          lastMh = await mhRes.value.json();
          window.BCRegime?.setSupportingHealth?.(lastMh);
          window.BCLive?.setClosingIndices?.(lastMh.latest, lastMh.closingIndices);
        } catch {}
      }
      if (gRes && gRes.status === 'fulfilled' && gRes.value.ok) {
        let j = null; try { j = await gRes.value.json(); } catch {}
        if (j && j.schema === 1 && Array.isArray(j.sectors)) {
          const stockBySym = new Map((j.matrix?.stocks || []).map(s => [s.symbol, { ...s, p30: j.sparks?.[s.symbol] || null }]));
          const hyd = arr => (arr || []).map(b => ({ ...b, members: Array.isArray(b.members) ? b.members : (b.memberSyms || []).map(sym => stockBySym.get(sym)).filter(Boolean) }));
          window.BCGroupsServer = { ...j, groups: hyd(j.groups), sectors: hyd(j.sectors), matrix: { ...j.matrix, stocks: [...stockBySym.values()] } };
          window.dispatchEvent(new CustomEvent('bc-groups-ready', { detail: { latest: j.latest, version: j.version } }));
        }
      }
    } finally {
      loading = false;
      if (window.BCHub?.current() === 'today') render(host);
    }
  }

  const toNum = v => (v !== null && v !== undefined && typeof v !== 'boolean' && String(v).trim() !== '' && Number.isFinite(Number(v))) ? Number(v) : null;

  function renderAnalogueLine(ev, base20, regBase20, ci95, liftPp) {
    if (!ev || !ev.n) return '<div class="td-meta">Pre-2024 analogue: insufficient sample (&lt;25 clean obs).</div>';
    const refBase = toNum(regBase20) ?? base20;
    const ciTxt = Array.isArray(ci95) && ci95.length === 2 ? ` [95% CI ${BC.fmt(ci95[0], 1)}–${BC.fmt(ci95[1], 1)}%]` : '';
    const liftNum = toNum(liftPp);
    const liftTxt = liftNum !== null
      ? ` <span class="${liftNum >= 0 ? 'bc-pos' : 'bc-neg'}">(${BC.fmtSigned(liftNum, 1, ' pp')} vs regime base)</span>`
      : '';
    return `<div class="td-dna">
      <strong>Pre-2024 DNA</strong> <code>${BC.esc(ev.bucket)}</code> (n=${ev.n}, ${BC.esc(ev.match_level)}):
      +20% / 60d <strong>${BC.fmt(ev.hit_20_60d, 1)}%</strong>${ciTxt}${refBase != null ? ` (base ${BC.fmt(refBase, 1)}%)` : ''}${liftTxt}
      · +50% / 120d <strong>${BC.fmt(ev.hit_50_120d, 1)}%</strong>
      · Med 60d <strong class="${BC.clsSign(ev.med_ret_60d)}">${BC.fmtSigned(ev.med_ret_60d, 1, '%')}</strong>
      · Med MAE <strong class="bc-neg">${BC.fmt(ev.med_mae_60d, 1)}%</strong>
      ${ev.fail_5d_pct != null ? `· 5D fail <strong>${BC.fmt(ev.fail_5d_pct, 1)}%</strong>` : ''}
    </div>`;
  }

  function renderTechRow(p) {
    const setupText = (p.primary_setup || '').replace(/_/g, ' ');
    const score = toNum(p.quality_score ?? p.rank_components?.quality_score);
    const scoreTone = score === null ? 'neutral' : score >= 80 ? 'strong' : score >= 68 ? 'balanced' : 'cautious';
    const scoreBreakdown = p.score_breakdown || p.rank_components?.score_breakdown || {};
    const closeNum = toNum(p.close), stopNum = toNum(p.stop_ref), pivNum = toNum(p.pivot);
    const closeRisk = toNum(p.risk_from_close_pct)
      ?? (closeNum > 0 && stopNum > 0 && stopNum < closeNum ? ((closeNum - stopNum) / closeNum) * 100 : null);
    const pivotRisk = toNum(p.risk_from_pivot_pct)
      ?? (pivNum > 0 && stopNum > 0 && stopNum < pivNum ? ((pivNum - stopNum) / pivNum) * 100 : null);
    const liftVal = toNum(p.analogue_vs_regime_pp);
    const evAdj = toNum(scoreBreakdown.evidence_adjustment);
    return `<article class="td-dossier td-opportunity">
      <div class="td-opportunity-top">
        <div class="td-opportunity-identity">
          <div class="td-symbol-line">
            <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
            <span class="bc-pill info">${BC.esc(setupText)}</span>
            <span class="bc-pill pos">${BC.esc(p.lifecycle || 'Technical')}</span>
            ${liftVal !== null ? `<span class="bc-pill ${liftVal >= 0 ? 'pos' : 'neg'}">${BC.fmtSigned(liftVal, 1, ' pp')} vs base</span>` : ''}
            ${BC.formatDealBadge(BC.getDealSummary?.(p.symbol, 30), true)}
          </div>
          <div class="td-opportunity-why">${BC.esc(p.why_now || p.why || '')}</div>
        </div>
        <div class="td-opportunity-score">
          <small>SETUP QUALITY</small>
          <strong>${score === null ? '—' : score.toFixed(1)}</strong>
          <span>${scoreTone === 'strong' ? 'Strong' : scoreTone === 'balanced' ? 'Developing' : scoreTone === 'cautious' ? 'Selective' : 'Not scored'}</span>
        </div>
      </div>
      <div class="td-opportunity-price">
        <strong>₹${BC.fmt(p.close, 2)}</strong>
        <span class="${BC.clsSign(p.chg1d)}">${BC.fmtSigned(p.chg1d, 2, '%')} today</span>
        <span>RS ${BC.fmt(p.rs_pct, 0)}</span>
        <span>Pivot ₹${BC.fmt(p.pivot, 2)}</span>
        <span>Close risk ${closeRisk !== null ? BC.fmt(closeRisk, 2) + '%' : '—'}</span>
        ${pivotRisk !== null ? `<span>Pivot-breakout risk ${BC.fmt(pivotRisk, 2)}%</span>` : ''}
      </div>
      <div class="td-opportunity-reason"><strong>Why it is on the list</strong><span>${BC.esc(p.why || '')}</span></div>
      <div class="td-opportunity-foot">
        <span><b>Invalidation:</b> ${BC.esc(p.invalidation || 'Not supplied')}</span>
        <details class="td-opportunity-details">
          <summary>Evidence &amp; full metrics</summary>
          <div class="td-stats">
            <span>10D range <strong>${BC.fmt(p.rng10_pct, 1)}%</strong></span>
            <span>20D turnover <strong>₹${BC.fmt(p.aturn20_cr, 1)} cr</strong></span>
            <span>Relative volume <strong>${BC.fmt(p.rvol_x, 2)}×</strong></span>
            <span>Delivery <strong>${BC.fmt(p.deliv20_pct, 1)}%</strong></span>
            <span>Delivery Δ <strong>${BC.fmtSigned(p.deliv_delta_pp, 1, ' pp')}</strong></span>
            <span>21D return <strong>${BC.fmtSigned(p.ret21_pct, 1, '%')}</strong></span>
            <span>63D return <strong>${BC.fmtSigned(p.ret63_pct, 1, '%')}</strong></span>
            <span>Confidence <strong>${BC.esc(p.evidence_confidence || '—')}</strong></span>
          </div>
          ${Object.keys(scoreBreakdown).length ? `<div class="td-score-breakdown"><b>Score components (0–100 inputs; risk penalty &amp; evidence adjustment shown)</b><span>Setup ${BC.fmt(scoreBreakdown.setup, 0)} · Trend ${BC.fmt(scoreBreakdown.trend, 0)} · Momentum ${BC.fmt(scoreBreakdown.momentum, 0)} · Contraction ${BC.fmt(scoreBreakdown.contraction, 0)} · Participation ${BC.fmt(scoreBreakdown.participation, 0)} · Liquidity ${BC.fmt(scoreBreakdown.liquidity, 0)} · Risk −${BC.fmt(scoreBreakdown.risk_penalty, 0)}${evAdj !== null ? ` · Evidence ${BC.fmtSigned(evAdj, 1)}` : ''}</span></div>` : ''}
          ${renderAnalogueLine(p.historical_evidence, p.base_rate_60d_20pct, p.base_rate_regime_20_60d, p.analogue_ci95_20_60d, liftVal)}
          <p class="td-risk"><strong>Risk flags:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
          ${Array.isArray(p.missing_data) && p.missing_data.length ? `<p class="td-meta"><strong>Missing inputs:</strong> ${BC.esc(p.missing_data.join(' · '))}</p>` : ''}
        </details>
      </div>
    </article>`;
  }

  function renderFundRow(p) {
    const cats = (p.catalysts || []).map(c => {
      const label = `${c.date}: ${c.summary}`;
      const safeHref = typeof c.url === 'string' && /^https?:\/\//i.test(c.url) ? c.url : '';
      return safeHref
        ? `<a href="${BC.esc(safeHref)}" target="_blank" rel="noopener noreferrer" class="td-link">${BC.esc(label)} ↗</a>`
        : `<span>${BC.esc(label)}</span>`;
    }).join('');
    return `<article class="td-dossier">
      <div class="td-card-head">
        <div class="bc-controls">
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="bc-panel-meta">${BC.esc(p.name || '')}</span>
          ${p.turnaround ? '<span class="bc-pill warn">Turnaround</span>' : ''}
          ${BC.formatDealBadge(BC.getDealSummary?.(p.symbol, 30), true)}
        </div>
        <div class="td-price">
          <strong>${p.close != null ? '₹' + BC.fmt(p.close, 2) : '₹' + BC.fmt(p.mcap_cr, 0) + ' cr'}</strong>
          <span>${p.close != null ? (p.mcap_cr != null ? 'Market cap ₹' + BC.fmt(p.mcap_cr, 0) + ' cr' : 'Market cap unavailable from validated feed') : BC.esc(p.cap_tier || '')}</span>
        </div>
      </div>
      <div class="td-stats">
        <span>Qtr <strong>${BC.esc(p.quarter_end)}</strong></span>
        <span>Sales YoY <strong class="${BC.clsSign(p.sales_yoy_pct)}">${BC.fmtSigned(p.sales_yoy_pct, 1, '%')}</strong></span>
        <span>PAT YoY <strong class="${BC.clsSign(p.pat_yoy_pct)}">${p.turnaround ? 'Swing +' : BC.fmtSigned(p.pat_yoy_pct, 1, '%')}</strong></span>
        ${p.roce_pct != null ? `<span>ROCE <strong>${BC.fmt(p.roce_pct, 1)}%</strong></span>` : ''}
        ${p.roe_pct != null ? `<span>ROE <strong>${BC.fmt(p.roe_pct, 1)}%</strong></span>` : ''}
        ${p.pe != null ? `<span>P/E <strong>${BC.fmt(p.pe, 1)}×</strong></span>` : ''}
        ${p.de != null ? `<span>D/E <strong>${BC.fmt(p.de, 2)}×</strong></span>` : ''}
        ${p.inst_qoq_pp != null ? `<span>FII+DII Δ <strong>${BC.fmtSigned(p.inst_qoq_pp, 2, ' pp')}</strong></span>` : ''}
      </div>
      <p class="td-text"><strong>Why:</strong> ${BC.esc(p.why)} <strong>What changed:</strong> ${BC.esc(p.what_changed)}</p>
      ${cats ? `<div class="td-cats"><strong>Filings:</strong> ${cats}</div>` : ''}
      <p class="td-risk"><strong>Risks:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
      <p class="td-meta"><strong>Invalidation:</strong> ${BC.esc(p.invalidation)} · NSE filing ${BC.esc(p.mc_date || '')}</p>
    </article>`;
  }

  function renderConfRow(p) {
    return `<article class="td-dossier">
      <div class="td-card-head">
        <div class="bc-controls">
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="bc-pill pos">Confluence</span>
          <span class="bc-pill info">${BC.esc((p.primary_setup || '').replace(/_/g, ' '))}</span>
          ${BC.formatDealBadge(BC.getDealSummary?.(p.symbol, 30), true)}
        </div>
        <div class="td-price">
          <strong>₹${BC.fmt(p.close, 2)}</strong>
          <span class="${BC.clsSign(p.chg1d)}">${BC.fmtSigned(p.chg1d, 2, '%')}</span>
        </div>
      </div>
      <div class="td-stats">
        <span>RS <strong>${BC.fmt(p.rs_pct, 0)}</strong></span>
        <span>Sales YoY <strong class="bc-pos">${BC.fmtSigned(p.sales_yoy_pct, 1, '%')}</strong></span>
        <span>PAT YoY <strong class="bc-pos">${p.pat_yoy_pct != null ? BC.fmtSigned(p.pat_yoy_pct, 1, '%') : 'Turnaround'}</strong></span>
        <span>Stop <strong>₹${BC.fmt(p.stop_ref, 2)}</strong> (-${BC.fmt(p.risk_pct, 1)}%)</span>
      </div>
      <p class="td-text"><strong>Why:</strong> ${BC.esc(p.why)} <strong>Why now:</strong> ${BC.esc(p.why_now)}</p>
      ${renderAnalogueLine(p.historical_evidence, null)}
      <p class="td-risk"><strong>Risks:</strong> ${BC.esc((p.risks || []).join(' · '))}</p>
      <p class="td-meta"><strong>Invalidation:</strong> ${BC.esc(p.invalidation)}</p>
    </article>`;
  }

  function render(host) {
    BC.loadLiveDeals?.();
    if (!picksData && !loadErr) {
      host.innerHTML = `<div class="bc-page">
        <div class="bc-page-head co-header"><h1>Market overview</h1></div>
        <div class="co-market" role="status" aria-label="Loading market overview">
          <section class="bc-skel" style="height:340px"></section>
          <section class="bc-skel" style="height:340px"></section>
        </div>
      </div>`;
      loadAll(host);
      return;
    }

    const actions = `<div class="bc-head-actions">
      <button type="button" class="bc-btn" id="tdRefreshBtn" aria-label="Refresh overview" title="Refresh overview">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1.4 7M20 4v6h-6"/></svg>
      </button>
      <button type="button" class="bc-btn" id="tdOpenBriefing">Daily Briefing</button>
      <button type="button" class="bc-btn" id="tdOpenChart">Chart</button>
      <button type="button" class="bc-btn primary" id="tdOpenRadar">Open radar
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
      </button>
    </div>`;

    if (!picksData) {
      host.innerHTML = `<div class="bc-page td-page">
        <div class="bc-page-head co-header"><h1>Market overview</h1>${actions}</div>
        <div class="co-market"></div>
        <div id="t1SwingBoard"></div>
        <div class="bc-note warn"><strong>Automated daily picks unavailable (${BC.esc(loadErr)}).</strong> Zero synthetic placeholder picks are shown. Daily selections refresh automatically after market hours. Browse Chart, Radar, Markets, or Research using loaded data.</div>
      </div>`;
      bindNav(host);
      return;
    }

    const d = picksData;
    const reg = d.market_regime || {};
    const isZeroCap = reg.adaptive_state === 'High-volatility instability' || (reg.exposure_cap_pct !== null && reg.exposure_cap_pct !== undefined && reg.exposure_cap_pct !== '' && Number(reg.exposure_cap_pct) === 0);
    const regCls = isZeroCap || reg.label === 'Weak' ? 'neg' : reg.label === 'Strong' || reg.label === 'EarlyRecovery' ? 'pos' : 'warn';
    const tech = d.technical_alpha || { picks: [] };
    const fund = d.fundamental_alpha || { picks: [] };
    const conf = d.high_confluence || { picks: [] };
    const emerging = d.emerging_before_breakout || [];
    const failed = d.recently_invalidated || [];
    const sec = d.sectors || { improving: [], weakening: [] };
    const hist = d.selection_history || { horizons: {}, recent: [] };
    const dh = d.data_health || {};
    // A report built before the cutoff can still say FRESH after the session rolls.
    const expected = typeof Swing !== 'undefined' ? Swing.expected() : '';
    const behind = d.session_date && d.session_date < expected;
    const dataStatus = behind && d.data_status === 'FRESH' ? 'HISTORICAL' : d.data_status;
    const isStale = dataStatus !== 'FRESH';
    const dataNote = behind
      ? 'Showing the ' + d.session_date + ' report. The ' + expected + ' report is pending.'
      : d.stale_warning || 'Latest session is stale or unavailable.';

    const snap = BC.snapshot();
    const watchSyms = [...(snap.watchlist || [])];
    const watchRows = watchSyms.map(sym => snap.metricsMap?.get(sym)).filter(Boolean);

    const cats = d.categories || {};
    const earlyList = cats.early_leaders || d.emerging_before_breakout || [];
    const boList = cats.breakout_ready || [];
    const excList = cats.exceptional_winners || [];
    const avoidList = cats.avoid_failure_risk || d.recently_invalidated || [];
    const belowBase = d.below_baseline_excluded || [];
    const dealsState = BC.getDealsState?.() || {};
    const deals30 = BC.getAllDealSummaries?.(30)?.bySym || new Map();
    const bulkList = [...deals30.values()]
      .filter(s => s && s.netCr >= 5 && s.dirBuyCount > 0)
      .sort((a, b) => b.netCr - a.netCr)
      .slice(0, 8);
    const matchedBlocks = [...deals30.values()]
      .filter(s => s && s.isMatchedBlock)
      .sort((a, b) => b.blockBuyCr - a.blockBuyCr)
      .slice(0, 8);
    const mcForBulk = BC.getMcSnapshot?.() || null;
    const evForBulk = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
    const dealsRawForBulk = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();

    BC.loadExtraCharts?.();
    const renderBulkMeta = s => {
      const m = snap.metricsMap?.get(s.symbol) || null;
      const em = !m ? BC.getExtraChartMeta?.(s.symbol) : null;
      const rf = window.BCRedFlags?.analyze && mcForBulk
        ? window.BCRedFlags.analyze(s.symbol, { mc: mcForBulk, tech: m, events: evForBulk.filter(e => e.symbol === s.symbol), deals: dealsRawForBulk.get(s.symbol) || [] })
        : null;
      const rfTag = rf && (rf.level === 'CRITICAL' || rf.level === 'ELEVATED')
        ? `<span class="bc-pill ${rf.level === 'CRITICAL' ? 'neg' : 'warn'}" title="${BC.esc((rf.flags || []).map(f => f.label).join(' · '))}">${BC.esc(rf.level === 'CRITICAL' ? 'CRIT' : 'ELEV')}</span>`
        : '';
      const pxMain = m && BC.finite(m.close) ? '₹' + BC.fmt(m.close, 2) : em && BC.finite(em.close) ? '₹' + BC.fmt(em.close, 2) : 'Tape n/a';
      const pxSub = m && BC.finite(m.change)
        ? `<span class="${BC.clsSign(m.change)}">${BC.fmtSigned(m.change, 2, '%')}</span>`
        : em && BC.finite(em.chg)
        ? `<span class="${BC.clsSign(em.chg)}">${BC.fmtSigned(em.chg, 2, '%')} · ${em.n}D</span>`
        : em ? `<span class="muted">${em.n}D new listing</span>`
        : `<span class="muted">${m ? 'EOD tape' : 'No EOD tape'}</span>`;
      const topBuyerTxt = s.topBuyer ? `${s.topBuyer} (₹${s.topBuyerCr >= 10 ? Math.round(s.topBuyerCr) : s.topBuyerCr.toFixed(1)} cr)` : 'Disclosed client';
      return { m, em, rfTag, pxMain, pxSub, topBuyerTxt };
    };
    const renderBulkRow = s => {
      const { m, em, rfTag, pxMain, pxSub, topBuyerTxt } = renderBulkMeta(s);
      const netTxt = s.netCr >= 100 ? Math.round(s.netCr).toLocaleString('en-IN') : s.netCr.toFixed(1);
      return `<article class="td-dossier">
      <div class="td-card-head">
        <div class="bc-controls">
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(s.symbol)}">${BC.esc(s.symbol)}</button>
          <span class="bc-pill pos">Net +₹${netTxt} cr</span>
          ${s.blockBuyCr > 0 ? `<span class="bc-pill info">Block ₹${s.blockBuyCr >= 10 ? Math.round(s.blockBuyCr) : s.blockBuyCr.toFixed(1)} cr</span>` : ''}
          ${rfTag}
        </div>
        <div class="td-price">
          <strong>${pxMain}</strong>
          ${pxSub}
        </div>
      </div>
      <div class="td-stats">
        <span>${em && !m ? `Sessions <strong>${em.n}D</strong>` : `RS <strong>${m?.rs ?? '—'}</strong>`}</span>
        <span>Dir. Buy <strong>₹${BC.fmt(s.dirBuyCr, 1)} cr</strong></span>
        ${s.dirSellCr > 0 ? `<span>Dir. Sell <strong class="bc-neg">₹${BC.fmt(s.dirSellCr, 1)} cr</strong></span>` : ''}
        <span>Latest buy <strong>${BC.esc(s.latestBuyDate || s.latestDate || '—')}</strong></span>
        ${s.flipCount > 0 ? `<span>Flips netted <strong>${s.flipCount}</strong></span>` : ''}
      </div>
      <p class="td-text"><strong>Top buyer:</strong> ${BC.esc(topBuyerTxt)}${s.buyers?.length > 1 ? ` · +${s.buyers.length - 1} more` : ''}</p>
      <p class="td-meta"><button type="button" class="bc-link-sym" style="font-size:11px" data-td-hub="${BC.esc(s.symbol)}">Open Research Hub →</button></p>
    </article>`;
    };
    const renderMatchedBlockRow = s => {
      const { m, em, rfTag, pxMain, pxSub, topBuyerTxt } = renderBulkMeta(s);
      const blkTxt = s.blockBuyCr >= 100 ? Math.round(s.blockBuyCr).toLocaleString('en-IN') : s.blockBuyCr.toFixed(1);
      const netAbs = Math.abs(s.netCr);
      const netLbl = netAbs < 0.05 ? 'Net ~₹0 (Matched)' : `Net ${s.netCr >= 0 ? '+' : '−'}₹${netAbs.toFixed(1)} cr`;
      return `<article class="td-dossier">
      <div class="td-card-head">
        <div class="bc-controls">
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(s.symbol)}">${BC.esc(s.symbol)}</button>
          <span class="bc-pill info">Block ₹${blkTxt} cr</span>
          <span class="bc-pill">${netLbl}</span>
          ${rfTag}
        </div>
        <div class="td-price">
          <strong>${pxMain}</strong>
          ${pxSub}
        </div>
      </div>
      <div class="td-stats">
        <span>${em && !m ? `Sessions <strong>${em.n}D</strong>` : `RS <strong>${m?.rs ?? '—'}</strong>`}</span>
        <span>Dir. Buy <strong>₹${BC.fmt(s.dirBuyCr, 1)} cr</strong></span>
        <span>Dir. Sell <strong>₹${BC.fmt(s.dirSellCr, 1)} cr</strong></span>
        <span>Latest <strong>${BC.esc(s.latestBuyDate || s.latestDate || '—')}</strong></span>
        ${s.flipCount > 0 ? `<span>Flips netted <strong>${s.flipCount}</strong></span>` : ''}
      </div>
      <p class="td-text"><strong>Top buyer:</strong> ${BC.esc(topBuyerTxt)}${s.buyers?.length > 1 ? ` · +${s.buyers.length - 1} more` : ''}</p>
      <p class="td-meta"><button type="button" class="bc-link-sym" style="font-size:11px" data-td-hub="${BC.esc(s.symbol)}">Open Research Hub →</button></p>
    </article>`;
    };

    const renderAvoidRow = p => `<article class="td-dossier">
      <div class="td-card-head">
        <div class="bc-controls">
          <button type="button" class="bc-link-sym td-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button>
          <span class="bc-pill neg">${BC.esc(p.risk_kind === 'BELOW_BASELINE_ANALOGUE' ? 'Below Baseline' : 'Failed Breakout')}</span>
          ${p.primary_setup ? `<span class="bc-pill">${BC.esc(String(p.primary_setup).replace(/_/g, ' '))}</span>` : ''}
        </div>
        <div class="td-price"><strong>₹${BC.fmt(p.close, 2)}</strong><span>RS ${BC.fmt(p.rs_pct, 0)}</span></div>
      </div>
      <p class="td-text">${BC.esc(p.reason || 'Elevated failure risk')}</p>
      ${p.lift_vs_regime_pp != null ? `<p class="td-meta">Pre-2024 +20%/60d: <strong>${BC.fmt(p.hit_20_60d, 1)}%</strong> vs ${BC.fmt(p.regime_base_20_60d, 1)}% base (<span class="bc-neg">${BC.fmtSigned(p.lift_vs_regime_pp, 1, ' pp')}</span>, n=${p.n})</p>` : ''}
    </article>`;

    const bulkToggleHtml = `<div class="bc-controls" style="margin-bottom:8px">
      <button type="button" class="bc-btn sm ${ui.bulkSubTab !== 'blocks' ? 'active' : ''}" data-bulksub="net">Net Buys (${bulkList.length})</button>
      <button type="button" class="bc-btn sm ${ui.bulkSubTab === 'blocks' ? 'active' : ''}" data-bulksub="blocks">Matched Blocks (${matchedBlocks.length})</button>
    </div>`;
    const bulkBody = ui.bulkSubTab === 'blocks'
      ? (matchedBlocks.length ? `<div class="td-dossier-list">${matchedBlocks.map(renderMatchedBlockRow).join('')}</div>` : `<div class="bc-empty">${dealsState.loaded ? 'No matched block transfers ≥ ₹25 cr (net < ₹5 cr) in the latest 30D window.' : 'Loading disclosed bulk/block deals…'}</div>`)
      : (bulkList.length ? `<div class="td-dossier-list">${bulkList.map(renderBulkRow).join('')}</div>` : `<div class="bc-empty">${dealsState.loaded ? 'No net directional bulk/block buys ≥ ₹5 cr in the latest 30D window.' : 'Loading disclosed bulk/block deals…'}</div>`);

    const shortlistBody =
      ui.shortlistTab === 'early'
        ? (earlyList.length ? `<div class="td-dossier-list">${earlyList.slice(0, 6).map(renderTechRow).join('')}</div>` : '<div class="bc-empty">No early-leader candidates qualified today.</div>')
        : ui.shortlistTab === 'breakout'
        ? (boList.length ? `<div class="td-dossier-list">${boList.slice(0, 6).map(renderTechRow).join('')}</div>` : '<div class="bc-empty">No breakout-ready bases cleared all quality gates today.</div>')
        : ui.shortlistTab === 'winners'
        ? (excList.length ? `<div class="td-dossier-list">${excList.slice(0, 6).map(renderTechRow).join('')}</div>` : '<div class="bc-empty">Zero setups met the above-baseline exceptional-winner DNA hurdle (n≥50, ≥+3 pp vs regime base).</div>')
        : ui.shortlistTab === 'avoid'
        ? (avoidList.length ? `<div class="td-dossier-list">${avoidList.slice(0, 8).map(renderAvoidRow).join('')}</div>` : '<div class="bc-empty">No failed breakouts or below-baseline holds flagged today.</div>')
        : ui.shortlistTab === 'fund'
        ? (fund.picks.length ? `<div class="td-dossier-list">${fund.picks.map(renderFundRow).join('')}</div>` : '<div class="bc-empty">No qualifying fundamental transformations in current snapshot.</div>')
        : ui.shortlistTab === 'conf'
        ? (conf.picks.length ? `<div class="td-dossier-list">${conf.picks.map(renderConfRow).join('')}</div>` : '<div class="bc-empty">Zero symbols cleared both Technical and Fundamental gates on this session.</div>')
        : ui.shortlistTab === 'bulk'
        ? `${bulkToggleHtml}${bulkBody}`
        : (tech.picks.length ? `<div class="td-dossier-list">${tech.picks.map(renderTechRow).join('')}</div>` : `<div class="bc-empty"><strong>No high-conviction technical opportunities today.</strong> ${BC.esc(tech.message || 'Capital preservation takes priority over forced trades.')}</div>`);

    const shortlistNote =
      ui.shortlistTab === 'early' ? 'Emerging RS≥85 leaders & delivery accumulation within 10% of 52W high.'
      : ui.shortlistTab === 'breakout' ? 'Mature bases (VCP, Tight10, 52WH, Retest, Inside Bar) with defined pivot & entry-based risk%.'
      : ui.shortlistTab === 'winners' ? 'Pre-2024 DNA buckets beating current regime +20%/60d baseline by ≥+3 pp (n≥50).'
      : ui.shortlistTab === 'avoid' ? `Failed 5D breakouts (${failed.length}) and setups held out for trailing the ${reg.label || ''} regime baseline (${belowBase.length}).`
      : ui.shortlistTab === 'fund' ? (fund.note || `NSE XBRL ${fund.fundamentals_as_of || '—'} · ${fund.eligible_count || 0} qualified`)
      : ui.shortlistTab === 'conf' ? (conf.message || 'Symbols independently supported by both Technical and Fundamental Alpha gates.')
      : ui.shortlistTab === 'bulk'
        ? (ui.bulkSubTab === 'blocks'
          ? `Large matched block transfers (≥ ₹25 cr) where buyer ≈ seller (net < ₹5 cr, thru ${dealsState.windowEnd || 'latest'}). Cross-tape mirrors deduplicated; disclosed clients ≠ automatically FII/DII.`
          : `Top net directional bulk/block buys over 30D (≥ ₹5 cr, thru ${dealsState.windowEnd || 'latest'}). Same-day round-trip flips & overlapping bulk/block mirrors are netted; disclosed clients are not automatically FII/DII.`)
      : (tech.message || '');

    const histRows = Object.entries(hist.horizons || {}).map(([hk, v]) => `<tr>
      <td><strong>${BC.esc(hk)}</strong></td>
      <td class="num">${v.n}</td>
      <td class="num ${BC.clsSign(v.median_ret_pct)}">${BC.fmtSigned(v.median_ret_pct, 2, '%')}</td>
      <td class="num">${BC.fmt(v.hit_pos_pct, 1)}%</td>
    </tr>`).join('');

    const secList = ui.sectorTab === 'weakening' ? (sec.weakening || []) : (sec.improving || []);
    const primaryReg = window.BCRegime?.getPrimary ? window.BCRegime.getPrimary(snap) : null;
    const regHistory = Array.isArray(reg.history_30d) ? reg.history_30d : [];
    const setupFit = Array.isArray(reg.setup_regime_fit) ? reg.setup_regime_fit : [];

    const regimeTitle = primaryReg?.displayTitle || reg.adaptive_state || reg.label || 'Unknown';
    host.innerHTML = `<div class="bc-page td-page">
      <div class="bc-page-head co-header">
        <div class="co-heading"><h1>Market overview</h1><span class="bc-pill ${regCls}">${BC.esc(regimeTitle)}</span></div>
        ${actions}
      </div>

      ${isStale ? `<div class="bc-note warn"><strong>DATA STATUS — ${BC.esc(dataStatus)}:</strong> ${BC.esc(dataNote)}</div>` : ''}

      <div class="co-market"></div>
      <div class="co-toolbar">
        <div class="bc-tabs" role="group" aria-label="Trading Workflow Mode">
          ${[['morning', 'Morning review'], ['market', 'Market hours'], ['evening', 'Evening research']].map(([k, lbl]) => `<button type="button" class="${(ui.workflow || 'evening') === k ? 'active' : ''}" data-tdwf="${k}">${lbl}</button>`).join('')}
        </div>
        <div id="tdLiveIndicesMount">${window.BCLive?.renderIndicesHtml?.() || ''}</div>
      </div>

      <!-- The Liquid-500 model and the full loaded universe have distinct denominators. -->
      ${(() => {
        const abv20 = toNum(reg.pct_abv20);
        const abv50 = toNum(reg.pct_abv50);
        const near52 = toNum(reg.pct_near_52wh);
        const dd30 = toNum(reg.pct_dd30);
        const med21 = toNum(reg.med_ret21_pct);
        const needlePct = abv20 !== null ? Math.max(2, Math.min(98, abv20)) : 50;
        const a20 = abv20 === null ? 'amber' : abv20 >= 50 ? 'green' : abv20 >= 35 ? 'amber' : 'coral';
        const a50 = abv50 === null ? 'amber' : abv50 >= 50 ? 'green' : abv50 >= 35 ? 'amber' : 'coral';
        const a52 = near52 !== null && dd30 !== null && dd30 > near52 ? 'coral' : 'green';
        const am = med21 === null ? 'amber' : med21 >= 0 ? 'green' : 'coral';
        const title = primaryReg?.displayTitle || (reg.label === 'Weak' ? 'Weak / Bearish' : reg.label === 'Strong' ? 'Strong / Bullish' : (reg.label || 'Unknown'));
        const adaptiveTxt = reg.adaptive_state || primaryReg?.adaptiveState || reg.label || 'Regime';
        const capNum = toNum(reg.exposure_cap_pct ?? primaryReg?.exposureCapPct);
        const capTxt = capNum !== null ? ` · Cap ${capNum}%` : '';
        const thrustNum = toNum(reg.chg_abv20_5d_pp);
        const thrustTxt = thrustNum !== null ? ` · ${BC.fmtSigned(thrustNum, 1, ' pp')} 5D` : '';
        const mhScore = lastMh?.healthScore ?? primaryReg?.supporting?.marketHealth?.healthScore;
        const fullB = snap.breadth;
        const bench = primaryReg?.supporting?.benchmark || window.BCLive?.getRegimeContext?.();
        const settled = window.BCLive?.settledDay?.();
        const finalBenchmark = lastMh?.benchmarkContext;
        const n500 = settled ? (finalBenchmark?.latest === settled ? finalBenchmark : null) : bench?.nifty500;
        const vix = settled ? null : bench?.indiaVix;
        const n500Vs200 = n500 ? toNum(n500.vsSma200Pct) : null;
        const n500Off52 = n500 ? toNum(n500.off52whPct) : null;
        const vixLast = vix ? toNum(vix.last) : null;
        const vixPct = vix ? toNum(vix.pctRank1y) : null;
        const benchParts = [
          n500Vs200 !== null
            ? `Nifty 500 (${BC.fmt(n500.last, 2)}): ${BC.fmtSigned(n500.vsSma50Pct, 1, '%')} vs 50D · ${BC.fmtSigned(n500Vs200, 1, '%')} vs 200D${n500Off52 !== null ? ` · ${BC.fmtSigned(n500Off52, 1, '%')} off 52W hi` : ''}`
            : '',
          vixLast !== null
            ? `India VIX ${BC.fmt(vixLast, 2)} (${String(vix.band || '—')}${vixPct !== null ? `, ${BC.fmt(vixPct, 0)}th pct 1Y` : ''})`
            : '',
        ].filter(Boolean).join(' · ');
        const supTxt = [
          mhScore != null ? `Market Health ${mhScore}/100 (${lastMh?.exposurePosture || primaryReg?.supporting?.marketHealth?.exposurePosture || '—'})` : '',
          fullB?.total ? `Loaded tape (${fullB.total}): ${BC.fmt(fullB.above20, 0)}% >20D, ${BC.fmt(fullB.above50, 0)}% >50D` : '',
          benchParts ? `${settled ? 'EOD benchmark' : 'Benchmark 2Y daily'}: ${benchParts}` : '',
        ].filter(Boolean).join(' · ');
        const summary = `${abv20 !== null ? `Liquid-500 above-20 DMA breadth sits at ${BC.fmt(abv20, 1)}%` : 'Above-20 DMA breadth unavailable'}${abv50 !== null ? ` with ${BC.fmt(abv50, 1)}% above 50 DMA` : ''}${dd30 !== null && near52 !== null ? `; ${BC.fmt(near52, 1)}% near 52W highs vs ${BC.fmt(dd30, 1)}% ≥30% off highs.` : '.'}`;
        return `<details class="co-regime" ${ui.regimeOpen ? 'open' : ''}>
        <summary><strong>Regime &amp; risk</strong><span>Liquid-500 · ${BC.esc(d.session_date || '—')}</span>
          <b class="bc-${regCls}">${BC.esc(adaptiveTxt)}${BC.esc(capTxt)}</b>
          <span class="co-guidance">${BC.esc(reg.guidance || '')}</span>
        </summary>
        <section class="td-regime-hero" data-tone="${regCls}" aria-label="Current market regime">
          <div class="td-traffic" aria-hidden="true">
            <span class="td-lamp ${regCls === 'neg' ? 'on-neg' : ''}"></span>
            <span class="td-lamp ${regCls === 'warn' ? 'on-warn' : ''}"></span>
            <span class="td-lamp ${regCls === 'pos' ? 'on-pos' : ''}"></span>
          </div>
          <div class="td-regime-copy">
            <div class="td-regime-kicker">Primary regime · Liquid-500 · ${BC.esc(d.session_date || '—')} · EOD · ${BC.esc(d.model_version || '')}</div>
            <h2 class="td-regime-title">${BC.esc(title)}</h2>
            <div class="td-regime-sub">${BC.esc(adaptiveTxt)}${BC.esc(capTxt)} · ${BC.esc(reg.guidance || '—')}</div>
            <p class="td-regime-desc">${BC.esc(summary)}</p>
            ${supTxt ? `<div class="td-meta" style="margin-top:4px">Supporting reads: ${BC.esc(supTxt)}</div>` : ''}
          </div>
          <div class="td-gauge" aria-label="Above 20 DMA breadth gauge">
            <div class="td-gauge-label"><strong>% Above 20 DMA ${abv20 !== null ? BC.fmt(abv20, 1) + '%' : '—'}</strong>${BC.esc(thrustTxt)}</div>
            <div class="td-gauge-track">
              <span class="td-gauge-seg"></span>
              <span class="td-gauge-seg"></span>
              <span class="td-gauge-seg"></span>
              <span class="td-gauge-seg"></span>
              <span class="td-gauge-seg"></span>
              ${abv20 !== null ? `<span class="td-gauge-needle" style="left:${needlePct.toFixed(1)}%"></span>` : ''}
            </div>
            <div class="td-gauge-scale">
              <span>&lt;20</span><span>20–35</span><span>35–50</span><span>50–80</span><span>80+</span>
            </div>
          </div>
        </section>

        <!-- 4-Card Semantic Breadth Strip -->
        <section class="td-tape" aria-label="Market breadth metrics">
          <div class="td-tape-cell" data-accent="${a20}">
            <small>Above 20 DMA</small>
            <strong>${BC.fmt(reg.pct_abv20, 1)}%</strong>
            <span>5D thrust ${BC.fmtSigned(reg.chg_abv20_5d_pp, 1, ' pp')}</span>
          </div>
          <div class="td-tape-cell" data-accent="${a50}">
            <small>Above 50 / 200 DMA</small>
            <strong>${BC.fmt(reg.pct_abv50, 1)}% <span class="bc-flat">/</span> ${BC.fmt(reg.pct_abv200, 1)}%</strong>
            <span>Swing &amp; primary trend</span>
          </div>
          <div class="td-tape-cell" data-accent="${a52}">
            <small>52W Hi / ≥30% Off</small>
            <strong>${BC.fmt(reg.pct_near_52wh, 1)}% <span class="bc-flat">/</span> ${BC.fmt(reg.pct_dd30, 1)}%</strong>
            <span>Liquid-500 breadth</span>
          </div>
          <div class="td-tape-cell" data-accent="${am}">
            <small>Median 21D / 5D</small>
            <strong>${BC.fmtSigned(reg.med_ret21_pct, 1, '%')}</strong>
            <span>5D ${BC.fmtSigned(reg.med_ret5_pct, 1, '%')}</span>
          </div>
        </section>

        ${(regHistory.length || setupFit.length) ? `<details class="bc-panel" style="padding:10px 14px">
          <summary style="cursor:pointer;font-weight:600;font-size:12.5px">Regime History (${regHistory.length} sessions) &amp; Historically Favoured Setups in ${BC.esc(reg.label || 'Current')} Regime</summary>
          <div class="bc-grid-2" style="margin-top:10px">
            ${setupFit.length ? `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Setup</th><th class="num">n</th><th class="num">+20%/60d</th><th class="num">vs Base</th><th class="num">Med 60d</th><th class="num">5D Fail</th></tr></thead>
              <tbody>${setupFit.map(sf => `<tr>
                <td><strong>${BC.esc(sf.setup.replace(/_/g, ' '))}</strong></td>
                <td class="num muted">${sf.n}</td>
                <td class="num">${BC.fmt(sf.hit_20_60d, 1)}%</td>
                <td class="num ${BC.clsSign(sf.lift_vs_regime_pp)}"><strong>${BC.fmtSigned(sf.lift_vs_regime_pp, 1, ' pp')}</strong></td>
                <td class="num ${BC.clsSign(sf.med_ret_60d)}">${BC.fmtSigned(sf.med_ret_60d, 1, '%')}</td>
                <td class="num">${sf.fail_5d_pct != null ? BC.fmt(sf.fail_5d_pct, 1) + '%' : '—'}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : '<div class="bc-note">No regime-conditional analogue table loaded.</div>'}
            ${regHistory.length ? `<div class="bc-table-wrap" style="max-height:240px;overflow:auto"><table class="bc-table">
              <thead><tr><th>Session</th><th>State</th><th class="num">&gt;20D</th><th class="num">&gt;50D</th><th class="num">A/D</th></tr></thead>
              <tbody>${[...regHistory].reverse().map(rh => `<tr>
                <td>${BC.esc(rh.date)}</td>
                <td><span class="bc-pill ${rh.label === 'Strong' || rh.label === 'EarlyRecovery' ? 'pos' : rh.label === 'Weak' ? 'neg' : 'warn'}">${BC.esc(rh.adaptive_state || rh.label)}</span></td>
                <td class="num">${BC.fmt(rh.pct_abv20, 1)}%</td>
                <td class="num">${BC.fmt(rh.pct_abv50, 1)}%</td>
                <td class="num">${rh.adv_dec_ratio != null ? BC.fmt(rh.adv_dec_ratio, 2) + '×' : '—'}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : ''}
          </div>
        </details>` : ''}</details>`;
      })()}

      <div id="t1SwingBoard"></div>

      ${(() => {
        const wf = ui.workflow || 'evening';
        const AP = window.BCAplus;
        const EA = window.BCEarnings;
        const PR = window.BCPostResults;
        const RP = window.BCRegimePerf;
        const PS = window.BCPortfolioSim;
        const JI = window.BCJournalIntel;
        const mcCC = BC.getMcSnapshot?.() || null;
        const lfCC = BC.getLiveFundamentals?.() || null;
        const pfBook = BC.getModule('portfolio')?.getActivePortfolio?.() || { capital: 500000, positions: [], closed: [] };
        const regDash = RP?.buildDashboard ? RP.buildDashboard({ snap, sectors: snap.sectors, benchmark: lastMh?.benchmarkContext ? { nifty500: lastMh.benchmarkContext } : null }) : null;
        const env = regDash?.environment || {};
        const roll20 = regDash?.rolling?.[20] || {};
        const pfAnalysis = PS?.analyzeBook ? PS.analyzeBook({ capital: pfBook.capital || 500000, positions: pfBook.positions || [], metricsMap: snap.metricsMap, seriesFn: s => snap.series(s), events: evForBulk }) : null;

        const scanSnap = BC.getScanSnapshot?.() || { status: 'idle', map: null, latest: '', version: '' };
        const serverVer = !snap.isDemo && typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version ? remoteSnapshot.version : '';
        const scanAligned = !snap.isDemo && scanSnap.status === 'ready' && scanSnap.map &&
          (!snap.latest || scanSnap.latest === snap.latest) &&
          (!serverVer || !scanSnap.version || scanSnap.version === serverVer);
        const effScanState = snap.isDemo ? 'ready'
          : scanAligned ? 'ready'
          : scanSnap.status === 'loading' || scanSnap.status === 'idle' ? 'loading'
          : scanSnap.status === 'ready' ? 'mismatch'
          : 'failed';
        if (!snap.isDemo && (scanSnap.status === 'idle' || (serverVer && scanSnap.version && scanSnap.version !== serverVer && scanSnap.requestedFor !== serverVer))) {
          BC.loadScanSnapshot?.();
        }
        const liveEvForAp = BC.getLiveEvents?.() || null;
        const dealsStateForAp = BC.getDealsState?.() || {};
        const dealsRawMapForAp = BC.getDealsBySym?.() || new Map();
        const apRes = AP?.evaluateUniverse ? AP.evaluateUniverse({
          snap,
          scanMap: scanAligned ? scanSnap.map : null,
          scanState: effScanState,
          requireScan: !snap.isDemo,
          mc: mcCC,
          liveFundamentals: lfCC,
          liveEvents: liveEvForAp,
          dealsBySym: dealsRawMapForAp,
          dealsState: dealsStateForAp,
          stages: ['CONFIRMED BREAKOUT', 'RETEST', 'NEAR PIVOT'],
          displayLimit: 5,
          useLiveBars: false,
          redFlagsMod: window.BCRedFlags,
          earningsMod: EA,
          groupsMod: window.BCGroups,
        }) : null;
        const bestOpps = apRes ? apRes.displayedRows : [];
        const almostReady = apRes
          ? apRes.rows
              .filter(r => ['NEAR PIVOT', 'EARLY WATCH'].includes(r.stage) && (r.rs ?? 0) >= 80 && !bestOpps.some(b => b.symbol === r.symbol))
              .slice(0, 6)
          : [];
        const apCounts = apRes?.counts || { activeTotal: 0, evaluated: 0, excluded: 0, eligible: 0, eligibleAllStages: 0, displayed: 0, exclusionsByReason: {} };
        const exclReasonSummary = Object.entries(apCounts.exclusionsByReason || {})
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
          .join(' · ');
        const apStatusHtml = !apRes || apRes.status === 'unavailable'
          ? `<div class="bc-note warn"><strong>Shortlist unavailable.</strong> ${BC.esc(apRes?.statusMessage || 'A+ evaluator or validated scan snapshot is unavailable.')} Zero false all-clear is shown.</div>`
          : apRes.status === 'loading'
          ? `<div class="bc-note info"><strong>Loading validated EOD scan…</strong> ${BC.esc(apRes.statusMessage)}</div>`
          : apRes.status === 'incomplete'
          ? `<div class="bc-note warn"><strong>Incomplete coverage.</strong> ${BC.esc(apRes.statusMessage)}</div>`
          : '';

        const freshEarnings = [];
        if (PR?.evaluateEvent && evForBulk.length) {
          const seenRes = new Set();
          for (const ev of evForBulk) {
            if (seenRes.has(ev.symbol)) continue;
            if (!/result|financial statement|quarter/i.test(`${ev.title || ''} ${ev.desc || ''} ${ev.summary || ''}`)) continue;
            const st = snap.metricsMap.get(ev.symbol);
            const b = snap.series(ev.symbol);
            if (!st || !Array.isArray(b) || b.length < 30 || !ev.date) continue;
            seenRes.add(ev.symbol);
            const pr = PR.evaluateEvent(ev.symbol, {
              announcementDate: ev.date,
              timeIst: ev.time_ist || null,
              headline: ev.summary || ev.title || 'Quarterly Results',
              bars: b,
              rawBars: b,
              earnings: EA?.analyzeCompany ? EA.analyzeCompany(ev.symbol, { mc: mcCC, liveFundamentals: lfCC }) : null,
            });
            if (pr && (pr.dayChangePct > 0 || pr.ret5d > 0) && (typeof pr.revYoy === 'number' && Number.isFinite(pr.revYoy) && pr.revYoy > 0)) {
              freshEarnings.push(pr);
            }
          }
          freshEarnings.sort((a, b) => {
            const scoreA = (Number.isFinite(a.dayChangePct) ? a.dayChangePct : 0) + (Number.isFinite(a.ret5d) ? a.ret5d : 0);
            const scoreB = (Number.isFinite(b.dayChangePct) ? b.dayChangePct : 0) + (Number.isFinite(b.ret5d) ? b.ret5d : 0);
            return (scoreB - scoreA) || String(a.symbol).localeCompare(String(b.symbol));
          });
          freshEarnings.splice(6);
        }
        const emergingSecs = (snap.sectors || []).filter(s => s.quadrant === 'Improving' || (s.move1w || 0) > 2 || ((s.r10 || s.r5 || 0) > 1.5 && (s.r21 || 0) > 0)).slice(0, 6);
        const perfStats = JI?.analyzePerformance ? JI.analyzePerformance({ closedTrades: pfBook.closed || [], plans: [], capital: pfBook.capital || 500000, metricsMap: snap.metricsMap }) : null;
        const wfHint = wf === 'morning'
          ? 'Morning Review Focus: Overnight filings, Portfolio Attention, What Changed Since Yesterday, Near-Pivot triggers.'
          : wf === 'market'
          ? 'Market Hours Focus: Live Confirmed Breakouts / Retests, Portfolio Heat & Stop Alerts, Data Freshness.'
          : 'Evening Research Focus: Best Qualifying Setups (max 5), Fresh Earnings Leaders, Emerging Sectors & Journal Review.';

        const primaryCap = toNum(reg.exposure_cap_pct ?? primaryReg?.exposureCapPct);
        const primaryCapTxt = primaryCap !== null ? `${primaryCap}%` : 'Unable to assess';
        const compCap = toNum(env.maxExposurePct);
        const completed5Count = roll20.completed5D ?? roll20.completed5 ?? 0;
        const holdPartial = regDash?.coverageStatus === 'partial_cache';
        const hold5dTxt = holdPartial
          ? `Partial cache (${regDash.universeEvaluated}/${regDash.activeUniverseCount} bars) — unavailable`
          : (roll20.hold5DRate != null ? `${roll20.hold5DRate}% hold (n=${completed5Count})` : `Insufficient 5D obs (n=${completed5Count}, 20-bar)`);
        const fail5dTxt = holdPartial
          ? 'Fail 5D: requires full universe'
          : (roll20.failed5DRate != null ? `Fail 5D: ${roll20.failed5DRate}%` : `Fail 5D: insufficient obs (n=${completed5Count})`);
        const rawSavedPlans = (() => {
          if (snap.isDemo) return [];
          try {
            if (typeof window.swingUI?.readPlans === 'function') return window.swingUI.readPlans() || [];
            return [];
          } catch { return []; }
        })();
        const resolvedPlans = PS?.resolveActivePlans ? PS.resolveActivePlans(rawSavedPlans, { bookId: pfBook?.id || null }) : { activeBySym: new Map(), activeList: [] };
        const pfConfigured = !!(pfBook && Number.isFinite(Number(pfBook.capital)) && Number(pfBook.capital) > 0 && (pfBook.isConfigured !== false));

        return `<section class="bc-panel" style="margin:12px 0;border-left:3px solid var(--bc-accent)">
          <div class="bc-panel-head">
            <div><h2>Swing Trading Command Centre (8 Pillars)</h2><span class="bc-panel-meta">${BC.esc(wfHint)}</span></div>
            <span class="bc-pill ${primaryCap === 0 || reg.label === 'Weak' ? 'neg' : reg.label === 'Strong' ? 'pos' : 'warn'}">${BC.esc(primaryReg?.displayTitle || reg.adaptive_state || reg.label || 'Unknown')} · Primary Cap ${BC.esc(primaryCapTxt)} (Liquid-500)</span>
          </div>
          ${(compCap !== null && compCap !== primaryCap) || env.classification ? `<details class="td-meta" style="margin:-4px 0 10px"><summary style="cursor:pointer">Compare risk models (never averaged)</summary><div style="margin-top:4px"><strong>Primary governing policy:</strong> Liquid-500 breadth regime — cap <strong>${BC.esc(primaryCapTxt)}</strong> (${BC.esc(d.session_date || snap.latest || '—')}). <strong>Comparison model (BCRegimePerf):</strong> ${BC.esc(env.classification || 'Unavailable')}${compCap !== null ? ` · model cap ${compCap}%` : ' · cap unavailable'} (separate breakout-follow-through sample; shown for reference only, never averaged with Primary).</div></details>` : ''}
          <div class="bc-kpis" style="margin-bottom:12px">
            <div class="bc-kpi"><small>1. Market Conditions &amp; 5D Hold</small><strong>${BC.esc(primaryReg?.displayTitle || reg.label || '—')} (${BC.esc(hold5dTxt)})</strong><span>${BC.esc(fail5dTxt)} · EOD: ${BC.esc(d.session_date || snap.latest || '—')}</span></div>
            <div class="bc-kpi"><small>6. Portfolio Attention &amp; Heat</small><strong class="${(pfAnalysis?.currentHeatPct || 0) > 6 ? 'bc-neg' : 'bc-pos'}">${pfAnalysis ? pfAnalysis.currentHeatPct + '%' : '—'} (${pfBook.positions?.length || 0} open)</strong><span>Avail ₹${pfAnalysis ? Math.round(pfAnalysis.availableCapital).toLocaleString('en-IN') : '—'} · Earnings 14D: ${pfAnalysis?.earningsExposedCount || 0}</span></div>
            <div class="bc-kpi"><small>7. Changed Since Yesterday</small><strong>${emerging.length} emerging · ${failed.length} failed</strong><span>BO ready: ${boList.length} · Filings: ${evForBulk.slice(0, 60).length}+</span></div>
            <div class="bc-kpi"><small>8. Trading Performance (${perfStats?.count || 0} trades)</small><strong class="${BC.clsSign(perfStats?.metrics?.netAfterCharges)}">${perfStats?.count ? BC.fmtINR(perfStats.metrics.netAfterCharges) : 'No closed trades'}</strong><span>${perfStats?.count ? `${perfStats.metrics.expectancyR ?? '—'}R exp · DD ${perfStats.metrics.maxDrawdownPct != null ? perfStats.metrics.maxDrawdownPct + '%' : '—'} · Mistake: ${BC.esc(perfStats.mistakes[0]?.label?.slice(0, 22) || 'None')}` : 'Import fills in Portfolio → Performance'}</span></div>
          </div>
          <div class="bc-grid-2" style="gap:10px">
            <div class="bc-panel" style="margin:0;padding:10px" id="tdBestOppsPanel" data-ap-status="${BC.esc(apRes?.status || 'unavailable')}" data-ap-eval="${apCounts.evaluated}" data-ap-elig="${apCounts.eligible}">
              <div class="bc-panel-head"><h3>2. Today’s Best Opportunities (${bestOpps.length}/5 max)</h3><button type="button" class="bc-btn sm" id="tdOpenAplus">Open A+ →</button></div>
              <div class="td-meta" style="margin:-2px 0 6px">Evaluated <strong>${apCounts.evaluated}</strong> · Excluded <strong>${apCounts.excluded}</strong> · Eligible <strong>${apCounts.eligible}</strong> · Displayed <strong>${apCounts.displayed}</strong> · Excludes Early Watch (Radar A+ includes ${apCounts.eligibleAllStages} total w/ Early Watch)</div>
              ${apStatusHtml}
              ${bestOpps.length ? `<div class="bc-table-wrap"><table class="bc-table">
                <thead><tr><th>Stock (Score)</th><th>Setup / Stage</th><th>Pivot / Risk</th><th>Suitability &amp; Why / Risk</th></tr></thead>
                <tbody>${bestOpps.map(o => {
                  const symPlan = resolvedPlans.activeBySym.get(o.symbol) || null;
                  const plannedQty = toNum(symPlan?.qty);
                  const plannedEntry = toNum(symPlan?.entry) ?? o.st.close;
                  const plannedStop = toNum(symPlan?.stop) ?? o.structuralLow;
                  const otherPending = resolvedPlans.activeList.filter(p => p.symbol !== o.symbol);
                  const pendingCapitalRs = otherPending.reduce((s, p) => s + ((toNum(p.entry) || 0) * (toNum(p.qty) || 0)), 0);
                  const pendingHeatRs = otherPending.reduce((s, p) => s + Math.max(0, ((toNum(p.entry) || 0) - (toNum(p.stop) || 0)) * (toNum(p.qty) || 0)), 0);
                  const suit = PS?.evaluateOpportunitySuitability ? PS.evaluateOpportunitySuitability({
                    symbol: o.symbol,
                    stockQualityScore: o.score,
                    entryPrice: plannedEntry,
                    stopPrice: plannedStop,
                    qty: plannedQty,
                    isPlaceholderQty: !(plannedQty > 0),
                    sector: o.st.sector || o.sector,
                    bookAnalysis: pfAnalysis,
                    pendingCapitalRs,
                    pendingHeatRs,
                    accountConfigured: pfConfigured && !!pfAnalysis,
                    exposureCapPct: primaryCap,
                  }) : null;
                  const suitLabel = suit?.label || suit?.portfolioSuitability || 'Unable to assess';
                  const limitHint = suit && suit.maxPermittedQty != null && symPlan ? ` · Max ${suit.maxPermittedQty} sh (${suit.bindingRule})` : '';
                  const revHint = symPlan ? ` · Plan ${BC.esc(symPlan.saved || symPlan.date || 'saved')}${symPlan.legacyPlan ? ' (legacy)' : ''}` : '';
                  return `<tr>
                    <td><button type="button" class="bc-link-sym" data-open="${BC.esc(o.symbol)}">${BC.esc(o.symbol)}</button> <span class="bc-pill pos">${o.score}</span><div class="muted" style="font-size:10px">${BC.esc((o.st.industry || o.sector || '').slice(0, 22))} · RS ${o.rs}</div></td>
                    <td style="font-size:11px"><strong>${BC.esc(o.base?.pattern || 'Base')}</strong><div><span class="bc-pill info">${BC.esc(o.stage)}</span></div></td>
                    <td style="font-size:11px">Piv ₹${o.pivot}<div>Stop Risk <strong class="${o.trueRiskPct > 8 ? 'bc-neg' : 'bc-pos'}">${o.trueRiskPct != null ? o.trueRiskPct + '%' : '—'}</strong></div></td>
                    <td style="font-size:10.5px;white-space:normal"><strong>${BC.esc(suitLabel)}</strong>${BC.esc(limitHint)}${revHint} · ${BC.esc(o.volume?.classification || '')} · <em>Risk:</em> ${BC.esc(o.ea?.qualityFlags?.[0]?.label || 'Hold pivot')}</td>
                  </tr>`;
                }).join('')}</tbody>
              </table></div>` : apRes?.status === 'complete' ? '<div class="bc-note"><strong>0 qualifying setups on this fully evaluated session.</strong> Cash / selective stance strictly enforced over forced picks.</div>' : ''}
              ${exclReasonSummary ? `<details class="td-meta" style="margin-top:6px"><summary style="cursor:pointer">Why stocks were excluded (${apCounts.excluded})</summary><div style="margin-top:4px">${BC.esc(exclReasonSummary)}</div></details>` : ''}
            </div>
            <div class="bc-panel" style="margin:0;padding:10px">
              <div class="bc-panel-head"><h3>3. Almost Ready (${almostReady.length})</h3><span class="bc-panel-meta">Developing near pivots · RS ≥ 80</span></div>
              ${almostReady.length ? `<div class="bc-table-wrap"><table class="bc-table">
                <thead><tr><th>Symbol (Score)</th><th class="num">To Pivot</th><th>Setup / Trigger Required</th></tr></thead>
                <tbody>${almostReady.map(o => `<tr>
                  <td><button type="button" class="bc-link-sym" data-open="${BC.esc(o.symbol)}">${BC.esc(o.symbol)}</button> <span class="muted">(${o.score})</span></td>
                  <td class="num">${o.base?.distanceToPivotPct != null ? BC.fmtSigned(o.base.distanceToPivotPct, 1, '%') : '—'}</td>
                  <td style="font-size:11px;white-space:normal">Needs EOD close ≥ ₹${o.pivot} on ≥ 1.5× vol (${BC.esc(o.stage)})</td>
                </tr>`).join('')}</tbody>
              </table></div>` : apRes?.status === 'loading' ? '<div class="bc-note info">Loading validated scan data…</div>' : apRes?.status === 'unavailable' ? '<div class="bc-note warn">Validated scan unavailable.</div>' : '<div class="bc-note">No near-pivot developing setups (RS ≥ 80) today.</div>'}
            </div>
            <div class="bc-panel" style="margin:0;padding:10px">
              <div class="bc-panel-head"><h3>4. Fresh Earnings Leaders (${freshEarnings.length})</h3><span class="bc-panel-meta">Post-results constructive action</span></div>
              ${freshEarnings.length ? `<div class="bc-table-wrap"><table class="bc-table">
                <thead><tr><th>Symbol (Date)</th><th class="num">Res Day</th><th class="num">5D / Ret.</th><th>Preset</th></tr></thead>
                <tbody>${freshEarnings.map(x => `<tr>
                  <td><button type="button" class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button> <small class="muted">${BC.esc(x.announcementDate)}</small></td>
                  <td class="num bc-pos">${x.dayChangePct != null ? BC.fmtSigned(x.dayChangePct, 1, '%') : '—'} (${x.rvol20 ?? '—'}×)</td>
                  <td class="num">${x.ret5d != null ? BC.fmtSigned(x.ret5d, 1, '%') : '—'} / ${x.gainsRetainedPct != null ? x.gainsRetainedPct + '%' : '—'}</td>
                  <td style="font-size:10.5px">${BC.esc(x.presetsMatched?.[0] || 'Post-Results Watch')}</td>
                </tr>`).join('')}</tbody>
              </table></div>` : '<div class="bc-note">No recent earnings continuation patterns matched on loaded bars.</div>'}
            </div>
            <div class="bc-panel" style="margin:0;padding:10px">
              <div class="bc-panel-head"><h3>5. Emerging Sectors &amp; 6. Portfolio / Stop Attention</h3><button type="button" class="bc-btn sm" onclick="window.BCHub?.open('portfolio')">Portfolio →</button></div>
              <div style="font-size:11.5px;margin-bottom:6px"><strong>5. Emerging Sectors:</strong> ${emergingSecs.length ? emergingSecs.map(s => `<span class="bc-pill info" style="margin:2px">${BC.esc(s.name)} (${BC.fmtSigned(s.r21, 1, '%')})</span>`).join('') : '<span class="muted">None flagged</span>'}</div>
              <div style="font-size:11.5px"><strong>6. Portfolio Attention:</strong> ${pfAnalysis && pfAnalysis.enrichedOpen.length ? pfAnalysis.enrichedOpen.slice(0, 5).map(p => `<div style="padding:3px 0;border-bottom:1px solid var(--bc-line)"><button type="button" class="bc-link-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button> · Wt ${p.stockWeightPct}% · Stop ${p.stop || 'MISSING'} ${p.resSoon ? '<span class="bc-pill warn">Results ≤14D</span>' : ''}</div>`).join('') : '<span class="muted">No open holdings configured in Portfolio Desk.</span>'}</div>
            </div>
          </div>
        </section>`;
      })()}

      <!-- Main Split Analytical Layout -->
      <div class="bc-grid-2">
        <!-- Left: Tabbed Discovery Shortlists (5 Categories + Confluence) + Forward Ledger -->
        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
          <section class="bc-panel">
            <div class="bc-panel-head" style="flex-wrap:wrap;gap:8px">
              <h2>Discovery Shortlists <small class="muted" style="font-weight:400;font-size:11px">· alpha/daily_picker.py (independent method)</small></h2>
              <div class="bc-tabs" role="tablist" style="flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:thin">
                <button type="button" class="${ui.shortlistTab === 'tech' ? 'active' : ''}" data-tdtab="tech">Top (${tech.picks.length})</button>
                <button type="button" class="${ui.shortlistTab === 'early' ? 'active' : ''}" data-tdtab="early">Early (${earlyList.length})</button>
                <button type="button" class="${ui.shortlistTab === 'breakout' ? 'active' : ''}" data-tdtab="breakout">Breakout (${boList.length})</button>
                <button type="button" class="${ui.shortlistTab === 'winners' ? 'active' : ''}" data-tdtab="winners">DNA Winners (${excList.length})</button>
                <button type="button" class="${ui.shortlistTab === 'fund' ? 'active' : ''}" data-tdtab="fund">Fundamental (${fund.picks.length})</button>
                <button type="button" class="${ui.shortlistTab === 'conf' ? 'active' : ''}" data-tdtab="conf">Confluence (${conf.picks.length})</button>
                <button type="button" class="${ui.shortlistTab === 'bulk' ? 'active' : ''}" data-tdtab="bulk">Bulk Buys (${bulkList.length})</button>
                <button type="button" class="${ui.shortlistTab === 'avoid' ? 'active' : ''}" data-tdtab="avoid">Avoid / Risk (${avoidList.length})</button>
              </div>
            </div>
            ${shortlistNote ? `<p class="td-meta" style="margin-bottom:10px">${BC.esc(shortlistNote)}</p>` : ''}
            ${shortlistBody}
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head">
              <h2>Forward Selection Ledger</h2>
              <span class="bc-panel-meta">Selection follow-up (close-to-close, not executable fills)</span>
            </div>
            ${(() => {
              const activeVer = hist.active_version || d.model_version || '';
              const byVer = hist.by_version || null;
              const activeInfo = activeVer && byVer ? byVer[activeVer] : null;
              const active5 = activeInfo?.horizons?.['5d'] || null;
              const activeRows = activeInfo?.horizons
                ? Object.entries(activeInfo.horizons).filter(([, v]) => v && v.n > 0).map(([hk, v]) => `<tr>
                    <td><strong>${BC.esc(hk)}</strong></td>
                    <td class="num">${v.n}</td>
                    <td class="num ${BC.clsSign(v.median_ret_pct)}">${BC.fmtSigned(v.median_ret_pct, 2, '%')}</td>
                    <td class="num">${v.hit_pos_pct != null ? BC.fmt(v.hit_pos_pct, 1) + '%' : '—'}</td>
                  </tr>`).join('')
                : '';
              const activeHead = activeInfo
                ? `<div class="bc-note info"><strong>${BC.esc(activeVer)}:</strong> ${activeInfo.unique_pairs || 0} recorded · ${active5?.n || 0} completed · ${active5?.n ? `median 5D ${BC.fmtSigned(active5.median_ret_pct, 2, '%')}${activeInfo.disputed_pairs ? ` · ${activeInfo.disputed_pairs} disputed quarantined` : ''}` : 'awaiting five sessions'}. Older version rates are never applied to ${BC.esc(activeVer)}.</div>`
                : `<div class="bc-note">Active version <strong>${BC.esc(activeVer || '—')}</strong>: ${hist.total_recorded || 0} category row(s) recorded across ${hist.dates_tracked || 0} session(s). Horizon outcomes (5–252D) populate automatically as subsequent sessions complete.</div>`;
              const verTable = byVer && Object.keys(byVer).length
                ? `<details class="td-meta" style="margin-top:8px"><summary style="cursor:pointer">All versions &amp; overlapping category rows (${hist.total_recorded || 0} raw rows · never blended)</summary><div class="bc-table-wrap" style="margin-top:6px"><table class="bc-table"><thead><tr><th>Version</th><th class="num">Unique</th><th class="num">Mature 5D</th><th class="num">Median 5D</th><th class="num">Hit &gt;0%</th></tr></thead><tbody>${Object.entries(byVer).map(([ver, info]) => { const h5 = info.horizons?.['5d']; return `<tr><td><code>${BC.esc(ver)}</code></td><td class="num">${info.unique_pairs || 0}</td><td class="num">${h5?.n || 0}</td><td class="num ${BC.clsSign(h5?.median_ret_pct)}">${h5?.n ? BC.fmtSigned(h5.median_ret_pct, 2, '%') : 'Pending'}</td><td class="num">${h5?.hit_pos_pct != null ? BC.fmt(h5.hit_pos_pct, 1) + '%' : '—'}</td></tr>`; }).join('')}</tbody></table></div>${histRows ? `<div class="td-meta" style="margin-top:6px"><strong>Combined category rows (includes overlapping buckets):</strong></div><div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Horizon</th><th class="num">Bucket Rows</th><th class="num">Median</th><th class="num">Hit &gt;0%</th></tr></thead><tbody>${histRows}</tbody></table></div>` : ''}</details>`
                : (histRows ? `<details class="td-meta" style="margin-top:8px"><summary style="cursor:pointer">Combined category rows (includes overlapping buckets)</summary><div class="bc-table-wrap" style="margin-top:6px"><table class="bc-table"><thead><tr><th>Horizon</th><th class="num">Resolved N</th><th class="num">Median Return</th><th class="num">Hit &gt;0%</th></tr></thead><tbody>${histRows}</tbody></table></div></details>` : '');
              return `${activeHead}${activeRows ? `<div class="bc-table-wrap" style="margin-top:8px"><table class="bc-table"><thead><tr><th>Horizon</th><th class="num">Unique N</th><th class="num">Median Return</th><th class="num">Hit &gt;0%</th></tr></thead><tbody>${activeRows}</tbody></table></div>` : ''}${verTable}`;
            })()}
          </section>
        </div>

        <!-- Right: Watchlist + Sector Leadership + Emerging / Invalidated -->
        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
          <section class="bc-panel">
            <div class="bc-panel-head" style="flex-wrap:wrap;gap:6px">
              <h2>Watchlist Movements</h2>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <button type="button" class="bc-btn sm" id="tdImportBtn" style="height:22px;font-size:10.5px" title="Import Zerodha/Groww/Upstox CSV or ticker list">★ Import</button>
                <button type="button" class="bc-btn sm" id="tdBackupBtn" style="height:22px;font-size:10.5px" title="Export or restore local workspace JSON backup">Backup</button>
                <span class="bc-panel-meta">${watchRows.length} starred · ${snap.isDemo ? 'Sample' : BC.esc(snap.latest || 'EOD')}</span>
              </div>
            </div>
            ${watchRows.length ? `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Symbol</th><th class="num">Close ₹</th><th class="num">1D %</th><th class="num">RS</th></tr></thead>
              <tbody>${watchRows.slice(0, 8).map(x => `<tr>
                <td><button type="button" class="bc-link-sym" data-open="${BC.esc(x.symbol)}">${BC.esc(x.symbol)}</button></td>
                <td class="num">${BC.fmt(x.close, 2)}</td>
                <td class="num ${BC.clsSign(x.change)}">${BC.fmtSigned(x.change, 2, '%')}</td>
                <td class="num"><strong>${x.rs ?? '—'}</strong></td>
              </tr>`).join('')}</tbody>
            </table></div>` : `<div class="bc-note">No starred symbols yet in the active browser tape. Star stocks in Chart or Radar to track them here.</div>`}
            ${(() => {
              if (!watchRows.length || !window.BCRedFlags?.analyze) return '';
              const mcSnap = BC.getMcSnapshot();
              const evAll = (BC.getModule('hub')?.loadEvents?.() || BC.getEventsSnapshot?.())?.events || [];
              const dMap = BC.getModule('hub')?.getDealsBySym?.() || BC.getDealsBySym?.() || new Map();
              const flagged = watchRows.map(w => {
                const rf = window.BCRedFlags.analyze(w.symbol, { mc: mcSnap, tech: w, events: evAll.filter(e => e.symbol === w.symbol), deals: dMap.get(w.symbol) || [] });
                return { symbol: w.symbol, rf };
              }).filter(x => x.rf.score > 0).sort((a, b) => b.rf.score - a.rf.score);
              if (!flagged.length) return `<div style="margin-top:8px;font-size:11.5px" class="bc-pos">Watchlist Risk Check: 0 red flags across ${watchRows.length} starred stock(s).</div>`;
              return `<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--bc-line)">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-bottom:4px">
                  <strong class="bc-muted">WATCHLIST RISK FLAGS (${flagged.length})</strong>
                  <button type="button" class="bc-btn sm" id="tdOpenBriefing2" style="height:22px;font-size:10px">Briefing →</button>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:5px">${flagged.slice(0, 6).map(x => `<button type="button" class="bc-pill ${x.rf.level === 'CRITICAL' ? 'neg' : x.rf.level === 'ELEVATED' ? 'warn' : ''}" data-td-hub="${BC.esc(x.symbol)}" style="cursor:pointer;border:0">${BC.esc(x.symbol)} · ${x.rf.level} ${x.rf.score}</button>`).join('')}</div>
              </div>`;
            })()}
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head">
              <h2>Sector Leadership</h2>
              <div class="bc-controls">
                <div class="bc-tabs" role="tablist">
                  <button type="button" class="${ui.sectorTab === 'improving' ? 'active' : ''}" data-tdsec="improving">Improving</button>
                  <button type="button" class="${ui.sectorTab === 'weakening' ? 'active' : ''}" data-tdsec="weakening">Weakening</button>
                </div>
                <button type="button" class="bc-btn sm" id="tdOpenSectors">RRG →</button>
              </div>
            </div>
            ${(() => {
              if (secList.length) {
                return `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Industry</th><th class="num">Cos</th><th class="num">Sales</th><th class="num">PAT</th><th class="num">P/E</th></tr></thead>
              <tbody>${secList.slice(0, 8).map(s => `<tr>
                <td><strong>${BC.esc(s.name)}</strong></td>
                <td class="num muted">${s.companies}</td>
                <td class="num ${BC.clsSign(s.medianSalesGrowth)}">${BC.fmtSigned(s.medianSalesGrowth, 1, '%')}</td>
                <td class="num ${BC.clsSign(s.medianProfitGrowth)}">${BC.fmtSigned(s.medianProfitGrowth, 1, '%')}</td>
                <td class="num">${BC.fmt(s.medianPe, 1)}×</td>
              </tr>`).join('')}</tbody>
            </table></div>`;
              }
              const srv = (window.BCGroupsServer?.sectors || []).filter(s => s && s.name && s.name !== 'Unknown sector' && toNum(s.r21) !== null);
              if (srv.length) {
                const sorted = srv.slice().sort((a, b) => ui.sectorTab === 'weakening' ? toNum(a.r21) - toNum(b.r21) : toNum(b.r21) - toNum(a.r21)).slice(0, 8);
                return `<div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Sector (price mom.)</th><th class="num">Cos</th><th class="num">1M</th><th class="num">3M</th><th class="num">RS</th></tr></thead>
              <tbody>${sorted.map(s => {
                  const rsNum = toNum(s.medRs ?? s.avgRs ?? s.rs);
                  return `<tr>
                <td><strong>${BC.esc(s.name)}</strong></td>
                <td class="num muted">${Array.isArray(s.members) ? s.members.length : (s.count ?? s.companies ?? '—')}</td>
                <td class="num ${BC.clsSign(s.r21)}">${BC.fmtSigned(s.r21, 1, '%')}</td>
                <td class="num ${BC.clsSign(s.r63)}">${BC.fmtSigned(s.r63, 1, '%')}</td>
                <td class="num">${rsNum !== null ? BC.fmt(rsNum, 0) : '—'}</td>
              </tr>`;
                }).join('')}</tbody>
            </table></div>`;
              }
              return '<div class="bc-empty">No industry groups available.</div>';
            })()}
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head">
              <h2>Pipeline &amp; Invalidations</h2>
              <div class="bc-tabs" role="tablist">
                <button type="button" class="${ui.queueTab === 'emerging' ? 'active' : ''}" data-tdq="emerging">Emerging (${emerging.length})</button>
                <button type="button" class="${ui.queueTab === 'failed' ? 'active' : ''}" data-tdq="failed">Failed (${failed.length})</button>
              </div>
            </div>
            ${ui.queueTab === 'failed'
              ? (failed.length ? `<div class="bc-table-wrap"><table class="bc-table">
                  <thead><tr><th>Symbol</th><th class="num">Close ₹</th><th class="num">Off Piv</th><th class="num">RS</th></tr></thead>
                  <tbody>${failed.slice(0, 10).map(p => `<tr>
                    <td><button type="button" class="bc-link-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
                    <td class="num">${BC.fmt(p.close, 2)}</td>
                    <td class="num bc-neg">${BC.fmtSigned(p.off_pivot_pct, 1, '%')}</td>
                    <td class="num">${BC.fmt(p.rs_pct, 0)}</td>
                  </tr>`).join('')}</tbody>
                </table></div>` : '<div class="bc-note">Zero recent failed breakouts detected.</div>')
              : (emerging.length ? `<div class="bc-table-wrap"><table class="bc-table">
                  <thead><tr><th>Symbol</th><th>Stage</th><th class="num">RS</th><th class="num">10D</th><th class="num">52W</th></tr></thead>
                  <tbody>${emerging.slice(0, 10).map(p => `<tr>
                    <td><button type="button" class="bc-link-sym" data-open="${BC.esc(p.symbol)}">${BC.esc(p.symbol)}</button></td>
                    <td><span class="bc-pill info">${BC.esc(p.lifecycle)}</span></td>
                    <td class="num"><strong>${BC.fmt(p.rs_pct, 0)}</strong></td>
                    <td class="num">${BC.fmt(p.rng10_pct, 1)}%</td>
                    <td class="num">${BC.fmtSigned(p.off_hi252_pct, 1, '%')}</td>
                  </tr>`).join('')}</tbody>
                </table></div>` : '<div class="bc-note">No emerging bases flagged today.</div>')}
          </section>
        </div>
      </div>

      <!-- Complete Feature Directory: every T1 workspace, scanner & tool arranged cleanly -->
      <section class="bc-panel td-directory" aria-label="All T1 Workspaces and Tools">
        <div class="bc-panel-head">
          <h2>All T1 Workspaces &amp; Tools</h2>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="bc-panel-meta">${(window.BCHub?.routes?.()?.length || 19)} workspaces · scanners · backtesters · diagnostics</span>
            <button type="button" class="bc-btn sm" id="tdOpenAllTools">Open Quick Grid ↗</button>
            <button type="button" class="bc-btn sm" id="tdOpenCmd">Search ⌘K</button>
          </div>
        </div>
        <div class="td-dir-grid">
          <div class="td-dir-group">
            <h3>Market Intelligence</h3>
            <button type="button" data-td-go="sectors"><strong>Markets &amp; Rotation</strong><small>Sector heatmap, RRG &amp; breadth</small></button>
            <button type="button" data-td-go="groups"><strong>Groups &amp; Matrix</strong><small>IBD rankings, themes &amp; map</small></button>
            <button type="button" data-td-go="smartmoney"><strong>Smart Money Tape</strong><small>Displacement &amp; EOD replay</small></button>
            <button type="button" data-td-go="flows"><strong>FII / DII Flows</strong><small>Institutional &amp; bulk/block deals</small></button>
            <button type="button" data-td-act="tape"><strong>Markets Tape</strong><small>Quick pulse &amp; breadth dialog</small></button>
          </div>
          <div class="td-dir-group">
            <h3>Discovery &amp; Scanners</h3>
            <button type="button" data-td-go="radar"><strong>Smart Radar</strong><small>SMC, 12-factor &amp; new listings</small></button>
            <button type="button" data-td-go="intraday"><strong>Intraday</strong><small>5m pivots &amp; 3m R1 waves</small></button>
            <button type="button" data-td-act="swing"><strong>Swing Shortlist</strong><small>Dated earnings &amp; breakouts</small></button>
            <button type="button" data-td-act="3bo"><strong>3BO Scan</strong><small>3-breakout daily report</small></button>
            <button type="button" data-td-go="genesis"><strong>5-Pillar Scanner</strong><small>Fundamental + technical screen</small></button>
            <button type="button" data-td-go="alerts"><strong>Alerts &amp; Screens</strong><small>Custom rules &amp; triggers</small></button>
            <button type="button" data-td-go="briefing"><strong>Daily Briefing</strong><small>Morning digest &amp; risk pulse</small></button>
          </div>
          <div class="td-dir-group">
            <h3>Company Research</h3>
            <button type="button" data-td-go="scan"><strong>Chart Terminal</strong><small>Watchlist, pivots &amp; drawings</small></button>
            <button type="button" data-td-go="hub"><strong>Company Dossier</strong><small>XBRL financials &amp; concalls</small></button>
            <button type="button" data-td-go="compare"><strong>Compare Stocks</strong><small>Up to 5 side-by-side</small></button>
            <button type="button" data-td-go="events"><strong>Events Calendar</strong><small>Results, board &amp; corp actions</small></button>
          </div>
          <div class="td-dir-group">
            <h3>Quant, Portfolio &amp; Risk</h3>
            <button type="button" data-td-go="swinglab"><strong>Swing Lab</strong><small>23 strategies &amp; VCP sim</small></button>
            <button type="button" data-td-go="alpha"><strong>ALPHA Lab</strong><small>Multibagger evidence &amp; checks</small></button>
            <button type="button" data-td-act="edgelab"><strong>Edge Lab</strong><small>Historical strategy backtester</small></button>
            <button type="button" data-td-go="portfolio"><strong>Portfolio &amp; Risk X-Ray</strong><small>Positions, heat &amp; concentration</small></button>
            <button type="button" data-td-act="journal"><strong>Trade Journal</strong><small>Saved plans &amp; execution study</small></button>
          </div>
          <div class="td-dir-group">
            <h3>System &amp; Utilities</h3>
            <button type="button" data-td-go="brokers"><strong>12 Broker Guides</strong><small>Live-feed setup &amp; local runner</small></button>
            <button type="button" data-td-go="assistant"><strong>Research Assistant</strong><small>Local grounded Q&amp;A</small></button>
            <button type="button" data-td-go="datahealth"><strong>Data Health Centre</strong><small>Freshness &amp; integrity gates</small></button>
            <button type="button" data-td-act="data"><strong>Data &amp; Backups</strong><small>Local EOD cache &amp; export</small></button>
            <button type="button" data-td-act="diag"><strong>NSE Diagnostics</strong><small>Published feed health report</small></button>
            <button type="button" data-td-act="tour"><strong>Guided Tour</strong><small>3-step terminal walkthrough</small></button>
          </div>
        </div>
      </section>

      <!-- Compact System Health & Provenance Strip -->
      <footer class="td-health-strip">
        <span><span class="bc-pill ${dh.ok && !isStale ? 'pos' : 'warn'}" style="margin-right:6px">${dh.ok && !isStale ? 'VERIFIED' : BC.esc(dataStatus)}</span>
          EOD <strong>${BC.esc(dh.latest_session || '—')}</strong> · ${dh.eq_symbols || 0} EQ symbols · ${dh.delivery_available ? 'Delivery-% ON' : 'Delivery-% OFF'}</span>
        <span>Fundamentals: <strong>${BC.esc(dh.fundamentals_as_of || dh.mc_date || '—')}</strong> (${/fundamentals.?desk|ekdost|mcapital|phd/i.test(dh.fundamentals_source || '') ? 'NSE XBRL' : BC.esc(dh.fundamentals_source || 'NSE XBRL')})</span>
        <span>Analogues: <strong>${dh.analogues_loaded ? (dh.analogues_obs || 0).toLocaleString('en-IN') : 'OFF'}</strong> (2024+ sealed)</span>
        <span>Archive Gates: <strong class="${healthData?.all_gates_passed ? 'bc-pos' : ''}">${healthData ? (healthData.all_gates_passed ? 'ALL PASSED' : 'ATTENTION') : 'PENDING'}</strong></span>
        <button type="button" class="bc-btn sm" id="tdOpenHealth">Data Health →</button>
        <button type="button" class="bc-btn sm" id="tdOpenAlpha">ALPHA Lab →</button>
      </footer>
    </div>`;

    bindNav(host);
  }

  function bindNav(host) {
    const market = host.querySelector('.co-market');
    if (market) window.BCOverviewMarket?.mount(market, indexArchive, BC.snapshot());
    host.querySelector('.co-regime')?.addEventListener('toggle', e => { ui.regimeOpen = e.target.open; });
    window.T1Desk?.mount(host.querySelector('#t1SwingBoard'), picksData);
    host.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
      const sym = b.dataset.open;
      if (!sym) return;
      const scope = b.closest('.td-dossier-list, tbody');
      const list = scope ? [...new Set([...scope.querySelectorAll('[data-open]')].map(el => el.dataset.open).filter(Boolean))] : [sym];
      const panelTitle = b.closest('section')?.querySelector('h2')?.textContent?.trim() || 'Overview';
      BC.openStock(sym, { list: list.length ? list : [sym], label: `Overview · ${panelTitle}`, originRoute: 'today', originTitle: 'Overview' });
    });
    host.querySelectorAll('[data-tdtab]').forEach(b => b.onclick = () => { ui.shortlistTab = b.dataset.tdtab; render(host); });
    host.querySelectorAll('[data-tdwf]').forEach(b => b.onclick = () => { ui.workflow = b.dataset.tdwf; try { localStorage.setItem(WF_KEY, ui.workflow); } catch {} render(host); });
    host.querySelectorAll('[data-bulksub]').forEach(b => b.onclick = () => { ui.bulkSubTab = b.dataset.bulksub; render(host); });
    host.querySelectorAll('[data-tdsec]').forEach(b => b.onclick = () => { ui.sectorTab = b.dataset.tdsec; render(host); });
    host.querySelectorAll('[data-tdq]').forEach(b => b.onclick = () => { ui.queueTab = b.dataset.tdq; render(host); });
    host.querySelector('#tdRefreshBtn')?.addEventListener('click', () => { picksData = null; healthData = null; lastMh = null; loadErr = ''; loadAll(host); });
    host.querySelector('#tdOpenChart')?.addEventListener('click', () => window.BCHub?.open('scan'));
    host.querySelector('#tdOpenRadar')?.addEventListener('click', () => window.BCHub?.open('radar'));
    host.querySelector('#tdOpenAplus')?.addEventListener('click', () => {
      const preset = { view: 'discovery', filter: 'aplus', qualityGate: true, excludeEarlyWatch: true, stageFilter: '', search: '' };
      if (BC.openRadarPreset) BC.openRadarPreset(preset);
      else window.BCHub?.open('radar');
    });
    host.querySelector('#tdOpenBriefing')?.addEventListener('click', () => window.BCHub?.open('briefing'));
    host.querySelector('#tdOpenBriefing2')?.addEventListener('click', () => window.BCHub?.open('briefing'));
    host.querySelector('#tdOpenHealth')?.addEventListener('click', () => window.BCHub?.open('datahealth'));
    host.querySelector('#tdOpenAllTools')?.addEventListener('click', () => window.BCHub?.openAllTools?.());
    host.querySelector('#tdOpenCmd')?.addEventListener('click', () => window.BCHub?.openCmd?.());
    host.querySelectorAll('[data-td-go]').forEach(b => b.onclick = () => {
      window.BCHub?.open(b.dataset.tdGo);
    });
    host.querySelectorAll('[data-td-act]').forEach(b => b.onclick = () => {
      const act = b.dataset.tdAct;
      if (act === 'swing') window.BCHub?.openSwingShortlist?.();
      else if (act === '3bo') window.BCHub?.open3BO?.();
      else if (act === 'edgelab') { window.BCHub?.close(true); (BC.ensureChunk?.('quant') || Promise.resolve()).then(() => document.getElementById('labBtn')?.click()); }
      else if (act === 'journal') { window.BCHub?.close(true); document.getElementById('journalBtn')?.click(); }
      else if (act === 'tape') { window.BCHub?.close(true); (BC.ensureChunk?.('chart') || Promise.resolve()).then(() => document.getElementById('insights')?.click()); }
      else if (act === 'data') document.getElementById('dataBtn')?.click();
      else if (act === 'diag') document.getElementById('nseDiag-open')?.click();
      else if (act === 'tour') { window.BCHub?.close(true); document.getElementById('tourOpen')?.click(); }
    });
    host.querySelectorAll('[data-td-hub]').forEach(b => b.onclick = () => BC.openStock(b.dataset.tdHub, { targetRoute: 'hub' }));
    host.querySelector('#tdOpenAlpha')?.addEventListener('click', () => window.BCHub?.open('alpha'));
    host.querySelector('#tdOpenSectors')?.addEventListener('click', () => window.BCHub?.open('sectors'));
    host.querySelector('#tdImportBtn')?.addEventListener('click', () => openImportDialog(host));
    host.querySelector('#tdBackupBtn')?.addEventListener('click', () => openBackupDialog(host));
    host.querySelectorAll('[data-bc-live-open]').forEach(b => b.addEventListener('click', () => window.BCLive?.openDialog?.()));
  }

  window.addEventListener('prices-active', () => {
    if (typeof remoteSnapshot === 'undefined' || !remoteSnapshot || !picksData ||
        picksData.session_date >= remoteSnapshot.latest) return;
    // The shell re-renders the active view on this same event.
    picksData = null;
    loadErr = '';
  });
  window.addEventListener('bc-scan-ready', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'today') render(hv);
  });
  window.addEventListener('bc-live-deals', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'today') render(hv);
  });
  window.addEventListener('bc-extra-ready', () => {
    const hv = document.getElementById('hubView');
    if (hv && window.BCHub?.current?.() === 'today') render(hv);
  });

  BC.register('today', { render, title: 'Overview' });
})();
