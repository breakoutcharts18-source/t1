"""SEBI LODR due-date engine, Indian trading-session calendar, and quarter checklist builder.

Reads rules, holidays, special sessions, and session hours strictly from `data/sebi-rules.json`.
Estimates are always emitted with `status = "estimated"` (never `"confirmed"`).
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from typing import Any

DEFAULT_CONFIG_PATH = Path(__file__).resolve().parent.parent / "data" / "sebi-rules.json"


def load_rules(path: Path | None = None) -> dict[str, Any]:
    target = path or DEFAULT_CONFIG_PATH
    return json.loads(target.read_text(encoding="utf-8"))


class TradingCalendar:
    """Config-driven NSE equity trading calendar supporting holidays and special sessions."""

    def __init__(self, rules: dict[str, Any]):
        self.rules = rules
        sess = rules.get("market_session") or {}
        self.close_ist = str(sess.get("post_close_cutoff_ist") or sess.get("close_ist") or "15:30:00")
        holidays: set[str] = set()
        for key, val in rules.items():
            if key.startswith("trading_holidays_") and isinstance(val, list):
                holidays.update(str(d)[:10] for d in val if re.fullmatch(r"20\d\d-\d\d-\d\d", str(d)[:10]))
        self.holidays = holidays
        self.special_sessions: dict[str, dict[str, Any]] = {}
        for item in (rules.get("special_trading_sessions") or []):
            if isinstance(item, dict) and re.fullmatch(r"20\d\d-\d\d-\d\d", str(item.get("date") or "")):
                self.special_sessions[item["date"]] = item

    def is_trading_day(self, day: dt.date | str) -> bool:
        d = dt.date.fromisoformat(day[:10]) if isinstance(day, str) else day
        iso = d.isoformat()
        sp = self.special_sessions.get(iso)
        if sp is not None:
            # Muhurat / TBA sessions are not full regular trading days unless explicitly marked
            if sp.get("is_regular_session") is False or not sp.get("close_ist"):
                return False
            return True
        if iso in self.holidays:
            return False
        return d.weekday() < 5

    def session_close_ist(self, day: str) -> str:
        sp = self.special_sessions.get(day)
        if sp and sp.get("close_ist"):
            return str(sp["close_ist"])
        return self.close_ist

    def next_trading_day(self, day: dt.date | str, strict: bool = True) -> str:
        d = dt.date.fromisoformat(day[:10]) if isinstance(day, str) else day
        if strict:
            d += dt.timedelta(days=1)
        for _ in range(30):
            if self.is_trading_day(d):
                return d.isoformat()
            d += dt.timedelta(days=1)
        return d.isoformat()

    def add_working_days(self, day: dt.date | str, count: int) -> str:
        d = dt.date.fromisoformat(day[:10]) if isinstance(day, str) else day
        step = 1 if count >= 0 else -1
        left = abs(int(count))
        for _ in range(120):
            if left == 0:
                break
            d += dt.timedelta(days=step)
            if self.is_trading_day(d):
                left -= 1
        return d.isoformat()

    def map_reaction_session(
        self,
        date_ist: str,
        time_ist: str | None,
        available_sessions: list[str] | None = None,
    ) -> tuple[str | None, str]:
        """Map an event timestamp (IST) to its reaction trading session.

        Returns (reaction_session_date_or_none, timing_basis).
        - Released during or before close on a trading session -> that session.
        - Released after close or on a weekend/holiday -> next trading session.
        - Missing time_ist -> maps to same day if trading day (else next), explicitly
          marked `date_only_no_time` so intraday precision is never implied.
        """
        if not re.fullmatch(r"20\d\d-\d\d-\d\d", str(date_ist or "")):
            return None, "invalid_date"
        if not self.is_trading_day(date_ist):
            target = self.next_trading_day(date_ist, strict=True)
            basis = "holiday_or_weekend_next_session"
        elif time_ist is None:
            target = date_ist
            basis = "date_only_no_time"
        elif time_ist <= self.session_close_ist(date_ist):
            target = date_ist
            basis = "during_or_pre_market_same_session"
        else:
            target = self.next_trading_day(date_ist, strict=True)
            basis = "after_market_next_session"

        if available_sessions:
            for s in available_sessions:
                if s >= target:
                    return s, basis
            return None, "awaiting_eod_session"
        return target, basis


def quarter_end_date(fiscal_q: str) -> str:
    """Return YYYY-MM-DD quarter end for Indian fiscal quarter string like 'Q2 FY27'."""
    m = re.fullmatch(r"Q([1-4]) FY(\d\d)", str(fiscal_q or ""))
    if not m:
        return ""
    q = int(m.group(1))
    fy = 2000 + int(m.group(2))
    if q == 1:
        return f"{fy - 1}-06-30"
    if q == 2:
        return f"{fy - 1}-09-30"
    if q == 3:
        return f"{fy - 1}-12-31"
    return f"{fy}-03-31"


def quarter_label_from_end(qe: str) -> str:
    m = re.fullmatch(r"(20\d\d)-(\d\d)-(\d\d)", str(qe or ""))
    if not m:
        return ""
    yr, mo = int(m.group(1)), int(m.group(2))
    if mo == 6:
        return f"Q1 FY{(yr + 1) % 100:02d}"
    if mo == 9:
        return f"Q2 FY{(yr + 1) % 100:02d}"
    if mo == 12:
        return f"Q3 FY{(yr + 1) % 100:02d}"
    if mo == 3:
        return f"Q4 FY{yr % 100:02d}"
    return ""


def due_dates_for_quarter(
    fiscal_q: str,
    board_type: str,
    rules: dict[str, Any],
) -> dict[str, Any]:
    """Compute statutory due dates for results & SHP for a fiscal quarter."""
    qe_iso = quarter_end_date(fiscal_q)
    if not qe_iso:
        return {}
    qe = dt.date.fromisoformat(qe_iso)
    fr = rules.get("filing_rules") or {}
    q_num = int(fiscal_q[1])
    is_sme = board_type == "sme"

    # SME companies follow half-yearly cycle (Q2/H1 & Q4/FY)
    results_required = (q_num in (2, 4)) if is_sme else True
    if q_num == 4:
        r_rule = fr.get("results_q4_fy") or {"offset": 60, "source_ref": "SEBI LODR Reg 33(3)(d)"}
    elif is_sme and q_num == 2:
        r_rule = fr.get("results_sme_h1") or {"offset": 45, "source_ref": "SEBI LODR Reg 33(5)"}
    else:
        r_rule = fr.get("results_q1_q3") or {"offset": 45, "source_ref": "SEBI LODR Reg 33(3)(a)"}

    shp_rule = fr.get("shareholding") or {"offset": 21, "source_ref": "SEBI LODR Reg 31(1)(b)"}
    return {
        "fiscal_quarter": fiscal_q,
        "quarter_end": qe_iso,
        "board_type": board_type,
        "results_required": results_required,
        "results_due_date": (qe + dt.timedelta(days=int(r_rule["offset"]))).isoformat() if results_required else None,
        "results_rule_ref": r_rule.get("source_ref") if results_required else "SME half-yearly cycle (results not mandated for Q1/Q3)",
        "shareholding_due_date": (qe + dt.timedelta(days=int(shp_rule["offset"]))).isoformat(),
        "shareholding_rule_ref": shp_rule.get("source_ref"),
    }


def _is_results_bm(ev: dict[str, Any]) -> bool:
    blob = f"{ev.get('headline', '')} {ev.get('summary', '')}"
    return bool(re.search(r"\b(?:financial|quarterly|annual|half[\s-]?year|unaudited|audited)\s+results?\b|\bresults?\b", blob, re.I))


def build_estimated_upcoming_events(
    *,
    company_id: str,
    symbol: str,
    board_type: str,
    existing_events: list[dict[str, Any]],
    today: str,
    rules: dict[str, Any],
    calendar: TradingCalendar | None = None,
    listing_date: str | None = None,
) -> list[dict[str, Any]]:
    """Emit `estimated` (or `overdue` if past statutory deadline) placeholder events.

    Never emits an estimate as `confirmed`. Skips:
    - `board_type == "unknown"` (G-Secs, bonds, ETFs, unmapped symbols)
    - Quarters ending before `listing_date` (newly listed IPOs)
    - Quarters that already have a confirmed results filing or an upcoming results BM notice.
    """
    if board_type not in ("mainboard", "sme"):
        return []
    today_d = dt.date.fromisoformat(today)
    yr, mo = today_d.year, today_d.month
    if mo in (1, 2, 3):
        candidate_qes = [f"{yr - 1}-12-31", f"{yr}-03-31"]
    elif mo in (4, 5, 6):
        candidate_qes = [f"{yr}-03-31", f"{yr}-06-30"]
    elif mo in (7, 8, 9):
        candidate_qes = [f"{yr}-06-30", f"{yr}-09-30"]
    else:
        candidate_qes = [f"{yr}-09-30", f"{yr}-12-31"]

    has_results = {
        e.get("fiscal_quarter")
        for e in existing_events
        if e.get("type") == "results" and e.get("status") != "cancelled"
    }
    # Only an active (today or future) results-purpose BM notice suppresses the estimated results placeholder
    has_results_bm = {
        e.get("fiscal_quarter")
        for e in existing_events
        if e.get("type") == "board_meeting_notice"
        and e.get("status") == "confirmed"
        and _is_results_bm(e)
        and (e.get("date_ist") or "") >= today
    }
    has_shp = {
        e.get("fiscal_quarter")
        for e in existing_events
        if e.get("type") == "shareholding" and e.get("status") != "cancelled"
    }

    out: list[dict[str, Any]] = []
    for qe_iso in candidate_qes:
        if listing_date and re.fullmatch(r"(?:19|20)\d\d-\d\d-\d\d", listing_date) and qe_iso < listing_date:
            continue
        fq = quarter_label_from_end(qe_iso)
        if not fq:
            continue
        due = due_dates_for_quarter(fq, board_type, rules)
        days_to_qe = (dt.date.fromisoformat(qe_iso) - today_d).days
        if days_to_qe > 15:
            continue

        if due.get("results_required") and fq not in has_results and fq not in has_results_bm:
            r_due = due["results_due_date"]
            is_overdue = r_due < today
            status = "overdue" if is_overdue else "estimated"
            out.append({
                "event_id": f"EST-{company_id}-RES-{fq.replace(' ', '')}",
                "company_id": company_id,
                "symbol": symbol,
                "type": "results",
                "type_label": f"{fq} results due ({'overdue' if is_overdue else 'est.'})",
                "group": "results",
                "group_label": "Results",
                "status": status,
                "date_ist": r_due,
                "time_ist": None,
                "event_time_ist": None,
                "fiscal_quarter": fq,
                "headline": (
                    f"{fq} financial results not found in feed (est. deadline {r_due}; verify on exchange)"
                    if is_overdue
                    else f"Estimated deadline: {fq} financial results due by {r_due}"
                ),
                "summary": (
                    f"Statutory due date computed from {due['results_rule_ref']}. "
                    + ("Free upstream mirrors may omit a filing — verify directly on NSE/BSE before assuming a delay." if is_overdue else "Not a confirmed board meeting date.")
                ),
                "primary_url": None,
                "exchanges": [],
                "filing_ids": [],
                "revision_count": 0,
                "is_catalyst": True,
                "superseded_by": None,
                "sources": ["sebi_rules_estimate"],
                "rule_ref": due["results_rule_ref"],
            })

        if fq not in has_shp and days_to_qe <= 0:
            s_due = due["shareholding_due_date"]
            is_overdue = s_due < today
            status = "overdue" if is_overdue else "estimated"
            out.append({
                "event_id": f"EST-{company_id}-SHP-{fq.replace(' ', '')}",
                "company_id": company_id,
                "symbol": symbol,
                "type": "shareholding",
                "type_label": f"{fq} shareholding due ({'overdue' if is_overdue else 'est.'})",
                "group": "ownership",
                "group_label": "Ownership",
                "status": status,
                "date_ist": s_due,
                "time_ist": None,
                "event_time_ist": None,
                "fiscal_quarter": fq,
                "headline": (
                    f"{fq} shareholding pattern not found in feed (est. deadline {s_due}; verify on exchange)"
                    if is_overdue
                    else f"Estimated deadline: {fq} shareholding pattern due by {s_due}"
                ),
                "summary": f"Statutory due date computed from {due['shareholding_rule_ref']}.",
                "primary_url": None,
                "exchanges": [],
                "filing_ids": [],
                "revision_count": 0,
                "is_catalyst": False,
                "superseded_by": None,
                "sources": ["sebi_rules_estimate"],
                "rule_ref": due["shareholding_rule_ref"],
            })

    return out


def build_quarter_checklists(
    *,
    events: list[dict[str, Any]],
    has_concall_history: bool,
    board_type: str,
    today: str,
    rules: dict[str, Any],
    calendar: TradingCalendar,
    listing_date: str | None = None,
    feed_floor_date: str | None = None,
) -> list[dict[str, Any]]:
    """Build per-quarter pipeline: notice -> results -> deck -> audio -> transcript -> reaction."""
    quarters = sorted(
        {
            e["fiscal_quarter"]
            for e in events
            if re.fullmatch(r"Q[1-4] FY\d\d", str(e.get("fiscal_quarter") or ""))
        },
        key=lambda q: (2000 + int(q[-2:])) * 4 + int(q[1]),
        reverse=True,
    )
    fr = rules.get("filing_rules") or {}
    audio_hours = int((fr.get("concall_audio") or {}).get("hours", 24))
    is_equity_known = board_type in ("mainboard", "sme")

    checklists: list[dict[str, Any]] = []
    for fq in quarters[:8]:
        q_evs = [e for e in events if e.get("fiscal_quarter") == fq and e.get("status") != "cancelled"]
        real_evs = [e for e in q_evs if e.get("status") not in ("estimated", "overdue")]
        est_evs = [e for e in q_evs if e.get("status") in ("estimated", "overdue")]
        due = due_dates_for_quarter(fq, board_type, rules)
        qe_iso = due.get("quarter_end") or ""
        pre_listing = bool(listing_date and qe_iso and qe_iso < listing_date)

        def first_of(types: tuple[str, ...], real_evs: list[dict[str, Any]] = real_evs) -> dict[str, Any] | None:
            hits = [e for e in real_evs if e.get("type") in types and e.get("status") == "confirmed"]
            if not hits:
                hits = [e for e in real_evs if e.get("type") in types]
            return sorted(hits, key=lambda x: x["date_ist"])[0] if hits else None

        def est_id_for(ev_type: str, est_evs: list[dict[str, Any]] = est_evs) -> str | None:
            hit = next((e for e in est_evs if e.get("type") == ev_type), None)
            return hit.get("event_id") if hit else None

        bm = first_of(("board_meeting_notice",))
        res = first_of(("results",))
        pres = first_of(("presentation",))
        call_sched = first_of(("concall_schedule",))
        aud = first_of(("concall_audio",))
        tr = first_of(("transcript",))

        def step_entry(ev: dict[str, Any] | None, *, due_date: str | None = None, not_app: str = "", fallback_id: str | None = None, pre_listing: bool = pre_listing, qe_iso: str = qe_iso) -> dict[str, Any]:
            if ev:
                return {
                    "state": "present",
                    "event_id": ev["event_id"],
                    "date_ist": ev["date_ist"],
                    "time_ist": ev.get("time_ist"),
                    "url": ev.get("primary_url"),
                }
            if not_app:
                return {"state": "not_applicable", "reason": not_app, "event_id": None, "date_ist": None, "url": None}
            if pre_listing:
                return {"state": "not_applicable", "reason": "Before NSE listing date", "event_id": None, "date_ist": None, "url": None}
            if is_equity_known and due_date and due_date < today:
                if feed_floor_date and due_date < feed_floor_date:
                    return {
                        "state": "missing",
                        "due_date": due_date,
                        "reason": f"Due date predates the fetched feed window (since {feed_floor_date}); verify on exchange.",
                        "event_id": fallback_id,
                        "date_ist": None,
                        "url": None,
                    }
                return {"state": "overdue", "due_date": due_date, "event_id": fallback_id, "date_ist": None, "url": None}
            if qe_iso and qe_iso > today:
                return {"state": "pending", "due_date": due_date, "event_id": fallback_id, "date_ist": None, "url": None}
            return {"state": "missing", "due_date": due_date, "event_id": fallback_id, "date_ist": None, "url": None}

        no_concall_reason = "Company has no indexed concall history" if (not has_concall_history and not call_sched and not aud and not tr) else ""
        # Without the actual scheduled call date (only the intimation filing date is in feeds),
        # never compute fake overdue deadlines for concall audio/transcript.
        audio_due = None
        tr_due = None
        bm_due = calendar.add_working_days(res["date_ist"], -2) if res else None
        res_not_app = "SME half-yearly cycle" if not due.get("results_required", True) else ("Before NSE listing date" if pre_listing else ("Non-equity / unmapped board" if not is_equity_known else ""))
        r_due_iso = due.get("results_due_date") or ""
        assessment = res.get("assessment") if res else None
        if assessment and assessment.get("ar_1d") is not None:
            rx_step = {
                "state": "present",
                "event_id": res["event_id"],
                "label": assessment.get("label"),
                "ar_1d": assessment.get("ar_1d"),
                "vol_ratio_20d": assessment.get("vol_ratio_20d"),
                "z_score_1d": assessment.get("z_score_1d"),
                "reaction_session": assessment.get("reaction_session"),
            }
        elif res:
            rx_step = {"state": "pending", "event_id": res["event_id"], "reason": "Awaiting reaction EOD session or baseline history"}
        elif is_equity_known and not pre_listing and due.get("results_required", True) and r_due_iso and r_due_iso < today:
            rx_step = {"state": "missing", "event_id": est_id_for("results")}
        else:
            rx_step = {"state": "pending", "event_id": est_id_for("results")}

        checklists.append({
            "fiscal_quarter": fq,
            "quarter_end": qe_iso,
            "results_due_date": due.get("results_due_date"),
            "board_notice": step_entry(bm, due_date=bm_due, not_app=res_not_app),
            "results": step_entry(res, due_date=due.get("results_due_date"), not_app=res_not_app, fallback_id=est_id_for("results")),
            "presentation": step_entry(pres),
            "concall_audio": step_entry(aud, due_date=audio_due, not_app=no_concall_reason),
            "transcript": step_entry(tr, due_date=tr_due, not_app=no_concall_reason),
            "price_reaction": rx_step,
            "audio_rule_hours": audio_hours,
        })

    return checklists
