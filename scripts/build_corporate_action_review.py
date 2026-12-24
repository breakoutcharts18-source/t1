#!/usr/bin/env python3
"""Create a reviewable, non-Pages queue for unresolved NSE corporate actions."""
from __future__ import annotations
import argparse, collections, datetime as dt, json
from pathlib import Path


def build(payload: dict) -> dict:
    provenance = payload.get("adjustment_provenance") or {}
    events = provenance.get("unresolved_events") or []
    if not isinstance(events, list):
        raise ValueError("unresolved_events must be an array")
    grouped = collections.Counter()
    rows = []
    for event in events:
        if not isinstance(event, dict):
            continue
        symbol = str(event.get("symbol") or "").strip().upper()
        ex_date = str(event.get("ex_date") or "").strip()
        kind = str(event.get("kind") or "unknown")
        reason = str(event.get("reason") or "unspecified")
        subject = " ".join(str(event.get("subject") or "").split())[:500]
        grouped[(kind, reason)] += 1
        rows.append({"symbol": symbol or None, "exDate": ex_date or None, "kind": kind,
                     "reason": reason, "subject": subject or None,
                     "source": str(event.get("source") or provenance.get("source") or "NSE corporate-actions API"),
                     "evidenceRequired": ["official NSE/BSE issuer disclosure", "verified symbol/ISIN match",
                                          "effective/record date and exact corporate-action terms",
                                          "independent adjustment arithmetic"]})
    rows.sort(key=lambda r: (r["exDate"] or "", r["symbol"] or "", r["kind"], r["reason"], r["subject"] or ""))
    return {"schema":"t1-corporate-action-review-v1",
        "generatedAtUtc":dt.datetime.now(dt.timezone.utc).isoformat(),
        "asOf":provenance.get("as_of"),"source":provenance.get("source","NSE corporate-actions API"),
        "sourceTermsStatus":provenance.get("source_terms_status","not_assessed"),
        "eventsReceived":provenance.get("events_received",0),
        "eventsApplied":provenance.get("events_applied",0),
        "eventsUnresolved":len(rows),
        "summary":[{"kind":k,"reason":r,"count":n} for (k,r),n in sorted(grouped.items())],
        "events":rows,
        "policy":"No adjustment factor is inferred from a subject string alone. Resolve only against the official issuer/exchange disclosure and validated effective terms."}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--input",type=Path,required=True)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    payload=json.loads(a.input.read_text(encoding="utf-8"))
    if not isinstance(payload,dict) or not isinstance(payload.get("adjustment_provenance"),dict):
        raise SystemExit("canonical EOD adjustment provenance is missing")
    result=build(payload)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    tmp=a.output.with_suffix(a.output.suffix+".tmp")
    tmp.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    tmp.replace(a.output)
    print("Corporate-action review queue:",json.dumps({"asOf":result["asOf"],"unresolved":result["eventsUnresolved"],"reasons":result["summary"]},ensure_ascii=False))

if __name__=="__main__":
    main()
