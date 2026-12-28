const assert = require('node:assert/strict');
const fs = require('node:fs');
const market = fs.readFileSync('ui/views/market.js', 'utf8');
const charts = fs.readFileSync('ui/views/charts.js', 'utf8');
assert.ok(market.includes('EOD close (₹)'), 'Market picks must show the validated EOD close');
assert.ok(market.includes('latest validated GitHub-published EOD snapshot'), 'Market UI must disclose its GitHub EOD source and date');
assert.ok(!market.includes('yahoo-proxy.breakoutcharts18.workers.dev'), 'No Yahoo quote worker may be called');
assert.ok(!market.includes('startLiveQuotes'), 'No live quote polling may be started');
assert.ok(!market.includes('data-live-quote'), 'No live quote placeholders may be rendered');
assert.ok(!charts.includes('yahoo-proxy.breakoutcharts18.workers.dev'), 'Chart view must not call a Yahoo quote worker');
assert.ok(!charts.includes('startLiveQuote') && !charts.includes('chLiveQuote'), 'Chart view must not poll external live quotes');
assert.ok(charts.includes('GitHub-published EOD only'), 'Chart view must disclose EOD-only pricing');
console.log('GitHub-published EOD-only market pricing checks passed.');

// The delayed feed may still hold the morning quote after the EOD refresh.
let open = false, latest = '2026-12-28', demo = false;
globalThis.BC = { snapshot: () => ({ latest, isDemo: demo }) };
globalThis.T1Board = { marketOpen: () => open };
const live = require('./live_overlay.js');
live.setClosingIndices(latest, [
  { name: 'Nifty 50', close: 100.44, previous: 100 },
  { name: 'Nifty 500', close: 200.51, previous: 200 },
  { name: 'Nifty Bank', close: 55, previous: 0 }
]);
assert.match(live.renderIndicesHtml(), /100\.44/);
assert.match(live.renderIndicesHtml(), /\+0\.44%/);
assert.match(live.renderIndicesHtml(), /200\.51/);
assert.doesNotMatch(live.renderIndicesHtml(), /NIFTY BANK/);
assert.equal(live.settledDay({ timestamp: new Date('2026-12-28T05:20:00Z') }), latest);
assert.equal(live.settledDay({ timestamp: new Date('2026-12-29T05:20:00Z') }), '');
open = true;
assert.equal(live.renderIndicesHtml(), '');
open = false;
demo = true;
assert.equal(live.renderIndicesHtml(), '');
demo = false;
latest = '2026-12-24';
assert.doesNotMatch(live.renderIndicesHtml(), /100\.44/);
console.log('Verified closes supersede earlier quotes only for matching closed sessions.');
