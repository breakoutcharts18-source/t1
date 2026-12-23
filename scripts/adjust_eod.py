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
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import http.cookiejar

HOME = "https://www.nseindia.com/"
API = "https://www.nseindia.com/api/corporates-corporateActions"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
BONUS = re.compile(r"bonus\s*(?:issue\s*)?(\d+)\s*:\s*(\d+)", re.I)
SPLIT_FV = re.compile(r"face\s*value\s*split.*?from\s*(?:rs\.?|re\.?)?\s*(\d+(?:\.\d+)?).*?to\s*(?:rs\.?|re\.?)?\s*(\d+(?:\.\d+)?)", re.I)
SPLIT_RATIO = re.compile(r"(?:split|sub-division).*?(\d+)\s*(?:for|:|/)\s*(\d+)", re.I)
CONSOL = re.compile(r"consolidat\w*.*?(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?).*?to\s+(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?)", re.I)
DIV = re.compile(r"^(?:special\s+)?(?:interim\s+)?div(?:idend)?\s*[-:]\s*(?:rs\.?|re\.?)\s*(\d+(?:\.\d+)?)\s*per\s*sh", re.I)
PCT_DIV = re.compile(r"div(?:idend)?\s*[-:]?\s*(\d+(?:\.\d+)?)\s*%", re.I)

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
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept, "Referer": HOME})
        with opener.open(req, timeout=25) as response: return response.read(20_000_001)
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
        m = DIV.match(subject)
        amount = float(m.group(1)) if m else None
        if amount is None and face and (m := PCT_DIV.search(subject)): amount = face * float(m.group(1)) / 100
        if amount and amount > 0: kind, factor = "dividend", amount
    elif re.search(r"rights|demerger|spin.?off|merger|buy.?back|capital reduction|redemption", subject, re.I):
        kind = "complex_unadjusted"
    return {"symbol":symbol,"ex_date":exdate,"subject":subject,"kind":kind,"factor":factor,"source":"NSE corporate-actions API"}

def adjust(payload, records):
    raw_data = payload.get("data")
    if not isinstance(raw_data, dict): raise ValueError("canonical EOD data missing")
    events = [classify(r) for r in records]
    by_symbol = {}
    for e in events:
        if e["symbol"] and e["ex_date"]: by_symbol.setdefault(e["symbol"], []).append(e)
    adjusted = {}; unresolved = []; applied = 0
    for symbol, rows in raw_data.items():
        rows = sorted(rows, key=lambda r:r[0])
        mapped = []
        for e in by_symbol.get(symbol, []):
            if e["ex_date"] <= rows[-1][0] and e["kind"] not in ("unadjusted","complex_unadjusted"):
                mapped.append(e)
            elif e["ex_date"] <= rows[-1][0] and e["kind"] == "complex_unadjusted":
                unresolved.append({**e,"reason":"Terms require non-standard valuation; not guessed"})
        events_for = {}
        closes = {r[0]:r[4] for r in rows}
        dates = [r[0] for r in rows]
        for e in mapped:
            if e["kind"] == "dividend":
                prev = next((closes[d] for d in reversed(dates) if d < e["ex_date"]), None)
                if prev is None or not (0 < e["factor"] < prev):
                    unresolved.append({**e,"reason":"Dividend amount cannot be converted to a valid theoretical ex-date factor"})
                    continue
                price_multiplier = prev / (prev - e["factor"])
                volume_multiplier = 1.0
            else:
                price_multiplier = float(e["factor"])
                volume_multiplier = float(e["factor"])
            if not math.isfinite(price_multiplier) or price_multiplier <= 0 or price_multiplier > 1000:
                unresolved.append({**e,"reason":"Invalid adjustment multiplier"}); continue
            events_for.setdefault(e["ex_date"], []).append((price_multiplier, volume_multiplier))
            applied += 1
        out = []
        for row in rows:
            day,o,h,l,c,v = row
            prior = [pair for ex, fs in events_for.items() if day < ex for pair in fs]
            price_factor = math.prod(pair[0] for pair in prior)
            volume_factor = math.prod(pair[1] for pair in prior)
            out.append([day,o/price_factor,h/price_factor,l/price_factor,c/price_factor,v*volume_factor])
        adjusted[symbol] = out
    result = dict(payload)
    result["raw_data"] = raw_data
    result["data"] = adjusted
    result["adjusted"] = True
    result["adjustment_provenance"] = {
        "method":"backward-adjusted OHLCV to latest session; raw bars preserved in raw_data",
        "source":"NSE corporate-actions API",
        "events_received":len(records),
        "events_applied":applied,
        "unresolved_events":unresolved,
        "as_of":payload.get("provenance",{}).get("latest_session")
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
    payload = json.load(open(source, encoding="utf-8"))
    rows = [r for bars in payload["data"].values() for r in bars]
    start = min(r[0] for r in rows)
    end = max(r[0] for r in rows)
    transport = "direct"
    try:
        actions = fetch_actions(start, end)
    except Exception as exc:
        print(f"Direct NSE corporate-actions fetch unavailable ({type(exc).__name__}); falling back to nselib.")
        actions = fetch_actions_via_nselib(start, end)
        transport = "nselib"
    if not actions: raise ValueError('NSE corporate-actions API returned no records; refusing to mark raw prices adjusted')
    result = adjust(payload, actions)
    result["adjustment_provenance"]["transport"] = transport
    json.dump(result, open(target,"w",encoding="utf-8"), separators=(",",":"))
    print("Corporate actions:", result["adjustment_provenance"]["events_received"], "received;",
          result["adjustment_provenance"]["events_applied"], "applied;",
          len(result["adjustment_provenance"]["unresolved_events"]), "unresolved;",
          "transport=" + transport)
    diagnostics = unresolved_diagnostics(result["adjustment_provenance"]["unresolved_events"])
    print("Corporate-action unresolved breakdown:", json.dumps(diagnostics["summary"], ensure_ascii=False, sort_keys=True))
    print("Corporate-action unresolved samples:", json.dumps(diagnostics["samples"], ensure_ascii=False, sort_keys=True))

if __name__ == "__main__": main()
