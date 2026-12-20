# T1 daily Smart Money Structure

Select a symbol, open the chart and scroll below the technical snapshot and any visible quarterly earnings. The panel updates on symbol changes. Recalculate reads the current daily series again without fetching or changing it.

The module uses the most recent 260 daily bars and requires 35. Synthetic prices are labelled. Real prices use T1's freshness warning, with a separate history check for flagged joins. Today's bar is excluded before 16:00 IST. This cutoff does not certify exchange publication. The panel cannot establish that every exchange session is present or that all corporate actions have been adjusted.

## Interpretation

- A swing needs two bars on each side. The pivot date and the later confirmation date are shown separately.
- Bias compares the last two highs and last two lows. A close crossing the most recent confirmed level is a break of structure (BOS), or a change of character (CHoCH) if it opposes that bias.
- A block is the first opposing bar after the broken pivot and before the last bar. Only breaks on the latest bar generate blocks.
- A fair-value gap compares the outer bars of a three-bar sequence. The latest four gaps formed in the last 45 bars that have never been fully filled are shown.
- Consecutive same-side pivots within 0.15% of the first pivot, with a ₹0.01 minimum tolerance, form approximate equal levels. A sweep requires a wick beyond both prices and a close back through their midpoint. Only levels confirmed before the latest bar qualify.

These are price patterns. The labels do not establish institutional orders or predictive accuracy. The module uses no broker connection, external feed, account data or storage writes.

## Verification

Run `node --check scripts/smart_money.js` and `node scripts/test_smart_money.cjs` from the project root.

The integration targets T1 commit f6581dfb03cfde7d7a43115fdb170bb18f385592. Its homepage gets one external script tag. No workflow changes are required. Removing that tag disables the panel.
