#!/usr/bin/env python3
"""Import only ISIN-verified NSE symbol changes from a pinned MIT source.

Delisting reasons, terminal salvage values, and unverified recovery outcomes in
the upstream security-master file are deliberately not imported.
"""
from __future__ import annotations
import argparse, csv, hashlib, json, re, sys
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")
SYMBOL_RE = re.compile(r"^[A-Z0-9&_.-]{1,40}$")
ALLOWED_SERIES = {"EQ", "BE", "BZ", "SM", "ST", "SZ"}
SOURCE_REPO = "prathmeshgupta/nse-security-master"
SOURCE_LICENSE = "MIT"

def sha256(path: Path) -> str:
    h=hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""): h.update(chunk)
    return h.hexdigest()

def read_csv(path: Path) -> list[dict[str,str]]:
    with path.open("r",encoding="utf-8-sig",newline="") as f:
        reader=csv.DictReader(f)
        if not reader.fieldnames: raise ValueError(f"CSV has no header: {path}")
        return [{str(k or "").strip():str(v or "").strip() for k,v in row.items()} for row in reader]

def iso_date(value: str, field: str) -> str:
    try: parsed=date.fromisoformat(str(value).strip())
    except ValueError as exc: raise ValueError(f"Invalid {field}: {value!r}") from exc
    return parsed.isoformat()

def build_payload(symbol_history: list[dict[str,str]], security_master: list[dict[str,str]], *, commit: str, as_of_date: str, symbol_history_sha256: str, security_master_sha256: str) -> dict[str,Any]:
    as_of=iso_date(as_of_date,"source as-of date")
    if not re.fullmatch(r"[0-9a-f]{40}",commit): raise ValueError("Pinned source commit must be a full 40-character SHA")
    masters: dict[str,dict[str,str]]={}
    excluded_master_rows=0
    for row in security_master:
        isin=row.get("isin","").upper()
        if not ISIN_RE.fullmatch(isin): continue
        if isin in masters: raise ValueError(f"Duplicate ISIN in security master: {isin}")
        if row.get("source") != "NSE_EQUITY_L":
            excluded_master_rows+=1
            continue
        symbol=row.get("current_symbol","").upper()
        series=row.get("series","").upper()
        try: listing=iso_date(row.get("listing_date",""),"listing_date")
        except ValueError:
            excluded_master_rows+=1
            continue
        if not SYMBOL_RE.fullmatch(symbol): raise ValueError(f"Invalid current symbol for {isin}")
        if series not in ALLOWED_SERIES: continue
        masters[isin]={"isin":isin,"currentSymbol":symbol,"series":series,"listingDate":listing,"companyName":row.get("company_name","")}

    groups: dict[str,list[dict[str,str]]]=defaultdict(list)
    missing_isin=invalid_isin=invalid_event=0
    for row in symbol_history:
        raw_isin=row.get("isin","").upper()
        if not raw_isin: missing_isin+=1; continue
        if not ISIN_RE.fullmatch(raw_isin): invalid_isin+=1; continue
        old=row.get("old_symbol","").upper()
        new=row.get("new_symbol","").upper()
        if not SYMBOL_RE.fullmatch(old) or not SYMBOL_RE.fullmatch(new):
            invalid_event+=1
            groups[raw_isin].append({"_invalid":"invalid old/new symbol"})
            continue
        try: effective=iso_date(row.get("effective_date",""),"effective_date")
        except ValueError:
            invalid_event+=1
            groups[raw_isin].append({"_invalid":"invalid effective date"})
            continue
        if row.get("source") != "NSE_SYMBOL_CHANGE":
            invalid_event+=1
            groups[raw_isin].append({"_invalid":"unexpected source label"})
            continue
        groups[raw_isin].append({"isin":raw_isin,"oldSymbol":old,"newSymbol":new,"effectiveDate":effective,"companyName":row.get("company_name",""),"source":"NSE_SYMBOL_CHANGE"})

    accepted=[]; excluded=[]; no_op_rows=0
    for isin, raw_events in sorted(groups.items()):
        master=masters.get(isin)
        if not master:
            excluded.append({"isin":isin,"reason":"ISIN has no verified NSE_EQUITY_L listing-date record","eventCount":len(raw_events)})
            continue
        if any("_invalid" in x for x in raw_events):
            excluded.append({"isin":isin,"reason":"one or more malformed source events","eventCount":len(raw_events)})
            continue
        events=sorted(raw_events,key=lambda x:(x["effectiveDate"],x["oldSymbol"],x["newSymbol"]))
        if any(x["effectiveDate"]<master["listingDate"] for x in events):
            excluded.append({"isin":isin,"reason":"symbol-change event predates NSE listing date","eventCount":len(events)})
            continue
        dates=[x["effectiveDate"] for x in events]
        if len(dates)!=len(set(dates)):
            excluded.append({"isin":isin,"reason":"multiple symbol-change events for ISIN on same date","eventCount":len(events)})
            continue
        if any(x["oldSymbol"]==x["newSymbol"] for x in events):
            no_op_rows+=sum(x["oldSymbol"]==x["newSymbol"] for x in events)
            events=[x for x in events if x["oldSymbol"]!=x["newSymbol"]]
        if not events:
            continue
        broken=next((i for i in range(1,len(events)) if events[i-1]["newSymbol"]!=events[i]["oldSymbol"]),None)
        if broken is not None:
            excluded.append({"isin":isin,"reason":"symbol chain discontinuity","eventCount":len(events)})
            continue
        if events[-1]["newSymbol"]!=master["currentSymbol"]:
            excluded.append({"isin":isin,"reason":"last event does not match pinned current NSE symbol","eventCount":len(events)})
            continue
        if events[-1]["effectiveDate"]>as_of:
            excluded.append({"isin":isin,"reason":"event is later than source as-of date","eventCount":len(events)})
            continue
        accepted.append({**master,"firstKnownChangeDate":events[0]["effectiveDate"],"lastKnownChangeDate":events[-1]["effectiveDate"],"events":events})

    accepted.sort(key=lambda x:x["isin"])
    all_events=[e for security in accepted for e in security["events"]]
    all_events.sort(key=lambda x:(x["effectiveDate"],x["isin"]))
    if not accepted: raise ValueError("No validated ISIN-linked symbol history remained")
    return {
        "schema":"t1-nse-isin-symbol-history-v1",
        "market":"NSE",
        "identityKey":"ISIN",
        "asOfDate":as_of,
        "coverage":{
            "securities":len(accepted),
            "events":len(all_events),
            "firstKnownChangeDate":min(e["effectiveDate"] for e in all_events),
            "lastKnownChangeDate":max(e["effectiveDate"] for e in all_events),
            "excludedMissingIsinRows":missing_isin,
            "excludedInvalidIsinRows":invalid_isin,
            "excludedInvalidEventRows":invalid_event,
            "excludedMasterRows":excluded_master_rows,
            "excludedIsinChains":len(excluded),
            "ignoredNoOpRows":no_op_rows,
        },
        "source":{
            "repository":SOURCE_REPO,
            "commit":commit,
            "license":SOURCE_LICENSE,
            "symbolHistorySha256":symbol_history_sha256,
            "securityMasterSha256":security_master_sha256,
            "eventSource":"NSE_SYMBOL_CHANGE",
            "listingDateSource":"NSE_EQUITY_L",
            "excludedFields":["delisting_date","delisting_reason","terminal_salvage_rate"],
        },
        "securities":accepted,
        "excludedChains":excluded,
    }

def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--symbol-history",type=Path,required=True)
    p.add_argument("--security-master",type=Path,required=True)
    p.add_argument("--commit",required=True)
    p.add_argument("--as-of-date",required=True)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    payload=build_payload(read_csv(a.symbol_history),read_csv(a.security_master),commit=a.commit,as_of_date=a.as_of_date,symbol_history_sha256=sha256(a.symbol_history),security_master_sha256=sha256(a.security_master))
    a.output.parent.mkdir(parents=True,exist_ok=True)
    tmp=a.output.with_suffix(a.output.suffix+".tmp")
    tmp.write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    tmp.replace(a.output)
    print("Imported validated NSE ISIN symbol history:",json.dumps(payload["coverage"],sort_keys=True))
    return 0

if __name__=="__main__":
    try: raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}",file=sys.stderr)
        raise
