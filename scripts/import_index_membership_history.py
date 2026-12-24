#!/usr/bin/env python3
"""Import the CC0 NSE point-in-time index membership archive into T1.

The output is a separate index-membership dataset. It is deliberately not
merged into T1's all-common-equity universe or substituted for market breadth.
"""
from __future__ import annotations
import argparse, csv, datetime as dt, hashlib, json, re
from collections import defaultdict
from pathlib import Path

SYMBOL = re.compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")
REQUIRED = {"index_id", "index_name", "symbol", "valid_from", "valid_to", "source", "source_url", "notes"}
SOURCE_REPO = "aditya-jha/nse-historical-membership"
SOURCE_FILE = "index_history/data/index_membership_history.csv"
LICENSE = "CC0-1.0"


def iso(value: str, field: str, *, optional: bool = False) -> str | None:
    value = str(value or "").strip()
    if not value and optional:
        return None
    try:
        parsed = dt.date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"invalid {field}: {value!r}") from exc
    if parsed.isoformat() != value:
        raise ValueError(f"non-canonical {field}: {value!r}")
    return value


def build(csv_path: Path, commit: str, coverage_path: Path | None = None) -> dict:
    raw = csv_path.read_bytes()
    if not raw or len(raw) > 8_000_000:
        raise ValueError("index membership CSV is empty or exceeds 8 MB")
    text = raw.decode("utf-8-sig", errors="strict")
    reader = csv.DictReader(text.splitlines())
    headers = set(reader.fieldnames or [])
    if not REQUIRED.issubset(headers):
        raise ValueError("unexpected index membership CSV schema")
    records = []
    seen = set()
    per_index = defaultdict(lambda: {"names": set(), "symbols": set(), "first": None, "last": None, "sources": defaultdict(int)})
    overlaps = []
    by_key = defaultdict(list)
    for line, row in enumerate(reader, start=2):
        try:
            index_id = int(row["index_id"])
        except (TypeError, ValueError):
            raise ValueError(f"invalid index_id on CSV line {line}")
        name = str(row["index_name"] or "").strip()
        symbol = str(row["symbol"] or "").strip().upper()
        if index_id <= 0 or not name or not SYMBOL.fullmatch(symbol):
            raise ValueError(f"invalid index/name/symbol on CSV line {line}")
        start = iso(row["valid_from"], "valid_from")
        end = iso(row["valid_to"], "valid_to", optional=True)
        if end and end <= start:
            raise ValueError(f"non-positive membership interval on CSV line {line}")
        source = str(row["source"] or "").strip()
        url = str(row["source_url"] or "").strip()
        notes = str(row["notes"] or "").strip()
        if source not in {"snapshot_floor", "press_release", "merger"}:
            raise ValueError(f"unrecognized membership provenance on CSV line {line}: {source!r}")
        if url and not (url.startswith("https://niftyindices.com/") or url.startswith("https://www.niftyindices.com/")):
            raise ValueError(f"untrusted source URL on CSV line {line}")
        key = (index_id, name, symbol, start, end, source, url, notes)
        if key in seen:
            continue
        seen.add(key)
        records.append({"indexId": index_id, "indexName": name, "symbol": symbol,
                        "validFrom": start, "validTo": end, "sourceType": source,
                        "sourceUrl": url or None, "notes": notes or None})
        meta = per_index[index_id]
        meta["names"].add(name); meta["symbols"].add(symbol)
        meta["first"] = min(meta["first"], start) if meta["first"] else start
        meta["last"] = max(meta["last"], start) if meta["last"] else start
        meta["sources"][source] += 1
        by_key[(index_id, symbol)].append((start, end, line))
    if len(records) < 1000 or len(per_index) < 30:
        raise ValueError(f"membership archive unexpectedly small: {len(records)} intervals / {len(per_index)} indices")
    for key, intervals in by_key.items():
        intervals.sort()
        furthest_end = None
        open_interval = False
        furthest_start = None
        for start, end, line in intervals:
            if open_interval or (furthest_end is not None and start < furthest_end):
                overlaps.append({"indexId": key[0], "symbol": key[1], "previousStart": furthest_start,
                                 "nextStart": start, "line": line})
            if end is None:
                open_interval = True
                furthest_start = furthest_start or start
            elif not open_interval and (furthest_end is None or end > furthest_end):
                furthest_end, furthest_start = end, start
    records.sort(key=lambda r: (r["indexId"], r["symbol"], r["validFrom"], r["validTo"] or "9999-12-31"))
    coverage = {}
    for idx, m in sorted(per_index.items()):
        names = sorted(m["names"])
        if len(names) != 1:
            raise ValueError(f"index_id {idx} maps to multiple names: {names}")
        coverage[str(idx)] = {"indexName": names[0], "intervals": sum(m["sources"].values()),
            "symbols": len(m["symbols"]), "firstEffectiveDate": m["first"], "lastEffectiveDate": m["last"],
            "sourceTypes": dict(sorted(m["sources"].items()))}
    caveat = ("Membership intervals are reconstructed from dated NSE Indices press releases and snapshot floors, "
              "not daily official constituent snapshots. Independent historical list checks and known coverage gaps "
              "vary by index; consult the upstream COVERAGE.md before using an index for backtests.")
    if coverage_path and coverage_path.exists():
        cov_text = coverage_path.read_text(encoding="utf-8")
        match = re.search(r"(?m)^\|\s*221\s*\|\s*Nifty 500\s*\|[^\n]+$", cov_text)
        if match:
            caveat += " Upstream Nifty 500 coverage: " + match.group(0).strip()
    return {
        "schema": "t1-index-membership-pit-v1", "market": "IN",
        "source": {"provider": SOURCE_REPO, "file": SOURCE_FILE, "commit": commit,
                   "license": LICENSE, "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
                   "sha256": hashlib.sha256(raw).hexdigest(),
                   "upstreamReadme": f"https://github.com/{SOURCE_REPO}/blob/{commit}/README.md",
                   "coverageFile": f"https://github.com/{SOURCE_REPO}/blob/{commit}/COVERAGE.md",
                   "dataCaveat": caveat},
        "count": len(records), "indexCount": len(coverage), "overlapWarnings": len(overlaps),
        "coverage": coverage, "overlapDiagnostics": overlaps[:100], "records": records,
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--csv", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--commit", required=True)
    p.add_argument("--coverage", type=Path)
    a = p.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", a.commit):
        raise SystemExit("source commit must be a full 40-character SHA")
    result = build(a.csv, a.commit, a.coverage)
    a.output.parent.mkdir(parents=True, exist_ok=True)
    tmp = a.output.with_suffix(a.output.suffix + ".tmp")
    tmp.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(a.output)
    print("Imported CC0 point-in-time index membership:", json.dumps({
        "intervals": result["count"], "indices": result["indexCount"],
        "overlapWarnings": result["overlapWarnings"], "sha256": result["source"]["sha256"]}))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
