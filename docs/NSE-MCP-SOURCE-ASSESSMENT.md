# NSE MCP and 3–5 minute data assessment

Checked: 2026-12-24 against NSE's official MCP page, Terms of Use, data-sharing policy and real-time data product page.

## What the free MCP provides

- Two read-only remote servers: NSE Bhavcopy (five years of EOD data for 3,500+ equities) and CM Market Live.
- 35+ tools covering quotes, OHLCV history, breadth, movers, comparisons, moving averages, corporate actions and index data.
- Intraday CM Market Live is delayed approximately 1–3 minutes. It is not tick-by-tick or order-book data.
- No account or API key is required for the published MCP connections.

Official page: https://www.nse.in/nse-mcp

## Rights and usage constraints

The NSE MCP page says the data is for information and learning, not for real-time trading, investment advice or commercial products. Its disclaimer says access does not grant rights to commercially exploit the data or use it to train/fine-tune AI systems or third-party applications.

The linked NSE Terms of Use state that website content is NSE property and prohibit copying, storing, disseminating or distributing it without prior written permission; they also prohibit systematic or automated data collection without express written consent. NSE's data-sharing policy says redistribution is limited to what is agreed in the relevant subscriber agreement.

Official references:
- https://www.nse.in/nse-mcp
- https://betanseapi.nseindia.com/static/nse-terms-of-use
- https://betanseapi.nseindia.com/static/market-data/nse-data-policy

## What “5-minute data” means

The free MCP's stated intraday delay is 1–3 minutes. NSE's 1-minute and 5-minute snapshot feeds are separate paid products. The published domestic tariff lists the Capital Market 5-minute snapshot at ₹4.2 lakh per annum per display medium (taxes/other terms may apply); this is not included in the free MCP.

Official product page: https://betanseapi.nseindia.com/static/market-data/real-time-data-subscription

Current domestic tariff page (effective 1 April 2026; updated 22 July 2026): https://betanseapi.nseindia.com/static/market-data/products-tariff

Tariff PDF, domestic clients, page 6: https://nsearchives.nseindia.com/web/mediaattachment/2026-04/Download_Pricing_file_-_Domestic_clients_20260424122229.pdf#page=6

## T1 decision

Do not poll, cache, commit, publish or redistribute MCP responses in the public GitHub Pages site until NSE gives written permission covering automated access, caching/storage, derived calculations and public display. The public site is a third-party application; the free MCP disclaimer does not grant those rights.

A static GitHub Pages site also cannot host an always-on private server-side MCP relay or scheduler. If permission is obtained, the technical design should be:
1. A small server-side MCP client/worker; no credentials or private tokens in browser code.
2. A 3–5-minute refresh only if NSE's permission explicitly allows that cadence.
3. Per-record source timestamp, fetch timestamp, latency, freshness and stale-state labels.
4. Strict rate limiting, schema validation, cache TTL, no trading/execution use, and fallback to the existing verified EOD snapshot.
5. No public persistent cache unless redistribution and storage are expressly permitted.

Until then, keep the existing NSE/BSE official filing and EOD pipelines. Do not present an unlicensed feed as “live”.
