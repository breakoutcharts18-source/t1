#!/usr/bin/env python3
"""Build a provenance-preserving company master from stock-screener's India reference CSV.

The upstream file is an identity/classification reference, not a fundamentals feed
and not an OHLCV price source. This script deliberately keeps those data classes
separate so it cannot overwrite NSE/XBRL filings or T1's EOD price history.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
from datetime import datetime, timezone
from pathlib import Path

SOURCE_REPOSITORY = "xang1234/stock-screener"
SOURCE_PATH = "data/india-deep.csv"
REQUIRED = (
    "Symbol", "Exchange", "Industry (Sector)", "Subgroup (Theme)",
    "Sub-industry", "Source Symbol", "Match Type", "ISIN",
    "Company Name", "Primary Company Name",
)
SYMBOL_RE = re.compile(r"^[A-Z0-9&_.-]{1,40}$")


def build_payload(raw: bytes, *, source_revision: str = "main") -> dict:
    if not re.fullmatch(r"[0-9a-f]{40}", source_revision):
        raise ValueError("A full immutable upstream Git commit SHA is required")
    digest = hashlib.sha256(raw).hexdigest()
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text, newline=''))
    if not reader.fieldnames or not set(REQUIRED).issubset(reader.fieldnames):
        raise ValueError("Upstream India company CSV is missing required columns")

    rows: list[dict] = []
    seen: set[str] = set()
    for line, source in enumerate(reader, start=2):
        symbol = (source.get("Symbol") or "").strip().upper()
        if not symbol or not SYMBOL_RE.fullmatch(symbol):
            raise ValueError(f"Invalid company symbol at CSV line {line}")
        if symbol in seen:
            raise ValueError(f"Duplicate company symbol: {symbol}")
        seen.add(symbol)

        exchange = (source.get("Exchange") or "").strip().upper()
        if exchange not in {"XNSE", "XBOM"}:
            raise ValueError(f"Unexpected India exchange {exchange!r} for {symbol}")
        isin = (source.get("ISIN") or "").strip().upper()
        if isin and not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{10}", isin):
            raise ValueError(f"Invalid ISIN format for {symbol}")

        rows.append({
            "symbol": symbol,
            "exchange": exchange,
            "isin": isin or None,
            "company_name": (source.get("Primary Company Name") or source.get("Company Name") or "").strip(),
            "source_company_name": (source.get("Company Name") or "").strip(),
            "sector": (source.get("Industry (Sector)") or "").strip() or None,
            "group": (source.get("Subgroup (Theme)") or "").strip() or None,
            "sub_industry": (source.get("Sub-industry") or "").strip() or None,
            "source_symbol": (source.get("Source Symbol") or "").strip() or None,
            "match_type": (source.get("Match Type") or "").strip() or None,
        })

    if len(rows) < 2000:
        raise ValueError(f"Upstream universe unexpectedly small: {len(rows)} rows")
    return {
        "schema": "t1-company-master-v1",
        "source": {
            "repository": SOURCE_REPOSITORY,
            "path": SOURCE_PATH,
            "url": f"https://github.com/{SOURCE_REPOSITORY}/blob/{source_revision}/{SOURCE_PATH}",
            "license_url": f"https://github.com/{SOURCE_REPOSITORY}/blob/{source_revision}/LICENSE",
            "license": "Apache-2.0 (upstream repository)",
            "data_rights_status": "not_independently_verified",
            "data_rights_note": "Repository code licence is Apache-2.0; underlying source-data redistribution rights were not independently verified.",
            "revision": source_revision,
            "sha256": digest,
            "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
            "record_type": "company_identity_and_classification",
            "not_a_source_for": ["OHLCV prices", "quarterly fundamentals", "shareholding", "exchange filings"],
        },
        "count": len(rows),
        "exchange_counts": {
            exchange: sum(1 for row in rows if row["exchange"] == exchange)
            for exchange in sorted({row["exchange"] for row in rows})
        },
        "companies": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="Downloaded upstream india-deep.csv")
    parser.add_argument("--output", required=True, help="Output company-master.json")
    parser.add_argument("--source-revision", default="main")
    args = parser.parse_args()
    raw = Path(args.input).read_bytes()
    payload = build_payload(raw, source_revision=args.source_revision)
    target = Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(target.suffix + ".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(target)
    print(f"Company master built: {payload['count']} companies; sha256={payload['source']['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
