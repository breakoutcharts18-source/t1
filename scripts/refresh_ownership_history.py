#!/usr/bin/env python3
"""Enrich official live NSE SHP rows with a validated public point-in-time archive.

Official NSE XBRL rows always win for a matching symbol/quarter. The community
archive is historical enrichment only; its repository and per-symbol filing
index are retained as provenance links. No archive value is labelled live.
"""
from __future__ import annotations
import csv, datetime as dt, io, json, math, sys, urllib.request
from pathlib import Path
from typing import Any

# Reuse the official-ingestion canonicalizer at the final archive-merge boundary.
from refresh_live_data import normalize_ownership_history

BASE = "https://raw.githubusercontent.com/aditya-jha/nse-historical-membership/main/"
CSV_URL = BASE + "shareholding_history/data/parsed/_flat.csv"
REPO_URL = "https://github.com/aditya-jha/nse-historical-membership/tree/main/shareholding_history"
UA = "T1-Institutional-Research/1.0 (+https://github.com/breakoutcharts18-source/t1)"
QE = __import__("re").compile(r"^20\d{2}-(03-31|06-30|09-30|12-31)$")
SYM = __import__("re").compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")

def fetch(url: str, limit: int = 120_000_000) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=45) as r:
        b = r.read(limit + 1)
    if len(b) > limit: raise ValueError("archive payload too large")
    return b

def parse_archive(raw: str) -> dict[str, dict[str, list[Any]]]:
    rd = csv.DictReader(io.StringIO(raw.lstrip("\ufeff")))
    required = {"ticker","period","promoter_pct","fii_pct","dii_pct","public_pct","pledge_pct"}
    if not rd.fieldnames or not required.issubset({x.strip() for x in rd.fieldnames}):
        raise ValueError("unexpected historical shareholding CSV schema")
    out: dict[str, dict[str, list[Any]]] = {}
    for row in rd:
        sym = str(row.get("ticker") or "").strip().upper()
        qe = str(row.get("period") or "").strip()
        if not SYM.fullmatch(sym) or not QE.fullmatch(qe): continue
        vals=[]
        for key in ("promoter_pct","fii_pct","dii_pct","public_pct","pledge_pct"):
            rawv=str(row.get(key) or "").strip()
            if not rawv: vals.append(None); continue
            try: v=float(rawv)
            except ValueError: break
            if not math.isfinite(v) or not 0 <= v <= 100: break
            vals.append(round(v,2))
        else:
            promoter,fii,dii,public,pledge=vals
            if promoter is not None and public is not None and abs(promoter+public-100)>1.0: continue
            # Keep the legacy array positions consumed by T1's ownership screen.
            out.setdefault(sym,{})[qe]=[qe,promoter,fii,dii,public,None,None,pledge]
    if not out: raise ValueError("archive contained no valid ownership rows")
    return out

def merge(primary: dict[str, Any], archive: dict[str, dict[str, list[Any]]], checked: str) -> dict[str, Any]:
    h = primary.get("h") if isinstance(primary.get("h"),dict) else {}
    # Canonicalize before indexing by quarter. Legacy rows can contain the entire
    # CSV record in cell zero; treating that string as a period lets a duplicate
    # survive the archive merge and reach the browser.
    merged = {
        k: normalize_ownership_history(v, checked[:10])
        for k, v in h.items() if isinstance(v, list)
    }
    merged = {k: rows for k, rows in merged.items() if rows}
    sources = {}
    archive_periods=0
    for sym, periods in archive.items():
        by_qe={r[0]:r for r in merged.get(sym,[]) if isinstance(r,list) and r and isinstance(r[0],str)}
        for qe,row in periods.items():
            if qe not in by_qe:
                by_qe[qe]=row
                archive_periods+=1
            # Official rows are intentionally never overwritten by archive data.
        merged[sym]=sorted(by_qe.values(),key=lambda r:r[0],reverse=True)
        sources[sym]={"archive":"NSE Historical Membership (community parsed XBRL archive)",
          "archive_url":REPO_URL,
          "filing_index_url":BASE+"shareholding_history/data/filings_index/"+sym+".json",
          "archive_is_fallback":True}
    result=dict(primary)
    result["h"]=merged
    result["ownership_archive"]={"source":"aditya-jha/nse-historical-membership",
      "source_url":CSV_URL,"checked_at_utc":checked,"archive_symbols":len(archive),
      "archive_periods":sum(len(x) for x in archive.values()),
      "historical_rows_added":archive_periods,"official_rows_precedence":"NSE XBRL wins on matching symbol/quarter",
      "symbol_filing_indexes":sources}
    result["holdings_count"]=len(merged)
    return result

def main(argv: list[str]) -> int:
    path=Path(argv[1] if len(argv)>1 else "_site/data/live-fundamentals.json")
    if not path.exists(): raise SystemExit("live-fundamentals.json missing; run official refresh first")
    primary=json.loads(path.read_text(encoding="utf-8"))
    raw=fetch(CSV_URL).decode("utf-8-sig","replace")
    archive=parse_archive(raw)
    checked=dt.datetime.now(dt.timezone.utc).isoformat()
    result=merge(primary,archive,checked)
    if not result.get("h"): raise SystemExit("merged ownership history is empty")
    tmp=path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(result,separators=(",",":"),ensure_ascii=False),encoding="utf-8")
    tmp.replace(path)
    print("Ownership archive validated: "
      f"{len(archive)} symbols, {result['ownership_archive']['archive_periods']} archive rows, "
      f"{result['ownership_archive']['historical_rows_added']} historical rows added; "
      "official NSE XBRL rows retain precedence.")
    return 0

if __name__=="__main__": raise SystemExit(main(sys.argv))
