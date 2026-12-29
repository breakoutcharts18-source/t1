"""Bridge a one-session Nifty 500 lag with matching GitHub index archives."""
import csv
import datetime as dt
import gzip
import io
import json
import subprocess
import math
import zlib

from bhavcopy_fallback import published, raw_at, sessions

INDEX_ARCHIVE = "Karthb/Analytics"
SESSION_ARCHIVE = "karansahu02/marketbreathkaran"
BENCHMARK = "Nifty 500"
CHECKS = ("Nifty 50", "Nifty Next 50", "Nifty 100", "Nifty 200", BENCHMARK)
MAX_BYTES = 250_000


def archive_path(day):
    return f"data/indices/{dt.date.fromisoformat(day):%Y/%Y%m%d}.csv.gz"


def parse_indices(data):
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as source:
            raw = source.read(MAX_BYTES + 1)
    except (EOFError, zlib.error, gzip.BadGzipFile, OSError) as exc:
        raise ValueError("Corrupt index archive") from exc
    if len(raw) > MAX_BYTES:
        raise ValueError("Oversized index archive")
    result = {}
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig")), strict=True):
        name = row.get("name")
        if name not in CHECKS and name != "Nifty Bank":
            continue
        values = [float(row.get(key) or "nan") for key in ("open", "high", "low", "close")]
        o, h, low, c = values
        volume = int(row.get("volume") or "0")
        if (name in result or not all(math.isfinite(x) and x > 0 for x in values)
                or low > min(o, c) or h < max(o, c) or volume <= 0):
            raise ValueError("Invalid index row")
        result[name] = (c, volume)
    if not set(CHECKS) <= result.keys():
        raise ValueError("Missing index coverage")
    return result


def parquet_units(shares):
    # The Parquet source reports hundreds of shares, rounded to the nearest
    # 100 of those units. Only use this conversion after testing the overlap.
    return ((shares + 5_000) // 10_000) * 100


def supplement(bars, target, now, fetch=published, read=raw_at):
    if len(bars) < 3 or bars[-1][0] >= target or (target, bars[-1][0]) != tuple(sessions(now)):
        return bars, None
    path = archive_path(target)
    revision, raw = fetch(INDEX_ARCHIVE, path)
    today = parse_indices(raw)
    confirmation = f"data/sessions/{target}.json"
    ref, second = fetch(SESSION_ARCHIVE, confirmation)
    session = json.loads(second)
    if (not isinstance(session, dict) or session.get("date") != target
            or not isinstance(session.get("indices"), dict)
            or any(session["indices"].get(k) != today[k][0] for k in CHECKS)):
        raise ValueError("Index sessions disagree")

    # Confirm the series and units before comparing volumes for distribution days.
    for bar in bars[-3:]:
        prior = read(INDEX_ARCHIVE, revision, archive_path(bar[0]))
        previous = parse_indices(prior)
        close, volume = previous[BENCHMARK]
        if len(bar) != 3 or bar[1:] != [close, parquet_units(volume)]:
            raise ValueError("Benchmark price or volume units do not join the history")
    close, volume = today[BENCHMARK]
    proof = {"session": target, "previous": bars[-1][0], "matched_indices": len(CHECKS),
             "overlap_sessions": 3, "sources": [
                 {"repository": INDEX_ARCHIVE, "commit": revision, "path": path},
                 {"repository": SESSION_ARCHIVE, "commit": ref, "path": confirmation}]}
    # A delayed quote is never a closing price. Only publish index changes for
    # which both the current and prior index closes agree across the two feeds.
    try:
        old = json.loads(read(SESSION_ARCHIVE, ref, f"data/sessions/{bars[-1][0]}.json"))
        if isinstance(old, dict) and old.get("date") == bars[-1][0] and isinstance(old.get("indices"), dict):
            proof["indices"] = [
                {"name": key, "close": today[key][0], "previous": previous[key][0]}
                for key in ("Nifty 50", "Nifty Bank", BENCHMARK)
                if key in today and key in previous and today[key][0] == session["indices"].get(key)
                and previous[key][0] == old["indices"].get(key)
            ]
    except (ValueError, OSError, subprocess.SubprocessError, RecursionError):
        print("::warning::Cannot confirm prior index levels. Keeping only the dated benchmark.")
    return bars + [[target, close, parquet_units(volume)]], proof
