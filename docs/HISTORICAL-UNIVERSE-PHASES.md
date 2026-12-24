# Historical universe archive — phases and operating contract

## Phase 1 — PIT index membership
Published separately as `pit-nifty500-history.json`: monthly Nifty 500 membership with source revision, ISIN identity, as-of date and availability date. It is an index-membership dataset, not the all-NSE universe.

## Phase 2 — Dated ISIN identity and symbol aliases
`nse_isin_universe_history.cjs` consumes the validated daily NSE CM MII security master. ISIN is the durable key; symbol, series and company name are dated attributes. The daily delta archive records additions, removals and changed aliases. Same-day rebuilds replace that date; stale source dates cannot roll the archive back. Unobserved dates and pre-archive history return unresolved rather than guessing.

## Phase 3 — Daily NSE common-equity universe
The same archive records the dated membership of the NSE MII common-equity set, excluding fund/ETF ISINs and rights entitlements. This is a daily security-master universe, not proof that a security traded or had a valid price on every session. It is distinct from the EOD radar's traded-security proxy and from BSE-exclusive rows if those are present in the upstream master.

## Phase 4 — Consumer integration and guardrails
Historical joins must use ISIN plus the requested as-of date. A current ticker lookup is never a valid substitute for a historical alias. Missing identity, membership, price, corporate-action or adjustment evidence remains unresolved and is excluded from performance calculations requiring it. The existing scanner, breadth, RRG and performance outputs are not silently re-labelled as survivorship-safe until each consumer explicitly opts into this archive and passes its own historical regression suite.

## Provenance and limitations
The NSE MII file is the official daily source for snapshots from the first successfully archived date onward. It does not reconstruct earlier ticker changes or earlier all-market membership. The PIT Nifty 500 feed is a third-party reconstructed monthly dataset and remains separately labelled. Do not infer delisting dates, IPO dates, corporate-action factors, or missing historical members from today's master. This archive is a growing verified history, not a fabricated backfill.
