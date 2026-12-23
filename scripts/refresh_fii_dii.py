#!/usr/bin/env python3
"""Refresh NSE daily FII/FPI and DII cash-market activity into a dated public archive."""
from __future__ import annotations
import datetime as dt
import json
import math
import sys
from pathlib import Path
from typing import Any

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def _iso_date(value: Any) -> str:
    if isinstance(value, dt.date):
        return value.isoformat()
    raw = str(value or "").strip()
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y"):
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


def parse_activity(records: Any) -> dict[str, Any]:
    """Parse the NSE nselib DataFrame records; require one FII/FPI and one DII row."""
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
        "source": "NSE via nselib",
    }


def merge_history(previous: dict[str, Any] | None, current: dict[str, Any], checked: str) -> dict[str, Any]:
    old_rows = previous.get("rows", []) if isinstance(previous, dict) else []
    by_date = {}
    for row in old_rows if isinstance(old_rows, list) else []:
        if isinstance(row, dict):
            try:
                day = _iso_date(row.get("date"))
                clean = {k: row[k] for k in ("date","fii_buy_cr","fii_sell_cr","fii_net_cr","dii_buy_cr","dii_sell_cr","dii_net_cr","source") if k in row}
                if all(isinstance(clean.get(k), (int,float)) and math.isfinite(clean[k]) for k in
                       ("fii_buy_cr","fii_sell_cr","fii_net_cr","dii_buy_cr","dii_sell_cr","dii_net_cr")):
                    clean["date"] = day
                    by_date[day] = clean
            except (ValueError, TypeError):
                continue
    by_date[current["date"]] = current
    rows = sorted(by_date.values(), key=lambda x: x["date"], reverse=True)[:500]
    latest = rows[0]["date"] if rows else None
    status = "available" if latest and current["date"] >= latest else "stale"
    return {"schema":"t1-fii-dii-daily-v1","checked_at_utc":checked,
            "latest_date":latest,"status":status,
            "source":"NSE cash-market FII/FPI and DII activity via nselib",
            "count":len(rows),"rows":rows}


def refresh(out_dir: Path, fetcher=None, now: dt.datetime | None = None) -> dict[str, Any]:
    now = now or dt.datetime.now(IST)
    target = out_dir / "fii-dii-activity.json"
    previous = None
    try:
        previous = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    try:
        if fetcher is None:
            from nselib.capital_market.capital_market_data import fii_dii_trading_activity
            fetcher = fii_dii_trading_activity
        current = parse_activity(fetcher())
        result = merge_history(previous, current, now.astimezone(dt.timezone.utc).isoformat())
    except Exception as exc:
        if previous and previous.get("schema") == "t1-fii-dii-daily-v1":
            result = dict(previous)
            result.update({"checked_at_utc":now.astimezone(dt.timezone.utc).isoformat(),
                           "status":"stale","last_error":type(exc).__name__})
        else:
            result = {"schema":"t1-fii-dii-daily-v1","checked_at_utc":now.astimezone(dt.timezone.utc).isoformat(),
                      "latest_date":None,"status":"unavailable","source":"NSE via nselib",
                      "count":0,"rows":[],"last_error":type(exc).__name__}
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(result,separators=(",",":"),ensure_ascii=False),encoding="utf-8")
    tmp.replace(target)
    print(f"Daily FII/DII activity: {result['status']} latest={result.get('latest_date') or '—'} rows={result.get('count',0)}")
    return result


def main(argv: list[str]) -> int:
    refresh(Path(argv[1] if len(argv)>1 else "_site/data"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
