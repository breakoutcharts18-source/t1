#!/usr/bin/env python3
"""Fetch NSE's official EQUITY_L.csv and publish verified NSE listing dates.

DATE OF LISTING is the date the security was listed on NSE. It is not
necessarily the company's original IPO date or its first listing on any exchange.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests

URLS = (
    "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
    "https://archives.nseindia.com/content/equities/EQUITY_L.csv",
)
ALLOWED_HOSTS = {"nsearchives.nseindia.com", "archives.nseindia.com", "www.nseindia.com"}
PRIME_URLS = ("https://nsewebsite-staging.nseindia.com", "https://www.nseindia.com/")
PRIME_HOSTS = {"nsewebsite-staging.nseindia.com", "www.nseindia.com"}
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/csv,text/plain,application/octet-stream,*/*",
    "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
    "Connection": "keep-alive",
    "Cache-Control": "max-age=0",
    "DNT": "1",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-User": "?1",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Mode": "navigate",
    "Referer": "https://www.nseindia.com/",
}
SYMBOL_RE = re.compile(r"^[A-Z0-9&_.-]{1,40}$")
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")


def safe_url(url: str) -> bool:
    try:
        p = urlsplit(url)
        return p.scheme == "https" and p.hostname in ALLOWED_HOSTS and not p.username and not p.password and p.port in (None, 443) and not p.fragment
    except (TypeError, ValueError):
        return False


def get_nse(session: requests.Session, url: str) -> requests.Response:
    current = url
    for _ in range(4):
        if not safe_url(current):
            raise ValueError("NSE listing master URL is not allow-listed")
        response = session.get(current, timeout=30, allow_redirects=False)
        if response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("Location")
            if not location:
                raise ValueError("NSE redirect has no Location")
            current = urljoin(current, location)
            continue
        if not safe_url(response.url):
            raise ValueError("NSE listing master response URL is not allow-listed")
        response.raise_for_status()
        return response
    raise ValueError("Too many NSE listing master redirects")


def parse_listing_date(value: str) -> str:
    raw = str(value or "").strip()
    for fmt in ("%d-%b-%Y", "%d-%b-%y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError(f"Invalid NSE DATE OF LISTING value: {raw!r}")


def parse_listing_master(raw: bytes, *, as_of: date | None = None) -> dict:
    if not raw or len(raw) > 5_000_000:
        raise ValueError("NSE listing master is empty or exceeds the size limit")
    text = raw.decode("utf-8-sig", errors="strict")
    reader = csv.DictReader(io.StringIO(text, newline=""))
    if not reader.fieldnames:
        raise ValueError("NSE listing master has no header")
    columns = {str(k).strip().lstrip("\ufeff").upper(): k for k in reader.fieldnames}
    required = ("SYMBOL", "SERIES", "DATE OF LISTING", "ISIN NUMBER")
    missing = [k for k in required if k not in columns]
    if missing:
        raise ValueError("NSE listing master missing columns: " + ", ".join(missing))
    name_col = columns.get("NAME OF COMPANY")
    cutoff = as_of or date.today()
    records: dict[str, dict] = {}
    for line, row in enumerate(reader, start=2):
        symbol = str(row.get(columns["SYMBOL"]) or "").strip().upper()
        series = str(row.get(columns["SERIES"]) or "").strip().upper()
        isin = str(row.get(columns["ISIN NUMBER"]) or "").strip().upper()
        if not symbol or not SYMBOL_RE.fullmatch(symbol) or series not in {"EQ", "BE"} or not ISIN_RE.fullmatch(isin):
            continue
        try:
            listed = parse_listing_date(row.get(columns["DATE OF LISTING"]) or "")
        except ValueError:
            continue
        if listed > cutoff.isoformat():
            continue
        item = {
            "listingDate": listed,
            "series": series,
            "isin": isin,
            "companyName": str(row.get(name_col) or "").strip() if name_col else "",
        }
        previous = records.get(symbol)
        # Prefer EQ to BE; within the same series prefer the current security's
        # most recent listing date, avoiding a guessed company-level IPO date.
        if previous is None or (series == "EQ" and previous["series"] != "EQ") or (
            series == previous["series"] and listed > previous["listingDate"]
        ):
            records[symbol] = item
    if len(records) < 1000:
        raise ValueError(f"NSE listing master unexpectedly small: {len(records)} securities")
    return {
        "schema": "t1-nse-listing-dates-v1",
        "market": "IN",
        "asOfDate": cutoff.isoformat(),
        "source": {
            "provider": "NSE India",
            "url": "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
            "file": "EQUITY_L.csv",
            "sha256": hashlib.sha256(raw).hexdigest(),
            "fetchedAtUtc": datetime.now(timezone.utc).isoformat(),
            "recordType": "NSE security listing date",
            "dateMeaning": "Date of listing on NSE; not necessarily original IPO date or first listing on another exchange.",
            "termsStatus": "not_assessed",
        },
        "count": len(records),
        "records": records,
    }


def download_listing_master(session: requests.Session | None = None) -> tuple[bytes, str]:
    s = session or requests.Session()
    s.headers.update(HEADERS)
    # NSE's own nselib equity_list() primes cookies from the staging host before
    # requesting EQUITY_L.csv. Mirror that established flow, then try the public
    # homepage as a secondary origin. Prime failures never block archive attempts.
    for prime_url in PRIME_URLS:
        try:
            prime = s.get(prime_url, timeout=20, allow_redirects=True)
            if urlsplit(prime.url).hostname not in PRIME_HOSTS:
                raise ValueError("NSE session-prime response host is not allow-listed")
            if prime.status_code < 400:
                break
        except (requests.RequestException, ValueError):
            continue
    errors = []
    for url in URLS:
        try:
            response = get_nse(s, url)
            return response.content, response.url
        except Exception as exc:
            errors.append(f"{urlsplit(url).hostname}: {type(exc).__name__}")
    raise RuntimeError("Unable to download NSE EQUITY_L.csv: " + "; ".join(errors))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    raw, source_url = download_listing_master()
    payload = parse_listing_master(raw)
    payload["source"]["url"] = source_url
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(args.output)
    print("Published official NSE listing dates:", json.dumps({
        "count": payload["count"], "asOfDate": payload["asOfDate"],
        "sha256": payload["source"]["sha256"], "source": source_url,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
