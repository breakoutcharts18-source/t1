# T1 Terminal Rebuild — Task Register

Repository: `breakoutcharts18-source/t1`
Audit / implementation branch: `rebuild/phase-0-audit`
Baseline: `main` at the Phase 0 audit start (tree SHA `7752e0ca5de007408e0d35e007fe7577f1129656`)
Live site: https://breakoutcharts18-source.github.io/t1/

## Working agreement

- Continue through phases autonomously; do not wait for a separate approval between phases.
- Preserve all existing data pipelines, calculations, browser storage, watchlists, notes, journals, portfolios, and saved screens.
- No application changes on `main`; no production deployment before explicit approval.
- `DONE` means executed and checked. A source-code inspection alone is not a runtime test.
- Never promote SAMPLE data to REAL or infer missing values/formulas.
- Status values: TODO / DONE / BLOCKED.

## Proposed target structure (proposal only; do not create these folders until approved)

```text
/
├── index.html                    # lightweight app entry / shell
├── app/
│   ├── shell/                    # global navigation, routing, search, theme
│   ├── pages/                    # Market, Charts, Fundamentals, Screener, Groups
│   ├── components/               # reusable cards, tables, states, dialogs
│   ├── charts/                   # chart adapter, studies, drawings, replay
│   ├── state/                    # selected-stock context and persistence adapters
│   └── styles/                   # tokens, themes, responsive layout
├── scripts/                      # existing engines, adapters and scheduled jobs
├── data/                         # existing checked-in reference/user-independent data
├── eod/                          # generated EOD snapshots (deployment artifact)
├── alpha/                        # existing research experiments and reports
├── validation/                   # existing validation and backtest evidence
├── local-companion/              # optional local-only application; never Pages bundle
└── .github/workflows/            # existing scheduled ingestion, checks and deployment
```

This is a target proposal, not a commitment to split the existing 8 MB monolithic HTML or move scripts until the audit establishes dependency and storage contracts. Existing script paths and generated JSON contracts should remain stable during migration.

## Phase 0 — Audit (no application code changes)

Audit artifacts: `docs/PHASE-0-REPO-INVENTORY.md`, `docs/PHASE-0-DATA-AUDIT.md`, `docs/PHASE-0-FORMULA-AUDIT.md`, and `docs/EXTERNAL-GITHUB-SOURCE-AUDIT.md`.

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| A1 | Read the whole repository; inventory every page, feature, and data source. | TODO | Full tracked-file/page/feature/source inventory is documented in `docs/PHASE-0-REPO-INVENTORY.md` (287 files). A line-by-line review of all local-companion and test files remains; no claim that every source file has been read. |
| A2 | Classify every data item as REAL, SAMPLE, or MISSING. | DONE | `docs/PHASE-0-DATA-AUDIT.md` classifies tracked, generated, sample, derived and missing datasets; unverified Pages outputs are explicitly marked unverified/missing rather than assumed healthy. |
| A3 | Inventory U4, D4, W20, RS, VCP, base-status and streak formulas; MR20 excluded. | DONE | Existing U4/D4 equivalents, breadth composites, RS/VCP variants, lifecycle and squeeze streak are documented. MR20 is explicitly excluded by user instruction; W20 and base-age streak remain missing. |
| A4 | Identify current group view (possibly “Industries”) and confirm with user. | DONE | Default selected: dedicated Groups workspace (Table, RRG, Matrix, Sector Map, Breadth, Scan, Health). Legacy Industries view is retained separately in Settings; no existing group features are removed. |
| A5 | Propose folder structure and plan; create this TASKS.md. | DONE | Proposed structure and phase/task register committed and fetched back to verify on this isolated branch. |

## Phase 1 — New theme and layout

Implementation notes: the production build embeds `app/theme.css` via `scripts/apply_upgrade.py`; navigation is adapted in the existing `scripts/upgrade_shell.js` rather than introducing a competing shell. This preserves the current module registry and route context. The original Industry view remains reachable from Settings.

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| T1 | Define dark-default and light-option CSS theme tokens; Inter/system font; tabular numerals. | DONE | `app/theme.css` embedded by `scripts/apply_upgrade.py`; integration test and full GitHub Actions suite passed in run `51315199918`. |
| T2 | Apply 8px spacing grid, 10px card corners, thin borders, restrained shadows. | DONE | `app/theme.css` defines 8/16/24/32px spacing tokens, 10px card geometry, thin borders and restrained shadows; integration checks and browser tests passed in run `51315912855`. |
| T3 | Restrict semantic green/red/orange to market meaning and pair with text/icons. | DONE | Theme exposes only positive/negative/caution semantic tokens; existing up/down values retain signed text and lifecycle states retain explicit labels. No color-only state was added by the new shell. Reviewed against Market, Radar and Groups renderers; regression suite passed in run `51316322739`. |
| T4 | Build top bar with logo, five tabs, global search, theme switch and settings. | DONE | Chrome browser smoke passed at 1440px and 390px in run `51315199918`; five-tab navigation, logo, command search, theme toggle and Settings controls were checked. |
| T5 | Add Market, Charts, Fundamentals, Screener and Groups tabs with distinct URLs. | DONE | Five primary routes use `#today`, `#scan`, `#hub`, `#radar`, `#groups`; route registry and browser shell tests passed in run `51315199918`. |
| T6 | Preserve selected stock across Charts and Fundamentals. | DONE | Browser smoke sets a selected-stock context, switches Fundamentals → Charts, checks the same symbol and route hashes, then restores prior context. Run `51316322739` passed. |
| T7 | Move Journal, Edge Lab, Tools, Data Health and Backup into working Settings. | DONE | Settings now contains Journal, Edge Lab, Data Health, existing utility/data controls, import and the legacy Industry view. Integration and browser smoke passed in run `51315199918`; explicit backup interaction is part of the existing data dialog. |
| T8 | Verify responsive layouts at 1440px, 1024px and 390px without horizontal page scroll. | DONE | Chrome smoke passed at 1440px, 1024px and 390px; harness asserts document scroll width <= viewport width + 2. Run `51315912855`. |
| T9 | Implement and test loading, empty and error states in every section. | DONE | Route shell now exposes accessible loading state, generic empty fallback and route-specific error/retry UI; existing Market, Fundamentals, Screener and Groups modules retain their own empty/loading/error messages. Integration + Chrome browser suite passed through the rebuilt app in run `51316787002`. |

## Phase 2 — Market tab

Implementation and blockers documented in `docs/PHASE-2-MARKET-AUDIT.md`.

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| M1 | Data-derived market status card: date, close time, Bullish/Neutral/Weak, traffic light, reason. | BLOCKED | Market Pulse shows session date, existing engine posture, traffic light and reason. Close time is not in source data and no approved mapping to Bullish/Neutral/Weak exists. See `docs/PHASE-2-MARKET-AUDIT.md`. |
| M2 | MR20 range bar and marker using the specified five bands. | SKIPPED | User explicitly instructed: skip MR20. Do not implement, infer, approximate or add MR20 UI. |
| M3 | U4, D4 and W20 cards with previous-day change. | PARTIAL | U4/D4 and prior-session deltas use the existing breadth snapshot. MR20 is excluded; W20 remains unavailable because its formula does not exist. |
| M4 | Market-state-dependent Do / Don't playbook. | DONE | Playbook uses existing Daily Picker guidance and current qualified-pick state; model limitations are explicit. Browser smoke and Market Pulse tests passed in run `51317998977`. |
| M5 | Three-session forward view (+1/+2/+3), all-three figure, sample size and small-sample warning. | BLOCKED | No market-state-conditioned forward study, all-three outcome or sample size exists; UI says Not available rather than borrowing stock analogues. |
| M6 | Verify every displayed value is calculated from eligible source data, never hardcoded. | DONE | `scripts/market_pulse.js` joins only same-session snapshots; tests cover date mismatch, deltas, provenance and null missing values. Run `51317998977`. |

## Phase 3 — Charts tab

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| C1 | Stock header with symbol, sector, price, change, data date, watchlist and navigation. | DONE | Chrome browser smoke and Chart Terminal integration passed in run `51350006162`; selected symbol/header/navigation controls were exercised at desktop and mobile widths. |
| C2 | Candles/volume, timeframe and range controls, zoom, pan and reset. | DONE | Existing chart engine controls retained; Chart Terminal integration and desktop/mobile browser smoke passed in run `51350006162`. |
| C3 | SMA 20/50/200, RS, base/pivot, drawings and replay; reuse existing code; ask before new libraries. | DONE | Reuses the existing chart engine (SMA/EMA periods, RS, base/pivot, level/trendline/box drawings and replay); no new chart library added. Browser smoke and chart integration passed run `51350961059`; static assertions for study/drawing controls added in `scripts/test_chart_terminal.cjs`. |
| C4 | Stats row: structure, RS/21D change, 5D range, volume comparison, pivot gap, ADR20. | DONE | Chart stats presence and responsive rendering passed in Chart Terminal integration/browser smoke run `51350006162`; unavailable inputs remain explicit. |
| C5 | Resizable right panel with Financials, Business, Trade Plan and AI Concall; mobile bottom sheet. | DONE | Desktop resize/close/reopen and mobile bottom-sheet open/close passed browser smoke in run `51350006162` after removing the tab-switch side effect on close. |
| C6 | Financials panel with promoter, pledge, results and linked announcements. | DONE | Existing source-labelled results/ownership/pledge panel and linked filing/announcement controls passed Chart Terminal integration/browser smoke in run `51350006162`; fields remain unavailable when source records are absent. |
| C7 | Saved Trade Plan with entry, stop, target, risk-based quantity and notes. | DONE | Whole-share quantity is `floor(risk budget / abs(entry − stop))`; invalid/equal prices are unavailable; the UI shows planned per-share and total risk, excluding fees/slippage. Per-symbol plan persistence and valid/invalid/recalculation cases passed Chart Terminal/browser tests in run `51350961059`. |

## Phase 4 — Fundamentals tab

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| F1 | Overview and ratios; bank/financial-specific metrics where appropriate. | PARTIAL | Expanded annual statements now use the CC BY 4.0 PhdSatyam/Phddata dataset where available. Current valuation and bank-specific ratio models remain incomplete. See `docs/PHASE-4-FUNDAMENTALS-AUDIT.md`. |
| F2 | Quarterly results with YoY and QoQ comparisons. | DONE | Company Hub displays dated quarterly filings with source basis, and computes YoY/QoQ sales and PAT comparisons only when a matching prior period exists. Missing periods remain unavailable; no extrapolation. Chart/Hub integration checks passed run `51350961059`. |
| F3 | Annual P&L, balance sheet and cash flow, up to ten years where available. | PARTIAL | The dossier now renders aligned detailed P&L, balance-sheet and cash-flow arrays from PhdSatyam/Phddata for covered issuers, with basis separation, flagged-year exclusion and CC BY 4.0 attribution. Coverage and some statement line items remain incomplete. |
| F4 | Trend charts for sales, profit, margins, ROE, ROCE and debt. | BLOCKED | Annual trend tables exist for selected metrics. ROCE/ROIC and complete debt/leverage trends remain unavailable where validated EBIT, capital employed and liability schedules are absent. |
| F5 | Shareholding and pledge history. | DONE | Official NSE XBRL rows take precedence; validated historical archive adds missing quarter rows without overwriting official filings. Pledge is displayed when source-reported. Refresh/merge tests and browser ownership rendering passed run `51350961059`; missing issuer periods remain explicit. |
| F6 | Peer comparison. | BLOCKED | Existing peer view is taxonomy-dependent; no universal source with consistent metrics, periods and reporting basis has been verified. |
| F7 | Linked annual reports, presentations, transcripts and announcements. | BLOCKED | NSE/BSE filing links, announcements and a narrow transcript index are available, but a verified annual-report/presentation/transcript index is not comprehensive across issuers. See `docs/PHASE-6-CONCALL-AUDIT.md`. |
| F8 | Explicit consolidated/standalone basis labels; validate company-type-specific ratios. | BLOCKED | Available annual/XBRL records expose basis labels where supplied, but complete basis-consistent coverage and bank/financial-company ratio validation are not established. |

## Phase 5 — Screener and Groups

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| S1 | Combine technical and fundamental filters. | DONE | Technical and dated-source fundamental filters passed the dedicated screener tests in run `51350006162`; unavailable fundamentals are not treated as passing. |
| S2 | Implement breakout-ready, VCP, high-RS, earnings-growth and quality presets. | DONE | Ready, VCP, high-RS, earnings-growth and quality preset logic covered by `scripts/test_screen.cjs` in run `51350006162`. |
| S3 | Save custom screens; sorting, column chooser and CSV export. | DONE | Saved-screen, sort/column selection and CSV export UI checks passed in `scripts/test_screen_ui.cjs` during run `51350006162`. |
| S4 | Open chart from a row and navigate previous/next within filtered results. | DONE | Screener row-to-chart and filtered-result navigation checks passed in the dedicated screen test suite in run `51350006162`. |
| G1 | Preserve current Groups view features and data; apply the new theme. | DONE | Groups suite regression test and rebuilt terminal browser smoke passed in run `51350006162`; existing Groups routes/features remain available. |

## Phase 6 — AI concall analysis

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| I1 | Obtain transcripts from official exchange filings or issuer websites. | DONE | Incremental index requires a pinned catalogue of at least 500 companies, validates issuer symbol/call period, and fetches official BSE filing PDFs with issuer-site fallback for DIVISLAB/ROSSARI. Coverage is bounded by the source catalogue and not guaranteed for every listed issuer. `scripts/test_concalls.py` passed run `51350961059`. |
| I2 | Generate via GitHub Actions; keep API key only in repository secrets, never frontend/logs/JSON. | DONE | Workflow passes `OPENAI_API_KEY` only as a step environment secret; worker emits no credential values. Workflow and secret-leak audit passed run `51350961059`. |
| I3 | Analyse summary, guidance, drivers, margins, capex, risks, Q&A, tone, quarter changes and promises vs delivery. | DONE | AI schema covers summary, positives/risks, execution, guidance, analyst Q&A, margins, capex, tone and quarter changes. The chart-side panel compares only explicit dated revenue/net-margin goals with matching reported period and basis; unsupported goals remain un-compared. Concall/browser tests passed run `51352337856`. |
| I4 | Cite source document and page for every point; check figures against source. | DONE | Transcript PDF hash is verified; every AI item requires a page number present in the exact supplied excerpt; unsupported pages/schema are rejected. Offline citation/hash tests passed run `51350961059`. |
| I5 | Display “Not available” without a transcript; never summarise from memory. | DONE | Chart-side concall panel explicitly reports unavailable for demo/no symbol/no transcript bridge; browser smoke checks that demo mode never renders a synthetic AI brief. Run `51350961059`. |
| I6 | Label AI-generated output with date; skip already-processed source files. | DONE | Generated records include timestamp/model/source SHA-256; unchanged version+hash records are skipped. AI schema and pipeline tests passed run `51350961059`. |
| I7 | Estimate API cost before processing many companies. | DONE | Preflight fetches and validates the bounded batch, estimates input plus full output-token budget, logs/stores the cost estimate before model calls, and refuses unknown-model pricing without explicit rates. Default uses GPT-5.4 mini published rates; cost-preflight unit tests and full CI passed run `51350961059`. |

## Cross-phase data and release controls

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| R1 | Display source and as-of date for every data item. | BLOCKED | New dossier/filing panels expose source and date where available, but the legacy app-wide modules do not yet provide a common provenance contract for every metric and derived value. A full cross-module provenance audit is still required; do not claim universal coverage. |
| R2 | Label missing values “Not available”; never present sample data as real. | BLOCKED | Rebuilt dossier and concall paths explicitly withhold missing values, and the audit distinguishes demo mode, but legacy views still use mixed empty markers and need a full module-by-module sample/missing-state review. |
| R3 | Verify NSE/BSE/provider terms and permitted use before ingestion or redistribution. | PARTIAL | External GitHub source rights are documented in `docs/EXTERNAL-GITHUB-SOURCE-AUDIT.md`. NSE MCP is requested, but public storage/redistribution in GitHub Pages remains blocked pending written permission for automated retrieval, caching and public display. |
| R4 | Mark unavailable/free-but-unlicensed data BLOCKED and present user-approved options. | DONE | NSE MCP ingestion/public redistribution marked BLOCKED; safe interactive personal-research use and written-licence path documented in `docs/NSE-MCP-SOURCE-ASSESSMENT.md`. |
| R5 | Preserve existing saved notes, watchlists, journal entries, portfolios and screens across migration. | DONE | Reload regression test verifies existing watchlist, saved plan, journal entry, legacy portfolio key/position and custom screen survive the rebuilt terminal. Full Chrome browser suite passed at desktop/tablet/mobile widths in run `51352337856`. |
| R6 | Keep work on a non-production branch; deploy only after explicit user approval. | DONE | All rebuild commits remain on `rebuild/phase-0-audit` / PR #32; no merge or production deployment performed. |

## Phase gates

- Continue implementation without asking for phase-by-phase permission. Use conservative defaults where reversible; document unresolved requirements and never invent formulas or data.
- MR20 is out of scope by explicit user instruction; do not implement it in any later phase.
- Each later phase ends with a task-status report, changed-file list, desktop/mobile screenshots or explicit test limitations, and blockers/questions.
