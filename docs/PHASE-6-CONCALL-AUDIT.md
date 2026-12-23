# Phase 6 — AI concall coverage and safety audit

Branch: `rebuild/phase-0-audit`

## Existing pipeline

- `scripts/concalls.py` incrementally indexes transcript PDFs from the BSE corporate-filings archive and a small allow-listed set of issuer investor-relations pages (currently DIVISLAB and ROSSARI).
- `scripts/call_reader.py` extracts text-layer PDF pages with page boundaries and applies conservative attribution/target parsing.
- `scripts/ai_research.py` sends only the transcript excerpt to the configured OpenAI API model. It validates source SHA-256, requires cited PDF page numbers present in the supplied excerpt, bounds the output schema, and stores short findings rather than source PDFs.
- The Pages workflow passes `OPENAI_API_KEY` only as a step environment secret. The key is not embedded in the frontend, JSON data, or generated artifacts.
- Existing AI records with matching version and source SHA-256 are skipped. New records carry model, generation timestamp and source hash. Missing transcripts remain explicitly unavailable in the chart-side panel.
- The report schema covers positives, risks, execution, guidance, analyst Q&A, watchlist, margins, capex, management tone and quarter-to-quarter changes. It does not generate buy/sell recommendations.

## Cost preflight

Before any model request, the worker downloads and validates the bounded batch of pending transcript PDFs, extracts the same excerpts that will be sent, estimates input tokens (4 characters/token plus an instruction allowance), and budgets the full configured output-token cap. It prints an upper estimate before calling the API and stores the estimate in `ai_status`.

Default model: `gpt-5.4-mini`. Standard token prices used for the estimate are $0.75 / 1M input tokens and $4.50 / 1M output tokens. The rates can be overridden with `T1_AI_INPUT_USD_PER_MILLION` and `T1_AI_OUTPUT_USD_PER_MILLION`. Unknown custom models require explicit rates; if they are absent, no API calls are made. This is an estimate, not an invoice; actual token counts and provider billing may differ.

Official model and pricing references:
- https://developers.openai.com/api/docs/models/gpt-5.4-mini
- https://developers.openai.com/api/docs/pricing

## Remaining blockers

1. Transcript discovery is not yet broad enough to cover every listed issuer; the currently allow-listed issuer-site discovery is narrow. The pipeline must not claim universal concall coverage.
2. Promise-vs-delivery comparisons depend on attributable prior-call targets and comparable filed outcomes. Only explicit, date/basis-specific targets can be compared; the system must leave unverified items blank.
3. A transcript PDF with no text layer, invalid hash, missing page reference or unsupported issuer source is not summarised. It remains unavailable/failed with a retry state.

## Verification

Offline tests cover schema validation, source-page validation, transcript excerpt page labels and cost-estimate bounds. CI also compiles and tests the concall indexer and AI worker. The browser test verifies explicit unavailability rather than a fabricated AI brief in demo/no-transcript states.
