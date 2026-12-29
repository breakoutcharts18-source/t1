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
from urllib.parse import urlsplit, urljoin

import requests

API_URL = "https://www.nseindia.com/api/daily-reports?key=CM"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.nseindia.com/all-reports",
}
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")
ALLOWED_NSE_HOSTS = {
    "nsearchives.nseindia.com", "archives.nseindia.com", "www.nseindia.com",
    "nsearchives.nseindia.in", "archives.nseindia.in", "www.nseindia.in", "nseindia.com",
}


def _safe_nse_response_url(url: str) -> bool:
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == "https" and parsed.hostname in ALLOWED_NSE_HOSTS
                and not parsed.username and not parsed.password and not parsed.fragment
                and parsed.port in (None, 443))
    except (TypeError, ValueError):
        return False


def _get_nse_response(session: requests.Session, url: str, timeout: int):
    if not _safe_nse_response_url(url):
        raise ValueError("NSE request URL is not allow-listed")
    current = url
    for _ in range(4):
        response = session.get(current, timeout=timeout, allow_redirects=False)
        if response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("Location")
            if not location:
                raise ValueError("NSE redirect has no Location header")
            next_url = urljoin(current, location)
            if not _safe_nse_response_url(next_url):
                raise ValueError("NSE redirect target is not allow-listed")
            current = next_url
            continue
        if not _safe_nse_response_url(response.url):
            raise ValueError("NSE response URL is not allow-listed")
        if response.status_code not in (401, 403):
            response.raise_for_status()
        return response
    raise ValueError("Too many NSE redirects")


def parse_date(value: str) -> str:
    value = str(value).strip()
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError(f"Unsupported NSE trading date: {value}")


def _security_row(symbol: Any, series: Any, instrument_type: Any, isin: Any, name: Any) -> dict[str, Any] | None:
    symbol = str(symbol or "").strip().upper()
    series = str(series or "").strip().upper()
    isin = str(isin or "").strip().upper()
    try:
        instrument_type = int(str(instrument_type).strip())
    except (TypeError, ValueError):
        return None
    if (not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol) or
            not re.fullmatch(r"[A-Z]{1,3}", series) or
            not ISIN_RE.fullmatch(isin)):
        return None
    return {
        "symbol": symbol,
        "series": series,
        "instrumentType": instrument_type,
        "name": str(name or "").strip(),
        "isin": isin,
    }


def _prefer_security(by_symbol: dict[str, dict[str, Any]], row: dict[str, Any]) -> None:
    previous = by_symbol.get(row["symbol"])
    # Prefer the regular EQ equity record where multiple series exist.
    if previous is None or (row["series"] == "EQ" and row["instrumentType"] == 0 and
                            not (previous["series"] == "EQ" and previous["instrumentType"] == 0)):
        by_symbol[row["symbol"]] = row


def parse_security_master_text(text: str) -> list[dict[str, Any]]:
    """Parse current ISO-tagged MII CSV and legacy pipe-delimited masters.

    NSE's downloadable MII file uses ISO tag headers (e.g. FinInstrmId,
    TckrSymb, SctySrs, FinInstrmNm, ISIN, SctyTpFlg) and has a much wider
    schema than the older positional pipe-delimited security file.
    """
    by_symbol: dict[str, dict[str, Any]] = {}
    lines = [line.lstrip("\ufeff") for line in text.splitlines() if line.strip()]
    if not lines:
        raise ValueError("NSE security master is empty")

    # First try the documented ISO-tagged CSV layout. Do not rely on column
    # positions: NSE can add fields while retaining the stable ISO tag names.
    try:
        header = next(csv.reader([lines[0]]))
    except (csv.Error, StopIteration):
        header = []
    normalized = {str(name).strip().lstrip("\ufeff").lower(): i for i, name in enumerate(header)}
    aliases = {
        "symbol": ("tckrsymb", "symbol"),
        "series": ("sctysrs", "series"),
        "isin": ("isin", "isinno"),
        "name": ("fininstrmnm", "securityname", "name"),
        "instrument": ("sctytpflg", "instrumenttype", "instrument_type"),
        "token": ("fininstrmid", "token"),
    }
    def find_column(keys: tuple[str, ...]) -> int | None:
        return next((normalized[k] for k in keys if k in normalized), None)

    symbol_i, series_i, isin_i = (find_column(aliases[k]) for k in ("symbol", "series", "isin"))
    instrument_i = find_column(aliases["instrument"])
    name_i = find_column(aliases["name"])
    token_i = find_column(aliases["token"])
    if symbol_i is not None and series_i is not None and isin_i is not None and instrument_i is not None:
        delimiter = "|" if lines[0].count("|") > lines[0].count(",") else ","
        reader = csv.reader(lines, delimiter=delimiter)
        next(reader, None)
        for fields in reader:
            required = max(symbol_i, series_i, isin_i, instrument_i)
            if len(fields) <= required:
                continue
            if token_i is not None and (len(fields) <= token_i or not str(fields[token_i]).strip().isdigit()):
                continue
            row = _security_row(
                fields[symbol_i], fields[series_i], fields[instrument_i], fields[isin_i],
                fields[name_i] if name_i is not None and len(fields) > name_i else "",
            )
            if row:
                _prefer_security(by_symbol, row)
    else:
        # Backward-compatible parser for legacy pipe-delimited records:
        # token|symbol|series|instrumentType|...|name|...|ISIN
        for line in lines:
            fields = line.split("|") if "|" in line else next(csv.reader([line]))
            if len(fields) < 5 or not str(fields[0]).strip().isdigit():
                continue
            isin = next((str(x).strip().upper() for x in reversed(fields) if str(x).strip()), "")
            row = _security_row(
                fields[1], fields[2], fields[3], isin,
                fields[15] if len(fields) > 15 else "",
            )
            if row:
                _prefer_security(by_symbol, row)

    rows = sorted(by_symbol.values(), key=lambda x: x["symbol"])
    if not rows:
        raise ValueError(
            "NSE security master contained no valid security records "
            "(expected ISO-tagged CSV columns TckrSymb/SctySrs/SctyTpFlg/ISIN "
            "or legacy pipe-delimited records)"
        )
    return rows


def select_security_report(reports: dict[str, Any], expected_date: str) -> dict[str, Any]:
    candidates = []
    for day_key in ("CurrentDay", "PreviousDay"):
        for item in reports.get(day_key, []) or []:
            filename = str(item.get("fileActlName") or "")
            display = str(item.get("displayName") or "")
            if not filename.startswith("NSE_CM_security_") or not filename.endswith(".csv.gz"):
                continue
            # The historical NSE universe must not silently include BSE-exclusive
            # instruments from the broader optional MII master.
            if "NSE Listed securities" not in display or "BSE Exclusive" in display:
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
    # Only the NSE-listed MII file is eligible for an NSE universe snapshot.
    def size_value(item: dict[str, Any]) -> float:
        value = str(item.get("fileSize") or "0")
        match = re.search(r"[0-9]+(?:\.[0-9]+)?", value.replace(",", ""))
        return float(match.group(0)) if match else 0.0

    candidates.sort(key=lambda x: (
        "NSE Listed securities" in str(x.get("displayName") or ""),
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
                _get_nse_response(s, "https://www.nseindia.com/all-reports", 25)
            response = _get_nse_response(s, API_URL, 25)
            if response.status_code in (401, 403):
                _get_nse_response(s, "https://www.nseindia.com/all-reports", 25)
                response = _get_nse_response(s, API_URL, 25)
            response.raise_for_status()
            reports = response.json()
            report = select_security_report(reports, expected_date)
            filename = str(report.get("fileActlName") or "")
            if not filename.startswith("NSE_CM_security_") or "/" in filename or "\\" in filename:
                raise ValueError("Invalid NSE security-master filename")
            url = security_master_download_url(str(report.get("filePath") or ""), filename)
            file_response = _get_nse_response(s, url, 40)
            file_response.raise_for_status()
            compressed = file_response.content
            if compressed[:2] == b"\x1f\x8b":
                import io as _io
                with gzip.GzipFile(fileobj=_io.BytesIO(compressed)) as gz:
                    raw = gz.read(16_000_001)
                if len(raw) > 16_000_000:
                    raise ValueError("Decompressed NSE security master exceeds 16 MB")
            else:
                raw = compressed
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
                "source_terms_status": "not_assessed",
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
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    temporary.replace(args.output)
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
