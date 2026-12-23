#!/usr/bin/env python3
"""Fetch and validate NSE's daily CM MII security master.

The NSE file is a pipe-delimited MII master distributed as .csv.gz. The
published schema places symbol, series and instrument type in fields 2-4 and
the ISIN in the final field. No ETF classification is inferred from a ticker.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import requests

API_URL = "https://www.nseindia.com/api/daily-reports?key=CM"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.nseindia.com/all-reports",
}
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")


def parse_date(value: str) -> str:
    value = str(value).strip()
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError(f"Unsupported NSE trading date: {value}")


def parse_security_master_text(text: str) -> list[dict[str, Any]]:
    by_symbol: dict[str, dict[str, Any]] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip().lstrip("\ufeff")
        if not line:
            continue
        fields = line.split("|") if "|" in line else next(csv.reader([line]))
        if len(fields) < 5 or not str(fields[0]).strip().isdigit():
            continue
        symbol = str(fields[1]).strip().upper()
        series = str(fields[2]).strip().upper()
        try:
            instrument_type = int(str(fields[3]).strip())
        except (TypeError, ValueError):
            continue
        isin = next((str(x).strip().upper() for x in reversed(fields) if str(x).strip()), "")
        if not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol) or not ISIN_RE.fullmatch(isin):
            continue
        # NSE MII CM master field 15 is the security name (zero-based index).
        name = str(fields[15]).strip() if len(fields) > 15 else ""
        row = {
            "symbol": symbol,
            "series": series,
            "instrumentType": instrument_type,
            "name": name,
            "isin": isin,
        }
        previous = by_symbol.get(symbol)
        # The regular EQ record is the relevant listing for the stock universe.
        if previous is None or (series == "EQ" and instrument_type == 0 and
                                not (previous["series"] == "EQ" and previous["instrumentType"] == 0)):
            by_symbol[symbol] = row
    rows = sorted(by_symbol.values(), key=lambda x: x["symbol"])
    if not rows:
        raise ValueError("NSE security master contained no valid security records")
    return rows


def select_security_report(reports: dict[str, Any], expected_date: str) -> dict[str, Any]:
    candidates = []
    for day_key in ("CurrentDay", "PreviousDay"):
        for item in reports.get(day_key, []) or []:
            filename = str(item.get("fileActlName") or "")
            display = str(item.get("displayName") or "")
            if not filename.startswith("NSE_CM_security_") or not filename.endswith(".csv.gz"):
                continue
            date_match = re.search(r"_(\d{8})\.csv\.gz$", filename)
            try:
                as_of = datetime.strptime(date_match.group(1), "%d%m%Y").date().isoformat() if date_match else parse_date(str(item.get("tradingDate") or ""))
            except ValueError:
                continue
            if as_of != expected_date:
                continue
            candidates.append(item)
    if not candidates:
        raise ValueError(f"NSE CM MII security master for {expected_date} is not available")
    # Prefer the broader NSE-listed + BSE-exclusive master when NSE publishes it.
    def size_value(item: dict[str, Any]) -> float:
        value = str(item.get("fileSize") or "0")
        match = re.search(r"[0-9]+(?:\.[0-9]+)?", value.replace(",", ""))
        return float(match.group(0)) if match else 0.0

    candidates.sort(key=lambda x: (
        "NSE Listed and BSE Exclusive" in str(x.get("displayName") or ""),
        size_value(x),
    ), reverse=True)
    return candidates[0]


def security_master_download_url(file_path: str, filename: str) -> str:
    """Build a download URL only for NSE-controlled report/archive hosts."""
    from urllib.parse import urlunsplit

    base = str(file_path or "").strip().rstrip("/")
    if not base:
        raise ValueError("NSE security-master report has no filePath")
    if base.startswith("//"):
        base = "https:" + base
    elif base.startswith("/"):
        base = "https://nsearchives.nseindia.com" + base
    parsed = urlsplit(base)
    # NSE may return a same-site report URL instead of an archive URL.
    # Restrict to exact NSE-controlled hosts; never suffix-match.
    allowed_hosts = {
        "nsearchives.nseindia.com", "archives.nseindia.com", "www.nseindia.com",
        "nsearchives.nseindia.in", "archives.nseindia.in", "www.nseindia.in",
    }
    if (parsed.scheme != "https" or parsed.hostname not in allowed_hosts or
            parsed.username or parsed.password or parsed.port not in (None, 443)):
        raise ValueError(f"NSE security-master download URL rejected (scheme={parsed.scheme!r}, host={parsed.hostname!r}, port={parsed.port!r})")
    path = parsed.path.rstrip("/")
    if not path.endswith("/" + filename) and path != filename:
        path = path + "/" + filename
    return urlunsplit(("https", parsed.netloc, path, "", ""))


def download_security_master(expected_date: str, session: requests.Session | None = None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    s = session or requests.Session()
    s.headers.update(HEADERS)
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            # Establish the NSE website session before calling its report API.
            if attempt == 0:
                s.get("https://www.nseindia.com/all-reports", timeout=25)
            response = s.get(API_URL, timeout=25)
            if response.status_code in (401, 403):
                s.get("https://www.nseindia.com/all-reports", timeout=25)
                response = s.get(API_URL, timeout=25)
            response.raise_for_status()
            reports = response.json()
            report = select_security_report(reports, expected_date)
            filename = str(report.get("fileActlName") or "")
            if not filename.startswith("NSE_CM_security_") or "/" in filename or "\\" in filename:
                raise ValueError("Invalid NSE security-master filename")
            url = security_master_download_url(str(report.get("filePath") or ""), filename)
            file_response = s.get(url, timeout=40)
            file_response.raise_for_status()
            compressed = file_response.content
            raw = gzip.decompress(compressed) if compressed[:2] == b"\x1f\x8b" else compressed
            decoded = raw.decode("utf-8-sig", errors="replace")
            rows = parse_security_master_text(decoded)
            metadata = {
                "provider": "NSE India",
                "displayName": report.get("displayName") or "CM - MII - Security File",
                "fileName": filename,
                "url": url,
                "tradingDate": expected_date,
                "sha256": hashlib.sha256(compressed).hexdigest(),
                "fileSize": len(compressed),
                "securityCount": len(rows),
            }
            return rows, metadata
        except Exception as exc:  # retry NSE's occasionally delayed report publication
            last_error = exc
            if attempt < 2:
                time.sleep(2 + attempt * 2)
    raise RuntimeError(f"Unable to refresh NSE security master for {expected_date}: {last_error}")


def build_payload(expected_date: str, securities: list[dict[str, Any]], source: dict[str, Any]) -> dict[str, Any]:
    if not securities or source.get("tradingDate") != expected_date:
        raise ValueError("Security master date/count validation failed")
    return {
        "schema": "t1-nse-security-master-v1",
        "market": "IN",
        "asOf": expected_date,
        "source": source,
        "count": len(securities),
        "securities": securities,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--expected-date", required=True, help="Expected EOD session, YYYY-MM-DD")
    args = parser.parse_args()
    rows, source = download_security_master(args.expected_date)
    payload = build_payload(args.expected_date, rows, source)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print("Published validated NSE security master:", json.dumps({
        "asOf": payload["asOf"], "count": payload["count"],
        "fileName": source["fileName"], "sha256": source["sha256"],
    }))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise
