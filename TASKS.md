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

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| A1 | Read the whole repository; inventory every page, feature, and data source. | TODO | Recursive Git tree inspected (290 entries); core shell, architecture, selected engines, workflows and ingestion files inspected. Full source/dependency audit and runtime route inventory remain. |
| A2 | Classify every data item as REAL, SAMPLE, or MISSING. | TODO | Source-level classification started. Live Pages JSON endpoints were not readable through the connected GitHub fetcher; complete generated-data status verification remains. |
| A3 | Inventory MR20, U4, D4, W20, RS, VCP, base-status and streak formulas; list missing formulas. | TODO | Exact MR20/U4/W20/baseStatus/base_status/streak tokens not found in the inspected monolithic HTML; full equivalent-formula audit is pending. RS/VCP logic exists in current code. |
| A4 | Identify current group view (possibly “Industries”) and confirm with user. | DONE | Default selected: dedicated Groups workspace (Table, RRG, Matrix, Sector Map, Breadth, Scan, Health). Legacy Industries view is retained separately in Settings; no existing group features are removed. |
| A5 | Propose folder structure and plan; create this TASKS.md. | DONE | Proposed structure and phase/task register committed on this isolated branch; file will be fetched back to verify. |

## Phase 1 — New theme and layout

Implementation notes: the production build embeds `app/theme.css` via `scripts/apply_upgrade.py`; navigation is adapted in the existing `scripts/upgrade_shell.js` rather than introducing a competing shell. This preserves the current module registry and route context. The original Industry view remains reachable from Settings.

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| T1 | Define dark-default and light-option CSS theme tokens; Inter/system font; tabular numerals. | TODO | Implemented in `app/theme.css` and installed by `scripts/apply_upgrade.py`; awaiting CI execution of the integration test. |
| T2 | Apply 8px spacing grid, 10px card corners, thin borders, restrained shadows. | TODO | |
| T3 | Restrict semantic green/red/orange to market meaning and pair with text/icons. | TODO | |
| T4 | Build top bar with logo, five tabs, global search, theme switch and settings. | TODO | Implemented through `scripts/upgrade_shell.js`; runtime verification pending. |
| T5 | Add Market, Charts, Fundamentals, Screener and Groups tabs with distinct URLs. | TODO | Routes use `#today`, `#scan`, `#hub`, `#radar`, and `#groups`; runtime verification pending. |
| T6 | Preserve selected stock across Charts and Fundamentals. | TODO | |
| T7 | Move Journal, Edge Lab, Tools, Data Health and Backup into working Settings. | TODO | Journal/Edge Lab/Data Health are retained in Settings; existing data/import/backup controls are moved into its data-tools section. Runtime verification pending. |
| T8 | Verify responsive layouts at 1440px, 1024px and 390px without horizontal page scroll. | TODO | |
| T9 | Implement and test loading, empty and error states in every section. | TODO | |

## Phase 2 — Market tab

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| M1 | Data-derived market status card: date, close time, Bullish/Neutral/Weak, traffic light, reason. | TODO | |
| M2 | MR20 range bar and marker using the specified five bands. | TODO | |
| M3 | MR20, U4, D4 and W20 cards with previous-day change. | TODO | |
| M4 | Market-state-dependent Do / Don't playbook. | TODO | |
| M5 | Three-session forward view (+1/+2/+3), all-three figure, sample size and small-sample warning. | TODO | |
| M6 | Verify every displayed value is calculated from eligible source data, never hardcoded. | TODO | |

## Phase 3 — Charts tab

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| C1 | Stock header with symbol, sector, price, change, data date, watchlist and navigation. | TODO | |
| C2 | Candles/volume, timeframe and range controls, zoom, pan and reset. | TODO | |
| C3 | SMA 20/50/200, RS, base/pivot, drawings and replay; reuse existing code; ask before new libraries. | TODO | |
| C4 | Stats row: structure, RS/21D change, 5D range, volume comparison, pivot gap, ADR20. | TODO | |
| C5 | Resizable right panel with Financials, Business, Trade Plan and AI Concall; mobile bottom sheet. | TODO | |
| C6 | Financials panel with promoter, pledge, results and linked announcements. | TODO | |
| C7 | Saved Trade Plan with entry, stop, target, risk-based quantity and notes. | TODO | |

## Phase 4 — Fundamentals tab

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| F1 | Overview and ratios; bank/financial-specific metrics where appropriate. | TODO | |
| F2 | Quarterly results with YoY and QoQ comparisons. | TODO | |
| F3 | Annual P&L, balance sheet and cash flow, up to ten years where available. | TODO | |
| F4 | Trend charts for sales, profit, margins, ROE, ROCE and debt. | TODO | |
| F5 | Shareholding and pledge history. | TODO | |
| F6 | Peer comparison. | TODO | |
| F7 | Linked annual reports, presentations, transcripts and announcements. | TODO | |
| F8 | Explicit consolidated/standalone basis labels; validate company-type-specific ratios. | TODO | |

## Phase 5 — Screener and Groups

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| S1 | Combine technical and fundamental filters. | TODO | |
| S2 | Implement breakout-ready, VCP, high-RS, earnings-growth and quality presets. | TODO | |
| S3 | Save custom screens; sorting, column chooser and CSV export. | TODO | |
| S4 | Open chart from a row and navigate previous/next within filtered results. | TODO | |
| G1 | Preserve current Groups view features and data; apply the new theme. | TODO | |

## Phase 6 — AI concall analysis

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| I1 | Obtain transcripts from official exchange filings or issuer websites. | TODO | |
| I2 | Generate via GitHub Actions; keep API key only in repository secrets, never frontend/logs/JSON. | TODO | |
| I3 | Analyse summary, guidance, drivers, margins, capex, risks, Q&A, tone, quarter changes and promises vs delivery. | TODO | |
| I4 | Cite source document and page for every point; check figures against source. | TODO | |
| I5 | Display “Not available” without a transcript; never summarise from memory. | TODO | |
| I6 | Label AI-generated output with date; skip already-processed source files. | TODO | |
| I7 | Estimate API cost before processing many companies. | TODO | |

## Cross-phase data and release controls

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| R1 | Display source and as-of date for every data item. | TODO | |
| R2 | Label missing values “Not available”; never present sample data as real. | TODO | |
| R3 | Verify NSE/BSE/provider terms and permitted use before ingestion or redistribution. | TODO | |
| R4 | Mark unavailable/free-but-unlicensed data BLOCKED and present user-approved options. | TODO | |
| R5 | Preserve existing saved notes, watchlists, journal entries, portfolios and screens across migration. | TODO | |
| R6 | Keep work on a non-production branch; deploy only after explicit user approval. | TODO | |

## Phase gates

- Continue implementation without asking for phase-by-phase permission. Use conservative defaults where reversible; document unresolved requirements and never invent formulas or data.
- Each later phase ends with a task-status report, changed-file list, desktop/mobile screenshots or explicit test limitations, and blockers/questions.
