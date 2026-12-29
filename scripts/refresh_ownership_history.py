#!/usr/bin/env python3
"""Enrich official live NSE SHP rows with a validated public point-in-time archive.

Official NSE XBRL rows always win for a matching symbol/quarter. The community
archive is historical enrichment only; its repository and per-symbol filing
index are retained as provenance links. No archive value is labelled live.
"""
from __future__ import annotations
import csv, datetime as dt, io, json, math, sys, urllib.parse, urllib.request
from pathlib import Path
from typing import Any

# Reuse the official-ingestion canonicalizer at the final archive-merge boundary.
from refresh_live_data import eligible_ownership_period, normalize_ownership_history

BASE = "https://raw.githubusercontent.com/aditya-jha/nse-historical-membership/main/"
CSV_URL = BASE + "shareholding_history/data/parsed/_flat.csv"
REPO_URL = "https://github.com/aditya-jha/nse-historical-membership/tree/main/shareholding_history"
UA = "T1-Institutional-Research/1.0 (+https://github.com/breakoutcharts18-source/t1)"


def _safe_archive_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        return (p.scheme == "https" and p.hostname == "raw.githubusercontent.com"
                and not p.username and not p.password and not p.port
                and not p.query and not p.fragment
                and p.path == "/aditya-jha/nse-historical-membership/main/shareholding_history/data/parsed/_flat.csv")
    except (TypeError, ValueError):
        return False


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_RAW_OPENER = urllib.request.build_opener(NoRedirect())
QE = __import__("re").compile(r"^20\d{2}-(03-31|06-30|09-30|12-31)$")
SYM = __import__("re").compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")

def fetch(url: str, limit: int = 120_000_000) -> bytes:
    if not _safe_archive_url(url):
        raise ValueError("ownership archive URL is not allow-listed")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with _RAW_OPENER.open(req, timeout=45) as r:
        if not _safe_archive_url(r.geturl()):
            raise ValueError("ownership archive redirected outside its approved source")
        b = r.read(limit + 1)
    if len(b) > limit: raise ValueError("archive payload too large")
    return b

def parse_archive(raw: str) -> dict[str, dict[str, list[Any]]]:
    rd = csv.DictReader(io.StringIO(raw.lstrip("\ufeff")))
    required = {"ticker", "period", "promoter_pct", "fii_pct", "dii_pct"}
    headers = {str(x).strip() for x in (rd.fieldnames or [])}
    if not required.issubset(headers) or "noninst_pct" not in headers and "public_pct" not in headers:
        raise ValueError("unexpected historical shareholding CSV schema")
    out: dict[str, dict[str, list[Any]]] = {}
    for row in rd:
        sym = str(row.get("ticker") or "").strip().upper()
        raw_period = str(row.get("period") or "").strip()
        if not SYM.fullmatch(sym):
            continue
        # Upstream archive uses YYYY-MM (not YYYY-MM-DD). Convert month to
        # the actual calendar quarter end before canonicalizing the history.
        try:
            if __import__("re").fullmatch(r"20\d{2}-(?:03|06|09|12)", raw_period):
                year, month = map(int, raw_period.split("-"))
                qe = dt.date(year, month, {3:31, 6:30, 9:30, 12:31}[month]).isoformat()
            else:
                qe = dt.date.fromisoformat(raw_period).isoformat()
                if (dt.date.fromisoformat(qe).month, dt.date.fromisoformat(qe).day) not in {(3,31),(6,30),(9,30),(12,31)}:
                    continue
        except (ValueError, KeyError):
            continue
        vals=[]
        for key in ("promoter_pct","fii_pct","dii_pct"):
            rawv=str(row.get(key) or "").strip()
            if not rawv: vals.append(None); continue
            try: v=float(rawv)
            except ValueError: break
            if not math.isfinite(v) or not 0 <= v <= 100: break
            vals.append(round(v,2))
        else:
            promoter,fii,dii=vals
            raw_other=str(row.get("noninst_pct") or "").strip()
            if raw_other:
                try: other=float(raw_other)
                except ValueError: continue
            else:
                raw_public=str(row.get("public_pct") or "").strip()
                if not raw_public: other=None
                else:
                    try: public=float(raw_public)
                    except ValueError: continue
                    # public_pct includes institutional holders in this archive.
                    if fii is None or dii is None:
                        other = None
                    else:
                        other = public - fii - dii
            if other is not None and (not math.isfinite(other) or not 0 <= other <= 100): continue
            if sum(v for v in (promoter, fii, dii, other) if v is not None) > 100.5: continue
            raw_pledge=str(row.get("pledge_pct") or "").strip()
            try: pledge=round(float(raw_pledge),2) if raw_pledge else None
            except ValueError: pledge=None
            if pledge is not None and (not math.isfinite(pledge) or not 0<=pledge<=100): pledge=None
            filed_raw=str(row.get("filing_date") or "").strip()
            filed=""
            if filed_raw:
                for fmt in ("%d-%b-%Y","%Y-%m-%d"):
                    try: filed=dt.datetime.strptime(filed_raw,fmt).date().isoformat(); break
                    except ValueError: pass
            if filed_raw and not filed:
                continue
            filename=str(row.get("source_filename") or "").strip()
            filing_url=("https://www.bseindia.com/xml-data/corpfiling/AttachHis/"+filename
                        if __import__("re").fullmatch(r"SHP_[A-Za-z0-9_-]{1,80}\.xml",filename) else "")
            out.setdefault(sym,{})[qe]=[qe,promoter,fii,dii,other,None,None,pledge,filed,None,filing_url]
    if not out: raise ValueError("archive contained no valid ownership rows")
    return out

def merge(primary: dict[str, Any], archive: dict[str, dict[str, list[Any]]], checked: str) -> dict[str, Any]:
    h = primary.get("h") if isinstance(primary.get("h"),dict) else {}
    # Canonicalize before indexing by quarter. Legacy rows can contain the entire
    # CSV record in cell zero; treating that string as a period lets a duplicate
    # survive the archive merge and reach the browser.
    cutoff = dt.datetime.fromisoformat(checked).astimezone(
        dt.timezone(dt.timedelta(hours=5, minutes=30))).date().isoformat()
    merged = {
        k: normalize_ownership_history(v, cutoff)
        for k, v in h.items() if isinstance(v, list)
    }
    merged = {k: rows for k, rows in merged.items() if rows}
    sources = {}
    archive_periods=0
    for sym, periods in archive.items():
        by_qe={r[0]:r for r in merged.get(sym,[]) if isinstance(r,list) and r and isinstance(r[0],str)}
        added_for_sym = False
        for qe,row in periods.items():
            if not isinstance(row, list) or len(row) < 5 or row[0] != qe:
                continue
            if not eligible_ownership_period(qe, row[8] if len(row) > 8 else "", cutoff):
                continue
            if qe not in by_qe:
                by_qe[qe]=row
                archive_periods+=1
                added_for_sym = True
            # Official rows are intentionally never overwritten by archive data.
        if not by_qe:
            continue
        merged[sym]=sorted(by_qe.values(),key=lambda r:r[0],reverse=True)
        if added_for_sym:
            sources[sym]={"archive":"NSE Historical Membership (community parsed XBRL archive)",
              "archive_url":REPO_URL,
              "filing_index_url":BASE+"shareholding_history/data/filings_index/"+sym+".json",
              "archive_is_fallback":True}
    result=dict(primary)
    result["h"]=merged
    result["ownership_archive"]={"source":"aditya-jha/nse-historical-membership",
      "source_url":CSV_URL,"license":"CC0-1.0","code_license":"MIT",
      "checked_at_utc":checked,"archive_symbols":len(archive),
      "archive_periods":sum(len(x) for x in archive.values()),
      "historical_rows_added":archive_periods,"official_rows_precedence":"NSE XBRL wins on matching symbol/quarter",
      "symbol_filing_indexes":sources}
    result["holdings_count"]=len(merged)
    result["holdings_qe"]=max((rows[0][0] for rows in merged.values()), default="")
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
