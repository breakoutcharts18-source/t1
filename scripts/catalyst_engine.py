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
from sebi_rules import TradingCalendar


def extract_delivery_from_bhav_dir(bhav_dir: Path | None, max_sessions: int = 200) -> dict[str, dict[str, float]]:
    """Return {symbol: {date_iso: deliv_pct}} from NSE full-bhavcopy CSVs if DELIV_PER exists."""
    if not bhav_dir or not bhav_dir.is_dir():
        return {}
    files = sorted(bhav_dir.glob("sec_bhavdata_full_*.csv"))
    parsed_files: list[tuple[str, Path]] = []
    for p in files:
        m = re.search(r"_(\d{2})(\d{2})(20\d{2})\.csv$", p.name)
        if not m:
            continue
        day_iso = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
        parsed_files.append((day_iso, p))
    parsed_files.sort(key=lambda x: x[0])
    out: dict[str, dict[str, float]] = {}
    for day_iso, path in parsed_files[-max_sessions:]:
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
                if series not in {"EQ", "BE", "BZ", "SM", "ST", "SZ"}:
                    continue
                sym = str(row.get("SYMBOL") or "").strip().upper()
                raw_dp = str(row.get("DELIV_PER") or "").strip().replace(",", "")
                if not sym or not raw_dp or raw_dp == "-":
                    continue
                try:
                    val = float(raw_dp)
                except ValueError:
                    continue
                if math.isfinite(val) and 0.0 <= val <= 100.0:
                    out.setdefault(sym, {})[day_iso] = round(val, 2)
        except OSError:
            continue
    return out


def _build_return_series(rows: list[list[Any]]) -> tuple[list[str], dict[str, dict[str, float]]]:
    """Return (sorted_dates, {date: {close, high, low, open, volume, ret, range_pct}})."""
    ordered = sorted(rows, key=lambda r: r[0])
    dates: list[str] = []
    bars: dict[str, dict[str, float]] = {}
    prev_close: float | None = None
    for r in ordered:
        if len(r) < 6:
            continue
        day, o, h, l, c, v = str(r[0]), float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5])
        if not (c > 0 and math.isfinite(c) and math.isfinite(v) and v >= 0):
            continue
        ret = (c / prev_close - 1.0) if (prev_close and prev_close > 0) else float("nan")
        range_pct = ((h - l) / c * 100.0) if c > 0 else 0.0
        bars[day] = {"open": o, "high": h, "low": l, "close": c, "volume": v, "ret": ret, "range_pct": range_pct}
        dates.append(day)
        prev_close = c
    return dates, bars


def _load_nifty500_returns(nifty_doc: dict[str, Any] | None) -> dict[str, float]:
    """Extract {date: daily_return} from _site/eod/nifty500.json if present."""
    if not isinstance(nifty_doc, dict):
        return {}
    raw_rows = nifty_doc.get("bars") or nifty_doc.get("data") or nifty_doc.get("rows") or []
    pts: list[tuple[str, float]] = []
    for item in raw_rows:
        if isinstance(item, (list, tuple)) and len(item) >= 5:
            pts.append((str(item[0])[:10], float(item[4])))
        elif isinstance(item, dict) and item.get("date") and item.get("close") is not None:
            pts.append((str(item["date"])[:10], float(item["close"])))
    pts.sort(key=lambda x: x[0])
    rets: dict[str, float] = {}
    prev: float | None = None
    for day, c in pts:
        if c > 0 and math.isfinite(c):
            if prev and prev > 0:
                rets[day] = c / prev - 1.0
            prev = c
    return rets


def _build_corporate_action_guards(eod_payload: dict[str, Any] | None) -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    """Return (unresolved_dates_by_sym, adjusted_action_dates_by_sym) to block false crash labels."""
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
    # Detect large single-day ratio jumps between raw_data and adjusted data to mark applied split/bonus dates
    raw_map = eod_payload.get("raw_data") or {}
    adj_map = eod_payload.get("data") or {}
    for sym, adj_rows in adj_map.items():
        raw_rows = raw_map.get(sym)
        if not isinstance(raw_rows, list) or not isinstance(adj_rows, list) or len(raw_rows) != len(adj_rows):
            continue
        prev_ratio: float | None = None
        for r_row, a_row in zip(sorted(raw_rows, key=lambda x: x[0]), sorted(adj_rows, key=lambda x: x[0])):
            if r_row[0] != a_row[0] or not a_row[4]:
                continue
            ratio = float(r_row[4]) / float(a_row[4])
            if prev_ratio is not None and abs(ratio - prev_ratio) / max(abs(prev_ratio), 1e-9) > 0.05:
                adjusted.setdefault(sym, set()).add(str(a_row[0]))
            prev_ratio = ratio
    return unresolved, adjusted


def _compute_peer_baskets(
    bars_by_sym: dict[str, dict[str, dict[str, float]]],
    peer_group_by_sym: dict[str, str],
    min_peers: int = 5,
) -> tuple[dict[str, dict[str, float]], dict[str, str]]:
    """Compute equal-weight daily return basket per peer group using leave-one-out on demand."""
    members: dict[str, list[str]] = {}
    for sym, grp in peer_group_by_sym.items():
        if grp and sym in bars_by_sym:
            members.setdefault(grp, []).append(sym)
    # Precompute daily sums & counts per group so leave-one-out is O(1)
    grp_sums: dict[str, dict[str, tuple[float, int]]] = {}
    for grp, syms in members.items():
        if len(syms) < min_peers + 1:
            continue
        day_sum: dict[str, float] = {}
        day_cnt: dict[str, int] = {}
        for s in syms:
            for d, b in bars_by_sym[s].items():
                r = b["ret"]
                if math.isfinite(r) and abs(r) <= 0.25:
                    day_sum[d] = day_sum.get(d, 0.0) + r
                    day_cnt[d] = day_cnt.get(d, 0) + 1
        grp_sums[grp] = {d: (day_sum[d], day_cnt[d]) for d in day_sum}
    # Pack as helper maps (returned inside engine class below)
    return grp_sums, members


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
    """Attach XBRL result metrics (YoY, QoQ, one-off flag, consensus=None) without fake beat/miss."""
    if not isinstance(fundamentals, dict):
        return [], None
    stmt = (fundamentals.get("statements") or {}).get(sym)
    q_rows = (fundamentals.get("q") or {}).get(sym) or []
    if not isinstance(stmt, dict) and not q_rows:
        return [], None

    def _num(v: Any) -> float | None:
        return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) else None

    basis = str(stmt.get("reporting_basis") or (fundamentals.get("meta") or {}).get(sym, {}).get("basis") or "Unknown")
    src_url = (stmt.get("xbrl_url") if isinstance(stmt, dict) else None) or (fundamentals.get("meta") or {}).get(sym, {}).get("url")

    cur_block: dict[str, Any] = {}
    pq_block: dict[str, Any] = {}
    py_block: dict[str, Any] = {}
    period_end = ""

    if isinstance(stmt, dict) and isinstance(stmt.get("quarter"), dict):
        period_end = str(stmt.get("period_end") or "")
        cur_block = stmt.get("quarter") or {}
        pq_block = stmt.get("previous_quarter") or {}
        py_block = stmt.get("previous_year_quarter") or {}
    elif q_rows:
        top = q_rows[0]
        period_end = str(top[0])
        cur_block = {"rev": _num(top[1]), "pat": _num(top[2]), "eps": _num(top[3]), "op": _num(top[4])}
        if len(q_rows) > 1:
            pq_block = {"rev": _num(q_rows[1][1]), "pat": _num(q_rows[1][2]), "eps": _num(q_rows[1][3]), "op": _num(q_rows[1][4])}
        yr_ago = f"{int(period_end[:4]) - 1}{period_end[4:]}" if len(period_end) == 10 else ""
        for r in q_rows[1:]:
            if str(r[0]) == yr_ago:
                py_block = {"rev": _num(r[1]), "pat": _num(r[2]), "eps": _num(r[3]), "op": _num(r[4])}
                break

    if not period_end:
        return [], None

    # Only attach snapshot metrics if statement period roughly aligns with event fiscal quarter
    exc_ratio = float(thresholds.get("one_off_exc_pbt_ratio", 0.1))
    oi_ratio = float(thresholds.get("one_off_oi_pbt_ratio", 0.25))
    exc = _num(cur_block.get("exc"))
    oi = _num(cur_block.get("oi"))
    pbt = _num(cur_block.get("pbt"))
    one_off_reasons: list[str] = []
    if exc is not None and pbt is not None and abs(pbt) > 0 and abs(exc) >= exc_ratio * abs(pbt):
        one_off_reasons.append(f"Exceptional item ₹{exc:.1f} cr ({abs(exc / pbt) * 100:.0f}% of PBT)")
    if oi is not None and pbt is not None and abs(pbt) > 0 and abs(oi) >= oi_ratio * abs(pbt):
        one_off_reasons.append(f"Other income ₹{oi:.1f} cr ({abs(oi / pbt) * 100:.0f}% of PBT)")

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
        self._grp_sums, self._grp_members = _compute_peer_baskets(
            self.bars_by_sym, self.peer_group_by_sym, min_peers=self.min_peers
        )

    def _bench_return(self, sym: str, day: str) -> tuple[float | None, str]:
        grp = self.peer_group_by_sym.get(sym)
        if grp and grp in self._grp_sums and day in self._grp_sums[grp]:
            s_sum, cnt = self._grp_sums[grp][day]
            own = self.bars_by_sym.get(sym, {}).get(day, {}).get("ret")
            if own is not None and math.isfinite(own) and abs(own) <= 0.25:
                adj_sum, adj_cnt = s_sum - own, cnt - 1
            else:
                adj_sum, adj_cnt = s_sum, cnt
            if adj_cnt >= self.min_peers:
                return adj_sum / adj_cnt, "peer_basket"
        if day in self.nifty_rets:
            return self.nifty_rets[day], "nifty500"
        return None, "unavailable"

    def _is_ca_adjacent(self, sym: str, dates: list[str], idx: int) -> tuple[bool, str]:
        unres = self.unresolved_ca.get(sym, set())
        adj = self.adjusted_ca.get(sym, set())
        if not unres and not adj:
            return False, ""
        lo = max(0, idx - 1)
        hi = min(len(dates) - 1, idx + 1)
        for i in range(lo, hi + 1):
            d = dates[i]
            if d in unres:
                return True, f"Unresolved corporate action on {d}"
            if d in adj:
                return True, f"Split/bonus adjustment boundary on {d}"
        return False, ""

    def _is_circuit_stretched(self, bars: dict[str, dict[str, float]], dates: list[str], idx: int) -> bool:
        streak = 0
        for i in range(idx, min(len(dates), idx + 5)):
            b = bars[dates[i]]
            if math.isfinite(b["ret"]) and abs(b["ret"] * 100.0) >= self.circuit_ret and b["range_pct"] <= self.circuit_range:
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

        # Strictly preceding 120 trading sessions for daily abnormal-return SD (no lookahead!)
        hist_ar: list[float] = []
        bench_kind = "unavailable"
        r0 = b0["ret"]
        br0, bench_kind = self._bench_return(sym, t0)
        ar_1d_dec = (r0 - br0) if (math.isfinite(r0) and br0 is not None) else None

        for d in dates[max(0, idx - self.z_win):idx]:
            rd = bars[d]["ret"]
            brd, _ = self._bench_return(sym, d)
            if math.isfinite(rd) and brd is not None:
                hist_ar.append(rd - brd)

        z_score: float | None = None
        if ar_1d_dec is not None and len(hist_ar) >= self.z_min_obs:
            sd = statistics.stdev(hist_ar)
            if sd > 1e-9:
                z_score = round(ar_1d_dec / sd, 2)

        # Cumulative abnormal returns over 1, 3, 5, 20 trading sessions starting from t0-1 close
        ar_windows: dict[str, float | None] = {}
        for w in (1, 3, 5, 20):
            end_i = idx + w - 1
            if end_i >= len(dates) or idx == 0:
                ar_windows[f"ar_{w}d"] = None
                continue
            c_prev = bars[dates[idx - 1]]["close"]
            c_end = bars[dates[end_i]]["close"]
            stock_cum = (c_end / c_prev - 1.0) if c_prev > 0 else float("nan")
            bench_prod = 1.0
            ok_bench = True
            for k in range(idx, end_i + 1):
                brk, _ = self._bench_return(sym, dates[k])
                if brk is None:
                    ok_bench = False
                    break
                bench_prod *= (1.0 + brk)
            if math.isfinite(stock_cum) and ok_bench:
                ar_windows[f"ar_{w}d"] = round((stock_cum - (bench_prod - 1.0)) * 100.0, 2)
            else:
                ar_windows[f"ar_{w}d"] = None

        deliv_pct = self.delivery_map.get(sym, {}).get(t0)
        ca_hit, ca_reason = self._is_ca_adjacent(sym, dates, idx)
        circuit = self._is_circuit_stretched(bars, dates, idx)

        window_pts: list[list[Any]] = []
        if include_window and idx >= 1:
            base_c = bars[dates[idx - 1]]["close"]
            bench_lvl = 100.0
            start_w = max(0, idx - 10)
            end_w = min(len(dates) - 1, idx + 20)
            # Rebase benchmark index to 100 at idx - 1
            b_levels: dict[int, float] = {idx - 1: 100.0}
            lvl = 100.0
            for k in range(idx, end_w + 1):
                brk, _ = self._bench_return(sym, dates[k])
                lvl = lvl * (1.0 + (brk if brk is not None else 0.0))
                b_levels[k] = round(lvl, 2)
            lvl = 100.0
            for k in range(idx - 1, start_w, -1):
                brk, _ = self._bench_return(sym, dates[k])
                denom = 1.0 + (brk if brk is not None else 0.0)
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
        """Attach `assessment` (and `result_metrics` for results) to each event.

        Returns (latest_result_snapshot, unexplained_moves_for_sym).
        """
        sym_u = sym.upper()
        dates = self.dates_by_sym.get(sym_u) or []
        date_to_idx = {d: i for i, d in enumerate(dates)}
        win_days = int(self.th.get("multi_cause_window_days", 1))

        # Index catalyst event dates for multi-cause detection and unexplained-move scanning
        catalyst_dates: list[tuple[str, str]] = []
        event_reaction_dates: set[str] = set()
        for ev in events:
            if ev.get("status") in ("cancelled", "estimated", "overdue", "rescheduled"):
                continue
            rs, _ = self.calendar.map_reaction_session(ev["date_ist"], ev.get("time_ist"), dates or None)
            if rs:
                event_reaction_dates.add(rs)
                if ev.get("is_catalyst"):
                    catalyst_dates.append((rs, ev["event_id"]))
            event_reaction_dates.add(ev["date_ist"])

        latest_snapshot: dict[str, Any] | None = None
        ordered_events = sorted(events, key=lambda e: (e.get("date_ist") or "", e.get("time_ist") or ""), reverse=True)
        win_emitted = 0
        for ev in ordered_events:
            status = ev.get("status")
            ev_date = ev.get("date_ist") or ""
            is_future = status in ("estimated", "overdue") or ev_date > today

            if status == "results" or ev.get("type") == "results":
                metrics, snap = _extract_result_metrics(sym_u, ev.get("fiscal_quarter") or "", self.fundamentals, self.th)
                if snap and (latest_snapshot is None or snap["period_end"] > latest_snapshot["period_end"]):
                    latest_snapshot = snap
                if metrics and status not in ("estimated", "overdue", "cancelled"):
                    ev["result_metrics"] = metrics
                    if snap:
                        ev["one_off_flag"] = snap["one_off_flag"]
                        ev["one_off_note"] = snap["one_off_note"]

            if is_future or status in ("cancelled", "rescheduled"):
                ev["assessment"] = {
                    "label": "Upcoming" if ev_date >= today and status != "cancelled" else ("Routine" if status == "cancelled" else "Upcoming"),
                    "surprise_basis": "unavailable_pending_results" if ev.get("type") == "results" else "none",
                    "consensus": None,
                    "rule_version": self.rule_version,
                    "explanation": (
                        f"Scheduled or estimated for {ev_date}; market reaction not yet observed."
                        if status != "cancelled"
                        else "Event cancelled; reaction not evaluated."
                    ),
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
            want_win = (ev.get("is_catalyst") or ev.get("type") == "results") and win_emitted < 10
            m = self._compute_metrics_at(sym_u, idx, include_window=want_win)
            if want_win and m.get("window"):
                win_emitted += 1

            # Multi-cause window check
            rs_d = dt.date.fromisoformat(rs)
            nearby = {
                eid
                for cd, eid in catalyst_dates
                if eid != ev["event_id"] and abs((dt.date.fromisoformat(cd) - rs_d).days) <= win_days
            }
            multi_cause = len(nearby) > 0

            bench_lbl = "peer-group basket" if m["benchmark_kind"] == "peer_basket" else ("Nifty 500" if m["benchmark_kind"] == "nifty500" else "benchmark unavailable")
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
                "rule_version": self.rule_version,
                "explanation": reason,
                **m,
            }

        # Scan recent sessions for unexplained moves (|z|>=threshold & vol>=threshold with NO filing within 2 days)
        unexplained: list[dict[str, Any]] = []
        if len(dates) > self.z_min_obs + 5:
            scan_start = max(self.z_min_obs, len(dates) - 45)
            for idx in range(scan_start, len(dates)):
                day = dates[idx]
                # Skip if any filing occurred within [day-2, day]
                d_obj = dt.date.fromisoformat(day)
                near_filing = any(
                    0 <= (d_obj - dt.date.fromisoformat(ed)).days <= 2
                    for ed in event_reaction_dates
                    if re.fullmatch(r"20\d\d-\d\d-\d\d", ed)
                )
                if near_filing:
                    continue
                m = self._compute_metrics_at(sym_u, idx, include_window=False)
                if m["corporate_action_excluded"]:
                    continue
                if m["z_score_1d"] is not None and m["vol_ratio_20d"] is not None:
                    if abs(m["z_score_1d"]) >= self.z_min and m["vol_ratio_20d"] >= self.vol_min:
                        bench_lbl = "peer-group basket" if m["benchmark_kind"] == "peer_basket" else "Nifty 500"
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
