#!/usr/bin/env python3
"""Import a pinned, monthly point-in-time Nifty 500 membership dataset.

This is an index-membership source, not a complete all-NSE-equity universe.
Rows retain their PIT availability date so a backtest cannot see a rebalance
before the source says it was available.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import hashlib
import json
import math
import re
from collections import OrderedDict
from datetime import date
from pathlib import Path

SCHEMA = "t1-pit-index-universe-v1"
PROVIDER = "prathmeshgupta/nifty-pit-universe"
SOURCE_URL = "https://github.com/prathmeshgupta/nifty-pit-universe"
REQUIRED = {
    "as_of_date", "pit_available_date", "year_month", "index_name",
    "isin", "company_name", "industry", "rank", "benchmark_weight_pct",
}
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")


def parse_iso(value: str, field: str) -> date:
    try:
        parsed = date.fromisoformat(str(value).strip())
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid {field}: {value!r}") from exc
    if parsed.isoformat() != str(value).strip():
        raise ValueError(f"Non-canonical {field}: {value!r}")
    return parsed


def import_csv(path: Path, *, commit: str, expected_months: int | None = None) -> dict:
    raw = path.read_bytes()
    if not raw or len(raw) > 100_000_000:
        raise ValueError("PIT source CSV is empty or exceeds the 100 MB safety limit")
    digest = hashlib.sha256(raw).hexdigest()
    snapshots: OrderedDict[str, dict] = OrderedDict()
    seen_months: list[str] = []
    seen_by_date: dict[str, tuple[set[str], set[int]]] = {}
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames:
            raise ValueError("PIT source CSV has no header")
        columns = {str(name).strip().lower(): name for name in reader.fieldnames}
        missing = sorted(REQUIRED - set(columns))
        if missing:
            raise ValueError("PIT source CSV missing columns: " + ", ".join(missing))
        for line, row in enumerate(reader, start=2):
            as_of = parse_iso(row.get(columns["as_of_date"]), "as_of_date")
            available = parse_iso(row.get(columns["pit_available_date"]), "pit_available_date")
            month = str(row.get(columns["year_month"]) or "").strip()
            index_name = str(row.get(columns["index_name"]) or "").strip().upper()
            isin = str(row.get(columns["isin"]) or "").strip().upper()
            company = str(row.get(columns["company_name"]) or "").strip()
            industry = str(row.get(columns["industry"]) or "").strip()
            if index_name != "NIFTY_500":
                raise ValueError(f"Unexpected index at CSV line {line}: {index_name!r}")
            if month != as_of.strftime("%Y-%m") or as_of.day != calendar.monthrange(as_of.year, as_of.month)[1]:
                raise ValueError(f"Month/date mismatch at CSV line {line}")
            if available < as_of:
                raise ValueError(f"Look-ahead violation: availability precedes as-of date at line {line}")
            if not ISIN_RE.fullmatch(isin):
                raise ValueError(f"Invalid ISIN at CSV line {line}: {isin!r}")
            if not company:
                raise ValueError(f"Missing company name at CSV line {line}")
            try:
                rank = int(row.get(columns["rank"]) or "")
                weight = float(row.get(columns["benchmark_weight_pct"]) or "")
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Invalid rank/benchmark weight at CSV line {line}") from exc
            if rank < 1 or not math.isfinite(weight) or weight < 0:
                raise ValueError(f"Invalid rank/benchmark weight at CSV line {line}")
            key = as_of.isoformat()
            if key not in snapshots:
                snapshots[key] = {"asOfDate": key, "availableDate": available.isoformat(), "members": []}
                seen_months.append(month)
                seen_by_date[key] = (set(), set())
            snapshot = snapshots[key]
            if snapshot["availableDate"] != available.isoformat():
                raise ValueError(f"Inconsistent availability date within {key}")
            seen_isins, seen_ranks = seen_by_date[key]
            if isin in seen_isins:
                raise ValueError(f"Duplicate ISIN {isin} within {key}")
            if rank in seen_ranks:
                raise ValueError(f"Duplicate rank {rank} within {key}")
            seen_isins.add(isin)
            seen_ranks.add(rank)
            snapshot["members"].append({
                "isin": isin,
                "companyName": company,
                "industry": industry,
                "rank": rank,
                "benchmarkWeightPct": round(weight, 8),
            })
    if not snapshots:
        raise ValueError("PIT source CSV contains no membership rows")
    dates = list(snapshots)
    if dates != sorted(dates):
        raise ValueError("PIT snapshots are not in chronological order")
    for snapshot in snapshots.values():
        snapshot["members"].sort(key=lambda item: item["rank"])
        if len(snapshot["members"]) < 500 or len(snapshot["members"]) > 510:
            raise ValueError(f"Unexpected Nifty 500 constituent count on {snapshot['asOfDate']}: {len(snapshot['members'])}")
    months = [date.fromisoformat(key).strftime("%Y-%m") for key in dates]
    if len(months) != len(set(months)):
        raise ValueError("More than one snapshot exists for a calendar month")
    if expected_months is not None and len(months) != expected_months:
        raise ValueError(f"Expected {expected_months} monthly snapshots, found {len(months)}")
    for previous, current in zip(months, months[1:]):
        py, pm = map(int, previous.split("-"))
        cy, cm = map(int, current.split("-"))
        if (cy * 12 + cm) - (py * 12 + pm) != 1:
            raise ValueError(f"Missing monthly snapshot between {previous} and {current}")
    return {
        "schema": SCHEMA,
        "market": "IN",
        "universeType": "index_constituents",
        "index": "NIFTY_500",
        "firstDate": dates[0],
        "latest": dates[-1],
        "coverage": {
            "months": len(snapshots),
            "rows": sum(len(item["members"]) for item in snapshots.values()),
            "minConstituents": min(len(item["members"]) for item in snapshots.values()),
            "maxConstituents": max(len(item["members"]) for item in snapshots.values()),
        },
        "methodology": {
            "membershipAsOf": "calendar month end",
            "usableFrom": "pit_available_date; never use membership before this date",
            "identityKey": "ISIN",
            "scopeWarning": "Nifty 500 constituents only; not the all-NSE-common-equity universe and not daily membership.",
        },
        "source": {
            "provider": PROVIDER,
            "url": SOURCE_URL,
            "dataset": "output/pit_nifty_500.csv",
            "revision": commit,
            "license": "MIT (as declared by upstream repository)",
            "underlyingEvidenceCaveat": "Upstream describes a blend of official NSE reconstitution events and Motilal Oswal mutual-fund monthly portfolio disclosures; verify underlying evidence and rights before treating as exchange-certified data.",
            "sha256": digest,
        },
        "snapshots": list(snapshots.values()),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--expected-months", type=int)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        raise SystemExit("--commit must be a full 40-character lowercase Git SHA")
    payload = import_csv(args.csv, commit=args.commit, expected_months=args.expected_months)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(args.output)
    print("Imported PIT Nifty 500 history:", json.dumps(payload["coverage"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
