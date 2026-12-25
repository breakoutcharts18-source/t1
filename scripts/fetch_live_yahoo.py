#!/usr/bin/env python3
"""Fetch delayed Yahoo Finance Spark quotes for NSE equities & indices.

Writes a compact, EOD-independent overlay JSON (`t1-live-quotes-v1`) intended
for a separate orphan `live-data` branch so GitHub Pages never needs to rebuild
during market hours. Stdlib-only.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, time as dtime, timedelta, timezone
import json
import math
from pathlib import Path
import random
import re
import sys
import threading
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

SCHEMA = "t1-live-quotes-v1"
DEFAULT_RADAR_URL = "https://breakoutcharts18-source.github.io/t1/eod/radar.json"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
SPARK_HOSTS = (
    "https://query2.finance.yahoo.com/v7/finance/spark",
    "https://query1.finance.yahoo.com/v7/finance/spark",
)
INDICES: tuple[tuple[str, str], ...] = (
    ("^NSEI", "NIFTY 50"),
    ("^NSEBANK", "NIFTY BANK"),
    ("^CRSLDX", "NIFTY 500"),
    ("^INDIAVIX", "INDIA VIX"),
    ("^BSESN", "SENSEX"),
)
INDEX_LABELS = dict(INDICES)
IST = timezone(timedelta(hours=5, minutes=30))
SYMBOL_RE = re.compile(r"^\^?[A-Z0-9&_.-]{1,40}$")
RETRY_CODES = frozenset({429, 500, 502, 503, 504})


def is_nse_market_window(now_utc: datetime | None = None, *, pad_before_min: int = 15, pad_after_min: int = 15) -> bool:
    """Return True during Mon–Fri NSE regular hours (09:15–15:30 IST) plus padding."""
    now_ist = (now_utc or datetime.now(timezone.utc)).astimezone(IST)
    if now_ist.weekday() >= 5:
        return False
    open_dt = datetime.combine(now_ist.date(), dtime(9, 15), tzinfo=IST) - timedelta(minutes=pad_before_min)
    close_dt = datetime.combine(now_ist.date(), dtime(15, 30), tzinfo=IST) + timedelta(minutes=pad_after_min)
    return open_dt <= now_ist <= close_dt


def is_nse_cash_open(now_utc: datetime | None = None) -> bool:
    """Strict 09:15–15:30 IST Mon–Fri flag for display badges."""
    return is_nse_market_window(now_utc, pad_before_min=0, pad_after_min=0)


def yahoo_symbol(raw: str) -> str:
    clean = str(raw or "").strip().upper()
    if not clean or clean.startswith("DEMO-") or not SYMBOL_RE.match(clean):
        return ""
    if clean.startswith("^") or clean.endswith((".NS", ".BO")):
        return clean
    return f"{clean}.NS"


def canonical_symbol(raw: str) -> str:
    clean = str(raw or "").strip().upper()
    if clean.startswith("^"):
        return clean
    return re.sub(r"\.(NS|BO)$", "", clean)


def _finite(val: Any) -> float | None:
    if isinstance(val, dict) and "raw" in val:
        val = val["raw"]
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _round(val: float | None, digits: int = 2) -> float | None:
    return round(val, digits) if val is not None else None


def parse_spark_payload(payload: dict[str, Any]) -> tuple[dict[str, list[Any]], dict[str, list[Any]]]:
    """Parse Yahoo `v7/finance/spark` payload into compact array records.

    Quote record: `[price, prevClose, chgPct, dayHigh, dayLow, volume, tsEpoch]`
    Index record: `[price, prevClose, chgPct, dayHigh, dayLow, volume, tsEpoch, label]`
    """
    quotes: dict[str, list[Any]] = {}
    indices: dict[str, list[Any]] = {}
    results = ((payload or {}).get("spark") or {}).get("result") or []
    for entry in results:
        resp_list = entry.get("response") or []
        if not resp_list:
            continue
        meta = (resp_list[0] or {}).get("meta") or {}
        raw_sym = str(entry.get("symbol") or meta.get("symbol") or "").upper()
        if not raw_sym:
            continue
        price = _finite(meta.get("regularMarketPrice"))
        if price is None or price <= 0:
            continue
        prev = _finite(meta.get("previousClose"))
        if prev is None or prev <= 0:
            prev = _finite(meta.get("chartPreviousClose"))
        chg_pct = _finite(meta.get("regularMarketChangePercent"))
        if chg_pct is None and prev and prev > 0:
            chg_pct = ((price / prev) - 1.0) * 100.0
        day_high = _finite(meta.get("regularMarketDayHigh"))
        day_low = _finite(meta.get("regularMarketDayLow"))
        volume = _finite(meta.get("regularMarketVolume"))
        ts = _finite(meta.get("regularMarketTime"))
        record: list[Any] = [
            round(price, 3 if raw_sym == "^INDIAVIX" else 2),
            _round(prev, 3 if raw_sym == "^INDIAVIX" else 2),
            _round(chg_pct, 2),
            _round(day_high, 3 if raw_sym == "^INDIAVIX" else 2),
            _round(day_low, 3 if raw_sym == "^INDIAVIX" else 2),
            int(volume) if volume is not None and volume >= 0 else None,
            int(ts) if ts is not None and ts > 0 else None,
        ]
        if raw_sym in INDEX_LABELS:
            record.append(INDEX_LABELS[raw_sym])
            indices[raw_sym] = record
        else:
            sym = canonical_symbol(raw_sym)
            if sym:
                quotes[sym] = record
    return indices, quotes


def chunk_list(items: list[str], size: int) -> list[list[str]]:
    step = max(1, min(20, int(size)))
    return [items[i : i + step] for i in range(0, len(items), step)]


def load_symbols(
    *,
    radar_file: str | None = None,
    radar_url: str = DEFAULT_RADAR_URL,
    extra_symbols: list[str] | None = None,
    limit: int = 0,
) -> tuple[list[str], str]:
    """Load NSE symbol universe from radar JSON (indices prepended)."""
    data: dict[str, Any] = {}
    if radar_file:
        data = json.loads(Path(radar_file).read_text(encoding="utf-8"))
    else:
        req = urllib.request.Request(radar_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))

    seen: set[str] = set()
    ordered: list[str] = []

    for idx_sym, _ in INDICES:
        seen.add(idx_sym)
        ordered.append(idx_sym)

    # Pull equities in descending turnover/RS order when metrics exist so even a
    # partial run interrupted by Yahoo 429 prioritizes the most liquid names.
    metrics = data.get("metrics") or []
    if metrics and isinstance(metrics[0], dict):
        metrics = sorted(
            metrics,
            key=lambda m: float(m.get("turn") or 0) if _finite(m.get("turn")) is not None else 0.0,
            reverse=True,
        )
        raw_syms = [str(m.get("symbol") or "") for m in metrics]
    else:
        raw_syms = [str(s) for s in (data.get("symbols") or [])]

    if extra_symbols:
        raw_syms = list(extra_symbols) + raw_syms

    for raw in raw_syms:
        ys = yahoo_symbol(raw)
        if not ys or ys in seen:
            continue
        seen.add(ys)
        ordered.append(ys)

    if limit > 0:
        # Always retain indices plus up to `limit` equities.
        ordered = ordered[: len(INDICES) + limit]

    return ordered, str(data.get("latest") or "")


def _fetch_batch(
    batch: list[str],
    *,
    timeout: float,
    max_retries: int,
    base_delay: float,
    stop_event: threading.Event,
) -> tuple[dict[str, list[Any]], dict[str, list[Any]], bool]:
    if stop_event.is_set():
        return {}, {}, False

    encoded = urllib.parse.quote(",".join(batch), safe=",")
    last_err: Exception | None = None

    for attempt in range(max_retries + 1):
        if stop_event.is_set():
            return {}, {}, False
        host = SPARK_HOSTS[attempt % len(SPARK_HOSTS)]
        url = f"{host}?symbols={encoded}&range=1d&interval=5m"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            idx, q = parse_spark_payload(payload)
            if base_delay > 0:
                time.sleep(base_delay + random.uniform(0.0, 0.15))
            return idx, q, True
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code not in RETRY_CODES or attempt >= max_retries:
                break
            wait = (2.0 * (2**attempt)) + random.uniform(0.2, 0.9)
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
            last_err = exc
            if attempt >= max_retries:
                break
            time.sleep(1.5 * (attempt + 1))

    sys.stderr.write(f"WARN: batch failed ({batch[0]}..{batch[-1]}, n={len(batch)}): {last_err}\n")
    return {}, {}, False


def derive_session_date(indices: dict[str, list[Any]], quotes: dict[str, list[Any]], fallback: str = "") -> str:
    """Derive latest IST trading session date from Yahoo timestamps."""
    timestamps = [
        int(rec[6])
        for rec in (*indices.values(), *quotes.values())
        if len(rec) >= 7 and isinstance(rec[6], (int, float)) and rec[6] > 0
    ]
    if not timestamps:
        return fallback
    return datetime.fromtimestamp(max(timestamps), tz=timezone.utc).astimezone(IST).strftime("%Y-%m-%d")


def merge_snapshots(
    previous: dict[str, Any] | None,
    new_indices: dict[str, list[Any]],
    new_quotes: dict[str, list[Any]],
    *,
    requested_count: int,
    failed_batches: int,
    total_batches: int,
    eod_latest: str = "",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Merge fresh quotes over prior snapshot without fabricating timestamps."""
    now = now_utc or datetime.now(timezone.utc)
    merged_indices: dict[str, list[Any]] = dict((previous or {}).get("indices") or {})
    merged_quotes: dict[str, list[Any]] = dict((previous or {}).get("quotes") or {})
    merged_indices.update(new_indices)
    merged_quotes.update(new_quotes)
    session_date = derive_session_date(
        merged_indices,
        merged_quotes,
        fallback=str((previous or {}).get("sessionDate") or eod_latest or ""),
    )
    return {
        "schema": SCHEMA,
        "source": "yahoo-spark",
        "delayedMinutes": "3-5",
        "fetchedAt": now.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "marketOpen": is_nse_cash_open(now),
        "sessionDate": session_date,
        "eodLatest": eod_latest or str((previous or {}).get("eodLatest") or ""),
        "requestedCount": requested_count,
        "updatedCount": len(new_indices) + len(new_quotes),
        "totalCount": len(merged_indices) + len(merged_quotes),
        "failedBatches": failed_batches,
        "totalBatches": total_batches,
        "indices": dict(sorted(merged_indices.items())),
        "quotes": dict(sorted(merged_quotes.items())),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch delayed Yahoo Finance Spark quotes for NSE.")
    parser.add_argument("--radar-url", default=DEFAULT_RADAR_URL)
    parser.add_argument("--radar-file", default="")
    parser.add_argument("--previous", default="")
    parser.add_argument("--output", required=True)
    parser.add_argument("--limit", type=int, default=0, help="Limit equity count (0 = full universe).")
    parser.add_argument("--batch-size", type=int, default=20)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--delay", type=float, default=0.35)
    parser.add_argument("--timeout", type=float, default=12.0)
    parser.add_argument("--max-retries", type=int, default=2)
    parser.add_argument("--max-consecutive-failures", type=int, default=6)
    parser.add_argument("--only-if-market-hours", action="store_true")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args(argv)

    if args.only_if_market_hours and not args.force and not is_nse_market_window():
        print("SKIP: Outside NSE market window (09:00–15:45 IST Mon–Fri).")
        return 0

    symbols, eod_latest = load_symbols(
        radar_file=args.radar_file or None,
        radar_url=args.radar_url,
        limit=args.limit,
    )
    batches = chunk_list(symbols, args.batch_size)
    print(f"Fetching {len(symbols)} symbols ({len(batches)} batches, concurrency={args.concurrency})...")

    previous: dict[str, Any] | None = None
    if args.previous and Path(args.previous).is_file():
        try:
            loaded = json.loads(Path(args.previous).read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and loaded.get("schema") == SCHEMA:
                previous = loaded
        except (OSError, json.JSONDecodeError) as exc:
            sys.stderr.write(f"WARN: ignoring unreadable previous snapshot: {exc}\n")

    new_indices: dict[str, list[Any]] = {}
    new_quotes: dict[str, list[Any]] = {}
    failed_batches = 0
    consecutive_failures = 0
    stop_event = threading.Event()
    lock = threading.Lock()
    workers = max(1, min(4, args.concurrency))

    with ThreadPoolExecutor(max_workers=workers) as pool:
        # Submit in rolling waves so the circuit breaker can stop remaining batches early.
        batch_iter = iter(batches)
        in_flight = set()
        for _ in range(min(workers * 2, len(batches))):
            b = next(batch_iter, None)
            if b is not None:
                in_flight.add(
                    pool.submit(
                        _fetch_batch,
                        b,
                        timeout=args.timeout,
                        max_retries=args.max_retries,
                        base_delay=args.delay,
                        stop_event=stop_event,
                    )
                )
        while in_flight:
            done_future = next(as_completed(in_flight))
            in_flight.remove(done_future)
            idx, q, ok = done_future.result()
            with lock:
                if ok and (idx or q):
                    new_indices.update(idx)
                    new_quotes.update(q)
                    consecutive_failures = 0
                else:
                    failed_batches += 1
                    consecutive_failures += 1
                    if consecutive_failures >= args.max_consecutive_failures:
                        if not stop_event.is_set():
                            sys.stderr.write(
                                f"WARN: circuit breaker tripped after {consecutive_failures} consecutive failed batches.\n"
                            )
                        stop_event.set()
            if not stop_event.is_set():
                nxt = next(batch_iter, None)
                if nxt is not None:
                    in_flight.add(
                        pool.submit(
                            _fetch_batch,
                            nxt,
                            timeout=args.timeout,
                            max_retries=args.max_retries,
                            base_delay=args.delay,
                            stop_event=stop_event,
                        )
                    )

    updated = len(new_indices) + len(new_quotes)
    if updated == 0 and previous is None:
        sys.stderr.write("ERROR: zero quotes fetched and no previous snapshot available.\n")
        return 1

    snapshot = merge_snapshots(
        previous,
        new_indices,
        new_quotes,
        requested_count=len(symbols),
        failed_batches=failed_batches,
        total_batches=len(batches),
        eod_latest=eod_latest,
    )
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(snapshot, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(
        f"Wrote {out_path} ({out_path.stat().st_size:,} bytes): "
        f"updated={snapshot['updatedCount']}, total={snapshot['totalCount']}, "
        f"indices={len(snapshot['indices'])}, failedBatches={failed_batches}/{len(batches)}, "
        f"session={snapshot['sessionDate']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
