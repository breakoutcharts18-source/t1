"""Swappable adapter for NSE-fundamentals-desk daily announcements JSON.

Preserves IST dissemination/received timestamps (`r.time`, `r.broadcastAt`,
`r.receivedAt`) whenever the upstream JSON provides them, and leaves them
`None` when absent. Never guesses or fills 00:00:00.
"""
from __future__ import annotations

from typing import Any

from adapters import (
    adapter_result,
    clean_text,
    make_filing,
    parse_ist_datetime,
    valid_date,
    valid_symbol,
)
from catalyst_classifier import classify_event, detect_status_hint

ADAPTER_NAME = "nse_fundamentals_desk"
SOURCE_NAME = "NSE Fundamentals Desk (GitHub)"
LICENCE_STATUS = "unverified"


def parse_day_doc(
    doc: Any,
    *,
    expected_date: str,
    today: str,
    ingested_at_utc: str,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    if not isinstance(doc, dict):
        return []
    doc_date = valid_date(doc.get("date"))
    exp = valid_date(expected_date)
    if not doc_date or doc_date != exp or doc_date > today:
        return []
    rows = doc.get("announcements")
    if not isinstance(rows, list):
        return []
    if len(rows) > 10000 and errors is not None:
        errors.append(f"days/{doc_date}: truncated {len(rows)}->10000")

    out: list[dict[str, Any]] = []
    for item in rows[:10000]:
        if not isinstance(item, dict):
            continue
        sym = valid_symbol(item.get("sym") or item.get("symbol"))
        if not sym:
            continue
        subj = clean_text(item.get("subj") or item.get("subject"), 140)
        txt = clean_text(item.get("text") or item.get("desc"), 300)
        if not subj and not txt:
            continue
        url = str(item.get("pdf") or item.get("attchmntFile") or "")

        raw_diss = item.get("time") or item.get("disseminatedAt") or item.get("broadcastAt") or item.get("an_dt")
        raw_recv = item.get("receivedAt") or item.get("exchdisstime") or item.get("received_at")
        date_ist, time_ist, diss_ist = parse_ist_datetime(raw_diss, fallback_date=doc_date)
        _, _, recv_ist = parse_ist_datetime(raw_recv, fallback_date=doc_date) if raw_recv else ("", None, None)

        ev_type, ev_group = classify_event(subj, txt, url=url)
        status_hint = detect_status_hint(subj, txt)
        src_id = str(item.get("seq_id") or item.get("id") or url or f"desk:{sym}:{date_ist}:{__import__('hashlib').sha1(f'{subj}|{txt}'.encode('utf-8')).hexdigest()[:16]}")

        out.append(
            make_filing(
                adapter=ADAPTER_NAME,
                symbol=sym,
                exchange="NSE",
                source_id=src_id,
                category=ev_type,
                event_group=ev_group,
                headline=subj or txt,
                summary=txt or subj,
                url=url,
                date_ist=date_ist or doc_date,
                time_ist=time_ist,
                disseminated_at_ist=diss_ist,
                received_at_ist=recv_ist,
                ingested_at_utc=ingested_at_utc,
                status_hint=status_hint,
                meta={"raw_subject": subj, "upstream_generated": str(doc.get("generated") or "")[:40]},
            )
        )
    return out


def wrap_results(
    filings: list[dict[str, Any]],
    *,
    errors: list[str] | None = None,
    source_updated: str = "",
) -> dict[str, Any]:
    errs = errors or []
    status = "ok" if filings and not errs else ("partial" if filings else ("error" if errs else "empty"))
    return adapter_result(
        adapter=ADAPTER_NAME,
        source_name=SOURCE_NAME,
        status=status,
        licence_status=LICENCE_STATUS,
        filings=filings,
        errors=errs,
        source_updated=source_updated,
        notes="Preserves IST `time` when upstream daily file includes it; mirror redistribution rights unverified.",
    )
