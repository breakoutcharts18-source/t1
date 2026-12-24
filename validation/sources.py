"""Read pre-published GitHub market archives for calendar and Nifty 500 benchmark data.

This module intentionally performs no network requests. The benchmark is read
from a pinned GitHub Parquet snapshot and only matched aggregate returns are published.
"""
import datetime as dt
import json
import math
import sys
from pathlib import Path

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def calendar_from_mirror(repo):
    root = Path(repo)
    adjusted_index = root / "data" / "INDICES" / "NIFTY_500.parquet"
    if adjusted_index.is_file():
        import duckdb
        con = duckdb.connect(database=":memory:")
        try:
            rows = con.execute(
                "SELECT CAST(Date AS DATE) AS d FROM read_parquet(?) GROUP BY 1 ORDER BY 1",
                [str(adjusted_index)],
            ).fetchall()
        finally:
            con.close()
        dates = [dt.date.fromisoformat(str(row[0])) for row in rows]
    else:
        index_path = root / "bhav" / "index.json"
        if not index_path.is_file():
            raise ValueError("Published adjusted or market mirror calendar missing")
        doc = json.loads(index_path.read_text(encoding="utf-8"))
        raw_dates = doc.get("dates")
        if not isinstance(raw_dates, list) or not raw_dates:
            raise ValueError("Published market mirror has no dated sessions")
        dates = []
        for raw in raw_dates:
            try:
                dates.append(dt.date.fromisoformat(str(raw)[:10]))
            except ValueError:
                continue
    years = {}
    for day in dates:
        years.setdefault(str(day.year), set()).add(day.isoformat())
    return {year: sorted(days) for year, days in years.items() if len(days) >= 8}


def index_series(days, parquet_path):
    """Read exact-date Nifty 500 open/close pairs from a pinned Parquet snapshot."""
    import duckdb

    wanted = {dt.date.fromisoformat(str(day)).isoformat() for day in days}
    if not wanted:
        return {}
    con = duckdb.connect(database=":memory:")
    try:
        result = con.execute("SELECT * FROM read_parquet(?)", [str(parquet_path)])
        columns = [str(item[0]) for item in result.description]
        normalized = {name.strip().lower(): name for name in columns}
        date_name = next((normalized[k] for k in ("date", "datetime", "timestamp", "__index_level_0__") if k in normalized), None)
        open_name = normalized.get("open")
        close_name = normalized.get("close")
        if not date_name or not open_name or not close_name:
            raise ValueError("Nifty 500 Parquet schema missing date/open/close columns")
        quote = lambda name: '"' + name.replace('"', '""') + '"'
        rows = con.execute(
            f"SELECT {quote(date_name)}, {quote(open_name)}, {quote(close_name)} FROM read_parquet(?)",
            [str(parquet_path)],
        ).fetchall()
    finally:
        con.close()
    output = {}
    for raw_day, raw_open, raw_close in rows:
        if isinstance(raw_day, dt.datetime):
            day = raw_day.date().isoformat()
        elif isinstance(raw_day, dt.date):
            day = raw_day.isoformat()
        else:
            day = dt.date.fromisoformat(str(raw_day)[:10]).isoformat()
        if day not in wanted:
            continue
        if raw_open is None or raw_close is None:
            continue
        try:
            pair = [float(raw_open), float(raw_close)]
        except (TypeError, ValueError):
            continue
        if not all(math.isfinite(value) and value > 0 for value in pair):
            continue
        if day in output and output[day] != pair:
            raise ValueError("Duplicate Nifty 500 benchmark date with conflicting values: " + day)
        output[day] = pair
    return output


if __name__ == "__main__":
    kind = sys.argv[1] if len(sys.argv) > 1 else ""
    payload = json.load(sys.stdin)
    if kind == "calendar" and len(sys.argv) == 2:
        result = calendar_from_mirror(payload)
    elif kind == "index" and len(sys.argv) == 3:
        result = index_series(payload, sys.argv[2])
    else:
        raise SystemExit("Usage: sources.py calendar <repo-path-json> | sources.py index <parquet-path> <days-json>")
    print(json.dumps(result, separators=(",", ":")))
