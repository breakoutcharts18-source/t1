#!/usr/bin/env python3
"""Export a compact Nifty 500 daily benchmark JSON from the checked-out Parquet snapshot.

Produces `_site/eod/nifty500.json` (~12-20 KB) so the Chart Terminal can render a real
Nifty 500 RS line automatically in server-EOD mode without manual CSV imports, and so
Market Health can attach verified benchmark trend & distribution-day metrics when available.
"""
from __future__ import annotations

import argparse
import csv
import os
import subprocess
import datetime as dt
import json
import math
from pathlib import Path
import sys
from typing import Any

SCHEMA = "t1-benchmark-v1"
DEFAULT_MAX_BARS = 420


def summarize_bars(bars: list[list[Any]]) -> dict[str, Any]:
    closes = [float(r[1]) for r in bars if len(r) >= 2 and math.isfinite(float(r[1])) and float(r[1]) > 0]
    has_vol = all(len(r) >= 3 and r[2] is not None for r in bars[-30:]) if len(bars) >= 30 else False
    vols = [float(r[2]) for r in bars[-30:] if len(r) >= 3 and r[2] is not None] if has_vol else []

    def sma(n: int) -> float | None:
        if len(closes) < n:
            return None
        return round(sum(closes[-n:]) / n, 2)

    last = closes[-1] if closes else None
    sma50 = sma(50)
    sma200 = sma(200)
    high52 = max(closes[-252:]) if len(closes) >= 1 else None

    dist_days_25: int | None = None
    distinct_pos_vols = len({v for v in vols[-26:] if v > 0}) if has_vol and len(bars) >= 26 else 0
    if has_vol and len(bars) >= 26 and distinct_pos_vols >= 2:
        recent = bars[-26:]
        cnt = 0
        for i in range(1, len(recent)):
            prev_c, cur_c = float(recent[i - 1][1]), float(recent[i][1])
            prev_v, cur_v = float(recent[i - 1][2]), float(recent[i][2])
            if prev_c > 0 and prev_v > 0 and cur_v > prev_v and ((cur_c / prev_c - 1.0) <= -0.002):
                cnt += 1
        dist_days_25 = cnt

    return {
        "last": round(last, 2) if last is not None else None,
        "sma50": sma50,
        "sma200": sma200,
        "vsSma50Pct": round((last / sma50 - 1.0) * 100.0, 2) if (last and sma50) else None,
        "vsSma200Pct": round((last / sma200 - 1.0) * 100.0, 2) if (last and sma200) else None,
        "off52whPct": round((last / high52 - 1.0) * 100.0, 2) if (last and high52) else None,
        "distDays25": dist_days_25,
    }


def load_parquet_bars(parquet_path: Path, max_bars: int = DEFAULT_MAX_BARS) -> list[list[Any]]:
    import duckdb

    con = duckdb.connect(database=":memory:")
    try:
        desc = con.execute("SELECT * FROM read_parquet(?) LIMIT 0", [str(parquet_path)]).description
        cols = {str(item[0]).strip().lower(): str(item[0]) for item in desc}
        date_col = next((cols[k] for k in ("date", "datetime", "timestamp", "__index_level_0__") if k in cols), None)
        close_col = cols.get("close")
        vol_col = cols.get("volume")
        if not date_col or not close_col:
            raise ValueError("Nifty 500 Parquet missing required date/close columns")
        q = lambda name: '"' + name.replace('"', '""') + '"'
        sel = f"{q(date_col)}, {q(close_col)}" + (f", {q(vol_col)}" if vol_col else "")
        rows = con.execute(f"SELECT {sel} FROM read_parquet(?) ORDER BY {q(date_col)}", [str(parquet_path)]).fetchall()
    finally:
        con.close()

    dedup: dict[str, list[Any]] = {}
    for row in rows:
        raw_d = row[0]
        if isinstance(raw_d, dt.datetime):
            day = raw_d.date().isoformat()
        elif isinstance(raw_d, dt.date):
            day = raw_d.isoformat()
        else:
            try:
                day = dt.date.fromisoformat(str(raw_d)[:10]).isoformat()
            except ValueError:
                continue
        try:
            close = float(row[1])
        except (TypeError, ValueError):
            continue
        if not math.isfinite(close) or close <= 0:
            continue
        entry: list[Any] = [day, round(close, 2)]
        if len(row) >= 3 and row[2] is not None:
            try:
                v = float(row[2])
                if math.isfinite(v) and v >= 0:
                    entry.append(int(round(v)))
            except (TypeError, ValueError):
                pass
        dedup[day] = entry

    ordered = [dedup[k] for k in sorted(dedup)]
    if len(ordered) < 2:
        raise ValueError("Nifty 500 Parquet has fewer than 2 valid rows")
    return ordered[-max_bars:]


def export_benchmark(parquet_path: Path, out_path: Path, max_bars: int = DEFAULT_MAX_BARS,
                     *, radar_session: str | None = None) -> dict[str, Any]:
    bars = load_parquet_bars(parquet_path, max_bars=max_bars)
    proof = None
    if radar_session and bars[-1][0] <= radar_session:
        from benchmark_fallback import supplement
        try:
            current = bars[-1][0] == radar_session
            # If the primary is current, use matching data for the closing
            # ticker only. The existing benchmark takes precedence.
            candidate, proof = supplement(bars[:-1] if current else bars, radar_session,
                                          dt.datetime.now(dt.timezone.utc))
            if current:
                if proof and candidate[-1] != bars[-1]:
                    proof = None
            else:
                bars = candidate[-max_bars:]
        except (ValueError, OSError, csv.Error, subprocess.SubprocessError, RecursionError) as exc:
            print(f"::warning::Nifty 500 bridge unavailable ({type(exc).__name__}). Keeping the dated Parquet history.")
    summary = summarize_bars(bars)
    tail_vols = [r[2] for r in bars[-26:] if len(r) >= 3 and r[2] is not None and r[2] > 0]
    distinct_vols = len(set(tail_vols))
    payload: dict[str, Any] = {
        "schema": SCHEMA,
        "symbol": "NIFTY 500",
        "source": "GitHub published index archive",
        "latest": bars[-1][0],
        "count": len(bars),
        "hasVolume": distinct_vols >= 2 and summary["distDays25"] is not None,
        "summary": summary,
        "bars": [[r[0], r[1]] for r in bars],
    }
    if proof:
        payload["archive_parity"] = proof
        print(f"Verified Nifty 500 for {proof['session']} across two index archives and three prior sessions")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".tmp")
    raw = json.dumps(payload, separators=(",", ":"))
    tmp.write_text(raw, encoding="utf-8")
    tmp.replace(out_path)
    print(f"Exported benchmark {out_path}: {len(bars)} bars through {payload['latest']} ({len(raw):,} bytes, distDays25={summary['distDays25']}, distinctVols={distinct_vols})")
    return payload


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--input", required=True, help="Path to NIFTY_500.parquet")
    ap.add_argument("--output", required=True, help="Output JSON path (e.g. _site/eod/nifty500.json)")
    ap.add_argument("--max-bars", type=int, default=DEFAULT_MAX_BARS)
    args = ap.parse_args(argv)
    inp = Path(args.input)
    if not inp.is_file():
        print(f"Benchmark parquet missing: {inp}", file=sys.stderr)
        return 1
    out = Path(args.output)
    radar = out.with_name("radar.json")
    target = None
    if os.environ.get("GITHUB_ACTIONS") == "true" and radar.is_file():
        target = json.loads(radar.read_bytes())["latest"]
    export_benchmark(inp, out, max_bars=max(60, args.max_bars), radar_session=target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
