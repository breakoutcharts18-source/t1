#!/usr/bin/env python3
"""Fetch and aggregate NSDL fortnightly sector-wise FPI equity flows.

Reads public static HTML reports linked from NSDL's fortnightly selection page
using only Python's standard library. Caches previously parsed fortnights so
daily runs request only missing/new reports, never bypasses access controls or
CAPTCHAs, and never fabricates missing figures.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import math
import re
import sys
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

SELECTION_URL = "https://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx"
ALLOWED_HOST = "www.fpi.nsdl.co.in"
ALLOWED_REPORT_PREFIX = "/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/"
UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

_DATE_IN_FILE_RE = re.compile(r"FIIInvestSector_([A-Za-z]+)(\d{1,2})(\d{4})\.html?$", re.I)
_OPTION_RE = re.compile(r"<option[^>]*\bvalue=[\"']([^\"']*)[\"'][^>]*>([^<]*)</option>", re.I | re.S)
_SPACE_RE = re.compile(r"\s+")
_FORTNIGHT_RANGE_RE = re.compile(
    r"Net\s+Investment\s+([A-Za-z]+\s+\d{1,2}\s*[-–to]+\s*(?:[A-Za-z]+\s+)?\d{1,2},?\s*\d{4})",
    re.I,
)
_AUC_DATE_RE = re.compile(r"AUC\s+as\s+on\s+([A-Za-z]+\s+\d{1,2},?\s*\d{4})", re.I)
_FULL_DATE_RE = re.compile(r"([A-Za-z]+)\s+(\d{1,2}),?\s*(\d{4})")
_RANGE_END_RE = re.compile(r"([A-Za-z]+)\s+(\d{1,2})\s*(?:[-–]|\bto\b)\s*(?:([A-Za-z]+)\s+)?(\d{1,2}),?\s*(\d{4})", re.I)


def _norm_ws(text: str) -> str:
    return _SPACE_RE.sub(" ", html_lib.unescape(text or "")).strip()


def _safe_nsdl_url(url: str, *, allow_selection: bool = False) -> bool:
    try:
        p = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if p.scheme != "https" or p.hostname != ALLOWED_HOST or p.username or p.password or p.port or p.fragment:
        return False
    unq_path = urllib.parse.unquote(p.path)
    if "\\" in unq_path or ".." in unq_path.split("/") or ".." in p.path:
        return False
    if allow_selection and p.path == "/web/Reports/FPI_Fortnightly_Selection.aspx":
        return True
    if p.query:
        return False
    return p.path.startswith(ALLOWED_REPORT_PREFIX) and p.path.lower().endswith((".html", ".htm"))


def _parse_date_parts(month_str: str, day_str: str, year_str: str) -> str | None:
    m = _MONTHS.get(month_str.strip().lower())
    if not m:
        return None
    try:
        return dt.date(int(year_str), m, int(day_str)).isoformat()
    except ValueError:
        return None


def parse_label_date(label: str) -> str | None:
    m = _FULL_DATE_RE.search(_norm_ws(label))
    if not m:
        return None
    return _parse_date_parts(m.group(1), m.group(2), m.group(3))


def parse_range_end_date(label: str) -> str | None:
    m = _RANGE_END_RE.search(_norm_ws(label))
    if not m:
        return parse_label_date(label)
    month_end = m.group(3) or m.group(1)
    return _parse_date_parts(month_end, m.group(4), m.group(5))


def parse_filename_date(path: str) -> str | None:
    m = _DATE_IN_FILE_RE.search(path)
    if not m:
        return None
    return _parse_date_parts(m.group(1), m.group(2), m.group(3))


def parse_number(raw: str) -> float | None:
    s = _norm_ws(raw).replace(",", "").replace("\u2212", "-")
    if not s or s in {"-", "—", "NA", "N/A"}:
        return None
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1].strip()
    try:
        val = float(s)
    except ValueError:
        return None
    if not math.isfinite(val):
        return None
    return round(-val if neg else val, 2)


def parse_selection_periods(page_html: str) -> list[dict[str, str]]:
    """Extract sorted (newest first) fortnightly report URLs from NSDL picker."""
    select_match = re.search(
        r"<select[^>]*\bid=[\"']?ddlfortnigh(?:t)?ly[\"']?[^>]*>(.*?)</select>",
        page_html,
        re.I | re.S,
    )
    chunk = select_match.group(1) if select_match else page_html
    by_date: dict[str, dict[str, str]] = {}
    for raw_val, raw_label in _OPTION_RE.findall(chunk):
        val = _norm_ws(raw_val)
        label = _norm_ws(raw_label)
        if not val or "FIIInvestSector" not in val:
            continue
        path = val.lstrip("~")
        if not path.startswith("/"):
            path = "/" + path
        if not path.startswith("/web/"):
            path = "/web" + path
        url = f"https://{ALLOWED_HOST}{path}"
        if not _safe_nsdl_url(url):
            continue
        # Prefer the date embedded in the filename: NSDL's dropdown historically had a
        # typo label ("Feb 28, 2022" pointing at 2023's file).
        iso = parse_filename_date(path) or parse_label_date(label)
        if not iso:
            continue
        if iso not in by_date:
            by_date[iso] = {"date": iso, "label": label or iso, "url": url}
    return [by_date[d] for d in sorted(by_date.keys(), reverse=True)]


class _TableExtractor(HTMLParser):
    """Extract top-level and inner HTML tables as grids with rowspan/colspan expansion."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[tuple[str, int, int, bool]]]] = []
        self._table_stack: list[list[list[tuple[str, int, int, bool]]]] = []
        self._row_stack: list[list[tuple[str, int, int, bool]] | None] = []
        self._cell_stack: list[dict[str, Any] | None] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("script", "style"):
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        ad = {k.lower(): (v or "") for k, v in attrs}
        if t == "table":
            self._table_stack.append([])
            self._row_stack.append(None)
            self._cell_stack.append(None)
        elif t == "tr" and self._table_stack:
            if self._cell_stack[-1] is not None:
                cell = self._cell_stack[-1]
                self._cell_stack[-1] = None
                if self._row_stack[-1] is not None:
                    self._row_stack[-1].append((_norm_ws("".join(cell["buf"])), cell["cs"], cell["rs"], cell["is_th"]))
            if self._row_stack[-1]:
                self._table_stack[-1].append(self._row_stack[-1])
            self._row_stack[-1] = []
        elif t in ("td", "th") and self._table_stack:
            if self._cell_stack[-1] is not None:
                cell = self._cell_stack[-1]
                self._cell_stack[-1] = None
                if self._row_stack[-1] is not None:
                    self._row_stack[-1].append((_norm_ws("".join(cell["buf"])), cell["cs"], cell["rs"], cell["is_th"]))
            if self._row_stack[-1] is None:
                self._row_stack[-1] = []
            try:
                cs = max(1, int(ad.get("colspan") or 1))
            except ValueError:
                cs = 1
            try:
                rs = max(1, int(ad.get("rowspan") or 1))
            except ValueError:
                rs = 1
            self._cell_stack[-1] = {"buf": [], "cs": min(cs, 64), "rs": min(rs, 16), "is_th": t == "th"}
        elif t == "br" and self._cell_stack and self._cell_stack[-1] is not None:
            self._cell_stack[-1]["buf"].append(" ")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style") and self._skip_depth:
            self._skip_depth -= 1
            return
        if self._skip_depth:
            return
        if t in ("td", "th") and self._cell_stack and self._cell_stack[-1] is not None:
            cell = self._cell_stack[-1]
            self._cell_stack[-1] = None
            text = _norm_ws("".join(cell["buf"]))
            if self._row_stack[-1] is not None:
                self._row_stack[-1].append((text, cell["cs"], cell["rs"], cell["is_th"]))
        elif t == "tr" and self._row_stack and self._row_stack[-1] is not None:
            if self._cell_stack[-1] is not None:
                cell = self._cell_stack[-1]
                self._cell_stack[-1] = None
                self._row_stack[-1].append((_norm_ws("".join(cell["buf"])), cell["cs"], cell["rs"], cell["is_th"]))
            row = self._row_stack[-1]
            self._row_stack[-1] = None
            if row:
                self._table_stack[-1].append(row)
        elif t == "table" and self._table_stack:
            if self._cell_stack[-1] is not None:
                cell = self._cell_stack[-1]
                self._cell_stack[-1] = None
                if self._row_stack[-1] is not None:
                    self._row_stack[-1].append((_norm_ws("".join(cell["buf"])), cell["cs"], cell["rs"], cell["is_th"]))
            if self._row_stack[-1]:
                self._table_stack[-1].append(self._row_stack[-1])
            tbl = self._table_stack.pop()
            self._row_stack.pop()
            self._cell_stack.pop()
            if tbl:
                self.tables.append(tbl)

    def handle_data(self, data: str) -> None:
        if self._skip_depth:
            return
        if self._cell_stack and self._cell_stack[-1] is not None:
            self._cell_stack[-1]["buf"].append(data)


def _expand_grid(raw_rows: list[list[tuple[str, int, int, bool]]]) -> list[list[str]]:
    grid: list[list[str]] = []
    occupied: dict[tuple[int, int], str] = {}
    max_col = 0
    for r_idx, row in enumerate(raw_rows):
        cur: dict[int, str] = {}
        c_idx = 0
        for text, cs, rs, _is_th in row:
            while (r_idx, c_idx) in occupied:
                cur[c_idx] = occupied.pop((r_idx, c_idx))
                c_idx += 1
            for dc in range(cs):
                col = c_idx + dc
                cur[col] = text
                for dr in range(1, rs):
                    occupied[(r_idx + dr, col)] = text
            c_idx += cs
        while (r_idx, c_idx) in occupied:
            cur[c_idx] = occupied.pop((r_idx, c_idx))
            c_idx += 1
        row_width = max(cur.keys(), default=-1) + 1
        if row_width > max_col:
            max_col = row_width
        grid.append([cur.get(c, "") for c in range(row_width)])
    return [r + [""] * (max_col - len(r)) for r in grid]


def _pick_sector_table(page_html: str) -> list[list[str]]:
    parser = _TableExtractor()
    parser.feed(page_html)
    best: list[list[str]] | None = None
    best_score = -1
    for raw_rows in parser.tables:
        if len(raw_rows) < 5:
            continue
        grid = _expand_grid(raw_rows)
        width = len(grid[0]) if grid else 0
        if width < 6:
            continue
        joined = " ".join(" ".join(r[:4]).lower() for r in grid[:20])
        if "sectors" not in joined and "financial services" not in joined:
            continue
        score = len(grid) * 10 + width
        if score > best_score:
            best_score = score
            best = grid
    if not best:
        raise ValueError("NSDL sector table not found in report HTML")
    return best


def _find_header_and_columns(grid: list[list[str]]) -> tuple[int, dict[str, Any]]:
    """Locate header end row and Equity INR Cr columns from NSDL's grouped header."""
    header_end = 0
    for idx, row in enumerate(grid[:10]):
        first = _norm_ws(row[0]).lower()
        second = _norm_ws(row[1]).lower() if len(row) > 1 else ""
        if first == "1" and second and not second.startswith("sector"):
            header_end = idx
            break
        if any("sr." in first or "sectors" in second for _ in (0,)):
            header_end = idx + 1
    if header_end == 0:
        header_end = 4 if len(grid) > 4 else 1

    header_rows = grid[:header_end]
    width = len(grid[0])

    # Identify top-group label (AUC / Net Investment) and currency (IN INR Cr.) per col.
    groups: list[str] = [""] * width
    currencies: list[str] = [""] * width
    leaves: list[str] = [header_rows[-1][c].strip().lower() for c in range(width)]

    for c in range(width):
        for r in header_rows:
            cell = _norm_ws(r[c])
            low = cell.lower()
            if not groups[c] and ("net investment" in low or "auc as on" in low):
                groups[c] = cell
            if not currencies[c] and ("inr" in low or "usd" in low):
                currencies[c] = "INR" if "inr" in low else "USD"

    def first_inr_equity_cols(predicate) -> list[tuple[str, int]]:
        found: list[tuple[str, int]] = []
        seen_groups: set[str] = set()
        for c in range(width):
            g = groups[c]
            if not g or g in seen_groups:
                continue
            if not predicate(g.lower()):
                continue
            if currencies[c] != "INR":
                continue
            if leaves[c] == "equity":
                found.append((g, c))
                seen_groups.add(g)
        return found

    net_blocks = first_inr_equity_cols(lambda gl: "net investment" in gl)
    auc_blocks = first_inr_equity_cols(lambda gl: "auc as on" in gl)

    if not net_blocks or not auc_blocks:
        raise ValueError(
            f"Could not locate INR Equity columns in NSDL header (net={len(net_blocks)}, auc={len(auc_blocks)})"
        )

    # Order net blocks chronologically (report prints previous fortnight first, current second).
    net_info = []
    for label, col in net_blocks:
        rm = _FORTNIGHT_RANGE_RE.search(label)
        rng_label = rm.group(1).strip() if rm else label
        iso = parse_range_end_date(rng_label)
        net_info.append({"label": rng_label, "date": iso, "col": col})
    net_info.sort(key=lambda x: x["date"] or "")

    auc_info = []
    for label, col in auc_blocks:
        am = _AUC_DATE_RE.search(label)
        dt_label = am.group(1).strip() if am else label
        iso = parse_label_date(dt_label)
        auc_info.append({"label": dt_label, "date": iso, "col": col})
    auc_info.sort(key=lambda x: x["date"] or "")

    return header_end, {
        "prev_net": net_info[0] if len(net_info) >= 2 else None,
        "curr_net": net_info[-1],
        "curr_auc": auc_info[-1],
    }


def parse_sector_report(page_html: str, report_date: str | None = None) -> dict[str, Any]:
    """Parse one NSDL fortnightly report HTML into current + previous fortnight snapshots."""
    grid = _pick_sector_table(page_html)
    header_end, cols = _find_header_and_columns(grid)
    curr_net_col = cols["curr_net"]["col"]
    prev_net_col = cols["prev_net"]["col"] if cols["prev_net"] else None
    curr_auc_col = cols["curr_auc"]["col"]

    curr_sectors: dict[str, dict[str, float | None]] = {}
    prev_sectors: dict[str, dict[str, float | None]] = {}
    grand_auc: float | None = None
    grand_curr_net: float | None = None
    grand_prev_net: float | None = None

    for row in grid[header_end:]:
        sr = _norm_ws(row[0]).rstrip(".")
        name = _norm_ws(row[1]) if len(row) > 1 else ""
        if not name:
            continue
        low_name = name.lower()
        is_total = low_name in ("grand total", "total")
        if not is_total and not re.match(r"^\d+$", sr):
            continue
        c_net = parse_number(row[curr_net_col]) if curr_net_col < len(row) else None
        p_net = parse_number(row[prev_net_col]) if prev_net_col is not None and prev_net_col < len(row) else None
        c_auc = parse_number(row[curr_auc_col]) if curr_auc_col < len(row) else None
        if is_total:
            grand_auc = c_auc
            grand_curr_net = c_net
            grand_prev_net = p_net
            continue
        if c_net is None and c_auc is None:
            continue
        curr_sectors[name] = {"net_cr": c_net, "auc_cr": c_auc}
        if prev_net_col is not None and p_net is not None:
            prev_sectors[name] = {"net_cr": p_net}

    if len(curr_sectors) < 18:
        raise ValueError(f"Expected >= 18 sectors in NSDL report, parsed {len(curr_sectors)}")

    if grand_auc is None or grand_auc <= 0:
        auc_sum = sum(v["auc_cr"] for v in curr_sectors.values() if isinstance(v["auc_cr"], (int, float)))
        grand_auc = round(auc_sum, 2) if auc_sum > 0 else None
    if grand_auc is None or grand_auc <= 0:
        raise ValueError("NSDL report missing positive Grand Total Equity AUC")

    if grand_curr_net is None:
        grand_curr_net = round(
            sum(v["net_cr"] for v in curr_sectors.values() if isinstance(v["net_cr"], (int, float))), 2
        )
    if prev_sectors and grand_prev_net is None:
        grand_prev_net = round(
            sum(v["net_cr"] for v in prev_sectors.values() if isinstance(v["net_cr"], (int, float))), 2
        )

    for info in curr_sectors.values():
        auc = info["auc_cr"]
        info["share_pct"] = round(auc / grand_auc * 100.0, 2) if isinstance(auc, (int, float)) else None

    curr_date = cols["curr_net"]["date"] or cols["curr_auc"]["date"] or report_date
    if not curr_date:
        raise ValueError("Could not determine fortnight date from NSDL report")

    result: dict[str, Any] = {
        "current": {
            "date": curr_date,
            "label": cols["curr_net"]["label"],
            "report_date": report_date or curr_date,
            "auc_as_on": cols["curr_auc"]["date"] or curr_date,
            "auc_equity_cr": round(grand_auc, 2),
            "grand_total_net_cr": round(grand_curr_net, 2),
            "sectors": curr_sectors,
            "has_auc": True,
        }
    }
    if cols["prev_net"] and cols["prev_net"]["date"] and len(prev_sectors) >= 18:
        result["previous"] = {
            "date": cols["prev_net"]["date"],
            "label": cols["prev_net"]["label"],
            "report_date": report_date or curr_date,
            "auc_as_on": None,
            "auc_equity_cr": None,
            "grand_total_net_cr": round(grand_prev_net or 0.0, 2),
            "sectors": prev_sectors,
            "has_auc": False,
        }
    return result


def compute_rollups(periods: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute Last fortnight (1), 3 months (6), and 1 year (24) sector rollups."""
    ordered = sorted(periods, key=lambda p: p["date"], reverse=True)
    if not ordered:
        return {}
    latest = ordered[0]
    latest_auc = latest.get("sectors") or {}
    grand_auc = latest.get("auc_equity_cr")

    # Use the newest period that actually carries Equity AUC for holdings share %.
    auc_source = latest
    if not grand_auc or not any(isinstance(v.get("auc_cr"), (int, float)) for v in latest_auc.values()):
        auc_source = next((p for p in ordered if p.get("has_auc") and p.get("auc_equity_cr")), latest)
        latest_auc = auc_source.get("sectors") or {}
        grand_auc = auc_source.get("auc_equity_cr")

    rollups: dict[str, Any] = {}
    for key, target_n in (("fortnight", 1), ("3m", 6), ("1y", 24)):
        window = ordered[:target_n]
        sector_names: set[str] = set(latest_auc.keys())
        for p in window:
            sector_names.update((p.get("sectors") or {}).keys())
        rows = []
        for name in sector_names:
            vals = [
                p["sectors"][name]["net_cr"]
                for p in window
                if name in (p.get("sectors") or {}) and isinstance(p["sectors"][name].get("net_cr"), (int, float))
            ]
            if not vals and name not in latest_auc:
                continue
            net_total = round(sum(vals), 2) if vals else None
            auc_val = latest_auc.get(name, {}).get("auc_cr")
            share = (
                round(auc_val / grand_auc * 100.0, 2)
                if isinstance(auc_val, (int, float)) and isinstance(grand_auc, (int, float)) and grand_auc > 0
                else None
            )
            rows.append({
                "sector": name,
                "net_cr": net_total,
                "auc_cr": auc_val,
                "share_pct": share,
                "periods_count": len(vals),
            })
        rows.sort(key=lambda r: (r["net_cr"] is None, -(r["net_cr"] if r["net_cr"] is not None else 0.0), r["sector"]))
        total_net = round(sum(r["net_cr"] for r in rows if isinstance(r["net_cr"], (int, float))), 2)
        rollups[key] = {
            "target_periods": target_n,
            "periods": len(window),
            "partial": len(window) < target_n,
            "from": window[-1]["date"],
            "to": window[0]["date"],
            "auc_as_on": auc_source.get("auc_as_on") or auc_source["date"],
            "total_net_cr": total_net,
            "rows": rows,
        }
    return rollups


def fetch_html(url: str, *, allow_selection: bool = False, timeout: int = 30) -> str:
    if not _safe_nsdl_url(url, allow_selection=allow_selection):
        raise ValueError(f"Disallowed NSDL URL: {url}")
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            raise ValueError(f"Unexpected redirect target: {newurl}")
    opener = urllib.request.build_opener(_NoRedirect())
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml"})
    with opener.open(req, timeout=timeout) as resp:
        final_url = resp.geturl() if hasattr(resp, "geturl") else url
        if not _safe_nsdl_url(final_url, allow_selection=allow_selection):
            raise ValueError(f"Unexpected redirect target: {final_url}")
        raw = resp.read(4_000_001)
    if len(raw) > 4_000_000:
        raise ValueError("NSDL report exceeded 4 MB size limit")
    return raw.decode("utf-8", errors="replace")


def _load_previous(path: Path | None) -> dict[str, dict[str, Any]]:
    if not path or not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        out: dict[str, dict[str, Any]] = {}
        for p in data.get("periods") or []:
            if isinstance(p, dict) and isinstance(p.get("date"), str) and isinstance(p.get("sectors"), dict):
                out[p["date"]] = p
        return out
    except (OSError, ValueError, TypeError):
        return {}


def build_payload(
    periods_by_date: dict[str, dict[str, Any]],
    *,
    checked_at_utc: str,
    status: str = "available",
    fetched_reports: int = 0,
    error: str | None = None,
    max_periods: int = 26,
) -> dict[str, Any]:
    ordered = [periods_by_date[d] for d in sorted(periods_by_date.keys(), reverse=True)][:max_periods]
    if not ordered:
        raise ValueError("No valid NSDL fortnightly sector periods collected")
    rollups = compute_rollups(ordered)
    payload: dict[str, Any] = {
        "schema": 1,
        "source": "NSDL Fortnightly Sector-wise FPI Investment Report",
        "source_url": SELECTION_URL,
        "source_terms_status": "public_report_review_recommended",
        "checked_at_utc": checked_at_utc,
        "status": status,
        "latest_period": ordered[0]["date"],
        "latest_label": ordered[0].get("label") or ordered[0]["date"],
        "auc_as_on": ordered[0].get("auc_as_on") or ordered[0]["date"],
        "grand_total_auc_equity_cr": ordered[0].get("auc_equity_cr"),
        "periods_available": len(ordered),
        "fetched_reports": fetched_reports,
        "periods": ordered,
        "rollups": rollups,
    }
    if error:
        payload["refresh_error"] = error
    return payload


def run(output_path: Path, previous_path: Path | None = None, max_periods: int = 24) -> int:
    checked = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cached = _load_previous(previous_path)
    fetched_reports = 0
    error: str | None = None
    try:
        selection_html = fetch_html(SELECTION_URL, allow_selection=True, timeout=25)
        listings = parse_selection_periods(selection_html)[:max_periods]
        if not listings:
            raise ValueError("NSDL selection page listed zero fortnightly reports")

        # Every report carries both its current fortnight and the prior fortnight.
        # Fetch the newest report for AUC + latest flow, then step through missing dates.
        for idx, item in enumerate(listings):
            d = item["date"]
            need_auc = idx == 0
            existing = cached.get(d)
            if existing and (not need_auc or existing.get("has_auc")):
                continue
            report_html = fetch_html(item["url"], timeout=25)
            parsed = parse_sector_report(report_html, report_date=d)
            fetched_reports += 1
            cur = parsed["current"]
            cached[cur["date"]] = cur
            prev = parsed.get("previous")
            if prev and prev["date"] not in cached:
                cached[prev["date"]] = prev
            # Cap network fetches per run so backfill stays polite and fast.
            if fetched_reports >= 16:
                break
        status = "available"
    except Exception as exc:  # pragma: no cover - exercised via unit tests
        error = str(exc)
        status = "stale" if cached else "unavailable"
        print(f"WARNING: NSDL FPI sector refresh failed: {error}", file=sys.stderr)

    if not cached:
        print("ERROR: No verified NSDL FPI sector snapshot available.", file=sys.stderr)
        return 1

    payload = build_payload(
        cached,
        checked_at_utc=checked,
        status=status,
        fetched_reports=fetched_reports,
        error=error,
        max_periods=max(max_periods, 24),
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(output_path)
    print(
        f"NSDL FPI sectors ({payload['status']}): latest={payload['latest_period']} "
        f"periods={payload['periods_available']} fetched={fetched_reports} "
        f"bytes={output_path.stat().st_size}"
    )
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Refresh NSDL fortnightly FPI sector flows.")
    ap.add_argument("output", type=Path, help="Output JSON path (e.g. _site/data/fpi-sectors.json)")
    ap.add_argument("--previous", type=Path, default=None, help="Prior published fpi-sectors.json cache")
    ap.add_argument("--max-periods", type=int, default=24, help="Target fortnightly periods (24 ~= 1 year)")
    args = ap.parse_args()
    return run(args.output, args.previous, max(1, min(args.max_periods, 48)))


if __name__ == "__main__":
    raise SystemExit(main())
