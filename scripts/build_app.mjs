#!/usr/bin/env node
/**
 * Breakout Charts T1 — Deterministic Zero-Dependency App Bundler
 *
 * Replaces the legacy 7-stage regex/string-splicing build scripts (`apply_*.py`).
 * Outputs a clean `_site/` (or target directory) containing:
 *   - index.html with content-hashed CSS & core JS + lazy chunk manifest
 *   - assets/app.<hash>.css (unified tokens + component + shell CSS)
 *   - assets/app-core.<hash>.js (pure core + EOD/personal sync + shell + default landing)
 *   - assets/chunk-{chart,discovery,intraday,markets,research,quant}.<hash>.js
 *   - sw.js with matching content-hashed precache list & build version
 *   - static data/, eod/, icons/, manifest.webmanifest, nse-health.json
 *
 * Usage:
 *   node scripts/build_app.mjs [outDir=_site] [--mode eod|personal]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let outDir = '_site';
  let mode = 'eod';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) {
      mode = argv[++i];
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice(7);
    } else if (!arg.startsWith('--')) {
      outDir = arg;
    }
  }
  if (!['eod', 'personal', 'public-thin'].includes(mode)) {
    throw new Error(`Invalid --mode "${mode}" (expected eod, personal, or public-thin)`);
  }
  return { outDir: path.resolve(ROOT, outDir), mode };
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function shortHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 10);
}

function assertJsSyntax(filename, source) {
  new vm.Script(source, { filename });
}

function assembleInsightsUI() {
  const entriesCjs = read('validation/entries.cjs');
  const tStart = entriesCjs.indexOf('function triggers(');
  const tEnd = entriesCjs.indexOf('\nfunction bucket(', tStart);
  if (tStart < 0 || tEnd <= tStart) {
    throw new Error('Could not slice triggers()/measure() from validation/entries.cjs');
  }
  const entryMath = entriesCjs.slice(tStart, tEnd);
  const edgeHistory = read('data/edge-history.json').trim();

  const forwardMatches = read('scripts/forward_matches.js').replace('/* ENTRY MATH */', entryMath);
  const edgeView = read('scripts/edge_view.js').replace('/* HISTORICAL BLOCKS */null', edgeHistory);
  const dailyViews = [
    read('scripts/radar_view.js'),
    forwardMatches,
    read('scripts/forward_view.js'),
    read('scripts/performance_view.js'),
    edgeView,
  ].join('\n');

  const insightsUi = read('scripts/insights_ui.js');
  if (!insightsUi.includes('/* DAILY VIEW */')) {
    throw new Error('Missing /* DAILY VIEW */ anchor in scripts/insights_ui.js');
  }
  const marketsJs = read('scripts/markets.js');
  const insightsAnchor = "$('insights').onclick=returnToList;";
  if (!insightsUi.includes(insightsAnchor)) {
    throw new Error('Missing markets anchor in scripts/insights_ui.js');
  }
  return insightsUi
    .replace('/* DAILY VIEW */', dailyViews)
    .replace(insightsAnchor, `${marketsJs.trimEnd()}\n${insightsAnchor}`);
}

function buildCssBundle() {
  const cssFiles = [
    'scripts/styles/base.css',
    'scripts/swing.css',
    'scripts/studio.css',
    'scripts/screen.css',
    'scripts/insights.css',
    'scripts/onboarding.css',
    'scripts/workspace.css',
    'scripts/upgrade.css',
    'scripts/styles/tokens.css',
    'scripts/styles/chart.css',
    'scripts/styles/shell_v3.css',
    'scripts/styles/carbon.css',
    'scripts/styles/intraday.css',
  ];
  return cssFiles.map(f => `/* === ${f} === */\n${read(f)}`).join('\n\n');
}

function concatJs(entries, label) {
  const parts = entries.map(entry => {
    if (typeof entry === 'string') {
      return `/* === ${entry} === */\n${read(entry).trimEnd()};`;
    }
    return `/* === ${entry.name} === */\n${entry.content.trimEnd()};`;
  });
  const combined = parts.join('\n\n') + '\n';
  assertJsSyntax(label, combined);
  return combined;
}

function copyIfExists(srcRel, dstAbs, overwrite = true) {
  const src = path.join(ROOT, srcRel);
  if (!fs.existsSync(src)) return;
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dstAbs, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      copyIfExists(path.join(srcRel, entry.name), path.join(dstAbs, entry.name), overwrite);
    }
  } else {
    if (!overwrite && fs.existsSync(dstAbs)) return;
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.copyFileSync(src, dstAbs);
  }
}

function buildSite({ outDir, mode }) {
  fs.mkdirSync(outDir, { recursive: true });
  const assetsDir = path.join(outDir, 'assets');
  if (fs.existsSync(assetsDir)) fs.rmSync(assetsDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  // 1. CSS bundle
  const cssSource = buildCssBundle();
  const cssHash = shortHash(cssSource);
  const cssRel = `./assets/app.${cssHash}.css`;
  fs.writeFileSync(path.join(outDir, 'assets', `app.${cssHash}.css`), cssSource);

  // 1b. Thin public read-only bundle (0 proprietary strategy modules; consumes sanitized backend projections)
  if (mode === 'public-thin') {
    const adapterJs = concatJs(['scripts/core/public_projection_adapter.js'], 'public-thin-adapter.js');
    const adapterHash = shortHash(adapterJs);
    const adapterRel = `./assets/public-thin.${adapterHash}.js`;
    fs.writeFileSync(path.join(outDir, 'assets', `public-thin.${adapterHash}.js`), adapterJs);

    const buildVersion = shortHash([cssHash, adapterHash, mode].join('|'));
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://breakoutcharts18-source.github.io https://raw.githubusercontent.com; object-src 'none'; base-uri 'self'">
<title>Breakout Charts T1 — Public Thin Terminal</title>
<link rel="stylesheet" href="${cssRel}">
<style>
  body{padding:18px;max-width:1180px;margin:0 auto}
  .pt-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px}
  .pt-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:16px}
  .pt-card{border:1px solid var(--line,#273142);border-radius:10px;padding:12px;background:var(--panel,#111827)}
  .pt-table{width:100%;border-collapse:collapse;font-size:13px}
  .pt-table th,.pt-table td{padding:7px 9px;border-bottom:1px solid var(--line,#273142);text-align:left}
</style>
</head>
<body>
  <div class="pt-bar">
    <div><h1 style="margin:0;font-size:20px">Breakout Charts T1 · Thin Read-Only Mode</h1><div id="ptMeta" style="font-size:12px;opacity:.75">Loading sanitized server projections…</div></div>
    <button type="button" id="ptRefresh" class="bc-btn sm">↻ Refresh</button>
  </div>
  <div class="pt-grid" id="ptKpis"></div>
  <section class="pt-card" style="margin-bottom:14px"><h2 style="margin:0 0 8px;font-size:14px">Swing Lab Signals (Sanitized)</h2><div style="overflow-x:auto"><table class="pt-table"><thead><tr><th>Symbol</th><th>Sector</th><th>Close</th><th>Trigger</th><th>Stop</th><th>Target</th></tr></thead><tbody id="ptSignals"></tbody></table></div></section>
  <section class="pt-card"><h2 style="margin:0 0 8px;font-size:14px">Market Radar (Top 30 Sample)</h2><div style="overflow-x:auto"><table class="pt-table"><thead><tr><th>Symbol</th><th>Close</th><th>Date</th><th>Tags</th></tr></thead><tbody id="ptRadar"></tbody></table></div></section>
  <script>window.__bcBuildVersion=${JSON.stringify(buildVersion)};window.__T1_PROJECTION_BASE=window.__T1_PROJECTION_BASE||'./projections';</script>
  <script src="${adapterRel}"></script>
  <script>
  (async function(){
    const esc = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const base = window.__T1_PROJECTION_BASE;
    async function load() {
      const [radar, swing, health] = await Promise.all([
        window.T1PublicProjection.fetchProjection('radar', base + '/public-radar.json', { defaultFreshness: 'eod' }),
        window.T1PublicProjection.fetchProjection('swinglab', base + '/public-swinglab.json', { defaultFreshness: 'eod' }),
        window.T1PublicProjection.fetchProjection('market-health', base + '/public-market-health.json', { defaultFreshness: 'eod' }),
      ]);
      const rd = radar.data || {}, sw = swing.data || {}, mh = health.data || {};
      document.getElementById('ptMeta').textContent = 'Session: ' + (rd.latest || sw.latest || '—') + ' · Freshness: ' + radar.freshness + ' · Zero proprietary JS in client bundle';
      document.getElementById('ptKpis').innerHTML = [
        ['Market Health', (mh.healthScore ?? '—') + ' (' + (mh.exposurePosture || '—') + ')'],
        ['Radar Symbols', rd.count ?? '—'],
        ['Swing Signals', (sw.signals || []).length],
        ['Forming Setups', (sw.forming || []).length],
      ].map(([l,v]) => '<div class="pt-card"><div style="font-size:11px;opacity:.7;text-transform:uppercase">' + esc(l) + '</div><div style="font-size:22px;font-weight:700">' + esc(v) + '</div></div>').join('');
      document.getElementById('ptSignals').innerHTML = (sw.signals || []).slice(0, 30).map(x => '<tr><td><strong>' + esc(x.sym) + '</strong></td><td>' + esc(x.sector || '—') + '</td><td>' + esc(x.close) + '</td><td>' + esc(x.trigger) + '</td><td>' + esc(x.stop) + '</td><td>' + esc(x.target) + '</td></tr>').join('') || '<tr><td colspan="6">No sanitized signals available.</td></tr>';
      document.getElementById('ptRadar').innerHTML = (rd.metrics || []).filter(m => !m.excluded).slice(0, 30).map(m => '<tr><td><strong>' + esc(m.symbol) + '</strong></td><td>' + esc(m.close) + '</td><td>' + esc(m.date) + '</td><td>' + esc((m.setupTags || []).join(', ') || '—') + '</td></tr>').join('') || '<tr><td colspan="4">No sanitized radar rows available.</td></tr>';
    }
    document.getElementById('ptRefresh').addEventListener('click', load);
    await load();
  })();
  </script>
</body>
</html>`;
    fs.writeFileSync(path.join(outDir, 'index.html'), html);
    if (fs.existsSync(path.join(ROOT, 'fonts'))) {
      fs.cpSync(path.join(ROOT, 'fonts'), path.join(outDir, 'fonts'), { recursive: true });
    }
    const nojekyll = path.join(outDir, '.nojekyll');
    if (!fs.existsSync(nojekyll)) fs.writeFileSync(nojekyll, '');
    return {
      outDir,
      mode,
      buildVersion,
      htmlBytes: Buffer.byteLength(html),
      css: { file: cssRel, bytes: Buffer.byteLength(cssSource) },
      core: { file: adapterRel, bytes: Buffer.byteLength(adapterJs) },
      chunks: {},
    };
  }

  // 2. Core JS bundle
  const syncScripts = mode === 'personal'
    ? [
        'scripts/daily.js',
        {
          name: 'personal-sync-and-refresh',
          content: `(() => {\n${read('scripts/core/personal_sync.js')}\n${read('scripts/refresh_prices.js')}\n})();`,
        },
      ]
    : ['scripts/eod_client.js'];

  const coreEntries = [
    'scripts/core/fetch_dedupe.js',
    'scripts/core/indicators.js',
    'scripts/core/storage.js',
    'scripts/core/nse_diag.js',
    'scripts/data_health_engine.js',
    'scripts/swing_engine.js',
    'scripts/tradebook.js',
    'scripts/lab.js',
    'scripts/breadth_engine.js',
    'scripts/market_health_engine.js',
    'scripts/regime_engine.js',
    'scripts/intelligence_engine.js',
    'scripts/red_flags.js',
    'scripts/earnings_engine.js',
    'scripts/aplus_screener.js',
    'scripts/post_results_engine.js',
    'scripts/institutional_engine.js',
    'scripts/regime_perf_engine.js',
    'scripts/false_breakout_engine.js',
    'scripts/trade_planner_engine.js',
    'scripts/portfolio_sim_engine.js',
    'scripts/journal_intel_engine.js',
    'scripts/research_centre_engine.js',
    'scripts/intelligent_alerts.js',
    'scripts/live_overlay.js',
    'scripts/lab_costs.js',
    'scripts/entry_monitor.js',
    'scripts/lab_brain.js',
    'scripts/core/chart_host.js',
    'scripts/core/fundamentals_runtime.js',
    ...syncScripts,
    'scripts/upgrade_core.js',
    'scripts/swing_evidence.js',
    'scripts/swing_growth_view.js',
    'scripts/catalysts_store.js',
    'scripts/swing_desk.js',
    'scripts/swing_board.js',
    'scripts/swing_board_view.js',
    'scripts/three_bo_view.js',
    'scripts/portfolio_desk.js',
    'scripts/overview_market.js',
    'scripts/today_desk.js',
    'scripts/watchlist_view.js',
    'scripts/upgrade_shell.js',
    'scripts/onboarding.js',
    'scripts/pwa.js',
  ];
  const coreSource = concatJs(coreEntries, `app-core(${mode}).js`);
  const coreHash = shortHash(coreSource);
  const coreRel = `./assets/app-core.${coreHash}.js`;
  fs.writeFileSync(path.join(outDir, 'assets', `app-core.${coreHash}.js`), coreSource);

  // 3. Lazy Route Chunks
  const chunkDefs = {
    intraday: [
      'scripts/intraday_engine.js',
      'scripts/intraday_view.js',
    ],
    chart: [
      ...(mode === 'personal' ? ['scripts/yahoo_quotes.js'] : []),
      'scripts/chart.js',
      'scripts/studio.js',
      'scripts/screen.js',
      'scripts/screen_ui.js',
      'scripts/smart_money.js',
      'scripts/research_deck.js',
      'scripts/chart_snapshot.js',
      'scripts/company_encyclopedia.js',
      'scripts/daily_radar.js',
      'scripts/edge.js',
      'scripts/insights.js',
      'scripts/feeds.js',
      'scripts/filing_data.js',
      'scripts/call_insights.js',
      'scripts/filing_desk.js',
      'scripts/research_panels.js',
      'scripts/call_panels.js',
      'scripts/auto_research.js',
      { name: 'scripts/insights_ui.js(assembled)', content: assembleInsightsUI() },
    ],
    discovery: [
      'scripts/scan_engine.js',
      'scripts/swing_trial.js',
      'scripts/swing_screen.js',
      'scripts/smart_radar.js',
      'scripts/genesis_2x.js',
      'scripts/alerts_briefing.js',
      'scripts/compare_desk.js',
    ],
    markets: [
      'scripts/sector_rotation.js',
      'scripts/groups_engine.js',
      'scripts/groups_suite.js',
      'scripts/market_lab_data.js',
      'scripts/smart_tape_view.js',
      'scripts/flows_desk.js',
      'scripts/fii_flows.js',
      'scripts/research_note.js',
    ],
    research: [
      'scripts/apex_fundamentals.js',
      'scripts/research_hub.js',
      'scripts/intel_desks.js',
    ],
    quant: [
      'scripts/swing_lab_engine.js',
      'scripts/swing_lab_view.js',
      'scripts/alpha_view.js',
      'scripts/trade_lab.js',
      'scripts/trade_lab_ui.js',
      'scripts/edge_bt.js',
      'scripts/brokers_view.js',
    ],
  };

  const chunkManifest = {};
  const chunkStats = {};
  for (const [name, entries] of Object.entries(chunkDefs)) {
    const js = concatJs(entries, `chunk-${name}.js`);
    const h = shortHash(js);
    const filename = `chunk-${name}.${h}.js`;
    fs.writeFileSync(path.join(outDir, 'assets', filename), js);
    chunkManifest[name] = `./assets/${filename}`;
    chunkStats[name] = { file: `./assets/${filename}`, bytes: Buffer.byteLength(js) };
  }

  // 4. Build version & rendered index.html
  const buildVersion = shortHash(
    [cssHash, coreHash, ...Object.values(chunkManifest), mode].join('|')
  );
  const disableYahoo = mode === 'eod' ? 'window.__BC_DISABLE_YAHOO_QUOTES=true;' : '';
  const bootTag = `<script>${disableYahoo}window.__bcBuildVersion=${JSON.stringify(buildVersion)};window.__BC_CHUNKS=${JSON.stringify(chunkManifest)};</script>\n  <script defer src="${coreRel}"></script>`;

  let html = read('index.html');
  if (!html.includes('<!-- BC_CSS -->') || !html.includes('<!-- BC_BOOT_SCRIPTS -->')) {
    throw new Error('index.html missing <!-- BC_CSS --> or <!-- BC_BOOT_SCRIPTS --> markers');
  }
  html = html
    .replace('<!-- BC_CSS -->', `<link rel="stylesheet" href="${cssRel}">`)
    .replace('<!-- BC_BOOT_SCRIPTS -->', bootTag);
  fs.writeFileSync(path.join(outDir, 'index.html'), html);

  // 5. Static runtime assets & data directories (avoid deleting existing eod/ or live data if building in place)
  for (const staticFile of ['manifest.webmanifest', 'nse-health.json', 'robots.txt']) {
    if (outDir !== ROOT) copyIfExists(staticFile, path.join(outDir, staticFile));
  }
  if (outDir !== ROOT) {
    for (const file of ['index.html', 'paper.css', 'paper.mjs', 'lock.mjs']) {
      copyIfExists('ui/paper/' + file, path.join(outDir, 'paper', file));
    }
    copyIfExists('icons', path.join(outDir, 'icons'));
    copyIfExists('fonts', path.join(outDir, 'fonts'));
    copyIfExists('data', path.join(outDir, 'data'), false);
    copyIfExists('eod', path.join(outDir, 'eod'), false);
    copyIfExists('scripts/company_encyclopedia.js', path.join(outDir, 'scripts/company_encyclopedia.js'));
  }
  const nojekyll = path.join(outDir, '.nojekyll');
  if (!fs.existsSync(nojekyll)) fs.writeFileSync(nojekyll, '');

  // 6. Stamp Service Worker with deterministic precache manifest
  const swPrecache = [
    './',
    './index.html',
    './manifest.webmanifest',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/icon.svg',
    './fonts/dm-sans.woff2',
    ...[400, 500, 600].map(weight => `./fonts/plex-mono-${weight}.woff2`),
    cssRel,
    coreRel,
    ...Object.values(chunkManifest),
  ];
  let swSource = read('sw.js');
  swSource = swSource
    .replace(/__BC_CACHE_VERSION__/g, `bc-shell-v39-${buildVersion}`)
    .replace('__BC_PRECACHE_LIST__', JSON.stringify(swPrecache, null, 2));
  fs.writeFileSync(path.join(outDir, 'sw.js'), swSource);

  return {
    outDir,
    mode,
    buildVersion,
    htmlBytes: Buffer.byteLength(html),
    css: { file: cssRel, bytes: Buffer.byteLength(cssSource) },
    core: { file: coreRel, bytes: Buffer.byteLength(coreSource) },
    chunks: chunkStats,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const summary = buildSite(opts);
  console.log(JSON.stringify(summary, null, 2));
}

export { buildSite, parseArgs };
