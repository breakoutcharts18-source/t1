"""Back-adjust EOD OHLCV using a pinned, pre-published GitHub corporate-action catalogue.

No NSE endpoint or API is called. Raw prices remain in raw_data. The current
upstream catalogue covers split, bonus and consolidation events only; missing
cash-dividend and other event coverage is disclosed, never inferred as absent.
"""
import csv
import datetime as dt
import json
import math
import re
from pathlib import Path
import sys

SOURCE_NAME = "EkDost NSE GitHub mirror"
SOURCE_SCOPE = ["bonus", "split", "consolidation"]
SOURCE_EXCLUDED = ["cash_dividend", "rights", "demerger", "merger", "buyback"]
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

def load_published_actions(path, source_commit):
    """Read the upstream-published, prebuilt corporate-action catalogue; never call NSE endpoints."""
    if not re.fullmatch(r"[0-9a-f]{40}", str(source_commit or "")):
        raise ValueError("A pinned GitHub source commit is required for corporate actions")
    records = []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        required = {"symbol", "exdate", "subject", "series"}
        if not reader.fieldnames or not required.issubset({x.strip().lower() for x in reader.fieldnames}):
            raise ValueError("Published corporate-action CSV has an unexpected schema")
        for row in reader:
            normalized = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
            symbol = str(normalized.get("symbol") or "").strip().upper()
            series = str(normalized.get("series") or "").strip().upper()
            ex_date = parse_date(normalized.get("exdate"))
            subject = str(normalized.get("subject") or "").strip()
            if not symbol or not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol):
                continue
            if series not in {"EQ", "BE"} or not ex_date or not subject:
                continue
            records.append({
                "symbol": symbol, "exdate": ex_date, "subject": subject,
                "source": SOURCE_NAME, "source_commit": source_commit,
            })
    if not records:
        raise ValueError("Published corporate-action CSV contains no usable EQ/BE records")
    dates = [x["exdate"] for x in records]
    coverage = {
        "complete": False,
        "scope": SOURCE_SCOPE,
        "excluded_types": SOURCE_EXCLUDED,
        "first_date": min(dates),
        "last_date": max(dates),
        "records": len(records),
        "note": "Upstream catalogue publishes split, bonus and consolidation events; it does not claim complete cash-dividend, rights, demerger, merger or buyback coverage.",
    }
    return records, {"source": SOURCE_NAME, "source_commit": source_commit, "coverage": coverage}


def classify(record):
    subject = str(record.get("subject") or record.get("SUBJECT") or "").strip()
    symbol = str(record.get("symbol") or record.get("SYMBOL") or "").strip().upper()
    exdate = parse_date(record.get("exDate") or record.get("exdate") or record.get("recDate") or record.get("recordDate"))
    face = record.get("faceVal") or record.get("FACE VALUE")
    try: face = float(face) if face not in (None, "") else None
    except (TypeError, ValueError): face = None
    factor = None; kind = "unadjusted"
    has_div = "dividend" in subject.lower() or bool(re.search(r"\bdivdend\b", subject, re.I))
    has_split = bool(SPLIT_FV.search(subject) or SPLIT_RATIO.search(subject))
    has_bonus = bool(BONUS.search(subject))
    has_consol = bool(CONSOL.search(subject))
    has_complex = bool(re.search(r"rights|demerger|spin.?off|merger|buy.?back|capital reduction|redemption", subject, re.I))
    if sum((has_bonus, has_split, has_consol, has_div, has_complex)) > 1:
        kind = "complex_unadjusted"
    elif has_bonus:
        m = BONUS.search(subject)
        new, held = map(int, m.groups())
        if held > 0 and new > 0: factor, kind = (new + held) / held, "bonus"
    elif (m := SPLIT_FV.search(subject)):
        old, new = map(float, m.groups())
        if new > 0 and old > new: factor, kind = old / new, "split"
    elif (m := SPLIT_RATIO.search(subject)):
        a, b = map(int, m.groups())
        if a > 0 and b > 0 and a != b: factor, kind = max(a,b) / min(a,b), "split"
    elif (m := CONSOL.search(subject)):
        old, new = map(float, m.groups())
        if old > 0 and new > old: factor, kind = old / new, "consolidation"
    elif has_div:
        amount = _parse_rupee_dividend_sum(subject)
        if amount is None and face:
            pcts = [float(p) for p in PCT_DIV.findall(subject)]
            if pcts and all(p > 0 for p in pcts):
                amount = face * sum(pcts) / 100
        if amount and amount > 0: kind, factor = "dividend", amount
    elif has_complex:
        kind = "complex_unadjusted"
    return {"symbol":symbol,"ex_date":exdate,"subject":subject,"kind":kind,"factor":factor,"source":str(record.get("source") or SOURCE_NAME)}

def adjust(payload, records, source_info=None):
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
            if event["ex_date"] <= dates[0]:
                continue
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
    source_info = source_info or {"source": SOURCE_NAME, "source_commit": None, "coverage": None}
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
        "source": source_info.get("source", SOURCE_NAME),
        "source_commit": source_info.get("source_commit"),
        "source_coverage": source_info.get("coverage"),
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
    if len(sys.argv) != 5:
        raise SystemExit("Usage: adjust_eod.py <canonical-eod.json> <output.json> <published-corpactions.csv> <source-commit-sha>")
    source, target, actions_csv, source_commit = sys.argv[1:]
    with open(source, encoding="utf-8") as handle:
        payload = json.load(handle)
    if payload.get("adjusted") is True:
        raise ValueError("Input EOD file is already adjusted")
    rows = [r for bars in payload.get("data", {}).values() for r in bars]
    if not rows:
        raise ValueError("Input EOD file has no price rows")
    actions, source_info = load_published_actions(actions_csv, source_commit)
    result = adjust(payload, actions, source_info)
    result["adjustment_provenance"]["transport"] = "github_published_snapshot"
    target_path = Path(target)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = target_path.with_suffix(target_path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(result, handle, separators=(",", ":"))
    temporary.replace(target_path)
    print("Corporate actions:", result["adjustment_provenance"]["events_received"], "published;",
          result["adjustment_provenance"]["events_applied"], "applied;",
          len(result["adjustment_provenance"]["unresolved_events"]), "unresolved;",
          "source_commit=" + source_commit)
    print("Corporate-action source coverage:", json.dumps(source_info["coverage"], ensure_ascii=False, sort_keys=True))
    diagnostics = unresolved_diagnostics(result["adjustment_provenance"]["unresolved_events"])
    print("Corporate-action unresolved breakdown:", json.dumps(diagnostics["summary"], ensure_ascii=False, sort_keys=True))
    print("Corporate-action unresolved samples:", json.dumps(diagnostics["samples"], ensure_ascii=False, sort_keys=True))

if __name__ == "__main__": main()
