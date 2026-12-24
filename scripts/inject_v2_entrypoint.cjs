'use strict';
const fs = require('node:fs');

const LINK = '<a href="./v2.html" class="pill" style="text-decoration:none;border:1px solid var(--line);color:var(--green);background:var(--accent)" aria-label="Open the v2 research terminal">Open v2 Terminal ↗</a>';

function inject(html) {
  if (html.includes('href="./v2.html"') && html.includes('Open v2 Terminal')) return html;
  const mode = html.indexOf('id="mode"');
  if (mode < 0) throw new Error('Main terminal header marker is missing');
  const start = html.lastIndexOf('<header', mode);
  const end = html.indexOf('</header>', mode);
  if (start < 0 || end < 0) throw new Error('Main terminal header is incomplete');
  const header = html.slice(start, end);
  const toolbarClose = header.lastIndexOf('</div>');
  if (toolbarClose < 0) throw new Error('Main terminal toolbar closing element is missing');
  const insertAt = start + toolbarClose;
  return html.slice(0, insertAt) + LINK + html.slice(insertAt);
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
module.exports = { inject, LINK };
