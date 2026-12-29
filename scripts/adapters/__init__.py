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
DATE_RE = re.compile(r"^(?:19|20)\d\d-\d\d-\d\d$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$")
EXCHANGE_HOSTS = re.compile(
    r"^(?:nsearchives\.|archives\.|www\.)?(?:nseindia|bseindia)\.(?:com|in)$", re.I
)
MONTHS = {
    "JAN": 1, "JANUARY": 1,
    "FEB": 2, "FEBRUARY": 2,
    "MAR": 3, "MARCH": 3,
    "APR": 4, "APRIL": 4,
    "MAY": 5,
    "JUN": 6, "JUNE": 6,
    "JUL": 7, "JULY": 7,
    "AUG": 8, "AUGUST": 8,
    "SEP": 9, "SEPT": 9, "SEPTEMBER": 9,
    "OCT": 10, "OCTOBER": 10,
    "NOV": 11, "NOVEMBER": 11,
    "DEC": 12, "DECEMBER": 12,
}
_MONTH_PAT = r"(?:January|February|March|April|May|June|July|August|September|Sept|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)"
_DMY_TS_RE = re.compile(
    rf"^(\d{{1,2}})(?:st|nd|rd|th)?[-/\s,]+({_MONTH_PAT}|\d{{1,2}})[-/\s,]+((?:19|20)\d\d)"
    r"(?:[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$",
    re.I,
)
_MDY_TS_RE = re.compile(
    rf"^({_MONTH_PAT})[-/\s]+(\d{{1,2}})(?:st|nd|rd|th)?[,\s]+((?:19|20)\d\d)"
    r"(?:[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$",
    re.I,
)
_ISO_TS_RE = re.compile(
    r"^((?:19|20)\d\d-\d\d-\d\d)(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(AM|PM)?(Z|[+-]\d{2}:?\d{2})?)?$",
    re.I,
)


def _norm_hhmmss(hh: str, mm: str, ss: str | None, ampm: str | None) -> str | None:
    try:
        h = int(hh)
        m = int(mm)
        s = int(ss or 0)
    except ValueError:
        return None
    if ampm:
        ap = ampm.upper()
        if not (1 <= h <= 12):
            return None
        if ap == "AM":
            h = 0 if h == 12 else h
        else:
            h = h if h == 12 else h + 12
    t_str = f"{h:02d}:{m:02d}:{s:02d}"
    return t_str if TIME_RE.fullmatch(t_str) else None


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
    Never relabels an invalid timezone offset as IST.
    """
    text = str(raw or "").strip()
    text_no_tz = re.sub(r"\s+IST$", "", text, flags=re.I).strip()

    if text_no_tz:
        m = _ISO_TS_RE.match(text_no_tz)
        if m:
            date_part, hh, mm, ss, ampm, offset = m.groups()
            date_ok = valid_date(date_part)
            if date_ok:
                if hh is not None and mm is not None:
                    t_str = _norm_hhmmss(hh, mm, ss, ampm)
                    if not t_str:
                        return date_ok, None, None
                    if offset:
                        off = "+00:00" if offset.upper() == "Z" else (
                            offset if ":" in offset else f"{offset[:3]}:{offset[3:]}"
                        )
                        try:
                            parsed = dt.datetime.fromisoformat(f"{date_ok}T{t_str}{off}")
                            ist_dt = parsed.astimezone(IST)
                            return (
                                ist_dt.strftime("%Y-%m-%d"),
                                ist_dt.strftime("%H:%M:%S"),
                                ist_dt.isoformat(timespec="seconds"),
                            )
                        except ValueError:
                            return date_ok, None, None
                    return date_ok, t_str, f"{date_ok}T{t_str}+05:30"
                return date_ok, None, None

        m2 = _DMY_TS_RE.match(text_no_tz)
        if m2:
            day_s, mon_s, yr_s, hh, mm, ss, ampm = m2.groups()
            mon = MONTHS.get(mon_s.upper()) if mon_s.isalpha() else (int(mon_s) if mon_s.isdigit() else None)
            if mon and 1 <= mon <= 12:
                date_ok = valid_date(f"{yr_s}-{mon:02d}-{int(day_s):02d}")
                if date_ok:
                    if hh is not None and mm is not None:
                        t_str = _norm_hhmmss(hh, mm, ss, ampm)
                        if t_str:
                            return date_ok, t_str, f"{date_ok}T{t_str}+05:30"
                    return date_ok, None, None

        m3 = _MDY_TS_RE.match(text_no_tz)
        if m3:
            mon_s, day_s, yr_s, hh, mm, ss, ampm = m3.groups()
            mon = MONTHS.get(mon_s.upper())
            if mon and 1 <= mon <= 12:
                date_ok = valid_date(f"{yr_s}-{mon:02d}-{int(day_s):02d}")
                if date_ok:
                    if hh is not None and mm is not None:
                        t_str = _norm_hhmmss(hh, mm, ss, ampm)
                        if t_str:
                            return date_ok, t_str, f"{date_ok}T{t_str}+05:30"
                    return date_ok, None, None

        # Time-only value (e.g. "18:42" or "18:42:15" or "6:42 PM") paired with fallback_date
        fb = valid_date(fallback_date)
        mt = re.fullmatch(r"(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?", text_no_tz, re.I)
        if fb and mt:
            t_str = _norm_hhmmss(mt.group(1), mt.group(2), mt.group(3), mt.group(4))
            if t_str:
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
    try:
        p = urllib.parse.urlparse(url.strip())
        host = (p.hostname or "").lower()
        if host in {"nsearchives.nseindia.in", "archives.nseindia.in"}:
            host = "nsearchives.nseindia.com"
        elif host == "archives.nseindia.com":
            host = "nsearchives.nseindia.com"
        elif host == "nseindia.com":
            host = "www.nseindia.com"
        elif host == "bseindia.com":
            host = "www.bseindia.com"
        path = re.sub(r"\.PDF$", ".pdf", p.path, flags=re.I)
        return urllib.parse.urlunparse(("https", host, path, "", p.query, ""))
    except ValueError:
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


def _quarter_from_ended_month_year(yr_s: str, mo: int, kind_word: str) -> str:
    """Map a period-ended month/year to Q1–Q4 FYXX (Apr–Mar convention)."""
    if mo in (6, 9, 12, 3):
        return fiscal_quarter(f"{yr_s}-{mo:02d}-28")
    if "year" in kind_word.lower() and mo == 12:
        return fiscal_quarter(f"{yr_s}-12-31")
    return ""


_REPORTING_CATS = frozenset({"results", "board_outcome", "board_meeting_notice", "presentation", "concall_audio", "transcript", "shareholding"})


def _previous_quarter_if_reporting_window(date_iso: str, category: str) -> str:
    """When no explicit period appears in text, results/transcript/deck/SHP filed early in a quarter refer to the just-ended quarter."""
    if category not in _REPORTING_CATS:
        return ""
    d = valid_date(date_iso)
    if not d:
        return ""
    yr, mo, day = int(d[:4]), int(d[5:7]), int(d[8:10])
    # Apr 1–Jun 15 -> Q4 prior FY; Jul 1–Aug 25 -> Q1; Oct 1–Nov 25 -> Q2; Jan 1–Feb 25 -> Q3
    if (mo == 4) or (mo == 5) or (mo == 6 and day <= 15):
        return f"Q4 FY{yr % 100:02d}"
    if (mo == 7) or (mo == 8 and day <= 25):
        return f"Q1 FY{(yr + 1) % 100:02d}"
    if (mo == 10) or (mo == 11 and day <= 25):
        return f"Q2 FY{(yr + 1) % 100:02d}"
    if (mo == 1) or (mo == 2 and day <= 25):
        return f"Q3 FY{yr % 100:02d}"
    return ""


def infer_period_from_text(text: str, fallback_date: str, category: str = "") -> str:
    """Extract explicit Q[1-4] FY[YY] / H1 / 9M / period-ended dates when unambiguous."""
    s = str(text or "")
    # 1. Explicit Q[1-4] FY2026-27 or Q[1-4] FY26-27 (always take ENDING fiscal year, never match ISO dates like FY2026-09-30!)
    m_span = re.search(r"\bQ([1-4])\s*[-/]?\s*FY\s*['`’]?\s*(?:20)?(\d{2})\s*[-/]\s*(?:20)?(\d{2})\b(?!-\d{2}\b)", s, re.I)
    if m_span and int(m_span.group(3)) == (int(m_span.group(2)) + 1) % 100:
        return f"Q{m_span.group(1)} FY{int(m_span.group(3)):02d}"
    # 2. Explicit Q[1-4] FY27 or Q[1-4] FY2027
    m = re.search(r"\bQ([1-4])\s*[-/]?\s*FY\s*['`’]?\s*(?:20)?(\d{2})\b", s, re.I)
    if m:
        return f"Q{m.group(1)} FY{int(m.group(2)):02d}"
    # 3. H1 / H2 / 9M with FY span or FYyy
    m_h = re.search(r"\b(H[12]|9M)\s*[-/]?\s*FY\s*['`’]?\s*(?:20)?(\d{2})(?:\s*[-/]\s*(?:20)?(\d{2}))?\b", s, re.I)
    if m_h:
        tag = m_h.group(1).upper()
        fy_end = int(m_h.group(3) or m_h.group(2))
        q_num = 2 if tag == "H1" else (3 if tag == "9M" else 4)
        return f"Q{q_num} FY{fy_end:02d}"
    # 4. "... ended DD Month YYYY" (e.g. "period ended 31st December, 2026", "year ended 31 March 2026")
    kind_pat = r"(quarter|half[\s-]?year|six\s+months?|nine\s+months?|financial\s+year|year|period)"
    m_dmy = re.search(
        rf"\b{kind_pat}\s+ended\s+(?:on\s+)?(?:28|29|30|31)(?:st|nd|rd|th)?\s+({_MONTH_PAT})[.,\s]+(20\d\d)\b",
        s,
        re.I,
    )
    if m_dmy:
        mo = MONTHS.get(m_dmy.group(2).upper())
        if mo:
            q = _quarter_from_ended_month_year(m_dmy.group(3), mo, m_dmy.group(1))
            if q:
                return q
    # 5. "... ended Month DD, YYYY" (e.g. "period ended December 31, 2026")
    m_mdy = re.search(
        rf"\b{kind_pat}\s+ended\s+(?:on\s+)?({_MONTH_PAT})\s+(?:28|29|30|31)(?:st|nd|rd|th)?[.,\s]+(20\d\d)\b",
        s,
        re.I,
    )
    if m_mdy:
        mo = MONTHS.get(m_mdy.group(2).upper())
        if mo:
            q = _quarter_from_ended_month_year(m_mdy.group(3), mo, m_mdy.group(1))
            if q:
                return q
    # 6. Numeric "... ended DD.MM.YYYY / DD-MM-YYYY / DD/MM/YYYY"
    m_num = re.search(
        rf"\b{kind_pat}\s+ended\s+(?:on\s+)?(?:28|29|30|31)[-./](0?3|0?6|0?9|12)[-./](20\d\d)\b",
        s,
        re.I,
    )
    if m_num:
        q = _quarter_from_ended_month_year(m_num.group(3), int(m_num.group(2)), m_num.group(1))
        if q:
            return q
    # 7. Numeric ISO "... ended YYYY-MM-DD"
    m_iso = re.search(
        rf"\b{kind_pat}\s+ended\s+(?:on\s+)?(20\d\d)-(03|06|09|12)-(?:28|29|30|31)\b",
        s,
        re.I,
    )
    if m_iso:
        q = _quarter_from_ended_month_year(m_iso.group(2), int(m_iso.group(3)), m_iso.group(1))
        if q:
            return q
    prev_q = _previous_quarter_if_reporting_window(fallback_date, category)
    if prev_q:
        return prev_q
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
        "fiscal_quarter": fiscal_q or infer_period_from_text(f"{headline} {summary}", date_ist, category=category),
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
