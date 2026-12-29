#!/usr/bin/env python3
"""Build a compact, license-clean client search index over published site datasets.

Indexes official exchange filings (live-events.json), concall index metadata
(concall-index.json — never mirrors third-party summary bodies), NSE bulk/block
deals (live-deals.json), and company master metadata (company-master.json).
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
import re
import sys

SAFE_FILING_RE = re.compile(r"^https://(?:www\.)?(?:bseindia|nseindia|nsearchives\.nseindia)\.(?:com|in)/")
SAFE_GH_BLOB_RE = re.compile(r"^https://github\.com/prasoonvj-del/concalls/blob/[0-9a-f]{40}/summaries/")
SAFE_GH_RAW_RE = re.compile(r"^https://raw\.githubusercontent\.com/prasoonvj-del/concalls/[0-9a-f]{40}/summaries/")


def read_json(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def build(site_dir: Path) -> dict:
    data_dir = site_dir / "data"
    items: list[dict] = []
    counts = {"company": 0, "filing": 0, "concall": 0, "deal": 0}

    master = read_json(data_dir / "company-master.json")
    master_rows = [r for r in master.get("companies", []) if isinstance(r, dict)]
    isin_to_nse: dict[str, str] = {}
    for row in master_rows:
        ex = str(row.get("exchange") or "").upper()
        raw_sym = str(row.get("symbol") or "").strip().upper()
        src_sym = str(row.get("source_symbol") or "").strip().upper()
        isin = str(row.get("isin") or "").strip().upper()
        if (ex == "XNSE" or raw_sym.endswith(".NS")) and isin:
            canon = src_sym or re.sub(r"\.NS$", "", raw_sym)
            if canon and not canon.endswith(".BO"):
                isin_to_nse.setdefault(isin, canon)
    seen_sym: set[str] = set()
    for row in master_rows:
        raw_sym = str(row.get("symbol") or "").strip().upper()
        if not raw_sym:
            continue
        ex = str(row.get("exchange") or "").upper()
        src_sym = str(row.get("source_symbol") or "").strip().upper()
        isin = str(row.get("isin") or "").strip().upper()
        if (ex == "XBOM" or raw_sym.endswith(".BO")) and isin in isin_to_nse:
            continue
        if ex == "XNSE" or raw_sym.endswith(".NS"):
            sym = src_sym or re.sub(r"\.NS$", "", raw_sym)
        elif ex == "XBOM" or raw_sym.endswith(".BO"):
            sym = isin_to_nse.get(isin) or raw_sym
        else:
            sym = isin_to_nse.get(isin) or src_sym or raw_sym
        if not sym or sym in seen_sym:
            continue
        seen_sym.add(sym)
        items.append({
            "k": "company",
            "s": sym,
            "n": str(row.get("company_name") or "").strip()[:120],
            "sec": str(row.get("sector") or "").strip()[:60],
            "grp": str(row.get("group") or "").strip()[:80],
            "sub": str(row.get("sub_industry") or "").strip()[:80],
            "isin": isin[:16],
        })
        counts["company"] += 1

    # New listings often reach the exchange master before the company directory.
    listings = read_json(data_dir / "listing-dates.json")
    for raw_sym, record in (listings.get("records") or {}).items():
        sym = str(raw_sym or "").strip().upper()
        if not sym or sym in seen_sym or not isinstance(record, dict):
            continue
        seen_sym.add(sym)
        items.append({"k": "company", "s": sym, "n": str(record.get("companyName") or "")[:120],
                      "isin": str(record.get("isin") or "")[:16]})
        counts["company"] += 1

    events = read_json(data_dir / "live-events.json")
    for ev in events.get("events", []):
        if not isinstance(ev, dict):
            continue
        sym = str(ev.get("symbol") or "").strip().upper()
        date = str(ev.get("date") or "").strip()[:10]
        if not sym or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            continue
        url = str(ev.get("url") or "").strip()
        summary = str(ev.get("summary") or ev.get("title") or "").strip()[:220]
        title = str(ev.get("title") or "").strip()[:140]
        tags = [str(t)[:32] for t in (ev.get("tags") or []) if isinstance(t, str)][:6]
        row = {"k": "filing", "d": date, "s": sym, "t": tags, "x": summary}
        if title and title != summary:
            row["ti"] = title
        if SAFE_FILING_RE.match(url):
            row["u"] = url
        items.append(row)
        counts["filing"] += 1

    concalls = read_json(data_dir / "concall-index.json")
    companies = concalls.get("companies") or {}
    if isinstance(companies, dict):
        for sym_raw, calls in companies.items():
            sym = str(sym_raw or "").strip().upper()
            if not sym or not isinstance(calls, list):
                continue
            for c in calls:
                if not isinstance(c, dict):
                    continue
                date = str(c.get("date") or "").strip()[:10]
                row = {
                    "k": "concall",
                    "d": date,
                    "s": sym,
                    "p": str(c.get("period") or "")[:24],
                    "c": str(c.get("company") or "")[:100],
                }
                model = str(c.get("note_model") or "")[:60]
                if model:
                    row["m"] = model
                nu = str(c.get("note_url") or "")
                nr = str(c.get("note_raw_url") or "")
                pdf = str(c.get("pdf") or "")
                if SAFE_GH_BLOB_RE.match(nu):
                    row["v"] = nu
                if SAFE_GH_RAW_RE.match(nr):
                    row["r"] = nr
                if SAFE_FILING_RE.match(pdf):
                    row["f"] = pdf
                unv = c.get("note_unverified")
                if isinstance(unv, list) and unv:
                    row["fl"] = len(unv)
                items.append(row)
                counts["concall"] += 1

    def _safe_val(v):
        if v is None or isinstance(v, bool) or str(v).strip() == "":
            return None
        try:
            x = float(v)
            return x if x == x and abs(x) != float("inf") else None
        except (TypeError, ValueError):
            return None

    deals = read_json(data_dir / "live-deals.json")
    deal_rows = [r for r in deals.get("rows", []) if isinstance(r, dict)]
    deal_rows.sort(key=lambda r: (str(r.get("date") or ""), _safe_val(r.get("valueCr")) or float("-inf")), reverse=True)
    for d in deal_rows[:2500]:
        sym = str(d.get("symbol") or "").strip().upper()
        date = str(d.get("date") or "").strip()[:10]
        if not sym or not date:
            continue
        val_cr = _safe_val(d.get("valueCr"))
        items.append({
            "k": "deal",
            "d": date,
            "s": sym,
            "side": str(d.get("side") or "").lower()[:6],
            "dt": str(d.get("dealType") or "").upper()[:8],
            "cl": str(d.get("investor") or "").strip()[:100],
            "val": round(val_cr, 2) if val_cr is not None else None,
        })
        counts["deal"] += 1

    return {
        "schema": "t1-search-index-v1",
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "counts": counts,
        "total": len(items),
        "notes": "Metadata and official filing links only. Third-party concall summary bodies are not mirrored; they load on demand.",
        "items": items,
    }


def main(argv: list[str]) -> int:
    site_dir = Path(argv[1] if len(argv) > 1 else "_site")
    out = site_dir / "data" / "search-index.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = build(site_dir)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    tmp = out.with_suffix(".json.tmp")
    tmp.write_text(encoded, encoding="utf-8")
    tmp.replace(out)
    print(f"Built search index: {out} ({len(encoded):,} bytes) counts={payload['counts']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
