# Third-Party Notices & Attributions

Breakout Charts T1 incorporates algorithms, taxonomy datasets, UI modules, and an optional local companion derived from the following open-source projects:

## 1. Market Lab (`heysanjeevv/market-lab`)
- **URL:** https://github.com/heysanjeevv/market-lab
- **License:** MIT License (Copyright © 2026 Market Lab contributors)
- **Incorporated components:**
  - `scripts/market_lab_data.js` — 124 basic industry plain-language explainers, 11 macro factors, 11 sector margin norms, 20 Sector Map definitions & 6 groups, Smart Money chip override sets, and 12 Indian broker setup guides (metadata only; zero credentials stored).
  - `scripts/swing_lab_engine.js` & `scripts/swing_lab_view.js` — JavaScript port of the 23 swing strategies, 7 exit rules, Indian delivery cost model, VCP forming-pattern radar, portfolio simulator, 5-dimension stock profile breakdown, and IS/OOS leaderboard.
  - `scripts/smart_tape_view.js` — EOD Smart Money Tape & historical replay workspace adapted from `web/smart.html`, `sm/feed.py`, and `sm/replay.py`.
  - `scripts/research_note.js` — Plain-language company research note, 0–100 score ring, economy drivers, valuation gauge, and SWOT engine adapted from `lab/research.py`.
  - `scripts/brokers_view.js` — Read-only 12-broker setup guide workspace adapted from `lab/brokers.py`.
  - `local-companion/market-lab/` — Optional full Python local server companion (excluded from GitHub Pages deployments).

```text
MIT License

Copyright (c) 2026 Market Lab contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of
the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## 2. Stock Screener (`xang1234/stock-screener`)
- **URL:** https://github.com/xang1234/stock-screener (live static site: https://xang1234.github.io/stock-screener/#/groups)
- **License:** Apache License, Version 2.0 (Copyright 2026 xang1234)
- **Incorporated components:**
  - `data/india-taxonomy.json` — Derived from `data/india-deep.csv` (2,949 canonical NSE/BSE Indian equity mappings across 27 sectors and 175 subgroup/themes).
  - `scripts/groups_engine.js` & `scripts/groups_suite.js` — JavaScript port of the `balanced-horizon-percentile-v2` RS rating model, group rankings & movers (`1W/1M/3M/6M`), Temporal Double Z-Score RRG (Catmull-Rom splines, directional arrowheads, drag-to-zoom, hover dimming, label collision avoidance, `Groups`/`Sectors` scopes), Stock Matrix (`Grid` & circle-packed `Clusters` layouts, 7-bin return & RS color ramps, metadata drawer), inverted log-scale Rank History chart, Breadth `±4%` Group Attribution, and Group Detail Modal (`Overview` + `Charts` grid).

Licensed under the Apache License, Version 2.0 (the "License"); you may not use these files except in compliance with the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0.

## 3. Carbon typefaces

The app serves Latin WOFF2 subsets from Google Fonts locally. Both typefaces are distributed under the SIL Open Font License 1.1.

- [DM Sans](https://github.com/google/fonts/tree/main/ofl/dmsans) — [copyright and license](fonts/dmsans-OFL.txt)
- [IBM Plex Mono](https://github.com/google/fonts/tree/main/ofl/ibmplexmono) — [copyright and license](fonts/ibmplexmono-OFL.txt)
