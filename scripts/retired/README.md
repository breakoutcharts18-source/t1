# Retired Tests

Tests in this directory are preserved verbatim for audit traceability rather than deleted or weakened.

| File | Retired On | Reason | Active Replacement |
|---|---|---|---|
| `test_nse_ingest.py` | 2027-01-02 (V3) | Targets legacy MCP-based `scripts/nse_ingest.py`, which was formally retired in `FIX-23` (`9994325`) when `scripts/nse_health.py` v5.0 removed direct `MCP`, `objects`, and `parse_date` exports in favor of offline GitHub EOD archive validation. | `scripts/test_production_reliability.py::test_nse_ingest_raises_clear_retirement_error` and `scripts/test_nse_health.py` (8/8). |
