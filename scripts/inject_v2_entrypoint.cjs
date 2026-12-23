'use strict';
const fs = require('node:fs');

const ANCHOR = '<button id="importBtn">Import</button></div></header>';
const LINK = '<a href="./v2.html" class="pill" style="text-decoration:none;border:1px solid var(--line);color:var(--green);background:var(--accent)" aria-label="Open the v2 research terminal">Open v2 Terminal ↗</a>';

function inject(html) {
  if (html.includes('href="./v2.html"') && html.includes('Open v2 Terminal')) return html;
  const count = html.split(ANCHOR).length - 1;
  if (count !== 1) throw new Error(`Expected one legacy header anchor, found ${count}`);
  return html.replace(ANCHOR, `<button id="importBtn">Import</button>${LINK}</div></header>`);
}

function main() {
  const target = process.argv[2] || '_site/index.html';
  const html = fs.readFileSync(target, 'utf8');
  const next = inject(html);
  const temp = target + '.tmp';
  fs.writeFileSync(temp, next);
  fs.renameSync(temp, target);
  console.log('Verified v2 terminal entry point in production root page.');
}

if (require.main === module) main();
module.exports = { inject, ANCHOR, LINK };
