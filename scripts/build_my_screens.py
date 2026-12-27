"""Package the current NSE EQ tape for a single on-demand browser fetch.

Use the same published files and adjustment rules as Radar. Include recent listings
before Radar's 274-bar cutoff and keep exchange volume on every adjusted candle.
"""
import csv
import gzip
import json
import re
import sys
from pathlib import Path

import adjust_eod
import prepare_eod


def read_list(path, futures=False):
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return sorted({row["symbol"].strip().upper() for row in csv.DictReader(f)
                       if not futures or row.get("fut_close", "").strip()})


def identity(data, latest):
    records = json.loads((data / "listing-dates.json").read_text())["records"]
    history = json.loads((data / "nse-symbol-history.json").read_text())
    aliases = {}
    for item in history["securities"]:
        current = item["currentSymbol"]
        record = records.get(current)
        if not record or record["isin"] != item["isin"]:
            continue
        for event in item["events"]:
            old, day = event["oldSymbol"], event["effectiveDate"]
            if day <= latest and old != current:
                aliases.setdefault(old, []).append([day, current])
    for chain in aliases.values():
        chain.sort()
    return records, aliases


def resolve(symbol, day, aliases):
    for change, current in aliases.get(symbol, []):
        if day < change:
            return current
    return symbol


def build(market, site):
    radar = json.loads((site / "eod/radar.json").read_text())
    latest = radar["latest"]
    revision = radar["provenance"]["history_source_commit"]
    listings, aliases = identity(site / "data", latest)
    index = json.loads((market / "bhav/index.json").read_text())
    sessions = sorted({d for d in index["dates"] if d <= latest})[-prepare_eod.HISTORY:]
    if not sessions or sessions[-1] != latest:
        raise ValueError("My Screens needs the same latest session as Radar")
    raw = {}
    for d in sessions:
        path = market / "bhav" / ("sec_bhavdata_full_" + d[8:] + d[5:7] + d[:4] + ".csv")
        for s, row in prepare_eod.read_csv(path.read_bytes(), d).items():
            symbol = resolve(s, d, aliases)
            if symbol in {"__PROTO__", "PROTOTYPE", "CONSTRUCTOR", ".", ".."}:
                continue
            if d < listings.get(symbol, {}).get("listingDate", ""):
                continue
            series = raw.setdefault(symbol, [])
            if series and series[-1][0] == d:
                raise ValueError("Ambiguous EQ identity for " + symbol + " on " + d)
            series.append(row)
    raw = {s: rows for s, rows in raw.items() if rows[-1][0] == latest}
    events, source = adjust_eod.load_published_actions(market / "meta/corpactions.csv", revision)
    for event in events:
        event["symbol"] = resolve(event["symbol"], event["exdate"], aliases)
    result = adjust_eod.adjust({"data": raw, "adjusted": False}, events, source)
    blocked = {x["symbol"] for x in radar["metrics"] if x.get("adjustmentStatus") == "unresolved"}
    blocked.update(x["symbol"] for x in result["adjustment_provenance"]["unresolved_events"])
    # Each session date is stored once. Do not round prices or volume for screening.
    pos = {d: i for i, d in enumerate(sessions)}
    series = {s: [[pos[b[0]], *b[1:5], original[5], *([original[4]] if original[4] != b[4] else [])]
                  for b, original in zip(rows, raw[s], strict=True)]
              for s, rows in result["data"].items() if s not in blocked}
    status = json.loads((market / "status.json").read_text())
    checked = status.get("updated", "")[:10]
    nifty = read_list(market / "meta/nifty500.csv")
    futures = read_list(market / "fo" / (latest + ".csv"), futures=True)
    if status["parts"].get("nifty500") != "ok" or not re.fullmatch(r"20\d\d-\d\d-\d\d", checked):
        nifty = []
    # NSE symbol-change list also flags renames without a verified ISIN chain.
    changes = json.loads((market / "meta/changes.json").read_text())
    renamed = {new for _, new, day, *_ in changes["symbols"] if day <= latest}
    renamed.update(current for chain in aliases.values() for _, current in chain)
    pack = {
        "schema": "t1-my-screens-v1", "version": radar["version"], "latest": latest,
        "sessions": sessions, "series": series, "aliases": aliases,
        "excluded": sorted(blocked & raw.keys()), "renamed": sorted(renamed & raw.keys()),
        "listings": {s: listings[s]["listingDate"] for s in series if s in listings},
        "lists": {
            "nifty500": {"asOf": checked, "symbols": nifty if 400 <= len(nifty) <= 550 else []},
            "futures": {"asOf": latest, "symbols": futures if len(futures) >= 50 else []},
        },
        "revision": revision,
    }
    if len(series) < prepare_eod.MIN_SYMBOLS:
        raise ValueError("Insufficient EQ coverage for My Screens")
    payload = json.dumps(pack, separators=(",", ":"), allow_nan=False).encode()
    output = site / "eod/my-screens.json.gz"
    output.write_bytes(gzip.compress(payload, compresslevel=3, mtime=0))
    print("My Screens", latest, len(series), "EQ,", len(pack["excluded"]), "excluded,",
          len(nifty), "Nifty 500,", len(futures), "futures,", output.stat().st_size, "bytes")
    return pack


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
