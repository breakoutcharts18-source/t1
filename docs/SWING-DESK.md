# T1 Swing desk

Open **Overview → Swing desk**. The desk uses your existing T1 watchlist, local plans, active portfolio, broker journal, NSE close, 3BO report, sector ranks and filings. All decisions stay manual. No account connection is required for the browser workflow.

## Daily routine

1. **Evening · 15 min** — Sync after the close. Verify account capital, positions and stops in Portfolio first. T1 starts an empty portfolio at ₹5,00,000 as an example. Review the first five rows, open a chart from the ticker, then star, plan or log a pass. The entry, maximum price, stop and expiry are editable. Size buttons calculate whole shares using maximum entry, estimated costs, available capital at cost and your open risk limit. Concurrent pending plans are excluded. Check the combined exposure before any fills.
2. **Morning · 5 min** — Check flagged holdings, filings and planned prices. Stage changes compare with the last synced session you viewed on this device. The desk keeps up to 20 session snapshots per portfolio. A first visit has no comparison. The event feed covers the close date through seven days ahead and can be incomplete. Check the exchange for changes. A missing date is never proof there is no upcoming event.
3. **Monitor** — See recorded observations for eligible saved plans and holdings. Enable browser notifications explicitly for that page session. Keep the tab running and visible for reliable polling. The optional private monitor below works with the browser closed.
4. **Review** — Import your complete Zerodha equity tradebook CSV from a flat starting position in Journal. Completed delivery cycles are matched to the most recent preceding plan with a matching symbol, quantity and validity window. Ambiguous plans, scale-ins recorded as additions, later plans, mismatched quantities, passes and open trades are excluded from planned R. Verify symbol changes, corporate actions, fees and fills against your broker. A pass shows the raw change from its reference close when available, never simulated P&L.

**Rules** changes the near-pivot distance, default maximum extension, daily volume threshold, hold time, holding review interval and portfolio heat limit. The defaults are editable examples. Plans created on the chart use seven calendar days unless explicitly dated. Older plans without a portfolio ID remain visible across portfolios. A new decision supersedes the prior decision for that symbol. An expired plan appears for review until a later close. Editing a trailing stop in Portfolio preserves the initial stop used to measure R.

## Reading the signals

- The shortlist uses quality-filtered liquid equities with a same-session ALPHA pick, 3BO Pro signal, or RS of at least 80 and a qualifying T1 setup. Weak market regimes pause the shortlist. Other screens are available through Radar. The desk uses the higher of the rally and pause highs for 3BO Pro. The standard reference is the prior 20-session high. A saved plan overrides the reference.
- An EOD trigger requires a close at or above entry, within the maximum and meeting the daily relative volume rule. Intraday observations describe sampled prices only. The monitor differentiates a first observation above entry, an observed crossing, a return below, a reclaim and a hold. An interruption longer than the allowed quote age resets the hold. No tick-level or same-time intraday volume confirmation is inferred.
- Price observations require the current expected close and a dated quote during NSE hours. Delayed quotes older than six minutes and companion quotes older than 90 seconds are suppressed. Market Lab may report local observation time when exchange time is unavailable. The calendar uses T1's trading sessions with a weekday estimate outside covered years. Limited liquidity, gaps and data interruptions can prevent alerts or increase actual losses.
- The stop exposure estimate measures current mark to current stop. Missing, unpriced, unconfirmed or breached stops leave the total unknown. Per-trade size previews include estimated Indian charges. A held stock below its 20-day average or beyond the holding review interval is flagged at the close. The desk never changes stops automatically.
- The journal estimates net results using T1's existing charge model. Mean R uses initial planned entry minus stop times planned quantity. Entry drift compares the average broker entry with the plan. Browser backups include the desk settings, session history, alert log and actual plans. Keep your original broker CSV separately.

## Read-only MCP setup

Use Node.js 22 or newer and a local copy of the repository. In Overview, choose **Export for MCP** and save `t1-private.json` outside the repository. The export includes holdings, quantities, capital, levels, filings, browser alerts and aggregate journal statistics. It omits personal notes, raw broker fills and credentials. Store it privately. Replace the same file after each sync, morning review or plan change. No automatic upload runs.

For a client that supports local stdio MCP, adapt the two absolute file paths in this configuration.

```json
{
  "mcpServers": {
    "t1": {
      "command": "node",
      "args": [
        "/absolute/path/to/t1/local-companion/swing-mcp.cjs",
        "/absolute/private/path/t1-private.json"
      ]
    }
  }
}
```

The client launches the server. Each call re-reads that fixed snapshot. The seven tools are `scan_setups`, `morning_brief`, `sector_leaders`, `get_stock`, `portfolio_risk`, `review_trades` and `recent_alerts`. Add `--live` to the args array to expose `live_quote` through the optional bridge. An MCP client can send tool results to its model provider. Use a client you trust. Remote-only connectors need a separately secured deployment.

Try asking your MCP client to run this screen and explain the changes since the last reviewed close.

```json
{
  "watchOnly": true,
  "setups": ["VCP", "3BO Pro"],
  "risingSector": true,
  "minRS": 85,
  "maxGap": 3,
  "excludeResults7d": true,
  "fitsRisk": true,
  "qty": 10
}
```

The example quantity is for scenario testing. Omit it to use each saved plan's quantity. A risk filter excludes rows with unknown quantity or risk. The results filter requires a same-day export with a feed checked within 36 hours. It excludes known upcoming results only. Scans reject stale exports.

## Private broker monitor

1. Configure [Market Lab](../local-companion/market-lab/LOCAL-COMPANION-README.md) locally with a permitted broker data subscription. Leave it running on `127.0.0.1:8810`. No broker credentials go into T1 Pages, MCP configuration or GitHub.
2. Export the current snapshot as above. From the repository root, run the following command in a terminal.

```sh
node local-companion/swing-monitor.cjs "/absolute/private/path/t1-private.json"
```

The monitor subscribes to the local broker stream, checks the export every 15 seconds and prints observed events. It requires a running computer and a logged-in broker session. Only symbols actually covered by the broker stream are available. A stale export, closed market or unavailable feed pauses monitoring. Replacing the file updates the plans. Stop with Ctrl+C. Duplicate suppression is per alert type, plan, source and trading day for the lifetime of the process.

- Add `--bridge` to expose a quote-only endpoint at `http://127.0.0.1:8844/quotes`. This permits local clients and the `https://breakoutcharts18-source.github.io` origin to read monitored symbols, prices and timestamps. It exposes no plan files or broker keys. On the published T1 site choose **Monitor → Connect local feed**. Your browser may require local network permission. If unavailable, monitoring stays paused until you disconnect or restore the feed. The private Cloud preview is a different origin and cannot access this bridge.
- Optional Telegram delivery requires both `--telegram` and local environment variables `T1_BOT_TOKEN` and `T1_CHAT_ID`. Configure these privately on the machine running the monitor. This sends symbol, alert type, price and time to the configured Telegram chat. Without that explicit flag, alerts stay local. Browser and terminal alerts have separate histories.

## Verification

```sh
node --test scripts/test_swing_board.cjs
node scripts/test_upgrade.cjs
python3 scripts/test_apply_upgrade_assets.py
```

Run `python3 scripts/e2e_smoke.py _site` against a full Pages build with Playwright Chromium installed. The broker tests use simulated SSE frames and a loopback HTTP server. They do not require credentials or send messages.
