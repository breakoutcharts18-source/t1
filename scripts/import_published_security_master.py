#!/usr/bin/env python3
"""Import a pinned MIT-licensed GitHub NSE security-master snapshot; no exchange API calls."""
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
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")


def build(raw: bytes, *, commit: str, as_of: str) -> dict:
    if not re.fullmatch(r"[0-9a-f]{40}", str(commit or "")):
        raise ValueError("Pinned GitHub source commit is required")
    as_of_date = dt.date.fromisoformat(as_of)
    reader = csv.DictReader(raw.decode("utf-8-sig", errors="strict").splitlines())
    required = {"current_symbol", "company_name", "series", "isin", "is_active", "listing_date"}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise ValueError("Published security master schema mismatch")
    by_symbol = {}
    for row in reader:
        symbol = str(row.get("current_symbol") or "").strip().upper()
        series = str(row.get("series") or "").strip().upper()
        isin = str(row.get("isin") or "").strip().upper()
        if str(row.get("is_active") or "").strip() != "1" or not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol):
            continue
        if series not in {"EQ", "BE"} or not ISIN_RE.fullmatch(isin):
            continue
        try:
            listing_date = dt.date.fromisoformat(str(row.get("listing_date") or "").strip())
        except ValueError:
            continue
        if listing_date > as_of_date:
            continue
        item = {"symbol": symbol, "series": series, "instrumentType": 0, "listingDate": listing_date.isoformat(),
                "name": str(row.get("company_name") or "").strip(), "isin": isin}
        previous = by_symbol.get(symbol)
        if previous is None or (series == "EQ" and previous["series"] != "EQ"):
            by_symbol[symbol] = item
    rows = sorted(by_symbol.values(), key=lambda x: x["symbol"])
    if len(rows) < 1000:
        raise ValueError(f"Published security master unexpectedly small: {len(rows)}")
    return {
        "schema": "t1-nse-security-master-v1", "market": "IN", "asOf": as_of_date.isoformat(),
        "source": {
            "provider": PROVIDER, "repository": PROVIDER, "commit": commit,
            "url": f"https://github.com/{PROVIDER}/blob/{commit}/output/security_master.csv",
            "fileName": "output/security_master.csv", "tradingDate": as_of_date.isoformat(),
            "sha256": hashlib.sha256(raw).hexdigest(), "fileSize": len(raw),
            "securityCount": len(rows), "license": LICENSE, "source_terms_status": "verified",
            "note": "Pinned weekly published security-master snapshot; true source date is retained and may lag the latest EOD session.",
        },
        "count": len(rows), "securities": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--as-of-date", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    payload = build(args.input.read_bytes(), commit=args.commit, as_of=args.as_of_date)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.output.with_suffix(args.output.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(args.output)
    print("Imported published GitHub NSE security master:", payload["count"], "securities as of", payload["asOf"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
