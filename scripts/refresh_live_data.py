#!/usr/bin/env python3
"""Refresh live public NSE corporate events and XBRL fundamentals into _site/data/.

Sources (100% public, free, zero API keys, zero fabrication):
  1. SandeepMandhan/ekdost-nse-data (announcements/ann.csv, events/events.csv, pledge/pledge.csv)
  2. vs916491-maker/NSE-fundamentals-desk (index.json, days/*.json, fund/*.json, holdings/*.json)

Writes:
  - <out_dir>/live-events.json
  - <out_dir>/live-fundamentals.json

Strictly validates dates, numeric ranges, and NSE-only filing URLs. Never splices
incompatible reporting bases or substitutes missing balance-sheet values with zero.
"""
from __future__ import annotations

import concurrent.futures
import csv
import datetime as dt
import io
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

EKDOST_BASE = "https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/main/"
DESK_BASE = "https://raw.githubusercontent.com/vs916491-maker/NSE-fundamentals-desk/main/site/data/"
SHARDS = ["0"] + [chr(c) for c in range(ord("A"), ord("Z") + 1)]
NSE_HOST_RE = re.compile(r"^(?:nsearchives\.|archives\.|www\.)?nseindia\.(?:com|in)$", re.I)
XBRL_HOST_RE = re.compile(r"^(?:nsearchives|archives)\.nseindia\.(?:com|in)$", re.I)
SYM_RE = re.compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")
DATE_RE = re.compile(r"^20\d\d-\d\d-\d\d$")
QE_RE = re.compile(r"^20\d\d-(?:03-31|06-30|09-30|12-31)$")
FILED_RE = re.compile(r"^(\d\d)-([A-Za-z]{3})-(20\d\d)")
MONTHS = {m: i for i, m in enumerate(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], 1)}
UA = "breakout-charts-t1/1.0 (+https://github.com/breakoutcharts18-source/t1)"
RAW_SOURCE_PREFIXES = (
    "/SandeepMandhan/ekdost-nse-data/main/",
    "/vs916491-maker/NSE-fundamentals-desk/main/site/data/",
)


def _safe_raw_source_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        path = urllib.parse.unquote(p.path)
        return (
            p.scheme == "https" and p.hostname == "raw.githubusercontent.com"
            and not p.username and not p.password and not p.port
            and not p.query and not p.fragment
            and not any(part == ".." for part in path.split("/"))
            and any(path.startswith(prefix) for prefix in RAW_SOURCE_PREFIXES)
        )
    except (TypeError, ValueError):
        return False


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_RAW_OPENER = urllib.request.build_opener(NoRedirect())


def _ist_today() -> str:
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d")


def _finite(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and abs(v) < 1e14


def _valid_date(s: Any) -> bool:
    if not isinstance(s, str) or not DATE_RE.match(s):
        return False
    try:
        return dt.date.fromisoformat(s).isoformat() == s
    except ValueError:
        return False


def _parse_filed_date(raw: Any, qe: str, today: str) -> str:
    if not isinstance(raw, str):
        return ""
    m = FILED_RE.match(raw.strip())
    if not m:
        return ""
    mo = MONTHS.get(m.group(2).upper())
    if not mo:
        return ""
    iso = f"{m.group(3)}-{mo:02d}-{m.group(1)}"
    return iso if _valid_date(iso) and qe <= iso <= today else ""


def _clean_text(s: Any, limit: int = 240) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()[:limit]


def _safe_nse_url(url: Any, xbrl_only: bool = False) -> str:
    if not isinstance(url, str) or len(url) > 750:
        return ""
    cleaned = url.strip()
    if any(ch in cleaned for ch in ("\r", "\n", "\t")):
        return ""
    try:
        p = urllib.parse.urlparse(cleaned)
        if p.scheme != "https" or p.username or p.password or p.port or p.fragment:
            return ""
        host_ok = XBRL_HOST_RE.match(p.hostname or "") if xbrl_only else NSE_HOST_RE.match(p.hostname or "")
        if not host_ok:
            return ""
        unq = urllib.parse.unquote(p.path)
        if ".." in unq.split("/") or ".." in p.path:
            return ""
        if xbrl_only and not re.fullmatch(r"/corporate/(?:i?xbrl)/[A-Za-z0-9_().-]+\.(?:xml|html?)", p.path):
            return ""
        return cleaned
    except Exception:
        return ""


def _fetch_bytes(url: str, timeout: int = 18, max_bytes: int = 24_000_000) -> bytes:
    if not _safe_raw_source_url(url):
        raise ValueError("Upstream URL is not an approved GitHub raw source")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with _RAW_OPENER.open(req, timeout=timeout) as resp:
                if not _safe_raw_source_url(resp.geturl()):
                    raise ValueError("Upstream redirected outside the approved GitHub raw source")
                raw = resp.read(max_bytes + 1)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            if attempt == 2 or (isinstance(exc, urllib.error.HTTPError)
                                and exc.code not in (408, 429, 500, 502, 503, 504)):
                raise
            time.sleep(2 ** attempt)
    if len(raw) > max_bytes:
        raise ValueError(f"Payload too large from {url}")
    return raw


def _fetch_json(url: str, timeout: int = 15) -> Any:
    return json.loads(_fetch_bytes(url, timeout=timeout).decode("utf-8"))


def _event_tags(subject: str, text: str, link: str = "") -> list[str]:
    blob = f"{subject} {text} {link}".lower()
    tags: list[str] = []
    if re.search(r"transcri(?:pt|bt)|con\s*call|conference call|earnings?\s*call|investor.{0,12}meet", blob):
        tags.append("earnings_call")
    if re.search(r"investor.{0,20}present(?:ation|ed)|corporate presentation|analyst presentation", blob):
        tags.append("investor_presentation")
    if re.search(r"financial results?|quarterly results?|earnings release|audited results?", blob):
        tags.append("financial_results")
    if re.search(r"dividend", blob):
        tags.append("dividend")
    if re.search(r"\bbonus\b|stock split|sub-?division", blob):
        tags.append("bonus_split")
    if re.search(r"buyback|rights issue", blob):
        tags.append("buyback_rights")
    if re.search(r"order win|orders? received|award of order|work order|letter of (?:award|intent)|contract awarded", blob):
        tags.append("order_win")
    if re.search(r"capacity (?:addition|expansion)|commercial production|capex|greenfield", blob):
        tags.append("capacity_expansion")
    if re.search(r"board meeting", blob):
        tags.append("board_meeting")
    if re.search(r"shareholding", blob):
        tags.append("shareholding")
    if not tags:
        tags.append("announcement")
    return tags[:3]


def parse_ann_csv(csv_text: str, floor_date: str, today: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    reader = csv.DictReader(io.StringIO(csv_text))
    for r in reader:
        sym = (r.get("symbol") or "").strip().upper()
        d = (r.get("date") or "").strip()
        if not SYM_RE.match(sym) or not _valid_date(d) or d < floor_date or d > today:
            continue
        subj = _clean_text(r.get("subject"), 100)
        txt = _clean_text(r.get("text"), 240)
        if not subj and not txt:
            continue
        link = _safe_nse_url(r.get("link"))
        out.append({
            "symbol": sym,
            "date": d,
            "tags": _event_tags(subj, txt, link),
            "summary": txt or subj,
            "title": subj,
            "url": link,
            "source": "EkDost NSE mirror",
        })
    return out


def parse_events_csv(csv_text: str, floor_date: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    reader = csv.DictReader(io.StringIO(csv_text))
    for r in reader:
        sym = (r.get("symbol") or "").strip().upper()
        d = (r.get("date") or "").strip()
        kind = (r.get("kind") or "").strip().lower()
        txt = _clean_text(r.get("text"), 200)
        if not SYM_RE.match(sym) or not _valid_date(d) or d < floor_date or kind not in ("board", "ex") or not txt:
            continue
        subj = "Board meeting" if kind == "board" else "Ex-date"
        out.append({
            "symbol": sym,
            "date": d,
            "tags": _event_tags(subj, txt),
            "summary": txt,
            "title": subj,
            "url": "",
            "source": "EkDost NSE events",
        })
    return out


def parse_desk_day(doc: Any, date: str, today: str) -> list[dict[str, Any]]:
    if not isinstance(doc, dict) or doc.get("date") != date or not isinstance(doc.get("announcements"), list):
        return []
    if date > today:
        return []
    out: list[dict[str, Any]] = []
    for r in doc["announcements"][:5000]:
        if not isinstance(r, dict):
            continue
        sym = str(r.get("sym") or "").strip().upper()
        if not SYM_RE.match(sym):
            continue
        subj = _clean_text(r.get("subj"), 100)
        txt = _clean_text(r.get("text"), 240)
        if not subj and not txt:
            continue
        link = _safe_nse_url(r.get("pdf"))
        out.append({
            "symbol": sym,
            "date": date,
            "tags": _event_tags(subj, txt, link),
            "summary": txt or subj,
            "title": subj,
            "url": link,
            "source": "NSE Fundamentals Desk",
        })
    return out


def dedupe_events(events: list[dict[str, Any]], max_events: int = 4500) -> list[dict[str, Any]]:
    seen: set[str] = set()
    kept: list[dict[str, Any]] = []
    for ev in sorted(events, key=lambda e: (e["date"], e["symbol"]), reverse=True):
        url_key = ev.get("url", "").replace("nsearchives.nseindia.in/", "nsearchives.nseindia.com/")
        key = url_key if url_key else f"{ev['symbol']}|{ev['date']}|{ev['title'][:40]}|{ev['summary'][:80]}"
        if key in seen:
            continue
        seen.add(key)
        kept.append(ev)
        if len(kept) >= max_events:
            break
    return kept


def parse_fund_shard(doc: Any, today: str) -> tuple[dict[str, list[list[Any]]], dict[str, dict[str, Any]]]:
    """Return normalized [qe, rev, pat, eps, op, opm] lists + metadata per symbol."""
    q_out: dict[str, list[list[Any]]] = {}
    meta_out: dict[str, dict[str, Any]] = {}
    if not isinstance(doc, dict):
        return q_out, meta_out
    for sym, r in doc.items():
        if not isinstance(sym, str) or not SYM_RE.match(sym) or not isinstance(r, dict):
            continue
        qe = r.get("qe")
        basis = r.get("nat")
        if not isinstance(qe, str) or not QE_RE.match(qe) or basis not in ("Consolidated", "Standalone"):
            continue
        filed = _parse_filed_date(r.get("filed"), qe, today)
        xurl = _safe_nse_url(r.get("x"), xbrl_only=True)
        qcur = r.get("q")
        if not filed or not xurl or not isinstance(qcur, dict):
            continue
        if not _finite(qcur.get("rev")) or qcur["rev"] < 0 or not _finite(qcur.get("pat")):
            continue
        finco = bool(r.get("finco"))
        by_qe: dict[str, list[Any]] = {}

        def add_period(v: Any, pe: Any, qe: str = qe, finco: bool = finco, by_qe: dict[str, list[Any]] = by_qe) -> None:
            if not isinstance(v, dict) or not isinstance(pe, str) or not QE_RE.match(pe) or pe > qe:
                return
            rev, pat = v.get("rev"), v.get("pat")
            if not _finite(rev) or rev < 0 or not _finite(pat):
                return
            eps = round(float(v["eps"]), 2) if _finite(v.get("eps")) else None
            op = None if finco else (round(float(v["op"]), 1) if _finite(v.get("op")) else None)
            opm = round(op * 100.0 / float(rev), 1) if (op is not None and float(rev) > 0) else None
            by_qe[pe] = [pe, round(float(rev), 1), round(float(pat), 1), eps, op, opm]

        for hist in (r.get("qs") if isinstance(r.get("qs"), list) else [])[-10:]:
            if isinstance(hist, dict):
                add_period(hist, hist.get("e"))
        y, mo = int(qe[:4]), int(qe[5:7])
        pq_y, pq_m = (y - 1, 12) if mo == 3 else (y, mo - 3)
        pq_day = 31 if pq_m in (3, 12) else 30
        add_period(r.get("py"), f"{y - 1}-{mo:02d}-{31 if mo in (3, 12) else 30:02d}")
        add_period(r.get("pq"), f"{pq_y}-{pq_m:02d}-{pq_day:02d}")
        add_period(qcur, qe)
        rows = [by_qe[k] for k in sorted(by_qe.keys(), reverse=True)]
        if not rows or rows[0][0] != qe:
            continue
        q_out[sym] = rows[:8]
        ttm_eps = round(float(r["ttm"]["eps"]), 2) if isinstance(r.get("ttm"), dict) and _finite(r["ttm"].get("eps")) else None
        shares = int(r["sh"]) if isinstance(r.get("sh"), int) and not isinstance(r.get("sh"), bool) and r["sh"] > 0 else None
        meta_out[sym] = {
            "name": _clean_text(r.get("n"), 120),
            "qe": qe,
            "filed": filed,
            "basis": basis,
            "ttm_eps": ttm_eps,
            "shares": shares,
            "url": xurl,
        }
    return q_out, meta_out



def _statement_block(value: Any) -> dict[str, Any]:
    """Preserve source-reported statement components; absent fields remain null."""
    if not isinstance(value, dict):
        return {}
    fields = ("rev", "op", "pat", "pbt", "eps", "oi", "fin", "dep", "exc", "tax", "s", "e")
    out: dict[str, Any] = {}
    for key in fields:
        v = value.get(key)
        if key in ("s", "e"):
            if isinstance(v, str) and _valid_date(v):
                out[key] = v
        else:
            out[key] = round(float(v), 4) if _finite(v) else None
    return out


def parse_fund_statement_doc(doc: Any, today: str) -> dict[str, dict[str, Any]]:
    """Keep fuller filing-level NSE XBRL data without changing the compact legacy schema."""
    out: dict[str, dict[str, Any]] = {}
    if not isinstance(doc, dict):
        return out
    for sym, r in doc.items():
        if not isinstance(sym, str) or not SYM_RE.match(sym) or not isinstance(r, dict):
            continue
        qe, basis = r.get("qe"), r.get("nat")
        filed = _parse_filed_date(r.get("filed"), qe, today) if isinstance(qe, str) else ""
        xurl = _safe_nse_url(r.get("x"), xbrl_only=True)
        quarter = _statement_block(r.get("q"))
        if r.get("finco") and isinstance(quarter, dict) and "op" in quarter:
            quarter = {**quarter, "op": None}
        if not filed or not xurl or not QE_RE.match(str(qe)) or basis not in ("Consolidated", "Standalone") or not quarter:
            continue
        history = []
        for item in (r.get("qs") if isinstance(r.get("qs"), list) else [])[-12:]:
            block = _statement_block(item)
            if r.get("finco") and isinstance(block, dict) and "op" in block:
                block = {**block, "op": None}
            if block.get("e"):
                history.append(block)
        revisions = r.get("revision_history") if isinstance(r.get("revision_history"), list) else (r.get("revisions") if isinstance(r.get("revisions"), list) else [])
        clean_revisions = []
        for item in revisions[:30]:
            if not isinstance(item, dict):
                continue
            clean_revisions.append({
                "filed_at": _clean_text(item.get("filed") or item.get("filed_at") or item.get("broadcastAt"), 80),
                "submission_type": _clean_text(item.get("type") or item.get("submission_type"), 40),
                "revision_remarks": _clean_text(item.get("remarks") or item.get("revision_remarks"), 240),
                "xbrl_url": _safe_nse_url(item.get("x") or item.get("url"), xbrl_only=True),
            })
        out[sym] = {
            "name": _clean_text(r.get("n"), 120), "period_end": qe, "reporting_basis": basis,
            "filed_at": _clean_text(r.get("filed"), 80), "filed_date": filed, "xbrl_url": xurl,
            "financial_company": bool(r.get("finco")), "quarter": quarter,
            "year_to_date": _statement_block(r.get("ytd")),
            "previous_quarter": _statement_block(r.get("pq")),
            "previous_year_quarter": _statement_block(r.get("py")),
            "previous_year_ytd": _statement_block(r.get("ytd_py")),
            "latest_full_year": _statement_block(r.get("fy")),
            "trailing_twelve_months": _statement_block(r.get("ttm")),
            "quarterly_history": history, "revision_history": clean_revisions,
            "revision_history_available": bool(clean_revisions),
            "revision_metadata_note": "" if clean_revisions else "The upstream filing index did not provide a revision ledger for this record.",
            "shares_outstanding": int(r["sh"]) if _finite(r.get("sh")) and r["sh"] > 0 else None,
            "units": "₹ crore for monetary values; EPS in ₹ per share",
            "source": "NSE XBRL filing linked by NSE Fundamentals Desk",
        }
    return out

def parse_holdings_doc(doc: Any, qe: str, today: str) -> dict[str, list[list[Any]]]:
    """Return normalized [qe, promoter, fii, dii, non_inst_public, null, null, null, filed, mf] per symbol.

    Note: NSE SHP XBRL `public` equals (100 - promoter) inclusive of FII/DII.
    Normalise the reported ownership buckets and derive residual non-institutional public holding.
    """
    out: dict[str, list[list[Any]]] = {}
    if not isinstance(doc, dict) or doc.get("qe") != qe or not isinstance(doc.get("rows"), dict):
        return out
    for sym, r in doc["rows"].items():
        if not isinstance(sym, str) or not SYM_RE.match(sym) or not isinstance(r, dict) or r.get("qe") != qe:
            continue
        filed = _parse_filed_date(r.get("filed"), qe, today)
        xurl = _safe_nse_url(r.get("xbrl"), xbrl_only=True)
        if not filed or not xurl:
            continue
        prom, fii, dii = r.get("promoter"), r.get("fii"), r.get("dii")
        # Missing XBRL buckets are unknown, not zero. Preserve nulls so a
        # partial filing cannot manufacture an ownership change.
        raw = [prom, fii, dii]
        if any(x is not None and (not _finite(x) or not 0 <= x <= 100) for x in raw):
            continue
        if all(x is None for x in raw):
            continue
        p_val = round(float(prom), 2) if prom is not None else None
        f_val = round(float(fii), 2) if fii is not None else None
        d_val = round(float(dii), 2) if dii is not None else None
        known_total = sum(float(x) for x in raw if x is not None)
        if known_total > 100.15:
            continue
        other_pub = round(max(0.0, 100.0 - known_total), 2) if all(x is not None for x in raw) else None
        mf_val = round(float(r["mf"]), 2) if _finite(r.get("mf")) and 0 <= r["mf"] <= 100 else None
        out[sym] = [[qe, p_val, f_val, d_val, other_pub, None, None, None, filed, mf_val, xurl]]
    return out


def eligible_ownership_period(period: str, filed: str, cutoff: str) -> bool:
    """Undated historical rows remain viewable, but never admit an impossible filing."""
    return bool(isinstance(period, str) and QE_RE.fullmatch(period) and period <= cutoff
                and (not filed or (_valid_date(filed) and period <= filed <= cutoff)))


_BSE_SHP_URL_RE = re.compile(r"https://www\.bseindia\.com/xml-data/corpfiling/AttachHis/SHP_[A-Za-z0-9_-]{1,80}\.xml")


def normalize_ownership_history(rows: Any, today: str) -> list[list[Any]]:
    """Canonicalize ownership rows at ingestion and keep one validated row per quarter.

    Accepts the legacy CSV-in-first-cell shape as well as structured arrays.
    Output schema: [qe, promoter, fii, dii, other_public, null, null, pledge_or_null,
                    filed_date, mutual_funds, NSE_XBRL_or_BSE_SHP_URL].
    """
    if not isinstance(rows, list):
        return []
    by_period: dict[str, list[Any]] = {}

    def numeric(value: Any) -> float | None:
        if value is None or isinstance(value, bool) or str(value).strip() == "":
            return None
        try:
            number = float(value)
        except (TypeError, ValueError):
            return None
        return round(number, 2) if math.isfinite(number) and 0 <= number <= 100 else None

    for raw in rows:
        cells: Any = raw
        if isinstance(raw, str):
            try:
                cells = next(csv.reader([raw]))
            except (csv.Error, StopIteration):
                continue
        if not isinstance(cells, (list, tuple)):
            continue
        if cells and isinstance(cells[0], str) and "," in cells[0]:
            try:
                split = next(csv.reader([cells[0]]))
            except (csv.Error, StopIteration):
                split = []
            if len(split) >= 5:
                cells = split + list(cells[1:])
        if len(cells) < 5:
            continue
        period = str(cells[0] or "").replace("\ufeff", "").strip()
        promoter, fii, dii = (numeric(cells[i]) for i in (1, 2, 3))
        other = numeric(cells[4])
        if all(v is None for v in (promoter, fii, dii, other)):
            continue
        filed_raw = str(cells[8] or "").strip() if len(cells) > 8 else ""
        filed = filed_raw if _valid_date(filed_raw) else _parse_filed_date(filed_raw, period, today)
        if (filed_raw and not filed) or not eligible_ownership_period(period, filed, today):
            continue
        mf = numeric(cells[9]) if len(cells) > 9 else None
        raw_url = str(cells[10] or "").strip() if len(cells) > 10 else ""
        is_bse_shp = bool(raw_url and _BSE_SHP_URL_RE.fullmatch(raw_url))
        url = raw_url if is_bse_shp else (_safe_nse_url(raw_url, xbrl_only=True) if raw_url else "")
        pledge = numeric(cells[7]) if (is_bse_shp and len(cells) > 7) else None
        row = [period, promoter, fii, dii, other, None, None, pledge, filed, mf, url]
        key = period
        score = sum(value is not None and value != "" for value in row[1:])
        prior = by_period.get(key)
        prior_score = sum(value is not None and value != "" for value in prior[1:]) if prior else -1
        if prior is None or score > prior_score or (score == prior_score and bool(url) and not bool(prior[10])):
            by_period[key] = row
    return [by_period[key] for key in sorted(by_period, reverse=True)]


def parse_pledge_csv(csv_text: str, today: str) -> dict[str, list[Any]]:
    out: dict[str, list[Any]] = {}
    reader = csv.DictReader(io.StringIO(csv_text))
    for r in reader:
        sym = (r.get("symbol") or "").strip().upper()
        d = (r.get("date") or "").strip()
        if not SYM_RE.match(sym) or not _valid_date(d) or d > today:
            continue
        raw_p = (r.get("pledged_pct_of_promoter") or "").strip()
        raw_t = (r.get("pledged_pct_of_total") or "").strip()
        try:
            pl_of_prom = float(raw_p) if raw_p != "" else None
            pl_of_tot = float(raw_t) if raw_t != "" else None
        except ValueError:
            continue
        if pl_of_prom is not None and math.isfinite(pl_of_prom) and 0 <= pl_of_prom <= 100:
            if sym not in out or d >= out[sym][0]:
                valid_tot = round(pl_of_tot, 2) if (pl_of_tot is not None and math.isfinite(pl_of_tot) and 0 <= pl_of_tot <= 100) else None
                out[sym] = [d, round(pl_of_prom, 2), valid_tot]
    return out


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def refresh_events(out_dir: Path, today: str, desk_index: dict[str, Any] | None) -> dict[str, Any]:
    errors: list[str] = []
    events: list[dict[str, Any]] = []
    floor_ann = (dt.date.fromisoformat(today) - dt.timedelta(days=40)).isoformat()
    floor_ev = (dt.date.fromisoformat(today) - dt.timedelta(days=7)).isoformat()
    ekdost_stamp = ""

    try:
        status = _fetch_json(EKDOST_BASE + "status.json", timeout=10)
        ekdost_stamp = str(status.get("updated") or "")
    except Exception as e:
        errors.append(f"ekdost status: {type(e).__name__}")

    try:
        ann_txt = _fetch_bytes(EKDOST_BASE + "announcements/ann.csv", timeout=22).decode("utf-8", "ignore")
        events.extend(parse_ann_csv(ann_txt, floor_ann, today))
    except Exception as e:
        errors.append(f"ekdost ann: {type(e).__name__}")

    try:
        ev_txt = _fetch_bytes(EKDOST_BASE + "events/events.csv", timeout=15).decode("utf-8", "ignore")
        events.extend(parse_events_csv(ev_txt, floor_ev))
    except Exception as e:
        errors.append(f"ekdost events: {type(e).__name__}")

    if isinstance(desk_index, dict) and isinstance(desk_index.get("dates"), list):
        days = sorted({d for d in desk_index["dates"] if _valid_date(d) and floor_ev <= d <= today}, reverse=True)[:10]

        def fetch_day(d: str) -> list[dict[str, Any]]:
            doc = _fetch_json(DESK_BASE + f"days/{d}.json", timeout=12)
            return parse_desk_day(doc, d, today)

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            futs = {ex.submit(fetch_day, d): d for d in days}
            for f in concurrent.futures.as_completed(futs):
                try:
                    events.extend(f.result())
                except Exception as e:
                    errors.append(f"desk day {futs[f]}: {type(e).__name__}")

    merged = dedupe_events(events)
    past_dates = [e["date"] for e in merged if e["date"] <= today]
    latest_date = max(past_dates) if past_dates else ""
    payload = {
        "schema": 1,
        "checked_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "sources": ["EkDost NSE mirror", "NSE Fundamentals Desk"],
        "source_terms_status": "unverified",
        "source_terms_note": "The upstream GitHub repositories did not expose a data licence in this audit; source attribution is preserved but redistribution permission is not confirmed.",
        "ekdost_updated": ekdost_stamp,
        "desk_updated": str((desk_index or {}).get("updated") or ""),
        "latest_date": latest_date,
        "count": len(merged),
        "errors": errors,
        "events": merged,
    }
    if merged:
        _atomic_write_json(out_dir / "live-events.json", payload)
    return payload


def refresh_fundamentals(out_dir: Path, today: str, desk_index: dict[str, Any] | None) -> dict[str, Any]:
    errors: list[str] = []
    q_all: dict[str, list[list[Any]]] = {}
    meta_all: dict[str, dict[str, Any]] = {}
    statements_all: dict[str, dict[str, Any]] = {}
    h_all: dict[str, list[Any]] = {}
    pledge: dict[str, list[Any]] = {}
    holdings_qe = ""
    results_qe = ""
    holdings_periods_checked: list[str] = []
    holdings_periods_with_data: list[str] = []

    def fetch_shard(sh: str) -> tuple[dict[str, list[list[Any]]], dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
        doc = _fetch_json(DESK_BASE + f"fund/{sh}.json", timeout=15)
        return (*parse_fund_shard(doc, today), parse_fund_statement_doc(doc, today))

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(fetch_shard, sh): sh for sh in SHARDS}
        for f in concurrent.futures.as_completed(futs):
            try:
                qs, ms, statements = f.result()
                q_all.update(qs)
                meta_all.update(ms)
                statements_all.update(statements)
            except Exception as e:
                errors.append(f"fund/{futs[f]}: {type(e).__name__}")

    missing_shards = [error for error in errors if error.startswith("fund/")]
    if missing_shards:
        print(f"::warning::{len(missing_shards)} XBRL files failed after retries. {', '.join(missing_shards)}")
    if q_all:
        results_qe = max(rows[0][0] for rows in q_all.values() if rows)

    if isinstance(desk_index, dict) and isinstance(desk_index.get("holdings_qe"), list):
        valid_qes = sorted({x for x in desk_index["holdings_qe"] if isinstance(x, str) and QE_RE.match(x) and x <= today}, reverse=True)
        # Retain up to 20 quarters (five years) for meaningful ownership
        # comparisons and consecutive-quarter streaks. Record checked periods
        # separately from periods that actually contain validated filings.
        for qe in valid_qes[:20]:
            try:
                h_doc = _fetch_json(DESK_BASE + f"holdings/{qe}.json", timeout=18)
                period_rows = parse_holdings_doc(h_doc, qe, today)
                holdings_periods_checked.append(qe)
                for sym, rows in period_rows.items():
                    h_all.setdefault(sym, []).extend(rows)
                if period_rows:
                    holdings_periods_with_data.append(qe)
                    if not holdings_qe or qe > holdings_qe:
                        holdings_qe = qe
            except Exception as e:
                errors.append(f"holdings/{qe}: {type(e).__name__}")

    try:
        pl_txt = _fetch_bytes(EKDOST_BASE + "pledge/pledge.csv", timeout=15).decode("utf-8", "ignore")
        pledge = parse_pledge_csv(pl_txt, today)
    except Exception as e:
        errors.append(f"ekdost pledge: {type(e).__name__}")

    # Canonicalize the combined source output before publishing. This catches
    # legacy CSV-in-first-cell rows and duplicate filings even if an upstream
    # shard or cached payload changes shape.
    for sym, history in list(h_all.items()):
        h_all[sym] = normalize_ownership_history(history, today)
        if not h_all[sym]:
            del h_all[sym]

    latest_filed = ""
    for m in meta_all.values():
        if m.get("filed", "") > latest_filed:
            latest_filed = m["filed"]
    for history in h_all.values():
        for hv in history:
            if len(hv) > 8 and hv[8] > latest_filed:
                latest_filed = hv[8]

    payload = {
        "schema": 1,
        "checked_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source": "NSE XBRL via NSE Fundamentals Desk + EkDost pledge mirror",
        "source_terms_status": "unverified",
        "source_terms_note": "The upstream GitHub repositories did not expose a data licence in this audit; NSE/issuer source terms still apply and redistribution permission is not confirmed.",
        "updated": str((desk_index or {}).get("updated") or ""),
        "results_qe": results_qe,
        "holdings_qe": holdings_qe,
        "holdings_periods_checked": holdings_periods_checked,
        "holdings_periods_with_data": holdings_periods_with_data,
        "holdings_periods_requested": min(len({x for x in (desk_index or {}).get("holdings_qe", []) if isinstance(x, str) and QE_RE.match(x) and x <= today}), 20) if isinstance((desk_index or {}).get("holdings_qe"), list) else 0,
        "latest_filed": latest_filed,
        "fund_count": len(q_all),
        "holdings_count": len(h_all),
        "pledge_count": len(pledge),
        "errors": errors,
        "q": q_all,
        "h": h_all,
        "pledge": pledge,
        "meta": meta_all,
        "statements": statements_all,
        "units": "₹ crore for monetary values; EPS in ₹ per share",
    }
    target = out_dir / "live-fundamentals.json"
    if q_all or (h_all and not target.is_file()):
        _atomic_write_json(target, payload)
    elif q_all or h_all:
        print("::warning::Quarterly XBRL shards returned empty; preserving prior live-fundamentals.json.")
    return payload


def main(argv: list[str]) -> int:
    out_dir = Path(argv[1]) if len(argv) > 1 else Path("_site/data")
    today = _ist_today()
    desk_index = None
    try:
        desk_index = _fetch_json(DESK_BASE + "index.json", timeout=12)
    except Exception as e:
        print(f"::warning::NSE Fundamentals Desk index unavailable: {type(e).__name__}")

    ev = refresh_events(out_dir, today, desk_index)
    fn = refresh_fundamentals(out_dir, today, desk_index)
    print(
        f"Live events: {ev['count']} (latest {ev['latest_date'] or '—'}, errors={len(ev['errors'])}) | "
        f"Live XBRL fundamentals: {fn['fund_count']} Q ({fn['results_qe'] or '—'}), "
        f"{fn['holdings_count']} SHP ({fn['holdings_qe'] or '—'}), "
        f"{fn['pledge_count']} pledge, latest filed {fn['latest_filed'] or '—'}, errors={len(fn['errors'])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
