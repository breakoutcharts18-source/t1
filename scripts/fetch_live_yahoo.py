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
import http.client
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
CHART_HOSTS = (
    "https://query2.finance.yahoo.com/v8/finance/chart",
    "https://query1.finance.yahoo.com/v8/finance/chart",
)
REGIME_CONTEXT_TTL_HOURS = 6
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


_CAL_CACHE: tuple[set[str], set[str]] | None = None


def _nse_calendar_sets() -> tuple[set[str], set[str]]:
    global _CAL_CACHE
    if _CAL_CACHE is not None:
        return _CAL_CACHE
    holidays: set[str] = set()
    specials: set[str] = set()
    rules_path = Path(__file__).resolve().parents[1] / "data" / "sebi-rules.json"
    try:
        rules = json.loads(rules_path.read_text(encoding="utf-8"))
        for k, v in rules.items():
            if k.startswith("trading_holidays_") and isinstance(v, list):
                holidays.update(str(d)[:10] for d in v)
        for s in (rules.get("special_trading_sessions") or []):
            if isinstance(s, dict) and s.get("is_regular_session") and s.get("date"):
                specials.add(str(s["date"])[:10])
    except (OSError, ValueError) as exc:
        sys.stderr.write(f"WARN: failed to load NSE calendar ({rules_path}): {type(exc).__name__}: {exc}; falling back to Mon-Fri.\n")
    _CAL_CACHE = (holidays, specials)
    return _CAL_CACHE


def market_window_status(now_utc: datetime | None = None, *, pad_before_min: int = 15, pad_after_min: int = 15) -> tuple[bool, str]:
    """Return `(in_window, reason)` using data/sebi-rules.json calendar and IST hours."""
    now_ist = (now_utc or datetime.now(timezone.utc)).astimezone(IST)
    day_iso = now_ist.date().isoformat()
    holidays, specials = _nse_calendar_sets()
    is_special = day_iso in specials
    if not is_special:
        if now_ist.weekday() >= 5:
            return False, f"weekend ({now_ist.strftime('%A')})"
        if day_iso in holidays:
            return False, f"exchange_holiday ({day_iso})"
    open_dt = datetime.combine(now_ist.date(), dtime(9, 15), tzinfo=IST) - timedelta(minutes=pad_before_min)
    close_dt = datetime.combine(now_ist.date(), dtime(15, 30), tzinfo=IST) + timedelta(minutes=pad_after_min)
    if now_ist < open_dt:
        return False, f"before_window ({now_ist.strftime('%H:%M')} IST < {open_dt.strftime('%H:%M')} IST)"
    if now_ist > close_dt:
        return False, f"after_cutoff ({now_ist.strftime('%H:%M')} IST > {close_dt.strftime('%H:%M')} IST)"
    return True, "special_session" if is_special else "regular_session"


def scheduled_market_window_status(now_utc: datetime | None = None) -> tuple[bool, bool, str]:
    normal, _ = market_window_status(now_utc)
    extended, reason = market_window_status(now_utc, pad_after_min=90)
    return extended, extended and not normal, reason


def is_nse_market_window(now_utc: datetime | None = None, *, pad_before_min: int = 15, pad_after_min: int = 15) -> bool:
    """Return True during Mon–Fri (or regular special session) NSE hours (09:15–15:30 IST) excluding holidays."""
    return market_window_status(now_utc, pad_before_min=pad_before_min, pad_after_min=pad_after_min)[0]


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
) -> tuple[list[str], str, dict[str, float]]:
    """Load NSE symbol universe from radar JSON (indices prepended)."""
    data: dict[str, Any] = {}
    if radar_file:
        data = json.loads(Path(radar_file).read_text(encoding="utf-8"))
    else:
        req = urllib.request.Request(radar_url, headers={"User-Agent": USER_AGENT})
        last_exc: Exception | None = None
        for attempt in range(2):
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                last_exc = None
                break
            except (urllib.error.URLError, http.client.HTTPException, TimeoutError, json.JSONDecodeError, OSError) as exc:
                last_exc = exc
                if attempt == 0:
                    time.sleep(0.8)
        if last_exc is not None:
            raise last_exc

    seen: set[str] = set()
    ordered: list[str] = []

    for idx_sym, _ in INDICES:
        seen.add(idx_sym)
        ordered.append(idx_sym)

    # Pull equities in descending turnover/RS order when metrics exist so even a
    # partial run interrupted by Yahoo 429 prioritizes the most liquid names.
    metrics = data.get("metrics") or []
    eod_closes: dict[str, float] = {}
    if metrics and isinstance(metrics[0], dict):
        metrics = sorted(
            metrics,
            key=lambda m: float(m.get("turn") or 0) if _finite(m.get("turn")) is not None else 0.0,
            reverse=True,
        )
        raw_syms = []
        for m in metrics:
            sym_raw = str(m.get("symbol") or "")
            raw_syms.append(sym_raw)
            cs = canonical_symbol(sym_raw)
            cl = _finite(m.get("close"))
            if cs and cl is not None and cl > 0:
                eod_closes[cs] = cl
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

    return ordered, str(data.get("latest") or ""), eod_closes


def filter_eod_mismatches(
    quotes: dict[str, list[Any]],
    eod_closes: dict[str, float],
    *,
    max_ratio: float = 5.0,
) -> tuple[dict[str, list[Any]], list[dict[str, Any]]]:
    """Drop Yahoo symbol-collision outliers (e.g. NV20.NS returning index 12,341 vs ETF ₹14.52)."""
    if not eod_closes:
        return quotes, []
    kept: dict[str, list[Any]] = {}
    dropped: list[dict[str, Any]] = []
    for sym, rec in quotes.items():
        ref = eod_closes.get(sym)
        price = _finite(rec[0]) if rec else None
        if ref and ref > 0 and price and price > 0:
            ratio = price / ref
            if ratio >= max_ratio or ratio <= (1.0 / max_ratio):
                dropped.append({"symbol": sym, "yahoo": price, "eod": ref})
                continue
        kept[sym] = rec
    return kept, dropped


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
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, json.JSONDecodeError, OSError, AttributeError) as exc:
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


def parse_index_history_series(payload: dict[str, Any]) -> list[tuple[str, float, float | None]]:
    """Extract sorted `(YYYY-MM-DD, close, high)` daily bars from Yahoo v8 chart JSON."""
    results = ((payload or {}).get("chart") or {}).get("result") or []
    if not results:
        return []
    node = results[0] or {}
    timestamps = node.get("timestamp") or []
    quote = (((node.get("indicators") or {}).get("quote") or [{}])[0]) or {}
    closes = quote.get("close") or []
    highs = quote.get("high") or []
    by_date: dict[str, tuple[float, float | None]] = {}
    for i, ts in enumerate(timestamps):
        c = _finite(closes[i]) if i < len(closes) else None
        if c is None or c <= 0:
            continue
        t = _finite(ts)
        if t is None or t <= 0:
            continue
        h = _finite(highs[i]) if i < len(highs) else None
        if h is not None and h <= 0:
            h = None
        day = datetime.fromtimestamp(int(t), tz=timezone.utc).astimezone(IST).strftime("%Y-%m-%d")
        by_date[day] = (c, h)
    return [(d, vals[0], vals[1]) for d, vals in sorted(by_date.items())]


def _sma(values: list[float], period: int) -> float | None:
    if len(values) < period or period <= 0:
        return None
    return sum(values[-period:]) / period


def _pct_rank(values: list[float], current: float) -> float | None:
    if not values:
        return None
    le = sum(1 for v in values if v <= current)
    return round((le / len(values)) * 100.0, 1)


def summarize_nifty500(bars: list[tuple[str, float, float | None]]) -> dict[str, Any] | None:
    """Summarize ^CRSLDX daily history into transparent trend metrics."""
    if len(bars) < 20:
        return None
    closes = [b[1] for b in bars]
    last_date, last_close = bars[-1][0], closes[-1]
    sma20 = _sma(closes, 20)
    sma50 = _sma(closes, 50)
    sma200 = _sma(closes, 200)
    vs50 = round(((last_close / sma50) - 1.0) * 100.0, 2) if sma50 and sma50 > 0 else None
    vs200 = round(((last_close / sma200) - 1.0) * 100.0, 2) if sma200 and sma200 > 0 else None
    ret21 = round(((last_close / closes[-22]) - 1.0) * 100.0, 2) if len(closes) >= 22 and closes[-22] > 0 else None
    ret63 = round(((last_close / closes[-64]) - 1.0) * 100.0, 2) if len(closes) >= 64 and closes[-64] > 0 else None
    win252 = bars[-252:]
    hi252 = max((b[2] if b[2] and b[2] >= b[1] else b[1]) for b in win252)
    off52 = round(((last_close / hi252) - 1.0) * 100.0, 2) if hi252 > 0 else None
    if sma50 is not None and sma200 is not None:
        if last_close >= sma50 and last_close >= sma200:
            trend = "Above 50 & 200 DMA"
        elif last_close < sma50 and last_close >= sma200:
            trend = "Below 50 / Above 200 DMA"
        elif last_close >= sma50 and last_close < sma200:
            trend = "Above 50 / Below 200 DMA"
        else:
            trend = "Below 50 & 200 DMA"
    elif sma50 is not None:
        trend = "Above 50 DMA" if last_close >= sma50 else "Below 50 DMA"
    else:
        trend = "Insufficient history"
    return {
        "symbol": "^CRSLDX",
        "asOf": last_date,
        "bars": len(bars),
        "last": round(last_close, 2),
        "sma20": _round(sma20, 2),
        "sma50": _round(sma50, 2),
        "sma200": _round(sma200, 2),
        "vsSma50Pct": vs50,
        "vsSma200Pct": vs200,
        "ret21Pct": ret21,
        "ret63Pct": ret63,
        "off52whPct": off52,
        "trend": trend,
    }


def summarize_india_vix(bars: list[tuple[str, float, float | None]]) -> dict[str, Any] | None:
    """Summarize ^INDIAVIX daily history into level, volatility band & percentile ranks."""
    if len(bars) < 20:
        return None
    closes = [b[1] for b in bars]
    last_date, last_val = bars[-1][0], closes[-1]
    sma20 = _sma(closes, 20)
    win1y = closes[-252:]
    if last_val < 13.0:
        band = "Low"
    elif last_val < 18.0:
        band = "Normal"
    elif last_val < 24.0:
        band = "Elevated"
    else:
        band = "Stress"
    return {
        "symbol": "^INDIAVIX",
        "asOf": last_date,
        "bars": len(bars),
        "last": round(last_val, 3),
        "sma20": _round(sma20, 3),
        "pctRank1y": _pct_rank(win1y, last_val),
        "pctRank2y": _pct_rank(closes, last_val),
        "low1y": round(min(win1y), 3),
        "high1y": round(max(win1y), 3),
        "band": band,
    }


def should_refresh_regime_context(
    previous: dict[str, Any] | None,
    session_date: str,
    now_utc: datetime | None = None,
) -> bool:
    ctx = (previous or {}).get("regimeContext")
    if not isinstance(ctx, dict) or not ctx.get("nifty500") or not ctx.get("indiaVix"):
        return True
    prev_as_of = str((ctx.get("nifty500") or {}).get("asOf") or "")
    fetched_raw = str(ctx.get("fetchedAt") or "")
    if not fetched_raw or (session_date and prev_as_of < session_date):
        return True
    try:
        prev_dt = datetime.fromisoformat(fetched_raw.replace("Z", "+00:00"))
    except ValueError:
        return True
    if prev_dt.tzinfo is None:
        prev_dt = prev_dt.replace(tzinfo=timezone.utc)
    now = now_utc or datetime.now(timezone.utc)
    return (now - prev_dt) >= timedelta(hours=REGIME_CONTEXT_TTL_HOURS)


def _fetch_chart_2y(symbol: str, *, timeout: float, max_retries: int) -> list[tuple[str, float, float | None]]:
    encoded = urllib.parse.quote(symbol, safe="")
    for attempt in range(max_retries + 1):
        host = CHART_HOSTS[attempt % len(CHART_HOSTS)]
        url = f"{host}/{encoded}?range=2y&interval=1d"
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            bars = parse_index_history_series(payload)
            if bars:
                return bars
        except urllib.error.HTTPError as exc:
            if exc.code not in RETRY_CODES or attempt >= max_retries:
                sys.stderr.write(f"WARN: regime context {symbol} HTTP {exc.code}\n")
                break
            time.sleep(1.5 * (attempt + 1))
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, json.JSONDecodeError, OSError, AttributeError) as exc:
            if attempt >= max_retries:
                sys.stderr.write(f"WARN: regime context {symbol} failed: {exc}\n")
                break
            time.sleep(1.5 * (attempt + 1))
    return []


def fetch_regime_context(
    previous: dict[str, Any] | None,
    session_date: str,
    *,
    timeout: float = 12.0,
    max_retries: int = 1,
    now_utc: datetime | None = None,
) -> dict[str, Any] | None:
    """Fetch 2Y daily Nifty 500 + India VIX context (throttled to 6h TTL per session)."""
    prev_ctx = (previous or {}).get("regimeContext")
    now = now_utc or datetime.now(timezone.utc)
    if not should_refresh_regime_context(previous, session_date, now):
        return prev_ctx if isinstance(prev_ctx, dict) else None
    n500 = summarize_nifty500(_fetch_chart_2y("^CRSLDX", timeout=timeout, max_retries=max_retries))
    vix = summarize_india_vix(_fetch_chart_2y("^INDIAVIX", timeout=timeout, max_retries=max_retries))
    if not n500 and not vix:
        return prev_ctx if isinstance(prev_ctx, dict) else None
    return {
        "source": "yahoo-chart-2y",
        "fetchedAt": now.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "nifty500": n500 or (prev_ctx.get("nifty500") if isinstance(prev_ctx, dict) else None),
        "indiaVix": vix or (prev_ctx.get("indiaVix") if isinstance(prev_ctx, dict) else None),
    }


def _merge_quote_map(
    prev_map: dict[str, list[Any]],
    new_map: dict[str, list[Any]],
    max_ts_sec: int,
) -> tuple[dict[str, list[Any]], int, int, int]:
    merged: dict[str, list[Any]] = dict(prev_map)
    newer_accepted = 0
    older_skipped = 0
    rejected_future = 0
    for sym, rec in new_map.items():
        if not isinstance(rec, list) or len(rec) < 7:
            continue
        ts = _finite(rec[6])
        if ts is not None and ts > max_ts_sec:
            rejected_future += 1
            continue
        prev_rec = merged.get(sym)
        prev_ts = _finite(prev_rec[6]) if isinstance(prev_rec, list) and len(prev_rec) >= 7 else None
        if prev_ts is not None and ts is not None:
            if ts < prev_ts:
                older_skipped += 1
                continue
            if ts == prev_ts:
                continue
        elif prev_rec is not None and ts is None:
            older_skipped += 1
            continue
        merged[sym] = rec
        newer_accepted += 1
    return merged, newer_accepted, older_skipped, rejected_future


def _max_observation_iso(indices: dict[str, list[Any]], quotes: dict[str, list[Any]]) -> str:
    timestamps = [
        int(rec[6])
        for rec in (*indices.values(), *quotes.values())
        if isinstance(rec, list) and len(rec) >= 7 and isinstance(rec[6], (int, float)) and rec[6] > 0
    ]
    if not timestamps:
        return ""
    return datetime.fromtimestamp(max(timestamps), tz=timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def merge_snapshots(
    previous: dict[str, Any] | None,
    new_indices: dict[str, list[Any]],
    new_quotes: dict[str, list[Any]],
    *,
    requested_count: int,
    failed_batches: int,
    total_batches: int,
    eod_latest: str = "",
    regime_context: dict[str, Any] | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Merge fresh quotes over prior snapshot without fabricating or redating timestamps."""
    now = now_utc or datetime.now(timezone.utc)
    now_iso = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    max_ts_sec = int(now.timestamp()) + 120
    prev_indices: dict[str, list[Any]] = dict((previous or {}).get("indices") or {})
    prev_quotes: dict[str, list[Any]] = dict((previous or {}).get("quotes") or {})
    merged_indices, idx_newer, idx_older, idx_future = _merge_quote_map(prev_indices, new_indices, max_ts_sec)
    merged_quotes, q_newer, q_older, q_future = _merge_quote_map(prev_quotes, new_quotes, max_ts_sec)
    newer_accepted = idx_newer + q_newer
    older_skipped = idx_older + q_older
    rejected_future = idx_future + q_future
    raw_updated = len(new_indices) + len(new_quotes)
    if raw_updated == 0 and failed_batches > 0:
        outcome = "provider_failed"
    elif newer_accepted == 0:
        outcome = "no_newer_rows"
    elif failed_batches > 0:
        outcome = "partial"
    else:
        outcome = "published"
    last_obs_at = _max_observation_iso(merged_indices, merged_quotes)
    prev_fetched = str((previous or {}).get("fetchedAt") or "")
    # Never advance fetchedAt when zero newer quote observations were accepted.
    fetched_at = now_iso if newer_accepted > 0 else (prev_fetched or last_obs_at or now_iso)
    session_date = derive_session_date(
        merged_indices,
        merged_quotes,
        fallback=str((previous or {}).get("sessionDate") or eod_latest or ""),
    )
    resolved_ctx = regime_context if isinstance(regime_context, dict) else (previous or {}).get("regimeContext")
    out: dict[str, Any] = {
        "schema": SCHEMA,
        "source": "yahoo-spark",
        "delayedMinutes": "delayed",
        "delayCaveat": "Delayed Yahoo Finance Spark feed; GitHub Actions cron sweeps are best-effort and may lag substantially.",
        "outcome": outcome,
        "lastAttemptAt": now_iso,
        "lastObservationAt": last_obs_at,
        "fetchedAt": fetched_at,
        "marketOpen": is_nse_cash_open(now),
        "sessionDate": session_date,
        "eodLatest": eod_latest or str((previous or {}).get("eodLatest") or ""),
        "requestedCount": requested_count,
        "updatedCount": raw_updated,
        "newerAcceptedCount": newer_accepted,
        "olderSkippedCount": older_skipped,
        "rejectedFutureCount": rejected_future,
        "totalCount": len(merged_indices) + len(merged_quotes),
        "failedBatches": failed_batches,
        "totalBatches": total_batches,
        "indices": dict(sorted(merged_indices.items())),
        "quotes": dict(sorted(merged_quotes.items())),
    }
    if isinstance(resolved_ctx, dict):
        out["regimeContext"] = resolved_ctx
    return out


def _write_summary(summary_path: str, payload: dict[str, Any]) -> None:
    if not summary_path:
        return
    p = Path(summary_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch delayed Yahoo Finance Spark quotes for NSE.")
    parser.add_argument("--radar-url", default=DEFAULT_RADAR_URL)
    parser.add_argument("--radar-file", default="")
    parser.add_argument("--previous", default="")
    parser.add_argument("--output", required=True)
    parser.add_argument("--summary-json", default="", help="Optional JSON outcome summary file.")
    parser.add_argument("--limit", type=int, default=0, help="Limit equity count (0 = full universe).")
    parser.add_argument("--batch-size", type=int, default=20)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--delay", type=float, default=0.35)
    parser.add_argument("--timeout", type=float, default=12.0)
    parser.add_argument("--max-retries", type=int, default=2)
    parser.add_argument("--max-consecutive-failures", type=int, default=6)
    parser.add_argument("--only-if-market-hours", action="store_true")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--skip-regime-context", action="store_true")
    parser.add_argument("--fail-on-provider-error", action="store_true", help="Exit 1 when outcome is provider_failed even if a prior snapshot exists.")
    args = parser.parse_args(argv)

    now_utc = datetime.now(timezone.utc)
    if args.only_if_market_hours and not args.force:
        in_win, reason = market_window_status(now_utc)
        if not in_win:
            print(f"SKIP (outside_session): {reason}")
            _write_summary(args.summary_json, {
                "outcome": "outside_session",
                "reason": reason,
                "lastAttemptAt": now_utc.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "lastObservationAt": "",
                "newerAcceptedCount": 0,
                "olderSkippedCount": 0,
                "rejectedFutureCount": 0,
            })
            return 0

    symbols, eod_latest, eod_closes = load_symbols(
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
            try:
                idx, q, ok = done_future.result()
            except Exception as exc:
                sys.stderr.write(f"WARN: batch worker crashed: {exc}\n")
                idx, q, ok = {}, {}, False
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

    new_quotes, dropped = filter_eod_mismatches(new_quotes, eod_closes)
    if dropped:
        sys.stderr.write(
            f"WARN: dropped {len(dropped)} Yahoo symbol-collision mismatch(es): {dropped[:10]}\n"
        )
    if previous and isinstance(previous.get("quotes"), dict):
        prev_kept, prev_dropped = filter_eod_mismatches(previous["quotes"], eod_closes)
        if prev_dropped:
            previous = {**previous, "quotes": prev_kept}

    updated = len(new_indices) + len(new_quotes)
    if updated == 0 and previous is None:
        _write_summary(args.summary_json, {
            "outcome": "provider_failed",
            "reason": "zero_quotes_fetched",
            "lastAttemptAt": now_utc.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "lastObservationAt": "",
            "newerAcceptedCount": 0,
            "olderSkippedCount": 0,
            "rejectedFutureCount": 0,
            "failedBatches": failed_batches,
        })
        sys.stderr.write("ERROR: zero quotes fetched and no previous snapshot available.\n")
        return 1

    preview_session = derive_session_date(
        {**((previous or {}).get("indices") or {}), **new_indices},
        {**((previous or {}).get("quotes") or {}), **new_quotes},
        fallback=str((previous or {}).get("sessionDate") or eod_latest or ""),
    )
    regime_context = None
    if not args.skip_regime_context:
        regime_context = fetch_regime_context(
            previous,
            preview_session,
            timeout=args.timeout,
            max_retries=max(0, min(1, args.max_retries)),
        )

    snapshot = merge_snapshots(
        previous,
        new_indices,
        new_quotes,
        requested_count=len(symbols),
        failed_batches=failed_batches,
        total_batches=len(batches),
        eod_latest=eod_latest,
        regime_context=regime_context,
        now_utc=now_utc,
    )
    if dropped:
        snapshot["droppedMismatches"] = dropped[:25]
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(snapshot, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp_path.replace(out_path)
    _write_summary(args.summary_json, {
        "outcome": snapshot["outcome"],
        "lastAttemptAt": snapshot["lastAttemptAt"],
        "lastObservationAt": snapshot["lastObservationAt"],
        "fetchedAt": snapshot["fetchedAt"],
        "newerAcceptedCount": snapshot["newerAcceptedCount"],
        "olderSkippedCount": snapshot["olderSkippedCount"],
        "rejectedFutureCount": snapshot["rejectedFutureCount"],
        "failedBatches": failed_batches,
        "totalBatches": len(batches),
        "droppedMismatchCount": len(dropped),
    })
    ctx_note = "yes" if snapshot.get("regimeContext") else "no"
    print(
        f"Wrote {out_path} ({out_path.stat().st_size:,} bytes): "
        f"outcome={snapshot['outcome']}, newer={snapshot['newerAcceptedCount']}, "
        f"updated={snapshot['updatedCount']}, total={snapshot['totalCount']}, "
        f"indices={len(snapshot['indices'])}, dropped={len(dropped)}, "
        f"failedBatches={failed_batches}/{len(batches)}, session={snapshot['sessionDate']}, regimeContext={ctx_note}"
    )
    if args.fail_on_provider_error and snapshot["outcome"] == "provider_failed":
        sys.stderr.write("ERROR: provider_failed (--fail-on-provider-error enabled); prior snapshot preserved.\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
