'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const client = fs.readFileSync('scripts/eod_client.js', 'utf8');
const patch = fs.readFileSync('scripts/apply_insights.py', 'utf8');
assert.ok(client.includes("$('importBtn').before(wrap);"),
  'EOD sync wrapper insertion anchor must exist');
assert.ok(patch.includes('swap("$(' + "'importBtn').before(wrap);" + '","$(' + "'utilityMenu').after(wrap);" + '")'),
  'Insights integration must move the complete sync wrapper, not the button alone');
console.log('Theme/Insights integration preserves the Sync progress wrapper.');
