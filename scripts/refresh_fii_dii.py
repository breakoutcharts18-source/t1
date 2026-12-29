#!/usr/bin/env python3
"""Refresh NSE daily FII/FPI and DII cash-market activity with licensed history backfill."""
from __future__ import annotations
import datetime as dt
import json
import math
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
HF_DATASET = "tietiy/nse-fii-dii-daily"
HF_DATASET_URL = "https://huggingface.co/datasets/tietiy/nse-fii-dii-daily"
HF_ROWS_API = "https://datasets-server.huggingface.co/rows"
HF_LICENSE = "CC BY 4.0"


def _safe_hf_rows_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        return (p.scheme == "https" and p.hostname == "datasets-server.huggingface.co"
                and not p.username and not p.password and not p.port and not p.fragment
                and p.path == "/rows")
    except (TypeError, ValueError):
        return False


def _iso_date(value: Any) -> str:
    if isinstance(value, dt.date):
        return value.isoformat()
    raw = str(value or "").strip()
    if len(raw) >= 10 and raw[4:5] == "-" and raw[7:8] == "-":
        try:
            return dt.date.fromisoformat(raw[:10]).isoformat()
        except ValueError:
            pass
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError("Unrecognized NSE FII/DII date")


def _number(value: Any) -> float:
    result = float(str(value).replace(",", "").strip())
    if not math.isfinite(result):
        raise ValueError("Non-finite NSE FII/DII value")
    return round(result, 2)


def _optional_number(value: Any) -> float | None:
    if value is None or str(value).strip() == "":
        return None
    return _number(value)


def parse_activity(records: Any) -> dict[str, Any]:
    """Parse the current NSE nselib DataFrame; require one FII/FPI and one DII row."""
    if hasattr(records, "to_dict"):
        records = records.to_dict(orient="records")
    if not isinstance(records, list) or not records:
        raise ValueError("NSE FII/DII activity returned no rows")
    required = {"buyValue", "sellValue", "netValue", "category", "date"}
    rows = []
    for raw in records:
        if not isinstance(raw, dict) or not required.issubset(raw):
            raise ValueError("Unexpected NSE FII/DII schema")
        category = str(raw["category"]).strip().upper()
        if category not in ("FII/FPI", "DII"):
            continue
        rows.append((category, _iso_date(raw["date"]), _number(raw["buyValue"]),
                     _number(raw["sellValue"]), _number(raw["netValue"])))
    fii = [r for r in rows if r[0] == "FII/FPI"]
    dii = [r for r in rows if r[0] == "DII"]
    if len(fii) != 1 or len(dii) != 1 or fii[0][1] != dii[0][1]:
        raise ValueError("NSE FII/FPI and DII rows missing, duplicated, or date-mismatched")
    date = fii[0][1]
    return {
        "date": date,
        "fii_buy_cr": fii[0][2], "fii_sell_cr": fii[0][3], "fii_net_cr": fii[0][4],
        "dii_buy_cr": dii[0][2], "dii_sell_cr": dii[0][3], "dii_net_cr": dii[0][4],
        "source": "NSE direct via nselib",
    }


def fetch_hf_history(timeout: int = 25) -> list[dict[str, Any]]:
    """Read the CC BY 4.0 historical mirror through the Hugging Face dataset viewer API."""
    records: list[dict[str, Any]] = []
    offset = 0
    total: int | None = None
    page_size = 100
    while total is None or offset < total:
        query = urllib.parse.urlencode({
            "dataset": HF_DATASET, "config": "default", "split": "train",
            "offset": offset, "length": page_size,
        })
        request = urllib.request.Request(
            HF_ROWS_API + "?" + query,
            headers={"User-Agent": "T1-market-data/1.0", "Accept": "application/json"},
        )
        if not _safe_hf_rows_url(request.full_url):
            raise ValueError("Hugging Face rows URL is not allow-listed")
        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                raise ValueError("Hugging Face rows API redirected unexpectedly")
        opener = urllib.request.build_opener(_NoRedirect())
        with opener.open(request, timeout=timeout) as response:
            final_url = response.geturl() if hasattr(response, "geturl") else request.full_url
            if not _safe_hf_rows_url(final_url):
                raise ValueError("Hugging Face rows API redirected outside its approved host")
            raw = response.read(4_000_001)
        if len(raw) > 4_000_000:
            raise ValueError("Hugging Face rows response exceeds 4 MB")
        payload = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(payload, dict) or not isinstance(payload.get("rows"), list):
            raise ValueError("Unexpected Hugging Face FII/DII rows response")
        if total is None:
            total = int(payload.get("num_rows_total") or 0)
            if total <= 0 or total > 10000:
                raise ValueError("Invalid Hugging Face FII/DII row count")
        page = payload["rows"]
        if not page:
            break
        for item in page:
            row = item.get("row") if isinstance(item, dict) else None
            if isinstance(row, dict):
                records.append(row)
        offset += len(page)
        if offset >= total:
            break
    if not records:
        raise ValueError("Hugging Face FII/DII archive returned no rows")
    return records


def parse_history_rows(records: Any) -> list[dict[str, Any]]:
    """Normalize the licensed mirror's per-institution rows into paired dated sessions."""
    if not isinstance(records, list):
        raise ValueError("Historical FII/DII rows must be a list")
    grouped: dict[str, dict[str, dict[str, Any]]] = {}
    for raw in records:
        if not isinstance(raw, dict):
            continue
        try:
            day = _iso_date(raw.get("date"))
            institution = str(raw.get("institution") or "").strip().upper()
            key = "fii" if institution in ("FII", "FII/FPI", "FPI") else "dii" if institution == "DII" else ""
            if not key:
                continue
            entry = {
                "buy": _optional_number(raw.get("buy_value_cr")),
                "sell": _optional_number(raw.get("sell_value_cr")),
                "net": _number(raw.get("net_buy_cr")),
            }
            bucket = grouped.setdefault(day, {})
            if key in bucket and bucket[key] != entry:
                raise ValueError(f"Conflicting {key.upper()} history records for {day}")
            bucket[key] = entry
        except (TypeError, ValueError) as exc:
            if "Conflicting " in str(exc):
                raise
            continue
    rows = []
    for day, institutions in sorted(grouped.items()):
        fii, dii = institutions.get("fii"), institutions.get("dii")
        if not fii or not dii:
            continue
        rows.append({
            "date": day,
            "fii_buy_cr": fii["buy"], "fii_sell_cr": fii["sell"], "fii_net_cr": fii["net"],
            "dii_buy_cr": dii["buy"], "dii_sell_cr": dii["sell"], "dii_net_cr": dii["net"],
            "source": "NSE figures via tietiy.in historical mirror (CC BY 4.0)",
        })
    return rows


def _clean_history_row(row: dict[str, Any]) -> dict[str, Any] | None:
    try:
        clean = {"date": _iso_date(row.get("date"))}
        for key in ("fii_net_cr", "dii_net_cr"):
            clean[key] = _number(row.get(key))
        for key in ("fii_buy_cr", "fii_sell_cr", "dii_buy_cr", "dii_sell_cr"):
            clean[key] = _optional_number(row.get(key))
        clean["source"] = str(row.get("source") or "NSE FII/DII archive")
        return clean
    except (TypeError, ValueError):
        return None


def merge_history(previous: dict[str, Any] | None, current: dict[str, Any] | None,
                  checked: str, backfill_rows: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    old_rows = previous.get("rows", []) if isinstance(previous, dict) else []
    by_date: dict[str, dict[str, Any]] = {}
    for row in old_rows if isinstance(old_rows, list) else []:
        if isinstance(row, dict):
            clean = _clean_history_row(row)
            if clean:
                by_date[clean["date"]] = clean
    backfill = []
    for row in backfill_rows or []:
        if not isinstance(row, dict):
            continue
        clean = _clean_history_row(row)
        if clean:
            backfill.append(clean)
            by_date.setdefault(clean["date"], clean)
    if current:
        clean = _clean_history_row(current)
        if clean:
            by_date[clean["date"]] = clean
    rows = sorted(by_date.values(), key=lambda x: x["date"], reverse=True)[:500]
    latest = rows[0]["date"] if rows else None
    try:
        checked_day = dt.datetime.fromisoformat(checked).astimezone(IST).date()
        age = (checked_day - dt.date.fromisoformat(latest)).days if latest else 999
    except (TypeError, ValueError):
        age = 999
    status = "available" if current and latest and current["date"] >= latest and 0 <= age <= 7 else "stale"
    backfill_dates = [row["date"] for row in backfill]
    return {
        "schema": "t1-fii-dii-daily-v1", "checked_at_utc": checked,
        "latest_date": latest, "status": status, "count": len(rows), "rows": rows,
        "source": "NSE cash-market activity (latest direct via nselib; historical mirror credited to tietiy.in)",
        "history_backfill": {
            "source": HF_DATASET_URL, "provider": "tietiy.in", "license": HF_LICENSE,
            "sessions": len(set(backfill_dates)),
            "from": min(backfill_dates) if backfill_dates else None,
            "to": max(backfill_dates) if backfill_dates else None,
            "note": "Supplemental historical mirror; available sessions only. Direct NSE rows take precedence.",
        },
    }


def refresh(out_dir: Path, fetcher=None, now: dt.datetime | None = None,
            history_fetcher=None) -> dict[str, Any]:
    now = now or dt.datetime.now(IST)
    target = out_dir / "fii-dii-activity.json"
    previous = None
    try:
        previous = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    production_fetch = fetcher is None
    if fetcher is None:
        from nselib.capital_market.capital_market_data import fii_dii_trading_activity
        fetcher = fii_dii_trading_activity
    if history_fetcher is None and production_fetch:
        history_fetcher = fetch_hf_history
    backfill_rows: list[dict[str, Any]] = []
    history_error = None
    if history_fetcher is not None:
        try:
            backfill_rows = parse_history_rows(history_fetcher())
        except Exception as exc:
            history_error = type(exc).__name__
    checked = now.astimezone(dt.timezone.utc).isoformat()
    try:
        current = parse_activity(fetcher())
        result = merge_history(previous, current, checked, backfill_rows)
    except Exception as exc:
        if previous and previous.get("schema") == "t1-fii-dii-daily-v1":
            result = merge_history(previous, None, checked, backfill_rows)
            result.update({"status": "stale", "last_error": type(exc).__name__})
        elif backfill_rows:
            result = merge_history(None, None, checked, backfill_rows)
            result.update({"status": "stale", "last_error": type(exc).__name__})
        else:
            result = {"schema": "t1-fii-dii-daily-v1", "checked_at_utc": checked,
                      "latest_date": None, "status": "unavailable",
                      "source": "NSE direct via nselib", "count": 0, "rows": [],
                      "last_error": type(exc).__name__}
    result["history_backfill_status"] = "available" if backfill_rows else "partial" if history_error else "empty"
    if history_error:
        result["history_backfill_error"] = history_error
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(result, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(target)
    history_count = (result.get("history_backfill") or {}).get("sessions", 0)
    print(f"Daily FII/DII activity: {result['status']} latest={result.get('latest_date') or '—'} "
          f"rows={result.get('count', 0)} historical_sessions={history_count} "
          f"history_backfill={result['history_backfill_status']}")
    return result


def main(argv: list[str]) -> int:
    refresh(Path(argv[1] if len(argv) > 1 else "_site/data"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
