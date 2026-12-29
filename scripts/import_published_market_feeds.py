#!/usr/bin/env python3
"""Import already-published GitHub FII/DII and NSE deal CSVs; make no network requests."""
from __future__ import annotations
import csv
import datetime as dt
import json
import math
import re
import sys
from pathlib import Path

SOURCE_REPO = "SandeepMandhan/ekdost-nse-data"
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def number(value: object) -> float:
    result = float(str(value or "").replace(",", "").strip())
    if not math.isfinite(result):
        raise ValueError("Non-finite market-feed value")
    return round(result, 2)


def iso_date(value: object) -> str:
    raw = str(value or "").strip()[:10]
    return dt.date.fromisoformat(raw).isoformat()


def read_fii(path: Path, source_commit: str) -> list[dict]:
    grouped: dict[str, dict[str, dict]] = {}
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames or not {"date", "who", "buy", "sell", "net"}.issubset(reader.fieldnames):
            raise ValueError("Unexpected published FII/DII CSV schema")
        for row in reader:
            try:
                day = iso_date(row.get("date"))
            except (TypeError, ValueError):
                continue
            who = str(row.get("who") or "").strip().upper().replace(" ", "")
            key = "fii" if who in {"FII/FPI", "FII", "FPI"} else "dii" if who == "DII" else ""
            if not key:
                continue
            item = {"buy": number(row.get("buy")), "sell": number(row.get("sell")), "net": number(row.get("net"))}
            bucket = grouped.setdefault(day, {})
            if key in bucket and bucket[key] != item:
                raise ValueError(f"Conflicting {key.upper()} records for {day}")
            bucket[key] = item
    rows = []
    for day, pair in sorted(grouped.items()):
        fii, dii = pair.get("fii"), pair.get("dii")
        if not fii or not dii:
            continue
        rows.append({
            "date": day,
            "fii_buy_cr": fii["buy"], "fii_sell_cr": fii["sell"], "fii_net_cr": fii["net"],
            "dii_buy_cr": dii["buy"], "dii_sell_cr": dii["sell"], "dii_net_cr": dii["net"],
            "source": "EkDost published GitHub mirror",
        })
    if not rows:
        raise ValueError("No paired FII/DII sessions in published CSV")
    return rows[-500:]


def merge_fii(previous: dict | None, rows: list[dict], checked: str, source_commit: str) -> dict:
    merged = {}
    new_dates = {row["date"] for row in rows}
    for row in (previous or {}).get("rows", []):
        if not isinstance(row, dict):
            continue
        try:
            day = iso_date(row.get("date"))
        except (TypeError, ValueError):
            continue
        if day in new_dates:
            continue
        merged[day] = row
    for row in rows:
        merged[row["date"]] = row
    result_rows = sorted(merged.values(), key=lambda x: x["date"], reverse=True)[:500]
    legacy_rows = [
        r for r in result_rows
        if r.get("source") != "EkDost published GitHub mirror"
    ]
    legacy_count = len(legacy_rows)
    legacy_latest = max((r["date"] for r in legacy_rows), default=None)
    source_latest = max(row["date"] for row in rows)
    today = dt.datetime.now(IST).date()
    age = (today - dt.date.fromisoformat(source_latest)).days
    status = "available" if 0 <= age <= 7 else "stale"
    if legacy_count > 0:
        status = "partial"
    return {
        "schema": "t1-fii-dii-daily-v1", "checked_at_utc": checked,
        "latest_date": result_rows[0]["date"], "source_latest_date": source_latest,
        "status": status, "count": len(result_rows), "rows": result_rows,
        "source": "EkDost published GitHub mirror",
        "source_provenance": {
            "repository": SOURCE_REPO, "commit": source_commit,
            "license_status": "not_assessed",
            "legacy_history_rows": legacy_count,
            "legacy_history_latest_date": legacy_latest,
            "note": "New provider-published GitHub sessions replace overlapping dates. Non-overlapping older rows are retained from T1's prior published archive for continuity; no new direct exchange/API collection is performed. Legacy rows have not been revalidated against the current provider.",
        },
    }

def read_deals(path: Path, coverage_path: Path, source_commit: str) -> dict:
    rows = []
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        required = {"date", "kind", "symbol", "client", "side", "qty", "price"}
        if not reader.fieldnames or not required.issubset(reader.fieldnames):
            raise ValueError("Unexpected published deals CSV schema")
        for raw in reader:
            try:
                day = iso_date(raw.get("date"))
            except (TypeError, ValueError):
                continue
            kind = str(raw.get("kind") or "").strip().upper()
            symbol = str(raw.get("symbol") or "").strip().upper()
            client = str(raw.get("client") or "").strip()
            side = str(raw.get("side") or "").strip().upper()
            qty = number(raw.get("qty"))
            price = number(raw.get("price"))
            if kind not in {"BULK", "BLOCK"} or not re.fullmatch(r"[A-Z0-9][A-Z0-9&_.-]{0,39}", symbol):
                continue
            if not client or side not in {"BUY", "SELL"} or qty <= 0 or price <= 0:
                continue
            rows.append({
                "date": day, "symbol": symbol, "name": symbol, "investor": client,
                "classification": "Unclassified disclosed client",
                "side": side.lower(), "quantity": int(qty), "price": price,
                "valueCr": round(qty * price / 10000000, 6),
                "exchange": "NSE", "dealType": kind,
            })
    if not rows:
        raise ValueError("Published deal CSV contains no valid rows")
    unique = {}
    for row in rows:
        key = tuple(row[k] for k in ("date", "symbol", "investor", "side", "dealType", "quantity", "price"))
        unique[key] = row
    rows = sorted(unique.values(), key=lambda x: (x["date"], x["symbol"], x["investor"]))
    try:
        coverage = json.loads(coverage_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        coverage = {}
    bulk = sum(x["dealType"] == "BULK" for x in rows)
    block = len(rows) - bulk
    return {
        "schema": 3, "checked_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "window_start": min(x["date"] for x in rows), "window_end": max(x["date"] for x in rows),
        "count": len(rows), "bulk_count": bulk, "block_count": block,
        "sources": {
            "NSE": {
                "status": "published_github_mirror", "url": f"https://github.com/{SOURCE_REPO}/tree/{source_commit}/deals",
                "coverage": coverage, "rows": len(rows), "source_commit": source_commit,
                "source_terms_status": "not_assessed",
                "note": "Provider-published NSE bulk/block deal archive; attribution retained. No direct NSE/BSE endpoint is called.",
            },
            "BSE": {"status": "not_in_source", "url": None, "coverage": None, "rows": 0,
                    "source_terms_status": "not_assessed", "errors": ["No BSE deal feed in selected GitHub source."]},
        },
        "source_provenance": {"repository": SOURCE_REPO, "commit": source_commit, "license_status": "not_assessed"},
        "classification": "Disclosed clients are not automatically FII or DII.",
        "rows": rows,
    }


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        raise SystemExit("Usage: import_published_market_feeds.py <public-market-dir> <output-dir> <source-commit>")
    market, out, commit = Path(argv[1]), Path(argv[2]), argv[3]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Pinned source commit is required")
    out.mkdir(parents=True, exist_ok=True)
    checked = dt.datetime.now(dt.timezone.utc).isoformat()
    target = out / "fii-dii-activity.json"
    previous = None
    try:
        previous = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    fii_rows = read_fii(market / "fiidii" / "fiidii.csv", commit)
    fii = merge_fii(previous, fii_rows, checked, commit)
    deals = read_deals(market / "deals" / "deals.csv", market / "deals" / "coverage.json", commit)
    for name, payload in (("fii-dii-activity.json", fii), ("live-deals.json", deals)):
        tmp = out / (name + ".tmp")
        tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        tmp.replace(out / name)
    print("Published GitHub FII/DII:", fii["latest_date"], fii["count"], "sessions; source", commit)
    print("Published GitHub deals:", deals["count"], "rows;", deals["window_start"], "to", deals["window_end"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
