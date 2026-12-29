#!/usr/bin/env python3
"""Build immutable company master (t1-catalyst-companies-v1) for Events & Catalysts.

Key invariant: `company_id` (CMP-XXXXXXXX) is NEVER the ISIN. When an ISIN changes
(e.g. split/capital reduction) or a ticker changes, the existing `company_id` is
preserved from `--previous` and the old ISIN/symbol is retained in history arrays.
`sector_index` stays null until a licensed official index series is configured.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from adapters import ISIN_RE, clean_text, valid_date, valid_symbol

SCHEMA = "t1-catalyst-companies-v1"
BSE_RE = re.compile(r"^\d{6}$")


def _slug(text: str) -> str:
    s = re.sub(r"[^A-Z0-9]+", "-", str(text or "").upper()).strip("-")
    return s[:48] or "UNCLASSIFIED"


def _make_company_id(seed: str, used: set[str]) -> str:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:8].upper()
    cid = f"CMP-{digest}"
    salt = 1
    while cid in used:
        digest = hashlib.sha256(f"{seed}#{salt}".encode("utf-8")).hexdigest()[:8].upper()
        cid = f"CMP-{digest}"
        salt += 1
    used.add(cid)
    return cid


def _read_json(path: Path | None) -> dict[str, Any]:
    if not path or not path.is_file():
        return {}
    try:
        obj = json.loads(path.read_text(encoding="utf-8"))
        return obj if isinstance(obj, dict) else {}
    except (OSError, ValueError):
        return {}


def _append_history(
    hist: list[dict[str, Any]],
    key: str,
    value: str,
    as_of: str,
) -> list[dict[str, Any]]:
    if not value:
        return hist
    out = [dict(h) for h in hist if isinstance(h, dict) and h.get(key)]
    if not out:
        return [{key: value, "from": as_of or None, "to": None}]
    if out[-1].get(key) == value:
        return out
    if out[-1].get("to") is None and as_of:
        out[-1]["to"] = as_of
    out.append({key: value, "from": as_of or None, "to": None})
    return out


def _extract_bse_codes_from_taxonomy(taxonomy: dict[str, Any]) -> dict[str, str]:
    """Return {ISIN: 6-digit BSE code} strictly for unambiguous XBOM entries."""
    raw_map = taxonomy.get("map")
    if not isinstance(raw_map, dict):
        return {}
    by_isin: dict[str, set[str]] = {}
    for code, entry in raw_map.items():
        if not BSE_RE.fullmatch(str(code)) or not isinstance(entry, list) or len(entry) < 6:
            continue
        if str(entry[5]).upper() != "XBOM":
            continue
        isin = str(entry[4] or "").strip().upper()
        if ISIN_RE.fullmatch(isin):
            by_isin.setdefault(isin, set()).add(str(code))
    return {isin: next(iter(codes)) for isin, codes in by_isin.items() if len(codes) == 1}


def _extract_bse_codes_from_concalls(concalls: dict[str, Any]) -> dict[str, str]:
    """Return {NSE_SYMBOL: 6-digit BSE code} where each code uniquely maps to one symbol."""
    companies = concalls.get("companies")
    if not isinstance(companies, dict):
        return {}
    sym_codes: dict[str, set[str]] = {}
    code_syms: dict[str, set[str]] = {}
    for raw_sym, calls in companies.items():
        sym = valid_symbol(raw_sym)
        if not sym or not isinstance(calls, list):
            continue
        for c in calls:
            if not isinstance(c, dict):
                continue
            code = str(c.get("code") or "").strip()
            if BSE_RE.fullmatch(code):
                sym_codes.setdefault(sym, set()).add(code)
                code_syms.setdefault(code, set()).add(sym)
    out: dict[str, str] = {}
    for sym, codes in sym_codes.items():
        if len(codes) == 1:
            code = next(iter(codes))
            if len(code_syms.get(code, ())) == 1:
                out[sym] = code
    return out


def _extract_symbol_history(sym_hist_doc: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Extract {current_symbol: [{symbol, from, to}, ...]} from nse-symbol-history.json."""
    out: dict[str, list[dict[str, Any]]] = {}
    # Official schema from import_nse_symbol_history.py: {"securities": [{"currentSymbol", "events": [{"oldSymbol", "newSymbol", "effectiveDate"}]}]}
    securities = sym_hist_doc.get("securities")
    if isinstance(securities, list):
        for sec in securities:
            if not isinstance(sec, dict):
                continue
            cur = valid_symbol(sec.get("currentSymbol") or sec.get("symbol"))
            events = sec.get("events")
            if not cur or not isinstance(events, list):
                continue
            for ev in events:
                if not isinstance(ev, dict):
                    continue
                old_s = valid_symbol(ev.get("oldSymbol") or ev.get("old_symbol"))
                eff = valid_date(ev.get("effectiveDate") or ev.get("date"))
                if old_s and old_s != cur:
                    out.setdefault(cur, []).append({"symbol": old_s, "from": None, "to": eff or None})
    changes = sym_hist_doc.get("changes") or sym_hist_doc.get("records") or sym_hist_doc.get("history")
    if isinstance(changes, dict):
        for raw_sym, items in changes.items():
            sym = valid_symbol(raw_sym)
            if not sym or not isinstance(items, list):
                continue
            for it in items:
                if isinstance(it, dict):
                    old_s = valid_symbol(it.get("oldSymbol") or it.get("old_symbol") or it.get("from_symbol") or it.get("symbol"))
                    eff = valid_date(it.get("effectiveDate") or it.get("date") or it.get("to"))
                    if old_s and old_s != sym:
                        out.setdefault(sym, []).append({"symbol": old_s, "from": None, "to": eff or None})
    elif isinstance(changes, list):
        for it in changes:
            if not isinstance(it, dict):
                continue
            new_s = valid_symbol(it.get("newSymbol") or it.get("new_symbol") or it.get("symbol"))
            old_s = valid_symbol(it.get("oldSymbol") or it.get("old_symbol") or it.get("previousSymbol"))
            eff = valid_date(it.get("effectiveDate") or it.get("changeDate") or it.get("date"))
            if new_s and old_s and new_s != old_s:
                out.setdefault(new_s, []).append({"symbol": old_s, "from": None, "to": eff or None})
    return out


def _load_security_master_csv(path: Path | None) -> dict[str, dict[str, str]]:
    """Read raw MIT nse-security-master CSV preserving both mainboard (EQ/BE/BZ) and SME (SM/ST/SZ) series."""
    if not path or not path.is_file():
        return {}
    out: dict[str, dict[str, str]] = {}
    allowed_series = {"EQ", "BE", "BZ", "SM", "ST", "SZ"}
    try:
        with path.open("r", encoding="utf-8-sig", errors="ignore", newline="") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                sym = valid_symbol(row.get("current_symbol") or row.get("symbol"))
                series = clean_text(row.get("series"), 4).upper()
                if not sym or series not in allowed_series:
                    continue
                isin = str(row.get("isin") or "").strip().upper()
                listed = valid_date(row.get("listing_date"))
                item = {
                    "series": series,
                    "isin": isin if ISIN_RE.fullmatch(isin) else "",
                    "listingDate": listed,
                    "companyName": clean_text(row.get("company_name"), 140),
                }
                prev = out.get(sym)
                if prev is None or (series == "EQ" and prev["series"] != "EQ") or (
                    series in {"SM", "ST", "SZ"} and prev["series"] not in {"EQ", "BE", "BZ"}
                ):
                    out[sym] = item
    except OSError:
        return {}
    return out


def build_company_master(
    *,
    company_master: dict[str, Any] | None = None,
    taxonomy: dict[str, Any] | None = None,
    listing_dates: dict[str, Any] | None = None,
    security_master_rows: dict[str, dict[str, str]] | None = None,
    concalls: dict[str, Any] | None = None,
    symbol_history_doc: dict[str, Any] | None = None,
    previous: dict[str, Any] | None = None,
    as_of_date: str = "",
) -> dict[str, Any]:
    as_of = valid_date(as_of_date) or (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d")
    company_master = company_master or {}
    taxonomy = taxonomy or {}
    listing_dates = listing_dates or {}
    security_master_rows = security_master_rows or {}
    concalls = concalls or {}
    symbol_history_doc = symbol_history_doc or {}
    previous = previous or {}

    prev_list = previous.get("companies") if isinstance(previous.get("companies"), list) else []
    prev_by_sym: dict[str, dict[str, Any]] = {}
    prev_by_isin: dict[str, dict[str, Any]] = {}
    used_ids: set[str] = set()
    for p in prev_list:
        if not isinstance(p, dict) or not p.get("company_id"):
            continue
        used_ids.add(str(p["company_id"]))
        if p.get("nse_symbol"):
            prev_by_sym[str(p["nse_symbol"]).upper()] = p
        for sh in (p.get("symbol_history") or []):
            if isinstance(sh, dict) and sh.get("symbol"):
                prev_by_sym.setdefault(str(sh["symbol"]).upper(), p)
        if p.get("isin_current"):
            prev_by_isin[str(p["isin_current"]).upper()] = p
        for ih in (p.get("isin_history") or []):
            if isinstance(ih, dict) and ih.get("isin"):
                prev_by_isin.setdefault(str(ih["isin"]).upper(), p)

    bse_from_tax = _extract_bse_codes_from_taxonomy(taxonomy)
    bse_from_calls = _extract_bse_codes_from_concalls(concalls)
    ext_sym_hist = _extract_symbol_history(symbol_history_doc)
    concall_companies = concalls.get("companies") if isinstance(concalls.get("companies"), dict) else {}
    listing_recs = dict(listing_dates.get("records") if isinstance(listing_dates.get("records"), dict) else {})
    # Merge full MIT security master (including Emerge SME SM/ST/SZ and BZ series)
    for sym, rec in security_master_rows.items():
        if sym not in listing_recs:
            listing_recs[sym] = rec
        elif isinstance(listing_recs[sym], dict) and isinstance(rec, dict):
            merged_rec = dict(listing_recs[sym])
            for k, v in rec.items():
                if v not in (None, "") and not merged_rec.get(k):
                    merged_rec[k] = v
            listing_recs[sym] = merged_rec

    tax_sectors = taxonomy.get("sectors") if isinstance(taxonomy.get("sectors"), list) else []
    tax_groups = taxonomy.get("groups") if isinstance(taxonomy.get("groups"), list) else []
    tax_subs = taxonomy.get("subIndustries") if isinstance(taxonomy.get("subIndustries"), list) else []
    tax_map = taxonomy.get("map") if isinstance(taxonomy.get("map"), dict) else {}

    # Index canonical NSE rows from company-master.json and unambiguous BSE codes by ISIN
    rows_by_sym: dict[str, dict[str, Any]] = {}
    bse_codes_by_isin: dict[str, set[str]] = {}
    for raw in (company_master.get("companies") if isinstance(company_master.get("companies"), list) else []):
        if not isinstance(raw, dict):
            continue
        ex = str(raw.get("exchange") or "").upper()
        raw_sym = str(raw.get("symbol") or "").strip().upper()
        src_sym = str(raw.get("source_symbol") or "").strip().upper()
        isin = str(raw.get("isin") or "").strip().upper()
        if not ISIN_RE.fullmatch(isin):
            isin = ""
        if ex == "XNSE" or raw_sym.endswith(".NS"):
            canon = valid_symbol(src_sym or raw_sym.removesuffix(".NS"))
            if not canon or canon.endswith(".BO"):
                continue
            rows_by_sym[canon] = {
                "nse_symbol": canon,
                "isin": isin,
                "name": clean_text(raw.get("company_name") or raw.get("source_company_name"), 140),
                "sector": clean_text(raw.get("sector"), 80) or None,
                "industry": clean_text(raw.get("group"), 80) or None,
                "sub_industry": clean_text(raw.get("sub_industry"), 80) or None,
                "series": clean_text(raw.get("series"), 4).upper() or None,
            }
        elif ex == "XBOM" and isin:
            bse_cand = raw_sym.removesuffix(".BO")
            if BSE_RE.fullmatch(bse_cand):
                bse_codes_by_isin.setdefault(isin, set()).add(bse_cand)
    bse_from_master = {isin: next(iter(codes)) for isin, codes in bse_codes_by_isin.items() if len(codes) == 1}

    # Include any NSE symbols present in india-taxonomy.json or listing-dates/security-master
    for raw_sym, entry in tax_map.items():
        if not isinstance(entry, list) or len(entry) < 6 or str(entry[5]).upper() != "XNSE":
            continue
        sym = valid_symbol(raw_sym)
        if not sym:
            continue
        sec = tax_sectors[entry[0]] if isinstance(entry[0], int) and 0 <= entry[0] < len(tax_sectors) else None
        grp = tax_groups[entry[1]] if isinstance(entry[1], int) and 0 <= entry[1] < len(tax_groups) else None
        sub = tax_subs[entry[2]] if isinstance(entry[2], int) and 0 <= entry[2] < len(tax_subs) else None
        isin = str(entry[4] or "").strip().upper()
        isin = isin if ISIN_RE.fullmatch(isin) else ""
        existing = rows_by_sym.get(sym)
        if existing:
            if not existing["isin"] and isin:
                existing["isin"] = isin
            if not existing["sector"] and sec:
                existing["sector"] = clean_text(sec, 80)
            if not existing["industry"] and grp:
                existing["industry"] = clean_text(grp, 80)
            if not existing["sub_industry"] and sub:
                existing["sub_industry"] = clean_text(sub, 80)
            if not existing["name"] and entry[3]:
                existing["name"] = clean_text(entry[3], 140)
        else:
            rows_by_sym[sym] = {
                "nse_symbol": sym,
                "isin": isin,
                "name": clean_text(entry[3], 140),
                "sector": clean_text(sec, 80) or None,
                "industry": clean_text(grp, 80) or None,
                "sub_industry": clean_text(sub, 80) or None,
                "series": None,
            }

    for raw_sym, rec in listing_recs.items():
        sym = valid_symbol(raw_sym)
        if not sym or not isinstance(rec, dict):
            continue
        existing = rows_by_sym.get(sym)
        rec_series = clean_text(rec.get("series"), 4).upper() or None
        if existing:
            if not existing["series"] and rec_series:
                existing["series"] = rec_series
            continue
        isin = str(rec.get("isin") or "").strip().upper()
        rows_by_sym[sym] = {
            "nse_symbol": sym,
            "isin": isin if ISIN_RE.fullmatch(isin) else "",
            "name": clean_text(rec.get("companyName"), 140),
            "sector": None,
            "industry": None,
            "sub_industry": None,
            "series": rec_series,
        }

    # Build normalized company entries, preserving immutable company_id
    companies: list[dict[str, Any]] = []
    assigned_ids: set[str] = set()
    for sym in sorted(rows_by_sym):
        row = rows_by_sym[sym]
        list_rec = listing_recs.get(sym) if isinstance(listing_recs.get(sym), dict) else {}
        isin_cur = row["isin"] or (str(list_rec.get("isin") or "").strip().upper() if list_rec else "")
        if not ISIN_RE.fullmatch(isin_cur):
            isin_cur = ""

        # Match existing record by symbol first, then historical symbol, then ISIN
        prev = prev_by_sym.get(sym)
        if prev is None and isin_cur:
            prev = prev_by_isin.get(isin_cur)
        if prev is None:
            for sh in ext_sym_hist.get(sym, []):
                cand = prev_by_sym.get(sh["symbol"])
                if cand is not None:
                    prev = cand
                    break

        if prev and prev.get("company_id") and str(prev["company_id"]) not in assigned_ids:
            cid = str(prev["company_id"])
            used_ids.add(cid)
            assigned_ids.add(cid)
            sym_hist = _append_history(prev.get("symbol_history") or [], "symbol", sym, as_of)
            isin_hist = _append_history(prev.get("isin_history") or [], "isin", isin_cur, as_of)
        else:
            cid = _make_company_id(f"NSE:{sym}", used_ids | assigned_ids)
            assigned_ids.add(cid)
            sym_hist = [{"symbol": sym, "from": valid_date(list_rec.get("listingDate")) or None, "to": None}]
            isin_hist = [{"isin": isin_cur, "from": valid_date(list_rec.get("listingDate")) or None, "to": None}] if isin_cur else []

        seen_old = {(h.get("symbol"), h.get("to")) for h in sym_hist if isinstance(h, dict)}
        for sh in ext_sym_hist.get(sym, []):
            key = (sh["symbol"], sh.get("to"))
            if key not in seen_old and sh["symbol"] != sym:
                sym_hist.insert(0, sh)
                seen_old.add(key)

        bse_code = (
            bse_from_calls.get(sym)
            or (bse_from_master.get(isin_cur) if isin_cur else None)
            or (bse_from_tax.get(isin_cur) if isin_cur else None)
            or (prev.get("bse_code") if prev else None)
        )
        if not bse_code or not BSE_RE.fullmatch(str(bse_code)):
            bse_code = None

        series = row.get("series") or (clean_text(list_rec.get("series"), 4).upper() if list_rec else "") or ""
        board_type = "sme" if series in {"SM", "ST", "SZ"} else ("mainboard" if series in {"EQ", "BE", "BZ"} else "unknown")
        peer_label = row["industry"] or row["sector"] or ""
        peer_group_id = f"GRP-{_slug(peer_label)}" if peer_label else None
        sector_peer_group_id = f"GRP-SEC-{_slug(row['sector'])}" if row["sector"] else None
        calls = concall_companies.get(sym)
        has_concall = bool(isinstance(calls, list) and len(calls) > 0)

        companies.append({
            "company_id": cid,
            "nse_symbol": sym,
            "bse_code": bse_code,
            "isin_current": isin_cur or None,
            "isin_history": isin_hist,
            "symbol_history": sym_hist,
            "name": row["name"] or sym,
            "sector": row["sector"],
            "industry": row["industry"],
            "sub_industry": row["sub_industry"],
            "sector_index": None,
            "peer_group_id": peer_group_id,
            "sector_peer_group_id": sector_peer_group_id,
            "board_type": board_type,
            "listing_date": valid_date(list_rec.get("listingDate")) or None,
            "has_concall_history": has_concall,
        })

    return {
        "schema": SCHEMA,
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "as_of_date": as_of,
        "primary_key_policy": "Immutable company_id (CMP-XXXXXXXX). ISIN is never used as the primary key because splits/capital actions can change ISINs.",
        "sector_index_policy": "No free licensed official NSE sector-index daily feed at $0 budget; sector_index remains null until configured.",
        "count": len(companies),
        "bse_mapped_count": sum(1 for c in companies if c["bse_code"]),
        "isin_mapped_count": sum(1 for c in companies if c["isin_current"]),
        "sme_count": sum(1 for c in companies if c["board_type"] == "sme"),
        "mainboard_count": sum(1 for c in companies if c["board_type"] == "mainboard"),
        "with_concall_count": sum(1 for c in companies if c["has_concall_history"]),
        "companies": companies,
    }


def _atomic_write(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--company-master", type=Path, help="company-master.json")
    ap.add_argument("--taxonomy", type=Path, default=Path("data/india-taxonomy.json"))
    ap.add_argument("--listing-dates", type=Path)
    ap.add_argument("--security-master", type=Path, help="Raw security_master.csv (preserves SME SM/ST/SZ + BZ series)")
    ap.add_argument("--concalls", type=Path)
    ap.add_argument("--symbol-history", type=Path)
    ap.add_argument("--previous", type=Path, help="Prior companies.json to preserve immutable company_id & ISIN history")
    ap.add_argument("--as-of-date", default="")
    ap.add_argument("--output", type=Path, required=True)
    args = ap.parse_args()

    payload = build_company_master(
        company_master=_read_json(args.company_master),
        taxonomy=_read_json(args.taxonomy),
        listing_dates=_read_json(args.listing_dates),
        security_master_rows=_load_security_master_csv(args.security_master),
        concalls=_read_json(args.concalls),
        symbol_history_doc=_read_json(args.symbol_history),
        previous=_read_json(args.previous),
        as_of_date=args.as_of_date,
    )
    _atomic_write(args.output, payload)
    print(
        f"Catalyst company master built: {payload['count']} companies | "
        f"mainboard={payload['mainboard_count']} | sme={payload['sme_count']} | "
        f"ISIN={payload['isin_mapped_count']} | BSE={payload['bse_mapped_count']} | "
        f"concalls={payload['with_concall_count']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
