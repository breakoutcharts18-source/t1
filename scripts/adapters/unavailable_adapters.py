"""Explicit unavailable stubs for datasets without a permitted $0 automated feed.

These stubs satisfy the swappable-adapter contract and guarantee the UI renders
'unavailable' rather than invented or scraped data.
"""
from __future__ import annotations

from typing import Any

from adapters import adapter_result

UNAVAILABLE_SOURCES = [
    ("analyst_consensus", "Analyst Consensus Estimates", "paid_required", "No free licensed consensus feed at $0 budget; beat/miss labels disabled."),
    ("insider_pit", "Insider Trading (SEBI PIT)", "not_configured", "No permitted $0 automated feed configured; supports manual CSV upload."),
    ("takeover_sast", "Takeover Disclosures (SEBI SAST)", "not_configured", "No permitted $0 automated feed configured; supports manual CSV upload."),
    ("credit_rating_agency", "Credit Rating Agency Feeds", "not_configured", "Only exchange-disclosed rating headlines are captured; agency feeds unavailable."),
    ("surveillance_asm_gsm", "ASM / GSM Surveillance Lists", "not_configured", "Direct exchange scraping prohibited; supports manual CSV upload."),
    ("sector_index_official", "Official NSE Sector Index Series", "paid_required", "No free licensed sector-index daily feed; Phase 4 uses labeled computed basket or Nifty 500 fallback."),
]


def build_unavailable_statuses() -> list[dict[str, Any]]:
    return [
        adapter_result(
            adapter=adapter_id,
            source_name=name,
            status="unavailable",
            licence_status=lic_status,
            filings=[],
            notes=reason,
        )
        for adapter_id, name, lic_status, reason in UNAVAILABLE_SOURCES
    ]
