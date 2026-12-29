/* Breakout Charts T1 — Market Lab Plain-Language Research Note & SWOT Engine
 * Ported from heysanjeevv/market-lab (MIT License: lab/research.py + lab/industries.py).
 * Uses strictly available T1 data (MCapital baseline, NSE XBRL, taxonomy, OHLCV). Zero fabricated values.
 */
(function (root, factory) {
  const api = factory(typeof require === 'function' ? (() => { try { return require('./market_lab_data.js'); } catch { return null; } })() : root.MLData);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCResearchNote = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (MLDataRef) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lin = (v, a, b) => (finite(v) ? Math.round(clamp(((v - a) / (b - a)) * 10, 0, 10) * 10) / 10 : null);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const avgNull = arr => {
    const ok = arr.filter(finite);
    return ok.length ? ok.reduce((s, v) => s + v, 0) / ok.length : null;
  };
  const gradeOf = score => {
    if (!finite(score)) return 'Insufficient data';
    if (score >= 75) return 'Strong';
    if (score >= 62) return 'Good';
    if (score >= 48) return 'Average';
    if (score >= 35) return 'Weak';
    return 'Poor';
  };

  function buildNote({ symbol, name, sector, industry, basicIndustry, mRow, qRows, tech, peers, sectorRel3m }) {
    const ml = MLDataRef || (typeof window !== 'undefined' ? window.MLData : null);
    const [what, rawDrivers] = ml?.lookupIndustry
      ? ml.lookupIndustry(basicIndustry || industry, sector)
      : ['Listed Indian cash-equity company.', []];
    const factorNames = ml?.factorNames || {};
    const marginNormMap = ml?.marginNorm || {};

    const isFS = /financial|bank|nbfc|insurance|brok|asset/i.test(`${sector || ''} ${industry || ''} ${basicIndustry || ''}`);
    const normKey = Object.keys(marginNormMap).find(k => String(sector || '').toLowerCase().includes(k.toLowerCase().split(' ')[0]));
    const marginNorm = normKey ? marginNormMap[normKey] : 8;

    const mcapCr = mRow && finite(mRow[1]) ? mRow[1] : NaN;
    const pe = mRow && finite(mRow[2]) ? mRow[2] : NaN;
    const pb = mRow && finite(mRow[3]) ? mRow[3] : NaN;
    const roe = mRow && finite(mRow[5]) ? mRow[5] : NaN;
    const roce = mRow && finite(mRow[6]) ? mRow[6] : NaN;
    const de = mRow && finite(mRow[7]) ? mRow[7] : NaN;

    // Peer median P/E when available
    const peerPes = (peers || []).map(p => p.pe).filter(v => finite(v) && v > 0 && v < 250).sort((a, b) => a - b);
    const sectorPe = peerPes.length >= 2 ? peerPes[peerPes.length >> 1] : NaN;

    // Quarterly series (sorted asc by period)
    const qs = (qRows || []).filter(r => Array.isArray(r) && r[0]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const recent = qs.slice(-8);
    const last4 = qs.slice(-4);
    const prev4 = qs.length >= 8 ? qs.slice(-8, -4) : [];
    const sum4 = (arr, i) => arr.length === 4 && arr.every(r => finite(r[i])) ? arr.reduce((s, r) => s + r[i], 0) : NaN;
    const ttmInc = sum4(last4, 1);
    const ttmPat = sum4(last4, 2);
    const prevInc = sum4(prev4, 1);
    const prevPat = sum4(prev4, 2);
    const netMargin = finite(ttmInc) && ttmInc > 0 && finite(ttmPat) ? (ttmPat / ttmInc) * 100 : NaN;
    const opmFallback = !finite(netMargin) && finite(recent.at(-1)?.[5]) ? recent.at(-1)[5] : NaN;
    const margin = finite(netMargin) ? netMargin : opmFallback;
    const marginLabel = finite(netMargin) ? 'net margin' : 'operating margin (OPM)';
    const gInc = finite(ttmInc) && finite(prevInc) && prevInc > 0 ? ((ttmInc / prevInc) - 1) * 100 : NaN;
    const gPat = finite(ttmPat) && finite(prevPat) && prevPat > 0 ? ((ttmPat / prevPat) - 1) * 100 : NaN;

    // Latest YoY quarter
    const lastQ = recent.at(-1);
    let qYoy = NaN;
    if (lastQ && String(lastQ[0]).length >= 7) {
      const lp = String(lastQ[0]);
      const match = qs.find(r => String(r[0]).slice(0, 7) === `${Number(lp.slice(0, 4)) - 1}${lp.slice(4, 7)}`);
      if (match && finite(lastQ[2]) && finite(match[2]) && match[2] > 0) qYoy = ((lastQ[2] / match[2]) - 1) * 100;
    }

    const profitQ = recent.filter(r => finite(r[2]) && r[2] > 0).length;
    const nQ = recent.length;
    const cons = nQ > 0 ? (profitQ / nQ) * 10 : null;

    // 7 Component Scores (Market Lab exact weights)
    const biz = avgNull([finite(mcapCr) && mcapCr > 0 ? lin(Math.log10(Math.max(mcapCr, 1)), 2.5, 5.3) : null, cons]);
    const growth = avgNull([lin(gInc, -10, 25), lin(gPat, -20, 40), lin(qYoy, -30, 50)]);
    const prof = finite(margin) && marginNorm > 0 ? lin(margin / marginNorm, 0, 2) : (finite(roe) ? lin(roe, 0, 25) : null);
    let deScore = null;
    if (!isFS && finite(de)) {
      deScore = de < 0.3 ? 10 : de < 0.6 ? 8 : de < 1 ? 6 : de < 2 ? 3.5 : 1;
    }
    const health = isFS ? cons : avgNull([cons, deScore]);

    let valScore = null;
    if (finite(ttmPat) && ttmPat <= 0) valScore = 2;
    else if (finite(pe) && pe > 0 && finite(sectorPe) && sectorPe > 0) {
      const r = pe / sectorPe;
      valScore = r <= 0.7 ? 9 : r <= 0.9 ? 7.5 : r <= 1.1 ? 6 : r <= 1.4 ? 4.5 : r <= 2 ? 3 : 1.5;
      if (finite(gPat) && gPat > 25 && r < 1.6) valScore = Math.min(10, valScore + 1.5);
    } else if (finite(pe) && pe > 0) {
      valScore = pe <= 15 ? 8.5 : pe <= 25 ? 6.5 : pe <= 40 ? 4.5 : 2.5;
    }

    const indScore = finite(sectorRel3m) ? clamp((lin(sectorRel3m, -10, 10) ?? 5), 0, 10) : null;
    const uptrend = !!(tech && finite(tech.close) && finite(tech.s50) && finite(tech.s200) && tech.close > tech.s200 && tech.s50 > tech.s200);
    const fromHigh = tech && finite(tech.near) ? tech.near : NaN;
    const rs63 = tech && finite(tech.ret63) ? tech.ret63 : NaN;
    const momScore = tech ? clamp((uptrend ? 4 : 0) + (lin(fromHigh, -30, 0) ?? 0) * 0.3 + (finite(rs63) && rs63 > 0 ? 3 : 0), 0, 10) : null;

    const components = [
      { key: 'Business', w: 15, score: biz },
      { key: 'Growth', w: 20, score: growth },
      { key: 'Profitability', w: 15, score: prof },
      { key: 'Financial health', w: 15, score: health },
      { key: 'Valuation', w: 15, score: valScore },
      { key: 'Industry & sector', w: 10, score: indScore },
      { key: 'Momentum', w: 10, score: momScore },
    ];
    let num = 0, den = 0;
    for (const c of components) {
      if (finite(c.score)) { num += c.score * c.w; den += c.w; }
    }
    const total = den > 0 ? Math.round((num / den) * 10) : null;
    const grade = gradeOf(total);

    // Plain-language sentences ("In simple words")
    const sentences = [];
    sentences.push(`${name || symbol} operates in ${basicIndustry || industry || sector || 'the Indian cash-equity market'}. ${what}`);
    if (finite(mcapCr)) {
      const sz = mcapCr >= 50000 ? 'a large-cap' : mcapCr >= 15000 ? 'a mid-cap' : mcapCr >= 2500 ? 'a small-cap' : 'a micro/nano-cap';
      sentences.push(`Market cap stands at ₹${Math.round(mcapCr).toLocaleString('en-IN')} cr (${sz} company in baseline data).`);
    }
    if (finite(ttmInc) && finite(ttmPat)) {
      sentences.push(`Over the last 4 reported quarters it booked ₹${Math.round(ttmInc).toLocaleString('en-IN')} cr of revenue and ₹${Math.round(ttmPat).toLocaleString('en-IN')} cr of net profit (${finite(margin) ? margin.toFixed(1) + '% ' + marginLabel + ' vs ' + marginNorm + '% typical for sector' : 'margin unavailable'}).`);
    }
    if (finite(pe) && finite(sectorPe)) {
      const ratio = pe / sectorPe;
      const cmp = ratio < 0.85 ? 'cheaper than' : ratio > 1.2 ? 'richer than' : 'roughly in line with';
      sentences.push(`At ${pe.toFixed(1)}× P/E it trades ${cmp} the peer median of ${sectorPe.toFixed(1)}×.`);
    }
    if (nQ >= 4) {
      sentences.push(`It reported a positive profit in ${profitQ} of the last ${nQ} quarters${isFS ? '' : (finite(de) ? `, with debt/equity at ${de.toFixed(2)}×.` : '.')}`);
    }

    // Economy drivers (note: live macro spot prices like Brent/USDINR are NOT fabricated in static mode)
    const drivers = (rawDrivers || []).map(([code, eff, why]) => ({
      code,
      label: factorNames[code] || code,
      eff,
      why,
      impactText: eff === 1 ? 'Benefits when rising' : eff === -1 ? 'Headwind when rising' : 'Swing factor (both ways)',
    }));

    // Exact SWOT rules adapted from lab/research.py
    const strengths = [], weaknesses = [], opportunities = [], threats = [];
    if (finite(gPat) && gPat > 20) strengths.push(`TTM profit grew +${gPat.toFixed(1)}% YoY.`);
    if (finite(gInc) && gInc > 15) strengths.push(`TTM sales grew +${gInc.toFixed(1)}% YoY.`);
    if (finite(margin) && margin >= marginNorm) strengths.push(`${finite(netMargin) ? 'Net margin' : 'Operating margin (OPM)'} ${margin.toFixed(1)}% meets or beats the ${marginNorm}% sector norm.`);
    if (profitQ === nQ && nQ >= 6) strengths.push(`Profitable in all ${nQ} recent quarters.`);
    if (!isFS && finite(de) && de < 0.3) strengths.push(`Very low leverage (D/E ${de.toFixed(2)}×).`);
    if (finite(roe) && roe >= 18) strengths.push(`Strong return on equity (${roe.toFixed(1)}%).`);
    const peerMcaps = (peers || []).map(p => p.mcapCr).filter(v => finite(v) && v > 0);
    if (finite(mcapCr) && peerMcaps.length && mcapCr >= Math.max(...peerMcaps)) strengths.push('Largest company among loaded industry peers.');
    if (finite(rs63) && rs63 > 10) strengths.push(`Strong 3-month price momentum (+${rs63.toFixed(1)}%).`);

    if (finite(margin) && margin < marginNorm / 2) weaknesses.push(`Thin margin (${margin.toFixed(1)}% vs ${marginNorm}% typical).`);
    if (finite(gPat) && gPat < -10) weaknesses.push(`TTM profit declined ${gPat.toFixed(1)}% YoY.`);
    if (finite(gInc) && gInc < -5) weaknesses.push(`TTM revenue declined ${gInc.toFixed(1)}% YoY.`);
    if (nQ >= 4 && profitQ < nQ) weaknesses.push(`Loss reported in ${nQ - profitQ} of the last ${nQ} quarters.`);
    if (!isFS && finite(de) && de > 1.5) weaknesses.push(`Elevated debt/equity (${de.toFixed(2)}×).`);
    if (finite(pe) && finite(sectorPe) && pe > 1.5 * sectorPe) weaknesses.push(`Trades at ${pe.toFixed(1)}× P/E, over 1.5× peer median (${sectorPe.toFixed(1)}×).`);

    const lcDriver = s => String(s || '').replace(/\b([A-Za-z]+)\b/g, w => (/^(US|USD|INR|RBI|GST|IT|EV|PSU|FX|CPI|WPI|GDP|OPEC|FY|NSE|BSE|UK|EU|API)$/.test(w) ? w : w.toLowerCase()));
    if (finite(sectorRel3m) && sectorRel3m > 3) opportunities.push(`Industry is outperforming the universe median (+${sectorRel3m.toFixed(1)} pp over 3M).`);
    if (finite(pe) && finite(sectorPe) && pe < 0.85 * sectorPe && finite(gPat) && gPat > 0) opportunities.push('Growing earnings at a discount to peer median P/E.');
    if (uptrend && finite(fromHigh) && fromHigh > -8) opportunities.push(`In confirmed uptrend within ${Math.abs(fromHigh).toFixed(1)}% of its 52-week high.`);
    for (const d of drivers.filter(x => x.eff === 1).slice(0, 2)) opportunities.push(`Tailwind if ${lcDriver(d.label)} strengthens (${d.why}).`);

    for (const d of drivers.filter(x => x.code === 'reg' || x.code === 'china')) threats.push(`${d.label}: ${d.why}.`);
    for (const d of drivers.filter(x => x.eff === -1 && x.code !== 'reg' && x.code !== 'china').slice(0, 2)) threats.push(`Risk if ${lcDriver(d.label)} rises (${d.why}).`);
    if (finite(sectorRel3m) && sectorRel3m < -3) threats.push(`Industry lagging universe median (${sectorRel3m.toFixed(1)} pp over 3M).`);
    if (tech && finite(tech.adr) && tech.adr > 3.5) threats.push(`High daily volatility (ADR ${tech.adr.toFixed(1)}%).`);
    if (finite(fromHigh) && fromHigh < -30) threats.push(`Deep drawdown (${fromHigh.toFixed(1)}% below 52-week high).`);

    return {
      symbol, name, sector, industry: basicIndustry || industry || sector,
      what, summary: sentences.join(' '),
      total, grade, components, coveragePct: Math.round(den),
      metrics: { mcapCr, pe, sectorPe, pb, roe, roce, de, isFS, margin, marginNorm, ttmInc, ttmPat, gInc, gPat, qYoy, profitQ, nQ, fromHigh, rs63, uptrend },
      drivers,
      swot: { strengths, weaknesses, opportunities, threats },
    };
  }

  function renderNoteHTML(note) {
    const ringCol = !finite(note.total) ? 'var(--bc-muted)' : note.total >= 62 ? 'var(--bc-pos)' : note.total >= 48 ? 'var(--bc-warn)' : 'var(--bc-neg)';
    const dash = finite(note.total) ? (note.total / 100) * 163.36 : 0;
    const m = note.metrics;
    const pePos = finite(m.pe) && finite(m.sectorPe) && m.sectorPe > 0 ? clamp(((m.pe / m.sectorPe) - 0.4) / 1.6, 0, 1) * 100 : null;
    const hiPos = finite(m.fromHigh) ? clamp(100 + m.fromHigh * 2, 0, 100) : null;

    return `<div class="mln-wrap">
      <div class="mln-hero">
        <div class="mln-ring-box">
          <svg viewBox="0 0 64 64" width="64" height="64" aria-label="Score ${note.total ?? 'unavailable'} out of 100">
            <circle cx="32" cy="32" r="26" fill="none" stroke="var(--bc-line-strong)" stroke-width="6"/>
            <circle cx="32" cy="32" r="26" fill="none" stroke="${ringCol}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} 163.36" transform="rotate(-90 32 32)"/>
            <text x="32" y="36" text-anchor="middle" font-size="16" font-weight="700" fill="var(--bc-ink)">${note.total ?? '—'}</text>
          </svg>
          <div>
            <div style="font-size:15px;font-weight:700;color:${ringCol}">${esc(note.grade)}</div>
            <div class="bc-panel-meta">Data coverage ${note.coveragePct}% · Rule-based note</div>
          </div>
        </div>
        <div class="mln-bars">
          ${note.components.map(c => `<div class="mln-bar-row">
            <span>${esc(c.key)} <small class="muted">(${c.w}%)</small></span>
            <span class="mln-track"><i style="width:${finite(c.score) ? (c.score * 10).toFixed(0) : 0}%;background:${!finite(c.score) ? 'transparent' : c.score >= 6.5 ? 'var(--bc-pos)' : c.score >= 4.5 ? 'var(--bc-warn)' : 'var(--bc-neg)'}"></i></span>
            <strong class="num">${finite(c.score) ? c.score.toFixed(1) : '—'}</strong>
          </div>`).join('')}
        </div>
      </div>

      <div class="mln-card">
        <h3>In simple words</h3>
        <p>${esc(note.summary)}</p>
      </div>

      <div class="bc-grid-even">
        <div class="mln-card">
          <h3>Valuation vs Peers</h3>
          ${pePos !== null ? `<div class="mln-gauge-label"><span>0.4× Peer</span><strong>${m.pe.toFixed(1)}× vs ${m.sectorPe.toFixed(1)}× med</strong><span>2.0× Peer</span></div>
            <div class="mln-gauge"><i style="left:${pePos.toFixed(1)}%"></i></div>` : `<p class="muted">${finite(m.pe) ? `P/E: ${m.pe.toFixed(1)}× (peer median unavailable)` : 'Valuation multiple unavailable in loaded snapshot.'}</p>`}
          ${hiPos !== null ? `<div class="mln-gauge-label" style="margin-top:12px"><span>52W Drawdown</span><strong>${m.fromHigh.toFixed(1)}% off high</strong><span>52W High</span></div>
            <div class="mln-gauge"><i style="left:${hiPos.toFixed(1)}%;background:var(--bc-pos)"></i></div>` : ''}
        </div>
        <div class="mln-card">
          <h3>Economy · What moves this business</h3>
          ${note.drivers.length ? `<ul class="mln-drivers">${note.drivers.map(d => `<li><span class="bc-pill ${d.eff === 1 ? 'pos' : d.eff === -1 ? 'neg' : 'warn'}">${d.eff === 1 ? '↑ Tailwind' : d.eff === -1 ? '↓ Cost/Risk' : '↕ Both ways'}</span> <strong>${esc(d.label)}</strong> — ${esc(d.why)}</li>`).join('')}</ul>` : '<p class="muted">No specific macro factor mapping for this industry yet.</p>'}
          <p class="bc-panel-meta" style="margin-top:6px">Structural sector macro drivers. Live Brent/USDINR/copper spot moves require the optional local Python companion.</p>
        </div>
      </div>

      <div class="mln-swot">
        <div class="mln-swot-box s"><h4>Strengths</h4>${note.swot.strengths.length ? `<ul>${note.swot.strengths.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No automated strength threshold met.</p>'}</div>
        <div class="mln-swot-box w"><h4>Weaknesses</h4>${note.swot.weaknesses.length ? `<ul>${note.swot.weaknesses.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No automated weakness flagged.</p>'}</div>
        <div class="mln-swot-box o"><h4>Opportunities</h4>${note.swot.opportunities.length ? `<ul>${note.swot.opportunities.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No catalyst rule triggered.</p>'}</div>
        <div class="mln-swot-box t"><h4>Threats</h4>${note.swot.threats.length ? `<ul>${note.swot.threats.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No structural threat flagged.</p>'}</div>
      </div>
    </div>`;
  }

  return { buildNote, renderNoteHTML, gradeOf, lin };
});
