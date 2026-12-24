const assert = require('node:assert/strict');
const fs = require('node:fs');
const market = fs.readFileSync('ui/views/market.js', 'utf8');
assert.ok(market.includes('EOD close (₹)'), 'Market picks must show the validated EOD close');
assert.ok(market.includes('latest validated GitHub-published EOD snapshot'), 'Market UI must disclose its GitHub EOD source and date');
assert.ok(!market.includes('yahoo-proxy.breakoutcharts18.workers.dev'), 'No Yahoo quote worker may be called');
assert.ok(!market.includes('startLiveQuotes'), 'No live quote polling may be started');
assert.ok(!market.includes('data-live-quote'), 'No live quote placeholders may be rendered');
console.log('GitHub-published EOD-only market pricing checks passed.');
