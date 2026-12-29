"""Phase 4 Catalyst & Price-Reaction Engine for Indian Equities (static, $0 budget).

Pure mathematical engine implementing:
- Point-in-time event-session mapping (via TradingCalendar from sebi-rules.json)
- Equal-weight peer-group daily return basket (>=5 peers, excluding the stock),
  falling back to Nifty 500 (`market_adjusted`) when peer count is small — always
  explicitly labeled, never masquerading as an official Nifty Sector index.
- Abnormal returns over 1, 3, 5, and 20 trading sessions (stock minus benchmark)
- Event-session volume / median of strictly preceding 20 trading sessions
- 1-day z-score = 1-day AR / std dev of daily ARs over strictly preceding 120 sessions
- Delivery % extraction from full bhavcopy CSVs (`DELIV_PER`) when available
- Circuit-limit stretch detection & corporate-action split/bonus/complex exclusion
- Multi-cause window check (multiple catalyst events in [t0-1, t0+1])
- Result surprise & one-off isolation (YoY, QoQ, vs past guidance; NEVER 'beat'/'miss'
  when consensus is null)
- Labels: Upcoming | Reacted | Important but no reaction | Unexplained move | Routine
  using strictly 'followed' / 'coincided with' language (never 'caused', never advice).
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import math
import re
import statistics
from pathlib import Path
from typing import Any

from catalyst_classifier import CATALYST_WORTHY_TYPES
from sebi_rules import TradingCalendar, quarter_end_date, quarter_label_from_end


def extract_delivery_from_bhav_dir(bhav_dir: Path | None, max_sessions: int = 200) -> dict[str, dict[str, float]]:
    """Return {symbol: {date_iso: deliv_pct}} from NSE full-bhavcopy CSVs if DELIV_PER exists."""
    if not bhav_dir or not bhav_dir.is_dir():
        return {}
    files = sorted(bhav_dir.glob("sec_bhavdata_full_*.csv"))
    parsed_files: list[tuple[str, Path]] = []
    for p in files:
        m = re.search(r"_(\d{2})(\d{2})(20\d\d)\.csv$", p.name)
        if not m:
            continue
        day_iso = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
        try:
            dt.date.fromisoformat(day_iso)
        except ValueError:
            continue
        parsed_files.append((day_iso, p))
    parsed_files.sort(key=lambda x: x[0])
    out: dict[str, dict[str, float]] = {}
    series_rank = {"EQ": 3, "BE": 2, "BZ": 2, "SM": 1, "ST": 1, "SZ": 1}
    for day_iso, path in parsed_files[-max_sessions:]:
        seen_rank: dict[str, int] = {}
        try:
            text = path.read_text(encoding="utf-8-sig", errors="ignore")
            reader = csv.DictReader(io.StringIO(text))
            if not reader.fieldnames:
                continue
            reader.fieldnames = [h.strip().lstrip("\ufeff").upper() for h in reader.fieldnames]
            if "DELIV_PER" not in reader.fieldnames or "SYMBOL" not in reader.fieldnames:
                continue
            for row in reader:
                series = str(row.get("SERIES") or "").strip().upper()
                rk = series_rank.get(series, 0)
                if rk == 0:
                    continue
                sym = str(row.get("SYMBOL") or "").strip().upper()
                if not sym or rk < seen_rank.get(sym, 0):
                    continue
                raw_dp = str(row.get("DELIV_PER") or "").strip().replace(",", "")
                if not raw_dp or raw_dp == "-":
                    continue
                try:
                    val = float(raw_dp)
                except ValueError:
                    continue
                if math.isfinite(val) and 0.0 <= val <= 100.0:
                    out.setdefault(sym, {})[day_iso] = round(val, 2)
                    seen_rank[sym] = rk
        except OSError:
            continue
    return out


def _build_return_series(rows: list[list[Any]]) -> tuple[list[str], dict[str, dict[str, float]]]:
    """Return (sorted_dates, {date: {close, high, low, open, volume, ret, range_pct, gap_days}})."""
    by_day: dict[str, tuple[dt.date, float, float, float, float, float]] = {}
    for r in rows:
        if not isinstance(r, (list, tuple)) or len(r) < 6:
            continue
        day = str(r[0])[:10]
        try:
            d_obj = dt.date.fromisoformat(day)
            o, h, l, c, v = float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5])
        except (TypeError, ValueError):
            continue
        if not (c > 0 and math.isfinite(c) and math.isfinite(v) and v >= 0):
            continue
        by_day[day] = (d_obj, o, h, l, c, v)
    dates: list[str] = []
    bars: dict[str, dict[str, float]] = {}
    prev_close: float | None = None
    prev_date: dt.date | None = None
    for day in sorted(by_day):
        d_obj, o, h, l, c, v = by_day[day]
        gap_days = (d_obj - prev_date).days if prev_date else 1
        # Avoid computing a misleading single-session return across a >10-day trading halt/gap
        ret = (c / prev_close - 1.0) if (prev_close and prev_close > 0 and gap_days <= 10) else float("nan")
        range_pct = ((h - l) / c * 100.0) if c > 0 else 0.0
        bars[day] = {
            "open": o, "high": h, "low": l, "close": c, "volume": v,
            "ret": ret, "range_pct": range_pct, "gap_days": float(gap_days),
        }
        dates.append(day)
        prev_close = c
        prev_date = d_obj
    return dates, bars


def _load_nifty500_returns(nifty_doc: dict[str, Any] | None) -> dict[str, float]:
    """Extract {date: daily_return} from nifty500.json (`[date, close]` or OHLCV arrays/dicts)."""
    if not isinstance(nifty_doc, dict):
        return {}
    raw_rows = nifty_doc.get("bars") or nifty_doc.get("data") or nifty_doc.get("rows") or []
    by_day: dict[str, float] = {}
    for item in raw_rows:
        try:
            if isinstance(item, (list, tuple)):
                if len(item) >= 5:
                    day, val = str(item[0])[:10], float(item[4])
                elif len(item) >= 2:
                    day, val = str(item[0])[:10], float(item[1])
                else:
                    continue
            elif isinstance(item, dict) and item.get("date") and item.get("close") is not None:
                day, val = str(item["date"])[:10], float(item["close"])
            else:
                continue
        except (TypeError, ValueError):
            continue
        if val > 0 and math.isfinite(val):
            by_day[day] = val
    rets: dict[str, float] = {}
    prev: float | None = None
    for day in sorted(by_day):
        c = by_day[day]
        if prev and prev > 0:
            rets[day] = c / prev - 1.0
        prev = c
    return rets


def _build_corporate_action_guards(eod_payload: dict[str, Any] | None) -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    """Return (unresolved_dates_by_sym, adjusted_split_dates_by_sym) to block false crash labels."""
    unresolved: dict[str, set[str]] = {}
    adjusted: dict[str, set[str]] = {}
    if not isinstance(eod_payload, dict):
        return unresolved, adjusted
    prov = eod_payload.get("adjustment_provenance") or {}
    for ev in (prov.get("unresolved_events") or []):
        if not isinstance(ev, dict):
            continue
        sym = str(ev.get("symbol") or "").upper()
        ex_d = str(ev.get("ex_date") or "")[:10]
        if sym and re.fullmatch(r"20\d\d-\d\d-\d\d", ex_d):
            unresolved.setdefault(sym, set()).add(ex_d)
    # Only flag large split/bonus/demerger ratio jumps (>15%) rather than routine cash dividends
    raw_map = eod_payload.get("raw_data") or {}
    adj_map = eod_payload.get("data") or {}
    for sym, adj_rows in adj_map.items():
        raw_rows = raw_map.get(sym)
        if not isinstance(raw_rows, list) or not isinstance(adj_rows, list):
            continue
        raw_by_d = {str(r[0])[:10]: r for r in raw_rows if isinstance(r, (list, tuple)) and len(r) >= 5}
        adj_by_d = {str(a[0])[:10]: a for a in adj_rows if isinstance(a, (list, tuple)) and len(a) >= 5}
        prev_ratio: float | None = None
        for d in sorted(set(raw_by_d) & set(adj_by_d)):
            r_row, a_row = raw_by_d[d], adj_by_d[d]
            if not a_row[4]:
                continue
            try:
                ratio = float(r_row[4]) / float(a_row[4])
            except (TypeError, ValueError, ZeroDivisionError):
                continue
            if prev_ratio is not None and abs(ratio - prev_ratio) / max(abs(prev_ratio), 1e-9) > 0.15:
                adjusted.setdefault(sym.upper(), set()).add(d)
            prev_ratio = ratio
    return unresolved, adjusted


def _build_group_daily_returns(
    bars_by_sym: dict[str, dict[str, dict[str, float]]],
    group_by_sym: dict[str, str],
    min_peers: int = 5,
) -> dict[str, dict[str, list[tuple[str, float]]]]:
    """Index [(symbol, ret)] per group/day so leave-one-out median resists single-peer circuits."""
    members: dict[str, list[str]] = {}
    for sym, grp in group_by_sym.items():
        if grp and sym in bars_by_sym:
            members.setdefault(grp, []).append(sym)
    out: dict[str, dict[str, list[tuple[str, float]]]] = {}
    for grp, syms in members.items():
        if len(syms) < min_peers + 1:
            continue
        by_day: dict[str, list[tuple[str, float]]] = {}
        for s in syms:
            for d, b in bars_by_sym[s].items():
                r = b["ret"]
                if math.isfinite(r) and abs(r) <= 0.25:
                    by_day.setdefault(d, []).append((s, r))
        out[grp] = by_day
    return out


def _pct_change(cur: float | None, base: float | None) -> float | None:
    if cur is None or base is None or not math.isfinite(cur) or not math.isfinite(base) or base <= 0:
        return None
    return round((cur / base - 1.0) * 100.0, 2)


def _extract_result_metrics(
    sym: str,
    fiscal_q: str,
    fundamentals: dict[str, Any] | None,
    thresholds: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Attach XBRL result metrics ONLY for the matching fiscal quarter (zero future leakage)."""
    if not isinstance(fundamentals, dict) or not fiscal_q:
        return [], None
    stmt = (fundamentals.get("statements") or {}).get(sym)
    q_rows = (fundamentals.get("q") or {}).get(sym) or []
    if not isinstance(stmt, dict) and not q_rows:
        return [], None

    def _num(v: Any) -> float | None:
        return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) else None

    target_qe = quarter_end_date(fiscal_q)
    basis = str(
        (stmt.get("reporting_basis") if isinstance(stmt, dict) else None)
        or (fundamentals.get("meta") or {}).get(sym, {}).get("basis")
        or "Unknown"
    )
    stmt_qe = str(stmt.get("period_end") or "") if isinstance(stmt, dict) else ""
    use_stmt = isinstance(stmt, dict) and isinstance(stmt.get("quarter"), dict) and stmt_qe and quarter_label_from_end(stmt_qe) == fiscal_q
    src_url = (stmt.get("xbrl_url") if use_stmt else None) or (
        (fundamentals.get("meta") or {}).get(sym, {}).get("url")
        if quarter_label_from_end(str((fundamentals.get("meta") or {}).get(sym, {}).get("qe") or "")) == fiscal_q
        else None
    )

    cur_block: dict[str, Any] = {}
    pq_block: dict[str, Any] = {}
    py_block: dict[str, Any] = {}
    period_end = ""

    if use_stmt:
        period_end = stmt_qe
        cur_block = stmt.get("quarter") or {}
        pq_block = stmt.get("previous_quarter") or {}
        py_block = stmt.get("previous_year_quarter") or {}
    elif q_rows and target_qe:
        ordered_q = sorted(
            [r for r in q_rows if isinstance(r, list) and len(r) >= 5 and isinstance(r[0], str)],
            key=lambda r: r[0],
            reverse=True,
        )
        hit_idx = next((i for i, r in enumerate(ordered_q) if r[0][:10] == target_qe), None)
        if hit_idx is not None:
            top = ordered_q[hit_idx]
            period_end = str(top[0])[:10]
            cur_block = {"rev": _num(top[1]), "pat": _num(top[2]), "eps": _num(top[3]), "op": _num(top[4])}
            pq_map = {"03-31": (-1, "12-31"), "06-30": (0, "03-31"), "09-30": (0, "06-30"), "12-31": (0, "09-30")}
            dy_md = pq_map.get(period_end[5:])
            prev_q_end = f"{int(period_end[:4]) + dy_md[0]}-{dy_md[1]}" if (len(period_end) == 10 and dy_md) else ""
            yr_ago = f"{int(period_end[:4]) - 1}{period_end[4:]}" if len(period_end) == 10 else ""
            for r in ordered_q[hit_idx + 1:]:
                r_day = str(r[0])[:10]
                if prev_q_end and r_day == prev_q_end and not pq_block:
                    pq_block = {"rev": _num(r[1]), "pat": _num(r[2]), "eps": _num(r[3]), "op": _num(r[4])}
                if yr_ago and r_day == yr_ago and not py_block:
                    py_block = {"rev": _num(r[1]), "pat": _num(r[2]), "eps": _num(r[3]), "op": _num(r[4])}
                    break

    if not period_end:
        return [], None

    exc_ratio = float(thresholds.get("one_off_exc_pbt_ratio", 0.1))
    oi_ratio = float(thresholds.get("one_off_oi_pbt_ratio", 0.25))
    exc = _num(cur_block.get("exc"))
    oi = _num(cur_block.get("oi"))
    pbt = _num(cur_block.get("pbt"))
    one_off_reasons: list[str] = []
    if exc is not None and abs(exc) >= 1.0:
        if pbt is None or pbt == 0:
            one_off_reasons.append(f"Exceptional item ₹{exc:.1f} cr (PBT zero/unavailable)")
        elif abs(pbt) < 1.0:
            one_off_reasons.append(f"Exceptional item ₹{exc:.1f} cr vs near-zero PBT ₹{pbt:.1f} cr")
        elif abs(exc) >= exc_ratio * abs(pbt):
            pct_txt = f"{min(999.0, abs(exc / pbt) * 100):.0f}%"
            note_dir = " (cushioning loss)" if pbt < 0 < exc else ""
            one_off_reasons.append(f"Exceptional item ₹{exc:.1f} cr ({pct_txt} of |PBT|){note_dir}")
    if oi is not None and abs(oi) >= 1.0:
        if pbt is not None and abs(pbt) >= 1.0 and abs(oi) >= oi_ratio * abs(pbt):
            pct_txt = f"{min(999.0, abs(oi / pbt) * 100):.0f}%"
            note_dir = " (cushioning loss)" if pbt < 0 < oi else ""
            one_off_reasons.append(f"Other income ₹{oi:.1f} cr ({pct_txt} of |PBT|){note_dir}")

    rev_cur, rev_pq, rev_py = _num(cur_block.get("rev")), _num(pq_block.get("rev")), _num(py_block.get("rev"))
    op_cur, op_pq, op_py = _num(cur_block.get("op")), _num(pq_block.get("op")), _num(py_block.get("op"))
    pat_cur, pat_pq, pat_py = _num(cur_block.get("pat")), _num(pq_block.get("pat")), _num(py_block.get("pat"))
    eps_cur, eps_pq, eps_py = _num(cur_block.get("eps")), _num(pq_block.get("eps")), _num(py_block.get("eps"))

    opm_cur = round(op_cur / rev_cur * 100, 2) if (op_cur is not None and rev_cur and rev_cur > 0) else None
    opm_pq = round(op_pq / rev_pq * 100, 2) if (op_pq is not None and rev_pq and rev_pq > 0) else None
    opm_py = round(op_py / rev_py * 100, 2) if (op_py is not None and rev_py and rev_py > 0) else None

    metrics: list[dict[str, Any]] = []
    for key, label, val, pq_v, py_v, unit in [
        ("revenue", "Revenue", rev_cur, rev_pq, rev_py, "₹ cr"),
        ("operating_profit", "Operating profit (excl. OI/exc.)", op_cur, op_pq, op_py, "₹ cr"),
        ("opm", "Operating margin", opm_cur, opm_pq, opm_py, "%"),
        ("pat", "Net profit (PAT)", pat_cur, pat_pq, pat_py, "₹ cr"),
        ("eps", "EPS", eps_cur, eps_pq, eps_py, "₹/sh"),
        ("other_income", "Other income", oi, _num(pq_block.get("oi")), _num(py_block.get("oi")), "₹ cr"),
        ("exceptional", "Exceptional items", exc, _num(pq_block.get("exc")), _num(py_block.get("exc")), "₹ cr"),
    ]:
        if val is None and pq_v is None and py_v is None:
            continue
        is_pct_pt = unit == "%"
        metrics.append({
            "metric": key,
            "label": label,
            "value": round(val, 2) if val is not None else None,
            "unit": unit,
            "basis": basis,
            "period": period_end,
            "previous_quarter": round(pq_v, 2) if pq_v is not None else None,
            "previous_year_quarter": round(py_v, 2) if py_v is not None else None,
            "qoq_change": (round(val - pq_v, 2) if (is_pct_pt and val is not None and pq_v is not None) else _pct_change(val, pq_v)),
            "yoy_change": (round(val - py_v, 2) if (is_pct_pt and val is not None and py_v is not None) else _pct_change(val, py_v)),
            "change_unit": "pp" if is_pct_pt else "%",
            "consensus": None,
            "source_url": src_url,
            "source_page": "XBRL",
        })

    snapshot = {
        "period_end": period_end,
        "basis": basis,
        "sales_yoy": _pct_change(rev_cur, rev_py),
        "sales_qoq": _pct_change(rev_cur, rev_pq),
        "pat_yoy": _pct_change(pat_cur, pat_py),
        "pat_qoq": _pct_change(pat_cur, pat_pq),
        "opm": opm_cur,
        "opm_yoy_pp": round(opm_cur - opm_py, 2) if (opm_cur is not None and opm_py is not None) else None,
        "one_off_flag": bool(one_off_reasons),
        "one_off_note": "; ".join(one_off_reasons) if one_off_reasons else None,
        "consensus_available": False,
        "source_url": src_url,
    }
    return metrics, snapshot


class CatalystEngine:
    def __init__(
        self,
        *,
        rules: dict[str, Any],
        calendar: TradingCalendar,
        eod_payload: dict[str, Any] | None = None,
        nifty500_doc: dict[str, Any] | None = None,
        delivery_map: dict[str, dict[str, float]] | None = None,
        peer_group_by_sym: dict[str, str] | None = None,
        sector_peer_group_by_sym: dict[str, str] | None = None,
        fundamentals: dict[str, Any] | None = None,
    ):
        self.rules = rules
        self.calendar = calendar
        self.th = rules.get("catalyst_thresholds") or {}
        self.rule_version = str(self.th.get("rule_version") or "cat-v1")
        self.z_min = float(self.th.get("abs_z_score_min", 2.0))
        self.vol_min = float(self.th.get("volume_ratio_min", 2.0))
        self.vol_win = int(self.th.get("volume_median_window", 20))
        self.z_win = int(self.th.get("z_score_window", 120))
        self.z_min_obs = int(self.th.get("z_score_min_obs", 60))
        self.min_peers = int(self.th.get("peer_basket_min_peers", 5))
        self.circuit_range = float(self.th.get("circuit_range_pct_max", 0.2))
        self.circuit_ret = float(self.th.get("circuit_abs_ret_pct_min", 4.5))
        self.circuit_days = int(self.th.get("circuit_consecutive_days", 2))
        self.fundamentals = fundamentals or {}
        self.delivery_map = delivery_map or {}
        self.nifty_rets = _load_nifty500_returns(nifty500_doc)
        self.unresolved_ca, self.adjusted_ca = _build_corporate_action_guards(eod_payload)

        self.dates_by_sym: dict[str, list[str]] = {}
        self.bars_by_sym: dict[str, dict[str, dict[str, float]]] = {}
        if isinstance(eod_payload, dict) and isinstance(eod_payload.get("data"), dict):
            for sym, rows in eod_payload["data"].items():
                if isinstance(rows, list) and rows:
                    ds, bs = _build_return_series(rows)
                    if ds:
                        self.dates_by_sym[sym.upper()] = ds
                        self.bars_by_sym[sym.upper()] = bs

        self.peer_group_by_sym = {k.upper(): v for k, v in (peer_group_by_sym or {}).items() if v}
        self.sector_group_by_sym = {k.upper(): v for k, v in (sector_peer_group_by_sym or {}).items() if v}
        self._peer_daily = _build_group_daily_returns(self.bars_by_sym, self.peer_group_by_sym, min_peers=self.min_peers)
        self._sector_daily = _build_group_daily_returns(self.bars_by_sym, self.sector_group_by_sym, min_peers=self.min_peers)

    def _group_median_return(self, daily_map: dict[str, dict[str, list[tuple[str, float]]]], grp: str | None, sym: str, day: str) -> float | None:
        if not grp or grp not in daily_map:
            return None
        items = daily_map[grp].get(day)
        if not items:
            return None
        vals = [r for s, r in items if s != sym]
        if len(vals) < self.min_peers:
            return None
        return statistics.median(vals)

    def _pick_benchmark_kind(self, sym: str, day: str) -> str:
        """Choose ONE consistent benchmark tier for a symbol/date (peer -> sector -> nifty500)."""
        if self._group_median_return(self._peer_daily, self.peer_group_by_sym.get(sym), sym, day) is not None:
            return "peer_basket"
        if self._group_median_return(self._sector_daily, self.sector_group_by_sym.get(sym), sym, day) is not None:
            return "sector_basket"
        if day in self.nifty_rets:
            return "nifty500"
        return "unavailable"

    def _bench_return_for_kind(self, sym: str, day: str, kind: str) -> float | None:
        if kind == "peer_basket":
            return self._group_median_return(self._peer_daily, self.peer_group_by_sym.get(sym), sym, day)
        if kind == "sector_basket":
            return self._group_median_return(self._sector_daily, self.sector_group_by_sym.get(sym), sym, day)
        if kind == "nifty500":
            return self.nifty_rets.get(day)
        return None

    def _is_ca_adjacent(self, sym: str, dates: list[str], lo: int, hi: int) -> tuple[bool, str]:
        unres = self.unresolved_ca.get(sym, set())
        adj = self.adjusted_ca.get(sym, set())
        if not unres and not adj:
            return False, ""
        for i in range(max(0, lo), min(len(dates) - 1, hi) + 1):
            d = dates[i]
            if d in unres:
                return True, f"Unresolved corporate action on {d}"
            if d in adj:
                return True, f"Split/bonus/demerger adjustment boundary on {d}"
        return False, ""

    def _is_circuit_stretched(self, bars: dict[str, dict[str, float]], dates: list[str], idx: int) -> bool:
        """Strictly backward check (no future lookahead!) detecting >=2 consecutive circuit-lock sessions."""
        streak = 0
        for i in range(idx, max(-1, idx - 5), -1):
            b = bars[dates[i]]
            is_std_lock = math.isfinite(b["ret"]) and abs(b["ret"] * 100.0) >= self.circuit_ret and b["range_pct"] <= self.circuit_range
            is_tight_lock = math.isfinite(b["ret"]) and abs(b["ret"] * 100.0) >= 1.9 and b["range_pct"] <= 0.1
            if is_std_lock or is_tight_lock:
                streak += 1
                if streak >= self.circuit_days:
                    return True
            else:
                break
        return False

    def _compute_metrics_at(self, sym: str, idx: int, include_window: bool = False) -> dict[str, Any]:
        dates = self.dates_by_sym[sym]
        bars = self.bars_by_sym[sym]
        t0 = dates[idx]
        b0 = bars[t0]

        # Strictly preceding 20 trading sessions for median volume baseline (no lookahead!)
        vol_slice = [bars[d]["volume"] for d in dates[max(0, idx - self.vol_win):idx] if bars[d]["volume"] > 0]
        vol_ratio: float | None = None
        if len(vol_slice) >= 10:
            med_vol = statistics.median(vol_slice)
            if med_vol > 0:
                vol_ratio = round(b0["volume"] / med_vol, 2)

        # Lock one benchmark tier for t0, hist_ar, cumulative windows, and chart series
        bench_kind = self._pick_benchmark_kind(sym, t0)
        r0 = b0["ret"]
        br0 = self._bench_return_for_kind(sym, t0, bench_kind)
        ar_1d_dec = (r0 - br0) if (math.isfinite(r0) and br0 is not None) else None

        hist_ar: list[float] = []
        for d in dates[max(0, idx - self.z_win):idx]:
            rd = bars[d]["ret"]
            brd = self._bench_return_for_kind(sym, d, bench_kind)
            if math.isfinite(rd) and brd is not None:
                hist_ar.append(rd - brd)

        z_score: float | None = None
        if ar_1d_dec is not None and len(hist_ar) >= self.z_min_obs:
            sd = statistics.stdev(hist_ar)
            if sd > 1e-9:
                z_score = round(ar_1d_dec / sd, 2)

        # Cumulative abnormal returns over 1, 3, 5, 20 trading sessions (null if CA inside span)
        ar_windows: dict[str, float | None] = {}
        for w in (1, 3, 5, 20):
            end_i = idx + w - 1
            if end_i >= len(dates) or idx == 0:
                ar_windows[f"ar_{w}d"] = None
                continue
            if any(bars[dates[k]]["gap_days"] > 10 for k in range(idx, end_i + 1)):
                ar_windows[f"ar_{w}d"] = None
                continue
            if w > 1:
                ca_span, _ = self._is_ca_adjacent(sym, dates, idx, end_i)
                if ca_span:
                    ar_windows[f"ar_{w}d"] = None
                    continue
            c_prev = bars[dates[idx - 1]]["close"]
            c_end = bars[dates[end_i]]["close"]
            stock_cum = (c_end / c_prev - 1.0) if c_prev > 0 else float("nan")
            bench_prod = 1.0
            ok_bench = bench_kind != "unavailable"
            if ok_bench:
                for k in range(idx, end_i + 1):
                    brk = self._bench_return_for_kind(sym, dates[k], bench_kind)
                    if brk is None:
                        ok_bench = False
                        break
                    bench_prod *= (1.0 + brk)
            if math.isfinite(stock_cum) and ok_bench:
                ar_windows[f"ar_{w}d"] = round((stock_cum - (bench_prod - 1.0)) * 100.0, 2)
            else:
                ar_windows[f"ar_{w}d"] = None

        deliv_pct = self.delivery_map.get(sym, {}).get(t0)
        ca_hit, ca_reason = self._is_ca_adjacent(sym, dates, idx - 1, idx + 1)
        circuit = self._is_circuit_stretched(bars, dates, idx)

        window_pts: list[list[Any]] = []
        if include_window and idx >= 1:
            base_c = bars[dates[idx - 1]]["close"]
            start_w = max(0, idx - 10)
            end_w = min(len(dates) - 1, idx + 20)
            b_levels: dict[int, float | None] = {}
            if bench_kind != "unavailable":
                b_levels[idx - 1] = 100.0
                lvl = 100.0
                for k in range(idx, end_w + 1):
                    brk = self._bench_return_for_kind(sym, dates[k], bench_kind)
                    if brk is None:
                        b_levels[k] = None
                        break
                    lvl = lvl * (1.0 + brk)
                    b_levels[k] = round(lvl, 2)
                lvl = 100.0
                for k in range(idx - 1, start_w, -1):
                    brk = self._bench_return_for_kind(sym, dates[k], bench_kind)
                    if brk is None:
                        b_levels[k - 1] = None
                        break
                    denom = 1.0 + brk
                    lvl = lvl / denom if denom > 0 else lvl
                    b_levels[k - 1] = round(lvl, 2)
            for k in range(start_w, end_w + 1):
                dk = dates[k]
                bk = bars[dk]
                rel_s = round(bk["close"] / base_c * 100.0, 2) if base_c > 0 else None
                window_pts.append([dk, rel_s, b_levels.get(k), round(bk["volume"], 0), 1 if dk == t0 else 0])

        return {
            "reaction_session": t0,
            "stock_ret_1d": round(r0 * 100.0, 2) if math.isfinite(r0) else None,
            "bench_ret_1d": round(br0 * 100.0, 2) if br0 is not None else None,
            "benchmark_kind": bench_kind,
            **ar_windows,
            "vol_ratio_20d": vol_ratio,
            "z_score_1d": z_score,
            "delivery_pct": deliv_pct,
            "circuit_stretched": circuit,
            "corporate_action_excluded": ca_hit,
            "corporate_action_note": ca_reason or None,
            "window": window_pts,
        }

    def assess_company_events(
        self,
        sym: str,
        events: list[dict[str, Any]],
        today: str,
    ) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        """Attach `assessment` (and exact-quarter `result_metrics`) to each event."""
        sym_u = sym.upper()
        dates = self.dates_by_sym.get(sym_u) or []
        date_to_idx = {d: i for i, d in enumerate(dates)}
        win_days = int(self.th.get("multi_cause_window_days", 1))

        # Only map actual reaction sessions of meaningful disclosures (not routine SHP/schedules)
        catalyst_dates: list[tuple[str, str]] = []
        explaining_dates: set[str] = set()
        for ev in events:
            if ev.get("status") in ("cancelled", "estimated", "overdue", "rescheduled"):
                continue
            is_explainer = ev.get("is_catalyst") or ev.get("type") in {
                "results", "board_outcome", "presentation", "transcript", "concall_audio", "announcement"
            }
            rs, _ = self.calendar.map_reaction_session(ev["date_ist"], ev.get("time_ist"), dates or None)
            if rs and is_explainer:
                explaining_dates.add(rs)
                if ev.get("is_catalyst"):
                    catalyst_dates.append((rs, ev["event_id"]))

        latest_snapshot: dict[str, Any] | None = None
        ordered_events = sorted(events, key=lambda e: (e.get("date_ist") or "", e.get("time_ist") or ""), reverse=True)
        # Pre-allocate window chart slots: prioritize results + Reacted events (up to 20), then newest catalysts
        win_emitted = 0
        win_cap = 20
        for ev in ordered_events:
            status = ev.get("status")
            ev_date = ev.get("date_ist") or ""
            is_future = status in ("estimated", "overdue") or ev_date > today

            if ev.get("type") == "results":
                metrics, snap = _extract_result_metrics(sym_u, ev.get("fiscal_quarter") or "", self.fundamentals, self.th)
                if snap and (latest_snapshot is None or snap["period_end"] > latest_snapshot["period_end"]):
                    latest_snapshot = snap
                if metrics and status not in ("estimated", "overdue", "cancelled"):
                    ev["result_metrics"] = metrics
                    if snap:
                        ev["one_off_flag"] = snap["one_off_flag"]
                        ev["one_off_note"] = snap["one_off_note"]

            if is_future or status in ("cancelled", "rescheduled"):
                if status == "overdue":
                    lbl = "Overdue"
                    expl = f"Estimated statutory deadline {ev_date} passed with no matching filing found in free feeds; verify on NSE/BSE."
                elif status == "cancelled":
                    lbl = "Routine"
                    expl = "Event cancelled; reaction not evaluated."
                elif status == "rescheduled":
                    lbl = "Rescheduled"
                    expl = "Earlier meeting notice superseded by rescheduled date."
                else:
                    lbl = "Upcoming"
                    expl = f"Scheduled or estimated for {ev_date}; market reaction not yet observed."
                ev["assessment"] = {
                    "label": lbl,
                    "surprise_basis": "unavailable_pending_results" if ev.get("type") == "results" else "none",
                    "consensus": None,
                    "rule_version": self.rule_version,
                    "explanation": expl,
                }
                continue

            rs, timing_basis = self.calendar.map_reaction_session(ev_date, ev.get("time_ist"), dates or None)
            if not rs or rs not in date_to_idx:
                ev["assessment"] = {
                    "label": "Upcoming" if timing_basis == "awaiting_eod_session" else "Routine",
                    "reaction_session": rs,
                    "timing_basis": timing_basis,
                    "surprise_basis": "yoy_qoq_no_consensus" if ev.get("type") == "results" else "none",
                    "consensus": None,
                    "rule_version": self.rule_version,
                    "explanation": "Awaiting reaction trading session EOD data." if timing_basis == "awaiting_eod_session" else "EOD price history unavailable for this symbol/date.",
                }
                continue

            idx = date_to_idx[rs]
            is_cat_ev = bool(ev.get("is_catalyst") or ev.get("type") == "results")
            m = self._compute_metrics_at(sym_u, idx, include_window=False)
            z_tmp, vr_tmp = m["z_score_1d"], m["vol_ratio_20d"]
            is_reacted_tmp = (
                not m["corporate_action_excluded"]
                and z_tmp is not None and vr_tmp is not None
                and abs(z_tmp) >= self.z_min and vr_tmp >= self.vol_min
            )
            want_win = (is_cat_ev or is_reacted_tmp) and (is_reacted_tmp or ev.get("type") == "results" or win_emitted < 12) and win_emitted < win_cap
            if want_win:
                m = self._compute_metrics_at(sym_u, idx, include_window=True)
                if m.get("window"):
                    win_emitted += 1
            win_omitted_cap = (is_cat_ev or is_reacted_tmp) and not m.get("window")

            rs_d = dt.date.fromisoformat(rs)
            nearby = {
                eid
                for cd, eid in catalyst_dates
                if eid != ev["event_id"] and abs((dt.date.fromisoformat(cd) - rs_d).days) <= win_days
            }
            multi_cause = len(nearby) > 0

            bench_lbl = {
                "peer_basket": "peer-group basket",
                "sector_basket": "sector peer basket",
                "nifty500": "Nifty 500",
            }.get(m["benchmark_kind"], "benchmark unavailable")
            z = m["z_score_1d"]
            vr = m["vol_ratio_20d"]
            reacted = (
                not m["corporate_action_excluded"]
                and z is not None
                and vr is not None
                and abs(z) >= self.z_min
                and vr >= self.vol_min
            )
            if m["corporate_action_excluded"]:
                label = "Routine"
                reason = f"Excluded from catalyst reaction check: {m['corporate_action_note']}."
            elif reacted:
                label = "Reacted"
                direction = "up" if (m["ar_1d"] or 0) >= 0 else "down"
                reason = (
                    f"A move ({direction} {abs(m['ar_1d'] or 0):.2f}% vs {bench_lbl}, z={z:+.2f}, vol={vr:.2f}× 20d median) "
                    f"followed this filing on {rs}"
                    + ("; multiple causes possible (overlapping catalyst in window)." if multi_cause else ".")
                    + (" Circuit-limit stretch detected across consecutive sessions." if m["circuit_stretched"] else "")
                )
            elif ev.get("is_catalyst") or ev["type"] in CATALYST_WORTHY_TYPES:
                label = "Important but no reaction"
                parts = []
                if m["ar_1d"] is not None:
                    parts.append(f"1d AR {m['ar_1d']:+.2f}% vs {bench_lbl}")
                if z is not None:
                    parts.append(f"z={z:+.2f}")
                if vr is not None:
                    parts.append(f"vol={vr:.2f}×")
                reason = (
                    f"Catalyst disclosure on {ev_date}; price move on {rs} "
                    f"({', '.join(parts) if parts else 'insufficient baseline'}) stayed below |z|>={self.z_min:g} and vol>={self.vol_min:g}×."
                )
            else:
                label = "Routine"
                reason = f"Non-catalyst filing coincided with {m['ar_1d']:+.2f}% 1d AR vs {bench_lbl} on {rs}." if m["ar_1d"] is not None else f"Routine disclosure on {ev_date}."

            ev["assessment"] = {
                "label": label,
                "timing_basis": timing_basis,
                "event_time_ist": ev.get("event_time_ist"),
                "surprise_basis": "yoy_qoq_no_consensus" if ev.get("type") == "results" else "none",
                "consensus": None,
                "multi_cause_possible": multi_cause,
                "window_omitted_cap": win_omitted_cap,
                "rule_version": self.rule_version,
                "explanation": reason,
                **m,
            }

        # Populate latest_snapshot from fundamentals even if the company has no recent results event row
        if latest_snapshot is None:
            stmt_top = (self.fundamentals.get("statements") or {}).get(sym_u)
            if isinstance(stmt_top, dict) and stmt_top.get("period_end"):
                fq_top = quarter_label_from_end(str(stmt_top["period_end"])[:10])
                if fq_top:
                    _, latest_snapshot = _extract_result_metrics(sym_u, fq_top, self.fundamentals, self.th)

        unexplained: list[dict[str, Any]] = []
        if len(dates) > self.z_min_obs + 5:
            scan_start = max(self.z_min_obs, len(dates) - 45)
            for idx in range(scan_start, len(dates)):
                day = dates[idx]
                d_obj = dt.date.fromisoformat(day)
                near_filing = any(
                    0 <= (d_obj - dt.date.fromisoformat(ed)).days <= 2
                    for ed in explaining_dates
                    if re.fullmatch(r"20\d\d-\d\d-\d\d", ed)
                )
                if near_filing:
                    continue
                m = self._compute_metrics_at(sym_u, idx, include_window=False)
                if m["corporate_action_excluded"]:
                    continue
                if m["z_score_1d"] is not None and m["vol_ratio_20d"] is not None:
                    if abs(m["z_score_1d"]) >= self.z_min and m["vol_ratio_20d"] >= self.vol_min:
                        bench_lbl = {
                            "peer_basket": "peer-group basket",
                            "sector_basket": "sector peer basket",
                            "nifty500": "Nifty 500",
                        }.get(m["benchmark_kind"], "benchmark")
                        unexplained.append({
                            "symbol": sym_u,
                            "date_ist": day,
                            "label": "Unexplained move",
                            "ar_1d": m["ar_1d"],
                            "stock_ret_1d": m["stock_ret_1d"],
                            "vol_ratio_20d": m["vol_ratio_20d"],
                            "z_score_1d": m["z_score_1d"],
                            "delivery_pct": m["delivery_pct"],
                            "benchmark_kind": m["benchmark_kind"],
                            "circuit_stretched": m["circuit_stretched"],
                            "rule_version": self.rule_version,
                            "explanation": (
                                f"Unexplained move on {day}: {m['ar_1d']:+.2f}% vs {bench_lbl} "
                                f"(z={m['z_score_1d']:+.2f}, vol={m['vol_ratio_20d']:.2f}× 20d median) with no matched filing found in prior 2 days."
                            ),
                        })
        unexplained.sort(key=lambda x: abs(x["z_score_1d"] or 0), reverse=True)
        return latest_snapshot, unexplained[:5]
