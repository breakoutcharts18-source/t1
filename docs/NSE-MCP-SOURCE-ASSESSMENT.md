# NSE MCP source assessment

Checked: 2026-12-23
Official reference: https://www.nse.in/nse-mcp
Official Terms of Use: https://www.nse.in/static/nse-terms-of-use

## What NSE publishes

NSE lists two remote Streamable HTTP MCP endpoints:

- Historical end-of-day Bhavcopy: https://mcp.nseindia.in/bhavcopy/cm/mcp
- CM market snapshot: https://mcp.nseindia.in/cmmkt/mcp

NSE describes the Bhavcopy service as covering 3,500+ listed equities and approximately five years of daily EOD history. Individual stock-history calls return up to three months, so a five-year backfill requires multiple calls. The CM market endpoint is delayed approximately 1–3 minutes and is not tick-by-tick or order-book data.

The official catalogue includes stock OHLCV history, date-based close, bulk quotes, market breadth, movers, volume rankings, SMA, 52-week levels, volume analysis, corporate actions, symbol lookup, index history/valuation/performance, market mood and stock-versus-index comparisons.

## Important limitations

1. NSE says historical prices are not adjusted for splits or bonus issues. T1 must not replace its corporate-action adjustment pipeline with raw MCP history. Any use for long-range technical analysis must reconcile official corporate actions and verify adjusted series.
2. This is not a fundamental-data or concall-transcript feed. It does not replace NSE XBRL results, shareholding filings, announcements, annual reports or transcripts.
3. NSE's MCP page states access is for informational purposes and not commercial purposes, and that access does not grant a licence to commercially exploit, train on or fine-tune the data.
4. The linked NSE Terms of Use state that copying, storing in an electronic retrieval system, aggregating, reproducing, distributing, displaying, publishing or otherwise using site content/data requires prior written permission unless an applicable permission/exception is expressly granted. The same terms prohibit systematic or automated data collection on or in relation to the website. The MCP-specific terms and the general website terms should be read together; do not assume the MCP endpoint is a blanket redistribution or storage licence.
5. T1 is a publicly hosted GitHub Pages application. Persisting MCP responses into committed JSON or redisplaying them to all visitors would be storage/redistribution. Do not implement that pipeline until NSE confirms the intended use in writing or provides a suitable data licence.

## Decision for T1

- Status: BLOCKED for automated ingestion into the public Pages data pipeline and public redistribution.
- Safe next step: use the MCP servers interactively in a supported AI client for personal research, within NSE's terms; do not mirror or persist their responses in T1.
- Revisit only after written permission/licensing confirms whether automated retrieval, storage, derived calculations, caching, and public display are allowed.
- If permission is obtained, start with a read-only proof of concept, preserve provenance/as-of timestamps, rate-limit calls, record raw response hashes, and compare sample dates against T1's existing official EOD/corporate-action adjusted pipeline before any source promotion.
