# Phase 6 — AI concall coverage and safety audit

Branch: `rebuild/phase-0-audit`

## Existing pipeline

- `scripts/concalls.py` incrementally indexes a pinned public transcript catalogue that must contain at least 500 companies, then validates each matched PDF against the issuer symbol and call period before fetching the official BSE corporate-filings PDF. It also discovers additional PDFs from a small allow-listed set of issuer investor-relations pages (currently DIVISLAB and ROSSARI). The third-party catalogue is discovery metadata; the PDF evidence is sourced from BSE or the issuer site.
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
2. Promise-vs-delivery comparisons are limited to explicit, date/basis-specific revenue or net-margin targets with a matching reported filing period and basis. The chart-side panel compares only those exact matches; unsupported targets remain un-compared.
3. A transcript PDF with no text layer, invalid hash, missing page reference or unsupported issuer source is not summarised. It remains unavailable/failed with a retry state.

## Verification

Offline tests cover schema validation, source-page validation, transcript excerpt page labels and cost-estimate bounds. CI also compiles and tests the concall indexer and AI worker. The browser test verifies explicit unavailability rather than a fabricated AI brief in demo/no-transcript states.

## Additional GitHub provider review (2026-12-23)

- `JS12540/concall-parser` is MIT-licensed parser code for Indian earnings-call PDFs, but it requires a Groq API key/model for NLP and its output schema does not enforce the physical-PDF-page citation contract used by T1. It is not substituted for the current page-grounded pipeline.
- `samyakjain0606/awesome-stock-skills` contains useful fetch/growth-trigger workflow ideas but has no repository LICENSE file in the inspected default branch. Do not copy its code until the owner supplies a licence. Its referenced source sites still need their own terms review.
- `0vatsa/corporate_disclosures` describes a 75 GB archive of transcripts and presentations in Google Drive, but no data licence is present in the repository. Do not ingest or redistribute those PDFs without permission.
- `prasoonvj-del/concalls` currently supplies discovery metadata used by T1; no repository LICENSE file was found. T1 fetches and validates the actual transcript from BSE/issuer URLs and does not copy that provider's AI summaries. Keep this dependency under source-rights review.
- `tapariapurv/indian-stock-data-hub` is MIT-licensed application code, not a freely licensed bulk transcript corpus. It can inform implementation, but each underlying filing/source retains its own terms.

Decision: retain T1's BSE/issuer-PDF evidence, page attribution, SHA-256 verification and AI output validation. Do not import bulk transcript datasets or third-party AI summaries merely because a GitHub repository is public. Add providers only when both code/data rights and issuer/period provenance are explicit.
