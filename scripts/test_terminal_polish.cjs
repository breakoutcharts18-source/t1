'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const shell = fs.readFileSync('scripts/upgrade_shell.js', 'utf8');
const css = fs.readFileSync('scripts/upgrade.css', 'utf8');
assert(shell.includes("document.getElementById('syncEod')"), 'Shell must bind the existing EOD sync engine');
assert(shell.includes("document.getElementById('syncInfo')"), 'Shell must expose sync progress');
assert(shell.includes("id = 'bcMobileSyncDock'"), 'Mobile sync dock must exist');
assert(shell.includes("syncButton.click()"), 'Mobile action must invoke the existing sync engine, not a duplicate implementation');
assert(shell.includes('mobileStatus.textContent = syncInfo.textContent'), 'Mobile status must mirror actual sync progress');
assert(shell.includes("observe(syncButton") && shell.includes("observe(syncInfo"), 'Mobile sync state must track progress and disabled state');
assert(css.includes('#bcMobileSyncDock') && css.includes('@media(max-width:760px)'), 'Mobile sync dock must be visible on mobile');
assert(css.includes('#bcSyncControl #syncEod') && css.includes('#bcSyncControl #syncInfo'), 'Desktop sync control must show a compact status beneath the action');
assert(css.includes('#bcMobileSyncStatus[data-kind=error]') && css.includes('#bcMobileSyncStatus[data-kind=ok]'), 'Sync status must distinguish errors and success');
console.log('Terminal sync visibility and status checks passed');
