# Stock Screener reference integration

T1 consumes the India company reference from
[`xang1234/stock-screener`](https://github.com/xang1234/stock-screener), under
its repository Apache-2.0 license. The upstream `data/india-deep.csv` is a
company identity and classification reference. It is not treated as an OHLCV
feed or as exchange-reported financial data.

## Data boundaries

| Dataset | T1 authority | Use of Stock Screener |
|---|---|---|
| Company name, ISIN, exchange symbol | NSE/BSE listing master where available | Secondary identity and classification crosswalk |
| Sector, group, sub-industry | T1 taxonomy and validated issuer mapping | Reference enrichment, source and match type retained |
| Daily OHLCV | T1's separately validated EOD pipeline | Not overwritten by the company CSV |
| Quarterly/annual fundamentals | NSE/BSE filings and XBRL | Not replaced |
| Shareholding / FII / DII | Dated exchange filings | Not replaced |
| Concalls / announcements | Exchange documents and transcripts | Not replaced |

The generated `data/company-master.json` records the upstream URL, revision,
SHA-256, fetch time, exchange, ISIN, source symbol, and match type. A duplicate
symbol, unexpected exchange, malformed ISIN, missing schema column, or
unexpectedly small universe fails the build rather than publishing a partial
master.

## EOD data

The upstream application's EOD features are provider-derived published
snapshots. They are not interchangeable with T1's canonical raw OHLCV contract:
they may contain adjusted/provider-normalized returns, rankings, or feature
snapshots rather than a complete, corporate-action-consistent daily bar history.
T1 must keep those snapshots separately labelled and must not silently splice
them into the NSE bhavcopy history. A separately authorized, machine-readable
India EOD export with explicit adjustment policy, date coverage, symbol
coverage, and redistribution permission is required before importing or
republishing upstream prices.

## License and attribution

The upstream software repository is Apache-2.0. Attribution and the upstream
license are retained here. This does not imply that third-party market-data
providers grant redistribution rights to their underlying price data.
