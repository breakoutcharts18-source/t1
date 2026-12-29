#!/usr/bin/env python3
"""Export adjusted NSE prices from the published aswinv90 GitHub dataset.

Raw parquet files stay in the temporary CI checkout. Only derived research
outputs are published by T1; this script never uploads or copies raw series.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import re
import subprocess
from pathlib import Path

import duckdb


LICENSE_NAME = "Non-Commercial Research and Personal Use License"
REPOSITORY = "aswinv90/indian-market-historical-data"
LICENSE_URL = "https://github.com/aswinv90/indian-market-historical-data/blob/main/LICENSE"


def git_value(repo: Path, *args: str) -> str | None:
    try:
        return subprocess.check_output(
            ["git", "-C", str(repo), *args], text=True, stderr=subprocess.DEVNULL
        ).strip() or None
    except (OSError, subprocess.CalledProcessError):
        return None


def split_ratio(value: object) -> float | None:
    if value is None:
        return None
    raw = str(value).strip()
    if not raw or raw.lower() in {"none", "nan", "null", "0", "0.0"}:
        return None
    try:
        if ":" in raw:
            left, right = raw.split(":", 1)
            a, b = float(left), float(right)
            ratio = a / b if b else 0.0
        else:
            ratio = float(raw)
        return ratio if math.isfinite(ratio) and 0 < ratio < 1000 and abs(ratio - 1) > 1e-12 else None
    except (TypeError, ValueError):
        return None


def number(value: object) -> float | None:
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def fmt(value: float | None) -> str:
    return "" if value is None else format(value, ".12g")


def export(repo: Path, market_repo: Path | None, through: str, depth: int,
           output: Path, meta_path: Path, minimum_files: int = 300) -> dict:
    repo = repo.resolve()
    nse_dir = repo / "data" / "NSE"
    index_path = repo / "data" / "INDICES" / "NIFTY_500.parquet"
    license_path = repo / "LICENSE"
    if not index_path.is_file() or not license_path.is_file() or not nse_dir.is_dir():
        raise RuntimeError("Adjusted GitHub source is missing its index, license, or NSE directory")
    license_text = license_path.read_text(encoding="utf-8", errors="replace")
    if LICENSE_NAME.lower() not in license_text.lower():
        raise RuntimeError("Unexpected adjusted-price source license; refusing to ingest")

    parquet_files = sorted(nse_dir.glob("*_NS.parquet"))
    if len(parquet_files) < minimum_files:
        raise RuntimeError(f"Only {len(parquet_files)} adjusted NSE files checked out; expected at least {minimum_files}")

    con = duckdb.connect(":memory:")
    con.execute("SET threads=2")
    dates_rows = con.execute(
        "SELECT CAST(Date AS DATE) AS d FROM read_parquet(?) "
        "WHERE CAST(Date AS DATE) <= CAST(? AS DATE) "
        "GROUP BY 1 ORDER BY 1 DESC LIMIT ?",
        [str(index_path), through, depth],
    ).fetchall()
    dates = [str(row[0]) for row in reversed(dates_rows)]
    if len(dates) < min(405, depth):
        raise RuntimeError(f"Adjusted benchmark calendar has only {len(dates)} sessions")
    if dates[-1] > through:
        raise RuntimeError(f"Adjusted GitHub source ends {dates[-1]}, after requested session {through}")
    start = dates[0]

    glob = str(nse_dir / "*_NS.parquet").replace("'", "''")
    index_glob = str(index_path).replace("'", "''")
    query = f"""
        SELECT
          regexp_extract(filename, '([^/]+)_NS\\.parquet$', 1) AS symbol,
          CAST(Date AS DATE) AS d,
          TRY_CAST(Open AS DOUBLE) AS o,
          TRY_CAST(High AS DOUBLE) AS h,
          TRY_CAST(Low AS DOUBLE) AS l,
          TRY_CAST(Close AS DOUBLE) AS c,
          TRY_CAST("Adj Close" AS DOUBLE) AS ac,
          TRY_CAST(Volume AS DOUBLE) AS v,
          TRY_CAST("Stock Splits" AS VARCHAR) AS split
        FROM read_parquet('{glob}', union_by_name=true, filename=true)
        WHERE CAST(Date AS DATE) BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)
          AND CAST(Date AS DATE) IN (SELECT CAST(Date AS DATE) FROM read_parquet('{index_glob}'))
        ORDER BY symbol, d
    """
    cursor = con.execute(query, [start, through])
    output.parent.mkdir(parents=True, exist_ok=True)
    meta_path.parent.mkdir(parents=True, exist_ok=True)

    symbols: set[str] = set()
    total_rows = 0
    date_counts: dict[str, int] = {d: 0 for d in dates}
    out_tmp = output.with_suffix(output.suffix + ".tmp")
    with out_tmp.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(["symbol", "date", "open", "high", "low", "close", "volume", "prev_close"])

        current_symbol: str | None = None
        stock_rows: list[tuple] = []

        def flush_stock(symbol: str | None, stock_rows: list[tuple]) -> None:
            nonlocal total_rows
            if not symbol or not stock_rows:
                return
            # Deduplicate by session date keeping the last observation.
            by_date: dict[str, tuple] = {}
            for row in stock_rows:
                by_date[str(row[0])] = row
            deduped = [by_date[k] for k in sorted(by_date)]
            # Split-adjust historical volume so relative-volume calculations
            # compare like-for-like share counts. Adj Close already adjusts
            # price history for splits and distributions.
            split_factor = 1.0
            adjusted: list[tuple] = []
            for row in reversed(deduped):
                d, o, h, l, close, adj_close, volume, split = row
                ratio = split_ratio(split)
                if close is None or close <= 0 or adj_close is None or adj_close <= 0:
                    if ratio:
                        split_factor *= ratio
                    continue
                factor = adj_close / close
                open_adj = (o if o is not None else close) * factor
                high_adj = (h if h is not None else close) * factor
                low_adj = (l if l is not None else close) * factor
                volume_adj = (volume * split_factor) if volume is not None else None
                adjusted.append((str(d), open_adj, high_adj, low_adj, adj_close, volume_adj))
                if ratio:
                    split_factor *= ratio
            adjusted.reverse()
            previous_close: float | None = None
            for d, o, h, l, close, volume in adjusted:
                writer.writerow([symbol, d, fmt(o), fmt(h), fmt(l), fmt(close), fmt(volume), fmt(previous_close)])
                previous_close = close
                date_counts[d] = date_counts.get(d, 0) + 1
                total_rows += 1
            if adjusted:
                symbols.add(symbol)

        while True:
            batch = cursor.fetchmany(10000)
            if not batch:
                break
            for symbol, d, o, h, l, close, adj_close, volume, split in batch:
                if not symbol:
                    continue
                if current_symbol is not None and symbol != current_symbol:
                    flush_stock(current_symbol, stock_rows)
                    stock_rows = []
                current_symbol = symbol
                stock_rows.append((d, number(o), number(h), number(l), number(close),
                                   number(adj_close), number(volume), split))
        flush_stock(current_symbol, stock_rows)
    out_tmp.replace(output)
    con.close()

    source_gaps = []
    known_specials = ("2025-02-01", "2026-02-01")
    date_set = set(dates)
    for special in known_specials:
        if special <= through and special not in date_set:
            source_gaps.append({
                "missingSession": special,
                "reason": "Known special trading session is absent from the adjusted GitHub benchmark calendar; no direct fetch was attempted.",
            })
    if dates[-1] < through:
        source_gaps.append({
            "requestedThrough": through,
            "availableLatest": dates[-1],
            "reason": "Adjusted GitHub price source has not published the requested latest session; the actual latest session is preserved without synthetic fill.",
        })
    thin_sessions = [d for d, count in date_counts.items() if count < 300]
    for d in thin_sessions:
        source_gaps.append({
            "missingSession": d,
            "availableSymbols": date_counts[d],
            "reason": "Fewer than 300 adjusted stock histories are published for this benchmark session.",
        })

    source_commit = git_value(repo, "rev-parse", "HEAD")
    license_url = (
        f"https://github.com/{REPOSITORY}/blob/{source_commit}/LICENSE"
        if source_commit else LICENSE_URL
    )
    meta = {
        "schema": "t1-adjusted-github-eod-v1",
        "repository": REPOSITORY,
        "commit": source_commit,
        "commitDate": git_value(repo, "log", "-1", "--format=%cs", "--", "data/INDICES/NIFTY_500.parquet"),
        "priceDataUpdated": git_value(repo, "log", "-1", "--format=%cs", "--", "data/NSE"),
        "license": LICENSE_NAME,
        "licenseUrl": license_url,
        "usage": "personal_noncommercial_research_only",
        "rawPriceSeriesPublished": False,
        "start": start,
        "latest": dates[-1],
        "requestedThrough": through,
        "sourceLag": dates[-1] < through,
        "sessions": len(dates),
        "symbols": len(symbols),
        "rows": total_rows,
        "checkedOutFiles": len(parquet_files),
        "dates": dates,
        "sourceGaps": source_gaps,
        "dateSymbolCounts": date_counts,
    }
    meta_tmp = meta_path.with_suffix(meta_path.suffix + ".tmp")
    meta_tmp.write_text(json.dumps(meta, separators=(",", ":")), encoding="utf-8")
    meta_tmp.replace(meta_path)
    return meta


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--market-repo", type=Path)
    parser.add_argument("--through", required=True)
    parser.add_argument("--depth", type=int, default=550)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--meta", required=True, type=Path)
    args = parser.parse_args()
    result = export(args.repo, args.market_repo, args.through, args.depth, args.output, args.meta)
    print(json.dumps({k: result[k] for k in ("latest", "sessions", "symbols", "rows", "commit", "priceDataUpdated", "sourceGaps")}))


if __name__ == "__main__":
    main()
