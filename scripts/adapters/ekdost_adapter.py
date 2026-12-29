"""Swappable adapter for SandeepMandhan/ekdost-nse-data mirror CSVs."""
from __future__ import annotations

import csv
import io
from typing import Any

from adapters import (
    adapter_result,
    clean_text,
    make_filing,
    parse_ist_datetime,
    valid_symbol,
)
from catalyst_classifier import classify_event, detect_status_hint

ADAPTER_NAME = "ekdost_nse_mirror"
SOURCE_NAME = "EkDost NSE mirror (GitHub)"
LICENCE_STATUS = "unverified"


def parse_announcements_csv(
    csv_text: str,
    *,
    floor_date: str,
    today: str,
    ingested_at_utc: str,
    source_updated: str = "",
) -> dict[str, Any]:
    """Parse ann.csv into normalized filing records. Never fabricates IST time."""
    filings: list[dict[str, Any]] = []
    reader = csv.DictReader(io.StringIO(csv_text))
    for row in reader:
        sym = valid_symbol(row.get("symbol"))
        if not sym:
            continue
        date_ist, time_ist, diss_ist = parse_ist_datetime(row.get("date"))
        if not date_ist or date_ist < floor_date or date_ist > today:
            continue
        subj = clean_text(row.get("subject"), 140)
        txt = clean_text(row.get("text"), 300)
        if not subj and not txt:
            continue
        url = str(row.get("link") or "")
        ev_type, ev_group = classify_event(subj, txt, url=url)
        status_hint = detect_status_hint(subj, txt)
        filings.append(
            make_filing(
                adapter=ADAPTER_NAME,
                symbol=sym,
                exchange="NSE",
                source_id=url or f"ann:{sym}:{date_ist}:{__import__('hashlib').sha1(f'{subj}|{txt}'.encode('utf-8')).hexdigest()[:16]}",
                category=ev_type,
                event_group=ev_group,
                headline=subj or txt,
                summary=txt or subj,
                url=url,
                date_ist=date_ist,
                time_ist=time_ist,
                disseminated_at_ist=diss_ist,
                received_at_ist=None,
                ingested_at_utc=ingested_at_utc,
                status_hint=status_hint,
                meta={"raw_subject": subj},
            )
        )
    return adapter_result(
        adapter=ADAPTER_NAME,
        source_name=SOURCE_NAME,
        status="ok" if filings else "empty",
        licence_status=LICENCE_STATUS,
        filings=filings,
        source_updated=source_updated,
        notes="Public GitHub mirror; upstream CSV provides date only unless time is embedded.",
    )


def parse_events_csv(
    csv_text: str,
    *,
    floor_date: str,
    ingested_at_utc: str,
    source_updated: str = "",
) -> dict[str, Any]:
    """Parse events.csv (board meetings & ex-dates, including future confirmed dates)."""
    filings: list[dict[str, Any]] = []
    reader = csv.DictReader(io.StringIO(csv_text))
    for row in reader:
        sym = valid_symbol(row.get("symbol"))
        kind = str(row.get("kind") or "").strip().lower()
        txt = clean_text(row.get("text"), 240)
        if not sym or kind not in {"board", "ex"} or not txt:
            continue
        date_ist, time_ist, diss_ist = parse_ist_datetime(row.get("date"))
        if not date_ist or date_ist < floor_date:
            continue
        subj = "Board meeting" if kind == "board" else "Ex-date"
        ev_type, ev_group = classify_event(subj, txt, kind=kind)
        status_hint = detect_status_hint(subj, txt, kind=kind)
        filings.append(
            make_filing(
                adapter="ekdost_nse_events",
                symbol=sym,
                exchange="NSE",
                source_id=f"ev:{kind}:{sym}:{date_ist}:{txt[:50]}",
                category=ev_type,
                event_group=ev_group,
                headline=f"{subj}: {txt}" if len(txt) < 120 else txt,
                summary=txt,
                url="",
                date_ist=date_ist,
                time_ist=time_ist,
                disseminated_at_ist=diss_ist,
                received_at_ist=None,
                ingested_at_utc=ingested_at_utc,
                status_hint=status_hint,
                meta={"event_kind": kind},
            )
        )
    return adapter_result(
        adapter="ekdost_nse_events",
        source_name="EkDost NSE events (board/ex-date)",
        status="ok" if filings else "empty",
        licence_status=LICENCE_STATUS,
        filings=filings,
        source_updated=source_updated,
        notes="Includes upcoming exchange-published board meeting and ex-dates; no PDF URL in source.",
    )
