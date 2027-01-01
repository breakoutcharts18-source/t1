'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/intraday.yml'), 'utf8');

test('Weekday scans retain five-minute coverage on off-grid minutes', () => {
  const crons = [...yaml.matchAll(/^\s*- cron: '([^']+)'/gm)].map(m => m[1]);
  assert.equal(crons.length, 3);
  const times = [];
  for (const cron of crons) {
    const [minutes, hours, dom, month, dow] = cron.split(' ');
    assert.deepEqual([dom, month, dow], ['*', '*', '1-5']);
const [start, end = start] = hours.split('-').map(Number);
for (let h = start; h <= end; h++) {
for (const m of minutes.split(',').map(Number)) times.push(h * 60 + m);
}
}
times.sort((a, b) => a - b);
assert.deepEqual(times, Array.from({length: 82}, (_, i) => 3 * 60 + 46 + i * 5));
});
