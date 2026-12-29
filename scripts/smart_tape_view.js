/* Breakout Charts T1 — Market Lab Smart Money Tape & Historical EOD Replay (#smartmoney)
 * Adapted from heysanjeevv/market-lab web/smart.html, sm/feed.py, and sm/replay.py (MIT License).
 * Runs honestly on loaded EOD bars (no fabricated intraday ticks). Replay steps across saved EOD sessions.
 */
(() => {
  'use strict';
  const BC = window.BC;
  const ML = window.MLData;

  const state = {
    selectedSector: '',
    hoveredSector: '',
    replayIdx: -1,      // -1 = latest session
    playing: false,
    speed: 1,
    timer: null,
  };

  function chipSectorOf(sym, fallbackInd) {
    const c = ML?.smChips || {};
    if (c.INSURANCE?.includes(sym)) return 'INSURANCE';
    if (c.CAP_MKTS?.includes(sym)) return 'CAP MKTS';
    if (c.PSU_BANK?.includes(sym)) return 'PSU BANK';
    if (c.DEFENCE?.includes(sym)) return 'DEFENCE';
    if (c.NEW_AGE?.includes(sym)) return 'NEW-AGE';
    if (c.LOGISTICS?.includes(sym)) return 'LOGISTICS';
    if (c.TELECOM?.includes(sym)) return 'TELECOM';
    const raw = String(fallbackInd || '').toUpperCase();
    if (raw.includes('PHARMA')) return 'PHARMA';
    if (raw.includes('HEALTH') || raw.includes('HOSP')) return 'HEALTHCARE';
    if (raw.includes('BANK')) return 'BANK';
    if (raw.includes('NBFC') || raw.includes('FINAN')) return 'NBFC';
    if (/\b(?:IT|I\.T\.)\b/.test(raw) || raw.includes('TECH') || raw.includes('SOFT') || raw.includes('INFO')) return 'IT';
    if (raw.includes('AUTO')) return 'AUTO';
    if (raw.includes('OIL') || raw.includes('GAS') || raw.includes('ENERG')) return 'OIL & GAS';
    if (raw.includes('METAL') || raw.includes('STEEL') || raw.includes('MIN')) return 'METAL';
    if (raw.includes('CHEM')) return 'CHEM';
    if (raw.includes('POWER') || raw.includes('ELEC')) return 'POWER';
    if (raw.includes('CEMENT') || raw.includes('CONST')) return 'CEMENT';
    if (raw.includes('REAL')) return 'REALTY';
    if (raw.includes('FMCG') || raw.includes('FOOD')) return 'FMCG';
    if (raw.includes('CAP') || raw.includes('ENG') || raw.includes('DEF')) return 'CAP GOODS';
    if (raw.includes('CONS') || raw.includes('RETAIL') || raw.includes('HOTEL')) return 'CONSUMER';
    return 'OTHERS';
  }

  function buildSessionFrame(snap, shiftFromEnd = 0) {
    const rows = [];
    const secMap = new Map();
    const events = [];
    let latestDate = '';

    const secLookup = new Map();
    for (const s of (snap.sectors || [])) for (const m of (s.members || [])) secLookup.set(m.symbol, s.name);

    const refBars = snap.active.map(x => snap.series(x.symbol) || []).sort((a, b) => b.length - a.length)[0] || [];
    const targetDate = shiftFromEnd < refBars.length ? refBars[refBars.length - 1 - shiftFromEnd]?.[0] || '' : '';
    if (targetDate) latestDate = targetDate;
    for (const x of snap.active) {
      if (x.excluded) continue;
      const bars = snap.series(x.symbol) || [];
      if (bars.length < 25) continue;
      const end = targetDate ? bars.findIndex(b => b?.[0] === targetDate) : bars.length - 1 - shiftFromEnd;
      if (end < 24) continue;
      const cur = bars[end], prev = bars[end - 1];
      if (!cur || !prev || prev[4] <= 0) continue;
      if (!targetDate && cur[0] > latestDate) latestDate = cur[0];
      const pct = ((cur[4] / prev[4]) - 1) * 100;
      // 20D avg range %
      let rngSum = 0, cnt = 0;
      for (let i = Math.max(1, end - 20); i < end; i++) {
        if (bars[i][4] > 0) { rngSum += ((bars[i][2] - bars[i][3]) / bars[i][4]) * 100; cnt++; }
      }
      const avgRng = cnt ? Math.max(0.6, rngSum / cnt) : 2.0;
      const disp = pct / avgRng;
      const tax = window.BCGroups?.resolveTaxonomy?.(x.symbol, x, BC.getMcSnapshot()?.m?.[x.symbol]);
      const fallbackDemo = snap.isDemo ? ['Capital Goods', 'Pharma & Healthcare', 'IT Services', 'Financial Services'][([...x.symbol].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0)) % 4] : '';
      const chip = chipSectorOf(x.symbol, x.industry || secLookup.get(x.symbol) || tax?.sector || fallbackDemo);
      const subBars = bars.slice(Math.max(0, end - 35), end + 1);
      const rec = {
        sym: x.symbol,
        name: x.name || tax?.name || '',
        sector: chip,
        close: cur[4],
        open: cur[1],
        pct,
        avgRng,
        disp,
        bars: subBars,
        smc: null,
      };
      rows.push(rec);
      if (!secMap.has(chip)) secMap.set(chip, { name: chip, sum: 0, up: 0, down: 0, stocks: [] });
      const sb = secMap.get(chip);
      sb.sum += pct;
      if (pct > 0) sb.up++; else if (pct < 0) sb.down++;
      sb.stocks.push(rec);
    }

    const bull = rows.filter(r => r.pct > 0).sort((a, b) => b.disp - a.disp);
    const bear = rows.filter(r => r.pct <= 0).sort((a, b) => a.disp - b.disp);

    // Run SMC structure read only on top 20 bull & top 20 bear (fast, mirrors sm/feed.py)
    const analyzeTop = list => {
      for (const r of list.slice(0, 20)) {
        if (window.SmartMoney?.analyze && r.bars.length >= 35) {
          const a = window.SmartMoney.analyze(r.bars);
          if (!a.error) {
            r.smc = a;
            if (a.event && a.event !== 'No confirmed structure break') {
              events.push({ sym: r.sym, kind: a.event.includes('CHoCH') ? 'CHoCH' : 'BOS', text: a.event, bull: r.pct > 0 });
            }
            for (const sw of (a.sweeps || []).slice(0, 1)) {
              events.push({ sym: r.sym, kind: 'SWEEP', text: sw.side, bull: sw.side.includes('Sell-side') });
            }
          }
        }
      }
    };
    analyzeTop(bull);
    analyzeTop(bear);

    const chips = [...secMap.values()].map(s => ({
      name: s.name,
      pct: s.stocks.length ? s.sum / s.stocks.length : 0,
      up: s.up,
      down: s.down,
      n: s.stocks.length,
      stocks: s.stocks.sort((a, b) => b.pct - a.pct),
    })).sort((a, b) => b.pct - a.pct);

    return { date: latestDate, rows, bull, bear, chips, events: events.slice(0, 40) };
  }

  function sparkSVG(bars, isBull, big = false) {
    if (!bars || bars.length < 4) return '';
    const W = big ? 210 : 90, H = big ? 44 : 20;
    const vals = bars.map(b => (typeof b === 'number' ? b : b[4])).filter(BC.finite);
    if (vals.length < 4) return '';
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * (W - 2) + 1).toFixed(1)},${(H - 2 - ((v - lo) / span) * (H - 4)).toFixed(1)}`).join(' ');
    const col = isBull ? 'var(--bc-pos)' : 'var(--bc-neg)';
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:${H}px;display:block"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="${big ? 1.8 : 1.3}" stroke-linejoin="round"/></svg>`;
  }

  function beadsSVG(frame) {
    const W = 740, H = 82, pl = 24, pr = 24;
    const iw = W - pl - pr;
    const xOf = v => pl + ((Math.max(-4, Math.min(4, v)) + 4) / 8) * iw;
    let circles = '';
    if (Array.isArray(frame.beadsBins) && frame.beadsBins.length === 81) {
      circles = frame.beadsBins.map((cnt, bi) => {
        if (!cnt) return '';
        const pct = -4 + bi * 0.1;
        const bx = xOf(pct);
        const col = pct > 0.05 ? 'var(--bc-pos)' : pct < -0.05 ? 'var(--bc-neg)' : 'var(--bc-muted)';
        const dots = Math.min(9, Math.max(1, Math.ceil(cnt / Math.max(1, Math.ceil((frame.total || 200) / 140)))));
        let s = '';
        for (let d = 0; d < dots; d++) {
          s += `<circle cx="${bx.toFixed(1)}" cy="${(H - 18 - d * 5.2).toFixed(1)}" r="2.2" fill="${col}" fill-opacity="0.78"><title>${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%: ${cnt} stocks</title></circle>`;
        }
        return s;
      }).join('');
    } else {
      const cols = new Map();
      circles = (frame.rows || []).map(r => {
        const bx = Math.round(xOf(r.pct) / 6) * 6;
        const cnt = cols.get(bx) || 0;
        cols.set(bx, cnt + 1);
        const y = H - 18 - Math.min(cnt, 9) * 5.2;
        const col = r.pct > 0 ? 'var(--bc-pos)' : r.pct < 0 ? 'var(--bc-neg)' : 'var(--bc-muted)';
        return `<circle cx="${bx}" cy="${y.toFixed(1)}" r="2.2" fill="${col}" fill-opacity="0.78"><title>${BC.esc(r.sym)} ${BC.fmtSigned(r.pct, 2, '%')}</title></circle>`;
      }).join('');
    }
    const med = BC.finite(frame.medianPct)
      ? frame.medianPct
      : (() => { const vals = (frame.rows || []).map(r => r.pct).sort((a, b) => a - b); return vals.length ? vals[vals.length >> 1] : 0; })();
    const leadSec = frame.chips[0], lagSec = frame.chips.at(-1);
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">
      <line x1="${pl}" y1="${H - 14}" x2="${W - pr}" y2="${H - 14}" stroke="var(--bc-line-strong)"/>
      ${[-4, -2, 0, 2, 4].map(t => `<line x1="${xOf(t)}" y1="6" x2="${xOf(t)}" y2="${H - 14}" stroke="var(--bc-line)" stroke-dasharray="${t === 0 ? '' : '2,3'}"/><text x="${xOf(t)}" y="${H - 2}" text-anchor="middle" font-size="9.5" fill="var(--bc-muted)">${t > 0 ? '+' : ''}${t}%</text>`).join('')}
      ${circles}
      <circle cx="${xOf(med).toFixed(1)}" cy="12" r="4.5" fill="#38bdf8" stroke="var(--bc-workspace)" stroke-width="1.4"><title>Universe median: ${BC.fmtSigned(med, 2, '%')}</title></circle>
      ${leadSec ? `<polygon points="0,-5 5,0 0,5 -5,0" fill="var(--bc-pos)" transform="translate(${xOf(leadSec.pct).toFixed(1)},12)"><title>Leading sector: ${BC.esc(leadSec.name)} ${BC.fmtSigned(leadSec.pct, 2, '%')}</title></polygon>` : ''}
      ${lagSec ? `<polygon points="0,-5 5,0 0,5 -5,0" fill="var(--bc-neg)" transform="translate(${xOf(lagSec.pct).toFixed(1)},12)"><title>Lagging sector: ${BC.esc(lagSec.name)} ${BC.fmtSigned(lagSec.pct, 2, '%')}</title></polygon>` : ''}
    </svg>`;
  }

  function renderTile(r, rank, isBull, isBig, dimmed) {
    const dots = Math.min(5, Math.max(1, Math.ceil(Math.abs(r.disp) / 0.8)));
    const smc = r.smc;
    const stTag = smc?.event && smc.event !== 'No confirmed structure break' ? (smc.event.includes('CHoCH') ? 'CHoCH' : 'BOS') : (smc?.bias?.startsWith('Bull') ? 'HH/HL' : smc?.bias?.startsWith('Bear') ? 'LH/LL' : '—');
    const obN = smc?.obN ?? smc?.openBlocks?.length ?? 0;
    const fvgN = smc?.fvgN ?? smc?.activeFvg?.length ?? 0;
    const liqN = smc?.liqN ?? smc?.sweeps?.length ?? 0;
    return `<button type="button" class="mt-tile ${isBull ? 'bull' : 'bear'} ${isBig ? 'big' : ''} ${dimmed ? 'dim' : ''}" data-openchart="${BC.esc(r.sym)}">
      <div class="mt-tile-top">
        <span class="mt-rank">#${rank}</span>
        <strong>${BC.esc(r.sym)}</strong>
        <span class="${isBull ? 'bc-pos' : 'bc-neg'}">${BC.fmtSigned(r.pct, 2, '%')}</span>
      </div>
      <div class="mt-tile-sub">
        <span class="muted">${BC.esc(r.sector)}</span>
        <span class="mt-dots" title="Displacement ${r.disp.toFixed(2)}× avg range">${'●'.repeat(dots)}<span class="muted">${'○'.repeat(5 - dots)}</span></span>
      </div>
      ${sparkSVG(r.c35 || r.bars, isBull, isBig)}
      <div class="mt-tile-foot">
        <span>ST:<b>${stTag}</b></span>
        <span>OB:<b>${obN}</b></span>
        <span>FVG:<b>${fvgN}</b></span>
        <span>LIQ:<b>${liqN}</b></span>
      </div>
    </button>`;
  }

  let _srv = { data: null, version: '', loading: false, failed: false };
  function remoteVer() {
    try { return typeof remoteSnapshot !== 'undefined' && remoteSnapshot?.version ? remoteSnapshot.version : ''; } catch { return ''; }
  }
  function ensureServerTape(snap) {
    if (snap.isDemo) return;
    const ver = remoteVer();
    if (_srv.data && (!ver || _srv.data.version === ver || _srv.requestedVer === ver)) return;
    if (_srv.loading || (_srv.failed && _srv.requestedVer === ver)) return;
    if (typeof fetch !== 'function') return;
    _srv.loading = true;
    _srv.requestedVer = ver;
    fetch('./eod/smarttape.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 1 && Array.isArray(j.frames) && j.frames.length) {
          _srv.data = j;
          _srv.version = j.version || ver;
          _srv.failed = false;
          const hv = document.getElementById('hubView');
          if (hv && window.BCHub?.current?.() === 'smartmoney') render(hv);
        } else {
          _srv.failed = true;
        }
      })
      .catch(() => { _srv.failed = true; })
      .finally(() => { _srv.loading = false; });
  }

  function stopReplay() {
    state.playing = false;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }

  function render(host) {
    const snap = BC.snapshot();
    ensureServerTape(snap);
    const ver = remoteVer();
    const useSrv = !snap.isDemo && _srv.data && (!ver || _srv.data.version === ver);
    let maxReplay = 0, shift = 0, datesAvail = [], frame = null;

    if (useSrv) {
      const frames = _srv.data.frames;
      maxReplay = Math.max(0, frames.length - 1);
      shift = state.replayIdx < 0 ? 0 : Math.min(maxReplay, Math.max(0, state.replayIdx));
      for (let s = maxReplay; s >= 0; s--) {
        datesAvail.push({ shift: s, date: frames[s].date });
      }
      const rawF = frames[shift];
      frame = {
        ...rawF,
        chips: (rawF.chips || []).map(c => ({
          ...c,
          stocks: (c.stocks || []).map(st => Array.isArray(st) ? { sym: st[0], close: st[1], pct: st[2] } : st),
        })),
      };
    } else {
      const refBars = snap.active.map(x => snap.series(x.symbol) || []).sort((a, b) => b.length - a.length)[0] || [];
      maxReplay = Math.min(39, Math.max(0, refBars.length - 30));
      shift = state.replayIdx < 0 ? 0 : Math.min(maxReplay, Math.max(0, state.replayIdx));
      for (let s = maxReplay; s >= 0; s--) {
        const dt = refBars[refBars.length - 1 - s]?.[0];
        if (dt) datesAvail.push({ shift: s, date: dt });
      }
      frame = buildSessionFrame(snap, shift);
    }
    const activeSec = state.selectedSector || state.hoveredSector || '';
    const pinnedObj = state.selectedSector ? frame.chips.find(c => c.name === state.selectedSector) : null;

    const maxDisp = Math.max(1, ...frame.bull.slice(0, 20).map(x => Math.abs(x.disp)), ...frame.bear.slice(0, 20).map(x => Math.abs(x.disp)));
    const cols = [[0, 3], [3, 7], [7, 12], [12, 20]]; // Ranks 1-3 big, 4-7, 8-12, 13-20

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Smart Money Tape · ${shift === 0 ? (snap.isDemo ? 'Sample EOD' : 'Latest EOD') : 'Replay Session'}</div>
          <h1>Smart Money Flow &amp; Session Replay</h1>
          <p class="bc-sub">Normalized displacement (<code>1D % ÷ 20D avg range</code>), sector chips, beads distribution, waterfall, 4-column ranked SMC tiles, and historical EOD replay. Live 1-minute broker tape runs in <code>local-companion/market-lab/</code>.</p>
        </div>
        <div class="bc-head-actions">
          <span class="bc-pill pos">Bullish: ${(frame.bullCount ?? frame.bull.length).toLocaleString('en-IN')}</span>
          <span class="bc-pill neg">Bearish: ${(frame.bearCount ?? frame.bear.length).toLocaleString('en-IN')}</span>
        </div>
      </div>

      <section class="bc-panel mt-replay">
        <div class="bc-controls">
          <button type="button" class="bc-btn sm primary" id="mtPlay">${state.playing ? '❚❚ Pause' : '▶ Replay'}</button>
          <select class="bc-select" id="mtDate" style="height:30px">
            ${datesAvail.map(d => `<option value="${d.shift}" ${d.shift === shift ? 'selected' : ''}>${BC.esc(d.date)}${d.shift === 0 ? ' (Latest)' : ''}</option>`).join('')}
          </select>
          <input type="range" id="mtSlider" min="0" max="${maxReplay}" value="${maxReplay - shift}" style="flex:1;min-width:140px" aria-label="Replay session scrubber">
          <div class="ss-seg">${[1, 2, 4, 8].map(sp => `<button type="button" class="${state.speed === sp ? 'active' : ''}" data-mtspeed="${sp}">${sp}×</button>`).join('')}</div>
          ${shift !== 0 ? '<button type="button" class="bc-btn sm" id="mtLatest">Back to latest</button>' : ''}
        </div>
      </section>

      <div class="mt-layout">
        <aside class="mt-side">
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Sectors (${frame.chips.length})</h2>${state.selectedSector ? '<button type="button" class="bc-btn sm" id="mtClearSec">Clear</button>' : ''}</div>
            <div class="mt-chips">
              ${frame.chips.map(c => {
                const upW = Math.min(24, c.up) * 2.5, dnW = Math.min(24, c.down) * 2.5;
                return `<button type="button" class="mt-chip ${state.selectedSector === c.name ? 'active' : ''}" data-mtsec="${BC.esc(c.name)}">
                  <span class="nm">${BC.esc(c.name)}</span>
                  <span class="mt-chip-bar"><i class="up" style="width:${upW}px"></i><i class="dn" style="width:${dnW}px"></i></span>
                  <span class="num ${BC.clsSign(c.pct)}">${BC.fmtSigned(c.pct, 1, '%')}</span>
                </button>`;
              }).join('')}
            </div>
          </section>

          ${pinnedObj ? `<section class="bc-panel">
            <div class="bc-panel-head"><h2>${BC.esc(pinnedObj.name)} (${pinnedObj.n})</h2></div>
            <div class="smr-wf">${pinnedObj.stocks.slice(0, 18).map(s => `<button type="button" class="smr-wf-row" data-openchart="${BC.esc(s.sym)}"><span class="smr-wf-sym">${BC.esc(s.sym)}</span><span class="muted">₹${BC.fmt(s.close, 0)}</span><span class="num ${BC.clsSign(s.pct)}">${BC.fmtSigned(s.pct, 1, '%')}</span></button>`).join('')}</div>
          </section>` : ''}

          <section class="bc-panel">
            <div class="bc-panel-head"><h2>What Just Happened</h2><span class="bc-panel-meta">Top-20 SMC</span></div>
            <div class="mt-events">
              ${frame.events.map(e => `<button type="button" class="mt-ev" data-openchart="${BC.esc(e.sym)}"><span class="bc-pill ${e.bull ? 'pos' : 'neg'}">${BC.esc(e.kind)}</span> <strong>${BC.esc(e.sym)}</strong> <span class="muted">${BC.esc(e.text)}</span></button>`).join('') || '<div class="bc-panel-meta">No BOS, CHoCH or liquidity sweep on top movers in this session.</div>'}
            </div>
          </section>
        </aside>

        <div class="mt-main">
          <section class="bc-panel" style="padding:10px 14px">
            <div class="bc-panel-head" style="margin-bottom:4px"><h3>Session Move Distribution (−4% to +4%)</h3><span class="bc-panel-meta">${BC.esc(frame.date)} · Blue dot = median · Diamonds = lead/lag sector</span></div>
            ${beadsSVG(frame)}
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Bullish Waterfall &amp; Ranked Tiles (Ranks 1–20)</h2><span class="bc-panel-meta">Top 3 big hero tiles with 35D sparkline + SMC tags</span></div>
            <div class="mt-wf-strip">
              ${frame.bull.slice(0, 20).map((r, i) => `<button type="button" class="mt-wf-col" data-openchart="${BC.esc(r.sym)}" title="${BC.esc(r.sym)} ${BC.fmtSigned(r.pct, 2, '%')} (${r.disp.toFixed(2)}×)"><i class="pos" style="height:${Math.max(10, (Math.abs(r.disp) / maxDisp) * 100).toFixed(0)}%"></i><span>${BC.esc(r.sym.slice(0, 5))}</span></button>`).join('')}
            </div>
            <div class="mt-grid-4">
              ${cols.map(([a, b], ci) => `<div class="mt-col ${ci === 0 ? 'hero' : ''}">
                ${frame.bull.slice(a, b).map((r, idx) => renderTile(r, a + idx + 1, true, ci === 0, activeSec && r.sector !== activeSec)).join('') || '<div class="bc-panel-meta">—</div>'}
              </div>`).join('')}
            </div>
          </section>

          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Bearish Waterfall &amp; Ranked Tiles (Ranks 1–20)</h2><span class="bc-panel-meta">Weakest displacement ranked first</span></div>
            <div class="mt-wf-strip">
              ${frame.bear.slice(0, 20).map((r) => `<button type="button" class="mt-wf-col" data-openchart="${BC.esc(r.sym)}" title="${BC.esc(r.sym)} ${BC.fmtSigned(r.pct, 2, '%')} (${r.disp.toFixed(2)}×)"><i class="neg" style="height:${Math.max(10, (Math.abs(r.disp) / maxDisp) * 100).toFixed(0)}%"></i><span>${BC.esc(r.sym.slice(0, 5))}</span></button>`).join('')}
            </div>
            <div class="mt-grid-4">
              ${cols.map(([a, b], ci) => `<div class="mt-col ${ci === 0 ? 'hero' : ''}">
                ${frame.bear.slice(a, b).map((r, idx) => renderTile(r, a + idx + 1, false, ci === 0, activeSec && r.sector !== activeSec)).join('') || '<div class="bc-panel-meta">—</div>'}
              </div>`).join('')}
            </div>
          </section>
        </div>
      </div>
    </div>`;

    host.querySelectorAll('[data-openchart]').forEach(b => b.onclick = () => {
      stopReplay();
      BC.openStock(b.dataset.openchart, { targetRoute: 'scan', forceChart: true, originRoute: 'smartmoney', originTitle: 'Smart Tape' });
    });
    host.querySelectorAll('[data-mtsec]').forEach(b => b.onclick = () => {
      const s = b.dataset.mtsec;
      state.selectedSector = state.selectedSector === s ? '' : s;
      render(host);
    });
    host.querySelector('#mtClearSec')?.addEventListener('click', () => { state.selectedSector = ''; render(host); });
    host.querySelector('#mtDate')?.addEventListener('change', e => { stopReplay(); state.replayIdx = +e.target.value; render(host); });
    host.querySelector('#mtSlider')?.addEventListener('input', e => { stopReplay(); state.replayIdx = maxReplay - (+e.target.value); render(host); });
    host.querySelector('#mtLatest')?.addEventListener('click', () => { stopReplay(); state.replayIdx = -1; render(host); });
    host.querySelectorAll('[data-mtspeed]').forEach(b => b.onclick = () => {
      state.speed = +b.dataset.mtspeed;
      if (state.playing) { stopReplay(); startReplay(host, maxReplay); } else render(host);
    });
    host.querySelector('#mtPlay')?.addEventListener('click', () => {
      if (state.playing) { stopReplay(); render(host); }
      else startReplay(host, maxReplay);
    });
  }

  function startReplay(host, maxReplay) {
    stopReplay();
    if (maxReplay <= 0) return;
    if (state.replayIdx <= 0) state.replayIdx = maxReplay;
    state.playing = true;
    render(host);
    state.timer = setInterval(() => {
      if (window.BCHub?.current?.() !== 'smartmoney') { stopReplay(); return; }
      if (state.replayIdx <= 0) { stopReplay(); render(host); return; }
      state.replayIdx--;
      render(host);
    }, Math.max(150, 1200 / state.speed));
  }

  BC.register('smartmoney', { render, title: 'Smart Money Tape' });
})();
