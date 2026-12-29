/* Suite 4: Institutional Flows — Sector FPI Tracker, Stock FII/DII Ownership, Bulk/Block Deals & Daily Flows */
(() => {
  'use strict';
  const BC = window.BC;
  const DEALS_KEY = 'breakouts-fii-deals-v1';

  let tab = 'ownership';
  let sectorMode = 'fpi'; // 'fpi' (NSDL fortnightly ₹ Cr) | 'qtr' (Quarterly FII/DII pp)
  let fpiPeriod = '3m'; // 'fortnight' | '3m' | '1y'
  let qtrInst = 'fii'; // 'fii' | 'dii'
  let ownState = { filter: 'up', horizon: 1, sector: '', search: '', sort: 'fiiDelta', dir: -1, limit: 80, expanded: '' };
  let dealState = {
    side: 'all',
    exchange: 'all',
    dealType: 'all',
    who: 'all',
    starred: false,
    search: '',
    view: 'agg',
    window: 'all',
    hideSameDay: true,
    sort: 'valueCr',
    dir: -1,
    aggSort: 'netAbs',
    aggDir: -1,
  };
  let dailyLimit = 20;

  let fetchedSeed = null;
  let dealMeta = null;
  let liveDealsSeed = null;
  let liveDealsMeta = null;
  let liveDealsBusy = false;
  let liveDealsErr = '';
  let fpiData = null;
  let fpiLoaded = false;
  let dailyData = null;
  let dailyLoaded = false;
  let companySectorMap = null;
  let assetsStarted = false;

  // Approximate crosswalk from NSDL/BSE sector buckets to T1 taxonomy sectors.
  const NSDL_TO_T1_SECTORS = {
    'Financial Services': ['BANKING & FINANCIAL SERVICES'],
    'Information Technology': ['INFORMATION TECHNOLOGY & TECHNOLOGY', 'DATA CENTER ECOSYSTEM'],
    'Automobile and Auto Components': ['AUTOMOTIVE (STOCKS)', 'AUTOMOTIVE COMPONENTS'],
    'Healthcare': ['Healthcare Segments'],
    'Chemicals': ['CHEMICALS & POLYMERS'],
    'Metals & Mining': ['METALS & MINING'],
    'Fast Moving Consumer Goods': ['FMCG CLUSTERS', 'Food & Beverages', 'Agri Business'],
    'Oil, Gas & Consumable Fuels': ['ENERGY, OIL & GAS'],
    'Power': ['POWER INFRA & ELECTRICALS'],
    'Capital Goods': ['ENGINEERING & MANUFACTURING', 'INDUSTRIAL COMPONENTRY', 'DEFENSE & AEROSPACE SYSTEMS'],
    'Construction': ['HEAVY CIVIL INFRASTRUCTURE'],
    'Construction Materials': ['Const. & Materials'],
    'Consumer Durables': ['Consumer Durables'],
    'Consumer Services': ['Lifestyle & Retail', 'TRAVEL & HOSPITALITY'],
    'Media, Entertainment & Publication': ['Media & Leisure'],
    'Realty': ['Real Estate Segments'],
    'Services': ['PROFESSIONAL SERVICES', 'Logistics & Trans'],
    'Utilities': ['Env & Sustainability'],
    'Diversified': ['DIVERSIFIED & TRADING'],
  };

  function rerenderIfActive(host) {
    if (window.BCHub?.current() === 'flows' && host && host.isConnected) render(host);
  }

  function fetchLiveDeals(host, manual = false) {
    if (liveDealsBusy) return;
    if (!manual && !window.__bcHasLiveDealsApi) return;
    liveDealsBusy = true;
    liveDealsErr = '';
    if (manual) rerenderIfActive(host);
    fetch('/api/live/deals', { cache: 'no-store' })
      .then(async r => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j?.ok) throw new Error(j?.message || `HTTP ${r.status}`);
        liveDealsSeed = Array.isArray(j.rows) ? j.rows : [];
        liveDealsMeta = j;
        if (manual && BC.toast) BC.toast(`Loaded ${liveDealsSeed.length} live NSE deal rows (${j.asOnDate || 'latest'})`);
      })
      .catch(err => {
        liveDealsErr = err?.message || 'Live NSE deals unavailable';
        if (manual && BC.toast) BC.toast('Live NSE deals unavailable: ' + liveDealsErr, 'warn');
      })
      .finally(() => {
        liveDealsBusy = false;
        rerenderIfActive(host);
      });
  }

  function ensureAssets(host) {
    if (assetsStarted) return;
    assetsStarted = true;

    Promise.all([
      fetch('./data/live-deals.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      BC.loadLiveDeals ? BC.loadLiveDeals().catch(() => null) : Promise.resolve(null),
    ]).then(([j]) => {
      if (j && Array.isArray(j.rows)) {
        fetchedSeed = j.rows;
        dealMeta = j;
      }
      rerenderIfActive(host);
    });

    if (window.__bcHasLiveDealsApi) fetchLiveDeals(host, false);

    fetch('./data/fpi-sectors.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && j.schema === 1 && j.rollups && typeof j.rollups === 'object') {
          fpiData = j;
        }
      })
      .catch(() => {})
      .finally(() => {
        fpiLoaded = true;
        if (!fpiData) sectorMode = 'qtr';
        rerenderIfActive(host);
      });

    fetch('./data/fii-dii-activity.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && Array.isArray(j.rows)) dailyData = j;
      })
      .catch(() => {})
      .finally(() => {
        dailyLoaded = true;
        rerenderIfActive(host);
      });

    fetch('./data/company-master.json', { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j && Array.isArray(j.companies)) {
          const map = new Map();
          for (const c of j.companies) {
            const sym = String(c.source_symbol || String(c.symbol || '').replace(/\.(NS|BO)$/i, '')).trim().toUpperCase();
            if (sym && c.sector) map.set(sym, String(c.sector));
          }
          companySectorMap = map;
          rerenderIfActive(host);
        }
      })
      .catch(() => {});
  }

  function cleanDeal(row) {
    if (!row || typeof row !== 'object') return null;
    const date = String(row.date || '').trim();
    const symbol = String(row.symbol || '').trim().toUpperCase();
    const investor = String(row.investor || '').trim();
    const side = String(row.side || '').trim().toLowerCase();
    const valueCr = Number(row.valueCr);
    const exchange = String(row.exchange || 'NSE').trim().toUpperCase();
    const qtyNum = Number(row.quantity);
    const priceNum = Number(row.price);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !symbol || !investor || !['buy', 'sell'].includes(side) || !BC.finite(valueCr) || valueCr <= 0 || !['NSE', 'BSE'].includes(exchange)) {
      return null;
    }
    return {
      date,
      symbol,
      name: String(row.name || symbol),
      investor,
      classification: String(row.classification || 'Unclassified disclosed client'),
      dealType: String(row.dealType || 'Imported'),
      side,
      valueCr,
      exchange,
      quantity: BC.finite(qtyNum) && qtyNum > 0 ? Math.round(qtyNum) : null,
      price: BC.finite(priceNum) && priceNum > 0 ? priceNum : null,
    };
  }

  function dealSymbolControl(symbol) {
    const match = /^BSE:(\d{1,12})$/.exec(String(symbol || '').toUpperCase());
    return match
      ? '<span class="bc-code-pill" title="BSE scrip code; chart ticker crosswalk unavailable">BSE ' + match[1] + '</span>'
      : '<button class="bc-link-sym" data-open="' + BC.esc(symbol) + '">' + BC.esc(symbol) + '</button>';
  }

  function sameDayKey(d) {
    return `${d.date}|${d.symbol}|${d.investor.trim().toUpperCase()}`;
  }

  function getSameDayInOutKeys(rows) {
    const sides = new Map();
    for (const d of rows) {
      const k = sameDayKey(d);
      let s = sides.get(k);
      if (!s) { s = { buy: false, sell: false }; sides.set(k, s); }
      if (d.side === 'buy') s.buy = true;
      else if (d.side === 'sell') s.sell = true;
    }
    const out = new Set();
    for (const [k, s] of sides.entries()) {
      if (s.buy && s.sell) out.add(k);
    }
    return out;
  }

  const WHO_OPTIONS = [
    ['all', 'Who: all'],
    ['inst', 'Who: Institutional (FII/MF/DII)'],
    ['fii', 'Who: FII / FPI'],
    ['mf_dii', 'Who: Mutual Fund / DII'],
    ['promoter', 'Who: Promoter / Trust'],
    ['prop', 'Who: Prop / HFT / Broker'],
    ['other', 'Who: Other / Unclassified'],
  ];

  const WHO_BADGES = {
    fii: { label: 'FII/FPI', cls: 'info' },
    mf_dii: { label: 'MF/DII', cls: 'pos' },
    promoter: { label: 'Promoter', cls: 'warn' },
    prop: { label: 'Prop/HFT', cls: '' },
    other: { label: '', cls: '' },
  };

  function classifyDealClient(investor, classification) {
    const raw = `${String(investor || '')} ${String(classification || '')}`.toUpperCase();
    // Heuristic only — check prop/broker/HFT first so "AXIS SECURITIES" isn't tagged as MF/DII.
    if (/\b(HRTI|GRAVITON|JUMP TRADING|TOWER RESEARCH|QE SECURITIES|NK SECURITIES|JUNOMONETA|MANSI SHARE|MICROCURVES|ACHINTYA|ARBITRAGE|ALGO|HFT|OPTIVER|CITADEL|JANE STREET|TWO SIGMA|IMC TRADING|IRAGE|XTX|ALPHAGREP|MARWADI|MATHISYS|ELIXIR|JAINAM|SHAREKHAN|ZERODHA|ANGEL ONE|(?:KOTAK|HDFC|ICICI|AXIS|IIFL)\s+SEC(?:URITIES)?|MOTILAL OSWAL FINANCIAL|NUVAMA WEALTH|SECURITIES\s+(?:PVT|PRIVATE)|STOCK\s*BROK|BROKING|TRADING\s+(?:PVT|PRIVATE|LLP))\b/.test(raw)) {
      return 'prop';
    }
    if (/\b(FII|FPI|FOREIGN|MAURITIUS|SINGAPORE|CAYMAN|LUXEMBOURG|IRELAND|NETHERLANDS|NORGES|BLACKROCK|VANGUARD|FIDELITY|GOLDMAN SACHS|MORGAN STANLEY|J\.?P\.? ?MORGAN|CITIGROUP|CITIBANK|SOCIETE GENERALE|BNP PARIBAS|BOFA|BANK OF AMERICA|MERRILL LYNCH|UBS |CREDIT SUISSE|NOMURA|CLSA|MACQUARIE|DEUTSCHE|BARCLAYS|HSBC GLOBAL|ABU DHABI|QATAR|CPPIB|ONTARIO|CDPQ|TEMASEK|GIC|ADIA|NBIM|CALPERS|T\.? ?ROWE|CAPITAL GROUP|FRANKLIN TEMPLETON|WELLINGTON|BAILLIE|SCHRODER|ROBECO|VANECK|ISHARES|WISDOMTREE|GLOBAL FUND|MASTER FUND|EMERGING MARKETS|INDIA FUND|OFFSHORE|L\.?\s?P\.?|LLC|INC\.?|B\.?V\.?|S\.?A\.?|GMBH|PTE\.?\s*LTD|PLC|VCC|FDI)\b/.test(raw)) {
      return 'fii';
    }
    if (/\b(MUTUAL FUND|ASSET MANAGEMENT|AMC|INSURANCE|LIC|PROVIDENT|PENSION|NPS|AIF|ALTERNATIVE INVESTMENT|VENTURE FUND|INDIA OPPORTUNITY|RETIREMENT|ENDOWMENT|SOVEREIGN|STATE BANK OF INDIA|HDFC BANK|ICICI BANK|KOTAK MAHINDRA BANK|AXIS BANK|IDBI|IFCI|SIDBI|NABARD|EXIM BANK|BANK OF INDIA)\b/.test(raw)) {
      return 'mf_dii';
    }
    if (/\b(PROMOTER|FAMILY TRUST|WELFARE TRUST|HOLDINGS\s+(?:PVT|PRIVATE|LLP)|HOLDING CO|ESTATE OF|FOUNDATION)\b/.test(raw)) {
      return 'promoter';
    }
    return 'other';
  }

  function matchesWhoFilter(whoKey, whoFilter) {
    if (!whoFilter || whoFilter === 'all') return true;
    if (whoFilter === 'inst') return whoKey === 'fii' || whoKey === 'mf_dii';
    return whoKey === whoFilter;
  }

  function pctOfCompany(valueCr, mcapCr) {
    if (!BC.finite(valueCr) || !BC.finite(mcapCr) || mcapCr <= 0) return null;
    return (valueCr / mcapCr) * 100;
  }

  function getAllDeals() {
    const saved = BC.readStore(DEALS_KEY, []);
    const seed = fetchedSeed || [];
    const live = liveDealsSeed || [];
    const map = new Map();
    for (const r of [...seed, ...live, ...(Array.isArray(saved) ? saved : [])]) {
      const x = cleanDeal(r);
      if (!x) continue;
      map.set([x.date, x.symbol, x.investor.toLowerCase(), x.side, x.exchange, x.dealType, x.quantity ?? '', x.price ?? '', x.valueCr].join('|'), x);
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.valueCr - a.valueCr);
  }

  function resolveSector(symbol, metricMap) {
    const m = metricMap.get(symbol);
    if (window.BCGroups?.resolveTaxonomy) {
      const t = window.BCGroups.resolveTaxonomy(symbol, m || null, null);
      if (t?.sector && t.sector !== 'Unknown sector') return String(t.sector);
    }
    if (companySectorMap?.has(symbol)) return companySectorMap.get(symbol);
    if (m?.industry) return String(m.industry);
    return '';
  }

  function fmtDateShort(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return String(iso || '—');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const y = iso.slice(0, 4);
    const m = Number(iso.slice(5, 7));
    const d = Number(iso.slice(8, 10));
    return `${d} ${months[m - 1] || ''} ${y}`;
  }

  function fmtSignedCr(v) {
    if (!BC.finite(v)) return '—';
    const r = Math.round(v);
    if (r === 0) return '₹0 Cr';
    const abs = Math.abs(r).toLocaleString('en-IN');
    return `${r > 0 ? '+' : '−'}₹${abs} Cr`;
  }

  function computeOwnershipRows(horizon, metricMap, dealBySym) {
    const snap = BC.getMcSnapshot();
    const h = snap.h || {}, m = snap.m || {};
    const valid = v => typeof v === 'number' && BC.finite(v) && v >= 0 && v <= 100;
    const priorQuarter = qe => {
      const year = Number(qe.slice(0, 4)), month = Number(qe.slice(5, 7));
      const previousMonth = month === 3 ? 12 : month - 3;
      const previousYear = month === 3 ? year - 1 : year;
      const day = previousMonth === 3 || previousMonth === 12 ? '31' : '30';
      return previousYear + '-' + String(previousMonth).padStart(2, '0') + '-' + day;
    };
    const rows = [];
    let historySymbols = 0, currentFiiSymbols = 0, currentDiiSymbols = 0;
    for (const [sym, rawHist] of Object.entries(h)) {
      if (!Array.isArray(rawHist)) continue;
      const byQuarter = new Map();
      for (const r of rawHist) {
        if (Array.isArray(r) && /^\d{4}-(03-31|06-30|09-30|12-31)$/.test(r[0]) && !byQuarter.has(r[0])) {
          byQuarter.set(r[0], r);
        }
      }
      const hist = [...byQuarter.values()].sort((a, b) => b[0].localeCompare(a[0]));
      if (hist.length > horizon) historySymbols++;
      if (!hist.length || (!valid(hist[0][2]) && !valid(hist[0][3]))) continue;
      if (valid(hist[0][2])) currentFiiSymbols++;
      if (valid(hist[0][3])) currentDiiSymbols++;
      let bDate = hist[0][0];
      for (let i = 0; i < horizon; i++) bDate = priorQuarter(bDate);
      const a = hist[0], b = byQuarter.get(bDate);
      if (!b) continue;
      const fiiCur = valid(a[2]) ? a[2] : null;
      const fiiPrev = valid(b[2]) ? b[2] : null;
      const fiiDelta = fiiCur !== null && fiiPrev !== null ? Math.round((fiiCur - fiiPrev) * 100) / 100 : null;
      const diiCur = valid(a[3]) ? a[3] : null;
      const diiPrev = valid(b[3]) ? b[3] : null;
      const diiDelta = diiCur !== null && diiPrev !== null ? Math.round((diiCur - diiPrev) * 100) / 100 : null;
      if (fiiDelta === null && diiDelta === null) continue;
      const combDelta = fiiDelta !== null && diiDelta !== null ? Math.round((fiiDelta + diiDelta) * 100) / 100 : null;

      let fiiStreak = 0;
      for (let i = 0; i < hist.length - 1; i++) {
        if (priorQuarter(hist[i][0]) !== hist[i + 1][0]) break;
        if (valid(hist[i][2]) && valid(hist[i + 1][2]) && hist[i][2] > hist[i + 1][2]) fiiStreak++; else break;
      }
      let diiStreak = 0;
      for (let i = 0; i < hist.length - 1; i++) {
        if (priorQuarter(hist[i][0]) !== hist[i + 1][0]) break;
        if (valid(hist[i][3]) && valid(hist[i + 1][3]) && hist[i][3] > hist[i + 1][3]) diiStreak++; else break;
      }
      const deal30 = dealBySym.get(sym) || null;
      rows.push({
        symbol: sym,
        name: m[sym]?.[0] || sym,
        sector: resolveSector(sym, metricMap),
        period: a[0],
        prevPeriod: b[0],
        fiiCur,
        fiiPrev,
        fiiDelta,
        diiCur,
        diiPrev,
        diiDelta,
        combDelta,
        streak: fiiStreak,
        diiStreak,
        maxStreak: Math.max(fiiStreak, diiStreak),
        deal30,
        dealNet30: deal30 && BC.finite(deal30.netCr) ? deal30.netCr : null,
        promoter: valid(a[1]) ? a[1] : null,
        hist,
      });
    }
    return {
      rows,
      date: snap.date,
      rawSymbols: Object.keys(h).length,
      historySymbols,
      currentFiiSymbols,
      currentDiiSymbols,
      archiveMeta: snap.ownershipArchive || null,
    };
  }

  function computeSectorQuarterly(allOwn, inst) {
    const map = new Map();
    const key = inst === 'dii' ? 'diiDelta' : 'fiiDelta';
    for (const r of allOwn) {
      if (!r.sector || r[key] === null) continue;
      let g = map.get(r.sector);
      if (!g) {
        g = { sector: r.sector, deltas: [], up: 0, down: 0, count: 0 };
        map.set(r.sector, g);
      }
      g.deltas.push(r[key]);
      g.count++;
      if (r[key] > 0) g.up++;
      else if (r[key] < 0) g.down++;
    }
    const rows = [...map.values()]
      .filter(g => g.count >= 3)
      .map(g => {
        const avg = g.deltas.reduce((s, v) => s + v, 0) / g.deltas.length;
        return {
          sector: g.sector,
          val: Math.round(avg * 100) / 100,
          up: g.up,
          down: g.down,
          count: g.count,
          breadthPct: Math.round((g.up / g.count) * 100),
        };
      })
      .sort((a, b) => b.val - a.val || a.sector.localeCompare(b.sector));
    return rows;
  }

  function dualMiniTrendSVG(hist) {
    const recent = [...hist].slice(0, 6).reverse();
    const makeRow = (idx, color, yOff) => {
      const pts = recent.map(r => r[idx]).filter(v => typeof v === 'number' && BC.finite(v));
      if (pts.length < 2) return '';
      const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
      const bw = Math.max(4, Math.floor(48 / pts.length) - 2);
      return pts.map((v, i) => {
        const h = Math.max(2, ((v - lo) / span) * 7 + 2);
        return `<rect x="${1 + i * (bw + 2)}" y="${(yOff + 9 - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="1" fill="${color}" opacity="${i === pts.length - 1 ? 1 : 0.45}"/>`;
      }).join('');
    };
    const fii = makeRow(2, 'var(--bc-pos)', 0);
    const dii = makeRow(3, '#60a5fa', 11);
    if (!fii && !dii) return '<span class="muted">—</span>';
    return `<svg viewBox="0 0 54 20" width="54" height="20" aria-hidden="true" title="Top: FII % · Bottom: DII %"><title>Top: FII % · Bottom: DII %</title>${fii}${dii}</svg>`;
  }

  function renderSectorFlowCard(allOwn, mcDate) {
    const hasFpi = !!(fpiData && fpiData.rollups && fpiData.rollups[fpiPeriod]);
    const showFpi = sectorMode === 'fpi' && hasFpi;

    const modeSwitch = hasFpi
      ? `<div class="bc-fpi-seg-sm" role="group" aria-label="Sector flow dataset">
           <button type="button" class="${showFpi ? 'active' : ''}" data-smode="fpi">FPI ₹ Cr</button>
           <button type="button" class="${!showFpi ? 'active' : ''}" data-smode="qtr">Quarterly pp</button>
         </div>`
      : '';

    if (showFpi) {
      const rollup = fpiData.rollups[fpiPeriod];
      const rows = Array.isArray(rollup.rows) ? rollup.rows : [];
      const maxAbs = Math.max(1, ...rows.map(r => (BC.finite(r.net_cr) ? Math.abs(r.net_cr) : 0)));
      const mid = Math.ceil(rows.length / 2);
      const cols = [rows.slice(0, mid), rows.slice(mid)];
      const periodLabel = fpiPeriod === 'fortnight' ? 'Last fortnight' : fpiPeriod === '3m' ? '3 months' : '1 year';
      const partialNote = rollup.partial ? ` · ${rollup.periods} of ${rollup.target_periods} fortnights cached` : '';
      const staleNote = fpiData.status === 'stale' ? ' · Cached (refresh pending)' : '';

      const renderCol = list => `
        <div class="bc-fpi-col">
          <div class="bc-fpi-head-row">
            <span>Sector</span>
            <span class="bc-fpi-axis-lbl">Sold ← → Bought</span>
            <span class="num">Net</span>
            <span class="num">Share</span>
          </div>
          ${list.map(r => {
            const net = BC.finite(r.net_cr) ? r.net_cr : 0;
            const pct = Math.abs(net) / maxAbs * 50;
            const barW = Math.abs(net) > 0 ? Math.max(0.8, pct) : 0;
            const pos = net > 0;
            const neg = net < 0;
            const active = ownState.sector === r.sector;
            const hasMap = !!(NSDL_TO_T1_SECTORS[r.sector]?.length);
            const title = `${r.sector}: ${fmtSignedCr(r.net_cr)} (${periodLabel})`
              + (BC.finite(r.share_pct) ? ` · ${BC.fmt(r.share_pct, 1)}% of foreign equity holdings` : '')
              + (hasMap ? ' · Click to filter stocks below' : ' · No 1:1 listed equity group in stock table');
            return `<button type="button" class="bc-fpi-row ${active ? 'active' : ''}" data-fpi-sec="${BC.esc(r.sector)}" title="${BC.esc(title)}">
              <span class="bc-fpi-name">${BC.esc(r.sector)}</span>
              <span class="bc-fpi-track">
                <span class="bc-fpi-zero" aria-hidden="true"></span>
                ${pos ? `<span class="bc-fpi-bar pos" style="left:50%;width:${barW.toFixed(2)}%"></span>` : ''}
                ${neg ? `<span class="bc-fpi-bar neg" style="left:${(50 - barW).toFixed(2)}%;width:${barW.toFixed(2)}%"></span>` : ''}
              </span>
              <span class="bc-fpi-val ${pos ? 'bc-pos' : neg ? 'bc-neg' : 'muted'}">${fmtSignedCr(r.net_cr)}</span>
              <span class="bc-fpi-share">${BC.finite(r.share_pct) ? BC.fmt(r.share_pct, 1) + '%' : '—'}</span>
            </button>`;
          }).join('')}
        </div>`;

      return `<section class="bc-panel bc-fpi-panel">
        <div class="bc-fpi-top">
          <div>
            <h2>Where is foreign money going?</h2>
            <p class="bc-fpi-sub">Foreign portfolio investors' net equity buying by sector (NSDL). Latest period: ${BC.esc(fmtDateShort(fpiData.latest_period))}${partialNote}${staleNote}. Net foreign buying (₹ Cr), and each sector's share of foreign equity holdings.</p>
          </div>
          <div class="bc-fpi-controls">
            ${modeSwitch}
            <div class="bc-fpi-seg" role="group" aria-label="FPI sector flow horizon">
              ${[['fortnight', 'Last fortnight'], ['3m', '3 months'], ['1y', '1 year']].map(([k, l]) => `<button type="button" class="${fpiPeriod === k ? 'active' : ''}" data-fpip="${k}">${l}</button>`).join('')}
            </div>
          </div>
        </div>
        <div class="bc-fpi-grid">${cols.map(renderCol).join('')}</div>
        <div class="bc-fpi-foot">
          <span>Window: ${BC.esc(fmtDateShort(rollup.from))} → ${BC.esc(fmtDateShort(rollup.to))} · Equity AUC as on ${BC.esc(fmtDateShort(rollup.auc_as_on))} · Net total: <strong class="${BC.clsSign(rollup.total_net_cr)}">${fmtSignedCr(rollup.total_net_cr)}</strong></span>
          <span>Click a sector to filter stocks below (approximate sector crosswalk).</span>
        </div>
      </section>`;
    }

    // Quarterly sector ownership shift (real computed fallback when NSDL fortnightly JSON isn't published yet, or user-selected mode)
    const qRows = computeSectorQuarterly(allOwn, qtrInst);
    const maxAbs = Math.max(0.05, ...qRows.map(r => Math.abs(r.val)));
    const mid = Math.ceil(qRows.length / 2);
    const cols = [qRows.slice(0, mid), qRows.slice(mid)];
    const instLabel = qtrInst === 'dii' ? 'Domestic institutions (DII)' : 'Foreign institutions (FII)';
    const pendingNote = !fpiLoaded
      ? 'Checking fortnightly NSDL sector feed…'
      : !hasFpi
        ? 'Fortnightly NSDL sector report pending next automated sync; showing quarterly shareholding shifts by sector below (real exchange filings, never estimated).'
        : '';

    const renderQCol = list => `
      <div class="bc-fpi-col">
        <div class="bc-fpi-head-row">
          <span>Sector</span>
          <span class="bc-fpi-axis-lbl">Reduced ← → Added</span>
          <span class="num">Avg Δ</span>
          <span class="num">Stocks ↑</span>
        </div>
        ${list.map(r => {
          const pct = Math.abs(r.val) / maxAbs * 50;
          const barW = Math.abs(r.val) > 0 ? Math.max(0.8, pct) : 0;
          const pos = r.val > 0;
          const neg = r.val < 0;
          const active = ownState.sector === r.sector;
          return `<button type="button" class="bc-fpi-row ${active ? 'active' : ''}" data-qtr-sec="${BC.esc(r.sector)}" title="${BC.esc(`${r.sector}: avg ${BC.fmtSigned(r.val, 2)} pp · ${r.up}↑ / ${r.down}↓ of ${r.count} stocks · Click to filter`)}">
            <span class="bc-fpi-name">${BC.esc(r.sector)}</span>
            <span class="bc-fpi-track">
              <span class="bc-fpi-zero" aria-hidden="true"></span>
              ${pos ? `<span class="bc-fpi-bar pos" style="left:50%;width:${barW.toFixed(2)}%"></span>` : ''}
              ${neg ? `<span class="bc-fpi-bar neg" style="left:${(50 - barW).toFixed(2)}%;width:${barW.toFixed(2)}%"></span>` : ''}
            </span>
            <span class="bc-fpi-val ${pos ? 'bc-pos' : neg ? 'bc-neg' : 'muted'}">${BC.fmtSigned(r.val, 2)} pp</span>
            <span class="bc-fpi-share">${r.up}/${r.count}</span>
          </button>`;
        }).join('')}
      </div>`;

    return `<section class="bc-panel bc-fpi-panel">
      <div class="bc-fpi-top">
        <div>
          <h2>Where is institutional money going by sector?</h2>
          <p class="bc-fpi-sub">${BC.esc(instLabel)} average shareholding shift across ${ownState.horizon}Q (${BC.esc(mcDate || 'latest filings')}).${pendingNote ? ' ' + BC.esc(pendingNote) : ''}</p>
        </div>
        <div class="bc-fpi-controls">
          ${modeSwitch}
          <div class="bc-fpi-seg" role="group" aria-label="Institution type">
            <button type="button" class="${qtrInst === 'fii' ? 'active' : ''}" data-qinst="fii">FII (Foreign)</button>
            <button type="button" class="${qtrInst === 'dii' ? 'active' : ''}" data-qinst="dii">DII (Domestic)</button>
          </div>
        </div>
      </div>
      ${qRows.length ? `<div class="bc-fpi-grid">${cols.map(renderQCol).join('')}</div>` : '<div class="bc-empty">Sector ownership breakdown unavailable (waiting for company sector map or quarterly filings).</div>'}
      <div class="bc-fpi-foot">
        <span>Sectors with ≥ 3 comparable companies · Average percentage-point (pp) stake change over ${ownState.horizon}Q.</span>
        <span>Click any sector to filter the individual stock table below.</span>
      </div>
    </section>`;
  }

  function divergingBarsSVG(aggList) {
    const items = [...aggList].sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 10);
    if (!items.length) return '<div class="bc-empty">No deals match the current filters.</div>';
    const maxAbs = Math.max(1, ...items.map(x => Math.abs(x.net)));
    const W = 640, rowH = 27, H = items.length * rowH + 22, cx = 370, half = 135;
    const dark = document.documentElement.dataset.theme === 'dark';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Net institutional bulk deal flows by stock">
      <line x1="${cx}" y1="4" x2="${cx}" y2="${H - 8}" stroke="${dark ? '#334657' : '#c2cfd8'}" stroke-width="1"/>
      ${items.map((x, i) => {
        const y = 10 + i * rowH;
        const bw = Math.max(3, (Math.abs(x.net) / maxAbs) * half);
        const bx = x.net >= 0 ? cx : cx - bw;
        const fill = x.net >= 0 ? (dark ? '#54d5af' : '#0d7a58') : (dark ? '#f4838d' : '#b93847');
        const label = x.symbol.length > 14 ? x.symbol.slice(0, 13) + '…' : x.symbol;
        return `<text x="128" y="${y + 13}" text-anchor="end" font-size="11" font-weight="640" fill="currentColor">${BC.esc(label)}</text>
          <rect x="${bx.toFixed(1)}" y="${y + 2}" width="${bw.toFixed(1)}" height="16" rx="3" fill="${fill}" opacity="0.88"/>
          <text x="${x.net >= 0 ? (bx + bw + 7).toFixed(1) : (bx - 7).toFixed(1)}" y="${y + 13}" text-anchor="${x.net >= 0 ? 'start' : 'end'}" font-size="10.4" font-weight="640" fill="${fill}">${BC.fmtSigned(x.net, 1)} cr</text>`;
      }).join('')}
    </svg>`;
  }

  function dailyFlowsSVG(rows) {
    const slice = [...rows].slice(0, 20).reverse();
    if (!slice.length) return '';
    const vals = slice.flatMap(r => [r.fii_net_cr, r.dii_net_cr]).filter(BC.finite);
    const maxAbs = Math.max(100, ...vals.map(Math.abs));
    const W = 720, H = 190, mid = 92, half = 68, padL = 46, padR = 14;
    const step = (W - padL - padR) / slice.length;
    const bw = Math.max(4, step * 0.36);
    const dark = document.documentElement.dataset.theme === 'dark';
    const fiiPos = dark ? '#38d388' : '#059669';
    const fiiNeg = dark ? '#ef6461' : '#e11d48';
    const diiColor = '#60a5fa';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Last 20 sessions daily FII and DII net cash flows">
      <line x1="${padL}" y1="${mid}" x2="${W - padR}" y2="${mid}" stroke="${dark ? '#334657' : '#cbd5e1'}" stroke-width="1"/>
      <text x="${padL - 6}" y="26" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">+${Math.round(maxAbs / 1000)}k</text>
      <text x="${padL - 6}" y="${mid + 3}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">0</text>
      <text x="${padL - 6}" y="${mid + half}" text-anchor="end" font-size="9.5" fill="var(--bc-muted)">−${Math.round(maxAbs / 1000)}k</text>
      ${slice.map((r, i) => {
        const x = padL + i * step + step * 0.1;
        const fh = BC.finite(r.fii_net_cr) ? (Math.abs(r.fii_net_cr) / maxAbs) * half : 0;
        const fOk = BC.finite(r.fii_net_cr), dOk = BC.finite(r.dii_net_cr);
        const fy = fOk && r.fii_net_cr >= 0 ? mid - fh : mid;
        const dh = dOk ? (Math.abs(r.dii_net_cr) / maxAbs) * half : 0;
        const dy = dOk && r.dii_net_cr >= 0 ? mid - dh : mid;
        const dStr = String(r.date || '');
        const tip = `${dStr} · FII ${fmtSignedCr(r.fii_net_cr)} · DII ${fmtSignedCr(r.dii_net_cr)}`;
        return `<g><title>${BC.esc(tip)}</title>
          ${fOk ? `<rect x="${x.toFixed(1)}" y="${fy.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1.5, fh).toFixed(1)}" rx="1.5" fill="${r.fii_net_cr >= 0 ? fiiPos : fiiNeg}" opacity="0.9"/>` : ''}
          ${dOk ? `<rect x="${(x + bw + 1.5).toFixed(1)}" y="${dy.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1.5, dh).toFixed(1)}" rx="1.5" fill="${diiColor}" opacity="0.82"/>` : ''}
          ${i % 4 === 0 || i === slice.length - 1 ? `<text x="${(x + bw).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="var(--bc-muted)">${BC.esc(dStr.slice(5))}</text>` : ''}
        </g>`;
      }).join('')}
    </svg>`;
  }

  function aggregateDeals(deals, mMap = {}) {
    const map = new Map();
    for (const r of deals) {
      const cur = map.get(r.symbol) || { symbol: r.symbol, name: r.name, buy: 0, sell: 0, count: 0, investors: new Set(), lastDate: r.date };
      cur[r.side] += r.valueCr;
      cur.count++;
      cur.investors.add(r.investor);
      if (r.date > cur.lastDate) cur.lastDate = r.date;
      map.set(r.symbol, cur);
    }
    return [...map.values()].map(x => {
      const net = Math.round((x.buy - x.sell) * 100) / 100;
      const mcapCr = Number(mMap?.[x.symbol]?.[1]);
      const validMcap = BC.finite(mcapCr) && mcapCr > 0 ? mcapCr : null;
      return {
        ...x,
        net,
        mcapCr: validMcap,
        netPctCo: validMcap ? pctOfCompany(net, validMcap) : null,
        invCount: x.investors.size,
      };
    }).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  }

  function matchesSectorFilter(rowSector, filterVal) {
    if (!filterVal) return true;
    if (!rowSector) return false;
    if (rowSector.toLowerCase() === filterVal.toLowerCase()) return true;
    const mapped = NSDL_TO_T1_SECTORS[filterVal];
    if (mapped) return mapped.includes(rowSector);
    return false;
  }

  function streakCount(rows, field) {
    let s = 0;
    for (const r of rows) {
      const v = r[field];
      if (!BC.finite(v) || v === 0) break;
      if (s === 0 || (v > 0) === (s > 0)) s += v > 0 ? 1 : -1;
      else break;
    }
    return s;
  }

  function render(host) {
    ensureAssets(host);
    const snap = BC.snapshot();
    const metricMap = new Map((snap.active || []).map(x => [x.symbol, x]));
    const dealSum30 = BC.getAllDealSummaries ? BC.getAllDealSummaries(30) : { bySym: new Map(), windowEnd: '' };
    const dealBySym = dealSum30.bySym || new Map();

    const { rows: allOwn, date: mcDate, rawSymbols, historySymbols, currentFiiSymbols, currentDiiSymbols, archiveMeta } = computeOwnershipRows(ownState.horizon, metricMap, dealBySym);
    const allDeals = getAllDeals();
    const officialDeals = (fetchedSeed || []).map(cleanDeal).filter(Boolean);
    const officialFeedReady = !!dealMeta && Array.isArray(dealMeta.rows);

    let netBulk30Total = 0, buyBulk30Stocks = 0;
    for (const s of dealBySym.values()) {
      if (BC.finite(s.netCr)) {
        netBulk30Total += s.netCr;
        if (s.netCr > 0.5) buyBulk30Stocks++;
      }
    }

    const fiiUp = allOwn.filter(r => r.fiiDelta > 0).length;
    const fiiDown = allOwn.filter(r => r.fiiDelta < 0).length;
    const diiUp = allOwn.filter(r => r.diiDelta > 0).length;
    const diiDown = allOwn.filter(r => r.diiDelta < 0).length;
    const dualUp = allOwn.filter(r => r.fiiDelta > 0 && r.diiDelta > 0).length;
    const splitCnt = allOwn.filter(r => r.fiiDelta !== null && r.diiDelta !== null && ((r.fiiDelta >= 0.1 && r.diiDelta <= -0.1) || (r.diiDelta >= 0.1 && r.fiiDelta <= -0.1))).length;

    const availSectors = [...new Set(allOwn.map(r => r.sector).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const latestOwnPeriod = allOwn.reduce((best, r) => (r.period > best ? r.period : best), '') || mcDate || '';
    let body = '';

    if (tab === 'ownership') {
      const q = ownState.search.trim().toLowerCase();
      const filtered = allOwn.filter(r => {
        if (ownState.filter === 'up' && !(r.fiiDelta > 0)) return false;
        if (ownState.filter === 'fii_down' && !(r.fiiDelta < 0)) return false;
        if (ownState.filter === 'dii_up' && !(r.diiDelta > 0)) return false;
        if (ownState.filter === 'dii_down' && !(r.diiDelta < 0)) return false;
        if (ownState.filter === 'both' && !(r.fiiDelta > 0 && r.diiDelta > 0)) return false;
        if (ownState.filter === 'both_down' && !(r.fiiDelta < 0 && r.diiDelta < 0)) return false;
        if (ownState.filter === 'split' && !(r.fiiDelta !== null && r.diiDelta !== null && ((r.fiiDelta >= 0.1 && r.diiDelta <= -0.1) || (r.diiDelta >= 0.1 && r.fiiDelta <= -0.1)))) return false;
        if (ownState.filter === 'streak' && r.maxStreak < 2) return false;
        if (ownState.filter === 'bulk30' && !(r.dealNet30 > 0.5)) return false;
        if (ownState.sector && !matchesSectorFilter(r.sector, ownState.sector)) return false;
        if (q && !(r.symbol + ' ' + r.name + ' ' + r.sector).toLowerCase().includes(q)) return false;
        return true;
      }).sort((a, b) => {
        if (ownState.sort === 'symbol') return ownState.dir * a.symbol.localeCompare(b.symbol);
        const va = a[ownState.sort];
        const vb = b[ownState.sort];
        const fa = typeof va === 'number' && BC.finite(va);
        const fb = typeof vb === 'number' && BC.finite(vb);
        if (!fa && !fb) return a.symbol.localeCompare(b.symbol);
        if (!fa) return 1;
        if (!fb) return -1;
        return ownState.dir * (va - vb);
      });
      const arrow = k => (ownState.sort === k ? (ownState.dir > 0 ? ' ↑' : ' ↓') : '');
      const filterButtons = [
        ['up', 'FII ↑'],
        ['fii_down', 'FII ↓'],
        ['dii_up', 'DII ↑'],
        ['dii_down', 'DII ↓'],
        ['both', 'Both ↑'],
        ['both_down', 'Both ↓'],
        ['split', 'FII↔DII'],
        ['streak', 'Streak ≥ 2Q'],
        ['bulk30', '30D Bulk Buy'],
        ['all', 'All'],
      ];
      const sectorMapped = ownState.sector && NSDL_TO_T1_SECTORS[ownState.sector];
      const noCrosswalk = ownState.sector && fpiData && fpiData.rollups?.fortnight?.rows?.some(r => r.sector === ownState.sector) && !sectorMapped;

      body = `<div class="bc-note info" style="margin-bottom:10px"><strong>Data cadence:</strong> Exchanges and depositories do not publish daily or fortnightly stock-by-stock FII/DII trades (NSDL reports fortnightly by sector; NSE reports daily market totals). Track individual stocks below via official <strong>quarterly FII &amp; DII shareholding filings</strong> and <strong>30D net-of-flip disclosed bulk/block deals</strong> (clients are not presumed to be FII/DII).</div>
      <section class="bc-panel">
        <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px">
          <div class="bc-controls">
            ${filterButtons.map(([k, l]) => `<button type="button" class="bc-btn sm ${ownState.filter === k ? 'active' : ''}" data-ofilter="${k}">${l}</button>`).join('')}
          </div>
          <div class="bc-controls">
            <select class="bc-select" id="bcOwnHor" style="height:30px">
              <option value="1" ${ownState.horizon === 1 ? 'selected' : ''}>1Q change</option>
              <option value="2" ${ownState.horizon === 2 ? 'selected' : ''}>2Q change</option>
              <option value="4" ${ownState.horizon === 4 ? 'selected' : ''}>4Q (YoY)</option>
            </select>
            <select class="bc-select" id="bcOwnSec" style="height:30px;max-width:190px">
              <option value="">All sectors</option>
              ${ownState.sector && !availSectors.includes(ownState.sector) ? `<option value="${BC.esc(ownState.sector)}" selected>${BC.esc(ownState.sector)} (NSDL)</option>` : ''}
              ${availSectors.map(s => `<option value="${BC.esc(s)}" ${ownState.sector === s ? 'selected' : ''}>${BC.esc(s)}</option>`).join('')}
            </select>
            <input class="bc-input" id="bcOwnSearch" value="${BC.esc(ownState.search)}" placeholder="Search stock or sector…" style="height:30px;width:185px">
            <button type="button" class="bc-btn sm" id="bcOwnCsv">CSV</button>
          </div>
        </div>
        ${ownState.sector ? `<div class="bc-fpi-active-chip"><span>Sector filter: <strong>${BC.esc(ownState.sector)}</strong>${sectorMapped ? ` → ${BC.esc(sectorMapped.join(', '))}` : noCrosswalk ? ' (no 1:1 listed equity group)' : ''}</span><button type="button" class="bc-btn sm" id="bcClearSecFilter">Clear ×</button></div>` : ''}
        <div class="bc-panel-meta" style="margin-bottom:10px">${filtered.length.toLocaleString('en-IN')} matching · ${allOwn.length.toLocaleString('en-IN')} comparable of ${rawSymbols.toLocaleString('en-IN')} companies · ${historySymbols.toLocaleString('en-IN')} with multi-quarter filings · FII valid ${currentFiiSymbols.toLocaleString('en-IN')} · DII valid ${currentDiiSymbols.toLocaleString('en-IN')} · Snapshot ${BC.esc(latestOwnPeriod || '—')} · Changes in percentage points (pp).${archiveMeta ? ' Archive enriched: ' + Number(archiveMeta.historical_rows_added || 0).toLocaleString('en-IN') + ' rows.' : ''} Click a row for filing history.</div>
        <div class="bc-table-wrap">
          <table class="bc-table">
            <thead><tr>
              <th data-osort="symbol">Stock${arrow('symbol')}</th>
              <th title="Top row: FII % · Bottom row: DII %">FII / DII Trend</th>
              <th class="num" data-osort="fiiCur">FII %${arrow('fiiCur')}</th>
              <th class="num" data-osort="fiiDelta">FII Δ${arrow('fiiDelta')}</th>
              <th class="num" data-osort="diiCur">DII %${arrow('diiCur')}</th>
              <th class="num" data-osort="diiDelta">DII Δ${arrow('diiDelta')}</th>
              <th class="num" data-osort="combDelta" title="Sum of FII Δ and DII Δ (only when both filings exist)">Comb Δ${arrow('combDelta')}</th>
              <th class="num" data-osort="maxStreak">Streaks${arrow('maxStreak')}</th>
              <th class="num" data-osort="dealNet30" title="30D net-of-flip bulk/block deal value (disclosed clients)">30D Bulk${arrow('dealNet30')}</th>
              <th class="num">Action</th>
            </tr></thead>
            <tbody>
              ${filtered.length ? filtered.slice(0, ownState.limit).map(r => {
                const exp = ownState.expanded === r.symbol;
                const badge = BC.formatDealBadge ? BC.formatDealBadge(r.deal30, true) : '';
                return `<tr data-exp="${BC.esc(r.symbol)}" style="cursor:pointer">
                  <td><strong>${BC.esc(r.symbol)}</strong><div class="muted">${BC.esc(r.name.slice(0, 30))}${r.sector ? ' · ' + BC.esc(r.sector.slice(0, 22)) : ''}</div></td>
                  <td>${dualMiniTrendSVG(r.hist)}</td>
                  <td class="num">${r.fiiCur !== null ? BC.fmt(r.fiiCur, 2) + '%' : '—'}</td>
                  <td class="num ${BC.clsSign(r.fiiDelta)}">${r.fiiDelta !== null ? BC.fmtSigned(r.fiiDelta, 2) : '—'}</td>
                  <td class="num">${r.diiCur !== null ? BC.fmt(r.diiCur, 2) + '%' : '—'}</td>
                  <td class="num ${BC.clsSign(r.diiDelta)}">${r.diiDelta !== null ? BC.fmtSigned(r.diiDelta, 2) : '—'}</td>
                  <td class="num ${BC.clsSign(r.combDelta)}">${r.combDelta !== null ? BC.fmtSigned(r.combDelta, 2) : '—'}</td>
                  <td class="num" style="white-space:nowrap">${r.streak >= 1 ? `<span class="bc-pill pos" title="Consecutive FII raises">F${r.streak}Q</span>` : ''}${r.diiStreak >= 1 ? `<span class="bc-pill info" style="margin-left:3px" title="Consecutive DII raises">D${r.diiStreak}Q</span>` : ''}${!r.streak && !r.diiStreak ? '—' : ''}</td>
                  <td class="num">${badge || '<span class="muted">—</span>'}</td>
                  <td class="num"><button type="button" class="bc-btn sm" data-open="${BC.esc(r.symbol)}">Chart</button></td>
                </tr>
                ${exp ? `<tr style="background:var(--bc-surface-2)"><td colspan="10" style="padding:12px 16px">
                  <div style="font-size:12px;font-weight:660;margin-bottom:6px">${BC.esc(r.symbol)} — Quarterly Shareholding History${r.sector ? ` · ${BC.esc(r.sector)}` : ''}${r.deal30?.topBuyer ? ` · 30D Top buyer: ${BC.esc(r.deal30.topBuyer)} (${BC.fmtINR(r.deal30.topBuyerCr, 1)} cr)` : ''}</div>
                  <div class="bc-table-wrap"><table class="bc-table">
                    <thead><tr><th>Quarter</th><th>Filed</th><th class="num">Promoter %</th><th class="num">FII %</th><th class="num">DII %</th><th class="num">Public %</th><th>Evidence</th></tr></thead>
                    <tbody>${r.hist.slice(0, 8).map(qv => {
                      const xurl = typeof qv[10] === 'string' && /^https:\/\/(?:nsearchives\.nseindia\.(?:com|in)|www\.bseindia\.com)\//.test(qv[10]) ? qv[10] : '';
                      return `<tr><td>${BC.esc(qv[0])}</td><td>${BC.esc(typeof qv[8] === 'string' ? qv[8] : 'Archive')}</td><td class="num">${BC.finite(qv[1]) ? BC.fmt(qv[1], 2) + '%' : '—'}</td><td class="num">${BC.finite(qv[2]) ? BC.fmt(qv[2], 2) + '%' : '—'}</td><td class="num">${BC.finite(qv[3]) ? BC.fmt(qv[3], 2) + '%' : '—'}</td><td class="num">${BC.finite(qv[4]) ? BC.fmt(qv[4], 2) + '%' : '—'}</td><td>${xurl ? `<a href="${BC.esc(xurl)}" target="_blank" rel="noopener noreferrer">Exchange XBRL ↗</a>` : 'Archive'}</td></tr>`;
                    }).join('')}</tbody>
                  </table></div>
                </td></tr>` : ''}`;
              }).join('') : `<tr><td colspan="10" class="bc-empty">${noCrosswalk ? 'No listed equity group maps directly to this NSDL category.' : 'No stocks match the current filters.'}</td></tr>`}
            </tbody>
          </table>
        </div>
        ${filtered.length > ownState.limit ? `<div style="text-align:center;margin-top:12px"><button type="button" class="bc-btn sm" id="bcOwnMore">Show more (${filtered.length - ownState.limit} remaining)</button></div>` : ''}
      </section>`;
    } else if (tab === 'deals') {
      const q = dealState.search.trim().toLowerCase();
      const cutoff30 = dealSum30.cutoff || '';
      const mcSnapDeals = BC.getMcSnapshot ? BC.getMcSnapshot() : {};
      const mMapDeals = mcSnapDeals?.m || {};
      const watchSet = BC.getWatchlist ? BC.getWatchlist() : new Set();

      const enrichedAll = allDeals.map(d => {
        const whoKey = classifyDealClient(d.investor, d.classification);
        const mcapCr = Number(mMapDeals[d.symbol]?.[1]);
        const validMcap = BC.finite(mcapCr) && mcapCr > 0 ? mcapCr : null;
        return {
          ...d,
          whoKey,
          mcapCr: validMcap,
          pctCo: validMcap ? pctOfCompany(d.valueCr, validMcap) : null,
          isStarred: watchSet.has(d.symbol),
        };
      });

      const baseScopeDeals = enrichedAll.filter(d => {
        if (dealState.window === '30d' && cutoff30 && d.date < cutoff30) return false;
        if (dealState.exchange !== 'all' && d.exchange !== dealState.exchange) return false;
        if (dealState.dealType !== 'all' && String(d.dealType || '').toUpperCase() !== dealState.dealType) return false;
        return true;
      });
      const sameDayKeys = getSameDayInOutKeys(baseScopeDeals);
      const sameDayCount = baseScopeDeals.reduce((acc, d) => acc + (sameDayKeys.has(sameDayKey(d)) ? 1 : 0), 0);
      const filteredDeals = baseScopeDeals.filter(d => {
        if (dealState.hideSameDay && sameDayKeys.has(sameDayKey(d))) return false;
        if (dealState.side !== 'all' && d.side !== dealState.side) return false;
        if (!matchesWhoFilter(d.whoKey, dealState.who)) return false;
        if (dealState.starred && !d.isStarred) return false;
        if (q && !(d.symbol + ' ' + d.name + ' ' + d.investor).toLowerCase().includes(q)) return false;
        return true;
      });

      const sortCmpNum = (a, b, dir) => {
        const av = BC.finite(a) ? a : null;
        const bv = BC.finite(b) ? b : null;
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        return (av - bv) * dir;
      };
      const sortedDeals = [...filteredDeals].sort((a, b) => {
        const k = dealState.sort || 'valueCr';
        const dir = dealState.dir || -1;
        if (k === 'date') return (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) * dir || (b.valueCr - a.valueCr);
        if (k === 'side' || k === 'exchange' || k === 'dealType' || k === 'symbol') {
          return String(a[k] || '').localeCompare(String(b[k] || '')) * dir || (b.valueCr - a.valueCr);
        }
        return sortCmpNum(a[k], b[k], dir) || b.date.localeCompare(a.date);
      });

      const aggRaw = aggregateDeals(filteredDeals, mMapDeals);
      const agg = [...aggRaw].sort((a, b) => {
        const k = dealState.aggSort || 'netAbs';
        const dir = dealState.aggDir || -1;
        if (k === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
        if (k === 'lastDate') return a.lastDate.localeCompare(b.lastDate) * dir;
        if (k === 'netAbs') return (Math.abs(a.net) - Math.abs(b.net)) * dir;
        return sortCmpNum(a[k], b[k], dir);
      });

      const dArrow = k => dealState.sort === k ? ` <span style="color:#60a5fa">${dealState.dir === 1 ? '▲' : '▼'}</span>` : '';
      const aArrow = k => dealState.aggSort === k ? ` <span style="color:#60a5fa">${dealState.aggDir === 1 ? '▲' : '▼'}</span>` : '';
      const hasDealFilters = dealState.window !== 'all' || dealState.side !== 'all' || dealState.exchange !== 'all' || dealState.dealType !== 'all' || dealState.who !== 'all' || dealState.starred || !dealState.hideSameDay || Boolean(q);
      const starredCount = watchSet.size;
      const liveStatusHtml = liveDealsMeta
        ? `<span class="bc-pill pos" title="Merged official NSE live large-deals snapshot">Live NSE · ${BC.esc(liveDealsMeta.asOnDate || 'latest')} (${liveDealsMeta.count || 0})</span>`
        : liveDealsErr
          ? `<span class="bc-pill warn" title="${BC.esc(liveDealsErr)}">Live NSE unavailable</span>`
          : '';
      body = `
        <div class="bc-grid-2">
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Net Bulk / Block Flow by Stock (₹ cr)</h2><span class="bc-panel-meta">${dealState.window === '30d' ? 'Last 30 days' : 'Rolling window'} · ${dealState.hideSameDay ? 'Excl. same-day in-and-out' : 'All rows'}</span></div>
            <div class="bc-svg-box">${divergingBarsSVG(aggRaw)}</div>
          </section>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Live Feed &amp; Import</h2><span class="bc-panel-meta">${liveStatusHtml || 'JSON or CSV · saved locally'}</span></div>
            <p class="bc-sub" style="margin-bottom:10px">Append your own NSE/BSE bulk or block deal rows. Format: <code>date,symbol,name,investor,side,valueCr,exchange</code></p>
            <div class="bc-controls">
              ${window.__bcHasLiveDealsApi ? `<button type="button" class="bc-btn" id="bcDealsLiveBtn" ${liveDealsBusy ? 'disabled' : ''}>${liveDealsBusy ? 'Refreshing…' : '↻ Live NSE'}</button>` : ''}
              <label class="bc-btn primary" style="cursor:pointer">Import CSV / JSON<input type="file" id="bcDealsImport" accept=".csv,.json,text/csv,application/json" hidden></label>
              <button type="button" class="bc-btn" id="bcDealsExport">Export Saved</button>
              <button type="button" class="bc-btn danger sm" id="bcDealsClear">Clear Local</button>
            </div>
            <p class="bc-note" style="margin-top:12px">Exchange archive: ${officialFeedReady ? (officialDeals.length.toLocaleString('en-IN') + ' validated rows · checked ' + BC.esc(dealMeta.checked_at_utc || 'timestamp unavailable')) : 'loading or unavailable'}. NSE rolling 366-day history; BSE ${BC.esc(dealMeta?.sources?.BSE?.status || 'not verified')}.${liveDealsMeta ? ` Live NSE overlay: ${liveDealsMeta.bulkCount || 0} bulk / ${liveDealsMeta.blockCount || 0} block (${BC.esc(liveDealsMeta.asOnDate || '')}).` : ''} <strong>Who:</strong> tags are heuristic name labels — verify official filings. <strong>% of company</strong> uses latest validated market cap.</p>
          </section>
        </div>
        <section class="bc-panel">
          <div class="bc-controls" style="justify-content:space-between;margin-bottom:12px;gap:8px;flex-wrap:wrap">
            <div class="bc-controls" style="flex-wrap:wrap">
              <button type="button" class="bc-btn sm ${dealState.view === 'agg' ? 'active' : ''}" data-dview="agg">By Stock (${agg.length})</button>
              <button type="button" class="bc-btn sm ${dealState.view === 'raw' ? 'active' : ''}" data-dview="raw">Deal Ledger (${sortedDeals.length})</button>
              <select class="bc-select" id="bcDealWin" style="height:30px"><option value="all" ${dealState.window === 'all' ? 'selected' : ''}>Full window</option><option value="30d" ${dealState.window === '30d' ? 'selected' : ''}>Last 30D</option></select>
              <select class="bc-select" id="bcDealSide" style="height:30px"><option value="all">Buy &amp; Sell</option><option value="buy" ${dealState.side === 'buy' ? 'selected' : ''}>Buy only</option><option value="sell" ${dealState.side === 'sell' ? 'selected' : ''}>Sell only</option></select>
              <select class="bc-select" id="bcDealEx" style="height:30px"><option value="all">NSE &amp; BSE</option><option value="NSE" ${dealState.exchange === 'NSE' ? 'selected' : ''}>NSE</option><option value="BSE" ${dealState.exchange === 'BSE' ? 'selected' : ''}>BSE</option></select>
              <select class="bc-select" id="bcDealType" style="height:30px"><option value="all">Bulk &amp; Block</option><option value="BULK" ${dealState.dealType === 'BULK' ? 'selected' : ''}>Bulk</option><option value="BLOCK" ${dealState.dealType === 'BLOCK' ? 'selected' : ''}>Block</option></select>
              <select class="bc-select" id="bcDealWho" style="height:30px" title="Heuristic filter based on disclosed client name — not an exchange classification">${WHO_OPTIONS.map(([v, l]) => `<option value="${v}" ${dealState.who === v ? 'selected' : ''}>${BC.esc(l)}</option>`).join('')}</select>
              <button type="button" class="bc-btn sm ${dealState.hideSameDay ? 'active' : ''}" id="bcDealHideSameDay" aria-pressed="${dealState.hideSameDay}" title="Exclude rows where the same client both bought and sold the same stock on the same date" style="${dealState.hideSameDay ? 'background:rgba(59,130,246,.16);color:#60a5fa;border-color:rgba(59,130,246,.45)' : ''}">Hide same-day in-and-out (${sameDayCount.toLocaleString('en-IN')})</button>
              <button type="button" class="bc-btn sm ${dealState.starred ? 'active' : ''}" id="bcDealStarred" aria-pressed="${dealState.starred}" title="Show only symbols starred in your watchlist (${starredCount})" style="${dealState.starred ? 'background:rgba(250,204,21,.16);color:#facc15;border-color:rgba(250,204,21,.45)' : ''}">★ Starred only${starredCount ? ` (${starredCount})` : ''}</button>
            </div>
            <div class="bc-controls">
              <input class="bc-input" id="bcDealSearch" value="${BC.esc(dealState.search)}" placeholder="search ticker / company / client…" style="height:30px;width:220px">
              <button type="button" class="bc-btn sm" id="bcDealResetFilters" ${hasDealFilters ? '' : 'disabled'}>Clear filters</button>
            </div>
          </div>
          <div class="bc-table-wrap">
            ${dealState.view === 'agg' ? `<table class="bc-table">
              <thead><tr>
                <th data-asort="symbol" style="cursor:pointer">Stock${aArrow('symbol')}</th>
                <th class="num" data-asort="count" style="cursor:pointer">Deals${aArrow('count')}</th>
                <th class="num" data-asort="buy" style="cursor:pointer">Buy ₹ cr${aArrow('buy')}</th>
                <th class="num" data-asort="sell" style="cursor:pointer">Sell ₹ cr${aArrow('sell')}</th>
                <th class="num" data-asort="net" style="cursor:pointer">Net ₹ cr${dealState.aggSort === 'netAbs' ? ' <span style="color:#60a5fa">▼| |</span>' : aArrow('net')}</th>
                <th class="num" data-asort="netPctCo" style="cursor:pointer" title="Net deal value as % of latest validated market cap">% of company${aArrow('netPctCo')}</th>
                <th data-asort="lastDate" style="cursor:pointer">Last Date${aArrow('lastDate')}</th>
              </tr></thead>
              <tbody>${agg.length ? agg.slice(0, 200).map(x => `<tr><td>${watchSet.has(x.symbol) ? '<span style="color:#facc15;margin-right:3px" title="Starred">★</span>' : ''}${dealSymbolControl(x.symbol)}<div class="muted">${BC.esc(x.name)} · ${x.invCount} investor(s)</div></td><td class="num">${x.count}</td><td class="num bc-pos">${BC.fmt(x.buy, 2)}</td><td class="num bc-neg">${BC.fmt(x.sell, 2)}</td><td class="num ${BC.clsSign(x.net)}">${BC.fmtSigned(x.net, 2)}</td><td class="num ${x.netPctCo !== null ? BC.clsSign(x.netPctCo) : 'muted'}" title="${x.mcapCr ? `Market cap ₹${Math.round(x.mcapCr).toLocaleString('en-IN')} Cr` : 'Market cap unavailable'}">${x.netPctCo !== null ? `${x.netPctCo > 0 ? '+' : x.netPctCo < 0 ? '−' : ''}${Math.abs(x.netPctCo).toFixed(2)}%` : '—'}</td><td>${x.lastDate}</td></tr>`).join('') : '<tr><td colspan="7" class="bc-empty">No deals match the current filters.</td></tr>'}</tbody>
            </table>` : `<table class="bc-table">
              <thead><tr>
                <th data-dsort="date" style="cursor:pointer">Date${dArrow('date')}</th>
                <th data-dsort="symbol" style="cursor:pointer">Stock${dArrow('symbol')}</th>
                <th>Disclosed client</th>
                <th data-dsort="side" style="cursor:pointer">Side${dArrow('side')}</th>
                <th data-dsort="exchange" style="cursor:pointer">Exchange${dArrow('exchange')}</th>
                <th data-dsort="dealType" style="cursor:pointer">Type${dArrow('dealType')}</th>
                <th class="num" data-dsort="pctCo" style="cursor:pointer" title="Deal value as % of latest validated market cap">% of company${dArrow('pctCo')}</th>
                <th class="num" data-dsort="quantity" style="cursor:pointer">Shares${dArrow('quantity')}</th>
                <th class="num" data-dsort="valueCr" style="cursor:pointer">Value${dArrow('valueCr')}</th>
              </tr></thead>
              <tbody>${sortedDeals.length ? sortedDeals.slice(0, 250).map(d => {
                const wb = WHO_BADGES[d.whoKey];
                return `<tr>
                  <td>${d.date}</td>
                  <td>${d.isStarred ? '<span style="color:#facc15;margin-right:3px" title="Starred">★</span>' : ''}${dealSymbolControl(d.symbol)}<div class="muted">${BC.esc(d.name)}</div></td>
                  <td>${BC.esc(d.investor)}${wb?.label ? ` <span class="bc-pill ${wb.cls}" style="font-size:9.5px;padding:1px 5px" title="Heuristic label from client name — verify official filing">${wb.label}</span>` : ''}</td>
                  <td><span class="bc-pill ${d.side === 'buy' ? 'pos' : 'neg'}">${d.side === 'buy' ? 'Buy' : 'Sell'}</span></td>
                  <td>${d.exchange}</td>
                  <td>${BC.esc(d.dealType === 'BULK' ? 'Bulk' : d.dealType === 'BLOCK' ? 'Block' : d.dealType)}</td>
                  <td class="num ${d.pctCo !== null ? '' : 'muted'}" title="${d.mcapCr ? `Market cap ₹${Math.round(d.mcapCr).toLocaleString('en-IN')} Cr` : 'Market cap unavailable'}">${d.pctCo !== null ? d.pctCo.toFixed(2) + '%' : '—'}</td>
                  <td class="num">${d.quantity ? d.quantity.toLocaleString('en-IN') : '—'}</td>
                  <td class="num">₹${d.valueCr >= 100 ? Math.round(d.valueCr).toLocaleString('en-IN') : BC.fmt(d.valueCr, 2)} Cr</td>
                </tr>`;
              }).join('') : '<tr><td colspan="9" class="bc-empty">No deals match the current filters.</td></tr>'}</tbody>
            </table>`}
          </div>
        </section>`;
    } else if (tab === 'accum') {
      const Inst = window.BCInstitutional;
      const AP = window.BCAplus;
      const EA = window.BCEarnings;
      const I = window.BCIntel;
      const mcSnapAcc = BC.getMcSnapshot ? BC.getMcSnapshot() : null;
      const lfAcc = BC.getLiveFundamentals ? BC.getLiveFundamentals() : null;
      const eventsAcc = BC.getLiveEvents ? (BC.getLiveEvents()?.events || []) : [];

      let instReport = null;
      if (Inst?.buildScreenerList) {
        const volBySym = new Map();
        const eaBySym = new Map();
        for (const x of (snap.active || [])) {
          const bars = snap.series(x.symbol) || [];
          if (AP?.analyzeVolume && bars.length >= 25) volBySym.set(x.symbol, AP.analyzeVolume(bars, bars));
          if (EA?.analyzeCompany && (mcSnapAcc || lfAcc)) eaBySym.set(x.symbol, EA.analyzeCompany(x.symbol, { mc: mcSnapAcc, liveFundamentals: lfAcc, deals: allDeals, events: eventsAcc }, { sector: x.sector, industry: x.industry }));
        }
        instReport = Inst.buildScreenerList(snap.active || [], {
          deals: allDeals,
          latestDate: snap.latest,
          mc: mcSnapAcc,
          liveFundamentals: lfAcc,
          events: eventsAcc,
          volBySym,
          eaBySym,
        });
      }

      const accFilter = ownState.accFilter || 'all';
      const accScreenerOnly = !!ownState.accScreenerOnly;
      const rowsAll = instReport?.rows || [];
      const clsCounts = {};
      for (const r of rowsAll) clsCounts[r.classification] = (clsCounts[r.classification] || 0) + 1;
      const shownRows = rowsAll
        .filter(r => {
          if (accScreenerOnly && !r.screener.qualifies) return false;
          if (accFilter !== 'all' && r.classification !== accFilter) return false;
          return true;
        })
        .sort((a, b) => ((b.screener.qualifies ? 1 : 0) - (a.screener.qualifies ? 1 : 0)) || ((b.combInstDelta1Q ?? -99) - (a.combInstDelta1Q ?? -99)) || ((b.deals.netDirectionalCr || 0) - (a.deals.netDirectionalCr || 0)));

      const ds = instReport?.dealsSummary || { mirroredRemoved: 0, rowsScanned: 0 };
      const totalFlipCr = rowsAll.reduce((s, r) => s + (r.deals?.sameDayFlipVolumeCr || 0), 0);
      const pillForCls = c => c === 'Sustained accumulation' || c === 'Verified institutional accumulation' ? 'pos'
        : c === 'Potential early accumulation' ? 'info'
        : c === 'Distribution risk' ? 'neg' : '';

      body = `<div class="bc-note info" style="margin-bottom:10px">
          <strong>Institutional Intelligence Disclosure:</strong> Separates <strong>quarterly SHP disclosures &amp; exchange filings</strong> (delayed by quarter-end filing cadence, never real-time) from <strong>price/volume accumulation footprints</strong>. Deal feed deduplicated (${ds.mirroredRemoved} mirrored duplicate(s) removed) and netted against same-day round-trip flips (₹${BC.fmt(totalFlipCr, 1)} Cr same-day flip volume excluded).
        </div>
        <div class="bc-kpis" style="margin-bottom:12px">
          <div class="bc-kpi"><small>Sustained / Verified</small><strong class="bc-pos">${(clsCounts['Sustained accumulation'] || 0)} / ${(clsCounts['Verified institutional accumulation'] || 0)}</strong><span>Multi-Q streak / Verified flow</span></div>
          <div class="bc-kpi"><small>Potential Early Accum</small><strong style="color:#60a5fa">${clsCounts['Potential early accumulation'] || 0}</strong><span>Footprint / initial buying</span></div>
          <div class="bc-kpi"><small>Mixed / Distribution Risk</small><strong class="bc-neg">${clsCounts['Mixed institutional activity'] || 0} / ${clsCounts['Distribution risk'] || 0}</strong><span>Split or exit pressure</span></div>
          <div class="bc-kpi"><small>6-Factor Stealth Screen</small><strong class="bc-pos">${instReport?.qualified?.length || 0}</strong><span>Inst↑ + RS↑ + Support + Low-Vol PB + Earn + Non-Ext</span></div>
        </div>
        <section class="bc-panel">
          <div class="bc-controls" style="justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px">
            <div class="bc-controls" style="flex-wrap:wrap">
              <button type="button" class="bc-btn sm ${!accScreenerOnly && accFilter === 'all' ? 'active' : ''}" data-accflt="all">All (${rowsAll.length})</button>
              <button type="button" class="bc-btn sm ${accScreenerOnly ? 'active' : ''}" id="bcAccScreenToggle">6-Factor Inst + Tech Screener (${instReport?.qualified?.length || 0})</button>
              ${['Verified institutional accumulation', 'Sustained accumulation', 'Potential early accumulation', 'Mixed institutional activity', 'Distribution risk', 'Insufficient information'].map(cl => `<button type="button" class="bc-btn sm ${!accScreenerOnly && accFilter === cl ? 'active' : ''}" data-accflt="${BC.esc(cl)}">${BC.esc(cl)} (${clsCounts[cl] || 0})</button>`).join('')}
            </div>
            <button type="button" class="bc-btn sm" id="bcAccCsv">Export CSV</button>
          </div>
          <div class="bc-table-wrap"><table class="bc-table">
            <thead><tr>
              <th>Symbol</th><th>Classification</th><th>SHP Period / Filed</th>
              <th class="num">FII Δ (pp)</th><th class="num">DII Δ (pp)</th><th class="num">Prom Δ</th>
              <th class="num">Streak / Accel</th><th class="num">Net Dir Deals (Bulk/Blk)</th>
              <th>Ownership / Filing Evidence</th><th>Price / Vol Footprint (Not Proof)</th>
            </tr></thead>
            <tbody>${shownRows.slice(0, 100).map(r => `<tr>
              <td><button type="button" class="bc-link-sym" data-open="${BC.esc(r.symbol)}">${BC.esc(r.symbol)}</button><div class="muted" style="font-size:10px">${r.freshEntry ? '<span class="bc-pos">Fresh Entry</span>' : ''}${r.screener.qualifies ? ' <span class="bc-pill pos">Stealth Fit</span>' : ''}</div></td>
              <td><span class="bc-pill ${pillForCls(r.classification)}">${BC.esc(r.classification)}</span></td>
              <td style="font-size:11px">${BC.esc(r.reportingPeriod || 'Unavailable')}<div class="muted">${BC.esc(r.filedDate || 'Not real-time')}</div></td>
              <td class="num ${BC.clsSign(r.fiiDelta1Q)}">${r.fiiDelta1Q !== null ? BC.fmtSigned(r.fiiDelta1Q, 2) : '—'}</td>
              <td class="num ${BC.clsSign(r.diiDelta1Q)}">${r.diiDelta1Q !== null ? BC.fmtSigned(r.diiDelta1Q, 2) : '—'}</td>
              <td class="num ${BC.clsSign(r.promDelta1Q)}">${r.promDelta1Q !== null ? BC.fmtSigned(r.promDelta1Q, 2) : '—'}</td>
              <td class="num">${r.consecutiveAccQ ? r.consecutiveAccQ + 'Q' : '—'}${r.instAcceleration != null ? ` <small class="${BC.clsSign(r.instAcceleration)}">(${BC.fmtSigned(r.instAcceleration, 2)})</small>` : ''}</td>
              <td class="num ${BC.clsSign(r.deals.netDirectionalCr)}">${Math.abs(r.deals.netDirectionalCr) > 0.1 ? `${BC.fmtSigned(r.deals.netDirectionalCr, 1)} Cr<div class="muted" style="font-size:10px">Bulk ${BC.fmtSigned(r.deals.bulkNetCr, 1)} · Blk ${BC.fmtSigned(r.deals.blockNetCr, 1)}</div>` : '—'}</td>
              <td style="font-size:11px;white-space:normal;min-width:200px">${BC.esc(r.ownershipEvidence.slice(0, 2).join(' · ') || 'Unavailable')} · <span class="muted">MF: ${BC.esc(r.mfDelta1Q !== null ? r.mfDelta1Q + ' pp' : 'Unavailable')}</span></td>
              <td style="font-size:11px;white-space:normal;min-width:170px">${BC.esc(r.techAccumEvidence.slice(0, 2).join(' · ') || 'Unavailable')}</td>
            </tr>`).join('') || '<tr><td colspan="10" class="bc-empty">No stocks match this accumulation classification or screener filter.</td></tr>'}</tbody>
          </table></div>
        </section>`;

      setTimeout(() => {
        host.querySelectorAll('[data-accflt]').forEach(btn => {
          btn.onclick = () => { ownState.accFilter = btn.dataset.accflt; ownState.accScreenerOnly = false; render(host); };
        });
        const scBtn = host.querySelector('#bcAccScreenToggle');
        if (scBtn) scBtn.onclick = () => { ownState.accScreenerOnly = !ownState.accScreenerOnly; render(host); };
        const aCsv = host.querySelector('#bcAccCsv');
        if (aCsv) aCsv.onclick = () => {
          const csv = BC.toCSV(
            ['Symbol', 'Classification', 'Period', 'FiledDate', 'FII_Delta_pp', 'DII_Delta_pp', 'Prom_Delta_pp', 'Streak_Q', 'Inst_Accel_pp', 'Net_Bulk_Cr', 'Net_Block_Cr', 'Stealth_Screener'],
            shownRows.map(r => [r.symbol, r.classification, r.reportingPeriod || '', r.filedDate || '', r.fiiDelta1Q ?? '', r.diiDelta1Q ?? '', r.promDelta1Q ?? '', r.consecutiveAccQ, r.instAcceleration ?? '', r.deals.bulkNetCr, r.deals.blockNetCr, r.screener.qualifies ? 'YES' : 'NO'])
          );
          BC.downloadFile('institutional-accumulation-' + (snap.latest || 'eod') + '.csv', csv, 'text/csv');
          BC.toast('Institutional accumulation CSV exported');
        };
      }, 0);
    } else if (tab === 'daily') {
      const rows = Array.isArray(dailyData?.rows) ? dailyData.rows : [];
      if (!rows.length) {
        body = `<section class="bc-panel"><div class="bc-empty">${dailyLoaded ? 'Daily aggregate FII/DII cash-market activity unavailable.' : 'Loading daily cash-market FII/DII flows…'}</div></section>`;
      } else {
        const latest = rows[0];
        const sumN = (n, k) => rows.slice(0, n).reduce((s, r) => s + (BC.finite(r[k]) ? r[k] : 0), 0);
        const fii5 = sumN(5, 'fii_net_cr'), dii5 = sumN(5, 'dii_net_cr');
        const fii20 = sumN(20, 'fii_net_cr'), dii20 = sumN(20, 'dii_net_cr');
        const fiiStk = streakCount(rows, 'fii_net_cr');
        const diiStk = streakCount(rows, 'dii_net_cr');
        body = `
          <div class="bc-kpis" style="margin-bottom:12px">
            <div class="bc-kpi"><small>Latest FII Net (${BC.esc(latest.date)})</small><strong class="${BC.clsSign(latest.fii_net_cr)}">${fmtSignedCr(latest.fii_net_cr)}</strong><span>Streak: ${fiiStk > 0 ? fiiStk + 'D buy' : Math.abs(fiiStk) + 'D sell'}</span></div>
            <div class="bc-kpi"><small>Latest DII Net (${BC.esc(latest.date)})</small><strong class="${BC.clsSign(latest.dii_net_cr)}">${fmtSignedCr(latest.dii_net_cr)}</strong><span>Streak: ${diiStk > 0 ? diiStk + 'D buy' : Math.abs(diiStk) + 'D sell'}</span></div>
            <div class="bc-kpi"><small>5-Session Cumulative</small><strong class="${BC.clsSign(fii5)}">FII ${fmtSignedCr(fii5)}</strong><span>DII ${fmtSignedCr(dii5)}</span></div>
            <div class="bc-kpi"><small>20-Session Cumulative</small><strong class="${BC.clsSign(fii20)}">FII ${fmtSignedCr(fii20)}</strong><span>DII ${fmtSignedCr(dii20)}</span></div>
          </div>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Daily Cash-Market Flows — Last 20 Sessions (₹ Cr)</h2><span class="bc-panel-meta"><span style="color:var(--bc-pos)">■</span> FII buy · <span style="color:var(--bc-neg)">■</span> FII sell · <span style="color:#60a5fa">■</span> DII net · ${rows.length} sessions retained</span></div>
            <div class="bc-svg-box">${dailyFlowsSVG(rows)}</div>
          </section>
          <section class="bc-panel">
            <div class="bc-panel-head"><h2>Session Ledger</h2><span class="bc-panel-meta">NSE cash segment (provisional FII/FPI &amp; DII totals)</span></div>
            <div class="bc-table-wrap"><table class="bc-table">
              <thead><tr><th>Date</th><th class="num">FII Net ₹ cr</th><th class="num">DII Net ₹ cr</th><th class="num">FII Buy</th><th class="num">FII Sell</th><th class="num">DII Buy</th><th class="num">DII Sell</th></tr></thead>
              <tbody>${rows.slice(0, dailyLimit).map(r => `<tr>
                <td>${BC.esc(r.date)}</td>
                <td class="num ${BC.clsSign(r.fii_net_cr)}">${BC.fmtSigned(r.fii_net_cr, 1)}</td>
                <td class="num ${BC.clsSign(r.dii_net_cr)}">${BC.fmtSigned(r.dii_net_cr, 1)}</td>
                <td class="num">${BC.fmt(r.fii_buy_cr, 1)}</td>
                <td class="num">${BC.fmt(r.fii_sell_cr, 1)}</td>
                <td class="num">${BC.fmt(r.dii_buy_cr, 1)}</td>
                <td class="num">${BC.fmt(r.dii_sell_cr, 1)}</td>
              </tr>`).join('')}</tbody>
            </table></div>
            ${rows.length > dailyLimit ? `<div style="text-align:center;margin-top:12px"><button type="button" class="bc-btn sm" id="bcDailyMore">Show 30 more sessions</button></div>` : ''}
          </section>`;
      }
    }

    host.innerHTML = `<div class="bc-page">
      <div class="bc-page-head">
        <div>
          <div class="bc-eyebrow">Smart Money &amp; Ownership</div>
          <h1>FII / DII Flows &amp; Big-Money Tracker</h1>
          <p class="bc-sub">Monitor sector-level foreign portfolio flows alongside quarterly stock-by-stock FII &amp; DII ownership shifts and 30D bulk/block deals.</p>
        </div>
        <div class="bc-head-actions">
          <button type="button" class="bc-btn" id="bcOpenLegacyFii">Filing Dialog</button>
        </div>
      </div>

      ${renderSectorFlowCard(allOwn, latestOwnPeriod)}

      <div class="bc-kpis">
        <div class="bc-kpi"><small>FII Increased (${ownState.horizon}Q)</small><strong class="bc-pos">${fiiUp.toLocaleString('en-IN')}</strong><span>vs ${fiiDown.toLocaleString('en-IN')} decreased</span></div>
        <div class="bc-kpi"><small>DII Increased (${ownState.horizon}Q)</small><strong style="color:#60a5fa">${diiUp.toLocaleString('en-IN')}</strong><span>vs ${diiDown.toLocaleString('en-IN')} decreased</span></div>
        <div class="bc-kpi"><small>Dual FII + DII ↑</small><strong class="bc-pos">${dualUp.toLocaleString('en-IN')}</strong><span>${splitCnt.toLocaleString('en-IN')} FII↔DII splits</span></div>
        <div class="bc-kpi"><small>30D Bulk/Block Net</small><strong class="${BC.clsSign(netBulk30Total)}">${dealBySym.size ? fmtSignedCr(netBulk30Total) : (officialFeedReady ? '₹0 Cr' : 'Loading…')}</strong><span>${buyBulk30Stocks.toLocaleString('en-IN')} net-buy stocks · net of flips</span></div>
      </div>

      <div class="bc-tabs">
        <button type="button" class="${tab === 'ownership' ? 'active' : ''}" data-ftab="ownership">Stock FII &amp; DII</button>
        <button type="button" class="${tab === 'deals' ? 'active' : ''}" data-ftab="deals">Bulk &amp; Block Deals (${allDeals.length})</button>
        <button type="button" class="${tab === 'accum' ? 'active' : ''}" data-ftab="accum">Accumulation / Distribution</button>
        <button type="button" class="${tab === 'daily' ? 'active' : ''}" data-ftab="daily">Daily Market Flows</button>
      </div>

      ${body}
    </div>`;

    host.querySelector('#bcOpenLegacyFii').onclick = () => document.getElementById('fiiOpen')?.click();
    host.querySelectorAll('[data-ftab]').forEach(b => b.onclick = () => { tab = b.dataset.ftab; render(host); });
    host.querySelectorAll('[data-fpip]').forEach(b => b.onclick = () => { fpiPeriod = b.dataset.fpip; render(host); });
    host.querySelectorAll('[data-smode]').forEach(b => b.onclick = () => { sectorMode = b.dataset.smode; render(host); });
    host.querySelectorAll('[data-qinst]').forEach(b => b.onclick = () => { qtrInst = b.dataset.qinst; render(host); });
    host.querySelectorAll('[data-fpi-sec], [data-qtr-sec]').forEach(b => b.onclick = () => {
      const sec = b.dataset.fpiSec || b.dataset.qtrSec;
      ownState.sector = ownState.sector === sec ? '' : sec;
      ownState.limit = 80;
      tab = 'ownership';
      render(host);
    });
    const clrSec = host.querySelector('#bcClearSecFilter');
    if (clrSec) clrSec.onclick = () => { ownState.sector = ''; render(host); };

    host.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      const syms = [...new Set([...host.querySelectorAll('tbody [data-open]')].map(x => x.dataset.open))];
      BC.openStock(b.dataset.open, {
        list: syms.length ? syms : [b.dataset.open],
        label: `FII / DII · ${tab}`,
        originRoute: 'flows',
        originTitle: 'FII / DII',
      });
    });
    host.querySelectorAll('[data-ofilter]').forEach(b => b.onclick = () => { ownState.filter = b.dataset.ofilter; ownState.limit = 80; render(host); });
    host.querySelectorAll('[data-osort]').forEach(th => th.onclick = () => {
      const k = th.dataset.osort;
      if (ownState.sort === k) ownState.dir *= -1;
      else { ownState.sort = k; ownState.dir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    host.querySelectorAll('[data-exp]').forEach(tr => tr.onclick = e => {
      if (e.target.closest('button')) return;
      ownState.expanded = ownState.expanded === tr.dataset.exp ? '' : tr.dataset.exp;
      render(host);
    });
    const hor = host.querySelector('#bcOwnHor');
    if (hor) hor.onchange = () => { ownState.horizon = +hor.value; render(host); };
    const secSel = host.querySelector('#bcOwnSec');
    if (secSel) secSel.onchange = () => { ownState.sector = secSel.value; ownState.limit = 80; render(host); };
    const sr = host.querySelector('#bcOwnSearch');
    if (sr) sr.oninput = () => { ownState.search = sr.value; clearTimeout(sr._t); sr._t = setTimeout(() => { if (window.BCHub?.current() !== 'flows') return; render(host); const n = host.querySelector('#bcOwnSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const more = host.querySelector('#bcOwnMore');
    if (more) more.onclick = () => { ownState.limit += 80; render(host); };
    const dMore = host.querySelector('#bcDailyMore');
    if (dMore) dMore.onclick = () => { dailyLimit += 30; render(host); };
    const csvBtn = host.querySelector('#bcOwnCsv');
    if (csvBtn) csvBtn.onclick = () => {
      const csv = BC.toCSV(
        ['Symbol', 'Name', 'Sector', 'Period', 'FII %', 'FII Delta pp', 'DII %', 'DII Delta pp', 'Combined Delta pp', 'FII Streak Q', 'DII Streak Q', '30D Bulk Net Cr'],
        allOwn.filter(r => !ownState.sector || matchesSectorFilter(r.sector, ownState.sector)).map(r => [
          r.symbol, r.name, r.sector, r.period, r.fiiCur ?? '', r.fiiDelta ?? '', r.diiCur ?? '', r.diiDelta ?? '', r.combDelta ?? '', r.streak, r.diiStreak, r.dealNet30 !== null ? r.dealNet30.toFixed(2) : '',
        ])
      );
      BC.downloadFile('fii-dii-ownership-' + ownState.horizon + 'Q.csv', csv, 'text/csv');
      BC.toast('Ownership CSV exported');
    };
    host.querySelectorAll('[data-dview]').forEach(b => b.onclick = () => { dealState.view = b.dataset.dview; render(host); });
    const dWin = host.querySelector('#bcDealWin'); if (dWin) dWin.onchange = () => { dealState.window = dWin.value; render(host); };
    const dSide = host.querySelector('#bcDealSide'); if (dSide) dSide.onchange = () => { dealState.side = dSide.value; render(host); };
    const dEx = host.querySelector('#bcDealEx'); if (dEx) dEx.onchange = () => { dealState.exchange = dEx.value; render(host); };
    const dType = host.querySelector('#bcDealType'); if (dType) dType.onchange = () => { dealState.dealType = dType.value; render(host); };
    const dWho = host.querySelector('#bcDealWho'); if (dWho) dWho.onchange = () => { dealState.who = dWho.value; render(host); };
    const dSame = host.querySelector('#bcDealHideSameDay'); if (dSame) dSame.onclick = () => { dealState.hideSameDay = !dealState.hideSameDay; render(host); };
    const dStar = host.querySelector('#bcDealStarred'); if (dStar) dStar.onclick = () => { dealState.starred = !dealState.starred; render(host); };
    const dRst = host.querySelector('#bcDealResetFilters'); if (dRst) dRst.onclick = () => {
      dealState.window = 'all';
      dealState.side = 'all';
      dealState.exchange = 'all';
      dealState.dealType = 'all';
      dealState.who = 'all';
      dealState.starred = false;
      dealState.search = '';
      dealState.hideSameDay = true;
      render(host);
    };
    host.querySelectorAll('[data-dsort]').forEach(th => th.onclick = () => {
      const k = th.dataset.dsort;
      if (dealState.sort === k) dealState.dir *= -1;
      else { dealState.sort = k; dealState.dir = (k === 'symbol' || k === 'side' || k === 'exchange' || k === 'dealType') ? 1 : -1; }
      render(host);
    });
    host.querySelectorAll('[data-asort]').forEach(th => th.onclick = () => {
      const k = th.dataset.asort;
      if (dealState.aggSort === k) dealState.aggDir *= -1;
      else { dealState.aggSort = k; dealState.aggDir = k === 'symbol' ? 1 : -1; }
      render(host);
    });
    const dLive = host.querySelector('#bcDealsLiveBtn'); if (dLive) dLive.onclick = () => fetchLiveDeals(host, true);
    const dSr = host.querySelector('#bcDealSearch'); if (dSr) dSr.oninput = () => { dealState.search = dSr.value; clearTimeout(dSr._t); dSr._t = setTimeout(() => { if (window.BCHub?.current() !== 'flows') return; render(host); const n = host.querySelector('#bcDealSearch'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180); };
    const dImp = host.querySelector('#bcDealsImport');
    if (dImp) dImp.onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        let rows = [];
        if (f.name.endsWith('.json')) {
          const parsed = JSON.parse(text);
          rows = Array.isArray(parsed) ? parsed : (parsed.rows || []);
        } else {
          const parseCsvLine = l => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out; };
          const lines = text.split(/\r?\n/).filter(Boolean);
          const head = parseCsvLine(lines[0]).map(s => s.toLowerCase());
          for (const line of lines.slice(1)) {
            const cols = parseCsvLine(line);
            const obj = {};
            head.forEach((h, i) => { const k = h === 'valuecr' ? 'valueCr' : h === 'dealtype' ? 'dealType' : h; obj[k] = cols[i]; });
            rows.push(obj);
          }
        }
        const valid = rows.map(cleanDeal).filter(Boolean);
        if (!valid.length) throw Error('No valid deal rows found');
        const prev = BC.readStore(DEALS_KEY, []);
        BC.writeStore(DEALS_KEY, [...(Array.isArray(prev) ? prev : []), ...valid]);
        BC.toast('Imported ' + valid.length + ' deal row(s)');
        render(host);
      } catch (err) { BC.toast('Deal import failed: ' + err.message, 'warn'); }
    };
    const dExp = host.querySelector('#bcDealsExport');
    if (dExp) dExp.onclick = () => { BC.downloadFile('fii-deals-export.json', JSON.stringify(allDeals, null, 2), 'application/json'); BC.toast('Deals exported'); };
    const dClr = host.querySelector('#bcDealsClear');
    if (dClr) dClr.onclick = () => { if (confirm('Remove locally imported deals? Built-in verified seed rows stay intact.')) { BC.writeStore(DEALS_KEY, []); render(host); } };
  }

  BC.register('flows', { render, getAllDeals, title: 'FII / DII' });
})();
