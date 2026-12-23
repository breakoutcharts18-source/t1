const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const chart = read('chart.js');
const terminal = read('chart_terminal.js');
const calls = read('call_panels.js');
const finance = read('research_panels.js');
const hub = read('research_hub.js');
for (const token of ['xReplay', 'function replayDialog', 'window.T1ChartDesk', 'exitReplay', 'getDailyBars']) {
  assert(chart.includes(token), 'Chart replay missing ' + token);
}
for (const token of ['lens:[20,50,200]', 'function drawings()', 'data-tool="level"', 'data-tool="line"', 'data-tool="box"', 'xRS', 'xPivot']) {
  assert(chart.includes(token), 'Chart study/drawing control missing ' + token);
}
for (const token of ['t1ChartSector','t1ChartStats','t1RightResize','researchConcall','t1SavePlan','t1-trade-plan-v1','Not available']) {
  assert(terminal.includes(token), 'Chart terminal integration missing ' + token);
}
assert(calls.includes('window.renderConcallPanel'), 'Source-linked concall panel is not exposed to the chart terminal');
assert(finance.includes('Promoter pledge') && finance.includes('Recent announcements & exchange filings'), 'Financial research panel is missing pledge or announcement coverage');
assert(finance.includes('NSE company announcements') && finance.includes('NSE shareholding-pattern filings'), 'Financial research panel is missing official source links');
assert(hub.includes('officialQuarter') && hub.includes('quarterlyBasis') && hub.includes('Sales QoQ') && hub.includes('PAT QoQ'), 'Quarterly results must expose source basis and YoY/QoQ comparisons');
assert(hub.includes('Annual Statements') && hub.includes('annualLoad(annualSymbol)') && hub.includes('ROCE: Not available') && hub.includes('Debt trend: Not available'), 'Annual statement coverage or explicit unavailable ratios missing');
assert(terminal.includes('function updateQuantity()') && terminal.includes('Math.floor(risk/perShare)') && terminal.includes('₹ risk budget'), 'Risk-budget whole-share quantity calculation missing');
assert(chart.includes('getDailyBars(){return (data[selected]||[])'), 'Daily OHLC accessor missing');
assert(terminal.includes("['5D range'"), 'Five-session range statistic missing');
console.log('Chart replay, daily OHLC stats, financial statements, annual trends, saved plan and concall bridge tests passed.');
