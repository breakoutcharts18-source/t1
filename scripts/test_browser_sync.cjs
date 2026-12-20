const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const start = html.indexOf('function archiveFreshEnough(');
const end = html.indexOf('\n self.onmessage=async e=>', start);
assert(start >= 0 && end > start, 'Sync archive fallback anchors changed');

const messages = [];
const context = { self: { postMessage: message => messages.push(message) } };
vm.runInNewContext(
  html.slice(start, end) +
    '\nglobalThis.archiveFreshEnough=archiveFreshEnough;globalThis.useFreshArchive=useFreshArchive;',
  context,
);

const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const daysAgo = days => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
const archiveDate = daysAgo(4);
const archive = { ABC: [[archiveDate, 100, 102, 99, 101, 1000]] };

assert.equal(context.archiveFreshEnough(archiveDate, archive), true);
assert.equal(context.archiveFreshEnough(daysAgo(5), archive), false);
assert.equal(context.archiveFreshEnough(daysAgo(-1), archive), false);
assert.equal(context.archiveFreshEnough('2026-99-99', archive), false);
assert.equal(
  context.archiveFreshEnough(archiveDate, { ABC: [...archive.ABC, [daysAgo(3), 100, 102, 99, 101, 1000]] }),
  false,
  'Partial daily catch-up rows must not be mistaken for an untouched archive',
);

const fallback = context.useFreshArchive(archiveDate, archive, 1000, 500, new Error('API unavailable'));
assert.deepEqual(
  { latest: fallback.latest, count: fallback.count, active: fallback.active, sessions: fallback.sessions, archiveOnly: fallback.archiveOnly },
  { latest: archiveDate, count: 1000, active: 500, sessions: 0, archiveOnly: true },
);
assert.match(messages.at(-1).status, /using validated archive/);
assert.throws(
  () => context.useFreshArchive(daysAgo(5), archive, 1000, 500, new Error('API unavailable')),
  /archive is not current/,
);
assert.throws(
  () =>
    context.useFreshArchive(
      archiveDate,
      { ABC: [...archive.ABC, [daysAgo(3), 100, 102, 99, 101, 1000]] },
      1000,
      500,
      new Error('API unavailable'),
    ),
  /archive is not current/,
);

console.log('Browser sync archive fallback checks passed');
