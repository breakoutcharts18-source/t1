#!/usr/bin/env python3
"""Import listing dates from a pinned MIT-licensed GitHub security-master dataset."""
from __future__ import annotations
import argparse
import csv
import datetime as dt
import hashlib
import json
import re
from pathlib import Path

PROVIDER = "prathmeshgupta/nse-security-master"
LICENSE = "MIT"
SYMBOL_RE = re.compile(r"^[A-Z0-9&_.-]{1,40}$")
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")


IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def build(raw: bytes, *, commit: str, as_of: dt.date | None = None) -> dict:
    if not re.fullmatch(r"[0-9a-f]{40}", str(commit or "")):
        raise ValueError("Pinned source commit is required")
    cutoff = as_of or dt.datetime.now(IST).date()
    text = raw.decode("utf-8-sig", errors="strict")
    reader = csv.DictReader(text.splitlines())
    required = {"current_symbol", "company_name", "series", "listing_date", "isin"}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise ValueError("Published security master schema mismatch")
    records = {}
    for row in reader:
        symbol = str(row.get("current_symbol") or "").strip().upper()
        series = str(row.get("series") or "").strip().upper()
        isin = str(row.get("isin") or "").strip().upper()
        if not SYMBOL_RE.fullmatch(symbol) or series not in {"EQ", "BE"} or not ISIN_RE.fullmatch(isin):
            continue
        try:
            listed = dt.date.fromisoformat(str(row.get("listing_date") or "").strip())
        except ValueError:
            continue
        if listed > cutoff:
            continue
        item = {
            "listingDate": listed.isoformat(), "series": series, "isin": isin,
            "companyName": str(row.get("company_name") or "").strip(),
        }
        previous = records.get(symbol)
        if previous is None or (series == "EQ" and previous["series"] != "EQ") or (
            series == previous["series"] and item["listingDate"] > previous["listingDate"]
        ):
            records[symbol] = item
    if len(records) < 1000:
        raise ValueError(f"Published security master unexpectedly small: {len(records)}")
    return {
        "schema": "t1-nse-listing-dates-v1", "market": "IN", "asOfDate": cutoff.isoformat(),
        "source": {
            "provider": PROVIDER, "repository": PROVIDER, "commit": commit,
            "url": f"https://github.com/{PROVIDER}/blob/{commit}/output/security_master.csv",
            "file": "output/security_master.csv", "sha256": hashlib.sha256(raw).hexdigest(),
            "recordType": "NSE security listing date",
            "dateMeaning": "Date of listing on NSE; not necessarily original IPO date or first listing on another exchange.",
            "license": LICENSE, "termsStatus": "verified",
        },
        "count": len(records), "records": records,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--as-of-date", default=dt.datetime.now(IST).date().isoformat())
    args = parser.parse_args()
    payload = build(args.input.read_bytes(), commit=args.commit, as_of=dt.date.fromisoformat(args.as_of_date))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.output.with_suffix(args.output.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(args.output)
    print("Imported published GitHub listing dates:", payload["count"], "source", args.commit)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
