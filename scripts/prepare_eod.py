"""Prepare the terminal's canonical EOD input from NSE cash-market reports.

Historical warm-up comes from a public mirror of NSE's published full bhavcopy.
The newest available session is independently refreshed from NSE's own archive.
Only raw, unadjusted EQ OHLCV is emitted; corporate-action adjustment is not implied.
"""
import csv
import datetime as dt
import io
import json
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
UA = "BreakoutCharts-EOD/1.0 (+https://breakoutcharts18-source.github.io/t1/)"
FIELDS = ("SYMBOL", "SERIES", "DATE1", "OPEN_PRICE", "HIGH_PRICE",
          "LOW_PRICE", "CLOSE_PRICE", "TTL_TRD_QNTY")
MIN_SYMBOLS = 1000
HISTORY = 300
ALLOWED_NSE_ARCHIVE_HOSTS = {"nsearchives.nseindia.com", "archives.nseindia.com"}


def _safe_official_archive_url(url):
    try:
        p = urllib.parse.urlparse(url)
        return (p.scheme == "https" and p.hostname in ALLOWED_NSE_ARCHIVE_HOSTS
                and not p.username and not p.password and not p.port
                and not p.query and not p.fragment
                and p.path.startswith("/products/content/sec_bhavdata_full_")
                and p.path.endswith(".csv"))
    except (TypeError, ValueError):
        return False


def read_csv(raw, expected_date, include_previous_close=False):
    text = raw.decode("utf-8-sig") if isinstance(raw, bytes) else raw
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames:
        # NSE full-bhavcopy CSV headers contain padding spaces after commas.
        reader.fieldnames = [name.strip().lstrip("\ufeff") for name in reader.fieldnames]
    if not reader.fieldnames or not set(FIELDS).issubset(set(reader.fieldnames)):
        raise ValueError("Unexpected NSE full-bhavcopy columns")
    result = {}
    for row in reader:
        if (row.get("SERIES") or "").strip().upper() != "EQ":
            continue
        symbol = (row.get("SYMBOL") or "").strip().upper()
        if not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol):
            continue
        day = dt.datetime.strptime((row.get("DATE1") or "").strip(), "%d-%b-%Y").date().isoformat()
        if day != expected_date:
            raise ValueError("Bhavcopy trading date mismatch")
        o, h, l, c, v = [float((row.get(k) or "").replace(",", "")) for k in
                         ("OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE", "CLOSE_PRICE", "TTL_TRD_QNTY")]
        if not all(map(lambda x: x == x and abs(x) != float("inf"), (o, h, l, c, v))):
            continue
        if min(o, h, l, c) <= 0 or l > min(o, c) or h < max(o, c) or v < 0:
            continue
        if symbol in result:
            raise ValueError("Duplicate EQ symbol: " + symbol)
        parsed = [expected_date, o, h, l, c, v]
        if include_previous_close:
            previous_close = (row.get("PREV_CLOSE") or "").strip().replace(",", "")
            try:
                previous_close = float(previous_close)
            except (TypeError, ValueError):
                previous_close = None
            parsed.append(previous_close if previous_close and previous_close > 0 else None)
        result[symbol] = parsed
    if len(result) < MIN_SYMBOLS:
        raise ValueError("Insufficient EQ coverage: " + str(len(result)))
    return result


def reconcile_rows(official, mirror):
    """Compare two independently fetched copies of the same dated NSE report."""
    common = sorted(set(official) & set(mirror))
    if not common:
        raise ValueError("No overlapping symbols for official/mirror reconciliation")
    mismatches = []
    for symbol in common:
        left, right = official[symbol], mirror[symbol]
        if left[0] != right[0] or any(abs(float(a)-float(b)) > max(0.01, abs(float(a))*1e-8)
                                      for a,b in zip(left[1:], right[1:])):
            mismatches.append(symbol)
    coverage = len(common) / max(1, min(len(official), len(mirror)))
    if coverage < 0.98:
        raise ValueError("Official/mirror symbol overlap below 98%: {:.2%}".format(coverage))
    if mismatches:
        raise ValueError("Official/mirror price mismatches: {} of {} overlapping symbols".format(len(mismatches), len(common)))
    return {"symbols_compared":len(common),"official_symbols":len(official),
            "mirror_symbols":len(mirror),"overlap_pct":round(coverage*100,4),
            "mismatches":0,"status":"exact_match",
            "scope":"same NSE full-bhavcopy report fetched via official archive and public mirror; not a second exchange"}

def fetch_official(day):
    name = "sec_bhavdata_full_" + day[8:10] + day[5:7] + day[:4] + ".csv"
    for host in ("nsearchives.nseindia.com", "archives.nseindia.com"):
        url = "https://" + host + "/products/content/" + name
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/csv"})
        try:
            if not _safe_official_archive_url(url):
                raise ValueError("NSE archive URL is not allow-listed")
            with urllib.request.urlopen(req, timeout=18) as response:
                if not _safe_official_archive_url(response.geturl()):
                    raise ValueError("NSE archive redirected outside the approved hosts")
                raw = response.read(12_000_001)
            if len(raw) > 12_000_000:
                raise ValueError("NSE report exceeds size limit")
            return read_csv(raw, day, include_previous_close=True), url
        except Exception as exc:
            print("Official NSE refresh unavailable:", host, type(exc).__name__)
    return None, None


def write_picker_latest_csv(latest_rows, previous_closes, latest, picker_market_dir, official_url, source):
    """Write the validated latest EQ report in the exact schema consumed by ALPHA."""
    picker_market_dir = pathlib.Path(picker_market_dir)
    picker_bhav = picker_market_dir / "bhav"
    picker_meta = picker_market_dir / "meta"
    picker_bhav.mkdir(parents=True, exist_ok=True)
    picker_meta.mkdir(parents=True, exist_ok=True)
    picker_csv = picker_bhav / ("sec_bhavdata_full_" + latest[8:10] + latest[5:7] + latest[:4] + ".csv")
    with picker_csv.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["SYMBOL","SERIES","DATE1","PREV_CLOSE","OPEN_PRICE","HIGH_PRICE","LOW_PRICE","LAST_PRICE","CLOSE_PRICE","AVG_PRICE","TTL_TRD_QNTY","TURNOVER_LACS"])
        for symbol, row in sorted(latest_rows.items()):
            previous_close = row[6] if len(row) > 6 and row[6] is not None else previous_closes.get(symbol)
            if previous_close is None:
                continue
            day, opn, high, low, close, volume = row[:6]
            date1 = dt.date.fromisoformat(day).strftime("%d-%b-%Y").upper()
            writer.writerow([symbol,"EQ",date1,previous_close,opn,high,low,close,close,close,int(volume),""])
    with picker_csv.open("r", encoding="utf-8") as fh:
        coverage = sum(1 for _ in fh) - 1
    if coverage < MIN_SYMBOLS:
        raise ValueError("Official EOD picker bridge has insufficient prior-close coverage: " + str(coverage))
    marker = {"latest_session":latest,"official_refresh":bool(official_url),"source":source,"official_url":official_url,"previous_close_basis":"previous available NSE cash-market session close"}
    (picker_meta / "t1-latest-eod-provenance.json").write_text(json.dumps(marker, separators=(",", ":")), encoding="utf-8")
    return {"path": str(picker_csv), "rows": coverage, "latest_session": latest}

def build(repo, destination, picker_market_dir=None):
    repo = pathlib.Path(repo)
    bhav = repo / "bhav"
    index_path = bhav / "index.json"
    if not bhav.is_dir() or not index_path.is_file():
        raise ValueError("Public NSE-report mirror checkout is incomplete")
    index = json.loads(index_path.read_text(encoding="utf-8"))
    dates = sorted(set(index.get("dates", [])))
    holidays = set(index.get("holidays", []))
    today = dt.datetime.now(IST).date()
    # Do not accept future dates or dates older than four calendar days.
    dates = [d for d in dates if re.fullmatch(r"20\d\d-\d\d-\d\d", d)
             and dt.date.fromisoformat(d) <= today]
    if not dates:
        raise ValueError("No dated cash-market sessions in source index")

    files = {}
    for day in dates:
        name = "sec_bhavdata_full_" + day[8:10] + day[5:7] + day[:4] + ".csv"
        path = bhav / name
        if path.is_file():
            files[day] = path.read_bytes()
    if len(files) < HISTORY:
        raise ValueError("Insufficient historical warm-up files: " + str(len(files)))

    latest = max(files)
    candidate = today.isoformat() if today.weekday() < 5 and today.isoformat() not in holidays else latest
    official, official_url = fetch_official(candidate)
    reconciliation = None
    if official is not None:
        latest, latest_rows = candidate, official
        if latest in files:
            reconciliation = reconcile_rows(latest_rows, read_csv(files[latest], latest))
        source = "NSE official archive; historical warm-up from public NSE-report mirror"
    else:
        official, official_url = fetch_official(latest) if candidate != latest else (None, None)
        if official is not None:
            latest_rows = official
            reconciliation = reconcile_rows(latest_rows, read_csv(files[latest], latest))
            source = "NSE official archive; historical warm-up from public NSE-report mirror"
        else:
            latest_rows = read_csv(files[latest], latest)
            source = "Public NSE-report mirror (NSE full-bhavcopy format); official refresh unavailable"

    histories = {}
    selected = dates[-HISTORY:]
    for day in selected:
        if day == latest and day in files:
            rows = latest_rows
        elif day in files:
            rows = read_csv(files[day], day)
        else:
            continue
        for symbol, row in rows.items():
            histories.setdefault(symbol, []).append(row[:6])
    if latest not in selected:
        for symbol, row in latest_rows.items():
            histories.setdefault(symbol, []).append(row[:6])

    histories = {s: rows[-HISTORY:] for s, rows in histories.items()
                 if len(rows) >= 274 and rows[-1][0] == latest}
    active = sum(1 for rows in histories.values() if rows[-1][0] == latest)
    if len(histories) < MIN_SYMBOLS or active < MIN_SYMBOLS:
        raise ValueError("Insufficient complete histories: " + str(len(histories)))
    if (today - dt.date.fromisoformat(latest)).days > 4:
        raise ValueError("Latest available EOD session is stale: " + latest)

    payload = {
        "format": "breakouts-eod-v1",
        "source": source,
        "adjusted": False,
        "data": histories,
        "provenance": {
            "latest_session": latest,
            "official_refresh": bool(official_url),
            "official_url": official_url,
            "history_source": "SandeepMandhan/ekdost-nse-data public mirror of NSE full bhavcopy reports",
            "history_source_terms_status": "unverified",
            "history_source_terms_note": "No data licence was found for the mirror repository during the source audit.",
            "official_archive_terms_status": "not_assessed",
            "history_sessions": len(selected),
            "symbols_with_274_sessions": len(histories),
            "archive_parity": reconciliation
        }
    }
    if picker_market_dir:
        previous_days = [day for day in files if day < latest]
        previous_closes = {}
        if previous_days:
            previous_day = max(previous_days)
            previous_closes = {symbol: row[4] for symbol, row in read_csv(files[previous_day], previous_day).items()}
        write_picker_latest_csv(latest_rows, previous_closes, latest, picker_market_dir, official_url, source)

    destination_path = pathlib.Path(destination)
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination_path.with_suffix(destination_path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    temporary.replace(destination_path)
    print("Prepared canonical EOD:", latest, len(histories), "symbols;",
          "official NSE refresh" if official_url else "mirror fallback")


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        raise SystemExit("Usage: prepare_eod.py <public-market-checkout> <output.json> [picker-market-dir]")
    build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
