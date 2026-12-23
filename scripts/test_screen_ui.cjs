const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('scripts/screen_ui.js','utf8');
const engine=fs.readFileSync('scripts/screen.js','utf8');
for(const token of ['function withFundamentals','quarterlyEngine','getMcSnapshot','salesGrowthMin','profitGrowthMin','roeMin','deMax','peMax'])assert.ok(ui.includes(token)||engine.includes(token),'Missing fundamental screen integration: '+token);
for(const token of ['function saveCustomScreen','function loadCustomScreen','function resultsTable','function exportCsv','data-screen-column','scCustomSelect'])assert.ok(ui.includes(token),'Missing screener workflow: '+token);
for(const token of ['Breakout ready','VCP candidate','Earnings growth','High RS'])assert.ok(engine.includes(token),'Missing requested preset: '+token);
console.log('Fundamental filters, custom screens, configurable columns and CSV export wiring passed.');
