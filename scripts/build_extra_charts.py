#!/usr/bin/env python3
"""Build lazy-loaded OHLCV charts for active NSE symbols excluded from radar.json.

Main radar.json keeps a strict >=274-session EQ history floor so RS percentiles,
moving-average breadth, and scanner signals stay statistically clean. Newly listed
IPOs (such as INCRDFIN), short-history stocks, and deal/ownership symbols in BE/SM/ST
series still deserve real candlestick charts when clicked anywhere in T1.

Reads only the already checked-out GitHub market mirror directory (zero network calls).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import adjust_eod  # noqa: E402

FIELDS = ("SYMBOL", "SERIES", "DATE1", "OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE", "CLOSE_PRICE", "TTL_TRD_QNTY")
MAX_HISTORY = 300
SCAN_SESSIONS = 274
BAD_SYMBOLS = {"__PROTO__", "CONSTRUCTOR", "PROTOTYPE", ".", ".."}
SERIES_PRIORITY = ("EQ", "BE", "SM", "ST")
SYM_RE = re.compile(r"^[A-Z0-9&_.-]{1,40}$")


def _safe_float(raw: Any) -> float | None:
    try:
        v = float(str(raw or "").replace(",", "").strip())
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _read_extra_rows(raw_bytes: bytes, expected_date: str, *, include_series: set[str], extra_watch: set[str], radar_syms: set[str]) -> dict[str, tuple[str, list[Any], float | None]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        return {}
    reader.fieldnames = [name.strip().lstrip("\ufeff") for name in reader.fieldnames]
    if not set(FIELDS).issubset(set(reader.fieldnames)):
        return {}

    out: dict[str, tuple[str, list[Any], float | None]] = {}
    rank = {s: i for i, s in enumerate(SERIES_PRIORITY)}
    for row in reader:
        sym = (row.get("SYMBOL") or "").strip().upper()
        if not sym or sym in radar_syms or sym in BAD_SYMBOLS or not SYM_RE.fullmatch(sym):
            continue
        ser = (row.get("SERIES") or "").strip().upper()
        if ser not in include_series:
            continue
        # Keep every EQ row not in radar; keep BE/SM/ST only when referenced by deals/ownership.
        if ser != "EQ" and sym not in extra_watch:
            continue
        raw_date = (row.get("DATE1") or "").strip()
        try:
            day = dt.datetime.strptime(raw_date, "%d-%b-%Y").date().isoformat()
        except ValueError:
            continue
        if day != expected_date:
            continue
        o = _safe_float(row.get("OPEN_PRICE"))
        h = _safe_float(row.get("HIGH_PRICE"))
        l = _safe_float(row.get("LOW_PRICE"))
        c = _safe_float(row.get("CLOSE_PRICE"))
        v = _safe_float(row.get("TTL_TRD_QNTY"))
        if o is None or h is None or l is None or c is None or v is None:
            continue
        if min(o, h, l, c) <= 0 or l > min(o, c) or h < max(o, c) or v < 0:
            continue
        prev = _safe_float(row.get("PREV_CLOSE"))
        if prev is not None and prev <= 0:
            prev = None
        existing = out.get(sym)
        if existing and rank.get(existing[0], 99) <= rank.get(ser, 99):
            continue
        out[sym] = (ser, [expected_date, round(o, 4), round(h, 4), round(l, 4), round(c, 4), int(round(v))], prev)
    return out


def _collect_watch_symbols(deals_path: Path | None, ownership_path: Path | None) -> set[str]:
    watch: set[str] = set()
    if deals_path and deals_path.is_file():
        try:
            d = json.loads(deals_path.read_text(encoding="utf-8"))
            for row in d.get("rows") or []:
                s = str(row.get("symbol") or "").strip().upper()
                if s and not s.startswith("BSE:") and SYM_RE.fullmatch(s):
                    watch.add(s)
        except (OSError, ValueError, TypeError):
            pass
    if ownership_path and ownership_path.is_file():
        try:
            o = json.loads(ownership_path.read_text(encoding="utf-8"))
            for s in (o.get("h") or {}).keys():
                sym = str(s or "").strip().upper()
                if sym and SYM_RE.fullmatch(sym):
                    watch.add(sym)
        except (OSError, ValueError, TypeError):
            pass
    return watch


def listing_fields(record: dict[str, Any], session_dates: list[str], bars: list[list[Any]]) -> dict[str, Any]:
    """Chart availability alone cannot establish a recent NSE listing."""
    date = record.get("listingDate") or ""
    latest = session_dates[-1]
    try:
        valid = dt.date.fromisoformat(date).isoformat() == date and date <= latest
    except (TypeError, ValueError):
        valid = False
    # At the start of the 274th trading day the issue is no longer new,
    # even if it traded infrequently or changed series.
    recent = (valid and len(bars) < SCAN_SESSIONS and bars[-1][0] == latest
              and date >= session_dates[-(SCAN_SESSIONS - 1):][0])
    return {
        "name": str(record.get("companyName") or "").strip()[:160],
        "listingDate": date if valid else None,
        "newListing": recent,
    }


def build(
    repo_dir: Path,
    radar_path: Path,
    out_dir: Path,
    *,
    deals_path: Path | None = None,
    ownership_path: Path | None = None,
) -> dict[str, Any]:
    radar = json.loads(radar_path.read_text(encoding="utf-8"))
    latest = str(radar.get("latest") or "")
    if not re.fullmatch(r"20\d\d-\d\d-\d\d", latest):
        raise ValueError(f"Invalid radar latest date: {latest}")
    radar_syms = {str(x.get("symbol") or "").strip().upper() for x in (radar.get("metrics") or []) if isinstance(x, dict)}

    bhav_dir = repo_dir / "bhav"
    index = json.loads((bhav_dir / "index.json").read_text(encoding="utf-8"))
    dates = sorted({d for d in (index.get("dates") or []) if re.fullmatch(r"20\d\d-\d\d-\d\d", d) and d <= latest})
    selected = dates[-MAX_HISTORY:]
    if not selected or selected[-1] != latest:
        # Ensure latest is included even if index ordering lags.
        csv_latest = bhav_dir / f"sec_bhavdata_full_{latest[8:10]}{latest[5:7]}{latest[:4]}.csv"
        if not csv_latest.is_file():
            raise ValueError(f"Latest bhavcopy missing for {latest}")
        if latest not in selected:
            selected.append(latest)

    listing_path = out_dir.parent / "data" / "listing-dates.json"
    listings = json.loads(listing_path.read_text(encoding="utf-8")).get("records", {}) if listing_path.is_file() else {}
    watch = _collect_watch_symbols(deals_path, ownership_path)
    include_series = set(SERIES_PRIORITY)

    histories: dict[str, list[list[Any]]] = {}
    series_by_sym: dict[str, str] = {}
    prev_close_by_sym: dict[str, float | None] = {}
    eq_sessions: dict[str, int] = {}

    for day in selected:
        p = bhav_dir / f"sec_bhavdata_full_{day[8:10]}{day[5:7]}{day[:4]}.csv"
        if not p.is_file():
            continue
        day_rows = _read_extra_rows(
            p.read_bytes(),
            day,
            include_series=include_series,
            extra_watch=watch,
            radar_syms=radar_syms,
        )
        for sym, (ser, bar, prev) in day_rows.items():
            # The display series is the most recent one, not the best ever seen.
            series_by_sym[sym] = ser
            if ser == "EQ":
                eq_sessions[sym] = eq_sessions.get(sym, 0) + 1
            histories.setdefault(sym, []).append(bar)
            if day == latest:
                prev_close_by_sym[sym] = prev

    # Keep symbols traded on `latest`, OR recently active watchlisted symbols (within last 25 sessions).
    recent_cutoff = selected[-25] if len(selected) >= 25 else selected[0]
    filtered: dict[str, list[list[Any]]] = {}
    for sym, bars in histories.items():
        bars.sort(key=lambda r: r[0])
        # Deduplicate dates defensively.
        dedup: list[list[Any]] = []
        seen_d: set[str] = set()
        for r in bars:
            if r[0] not in seen_d:
                dedup.append(r)
                seen_d.add(r[0])
        dedup = dedup[-MAX_HISTORY:]
        if not dedup:
            continue
        last_d = dedup[-1][0]
        if last_d == latest or (sym in watch and last_d >= recent_cutoff):
            filtered[sym] = dedup

    # Optionally apply split/bonus/consolidation adjustments from pinned corpactions.csv.
    adjusted_map: dict[str, list[list[Any]]] = filtered
    unresolved_syms: set[str] = set()
    ca_applied = False
    corpactions = repo_dir / "meta" / "corpactions.csv"
    if corpactions.is_file() and filtered:
        try:
            commit = subprocess.check_output(["git", "-C", str(repo_dir), "rev-parse", "HEAD"], text=True, timeout=10).strip()
            if re.fullmatch(r"[0-9a-f]{40}", commit):
                records, source_info = adjust_eod.load_published_actions(str(corpactions), commit)
                adj_payload = adjust_eod.adjust({"adjusted": False, "data": filtered}, records, source_info)
                adjusted_map = adj_payload["data"]
                unresolved_events = (adj_payload.get("adjustment_provenance") or {}).get("unresolved_events") or []
                unresolved_syms = {
                    str(ev.get("symbol") or "").strip().upper()
                    for ev in unresolved_events if isinstance(ev, dict) and ev.get("symbol")
                }
                ca_applied = True
        except Exception as exc:  # pragma: no cover
            print(f"WARNING: extra-chart corporate-action adjustment skipped: {exc}", file=sys.stderr)

    charts_dir = out_dir / "extra-charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    written_files: set[str] = set()

    symbols_meta: dict[str, dict[str, Any]] = {}
    digest = hashlib.sha256()
    for sym in sorted(adjusted_map.keys()):
        written_files.add(f"{sym}.json")
        bars = adjusted_map[sym]
        ser = series_by_sym.get(sym, "EQ")
        is_adj = bool(ca_applied and sym not in unresolved_syms and ser in ("EQ", "BE"))
        close = float(bars[-1][4])
        prev = float(bars[-2][4]) if len(bars) >= 2 else prev_close_by_sym.get(sym)
        chg = round((close / prev - 1.0) * 100.0, 2) if isinstance(prev, (int, float)) and prev > 0 else None
        payload_bytes = json.dumps(bars, separators=(",", ":")).encode("utf-8")
        target = charts_dir / f"{sym}.json"
        tmp = target.with_suffix(".json.tmp")
        tmp.write_bytes(payload_bytes)
        tmp.replace(target)
        digest.update(sym.encode("utf-8"))
        digest.update(str(len(bars)).encode("utf-8"))
        digest.update(str(bars[-1][0]).encode("utf-8"))
        digest.update(str(round(close, 4)).encode("utf-8"))

        listing = listing_fields(listings.get(sym, {}), selected, bars)
        digest.update(json.dumps(listing, sort_keys=True).encode("utf-8"))
        symbols_meta[sym] = {
            **listing,
            "excluded": sym in unresolved_syms,
            "eqSessions": eq_sessions.get(sym, 0),
            "n": len(bars),
            "first": bars[0][0],
            "last": bars[-1][0],
            "close": round(close, 4),
            "prev": round(prev, 4) if isinstance(prev, (int, float)) and prev > 0 else None,
            "chg": chg,
            "vol": int(bars[-1][5]),
            "series": ser,
            "adjusted": is_adj,
        }

    index_payload = {
        "schema": 1,
        "version": digest.hexdigest()[:20],
        "latest": latest,
        "generatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(symbols_meta),
        "symbols": symbols_meta,
    }
    index_bytes = json.dumps(index_payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(index_bytes) > 2_500_000:
        raise ValueError(f"extra-index.json exceeded 2.5 MB budget ({len(index_bytes)} bytes)")
    idx_out = out_dir / "extra-index.json"
    idx_tmp = idx_out.with_suffix(".json.tmp")
    idx_tmp.write_bytes(index_bytes)
    idx_tmp.replace(idx_out)
    for old_f in charts_dir.glob("*.json"):
        if old_f.name not in written_files:
            old_f.unlink()
    print(f"Built extra charts: {len(symbols_meta)} symbols (latest={latest}, index={len(index_bytes)} bytes, ca_applied={ca_applied})")
    return index_payload


def main() -> int:
    ap = argparse.ArgumentParser(description="Build lazy-loaded charts for newly listed / short-history NSE stocks.")
    ap.add_argument("repo_dir", type=Path, help="Checked-out market-data mirror directory containing bhav/")
    ap.add_argument("radar_json", type=Path, help="Path to built _site/eod/radar.json")
    ap.add_argument("out_dir", type=Path, help="Output directory (e.g. _site/eod)")
    ap.add_argument("--deals", type=Path, default=None, help="Optional live-deals.json path")
    ap.add_argument("--ownership", type=Path, default=None, help="Optional fii-ownership.json path")
    args = ap.parse_args()
    build(args.repo_dir, args.radar_json, args.out_dir, deals_path=args.deals, ownership_path=args.ownership)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
