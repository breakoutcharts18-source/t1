"""Swappable source-adapter contracts and normalization utilities for Events & Catalysts.

All adapters emit normalized dicts using the same schema so any upstream feed
can be swapped or retired without changing the builder or UI. No adapter ever
invents missing timestamps, hashes, or consensus figures.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import re
import urllib.parse
from typing import Any

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))

SYM_RE = re.compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")
DATE_RE = re.compile(r"^20\d\d-\d\d-\d\d$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$")
EXCHANGE_HOSTS = re.compile(
    r"^(?:nsearchives\.|archives\.|www\.)?(?:nseindia|bseindia)\.(?:com|in)$", re.I
)
MONTHS = {
    m: i
    for i, m in enumerate(
        ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"],
        1,
    )
}
_DMY_TS_RE = re.compile(
    r"^(\d{1,2})[-/\s]([A-Za-z]{3}|\d{1,2})[-/\s](20\d\d)(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$"
)
_ISO_TS_RE = re.compile(
    r"^(20\d\d-\d\d-\d\d)(?:[T\s]+(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$"
)


def clean_text(value: Any, limit: int = 320) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def valid_symbol(value: Any) -> str:
    sym = str(value or "").strip().upper()
    if sym in {".", "..", "__PROTO__", "CONSTRUCTOR", "PROTOTYPE"}:
        return ""
    return sym if SYM_RE.fullmatch(sym) else ""


def valid_date(value: Any) -> str:
    s = str(value or "").strip()[:10]
    if not DATE_RE.fullmatch(s):
        return ""
    try:
        return dt.date.fromisoformat(s).isoformat()
    except ValueError:
        return ""


def parse_ist_datetime(raw: Any, fallback_date: str = "") -> tuple[str, str | None, str | None]:
    """Return (date_ist, time_ist_or_none, iso_ist_or_none).

    Never synthesizes 00:00:00 when the upstream only gives a calendar date.
    """
    text = str(raw or "").strip()
    # Strip trailing timezone label like "IST"
    text_no_tz = re.sub(r"\s+IST$", "", text, flags=re.I).strip()

    if text_no_tz:
        m = _ISO_TS_RE.match(text_no_tz)
        if m:
            date_part, hh, mm, ss, offset = m.groups()
            date_ok = valid_date(date_part)
            if date_ok:
                if hh is not None and mm is not None:
                    ss_val = ss or "00"
                    if offset:
                        off = "+00:00" if offset == "Z" else (
                            offset if ":" in offset else f"{offset[:3]}:{offset[3:]}"
                        )
                        try:
                            parsed = dt.datetime.fromisoformat(f"{date_ok}T{hh}:{mm}:{ss_val}{off}")
                            ist_dt = parsed.astimezone(IST)
                            return (
                                ist_dt.strftime("%Y-%m-%d"),
                                ist_dt.strftime("%H:%M:%S"),
                                ist_dt.isoformat(timespec="seconds"),
                            )
                        except ValueError:
                            pass
                    t_str = f"{hh}:{mm}:{ss_val}"
                    if TIME_RE.fullmatch(t_str):
                        return date_ok, t_str, f"{date_ok}T{t_str}+05:30"
                return date_ok, None, None

        m2 = _DMY_TS_RE.match(text_no_tz)
        if m2:
            day_s, mon_s, yr_s, hh, mm, ss = m2.groups()
            mon = MONTHS.get(mon_s.upper()) if mon_s.isalpha() else (int(mon_s) if mon_s.isdigit() else None)
            if mon and 1 <= mon <= 12:
                date_ok = valid_date(f"{yr_s}-{mon:02d}-{int(day_s):02d}")
                if date_ok:
                    if hh is not None and mm is not None:
                        t_str = f"{int(hh):02d}:{int(mm):02d}:{int(ss or 0):02d}"
                        if TIME_RE.fullmatch(t_str):
                            return date_ok, t_str, f"{date_ok}T{t_str}+05:30"
                    return date_ok, None, None

        # Time-only value (e.g. "18:42" or "18:42:15") paired with fallback_date
        fb = valid_date(fallback_date)
        if fb and re.fullmatch(r"\d{1,2}:\d{2}(?::\d{2})?", text_no_tz):
            parts = text_no_tz.split(":")
            t_str = f"{int(parts[0]):02d}:{int(parts[1]):02d}:{int(parts[2]) if len(parts) == 3 else 0:02d}"
            if TIME_RE.fullmatch(t_str):
                return fb, t_str, f"{fb}T{t_str}+05:30"

    fb = valid_date(fallback_date)
    return fb, None, None


def safe_exchange_url(url: Any, limit: int = 750) -> str:
    """Allow only HTTPS NSE/BSE exchange URLs with no credentials or odd ports."""
    if not isinstance(url, str):
        return ""
    u = url.strip()
    if not u or len(u) > limit:
        return ""
    try:
        parsed = urllib.parse.urlparse(u)
        if (
            parsed.scheme != "https"
            or parsed.username
            or parsed.password
            or parsed.port
            or not EXCHANGE_HOSTS.fullmatch(parsed.hostname or "")
        ):
            return ""
        return u
    except ValueError:
        return ""


def canonical_url_key(url: str) -> str:
    if not url:
        return ""
    return url.replace("nsearchives.nseindia.in/", "nsearchives.nseindia.com/").replace(
        "archives.nseindia.in/", "archives.nseindia.com/"
    )


def fiscal_quarter(date_iso: str) -> str:
    """Map YYYY-MM-DD to Indian fiscal quarter (April–March), e.g. 'Q3 FY27'."""
    d = valid_date(date_iso)
    if not d:
        return ""
    year, month = int(d[:4]), int(d[5:7])
    if 4 <= month <= 6:
        q, fy = 1, year + 1
    elif 7 <= month <= 9:
        q, fy = 2, year + 1
    elif 10 <= month <= 12:
        q, fy = 3, year + 1
    else:
        q, fy = 4, year
    return f"Q{q} FY{fy % 100:02d}"


def infer_period_from_text(text: str, fallback_date: str) -> str:
    """Extract explicit Q[1-4] FY[YY] mentioned in headline/text when unambiguous."""
    s = str(text or "")
    m = re.search(r"\bQ([1-4])\s*[-/]?\s*FY\s*['`’]?\s*(?:20)?(\d{2})\b", s, re.I)
    if m:
        return f"Q{m.group(1)} FY{int(m.group(2)):02d}"
    m2 = re.search(
        r"\b(?:quarter|period)\s+ended\s+(?:30|31)(?:st|th)?\s+"
        r"(june|jun|september|sep|sept|december|dec|march|mar)[,\s]+(20\d\d)\b",
        s,
        re.I,
    )
    if m2:
        mon_map = {
            "jun": 6, "june": 6, "sep": 9, "sept": 9, "september": 9,
            "dec": 12, "december": 12, "mar": 3, "march": 3,
        }
        mo = mon_map.get(m2.group(1).lower())
        if mo:
            return fiscal_quarter(f"{m2.group(2)}-{mo:02d}-28")
    return fiscal_quarter(fallback_date)


def short_id(prefix: str, *parts: str, length: int = 12) -> str:
    raw = "|".join(str(p or "") for p in parts)
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:length].upper()
    return f"{prefix}-{digest}"


def shard_for_symbol(symbol: str) -> str:
    s = str(symbol or "").strip().upper()
    return s[0] if s and "A" <= s[0] <= "Z" else "0"


def make_filing(
    *,
    adapter: str,
    symbol: str,
    exchange: str,
    source_id: str,
    category: str,
    event_group: str,
    headline: str,
    summary: str,
    url: str,
    date_ist: str,
    time_ist: str | None,
    disseminated_at_ist: str | None,
    received_at_ist: str | None,
    ingested_at_utc: str,
    file_hash: str | None = None,
    replaces_id: str | None = None,
    status_hint: str = "confirmed",
    fiscal_q: str | None = None,
    bse_code: str | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    url_clean = safe_exchange_url(url)
    fid = short_id(
        "FIL",
        exchange,
        symbol,
        date_ist,
        source_id or url_clean or headline[:80],
    )
    return {
        "id": fid,
        "adapter": adapter,
        "symbol": symbol,
        "bse_code": bse_code or None,
        "exchange": exchange,
        "source_id": clean_text(source_id, 120) or None,
        "category": category,
        "event_group": event_group,
        "headline": clean_text(headline, 200),
        "summary": clean_text(summary, 360),
        "url": url_clean or None,
        "file_hash": file_hash if (isinstance(file_hash, str) and re.fullmatch(r"[0-9a-f]{64}", file_hash)) else None,
        "date_ist": date_ist,
        "time_ist": time_ist,
        "received_at_ist": received_at_ist,
        "disseminated_at_ist": disseminated_at_ist,
        "ingested_at_utc": ingested_at_utc,
        "replaces_id": replaces_id,
        "status_hint": status_hint,
        "fiscal_quarter": fiscal_q or infer_period_from_text(f"{headline} {summary}", date_ist),
        "meta": meta or {},
    }


def adapter_result(
    *,
    adapter: str,
    source_name: str,
    status: str,
    licence_status: str,
    filings: list[dict[str, Any]] | None = None,
    errors: list[str] | None = None,
    notes: str = "",
    checked_at_utc: str = "",
    source_updated: str = "",
) -> dict[str, Any]:
    rows = filings or []
    latest_date = max((r.get("date_ist", "") for r in rows if r.get("date_ist")), default="")
    latest_ist = max(
        (r.get("disseminated_at_ist") or r.get("date_ist") or "" for r in rows),
        default="",
    )
    return {
        "adapter": adapter,
        "source_name": source_name,
        "status": status,
        "licence_status": licence_status,
        "checked_at_utc": checked_at_utc or dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source_updated": source_updated,
        "latest_date_ist": latest_date or None,
        "latest_record_ist": latest_ist or None,
        "count": len(rows),
        "errors": errors or [],
        "notes": notes,
        "filings": rows,
    }
