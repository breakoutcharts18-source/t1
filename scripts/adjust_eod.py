"""Fetch official NSE corporate actions and back-adjust EOD OHLCV.

Raw prices remain in raw_data. data is split/bonus/consolidation/dividend
adjusted to the newest close. Rights, demergers, mergers and unparsed terms
are reported as unresolved and are never guessed.
"""
import csv
import datetime as dt
import json
import math
import re
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import http.cookiejar

HOME = "https://www.nseindia.com/"
API = "https://www.nseindia.com/api/corporates-corporateActions"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
ALLOWED_NSE_HOSTS = {"www.nseindia.com", "nseindia.com"}


def _safe_nse_api_url(url):
    try:
        p = urllib.parse.urlparse(url)
        return (p.scheme == "https" and p.hostname in ALLOWED_NSE_HOSTS
                and not p.username and not p.password and not p.port and not p.fragment)
    except (TypeError, ValueError):
        return False
BONUS = re.compile(r"bonus\s*(?:issue\s*)?(\d+)\s*:\s*(\d+)", re.I)
SPLIT_FV = re.compile(r"face\s*value\s*split.*?from\s*(?:rs\.?|re\.?)?\s*(\d+(?:\.\d+)?).*?to\s*(?:rs\.?|re\.?)?\s*(\d+(?:\.\d+)?)", re.I)
SPLIT_RATIO = re.compile(r"sub[\s-]*division.*?(\d+)\s*(?:for|:|/)\s*(\d+)", re.I)
CONSOL = re.compile(r"consolidat\w*.*?(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?).*?to\s+(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?)", re.I)
DIV = re.compile(r"^(?:special\s+)?(?:intere?im\s+|final\s+)?div(?:idend|dend)?\s*(?:[-:]\s*)?(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?)\s*per\s*sh(?:are|\.?)\s*$", re.I)
DIV_CONT = re.compile(r"^(?:special\s+)?(?:intere?im\s+|final\s+)?div(?:idend|dend)?\s*(?:[-:]\s*)?(?:(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?)(?:\s*per\s*sh(?:are|\.?))?|(\d+(?:\.\d+)?)\s*per\s*sh(?:are|\.?))\s*$", re.I)
PCT_DIV = re.compile(r"div(?:idend)?\s*[-:]?\s*(\d+(?:\.\d+)?)\s*%", re.I)

def _parse_rupee_dividend_sum(subject):
    """Return total Rs/share only when every slash/ampersand-separated part is an explicit cash dividend."""
    parts = [p.strip() for p in re.split(r"\s*(?:/|&)\s*", subject) if p.strip()]
    if not parts:
        return None
    total = 0.0
    for idx, part in enumerate(parts):
        m = DIV.match(part) if idx == 0 else DIV_CONT.match(part)
        if not m:
            return None
        raw = m.group(1) if idx == 0 else (m.group(1) or m.group(2))
        val = float(raw)
        if not (val > 0):
            return None
        total += val
    return total if total > 0 else None

def parse_date(value):
    text = str(value or "").strip().split("T")[0].split(" ")[0]
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d-%b-%Y", "%d-%b-%y", "%d/%m/%Y"):
        try: return dt.datetime.strptime(text, fmt).date().isoformat()
        except ValueError: pass
    return None

def fetch_actions(start, end):
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    def get(url, accept):
        if not _safe_nse_api_url(url):
            raise ValueError("NSE corporate-actions URL is not allow-listed")
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept, "Referer": HOME})
        with opener.open(req, timeout=25) as response:
            if not _safe_nse_api_url(response.geturl()):
                raise ValueError("NSE corporate-actions response redirected outside approved hosts")
            raw = response.read(20_000_001)
        if len(raw) > 20_000_000:
            raise ValueError("NSE corporate-action response too large")
        return raw
    get(HOME, "text/html,application/xhtml+xml")
    records = []
    cursor = dt.date.fromisoformat(start)
    last = dt.date.fromisoformat(end)
    while cursor <= last:
        chunk_end = min(cursor + dt.timedelta(days=29), last)
        params = urllib.parse.urlencode({"index":"equities","from_date":cursor.strftime("%d-%m-%Y"),"to_date":chunk_end.strftime("%d-%m-%Y")})
        raw = get(API + "?" + params, "application/json, text/plain, */*")
        if len(raw) > 20_000_000: raise ValueError("NSE corporate-action response too large")
        batch = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(batch, list): raise ValueError("Unexpected NSE corporate-action response shape")
        records.extend(x for x in batch if isinstance(x, dict))
        cursor = chunk_end + dt.timedelta(days=1)
        time.sleep(.4)
    return records

def fetch_actions_via_nselib(start, end):
    """Fallback adapter using nselib's public NSE corporate-actions client (matches refresh_deals.py)."""
    from nselib import capital_market
    records = []
    cursor = dt.date.fromisoformat(start)
    last = dt.date.fromisoformat(end)
    while cursor <= last:
        chunk_end = min(cursor + dt.timedelta(days=29), last)
        frame = capital_market.corporate_actions_for_equity(
            from_date=cursor.strftime("%d-%m-%Y"),
            to_date=chunk_end.strftime("%d-%m-%Y"),
        )
        if frame is not None and hasattr(frame, "to_dict") and not getattr(frame, "empty", False):
            records.extend(x for x in frame.to_dict(orient="records") if isinstance(x, dict))
        cursor = chunk_end + dt.timedelta(days=1)
        time.sleep(.4)
    return records

def classify(record):
    subject = str(record.get("subject") or record.get("SUBJECT") or "").strip()
    symbol = str(record.get("symbol") or record.get("SYMBOL") or "").strip().upper()
    exdate = parse_date(record.get("exDate") or record.get("exdate") or record.get("recDate") or record.get("recordDate"))
    face = record.get("faceVal") or record.get("FACE VALUE")
    try: face = float(face) if face not in (None, "") else None
    except (TypeError, ValueError): face = None
    factor = None; kind = "unadjusted"
    m = BONUS.search(subject)
    if m:
        new, held = map(int, m.groups())
        if held: factor, kind = (new + held) / held, "bonus"
    elif (m := SPLIT_FV.search(subject)):
        old, new = map(float, m.groups())
        if new: factor, kind = old / new, "split"
    elif (m := SPLIT_RATIO.search(subject)):
        a, b = map(int, m.groups())
        if a and b: factor, kind = max(a,b) / min(a,b), "split"
    elif (m := CONSOL.search(subject)):
        old, new = map(float, m.groups())
        if old and new: factor, kind = old / new, "consolidation"
    elif "dividend" in subject.lower() or re.search(r"\bdivdend\b", subject, re.I):
        amount = _parse_rupee_dividend_sum(subject)
        if amount is None and face and (m := PCT_DIV.search(subject)): amount = face * float(m.group(1)) / 100
        if amount and amount > 0: kind, factor = "dividend", amount
    elif re.search(r"rights|demerger|spin.?off|merger|buy.?back|capital reduction|redemption", subject, re.I):
        kind = "complex_unadjusted"
    return {"symbol":symbol,"ex_date":exdate,"subject":subject,"kind":kind,"factor":factor,"source":"NSE corporate-actions API"}

def adjust(payload, records):
    raw_data = payload.get("data")
    if not isinstance(raw_data, dict) or not raw_data:
        raise ValueError("canonical EOD data missing")
    if payload.get("adjusted") is True:
        raise ValueError("input EOD data is already adjusted; refusing a second adjustment")
    all_rows = [row for rows in raw_data.values() if isinstance(rows, list) for row in rows]
    if not all_rows:
        raise ValueError("canonical EOD history has no price rows")
    for row in all_rows:
        if not isinstance(row, (list, tuple)) or len(row) != 6 or parse_date(row[0]) != row[0]:
            raise ValueError("canonical EOD row has an invalid date or shape")
        values = row[1:]
        if any(not isinstance(value, (int, float)) or not math.isfinite(float(value)) for value in values):
            raise ValueError("canonical EOD row contains a non-finite numeric value")
        open_price, high_price, low_price, close_price, volume = map(float, values)
        if min(open_price, high_price, low_price, close_price) <= 0 or volume < 0 or low_price > min(open_price, close_price) or high_price < max(open_price, close_price):
            raise ValueError("canonical EOD row violates OHLCV constraints")
    latest_session = max(row[0] for row in all_rows)
    events = [classify(r) for r in records if isinstance(r, dict)]
    # NSE can repeat an action across source pages. Deduplicate exact symbol/date/subject
    # matches before multiplying adjustment factors.
    unique_by_key = {}
    conflicted_keys = set()
    duplicate_conflicts = []
    for event in events:
        key = (
            event.get("symbol"),
            event.get("ex_date"),
            re.sub(r"\s+", " ", str(event.get("subject") or "").strip().lower()),
        )
        if key in conflicted_keys:
            continue
        previous = unique_by_key.get(key)
        if previous is None:
            unique_by_key[key] = event
        elif (previous.get("kind"), previous.get("factor")) != (event.get("kind"), event.get("factor")):
            unique_by_key.pop(key, None)
            conflicted_keys.add(key)
            if not event.get("ex_date") or event["ex_date"] <= latest_session:
                duplicate_conflicts.append({**event, "reason": "Duplicate source records disagree on classification/factor; not adjusted", "conflict_with": {"kind": previous.get("kind"), "factor": previous.get("factor"), "subject": previous.get("subject"), "source": previous.get("source")}})
    unique_events = list(unique_by_key.values())

    by_symbol = {}
    unresolved = list(duplicate_conflicts)
    for event in unique_events:
        symbol, ex_date = event.get("symbol"), event.get("ex_date")
        if not symbol or not ex_date:
            unresolved.append({**event, "reason": "Missing or invalid symbol/ex-date; event left unadjusted"})
            continue
        if ex_date > latest_session:
            continue
        if symbol not in raw_data:
            unresolved.append({**event, "reason": "Symbol is not present in the canonical EOD history"})
            continue
        if event["kind"] == "complex_unadjusted":
            unresolved.append({**event, "reason": "Terms require non-standard valuation; not guessed"})
            continue
        if event["kind"] == "unadjusted":
            unresolved.append({**event, "reason": "No validated adjustment pattern matched; event left unadjusted"})
            continue
        by_symbol.setdefault(symbol, []).append(event)

    adjusted = {}
    applied = 0
    for symbol, source_rows in raw_data.items():
        if not isinstance(source_rows, list) or not source_rows:
            raise ValueError("Empty or malformed EOD history for " + str(symbol))
        rows = sorted(source_rows, key=lambda r: r[0])
        mapped = by_symbol.get(symbol, [])
        events_for = {}
        closes = {r[0]: r[4] for r in rows}
        dates = [r[0] for r in rows]
        for event in mapped:
            if event["kind"] == "dividend":
                previous_close = next((closes[day] for day in reversed(dates) if day < event["ex_date"]), None)
                amount = event.get("factor")
                if previous_close is None or not isinstance(amount, (int, float)) or not (0 < amount < previous_close):
                    unresolved.append({**event, "reason": "Dividend amount cannot be converted to a valid theoretical ex-date factor"})
                    continue
                price_multiplier = previous_close / (previous_close - amount)
                volume_multiplier = 1.0
            else:
                try:
                    price_multiplier = float(event["factor"])
                    volume_multiplier = price_multiplier
                except (TypeError, ValueError, KeyError):
                    unresolved.append({**event, "reason": "Recognized event has no numeric adjustment factor"})
                    continue
            if not math.isfinite(price_multiplier) or price_multiplier <= 0 or price_multiplier > 1000:
                unresolved.append({**event, "reason": "Invalid adjustment multiplier"})
                continue
            events_for.setdefault(event["ex_date"], []).append((price_multiplier, volume_multiplier))
            applied += 1
        output_rows = []
        for row in rows:
            day, open_price, high_price, low_price, close_price, volume = row
            prior = [pair for ex_date, factors in events_for.items() if day < ex_date for pair in factors]
            price_factor = math.prod(pair[0] for pair in prior)
            volume_factor = math.prod(pair[1] for pair in prior)
            output_rows.append([
                day, open_price / price_factor, high_price / price_factor,
                low_price / price_factor, close_price / price_factor,
                volume * volume_factor,
            ])
        adjusted[symbol] = output_rows

    unresolved.sort(key=lambda event: (
        str(event.get("ex_date") or ""), str(event.get("symbol") or ""),
        str(event.get("kind") or ""), str(event.get("subject") or ""),
    ))
    result = dict(payload)
    result["raw_data"] = raw_data
    result["data"] = adjusted
    result["adjusted"] = bool(applied)
    result["adjustment_complete"] = not unresolved
    result["adjustment_status"] = ("complete" if applied and not unresolved else
                                   "partial" if applied else
                                   "raw_unadjusted" if unresolved else "no_applicable_actions")
    result["adjustment_provenance"] = {
        "method": "backward-adjusted OHLCV for validated events only; unresolved events remain unadjusted and raw bars are preserved in raw_data",
        "source": "NSE corporate-actions API",
        "events_received": len(records),
        "events_unique": len(unique_events),
        "duplicate_conflicts": len(duplicate_conflicts),
        "events_applied": applied,
        "events_unresolved": len(unresolved),
        "unresolved_events": unresolved,
        "source_terms_status": "not_assessed",
        "as_of": latest_session,
    }
    return result

def unresolved_diagnostics(events):
    """Return deterministic reason/kind counts and a small auditable sample."""
    counts = {}
    for event in events:
        key = (event.get("kind") or "unknown", event.get("reason") or "unspecified")
        counts[key] = counts.get(key, 0) + 1
    summary = [
        {"kind": kind, "reason": reason, "count": count}
        for (kind, reason), count in sorted(counts.items())
    ]
    samples = [
        {"symbol": e.get("symbol"), "ex_date": e.get("ex_date"),
         "kind": e.get("kind"), "subject": e.get("subject"),
         "reason": e.get("reason")}
        for e in events[:12]
    ]
    return {"summary": summary, "samples": samples}

def main():
    if len(sys.argv) != 3: raise SystemExit("Usage: adjust_eod.py <canonical-eod.json> <output.json>")
    source, target = sys.argv[1:]
    with open(source, encoding="utf-8") as handle:
        payload = json.load(handle)
    if payload.get("adjusted") is True:
        raise ValueError("Input EOD file is already adjusted")
    rows = [r for bars in payload.get("data", {}).values() for r in bars]
    if not rows:
        raise ValueError("Input EOD file has no price rows")
    start = min(r[0] for r in rows)
    end = max(r[0] for r in rows)
    transport = "direct"
    try:
        actions = fetch_actions(start, end)
    except Exception as exc:
        print(f"Direct NSE corporate-actions fetch unavailable ({type(exc).__name__}); falling back to nselib.")
        actions = fetch_actions_via_nselib(start, end)
        transport = "nselib"
    # An empty, successfully fetched action set is a valid no-applicable-actions state.
    result = adjust(payload, actions)
    result["adjustment_provenance"]["transport"] = transport
    target_path = Path(target)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = target_path.with_suffix(target_path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(result, handle, separators=(",", ":"))
    temporary.replace(target_path)
    print("Corporate actions:", result["adjustment_provenance"]["events_received"], "received;",
          result["adjustment_provenance"]["events_applied"], "applied;",
          len(result["adjustment_provenance"]["unresolved_events"]), "unresolved;",
          "transport=" + transport)
    diagnostics = unresolved_diagnostics(result["adjustment_provenance"]["unresolved_events"])
    print("Corporate-action unresolved breakdown:", json.dumps(diagnostics["summary"], ensure_ascii=False, sort_keys=True))
    print("Corporate-action unresolved samples:", json.dumps(diagnostics["samples"], ensure_ascii=False, sort_keys=True))

if __name__ == "__main__": main()
