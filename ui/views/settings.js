/* Breakout Charts T1 v2 — Settings Hub (T7)
 * Houses working Journal, Edge Lab, Tools, Data health, and Backup views.
 * Reuses existing BC (upgrade_core.js) and TradeLab (trade_lab.js) engines directly.
 */
(() => {
  'use strict';
  const { esc, fmtNum, fmtInt, fmtINR, statusBadge, sourceStrip, renderLoading, renderEmpty, renderError } = window.T1UI;
  const State = window.T1State;
  const Data = window.T1Data;
  const Router = window.T1Router;
  const BC = window.BC;
  const TL = window.TradeLab;

  const SECTIONS = [
    { id: 'journal', label: 'Journal' },
    { id: 'edgelab', label: 'Edge Lab' },
    { id: 'tools', label: 'Tools' },
    { id: 'datahealth', label: 'Data health' },
    { id: 'backup', label: 'Backup' },
  ];

  const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const strictNum = v => {
    if (v === null || v === undefined || typeof v === 'boolean') return NaN;
    if (typeof v === 'string' && !v.trim()) return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  let renderSeq = 0;

  // Ephemeral UI state
  let sizerState = { capital: '', riskPct: '1', entry: '', stop: '', target: '', includeCharges: true };
  let labState = { entry: 'open', stop: 'atr2', exit: 'target2', result: null, error: '', running: false };

  function render(host, routeCtx) {
    const seq = ++renderSeq;
    const sub = SECTIONS.some(s => s.id === routeCtx.sub) ? routeCtx.sub : 'journal';
    host.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Settings</h1>
          <p class="page-subtitle">Trade journal, Edge Lab backtester, position sizing tools, feed diagnostics, and backup/restore.</p>
        </div>
      </div>
      <div class="settings-layout">
        <nav class="settings-nav" aria-label="Settings sections">
          ${SECTIONS.map(s => `
            <a class="settings-nav-btn" href="#/settings/${s.id}" ${sub === s.id ? 'aria-current="page"' : ''}>
              <span>${esc(s.label)}</span>
            </a>`).join('')}
        </nav>
        <div id="settingsBody" style="min-width:0"></div>
      </div>
    `;

    const body = host.querySelector('#settingsBody');
    if (sub === 'journal') renderJournal(body);
    else if (sub === 'edgelab') renderEdgeLab(body, seq);
    else if (sub === 'tools') renderTools(body);
    else if (sub === 'datahealth') renderDataHealth(body, false, seq);
    else if (sub === 'backup') renderBackup(body, seq);
  }

  // =========================================================================
  // 1. JOURNAL (reads & writes breakouts-portfolios-v2 + breakouts-portfolio-v1)
  // =========================================================================
  function renderJournal(body) {
    const pf = State.getActivePortfolio();
    const positions = Array.isArray(pf.positions) ? pf.positions : [];
    const closed = Array.isArray(pf.closed) ? pf.closed : [];
    const metrics = BC?.tradeMetrics ? BC.tradeMetrics(closed) : { count: closed.length, wins: 0, losses: 0, winRate: NaN, totalPnl: 0, profitFactor: NaN, expectancyR: NaN, maxWinStreak: 0, maxLossStreak: 0 };
    const research = State.getResearchStore();
    const researchCount = Object.values(research).filter(v => v && (v.notes || v.story || v.guidance || v.entry || v.stop)).length;
    const commitments = State.getCommitments();
    const commitCount = Object.values(commitments).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0);

    body.innerHTML = `
      ${sourceStrip([
        { label: 'Storage', value: 'breakouts-portfolios-v2 / v1' },
        { label: 'Saved research notes', value: `${researchCount} symbols` },
        { label: 'Guidance records', value: `${commitCount} entries` },
      ])}

      <div class="grid grid-4" style="margin-bottom:16px">
        <div class="kpi">
          <div class="kpi-label">Capital</div>
          <div class="kpi-value tnum">${esc(fmtINR(pf.capital || 0, 0))}</div>
          <div class="kpi-foot">${esc(pf.name || 'Primary Portfolio')}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Realized P&amp;L</div>
          <div class="kpi-value tnum ${metrics.totalPnl > 0 ? 'txt-up' : metrics.totalPnl < 0 ? 'txt-down' : ''}">
            ${metrics.count ? `${metrics.totalPnl > 0 ? '▲ +' : metrics.totalPnl < 0 ? '▼ ' : ''}${esc(fmtINR(metrics.totalPnl, 0))}` : '₹0'}
          </div>
          <div class="kpi-foot">${fmtInt(metrics.count)} closed trades</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Win Rate</div>
          <div class="kpi-value tnum">${Number.isFinite(metrics.winRate) ? `${fmtNum(metrics.winRate, 1)}%` : 'Not available'}</div>
          <div class="kpi-foot">${metrics.wins}W / ${metrics.losses}L · Streak ${metrics.maxWinStreak}W / ${metrics.maxLossStreak}L</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Profit Factor</div>
          <div class="kpi-value tnum">${Number.isFinite(metrics.profitFactor) ? fmtNum(metrics.profitFactor, 2) : 'Not available'}</div>
          <div class="kpi-foot">Expectancy: ${Number.isFinite(metrics.expectancyR) ? `${fmtNum(metrics.expectancyR, 2)}R` : 'Not available'}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Log Open Position</h2>
          <div class="row">
            <label for="jCapital" class="card-meta">Capital (₹)</label>
            <input id="jCapital" class="input" type="number" min="1" step="1000" value="${esc(pf.capital || 500000)}" style="width:140px;height:32px">
            <button type="button" class="btn btn-sm" id="jSaveCap">Update</button>
          </div>
        </div>
        <form id="jAddForm" class="grid grid-4" style="align-items:end">
          <div class="field"><label for="jSym">Symbol</label><input id="jSym" class="input" required placeholder="e.g. TCS"></div>
          <div class="field"><label for="jEntry">Entry (₹)</label><input id="jEntry" class="input" type="number" step="0.05" min="0.01" required></div>
          <div class="field"><label for="jStop">Stop (₹)</label><input id="jStop" class="input" type="number" step="0.05" min="0.01" required></div>
          <div class="field"><label for="jQty">Quantity</label><input id="jQty" class="input" type="number" step="1" min="1" required></div>
          <div class="field"><label for="jDate">Entry Date</label><input id="jDate" class="input" type="date" value="${istToday()}"></div>
          <div class="field" style="grid-column:span 2"><label for="jNote">Notes</label><input id="jNote" class="input" placeholder="Setup, catalyst, invalidation…"></div>
          <div class="field"><button type="submit" class="btn btn-primary">Add position</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Open Positions (${positions.length})</h2>
        </div>
        ${positions.length ? `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Symbol</th><th>Date</th><th class="num">Qty</th><th class="num">Entry (₹)</th><th class="num">Stop (₹)</th><th>Note</th><th>Actions</th></tr></thead>
              <tbody>
                ${positions.map((p, idx) => `<tr>
                  <td><strong><a href="${esc(Router.buildHash('charts', { symbol: p.symbol }))}">${esc(p.symbol)}</a></strong></td>
                  <td class="tnum">${esc(p.date || '—')}</td>
                  <td class="num">${esc(fmtInt(p.qty))}</td>
                  <td class="num">${esc(fmtNum(p.entry, 2))}</td>
                  <td class="num">${esc(fmtNum(p.stop, 2))}</td>
                  <td class="txt-muted">${esc(p.note || '—')}</td>
                  <td>
                    <div class="row">
                      <button type="button" class="btn btn-sm" data-j-close="${idx}">Close</button>
                      <button type="button" class="btn btn-sm" data-j-del-open="${idx}">Delete</button>
                    </div>
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        ` : renderEmpty('No open positions', 'Log a trade above, or restore your existing backup in Settings → Backup.')}
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Closed Trade Journal (${closed.length})</h2>
          ${closed.length ? `<button type="button" class="btn btn-sm" id="jExportCsv">Export CSV</button>` : ''}
        </div>
        ${closed.length ? `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Symbol</th><th>Entry Date</th><th>Exit Date</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Exit</th><th class="num">P&amp;L (₹)</th><th class="num">R</th><th></th></tr></thead>
              <tbody>
                ${closed.slice().reverse().map((t, revIdx) => {
                  const origIdx = closed.length - 1 - revIdx;
                  const pnl = strictNum(t.pnl);
                  const rMult = strictNum(t.r);
                  return `<tr>
                    <td><strong>${esc(t.symbol)}</strong></td>
                    <td class="tnum">${esc(t.entryDate || t.date || '—')}</td>
                    <td class="tnum">${esc(t.exitDate || '—')}</td>
                    <td class="num">${esc(fmtInt(t.qty))}</td>
                    <td class="num">${esc(fmtNum(t.entry, 2))}</td>
                    <td class="num">${esc(fmtNum(t.exit, 2))}</td>
                    <td class="num ${pnl > 0 ? 'txt-up' : pnl < 0 ? 'txt-down' : ''}">${Number.isFinite(pnl) ? `${pnl > 0 ? '▲ +' : pnl < 0 ? '▼ ' : ''}${fmtNum(pnl, 0)}` : '—'}</td>
                    <td class="num">${Number.isFinite(rMult) ? `${fmtNum(rMult, 2)}R` : '—'}</td>
                    <td><button type="button" class="btn btn-sm" data-j-del-closed="${origIdx}">Remove</button></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : renderEmpty('No closed trades recorded yet', 'Close an open position to compute win rate, expectancy, and profit factor.')}
      </div>
    `;

    body.querySelector('#jSaveCap')?.addEventListener('click', () => {
      const val = Number(body.querySelector('#jCapital')?.value);
      if (!Number.isFinite(val) || val <= 0) { State.toast('Enter a valid positive capital amount.'); return; }
      State.updateActivePortfolio(p => ({ ...p, capital: val }));
      State.toast('Capital updated.');
      renderJournal(body);
    });

    body.querySelector('#jAddForm')?.addEventListener('submit', e => {
      e.preventDefault();
      const sym = String(body.querySelector('#jSym').value || '').trim().toUpperCase();
      const entry = Number(body.querySelector('#jEntry').value);
      const stop = Number(body.querySelector('#jStop').value);
      const qty = Math.floor(Number(body.querySelector('#jQty').value));
      const date = body.querySelector('#jDate').value || istToday();
      const note = body.querySelector('#jNote').value.trim();
      if (!sym || !(entry > 0) || !(stop > 0) || !(qty > 0)) {
        State.toast('Provide valid symbol, entry, stop, and quantity.');
        return;
      }
      State.updateActivePortfolio(p => ({
        ...p,
        positions: [...p.positions, { symbol: sym, entry, stop, qty, date, note }],
      }));
      State.toast(`Added ${sym} (${qty} @ ₹${entry}).`);
      renderJournal(body);
    });

    body.querySelectorAll('[data-j-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.jClose);
        const pos = positions[idx];
        if (!pos) return;
        const exitStr = prompt(`Exit price (₹) for ${pos.symbol} (${pos.qty} shares @ ₹${pos.entry}):`, String(pos.entry));
        if (exitStr === null) return;
        const exit = Number(exitStr);
        if (!Number.isFinite(exit) || exit <= 0) { State.toast('Invalid exit price.'); return; }
        const charges = BC?.calcIndianCharges ? BC.calcIndianCharges(Number(pos.entry), exit, Number(pos.qty), true) : 0;
        const pnl = (exit - Number(pos.entry)) * Number(pos.qty) - charges;
        const riskPerShare = Number(pos.entry) - Number(pos.stop);
        const r = riskPerShare > 0 ? (exit - Number(pos.entry)) / riskPerShare : null;
        State.updateActivePortfolio(p => ({
          ...p,
          positions: p.positions.filter((_, i) => i !== idx),
          closed: [...p.closed, {
            symbol: pos.symbol,
            entry: Number(pos.entry),
            stop: Number(pos.stop),
            exit,
            qty: Number(pos.qty),
            charges: Math.round(charges * 100) / 100,
            pnl: Math.round(pnl * 100) / 100,
            r: r !== null ? Math.round(r * 100) / 100 : null,
            entryDate: pos.date || '',
            exitDate: istToday(),
            note: pos.note || '',
          }],
        }));
        State.toast(`Closed ${pos.symbol}. P&L: ₹${Math.round(pnl).toLocaleString('en-IN')}`);
        renderJournal(body);
      });
    });

    body.querySelectorAll('[data-j-del-open]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.jDelOpen);
        if (!confirm('Delete this open position?')) return;
        State.updateActivePortfolio(p => ({ ...p, positions: p.positions.filter((_, i) => i !== idx) }));
        renderJournal(body);
      });
    });

    body.querySelectorAll('[data-j-del-closed]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.jDelClosed);
        if (!confirm('Remove this closed trade from journal?')) return;
        State.updateActivePortfolio(p => ({ ...p, closed: p.closed.filter((_, i) => i !== idx) }));
        renderJournal(body);
      });
    });

    body.querySelector('#jExportCsv')?.addEventListener('click', () => {
      if (!BC?.toCSV || !BC?.downloadFile) return;
      const csv = BC.toCSV(
        ['Symbol', 'Entry Date', 'Exit Date', 'Qty', 'Entry', 'Stop', 'Exit', 'Charges', 'PnL', 'R', 'Note'],
        closed.map(t => [t.symbol, t.entryDate || t.date || '', t.exitDate || '', t.qty, t.entry, t.stop, t.exit, t.charges ?? '', t.pnl, t.r ?? '', t.note || ''])
      );
      BC.downloadFile(`t1-journal-${istToday()}.csv`, csv, 'text/csv;charset=utf-8');
    });
  }

  // =========================================================================
  // 2. EDGE LAB (reuses scripts/trade_lab.js directly on IndexedDB EOD bars)
  // =========================================================================
  function equitySvg(trades) {
    if (trades.length < 2) return '';
    const W = 640, H = 180, padL = 48, padR = 16, padT = 16, padB = 24;
    const iw = W - padL - padR, ih = H - padT - padB;
    let eq = 0;
    const vals = [0];
    const sorted = [...trades].sort((a, b) => a.to.localeCompare(b.to));
    for (const t of sorted) {
      eq += Math.max(-10, Math.min(10, t.r));
      vals.push(eq);
    }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo -= 1; hi += 1; }
    const xOf = i => padL + (i / (vals.length - 1)) * iw;
    const yOf = v => padT + ih - ((v - lo) / (hi - lo)) * ih;
    const pts = vals.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    const stroke = eq >= 0 ? 'var(--up)' : 'var(--down)';
    return `<div class="svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Edge Lab cumulative R equity curve">
      <line x1="${padL}" y1="${yOf(0).toFixed(1)}" x2="${W - padR}" y2="${yOf(0).toFixed(1)}" stroke="var(--border)" stroke-dasharray="4 4"/>
      <text x="${padL - 8}" y="${(yOf(hi) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${fmtNum(hi, 1)}R</text>
      <text x="${padL - 8}" y="${(yOf(lo) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${fmtNum(lo, 1)}R</text>
      <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
    </svg></div>`;
  }

  async function renderEdgeLab(body, seq = renderSeq) {
    if (!TL) {
      body.innerHTML = renderError('Edge Lab engine unavailable', 'scripts/trade_lab.js did not load.');
      return;
    }
    body.innerHTML = renderLoading('Checking local EOD database', 'Edge Lab runs on your real IndexedDB price history (breakouts-eod-v1).');
    const summary = await Data.readEodSummary();
    if (seq !== renderSeq || !body.isConnected) return;

    if (!summary.count) {
      body.innerHTML = renderEmpty(
        'No local EOD price history loaded',
        'Edge Lab runs real causal backtests (scripts/trade_lab.js) against your browser IndexedDB breakouts-eod-v1 bars. Import a breakouts-eod-v1 JSON file in Backup or sync real history in the v1 terminal first.',
        `<a class="btn btn-sm btn-primary" href="#/settings/backup">Go to Backup / Import</a>
         <a class="btn btn-sm" href="./index.html">Sync in v1 terminal</a>`
      );
      return;
    }

    const r = labState.result;
    body.innerHTML = `
      ${sourceStrip([
        { label: 'Engine', value: 'scripts/trade_lab.js (long-only, 0.30% RT fee)' },
        { label: 'Local EOD DB', value: `${fmtInt(summary.count)} symbols` },
        { label: 'Adjustment', value: summary.meta?.adjusted === true ? 'Adjusted' : summary.meta?.adjusted === false ? 'Unadjusted' : 'Unknown' },
      ])}

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Backtest Configuration</h2>
          <span class="card-meta">20D breakout cross rule · max hold 60 sessions</span>
        </div>
        <div class="grid grid-4" style="align-items:end">
          <div class="field">
            <label for="elEntry">Entry rule</label>
            <select id="elEntry" class="select">
              ${Object.entries(TL.ENTRY).map(([k, v]) => `<option value="${k}" ${labState.entry === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="elStop">Stop rule</label>
            <select id="elStop" class="select">
              ${Object.entries(TL.STOP).map(([k, v]) => `<option value="${k}" ${labState.stop === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="elExit">Exit rule</label>
            <select id="elExit" class="select">
              ${Object.entries(TL.EXIT).map(([k, v]) => `<option value="${k}" ${labState.exit === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <button type="button" class="btn btn-primary" id="elRunBtn" ${labState.running ? 'disabled' : ''}>${labState.running ? 'Running…' : 'Run backtest'}</button>
          </div>
        </div>
        <p class="card-meta" style="margin:16px 0 0">Research only: daily-bar fills, survivorship bias possible if delisted stocks are missing from your imported universe.</p>
      </div>

      ${labState.error ? renderError('Backtest error', labState.error) : ''}

      ${r ? `
        <div class="grid grid-4" style="margin-top:16px">
          <div class="kpi"><div class="kpi-label">Trades Simulated</div><div class="kpi-value tnum">${fmtInt(r.stats.n)}</div><div class="kpi-foot">${fmtInt(r.eventsCount)} signals found</div></div>
          <div class="kpi"><div class="kpi-label">Expectancy (R)</div><div class="kpi-value tnum ${r.stats.exp > 0 ? 'txt-up' : r.stats.exp < 0 ? 'txt-down' : ''}">${Number.isFinite(r.stats.exp) ? `${fmtNum(r.stats.exp, 2)}R` : 'Not available'}</div><div class="kpi-foot">95% CI: ${Number.isFinite(r.stats.lo95) ? `${fmtNum(r.stats.lo95, 2)} to ${fmtNum(r.stats.hi95, 2)}` : '—'}</div></div>
          <div class="kpi"><div class="kpi-label">Win Rate</div><div class="kpi-value tnum">${Number.isFinite(r.stats.win) ? `${fmtNum(r.stats.win, 1)}%` : 'Not available'}</div><div class="kpi-foot">Median: ${Number.isFinite(r.stats.median) ? `${fmtNum(r.stats.median, 2)}R` : '—'}</div></div>
          <div class="kpi"><div class="kpi-label">Max Drawdown (R)</div><div class="kpi-value tnum txt-down">${Number.isFinite(r.stats.dd) ? `-${fmtNum(r.stats.dd, 2)}R` : 'Not available'}</div><div class="kpi-foot">PF: ${Number.isFinite(r.stats.pf) ? fmtNum(r.stats.pf, 2) : '—'}</div></div>
        </div>
        ${r.trades.length >= 2 ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2 class="card-title">Cumulative Equity Curve (R-multiple, capped ±10R)</h2></div>${equitySvg(r.trades)}</div>` : ''}
      ` : ''}
    `;

    body.querySelector('#elEntry')?.addEventListener('change', e => { labState.entry = e.target.value; });
    body.querySelector('#elStop')?.addEventListener('change', e => { labState.stop = e.target.value; });
    body.querySelector('#elExit')?.addEventListener('change', e => { labState.exit = e.target.value; });
    body.querySelector('#elRunBtn')?.addEventListener('click', async () => {
      labState.running = true;
      labState.error = '';
      renderEdgeLab(body, seq);
      try {
        const all = await Data.readAllEodData();
        const universe = Object.entries(all.data).map(([s, a]) => ({ s, g: '', a }));
        const events = TL.breakouts(universe);
        const trades = [];
        for (const ev of events) {
          const t = TL.simulate(ev, labState.entry, labState.stop, labState.exit);
          if (t) trades.push({ ...t, s: ev.s });
        }
        const stats = TL.stats(trades, events.length);
        labState.result = { eventsCount: events.length, trades, stats };
      } catch (err) {
        labState.error = err?.message || String(err);
      } finally {
        labState.running = false;
        if (seq === renderSeq && body.isConnected) renderEdgeLab(body, seq);
      }
    });
  }

  // =========================================================================
  // 3. TOOLS (Position Size & Indian CNC Charges + Watchlist Manager)
  // =========================================================================
  function renderTools(body) {
    const pf = State.getActivePortfolio();
    const cap = sizerState.capital !== '' ? Number(sizerState.capital) : (Number(pf.capital) || 500000);
    const riskPct = Number(sizerState.riskPct) || 1;
    const entry = Number(sizerState.entry);
    const stop = Number(sizerState.stop);
    const target = Number(sizerState.target);
    const sizing = (BC?.positionSize && entry > 0 && stop > 0 && entry > stop)
      ? BC.positionSize({ capital: cap, riskPct, entry, stop, target: target > entry ? target : NaN, includeCharges: sizerState.includeCharges })
      : null;
    const wl = State.getWatchlistEntries();

    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Position Size &amp; Indian CNC Charges Calculator</h2>
          <span class="card-meta">Reuses <code>BC.positionSize</code> &amp; <code>BC.calcIndianCharges</code></span>
        </div>
        <div class="grid grid-3">
          <div class="field"><label for="tCap">Capital (₹)</label><input id="tCap" class="input" type="number" min="1" step="1000" value="${esc(cap)}"></div>
          <div class="field"><label for="tRisk">Risk per trade (%)</label><input id="tRisk" class="input" type="number" min="0.1" max="20" step="0.1" value="${esc(sizerState.riskPct)}"></div>
          <div class="field"><label for="tEntry">Entry Price (₹)</label><input id="tEntry" class="input" type="number" min="0" step="0.05" value="${esc(sizerState.entry)}" placeholder="e.g. 500"></div>
          <div class="field"><label for="tStop">Stop Loss (₹)</label><input id="tStop" class="input" type="number" min="0" step="0.05" value="${esc(sizerState.stop)}" placeholder="e.g. 475"></div>
          <div class="field"><label for="tTarget">Target (₹, optional)</label><input id="tTarget" class="input" type="number" min="0" step="0.05" value="${esc(sizerState.target)}" placeholder="e.g. 575"></div>
          <div class="field" style="justify-content:flex-end">
            <label style="display:flex;align-items:center;gap:8px;height:36px;color:var(--text)">
              <input id="tCharges" type="checkbox" ${sizerState.includeCharges ? 'checked' : ''}>
              <span>Include illustrative CNC charges</span>
            </label>
          </div>
        </div>
        <div id="tSizingOut" style="margin-top:16px">
          ${sizing ? `
            <div class="grid grid-4">
              <div class="kpi"><div class="kpi-label">Quantity</div><div class="kpi-value tnum">${fmtInt(sizing.qty)}</div><div class="kpi-foot">${sizing.capped ? 'Capped by capital' : 'By risk budget'}</div></div>
              <div class="kpi"><div class="kpi-label">Position Value</div><div class="kpi-value tnum">${esc(fmtINR(sizing.positionVal, 0))}</div><div class="kpi-foot">${fmtNum(sizing.allocationPct, 1)}% of capital</div></div>
              <div class="kpi"><div class="kpi-label">Risk at Stop</div><div class="kpi-value tnum txt-down">${esc(fmtINR(sizing.actualRisk, 0))}</div><div class="kpi-foot">${fmtNum(sizing.actualRiskPct, 2)}% · Stop ${fmtNum(sizing.stopPct, 2)}%</div></div>
              <div class="kpi"><div class="kpi-label">Breakeven / R:R</div><div class="kpi-value tnum" style="font-size:18px">₹${fmtNum(sizing.breakeven, 2)}</div><div class="kpi-foot">${Number.isFinite(sizing.rr) ? `R:R ${fmtNum(sizing.rr, 2)} · Net ${esc(fmtINR(sizing.targetProfit, 0))}` : 'Add target for R:R'}</div></div>
            </div>
          ` : `<p class="card-meta" style="margin:0">Enter an Entry price above the Stop Loss price to calculate position size and charges.</p>`}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Watchlist Manager (${wl.length})</h2>
          <span class="card-meta">Reads &amp; writes <code>breakouts-research-v1</code></span>
        </div>
        ${wl.length ? `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Symbol</th><th>Scope</th><th>Theme / Note</th><th>Actions</th></tr></thead>
              <tbody>
                ${wl.map(w => `<tr>
                  <td><strong>${esc(w.symbol)}</strong></td>
                  <td class="txt-muted">${esc(w.mode)}</td>
                  <td class="txt-muted">${esc(w.theme || w.note || '—')}</td>
                  <td>
                    <div class="row">
                      <a class="btn btn-sm" href="${esc(Router.buildHash('charts', { symbol: w.symbol }))}">Chart</a>
                      <a class="btn btn-sm" href="${esc(Router.buildHash('fundamentals', { symbol: w.symbol }))}">Fundamentals</a>
                      <button type="button" class="btn btn-sm" data-wl-remove="${esc(w.symbol)}">Remove</button>
                    </div>
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        ` : renderEmpty('Watchlist is empty', 'Click "Watch" on any symbol in Charts or Fundamentals to save it here.')}
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Display Preferences</h2>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm ${State.getTheme() === 'dark' ? 'btn-active' : ''}" id="tDarkBtn">Dark theme (default)</button>
          <button type="button" class="btn btn-sm ${State.getTheme() === 'light' ? 'btn-active' : ''}" id="tLightBtn">Light theme</button>
        </div>
      </div>
    `;

    const bindNum = (id, key) => {
      body.querySelector(id)?.addEventListener('change', e => { sizerState[key] = e.target.value; renderTools(body); });
    };
    bindNum('#tCap', 'capital');
    bindNum('#tRisk', 'riskPct');
    bindNum('#tEntry', 'entry');
    bindNum('#tStop', 'stop');
    bindNum('#tTarget', 'target');
    body.querySelector('#tCharges')?.addEventListener('change', e => { sizerState.includeCharges = e.target.checked; renderTools(body); });

    body.querySelectorAll('[data-wl-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        State.toggleStar(btn.dataset.wlRemove);
        renderTools(body);
      });
    });
    body.querySelector('#tDarkBtn')?.addEventListener('click', () => { State.setTheme('dark'); renderTools(body); });
    body.querySelector('#tLightBtn')?.addEventListener('click', () => { State.setTheme('light'); renderTools(body); });
  }

  // =========================================================================
  // 4. DATA HEALTH (live feed probes + IndexedDB + localStorage inventory)
  // =========================================================================
  async function renderDataHealth(body, force, seq = renderSeq) {
    body.innerHTML = renderLoading('Checking feeds and browser storage', 'Probing all repository and CI JSON endpoints plus local IndexedDB.');

    const [feedResults, eodSummary] = await Promise.all([
      Promise.all(Data.FEEDS.map(f => Data.fetchFeed(f.id, { force }))),
      Data.readEodSummary(),
    ]);
    if (seq !== renderSeq || !body.isConnected) return;
    const storageKeys = State.listTerminalStorageKeys();
    const totalBytes = storageKeys.reduce((s, k) => s + k.bytes, 0);
    const okCount = feedResults.filter(r => r.ok).length;

    const dqEntry = feedResults.find(r => r.id === 'dataQuality');
    const dq = dqEntry?.ok && dqEntry.data?.datasets && typeof dqEntry.data.datasets === 'object' ? dqEntry.data : null;
    const dqBadge = st => {
      const s = String(st || '').toLowerCase();
      if (s === 'healthy') return statusBadge('up', 'Healthy', '✓');
      if (s === 'partial' || s === 'attention') return statusBadge('caution', st, '!');
      if (s === 'stale' || s === 'unavailable' || s === 'error') return statusBadge('down', st, '✕');
      return statusBadge('neutral', st || 'Unknown', '•');
    };
    const dqCard = dq ? `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Production Data Quality Audit</h2>
          <div class="row">
            ${dqBadge(dq.overall_status)}
            <span class="card-meta tnum">${esc(String(dq.checked_at_utc || '').slice(0, 19).replace('T', ' '))} UTC</span>
          </div>
        </div>
        <div class="grid grid-4" style="margin-bottom:16px">
          <div class="kpi"><div class="kpi-label">Healthy</div><div class="kpi-value tnum txt-up">${fmtInt(dq.healthy ?? 0)}</div></div>
          <div class="kpi"><div class="kpi-label">Partial</div><div class="kpi-value tnum txt-caution">${fmtInt(dq.partial ?? 0)}</div></div>
          <div class="kpi"><div class="kpi-label">Stale</div><div class="kpi-value tnum">${fmtInt(dq.stale ?? 0)}</div></div>
          <div class="kpi"><div class="kpi-label">Unavailable</div><div class="kpi-value tnum ${dq.unavailable > 0 ? 'txt-down' : ''}">${fmtInt(dq.unavailable ?? 0)}</div></div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Dataset</th><th>Status</th><th>As of</th><th>Notes</th></tr></thead>
            <tbody>
              ${Object.entries(dq.datasets).map(([k, v]) => {
                const asOf = v?.as_of || v?.latest || v?.latest_date || v?.results_as_of || v?.window_end || '—';
                const note = Array.isArray(v?.notes) && v.notes.length ? v.notes.join(' ') : (v?.source || '—');
                return `<tr>
                  <td><strong>${esc(k.replace(/_/g, ' '))}</strong></td>
                  <td>${dqBadge(v?.status)}</td>
                  <td class="tnum" style="white-space:nowrap">${esc(asOf)}</td>
                  <td class="txt-muted">${esc(note)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : '';

    body.innerHTML = `
      <div class="grid grid-3" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Available Feeds</div><div class="kpi-value tnum">${okCount} / ${feedResults.length}</div><div class="kpi-foot">CI-only feeds show HTTP 404 locally</div></div>
        <div class="kpi"><div class="kpi-label">Local EOD Database</div><div class="kpi-value tnum">${eodSummary.available ? fmtInt(eodSummary.count) : 'Error'}</div><div class="kpi-foot">breakouts-eod-v1 symbols</div></div>
        <div class="kpi"><div class="kpi-label">Saved Browser Keys</div><div class="kpi-value tnum">${storageKeys.length}</div><div class="kpi-foot">${fmtNum(totalBytes / 1024, 1)} KB in localStorage</div></div>
      </div>

      ${dqCard}

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Feed Availability &amp; Freshness</h2>
          <button type="button" class="btn btn-sm" id="dhRefresh">Re-check all</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Feed</th><th>Status</th><th>As of</th><th>Coverage</th><th>Source</th><th class="num">Latency</th></tr></thead>
            <tbody>
              ${feedResults.map(r => `<tr>
                <td><strong>${esc(r.label)}</strong><div class="card-meta"><code>${esc(r.url)}</code></div></td>
                <td>${r.ok ? statusBadge('up', 'Available', '✓') : (r.status === 404 ? statusBadge('caution', 'Not published', '!') : statusBadge('down', r.error || 'Error', '✕'))}</td>
                <td class="tnum">${esc(r.asOf || '—')}</td>
                <td class="txt-muted">${esc(r.ok ? (r.count || 'Loaded') : r.error)}</td>
                <td class="txt-muted">${esc(r.source)}</td>
                <td class="num">${r.ms} ms</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Saved Browser Data Keys (localStorage)</h2>
          <span class="card-meta">All keys preserved across v1 and v2</span>
        </div>
        ${storageKeys.length ? `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Key</th><th class="num">Records</th><th class="num">Size</th></tr></thead>
              <tbody>
                ${storageKeys.map(k => `<tr>
                  <td><code>${esc(k.key)}</code></td>
                  <td class="num">${k.records !== null ? fmtInt(k.records) : '—'}</td>
                  <td class="num">${fmtNum(k.bytes / 1024, 2)} KB</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        ` : renderEmpty('No saved keys yet', 'Notes, watchlist, journal entries, and theme settings will appear here once saved.')}
      </div>
    `;

    body.querySelector('#dhRefresh')?.addEventListener('click', () => renderDataHealth(body, true, seq));
  }

  // =========================================================================
  // 5. BACKUP & RESTORE (full localStorage + legacy research + IndexedDB EOD)
  // =========================================================================
  async function renderBackup(body, seq = renderSeq) {
    const eodSummary = await Data.readEodSummary();
    if (seq !== renderSeq || !body.isConnected) return;
    const keys = State.listTerminalStorageKeys();

    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Export Backups</h2>
          <span class="card-meta">All exports stay strictly on your device</span>
        </div>
        <div class="grid grid-3">
          <div class="kpi">
            <div class="kpi-label">Full Local Backup</div>
            <div class="kpi-value tnum" style="font-size:18px">${keys.length} keys</div>
            <div class="kpi-foot">Notes, watchlist, journal, screens, theme</div>
            <button type="button" class="btn btn-primary btn-sm" id="bkExportAll" style="margin-top:16px">Export all JSON</button>
          </div>
          <div class="kpi">
            <div class="kpi-label">Research &amp; Watchlist (v1 format)</div>
            <div class="kpi-value tnum" style="font-size:18px">${Object.keys(State.getResearchStore()).length} rows</div>
            <div class="kpi-foot">breakouts-research-v1</div>
            <button type="button" class="btn btn-sm" id="bkExportResearch" style="margin-top:16px">Export research JSON</button>
          </div>
          <div class="kpi">
            <div class="kpi-label">EOD Price Database (IndexedDB)</div>
            <div class="kpi-value tnum" style="font-size:18px">${fmtInt(eodSummary.count)} symbols</div>
            <div class="kpi-foot">breakouts-eod-v1 format</div>
            <button type="button" class="btn btn-sm" id="bkExportEod" style="margin-top:16px" ${eodSummary.count ? '' : 'disabled'}>Export EOD JSON</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Restore / Import Backup</h2>
          <span class="card-meta">Validates schema before writing</span>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label for="bkImportLocal">Import full backup or research JSON (<code>t1-v2-local-backup</code> / <code>breakouts-research.json</code>)</label>
            <input id="bkImportLocal" class="input" type="file" accept=".json,application/json" style="padding-top:6px">
            <div id="bkLocalMsg" class="card-meta"></div>
          </div>
          <div class="field">
            <label for="bkImportEod">Import EOD price backup (<code>breakouts-eod-v1</code> JSON)</label>
            <input id="bkImportEod" class="input" type="file" accept=".json,application/json" style="padding-top:6px">
            <div id="bkEodMsg" class="card-meta"></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Storage Maintenance</h2>
        </div>
        <div class="row-between">
          <span class="card-meta">Clearing imported EOD prices deletes only IndexedDB <code>breakouts-eod-v1</code>. Notes, watchlist, and journal are retained.</span>
          <button type="button" class="btn btn-sm" id="bkClearEod" ${eodSummary.count ? '' : 'disabled'}>Clear imported EOD</button>
        </div>
      </div>
    `;

    const downloadJson = (name, obj) => {
      if (BC?.downloadFile) {
        BC.downloadFile(name, JSON.stringify(obj, null, 2), 'application/json');
      } else {
        const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 500);
      }
    };

    const stamp = istToday();
    body.querySelector('#bkExportAll')?.addEventListener('click', () => {
      downloadJson(`t1-backup-${stamp}.json`, State.exportAllSettingsAndData());
      State.toast('Exported full local backup.');
    });
    body.querySelector('#bkExportResearch')?.addEventListener('click', () => {
      downloadJson(`breakouts-research-${stamp}.json`, State.getResearchStore());
      State.toast('Exported research & watchlist JSON.');
    });
    body.querySelector('#bkExportEod')?.addEventListener('click', async () => {
      try {
        const all = await Data.readAllEodData();
        downloadJson(`breakouts-eod-${stamp}.json`, {
          format: 'breakouts-eod-v1',
          adjusted: all.meta?.adjusted ?? null,
          source: all.meta?.source || 'Exported from v2',
          data: all.data,
        });
        State.toast(`Exported ${all.count} symbols.`);
      } catch (err) {
        State.toast(`EOD export failed: ${err?.message || err}`);
      }
    });

    body.querySelector('#bkImportLocal')?.addEventListener('change', async e => {
      const msg = body.querySelector('#bkLocalMsg');
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const obj = JSON.parse(await file.text());
        const res = State.restoreLocalBackup(obj);
        msg.textContent = res.kind === 'full' ? `Restored ${res.count} storage keys.` : `Merged ${res.count} research entries.`;
        State.toast(msg.textContent);
        if (seq === renderSeq && body.isConnected) renderBackup(body, seq);
      } catch (err) {
        msg.textContent = `Error: ${err?.message || err}`;
      }
    });

    body.querySelector('#bkImportEod')?.addEventListener('change', async e => {
      const msg = body.querySelector('#bkEodMsg');
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const obj = JSON.parse(await file.text());
        const count = await Data.writeEodBackup(obj);
        msg.textContent = `Imported ${count} symbols into breakouts-eod-v1.`;
        State.toast(msg.textContent);
        if (seq === renderSeq && body.isConnected) renderBackup(body, seq);
      } catch (err) {
        msg.textContent = `Error: ${err?.message || err}`;
      }
    });

    body.querySelector('#bkClearEod')?.addEventListener('click', async () => {
      if (!confirm('Clear all imported EOD prices in IndexedDB? Research notes, watchlist, and journal entries will stay intact.')) return;
      try {
        await Data.clearEodDB();
        State.toast('Cleared imported EOD prices.');
        if (seq === renderSeq && body.isConnected) renderBackup(body, seq);
      } catch (err) {
        State.toast(`Clear failed: ${err?.message || err}`);
      }
    });
  }

  window.T1Views = window.T1Views || {};
  window.T1Views.settings = { render };
})();
