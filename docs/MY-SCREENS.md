# My Screens

Open **More → My Screens** or use `#myscreens`. Select a card, expand **Conditions & funnel** and enter any current NSE EQ symbol in **Why / why not**. The table exports the complete sorted result set. Selecting a symbol opens the T1 chart with that result set as its navigation context.

## Coverage

The Pages build packages up to 300 sessions from the same GitHub mirror as Radar. It reads EQ before Radar's minimum-history cutoff, uses raw exchange volume, applies T1's corporate action adjustments and excludes unresolved securities. The browser checks the Radar version and session. Nifty 500 membership comes from the mirror's NSE index list, dated by its last successful check. Futures membership comes from that session's NSE stock futures report. T1's market cap and yearly ROCE snapshot can have gaps.

**Load long history** checks the size before downloading. The optional personal TejHQ archive uses the same Parquet readers as T1's personal build. The worker saves verified years in `bc-longhistory-v1`, retains daily prices for the current and previous six years and older monthly bars, and checks for changed files when syncing. It joins each symbol on a common session with the same raw close. Unmatched symbols retain recent history. T1's own price database and chart series stay separate.

## Interpretation and limits

- Monthly Momentum needs the custom Camarilla H3 definition for S1.4. No generic H3 is substituted.
- Retest keeps the literal 60 in Greatest and requires all 1,250 highs. The multi-timeframe filters use the high of calendar year Y−5. Open calendar periods are included and Monday starts the week.
- Averages use an SMA seed. RSI, ATR and ADX use Wilder smoothing. Missing history never passes a negated filter by itself. IPO Inside Week requires a matching listing date within the last 60 exchange sessions, uninterrupted history and no known rename.
- Chartink equivalence remains unverified. Compare same-session results using the same universe, fundamental filters and prices. Test the H3 offset, yearly offset, partial windows, volume around splits, history depth, unfinished bars, holiday weeks and new listings independently on a second session. Keep private exports outside the repository.

## Checks

Run `node scripts/test_my_screens.cjs` for formula, rule, history and navigation checks. The Pages workflow produces the compressed feed with `python3 scripts/build_my_screens.py public-market _site` after Radar and the security files are built. Run `node scripts/test_my_screens.cjs _site` to verify dates, common closing prices and exclusions. The Pages browser test opens the route and checks a symbol's rule trace.

To roll back, revert the feature commit and rebuild. No T1 database migration is involved.
