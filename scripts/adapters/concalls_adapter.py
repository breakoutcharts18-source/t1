"""Swappable adapter for concall-index.json (BSE transcript PDF links + summary metadata)."""
from __future__ import annotations

import re
from typing import Any

from adapters import adapter_result, make_filing, parse_ist_datetime, valid_symbol

ADAPTER_NAME = "concall_index_bse"
SOURCE_NAME = "Concall Index (BSE filings + external summaries)"
LICENCE_STATUS = "unverified"


def parse_concall_index(
    doc: Any,
    *,
    floor_date: str,
    today: str,
    ingested_at_utc: str,
) -> dict[str, Any]:
    """Emit BSE transcript filing records and avoid bundling unlicensed summary bodies."""
    if not isinstance(doc, dict) or not isinstance(doc.get("companies"), dict):
        return adapter_result(
            adapter=ADAPTER_NAME,
            source_name=SOURCE_NAME,
            status="unavailable",
            licence_status=LICENCE_STATUS,
            errors=["concall-index.json missing or invalid schema"],
        )
    filings: list[dict[str, Any]] = []
    for raw_sym, calls in doc["companies"].items():
        sym = valid_symbol(raw_sym)
        if not sym or not isinstance(calls, list):
            continue
        for c in calls:
            if not isinstance(c, dict):
                continue
            date_ist, time_ist, diss_ist = parse_ist_datetime(c.get("date"))
            if not date_ist or date_ist < floor_date or date_ist > today:
                continue
            period = str(c.get("period") or "").strip()
            code = str(c.get("code") or "").strip()
            if not re.fullmatch(r"\d{6}", code):
                code = ""
            fn = str(c.get("file") or "").strip()
            pdf = str(c.get("pdf") or "").strip()
            note_url = str(c.get("note_url") or "").strip()
            if note_url:
                import urllib.parse as _up
                _p = _up.urlparse(note_url)
                _unq = _up.unquote(_p.path)
                if (
                    not re.match(r"^https://github\.com/prasoonvj-del/concalls/blob/[0-9a-f]{40}/summaries/", note_url)
                    or ".." in _unq.split("/")
                    or ".." in _p.path
                    or "\\" in _unq
                    or _p.query
                    or _p.fragment
                ):
                    note_url = ""
            company_name = str(c.get("company") or sym).strip()
            headline = f"Earnings call transcript — {period}" if period else "Earnings call transcript"
            summary = f"{company_name} ({period}) transcript filed on BSE." if period else f"{company_name} transcript filed on BSE."
            filings.append(
                make_filing(
                    adapter=ADAPTER_NAME,
                    symbol=sym,
                    bse_code=code or None,
                    exchange="BSE",
                    source_id=f"{code}_{fn[:-4]}" if (code and fn.endswith(".pdf")) else (pdf or headline),
                    category="transcript",
                    event_group="investor_comm",
                    headline=headline,
                    summary=summary,
                    url=pdf,
                    date_ist=date_ist,
                    time_ist=time_ist,
                    disseminated_at_ist=diss_ist,
                    received_at_ist=None,
                    ingested_at_utc=ingested_at_utc,
                    status_hint="confirmed",
                    fiscal_q=period if re.fullmatch(r"Q[1-4] FY\d\d", period) else None,
                    meta={
                        "external_summary_url": note_url or None,
                        "summary_model": str(c.get("note_model") or "")[:80] or None,
                        "summary_unverified_count": len(c.get("note_unverified") or []),
                        "summary_licence_status": "unverified",
                    },
                )
            )
    return adapter_result(
        adapter=ADAPTER_NAME,
        source_name=SOURCE_NAME,
        status="ok" if filings else "empty",
        licence_status=LICENCE_STATUS,
        filings=filings,
        source_updated=str(doc.get("checked") or ""),
        notes="Official BSE filing PDF links; third-party summary URLs remain external and unverified.",
    )
