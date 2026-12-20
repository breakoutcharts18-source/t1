# Server EOD migration (staged)
This branch does not grant market-data publication rights. NSE diagnostics stay separate from the market-data feed. Do not enable publication until the provider's permission covers public redistribution of prices and derived indicators, and the source is validated.

## Enable only after authorisation
- GitHub Actions variable EOD_PUBLICATION_APPROVED=true
- GitHub Actions secret EOD_INPUT_URL: HTTPS endpoint supplying a complete, authorised canonical snapshot, not an NSE MCP endpoint.
- Optional variable EOD_MIN_SYMBOLS (default 1000; tune against verified actual universe).
- The endpoint must supply JSON {format:"breakouts-eod-v1",source:"actual provider",adjusted:true/false,data:{"SYMBOL":[["YYYY-MM-DD",open,high,low,close,volume],...]}} with sorted, unique sessions, preferably 2 years of history, and consistent corporate-action treatment.
- Run the existing Pages workflow; its weekday schedule is 19:00 IST (GitHub may delay scheduled runs). A rejected build does not deploy a replacement. The current data provider has not been connected to this canonical contract.
- With approval off, the browser manages a personal price database. The Pages workflow publishes diagnostics without a public price feed.

## Architecture
The Node build runs the original indicator calculations, checks latest-session coverage and history depth, and writes a compact radar JSON plus versioned, individually fetched chart JSON. Browser rankings use precomputed inputs and respect local classification overrides. Local IndexedDB prices, research, watchlists and theme keys are not deleted. A failed radar fetch retains the current or saved radar and old local price history. Previously viewed charts are cached where Cache Storage is available; unviewed charts require connectivity. The latest-session coverage floor is not a verified complete NSE equity universe or exchange calendar. Unadjusted histories remain susceptible to corporate actions. A full NSE ingestion adapter and publication permission are outstanding.

## Personal sync

The Sync button first checks the expected completed session in India. A current TejHQ database needs no downloads. A new browser or a deliberate **Data & tools → Rebuild history** starts with the adjusted historical archive. Leave browser storage intact to reuse an existing database. The automatic check runs while the page is open and visible after the user has enabled this feed. Other imported histories stay separate.

Daily updates request the newest session first, then fill gaps in trading order. Sources include TejHQ, the NSE archive and an EkDost mirror. The browser checks dates, coverage, duplicates, prices, volume and continuity. For a legacy adjusted database, it also checks the saved session against the corresponding cash-market report before appending. A mismatch can exclude a symbol from current scans. Review corporate actions separately. The calendar contains 2026 exceptions and estimates weekdays outside its coverage.

All new sessions and the updated metadata commit together. Failed validation leaves the saved price history in place. If a previous-close link fails, the two cached inputs are invalidated for retry. A full NSE file fingerprint is used when available for Bhavcopy data. A three-close sample checks only those stocks. Missing independent checks are labelled. Network availability and timely publication still depend on external services.

The chart header can also show a selected-symbol Yahoo Finance quote through the personal Cloudflare Worker (`?symbol=SYMBOL.NS`), refreshed every 60 seconds. This request is for the selected symbol only; it does not change chart candles, EOD rankings, or indicators. Quotes may be delayed or unavailable, and the Worker must allow the site origin and return Yahoo chart/quote JSON.

## Tests
Run `python3 scripts/test_eod.py` from the repository root. CI runs isolated Chrome checks at 1440 and 390 CSS pixels including chart controls, planning, journal imports, setup warnings, backtesting and persistence. The desktop fixture runs the real module worker with synthetic responses, checks a failed refresh, retries and reloads IndexedDB. These checks do not establish availability of live providers or performance on a physical mobile device.
